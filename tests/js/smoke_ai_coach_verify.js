// Focused smoke for the Testing coach's pure module, workbench-coach.js,
// required directly in Node with no page and no globals.
//
// Every note in a coach reply passes the verification rules before anything
// renders, and a note that fails one is dropped whole and counted by the
// rule it failed. The curated mode keeps a note only when it cites a curated
// entry the request sent, for a criterion the check maps; the WCAG sources
// mode keeps an exception, scope or related note only when it quotes, word
// for word, a passage the request sent. Every mode refuses a kind outside
// the schema, a message that does not open "Check" or states a verdict, and
// a grounding other than the mode the request was built for. A field the
// auditor's settings keep out of the request offers no jump. The request's
// values carry the grounding of their own mode alone.
//
// Run: node tests/js/smoke_ai_coach_verify.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchCoach = require(path.join(ROOT, 'app', 'workbench-coach.js'));
const WcagExceptions = require(path.join(ROOT, 'app', 'wcag-exceptions.js'));
const WorkbenchWcagRetrieval = require(path.join(ROOT, 'app', 'workbench-wcag-retrieval.js'));
const WcagSources = require(path.join(ROOT, WorkbenchWcagRetrieval.SNAPSHOT_SCRIPT));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const VALID_MESSAGE = 'Check whether the banner images are purely decorative before recording them.';
const REPORT = 'Images on the home page carry no text alternative.';

function note(overrides = {}) {
	return Object.assign({
		kind: 'possible-exception',
		criterion: '1.1.1',
		grounding: 'curated',
		exception_id: '1.1.1-decoration',
		evidence_quote: '',
		source: '',
		message: VALID_MESSAGE,
		field: 'reportText',
	}, overrides);
}

// One verification with its own drop counter, as the page binds it.
function run(notes, context, mode, extra = {}) {
	const drops = Object.create(null);
	const result = WorkbenchCoach.verify({ notes }, context, mode, Object.assign({
		exceptions: WcagExceptions,
		retrieval: WorkbenchWcagRetrieval,
		settings: {},
		onDrop: rule => { drops[rule] = (drops[rule] || 0) + 1; },
	}, extra));
	return { notes: result ? result.notes : [], drops };
}

const check111 = {
	questionText: 'Do images that convey information have a text alternative?',
	answerState: 'fail',
	mappedCriteria: ['1.1.1'],
	component: 'Home page banner',
	observed: '',
	impact: '',
	reportText: REPORT,
	screenshotPresent: false,
	findingDescriptions: ['Image element has no alt attribute'],
};

console.log('Testing coach module – loads without a page');
check('the module loads in Node without a document or window',
	typeof WorkbenchCoach.verify === 'function' && typeof globalThis.document === 'undefined');
check('the system text names the grounding mode it was built for',
	WorkbenchCoach.system('curated').includes('Grounding mode: curated.')
	&& WorkbenchCoach.system('wcag-sources').includes('Grounding mode: wcag-sources.')
	&& WorkbenchCoach.system('model').includes('Grounding mode: model.'));

console.log('Testing coach module – request values');
const curatedValues = WorkbenchCoach.contextValues(check111, 'curated', { exceptions: WcagExceptions, retrieval: WorkbenchWcagRetrieval, sources: WcagSources });
check('the curated mode sends the curated entries for the mapped criteria alone, and no passages',
	curatedValues.groundingEntries.length > 0
	&& curatedValues.groundingEntries.every(entry => entry.criterion === '1.1.1')
	&& curatedValues.wcagPassages.length === 0,
	JSON.stringify(curatedValues.groundingEntries.map(entry => entry.id)));
const sourcesValues = WorkbenchCoach.contextValues(check111, 'wcag-sources', { exceptions: WcagExceptions, retrieval: WorkbenchWcagRetrieval, sources: WcagSources });
check('the WCAG sources mode sends passages and no curated entries',
	sourcesValues.wcagPassages.length > 0 && sourcesValues.groundingEntries.length === 0);
const modelValues = WorkbenchCoach.contextValues(check111, 'model', { exceptions: WcagExceptions, retrieval: WorkbenchWcagRetrieval, sources: WcagSources });
check('the model mode sends neither', modelValues.wcagPassages.length === 0 && modelValues.groundingEntries.length === 0);
check('a note’s criterion link is the curated entry’s own source, or the criterion in WCAG 2.2',
	WorkbenchCoach.criterionUrl('1.1.1', { source: 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html' }, WcagExceptions) === 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html'
	&& WorkbenchCoach.criterionUrl('1.1.1', null, WcagExceptions) === `${WcagExceptions.WCAG.url}#${WcagExceptions.CRITERIA['1.1.1'].slug}`
	&& WorkbenchCoach.criterionUrl('1.1.1', null, null) === ''
	&& WorkbenchCoach.criterionUrl('9.9.9', null, WcagExceptions) === '');
check('the WCAG sources mode without loaded sources sends no passages',
	WorkbenchCoach.contextValues(check111, 'wcag-sources', { retrieval: WorkbenchWcagRetrieval, sources: null }).wcagPassages.length === 0);

console.log('Testing coach module – passages chosen elsewhere');
const chosen = WorkbenchCoach.passages(WorkbenchWcagRetrieval, WcagSources, ['1.1.1'], { questionText: check111.questionText, reportText: REPORT, component: check111.component });
check('the passages a page chooses are the ones the module itself would send',
	JSON.stringify(chosen) === JSON.stringify(sourcesValues.wcagPassages));
const handed = WorkbenchCoach.contextValues(check111, 'wcag-sources', { passages: chosen });
check('passages handed in are sent as given, with no sources loaded here',
	JSON.stringify(handed.wcagPassages) === JSON.stringify(chosen));
const tampered = WorkbenchCoach.passagesFrom([
	chosen[0],
	chosen[0],
	{ id: 'https://example.test/page', section: 'x', kind: 'normative', text: 'Not a passage.' },
	{ id: 'wcag22/1.1.1/note', section: 'x', kind: 'audit', text: 'A kind outside the two.' },
	{ id: 'wcag22/1.1.1/blank', section: 'x', kind: 'informative', text: '   ' },
	{ id: 'wcag22/1.1.1/extra', section: 'x', kind: 'informative', text: 'Kept text.', criterion: 'not-a-criterion', usedBy: ['1.1.1', 'bad'], answer: 'pass' },
	'a string',
]);
check('passages handed in keep only a WCAG sources id, a known kind and some text, once each',
	tampered.length === 2 && tampered[0].id === chosen[0].id && tampered[1].id === 'wcag22/1.1.1/extra',
	JSON.stringify(tampered.map(passage => passage.id)));
check('a passage handed in carries no field outside the passage shape',
	!('answer' in tampered[1]) && !('criterion' in tampered[1]) && JSON.stringify(tampered[1].usedBy) === '["1.1.1"]');
check('passages handed in are held to the character budget',
	WorkbenchCoach.passagesFrom(chosen, chosen[0].text.length).length === 1
	&& WorkbenchCoach.passagesFrom('not a list').length === 0);
check('passages handed in are cleaned of hidden characters like any other text',
	WorkbenchCoach.passagesFrom([{ id: 'wcag22/1.1.1/x', section: '', kind: 'informative', text: 'Plain​ words⁠ here.' }])[0].text === 'Plain words here.');
const scannerEntry = require(path.join(ROOT, 'app', 'fettle-ai.js')).featureById('scanner-testing-coach');
const scannerValues = WorkbenchCoach.contextValues(Object.assign({}, check111, { questionText: 'x'.repeat(2000) }), 'curated', { feature: 'scanner-testing-coach', exceptions: WcagExceptions });
check('a caller naming its own manifest entry gets that entry’s caps',
	!!scannerEntry && scannerValues.questionText.length === scannerEntry.cap.charsPerItem);
const scannerJump = run([note({ kind: 'missing-evidence', exception_id: '', field: 'component' })], Object.assign({}, curatedValues, { component: '' }), 'curated', { feature: 'scanner-testing-coach' });
check('under the Scanner’s entry a note offers no jump to a field a Scanner check does not carry',
	scannerJump.notes.length === 0 || scannerJump.notes[0].field === null, JSON.stringify(scannerJump));

console.log('Testing coach module – curated mode');
const curatedContext = Object.assign({}, curatedValues);
let outcome = run([note()], curatedContext, 'curated');
check('a note citing a curated entry that was sent is kept, with unused values as null',
	outcome.notes.length === 1
	&& outcome.notes[0].exception_id === '1.1.1-decoration'
	&& outcome.notes[0].evidence_quote === null
	&& outcome.notes[0].source === null
	&& outcome.notes[0].field === 'reportText'
	&& Object.keys(outcome.drops).length === 0,
	JSON.stringify(outcome));
outcome = run([note({ kind: 'definite-failure' })], curatedContext, 'curated');
check('a kind outside the schema is refused and counted', outcome.notes.length === 0 && outcome.drops.schema === 1, JSON.stringify(outcome.drops));
outcome = run([note({ field: 'pageAddress' })], curatedContext, 'curated');
check('a field outside the schema is refused and counted', outcome.notes.length === 0 && outcome.drops.schema === 1, JSON.stringify(outcome.drops));
outcome = run([note({ exception_id: '1.1.1-invented' })], curatedContext, 'curated');
check('an invented exception id is dropped and counted', outcome.notes.length === 0 && outcome.drops['exception-unknown'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ kind: 'scope-question' })], curatedContext, 'curated');
check('a scope question citing an exception entry is dropped', outcome.notes.length === 0 && outcome.drops['exception-kind'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ exception_id: '1.4.3-logotype', criterion: '1.4.3' })], curatedContext, 'curated');
check('an entry the request did not send is dropped', outcome.notes.length === 0 && outcome.drops['exception-not-sent'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ exception_id: '' })], curatedContext, 'curated');
check('an exception note that cites no entry is dropped', outcome.notes.length === 0 && outcome.drops['exception-missing'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ message: 'Consider whether the banner images are decorative.' })], curatedContext, 'curated');
check('a message that does not open "Check" is dropped', outcome.notes.length === 0 && outcome.drops['message-opening'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ message: 'Check the banner images again – the answer should be pass.' })], curatedContext, 'curated');
check('a message that states a verdict is dropped', outcome.notes.length === 0 && outcome.drops.verdict === 1, JSON.stringify(outcome.drops));
outcome = run([note({ grounding: 'model' })], curatedContext, 'curated');
check('a grounding other than the request mode is dropped', outcome.notes.length === 0 && outcome.drops['grounding-mode'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ kind: 'answer-wording-disagree', exception_id: '', evidence_quote: 'carry no text alternative', field: '' })], curatedContext, 'curated');
check('a disagreement quoting the report wording word for word is kept', outcome.notes.length === 1 && outcome.notes[0].evidence_quote === 'carry no text alternative', JSON.stringify(outcome));
outcome = run([note({ kind: 'answer-wording-disagree', exception_id: '', evidence_quote: 'carry a short text alternative', field: '' })], curatedContext, 'curated');
check('a disagreement quoting words the report does not hold is dropped', outcome.notes.length === 0 && outcome.drops['quote-not-found'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ kind: 'missing-evidence', exception_id: '', field: 'component' })], curatedContext, 'curated');
check('a missing-evidence note naming a filled field is dropped', outcome.notes.length === 0 && outcome.drops['field-filled'] === 1, JSON.stringify(outcome.drops));
outcome = run([note({ kind: 'missing-evidence', exception_id: '', field: 'screenshot' })], curatedContext, 'curated');
check('a missing-evidence note naming an absent screenshot is kept', outcome.notes.length === 1 && outcome.notes[0].field === 'screenshot', JSON.stringify(outcome));
// The manifest declares no page-scope field for the coach, so the request
// can never carry one.
outcome = run([note({ field: 'pages' })], curatedContext, 'curated');
check('a field the request could not carry offers no jump', outcome.notes.length === 1 && outcome.notes[0].field === null, JSON.stringify(outcome));
outcome = run([note(), note(), note({ exception_id: '1.1.1-captcha', kind: 'related-consideration' }), note({ exception_id: '1.1.1-sensory-experience' }), note({ exception_id: '1.1.1-test-or-exercise' })], curatedContext, 'curated');
check('a repeated note collapses to the first and at most three notes survive',
	outcome.notes.length === 3 && outcome.drops.duplicate === 1 && outcome.drops['over-limit'] === 1, JSON.stringify(outcome.drops));
outcome = run([note()], curatedContext, 'curated', { exceptions: null });
check('without the curated list a cited entry cannot resolve and the note is dropped', outcome.notes.length === 0 && outcome.drops['exception-unknown'] === 1, JSON.stringify(outcome.drops));
check('a reply with no notes verifies to nothing', WorkbenchCoach.verify({ notes: [] }, curatedContext, 'curated', {}) === null
	&& WorkbenchCoach.verify(null, curatedContext, 'curated', {}) === null);

console.log('Testing coach module – WCAG sources mode');
const sourcesContext = Object.assign({}, sourcesValues);
const scPassage = sourcesContext.wcagPassages.find(passage => passage.id === 'wcag22/1.1.1/sc');
const related = sourcesContext.wcagPassages.find(passage => passage.criterion && passage.criterion !== '1.1.1');
check('the passages sent include the criterion\'s own text', !!scPassage);
const QUOTE = 'has a text alternative that serves the equivalent purpose';
check('the quote used below is in that passage', !!scPassage && scPassage.text.includes(QUOTE));
const sourced = overrides => note(Object.assign({ grounding: 'wcag-sources', exception_id: '', evidence_quote: QUOTE, source: 'wcag22/1.1.1/sc' }, overrides));
outcome = run([sourced()], sourcesContext, 'wcag-sources');
check('a note quoting a passage that was sent, word for word, is kept',
	outcome.notes.length === 1 && outcome.notes[0].source === 'wcag22/1.1.1/sc' && outcome.notes[0].evidence_quote === QUOTE,
	JSON.stringify(outcome));
outcome = run([sourced({ evidence_quote: 'Decorative images never need a text alternative of any kind.' })], sourcesContext, 'wcag-sources');
check('a note quoting words the passage does not hold is dropped and counted', outcome.notes.length === 0 && outcome.drops['quote-not-found'] === 1, JSON.stringify(outcome.drops));
outcome = run([sourced({ source: 'wcag22/2.1.1/sc' })], sourcesContext, 'wcag-sources');
check('a note naming a passage that was not sent is dropped', outcome.notes.length === 0 && outcome.drops['source-unknown'] === 1, JSON.stringify(outcome.drops));
outcome = run([sourced({ source: '', evidence_quote: '' })], sourcesContext, 'wcag-sources');
check('an exception note that names no passage is dropped', outcome.notes.length === 0 && outcome.drops['source-missing'] === 1, JSON.stringify(outcome.drops));
outcome = run([sourced({ criterion: '2.1.1' })], sourcesContext, 'wcag-sources');
check('a criterion that is neither the check\'s nor the quoted passage\'s is dropped', outcome.notes.length === 0 && outcome.drops['criterion-unmapped'] === 1, JSON.stringify(outcome.drops));
if (related) {
	const words = related.text.split(/\s+/).slice(0, 6).join(' ');
	outcome = run([sourced({ kind: 'related-consideration', criterion: related.criterion, source: related.id, evidence_quote: words })], sourcesContext, 'wcag-sources');
	check('a related criterion is reachable through a passage that was sent for the check', outcome.notes.length === 1 && outcome.notes[0].criterion === related.criterion, JSON.stringify(outcome));
}
outcome = run([sourced()], sourcesContext, 'wcag-sources', { retrieval: null });
check('without the retrieval module no quote is found and the note is dropped', outcome.notes.length === 0 && outcome.drops['quote-not-found'] === 1, JSON.stringify(outcome.drops));

console.log('Testing coach module – load order');
// The page loads the module as a global before script.js reads it; the
// order is a property of index.html markup that no Node require observes.
const markup = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const at = name => markup.indexOf(`<script src="app/${name}"></script>`);
check('index.html loads workbench-coach.js after its dependencies and before script.js',
	at('workbench-coach.js') > at('fettle-ai.js') && at('fettle-ai.js') !== -1
	&& at('workbench-coach.js') > at('wcag-exceptions.js')
	&& at('workbench-coach.js') > at('workbench-wcag-retrieval.js')
	&& at('workbench-coach.js') < at('script.js'));

if (failures) {
	console.error(`\n${failures} Testing coach module check(s) failed`);
	process.exit(1);
}
console.log('\nAll Testing coach module checks passed');
process.exit(0);
