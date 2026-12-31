// Focused smoke for the Workbench half of browser provenance.
//
// The Word generator emits a concise browser note on an automated finding when
// the results differ across the tested browsers. The browser preview has to say
// the same thing about the same finding, or the shared-contract guarantee - that preview
// and Word agree on content and meaning - is broken by the feature that was
// meant to complete the provenance rule.
//
// The Python side is tests/python/smoke_report_browser_provenance.py. The cases
// below are deliberately the same cases, so a divergence shows up as one side
// passing and the other failing.
//
// The preview is read out of the rendered DOM rather than by calling into the
// DOMContentLoaded closure, so this exercises the same path an auditor sees.
//
// Run: node tests/js/smoke_browser_provenance_preview.js
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const DIFFERED = require(path.join(ROOT, 'app', 'report-content-contract.js')).contract.browser.prose.provenanceDiffered;
const differed = (observed, missing) => DIFFERED.replace('{observed}', observed).replace('{missing}', missing);
const DESCRIPTION = 'Buttons expose no accessible name.';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'picker-markup.js',
	'workbench-storage.js',
	'workbench-method.js',
	'report-exports.js',
	'report-document.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

/**
 * Boot the Workbench with one automated finding and return its rendered
 * preview text. `observed` is the list of browsers the Scanner recorded, or
 * null for a finding that carries no provenance at all. `scanned` is the list
 * of browsers with a record of a Scanner run on the page.
 */
function previewFor(testedBrowsers, observed, scanned = ['chrome', 'firefox', 'edge']) {
	const audit = {
		projectDetails: {
			'project-title': 'Provenance preview smoke',
			'audit-target': 'website',
			browsers: testedBrowsers,
			automatedTools: ['axe'],
		},
		samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
		checklist: {},
		elementInventory: {},
		elementLog: [],
		preferences: {},
		scannerRuns: scanned.map(name => ({
			runKey: `run-${name}`, browser: { name }, exports: [{ coverage: [{ workbenchPageId: 'home', scannedAt: '2026-07-14T10:00:00.000Z' }] }],
		})),
		findings: [{
			id: 1,
			section: 'p1-automated',
			tool: 'axe',
			description: DESCRIPTION,
			page: 'home',
			pages: ['home'],
			wcag: '4.1.2',
			criteria: ['4.1.2'],
			image: '',
			...(observed === null ? {} : {
				scannerProvenance: { runs: observed.map(name => ({ browser: { name } })) },
				includesUnscanned: false,
			}),
		}],
	};

	const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
	const { window } = dom;

	const store = new Map([['a11yAuditData', JSON.stringify(audit)]]);
	const storage = {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => { store.set(key, String(value)); },
		removeItem: key => { store.delete(key); },
		key: index => Array.from(store.keys())[index] ?? null,
		clear: () => store.clear(),
	};
	Object.defineProperty(storage, 'length', { get: () => store.size });
	Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });

	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.requestAnimationFrame = fn => setTimeout(() => fn(Date.now()), 0);
	window.cancelAnimationFrame = () => {};
	window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
	window.scrollTo = () => {};
	window.confirm = () => false;
	window.alert = () => {};
	if (!window.Element.prototype.scrollIntoView) window.Element.prototype.scrollIntoView = () => {};

	window.eval(sources);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

	const slot = window.document.querySelector('.automated-report-preview');
	const text = (slot ? slot.textContent : '').replace(/\s+/g, ' ').trim();
	window.close();
	return text;
}

const TESTED = ['Chrome', 'Firefox', 'Edge'];

// Guard against the whole suite passing because the preview never rendered.
const baseline = previewFor(TESTED, ['chrome', 'firefox']);
check('the automated preview renders the finding under test',
	baseline.includes(DESCRIPTION), baseline.slice(0, 400));

check('a finding missing from one browser says so in the preview',
	baseline.includes(differed('Google Chrome and Firefox', 'Microsoft Edge')),
	baseline.slice(0, 400));
check('the note follows the description rather than replacing it',
	baseline.includes(`${DESCRIPTION} ${differed('Google Chrome and Firefox', 'Microsoft Edge')}`),
	baseline.slice(0, 400));

const single = previewFor(TESTED, ['firefox']);
check('a finding in only one browser says so in the preview',
	single.includes(differed('Firefox', 'Google Chrome and Microsoft Edge')),
	single.slice(0, 400));

const partlyScanned = previewFor(TESTED, ['chrome'], ['chrome', 'firefox']);
check('a browser with no record of a scan is never named as clear',
	partlyScanned.includes(differed('Google Chrome', 'Firefox')),
	partlyScanned.slice(0, 400));

const everywhere = previewFor(TESTED, ['chrome', 'firefox', 'edge']);
check('a finding present in every tested browser adds no note',
	everywhere.includes(DESCRIPTION) && !everywhere.includes('but not in'),
	everywhere.slice(0, 400));

const none = previewFor(TESTED, null);
check('a finding with no provenance adds no note',
	none.includes(DESCRIPTION) && !none.includes('but not in'),
	none.slice(0, 400));

const oneBrowser = previewFor(['Chrome'], ['chrome']);
check('a single tested browser adds no note',
	oneBrowser.includes(DESCRIPTION) && !oneBrowser.includes('but not in'),
	oneBrowser.slice(0, 400));

const untested = previewFor(TESTED, ['chrome', 'firefox', 'edge', 'brave']);
check('a browser outside the tested set is ignored rather than reported',
	!untested.includes('but not in') && !untested.includes('Brave'),
	untested.slice(0, 400));

// The report labels must come from the shared contract, not a local list, so
// preview and Word name the same browser the same way.
const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'report-kit', 'report-content-contract.json'), 'utf8'));
check('the preview uses the shared contract phrase',
	contract.browser.prose.provenanceDiffered === 'Detected in {observed} but not in {missing}.',
	contract.browser.prose.provenanceDiffered);
check('the preview uses the shared report label for Edge',
	baseline.includes('Microsoft Edge') && !baseline.includes('but not in Edge.'),
	baseline.slice(0, 400));

console.log(failures ? `\nFAILED (${failures})` : '\nBrowser provenance preview checks passed');
process.exit(failures ? 1 : 0);
