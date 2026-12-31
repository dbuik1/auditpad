// A local OpenAI-compatible service for the AI smokes.
//
// Node's own http only, bound to 127.0.0.1 on an ephemeral port. Every
// request is recorded whole — method, path, headers and parsed body — so a
// smoke can assert what was sent as strictly as what came back.
//
// tests/run_all.js discovers smoke_*.js only, so this helper is never run as
// a smoke in its own right.
//
//   const { startMockAi } = require('./helpers/openai-mock');
//   const mock = await startMockAi({
//     completions: [
//       { status: 429, headers: { 'Retry-After': '1' } },
//       { status: 200, json: { choices: [{ message: { content: '{}' } }] } },
//     ],
//   });
//   mock.url       -> 'http://127.0.0.1:41234/v1'
//   mock.requests  -> [{ method, path, headers, body }, …]
//   await mock.close();
//
// A queue entry is consumed per request and the last entry repeats, so a
// one-entry queue answers every call the same way. An entry with
// `hang: true` never answers, which is how the timeout path is exercised.
// An entry with `gate` waits until `gate.release()` resolves, and
// resolves `gate.arrived` when the request arrives. An entry with `sse: [...]`
// answers as an event stream, and one with `delayMs` answers after that long.
//
// Two requests sent in parallel reach the mock in no fixed order, so a smoke
// that sends them can pass `route(record)`: it sees each completion request
// as recorded and returns the entry that answers it, or null to take the
// next entry from the queue.
'use strict';

const http = require('http');

function createGate() {
	let release = null;
	let markArrived = null;
	const promise = new Promise(resolve => { release = resolve; });
	const arrived = new Promise(resolve => { markArrived = resolve; });
	return { promise, release, arrived, _arrive: markArrived };
}

function nextFrom(queue, state, key) {
	const list = Array.isArray(queue) ? queue : [queue];
	if (!list.length) return null;
	const index = Math.min(state[key] || 0, list.length - 1);
	state[key] = (state[key] || 0) + 1;
	return list[index];
}

function startMockAi(options = {}) {
	const state = {};
	const requests = [];
	const open = new Set();

	const server = http.createServer((request, response) => {
		const chunks = [];
		request.on('data', chunk => chunks.push(chunk));
		request.on('end', () => {
			const raw = Buffer.concat(chunks).toString('utf8');
			let parsedBody = null;
			try { parsedBody = raw ? JSON.parse(raw) : null; } catch (error) { parsedBody = raw; }
			const record = {
				method: request.method,
				path: request.url,
				headers: Object.assign({}, request.headers),
				body: parsedBody,
				raw,
			};
			requests.push(record);

			const cors = options.cors === true
				? {
					'Access-Control-Allow-Origin': '*',
					'Access-Control-Allow-Headers': 'authorization,content-type',
					'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
				}
				: {};

			if (request.method === 'OPTIONS') {
				response.writeHead(options.cors === true ? 204 : 403, cors);
				response.end();
				return;
			}

			let entry = null;
			if (/\/chat\/completions$/.test(request.url)) {
				const routed = typeof options.route === 'function' ? options.route(record) : null;
				entry = routed || nextFrom(options.completions, state, 'completions');
			}
			else if (/\/models$/.test(request.url)) entry = nextFrom(options.models || { status: 200, json: { data: [{ id: 'test-model' }] } }, state, 'models');
			else if (/\/costs$/.test(request.url)) entry = nextFrom(options.costs || { status: 404 }, state, 'costs');

			if (!entry) {
				response.writeHead(404, Object.assign({ 'Content-Type': 'application/json' }, cors));
				response.end('{"error":"no route"}');
				return;
			}
			if (entry.hang) {
				open.add(response);
				return;
			}
			const answer = () => {
				const headers = Object.assign({}, cors, entry.headers || {});
				if (Array.isArray(entry.sse)) {
					headers['Content-Type'] = 'text/event-stream';
					response.writeHead(entry.status || 200, headers);
					entry.sse.forEach(frame => {
						response.write(`data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`);
					});
					response.end();
					return;
				}
				headers['Content-Type'] = headers['Content-Type'] || 'application/json';
				response.writeHead(entry.status || 200, headers);
				response.end(entry.body !== undefined ? String(entry.body) : JSON.stringify(entry.json || {}));
			};
			if (entry.gate) {
				open.add(response);
				if (typeof entry.gate._arrive === 'function') entry.gate._arrive(record);
				Promise.resolve(entry.gate.promise).then(() => {
					open.delete(response);
					if (!response.destroyed) answer();
				});
				return;
			}
			if (entry.delayMs) {
				open.add(response);
				setTimeout(() => {
					open.delete(response);
					if (!response.destroyed) answer();
				}, entry.delayMs);
				return;
			}
			answer();
		});
	});

	return new Promise(resolve => {
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();
			resolve({
				url: `http://127.0.0.1:${port}/v1`,
				port,
				requests,
				// Answers held back on purpose (hang, gate, delayMs): a smoke
				// waiting out the transport leaves these alone.
				held: () => open.size,
				reset() { requests.length = 0; Object.keys(state).forEach(key => { delete state[key]; }); },
				close() {
					open.forEach(response => { try { response.destroy(); } catch (error) { /* already closed */ } });
					open.clear();
					return new Promise(done => server.close(done));
				},
			});
		});
	});
}

module.exports = { startMockAi, createGate };
