// Focused smoke test for the Areas to follow up follow-up actions: how they are
// created, merged, discarded and edited, in the organiser and in the plain
// form beside it.
// Proves: every source recommendation that is not already attached or
// discarded materialises as its own follow-up action when the follow-up section
// renders, carrying the source pages with it and never duplicating on a
// re-render; the auditor's text wins from then on, whatever the source
// recommendation later says; a source whose recommendation matches an action
// point already written attaches to that follow-up action instead of duplicating
// it; merging happens only when the auditor asks for
// it, and detaching a source gives it its own follow-up action back; discarding
// a follow-up action removes it for good. Also proves nothing in either mode
// asks which pages a follow-up action applies to, while the pages stay on the
// record; that the organiser keeps both the drag handles and the Move up /
// Move down buttons and grows no severity or criterion field; that each
// follow-up action can take a page name or a criterion reference from the audit
// as plain text; and that the plain form edits the same records, reachable
// from a checkbox beside the follow-up section.
//
// Run: node tests/js/smoke_followup_plain_form.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const auditSchema = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
// The contract loads before the renderer, and the contract-order smoke
// checks that by first literal occurrence - keep report-content-contract.js
// named ahead of the script.js read.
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
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

const KEYBOARD_RECOMMENDATION = 'Ensure the filter chip is implemented as a native button.';
const ERROR_RECOMMENDATION = 'Link each error message to the field at fault.';

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		'project-title': 'Follow-up action smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [
		{ id: 'home', name: 'Home', url: 'https://example.test' },
		{ id: 'form', name: 'Request form', url: 'https://example.test/request' },
		{ id: 'help', name: 'Help', url: 'https://example.test/help' },
	],
	checklist: {
		'q-p2-keyboard-access': {
			answer: 'no',
			pages: ['home'],
			observed: 'The custom filter chip cannot be activated from the keyboard.',
			recommendation: KEYBOARD_RECOMMENDATION,
		},
		'q-p2-error-location': {
			answer: 'no',
			pages: ['form', 'help'],
			observed: 'Errors are reported only at the top of the request form.',
			recommendation: ERROR_RECOMMENDATION,
		},
		// A failing check whose recommendation is still to be written: no
		// recommendation, no source, so nothing materialises from it until the
		// auditor types one.
		'q-p2-focus-visible': {
			answer: 'no',
			pages: ['form'],
			observed: 'The focus outline is removed on the request form controls.',
			recommendation: '',
		},
	},
	findings: [],
	elementInventory: {},
	// The audit as earlier versions left it: one hand-made follow-up action
	// already holding a source, and one written from scratch. The second
	// carries no source id - the shape the free-text migration leaves behind -
	// so a source whose recommendation says the same thing must attach to it
	// rather than materialise beside it.
	followUpItems: [
		{ text: 'Ensure keyboard access works on the filter chips.', pages: ['home', 'form'], sourceRecommendations: ['q-p2-keyboard-access'] },
		{ text: 'Provide visible focus indicators throughout.', pages: ['help'], sourceRecommendations: [] },
	],
}));

window.eval(workbenchCopy);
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
const followUps = () => stored().followUpItems;
const items = () => JSON.stringify(followUps());
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
// Typing into a follow-up action is coalesced, so the helper types the value and
// then leaves the field, which is what commits it.
const input = el => {
	el.dispatchEvent(new window.Event('input', { bubbles: true }));
	el.dispatchEvent(new window.Event('focusout', { bubbles: true }));
};
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));

// jsdom implements no editing commands, so the command is recorded and applied
// here. Recording it is the point: an insertion has to go through insertText to
// stay on the field's own undo stack.
const execCommandCalls = [];
document.execCommand = function (command, showUI, value) {
	execCommandCalls.push({ command, value });
	const field = document.activeElement;
	if (command !== 'insertText' || !field || field.tagName !== 'TEXTAREA') return false;
	const start = typeof field.selectionStart === 'number' ? field.selectionStart : field.value.length;
	const end = typeof field.selectionEnd === 'number' ? field.selectionEnd : field.value.length;
	field.value = `${field.value.slice(0, start)}${value}${field.value.slice(end)}`;
	return true;
};

function setStructuredOrganiser(on) {
	openSettingsPage(document, 'screen');
	const toggle = document.querySelector('.linear-workspace-component-toggle[value="followupStructured"]');
	if (toggle.checked !== on) toggle.click();
	closeSettings(document);
}

function exportReviewText() {
	click(document.getElementById('export-json-btn'));
	const text = document.querySelector('.validation-list')?.textContent || '';
	click(document.querySelector('.modal-overlay:last-child [data-act="back"]'));
	return text;
}

function openOrganiser() {
	click(document.querySelector('.follow-up-manager .fu-organise'));
	return document.querySelector('.followup-organiser-overlay');
}

function closeOrganiser() {
	click(document.querySelector('.followup-organiser-overlay [data-act="close"]'));
}

console.log('Follow-up actions');

// Source pin: no mode may rebuild the action-point records from a text blob.
assert(!/syncFollowUpItemsFromBulletText/.test(script), 'the bullet-blob re-parse is gone from the Workbench source');
assert(!/followup-bullet-textarea/.test(script), 'the bullet-blob textarea is gone from the Workbench source');

// ---- every source recommendation is a follow-up action ----

assert(followUps().length === 3, 'the unattached source recommendation materialises as its own follow-up action');
const materialised = followUps()[2];
assert(materialised.text === ERROR_RECOMMENDATION, 'the materialised follow-up action starts as the source recommendation');
assert(JSON.stringify(materialised.sourceRecommendations) === JSON.stringify(['q-p2-error-location']),
	'the materialised follow-up action records the one source behind it');
assert(JSON.stringify(materialised.pages) === JSON.stringify(['form', 'help']),
	'the materialised follow-up action carries the source pages without being asked for them');
assert(JSON.stringify(followUps()[0].sourceRecommendations) === JSON.stringify(['q-p2-keyboard-access'])
	&& followUps()[0].text === 'Ensure keyboard access works on the filter chips.',
	'a source already attached to a hand-made follow-up action stays attached, and that follow-up action is left alone');

// ---- every follow-up action carries a stable id ----
//
// The id is what anything held against a follow-up action keys on, so it has to
// be there from the moment the follow-up action exists and survive every list
// operation below. The two follow-up actions in storage were saved before the ids
// existed: the migration gives them one on load and leaves the wording alone.

const ids = () => followUps().map(item => item.id);
assert(ids().every(id => /^fu-\d+$/.test(String(id))), 'every follow-up action carries an id');
assert(new Set(ids()).size === followUps().length, 'no two follow-up actions share an id');
assert(followUps()[0].text === 'Ensure keyboard access works on the filter chips.'
	&& followUps()[1].text === 'Provide visible focus indicators throughout.',
	'the follow-up actions stored without ids keep their wording through the migration');
assert(/^fu-\d+$/.test(String(followUps()[2].id)),
	'a follow-up action materialised from a source is given an id as it is created');
const idsAtStart = ids();

assert(!!document.querySelector('.follow-up-manager .fu-organise'), 'the organiser mode still opens the follow-up organiser');
let organiser = openOrganiser();
assert(!!organiser, 'the organiser opens as a dialog');
assert(followUps().length === 3, 're-rendering the follow-up section creates no second copy of a source');
assert(organiser.querySelectorAll('.followup-action-card').length === 3, 'the organiser lists every follow-up action');

// ---- nothing asks which pages a follow-up action applies to ----

assert(!/followUpPageTagsHTML|followupPageScope/.test(script), 'the follow-up page-tagging surface is gone from the Workbench source');
assert(!organiser.querySelector('.page-tag, .fu-pages, .fu-page-check'), 'the organiser offers no page tagging for follow-up actions');
assert(!organiser.querySelector('.followup-scope-status'), 'the organiser carries no page-scope status line');
assert(!/Applies to which pages/i.test(organiser.textContent), 'the organiser never asks which pages a follow-up action applies to');
assert(!/has no page reference/i.test(exportReviewText()), 'the pre-export review no longer asks for follow-up page references');
organiser = document.querySelector('.followup-organiser-overlay');

// ---- ordering and audit facts stay ----

const cards = () => document.querySelectorAll('.followup-organiser-overlay .followup-action-card');
assert(cards()[0].getAttribute('draggable') === 'true', 'follow-up actions can still be dragged into order');
assert(!!cards()[0].querySelector('.fu-move-down') && !!cards()[1].querySelector('.fu-move-up'),
	'follow-up actions keep the Move up and Move down buttons beside the drag handle');
assert(!organiser.querySelector('[name*="severity"], .fu-severity, .followup-severity'),
	'the organiser grows no severity field');
assert(!organiser.querySelector('.fu-criterion, .followup-criterion-select'),
	'the organiser grows no separate criterion field');

const movedId = ids()[2];
click(cards()[2].querySelector('.fu-move-up'));
assert(followUps()[1].text === ERROR_RECOMMENDATION, 'Move up reorders the follow-up actions');
assert(followUps()[1].id === movedId, 'a follow-up action keeps its id when it moves up the list');
assert(JSON.stringify(ids().slice().sort()) === JSON.stringify(idsAtStart.slice().sort()),
	'reordering renames no follow-up action');
click(cards()[1].querySelector('.fu-move-down'));
assert(followUps()[2].text === ERROR_RECOMMENDATION, 'Move down puts it back');
assert(JSON.stringify(ids()) === JSON.stringify(idsAtStart), 'moving it back restores the ids in their order');

const factPicker = document.querySelector('.followup-organiser-overlay .followup-action-card[data-i="0"] .audit-fact-picker');
assert(!!factPicker, 'each follow-up action offers the insert-from-the-audit picker');
assert(factPicker.querySelector('.picker-list')?.getAttribute('role') === 'radiogroup',
	'the action-point picker is the same radiogroup pattern');
const factOffers = Array.from(factPicker.querySelectorAll('.picker-option-name')).map(node => node.textContent);
assert(factOffers.includes('Request form') && factOffers.includes('2.1.1 Keyboard'),
	'the action-point picker offers page names and failing criterion references');
assert(!factOffers.some(text => /checks? (?:answered|failed)/.test(text)),
	'the action-point picker leaves the audit-wide counts to the summary');

const actionField = document.querySelector('.followup-organiser-overlay .followup-action-card[data-i="0"] .fu-text');
actionField.focus();
actionField.setSelectionRange(actionField.value.length, actionField.value.length);
actionField.dispatchEvent(new window.Event('blur', { bubbles: true }));
const factFilter = factPicker.querySelector('.audit-fact-filter');
factFilter.value = 'request form';
input(factFilter);
click(factPicker.querySelector('.audit-fact-insert'));
assert(execCommandCalls.length === 1 && execCommandCalls[0].command === 'insertText',
	'the action-point insert goes through the browser insertText command, keeping it undoable');
assert(/Request form$/.test(actionField.value), 'the page name lands as plain text in the follow-up action');
assert(followUps()[0].text === actionField.value,
	'the inserted text persists through the same path typing uses');
assert(JSON.stringify(followUps()[0].sourceRecommendations) === JSON.stringify(['q-p2-keyboard-access']),
	'inserting a fact leaves the attached source criteria alone');

// ---- merging is asked for, never silent ----

organiser = document.querySelector('.followup-organiser-overlay');
const mergeCheck = organiser.querySelector('.followup-action-check[value="2"]');
assert(!!mergeCheck && !!organiser.querySelector('.followup-merge-target'),
	'the organiser offers a merge target and a way to select follow-up actions');
mergeCheck.checked = true;
change(mergeCheck);
assert(followUps().length === 3, 'selecting a follow-up action merges nothing on its own');

organiser.querySelector('.followup-merge-target').value = '0';
click(organiser.querySelector('.followup-merge-selected'));
const merged = followUps()[0];
assert(followUps().length === 2, 'merging removes the follow-up action that was merged in');
assert(merged.text.includes('Ensure keyboard access works on the filter chips')
	&& merged.text.includes(ERROR_RECOMMENDATION),
	'the merged follow-up action keeps both wordings for the auditor to edit');
assert(JSON.stringify(merged.sourceRecommendations) === JSON.stringify(['q-p2-keyboard-access', 'q-p2-error-location']),
	'merging carries the sources onto the follow-up action that stays');
assert(merged.pages.includes('home') && merged.pages.includes('form') && merged.pages.includes('help'),
	'merging unions the pages of both follow-up actions');
assert(merged.id === idsAtStart[0], 'the follow-up action that stays keeps its id through a merge');
assert(followUps()[1].id === idsAtStart[1], 'a merge leaves the ids of the follow-up actions it did not touch alone');
assert(!ids().includes(idsAtStart[2]), 'the follow-up action merged in takes its id with it');

// ---- detaching a source gives it its own follow-up action again ----

organiser = document.querySelector('.followup-organiser-overlay');
click(organiser.querySelector('.followup-action-card[data-i="0"] .followup-source-detach[data-qid="q-p2-error-location"]'));
assert(followUps().length === 3, 'detaching a source returns it as its own follow-up action');
assert(followUps()[2].text === ERROR_RECOMMENDATION && JSON.stringify(followUps()[2].sourceRecommendations) === JSON.stringify(['q-p2-error-location']),
	'the detached source materialises again from its own recommendation');
assert(!followUps()[0].sourceRecommendations.includes('q-p2-error-location'),
	'the follow-up action it was detached from no longer claims that source');

// ---- the auditor's text wins over any later source edit ----

closeOrganiser();
const ownText = 'Link every error message to its field and retest the request form.';
let plainRows = () => document.querySelectorAll('.follow-up-manager .followup-plain-row');
organiser = openOrganiser();
const ownField = organiser.querySelector('.followup-action-card[data-i="2"] .fu-text');
ownField.value = ownText;
input(ownField);
assert(followUps()[2].text === ownText, 'the auditor can rewrite a materialised follow-up action');
closeOrganiser();

const recommendationField = document.querySelector('[data-question-id="q-p2-error-location"][data-input-key="recommendation"]');
assert(!!recommendationField, 'the failing check still carries its recommendation field');
recommendationField.value = 'Rewrite the error summary for the whole service.';
input(recommendationField);
assert(followUps()[2].text === ownText, 'a later change to the source recommendation never rewrites the follow-up action');
assert(followUps().length === 3, 'a changed source recommendation creates no extra follow-up action');

// ---- discarding is final ----

organiser = openOrganiser();
click(organiser.querySelector('.followup-action-card[data-i="2"] .fu-remove'));
assert(followUps().length === 2, 'Delete follow-up action removes it');
assert((stored().dismissedFollowUpSuggestions || []).includes('q-p2-error-location'),
	'discarding records the source behind the follow-up action as discarded');
closeOrganiser();
openOrganiser();
assert(followUps().length === 2, 'a discarded source is not created again on the next render');
closeOrganiser();

const organiserRoundTrip = items();

// ---- the plain form ----

setStructuredOrganiser(false);

assert(plainRows().length === 2, 'plain mode renders one field per follow-up action');
assert(!document.querySelector('.follow-up-manager .fu-organise'), 'plain mode does not offer the organiser');
assert(items() === organiserRoundTrip, 'turning the organiser off leaves the stored follow-up actions unchanged');

const firstRow = plainRows()[0];
assert(!!firstRow.querySelector('label.field-label .fu-text'), 'each plain follow-up action has a labelled text field');
assert(!firstRow.querySelector('[draggable="true"]') && firstRow.getAttribute('draggable') !== 'true', 'plain rows are not draggable');
assert(!document.querySelector('.follow-up-manager fieldset, .follow-up-manager .fu-page-check'),
	'plain rows ask nothing about pages');
assert(/Keyboard/i.test(firstRow.querySelector('.followup-plain-sources')?.textContent || ''), 'attached source criteria are shown on the plain row');

// The regression this editor exists to remove: typing must not wipe pages.
const beforeText = JSON.parse(organiserRoundTrip);
const textField = firstRow.querySelector('.fu-text');
textField.value = 'Ensure keyboard access works on the filter chips now';
input(textField);
assert(followUps().length === 2, 'editing plain text does not rebuild the follow-up action list');
assert(followUps()[0].text === 'Ensure keyboard access works on the filter chips now', 'editing plain text writes the follow-up action text');
assert(JSON.stringify(followUps()[0].pages) === JSON.stringify(beforeText[0].pages), 'editing plain text keeps the page assignments');
assert(JSON.stringify(followUps()[0].sourceRecommendations) === JSON.stringify(beforeText[0].sourceRecommendations), 'editing plain text keeps the attached source criteria');
assert(followUps()[1].text === beforeText[1].text, 'editing one plain follow-up action leaves the others alone');

// Add and discard are native buttons in the page itself.
const idsBeforeAdd = ids();
click(document.querySelector('.follow-up-manager .fu-add-plain'));
assert(plainRows().length === 3 && followUps().length === 3, 'Add follow-up action appends an empty follow-up action');
assert(followUps()[2].text === '' && Array.isArray(followUps()[2].pages), 'the new follow-up action starts empty with its own page list');
assert(/^fu-\d+$/.test(String(followUps()[2].id)) && !idsBeforeAdd.includes(followUps()[2].id),
	'the new follow-up action is stored with an id no other follow-up action holds');
assert(JSON.stringify(ids().slice(0, 2)) === JSON.stringify(idsBeforeAdd),
	'adding a follow-up action renames none of the others');
const addedText = plainRows()[2].querySelector('.fu-text');
addedText.value = 'Retest the booking journey after the fix.';
input(addedText);
assert(followUps()[2].text === 'Retest the booking journey after the fix.', 'the new follow-up action accepts text');
click(plainRows()[2].querySelector('.fu-remove'));
assert(plainRows().length === 2 && followUps().length === 2, 'Delete follow-up action deletes only that follow-up action');
assert(followUps()[0].text === 'Ensure keyboard access works on the filter chips now', 'discarding a follow-up action leaves the others intact');

// Discarding a materialised follow-up action in plain mode also holds.
click(plainRows()[0].querySelector('.fu-remove'));
assert(followUps().length === 1 && (stored().dismissedFollowUpSuggestions || []).includes('q-p2-keyboard-access'),
	'discarding in plain mode records its source as discarded too');
assert(followUps().length === 1, 'the discarded source is not created again in plain mode');
assert(!/has no page reference/i.test(exportReviewText()), 'the pre-export review asks nothing about pages in plain mode');

// Toggling back is a re-render and nothing else.
const plainSnapshot = items();
setStructuredOrganiser(true);
assert(items() === plainSnapshot, 'turning the organiser back on leaves the stored follow-up actions unchanged');
assert(!!document.querySelector('.follow-up-manager .fu-organise'), 'the organiser button returns with the organiser mode');
assert(!/has no page reference/i.test(exportReviewText()), 'the pre-export review asks nothing about pages in organiser mode');

setStructuredOrganiser(false);
assert(items() === plainSnapshot, 'a second toggle still round-trips the stored follow-up actions unchanged');
assert(plainRows().length === 1 && plainRows()[0].querySelector('.fu-text').value === 'Provide visible focus indicators throughout.',
	'plain mode re-renders the stored follow-up actions after the round trip');

// The mode is also a switch at the head of the follow-up section, the same
// setting as the one on Settings › Audit screen.
const sectionSwitch = document.querySelector('#linear-mode-container .followup-structured-toggle');
assert(!!sectionSwitch && sectionSwitch.checked === false, 'the follow-up section carries the organiser switch, following the setting');
sectionSwitch.focus();
sectionSwitch.click();
assert(sectionSwitch.isConnected && document.activeElement === sectionSwitch, 'the switch keeps focus as the section below it changes');
assert(!!document.querySelector('.follow-up-manager .fu-organise'), 'turning the organiser on in the section brings it back');
assert(!('followupStructured' in JSON.parse(window.localStorage.getItem('a11yLinearWorkspaceSettings') || '{}')),
	'returning to the preset default clears the stored override');
assert(items() === plainSnapshot, 'setting the mode from the section leaves the stored follow-up actions unchanged');
assert(!('followUpItems' in JSON.parse(window.localStorage.getItem('a11yLinearWorkspaceSettings') || '{}')),
	'the mode setting stores no audit data of its own');

// ---- a source matching a follow-up action already written attaches to it ----
// The follow-up action left is the hand-made one, holding no source id. Writing the
// same sentence as a failing check's recommendation must not produce a second
// copy of it.
const HAND_MADE = 'Provide visible focus indicators throughout.';
assert(followUps().length === 1 && followUps()[0].text === HAND_MADE && !followUps()[0].sourceRecommendations.length,
	'the follow-up action left was written by hand and holds no source');
const focusRecommendation = document.querySelector('[data-question-id="q-p2-focus-visible"][data-input-key="recommendation"]');
assert(!!focusRecommendation, 'the failing check with nothing recommended yet carries its recommendation field');
focusRecommendation.value = ` ${HAND_MADE.toUpperCase()}  `;
input(focusRecommendation);
assert(followUps().length === 1,
	'a source recommendation matching a follow-up action already written creates no duplicate');
assert(followUps()[0].text === HAND_MADE, 'the follow-up action keeps the auditor\'s own wording');
assert(followUps()[0].sourceRecommendations.includes('q-p2-focus-visible'),
	'the matching source attaches to the follow-up action that already said it');
assert(followUps()[0].pages.includes('help') && followUps()[0].pages.includes('form'),
	'attaching the source unions its pages onto the follow-up action');
openOrganiser();
closeOrganiser();
assert(followUps().length === 1 && followUps()[0].sourceRecommendations.filter(qid => qid === 'q-p2-focus-visible').length === 1,
	'a later render neither duplicates the follow-up action nor re-records the source');

// ---- a follow-up action's pages follow its sources ----
['home', 'form'].forEach(id => click(document.querySelector(`#linear-mode-container [data-question-id="q-p2-focus-visible"] .page-tag[data-page-id="${id}"]`)));
assert(JSON.stringify([...followUps()[0].pages].sort()) === JSON.stringify(['help', 'home']),
	'a page the source no longer names leaves the action, and a page the action held by itself stays', JSON.stringify(followUps()[0].pages));

console.log(failures ? `\nFAILED (${failures})` : '\nAll follow-up action checks passed');
process.exit(failures ? 1 : 0);
