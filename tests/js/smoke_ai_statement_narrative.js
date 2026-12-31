// Focused smoke for the AI statement narrative drafts.
//
// This is public, legally adjacent copy, so the smoke pins the boundaries: the
// draft is offered only while the field is empty, as the shared suggestion
// component with Insert and Dismiss; it is insert-only through the field's
// own insert path, leaving focus in the field after the paragraph; it is
// stamped and flagged until the auditor edits it, the model's action-point
// context feeds the improvements paragraph and nothing else, and the
// statement's required sentences are unchanged whether a draft was accepted
// or not. It also pins Escape, the golden context, the uncertain answer that
// renders nothing, and off means off.
//
// Each field is drafted from its own data. The list of known problems comes
// back as items, one to a line of the field, and never restates the fixed
// opening line the statement prints above it. The testing method is drafted
// from the test date, the tools and the size of the sample, and a draft that
// gives a number it was not sent is dropped. The note about users' content
// is offered only when Project details declares what users can add.
//
// Run: node tests/js/smoke_ai_statement_narrative.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems } = require('./helpers/ai-suggestion');
const { orderedIn } = require('./helpers/ordering');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.statementNarrative;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const PARAGRAPH = 'Parts of this website are not fully accessible. Some pictures have no description, and some controls cannot be reached with a keyboard.';
const IMPROVEMENTS = 'We are adding descriptions to every picture and making the branch search filters reachable with a keyboard.';
const REQUIRED_SENTENCE = 'The Equality and Human Rights Commission (EHRC) is responsible for enforcing';

const ITEMS = ['some pictures do not have a description', 'some controls cannot be reached with a keyboard'];
const LEAD_IN = 'We know some parts of this website are not fully accessible:';
const METHOD = 'We tested a sample of 2 pages. We ran automated checks with axe and then checked each page by hand.';
const USER_CONTENT = 'Members can add their own images. Some of this content may not be fully accessible.';

function listReply(overrides = {}) {
	return chatReply(Object.assign({ items: ITEMS, uncertain: false }, overrides));
}

function paragraphReply(paragraph, overrides = {}) {
	return chatReply(Object.assign({ paragraph, uncertain: false }, overrides));
}

function narrativeReply(overrides = {}) {
	return chatReply(Object.assign({
		paragraph: PARAGRAPH,
		barriers_named: ['pictures without descriptions', 'controls that need a keyboard'],
		uncertain: false,
	}, overrides));
}

const slot = (kit, key) => kit.document.querySelector(`.ai-statement-narrative-slot[data-narrative-key="${key}"]`);
const field = (kit, key) => kit.document.querySelector(`textarea[data-statement-key="${key}"]`);

async function statementHtml(kit) {
	kit.copied.length = 0;
	kit.click(kit.document.querySelector('[data-act="statement-copy"]'));
	await kit.until(() => kit.copied.length > 0);
	return kit.copied[0] || '';
}

async function boot(completions, options = {}) {
	const audit = sampleAudit();
	audit.statement = { complianceStatus: 'partially', organisationName: 'Example Council' };
	const copied = [];
	const kit = await bootAiWorkbench(Object.assign({
		audit,
		features: { 'statement-narrative-draft': true },
		completions,
		beforeScripts(window) {
			Object.defineProperty(window.navigator, 'clipboard', {
				configurable: true,
				value: { writeText: text => { copied.push(String(text)); return Promise.resolve(); } },
			});
		},
	}, options));
	kit.copied = copied;
	installExecCommand(kit.window);
	return kit;
}

async function run() {
	console.log('Workbench AI statement narrative drafts');

	// ---- 1. the how-accessible list, end to end ----------------------------
	{
		const kit = await boot([{ status: 200, json: listReply() }]);
		const before = await statementHtml(kit);
		check('the statement already carries its required sentences', before.includes(REQUIRED_SENTENCE));

		check('the action sits beside the empty field',
			!!slot(kit, 'howAccessible')?.querySelector('.ai-action-btn')
			&& field(kit, 'howAccessible').value === '');
		check('the action names the field it drafts',
			slot(kit, 'howAccessible').querySelector('.ai-action-btn').getAttribute('aria-label')
				=== COPY.listActionLabel(WorkbenchCopy.statement.fields.howAccessible)
			&& slot(kit, 'howAccessible').querySelector('.ai-action-btn').textContent === COPY.listAction);
		check('the action is marked as AI',
			aiTriggerProblems(slot(kit, 'howAccessible')?.querySelector('.ai-action-btn')).length === 0,
			aiTriggerProblems(slot(kit, 'howAccessible')?.querySelector('.ai-action-btn')).join('; '));
		check('nothing is sent before the auditor asks', kit.completions().length === 0);

		kit.click(slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		await kit.until(() => slot(kit, 'howAccessible').querySelector('.ai-proposal'));

		const body = kit.sentBody();
		check('the request is schema-constrained under the feature id',
			body.response_format.json_schema.name === 'statement-narrative-draft');
		const context = kit.sentContext();
		check('the how-accessible draft sends the status and the failing criteria only',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['complianceStatus', 'failingCriterionNames']),
			Object.keys(context).join(', '));
		check('the derived compliance status travels in the surface\'s own words',
			context.complianceStatus === WorkbenchCopy.statement.statusOptions.partially, context.complianceStatus);
		check('the failing criteria travel by name',
			context.failingCriterionNames.some(name => /Non-text Content/i.test(name)),
			JSON.stringify(context.failingCriterionNames));
		check('the follow-up actions never travel with this paragraph', context.actionTexts === undefined);
		check('no page address reaches the request', !JSON.stringify(body).includes('example.test'));

		const proposal = slot(kit, 'howAccessible').querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the draft renders beside the field', !!proposal);
		check('the field is still empty', field(kit, 'howAccessible').value === '');
		check('the stored statement is untouched', !kit.stored().statement.howAccessible);
		check('the draft is headed as a list and shows each item on its own line',
			proposal.querySelector('.ai-proposal-heading').textContent === COPY.listHeading
			&& proposal.querySelector('.ai-proposal-text').textContent === ITEMS.join('\n'));
		check('the fixed opening line is never asked of the model',
			/Do not write the opening line/.test(JSON.stringify(body.messages)));
		check('the draft is the shared suggestion component, with Insert and Dismiss',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insert }).join('; '));
		const insert = proposal.querySelector('.ai-suggestion-primary');
		check('Insert names the field it fills',
			insert.getAttribute('aria-label') === COPY.insertLabel(WorkbenchCopy.statement.fields.howAccessible), insert.getAttribute('aria-label'));
		check('focus moved from the trigger the auditor pressed to Insert', kit.document.activeElement === insert);

		kit.click(insert);
		check('the items now sit in the field, one to a line', field(kit, 'howAccessible').value === ITEMS.join('\n'), field(kit, 'howAccessible').value);
		check('focus is in the field, after the paragraph',
			kit.document.activeElement === field(kit, 'howAccessible')
			&& field(kit, 'howAccessible').selectionStart === field(kit, 'howAccessible').value.length);
		check('a status line beside the field says the draft was inserted and how to undo it',
			slot(kit, 'howAccessible').querySelector('.ai-suggestion-status')?.textContent === SUGGESTION.insertedStatus);
		check('it reached the audit through the field\'s own path',
			kit.stored().statement.howAccessible === ITEMS.join('\n'));
		const provenance = kit.stored().aiProvenance['statement:howAccessible'];
		check('provenance is stamped on the field it was inserted into',
			provenance && provenance.source === 'ai', JSON.stringify(provenance));
		check('the stamp records the feature and the model',
			provenance.ai.feature === 'statement-narrative-draft' && provenance.ai.model === kit.MODEL);
		check('the stamp carries no key', !JSON.stringify(kit.stored()).includes(kit.FIXTURE_KEY));
		check('the flag shows beside the field while the wording is untouched',
			kit.document.querySelector('.ai-flag-slot[data-ai-flag-key="statement:howAccessible"] .ai-draft-flag')?.textContent
				=== WorkbenchCopy.ai.draftedFlag);
		check('a field that now holds wording is offered no further draft',
			!slot(kit, 'howAccessible').querySelector('.ai-action-btn'));

		const after = await statementHtml(kit);
		check('the accepted items reach the published statement as a list under the fixed opening line',
			after.includes(LEAD_IN) && ITEMS.every(item => after.includes(`<li>${item}</li>`)), after.slice(after.indexOf(LEAD_IN), after.indexOf(LEAD_IN) + 300));
		check('the statement\'s required sentences are unchanged', after.includes(REQUIRED_SENTENCE));

		// ---- editing clears the flag ---------------------------------------
		kit.type(field(kit, 'howAccessible'), `${field(kit, 'howAccessible').value} Checked by the auditor.`);
		kit.flush();
		const edited = kit.stored().aiProvenance['statement:howAccessible'];
		check('the auditor\'s first edit moves the source off ai',
			edited.source === 'edited' && edited.upstreamSource === 'ai', JSON.stringify(edited));
		check('the AI trail survives the edit', edited.ai.feature === 'statement-narrative-draft');
		check('the inserted line goes with the edit', !slot(kit, 'howAccessible').querySelector('.ai-suggestion-status'));
		await kit.close();
	}

	// ---- 1b. Escape and Dismiss leave the field empty ---------------------
	{
		const kit = await boot([{ status: 200, json: listReply() }, { status: 200, json: listReply() }]);
		kit.click(slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		await kit.until(() => slot(kit, 'howAccessible').querySelector('.ai-proposal'));
		kit.key(kit.document.activeElement, 'Escape');
		check('Escape inside the draft dismisses it', !slot(kit, 'howAccessible').querySelector('.ai-proposal'));
		check('Escape puts focus back in the empty field',
			kit.document.activeElement === field(kit, 'howAccessible') && field(kit, 'howAccessible').value === '');
		kit.click(slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		await kit.until(() => slot(kit, 'howAccessible').querySelector('.ai-proposal'));
		kit.click(slot(kit, 'howAccessible').querySelector('.ai-proposal-discard'));
		check('Dismiss removes the draft and leaves the field empty',
			!slot(kit, 'howAccessible').querySelector('.ai-proposal') && field(kit, 'howAccessible').value === '');
		check('nothing is stamped', !(kit.stored().aiProvenance || {})['statement:howAccessible']);
		await kit.close();
	}

	// ---- 2. the improvements paragraph carries the follow-up actions ----------
	{
		const kit = await boot([{ status: 200, json: narrativeReply({ paragraph: IMPROVEMENTS }) }]);
		kit.click(slot(kit, 'improvements').querySelector('.ai-action-btn'));
		await kit.until(() => slot(kit, 'improvements').querySelector('.ai-suggestion-primary'));
		const context = kit.sentContext();
		check('the improvements draft also sends the follow-up actions',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['complianceStatus', 'failingCriterionNames', 'actionTexts']),
			Object.keys(context).join(', '));
		check('the follow-up actions travel as the audit holds them',
			JSON.stringify(context.actionTexts) === JSON.stringify(['the alt text thing needs sorting']),
			JSON.stringify(context.actionTexts));
		kit.click(slot(kit, 'improvements').querySelector('.ai-suggestion-primary'));
		check('the improvements paragraph reaches the audit',
			String(kit.stored().statement.improvements || '').includes(IMPROVEMENTS));
		check('and is stamped under its own field key',
			kit.stored().aiProvenance['statement:improvements'].source === 'ai');
		await kit.close();
	}

	// ---- 3. a field the auditor has written in is offered no draft --------
	{
		const kit = await boot([{ status: 200, json: narrativeReply() }]);
		check('the action is offered while the field is empty',
			!!slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		kit.type(field(kit, 'howAccessible'), 'Our own wording for this section.');
		kit.flush();
		check('a field the auditor has written in offers no draft action',
			field(kit, 'howAccessible').value === 'Our own wording for this section.'
			&& !slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		check('and nothing was sent', kit.completions().length === 0);
		await kit.close();
	}

	// ---- 4. an uncertain answer renders nothing ---------------------------
	{
		const kit = await boot([{ status: 200, json: listReply({ items: [], uncertain: true }) }]);
		kit.click(slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		await kit.until(() => kit.completions().length >= 1 && kit.inFlight() === 0
			&& slot(kit, 'howAccessible').querySelector('.ai-proposal-status')?.textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.idle();
		check('an uncertain answer renders nothing at all',
			!slot(kit, 'howAccessible').querySelector('.ai-proposal'));
		check('the surface says nothing was offered',
			slot(kit, 'howAccessible').querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		check('the field is still empty', field(kit, 'howAccessible').value === '');
		await kit.close();
	}

	// ---- 4b. a list that cites a criterion number is dropped ----------------
	{
		const kit = await boot([{ status: 200, json: listReply({ items: ['some pictures fail 1.1.1'] }) }]);
		kit.click(slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		await kit.until(() => kit.completions().length >= 1 && kit.inFlight() === 0
			&& slot(kit, 'howAccessible').querySelector('.ai-action-btn')?.getAttribute('aria-busy') !== 'true');
		await kit.idle();
		check('a list item that cites a criterion number is not offered',
			!slot(kit, 'howAccessible').querySelector('.ai-proposal') && field(kit, 'howAccessible').value === '');
		await kit.close();
	}

	// ---- 4c. the testing method ---------------------------------------------
	{
		const kit = await boot([{ status: 200, json: paragraphReply(METHOD) }]);
		const action = slot(kit, 'methodology')?.querySelector('.ai-action-btn');
		check('the testing-method field sits in the Preparation group with its own draft action',
			!!action && action.getAttribute('aria-label') === COPY.actionLabel(WorkbenchCopy.statement.fields.methodology)
			&& field(kit, 'methodology').closest('.statement-group').querySelector('.section-heading').textContent === WorkbenchCopy.statement.groupHeadings.preparation);
		kit.click(action);
		await kit.until(() => slot(kit, 'methodology').querySelector('.ai-suggestion-primary'));
		const context = kit.sentContext();
		check('the method draft sends the tools and the size of the sample only',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['toolsUsed', 'sampleSize']), Object.keys(context).join(', '));
		check('the sample travels as a count, never as page names',
			context.sampleSize === 2 && !JSON.stringify(kit.sentBody()).includes('Branch search') && !JSON.stringify(kit.sentBody()).includes('example.test'));
		check('the tools travel as Project details records them', JSON.stringify(context.toolsUsed) === JSON.stringify(['axe', 'Chrome 125']), JSON.stringify(context.toolsUsed));
		kit.click(slot(kit, 'methodology').querySelector('.ai-suggestion-primary'));
		check('the method paragraph reaches the audit', kit.stored().statement.methodology === METHOD, kit.stored().statement.methodology);
		check('and is stamped under its own field key', kit.stored().aiProvenance['statement:methodology'].source === 'ai');
		const page = await statementHtml(kit);
		check('the statement prints it inside the Preparation section, after who carried out the test',
			orderedIn(page, 'The test was carried out by', METHOD) && !page.includes('How we tested this website'));
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: paragraphReply('We tested a sample of 40 pages with axe.') }]);
		kit.click(slot(kit, 'methodology').querySelector('.ai-action-btn'));
		await kit.until(() => kit.completions().length >= 1 && kit.inFlight() === 0
			&& slot(kit, 'methodology').querySelector('.ai-action-btn')?.getAttribute('aria-busy') !== 'true');
		await kit.idle();
		check('a method draft that gives a number it was not sent is dropped',
			!slot(kit, 'methodology').querySelector('.ai-proposal') && field(kit, 'methodology').value === '');
		await kit.close();
	}

	// ---- 4d. content the website's users add --------------------------------
	{
		const kit = await boot([{ status: 200, json: paragraphReply(USER_CONTENT) }]);
		check('with no content-authoring declaration, no draft of the users\' content note is offered',
			!!field(kit, 'userContent') && !slot(kit, 'userContent').querySelector('.ai-action-btn'));
		check('the optional block sits behind a disclosure, closed while it is empty',
			field(kit, 'userContent').closest('details.statement-optional')?.open === false
			&& field(kit, 'userContent').closest('details').querySelector('summary').textContent === WorkbenchCopy.statement.disclosures.userContent);
		check('and no insert is offered either', !kit.document.querySelector('.statement-insert-btn[data-statement-target="userContent"]'));
		await kit.close();
	}
	{
		const audit = sampleAudit();
		audit.statement = { complianceStatus: 'partially', organisationName: 'Example Council' };
		audit.projectDetails.contentAuthoring = true;
		audit.projectDetails.contentAuthoringCapabilities = ['images'];
		audit.projectDetails.contentAuthoringRoles = { author: 'members', audience: 'staff' };
		const kit = await boot([{ status: 200, json: paragraphReply(USER_CONTENT) }], { audit });
		const insert = kit.document.querySelector('.statement-insert-btn[data-statement-target="userContent"]');
		check('a declared content-authoring platform offers an insert from Project details',
			!!insert && insert.textContent === WorkbenchCopy.statement.insertFromProject);
		const action = slot(kit, 'userContent').querySelector('.ai-action-btn');
		check('and a draft of the note', !!action);
		kit.click(action);
		await kit.until(() => slot(kit, 'userContent').querySelector('.ai-suggestion-primary'));
		const context = kit.sentContext();
		check('the draft sends the content origin and nothing else',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['contentOrigin']), Object.keys(context).join(', '));
		check('the origin names what users can add and what they are called',
			context.contentOrigin.authors === 'members' && context.contentOrigin.usersCanAdd.length === 1, JSON.stringify(context.contentOrigin));
		check('the model is told the auditor decides whether the regulations apply',
			/Do not say whether the regulations apply/.test(JSON.stringify(kit.sentBody().messages)));
		kit.click(slot(kit, 'userContent').querySelector('.ai-suggestion-primary'));
		check('the note reaches the audit, stamped under its own field key',
			kit.stored().statement.userContent === USER_CONTENT && kit.stored().aiProvenance['statement:userContent'].source === 'ai');
		const page = await statementHtml(kit);
		check('the statement prints it inside the out-of-scope subsection',
			orderedIn(page, 'within the scope of the accessibility regulations</h3>', USER_CONTENT, 'improve accessibility</h2>'));
		// The insert is the same field's other route, and needs no AI.
		kit.type(field(kit, 'userContent'), '');
		kit.click(kit.document.querySelector('.statement-insert-btn[data-statement-target="userContent"]'));
		kit.flush();
		check('the insert writes what the declaration says, in the declared term for the users',
			kit.stored().statement.userContent === WorkbenchCopy.statement.userContentInsert('members')
			&& /^Members can add their own content/.test(kit.stored().statement.userContent), kit.stored().statement.userContent);
		await kit.close();
	}

	// ---- 5. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: narrativeReply() }], { features: {} });
		check('with the feature toggle off, no action is offered',
			!slot(kit, 'howAccessible').querySelector('.ai-action-btn')
			&& !slot(kit, 'improvements').querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: narrativeReply() }], { enabled: false, features: { 'statement-narrative-draft': true } });
		check('with the master switch off, no action is offered',
			!slot(kit, 'howAccessible').querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI statement narrative checks passed');
	process.exit(failures ? 1 : 0);
}

run();
