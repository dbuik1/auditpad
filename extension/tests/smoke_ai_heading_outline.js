/* Focused smoke for the heading-outline second opinion (AI catalogue F22,
   WCAG 2.4.6 / 1.3.1).

   ScannerStructure.analyseHeadings decides what is flagged; the AI is asked
   only whether a heading label says anything about the section it introduces.
   Its answers are panel-memory annotations that sit beside the deterministic
   flags and change none of them.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: the outline and the page title, and nothing under
       any heading;
     - a `generic` reading becomes one annotation, keyed to the heading's own
       position in the outline;
     - `descriptive` and `uncertain` render nothing;
     - a quote that is not in the data drops the reading whole;
     - a feature that is off refuses before anything leaves the machine;
     - the deterministic analysis is byte-identical before and after the run.

   Run: node extension/tests/smoke_ai_heading_outline.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerStructure = require(path.join(ROOT, 'shared', 'structure.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.HEADING_OUTLINE;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// The outline the structure review step already renders, from the module the
// panel uses. The body text under each heading exists only here, in the
// fixture, so a smoke can prove it never travels.
const RAW_HEADINGS = [
	{ selector: 'h1', level: 1, text: 'Apply for a parking permit', order: 1, hidden: false },
	{ selector: 'h2#a', level: 2, text: 'Who can apply', order: 2, hidden: false },
	{ selector: 'h2#b', level: 2, text: 'More', order: 3, hidden: false },
	{ selector: 'h3#c', level: 3, text: 'Section 2', order: 4, hidden: false },
	{ selector: 'h2#d', level: 2, text: '', order: 5, hidden: false },
];
const BODY_TEXT_UNDER_HEADINGS = 'People living in the borough can apply for a parking permit for the streets listed below.';

const analysis = ScannerStructure.analyseStructure({ headings: RAW_HEADINGS, landmarks: [] });
const outline = analysis.outline;
const BEFORE = JSON.stringify(analysis);

check('the deterministic analysis flags the empty heading itself',
	outline[4].flags.some(flag => flag.type === 'empty-heading'));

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

function answer(list) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ headings: list }) }, finish_reason: 'stop' }] } };
}

function run(mock, config, extra) {
	return ScannerAiScanner.reviewHeadingOutline(Object.assign({
		client: clientFor(mock, config),
		config,
		outline,
		pageTitle: 'Apply for a parking permit – Example Council',
	}, extra || {}));
}

(async function main() {
	console.log('AI heading-outline quality (F22)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await run(mock, config);

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildHeadingOutlineContext(outline, 'Apply for a parking permit – Example Council', config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every non-empty heading travels once, with its level and text',
			built.context.headingOutline.length === 4
			&& built.context.headingOutline[0].level === 1
			&& built.context.headingOutline[0].text === 'Apply for a parking permit');
		check('an empty heading is the deterministic flag’s business and never travels',
			built.context.headingOutline.every(entry => entry.text.trim().length > 0));
		check('the page title travels', /Example Council/.test(built.context.pageTitle));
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
		check('the text under a heading never travels',
			prompt.indexOf(BODY_TEXT_UNDER_HEADINGS) === -1);
		check('the outline is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt tells the model to abstain where labels alone cannot settle it',
			/answer uncertain/.test(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the manifest declares no web address for this feature',
			FettleAi.featureById(FEATURE).sendsUrls === false);
		await mock.close();
	}

	// ---- 2. A generic reading becomes one annotation ----------------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ index: 0, quality: 'descriptive', because: 'It names the task the page is for.', evidence_quote: 'Apply for a parking permit' },
				{ index: 2, quality: 'generic', because: 'It names no subject at all.', evidence_quote: 'More' },
				{ index: 3, quality: 'uncertain', because: 'A numbered heading may be part of a numbered process.', evidence_quote: 'Section 2' },
				// An answer about a heading that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{ index: 41, quality: 'generic', because: 'Invented.', evidence_quote: 'More' },
				{ index: 1, quality: 'generic', because: 'Invented.', evidence_quote: 'A phrase that is not in the outline.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(mock, config);
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('exactly one annotation survives', result.verdicts.length === 1, JSON.stringify(result.verdicts));
		check('it is keyed to the heading’s own position in the outline',
			result.verdicts[0].outlineIndex === 2 && result.verdicts[0].heading === 'More');
		check('a descriptive reading adds nothing',
			!result.verdicts.some(verdict => /Apply for a parking permit/.test(verdict.heading)));
		check('an uncertain reading adds nothing',
			!result.verdicts.some(verdict => /Section 2/.test(verdict.heading)));
		check('an answer about a heading that was never sent is dropped',
			!result.verdicts.some(verdict => verdict.outlineIndex === 41));
		check('an answer whose quote is not in the outline is dropped',
			!result.verdicts.some(verdict => verdict.outlineIndex === 1));

		const index = ScannerAiScanner.headingVerdictIndex(result.verdicts);
		check('the lookup answers for the annotated heading only',
			!!ScannerAiScanner.headingVerdictFor(index, 2)
			&& ScannerAiScanner.headingVerdictFor(index, 0) === null);
		await mock.close();
	}

	// ---- 3. Every answer uncertain annotates nothing ----------------------
	{
		const mock = await startMockAi({
			completions: answer(outline.filter(entry => entry.text).map((entry, index) => ({
				index, quality: 'uncertain', because: 'The label alone does not settle it.', evidence_quote: entry.text,
			}))),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(mock, config);
		check('an entirely uncertain pass annotates nothing', result.ok === true && result.verdicts.length === 0);
		await mock.close();
	}

	// ---- 4. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewHeadingOutline({
			client: clientFor(mock, off), config: off, outline, pageTitle: 'Anything',
		});
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewHeadingOutline({
			client: clientFor(mock, config), config, outline: [], pageTitle: 'Anything',
		});
		check('a page with no headings asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 5. The deterministic analysis is untouched -----------------------
	check('the structure analysis is byte-identical after every run',
		JSON.stringify(analysis) === BEFORE);
	check('this feature emits no rule at all, so nothing can reach an export',
		ScannerAiScanner.RULE_IDS.HEADING_OUTLINE === undefined);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI heading-outline checks passed');
	process.exit(failures ? 1 : 0);
}());
