// Focused smoke for AI action-point phrasing in the organiser.
//
// Proves the action sits on each card beside the audit-fact picker; the
// request carries only the action's own wording and the labels of the checks
// it came from; the rewrite renders as the shared suggestion component — one
// inline diff against the card's wording, with Accept and Dismiss — and never
// in the field; focus moves to Accept when the auditor pressed the trigger and
// waited, announced inside the organiser; Accept travels the field's own
// input path, applies only the changes kept, stamps provenance and leaves the
// derived sources alone; the auditor's next keystroke clears the flag;
// wording typed after the request makes the suggestion stale; Dismiss and
// Escape leave the wording as it was and the organiser open; a rewrite that
// does not open with a capitalised verb is dropped whole; the whole surface
// is absent when the feature is off; and a model chosen for this feature in
// AI settings is the one the request names and the stamp records.
//
// Run: node tests/js/smoke_ai_action_phrasing.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { section } = require('./helpers/boot-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems, diffProblems } = require('./helpers/ai-suggestion');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.actionPoint;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const ORIGINAL = 'the alt text thing needs sorting';
const REWRITTEN = 'Give every image on the home page a text alternative.';

function phrasingReply(overrides = {}) {
	return chatReply(Object.assign({ rewritten: REWRITTEN, verb: 'Give', uncertain: false }, overrides));
}

// The organiser settles its opening focus a moment after it appears; an
// auditor presses nothing inside it before then, and neither does the smoke.
async function openOrganiser(kit) {
	kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
	await kit.settle(10);
	return kit.document.querySelector('.followup-organiser-overlay');
}

const slot = overlay => overlay.querySelector('.ai-action-point-slot[data-index="0"]');
const field = overlay => overlay.querySelector('.followup-action-card[data-i="0"] .fu-text');

async function boot(completions, options = {}) {
	const kit = await bootAiWorkbench(Object.assign({
		audit: sampleAudit(),
		features: { 'action-point-phrasing': true },
		completions,
	}, options));
	installExecCommand(kit.window);
	return kit;
}

async function run() {
	console.log('Workbench AI action-point phrasing');

	// ---- 1. offered, sent, rendered, accepted -----------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }]);
		const overlay = await openOrganiser(kit);
		check('the organiser opens as a dialog', !!overlay && overlay.getAttribute('aria-modal') === 'true');
		const action = slot(overlay).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the action sits on the card, beside the audit-fact picker',
			!!action && !!action.closest('.followup-action-card')
			&& !!action.closest('.followup-action-card').querySelector('.audit-fact-picker'));
		check('the action names what it does', action.textContent === COPY.action);
		check('the card holds the auditor\'s own wording', field(overlay).value === ORIGINAL);

		kit.click(action);
		await kit.settle(120);

		const context = kit.sentContext();
		// An action point with no source checks sends no empty list: an empty
		// field tells the model nothing.
		check('the context carries only declared fields that hold something',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['actionText']),
			Object.keys(context).join(', '));
		check('the action point\'s own wording is what travels', context.actionText === ORIGINAL);
		check('no page content or page address reaches the request',
			!JSON.stringify(kit.sentBody()).includes('example.test'));

		const proposal = slot(kit.document.querySelector('.followup-organiser-overlay')).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the rewrite renders as a proposal on the card', !!proposal);
		check('the proposal carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('the rewrite is the shared suggestion component, with Accept and Dismiss',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.accept }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.accept }).join('; '));
		check('the rewrite is one inline diff against the card\'s wording',
			diffProblems(proposal.querySelector('.ai-diff')).length === 0, diffProblems(proposal.querySelector('.ai-diff')).join('; '));
		check('the field is untouched while the proposal stands',
			field(kit.document.querySelector('.followup-organiser-overlay')).value === ORIGINAL);
		check('focus moved from the trigger the auditor pressed to Accept',
			kit.document.activeElement === proposal.querySelector('.ai-suggestion-primary'));
		await kit.settle(200);
		const changeCount = proposal.querySelectorAll('.ai-diff-toggle').length;
		check('the arrival is announced inside the organiser, where it can be heard',
			kit.announced(proposal) === `${SUGGESTION.ready(changeCount)} ${SUGGESTION.pressAccept}`, kit.announced(proposal));

		const execCalls = installExecCommand(kit.window);
		kit.click(proposal.querySelector('.ai-suggestion-primary'));
		check('the wording reaches the field through insertText',
			execCalls.some(call => call.command === 'insertText' && call.value === REWRITTEN), JSON.stringify(execCalls));
		const live = kit.document.querySelector('.followup-organiser-overlay');
		check('the card now holds the rewrite', field(live).value === REWRITTEN);
		check('the audit holds the rewrite', kit.stored().followUpItems[0].text === REWRITTEN);
		const followUpId = kit.stored().followUpItems[0].id;
		const provenance = kit.stored().aiProvenance[`followUpItem:${followUpId}`];
		check('provenance is stamped against the action point',
			provenance && provenance.source === 'ai', JSON.stringify(provenance));
		check('the stamp records the feature and the host',
			provenance.ai.feature === 'action-point-phrasing' && provenance.ai.service === `127.0.0.1:${kit.mock.port}`);
		check('the derived sources are left exactly as they were',
			JSON.stringify(kit.stored().followUpItems[0].sourceRecommendations) === JSON.stringify([]));
		check('the visible flag stands beside the card',
			live.querySelector(`.ai-flag-slot[data-ai-flag-key="followUpItem:${followUpId}"] .ai-draft-flag`)?.textContent === WorkbenchCopy.ai.draftedFlag);
		check('the proposal is cleared once it has been accepted', !slot(live).querySelector('.ai-proposal'));
		check('focus is in the card\'s field, with the caret after the rewrite',
			kit.document.activeElement === field(live) && field(live).selectionStart === REWRITTEN.length);
		check('a status line says it was accepted and how to undo it',
			slot(live).querySelector('.ai-suggestion-status')?.textContent === SUGGESTION.accepted);

		kit.type(field(live), `${REWRITTEN} Owner: content team.`);
		kit.flush();
		const edited = kit.stored().aiProvenance[`followUpItem:${followUpId}`];
		check('the auditor\'s first edit moves the source to edited',
			edited.source === 'edited' && edited.upstreamSource === 'ai', JSON.stringify(edited));
		check('the AI trail survives the edit', edited.ai.feature === 'action-point-phrasing');
		await kit.close();
	});

	// ---- 2. the flag follows its action point through renumbering ---------
	await section(async () => {
		const audit = sampleAudit();
		audit.followUpItems = [
			{ text: ORIGINAL, pages: [], sourceRecommendations: [] },
			{ text: 'Update the search filters.', pages: [], sourceRecommendations: [] },
		];
		const kit = await bootAiWorkbench({ audit, features: { 'action-point-phrasing': true }, completions: [{ status: 200, json: phrasingReply() }] });
		installExecCommand(kit.window);
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(slot(overlay).querySelector('.ai-suggestion-primary'));
		const flaggedId = kit.stored().followUpItems[0].id;
		check('the first action point is flagged against its stable id',
			!!kit.stored().aiProvenance[`followUpItem:${flaggedId}`], JSON.stringify(kit.stored().aiProvenance));

		// Discarding the OTHER card renumbers the list; the flag stays with
		// the wording it is about instead of being dropped by the renumber.
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(overlay.querySelector('.followup-action-card[data-i="1"] .fu-remove'));
		check('discarding another action point keeps the flag on this one',
			!!kit.stored().aiProvenance[`followUpItem:${flaggedId}`],
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		check('the wording itself is untouched by that', kit.stored().followUpItems[0].text === REWRITTEN);

		// Discarding the flagged card itself takes the flag with it.
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(overlay.querySelector('.followup-action-card[data-i="0"] .fu-remove'));
		check('discarding the flagged action point removes its flag',
			!kit.stored().aiProvenance[`followUpItem:${flaggedId}`],
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		await kit.close();
	});

	// ---- 2b. the flag survives a reorder and an unrelated merge -----------
	//
	// The two list operations a positional key could not survive. The stamp
	// keys on the action point's own id, so moving the card and merging two
	// other cards both leave it where it was.
	await section(async () => {
		const audit = sampleAudit();
		audit.followUpItems = [
			{ text: ORIGINAL, pages: [], sourceRecommendations: [] },
			{ text: 'Update the search filters.', pages: [], sourceRecommendations: [] },
			{ text: 'Label the fields on the contact form.', pages: [], sourceRecommendations: [] },
		];
		const kit = await bootAiWorkbench({ audit, features: { 'action-point-phrasing': true }, completions: [{ status: 200, json: phrasingReply() }] });
		installExecCommand(kit.window);
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(slot(overlay).querySelector('.ai-suggestion-primary'));
		const flaggedId = kit.stored().followUpItems[0].id;
		const ids = () => kit.stored().followUpItems.map(item => item.id);
		const before = ids();
		check('every action point carries an id of its own',
			before.length === 3 && new Set(before).size === 3 && before.every(id => /^fu-\d+$/.test(id)),
			before.join(', '));

		// A reorder: the flagged card moves to the bottom of the list.
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(overlay.querySelector('.followup-action-card[data-i="0"] .fu-move-down'));
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(overlay.querySelector('.followup-action-card[data-i="1"] .fu-move-down'));
		check('the reorder moved the flagged action point to the end',
			kit.stored().followUpItems[2].id === flaggedId
			&& kit.stored().followUpItems[2].text === REWRITTEN,
			ids().join(', '));
		check('reordering renames no action point',
			JSON.stringify(ids().slice().sort()) === JSON.stringify(before.slice().sort()), ids().join(', '));
		check('the flag followed the action point through the reorder',
			!!kit.stored().aiProvenance[`followUpItem:${flaggedId}`],
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		check('the visible flag renders beside the card in its new place',
			overlay.querySelector(`.followup-action-card[data-i="2"] .ai-flag-slot[data-ai-flag-key="followUpItem:${flaggedId}"] .ai-draft-flag`)?.textContent === WorkbenchCopy.ai.draftedFlag);

		// A merge of the two OTHER action points, into the first of them.
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		overlay.querySelectorAll('.followup-action-check').forEach(box => { box.checked = ['0', '1'].includes(box.value); });
		overlay.querySelector('.followup-merge-target').value = '0';
		kit.click(overlay.querySelector('.followup-merge-selected'));
		check('the merge left two action points', kit.stored().followUpItems.length === 2, ids().join(', '));
		check('the flagged action point kept its id through the merge',
			kit.stored().followUpItems[1].id === flaggedId
			&& kit.stored().followUpItems[1].text === REWRITTEN,
			JSON.stringify(kit.stored().followUpItems));
		check('the flag survived a merge it was not part of',
			!!kit.stored().aiProvenance[`followUpItem:${flaggedId}`],
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		check('no stamp is left behind for an action point the merge removed',
			Object.keys(kit.stored().aiProvenance || {})
				.filter(key => key.startsWith('followUpItem:'))
				.every(key => ids().includes(key.slice('followUpItem:'.length))),
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		await kit.close();
	});

	// ---- 2c. a discarded action point takes its stamp with it, in either mode
	//
	// The plain form has no organiser redraw behind it, and an id freed by a
	// discard is handed to the next action point added, so the stamp has to go
	// at the discard itself or the new action point inherits it.
	await section(async () => {
		const audit = sampleAudit();
		audit.followUpItems = [
			{ text: 'Update the search filters.', pages: [], sourceRecommendations: [] },
			{ text: ORIGINAL, pages: [], sourceRecommendations: [] },
		];
		const kit = await bootAiWorkbench({ audit, features: { 'action-point-phrasing': true }, completions: [{ status: 200, json: phrasingReply() }] });
		installExecCommand(kit.window);
		let overlay = await openOrganiser(kit);
		kit.click(overlay.querySelector('.ai-action-point-slot[data-index="1"] .ai-action-btn'));
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(overlay.querySelector('.ai-action-point-slot[data-index="1"] .ai-suggestion-primary'));
		const flaggedId = kit.stored().followUpItems[1].id;
		check('the flagged action point is the one holding the highest id',
			kit.stored().followUpItems.every(item => item.id <= flaggedId), JSON.stringify(kit.stored().followUpItems.map(item => item.id)));
		check('it is stamped', !!kit.stored().aiProvenance[`followUpItem:${flaggedId}`]);

		kit.click(kit.document.querySelector('.followup-organiser-overlay [data-act="close"]'));
		kit.document.querySelector('#linear-mode-container .followup-structured-toggle').click();
		const plainRows = () => kit.document.querySelectorAll('.follow-up-manager .followup-plain-row');
		check('the plain form is what the auditor now edits', plainRows().length === 2, String(plainRows().length));

		kit.click(plainRows()[1].querySelector('.fu-remove'));
		check('discarding in the plain form takes the stamp with the action point',
			!(kit.stored().aiProvenance || {})[`followUpItem:${flaggedId}`],
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		kit.click(kit.document.querySelector('.follow-up-manager .fu-add-plain'));
		const added = kit.stored().followUpItems[1];
		check('a new action point is stored with an id of its own', !!added && /^fu-\d+$/.test(String(added.id)),
			JSON.stringify(added));
		check('the id the discarded action point held is free again', added.id === flaggedId, String(added.id));
		check('the action point added next inherits nothing from the one discarded',
			!(kit.stored().aiProvenance || {})[`followUpItem:${added.id}`],
			`${added.id}: ${Object.keys(kit.stored().aiProvenance || {}).join(', ')}`);
		await kit.close();
	});

	// ---- 3. Dismiss and Escape leave the wording alone ---------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }]);
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(slot(overlay).querySelector('.ai-proposal-discard'));
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		check('Dismiss removes the proposal', !slot(overlay).querySelector('.ai-proposal'));
		check('Dismiss leaves the wording exactly as it was', field(overlay).value === ORIGINAL);
		check('nothing was stamped', !(kit.stored().aiProvenance || {})['followUpItem:0']);
		check('focus goes back to the card\'s field', kit.document.activeElement === field(overlay));
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }]);
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.key(kit.document.activeElement, 'Escape');
		check('Escape inside the suggestion dismisses it', !slot(overlay).querySelector('.ai-proposal'));
		check('Escape leaves the organiser open', !!kit.document.querySelector('.followup-organiser-overlay'));
		check('Escape puts focus back in the card\'s field', kit.document.activeElement === field(overlay));
		check('the wording is exactly as it was', field(overlay).value === ORIGINAL);
		await kit.close();
	});

	// ---- 3b. a change left out stays out -----------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }]);
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		const toggles = Array.from(slot(overlay).querySelectorAll('.ai-diff-toggle'));
		check('the rewrite offers each change as its own toggle', toggles.length === 2, String(toggles.length));
		kit.click(toggles[0]);
		kit.click(slot(overlay).querySelector('.ai-suggestion-primary'));
		check('Accept applies the kept change and leaves out the one set aside',
			field(overlay).value === 'the home page a text alternative.', field(overlay).value);
		check('the audit holds exactly what the field shows',
			kit.stored().followUpItems[0].text === 'the home page a text alternative.');
		await kit.close();
	});

	// ---- 3c. wording typed after the request -------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }]);
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		field(overlay).focus();
		kit.type(field(overlay), 'Sort out the alt text on the logos.');
		await kit.settle(120);
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		check('a suggestion for wording that has since changed says so',
			slot(overlay).querySelector('.ai-suggestion-stale')?.textContent === SUGGESTION.stale);
		check('its Accept is disabled', slot(overlay).querySelector('.ai-suggestion-primary').disabled === true);
		check('focus stays in the field the auditor went back to', kit.document.activeElement === field(overlay));
		check('the auditor\'s wording stands', field(overlay).value === 'Sort out the alt text on the logos.');
		await kit.close();
	});

	// ---- 4. the house rule is checked, not trusted ------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply({ rewritten: 'sorting out the alt text on the home page', verb: 'sorting' }) }]);
		const overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		const live = kit.document.querySelector('.followup-organiser-overlay');
		check('a rewrite that does not open with a capitalised verb is dropped whole',
			!slot(live).querySelector('.ai-proposal'));
		check('the surface says nothing was offered',
			slot(live).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	});

	// ---- 5. uncertain renders nothing --------------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply({ uncertain: true }) }]);
		const overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an uncertain answer renders no proposal',
			!slot(kit.document.querySelector('.followup-organiser-overlay')).querySelector('.ai-proposal'));
		await kit.close();
	});

	// ---- 6. off means off ---------------------------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }], { features: {} });
		const overlay = await openOrganiser(kit);
		check('with the feature toggle off, no action is offered', !overlay.querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: phrasingReply() }], { enabled: false, features: { 'action-point-phrasing': true } });
		const overlay = await openOrganiser(kit);
		check('with the master switch off, no action is offered', !overlay.querySelector('.ai-action-btn'));
		await kit.close();
	});

	// ---- 7. a feature's own model is the one asked and the one stamped ------
	await section(async () => {
		const OWN_MODEL = 'example/small-model';
		const kit = await boot([{ status: 200, json: phrasingReply() }], {
			beforeScripts(window) {
				const stored = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
				stored.featureModels = { 'action-point-phrasing': OWN_MODEL, 'summary-draft': 'example/large-model' };
				window.localStorage.setItem('a11yAiSettings', JSON.stringify(stored));
			},
		});
		let overlay = await openOrganiser(kit);
		kit.click(slot(overlay).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('the request names the model chosen for this feature, not the text model or another feature\'s',
			kit.sentBody().model === OWN_MODEL && kit.MODEL !== OWN_MODEL, String(kit.sentBody().model));
		overlay = kit.document.querySelector('.followup-organiser-overlay');
		kit.click(slot(overlay).querySelector('.ai-suggestion-primary'));
		const stamp = kit.stored().aiProvenance[`followUpItem:${kit.stored().followUpItems[0].id}`];
		check('the stamp names the model that was asked', !!stamp && stamp.ai.model === OWN_MODEL, JSON.stringify(stamp));
		await kit.close();
	});

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI action-point phrasing checks passed');
	process.exit(failures ? 1 : 0);
}

run();
