'use strict';

/* Smoke test for ScannerTutorial — the interactive tutorial's pure state
   machine. Run with: node extension/tests/smoke_tutorial.js

   Everything the tutorial decides that is not presentation lives in this one
   module: the chapter and step definitions, the position walk and its
   boundaries, the repair of a stored position from another build, the
   storage-key indirection that keeps the tutorial off audit data, the
   practice-page URL predicate, and the two readings of the tutorialDone
   preference. Each is driven here at every boundary.

   The step copy is checked against the house rules too. The panel's own copy
   scan (tests/js/smoke_user_copy_style.js) walks sidepanel.html and
   sidepanel.js, and the chapter copy lives here instead, so the same rules
   are applied to it here.

   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke test convention. */

const fs = require('fs');
const path = require('path');
const ScannerTutorial = require(path.join(__dirname, '..', 'shared', 'tutorial.js'));
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));

// The visible label of a control the steps name, read from the panel and
// card sources, so a step keeps naming the control as it is labelled.
const readSource = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const PANEL_HTML = readSource('sidepanel/sidepanel.html');
const PANEL_JS = readSource('sidepanel/sidepanel.js');
const labelAfter = (source, marker) => {
	const at = source.indexOf(marker);
	if (at < 0) return '';
	const open = source.indexOf('>', at);
	const close = source.indexOf('</button>', open);
	const label = source.slice(open + 1, close).replace(/<[^>]*>/g, '').trim();
	const key = label.match(/^\$\{escapeHtml\(contentText\('([^']+)'\)\)\}$/)?.[1];
	return key ? ScannerContent.text(key) : label;
};
const SCAN_LABEL = labelAfter(PANEL_HTML, 'id="scan-btn"');
const ADD_PAGE_LABEL = labelAfter(PANEL_HTML, 'id="add-page-btn"');
const TAB_START_LABEL = labelAfter(PANEL_JS, 'data-helper-act="tab-start"');
const READING_ORDER_LABEL = labelAfter(PANEL_JS, 'data-helper-act="reading-order-overlay"');
const LIVE_WATCH_LABEL = labelAfter(PANEL_JS, 'data-helper-act="live-watch-start"');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// ---- Chapters ---------------------------------------------------------------

const CHAPTERS = ScannerTutorial.CHAPTERS;
check('the chapters are settings, results, sample and helpers, in that order',
	CHAPTERS.map(c => c.id).join(',') === 'settings,results,sample,helpers');
check('chapter 1 hosts in the settings dialog', CHAPTERS[0].host === 'settings');
check('results and sample host in main on the Scanning view',
	CHAPTERS[1].host === 'main' && CHAPTERS[1].view === 'scanning'
	&& CHAPTERS[2].host === 'main' && CHAPTERS[2].view === 'scanning');
check('chapter 1 covers the everyday settings and team setup', CHAPTERS[0].steps.length === 5);
check('chapter 2 has five steps', CHAPTERS[1].steps.length === 5);
check('the sample chapter has four steps', CHAPTERS[2].steps.length === 4);
const helpers = CHAPTERS.find(chapter => chapter.id === 'helpers');
check('the helpers chapter hosts in main on the Scanning view and has seven steps',
	helpers.host === 'main' && helpers.view === 'scanning' && helpers.steps.length === 7);
/* How each manual test tool is operated is taught here instead of on its
   card: the tab-stop recorder's start, its panel close and the stop
   re-enactment, the flag badge, the reading-order view, the listing tools
   and probes, and the eyedropper's keys. */
check('the helpers chapter names the tab-stop recorder\'s start control',
	!!TAB_START_LABEL && helpers.steps[0].instruction.includes(TAB_START_LABEL), TAB_START_LABEL);
check('the helpers chapter names the eyedropper keys beside the picker',
	helpers.steps.find(step => step.id === 'eyedropper').keys.map(k => k.key).join(',') === 'Arrow keys,Shift+arrow,Enter,Space,Escape');
check('the helpers chapter teaches the reading-order view',
	!!READING_ORDER_LABEL && helpers.steps.find(step => step.id === 'structure').note.includes(READING_ORDER_LABEL), READING_ORDER_LABEL);
const inspectorStep = helpers.steps.find(step => step.id === 'inspectors');
check('the helpers chapter teaches the listing tools and the probes',
	!!inspectorStep && !!LIVE_WATCH_LABEL && !!ADD_PAGE_LABEL
	&& inspectorStep.note.includes(LIVE_WATCH_LABEL) && inspectorStep.note.includes(ADD_PAGE_LABEL));
check('every helpers step opens its tool in the tool view and outlines that view',
	helpers.steps.every(step => step.target === '#tool-view' && typeof step.tool === 'string' && step.tool.length > 0));
check('chapterCount reports the shipped chapter count', ScannerTutorial.chapterCount() === CHAPTERS.length);

// No chapter runs past the seven-step cap the plan sets for a sequence.
check('no chapter exceeds seven steps', CHAPTERS.every(c => c.steps.length <= 7));
// Every step is identifiable and says something.
const allSteps = CHAPTERS.reduce((acc, c) => acc.concat(c.steps), []);
check('every step carries an id, a heading and an instruction',
	allSteps.every(s => s.id && s.heading && s.instruction));
const stepIds = allSteps.map(s => s.id);
check('step ids are unique', new Set(stepIds).size === stepIds.length);

// Chapter 1 points at the real settings controls.
// the tutorial never writes these itself, so the auditor operates the real
// control and the existing settings handler does the writing.
check('chapter 1 outlines the everyday settings and team controls',
	CHAPTERS[0].steps.map(s => s.target).join(',') === [
		'#guidance-dial-fieldset',
		'#set-answer-advance',
		'#set-open-window',
		'#team-choice-row',
		'#settings-group-organisation > summary',
	].join(','));
// The AT matrix writes session.guided.atMatrix — audit data, which the
// isolation invariant forbids the tutorial to touch.
check('chapter 1 never points at the assistive-technology matrix',
	!CHAPTERS[0].steps.some(s => /atmatrix|at-matrix/i.test(String(s.target || ''))));

check('the tutorial offers the practice page and a sample pack',
	allSteps.flatMap(step => step.action?.id || []).sort().join(',') === 'open-practice-page,show-practice-pack');
check('chapter 2 step 1 opens the practice page',
	CHAPTERS[1].steps[0].action.id === 'open-practice-page' && !!CHAPTERS[1].steps[0].action.label);
check('a saved position on the retired card chapter repairs to a live step',
	ScannerTutorial.stepAt({ active: true, chapter: 'card', step: 6 }).id === CHAPTERS[0].steps[0].id);

// ---- start, next, back, skipChapter -----------------------------------------

const started = ScannerTutorial.start('2026-08-14T00:00:00.000Z');
check('start opens at chapter 1, step 0',
	started.active === true && started.chapter === 'settings' && started.step === 0);
check('start records when it started', started.startedAt === '2026-08-14T00:00:00.000Z');

// Walk the whole tutorial with next() and count the steps it visits.
let position = started;
let visited = 1;
let guard = 0;
while (guard++ < 200) {
	const moved = ScannerTutorial.next(position);
	if (!moved) break;
	position = moved;
	visited += 1;
}
const totalSteps = CHAPTERS.reduce((sum, c) => sum + c.steps.length, 0);
check('next() walks every step exactly once and then finishes',
	visited === totalSteps && guard <= totalSteps + 1, `visited ${visited} of ${totalSteps}`);
check('next() past the last step finishes the tutorial',
	ScannerTutorial.next({ active: true, chapter: 'helpers', step: helpers.steps.length - 1 }) === null);
check('next() rolls into the next chapter at its first step', (() => {
	const rolled = ScannerTutorial.next({ active: true, chapter: 'settings', step: 5 });
	return rolled.chapter === 'results' && rolled.step === 0;
})());
check('next() carries startedAt across a chapter roll',
	ScannerTutorial.next({ active: true, chapter: 'settings', step: 5, startedAt: 'X' }).startedAt === 'X');

check('back() rolls to the previous chapter’s last step', (() => {
	const rolled = ScannerTutorial.back({ active: true, chapter: 'results', step: 0 });
	return rolled.chapter === 'settings' && rolled.step === CHAPTERS[0].steps.length - 1;
})());
check('back() at the very first step does not move', (() => {
	const held = ScannerTutorial.back({ active: true, chapter: 'settings', step: 0 });
	return held.chapter === 'settings' && held.step === 0;
})());
check('back() steps within a chapter',
	ScannerTutorial.back({ active: true, chapter: 'results', step: 3 }).step === 2);

check('skipChapter() moves to the next chapter’s first step', (() => {
	const skipped = ScannerTutorial.skipChapter({ active: true, chapter: 'settings', step: 2 });
	return skipped.chapter === 'results' && skipped.step === 0;
})());
check('skipChapter() from the last chapter finishes',
	ScannerTutorial.skipChapter({ active: true, chapter: 'helpers', step: 1 }) === null);

check('isLastStep is true only at the last step of the last chapter',
	ScannerTutorial.isLastStep({ active: true, chapter: 'helpers', step: helpers.steps.length - 1 }) === true
	&& ScannerTutorial.isLastStep({ active: true, chapter: 'sample', step: CHAPTERS[2].steps.length - 1 }) === false
	&& ScannerTutorial.isLastStep({ active: true, chapter: 'settings', step: 5 }) === false);

// ---- clamp: a stored position from another build ----------------------------

check('clamp repairs an unknown chapter to the first chapter', (() => {
	const repaired = ScannerTutorial.clamp({ active: true, chapter: 'a-chapter-from-a-later-build', step: 4 });
	return repaired.chapter === 'settings' && repaired.step === 0;
})());
check('clamp pulls an out-of-range step back into its chapter',
	ScannerTutorial.clamp({ active: true, chapter: 'results', step: 99 }).step === CHAPTERS[1].steps.length - 1);
check('clamp pulls a negative step up to zero',
	ScannerTutorial.clamp({ active: true, chapter: 'results', step: -4 }).step === 0);
check('clamp reads a non-numeric step as the first step',
	ScannerTutorial.clamp({ active: true, chapter: 'results', step: 'two' }).step === 0);
check('clamp floors a fractional step',
	ScannerTutorial.clamp({ active: true, chapter: 'results', step: 2.7 }).step === 2);
[null, undefined, {}, { active: false, chapter: 'results', step: 1 }, 'running', 0].forEach(input => {
	check(`clamp refuses ${JSON.stringify(input)} rather than throwing`, ScannerTutorial.clamp(input) === null);
});
check('isActive tracks clamp', ScannerTutorial.isActive(started) === true
	&& ScannerTutorial.isActive(null) === false
	&& ScannerTutorial.isActive({ active: false }) === false);

// ---- stepAt, stepKey, progressLine ------------------------------------------

const at = ScannerTutorial.stepAt({ active: true, chapter: 'results', step: 2 });
check('stepAt returns the step and its chapter context',
	at.id === 'read-finding' && at.chapterId === 'results' && at.chapterNumber === 2
	&& at.stepNumber === 3 && at.stepCount === 5 && at.chapterCount === CHAPTERS.length && at.host === 'main'
	&& at.view === 'scanning' && at.last === false);
check('stepAt on nothing running returns null', ScannerTutorial.stepAt(null) === null);
check('stepAt repairs before reading', ScannerTutorial.stepAt({ active: true, chapter: 'nope', step: 40 }).id === CHAPTERS[0].steps[0].id);

check('progressLine names the chapter and step with a spaced en dash', (() => {
	const line = ScannerTutorial.progressLine({ active: true, chapter: 'results', step: 2 });
	const [chapterPart, stepPart] = line.split(' – ');
	return !!stepPart && JSON.stringify(chapterPart.match(/\d+/g)) === JSON.stringify(['2', String(CHAPTERS.length)])
		&& JSON.stringify(stepPart.match(/\d+/g)) === JSON.stringify(['3', '5']);
})(), ScannerTutorial.progressLine({ active: true, chapter: 'results', step: 2 }));
check('progressLine on nothing running is empty', ScannerTutorial.progressLine(null) === '');
check('resumeLine names the chapter it resumed at', (() => {
	const line = ScannerTutorial.resumeLine({ active: true, chapter: 'sample', step: 1 });
	return /\b3\b/.test(line) && line.includes(CHAPTERS[2].title) && !line.includes(CHAPTERS[1].title);
})(), ScannerTutorial.resumeLine({ active: true, chapter: 'sample', step: 1 }));
check('resumeLine on nothing running is empty', ScannerTutorial.resumeLine(null) === '');

check('stepKey is stable for one position and changes with it',
	ScannerTutorial.stepKey({ active: true, chapter: 'results', step: 2 }) === 'results:2'
	&& ScannerTutorial.stepKey({ active: true, chapter: 'results', step: 3 }) === 'results:3'
	&& ScannerTutorial.stepKey(null) === '');

// ---- The isolation invariant -------------------------------------------------

check('a running tutorial resolves the scratch session key',
	ScannerTutorial.sessionKeyFor(true) === 'tutorialSession');
check('nothing running resolves the audit session key',
	ScannerTutorial.sessionKeyFor(false) === 'session');
check('the two keys are never the same string',
	ScannerTutorial.SCRATCH_SESSION_KEY !== ScannerTutorial.AUDIT_SESSION_KEY);
check('the audit key is the existing storage key, unchanged',
	ScannerTutorial.AUDIT_SESSION_KEY === 'session');
check('the practice session lives in the in-memory storage area',
	ScannerTutorial.sessionAreaFor(ScannerTutorial.SCRATCH_SESSION_KEY) === 'session');
check('the audit session lives in extension storage',
	ScannerTutorial.sessionAreaFor(ScannerTutorial.AUDIT_SESSION_KEY) === 'local');

// ---- A practice session lost with the browser --------------------------------

const RUN = { active: true, chapter: 'sample', step: 1, startedAt: '2026-08-14T00:00:00.000Z' };
check('the marker names the run it belongs to',
	JSON.stringify(ScannerTutorial.practiceMarker(RUN)) === JSON.stringify({ startedAt: RUN.startedAt })
	&& ScannerTutorial.practiceMarker(null) === null);
check('a practice whose marker names this run survived',
	ScannerTutorial.practiceSurvived(RUN, { startedAt: RUN.startedAt }) === true);
check('a missing marker means the practice was lost',
	ScannerTutorial.practiceSurvived(RUN, undefined) === false);
check('a marker from another run means the practice was lost',
	ScannerTutorial.practiceSurvived(RUN, { startedAt: '2026-01-01T00:00:00.000Z' }) === false);
check('nothing running has nothing to lose', ScannerTutorial.practiceSurvived(null, undefined) === true);
check('a lost practice restarts at the step that opens the practice page', (() => {
	const restarted = ScannerTutorial.restartAfterLostPractice(RUN);
	return restarted && restarted.chapter === 'results' && restarted.step === 0 && restarted.startedAt === RUN.startedAt;
})());
check('the settings chapter needs no practice and does not move',
	ScannerTutorial.restartAfterLostPractice({ active: true, chapter: 'settings', step: 4 }) === null);
check('the step that opens the practice page does not move',
	ScannerTutorial.restartAfterLostPractice({ active: true, chapter: 'results', step: 0 }) === null);
check('later in the practice chapter restarts it',
	ScannerTutorial.restartAfterLostPractice({ active: true, chapter: 'results', step: 2 }).step === 0);
check('the restart line names the chapter, and is not the resume line', (() => {
	const position = { active: true, chapter: 'results', step: 0 };
	const line = ScannerTutorial.restartLine(position);
	return /\b2\b/.test(line) && line.includes(CHAPTERS[1].title) && line !== ScannerTutorial.resumeLine(position);
})(), ScannerTutorial.restartLine({ active: true, chapter: 'results', step: 0 }));
check('the restart line on nothing running is empty', ScannerTutorial.restartLine(null) === '');

// ---- The practice-page URL predicate ----------------------------------------

const BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const PRACTICE = `${BASE}tutorial/practice-page.html`;
check('practicePageUrl composes the bundled path', ScannerTutorial.practicePageUrl(BASE) === PRACTICE);
check('practicePageUrl tolerates a base without its trailing slash',
	ScannerTutorial.practicePageUrl(BASE.replace(/\/$/, '')) === PRACTICE);
check('practicePageUrl on no base is empty', ScannerTutorial.practicePageUrl('') === '');

check('the exact practice-page URL matches', ScannerTutorial.isPracticePageUrl(PRACTICE, BASE) === true);
check('a query is ignored', ScannerTutorial.isPracticePageUrl(`${PRACTICE}?step=2`, BASE) === true);
check('a hash is ignored', ScannerTutorial.isPracticePageUrl(`${PRACTICE}#main-content`, BASE) === true);
[
	['a lookalike suffix', `${PRACTICE}.evil`],
	['a path prefix', `${BASE}tutorial/practice-page.htmlx`],
	['a deeper path', `${PRACTICE}/more`],
	['a different extension id', 'chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/tutorial/practice-page.html'],
	['a query-smuggled path', `https://example.test/?${PRACTICE}`],
	['a hash-smuggled path', `https://example.test/#${PRACTICE}`],
	['a http page', 'https://example.test/tutorial/practice-page.html'],
	['the panel itself', `${BASE}sidepanel/sidepanel.html`],
	['a directory', `${BASE}tutorial/`],
	['an empty URL', ''],
	['a missing URL', undefined],
].forEach(([label, url]) => {
	check(`${label} is refused`, ScannerTutorial.isPracticePageUrl(url, BASE) === false);
});
check('no base URL refuses everything', ScannerTutorial.isPracticePageUrl(PRACTICE, '') === false);
check('an empty call refuses rather than throwing', ScannerTutorial.isPracticePageUrl() === false);

// ---- The one widened gate -----------------------------------------------------
/* Every page gate in the worker asks allowsPracticePage, and it is the only
   widening any of them takes. Two conditions, both required: a tutorial is
   running, and the URL is exactly the bundled practice page. */

check('a running tutorial allows the practice page',
	ScannerTutorial.allowsPracticePage({ tutorialActive: true, url: PRACTICE, baseUrl: BASE }) === true);
check('no tutorial running refuses the practice page',
	ScannerTutorial.allowsPracticePage({ tutorialActive: false, url: PRACTICE, baseUrl: BASE }) === false);
check('a missing flag refuses the practice page',
	ScannerTutorial.allowsPracticePage({ url: PRACTICE, baseUrl: BASE }) === false);
[
	['the panel itself', `${BASE}sidepanel/sidepanel.html`],
	['a lookalike suffix', `${PRACTICE}.evil`],
	['a different extension id', 'chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/tutorial/practice-page.html'],
	['a query-smuggled path', `https://example.test/?${PRACTICE}`],
	['the browser’s own settings', 'chrome://extensions/shortcuts'],
	['a file URL', 'file:///tmp/practice-page.html'],
	['about:blank', 'about:blank'],
].forEach(([label, url]) => {
	check(`${label} is refused even with a tutorial running`,
		ScannerTutorial.allowsPracticePage({ tutorialActive: true, url, baseUrl: BASE }) === false);
});
check('an empty call refuses rather than throwing', ScannerTutorial.allowsPracticePage() === false);
check('no base URL refuses even with a tutorial running',
	ScannerTutorial.allowsPracticePage({ tutorialActive: true, url: PRACTICE, baseUrl: '' }) === false);

// ---- tutorialDone -----------------------------------------------------------

// The settings action has one label for a first run and another for a
// replay; every stored value reads as one of the two.
const actionLabels = { true: new Set(), false: new Set() };
[
	['', true],
	[undefined, true],
	['dismissed', false],
	['done', false],
	['a-value-from-a-future-version', false],
].forEach(([stored, offered]) => {
	const settings = { tutorialDone: stored };
	check(`tutorialDone ${JSON.stringify(stored)} ${offered ? 'offers' : 'hides'} the invitation`,
		ScannerTutorial.shouldOfferInvitation(settings) === offered);
	actionLabels[offered || stored === 'dismissed'].add(ScannerTutorial.settingsActionLabel(settings));
});
const [firstRunLabel] = actionLabels.true;
const [replayLabel] = actionLabels.false;
check('every first-run value labels the settings action alike, and every replay value alike',
	actionLabels.true.size === 1 && actionLabels.false.size === 1 && !!firstRunLabel && !!replayLabel,
	JSON.stringify([...actionLabels.true, ...actionLabels.false]));
check('the first-run label differs from the replay label', firstRunLabel !== replayLabel);
check('no settings at all still offer the invitation', ScannerTutorial.shouldOfferInvitation() === true);
check('no settings at all label the settings action for a first run',
	ScannerTutorial.settingsActionLabel() === firstRunLabel);

// ---- The chapter copy, against the house rules ------------------------------
/* AGENTS.md, "Editing and copy": British English, the full word
   "accessibility", spaced en dashes and never em dashes, imperative and under
   25 words, and never the rationale behind the behaviour. */

const RATIONALE_PATTERNS = [
	[/\bbecause\b/i, 'justifies the behaviour instead of stating it'],
	[/\bso that\b/i, 'states the purpose a decision served'],
	[/\bnever silently\b/i, 'reassurance aimed at a reviewer, not a user'],
	[/\bstays? in scope\b/i, 'internal scoping vocabulary'],
];
const sentencesOf = text => String(text).split(/(?<=[.?!])\s+/).filter(Boolean);
const copySteps = allSteps.concat(allSteps.filter(s => s.note).map(s => ({ heading: s.heading, instruction: s.note })));
check('no step copy ever reaches the panel with its key placeholder',
	copySteps.every(step => !/\{key\}/.test(step.instruction)));
copySteps.concat([{ heading: '', instruction: ScannerTutorial.resumeLine({ active: true, chapter: 'results', step: 0 }) },
	{ heading: '', instruction: ScannerTutorial.restartLine({ active: true, chapter: 'results', step: 0 }) }])
	.forEach(step => {
		const copy = `${step.heading} ${step.instruction}`.trim();
		check(`copy uses no em dash: “${step.instruction.slice(0, 40)}…”`, !/—/.test(copy));
		check(`copy uses no contraction: “${step.instruction.slice(0, 40)}…”`, !/\b(?:don|can|won|isn|doesn)['’]t\b/i.test(copy));
		check(`copy spells accessibility in full: “${step.instruction.slice(0, 40)}…”`, !/\ba11y\b/i.test(copy));
		sentencesOf(step.instruction).forEach(sentence => {
			const words = sentence.trim().split(/\s+/).length;
			check(`sentence is under 25 words (${words}): “${sentence.slice(0, 40)}…”`, words < 25);
		});
		RATIONALE_PATTERNS.forEach(([re, catches]) => {
			check(`copy carries no ${catches}: “${step.instruction.slice(0, 40)}…”`, !re.test(copy));
		});
	});
// A spaced en dash where a dash is used at all.
copySteps.forEach(step => {
	const copy = `${step.heading} ${step.instruction}`;
	if (!copy.includes('–')) return;
	check(`the en dash is spaced: “${step.instruction.slice(0, 40)}…”`, / – /.test(copy));
});
// Every key label is a control's own visible words, not a sentence.
allSteps.reduce((acc, s) => acc.concat(s.keys || []), []).forEach(entry => {
	check(`the key label “${entry.label}” is a control name, not a sentence`, !/[.!?]$/.test(entry.label));
});
check('the scan step names the Scan this page control it outlines',
	!!SCAN_LABEL && CHAPTERS[1].steps[1].instruction.includes(SCAN_LABEL)
	&& CHAPTERS[1].steps[1].target === '#scan-btn');
/* Chapter 4 opens with the auditor still on the practice page, and
   ScannerSamplePlan.isRecordablePageUrl is deliberately not widened for it, so
   an instruction to press Add this page there would guarantee a refusal. The
   step names the control, states plainly what the practice page is not, and
   sends the auditor to a real page to try it. */
check('the sample step teaches Add this page without instructing a refusal',
	!!ADD_PAGE_LABEL && CHAPTERS[2].steps[0].instruction.includes(ADD_PAGE_LABEL)
	&& !CHAPTERS[2].steps[0].action
	&& CHAPTERS[2].steps[0].target === '#add-page-btn');

// The Testing coach offer on the last step: a tick is a yes however the
// auditor leaves; finishing unticked is a no only where nothing was stored;
// leaving before the last step answers nothing.
const coachOn = ScannerTutorial.coachChoiceOnExit;
check('a ticked offer turns the coach on whether the auditor finishes or leaves',
	coachOn({ onLastStep: true, ticked: true, finished: true }) === true
	&& coachOn({ onLastStep: true, ticked: true, finished: false }) === true
	&& coachOn({ onLastStep: true, ticked: true, finished: true, stored: false }) === true);
check('finishing past the offer unticked answers no only where the question was never answered',
	coachOn({ onLastStep: true, ticked: false, finished: true }) === false
	&& coachOn({ onLastStep: true, ticked: false, finished: true, stored: true }) === undefined
	&& coachOn({ onLastStep: true, ticked: false, finished: true, stored: false }) === undefined);
check('leaving the last step unticked answers nothing',
	coachOn({ onLastStep: true, ticked: false, finished: false }) === undefined);
check('leaving before the last step answers nothing, ticked or not',
	coachOn({ onLastStep: false, ticked: true, finished: false }) === undefined
	&& coachOn({ onLastStep: false, ticked: false, finished: true }) === undefined
	&& coachOn() === undefined);

console.log(failures ? `\nFAILED (${failures})` : '\nTutorial state-machine checks passed');
process.exit(failures ? 1 : 0);
