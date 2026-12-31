// Focused smoke for the writing-help mode on Settings › AI help.
//
// Writing help either works in the house style – drafting empty fields and
// suggesting rewrites – or proofreads only, correcting the auditor's own
// wording and drafting nothing. This smoke drives the real Workbench and pins
// the choice in Settings › AI help › Writing help: a list with the default
// chosen, saved the moment it changes, and stored only when it differs from
// the default. It
// pins what the choice does: a drafting feature is held back with a note
// naming where to go next, a rewrite becomes a proofread under its own label
// and heading, an accepted correction marks the wording as the auditor's own
// edited text, and a theme merge finds groups without writing a shared fix.
//
// Run: node tests/js/smoke_ai_writing_mode.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems } = require('./helpers/ai-marking');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const FEATURES = WorkbenchCopy.aiFeatures;
const QID = 'q-p1-alttext-exists';
const WRITTEN = 'Images on the home page carry no text alternative, measured at 3.1:1.';
const CORRECTED = 'Images on the home page carry no text alternatives, measured at 3.1:1.';
const REWORDED = 'The home page images lacked any alternative, and the contrast was 3.1:1 throughout the page.';

const reportSlot = kit => kit.document.querySelector(`.ai-report-slot[data-question-id="${QID}"]`);
const reportField = kit => kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] textarea[data-input-key="reportText"]`);
const storedSettings = kit => JSON.parse(kit.window.localStorage.getItem('a11yAiSettings') || '{}');

function openSettings(kit) {
	openSettingsPage(kit.document, 'ai');
	return kit.document.querySelector('.ai-settings-overlay');
}

function choose(kit, overlay, value) {
	const list = overlay.querySelector('#ai-writing-mode');
	list.value = value;
	list.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
}

async function openSummaryEditor(kit) {
	kit.click(kit.document.querySelector('#linear-mode-container .summary-editor-open-btn'));
	await kit.settle(10);
	return kit.document.querySelector('.summary-editor-modal');
}

async function run() {
	console.log('Workbench AI writing-help mode');

	// ---- 1. the choice on Settings › AI help ------------------------------------
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'criterion-prose-polish': true, 'summary-draft': true },
		});
		check('an auditor who never chose has no mode stored', !('writingMode' in storedSettings(kit)));
		check('the rewrite action is offered under its house-style label',
			reportSlot(kit).querySelector('.ai-action-btn')?.textContent === FEATURES.polish.action);

		const overlay = openSettings(kit);
		const list = overlay.querySelector('[data-ai-card="writing"] #ai-writing-mode');
		check('Writing help offers both modes, with a label and the default chosen',
			!!list && list.labels.length === 1 && list.value === 'house-style'
			&& JSON.stringify(Array.from(list.options, option => option.value)) === JSON.stringify(['house-style', 'proofread']));

		choose(kit, overlay, 'proofread');
		check('choosing Proofread only saves it at once, with no Save press', storedSettings(kit).writingMode === 'proofread');
		const proofreadAction = reportSlot(kit).querySelector('.ai-action-btn');
		check('the action beside the wording is redrawn as a proofread',
			proofreadAction?.textContent === FEATURES.polish.proofreadAction, proofreadAction && proofreadAction.textContent);
		check('the redrawn action is still marked as AI', aiTriggerProblems(proofreadAction).length === 0, aiTriggerProblems(proofreadAction).join('; '));

		choose(kit, overlay, 'house-style');
		check('choosing House style again stores nothing, as it is the default', !('writingMode' in storedSettings(kit)));
		check('the action beside the wording is a rewrite again',
			reportSlot(kit).querySelector('.ai-action-btn')?.textContent === FEATURES.polish.action);

		choose(kit, overlay, 'proofread');
		kit.click(overlay.querySelector('[data-act="save"]'));
		check('saving the connection keeps the mode',
			storedSettings(kit).writingMode === 'proofread', JSON.stringify(storedSettings(kit)));
		closeSettings(kit.document);
		check('reopened, the page shows the mode in force', openSettings(kit).querySelector('#ai-writing-mode').value === 'proofread');
		// The dialog asks the service which models the key may use; that
		// answer lands after a moment and must find the page still open.
		await kit.settle(120);
		await kit.close();
	}

	// ---- 2. drafting features are held back, with the way on ---------------
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true, 'report-proofread': true },
			writingMode: 'proofread',
		});
		const editor = await openSummaryEditor(kit);
		const slot = editor.querySelector('.ai-summary-slot');
		check('no summary draft is offered under Proofread only', !slot.querySelector('.ai-action-btn[data-ai-feature="summary-draft"]'));
		const proofread = slot.querySelector('.ai-proofread-slot[data-ai-scope="summary"]');
		check('the summary is offered a proofread of its own in place of the draft', !!proofread && !slot.querySelector('.ai-summary-mode-note'));
		check('nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			writingMode: 'proofread',
		});
		const editor = await openSummaryEditor(kit);
		const note = editor.querySelector('.ai-summary-slot .ai-summary-mode-note');
		check('with the report proofread off, the note names the setting that brings drafting back',
			!!note && note.textContent === `${FEATURES.summary.proofreadOnly} ${FEATURES.summary.proofreadOnlySwitch}`, note && note.textContent);
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({ audit: sampleAudit(), features: {}, writingMode: 'proofread' });
		const editor = await openSummaryEditor(kit);
		check('with the summary draft switched off, no note is shown', !editor.querySelector('.ai-summary-slot .ai-summary-mode-note'));
		await kit.close();
	}

	// ---- 3. a proofread of one check's wording -----------------------------
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'criterion-prose-polish': true },
			writingMode: 'proofread',
			completions: [{ status: 200, json: chatReply({ rewritten: CORRECTED, changes: ['Corrected alternative to alternatives'], uncertain: false }) }],
		});
		installExecCommand(kit.window);
		const action = reportSlot(kit).querySelector('.ai-action-btn');
		check('the action is named as a proofread', action.textContent === FEATURES.polish.proofreadAction);
		kit.click(action);
		const busy = reportSlot(kit).querySelector('.ai-action-btn');
		check('while it runs it reads as proofreading', busy.textContent === FEATURES.polish.proofreadBusy, busy.textContent);
		await kit.settle(150);
		const system = kit.sentBody().messages[0].content;
		check('the request asks for a proofread, from the writing style',
			system.includes('Proofread the auditor\'s report wording for one check') && system.includes('Correct only spelling, grammar, punctuation'));
		const frame = reportSlot(kit).querySelector('.ai-suggestion');
		check('the suggestion is headed as corrections', !!frame && frame.textContent.includes(FEATURES.polish.proofreadHeading), frame && frame.textContent.slice(0, 200));
		check('what the proofread corrected sits behind its own disclosure',
			frame.querySelector('details summary')?.textContent === FEATURES.polish.proofreadChangesHeading);
		kit.click(reportSlot(kit).querySelector('.ai-suggestion-primary'));
		check('accepting applies the correction', reportField(kit).value === CORRECTED, reportField(kit).value);
		const provenance = kit.stored().checklist[QID].reportTextProvenance;
		check('a correction of the auditor\'s own wording leaves it marked as their edited text',
			provenance.source === 'edited' && provenance.upstreamSource === 'ai', JSON.stringify(provenance));
		check('the AI trail is kept with the feature and the mode',
			provenance.ai.feature === 'criterion-prose-polish' && provenance.ai.mode === 'proofread', JSON.stringify(provenance.ai));
		check('no AI draft flag stands beside the corrected wording',
			!kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] .ai-draft-flag`));
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'criterion-prose-polish': true },
			writingMode: 'proofread',
			completions: [{ status: 200, json: chatReply({ rewritten: REWORDED, changes: ['Rewrote the sentence'], uncertain: false }) }],
		});
		kit.click(reportSlot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		check('a reply that rewrites the wording instead of correcting it is not offered',
			!reportSlot(kit).querySelector('.ai-suggestion'));
		check('the slot says nothing was offered',
			reportSlot(kit).querySelector('.ai-proposal-status')?.textContent === FEATURES.nothing,
			reportSlot(kit).querySelector('.ai-proposal-status')?.textContent);
		check('the wording is untouched', reportField(kit).value === WRITTEN);
		await kit.close();
	}

	// ---- 4. a theme merge finds groups and writes no shared fix -------------
	{
		const actions = [
			'Add text alternatives to the banner images on the home page.',
			'Give the branch search filter chips an accessible name.',
			'Add text alternatives to the staff photographs.',
		];
		const kit = await bootAiWorkbench({
			audit: sampleAudit({ followUpItems: actions.map(text => ({ text, pages: [], sourceRecommendations: [] })) }),
			features: { 'action-point-theme-merge': true },
			writingMode: 'proofread',
			completions: [{ status: 200, json: chatReply({ groups: [{ label: 'Text alternatives', indices: [0, 2] }] }) }],
		});
		kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
		const slot = kit.document.querySelector('.followup-organiser-overlay .ai-theme-merge-slot');
		kit.click(slot.querySelector('.ai-action-btn'));
		await kit.settle(120);
		const body = kit.sentBody();
		const groupSchema = body.response_format.json_schema.schema.properties.groups.items;
		check('the reply shape asks for groups with no shared fix', !('shared_fix' in groupSchema.properties) && !groupSchema.required.includes('shared_fix'),
			JSON.stringify(groupSchema));
		check('the task asks for no new instruction', body.messages[0].content.includes('Write no new instruction.'));
		const proposal = slot.querySelector('.ai-proposal');
		check('the groups still render, with their label', !!proposal && proposal.textContent.includes('Text alternatives'));
		check('no shared-fix line is drawn', !proposal.querySelector('.ai-theme-merge-fix'));
		kit.click(proposal.querySelector('.ai-theme-merge-select'));
		const boxes = Array.from(kit.document.querySelectorAll('.followup-organiser-overlay .followup-action-check'));
		check('selecting a group still ticks its follow-up actions',
			JSON.stringify(boxes.map(box => box.checked)) === JSON.stringify([true, false, true]));
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI writing-mode checks passed');
	process.exit(failures ? 1 : 0);
}

run();
