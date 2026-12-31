// Focused smoke for AI per-issue short descriptions in the statement stage.
//
// The statement's non-accessible-content list prints the report's own wording.
// This feature offers a plainer sentence per issue, saved as an override the
// auditor can edit or clear. Proves: the request carries one issue at a time
// and nothing else; the draft renders beside the field and never in it, as
// the shared suggestion component — Insert into an empty field, and one inline
// diff with Accept over a sentence already saved; Insert and Accept go through
// the wording field's own input path, fill the override, stamp provenance and
// put the sentence into the generated statement page; editing the override
// clears the flag; clearing it puts the report wording back, byte for byte;
// Dismiss and Escape leave the field as it was; and an audit that never
// touches the feature produces exactly the statement it produced before.
//
// The panel itself needs no AI. Proves as well: with AI assistance off the
// panel still lists each issue with its wording field, and offers no drafting
// action; unticking a criterion takes it out of the statement and leaves the
// audit recording it as failing, with a note that says so; an issue with
// every criterion unticked still prints its description; a planned fix prints
// beneath its issue exactly as typed; and the planned-fix draft is offered
// only once a date or a controller is recorded, sends only what was typed,
// and is dropped when it names a date the auditor did not type.
//
// Run: node tests/js/smoke_ai_statement_issue.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, sampleAudit } = require('./helpers/ai-workbench');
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

const COPY = WorkbenchCopy.aiFeatures.statementIssue;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const REPORT_WORDING = 'Images on the home page carry no text alternative, measured at 3.1:1.';
// The same issue as an earlier session of the audit worded it, before the
// report text was edited.
const OLDER_REPORT_WORDING = 'Images on the home page have no text alternative.';
const PLAIN_SENTENCE = 'Some pictures on the home page have no description, so screen reader users cannot tell what they show.';

function issueReply(overrides = {}) {
	return chatReply(Object.assign({
		public_sentence: PLAIN_SENTENCE,
		jargon_removed: ['text alternative'],
		uncertain: false,
	}, overrides));
}

const STATEMENT = WorkbenchCopy.statement;
const row = kit => kit.document.querySelector('.statement-issue-row[data-index="0"]');
const planField = (kit, name) => row(kit).querySelector(`[data-plan-field="${name}"]`);
const override = kit => kit.document.getElementById('statement-issue-wording-0');

// The statement as the auditor gets it: the surface's own Copy statement HTML
// action, read back off the clipboard the boot installs.
async function statementHtml(kit) {
	kit.copied.length = 0;
	kit.click(kit.document.querySelector('[data-act="statement-copy"]'));
	await kit.settle(30);
	return kit.copied[0] || '';
}

// The document the Word statement is generated from: the surface's Word
// action hands the generator a builder, taken here at that seam in place of
// the Word engine.
async function wordStatementDocument(kit) {
	kit.generation.context = null;
	kit.click(kit.document.querySelector('[data-act="statement-word"]'));
	await kit.until(() => kit.generation.context);
	const context = kit.generation.context;
	return context ? context.buildDocument() : null;
}

async function boot(completions, options = {}) {
	const audit = sampleAudit();
	audit.statement = { complianceStatus: 'partially', organisationName: 'Example Council' };
	const copied = [];
	const generation = { context: null };
	const kit = await bootAiWorkbench(Object.assign({
		audit,
		features: { 'statement-issue-description': true },
		completions,
		beforeScripts(window) {
			Object.defineProperty(window.navigator, 'clipboard', {
				configurable: true,
				value: { writeText: text => { copied.push(String(text)); return Promise.resolve(); } },
			});
			let module;
			Object.defineProperty(window, 'WorkbenchGenerate', {
				configurable: true,
				get() { return module; },
				set(value) {
					module = Object.assign({}, value, {
						runStatement: async context => { generation.context = context; return null; },
					});
				},
			});
		},
	}, options));
	kit.copied = copied;
	kit.generation = generation;
	return kit;
}

async function run() {
	console.log('Workbench AI statement issue descriptions');

	// ---- 1. the whole route ------------------------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply() }]);
		check('the statement stage carries a per-issue wording panel',
			!!kit.document.querySelector('.statement-issue-panel'));
		check('each grouped issue shows the report\'s own wording',
			row(kit).querySelector('.statement-issue-source').textContent === REPORT_WORDING);
		check('each issue has its own labelled wording field',
			!!override(kit) && kit.document.querySelector('label[for="statement-issue-wording-0"]').textContent === COPY.fieldLabel(1));
		check('the field starts empty', override(kit).value === '');
		check('turning the feature on adds no field to the audit',
			(kit.stored().statement || {}).issueDescriptions === undefined,
			JSON.stringify(kit.stored().statement));
		check('the statement prints the report wording before any of this is used',
			(await statementHtml(kit)).includes(REPORT_WORDING));

		const action = row(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the drafting action sits on the issue', !!action && action.textContent === COPY.action);
		kit.click(action);
		await kit.settle(120);

		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['issueReportText', 'issueCriteria']),
			Object.keys(context).join(', '));
		check('one issue travels at a time', context.issueReportText === REPORT_WORDING);
		check('the criteria under the issue travel by name', Array.isArray(context.issueCriteria) && context.issueCriteria.length > 0);
		check('no page name or address reaches the request',
			!JSON.stringify(kit.sentBody()).includes('example.test')
			&& !JSON.stringify(kit.sentBody()).includes('Branch search'));

		const proposal = row(kit).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the draft renders beside the field', !!proposal);
		check('the draft carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('a draft into the empty field is the shared suggestion component, with Insert',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).join('; '));
		check('the field is still empty while the draft stands', override(kit).value === '');
		check('focus moved from the trigger the auditor pressed to Insert',
			kit.document.activeElement === proposal.querySelector('.ai-suggestion-primary'));

		kit.click(proposal.querySelector('.ai-suggestion-primary'));
		check('inserting fills the wording field', override(kit).value === PLAIN_SENTENCE);
		check('focus is in the wording field, after the sentence',
			kit.document.activeElement === override(kit) && override(kit).selectionStart === PLAIN_SENTENCE.length);
		check('a status line says the draft was inserted and how to undo it',
			row(kit).querySelector('.ai-suggestion-status')?.textContent === SUGGESTION.insertedStatus);
		check('the override is saved against the issue',
			kit.stored().statement.issueDescriptions['check:q-p1-alttext-exists'] === PLAIN_SENTENCE,
			JSON.stringify(kit.stored().statement.issueDescriptions));
		const provenance = kit.stored().aiProvenance['statementIssue:check:q-p1-alttext-exists'];
		check('provenance is stamped against the issue', provenance && provenance.source === 'ai', JSON.stringify(provenance));
		check('the stamp records the feature and the host',
			provenance.ai.feature === 'statement-issue-description' && provenance.ai.service === `127.0.0.1:${kit.mock.port}`);
		check('the visible flag stands beside the issue',
			row(kit).querySelector('.ai-flag-slot .ai-draft-flag')?.textContent === WorkbenchCopy.ai.draftedFlag);
		check('the proposal is cleared once it has been accepted', !row(kit).querySelector('.ai-proposal'));

		const page = await statementHtml(kit);
		check('the generated statement now prints the plainer sentence', page.includes(PLAIN_SENTENCE));
		check('and no longer prints the report wording for that issue', !page.includes(REPORT_WORDING));
		check('the report\'s own wording is untouched', kit.stored().checklist['q-p1-alttext-exists'].reportText === REPORT_WORDING);
		// The Word statement is written from the document the surface's
		// builder hands the Word engine, so that document is what is read
		// here: its derived statementData is what the engine prints.
		const wordDocument = await wordStatementDocument(kit);
		const wordStatement = JSON.stringify((wordDocument || {}).statementData || null);
		check('the Word statement is built from the same wording as the page',
			wordStatement.includes(PLAIN_SENTENCE) && !wordStatement.includes(REPORT_WORDING), wordStatement.slice(0, 400));

		// ---- editing and clearing ------------------------------------------
		kit.type(override(kit), `${PLAIN_SENTENCE} We are fixing this.`);
		kit.flush();
		const edited = kit.stored().aiProvenance['statementIssue:check:q-p1-alttext-exists'];
		check('the auditor\'s first edit moves the source to edited',
			edited.source === 'edited' && edited.upstreamSource === 'ai', JSON.stringify(edited));
		check('the AI trail survives the edit', edited.ai.feature === 'statement-issue-description');

		kit.type(override(kit), '   ');
		kit.flush();
		check('clearing the field drops the override, and the field with it',
			kit.stored().statement.issueDescriptions === undefined,
			JSON.stringify(kit.stored().statement));
		check('the statement prints the report wording again', (await statementHtml(kit)).includes(REPORT_WORDING));
		await kit.close();
	});

	// ---- 1b. an edited report text keeps its override ----------------------
	//
	// The override keys on the source — the checklist question — not on the
	// wording, so editing the check's report text re-points it instead of
	// orphaning it. The panel says the report wording has moved on, and the
	// saved sentence is still the auditor's to judge.
	await section(async () => {
		const audit = sampleAudit();
		audit.statement = {
			complianceStatus: 'partially',
			organisationName: 'Example Council',
			issueDescriptions: { 'check:q-p1-alttext-exists': PLAIN_SENTENCE },
			// What the report said when the plainer sentence was saved. The
			// report has since been reworded to REPORT_WORDING.
			issueDescriptionSources: { 'check:q-p1-alttext-exists': OLDER_REPORT_WORDING },
		};
		const kit = await boot([{ status: 200, json: issueReply() }], { audit });
		check('the override survives the report wording being edited',
			override(kit).value === PLAIN_SENTENCE, override(kit).value);
		check('the panel shows the report’s current wording',
			row(kit).querySelector('.statement-issue-source').textContent === REPORT_WORDING);
		check('the panel says the report wording has changed since the sentence was saved',
			row(kit).querySelector('.statement-issue-outdated')?.textContent === COPY.outdated,
			row(kit).textContent.slice(0, 300));
		check('the statement still publishes the saved sentence',
			(await statementHtml(kit)).includes(PLAIN_SENTENCE));

		// Rewriting the sentence settles it against the wording as it now
		// stands, and the advisory line goes.
		kit.type(override(kit), `${PLAIN_SENTENCE} We are fixing this.`);
		kit.flush();
		check('rewriting the sentence records the wording it now answers',
			kit.stored().statement.issueDescriptionSources['check:q-p1-alttext-exists'] === REPORT_WORDING,
			JSON.stringify(kit.stored().statement.issueDescriptionSources));
		kit.click(kit.document.querySelector('.statement-issue-row .ai-action-btn'));
		await kit.settle(120);
		check('the advisory line is gone once the sentence has been rewritten',
			!row(kit).querySelector('.statement-issue-outdated'), row(kit).textContent.slice(0, 300));

		// Redrafting over a saved sentence is a rewrite of it: one inline diff
		// with Accept.
		const redraft = row(kit).querySelector('.ai-suggestion');
		check('a redraft over saved wording is the shared suggestion component, with Accept',
			suggestionFrameProblems(redraft, { primaryLabel: SUGGESTION.accept }).length === 0,
			suggestionFrameProblems(redraft, { primaryLabel: SUGGESTION.accept }).join('; '));
		check('it shows the saved sentence against the redraft as one inline diff',
			diffProblems(redraft.querySelector('.ai-diff')).length === 0
			&& visibleText(redraft.querySelector('.ai-diff del')).includes('We are fixing this.'),
			visibleText(redraft.querySelector('.ai-diff')));
		kit.click(redraft.querySelector('.ai-suggestion-primary'));
		check('Accept rewrites the saved sentence through the field', override(kit).value === PLAIN_SENTENCE, override(kit).value);
		check('the rewrite is saved against the issue',
			kit.stored().statement.issueDescriptions['check:q-p1-alttext-exists'] === PLAIN_SENTENCE);
		check('provenance is stamped against the issue, as for a draft',
			kit.stored().aiProvenance['statementIssue:check:q-p1-alttext-exists'].source === 'ai');
		check('the status line says the suggestion was accepted',
			row(kit).querySelector('.ai-suggestion-status')?.textContent === SUGGESTION.accepted);
		await kit.close();
	});
	await section(async () => {
		const audit = sampleAudit();
		audit.statement = {
			complianceStatus: 'partially',
			organisationName: 'Example Council',
			issueDescriptions: { 'check:q-p1-alttext-exists': PLAIN_SENTENCE },
			issueDescriptionSources: { 'check:q-p1-alttext-exists': REPORT_WORDING },
		};
		const kit = await boot([{ status: 200, json: issueReply() }], { audit });
		check('a sentence written against the wording the report still carries says nothing',
			!row(kit).querySelector('.statement-issue-outdated'), row(kit).textContent.slice(0, 300));
		await kit.close();
	});

	// ---- 1c. a wording-keyed override from an older audit -------------------
	await section(async () => {
		const audit = sampleAudit();
		audit.statement = {
			complianceStatus: 'partially',
			organisationName: 'Example Council',
			// The key an audit saved before the override keyed on its source.
			issueDescriptions: { [REPORT_WORDING]: PLAIN_SENTENCE },
		};
		const kit = await boot([{ status: 200, json: issueReply() }], { audit });
		check('the older override still fills the field', override(kit).value === PLAIN_SENTENCE);
		const stored = kit.stored().statement;
		check('it is re-keyed onto the check it came from',
			stored.issueDescriptions['check:q-p1-alttext-exists'] === PLAIN_SENTENCE,
			JSON.stringify(stored.issueDescriptions));
		check('the wording-keyed entry is gone',
			stored.issueDescriptions[REPORT_WORDING] === undefined,
			JSON.stringify(stored.issueDescriptions));
		check('the wording it was written against is recorded with it',
			stored.issueDescriptionSources['check:q-p1-alttext-exists'] === REPORT_WORDING,
			JSON.stringify(stored.issueDescriptionSources));
		check('a migrated override is not announced as out of date',
			!row(kit).querySelector('.statement-issue-outdated'), row(kit).textContent.slice(0, 300));
		check('the statement publishes it exactly as before',
			(await statementHtml(kit)).includes(PLAIN_SENTENCE));
		await kit.close();
	});

	// ---- 2. discarding leaves the field empty ------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply() }]);
		kit.click(row(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		kit.click(row(kit).querySelector('.ai-proposal-discard'));
		check('Dismiss removes the draft', !row(kit).querySelector('.ai-proposal'));
		check('Dismiss leaves the wording field empty', override(kit).value === '');
		check('nothing was saved against the issue',
			!((kit.stored().statement || {}).issueDescriptions || {})['check:q-p1-alttext-exists']);
		check('focus goes back to the wording field', kit.document.activeElement === override(kit));
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply() }]);
		kit.click(row(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		kit.key(kit.document.activeElement, 'Escape');
		check('Escape inside the draft dismisses it', !row(kit).querySelector('.ai-proposal'));
		check('Escape puts focus back in the wording field', kit.document.activeElement === override(kit));
		await kit.close();
	});

	// ---- 2b. wording typed after the request ---------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply() }]);
		kit.click(row(kit).querySelector('.ai-action-btn'));
		override(kit).focus();
		kit.type(override(kit), 'Some images have no description.');
		await kit.settle(120);
		check('a draft for a field the auditor has since written in says the wording has changed',
			row(kit).querySelector('.ai-suggestion-stale')?.textContent === SUGGESTION.stale);
		check('its Insert is disabled', row(kit).querySelector('.ai-suggestion-primary').disabled === true);
		check('focus stays in the field the auditor went back to', kit.document.activeElement === override(kit));
		check('the auditor\'s sentence stands', override(kit).value === 'Some images have no description.');
		await kit.close();
	});

	// ---- 3. uncertain renders nothing --------------------------------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply({ uncertain: true }) }]);
		kit.click(row(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an uncertain answer renders no draft', !row(kit).querySelector('.ai-proposal'));
		check('the surface says nothing was offered',
			row(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	});

	// ---- 4. off means no drafting, and the panel still works ----------------
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply() }], { features: {} });
		check('with the feature toggle off, the panel still lists the issues',
			!!kit.document.querySelector('.statement-issue-panel') && row(kit).querySelector('.statement-issue-source').textContent === REPORT_WORDING);
		check('the panel is a disclosure named for what it holds',
			kit.document.querySelector('.statement-issue-panel').tagName === 'DETAILS'
			&& kit.document.querySelector('.statement-issue-panel > summary').textContent === STATEMENT.issues.summary(kit.document.querySelectorAll('.statement-issue-row').length,
				Number((kit.document.querySelector('.statement-issue-panel > summary').textContent.match(/(\d+) criteri/) || [])[1])));
		check('and offers no drafting action', !kit.document.querySelector('.statement-issue-panel .ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		check('the statement is exactly the statement it was',
			(await statementHtml(kit)).includes(REPORT_WORDING));

		// Wording typed by hand is saved and published without any AI.
		kit.type(override(kit), 'Some pictures have no description.');
		kit.flush();
		check('wording typed by hand is saved against the issue',
			kit.stored().statement.issueDescriptions['check:q-p1-alttext-exists'] === 'Some pictures have no description.');
		check('and reaches the statement', (await statementHtml(kit)).includes('Some pictures have no description.'));
		check('nothing is stamped as AI', !(kit.stored().aiProvenance || {})['statementIssue:check:q-p1-alttext-exists']);
		kit.type(override(kit), '');
		kit.flush();

		// ---- criteria listed under the issue --------------------------------
		const box = row(kit).querySelector('.statement-issue-criterion');
		check('each criterion mapped to the issue is a ticked checkbox in the issue\'s row, one disclosure deep',
			!!box && box.checked && box.dataset.criterion === '1.1.1' && !!box.closest('.statement-issue-criteria')
			&& box.closest('details') === box.closest('.statement-issue-panel'));
		check('the checkbox group is named and says what unticking does',
			row(kit).querySelector('.statement-issue-fieldset legend').textContent === STATEMENT.issues.criteriaLegend(1, 1, 1)
			&& kit.document.getElementById(row(kit).querySelector('.statement-issue-fieldset').getAttribute('aria-describedby')).textContent === STATEMENT.issues.criteriaHint);
		check('the statement links the criterion before anything is unticked', (await statementHtml(kit)).includes('#non-text-content'));
		const failingBefore = kit.window.FettleStatementData.deriveStatementData(kit.stored(), kit.window.AuditQuestionBank).counts.auditFailingCriteria;
		box.checked = false;
		box.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
		kit.flush();
		check('unticking is saved against the issue\'s source',
			JSON.stringify(kit.stored().statement.criteriaExclusions) === JSON.stringify({ 'check:q-p1-alttext-exists': ['1.1.1'] }),
			JSON.stringify(kit.stored().statement.criteriaExclusions));
		check('the group counts what is still listed',
			row(kit).querySelector('.statement-issue-fieldset legend').textContent === STATEMENT.issues.criteriaLegend(1, 0, 1));
		check('a status line confirms the change and names where to check it',
			row(kit).querySelector('.statement-issue-criteria-status').textContent === STATEMENT.issues.criteriaSaved(0, 1));
		check('the note under the heading says a criterion is unticked and still failing',
			kit.document.querySelector('.statement-derived-note').textContent.includes(STATEMENT.untickedNote(1)));
		const unticked = await statementHtml(kit);
		check('the statement no longer links the unticked criterion', !unticked.includes('#non-text-content'));
		check('an issue with every criterion unticked still prints its description', unticked.includes(REPORT_WORDING));
		const derivedAfter = kit.window.FettleStatementData.deriveStatementData(kit.stored(), kit.window.AuditQuestionBank);
		check('the audit still records the criterion as failing',
			derivedAfter.counts.auditFailingCriteria === failingBefore
			&& derivedAfter.auditFailingCriteria.some(entry => entry.criterion === '1.1.1')
			&& !derivedAfter.failingCriteria.some(entry => entry.criterion === '1.1.1'));
		check('the report\'s own answer is untouched', kit.stored().checklist['q-p1-alttext-exists'].answer === 'no');
		box.checked = true;
		box.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
		kit.flush();
		check('ticking it again removes the field from the audit', kit.stored().statement.criteriaExclusions === undefined);
		check('and the statement links it again', (await statementHtml(kit)).includes('#non-text-content'));

		// ---- the planned fix -------------------------------------------------
		check('the planned fix is its own group in the issue\'s row, one disclosure deep',
			!!planField(kit, 'plannedFix').closest('.statement-issue-plan[role="group"]')
			&& planField(kit, 'plannedFix').closest('details') === planField(kit, 'plannedFix').closest('.statement-issue-panel'));
		check('nothing about a fix is printed before one is recorded', !(await statementHtml(kit)).includes('We plan to'));
		kit.type(planField(kit, 'plannedFix'), 'the end of the Spring term 2027');
		planField(kit, 'plannedFix').dispatchEvent(new kit.window.Event('change', { bubbles: true }));
		kit.flush();
		check('the date is saved against the issue exactly as typed',
			kit.stored().statement.issuePlans['check:q-p1-alttext-exists'].plannedFix === 'the end of the Spring term 2027');
		check('a status line confirms the save and names where to check it',
			row(kit).querySelector('.statement-issue-plan-status').textContent === STATEMENT.issues.planSaved);
		check('the statement prints the date as typed beneath the issue',
			new RegExp(`${REPORT_WORDING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} [^<]*the end of the Spring term 2027`).test(await statementHtml(kit)));
		planField(kit, 'controlledBy').value = 'supplier';
		planField(kit, 'controlledBy').dispatchEvent(new kit.window.Event('input', { bubbles: true }));
		kit.flush();
		check('who controls the fix is saved', kit.stored().statement.issuePlans['check:q-p1-alttext-exists'].controlledBy === 'supplier');
		const supplierLine = kit.window.FettleStatementData.issuePlanSentences({ controlledBy: 'supplier' })[0];
		check('and the statement says the fix depends on a supplier', !!supplierLine && (await statementHtml(kit)).includes(supplierLine));
		kit.type(planField(kit, 'sentence'), 'We plan to describe every picture by the end of the Spring term 2027.');
		kit.flush();
		const worded = await statementHtml(kit);
		check('a sentence the auditor writes is printed in place of the standard ones',
			worded.includes('We plan to describe every picture by the end of the Spring term 2027.') && !worded.includes('We plan to fix this by'));
		check('with the feature off no planned-fix draft is offered', !row(kit).querySelector('.ai-statement-plan-slot .ai-action-btn'));
		['plannedFix', 'sentence'].forEach(name => kit.type(planField(kit, name), ''));
		planField(kit, 'controlledBy').value = '';
		planField(kit, 'controlledBy').dispatchEvent(new kit.window.Event('input', { bubbles: true }));
		planField(kit, 'controlledBy').dispatchEvent(new kit.window.Event('change', { bubbles: true }));
		kit.flush();
		check('clearing the plan removes the field from the audit', kit.stored().statement.issuePlans === undefined,
			JSON.stringify(kit.stored().statement));
		check('and the status line says nothing is printed', row(kit).querySelector('.statement-issue-plan-status').textContent === STATEMENT.issues.planCleared);
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: issueReply() }], { enabled: false, features: { 'statement-issue-description': true } });
		check('with the master switch off, the panel is there without a drafting action',
			!!kit.document.querySelector('.statement-issue-panel') && !kit.document.querySelector('.statement-issue-panel .ai-action-btn'));
		await kit.close();
	});

	// ---- 5. the planned-fix draft --------------------------------------------
	await section(async () => {
		const PLAN = 'We plan to add a description to every picture by June 2027.';
		const kit = await boot([{ status: 200, json: chatReply({ plan_sentence: PLAN, uncertain: false }) }]);
		const planSlot = () => row(kit).querySelector('.ai-statement-plan-slot');
		check('no planned-fix draft is offered before a date or a controller is recorded', !planSlot().querySelector('.ai-action-btn'));
		kit.type(planField(kit, 'plannedFix'), 'June 2027');
		kit.flush();
		const action = planSlot().querySelector('.ai-action-btn');
		check('once a date is typed the draft is offered, marked as AI',
			!!action && action.textContent === COPY.planAction && aiTriggerProblems(action).length === 0);
		check('its accessible name says which issue it is for', action.getAttribute('aria-label') === COPY.planActionLabel(1));
		kit.click(action);
		await kit.settle(120);
		const context = kit.sentContext();
		check('the request carries the issue wording and what the auditor typed, and nothing else',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['issueReportText', 'plannedFix']),
			Object.keys(context).join(', '));
		check('the date travels exactly as typed', context.plannedFix === 'June 2027');
		check('no page name or address reaches the request',
			!JSON.stringify(kit.sentBody()).includes('example.test') && !JSON.stringify(kit.sentBody()).includes('Branch search'));
		const proposal = planSlot().querySelector('.ai-proposal');
		check('the draft is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('it is the shared suggestion component, with Insert',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).join('; '));
		check('the sentence field is still empty while the draft stands', planField(kit, 'sentence').value === '');
		kit.click(proposal.querySelector('.ai-suggestion-primary'));
		kit.flush();
		check('Insert fills the sentence field', planField(kit, 'sentence').value === PLAN);
		check('the sentence is saved against the issue', kit.stored().statement.issuePlans['check:q-p1-alttext-exists'].sentence === PLAN);
		const provenance = kit.stored().aiProvenance['statementIssuePlan:check:q-p1-alttext-exists'];
		check('provenance is stamped against the planned-fix sentence', provenance && provenance.source === 'ai' && provenance.ai.feature === 'statement-issue-description',
			JSON.stringify(provenance));
		check('the visible flag stands beside the sentence',
			row(kit).querySelector('.statement-issue-plan .ai-flag-slot').textContent.includes(WorkbenchCopy.ai.draftedFlag));
		check('the statement prints the accepted sentence beneath the issue', (await statementHtml(kit)).includes(`${REPORT_WORDING} ${PLAN}`));
		kit.type(planField(kit, 'sentence'), `${PLAN} `);
		kit.type(planField(kit, 'sentence'), 'We plan to describe every picture by June 2027.');
		kit.flush();
		check('the auditor\'s first edit moves the source to edited',
			kit.stored().aiProvenance['statementIssuePlan:check:q-p1-alttext-exists'].source === 'edited');
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: chatReply({ plan_sentence: 'We plan to add a description to every picture by March 2027.', uncertain: false }) }]);
		kit.type(planField(kit, 'plannedFix'), 'June 2027');
		kit.flush();
		kit.click(row(kit).querySelector('.ai-statement-plan-slot .ai-action-btn'));
		await kit.settle(120);
		check('a draft naming a date the auditor did not type is dropped',
			!row(kit).querySelector('.ai-statement-plan-slot .ai-proposal') && planField(kit, 'sentence').value === '');
		await kit.close();
	});
	await section(async () => {
		const kit = await boot([{ status: 200, json: chatReply({ plan_sentence: 'We plan to fix this with our supplier by next summer.', uncertain: false }) }]);
		planField(kit, 'controlledBy').value = 'supplier';
		planField(kit, 'controlledBy').dispatchEvent(new kit.window.Event('input', { bubbles: true }));
		kit.flush();
		kit.click(row(kit).querySelector('.ai-statement-plan-slot .ai-action-btn'));
		await kit.settle(120);
		check('with no date typed the request carries none',
			kit.sentContext().plannedFix === undefined && kit.sentContext().controlledBy === 'supplier');
		check('and a draft that invents a date is dropped',
			!row(kit).querySelector('.ai-statement-plan-slot .ai-proposal') && planField(kit, 'sentence').value === '');
		await kit.close();
	});

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI statement issue description checks passed');
	process.exit(failures ? 1 : 0);
}

run();
