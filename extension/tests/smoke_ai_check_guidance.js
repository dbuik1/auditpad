/* Focused smoke for the check-guidance assistant (AI catalogue F31).

   Three things to try on this page, in the step's one AI slot when the
   Testing coach is not available, at the Full helper dial position only.
   Nothing is logged and nothing is answered.

   The one rule this feature lives or dies by: it must never restate a WCAG
   requirement in its own words, because a paraphrased requirement in a
   guidance panel is how a tool starts teaching the wrong standard. That is
   enforced mechanically here — a step naming WCAG or a criterion number
   drops the whole answer.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: the check, its tip and the detected element types,
       and no page content at all;
     - exactly three steps, or nothing;
     - a restated requirement drops the whole answer;
     - `uncertain` and an ungrounded quote render nothing;
     - refusals reach the service not at all;
     - the steps are panel memory, gated to Full helper, and reach neither the
       session nor an export.

   Run: node extension/tests/smoke_ai_check_guidance.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.CHECK_GUIDANCE;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const QUESTION = {
	text: 'Is every passage written in a different language marked with its own language?',
	tip: 'WCAG 3.1.2. Check any non-English passages for their own lang attribute.',
	elementTypes: ['images', 'forms', 'tables'],
};

function configFor(overrides) {
	return FettleAi.resolveConfig(Object.assign({
		preferences: {
			enabled: true,
			coach: true,
			baseUrl: 'http://127.0.0.1:1/v1',
			model: 'test-model',
			features: { [FEATURE]: true },
		},
		sessionConfig: { apiKey: 'test-key', keyOrigin: 'http://127.0.0.1:1', source: 'settings' },
	}, overrides || {}));
}

function clientFor(mock, config) {
	return FettleAi.createClient({
		baseUrl: mock.url,
		apiKey: 'test-key',
		model: 'test-model',
		contextOptions: config.contextOptions,
		fetchImpl: (url, init) => fetch(url, init),
		maxRetries: 0,
	});
}

function answer(value) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] } };
}

function run(config, mock, question) {
	return ScannerAiScanner.suggestCheckGuidance({
		client: clientFor(mock, config),
		config,
		question: question === undefined ? QUESTION : question,
	});
}

const QUOTE = 'own lang attribute';
const GOOD = {
	steps: [
		'Read the page aloud and mark any sentence that changes language.',
		'Inspect each marked element in the accessibility tree and note its declared language.',
		'Listen to the marked passages with a screen reader and hear whether the voice switches.',
	],
	uncertain: false,
	evidence_quote: QUOTE,
};

(async function main() {
	console.log('AI check guidance (F31)');

	// ---- 1. The re-check, on its own ------------------------------------
	{
		const usable = ScannerAiScanner.guidanceStepsUsable;
		check('three concrete actions pass', usable(GOOD.steps));
		check('a step naming WCAG drops the answer',
			!usable(['Check the WCAG requirement for this check.', GOOD.steps[1], GOOD.steps[2]]));
		check('a step naming a criterion number drops the answer',
			!usable([GOOD.steps[0], 'Confirm the page satisfies 3.1.2 for each passage.', GOOD.steps[2]]));
		check('a step naming a success criterion drops the answer',
			!usable([GOOD.steps[0], GOOD.steps[1], 'The success criterion requires each passage to declare its language.']));
		check('two steps are not three', !usable(GOOD.steps.slice(0, 2)));
		check('four steps are not three', !usable(GOOD.steps.concat(['Extra.'])));
		check('an empty step drops the answer', !usable([GOOD.steps[0], '   ', GOOD.steps[2]]));
	}

	// ---- 2. The golden context --------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await run(config, mock);

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole ask', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildCheckGuidanceContext(QUESTION, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1)
			&& Object.keys(built.context).length === declared.length,
			Object.keys(built.context).join(', '));
		check('the detected element types travel as names, not as content',
			JSON.stringify(built.context.elementTypes) === JSON.stringify(QUESTION.elementTypes));
		check('this is the one Scanner feature that declares it sends no page content',
			FettleAi.featureById(FEATURE).sendsPageContent === false
			&& FettleAi.featureById(FEATURE).excludes.indexOf('pageContent') !== -1);
		const prompt = String(body.messages[1].content);
		const system = String(body.messages[0].content);
		// The task travels in the system message after the shared preamble, and the
		// user message carries fenced data alone, so a quote lifted from the
		// instructions can never pass the grounding check.
		check('the system message opens with the shared preamble and carries this feature\'s task',
			body.messages[0].role === 'system' && system.startsWith(FettleAi.PROMPT_PREAMBLE)
			&& system.includes(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the user message carries data and no instructions',
			prompt.startsWith('<<<AUDITPAD-DATA') && !prompt.includes(ScannerAiScanner.PROMPTS[FEATURE].slice(0, 40)));
		check('the reply shape is spelled out from the schema',
			Object.keys(ScannerAiScanner.SCHEMAS[FEATURE].properties).every(key => system.includes(`"${key}"`)));
		check('the request carries this feature\'s own length limit and temperature',
			body.max_tokens === ScannerAiScanner.BUDGETS[FEATURE].maxTokens && body.temperature === ScannerAiScanner.BUDGETS[FEATURE].temperature,
			`${body.max_tokens} / ${body.temperature}`);
		check('the check text is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt forbids restating the requirement',
			/do not restate the requirement/i.test(system));
		check('the schema asks for exactly three steps',
			ScannerAiScanner.SCHEMAS[FEATURE].properties.steps.minItems === ScannerAiScanner.GUIDANCE_STEP_COUNT
			&& ScannerAiScanner.SCHEMAS[FEATURE].properties.steps.maxItems === ScannerAiScanner.GUIDANCE_STEP_COUNT);
		check('no page address and no screenshot travel',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 3. Three steps come back ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('three steps come back', result.steps.length === 3);
		check('no step restates a requirement',
			result.steps.every(step => !/WCAG|\d\.\d+\.\d+/.test(step)));
		await mock.close();
	}

	// ---- 4. Everything that renders nothing --------------------------------
	const nothing = [
		['an uncertain answer', Object.assign({}, GOOD, { uncertain: true })],
		['an answer whose quote is not in the data', Object.assign({}, GOOD, { evidence_quote: 'A phrase that was never sent.' })],
		['an answer restating the requirement', Object.assign({}, GOOD, {
			steps: [GOOD.steps[0], 'Confirm the page meets WCAG 3.1.2 for every passage.', GOOD.steps[2]],
		})],
	];
	for (const [label, payload] of nothing) {
		const mock = await startMockAi({ completions: answer(payload) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check(`${label} renders nothing`, result.ok === true && result.steps.length === 0, JSON.stringify(result));
		await mock.close();
	}

	// ---- 5. Refusals -------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });

		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refusedFeature = await run(off, mock);
		check('a feature the auditor has not switched on refuses',
			refusedFeature.ok === false && refusedFeature.reason === 'disabled');

		const masterOff = Object.assign(configFor({
			preferences: { enabled: false, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const refusedMaster = await run(masterOff, mock);
		check('the master switch being off refuses whatever the feature switch says',
			refusedMaster.ok === false && refusedMaster.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const noQuestion = await run(config, mock, { text: '', tip: '', elementTypes: [] });
		check('a check with no wording asks nothing',
			noQuestion.ok === false && noQuestion.reason === 'no-evidence');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 6. Panel memory, Full helper only ----------------------------------
	{
		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/': { url: 'https://example.test/', title: 'Example', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an export built after a guidance run carries no steps',
			!/Read the page aloud/.test(JSON.stringify(built)));

		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const block = panel.slice(panel.indexOf('function aiCheckGuidanceHTML('), panel.indexOf('function guidedQuestionCardHTML('));
		check('the offer is gated to the Full helper dial position',
			/if \(!dialOpensGuidance\(\)\) return '';/.test(block), block.slice(0, 400));
		check('the panel holds the steps in memory and writes no session',
			block.length > 100 && !/saveSession|applyAnswer/.test(block));
		check('the steps are declared panel-local',
			/const aiCheckGuidanceSteps = new Map\(\);/.test(panel) && !/session\.aiCheckGuidanceSteps/.test(panel));
		check('the steps reach the DOM through escapeHtml only',
			/steps\.map\(step => `<li>\$\{escapeHtml\(step\)\}<\/li>`\)/.test(block));
		check('the steps render in the step’s one AI slot, where the coach is not available, and not in the guidance disclosure',
			/function aiStepSlotHTML\(questionId\) \{\s*return aiCoachCheckHTML\(questionId\) \|\| aiCheckGuidanceHTML\(questionId\);\s*\}/.test(panel)
			&& /\$\{aiStepSlotHTML\(step\.questionId\)\}\s*<\/div>`;/.test(panel)
			&& /<summary>Guidance<\/summary><p>\$\{escapeHtml\(cfg\.tip\)\}<\/p><\/details>/.test(panel)
			&& (panel.match(/\$\{aiCheckGuidanceHTML\(/g) || []).length === 0);
		check('the steps are labelled as model-written',
			/contentText\('ai\.guidance\.label'\)/.test(block));

		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const route = worker.slice(worker.indexOf('FEATURES.CHECK_GUIDANCE'), worker.indexOf('FEATURES.PROSE_DRAFT'));
		check('the worker reads nothing from the page for this',
			route.length > 50 && !/ensureContentScript|aiPageContextFor|setSession/.test(route), route);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI check-guidance checks passed');
	process.exit(failures ? 1 : 0);
}());
