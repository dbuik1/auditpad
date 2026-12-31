// Focused smoke for the AI report proofread pass in the final audit review.
//
// The pass is advisory and never an export blocker: "Download audit JSON" stands
// whatever it finds. Every claim it makes is checkable against the string it
// was made about, so this smoke pins that check — an issue quoting text that
// is not in the string it names is dropped — along with the request's golden
// fixture; each correction as the shared suggestion component, its own named
// group with an inline diff, Accept and Dismiss; focus moving from the trigger
// to the first Accept and on to the next after each; the per-correction Accept
// route into each of the four kinds of report wording; a correction with
// several changes applying only the ones kept; a correction whose wording has
// changed since the pass refusing Accept; Dismiss and Escape setting one
// correction aside; the provenance stamp; and the refusal to fire when the
// feature is off.
//
// Run: node tests/js/smoke_ai_report_proofread.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems, diffProblems, visibleText } = require('./helpers/ai-suggestion');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const Exemplars = require(path.join(__dirname, '..', '..', 'app', 'ai-exemplars.js'));
const FettleReportProse = require(path.join(__dirname, '..', '..', 'app', 'report-prose.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.proofread;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
// The summary deliberately breaks the mechanical house style (an em dash), so
// the deterministic pass settles it on this machine and it never travels.
const SUMMARY = 'The site does not meet the standard — colour contrast is the main problem.';
const CLEAN_SUMMARY = 'The site does not meet the standard because colour contrast fails on most pages.';
const CHECK_WORDING = 'Images on the home page carry no text alternative, measured at 3.1:1.';
const FINDING_WORDING = 'Form fields do not have an associated label.';
const ACTION_WORDING = 'the alt text thing needs sorting';

function proofreadReply(issues) {
	return chatReply({ issues });
}

// What the model is allowed to answer about: only the strings that passed the
// deterministic pass. The summary is not among them.
const DEFAULT_ISSUES = [
	{ field_key: 'check:q-p1-alttext-exists', kind: 'spelling', offending_text: 'text alternative', suggested_text: 'text alternatives' },
	{ field_key: 'finding:1', kind: 'length', offending_text: 'an associated label', suggested_text: 'a label' },
	{ field_key: 'action:fu-1', kind: 'abbreviation', offending_text: 'alt text', suggested_text: 'text alternative' },
];

function auditWithWording(summary = SUMMARY) {
	const audit = sampleAudit();
	audit.checklist['s-summary-text'] = { details: summary };
	return audit;
}

// The review settles its opening focus a moment after it appears; an auditor
// presses nothing inside it before then, and neither does the smoke.
async function openReview(kit) {
	kit.click(kit.document.getElementById('export-json-btn'));
	await kit.settle(10);
	return kit.document.querySelector('.final-review-overlay');
}

const accept = item => item.querySelector('.ai-suggestion-primary');
const INTERNAL_NOTE = 'Internal-only coral lantern 79';

const slot = kit => kit.document.querySelector('.ai-proofread-slot');

async function boot(issues, options = {}) {
	return bootAiWorkbench(Object.assign({
		audit: auditWithWording(),
		features: { 'report-proofread': true },
		completions: [{ status: 200, json: proofreadReply(issues) }],
	}, options));
}

async function run() {
	console.log('Workbench AI report proofread pass');

	// ---- 1. the whole route ------------------------------------------------
	{
		const audit = auditWithWording();
		audit.findings[0].internalNote = INTERNAL_NOTE;
		const kit = await boot(DEFAULT_ISSUES, { audit });
		const overlay = await openReview(kit);
		check('the final review opens as a dialog', !!overlay && overlay.getAttribute('aria-modal') === 'true');
		const action = slot(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the proofread action sits in the final review', !!action && action.textContent === COPY.action);
		check('the export route is open before the pass runs',
			!!overlay.querySelector('[data-act="anyway"]'));

		kit.click(action);
		await kit.settle(150);

		const context = kit.sentContext();
		check('the context carries exactly the field the manifest declares',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['reportStrings']), Object.keys(context).join(', '));
		const keys = context.reportStrings.map(entry => entry.key);
		check('wording that passes the deterministic pass is sent under its own key',
			keys.includes('check:q-p1-alttext-exists')
			&& keys.includes('finding:1') && keys.some(key => /^action:fu-\d+$/.test(key)), keys.join(', '));
		check('wording the deterministic pass faulted never travels',
			!keys.includes('summary'), keys.join(', '));
		// The key's absence is one half of it. The other half is the wire: no
		// part of a faulted string reaches the request under any key, and the
		// em dash the local pass settled is nowhere in the body.
		const wire = JSON.stringify(kit.sentBody());
		check('the internal note stays out of the proofread request', !wire.includes(INTERNAL_NOTE) && !wire.includes('internalNote'));
		check('a string an em dash faulted never reaches the wire',
			!wire.includes('standard — colour') && !wire.includes('—')
			&& !wire.includes(SUMMARY), wire.slice(0, 300));
		check('the wording travels as the audit holds it',
			context.reportStrings.find(entry => entry.key === 'check:q-p1-alttext-exists').text === CHECK_WORDING);
		check('no page address reaches the request', !JSON.stringify(kit.sentBody()).includes('example.test'));
		const system = kit.sentBody().messages[0].content;
		check('the task, the reply shape and the example texts come from the writing style',
			system.includes('Proofread report wording against the house style') && system.includes('<<<AUDITPAD-DATA:EXAMPLES>>>')
			&& Exemplars.forFeature('report-proofread').some(record => record.output.issues.some(issue => system.includes(JSON.stringify(issue.suggested_text)))), system.slice(0, 300));

		const proposal = slot(kit).querySelector('.ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the suggestions render as their own advisory group', !!proposal);
		check('the group carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('exporting is still offered',
			!!kit.document.querySelector('.final-review-overlay [data-act="anyway"]'));
		const items = Array.from(proposal.querySelectorAll('.ai-proofread-item'));
		check('every suggestion is listed on its own — the local find first', items.length === 4, String(items.length));
		check('the local find names where, the em dash and the reason',
			items[0].textContent.includes(COPY.locationLabel) && items[0].textContent.includes('—')
			&& items[0].textContent.includes(COPY.kinds.dash),
			items[0].textContent);
		check('the local find says it never left the machine',
			items[0].textContent.includes(COPY.local), items[0].textContent);
		check('a model suggestion carries no such note',
			!items[1].textContent.includes(COPY.local), items[1].textContent);
		check('the summary is named by where it lives, not by its key',
			items[0].textContent.includes(COPY.locations.summary));
		check('nothing is applied until the auditor asks',
			kit.stored().checklist['s-summary-text'].details === SUMMARY);
		check('the list is the shared suggestion component, each correction a named group with Accept',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.accept, dismissLabel: SUGGESTION.dismissAll, itemised: true }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.accept, dismissLabel: SUGGESTION.dismissAll, itemised: true }).join('; '));
		check('every correction carries its own Accept and Dismiss',
			items.every(item => !!accept(item) && item.querySelector('.ai-suggestion-dismiss')?.textContent === SUGGESTION.dismiss));
		check('each Accept names the correction and where it is',
			accept(items[0]).getAttribute('aria-label') === COPY.acceptLabel(1, COPY.locations.summary), accept(items[0]).getAttribute('aria-label'));
		check('every correction is shown as an inline diff',
			items.every(item => diffProblems(item.querySelector('.ai-diff')).length === 0));
		check('the local find shows the em dash going and the en dash coming',
			visibleText(items[0].querySelector('.ai-diff del')).includes('—') && visibleText(items[0].querySelector('.ai-diff ins')).includes('–'),
			visibleText(items[0].querySelector('.ai-diff')));
		check('focus moved from the trigger the auditor pressed to the first Accept', kit.document.activeElement === accept(items[0]));
		await kit.settle(200);
		check('the arrival is announced inside the review with the count and the key to press',
			kit.announced(proposal) === `${SUGGESTION.correctionsReady(4)} ${SUGGESTION.pressAccept}`, kit.announced(proposal));

		// ---- accepting, one at a time -------------------------------------
		kit.click(accept(items[0]));
		check('applying the local find rewrites only the em dash in the summary',
			kit.stored().checklist['s-summary-text'].details === 'The site does not meet the standard – colour contrast is the main problem.',
			kit.stored().checklist['s-summary-text'].details);
		check('the summary field on the page shows the correction',
			kit.document.getElementById('s-summary-text').value.includes('standard – colour'));
		check('a correction found on this machine leaves no AI trail',
			!(kit.stored().aiProvenance || {})['s-summary-text'],
			JSON.stringify((kit.stored().aiProvenance || {})['s-summary-text']));
		check('the accepted correction says so, names where to reverse it, and offers no second Accept',
			slot(kit).querySelectorAll('.ai-proofread-item')[0].textContent.includes(COPY.accepted(COPY.locations.summary))
			&& !accept(slot(kit).querySelectorAll('.ai-proofread-item')[0]));

		const live = () => Array.from(slot(kit).querySelectorAll('.ai-proofread-item'));
		check('focus moved on to the next correction\'s Accept', kit.document.activeElement === accept(live()[1]));
		kit.click(accept(live()[1]));
		check('a check\'s report wording is corrected in place',
			kit.stored().checklist['q-p1-alttext-exists'].reportText === CHECK_WORDING.replace('text alternative', 'text alternatives'),
			kit.stored().checklist['q-p1-alttext-exists'].reportText);
		kit.click(accept(live()[2]));
		check('a finding description is corrected in place',
			kit.stored().findings[0].description === FINDING_WORDING.replace('an associated label', 'a label'),
			kit.stored().findings[0].description);
		kit.click(accept(live()[3]));
		check('a follow-up action is corrected in place',
			kit.stored().followUpItems[0].text === ACTION_WORDING.replace('alt text', 'text alternative'),
			kit.stored().followUpItems[0].text);
		// A correction is an edit to the auditor's wording, not an AI draft:
		// the trail is quiet (source 'edited', 'ai' upstream) and no drafted
		// flag renders.
		const checkStamp = kit.stored().aiProvenance['check:q-p1-alttext-exists'];
		check('a model correction is stamped quietly against the field it landed in',
			checkStamp && checkStamp.source === 'edited' && checkStamp.upstreamSource === 'ai'
			&& checkStamp.ai.feature === 'report-proofread',
			JSON.stringify(checkStamp));
		check('every model correction leaves the quiet trail',
			!!kit.stored().aiProvenance['finding:1'] && !!kit.stored().aiProvenance['action:fu-1'],
			Object.keys(kit.stored().aiProvenance).join(', '));
		check('no field is flagged as an unreviewed AI draft by a correction',
			!kit.document.querySelector('.ai-flag-slot .ai-draft-flag'));
		check('a corrected field is not counted as an unreviewed draft',
			Object.values(kit.stored().aiProvenance).every(entry => FettleReportProse.isUnreviewedAi(entry) === false),
			JSON.stringify(kit.stored().aiProvenance));

		/* The advisory the loud path raises. Three corrections have just been
		   applied, so reopening the final review recomputes it against them:
		   nothing counted, nothing said. */
		kit.click(kit.document.querySelector('.final-review-overlay [data-act="back"]'));
		await openReview(kit);
		await kit.settle(10);
		const reopened = kit.document.querySelector('.final-review-overlay');
		check('applying corrections raises no unreviewed-drafts advisory',
			!!reopened && !reopened.textContent.includes(WorkbenchCopy.ai.readinessHeading),
			reopened && reopened.textContent.slice(0, 400));

		// The trail has to survive the export and the next import, or the
		// quiet stamp is a stamp that lasts one session.
		const exported = JSON.parse(JSON.stringify(kit.stored().aiProvenance['check:q-p1-alttext-exists']));
		const reimported = FettleReportProse.normaliseProvenance(exported);
		check('the quiet trail round-trips through an export and a re-import',
			reimported.source === 'edited' && reimported.upstreamSource === 'ai'
			&& JSON.stringify(reimported.ai) === JSON.stringify(exported.ai),
			JSON.stringify(reimported));
		check('and it is still not an unreviewed draft on the way back in',
			FettleReportProse.isUnreviewedAi(reimported) === false);

		check('the key never reaches the audit', !JSON.stringify(kit.stored()).includes(kit.FIXTURE_KEY));
		await kit.close();
	}

	// ---- 1b. a wholly AI-drafted field keeps the loud behaviour ------------
	// The control for the check above: the quiet path is quiet because it is
	// an edit to the auditor's own wording, not because the advisory is absent.
	{
		const audit = auditWithWording();
		audit.checklist['q-p1-alttext-exists'].reportTextProvenance = {
			source: 'ai', contentVersion: 1, templateVersion: 1,
			ai: { model: 'test-model', service: 'ai.example.test', generatedAt: '2026-08-20T09:00:00.000Z', feature: 'criterion-prose-polish', promptVersion: 1 },
		};
		const kit = await boot(DEFAULT_ISSUES, { audit });
		await openReview(kit);
		const overlay = kit.document.querySelector('.final-review-overlay');
		check('an untouched AI draft still raises the unreviewed-drafts advisory',
			!!overlay && overlay.textContent.includes(WorkbenchCopy.ai.readinessHeading),
			overlay && overlay.textContent.slice(0, 400));
		await kit.close();
	}

	// ---- 2. an unverifiable claim is dropped -------------------------------
	{
		const kit = await boot([
			{ field_key: 'check:q-p1-alttext-exists', kind: 'dash', offending_text: 'a phrase the wording never held', suggested_text: 'something else' },
			{ field_key: 'check:q-p9-invented', kind: 'latin', offending_text: 'e.g.', suggested_text: 'for example' },
			{ field_key: 'summary', kind: 'dash', offending_text: 'standard — colour', suggested_text: 'standard – colour' },
			DEFAULT_ISSUES[0],
		]);
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		const items = Array.from(slot(kit).querySelectorAll('.ai-proofread-item'));
		check('an issue quoting text that is not in the string it names is dropped',
			items.length === 2, String(items.length));
		const modelItems = items.filter(item => !item.textContent.includes(COPY.local));
		check('a model claim about a string that never travelled is dropped too',
			modelItems.length === 1 && !modelItems[0].textContent.includes(COPY.kinds.dash),
			modelItems.map(item => item.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
		check('the one verifiable model issue survives',
			modelItems.length === 1 && visibleText(modelItems[0].querySelector('.ai-diff ins')) === 'alternatives',
			modelItems.map(item => visibleText(item.querySelector('.ai-diff'))).join(' | '));
		await kit.close();
	}

	// ---- 3. a clean report says so -----------------------------------------
	{
		const kit = await boot([], { audit: auditWithWording(CLEAN_SUMMARY) });
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		check('a clean pass says nothing needs changing',
			slot(kit).querySelector('.ai-proposal-status').textContent === COPY.none, slot(kit).textContent);
		await kit.close();
	}

	// ---- 3b. everything faulted locally means no request at all ------------
	{
		const audit = sampleAudit();
		audit.checklist['s-summary-text'] = { details: SUMMARY };
		audit.checklist['q-p1-alttext-exists'].reportText = "Images don't have alt text — the a11y basics are missing.";
		audit.findings = [];
		audit.followUpItems = [];
		const kit = await boot([], { audit });
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		check('with every string faulted locally, nothing is sent at all',
			kit.completions().length === 0, String(kit.completions().length));
		const items = Array.from(slot(kit).querySelectorAll('.ai-proofread-item'));
		check('the local findings still render as suggestions', items.length >= 3, String(items.length));
		check('each says it never left the machine',
			items.every(item => item.textContent.includes(COPY.local)));
		await kit.close();
	}

	// ---- 3c. the cap is said out loud, not silently applied ----------------
	{
		const audit = auditWithWording(CLEAN_SUMMARY);
		for (let index = 10; index < 40; index += 1) {
			audit.findings.push({ id: index, section: 'p1-automated', description: `Finding number ${index} describes one more contrast defect.`, criteria: ['1.4.3'], pages: [1] });
		}
		const kit = await boot([], { audit });
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(200);
		const sent = kit.sentContext().reportStrings.length;
		check('the request carries no more than the declared cap', sent === 20, String(sent));
		check('the surface says how much wording was not checked',
			slot(kit).textContent.includes(COPY.unchecked(14).slice(0, 30)),
			slot(kit).textContent.slice(0, 400));
		await kit.close();
	}

	// ---- 4. dismissing leaves the report alone -----------------------------
	{
		const kit = await boot(DEFAULT_ISSUES);
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		const items = () => Array.from(slot(kit).querySelectorAll('.ai-proofread-item'));
		kit.click(items()[1].querySelector('.ai-suggestion-dismiss'));
		check('Dismiss sets one correction aside', items().length === 3
			&& !items().some(item => item.textContent.includes(COPY.kinds.spelling)), String(items().length));
		check('focus moves on to the next correction\'s Accept', kit.document.activeElement === accept(items()[1]));
		kit.key(kit.document.activeElement, 'Escape');
		check('Escape inside a correction sets that one aside', items().length === 2, String(items().length));
		check('Escape leaves the review open', !!kit.document.querySelector('.final-review-overlay'));
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('Dismiss all removes the suggestions', !slot(kit).querySelector('.ai-proposal'));
		check('focus goes back to the proofread action', kit.document.activeElement === slot(kit).querySelector('.ai-action-btn'));
		check('the report wording is exactly as it was',
			kit.stored().checklist['s-summary-text'].details === SUMMARY);
		check('nothing was stamped', !Object.keys(kit.stored().aiProvenance || {}).length,
			Object.keys(kit.stored().aiProvenance || {}).join(', '));
		await kit.close();
	}

	// ---- 4b. a correction with several changes applies only those kept -----
	{
		const kit = await boot([{
			field_key: 'check:q-p1-alttext-exists',
			kind: 'length',
			offending_text: CHECK_WORDING,
			suggested_text: 'The images on the home page carry no text alternative. The contrast measured 3.1:1.',
		}]);
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		const item = Array.from(slot(kit).querySelectorAll('.ai-proofread-item')).find(entry => entry.textContent.includes(COPY.kinds.length));
		const toggles = Array.from(item.querySelectorAll('.ai-diff-toggle'));
		check('a correction with two changes offers each as a toggle', toggles.length === 2, String(toggles.length));
		kit.click(toggles[1]);
		const again = Array.from(slot(kit).querySelectorAll('.ai-proofread-item')).find(entry => entry.textContent.includes(COPY.kinds.length));
		check('the change set aside reads as left out', again.querySelectorAll('.ai-diff-toggle')[1].getAttribute('aria-pressed') === 'false');
		kit.click(accept(again));
		check('Accept applies the kept change and leaves out the other',
			kit.stored().checklist['q-p1-alttext-exists'].reportText === 'The images on the home page carry no text alternative, measured at 3.1:1.',
			kit.stored().checklist['q-p1-alttext-exists'].reportText);
		await kit.close();
	}

	// ---- 4c. a correction to wording that has changed is not applied -------
	{
		const kit = await boot([
			DEFAULT_ISSUES[0],
			{ field_key: 'check:q-p1-alttext-exists', kind: 'length', offending_text: 'alternative, measured', suggested_text: 'alternative, as measured' },
		]);
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		const byKind = kind => Array.from(slot(kit).querySelectorAll('.ai-proofread-item')).find(entry => entry.textContent.includes(COPY.kinds[kind]));
		kit.click(accept(byKind('spelling')));
		check('a correction whose words the previous one changed says the wording has changed',
			byKind('length').querySelector('.ai-suggestion-stale')?.textContent === SUGGESTION.stale);
		check('its Accept is disabled', accept(byKind('length')).disabled === true);
		check('the wording keeps the correction already accepted and nothing more',
			kit.stored().checklist['q-p1-alttext-exists'].reportText === CHECK_WORDING.replace('text alternative', 'text alternatives'),
			kit.stored().checklist['q-p1-alttext-exists'].reportText);
		await kit.close();
	}

	// ---- 4d. an answer held for a question outside the question set -------
	{
		const audit = auditWithWording(CLEAN_SUMMARY);
		audit.checklist['qx-otherorg-kiosk-check'] = { answer: 'no', reportText: 'The kiosk at the front desk was switched off during testing.' };
		const kit = await boot(DEFAULT_ISSUES, { audit });
		await openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(150);
		check('the held answer is still stored with the audit',
			!!(kit.stored().checklist || {})['qx-otherorg-kiosk-check']);
		const sent = kit.sentContext();
		const keys = sent && Array.isArray(sent.reportStrings) ? sent.reportStrings.map(entry => entry.key) : [];
		check('the pass still sends the wording of questions in the set',
			keys.includes('check:q-p1-alttext-exists'), keys.join(', '));
		check('an answer held for a question outside the set is not proofread',
			!keys.includes('check:qx-otherorg-kiosk-check') && !JSON.stringify(kit.sentBody()).includes('kiosk'), keys.join(', '));
		await kit.close();
	}

	// ---- 5. off means off ---------------------------------------------------
	{
		const kit = await boot(DEFAULT_ISSUES, { features: {} });
		const overlay = await openReview(kit);
		check('with the feature toggle off, no proofread action is offered',
			!overlay.querySelector('.ai-proofread-slot .ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		check('the export route is unaffected', !!overlay.querySelector('[data-act="anyway"]'));
		await kit.close();
	}
	{
		const kit = await boot(DEFAULT_ISSUES, { enabled: false, features: { 'report-proofread': true } });
		const overlay = await openReview(kit);
		check('with the master switch off, no proofread action is offered',
			!overlay.querySelector('.ai-proofread-slot .ai-action-btn'));
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI report proofread checks passed');
	process.exit(failures ? 1 : 0);
}

run();
