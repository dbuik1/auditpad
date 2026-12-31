/* Focused smoke for the keystroke save path and the storage measurement that
   rides on it.
   Run: node tests/js/smoke_keystroke_save.js

   Typing an evidence paragraph must not serialise the whole audit — findings,
   screenshots and all — once per keystroke, nor read every a11y* key back out
   to measure what it has just written. The coalescing must not cost the
   auditor anything: the dirty state is still immediate, leaving a field still
   writes, and nothing is left waiting when the page reloads or goes. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const { openSettingsPage } = require('./helpers/settings-pages');
const sources = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-pack-editor.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-settings.js',
	'workbench-settings-screen.js',
	'workbench-settings-ai.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'workbench-storage.js',
	'picker-markup.js',
	'workbench-key-formats.js',
	'workbench-key-check.js',
	'workbench-generate.js',
	'workbench-team-bundle.js',
	'workbench-pack-trust.js',
	'workbench-team-pack.js',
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

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const AUDIT = {
	projectDetails: { 'project-title': 'Keystroke save smoke', automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

// A localStorage stand-in that counts what the save path reads and writes, so
// the cost of a keystroke is measured rather than assumed.
function installCountingStorage(window) {
	const store = new Map();
	const counts = { reads: {}, writes: {} };
	const bump = (bucket, key) => { bucket[key] = (bucket[key] || 0) + 1; };
	const storageStub = {
		getItem: key => { bump(counts.reads, key); return store.has(key) ? store.get(key) : null; },
		setItem: (key, value) => { bump(counts.writes, key); store.set(key, String(value)); },
		removeItem: key => { store.delete(key); },
		key: index => Array.from(store.keys())[index] ?? null,
		clear: () => store.clear(),
	};
	Object.defineProperty(storageStub, 'length', { get: () => store.size });
	Object.defineProperty(window, 'localStorage', { value: storageStub, configurable: true });
	return { store, counts };
}

function boot(options = {}) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (/navigation to another Document/i.test(error && error.message || '')) return;
		console.error('JSDOM ERROR:', error && error.stack || error);
	});
	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: 'http://localhost/',
	});
	const { window } = dom;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
	window.scrollTo = () => {};
	window.WorkbenchStorage = WorkbenchStorage;
	const storage = installCountingStorage(window);
	storage.store.set('a11yAuditData', JSON.stringify(options.audit || AUDIT));
	if (options.seed) options.seed(storage.store);
	// The rolling backup interval keeps Node alive and would write between the
	// checks; the save path under test is driven directly instead.
	const realSetInterval = window.setInterval.bind(window);
	window.setInterval = () => realSetInterval(() => {}, 1e9);
	sources.forEach(source => window.eval(source));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { dom, window, ...storage };
}

function type(window, field, value) {
	field.value = value;
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
}

(async () => {
	console.log('Keystroke save path');

	// ---- one write for a burst of typing ----
	{
		const { dom, window, store, counts } = boot();
		const summary = window.document.getElementById('s-summary-text');
		check(!!summary, 'the summary field is available to type into');
		const before = counts.writes.a11yAuditData || 0;
		const readsBefore = counts.reads.a11yAuditData || 0;
		const sentence = 'Keyboard access failed on the search results page.';
		for (let i = 1; i <= sentence.length; i += 1) type(window, summary, sentence.slice(0, i));
		check((counts.writes.a11yAuditData || 0) === before, 'a burst of keystrokes serialises the audit no times while it is still being typed');
		check(Number(store.get('a11yLastModified')) > 0 && (counts.writes.a11yLastModified || 0) >= sentence.length,
			'each keystroke still marks the audit as modified, so the dirty state is immediate');

		await wait(450);
		check((counts.writes.a11yAuditData || 0) === before + 1, 'the settled typing is written once');
		check(JSON.parse(store.get('a11yAuditData')).checklist['s-summary-text'].details === sentence,
			'the written audit holds every keystroke of the burst');
		check((counts.reads.a11yAuditData || 0) === readsBefore,
			'measuring what the save cost never reads the audit back out of storage');
		dom.window.close();
	}

	// ---- leaving the field, and every other save, still writes at once ----
	{
		const { dom, window, store, counts } = boot();
		const summary = window.document.getElementById('s-summary-text');
		type(window, summary, 'The skip link was unreachable.');
		const before = counts.writes.a11yAuditData || 0;
		summary.dispatchEvent(new window.Event('focusout', { bubbles: true }));
		check((counts.writes.a11yAuditData || 0) === before + 1, 'leaving the field writes the typing without waiting');
		check(JSON.parse(store.get('a11yAuditData')).checklist['s-summary-text'].details === 'The skip link was unreachable.',
			'the field it left is what was written');

		type(window, summary, 'The skip link was unreachable. Focus order was inconsistent.');
		const target = window.document.getElementById('audit-target');
		target.value = 'application';
		target.dispatchEvent(new window.Event('change', { bubbles: true }));
		const stored = JSON.parse(store.get('a11yAuditData'));
		check(stored.projectDetails.auditTarget === 'application', 'a change event saves immediately, as it always did');
		check(/Focus order was inconsistent/.test(stored.checklist['s-summary-text'].details),
			'an immediate save carries the typing that was still waiting');

		await wait(450);
		dom.window.close();
	}

	// ---- nothing is left waiting when the page goes ----
	{
		const { dom, window, store } = boot();
		type(window, window.document.getElementById('s-summary-text'), 'Colour contrast failed in the footer.');
		window.dispatchEvent(new window.Event('beforeunload'));
		check(JSON.parse(store.get('a11yAuditData')).checklist['s-summary-text'].details === 'Colour contrast failed in the footer.',
			'closing the page writes the typing that was still waiting');
		await wait(450);
		dom.window.close();
	}

	{
		const { dom, window, store } = boot();
		type(window, window.document.getElementById('s-summary-text'), 'Headings skipped a level on every page.');
		window.dispatchEvent(new window.Event('pagehide'));
		check(JSON.parse(store.get('a11yAuditData')).checklist['s-summary-text'].details === 'Headings skipped a level on every page.',
			'a tab hidden without unloading writes the typing that was still waiting');
		await wait(450);
		dom.window.close();
	}

	// ---- the reload an applied question pack runs ----
	{
		const { dom, window, store } = boot();
		const document = window.document;
		openSettingsPage(document, 'organisation');
		document.getElementById('pack-editor-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
		const overlay = document.querySelector('.pack-editor-overlay');
		check(!!overlay, 'the pack editor opens');
		const packJSON = fs.readFileSync(path.join(ROOT, 'docs', 'question-packs', 'example-organisation.json'), 'utf8');
		const loadInput = overlay.querySelector('.pe-load-input');
		Object.defineProperty(loadInput, 'files', {
			value: [new window.File([packJSON], 'example-organisation.json', { type: 'application/json' })],
			configurable: true,
		});
		loadInput.dispatchEvent(new window.Event('change', { bubbles: true }));
		for (let i = 0; i < 40 && overlay.querySelector('.pe-download').disabled; i += 1) await wait(25);
		check(!overlay.querySelector('.pe-download').disabled, 'the loaded pack is a valid draft');

		type(window, document.getElementById('s-summary-text'), 'Typed while the pack editor was open.');
		overlay.querySelector('.pe-apply').dispatchEvent(new window.Event('click', { bubbles: true }));
		check(!!window.sessionStorage.getItem('fettleQuestionPackDocuments'), 'the pack is applied to this session');
		check(JSON.parse(store.get('a11yAuditData')).checklist['s-summary-text'].details === 'Typed while the pack editor was open.',
			'applying a pack writes the waiting typing before it reloads the page');
		await wait(450);
		dom.window.close();
	}

	// ---- the storage warning still arrives on the typing that caused it ----
	{
		const near = 'q'.repeat(Math.round(WorkbenchStorage.ESTIMATED_QUOTA_BYTES * 0.8 / 2));
		const { dom, window } = boot({ seed: store => store.set('a11yAuditData_backup', near) });
		const status = () => window.document.getElementById('save-status').textContent;
		type(window, window.document.getElementById('s-summary-text'), 'Typed against a nearly full store.');
		await wait(450);
		check(/Storage (?:filling up|nearly full)/.test(status()),
			'a nearly full store still warns on the typing that filled it');
		dom.window.close();
	}

	// ---- a key written outside the save path is still counted ----
	{
		const { dom, window, store } = boot();
		const status = () => window.document.getElementById('save-status').textContent;
		type(window, window.document.getElementById('s-summary-text'), 'A quiet audit.');
		await wait(450);
		check(!/Storage/.test(status()), 'a quiet audit reports no storage warning');
		store.set('a11yAuditData_backup', 'q'.repeat(Math.round(WorkbenchStorage.ESTIMATED_QUOTA_BYTES * 0.8 / 2)));
		type(window, window.document.getElementById('s-summary-text'), 'A quiet audit beside a large backup.');
		await wait(450);
		check(/Storage (?:filling up|nearly full)/.test(status()),
			'a key that grew outside the save path is measured, not assumed');
		dom.window.close();
	}

	if (failures) {
		console.error(`\n${failures} keystroke save check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll keystroke save checks passed.');
	process.exit(0);
})();
