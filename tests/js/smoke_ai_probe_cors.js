// Focused smoke for tools/ai-probe.js --check cors against a local stand-in.
//
// A browser discards a reply whose Access-Control-Allow-Origin header comes
// more than once, even when the preflight passed. The probe sends one real
// single-token completion from a web origin and lists every value the reply
// carries. What this pins:
//   - the reply is requested with the origin, the key and a one-token body;
//   - a repeated header is listed value by value and named as discarded;
//   - a single matching value is reported as readable;
//   - without a key no completion is sent;
//   - the key never reaches the probe's output.
//
// The stand-in listens on 127.0.0.1, port 0; nothing reaches a network. The
// fixture credential is an obvious non-secret.
//
// Run: node tests/js/smoke_ai_probe_cors.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const http = require('http');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PROBE = path.join(ROOT, 'tools', 'ai-probe.js');
const KEY = 'sk-not-a-real-key-probe-0000';
const ORIGIN = 'https://page.example.test';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

function startStandIn(replyOrigins) {
	const requests = [];
	const server = http.createServer((request, response) => {
		const chunks = [];
		request.on('data', chunk => chunks.push(chunk));
		request.on('end', () => {
			requests.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
			if (request.method === 'OPTIONS') {
				response.writeHead(204, {
					'Access-Control-Allow-Origin': '*',
					'Access-Control-Allow-Headers': 'authorization,content-type',
					'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
				});
				response.end();
				return;
			}
			const headers = { 'Content-Type': 'application/json' };
			if (replyOrigins.length) headers['Access-Control-Allow-Origin'] = replyOrigins;
			response.writeHead(200, headers);
			response.end(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'length' }] }));
		});
	});
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
		base: `http://127.0.0.1:${server.address().port}/v1`,
		requests,
		close: () => new Promise(done => server.close(done)),
	})));
}

function probe(base, withKey) {
	const env = Object.assign({}, process.env);
	delete env.FETTLE_AI_KEY;
	if (withKey) env.FETTLE_AI_KEY = KEY;
	return new Promise(resolve => {
		execFile(process.execPath, [PROBE, '--base-url', base, '--model', 'example-model', '--origin', ORIGIN, '--check', 'cors'],
			{ env, timeout: 60000 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
	});
}

(async () => {
	console.log('ai-probe --check cors');
	{
		const standIn = await startStandIn([ORIGIN, '*']);
		const { code, output } = await probe(standIn.base, true);
		await standIn.close();
		const post = standIn.requests.find(entry => entry.method === 'POST');
		let body = {};
		try { body = JSON.parse(post ? post.body : '{}'); } catch (error) { body = {}; }
		check('the probe exits cleanly', code === 0, output);
		check('one real completion is sent from the web origin with the key and a one-token body',
			!!post && post.url === '/v1/chat/completions' && post.headers.origin === ORIGIN
			&& post.headers.authorization === `Bearer ${KEY}` && body.max_tokens === 1 && body.response_format === undefined, JSON.stringify(post));
		check('each repeated value is listed', output.includes(`(1 of 2): ${ORIGIN}`) && output.includes('(2 of 2): *'), output);
		check('a repeated header is named as one browsers discard',
			output.includes('Access-Control-Allow-Origin'), output);
		check('the key never reaches the output', !output.includes(KEY));
	}
	{
		const standIn = await startStandIn(['*']);
		const { output } = await probe(standIn.base, true);
		await standIn.close();
		check('a single allowing value is reported as readable',
			output.includes('(1 of 1): *') && !output.includes('Access-Control-Allow-Origin') && !output.includes('more than once'), output);
	}
	{
		const standIn = await startStandIn([ORIGIN, '*']);
		const { output } = await probe(standIn.base, false);
		await standIn.close();
		check('without a key no completion is sent, and the output says how to send one',
			!standIn.requests.some(entry => entry.method === 'POST') && output.includes('FETTLE_AI_KEY'), output);
	}
	console.log(failures ? `\nFAILED (${failures})` : '\nAll ai-probe cors checks passed');
	process.exit(failures ? 1 : 0);
})();
