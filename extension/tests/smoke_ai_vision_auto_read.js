/* Focused smoke for reading images automatically after each scan: the
   alt-text image reading (WCAG 1.1.1) started by a scan rather than by its
   button, where the auditor asked for it.

   The service worker as a whole cannot be loaded in Node (it needs the live
   chrome.* surface and importScripts), so the scan entry point and the image
   reading's block are cut out of the real worker source and run in a vm
   context against stubbed chrome.* and stubbed neighbours. The reading
   itself is the shipped ScannerAiScanner.reviewAltTextVision, driven
   against tests/js/helpers/openai-mock.js, so each request below is a real
   request. What is pinned here:
     - off by default: a scan with the setting never stored reads nothing;
     - on, with the consent to send images, a scan reads the page's images
       through the manual reading's own run: one image a request with its
       own context, the same advisory rule, the same audit count;
     - the per-audit allowance: never exceeded, and the run says how many
       images on the page it left unread; a later scan is refused at the
       allowance with nothing sent;
     - never without the consent to send images, a service, the feature's
       own switch or the Testing coach, and never in the tutorial;
     - a reading started for one page stops when the tab moves to another,
       and keeps only what it read on its own page;
     - the scan's result does not wait for the reading.

   Run: node extension/tests/smoke_ai_vision_auto_read.js   (requires jsdom at the repo root) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { JSDOM } = require('jsdom');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerAiPageContext = require(path.join(ROOT, 'shared', 'ai-page-context.js'));
const ScannerImageCapture = require(path.join(ROOT, 'shared', 'image-capture.js'));
const ScannerSessionMerge = require(path.join(ROOT, 'shared', 'session-merge.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));
const { bracedBlockAfter, sourceMatches, functionSource, functionBlock } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

const FEATURE = ScannerAiScanner.FEATURES.ALT_TEXT_VISION;
const RULE_ID = ScannerAiScanner.RULE_IDS.ALT_TEXT_VISION;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
function sliceBetween(startMark, endMark) {
	const start = worker.indexOf(startMark);
	const end = worker.indexOf(endMark, start + 1);
	if (start < 0 || end <= start) throw new Error(`the worker no longer contains ${startMark} … ${endMark}`);
	return worker.slice(start, end);
}
const SCAN_SOURCE = functionSource('scanActiveTab', 'scanner-worker');
const VISION_SOURCE = sliceBetween('const AI_VISION_USAGE_KEY', '// ---- Message routing ----');

// A one-pixel PNG, as encoded image data. Invented; it shows nothing.
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PAGE_URL = 'https://www.example.test/results';
const OTHER_URL = 'https://www.example.test/elsewhere';

// Four different charts, each with the same thin alt text. Invented.
const PAGE = `<!doctype html><html lang="en-GB"><head><title>Results</title></head><body><main>
	<h1>Results</h1>
	${[1, 2, 3, 4].map(n => `<p>Quarter ${n} figures for the invented survey follow.<img id="chart${n}" src="https://cdn.example.test/chart-${n}.png" alt="Chart" width="640" height="360"></p>`).join('\n')}
</main></body></html>`;
const dom = new JSDOM(PAGE, { url: PAGE_URL });
const sizeOf = el => ({ width: Number(el.getAttribute('width')) || 0, height: Number(el.getAttribute('height')) || 0 });
const IMAGES = ScannerAiPageContext.collectImageContexts(dom.window.document, { sizeOf, withAddress: true, everyImage: true });

function reply() {
	const reading = {
		image_read: 'yes', purpose: 'informative', fit: 'missing_information',
		seen: 'A bar chart of survey figures by quarter.',
		omitted: 'the figures for the quarter',
		alt_quote: 'Chart', context_quote: '', confidence: 'high',
	};
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify(reading) }, finish_reason: 'stop' }] } };
}

/* One worker as the scan and the reading see it. `preferences` is the
   stored aiConfig; `key` is the key held for the session. */
function makeWorker(mock, options) {
	const opts = options || {};
	const local = { aiConfig: opts.preferences };
	const tab = { id: 7, windowId: 1, url: PAGE_URL, title: 'Results' };
	const log = { scans: 0, messages: [], rules: [], pixels: [], aborts: 0 };
	const session = { runId: 'run-1', findings: [] };
	ScannerSessionMerge.readAtClears(session, ScannerSessionMerge.clearsAt('session'));
	const context = {
		console, Promise, Object, Array, String, Number, Math, JSON, Set, Map, Date, Error,
		AbortController, fetch, setTimeout,
		FettleAi, ScannerAiScanner, ScannerImageCapture, ScannerSessionMerge,
		chrome: {
			storage: {
				local: {
					get: key => {
						const keys = Array.isArray(key) ? key : [key];
						const out = {};
						keys.forEach(k => { if (k in local) out[k] = local[k]; });
						return Promise.resolve(out);
					},
					set: obj => { Object.assign(local, obj); return Promise.resolve(); },
				},
			},
			tabs: { get: id => Promise.resolve(id === tab.id ? Object.assign({}, tab) : null) },
			runtime: { sendMessage: message => { log.messages.push(message); return Promise.resolve(); } },
		},
		// The worker neighbours the cut code calls.
		activeScannableTab: () => Promise.resolve(Object.assign({}, tab)),
		scanTab: () => { log.scans += 1; return Promise.resolve({ ok: true }); },
		ensureContentScript: () => Promise.resolve(),
		sendToTab: (tabId, message) => Promise.resolve(message.type === 'scanner:ai-image-contexts'
			? { ok: true, images: IMAGES, declaredLanguage: 'en-GB' }
			: { ok: false }),
		getSession: () => Promise.resolve(session),
		pageKeyFor: url => String(url || '').split('#')[0],
		tutorialIsActive: () => Promise.resolve(opts.tutorial === true),
		applyHelperAdvisoryRule: (ruleId, rule, pageKey) => { log.rules.push({ ruleId, rule, pageKey }); return Promise.resolve(1); },
		aiClientFor: async featureId => {
			const config = FettleAi.resolveConfig({
				preferences: local.aiConfig || {},
				sessionConfig: { apiKey: opts.key === undefined ? 'test-key' : opts.key, keyOrigin: local.aiConfig?.baseUrl, source: 'settings' },
			});
			if (!FettleAi.featureEnabled(config, featureId)) return { config, client: null, style: null };
			return {
				config,
				style: null,
				client: FettleAi.createClient({
					baseUrl: mock.url, apiKey: config.apiKey, model: config.model,
					contextOptions: config.contextOptions, fetchImpl: (url, init) => fetch(url, init), maxRetries: 0,
				}),
			};
		},
	};
	vm.createContext(context);
	vm.runInContext(`${SCAN_SOURCE}\n${VISION_SOURCE}`, context, { filename: 'service-worker.js (cut)' });
	// The capture routes need a browser; their own smokes drive them. Here
	// each image reads as fetched, or as cut from the tab where asked.
	context.aiVisionPixels = async (forTab, image) => {
		log.pixels.push(image.selector);
		if (opts.navigateAfter && log.pixels.length === opts.navigateAfter) tab.url = OTHER_URL;
		if (opts.clearAfter && log.pixels.length === opts.clearAfter) ScannerSessionMerge.countClear('session');
		return { data: PIXEL, capture: opts.capture || 'fetched' };
	};
	return { context, log, local, tab };
}

function preferencesWith(overrides) {
	return Object.assign({
		version: 1, enabled: true, coach: true, pixelsEnabled: true, visionAutoRead: true,
		baseUrl: 'https://ai.example.test/v1', model: 'test-model',
		features: { [FEATURE]: true },
	}, overrides || {});
}

// The reading runs after the scan has answered, so wait for its end notice.
async function settle(log) {
	for (let i = 0; i < 200; i += 1) {
		if (log.messages.some(message => message.type === 'scanner:ai-vision-auto' && message.phase === 'done')) return;
		await new Promise(resolve => setTimeout(resolve, 10));
	}
}

async function scanned(mock, options, waitForReading) {
	const harness = makeWorker(mock, options);
	const result = await harness.context.scanActiveTab();
	if (waitForReading !== false) await settle(harness.log);
	else await new Promise(resolve => setTimeout(resolve, 150));
	return Object.assign(harness, { result });
}

const doneNotice = log => log.messages.find(message => message.type === 'scanner:ai-vision-auto' && message.phase === 'done');

(async function main() {
	console.log('AI image reading after each scan');

	// ---- 1. The decision, as the module states it -------------------------
	{
		const config = preferences => FettleAi.resolveConfig({ preferences, sessionConfig: { apiKey: 'test-key', keyOrigin: preferences.baseUrl, source: 'settings' } });
		const on = preferencesWith();
		check('the reading is due only while the setting is on and the reading may run',
			ScannerAiScanner.visionAutoReadDue(on, config(on)) === true
			&& ScannerAiScanner.visionAutoReadDue(preferencesWith({ visionAutoRead: undefined }), config(on)) === false
			&& ScannerAiScanner.visionAutoReadDue(on, config(preferencesWith({ pixelsEnabled: false }))) === false
			&& ScannerAiScanner.visionAutoReadDue(on, config(preferencesWith({ coach: false }))) === false
			&& ScannerAiScanner.visionAutoReadDue(on, config(preferencesWith({ features: {} }))) === false
			&& ScannerAiScanner.visionAutoReadDue(on, FettleAi.resolveConfig({ preferences: on, sessionConfig: { apiKey: '', source: 'settings' } })) === false);
		check('the setting names the consent first, then the service, as what it waits for',
			ScannerAiScanner.visionAutoReadBlocker({ pixelsEnabled: false, baseUrl: '', model: '', apiKey: '' }) === 'pixels'
			&& ScannerAiScanner.visionAutoReadBlocker({ pixelsEnabled: true, baseUrl: 'https://ai.example.test/v1', model: 'm', apiKey: '' }) === 'service'
			&& ScannerAiScanner.visionAutoReadBlocker({ pixelsEnabled: true, baseUrl: ' ', model: 'm', apiKey: 'k' }) === 'service'
			&& ScannerAiScanner.visionAutoReadBlocker({ pixelsEnabled: true, baseUrl: 'https://ai.example.test/v1', model: 'm', apiKey: 'k' }) === '');
	}

	// ---- 2. Off by default --------------------------------------------------
	{
		const mock = await startMockAi({ completions: reply() });
		const run = await scanned(mock, { preferences: preferencesWith({ visionAutoRead: undefined }) }, false);
		check('with the setting never stored, a scan reads no image and sends nothing',
			run.result.ok === true && run.log.scans === 1 && run.log.pixels.length === 0 && mock.requests.length === 0
			&& !run.log.messages.some(message => message.type === 'scanner:ai-vision-auto'));
		await mock.close();
	}

	// ---- 3. On: the manual reading's own run, after the scan ---------------
	{
		const mock = await startMockAi({ completions: reply() });
		const harness = makeWorker(mock, { preferences: preferencesWith() });
		const result = await harness.context.scanActiveTab();
		check('the scan answers before any image is read', result.ok === true && harness.log.pixels.length === 0);
		await settle(harness.log);
		const done = doneNotice(harness.log);
		const response = done && done.response;
		check('after the scan every image on the page is read, one request an image',
			!!response && response.ok === true && response.askedCount === 4 && mock.requests.length === 4
			&& mock.requests.every(request => JSON.stringify(request.body).split('data:image').length === 2),
			JSON.stringify(response));
		check('each request carries its own image\'s context and no address',
			mock.requests.every(request => !JSON.stringify(request.body).includes('cdn.example.test'))
			&& [1, 2, 3, 4].every(n => mock.requests.some(request => JSON.stringify(request.body).includes(`Quarter ${n} figures`))));
		check('the readings become the image reading\'s one advisory rule, on the scanned page',
			harness.log.rules.length === 1 && harness.log.rules[0].ruleId === RULE_ID && harness.log.rules[0].pageKey === PAGE_URL
			&& !!harness.log.rules[0].rule && response.added >= 1);
		const usage = harness.local.aiVisionUsage && harness.local.aiVisionUsage.runs[0];
		check('the images count against the audit\'s allowance, as the button\'s reading does',
			!!usage && usage.runId === 'run-1' && usage.count === 4 && response.remaining === ScannerAiScanner.VISION_AUDIT_CAP - 4 && response.skipped === 0);
		check('the panel hears the reading start, its progress marked as the after-scan reading, and its end',
			harness.log.messages.some(message => message.type === 'scanner:ai-vision-auto' && message.phase === 'start' && message.pageKey === PAGE_URL)
			&& harness.log.messages.filter(message => message.type === 'scanner:ai-vision-progress').every(message => message.auto === true)
			&& done.pageKey === PAGE_URL);
		await mock.close();
	}

	// ---- 4. The allowance ---------------------------------------------------
	{
		const mock = await startMockAi({ completions: reply() });
		const harness = makeWorker(mock, { preferences: preferencesWith({ visionImageCap: 2 }) });
		await harness.context.scanActiveTab();
		await settle(harness.log);
		const first = doneNotice(harness.log).response;
		check('the reading stops at the audit\'s allowance and says how many it left unread',
			first.ok === true && first.askedCount === 2 && mock.requests.length === 2 && first.remaining === 0 && first.skipped === 2 && first.cap === 2,
			JSON.stringify(first));
		harness.log.messages.length = 0;
		await harness.context.scanActiveTab();
		await settle(harness.log);
		const second = doneNotice(harness.log).response;
		check('a later scan with the allowance spent sends nothing and is refused at the allowance',
			second.ok === false && second.reason === 'cap-reached' && second.cap === 2 && mock.requests.length === 2);
		await mock.close();
	}

	// ---- 5. Never without the consent, a service, the switch, the coach ----
	{
		const cases = [
			['without the consent to send images', { preferences: preferencesWith({ pixelsEnabled: false }) }],
			['without a key', { preferences: preferencesWith(), key: '' }],
			['without a service address', { preferences: preferencesWith({ baseUrl: '' }) }],
			['without the feature\'s own switch', { preferences: preferencesWith({ features: {} }) }],
			['without the Testing coach', { preferences: preferencesWith({ coach: false }) }],
			['without AI assistance itself', { preferences: preferencesWith({ enabled: false }) }],
			['in the tutorial\'s practice audit', { preferences: preferencesWith(), tutorial: true }],
		];
		for (const [name, options] of cases) {
			const mock = await startMockAi({ completions: reply() });
			const run = await scanned(mock, options, false);
			check(`${name}, a scan reads nothing and sends nothing`,
				run.result.ok === true && run.log.pixels.length === 0 && mock.requests.length === 0
				&& !run.log.messages.some(message => message.type === 'scanner:ai-vision-auto'));
			await mock.close();
		}
	}

	// ---- 6. A tab that moves on --------------------------------------------
	{
		const mock = await startMockAi({ completions: reply() });
		const run = await scanned(mock, { preferences: preferencesWith(), navigateAfter: 2, capture: 'tab' });
		const response = doneNotice(run.log).response;
		check('when the tab moves to another page the reading stops, and the image cut after the move is not sent',
			response.ok === true && response.moved === true && response.cancelled === true
			&& response.askedCount === 1 && mock.requests.length === 1, JSON.stringify(response));
		check('what it read stays with the page it was read on',
			run.log.rules.length === 1 && run.log.rules[0].pageKey === PAGE_URL);
		await mock.close();
	}
	{
		const mock = await startMockAi(() => reply());
		const run = await scanned(mock, { preferences: preferencesWith(), clearAfter: 2 });
		const response = doneNotice(run.log).response;
		check('when the audit is cleared the reading stops, and no later image is sent',
			response.cancelled === true && mock.requests.length === 2, JSON.stringify([response, mock.requests.length]));
		await mock.close();
	}

	// ---- 7. A new scan stops a reading in progress -------------------------
	//
	// runScanPipeline injects scripts, runs axe and captures the tab, none of
	// which runs under Node, so this reads its opening as source: a scan
	// starting stops the reading in progress.
	{
		const pipeline = functionBlock('runScanPipeline', 'scanner-worker');
		check('a scan starting stops an image reading in progress',
			sourceMatches(pipeline, /if \(aiVisionController\) aiVisionController\.abort\(\);/));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll after-scan image reading checks passed');
	process.exit(failures ? 1 : 0);
}());
