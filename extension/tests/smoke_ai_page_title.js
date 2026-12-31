/* Focused smoke for the page-title second opinion (AI catalogue F19, WCAG 2.4.2).

   The sample's titles are already recorded, page by page, in the consistency
   snapshot every scan takes. This feature reads no page: it reads that
   snapshot, asks whether each title names what its page is for, and turns a
   generic or repeated reading into one untagged advisory review item.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: the sampled titles and their first heading, and no
       page address at all;
     - a generic or duplicate reading becomes one advisory review item;
     - `descriptive` and `uncertain` render nothing;
     - a feature that is off refuses before anything leaves the machine;
     - the review item is advisory in an export and can only be a pointer.

   Run: node extension/tests/smoke_ai_page_title.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerConsistency = require(path.join(ROOT, 'shared', 'consistency.js'));
const ScannerNormalise = require(path.join(ROOT, 'shared', 'normalise.js'));
const ScannerReviewGuidance = require(path.join(ROOT, 'shared', 'review-guidance.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');

const FEATURE = ScannerAiScanner.FEATURES.PAGE_TITLES;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the sample the scans already recorded -------------------------------
const SESSION_PAGES = {
	'https://example.test/': {
		url: 'https://example.test/',
		title: 'Example Company',
		scannedAt: '2026-08-20T09:00:00.000Z',
		elementTypes: [],
		violationCount: 0,
		consistency: { title: 'Example Company', h1: 'Welcome to Example Company', navs: [], helpLinks: [], links: [] },
	},
	'https://example.test/services': {
		url: 'https://example.test/services',
		title: 'Example Company',
		scannedAt: '2026-08-20T09:05:00.000Z',
		elementTypes: [],
		violationCount: 0,
		consistency: { title: 'Example Company', h1: 'Services', navs: [], helpLinks: [], links: [] },
	},
	'https://example.test/library': {
		url: 'https://example.test/library',
		title: 'Library opening times – Example Company',
		scannedAt: '2026-08-20T09:10:00.000Z',
		elementTypes: [],
		violationCount: 0,
		consistency: { title: 'Library opening times – Example Company', h1: 'Library opening times', navs: [], helpLinks: [], links: [] },
	},
};

// The worker's own gatherer, restated here so this smoke and the worker read
// the snapshot the same way.
const PAGES = Object.keys(SESSION_PAGES).map(key => {
	const record = SESSION_PAGES[key].consistency;
	return { url: key, title: record.title, h1: record.h1 };
});

check('the consistency collector now records the page’s first heading beside its title', (() => {
	const fake = {
		title: '  Library   opening times  ',
		querySelectorAll: selector => (selector === 'h1' ? [{ textContent: ' Library opening times ' }] : []),
	};
	const record = ScannerConsistency.collectConsistencyRecord(fake);
	return record.title === 'Library opening times' && record.h1 === 'Library opening times';
})());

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

function answer(titles) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ titles }) }, finish_reason: 'stop' }] } };
}

function normaliseRule(rule) {
	return ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
		pageUrl: 'https://example.test/',
		pageTitle: 'Example Company',
		browser: { name: 'Google Chrome', version: '138' },
		descriptions: {},
		recommendations: {},
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: [],
		capturedAt: '2026-08-20T09:00:00.000Z',
	}).needsReview;
}

(async function run() {
	console.log('AI page-title second opinion (F19)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewPageTitles({ client: clientFor(mock, config), config, pages: PAGES });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole sample', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildPageTitleContext(PAGES, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every sampled title travels', built.context.pageTitles.length === PAGES.length);
		check('each page’s first heading travels beside its title',
			built.context.pageHeadings.some(entry => entry.heading === 'Services'));
		check('no page address travels', !/example\.test/.test(JSON.stringify(body)));
		check('nothing is read from any page for this feature',
			!/<[a-z]+[ >]/i.test(JSON.stringify(built.context)));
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
		check('the titles are fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt names the failure shapes worth pointing out',
			/site name before the page name/.test(system));
		await mock.close();
	}

	// ---- 2. A narrowing the auditor made is obeyed -----------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				coach: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { pageHeadings: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildPageTitleContext(PAGES, config);
		check('switching the headings off keeps them out of the context',
			!('pageHeadings' in built.context), Object.keys(built.context).join(', '));
		await ScannerAiScanner.reviewPageTitles({ client: clientFor(mock, config), config, pages: PAGES });
		check('the headings never reached the service',
			!/Welcome to Example Company/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. Generic and duplicate readings become advisory items ---------
	{
		const mock = await startMockAi({
			completions: answer([
				{ title_index: 0, quality: 'duplicate', because: 'Two sample pages carry this exact title.', evidence_quote: 'Example Company' },
				{ title_index: 1, quality: 'generic', because: 'The title is the site name with nothing about the page.', evidence_quote: 'Example Company' },
				{ title_index: 2, quality: 'descriptive', because: 'The page name comes first and names the subject.', evidence_quote: 'Library opening times' },
				// An answer about a page that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{ title_index: 9, quality: 'generic', because: 'Invented.', evidence_quote: 'Example Company' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewPageTitles({ client: clientFor(mock, config), config, pages: PAGES });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one advisory rule carries both readings', !!result.rule && result.rule.nodes.length === 2);
		check('a descriptive reading adds nothing',
			!result.rule.nodes.some(node => /Library opening times/.test(node.failureSummary)));
		check('an answer about a page that was never sent is dropped', result.rule.nodes.length === 2);
		check('the rule carries no WCAG tag, which is what makes it advisory',
			result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps',
			result.rule.id === ScannerAiScanner.RULE_IDS.PAGE_TITLES
			&& !!ScannerReviewGuidance.REVIEW_GUIDANCE[result.rule.id]);
		await mock.close();
	}

	// ---- 4. Uncertain renders nothing ------------------------------------
	{
		const mock = await startMockAi({
			completions: answer(PAGES.map((page, index) => ({
				title_index: index, quality: 'uncertain', because: 'The title alone does not settle it.', evidence_quote: 'Example Company',
			}))),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewPageTitles({ client: clientFor(mock, config), config, pages: PAGES });
		check('an entirely uncertain pass produces nothing to review',
			result.ok === true && result.rule === null);
		await mock.close();
	}

	// ---- 5. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewPageTitles({ client: clientFor(mock, off), config: off, pages: PAGES });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewPageTitles({ client: clientFor(mock, config), config, pages: [] });
		check('a sample with no recorded title asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 6. Advisory all the way into the export -------------------------
	{
		const rule = {
			id: ScannerAiScanner.RULE_IDS.PAGE_TITLES,
			tags: [],
			help: ScannerAiScanner.PAGE_TITLE_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{ target: ['title'], html: '', failureSummary: 'AI second opinion – read as a repeated title: “Example Company”.' }],
		};
		const finding = normaliseRule(rule)[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the review guidance and the mapped checklist question',
			finding.checkGuidance === ScannerReviewGuidance.REVIEW_GUIDANCE[rule.id].check
			&& finding.workbenchQuestions.indexOf('q-p1-page-title') !== -1);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: SESSION_PAGES,
			findings: [finding],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', built.findings.length === 0);
		check('it exports as a manual-check pointer to the page-title check',
			built.manualChecks.length === 1
			&& built.manualChecks[0].questions.indexOf('q-p1-page-title') !== -1);
		check('the export validates', ScannerExport.validateScannerExport(built).length === 0,
			ScannerExport.validateScannerExport(built).join(' | '));

		const confirmed = JSON.parse(JSON.stringify(session));
		confirmed.findings[0].resolution = { outcome: 'finding', at: '2026-08-20T09:30:00.000Z' };
		const confirmedExport = ScannerExport.buildScannerExport(confirmed, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('confirming it still exports no finding', confirmedExport.findings.length === 0);
	}

	// ---- 7. The worker reads the snapshot and touches no page ------------
	{
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const route = worker.slice(worker.indexOf('async function aiRun('), worker.indexOf('// ---- Message routing ----'));
		check('the page-title route is answered before any tab is resolved',
			route.indexOf('FEATURES.PAGE_TITLES') !== -1
			&& orderedIn(route, 'FEATURES.PAGE_TITLES', 'activeScannableTab()'));
		check('the route is reachable only through one explicit message',
			/case 'scanner:ai-run':/.test(worker) && (worker.match(/respondWith\(aiRun\(message\)/g) || []).length === 1);
		check('no scan hook calls it', !/aiRun\(/.test(worker.slice(worker.indexOf('async function runScanPipeline('), worker.indexOf('async function aiClientFor('))));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI page-title checks passed');
	process.exit(failures ? 1 : 0);
}());
