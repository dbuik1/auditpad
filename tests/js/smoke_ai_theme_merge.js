// Focused smoke for the AI theme-merge suggestion in the action-point organiser.
//
// Merging follow-up actions is destructive, and over-grouping is the failure mode,
// so this smoke pins the mitigation the catalogue names: the suggestion only
// ticks the merge checkboxes the auditor would tick themselves. It never
// merges, never picks the target, and never writes to the audit. It also pins
// the request against a golden fixture, the drop of a group naming an action
// point that was never sent, the drop of a group of fewer than two, and that a
// structural change to the list takes the suggestion with it.
//
// Run: node tests/js/smoke_ai_theme_merge.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const Exemplars = require(path.join(__dirname, '..', '..', 'app', 'ai-exemplars.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.themeMerge;
const ACTIONS = [
	'Add text alternatives to the banner images on the home page.',
	'Give the branch search filter chips an accessible name.',
	'Add text alternatives to the staff photographs.',
];
const LABEL = 'Text alternatives';
const SHARED_FIX = 'Write alt text for every decorative and informative image in the media library.';

function auditWithActions() {
	return sampleAudit({ followUpItems: ACTIONS.map(text => ({ text, pages: [], sourceRecommendations: [] })) });
}

function mergeReply(groups) {
	return chatReply({ groups: groups || [{ label: LABEL, indices: [0, 2], shared_fix: SHARED_FIX }] });
}

function openOrganiser(kit) {
	kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
	return kit.document.querySelector('.followup-organiser-overlay');
}

const slot = kit => kit.document.querySelector('.followup-organiser-overlay .ai-theme-merge-slot');
const boxes = kit => Array.from(kit.document.querySelectorAll('.followup-organiser-overlay .followup-action-check'));

async function boot(completions, options = {}) {
	return bootAiWorkbench(Object.assign({
		audit: auditWithActions(),
		features: { 'action-point-theme-merge': true },
		completions,
	}, options));
}

async function run() {
	console.log('Workbench AI action-point theme merge');

	// ---- 1. the whole route, from the action to the ticked boxes ----------
	{
		const kit = await boot([{ status: 200, json: mergeReply() }]);
		const overlay = openOrganiser(kit);
		check('the organiser opens as a dialog', !!overlay && overlay.getAttribute('aria-modal') === 'true');
		const action = slot(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the action sits in the organiser toolbar area beside the merge control',
			!!action && !!overlay.querySelector('.followup-organiser-toolbar .followup-merge-selected'));
		check('the action names what it does', action.textContent === COPY.action);
		check('nothing is sent before the auditor asks', kit.completions().length === 0);
		check('no merge checkbox is ticked to begin with', boxes(kit).every(box => box.checked === false));

		kit.click(action);
		await kit.settle(120);

		const body = kit.sentBody();
		check('one request was sent', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id',
			body.response_format.json_schema.name === 'action-point-theme-merge',
			JSON.stringify(body.response_format));
		check('the task, the reply shape and the example texts come from the writing style',
			body.messages[0].content.includes('Find action points from one accessibility audit')
			&& body.messages[0].content.includes('<<<AUDITPAD-DATA:EXAMPLES>>>') && Exemplars.forFeature('action-point-theme-merge').some(record => record.output.groups.some(group => body.messages[0].content.includes(group.shared_fix))));
		const context = kit.sentContext();
		check('the context carries exactly the field the manifest declares',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['actionTexts']),
			Object.keys(context).join(', '));
		check('every follow-up action travels under the index the answer must use',
			JSON.stringify(context.actionTexts) === JSON.stringify(ACTIONS.map((text, index) => ({ index, text }))),
			JSON.stringify(context.actionTexts));
		check('no page name or address reaches the request',
			!JSON.stringify(body).includes('example.test') && !JSON.stringify(body).includes('Branch search'));

		const proposal = slot(kit).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the suggestion renders in the organiser', !!proposal);
		check('it carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('it names the group and the shared fix',
			proposal.textContent.includes(LABEL) && proposal.textContent.includes(SHARED_FIX));
		check('it lists the follow-up actions it groups',
			proposal.textContent.includes('Follow-up action 1') && proposal.textContent.includes('Follow-up action 3'));
		check('nothing is ticked by the suggestion alone', boxes(kit).every(box => box.checked === false));
		check('the audit is untouched',
			JSON.stringify(kit.stored().followUpItems.map(item => item.text)) === JSON.stringify(ACTIONS));

		const select = proposal.querySelector('.ai-theme-merge-select');
		check('the select action names the group it would tick',
			select.getAttribute('aria-label') === COPY.selectLabel(LABEL));
		kit.click(select);
		check('selecting ticks exactly the group\'s follow-up actions',
			JSON.stringify(boxes(kit).map(box => box.checked)) === JSON.stringify([true, false, true]),
			JSON.stringify(boxes(kit).map(box => box.checked)));
		check('nothing merged on its own',
			kit.stored().followUpItems.length === 3
			&& kit.document.querySelectorAll('.followup-organiser-overlay .followup-action-card').length === 3);
		check('the merge target is still the auditor\'s to choose',
			kit.document.querySelector('.followup-organiser-overlay .followup-merge-target').value === '0');

		// ---- discarding ---------------------------------------------------
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('discarding removes the suggestion', !slot(kit).querySelector('.ai-proposal'));
		check('discarding leaves the ticks the auditor now owns',
			JSON.stringify(boxes(kit).map(box => box.checked)) === JSON.stringify([true, false, true]));
		await kit.close();
	}

	// ---- 2. a merge takes the suggestion with it ---------------------------
	{
		const kit = await boot([{ status: 200, json: mergeReply() }]);
		openOrganiser(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		kit.click(slot(kit).querySelector('.ai-theme-merge-select'));
		kit.click(kit.document.querySelector('.followup-organiser-overlay .followup-merge-selected'));
		check('the auditor\'s own merge still merges',
			kit.stored().followUpItems.length === 2, String(kit.stored().followUpItems.length));
		check('a suggestion made about the old list does not survive the merge',
			!slot(kit).querySelector('.ai-proposal'));
		check('the action is offered again for the list as it now stands',
			!!slot(kit).querySelector('.ai-action-btn'));
		await kit.close();
	}

	// ---- 3. groups that cannot be trusted are dropped ----------------------
	{
		const kit = await boot([{ status: 200, json: mergeReply([{ label: LABEL, indices: [0, 9], shared_fix: SHARED_FIX }]) }]);
		openOrganiser(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a group naming a follow-up action that was never sent is dropped whole',
			!slot(kit).querySelector('.ai-proposal'));
		check('the surface says nothing was offered',
			slot(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: mergeReply([
			{ label: LABEL, indices: [1, 1], shared_fix: SHARED_FIX },
			{ label: 'Keyboard', indices: [0, 1], shared_fix: 'Fix the focus order.' },
		]) }]);
		openOrganiser(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		const proposal = slot(kit).querySelector('.ai-proposal');
		check('a group of fewer than two follow-up actions renders nothing',
			!!proposal && !proposal.textContent.includes(LABEL), proposal && proposal.textContent);
		check('the groups that survive still render', proposal.textContent.includes('Keyboard'));
		await kit.close();
	}

	// ---- 4. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: mergeReply() }], { features: {} });
		const overlay = openOrganiser(kit);
		check('with the feature toggle off, no action is offered',
			!overlay.querySelector('.ai-theme-merge-slot .ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: mergeReply() }], { enabled: false, features: { 'action-point-theme-merge': true } });
		const overlay = openOrganiser(kit);
		check('with the master switch off, no action is offered',
			!overlay.querySelector('.ai-theme-merge-slot .ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI theme-merge checks passed');
	process.exit(failures ? 1 : 0);
}

run();
