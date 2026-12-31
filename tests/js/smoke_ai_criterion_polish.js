// Focused smoke for AI criterion prose polish.
//
// The action is offered only beside a report-wording field that already holds
// the auditor's own words — the mirror of the "Insert example wording" rule,
// so polish and example wording can never both appear. Proves the request
// carries the question, the answer state and that wording and nothing else;
// while it runs the trigger reads as busy in place with a Cancel that aborts
// it; the rewrite renders as one inline word-level diff with Accept and
// Dismiss, never side by side; focus moves to Accept only when the auditor
// pressed the trigger and waited, and the arrival is announced either way;
// each change is a toggle when there is more than one, and Accept applies
// only the changes kept, through the field's own insertText path, with the
// caret after the changed words; provenance lands 'ai' with the stamp, as it
// always has; the auditor's next keystroke moves the source to 'edited' and
// keeps the trail; Dismiss and Escape leave the wording untouched and put
// focus back in the field; wording that changed after the request makes the
// suggestion say so and refuse Accept; a rewrite that has dropped a
// measurement is discarded whole; and an 'uncertain' verdict renders nothing.
//
// Run: node tests/js/smoke_ai_criterion_polish.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { section } = require('./helpers/boot-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems, diffProblems, visibleText } = require('./helpers/ai-suggestion');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.polish;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const QID = 'q-p1-alttext-exists';
const WRITTEN = 'Images on the home page carry no text alternative, measured at 3.1:1.';
// Two changes: "Images" becomes "The images", and the clause after the comma
// becomes its own sentence.
const REWRITTEN = 'The images on the home page carry no text alternative. The contrast measured 3.1:1.';
const FIRST_CHANGE_ONLY = 'The images on the home page carry no text alternative, measured at 3.1:1.';
// One change: a single word.
const ONE_WORD = 'Images on the home page carry no text alternatives, measured at 3.1:1.';

function polishReply(overrides = {}) {
	return chatReply(Object.assign({
		rewritten: REWRITTEN,
		changes: ['Split one sentence into two.'],
		uncertain: false,
	}, overrides));
}

const slot = kit => kit.document.querySelector(`.ai-report-slot[data-question-id="${QID}"]`);
const field = kit => kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] textarea[data-input-key="reportText"]`);
const frame = kit => slot(kit).querySelector('.ai-suggestion');
const accept = kit => slot(kit).querySelector('.ai-suggestion-primary');

async function boot(completions, options = {}) {
	const kit = await bootAiWorkbench(Object.assign({
		audit: sampleAudit(),
		features: { 'criterion-prose-polish': true },
		completions,
	}, options));
	installExecCommand(kit.window);
	return kit;
}

async function run() {
	console.log('Workbench AI criterion prose polish');

	// ---- 1. offered, sent, rendered, accepted -----------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }]);
		const action = slot(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the action is offered beside wording that already exists',
			!!action && action.dataset.aiFeature === 'criterion-prose-polish' && action.dataset.aiScope === QID);
		check('the action names what it does', action.textContent === COPY.action);
		check('the field the action belongs to holds the auditor\'s own words', field(kit).value === WRITTEN);
		check('no example-wording action stands beside it',
			!slot(kit).closest('.linear-evidence-editor').querySelector('.insert-example-btn:not(.is-hidden)'));

		kit.click(action);
		// ---- the busy state, before the answer arrives -------------------
		const busy = slot(kit).querySelector('.ai-action-btn');
		check('while the request runs the trigger reads as busy, in place',
			!!busy && busy.textContent === COPY.busy && busy.getAttribute('aria-busy') === 'true'
			&& busy.getAttribute('aria-disabled') === 'true', busy && busy.outerHTML.slice(0, 300));
		check('the busy trigger is still marked as AI', aiTriggerProblems(busy).length === 0, aiTriggerProblems(busy).join('; '));
		check('a Cancel stands on the same line as the busy trigger',
			!!busy.parentElement.querySelector('.ai-cancel') && busy.parentElement.querySelector('.ai-cancel').textContent === SUGGESTION.cancel);
		check('no separate working line is added below it', !slot(kit).querySelector('.ai-proposal-status'));
		check('focus stays on the trigger through its redraw', kit.document.activeElement === busy);
		kit.click(busy);
		await kit.settle(150);
		check('pressing the busy trigger again sends nothing more', kit.completions().length === 1, String(kit.completions().length));

		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['questionText', 'answerState', 'reportText']),
			Object.keys(context).join(', '));
		check('the auditor\'s own wording is what travels', context.reportText === WRITTEN);
		check('the answer state travels as the report reads it', context.answerState === 'fail');
		check('no evidence note or page name reaches the request',
			!JSON.stringify(kit.sentBody()).includes('promotional banner')
			&& !JSON.stringify(kit.sentBody()).includes('Branch search'));

		// ---- the suggestion ----------------------------------------------
		const proposal = frame(kit);
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the result is the shared suggestion component, with Accept and Dismiss',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.accept }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.accept }).join('; '));
		check('the proposal carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		const diff = proposal.querySelector('.ai-diff');
		check('the rewrite is one inline diff of the wording against the suggestion',
			proposal.querySelectorAll('.ai-diff').length === 1 && !proposal.querySelector('.ai-proposal-text'));
		check('every deletion and insertion is marked and named', diffProblems(diff).length === 0, diffProblems(diff).join('; '));
		check('the deletions read as the words that go',
			Array.from(diff.querySelectorAll('del')).map(visibleText).join('|') === 'Images|, measured at',
			Array.from(diff.querySelectorAll('del')).map(visibleText).join('|'));
		check('the insertions read as the words that come',
			Array.from(diff.querySelectorAll('ins')).map(visibleText).join('|') === 'The images|. The contrast measured',
			Array.from(diff.querySelectorAll('ins')).map(visibleText).join('|'));
		check('unchanged words stand plain between the changes', visibleText(diff).includes(' on the home page carry no text alternative'));
		const toggles = Array.from(diff.querySelectorAll('.ai-diff-toggle'));
		check('with two changes, each change is a toggle, pressed while kept',
			toggles.length === 2 && toggles.every(toggle => toggle.tagName === 'BUTTON' && toggle.getAttribute('aria-pressed') === 'true'));
		check('each toggle names which change it keeps',
			toggles[0].querySelector('.visually-hidden').textContent.trim() === SUGGESTION.keepChange(1, 2));
		check('the toggles are explained in one line', proposal.textContent.includes(SUGGESTION.changesHint));
		check('what the rewrite changed is reference material behind a disclosure',
			!!proposal.querySelector('details') && proposal.querySelector('details').textContent.includes('Split one sentence into two.')
			&& !proposal.querySelector('details').open);
		check('the field is untouched while the proposal stands', field(kit).value === WRITTEN);

		// ---- focus and announcement on arrival ---------------------------
		check('focus moved from the trigger the auditor pressed to Accept', kit.document.activeElement === accept(kit));
		await kit.settle(30);
		check('the arrival is announced with the count and the key to press',
			kit.announced() === `${SUGGESTION.ready(2)} ${SUGGESTION.pressAccept}`, kit.announced());

		// ---- leaving one change out --------------------------------------
		kit.click(toggles[1]);
		const redrawn = Array.from(slot(kit).querySelectorAll('.ai-diff-toggle'));
		check('toggling a change marks it left out', redrawn[1].getAttribute('aria-pressed') === 'false' && redrawn[0].getAttribute('aria-pressed') === 'true');
		check('focus stays on the toggle that was pressed', kit.document.activeElement === redrawn[1]);
		check('the toggle keeps its name whichever state it is in',
			redrawn[1].textContent === toggles[1].textContent);

		const execCalls = installExecCommand(kit.window);
		kit.click(accept(kit));
		check('Accept applies only the change that was kept', field(kit).value === FIRST_CHANGE_ONLY, field(kit).value);
		check('the change left out stays out', field(kit).value.includes(', measured at 3.1:1.'));
		check('the kept change reaches the field through insertText, word for word',
			execCalls.length === 1 && execCalls[0].command === 'insertText' && execCalls[0].value === 'The images', JSON.stringify(execCalls));
		check('focus is in the field, with the caret after the changed words',
			kit.document.activeElement === field(kit) && field(kit).selectionStart === 'The images'.length
			&& field(kit).selectionEnd === 'The images'.length, `${field(kit).selectionStart}`);
		const provenance = kit.stored().checklist[QID].reportTextProvenance;
		check('the field\'s own provenance records the AI source, as before',
			provenance.source === 'ai', JSON.stringify(provenance));
		check('the stamp records the feature, the model and the host',
			provenance.ai.feature === 'criterion-prose-polish' && provenance.ai.model === kit.MODEL
			&& provenance.ai.service === `127.0.0.1:${kit.mock.port}`, JSON.stringify(provenance.ai));
		check('the key never reaches the audit', !JSON.stringify(kit.stored()).includes(kit.FIXTURE_KEY));
		check('the visible flag stands beside the field',
			Array.from(kit.document.querySelectorAll('.ai-draft-flag')).some(note => note.textContent === WorkbenchCopy.ai.draftedFlag));
		check('the suggestion is gone once it has been accepted', !frame(kit));
		check('a status line says it was accepted and how to undo it',
			slot(kit).querySelector('.ai-suggestion-status')?.textContent === SUGGESTION.accepted);
		await kit.settle(30);
		check('and the same line is announced', kit.announced() === SUGGESTION.accepted, kit.announced());

		kit.type(field(kit), `${FIRST_CHANGE_ONLY} Checked by the auditor.`);
		kit.flush();
		const edited = kit.stored().checklist[QID].reportTextProvenance;
		check('the auditor\'s first edit moves the source to edited',
			edited.source === 'edited' && edited.upstreamSource === 'ai', JSON.stringify(edited));
		check('the AI trail survives the edit', edited.ai.feature === 'criterion-prose-polish');
		check('the flag goes with the edit',
			!kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] .ai-draft-flag`));
		check('the accepted line goes with the edit', !slot(kit).querySelector('.ai-suggestion-status'));
		await kit.close();
	});

	// ---- 2. one change: no toggles, and every change accepted --------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply({ rewritten: ONE_WORD }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		check('a single change renders as a plain deletion and insertion, with no toggle',
			!slot(kit).querySelector('.ai-diff-toggle') && slot(kit).querySelectorAll('.ai-diff del, .ai-diff ins').length === 2
			&& !slot(kit).textContent.includes(SUGGESTION.changesHint));
		await kit.settle(30);
		check('a single change is announced as one', kit.announced() === `${SUGGESTION.ready(1)} ${SUGGESTION.pressAccept}`, kit.announced());
		check('focus is on Accept', kit.document.activeElement === accept(kit));
		kit.click(kit.document.activeElement);
		check('pressing the focused Accept applies the whole suggestion', field(kit).value === ONE_WORD, field(kit).value);
		await kit.close();
	});

	// ---- 3. Dismiss and Escape leave the wording alone ---------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('Dismiss removes the suggestion', !frame(kit));
		check('Dismiss leaves the auditor\'s wording exactly as it was', field(kit).value === WRITTEN);
		check('the stored wording is unchanged too', kit.stored().checklist[QID].reportText === WRITTEN);
		check('no provenance was stamped', !(kit.stored().checklist[QID].reportTextProvenance || {}).source);
		check('focus goes back to the field', kit.document.activeElement === field(kit));
		check('the action is offered again', !!slot(kit).querySelector('.ai-action-btn'));
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		const toggle = slot(kit).querySelector('.ai-diff-toggle');
		toggle.focus();
		const handled = !kit.key(toggle, 'Escape');
		check('Escape inside the suggestion dismisses it', !frame(kit));
		check('Escape is taken by the suggestion, not passed on', handled);
		check('Escape puts focus back in the field', kit.document.activeElement === field(kit));
		check('Escape leaves the wording exactly as it was', field(kit).value === WRITTEN);
		await kit.close();
	});

	// ---- 4. wording that changed after the request -------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		// The auditor goes back to the wording and edits it before the answer
		// arrives.
		field(kit).focus();
		kit.type(field(kit), `${WRITTEN} Seen on every page.`);
		await kit.settle(150);
		const stale = frame(kit);
		check('a suggestion for wording that has since changed says so',
			!!stale && stale.querySelector('.ai-suggestion-stale')?.textContent === SUGGESTION.stale);
		check('its Accept is disabled', !!accept(kit) && accept(kit).disabled === true);
		check('it shows no diff against wording it was not made from', !stale.querySelector('.ai-diff'));
		check('the trigger is offered again, ready to ask',
			!!slot(kit).querySelector('.ai-action-btn:not([aria-busy])'));
		check('focus was not taken from the field the auditor moved to', kit.document.activeElement === field(kit));
		kit.click(accept(kit));
		check('the changed wording is never written over', field(kit).value === `${WRITTEN} Seen on every page.`);
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		check('a fresh suggestion can be accepted', !!accept(kit) && accept(kit).disabled === false);
		kit.type(field(kit), 'The wording, rewritten by hand.');
		check('typing after it arrived makes it stale at once',
			!!frame(kit)?.querySelector('.ai-suggestion-stale') && accept(kit).disabled === true);
		await kit.close();
	});

	// ---- 5. focus stays where the auditor put it ---------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		const elsewhere = kit.document.querySelector('.linear-evidence-editor textarea:not([data-input-key="reportText"])')
			|| kit.document.getElementById('expand-all-btn');
		elsewhere.focus();
		await kit.settle(150);
		check('a result never takes focus from where the auditor moved it', kit.document.activeElement === elsewhere,
			kit.document.activeElement && kit.document.activeElement.className);
		await kit.settle(30);
		check('it is announced without the key to press', kit.announced() === SUGGESTION.ready(2), kit.announced());
		await kit.close();
	});

	// ---- 6. Cancel aborts the request ---------------------------------------
	await section(async () => {
		const kit = await boot([{ hang: true }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(40);
		kit.click(slot(kit).querySelector('.ai-cancel'));
		check('Cancel aborts the request at the network', kit.abortedRequests() === 1, String(kit.abortedRequests()));
		check('Cancel puts the trigger back, ready to ask again',
			!!slot(kit).querySelector('.ai-action-btn:not([aria-busy])') && !slot(kit).querySelector('.ai-cancel'));
		check('focus goes back to the trigger', kit.document.activeElement === slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(60);
		check('nothing is offered and nothing is written', !frame(kit) && field(kit).value === WRITTEN);
		check('no failure is reported for a request the auditor cancelled', !slot(kit).querySelector('.ai-proposal-error'));
		await kit.close();
	});

	// ---- 7. a rewrite that lost a measurement is dropped whole -------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply({ rewritten: 'The home page images carry no text alternative.' }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a rewrite that has dropped a measurement is discarded whole', !frame(kit));
		check('the surface says nothing was offered',
			slot(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	});

	// ---- 8. uncertain renders nothing --------------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply({ uncertain: true }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an uncertain verdict renders no proposal', !frame(kit));
		await kit.close();
	});

	// ---- 9. a failure says what to do, and writes nothing ------------------
	await section(async () => {
		const kit = await boot([{ status: 401, json: { error: 'no' } }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(200);
		check('an unaccepted key is reported in words the auditor can act on, followed by the service\'s own words',
			slot(kit).querySelector('.ai-proposal-status').textContent
				=== `${WorkbenchCopy.ai.errors.unauthorised} ${WorkbenchCopy.ai.serviceSaid('no')}`,
			slot(kit).textContent);
		check('the wording is untouched by the failure', field(kit).value === WRITTEN);
		check('focus stays on the trigger after a failure', kit.document.activeElement === slot(kit).querySelector('.ai-action-btn'));
		await kit.close();
	});

	// ---- 10. off means off --------------------------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }], { features: {} });
		check('with the feature toggle off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: polishReply() }], { enabled: false, features: { 'criterion-prose-polish': true } });
		check('with the master switch off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		await kit.close();
	});

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI criterion polish checks passed');
	process.exit(failures ? 1 : 0);
}

run();
