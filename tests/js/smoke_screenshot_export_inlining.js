// Focused smoke for the artefact contract: what leaves the browser.
//
// Run: node tests/js/smoke_screenshot_export_inlining.js   (requires jsdom)
//
// Acceptance gate under test:
//   "An export is a single self-contained JSON file."
//
// The failure this guards is the one that only shows up on someone else's
// machine: a reference into this browser's evidence store means nothing
// anywhere else, so a token reaching an exported file, an auto-saved file or a
// generated report is a screenshot that silently is not there.
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', () => {});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const { workbenchScriptSources } = require('./helpers/boot-workbench');
const { watchAppModals } = require('./helpers/app-modals.js');
const { openFile } = require('./helpers/open-file.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = workbenchScriptSources().map(src => fs.readFileSync(path.join(ROOT, src), 'utf8'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const SHOT_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SHOT_B = 'data:image/jpeg;base64,ZmV0dGxlIHNjcmVlbnNob3Q=';
const QUESTION_ID = 'q-p2-keyboard-access';
const TOKEN = WorkbenchStorage.SCREENSHOT_REF_PREFIX;

const settle = () => new Promise(resolve => setTimeout(resolve, 40));

// Poll rather than guess: a retention is a FileReader turn, an IndexedDB
// transaction and a save, and how long that takes varies with the machine.
async function waitUntil(condition) {
	for (let attempt = 0; attempt < 80; attempt += 1) {
		if (condition()) return true;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	return false;
}

function auditWith(images) {
	return {
		projectDetails: { 'project-title': 'Export inlining smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
		findings: [{ id: 1, section: 'p1-automated', description: 'The hero image has no text alternative.', pages: ['home'], images: [images.finding] }],
		checklist: { [QUESTION_ID]: { answer: 'no', image: images.checklist, notes: 'Focus is lost after the dialog closes.' } },
		elementLog: [],
		elementInventory: {},
		preferences: {},
	};
}

function makeStorage(seed) {
	const store = new Map(Object.entries(seed || {}));
	const api = {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => { store.set(key, String(value)); },
		removeItem: key => { store.delete(key); },
		key: index => Array.from(store.keys())[index] ?? null,
		clear: () => store.clear(),
	};
	Object.defineProperty(api, 'length', { get: () => store.size });
	return { api, store };
}

function boot(options = {}) {
	const virtualConsole = new VirtualConsole();
	const state = { exported: '', autosaved: [], reloaded: false };
	virtualConsole.on('jsdomError', err => {
		const message = String((err && err.message) || '');
		if (/Not implemented: HTMLCanvasElement/i.test(message)) return;
		if (/navigation|reload/i.test(message)) { state.reloaded = true; return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
	window.scrollTo = () => {};
	Object.defineProperty(window, 'localStorage', { value: options.storage.api, configurable: true });

	// The download is captured rather than performed: the bytes handed to the
	// Blob are the file.
	const NativeBlob = window.Blob;
	window.Blob = function (parts, blobOptions) {
		state.exported = (parts || []).map(part => (typeof part === 'string' ? part : '')).join('');
		return new NativeBlob(parts, blobOptions);
	};
	window.URL.createObjectURL = () => 'blob:export-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};

	if (options.autosave) {
		window.showSaveFilePicker = async () => { throw new Error('picker should not open in this smoke'); };
	}
	const realSetInterval = window.setInterval.bind(window);
	window.setInterval = () => realSetInterval(() => {}, 1e9);
	const realSetTimeout = window.setTimeout.bind(window);
	window.setTimeout = (fn, ms, ...rest) => {
		if (typeof fn === 'function' && Number(ms) >= 4000) return realSetTimeout(() => {}, 1e9);
		return realSetTimeout(fn, ms, ...rest);
	};

	watchAppModals(window, { confirmAnswer: true });
	if (options.indexedDb) window.indexedDB = options.indexedDb.indexedDB;
	sources.forEach(source => window.eval(source));
	if (typeof options.beforeReady === 'function') options.beforeReady(window);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { dom, window, document: window.document, state };
}

// The two in-browser generation surfaces hand workbench-generate.js a document
// builder. Standing in for the module captures both without the Python runtime:
// the builder is the whole of what this file is about.
function captureGeneration(window, captured) {
	window.WorkbenchGenerate = {
		isAvailable: () => true,
		MENU_BUTTON_ID: 'generate-report-btn',
		COPY: { statementActionLabel: 'Download Word statement', menuLabel: 'Generate Word report' },
		incompletePartsFor: () => [],
		openDialog: context => { captured.report = context; },
		runStatement: context => { captured.statement = context; return false; },
	};
}

function runExport(window) {
	window.document.getElementById('export-json-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
	const anyway = window.document.querySelector('.final-review-overlay [data-act="anyway"]');
	if (anyway) anyway.dispatchEvent(new window.Event('click', { bubbles: true }));
	return !!anyway;
}

function bannerText(window) {
	const el = window.document.querySelector('#session-message-region .session-message');
	return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

function screenshotStore(idb) {
	return idb.databases.get('a11yAudit').stores.get('screenshots') || new Map();
}

// The interface is built once the stored audit has been read from the
// database. This resolves in the microtask after that build, before the
// evidence store's next round trip can land, so the pre-hydration window is
// still open when it does.
function whenBuilt(window) {
	return new Promise(resolve => {
		if (window.document.getElementById('project-title')) { resolve(); return; }
		const observer = new window.MutationObserver(() => {
			if (!window.document.getElementById('project-title')) return;
			observer.disconnect();
			resolve();
		});
		observer.observe(window.document, { childList: true, subtree: true });
	});
}

// With a usable evidence store the audit is kept in its kv store; without
// one, in browser storage as before.
function storedAudit(storage, idb) {
	const kv = idb.databases.get('a11yAudit').stores.get('kv');
	if (kv && kv.has('a11yAuditData')) return kv.get('a11yAuditData');
	return storage.store.get('a11yAuditData') || '';
}

function autosaveHandle(state) {
	return {
		name: 'audit-autosave.json',
		queryPermission: async () => 'granted',
		requestPermission: async () => 'granted',
		createWritable: async () => ({
			write: async data => { state.autosaved.push(String(data)); },
			close: async () => {},
		}),
	};
}

(async () => {
	console.log('Screenshot export inlining');

	// -----------------------------------------------------------------------
	// 1. The exported file carries bytes, never references
	// -----------------------------------------------------------------------
	const idb = createIndexedDb();
	const storage = makeStorage({ a11yAuditData: JSON.stringify(auditWith({ finding: SHOT_A, checklist: SHOT_B })) });
	const app = boot({ storage, indexedDb: idb });
	await waitUntil(() => storedAudit(storage, idb).includes(TOKEN));
	check('the migration moved the screenshots into the evidence store',
		storedAudit(storage, idb).includes(TOKEN)
		&& !storedAudit(storage, idb).includes('data:image/'),
		storedAudit(storage, idb).slice(0, 160));

	check('the final review offers the export action', runExport(app.window));
	await waitUntil(() => app.state.exported.length > 0);
	const exported = app.state.exported;
	// Asserted on the whole string rather than on parsed fields: a token
	// anywhere in the file is the failure, wherever it turns up.
	check('the exported file contains no reference token', exported.length > 0 && !exported.includes(TOKEN),
		exported.slice(0, 200));
	check('the exported file carries the screenshot bytes',
		exported.includes(SHOT_A) && exported.includes(SHOT_B));
	const parsed = JSON.parse(exported);
	check('the exported findings and answers hold the data URLs themselves',
		parsed.findings[0].images[0] === SHOT_A && parsed.checklist[QUESTION_ID].image === SHOT_B,
		JSON.stringify({ finding: String(parsed.findings[0].images[0]).slice(0, 40), answer: String(parsed.checklist[QUESTION_ID].image).slice(0, 40) }));
	app.window.close();

	// -----------------------------------------------------------------------
	// 2. The auto-saved file carries the same guarantee
	// -----------------------------------------------------------------------
	const autosaveIdb = createIndexedDb();
	const autosaveStorage = makeStorage({ a11yAuditData: JSON.stringify(auditWith({ finding: SHOT_A, checklist: SHOT_B })) });
	const autosaveApp = boot({ storage: autosaveStorage, indexedDb: autosaveIdb, autosave: true });
	autosaveIdb.store('kv').set('autosaveHandle', autosaveHandle(autosaveApp.state));
	// The handle is read back through the product's own restore path.
	autosaveApp.window.close();

	const linkedIdb = createIndexedDb();
	const linkedStorage = makeStorage({ a11yAuditData: JSON.stringify(auditWith({ finding: SHOT_A, checklist: SHOT_B })) });
	const linked = boot({ storage: linkedStorage, indexedDb: linkedIdb, autosave: true });
	linkedIdb.store('kv').set('autosaveHandle', autosaveHandle(linked.state));
	await waitUntil(() => storedAudit(linkedStorage, linkedIdb).includes(TOKEN));
	const linkedTarget = linked.document.getElementById('audit-target');
	linkedTarget.value = 'application';
	linkedTarget.dispatchEvent(new linked.window.Event('change', { bubbles: true }));
	await new Promise(resolve => setTimeout(resolve, 1700));
	await waitUntil(() => linked.state.autosaved.length > 0);
	const autosaved = linked.state.autosaved[linked.state.autosaved.length - 1] || '';
	check('the auto-saved file carries the screenshot bytes',
		autosaved.includes(SHOT_A) && autosaved.includes(SHOT_B), autosaved.slice(0, 160));
	check('the auto-saved file contains no reference token', !autosaved.includes(TOKEN));
	linked.window.close();

	// -----------------------------------------------------------------------
	// 3. Round trip: export, start clean, import the exported file
	// -----------------------------------------------------------------------
	const importIdb = createIndexedDb();
	const importStorage = makeStorage({});
	const importApp = boot({ storage: importStorage, indexedDb: importIdb });
	await settle();
	await openFile(importApp.window, exported, { name: 'audit.json' });
	await waitUntil(() => storedAudit(importStorage, importIdb).includes(TOKEN));
	const importedShell = storedAudit(importStorage, importIdb);
	check('an import re-extracts the screenshots rather than spending the audit budget on them',
		importedShell.includes(TOKEN) && !importedShell.includes('data:image/'),
		importedShell.slice(0, 160));
	check('the imported screenshots reach the evidence store',
		screenshotStore(importIdb).size === 2, String(screenshotStore(importIdb).size));
	check('the imported audit keeps its text',
		JSON.parse(importedShell).checklist[QUESTION_ID].notes === 'Focus is lost after the dialog closes.');
	importApp.window.close();

	// -----------------------------------------------------------------------
	// 4. A reference with no blob exports as nothing, and says so
	// -----------------------------------------------------------------------
	// The store this audit's references were written against will not open
	// here, so the references stay in the model and the export is the surface
	// that has to deal with them.
	const goneIdb = createIndexedDb();
	goneIdb.failOpen = true;
	goneIdb.store('screenshots');
	const goneStorage = makeStorage({
		a11yAuditData: JSON.stringify(auditWith({
			finding: WorkbenchStorage.screenshotRef('sgoneaaaa1'),
			checklist: WorkbenchStorage.screenshotRef('sgoneaaaa2'),
		})),
	});
	const gone = boot({ storage: goneStorage, indexedDb: goneIdb });
	await waitUntil(() => bannerText(gone.window).includes(WorkbenchStorage.missingScreenshotsMessage(2)));
	check('the unresolvable screenshots are reported when the audit loads',
		bannerText(gone.window).includes(WorkbenchStorage.missingScreenshotsMessage(2)),
		bannerText(gone.window));
	runExport(gone.window);
	await waitUntil(() => gone.state.exported.length > 0);
	const goneExport = gone.state.exported;
	check('an unresolvable reference never ships in the file', !goneExport.includes(TOKEN), goneExport.slice(0, 200));
	check('the unresolvable screenshot exports as an empty field, not as a token',
		JSON.parse(goneExport).checklist[QUESTION_ID].image === ''
		&& JSON.parse(goneExport).findings[0].images[0] === '');
	check('the rest of the audit is still in the file',
		JSON.parse(goneExport).checklist[QUESTION_ID].notes === 'Focus is lost after the dialog closes.');
	check('the interface says how many screenshots the file does not have',
		bannerText(gone.window).includes(WorkbenchStorage.missingScreenshotExportText(2)), bannerText(gone.window));
	gone.window.close();

	// -----------------------------------------------------------------------
	// 5. An export driven before hydration settles still carries the bytes
	// -----------------------------------------------------------------------
	// The pre-hydration window is one round trip of the evidence store. An
	// export inside it must wait rather than write a file full of gaps.
	const earlyIdb = createIndexedDb();
	const earlyStore = earlyIdb.store('screenshots');
	const findingId = 'searlyaaa1';
	const answerId = 'searlyaaa2';
	earlyStore.set(findingId, { dataUrl: SHOT_A, at: Date.now(), bytes: 10 });
	earlyStore.set(answerId, { dataUrl: SHOT_B, at: Date.now(), bytes: 10 });
	const earlyStorage = makeStorage({
		a11yAuditData: JSON.stringify(auditWith({
			finding: WorkbenchStorage.screenshotRef(findingId),
			checklist: WorkbenchStorage.screenshotRef(answerId),
		})),
	});
	// No settle: the screenshots' read has not had its turn yet, so the audit
	// still holds references at the moment the export is asked for.
	const early = boot({ storage: earlyStorage, indexedDb: earlyIdb });
	await whenBuilt(early.window);
	check('the export is driven before the evidence store has answered', early.state.exported === '');
	check('the final review still offers the export action', runExport(early.window));
	check('nothing was written on the spot', early.state.exported === '');
	await waitUntil(() => early.state.exported.length > 0);
	check('the deferred export carries the screenshot bytes',
		early.state.exported.includes(SHOT_A) && early.state.exported.includes(SHOT_B),
		early.state.exported.slice(0, 200));
	check('the deferred export contains no reference token', !early.state.exported.includes(TOKEN));
	early.window.close();

	// -----------------------------------------------------------------------
	// 6. The generated Word documents wait on the same hydration
	// -----------------------------------------------------------------------
	// A report or statement generated inside the pre-hydration window must not
	// be built from a model still holding references, which would be a Word
	// file with the screenshots missing and nothing saying so.
	const genIdb = createIndexedDb();
	const genStore = genIdb.store('screenshots');
	const genFindingId = 'sgenaaaaa1';
	const genAnswerId = 'sgenaaaaa2';
	genStore.set(genFindingId, { dataUrl: SHOT_A, at: Date.now(), bytes: 10 });
	genStore.set(genAnswerId, { dataUrl: SHOT_B, at: Date.now(), bytes: 10 });
	const genStorage = makeStorage({
		a11yAuditData: JSON.stringify(auditWith({
			finding: WorkbenchStorage.screenshotRef(genFindingId),
			checklist: WorkbenchStorage.screenshotRef(genAnswerId),
		})),
	});
	const captured = {};
	// No settle: both builders are taken while the evidence store is still
	// answering, which is the window the failure lived in.
	const gen = boot({ storage: genStorage, indexedDb: genIdb, beforeReady: win => captureGeneration(win, captured) });
	await whenBuilt(gen.window);
	gen.document.getElementById('generate-report-btn')?.dispatchEvent(new gen.window.Event('click', { bubbles: true }));
	check('the report surface hands over a document builder', typeof (captured.report || {}).buildDocument === 'function');
	gen.document.querySelector('[data-act="statement-word"]')?.dispatchEvent(new gen.window.Event('click', { bubbles: true }));
	check('the statement surface hands over a document builder', typeof (captured.statement || {}).buildDocument === 'function');

	for (const surface of ['report', 'statement']) {
		const built = captured[surface].buildDocument();
		check(`the ${surface} builder returns something to wait on`, !!built && typeof built.then === 'function');
		const document_ = await built;
		const text = JSON.stringify(document_);
		check(`the generated ${surface} carries the screenshot bytes`,
			text.includes(SHOT_A) && text.includes(SHOT_B), text.slice(0, 200));
		check(`the generated ${surface} contains no reference token`, !text.includes(TOKEN), text.slice(0, 200));
	}
	gen.window.close();

	// The module has to await what those builders return. The statement path
	// proves it at run time: an unawaited promise carries no statementData, so
	// the refusal notice would fire instead of the download.
	const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
	const { engineWindow } = require('./helpers/word-engine');
	const notices = [];
	const engineView = engineWindow();
	const outcome = await WorkbenchGenerate.runStatement({
		window: engineView,
		buildDocument: async () => ({ statement: { siteName: 'Example' }, statementData: { issues: [] } }),
		notice: entry => { notices.push(entry); },
	});
	check('the module awaits the builder before the statement-data check',
		outcome.ok && engineView.downloads.length === 1 && notices.length === 0, JSON.stringify(notices));

	// The report's builder is called from the generate dialog – to count the
	// parts still to complete and to generate – so its call
	// site is pinned in the source with the statement's.
	const generateSource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-generate.js'), 'utf8');
	const builderCalls = [...generateSource.matchAll(/(await\s+)?options\.buildDocument\(\)/g)];
	check('every builder call in the module is awaited',
		builderCalls.length === 3 && builderCalls.every(match => !!match[1]),
		builderCalls.map(match => match[0]).join(' | '));

	console.log(failures ? `\nFAILED (${failures})` : '\nScreenshot export inlining checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	// The empty unhandledRejection handler above would otherwise swallow a throw
	// here, and a run that stopped part-way would exit 0 with checks unrun.
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
