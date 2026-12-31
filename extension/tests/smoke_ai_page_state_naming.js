/* Focused smoke for page and state naming (AI catalogue F33).

   The smallest feature in the catalogue, and the simplest end-to-end
   check of the client. It replaces the text in a field the auditor is already
   editing — the sample plan's rename box, or the state-scan label — and does
   nothing else. Nothing is stored: the auditor's own Save is what records a
   name, exactly as the derived name works today.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: only the four declared fields, and a path with no
       site address;
     - the re-check: one to six words, and never a web address;
     - an ungrounded quote renders nothing;
     - refusals reach the service not at all;
     - the suggestion reaches the field and nothing else — no plan entry, no
       session write and nothing in an export.

   Run: node extension/tests/smoke_ai_page_state_naming.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerSamplePlan = require(path.join(ROOT, 'shared', 'sample-plan.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.PAGE_STATE_NAMING;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const PAGE = {
	pageTitle: 'Book a repair appointment | Example Council',
	pagePath: '/services/housing/repairs/book',
	dialogName: '',
	dialogRole: '',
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

function run(config, mock, subject) {
	return ScannerAiScanner.suggestPageName({
		client: clientFor(mock, config),
		config,
		subject: subject === undefined ? PAGE : subject,
	});
}

const QUOTE = 'Book a repair appointment';
const GOOD = { name: 'Book a repair', evidence_quote: QUOTE };

(async function main() {
	console.log('AI page and state naming (F33)');

	// ---- 1. The re-check, on its own ------------------------------------
	{
		const usable = ScannerAiScanner.nameIsUsable;
		check('a short human name passes', usable('Book a repair'));
		check('a one-word name passes', usable('Repairs'));
		check('a name over six words is refused',
			!usable('One two three four five six seven'));
		check('a path is refused', !usable('/services/housing/repairs'));
		check('a web address is refused', !usable('https://example.test/repairs'));
		check('a query string is refused', !usable('Repairs ?ref=abc'));
		check('an empty name is refused', !usable('   '));
		check('the word cap matches the module’s own constant',
			ScannerAiScanner.NAME_MAX_WORDS === 6);
	}

	// ---- 2. The dialog subject is read from the state label ---------------
	{
		check('a named dialog yields its name and role',
			JSON.stringify(ScannerAiScanner.stateNamingSubject({ label: 'Cookie settings dialog open', kind: 'dialog' }))
				=== JSON.stringify({ dialogName: 'Cookie settings', dialogRole: 'dialog' }));
		check('a nameless dialog yields its role alone',
			JSON.stringify(ScannerAiScanner.stateNamingSubject({ label: 'Dialog open', kind: 'dialog' }))
				=== JSON.stringify({ dialogName: '', dialogRole: 'dialog' }));
		check('a menu is a menu',
			ScannerAiScanner.stateNamingSubject({ label: 'Main menu open', kind: 'menu' }).dialogRole === 'menu');
	}

	// ---- 3. The golden context --------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await run(config, mock);

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole ask', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildPageStateNamingContext(PAGE, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1)
			&& Object.keys(built.context).length === declared.length,
			Object.keys(built.context).join(', '));
		check('the path travels without its site address',
			built.context.pagePath === PAGE.pagePath && !/^https?:/.test(built.context.pagePath));
		check('no site address travels at all',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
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
		check('the page title is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt asks for two to four words', /two to four words/i.test(system));
		await mock.close();
	}

	// ---- 4. A narrowing the auditor made is obeyed ------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { pagePath: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildPageStateNamingContext(PAGE, config);
		check('switching the path off keeps it out of the context',
			!('pagePath' in built.context), Object.keys(built.context).join(', '));
		check('the settings surface then says no web address leaves the machine',
			FettleAi.effectiveDeclaration(FEATURE, config).sendsUrls === false);
		await run(config, mock);
		check('the path never reached the service',
			!/housing\/repairs/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 4a. Proofread only still offers a name ----------------------------
	// A page or state name is a label, not report wording, so the writing
	// mode that stops drafting leaves it on offer.
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true }, writingMode: 'proofread' },
		}), { baseUrl: mock.url });
		check('Proofread only still offers a page or state name', FettleAi.featureEnabled(config, FEATURE) === true);
		const result = await run(config, mock);
		check('under Proofread only the suggestion is still asked for', result.ok === true && mock.requests.length === 1,
			JSON.stringify(result));
		await mock.close();
	}

	// ---- 5. A name comes back ----------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('the name is the one the service returned', result.name === 'Book a repair');
		check('it is shorter than the name the Scanner derives on its own',
			result.name.length < ScannerSamplePlan.autoPageName(PAGE.pageTitle, `https://example.test${PAGE.pagePath}`).length,
			ScannerSamplePlan.autoPageName(PAGE.pageTitle, `https://example.test${PAGE.pagePath}`));
		await mock.close();
	}

	// ---- 6. Everything that renders nothing --------------------------------
	const nothing = [
		['an answer whose quote is not in the data', { name: 'Book a repair', evidence_quote: 'A phrase that was never sent.' }],
		['an answer that is a path', { name: '/services/housing/repairs', evidence_quote: QUOTE }],
		['an answer over the word cap', { name: 'Book a repair appointment with the council today', evidence_quote: QUOTE }],
		['an empty answer', { name: '   ', evidence_quote: QUOTE }],
	];
	for (const [label, payload] of nothing) {
		const mock = await startMockAi({ completions: answer(payload) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check(`${label} suggests nothing`, result.ok === true && result.name === '', JSON.stringify(result));
		await mock.close();
	}

	// ---- 7. Refusals -------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });

		const off = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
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
		const nothingToName = await run(config, mock, { pageTitle: '', pagePath: '', dialogName: '', dialogRole: '' });
		check('a page with no title, path or dialog asks nothing',
			nothingToName.ok === false && nothingToName.reason === 'no-evidence');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 8. The suggestion reaches the field and nothing else --------------
	{
		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [{ url: 'https://example.test/services/housing/repairs/book', name: 'Book a repair appointment | Example Council' }],
			pages: {
				'https://example.test/services/housing/repairs/book': {
					url: 'https://example.test/services/housing/repairs/book',
					title: 'Book a repair appointment | Example Council',
					scannedAt: '2026-08-20T09:00:00.000Z',
					elementTypes: [],
					violationCount: 0,
				},
			},
			findings: [],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an export built after a suggestion carries the auditor’s own name, never the model’s',
			JSON.stringify(built).indexOf('Book a repair appointment | Example Council') !== -1
			&& !/"Book a repair"/.test(JSON.stringify(built)));

		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const block = functionSource('aiSuggestPageName', 'scanner-panel');
		check('the suggestion is written into the field and nowhere else',
			/input\.value = response\.name;/.test(block) && !/saveSession|addPageToPlan|runStateScan/.test(block),
			block.slice(0, 400));
		check('a field that has gone is never written to',
			/if \(!input\.isConnected\) return;/.test(block));
		check('the suggestion is offered after the rename editor is already open',
			/await aiSuggestPageName\(input, currentTabTitle, currentTabUrl, '#auto-drive-status'\);/.test(panel));
		check('the state label field offers the same action',
			/data-state-act="ai-name"/.test(panel)
			&& /aiSuggestPageName\(field, currentTabTitle, currentTabUrl, '#state-offer-status', \{/.test(panel));

		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const route = worker.slice(worker.indexOf('FEATURES.PAGE_STATE_NAMING'), worker.indexOf('// The three page-reading features'));
		check('the worker strips the address to a path before it can travel',
			/pagePath: aiPathOf\(message\.pageUrl\)/.test(route), route);
		check('the worker writes no session for a suggestion', !/setSession/.test(route));
		check('the path helper keeps the host, the query and the fragment on the machine',
			/new URL\(raw\)\.pathname/.test(worker));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI page and state naming checks passed');
	process.exit(failures ? 1 : 0);
}());
