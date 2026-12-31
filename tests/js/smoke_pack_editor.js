/* Focused smoke — the in-app question pack editor.
   The pure module round-trips drafts losslessly over the
   shared pack format and validates through the same composition the
   products run; the jsdom half opens the editor from the Tools menu,
   builds a pack operation by operation, watches the live validation
   refuse mistakes, and downloads a JSON file the composition module
   accepts — the file, not the editor, stays the source of truth.
   Run: node tests/js/smoke_pack_editor.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchPackEditor = require(path.join(ROOT, 'app', 'workbench-pack-editor.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const AuditQuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
// Question wording lives in the bank, so names are checked against the bank entry.
const bankQuestion = id => Object.values(AuditQuestionBank.checklistConfig).flat()
	.flatMap(entry => (entry && entry.subQuestion ? [entry, entry.subQuestion] : [entry]))
	.find(entry => entry && entry.id === id) || {};
const motion = bankQuestion('q-p3-motion-actuation');
const motionLead = `${motion.heading} – ${String(motion.text).slice(0, 30)}`;

let failures = 0;
function check(condition, message) {
	if (condition) { console.log('  OK ' + message); }
	else { console.error('  FAIL ' + message); failures++; }
}

console.log('Pack editor logic');

// ---- draft round-trip ----

const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'question-packs', 'example-organisation.json'), 'utf8'));
const loaded = WorkbenchPackEditor.draftFromDocument(example);
check(loaded.ok, 'the worked example loads as a draft');
check(JSON.stringify(WorkbenchPackEditor.documentFromDraft(loaded.draft)) === JSON.stringify(example),
	'a loaded draft writes back the identical document');
check(!WorkbenchPackEditor.draftFromDocument({ schema: 'other' }).ok, 'a non-pack document refuses to load');

// ---- validation and preview ----

const validated = WorkbenchPackEditor.validateDraft(loaded.draft);
check(validated.ok && validated.removedQuestionIds.length === 2 && validated.addedQuestionIds.length === 2,
	'the draft validates with its effect summarised');
const gapDraft = {
	id: 'gap', layer: 'organisation', version: 1,
	operations: [{ op: 'remove', questionId: 'q-p3-motion-actuation' }],
};
check(WorkbenchPackEditor.validateDraft(gapDraft).notAssessedCriteria.includes('2.5.4'),
	'the preview names the criteria a removal leaves not assessed');
check(!WorkbenchPackEditor.validateDraft({ id: '', layer: 'organisation', version: 1, operations: [] }).ok,
	'an empty draft is not a valid pack');
const serialised = WorkbenchPackEditor.serialiseDraft(loaded.draft);
check(WorkbenchQuestionPack.composeQuestionPacks([JSON.parse(serialised)]).ok,
	'the serialised file composes over the bank');

// ---- option lists ----

check(!WorkbenchPackEditor.sectionOptions().includes('summary')
	&& !WorkbenchPackEditor.sectionOptions().includes('p1-automated'),
	'workflow-only sections are not offered as add targets');
check(WorkbenchPackEditor.questionOptions().some(group =>
	group.questions.some(option => option.id === 'q-p1-links-underlined' && option.subQuestion)),
	'sub-questions are offered, flagged as such');

// ---- human-readable question names ----

const motionDisplay = WorkbenchPackEditor.questionDisplay('q-p3-motion-actuation');
check(!!motion.heading && motionDisplay.heading === motion.heading && motionDisplay.text === motion.text,
	'a question resolves to the bank heading in force plus its own text');
check(motionDisplay.name.startsWith(motionLead)
	&& !motionDisplay.name.includes('q-p3-motion-actuation'),
	'the display name leads with the heading and question text, without the id');
// The heading is printed once per group in the bank; every question under it
// must still resolve to it, or picker rows below the first would be nameless.
const inheritedHeading = WorkbenchPackEditor.questionDisplay('q-p1-alttext-infographic');
check(!bankQuestion('q-p1-alttext-infographic').heading && !!inheritedHeading.heading && inheritedHeading.heading === bankQuestion('q-p1-alttext-exists').heading,
	'a question under an earlier heading inherits that heading for its name');
check(WorkbenchPackEditor.questionDisplay('q-p1-links-underlined').name === `${bankQuestion('q-p1-links-meaningful').heading} – ${bankQuestion('q-p1-links-underlined').text}`,
	'a sub-question resolves through the same display lookup');
check(WorkbenchPackEditor.questionOptions()
	.flatMap(group => group.questions)
	.every(option => typeof option.name === 'string' && option.name.length > 0),
	'every picker option carries a display name');
const unknown = WorkbenchPackEditor.questionDisplay('qx-not-in-the-bank');
check(!unknown.known && unknown.name === 'qx-not-in-the-bank',
	'an id outside the bank falls back to the id itself');

const removeParts = WorkbenchPackEditor.describeOperationParts({ op: 'remove', questionId: 'q-p3-motion-actuation' });
check(!!removeParts.action
	&& removeParts.name.startsWith(motionLead)
	&& removeParts.id === 'q-p3-motion-actuation',
	'an operation splits into action, question name and the id as separate metadata');
check(WorkbenchPackEditor.describeOperation({ op: 'remove', questionId: 'q-p3-motion-actuation' }).includes(motionLead)
	&& !WorkbenchPackEditor.describeOperation({ op: 'remove', questionId: 'q-p3-motion-actuation' }).includes('q-p3-motion-actuation'),
	'operation descriptions lead with the question name, not the id');
const addParts = WorkbenchPackEditor.describeOperationParts({
	op: 'add',
	section: 'p1-visual',
	after: 'q-p3-motion-actuation',
	question: { id: 'qx-example-company-jargon', heading: 'Plain English', text: 'Is the page free of unexplained jargon?', failOn: 'no' },
});
check(addParts.name === 'Plain English – Is the page free of unexplained jargon?'
	&& addParts.id === 'qx-example-company-jargon'
	&& addParts.detail.includes(motionDisplay.name),
	'an add operation names the new question and the question it follows');

// ---- editor derivations (the pure half of the modal) ----

const addDraft = {
	id: 'example-company', layer: 'organisation', version: 1,
	operations: [{
		op: 'add', section: 'p1-visual',
		question: { id: 'qx-example-company-jargon', heading: 'Plain English', text: 'Is the page free of unexplained jargon?', failOn: 'no' },
	}],
};
check(WorkbenchPackEditor.draftQuestionName(addDraft, 'qx-example-company-jargon') === 'Plain English – Is the page free of unexplained jargon?',
	'a question the draft adds is named from the pending operation');
check(WorkbenchPackEditor.draftQuestionName(addDraft, 'q-p3-motion-actuation').startsWith(motionLead),
	'a bank question is named from the bank');
check(WorkbenchPackEditor.draftQuestionName({}, 'q-p3-motion-actuation').startsWith(motionLead),
	'a draft with no operations still names bank questions');

check(JSON.stringify(WorkbenchPackEditor.slugWords('Plain English: jargon-free?')) === '["plain","english","jargon","free"]',
	'slugWords folds case and punctuation into words');
check(JSON.stringify(WorkbenchPackEditor.slugWords('')) === '[]', 'slugWords gives no words for an empty value');

check(WorkbenchPackEditor.suggestQuestionId({ packId: 'example-company', heading: 'Plain English', text: 'Is the page free of unexplained jargon?' })
	=== 'qx-example-company-plain-english-page',
	'a suggested id drops stopwords and caps the wording at three words');
check(WorkbenchPackEditor.suggestQuestionId({ packId: '', heading: '', text: 'Is the page free of jargon?' }) === 'qx-pack-page-free-jargon',
	'a blank pack id falls back to the pack namespace');
check(WorkbenchPackEditor.suggestQuestionId({ packId: 'example-company', heading: '', text: 'the a an is' }) === '',
	'wording made only of stopwords suggests no id');
check(WorkbenchPackEditor.suggestQuestionId({}) === '', 'missing fields suggest no id, never the word undefined');

const groups = WorkbenchPackEditor.questionOptions();
const afterRows = WorkbenchPackEditor.pickerRows(groups, 'after', 'p1-visual', 'End of the section');
check(afterRows[0].value === '' && afterRows[0].name === 'End of the section',
	'the placement picker leads with the caller’s end-of-section row');
check(afterRows.every(row => row.meta !== 'sub-question'), 'the placement picker never offers a sub-question as an anchor');
check(afterRows.length > 1 && afterRows.slice(1).every(row => groups.find(group => group.sectionId === 'p1-visual').questions.some(option => option.id === row.value)),
	'the placement picker is scoped to the chosen section');
check(WorkbenchPackEditor.pickerRows(groups, 'after', 'not-a-section', 'End of the section').length === 1,
	'an unknown section leaves only the end-of-section row');
const removeRows = WorkbenchPackEditor.pickerRows(groups, 'remove', '', 'End of the section');
check(removeRows.some(row => row.value === 'q-p1-links-underlined' && row.meta === 'sub-question'),
	'the remove picker offers sub-questions, flagged as such');
check(removeRows.length > afterRows.length, 'the remove picker spans every section');

check(WorkbenchPackEditor.filterPickerRows(removeRows, 'MOTION ').every(row => row.search.includes('motion')),
	'the row filter is case-insensitive and trims the query');
check(WorkbenchPackEditor.filterPickerRows(removeRows, '').length === removeRows.length,
	'an empty filter shows every row');
check(WorkbenchPackEditor.resolvePickerValue(removeRows, 'q-p3-motion-actuation') === 'q-p3-motion-actuation',
	'a chosen row that the filter hides stays chosen');
check(WorkbenchPackEditor.resolvePickerValue(removeRows, 'qx-not-in-the-bank') === removeRows[0].value,
	'a value outside the row set falls back to the first row');
check(WorkbenchPackEditor.resolvePickerValue([], 'anything') === '', 'an empty row set resolves to no value');

const contrastRows = WorkbenchPackEditor.criteriaRows('1.4.3', []);
check(contrastRows.length === 1 && contrastRows[0].name === 'Contrast (Minimum)',
	'a criterion row carries the name with the number stripped off');
check(WorkbenchPackEditor.criteriaRows('CONTRAST', []).some(row => row.value === '1.4.3'),
	'criteria filter on name as well as number, case-insensitively');
check(WorkbenchPackEditor.criteriaRows('', ['1.4.3']).find(row => row.value === '1.4.3').selected === true
	&& WorkbenchPackEditor.criteriaRows('', ['1.4.3']).find(row => row.value === '1.1.1').selected === false,
	'a selection carries over into the rows');
check(WorkbenchPackEditor.criteriaRows('no-such-criterion', []).length === 0, 'a filter matching nothing gives no rows');

check(JSON.stringify(WorkbenchPackEditor.operationFromFields({ type: 'remove', removeQuestionId: 'q-p3-motion-actuation' }))
	=== '{"op":"remove","questionId":"q-p3-motion-actuation"}',
	'a remove operation carries only the question it removes');
check(JSON.stringify(WorkbenchPackEditor.operationFromFields({ type: 'reword', rewordQuestionId: 'q-p3-motion-actuation', rewordText: 'New text', rewordTip: '', rewordHeading: '' }))
	=== '{"op":"reword","questionId":"q-p3-motion-actuation","text":"New text"}',
	'a reword omits blank fields rather than writing empty strings');
const builtAdd = WorkbenchPackEditor.operationFromFields({
	type: 'add', addId: 'qx-example-company-jargon', addText: 'Is the page free of unexplained jargon?', addFailOn: 'no',
	addTip: '', addHeading: 'Plain English', addPassText: '', addNoNa: true, addAllowImage: false,
	addScreenshotRequired: false, addCriteria: ['1.4.3'], addSection: 'p1-visual', addAfter: '',
});
check(builtAdd.question.isNaAllowed === false && !('allowImage' in builtAdd.question) && !('screenshotRequired' in builtAdd.question),
	'unticked add options are omitted and only a ticked N/A box writes isNaAllowed');
check(!('tip' in builtAdd.question) && !('passText' in builtAdd.question) && builtAdd.question.heading === 'Plain English',
	'blank add fields are omitted while a filled one is kept');
check(!('shortName' in builtAdd.question),
	'a blank short name is omitted, so the check keeps the automatic name');
check(WorkbenchPackEditor.operationFromFields({ type: 'add', addId: 'qx-a-b', addText: 't', addFailOn: 'no', addShortName: 'Jargon', addSection: 'p1-visual', addCriteria: [] }).question.shortName === 'Jargon'
	&& WorkbenchPackEditor.operationFromFields({ type: 'reword', rewordQuestionId: 'q-p3-motion-actuation', rewordShortName: 'Shaking the device' }).shortName === 'Shaking the device',
	'a short name typed for an added or reworded question travels in its operation');
check(WorkbenchPackEditor.describeOperationParts({ op: 'reword', questionId: 'q-p3-motion-actuation', shortName: 'Shaking the device' }).detail !== '',
	'a reword that sets a short name says so in plain words');
check(!('after' in builtAdd) && builtAdd.section === 'p1-visual' && JSON.stringify(builtAdd.question.criteria) === '["1.4.3"]',
	'a blank anchor omits after, and ticked criteria travel with the question');
check(WorkbenchPackEditor.operationFromFields({ type: 'add', addId: 'qx-a', addText: 't', addFailOn: 'no', addAfter: 'q-p3-motion-actuation', addSection: 'p1-visual', addCriteria: [] }).after === 'q-p3-motion-actuation',
	'a chosen anchor is written as after');

const opDraft = { id: 'example-company', layer: 'organisation', version: 1, operations: [] };
check(!WorkbenchPackEditor.validateOperation(opDraft, WorkbenchPackEditor.operationFromFields({ type: 'add', addId: '', addText: 'Something', addFailOn: 'no', addSection: 'p1-visual', addCriteria: [] })).ok,
	'a blank added question id is refused as the operation is built');
check(WorkbenchPackEditor.validateOperation({ id: '', layer: 'organisation', version: 1, operations: [] },
	{ op: 'remove', questionId: 'q-p3-motion-actuation' }).ok,
	'a missing pack id is left to the whole-pack validation, not the operation probe');

const previewOk = WorkbenchPackEditor.previewModel(loaded.draft);
check(previewOk.ok && previewOk.effect.map(entry => entry.key).join(',') === 'removed,added,reworded',
	'the preview model keys its effect groups rather than labelling them');
check(previewOk.effect[0].ids.length === 2 && previewOk.effect[1].ids.length === 2,
	'the preview model carries the same effect the validator reports');
check(WorkbenchPackEditor.previewModel(gapDraft).notAssessedCriteria.includes('2.5.4'),
	'the preview model names the criteria a removal leaves not assessed');
const previewBad = WorkbenchPackEditor.previewModel({ id: '', layer: 'organisation', version: 1, operations: [] });
check(!previewBad.ok && previewBad.errors.length > 0, 'an invalid draft gives the validator’s errors and no effect');

check([WorkbenchPackEditor.normaliseDraftVersion('0'), WorkbenchPackEditor.normaliseDraftVersion(''),
	WorkbenchPackEditor.normaliseDraftVersion('abc'), WorkbenchPackEditor.normaliseDraftVersion('3'),
	WorkbenchPackEditor.normaliseDraftVersion(-2)].join(',') === '1,1,1,3,1',
	'a draft version coerces to a whole number of at least one');

// The 50 jsdom smokes never load workbench-pack-editor.js, so script.js must
// keep reaching it through the guard rather than hard-requiring it.
// The filename is joined rather than written as a bare literal, because
// smoke_report_content_contract.js checks contract-before-renderer load order
// by first occurrence and this read sits above the module list below.
check(fs.readFileSync(path.join(ROOT, 'app', ['script', 'js'].join('.')), 'utf8').includes("typeof WorkbenchPackEditor === 'undefined'"),
	'script.js still treats the pack editor module as optional');

// ---- the modal in the running Workbench ----

console.log('Pack editor modal');

const { JSDOM, VirtualConsole } = require('jsdom');
const { openSettingsPage } = require('./helpers/settings-pages');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const modules = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-settings.js',
	'workbench-settings-screen.js',
	'workbench-settings-ai.js',
	'workbench-question-pack.js',
	'workbench-pack-editor.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'workbench-audit-schema.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'workbench-key-formats.js',
	'workbench-key-check.js',
	'workbench-generate.js',
	'workbench-team-bundle.js',
	'workbench-pack-trust.js',
	'workbench-file-kind.js',
	'workbench-setup-file.js',
	'workbench-team-pack.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));
const script = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

const virtualConsole = new VirtualConsole();
// Applying a pack to the session reloads the page, which jsdom cannot do.
virtualConsole.on('jsdomError', error => {
	if (/navigation to another Document/i.test(error && error.message || '')) return;
	console.error('JSDOM ERROR:', error && error.stack || error);
});
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
const { window } = dom;
const { document } = window;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
window.localStorage.clear();
// An audit changed since its last backup, so the leave-page guard is armed.
window.localStorage.setItem('a11yLastModified', String(Date.now()));
window.localStorage.setItem('a11yLastExport', '0');
let downloadedJSON = '';
const NativeBlob = window.Blob;
window.Blob = function (parts, options) {
	downloadedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
	return new NativeBlob(parts, options);
};
window.URL.createObjectURL = () => 'blob:pack-editor-smoke';
window.URL.revokeObjectURL = () => {};
modules.forEach(source => window.eval(source));
window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

function click(element) {
	element.dispatchEvent(new window.Event('click', { bubbles: true }));
}

openSettingsPage(document, 'organisation');
click(document.getElementById('pack-editor-btn'));
const overlay = document.querySelector('.pack-editor-overlay');
check(!!overlay, 'Settings › Team opens the pack editor');
check(overlay.querySelector('.pe-download').disabled, 'an empty draft cannot be downloaded');
check(overlay.querySelector('.pe-apply').disabled, 'an empty draft cannot be applied either: Apply follows the same validity as Download');
check(!overlay.querySelector('.pe-preview .pe-errors') && !overlay.querySelector('.pe-preview .pe-invalid')
	&& overlay.querySelector('.pe-preview .pe-start')?.textContent === window.WorkbenchCopy.packEditor.start,
	'a new draft opens on what to do first, not on a list of errors', overlay.querySelector('.pe-preview').textContent);
check(!!overlay.querySelector('.pe-footer .pe-download') && !!overlay.querySelector('.pe-footer .pe-apply')
	&& !!overlay.querySelector('.pe-footer #pe-apply-note'),
	'Download and Apply sit in the footer with the note they are read with');
// Operating the editor is not taught on the view: the title names it and each
// picker's label names its question, so neither carries a how-to line.
check(!/Build a question pack file|Type to filter, then choose|Edit the suggested id/.test(overlay.textContent),
	'the editor carries no operating instructions');

// ---- the editor uses the width it takes ----
const editorCSS = fs.readFileSync(path.join(ROOT, 'app', 'style.css'), 'utf8');
// The editor is a working sheet. The sheet rule carries both class names, so
// it outranks the shell's own 560px rule rather than losing to it on source
// order; jsdom cannot lay the sheet out, so the rule is read, and
// tests/js/smoke_wide_layout.js measures what the engine computes.
check(overlay.querySelector('.modal').classList.contains('sheet')
	&& /\.modal\.sheet\s*\{[^}]*width:\s*calc\(100% - [\d.]+rem\)/.test(editorCSS),
'the pack editor opens as a working sheet that outranks the shell width rule');
check(/\.pack-editor-modal \.pe-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(editorCSS)
	&& /@media \(max-width: 64rem\) \{\s*\.pack-editor-modal \.pe-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/.test(editorCSS),
	'the editor lays out in two columns and collapses to one below the wide breakpoint');
check(!!overlay.querySelector('.pe-layout .pe-column-pack .pe-operations')
	&& !!overlay.querySelector('.pe-layout .pe-column-pack .pe-preview')
	&& !!overlay.querySelector('.pe-layout .pe-column-build .pe-add-op'),
	'the operations list and validation panel sit opposite the add-operation form');

// ---- the layer choice explains what each option does ----
const layerChoice = overlay.querySelector('.pe-layer-choice');
const layerRadios = Array.from(overlay.querySelectorAll('input.pe-layer'));
check(layerRadios.length === 2 && layerRadios.every(radio => radio.type === 'radio'),
	'the layer choice is a pair of radio buttons');
check(layerChoice.textContent.includes(window.WorkbenchCopy.packEditor.layerOrganisationNote)
	&& layerChoice.textContent.includes(window.WorkbenchCopy.packEditor.layerAuditNote),
	'each layer option carries a plain-language line about when it loads');

// Pack identity.
const idField = overlay.querySelector('.pe-id');
idField.value = 'example-company';
idField.dispatchEvent(new window.Event('input', { bubbles: true }));
{
	const errors = Array.from(overlay.querySelectorAll('.pe-preview .pe-errors li'), item => item.textContent.trim());
	check(errors.length === 1 && errors[0] === window.WorkbenchCopy.packEditor.needsChange && !/document \d|non-empty|array/.test(overlay.querySelector('.pe-preview').textContent),
		'after the first edit the check runs, in plain words', errors.join(' | '));
}

// A malformed add refuses at the moment it is made.
const typeSelect = overlay.querySelector('.pe-op-type');
typeSelect.value = 'add';
typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
click(overlay.querySelector('.pe-op-add'));
const errorLine = overlay.querySelector('.pe-op-error');
check(!errorLine.hidden && /qx-/.test(errorLine.textContent),
	'a blank added question refuses immediately, naming the id rule');
check(overlay.querySelector('.pe-id-details').open,
	'a refusal about the id opens the disclosure that holds the id field');

// ---- the add form is grouped, and fills in the id from the wording ----
{
	// Rendered fresh, so the disclosure state left by the refusal above is reset.
	typeSelect.value = 'remove';
	typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
	typeSelect.value = 'add';
	typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
	const idDetails = overlay.querySelector('.pe-id-details');
	check(!!idDetails && !idDetails.open && idDetails.contains(overlay.querySelector('.pe-add-id'))
		&& !!idDetails.querySelector('summary').textContent.trim(),
		'the new question id sits behind a closed Question id disclosure');
}
const addLegends = Array.from(overlay.querySelectorAll('.pe-op-form .pe-fieldset legend')).map(el => el.textContent.trim());
check(addLegends.length === 4 && addLegends.every(Boolean),
	'the add form is grouped into labelled fieldsets in asking order');
check(!!(overlay.querySelector('#pe-add-failon-hint')?.textContent || '').trim()
	&& overlay.querySelector('.pe-op-form').textContent.toLowerCase().includes(window.WorkbenchCopy.packEditor.endOfSection.toLowerCase()),
	'the failing answer carries a hint, and Place after shows where the question goes by default');
const addText = overlay.querySelector('.pe-add-text');
const addHeading = overlay.querySelector('.pe-add-heading');
addHeading.value = 'Plain English';
addHeading.dispatchEvent(new window.Event('input', { bubbles: true }));
addText.value = 'Is the page free of unexplained jargon?';
addText.dispatchEvent(new window.Event('input', { bubbles: true }));
check(overlay.querySelector('.pe-add-id').value === 'qx-example-company-plain-english-page',
	'the question id is prefilled from the pack id, heading and question text');
// Typing an id of your own keeps it: the prefill is a starting point, not a lock.
const addIdField = overlay.querySelector('.pe-add-id');
check(!addIdField.hasAttribute('aria-describedby') && !overlay.querySelector('#pe-add-id-hint'),
	'the question id field carries no operating hint');
addIdField.value = 'qx-examplecompany-jargon';
addIdField.dispatchEvent(new window.Event('input', { bubbles: true }));
addText.value = 'Is the page free of unexplained jargon or acronyms?';
addText.dispatchEvent(new window.Event('input', { bubbles: true }));
check(addIdField.value === 'qx-examplecompany-jargon', 'an edited question id is not overwritten by later typing');

// ---- the WCAG criteria picker filters ----
const criteriaFilter = overlay.querySelector('.pe-criteria-filter');
criteriaFilter.value = '1.4.3';
criteriaFilter.dispatchEvent(new window.Event('input', { bubbles: true }));
const criteriaRows = overlay.querySelectorAll('.pe-criteria-list .pe-criterion-cb');
check(criteriaRows.length === 1 && criteriaRows[0].value === '1.4.3',
	'the WCAG criteria picker filters to the typed criterion');
check(/^\D*1\D+0\D*$/.test(overlay.querySelector('.pe-criteria-count').textContent),
	'the criteria picker announces its match count');

// A complete add queues.
addText.value = 'Is the page free of unexplained jargon?';
addText.dispatchEvent(new window.Event('input', { bubbles: true }));
const addShortName = overlay.querySelector('.pe-add-short-name');
check(!!addShortName && !!overlay.querySelector('label[for="pe-add-short-name"]')?.textContent.trim()
	&& overlay.querySelector('#pe-add-short-name-hint')?.textContent === window.WorkbenchCopy.packEditor.shortNameHint,
	'the add form offers a labelled short name with its word limit');
addShortName.value = '  Unexplained   jargon ';
click(overlay.querySelector('.pe-op-add'));
check(errorLine.hidden, 'a complete added question queues without error');
check(overlay.querySelector('.pe-operation-name').textContent.includes('Plain English – Is the page free of unexplained jargon?'),
	'the operation row names the added question rather than leading with its id');
check(!overlay.querySelector('.pe-operations').textContent.includes('qx-examplecompany-jargon'),
	'the operation row shows no internal question id');

// A remove queues from the filter-and-radiogroup picker.
typeSelect.value = 'remove';
typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
const removePicker = overlay.querySelector('.pe-picker[data-pe-picker="remove"]');
check(removePicker.querySelector('.picker-list').getAttribute('role') === 'radiogroup'
	&& removePicker.querySelector('.pe-picker-count').getAttribute('aria-live') === 'polite'
	&& removePicker.querySelector('.pe-picker-filter').type === 'search',
	'choosing a question uses the filter-plus-radiogroup picker, not a flat select');
check(!removePicker.querySelector('.field-hint:not(.pe-picker-count)')
	&& removePicker.querySelector('.pe-picker-filter').getAttribute('aria-describedby') === 'pe-remove-count',
	'the remove picker carries no how-to hint; its filter is described by the live count alone');
const removeFilter = removePicker.querySelector('.pe-picker-filter');
removeFilter.value = 'tilting the device';
removeFilter.dispatchEvent(new window.Event('input', { bubbles: true }));
const motionRow = removePicker.querySelector('.picker-option');
check(motionRow.querySelector('.picker-option-name').textContent.trim().startsWith(motionLead),
	'picker rows read as heading then question text');
check(!removePicker.querySelector('.picker-list').textContent.includes('q-p3-motion-actuation'),
	'the picker shows no internal question ids');
const motionRadio = motionRow.querySelector('.pe-picker-radio');
motionRadio.checked = true;
motionRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
check(overlay.querySelector('.pe-remove-question').value === 'q-p3-motion-actuation',
	'choosing a picker row records the question for the operation');
click(overlay.querySelector('.pe-op-add'));
check(overlay.querySelectorAll('.pe-operation').length === 2, 'the operations list shows both operations');

// The live preview reports validity and the coverage consequence.
check(!!overlay.querySelector('.pe-preview .pe-valid') && !overlay.querySelector('.pe-preview .pe-errors'),
	'the live preview validates the draft');
check(/2\.5\.4/.test(overlay.querySelector('.pe-preview').textContent),
	'the live preview names the criterion the removal leaves not assessed');
check(!overlay.querySelector('.pe-download').disabled && !overlay.querySelector('.pe-apply').disabled,
	'a valid draft can be downloaded and applied');
const effectText = overlay.querySelector('.pe-preview .pe-effect').textContent.replace(/\s+/g, ' ');
check(effectText.includes(motionLead)
	&& effectText.includes('Plain English – Is the page free of unexplained jargon?'),
	'the effect summary names the questions it changes rather than listing bare ids');
check(!overlay.querySelector('.pe-preview').textContent.includes('q-p3-motion-actuation'),
	'the effect summary shows no internal question ids');

// The downloaded file is the pack, and the products accept it.
click(overlay.querySelector('.pe-download'));
const downloaded = JSON.parse(downloadedJSON);
check(downloaded.schema === 'fettle-question-pack' && downloaded.id === 'example-company'
	&& downloaded.operations.length === 2,
	'the download is the pack document itself');
check(downloaded.operations.find(operation => operation.op === 'add').question.shortName === 'Unexplained jargon',
	'the downloaded pack carries the short name, with its spacing tidied');
check(WorkbenchQuestionPack.composeQuestionPacks([downloaded]).ok,
	'the composition module accepts the downloaded pack');

// A key typed into the pack stays out of the file.
typeSelect.value = 'reword';
typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
overlay.querySelector('.pe-reword-question').value = 'q-p1-links-meaningful';
overlay.querySelector('.pe-reword-tip').value = `Staging: ${'glpat-'}aB3x9Kq2Lm7Zt4Wv8Np1`;
click(overlay.querySelector('.pe-op-add'));
downloadedJSON = '';
click(overlay.querySelector('.pe-download'));
const keyNotice = document.querySelector('.app-notice-overlay');
check(downloadedJSON === '' && /seems to hold a key or password in the field “tip”/.test(keyNotice.textContent)
	&& !keyNotice.textContent.includes('aB3x9Kq2'),
	'a pack with a listed key typed into it is not downloaded, and the message names the field');
click(keyNotice.querySelector('button'));
click(overlay.querySelector('[data-pe-remove-op="2"]'));

// Deleting an operation updates the draft and the preview.
click(overlay.querySelector('[data-pe-remove-op="1"]'));
check(overlay.querySelectorAll('.pe-operation').length === 1
	&& !/2\.5\.4/.test(overlay.querySelector('.pe-preview').textContent),
	'deleting the removal restores the criterion in the preview');

// A composition refusal names the question the same way the checklist does,
// with the id kept beside it for the pack file.
typeSelect.value = 'remove';
typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
overlay.querySelector('.pe-remove-question').value = 'q-p3-motion-actuation';
click(overlay.querySelector('.pe-op-add'));
click(overlay.querySelector('.pe-op-add'));
const refusal = overlay.querySelector('.pe-errors');
check(refusal.textContent.replace(/\s+/g, ' ').includes(`"${motionLead}`),
	'a validation message leads with the question name');
check(!refusal.textContent.includes('q-p3-motion-actuation'),
	'a validation message shows no internal question id');

// ---- trying the draft out in this tab ----
// The editor closes its own loop: a valid draft can run in the current tab
// without a deployment. The scope is stated where the button is read, the
// write lands on the seam a team deployment seeds, and nothing outlives the
// tab.
const applyButton = overlay.querySelector('.pe-apply');
check(!!applyButton && !!applyButton.textContent.trim(),
	'the editor offers an apply action named for the scope it has');
const applyNote = applyButton && document.getElementById(applyButton.getAttribute('aria-describedby'));
check(!!applyNote && applyNote.textContent.trim() === window.WorkbenchCopy.packEditor.applyNote,
	'the note about the reload is read with the apply button');

// The draft is invalid at this point (the duplicated removal above), so
// Apply is unavailable just as Download is, and the preview says what to fix.
check(applyButton.disabled && overlay.querySelector('.pe-download').disabled,
	'an invalid draft can be neither applied nor downloaded');
click(applyButton);
check(!document.querySelector('.app-notice-overlay') && !window.sessionStorage.getItem('fettleQuestionPackDocuments'),
	'an unavailable Apply writes nothing to the session');

// Drop the duplicate and the same button applies the pack.
click(overlay.querySelector('[data-pe-remove-op="2"]'));
check(!overlay.querySelector('.pe-download').disabled, 'the draft validates again once the duplicate operation goes');
// The unsaved-changes guard asks before a reload while the audit has
// changed since its last backup, but not before the reload apply starts.
const guardFires = () => {
	let fired = false;
	const event = new window.Event('beforeunload', { cancelable: true });
	event.preventDefault = () => { fired = true; };
	window.dispatchEvent(event);
	return fired;
};
check(guardFires(), 'before applying, the changed audit makes the leave-page guard ask');
// A signed organisation pack loaded earlier in the tab describes the
// question pack Apply replaces, so its record goes too.
window.sessionStorage.setItem('fettleTeamBundleProvenance', '{"publisher":"example.org"}');
click(overlay.querySelector('.pe-apply'));
check(!guardFires(), 'the reload that applies the pack does not ask to leave the page');
check(window.sessionStorage.getItem('fettleTeamBundleProvenance') === null,
	'applying removes the record of a signed pack loaded earlier, so the export names no pack the tab no longer runs');
const appliedDocuments = JSON.parse(window.sessionStorage.getItem('fettleQuestionPackDocuments') || 'null');
check(Array.isArray(appliedDocuments) && appliedDocuments.length === 1
	&& appliedDocuments[0].schema === 'fettle-question-pack' && appliedDocuments[0].id === 'example-company',
	'applying writes the pack document to the session seam the team gate reads');
check(Array.isArray(appliedDocuments) && WorkbenchQuestionPack.composeQuestionPacks(appliedDocuments).ok,
	'the applied document is one the products compose');
check(!window.localStorage.getItem('fettleQuestionPackDocuments'),
	'applying persists nothing outside this tab');
// The page reopens with the editor closed, so the message queued for after
// the reload is what names the pack now running and the way on.
const queuedAfterApply = JSON.parse(window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
check(!!queuedAfterApply && Array.isArray(appliedDocuments)
	&& queuedAfterApply.message === window.WorkbenchCopy.packEditor.applied('example-company', appliedDocuments[0].version),
	'applying queues the message that names the applied pack for after the reload');

dom.window.close();

console.log(failures ? `\nFAILED (${failures})` : '\nAll pack editor checks passed');
process.exit(failures ? 1 : 0);
