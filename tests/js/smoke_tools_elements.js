// Focused smoke test for setup-level automated tools and the page-first element logger.
// The element logger saves each tag as it is pressed, ends with one Close, and
// names what it logged as it closes.
//
// Run: node tests/js/smoke_tools_elements.js   (requires jsdom)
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
const auditSchema = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-method.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-environment.js'), 'utf8') + '\n' +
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
		'project-title': 'Tools and elements smoke',
		'project-url': 'https://example.test',
		'project-summary': 'Setup smoke fixture.',
		'tester-name': 'Primary tester',
		'tester-department': 'Digital Accessibility',
		automatedTools: [],
	},
	samplePages: [],
	checklist: {},
	findings: [],
	elementInventory: {},
	followUpItems: [{ text: 'Review tagged elements', pages: ['site-wide'] }],
}));

window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);

window.eval(auditSchema);

window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
const input = el => el.dispatchEvent(new window.Event('input', { bubbles: true }));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
// An entry added through the environment table's add row, as a keyboard
// user adds one: open the group's box, type the name, press Enter.
const envAdd = (group, name) => {
	const open = document.querySelector(`.env-manager [data-env-act="open"][data-env-group="${group}"]`);
	if (open) click(open);
	const nameInput = document.getElementById(`env-name-${group}`);
	nameInput.value = name;
	input(nameInput);
	nameInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
};
const envButton = (act, label) => Array.from(document.querySelectorAll(`.env-manager [data-env-act="${act}"]`))
	.find(button => button.getAttribute('aria-label') === label);

console.log('Automated tools and element logger');

// The file entries open one window, which says what a file is and does before
// anything changes, so their labels stand alone. Clear all data acts from the
// menu, so it says what it does, read with its name through aria-describedby:
// a hover-only tooltip would be unreachable by keyboard and touch. The exports
// live in Final report and Prepare audits for training on the audits page;
// auto-save sits with the save status.
const toolMenuEntries = ['import-json-btn', 'import-scanner-btn', 'import-feedback-btn', 'start-retest-btn', 'clear-all-btn'];
toolMenuEntries.forEach(id => {
	const btn = document.getElementById(id);
	const labelEl = btn?.querySelector('.header-tool-label');
	assert(!!labelEl && labelEl.textContent.trim() !== '', `Tools menu entry ${id} keeps its label`);
	assert(!btn?.hasAttribute('title'), `Tools menu entry ${id} hides nothing in a hover tooltip`);
	const describedBy = btn?.getAttribute('aria-describedby');
	assert(!describedBy || !!document.getElementById(describedBy)?.textContent.trim(), `Tools menu entry ${id} names no missing description`);
});
const wordCount = text => (text || '').trim().split(/\s+/).filter(Boolean).length;
const clearDescription = document.getElementById(document.getElementById('clear-all-btn')?.getAttribute('aria-describedby') || '')?.textContent.trim() || '';
assert(clearDescription !== '' && wordCount(clearDescription) <= 12, 'Clear all data says what it does in under a dozen words');
// No entry is left as bare words while its neighbours are picked out by an
// icon: the menu is scanned by icon before it is read.
const toolButtons = Array.from(document.querySelectorAll('#tools-menu .header-tool-btn'));
assert(toolButtons.length === toolMenuEntries.length, 'every Tools menu entry in the page is covered by the copy contract above');
assert(!document.querySelector('#tools-menu details'), 'the Tools menu holds no nested list');
// The question pack editor and AI assistance are settings, so they open
// from Settings › Team and Settings › AI help, never from Tools.
['pack-editor-btn', 'settings-tab-ai'].forEach(id => {
	assert(!document.getElementById(id)?.closest('#tools-menu'), `${id} is not a Tools menu entry: it lives in Settings`);
});
// The organisation pack lives on Settings › Team, opened from the
// header in either mode, not from the Tools menu.
const settingsButton = document.getElementById('settings-btn');
assert(!!settingsButton && !settingsButton.closest('#tools-menu') && !!settingsButton.closest('.header-actions'),
	'Settings opens from the header, outside the Tools menu');
assert(!!settingsButton?.textContent.trim() && document.getElementById('linear-workspace-settings-btn')?.textContent.trim() === settingsButton.textContent.trim(),
	'both modes give their header Settings control the same name');
assert(!document.getElementById('team-pack-btn') && !toolButtons.some(btn => /Organisation pack/.test(btn.textContent)),
	'the Tools menu no longer carries an Organisation pack entry');
toolButtons.forEach(btn => {
	const icon = btn.querySelector(':scope > svg');
	assert(!!icon && icon.getAttribute('aria-hidden') === 'true' && icon.getAttribute('width') === '16' && icon.getAttribute('height') === '16',
		`Tools menu entry ${btn.id} carries a decorative 16 × 16 icon beside its label`);
});

// Preparing a training copy works on saved audits, so it sits on the audits
// page as one secondary line whose hint names the outcome.
const trainingButton = document.getElementById('prepare-training-btn');
assert(!!trainingButton?.closest('#audits-page') && !trainingButton.closest('#tools-menu'),
	'Prepare audits for training sits on the audits page, not in Tools');
assert(!!trainingButton?.classList.contains('btn-secondary'), 'Prepare audits for training is a secondary control');
const trainingHint = document.getElementById(trainingButton?.getAttribute('aria-describedby') || '');
assert(!!trainingHint && wordCount(trainingHint.textContent) > 0 && wordCount(trainingHint.textContent) <= 12,
	'Prepare audits for training names its outcome in a hint under a dozen words');

// Final report's Generate panel has one primary action; the other formats sit
// behind a closed disclosure so they never compete with it, and each says in
// a short hint what its file is for.
const generatePanel = document.querySelector('.generate-report-panel');
assert(!!generatePanel, 'Final report draws its Generate panel');
assert((generatePanel?.querySelectorAll('.btn-primary').length || 0) <= 1, 'the Generate panel has at most one primary action');
const moreFormats = generatePanel?.querySelector('details.generate-report-more');
assert(!!moreFormats && !moreFormats.open && !!moreFormats.querySelector(':scope > summary')?.textContent.trim(),
	'the other formats sit behind a named disclosure that starts closed');
const reviewButton = document.getElementById('export-json-btn');
assert(!!reviewButton?.closest('.generate-report-actions') && !reviewButton.closest('details'),
	'Review and export stays in view in the Generate panel');
const formatIds = ['export-html-report-btn', 'export-issue-csv-btn', 'export-method-csv-btn', 'export-earl-btn', 'export-acr-btn', 'export-openacr-btn'];
formatIds.forEach(id => {
	const btn = document.getElementById(id);
	assert(!!btn?.closest('details.generate-report-more') && !btn.closest('#tools-menu'), `${id} sits in More formats, not in Tools`);
	assert(!!btn && !btn.classList.contains('btn-primary'), `${id} is not a primary action`);
	assert(!!btn?.textContent.trim() && !btn.hasAttribute('title'), `${id} carries a visible label and no hover tooltip`);
	const info = btn?.parentElement.querySelector('.format-note-btn');
	const note = document.getElementById(info?.getAttribute('aria-controls') || '');
	assert(!!note?.hidden && !!note.textContent.trim() && info?.getAttribute('aria-expanded') === 'false',
		`${id} has a note behind a named disclosure`);
	click(info);
	assert(!note.hidden && info.getAttribute('aria-expanded') === 'true', `${id} opens its note`);
	click(info);
	assert(note.hidden && info.getAttribute('aria-expanded') === 'false', `${id} closes its note`);
});
// The Word report's label is drawn only where the page can write Word files,
// so read it from the module that owns it.
const generateSource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-generate.js'), 'utf8');
const generateLabel = generateSource.match(/menuLabel:\s*'([^']*)'/);
assert(!!generateLabel && wordCount(generateLabel[1]) <= 6, 'the Generate Word report label stays as short as a button label');
// The auto-save label is swapped at runtime, so the description must not sit
// inside the element that swap replaces.
assert(document.getElementById('autosave-label')?.classList.contains('header-tool-label')
	&& !document.getElementById('autosave-label')?.querySelector('.header-tool-desc'),
	'the auto-save label element carries only the label the app rewrites');

assert(document.getElementById('project-title').required && document.getElementById('project-title').getAttribute('aria-required') === 'true', 'project title is programmatically required');
assert(document.getElementById('project-summary').required && document.getElementById('project-summary').getAttribute('aria-required') === 'true', 'project summary is programmatically required');
assert(document.getElementById('tester-name').required && document.getElementById('tester-name').getAttribute('aria-required') === 'true', 'tester name is programmatically required');
assert(document.getElementById('tester-department').required && document.getElementById('tester-department').getAttribute('aria-required') === 'true', 'tester department is programmatically required');
assert(document.getElementById('project-url').required && document.getElementById('project-url').getAttribute('aria-required') === 'true', 'website project URL is programmatically required');
const contactName = document.querySelector('.contact-row .ct-name');
contactName.value = '';
input(contactName);
click(document.getElementById('export-json-btn'));
let modalText = document.querySelector('.validation-list')?.textContent || '';
assert(modalText.includes(window.WorkbenchCopy.finalReview.contactNameMissing(1)), 'pre-export validation requires an alternative-format contact name');
document.querySelector('.modal-overlay:last-child [data-act="back"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
contactName.value = 'Digital Accessibility Team';
input(contactName);
// The stored browser and its version come into the environment table as an
// entry, and a delete there can be undone with the version intact.
assert(!!envButton('edit', window.WorkbenchCopy.environment.edit('Chrome 125')), 'the browser an older audit stored is an entry of the environment table');
click(envButton('delete', window.WorkbenchCopy.environment.deleteLabel('Chrome 125')));
let storedDetails = stored().projectDetails;
assert(!(storedDetails.browsers || []).includes('Chrome') && !(storedDetails.browserVersions || {}).Chrome, 'deleting a browser removes it and its version from the audit data');
assert(document.activeElement?.dataset?.envAct === 'undo', 'the delete moves focus to its Undo');
click(document.activeElement);
storedDetails = stored().projectDetails;
assert((storedDetails.browsers || []).includes('Chrome') && (storedDetails.browserVersions || {}).Chrome === '125', 'Undo brings the browser back with its version');

const secondTesterEnabled = document.getElementById('second-tester-enabled');
secondTesterEnabled.checked = true;
input(secondTesterEnabled);
assert(!document.querySelector('.second-tester-fields').classList.contains('is-hidden'), 'adding another tester reveals the second tester fields');
assert(document.getElementById('second-tester-name').required && document.getElementById('second-tester-name').getAttribute('aria-required') === 'true', 'second tester name is required when another tester is added');
assert(!document.getElementById('second-tester-department').required && document.getElementById('second-tester-department').getAttribute('aria-required') === 'false', 'second tester department is optional when the department is shared');
const sameDepartment = document.getElementById('second-tester-same-department');
sameDepartment.checked = false;
input(sameDepartment);
assert(!document.querySelector('.second-tester-department-field').classList.contains('is-hidden'), 'different department reveals the second tester department field');
assert(document.getElementById('second-tester-department').required && document.getElementById('second-tester-department').getAttribute('aria-required') === 'true', 'second tester department is required when departments differ');
document.getElementById('second-tester-name').value = '';
input(document.getElementById('second-tester-name'));
click(document.getElementById('export-json-btn'));
modalText = document.querySelector('.validation-list')?.textContent || '';
assert(modalText.includes(window.WorkbenchCopy.finalReview.secondTesterNameMissing), 'pre-export validation requires a second tester name when enabled');
assert(modalText.includes(window.WorkbenchCopy.finalReview.secondTesterDepartmentMissing), 'pre-export validation requires a second tester department when departments differ');
document.querySelector('.modal-overlay:last-child [data-act="back"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
document.getElementById('second-tester-name').value = 'Second tester';
input(document.getElementById('second-tester-name'));
document.getElementById('second-tester-department').value = 'Information Services';
input(document.getElementById('second-tester-department'));
assert(stored().projectDetails.secondTesterName === 'Second tester' && stored().projectDetails.secondTesterDepartment === 'Information Services', 'second tester details are persisted');

const targetSelect = document.getElementById('audit-target');
assert(!/passive pages|task-based|URL field remains/i.test(targetSelect.closest('.form-group')?.textContent || ''), 'linear audit target does not show explanatory hint text');
targetSelect.value = 'application';
targetSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
assert(stored().projectDetails.auditTarget === 'application', 'application audit target is persisted');
assert(!document.getElementById('project-url-group').classList.contains('is-hidden'), 'application audits keep the URL field available');
assert(/optional/i.test(document.querySelector('#project-url-group label')?.textContent || ''), 'application URL label is marked as optional');
assert(!document.getElementById('project-url').required && document.getElementById('project-url').getAttribute('aria-required') === 'false', 'application URL is programmatically optional');
document.getElementById('project-url').value = '';
input(document.getElementById('project-url'));
click(document.getElementById('export-json-btn'));
modalText = document.querySelector('.validation-list')?.textContent || '';
assert(!/Project URL is missing/i.test(modalText), 'application audits do not require a project URL');
assert(!/No sample pages have been added/i.test(modalText), 'application audits do not require sample pages');
document.querySelector('.modal-overlay:last-child [data-act="back"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));

// Prerequisite callout: while no automated tool is selected, the finding
// logger is preceded by a warning that names the missing step and carries a
// control that reaches the tool list, which lives in another section.
{
	const prerequisite = document.querySelector('.automated-tools-prerequisite');
	const addFindingBtn = document.querySelector('.finding-logger[data-section-id="p1-automated"] .add-finding-btn');
	assert(!!prerequisite && !prerequisite.hidden && prerequisite.classList.contains('banner') && prerequisite.classList.contains('is-warning'), 'with no automated tool selected, a warning callout is shown');
	assert(!!prerequisite && !!addFindingBtn && !!(prerequisite.compareDocumentPosition(addFindingBtn) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the prerequisite callout precedes the Log an automated finding control');
	const jump = prerequisite?.querySelector('button.automated-tools-jump-btn');
	assert(!!jump, 'the callout carries a control that reaches the tool list');
	click(jump);
	assert(document.activeElement?.id === 'env-name-tools', 'the callout control moves focus to the field that adds a tool');
	assert(!document.querySelector('.automated-status-empty'), 'the old below-the-control empty-state hint is gone');
}

envAdd('tools', 'Lighthouse');
assert(stored().projectDetails.automatedTools.includes('Other') && stored().projectDetails.automatedToolOther === 'Lighthouse', 'a tool with no key of its own is stored as Other, under its name');
assert(document.querySelector('.automated-tools-prerequisite')?.hidden === true, 'adding a tool hides the prerequisite callout');
assert(!!document.querySelector('.automated-no-error-slot .auto-noerror-cb[data-tool-name="Lighthouse"]'), 'selected named tools show the no-error confirmation control');
assert(!!document.querySelector('.automated-no-error-slot .auto-all-pages-tested-cb'), 'automated status asks whether all selected tools have covered sample pages');

click(document.getElementById('export-json-btn'));
modalText = document.querySelector('.validation-list')?.textContent || '';
assert(modalText.includes(window.WorkbenchCopy.finalReview.toolsIncomplete(['Lighthouse'])), 'pre-export validation warns when a selected tool has no findings or no-error confirmation');
document.querySelector('.modal-overlay:last-child [data-act="back"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));

const noErrorCb = document.querySelector('.auto-noerror-cb[data-tool-name="Lighthouse"]');
noErrorCb.focus();
noErrorCb.checked = true;
change(noErrorCb);
assert(stored().projectDetails.automatedToolNoErrors.Lighthouse === true, 'no-error confirmation is persisted per named tool');
// The rebuild after a keyboard toggle must
// re-focus the replacement checkbox, not drop focus (and the ring) to body.
assert(document.activeElement?.classList?.contains('auto-noerror-cb') && document.activeElement.dataset.toolName === 'Lighthouse', 'keyboard-toggling a no-error checkbox keeps focus on its replacement');
[['WAVE', 'WAVE'], ['axe', 'axe DevTools']].forEach(([tool, name]) => {
	envAdd('tools', name);
	const noError = document.querySelector(`.auto-noerror-cb[data-tool-name="${tool}"]`);
	noError.checked = true;
	change(noError);
});
assert(stored().projectDetails.automatedTools.includes('axe') && !!envButton('edit', window.WorkbenchCopy.environment.edit('axe DevTools')), 'the table lists axe DevTools while the stored value stays "axe"');
assert(/axe DevTools/.test(document.querySelector('.automated-no-error-panel')?.textContent || ''), 'the automated status panel labels axe as axe DevTools');
const automatedPreviewText = document.querySelector('.automated-report-preview-slot')?.textContent || '';
assert(document.querySelector('.automated-report-preview-slot .automated-report-preview')?.getAttribute('aria-label') === window.WorkbenchCopy.reportPreview.automatedLabel, 'automated report preview is clearly labelled as a Word report preview in linear mode');
const previewDetails = document.querySelector('.automated-report-preview-slot details.automated-report-preview-details');
assert(!!previewDetails && !previewDetails.open && previewDetails.querySelector('summary'), 'the automated report preview folds behind a disclosure, collapsed by default');
previewDetails.open = true;
change(document.querySelector('.auto-noerror-cb[data-tool-name="WAVE"]') || document.querySelector('.auto-noerror-cb'));
assert(document.querySelector('.automated-report-preview-slot details.automated-report-preview-details')?.open === true, 'a refresh keeps the preview open once the auditor opened it');
assert(automatedPreviewText.includes(window.FettleReportContentContract.automated.prose.noErrors.replace('{tool}', 'Lighthouse')), 'automated report preview includes custom confirmed no-error wording');
const automatedStatusText = document.querySelector('.automated-no-error-panel')?.textContent || '';
const statusControls = ['.auto-noerror-cb[data-tool-name="Lighthouse"]', '.auto-noerror-cb[data-tool-name="WAVE"]', '.auto-all-pages-tested-cb']
	.map(selector => document.querySelector(`.automated-no-error-slot ${selector}`));
assert(orderedIn(automatedStatusText, 'Lighthouse', 'WAVE WebAIM Evaluation Tool')
	&& statusControls.every(Boolean)
	&& statusControls.every((control, i) => i === 0 || !!(statusControls[i - 1].compareDocumentPosition(control) & window.Node.DOCUMENT_POSITION_FOLLOWING)),
	'automated status lists every selected tool before the all-pages confirmation');
const automatedToolLinks = Array.from(document.querySelectorAll('.automated-report-preview-slot a')).map(a => a.getAttribute('href'));
assert(automatedToolLinks.includes('https://wave.webaim.org/'), 'automated report preview links WAVE WebAIM Evaluation Tool');
assert(automatedToolLinks.includes('https://chromewebstore.google.com/detail/axe-devtools-web-accessib/lhdoppojpmngadmnindnejefpokejbdd'), 'automated report preview links axe DevTools');

click(document.getElementById('export-json-btn'));
modalText = document.querySelector('.validation-list')?.textContent || '';
assert(!/neither logged findings nor a no-error confirmation/i.test(modalText), 'confirmed no-error tools do not produce automated status warnings');
document.querySelector('.modal-overlay:last-child [data-act="back"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));

const originalCreateObjectURL = window.URL.createObjectURL;
const originalRevokeObjectURL = window.URL.revokeObjectURL;
let exportedFilename = '';
window.URL.createObjectURL = () => 'blob:export';
window.URL.revokeObjectURL = () => {};
const originalAnchorClick = window.HTMLAnchorElement.prototype.click;
window.HTMLAnchorElement.prototype.click = function () { exportedFilename = this.download; };
click(document.getElementById('export-json-btn'));
click(document.querySelector('.modal-overlay:last-child [data-act="anyway"]'));
const today = new window.Date();
const pad = n => String(n).padStart(2, '0');
assert(exportedFilename === `Tools and elements smoke Accessibility Evaluation Report ${pad(today.getDate())}.${pad(today.getMonth() + 1)}.${today.getFullYear()}.json`, 'JSON export filename uses project title, report name and day.month.year');
window.HTMLAnchorElement.prototype.click = originalAnchorClick;
window.URL.createObjectURL = originalCreateObjectURL;
window.URL.revokeObjectURL = originalRevokeObjectURL;

click(document.getElementById('tab-guided'));
assert(document.getElementById('g-project-summary').required && document.getElementById('g-project-summary').getAttribute('aria-required') === 'true', 'guided project summary is programmatically required');
assert(document.getElementById('g-report-text-style')?.value === 'prose', 'guided setup defaults the global report writing style to joined prose');
assert(JSON.stringify(Array.from(document.querySelectorAll('#guided-card .report-style-setup .report-style-example > :first-child')).map(heading => heading.textContent))
	=== JSON.stringify([window.WorkbenchCopy.reportTextStyle.prose, window.WorkbenchCopy.reportTextStyle.structured]), 'guided setup shows the joined prose example before the structured example');
document.getElementById('g-report-text-style').value = 'structured';
change(document.getElementById('g-report-text-style'));
assert(stored().preferences.reportTextStyle === 'structured', 'guided setup report style updates the global preference');
// Report writing style is one preference with one home: the setup form of
// each mode. The Tools menu carries no second copy of it.
assert(document.getElementById('report-text-style')?.value === 'structured', 'the Linear setup form report style stays synchronised with the Guided one');
assert(!document.querySelector('#tools-menu select'), 'the Tools menu carries no preference dropdowns beside its actions');
assert((document.querySelector('.report-style-setup')?.textContent || '').includes(window.WorkbenchCopy.reportTextStyle.label), 'the surviving report style control keeps the setup form name');
assert(!/>Report style</.test(html), 'the Tools menu no longer names the same preference "Report style"');
assert(document.getElementById('g-tester-name').required && document.getElementById('g-tester-name').getAttribute('aria-required') === 'true', 'guided tester name is programmatically required');
assert(document.getElementById('g-tester-department').required && document.getElementById('g-tester-department').getAttribute('aria-required') === 'true', 'guided tester department is programmatically required');
assert(document.getElementById('g-second-tester-enabled')?.checked, 'guided details show the same second tester enabled state');
click(document.querySelector('.phase-chip[data-stage-id="page-scan"]'));
click(document.getElementById('guided-next'));
assert(!document.querySelector('#guided-card .auto-noerror-cb[data-tool-name="Lighthouse"]'), 'guided page scan does not show Linear no-error confirmation controls');
assert((document.querySelector('#guided-card .guided-selected-tools-line')?.textContent || '').includes('Lighthouse'), 'guided page scan summarises selected automated tools instead');

// The prerequisite for logging an automated finding is the same in both
// modes, so the guided automated step carries the same callout above its
// logger, and its jump reaches the guided tool list rather than the linear
// form.
{
	const guidedCard = document.getElementById('guided-card');
	const prerequisite = guidedCard.querySelector('.automated-tools-prerequisite');
	const addFindingBtn = guidedCard.querySelector('#g-add-finding-btn');
	assert(!!prerequisite && !!addFindingBtn && !!(prerequisite.compareDocumentPosition(addFindingBtn) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the guided automated step shows the prerequisite callout above its logger');
	assert(prerequisite?.hidden === true, 'the guided callout is hidden while an automated tool is selected');
	['Lighthouse', 'WAVE', 'axe DevTools'].forEach(name => click(envButton('delete', window.WorkbenchCopy.environment.deleteLabel(name))));
	assert(prerequisite?.hidden === false, 'clearing every automated tool shows the guided callout');
	assert(!/none selected yet/i.test(guidedCard.textContent), 'the guided step states the missing tool selection once, in the callout');
	click(prerequisite.querySelector('button.automated-tools-jump-btn'));
	assert(document.activeElement?.id === 'env-name-tools' && guidedCard.contains(document.activeElement), 'the guided callout control moves focus to the field that adds a tool, in the guided setup step');
	// Back to the automated step with the tools restored, for the checks below.
	['axe DevTools', 'WAVE', 'Lighthouse'].forEach(name => envAdd('tools', name));
	click(document.querySelector('.phase-chip[data-stage-id="page-scan"]'));
	click(document.getElementById('guided-next'));
}

click(document.getElementById('log-element-btn'));
assert(!!document.querySelector('#element-form #element-form-title') && !document.getElementById('element-modal-overlay').classList.contains('is-hidden'), 'element logger opens the page-first inventory');
assert(!document.querySelector('.element-inventory-tag[data-element="captcha"]'), 'element logger does not offer CAPTCHA as a report element');
assert(!!document.querySelector('.element-inventory-tag[data-element="search"]'), 'element logger offers search/free-text boxes');
assert(!!document.querySelector('.element-inventory-tag[data-element="tables"]'), 'element logger offers tables/structured results');
assert(!!document.querySelector('.element-inventory-tag[data-element="tooltips"]'), 'element logger offers tooltips/hover content');
// The browser's own validation pop-up would stop the submit before the form's
// message could show, so the form switches it off and answers a bad URL itself.
{
	const form = document.getElementById('element-form');
	const url = form.querySelector('.element-page-url');
	const error = document.getElementById('element-page-error');
	const pagesBefore = (stored().samplePages || []).length;
	url.value = 'not a web address';
	input(url);
	form.requestSubmit();
	assert(error.hidden === false && error.textContent === window.WorkbenchCopy.samplePages.enterFullUrl, 'a malformed page URL shows the form\'s own message');
	assert(document.activeElement === url && url.getAttribute('aria-invalid') === 'true' && url.getAttribute('aria-describedby') === error.id, 'the message is tied to the URL field, which takes focus');
	assert((stored().samplePages || []).length === pagesBefore, 'a malformed page URL adds no page');
	url.value = '';
	input(url);
	assert(error.hidden && !url.hasAttribute('aria-invalid') && !url.hasAttribute('aria-describedby'), 'editing the URL clears the message');
}
document.querySelector('.element-page-name').value = 'Search results';
input(document.querySelector('.element-page-name'));
document.querySelector('.element-page-url').value = 'https://example.test/search';
input(document.querySelector('.element-page-url'));
document.getElementById('element-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
const pageId = stored().samplePages[0]?.id;
assert(!!pageId && stored().samplePages[0].name === 'Search results', 'element logger can add a sample page');
const formsTag = document.querySelector(`.element-inventory-tag[data-element="forms"][data-page-id="${pageId}"]`);
const unselectedFormsLabel = formsTag.textContent.trim();
formsTag.focus();
click(formsTag);
assert(document.activeElement === formsTag, 'toggling an element inventory tag keeps focus on that button');
assert(formsTag.getAttribute('aria-pressed') === 'true', 'toggling an element inventory tag updates aria-pressed in place');
assert(stored().elementInventory.forms.includes(pageId), 'element logger tags elements against the added page');
const selectedFormsTag = document.querySelector(`.element-inventory-tag[data-element="forms"][data-page-id="${pageId}"]`);
assert(!!unselectedFormsLabel && selectedFormsTag.textContent.trim() === unselectedFormsLabel, 'selected element tags use clean label text');

// Each tag saves as it is pressed, so the dialog ends with one Close rather
// than a Save beside a Cancel that discards nothing; its page add says the
// page joins the sample; and closing it, by any route, names what was logged
// or removed while it was open and, once something is logged, where it shows.
{
	const copy = window.WorkbenchCopy.elementDialog;
	const text = el => (el && el.textContent || '').replace(/\s+/g, ' ').trim();
	const message = () => text(document.querySelector('#session-message-region .session-message-text'));
	const tag = (element, page) => document.querySelector(`.element-inventory-tag[data-element="${element}"][data-page-id="${page}"]`);
	const overlay = document.getElementById('element-modal-overlay');
	const opener = document.getElementById('log-something-btn');
	const open = () => { opener.focus(); click(opener); click(document.getElementById('log-element-btn')); };
	const escape = () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

	const pageAdd = document.querySelector('#element-form .element-page-add button[type="submit"]');
	assert(text(pageAdd) === copy.addPage, `the page add says it adds the page to the sample (${text(pageAdd)})`);
	const footer = Array.from(document.querySelectorAll('#element-form .modal-actions button'));
	assert(footer.length === 1 && footer[0].id === 'close-element-btn' && text(footer[0]) === copy.close,
		`the element dialog ends with one Close (${footer.map(text).join(' | ')})`);
	assert(document.getElementById('linear-mode-container').dataset.linearShowElementHints === 'true',
		'element reminders show on the checks in this workspace (precondition)');

	const formsLabel = text(tag('forms', pageId));
	click(document.getElementById('close-element-btn'));
	assert(overlay.classList.contains('is-hidden'), 'Close closes the element dialog');
	assert(message() === `${copy.pageChanges('Search results', formsLabel, '')} ${copy.whereShown}`,
		`closing names what was logged, on which page, and where it shows (${message()})`);

	open();
	click(tag('forms', pageId));
	click(tag('tables', 'site-wide'));
	const tablesLabel = text(tag('tables', 'site-wide'));
	escape();
	assert(overlay.classList.contains('is-hidden') && document.activeElement === opener,
		'Escape closes the element dialog with focus back on Log something');
	assert(message() === `${copy.pageChanges('Search results', '', formsLabel)} ${copy.pageChanges('Site-wide', tablesLabel, '')} ${copy.whereShown}`,
		`closing names each page's changes in the dialog's order (${message()})`);

	open();
	click(tag('tables', 'site-wide'));
	click(overlay);
	assert(overlay.classList.contains('is-hidden'), 'a press on the backdrop closes the element dialog');
	assert(message() === copy.pageChanges('Site-wide', '', tablesLabel),
		`a removal alone is named, with no line about where logged elements show (${message()})`);

	click(document.querySelector('#session-message-region .session-message-close'));
	open();
	click(document.getElementById('close-element-btn'));
	assert(!document.querySelector('#session-message-region .session-message') && document.activeElement === opener,
		'closing with nothing changed adds no message and returns focus to Log something');
}

// A tool the auditor names for an automated finding joins the test
// environment with its version, so the next finding offers it by name and
// the no-error panel confirms it on its own.
{
	click(document.getElementById('tab-linear'));
	const openAutomated = () => click(document.querySelector('.finding-logger[data-section-id="p1-automated"] .add-finding-btn'));
	openAutomated();
	const tool = document.getElementById('finding-tool');
	assert(tool?.tagName === 'SELECT' && Array.from(tool.options).some(o => o.value === 'Lighthouse') && Array.from(tool.options).some(o => o.value === 'Other'),
		'the automated finding offers every listed tool and a route to another');
	tool.value = 'Other';
	change(tool);
	document.getElementById('finding-tool-other').value = 'Pa11y';
	document.getElementById('finding-tool-version').value = '8';
	const pageBox = document.querySelector(`#finding-page-options .finding-page-cb[value="${pageId}"]`);
	pageBox.checked = true;
	change(pageBox);
	document.getElementById('finding-wcag').value = '1.1.1 Non-text Content';
	input(document.getElementById('finding-wcag'));
	document.getElementById('finding-description').value = 'An image has no text alternative.';
	input(document.getElementById('finding-description'));
	const preview = document.getElementById('image-preview');
	preview.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
	preview.classList.remove('is-hidden');
	document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	const saved = stored().findings.find(f => f.description === 'An image has no text alternative.');
	assert(saved?.tool === 'Pa11y', 'the finding is stored under the named tool');
	assert(stored().projectDetails.environment.tools.some(t => t.name === 'Pa11y' && t.version === '8'), 'the named tool joins the test environment with its version');
	openAutomated();
	assert(Array.from(document.getElementById('finding-tool').options || []).some(o => o.value === 'Pa11y'), 'the next automated finding offers the named tool');
	click(document.getElementById('cancel-finding-btn'));
	assert((document.querySelector('.automated-no-error-slot')?.textContent || '').includes('Pa11y 8') && stored().projectDetails.automatedToolOther.split(', ').includes('Pa11y'),
		'the no-error panel and the stored tool list carry the named tool');
}

console.log(failures ? `\nFAILED (${failures})` : '\nAll automated-tool and element-logger checks passed');
process.exit(failures ? 1 : 0);
