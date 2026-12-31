// why-test: data loss – when the browser refused to store the audit session,
// the panel's save failed with no message, so the auditor kept working on
// changes that were never kept. Drives the real sidepanel.html and
// sidepanel.js in jsdom against a store that refuses writes, then lets
// writes through and saves again.
//
// Run: node extension/tests/smoke_session_save_failure.js   (requires jsdom at the repo root)
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const PAGE = 'https://example.test/';

let failures = 0;
function check(cond, msg) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg); failures++; }
}
const wait = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const unhandled = [];
process.on('unhandledRejection', reason => { unhandled.push(String(reason && reason.message || reason)); });

(async () => {
	const vc = new VirtualConsole();
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	win.addEventListener('unhandledrejection', event => { unhandled.push(String(event.reason && event.reason.message || event.reason)); });
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
	const local = {
		session: { runId: 'run-smoke-1', settings: {}, pages: {}, findings: [], samplePlan: [{ url: PAGE, name: 'Home page' }], parked: [], rev: 'worker-0' },
		panelSettings: { tutorialDone: 'dismissed', panelView: 'session' },
	};
	const listeners = [];
	let refuse = true;
	let held = null;
	let eventFirst = false;
	const sent = [];
	const localArea = {
		get: keys => {
			const out = {};
			(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in local) out[k] = clone(local[k]); });
			return Promise.resolve(out);
		},
		set: obj => {
			if (refuse && 'session' in obj) return Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
			// The browser copies the value when the write is asked for.
			if (held && 'session' in obj) { const asked = clone(obj); return held.then(() => localArea.set(asked)); }
			const changes = {};
			Object.keys(obj).forEach(k => { const value = clone(obj[k]); changes[k] = { oldValue: local[k], newValue: value }; local[k] = value; });
			setTimeout(() => listeners.forEach(fn => fn(clone(changes), 'local')), 0);
			if (eventFirst && 'session' in obj) return wait(120);
			return Promise.resolve();
		},
		remove: () => Promise.resolve(),
	};
	win.chrome = {
		storage: { local: localArea, session: { get: () => Promise.resolve({}), set: () => Promise.resolve(), remove: () => Promise.resolve() }, onChanged: { addListener: fn => listeners.push(fn) } },
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: PAGE, title: 'Example' } });
				// The worker's own write meets the same full store.
				if (message && message.type === 'scanner:session-write') return Promise.resolve({ ok: false, error: 'QUOTA_BYTES quota exceeded' });
				if (message && message.type === 'scanner:bridge-check') return Promise.resolve({ ok: true, workbench: true, origin: 'https://workbench.example' });
				// The worker sends what the store holds when the message arrives.
				if (message && message.type === 'scanner:bridge-send') {
					sent.push(clone(local.session));
					return Promise.resolve({ ok: true, summary: 'done' });
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('no network in this smoke'));
	for (const file of SHARED) win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await wait(); await wait();
	const doc = win.document;
	const press = element => element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));

	press(doc.querySelector('#coverage-list button[data-act="rename-page"]'));
	await wait();
	doc.querySelector('#coverage-list input[data-rename-input]').value = 'Renamed home page';
	press(doc.querySelector('#coverage-list button[data-act="confirm-rename"]'));
	await wait(); await wait();

	const alert = doc.getElementById('save-failed');
	check(unhandled.length === 0, `a refused save raises no unhandled error (${unhandled.join('; ')})`);
	check(!!alert && !alert.hidden, 'a refused save shows a message the auditor can see');
	check(!!alert && alert.getAttribute('role') === 'alert', 'the message is announced at once');
	check(!!alert && /not saved/i.test(alert.textContent), `the message says the change was not saved (${alert && alert.textContent.trim()})`);
	check(local.session.samplePlan[0].name === 'Home page', 'nothing pretends the change was stored');
	const send = doc.getElementById('bridge-send-btn');
	press(send);
	await wait(); await wait();
	check(sent.length === 0 && /not saved/i.test(doc.getElementById('export-status').textContent), 'Send to Workbench sends nothing while the latest change is unsaved, and says so');
	check(!send.disabled, 'and it can be pressed again');

	const retry = doc.getElementById('save-failed-retry');
	check(!!retry, 'the message offers a way to save again');

	refuse = false;
	if (retry) press(retry);
	await wait(); await wait();
	check(local.session.samplePlan[0].name === 'Renamed home page', 'saving again once the store takes writes keeps the change');
	check(!!alert && alert.hidden, 'the message goes once a save succeeds');

	let finish;
	held = new Promise(resolve => { finish = resolve; }).then(() => { held = null; });
	doc.querySelector('#scan-site-content input[value="yes"]').click();
	press(send);
	await wait(); await wait();
	check(sent.length === 0, 'Send to Workbench waits for a save in progress');
	finish();
	await wait(); await wait(); await wait();
	check(sent.length === 1 && sent[0].guided?.contentAuthoring === true, 'and then sends the answer just chosen');

	// The panel writes the store itself here. Each case holds that write, and
	// one lets its change event reach the panel before the write settles.
	const choose = answer => doc.querySelector(`#scan-site-content input[value="${answer}"]`).click();
	const shown = () => doc.querySelector('#scan-site-content input:checked')?.value;
	const stored = () => win.ScannerGuided.peopleCanAddAnswer(local.session.guided);
	const settled = async () => { for (let i = 0; i < 6; i++) await wait(); };
	const hold = () => {
		let release;
		held = new Promise(resolve => { release = resolve; }).then(() => { held = null; });
		return release;
	};
	for (const [first, then] of [['yes', 'no'], ['no', 'yes'], ['yes', 'unsure'], ['no', 'unsure']]) {
		choose(then);
		await settled();
		sent.length = 0;
		const release = hold();
		choose(first);
		await wait();
		choose(then);
		press(send);
		release();
		await settled();
		check(shown() === then && stored() === then && sent.length === 1 && win.ScannerGuided.peopleCanAddAnswer(sent[0].guided) === then,
			`${first} being written, then ${then} chosen and sent: ${then} is shown, stored and sent (${shown()}, ${stored()})`);
	}
	choose('yes');
	await settled();
	sent.length = 0;
	const release = hold();
	press(send);
	await wait();
	choose('no');
	release();
	await settled();
	check(sent.length === 1 && stored() === 'no' && win.ScannerGuided.peopleCanAddAnswer(sent[0].guided) === 'no', 'an answer changed while Send is still saving is the one sent');

	eventFirst = true;
	choose('yes');
	await wait();
	choose('no');
	await settled(); await settled();
	check(shown() === 'no' && stored() === 'no', `a change event that arrives before its write settles does not bring the older answer back (${shown()}, ${stored()})`);
	eventFirst = false;

	// A new audit has no run id until the worker gives it one, which can
	// happen while an answer is still waiting to be saved.
	const identified = () => {
		const oldValue = clone(local.session);
		local.session = { ...oldValue, runId: 'run-new', writes: (Number(oldValue.writes) || 0) + 1, rev: 'worker-names-it' };
		listeners.forEach(fn => fn(clone({ session: { oldValue, newValue: local.session } }), 'local'));
	};
	delete local.session.runId;
	local.session = { ...local.session, rev: 'worker-new', writes: (Number(local.session.writes) || 0) + 1 };
	listeners.forEach(fn => fn(clone({ session: { newValue: local.session } }), 'local'));
	await settled();
	sent.length = 0;
	const letGo = hold();
	choose('no');
	await wait();
	choose('yes');
	press(send);
	identified();
	letGo();
	await settled(); await settled();
	check(shown() === 'yes' && stored() === 'yes' && local.session.runId === 'run-new' && sent.length === 1 && win.ScannerGuided.peopleCanAddAnswer(sent[0].guided) === 'yes',
		`the last answer stays when the worker gives a new audit its run id during a save (${shown()}, ${stored()}, ${local.session.runId})`);

	const unnamed = { ...clone(local.session), rev: 'worker-late', writes: 1, guided: win.ScannerGuided.defaultGuided() };
	delete unnamed.runId;
	listeners.forEach(fn => fn(clone({ session: { newValue: unnamed } }), 'local'));
	await settled();
	check(shown() === 'yes', 'news from before the audit had a run id, arriving late, changes nothing');

	const other = { ...clone(local.session), runId: 'run-other', rev: 'worker-other', writes: 1, guided: win.ScannerGuided.defaultGuided() };
	local.session = other;
	listeners.forEach(fn => fn(clone({ session: { newValue: other } }), 'local'));
	await settled();
	check(shown() !== 'yes' && stored() !== 'yes', 'an audit with another run id takes nothing from this one');

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('Session save failure checks passed');
	process.exit(0);
})();
