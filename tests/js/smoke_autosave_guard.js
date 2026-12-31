/* Focused smoke for the file auto-save write path: the catch-up write a
   reload leaves behind, the single-writer guard, and the save-status pill
   telling a linked file from a current one.
   Run: node tests/js/smoke_autosave_guard.js

   The three failures this guards are all silent ones:
     - an import commits, reloads, and the queued write never runs, so the
       linked file keeps the audit as it was before the import;
     - two writes overlap, createWritable() refuses the second, and the catch
       reads that as a broken link and pauses auto-save;
     - the pill reports "Auto-saving" while a change is still on its way to
       disk, so a linked file reads as a current one. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const SAVE_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).saveStatus;
// Auto-save is live while the save pill reports a write to the linked file.
const autosaveLive = document => [SAVE_COPY.saving('audit-autosave.json'), SAVE_COPY.autoSaving('audit-autosave.json')]
	.includes(document.getElementById('save-status').getAttribute('aria-label'));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'workbench-audit-schema.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'workbench-storage.js',
	'workbench-library.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const { installIndexedDb } = require('./helpers/indexeddb-memory');

// A handle that behaves like the real one in the way that matters here: a
// second writable while one is open is refused, and opening one takes time.
function makeHandle(state) {
	return {
		name: 'audit-autosave.json',
		queryPermission: async () => state.permission,
		requestPermission: async () => 'granted',
		createWritable: async () => {
			if (state.open) {
				state.collisions += 1;
				const error = new Error('a writable is already open');
				error.name = 'NoModificationAllowedError';
				throw error;
			}
			if (state.failWrites) throw new Error('file moved');
			state.open = true;
			state.opened += 1;
			await wait(state.writeDelay || 0);
			let payload = '';
			return {
				write: async data => { payload = String(data); },
				close: async () => { state.written.push(payload); state.open = false; },
			};
		},
	};
}

function makeState(overrides) {
	return Object.assign({
		permission: 'granted',
		writeDelay: 0,
		failWrites: false,
		open: false,
		opened: 0,
		collisions: 0,
		written: [],
		idb: new Map(),
	}, overrides || {});
}

const AUDIT = {
	projectDetails: { 'project-title': 'Auto-save guard smoke', automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

// `behindBy` is how far the last write trails the last change: the state a
// reload leaves when the auto-save timer never got to run.
async function boot(state, options = {}) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', () => {});
	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: 'http://localhost/',
	});
	const { window } = dom;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.clear();
	window.localStorage.setItem('a11yAuditData', JSON.stringify(options.audit || AUDIT));
	const now = Date.now();
	window.localStorage.setItem('a11yLastModified', String(now));
	window.localStorage.setItem('a11yLastExport', String(now - (options.behindBy || 0)));
	window.showSaveFilePicker = async () => { throw new Error('picker should not open in this smoke'); };
	// The shared stand-in. state.idb is rebound to the live kv store, so what
	// was seeded before boot is what the product reads back.
	const idb = installIndexedDb(window);
	const kv = idb.store('kv');
	state.idb.forEach((value, key) => kv.set(key, value));
	state.idb = kv;
	sources.forEach(source => window.eval(source));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	// restoreAutosave resolves over several microtask and timer turns.
	for (let i = 0; i < 8; i += 1) await tick();
	return dom;
}

function typeInto(window, field, value) {
	field.value = value;
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
}

(async () => {
	console.log('Auto-save write guard');

	// The stub has to refuse overlapping writables, or the guard check below
	// would pass without a guard.
	const probeState = makeState({ open: true });
	let refused = false;
	try { await makeHandle(probeState).createWritable(); } catch (e) { refused = true; }
	check(refused && probeState.collisions === 1, 'the stub refuses a second writable while one is open, as a real handle does');

	// ---- the catch-up write a reload leaves behind ----
	{
		const state = makeState({});
		state.idb.set('autosaveHandle', makeHandle(state));
		const dom = await boot(state, { behindBy: 60000 });
		const document = dom.window.document;
		check(state.written.length === 1, 'a restored link whose file is behind the audit writes once on load');
		check(state.written.length === 1 && JSON.parse(state.written[0]).projectDetails['project-title'] === 'Auto-save guard smoke',
			'the catch-up write carries the audit the reload started from');
		check(document.getElementById('save-status').getAttribute('aria-label') === SAVE_COPY.autoSaving('audit-autosave.json'),
			'the pill reports the steady state once the catch-up write lands');
		dom.window.close();
	}

	// ---- a file that is already current is left alone ----
	{
		const state = makeState({});
		state.idb.set('autosaveHandle', makeHandle(state));
		const dom = await boot(state, { behindBy: 0 });
		check(state.written.length === 0, 'a restored link whose file is already current writes nothing on load');
		check(dom.window.document.getElementById('save-status').getAttribute('aria-label') === SAVE_COPY.autoSaving('audit-autosave.json'),
			'the current link resumes silently');
		dom.window.close();
	}

	// ---- the pill tells a linked file from a current one ----
	{
		const state = makeState({});
		state.idb.set('autosaveHandle', makeHandle(state));
		const dom = await boot(state, { behindBy: 0 });
		const { window } = dom;
		const status = () => window.document.getElementById('save-status');
		check(status().getAttribute('aria-label') === SAVE_COPY.autoSaving('audit-autosave.json'),
			'a file with nothing outstanding reads as auto-saving');

		const summary = window.document.getElementById('s-summary-text');
		check(!!summary, 'the summary field is available to type into');
		typeInto(window, summary, 'Keyboard access was the most common barrier.');
		check(status().getAttribute('aria-label') === SAVE_COPY.saving('audit-autosave.json'),
			'a change still on its way to the file reads as saving, not as auto-saved');
		check(status().className.includes('ok'), 'a write on its way is a working state, not a warning');

		await wait(2000);
		check(state.written.length === 1, 'the scheduled write reaches the file');
		check(JSON.parse(state.written[0]).checklist['s-summary-text'].details === 'Keyboard access was the most common barrier.',
			'the write carries the typed wording');
		check(status().getAttribute('aria-label') === SAVE_COPY.autoSaving('audit-autosave.json'), 'the pill returns to the steady state once the file is current');
		dom.window.close();
	}

	// ---- two writes in flight at once ----
	{
		// Ordinary editing is enough to overlap two writes: a file on a slow
		// disk or a synced folder can still be open when the next change comes
		// round. A reload-time catch-up write against live editing overlaps
		// the same way.
		const state = makeState({ writeDelay: 2500 });
		state.idb.set('autosaveHandle', makeHandle(state));
		const dom = await boot(state, { behindBy: 0 });
		const { window } = dom;
		const summary = window.document.getElementById('s-summary-text');
		typeInto(window, summary, 'Focus order broke on the search results page.');
		await wait(1600);
		typeInto(window, summary, 'Focus order broke on the search results page. The skip link was unreachable.');
		// Past the second 1500 ms delay, while the first write still holds the
		// file open.
		await wait(1600);
		check(state.opened === 1 && state.written.length === 0, 'the second write waits rather than opening its own writable');
		check(state.collisions === 0, 'no overlapping writable is attempted');
		check(autosaveLive(window.document),
			'an overlapping write never pauses auto-save');

		await wait(3800);
		check(state.written.length === 2, 'the write that arrived mid-flight runs once the first finishes');
		check(state.written.length === 2 && /skip link was unreachable/.test(JSON.parse(state.written[1]).checklist['s-summary-text'].details),
			'the trailing write carries the newest state');
		check(state.collisions === 0 && autosaveLive(window.document),
			'the link survives the overlap intact');
		dom.window.close();
	}

	// ---- a genuine failure still pauses ----
	{
		const state = makeState({});
		state.idb.set('autosaveHandle', makeHandle(state));
		const dom = await boot(state, { behindBy: 0 });
		const { window } = dom;
		state.failWrites = true;
		typeInto(window, window.document.getElementById('s-summary-text'), 'The file has moved.');
		await wait(2000);
		check(window.document.getElementById('save-status').getAttribute('aria-label') === SAVE_COPY.pausedResume,
			'a handle that cannot be written still pauses auto-save');
		check(state.idb.has('autosaveHandle'), 'the stored handle survives the pause so resume can work');
		dom.window.close();
	}

	if (failures) {
		console.error(`\n${failures} auto-save guard check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll auto-save guard checks passed.');
	process.exit(0);
})();
