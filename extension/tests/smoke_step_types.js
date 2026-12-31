/* Smoke test for step types, quiet mode and the shortcut namespace: plan steps
   carry a behaviour type (milestone/check/review), the card payload renders per
   type (milestones get a next-step line and no answer verbs), global answer
   commands are politely inert off check steps, quiet mode is implied by
   AT-safe, and the manifest's default command keys live in the Ctrl+Shift
   namespace.
   Run: node extension/tests/smoke_step_types.js */
'use strict';

const fs = require('fs');
const path = require('path');

const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
const { orderedIn } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'ordering.js'));
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

function freshSession() {
	return {
		settings: {},
		pages: {},
		findings: [],
		samplePlan: [],
		guided: ScannerGuided.defaultGuided(),
	};
}

// ---- Step typing on the plan ----

const session = freshSession();
const plan = ScannerGuided.buildGuidedPlan(session);
check('every plan step carries a type', plan.every(step => ['milestone', 'check', 'review'].includes(step.type)));
check('lead steps are milestones', plan.slice(0, 3).every(step => step.type === 'milestone'));
check('question steps are checks', plan.filter(s => s.kind === 'check').every(step => step.type === 'check'));
check('stepType maps setup to milestone', ScannerGuided.stepType({ kind: 'setup' }) === 'milestone');
check('stepType maps check to check', ScannerGuided.stepType({ kind: 'check', questionId: 'q-p1-links-new-tab' }) === 'check');
check('stepType reserves review for review steps', ScannerGuided.stepType({ kind: 'review' }) === 'review');
check('stepType treats an unknown future kind as panel-first milestone', ScannerGuided.stepType({ kind: 'not-yet-invented' }) === 'milestone');

const authoringSession = freshSession();
ScannerGuided.setContentAuthoring(authoringSession.guided, true);
const authoringPlan = ScannerGuided.buildGuidedPlan(authoringSession);
check('declaring content adds no separate milestone', !authoringPlan.some(step => step.kind === 'authoring'));

// ---- Milestone card lines ----

const setupLine = ScannerGuided.milestoneCardLine({ kind: 'setup' }, session.guided);
check('milestone card lines are imperative, panel-first copy', typeof setupLine === 'string' && setupLine.length > 0);

// ---- Scan-sample line reflects coverage ----
// A fully scanned sample confirms instead of prompting; coverage matching is
// resolved through ScannerSamplePlan, loaded here as the panel/worker load it.
global.ScannerSamplePlan = require(path.join(__dirname, '..', 'shared', 'sample-plan.js'));
const scannedSession = freshSession();
scannedSession.samplePlan = [{ workbenchId: null, name: 'Home', url: 'https://example.test/' }];
scannedSession.pages = { 'https://example.test/': { url: 'https://example.test/', title: 'Home' } };
check('sampleFullyScanned is true once every planned page is scanned',
	ScannerGuided.sampleFullyScanned(scannedSession) === true);
check('sampleFullyScanned is false with an unscanned plan page',
	ScannerGuided.sampleFullyScanned({ samplePlan: scannedSession.samplePlan, pages: {} }) === false);
check('sampleFullyScanned is false with no sample plan', ScannerGuided.sampleFullyScanned(freshSession()) === false);
// Scanning can give the consistency analysis two pages only where the
// sample has two, or another scanned page already holds a snapshot.
const otherPage = 'https://example.test/other';
check('sampleCanCompare is false for a scanned one-page sample', ScannerGuided.sampleCanCompare(scannedSession) === false);
check('sampleCanCompare is false for an unscanned one-page sample',
	ScannerGuided.sampleCanCompare({ samplePlan: scannedSession.samplePlan, pages: {} }) === false);
check('sampleCanCompare is false with no sample plan', ScannerGuided.sampleCanCompare(freshSession()) === false);
check('sampleCanCompare is true for a two-page sample, scanned or not',
	ScannerGuided.sampleCanCompare({ samplePlan: scannedSession.samplePlan.concat([{ workbenchId: null, name: 'Other', url: otherPage }]), pages: {} }) === true);
check('sampleCanCompare counts another scanned page only when it holds a consistency snapshot',
	ScannerGuided.sampleCanCompare({ samplePlan: scannedSession.samplePlan, pages: { [otherPage]: { url: otherPage, consistency: {} } } }) === true
	&& ScannerGuided.sampleCanCompare({ samplePlan: scannedSession.samplePlan, pages: { [otherPage]: { url: otherPage } } }) === false);
check('the scan-sample line prompts while pages are unscanned',
	(line => line.length > 0 && line !== setupLine)(ScannerGuided.milestoneCardLine({ kind: 'scan-sample' }, scannedSession.guided, { samplePlan: scannedSession.samplePlan, pages: {} })));
// Satisfied lead steps are omitted from the plan
// entirely — a "this is done, press Next" step is not a step.
check('a fully scanned sample omits both the sample and scan-sample steps', (() => {
	const plan2 = ScannerGuided.buildGuidedPlan(scannedSession);
	return !plan2.some(step => step.kind === 'sample') && !plan2.some(step => step.kind === 'scan-sample');
})());
check('an unscanned plan page keeps the scan-sample step and drops the sample step', (() => {
	const plan2 = ScannerGuided.buildGuidedPlan({ samplePlan: scannedSession.samplePlan, pages: {}, guided: scannedSession.guided });
	return !plan2.some(step => step.kind === 'sample') && plan2.some(step => step.kind === 'scan-sample');
})());
check('a session with no sample plan keeps both lead steps', (() => {
	const plan2 = ScannerGuided.buildGuidedPlan(freshSession());
	return plan2.some(step => step.kind === 'sample') && plan2.some(step => step.kind === 'scan-sample');
})());
delete global.ScannerSamplePlan;

// ---- Global answer commands are politely inert off check steps ----

session.guided.planIndex = 0; // Project setup, a milestone
const inert = ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
check('answering on a milestone step is refused', inert.ok === false);
check('the refusal names the step', inert.error.includes(ScannerGuided.planStepLabel(plan[0])));
check('no answer was written by the refused command', Object.keys(session.guided.answers).length === 0);

const evidence = ScannerGuided.applyEvidenceToCurrentStep(session, 'data:image/png;base64,AAAA');
check('evidence capture on a milestone step is refused with the same pointer', evidence.ok === false && evidence.error.endsWith(inert.error));

check('the review-step refusal differs from the milestone refusal',
	(message => message.length > 0 && message !== ScannerGuided.stepInertMessage({ kind: 'setup' }))(ScannerGuided.stepInertMessage({ kind: 'review' })));

// ---- Card payload per step type ----

const milestonePayload = ScannerGuided.cardPayload(session);
check('milestone payload carries its step type', milestonePayload.stepType === 'milestone');
check('milestone payload carries the next-step line', milestonePayload.nextLine.length > 0 && milestonePayload.nextLine === ScannerGuided.milestoneCardLine(plan[0], session.guided, session));
check('milestone payload offers no answer state', milestonePayload.answer === '');

const checkIdx = plan.findIndex(step => step.kind === 'check');
session.guided.planIndex = checkIdx;
const checkPayload = ScannerGuided.cardPayload(session);
check('check payload carries its step type', checkPayload.stepType === 'check');
check('check payload has no milestone line', checkPayload.nextLine === '');

// The card reads the sample size so the
// "Tag this page as affected" action can gate on a multi-page sample.
check('cardPayload carries samplePageCount 0 without a sample plan',
	ScannerGuided.cardPayload(freshSession()).samplePageCount === 0);
check('cardPayload carries the sample plan length', (() => {
	const s = freshSession();
	s.samplePlan = [
		{ workbenchId: null, name: 'Home', url: 'https://example.test/' },
		{ workbenchId: null, name: 'About', url: 'https://example.test/about' },
	];
	return ScannerGuided.cardPayload(s).samplePageCount === 2;
})());

// ---- The two fields only the worker can settle, and the stage count ----
// pageTagged (is THIS page already tagged as affected) and collapsed (has the
// auditor collapsed the card to its pill) need the tab and the worker's own
// stored state, so the pure payload carries a complete shape with both false
// and the worker overwrites them.
check('cardPayload defaults pageTagged to false', checkPayload.pageTagged === false);
check('cardPayload defaults collapsed to false', checkPayload.collapsed === false);

// The minimal card's one momentum line is stage-scoped: the current stage's
// own check steps, counted the way the walkthrough-wide progress is.
check('cardPayload carries a stage-scoped progress pair',
	!!checkPayload.stageProgress
	&& Number.isInteger(checkPayload.stageProgress.answered)
	&& Number.isInteger(checkPayload.stageProgress.total));
check('the stage count is narrower than the walkthrough-wide count',
	checkPayload.stageProgress.total > 0 && checkPayload.stageProgress.total < checkPayload.progress.total,
	`${checkPayload.stageProgress.total} of ${checkPayload.progress.total}`);
check('the stage count only counts that stage\'s check steps', (() => {
	const stageId = ScannerGuided.buildGuidedPlan(session)[checkIdx].stageId;
	const wanted = ScannerGuided.buildGuidedPlan(session)
		.filter(step => step.kind === 'check' && step.stageId === stageId).length;
	return checkPayload.stageProgress.total === wanted;
})());
check('an answered check moves the stage count', (() => {
	const s = freshSession();
	const plan = ScannerGuided.buildGuidedPlan(s);
	const idx = plan.findIndex(step => step.kind === 'check');
	s.guided.planIndex = idx;
	const before = ScannerGuided.cardPayload(s).stageProgress.answered;
	s.guided.answers[plan[idx].questionId] = { answer: 'yes' };
	return ScannerGuided.cardPayload(s).stageProgress.answered === before + 1;
})());
check('a milestone payload carries a zero stage pair rather than a missing field', (() => {
	const s = freshSession();
	s.guided.planIndex = 0;
	const p = ScannerGuided.cardPayload(s);
	return !!p.stageProgress && p.stageProgress.total === 0 && p.stageProgress.answered === 0;
})());

// ---- Quiet mode ----

const g = ScannerGuided.normaliseGuided({});
check('quiet defaults off', g.quiet === false && ScannerGuided.quietMode(g) === false);
g.quiet = true;
check('the auditor’s own quiet flag turns quiet mode on', ScannerGuided.quietMode(g) === true);
const atSafeGuided = ScannerGuided.normaliseGuided({ atSafe: true });
check('AT-safe mode implies quiet mode', atSafeGuided.quiet === false && ScannerGuided.quietMode(atSafeGuided) === true);
check('cardPayload carries the effective quiet state', ScannerGuided.cardPayload({ guided: { atSafe: true } }).quiet === true);

// ---- Element walker cursor and card strip ----

const walkerSession = freshSession();
check('the guided default has no element cursor', walkerSession.guided.elementCursor === null);
check('a malformed stored cursor normalises to null',
	ScannerGuided.normaliseGuided({ elementCursor: { questionId: 'q-p1-links-meaningful', index: 'first' } }).elementCursor === null);

const linkTypes = ScannerGuided.walkerTypesForQuestion('q-p1-links-meaningful');
check('link-led checks walk the Scanner-internal links kind', linkTypes.some(t => t.id === 'links'));
const imageTypes = ScannerGuided.walkerTypesForQuestion('q-p1-alttext-exists');
check('bank element ties drive the walker types', imageTypes.some(t => t.id === 'images') && imageTypes.some(t => t.id === 'icons'));
check('an untied check has nothing to walk', ScannerGuided.walkerTypesForQuestion('q-p1-page-title').length === 0);
const colourTypes = ScannerGuided.walkerTypesForQuestion('q-p1-color-only').map(t => t.id);
check('the colour-alone check walks forms and charts/infographics',
	colourTypes.includes('forms') && colourTypes.includes('complex-images'));

check('setElementCursor refuses a type the check is not tied to',
	ScannerGuided.setElementCursor(walkerSession.guided, 'q-p1-links-meaningful', 'forms', 0).ok === false);
check('setElementCursor refuses a negative index',
	ScannerGuided.setElementCursor(walkerSession.guided, 'q-p1-links-meaningful', 'links', -1).ok === false);
check('setElementCursor stores a valid cursor',
	ScannerGuided.setElementCursor(walkerSession.guided, 'q-p1-links-meaningful', 'links', 2).ok === true
	&& walkerSession.guided.elementCursor.index === 2);
check('elementCursor returns the stored cursor for its own question',
	ScannerGuided.elementCursor(walkerSession.guided, 'q-p1-links-meaningful').typeId === 'links');
check('elementCursor is null for a different question',
	ScannerGuided.elementCursor(walkerSession.guided, 'q-p1-alttext-exists') === null);

const walkerPlan = ScannerGuided.buildGuidedPlan(walkerSession);
walkerSession.guided.planIndex = walkerPlan.findIndex(s => s.kind === 'check' && s.questionId === 'q-p1-links-meaningful');
const walkerCardPayload = ScannerGuided.cardPayload(walkerSession);
check('the check payload names its question id', walkerCardPayload.questionId === 'q-p1-links-meaningful');
check('the check payload carries the instance strip with the stored cursor',
	!!walkerCardPayload.walker && walkerCardPayload.walker.activeTypeId === 'links' && walkerCardPayload.walker.index === 2);
walkerSession.guided.planIndex = walkerPlan.findIndex(s => s.kind === 'check' && s.questionId === 'q-p1-page-title');
check('an untied check payload has no instance strip', ScannerGuided.cardPayload(walkerSession).walker === null);
walkerSession.guided.planIndex = 0;
check('milestone payloads have no instance strip and no question id', (() => {
	const p = ScannerGuided.cardPayload(walkerSession);
	return p.walker === null && p.questionId === '';
})());

/* The cursor's lifetime: it belongs to the step it was set on and to the page
   as it was then. Moving the walkthrough drops it, so coming back to a check
   starts at the first detected instance again instead of halfway through a
   list the auditor cannot see; a page load drops it for the same
   reason. */
const cursorSession = freshSession();
const cursorPlan = ScannerGuided.buildGuidedPlan(cursorSession);
const linkStepIndex = cursorPlan.findIndex(s => s.kind === 'check' && s.questionId === 'q-p1-links-meaningful');
ScannerGuided.setPlanIndex(cursorSession.guided, linkStepIndex);
ScannerGuided.setElementCursor(cursorSession.guided, 'q-p1-links-meaningful', 'links', 3);
check('setPlanIndex leaves the cursor alone while the step does not change',
	ScannerGuided.setPlanIndex(cursorSession.guided, linkStepIndex) === linkStepIndex
	&& ScannerGuided.elementCursor(cursorSession.guided, 'q-p1-links-meaningful').index === 3);
ScannerGuided.setPlanIndex(cursorSession.guided, linkStepIndex + 1);
check('moving to another step drops the walker cursor',
	cursorSession.guided.elementCursor === null);
ScannerGuided.setPlanIndex(cursorSession.guided, linkStepIndex);
check('coming back to the check starts the walker at the first instance again',
	ScannerGuided.elementCursor(cursorSession.guided, 'q-p1-links-meaningful') === null
	&& ScannerGuided.walkerPayload(cursorSession.guided, 'q-p1-links-meaningful').index === -1);
ScannerGuided.setElementCursor(cursorSession.guided, 'q-p1-links-meaningful', 'links', 1);
check('clearElementCursor reports the page load that cleared it',
	ScannerGuided.clearElementCursor(cursorSession.guided) === true
	&& cursorSession.guided.elementCursor === null);
check('clearElementCursor reports nothing to clear when the walker has not moved',
	ScannerGuided.clearElementCursor(cursorSession.guided) === false);

// ---- Manual-check prompts on the card ----

const mcSession = freshSession();
const mcPlan = ScannerGuided.buildGuidedPlan(mcSession);
mcSession.guided.planIndex = mcPlan.findIndex(s => s.kind === 'check' && s.questionId === 'q-p1-links-meaningful');
mcSession.findings = [{
	id: 'mc-1', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
	description: 'Link text may not describe the link destination.',
}];
check('an unresolved mapped review item counts for its question',
	ScannerGuided.unresolvedManualCheckCount(mcSession, 'q-p1-links-meaningful') === 1);
check('the check payload prompts for the mapped manual checks',
	ScannerGuided.cardPayload(mcSession).manualChecks === 1);
mcSession.findings[0].resolution = { outcome: 'finding' };
check('a resolved review item no longer counts',
	ScannerGuided.cardPayload(mcSession).manualChecks === 0);
mcSession.findings[0].resolution = { outcome: 'manual' };
check('check manually is an outcome: the card moves on to the next suggested check',
	ScannerGuided.cardPayload(mcSession).manualChecks === 0
	&& ScannerGuided.cardPayload(mcSession).manualCheckItems.decided.length === 1);
delete mcSession.findings[0].resolution;
mcSession.findings[0].pageUrl = 'https://example.test/one';
mcSession.findings.push({
	id: 'mc-2', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
	description: 'Link text on the second page.', pageUrl: 'https://example.test/two',
});
// The payload also carries the per-item data behind the
// count, so the card can name each suggested manual check.
check('the check payload carries per-item manual-check data matching the count', (() => {
	const p = ScannerGuided.cardPayload(mcSession, { pageUrl: 'https://example.test/one' });
	return !!p.manualCheckItems && p.manualCheckItems.items.length === p.manualChecks
		&& p.manualChecks === 1
		&& p.manualCheckItems.items[0].id === 'mc-1'
		&& p.manualCheckItems.items[0].description === 'Link text may not describe the link destination.'
		&& p.manualCheckItems.items[0].advisory === false
		&& p.manualCheckItems.otherPages === 1;
})());
check('the card on the second page lists only that page\'s suggested checks', (() => {
	const p = ScannerGuided.cardPayload(mcSession, { pageUrl: 'https://example.test/two' });
	return p.manualCheckItems.items.map(item => item.id).join() === 'mc-2' && p.manualCheckItems.otherPages === 1;
})());
mcSession.findings.pop();
mcSession.guided.planIndex = 0;
check('milestone payloads carry no manual-check prompt',
	ScannerGuided.cardPayload(mcSession).manualChecks === 0);
check('milestone payloads null the manual-check items',
	ScannerGuided.cardPayload(mcSession).manualCheckItems === null);

// ---- Cursor-aware guidance ----
// Every authored (check × type) key must resolve to a real question and a
// type that check actually walks, so the table can never drift from the bank.

const ScannerWalkerGuidance = require(path.join(__dirname, '..', 'shared', 'walker-guidance.js'));
let guidanceDrift = 0;
Object.keys(ScannerWalkerGuidance.WALKER_GUIDANCE).forEach(questionId => {
	if (!ScannerGuided.questionById(questionId)) { console.error(`  drift: unknown question ${questionId}`); guidanceDrift++; return; }
	const tied = ScannerGuided.walkerTypesForQuestion(questionId).map(t => t.id);
	Object.keys(ScannerWalkerGuidance.WALKER_GUIDANCE[questionId]).forEach(typeId => {
		if (!tied.includes(typeId)) { console.error(`  drift: ${questionId} is not tied to ${typeId}`); guidanceDrift++; }
	});
});
check('every authored guidance key matches a real question and a tied walker type', guidanceDrift === 0);
check('every authored guidance line is one short sentence', Object.values(ScannerWalkerGuidance.WALKER_GUIDANCE)
	.flatMap(byType => Object.values(byType))
	.every(line => line.length <= 120 && /[.?]$/.test(line)));
{
	// The lines state the whole requirement: the decorative-image case,
	// all three 1.4.13 conditions, the five-second qualifier and a ratio.
	const line = (qid, type) => (ScannerWalkerGuidance.WALKER_GUIDANCE[qid] || {})[type] || '';
	check('the image line asks about decorative images too', /decorative.*empty alt/.test(line('q-p1-alttext-exists', 'images')));
	check('the tooltip line asks for focus, Escape, hover and persistence',
		/on focus/.test(line('q-p2-tooltips', 'tooltips')) && /Escape/.test(line('q-p2-tooltips', 'tooltips'))
		&& /hoverable/.test(line('q-p2-tooltips', 'tooltips')) && /until dismissed/.test(line('q-p2-tooltips', 'tooltips')));
	check('the carousel line carries the five-second qualifier', /more than five seconds/.test(line('q-p2-moving-content', 'carousels')));
	check('the error contrast line names the ratios', /4\.5:1/.test(line('q-p2-error-contrast', 'forms')) && /3:1/.test(line('q-p2-error-contrast', 'forms')));
}
check('an authored pair wins over the tip',
	ScannerWalkerGuidance.guidanceFor('q-p1-links-meaningful', 'links', 'Tip text here. More tip.').line
	=== ScannerWalkerGuidance.WALKER_GUIDANCE['q-p1-links-meaningful'].links);
const fallback = ScannerWalkerGuidance.guidanceFor('q-p1-links-new-tab', '', 'First sentence. Second sentence.');
check('an unauthored check falls back to the tip’s first sentence, fuller tip behind More',
	fallback.line === 'First sentence.' && fallback.more === 'First sentence. Second sentence.');
check('no tip and no authored line yields an empty guidance line',
	ScannerWalkerGuidance.guidanceFor('q-p1-links-new-tab', '', '').line === '');

// ---- Card detail strip payload ----

const detailSession = freshSession();
const detailPlan = ScannerGuided.buildGuidedPlan(detailSession);
detailSession.guided.planIndex = detailPlan.findIndex(s => s.kind === 'check' && s.questionId === 'q-p1-links-new-tab');
check('an unanswered check payload is not failing and carries no wording', (() => {
	const p = ScannerGuided.cardPayload(detailSession);
	return p.failing === false && p.wording === '' && p.stageId === 'page-scan';
})());
ScannerGuided.applyAnswer(detailSession.guided, 'q-p1-links-new-tab', { answer: 'yes', reportText: 'The contact link opened a new tab on the news page.' });
check('a failing answer opens the detail strip payload with its report wording', (() => {
	const p = ScannerGuided.cardPayload(detailSession);
	return p.failing === true && p.wording === 'The contact link opened a new tab on the news page.' && !('note' in p);
})());
ScannerGuided.applyAnswer(detailSession.guided, 'q-p1-links-new-tab', { answer: 'no', reportText: '' });
check('a passing answer closes the detail strip payload', ScannerGuided.cardPayload(detailSession).failing === false);

// The quick N/A rides the payload only while the check is unanswered, the
// sample is fully scanned and its element type was detected nowhere.
detailSession.samplePlan = [{ id: 'home', url: 'https://example.test/', name: 'Home' }];
detailSession.pages = { 'https://example.test/': { url: 'https://example.test/', elementTypes: [] } };
const fullyScannedDetailPlan = ScannerGuided.buildGuidedPlan(detailSession);
detailSession.guided.planIndex = fullyScannedDetailPlan.findIndex(s => s.kind === 'check' && s.questionId === 'q-p5-captions');
check('a fully scanned absent element-tied check offers the bounded N/A reason',
	(suggestion => typeof suggestion === 'string' && suggestion.length > 0)(ScannerGuided.cardPayload(detailSession).naSuggestion));
ScannerGuided.applyAnswer(detailSession.guided, 'q-p5-captions', { answer: 'na' });
check('an answered check offers no quick N/A', ScannerGuided.cardPayload(detailSession).naSuggestion === '');

// ---- Review-lite evidence predicate ----

check('keyboard review evidence needs a live recorder query', ScannerGuided.stageReviewEvidence('keyboard', freshSession()) === null);
check('forms review has no evidence with no detected form pages', (() => {
	const r = ScannerGuided.stageReviewEvidence('forms', freshSession());
	return r.known === true && r.hasEvidence === false;
})());
check('forms review has evidence once a form page was detected', (() => {
	const s = freshSession();
	s.pages = { 'https://example.test/apply': { url: 'https://example.test/apply', elementTypes: ['forms'] } };
	return ScannerGuided.stageReviewEvidence('forms', s).hasEvidence === true;
})());
check('reflow review has no evidence with no reflow-view state recorded, and at evidence stays panel-held',
	ScannerGuided.stageReviewEvidence('reflow', freshSession()).hasEvidence === false
	&& ScannerGuided.stageReviewEvidence('at', freshSession()).hasEvidence === false);
check('reflow review has evidence once a page carries the 320 px reflow view state', (() => {
	const s = freshSession();
	s.pages = {
		'https://example.test/': {
			url: 'https://example.test/',
			states: [{ label: '320 px reflow view', signature: 'reflow', scannedAt: '2026-07-22T10:00:00Z' }],
		},
	};
	const r = ScannerGuided.stageReviewEvidence('reflow', s);
	return r.known === true && r.hasEvidence === true;
})());
check('an auditor-labelled state scan is not reflow evidence', (() => {
	const s = freshSession();
	s.pages = {
		'https://example.test/': {
			url: 'https://example.test/',
			states: [{ label: 'Cookie settings dialog open', signature: 'dialog|cookie settings|div', scannedAt: '2026-07-22T10:00:00Z' }],
		},
	};
	return ScannerGuided.stageReviewEvidence('reflow', s).hasEvidence === false;
})());
check('an unknown stage keeps pointing at the panel', (() => {
	const r = ScannerGuided.stageReviewEvidence('not-a-stage', freshSession());
	return r.known === false && r.hasEvidence === true;
})());
check('content review is unknown-with-evidence when the consistency module is absent', (() => {
	const r = ScannerGuided.stageReviewEvidence('content', freshSession());
	return r.known === false && r.hasEvidence === true;
})());
global.ScannerConsistency = require(path.join(__dirname, '..', 'shared', 'consistency.js'));
check('content review has no evidence below two comparable pages',
	ScannerGuided.stageReviewEvidence('content', freshSession()).hasEvidence === false);
check('content review has evidence when the analysis flags a navigation difference', (() => {
	const snapshot = (title, nav) => ({ title, navs: [nav], helpLinks: [], links: [] });
	const s = freshSession();
	s.pages = {
		a: { url: 'https://example.com/a', title: 'Home', consistency: snapshot('Home', ['Home', 'Services']) },
		b: { url: 'https://example.com/b', title: 'Services', consistency: snapshot('Services', ['Home', 'Contact']) },
	};
	return ScannerGuided.stageReviewEvidence('content', s).hasEvidence === true;
})());
// The page-title flags show on the page-title check, so the review counts
// only the flags it shows.
check('content review has nothing to triage when the analysis flags only page titles', (() => {
	const snapshot = title => ({ title, navs: [], helpLinks: [], links: [] });
	const s = freshSession();
	s.pages = {
		a: { url: 'https://example.com/a', title: 'Home', consistency: snapshot('Organisation') },
		b: { url: 'https://example.com/b', title: 'Services', consistency: snapshot('Organisation') },
		c: { url: 'https://example.com/c', title: 'News', consistency: snapshot('') },
	};
	const analysis = ScannerConsistency.analyseConsistency(s.pages);
	return analysis.flags.length === 2 && analysis.flags.every(flag => flag.wcag === '2.4.2')
		&& ScannerGuided.stageReviewEvidence('content', s).hasEvidence === false;
})());
check('the title flags and the review flags split the analysis, each under its index in the whole', (() => {
	const s = freshSession();
	s.pages = {
		a: { url: 'https://example.com/a', title: 'Home', consistency: { title: 'Organisation', navs: [['Home', 'Services']], helpLinks: [], links: [] } },
		b: { url: 'https://example.com/b', title: 'Services', consistency: { title: 'Organisation', navs: [['Home', 'Contact']], helpLinks: [], links: [] } },
	};
	const analysis = ScannerConsistency.analyseConsistency(s.pages);
	const titles = ScannerGuided.consistencyTitleFlags(analysis);
	const review = ScannerGuided.consistencyReviewFlags(analysis);
	return ScannerGuided.CONSISTENCY_TITLE_QUESTION_ID === 'q-p1-page-title'
		&& !!ScannerGuided.questionById(ScannerGuided.CONSISTENCY_TITLE_QUESTION_ID)
		&& JSON.stringify(titles.map(entry => [entry.index, entry.flag.type])) === JSON.stringify([[0, 'duplicate-title']])
		&& JSON.stringify(review.map(entry => [entry.index, entry.flag.type])) === JSON.stringify([[1, 'nav-differs']])
		&& ScannerGuided.consistencyTitleFlags(null).length === 0 && ScannerGuided.consistencyReviewFlags({}).length === 0;
})());
check('content review has nothing to triage when the analysis is clean', (() => {
	const s = freshSession();
	s.pages = {
		a: { url: 'https://example.com/a', title: 'Home', consistency: { title: 'Home', navs: [], helpLinks: [], links: [] } },
		b: { url: 'https://example.com/b', title: 'Services', consistency: { title: 'Services', navs: [], helpLinks: [], links: [] } },
	};
	return ScannerGuided.stageReviewEvidence('content', s).hasEvidence === false;
})());
delete global.ScannerConsistency;

// ---- Note hints ----

check('a note hint composes the page and the element type under the cursor', (() => {
	const hint = ScannerWalkerGuidance.noteHint({ pageTitle: 'Search results', typeId: 'images', typePhrase: ScannerGuided.elementPhrase('images') });
	return orderedIn(hint, 'Search results', ScannerGuided.elementPhrase('images'), ScannerWalkerGuidance.NOTE_HINTS.images)
		&& hint.endsWith(ScannerWalkerGuidance.NOTE_HINTS.images);
})());
check('a mass-noun element type takes a singular verb in the hint frame', (() => {
	const hint = ScannerWalkerGuidance.noteHint({
		pageTitle: 'Library',
		typeId: 'video',
		typePhrase: ScannerGuided.elementPhrase('video'),
		typeIsMass: ScannerGuided.elementPhrasesAreMass(['video']),
	});
	return hint.indexOf('where video was detected') !== -1;
})());
check('the authored phrase reaches the hint frame in place of the raw slashed bank label', (() => {
	const hint = ScannerWalkerGuidance.noteHint({ pageTitle: 'Home', typeId: 'icons', typePhrase: ScannerGuided.elementPhrase('icons') });
	return hint.includes(ScannerGuided.elementPhrase('icons')) && hint.indexOf('/') === -1;
})());
check('an unknown element type falls back to the generic advice without a false "detected" claim', (() => {
	const hint = ScannerWalkerGuidance.noteHint({ pageTitle: 'Search results', typeId: '', typePhrase: '' });
	return hint.includes('Search results') && !hint.includes('detected')
		&& !Object.values(ScannerWalkerGuidance.NOTE_HINTS).some(advice => hint.includes(advice));
})());
check('no page title still yields a usable hint',
	ScannerWalkerGuidance.noteHint({ typeId: 'links', typePhrase: 'links' }).includes(ScannerWalkerGuidance.NOTE_HINTS.links));
check('every note-hint element type is a real walker type somewhere in the bank', (() => {
	const allTied = new Set();
	Object.keys(ScannerWalkerGuidance.WALKER_GUIDANCE).forEach(qid => {
		ScannerGuided.walkerTypesForQuestion(qid).forEach(t => allTied.add(t.id));
	});
	return Object.keys(ScannerWalkerGuidance.NOTE_HINTS).every(typeId => allTied.has(typeId));
})());

// ---- Sweep-active check steps are panel-first (page-sweep × card/commands) ----
// While a page sweep runs on a stage, its check steps must not answer from the
// card or the global commands — the sweep's ticks are Scanner-internal and the
// real answers are written only when the auditor confirms the sweep review.

{
	const sweepSession = freshSession();
	// A mapped review item so manualChecks is genuinely non-zero without a sweep.
	sweepSession.findings = [{
		id: 'sw-mc', status: 'needsReview', workbenchQuestions: ['q-p1-color-only'],
		description: 'Colour may be the only means of conveying information.',
	}];
	const sweepPlan = ScannerGuided.buildGuidedPlan(sweepSession);
	// q-p1-color-only is on the sweepable page-scan stage and carries a walker
	// and a bank naSuggestion; q-p2-keyboard-access is on the keyboard stage.
	const colourStep = sweepPlan.find(s => s.kind === 'check' && s.questionId === 'q-p1-color-only');

	check('stepSweepActive is false with no sweep running', ScannerGuided.stepSweepActive(colourStep, sweepSession.guided) === false);
	check('stepSweepActive is false for a non-check step', ScannerGuided.stepSweepActive({ kind: 'setup' }, sweepSession.guided) === false);

	// A sweep on a DIFFERENT stage does not make this check inert.
	ScannerGuided.startSweep(sweepSession.guided, 'keyboard', [{ url: 'https://example.test/' }]);
	check('a sweep on another stage leaves this check active', ScannerGuided.stepSweepActive(colourStep, sweepSession.guided) === false);
	ScannerGuided.cancelSweep(sweepSession.guided, 'keyboard');

	// A sweep on the check's OWN stage makes it sweep-active.
	ScannerGuided.startSweep(sweepSession.guided, 'page-scan', [{ url: 'https://example.test/' }]);
	check('a sweep on the check’s own stage makes it sweep-active', ScannerGuided.stepSweepActive(colourStep, sweepSession.guided) === true);

	sweepSession.guided.planIndex = sweepPlan.indexOf(colourStep);
	const swept = ScannerGuided.cardPayload(sweepSession);
	check('a sweep-active check payload flags sweepActive', swept.sweepActive === true);
	check('a sweep-active check keeps an honest check step type', swept.stepType === 'check');
	check('a sweep-active check nulls the walker strip', swept.walker === null);
	check('a sweep-active check zeroes the manual-check prompt', swept.manualChecks === 0);
	check('a sweep-active check nulls the manual-check items', swept.manualCheckItems === null);
	check('a sweep-active check is not failing', swept.failing === false);
	check('a sweep-active check offers no quick N/A', swept.naSuggestion === '' && swept.naPhrase === '');
	check('a sweep-active check drops any follow-up target', swept.followUpText === '');
	check('a sweep-active check points at the panel with the sweep notice',
		swept.nextLine.length > 0 && swept.nextLine.includes(colourStep.stageLabel));

	// Cancelling the sweep returns the check's normal affordances.
	ScannerGuided.cancelSweep(sweepSession.guided, 'page-scan');
	const restored = ScannerGuided.cardPayload(sweepSession);
	check('cancelling the sweep clears sweepActive', restored.sweepActive === false);
	check('cancelling the sweep returns the walker strip', !!restored.walker);
	check('cancelling the sweep returns the manual-check prompt', restored.manualChecks === 1);
	check('cancelling the sweep returns the manual-check items',
		!!restored.manualCheckItems && restored.manualCheckItems.items.length === 1
		&& restored.manualCheckItems.items[0].id === 'sw-mc');
	check('cancelling the sweep keeps quick N/A unavailable while detector absence is uncertain', restored.naSuggestion === '');
	check('cancelling the sweep clears the sweep notice', restored.nextLine === '');
}

// ---- Card undo affordance ----
// cardPayload.undo is null until an undoable action exists, then carries the
// label naming what an undo reverts – answers and captures read differently.
// Only non-sweep check steps offer it. (payload.style and payload.shortcutHints
// are worker decorations stamped in cardPayloadFor, not guided.js fields, so
// they are exercised in smoke_card_keys.js at the rendering level instead.)

{
	const undoSession = freshSession();
	const undoPlan = ScannerGuided.buildGuidedPlan(undoSession);
	undoSession.guided.planIndex = undoPlan.findIndex(s => s.kind === 'check');
	check('a check with no last action offers no card undo', ScannerGuided.cardPayload(undoSession).undo === null);
	ScannerGuided.answerCurrentStep(undoSession, 'pass', { advance: false });
	const afterAnswer = ScannerGuided.cardPayload(undoSession);
	check('an answer offers "Undo last answer" on the card',
		!!afterAnswer.undo && typeof afterAnswer.undo.label === 'string' && afterAnswer.undo.label.length > 0);
	ScannerGuided.applyEvidenceToCurrentStep(undoSession, 'data:image/png;base64,AAAA');
	const afterCapture = ScannerGuided.cardPayload(undoSession);
	check('an evidence capture offers "Undo evidence capture" on the card',
		!!afterCapture.undo && afterCapture.undo.label.length > 0 && afterCapture.undo.label !== afterAnswer.undo.label);
	undoSession.guided.planIndex = 0;
	check('milestone payloads offer no card undo', ScannerGuided.cardPayload(undoSession).undo === null);
	undoSession.guided.planIndex = undoPlan.findIndex(s => s.kind === 'check');
	ScannerGuided.startSweep(undoSession.guided, 'page-scan', [{ url: 'https://example.test/' }]);
	check('a sweep-active check offers no card undo', ScannerGuided.cardPayload(undoSession).undo === null);
	ScannerGuided.cancelSweep(undoSession.guided, 'page-scan');
	check('cancelling the sweep returns the card undo', !!ScannerGuided.cardPayload(undoSession).undo);
	ScannerGuided.undoLastAction(undoSession);
	check('undoing clears the card undo affordance', ScannerGuided.cardPayload(undoSession).undo === null);
}

// ---- Shortcut namespace ----

const commands = manifest.commands || {};
const defaults = Object.entries(commands)
	.filter(([, def]) => def.suggested_key && def.suggested_key.default)
	.map(([name, def]) => [name, def.suggested_key.default]);
check('exactly four commands carry default keys (Chrome’s cap)', defaults.length === 4);
check('every default key is Ctrl+Shift+letter', defaults.every(([, key]) => /^Ctrl\+Shift\+[A-Z]$/.test(key)));
// Chrome's own Ctrl+Shift assignments stay free for browser shortcuts.
const reserved = ['B', 'D', 'N', 'O', 'T', 'W'];
check('no default key collides with Chrome’s Ctrl+Shift letters',
	defaults.every(([, key]) => !reserved.includes(key.slice(-1))));
check('no Alt+Shift default remains', JSON.stringify(commands).indexOf('Alt+Shift') === -1);
check('the repeat-instruction command exists, rebindable with no default key',
	!!commands['guided-repeat-instruction'] && !commands['guided-repeat-instruction'].suggested_key);

console.log(failures ? `\n${failures} step-type smoke check(s) FAILED` : '\nAll step-type smoke checks passed');
process.exit(failures ? 1 : 0);
