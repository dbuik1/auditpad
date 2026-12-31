#!/usr/bin/env node
/* Auditpad — probe a decisions endpoint before any classifier is measured.

   A developer command. It answers, against a real key, the six questions
   that decide whether a classifier bake-off is worth running, and writes
   the answers to a dated record the owner can commit:

   1. decisions  does the decisions endpoint answer the documented request
                 with the documented reply shape (and does the second
                 documented path answer at all)?
   2. zdr        is the zero-data-retention provider object both products
                 send to OpenRouter accepted, or is the request refused?
   3. cors       does the endpoint answer a preflight from a web origin, and
                 does its reply carry exactly one usable
                 Access-Control-Allow-Origin?
   4. limits     what rate-limit headers and key limits does the service
                 state, and how does a short burst of identical requests
                 fare?
   5. variance   how far do repeated identical requests differ?
   6. logprobs   does the chosen chat model return top log-probabilities for
                 the label token under a strict JSON schema?

   Every request carries one invented link candidate and nothing from an
   audit. The key comes from the FETTLE_AI_KEY environment variable, is
   never taken on the command line, and is never printed or written: the
   record names the service host only, and a record that would carry the
   key is not written.

   Run:
     node tools/classifier-probe.js --base-url https://openrouter.ai/api/v1
          [--classifier-model typesafe/jev-1.13] [--chat-model <name>]
          [--decisions-url <address>] [--origin https://example.test]
          [--repeats 5] [--burst 10] [--record-dir docs/classifier-runs]

   Exit codes: 0 record written, 1 a refusal or a failure to write, 2 usage.
   tests/js/smoke_classifier_probe.js drives every question against a local
   stand-in service. */
'use strict';

const path = require('path');
const Lib = require('./classifier-lib.js');

const { FettleAi, Refusal } = Lib;
const ScannerAiScanner = require(path.join(Lib.ROOT, 'extension', 'shared', 'ai-scanner.js'));

const USAGE = 'Usage: node tools/classifier-probe.js --base-url <address> [--classifier-model <pinned name>] [--chat-model <name>]\n'
	+ '       [--decisions-url <address>] [--origin <web origin>] [--repeats <n>] [--burst <n>] [--record-dir <folder>]\n'
	+ `Set ${Lib.KEY_VARIABLE} to the key to use. The key is never taken on the command line.`;

// The object both products send to OpenRouter by default. A service that is
// not OpenRouter is sent the same object, since the question is whether
// this endpoint takes it.
const RESTRICTION = ScannerAiScanner.providerPreferencesFor({ baseUrl: 'https://openrouter.ai/api/v1' })
	|| { provider: { data_collection: 'deny', zdr: true } };

function parseArgs(argv) {
	Lib.refuseKeyArgument(argv);
	const flags = Lib.parseFlags(argv, ['base-url', 'classifier-model', 'chat-model', 'decisions-url', 'origin', 'repeats', 'burst', 'record-dir']);
	if (!flags || !flags['base-url']) throw new Refusal(USAGE, 2);
	const whole = (value, fallback, name) => {
		if (value === undefined) return fallback;
		const number = Number(value);
		if (!Number.isInteger(number) || number < 1 || number > 50) throw new Refusal(`--${name} must be a whole number from 1 to 50.`, 2);
		return number;
	};
	return {
		baseUrl: Lib.checkedAddress(flags['base-url'], '--base-url'),
		decisionsUrl: Lib.decisionsUrlFor(flags['base-url'], flags['decisions-url']),
		classifierModel: Lib.checkedClassifierModel(flags['classifier-model'] || Lib.DEFAULT_CLASSIFIER_MODEL),
		chatModel: flags['chat-model'] || '',
		origin: flags.origin || 'https://example.test',
		repeats: whole(flags.repeats, 5, 'repeats'),
		burst: whole(flags.burst, 10, 'burst'),
		recordDir: path.resolve(Lib.ROOT, flags['record-dir'] || Lib.DEFAULT_RECORD_DIR),
	};
}

function headerValues(headers, name) {
	if (!headers) return [];
	const joined = headers.get(name);
	return joined ? joined.split(',').map(value => value.trim()).filter(Boolean) : [];
}

function failedReply(reply, apiKey) {
	if (reply.status === 0) return `the request could not be sent (${reply.detail || 'no answer'})`;
	return `status ${reply.status}${reply.text ? ` – ${Lib.safeDetail(reply.text, apiKey)}` : ''}`;
}

function round(value, places) {
	return value === null || value === undefined ? null : Number(Number(value).toFixed(places === undefined ? 4 : places));
}

function body(options, withRestriction) {
	return Lib.decisionRequest(options.classifierModel, Lib.linkPurposeState(Lib.PROBE_CANDIDATE), withRestriction ? RESTRICTION : null);
}

async function askDecisions(options, apiKey, context) {
	const reply = await Lib.postJson(options.decisionsUrl, apiKey, body(options, false));
	context.replies.push(reply);
	const shape = reply.json ? Lib.validateDecision(reply.json) : { ok: false, reason: 'not-json' };
	const dated = shape.ok && /\d{8}$/.test(shape.model);
	const usage = reply.json && reply.json.usage && typeof reply.json.usage === 'object' ? Object.keys(reply.json.usage).sort() : [];
	const second = await Lib.postJson(options.baseUrl.replace(/\/+$/, '') + '/systemone', apiKey, body(options, false));
	context.replies.push(second);
	let answer;
	if (reply.status !== 200) answer = `No – the endpoint did not answer the documented request (${failedReply(reply, apiKey)}).`;
	else if (!shape.ok) answer = `No – the endpoint answered, but the reply does not have the documented shape (${shape.reason}).`;
	else answer = `Yes – the documented request was answered with the documented shape${dated ? ', and the reply names a dated model snapshot' : ', but the reply does not name a dated model snapshot'}.`;
	return {
		answer,
		details: {
			address: new URL(options.decisionsUrl).pathname,
			status: reply.status,
			shape: shape.ok ? 'valid' : shape.reason,
			modelEchoed: shape.ok ? shape.model : '',
			provider: shape.ok ? shape.provider : '',
			usageFields: usage,
			cost: shape.ok ? shape.cost : null,
			latencyMs: reply.ms,
			secondPath: { address: new URL(options.baseUrl + '/systemone').pathname, status: second.status },
		},
		ok: reply.status === 200 && shape.ok,
	};
}

async function askZeroDataRetention(options, apiKey, context) {
	const plain = await Lib.postJson(options.decisionsUrl, apiKey, body(options, false));
	const restricted = await Lib.postJson(options.decisionsUrl, apiKey, body(options, true));
	context.replies.push(plain, restricted);
	const valid = reply => reply.status === 200 && reply.json && Lib.validateDecision(reply.json).ok;
	let answer;
	if (!valid(plain)) answer = `Unknown – the request without the provider object was not answered either (${failedReply(plain, apiKey)}).`;
	else if (valid(restricted)) answer = 'Accepted – the request carrying the zero-data-retention provider object was answered. Whether the processor honours it is not visible from the reply.';
	else answer = `Refused – the request carrying the zero-data-retention provider object was not answered (${failedReply(restricted, apiKey)}).`;
	context.restrictionAccepted = valid(restricted);
	return {
		answer,
		details: {
			providerObject: RESTRICTION,
			withoutObject: { status: plain.status, answered: valid(plain) },
			withObject: { status: restricted.status, answered: valid(restricted), detail: valid(restricted) ? '' : Lib.safeDetail(restricted.text, apiKey) },
		},
	};
}

async function askCors(options, apiKey) {
	let preflight = null;
	let preflightDetail = '';
	try {
		preflight = await fetch(options.decisionsUrl, {
			method: 'OPTIONS',
			headers: {
				Origin: options.origin,
				'Access-Control-Request-Method': 'POST',
				'Access-Control-Request-Headers': 'authorization,content-type',
			},
		});
	} catch (error) {
		preflightDetail = FettleAi.safeProviderMessage(String((error && error.message) || error), apiKey);
	}
	const reply = await Lib.postJson(options.decisionsUrl, apiKey, body(options, false), { origin: options.origin });
	const allowed = preflight ? preflight.headers.get('access-control-allow-origin') : null;
	const preflightPasses = allowed === '*' || allowed === options.origin;
	const values = headerValues(reply.headers, 'access-control-allow-origin');
	const replyReadable = values.length === 1 && (values[0] === '*' || values[0] === options.origin);
	let answer;
	if (!preflight) answer = `Unknown – the preflight could not be sent (${preflightDetail}).`;
	else if (preflightPasses && replyReadable) answer = 'Yes – a hosted Workbench page could call the endpoint and read its reply.';
	else if (!preflightPasses) answer = 'No – the preflight does not allow a web origin, so a hosted Workbench page cannot call the endpoint.';
	else if (values.length > 1) answer = 'No – the reply sends Access-Control-Allow-Origin more than once, and browsers discard such replies.';
	else answer = 'No – the preflight passes, but the reply carries no usable Access-Control-Allow-Origin.';
	const header = name => (preflight && preflight.headers.get(name)) || 'not sent';
	return {
		answer,
		details: {
			origin: options.origin,
			preflightStatus: preflight ? preflight.status : 0,
			'access-control-allow-origin': header('access-control-allow-origin'),
			'access-control-allow-headers': header('access-control-allow-headers'),
			'access-control-allow-methods': header('access-control-allow-methods'),
			replyStatus: reply.status,
			replyAllowOrigin: values.length ? values : 'not sent',
		},
	};
}

async function askLimits(options, apiKey, context) {
	const seen = {};
	context.replies.forEach(reply => Object.assign(seen, Lib.rateLimitHeaders(reply.headers)));
	let keyLimits = 'not available';
	try {
		const response = await fetch(options.baseUrl + '/key', { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } });
		if (response.ok) {
			const parsed = await response.json();
			const data = parsed && parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
			// Only the limits. The key's label and spend are the owner's own.
			keyLimits = { rate_limit: data.rate_limit === undefined ? 'not stated' : data.rate_limit, is_free_tier: data.is_free_tier === undefined ? 'not stated' : data.is_free_tier };
		} else {
			keyLimits = `status ${response.status}`;
		}
	} catch (error) {
		keyLimits = 'not available';
	}
	const replies = await Promise.all(Array.from({ length: options.burst }, () => Lib.postJson(options.decisionsUrl, apiKey, body(options, false))));
	const statuses = {};
	replies.forEach(reply => {
		statuses[reply.status] = (statuses[reply.status] || 0) + 1;
		Object.assign(seen, Lib.rateLimitHeaders(reply.headers));
	});
	const limited = statuses[429] || 0;
	const answer = limited
		? `${limited} of ${options.burst} simultaneous requests were refused as rate-limited${seen['retry-after'] ? `, with Retry-After ${seen['retry-after']}` : ''}.`
		: `All ${options.burst} simultaneous requests were answered without a rate-limit refusal${Object.keys(seen).length ? '; the stated limits are below' : ', and no rate-limit header was sent'}.`;
	return { answer, details: { burst: options.burst, statuses, rateLimitHeaders: seen, keyLimits } };
}

async function askVariance(options, apiKey, context) {
	const withRestriction = context.restrictionAccepted === true;
	const calls = [];
	for (let index = 0; index < options.repeats; index += 1) {
		const reply = await Lib.postWithRetry(options.decisionsUrl, apiKey, body(options, withRestriction));
		const shape = reply.json ? Lib.validateDecision(reply.json) : { ok: false, reason: 'not-json' };
		calls.push(shape.ok
			? { choice: shape.choice, unclear: round(shape.probabilities.unclear), clear: round(shape.probabilities.clear), cannot_tell: round(shape.probabilities.cannot_tell), confidence: round(shape.confidence), ms: reply.ms }
			: { error: reply.status === 200 ? shape.reason : `status ${reply.status}` });
	}
	const answered = calls.filter(call => !call.error);
	if (!answered.length) {
		return { answer: 'Unknown – none of the repeated requests was answered.', details: { repeats: options.repeats, calls } };
	}
	const values = answered.map(call => call.unclear);
	const mean = values.reduce((total, value) => total + value, 0) / values.length;
	const spread = Math.max(...values) - Math.min(...values);
	const sd = Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length);
	const choices = Array.from(new Set(answered.map(call => call.choice)));
	const answer = `Across ${answered.length} identical requests P(unclear) ranged ${round(Math.min(...values), 3)}–${round(Math.max(...values), 3)} (spread ${round(spread, 3)}); the winning option ${choices.length === 1 ? 'never changed' : `changed between ${choices.join(' and ')}`}.`;
	return {
		answer,
		details: { repeats: options.repeats, withRestriction, unclearMean: round(mean), unclearSpread: round(spread), unclearStandardDeviation: round(sd), choices, calls },
	};
}

// The label sits after "label":" in the reply; the token that covers its
// first character is the one whose alternatives say how sure the model was.
function labelTokenAt(content) {
	let text = '';
	const starts = content.map(entry => { const start = text.length; text += String(entry.token || ''); return start; });
	const key = text.indexOf('"label"');
	if (key === -1) return null;
	const open = text.indexOf('"', text.indexOf(':', key) + 1);
	if (open === -1) return null;
	const offset = open + 1;
	for (let index = 0; index < content.length; index += 1) {
		const end = starts[index] + String(content[index].token || '').length;
		if (end > offset && String(content[index].token || '').replace(/"/g, '').trim()) return index;
	}
	return null;
}

async function askLogprobs(options, apiKey, context) {
	if (!options.chatModel) {
		return { answer: 'Not asked – no --chat-model was named.', details: {} };
	}
	const candidate = Lib.PROBE_CANDIDATE;
	const request = {
		model: options.chatModel,
		messages: [
			{ role: 'system', content: 'Classify the link purpose. Reply with JSON only.' },
			{ role: 'user', content: `${FettleAi.wrapUntrusted('link', JSON.stringify(Lib.linkPurposeState(candidate)))}\nIs the link's purpose clear, unclear, or cannot_tell?` },
		],
		max_tokens: 20,
		temperature: 0,
		logprobs: true,
		top_logprobs: 5,
		response_format: {
			type: 'json_schema',
			json_schema: {
				name: 'link_purpose',
				strict: true,
				schema: { type: 'object', additionalProperties: false, required: ['label'], properties: { label: { type: 'string', enum: Lib.LINK_PURPOSE_OPTIONS.slice() } } },
			},
		},
	};
	if (context.restrictionAccepted) Object.assign(request, RESTRICTION);
	const reply = await Lib.postJson(options.baseUrl + '/chat/completions', apiKey, request);
	if (reply.status !== 200 || !reply.json) {
		return { answer: `Unknown – the chat model did not answer (${failedReply(reply, apiKey)}).`, details: { chatModel: options.chatModel, status: reply.status } };
	}
	const choice = (reply.json.choices || [])[0] || {};
	const content = choice.logprobs && Array.isArray(choice.logprobs.content) ? choice.logprobs.content : null;
	const said = choice.message ? String(choice.message.content || '').slice(0, 60) : '';
	if (!content || !content.length) {
		return { answer: 'No – the reply carried no log-probabilities under the strict schema.', details: { chatModel: options.chatModel, status: reply.status, reply: said } };
	}
	const at = labelTokenAt(content);
	if (at === null) {
		return { answer: 'Partly – log-probabilities came back, but the label token could not be located in them.', details: { chatModel: options.chatModel, reply: said, tokens: content.length } };
	}
	const entry = content[at];
	const alternatives = (Array.isArray(entry.top_logprobs) ? entry.top_logprobs : [])
		.map(item => ({ token: String(item.token || ''), probability: round(Math.exp(Number(item.logprob))) }));
	const answer = alternatives.length > 1
		? `Yes – the label token came back with ${alternatives.length} top alternatives and their probabilities.`
		: 'Partly – the label token came back with its own probability but no alternatives.';
	return {
		answer,
		details: { chatModel: options.chatModel, reply: said, labelToken: String(entry.token || ''), labelProbability: round(Math.exp(Number(entry.logprob))), alternatives },
	};
}

function renderRecord(options, results, now) {
	const lines = [
		`# Classifier endpoint probe – ${Lib.dateStamp(now)}`,
		'',
		'Every request carried one invented link candidate; nothing from an audit was sent.',
		'',
		`- Service: ${FettleAi.hostOf(options.baseUrl)}`,
		`- Decisions address: ${new URL(options.decisionsUrl).pathname}`,
		`- Classifier model: ${options.classifierModel}`,
		`- Chat model for the log-probability question: ${options.chatModel || 'none named'}`,
		`- Run at: ${now.toISOString()}`,
		'- Key: supplied from FETTLE_AI_KEY; not recorded.',
		'',
	];
	results.forEach(({ title, result }, index) => {
		lines.push(`## ${index + 1}. ${title}`, '', result.answer, '', '```json', JSON.stringify(result.details, null, 2), '```', '');
	});
	return lines.join('\n');
}

async function main(argv, env, now) {
	const options = parseArgs(argv);
	const apiKey = String(env[Lib.KEY_VARIABLE] || '');
	if (!apiKey) throw new Refusal(`No key was supplied. Set ${Lib.KEY_VARIABLE} and run the command again.`, 1);
	console.log(`service: ${FettleAi.hostOf(options.baseUrl)}`);
	console.log(`classifier model: ${options.classifierModel}`);
	console.log(`key: supplied from ${Lib.KEY_VARIABLE}`);
	const context = { replies: [], restrictionAccepted: false };
	const questions = [
		['Does the decisions endpoint work as documented?', askDecisions],
		['Is the zero-data-retention provider object accepted or refused?', askZeroDataRetention],
		['Does the endpoint send CORS headers a hosted page can use?', askCors],
		['What are the rate limits?', askLimits],
		['How much do repeated identical calls vary?', askVariance],
		['Does the chat model return top log-probabilities for the label token under a strict schema?', askLogprobs],
	];
	const results = [];
	for (const [title, ask] of questions) {
		const result = await ask(options, apiKey, context);
		results.push({ title, result });
		console.log(`\n${title}\n  ${result.answer}`);
	}
	const file = Lib.writeRecord(Lib.recordPath(options.recordDir, 'probe', now), renderRecord(options, results, now), apiKey);
	console.log(`\nrecord: ${path.relative(Lib.ROOT, file) || file}`);
	return 0;
}

if (require.main === module) {
	main(process.argv.slice(2), process.env, new Date())
		.then(code => process.exit(code))
		.catch(error => {
			console.error(error instanceof Refusal ? error.message : FettleAi.safeProviderMessage(String((error && error.message) || error), process.env[Lib.KEY_VARIABLE] || ''));
			process.exit(error instanceof Refusal ? error.exitCode : 1);
		});
}

module.exports = { parseArgs, labelTokenAt, main };
