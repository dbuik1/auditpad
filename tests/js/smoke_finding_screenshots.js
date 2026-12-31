// Focused smoke test for finding screenshot behaviour.
// Proves: missing screenshots do not render dummy placeholders, automated
// findings require screenshots unless recorded as not needed, and a real
// data image is persisted.
//
// Run: node tests/js/smoke_finding_screenshots.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { INVENTED_KIT_ID, supplyInventedReportKit } = require('./helpers/invented-report-kit.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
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

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		'project-title': 'Finding screenshot smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
		automatedToolNoErrors: { axe: true },
	},
	samplePages: [
		{ id: 'home', name: 'Home', url: 'https://example.test' },
		{ id: 'contact', name: 'Contact', url: 'https://example.test/contact' },
	],
	checklist: {},
	findings: [{
		id: 1,
		section: 'p1-automated',
		wcag: '1.1.1',
		wcagText: '1.1.1 Non-text Content',
		description: 'Legacy automated finding without an image.',
		image: '',
		page: 'home',
		tool: 'axe',
	}],
	elementLog: [],
	followUpItems: [{ text: 'Check automated evidence', pages: ['home'] }],
}));

// A second report format, whose contract prints no severity, is supplied so
// the severity preview can be seen to follow the chosen format.
supplyInventedReportKit(window);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);
window.eval(workbenchCopy);


window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const input = el => el.dispatchEvent(new window.Event('input', { bubbles: true }));
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
// The tool control is a <select> while there is a choice, and the one listed
// tool as text with a switch to another tool otherwise.
const toolControl = () => document.getElementById('finding-tool');
const toolValue = () => (toolControl().tagName === 'OUTPUT' ? toolControl().dataset.value : toolControl().value);
const chooseTool = value => {
	const control = toolControl();
	if (control.tagName === 'SELECT') {
		control.value = value;
		change(control);
	} else if ((value === 'Other') !== control.hidden) {
		click(document.getElementById('finding-tool-swap'));
	}
};

console.log('Finding screenshots');
const pngA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pngB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lQn2WQAAAABJRU5ErkJggg==';

assert(!document.querySelector('#finding-list-p1-automated .finding-item img'), 'legacy findings without screenshots render without a dummy image');
assert(document.querySelector('#finding-list-p1-automated .finding-item.no-image'), 'automated findings without screenshots use the full-width no-image layout');
assert(!!document.querySelector('#finding-list-p1-automated .finding-review-badge.is-warning'), 'automated finding list flags missing screenshots');
// The words of the review message that come before the finding's name.
const screenshotMissingLead = win => win.WorkbenchCopy.finalReview.findingScreenshotMissing('\u0000').split('\u0000')[0];

// An automated finding needs a screenshot until the auditor records "No
// screenshot needed"; from then on the final review stops asking and the
// edit dialog saves it without one.
{
	click(document.getElementById('export-json-btn'));
	let review = document.querySelector('.final-review-overlay');
	assert(!!review && (review.textContent || '').includes(screenshotMissingLead(window)),
		'the final review asks for a screenshot on an automated finding without one');
	click(review.querySelector('[data-act="back"]'));
	const stateSelect = document.querySelector('.finding-item[data-finding-id="1"] .finding-screenshot-state-select');
	assert(!!stateSelect, 'an automated finding without a screenshot offers the screenshot status control');
	stateSelect.value = 'not-required';
	change(stateSelect);
	assert(stored().findings[0].screenshotState === 'not-required', 'the no-screenshot-needed choice is recorded on the finding');
	click(document.getElementById('export-json-btn'));
	review = document.querySelector('.final-review-overlay');
	assert(!review || !(review.textContent || '').includes(screenshotMissingLead(window)),
		'the final review does not ask for a screenshot on an automated finding recorded as not needed');
	if (review) click(review.querySelector('[data-act="back"]'));
	click(document.querySelector('.finding-item[data-finding-id="1"] .edit-finding-btn'));
	assert(!document.querySelector('#finding-image-label .req'), 'the edit dialog does not mark the screenshot as required on a finding recorded as not needed');
	assert(!!document.getElementById('image-paste-box'), 'the edit dialog still offers a screenshot on a finding recorded as not needed');
	document.getElementById('finding-description').value = 'Legacy automated finding, edited without an image.';
	input(document.getElementById('finding-description'));
	document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	assert(!document.getElementById('finding-image-error'), 'saving a finding recorded as not needed shows no screenshot error');
	assert(/edited without an image/.test(stored().findings[0].description), 'a finding recorded as not needed saves without a screenshot');
	assert(stored().findings[0].screenshotState === 'not-required', 'editing keeps the no-screenshot-needed choice');
}

click(document.getElementById('add-evidence-btn'));
assert(!!document.querySelector('#finding-description-label .req'), 'manual findings mark the description as required');
click(document.getElementById('cancel-finding-btn'));

const addBtn = document.querySelector('#finding-list-p1-automated + .add-finding-btn');
click(addBtn);
assert(!!document.querySelector('#finding-description-label .req'), 'automated findings mark the error description as required');
assert(document.querySelector('.finding-form-layout > .finding-form-column:first-child > .finding-description-group #finding-description')
	&& document.querySelectorAll('.finding-form-layout > .finding-form-column').length === 2,
'automated finding description sits in the first of the two side-by-side field columns');
assert(document.getElementById('finding-description').getAttribute('aria-required') === 'true', 'error description is programmatically marked as required');
assert(document.getElementById('finding-wcag-filter').getAttribute('aria-required') === 'true', 'automated WCAG selector is programmatically marked as required');
assert(!!document.querySelector('#finding-image-label .req')
	&& !document.getElementById('image-paste-box').hasAttribute('aria-required'), 'the automated screenshot requirement is announced through the label that names the paste box, not through aria-required on a group');
document.getElementById('finding-page').value = 'home';
change(document.getElementById('finding-page'));
chooseTool('axe');
document.getElementById('finding-wcag').value = '1.1.1 Non-text Content';
input(document.getElementById('finding-wcag'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!!(document.getElementById('finding-description-error')?.textContent || '').trim(), 'automated finding without a description shows a custom inline error');
assert(document.activeElement === document.getElementById('finding-description'), 'missing description error moves focus to the error description field');
document.getElementById('finding-description').value = 'A decorative logo has repeated alternative text.';
input(document.getElementById('finding-description'));
assert(!document.getElementById('finding-description-error'), 'typing in the description clears the custom validation error');
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!!(document.getElementById('finding-image-error')?.textContent || '').trim(), 'automated finding without a screenshot shows a required screenshot error');
assert(stored().findings.length === 1, 'automated finding without a screenshot is not saved');

const img = document.getElementById('image-preview');
img.src = pngA;
img.classList.remove('is-hidden');
document.getElementById('finding-image-list').innerHTML = `<img src="${pngA}" alt=""><img src="${pngB}" alt="">`;
assert(document.querySelectorAll('#finding-image-list img').length === 2, 'automated finding can preview multiple screenshots');
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings.length === 2, 'automated finding with a screenshot is saved');
assert(stored().findings[1].images[0].startsWith('data:image/png'), 'saved automated finding keeps the real screenshot data');
assert(!('image' in stored().findings[1]), 'a saved finding stores its screenshots in the images array only');
assert(stored().findings[1].images.length === 2, 'saved automated finding keeps multiple screenshot data');
assert(!stored().projectDetails.automatedToolNoErrors.axe, 'logging an automated finding clears that tool no-error confirmation');
assert(stored().elementInventory.images.includes('home'), 'a 1.1.1 automated finding auto-logs images on the finding page');
const editableFindingId = stored().findings[1].id;
assert(!!document.querySelector(`#finding-list-p1-automated .finding-item[data-finding-id="${editableFindingId}"] .finding-review-badge.is-ok`), 'automated finding list confirms attached screenshots');
click(document.querySelector(`.finding-item[data-finding-id="${editableFindingId}"] .edit-finding-btn`));
assert(document.getElementById('finding-page').value === 'home', 'editing loads the saved finding page');
assert(toolValue() === 'axe', 'editing loads the saved finding tool');
assert(!document.getElementById('remove-finding-img').classList.contains('is-hidden'), 'editing a finding with a screenshot offers removal');
click(document.getElementById('remove-finding-img'));
assert(document.getElementById('image-preview').classList.contains('is-hidden'), 'screenshot removal clears the modal preview');
const editImg = document.getElementById('image-preview');
editImg.src = pngA;
editImg.classList.remove('is-hidden');
document.getElementById('finding-wcag').value = '1.4.3 Contrast (Minimum)';
input(document.getElementById('finding-wcag'));
chooseTool('Other');
document.getElementById('finding-tool-other').value = 'ARC Toolkit';
input(document.getElementById('finding-tool-other'));
document.getElementById('finding-description').value = 'Edited finding with a clearer WCAG mapping.';
input(document.getElementById('finding-description'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings.length === 2, 'editing updates the existing finding rather than adding another');
assert(stored().findings[1].tool === 'ARC Toolkit', 'editing can update an automated finding tool name');
assert(stored().findings[1].wcag === '1.4.3', 'editing can update the mapped WCAG criterion');
assert(/Edited finding/i.test(stored().findings[1].description), 'editing can update the finding description');

// Page state (a page-state scan): an optional qualifier for errors
// found with a dialog or menu open. Saving trims; clearing removes the field.
click(document.querySelector(`.finding-item[data-finding-id="${editableFindingId}"] .edit-finding-btn`));
assert(!!document.getElementById('finding-state'), 'the finding modal offers an optional Page state field');
assert(document.getElementById('finding-state').value === '', 'a finding without a state opens with an empty Page state field');
document.getElementById('finding-state').value = '  Cookie settings dialog open  ';
input(document.getElementById('finding-state'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings[1].stateLabel === 'Cookie settings dialog open', 'saving stores the trimmed page state on the finding');
assert(/Home – Cookie settings dialog open/.test(document.querySelector('#finding-list-p1-automated')?.textContent || ''), 'the finding card shows the page scope qualified by the state');
assert(/Home(?: \(opens in a new tab\))? – Cookie settings dialog open/.test(document.querySelector('.automated-report-preview')?.textContent || ''), 'the automated report preview scope bullet is qualified by the state');
click(document.querySelector(`.finding-item[data-finding-id="${editableFindingId}"] .edit-finding-btn`));
assert(document.getElementById('finding-state').value === 'Cookie settings dialog open', 'editing prefills the saved page state');
document.getElementById('finding-state').value = '   ';
input(document.getElementById('finding-state'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!('stateLabel' in stored().findings[1]), 'clearing the page state removes the field from the stored finding');

// Severity: an optional, auditor-set four-level scale. Nothing derives it,
// an unset severity stores no field and renders nowhere, and only the four
// declared terms are offered.
const severityContract = require(path.join(ROOT, 'app', 'report-content-contract.js')).contract.severity;
click(document.querySelector(`.finding-item[data-finding-id="${editableFindingId}"] .edit-finding-btn`));
const severitySelect = document.getElementById('finding-severity');
assert(!!severitySelect, 'the finding editor offers a severity control');
assert(!!document.querySelector('label[for="finding-severity"]'), 'the severity control carries its own label');
const seriousSeverityText = severityContract.prose.findingSeverity.replace('{severity}', severityContract.levels.find(l => l.id === 'serious').label);
assert(severitySelect.options[0]?.value === ''
	&& Array.from(severitySelect.options).slice(1).map(o => o.textContent).join('>') === severityContract.levels.map(l => l.label).join('>'),
	'the severity control offers Not set and the four declared terms in order');
assert(severitySelect.value === '', 'a finding without a severity opens with the severity unset');
assert(!/Severity/.test(document.querySelector('#finding-list-p1-automated')?.textContent || ''),
	'a finding without a severity shows no severity on its card');
assert(!/Severity/.test(document.querySelector('.automated-report-preview')?.textContent || ''),
	'a finding without a severity shows no severity in the report preview');
severitySelect.value = 'serious';
change(severitySelect);
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings[1].severity === 'serious', 'saving stores the chosen severity on the finding');
assert((document.querySelector('#finding-list-p1-automated')?.textContent || '').includes(seriousSeverityText),
	'the finding card names the recorded severity in words');
assert((document.querySelector('.automated-report-preview')?.textContent || '').includes(seriousSeverityText),
	'the report preview carries the recorded severity');
// Severity prints in the twelve-area report only. Choosing another format
// drops it from the preview and keeps the recorded value on the card.
const reportKitSelect = document.getElementById('report-kit');
reportKitSelect.value = INVENTED_KIT_ID;
change(reportKitSelect);
assert(reportKitSelect.value === INVENTED_KIT_ID, 'the supplied format can be chosen');
assert(!/Severity/.test(document.querySelector('.automated-report-preview')?.textContent || ''),
	'a format the severity contract does not name previews no severity');
assert((document.querySelector('#finding-list-p1-automated')?.textContent || '').includes(seriousSeverityText),
	'the recorded severity stays on the finding card under that format');
assert(stored().findings[1].severity === 'serious', 'choosing that format changes no stored severity');
reportKitSelect.value = 'twelve-area';
change(reportKitSelect);
assert((document.querySelector('.automated-report-preview')?.textContent || '').includes(seriousSeverityText),
	'the twelve-area format previews the severity again');

click(document.querySelector(`.finding-item[data-finding-id="${editableFindingId}"] .edit-finding-btn`));
assert(document.getElementById('finding-severity').value === 'serious', 'editing prefills the saved severity');
document.getElementById('finding-severity').value = '';
change(document.getElementById('finding-severity'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!('severity' in stored().findings[1]), 'clearing the severity removes the field from the stored finding');
assert(!/Severity/.test(document.querySelector('#finding-list-p1-automated')?.textContent || ''),
	'clearing the severity removes it from the finding card');

click(addBtn);
document.getElementById('finding-page').value = 'home';
change(document.getElementById('finding-page'));
chooseTool('Other');
document.getElementById('finding-wcag').value = '1.4.3 Contrast (Minimum)';
input(document.getElementById('finding-wcag'));
document.getElementById('finding-description').value = 'A contrast issue was reported by a different checker.';
input(document.getElementById('finding-description'));
const img2 = document.getElementById('image-preview');
img2.src = pngA;
img2.classList.remove('is-hidden');
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(!!(document.getElementById('finding-tool-error')?.textContent || '').trim(), 'Other finding tool requires a specific tool name');
assert(stored().findings.length === 2, 'Other finding tool without a name is not saved');
document.getElementById('finding-tool-other').value = 'Lighthouse';
input(document.getElementById('finding-tool-other'));
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings.length === 3, 'Other finding tool with a name is saved');
assert(stored().findings[2].tool === 'Lighthouse', 'Other finding tool is stored as the named tool');

click(document.getElementById('tab-guided'));
click(document.querySelector('.phase-chip[data-stage-id="page-scan"]'));
assert(!!document.querySelector('#guided-card .sample-pages-manager'), 'guided page scan shows the sample page logger');
assert(!!document.querySelector('#guided-card .guided-page-scan-layout.is-single-step'), 'guided page scan presents the page workflow one step at a time');
const pageScanStepIndex = () => document.querySelector('#guided-card .guided-page-scan-step-index')?.textContent || '';
assert(/\b1\D+4\b/.test(pageScanStepIndex()), 'guided page scan uses compact step status instead of the tall step list');
document.querySelector('#guided-card .sp-add-name').value = 'Guided error page';
input(document.querySelector('#guided-card .sp-add-name'));
document.querySelector('#guided-card .sp-add-url').value = 'https://example.test/guided-error';
input(document.querySelector('#guided-card .sp-add-url'));
click(document.querySelector('#guided-card .sp-add-btn'));
const guidedPageId = stored().samplePages.find(p => p.name === 'Guided error page')?.id;
assert(!!guidedPageId, 'guided automated page logger can add a page before logging an error');
assert(document.querySelector('#guided-automated-page')?.value === guidedPageId, 'new guided automated page becomes the current test page');
click(document.getElementById('guided-next'));
assert(/\b2\D+4\b/.test(pageScanStepIndex()), 'guided page scan shows the automated logging step on its own');
click(document.getElementById('g-add-finding-btn'));
assert(document.getElementById('finding-form')?.classList.contains('is-guided-automated-wizard'), 'guided automated findings open as a one-step-at-a-time wizard');
assert(/^\D*1\D+4\D*$/.test(document.getElementById('finding-wizard-progress')?.textContent || ''), 'guided automated wizard starts on the affected page step');
assert(document.querySelector('.finding-wcag-group')?.classList.contains('is-hidden'), 'later automated wizard steps are hidden until reached');
click(document.getElementById('finding-step-next'));
assert(/^\D*2\D+4\D*$/.test(document.getElementById('finding-wizard-progress')?.textContent || ''), 'guided automated wizard advances to the tool and error step');
assert(!!Array.from(document.getElementById('finding-page').options).find(o => o.value === guidedPageId), 'new guided page is available in the automated finding page picker');
assert(document.getElementById('finding-page').value === guidedPageId, 'guided automated finding opens with the current page selected');
document.getElementById('finding-page').value = guidedPageId;
change(document.getElementById('finding-page'));
chooseTool('axe');
document.getElementById('finding-wcag').value = '3.3.2 Labels or Instructions';
input(document.getElementById('finding-wcag'));
document.getElementById('finding-description').value = 'Guided automated finding should appear immediately.';
input(document.getElementById('finding-description'));
const guidedImg = document.getElementById('image-preview');
guidedImg.src = pngA;
guidedImg.classList.remove('is-hidden');
document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
assert(stored().findings.length === 4, 'guided automated finding is saved');
assert(/Guided automated finding should appear immediately/i.test(document.getElementById('guided-card').textContent), 'guided automated list refreshes immediately after saving');
assert(!('image' in stored().findings[3]), 'a finding saved from the guided wizard stores no scalar screenshot');
const guidedThumb = document.querySelector('#guided-card .finding-item img');
assert(!!guidedThumb && guidedThumb.getAttribute('src') === pngA, 'the guided automated list shows the thumbnail of a finding that only has an images array');
// Every finding row, guided and linear, comes from the one row builder, so
// the thumbnail and the text alternative beside it are written in one place.
assert((script.match(/findingImageList\(f\)\[0\] \? `<img/g) || []).length === 0, 'no guided finding list builds a second kind of thumbnail markup');
assert(!/alt="Screenshot"/.test(script), 'no finding thumbnail is named with the bare word Screenshot');
assert(!!guidedThumb && (guidedThumb.getAttribute('alt') || '').includes('3.3.2'), 'a finding thumbnail is named after the criterion the finding is logged against');
// The report composer (report-document.js) reads a legacy scalar image as
// the Word report does; the Workbench itself reads screenshots only through
// findingImageList.
assert(!/f\.image\b/.test(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8')), 'nothing renders a finding screenshot from a scalar image field');

// ---------------------------------------------------------------------------
// An audit stored before the images array: the scalar screenshot is the only
// copy it has, and it has to survive load, render, review and the first save.
// ---------------------------------------------------------------------------
console.log('Legacy stored screenshots');
const legacyAudit = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json'), 'utf8'));
const legacyShot = legacyAudit.findings[0].image;
assert(!!legacyShot && !('images' in legacyAudit.findings[0]), 'the tracked sample audit is still a scalar-only legacy input');
// A stored audit written by a Workbench that kept both stores can hold a
// scalar that differs from the first array entry.
const divergingId = 1718000000004;
legacyAudit.findings.push({
	id: divergingId,
	section: 'p1-automated',
	wcag: '1.4.3',
	wcagText: '1.4.3 Contrast (Minimum)',
	wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
	description: 'A legacy finding whose two screenshot stores disagree.',
	image: pngA,
	images: [pngB],
	page: 'search',
	pages: ['search'],
	tool: 'axe',
});

const legacyDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const legacyWindow = legacyDom.window;
const legacyDocument = legacyWindow.document;
legacyWindow.scrollIntoView = () => {};
if (legacyWindow.HTMLElement) legacyWindow.HTMLElement.prototype.scrollIntoView = () => {};
legacyWindow.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
legacyWindow.localStorage.setItem('a11yAuditData', JSON.stringify(legacyAudit));
legacyWindow.eval(questionBank);
legacyWindow.eval(workbenchProfile);
legacyWindow.eval(reportProse);
legacyWindow.eval(workbenchUtils);
legacyWindow.eval(workbenchQuestionPack);
legacyWindow.eval(workbenchEvidence);
legacyWindow.eval(workbenchCopy);
legacyWindow.eval(script);
legacyDocument.dispatchEvent(new legacyWindow.Event('DOMContentLoaded'));
const legacyStored = () => JSON.parse(legacyWindow.localStorage.getItem('a11yAuditData'));
const legacyClick = el => el.dispatchEvent(new legacyWindow.Event('click', { bubbles: true }));

const legacyCard = legacyDocument.querySelector(`#finding-list-p1-automated .finding-item[data-finding-id="${legacyAudit.findings[0].id}"]`);
assert(!!legacyCard && legacyCard.querySelector('img')?.getAttribute('src') === legacyShot, 'a legacy scalar screenshot still renders as the finding thumbnail');
assert(!!legacyCard && !!legacyCard.querySelector('.finding-review-badge.is-ok'), 'a legacy scalar screenshot counts as attached evidence on the finding card');

legacyClick(legacyDocument.getElementById('export-json-btn'));
const legacyReview = legacyDocument.querySelector('.final-review-overlay');
const legacyReviewText = legacyReview?.textContent || '';
assert(!!legacyReview && legacyReviewText.includes(screenshotMissingLead(legacyWindow)), 'the final review still asks for the screenshot the legacy audit never had');
assert(!/Missing screenshot for:[^.]*An image link on the search results page/i.test(legacyReviewText), 'the final review does not ask again for a screenshot stored as a legacy scalar');
legacyClick(legacyReview.querySelector('[data-act="back"]'));

legacyClick(legacyDocument.querySelector(`.finding-item[data-finding-id="${legacyAudit.findings[0].id}"] .edit-finding-btn`));
assert(legacyDocument.getElementById('image-preview')?.getAttribute('src') === legacyShot, 'editing a legacy finding opens with its stored screenshot');
legacyDocument.getElementById('finding-form').dispatchEvent(new legacyWindow.Event('submit', { bubbles: true, cancelable: true }));
const resaved = legacyStored().findings.find(f => f.id === legacyAudit.findings[0].id);
assert(!!resaved && resaved.images.length === 1 && resaved.images[0] === legacyShot && !('image' in resaved), 'saving a legacy finding stores its screenshot once, in the images array');

const divergingCard = legacyDocument.querySelector(`.finding-item[data-finding-id="${divergingId}"]`);
assert(!!divergingCard && divergingCard.querySelector('img')?.getAttribute('src') === pngA, 'a finding whose stores disagree shows the scalar screenshot first, as it always did');
legacyClick(divergingCard.querySelector('.edit-finding-btn'));
legacyDocument.getElementById('finding-form').dispatchEvent(new legacyWindow.Event('submit', { bubbles: true, cancelable: true }));
const divergingSaved = legacyStored().findings.find(f => f.id === divergingId);
assert(!!divergingSaved && !('image' in divergingSaved), 'saving leaves no scalar screenshot behind to disagree with the images array');
assert(!!divergingSaved && divergingSaved.images.join('|') === [pngA, pngB].join('|'), 'both stored screenshots survive the save, the scalar one first');
assert(legacyDocument.querySelector(`.finding-item[data-finding-id="${divergingId}"] img`)?.getAttribute('src') === pngA, 'the saved finding still shows the same thumbnail');

console.log(failures ? `\nFAILED (${failures})` : '\nAll finding-screenshot checks passed');
process.exit(failures ? 1 : 0);
