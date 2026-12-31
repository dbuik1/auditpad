/* Smoke test for the frictionless-walkthrough logic in shared/guided.js: the shared answer path used by the panel and the
   worker's global keyboard commands — verb mapping, answer-and-advance,
   next-unanswered search, one-action undo, evidence capture and progress.
   Run: node extension/tests/smoke_guided_walkthrough.js */
'use strict';

const path = require('path');

const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));
const ScannerFinding = require(path.join(__dirname, '..', 'shared', 'finding.js'));

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

function freshSession() {
	return {
		settings: { includeTagStrip: true },
		pages: {},
		findings: [],
		samplePlan: [],
		guided: ScannerGuided.defaultGuided(),
	};
}

// Move the walkthrough onto the plan step for a given question id.
function goToQuestion(session, questionId) {
	const plan = ScannerGuided.buildGuidedPlan(session);
	const idx = plan.findIndex(step => step.kind === 'check' && step.questionId === questionId);
	if (idx === -1) throw new Error(`Question ${questionId} is not in the current plan.`);
	session.guided.planIndex = idx;
	return { plan, idx };
}

// ---- normaliseGuided: lastAction ----

const normalised = ScannerGuided.normaliseGuided({ lastAction: 'garbage' });
check('normaliseGuided drops a malformed lastAction', normalised.lastAction === null);
const kept = ScannerGuided.normaliseGuided({ lastAction: { kind: 'answer', questionId: 'q-p1-links-new-tab' } });
check('normaliseGuided keeps a well-formed lastAction', kept.lastAction && kept.lastAction.questionId === 'q-p1-links-new-tab');

// ---- planStepLabel / clampPlanIndex ----

check('planStepLabel names lead steps', typeof ScannerGuided.planStepLabel({ kind: 'setup' }) === 'string' && !!ScannerGuided.planStepLabel({ kind: 'setup' }).trim() && ScannerGuided.planStepLabel({ kind: 'setup' }) !== ScannerGuided.planStepLabel({ kind: 'sample' }));
check('planStepLabel uses the question text for check steps',
	ScannerGuided.planStepLabel({ kind: 'check', questionId: 'q-p1-links-meaningful' }) === ScannerGuided.questionById('q-p1-links-meaningful').config.text);
check('clampPlanIndex clamps into range',
	ScannerGuided.clampPlanIndex(999, [{}, {}, {}]) === 2 && ScannerGuided.clampPlanIndex(-4, [{}, {}]) === 0 && ScannerGuided.clampPlanIndex('x', [{}, {}]) === 0);

// ---- Verb mapping (answerCurrentStep) ----

{
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-meaningful'); // failOn 'no'
	const r = ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
	check('pass on a failOn:"no" question answers yes', r.ok && r.answer === 'yes' && !r.failing);
	check('answerCurrentStep reports the question text', r.questionText === ScannerGuided.questionById('q-p1-links-meaningful').config.text);
}
{
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-new-tab'); // failOn 'yes'
	const r = ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
	check('pass on a failOn:"yes" question answers no', r.ok && r.answer === 'no');
	const r2 = ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
	check('fail answers the failing value', r2.ok && r2.answer === 'yes' && r2.failing);
}
{
	const session = freshSession();
	session.guided.planIndex = 0; // the setup lead step
	const r = ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
	check('answering a lead step is refused politely, pointing at the panel', !r.ok && r.error.includes(ScannerGuided.planStepLabel({ kind: 'setup' })));
}

// ---- Answer-and-advance ----

{
	const session = freshSession();
	const { plan, idx } = goToQuestion(session, 'q-p1-links-new-tab');
	const r = ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
	check('a passing answer advances to the next unanswered check', r.ok && r.advanced && session.guided.planIndex !== idx);
	check('the advance target is a check step', plan[session.guided.planIndex].kind === 'check');
	check('the advance result names the next step', r.nextLabel.length > 0 && r.stepNumber === session.guided.planIndex + 1);
	check('lastAction records the answered question with no previous entry',
		session.guided.lastAction && session.guided.lastAction.questionId === 'q-p1-links-new-tab' && session.guided.lastAction.previous === null);
}
{
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-new-tab');
	const r = ScannerGuided.answerCurrentStep(session, 'fail', { advance: true });
	const after = ScannerGuided.buildGuidedPlan(session)[session.guided.planIndex];
	check('a failing answer never advances (evidence first)', r.ok && !r.advanced && after.questionId === 'q-p1-links-new-tab');
	// Staying on the check keeps the walker where the auditor left it.
	ScannerGuided.setElementCursor(session.guided, 'q-p1-links-new-tab', 'links', 2);
	ScannerGuided.answerCurrentStep(session, 'fail', { advance: true });
	check('an answer that stays on its check keeps the walker cursor',
		!!ScannerGuided.elementCursor(session.guided, 'q-p1-links-new-tab'));
}
{
	// Advancing carries the walkthrough to another check, and the walker
	// cursor belongs to the check it was set on.
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-meaningful');
	ScannerGuided.setElementCursor(session.guided, 'q-p1-links-meaningful', 'links', 4);
	const r = ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
	check('answer-and-advance drops the walker cursor with the step it belonged to',
		r.ok && r.advanced && session.guided.elementCursor === null);
}
{
	// Advancing must skip already-answered checks, not just move one step.
	const session = freshSession();
	const { plan, idx } = goToQuestion(session, 'q-p1-links-new-tab');
	const following = plan[idx + 1];
	if (following && following.kind === 'check') {
		ScannerGuided.applyAnswer(session.guided, following.questionId, { answer: following.questionId && ScannerGuided.questionById(following.questionId).config.failOn === 'yes' ? 'no' : 'yes' });
	}
	ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
	const landed = ScannerGuided.buildGuidedPlan(session)[session.guided.planIndex];
	check('answer-and-advance skips answered checks',
		landed.kind === 'check' && !(session.guided.answers[landed.questionId] && session.guided.answers[landed.questionId].answer));
}
{
	// A parent answered at failOn reveals its sub-question: no advance, and
	// the next verb answers the sub-question.
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-meaningful'); // failOn 'no', sub q-p1-links-underlined
	const r1 = ScannerGuided.answerCurrentStep(session, 'fail', { advance: true });
	check('a failing answer that reveals a sub-question stays put', r1.ok && r1.subQuestionRevealed && !r1.advanced);
	const r2 = ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
	check('the next verb targets the revealed sub-question',
		r2.ok && r2.questionId === 'q-p1-links-underlined' && session.guided.answers['q-p1-links-underlined'].answer === 'yes');
	check('completing the sub-question advances the step', r2.advanced);
}

// ---- nextUnansweredCheckIndex ----

{
	const session = freshSession();
	const plan = ScannerGuided.buildGuidedPlan(session);
	session.guided.planIndex = 0;
	const next = ScannerGuided.nextUnansweredCheckIndex(session, 0);
	const firstCheck = plan.findIndex(step => step.kind === 'check');
	check('next-unanswered from the lead steps lands on the first check', next === firstCheck);
	// Answer every check (parents only — no failing values, so no subs appear).
	plan.forEach(step => {
		if (step.kind !== 'check') return;
		const cfg = ScannerGuided.questionById(step.questionId).config;
		ScannerGuided.applyAnswer(session.guided, step.questionId, { answer: cfg.failOn === 'yes' ? 'no' : 'yes' });
	});
	check('next-unanswered returns -1 once every check is complete', ScannerGuided.nextUnansweredCheckIndex(session, 0) === -1);
	// Clear one early check: the search must wrap back round to it.
	const early = plan[firstCheck];
	ScannerGuided.applyAnswer(session.guided, early.questionId, { answer: '' });
	check('next-unanswered wraps past the end of the plan',
		ScannerGuided.nextUnansweredCheckIndex(session, plan.length - 1) === firstCheck);
}

// ---- nextForwardIndex (the Next check button and its commands) ----

{
	const session = freshSession();
	const plan = ScannerGuided.buildGuidedPlan(session);
	const passOf = id => (ScannerGuided.questionById(id).config.failOn === 'yes' ? 'no' : 'yes');
	const run = plan.findIndex((step, i) => i + 2 < plan.length && [0, 1, 2].every(o => plan[i + o].kind === 'check'));
	check('the plan has three checks in a row to step across', run > -1);
	ScannerGuided.applyAnswer(session.guided, plan[run + 1].questionId, { answer: passOf(plan[run + 1].questionId) });
	check('Next check skips a check already answered', ScannerGuided.nextForwardIndex(session, run) === run + 2);
	check('Next check stops on an unanswered check', ScannerGuided.nextForwardIndex(session, run + 1) === run + 2);
	const other = plan.findIndex((step, i) => i > 0 && step.kind !== 'check');
	check('Next check still stops on a step that is not a check', other > 0 && ScannerGuided.nextForwardIndex(session, other - 1) === other);
	plan.forEach(step => {
		if (step.kind === 'check') ScannerGuided.applyAnswer(session.guided, step.questionId, { answer: passOf(step.questionId) });
	});
	const lastCheck = plan.map(step => step.kind).lastIndexOf('check');
	const hasTail = lastCheck < plan.length - 1;
	check('with every check answered, Next check goes only to a later step that is not a check',
		ScannerGuided.nextForwardIndex(session, lastCheck) === (hasTail ? lastCheck + 1 : -1));
	ScannerGuided.applyAnswer(session.guided, plan[run].questionId, { answer: '' });
	check('past the last step, Next check wraps round to an earlier unanswered check',
		ScannerGuided.nextForwardIndex(session, plan.length - 1) === run);
}

// ---- Evidence capture ----

{
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-new-tab');
	const r = ScannerGuided.applyEvidenceToCurrentStep(session, 'data:image/jpeg;base64,AAAA');
	check('evidence lands in the current check answer image field',
		r.ok && session.guided.answers['q-p1-links-new-tab'].image === 'data:image/jpeg;base64,AAAA');
	check('evidence capture records a capture lastAction',
		session.guided.lastAction && session.guided.lastAction.kind === 'capture' && session.guided.lastAction.previousImage === '');
	const undo = ScannerGuided.undoLastAction(session);
	check('undoing a first-time capture removes the entry entirely',
		undo.ok && !session.guided.answers['q-p1-links-new-tab']);
	session.guided.planIndex = 0;
	const r2 = ScannerGuided.applyEvidenceToCurrentStep(session, 'data:image/jpeg;base64,BBBB');
	check('evidence capture on a lead step is refused politely', !r2.ok && r2.error.includes(ScannerGuided.planStepLabel({ kind: 'setup' })));
}

// ---- Undo ----

{
	const session = freshSession();
	const { idx } = goToQuestion(session, 'q-p1-links-new-tab');
	// Seed an existing answer with a note and pages so undo must restore them.
	ScannerGuided.applyAnswer(session.guided, 'q-p1-links-new-tab', { answer: 'yes', note: 'seed note', pages: ['https://example.org/'] });
	const r = ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
	check('overwriting an answered check still works', r.ok && r.advanced);
	const undo = ScannerGuided.undoLastAction(session);
	const restored = session.guided.answers['q-p1-links-new-tab'];
	check('undo restores the previous answer, note and pages',
		undo.ok && restored.answer === 'yes' && restored.note === 'seed note' && restored.pages.length === 1);
	check('undo returns the walkthrough to the answered step', session.guided.planIndex === idx);
	check('undo is one action only', !session.guided.lastAction && !ScannerGuided.undoLastAction(session).ok);
}

// ---- Progress and export hygiene ----

{
	const session = freshSession();
	const before = ScannerGuided.guidedProgress(session);
	const planChecks = ScannerGuided.buildGuidedPlan(session).filter(step => step.kind === 'check').length;
	check('guidedProgress starts at zero over the plan check count', before.answered === 0 && before.total === planChecks && planChecks > 0);
	goToQuestion(session, 'q-p1-links-new-tab');
	ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
	const after = ScannerGuided.guidedProgress(session);
	check('guidedProgress counts the new answer', after.answered === 1 && after.total === before.total);

	const payload = ScannerGuided.buildChecklistAnswers(session.guided);
	check('buildChecklistAnswers carries the answer untouched by lastAction',
		payload.length === 1 && payload[0].question === 'q-p1-links-new-tab' && !('lastAction' in payload[0]));
	const envelope = ScannerExport.buildScannerExport(session);
	check('the export envelope never carries lastAction', !JSON.stringify(envelope).includes('lastAction'));
	check('answers still stamp envelope version 2', envelope.version === 2);
}

// ---- Page cursor ----

{
	const session = freshSession();
	session.pages = {
		'https://example.org/a': { url: 'https://example.org/a', title: 'Alpha', elementTypes: ['images'] },
		'https://example.org/b': { url: 'https://example.org/b', title: 'Beta', elementTypes: ['images'] },
		'https://example.org/c': { url: 'https://example.org/c', title: 'Gamma', elementTypes: ['forms'] },
	};
	// q-p1-alttext-exists is tied to images (detected on Alpha and Beta).
	const cursor = ScannerGuided.pageCursor(session.guided, 'q-p1-alttext-exists', session);
	check('pageCursor lists the detected pages for an element-tied check',
		cursor && cursor.count === 2 && cursor.index === 0 && cursor.current.title === 'Alpha');
	const moved = ScannerGuided.movePageCursor(session.guided, 'q-p1-alttext-exists', session, 1);
	check('movePageCursor steps to the next detected page', moved.ok && moved.page.title === 'Beta');
	const wrapped = ScannerGuided.movePageCursor(session.guided, 'q-p1-alttext-exists', session, 1);
	check('movePageCursor wraps past the end', wrapped.ok && wrapped.page.title === 'Alpha');
	check('the cursor persists per question in guided state',
		ScannerGuided.pageCursor(session.guided, 'q-p1-alttext-exists', session).current.title === 'Alpha');
	// A stored URL that detection does not list falls back to the first page.
	session.guided.pageCursors['q-p1-alttext-exists'] = 'https://example.org/gone';
	check('a stale cursor URL falls back to the first detected page',
		ScannerGuided.pageCursor(session.guided, 'q-p1-alttext-exists', session).index === 0);
	check('pageCursor is null for an untied check', ScannerGuided.pageCursor(session.guided, 'q-p1-links-meaningful', session) === null);
	check('movePageCursor refuses a check with no detections',
		!ScannerGuided.movePageCursor(session.guided, 'q-p5-captions', session, 1).ok);
	check('pageCursors never export',
		!JSON.stringify(ScannerExport.buildScannerExport(session)).includes('pageCursors'));
	// Parked observations are Scanner-internal working data and never export.
	session.parked = [{ id: 'po-1', image: 'data:image/jpeg;base64,PARKEDSECRET', url: 'https://example.org/a', stepIndex: 3, note: 'spotted' }];
	check('parked observations never export',
		!JSON.stringify(ScannerExport.buildScannerExport(session)).includes('PARKEDSECRET'));
}

// ---- Card payload ----

{
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-meaningful');
	const payload = ScannerGuided.cardPayload(session);
	check('cardPayload names the current check with progress and N/A rule',
		payload.kind === 'check' && payload.questionText === ScannerGuided.questionById('q-p1-links-meaningful').config.text
		&& payload.naAllowed === (ScannerGuided.questionById('q-p1-links-meaningful').config.isNaAllowed !== false)
		&& payload.progress.total > 0 && payload.answer === '');
	ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
	check('cardPayload reflects the recorded answer', ScannerGuided.cardPayload(session).answer === 'yes');
	session.guided.planIndex = 0;
	const lead = ScannerGuided.cardPayload(session);
	check('cardPayload handles lead steps', lead.kind === 'setup' && lead.questionText === ScannerGuided.planStepLabel({ kind: 'setup' }) && lead.naAllowed === false);
	session.guided.atSafe = true;
	check('cardPayload carries the AT-safe flag so the card can suppress itself', ScannerGuided.cardPayload(session).atSafe === true);
}

// ---- AT-safe flag ----

{
	const g = ScannerGuided.normaliseGuided({ atSafe: 'truthy string' });
	check('normaliseGuided coerces atSafe to a boolean', g.atSafe === true);
	check('atSafe defaults off', ScannerGuided.defaultGuided().atSafe === false);
	const session = freshSession();
	session.guided.atSafe = true;
	goToQuestion(session, 'q-p1-links-new-tab');
	check('answering still works while AT-safe (commands never touch the page)',
		ScannerGuided.answerCurrentStep(session, 'pass', { advance: false }).ok);
	check('atSafe never exports', !JSON.stringify(ScannerExport.buildScannerExport(session)).includes('atSafe'));
}

// ---- Page sweep ----

{
	const session = freshSession();
	const pages = [{ url: 'https://example.org/a' }, { url: 'https://example.org/b' }, { url: 'https://example.org/c' }];
	// One page is enough — the sweep doubles as
	// the "everything to look for on this page" list view.
	check('a sweep needs at least one page', !ScannerGuided.startSweep(session.guided, 'keyboard', []).ok);
	check('a single-page sweep starts', (() => {
		const one = freshSession();
		return ScannerGuided.startSweep(one.guided, 'keyboard', pages.slice(0, 1)).ok;
	})());
	check('only page-led stages sweep', !ScannerGuided.startSweep(session.guided, 'mobile', pages).ok);
	check('the visual page-scan stage is sweepable', ScannerGuided.sweepableStage('page-scan'));
	check('a page-scan sweep covers the visible visual checks', (() => {
		const vs = freshSession();
		const started2 = ScannerGuided.startSweep(vs.guided, 'page-scan', pages);
		const ids = ScannerGuided.sweepQuestionIds('page-scan', vs.guided, vs);
		return started2.ok && ids.length > 3 && ids.includes('q-p1-color-only');
	})());
	const started = ScannerGuided.startSweep(session.guided, 'keyboard', pages);
	check('a keyboard sweep starts over the supplied pages', started.ok && started.pageCount === 3);

	const qids = ScannerGuided.sweepQuestionIds('keyboard', session.guided, session);
	check('the sweep covers the stage’s visible questions', qids.length > 3 && qids.includes('q-p2-keyboard-access'));

	// q-p2-keyboard-access: isNaAllowed false in the bank? Validate the rule
	// through whichever holds: an N/A tick must obey the question's own rule.
	const naAllowed = ScannerGuided.questionById('q-p2-keyboard-access').config.isNaAllowed !== false;
	const naTick = ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'na');
	check('sweep ticks enforce the question’s N/A rule', naTick.ok === naAllowed);

	check('a tick on a page outside the sweep is refused',
		!ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/zzz', 'pass').ok);

	// Tick a fail on one page and passes elsewhere: the failing value must
	// win and tag exactly the failing pages.
	ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'pass');
	ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/b', 'fail');
	ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/c', 'pass');
	// A second question passes everywhere it was checked.
	ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-focus-visible', 'https://example.org/a', 'pass');
	const proposals = ScannerGuided.sweepProposals(session.guided, 'keyboard', session);
	const access = proposals.find(p => p.questionId === 'q-p2-keyboard-access');
	const visible = proposals.find(p => p.questionId === 'q-p2-focus-visible');
	const untouched = proposals.find(p => p.tickedCount === 0);
	check('a failing tick proposes the failing value with the failing pages',
		access && access.failing && access.pages.length === 1 && access.pages[0] === 'https://example.org/b');
	check('all-pass ticks propose the passing value', visible && !visible.failing && visible.proposed && visible.tickedCount === 1);
	check('untouched questions propose nothing', untouched && untouched.proposed === null);

	// Apply only the accepted subset; existing wording survives; the sweep ends.
	ScannerGuided.applyAnswer(session.guided, 'q-p2-keyboard-access', { reportText: 'The sticky navigation trapped focus.' });
	const applied = ScannerGuided.applySweepProposals(session.guided, 'keyboard', session, ['q-p2-keyboard-access']);
	check('apply writes exactly the accepted proposals', applied.ok && applied.applied === 1);
	const answer = session.guided.answers['q-p2-keyboard-access'];
	check('the applied failing answer carries its failing pages and keeps the wording',
		answer && answer.answer === ScannerGuided.questionById('q-p2-keyboard-access').config.failOn
		&& answer.pages.length === 1 && answer.reportText === 'The sticky navigation trapped focus.');
	check('unaccepted proposals stay unanswered', !session.guided.answers['q-p2-focus-visible']);
	check('the sweep is cleared after applying', ScannerGuided.sweepState(session.guided, 'keyboard') === null);

	// Working state stays internal.
	const s2 = freshSession();
	ScannerGuided.startSweep(s2.guided, 'forms', pages);
	ScannerGuided.setSweepTick(s2.guided, 'forms', ScannerGuided.sweepQuestionIds('forms', s2.guided, s2)[0], 'https://example.org/a', 'pass');
	check('sweep ticks never export', !JSON.stringify(ScannerExport.buildScannerExport(s2)).includes('sweeps'));
	const moved = ScannerGuided.moveSweepPage(s2.guided, 'forms', 1);
	const clamped2 = ScannerGuided.moveSweepPage(s2.guided, 'forms', 99);
	check('the sweep page pointer steps and clamps', moved.ok && moved.pageIndex === 1 && clamped2.pageIndex === 2);
}

// ---- Editable sweep review wording ----
// The sweep review's text box edits the check's report wording – each check
// keeps one text field.

{
	const pages = [{ url: 'https://example.org/a' }, { url: 'https://example.org/b' }];
	const generatedFor = (questionId, answer) => {
		const cfg = ScannerGuided.questionById(questionId).config;
		return require(path.join(__dirname, '..', 'shared', 'report-prose.js')).generatedText(questionId, answer, cfg.failOn, '');
	};

	// A wording map writes its trimmed value onto an applied answer as the
	// auditor's own wording, and never into the note.
	{
		const session = freshSession();
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'pass');
		const r = ScannerGuided.applySweepProposals(session.guided, 'keyboard', session,
			['q-p2-keyboard-access'], { 'q-p2-keyboard-access': '  Focus reached every control.  ' });
		const stored = session.guided.answers['q-p2-keyboard-access'];
		check('review wording is trimmed onto the applied answer as report wording',
			r.applied === 1 && stored.reportText === 'Focus reached every control.');
		check('review wording typed over the template records tester provenance',
			stored.reportTextProvenance.source === 'tester');
		check('review wording leaves the note empty', !String(stored.note || '').trim());
	}

	// Leaving the template's wording as it stands keeps it the template's.
	{
		const session = freshSession();
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'pass');
		const passing = ScannerGuided.sweepProposals(session.guided, 'keyboard', session)
			.find(p => p.questionId === 'q-p2-keyboard-access').proposed;
		ScannerGuided.applySweepProposals(session.guided, 'keyboard', session,
			['q-p2-keyboard-access'], { 'q-p2-keyboard-access': generatedFor('q-p2-keyboard-access', passing) });
		check('unchanged template wording keeps generated provenance',
			session.guided.answers['q-p2-keyboard-access'].reportTextProvenance.source === 'generated');
	}

	// A present-but-empty key hands the field back to the template.
	{
		const session = freshSession();
		ScannerGuided.applyAnswer(session.guided, 'q-p2-keyboard-access', { answer: 'yes', reportText: 'Old wording.' });
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'pass');
		ScannerGuided.applySweepProposals(session.guided, 'keyboard', session,
			['q-p2-keyboard-access'], { 'q-p2-keyboard-access': '   ' });
		const stored = session.guided.answers['q-p2-keyboard-access'];
		check('an empty wording key replaces typed wording with the template\'s',
			stored.reportText !== 'Old wording.' && stored.reportTextProvenance.source === 'generated'
			&& stored.reportText === generatedFor('q-p2-keyboard-access', stored.answer));
	}

	// An absent key leaves existing wording alone.
	{
		const session = freshSession();
		ScannerGuided.applyAnswer(session.guided, 'q-p2-keyboard-access', { reportText: 'Keep this wording.' });
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'pass');
		ScannerGuided.applySweepProposals(session.guided, 'keyboard', session, ['q-p2-keyboard-access'], {});
		check('an absent wording key leaves the existing wording untouched',
			session.guided.answers['q-p2-keyboard-access'].reportText === 'Keep this wording.');
	}

	// A note recorded before the fold stays in the data.
	{
		const session = freshSession();
		ScannerGuided.applyAnswer(session.guided, 'q-p2-keyboard-access', { note: 'An earlier note.' });
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.org/a', 'pass');
		ScannerGuided.applySweepProposals(session.guided, 'keyboard', session,
			['q-p2-keyboard-access'], { 'q-p2-keyboard-access': 'New wording.' });
		check('review wording leaves a note recorded earlier in place',
			session.guided.answers['q-p2-keyboard-access'].note === 'An earlier note.');
	}

	// Wording for unaccepted questions is discarded with the sweep.
	{
		const session = freshSession();
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		ScannerGuided.setSweepTick(session.guided, 'keyboard', 'q-p2-focus-visible', 'https://example.org/a', 'pass');
		ScannerGuided.applySweepProposals(session.guided, 'keyboard', session, [],
			{ 'q-p2-focus-visible': 'never applied' });
		check('wording for an unaccepted question is discarded', !session.guided.answers['q-p2-focus-visible']);
	}
}

// ---- Failing-answer detail gate ----
// Wording of the auditor's own, or an image, counts as detail; the
// template's wording does not.

{
	// null on an unanswered check.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p2-keyboard-access');
		check('failingDetailGap is null on an unanswered check', ScannerGuided.failingDetailGap(session) === null);
	}

	// null on a passing check (q-p1-links-meaningful failOn 'no', so 'yes' passes).
	{
		const session = freshSession();
		goToQuestion(session, 'q-p1-links-meaningful');
		ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
		check('failingDetailGap is null on a passing check', ScannerGuided.failingDetailGap(session) === null);
	}

	// Gates on a failing answer with only the template's wording and no image.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p1-links-meaningful');
		ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
		const stored = session.guided.answers['q-p1-links-meaningful'];
		check('a bare failing answer holds the template\'s wording',
			!!String(stored.reportText || '').trim() && stored.reportTextProvenance.source === 'generated');
		const gap = ScannerGuided.failingDetailGap(session);
		check('failingDetailGap gates a failing answer whose wording is the template\'s',
			gap && gap.questionId === 'q-p1-links-meaningful' && /destination/i.test(gap.questionText));
	}

	// Stops gating once typed, edited or drafted wording is set, and once an
	// image is set.
	[
		['tester', { reportText: 'Raw addresses were used as link text.', reportTextProvenance: { source: 'tester' } }],
		['edited', { reportText: 'Raw addresses were used as link text.' }],
		['ai', { reportText: 'Raw addresses were used as link text.', reportTextProvenance: { source: 'ai' } }],
		['imported', { reportText: 'Raw addresses were used as link text.', reportTextProvenance: { source: 'imported' } }],
	].forEach(([source, patch]) => {
		const session = freshSession();
		goToQuestion(session, 'q-p1-links-meaningful');
		ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
		ScannerGuided.applyAnswer(session.guided, 'q-p1-links-meaningful', patch);
		check(`${source} wording opens the gate`,
			session.guided.answers['q-p1-links-meaningful'].reportTextProvenance.source === source
			&& ScannerGuided.failingDetailGap(session) === null);
	});
	{
		const s2 = freshSession();
		goToQuestion(s2, 'q-p1-links-meaningful');
		ScannerGuided.answerCurrentStep(s2, 'fail', { advance: false });
		ScannerGuided.applyAnswer(s2.guided, 'q-p1-links-meaningful', { image: 'data:image/png;base64,AAAA' });
		check('an image opens the gate', ScannerGuided.failingDetailGap(s2) === null);
	}

	// A note alone, and whitespace-only wording, do not count as recorded.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p1-links-meaningful');
		ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
		ScannerGuided.applyAnswer(session.guided, 'q-p1-links-meaningful', { note: 'raw URLs used as link text' });
		check('a failing answer with only a note still has a detail gap', ScannerGuided.failingDetailGap(session) !== null);
		ScannerGuided.applyAnswer(session.guided, 'q-p1-links-meaningful', { reportText: '   ' });
		check('whitespace-only wording still gates', ScannerGuided.failingDetailGap(session) !== null);
	}
}

// ---- Save wording advances to the next check ----
// The on-page card's Save wording writes the check's report wording and moves
// to the next unanswered check, exactly as answer-and-advance does. Editing
// the panel's report wording does NOT use this path.

{
	// Wording on a completed check advances to the next unanswered check.
	{
		const session = freshSession();
		const { idx } = goToQuestion(session, 'q-p1-links-new-tab');
		ScannerGuided.answerCurrentStep(session, 'pass', { advance: false }); // stays on the check
		const r = ScannerGuided.saveWordingToCurrentStep(session, 'No link opened a new window.');
		check('saving wording on a completed check advances to the next check',
			r.ok && r.advanced && session.guided.planIndex !== idx);
		const stored = session.guided.answers['q-p1-links-new-tab'];
		check('the saved wording lands on the check that was left as report wording with tester provenance',
			stored.reportText === 'No link opened a new window.' && stored.reportTextProvenance.source === 'tester');
		check('saving wording writes no note', !String(stored.note || '').trim());
		check('the advance lands on a check step and names it',
			ScannerGuided.buildGuidedPlan(session)[session.guided.planIndex].kind === 'check' && r.nextLabel.length > 0);
	}

	// Saving over the auditor's own wording records an edit; saving the same
	// wording again changes nothing.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p1-links-new-tab');
		ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
		ScannerGuided.saveWordingToCurrentStep(session, 'First wording.');
		goToQuestion(session, 'q-p1-links-new-tab');
		ScannerGuided.saveWordingToCurrentStep(session, 'Second wording.');
		const stored = session.guided.answers['q-p1-links-new-tab'];
		check('saving over typed wording records an edit',
			stored.reportText === 'Second wording.' && stored.reportTextProvenance.source === 'edited');
		goToQuestion(session, 'q-p1-links-new-tab');
		ScannerGuided.saveWordingToCurrentStep(session, '  Second wording.  ');
		check('saving unchanged wording keeps its provenance',
			session.guided.answers['q-p1-links-new-tab'].reportTextProvenance.source === 'edited');
		goToQuestion(session, 'q-p1-links-new-tab');
		ScannerGuided.saveWordingToCurrentStep(session, '');
		check('saving an empty field hands the wording back to the template',
			session.guided.answers['q-p1-links-new-tab'].reportTextProvenance.source === 'generated'
			&& ScannerGuided.failingDetailGap((goToQuestion(session, 'q-p1-links-new-tab'), session)) !== null);
	}

	// Wording on an unanswered check saves but does not advance (same guard as
	// answer-and-advance: the check must be complete first).
	{
		const session = freshSession();
		const { idx } = goToQuestion(session, 'q-p1-links-new-tab');
		const r = ScannerGuided.saveWordingToCurrentStep(session, 'Written before answering.');
		check('wording on an unanswered check saves without advancing',
			r.ok && !r.advanced && session.guided.planIndex === idx
			&& session.guided.answers['q-p1-links-new-tab'].reportText === 'Written before answering.');
	}

	// Wording saves without advancing when there is nowhere unanswered to go.
	{
		const session = freshSession();
		const plan = ScannerGuided.buildGuidedPlan(session);
		plan.forEach(step => {
			if (step.kind !== 'check') return;
			const cfg = ScannerGuided.questionById(step.questionId).config;
			ScannerGuided.applyAnswer(session.guided, step.questionId, { answer: cfg.failOn === 'yes' ? 'no' : 'yes' });
		});
		const lastCheck = plan.reduce((acc, step, i) => (step.kind === 'check' ? i : acc), -1);
		session.guided.planIndex = lastCheck;
		const r = ScannerGuided.saveWordingToCurrentStep(session, 'Final wording.');
		check('wording with nothing unanswered to advance to stays put',
			r.ok && !r.advanced && session.guided.planIndex === lastCheck);
	}

	// The failing-detail soft gate reads the live wording: saved wording on a
	// failing check satisfies it, and the save advances directly.
	// q-p1-links-new-tab fails with no revealed sub-question, so the check is
	// complete once failed and the save advances.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p1-links-new-tab');
		ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
		check('a bare failing check gates before wording is saved', ScannerGuided.failingDetailGap(session) !== null);
		const startIdx = session.guided.planIndex;
		const r = ScannerGuided.saveWordingToCurrentStep(session, 'The contact link opened a new tab unannounced.');
		check('saving wording on the failing check advances and records the wording',
			r.ok && r.advanced && session.guided.planIndex !== startIdx
			&& session.guided.answers['q-p1-links-new-tab'].reportText === 'The contact link opened a new tab unannounced.');
	}

	// A lead step is refused politely; a sweep-active check is refused with the
	// sweep message (answers are written only when the sweep review is confirmed).
	{
		const session = freshSession();
		session.guided.planIndex = 0;
		const r = ScannerGuided.saveWordingToCurrentStep(session, 'wording on setup');
		check('saving wording on a lead step is refused', !r.ok && r.error.includes(ScannerGuided.planStepLabel({ kind: 'setup' })));
	}
	{
		const session = freshSession();
		goToQuestion(session, 'q-p2-keyboard-access');
		ScannerGuided.startSweep(session.guided, 'keyboard', [{ url: 'https://example.org/a' }]);
		const r = ScannerGuided.saveWordingToCurrentStep(session, 'wording mid-sweep');
		check('saving wording on a sweep-active check is refused',
			!r.ok && r.error === ScannerGuided.sweepInertMessage(ScannerGuided.buildGuidedPlan(session)[session.guided.planIndex]) && !session.guided.answers['q-p2-keyboard-access']);
	}
	check('ScannerGuided exposes no saveNoteToCurrentStep', typeof ScannerGuided.saveNoteToCurrentStep === 'undefined');
}

// ---- Notes recorded before the fold ----
// Each check keeps one text field; a note already recorded stays in the
// session and in the export, and no Scanner surface edits it.

{
	const session = freshSession();
	ScannerGuided.applyAnswer(session.guided, 'q-p1-links-new-tab', { answer: 'yes', note: 'A note recorded earlier.' });
	goToQuestion(session, 'q-p1-links-new-tab');
	ScannerGuided.saveWordingToCurrentStep(session, 'The contact link opened a new tab unannounced.');
	const stored = session.guided.answers['q-p1-links-new-tab'];
	check('saving wording keeps a note recorded earlier', stored.note === 'A note recorded earlier.');
	const normalised = ScannerGuided.normaliseGuided(JSON.parse(JSON.stringify(session.guided)));
	check('normalising keeps a note recorded earlier', normalised.answers['q-p1-links-new-tab'].note === 'A note recorded earlier.');
	const exported = ScannerExport.buildScannerExport(session).checklistAnswers.find(item => item.question === 'q-p1-links-new-tab');
	check('the export still carries a note recorded earlier beside the wording',
		exported && exported.note === 'A note recorded earlier.' && exported.reportText === 'The contact link opened a new tab unannounced.');
	const payload = ScannerGuided.cardPayload(session, {});
	check('the card payload carries no note', payload && !('note' in payload));
}

// ---- The card's wording field ----
// The failing strip's field shows the auditor's own wording, and stays empty
// while the template's wording stands.

{
	const session = freshSession();
	goToQuestion(session, 'q-p1-links-new-tab');
	ScannerGuided.answerCurrentStep(session, 'fail', { advance: false });
	const bare = ScannerGuided.cardPayload(session, {});
	check('a failing check with the template\'s wording gives the card an empty field',
		bare.failing === true && bare.wording === '');
	ScannerGuided.applyAnswer(session.guided, 'q-p1-links-new-tab', { reportText: 'The contact link opened a new tab.' });
	check('the card\'s field shows the auditor\'s own wording',
		ScannerGuided.cardPayload(session, {}).wording === 'The contact link opened a new tab.');
}

// ---- Sweep-active steps refuse card and command answers ----
// While a page sweep runs on a stage, its check steps are panel-first: the
// card and the global answer/evidence commands refuse, so answers are written
// only when the auditor confirms the sweep review (applySweepProposals).

{
	const pages = [{ url: 'https://example.org/a' }, { url: 'https://example.org/b' }];

	// A sweep on a DIFFERENT stage does not block this check.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p2-keyboard-access'); // keyboard stage
		ScannerGuided.startSweep(session.guided, 'page-scan', pages);
		check('a sweep on another stage does not block answering',
			ScannerGuided.answerCurrentStep(session, 'pass', { advance: false }).ok === true);
	}

	// A sweep on the check's OWN stage refuses answers and evidence, writing
	// nothing; confirming/cancelling the sweep re-opens the check.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p2-keyboard-access');
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		const refused = ScannerGuided.answerCurrentStep(session, 'pass', { advance: false });
		check('answering a sweep-active check is refused', refused.ok === false);
		check('the sweep refusal names the sweep, the panel and when answers are written',
			refused.error === ScannerGuided.sweepInertMessage(ScannerGuided.buildGuidedPlan(session)[session.guided.planIndex]));
		check('no answer was written by the refused sweep command', !session.guided.answers['q-p2-keyboard-access']);
		const evidence = ScannerGuided.applyEvidenceToCurrentStep(session, 'data:image/png;base64,AAAA');
		check('evidence capture on a sweep-active check is refused with the sweep message',
			evidence.ok === false && evidence.error === ScannerGuided.sweepInertMessage(ScannerGuided.buildGuidedPlan(session)[session.guided.planIndex]));

		// Confirming the sweep (applySweepProposals) clears it — the check answers again.
		ScannerGuided.applySweepProposals(session.guided, 'keyboard', session, []);
		check('answering works once the sweep is confirmed and cleared',
			ScannerGuided.answerCurrentStep(session, 'pass', { advance: false }).ok === true);
	}

	// cancelSweep re-opens answering too.
	{
		const session = freshSession();
		goToQuestion(session, 'q-p2-keyboard-access');
		ScannerGuided.startSweep(session.guided, 'keyboard', pages);
		check('answering is blocked mid-sweep', ScannerGuided.answerCurrentStep(session, 'pass', { advance: false }).ok === false);
		ScannerGuided.cancelSweep(session.guided, 'keyboard');
		check('cancelling the sweep re-opens answering', ScannerGuided.answerCurrentStep(session, 'pass', { advance: false }).ok === true);
	}
}

// ---- Sweep Yes/No labels ----
// The auditor answers the question asked — Yes/No/N-A in that order, mapped
// failOn-aware onto the internal 'pass'/'fail'/'na' tick store, which stays
// Scanner-internal and is never exported.

{
	const failOnNo = ScannerGuided.questionById('q-p1-links-meaningful').config; // failOn 'no'
	const labelsNo = ScannerGuided.sweepTickLabels(failOnNo);
	check('failOn "no": Yes maps to the pass tick, No to fail, N/A last',
		labelsNo.length === 3
		&& labelsNo[0].value === 'pass' && labelsNo[0].label === ScannerContent.text('answer.yes')
		&& labelsNo[1].value === 'fail' && labelsNo[1].label === ScannerContent.text('answer.no')
		&& labelsNo[2].value === 'na' && labelsNo[2].label === ScannerContent.text('answer.na'));

	const failOnYes = ScannerGuided.questionById('q-p1-links-new-tab').config; // failOn 'yes'
	const labelsYes = ScannerGuided.sweepTickLabels(failOnYes);
	check('failOn "yes": Yes maps to the fail tick, No to pass, N/A last',
		labelsYes.length === 3
		&& labelsYes[0].value === 'fail' && labelsYes[0].label === ScannerContent.text('answer.yes')
		&& labelsYes[1].value === 'pass' && labelsYes[1].label === ScannerContent.text('answer.no')
		&& labelsYes[2].value === 'na' && labelsYes[2].label === ScannerContent.text('answer.na'));
}

// ---- Sweep-review example wording ----
// A passing proposal offers the curated sentence from the shared report-prose
// catalogue — the same sentence the Workbench's Insert-example-wording button
// offers. Failing and N/A proposals get nothing: failure wording is the
// auditor's own observation, and N/A keeps the naSuggestion path.

{
	const reportProse = require(path.join(__dirname, '..', 'shared', 'report-prose.js'));
	const newTab = ScannerGuided.questionById('q-p1-links-new-tab').config; // failOn 'yes' → passing is 'no'
	const example = ScannerGuided.sweepReviewExampleWording(newTab, 'no');
	check('a passing proposal returns the curated shared example sentence',
		example.length > 0 && example === reportProse.passText(newTab.id)
		&& /unannounced/.test(example));
	check('a failing proposal returns no example wording', ScannerGuided.sweepReviewExampleWording(newTab, 'yes') === '');
	check('an N/A proposal returns no example wording', ScannerGuided.sweepReviewExampleWording(newTab, 'na') === '');

	const meaningful = ScannerGuided.questionById('q-p1-links-meaningful').config; // failOn 'no' → passing is 'yes'
	check('the passing value follows the question’s failOn direction',
		ScannerGuided.sweepReviewExampleWording(meaningful, 'yes').length > 0
		&& ScannerGuided.sweepReviewExampleWording(meaningful, 'no') === '');
	check('a missing question or answer returns no example wording',
		ScannerGuided.sweepReviewExampleWording(null, 'yes') === ''
		&& ScannerGuided.sweepReviewExampleWording(newTab, '') === '');
}

// ---- Manual-check items for the card ----
// manualCheckItemsFor applies exactly the unresolvedManualCheckCount
// predicate: needs-review findings mapped to the question with no outcome
// yet. Check manually is an outcome, so the card moves on from it; decided
// items stay reachable in `decided`. A page filter keeps the card on the page
// it sits on and counts the rest. There is no cap.

{
	const session = freshSession();
	session.findings = [
		{ id: 'f-1', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
			description: 'Link text may not describe the destination.',
			checkGuidance: 'Read each link out of context and judge whether its destination is clear.',
			advisory: false, elementCount: 3, ruleId: 'scanner-generic-links', pageUrl: 'https://example.test/a',
			occurrences: [
				{ id: 'f-1-o1', target: 'a.one', html: '<a href="#one">Read more</a>' },
				{ id: 'f-1-o2', target: 'a.two', html: '<a href="#two">Read more</a>' },
				{ id: 'f-1-o3', target: 'a.three', html: '<a href="#three">Click here</a>' },
			] },
		{ id: 'f-2', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
			description: 'In-text links may rely on colour alone.', advisory: true, elementCount: 1,
			pageUrl: 'https://example.test/a', resolution: { outcome: 'manual' } },
		{ id: 'f-3', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
			description: 'Confirmed as a real finding.', pageUrl: 'https://example.test/a', resolution: { outcome: 'finding' } },
		{ id: 'f-4', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
			description: 'Judged not to be an issue.', pageUrl: 'https://example.test/a', resolution: { outcome: 'no-issue' } },
		{ id: 'f-5', status: 'needsReview', workbenchQuestions: ['q-p1-alttext-exists'],
			description: 'Mapped to a different question.', pageUrl: 'https://example.test/a' },
		{ id: 'f-6', status: 'violation', workbenchQuestions: ['q-p1-links-meaningful'],
			description: 'A violation, not a review item.', pageUrl: 'https://example.test/a' },
		{ id: 'f-7', status: 'needsReview', workbenchQuestions: ['q-p1-links-meaningful'],
			description: 'Link text on the second page.', ruleId: 'scanner-generic-links', pageUrl: 'https://example.test/b',
			occurrences: [{ id: 'f-7-o1', target: 'a.one', html: '<a href="#one">Read more</a>' }] },
	];
	const result = ScannerGuided.manualCheckItemsFor(session, 'q-p1-links-meaningful');
	check('items match the unresolved count exactly (no outcome yet)',
		result.items.length === ScannerGuided.unresolvedManualCheckCount(session, 'q-p1-links-meaningful')
		&& result.items.length === 2 && result.items.map(i => i.id).join() === 'f-1,f-7');
	check('check manually is an outcome: the card moves on and lists it as decided',
		!result.items.some(i => i.id === 'f-2') && result.decided.some(i => i.id === 'f-2' && i.outcome === 'manual'));
	check('items carry the card-facing fields in session order',
		result.items[0].id === 'f-1'
		&& result.items[0].description === 'Link text may not describe the destination.'
		&& result.items[0].checkGuidance === 'Read each link out of context and judge whether its destination is clear.'
		&& result.items[0].advisory === false && result.items[0].elementCount === 3
		&& result.items[0].occurrences.length === 3 && result.items[0].occurrences[1].id === 'f-1-o2');
	check('each occurrence names the element and the link the scan read',
		result.items[0].occurrences[0].label === 'a “Read more”'
		&& result.items[0].occurrences[0].evidence === ScannerContent.text('review.evidence.link', { text: 'Read more', href: '#one' }),
		JSON.stringify(result.items[0].occurrences[0]));
	check('resolved-finding, no-issue, other-question and violation findings are never undecided',
		!result.items.some(i => ['f-3', 'f-4', 'f-5', 'f-6'].includes(i.id))
		&& !result.decided.some(i => ['f-5', 'f-6'].includes(i.id)));
	const pageA = ScannerGuided.manualCheckItemsFor(session, 'q-p1-links-meaningful', 'https://example.test/a');
	check('a page filter keeps the card on its own page and counts the other pages',
		pageA.items.map(i => i.id).join() === 'f-1' && pageA.otherPages === 1, JSON.stringify(pageA));
	const pageB = ScannerGuided.manualCheckItemsFor(session, 'q-p1-links-meaningful', 'https://example.test/b#top');
	check('the page filter ignores the fragment', pageB.items.map(i => i.id).join() === 'f-7' && pageB.otherPages === 1);
	check('an item that shares elements with another sample page offers the all-pages scope',
		pageA.items[0].samplePages === 1 && pageB.items[0].samplePages === 1);
	check('a question with no mapped review items yields an empty list', (() => {
		const r = ScannerGuided.manualCheckItemsFor(session, 'q-p1-links-new-tab');
		return r.items.length === 0 && r.decided.length === 0 && r.otherPages === 0;
	})());

	// No cap: every undecided item is listed and matches the count.
	const bigSession = freshSession();
	bigSession.findings = Array.from({ length: 14 }, (_, i) => ({
		id: `cap-${i}`, status: 'needsReview', workbenchQuestions: ['q-p1-links-new-tab'],
		description: `Suggested check ${i}`,
	}));
	const all = ScannerGuided.manualCheckItemsFor(bigSession, 'q-p1-links-new-tab');
	check('every undecided item is listed, with no cap',
		all.items.length === 14 && all.items[13].id === 'cap-13'
		&& ScannerGuided.unresolvedManualCheckCount(bigSession, 'q-p1-links-new-tab') === 14);
}

// ---- Resolving review items: scopes, Mark the rest and its undo ----
{
	const make = () => {
		const session = freshSession();
		session.findings = [
			{ id: 'r-1', status: 'needsReview', ruleId: 'scanner-generic-links', workbenchQuestions: ['q-p1-links-meaningful'],
				pageUrl: 'https://example.test/a', resolution: { outcome: '', note: 'Kept note.' },
				occurrences: [
					{ id: 'r-1-o1', target: 'a.one', html: '<a href="#one">Read more</a>' },
					{ id: 'r-1-o2', target: 'a.two', html: '<a href="#two">Read more</a>' },
				] },
			{ id: 'r-2', status: 'needsReview', ruleId: 'scanner-generic-links', workbenchQuestions: ['q-p1-links-meaningful'],
				pageUrl: 'https://example.test/b',
				occurrences: [
					{ id: 'r-2-o1', target: 'a.one', html: '<a href="#one">Read more</a>' },
					{ id: 'r-2-o2', target: 'a.other', html: '<a href="#x">More</a>' },
				] },
			{ id: 'r-3', status: 'needsReview', ruleId: 'color-contrast', workbenchQuestions: ['q-p1-links-meaningful'],
				pageUrl: 'https://example.test/a', advisory: true,
				occurrences: [{ id: 'r-3-o1', target: 'p', html: '<p>Text</p>' }] },
		];
		return session;
	};
	let session = make();
	let result = ScannerGuided.resolveReviewItem(session, 'r-1', 'no-issue', { scope: 'element', occurrenceId: 'r-1-o1' });
	const r1 = session.findings[0];
	check('no issue for one element leaves the item undecided with the rest waiting',
		result.ok && ScannerFinding.resolutionOutcome(r1) === '' && r1.resolution.note === 'Kept note.'
		&& ScannerFinding.pendingOccurrenceIds(r1).join() === 'r-1-o2'
		&& ScannerGuided.reviewPendingLine(r1).includes(ScannerContent.text('review.status.elementsLeft', { done: 1, total: 2 })), JSON.stringify(r1.resolution));
	ScannerGuided.resolveReviewItem(session, 'r-1', 'no-issue', { scope: 'element', occurrenceId: 'r-1-o2' });
	check('no issue on the last waiting element decides the item',
		ScannerFinding.resolutionOutcome(r1) === 'no-issue' && !r1.resolution.pendingOccurrenceIds);

	session = make();
	result = ScannerGuided.resolveReviewItem(session, 'r-1', 'no-issue', { scope: 'sample' });
	const r2 = session.findings[1];
	check('no issue on all sample pages reaches the same elements on the other page',
		result.ok && result.changed.length === 2 && r2.resolution.outcome === 'no-issue'
		&& ScannerFinding.pendingOccurrenceIds(r2).join() === 'r-2-o2' && ScannerFinding.resolutionOutcome(r2) === '',
		JSON.stringify(r2.resolution));
	check('the advisory item is refused as a finding',
		ScannerGuided.resolveReviewItem(session, 'r-3', 'finding').error === 'advisory' && !session.findings[2].resolution);

	session = make();
	result = ScannerGuided.markRestNoIssue(session, ['r-1', 'r-3'], 'card|q|a');
	check('Mark the rest no issue decides every listed item and keeps notes',
		result.ok && result.changed.length === 2 && session.findings[0].resolution.outcome === 'no-issue'
		&& session.findings[0].resolution.note === 'Kept note.' && session.findings[2].resolution.outcome === 'no-issue');
	check('its undo is offered on the surface that made it, with the count',
		ScannerGuided.reviewUndoFor(session, 'card|q|a').count === 2 && ScannerGuided.reviewUndoFor(session, 'card|q|b') === null);
	ScannerGuided.undoMarkRest(session);
	check('undo puts back the earlier outcomes and forgets the record',
		session.findings[0].resolution.outcome === '' && session.findings[0].resolution.note === 'Kept note.'
		&& !session.findings[2].resolution && !session.reviewUndo);
	// A scan finds another element, and a note is typed, between Mark the rest
	// and its undo.
	session = make();
	ScannerGuided.resolveReviewItem(session, 'r-1', 'no-issue', { scope: 'element', occurrenceId: 'r-1-o1' });
	ScannerGuided.markRestNoIssue(session, ['r-1', 'r-3'], 'card|q|a');
	session.findings[0].occurrences.push({ id: 'r-1-o3', target: 'a.three', html: '<a href="#three">Read more</a>' });
	session.findings[0].resolution.note = 'Typed later.';
	session.findings[2].resolution.note = 'Also later.';
	ScannerGuided.undoMarkRest(session);
	check('undo leaves an element found since still to check',
		ScannerFinding.pendingOccurrenceIds(session.findings[0]).join() === 'r-1-o2,r-1-o3'
		&& ScannerFinding.resolutionOutcome(session.findings[0]) === '', JSON.stringify(session.findings[0].resolution));
	check('undo keeps a note typed since', session.findings[0].resolution.note === 'Typed later.'
		&& session.findings[2].resolution.note === 'Also later.' && session.findings[2].resolution.outcome === '');

	ScannerGuided.markRestNoIssue(session, ['r-1', 'r-3'], 'card|q|a');
	ScannerGuided.resolveReviewItem(session, 'r-2', 'manual');
	check('a later decision closes the undo window', !session.reviewUndo);
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll guided walkthrough smoke checks passed.');
process.exit(failures ? 1 : 0);
