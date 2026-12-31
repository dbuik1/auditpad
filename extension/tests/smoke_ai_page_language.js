/* Focused smoke for the page-language second opinion (AI catalogue F21, WCAG 3.1.1).

   The page declares a language; F20's gather already reads the page, and F21
   rides the same read with one 400-character sample of the main text. The
   answer can only ever become an untagged advisory review item, which
   shared/export.js can never turn into a finding.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned here:
     - the sample: one capped run of main text, sharing F20's collection;
     - the golden context: only the two declared fields, fenced as data;
     - a mismatch becomes one advisory pseudo-rule on the 3.1.1 check;
     - a match, an uncertain answer and an ungrounded quote render nothing;
     - an answer naming the declared language as the detected one renders
       nothing — en-GB against en is the same language;
     - refusals reach the service not at all;
     - the review item is advisory all the way into an export.

   Run: node extension/tests/smoke_ai_page_language.js   (requires jsdom at the repo root) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { JSDOM } = require('jsdom');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerAiPageContext = require(path.join(ROOT, 'shared', 'ai-page-context.js'));
const ScannerNormalise = require(path.join(ROOT, 'shared', 'normalise.js'));
const ScannerReviewGuidance = require(path.join(ROOT, 'shared', 'review-guidance.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.PAGE_LANGUAGE;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the page -----------------------------------------------------------
// Declares English; the main text is French. A nav item and a footer sit
// outside <main>, and one aside already declares its own language.
const PAGE = `<!doctype html><html lang="en-GB"><head><title>Accueil</title></head><body>
	<nav><p>Navigation repeated on every page of this website goes here.</p></nav>
	<main>
		<p>Nous vous remercions de votre visite sur ce site. Vous trouverez ici les horaires d'ouverture de la bibliotheque.</p>
		<p>Les demandes de renseignements peuvent etre envoyees par le formulaire de contact ci-dessous.</p>
		<aside lang="cy"><p>Mae'r llyfrgell ar agor bob dydd o ddydd Llun i ddydd Sadwrn yr wythnos hon.</p></aside>
	</main>
	<footer><p>Footer text that is not part of the page's own main content at all.</p></footer>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://example.test/accueil' });
const collected = ScannerAiPageContext.collectLanguageRuns(dom.window.document);

check('the same gather that collects F20’s passages returns F21’s sample',
	typeof collected.mainTextSample === 'string' && collected.mainTextSample.length > 0
	&& Array.isArray(collected.runs));
check('the sample is the main region’s text, not the whole page',
	/Nous vous remercions/.test(collected.mainTextSample)
	&& !/Navigation repeated/.test(collected.mainTextSample)
	&& !/Footer text/.test(collected.mainTextSample),
	collected.mainTextSample);
check('a passage that already declares its own language is left out of the sample',
	!/llyfrgell/.test(collected.mainTextSample));
check('the sample is capped at the manifest’s four hundred characters',
	collected.mainTextSample.length <= ScannerAiPageContext.MAIN_SAMPLE_CAP
	&& ScannerAiPageContext.MAIN_SAMPLE_CAP === FettleAi.featureById(FEATURE).cap.charsPerItem);

// A page with no <main> still has text to read.
const bodyOnly = new JSDOM('<!doctype html><html lang="en"><body><p>A paragraph of ordinary running text sitting directly in the body of the page.</p></body></html>');
check('a page with no main region still yields a sample',
	/ordinary running text/.test(ScannerAiPageContext.collectLanguageRuns(bodyOnly.window.document).mainTextSample));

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

function run(config, mock, overrides) {
	return ScannerAiScanner.reviewPageLanguage(Object.assign({
		client: clientFor(mock, config),
		config,
		declaredLanguage: collected.declaredLanguage,
		mainTextSample: collected.mainTextSample,
	}, overrides || {}));
}

const QUOTE = 'Nous vous remercions de votre visite';

(async function main() {
	console.log('AI page-language second opinion (F21)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer({ declared: 'en-GB', detected: 'French', matches: 'uncertain', because: 'x', evidence_quote: QUOTE }) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await run(config, mock);

		const sent = mock.requests[0];
		const body = sent && sent.body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildPageLanguageContext(collected.declaredLanguage, collected.mainTextSample, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1)
			&& Object.keys(built.context).length === declared.length,
			Object.keys(built.context).join(', '));
		check('the declared language travels as the page gave it', built.context.declaredLanguage === 'en-GB');
		check('exactly one sample travels', typeof built.context.mainTextSample === 'string');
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
		check('the page text is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt names the loan words a model over-flags', /loan words/i.test(system));
		check('no page address and no screenshot travel',
			!/example\.test/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 2. A mismatch becomes one advisory pseudo-rule -------------------
	{
		const mock = await startMockAi({
			completions: answer({
				declared: 'en-GB',
				detected: 'French',
				matches: 'no',
				because: 'The sample is written in French throughout.',
				evidence_quote: QUOTE,
			}),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('the reading names both languages',
			!!result.reading && result.reading.declared === 'en-GB' && result.reading.detected === 'French'
			&& result.reading.matches === false);
		check('one advisory rule carries the mismatch', !!result.rule && result.rule.nodes.length === 1);
		check('the review item says an AI service produced it',
			/AI second opinion/.test(result.rule.nodes[0].failureSummary));
		check('the rule carries no WCAG tag, which is what makes it advisory',
			Array.isArray(result.rule.tags) && result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps to the 3.1.1 check',
			result.rule.id === ScannerAiScanner.RULE_IDS.PAGE_LANGUAGE
			&& !!ScannerReviewGuidance.REVIEW_GUIDANCE[result.rule.id]
			&& ScannerReviewGuidance.REVIEW_GUIDANCE[result.rule.id].questions.indexOf('q-p5-page-language') !== -1);
		await mock.close();
	}

	// ---- 3. Everything that renders nothing --------------------------------
	const nothing = [
		['a matching answer', { declared: 'en-GB', detected: 'English', matches: 'yes', because: 'It is English.', evidence_quote: QUOTE }],
		['an uncertain answer', { declared: 'en-GB', detected: 'French', matches: 'uncertain', because: 'Too short to settle.', evidence_quote: QUOTE }],
		['an answer whose quote is not in the data', { declared: 'en-GB', detected: 'French', matches: 'no', because: 'Invented.', evidence_quote: 'A sentence that was never on the page.' }],
		['an answer about another page’s declaration', { declared: 'de', detected: 'French', matches: 'no', because: 'Invented.', evidence_quote: QUOTE }],
		['an answer naming the declared language as the detected one', { declared: 'en-GB', detected: 'English', matches: 'no', because: 'Confused.', evidence_quote: QUOTE }],
		['an answer naming a regional variant of the declared language', { declared: 'en-GB', detected: 'en-US', matches: 'no', because: 'Confused.', evidence_quote: QUOTE }],
	];
	for (const [label, payload] of nothing) {
		const mock = await startMockAi({ completions: answer(payload) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check(`${label} produces no rule and no line`,
			result.ok === true && result.rule === null && result.reading === null,
			JSON.stringify(result));
		await mock.close();
	}

	// ---- 4. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer({ declared: '', detected: '', matches: 'uncertain', because: '', evidence_quote: QUOTE }) });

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
		const noLang = await run(config, mock, { declaredLanguage: '' });
		check('a page that declares no language asks nothing',
			noLang.ok === false && noLang.reason === 'no-evidence');
		const noText = await run(config, mock, { mainTextSample: 'Too short.' });
		check('a sample too short to read a language from asks nothing',
			noText.ok === false && noText.reason === 'no-evidence');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 5. A service failure is a quiet no --------------------------------
	{
		const mock = await startMockAi({ completions: { status: 500, json: { error: 'no' } } });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check('a failing service returns a refusal rather than throwing',
			result.ok === false && !!result.reason);
		await mock.close();
	}

	// ---- 6. Advisory all the way into the export ---------------------------
	{
		const rule = {
			id: ScannerAiScanner.RULE_IDS.PAGE_LANGUAGE,
			tags: [],
			help: ScannerAiScanner.PAGE_LANGUAGE_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{ target: ['html'], html: '', failureSummary: 'AI second opinion – declared as “en-GB”, read as French.' }],
		};
		const review = ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
			pageUrl: 'https://example.test/accueil',
			pageTitle: 'Accueil',
			browser: { name: 'Google Chrome', version: '138' },
			descriptions: {},
			recommendations: {},
			reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
			reviewRuleIds: [],
			capturedAt: '2026-08-20T09:00:00.000Z',
		}).needsReview;
		check('the pseudo-rule normalises into one needs-review result', review.length === 1);
		const finding = review[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the mapped checklist question',
			finding.workbenchQuestions.indexOf('q-p5-page-language') !== -1);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/accueil': { url: 'https://example.test/accueil', title: 'Accueil', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', built.findings.length === 0);
		check('it exports as a manual-check pointer instead',
			built.manualChecks.length === 1
			&& built.manualChecks[0].questions.indexOf('q-p5-page-language') !== -1);
		check('the export validates', ScannerExport.validateScannerExport(built).length === 0,
			ScannerExport.validateScannerExport(built).join(' | '));
	}

	// ---- 7. The panel and worker wiring ------------------------------------
	{
		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		check('the action sits beside the language-of-parts action',
			/FEATURES\.PAGE_LANGUAGE, label: contentText\('ai\.advisory\.action\.pageLanguage'\)/.test(panel));
		check('the worker answers it from the same one read of the page',
			/FEATURES\.PAGE_LANGUAGE[\s\S]{0,400}mainTextSample: page\.mainTextSample/.test(worker));
		check('the content script hands the sample back with the passages',
			/mainTextSample: language\.mainTextSample/.test(fs.readFileSync(path.join(ROOT, 'content', 'content-script.js'), 'utf8')));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI page-language checks passed');
	process.exit(failures ? 1 : 0);
}());
