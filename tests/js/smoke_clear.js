// Focused smoke test for the "Clear All" button.
// Cleared data must not reappear on reload: every persisted trace — main store,
// rolling backup, and the modified/export markers — is absent after a clear, and
// the unsaved-changes guard stays silent for the
// deliberate reload it triggers. The reload opens on a message, with focus,
// saying the audit was cleared, and its action reaches the project title.
//
// Run: node tests/js/smoke_clear.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const workbenchStorage = fs.readFileSync(path.join(ROOT, 'app', 'workbench-storage.js'), 'utf8');
const workbenchLibrary = fs.readFileSync(path.join(ROOT, 'app', 'workbench-library.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

// location.reload is not implemented in jsdom and throws a "Not implemented: navigation"
// jsdomError — capture that as our signal that the reload was triggered.
const { VirtualConsole } = require('jsdom');
const vc = new VirtualConsole();
let reloaded = false;
// What the evidence store held at the instant of the reload. The clear has to
// be complete before the page goes, not merely by the time a check looks.
let atReload = null;
let idb = null;
vc.on('jsdomError', err => {
	if (/navigation|reload/i.test(err && err.message || '')) {
		if (!reloaded && idb) atReload = { screenshots: idb.store('screenshots').size, autosaveHandle: idb.store('kv').has('autosaveHandle'), feedback: feedbackRecords().size, audit: idb.store('kv').has('a11yAuditData') || idb.store('kv').has('a11yAuditData_backup') };
		reloaded = true;
		return;
	}
	console.error('JSDOM ERROR:', err && err.stack || err);
});

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;

// jsdom lacks these; the app feature-detects them, but stub the ones our path touches.
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
const { watchAppModals } = require('./helpers/app-modals.js');
const modalWatch = watchAppModals(window, { confirmAnswer: true });   // auto-accept the confirm dialog
// The deliberate reload rejects inside the async handler under jsdom — swallow it.
process.on('unhandledRejection', () => {});

// Seed persisted state as if a real audit were in progress, including a fresh backup
// and dirty markers (modified after the last export) — the state a reload
// would recover from if a clear left any trace. Use a self-contained valid audit seed.
const seed = {
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '', methods: ['email'] }],
		'project-title': 'Clear all smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};
window.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
window.localStorage.setItem('a11yAuditData_backup', JSON.stringify({ at: Date.now(), data: seed }));
window.localStorage.setItem('a11yGuidedState', '{}');
window.localStorage.setItem('a11yAuditMode', 'guided');
window.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
window.localStorage.setItem('a11yLinearWorkspaceSettings', JSON.stringify({ preview: false }));
window.localStorage.setItem('a11yLastExport', String(Date.now() - 10000));
window.localStorage.setItem('a11yLastModified', String(Date.now()));

// AI settings are preferences, not audit data, so they survive exactly as the
// theme does. The key is not audit data either, and goes: an auditor clearing
// a machine expects the credential deleted. That covers both places it can be —
// the browser session, and the device copy a ticked remember option writes.
window.localStorage.setItem('a11yAiSettings', JSON.stringify({ version: 1, enabled: true, baseUrl: 'https://ai.example.test/api/v1', model: 'test-model', feedbackCapture: false }));
window.sessionStorage.setItem('fettleAiConfig', JSON.stringify({ version: 1, apiKey: 'sk-not-a-real-key-0000' }));
window.localStorage.setItem('a11yAiKey', 'sk-not-a-real-key-0000');

// The screenshots are as much a persisted trace of the audit as its text, so
// the evidence store is seeded too and has to be empty afterwards.
const { installIndexedDb } = require('./helpers/indexeddb-memory');
idb = installIndexedDb(window);
idb.store('kv').set('autosaveHandle', { name: 'audit-autosave.json' });
// A part-finished report setup keeps the filled-in reports added to it.
idb.store('kv').set('a11yReportSetupDraft', { version: 1, state: {} });
idb.store('screenshots').set('sclearaaa1', { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', at: Date.now(), bytes: 10 });
// Feedback on AI results lives in a database of its own and holds audit
// content – what was sent from the audit and what came back – so it is
// seeded too and has to be empty afterwards.
idb.databases.set('a11yAiFeedback', {
	name: 'a11yAiFeedback',
	version: 1,
	stores: new Map([['records', new Map([
		['fb-clear-1', { schema: 'fettle-ai-feedback', schemaVersion: 1, id: 'fb-clear-1', feature: 'criterion-prose-polish', input: { reportText: 'Wording from the audit.' }, output: { rewritten: 'Wording from the audit, tidied.' }, verdict: 'useful', events: [] }],
		['fb-clear-2', { schema: 'fettle-ai-feedback', schemaVersion: 1, id: 'fb-clear-2', feature: 'testing-coach', input: { reportText: 'Wording from the audit.' }, output: { message: 'Check the wording.' }, verdict: 'not-right', events: [] }],
	])]]),
	connections: new Set(),
});
function feedbackRecords() {
	return idb.databases.get('a11yAiFeedback').stores.get('records');
}
// The switch that keeps feedback is a preference, stored with the AI settings.

// Boot the app.
window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);
window.eval(workbenchStorage);
window.eval(workbenchLibrary);

window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

// jsdom cannot reload, so the page the reload would open is a second window
// booted on what the first one left in storage.
function bootAfterReload() {
	const afterVc = new VirtualConsole();
	afterVc.on('jsdomError', err => console.error('JSDOM ERROR (after the reload):', err && err.stack || err));
	const after = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: afterVc, url: 'http://localhost/' });
	const win = after.window;
	win.scrollIntoView = () => {};
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
	win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	[['localStorage', window.localStorage], ['sessionStorage', window.sessionStorage]].forEach(([name, from]) => {
		for (let i = 0; i < from.length; i++) win[name].setItem(from.key(i), from.getItem(from.key(i)));
	});
	// The same database the first window wrote, as a reload would find it.
	win.indexedDB = idb.indexedDB;
	[workbenchCopy, questionBank, workbenchProfile, reportProse, workbenchUtils, workbenchQuestionPack, workbenchEvidence, workbenchStorage, workbenchLibrary, script]
		.forEach(source => win.eval(source));
	win.document.dispatchEvent(new win.Event('DOMContentLoaded'));
	return win;
}

// With a database the Workbench reads the stored audit before it builds the
// interface, so a window is ready once the project title exists.
// Booting script.js in jsdom takes seconds on a busy runner, so the deadline
// only bounds a hang; the check runs as soon as the title exists.
function whenBooted(win, then, deadline = Date.now() + 30000) {
	if (win.document.getElementById('project-title') || Date.now() > deadline) { then(); return; }
	setTimeout(() => whenBooted(win, then, deadline), 10);
}

whenBooted(window, () => {
console.log('Clear All');
assert(idb.store('kv').has('a11yAuditData'), 'the seeded audit moved into the database (precondition)');

// Sanity: the unsaved-changes guard would normally fire while dirty.
let guardFiredBefore = false;
{
	const e = new window.Event('beforeunload', { cancelable: true });
	e.preventDefault = () => { guardFiredBefore = true; };
	window.dispatchEvent(e);
}
assert(guardFiredBefore, 'unsaved-changes guard is armed while dirty (precondition)');

// Click Clear All.
window.document.getElementById('clear-all-btn').dispatchEvent(new window.Event('click'));

// The clear awaits its confirm dialog and two IndexedDB transactions before it
// reloads, so the checks wait for the reload itself, up to a deadline long
// enough for a loaded machine, rather than for a fixed delay.
const deadline = Date.now() + 30000;
(function settle() {
	if (!reloaded && Date.now() < deadline) { setTimeout(settle, 25); return; }
	// The confirmation names every consequence the clear has: the key and the
	// auto-save link go with the audit, and the file itself is untouched.
	const confirmText = modalWatch.state.dialogs[0] || '';
	assert(confirmText.includes(window.WorkbenchCopy.clearAll.message), `the confirmation names the AI key, the auto-save file link and the feedback on AI suggestions, and says the file on disk stays (${confirmText})`);
	assert(reloaded, 'the page was reloaded');
	for (const k of ['a11yAuditData', 'a11yAuditData_backup', 'a11yGuidedState', 'a11yAuditMode', 'a11yLinearWorkspacePreset', 'a11yLinearWorkspaceSettings', 'a11yLastExport', 'a11yLastModified']) {
		const value = window.localStorage.getItem(k);
		assert(value === null, `localStorage key "${k}" was removed${value === null ? '' : ` (found ${value})`}`);
	}

	assert(window.sessionStorage.getItem('fettleAiConfig') === null, 'the AI key was removed from the browser session');
	assert(window.localStorage.getItem('a11yAiKey') === null, 'the remembered AI key was removed from this device');
	assert(window.localStorage.getItem('a11yAiSettings') !== null, 'the AI preferences survive, as the theme does');
	assert(JSON.parse(window.localStorage.getItem('a11yAiSettings')).feedbackCapture === false,
		'the switch that keeps feedback is a preference and survives with them');

	// Simulate the reload's load path. With the backup deleted there is nothing
	// left to recover, so a fresh boot starts empty.
	const recovered = window.localStorage.getItem('a11yAuditData') || window.localStorage.getItem('a11yAuditData_backup')
		|| idb.store('kv').get('a11yAuditData') || idb.store('kv').get('a11yAuditData_backup') || null;
	assert(recovered === null, 'no data survives for the next reload to recover');
	assert(atReload && atReload.audit === false, 'the audit and its backup had left the database when the page reloaded');

	// The evidence store is the other half of the persisted audit.
	assert(idb.store('screenshots').size === 0, 'the screenshots were removed from the evidence store');
	assert(!idb.store('kv').has('autosaveHandle'), 'the auto-save file link was forgotten');
	assert(!idb.store('kv').has('a11yReportSetupDraft'), 'the part-finished report setup and the reports in it were removed');
	// Feedback on AI results holds audit content, so it goes with the audit.
	assert(feedbackRecords().size === 0, `every feedback record was removed from its own database (${feedbackRecords().size} left)`);
	assert(atReload && atReload.feedback === 0, `the feedback was already cleared when the page reloaded (${JSON.stringify(atReload)})`);
	assert(atReload && atReload.screenshots === 0 && !atReload.autosaveHandle,
		`the evidence store and the auto-save link were already cleared when the page reloaded (${JSON.stringify(atReload)})`);

	// The guard must NOT block the deliberate reload it triggered.
	let guardFiredDuringClear = false;
	const e = new window.Event('beforeunload', { cancelable: true });
	e.preventDefault = () => { guardFiredDuringClear = true; };
	window.dispatchEvent(e);
	assert(!guardFiredDuringClear, 'unsaved-changes guard stays silent during the clear reload');

	// The reload leaves a message behind, as the imports do: what happened,
	// and where the next audit starts.
	const copy = window.WorkbenchCopy.clearAll;
	let queued = null;
	try { queued = JSON.parse(window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null'); } catch (error) { queued = null; }
	assert(!!queued && queued.message === copy.cleared, `the clear queues a message for the reload (${queued && queued.message})`);
	assert(!!queued && !!queued.action && queued.action.label === copy.openProjectDetails && queued.action.selector === '#project-title',
		'the queued message offers the way to Project details');

	console.log('\nAfter the reload');
	const after = bootAfterReload();
	whenBooted(after, () => setTimeout(() => {
		const doc = after.document;
		const banner = doc.querySelector('#session-message-region .session-message');
		const bannerText = (banner && banner.querySelector('.session-message-text')?.textContent || '').replace(/\s+/g, ' ').trim();
		assert(bannerText === copy.cleared, `the page opens on the message saying the audit was cleared (${bannerText})`);
		assert(!!banner && doc.activeElement === banner, 'focus is on the message, so it is read first');
		assert(after.sessionStorage.getItem('a11yAuditSessionMessage') === null, 'the message is shown once');
		assert(doc.getElementById('project-title')?.value === '', 'the page opens on an empty audit');
		const jump = banner && banner.querySelector('.session-message-action');
		assert(!!jump && jump.textContent.trim() === copy.openProjectDetails, 'the message offers Open Project details');
		if (jump) jump.click();
		assert(doc.activeElement === doc.getElementById('project-title'), 'the action moves focus to the project title');

		after.close();
		console.log(failures ? `\nFAILED (${failures})` : '\nAll clear-all checks passed');
		process.exit(failures ? 1 : 0);
	}, 100));
})();
});
