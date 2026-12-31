// Focused smoke for the AI retest changelog narration.
//
// The input is fully derived and small, so what needs pinning is what the
// draft is allowed to say: both criterion lists in the answer are checked
// against the two lists that were sent, and a draft naming a criterion on the
// wrong side of the comparison, or one that was never sent at all, is dropped
// whole. The draft is the shared suggestion component, insert-only into the
// statement's improvements paragraph – its Insert names that paragraph –
// offered only while that paragraph is empty, and stamped when accepted, with
// focus left in the paragraph after the entry. The derived changelog the
// statement publishes is unchanged either way. The two audit dates travel
// under their own names, so a missing one never moves the other into its
// place.
//
// Run: node tests/js/smoke_ai_retest_changelog.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems } = require('./helpers/ai-suggestion');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const Exemplars = require(path.join(__dirname, '..', '..', 'app', 'ai-exemplars.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.retestChangelog;
const FIXED_NAME = '1.4.3 Contrast (Minimum)';
const ENTRY = 'The website was re-tested this year. Contrast on the sample pages now meets the standard, and two issues found last year remain.';

// Last year's failing criteria, one of which passes in this audit.
function retestAudit() {
	const audit = sampleAudit();
	audit.checklist = { ...audit.checklist, 'q-p1-text-contrast': { answer: 'yes' }, 'q-p2-error-contrast': { answer: 'yes' } };
	audit.statement = { complianceStatus: 'partially', organisationName: 'Example Council', lastTestedDate: '2026-06-10' };
	audit.retest = {
		baseFileName: 'last-year.json',
		baseExportedAt: '2025-07-01T09:00:00.000Z',
		baseAuditDate: '2025-06-12',
		startedAt: '2026-06-01T09:00:00.000Z',
		baseFailingCriteria: [{ criterion: '1.4.3', name: FIXED_NAME }],
	};
	return audit;
}

function changelogReply(overrides = {}) {
	return chatReply(Object.assign({ entry: ENTRY, improved: [FIXED_NAME], regressed: [] }, overrides));
}

const slot = kit => kit.document.querySelector('.ai-changelog-slot');
const improvements = kit => kit.document.querySelector('textarea[data-statement-key="improvements"]');

async function boot(completions, options = {}) {
	const kit = await bootAiWorkbench(Object.assign({
		audit: retestAudit(),
		features: { 'retest-changelog-draft': true },
		completions,
	}, options));
	installExecCommand(kit.window);
	return kit;
}

async function run() {
	console.log('Workbench AI retest changelog narration');

	// ---- 1. the whole route ------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: changelogReply() }]);
		check('the statement shows this retest\'s derived changelog',
			!!kit.document.querySelector('.statement-changelog-entry'));
		check('the draft action sits with the changelog', !!slot(kit)?.querySelector('.ai-action-btn'));
		check('the action is marked as AI', aiTriggerProblems(slot(kit)?.querySelector('.ai-action-btn')).length === 0, aiTriggerProblems(slot(kit)?.querySelector('.ai-action-btn')).join('; '));
		check('the action names what it does', slot(kit).querySelector('.ai-action-btn').textContent === COPY.action);
		check('nothing is sent before the auditor asks', kit.completions().length === 0);

		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);

		const body = kit.sentBody();
		check('one request was sent', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id',
			body.response_format.json_schema.name === 'retest-changelog-draft');
		check('the task, the reply shape and the example texts come from the writing style',
			body.messages[0].content.includes('Draft one changelog entry for an accessibility statement')
			&& body.messages[0].content.includes('<<<AUDITPAD-DATA:EXAMPLES>>>') && Exemplars.forFeature('retest-changelog-draft').some(record => record.output.entry && body.messages[0].content.includes(record.output.entry)));
		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context))
				=== JSON.stringify(['newlyFailing', 'nowPassing', 'unchangedCount', 'auditDates']),
			Object.keys(context).join(', '));
		check('the derived comparison travels and nothing else',
			JSON.stringify(context.nowPassing) === JSON.stringify([FIXED_NAME])
			&& Number.isInteger(context.unchangedCount),
			JSON.stringify(context));
		check('the two audit dates travel, each under its own name',
			JSON.stringify(context.auditDates) === JSON.stringify({ previous: '2025-06-12', current: '2026-06-10' }),
			JSON.stringify(context.auditDates));
		check('the task says which date is which',
			/auditDates gives the previous audit's date as previous and the current audit's date as current/.test(body.messages[0].content));
		check('no page address or report wording reaches the request',
			!JSON.stringify(body).includes('example.test') && !JSON.stringify(body).includes('measured at 3.1:1'));

		const proposal = slot(kit).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the entry renders beside the changelog', !!proposal);
		check('it carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('the improvements paragraph is still empty', improvements(kit).value === '');
		check('the audit is untouched', !kit.stored().statement.improvements);
		check('the entry is the shared suggestion component, with Insert and Dismiss',
			suggestionFrameProblems(proposal, { primaryLabel: WorkbenchCopy.aiFeatures.suggestion.insert }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: WorkbenchCopy.aiFeatures.suggestion.insert }).join('; '));
		const insert = proposal.querySelector('.ai-suggestion-primary');
		check('Insert names the paragraph it fills, which sits elsewhere',
			insert.getAttribute('aria-label') === COPY.insertLabel && proposal.textContent.includes(COPY.hint));
		check('focus moved from the trigger the auditor pressed to Insert', kit.document.activeElement === insert);

		kit.click(insert);
		check('the entry lands in the improvements paragraph', improvements(kit).value.includes(ENTRY));
		check('focus moves into the improvements paragraph, after the entry',
			kit.document.activeElement === improvements(kit) && improvements(kit).selectionStart === improvements(kit).value.length);
		check('a status line says the draft was inserted and how to undo it',
			slot(kit).querySelector('.ai-suggestion-status')?.textContent === WorkbenchCopy.aiFeatures.suggestion.insertedStatus);
		check('it reached the audit through the field\'s own path',
			String(kit.stored().statement.improvements || '').includes(ENTRY));
		const provenance = kit.stored().aiProvenance['statement:improvements'];
		check('provenance is stamped on the field it was inserted into',
			provenance && provenance.source === 'ai' && provenance.ai.feature === 'retest-changelog-draft',
			JSON.stringify(provenance));
		check('the derived changelog itself is unchanged',
			!!kit.document.querySelector('.statement-changelog-entry'));
		check('a paragraph that now holds wording is offered no further draft',
			!slot(kit).querySelector('.ai-action-btn'));
		await kit.close();
	}

	// ---- 1b. a missing date leaves the other where it belongs --------------
	{
		const audit = retestAudit();
		audit.retest.baseAuditDate = '';
		const kit = await boot([{ status: 200, json: changelogReply() }], { audit });
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('with no earlier date, the current date still travels as the current one',
			JSON.stringify(kit.sentContext().auditDates) === JSON.stringify({ current: '2026-06-10' }),
			JSON.stringify(kit.sentContext().auditDates));
		await kit.close();
	}
	{
		const audit = retestAudit();
		audit.statement.lastTestedDate = '';
		const kit = await boot([{ status: 200, json: changelogReply() }], { audit });
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('with no current date, the earlier date still travels as the earlier one',
			JSON.stringify(kit.sentContext().auditDates) === JSON.stringify({ previous: '2025-06-12' }),
			JSON.stringify(kit.sentContext().auditDates));
		await kit.close();
	}

	// ---- 2. a draft naming a criterion it was not given is dropped whole ---
	{
		const kit = await boot([{ status: 200, json: changelogReply({ improved: [FIXED_NAME, '2.4.7 Focus Visible'] }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a criterion that was never sent drops the whole draft',
			!slot(kit).querySelector('.ai-proposal'));
		check('the surface says nothing was offered',
			slot(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		check('the improvements paragraph is still empty', improvements(kit).value === '');
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: changelogReply({ improved: [], regressed: [FIXED_NAME] }) }]);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a criterion listed on the wrong side of the comparison drops the whole draft',
			!slot(kit).querySelector('.ai-proposal'));
		await kit.close();
	}

	// ---- 3. an audit that is not a retest offers nothing --------------------
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit({ statement: { complianceStatus: 'partially' } }),
			features: { 'retest-changelog-draft': true },
			completions: [],
		});
		check('an audit with no retest comparison offers no entry to draft', !slot(kit));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	// ---- 4. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: changelogReply() }], { features: {} });
		check('with the feature toggle off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: changelogReply() }], { enabled: false, features: { 'retest-changelog-draft': true } });
		check('with the master switch off, no action is offered', !slot(kit).querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI retest changelog checks passed');
	process.exit(failures ? 1 : 0);
}

run();
