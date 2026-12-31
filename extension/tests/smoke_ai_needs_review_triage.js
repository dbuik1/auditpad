/* Focused smoke for the needs-review queue triage (AI catalogue F26).

   This is the Scanner-side twin of the Workbench's F07, run before export
   rather than after import. It points; it never decides. Nothing here
   resolves an item, sets a disposition or reaches the session, and a triaged
   item carries no suggestion into the export.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: only the three declared fields, at most five items,
       each one fenced as data;
     - a confident answer renders a pointer with a suggested outcome;
     - a low or uncertain answer renders what to check and NO outcome;
     - an ungrounded quote and an answer about an item never sent are dropped;
     - refusals reach the service not at all;
     - the verdicts live in panel memory: no session write, no disposition,
       and nothing in an export.

   Run: node extension/tests/smoke_ai_needs_review_triage.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.NEEDS_REVIEW_TRIAGE;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the queue ----------------------------------------------------------
// Seven waiting items: two more than the manifest's batch cap.
const ITEMS = Array.from({ length: 7 }, (_, index) => ({
	id: `sf-nr-item-${index}`,
	ruleId: index === 0 ? 'color-contrast' : `rule-${index}`,
	helpText: index === 0
		? 'Elements must meet minimum colour contrast ratio thresholds'
		: `Help text for rule ${index}`,
	markupSnippet: index === 0
		? '<p class="strapline">Book your appointment online</p>'
		: `<div id="node-${index}">Content ${index}</div>`,
}));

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

function answer(items) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ items }) }, finish_reason: 'stop' }] } };
}

(async function main() {
	console.log('AI needs-review queue triage (F26)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.triageNeedsReview({ client: clientFor(mock, config), config, items: ITEMS });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole batch', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildTriageContext(ITEMS, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('at most five items travel, the manifest’s cap',
			built.entries.length === ScannerAiScanner.TRIAGE_BATCH_CAP
			&& ScannerAiScanner.TRIAGE_BATCH_CAP === FettleAi.featureById(FEATURE).cap.items);
		check('every declared field is one entry per item',
			Object.keys(built.context).every(field => built.context[field].length === built.entries.length));
		check('the sixth item never reached the service',
			!/node-5|node-6/.test(JSON.stringify(body)), JSON.stringify(body).slice(0, 200));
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
		check('the markup is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt says the model is pointing, not deciding', /not deciding/.test(system));
		check('no page address and no screenshot travel',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 2. A narrowing the auditor made is obeyed ------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				coach: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { markupSnippet: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildTriageContext(ITEMS, config);
		check('switching the markup snippet off keeps it out of the context',
			!('markupSnippet' in built.context), Object.keys(built.context).join(', '));
		check('the settings surface then says no page content leaves the machine',
			FettleAi.effectiveDeclaration(FEATURE, config).sendsPageContent === false);
		await ScannerAiScanner.triageNeedsReview({ client: clientFor(mock, config), config, items: ITEMS });
		check('the markup never reached the service',
			!/Book your appointment online/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. Pointers, and only the confident ones carry an outcome --------
	{
		const mock = await startMockAi({
			completions: answer([
				{
					item_index: 0,
					likely_outcome: 'finding',
					confidence: 'high',
					what_to_check: 'Measure the strapline against its background at its rendered size.',
					evidence_quote: 'Book your appointment online',
				},
				{
					item_index: 1,
					likely_outcome: 'no-issue',
					confidence: 'low',
					what_to_check: 'Open the page and look at the element in place.',
					evidence_quote: 'Content 1',
				},
				{
					item_index: 2,
					likely_outcome: 'finding',
					confidence: 'uncertain',
					what_to_check: 'The markup alone does not settle this one.',
					evidence_quote: 'Content 2',
				},
				// An answer about an item that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{ item_index: 42, likely_outcome: 'finding', confidence: 'high', what_to_check: 'Invented.', evidence_quote: 'Content 1' },
				{ item_index: 3, likely_outcome: 'finding', confidence: 'high', what_to_check: 'Invented.', evidence_quote: 'A phrase that was never sent.' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.triageNeedsReview({ client: clientFor(mock, config), config, items: ITEMS });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one pointer per item the service answered about, and no more',
			result.verdicts.length === 3, JSON.stringify(result.verdicts));
		check('every pointer names the item it belongs to',
			result.verdicts.every(verdict => ITEMS.some(item => item.id === verdict.itemId)));

		const confident = result.verdicts.find(verdict => verdict.itemId === 'sf-nr-item-0');
		check('a confident answer carries its suggested outcome',
			!!confident && confident.likelyOutcome === 'finding' && /Measure the strapline/.test(confident.whatToCheck));

		const low = result.verdicts.find(verdict => verdict.itemId === 'sf-nr-item-1');
		check('a low-confidence answer keeps what to check and drops the outcome',
			!!low && low.likelyOutcome === '' && /look at the element in place/.test(low.whatToCheck));

		const uncertain = result.verdicts.find(verdict => verdict.itemId === 'sf-nr-item-2');
		check('an uncertain answer keeps what to check and drops the outcome',
			!!uncertain && uncertain.likelyOutcome === '');

		check('an answer about an item that was never sent is dropped',
			!result.verdicts.some(verdict => /Invented/.test(verdict.whatToCheck)));

		const index = ScannerAiScanner.triageIndex(result.verdicts);
		check('a pointer is looked up by the item’s own id',
			!!ScannerAiScanner.triageFor(index, 'sf-nr-item-0')
			&& ScannerAiScanner.triageFor(index, 'sf-nr-item-6') === null);
		await mock.close();
	}

	// ---- 4. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });

		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refusedFeature = await ScannerAiScanner.triageNeedsReview({ client: clientFor(mock, off), config: off, items: ITEMS });
		check('a feature the auditor has not switched on refuses',
			refusedFeature.ok === false && refusedFeature.reason === 'disabled');

		const masterOff = Object.assign(configFor({
			preferences: { enabled: false, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const refusedMaster = await ScannerAiScanner.triageNeedsReview({ client: clientFor(mock, masterOff), config: masterOff, items: ITEMS });
		check('the master switch being off refuses whatever the feature switch says',
			refusedMaster.ok === false && refusedMaster.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const empty = await ScannerAiScanner.triageNeedsReview({ client: clientFor(mock, config), config, items: [] });
		check('an empty queue asks nothing', empty.ok === false && empty.reason === 'no-evidence');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 5. Nothing from a pointer can reach the session or the export -----
	{
		const finding = {
			id: 'sf-nr-item-0',
			identityVersion: 1,
			ruleId: 'color-contrast',
			status: 'needsReview',
			advisory: false,
			severity: null,
			description: 'Text contrast could not be measured automatically.',
			recommendation: '',
			checkGuidance: 'Measure the flagged text against its background.',
			workbenchQuestions: ['q-p1-text-contrast'],
			axeHelp: 'Elements must meet minimum colour contrast ratio thresholds',
			helpUrl: '',
			wcagCriteria: [{ wcag: '1.4.3', level: 'AA', name: 'Contrast (Minimum)' }],
			pageUrl: 'https://example.test/',
			pageTitle: 'Example',
			occurrences: [{ id: 'sf-nr-item-0-o1', target: '.strapline', html: '<p class="strapline">Book your appointment online</p>', failureSummary: '' }],
			elements: [{ id: 'sf-nr-item-0-o1', target: '.strapline', html: '<p class="strapline">Book your appointment online</p>', failureSummary: '' }],
			elementCount: 1,
			screenshot: null,
			capturedAt: '2026-08-20T09:00:00.000Z',
			browser: { name: 'Google Chrome', version: '138' },
			engine: { name: 'axe-core', version: '4.12.1' },
			tool: 'Auditpad Scanner',
			resolution: { outcome: 'manual', at: '2026-08-20T09:30:00.000Z' },
		};
		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/': { url: 'https://example.test/', title: 'Example', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		const serialised = JSON.stringify(built);
		check('an export built after a triage carries no pointer',
			!/Measure the strapline|needs-page-check|AI pointer/.test(serialised));
		check('the item’s own disposition is untouched by the triage',
			built.manualChecks.length === 1);
		check('the export validates', ScannerExport.validateScannerExport(built).length === 0,
			ScannerExport.validateScannerExport(built).join(' | '));

		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const handler = ['runAiTriage', 'reviewNoteHTML'].map(name => functionSource(name, 'scanner-panel')).join('\n');
		check('the panel holds the pointers in memory and writes no session',
			handler.length > 100 && !/saveSession|applyReviewOutcome/.test(handler), handler.slice(0, 300));
		check('the pointers are declared panel-local, never on the session',
			/let aiTriageVerdicts = null;/.test(panel) && !/session\.aiTriageVerdicts/.test(panel));
		check('the pointer line is rendered through escapeHtml only',
			/function aiTriageLineHTML\(/.test(panel) && /escapeHtml\(verdict\.whatToCheck\)/.test(panel));
		check('the pointer sits above the Outcome control and pre-selects nothing',
			/\$\{guidance\}\$\{aiTriageLineHTML\(finding\)\}<fieldset class="review-resolution">/.test(panel));

		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const route = worker.slice(worker.indexOf('FEATURES.NEEDS_REVIEW_TRIAGE'), worker.indexOf('FEATURES.RECOMMENDATION_DRAFT'));
		check('the worker route writes no session either',
			route.length > 50 && !/setSession|applyAiAdvisoryRule/.test(route), route);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI needs-review triage checks passed');
	process.exit(failures ? 1 : 0);
}());
