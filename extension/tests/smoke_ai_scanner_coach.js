/* Focused smoke for the Testing coach pass on a Scanner guided check.

   The Scanner asks the shared coach module (shared/workbench-coach.js, a
   byte-identical mirror of the Workbench's) about one check under its own
   manifest entry, scanner-testing-coach. The worker reads the check from the
   session; the panel, where the WCAG 2.2 sources load, chooses the passages
   for the WCAG sources mode and hands them over.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - a Scanner answer read the way the coach reads a Workbench answer;
     - the golden context for each grounding mode, and nothing the manifest
       does not declare;
     - passages handed in are held to the passage shape, and none at all runs
       the WCAG sources mode on the curated list, saying so;
     - every note passes the shared verification, and one that fails is
       dropped whole;
     - refusals reach the service not at all;
     - the worker reads no page and writes nothing for the pass.

   Run: node extension/tests/smoke_ai_scanner_coach.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const WorkbenchCoach = require(path.join(ROOT, 'shared', 'workbench-coach.js'));
const WcagExceptions = require(path.join(ROOT, 'shared', 'wcag-exceptions.js'));
const Retrieval = require(path.join(ROOT, 'shared', 'workbench-wcag-retrieval.js'));
const WcagSources = require(path.join(ROOT, 'vendor', 'wcag-sources.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.TESTING_COACH;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

function configFor(preferences) {
	return FettleAi.resolveConfig({
		preferences: Object.assign({
			enabled: true,
			coach: true,
			baseUrl: 'http://127.0.0.1:1/v1',
			model: 'test-model',
			features: { [FEATURE]: true },
		}, preferences || {}),
		sessionConfig: { apiKey: 'test-key', keyOrigin: 'http://127.0.0.1:1', source: 'settings' },
	});
}

function clientFor(mock) {
	return FettleAi.createClient({
		baseUrl: mock.url,
		apiKey: 'test-key',
		model: 'test-model',
		fetchImpl: (url, init) => fetch(url, init),
		maxRetries: 0,
	});
}

function answer(value) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] } };
}

const REPORT = 'Every image on the sample had a text alternative that described it.';
const CHECK = {
	questionText: 'Do all images that convey information have a text alternative?',
	answerState: 'pass',
	mappedCriteria: ['1.1.1'],
	reportText: REPORT,
	screenshotPresent: false,
	findingDescriptions: ['Images must have alternative text'],
};
const ENTRY = WcagExceptions.forCriteria(['1.1.1']).find(item => item.kind === 'exception' || item.kind === 'condition');
const CURATED_NOTE = {
	kind: 'possible-exception', criterion: '1.1.1', grounding: 'curated', exception_id: ENTRY.id,
	evidence_quote: '', source: '', message: 'Check whether any of these images are decorative and could carry empty alt text.', field: 'reportText',
};
const MISSING_SCREENSHOT = {
	kind: 'missing-evidence', criterion: '1.1.1', grounding: 'curated', exception_id: '',
	evidence_quote: '', source: '', message: 'Check whether a screenshot shows the images you assessed.', field: 'screenshot',
};

async function pass(mock, config, extra) {
	return ScannerAiScanner.coachCheck(Object.assign({ client: clientFor(mock), config, check: CHECK }, extra || {}));
}

(async function main() {
	console.log('Testing coach pass on a Scanner check');

	// ---- 1. A Scanner answer as the coach reads it -------------------------
	{
		const state = ScannerAiScanner.coachAnswerState;
		check('the answer that records a failure reads as fail', state('no', 'no') === 'fail' && state('yes', 'yes') === 'fail');
		check('the other answer reads as pass', state('yes', 'no') === 'pass' && state('no', 'yes') === 'pass');
		check('N/A, not tested and no answer stay as they are',
			state('na', 'no') === 'na' && state('untested', 'no') === 'untested' && state('', 'no') === 'unanswered' && state(undefined, 'no') === 'unanswered');
	}

	// ---- 2. The manifest entry ---------------------------------------------
	{
		const entry = FettleAi.featureById(FEATURE);
		check('the pass has its own Scanner entry in the coach family',
			!!entry && entry.product === 'scanner' && entry.family === 'coach' && entry.built !== false);
		check('the entry sends no page content, no pixels and no addresses',
			entry.sendsPageContent === false && entry.sendsPixels === false && entry.sendsUrls === false);
		check('the entry declares none of the Workbench failure fields a Scanner answer does not hold',
			['component', 'observed', 'impact', 'pageScopeCount'].every(field => entry.sends.indexOf(field) === -1));
		check('the pass is off until the coach and its own switch are both on',
			!FettleAi.featureEnabled(configFor({ coach: false }), FEATURE)
			&& !FettleAi.featureEnabled(configFor({ features: {} }), FEATURE)
			&& FettleAi.featureEnabled(configFor(), FEATURE));
	}

	// ---- 3. The curated mode -----------------------------------------------
	{
		const mock = await startMockAi({ completions: answer({ notes: [CURATED_NOTE, MISSING_SCREENSHOT] }) });
		const config = configFor({ coachGrounding: 'curated' });
		const result = await pass(mock, config);
		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the reply is held to the shared coach schema',
			body.response_format.json_schema.name === FEATURE
			&& JSON.stringify(body.response_format.json_schema.schema) === JSON.stringify(WorkbenchCoach.SCHEMA));
		const system = String(body.messages[0].content);
		const user = String(body.messages[1].content);
		check('the task is the shared coach task for the curated mode',
			system.startsWith(FettleAi.PROMPT_PREAMBLE) && system.includes(WorkbenchCoach.system('curated')));
		check('the user message carries fenced data alone', user.indexOf('AUDIT-DATA') !== -1 && !user.includes(WorkbenchCoach.TASK[0].slice(0, 40)));
		const built = ScannerAiScanner.buildCoachContext(CHECK, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1), Object.keys(built.context).join(', '));
		check('the curated entries travel for the mapped criterion, and no passages',
			built.context.groundingEntries.length > 0 && built.context.groundingEntries.every(item => item.criterion === '1.1.1')
			&& !('wcagPassages' in built.context));
		check('an empty field does not travel, and a false screenshot does',
			built.context.screenshotPresent === false && !('component' in built.context));
		check('the rule for what travels is the shared client’s',
			FettleAi.contextValueCarries(false) && FettleAi.contextValueCarries(0)
			&& !FettleAi.contextValueCarries('  ') && !FettleAi.contextValueCarries([]) && !FettleAi.contextValueCarries(null));
		check('the request carries this feature’s own length limit and temperature',
			body.max_tokens === ScannerAiScanner.BUDGETS[FEATURE].maxTokens && body.temperature === ScannerAiScanner.BUDGETS[FEATURE].temperature);
		check('the pass returns the notes that passed verification',
			result.ok === true && result.notes.length === 2 && result.mode === 'curated' && result.fallback === false, JSON.stringify(result));
		check('a verified note keeps its citation and its field',
			result.notes[0].exception_id === ENTRY.id && result.notes[0].field === 'reportText' && result.notes[1].field === 'screenshot');
		check('no page address and no screenshot travel',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 4. A note that fails a rule is dropped whole ----------------------
	{
		const bad = [
			Object.assign({}, CURATED_NOTE, { exception_id: '1.1.1-invented' }),
			Object.assign({}, CURATED_NOTE, { message: 'Check this one again – the answer should be fail.' }),
			Object.assign({}, MISSING_SCREENSHOT, { field: 'component' }),
		];
		const mock = await startMockAi({ completions: answer({ notes: bad }) });
		const drops = [];
		const result = await pass(mock, configFor({ coachGrounding: 'curated' }), { onDrop: rule => drops.push(rule) });
		check('notes that fail verification never reach the panel', result.ok === true && result.notes.length === 0, JSON.stringify(result));
		check('every dropped note is heard by its rule', drops.length === 3, drops.join(', '));
		await mock.close();
	}

	// ---- 5. The WCAG sources mode: passages from the panel ------------------
	{
		const chosen = WorkbenchCoach.passages(Retrieval, WcagSources, CHECK.mappedCriteria, CHECK);
		const sc = chosen.find(item => item.id === 'wcag22/1.1.1/sc');
		const quote = 'has a text alternative that serves the equivalent purpose';
		const note = {
			kind: 'possible-exception', criterion: '1.1.1', grounding: 'wcag-sources', exception_id: '',
			evidence_quote: quote, source: 'wcag22/1.1.1/sc', message: 'Check whether each image’s text serves the same purpose as the image.', field: '',
		};
		const mock = await startMockAi({ completions: answer({ notes: [note] }) });
		const config = configFor();
		check('the default grounding is the WCAG 2.2 sources', FettleAi.coachGroundingFor(config.coachGrounding) === 'wcag-sources');
		const tampered = chosen.concat([{ id: 'https://example.test/', kind: 'normative', text: 'Not W3C text.' }]);
		const result = await pass(mock, config, { passages: tampered });
		const body = mock.requests[0].body;
		check('the task is the shared coach task for the WCAG sources mode', String(body.messages[0].content).includes(WorkbenchCoach.system('wcag-sources')));
		const sent = JSON.parse(String(body.messages[1].content).replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
		check('the passages the panel chose travel, held to the passage shape',
			Array.isArray(sent.wcagPassages) && sent.wcagPassages.length === chosen.length && !sent.groundingEntries
			&& !JSON.stringify(sent).includes('example.test'));
		check('a note quoting a passage that was sent is kept, with its source',
			!!sc && result.ok === true && result.mode === 'wcag-sources' && result.fallback === false
			&& result.notes.length === 1 && result.notes[0].source === 'wcag22/1.1.1/sc', JSON.stringify(result));
		await mock.close();
	}

	// ---- 6. No passages: the curated list, and the reply says so -------------
	{
		const mock = await startMockAi({ completions: answer({ notes: [CURATED_NOTE] }) });
		const config = configFor();
		const result = await pass(mock, config, { passages: null });
		const system = String(mock.requests[0].body.messages[0].content);
		check('with no passages the pass runs on the curated list', system.includes(WorkbenchCoach.system('curated')));
		check('and says it fell back, leaving the stored choice alone',
			result.ok === true && result.mode === 'curated' && result.fallback === true && result.notes.length === 1
			&& config.coachGrounding !== 'curated', JSON.stringify(result));
		await mock.close();
	}

	// ---- 7. The model mode sends no grounding --------------------------------
	{
		const built = ScannerAiScanner.buildCoachContext(CHECK, configFor({ coachGrounding: 'model' }), [{ id: 'wcag22/1.1.1/sc', kind: 'normative', text: 'x' }]);
		check('the model mode carries neither curated entries nor passages',
			built.mode === 'model' && !('groundingEntries' in built.context) && !('wcagPassages' in built.context));
	}

	// ---- 8. Refusals ---------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer({ notes: [CURATED_NOTE] }) });
		const coachOff = await pass(mock, configFor({ coach: false }));
		const featureOff = await pass(mock, configFor({ features: {} }));
		const masterOff = await pass(mock, configFor({ enabled: false }));
		check('the pass refuses while the coach, its switch or AI assistance is off',
			[coachOff, featureOff, masterOff].every(result => result.ok === false && result.reason === 'disabled'));
		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 9. The worker -------------------------------------------------------
	{
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const route = worker.slice(worker.indexOf('feature === ScannerAiScanner.FEATURES.TESTING_COACH'), worker.indexOf('feature === ScannerAiScanner.FEATURES.PROSE_DRAFT'));
		check('the worker reads no page and writes nothing for the pass',
			route.length > 50 && !/ensureContentScript|aiPageContextFor|setSession|applyAnswer/.test(route), route);
		check('the worker hands on only a list of passages, and none otherwise',
			/passages: Array\.isArray\(message\.passages\) \? message\.passages : null/.test(route));
		const reader = functionSource('aiCoachCheck', 'scanner-worker');
		check('the worker reads the check without its note, its pages or any markup',
			reader.length > 50 && !/\.note\b|samplePageNames|elementSnippets|pageUrl/.test(reader), reader);
		const imports = worker.slice(0, worker.indexOf('ai-scanner.js'));
		check('the worker loads the coach modules before the Scanner AI module, and not the WCAG sources',
			['workbench-coach.js', 'wcag-exceptions.js', 'workbench-wcag-retrieval.js'].every(file => imports.indexOf(file) !== -1)
			&& worker.indexOf('wcag-sources.js') === -1);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll Scanner Testing coach checks passed');
	process.exit(failures ? 1 : 0);
}());
