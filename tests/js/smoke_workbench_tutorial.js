// Focused smoke for the Workbench tutorial's chapter data and its isolation
// rule. The renderer is proved in a real browser
// (tests/js/smoke_workbench_tutorial_browser.js); what is proved here is
// everything that must hold before a renderer runs at all, plus one jsdom
// boot of a practising page for the statement inserts its own data offers.
//
// The assertions that read product source check that the engine is shared
// rather than copied and that the application hands the tutorial its page:
// both are properties of how the files are wired, which no run observes.
//
// Run: node tests/js/smoke_workbench_tutorial.js
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchTutorial = require(path.join(ROOT, 'app', 'workbench-tutorial.js'));
const TutorialEngine = require(path.join(ROOT, 'app', 'tutorial-engine.js'));
const ScannerTutorial = require(path.join(ROOT, 'extension', 'shared', 'tutorial.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}

const CHAPTERS = WorkbenchTutorial.CHAPTERS;
const COPY = WorkbenchCopy.tutorial;

// ---- Chapters ----

check('six chapters ship, in the order the audit is worked in',
	CHAPTERS.map(chapter => chapter.id).join(',') === 'setup,answer,finding,report,generate,statement',
	CHAPTERS.map(chapter => chapter.id).join(','));
check('every chapter has a title and at least two steps',
	CHAPTERS.every(chapter => chapter.title && Array.isArray(chapter.steps) && chapter.steps.length >= 2));
const stepIds = CHAPTERS.flatMap(chapter => chapter.steps.map(step => `${chapter.id}:${step.id}`));
check('every step id is unique', new Set(stepIds).size === stepIds.length);
check('every step carries its heading and instruction',
	CHAPTERS.every(chapter => chapter.steps.every(step => !!step.heading && !!step.instruction)));
check('every action step carries the label of the control it offers',
	CHAPTERS.flatMap(chapter => chapter.steps).filter(step => step.action).every(step => !!step.action.label));

// ---- Every target is a control some source emits ----

const SOURCES = new Map([['index.html', 'index.html'], ['script.js', 'app/script.js'], ['workbench-generate.js', 'app/workbench-generate.js']]
	.map(([owner, file]) => [owner, fs.readFileSync(path.join(ROOT, file), 'utf8')]));

// A selector's parts: '#fs-phase2 .add-finding-btn' is an id the page carries
// and a class a renderer emits. Markup is matched on the attribute that
// carries the name; a script on the name as a string literal, whichever way
// it reaches the element. Neither match depends on formatting.
function emits(source, token, markup) {
	if (token.startsWith('[')) return source.includes(token.slice(1, -1));
	const name = token.slice(1);
	if (markup) {
		return token.startsWith('#')
			? new RegExp(`\\bid="${name}"`).test(source)
			: new RegExp(`class="[^"]*\\b${name}\\b`).test(source);
	}
	return new RegExp(`['"\`][^'"\`]*\\b${name}\\b`).test(source);
}

// The ids and classes a selector names, without its combinators and
// pseudo-classes, and each attribute it names with the value it asks for:
// '[data-act="statement-copy"]' is the attribute written with that value.
const selectorNames = selector => (selector.replace(/\[[^\]]*\]/g, ' ').match(/[#.][A-Za-z][\w-]*/g) || [])
	.concat(selector.match(/\[[\w-]+="[^"]*"\]/g) || []);

CHAPTERS.forEach(chapter => {
	chapter.steps.filter(step => step.target).forEach(step => {
		const { selector, owner } = step.target;
		const tokens = selectorNames(selector);
		check(`${chapter.id}/${step.id} names an owning source that exists`, SOURCES.has(owner), owner);
		const source = SOURCES.get(owner) || '';
		const page = SOURCES.get('index.html');
		const missing = tokens.filter(token => !emits(source, token, owner === 'index.html') && !emits(page, token, true));
		check(`${chapter.id}/${step.id} outlines a control ${owner} emits`, missing.length === 0, missing.join(' '));
		for (let via = step.via; via; via = via.via) {
			const viaSource = SOURCES.get(via.owner) || '';
			check(`${chapter.id}/${step.id} names a stand-in owning source that exists (${via.selector})`, SOURCES.has(via.owner), via.owner);
			const viaMissing = selectorNames(via.selector).filter(token => !emits(viaSource, token, via.owner === 'index.html') && !emits(page, token, true));
			check(`${chapter.id}/${step.id} stands in with a control ${via.owner} emits (${via.selector})`, viaMissing.length === 0, viaMissing.join(' '));
		}
	});
});
// A chain of stand-ins, innermost first: the More formats summary while its
// list is closed, then the Final report toggle while the section is closed.
const viaChain = step => {
	const out = [];
	for (let via = step.via; via; via = via.via) out.push(via.selector);
	return out.join('>');
};
check('a closed record stands in with its own control; an unanswered check\'s report detail with its answers, and a closed one with its toggle, then the answers; the Tools button for All audits and Import Scanner findings; the Final report buttons with its toggle; a More formats entry with the More formats summary, then the Final report toggle',
	CHAPTERS.flatMap(chapter => chapter.steps).filter(step => step.via).map(step => `${step.id}:${viaChain(step)}`).join(',')
	=== ['page-method:#fs-details .method-record', 'all-audits:#tools-btn', 'scanner-import:#tools-btn',
		'show-detail:#fs-phase2 .checklist-options',
		'describe-failure:#fs-phase2 .add-details-btn>#fs-phase2 .checklist-options',
		'omit-follow-up:#tools-btn', 'retest-example:#tools-btn',
		'review:.generate-report-panel .generate-report-action>#fs-summary .legend-toggle',
		...['generate', 'own-template', 'suggest-choices'].map(id => `${id}:#fs-summary .legend-toggle`),
		'other-formats:.generate-report-panel .generate-report-more > summary>#fs-summary .legend-toggle',
		'statement-inserts:#fs-statement .statement-fields'].join(','));
check('the review, generate and other-formats steps point at their buttons in Final report',
	['review', 'generate', 'own-template', 'suggest-choices', 'other-formats'].every(id => /^\.generate-report-panel /.test(CHAPTERS[3].steps.concat(CHAPTERS[4].steps).find(step => step.id === id).target.selector)));

check('the chapter that opens a section names a section the page carries',
	CHAPTERS.flatMap(chapter => chapter.steps).filter(step => step.action).every(step =>
		emits(SOURCES.get('index.html'), step.action.section, true)));

// ---- The Scanner hand-off ----

// Findings reach the Workbench from the Scanner through Import Scanner
// findings in Tools, so the tutorial teaches that control: a step outlines
// it, stood in for by the Tools button while the menu is closed, and on that
// step alone the import brings in the tutorial's sample export.
const scannerSteps = CHAPTERS.flatMap(chapter => chapter.steps.map(step => ({ chapter: chapter.id, step })))
	.filter(entry => entry.step.target && entry.step.target.selector === '#import-scanner-btn');
check('one step outlines Import Scanner findings, with the Tools button standing in while the menu is closed',
	scannerSteps.length === 1 && scannerSteps[0].step.via && scannerSteps[0].step.via.selector === '#tools-btn',
	JSON.stringify(scannerSteps.map(entry => `${entry.chapter}:${entry.step.id}`)));
// The visible labels as the page markup carries them, so the instruction
// follows a renamed control.
const markupLabel = pattern => ((SOURCES.get('index.html').match(pattern) || [])[1] || '').trim();
const toolsLabel = markupLabel(/class="header-tools-label">([^<]+)</);
const importScannerLabel = markupLabel(/id="import-scanner-btn"[\s\S]*?\bheader-tool-label">([^<]+)</);
check('the step names the control by its label in Tools',
	scannerSteps.length === 1 && toolsLabel && importScannerLabel
	&& scannerSteps[0].step.instruction.includes(toolsLabel) && scannerSteps[0].step.instruction.includes(importScannerLabel),
	`${toolsLabel} | ${importScannerLabel}`);
const practiceImports = CHAPTERS.flatMap((chapter, chapterIndex) => chapter.steps.map((step, index) =>
	({ id: `${chapter.id}:${step.id}`, offer: WorkbenchTutorial.practiceImportAt({ active: true, chapter: chapter.id, step: index, startedAt: '' }), chapterIndex })))
	.filter(entry => entry.offer);
check('only the Import Scanner findings step offers the practice import',
	practiceImports.length === 1 && scannerSteps.length === 1 && practiceImports[0].id === `${scannerSteps[0].chapter}:${scannerSteps[0].step.id}`,
	practiceImports.map(entry => entry.id).join(','));
check('the practice import\'s confirmation names the next tutorial action',
	practiceImports.length === 1
	&& practiceImports[0].offer.next === COPY.practiceImport.nextChapter(COPY.panel.next, practiceImports[0].chapterIndex + 2, CHAPTERS[practiceImports[0].chapterIndex + 1].title),
	practiceImports.length ? practiceImports[0].offer.next : '');
{
	const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
	const SampleBuilder = require(path.join(ROOT, 'tools', 'build-tutorial-sample.js'));
	const sample = practiceImports.length ? practiceImports[0].offer.scannerExport : null;
	check('the sample is a valid Scanner export', Boolean(sample) && ScannerExport.validateScannerExport(sample).length === 0,
		sample ? ScannerExport.validateScannerExport(sample).join(' ') : 'no sample');
	check('the sample holds the fixed session: two example.org pages and three findings',
		Boolean(sample) && sample.samplePages.length === 2 && sample.findings.length === 3
		&& sample.samplePages.every(page => /^https:\/\/www\.example\.org\//.test(page.url)));
	check('each offer is a fresh copy, so an import cannot change the sample',
		practiceImports.length === 1 && Object.is(sample, WorkbenchTutorial.practiceImportAt({ active: true, chapter: scannerSteps[0].chapter, step: CHAPTERS.find(chapter => chapter.id === scannerSteps[0].chapter).steps.indexOf(scannerSteps[0].step), startedAt: '' }).scannerExport) === false);
	check('the committed sample is what the Scanner\'s export builder makes today (if this fails, run node tools/build-tutorial-sample.js)',
		fs.readFileSync(SampleBuilder.OUTPUT, 'utf8') === SampleBuilder.build());
}

// ---- The statement chapter ----
// What the walk does with these targets on a real page – an insert drawn or
// not, the Word engine loaded or not – is proved in a browser
// (tests/js/smoke_workbench_tutorial_statement_browser.js).

const STATEMENT = CHAPTERS.find(chapter => chapter.id === 'statement');
const statementStep = id => STATEMENT.steps.find(step => step.id === id);
check('the statement chapter comes last, straight after Generate the report',
	CHAPTERS.indexOf(STATEMENT) === CHAPTERS.length - 1 && CHAPTERS[CHAPTERS.length - 2].id === 'generate');
check('the statement chapter opens the statement, then walks the inserts, the placeholders and each output, and ends on Start your own audit',
	STATEMENT.steps.map(step => step.id).join(',')
	=== 'open-statement,statement-inserts,statement-placeholders,statement-page,statement-html,statement-word,your-audit',
	STATEMENT.steps.map(step => step.id).join(','));
check('Start your own audit is the last step of the last chapter, and no other chapter carries it',
	stepIds.filter(id => /:your-audit$/.test(id)).join(',') === 'statement:your-audit'
	&& WorkbenchTutorial.walk.stepAt({ active: true, chapter: 'statement', step: STATEMENT.steps.length - 1 }).id === 'your-audit');
check('the last step outlines no control, so the finish button is the next action',
	statementStep('your-audit').target === null);
check('the first statement step opens the statement section itself',
	!!statementStep('open-statement').action && statementStep('open-statement').action.section === '#fs-statement'
	&& statementStep('open-statement').target.selector === '#fs-statement > legend .legend-toggle');
check('every other statement step points inside the statement section',
	STATEMENT.steps.filter(step => step.target && !step.action).every(step => /^#fs-statement /.test(step.target.selector)));
check('the inserts step points at an insert that shows, with the fields standing in while none does',
	/\.insert-example-slot:not\(\.is-hidden\) \.statement-insert-btn$/.test(statementStep('statement-inserts').target.selector)
	&& statementStep('statement-inserts').via.selector === '#fs-statement .statement-fields' && !statementStep('statement-inserts').via.via);
check('each output step points at its own button: the statement page, the HTML to copy and the Word statement',
	[['statement-page', 'statement-download'], ['statement-html', 'statement-copy'], ['statement-word', 'statement-word']]
		.every(([id, act]) => statementStep(id).target.selector === `#fs-statement [data-act="${act}"]`));
// Without the Word engine the Word button is not drawn, and a step whose
// control and every stand-in are out of sight is passed over; a stand-in
// would point the step at something else instead.
check('the Word statement step has no stand-in, so it is passed over where the Word engine is unavailable',
	!statementStep('statement-word').via);
check('the output steps name the buttons by their visible labels',
	statementStep('statement-page').instruction.includes(WorkbenchCopy.statement.downloadPage)
	&& statementStep('statement-html').instruction.includes(WorkbenchCopy.statement.copyHtml)
	&& statementStep('statement-word').instruction.includes(require(path.join(ROOT, 'app', 'workbench-generate.js')).COPY.statementActionLabel));
check('the answer step names the Could not test answer by its own label',
	COPY.chapters.answer.steps['answer-meanings'].instruction.includes(WorkbenchCopy.notTested.answerLabel));
check('no chapter runs past seven steps',
	CHAPTERS.every(chapter => chapter.steps.length <= 7),
	CHAPTERS.map(chapter => `${chapter.id}:${chapter.steps.length}`).join(' '));

// ---- One engine, two products ----

check('the Workbench tutorial is built on the shared engine, not a copy of it',
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-tutorial.js'), 'utf8').includes("require('./tutorial-engine.js')")
	&& typeof TutorialEngine.create === 'function');
check('the Scanner tutorial is built on the same engine',
	fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'tutorial.js'), 'utf8').includes("require('./tutorial-engine.js')")
	&& ScannerTutorial.CHAPTERS.length > 0);
check('the engine mirror the Scanner loads is byte-identical to the root file',
	fs.readFileSync(path.join(ROOT, 'app', 'tutorial-engine.js'), 'utf8')
	=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'tutorial-engine.js'), 'utf8'));

const walk = WorkbenchTutorial.walk;
const lastIndex = id => CHAPTERS.find(chapter => chapter.id === id).steps.length - 1;
const first = walk.start('2026-01-01T00:00:00.000Z');
check('a tutorial starts at the first step of the first chapter',
	first.chapter === 'setup' && first.step === 0);
check('next rolls into the next chapter at its first step',
	walk.next({ active: true, chapter: 'setup', step: lastIndex('setup') }).chapter === 'answer'
	&& walk.next({ active: true, chapter: 'setup', step: lastIndex('setup') }).step === 0);
check('back at the very first step does not move',
	walk.back(first).chapter === 'setup' && walk.back(first).step === 0);
// The shared engine still walks by chapter for the Scanner; the Workbench
// card offers the chapter list instead.
check('skipping a chapter lands on the next chapter',
	walk.skipChapter({ active: true, chapter: 'answer', step: 0 }).chapter === 'finding');
check('the last step of the last chapter finishes',
	walk.next({ active: true, chapter: 'statement', step: lastIndex('statement') }) === null
	&& walk.skipChapter({ active: true, chapter: 'statement', step: 0 }) === null);
check('a position from another build repairs rather than throwing',
	walk.clamp({ active: true, chapter: 'nothing-here', step: 99 }).chapter === 'setup'
	&& walk.clamp({ active: true, chapter: 'setup', step: 99 }).step === lastIndex('setup')
	&& walk.clamp(null) === null);
check('the step reading carries the position and the chapter',
	(() => {
		const position = walk.stepAt({ active: true, chapter: 'finding', step: 3 });
		return position.id === 'issue-queue' && position.chapterNumber === 3
			&& position.stepNumber === 4 && position.stepCount === 4 && position.chapterCount === 6
			&& position.last === false;
	})());
check('the last step reads as the last step',
	walk.stepAt({ active: true, chapter: 'statement', step: lastIndex('statement') }).last === true);
check('a step reading cannot mutate the chapter it came from', (() => {
	const position = walk.stepAt({ active: true, chapter: 'setup', step: 0 });
	position.heading = 'mutated';
	return CHAPTERS[0].steps[0].heading !== 'mutated';
})());

// ---- The isolation rule ----
// What the rule does to the stores is proved by driving the application
// (tests/js/smoke_workbench_tutorial_isolation.js); what is proved here is the
// one reading the application takes at boot.

function shelf(values) {
	const store = Object.assign({}, values);
	return {
		getItem: key => (key in store ? store[key] : null),
		setItem: (key, value) => { store[key] = String(value); },
		removeItem: key => { delete store[key]; },
	};
}

const idle = shelf({});
const running = shelf({ [WorkbenchTutorial.STATE_KEY]: JSON.stringify({ active: true, chapter: 'setup', step: 0 }) });
check('a page with no tutorial running does not practise', WorkbenchTutorial.practising(idle) === false);
check('a page that boots with a tutorial running practises', WorkbenchTutorial.practising(running) === true);
check('an unreadable position does not practise',
	WorkbenchTutorial.practising(shelf({ [WorkbenchTutorial.STATE_KEY]: '{oh no' })) === false);
check('a stopped position does not practise',
	WorkbenchTutorial.practising(shelf({ [WorkbenchTutorial.STATE_KEY]: JSON.stringify({ active: false }) })) === false);
check('the tutorial no longer offers an audit key of its own',
	!('storageKeyFor' in WorkbenchTutorial) && !('PRACTICE_KEYS' in WorkbenchTutorial));
check('the keys an earlier build stored practice under are listed for removal',
	WorkbenchTutorial.RETIRED_PRACTICE_KEYS.join(',') === 'a11yTutorialAudit,a11yTutorialGuided,a11yTutorialAuditBackup');

check('a fresh start is not a restart',
	WorkbenchTutorial.restartedPosition({ active: true, chapter: 'setup', step: 0 }) === null);
check('a reload mid-chapter restarts that chapter at its first step', (() => {
	const restarted = WorkbenchTutorial.restartedPosition({ active: true, chapter: 'finding', step: 2, startedAt: 'x' });
	return restarted && restarted.chapter === 'finding' && restarted.step === 0 && restarted.startedAt === 'x';
})());
check('a reload later in the first chapter restarts it too', (() => {
	const restarted = WorkbenchTutorial.restartedPosition({ active: true, chapter: 'setup', step: 2 });
	return restarted && restarted.chapter === 'setup' && restarted.step === 0;
})());
check('nothing running means nothing to restart', WorkbenchTutorial.restartedPosition(null) === null);

const scriptSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
check('the application hands the tutorial its page and nothing more',
	/WorkbenchTutorial\.init\(/.test(scriptSource));

// ---- The replay preference ----

check('Settings offers the tutorial until it is finished',
	WorkbenchTutorial.settingsActionLabel(shelf({})) === COPY.settingsAction
	&& WorkbenchTutorial.settingsActionLabel(shelf({ [WorkbenchTutorial.INVITE_KEY]: 'dismissed' })) === COPY.settingsAction);
check('a finished tutorial is offered as a replay',
	WorkbenchTutorial.settingsActionLabel(shelf({ [WorkbenchTutorial.INVITE_KEY]: 'done' })) === COPY.settingsReplayAction);

// ---- Copy ----

function stepCopy() {
	return CHAPTERS.flatMap(chapter => chapter.steps.map(step => ({ id: `${chapter.id}/${step.id}`, step })));
}
const SENTENCE_LIMIT = 30;
stepCopy().forEach(({ id, step }) => {
	const words = step.instruction.split(/\s+/).length;
	check(`${id} instructs in at most ${SENTENCE_LIMIT} words`, words <= SENTENCE_LIMIT, `${words} words`);
	check(`${id} ends its instruction with a full stop`, /[.]$/.test(step.instruction), step.instruction);
	check(`${id} heads the step without a trailing full stop`, /^[A-Z]/.test(step.heading) && !/[.]$/.test(step.heading), step.heading);
});
// Each of these steps asks for one thing: the sample page, the method
// record, the answer, the report detail and the description, and each part
// of generating the report, are separate steps.
check('adding a page, recording how pages were chosen, failing a check, opening its detail and describing it are separate steps',
	CHAPTERS[0].steps.map(step => step.id).join(',').includes('sample-pages,page-method')
	&& CHAPTERS[2].steps.map(step => step.id).slice(0, 3).join(',') === 'fail-check,show-detail,describe-failure',
	stepIds.join(','));
const allAuditsStep = CHAPTERS[0].steps[CHAPTERS[0].steps.length - 1];
check('the setup chapter ends on the header\'s All audits button, with Tools standing in for it in a narrow window, and names it',
	allAuditsStep.id === 'all-audits' && allAuditsStep.target.selector === '#all-audits-btn'
	&& !!allAuditsStep.via && allAuditsStep.via.selector === '#tools-btn' && !allAuditsStep.via.via
	&& COPY.chapters.setup.steps['all-audits'].instruction.includes(WorkbenchCopy.auditLibrary.allAudits));
check('generating the file, using a template and AI suggestions are separate steps',
	CHAPTERS[4].steps.map(step => step.id).slice(0, 3).join(',') === 'generate,own-template,suggest-choices');
check('no split step asks for the next one\'s action as well',
	!/WCAG-EM/.test(COPY.chapters.setup.steps['sample-pages'].instruction)
	&& !/template/.test(COPY.chapters.generate.steps.generate.instruction)
	&& !/Suggest choices/.test(COPY.chapters.generate.steps['own-template'].instruction)
	&& !COPY.chapters.finding.steps['fail-check'].instruction.includes(WorkbenchCopy.checklistActions.detailToggle));
const buttons = [COPY.panel.next, COPY.panel.exit, COPY.panel.finish, COPY.panel.chapters,
	COPY.panel.skipTutorial, COPY.panel.begin, COPY.practiceSite.link, COPY.settingsAction, COPY.settingsReplayAction, COPY.reopenAction];
check('every button reads as a verb and an object, with no trailing full stop',
	buttons.every(label => label && !/[.]$/.test(label) && /^[A-Z]/.test(label)), buttons.join(' | '));
check('the restart line names the chapter and says the practice was not kept',
	/\b3\b/.test(COPY.restarted(3, 'Record a failed check')) && COPY.restarted(3, 'Record a failed check').includes('Record a failed check'));
check('the import refusal names the control that exits the tutorial',
	COPY.importRefusedAction.endsWith(COPY.panel.exit));
check('the question pack refusal names the control that exits the tutorial',
	COPY.packApplyRefused.startsWith(COPY.panel.exit));
check('the All audits refusal names the control that exits the tutorial',
	COPY.allAuditsRefused.startsWith(COPY.panel.exit));
check('the organisation pack refusal names the control that exits the tutorial',
	COPY.teamPackRefused.startsWith(COPY.panel.exit));
check('the progress line puts the step before the chapter and spells the house dash',
	/^\D*2\D+3\D+1\D+6 – Set up a project$/.test(COPY.panel.progress(1, 6, 'Set up a project', 2, 3)), COPY.panel.progress(1, 6, 'Set up a project', 2, 3));
check('the progress line the renderer paints carries the chapter title',
	WorkbenchTutorial.progressLine(walk.stepAt({ active: true, chapter: 'report', step: 1 })) === COPY.panel.progress(4, 6, CHAPTERS[3].title, 2, CHAPTERS[3].steps.length));
check('the panel offers no way to skip a chapter', !('skip' in COPY.panel));
check('every step heading is unique, so no two steps read alike',
	new Set(stepCopy().map(entry => entry.step.heading)).size === stepCopy().length);
check('the panel offers no Go to', !('goTo' in COPY.panel));
check('no step carries a focus flag or a Go to name: every step moves focus the same way',
	stepCopy().every(entry => !('focus' in entry.step) && !('control' in entry.step)));
check('the tutorial opens on a welcome that names no control, before the first step that asks for anything',
	CHAPTERS[0].steps[0].welcome === true && CHAPTERS[0].steps[0].target === null
	&& CHAPTERS.flatMap(chapter => chapter.steps).filter(step => step.welcome).length === 1);
check('the last step alone offers the practice site',
	stepCopy().filter(entry => entry.step.practiceSite).map(entry => entry.id).join(',') === 'statement/your-audit');
check('no tutorial copy explains the design to the user',
	![...buttons, COPY.practiceSite.finished, COPY.exited, COPY.finished, COPY.exitedToAudits(WorkbenchCopy.auditLibrary.newAudit),
		COPY.finishedToAudits(WorkbenchCopy.auditLibrary.newAudit), COPY.allAuditsRefused, COPY.restarted(1, 'Set up a project'), COPY.packApplyRefused, COPY.teamPackRefused,
		WorkbenchCopy.clearAll.practice.message, WorkbenchCopy.clearAll.practice.toolDescription]
		.concat(stepCopy().flatMap(entry => [entry.step.instruction, entry.step.instructionFromAudits].filter(Boolean)))
		.some(text => /\bbecause\b|\bso that\b|\bnever silently\b/i.test(text)));

// ---- The practice audit's own organisation ----
// A practising page with no organisation wording of its own still offers the
// statement's inserts, so the inserts step outlines a real Insert button
// rather than falling back to the fields.

function practiceInsertsCheck(done) {
	const { VirtualConsole } = require('jsdom');
	const { bootWorkbench } = require('./helpers/boot-workbench');
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (/Not implemented: navigation/.test(String(error && error.message))) return;
		console.error('JSDOM ERROR:', (error && error.stack) || error);
	});
	const page = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			win.localStorage.setItem(WorkbenchTutorial.STATE_KEY,
				JSON.stringify({ active: true, chapter: 'statement', step: 1, startedAt: '2026-08-14T00:00:00.000Z' }));
		},
	});
	setTimeout(() => {
		const outlined = [...page.document.querySelectorAll(statementStep('statement-inserts').target.selector)];
		check('a practising page with no organisation wording of its own offers the statement inserts the inserts step outlines',
			outlined.length > 0 && outlined.some(button => button.dataset.statementTarget === 'organisationName'),
			outlined.map(button => button.dataset.statementTarget).join(','));
		page.close();
		done();
	}, 250);
}

async function practiceRetestCheck() {
	const { bootWorkbench } = require('./helpers/boot-workbench');
	const stored = JSON.stringify({ projectDetails: { 'project-title': 'Ongoing audit' }, checklist: {}, findings: [] });
	const page = bootWorkbench({
		beforeScripts(win) {
			win.TextEncoder = TextEncoder;
			win.TextDecoder = TextDecoder;
			win.localStorage.setItem('a11yAuditData', stored);
			win.localStorage.setItem(WorkbenchTutorial.STATE_KEY, JSON.stringify({ active: true, chapter: 'report', step: 0 }));
		},
	});
	try {
		const { document, window } = page;
		const step = CHAPTERS.find(chapter => chapter.id === 'report').steps.findIndex(item => item.practiceRetest);
		for (let count = 0; count < step; count++) document.getElementById('workbench-tutorial-next').click();
		document.getElementById('start-retest-btn').click();
		const dialog = document.querySelector('.open-file-dialog');
		const sample = dialog.querySelector('[data-act="practice-baseline"]');
		check('retest practice offers only the built-in baseline', !!sample && !dialog.querySelector('[data-act="choose"]'));
		sample?.click();
		const compareButton = await new Promise(resolve => {
			const observer = new window.MutationObserver(() => {
				const button = dialog.querySelector('[data-act="practice-compare"]');
				if (button) { observer.disconnect(); resolve(button); }
			});
			observer.observe(dialog, { childList: true, subtree: true });
			setTimeout(() => { observer.disconnect(); resolve(null); }, 500);
		});
		check('the sample goes through file recognition and can start the comparison', !!compareButton);
		compareButton?.click();
		check('the comparison shows each issue status and leaves the stored audit untouched',
			dialog.querySelectorAll('.open-file-found li').length === 4 && window.localStorage.getItem('a11yAuditData') === stored);
		const offer = WorkbenchTutorial.practiceRetestSample(window.WorkbenchAuditSchema, window.FettleReportDocument);
		check('the sample distinguishes a fixed, open, new and unverified check',
			Object.values(offer.compare(offer.baseline).counts).every(count => count === 1));
	} finally {
		page.close();
	}
}

function practicePackCheck() {
	const { bootWorkbench } = require('./helpers/boot-workbench');
	const packStep = CHAPTERS.find(chapter => chapter.id === 'generate').steps.findIndex(step => step.examplePack);
	for (const workingWith of ['alone', 'team']) {
		const page = bootWorkbench({
			beforeScripts(win) {
				win.localStorage.setItem('a11yWorkingWith', workingWith);
				win.localStorage.setItem(WorkbenchTutorial.STATE_KEY, JSON.stringify({ active: true, chapter: 'generate', step: 0 }));
			},
		});
		try {
			const next = page.document.getElementById('workbench-tutorial-next');
			for (let count = 0; count < packStep; count++) next.click();
			const preview = page.document.querySelector('.tutorial-pack-preview');
			check(`the sample pack is visible only in team practice (${workingWith})`,
				preview.hidden === (workingWith === 'alone') && !!preview.querySelector('select'));
		} finally {
			page.close();
		}
	}
}

practiceInsertsCheck(async () => {
	try { await practiceRetestCheck(); } catch (error) { check('the practice retest opens in the tutorial', false, error.stack); }
	try { practicePackCheck(); } catch (error) { check('the practice pack opens for a team', false, error.stack); }
	if (failures) console.error(`\n${failures} Workbench tutorial check(s) failed.`);
	else console.log('\nAll Workbench tutorial checks passed');
	process.exit(failures ? 1 : 0);
});
