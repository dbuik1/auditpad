#!/usr/bin/env node
/* Auditpad — probe a real AI service with the shared client.

   A developer command for answering the questions only a real endpoint can
   answer, without a browser and without touching an audit. It constructs the
   very same fettle-ai.js client both products use, so whatever it reports is
   what the Workbench and the Scanner would see.

   The key comes from the FETTLE_AI_KEY environment variable. It is never read
   from the command line, where it would land in shell history and in the
   process list, and it is never printed back.

   Run:
     node tools/ai-probe.js --base-url <address> --model <name> --check models
     node tools/ai-probe.js --base-url <address> --model <name> --check schema
     node tools/ai-probe.js --base-url <address> --model <name> --check costs
     node tools/ai-probe.js --base-url <address> --model <name> --check cors
     node tools/ai-probe.js --base-url <address> --model <name> --check zdr

   models  lists the model names the key can reach.
   schema  asks for a tiny json_schema object and reports whether the service
           honoured it, which every feature's validation strategy turns on.
   costs   reports whether the service has a spend endpoint and what it holds.
   cors    issues a preflight from a web origin and prints the
           Access-Control-* headers, which decides whether the Workbench can
           reach the service at all from a hosted page. With a key and a
           model it then sends one real single-token completion from the same
           origin and prints every Access-Control-Allow-Origin value on the
           reply, since a browser discards a reply that carries more than one
           even when the preflight passed.
   zdr     sends the same tiny request twice — once plain, once carrying the
           zero-data-retention provider preferences both products add for
           OpenRouter — and reports whether the service answered under the
           restriction. A model with no endpoint that meets it is refused
           rather than served, and this is where that shows.

   Nothing it prints is written to a file. The cors check is exercised
   against a local stand-in service by tests/js/smoke_ai_probe_cors.js.
*/
'use strict';

const http = require('http');
const https = require('https');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
// The Scanner's glue owns the provider preferences both products send, so the
// probe asks with the very object a real request would carry.
const ScannerAiScanner = require(path.join(ROOT, 'extension', 'shared', 'ai-scanner.js'));

const CHECKS = ['models', 'schema', 'costs', 'cors', 'zdr'];
const USAGE = 'Usage: node tools/ai-probe.js --base-url <address> --model <name> [--vision-model <name>]\n'
	+ `                        [--origin <web origin>] --check <${CHECKS.join('|')}>\n`
	+ 'Set FETTLE_AI_KEY to the key to use. The key is never taken on the command line.';

function fail(message) {
	console.error(message);
	process.exit(1);
}

const argv = process.argv.slice(2);
if (argv.some(argument => /^--?(key|apikey|api-key|token|pass|passphrase|password)(=|$)/i.test(argument))) {
	fail('This command does not take the key on the command line. Set FETTLE_AI_KEY instead.');
}

const options = { check: 'models', origin: 'https://example.test' };
for (let index = 0; index < argv.length; index += 1) {
	const argument = argv[index];
	const inline = /^--([a-z-]+)=(.*)$/.exec(argument);
	const name = inline ? inline[1] : /^--([a-z-]+)$/.exec(argument)?.[1];
	if (!name) fail(USAGE);
	const value = inline ? inline[2] : argv[++index];
	if (value === undefined || value === '') fail(USAGE);
	if (name === 'base-url') options.baseUrl = value;
	else if (name === 'model') options.model = value;
	else if (name === 'vision-model') options.visionModel = value;
	else if (name === 'origin') options.origin = value;
	else if (name === 'check') options.check = value;
	else fail(USAGE);
}

if (!options.baseUrl) fail(USAGE);
if (!CHECKS.includes(options.check)) fail(USAGE);
if (options.check !== 'cors' && !options.model) fail(USAGE);

const apiKey = process.env.FETTLE_AI_KEY || '';
if (options.check !== 'cors' && !apiKey) {
	fail('No key was supplied. Set FETTLE_AI_KEY and run the command again.');
}

const client = FettleAi.createClient({
	baseUrl: options.baseUrl,
	apiKey,
	model: options.model,
	visionModel: options.visionModel,
});

function report(label, value) {
	console.log(`${label}: ${value}`);
}

async function checkModels() {
	const result = await client.listModels();
	if (!result.available) {
		report('models', `not available (${result.error ? result.error.code : 'no answer'})`);
		return 1;
	}
	report('models', `${result.models.length} available`);
	result.models.slice(0, 40).forEach(id => console.log(`  ${id}`));
	return 0;
}

async function checkSchema() {
	const schema = {
		type: 'object',
		additionalProperties: false,
		required: ['answer'],
		properties: { answer: { type: 'string', maxLength: 20 } },
	};
	const result = await client.complete({
		feature: 'summary-draft',
		system: 'Reply with JSON only.',
		user: 'Set answer to the word yes.',
		schema,
		schemaName: 'probe',
		maxTokens: 40,
	});
	if (!result.ok) {
		report('schema', `refused (${result.code}${result.status ? ` ${result.status}` : ''})`);
		if (result.detail) report('  detail', String(result.detail).slice(0, 300));
		return 1;
	}
	report('schema', result.jsonObjectFallback
		? 'the service refused json_schema and answered plain JSON instead'
		: 'the service honoured json_schema with strict validation');
	report('  parsed', JSON.stringify(result.data));
	report('  finish', result.finishReason);
	report('  tokens', `${result.usage.promptTokens} in, ${result.usage.completionTokens} out${result.usage.estimated ? ' (estimated)' : ''}`);
	return 0;
}

async function checkCosts() {
	const result = await client.fetchCosts();
	if (!result.available) {
		report('costs', 'no spend endpoint, or nothing usable at it');
		return 0;
	}
	report('costs', JSON.stringify(result));
	return 0;
}

// One-word answer to "can this model be served with nothing kept?". The same
// request goes out twice: without the restriction, then with it. A service
// that routes only to endpoints which store nothing may have no endpoint for
// this model at all, and that refusal is the answer.
async function checkZeroDataRetention() {
	const preferences = ScannerAiScanner.providerPreferencesFor({ baseUrl: options.baseUrl });
	report('provider preferences', preferences ? JSON.stringify(preferences) : 'none sent to this service');
	if (!preferences) {
		report('  verdict', 'this service takes no routing restriction from Auditpad; retention is whatever the service does');
	}
	const ask = client => client.complete({
		feature: 'summary-draft',
		system: 'Reply with JSON only.',
		user: 'Set answer to the word yes.',
		schema: { type: 'object', additionalProperties: false, required: ['answer'], properties: { answer: { type: 'string', maxLength: 20 } } },
		schemaName: 'probe',
		maxTokens: 40,
	});
	const plain = await ask(client);
	report('without the restriction', plain.ok ? 'answered' : `refused (${plain.code}${plain.status ? ` ${plain.status}` : ''})`);
	if (!plain.ok && plain.detail) report('  detail', String(plain.detail).slice(0, 300));
	if (!preferences) return plain.ok ? 0 : 1;
	const restricted = await ask(FettleAi.createClient({
		baseUrl: options.baseUrl,
		apiKey,
		model: options.model,
		visionModel: options.visionModel,
		extraBody: preferences,
	}));
	report('with the restriction', restricted.ok ? 'answered' : `refused (${restricted.code}${restricted.status ? ` ${restricted.status}` : ''})`);
	if (!restricted.ok && restricted.detail) report('  detail', String(restricted.detail).slice(0, 300));
	report('  verdict', restricted.ok
		? 'this model is served with the routing restriction applied'
		: 'this model is not served under the restriction; choose another model, or turn the setting off in AI settings');
	return restricted.ok ? 0 : 1;
}

// Node's own request rather than fetch: fetch joins repeated headers into one
// value, and the repeats are what this check has to count.
function rawRequest(url, method, headers, body) {
	return new Promise((resolve, reject) => {
		const target = new URL(url);
		const transport = target.protocol === 'https:' ? https : http;
		const request = transport.request(target, { method, headers }, response => {
			const chunks = [];
			response.on('data', chunk => chunks.push(chunk));
			response.on('end', () => resolve({ status: response.statusCode, rawHeaders: response.rawHeaders, body: Buffer.concat(chunks).toString('utf8') }));
			response.on('error', reject);
		});
		request.setTimeout(120000, () => request.destroy(new Error('no answer within two minutes')));
		request.on('error', reject);
		if (body) request.write(body);
		request.end();
	});
}

// Every value of one header, whether the service repeated the header or
// listed several values in one. A single valid Access-Control-Allow-Origin
// value never holds a comma.
function headerValues(rawHeaders, name) {
	const values = [];
	for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
		if (String(rawHeaders[index]).toLowerCase() !== name) continue;
		String(rawHeaders[index + 1]).split(',').map(value => value.trim()).filter(Boolean).forEach(value => values.push(value));
	}
	return values;
}

// The reply half: a preflight can pass while the reply itself carries
// headers a browser refuses, and only a real request shows that.
async function checkCorsReply(base) {
	if (!apiKey || !options.model) {
		report('reply', 'not sent – set FETTLE_AI_KEY and --model to send one real single-token request');
		return 0;
	}
	let response;
	try {
		response = await rawRequest(`${base}/chat/completions`, 'POST', {
			Origin: options.origin,
			Authorization: `Bearer ${apiKey}`,
			'Content-Type': 'application/json',
			Accept: 'application/json',
		}, JSON.stringify({
			model: options.model,
			messages: [{ role: 'user', content: 'Reply with OK.' }],
			max_tokens: 1,
			temperature: 0,
			stream: false,
		}));
	} catch (error) {
		report('reply', `the request could not be sent (${FettleAi.safeProviderMessage(String((error && error.message) || error), apiKey)})`);
		return 1;
	}
	report('reply', `status ${response.status}`);
	if (response.status >= 400) {
		const said = FettleAi.safeProviderMessage(FettleAi.providerMessageFrom(response.body), apiKey);
		if (said) report('  the service said', said);
	}
	const values = headerValues(response.rawHeaders, 'access-control-allow-origin');
	if (!values.length) report('  access-control-allow-origin', 'not sent');
	values.forEach((value, index) => report(`  access-control-allow-origin (${index + 1} of ${values.length})`, value));
	let verdict;
	if (values.length > 1) verdict = 'The service sends Access-Control-Allow-Origin more than once; browsers discard such replies.';
	else if (!values.length) verdict = 'The reply carries no Access-Control-Allow-Origin; browsers discard it on a web page.';
	else if (values[0] === '*' || values[0] === options.origin) verdict = 'a hosted Workbench can read this reply';
	else verdict = `The reply allows ${values[0]} only; browsers discard it on a page at ${options.origin}.`;
	report('  verdict', verdict);
	return 0;
}

// The question the Workbench turns on: a hosted page can only reach a service
// that answers a preflight from its origin, and then only read a reply that
// allows that origin exactly once.
async function checkCors() {
	const url = `${String(options.baseUrl).replace(/\/+$/, '')}/chat/completions`;
	let response;
	try {
		response = await fetch(url, {
			method: 'OPTIONS',
			headers: {
				Origin: options.origin,
				'Access-Control-Request-Method': 'POST',
				'Access-Control-Request-Headers': 'authorization,content-type',
			},
		});
	} catch (error) {
		report('cors', `the preflight could not be sent (${error && error.message})`);
		return 1;
	}
	report('cors', `status ${response.status}`);
	['access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods', 'access-control-max-age']
		.forEach(header => report(`  ${header}`, response.headers.get(header) || 'not sent'));
	const allowed = response.headers.get('access-control-allow-origin');
	report('  verdict', allowed === '*' || allowed === options.origin
		? 'a hosted Workbench can reach this service'
		: 'a hosted Workbench cannot reach this service; use the Auditpad Scanner, or a different service');
	console.log('');
	return checkCorsReply(String(options.baseUrl).replace(/\/+$/, ''));
}

(async () => {
	report('service', FettleAi.hostOf(options.baseUrl) || options.baseUrl);
	if (options.model) report('model', options.model);
	report('key', apiKey ? 'supplied from FETTLE_AI_KEY' : 'not supplied');
	console.log('');
	let code = 0;
	if (options.check === 'models') code = await checkModels();
	else if (options.check === 'schema') code = await checkSchema();
	else if (options.check === 'costs') code = await checkCosts();
	else if (options.check === 'zdr') code = await checkZeroDataRetention();
	else code = await checkCors();
	process.exit(code);
})().catch(error => {
	fail(String((error && error.message) || error));
});
