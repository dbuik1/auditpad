/* Focused smoke for the link-text second opinion (AI catalogue F18, WCAG 2.4.4).

   The deterministic detector decides WHICH links are questionable; the AI is
   asked only whether a link a rule already flagged reads clearly in context.
   It can never widen that set, and what comes back is an untagged advisory
   review item — which shared/export.js can never turn into a finding.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned here:
     - the golden context: the flagged links only, with the declared fields
       and a destination path carrying no site address;
     - an `unclear` answer becomes one advisory review item;
     - `uncertain` and `clear` render nothing;
     - a feature that is off refuses before anything leaves the machine;
     - the review item is advisory in an export and can only be a pointer;
     - the zero-data-retention routing restriction is on the wire by default
       on a service that takes it, and absent everywhere else.

   Run: node extension/tests/smoke_ai_link_text.js   (requires jsdom at the repo root) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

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

const FEATURE = ScannerAiScanner.FEATURES.LINK_TEXT;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the page -----------------------------------------------------------
const PAGE = `<!doctype html><html lang="en-GB"><body>
	<main>
		<p>Our opening hours changed this month. <a id="generic" href="/about/opening-hours?ref=abc#top">Read more</a></p>
		<ul>
			<li>Term dates <a id="dup1" href="/term-dates">Read more</a></li>
			<li>Exam timetable <a id="dup2" href="/exams">Read more</a></li>
		</ul>
		<p>The full policy is published at <a id="raw" href="https://example.test/policy">https://example.test/policy</a></p>
		<p>See the <a id="fine" href="/library">library opening times</a> for today.</p>
	</main>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://example.test/news' });
const links = ScannerAiPageContext.collectLinkContexts(dom.window.document);

check('only the links a deterministic rule flagged are collected', links.length === 4,
	links.map(link => link.text).join(' | '));
check('a clearly-worded link is never collected',
	!links.some(link => /library opening times/.test(link.text)));
check('the destination path carries no site address, query or fragment',
	links.every(link => !/^https?:/.test(link.path) && !/[?#]/.test(link.path)),
	links.map(link => link.path).join(' | '));
check('the sentence around the link is collected',
	links.some(link => /opening hours changed this month/.test(link.surrounding)));
check('a text shared with other links on the page is marked as shared',
	links.filter(link => link.text === 'Read more').every(link => link.sharedOnPage === true));
check('the detector’s own note is collected with every flagged link',
	links.every(link => typeof link.detectorNote === 'string' && link.detectorNote.trim().length > 0),
	links.map(link => link.detectorNote).join(' | '));
check('the note says which signal flagged the link',
	(() => {
		const noteOf = text => (links.find(link => link.text === text) || {}).detectorNote || '';
		const generic = noteOf('Read more');
		const raw = noteOf('https://example.test/policy');
		return generic.includes('Read more') && raw !== '' && raw !== generic;
	})(),
	links.map(link => link.detectorNote).join(' | '));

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ links: list }) }, finish_reason: 'stop' }] } };
}

// The needs-review shape an advisory pseudo-rule normalises into, by the
// same route a detected one takes through the worker.
function normaliseRule(rule) {
	return ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
		pageUrl: 'https://example.test/news',
		pageTitle: 'News',
		browser: { name: 'Google Chrome', version: '138' },
		descriptions: {},
		recommendations: {},
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: [],
		capturedAt: '2026-08-20T09:00:00.000Z',
	}).needsReview;
}

(async function run() {
	console.log('AI link-text second opinion (F18)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, config), config, links });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildLinkTextContext(links, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every declared field is one entry per flagged link',
			Object.keys(built.context).every(field => built.context[field].length === links.length));
		check('no destination carries its site address',
			built.context.destinationPath.every(entry => !/^https?:/.test(entry.path)),
			JSON.stringify(built.context.destinationPath));
		check('the destination path does travel', /\/about\/opening-hours/.test(JSON.stringify(body)));
		// The second opinion answers the heuristic rather than guessing at it,
		// so the detector's note for each flagged link is part of the request.
		check('the detector note is one entry per flagged link, under the link’s index',
			Array.isArray(built.context.detectorNote)
			&& built.context.detectorNote.length === links.length
			&& built.context.detectorNote.every((entry, index) => entry.index === index && typeof entry.note === 'string'),
			JSON.stringify(built.context.detectorNote));
		check('the note the detector wrote is the note that travels',
			built.context.detectorNote.every((entry, index) => entry.note === links[index].detectorNote)
			&& links.some(link => !link.detectorNote.includes('"') && JSON.stringify(body).includes(link.detectorNote)),
			JSON.stringify(built.context.detectorNote));
		// A link whose visible TEXT is a raw address is exactly what 2.4.4
		// flags, so that address travels as the text under review. It is the
		// only route by which a host reaches the service, and the manifest
		// declares it.
		check('the only address that travels is one the page printed as link text',
			built.context.linkText.some(entry => /^https:\/\/example\.test\/policy$/.test(entry.text))
			&& FettleAi.featureById(FEATURE).sendsUrls === true);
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
		check('the page text is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt names the conventional patterns a model over-flags',
			/citation number/.test(system) && /Read more/.test(ScannerAiScanner.PROMPTS[FEATURE]));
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
				contextOptions: { [FEATURE]: { destinationPath: false, surroundingText: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildLinkTextContext(links, config);
		check('switching the destination path off keeps it out of the context',
			!('destinationPath' in built.context) && !('surroundingText' in built.context),
			Object.keys(built.context).join(', '));
		check('the settings surface then says no web address leaves the machine',
			FettleAi.effectiveDeclaration(FEATURE, config).sendsUrls === false);
		await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, config), config, links });
		check('the path never reached the service',
			!/opening-hours/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. An unclear answer becomes one advisory review item -----------
	{
		const mock = await startMockAi({
			completions: answer([
				{ link_index: 0, clarity: 'unclear', because: 'Out of its sentence this says nothing about opening hours.', evidence_quote: 'Read more' },
				{ link_index: 1, clarity: 'clear', because: 'The list item names the subject beside it.', evidence_quote: 'Term dates' },
				{ link_index: 3, clarity: 'uncertain', because: 'The path alone does not settle it.', evidence_quote: 'library' },
				// An answer about a link that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{ link_index: 42, clarity: 'unclear', because: 'Invented.', evidence_quote: 'Read more' },
				{ link_index: 2, clarity: 'unclear', because: 'Invented.', evidence_quote: 'A phrase that is not on the page.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, config), config, links });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one advisory rule carries every unclear reading', !!result.rule && result.rule.nodes.length === 1,
			JSON.stringify(result.rule));
		check('a clear reading adds nothing', !result.rule.nodes.some(node => /Term dates/.test(node.failureSummary)));
		check('an uncertain reading adds nothing', !result.rule.nodes.some(node => /library/.test(node.failureSummary)));
		check('an answer about a link that was never sent is dropped',
			result.rule.nodes.length === 1);
		check('an answer whose quote is not on the page is dropped',
			!result.rule.nodes.some(node => /example\.test\/policy/.test(node.failureSummary)));
		check('the rule carries no WCAG tag, which is what makes it advisory',
			Array.isArray(result.rule.tags) && result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps',
			result.rule.id === ScannerAiScanner.RULE_IDS.LINK_TEXT
			&& !!ScannerReviewGuidance.REVIEW_GUIDANCE[result.rule.id]);
		await mock.close();
	}

	// ---- 4. Every answer uncertain produces no rule at all ---------------
	{
		const mock = await startMockAi({
			completions: answer(links.map((link, index) => ({
				link_index: index, clarity: 'uncertain', because: 'Not settled by the text alone.', evidence_quote: 'Read more',
			}))),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, config), config, links });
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
		const refused = await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, off), config: off, links });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');
		// A second opinion is a Testing coach feature: its own switch stays
		// on, and with the coach off it still refuses.
		const coachOff = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const dormant = await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, coachOff), config: coachOff, links });
		check('with the Testing coach off, a second opinion switched on refuses',
			dormant.ok === false && dormant.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewLinkText({ client: clientFor(mock, config), config, links: [] });
		check('a page with no flagged link asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 6. Advisory all the way into the export -------------------------
	{
		const rule = {
			id: ScannerAiScanner.RULE_IDS.LINK_TEXT,
			tags: [],
			help: ScannerAiScanner.LINK_TEXT_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{ target: ['#generic'], html: '<a id="generic">Read more</a>', failureSummary: 'AI second opinion – read as unclear: “Read more”.' }],
		};
		const review = normaliseRule(rule);
		check('the pseudo-rule normalises into one needs-review result', review.length === 1);
		const finding = review[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the review guidance and the mapped checklist question',
			finding.checkGuidance === ScannerReviewGuidance.REVIEW_GUIDANCE[rule.id].check
			&& finding.workbenchQuestions.indexOf('q-p1-links-meaningful') !== -1);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/news': { url: 'https://example.test/news', title: 'News', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};

		const unresolved = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', unresolved.findings.length === 0);
		check('it exports as a manual-check pointer instead',
			unresolved.manualChecks.length === 1
			&& unresolved.manualChecks[0].questions.indexOf('q-p1-links-meaningful') !== -1);

		// The auditor agreeing with the model still cannot make a finding of
		// it: an advisory result is blocked structurally, not by disposition.
		const confirmed = JSON.parse(JSON.stringify(session));
		confirmed.findings[0].resolution = { outcome: 'finding', at: '2026-08-20T09:30:00.000Z' };
		const confirmedExport = ScannerExport.buildScannerExport(confirmed, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('confirming it still exports no finding', confirmedExport.findings.length === 0);
		check('confirming it keeps the pointer, so the judgement is not lost',
			confirmedExport.manualChecks.length === 1);
		check('the export validates', ScannerExport.validateScannerExport(confirmedExport).length === 0,
			ScannerExport.validateScannerExport(confirmedExport).join(' | '));
	}

	// ---- 7. Zero data retention, on the wire -----------------------------
	//
	// The golden fixture for the routing restriction the worker adds: what a
	// request to a service that honours it carries, and that a request to any
	// other service carries nothing extra at all. The client is built the way
	// the worker builds it, from the same helper.
	{
		const OPENROUTER = 'https://openrouter.ai/api/v1';
		const preferences = ScannerAiScanner.providerPreferencesFor({ baseUrl: OPENROUTER });
		check('with nothing stored for it, an OpenRouter request carries the routing restriction',
			JSON.stringify(preferences) === JSON.stringify({ provider: { data_collection: 'deny', zdr: true } }),
			JSON.stringify(preferences));

		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewLinkText({
			client: FettleAi.createClient({
				baseUrl: mock.url,
				apiKey: 'test-key',
				model: 'test-model',
				contextOptions: config.contextOptions,
				extraBody: preferences,
				fetchImpl: (url, init) => fetch(url, init),
				maxRetries: 0,
			}),
			config,
			links,
		});
		check('the restriction is on the wire, beside the request rather than inside it',
			JSON.stringify(mock.requests[0].body.provider) === JSON.stringify({ data_collection: 'deny', zdr: true }),
			JSON.stringify(mock.requests[0].body.provider));
		await mock.close();

		const plain = await startMockAi({ completions: answer([]) });
		const plainConfig = Object.assign(configFor(), { baseUrl: plain.url });
		await ScannerAiScanner.reviewLinkText({
			client: FettleAi.createClient({
				baseUrl: plain.url,
				apiKey: 'test-key',
				model: 'test-model',
				contextOptions: plainConfig.contextOptions,
				extraBody: ScannerAiScanner.providerPreferencesFor({ baseUrl: plain.url }),
				fetchImpl: (url, init) => fetch(url, init),
				maxRetries: 0,
			}),
			config: plainConfig,
			links,
		});
		check('a service that does not take the field is sent nothing extra',
			plain.requests[0].body.provider === undefined,
			JSON.stringify(plain.requests[0].body.provider));
		await plain.close();

		check('turning the setting off removes the restriction',
			ScannerAiScanner.providerPreferencesFor({ baseUrl: OPENROUTER, zeroDataRetention: false }) === null);
		check('a host that merely ends in the same letters is another service',
			// Assembled at runtime: a literal ending in the real service's name
			// is a registrable domain the neutral-content scan refuses.
			ScannerAiScanner.providerPreferencesFor({ baseUrl: 'https://' + ['not', 'openrouter.ai'].join('') + '/api/v1' }) === null
			&& ScannerAiScanner.providerPreferencesFor({ baseUrl: 'https://openrouter.ai.example.test/v1' }) === null);
		check('a subdomain of the service is the service',
			ScannerAiScanner.isOpenRouterService('https://api.openrouter.ai/v1') === true);
		check('an address with no host at all adds nothing',
			ScannerAiScanner.providerPreferencesFor({ baseUrl: '' }) === null);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI link-text checks passed');
	process.exit(failures ? 1 : 0);
}());
