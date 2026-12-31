/* Focused smoke for the accessible-name second opinion (AI catalogue F28,
   WCAG 2.5.3 and naming).

   The split this feature exists to keep: label in name is a string
   comparison, so ScannerAtPreview.speakableNames answers it on this machine
   with no model involved at all, and only the judgement a comparison cannot
   make travels. The answers are panel-memory annotations on the expected
   announcement rows.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - label in name is decided locally, and the deterministic answer is the
       same whether the AI ran or not;
     - the golden context: visible labels, accessible names, roles and states,
       capped, and nothing else;
     - only a `no` annotates; 'yes' and 'uncertain' render nothing;
     - a quote that is not in the data drops the verdict whole;
     - refusals reach the service zero times;
     - the run emits no rule and stores nothing.

   Run: node extension/tests/smoke_ai_accessible_names.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerAtPreview = require(path.join(ROOT, 'shared', 'at-preview.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.ACCESSIBLE_NAMES;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// The census the AT stage collects before AT-safe mode goes on.
const controls = [
	{ selector: 'button#save', visibleText: 'Save', name: 'Save', role: 'button', states: [] },
	{ selector: 'button#bin', visibleText: '', name: 'Bin', role: 'button', states: [] },
	{ selector: 'button#submit', visibleText: 'Submit application', name: 'Send', role: 'button', states: [] },
	{ selector: 'input#terms', visibleText: 'Terms accepted', name: 'Terms accepted', role: 'checkbox', states: ['not checked'] },
];

// ---- The deterministic half, with no model anywhere near it --------------
const speakable = ScannerAtPreview.speakableNames(controls);
check('label in name is answered on this machine, without a model',
	speakable.mismatchCount === 1
	&& speakable.entries.some(entry => entry.visibleText === 'Submit application' && entry.ok === false),
	JSON.stringify(speakable.entries));
check('a control with no visible text is outside the 2.5.3 comparison',
	!speakable.entries.some(entry => entry.selector === 'button#bin'));
const SPEAKABLE_BEFORE = JSON.stringify(speakable);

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ controls: list }) }, finish_reason: 'stop' }] } };
}

(async function main() {
	console.log('AI accessible-name quality (F28)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewAccessibleNames({ client: clientFor(mock, config), config, controls });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildAccessibleNameContext(controls, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every declared field is one entry per control',
			declared.every(field => built.context[field].length === controls.length));
		check('the control states travel',
			built.context.controlStates.some(entry => entry.states.indexOf('not checked') !== -1));
		check('the label-in-name answer is never asked for',
			JSON.stringify(body).indexOf('label_in_name') === -1
			&& !('label_in_name' in (SCHEMA_CONTROL_PROPERTIES())));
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
		check('the control data is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt says a name repeating its visible label is usually right',
			/usually right, not wrong/.test(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the manifest declares no web address and no image for this feature',
			FettleAi.featureById(FEATURE).sendsUrls === false
			&& FettleAi.featureById(FEATURE).sendsPixels === false);
		await mock.close();
	}

	// ---- 2. Only a `no` annotates ----------------------------------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ index: 0, name_useful: 'yes', because: 'It names the action.', evidence_quote: 'Save' },
				{ index: 1, name_useful: 'no', because: 'It names the icon rather than what pressing it does.', evidence_quote: 'Bin' },
				{ index: 3, name_useful: 'uncertain', because: 'The label may be clear in the form around it.', evidence_quote: 'Terms accepted' },
				// A verdict about a control that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{ index: 42, name_useful: 'no', because: 'Invented.', evidence_quote: 'Bin' },
				{ index: 2, name_useful: 'no', because: 'Invented.', evidence_quote: 'A name no control carries.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewAccessibleNames({ client: clientFor(mock, config), config, controls });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('exactly one annotation survives', result.verdicts.length === 1, JSON.stringify(result.verdicts));
		check('it is keyed to the control it is about',
			result.verdicts[0].controlIndex === 1 && result.verdicts[0].name === 'Bin');
		check('a useful name adds nothing', !result.verdicts.some(verdict => verdict.name === 'Save'));
		check('an uncertain reading adds nothing', !result.verdicts.some(verdict => verdict.name === 'Terms accepted'));
		check('a verdict about a control that was never sent is dropped',
			!result.verdicts.some(verdict => verdict.controlIndex === 42));
		check('a verdict whose quote is not in the data is dropped',
			!result.verdicts.some(verdict => verdict.controlIndex === 2));

		const index = ScannerAiScanner.nameVerdictIndex(result.verdicts);
		check('the lookup answers for the annotated control only',
			!!ScannerAiScanner.nameVerdictFor(index, 1) && ScannerAiScanner.nameVerdictFor(index, 0) === null);
		await mock.close();
	}

	// ---- 3. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewAccessibleNames({ client: clientFor(mock, off), config: off, controls });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewAccessibleNames({ client: clientFor(mock, config), config, controls: [] });
		check('a page with no collected control asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 4. The deterministic answer is untouched -------------------------
	check('the label-in-name result is byte-identical after every run',
		JSON.stringify(ScannerAtPreview.speakableNames(controls)) === SPEAKABLE_BEFORE);
	check('this feature emits no rule, so no verdict can reach an export',
		ScannerAiScanner.RULE_IDS.ACCESSIBLE_NAMES === undefined);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI accessible-name checks passed');
	process.exit(failures ? 1 : 0);
}());

function SCHEMA_CONTROL_PROPERTIES() {
	return ScannerAiScanner.SCHEMAS[FEATURE].properties.controls.items.properties;
}
