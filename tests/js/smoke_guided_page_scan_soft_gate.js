// Focused smoke test for Guided page-scan workflow.
// Proves: Guided set-up fields carry Linear's labels; the page scan names its
// stage once, moves through its four parts with the card's own Next and
// Previous and counts each part; with no pages its empty state offers Add a
// page; no-page automated logging stays inline, Guided step 2 does not show
// Linear no-error controls, page completion records state, and Guided-created
// automated confirmations are invalidated when the sample page set changes.
//
// Run: node tests/js/smoke_guided_page_scan_soft_gate.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const vc = new VirtualConsole();
vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;
const { document } = window;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		'project-title': 'Guided page scan smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [],
	checklist: {},
	findings: [],
	elementLog: [],
	followUpItems: [{ text: 'Review page-scan evidence', pages: ['site-wide'] }],
}));

window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);


window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const input = el => el.dispatchEvent(new window.Event('input', { bubbles: true }));
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
// The page scan's own step number, from its compact status line.
const pageScanStep = () => Number(((document.querySelector('#guided-card .guided-page-scan-step-index')?.textContent || '').match(/\d+/) || [])[0]);
const pageScanNotice = () => !!(document.querySelector('#guided-card .guided-page-scan-notice')?.textContent || '').trim();
const numbersIn = value => (String(value).match(/\d+/g) || []).map(Number);

console.log('Guided page-scan soft gate');

click(document.getElementById('tab-guided'));
click(document.querySelector('.phase-chip[data-stage-id="setup"]'));
{
	const labelText = id => (document.querySelector(`label[for="${id}"]`)?.firstChild?.textContent || '').trim();
	const pairs = [['g-project-summary', 'project-summary'], ['g-tester-department', 'tester-department'], ['g-tester-name', 'tester-name'], ['g-project-title', 'project-title']];
	const differing = pairs.filter(([guided, linear]) => labelText(guided) !== labelText(linear));
	assert(differing.length === 0 && !!labelText('g-project-summary'), 'Guided set-up fields carry the same labels as Linear mode', JSON.stringify(differing.map(([g, l]) => [labelText(g), labelText(l)])));
}
click(document.querySelector('.phase-chip[data-stage-id="page-scan"]'));
assert(pageScanStep() === 1, 'guided page scan opens');

click(document.getElementById('guided-next'));
assert(pageScanStep() === 2, 'first Next press moves to the automated page-scan step');
click(document.getElementById('g-add-finding-btn'));
assert(pageScanStep() === 1 && pageScanNotice(), 'logging an automated website error with no pages returns to the page logger');
assert(document.activeElement === document.querySelector('#guided-card .sp-add-name'), 'no-page automated warning focuses the page-name field');
assert(document.getElementById('finding-modal-overlay').classList.contains('is-hidden'), 'no-page automated warning does not open the finding modal');
click(document.getElementById('guided-next'));
assert(pageScanStep() === 2, 'Next returns to the automated page-scan step after the no-page warning');
{
	const panel = document.querySelector('#guided-card .guided-current-page-panel');
	const addPage = panel && panel.querySelector('.guided-add-page-first');
	assert(!!panel && panel.classList.contains('is-empty') && !/Select a page above/.test(panel.textContent),
		'with no pages the empty state names adding a page as the next action', panel && panel.textContent);
	assert(!document.querySelector('#guided-card .guided-automated-page-select'), 'with no pages there is no disabled page picker to choose from');
	assert(!!addPage, 'a later part offers Add a page');
	click(addPage);
	assert(document.activeElement === document.querySelector('#guided-card .sp-add-name'), 'Add a page returns to the first part and focuses the page name');
	const here = document.querySelector('#guided-card .guided-current-page-panel');
	assert(!here.querySelector('.guided-add-page-first'), 'on the first part the empty state points to the page form above it');
	click(document.getElementById('guided-next'));
}
click(document.getElementById('guided-next'));
assert(pageScanStep() === 3, 'second Next press moves to element logging');
click(document.getElementById('guided-next'));
assert(pageScanStep() === 4, 'third Next press moves to visual checks');
{
	// A cluster's summary is named label, then count, with a separator a
	// screen reader voices, so "Contrast" and its count never run together.
	const summaries = Array.from(document.querySelectorAll('#guided-card summary.vs-cluster-title'));
	const names = summaries.map(summary => summary.textContent.replace(/\s+/g, ' ').trim());
	assert(summaries.length > 0 && names.every(name => /^[^,\d]+, \d+ \S+$/.test(name)),
		'each visual-check cluster summary reads as label, comma, count and unit: ' + names.join(' | '));
}
click(document.getElementById('guided-next'));
assert(pageScanStep() === 4, 'the global Next button does not bypass page completion');
click(document.querySelector('#guided-card .guided-page-done-another'));
assert(pageScanStep() === 1 && pageScanNotice(), 'website audits require a sample page before marking Page Scan done');

while (!document.querySelector('#guided-card .sp-add-name')) click(document.getElementById('guided-prev'));
document.querySelector('#guided-card .sp-add-name').value = 'Home';
input(document.querySelector('#guided-card .sp-add-name'));
document.querySelector('#guided-card .sp-add-url').value = 'https://example.test/';
input(document.querySelector('#guided-card .sp-add-url'));
click(document.querySelector('#guided-card .sp-add-btn'));
assert(stored().samplePages.length === 1, 'guided page scan can add a sample page');
assert((document.querySelector('#guided-card .guided-current-page-title')?.textContent || '').includes('Home'), 'guided page scan shows the current page after adding it');
const card = () => document.getElementById('guided-card');
const nextButton = () => document.getElementById('guided-next');
const prevButton = () => document.getElementById('guided-prev');
const counter = () => document.getElementById('guided-step-counter').textContent;
assert(!card().querySelector('.guided-page-scan-prev, .guided-page-scan-next'), 'the page scan has no Next or Previous of its own beside the card\'s');
assert(card().querySelectorAll('.guided-stage-caption').length === 1 && !card().querySelector('.guided-local-progress'), 'the stage is named once, with no second Page scan status line');
assert(!/set the current page, run tools/i.test(card().textContent), 'the stage intro is not repeated in a second paragraph');
const firstCount = counter();
nextButton().focus();
click(nextButton());
assert(document.activeElement === nextButton(), 'Next keeps focus while it moves through the page-scan parts');
const [firstAt, total] = numbersIn(firstCount);
assert(numbersIn(counter()).join() === [firstAt + 1, total].join(), 'the counter moves on with each part of the page scan', `${firstCount} -> ${counter()}`);
assert(!card().querySelector('.auto-noerror-cb'), 'guided automated step does not show Linear no-error checkboxes');
assert(!card().querySelector('.auto-all-pages-tested-cb'), 'guided automated step does not show Linear all-pages coverage checkbox');
assert(!card().querySelector('.automated-report-preview'), 'guided automated step does not show the automated report preview');
assert((card().querySelector('.guided-selected-tools-line')?.textContent || '').includes('axe'), 'guided automated step shows a compact selected-tools summary');
assert(!!card().querySelector('.guided-page-scan-stepbar .guided-page-scan-status'), 'guided automated step shows a compact page-scan status line');
assert(!card().querySelector('.guided-page-scan-steps'), 'guided automated step does not render the tall four-step list');
prevButton().focus();
click(prevButton());
assert(!!card().querySelector('.sp-add-name') && document.activeElement === prevButton() && counter() === firstCount, 'Previous moves back a part and keeps focus');
click(nextButton());
click(nextButton());
assert(pageScanStep() === 3 && numbersIn(counter()).join() === [firstAt + 2, total].join(), 'Next reaches element logging');
const formsPageTag = card().querySelector('.el-tag[data-element="forms"]');
formsPageTag.focus();
click(formsPageTag);
assert((stored().elementInventory.forms || []).length === 1, 'guided page scan records page-element evidence');
assert(document.activeElement === card().querySelector('.el-tag[data-element="forms"]'), 'guided page-scan element page tags keep focus after updating evidence');
click(nextButton());
assert(pageScanStep() === 4 && numbersIn(counter()).join() === [firstAt + 3, total].join(), 'Next reaches the visual checks');
click(document.querySelector('#guided-card .guided-page-done-continue'));
const completedPages = stored().preferences.guidedPageScanCompletedPages || {};
const homeId = stored().samplePages[0].id;
assert(!!completedPages[homeId], 'marking the page done records Guided page completion state');
assert(stored().projectDetails.automatedAllPagesTested === true, 'completing all sample pages auto-confirms automated coverage');
assert(stored().projectDetails.automatedToolNoErrors.axe === true, 'selected tools with no findings receive Guided-created no-error confirmation');
assert(document.querySelector('.phase-chip[data-stage-id="keyboard"]')?.getAttribute('aria-current') === 'step', 'completed Page Scan moves to the keyboard stage');

click(document.querySelector('.phase-chip[data-stage-id="page-scan"]'));
while (!document.querySelector('#guided-card .sp-add-name')) click(document.getElementById('guided-prev'));
document.querySelector('#guided-card .sp-add-name').value = 'Contact';
input(document.querySelector('#guided-card .sp-add-name'));
document.querySelector('#guided-card .sp-add-url').value = 'https://example.test/contact';
input(document.querySelector('#guided-card .sp-add-url'));
click(document.querySelector('#guided-card .sp-add-btn'));
assert(stored().samplePages.length === 2, 'a second sample page can be added after a completed pass');
assert(!stored().projectDetails.automatedAllPagesTested, 'adding a new sample page clears Guided-created all-pages coverage');
assert(!stored().projectDetails.automatedToolNoErrors.axe, 'adding a new sample page clears Guided-created no-error confirmation');

console.log(failures ? `\nFAILED (${failures})` : '\nAll guided page-scan workflow checks passed');
process.exit(failures ? 1 : 0);
