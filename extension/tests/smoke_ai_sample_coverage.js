/* Focused smoke for the sample-coverage advisor (AI catalogue F25).

   The one feature in the catalogue whose answer can reach a stored value — and
   only through a control the auditor presses. The adapter proposes; the
   panel's own add-page route adds. Nothing here writes a plan.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: the plan's entries with their page kinds, and the
       candidates' link text, path and detected element types — never a page
       address and never page content;
     - the candidatePaths option switched off keeps every path out of the
       context, clears the declaration's sendsUrls, and the builder tolerates
       its absence;
     - a suggested path the crawl found carries the page to add;
     - a suggested path the crawl never found carries nothing to press;
     - refusals reach the service zero times;
     - the plan is byte-identical after every run.

   Run: node extension/tests/smoke_ai_sample_coverage.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerSamplePlan = require(path.join(ROOT, 'shared', 'sample-plan.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.SAMPLE_COVERAGE;
const ORIGIN = 'https://council.example.test';

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// The sample as it stands, and the pages the crawl found that are not in it.
const plan = [
	{ url: `${ORIGIN}/`, name: 'Home' },
	{ url: `${ORIGIN}/permits`, name: 'Permits' },
];
const PLAN_BEFORE = JSON.stringify(plan);

const sessionPages = {
	[`${ORIGIN}/`]: { url: `${ORIGIN}/`, title: 'Home', elementTypes: ['images', 'search'] },
	[`${ORIGIN}/permits`]: { url: `${ORIGIN}/permits`, title: 'Permits', elementTypes: ['forms'] },
};

// The worker's own reshaping, so the smoke sends the shape the route sends.
const facts = ScannerSamplePlan.existingCandidateFacts(plan, sessionPages);
const reviewed = ScannerSamplePlan.reviewCandidates(facts, { existing: [] });
const planEntries = reviewed.items.map(item => ({
	name: item.name || item.url,
	pageTypes: (item.targetIds || []).slice(),
}));

const candidates = [
	{ url: `${ORIGIN}/accessibility-statement`, name: 'Accessibility statement', path: '/accessibility-statement', elementTypes: [] },
	{ url: `${ORIGIN}/contact`, name: 'Contact the council', path: '/contact', elementTypes: ['forms'] },
	{ url: `${ORIGIN}/pay/step-1`, name: 'Start your payment', path: '/pay/step-1', elementTypes: ['forms'] },
];

check('the plan entries carry the page kinds the sample module derives',
	planEntries.some(entry => entry.pageTypes.indexOf('homepage') !== -1),
	JSON.stringify(planEntries));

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ missing: list }) }, finish_reason: 'stop' }] } };
}

function advise(mock, config, overrides) {
	return ScannerAiScanner.adviseSampleCoverage(Object.assign({
		client: clientFor(mock, config),
		config,
		plan: planEntries,
		candidates,
	}, overrides || {}));
}

(async function main() {
	console.log('AI sample-coverage advisor (F25)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await advise(mock, config);

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildSampleCoverageContext(planEntries, candidates, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every candidate travels once in each candidate field',
			['candidateLinkTexts', 'candidatePaths', 'candidateElementTypes']
				.every(field => built.context[field].length === candidates.length));
		check('the plan entries travel with their page kinds',
			built.context.planEntries.length === plan.length
			&& built.context.planEntries.some(entry => entry.pageType.length > 0));

		const sent = JSON.stringify(body);
		check('no site address reaches the service', sent.indexOf(ORIGIN) === -1);
		check('the candidate paths do travel', /\/accessibility-statement/.test(sent));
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
		check('the candidate data is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt tells the model not to invent a path',
			/do not invent a path/i.test(ScannerAiScanner.PROMPTS[FEATURE]));
		await mock.close();
	}

	// ---- 2. The candidate-paths option switched off -----------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				coach: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { candidatePaths: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildSampleCoverageContext(planEntries, candidates, config);
		check('switching the candidate paths off keeps them out of the context',
			!('candidatePaths' in built.context), Object.keys(built.context).join(', '));
		check('the settings surface then says no web address leaves the machine',
			FettleAi.effectiveDeclaration(FEATURE, config).sendsUrls === false);
		check('the link text and element types still travel',
			built.context.candidateLinkTexts.length === candidates.length
			&& built.context.candidateElementTypes.length === candidates.length);
		await advise(mock, config);
		check('no path reached the service',
			!/accessibility-statement/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. Suggestions, grounded on a real candidate path ----------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ target: 'Accessibility statement', suggested_candidate_path: '/accessibility-statement', because: 'The sample has no accessibility-information page.' },
				{ target: 'Essential process', suggested_candidate_path: '/pay/step-1', because: 'A payment journey is sampled at none of its steps.' },
				// A path the crawl never found: a suggestion with nothing to add.
				{ target: 'Legal page', suggested_candidate_path: '/terms-and-conditions', because: 'No legal page is in the sample.' },
				// No candidate at all, which the schema carries as an empty string.
				{ target: 'Settings page', suggested_candidate_path: '', because: 'No settings page was found on the site.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await advise(mock, config);
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('every suggestion is offered', result.suggestions.length === 4, JSON.stringify(result.suggestions));

		const byTarget = name => result.suggestions.find(entry => entry.target === name);
		check('a path the crawl found carries the page to add',
			byTarget('Accessibility statement').suggestedUrl === `${ORIGIN}/accessibility-statement`
			&& byTarget('Accessibility statement').suggestedName === 'Accessibility statement');
		check('a second grounded path carries its own page',
			byTarget('Essential process').suggestedUrl === `${ORIGIN}/pay/step-1`);
		check('a path the crawl never found carries nothing to press',
			byTarget('Legal page').suggestedUrl === '' && byTarget('Legal page').suggestedPath === '');
		check('an empty path carries nothing to press',
			byTarget('Settings page').suggestedUrl === '');
		check('every suggestion keeps the reason it was made',
			result.suggestions.every(entry => entry.because));
		await mock.close();
	}

	// ---- 4. Nothing is added by the run itself ----------------------------
	{
		check('the sample plan is byte-identical after every run', JSON.stringify(plan) === PLAN_BEFORE);
		// The Add control the panel renders goes through the plan module's own
		// add route, which is where a page actually joins the sample.
		const added = ScannerSamplePlan.addPageToPlan(plan, {
			url: `${ORIGIN}/accessibility-statement`,
			name: 'Accessibility statement',
		});
		check('the add route is what adds a page, and it leaves the old plan alone',
			added.plan.length === plan.length + 1 && JSON.stringify(plan) === PLAN_BEFORE);
		check('adding the same page twice is refused as a duplicate',
			ScannerSamplePlan.addPageToPlan(added.plan, { url: `${ORIGIN}/accessibility-statement`, name: 'Again' }).duplicate === true);
	}

	// ---- 5. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await advise(mock, off);
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.adviseSampleCoverage({
			client: clientFor(mock, config), config, plan: [], candidates: [],
		});
		check('an empty sample with no candidates asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	check('this feature emits no rule, so no suggestion can reach an export',
		ScannerAiScanner.RULE_IDS.SAMPLE_COVERAGE === undefined);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI sample-coverage checks passed');
	process.exit(failures ? 1 : 0);
}());
