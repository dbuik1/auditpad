// Focused smoke for the AI evidence-gap sweep at the final review.
//
// This is the weakest-grounded Workbench feature — the model reasons about
// audit craft, not about the page — so the smoke pins the guards that make
// that safe: it sends a structural digest and no screenshots, it renders as
// its own advisory group beside the proofread, it never joins the export issue
// list and never blocks export, a point about a failure that was never sent is
// dropped, and with the feature or the Testing coach off nothing is sent at
// all. Each digest flag is read where that kind of record keeps it: a failed
// check's recommendation on its answer, an automated finding's recommendation
// and severity on the finding, and no severity flag for a failed check, which
// cannot record one.
//
// Run: node tests/js/smoke_ai_evidence_gap.js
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

const COPY = WorkbenchCopy.aiFeatures.evidenceGap;
const ALT_KEY = 'criterion:q-p1-alttext-exists';
const EXPLANATION = 'The wording describes the whole site while only the home page is recorded as evidence.';

function gapReply(gaps) {
	return chatReply({
		gaps: gaps || [{ question_id: ALT_KEY, kind: 'scope wider than the evidence', explanation: EXPLANATION }],
	});
}

function openReview(kit) {
	kit.click(kit.document.getElementById('export-json-btn'));
	return kit.document.querySelector('.final-review-overlay');
}

const slot = kit => kit.document.querySelector('.final-review-overlay .ai-evidence-gap-slot');

async function boot(completions, options = {}) {
	return bootAiWorkbench(Object.assign({
		audit: sampleAudit(),
		features: { 'evidence-gap-sweep': true },
		coach: true,
		completions,
	}, options));
}

async function run() {
	console.log('Workbench AI evidence-gap sweep');

	// ---- 1. the whole route ------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: gapReply() }]);
		const overlay = openReview(kit);
		check('the final review opens as a dialog', !!overlay && overlay.getAttribute('aria-modal') === 'true');
		check('the sweep sits beside the proofread, as its own group',
			!!slot(kit) && !!overlay.querySelector('.ai-proofread-slot')
			&& slot(kit) !== overlay.querySelector('.ai-proofread-slot'));
		const action = slot(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the action names what it does', action.textContent === COPY.action);
		check('nothing is sent before the auditor asks', kit.completions().length === 0);

		kit.click(action);
		await kit.settle(120);

		const body = kit.sentBody();
		check('one request was sent', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id',
			body.response_format.json_schema.name === 'evidence-gap-sweep');
		const context = kit.sentContext();
		check('the context carries exactly the field the manifest declares',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['criterionDigests']),
			Object.keys(context).join(', '));
		const digest = context.criterionDigests.find(entry => entry.question_id === ALT_KEY);
		check('every recorded failure travels as a structural digest',
			context.criterionDigests.length === 3 && !!digest,
			JSON.stringify(context.criterionDigests.map(entry => entry.question_id)));
		check('the digest says which parts of the record are present',
			digest.report_wording_present === true && digest.page_scope_present === true
			&& digest.screenshot_present === false && digest.recommendation_present === false,
			JSON.stringify(digest));
		// A failed check has nowhere to record a severity, so its digest
		// carries no severity flag that would read as a missing one.
		check('a failed check\'s digest carries no severity flag',
			!Object.prototype.hasOwnProperty.call(digest, 'severity_present'), JSON.stringify(digest));
		const automatedDigest = context.criterionDigests.find(entry => entry.question_id === 'automated:1');
		check('an automated finding\'s digest says whether it carries a severity',
			!!automatedDigest && automatedDigest.severity_present === false, JSON.stringify(automatedDigest));
		check('the task asks for a severity only on an automated finding',
			/Only an automated finding can carry a severity/.test(body.messages[0].content));
		check('only the opening of the wording travels',
			digest.wording_opening.length <= 200 && digest.wording_opening.startsWith('Images on the home page'));
		check('no screenshot and no page address reaches the request',
			!JSON.stringify(body).includes('data:image') && !JSON.stringify(body).includes('example.test'));

		const proposal = slot(kit).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the sweep renders as its own advisory group', !!proposal);
		check('it carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('it names the failure it is about and what it saw',
			proposal.textContent.includes('Images') && proposal.textContent.includes(EXPLANATION));
		check('a route back to the item is offered', !!proposal.querySelector('.review-fix-btn'));
		check('it never joins the export issue list',
			!(overlay.querySelector('.validation-list')?.textContent || '').includes(EXPLANATION));
		check('export is still offered', !!overlay.querySelector('[data-act="anyway"]'));
		check('the audit is untouched by the sweep',
			JSON.stringify(kit.stored().checklist['q-p1-alttext-exists'].reportText)
				=== JSON.stringify(sampleAudit().checklist['q-p1-alttext-exists'].reportText));

		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('discarding removes the group', !slot(kit).querySelector('.ai-proposal'));
		await kit.close();
	}

	// ---- 1b. each flag is read where that kind of record keeps it ---------
	//
	// A failed check keeps its recommendation on its answer; an automated
	// finding keeps its own recommendation and its severity on the finding.
	{
		const audit = sampleAudit();
		audit.checklist['q-p2-keyboard-access'].recommendation = 'Make every filter chip reachable with Tab.';
		audit.findings[0].recommendation = 'Give each form field a programmatic label.';
		audit.findings[0].severity = 'serious';
		const kit = await boot([{ status: 200, json: gapReply([]) }], { audit });
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		const digests = kit.sentContext().criterionDigests;
		const keyboard = digests.find(entry => entry.question_id === 'criterion:q-p2-keyboard-access');
		const automated = digests.find(entry => entry.question_id === 'automated:1');
		check('a failed check with a recommendation reports one',
			!!keyboard && keyboard.recommendation_present === true, JSON.stringify(keyboard));
		check('an automated finding with a recommendation reports one',
			!!automated && automated.recommendation_present === true, JSON.stringify(automated));
		check('an automated finding with a severity reports one',
			!!automated && automated.severity_present === true, JSON.stringify(automated));
		check('no failed check reports a severity flag at all',
			digests.filter(entry => entry.question_id.startsWith('criterion:')).every(entry => !('severity_present' in entry)),
			JSON.stringify(digests));
		await kit.close();
	}

	// ---- 2. a point about a failure that was never sent is dropped ---------
	{
		const kit = await boot([{ status: 200, json: gapReply([{ question_id: 'criterion:q-p9-invented', kind: 'thin', explanation: EXPLANATION }]) }]);
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a point about a failure that was never sent is dropped whole',
			!slot(kit).querySelector('.ai-proposal'));
		check('the surface says nothing was offered',
			slot(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: gapReply([
			{ question_id: 'criterion:q-p9-invented', kind: 'thin', explanation: EXPLANATION },
			{ question_id: ALT_KEY, kind: 'scope wider than the evidence', explanation: EXPLANATION },
		]) }]);
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		const proposal = slot(kit).querySelector('.ai-proposal');
		check('the points that can be routed back still render',
			!!proposal && proposal.querySelectorAll('.ai-proposal-list > li').length === 1,
			proposal && String(proposal.querySelectorAll('.ai-proposal-list > li').length));
		await kit.close();
	}

	// ---- 3. an empty audit has nothing to sweep -----------------------------
	{
		const kit = await bootAiWorkbench({
			audit: { projectDetails: {}, samplePages: [], checklist: {}, findings: [], followUpItems: [] },
			features: { 'evidence-gap-sweep': true },
			coach: true,
			completions: [],
		});
		openReview(kit);
		check('with no recorded failures, no action is offered',
			!slot(kit).querySelector('.ai-action-btn') && slot(kit).textContent.includes(COPY.empty));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	// ---- 4. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: gapReply() }], { features: {} });
		openReview(kit);
		check('with the feature toggle off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: gapReply() }], { enabled: false, features: { 'evidence-gap-sweep': true } });
		openReview(kit);
		check('with the master switch off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		// The sweep is a Testing coach feature: its own switch stays stored,
		// and with the coach off it is not offered at all.
		const kit = await boot([{ status: 200, json: gapReply() }], { coach: false });
		openReview(kit);
		check('with the Testing coach off, no action is in the page', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent with the coach off', kit.completions().length === 0);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI evidence-gap sweep checks passed');
	process.exit(failures ? 1 : 0);
}

run();
