/* Focused smoke for the table-semantics pass (AI catalogue F34, WCAG 1.3.1).

   The skeleton travels, never the table. What the model gets is the tag
   structure, the header signals as counts and flags, the caption and the
   first two rows' cell text — enough to say "data or layout", and nothing
   like the markup itself. What comes back is one untagged advisory
   pseudo-rule, which shared/export.js can never turn into a finding.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned here:
     - the gather: the skeleton's counts and flags, the caption and two rows,
       capped at the manifest's five tables;
     - the golden context: only the three declared fields;
     - a data table whose headers read as wrong produces a node; a layout
       table carrying header markup produces one; everything else does not;
     - `uncertain` and a sound data table render nothing;
     - a quote that is not in the data drops the verdict whole;
     - refusals reach the service zero times;
     - advisory by construction: no WCAG tags, normalises advisory, an export
       refuses it as a finding and keeps it as a manual-check pointer.

   Run: node extension/tests/smoke_ai_table_semantics.js   (requires jsdom at the repo root) */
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

const FEATURE = ScannerAiScanner.FEATURES.TABLE_SEMANTICS;
const RULE_ID = ScannerAiScanner.RULE_IDS.TABLE_SEMANTICS;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the page -----------------------------------------------------------
const DEEP_CELL_TEXT = 'A value that sits in the fourth row and should never travel';
const PAGE = `<!doctype html><html lang="en-GB"><body>
	<table id="scoped">
		<caption>Opening hours</caption>
		<thead><tr><th scope="col">Day</th><th scope="col">Hours</th></tr></thead>
		<tbody>
			<tr><td>Monday</td><td>9am to 5pm</td></tr>
			<tr><td>Tuesday</td><td>9am to 5pm</td></tr>
			<tr><td>Wednesday</td><td>${DEEP_CELL_TEXT}</td></tr>
		</tbody>
	</table>
	<table id="bold">
		<tr><td><strong>Charge</strong></td><td><strong>Amount</strong></td></tr>
		<tr><td>Garden waste</td><td>£45</td></tr>
	</table>
	<table id="layout" role="presentation">
		<tr><th>Left column</th><td>Right column</td></tr>
	</table>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://example.test/bins' });
const tables = ScannerAiPageContext.collectTables(dom.window.document);

check('every table on the page is collected', tables.length === 3);
check('the skeleton records the header signals as counts',
	tables[0].skeleton.thCount === 2 && tables[0].skeleton.thWithScope === 2
	&& tables[0].skeleton.firstRowAllHeaders === true,
	JSON.stringify(tables[0].skeleton));
check('a table styling its headers in bold carries no header markup at all',
	tables[1].skeleton.thCount === 0 && tables[1].skeleton.cellsWithHeadersAttribute === 0);
check('a presentation table keeps its role in the skeleton',
	tables[2].skeleton.role === 'presentation' && tables[2].skeleton.thCount === 1);
check('the caption travels', tables[0].caption === 'Opening hours');
check('only the first two rows’ cell text travels',
	tables[0].firstRows.length === 2
	&& JSON.stringify(tables[0].firstRows).indexOf(DEEP_CELL_TEXT) === -1,
	JSON.stringify(tables[0].firstRows));

const floodDom = new JSDOM('<!doctype html><body>'
	+ Array.from({ length: 9 }, (_, i) => `<table><tr><th>Header ${i}</th></tr><tr><td>Value ${i}</td></tr></table>`).join('')
	+ '</body>', { url: 'https://example.test/flood' });
check('the gather stops at the manifest’s five tables',
	ScannerAiPageContext.collectTables(floodDom.window.document).length === ScannerAiPageContext.TABLE_CAP);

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ tables: list }) }, finish_reason: 'stop' }] } };
}

function normaliseRule(rule) {
	return ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
		pageUrl: 'https://example.test/bins',
		pageTitle: 'Bins',
		browser: { name: 'Google Chrome', version: '138' },
		descriptions: {},
		recommendations: {},
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: [],
		capturedAt: '2026-08-20T09:00:00.000Z',
	}).needsReview;
}

(async function main() {
	console.log('AI table semantics (F34)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewTableSemantics({ client: clientFor(mock, config), config, tables });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildTableContext(tables, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every declared field is one entry per table',
			declared.every(field => built.context[field].length === tables.length));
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
		check('the table markup itself never travels',
			prompt.indexOf('<table') === -1 && prompt.indexOf('<td') === -1);
		check('the fourth row’s text never reaches the service',
			prompt.indexOf(DEEP_CELL_TEXT) === -1);
		check('the caption and the header cell text do travel',
			/Opening hours/.test(prompt) && /Day/.test(prompt));
		check('the skeleton is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the manifest declares no web address for this feature',
			FettleAi.featureById(FEATURE).sendsUrls === false);
		await mock.close();
	}

	// ---- 2. Only a table worth a second look produces a node --------------
	{
		const mock = await startMockAi({
			completions: answer([
				// A data table with sound headers: nothing to say.
				{ index: 0, kind: 'data', headers_ok: 'yes', because: 'Column headers are scoped.', evidence_quote: 'Opening hours' },
				// A data table whose headers are only bold text.
				{ index: 1, kind: 'data', headers_ok: 'no', because: 'The first row is styled as headers rather than marked up as them.', evidence_quote: 'Charge' },
				// A layout table that carries header markup anyway.
				{ index: 2, kind: 'layout', headers_ok: 'not-applicable', because: 'The two cells hold unrelated blocks of content.', evidence_quote: 'Left column' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewTableSemantics({ client: clientFor(mock, config), config, tables });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('two tables produce a node', !!result.rule && result.rule.nodes.length === 2,
			JSON.stringify(result.rule && result.rule.nodes));
		check('a data table with sound headers adds nothing',
			!result.rule.nodes.some(node => /Opening hours/.test(node.failureSummary)));
		check('a data table with no header markup is named as one',
			result.readings.some(reading => reading.kind === 'data' && reading.headersOk === false)
			&& result.rule.nodes.some(node => node.failureSummary.includes('The first row is styled as headers rather than marked up as them.')));
		check('a layout table carrying header markup is named as one',
			result.readings.some(reading => reading.kind === 'layout')
			&& result.rule.nodes.some(node => node.failureSummary.includes('The two cells hold unrelated blocks of content.')));
		check('the rule carries no WCAG tag, which is what makes it advisory',
			Array.isArray(result.rule.tags) && result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps',
			result.rule.id === RULE_ID && !!ScannerReviewGuidance.REVIEW_GUIDANCE[RULE_ID]);
		await mock.close();
	}

	// ---- 3. A layout table with no header markup is not news --------------
	{
		const plainDom = new JSDOM('<!doctype html><body><table id="plain"><tr><td>One</td><td>Two</td></tr></table></body>',
			{ url: 'https://example.test/plain' });
		const plain = ScannerAiPageContext.collectTables(plainDom.window.document);
		check('the header-markup test reads a bare layout table as carrying none',
			ScannerAiScanner.tableCarriesHeaderMarkup(plain[0].skeleton) === false);

		const mock = await startMockAi({
			completions: answer([
				{ index: 0, kind: 'layout', headers_ok: 'not-applicable', because: 'Two blocks side by side.', evidence_quote: 'One' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewTableSemantics({ client: clientFor(mock, config), config, tables: plain });
		check('a layout table with no header markup produces no rule', result.rule === null);
		await mock.close();
	}

	// ---- 4. Uncertain, and an ungrounded quote ----------------------------
	{
		const mock = await startMockAi({
			completions: answer(tables.map((entry, index) => ({
				index, kind: 'uncertain', headers_ok: 'not-applicable', because: 'The structure does not settle it.', evidence_quote: entry.caption || 'Charge',
			}))),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const uncertain = await ScannerAiScanner.reviewTableSemantics({ client: clientFor(mock, config), config, tables });
		check('an entirely uncertain pass produces nothing to review',
			uncertain.ok === true && uncertain.rule === null);
		await mock.close();

		const badMock = await startMockAi({
			completions: answer([
				{ index: 1, kind: 'data', headers_ok: 'no', because: 'Invented.', evidence_quote: 'A caption no table carries.' },
			]),
		});
		const badConfig = Object.assign(configFor(), { baseUrl: badMock.url });
		const bad = await ScannerAiScanner.reviewTableSemantics({ client: clientFor(badMock, badConfig), config: badConfig, tables });
		check('an answer whose quote is not in the data produces no rule', bad.rule === null);
		await badMock.close();
	}

	// ---- 5. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewTableSemantics({ client: clientFor(mock, off), config: off, tables });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewTableSemantics({ client: clientFor(mock, config), config, tables: [] });
		check('a page with no table asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 6. Advisory all the way into the export --------------------------
	{
		const rule = {
			id: RULE_ID,
			tags: [],
			help: ScannerAiScanner.TABLE_SEMANTICS_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{
				target: ['#bold'],
				html: '<table id="bold"></table>',
				failureSummary: 'AI second opinion – read as a data table whose headers are not correctly associated. The first row is styled as headers.',
			}],
		};
		const review = normaliseRule(rule);
		check('the pseudo-rule normalises into one needs-review result', review.length === 1);
		const finding = review[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the review guidance and the mapped structure check',
			finding.checkGuidance === ScannerReviewGuidance.REVIEW_GUIDANCE[RULE_ID].check
			&& finding.workbenchQuestions.indexOf('q-p4-table-headers') !== -1);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/bins': { url: 'https://example.test/bins', title: 'Bins', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: ['tables'], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};

		const unresolved = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', unresolved.findings.length === 0);
		check('it exports as a manual-check pointer instead',
			unresolved.manualChecks.length === 1
			&& unresolved.manualChecks[0].questions.indexOf('q-p4-table-headers') !== -1);

		const confirmed = JSON.parse(JSON.stringify(session));
		confirmed.findings[0].resolution = { outcome: 'finding', at: '2026-08-20T09:30:00.000Z' };
		const confirmedExport = ScannerExport.buildScannerExport(confirmed, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('confirming it still exports no finding', confirmedExport.findings.length === 0);
		check('confirming it keeps the pointer, so the judgement is not lost',
			confirmedExport.manualChecks.length === 1);
		check('the export validates', ScannerExport.validateScannerExport(confirmedExport).length === 0,
			ScannerExport.validateScannerExport(confirmedExport).join(' | '));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI table-semantics checks passed');
	process.exit(failures ? 1 : 0);
}());
