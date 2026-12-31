// Focused smoke for the AI answer cross-check in Phase 7's checks region.
//
// The trust risk is over-flagging: a panel that questions every answer trains
// the auditor to ignore it. So this smoke pins the deterministic pre-pass — a
// check with no automated finding against its criterion, and a check already
// answered as failing, never travel — and pins that the surface is advisory:
// it reads as a check to make, it writes nothing, it changes no answer,
// and it is not part of the export gate. It also pins the golden context, the
// drop of a point resting on words that were never sent, and off means off.
//
// Run: node tests/js/smoke_ai_answer_cross_check.js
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

const COPY = WorkbenchCopy.aiFeatures.crossCheck;
const CONTRAST_QUESTION = 'q-p1-text-contrast';
const PASS_WORDING = 'Body text on the sample pages meets the 4.5:1 contrast ratio.';
const FINDING_WORDING = 'Elements must meet minimum colour contrast ratio thresholds.';
const EXPLANATION = 'The answer records a pass while an automated finding reports contrast below the threshold on the same criterion.';

// A pass recorded against a criterion that also carries an automated finding:
// the one case the deterministic pass cannot settle.
function auditWithPassAndFinding(extra = {}) {
	const audit = sampleAudit(extra);
	audit.checklist[CONTRAST_QUESTION] = { answer: 'yes', reportText: PASS_WORDING };
	audit.findings = [{
		id: 2,
		section: 'p1-automated',
		tool: 'axe',
		description: FINDING_WORDING,
		page: 'home',
		wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
	}];
	return audit;
}

function crossCheckReply(overrides = {}) {
	return chatReply({
		contradictions: [Object.assign({
			kind: 'pass-with-failing-finding',
			explanation: EXPLANATION,
			evidence_quote: 'minimum colour contrast ratio thresholds',
		}, overrides)],
	});
}

const panel = kit => kit.document.querySelector('.ai-cross-check-panel');
const row = kit => kit.document.querySelector(`.ai-cross-check-row[data-question-id="${CONTRAST_QUESTION}"]`);

async function boot(completions, options = {}) {
	return bootAiWorkbench(Object.assign({
		audit: auditWithPassAndFinding(),
		features: { 'answer-cross-check': true },
		coach: true,
		completions,
	}, options));
}

async function run() {
	console.log('Workbench AI answer cross-check');

	// ---- 1. the deterministic pre-pass, then the request ------------------
	{
		const kit = await boot([{ status: 200, json: crossCheckReply() }]);
		check('the panel sits in the checks region beside criterion coverage',
			!!panel(kit) && !!panel(kit).closest('.summary-region-check'));
		check('the panel reads as a check to make against the findings, not a warning',
			panel(kit).querySelector('#ai-cross-check-heading').textContent === `${WorkbenchCopy.aiFeatures.badge} ${COPY.heading}`);
		check('the panel heading opens with the AI badge',
			!!panel(kit).querySelector('#ai-cross-check-heading > .ai-badge svg[aria-hidden="true"]'));
		const rows = kit.document.querySelectorAll('.ai-cross-check-row');
		check('only the answer a machine check cannot settle is listed',
			rows.length === 1 && rows[0].dataset.questionId === CONTRAST_QUESTION,
			Array.from(rows).map(item => item.dataset.questionId).join(', '));
		check('a failing check with its own automated evidence is not listed',
			!kit.document.querySelector('.ai-cross-check-row[data-question-id="q-p1-alttext-exists"]'));
		check('nothing is sent before the auditor asks', kit.completions().length === 0);

		const action = row(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('each row names the check its action is about',
			action.getAttribute('aria-label') !== null && action.getAttribute('aria-label') !== action.textContent);
		kit.click(action);
		await kit.settle(120);

		const body = kit.sentBody();
		check('one request was sent, for the one check', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id',
			body.response_format.json_schema.name === 'answer-cross-check');
		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context))
				=== JSON.stringify(['questionText', 'answerState', 'reportText', 'findingDescriptions']),
			Object.keys(context).join(', '));
		check('the recorded answer and its wording travel',
			context.answerState === 'pass' && context.reportText === PASS_WORDING);
		check('the findings mapped to the same criterion travel',
			JSON.stringify(context.findingDescriptions) === JSON.stringify([FINDING_WORDING]),
			JSON.stringify(context.findingDescriptions));
		check('no page address reaches the request', !JSON.stringify(body).includes('example.test'));

		const advisory = row(kit).querySelector('.ai-advisory');
		check('the result is framed and named as AI', aiFrameProblems(advisory).length === 0, aiFrameProblems(advisory).join('; '));
		check('the point renders as an advisory line on the row', !!advisory);
		check('it is labelled as the model\'s and as something to check before deciding',
			advisory.querySelector('.ai-draft-flag').textContent === COPY.label);
		check('it names the kind in the surface\'s own words',
			advisory.textContent.includes(COPY.kinds['pass-with-failing-finding']));
		check('it says what it rests on', advisory.textContent.includes(EXPLANATION));
		check('the recorded answer is untouched',
			kit.stored().checklist[CONTRAST_QUESTION].answer === 'yes'
			&& kit.stored().checklist[CONTRAST_QUESTION].reportText === PASS_WORDING);
		check('a route back to the check is offered', !!advisory.querySelector('.review-fix-btn'));

		kit.click(row(kit).querySelector('.ai-proposal-discard'));
		check('discarding removes the advisory', !row(kit).querySelector('.ai-advisory'));
		check('the answer is still the auditor\'s own', kit.stored().checklist[CONTRAST_QUESTION].answer === 'yes');
		await kit.close();
	}

	// ---- 2. the deterministic pass settles the rest ------------------------
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'answer-cross-check': true },
			coach: true,
			completions: [],
		});
		check('with no pass standing against an automated finding, nothing is listed',
			!kit.document.querySelector('.ai-cross-check-row')
			&& panel(kit).textContent.includes(COPY.empty));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	// ---- 3. a point resting on words that were never sent is dropped -------
	{
		const kit = await boot([{ status: 200, json: crossCheckReply({ evidence_quote: 'the login form rejects the password' }) }]);
		kit.click(row(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a point resting on words that were never sent is dropped whole',
			!row(kit).querySelector('.ai-advisory'));
		check('the surface says nothing was offered',
			row(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	}

	// ---- 4. it never becomes an export blocker ------------------------------
	{
		const kit = await boot([{ status: 200, json: crossCheckReply() }]);
		kit.click(row(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('the advisory is showing', !!row(kit).querySelector('.ai-advisory'));
		kit.click(kit.document.getElementById('export-json-btn'));
		const overlay = kit.document.querySelector('.final-review-overlay');
		check('the final review still opens', !!overlay);
		check('the point never joins the export issue list',
			!overlay.querySelector('.validation-list')?.textContent.includes(EXPLANATION));
		check('export is still offered', !!overlay.querySelector('[data-act="anyway"]'));
		await kit.close();
	}

	// ---- 5. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: crossCheckReply() }], { features: {} });
		check('with the feature toggle off, no panel is rendered', !panel(kit));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: crossCheckReply() }], { enabled: false, features: { 'answer-cross-check': true } });
		check('with the master switch off, no panel is rendered', !panel(kit));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI answer cross-check checks passed');
	process.exit(failures ? 1 : 0);
}

run();
