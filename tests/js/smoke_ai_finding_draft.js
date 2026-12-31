// Focused smoke for AI finding-description drafting from structured evidence.
//
// The action is offered only beside an empty report-wording field on a failing
// check, and only once at least two of the affected item, the observed
// behaviour and the user impact are recorded. Proves the request carries those
// structured fields with the question, the mapped criteria and the page names;
// the draft renders beside the field and never in it, as the shared
// suggestion component with Insert and Dismiss; focus moves to Insert when the
// auditor pressed the trigger and waited; Insert travels the field's own input
// path, stamps provenance 'ai' and leaves focus in the field after the draft;
// editing clears the flag; wording typed after the draft arrived makes it
// stale; Dismiss and Escape leave the field empty; a thin record is told what
// to fill in rather than watched being invented; and an 'uncertain' answer
// renders nothing.
//
// Run: node tests/js/smoke_ai_finding_draft.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems } = require('./helpers/ai-suggestion');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const FettleAi = require(path.join(__dirname, '..', '..', 'app', 'fettle-ai.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.findingDraft;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const OWN_SENTENCE = 'The filter chips were skipped by the Tab key.';
const QID = 'q-p2-keyboard-access';
const DRAFT = 'On Branch search the filter chips cannot be reached with Tab, so keyboard users cannot narrow the results.';

function draftReply(overrides = {}) {
	return chatReply(Object.assign({
		description: DRAFT,
		missing_inputs: [],
		uncertain: false,
	}, overrides));
}

const slot = kit => kit.document.querySelector(`.ai-report-slot[data-question-id="${QID}"]`);
const field = kit => kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] textarea[data-input-key="reportText"]`);

async function boot(completions, options = {}) {
	const kit = await bootAiWorkbench(Object.assign({
		audit: sampleAudit(),
		features: { 'finding-description-draft': true },
		completions,
	}, options));
	installExecCommand(kit.window);
	return kit;
}

async function run() {
	console.log('Workbench AI finding-description drafting');

	// ---- 1. offered, sent, rendered, accepted -----------------------------
	{
		const kit = await boot([{ status: 200, json: draftReply() }]);
		const action = slot(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the action is offered beside an empty report-wording field',
			!!action && action.dataset.aiFeature === 'finding-description-draft' && action.dataset.aiScope === QID);
		check('the action names what it does', action.textContent === COPY.action);
		check('the field it belongs to is empty', String(field(kit).value || '') === '');

		kit.click(action);
		await kit.settle(120);

		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context))
				=== JSON.stringify(['component', 'observed', 'impact', 'questionText', 'mappedCriteria', 'samplePageNames', 'screenshotPresent']),
			Object.keys(context).join(', '));
		check('the recorded observations are what travel',
			context.component === 'the filter chip row'
			&& context.observed === 'the filter chips cannot be reached with Tab'
			&& context.impact === 'keyboard users cannot narrow the results');
		check('only the pages this failure was recorded against travel',
			JSON.stringify(context.samplePageNames) === JSON.stringify(['Branch search']), JSON.stringify(context.samplePageNames));
		check('whether a screenshot is attached travels as a fact, not as an image',
			context.screenshotPresent === false && !JSON.stringify(kit.sentBody()).includes('data:image'));
		check('no page address reaches the request', !JSON.stringify(kit.sentBody()).includes('example.test'));

		const proposal = slot(kit).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the draft renders beside the field', !!proposal);
		check('the draft carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('the draft is the shared suggestion component, with Insert and Dismiss',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).join('; '));
		check('a draft into an empty field is shown whole, not as a diff',
			proposal.querySelector('.ai-proposal-text')?.textContent === DRAFT && !proposal.querySelector('.ai-diff'));
		check('the field is still empty while the draft stands', String(field(kit).value || '') === '');
		const insert = proposal.querySelector('.ai-suggestion-primary');
		check('focus moved from the trigger the auditor pressed to Insert', kit.document.activeElement === insert);
		await kit.settle(30);
		check('the arrival is announced with the key to press',
			kit.announced() === `${SUGGESTION.draftReady} ${SUGGESTION.pressInsert}`, kit.announced());

		const execCalls = installExecCommand(kit.window);
		kit.click(insert);
		check('the draft reaches the field through insertText',
			execCalls.some(call => call.command === 'insertText' && call.value === DRAFT), JSON.stringify(execCalls));
		check('the field now holds the draft', field(kit).value === DRAFT);
		check('focus is in the field, with the caret after the draft',
			kit.document.activeElement === field(kit) && field(kit).selectionStart === DRAFT.length);
		check('a status line says the draft was inserted and how to undo it',
			slot(kit).querySelector('.ai-suggestion-status')?.textContent === SUGGESTION.insertedStatus);
		const provenance = kit.stored().checklist[QID].reportTextProvenance;
		check('the field\'s own provenance records the AI source', provenance.source === 'ai', JSON.stringify(provenance));
		check('the stamp records the feature and its prompt version',
			provenance.ai.feature === 'finding-description-draft'
			&& provenance.ai.promptVersion === FettleAi.featureById('finding-description-draft').promptVersion);
		check('the visible flag stands beside the field',
			!!kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] .ai-draft-flag`));
		check('the polish action now takes the drafting action\'s place',
			slot(kit).querySelector('.ai-action-btn') === null
			|| slot(kit).querySelector('.ai-action-btn').dataset.aiFeature === 'criterion-prose-polish');

		kit.type(field(kit), `${DRAFT} Confirmed on retest.`);
		kit.flush();
		const edited = kit.stored().checklist[QID].reportTextProvenance;
		check('the auditor\'s first edit moves the source to edited',
			edited.source === 'edited' && edited.upstreamSource === 'ai', JSON.stringify(edited));
		check('the flag goes with the edit',
			!kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] .ai-draft-flag`));
		await kit.close();
	}

	// ---- 2. discarding leaves the field empty ------------------------------
	{
		const kit = await boot([{ status: 200, json: draftReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('Dismiss removes the draft', !slot(kit).querySelector('.ai-proposal'));
		check('Dismiss leaves the field empty', String(field(kit).value || '') === '');
		check('nothing was written to the audit', !(kit.stored().checklist[QID].reportText || '').trim());
		check('focus goes back to the field', kit.document.activeElement === field(kit));
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: draftReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		kit.key(kit.document.activeElement, 'Escape');
		check('Escape on Insert dismisses the draft', !slot(kit).querySelector('.ai-proposal'));
		check('Escape puts focus back in the empty field',
			kit.document.activeElement === field(kit) && String(field(kit).value || '') === '');
		await kit.close();
	}

	// ---- 2b. wording typed after the draft arrived -------------------------
	{
		const kit = await boot([{ status: 200, json: draftReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		field(kit).focus();
		kit.type(field(kit), OWN_SENTENCE);
		const stale = slot(kit).querySelector('.ai-suggestion');
		check('a draft for a field that now holds wording says the wording has changed',
			!!stale && stale.querySelector('.ai-suggestion-stale')?.textContent === SUGGESTION.stale);
		check('its Insert is disabled', stale.querySelector('.ai-suggestion-primary').disabled === true);
		kit.click(stale.querySelector('.ai-suggestion-primary'));
		check('the auditor\'s wording is never written over', field(kit).value === OWN_SENTENCE);
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('the stale draft can still be dismissed', !slot(kit).querySelector('.ai-suggestion'));
		await kit.close();
	}

	// ---- 3. a thin record is told what to fill in --------------------------
	{
		const audit = sampleAudit();
		audit.checklist[QID] = { answer: 'no', pages: ['search'], observed: 'the filter chips cannot be reached with Tab' };
		const kit = await bootAiWorkbench({ audit, features: { 'finding-description-draft': true }, completions: [{ status: 200, json: draftReply() }] });
		check('one recorded observation offers no drafting action', !slot(kit).querySelector('.ai-action-btn'));
		check('it names what to record instead',
			slot(kit).textContent.trim() === COPY.needsEvidence, slot(kit).textContent);
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	// ---- 4. the model names what was left out ------------------------------
	{
		const audit = sampleAudit();
		delete audit.checklist[QID].impact;
		const kit = await bootAiWorkbench({
			audit,
			features: { 'finding-description-draft': true },
			completions: [{ status: 200, json: draftReply({ missing_inputs: ['impact'] }) }],
		});
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an empty observation is named rather than invented',
			slot(kit).textContent.includes(COPY.missingHeading)
			&& slot(kit).textContent.includes(WorkbenchCopy.ai.fieldLabels.impact), slot(kit).textContent);
		await kit.close();
	}

	// ---- 5. uncertain renders nothing --------------------------------------
	{
		const kit = await boot([{ status: 200, json: draftReply({ uncertain: true }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an uncertain answer renders no draft', !slot(kit).querySelector('.ai-proposal'));
		await kit.close();
	}

	// ---- 6. a passing check is never offered a failure draft ---------------
	{
		const kit = await boot([{ status: 200, json: draftReply() }]);
		const passing = kit.document.querySelector('.ai-report-slot[data-question-id="q-p1-page-title"]');
		check('a check recorded as passing is offered no finding draft',
			!passing.querySelector('.ai-action-btn[data-ai-feature="finding-description-draft"]'));
		await kit.close();
	}

	// ---- 7. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: draftReply() }], { features: {} });
		check('with the feature toggle off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: draftReply() }], { enabled: false, features: { 'finding-description-draft': true } });
		check('with the master switch off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI finding-description drafting checks passed');
	process.exit(failures ? 1 : 0);
}

run();
