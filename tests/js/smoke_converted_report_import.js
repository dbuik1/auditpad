// Focused smoke for importing a converted Word report as a whole audit.
//
// Run: node tests/js/smoke_converted_report_import.js   (requires jsdom)
//
// This replaces smoke_legacy_fixture_import.js, which drove the same
// behaviours from a 9.6 MB legacy export. Two things made that fixture
// worth retiring: it carried a real audit's content into a public repository,
// and 99% of its bytes were twenty base64 screenshots that proved nothing the
// twentieth did not already prove.
//
// The behaviour under test is that `importAuditData` strips the converter's
// bulky `sourceReport` payload before anything reaches browser storage, while
// the app-facing references derived from it survive. Proving that needs a
// payload genuinely too large for storage - so the fixture on disk stays small
// and synthetic, and the smoke inflates it to a realistic size at run time.
// The repository carries no personal data; the assertion still faces a payload
// larger than the quota it must not exceed.
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openFile } = require('./helpers/open-file.js');

const ROOT = path.join(__dirname, '..', '..');
const STORAGE_LIMIT = 5000000;

let failures = 0;
function assert(cond, msg, detail = '') {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'converted-report-example.json'), 'utf8'));

// Inflate each source screenshot to roughly the size a real converted report
// produces, so the stored-size assertion below is not passing simply because
// the input was small. The payload is generated, never checked in.
const INFLATED_IMAGE_CHARS = 460000;
const filler = 'A'.repeat(INFLATED_IMAGE_CHARS);
fixture.sourceReport.images.forEach(image => {
	image.data = `data:image/png;base64,${filler}`;
	image.sizeBytes = INFLATED_IMAGE_CHARS;
});

const fixtureText = JSON.stringify(fixture);
assert(fixtureText.length > STORAGE_LIMIT,
	'the inflated fixture is larger than the storage limit it must not exceed',
	`${fixtureText.length} chars vs ${STORAGE_LIMIT}`);
assert(fs.statSync(path.join(ROOT, 'tests', 'fixtures', 'converted-report-example.json')).size < 100000,
	'the fixture stored in the repository stays small');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const modules = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-storage.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));
const script = [
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

const vc = new VirtualConsole();
vc.on('jsdomError', err => {
	if (!/navigation to another Document/i.test(err && err.message || '')) {
		console.error('JSDOM ERROR:', err && err.stack || err);
	}
});

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;
const { document } = window;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
window.alert = msg => { window.__lastAlert = msg; };

modules.forEach(source => window.eval(source));
window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const tick = (ms = 0) => new Promise(resolve => window.setTimeout(resolve, ms));

(async () => {
	console.log('Converted report import');

	assert(fixture.sourceReport.images.length === 20, 'the fixture carries a full set of source images');
	assert(fixture.sourceReport.paragraphs.length > 0, 'the fixture carries the converted paragraph stream');

	const refusal = await openFile(window, fixtureText, { name: 'converted-report-example.json' });
	assert(!refusal, 'the converted report opens as an audit', refusal);
	// The import replaces whatever is open, so the app asks first; answer it.
	for (let i = 0; i < 40 && !document.querySelector('.app-confirm-overlay') && !window.__lastAlert; i++) {
		await tick(25);
	}
	document.querySelector('.app-confirm-overlay [data-act="confirm"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
	for (let i = 0; i < 40 && !window.localStorage.getItem('a11yAuditData') && !window.__lastAlert; i++) {
		await tick(25);
	}

	const storedText = window.localStorage.getItem('a11yAuditData') || '';
	const stored = storedText ? JSON.parse(storedText) : null;

	assert(!window.__lastAlert, 'import does not show a storage or parse error', String(window.__lastAlert || ''));
	assert(stored?.projectDetails?.['project-title'] === 'Synthetic Converted Report', 'project details are imported');
	assert(!!stored, 'the audit reaches browser storage');

	// The behaviour this fixture exists for.
	assert(stored && !stored.sourceReport, 'sourceReport is stripped before browser storage');
	assert(storedText.length < STORAGE_LIMIT,
		'the stored audit stays below the browser storage quota',
		`${storedText.length} chars`);
	assert(!storedText.includes(filler.slice(0, 200)),
		'no source screenshot payload reaches browser storage');

	// What must survive the strip: the app-facing reference derived from it.
	assert(stored?.checklist?.['q-p3-magnification-level']?.sourceImage === 'media/image16.png',
		'an app-facing screenshot keeps its source image reference');
	assert(stored?.checklist?.['q-p2-keyboard-access']?.answer === 'no', 'checklist answers survive the import');
	assert(Array.isArray(stored?.samplePages) && stored.samplePages.length === 6, 'sample pages survive the import');
	assert(Array.isArray(stored?.findings) && stored.findings.length === 1, 'findings survive the import');
	assert(Array.isArray(stored?.followUpItems) && stored.followUpItems.length === 1, 'follow-up items survive the import');

	// Other converter-only fields are dropped by the same path.
	assert(stored && !stored.criteriaSnapshot && !stored.exportedAt && !stored.reportReadiness,
		'derived and transport-only fields are dropped');

	console.log(failures ? `\nFAILED (${failures})` : '\nAll converted report import checks passed');
	process.exit(failures ? 1 : 0);
})();
