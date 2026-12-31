/* Smoke test for the keyboard reference stream:
   the Brief → Arm → Do → Review-and-log flow's pure logic. Covers the
   check-taxonomy labels in the shared bank, the stage-stream config and the
   brief/review plan steps it inserts, answer-and-advance landing on the
   review step at a stage boundary, the review step's inert answer commands,
   the expected-vs-actual diff, the flag→preset mapping, and the new
   tab-stop finding presets (2.1.2 / 2.4.11 / 3.2.1). Also audits the
   manifest: the toggle-recording command exists, rebindable, with no
   default key (Chrome's four-default cap is spent).
   Run: node extension/tests/smoke_keyboard_stream.js */
'use strict';

const fs = require('fs');
const path = require('path');
const { stripJsComments, functionBlock } = require('../../tests/js/helpers/source-text.js');

const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
const ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
const bank = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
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

// ---- Check taxonomy ----

check('recorder-covered keyboard checks are labelled assisted',
	['q-p2-keyboard-access', 'q-p2-keyboard-trap', 'q-p2-focus-order', 'q-p2-focus-visible']
		.every(id => ScannerGuided.checkTaxonomy(id) === 'assisted'));
check('checks with no Scanner instrumentation default to manual',
	ScannerGuided.checkTaxonomy('q-p5-captions-live') === 'manual');
check('an unknown question id resolves to manual (safe default)', ScannerGuided.checkTaxonomy('q-not-real') === 'manual');
const allQuestionIds = [];
Object.values(bank.checklistConfig).flat().forEach(q => {
	if (!q || typeof q.id !== 'string' || q.type) return;
	allQuestionIds.push(q.id);
	if (q.subQuestion && typeof q.subQuestion.id === 'string') allQuestionIds.push(q.subQuestion.id);
});
check('every answerable question resolves to a valid taxonomy',
	allQuestionIds.every(id => ['automated', 'assisted', 'manual'].includes(ScannerGuided.checkTaxonomy(id))));
check('no checklist question is labelled automated (fully automated results ride the finding pipeline)',
	allQuestionIds.every(id => ScannerGuided.checkTaxonomy(id) !== 'automated'));

// ---- Stage-stream config ----

const stream = ScannerGuided.stageStream('keyboard');
check('the keyboard stage has a stream mapped to the tab-stop recorder',
	!!stream && stream.helperId === 'tabStops');
check('the brief claims no focus move on start',
	!stream.brief.startConsequence);
check('stages without a stream return null', ScannerGuided.stageStream('mobile') === null);

// ---- Plan shape: brief and review wrap the stage's checks ----

const session = freshSession();
const plan = ScannerGuided.buildGuidedPlan(session);
const briefIdx = plan.findIndex(s => s.kind === 'stage-brief' && s.stageId === 'keyboard');
const reviewIdx = plan.findIndex(s => s.kind === 'stage-review' && s.stageId === 'keyboard');
const keyboardCheckIdx = plan.map((s, i) => (s.kind === 'check' && s.stageId === 'keyboard') ? i : -1).filter(i => i !== -1);
check('the keyboard stage opens with a brief step', briefIdx !== -1 && keyboardCheckIdx.length > 0 && briefIdx === keyboardCheckIdx[0] - 1);
check('the keyboard stage closes with a review step', reviewIdx === keyboardCheckIdx[keyboardCheckIdx.length - 1] + 1);
check('the brief is a milestone and the review a review step',
	plan[briefIdx].type === 'milestone' && plan[reviewIdx].type === 'review');
// Forms, reflow, assistive technology and content are streams too; each
// stream stage carries exactly one brief and one review step.
const STREAM_STAGES = ['keyboard', 'forms', 'reflow', 'at', 'content'];
check('exactly the stream stages carry brief and review steps',
	plan.filter(s => s.kind === 'stage-brief').length === STREAM_STAGES.length
	&& plan.filter(s => s.kind === 'stage-review').length === STREAM_STAGES.length
	&& STREAM_STAGES.every(id => plan.some(s => s.kind === 'stage-brief' && s.stageId === id)
		&& plan.some(s => s.kind === 'stage-review' && s.stageId === id)));
check('plan step labels name the stage, and the brief and review differ',
	ScannerGuided.planStepLabel(plan[briefIdx]).includes(plan[briefIdx].stageLabel)
	&& ScannerGuided.planStepLabel(plan[reviewIdx]).includes(plan[reviewIdx].stageLabel)
	&& ScannerGuided.planStepLabel(plan[briefIdx]) !== ScannerGuided.planStepLabel(plan[reviewIdx]));
check('the brief card line names the stage',
	ScannerGuided.milestoneCardLine(plan[briefIdx], session.guided).includes(plan[briefIdx].stageLabel));

// ---- Card payload and inert commands on stream steps ----

session.guided.planIndex = reviewIdx;
const reviewPayload = ScannerGuided.cardPayload(session);
check('the review card payload carries type review and a next line',
	reviewPayload.stepType === 'review' && typeof reviewPayload.nextLine === 'string' && reviewPayload.nextLine.trim() !== '');
const inert = ScannerGuided.answerCurrentStep(session, 'pass', { advance: true });
check('answer commands are politely inert on the review step',
	inert.ok === false && typeof inert.error === 'string' && inert.error.trim() !== '' && Object.keys(session.guided.answers).length === 0);
const evidence = ScannerGuided.applyEvidenceToCurrentStep(session, 'data:image/png;base64,AAAA');
check('evidence capture is refused on the review step', evidence.ok === false);
session.guided.planIndex = briefIdx;
check('answer commands are politely inert on the brief step',
	ScannerGuided.answerCurrentStep(session, 'pass', { advance: true }).ok === false);

// ---- Answer-and-advance lands on the review at the stage boundary ----

{
	const s = freshSession();
	const p = ScannerGuided.buildGuidedPlan(s);
	const kbChecks = p.filter(step => step.kind === 'check' && step.stageId === 'keyboard');
	// Answer every keyboard check except the last (passing values — no subs).
	kbChecks.slice(0, -1).forEach(step => {
		const cfg = ScannerGuided.questionById(step.questionId).config;
		ScannerGuided.applyAnswer(s.guided, step.questionId, { answer: cfg.failOn === 'yes' ? 'no' : 'yes' });
	});
	const last = kbChecks[kbChecks.length - 1];
	s.guided.planIndex = p.findIndex(step => step.kind === 'check' && step.questionId === last.questionId);
	const r = ScannerGuided.answerCurrentStep(s, 'pass', { advance: true });
	const landed = ScannerGuided.buildGuidedPlan(s)[s.guided.planIndex];
	check('answering the last keyboard check advances to the review-and-log step, not past it',
		r.ok && r.advanced && landed.kind === 'stage-review' && landed.stageId === 'keyboard');
	check('the advance announcement names the review step', r.nextLabel === ScannerGuided.planStepLabel(landed));
}
{
	// Mid-stage, the advance still goes to the next unanswered check.
	const s = freshSession();
	const p = ScannerGuided.buildGuidedPlan(s);
	const kbChecks = p.filter(step => step.kind === 'check' && step.stageId === 'keyboard');
	s.guided.planIndex = p.findIndex(step => step.kind === 'check' && step.questionId === kbChecks[0].questionId);
	const r = ScannerGuided.answerCurrentStep(s, 'pass', { advance: true });
	const landed = ScannerGuided.buildGuidedPlan(s)[s.guided.planIndex];
	check('mid-stage advance goes to the next unanswered check, not the review',
		r.ok && r.advanced && landed.kind === 'check');
}

// ---- The review step answers the stage's checks ----

check('stageQuestionIds lists the keyboard stage’s visible checks',
	ScannerGuided.stageQuestionIds('keyboard', session.guided, session).includes('q-p2-keyboard-access'));
check('stageQuestionIds matches the sweep’s question set',
	JSON.stringify(ScannerGuided.stageQuestionIds('keyboard', session.guided, session))
	=== JSON.stringify(ScannerGuided.sweepQuestionIds('keyboard', session.guided, session)));

// ---- Expected-vs-actual diff ----

const tabbables = [
	{ selector: '#a', tag: 'a', name: 'One' },
	{ selector: '#b', tag: 'button', name: 'Two' },
	{ selector: '#c', tag: 'a', name: 'Three' },
];
const stops = [{ order: 1, selector: '#a' }, { order: 2, selector: '#c' }];
const diff = ScannerHelpers.expectedVsActual(tabbables, stops);
check('expectedVsActual lists tabbable elements never reached',
	diff.unreached.length === 1 && diff.unreached[0].selector === '#b'
	&& diff.expectedCount === 3 && diff.reachedCount === 2);
check('an empty census diffs cleanly', ScannerHelpers.expectedVsActual([], stops).unreached.length === 0);
check('no stops means everything is unreached', ScannerHelpers.expectedVsActual(tabbables, []).unreached.length === 3);

// ---- Flag → preset mapping and the new presets ----

check('order flags map to the focus-order preset',
	ScannerHelpers.presetForFlagType('order-jump').id === 'focus-order'
	&& ScannerHelpers.presetForFlagType('visual-jump').id === 'focus-order');
check('visibility flags map to the focus-visible preset', ScannerHelpers.presetForFlagType('no-visible-focus').id === 'focus-visible');
check('obscured flags map to the 2.4.11 preset',
	ScannerHelpers.presetForFlagType('focus-obscured-full').id === 'focus-obscured'
	&& ScannerHelpers.presetForFlagType('focus-obscured-partial').id === 'focus-obscured');
check('context-change flags map to the 3.2.1 preset',
	['url-changed', 'dom-changed', 'unrequested-focus'].every(t => ScannerHelpers.presetForFlagType(t).id === 'focus-context-change'));
check('trap and unreached map to their presets',
	ScannerHelpers.presetForFlagType('trap').id === 'keyboard-trap'
	&& ScannerHelpers.presetForFlagType('unreached').id === 'keyboard-unreachable');
check('the unnamed flag maps to the accessible-name preset under 4.1.2',
	ScannerHelpers.presetForFlagType('unnamed').id === 'control-no-name'
	&& JSON.stringify(ScannerHelpers.presetForFlagType('unnamed').wcag) === JSON.stringify(['4.1.2']));
check('an unknown flag type maps to null', ScannerHelpers.presetForFlagType('nope') === null);

// The new presets build ordinary Scanner-shape findings with the right criteria.
const trapFinding = ScannerHelpers.buildHelperFinding({ helperId: 'tabStops', presetId: 'keyboard-trap', pageUrl: 'https://example.org/', pageTitle: 'Home' });
check('the keyboard-trap preset carries 2.1.2', trapFinding.wcagCriteria.length === 1 && trapFinding.wcagCriteria[0].wcag === '2.1.2');
const obscuredFinding = ScannerHelpers.buildHelperFinding({ helperId: 'tabStops', presetId: 'focus-obscured', pageUrl: 'https://example.org/', pageTitle: 'Home' });
check('the focus-obscured preset carries 2.4.11', obscuredFinding.wcagCriteria[0].wcag === '2.4.11');
const contextFinding = ScannerHelpers.buildHelperFinding({ helperId: 'tabStops', presetId: 'focus-context-change', pageUrl: 'https://example.org/', pageTitle: 'Home' });
check('the focus-context-change preset carries 3.2.1', contextFinding.wcagCriteria[0].wcag === '3.2.1');
check('new presets keep the violation/helper finding shape',
	[trapFinding, obscuredFinding, contextFinding].every(f => f.status === 'violation' && f.source === 'helper' && f.tool === 'Auditpad Scanner'));

// ---- Manifest: the toggle-recording command ----

const commands = manifest.commands || {};
check('the toggle-recording command exists, rebindable with no default key',
	!!commands['guided-toggle-recording'] && !commands['guided-toggle-recording'].suggested_key);
check('its description claims no focus move',
	!/focus/.test(commands['guided-toggle-recording'].description));
const defaults = Object.values(commands).filter(def => def.suggested_key && def.suggested_key.default);
check('Chrome’s four-default cap still holds', defaults.length === 4);

// ---- Handing the page back: one shared line, one gesture ----
// A panel-driven start closes the panel, because no extension API can move
// system keyboard focus from the panel into the page. The line the panel
// speaks as it goes and the line the on-page card shows before a start are
// the SAME catalogue entry, and the worker reopens the panel when the card
// STOPS a recording — which only works while the click's forwarded user
// gesture is still on the synchronous stack.

const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const panel = fs.readFileSync(path.join(__dirname, '..', 'sidepanel', 'sidepanel.js'), 'utf8');
const card = fs.readFileSync(path.join(__dirname, '..', 'content', 'card.js'), 'utf8');
const worker = fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');

const RECORDING_KEY = 'guided.recording.started';
const recordingLine = ScannerContent.text(RECORDING_KEY);
check('the catalogue owns the recording-start line', typeof recordingLine === 'string' && recordingLine.length > 20);
const keyReads = source => (source.match(new RegExp(`contentText\\('${RECORDING_KEY}'\\)`, 'g')) || []).length;
// The panel has one recording start, the tab-stop helper's.
check('the panel reads the recording-start line from the catalogue on its one start path', keyReads(panel) === 1);
/* The card and the shortcut act with the auditor already on the page, so
   they own lines that do not describe handing the page back. Each surface
   still reads its line from the catalogue rather than carrying a literal. */
const ON_PAGE_KEY = 'guided.recording.startedOnPage';
const SHORTCUT_KEY = 'guided.recording.startedByShortcut';
check('the catalogue owns a start line for each surface',
	[ON_PAGE_KEY, SHORTCUT_KEY].every(key => typeof ScannerContent.text(key) === 'string' && ScannerContent.text(key).length > 20));
check('the on-page card reads its own catalogue entry, not the panel’s',
	(card.match(new RegExp(`contentText\\('${ON_PAGE_KEY}'\\)`, 'g')) || []).length === 1 && keyReads(card) === 0);
check('the shortcut reads its own catalogue entry',
	(worker.match(new RegExp(`ScannerContent\\.text\\('${SHORTCUT_KEY}'\\)`, 'g')) || []).length === 1);
check('no surface carries a start line as a literal',
	[panel, card, worker].every(source => [RECORDING_KEY, ON_PAGE_KEY, SHORTCUT_KEY]
		.every(key => !source.includes(ScannerContent.text(key)))));
check('the shortcut start no longer claims a focus move',
	!/keyboard focus moved to the top of the page/.test(worker));
check('neither surface carries the line as its own literal',
	!panel.includes(recordingLine) && !card.includes(recordingLine));

/* Slice a `{ ... }` block by brace matching, so the assertions below read
   real code structure rather than a line window that any edit shifts. */
function blockAfter(source, marker) {
	const at = source.indexOf(marker);
	if (at === -1) return '';
	const open = source.indexOf('{', at);
	if (open === -1) return '';
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === '{') depth++;
		else if (source[i] === '}') {
			depth--;
			if (depth === 0) return source.slice(open, i + 1);
		}
	}
	return '';
}

const cardVerbBody = functionBlock('handleCardVerb', 'scanner-worker');
check('handleCardVerb is found in the worker', cardVerbBody.length > 500);

/* Comments name the contract being asserted, so they mention `await` too —
   drop them before any ordering check reads the code. */
function stripComments(source) {
	return stripJsComments(source);
}

/* The verb router's own top level — every branch body stripped out. An
   `await` surviving here would run before the toggle-recording branch on
   every call and spend the gesture. */
function topLevelOf(body) {
	let depth = 0;
	let out = '';
	for (let i = 0; i < body.length; i++) {
		const ch = body[i];
		if (ch === '{') { depth++; if (depth === 1) continue; }
		else if (ch === '}') { depth--; if (depth === 0) continue; }
		if (depth === 1) out += ch;
	}
	return out;
}
const routerTopLevel = topLevelOf(stripComments(cardVerbBody));
const toggleAt = routerTopLevel.indexOf("verb === 'toggle-recording'");
check('the toggle-recording branch is on the router’s top level', toggleAt > 0);
check('no await runs before the toggle-recording branch is reached',
	!/\bawait\b/.test(routerTopLevel.slice(0, toggleAt)));

const toggleBranch = stripComments(blockAfter(cardVerbBody, "verb === 'toggle-recording'"));
check('the toggle-recording branch is found', toggleBranch.length > 100);
check('the branch decides start from stop off the card’s reported state',
	/message && message\.recordingActive/.test(toggleBranch));
const openAt = toggleBranch.indexOf('openSidePanelNow(');
const firstAwait = toggleBranch.search(/\bawait\b/);
check('a stop reopens the panel through the shared opener', openAt > 0);
check('the panel opener is reached with no await before it, so the click’s gesture survives',
	openAt > 0 && (firstAwait === -1 || openAt < firstAwait));
check('the recorder work still runs after the opener',
	/await handleGuidedToggleRecording\(\);/.test(toggleBranch)
	&& toggleBranch.indexOf('await handleGuidedToggleRecording()') > openAt);
check('a start from the card opens nothing',
	orderedIn(toggleBranch, 'message.recordingActive', 'openSidePanelNow('));

console.log(failures ? `\n${failures} keyboard-stream smoke check(s) FAILED` : '\nAll keyboard-stream smoke checks passed');
process.exit(failures ? 1 : 0);
