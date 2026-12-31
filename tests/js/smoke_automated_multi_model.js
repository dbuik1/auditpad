// Focused smoke test for the automated finding multi-page/multi-criterion model.
// Proves: automated findings require WCAG criteria, can store multiple criteria
// and pages while preserving legacy fields, keep all-current-page selections as
// individual page ids, derive Site-wide for report display, and auto-log element
// inventory from every mapped criterion.
//
// Run: node tests/js/smoke_automated_multi_model.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { orderedIn } = require('./helpers/ordering.js');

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
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-method.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-exports.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-document.js'), 'utf8') + '\n' +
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
let now = 1700000000000;
window.Date.now = () => now++;

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		'project-title': 'Automated model smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [
		{ id: 'home', name: 'Home', url: 'https://example.test' },
		{ id: 'form', name: 'Request form', url: 'https://example.test/request' },
		{ id: 'help', name: 'Help', url: 'https://example.test/help' },
	],
	checklist: {
		'q-p5-pdf-accessible': {
			answer: 'no',
			pages: ['home'],
			observed: 'The linked PDF uses untagged heading structure.',
			recommendationCoverage: 'Handled by the document remediation process.',
		},
	},
	findings: [],
	elementInventory: {},
	followUpItems: [{ text: 'Review automated findings', pages: ['site-wide'] }],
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
const input = el => el.dispatchEvent(new window.Event('input', { bubbles: true }));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));

function precedes(a, b) {
	return !!(a.compareDocumentPosition(b) & window.Node.DOCUMENT_POSITION_FOLLOWING);
}

function setFindingPages(ids) {
	const select = document.getElementById('finding-page');
	Array.from(select.options).forEach(option => {
		option.selected = ids.includes(option.value);
	});
	change(select);
}

function selectedFindingPages() {
	return Array.from(document.getElementById('finding-page').selectedOptions || [])
		.map(option => option.value)
		.filter(Boolean);
}

function attachScreenshot() {
	const preview = document.getElementById('image-preview');
	preview.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
	preview.classList.remove('is-hidden');
}

// The fixed words of a message template that come before its first value.
const leadOf = template => template('\u0000').split('\u0000')[0];

console.log('Automated multi-page and multi-criterion model');

click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
assert(document.getElementById('finding-page').multiple, 'automated finding page selector supports multiple pages');
assert(document.getElementById('finding-form-title')?.textContent === window.WorkbenchCopy.pageScan.logFinding, 'automated finding modal has a specific title');
assert(
	precedes(document.getElementById('finding-page-options'), document.getElementById('finding-tool')) &&
	precedes(document.getElementById('finding-tool'), document.getElementById('finding-description')) &&
	precedes(document.getElementById('finding-description'), document.getElementById('finding-wcag-filter')) &&
	precedes(document.getElementById('finding-wcag-list'), document.getElementById('image-paste-box')),
	'automated finding modal follows page, tool, description, criteria, screenshot order'
);
assert(!!document.getElementById('finding-wcag-filter'), 'automated finding modal includes a WCAG filter field');
assert(!!document.getElementById('finding-wcag-label')?.querySelector('.req'), 'automated finding WCAG criterion assignment is labelled as required');
assert(!/not applicable/i.test(document.getElementById('finding-tool').textContent), 'automated tool picker does not include Not applicable');
assert(!/Automated findings require a page, tool, WCAG criterion and screenshot/i.test(document.getElementById('finding-form').textContent), 'automated finding modal does not repeat the required-field summary');
assert(document.getElementById('image-paste-box').getAttribute('contenteditable') !== 'true', 'screenshot paste target is focusable without being editable text');
assert(!!document.getElementById('finding-description')?.getAttribute('placeholder') && !document.getElementById('finding-description-hint'), 'the worked example sits inside the description field, with no hint line above it');
assert((document.getElementById('finding-description').getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).every(id => document.getElementById(id)), 'the description field is described only by text that is on the page');
assert(!!document.getElementById('finding-skip-wcag'), 'automated finding modal provides a way to skip past the WCAG checkbox list');
click(document.getElementById('finding-skip-wcag'));
assert(document.activeElement === document.getElementById('image-paste-box'), 'skip criteria action moves focus to the screenshot field');
assert(!document.querySelector('#finding-wcag-list > .picker-option') && !!document.querySelector('#finding-wcag-list .finding-list-fold:not([open])'), 'with nothing typed and nothing chosen, the criteria list is folded behind one disclosure');
document.querySelector('#finding-wcag-list .finding-list-fold').open = true;
assert(!!document.querySelector('#finding-wcag-list .finding-list-fold[open] .finding-wcag-cb'), 'automated finding modal renders WCAG criteria as checkbox options');
document.getElementById('finding-wcag-filter').value = 'contrast';
input(document.getElementById('finding-wcag-filter'));
const filteredWcagText = document.getElementById('finding-wcag-list').textContent || '';
assert(/Contrast/i.test(filteredWcagText) && !/Non-text Content/i.test(filteredWcagText), 'WCAG criterion list filters by typed text');
assert(/1\.4\.3\s+\u2013\s+Contrast/i.test(filteredWcagText), 'WCAG criterion labels use an en dash between number and name');
document.getElementById('finding-wcag-filter').value = '';
input(document.getElementById('finding-wcag-filter'));
assert(!/selecting every sample page will become site-wide/i.test(document.getElementById('finding-form').textContent), 'automated page selector no longer shows all-pages conversion advice');
assert(!!document.querySelector('#finding-page-options .finding-page-cb[value="home"]'), 'automated finding modal renders affected pages as checkboxes');
assert(/https:\/\/example\.test/i.test(document.querySelector('#finding-page-options')?.textContent || '') && !!document.querySelector('#finding-page-options .finding-page-open[href="https://example.test"]'), 'affected page options show and link to the saved URL');
const homePageCb = document.querySelector('#finding-page-options .finding-page-cb[value="home"]');
assert(document.getElementById('finding-site-wide').type === 'checkbox' && !document.getElementById('finding-page-options').contains(document.getElementById('finding-site-wide')), 'Site-wide is a separate scope control');
assert(document.getElementById('finding-form').noValidate, 'automated finding modal uses custom validation instead of native browser pop-ups');
document.getElementById('finding-description').value = 'A custom control did not expose its selected state.';
input(document.getElementById('finding-description'));
document.getElementById('finding-wcag').value = '4.1.2 Name, Role, Value';
input(document.getElementById('finding-wcag'));
attachScreenshot();
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!!document.getElementById('finding-page-error') && [...document.querySelectorAll('#finding-page-options input')].every(box => box.getAttribute('aria-invalid') === 'true' && box.getAttribute('aria-describedby') === 'finding-page-error'), 'website automated findings show a custom missing-page error');
assert(stored().findings.length === 0, 'automated finding without required page scope is not saved');
document.getElementById('finding-wcag').value = '';
input(document.getElementById('finding-wcag'));
homePageCb.checked = true;
homePageCb.focus();
change(homePageCb);
assert(homePageCb.checked, 'page checkbox selection is visible');
assert(document.activeElement === homePageCb, 'page checkbox keeps focus after selection');
const formPageCb = document.querySelector('#finding-page-options .finding-page-cb[value="form"]');
const helpPageCb = document.querySelector('#finding-page-options .finding-page-cb[value="help"]');
formPageCb.checked = true;
change(formPageCb);
helpPageCb.checked = true;
change(helpPageCb);
assert(JSON.stringify(selectedFindingPages()) === JSON.stringify(['home', 'form', 'help']), 'selecting every sample page keeps the individual page ids internally');
setFindingPages(['home']);
document.getElementById('finding-tool').value = 'axe';
change(document.getElementById('finding-tool'));
attachScreenshot();
document.getElementById('finding-description').value = 'The same automated finding appears on every sample page.';
input(document.getElementById('finding-description'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!!document.getElementById('finding-wcag-error') && document.getElementById('finding-wcag-list')?.getAttribute('aria-invalid') === 'true', 'automated findings require at least one WCAG criterion');
assert(stored().findings.length === 0, 'automated finding without WCAG is not saved');

document.getElementById('finding-wcag').value = '1.1.1 Non-text Content\n3.3.2 Labels or Instructions';
input(document.getElementById('finding-wcag'));
const firstWcagCb = document.querySelector('.finding-wcag-cb[value="1.1.1 Non-text Content"]');
assert(firstWcagCb?.checked, 'typed WCAG criteria sync to the checkbox list');
firstWcagCb.focus();
firstWcagCb.checked = false;
change(firstWcagCb);
assert(document.activeElement === firstWcagCb, 'WCAG criterion checkbox keeps focus after selection changes');
firstWcagCb.checked = true;
change(firstWcagCb);
setFindingPages(['home', 'form', 'help']);
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

const finding = stored().findings[0];
assert(!!finding, 'automated finding with pages, criteria and screenshot is saved');
assert(JSON.stringify(finding.pages) === JSON.stringify(['home', 'form', 'help']), 'selecting all sample pages preserves the automated finding page ids');
assert(finding.page === 'home', 'legacy page field preserves the first selected page');
assert(finding.wcag === '1.1.1' && finding.wcagText === '1.1.1 Non-text Content', 'legacy WCAG fields preserve the first mapped criterion');
assert(Array.isArray(finding.wcagCriteria) && finding.wcagCriteria.length === 2, 'automated finding stores multiple WCAG criteria');
assert(JSON.stringify(stored().elementInventory.images || []) === JSON.stringify(['home', 'form', 'help']), 'first mapped criterion auto-logs image evidence to each selected page');
assert(JSON.stringify(stored().elementInventory.forms || []) === JSON.stringify(['home', 'form', 'help']), 'second mapped criterion auto-logs form evidence to each selected page');
const cardText = document.querySelector('#finding-list-p1-automated')?.textContent || '';
assert(/1\.1\.1 Non-text Content/i.test(cardText) && /3\.3\.2 Labels or Instructions/i.test(cardText), 'finding card lists all mapped criteria');
assert(finding.siteWide === false && ['Home', 'Request form'].every(name => cardText.includes(name)), 'the finding shows its selected pages even when they cover the sample');

click(document.querySelector('#finding-list-p1-automated .edit-finding-btn'));
assert(/1\.1\.1 Non-text Content[\s\S]*3\.3\.2 Labels or Instructions/i.test(document.getElementById('finding-wcag').value), 'editing reloads all mapped criteria');
assert(JSON.stringify(selectedFindingPages()) === JSON.stringify(['home', 'form', 'help']), 'editing reloads the selected page ids');

document.getElementById('finding-site-wide').click();
assert(document.getElementById('finding-individual-pages').hidden, 'site-wide hides individual page controls');
document.getElementById('finding-site-wide').click();
assert(!document.getElementById('finding-individual-pages').hidden && JSON.stringify(selectedFindingPages()) === JSON.stringify(['home', 'form', 'help']), 'clearing site-wide restores the individual selection');
document.getElementById('finding-site-wide').click();
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
setFindingPages(['home']);
document.getElementById('finding-tool').value = 'axe';
change(document.getElementById('finding-tool'));
document.getElementById('finding-wcag').value = '2.2.2 Pause, Stop, Hide';
input(document.getElementById('finding-wcag'));
attachScreenshot();
document.getElementById('finding-description').value = 'Original duplicate candidate';
input(document.getElementById('finding-description'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings.length === 2, 'second automated finding is saved as a separate candidate');

click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
setFindingPages(['form', 'help']);
document.getElementById('finding-tool').value = 'axe';
change(document.getElementById('finding-tool'));
document.getElementById('finding-wcag').value = '2.2.2 Pause, Stop, Hide';
input(document.getElementById('finding-wcag'));
document.getElementById('finding-description').value = 'A differently worded possible duplicate';
input(document.getElementById('finding-description'));

const duplicateText = document.getElementById('finding-duplicate-slot')?.textContent || '';
assert(/Original duplicate candidate/i.test(duplicateText), 'duplicate suggestion shows the existing finding description');
const duplicateButton = document.querySelector('.duplicate-add-pages-btn:not([disabled])');
assert(!!duplicateButton, 'duplicate suggestion offers to add the selected page scope');
click(duplicateButton);
const addPages = document.querySelector('.app-confirm-overlay [data-act="confirm"]');
assert(!!addPages, 'adding pages asks before dropping the new description');
addPages?.click();

setImmediate(function checkMergedPages() {
const afterDuplicateMerge = stored();
const merged = afterDuplicateMerge.findings.find(f => f.description === 'Original duplicate candidate');
assert(afterDuplicateMerge.findings.length === 2, 'adding selected pages to a duplicate does not create another finding');
assert(merged && JSON.stringify(merged.pages) === JSON.stringify(['home', 'form', 'help']), 'duplicate page merge preserves all selected page ids');
assert(merged && merged.page === 'home', 'duplicate page merge preserves the first selected legacy page field');
assert(merged && merged.description === 'Original duplicate candidate', 'duplicate page merge keeps the existing description unchanged');
assert(JSON.stringify(afterDuplicateMerge.elementInventory.carousels || []) === JSON.stringify(['home', 'form', 'help']), 'duplicate page merge auto-logs elements for the expanded scope pages');
click(document.querySelector(`.finding-item[data-finding-id="${merged.id}"] .edit-finding-btn`));
document.getElementById('finding-site-wide').click();
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
setFindingPages(['home', 'form']);
document.getElementById('finding-tool').value = 'axe';
change(document.getElementById('finding-tool'));
document.getElementById('finding-wcag').value = '1.4.3 Contrast (Minimum)';
input(document.getElementById('finding-wcag'));
attachScreenshot();
document.getElementById('finding-description').value = 'Colour contrast fails on two sample pages.';
input(document.getElementById('finding-description'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
const multiPageFinding = stored().findings.find(f => f.description === 'Colour contrast fails on two sample pages.');
assert(multiPageFinding && JSON.stringify(multiPageFinding.pages) === JSON.stringify(['home', 'form']), 'multi-page findings that do not cover every sample page remain page-scoped');
// Named pages are links, and each link says in hidden words that it opens a new tab.
const withoutLinkHint = node => (node?.textContent || '').replace(/ \(opens in a new tab\)/g, '');
const automatedPreviewText = withoutLinkHint(document.querySelector('.automated-report-preview-slot'));
assert(!!document.querySelector('.automated-report-preview-slot .automated-report-preview'), 'automated findings show a report-structure preview');
assert(/Automated testing with axe DevTools (\([^)]+\) )?reported/i.test(automatedPreviewText), 'automated preview is tool-led');
assert(/Site-wide/i.test(automatedPreviewText), 'automated preview shows explicit site-wide scope');
assert(/Home and Request form/i.test(automatedPreviewText), 'automated preview formats multi-page affected scope with report-style conjunctions');
assert(!/Affected pages?:/i.test(automatedPreviewText) && !/Scope: Site-wide/i.test(automatedPreviewText), 'automated preview uses page bullets rather than affected-page sub-bullets');
assert(orderedIn(automatedPreviewText, 'Home and Request form', 'Colour contrast fails on two sample pages.', '1.4.3 Contrast (Minimum)'), 'automated preview orders page, description, then WCAG criterion');
assert(/1\.1\.1 Non-text Content/i.test(automatedPreviewText) && /3\.3\.2 Labels or Instructions/i.test(automatedPreviewText), 'automated preview formats WCAG criteria like the generated report labels');
assert(orderedIn(automatedPreviewText, '1.1.1 Non-text Content', '3.3.2 Labels or Instructions'), 'automated preview lists multiple criteria under the finding');
const automatedPreviewCriterionLinks = Array.from(document.querySelectorAll('.automated-report-preview-slot a[href*="w3.org/TR/WCAG22"]'));
assert(automatedPreviewCriterionLinks.some(a => /1\.4\.3 Contrast \(Minimum\)/i.test(a.textContent) && /#contrast-minimum$/.test(a.getAttribute('href'))), 'automated preview links WCAG criteria to the generated-report WCAG anchors');
assert(orderedIn(automatedPreviewText, '1.4.3 Contrast (Minimum)', 'The same automated finding appears on every sample page. – Site-wide – axe DevTools'), 'automated preview places screenshots after the automated finding list');
const automatedPreviewFigures = Array.from(document.querySelectorAll('.automated-report-preview-slot .report-preview-screenshot'));
assert(automatedPreviewFigures.length === 3, 'automated preview renders one screenshot preview for each finding with an image');
assert(/The same automated finding appears on every sample page\. – Site-wide – axe DevTools – 1\.1\.1 Non-text Content; 3\.3\.2 Labels or Instructions/i.test(withoutLinkHint(automatedPreviewFigures[0])),'first automated screenshot caption follows the first ordered finding');
assert(/Original duplicate candidate – Site-wide – axe DevTools – 2\.2\.2 Pause, Stop, Hide/i.test(withoutLinkHint(automatedPreviewFigures[1])),'second automated screenshot caption follows the duplicate finding order');
assert(/Colour contrast fails on two sample pages\. – Home, Request form – axe DevTools – 1\.4\.3 Contrast \(Minimum\)/i.test(withoutLinkHint(automatedPreviewFigures[2])),'multi-page automated screenshot caption keeps generator-style comma-separated page captions');
assert(automatedPreviewFigures.every(fig => fig.querySelector('img')?.getAttribute('src')?.startsWith('data:image/png')), 'automated preview renders attached screenshot images');
assert(!afterDuplicateMerge.checklist['q-p2-moving-content']?.answer, 'automated criterion suggestions do not mark related checklist answers');

click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
setFindingPages(['home']);
document.getElementById('finding-tool').value = 'axe';
change(document.getElementById('finding-tool'));
document.getElementById('finding-wcag').value = '1.3.1 Info and Relationships';
input(document.getElementById('finding-wcag'));
attachScreenshot();
document.getElementById('finding-description').value = 'Document structure error reported by the automated tool.';
input(document.getElementById('finding-description'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

// The list to cover lives in the summary editor.
click(document.querySelector('#linear-mode-container .summary-editor-open-btn'));
const automatedSummaryHelper = document.querySelector('.summary-editor-modal .summary-helper');
assert(automatedSummaryHelper && /Automated finding/i.test(automatedSummaryHelper.textContent), 'summary helper lists automated findings not reflected in a failed criterion');
// Only the issue on show carries its report wording, so which issues the queue
// holds is read from the row keys rather than from the text of every row.
const summaryQueueKeys = () => Array.from(automatedSummaryHelper.querySelectorAll('.summary-helper-row')).map(row => row.dataset.summaryKey);
const duplicateFinding = afterDuplicateMerge.findings.find(f => f.description === 'Original duplicate candidate');
assert(!!duplicateFinding && summaryQueueKeys().includes(`automated:${duplicateFinding.id}`),
	'summary helper lists the automated finding as an issue of its own');
// The document check gives context for 1.3.1. Its answer cannot
// account for a finding on that criterion.
assert(/linked PDF uses untagged heading structure/i.test(automatedSummaryHelper.textContent), 'the failing document check is a manual summary row in its report area');
const structureFinding = stored().findings.find(f => f.description === 'Document structure error reported by the automated tool.');
assert(!!structureFinding && summaryQueueKeys().includes(`automated:${structureFinding.id}`),
	'a related manual failure leaves the finding in the summary queue');
assert(!!duplicateFinding, 'duplicate finding remains available for summary coverage');
const duplicateSummaryKey = duplicateFinding ? `automated:${duplicateFinding.id}` : '';
const automatedSummaryCheck = duplicateSummaryKey ? automatedSummaryHelper.querySelector(`.summary-coverage-check[data-summary-key="${duplicateSummaryKey}"]`) : null;
assert(!!automatedSummaryCheck, 'summary helper provides coverage controls for automated findings');
if (automatedSummaryCheck) {
	automatedSummaryCheck.checked = true;
	change(automatedSummaryCheck);
}
assert(stored().summaryCoverage?.[duplicateSummaryKey] === true, 'automated summary coverage state is persisted');
click(document.querySelector('.summary-editor-modal [data-act="close"]'));

click(document.querySelector('.add-details-btn[data-question-id="q-p2-moving-content"]'));
const criterionSuggestionText = document.querySelector('#details-for-q-p2-moving-content .automated-criterion-suggestion-slot')?.textContent || '';
assert(!!document.querySelector('#details-for-q-p2-moving-content .automated-criterion-suggestion-slot .automated-criterion-suggestions'), 'related criterion editor shows automated evidence suggestions');
assert(/Original duplicate candidate/i.test(criterionSuggestionText), 'criterion suggestion includes the automated finding description');

click(document.getElementById('export-json-btn'));
const reviewText = document.querySelector('.final-review-overlay .modal')?.textContent || '';
assert(reviewText.includes(window.WorkbenchCopy.finalReview.groups['automated-criteria']), 'final review groups automated criterion update suggestions');
assert(reviewText.includes(leadOf(window.WorkbenchCopy.finalReview.reviewRelatedCriteria)), 'final review suggests related criterion updates without applying them');
assert(/Document structure error reported by the automated/i.test(reviewText), 'final review still asks about a finding with only a related check');

console.log(failures ? `\nFAILED (${failures})` : '\nAll automated multi-model checks passed');
process.exit(failures ? 1 : 0);
});
