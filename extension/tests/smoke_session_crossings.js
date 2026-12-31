// Two Scanner audits, two panels or a Clear crossing a save that is still being
// written, through the real panel, worker and merge.
//
// why-test: data loss – a cleared audit came back, an entry was dropped or
// saved into the wrong audit, and an export carried another audit's answer.
//
// Run: node extension/tests/smoke_session_crossings.js   (requires jsdom)
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const clone = value => value === undefined ? value : JSON.parse(JSON.stringify(value));
const sessionKey = 'session';
function gate() {
	let open;
	const wait = new Promise(resolve => { open = resolve; });
	return { wait, open };
}
async function until(test, name) {
	for (let i = 0; i < 300; i++) {
		if (test()) return;
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error('Timed out waiting for ' + name);
}
const event = () => ({
	listeners: [],
	addListener(fn) { this.listeners.push(fn); },
	removeListener(fn) { this.listeners = this.listeners.filter(listener => listener !== fn); },
	emit(...args) { return Promise.all(this.listeners.map(fn => fn(...args))); }
});
function component(overrides = {}) {
	return new Proxy(overrides, { get(target, key) { return key in target ? target[key] : /^on[A-Z]/.test(key) ? (target[key] = event()) : undefined; } });
}

async function fixture({ blank = false, runId = 'synthetic-run', answer = '', entries = [] } = {}) {
	const guided = require(path.join(root, 'shared', 'guided.js'));
	const g = guided.defaultGuided();
	if (answer) guided.setPeopleCanAddAnswer(g, answer);
	if (entries.length) guided.setPeopleContent(g, entries);
	const data = blank ? {} : { session: {
		runId, createdAt: '2026-01-01T00:00:00.000Z', writes: 1,
		browser: { name: 'Chromium', version: '100' }, scannerVersion: '1.0.0',
		pages: {}, findings: [], samplePlan: [], parked: [], guided: g, settings: { includeTagStrip: true },
	} };
	const io = { exports: [], downloads: [], pendingEvents: [], holdEvents: false, refuse: false, writes: 0, bridgeCalls: 0 };
	const changes = event();
	let snapshot = data;
	function deliver(changeset, area) {
		return changes.emit(clone(changeset), area);
	}
	const storage = area => ({
		async get(keys) {
			const source = area === 'local' ? snapshot : {};
			return clone(Object.fromEntries((keys == null ? Object.keys(source) : [].concat(keys)).filter(key => key in source).map(key => [key, source[key]])));
		},
		async set(values) {
			values = clone(values);
			if (area === 'local' && sessionKey in values) {
				io.writes++;
				if (io.refuse) throw Error('Synthetic store refusal');
				if (io.beforeWrite) await io.beforeWrite(values.session);
			}
			if (area !== 'local') return;
			for (const [key, next] of Object.entries(values)) {
				const old = snapshot[key];
				snapshot[key] = next;
				const change = { [key]: { oldValue: old, newValue: next } };
				if (io.holdEvents && key === sessionKey) io.pendingEvents.push(change);
				else await deliver(change, area);
			}
			if (sessionKey in values && io.afterWrite) await io.afterWrite(values.session);
		},
		async remove(keys) {
			for (const key of [].concat(keys)) {
				const old = snapshot[key];
				delete snapshot[key];
				await deliver({ [key]: { oldValue: old } }, area);
			}
		},
	});
	const local = storage('local'), scratch = storage('session'), sync = storage('sync');
	const runtimeBase = {
		id: 'synthetic-extension',
		getURL: suffix => 'chrome-extension://synthetic-extension/' + suffix,
		getManifest: () => ({ version: '1.0.0' }),
	};
	// The browser's lock manager, one for the worker and every panel.
	const tails = new Map();
	const locks = { request(name, task) {
		const run = (tails.get(name) || Promise.resolve()).then(() => task());
		tails.set(name, run.catch(() => {}));
		return run;
	} };
	const worker = vm.createContext({
		URL, TextEncoder, TextDecoder, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval, clearInterval,
		navigator: { userAgent: 'Chrome/100.0', locks }, console,
		chrome: {
			runtime: component({ ...runtimeBase }), storage: { local, session: scratch, sync, onChanged: changes },
			windows: component(), tabs: component(), action: component(), commands: component(), scripting: component(),
			sidePanel: component(), alarms: component(), downloads: component(), permissions: component(),
		},
	});
	worker.importScripts = (...files) => files.forEach(file => {
		assert(!/(^|\/)(private|team)(\/|$)/.test(file));
		vm.runInContext(read(file.replace(/^\//, '')), worker, { filename: file });
	});
	vm.runInContext(read('background/service-worker.js') + `
		globalThis.__smoke = { getSession, setSession };
		bridgeTab = async () => ({ id: 2, url: 'https://workbench.example.test/' });
		focusBridgeTab = async () => {};
		sendToTab = async (id, message) => __toTab(message);
	`, worker, { filename: 'service-worker.js' });
	worker.__toTab = async message => {
		if (message.type === 'bridge:check') return { workbench: true };
		assert.equal(message.type, 'bridge:send-export');
		io.exports.push(clone(message.payload));
		return { ok: true, summary: 'synthetic receipt' };
	};
	const panelRuntime = component({
		...runtimeBase,
		async sendMessage(message) {
			message = clone(message);
			if (message.type === 'scanner:get-page-tab') return { ok: true, tab: { id: 1, windowId: 1, url: 'https://sample.example.test/', title: 'Synthetic page', workability: 'workable' } };
			if (message.type === 'scanner:bridge-send') io.bridgeCalls++;
			if (message.type === 'scanner:session-write' && io.direct) return undefined;
			const receivers = worker.chrome.runtime.onMessage.listeners;
			const sender = { id: runtimeBase.id, url: runtimeBase.getURL('sidepanel/sidepanel.html') };
			return new Promise(resolve => {
				for (const receive of receivers) if (receive(message, sender, reply => resolve(clone(reply)))) return;
				resolve(undefined);
			});
		}
	});
	const panelChrome = {
		runtime: panelRuntime, storage: { local, session: scratch, sync, onChanged: changes },
		windows: component(), tabs: component({ getCurrent: callback => callback(undefined), query: async () => [] }), scripting: component(), sidePanel: component(), commands: component({ getAll: async () => [] }),
	};
	async function openPanel() {
		const virtual = new VirtualConsole();
		virtual.on('jsdomError', err => { throw err.detail || err; });
		const html = read('sidepanel/sidepanel.html');
		const priorListeners = changes.listeners.length;
		const dom = new JSDOM(html, { url: runtimeBase.getURL('sidepanel/sidepanel.html'), runScripts: 'outside-only', virtualConsole: virtual });
		const w = dom.window;
		w.chrome = panelChrome;
		Object.defineProperty(w.navigator, 'locks', { value: locks });
		w.HTMLElement.prototype.scrollIntoView = function () {};
		w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
		w.__downloads = io.downloads;
		const scripts = html.replace(/<!--[\s\S]*?-->/g, '');
		for (const match of scripts.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/g)) {
			const file = path.posix.normalize(path.posix.join('sidepanel', match[1]));
			assert(!/(^|\/)(private|team)(\/|$)/.test(file));
			let source = read(file);
			if (file.endsWith('/sidepanel.js')) source = source
				.replace("catch(() => { /* the panel opens on whatever it already knows */ })", "catch(error => { window.__bootError = error; })")
				.replace('}());', `
					downloadJson = (name, data) => window.__downloads.push({ name, data });
					window.__smoke = { handleBridgeSend, save: () => latestSave, held: () => session, setPanelView };
				}());`);
			w.eval(source + '\n//# sourceURL=' + file);
		}
		await until(() => w.__bootError || changes.listeners.length > priorListeners, 'panel startup');
		if (w.__bootError) throw w.__bootError;
		const q = s => w.document.querySelector(s);
		const choose = value => q('#scan-site-content input[value="' + value + '"]').click();
		const shown = () => q('#scan-site-content input:checked').value;
		const workerGet = () => worker.__smoke.getSession(sessionKey);
		const workerSave = value => worker.__smoke.setSession(value, sessionKey);
		const stored = () => clone(snapshot.session);
		return { dom, w, io, q, worker, choose, shown, workerGet, workerSave, deliver, stored, get panel() { return w.__smoke.held(); } };
	}
	return Object.assign(await openPanel(), { openPanel });
}

async function openLog(f, who, kind) {
	await f.w.__smoke.setPanelView('guided');
	f.q('#guided-log-btn').click();
	assert.equal(f.q('#guided-log-menu').hidden, false);
	f.q('#guided-people-btn').click();
	assert.equal(f.q('#guided-log-form').hidden, false);
	f.q('#log-who').value = who;
	f.q('#log-kinds input[value="' + kind + '"]').click();
	return () => f.q('#guided-log-form [data-log-save]')?.click();
}

// A page the worker can scan. `reading` runs while the page is being read.
function scannable(f, reading) {
	const page = { id: 1, windowId: 1, status: 'complete', url: 'https://sample.example.test/', title: 'Synthetic page' };
	const { tabs, scripting } = f.worker.chrome;
	const opened = [];
	const at = id => ({ ...page, id, url: opened.at(-1) || page.url });
	Object.assign(tabs, {
		query: async () => [page], get: async id => at(id), remove: async () => {},
		create: async ({ url }) => { opened.push(url); return at(9); },
		update: async (id, { url }) => { opened.push(url); return at(id); },
	});
	scripting.executeScript = async ({ func }) => (String(func).includes('contentType') ? [{ result: 'text/html' }] : []);
	f.worker.__toTab = async message => {
		if (message.type === 'scanner:run-axe') {
			await reading();
			return { ok: true, pageTitle: page.title, results: { violations: [], incomplete: [], testEngine: { version: '1.0' } } };
		}
		return message.type === 'scanner:detect-elements' ? { ok: true, elements: [] } : { ok: true };
	};
	return opened;
}

let failures = 0;
function check(condition, label, detail) {
	console.log(`  ${condition ? 'OK' : 'FAIL'} ${label}${condition || detail === undefined ? '' : ` (${JSON.stringify(detail)})`}`);
	if (!condition) failures++;
}
const settled = () => new Promise(resolve => setTimeout(resolve, 60));
const guidedRules = require(path.join(root, 'shared', 'guided.js'));
const ENTRY = { id: 'old-log', pageId: 'site-wide', who: 'staff', kinds: ['plain'], pictureText: '' };

(async () => {
	for (const direct of [false, true]) {
		const by = direct ? 'the panel' : 'the worker';
		const f = await fixture({ entries: [ENTRY] });
		f.io.direct = direct;
		const waiting = gate();
		let paused = false;
		f.io.beforeWrite = async () => { if (!paused) { paused = true; await waiting.wait; } };
		(await openLog(f, 'anyone', 'pictures'))();
		await until(() => paused, 'the write');
		await f.w.__smoke.setPanelView('scanning');
		f.q('#clear-session-btn').click();
		f.q('#clear-yes').click();
		await settled();
		waiting.open();
		await until(() => !f.stored() && !f.panel, 'the audit to clear');
		await settled();
		check(!f.stored() && !f.panel, `an audit cleared while ${by} is writing it stays cleared`, f.stored()?.guided.peopleContent);
		f.choose('no');
		await f.w.__smoke.save();
		check(f.stored()?.guided.peopleCanAdd === 'no' && !f.stored().guided.peopleContent.length, `and the next audit starts empty (${by})`, f.stored()?.guided.peopleContent);
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'yes' });
		const running = await f.workerGet();
		await f.w.__smoke.setPanelView('scanning');
		f.q('#clear-session-btn').click();
		f.q('#clear-yes').click();
		await until(() => !f.stored() && !f.panel, 'the audit to clear');
		running.samplePlan = [{ url: 'https://sample.example.test/late', name: 'Late' }];
		await f.workerSave(running);
		check(!f.stored(), 'work that finishes after a Clear does not bring the audit back', f.stored());
		f.choose('no');
		await f.w.__smoke.save();
		await f.workerGet();
		await f.workerSave(running);
		check(f.stored().guided.peopleCanAdd === 'no' && !(f.stored().samplePlan || []).length, 'or write into the audit started since', f.stored());
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'yes' });
		f.io.holdEvents = true;
		await f.workerSave(await f.workerGet());
		const [late] = f.io.pendingEvents.splice(0);
		const next = await f.workerGet();
		next.runId = 'another-run';
		guidedRules.setPeopleCanAddAnswer(next.guided, 'no');
		f.io.holdEvents = false;
		await f.workerSave(next);
		await f.deliver(late, 'local');
		await f.deliver({ session: { oldValue: late.session.newValue } }, 'local');
		await settled();
		f.q('#export-btn').click();
		check(f.panel?.runId === 'another-run' && f.shown() === 'no' && f.io.downloads.at(-1)?.data.contentAuthoring === false,
			'late news of the audit before changes nothing on screen or in the export', [f.panel?.runId, f.shown()]);
		f.dom.window.close();
	}
	{
		const f = await fixture({ blank: true });
		f.choose('yes');
		await f.deliver({ session: { oldValue: { runId: 'gone' } } }, 'local');
		await settled();
		await f.w.__smoke.save();
		check(f.shown() === 'yes' && guidedRules.peopleCanAddAnswer(f.stored()?.guided || {}) === 'yes', 'late news of a Clear does not take the first answer of the next audit', f.stored()?.guided);
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'yes' });
		const next = await f.workerGet();
		const saveLog = await openLog(f, 'staff', 'links');
		next.runId = 'another-run';
		await f.workerSave(next);
		await settled();
		saveLog();
		await f.w.__smoke.save();
		check(f.stored().runId === 'another-run' && !f.stored().guided.peopleContent.length, 'an entry form opened in one audit saves nothing into the next', f.stored().guided.peopleContent);
		f.dom.window.close();
	}
	{
		const first = await fixture({ entries: [ENTRY] });
		const second = await first.openPanel();
		const both = gate();
		let queued = false;
		first.io.beforeWrite = async stored => { if (!queued && stored.guided.peopleContent.length > 1) { queued = true; await both.wait; } };
		const saveFirst = await openLog(first, 'staff', 'documents');
		const saveSecond = await openLog(second, 'anyone', 'pictures');
		saveFirst();
		await until(() => queued, 'the first panel to write');
		saveSecond();
		both.open();
		await second.w.__smoke.save();
		await settled();
		const { guided } = first.stored();
		const expected = guidedRules.setPeopleContent(guidedRules.defaultGuided(), guided.peopleContent);
		check(guided.peopleContent.map(entry => entry.kinds[0]).sort().join() === 'documents,pictures,plain', 'entries saved by two panels at once are all kept', guided.peopleContent);
		check(JSON.stringify(Object.keys(guided.authoringCapabilities).sort()) === JSON.stringify(Object.keys(expected.authoringCapabilities).sort()), 'and so is what they say people can add', guided.authoringCapabilities);
		first.dom.window.close();
		second.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'no' });
		const page = gate();
		let reading = false;
		scannable(f, async () => { reading = true; await page.wait; });
		await f.w.__smoke.setPanelView('scanning');
		check(!f.q('#clear-session-btn').hidden, 'an audit with only an answer can be cleared');
		f.q('#scan-btn').click();
		await until(() => reading, 'the scan to read the page');
		f.q('#clear-session-btn').click();
		f.q('#clear-yes').click();
		await until(() => !f.stored() && !f.panel, 'the audit to clear');
		page.open();
		await until(() => /cleared during this scan/.test(f.q('#scan-status').textContent), 'the scan to say so');
		check(!f.stored(), 'a scan still reading its page at a Clear starts no new audit', f.stored()?.pages);
		f.dom.window.close();
	}
	{
		const f = await fixture({ blank: true });
		const second = await f.openPanel();
		const page = gate();
		let reading = false;
		scannable(f, async () => { reading = true; await page.wait; });
		await f.w.__smoke.setPanelView('scanning');
		f.q('#scan-btn').click();
		await until(() => reading, 'the first scan to read the page');
		const unstarted = await f.workerGet();
		const own = 'https://other.example.test/';
		const started = unstarted || vm.runInContext('defaultSession()', f.worker);
		started.findings.push({ id: 'mine', identityVersion: 1, source: 'helper', ruleId: 'helper-made-up', status: 'violation', description: 'Made up.', pageUrl: own, wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }], occurrences: [] });
		started.pages[own] = { url: own, title: 'Other', elementTypes: [] };
		await f.workerSave(started);
		await until(() => second.panel?.findings.length, 'the second panel to hear of the finding');
		second.choose('no');
		await until(() => f.stored().guided?.peopleCanAdd === 'no', 'the answer to be stored');
		page.open();
		await until(() => f.stored().pages['https://sample.example.test/'], 'the first scan to end');
		await until(() => !f.q('#scan-btn').disabled, 'the panel to be ready again');
		check(f.stored().findings.some(finding => finding.id === 'mine') && f.stored().pages[own] && f.stored().guided.peopleCanAdd === 'no',
			'a finding, a page and an answer added during the first scan of a new audit all stay', f.stored());
		f.dom.window.close();
		second.dom.window.close();
	}
	{
		const f = await fixture();
		const page = gate();
		let reading = 0;
		const opened = scannable(f, async () => { reading += 1; await page.wait; });
		const planned = await f.workerGet();
		planned.samplePlan = ['one', 'two', 'three'].map(name => ({ url: `https://sample.example.test/${name}`, name }));
		await f.workerSave(planned);
		const drive = f.w.chrome.runtime.sendMessage({ type: 'scanner:auto-drive' });
		await until(() => reading, 'the sample scan to read a page');
		await f.w.__smoke.setPanelView('scanning');
		f.q('#clear-session-btn').click();
		f.q('#clear-yes').click();
		await until(() => !f.stored() && !f.panel, 'the audit to clear');
		page.open();
		await drive;
		check(opened.length === 1 && !f.stored(), 'a scan of the whole sample stops at a Clear', [opened, f.stored()?.pages]);
		await settled();
		check(/audit was cleared during this scan/.test(f.q('#auto-drive-status').textContent), 'and says why it stopped', f.q('#auto-drive-status').textContent);
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'no' });
		scannable(f, async () => {});
		await f.w.__smoke.setPanelView('scanning');
		f.q('#scan-btn').click();
		await until(() => Object.keys(f.panel?.pages || {}).length && f.q('#scan-project-setup').hidden, 'the scan to finish');
		const reachable = !f.q('#scan-site-content').closest('[hidden]') && !f.q('#scan-site-content').disabled;
		const said = f.q('#export-site-content-summary').textContent;
		f.choose('yes');
		await f.w.__smoke.save();
		f.q('#export-btn').click();
		check(reachable && /No$/.test(said) && /Yes$/.test(f.q('#export-site-content-summary').textContent) && f.io.downloads.at(-1)?.data.contentAuthoring === true,
			'the answer can still be changed after a scan, and the export follows it', [reachable, said]);
		f.dom.window.close();
	}
	{
		const first = await fixture({ answer: 'yes' });
		const second = await first.openPanel();
		first.io.direct = true;
		const waiting = gate();
		let paused = false;
		first.io.beforeWrite = async () => { if (!paused) { paused = true; await waiting.wait; } };
		first.choose('no');
		await until(() => paused, 'the first panel to write');
		await second.w.__smoke.setPanelView('scanning');
		second.q('#clear-session-btn').click();
		second.q('#clear-yes').click();
		await settled();
		waiting.open();
		await until(() => !first.stored() && !second.panel, 'the audit to clear');
		await settled();
		check(!first.stored() && !first.panel, 'an audit cleared in one panel while another is writing the store itself stays cleared', first.stored()?.guided);
		first.dom.window.close();
		second.dom.window.close();
	}
	{
		const f = await fixture();
		await f.w.__smoke.setPanelView('scanning');
		const before = f.q('#clear-session-btn').hidden;
		f.choose('no');
		check(before && !f.q('#clear-session-btn').hidden, 'Clear all results is offered as soon as Yes or No is chosen', before);
		await f.w.__smoke.save();
		await settled();
		f.dom.window.close();
	}
	for (const atOnce of [false, true]) {
		const first = await fixture({ entries: [ENTRY] });
		const second = await first.openPanel();
		const waiting = gate();
		let paused = false;
		if (atOnce) first.io.beforeWrite = async () => { if (!paused) { paused = true; await waiting.wait; } };
		for (const panel of [first, second]) {
			await panel.w.__smoke.setPanelView('guided');
			panel.q('#guided-people-list [data-edit]').click();
		}
		first.q('#log-who').value = 'anyone';
		first.q('#log-kinds input[value="documents"]').click();
		first.q('#guided-log-form [data-log-save]').click();
		if (atOnce) await until(() => paused, 'the first form to write');
		else {
			await until(() => first.stored().guided.peopleContent[0].who === 'anyone', 'the first form to save');
			await settled();
		}
		second.q('#log-kinds input[value="links"]').click();
		second.q('#guided-log-form [data-log-save]').click();
		waiting.open();
		await second.w.__smoke.save();
		await settled();
		const [entry] = first.stored().guided.peopleContent;
		check(entry.who === 'anyone' && [...entry.kinds].sort().join() === 'documents,links,plain',
			`a form saved over an entry another panel ${atOnce ? 'is still saving' : 'has changed'} keeps that change`, entry);
		first.dom.window.close();
		second.dom.window.close();
	}
	{
		const f = await fixture();
		scannable(f, async () => {});
		const planned = await f.workerGet();
		planned.samplePlan = [{ url: 'https://sample.example.test/one', name: 'one' }];
		await f.workerSave(planned);
		await settled();
		f.worker.chrome.tabs.create = async () => { throw new Error('No tab.'); };
		const waiting = gate();
		let paused = false;
		f.io.beforeWrite = async () => { if (!paused) { paused = true; await waiting.wait; } };
		await f.w.__smoke.setPanelView('scanning');
		f.choose('yes');
		await until(() => paused, 'the write');
		f.choose('no');
		f.q('#auto-drive-btn').click();
		await until(() => /No tab/.test(f.q('#auto-drive-status').textContent), 'the sample scan to end');
		waiting.open();
		await f.w.__smoke.save();
		await settled();
		check(f.shown() === 'no' && f.stored().guided.peopleCanAdd === 'no', 'a sample scan that ends while an answer is being saved keeps the last answer', [f.shown(), f.stored().guided.peopleCanAdd]);
		f.dom.window.close();
	}
	{
		const f = await fixture();
		let reading = 0;
		scannable(f, async () => { reading += 1; });
		const planned = await f.workerGet();
		planned.samplePlan = [{ url: 'https://sample.example.test/one', name: 'one' }];
		await f.workerSave(planned);
		const { get } = f.worker.chrome.tabs;
		let cleared = false;
		f.worker.chrome.storage.local.get = (read => async keys => {
			const found = await read(keys);
			if (keys === 'autoDriveCancel' && f.worker.__drove && !cleared) { cleared = true; await f.w.chrome.runtime.sendMessage({ type: 'scanner:session-clear' }); }
			f.worker.__drove ||= keys === 'autoDriveCancel';
			return found;
		})(f.worker.chrome.storage.local.get);
		f.worker.chrome.tabs.get = get;
		await f.w.chrome.runtime.sendMessage({ type: 'scanner:auto-drive' });
		check(cleared && !reading && !f.stored(), 'a sample cleared just before its next page scans no more', [cleared, reading, f.stored()?.pages]);
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'no' });
		const page = gate();
		const waiting = gate();
		let reading = false;
		let paused = false;
		scannable(f, async () => { reading = true; await page.wait; });
		await f.w.__smoke.setPanelView('scanning');
		f.q('#scan-btn').click();
		await until(() => reading, 'the scan to read the page');
		f.io.beforeWrite = async () => { if (!paused) { paused = true; await waiting.wait; } };
		f.choose('yes');
		await until(() => paused, 'the write');
		const clearing = f.w.chrome.runtime.sendMessage({ type: 'scanner:session-clear' });
		page.open();
		await settled();
		waiting.open();
		await clearing;
		await until(() => /cleared during this scan/.test(f.q('#scan-status').textContent), 'the scan to say so').catch(() => {});
		check(!f.stored() && /cleared during this scan/.test(f.q('#scan-status').textContent), 'a scan cleared just before its last write says so', f.q('#scan-status').textContent);
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'no' });
		const watch = gate();
		let watching = false;
		scannable(f, async () => {});
		const reply = f.worker.__toTab;
		f.worker.__toTab = async message => {
			if (message.type === 'scanner:watch-states') { watching = true; await watch.wait; }
			return reply(message);
		};
		await f.w.__smoke.setPanelView('scanning');
		f.q('#scan-btn').click();
		await until(() => watching, 'the scan to watch for new states');
		await f.w.chrome.runtime.sendMessage({ type: 'scanner:session-clear' });
		watch.open();
		await settled();
		check(!f.stored() && /cleared during this scan/.test(f.q('#scan-status').textContent), 'a scan cleared while it finishes says so', f.q('#scan-status').textContent);
		f.dom.window.close();
	}
	{
		const f = await fixture({ answer: 'no' });
		const enlarged = gate();
		let measuring = false;
		scannable(f, async () => {});
		const reply = f.worker.__toTab;
		f.worker.__toTab = async message => {
			if (message.type === 'scanner:text-resize-measure') { measuring = true; await enlarged.wait; return { ok: true, diff: { issues: [{ target: '#small', clippedPx: 8 }] } }; }
			return /^scanner:text-resize/.test(message.type) ? { ok: true } : reply(message);
		};
		vm.runInContext('ensureContentScript = ensureFrameAxe = ensureHelperScript = sleep = async () => {};', f.worker);
		await vm.runInContext(`scanTab({ id: 1, windowId: 1, url: 'https://sample.example.test/' })`, f.worker);
		const scanning = f.w.chrome.runtime.sendMessage({ type: 'scanner:scan-text-resize' });
		await until(() => measuring, 'the 200% text to be read');
		await f.w.chrome.runtime.sendMessage({ type: 'scanner:session-clear' });
		enlarged.open();
		const answer = await scanning;
		check(!f.stored() && !answer.ok, 'a 200% text scan cleared while it reads saves nothing', [answer, f.stored()]);
		f.dom.window.close();
	}
	{
		// Two captures that each scroll the page: a retake while another is
		// taken, and one while a contrast measurement reads the page.
		const f = await fixture();
		let inView = '';
		const steps = [];
		f.worker.__page = async (id, message) => {
			if (message.type === 'scanner:prepare-capture') inView = message.payload.selector;
			if (message.type === 'scanner:contrast-batch') { inView = 'contrast'; return { ok: true, dpr: 1, viewport: {}, entries: [] }; }
			return { ok: true, rect: {}, dpr: 1, viewport: {} };
		};
		f.worker.__shoot = async () => { const before = inView; await settled(); steps.push([before, inView]); return inView; };
		vm.runInContext(`
			sendToTab = __page;
			throttledCapture = __shoot;
			contrastCaptureSet = async () => { await __shoot(); return null; };
			cropCapture = async shot => shot;
			pageViewRecordOn = async () => '';
			chrome.tabs.get = async () => ({ url: 'https://sample.example.test/' });
			__take = id => captureFindingScreenshot({ id: 1 }, { pageUrl: 'https://sample.example.test/', description: 'Synthetic', occurrences: [{ id, target: '#' + id }] }, false, id);
			__measure = () => measureContrastElements({ id: 1 }, {}, null, { eligible: [{ target: '#c' }], occurrenceTotal: 1, skippedFrames: 0, skippedShadow: 0 });
		`, f.worker);
		const [one, , two] = await Promise.all([f.worker.__take('one'), f.worker.__measure(), f.worker.__take('two')]);
		check(one.dataUrl === '#one' && two.dataUrl === '#two' && steps.length === 3 && steps.every(([before, after]) => before === after),
			'a capture never shoots the page as another one scrolled it', [one, two, steps]);

		// Show on page and the clear control, pressed while a capture waits.
		vm.runInContext(`
			activeScannableTab = ensureTabOnPage = async () => ({ id: 1, url: 'https://sample.example.test/' });
			ensureContentScript = async () => {};
			helperFramesOnPage = async () => [];
			clearDisplay = async () => {};
		`, f.worker);
		const stored = await f.worker.__smoke.getSession();
		stored.findings = [{ id: 'shown', pageUrl: 'https://sample.example.test/', description: 'Synthetic', occurrences: [{ id: 'two', target: '#two' }] }];
		await f.worker.__smoke.setSession(stored);
		const answers = f.worker.__page;
		let still = () => true;
		f.worker.sendToTab = async (id, message) => {
			if (message.type === 'scanner:highlight') inView = message.payload.selector;
			if (message.type === 'scanner:clear-overlay' && !message.keepTextSize) inView = 'cleared';
			if (message.type === 'scanner:capture-still') return { ok: true, still: still(), moved: false };
			return answers(id, message);
		};
		steps.length = 0;
		const [during] = await Promise.all([f.worker.__take('one'), f.worker.highlightFinding('shown', 'two', 0), f.worker.clearPageOverlay()]);
		check(during.dataUrl === '#one' && steps.every(([before, after]) => before === after), 'a highlight or a clear asked for during a capture waits for it', [during, steps]);

		// The auditor scrolls while a capture waits.
		const stands = [false, true];
		still = () => stands.shift();
		steps.length = 0;
		const again = await f.worker.__take('one');
		still = () => false;
		const never = await f.worker.__take('one');
		check(again.dataUrl === '#one' && steps.length === 5 && never.code === 'screenshot-page-moved', 'a page scrolled during a capture is shot again, and never kept while it keeps moving', [again, never, steps]);
		f.dom.window.close();
	}
	{
		// Pictures, through the worker's own scan and retake.
		const f = await fixture();
		scannable(f, async () => {});
		const page = 'https://sample.example.test/';
		let found = [];
		let rule = 'button-name';
		let status = 'violations';
		let shot = null;
		const looks = {};
		const markup = id => `<button id="${id}"${looks[id] ? ` class="look-${looks[id]}"` : ''}>${id}</button>`;
		const reply = f.worker.__toTab;
		f.worker.__toTab = async message => {
			const answer = await reply(message);
			if (message.type === 'scanner:run-axe' && found.length) {
				answer.results[status] = [{ id: rule, impact: 'serious', tags: ['wcag2a', 'wcag412'], help: 'Buttons need a name', nodes: found.map(id => ({ target: [`#${id}`], html: markup(id) })) }];
			}
			return answer;
		};
		f.worker.__shot = (...args) => shot(...args);
		vm.runInContext(`
			ensureContentScript = ensureFrameAxe = ensureHelperScript = async () => {};
			stateCaptureRefusal = async () => '';
			activeScannableTab = async () => ({ id: 1, url: '${page}' });
			captureFindingScreenshot = async (tab, finding, tags, id, index) => {
				const chosen = ScannerFinding.occurrenceForAction(finding, id, index);
				return __shot(chosen.id, chosen.occurrence.target);
			};
		`, f.worker);
		const scan = names => { found = names; return vm.runInContext(`scanTab({ id: 1, windowId: 1, url: '${page}' })`, f.worker); };
		const taking = name => async (occurrenceId, target) => ({ ok: true, dataUrl: `data:image/png;base64,${name}${target.slice(1)}`, occurrenceId, view: name });
		const failing = async () => ({ ok: false, code: 'screenshot-failed', error: 'Synthetic failure' });
		const only = () => f.stored().findings[0];
		const retake = (index, name) => {
			shot = taking(name);
			return f.worker.recaptureFinding(only().id, only().occurrences[index].id, index, false);
		};
		const shows = (name, target) => only().screenshot === `data:image/png;base64,${name}${target}` && only().screenshotView === name
			&& only().occurrences.find(item => item.id === only().screenshotOccurrenceId)?.target === `#${target}`;

		shot = taking('scan');
		await scan(['one', 'two']);
		shot = taking('again');
		await scan(['one', 'two']);
		check(shows('again', 'one'), 'a rescan replaces its own picture', only());
		await retake(1, 'mine');
		shot = taking('scan');
		await scan(['one', 'two']);
		check(shows('mine', 'two'), 'a rescan leaves a picture the auditor took again', only());
		await scan(['three', 'one', 'two']);
		check(shows('mine', 'two'), 'also when the page has gained another failure', only());
		await scan(['three', 'one']);
		check(shows('scan', 'three'), 'and takes its own once that element has gone', only());
		shot = failing;
		await scan(['three', 'one']);
		check(shows('scan', 'three'), 'a rescan that can take no picture keeps the last one', only());

		await scan(['one', 'two']);
		const taken = gate();
		shot = async (...args) => { await taken.wait; return taking('scan')(...args); };
		const scanning = scan(['one', 'two']);
		await settled();
		const second = only().occurrences[1];
		await retake(1, 'mine');
		taken.open();
		await scanning;
		check(shows('mine', 'two'), 'a scan under way leaves a picture the auditor took meanwhile', only());
		await scan(['one']);
		const { scanState } = await f.w.chrome.storage.local.get('scanState').then(held => (held.scanState ? held : f.w.chrome.storage.session.get('scanState')));
		check(!only().occurrences.some(item => item.id === second.id) && /1 screenshot you took was not kept/.test(JSON.stringify(scanState || f.q('#scan-status').textContent)),
			'and a scan that cannot keep one says so', f.q('#scan-status').textContent);

		status = 'incomplete';
		await scan(['one', 'two']);
		const waiting = gate();
		const review = only();
		shot = async (...args) => { await waiting.wait; return taking('late')(...args); };
		const late = f.worker.recaptureFinding(review.id, review.occurrences[1].id, 1, false).catch(error => error);
		await settled();
		await scan(['one']);
		waiting.open();
		check((await late).code === 'finding-gone' && shows('mine', 'one'), 'a retake of an element a rescan no longer found is not filed on another', only());

		// Of two elements only the second can be measured, and it fails.
		rule = 'color-contrast';
		await scan([]);
		vm.runInContext(`
			withPageViewOff = async (_, action) => action();
			calibrationDeltaFor = () => 0;
			const flat = shade => ({ read: () => ({ width: 16, height: 16, data: Uint8ClampedArray.from({ length: 1024 }, (_, i) => (i % 4 === 3 ? 255 : shade)) }), close() {} });
			contrastCaptureSet = async () => ({ shotA: '', readerA: flat(180), readerRepeat: flat(180), readerB: flat(255) });
			cropCapture = async (_, rect) => 'data:image/png;base64,crop' + rect.x;
		`, f.worker);
		let measurable = true;
		let ink = 'rgb(180, 180, 180)';
		const page2 = f.worker.__toTab;
		f.worker.__toTab = async message => (message.type !== 'scanner:contrast-batch' ? page2(message) : !measurable ? { ok: false } : {
			ok: true, dpr: 1, viewport: { width: 100, height: 80 }, entries: message.payload.selectors.map(selector => ({
				selector, inViewport: true, found: true, eligible: selector === '#two', windows: [{ x: selector === '#two' ? 40 : 1, y: 0, width: 16, height: 16 }],
				fontSizePx: 16, fontWeight: 400, fgColor: ink })) });
		await scan(['one', 'two']);
		check(only().screenshot === 'data:image/png;base64,crop40' && only().screenshotOccurrenceId === only().occurrences[1].id, 'a contrast picture names the element it was measured on', only());
		vm.runInContext(`cropCapture = async (_, rect) => 'data:image/png;base64,again' + rect.x;`, f.worker);
		await f.worker.measureFindingContrast(only().id);
		check(only().screenshot === 'data:image/png;base64,again40', 'measuring again brings the picture it was measured from', only());
		vm.runInContext(`contrastCaptureSet = async () => ({ shotA: '', readerA: flat(0), readerRepeat: flat(0), readerB: flat(255) });`, f.worker);
		ink = 'rgb(0, 0, 0)';
		const confirmed = await f.worker.__smoke.getSession();
		confirmed.findings[0].resolution = { outcome: 'finding', note: 'Confirmed by hand' };
		await f.worker.__smoke.setSession(confirmed);
		await f.worker.measureFindingContrast(only().id);
		check(!only().screenshot && only().contrastMeasure.tier !== 'fail' && only().screenshotState === 'lost' && only().resolution.note === 'Confirmed by hand',
			'and one that no longer fails leaves no picture of a failure', only());
		vm.runInContext(`contrastCaptureSet = async () => ({ shotA: '', readerA: flat(180), readerRepeat: flat(180), readerB: flat(255) });`, f.worker);
		ink = 'rgb(180, 180, 180)';
		await f.worker.measureFindingContrast(only().id);
		check(only().screenshot === 'data:image/png;base64,again40', 'a failure measured later brings its picture', only());
		vm.runInContext(`contrastCaptureSet = async () => ({ shotA: '', readerA: flat(0), readerRepeat: flat(0), readerB: flat(255) });`, f.worker);
		ink = 'rgb(0, 0, 0)';
		await scan(['one', 'two']);
		check(!only().screenshot && only().screenshotState === 'lost' && only().resolution.note === 'Confirmed by hand', 'a scan that measures no failure takes it away too', only());
		const refused = async change => {
			const saved = await f.worker.__smoke.getSession();
			Object.assign(saved.findings[0], change);
			await f.worker.__smoke.setSession(saved);
			return f.worker.measureFindingContrast(only().id).then(() => '', error => error.code);
		};
		check(await refused({ stateLabel: vm.runInContext('ScannerTextResize.TEXT_RESIZE_LABEL', f.worker) }) === 'state-closed', 'contrast in the 200% text view is not measured on the page as it is now');
		check(await refused({ stateLabel: 'Typed state', stateId: 'manual|typed state' }) === 'state-closed', 'nor for a state the Scanner cannot recognise');
		vm.runInContext(`stateCaptureRefusal = async () => 'closed';`, f.worker);
		check(await refused({ stateLabel: '', stateId: '' }) === 'state-closed', 'nor for a state that is not open');
		vm.runInContext(`stateCaptureRefusal = async () => '';`, f.worker);
		measurable = false;
		await scan(['one']);
		check(!only().screenshot, 'and goes with it', only());

		// A write that lands between another write's read and its own.
		rule = 'button-name';
		status = 'violations';
		shot = taking('scan');
		await scan(['one', 'two']);
		vm.runInContext('__set = setSession; setSession = async (...args) => { await __before(args[0]); return __set(...args); };', f.worker);
		let before = async () => {};
		f.worker.__before = next => before(next);
		const meanwhile = (action, isIt = () => true) => { before = async next => { if (!isIt(next)) return; before = async () => {}; await action(); }; };
		const line = () => f.w.chrome.storage.local.get('scanState').then(state => state.scanState ? JSON.stringify(state) : f.q('#scan-status').textContent);
		meanwhile(async () => { const held = f.stored(); held.findings = []; await f.worker.__toStore(held); });
		f.worker.__toStore = held => f.w.chrome.storage.local.set({ session: held });
		shot = taking('mine');
		const orphan = await f.worker.recaptureFinding(only().id, only().occurrences[1].id, 1, false).then(() => '', error => error.code);
		check(orphan === 'finding-gone' && !f.stored().findings.length, 'a retake does not bring back a finding removed before it was saved', f.stored().findings);
		await f.worker.__toStore({ ...f.stored(), findings: [] });

		shot = taking('scan');
		await scan(['one', 'two']);
		meanwhile(async () => {
			check(!/was not kept/.test(await line()), 'nothing is named before that', await line());
			const held = f.stored();
			Object.assign(held.findings[0], { screenshot: 'data:image/png;base64,minetwo', screenshotOccurrenceId: held.findings[0].occurrences[1].id, screenshotRetaken: true });
			await f.worker.__toStore(held);
		}, next => next.findings[0]?.occurrences.length === 1);
		await scan(['one']);
		check(/1 screenshot you took was not kept/.test(await line()), 'a picture saved just before a scan drops its element is named', await line());

		for (const kind of ['violations', 'incomplete']) {
			status = kind;
			await scan(['one', 'two']);
			const earlier = f.stored();
			Object.assign(earlier.findings[0], { screenshot: 'data:image/png;base64,mineone', screenshotOccurrenceId: earlier.findings[0].occurrences[0].id, screenshotRetaken: true });
			await f.worker.__toStore(earlier);
			meanwhile(async () => {
				const retaken = f.stored();
				Object.assign(retaken.findings[0], { screenshot: 'data:image/png;base64,minetwo', screenshotView: 'mine', screenshotOccurrenceId: retaken.findings[0].occurrences[1].id });
				await f.worker.__toStore(retaken);
			}, next => next.findings[0]?.occurrences.length === 1);
			await scan(['two']);
			check(shows('mine', 'two') && !/was not kept/.test(await line()), `a picture saved just before a scan keeps its element stays (${kind})`, [only(), await line()]);
			meanwhile(async () => {
				const again = f.stored();
				Object.assign(again.findings[0], { screenshot: 'data:image/png;base64,newertwo', screenshotView: 'newer' });
				await f.worker.__toStore(again);
			}, next => next.findings[0]?.occurrences.length === 2);
			await scan(['one', 'two']);
			check(shows('newer', 'two') && !/was not kept/.test(await line()), `and stands over an earlier one of the auditor's (${kind})`, [only(), await line()]);
		}

		// Two elements fail, and only one of them is put right.
		status = 'incomplete';
		rule = 'color-contrast';
		const shades = {};
		const both = shade => Object.assign(shades, { '#one': shade, '#two': shade });
		f.worker.__shade = x => shades[x === 40 ? '#two' : '#one'];
		vm.runInContext(`
			const shaded = { read: rect => flat(__shade(rect.x)).read(), close() {} };
			contrastCaptureSet = async () => ({ shotA: '', readerA: shaded, readerRepeat: shaded, readerB: flat(255) });
			cropCapture = async (_, rect) => 'data:image/png;base64,crop' + rect.x;
		`, f.worker);
		f.worker.__toTab = async message => (message.type !== 'scanner:contrast-batch' ? page2(message) : {
			ok: true, dpr: 1, viewport: { width: 100, height: 80 }, entries: message.payload.selectors.map(selector => ({
				selector, inViewport: true, found: true, eligible: true, windows: [{ x: selector === '#two' ? 40 : 1, y: 0, width: 16, height: 16 }],
				fontSizePx: 16, fontWeight: 400, fgColor: `rgb(${shades[selector]}, ${shades[selector]}, ${shades[selector]})` })) });
		for (const [route, again] of [['button', () => f.worker.measureFindingContrast(only().id)], ['scan', () => scan(['one', 'two'])]]) {
			both(180);
			await scan([]);
			await scan(['one', 'two']);
			const first = only().screenshot;
			vm.runInContext('calibrationDeltaFor = () => 9;', f.worker);
			await again();
			check(first && only().screenshot === first && only().contrastMeasure.tier === 'undecidable', `a measurement that settles nothing leaves the picture (${route})`, only());
			vm.runInContext('calibrationDeltaFor = () => 0;', f.worker);
			shades['#two'] = 0;
			await again();
			check(first && only().screenshot === first && only().contrastMeasure.elements.map(item => item.tier === 'fail').join() === 'true,false',
				`the picture of an element that still fails stays when another is put right (${route})`, only());
			shades['#one'] = 0;
			await again();
			check(!only().screenshot, `and goes once its own is (${route})`, only());
		}
		both(180);
		await scan(['one', 'two']);
		both(0);
		meanwhile(async () => {
			const retaken = f.stored();
			Object.assign(retaken.findings[0], { screenshot: 'data:image/png;base64,mineone', screenshotView: 'mine', screenshotOccurrenceId: retaken.findings[0].occurrences[0].id, screenshotRetaken: true });
			await f.worker.__toStore(retaken);
		});
		await f.worker.measureFindingContrast(only().id);
		check(shows('mine', 'one'), 'a measurement that finds no failure leaves a picture the auditor took just before it was saved', only());

		rule = 'button-name';
		status = 'violations';
		await scan(['one']);

		// Removing a state whose picture shows an element only it held.
		const held = f.stored();
		const [kept, gone] = ['kept', 'gone'].map(id => ({ id, target: `#${id}`, html: `<button id="${id}"></button>` }));
		held.findings = [{ ...held.findings[0], id: 'in-state', stateId: 'dialog|a', stateLabel: 'Basket open', occurrences: [kept, gone], elementCount: 2,
			screenshot: 'data:image/png;base64,minegone', screenshotOccurrenceId: 'gone', screenshotRetaken: true }];
		held.pages[page].states = [
			{ id: 'dialog|a', label: 'Basket open', kind: 'dialog', alsoOnPage: [] },
			{ id: 'dialog|b', label: 'Menu open', kind: 'menu', alsoOnPage: [{ ruleId: rule, findingId: 'in-state', occurrenceId: 'kept', holder: 'dialog|a' }] },
		];
		await f.worker.__toStore(held);
		vm.runInContext(`activePageTab = async () => ({ id: 1, url: '${page}' }); broadcastStatesFor = async () => {};`, f.worker);
		const removed = await f.worker.removePageState({ id: 'dialog|a' });
		check(removed.ok && removed.movedFindingCount === 1 && removed.droppedPictureCount === 1 && !only().screenshot, 'removing a state says when a picture went with it', removed);

		// The decision and note go with the elements they were made on.
		for (const outcome of ['finding', 'manual', 'no-issue']) {
			for (const on of ['kept', 'gone']) {
				const again = structuredClone(held);
				const key = vm.runInContext('ScannerFinding.occurrenceStableKey', f.worker)([kept, gone].find(item => item.id === on));
				Object.assign(again.findings[0], { status: 'needsReview', resolution: { outcome, note: 'About one element', occurrenceKeys: [key], noteKeys: [key], ...(outcome === 'no-issue' ? { pendingOccurrenceIds: [on === 'kept' ? 'gone' : 'kept'] } : {}) } });
				await f.worker.__toStore(again);
				const parted = await f.worker.removePageState({ id: 'dialog|a' });
				const { resolution } = only();
				check(on === 'kept' ? resolution.outcome === outcome && resolution.note === 'About one element' && !resolution.pendingOccurrenceIds && !parted.droppedNoteCount
					: !resolution && parted.droppedNoteCount === 1, `removing a state leaves a decision (${outcome}) with its own element (${on})`, [resolution, parted]);
			}
		}
		{
			const all = structuredClone(held);
			all.pages[page].states.pop();
			all.findings[0].resolution = { outcome: 'finding', note: 'About both' };
			await f.worker.__toStore(all);
			const whole = await f.worker.removePageState({ id: 'dialog|a' });
			check(whole.removedFindingCount === 1 && whole.droppedPictureCount === 1 && whole.droppedNoteCount === 1, 'removing a state says what went with findings no other state shows', whole);
			const shared = structuredClone(held);
			Object.assign(shared.findings[0], { screenshot: 'data:image/png;base64,minekept', screenshotOccurrenceId: 'kept' });
			await f.worker.__toStore(shared);
			await f.worker.removePageState({ id: 'dialog|a' });
			check(only().stateLabel === 'Menu open' && only().screenshot === 'data:image/png;base64,minekept' && only().screenshotStateLabel === 'Basket open', 'a picture that moves to another state keeps the name of the one it was taken in', only());
		}

		// A state rescanned with one more failure, then removed: the other
		// state that shows the first one keeps it, with its picture.
		for (const origin of ['scanned', 'typed']) {
			status = 'violations';
			shot = taking('scan');
			const cleared = f.stored();
			cleared.findings = [];
			cleared.pages[page].states = [];
			await f.worker.__toStore(cleared);
			const inState = (id, label, openWith, names) => {
				found = names;
				f.worker.__state = { id, label, signature: label, kind: 'dialog', origin: 'detected', openWith };
				return vm.runInContext(`scanTab({ id: 1, windowId: 1, url: '${page}' }, { state: __state })`, f.worker);
			};
			const typedId = vm.runInContext(`ScannerStateScan.stateIdOf({ label: 'Basket' })`, f.worker);
			const firstId = origin === 'typed' ? typedId : 'dialog|basket';
			await inState(firstId, 'Basket', [], ['one', 'two']);
			await inState('dialog|menu', 'Menu', [firstId], ['one']);
			await retake(0, 'mine');
			await inState('dialog|basket', 'Basket', [], ['one', 'two', 'three']);
			await f.worker.removePageState({ id: 'dialog|basket' });
			check(f.stored().findings.length === 1 && only().stateLabel === 'Menu' && shows('mine', 'one'), `a failure two states show outlives a rescan and removal of one (${origin})`, [f.stored().findings, f.stored().pages[page].states]);
		}

		// Pictures with the same pixels on two pages, or of two elements.
		await f.worker.__toStore({ ...f.stored(), findings: [] });
		await scan(['one', 'two']);
		const twins = f.stored();
		Object.assign(twins.findings[0], { screenshot: 'data:image/png;base64,same', screenshotOccurrenceId: twins.findings[0].occurrences[0].id, screenshotRetaken: true });
		twins.findings.push({ ...structuredClone(twins.findings[0]), id: 'elsewhere', pageUrl: `${page}other` });
		await f.worker.__toStore(twins);
		await scan(['two']);
		check(/1 screenshot you took was not kept/.test(await line()), 'a lost picture is named though another page has one with the same pixels', await line());
		await f.worker.__toStore({ ...f.stored(), findings: [] });

		// Two retakes on one finding, the first still being cropped.
		status = 'violations';
		await f.worker.__toStore({ ...f.stored(), findings: [] });
		shot = taking('scan');
		await scan(['one', 'two']);
		const cropping = gate();
		shot = async (id, target) => { if (target === '#one') await cropping.wait; return taking(target === '#one' ? 'first' : 'last')(id, target); };
		const [firstTake, lastTake] = [0, 1].map(index => f.worker.recaptureFinding(only().id, only().occurrences[index].id, index, false));
		await settled();
		cropping.open();
		await Promise.all([firstTake, lastTake]);
		check(shows('last', 'two'), 'of two retakes on one finding the last one asked for is kept', only());

		// Page scans, state scans, retakes, notes and removals in random
		// orders. Each picture and note names the elements it was made on.
		// None may turn up on another, or go uncounted, or go with a removed
		// state while a state that refers to its element is still there. A
		// rescan that finds the element again in the same view keeps both. The
		// elements change between scans, and a view shows only what it was
		// scanned with.
		let seen;
		let seed = 31122026;
		const random = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
		const pick = list => list[random(list.length)];
		const names = finding => finding.occurrences.map(item => item.target.slice(1));
		const items = () => f.stored().findings.flatMap(finding => [
			finding.screenshotRetaken ? { kind: 'pictures', text: finding.screenshot, on: [finding.screenshot.split(',')[1].split('-')[1]], finding } : null,
			...((finding.resolution?.note || '').match(/note\d+-\S+/g) || []).map(text => ({ kind: 'notes', text, on: text.split('-')[1].split('+'), finding })),
		]).filter(Boolean);
		const holderOf = finding => finding.stateId || 'page';
		const wrong = [];
		let refs;
		let serial = 0;
		for (let step = 0; step < 400 && !wrong.length; step++) {
			if (step % 16 === 0) {
				await f.worker.__toStore({ ...f.stored(), findings: [], pages: {} });
				refs = {};
				seen = {};
				status = pick(['violations', 'incomplete']);
				shot = failing;
				await scan([]);
			}
			const before = items();
			const held = f.stored();
			const states = (held.pages[page].states || []).map(state => state.id);
			const target = held.findings.length ? pick(held.findings) : null;
			const action = random(6);
			let counted = { pictures: 0, notes: 0 };
			let removed = '';
			let rescanned = '';
			const say = text => wrong.push([step, text, before, items(), f.stored().pages[page].states]);
			if (action < 3) {
				shot = failing;
				found = ['one', 'two', 'three', 'four'].filter(() => random(2));
				const id = pick(['page', 'dialog|a', 'dialog|b', 'dialog|c']);
				if (!random(3)) looks[pick(['one', 'two', 'three', 'four'])] = random(3);
				rescanned = id;
				const openWith = states.filter(other => other !== id);
				f.worker.__state = id === 'page' ? null : { id, label: id, signature: id, kind: 'dialog', origin: 'detected', openWith };
				await vm.runInContext(`scanTab({ id: 1, windowId: 1, url: '${page}' }, __state ? { state: __state } : {})`, f.worker);
				const own = f.stored().findings.filter(finding => holderOf(finding) === id).flatMap(names);
				Object.values(refs).forEach(each => Object.keys(each).forEach(name => { if (each[name] === id && !own.includes(name)) delete each[name]; }));
				if (id !== 'page') refs[id] = Object.fromEntries(found.filter(name => !own.includes(name)).map(name => [name, ['page', ...openWith].find(other => held.findings.some(finding => holderOf(finding) === other && names(finding).includes(name)))]));
				seen[id] = Object.fromEntries(found.map(name => [name, markup(name)]));
				const text = await line();
				const number = kind => Number((text.match(new RegExp(`(\\d+) ${kind}`)) || [])[1] || 0);
				counted = { pictures: number('screenshots? you took w'), notes: number('notes? w') };
			} else if (action === 3 && target) {
				const index = random(target.occurrences.length);
				shot = async (occurrenceId, selector) => ({ ok: true, dataUrl: `data:image/png;base64,p${serial++}-${selector.slice(1)}`, occurrenceId });
				await f.worker.recaptureFinding(target.id, target.occurrences[index].id, index, false);
				counted.pictures = target.screenshotRetaken ? 1 : 0;
			} else if (action === 4 && target && status === 'incomplete') {
				const next = await f.worker.__smoke.getSession();
				f.worker.__note = [next, target.id, `note${serial++}-${names(target).join('+')}`, pick(['finding', 'manual', 'no-issue'])];
				vm.runInContext('ScannerGuided.resolveReviewItem(__note[0], __note[1], __note[3], { note: __note[2] })', f.worker);
				// The new note replaces the finding's old one.
				before.filter(item => item.kind === 'notes' && item.finding.id === target.id).forEach(item => before.splice(before.indexOf(item), 1));
				await f.worker.__smoke.setSession(next);
			} else if (action === 5 && states.length) {
				removed = pick(states);
				const reply = await f.worker.removePageState({ id: removed });
				counted = { pictures: reply.droppedPictureCount, notes: reply.droppedNoteCount };
			}
			const after = items();
			after.filter(item => !item.on.some(name => names(item.finding).includes(name))).forEach(item => say(`${item.text} is on another element`));
			const lost = before.filter(item => !after.some(each => each.text === item.text));
			lost.filter(item => rescanned === holderOf(item.finding) && item.on.some(name => names(item.finding).includes(name) && found.includes(name))).forEach(item => say(`${item.text} went though its element was found again`));
			f.stored().findings.forEach(finding => finding.occurrences.forEach(({ target, html }) => {
				if (html !== seen[holderOf(finding)][target.slice(1)]) say(`${holderOf(finding)} shows ${html}, which it was not scanned with`);
			}));
			if (removed) {
				const others = Object.keys(refs).filter(id => id !== removed);
				lost.filter(item => item.on.some(name => names(item.finding).includes(name) && others.some(id => refs[id][name] === removed && (item.kind === 'notes' || seen[id][name] === seen[removed][name])))).forEach(item => say(`${item.text} went with a state though another shows its element`));
				delete refs[removed];
				others.forEach(id => Object.keys(refs[id]).forEach(name => {
					if (refs[id][name] !== removed) return;
					const now = holderOf(f.stored().findings.find(finding => holderOf(finding) !== 'page' && names(finding).includes(name)) || {});
					if (now === id) delete refs[id][name];
					else refs[id][name] = now;
				}));
			}
			// A finding split between states keeps its note as one loss at most.
			for (const kind of ['pictures', 'notes']) {
				const gone = new Set(lost.filter(item => item.kind === kind).map(item => (kind === 'notes' ? item.finding.id : item.text))).size;
				if (gone !== counted[kind]) say(`${gone} ${kind} went and ${counted[kind]} were counted`);
			}
		}
		check(!wrong.length, '400 random page scans, state scans, retakes, notes and removals lose nothing uncounted and put nothing on another element', wrong[0]);
		f.dom.window.close();
	}
	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('Session crossing checks passed');
	process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
