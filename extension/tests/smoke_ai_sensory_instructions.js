/* Focused smoke for the sensory-instruction pass (AI catalogue F29,
   WCAG 1.3.3).

   A keyword pre-filter on this machine decides which sentences are even
   candidates: only text carrying a positional, shape, size, colour or sound
   word can travel, and everything else never leaves the page. What comes back
   is one untagged advisory pseudo-rule, which shared/export.js can never turn
   into a finding.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned here:
     - the pre-filter: a plain instruction never travels, a positional one
       does, and the cap holds;
     - the golden context: the candidate sentences and nothing else;
     - a `yes` verdict becomes one advisory review item quoting the sentence;
     - `no` and `uncertain` render nothing;
     - a quote that is not in the data drops the verdict whole;
     - a feature that is off refuses before anything leaves the machine;
     - advisory by construction: no WCAG tags, normalises advisory, an export
       refuses it as a finding and keeps it as a manual-check pointer.

   Run: node extension/tests/smoke_ai_sensory_instructions.js   (requires jsdom at the repo root) */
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

const FEATURE = ScannerAiScanner.FEATURES.SENSORY_INSTRUCTIONS;
const RULE_ID = ScannerAiScanner.RULE_IDS.SENSORY_INSTRUCTIONS;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the page -----------------------------------------------------------
const PLAIN_SENTENCE = 'Select Save when you have finished your application.';
const PAGE = `<!doctype html><html lang="en-GB"><body>
	<main>
		<p id="sensory">Select the round button on the right to continue.</p>
		<p id="plain">${PLAIN_SENTENCE}</p>
		<p id="mention">The council brand colour is green.</p>
		<ul><li id="listed">Press the large square icon below the map to zoom in.</li></ul>
		<script>var hidden = "Turn left at the roundabout.";</script>
	</main>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://example.test/apply' });
const sentences = ScannerAiPageContext.collectSensorySentences(dom.window.document);

check('a sentence carrying a positional word is a candidate',
	sentences.some(entry => /round button on the right/.test(entry.text)));
check('a sentence carrying shape and size words is a candidate',
	sentences.some(entry => /large square icon/.test(entry.text)));
check('a colour mentioned without an instruction is still a candidate for the model to answer no to',
	sentences.some(entry => /brand colour is green/.test(entry.text)));
check('a plain instruction never leaves the page',
	!sentences.some(entry => entry.text.indexOf('Select Save') !== -1),
	sentences.map(entry => entry.text).join(' | '));
check('script text is never walked',
	!sentences.some(entry => /roundabout/.test(entry.text)));
check('the pre-filter can be read on a bare string',
	ScannerAiPageContext.isSensoryCandidate('The red button on the left.') === true
	&& ScannerAiPageContext.isSensoryCandidate('Select Continue to carry on.') === false);

const floodDom = new JSDOM('<!doctype html><body>'
	+ Array.from({ length: 40 }, (_, i) => `<p>Sentence number ${i} names the button on the right.</p>`).join('')
	+ '</body>', { url: 'https://example.test/flood' });
check('the pre-filter stops at the manifest’s twenty sentences',
	ScannerAiPageContext.collectSensorySentences(floodDom.window.document).length === ScannerAiPageContext.SENTENCE_CAP);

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ sentences: list }) }, finish_reason: 'stop' }] } };
}

function normaliseRule(rule) {
	return ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
		pageUrl: 'https://example.test/apply',
		pageTitle: 'Apply',
		browser: { name: 'Google Chrome', version: '138' },
		descriptions: {},
		recommendations: {},
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: [],
		capturedAt: '2026-08-20T09:00:00.000Z',
	}).needsReview;
}

const SENSORY = sentences.findIndex(entry => /round button on the right/.test(entry.text));
const MENTION = sentences.findIndex(entry => /brand colour is green/.test(entry.text));
const LISTED = sentences.findIndex(entry => /large square icon/.test(entry.text));

(async function main() {
	console.log('AI sensory-instruction detection (F29)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewSensoryInstructions({ client: clientFor(mock, config), config, sentences });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildSensoryContext(sentences, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only the one field the manifest declares',
			Object.keys(built.context).length === 1 && declared.indexOf('sentences') !== -1);
		check('one entry per candidate sentence', built.context.sentences.length === sentences.length);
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
		check('a sentence the pre-filter rejected never reaches the service',
			prompt.indexOf(PLAIN_SENTENCE) === -1);
		check('the prompt names the case a model over-flags',
			/merely mentions a colour/.test(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the manifest declares no web address for this feature',
			FettleAi.featureById(FEATURE).sendsUrls === false);
		await mock.close();
	}

	// ---- 2. A yes verdict becomes one advisory review item ----------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ index: SENSORY, sensory_dependent: 'yes', which_sense: 'shape and position', evidence_quote: sentences[SENSORY].text },
				{ index: MENTION, sensory_dependent: 'no', which_sense: '', evidence_quote: sentences[MENTION].text },
				{ index: LISTED, sensory_dependent: 'uncertain', which_sense: 'shape', evidence_quote: sentences[LISTED].text },
				// A verdict about a sentence that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{ index: 41, sensory_dependent: 'yes', which_sense: 'colour', evidence_quote: sentences[SENSORY].text },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewSensoryInstructions({ client: clientFor(mock, config), config, sentences });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one advisory rule carries the one sensory reading',
			!!result.rule && result.rule.nodes.length === 1, JSON.stringify(result.rule));
		check('the review item quotes the sentence and names the sense',
			/round button on the right/.test(result.rule.nodes[0].failureSummary)
			&& /shape and position/.test(result.rule.nodes[0].failureSummary));
		check('a no reading adds nothing',
			!result.rule.nodes.some(node => /brand colour is green/.test(node.failureSummary)));
		check('an uncertain reading adds nothing',
			!result.rule.nodes.some(node => /large square icon/.test(node.failureSummary)));
		check('a verdict about a sentence that was never sent is dropped', result.rule.nodes.length === 1);
		check('the rule carries no WCAG tag, which is what makes it advisory',
			Array.isArray(result.rule.tags) && result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps',
			result.rule.id === RULE_ID && !!ScannerReviewGuidance.REVIEW_GUIDANCE[RULE_ID]);
		await mock.close();
	}

	// ---- 3. An ungrounded quote, and an entirely uncertain pass -----------
	{
		const mock = await startMockAi({
			completions: answer([
				{ index: SENSORY, sensory_dependent: 'yes', which_sense: 'colour', evidence_quote: 'A sentence that is not on the page.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewSensoryInstructions({ client: clientFor(mock, config), config, sentences });
		check('an answer whose quote is not on the page produces no rule', result.rule === null);
		await mock.close();

		const uncertainMock = await startMockAi({
			completions: answer(sentences.map((entry, index) => ({
				index, sensory_dependent: 'uncertain', which_sense: '', evidence_quote: entry.text,
			}))),
		});
		const uncertainConfig = Object.assign(configFor(), { baseUrl: uncertainMock.url });
		const uncertain = await ScannerAiScanner.reviewSensoryInstructions({
			client: clientFor(uncertainMock, uncertainConfig), config: uncertainConfig, sentences,
		});
		check('an entirely uncertain pass produces nothing to review',
			uncertain.ok === true && uncertain.rule === null);
		await uncertainMock.close();
	}

	// ---- 4. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewSensoryInstructions({ client: clientFor(mock, off), config: off, sentences });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewSensoryInstructions({ client: clientFor(mock, config), config, sentences: [] });
		check('a page whose text carries no sensory word asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 5. Advisory all the way into the export --------------------------
	{
		const rule = {
			id: RULE_ID,
			tags: [],
			help: ScannerAiScanner.SENSORY_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{
				target: ['#sensory'],
				html: '<p id="sensory">Select the round button on the right to continue.</p>',
				failureSummary: 'AI second opinion – read as depending on shape and position: “Select the round button on the right to continue.”.',
			}],
		};
		const review = normaliseRule(rule);
		check('the pseudo-rule normalises into one needs-review result', review.length === 1);
		const finding = review[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the review guidance and the mapped checklist question',
			finding.checkGuidance === ScannerReviewGuidance.REVIEW_GUIDANCE[RULE_ID].check
			&& finding.workbenchQuestions.indexOf('q-p1-sensory-instructions') !== -1);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/apply': { url: 'https://example.test/apply', title: 'Apply', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};

		const unresolved = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', unresolved.findings.length === 0);
		check('it exports as a manual-check pointer instead',
			unresolved.manualChecks.length === 1
			&& unresolved.manualChecks[0].questions.indexOf('q-p1-sensory-instructions') !== -1);

		const confirmed = JSON.parse(JSON.stringify(session));
		confirmed.findings[0].resolution = { outcome: 'finding', at: '2026-08-20T09:30:00.000Z' };
		const confirmedExport = ScannerExport.buildScannerExport(confirmed, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('confirming it still exports no finding', confirmedExport.findings.length === 0);
		check('confirming it keeps the pointer, so the judgement is not lost',
			confirmedExport.manualChecks.length === 1);
		check('the export validates', ScannerExport.validateScannerExport(confirmedExport).length === 0,
			ScannerExport.validateScannerExport(confirmedExport).join(' | '));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI sensory-instruction checks passed');
	process.exit(failures ? 1 : 0);
}());
