// why-test: Scan shortcuts and document detection must respect the AT-safe page boundary.
'use strict';

/* Focused smoke for the worker's AT-safe refusal. While AT-safe mode is on
   the worker refuses every page touch. The refusal carries a reason that
   every caller passes on with its failure, so the panel can word the line
   for the view it is read in; a failure for any other cause carries none.
   A screenshot the refusal stopped records a neutral reason, which reads
   the same in either view and in the Workbench the export reaches.

   The service worker as a whole cannot be loaded in Node (it needs the live
   chrome.* surface and importScripts), so the functions under test are read
   out of the real worker source and run in a vm context against stubbed
   neighbours: the code driven here is the shipped code. How the panel words
   the refusal in each view is driven in smoke_panel_helper_routes.js and
   smoke_panel_polish.js.

   Run: node extension/tests/smoke_at_safe_refusal.js */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { functionSource, bracedBlockAfter, stripJsComments, collapseWhitespace, sourceHas } = require('../../tests/js/helpers/source-text.js');

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
// The lines are read from the catalogue that owns them, so an equal-looking
// literal in the worker could never satisfy these checks.
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const ScannerEvidence = require(path.join(ROOT, 'shared', 'evidence.js'));
const ScannerSamplePlan = require(path.join(ROOT, 'shared', 'sample-plan.js'));
const REFUSED = ScannerContent.text('error.atSafe');
const REFUSED_SHOT = ScannerContent.text('screenshot.atSafe');

function workerFunction(name) {
	const source = functionSource(name, 'scanner-worker');
	if (!source) throw new Error(`the worker no longer declares ${name}`);
	return source;
}

// The reason the refusal carries, read from the source the functions run
// from, so the checks below compare against the worker's own value.
const REASON_SOURCE = (collapseWhitespace(stripJsComments(worker)).match(/\bconst AT_SAFE_REASON = '[^']+';/) || [''])[0];
if (!REASON_SOURCE) throw new Error('the worker no longer declares AT_SAFE_REASON');
const RESPOND_WITH = bracedBlockAfter(worker, 'const respondWith = (promise, opts) =>');
if (!RESPOND_WITH) throw new Error('the worker no longer routes its answers through respondWith');

const DRIVEN = [
	'assertPageTouchAllowed',
	'atSafeRefusal',
	'refusalReason',
	'codedFailure',
	'codedError',
	'recordScanError',
	'tabDocumentWorkability',
	'runScanPipeline',
	'scanTab',
	'scanActiveTab',
	'handleScanCurrentPageCommand',
	'screenshotFailure',
	'helperTab',
	'helperEvidenceTab',
	'helperLogFinding',
	'bridgeTab',
	'bridgeCheck',
	'handleGuidedToggleRecording',
];

const PAGE = 'https://example.test/';
const TAB = { id: 7, windowId: 1, url: PAGE };

// ---- The harness the worker code runs against ------------------------------

function makeWorker(options) {
	const opts = options || {};
	const context = {
		console,
		Promise,
		String,
		Object,
		Array,
		JSON,
		Error,
		ScannerContent,
		ScannerEvidence,
		ScannerSamplePlan,
		stored: { guided: { atSafe: !!opts.atSafe }, findings: [] },
		writes: [],
		notified: [],
		scanStates: [],
		answers: [],
		probedTabs: [],
	};
	Object.assign(context, {
		getSession: () => Promise.resolve(JSON.parse(JSON.stringify(context.stored))),
		setSession: next => { context.writes.push(next); context.stored = next; return Promise.resolve(); },
		browserInfo: () => ({ name: 'Chromium', version: '1' }),
		// A page that cannot be reached refuses for a cause of its own.
		activeScannableTab: () => (opts.noPage ? Promise.reject(new Error('No page to work on.')) : Promise.resolve(TAB)),
		chrome: {
			scripting: { executeScript: async ({ target, func }) => { context.probedTabs.push(target.tabId); return [{ result: func() }]; } },
			runtime: { sendMessage: async message => { context.notified.push(message); } },
		},
		document: { contentType: opts.contentType || 'text/html' },
		panelIsOpen: async () => true,
		withTabScanLock: (id, run) => run(),
		// Injecting the helpers passes the AT-safe gate first; the source
		// check below pins that order in the real function.
		ensureHelperScript: () => context.assertPageTouchAllowed(),
		reflow320FirstArmedTabId: () => null,
		notifyGuidedCommand: payload => { context.notified.push(payload); },
		setScanState: state => { context.scanStates.push(state); return Promise.resolve(); },
		sendResponse: answer => { context.answers.push(answer); },
	});
	vm.createContext(context);
	const source = [REASON_SOURCE].concat(DRIVEN.map(workerFunction)).join('\n');
	vm.runInContext(`${source}\nthis.respondWith = (promise, opts) => ${RESPOND_WITH};`, context, { filename: 'service-worker.js (AT-safe refusal)' });
	return context;
}

const drain = () => new Promise(resolve => setImmediate(resolve));

(async () => {
	// ---- The gate and its refusal ------------------------------------------
	{
		const on = makeWorker({ atSafe: true });
		let refusal = null;
		try { await on.assertPageTouchAllowed(); } catch (err) { refusal = err; }
		check('with AT-safe mode on, a page touch is refused', !!refusal);
		check('the refusal says AT-safe mode is on and how to turn it off, from the catalogue', !!refusal && refusal.message === REFUSED);
		check('and carries its reason', !!refusal && refusal.reason === 'at-safe');
		const off = makeWorker({ atSafe: false });
		let allowed = true;
		try { await off.assertPageTouchAllowed(); } catch (err) { allowed = false; }
		check('with AT-safe mode off, a page touch is allowed', allowed);

		check('a failure built from the refusal carries its reason',
			JSON.stringify(on.refusalReason(on.atSafeRefusal())) === JSON.stringify({ reason: 'at-safe' }));
		check('a failure for any other cause carries none',
			JSON.stringify(on.refusalReason(new Error('Gone.'))) === '{}' && JSON.stringify(on.refusalReason(null)) === '{}');
		const refusedShot = on.screenshotFailure(on.atSafeRefusal());
		check('a screenshot the refusal stopped records the neutral reason',
			refusedShot.ok === false && refusedShot.code === 'screenshot-at-safe' && refusedShot.error === REFUSED_SHOT && refusedShot.reason === 'at-safe');
		const goneShot = on.screenshotFailure(new Error('Gone.'));
		check('a screenshot stopped for another cause records the catalogue line, with the cause as detail only',
			goneShot.ok === false && goneShot.code === 'screenshot-failed'
			&& goneShot.error === ScannerContent.text('error.screenshotFailed')
			&& goneShot.detail === 'Gone.' && !('reason' in goneShot));
		const restrictedShot = on.screenshotFailure(new Error('Cannot access contents of url "chrome://settings/".'));
		check('a screenshot the browser refuses for the page records the restricted line',
			restrictedShot.code === 'screenshot-restricted' && restrictedShot.error === ScannerContent.text('error.screenshotRestricted'));
		const evidence = ScannerEvidence.screenshotEvidenceFor(ScannerEvidence.markScreenshotFailure({}, refusedShot.error, refusedShot.code));
		check('the neutral reason records a failed capture the auditor can try again',
			evidence.state === ScannerEvidence.SCREENSHOT_STATES.FAILED && evidence.retryable && evidence.reason === REFUSED_SHOT);
	}

	// ---- Every answer the worker sends ----------------------------------------
	{
		const ctx = makeWorker({ atSafe: true });
		ctx.respondWith(Promise.reject(ctx.atSafeRefusal()), { scanState: true });
		await drain();
		check('a refused request answers with the line and its reason',
			JSON.stringify(ctx.answers[0]) === JSON.stringify({ ok: false, error: REFUSED, reason: 'at-safe' }));
		check('and the scan status, which shows in the Scanning view, takes the line as it stands',
			ctx.scanStates.length === 1 && ctx.scanStates[0].phase === 'error' && ctx.scanStates[0].error === REFUSED);
		ctx.respondWith(Promise.reject(ctx.atSafeRefusal()), { scanState: false });
		await drain();
		check('a panel request that opts out of the scan status still carries the reason',
			ctx.answers[1] && ctx.answers[1].reason === 'at-safe' && ctx.scanStates.length === 1);
		ctx.respondWith(Promise.reject(new Error('Gone.')));
		await drain();
		check('a request that failed for another cause answers without a reason',
			JSON.stringify(ctx.answers[2]) === JSON.stringify({ ok: false, error: 'Gone.' }));
		// Only a scan route opts in to the scan status: a request that names
		// no option, such as a Workbench hand-off, leaves it alone.
		check('a request that does not opt in writes no scan status', ctx.scanStates.length === 1);
	}

	// ---- The Workbench check before a hand-off ---------------------------------
	{
		const on = makeWorker({ atSafe: true });
		const refused = await on.bridgeCheck();
		check('the Workbench check refused under AT-safe mode carries the reason',
			refused.ok === true && refused.workbench === false && refused.error === REFUSED && refused.reason === 'at-safe');
		const away = makeWorker({ atSafe: false, noPage: true });
		const other = await away.bridgeCheck();
		check('a Workbench check that fails for another cause carries none', other.workbench === false && other.error === 'No page to work on.' && !('reason' in other));
	}

	// ---- A finding logged with a screenshot ----------------------------------
	{
		const ctx = makeWorker({ atSafe: true });
		const finding = { id: 'v-logged', pageUrl: PAGE, description: 'A synthetic finding for this smoke.', elements: [] };
		const result = await ctx.helperLogFinding(finding, 'viewport', true);
		const stored = ctx.stored.findings.find(item => item.id === 'v-logged');
		check('a finding logged under AT-safe mode is recorded without its screenshot',
			result.ok === true && result.screenshotCaptured === false && !!stored);
		check('the logging answers with the neutral reason', result.captureError === REFUSED_SHOT);
		check('and the finding keeps it, for the export to carry',
			!!stored && stored.screenshotReason === REFUSED_SHOT && stored.screenshotState === ScannerEvidence.SCREENSHOT_STATES.FAILED);
	}

	// ---- A shortcut the worker answers on its own ----------------------------
	{
		const on = makeWorker({ atSafe: true });
		await on.handleGuidedToggleRecording();
		check('the recording shortcut refused under AT-safe mode tells the panel the reason',
			on.notified.length === 1 && on.notified[0].ok === false && on.notified[0].error === REFUSED && on.notified[0].reason === 'at-safe');
		const away = makeWorker({ atSafe: false, noPage: true });
		await away.handleGuidedToggleRecording();
		check('refused for another cause, it tells the panel that cause and no reason',
			away.notified.length === 1 && away.notified[0].error === 'No page to work on.' && !('reason' in away.notified[0]));
	}

	{
		const safe = makeWorker({ atSafe: true });
		await safe.tabDocumentWorkability(TAB);
		await safe.handleScanCurrentPageCommand();
		check('AT-safe mode blocks document probes and the scan command',
			safe.probedTabs.length === 0 && safe.scanStates[0]?.error === REFUSED && safe.notified[0]?.error === REFUSED);

		const pdf = makeWorker({ contentType: 'application/pdf' });
		const kind = await pdf.tabDocumentWorkability(TAB);
		check('the document probe identifies a PDF at a web address without a PDF suffix', kind === 'pdf-page' && pdf.probedTabs[0] === TAB.id);
		pdf.respondWith(pdf.scanActiveTab(), { scanState: true });
		await drain();
		await pdf.handleScanCurrentPageCommand();
		const pdfMessage = ScannerContent.text('page.pdf');
		check('the button and Scan this page command both refuse the PDF before scanning it',
			pdf.answers[0]?.code === 'pdf-page' && pdf.answers[0]?.error === pdfMessage
			&& pdf.notified[0]?.error === pdfMessage && pdf.scanStates.every(state => state.phase === 'error'));
	}

	// ---- The failures read from the source -----------------------------------
	{
		// Injection needs the live chrome.scripting surface, so the gate's
		// place at the head of each injection, which the harness above
		// stands in for, is read from the source.
		['ensureHelperScript', 'ensureContentScript'].forEach(name => {
			const body = workerFunction(name);
			check(`${name} passes the AT-safe gate before it touches the page`,
				collapseWhitespace(body.slice(body.indexOf('{') + 1)).startsWith('await assertPageTouchAllowed();'));
		});
		// The area selection and the code card need the content script's
		// layers on a live page, so the failure each of their catches builds
		// is read from the source, and the builder it names is driven here.
		const areaFailure = "return codedFailure('area-selection', ScannerContent.text('error.areaSelection'), err);";
		['guidedCaptureEvidence', 'captureFindingImage'].forEach(name => {
			check(`${name} passes the reason on when the area selection is refused`, sourceHas(workerFunction(name), areaFailure));
		});
		check('the code card passes the reason on when it is refused',
			sourceHas(workerFunction('guidedCaptureEvidence'), 'if (!picture.ok) return picture;')
			&& sourceHas(workerFunction('guidedPictureInTurn'), "return codedFailure('code-card', ScannerContent.text('error.codeCard'), err);"));
		const on = makeWorker({ atSafe: true });
		[['area-selection', 'error.areaSelection', 'area selection'], ['code-card', 'error.codeCard', 'code card']].forEach(([code, key, name]) => {
			const refused = on.codedFailure(code, ScannerContent.text(key), on.atSafeRefusal());
			check(`a refused ${name} carries its code, the catalogue line and the reason`,
				refused.ok === false && refused.code === code && refused.error === ScannerContent.text(key) && refused.reason === 'at-safe');
			const browser = on.codedFailure(code, ScannerContent.text(key), new Error('Tabs cannot be edited right now.'));
			check(`a ${name} failing for another cause keeps the browser’s words as detail only`,
				browser.error === ScannerContent.text(key) && browser.detail === 'Tabs cannot be edited right now.' && !('reason' in browser));
		});
		// The walker and the card's outline answer through the panel's
		// command line and need a live page to reach their catch.
		check('the instance walker tells the panel the reason when it is refused',
			sourceHas(workerFunction('handleWalkerVerb'), 'notifyGuidedCommand(Object.assign({ ok: false, error: String(err && err.message || err) }, refusalReason(err)));'));
		check('the card’s outline tells the panel the reason when it is refused',
			sourceHas(workerFunction('handleCardManualCheckShow'), 'notifyGuidedCommand(Object.assign({ ok: false, error: `The element could not be outlined (${String(err && err.message || err)}). Run the scan again, then try again.` }, refusalReason(err)));'));
		// Confirming a check on the card captures from a live page.
		check('a screenshot refused when the card confirms a check records the neutral reason',
			sourceHas(workerFunction('handleCardResolveCheck'), 'capture = screenshotFailure(err);'));
	}

	if (failures) { console.error(`${failures} AT-safe refusal check(s) failed`); process.exit(1); }
	console.log('All AT-safe refusal checks passed');
	process.exit(0);
})();
