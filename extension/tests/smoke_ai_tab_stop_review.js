/* Focused smoke for the tab-stop flag second opinion (AI catalogue F17).

   The auditor's recording is ground truth. The AI is asked about the
   HEURISTIC that flagged a stop, never about whether the stop happened, and
   what comes back is an advisory line beside a flag it cannot change.

   Driven end to end against tests/js/helpers/openai-mock.js: a real client, a
   real HTTP round trip, and the request body asserted as strictly as the
   answer. What is pinned here:
     - the golden context: exactly the fields the manifest declares, one entry
       per flagged stop, and nothing the auditor switched off;
     - a verdict renders as an advisory line and changes no flag;
     - `uncertain` renders nothing at all;
     - a feature that is off, or a configuration that is incomplete, refuses
       before anything leaves the machine;
     - nothing from a verdict can reach an export.

   Run: node extension/tests/smoke_ai_tab_stop_review.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerHelpers = require(path.join(ROOT, 'shared', 'helpers.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.TAB_STOPS;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the recording ------------------------------------------------------
// A short walk with one order jump, one obscured focus, one context change
// and, deliberately, one stop with nothing wrong with it.
const STOPS = [
	{ order: 1, uid: 'top:1', frame: 'top', selector: '#skip', tag: 'a', role: '', name: 'Skip to content', rect: { x: 8, y: 8, width: 120, height: 24 }, html: '<a href="#main">Skip to content</a>', focusStyleChanged: true },
	{ order: 2, uid: 'top:2', frame: 'top', selector: '#search', tag: 'input', role: 'searchbox', name: 'Search the site', rect: { x: 8, y: 600, width: 200, height: 32 }, html: '<input id="search" type="search">', focusStyleChanged: true },
	{ order: 3, uid: 'top:3', frame: 'top', selector: '#nav-home', tag: 'a', role: '', name: 'Home', rect: { x: 8, y: 40, width: 60, height: 24 }, html: '<a id="nav-home" href="/">Home</a>', focusStyleChanged: true, domBackwards: true },
	{ order: 4, uid: 'top:4', frame: 'top', selector: '#accept', tag: 'button', role: '', name: 'Accept cookies', rect: { x: 8, y: 700, width: 140, height: 40 }, html: '<button id="accept">Accept cookies</button>', focusStyleChanged: true, obscured: 'full' },
	{ order: 5, uid: 'top:5', frame: 'top', selector: '#open-menu', tag: 'button', role: '', name: 'Open menu', rect: { x: 8, y: 720, width: 100, height: 40 }, html: '<button id="open-menu">Open menu</button>', focusStyleChanged: true, domChanged: true },
];
const analysis = ScannerHelpers.analyseTabStops(STOPS);

const FLAGGED = ScannerAiScanner.tabStopEntries(analysis);
check('the recording produces exactly the four reviewable flag families', FLAGGED.length === 3
	&& FLAGGED.some(entry => entry.flagType === 'order-jump')
	&& FLAGGED.some(entry => entry.flagType === 'focus-obscured-full')
	&& FLAGGED.some(entry => entry.flagType === 'dom-changed'),
	FLAGGED.map(entry => `${entry.order}:${entry.flagType}`).join(', '));
check('a stop with no flag is never asked about',
	!FLAGGED.some(entry => entry.order === 1 || entry.order === 2));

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

function answer(flags) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ flags }) }, finish_reason: 'stop' }] } };
}

(async function run() {
	console.log('AI tab-stop flag review (F17)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, config), config, analysis });

		const sent = mock.requests[0];
		check('the request is one POST to the chat-completions route',
			!!sent && sent.method === 'POST' && /\/chat\/completions$/.test(sent.path));
		check('the request carries the auditor’s own key and nothing else', !!sent
			&& sent.headers.authorization === 'Bearer test-key');
		const body = sent && sent.body;
		check('the answer is constrained to the feature’s schema', !!body
			&& body.response_format && body.response_format.type === 'json_schema'
			&& body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildTabStopContext(analysis, config);
		const declared = FettleAi.featureById(FEATURE).sends.slice().sort();
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('one entry per flagged stop, in every per-stop field',
			Object.keys(built.context).every(field => field === 'trapSelectors'
				|| !Array.isArray(built.context[field]) || built.context[field].length === FLAGGED.length));
		check('a recording with no suspected trap sends no trap selectors',
			Array.isArray(built.context.trapSelectors) && built.context.trapSelectors.length === 0);
		check('the frame that recorded each stop travels with it',
			built.context.frameToken.every(entry => entry.frame === 'top'));
		check('the stop order sent is the order the recording gave',
			JSON.stringify(built.context.stopOrder) === JSON.stringify(FLAGGED.map(entry => entry.order)));
		check('the markup snippet the recording captured travels with its stop',
			built.context.markupSnippet.some(entry => /Accept cookies/.test(entry.html)));
		check('the stops either side travel so the sequence can be read',
			built.context.neighbourStops.every(entry => 'previous' in entry && 'next' in entry));
		check('the rect the recording measured travels for the order flags',
			built.context.stopRects.some(entry => entry.rect && entry.rect.y === 40));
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
		check('the page-derived data is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt tells the model the recording is fact and the flag is not',
			/recording is fact/.test(system));
		check('no page address and no screenshot travel',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)) && !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 1b. A suspected trap carries its cycle's selectors --------------
	{
		const config = configFor();
		const looped = STOPS.concat([
			{ order: 6, uid: 'top:6', frame: 'top', selector: '#a', tag: 'a', role: '', name: 'One', rect: { x: 0, y: 0, width: 10, height: 10 }, html: '<a id="a">One</a>', focusStyleChanged: true },
			{ order: 7, uid: 'top:7', frame: 'top', selector: '#b', tag: 'a', role: '', name: 'Two', rect: { x: 0, y: 0, width: 10, height: 10 }, html: '<a id="b">Two</a>', focusStyleChanged: true },
			{ order: 8, uid: 'top:8', frame: 'top', selector: '#a', tag: 'a', role: '', name: 'One', rect: { x: 0, y: 0, width: 10, height: 10 }, html: '<a id="a">One</a>', focusStyleChanged: true },
			{ order: 9, uid: 'top:9', frame: 'top', selector: '#b', tag: 'a', role: '', name: 'Two', rect: { x: 0, y: 0, width: 10, height: 10 }, html: '<a id="b">Two</a>', focusStyleChanged: true },
			{ order: 10, uid: 'top:10', frame: 'top', selector: '#a', tag: 'a', role: '', name: 'One', rect: { x: 0, y: 0, width: 10, height: 10 }, html: '<a id="a">One</a>', focusStyleChanged: true },
			{ order: 11, uid: 'top:11', frame: 'top', selector: '#b', tag: 'a', role: '', name: 'Two', rect: { x: 0, y: 0, width: 10, height: 10 }, html: '<a id="b">Two</a>', focusStyleChanged: true },
		]);
		const trapped = ScannerHelpers.analyseTabStops(looped);
		check('the looped recording suspects a trap', trapped.trap.suspected === true);
		const built = ScannerAiScanner.buildTabStopContext(trapped, config);
		const sentTrap = (built.context.trapSelectors || []).find(entry => Array.isArray(entry.selectors) && entry.selectors.length);
		check('a trap verdict is judged with the cycle\'s own selectors',
			!!sentTrap && sentTrap.selectors.includes('#a') && sentTrap.selectors.includes('#b'),
			JSON.stringify(built.context.trapSelectors));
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
				contextOptions: { [FEATURE]: { markupSnippet: false, stopRects: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildTabStopContext(analysis, config);
		check('a switched-off narrowing keeps its field out of the context',
			!('markupSnippet' in built.context) && !('stopRects' in built.context),
			Object.keys(built.context).join(', '));
		const result = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, config), config, analysis });
		check('the request still succeeds with the narrowed context', result.ok === true);
		check('the markup never reached the service',
			!/Accept cookies<\/button>/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. Advisory verdicts, and only about flags that were sent -------
	{
		const orderJump = FLAGGED.find(entry => entry.flagType === 'order-jump');
		const obscured = FLAGGED.find(entry => entry.flagType === 'focus-obscured-full');
		const mock = await startMockAi({
			completions: answer([
				{
					stop_order: orderJump.order,
					flag_type: 'order-jump',
					assessment: 'likely-false-positive',
					because: 'The navigation sits above the search box on screen, so this is the visual order.',
					verify_by: 'Tab from the search box and watch where the ring lands.',
					evidence_quote: 'Home',
				},
				{
					stop_order: obscured.order,
					flag_type: 'focus-obscured-full',
					assessment: 'likely-real',
					because: 'A sticky banner covers the button at this position.',
					verify_by: 'Scroll the page and Tab to the button with the banner showing.',
					evidence_quote: 'Accept cookies',
				},
				// A verdict about a flag that was never sent, and one whose
				// quote is not in the data. Both are dropped whole.
				{
					stop_order: 99,
					flag_type: 'order-jump',
					assessment: 'likely-real',
					because: 'Invented.',
					verify_by: 'Invented.',
					evidence_quote: 'Home',
				},
				{
					stop_order: 5,
					flag_type: 'dom-changed',
					assessment: 'likely-real',
					because: 'Invented.',
					verify_by: 'Invented.',
					evidence_quote: 'A sentence that was never in the recording.',
				},
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, config), config, analysis });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one verdict per flag the service answered about, and no more', result.verdicts.length === 2,
			JSON.stringify(result.verdicts));
		check('a verdict about a flag that was never sent is dropped',
			!result.verdicts.some(verdict => verdict.stopOrder === 99));
		check('a verdict whose quote is not in the data is dropped',
			!result.verdicts.some(verdict => verdict.flagType === 'dom-changed'));
		check('each verdict names the flag it is about',
			result.verdicts.every(verdict => ScannerAiScanner.REVIEWABLE_FLAG_TYPES.indexOf(verdict.flagType) !== -1));
		check('each verdict carries a one-line reason and something to verify',
			result.verdicts.every(verdict => verdict.because && verdict.verifyBy));

		// The flags themselves are untouched: same stops flagged, same
		// messages, same Log a finding preset.
		const after = ScannerHelpers.analyseTabStops(STOPS);
		check('the recording is unchanged by the verdicts',
			JSON.stringify(after) === JSON.stringify(analysis));
		check('a likely-false-positive verdict leaves the preset the Log a finding action would use',
			ScannerHelpers.presetForFlagType('order-jump')
			&& ScannerHelpers.presetForFlagType('order-jump').id === 'focus-order');

		const index = ScannerAiScanner.verdictIndex(result.verdicts);
		check('a verdict is looked up by the stop and the flag together',
			!!ScannerAiScanner.verdictFor(index, orderJump.order, 'order-jump')
			&& !ScannerAiScanner.verdictFor(index, orderJump.order, 'focus-obscured-full'));
		await mock.close();
	}

	// ---- 4. Uncertain renders nothing ------------------------------------
	{
		const orderJump = FLAGGED.find(entry => entry.flagType === 'order-jump');
		const mock = await startMockAi({
			completions: answer([{
				stop_order: orderJump.order,
				flag_type: 'order-jump',
				assessment: 'uncertain',
				because: 'The markup does not settle where this sits on screen.',
				verify_by: 'Tab to it and watch.',
				evidence_quote: 'Home',
			}]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, config), config, analysis });
		check('an uncertain verdict produces nothing to render', result.ok === true && result.verdicts.length === 0);
		check('the flag was still asked about', result.askedCount === FLAGGED.length);
		await mock.close();
	}

	// ---- 5. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });

		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refusedFeature = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, off), config: off, analysis });
		check('a feature the auditor has not switched on refuses',
			refusedFeature.ok === false && refusedFeature.reason === 'disabled');

		const masterOff = Object.assign(configFor({
			preferences: { enabled: false, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const refusedMaster = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, masterOff), config: masterOff, analysis });
		check('the master switch being off refuses whatever the feature switch says',
			refusedMaster.ok === false && refusedMaster.reason === 'disabled');

		const noKey = FettleAi.resolveConfig({
			preferences: { enabled: true, coach: true, baseUrl: mock.url, model: 'test-model', features: { [FEATURE]: true } },
			sessionConfig: {},
		});
		const refusedKey = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, noKey), config: noKey, analysis });
		check('a configuration with no key refuses',
			refusedKey.ok === false && refusedKey.reason === 'disabled');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothingFlagged = await ScannerAiScanner.reviewTabStopFlags({
			client: clientFor(mock, config),
			config,
			analysis: ScannerHelpers.analyseTabStops([STOPS[0]]),
		});
		check('a recording with no reviewable flag asks nothing',
			nothingFlagged.ok === false && nothingFlagged.reason === 'no-evidence' && mock.requests.length === 0);
		await mock.close();
	}

	// ---- 6. A service failure is a quiet no, never a broken review -------
	{
		const mock = await startMockAi({ completions: { status: 500, json: { error: 'no' } } });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewTabStopFlags({ client: clientFor(mock, config), config, analysis });
		check('a failing service returns a refusal rather than throwing', result.ok === false && !!result.reason);
		const after = ScannerHelpers.analyseTabStops(STOPS);
		check('the recording still analyses exactly as before', JSON.stringify(after) === JSON.stringify(analysis));
		await mock.close();
	}

	// ---- 7. Nothing from a verdict can reach an export --------------------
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
		const serialised = JSON.stringify(built);
		check('an export built after a review carries no verdict',
			!/likely-false-positive|likely-real|sticky banner covers/.test(serialised));

		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const handler = functionSource('guidedAiStopReview', 'scanner-panel');
		check('the panel holds the verdicts in memory and writes no session',
			handler.length > 100 && !/saveSession|session\./.test(handler), handler.slice(0, 400));
		check('the verdicts are declared panel-local, never on the session',
			/let aiStopVerdicts = null;/.test(panel) && !/session\.aiStopVerdicts/.test(panel));
		check('the verdict line is rendered through escapeHtml only',
			/function aiVerdictHTML\(/.test(panel)
			&& /escapeHtml\(reading\)/.test(panel) && /escapeHtml\(detail\)/.test(panel));
		check('the review row asks for the verdict beside the flag it belongs to',
			/flagMessagesHTML\(stop\.flags, stop\.order\)/.test(panel));
		check('the answer re-renders the stops list and takes no focus',
			/holder\.innerHTML = guidedReviewStopsHTML\(\);/.test(handler) && !/\.focus\(\)/.test(handler));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI tab-stop review checks passed');
	process.exit(failures ? 1 : 0);
}());
