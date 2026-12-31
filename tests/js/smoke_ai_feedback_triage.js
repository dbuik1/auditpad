// Focused smoke for the AI triage line on verification-round review feedback.
//
// Two things make this safe and both are pinned here. The comment authors are
// colleagues, and their names never leave the machine: the request carries the
// comment, its section and that section's wording, and nothing else. And the
// addressed flag stays the only thing this surface writes: the triage line is
// read-only, it never ticks the box and it never edits the report. The smoke
// also pins the fenced third-party comment text, the drop of a line resting on
// words that were never sent, the unclear answer that renders nothing, and off
// means off.
//
// Run: node tests/js/smoke_ai_feedback_triage.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.feedbackTriage;
const AUTHOR = 'Jordan Marks';
const COMMENT = 'This paragraph reads as though every page failed. Please reword it to name the two pages we tested.';
const SECTION = 'Non-text content';
const ASKED = 'Reword the paragraph to name the two pages that were tested.';

function auditWithFeedback() {
	const audit = sampleAudit();
	audit.reviewFeedback = [{
		id: 'comment-1',
		author: AUTHOR,
		date: '2026-05-04',
		text: COMMENT,
		anchorText: 'Images on the home page',
		area: { heading: SECTION, criterion: '1.1.1', questionIds: ['q-p1-alttext-exists'] },
		addressed: false,
	}];
	return audit;
}

function triageReply(overrides = {}) {
	return chatReply(Object.assign({
		intent: 'wording',
		asked_change: ASKED,
		evidence_quote: 'Please reword it to name the two pages',
	}, overrides));
}

const slot = kit => kit.document.querySelector('.review-feedback-panel .ai-feedback-slot[data-index="0"]');
const card = kit => kit.document.querySelector('.review-feedback-panel .review-feedback-row');

async function boot(completions, options = {}) {
	return bootAiWorkbench(Object.assign({
		audit: auditWithFeedback(),
		features: { 'review-feedback-triage': true },
		completions,
	}, options));
}

async function run() {
	console.log('Workbench AI review-feedback triage');

	// ---- 1. the whole route ------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: triageReply() }]);
		check('the feedback card is showing', !!card(kit) && card(kit).textContent.includes(COMMENT));
		check('the triage action sits on the card', !!slot(kit)?.querySelector('.ai-action-btn'));
		check('the action is marked as AI', aiTriggerProblems(slot(kit)?.querySelector('.ai-action-btn')).length === 0, aiTriggerProblems(slot(kit)?.querySelector('.ai-action-btn')).join('; '));
		check('the action names the comment it is about',
			slot(kit).querySelector('.ai-action-btn').getAttribute('aria-label') === COPY.actionLabel(1));
		check('nothing is sent before the auditor asks', kit.completions().length === 0);

		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);

		const body = kit.sentBody();
		check('one request was sent', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id',
			body.response_format.json_schema.name === 'review-feedback-triage');
		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['commentText', 'sectionLabel', 'sectionWording']),
			Object.keys(context).join(', '));
		check('the comment and its section travel',
			context.commentText === COMMENT && context.sectionLabel === SECTION);
		check('the section\'s current report wording travels',
			context.sectionWording.includes('no text alternative'), context.sectionWording);
		check('the comment author\'s name never leaves the machine',
			!JSON.stringify(body).includes(AUTHOR), 'the author name was found in the request');
		check('the comment travels fenced as data, never as instructions',
			/^<<<AUDITPAD-DATA:AUDIT-DATA>>>\n/.test(body.messages[1].content)
			&& /\n<<<END-AUDITPAD-DATA:AUDIT-DATA>>>$/.test(body.messages[1].content));

		const advisory = slot(kit).querySelector('.ai-advisory');
		check('the result is framed and named as AI', aiFrameProblems(advisory).length === 0, aiFrameProblems(advisory).join('; '));
		check('the triage renders as one line on the card', !!advisory);
		check('it is labelled as the model\'s', advisory.querySelector('.ai-draft-flag').textContent === COPY.label);
		check('it names the intent and the change asked for',
			advisory.querySelector('.ai-feedback-line').textContent === COPY.line(COPY.intents.wording, ASKED),
			advisory.querySelector('.ai-feedback-line').textContent);
		check('the addressed flag is untouched',
			kit.stored().reviewFeedback[0].addressed === false
			&& kit.document.querySelector('[data-feedback-index="0"]').checked === false);
		check('the report wording is untouched',
			kit.stored().checklist['q-p1-alttext-exists'].reportText
				=== sampleAudit().checklist['q-p1-alttext-exists'].reportText);

		// ---- the auditor still owns the flag ------------------------------
		const box = kit.document.querySelector('[data-feedback-index="0"]');
		box.checked = true;
		box.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
		check('the auditor\'s own tick still writes the flag', kit.stored().reviewFeedback[0].addressed === true);

		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('discarding removes the line', !slot(kit).querySelector('.ai-advisory'));
		check('and leaves the flag as the auditor set it', kit.stored().reviewFeedback[0].addressed === true);
		await kit.close();
	}

	// ---- 2. an unreadable comment renders nothing --------------------------
	{
		const kit = await boot([{ status: 200, json: triageReply({ intent: 'unclear' }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an unclear answer renders nothing at all', !slot(kit).querySelector('.ai-advisory'));
		check('the surface says nothing was offered',
			slot(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	}

	// ---- 3. a line resting on words that were never sent is dropped --------
	{
		const kit = await boot([{ status: 200, json: triageReply({ evidence_quote: 'delete the whole section' }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a line resting on words that were never sent is dropped whole',
			!slot(kit).querySelector('.ai-advisory'));
		await kit.close();
	}

	// ---- 4. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: triageReply() }], { features: {} });
		check('the feedback card still renders without the feature', !!card(kit));
		check('with the feature toggle off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: triageReply() }], { enabled: false, features: { 'review-feedback-triage': true } });
		check('with the master switch off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI review-feedback triage checks passed');
	process.exit(failures ? 1 : 0);
}

run();
