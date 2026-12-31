// Shared boot for the Workbench AI feature smokes.
//
// Boots the real Workbench through index.html's own script order with AI
// assistance already configured against the local OpenAI-compatible mock, so
// each smoke drives the surface a browser would and can then assert exactly
// what was sent.
//
// jsdom has no network of its own, and handing Node's global fetch a jsdom
// AbortSignal is not a supported pairing, so window.fetch is a small adapter
// over Node's http talking to the mock. Everything FettleAi reads off a
// response — ok, status, headers.get, text() — is supplied.
//
// tests/run_all.js discovers smoke_*.js only, so this helper is never run as
// a smoke in its own right.
//
//   const { bootAiWorkbench } = require('./helpers/ai-workbench');
//   const kit = await bootAiWorkbench({
//     audit: { ... },
//     features: { 'summary-draft': true },
//     completions: [{ status: 200, json: chatReply({ ... }) }],
//     serviceBaseUrl: 'https://openrouter.ai/api/v1',  // optional; the mock's own by default
//     zeroDataRetention: false,                        // optional; unset unless a smoke says so
//     route: record => entryOrNull,                    // optional; answers parallel requests by what each is
//     coach: true,                                     // optional; false by default, null leaves it unanswered
//     coachGrounding: 'model',                         // optional; unset unless a smoke says so
//     writingMode: 'proofread',                        // optional; unset unless a smoke says so
//   });
//   kit.window / kit.document / kit.mock / kit.sentBody() / kit.settle()
//   kit.key(element, 'Escape') / kit.announced(near) / kit.abortedRequests()
//   kit.inFlight()
//   kit.close();
'use strict';

const http = require('http');
const { ROOT, bootWorkbench, whenWorkbenchBooted } = require('./boot-workbench');
const { startMockAi } = require('./openai-mock');
const { FIXTURE_KEY, MODEL, chatReply, sampleAudit } = require('./ai-fixtures');

// Every request is dialled at the mock whatever address the Workbench was
// configured with, so a smoke can configure a real service host — the routing
// restrictions a host earns are decided from the configured address — while
// the traffic still ends at the local mock and nothing leaves the machine.
// A request whose signal is aborted is torn down and rejected as an abort,
// as a browser's fetch does, and counted, so a smoke can prove Cancel
// reached the network layer rather than only hiding the answer.
//
// Once the page is closed, a request still in flight is torn down and never
// settles, as a browser runs no page script after unload. Without that, an
// answer arriving after teardown runs the page's handlers against a window
// that has no document. Opening AI assistance asks for the model list, so
// a smoke that closes soon after can leave that request in flight.
function nodeBackedFetch(mock, log = { aborted: 0 }, page = { closed: false, inFlight: new Set() }) {
	return (url, init = {}) => new Promise((settleResolve, settleReject) => {
		let request = null;
		const live = settle => value => {
			page.inFlight.delete(request);
			if (!page.closed) settle(value);
		};
		const resolve = live(settleResolve);
		const reject = live(settleReject);
		if (page.closed) return;
		const target = new URL(String(url));
		const signal = init.signal;
		if (signal && signal.aborted) {
			log.aborted += 1;
			reject(Object.assign(new Error('The request was aborted.'), { name: 'AbortError' }));
			return;
		}
		request = http.request({
			host: '127.0.0.1',
			port: mock.port,
			path: `${target.pathname}${target.search}`,
			method: init.method || 'GET',
			headers: init.headers || {},
			agent: false,
		}, response => {
			const chunks = [];
			response.on('data', chunk => chunks.push(chunk));
			response.on('end', () => {
				const text = Buffer.concat(chunks).toString('utf8');
				resolve({
					ok: response.statusCode >= 200 && response.statusCode < 300,
					status: response.statusCode,
					headers: { get: name => response.headers[String(name).toLowerCase()] ?? null },
					body: null,
					text: () => Promise.resolve(text),
				});
			});
		});
		page.inFlight.add(request);
		request.on('error', reject);
		if (signal && typeof signal.addEventListener === 'function') {
			signal.addEventListener('abort', () => {
				if (page.closed) return;
				log.aborted += 1;
				request.destroy();
				reject(Object.assign(new Error('The request was aborted.'), { name: 'AbortError' }));
			});
		}
		if (init.body) request.write(init.body);
		request.end();
	});
}

function installExecCommand(window) {
	const calls = [];
	window.document.execCommand = function (command, showUI, value) {
		calls.push({ command, value });
		const field = window.document.activeElement;
		if (!['insertText', 'delete'].includes(command) || !field || field.tagName !== 'TEXTAREA') return false;
		const start = typeof field.selectionStart === 'number' ? field.selectionStart : field.value.length;
		const end = typeof field.selectionEnd === 'number' ? field.selectionEnd : field.value.length;
		const inserted = command === 'insertText' ? String(value || '') : '';
		field.value = `${field.value.slice(0, start)}${inserted}${field.value.slice(end)}`;
		field.setSelectionRange(start + inserted.length, start + inserted.length);
		return true;
	};
	return calls;
}

async function bootAiWorkbench(options = {}) {
	const mock = await startMockAi({ completions: options.completions || [], route: options.route });
	const enabled = options.enabled !== false;
	// The address the Workbench is configured with. It defaults to the mock's
	// own; a smoke that needs a particular service host names one, and the
	// fetch adapter still dials the mock.
	const baseUrl = options.serviceBaseUrl || mock.url;
	const preferences = {
		version: 1,
		enabled,
		baseUrl,
		model: MODEL,
		visionModel: '',
		features: options.features || {},
		contextOptions: options.contextOptions || {},
		pixelsEnabled: false,
	};
	// Left unset unless a smoke says otherwise, so the stored default is the
	// one an auditor who never opened the dialog would have.
	if (options.zeroDataRetention !== undefined) preferences.zeroDataRetention = options.zeroDataRetention;
	// The Testing coach question is answered "no" unless a smoke says
	// otherwise, so the one-time offer stays out of the way of every feature
	// smoke; `coach: null` leaves it never answered, as a new auditor has it.
	const coach = options.coach === undefined ? false : options.coach;
	if (typeof coach === 'boolean') preferences.coach = coach;
	if (options.coachGrounding !== undefined) preferences.coachGrounding = options.coachGrounding;
	// Writing help runs in the default mode unless a smoke names another.
	if (options.writingMode !== undefined) preferences.writingMode = options.writingMode;
	const fetchLog = { aborted: 0 };
	const page = { closed: false, inFlight: new Set() };
	const boot = bootWorkbench({
		beforeScripts(window) {
			window.localStorage.setItem('a11yAuditData', JSON.stringify(options.audit || {}));
			window.localStorage.setItem('a11yAiSettings', JSON.stringify(preferences));
			if (options.withKey !== false) {
				window.sessionStorage.setItem('fettleAiConfig', JSON.stringify({
					version: 1,
					baseUrl,
					model: MODEL,
					visionModel: '',
					apiKey: FIXTURE_KEY,
					keyOrigin: new URL(baseUrl).origin,
					source: 'settings',
				}));
			}
			window.fetch = nodeBackedFetch(mock, fetchLog, page);
			if (typeof options.beforeScripts === 'function') options.beforeScripts(window);
		},
	});
	// A smoke that brings an IndexedDB has the stored audit read from it first.
	await whenWorkbenchBooted(boot.window);

	const completions = () => mock.requests.filter(entry => /\/chat\/completions$/.test(entry.path));

	return {
		ROOT,
		mock,
		window: boot.window,
		document: boot.document,
		MODEL,
		FIXTURE_KEY,
		completions,
		// How many requests an abort signal tore down.
		abortedRequests: () => fetchLog.aborted,
		// A key press on an element, bubbling as a real one does.
		key: (element, key) => element.dispatchEvent(new boot.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
		// The latest polite announcement: the one inside an open dialog when
		// the surface sits in one, the page's own otherwise.
		announced: (near = null) => {
			const dialog = near && near.closest ? near.closest('[aria-modal="true"]') : null;
			const region = dialog ? dialog.querySelector(':scope > .ai-announcer') : boot.document.getElementById('app-announcer');
			return region ? region.textContent : '';
		},
		// The body of the one request that was sent, for the golden fixture.
		sentBody: (index = 0) => (completions()[index] || {}).body || null,
		// The context object the feature built, read back out of the fenced
		// user message exactly as the service received it.
		sentContext: (index = 0) => {
			const body = (completions()[index] || {}).body;
			const user = body && body.messages ? body.messages[body.messages.length - 1].content : '';
			const match = /<<<AUDITPAD-DATA:[^>]*>>>\n([\s\S]*)\n<<<END-AUDITPAD-DATA:/.exec(String(user));
			return match ? JSON.parse(match[1]) : null;
		},
		click: element => element.dispatchEvent(new boot.window.Event('click', { bubbles: true })),
		type: (element, value) => {
			element.value = value;
			element.dispatchEvent(new boot.window.Event('input', { bubbles: true }));
		},
		// Typing is written to storage on a delay; leaving a field ends that
		// wait, and this is that moment.
		flush: () => boot.document.dispatchEvent(new boot.window.Event('change', { bubbles: true })),
		// Where the smoke brought an IndexedDB, the audit is stored in it.
		stored: () => {
			const memory = boot.window.indexedDB && boot.window.indexedDB.memory;
			const kv = memory && memory.stores.get('kv');
			const text = kv && kv.has('a11yAuditData') ? kv.get('a11yAuditData') : boot.window.localStorage.getItem('a11yAuditData');
			return JSON.parse(text || 'null');
		},
		// Waits `ms`, then for every request still on its way to or from the
		// mock, then `ms` again for what its answer renders. A busy machine
		// stretches the trip to the mock past any fixed wait, so the trip is
		// waited out; answers the mock holds back on purpose are not.
		settle: async (ms = 40) => {
			const pause = wait => new Promise(resolve => setTimeout(resolve, wait));
			await pause(ms);
			const inTransit = () => page.inFlight.size > mock.held();
			if (!inTransit()) return;
			const end = Date.now() + 10000;
			while (inTransit() && Date.now() < end) await pause(10);
			await pause(ms);
		},
		// Waits for what a reply renders rather than a fixed time, so a busy
		// machine running smokes side by side cannot outrun a short settle.
		until: async (find, ms = 10000) => {
			const end = Date.now() + ms;
			let found = find();
			while (!found && Date.now() < end) {
				await new Promise(resolve => setTimeout(resolve, 20));
				found = find();
			}
			return found;
		},
		idle: async (ms = 10000) => {
			const end = Date.now() + ms;
			while (page.inFlight.size > 0 && Date.now() < end) {
				await new Promise(resolve => setTimeout(resolve, 20));
			}
			await new Promise(resolve => setTimeout(resolve, 20));
		},
		// How many requests are still waiting on the service.
		inFlight: () => page.inFlight.size,
		close: async () => {
			page.closed = true;
			page.inFlight.forEach(request => request.destroy());
			page.inFlight.clear();
			boot.close();
			await mock.close();
		},
	};
}

module.exports = { bootAiWorkbench, chatReply, installExecCommand, sampleAudit, FIXTURE_KEY, MODEL };
