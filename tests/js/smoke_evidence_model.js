// Focused smoke test for the structured report evidence model.
// Proves: failures and N/A answers reveal evidence fields, evidence persists in
// the shared checklist state, guided mode uses the same fields, and pre-export
// validation warns about missing evidence/reasons.
//
// Run: node tests/js/smoke_evidence_model.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');
const { orderedIn } = require('./helpers/ordering.js');
const { functionSource } = require('./helpers/source-text.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const auditSchema = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
// The contract-order smoke checks contract-before-renderer by first literal
// occurrence, so report-content-contract.js is named before the script.js read.
const contractSource = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8');
const workbenchSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const script = contractSource + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-method.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-exports.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-document.js'), 'utf8') + '\n' +
	workbenchSource;

// jsdom implements no editing commands, so the undo-preserving insertion
// mechanism is pinned in the source and its behaviour is exercised through the
// fallback path below.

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
// The fixed words of a message template that come before its first value.
const leadOf = template => template('\u0000').split('\u0000')[0];
// A whole-message pattern for a template, with each value free.
const templatePattern = (template, count) => {
	const marks = Array.from({ length: count }, (_, i) => String.fromCharCode(1 + i));
	const escaped = template(...marks).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return new RegExp(`^${marks.reduce((text, mark) => text.split(mark).join('.+'), escaped)}$`);
};
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome', 'Edge', 'Firefox'],
		browserVersions: { Chrome: '125', Edge: '125', Firefox: '126' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		'project-title': 'Evidence model smoke',
		'project-url': 'https://example.test',
	},
	samplePages: [
		{ id: 'search', name: 'Search results', url: 'https://example.test/search' },
		{ id: 'details', name: 'Details page', url: 'https://example.test/details' },
	],
	checklist: {
		'q-p2-keyboard-access': {
			image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
		},
		'q-p2-tooltips': {
			answer: 'no',
			pages: ['search'],
			observed: 'Tooltip content is not available when the control receives keyboard focus.',
			recommendationCoverage: 'Covered by the follow-up action for rebuilding the shared tooltip component.',
		},
	},
	findings: [],
	elementLog: [],
	followUpItems: [
		{ text: 'Fix keyboard access', pages: ['search'] },
		{ text: 'Review shared template', pages: ['search', 'details'] },
	],
}));

window.eval(workbenchCopy);
// The summary key is the live binding these two modules hold; without them
// script.js gives the Workbench no keys.
window.eval(fs.readFileSync(path.join(ROOT, 'app', 'keyboard-chords.js'), 'utf8'));
window.eval(fs.readFileSync(path.join(ROOT, 'app', 'workbench-keyboard.js'), 'utf8'));
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
['workbench-settings.js', 'workbench-settings-screen.js', 'workbench-settings-ai.js'].forEach(name => window.eval(fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')));
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);

window.eval(auditSchema);

window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
// Typing into an evidence or wording field is coalesced, so the helper types
// the value and then leaves the field, which is what commits it to storage.
const input = el => {
	el.dispatchEvent(new window.Event('input', { bubbles: true }));
	el.dispatchEvent(new window.Event('focusout', { bubbles: true }));
};
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));

console.log('Structured evidence model');
assert(JSON.stringify(stored().followUpItems[1].pages) === JSON.stringify(['search', 'details']), 'loaded follow-ups tagged to every sample page preserve individual page ids');
// The preset has one home: Settings › Audit screen, one button away in the
// header. The Tools menu carries no second copy of it.
assert(!document.getElementById('linear-workspace-preset'), 'the Tools menu carries no second workspace preset control');
assert(!document.querySelector('#tools-menu .linear-workspace-preset-select'), 'Linear workspace preset is not duplicated in the Tools menu');
assert(!!document.getElementById('linear-workspace-settings-btn'), 'Settings opens from the main header controls');
openSettingsPage(document, 'screen');
const fieldPreset = document.getElementById('field-preset');
assert(!!fieldPreset, 'Settings › Audit screen owns the preset control');
assert(fieldPreset?.value === 'balanced', 'the Auditpad preset starts as Balanced');
assert(Array.from(fieldPreset.querySelectorAll('option')).map(option => option.value).join(',') === 'barebones,balanced,full', 'the presets are ordered from Barebones to Full helper, with no Custom until a switch is changed');
closeSettings(document);
assert(!document.getElementById('field-preset'), 'Settings closes again');

// Report detail follows the answer: on an unanswered check the button opens
// nothing and hands focus to the radios.
click(document.querySelector('.add-details-btn[data-question-id="q-p1-alttext-exists"]'));
assert(document.getElementById('details-for-q-p1-alttext-exists').classList.contains('is-hidden'), 'Report detail on an unanswered check opens nothing');
assert(document.activeElement === document.querySelector('input[name="q-p1-alttext-exists"]'), 'Report detail on an unanswered check moves focus to the first radio');
const alttextPass = document.querySelector('input[name="q-p1-alttext-exists"][value="yes"]');
alttextPass.checked = true;
change(alttextPass);
// A Yes leaves Report detail closed and offers its toggle; the wording the
// Word report takes for a pass is one click away.
const alttextDetailToggle = document.querySelector('.add-details-btn[data-question-id="q-p1-alttext-exists"]');
assert(document.getElementById('details-for-q-p1-alttext-exists').classList.contains('is-hidden') && !alttextDetailToggle.hidden,
	'a passing answer leaves Report detail closed and offers its toggle');
click(alttextDetailToggle);
const alttextPreviewModule = document.querySelector('#details-for-q-p1-alttext-exists .linear-preview-module');
assert(!!alttextPreviewModule && !alttextPreviewModule.open, 'the report preview starts as a closed disclosure');
const answeredPreview = document.querySelector('#details-for-q-p1-alttext-exists .report-preview')?.textContent || '';
const WC = window.WorkbenchCopy;
const CONTRACT = window.FettleReportContentContract;
const COMPLETION_MARKER = CONTRACT.automated.prose.completionMarker;
const areaLabel = id => CONTRACT.manual.areas.find(area => area.id === id).label;
assert(answeredPreview.includes(COMPLETION_MARKER), 'a report preview with no wording yet uses the Word-report completion marker');
assert(!!document.querySelector('#details-for-q-p1-alttext-exists .report-preview .report-preview-context'), 'preview shows the manual report chapter as its context');
assert(answeredPreview.includes(areaLabel('area-1-images')), 'preview names the Word report area destination');
assert(!document.querySelector('#details-for-q-p1-alttext-exists .evidence-browser-box'), 'static content checks do not show browser-impact controls');

// A second check in the same area shares one preview: its slot points at the
// area's open preview rather than repeating it.
const imagesOfTextPass = document.querySelector('input[name="q-p1-images-of-text"][value="no"]');
imagesOfTextPass.checked = true;
change(imagesOfTextPass);
click(document.querySelector('.add-details-btn[data-question-id="q-p1-images-of-text"]'));
const sharedJump = document.querySelector('#details-for-q-p1-images-of-text .report-preview-jump');
assert(!!sharedJump && sharedJump.textContent.includes(areaLabel('area-1-images')),
	'a second check in the same report area points at the shared area preview');
click(sharedJump.querySelector('.linear-preview-jump-btn'));
assert(document.activeElement === alttextPreviewModule.querySelector('.report-preview'), 'shared-preview jump moves focus to the full preview');
click(document.querySelector('.reset-btn[data-question-id="q-p1-images-of-text"]'));
click(document.querySelector('.reset-btn[data-question-id="q-p1-alttext-exists"]'));
assert(!stored().checklist['q-p1-alttext-exists']?.answer && !stored().checklist['q-p1-images-of-text']?.answer, 'clearing both answers leaves the checks unanswered again');

const labelsPass = document.querySelector('input[name="q-p2-visible-labels"][value="yes"]');
labelsPass.checked = true;
change(labelsPass);
click(document.querySelector('.add-details-btn[data-question-id="q-p2-visible-labels"]'));
const labelsPreview = document.querySelector('#details-for-q-p2-visible-labels .report-preview')?.textContent || '';
assert(labelsPreview.includes(areaLabel('area-7-forms-errors')), 'the forms area collects its checks under one Word report heading');
const errorPass = document.querySelector('input[name="q-p2-error-identification"][value="yes"]');
errorPass.checked = true;
change(errorPass);
click(document.querySelector('.add-details-btn[data-question-id="q-p2-error-identification"]'));
const errorSlot = document.querySelector('#details-for-q-p2-error-identification .report-preview, #details-for-q-p2-error-identification .report-preview-jump');
assert(!!errorSlot && errorSlot.textContent.includes(areaLabel('area-7-forms-errors')), 'preview groups form errors into the same Word report area');
assert(!!errorSlot && !/Images and non-text content/i.test(errorSlot.textContent), 'preview grouping follows Word report areas rather than checklist headings');
const pdfFail = document.querySelector('input[name="q-p5-pdf-accessible"][value="no"]');
pdfFail.checked = true;
change(pdfFail);
const pdfBox = document.getElementById('details-for-q-p5-pdf-accessible');
click(pdfBox.querySelector('.page-tag[data-page-id="search"]'));
const pdfRecommendation = pdfBox.querySelector('[data-input-key="recommendation"]');
pdfRecommendation.value = 'Review downloadable documents through the separate document-remediation process.';
input(pdfRecommendation);
const pdfSlot = pdfBox.querySelector('.report-preview, .report-preview-jump');
assert(!!pdfSlot && pdfSlot.textContent.includes(areaLabel('area-11-media-documents')), 'the document checks report under the media and documents area');
assert(!pdfBox.querySelector('[data-input-key="recommendationCoverage"]'), 'coverage notes are not offered as a new-entry field');

// Linear failure path.
const failRadio = document.querySelector('input[name="q-p2-keyboard-access"][value="no"]');
failRadio.checked = true;
change(failRadio);
const failBox = document.getElementById('details-for-q-p2-keyboard-access');
assert(failBox && !failBox.classList.contains('is-hidden'), 'a failing answer reveals the evidence area');
assert(failBox.querySelector('.report-preview'), 'the report editor shows a live preview');
assert(failBox.querySelector('.linear-evidence-editor').classList.contains('is-fail'), 'a failing answer switches the linear editor to failure fields');
assert(!failBox.querySelector('[data-input-key="failSummary"]'), 'the failure editor does not show a redundant issue summary field');
assert(failBox.querySelector('[data-input-key="impact"]'), 'the failure editor has a user impact field');
assert(!failBox.querySelector('[data-input-key="expected"]'), 'the failure editor does not show an expected behaviour field by default');
assert(!failBox.querySelector('[data-input-key="screenshotCaption"]'), 'the failure editor does not show a screenshot caption field by default');
assert(!failBox.querySelector('[data-input-key="recommendationCoverage"]'), 'the failure editor does not show follow-up coverage by default');
assert(failBox.querySelector('.linear-screenshot-panel #image-uploader-for-q-p2-keyboard-access') && !document.getElementById('image-uploader-for-q-p2-keyboard-access').classList.contains('is-hidden'), 'a failing criterion shows screenshot evidence high in the editor');
const checklistPasteBox = failBox.querySelector('.linear-screenshot-panel .paste-box-checklist');
assert(checklistPasteBox && checklistPasteBox.getAttribute('contenteditable') !== 'true', 'linear screenshot entry uses the focusable paste target pattern from the evidence modal');
assert(!!checklistPasteBox.querySelector('button.browse-btn-checklist'), 'linear screenshot entry matches the evidence modal paste and browse copy');
assert(!failBox.querySelector('.linear-screenshot-panel .screenshot-body > label')?.classList.contains('visually-hidden'), 'linear screenshot panels preserve the normal uploader heading');
assert(!failBox.querySelector('.linear-screenshot-panel .screenshot-body > .field-hint')?.classList.contains('is-hidden'), 'linear screenshot panels preserve the normal uploader hint');
assert(checklistPasteBox.getAttribute('aria-labelledby') === 'screenshot-label-q-p2-keyboard-access', 'linear screenshot paste target is labelled by the normal uploader heading');
assert(failBox.querySelectorAll('.page-tag').length === 3, 'a failing answer shows sample pages plus Site-wide tagging');
let siteWideTag = failBox.querySelector('.page-tag[data-page-id="site-wide"]');
siteWideTag.focus();
click(siteWideTag);
assert(JSON.stringify(stored().checklist['q-p2-keyboard-access'].pages) === JSON.stringify(['site-wide']), 'Site-wide is stored alone for a failing criterion');
assert(failBox.querySelector('.page-tag[data-page-id="site-wide"]').getAttribute('aria-pressed') === 'true', 'Site-wide appears selected in the page picker');
assert(document.activeElement === failBox.querySelector('.page-tag[data-page-id="site-wide"]'), 'page picker keeps focus on the activated Site-wide tag after refresh');
let searchTag = failBox.querySelector('.page-tag[data-page-id="search"]');
searchTag.focus();
click(searchTag);
assert(JSON.stringify(stored().checklist['q-p2-keyboard-access'].pages) === JSON.stringify(['search']), 'selecting an individual page clears Site-wide');
assert(document.activeElement === failBox.querySelector('.page-tag[data-page-id="search"]'), 'page picker keeps focus on the activated sampled-page tag after refresh');
let detailsTag = failBox.querySelector('.page-tag[data-page-id="details"]');
detailsTag.focus();
click(detailsTag);
assert(JSON.stringify(stored().checklist['q-p2-keyboard-access'].pages) === JSON.stringify(['search', 'details']), 'selecting every sample page preserves the individual failure page ids');
assert(document.activeElement === failBox.querySelector('.page-tag[data-page-id="details"]'), 'page picker keeps focus on the activated page tag when all pages are selected');
const observed = failBox.querySelector('[data-input-key="observed"]');
const impact = failBox.querySelector('[data-input-key="impact"]');
const browserNote = failBox.querySelector('[data-input-key="browserNote"]');
const recommendation = failBox.querySelector('[data-input-key="recommendation"]');
const browserChecks = Array.from(failBox.querySelectorAll('.evidence-browser-cb'));
assert(browserChecks.length === 3, 'browser-impact controls appear for keyboard interaction failures');
impact.value = 'Keyboard and screen reader users cannot apply the filter independently.';
input(impact);
observed.value = 'The search filter chip receives focus but Space does not activate it.';
input(observed);
browserNote.value = 'This occurred in Chrome, Edge and Firefox.';
input(browserNote);
recommendation.value = 'Ensure the chip is implemented as a native button with a visible pressed state.';
input(recommendation);
browserChecks.forEach(cb => { cb.checked = true; change(cb); });
assert(stored().checklist['q-p2-keyboard-access'].impact === impact.value, 'failure user impact is persisted');
assert(stored().checklist['q-p2-keyboard-access'].observed === observed.value, 'observed behaviour is persisted');
assert(stored().checklist['q-p2-keyboard-access'].recommendation === recommendation.value, 'recommended fix is persisted');
assert(stored().checklist['q-p2-keyboard-access'].browserIssues.length === 3, 'browser impact checkboxes persist selected browsers');
assert(!!failBox.querySelector('.evidence-cue'), 'the recommendation field cues that a follow-up suggestion will be made');
assert(!document.querySelector('.followup-suggestions'), 'suggestions are no longer repeated inline in the follow-up section');
assert(!!document.querySelector('.follow-up-manager .fu-organise'), 'follow-up section opens a compact follow-up organiser');
const materialisedAction = stored().followUpItems.find(it => /Ensure the chip is implemented/i.test(it.text));
assert(!!materialisedAction, 'a failing recommendation becomes its own follow-up action without being added by hand');
assert((materialisedAction?.sourceRecommendations || []).includes('q-p2-keyboard-access'), 'the materialised follow-up action records its source criterion');
assert(Array.isArray(materialisedAction?.pages) && materialisedAction.pages.includes('search') && materialisedAction.pages.includes('details'), 'the materialised follow-up action carries the pages of the failing check');
click(document.querySelector('.follow-up-manager .fu-organise'));
let organiser = document.querySelector('.followup-organiser-overlay');
assert(!!organiser && !!organiser.querySelector('#followup-organiser-title'), 'follow-up organiser opens as a modal dialog');
assert(!organiser.querySelector('.followup-source-list, .fu-suggestion-add'), 'the organiser carries no separate list of sources to add by hand');
assert(/Ensure the chip is implemented/i.test(organiser.textContent), 'the materialised follow-up action is editable in the organiser');
assert(/Keyboard access and focus/i.test(organiser.textContent) || /Keyboard Navigation/i.test(organiser.textContent), 'the follow-up action names the source criterion behind it');
click(organiser.querySelector('[data-act="close"]'));
// The next block pins the structured-paragraph layout, so switch the
// global style away from the joined-prose default first.
const structuredSelect = document.getElementById('report-text-style');
assert(structuredSelect?.value === 'prose', 'report style defaults to joined prose before any choice is made');
structuredSelect.value = 'structured';
change(structuredSelect);
const failPreview = failBox.querySelector('.report-preview').textContent;
assert(failPreview.includes(areaLabel('area-5-keyboard-focus')), 'failure preview names the keyboard Word report area');
assert(/Keyboard and screen reader users/i.test(failPreview), 'the preview reflects failure detail text');
assert(orderedIn(failPreview, observed.value, recommendation.value), 'the preview prints the recommended fix after the failure text, as the report does');
const printSwitch = failBox.querySelector('.linear-print-switch input');
assert(printSwitch.checked && !failBox.querySelector('.linear-print-preview').hidden, 'the failed check shows its report preview by default');
printSwitch.click();
assert(failBox.querySelector('.linear-print-preview').hidden, 'the preview switch hides the printed preview');
printSwitch.click();
assert(!failBox.querySelector('.linear-print-preview').hidden, 'the preview switch reveals the printed preview');
assert(orderedIn(failPreview, observed.value, browserNote.value), 'browser/tool note appears after the observed evidence in the preview');
const failPreviewParagraphs = Array.from(failBox.querySelectorAll('.report-preview-entry > p')).map(p => p.textContent.trim());
const browserPhraseIndex = failPreviewParagraphs.indexOf(CONTRACT.browser.prose.allObserved);
const browserNoteIndex = failPreviewParagraphs.indexOf('This occurred in Chrome, Edge and Firefox.');
assert(browserPhraseIndex >= 0 && browserNoteIndex === browserPhraseIndex + 1, 'structured preview keeps browser impact and browser note as separate generator-aligned paragraphs');
const failEntryChildren = Array.from(failBox.querySelectorAll('.report-preview-entry > *'));
const failNoteIndex = failEntryChildren.findIndex(el => /This occurred in Chrome/.test(el.textContent));
const failFigureIndex = failEntryChildren.findIndex(el => el.matches('figure.report-preview-screenshot'));
assert(failNoteIndex >= 0 && failFigureIndex > failNoteIndex, 'manual screenshot preview appears after the criterion evidence text');
assert(failBox.querySelector('.report-preview-screenshot img')?.getAttribute('src')?.startsWith('data:image/png'), 'manual screenshot preview renders the attached image with the answer body');
// The screenshot belongs to the answer it was captured for, so it renders
// inside that entry rather than as a line of metadata above every entry.
const topPreviewLines = Array.from(failBox.querySelectorAll('.report-preview > p')).map(el => el.textContent).join(' ');
assert(!/Screenshot attached/i.test(topPreviewLines), 'manual screenshot preview is not shown as detached top metadata');
assert(!!failBox.querySelector('.report-preview-entry .report-preview-screenshot'), 'manual screenshot preview renders inside the answer entry it belongs to');
assert(!/Joined prose|Structured paragraph/i.test(topPreviewLines), 'the preview shows the report text rather than restating the chosen writing style');
// ---- the summary, closed and in its editor ----
// With the editor closed the summary is a plain field and the way into the
// editor; the list to cover lives in the editor, in a window big enough for a
// many-paragraph section.
const summaryTextarea = document.getElementById('s-summary-text');
assert(!document.querySelector('#linear-mode-container .summary-helper'), 'the closed summary carries no list to cover');
const linearSummaryOpener = document.querySelector('#linear-mode-container .summary-writing-workspace .summary-editor-open-btn');
assert(!!linearSummaryOpener, 'linear mode offers a summary editor button beside the summary textarea');
linearSummaryOpener.focus();
click(linearSummaryOpener);
let summaryEditor = document.querySelector('.summary-editor-overlay');
assert(!!summaryEditor && summaryEditor.getAttribute('role') === 'dialog' && summaryEditor.getAttribute('aria-modal') === 'true', 'the summary editor opens as a modal dialog');
assert(document.activeElement === summaryEditor.querySelector('#summary-editor-text'), 'the summary editor puts focus in the editor');
assert(summaryEditor.querySelector('#summary-editor-text').value === summaryTextarea.value, 'the summary editor opens on the text already written');
const summaryHelper = summaryEditor.querySelector('.summary-helper');
assert(summaryHelper && summaryHelper.textContent.includes(areaLabel('area-5-keyboard-focus')), 'summary helper lists current criterion failures in report order');
assert(!!summaryHelper.querySelector('.summary-helper-row.is-current .summary-helper-snippet'), 'summary helper includes a concise failure evidence snippet on the current issue');
assert(summaryHelper.textContent.includes(areaLabel('area-11-media-documents')), 'summary helper carries every failing area, now that each check has one');
assert(!!summaryHelper.querySelector('.summary-helper-row.is-current'), 'summary helper presents a current issue to consider');
assert(!!summaryHelper.querySelector('.summary-helper-upcoming'), 'summary helper presents upcoming issues without requiring document scanning');
assert(!summaryHelper.querySelector('.review-fix-btn'), 'summary helper omits final-review fix actions in the writing context');
assert(!summaryHelper.querySelector('.summary-evidence-jump-btn'), 'the list to cover carries no jump out of the editor by default');
const keyboardSummaryCheck = summaryHelper.querySelector('.summary-coverage-check[data-summary-key="criterion:q-p2-keyboard-access"]');
assert(!!keyboardSummaryCheck, 'summary helper provides a coverage checkbox for each failure');
assert(summaryHelper.querySelector('.summary-helper-row.is-current .summary-coverage-check')?.getAttribute('aria-keyshortcuts') === 'Control+Shift+Enter', 'summary helper exposes the covered shortcut on the current issue');
keyboardSummaryCheck.focus();
keyboardSummaryCheck.checked = true;
change(keyboardSummaryCheck);
assert(stored().summaryCoverage['criterion:q-p2-keyboard-access'] === true, 'summary helper coverage state is persisted');
assert(!!document.querySelector('.summary-helper-row.is-covered .summary-coverage-check[data-summary-key="criterion:q-p2-keyboard-access"]'), 'covered summary helper rows remain visibly marked after refresh');
assert(document.activeElement?.matches('.summary-helper-row.is-current .summary-coverage-check') && summaryHelper.contains(document.activeElement), 'ticking covered moves focus to the checkbox of the row that is now current, inside the same helper');
assert(templatePattern(WC.summaryQueue.covered, 2).test(document.querySelector('.summary-helper-status')?.textContent || ''), 'ticking covered writes a status line naming the covered issue and the next one');
assert(!document.querySelector('.summary-helper-covered')?.open, 'covered summary helper issues are collapsed while uncovered issues remain');
assert(summaryEditor.querySelectorAll('.modal-actions button').length === 1, 'the summary editor offers a single close action');
const editorTextarea = summaryEditor.querySelector('#summary-editor-text');
editorTextarea.value = 'Keyboard access and focus order were the most consistent problems across the sample.';
input(editorTextarea);
assert(stored().checklist['s-summary-text'].details === 'Keyboard access and focus order were the most consistent problems across the sample.', 'summary editor edits persist through the same stored summary');
assert(summaryTextarea.value === editorTextarea.value, 'the inline summary textarea reflects the editor while it is open');
// The mark-covered shortcut is a writing aid, so it must reach the writer
// wherever the writing happens.
const editorShortcutKey = summaryEditor.querySelector('.summary-helper-row.is-current .summary-coverage-check')?.dataset.summaryKey;
editorTextarea.focus();
editorTextarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }));
assert(!!editorShortcutKey && stored().summaryCoverage[editorShortcutKey] === true, 'Ctrl+Shift+Enter marks the current issue covered from inside the summary editor');
assert(document.activeElement === editorTextarea, 'the summary editor keeps focus in the editor after the shortcut');
assert((document.querySelector('.summary-helper-status')?.textContent || '').includes(WC.summaryQueue.coveredByShortcut), 'summary shortcut confirmation appears locally when relevant');
const editorCoverageCheck = summaryEditor.querySelector('.summary-helper .summary-coverage-check');
const editorCoverageKey = editorCoverageCheck.dataset.summaryKey;
editorCoverageCheck.checked = true;
change(editorCoverageCheck);
assert(stored().summaryCoverage[editorCoverageKey] === true, 'the coverage checkboxes work inside the summary editor');
// The jump back to the evidence is one workspace setting, off by default.
click(summaryEditor.querySelector('[data-act="close"]'));
function setSummaryJumps(on) {
	openSettingsPage(document, 'screen');
	const box = document.querySelector('.linear-workspace-component-toggle[value="summaryJumps"]');
	if (box.checked !== on) box.click();
	closeSettings(document);
}
setSummaryJumps(true);
click(linearSummaryOpener);
summaryEditor = document.querySelector('.summary-editor-overlay');
const editorJump = summaryEditor.querySelector('.summary-evidence-jump-btn');
assert(!!editorJump, 'with the setting on, an item to cover offers a jump back to the source evidence');
assert(templatePattern(WC.summaryQueue.jumpClosingEditor, 1).test(editorJump.getAttribute('aria-label') || ''), 'the editor names the consequence of jumping to evidence');
click(editorJump);
assert(!document.querySelector('.summary-editor-overlay'), 'going to evidence closes the summary editor');
assert(!!document.querySelector('.review-jump-target'), 'going to evidence from the summary editor highlights the source evidence');
assert(document.querySelector('.review-jump-target')?.contains(document.activeElement), 'going to evidence lands focus inside the highlighted evidence');
setSummaryJumps(false);
// Escape closes and hands focus back to the control that opened the editor.
linearSummaryOpener.focus();
click(linearSummaryOpener);
summaryEditor = document.querySelector('.summary-editor-overlay');
document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
assert(!document.querySelector('.summary-editor-overlay'), 'Escape closes the summary editor');
assert(document.activeElement === linearSummaryOpener, 'closing the summary editor returns focus to the control that opened it');
click(linearSummaryOpener);
click(document.querySelector('.summary-editor-overlay [data-act="close"]'));
assert(!document.querySelector('.summary-editor-overlay') && document.activeElement === linearSummaryOpener, 'the Close action closes the summary editor and returns focus');
const summaryEditorCSS = fs.readFileSync(path.join(ROOT, 'app', 'style.css'), 'utf8');
const sheetBlock = /\.modal\.sheet\s*\{([^}]*)\}/.exec(summaryEditorCSS)?.[1] || '';
// A long section is written at full page size, so the dialog is a working
// sheet: the whole viewport apart from the gutter that keeps the scrim
// visible on every edge. jsdom cannot lay it out, so the sheet rule is read;
// tests/js/smoke_wide_layout.js measures it.
click(linearSummaryOpener);
const summarySheet = document.querySelector('.summary-editor-overlay .modal');
assert(!!summarySheet && summarySheet.classList.contains('sheet') && /width:\s*calc\(100% - [\d.]+rem\)/.test(sheetBlock), 'the summary editor fills the page width less a scrim gutter');
click(document.querySelector('.summary-editor-overlay [data-act="close"]'));
assert(/height:\s*calc\(100% - [\d.]+rem\)/.test(sheetBlock) && /max-height:\s*calc\(100% - [\d.]+rem\)/.test(sheetBlock), 'the summary editor fills the page height less a scrim gutter');
assert(/max-width:\s*none/.test(sheetBlock), 'the summary editor drops the narrow modal width cap');
assert(/\.summary-editor-modal \.summary-editor-text\s*\{[^}]*min-height:\s*min\(58vh, 32rem\)/.test(summaryEditorCSS), 'the summary editor textarea starts tall');
assert(/\.summary-editor-modal \.summary-editor-layout\s*\{[^}]*align-items:\s*stretch/.test(summaryEditorCSS), 'the summary editor columns stretch to the full dialog height');
assert(/@media \(max-width: 64rem\) \{[\s\S]*?\.summary-editor-modal \.summary-editor-layout \{[^}]*grid-template-columns: minmax\(0, 1fr\);/.test(summaryEditorCSS), 'the summary editor columns stack below the wide breakpoint');
const coveredFailRadio = document.querySelector('input[name="q-p2-tooltips"][value="no"]');
coveredFailRadio.checked = true;
change(coveredFailRadio);
const coveredBox = document.getElementById('details-for-q-p2-tooltips');
const coverageNote = coveredBox.querySelector('[data-input-key="recommendationCoverage"]');
assert(!coverageNote, 'legacy recommendation coverage notes are not exposed in the linear editor');
click(coveredBox.querySelector('.linear-add-field-toggle'));
const coveredChooser = document.querySelector('.linear-field-modal-overlay');
assert(!/legacy/i.test(coveredChooser?.textContent || ''), 'legacy preserved fields are not offered in the add/remove field chooser');
click(coveredChooser.querySelector('[data-act="cancel"]'));
assert(stored().checklist['q-p2-tooltips'].recommendationCoverage === 'Covered by the follow-up action for rebuilding the shared tooltip component.', 'legacy recommendation coverage notes remain stored but inert');
assert(!/covered by another follow-up item/i.test((coveredBox.querySelector('.report-preview, .report-preview-jump') || {}).textContent || ''), 'legacy coverage notes are omitted from the report preview');

click(document.querySelector('.follow-up-manager .fu-organise'));
organiser = document.querySelector('.followup-organiser-overlay');
assert(!organiser.querySelector('.page-tag, .fu-pages'), 'the organiser asks nothing about which pages a follow-up action applies to');
click(organiser.querySelector('.followup-add-blank'));
organiser = document.querySelector('.followup-organiser-overlay');
let rows = Array.from(organiser.querySelectorAll('.followup-action-card'));
let manualRow = rows[rows.length - 1];
const manualAction = manualRow.querySelector('.fu-text');
manualAction.value = 'Rebuild shared interaction components.';
input(manualAction);
click(organiser.querySelector('[data-act="close"]'));
const errorLocationFail = document.querySelector('input[name="q-p2-error-location"][value="no"]');
errorLocationFail.checked = true;
change(errorLocationFail);
const errorLocationBox = document.getElementById('details-for-q-p2-error-location');
click(errorLocationBox.querySelector('.page-tag[data-page-id="search"]'));
const errorLocationObserved = errorLocationBox.querySelector('[data-input-key="observed"]');
errorLocationObserved.value = 'The error state is only shown at the top of the form.';
input(errorLocationObserved);
const errorLocationRecommendation = errorLocationBox.querySelector('[data-input-key="recommendation"]');
errorLocationRecommendation.value = 'Update the shared form pattern so errors identify the affected field.';
input(errorLocationRecommendation);
const errorLocationAction = stored().followUpItems.find(it => /Update the shared form pattern/i.test(it.text));
assert(!!errorLocationAction && (errorLocationAction.sourceRecommendations || []).includes('q-p2-error-location'),
	'a second failing recommendation materialises as its own follow-up action');
assert(JSON.stringify(errorLocationAction?.pages) === JSON.stringify(['search']), 'the second follow-up action carries its own source pages');
click(document.querySelector('.follow-up-manager .fu-organise'));
organiser = document.querySelector('.followup-organiser-overlay');
const mergeTargetCard = Array.from(organiser.querySelectorAll('.followup-action-card')).find(card => card.textContent.includes('Rebuild shared interaction components'));
const mergeSourceCard = Array.from(organiser.querySelectorAll('.followup-action-card')).find(card => card.querySelector('.fu-text')?.value.includes('Update the shared form pattern'));
assert(!!mergeTargetCard && !!mergeSourceCard, 'both follow-up actions are listed in the organiser');
mergeSourceCard.querySelector('.followup-action-check').checked = true;
change(mergeSourceCard.querySelector('.followup-action-check'));
assert(stored().followUpItems.some(it => /Update the shared form pattern/i.test(it.text)), 'selecting a follow-up action merges nothing on its own');
organiser.querySelector('.followup-merge-target').value = mergeTargetCard.dataset.i;
click(organiser.querySelector('.followup-merge-selected'));
const mergedItem = stored().followUpItems.find(it => /Rebuild shared interaction components/i.test(it.text));
assert(mergedItem && /Update the shared form pattern/i.test(mergedItem.text), 'merging keeps both wordings on the follow-up action that stays');
assert(mergedItem && mergedItem.pages.includes('search'), 'merging carries the pages of the follow-up action merged in');
assert(mergedItem && mergedItem.sourceRecommendations.includes('q-p2-error-location'), 'merging records the source criterion on the follow-up action that stays');
assert(stored().followUpItems.filter(it => /Update the shared form pattern/i.test(it.text)).length === 1, 'merging leaves no duplicate follow-up action behind');
organiser = document.querySelector('.followup-organiser-overlay');
const attachedChip = organiser.querySelector('.followup-source-detach[data-qid="q-p2-error-location"]')?.closest('.followup-source-chip');
assert(attachedChip && attachedChip.textContent.includes(WC.followUpOrganiser.detach), 'attached source criteria offer Detach');
click(attachedChip.querySelector('.followup-source-detach'));
assert(!stored().followUpItems.find(it => /Rebuild shared interaction components/i.test(it.text))?.sourceRecommendations.includes('q-p2-error-location'), 'detaching a source leaves the checklist recommendation alone');
assert(stored().checklist['q-p2-error-location'].recommendation === 'Update the shared form pattern so errors identify the affected field.', 'detaching a source leaves original criterion recommendation text intact');
assert(stored().followUpItems.some(it => it.text === 'Update the shared form pattern so errors identify the affected field.'), 'a detached source returns as its own follow-up action');
organiser = document.querySelector('.followup-organiser-overlay');
click(organiser.querySelector('[data-act="close"]'));

// A passing answer keeps the card compact; Report detail opens the editor
// for the text the Word report takes.
const passRadio = document.querySelector('input[name="q-p2-keyboard-trap"][value="yes"]');
passRadio.checked = true;
change(passRadio);
const passBox = document.getElementById('details-for-q-p2-keyboard-trap');
assert(passBox && passBox.classList.contains('is-hidden'), 'a passing answer leaves the report editor closed');
click(document.querySelector('.add-details-btn[data-question-id="q-p2-keyboard-trap"]'));
assert(!passBox.classList.contains('is-hidden'), 'Report detail opens the report editor for a passing answer');
assert(passBox.querySelector('.linear-evidence-editor').classList.contains('is-pass'), 'a passing answer switches the linear editor to pass fields');
const passScopePanel = passBox.querySelector('.linear-optional-panel[data-optional-key="passScope"]');
assert(passScopePanel && !passScopePanel.classList.contains('is-open'), 'the pass editor hides what-was-checked by default');
const addFieldToggle = passBox.querySelector('.linear-add-field-toggle');
click(addFieldToggle);
const addFieldModal = document.querySelector('.linear-field-modal-overlay');
assert(addFieldModal && !addFieldModal.classList.contains('is-hidden'), 'the pass editor opens an add-field modal chooser');
const passScopeChoice = addFieldModal.querySelector('.linear-field-modal-choice[value="passScope"]');
passScopeChoice.checked = true;
click(addFieldModal.querySelector('[data-act="add"]'));
assert(passScopePanel.classList.contains('is-open'), 'choosing a field reveals that optional panel');
assert(passBox.querySelector('[data-input-key="passScope"]'), 'the pass editor can add what-was-checked on request');
const passScopeInput = passBox.querySelector('[data-input-key="passScope"]');
passScopeInput.value = 'Search controls in the header.';
input(passScopeInput);
const currentSharedPreview = () => passBox.querySelector('.report-preview');
assert(/Search controls in the header/i.test(currentSharedPreview()?.textContent || ''), 'enabled optional pass fields appear in the shared preview');
assert(!!currentSharedPreview() && !failBox.querySelector('.report-preview-jump'), 'the pass preview has its own destination and the failed check shows its own printed wording');
click(addFieldToggle);
const removeFieldModal = document.querySelector('.linear-field-modal-overlay');
const removePassScopeChoice = removeFieldModal.querySelector('.linear-field-modal-choice[value="passScope"]');
assert(removePassScopeChoice.checked, 'added optional fields are checked when the chooser is reopened');
removePassScopeChoice.checked = false;
click(removeFieldModal.querySelector('[data-act="add"]'));
assert(!passScopePanel.classList.contains('is-open'), 'unticking a field hides that optional panel');
assert(stored().checklist['q-p2-keyboard-trap'].passScope === 'Search controls in the header.', 'hidden optional field text remains stored');
assert(stored().checklist['q-p2-keyboard-trap'].optionalFields.passScope === false, 'hidden optional fields are marked as disabled');
assert(!/Search controls in the header/i.test(currentSharedPreview()?.textContent || ''), 'disabled optional pass fields are omitted from the shared preview');
assert(passBox.querySelector('[data-input-key="passResult"]'), 'the pass editor has a report wording field');
assert(passBox.querySelector('[data-input-key="reportText"]'), 'the pass editor has a primary report wording field');
assert(!passBox.querySelector('.linear-evidence-editor').classList.contains('is-fail'), 'the pass editor does not use the failure layout');
assert(!passBox.querySelector('.page-tag'), 'the pass editor does not show page tags');
assert(!!passBox.querySelector('.report-preview-slot'), 'the preview sits in a separate slot alongside the fields');
assert((currentSharedPreview()?.textContent || '').includes(COMPLETION_MARKER), 'passing answers without report text preview the Word-report completion marker');
const passResult = passBox.querySelector('[data-input-key="passResult"]');
passResult.value = 'No keyboard traps were found on the sample pages.';
input(passResult);
assert(stored().checklist['q-p2-keyboard-trap'].passResult === passResult.value, 'pass result is persisted');
assert(/No keyboard traps were found/i.test(currentSharedPreview()?.textContent || ''), 'the shared preview reflects pass result text');
const primaryReportText = passBox.querySelector('[data-input-key="reportText"]');
primaryReportText.value = 'Keyboard trap testing passed in the sampled workflows.';
input(primaryReportText);
assert(stored().checklist['q-p2-keyboard-trap'].reportText === primaryReportText.value, 'primary report wording is persisted separately from legacy structured fields');
assert(/Keyboard trap testing passed in the sampled workflows/i.test(currentSharedPreview()?.textContent || ''), 'primary report wording drives the shared preview when present');
assert(!/No keyboard traps were found/i.test(currentSharedPreview()?.textContent || ''), 'primary report wording takes precedence over legacy pass wording');
// The preset lives on Settings › Audit screen, so each change opens it and
// chooses.
function setWorkspacePreset(value) {
	openSettingsPage(document, 'screen');
	const select = document.getElementById('field-preset');
	select.value = value;
	change(select);
	assert(window.localStorage.getItem('a11yLinearWorkspacePreset') === value, 'choosing a preset stores it at once');
	closeSettings(document);
}
setWorkspacePreset('barebones');
assert(window.localStorage.getItem('a11yLinearWorkspacePreset') === 'barebones', 'Linear workspace preset is persisted outside the audit export');
assert(!document.querySelector('#details-for-q-p2-keyboard-trap .linear-preview-module'), 'Barebones does not render the Word preview module');
// A module holding text stays shown whatever the preset, so the card never
// hides wording the preview and the report can print.
assert(document.querySelector('#details-for-q-p2-keyboard-trap .linear-optional-panel[data-optional-key="passResult"]')?.classList.contains('is-open'), 'Barebones keeps a structured module shown while it holds text');
assert(!document.querySelector('#details-for-q-p2-keyboard-trap .linear-optional-panel[data-optional-key="passCaveat"]')?.classList.contains('is-open'), 'Barebones hides structured modules without text');
assert(stored().checklist['q-p2-keyboard-trap'].passResult === 'No keyboard traps were found on the sample pages.', 'Barebones does not delete hidden structured module values');
assert(!document.querySelector('#details-for-q-p2-keyboard-access .page-picker'), 'Barebones does not show found-on-page controls');
assert(!document.querySelector('#details-for-q-p2-keyboard-access .linear-add-field-toggle'), 'Barebones does not show add/remove module controls');
assert(!!document.querySelector('#details-for-q-p2-keyboard-access [data-input-key="reportText"]')?.closest('label'), 'Barebones labels the primary report text field as Answer');
assert(!!document.querySelector('#details-for-q-p2-keyboard-access [data-input-key="recommendation"]')?.closest('label'), 'Barebones keeps the follow-up action field for failures');
assert(document.querySelector('#linear-mode-container')?.dataset.linearShowSummaryHelper === 'false', 'Barebones disables the final summary helper');
click(document.querySelector('.follow-up-manager .fu-organise'));
let barebonesOrganiser = document.querySelector('.followup-organiser-overlay');
assert(!barebonesOrganiser.querySelector('.fu-pages, .page-tag'), 'no preset offers page tagging for follow-up actions');
click(barebonesOrganiser.querySelector('[data-act="close"]'));
setWorkspacePreset('balanced');
const balancedPreview = document.querySelector('#details-for-q-p2-keyboard-trap .linear-preview-module');
assert(!!balancedPreview && !balancedPreview.open, 'Balanced renders the preview module as a closed disclosure');
openSettingsPage(document, 'screen');
assert(Array.from(document.querySelectorAll('.linear-workspace-component-toggle')).some(cb => cb.value === 'preview'), 'Linear workspace settings exposes individual component toggles');
assert(!Array.from(document.querySelectorAll('.linear-workspace-component-toggle')).some(cb => cb.value === 'followupPageScope'), 'Linear workspace settings no longer offers follow-up page tagging');
assert(Array.from(document.querySelectorAll('.linear-workspace-component-toggle')).some(cb => cb.value === 'followupStructured'), 'Linear workspace settings exposes structured follow-up mode as a component toggle');
['preview', 'followupStructured'].forEach(key => document.querySelector(`.linear-workspace-component-toggle[value="${key}"]`).click());
closeSettings(document);
assert(JSON.parse(window.localStorage.getItem('a11yLinearWorkspaceSettings') || '{}').preview === false, 'Linear workspace component overrides are persisted outside the audit export');
assert(JSON.parse(window.localStorage.getItem('a11yLinearWorkspaceSettings') || '{}').followupStructured === false, 'Structured follow-up override is persisted outside the audit export');
assert(!document.querySelector('#details-for-q-p2-keyboard-trap .linear-preview-module'), 'Custom Linear settings can hide the Word preview component');
assert(!('preview' in stored()), 'Linear workspace component settings are not stored in exported audit data');
const plainRows = document.querySelectorAll('.follow-up-manager .followup-plain-row');
assert(plainRows.length === stored().followUpItems.length, 'Turning structured follow-up off shows one plain field per follow-up action');
assert(!document.querySelector('.follow-up-manager .fu-organise'), 'Turning structured follow-up off hides the organiser button');
const plainFirstRow = plainRows[0];
assert(!plainFirstRow.querySelector('fieldset, .fu-page-check'), 'plain follow-up rows ask nothing about pages');
const plainPagesBefore = JSON.stringify(stored().followUpItems[0].pages);
const plainText = plainFirstRow.querySelector('.fu-text');
plainText.value = 'Improve heading structure';
input(plainText);
assert(stored().followUpItems[0].text === 'Improve heading structure', 'plain follow-up editing writes the follow-up action text');
assert(JSON.stringify(stored().followUpItems[0].pages) === plainPagesBefore, 'plain follow-up editing keeps the page assignments on the follow-up action');
assert(stored().followUpItems.length === plainRows.length, 'plain follow-up editing does not rebuild the follow-up action list');
setWorkspacePreset('balanced');
assert(window.localStorage.getItem('a11yLinearWorkspaceSettings') === null, 'Changing preset resets custom Linear component overrides');
setWorkspacePreset('full');
assert(document.querySelector('#details-for-q-p2-keyboard-access .linear-optional-panel[data-optional-key="structuredDraft"]')?.classList.contains('is-open'), 'Full helper opens structured drafting helper modules');
setWorkspacePreset('balanced');

// N/A path.
const naRadio = document.querySelector('input[name="q-p2-drag"][value="na"]');
naRadio.checked = true;
change(naRadio);
const naBox = document.getElementById('details-for-q-p2-drag');
assert(naBox && naBox.classList.contains('is-hidden'), 'an N/A answer leaves Report detail closed');
click(document.querySelector('.add-details-btn[data-question-id="q-p2-drag"]'));
assert(!naBox.classList.contains('is-hidden'), 'Report detail opens the evidence area for an N/A reason');
assert(naBox.classList.contains('is-na-answer'), 'an N/A answer switches the details area to N/A-only mode');
assert(naBox.querySelector('.linear-evidence-editor').classList.contains('is-na'), 'N/A answers switch the linear editor to N/A mode');
assert(!naBox.querySelector('.page-tag'), 'the N/A editor does not show page tags');
assert(!naBox.querySelector('[data-input-key="naScope"]'), 'the N/A editor does not show scope checked by default');
assert(naBox.querySelector('.report-preview').textContent.includes(COMPLETION_MARKER), 'N/A answers without a reason preview the Word-report completion marker');
const insertExampleSource = functionSource('handleInsertExampleClick');
assert(insertExampleSource.length > 0, 'the Insert example wording handler is found in the Workbench source');
assert(/document\.execCommand\('insertText', false, example\)/.test(insertExampleSource), 'Insert example wording inserts through the undo-preserving insertText command');
assert(!/\bfield\.value = insertExampleTextFor\(/.test(insertExampleSource), 'Insert example wording no longer assigns the field value outright');
const naInsertBtn = naBox.querySelector('.insert-example-btn[data-target-key="naReason"]');
assert(!!naInsertBtn && !naInsertBtn.classList.contains('is-hidden'), 'an empty N/A reason field offers an Insert example wording button');
assert(!(stored().checklist['q-p2-drag'] || {}).naReason, 'the N/A example is not filled in without the explicit insert action');
click(naInsertBtn);
assert(stored().checklist['q-p2-drag'].naReason === WC.naReasons.gestures, 'inserting the N/A example strips the For example prefix and persists like typing');
assert(naBox.querySelector('[data-input-key="naReason"]').value === WC.naReasons.gestures, 'inserting the N/A example fills the visible reason field');
assert(naInsertBtn.classList.contains('is-hidden'), 'the N/A insert button disappears once the reason has content');
const reason = naBox.querySelector('[data-input-key="naReason"]');
reason.value = 'No dragging movement was present in the sampled workflow.';
input(reason);
assert(stored().checklist['q-p2-drag'].naReason === reason.value, 'N/A reason is persisted');

// Example pass wording: offered as a placeholder and an explicit insert action.
const exampleRadio = document.querySelector('input[name="q-p1-links-meaningful"][value="yes"]');
exampleRadio.checked = true;
change(exampleRadio);
const exampleBox = document.getElementById('details-for-q-p1-links-meaningful');
const exampleField = exampleBox.querySelector('[data-input-key="reportText"]');
const linksPassExample = window.FettleReportProse.passText('q-p1-links-meaningful');
assert((exampleField.getAttribute('placeholder') || '') === WC.evidenceFields.example(linksPassExample), 'pass report wording placeholder offers a question-specific example sentence');
const exampleBtn = exampleBox.querySelector('.insert-example-btn[data-target-key="reportText"]');
assert(!!exampleBtn && !exampleBtn.classList.contains('is-hidden'), 'an empty pass report field offers an Insert example wording button');
assert(!(stored().checklist['q-p1-links-meaningful'] || {}).reportText, 'the pass example is not filled in without the explicit insert action');
click(exampleBtn);
assert(exampleField.value === linksPassExample, 'inserting fills the pass field with the example sentence');
assert(stored().checklist['q-p1-links-meaningful'].reportText === linksPassExample, 'inserted pass wording persists through the same path as typing');
assert(stored().checklist['q-p1-links-meaningful'].reportTextProvenance?.source === 'generated'
	&& stored().checklist['q-p1-links-meaningful'].reportTextProvenance?.contentVersion === 1
	&& stored().checklist['q-p1-links-meaningful'].reportTextProvenance?.templateVersion === 1,
	'Insert example wording records generated provenance and both catalogue versions');
exampleField.value = 'Link destinations were clear in the sampled navigation.';
input(exampleField);
assert(stored().checklist['q-p1-links-meaningful'].reportTextProvenance?.source === 'edited', 'changing inserted wording records edited provenance');
assert(exampleBtn.classList.contains('is-hidden'), 'the pass insert button disappears once the field has content');
assert(document.activeElement === exampleField, 'inserting moves focus into the filled report field');
const trapInsertBtn = document.querySelector('#details-for-q-p2-keyboard-trap .insert-example-btn[data-target-key="reportText"]');
assert(!trapInsertBtn || trapInsertBtn.classList.contains('is-hidden'), 'a pass field that already has wording shows no insert button');

// Guided single-question view uses the same saved evidence.
click(document.getElementById('tab-guided'));
assert(document.getElementById('linear-workspace-settings-btn')?.hidden, 'Linear’s header Settings button is hidden in Guided mode, where Guided’s own stands in its place');
const pageScanChip = document.querySelector('.phase-chip[data-stage-id="page-scan"]');
click(pageScanChip);
const pageScanText = document.getElementById('guided-card').textContent;
assert(!/Scan Page scan/.test(pageScanChip.textContent) && !/Scan Page scan/.test(pageScanText), 'guided page scan label is not duplicated as Scan Page scan');
assert(!!document.querySelector('#guided-card .guided-page-scan-layout.is-single-step'), 'guided page scan uses the one-step page workflow layout');
const pageScanStatus = document.querySelector('#guided-card .guided-page-scan-status');
assert(JSON.stringify(pageScanStatus?.querySelector('.guided-page-scan-step-index')?.textContent.match(/\d+/g)) === JSON.stringify(['1', '4'])
	&& pageScanStatus.querySelector('strong')?.textContent === document.querySelector('#guided-card .guided-page-scan-panel')?.getAttribute('aria-label'), 'guided page scan exposes the current step in a compact status line');
assert(!document.querySelector('#guided-card .guided-page-scan-steps'), 'guided page scan no longer renders the tall four-step list in the card');
const currentPageSelect = document.querySelector('#guided-card .guided-automated-page-select');
currentPageSelect.focus();
currentPageSelect.value = 'search';
change(currentPageSelect);
assert(document.activeElement === document.querySelector('#guided-card .guided-automated-page-select'), 'guided current-page select keeps focus after changing page context');
click(document.getElementById('guided-next'));
click(document.getElementById('guided-next'));
click(document.getElementById('guided-next'));
const guidedVisualFail = document.querySelector('#guided-card input[name="vs-q-p1-alttext-exists"][value="no"]');
guidedVisualFail.checked = true;
change(guidedVisualFail);
assert(JSON.stringify(stored().checklist['q-p1-alttext-exists'].pages) === JSON.stringify(['search']), 'guided visual failures default to the current page when first marked as failing');
const guidedVisualPass = document.querySelector('#guided-card input[name="vs-q-p1-alttext-infographic"][value="yes"]');
guidedVisualPass.checked = true;
change(guidedVisualPass);
assert(!stored().checklist['q-p1-alttext-infographic'].pages, 'guided visual passes do not default to the current page');
const guidedVisualNa = document.querySelector('#guided-card input[name="vs-q-p1-alttext-infographic"][value="na"]');
guidedVisualNa.checked = true;
change(guidedVisualNa);
assert(!stored().checklist['q-p1-alttext-infographic'].pages, 'guided visual N/A answers do not default to the current page');
const guidedNaRow = document.querySelector('#guided-card .vs-row[data-question-id="q-p1-alttext-infographic"]');
assert(!!guidedNaRow?.querySelector('.insert-example-btn[data-target-key="passResult"]'), 'guided evidence grids offer the pass insert example button');
const guidedNaInsertBtn = guidedNaRow?.querySelector('.insert-example-btn[data-target-key="naReason"]');
assert(!!guidedNaInsertBtn && !guidedNaInsertBtn.classList.contains('is-hidden'), 'guided evidence grids offer the N/A insert example button');
click(guidedNaInsertBtn);
assert(stored().checklist['q-p1-alttext-infographic'].naReason === WC.naReasons.images, 'guided N/A insert persists the stripped example through the shared checklist state');
assert(guidedNaInsertBtn.classList.contains('is-hidden'), 'the guided N/A insert button disappears once the reason has content');
const keyboardChip = document.querySelector('.phase-chip[data-stage-id="keyboard"]');
click(keyboardChip);
assert(!document.querySelector('#guided-card .guided-overview'), 'guided mode no longer repeats the stage overview inside the card');
assert(!!document.querySelector('.guided-stage-jump .phase-chip[data-stage-id="keyboard"] .phase-chip-status'), 'guided phase chips expose stage progress in the stage-jump disclosure');
assert(document.querySelector('.phase-chip[data-stage-id="keyboard"]').getAttribute('aria-label')?.includes('current stage'), 'the current guided phase chip has an accessible current-state label');
assert(!!document.querySelector('#guided-card .vs-row[data-question-id="q-p2-keyboard-access"]'), 'guided keyboard scan opened');
const guidedObserved = document.getElementById('guided-card').querySelector('.vs-row[data-question-id="q-p2-keyboard-access"] [data-input-key="observed"]');
assert(guidedObserved && guidedObserved.value === observed.value, 'guided scan reads the same observed evidence');
guidedObserved.value = 'Updated from guided scan.';
input(guidedObserved);
assert(stored().checklist['q-p2-keyboard-access'].observed === 'Updated from guided scan.', 'guided evidence edits persist to the same checklist item');
assert(document.getElementById('guided-card').querySelector('.vs-row[data-question-id="q-p2-focus-order"] .vs-fail-extra').classList.contains('is-hidden'), 'guided scan keeps report detail hidden by default for fast testing');
assert(!document.querySelector('#guided-card .guided-report-style-select'), 'guided cards do not repeat the global report style control');
const styleSelect = document.getElementById('report-text-style');
assert(styleSelect?.value === 'structured', 'the setup form report style keeps the structured choice made earlier');
styleSelect.value = 'prose';
change(styleSelect);
assert(stored().preferences.reportTextStyle === 'prose', 'the setup form report style preference is persisted');
let guidedReportDetailToggle = document.querySelector('.guided-report-detail-toggle');
guidedReportDetailToggle.focus();
click(guidedReportDetailToggle);
assert(!document.getElementById('guided-card').querySelector('.vs-row[data-question-id="q-p2-focus-order"] .vs-fail-extra').classList.contains('is-hidden'), 'guided report-detail toggle can show previews throughout the scan');
assert(document.activeElement === document.querySelector('.guided-report-detail-toggle'), 'guided report-detail toggle restores focus to the same control after showing previews');
guidedReportDetailToggle = document.querySelector('.guided-report-detail-toggle');
guidedReportDetailToggle.focus();
click(guidedReportDetailToggle);
assert(stored().preferences.guidedReportDetail === false, 'guided report-detail preference can return to answer-first mode');
assert(document.activeElement === document.querySelector('.guided-report-detail-toggle'), 'guided report-detail toggle restores focus to the same control after hiding previews');

const mobileChip = document.querySelector('.phase-chip[data-stage-id="mobile"]');
click(mobileChip);
assert(document.getElementById('guided-card').classList.contains('guided-focused-question'), 'ordinary guided questions use the focused one-question card');
assert(!!document.querySelector('#guided-card .guided-question-panel'), 'focused guided questions use a centred question panel');
assert(!!document.querySelector('#guided-card fieldset.guided-answer-fieldset legend.guided-question-text'), 'focused guided questions use a semantic fieldset and legend');
assert(!!document.querySelector('#guided-card .guided-report-toolbar'), 'guided report controls are grouped in one aligned toolbar');
const mobilePass = document.querySelector('#guided-card input[name="g-q-p3-ios-zoom"][value="yes"]');
mobilePass.checked = true;
change(mobilePass);
assert(window.JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['q-p3-ios-zoom'].answer === 'yes', 'a focused guided answer is persisted without throwing');
assert(document.querySelector('#guided-card #g-fail-q-p3-ios-zoom').classList.contains('is-hidden'), 'passing focused questions keep report detail hidden initially');
assert(!!document.querySelector('#guided-card .guided-local-detail-toggle'), 'passing focused questions offer a local Show report detail control');
click(document.querySelector('#guided-card .guided-local-detail-toggle'));
assert(!document.querySelector('#guided-card #g-fail-q-p3-ios-zoom').classList.contains('is-hidden'), 'the local Show report detail control reveals the report editor for a passing question');
const mobileFail = document.querySelector('#guided-card input[name="g-q-p3-ios-zoom"][value="no"]');
mobileFail.checked = true;
change(mobileFail);
assert(!document.querySelector('#guided-card #g-fail-q-p3-ios-zoom').classList.contains('is-hidden'), 'failing focused questions reveal report detail automatically');

// Export validation warns when a failure has no evidence and N/A has no reason.
const bareFail = document.querySelector('input[name="q-p2-focus-visible"][value="no"]');
bareFail.checked = true;
change(bareFail);
assert(/required/i.test(document.getElementById('image-uploader-for-q-p2-focus-visible')?.textContent || ''), 'a flagged visual failure labels screenshot evidence as required');
const barePass = document.querySelector('input[name="q-p2-skip-link"][value="yes"]');
barePass.checked = true;
change(barePass);
const bareNa = document.querySelector('input[name="q-p2-time-limits"][value="na"]');
bareNa.checked = true;
change(bareNa);
click(document.getElementById('export-json-btn'));
const modalText = document.querySelector('.validation-list')?.textContent || '';
assert(!!document.querySelector('.final-review-overlay .modal #final-review-title'), 'export opens a final audit review screen');
assert(modalText.includes(WC.finalReview.groups.criterion) && modalText.includes(WC.finalReview.groups.followup), 'export review groups warnings by report area');
assert(!!document.querySelector('.final-review-overlay .review-fix-btn'), 'export review gives warnings a fix action');
assert(modalText.includes(leadOf(WC.finalReview.failureEvidenceMissing)), 'pre-export validation warns about missing failure evidence');
assert(!/linked documents|Documents \(PDFs/i.test(modalText), 'unmapped PDF checks do not produce criterion-text export warnings');
assert(modalText.includes(leadOf(WC.finalReview.pageReferenceMissing)), 'pre-export validation warns about failing checks without page references');
const pageReferenceIssue = Array.from(document.querySelectorAll('.validation-list li')).find(li => (li.textContent || '').includes(leadOf(WC.finalReview.pageReferenceMissing)));
assert(pageReferenceIssue && !/Desktop browser customisation/i.test(pageReferenceIssue.textContent), 'pre-export page-reference validation skips browser customisation');
assert(modalText.includes(leadOf(WC.finalReview.followUpActionMissing)), 'pre-export validation warns about failing checks without a follow-up action');
assert(modalText.includes(leadOf(WC.finalReview.followUpActionMissing)), 'pre-export validation ignores legacy recommendation coverage notes');
assert(modalText.includes(leadOf(WC.finalReview.requiredScreenshotMissing)), 'pre-export validation warns about missing required manual screenshots');
assert(modalText.includes(leadOf(WC.finalReview.passTextMissing)), 'pre-export validation warns about passing checks without narrative');
assert(modalText.includes(leadOf(WC.finalReview.naReasonMissing)), 'pre-export validation warns about missing N/A reasons');
assert(/Keyboard Navigation|Skip to main content|Time Limits/i.test(modalText), 'pre-export validation names affected criteria');
assert(!!document.querySelector('.final-review-overlay .review-detail'), 'pre-export validation can expand affected-item details');
click(document.querySelector('.final-review-overlay .review-fix-btn'));
assert(!document.getElementById('linear-mode-container').classList.contains('is-hidden'), 'review fix action returns to linear mode');
assert(document.activeElement?.closest?.('.checklist-item') || document.activeElement?.closest?.('fieldset'), 'review fix action focuses the relevant audit area');
assert(!!document.querySelector('.review-jump-target'), 'review fix action marks the jumped-to audit area');
assert(/^#/.test(window.location.hash), 'review fix action updates the location hash like an anchor jump');
assert(!document.querySelector('.final-review-overlay'), 'review fix action closes the pre-export review');
click(document.getElementById('tab-guided'));
for (let i = 0; i < 60 && !document.querySelector('#guided-card .guided-review-queue'); i++) {
	click(document.getElementById('guided-next'));
}
assert(!!document.querySelector('#guided-card .guided-review-queue'), 'guided summary shows a final review queue');
assert((document.querySelector('#guided-card .guided-review-queue')?.textContent || '').includes(WC.finalReview.groups.criterion), 'guided final review queue groups report text warnings');
assert(!!document.querySelector('#guided-card .guided-review-queue .review-fix-btn'), 'guided final review queue includes fix actions');
for (let i = 0; i < 30 && !document.querySelector('#guided-card .guided-summary-helper'); i++) {
	click(document.getElementById('guided-next'));
}
assert(!!document.querySelector('#guided-card .guided-summary-helper'), 'guided summary text step includes the summary writing helper');
for (let i = 0; i < 30 && !document.getElementById('g-s-summary-text'); i++) {
	click(document.getElementById('guided-next'));
}
assert(!!document.getElementById('g-s-summary-text'), 'the guided walk reaches the summary field');
const guidedSummaryOpener = document.querySelector('#guided-card .summary-editor-open-btn');
assert(!!guidedSummaryOpener && guidedSummaryOpener.textContent === linearSummaryOpener.textContent, 'guided mode offers the same summary editor button');
click(guidedSummaryOpener);
const guidedSummaryEditor = document.querySelector('.summary-editor-overlay');
assert(!!guidedSummaryEditor && !!guidedSummaryEditor.querySelector('.summary-helper .summary-helper-row'), 'the guided summary editor carries the same list to cover');
const guidedEditorTextarea = guidedSummaryEditor.querySelector('#summary-editor-text');
guidedEditorTextarea.value = 'Guided summary written in the pop-up editor.';
input(guidedEditorTextarea);
assert(stored().checklist['s-summary-text'].details === 'Guided summary written in the pop-up editor.', 'guided summary editor edits persist through the same stored summary');
assert(document.getElementById('g-s-summary-text').value === 'Guided summary written in the pop-up editor.', 'the guided inline textarea reflects the editor');
click(guidedSummaryEditor.querySelector('[data-act="close"]'));
assert(!document.querySelector('.summary-editor-overlay'), 'the guided summary editor closes');
// The Guided summary card shows the list to cover and its key hint, so the
// key works there too. AltGr reaches the page as Ctrl+Alt, so that chord
// must type rather than mark anything.
const guidedShortcutKey = document.querySelector('#guided-card .summary-helper-row.is-current .summary-coverage-check')?.dataset.summaryKey;
const guidedField = document.getElementById('g-s-summary-text');
guidedField.focus();
guidedField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, altKey: true, bubbles: true }));
assert(!!guidedShortcutKey && stored().summaryCoverage?.[guidedShortcutKey] !== true, 'Ctrl+Alt+Enter, which AltGr also sends, marks nothing covered');
guidedField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }));
assert(stored().summaryCoverage[guidedShortcutKey] === true, 'Ctrl+Shift+Enter marks the current issue covered from the Guided summary field');
assert(document.activeElement === guidedField, 'the shortcut keeps focus in the Guided summary field');

// N/A example wording is picked per question, never by bare substring, which
// would let "information" read as a form and "Dragon" as a drag gesture, so
// a reworded question would silently swap category.
click(document.getElementById('tab-linear'));
function naPlaceholderFor(qId) {
	const radio = document.querySelector(`input[name="${qId}"][value="na"]`);
	if (!radio) return null;
	radio.checked = true;
	change(radio);
	const field = document.getElementById(`details-for-${qId}`)?.querySelector('[data-input-key="naReason"]');
	return field ? (field.getAttribute('placeholder') || '') : null;
}
assert(naPlaceholderFor('q-p5-audio-control') === WC.evidenceFields.example(WC.naReasons.media),
	'an audio check offers the audio and video N/A example');
assert(naPlaceholderFor('q-p2-redundant-entry') === WC.evidenceFields.example(WC.naReasons.forms),
	'a form check offers the forms N/A example from its relevant elements, not its wording alone');
assert(naPlaceholderFor('q-p4-dragon-dictation') === WC.evidenceFields.example(WC.naReasons.forms),
	'a Dragon dictation check is not mistaken for a dragging gesture');
assert(naPlaceholderFor('q-p1-alttext-infographic') === WC.evidenceFields.example(WC.naReasons.images),
	'a complex-image check offers the images N/A example');
assert(naPlaceholderFor('q-p3-motion-actuation') === WC.evidenceFields.example(WC.naReasons.motion),
	'a device-motion check offers the moving-content N/A example');
assert(naPlaceholderFor('q-p2-time-limits') === WC.evidenceFields.example(WC.naReasons.timing),
	'a time-limit check offers the time-limit N/A example');
assert(naPlaceholderFor('q-p2-drag') === WC.evidenceFields.example(WC.naReasons.gestures),
	'a dragging check offers the drag N/A example');


// ---- A question pack's restored checks keep their recording surfaces ----
// Browser customisation left the neutral default for the organisation pack
// layer. Booting with a pack that restores it proves the dedicated editor,
// the per-browser storage and the report wording all still work for a check
// a pack carries.
{
	const packDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const packWindow = packDom.window;
	const packDocument = packWindow.document;
	packWindow.scrollIntoView = () => {};
	if (packWindow.HTMLElement) packWindow.HTMLElement.prototype.scrollIntoView = () => {};
	packWindow.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	packWindow.localStorage.setItem('a11yAuditData', JSON.stringify({
		projectDetails: {
			browsers: ['Chrome', 'Edge', 'Firefox'],
			browserVersions: { Chrome: '125', Edge: '125', Firefox: '126' },
			'project-title': 'Pack evidence smoke',
		},
		samplePages: [{ id: 'search', name: 'Search results', url: 'https://example.test/search' }],
		checklist: {},
		findings: [],
		followUpItems: [],
	}));
	packWindow.sessionStorage.setItem('fettleQuestionPackDocuments', JSON.stringify([{
		schema: 'fettle-question-pack',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'evidence-smoke-pack',
		version: 1,
		operations: [{
			op: 'add',
			section: 'p3-magnification',
			after: 'q-p3-text-spacing',
			question: {
				id: 'q-p3-desktop-custom',
				heading: 'Desktop browser customisation',
				text: 'Does the site stay usable when the browser is told to override its fonts and colours?',
				failOn: 'no',
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				needsBrowserConsistencyCheck: true,
				allowBrowserImpact: true,
			},
		}],
	}]));
	packWindow.eval(workbenchCopy);
	packWindow.eval(questionBank);
	packWindow.eval(workbenchProfile);
	packWindow.eval(reportProse);
	packWindow.eval(workbenchUtils);
	packWindow.eval(workbenchQuestionPack);
	packWindow.eval(workbenchEvidence);
	packWindow.eval(auditSchema);
	packWindow.eval(script);
	packDocument.dispatchEvent(new packWindow.Event('DOMContentLoaded'));
	const packClick = el => el.dispatchEvent(new packWindow.Event('click', { bubbles: true }));
	const packChange = el => el.dispatchEvent(new packWindow.Event('change', { bubbles: true }));
	const packInput = el => {
		el.dispatchEvent(new packWindow.Event('input', { bubbles: true }));
		el.dispatchEvent(new packWindow.Event('focusout', { bubbles: true }));
	};
	const packStored = () => JSON.parse(packWindow.localStorage.getItem('a11yAuditData'));
	// The editor sits deeper in the Linear outline than in Guided's, so its
	// headings take a different level in each; a card is read by its heading
	// whatever the level.
	const browserCardHeadings = editor => Array.from(editor.querySelectorAll('.customisation-browser-card'))
		.map(card => (Array.from(card.children).find(el => /^H[1-6]$/.test(el.tagName))?.textContent || '').trim());

	const restored = packDocument.querySelector('input[name="q-p3-desktop-custom"][value="no"]');
	assert(!!restored, 'the pack-restored check renders in the linear checklist');
	restored.checked = true;
	packChange(restored);
	const customBox = packDocument.getElementById('details-for-q-p3-desktop-custom');
	assert(!!customBox && !!customBox.querySelector('.customisation-editor'), 'browser customisation opens a dedicated structured editor');
	assert(!!customBox.querySelector('[data-image-key="customisationBeforeImage"]'), 'browser customisation can capture a before screenshot');
	const customBrowserCards = browserCardHeadings(customBox);
	assert(JSON.stringify(customBrowserCards) === JSON.stringify(['Chrome', 'Firefox', 'Edge']), 'browser customisation editor orders browser findings for the report sequence');
	assert(!customBox.querySelector('[data-input-key="observed"]'), 'browser customisation does not use the generic observed-behaviour field');
	assert(!customBox.querySelector('.page-picker'), 'browser customisation does not ask for affected pages');
	const chromeObservation = customBox.querySelector('.customisation-browser-result-text[data-browser-index="0"]');
	chromeObservation.value = 'The Color Changer extension changed the page background and search box.';
	packInput(chromeObservation);
	assert(packStored().checklist['q-p3-desktop-custom'].browserResults[0].browser === 'Chrome', 'browser customisation stores browser names in browserResults');
	assert(/Color Changer extension/i.test(packStored().checklist['q-p3-desktop-custom'].browserResults[0].text), 'browser customisation stores per-browser observations');
	const customPreview = customBox.querySelector('.report-preview')?.textContent || '';
	assert(/Background colour customisation/i.test(customPreview), 'browser customisation preview follows the report-specific heading');
	const customParagraphs = Array.from(customBox.querySelectorAll('.report-preview-entry > p')).map(p => p.textContent.trim());
	const chromeLabelIndex = customParagraphs.indexOf('Chrome');
	assert(chromeLabelIndex >= 0 && /^The Color Changer extension/.test(customParagraphs[chromeLabelIndex + 1] || ''), 'browser customisation preview prints each browser result under its label, as the report does');

	packClick(packDocument.getElementById('tab-guided'));
	packClick(packDocument.querySelector('.phase-chip[data-stage-id="reflow"]'));
	// The reflow stage shows one question at a time; step forward until the
	// restored check is the current one.
	for (let step = 0; step < 12 && !packDocument.querySelector('#guided-card input[name="g-q-p3-desktop-custom"]'); step += 1) {
		packClick(packDocument.getElementById('guided-next'));
	}
	const guidedCustomFail = packDocument.querySelector('#guided-card input[name="g-q-p3-desktop-custom"][value="no"]');
	assert(!!guidedCustomFail, 'the pack-restored check joins the guided reflow stage');
	guidedCustomFail.checked = true;
	packChange(guidedCustomFail);
	const guidedCustomEditor = packDocument.querySelector('#guided-card .customisation-editor[data-question-id="q-p3-desktop-custom"]');
	assert(!!guidedCustomEditor, 'guided browser customisation uses the dedicated structured editor');
	assert(!packDocument.querySelector('#guided-card #g-fail-q-p3-desktop-custom .evidence-grid'), 'guided browser customisation does not use the generic evidence grid');
	assert(!packDocument.querySelector('#guided-card #g-fail-q-p3-desktop-custom .page-picker'), 'guided browser customisation does not ask for affected pages');
	assert(!!guidedCustomEditor.querySelector('[data-image-key="customisationBeforeImage"]'), 'guided browser customisation can capture the before screenshot');
	const guidedCustomBrowsers = browserCardHeadings(guidedCustomEditor);
	assert(JSON.stringify(guidedCustomBrowsers) === JSON.stringify(['Chrome', 'Firefox', 'Edge']), 'guided browser customisation follows the Linear browser order');
	const guidedChromeObservation = guidedCustomEditor.querySelector('.customisation-browser-result-text[data-browser-index="0"]');
	guidedChromeObservation.value = 'Chrome respected the custom background and form field colours.';
	packInput(guidedChromeObservation);
	assert(/custom background/i.test(packStored().checklist['q-p3-desktop-custom'].browserResults[0].text), 'guided browser customisation stores per-browser observations');
	packWindow.close();
}

console.log(failures ? `\nFAILED (${failures})` : '\nAll evidence-model checks passed');
process.exit(failures ? 1 : 0);
