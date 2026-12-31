/* Focused smoke for the consistency-flag second opinion (AI catalogue F24,
   WCAG 3.2.3 / 3.2.4 / 3.2.6).

   ScannerConsistency.analyseConsistency decides what is flagged; the AI is
   asked only whether a flagged difference is one a user would trip over or a
   legitimate difference between page types. Its answers are panel-memory
   annotations beside flags they cannot change.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: the flags the Docs & site review shows, each
       under its index in the whole analysis, the per-page navigation
       sequences and the help links, with paths in place of every site
       address;
     - the page-title flags (2.4.2) never travel, since the page-title check
       shows them, and a verdict naming one is dropped;
     - `real` and `legitimate-difference` annotate; `uncertain` renders
       nothing;
     - the helpLinks option switched off keeps help links out of the context
       and the builder tolerates their absence;
     - a quote that is not in the data drops the verdict whole;
     - refusals reach the service zero times, a sample flagged only for its
       page titles among them;
     - the deterministic flags are byte-identical before and after the run.

   Run: node extension/tests/smoke_ai_consistency_review.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerConsistency = require(path.join(ROOT, 'shared', 'consistency.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.CONSISTENCY_FLAGS;
const ORIGIN = 'https://council.example.test';

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// A session's page records, each carrying the consistency snapshot every scan
// already writes. Two pages share a navigation and a title; the checkout step
// drops the navigation.
function page(url, title, navs, helpLinks, links) {
	return {
		url: `${ORIGIN}${url}`,
		title,
		consistency: { title, h1: title, navs, helpLinks, links },
	};
}

const NAV = ['Home', 'Parks', 'Bins', 'Contact'];
const pages = {
	[`${ORIGIN}/`]: page('/', 'Home', [NAV], [{ text: 'Contact us', href: `${ORIGIN}/contact`, region: 'footer' }],
		[{ href: `${ORIGIN}/bins`, text: 'Bin collections' }]),
	[`${ORIGIN}/parks`]: page('/parks', 'Home', [NAV], [{ text: 'Contact us', href: `${ORIGIN}/contact`, region: 'footer' }],
		[{ href: `${ORIGIN}/bins`, text: 'Rubbish and recycling' }]),
	[`${ORIGIN}/pay/step-2`]: page('/pay/step-2', 'Payment details', [['Cancel payment']],
		[{ text: 'Help with payments', href: `${ORIGIN}/help`, region: 'main' }], []),
};

const analysis = ScannerConsistency.analyseConsistency(pages);
const BEFORE = JSON.stringify(analysis);

check('the deterministic analysis raises flags to review', analysis.flags.length >= 2,
	analysis.flags.map(flag => flag.type).join(', '));
check('the navigation difference is one of them',
	analysis.flags.some(flag => flag.type === 'nav-differs'));
check('a destination named two ways is another',
	analysis.flags.some(flag => flag.type === 'inconsistent-identification'));
const TITLE_FLAG = analysis.flags.findIndex(flag => flag.type === 'duplicate-title');
check('two pages sharing a title is the first, for the page-title check',
	TITLE_FLAG === 0 && analysis.flags[TITLE_FLAG].wcag === '2.4.2');
// The flags the Docs & site review shows, by their index in the whole
// analysis.
const SHOWN = analysis.flags.map((flag, index) => index).filter(index => analysis.flags[index].wcag !== '2.4.2');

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ flags: list }) }, finish_reason: 'stop' }] } };
}

const NAV_FLAG = analysis.flags.findIndex(flag => flag.type === 'nav-differs');
const NAME_FLAG = analysis.flags.findIndex(flag => flag.type === 'inconsistent-identification');

(async function main() {
	console.log('AI consistency-flag review (F24)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewConsistencyFlags({ client: clientFor(mock, config), config, analysis, pages });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildConsistencyContext(analysis, pages, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every flag the review shows travels once, keyed by its index in the whole analysis',
			JSON.stringify(built.context.flagMessages.map(entry => entry.flag_index)) === JSON.stringify(SHOWN)
			&& built.context.flagMessages.every(entry => entry.flagType === analysis.flags[entry.flag_index].type),
			JSON.stringify(built.context.flagMessages.map(entry => [entry.flag_index, entry.flagType])));
		check('the navigation sequences travel per page',
			built.context.navigationSequences.length === 3
			&& built.context.navigationSequences.some(entry => entry.navigation.join('|') === NAV.join('|')));
		check('the help links travel with their region',
			built.context.helpLinks.some(entry => entry.links.some(link => link.region === 'footer')));

		const sent = JSON.stringify(body);
		check('no site address reaches the service', sent.indexOf(ORIGIN) === -1, sent.slice(0, 400));
		check('the page-title flags never travel',
			!built.context.flagMessages.some(entry => entry.criterion === '2.4.2') && sent.indexOf('share the title') === -1);
		check('the paths do travel', /\/contact/.test(sent) && /\/bins/.test(sent));
		check('the flag message keeps its path after the origin is stripped',
			built.context.flagMessages.some(entry => /Links to \/bins/.test(entry.message)),
			JSON.stringify(built.context.flagMessages.map(entry => entry.message)));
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
		check('the page data is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt names the legitimate differences a model over-flags',
			/checkout step/.test(ScannerAiScanner.PROMPTS[FEATURE]));
		await mock.close();
	}

	// ---- 2. The help-links option switched off ---------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				coach: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { helpLinks: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildConsistencyContext(analysis, pages, config);
		check('switching help links off keeps them out of the context',
			!('helpLinks' in built.context), Object.keys(built.context).join(', '));
		check('the flags and navigation sequences still travel',
			built.context.flagMessages.length === SHOWN.length
			&& built.context.navigationSequences.length === 3);
		await ScannerAiScanner.reviewConsistencyFlags({ client: clientFor(mock, config), config, analysis, pages });
		check('the help link never reached the service',
			!/Help with payments/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. Verdicts annotate; uncertain renders nothing ------------------
	{
		const quoteFor = index => analysis.flags[index].message.replace(/https?:\/\/[^\s/"'<>]*/g, '');
		const mock = await startMockAi({
			completions: answer([
				{ flag_index: NAV_FLAG, assessment: 'legitimate-difference', because: 'A payment step drops the main navigation on purpose.', evidence_quote: quoteFor(NAV_FLAG) },
				{ flag_index: NAME_FLAG, assessment: 'uncertain', because: 'The two names may describe different services.', evidence_quote: quoteFor(NAME_FLAG) },
				// A verdict about a flag that was never raised, and one about a
				// flag that was never sent, each with a quote that is in the
				// data. Both are dropped whole.
				{ flag_index: 40, assessment: 'real', because: 'Invented.', evidence_quote: quoteFor(NAV_FLAG) },
				{ flag_index: TITLE_FLAG, assessment: 'real', because: 'Invented.', evidence_quote: quoteFor(NAV_FLAG) },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewConsistencyFlags({ client: clientFor(mock, config), config, analysis, pages });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one verdict survives', result.verdicts.length === 1, JSON.stringify(result.verdicts));
		check('it names the flag it is about, by its index in the whole analysis',
			result.verdicts[0].flagIndex === NAV_FLAG && result.verdicts[0].flagType === 'nav-differs'
			&& result.verdicts[0].assessment === 'legitimate-difference');
		check('an uncertain reading annotates nothing',
			!result.verdicts.some(verdict => verdict.flagIndex === NAME_FLAG));
		check('a verdict about a flag that was never raised is dropped',
			!result.verdicts.some(verdict => verdict.flagIndex === 40));
		check('a verdict about a page-title flag, which was never sent, is dropped',
			!result.verdicts.some(verdict => verdict.flagIndex === TITLE_FLAG));

		const index = ScannerAiScanner.consistencyVerdictIndex(result.verdicts);
		check('the lookup answers for the annotated flag only',
			!!ScannerAiScanner.consistencyVerdictFor(index, NAV_FLAG)
			&& ScannerAiScanner.consistencyVerdictFor(index, NAME_FLAG) === null);
		await mock.close();
	}

	// ---- 4. An ungrounded quote drops the verdict whole -------------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ flag_index: NAV_FLAG, assessment: 'real', because: 'Invented.', evidence_quote: 'A sentence no page carries.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewConsistencyFlags({ client: clientFor(mock, config), config, analysis, pages });
		check('an answer whose quote is not in the data is dropped whole', result.verdicts.length === 0);
		await mock.close();
	}

	// ---- 5. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewConsistencyFlags({ client: clientFor(mock, off), config: off, analysis, pages });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewConsistencyFlags({
			client: clientFor(mock, config), config, analysis: { pageCount: 1, flags: [] }, pages: {},
		});
		check('a sample with no difference flagged asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		const titlePages = {
			[`${ORIGIN}/a`]: page('/a', 'Council', [NAV], [], []),
			[`${ORIGIN}/b`]: page('/b', 'Council', [NAV], [], []),
		};
		const titlesOnly = ScannerConsistency.analyseConsistency(titlePages);
		const titled = await ScannerAiScanner.reviewConsistencyFlags({
			client: clientFor(mock, config), config, analysis: titlesOnly, pages: titlePages,
		});
		check('a sample flagged only for its page titles asks nothing',
			titlesOnly.flags.length === 1 && titlesOnly.flags[0].wcag === '2.4.2'
			&& titled.ok === false && titled.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 6. The deterministic flags are untouched -------------------------
	check('the consistency analysis is byte-identical after every run',
		JSON.stringify(analysis) === BEFORE);
	check('this feature emits no rule, so no verdict can reach an export',
		ScannerAiScanner.RULE_IDS.CONSISTENCY_FLAGS === undefined);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI consistency-review checks passed');
	process.exit(failures ? 1 : 0);
}());
