// Focused smoke: a question card shows every optional module whose text the
// report prints, whatever the workspace settings or preset say.
//
// The preview and the Word report print a check's structured details
// (affected component, observed behaviour, user impact) whenever they hold
// text. A card that hid them left the Report wording box looking empty while
// the report printed sentences the auditor could not see or edit there.
//
// What this pins:
//   * structured details holding text are shown on the default preset;
//   * they stay shown with the structured modules switched off in the
//     workspace settings, and on the Barebones preset;
//   * a module without text still follows the settings;
//   * a module the card itself turned off, whose text the report then leaves
//     out, stays hidden;
//   * the card's module chooser keeps a module holding printed text ticked
//     and unavailable, with a hint that says how to remove it.
//
// Run: node tests/js/smoke_module_fields_with_text.js   (requires jsdom)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', () => {});

const { bootWorkbench } = require('./helpers/boot-workbench');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); return; }
	failures += 1;
	console.error('  FAIL ' + msg);
}

const WITH_TEXT = 'q-p1-alttext-exists';
const WITHOUT_TEXT = 'q-p1-alttext-infographic';

function audit() {
	return {
		projectDetails: { 'project-title': 'Invented module test' },
		samplePages: [],
		checklist: {
			[WITH_TEXT]: {
				answer: 'no',
				component: 'Invented image link',
				observed: 'The invented image had no text alternative.',
				impact: 'Screen reader users hear only that a link exists.',
				details: 'An invented additional note.',
				optionalFields: { details: false },
			},
			[WITHOUT_TEXT]: { answer: 'no' },
		},
		findings: [],
		followUpItems: [],
	};
}

function boot(preset, settings) {
	return bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', JSON.stringify(audit()));
			if (preset) win.localStorage.setItem('a11yLinearWorkspacePreset', preset);
			if (settings) win.localStorage.setItem('a11yLinearWorkspaceSettings', JSON.stringify(settings));
		},
	});
}

function panel(document, qId, key) {
	return document.querySelector(`.linear-evidence-editor[data-question-id="${qId}"] .linear-optional-panel[data-optional-key="${key}"]`);
}

function shown(document, qId, key) {
	const node = panel(document, qId, key);
	return !!node && node.classList.contains('is-open') && !node.querySelector('.linear-optional-body').classList.contains('is-hidden');
}

function fieldValue(document, qId, key) {
	return document.querySelector(`.linear-evidence-editor[data-question-id="${qId}"] [data-input-key="${key}"]`)?.value || '';
}

console.log('Default preset');
{
	const { document, close } = boot(null, null);
	assert(shown(document, WITH_TEXT, 'structuredDraft'), 'structured details holding text are shown');
	assert(fieldValue(document, WITH_TEXT, 'component') === 'Invented image link', 'the shown field carries the stored text');
	assert(!shown(document, WITHOUT_TEXT, 'structuredDraft'), 'structured details without text follow the preset and stay hidden');
	assert(!shown(document, WITH_TEXT, 'details'), 'a module the card turned off stays hidden, as the report leaves its text out');

	const toggle = document.querySelector(`.linear-evidence-editor[data-question-id="${WITH_TEXT}"] .linear-add-field-toggle`);
	toggle.click();
	const modal = document.querySelector('.linear-field-modal');
	const structuredChoice = modal?.querySelector('.linear-field-modal-choice[value="structuredDraft"]');
	assert(!!structuredChoice && structuredChoice.checked && structuredChoice.disabled,
		'the chooser keeps a module holding printed text ticked and unavailable');
	const hint = modal?.querySelector('#linear-field-modal-hint');
	assert(!!hint && hint.textContent === document.defaultView.WorkbenchCopy.checklistActions.moduleHoldsText
		&& structuredChoice.getAttribute('aria-describedby') === 'linear-field-modal-hint',
		'the chooser names how to remove a module holding text');
	const detailsChoice = modal?.querySelector('.linear-field-modal-choice[value="details"]');
	assert(!!detailsChoice && !detailsChoice.disabled, 'a module the report honours the card choice for stays available');
	modal.querySelector('[data-act="add"]').click();
	assert(shown(document, WITH_TEXT, 'structuredDraft'), 'applying the chooser leaves the structured details shown');
	close();
}

console.log('Structured modules switched off in workspace settings');
{
	const { document, close } = boot(null, { structuredModules: false });
	assert(shown(document, WITH_TEXT, 'structuredDraft'), 'structured details holding text are shown despite the setting');
	assert(!shown(document, WITHOUT_TEXT, 'structuredDraft'), 'structured details without text follow the setting');
	close();
}

console.log('Barebones preset');
{
	const { document, close } = boot('barebones', null);
	assert(shown(document, WITH_TEXT, 'structuredDraft'), 'structured details holding text are shown on Barebones');
	assert(!panel(document, WITHOUT_TEXT, 'structuredDraft'), 'a card without structured text keeps the Barebones layout');
	assert(!panel(document, WITH_TEXT, 'details'), 'Barebones still leaves out a module whose text the report leaves out');
	close();
}

if (failures) {
	console.error(`\n${failures} assertion(s) failed.`);
	process.exit(1);
}
console.log('\nAll module-with-text assertions passed.');
process.exit(0);
