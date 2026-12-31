/* Focused smoke for recommendation drafting (AI catalogue F27).

   The Scanner's own catalogue (shared/recommendations.js) answers for the
   rules it covers, and a rule it covers never reaches a model at all. Only
   the rules it leaves blank are asked about, and the draft that comes back is
   held in panel memory beside the rule help — never written into the finding,
   so it can reach neither the session nor an export.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - curated text wins: a covered rule refuses before anything leaves;
     - the golden context: only the three declared fields, fenced as data;
     - the independent re-check: no code, within the style's word limit, one
       sentence beginning with the verb the answer itself named;
     - `uncertain` and an ungrounded quote render nothing;
     - refusals reach the service not at all;
     - the draft never reaches the session or the export;
     - the draft is asked for in the writing style in force – the neutral
       one, or the one imported in Settings – whose opening rule decides
       whether Ensure may lead, and the stamp names the style and the mode;
     - under Proofread only the draft is not offered and nothing is sent.

   Run: node extension/tests/smoke_ai_recommendation_draft.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerRecommendations = require(path.join(ROOT, 'shared', 'recommendations.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'shared', 'workbench-ai-style.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.RECOMMENDATION_DRAFT;

// The draft is asked for in the writing style in force; with none imported
// that is the neutral style, whose task this is.
const NEUTRAL_TASK = WorkbenchAiStyle.taskFor(FEATURE, WorkbenchAiStyle.NEUTRAL_STYLE);
const HOUSE_STYLE = JSON.parse(fs.readFileSync(path.join(REPO, 'tests', 'fixtures', 'org-style-invented.json'), 'utf8'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the finding ---------------------------------------------------------
// An uncurated rule: shared/recommendations.js has no entry, so the finding
// currently carries no recommendation at all.
const RULE_ID = 'scanner-uncurated-example';
check('the rule under test is genuinely uncurated',
	!ScannerRecommendations.RECOMMENDATIONS[RULE_ID]);
check('a curated rule exists to contrast with',
	!!(ScannerRecommendations.RECOMMENDATIONS['image-alt'] || {}).action);

const FINDING = {
	ruleId: RULE_ID,
	helpText: 'Interactive controls must expose their current state to assistive technology',
	snippets: [
		'<div class="switch" onclick="toggle()">Email alerts</div>',
		'<div class="switch" onclick="toggle()">Text alerts</div>',
	],
};

function configFor(overrides) {
	return FettleAi.resolveConfig(Object.assign({
		preferences: {
			enabled: true,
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

const QUOTE = 'Email alerts';
const GOOD = {
	recommendation: 'Give each toggle a button role and expose its pressed state to assistive technology.',
	verb: 'Give',
	uncertain: false,
	evidence_quote: QUOTE,
};

(async function main() {
	console.log('AI recommendation drafting (F27)');

	// ---- 1. The re-check, on its own ------------------------------------
	{
		const usable = ScannerAiScanner.recommendationIsUsable;
		check('a one-sentence imperative naming its own verb passes',
			usable(GOOD.recommendation, GOOD.verb));
		check('a draft carrying markup is refused',
			!usable('Add an <button> element around each toggle control.', 'Add'));
		check('a draft carrying a code fence is refused',
			!usable('Add ```aria-pressed``` to each toggle control.', 'Add'));
		check('a draft over twenty-five words is refused',
			!usable(`Give ${'word '.repeat(ScannerAiScanner.RECOMMENDATION_MAX_WORDS)}end.`, 'Give'));
		check('a draft that does not begin with the verb it named is refused',
			!usable('Each toggle should expose its pressed state.', 'Give'));
		check('a draft beginning in lower case is refused',
			!usable('give each toggle a button role.', 'give'));
		check('an empty draft is refused', !usable('', 'Give') && !usable('Give it a role.', ''));
	}

	// ---- 2. Curated text always wins --------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.draftRecommendation({
			client: clientFor(mock, config),
			config,
			curatedRecommendation: ScannerRecommendations.RECOMMENDATIONS['image-alt'].action,
			finding: { ruleId: 'image-alt', helpText: 'Images must have alternate text', snippets: ['<img src="a.png">'] },
		});
		check('a rule the catalogue covers refuses',
			refused.ok === false && refused.reason === 'curated');
		check('the model was never consulted for a curated rule', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 3. The golden context --------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole ask', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildRecommendationContext(FINDING, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('the rule and its help text travel',
			built.context.ruleId === RULE_ID && /expose their current state/.test(built.context.helpText));
		check('at most five snippets travel',
			built.context.markupSnippet.length <= FettleAi.featureById(FEATURE).cap.items);
		const prompt = String(body.messages[1].content);
		const system = String(body.messages[0].content);
		// The task travels in the system message after the shared preamble, and the
		// user message carries fenced data alone, so a quote lifted from the
		// instructions can never pass the grounding check.
		check('the system message opens with the shared preamble and carries this feature\'s task',
			body.messages[0].role === 'system' && system.startsWith(FettleAi.PROMPT_PREAMBLE)
			&& system.includes(NEUTRAL_TASK));
		check('the user message carries data and no instructions',
			prompt.startsWith('<<<AUDITPAD-DATA') && !prompt.includes(NEUTRAL_TASK.slice(0, 40)));
		const styled = ScannerAiScanner.styledRequest(FEATURE, { config }, built);
		check('the example texts for the writing style travel beside the task, never as audit data',
			!!styled && typeof styled.supplements.exampleTexts === 'string' && styled.supplements.exampleTexts.length > 0
			&& system.includes(styled.supplements.exampleTexts) && !('exampleTexts' in styled.context));
		check('the reply shape is spelled out from the schema',
			Object.keys(ScannerAiScanner.SCHEMAS[FEATURE].properties).every(key => system.includes(`"${key}"`)));
		check('the request carries this feature\'s own length limit and temperature',
			body.max_tokens === ScannerAiScanner.BUDGETS[FEATURE].maxTokens && body.temperature === ScannerAiScanner.BUDGETS[FEATURE].temperature,
			`${body.max_tokens} / ${body.temperature}`);
		check('the markup is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt forbids code and caps the length at the style\'s word limit',
			/Do not write code/.test(system) && /25 words or fewer/.test(system));
		check('no page address and no screenshot travel',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 4. A narrowing the auditor made is obeyed -------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { markupSnippet: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildRecommendationContext(FINDING, config);
		check('switching the markup snippet off keeps it out of the context',
			!('markupSnippet' in built.context), Object.keys(built.context).join(', '));
		check('the settings surface then says no page content leaves the machine',
			FettleAi.effectiveDeclaration(FEATURE, config).sendsPageContent === false);
		await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING });
		check('the markup never reached the service',
			!/onclick/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 5. A usable draft comes back --------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('the draft is the sentence the service returned',
			!!result.draft && result.draft.recommendation === GOOD.recommendation && result.draft.verb === 'Give');
		check('the draft carries the run’s provenance stamp',
			!!result.provenance && result.provenance.feature === FEATURE && !!result.provenance.model);
		await mock.close();
	}

	// ---- 6. Everything that renders nothing --------------------------------
	const nothing = [
		['an uncertain answer', Object.assign({}, GOOD, { uncertain: true })],
		['an answer whose quote is not in the data', Object.assign({}, GOOD, { evidence_quote: 'A phrase that was never sent.' })],
		['an answer carrying markup', Object.assign({}, GOOD, { recommendation: 'Give each toggle a <button> element.', verb: 'Give' })],
		['an answer that does not begin with its own verb', Object.assign({}, GOOD, { verb: 'Ensure' })],
		['an answer over the word cap', Object.assign({}, GOOD, { recommendation: `Give ${'more words '.repeat(15)}here.` })],
	];
	for (const [label, payload] of nothing) {
		const mock = await startMockAi({ completions: answer(payload) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING });
		check(`${label} produces no draft`, result.ok === true && result.draft === null, JSON.stringify(result));
		await mock.close();
	}

	// ---- 7. Refusals -------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });

		const off = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refusedFeature = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, off), config: off, finding: FINDING });
		check('a feature the auditor has not switched on refuses',
			refusedFeature.ok === false && refusedFeature.reason === 'disabled');

		const masterOff = Object.assign(configFor({
			preferences: { enabled: false, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const refusedMaster = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, masterOff), config: masterOff, finding: FINDING });
		check('the master switch being off refuses whatever the feature switch says',
			refusedMaster.ok === false && refusedMaster.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothingToAsk = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: { ruleId: '' } });
		check('a finding with no rule asks nothing',
			nothingToAsk.ok === false && nothingToAsk.reason === 'no-evidence');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 8. The writing style and the writing mode -----------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const neutral = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING });
		check('with no style imported the draft is asked for in the neutral style, and its stamp says so',
			neutral.ok === true && neutral.provenance.style === WorkbenchAiStyle.NEUTRAL_STYLE.ref
			&& neutral.provenance.mode === 'house-style', JSON.stringify(neutral.provenance));
		check('the stamp carries this feature\'s current prompt version',
			neutral.provenance.promptVersion === 1 && FettleAi.featureById(FEATURE).promptVersion === 1);

		const held = ScannerAiScanner.writingStyleFor({ styleDocument: HOUSE_STYLE });
		check('an imported style document is read into the style in force and named in words',
			held.imported === true && held.invalid === false && held.name === 'Example organisation style', JSON.stringify(held.name));
		check('a document that is not a valid style falls back to the neutral one and says it is invalid',
			ScannerAiScanner.writingStyleFor({ styleDocument: { schema: 'nothing' } }).invalid === true
			&& ScannerAiScanner.writingStyleFor({ styleDocument: { schema: 'nothing' } }).style === WorkbenchAiStyle.NEUTRAL_STYLE);
		const style = held.style;
		const houseTask = WorkbenchAiStyle.taskFor(FEATURE, style);
		await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING, style });
		const system = String(mock.requests[mock.requests.length - 1].body.messages[0].content);
		check('the imported style\'s task is the one sent', system.includes(houseTask));
		check('an imported style that asks for goals lets the draft open with Ensure',
			/open with Ensure/.test(system) && /open with Ensure/.test(houseTask));
		const ensure = Object.assign({}, GOOD, { recommendation: 'Ensure each toggle exposes its pressed state to assistive technology.', verb: 'Ensure' });
		const ensureMock = await startMockAi({ completions: answer(ensure) });
		const ensureConfig = Object.assign(configFor(), { baseUrl: ensureMock.url });
		const underHouse = await ScannerAiScanner.draftRecommendation({ client: clientFor(ensureMock, ensureConfig), config: ensureConfig, finding: FINDING, style });
		const underNeutral = await ScannerAiScanner.draftRecommendation({ client: clientFor(ensureMock, ensureConfig), config: ensureConfig, finding: FINDING });
		check('an Ensure draft is kept under that style and refused under the neutral one',
			!!underHouse.draft && underHouse.draft.verb === 'Ensure' && underNeutral.ok === true && underNeutral.draft === null,
			JSON.stringify([underHouse.draft, underNeutral.draft]));
		await ensureMock.close();
		const styledRun = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING, style });
		check('the stamp names the imported style', styledRun.provenance && styledRun.provenance.style === style.ref,
			JSON.stringify(styledRun.provenance));
		const call = ScannerAiScanner.takeLastCall(FEATURE);
		check('the call kept for feedback carries the stamp and how many house-style repairs were made',
			!!call && call.provenance.style === style.ref && call.provenance.mode === 'house-style' && call.repairs === 0,
			JSON.stringify(call && { repairs: call.repairs }));
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		check('the worker hands the style, the mode and the repair count to the feedback the panel keeps',
			/style: provenance\.style,\s*mode: provenance\.mode,\s*repairs: call\.repairs,/.test(worker));
		await mock.close();
	}
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true }, writingMode: 'proofread' },
		}), { baseUrl: mock.url });
		check('Proofread only does not offer the draft', FettleAi.featureEnabled(config, FEATURE) === false);
		const refused = await ScannerAiScanner.draftRecommendation({ client: clientFor(mock, config), config, finding: FINDING });
		check('under Proofread only the draft refuses as switched off', refused.ok === false && refused.reason === 'disabled',
			JSON.stringify(refused));
		check('under Proofread only nothing reached the service', mock.requests.length === 0, String(mock.requests.length));
		check('a request assembled under Proofread only is no request',
			ScannerAiScanner.styledRequest(FEATURE, { config: Object.assign({}, config, { writingMode: 'proofread' }) }, { context: {} }) === null);
		await mock.close();
	}

	// ---- 9. The draft reaches neither the session nor the export -----------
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
		check('an export built after a draft carries no draft',
			!/Give each toggle a button role/.test(JSON.stringify(built)));

		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const block = panel.slice(panel.indexOf("} else if (act === 'ai-recommendation') {"), panel.indexOf("} else if (act === 'open-eyedropper') {"));
		check('the panel holds the draft in memory and writes no session',
			block.length > 100 && !/saveSession|session\.findings/.test(block), block.slice(0, 300));
		check('the draft is stored panel-local, never on the finding',
			/const aiRecommendationDrafts = new Map\(\);/.test(panel)
			&& !/finding\.recommendation = /.test(panel));
		check('the draft is rendered through escapeHtml only',
			/escapeHtml\(draft\)/.test(panel));
		check('the offer only appears where the finding carries no curated text',
			/if \(String\(finding\.recommendation \|\| ''\)\.trim\(\)\) return '';/.test(panel));

		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const route = worker.slice(worker.indexOf('FEATURES.RECOMMENDATION_DRAFT'), worker.indexOf('FEATURES.CODE_VIEW'));
		check('the worker passes the curated text so the module can refuse',
			/curatedRecommendation: curated/.test(route) && /ScannerRecommendations\.RECOMMENDATIONS\[finding\.ruleId\]/.test(route));
		check('the worker route writes no session',
			!/setSession/.test(route), route);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI recommendation-draft checks passed');
	process.exit(failures ? 1 : 0);
}());
