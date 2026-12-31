// Focused smoke for tools/classifier-probe.js against a local stand-in.
//
// The probe answers six questions about a decisions endpoint and writes a
// dated record. What this pins:
//   - each question is asked and answered in the record, from the stand-in's
//     behaviour: a documented reply shape, a refused zero-data-retention
//     object, usable CORS headers, a burst partly rate-limited, repeated
//     calls that differ, and top log-probabilities on the label token;
//   - only the invented candidate is ever sent, with the pinned model;
//   - the record names the service host and never the key, the key's label
//     or its spend;
//   - a key on the command line, a missing key and a moving model alias are
//     refused.
//
// The stand-in listens on 127.0.0.1, port 0; nothing reaches a network. The
// fixture credential is an obvious non-secret.
//
// Run: node tests/js/smoke_classifier_probe.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PROBE = path.join(ROOT, 'tools', 'classifier-probe.js');
const Probe = require(PROBE);
const KEY = 'sk-not-a-real-key-probe-1111';
const KEY_LABEL = 'owner-private-label';
const ORIGIN = 'https://page.example.test';
const BURST = 4;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('classifier probe: the label token');
{
	const content = ['{"', 'label', '":"', 'un', 'clear', '"}'].map(token => ({ token, logprob: -0.1, top_logprobs: [] }));
	check('the label token is the first one inside the label value', Probe.labelTokenAt(content) === 3);
	check('a reply without a label holds no label token', Probe.labelTokenAt([{ token: '{}' }]) === null);
}

function startStandIn() {
	const requests = [];
	let decisions = 0;
	const server = http.createServer((request, response) => {
		const chunks = [];
		request.on('data', chunk => chunks.push(chunk));
		request.on('end', () => {
			let body = {};
			try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (error) { body = {}; }
			requests.push({ method: request.method, url: request.url, headers: request.headers, body });
			const cors = { 'Access-Control-Allow-Origin': '*' };
			if (request.method === 'OPTIONS') {
				response.writeHead(204, Object.assign({ 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'POST,OPTIONS' }, cors));
				response.end();
				return;
			}
			if (request.url === '/api/v1/key') {
				response.writeHead(200, { 'Content-Type': 'application/json' });
				response.end(JSON.stringify({ data: { label: KEY_LABEL, usage: 12.34, limit: null, is_free_tier: false, rate_limit: { requests: 10, interval: '10s' } } }));
				return;
			}
			if (request.url === '/api/alpha/decisions') {
				decisions += 1;
				if (body.provider) {
					response.writeHead(404, Object.assign({ 'Content-Type': 'application/json' }, cors));
					response.end(JSON.stringify({ error: { message: 'No endpoints found matching your data policy' } }));
					return;
				}
				// The fifth to the (fourth + burst)th decisions requests are the
				// burst; every second one of them is refused.
				if (decisions > 4 && decisions <= 4 + BURST && decisions % 2 === 0) {
					response.writeHead(429, Object.assign({ 'Content-Type': 'application/json', 'Retry-After': '2' }, cors));
					response.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } }));
					return;
				}
				const unclear = 0.8 + (decisions % 3) * 0.02;
				response.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'X-RateLimit-Limit': '10', 'X-RateLimit-Remaining': '9' }, cors));
				response.end(JSON.stringify({
					id: 'gen-dec-1',
					model: 'typesafe/jev-1.13-20260917',
					provider: 'TypeSafe',
					answers: { purpose: { type: 'choice', choice: 'unclear', confidence: 0.6, probabilities: { clear: Number((0.97 - unclear).toFixed(2)), unclear, cannot_tell: 0.03 } } },
					usage: { input_tokens: 310, output_tokens: 0, cost: 0.000013 },
				}));
				return;
			}
			if (request.url === '/api/v1/chat/completions') {
				const tokens = ['{"', 'label', '":"', 'un', 'clear', '"}'];
				response.writeHead(200, { 'Content-Type': 'application/json' });
				response.end(JSON.stringify({
					choices: [{
						message: { content: '{"label":"unclear"}' },
						finish_reason: 'stop',
						logprobs: { content: tokens.map(token => ({ token, logprob: token === 'un' ? Math.log(0.7) : 0, top_logprobs: token === 'un' ? [{ token: 'un', logprob: Math.log(0.7) }, { token: 'clear', logprob: Math.log(0.25) }, { token: 'cannot', logprob: Math.log(0.05) }] : [] })) },
					}],
				}));
				return;
			}
			response.writeHead(404, { 'Content-Type': 'application/json' });
			response.end('{}');
		});
	});
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
		base: `http://127.0.0.1:${server.address().port}/api/v1`,
		requests,
		close: () => new Promise(done => server.close(done)),
	})));
}

function run(args, withKey) {
	const env = Object.assign({}, process.env);
	delete env.FETTLE_AI_KEY;
	if (withKey) env.FETTLE_AI_KEY = KEY;
	return new Promise(resolve => {
		execFile(process.execPath, [PROBE, ...args], { cwd: ROOT, env, timeout: 120000 }, (error, stdout, stderr) => {
			resolve({ code: error ? error.code : 0, output: `${stdout}${stderr}` });
		});
	});
}

(async () => {
	console.log('classifier probe: against a stand-in');
	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-classifier-probe-'));
	const standIn = await startStandIn();
	const { code, output } = await run(['--base-url', standIn.base, '--chat-model', 'example-chat-model', '--origin', ORIGIN,
		'--repeats', '3', '--burst', String(BURST), '--record-dir', workspace], true);
	check('the probe runs and writes its record', code === 0 && /record: /.test(output), output);
	const files = fs.readdirSync(workspace);
	check('one dated record', files.length === 1 && /^probe-\d{4}-\d{2}-\d{2}\.md$/.test(files[0]), files.join());
	const record = files.length ? fs.readFileSync(path.join(workspace, files[0]), 'utf8') : '';
	const section = number => (record.split(/^## /m).find(part => part.startsWith(`${number}. `)) || '');
	const detailsOf = number => {
		const block = /```json\n([\s\S]*?)\n```/.exec(section(number));
		return block ? JSON.parse(block[1]) : {};
	};

	check('1: the documented reply shape is recognised, with its dated snapshot',
		detailsOf(1).shape === 'valid' && /\d{8}$/.test(detailsOf(1).modelEchoed || '')
		&& /"address": "\/api\/v1\/systemone"/.test(section(1)) && /"status": 404/.test(section(1)), section(1));
	check('2: a refused zero-data-retention object is reported as refused, with the service\'s reason',
		/Refused – /.test(section(2)) && /No endpoints found matching your data policy/.test(section(2)), section(2));
	check('3: usable CORS headers are reported as usable', (cors => [cors.origin, '*'].includes(cors['access-control-allow-origin'])
		&& Array.isArray(cors.replyAllowOrigin) && cors.replyAllowOrigin.length === 1 && [cors.origin, '*'].includes(cors.replyAllowOrigin[0]))(detailsOf(3)), section(3));
	check(`4: the burst's refusals are counted`, detailsOf(4).burst === BURST && (detailsOf(4).statuses || {})['429'] === 2 && (detailsOf(4).rateLimitHeaders || {})['retry-after'] === '2'
		&& /"x-ratelimit-limit": "10"/.test(section(4)) && /"interval": "10s"/.test(section(4)), section(4));
	check('5: repeated identical calls are compared', (detailsOf(5).calls || []).filter(call => !call.error).length === 3 && (detailsOf(5).choices || []).length === 1, section(5));
	check('6: top log-probabilities on the label token are found',
		(detailsOf(6).alternatives || []).length === 3 && /"labelToken": "un"/.test(section(6)), section(6));

	const decisionRequests = standIn.requests.filter(entry => entry.url === '/api/alpha/decisions' && entry.method === 'POST');
	check('every decisions request carries only the invented candidate and the pinned model',
		decisionRequests.length > 0 && decisionRequests.every(entry => entry.body.model === 'typesafe/jev-1.13' && entry.body.state.link_text === 'Read more'
			&& /example service/.test(entry.body.state.surrounding_text)));
	const chat = standIn.requests.find(entry => entry.url === '/api/v1/chat/completions');
	check('the log-probability request asks for top log-probabilities under a strict schema',
		!!chat && chat.body.logprobs === true && chat.body.top_logprobs === 5 && chat.body.response_format.json_schema.strict === true, JSON.stringify(chat && chat.body));
	check('the record names the host and never the key, the key\'s label or its spend',
		record.includes('Service: 127.0.0.1:') && !record.includes(KEY) && !record.includes(KEY_LABEL) && !record.includes('12.34'));
	check('the key never reaches the output', !output.includes(KEY));
	await standIn.close();

	console.log('classifier probe: refusals');
	const keyed = await run(['--base-url', 'https://ai.example.test/api/v1', `--api-key=${KEY}`], false);
	check('a key on the command line is refused', keyed.code === 2 && keyed.output.includes('FETTLE_AI_KEY') && !keyed.output.includes(KEY), keyed.output);
	const keyless = await run(['--base-url', 'https://ai.example.test/api/v1', '--record-dir', workspace], false);
	check('a missing key is refused before anything is sent', keyless.code === 1 && keyless.output.includes('FETTLE_AI_KEY'), keyless.output);
	const alias = await run(['--base-url', 'https://ai.example.test/api/v1', '--classifier-model', '~typesafe/jev-latest'], true);
	check('a moving model alias is refused', alias.code === 2 && alias.output.includes('--classifier-model'), alias.output);
	const plain = await run(['--base-url', 'http://ai.example.test/api/v1'], true);
	check('plain http to another machine is refused', plain.code === 2 && plain.output.includes('--base-url'), plain.output);
	const odd = await run(['--base-url', 'https://ai.example.test/custom'], true);
	check('an address the decisions path cannot be worked out from asks for it', odd.code === 2 && /--decisions-url/.test(odd.output), odd.output);

	fs.rmSync(workspace, { recursive: true, force: true });
	console.log(failures ? `\nFAILED (${failures})` : '\nAll classifier probe checks passed');
	process.exit(failures ? 1 : 0);
})();
