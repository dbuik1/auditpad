// why-test: Inline removal deletes saved evidence and must leave focus and other pages intact.
// Focused smoke test for the side panel's behaviour: the
// Scanning / Guided audit view switcher, collapsible sections, the direct
// observation-to-finding flow, manual checks surfaced on guided checks,
// and the three-position guidance dial over the walkthrough's helper copy.
// Unlike the other extension smokes (pure logic), this one drives the real
// sidepanel.html + sidepanel.js in jsdom behind a small chrome.* stub.
//
// Run: node extension/tests/smoke_panel_views.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { functionSource } = require('../../tests/js/helpers/source-text.js');
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { cssRulesFor, cssDeclaration, stripCssComments } = require('../../tests/js/helpers/source-text.js');
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));

let failures = 0;
function check(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');

// ---- Action-family icons ----------------------------------------------------
// Action families (open a page, locate an element, capture evidence, delete,
// add, rename) share the panel's quiet ghost styling, so the family is carried
// by a glyph beside the label as well as by colour and row position. The
// families are told apart here by the whole drawing, read out of the panel's
// own glyph table so a redrawn glyph updates both sides at once.
const panelSource = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
const FAMILY_GLYPHS = { open: 'external', locate: 'locate', camera: 'camera', bin: 'trash', plus: 'plus', pencil: 'pencil' };
function familyGlyph(family) {
	const match = panelSource.match(new RegExp(`\\n\\t\\t${FAMILY_GLYPHS[family]}: '([^']+)',`));
	return match ? match[1] : null;
}
// A button belongs to a family when it opts into the icon layout, carries a
// decorative svg, and that svg draws the family's glyph.
function carriesIcon(button, family) {
	if (!button || !button.classList.contains('btn-icon')) return false;
	const svg = button.querySelector('svg');
	if (!svg || svg.getAttribute('aria-hidden') !== 'true' || svg.getAttribute('focusable') !== 'false') return false;
	const glyph = familyGlyph(family);
	if (!glyph) return false;
	const drawn = button.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
	drawn.innerHTML = glyph;
	return svg.innerHTML === drawn.innerHTML;
}
// The panel's shared modules, in the order sidepanel.html loads them: the
// page's own script list is the load-order contract, so a module added there
// reaches every panel this smoke boots.
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

const vc = new VirtualConsole();
vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
const { window } = dom;
const { document } = window;
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};

// ---- chrome.* stub: storage-backed, promise-shaped, listener-collecting ----
const storageData = {};
const sessionStoreData = {};
// Every key written to extension storage, in order, so a test can prove what
// never reached the disk.
const localWriteLog = [];
const storageListeners = [];
let sessionWrites = 0;
const sentMessages = [];
// window-focus listeners the panel registers, so the test can simulate the
// focus change the reflow320 popup causes.
const focusListeners = [];
// Scan this page state: the worker-held offer the panel queries, and the
// scripted response to a scanner:scan-state request — both mutable so the
// state-scan block below can walk the offer lifecycle.
const runtimeListeners = [];
let stubStateOffer = null;
let stubStateView = null;
let stubScanStateResponse = { ok: false, error: 'stubbed' };
// The automated 320 px reflow scan: the scripted scanner:scan-reflow
// response, mutable so the reflow block below can walk refusals and success.
let stubReflowResponse = { ok: false, error: 'stubbed' };
/* The manual 320 px reflow walkthrough: a miniature of the worker's armed
   state, so the panel's arm / advance / restore round trips are exercised
   against the same shape the worker returns. `stubReflow320Refusal` scripts a
   polite refusal instead of arming. */
const ScannerHelpersModule = require(path.join(ROOT, 'shared', 'helpers.js'));
let stubReflow320 = null;
let stubReflow320Refusal = null;
let stubReflow320Diff = { horizontalOverflowPx: 0, newlyClipped: [], offenders: [], offendersCapped: false, hasEvidence: false };
function stubReflow320State() {
	if (!stubReflow320) return null;
	const position = ScannerHelpersModule.walkthroughStep('reflow320', stubReflow320.stepIndex);
	return {
		armed: true,
		// The audited page the worker records at arming — while the view is
		// armed the active-tab lookup sees the parked placeholder instead.
		pageUrl: 'https://example.test/',
		pageTitle: 'Example',
		stepIndex: position.index,
		stepCount: position.count,
		step: position.step,
		diff: stubReflow320Diff,
		measuredWidth: stubReflow320.measuredWidth,
	};
}
/* The worker's answer to a re-measure. It carries the outcome the run
   actually had, so the panel can announce a measured range or a failure to
   measure rather than one sentence for both. */
let stubMeasureContrastResponse = { ok: true, measured: true, status: 'stubbed' };
// Dialog focus check (Pass B): the scripted scanner:dialog-check response
// and the stops handed back by a helper:tab-stop — both mutable so the
// dialog block below can walk the whole flow.
let stubDialogCheckResponse = { ok: false, error: 'stubbed' };
let stubTabStopsResponse = [];
/* The walker's code-only remainder: the scripted scanner:walker-code-instances
   response and a record of every request, so the disclosure's rendering, its
   escaping and its per-check caching can all be driven. The snippets are
   synthetic and deliberately hostile — a page decides these bytes, so the
   panel must render them as text and never as markup. */
let stubCodeOnlyResponse = { ok: false, error: 'stubbed' };
let stubCodeCaptureResponse = { ok: true, text: 'Evidence captured for: a stub check.' };
const codeOnlyRequests = [];
const codeCaptureRequests = [];
const tabActivatedListeners = [];
// An area capture that stays in flight until the test resolves it, so the
// panel's Escape-while-selecting binding can be exercised mid-selection.
let stubAreaCaptureDeferred = null;
// A one-shot helper:tab-start rejection, so the failed-start focus path can
// be exercised. Cleared as it fires; the next start succeeds normally.
let stubTabStartFailure = null;
/* The page recorder's own state, as the worker's read-only
   scanner:recorder-status route reports it. Seeded as a recording already
   running with stops collected, because that is the state a panel reopened
   after an explicit start actually meets. */
const RESTORED_STOPS = [
	{ uid: 'top:1', order: 1, selector: '#nav-home', tag: 'a', name: 'Home', rect: { x: 0, y: 0, width: 40, height: 20 } },
	{ uid: 'frame:1', order: 2, selector: '#accept', tag: 'button', name: 'Accept cookies', rect: { x: 0, y: 40, width: 90, height: 30 } },
];
let stubRecorderStatus = { ok: true, present: true, recording: true, explicit: true, stops: RESTORED_STOPS, pageHasFocus: true };
/* The scripted helper:structure-collect response. Mutable so the structure
   block can walk a short outline (no bypass link) and a long one carrying a
   level skip. The short outline is the seeded default. */
// The scripted helper:announce-collect response: the read-only control
// census the assistive-technology callout collects.
let stubAnnounceCollect = { ok: false, error: 'stubbed' };
let stubStructureResponse = {
	ok: true,
	headings: [{ level: 2, text: '', selector: 'h2.empty' }],
	landmarks: [{ selector: 'nav.primary', role: 'navigation', label: '', order: 1 }],
	analysis: {
		outline: [{ level: 2, text: '', selector: 'h2.empty', hidden: false, flags: [{ type: 'empty-heading', message: 'This heading is empty.' }] }],
		pageFlags: [],
		landmarkFlags: [],
	},
};
/* The page inspectors' scripted answers, keyed by command, in the shape
   the worker's scanner:helper-inspect route returns: the page's evidence
   with the worker's analysis under `inspection`. Requests are kept so the
   block can check which commands ran and that no probe ran by itself. */
const inspectRequests = [];
let stubStructureInspection = null;
const stubInspectResponses = {};
let stubMultipleWaysResponse = { ok: true, analysis: { items: [], count: 0, flaggedCount: 0, notes: [] }, page: null };
/* What the browser reports for chrome.commands.getAll: a bound command, two
   unbound ones, and the browser-level action command the walkthrough's help
   has no business describing. The manifest's suggested keys are only ever
   requests — Chrome refuses the ones that collide with its own accelerators —
   so the panel's help must render this list, never the manifest. */
const stubCommands = [
	{ name: 'guided-pass', description: 'Guided audit: answer Yes to the current check', shortcut: 'Ctrl+Shift+Y' },
	{ name: 'guided-next-unanswered', description: 'Guided audit: go to the next unanswered check', shortcut: '' },
	{ name: 'guided-focus-card', description: 'Guided audit: move keyboard focus into the on-page walkthrough card', shortcut: 'Ctrl+Shift+K' },
	{ name: 'add-current-page', description: 'Add the current page to the sample plan', shortcut: '' },
	{ name: '_execute_action', description: 'Activate the extension', shortcut: 'Ctrl+Shift+Z' },
];
// Every chrome.tabs.create the panel asks for, so the shortcut-settings button
// can be checked against the address it opens.
const createdTabs = [];
// What scanner:get-page-tab reports, when a test needs the active tab to be
// something other than the ordinary web page above.
let stubPageTab = null;
/* The page's own answer to whether anything the Scanner drew is still on
   it, and whether the helper draw commands succeed. Off by default so the
   blocks above meet the refusals they were written against. */
let stubOverlayStatus = { ok: false, error: 'stubbed' };
let stubOverlayDraws = false;
window.chrome = {
	storage: {
		local: {
			get: keys => {
				const out = {};
				(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storageData) out[k] = storageData[k]; });
				return Promise.resolve(out);
			},
			set: obj => {
				Object.keys(obj).forEach(k => { storageData[k] = obj[k]; localWriteLog.push(k); });
				return Promise.resolve();
			},
			remove: keys => {
				(Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storageData[k]; });
				return Promise.resolve();
			},
		},
		// The browser-session store the AI key is held in. Kept apart from
		// storageData so a test can prove what reached the device and what
		// stayed with the session.
		session: {
			get: keys => {
				const out = {};
				(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in sessionStoreData) out[k] = sessionStoreData[k]; });
				return Promise.resolve(out);
			},
			set: obj => {
				Object.keys(obj).forEach(k => { sessionStoreData[k] = obj[k]; });
				return Promise.resolve();
			},
			remove: keys => {
				(Array.isArray(keys) ? keys : [keys]).forEach(k => { delete sessionStoreData[k]; });
				return Promise.resolve();
			},
		},
		// Every session write in the worker counts one higher than the write
		// before it, and the panel ignores a lower count as late news. The
		// blocks below put earlier copies back, so each arrives as a new write.
		onChanged: { addListener: fn => storageListeners.push((changes, area) => {
			const incoming = changes.session && changes.session.newValue;
			if (incoming && area === 'local') {
				sessionWrites = Math.max(sessionWrites, Number(storageData.session?.writes) || 0) + 1;
				incoming.writes = sessionWrites;
			}
			return fn(changes, area);
		}) },
	},
	runtime: {
		connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
		onMessage: { addListener: fn => runtimeListeners.push(fn) },
		// The tutorial resolves the bundled practice page and its committed
		// results through the extension's own base URL.
		getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
		sendMessage: message => {
			sentMessages.push(message);
			if (message && message.type === 'scanner:get-page-tab') {
				// While the reflow320 view is armed the page's tab lives in a
				// popup the lookup skips — the active tab is the parked
				// about:blank placeholder, exactly as in the real browser.
				if (stubReflow320) {
					return Promise.resolve({ ok: true, tab: { url: 'about:blank', title: '' } });
				}
				// The tutorial's results chapter is worked with the practice page
				// as the active tab, so the panel's own gate can be driven.
				if (stubPageTab) return Promise.resolve({ ok: true, tab: stubPageTab });
				return Promise.resolve({ ok: true, tab: { url: 'https://example.test/', title: 'Example' } });
			}
			if (message && message.type === 'scanner:state-offer-get') {
				return Promise.resolve({ ok: true, offer: stubStateOffer, states: stubStateView });
			}
			if (message && message.type === 'scanner:state-rename') {
				return Promise.resolve({ ok: true, id: message.id, label: message.label });
			}
			if (message && message.type === 'scanner:state-remove') {
				return Promise.resolve({ ok: true, id: message.id, removedFindingCount: 1 });
			}
			if (message && message.type === 'scanner:state-restore-dismissed') {
				return Promise.resolve({ ok: true });
			}
			if (message && message.type === 'scanner:dismiss-state-offer') {
				return Promise.resolve({ ok: true });
			}
			if (message && message.type === 'scanner:scan-state') {
				return Promise.resolve(stubScanStateResponse);
			}
			if (message && message.type === 'scanner:scan-reflow') {
				return Promise.resolve(stubReflowResponse);
			}
			if (message && message.type === 'scanner:reflow320-arm') {
				if (stubReflow320Refusal) return Promise.resolve({ ok: false, reason: stubReflow320Refusal });
				stubReflow320 = { stepIndex: 0, measuredWidth: 320 };
				return Promise.resolve({ ok: true, state: stubReflow320State() });
			}
			if (message && message.type === 'scanner:reflow320-disarm') {
				stubReflow320 = null;
				return Promise.resolve({ ok: true, state: null });
			}
			if (message && message.type === 'scanner:reflow320-step') {
				if (stubReflow320 && message.advance) {
					stubReflow320.stepIndex = ScannerHelpersModule.walkthroughStep('reflow320', stubReflow320.stepIndex + 1).index;
				}
				return Promise.resolve({ ok: true, state: stubReflow320State() });
			}
			if (message && message.type === 'scanner:highlight-finding') {
				return Promise.resolve({ ok: true });
			}
			if (message && message.type === 'scanner:measure-contrast') {
				return Promise.resolve(stubMeasureContrastResponse);
			}
			if (message && message.type === 'scanner:dialog-check') {
				return Promise.resolve(stubDialogCheckResponse);
			}
			if (message && message.type === 'scanner:walker-code-instances') {
				codeOnlyRequests.push(message);
				return Promise.resolve(stubCodeOnlyResponse);
			}
			if (message && message.type === 'scanner:recorder-status') {
				return Promise.resolve(stubRecorderStatus);
			}
			if (message && message.type === 'scanner:helper-inspect') {
				inspectRequests.push(message);
				if (message.command === 'helper:structure-collect') {
					return Promise.resolve(Object.assign({}, stubStructureResponse, { inspection: stubStructureInspection }));
				}
				if (stubInspectResponses[message.command]) return Promise.resolve(stubInspectResponses[message.command]);
				return Promise.resolve({ ok: false, error: 'stubbed' });
			}
			if (message && message.type === 'scanner:multiple-ways') {
				inspectRequests.push(message);
				return Promise.resolve(stubMultipleWaysResponse);
			}
			if (message && message.type === 'scanner:overlay-status') {
				return Promise.resolve(stubOverlayStatus);
			}
			if (message && message.type === 'scanner:clear-page-overlay') {
				return Promise.resolve({ ok: true });
			}
			if (message && message.type === 'scanner:helper-run' && stubOverlayDraws) {
				if (message.command === 'helper:structure-overlay') return Promise.resolve({ ok: true });
				if (message.command === 'helper:spacing-apply') return Promise.resolve({ ok: true, applied: true, issues: [], issueCount: 0 });
			}
			if (message && message.type === 'scanner:helper-run') {
				if (message.command === 'helper:tab-start') {
					if (stubTabStartFailure) {
						const failure = stubTabStartFailure;
						stubTabStartFailure = null;
						return Promise.reject(new Error(failure));
					}
					return Promise.resolve({ ok: true });
				}
				if (message.command === 'helper:tab-stop') return Promise.resolve({ ok: true, stops: stubTabStopsResponse });
				if (message.command === 'helper:focus-element') return Promise.resolve({ ok: true, focused: false });
				if (message.command === 'helper:announce-collect') return Promise.resolve(stubAnnounceCollect);
				if (message.command === 'helper:structure-collect') {
					return Promise.resolve(stubStructureResponse);
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			}
			if (message && message.type === 'scanner:guided-capture-evidence' && message.area && stubAreaCaptureDeferred) {
				return stubAreaCaptureDeferred;
			}
			if (message && message.type === 'scanner:guided-capture-evidence' && message.codeInstance) {
				codeCaptureRequests.push(message);
				return Promise.resolve(stubCodeCaptureResponse);
			}
			if (message && message.type === 'scanner:cancel-region') {
				return Promise.resolve({ ok: true, cancelled: true });
			}
			if (message && message.type === 'scanner:helper-log-finding') {
				return Promise.resolve({ ok: true, screenshotCaptured: true });
			}
			if (message && message.type === 'scanner:observation-recapture') {
				return Promise.resolve({ ok: true, text: 'Screenshot replaced.' });
			}
			return Promise.resolve({ ok: false, error: 'stubbed' });
		},
	},
	tabs: {
		getCurrent: cb => cb(null),
		create: props => { createdTabs.push(props); return Promise.resolve({ id: 99 }); },
		// Collected so a tab change can be simulated: it is what invalidates
		// the panel's per-page render caches.
		onActivated: { addListener: fn => tabActivatedListeners.push(fn) },
		onUpdated: { addListener() {} },
	},
	commands: { getAll: () => Promise.resolve(stubCommands) },
	windows: { onFocusChanged: { addListener: fn => focusListeners.push(fn) } },
};
/* jsdom has no fetch, and the tutorial reads its committed practice-page
   results through one. Served from the real file, so the seeded chapter is
   driven against the bytes that ship. */
const fixtureRequests = [];
window.fetch = url => {
	fixtureRequests.push(String(url));
	const name = String(url).replace(/^chrome-extension:\/\/smoke\//, '');
	const file = path.join(ROOT, name);
	if (!fs.existsSync(file)) return Promise.reject(new Error(`no such bundled file: ${name}`));
	const body = fs.readFileSync(file, 'utf8');
	return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(body)) });
};

// Seed a session: one scanned page, one needs-review finding mapped to a
// checklist question, one pending observation capture.
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
storageData.session = {
	// Every stored audit has a run ID, given when it is first saved.
	runId: 'run-panel-views',
	settings: { includeTagStrip: true },
	pages: {
		'https://example.test/': { url: 'https://example.test/', title: 'Example', elementTypes: ['images', 'forms'], scannedAt: '2026-12-08T11:18:00Z' },
		// Scanned outside the plan — the coverage list's "extra" case.
		'https://example.test/extra': { url: 'https://example.test/extra', title: 'Extra page', elementTypes: [] },
	},
	samplePlan: [{ id: 'sp-1', url: 'https://example.test/', name: 'Example' }],
	findings: [{
		id: 'nr-1',
		status: 'needsReview',
		description: 'Image may need a text alternative reviewed by a person.',
		ruleId: 'image-alt-review',
		checkGuidance: 'Look at the image and judge whether its alt text conveys the meaning. Decorative images should have empty alt text instead. Check nearby captions do not repeat the description.',
		workbenchQuestions: ['q-p1-alttext-exists'],
		elements: [{ target: 'img.hero', html: '<img class="hero">' }],
		wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}, {
		// Mapped to a keyboard-stage question, so the keyboard stage-review
		// step must surface it beside that question's card.
		id: 'nr-2',
		status: 'needsReview',
		description: 'Interactive control may not be reachable by keyboard.',
		ruleId: 'keyboard-review',
		checkGuidance: 'Tab to the control and confirm it can be operated.',
		workbenchQuestions: ['q-p2-keyboard-access'],
		elements: [{ target: '.custom-widget', html: '<div class="custom-widget"></div>' }],
		wcagCriteria: [{ wcag: '2.1.1', wcagText: 'Keyboard' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}, {
		// Canvas contrast sampler (assisted evidence): a color-contrast review
		// item that already carries a measured worst-case ratio, so its review
		// card must render the assisted-evidence line and the Measure button.
		id: 'nr-contrast',
		status: 'needsReview',
		description: 'Text over a gradient background may not meet the contrast minimum.',
		ruleId: 'color-contrast',
		checkGuidance: 'Use an eyedropper on the flagged text against its rendered background.',
		workbenchQuestions: [],
		elements: [{ target: '.hero-heading', html: '<h1 class="hero-heading">Welcome</h1>' }],
		wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
		contrastMeasure: {
			elements: [{ target: '.hero-heading', worst: 2.9, required: 4.5, largeText: false, unmeasurable: false }],
			worst: 2.9, required: 4.5, largeText: false,
			measuredAt: '2026-07-21T09:00:00Z', cap: 5, elementCount: 1,
		},
	}, {
		// The text-mask measurement (version 2) reading a measured FAIL, with
		// its own as-is capture already attached as evidence and an unmeasured
		// remainder to disclose. The card offers the one-click log; pressing it
		// is the disposal.
		id: 'nr-contrast-fail',
		status: 'needsReview',
		description: 'Text over an image background may not meet the contrast minimum.',
		ruleId: 'color-contrast',
		checkGuidance: 'Use an eyedropper on the flagged text against its rendered background.',
		workbenchQuestions: [],
		elements: [
			{ target: '.promo-line', html: '<p class="promo-line">Save today</p>' },
			{ target: '.promo-note', html: '<p class="promo-note">Terms apply</p>' },
		],
		wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
		screenshot: 'data:image/png;base64,iVBORw0KGgo=',
		screenshotState: 'present',
		contrastMeasure: {
			version: 2,
			elements: [{ target: '.promo-line', worst: 1.6, best: 1.7, required: 4.5, largeText: false, uniform: false, coverage: 0.31, tier: 'fail', reason: '', unmeasurable: false, fg: '#cccccc', worstBg: '#ffffff' }],
			worst: 1.6, best: 1.7, required: 4.5, largeText: false, uniform: false,
			tier: 'fail', tierReason: '',
			occurrenceTotal: 2, measuredCount: 1, skippedFrames: 0, skippedShadow: 0, cap: 5,
			measuredAt: '2026-08-12T09:00:00Z',
			provenance: { browser: { name: 'Google Chrome', version: '128' }, engine: '4.12.1', dpr: 2, viewport: { width: 1280, height: 800 }, theme: 'light', forcedColors: false, calibrationDelta: 0 },
		},
	}, {
		// The same measurement reading a measured PASS over every occurrence.
		id: 'nr-contrast-pass',
		status: 'needsReview',
		description: 'Text over a gradient background may not meet the contrast minimum.',
		ruleId: 'color-contrast',
		checkGuidance: 'Use an eyedropper on the flagged text against its rendered background.',
		workbenchQuestions: [],
		elements: [{ target: '.card-title', html: '<h2 class="card-title">Opening hours</h2>' }],
		wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
		contrastMeasure: {
			version: 2,
			elements: [{ target: '.card-title', worst: 6.1, best: 12.4, required: 4.5, largeText: false, uniform: false, coverage: 0.28, tier: 'pass', reason: '', unmeasurable: false }],
			worst: 6.1, best: 12.4, required: 4.5, largeText: false, uniform: false,
			tier: 'pass', tierReason: '',
			occurrenceTotal: 1, measuredCount: 1, skippedFrames: 0, skippedShadow: 0, cap: 5,
			measuredAt: '2026-08-12T09:00:00Z',
			provenance: { browser: { name: 'Google Chrome', version: '128' }, engine: '4.12.1', dpr: 2, viewport: { width: 1280, height: 800 }, theme: 'light', forcedColors: false, calibrationDelta: 0 },
		},
	}, {
		// Large text, so the AA requirement is 3:1 and the enhanced (1.4.6)
		// minimum 4.5:1 — one card naming two different numbers.
		id: 'nr-contrast-large',
		status: 'needsReview',
		description: 'Large text over a gradient background may not meet the contrast minimum.',
		ruleId: 'color-contrast',
		checkGuidance: 'Use an eyedropper on the flagged text against its rendered background.',
		workbenchQuestions: [],
		elements: [{ target: '.banner-title', html: '<h2 class="banner-title">Book a visit</h2>' }],
		wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
		contrastMeasure: {
			version: 2,
			elements: [{ target: '.banner-title', worst: 3.8, best: 6.4, required: 3, largeText: true, uniform: false, coverage: 0.24, tier: 'pass', reason: '', unmeasurable: false }],
			worst: 3.8, best: 6.4, required: 3, largeText: true, uniform: false,
			tier: 'pass', tierReason: '',
			occurrenceTotal: 1, measuredCount: 1, skippedFrames: 0, skippedShadow: 0, cap: 5,
			measuredAt: '2026-08-13T09:00:00Z',
			provenance: { browser: { name: 'Google Chrome', version: '128' }, engine: '4.12.1', dpr: 2, viewport: { width: 1280, height: 800 }, theme: 'light', forcedColors: false, calibrationDelta: 0 },
		},
	}, {
		// Pass B: an advisory content-style item (shared/content-style.js) —
		// no WCAG criteria, mapped to the capitals checklist question. It must
		// ride the Manual checks suggested queue like any scan-found check.
		id: 'nr-style',
		status: 'needsReview',
		advisory: true,
		description: 'Links inside body text were found without an underline – colour alone is easy to miss.',
		ruleId: 'link-in-text-block',
		checkGuidance: 'Confirm the flagged links are distinguishable from the surrounding text without colour.',
		workbenchQuestions: ['q-p1-links-new-tab'],
		elements: [
			{ target: 'main > p.intro a', html: '<a href="/apply">Apply now</a>', summary: 'Link styled by colour alone: "Apply now".' },
			{ target: 'div.banner > a', html: '<a href="/sign-up">Sign up today</a>', summary: 'Link styled by colour alone: "Sign up today".' },
		],
		wcagCriteria: [],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}, {
		// Pass C: a STALE advisory resolution — resolved 'finding', an option
		// advisory items do not offer. New sessions cannot reach this state;
		// a stored one must still read honestly (the item stays a reminder,
		// never an exported finding).
		id: 'nr-style-stale',
		status: 'needsReview',
		advisory: true,
		description: 'Inline spacing was found that overrides the reader’s own text spacing.',
		ruleId: 'avoid-inline-spacing',
		checkGuidance: 'Apply the WCAG text-spacing values to the flagged element and confirm nothing is clipped.',
		workbenchQuestions: ['q-p3-text-spacing'],
		elements: [{ target: 'main > p.intro', html: '<p class="intro" style="line-height:1!important">Text.</p>' }],
		wcagCriteria: [],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
		resolution: { outcome: 'finding', note: '' },
	}, {
		// An advisory best-practice VIOLATION (axe best-practice rule): it
		// must render in the Best-practice suggestions section, never under
		// the WCAG results heading.
		id: 'v-advisory-region',
		status: 'violation',
		advisory: true,
		description: 'Page content is not contained within a landmark region, so screen reader users navigating by landmark cannot easily locate or skip that content.',
		ruleId: 'region',
		elements: [{ target: 'div.footer-links', html: '<div class="footer-links">…</div>' }],
		wcagCriteria: [],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}, {
		id: 'v-multi-criteria',
		status: 'violation',
		description: 'The control has incomplete programmatic information, so screen reader users are not told what it does.',
		ruleId: 'button-name',
		recommendation: 'Ensure all buttons have an accessible name that describes their action.',
		recommendationKind: 'curated-recommendation',
		fixExample: '<button aria-label="Search this site">Search</button>',
		fixExampleKind: 'general-example',
		elements: [
			{
				id: 'occ-control-1',
				target: 'button.primary',
				html: '<button class="primary"></button>',
				summary: 'Fix the primary action:\nAdd a name that describes submitting the form.',
				remediation: 'Fix the primary action:\nAdd a name that describes submitting the form.',
				remediationKind: 'detector-guidance',
			},
			{
				id: 'occ-control-2',
				target: 'button.secondary',
				html: '<button class="secondary" aria-label=""></button>',
				summary: 'Fix the secondary action:\nReplace its empty accessible name.',
				remediation: 'Fix the secondary action:\nReplace its empty accessible name.',
				remediationKind: 'detector-guidance',
			},
		],
		wcagCriteria: [
			{ wcag: '1.3.1', wcagText: 'Info and Relationships' },
			{ wcag: '4.1.2', wcagText: 'Name, Role, Value' },
		],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}, {
		id: 'v-generic-aria',
		status: 'violation',
		description: 'The ARIA option does not have its required parent role.',
		ruleId: 'aria-required-parent',
		recommendation: 'Ensure elements with an ARIA role that requires a specific parent role are contained within that parent.',
		recommendationKind: 'curated-recommendation',
		elements: [{
			id: 'occ-generic-aria-1',
			target: 'div[role="option"]',
			html: '<div role="option">Choice</div>',
			summary: 'Fix any of the following:\nThe required parent role was not found.',
			remediation: 'Fix any of the following:\nThe required parent role was not found.',
			remediationKind: 'detector-guidance',
		}],
		wcagCriteria: [{ wcag: '4.1.2', wcagText: 'Name, Role, Value' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}, {
		// A page-level violation (target html): its card carries no
		// problem-code block — the captured annotation card is the code
		// evidence — and it renders inside the shared criterion-group box.
		id: 'v-page-level',
		status: 'violation',
		description: 'The page does not declare its language.',
		ruleId: 'html-has-lang',
		elements: [{ id: 'occ-page-1', target: 'html', html: '<html>' }],
		wcagCriteria: [{ wcag: '3.1.1', wcagText: 'Language of Page' }],
		pageUrl: 'https://example.test/',
		page: { url: 'https://example.test/', title: 'Example' },
	}],
	parked: [{
		id: 'po-1', image: TINY_PNG, url: 'https://example.test/', pageTitle: 'Example',
		stepIndex: 0, stepLabel: 'Setup', note: 'Logo contrast looks weak', at: '2026-07-17T10:00:00Z',
	}],
	guided: { answers: {}, planIndex: 0 },
};

// boot.js runs first in the real panel (first-paint prefetch + early
// theme); evaluating it here proves sidepanel.js consumes the prefetch.
window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
for (const file of SHARED) {
	window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
}
window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));

// Interface text a check needs is read from the Scanner's copy catalogue by
// key, so a reworded string never breaks a behaviour check.
const copyText = (key, values) => window.ScannerContent.text(key, values);
// True when text is the catalogue entry for key with values filled in, where a
// value given as ANY_VALUE stands for any non-empty text the check cannot fix
// in advance (the name of the next group, say).
const ANY_VALUE = '\u0000';
function matchesCopy(text, key, values) {
	const parts = copyText(key, values).split(ANY_VALUE).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(`^${parts.join('.+')}$`).test(String(text || ''));
}

const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
// One model field's filtered list in the AI settings, driven the way an
// auditor drives it.
function aiModelPicker(doc, win, id) {
	const picker = doc.querySelector(`[data-model-picker="${id}"]`);
	const radios = () => Array.from(picker.querySelectorAll('.ai-model-radio'));
	return {
		node: picker,
		filter: picker ? picker.querySelector('.ai-model-filter') : null,
		store: picker ? picker.querySelector('.ai-model-value') : null,
		list: picker ? picker.querySelector('.picker-list') : null,
		count: () => picker.querySelector('.picker-count').textContent,
		values: () => radios().map(radio => radio.value),
		names: () => radios().map(radio => radio.closest('label').querySelector('.picker-option-name').textContent),
		meta: value => radios().find(radio => radio.value === value)?.closest('label').querySelector('.picker-option-note')?.textContent || '',
		checked: () => radios().filter(radio => radio.checked).map(radio => radio.value),
		type(text) {
			this.filter.value = text;
			this.filter.dispatchEvent(new win.Event('input', { bubbles: true }));
		},
		choose(value) {
			const radio = radios().find(item => item.value === value);
			if (!radio) return false;
			radio.checked = true;
			radio.dispatchEvent(new win.Event('change', { bubbles: true }));
			return true;
		},
		fold: () => picker.querySelector('.ai-model-fold'),
		openFold() {
			const fold = picker.querySelector('.ai-model-fold');
			if (!fold) return;
			fold.click();
		},
	};
}
function openDisclosure(win, details) {
	details.open = true;
	details.dispatchEvent(new win.Event('toggle'));
}
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));

// ---- Disclosure depth over the rendered panel ----
// At most two levels of disclosure, counted on the panel as it renders.
// A disclosure is a <details> element, or a control carrying aria-expanded –
// a collapsible section's toggle, More scans, an inline "more" toggle – where
// the region it governs is the element its aria-controls names. A combobox's
// aria-expanded reports its list, not a fold, so it does not count. A
// control's depth is one more than the disclosures its own control sits
// inside: a section, then a disclosure in it, is two; a third inside that is
// the limit broken. Only controls the panel renders are measured: one under a
// hidden ancestor is not on screen, unless that ancestor is itself the region
// of a fold the auditor can open.
function disclosureDepths(doc) {
	const governed = new Map();
	doc.querySelectorAll('[aria-expanded][aria-controls]').forEach(control => {
		// A modal has its own disclosure depth, independent of the toolbar that opens it.
		if (control.getAttribute('role') === 'combobox' || control.getAttribute('aria-haspopup') === 'dialog') return;
		control.getAttribute('aria-controls').split(/\s+/).filter(Boolean).forEach(id => {
			const region = doc.getElementById(id);
			if (region && !governed.has(region)) governed.set(region, control);
		});
	});
	const name = node => {
		const own = node.tagName === 'DETAILS' ? node.querySelector(':scope > summary') : node;
		const text = (own ? own.textContent : '').replace(/\s+/g, ' ').trim().slice(0, 40);
		const tag = node.id ? `#${node.id}` : (node.classList.length ? `.${node.classList[0]}` : node.tagName.toLowerCase());
		return text ? `${tag} "${text}"` : tag;
	};
	// The same level named by its markup alone, so a path reads the same
	// whatever the session holds.
	const kind = node => {
		if (node.dataset.sectionToggle) return `section:${node.dataset.sectionToggle}`;
		if (node.tagName === 'DETAILS') return node.id ? `details#${node.id}` : `details.${node.classList[0] || ''}`;
		const plain = Array.from(node.classList).find(cls => !/^btn/.test(cls));
		if (plain) return `.${plain}`;
		const data = Array.from(node.attributes).find(attr => attr.name.startsWith('data-'));
		return data ? `[${data.name}]` : node.tagName.toLowerCase();
	};
	const controls = [
		...Array.from(doc.querySelectorAll('details > summary')).filter(summary => summary.parentElement.querySelector(':scope > summary') === summary)
			.map(summary => ({ control: summary, label: summary.parentElement })),
		...Array.from(doc.querySelectorAll('[aria-expanded]'))
			.filter(control => control.getAttribute('role') !== 'combobox'
				&& control.getAttribute('aria-haspopup') !== 'dialog' && control.tagName !== 'SUMMARY')
			.map(control => ({ control, label: control })),
	];
	const measured = [];
	controls.forEach(({ control, label }) => {
		const path = [name(label)];
		const kinds = [kind(label)];
		let rendered = true;
		const start = control.tagName === 'SUMMARY' ? control.parentElement.parentElement : control.parentElement;
		for (let node = start; node && node !== doc.body; node = node.parentElement) {
			const opener = governed.get(node);
			if (node.hidden && !opener) { rendered = false; break; }
			const level = node.tagName === 'DETAILS' ? node : opener;
			if (level) { path.unshift(name(level)); kinds.unshift(kind(level)); }
		}
		if (rendered && control.hidden) rendered = false;
		if (rendered) measured.push({ control, depth: path.length, path: path.join(' > '), kind: kinds.join(' > ') });
	});
	return measured;
}
// Three-deep paths the panel may still draw, each named by its markup. The
// table is empty and may only stay so: a path missing from it fails, and an
// entry no state reaches any more fails too, so a flattened path leaves the
// table with it.
const DISCLOSURE_DEPTH_KNOWN = new Set([]);
const disclosureDepthSeen = new Set();
// Fails naming every path deeper than two in the state the panel is in now.
function checkDisclosureDepth(state, root) {
	const deep = disclosureDepths(document).filter(entry => entry.depth > 2 && (!root || root.contains(entry.control)));
	deep.forEach(entry => disclosureDepthSeen.add(entry.kind));
	const unknown = deep.filter(entry => !DISCLOSURE_DEPTH_KNOWN.has(entry.kind));
	check(unknown.length === 0, `${state}: no disclosure sits more than two deep${unknown.length ? ` – ${Array.from(new Set(unknown.map(entry => `${entry.path} (${entry.kind})`))).join('; ')}` : ''}`);
}

(async () => {
	console.log('Side panel views, sections, observations and manual checks');
	await tick(); await tick();

	/* 0. A reopened panel finds the recording that is still running.
	   An explicit start closes the panel, so the recorder outlives it; the
	   panel-local state does not. On boot the panel asks the page what is
	   running and restores it, or leaves its empty state alone when nothing
	   answers. */
	{
		check(sentMessages.some(m => m && m.type === 'scanner:recorder-status'), 'the panel asks the page what the recorder is doing when it opens');
		check(!sentMessages.some(m => m && m.type === 'scanner:helper-run'), 'the boot query injects no helper into the page');
		const bootedResults = document.querySelector('#helper-tabStops [data-role="helper-results"]');
		check(!!bootedResults && bootedResults.querySelectorAll('button[data-helper-act="stop-show"]').length === 2, 'a reopened panel shows the stops the running recording has already collected');
		const bootedStop = document.querySelector('#helper-tabStops button[data-helper-act="tab-stop"]');
		check(!!bootedStop && !bootedStop.hidden, 'the tab-stops card offers its Stop control on a restored recording');

		// A start over a restored recording would reset the recorder's stops:
		// the collected evidence must survive the press.
		sentMessages.length = 0;
		click(document.querySelector('#helper-tabStops button[data-helper-act="tab-start"]'));
		await tick(); await tick();
		check(!sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'an explicit start over a running recording never reaches the recorder');
		const guardedResults = document.querySelector('#helper-tabStops [data-role="helper-results"]');
		check(!!guardedResults && guardedResults.querySelectorAll('button[data-helper-act="stop-show"]').length === 2, 'the stops already collected survive a second press of Start');

		// The panel's own flag is never the authority: a recording the panel
		// never saw start (another surface, another tab) must survive Start
		// just as a restored one does.
		runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] }));
		await tick();
		sentMessages.length = 0;
		click(document.querySelector('#helper-tabStops button[data-helper-act="tab-start"]'));
		await tick(); await tick();
		check(!sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'a recording the panel never saw start is not wiped by Start either');
		check(document.querySelectorAll('#helper-tabStops button[data-helper-act="stop-show"]').length === 2, 'the unseen recording\'s stops are adopted rather than lost');

		// A panel flag left behind by a recording that has since ended must
		// not block a fresh start: the page is asked again before refusing.
		// A start that succeeds hands the page back by closing the panel, so
		// the close is caught here rather than reaching jsdom's own.
		let bootClosed = 0;
		try { Object.defineProperty(window, 'close', { value: () => { bootClosed += 1; }, configurable: true }); }
		catch (err) { window.close = () => { bootClosed += 1; }; }
		stubRecorderStatus = { ok: true, present: true, recording: false, explicit: false, stops: [], pageHasFocus: false };
		sentMessages.length = 0;
		click(document.querySelector('#helper-tabStops button[data-helper-act="tab-start"]'));
		await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'a stale recording flag does not block a start once the page reports it stopped');
		await new Promise(resolve => setTimeout(resolve, 700));
		check(bootClosed === 1, 'a start that reached the recorder still hands the page back');

		/* 0a. The tab recorder card's layout once a recording has stopped:
		   its controls, the stop list, then the one summary line that sums
		   the list up. The card carries no operating instructions – how to
		   record and revisit stops is the tutorial's – and the summary's
		   counts are coherent: flags by kind add up to the flag total, and
		   the flagged stops are counted separately. */
		{
			const LAYOUT_STOPS = [
				{ order: 1, selector: '#a', tag: 'a', name: 'Home', rect: { x: 0, y: 0, width: 40, height: 20 }, focusStyleChanged: true },
				{ order: 2, selector: '#b', tag: 'button', name: '', rect: { x: 0, y: 40, width: 40, height: 20 }, focusStyleChanged: true, domBackwards: true },
				{ order: 3, selector: '#c', tag: 'button', name: '', rect: { x: 0, y: 80, width: 40, height: 20 }, focusStyleChanged: true },
				{ order: 4, selector: '#d', tag: 'a', name: 'Contact', rect: { x: 0, y: 120, width: 40, height: 20 }, focusStyleChanged: true },
			];
			runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: false, explicit: false, stops: LAYOUT_STOPS }));
			await tick();
			const card = document.querySelector('#helper-tabStops');
			const results = card.querySelector('[data-role="helper-results"]');
			const list = results.querySelector('ol.tab-stop-list');
			const summary = results.querySelector('.tab-stop-summary');
			check(!!list && list.querySelectorAll('button[data-helper-act="stop-show"]').length === 4, 'the stopped recording lists every stop');
			check(!!summary && (summary.textContent.match(/\d+/g) || []).join(',') === '4,3,2,2,1',
				'the summary counts the flags by kind and the stops carrying them separately');
			const unnamedRow = list && list.querySelector('button[data-selector="#c"]');
			check(!!unnamedRow && Array.from(unnamedRow.querySelectorAll('.helper-flag')).some(chip => chip.textContent === 'unnamed')
				&& !/no accessible name/.test(unnamedRow.textContent),
				'an unnamed stop says so once, through its unnamed chip', unnamedRow && unnamedRow.textContent);
			const presetsText = (card.querySelector('#helper-presets-tabStops') || card).textContent;
			check(presetsText.includes(ScannerHelpersModule.presetFor('tabStops', 'control-no-name').label),
				'an unnamed stop recommends the accessible-name finding');
			check(!!list && !!summary && !!(list.compareDocumentPosition(summary) & 4) && results.lastElementChild === summary,
				'the summary comes after the stop list, as the last thing in the results');
			check(!card.querySelector('.section-hint') && !results.querySelector('.helper-note'),
				'the tab recorder card carries no instruction paragraphs');
			check(!/Records keyboard focus|Select a stop|re-enact/i.test(card.textContent),
				'none of the removed recorder instructions render anywhere on the card');
			// Operating the helpers is the tutorial's to teach: only the
			// helpers whose hint says what to look for or what their controls
			// do to the page keep one.
			const hinted = ['textSpacing', 'reflow320', 'media', 'contrastEyedropper'];
			const unhinted = ['tabStops', 'dialog', 'structure', 'targetSize', 'hoverContent', 'charKeys', 'tables', 'liveRegions', 'multipleWays'];
			check(unhinted.every(id => { const el = document.getElementById(`helper-${id}`); return !!el && !el.querySelector('.section-hint'); }),
				'the helper cards without a look-for or consequence line carry no hint');
			check(hinted.every(id => { const el = document.getElementById(`helper-${id}`); return !!el && !!el.querySelector('.section-hint'); }),
				'the helpers that state what to look for keep their one line');
		}

		// Back to a quiet page for the rest of the run.
		stubRecorderStatus = { ok: true, present: false };
		runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] }));
		await tick();
	}

	// 1. Two views, tabs wired. This session has a sample, so the panel
	// opens on the walkthrough, and the opening view is stored because the
	// worker's card gate reads the view on show while the panel is closed.
	const scanView = document.getElementById('view-scanning');
	const guidedView = document.getElementById('view-guided');
	const scanTab = document.getElementById('view-tab-scanning');
	const guidedTab = document.getElementById('view-tab-guided');
	check(scanView && guidedView && scanTab && guidedTab, 'both view containers and tabs exist');
	check(scanView.hidden && !guidedView.hidden, 'a session with a sample opens on the Guided view and the Scanning view is hidden');
	check(guidedTab.getAttribute('aria-selected') === 'true' && scanTab.getAttribute('aria-selected') === 'false', 'tab selection state matches the visible view');
	check(storageData.panelSettings && storageData.panelSettings.panelView === 'guided', 'the opening view is stored as the view on show');
	check(!document.getElementById('guided-audit-panel'), 'the old nested guided disclosure is gone');
	// The tablist keyboard model, on the real handler: one Tab stop on the
	// row (roving tabindex), arrows move and select, Home and End go to the
	// ends, and focus follows so the keyboard lands in the view it chose.
	check(document.querySelector('.view-switcher')?.getAttribute('role') === 'tablist', 'the view switcher is a tablist');
	check(guidedTab.getAttribute('tabindex') !== '-1' && scanTab.getAttribute('tabindex') === '-1', 'only the selected tab is in the Tab order');
	const tabKey = (target, keyName) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }));
	click(scanTab);
	await tick();
	check(scanTab.getAttribute('aria-selected') === 'true' && !scanView.hidden && guidedView.hidden,
		'clicking the Scanning tab selects it and shows its view');
	check(scanTab.getAttribute('tabindex') !== '-1' && guidedTab.getAttribute('tabindex') === '-1', 'the Tab stop moves to the clicked tab');
	scanTab.focus();
	tabKey(scanTab, 'ArrowRight');
	await tick();
	check(guidedTab.getAttribute('aria-selected') === 'true' && !guidedView.hidden, 'ArrowRight selects the next tab and shows its view');
	check(document.activeElement === guidedTab && guidedTab.getAttribute('tabindex') === '0' && scanTab.getAttribute('tabindex') === '-1', 'focus and the Tab stop move with the selection');
	tabKey(guidedTab, 'ArrowRight');
	await tick();
	check(scanTab.getAttribute('aria-selected') === 'true', 'ArrowRight wraps round to the first tab');
	tabKey(scanTab, 'ArrowLeft');
	await tick();
	check(guidedTab.getAttribute('aria-selected') === 'true', 'ArrowLeft wraps back to the last tab');
	tabKey(guidedTab, 'Home');
	await tick();
	check(scanTab.getAttribute('aria-selected') === 'true', 'Home selects the first tab');
	tabKey(scanTab, 'End');
	await tick();
	check(guidedTab.getAttribute('aria-selected') === 'true', 'End selects the last tab');
	const untouched = new window.KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
	guidedTab.dispatchEvent(untouched);
	check(!untouched.defaultPrevented, 'the tablist leaves keys that are not part of its model alone');
	document.getElementById('view-tab-scanning').dispatchEvent(new window.Event('click', { bubbles: true }));
	await tick();
	check(scanTab.getAttribute('aria-selected') === 'true' && !scanView.hidden, 'clicking a tab selects it');
	check(!!guidedView.querySelector('#guided-stage-card'), 'the guided stage card lives inside the Guided view');
	// No "You were on step N…" resume banner is drawn – the toolbar badge
	// and the guided view are the ways back in.
	check(!document.getElementById('guided-resume'), 'the resume banner is gone from the panel');

	// An accessibility tool must not set
	// continuous capitals, so .guided-cluster-tag drops text-transform:
	// uppercase (jsdom does not load the linked stylesheet, so read it as text).
	const cssText = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.css'), 'utf8');
	const clusterTagRule = (cssText.match(/\.guided-cluster-tag\s*\{[^}]*\}/) || [''])[0];
	check(clusterTagRule && !/text-transform\s*:\s*uppercase/.test(clusterTagRule), 'the cluster tag no longer forces uppercase');
	const settingsHeadingRule = (cssText.match(/\.settings-group-heading\s*\{[^}]*\}/) || [''])[0];
	check(settingsHeadingRule && !/text-transform\s*:\s*uppercase/.test(settingsHeadingRule), 'the settings group heading no longer forces uppercase');
	// The tonal button carries a visible rest-state border rather
	// than a border the colour of its own fill.
	const tonalRule = (cssText.match(/\.btn-tonal\s*\{[^}]*\}/) || [''])[0];
	check(/border-color\s*:\s*var\(--advisory-text\)/.test(tonalRule), 'the tonal button uses the advisory-text token for a visible rest-state border');
	// The suite's one secondary: the card ground behind --border-control, the
	// boundary held to 3:1 by the colour smoke in both themes. The accent
	// outline it replaced was the panel's own dialect of "secondary".
	const secondaryRule = (cssText.match(/\.btn-secondary\s*\{[^}]*\}/) || [''])[0];
	check(/border-color\s*:\s*var\(--border-control\)/.test(secondaryRule) && /background\s*:\s*var\(--bg-card\)/.test(secondaryRule),
		'the secondary button is the card ground behind the shared 3:1 control boundary');
	// One anatomy across the suite: the same padding, weight, radius and the
	// one 120ms background transition, in both products.
	const baseButtonRule = (cssText.match(/\n\.btn\s*\{[^}]*\}/) || [''])[0];
	check(/padding\s*:\s*var\(--space-2\)\s*var\(--space-4\)/.test(baseButtonRule)
		&& /font-weight\s*:\s*600/.test(baseButtonRule)
		&& /border-radius\s*:\s*var\(--radius-sm\)/.test(baseButtonRule)
		&& /transition\s*:\s*background 120ms/.test(baseButtonRule)
		&& (baseButtonRule.match(/transition\s*:/g) || []).length === 1,
		'the panel button anatomy matches the shared one, with a single background transition');
	// Disabled is a real state with its own tokens rather than an opacity
	// that dimmed whatever happened to sit behind the button.
	const disabledRule = (cssText.match(/\.btn:disabled,\s*\n\.btn\[disabled\]\s*\{[^}]*\}/) || [''])[0];
	check(/background\s*:\s*var\(--disabled-bg\)/.test(disabledRule)
		&& /color\s*:\s*var\(--disabled-text\)/.test(disabledRule)
		&& /border-color\s*:\s*var\(--disabled-border\)/.test(disabledRule)
		&& /pointer-events\s*:\s*none/.test(disabledRule),
		'a disabled button takes the disabled tokens and stops responding to the pointer');
	check(!/opacity\s*:\s*0\.55/.test(cssText), 'no control is dimmed with an opacity in place of a disabled state');
	// aria-disabled is the other half of the pair: same appearance, but the
	// control keeps its Tab stop and its handler, so it can still explain
	// itself when someone reaches it.
	const ariaDisabledRule = (cssText.match(/\.btn\[aria-disabled="true"\]\s*\{[^}]*\}/) || [''])[0];
	check(/color\s*:\s*var\(--disabled-text\)/.test(ariaDisabledRule) && !/pointer-events/.test(ariaDisabledRule),
		'an aria-disabled button looks disabled but stays operable');
	// jsdom cannot draw the selected underline or compare the two tab weights.
	const selectedTab = '.view-tab[aria-selected="true"]';
	check(cssDeclaration(cssText, '.view-tab', 'background') === 'transparent'
		&& !cssDeclaration(cssText, selectedTab, 'background')
		&& cssDeclaration(cssText, selectedTab, 'font-weight') === '700'
		&& cssDeclaration(cssText, selectedTab, 'border-bottom-color') === 'var(--signature)',
		'the selected view tab has a bold label and signature underline on the shared background');
	check(!/\.view-tab[^{]*:focus-visible/.test(cssText), 'the view tabs take the surface\'s one focus rule rather than restating it');
	const panelRingRules = Array.from(stripCssComments(cssText).matchAll(/([^{}]*:focus-visible[^{}]*)\{([^{}]*)\}/g))
		.filter(match => /var\(--ring/.test(match[2]))
		.map(match => match[1].replace(/\s+/g, ' ').trim());
	check(panelRingRules.length === 1 && panelRingRules[0] === ':focus-visible',
		`the panel draws the ring from exactly one rule (${panelRingRules.join(' / ')})`);
	// Every text control takes the one shared rule rather than being styled
	// where it happened to be written.
	const controlRule = (cssText.match(/\ninput,\s*\nselect,\s*\ntextarea\s*\{[^}]*\}/) || [''])[0];
	check(/border:\s*1px solid var\(--border-control\)/.test(controlRule) && /border-radius:\s*var\(--radius-sm\)/.test(controlRule) && /background:\s*var\(--bg-input\)/.test(controlRule),
		'one rule gives every panel text control the shared boundary, ground and radius');
	check(/input\[type="checkbox"\],\s*\ninput\[type="radio"\]\s*\{[^}]*width:\s*1\.25rem/.test(cssText),
		'checkboxes and radios are an explicit 20px that grows with the text in the panel too');
	const componentSizedControls = (cssText.match(/[^{}]*input(?!\[type="(?:checkbox|radio)"\]::before)[^{}]*\{[^}]*width:\s*1[0-9]px[^}]*\}/g) || [])
		.filter(rule => !/::before/.test(rule.split('{')[0]));
	check(componentSizedControls.length === 0, `no component sets its own checkbox or radio size (${componentSizedControls.slice(0, 2).join(' ')})`);
	// Every rendered control names itself, and none of them lean on a
	// placeholder to do it.
	const panelControls = Array.from(document.querySelectorAll('input, select, textarea'))
		.filter(control => control.type !== 'hidden' && !control.closest('[aria-hidden="true"]'));
	const panelNamedBy = control => {
		if ((control.getAttribute('aria-label') || '').trim()) return true;
		const labelledBy = (control.getAttribute('aria-labelledby') || '').trim();
		if (labelledBy && labelledBy.split(/\s+/).some(id => (document.getElementById(id)?.textContent || '').trim())) return true;
		if (control.id && Array.from(document.querySelectorAll('label[for]')).some(label => label.getAttribute('for') === control.id && (label.textContent || '').trim())) return true;
		const wrapping = control.closest('label');
		return !!(wrapping && (wrapping.textContent || '').trim());
	};
	const panelUnlabelled = panelControls.filter(control => !panelNamedBy(control))
		.map(control => `${control.tagName.toLowerCase()}#${control.id || control.className || '?'}`);
	check(panelControls.length > 10 && panelUnlabelled.length === 0, `every rendered panel control has a real label (${panelUnlabelled.slice(0, 8).join(', ')})`);
	const primaryRule = (cssText.match(/\.btn-primary\s*\{[^}]*\}/) || [''])[0];
	check(/background\s*:\s*var\(--signature\)/.test(primaryRule) && /color\s*:\s*var\(--on-signature\)/.test(primaryRule),
		'the primary button fills with the signature under --on-signature, the pair measured in both themes');
	const dangerRule = (cssText.match(/\.btn-danger\s*\{[^}]*\}/) || [''])[0];
	check(/background\s*:\s*var\(--fail-fill\)/.test(dangerRule) && /border-color\s*:\s*var\(--fail\)/.test(dangerRule), 'the filled danger button keeps a 3:1 boundary in dark through the --fail border');

	// 1b. The Sample pages section keeps the
	// everyday actions visible, folds the occasional routes behind one
	// closed disclosure, and lets a scanned-outside-plan page join the
	// sample from its own row.
	const sampleMore = document.getElementById('sample-more-details');
	check(!!sampleMore && !sampleMore.open, 'the occasional sample routes sit behind a closed disclosure');
	['adopt-pages-btn', 'import-plan-btn', 'sitemap-suggest-btn'].forEach(id => {
		const btn = document.getElementById(id);
		check(!!btn && !!sampleMore && sampleMore.contains(btn), `${id} lives inside the More-ways disclosure`);
	});
	{
		const sitemapBtn = document.getElementById('sitemap-suggest-btn');
		const sentBefore = sentMessages.length;
		if (sitemapBtn) {
			click(sitemapBtn);
			await tick(); await tick();
		}
		check(!!sitemapBtn && sentMessages.slice(sentBefore).some(m => m && m.type === 'scanner:sitemap-discover'),
			'the sitemap suggestion control asks the worker to look for a sitemap');
	}
	['add-page-btn', 'record-toggle-btn', 'auto-drive-btn'].forEach(id => {
		const btn = document.getElementById(id);
		check(!!btn && (!sampleMore || !sampleMore.contains(btn)), `${id} stays directly visible`);
	});
	// A page scanned outside the plan puts sample membership below its name and address.
	{
		const extraRow = document.querySelector('#coverage-list .status-row-item.is-extra');
		const scannedPlanRow = Array.from(document.querySelectorAll('#coverage-list .status-row-item:not(.is-extra)'))
			.find(row => (row.querySelector('.coverage-url') || {}).textContent === 'https://example.test/');
		const membership = extraRow?.querySelector('.status-row-status');
		const address = extraRow?.querySelector('.coverage-url');
		check(!!membership && membership.textContent.trim() === copyText('sample.outsidePlan'),
			'a page scanned outside the plan states its sample membership');
		check(!!address && !!(address.compareDocumentPosition(membership) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the sample membership follows the page address');
		const scanTime = scannedPlanRow?.querySelector('.coverage-count time');
		check(scanTime?.dateTime === new Date(storageData.session.pages['https://example.test/'].scannedAt).toISOString()
			&& scanTime.textContent.trim().length > 0, 'sample coverage presents the stored date and time on the row');
		check(!extraRow?.querySelector('time'), 'coverage omits the date and time when the page has no scan timestamp');
		for (const row of [extraRow, scannedPlanRow].filter(Boolean)) {
			const title = row.querySelector('.status-row-title').firstChild.textContent.trim();
			check(Array.from(row.querySelectorAll('.status-row-action button')).every(button =>
				button.getAttribute('aria-label') === copyText('sample.rowAction', { action: button.textContent.trim(), name: title })),
			'each coverage action includes its own visible label and the page name');
		}
	}
	const addToPlanBtn = document.querySelector('#coverage-list button[data-act="add-to-plan"][data-url="https://example.test/extra"]');
	check(!!addToPlanBtn, 'a page scanned outside the plan offers Add to the sample');
	if (addToPlanBtn) {
		click(addToPlanBtn);
		await tick(); await tick();
		const planNowHas = (storageData.session.samplePlan || []).some(p => p.url === 'https://example.test/extra');
		check(planNowHas, 'Add to the sample adds the scanned page to the plan');
		check(!!document.querySelector('#coverage-list input[data-rename-input="https://example.test/extra"]'), 'the new plan entry opens its inline rename editor immediately');

		/* One rename editor at a time. Opening another row's editor — and
		   adding a page, which opens one — closes whatever was open, so
		   editors never stack down the list; a name typed into the row being
		   closed is kept rather than thrown away. */
		const openEditors = () => Array.from(document.querySelectorAll('#coverage-list input[data-rename-input]'));
		const planNameFor = url => ((storageData.session.samplePlan || []).find(p => p.url === url) || {}).name;
		const typed = openEditors()[0];
		typed.value = 'Ticket search results';
		const otherRenameBtn = Array.from(document.querySelectorAll('#coverage-list button[data-act="rename-page"]'))[0];
		check(!!otherRenameBtn, 'another plan row offers its own Rename page action');
		if (otherRenameBtn) {
			const otherUrl = otherRenameBtn.dataset.url;
			click(otherRenameBtn);
			await tick(); await tick();
			const nowOpen = openEditors();
			check(nowOpen.length === 1 && nowOpen[0].dataset.renameInput === otherUrl,
				`opening a rename closes any other open editor (${nowOpen.length} open)`);
			check(planNameFor('https://example.test/extra') === 'Ticket search results',
				'the name typed into the editor that closed is saved, not discarded');

			// An emptied field is not a rename: a plan entry with no name
			// falls back to its address, which is not what clearing it asks
			// for, so the stored name stands.
			const otherName = planNameFor(otherUrl);
			nowOpen[0].value = '   ';
			click(document.querySelector('#coverage-list button[data-act="rename-page"]'));
			await tick(); await tick();
			check(planNameFor(otherUrl) === otherName,
				'an editor left empty keeps the name the entry had');
			check(openEditors().length === 1, 'still exactly one editor is open');
		}
		openEditors().forEach(input => {
			const cancel = document.querySelector(`#coverage-list button[data-act="cancel-rename"][data-url="${input.dataset.renameInput}"]`);
			if (cancel) click(cancel);
		});
		await tick(); await tick();
		check(openEditors().length === 0, 'cancelling closes the last open editor');
	}

	// One finding, one card: a finding mapped to more than one criterion has one card,
	// lists every applicable criterion there, and each element action carries
	// the immutable occurrence id plus the worker's supported element index.
	const multiCriterionCards = document.querySelectorAll('#results-list [data-finding-id="v-multi-criteria"]');
	check(multiCriterionCards.length === 1, 'a multi-criterion finding renders exactly one result card');
	const multiCriterionCard = multiCriterionCards[0];
	if (multiCriterionCard) {
		const criteriaLine = multiCriterionCard.querySelector('.finding-criteria');
		check(!!criteriaLine && ['1.3.1', 'Info and Relationships', '4.1.2', 'Name, Role, Value'].every(part => criteriaLine.textContent.includes(part)), 'the card shows every applicable criterion in code – name form');
		const cardDesc = multiCriterionCard.querySelector('.finding-desc');
		const cardMeta = multiCriterionCard.querySelector('.finding-meta');
		// Descriptions render compact by default —
		// the problem clause only — while the stored finding keeps the full
		// sentence; the Settings choice brings the consequence back.
		check(cardDesc.textContent === 'The control has incomplete programmatic information.', 'finding descriptions render without their consequence clause by default');
		check(/so screen reader users are not told what it does/.test((storageData.session.findings.find(f => f.id === 'v-multi-criteria') || {}).description || ''), 'the stored finding keeps its full description');
		// A finding with no screenshot payload and no capture error stores
		// 'lost': no capture was attempted, so the card states the calm
		// not-yet state once, with its capture control on the card itself
		// rather than only inside the folded element list.
		const missingShot = multiCriterionCard.querySelector('.finding-shot-missing');
		check(!!missingShot && missingShot.textContent.trim() === copyText('screenshot.notYet'),
			'a finding whose screenshot was never attempted says no screenshot yet, once, with no repeated remedy sentence');
		check(!!missingShot && !/fail/i.test(missingShot.textContent),
			'a finding whose screenshot was never attempted never reads as a failed capture');
		const cardCapture = multiCriterionCard.querySelector('.finding-shot-gap button[data-role="card-capture"][data-act="recapture"]');
		check(!!cardCapture && !cardCapture.closest('details.element-list'),
			'the capture control for a missing screenshot sits on the card, outside the folded element list');
		check(!!cardCapture && cardCapture.hasAttribute('aria-describedby') === (cardCapture.textContent.trim() === copyText('screenshot.openAndCaptureAction')),
			'the card capture control says whether it opens the page first');
		check(!!missingShot && missingShot.dataset.screenshotState === 'not-yet',
			'the missing-screenshot line carries the presented state, not the stored one');
		check(!!cardDesc && !!criteriaLine && !!cardMeta
			&& !!(cardDesc.compareDocumentPosition(criteriaLine) & 4)
			&& !!(criteriaLine.compareDocumentPosition(cardMeta) & 4),
			'criteria and severity sit at the bottom of the card, below the evidence');
		const occurrenceButtons = multiCriterionCard.querySelectorAll('button[data-act="highlight-occurrence"]');
		check(occurrenceButtons.length === 2, 'each affected occurrence has its own highlight action');
		const occurrenceRows = multiCriterionCard.querySelectorAll('details.element-list li[data-occurrence-id]');
		check(occurrenceRows.length === 2, 'the affected-elements disclosure renders one row per occurrence');
		const selectorButtons = Array.from(occurrenceRows, row => row.querySelector('button[data-act="copy-selector"]'));
		check(selectorButtons.every((button, index) => button?.getAttribute('aria-label') === copyText('occurrence.copySelectorFor', {
			action: button.textContent.trim(), element: occurrenceRows[index].querySelector('.announce-row').textContent, number: index + 1,
		})), 'each selector copy button identifies its own occurrence');
		if (selectorButtons[1]) {
			const copied = [];
			window.navigator.clipboard = { writeText: async text => { copied.push(text); } };
			multiCriterionCard.querySelector('details.element-list').open = true;
			selectorButtons[1].focus();
			click(selectorButtons[1]);
			await tick();
			check(copied.length === 1 && copied[0] === occurrenceRows[1].querySelector('.element-selector').textContent,
				'copy writes only the selector from the chosen occurrence');
			const status = occurrenceRows[1].querySelector('[role="status"][data-highlight-status]');
			check(status.textContent === copyText('occurrence.selectorCopied') && document.activeElement === selectorButtons[1],
				'copy announces success and leaves focus on the same button');
			window.navigator.clipboard = { writeText: async () => { throw new Error('denied'); } };
			click(selectorButtons[1]);
			await tick();
			check(status.textContent === copyText('occurrence.selectorCopyFailed'), 'a denied copy announces the manual alternative');
			delete window.navigator.clipboard;
		}
		check(/Check the primary action/.test(occurrenceRows[0].textContent)
			&& !/Check the secondary action/.test(occurrenceRows[0].textContent),
			'the first occurrence shows only its own detector guidance');
		check(/Check the secondary action/.test(occurrenceRows[1].textContent)
			&& !/Check the primary action/.test(occurrenceRows[1].textContent),
			'the second occurrence shows only its own detector guidance');
		check(occurrenceRows[0].querySelector('[data-guidance-kind="detector-guidance"]')
			&& occurrenceRows[0].textContent.includes(copyText('occurrence.detectorGuidanceLabel')),
			'axe remediation is explicitly labelled as detector guidance');
		check(/button class="primary" aria-label="Describe the action"/.test(occurrenceRows[0].textContent),
			'the first occurrence code example is derived from its own markup');
		check(/button class="secondary" aria-label="Describe the action"/.test(occurrenceRows[1].textContent),
			'the second occurrence code example is derived from its own markup');
		check(!!occurrenceRows[0].querySelector('[data-guidance-kind="element-example"]')
			&& occurrenceRows[0].textContent.includes(copyText('occurrence.elementExampleLabel'))
			&& occurrenceRows[0].textContent.includes(copyText('occurrence.elementExampleHint')),
			'element-derived placeholder markup is labelled as an example with its next action');
		const ruleHelp = multiCriterionCard.querySelector('details.fix-details');
		check(!!ruleHelp && ruleHelp.textContent.includes(copyText('occurrence.ruleHelpSummary'))
			&& ruleHelp.textContent.includes(copyText('occurrence.recommendationLabel'))
			&& ruleHelp.textContent.includes(copyText('occurrence.ruleExampleLabel'))
			&& ruleHelp.textContent.includes(copyText('occurrence.ruleExampleHint'))
			&& !/Check the primary action|Check the secondary action/.test(ruleHelp.textContent),
			'curated recommendation and general example stay distinct from detector guidance');
		check(!/Suggested fix|General example fix|verified correction|corrected/i.test(multiCriterionCard.textContent),
			'unverified guidance is never presented as a fix or correction');
		const captureButtons = multiCriterionCard.querySelectorAll('details.element-list button[data-act="recapture"]');
		check(captureButtons.length === 2, 'each occurrence has its own screenshot capture action');
		if (cardCapture) {
			sentMessages.length = 0;
			click(cardCapture);
			await tick();
			const cardMessage = sentMessages.find(message => message && message.type === 'scanner:recapture');
			check(!!cardMessage && cardMessage.findingId === 'v-multi-criteria' && cardMessage.occurrenceId === 'occ-control-1' && cardMessage.elementIndex === 0,
				'the card capture control captures the representative occurrence');
		}
		sentMessages.length = 0;
		click(occurrenceButtons[1]);
		await tick();
		const occurrenceMessage = sentMessages.find(message => message && message.type === 'scanner:highlight-finding');
		check(!!occurrenceMessage && occurrenceMessage.findingId === 'v-multi-criteria'
			&& occurrenceMessage.occurrenceId === 'occ-control-2' && occurrenceMessage.elementIndex === 1,
			'element highlighting sends the selected occurrence id and supported element index');
		if (captureButtons[1]) {
			sentMessages.length = 0;
			click(captureButtons[1]);
			await tick();
			const captureMessage = sentMessages.find(message => message && message.type === 'scanner:recapture');
			check(!!captureMessage && captureMessage.findingId === 'v-multi-criteria'
				&& captureMessage.occurrenceId === 'occ-control-2' && captureMessage.elementIndex === 1,
				'screenshot capture sends the selected occurrence identity');
		}
	}

	// The full-descriptions setting restores the consequence clause (and
	// re-renders, so it runs after the stale-node-sensitive checks above).
	{
		const fullDescToggle = document.getElementById('set-full-descriptions');
		check(!!fullDescToggle && !fullDescToggle.checked, 'the full-descriptions setting is off by default');
		fullDescToggle.checked = true;
		fullDescToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick(); await tick();
		check(/so screen reader users are not told what it does/.test(document.querySelector('#results-list [data-finding-id="v-multi-criteria"] .finding-desc')?.textContent || ''), 'the full-descriptions setting shows the consequence clause');
		fullDescToggle.checked = false;
		fullDescToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick(); await tick();
		check(document.querySelector('#results-list [data-finding-id="v-multi-criteria"] .finding-desc')?.textContent === 'The control has incomplete programmatic information.', 'turning the setting back off returns to the compact clause');
	}

	// Advisory results are not WCAG violations,
	// so they render in their own Best-practice suggestions section, and the
	// Settings display choice hides that whole section.
	{
		check(!!document.querySelector('#advisory-list [data-finding-id="v-advisory-region"]'), 'an advisory violation renders in the Best-practice suggestions section');
		check(!document.querySelector('#results-list [data-finding-id="v-advisory-region"]'), 'an advisory violation does not render under the WCAG results heading');
		check(!document.querySelector('#results-list .is-advisory') && !/Best practice/.test(document.getElementById('results-list').textContent), 'the WCAG results list carries no best-practice group any more');
		check((document.getElementById('advisory-note').textContent.match(/\d+/g) || []).join(',') === '1', 'the section toggle counts the suggestions');
		const bpStat = document.querySelector('#summary-bar a[href="#advisory-region"]');
		check(!!bpStat && bpStat.getAttribute('href') === '#advisory-region', 'the overview best-practice stat links to the new section');
		const statLinks = Array.from(document.querySelectorAll('#summary-bar .summary-stat'));
		check(statLinks.length === 4 && statLinks.every(link => /^\d+\s+\S/.test(link.textContent.trim()) && !!document.querySelector(link.hash)),
			'every count names its quantity and links to a section');
		const advisoryToggle = document.getElementById('set-advisory');
		advisoryToggle.checked = false;
		advisoryToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick(); await tick();
		check(document.getElementById('advisory-region').hidden, 'turning advisory results off hides the whole section');
		advisoryToggle.checked = true;
		advisoryToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick(); await tick();
		check(!document.getElementById('advisory-region').hidden, 'turning advisory results back on restores the section');
	}

	// The three findings lists share one presentation: criterion-group
	// boxes in the results, best-practice and manual-checks sections alike;
	// and a page-level card carries no problem-code block (the captured
	// annotation card is the code evidence). The best-practice section is
	// itself the fold, so its groups are headed boxes rather than
	// disclosures, and a card's own disclosures sit second.
	{
		check(!!document.querySelector('#results-list > details.criterion-group'), 'the WCAG results render inside criterion-group boxes');
		check(!!document.querySelector('#advisory-list > .criterion-group'), 'best-practice suggestions render inside the same criterion-group boxes');
		check(!document.querySelector('#advisory-list details.criterion-group'), 'a best-practice group is a headed box, not a disclosure inside the folded section');
		check(!!document.querySelector('#review-list > details.criterion-group'), 'the standalone manual-checks queue renders inside the same criterion-group boxes');
		const advisoryGroupRow = document.querySelector('#advisory-list > .criterion-group > .criterion-group-heading');
		const advisoryGroupHeading = advisoryGroupRow && advisoryGroupRow.querySelector(':scope > h3');
		check(!!advisoryGroupHeading && !!advisoryGroupHeading.textContent.trim(), 'the advisory group is labelled by its shared group heading');
		check(!!advisoryGroupRow && advisoryGroupRow.lastElementChild?.classList.contains('count-chip') && !advisoryGroupHeading.querySelector('.count-chip'),
			'the advisory group count sits beside its heading at the trailing edge, as a folding group\'s does');
		const pageLevelCard = document.querySelector('#results-list [data-finding-id="v-page-level"]');
		check(!!pageLevelCard, 'the page-level violation renders in the results');
		check(!!pageLevelCard && !pageLevelCard.querySelector('.code-preview') && !/Problem code/.test(pageLevelCard ? pageLevelCard.textContent : ''), 'a page-level card carries no problem-code block');
		check(!!pageLevelCard && !pageLevelCard.querySelector('.page-level-note'), 'a page-level card carries no page-as-a-whole note');
	}

	const genericAriaCard = document.querySelector('#results-list [data-finding-id="v-generic-aria"]');
	check(!!genericAriaCard, 'the generic ARIA finding renders');
	if (genericAriaCard) {
		check(genericAriaCard.textContent.includes(copyText('occurrence.detectorGuidanceLabel'))
			&& /Check any of the following/.test(genericAriaCard.textContent),
			'generic ARIA remediation is labelled as detector guidance rather than a correction');
		check(genericAriaCard.textContent.includes(copyText('occurrence.recommendationLabel')),
			'the generic ARIA rule keeps its curated recommendation');
		check(!genericAriaCard.querySelector('[data-guidance-kind="element-example"]')
			&& !/General code example/.test(genericAriaCard.textContent),
			'a generic ARIA relationship rule offers no context-free replacement markup');
	}

	// 1c. Canvas contrast sampler (assisted evidence): a color-contrast review
	// card with a stored measure renders the assisted-evidence line and a
	// Measure-contrast action; a non-contrast review card renders neither. The
	// standalone review queue shows full cards here (no guided answers yet).
	const contrastCard = document.querySelector('#review-list [data-finding-id="nr-contrast"]');
	check(!!contrastCard, 'the color-contrast review card renders in the review queue');
	if (contrastCard) {
		const measureLine = contrastCard.querySelector('[data-role="contrast-measure"]');
		check(!!measureLine && measureLine.textContent.includes('2.9:1') && measureLine.textContent.includes('4.5:1'), 'the review card renders the measured worst-case contrast line');
		const measureBtn = contrastCard.querySelector('button[data-act="measure-contrast"]');
		check(!!measureBtn, 'the card offers a Measure-contrast action');
		const elementList = contrastCard.querySelector('details.element-list');
		check(!!elementList && elementList.textContent.includes('2.9:1') && elementList.textContent.includes('4.5:1'), 'the affected-elements disclosure carries the per-element measured line');
	}
	const plainReviewCard = document.querySelector('#review-list [data-finding-id="nr-1"]');
	check(!!plainReviewCard && !plainReviewCard.querySelector('[data-role="contrast-measure"]') && !plainReviewCard.querySelector('button[data-act="measure-contrast"]'), 'a non-contrast review card renders no measured line and no Measure button');

	// 1c(i). The text-mask measurement (version 2): the bracket, the tier
	// sentence, the coverage disclosure and the one action the tier offers.
	// The legacy record beside it stays a worst-only advisory line with no
	// tier and no offered action.
	if (contrastCard) {
		const legacyLine = contrastCard.querySelector('[data-role="contrast-measure"]');
		check(!!legacyLine && legacyLine.dataset.contrastTier === '', 'an unversioned measure carries no evidence tier');
		check(!contrastCard.querySelector('button[data-act="contrast-resolve"]')
			&& !contrastCard.querySelector('button[data-act="contrast-log"]'),
			'an unversioned measure offers no one-click action');
	}
	const failCard = document.querySelector('#review-list [data-finding-id="nr-contrast-fail"]');
	check(!!failCard, 'the measured-fail review card renders in the review queue');
	if (failCard) {
		const line = failCard.querySelector('[data-role="contrast-measure"]');
		const text = line ? line.textContent : '';
		const failMeasure = storageData.session.findings.find(f => f.id === 'nr-contrast-fail').contrastMeasure;
		check(['1.6:1', '1.7:1', '4.5:1'].every(ratio => text.includes(ratio)), 'the card renders the measured bracket against the requirement');
		check(text.includes(window.ScannerContrast.measureLines(failMeasure).coverage), 'the card discloses how many occurrences were measured');
		const suggestion = failCard.querySelector('details.element-list [data-role="contrast-suggestion"]');
		check(!!suggestion && /#[0-9a-f]{6}/.test(suggestion.textContent.replace(/#ffffff|#cccccc/g, '')) && /\d\.\d:1/.test(suggestion.textContent)
			&& suggestion.textContent.includes('#ffffff') && suggestion.textContent.includes('#cccccc'),
			'a failing element carries one advisory passing-colour suggestion in its own entry');
		check(!document.querySelector('#review-list [data-finding-id="nr-contrast-pass"] [data-role="contrast-suggestion"]'),
			'a passing element carries no suggestion');
		check(!!line && line.dataset.contrastTier === 'fail', 'the measured line carries its tier');
		check(!failCard.querySelector('button[data-act="contrast-resolve"]'), 'a measured fail offers no resolve action');
		const logBtn = failCard.querySelector('button[data-act="contrast-log"]');
		check(!!logBtn, 'a measured fail offers the one-click log');
		click(logBtn);
		await tick(); await tick();
		const logged = (storageData.session.findings || []).find(f => f.id === 'nr-contrast-fail');
		check(!!logged && logged.resolution && logged.resolution.outcome === 'finding', 'the offered log runs the ordinary resolution route');
		check(!!logged && logged.screenshotState === 'present' && !!logged.screenshot,
			'the capture taken at measure time stays the finding’s evidence');
	}
	const passCard = document.querySelector('#review-list [data-finding-id="nr-contrast-pass"]');
	check(!!passCard, 'the measured-pass review card renders in the review queue');
	if (passCard) {
		const text = passCard.querySelector('[data-role="contrast-measure"]').textContent;
		const passMeasure = storageData.session.findings.find(f => f.id === 'nr-contrast-pass').contrastMeasure;
		check(['6.1:1', '12.4:1', '4.5:1'].every(ratio => text.includes(ratio)), 'the pass card renders its bracket');
		check(passCard.querySelector('[data-role="contrast-measure"]').dataset.contrastTier === 'pass', 'the pass card states the pass tier');
		check(text.includes(window.ScannerContrast.measureLines(passMeasure).coverage), 'the pass card discloses full coverage');
		check(!passCard.querySelector('button[data-act="contrast-log"]'), 'a measured pass offers no log action');
		const resolveBtn = passCard.querySelector('button[data-act="contrast-resolve"]');
		check(!!resolveBtn, 'a measured pass offers the one-click resolve');
		click(resolveBtn);
		await tick(); await tick();
		const resolved = (storageData.session.findings || []).find(f => f.id === 'nr-contrast-pass');
		check(!!resolved && resolved.resolution && resolved.resolution.outcome === 'no-issue', 'the offered resolve runs the ordinary resolution route');
	}

	// 1c(ii). The auditor's own two colours: the same colour-contrast review
	// card offers the Contrast eyedropper helper beside Measure contrast, and
	// activating it opens the helper card in the tool view.
	if (contrastCard) {
		const eyedropBtn = contrastCard.querySelector('button[data-act="open-eyedropper"]');
		check(!!eyedropBtn,
			'the colour-contrast review card offers the contrast eyedropper route');
		check(!!plainReviewCard && !plainReviewCard.querySelector('button[data-act="open-eyedropper"]'),
			'a non-contrast review card offers no eyedropper route');
		const eyedropperHelperCard = document.getElementById('helper-contrastEyedropper');
		check(!!eyedropperHelperCard && !eyedropperHelperCard.open, 'the eyedropper helper card starts closed');
		click(eyedropBtn);
		await tick(); await tick();
		check(!!eyedropperHelperCard && eyedropperHelperCard.open
			&& !document.getElementById('tool-view').hidden
			&& document.getElementById('tool-view-host').contains(eyedropperHelperCard),
			'the eyedropper route opens the helper card in the tool view');
		check(document.getElementById('view-scanning').hidden,
			'the tool view shows on its own, in place of the Scanning view');
		check(!!eyedropperHelperCard && eyedropperHelperCard.contains(document.activeElement),
			'the eyedropper route moves focus into the helper card');
		check(!!eyedropperHelperCard && !!eyedropperHelperCard.querySelector('input[data-eyedrop-field="fg"]'),
			'the opened helper card is ready to take a colour');
		click(document.getElementById('tool-view-back'));
		await tick(); await tick();
		check(!document.getElementById('view-scanning').hidden
			&& document.getElementById('view-tab-scanning').getAttribute('aria-selected') === 'true'
			&& !eyedropperHelperCard.open && document.getElementById('helpers-list').contains(eyedropperHelperCard),
			'Back from the tool view returns to the Scanning view and folds the card back home');
	}

	/* 1c(iii). WCAG 1.4.6 Contrast (Enhanced), level AAA: the same stored
	   bracket read against a second minimum, off until the auditor asks for it.
	   It adds one line to a measured card and nothing else — no action, no
	   tier, no criterion, and nothing at all on a pre-mask record. */
	{
		const enhancedOf = id => document.querySelector(`#review-list [data-finding-id="${id}"] [data-role="contrast-enhanced"]`);
		const measureOf = id => document.querySelector(`#review-list [data-finding-id="${id}"] [data-role="contrast-measure"]`);
		const actionsOf = id => Array.from(document.querySelectorAll(`#review-list [data-finding-id="${id}"] > .finding-actions button[data-act]`)).map(button => button.dataset.act);
		const enhancedToggle = document.getElementById('set-enhanced-contrast');
		check(!!enhancedToggle && !enhancedToggle.checked, 'the enhanced-contrast setting is off by default');
		check(!!measureOf('nr-contrast-large') && !enhancedOf('nr-contrast-large') && !enhancedOf('nr-contrast-pass'),
			'a measured card carries no enhanced line while the setting is off');
		const largeActionsBefore = actionsOf('nr-contrast-large');
		check(largeActionsBefore.join(' ') === 'measure-contrast open-eyedropper contrast-resolve remove',
			'a measured large-text pass offers Measure, the eyedropper and the one-click resolve');
		if (enhancedToggle) {
			enhancedToggle.checked = true;
			change(enhancedToggle);
			await tick(); await tick();
			check(storageData.panelSettings.showEnhancedContrast === true, 'the enhanced-contrast setting persists to panelSettings');
			const largeLine = enhancedOf('nr-contrast-large');
			check(!!largeLine && largeLine.textContent.includes('4.5:1') && largeLine.textContent.includes('1.4.6'),
				'large text is compared against the 4.5:1 enhanced minimum');
			check(/(^|[^\d.])3:1/.test(measureOf('nr-contrast-large').textContent),
				'the same card still names 3:1 as the requirement it was measured against');
			const passLine = enhancedOf('nr-contrast-pass');
			check(!!passLine && passLine.textContent.includes('7:1') && passLine.textContent.includes('1.4.6'),
				'normal text is compared against the 7:1 enhanced minimum');
			check(!!enhancedOf('nr-contrast-fail'), 'a measured fail carries the enhanced line too');
			check(!enhancedOf('nr-contrast'), 'a pre-mask record carries no enhanced line');
			const measureBlock = measureOf('nr-contrast-large');
			const measureSpans = Array.from(measureBlock.querySelectorAll('.contrast-measure-line'));
			check(measureSpans.length > 1 && measureSpans[measureSpans.length - 1] === largeLine,
				'the enhanced line reads last, after the tier and coverage lines');
			check(measureBlock.dataset.contrastTier === 'pass', 'the setting leaves the evidence tier alone');
			check(actionsOf('nr-contrast-large').join(' ') === largeActionsBefore.join(' '),
				'the enhanced line offers no action of its own');
			check(!/1\.4\.6/.test(document.querySelector('#review-list [data-finding-id="nr-contrast-large"] .finding-criteria')?.textContent || ''),
				'no AAA criterion joins the card’s criterion list');
			enhancedToggle.checked = false;
			change(enhancedToggle);
			await tick(); await tick();
			check(!enhancedOf('nr-contrast-large') && !enhancedOf('nr-contrast-pass'),
				'turning the setting back off removes the enhanced line');
		}
	}

	/* 1c(iv). Measure contrast again announces the outcome the run actually
	   had. The card already carried the stored reason when a measurement
	   failed; the status line beside the button must not say the range is on
	   the card whatever happened. */
	{
		// The queue re-renders after a measurement, so the card and its
		// controls are looked up afresh each time.
		const contrastRow = () => document.querySelector('#review-list [data-finding-id="nr-contrast"]');
		const measureBtn = () => contrastRow().querySelector('button[data-act="measure-contrast"]');
		const statusEl = () => contrastRow().querySelector('[data-role="card-status"]');
		const status = () => (statusEl().textContent || '').trim();
		check(!!measureBtn(), 'the contrast card still offers the re-measure action');
		if (measureBtn()) {
			stubMeasureContrastResponse = {
				ok: true, measured: true,
				status: 'Contrast measured – 2.9:1 to 3.4:1 against the 4.5:1 requirement.',
			};
			click(measureBtn());
			await tick(); await tick(); await tick();
			check(status() === 'Contrast measured – 2.9:1 to 3.4:1 against the 4.5:1 requirement.',
				'a measured run announces the range it measured');
			check(!statusEl().classList.contains('is-error'),
				'a measured run is not announced as an error');

			stubMeasureContrastResponse = {
				ok: true, measured: false,
				status: 'Contrast could not be measured from the captured pixels – check with an eyedropper.',
			};
			click(measureBtn());
			await tick(); await tick(); await tick();
			check(status() === 'Contrast could not be measured from the captured pixels – check with an eyedropper.',
				'a run that measured nothing says so instead of claiming a measured range');
			check(!/Contrast measured/.test(status()),
				'the failed run never announces the measured-range sentence');
			check(statusEl().classList.contains('is-error'),
				'a run that measured nothing is announced as something to act on');
		}
	}

	// 1d. Passes B and C: the advisory content-style item renders in the
	// Manual checks suggested review queue like any scan-found check —
	// how-to-check guidance, its affected elements, and an explicit unresolved
	// status until the auditor chooses. Pass C makes the outcome
	// radiogroup honest: an advisory item can never export as a finding, so
	// "Confirmed – log as a finding" is not offered on it (the real choices
	// are the reminder or no issue), while non-advisory cards keep all three.
	// Found by content, not index, so queue ordering can change freely.
	const styleCard = Array.from(document.querySelectorAll('#review-list .review-card'))
		.find(card => /without an underline/.test(card.textContent));
	check(!!styleCard, 'the advisory content-style item renders in the review queue');
	if (styleCard) {
		const styleId = styleCard.getAttribute('data-finding-id');
		const styleGuidance = styleCard.querySelector('.check-guidance');
		check(!!styleGuidance && styleGuidance.textContent.includes(copyText('review.howToCheck')) && /without colour/.test(styleGuidance.textContent), 'the style card shows the How to check line with the rule guidance');
		// Multi-sentence guidance folds behind a
		// More guidance text button; single-sentence guidance renders whole.
		const nr1Card = document.querySelector('#review-list .review-card[data-finding-id="nr-1"]');
		const nr1Guidance = nr1Card && nr1Card.querySelector('.check-guidance');
		const nr1Rest = nr1Guidance && nr1Guidance.querySelector('[data-role="guidance-rest"]');
		const nr1More = nr1Guidance && nr1Guidance.querySelector('button[data-act="guidance-more"]');
		check(!!nr1Rest && nr1Rest.hidden && !!nr1More && nr1More.getAttribute('aria-expanded') === 'false', 'multi-sentence How to check guidance starts folded to its first sentence');
		check(!!nr1Guidance && /judge whether its alt text conveys the meaning/.test(nr1Guidance.textContent), 'the first sentence stays visible');
		if (nr1More) {
			click(nr1More);
			check(!nr1Rest.hidden && /Decorative images should have empty alt text/.test(nr1Guidance.textContent) && nr1More.getAttribute('aria-expanded') === 'true', 'More guidance reveals the rest in place');
			click(nr1More);
			check(nr1Rest.hidden && nr1More.getAttribute('aria-expanded') === 'false', 'Less guidance folds it back');
		}
		check(!styleGuidance.querySelector('button[data-act="guidance-more"]'), 'single-sentence guidance renders whole, with no expander');
		const styleRadios = styleCard.querySelectorAll(`fieldset.review-resolution input[type="radio"][name="res-${styleId}"]`);
		const styleValues = Array.from(styleRadios).map(r => r.value);
		check(JSON.stringify(styleValues) === JSON.stringify(['manual', 'no-issue']), 'the advisory card offers exactly the manual and no-issue outcomes');
		const styleManual = styleCard.querySelector('input[type="radio"][value="manual"]');
		check(!!styleManual && !styleManual.checked, 'the advisory card does not imply an unstored default disposition');
		check(!styleCard.querySelector('input[type="radio"][value="finding"]'), 'the advisory card never offers Confirmed – log as a finding');
		check(!!plainReviewCard && !!plainReviewCard.querySelector('fieldset.review-resolution input[type="radio"][value="finding"]'), 'a non-advisory review card in the same queue still offers the confirmed-finding outcome');
		const styleElements = styleCard.querySelector('details.element-list');
		check(!!styleElements && /main > p\.intro a/.test(styleElements.textContent) && /div\.banner > a/.test(styleElements.textContent), 'the affected-elements disclosure lists both flagged elements');
		const styleStatus = styleCard.querySelector('[data-role="review-status"]');
		check(!!styleStatus && styleStatus.textContent.trim() === copyText('review.status.unresolved'), 'the unresolved status states the decision and export consequence');
		styleManual.checked = true;
		change(styleManual);
		await tick(); await tick();
		check(storageData.session.findings.find(f => f.id === styleId).resolution.outcome === 'manual', 'the advisory manual disposition persists');
		// Check manually opens a one-line note; leaving the field saves it to
		// the resolution the export carries.
		const noteRow = styleCard.querySelector('[data-role="review-note-row"]');
		const noteField = noteRow && noteRow.querySelector('input[data-review-note]');
		check(!!noteRow && !noteRow.hidden && !!noteField
			&& noteRow.querySelector('label').getAttribute('for') === noteField.id
			&& noteRow.textContent.includes(copyText('review.note.label')), 'Check manually opens a labelled one-line note field');
		if (noteField) {
			noteField.value = 'Italic is limited to the intro paragraph.';
			change(noteField);
			await tick(); await tick();
			const saved = storageData.session.findings.find(f => f.id === styleId).resolution;
			check(saved.outcome === 'manual' && saved.note === 'Italic is limited to the intro paragraph.', 'the review note is saved on the resolution');
			const exported = ScannerExport.buildScannerExport(storageData.session).reviewItems.find(item => item.id === styleId || item.id.startsWith(`${styleId}-`));
			check(!!exported && exported.note === 'Italic is limited to the intro paragraph.', 'the review note travels in the export as the review item note');
		}
		const noIssueRow = plainReviewCard && plainReviewCard.querySelector('[data-role="review-note-row"]');
		check(!!noIssueRow && noIssueRow.hidden, 'an undecided item keeps its note field closed');
	}
	// Pass C, stale sessions: an advisory item stored as resolved 'finding',
	// an option advisory items do not offer, must render the honest status — it stays
	// a reminder, because readability checks never export as findings.
	const staleCard = document.querySelector('#review-list [data-finding-id="nr-style-stale"]');
	check(!!staleCard, 'the stale-resolved advisory item still renders in the review queue');
	if (staleCard) {
		const staleStatus = staleCard.querySelector('[data-role="review-status"]');
		check(!!staleStatus && staleStatus.textContent.includes(copyText('review.status.advisoryFinding')), 'a stale confirmed advisory item shows the honest reminder status, not the violations promise');
		check(!staleCard.querySelector('input[type="radio"][value="finding"]'), 'the stale advisory card no longer offers the confirmed-finding radio');
	}

	/* Queue triage: the filter line, chips that count unresolved checks as
	   the section note does, How to check once per rule, and the group's
	   Mark the rest no issue with its undo and a status line naming the next
	   group. */
	{
		const reviewList = document.getElementById('review-list');
		check(!!reviewList.querySelector('details.criterion-group [data-finding-id]'), 'the standalone queue draws its cards inside criterion groups');
		checkDisclosureDepth('the standalone review queue', reviewList);
		checkDisclosureDepth('the results and best-practice suggestions beside the standalone queue');
		const filterInputs = Array.from(reviewList.querySelectorAll('fieldset.review-filter input[data-review-filter]'));
		check(filterInputs.map(input => input.value).join() === 'page,unresolved,all'
			&& filterInputs.find(input => input.checked)?.value === 'all',
			'the queue offers This page, Unresolved and All on one filter line, All chosen');
		check((reviewList.querySelector('fieldset.review-filter legend')?.textContent || '').includes(copyText('review.filter.legend')), 'the filter line is named');
		const reviewFindings = () => storageData.session.findings.filter(f => f.status === 'needsReview');
		const outcomeOf = f => window.ScannerFinding.resolutionOutcome(f);
		const unresolvedTotal = reviewFindings().filter(f => !outcomeOf(f)).length;
		const chipTotal = Array.from(reviewList.querySelectorAll('details.criterion-group > summary [data-role="group-count"]'))
			.reduce((sum, chip) => {
				const count = Number((chip.textContent.match(/\d+/) || [NaN])[0]);
				return sum + (chip.textContent === copyText('review.queue.unresolved', { count }) ? count : NaN);
			}, 0);
		check(chipTotal === unresolvedTotal && (document.getElementById('review-note')?.textContent || '') === copyText('review.queue.unresolved', { count: unresolvedTotal }),
			`each group chip counts its unresolved checks, and the chips add up to the section note (${chipTotal} of ${unresolvedTotal})`);
		const contrastGroup = reviewList.querySelector('details.criterion-group[data-group-key="review:1.4.3"]')
			|| Array.from(reviewList.querySelectorAll('details.criterion-group')).find(group => /1\.4\.3/.test(group.querySelector('summary').textContent));
		check(!!contrastGroup, 'the contrast checks share one criterion group');
		if (contrastGroup) {
			const contrastCards = Array.from(contrastGroup.querySelectorAll('.review-card'));
			check(contrastCards.length >= 2 && !!contrastCards[0].querySelector('.check-guidance')
				&& contrastCards.slice(1).every(card => !card.querySelector('.check-guidance')),
				'How to check shows once for the rule, on the first of its cards');
			const groupIds = contrastCards.map(card => card.dataset.findingId);
			const before = Object.fromEntries(reviewFindings().filter(f => groupIds.includes(f.id)).map(f => [f.id, outcomeOf(f)]));
			const undecided = groupIds.filter(id => !before[id]);
			const restBtn = contrastGroup.querySelector('button[data-review-group-act="rest"]');
			check(!!restBtn && restBtn.textContent === copyText('review.card.markRest', { count: undecided.length }), `the group offers Mark the rest no issue with its count (${restBtn && restBtn.textContent})`);
			if (restBtn) {
				restBtn.focus();
				click(restBtn);
				await tick(); await tick();
				const after = reviewFindings().filter(f => groupIds.includes(f.id));
				check(after.every(f => outcomeOf(f) === (before[f.id] || 'no-issue')), 'Mark the rest no issue decides only the undecided checks in the group');
				const status = reviewList.querySelector('[data-role="review-queue-status"]')?.textContent || '';
				check(matchesCopy(status, 'review.queue.restNoIssue', { count: undecided.length, group: 'Contrast (Minimum)', next: ANY_VALUE })
					|| matchesCopy(status, 'review.queue.restNoIssueDone', { count: undecided.length, group: 'Contrast (Minimum)' }),
					`the status line counts them and names the next group (${status})`);
				check(matchesCopy(status, 'review.queue.restNoIssue', { count: undecided.length, group: 'Contrast (Minimum)', next: ANY_VALUE }), 'with checks left elsewhere the status names the next group');
				const groupNow = reviewList.querySelector(`details.criterion-group[data-group-key="${contrastGroup.dataset.groupKey}"]`);
				check(groupNow === contrastGroup && contrastCards.every(card => groupNow.contains(card)), 'the cards keep their place in the group');
				check(groupNow.querySelector('[data-role="group-count"]').textContent === copyText('review.queue.unresolved', { count: 0 }), 'the group chip drops to 0 unresolved');
								check((document.getElementById('review-note')?.textContent || '') === copyText('review.queue.unresolved', { count: unresolvedTotal - undecided.length }), 'the section note agrees with the chips');
				const undoBtn = groupNow.querySelector('button[data-review-group-act="undo"]');
				check(!!undoBtn && document.activeElement === undoBtn && undoBtn.textContent === copyText('review.card.undoRest', { count: undecided.length }), 'focus lands on the undo, which names its count');
				check(contrastCards.filter(card => undecided.includes(card.dataset.findingId)).every(card => card.querySelector('input[type="radio"][value="no-issue"]').checked), 'the decided cards show No issue chosen');
				click(undoBtn);
				await tick(); await tick();
				const undone = reviewFindings().filter(f => groupIds.includes(f.id));
				check(undone.every(f => outcomeOf(f) === before[f.id]), 'Undo mark the rest puts every outcome back');
				check(matchesCopy(reviewList.querySelector('[data-role="review-queue-status"]')?.textContent, 'review.queue.restUndone', { count: undecided.length, group: ANY_VALUE }), 'the undo says what to do next');
				check(!contrastGroup.querySelector('button[data-review-group-act="undo"]') && document.activeElement === contrastGroup.querySelector('button[data-review-group-act="rest"]'),
					'the undo goes and focus returns to Mark the rest');
				check(contrastCards.filter(card => undecided.includes(card.dataset.findingId)).every(card => !card.querySelector('input[type="radio"]:checked')), 'the undone cards show no outcome chosen');
			}
		}
		// Check manually on an item with no checklist question says where the
		// check goes instead of promising a checklist reminder.
		const unmapped = reviewFindings().find(f => !outcomeOf(f) && Array.isArray(f.workbenchQuestions) && !f.workbenchQuestions.length);
		const unmappedCard = unmapped && reviewList.querySelector(`.review-card[data-finding-id="${unmapped.id}"]`);
		const manualRadio = unmappedCard && unmappedCard.querySelector('input[type="radio"][value="manual"]');
		check(!!manualRadio, 'an undecided item with no checklist question offers Check manually');
		if (manualRadio) {
			manualRadio.checked = true;
			manualRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
			await tick(); await tick();
			check(unmappedCard.querySelector('[data-role="review-status"]').textContent === copyText('review.status.manualNoQuestion'),
				'its status names the Workbench review items, not a checklist question');
		}
		const chooseFilter = async value => {
			const input = document.querySelector(`#review-list input[data-review-filter][value="${value}"]`);
			input.checked = true;
			input.dispatchEvent(new window.Event('change', { bubbles: true }));
			await tick(); await tick();
		};
		await chooseFilter('unresolved');
		const unresolvedIds = reviewFindings().filter(f => !outcomeOf(f)).map(f => f.id).sort();
		const shownIds = Array.from(document.querySelectorAll('#review-list .review-card')).map(card => card.dataset.findingId).sort();
		check(shownIds.join() === unresolvedIds.join(), 'Unresolved shows only the checks with no outcome');
		check(document.activeElement && document.activeElement.matches('input[data-review-filter][value="unresolved"]'), 'focus stays on the chosen filter');
		check(document.querySelector('#review-list [data-role="review-queue-status"]')?.textContent === copyText('review.filter.showing', { counts: copyText('review.queue.counts', { count: unresolvedIds.length, unresolved: unresolvedIds.length }) }),
			'the status line says what the filter shows');
		await chooseFilter('page');
		check(document.querySelectorAll('#review-list .review-card').length === reviewFindings().length, 'This page shows the checks found on the current tab');
		stubPageTab = { id: 7, url: 'https://elsewhere.test/', title: 'Elsewhere' };
		tabActivatedListeners.forEach(fn => fn({ tabId: 7 }));
		await tick(); await tick(); await tick();
		check(!document.querySelector('#review-list .review-card')
			&& document.getElementById('review-list').textContent.includes(copyText('review.filter.noneOnPage')),
			'on a page with no checks, This page says so and how to see the rest');
		stubPageTab = null;
		tabActivatedListeners.forEach(fn => fn({ tabId: 1 }));
		await tick(); await tick(); await tick();
		await chooseFilter('all');
		check(document.querySelectorAll('#review-list .review-card').length === reviewFindings().length, 'All shows every suggested check again');
	}

	/* The opening state and the opening view, in fresh panels, because both
	   are decided as a panel opens. Before the session holds anything the
	   Scanning view shows its controls and one line under Scan this page: no
	   empty sections, no disabled Scan all sample pages and no empty Export.
	   Each part arrives once it has something to show or do. A sample decides
	   the view the panel opens on; the view it was last left on does not. */
	{
		const PAGE_URL = 'https://example.test/';
		const RESULT_SECTIONS = ['results-region', 'advisory-region', 'review-section', 'elements-section'];
		const samplePage = { id: 'sp-fresh', url: PAGE_URL, name: 'Example' };
		const emptySession = extra => Object.assign({ settings: {}, pages: {}, findings: [], samplePlan: [], parked: [] }, extra);
		const scannedSession = () => emptySession({
			pages: { [PAGE_URL]: { url: PAGE_URL, title: 'Example', elementTypes: ['images'] } },
			findings: [{
				id: 'fresh-1', status: 'violation', description: 'An image has no text alternative.', ruleId: 'image-alt',
				elements: [{ id: 'fresh-occ-1', target: 'img', html: '<img src="a.png">' }],
				wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }],
				pageUrl: PAGE_URL, page: { url: PAGE_URL, title: 'Example' },
			}],
		});
		const bootFreshPanel = async (local, memory = {}) => {
			const freshDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
			const win = freshDom.window;
			const doc = win.document;
			if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
			const listeners = [];
			const pick = (area, keys) => {
				const out = {};
				(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in area) out[k] = area[k]; });
				return Promise.resolve(out);
			};
			const drop = (area, keys) => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete area[k]; }); return Promise.resolve(); };
			win.chrome = {
				storage: {
					local: { get: keys => pick(local, keys), set: obj => { Object.assign(local, obj); return Promise.resolve(); }, remove: keys => drop(local, keys) },
					session: { get: keys => pick(memory, keys), set: obj => { Object.assign(memory, obj); return Promise.resolve(); }, remove: keys => drop(memory, keys) },
					onChanged: { addListener: fn => listeners.push(fn) },
				},
				runtime: {
					connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
					onMessage: { addListener() {} },
					getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
					sendMessage: message => {
						if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: PAGE_URL, title: 'Example' } });
						if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
						// The worker's scan writes the session and replies. Its change
						// event is never delivered, as one still on its way when the
						// reply arrives.
						if (message && message.type === 'scanner:scan-active-tab') {
							local.session = scannedSession();
							return Promise.resolve({ ok: true });
						}
						return Promise.resolve({ ok: false, error: 'stubbed' });
					},
				},
				tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
				commands: { getAll: () => Promise.resolve([]) },
				windows: { onFocusChanged: { addListener() {} } },
			};
			win.fetch = () => Promise.reject(new Error('not needed on an opening'));
			for (const file of SHARED) win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
			win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
			await tick(); await tick(); await tick();
			const byId = id => doc.getElementById(id);
			const shown = el => !!el && !el.closest('[hidden]');
			const press = async el => { el.dispatchEvent(new win.Event('click', { bubbles: true })); await tick(); await tick(); };
			// A session written by another surface, reported as the browser
			// reports it.
			const foreignSession = async next => {
				local.session = next;
				for (const fn of listeners) await fn({ session: { newValue: next } }, 'local');
				await tick(); await tick();
			};
			return { win, doc, local, memory, byId, shown, press, foreignSession, close: () => win.close() };
		};

		// (a) An empty session, on a panel last left on the walkthrough.
		const fresh = await bootFreshPanel({ session: emptySession(), panelSettings: { panelView: 'guided' } });
		check(fresh.shown(fresh.byId('view-scanning')) && !fresh.shown(fresh.byId('view-guided')),
			'a session with no sample opens on Scanning, whichever view the panel was left on');
		check(fresh.byId('view-tab-scanning').getAttribute('aria-selected') === 'true', 'the Scanning tab is selected on opening');
		check(fresh.local.panelSettings.panelView === 'scanning', 'the opening view is stored as the view on show');
		check(RESULT_SECTIONS.every(id => !fresh.shown(fresh.byId(id))), 'an empty session shows no result sections');
		check(!fresh.shown(fresh.byId('export-section')), 'an empty session shows no Export');
		const openingNotes = Array.from(fresh.doc.querySelectorAll('#view-scanning .empty-note')).filter(fresh.shown);
		check(openingNotes.length === 1 && openingNotes[0].id === 'scan-empty-line',
			`one line stands in for the sections not shown yet (got ${openingNotes.length})`);
		check(fresh.byId('scan-empty-line').textContent === copyText('scan.empty'),
			'the line shows that the page has not been scanned');
		check(!!(fresh.byId('scan-empty-line').compareDocumentPosition(fresh.byId('scan-btn')) & fresh.win.Node.DOCUMENT_POSITION_FOLLOWING),
			'the empty status precedes the scan actions');
		check(!fresh.shown(fresh.byId('auto-drive-btn')) && !fresh.shown(fresh.byId('auto-drive-hint')),
			'Scan all sample pages and its hint stay out of view until the sample has a page');
		const disabledShown = Array.from(fresh.doc.querySelectorAll('#view-scanning button')).filter(button => button.disabled && fresh.shown(button));
		check(!disabledShown.length, `the opening state shows no disabled button${disabledShown.length ? ` (got ${disabledShown.map(button => button.id || button.textContent.trim()).join(', ')})` : ''}`);
		check(fresh.byId('coverage-list').textContent.trim() === '', 'the sample list draws no placeholder of its own');
		const openingHeadings = Array.from(fresh.doc.querySelectorAll('#view-scanning .section-heading')).filter(fresh.shown);
		check(openingHeadings.length === 2 && fresh.shown(fresh.byId('scan-project-setup')) && fresh.shown(fresh.byId('section-session')),
			'the opening state shows Project setup and Sample pages');
		check(fresh.shown(fresh.byId('tutorial-invite')), 'an unused panel shows the tutorial invitation');
		check(fresh.byId('tutorial-start-btn').textContent.trim() === window.ScannerTutorial.settingsActionLabel({}), 'the Settings action reads Take the tutorial on a first run');

		// The first scan, from the keyboard: the result sections and Export
		// arrive and focus moves to the results, even though the scan's own
		// change event has not arrived yet. The line and the invitation go;
		// the tutorial stays in Settings under its first-run label.
		const freshScanBtn = fresh.byId('scan-btn');
		freshScanBtn.focus();
		freshScanBtn.dispatchEvent(new fresh.win.MouseEvent('click', { bubbles: true, detail: 0 }));
		await tick(); await tick(); await tick();
		check(fresh.doc.activeElement === fresh.doc.querySelector('h2[data-section-heading="results"]'),
			'a keyboard scan that brings in the results moves focus to them');
		check(RESULT_SECTIONS.every(id => fresh.shown(fresh.byId(id))) && fresh.shown(fresh.byId('export-section')),
			'the first scan brings in the result sections and Export');
		check(!fresh.shown(fresh.byId('scan-empty-line')), 'the line goes once a page is scanned');
		check(!fresh.shown(fresh.byId('tutorial-invite')), 'the invitation goes once the auditor has scanned');
		check(fresh.byId('tutorial-start-btn').textContent.trim() === window.ScannerTutorial.settingsActionLabel({}) && !fresh.local.panelSettings.tutorialDone,
			'the tutorial stays in Settings under its first-run label, with no verdict recorded');
		check(fresh.shown(fresh.byId('view-scanning')), 'the scan leaves the panel on Scanning');

		// Clear all results returns the panel to its opening state. With
		// nothing scanned or answered, the invitation is offered again.
		await fresh.press(fresh.byId('clear-session-btn'));
		await fresh.press(fresh.byId('clear-yes'));
		await tick();
		check(RESULT_SECTIONS.every(id => !fresh.shown(fresh.byId(id))) && !fresh.shown(fresh.byId('export-section'))
			&& fresh.shown(fresh.byId('scan-empty-line')), 'Clear all results returns the panel to its opening state');
		check(fresh.shown(fresh.byId('tutorial-invite')), 'a cleared panel offers the invitation again');

		// Dismiss: the invitation goes, and Restore dismissed hints must not
		// bring it back – the Settings action is the deliberate way in.
		fresh.byId('tutorial-invite-dismiss').focus();
		await fresh.press(fresh.byId('tutorial-invite-dismiss'));
		check(!fresh.shown(fresh.byId('tutorial-invite')), 'Dismiss hides the invitation');
		check(fresh.local.panelSettings.tutorialDone === 'dismissed', 'Dismiss records a verdict in panelSettings');
		check(fresh.doc.activeElement === fresh.byId('window-invite-open'), 'skipping the tutorial moves focus to the window offer');
		check(fresh.byId('tutorial-announce').textContent.includes(copyText('tutorial.hidden')), 'Dismiss announces where the tutorial went');
		check(fresh.byId('tutorial-start-btn').textContent.trim() === window.ScannerTutorial.settingsActionLabel({}), 'skipping the invitation keeps the first-run action in Settings');
		await fresh.press(fresh.byId('restore-hints-btn'));
		check(!fresh.shown(fresh.byId('tutorial-invite')), 'Restore dismissed hints never resurrects the invitation');
		check(fresh.local.panelSettings.tutorialDone === 'dismissed', 'Restore dismissed hints leaves the tutorial verdict alone');
		fresh.close();

		// (b) An answer arriving from elsewhere – the on-page card answers
		// through the worker – retires the invitation and brings in Export,
		// while the result sections wait for a scan. A sample added while the
		// panel is open brings in Scan all sample pages but leaves the view
		// alone: the opening rule runs only as the panel opens.
		const answered = await bootFreshPanel({ session: emptySession(), panelSettings: { panelView: 'scanning' } });
		check(answered.shown(answered.byId('tutorial-invite')), 'a second unused panel shows the invitation');
		const answers = { answers: { 'q-p1-page-title': { answer: 'yes' } } };
		await answered.foreignSession(emptySession({ guided: answers }));
		check(!answered.shown(answered.byId('tutorial-invite')), 'the invitation goes once the auditor has answered a check');
		check(answered.shown(answered.byId('export-section')), 'an answer brings in Export, since there is something to export');
		check(RESULT_SECTIONS.every(id => !answered.shown(answered.byId(id))), 'an answer alone brings in no result sections');
		check(answered.shown(answered.byId('scan-empty-line')), 'the line stays until a page is scanned or added to the sample');
		await answered.foreignSession(emptySession({ guided: answers, samplePlan: [samplePage] }));
		check(answered.shown(answered.byId('view-scanning')) && answered.local.panelSettings.panelView === 'scanning',
			'a sample added while the panel is open does not switch the view');
		check(answered.shown(answered.byId('auto-drive-btn')) && !answered.byId('auto-drive-btn').disabled,
			'Scan all sample pages appears, ready to use, once the sample has a page');
		check(!answered.shown(answered.byId('scan-empty-line')), 'the line goes once the sample has a page');
		answered.close();

		// Whether people can add content is sent to the Workbench by itself.
		const declared = await bootFreshPanel({ session: emptySession(), panelSettings: { panelView: 'scanning' } });
		check(!declared.shown(declared.byId('export-section')), 'Export stays hidden while nothing is recorded');
		for (const answer of ['no', 'yes']) {
			await declared.foreignSession(emptySession({ guided: { peopleCanAdd: answer === 'no' ? 'no' : '', contentAuthoring: answer === 'yes' } }));
			check(declared.shown(declared.byId('export-btn')) && declared.shown(declared.byId('bridge-send-btn')),
				`${answer} to people adding content brings in Export and Send by itself`);
		}
		declared.close();
		const chosen = await bootFreshPanel({ session: emptySession(), panelSettings: { panelView: 'scanning' } });
		const choose = async value => { chosen.doc.querySelector(`#scan-site-content input[value="${value}"]`).click(); await tick(); await tick(); };
		await choose('no');
		check(chosen.shown(chosen.byId('export-section')), 'choosing No in the panel brings in Export straight away');
		await choose('unsure');
		check(!chosen.shown(chosen.byId('export-section')), 'and Not sure yet, with nothing else recorded, takes it away');
		chosen.close();

		// (c) A session with a sample opens on the walkthrough, whichever view
		// the panel was left on.
		const sampled = await bootFreshPanel({ session: emptySession({ samplePlan: [samplePage] }), panelSettings: { panelView: 'scanning', tutorialDone: 'done' } });
		check(sampled.shown(sampled.byId('view-guided')) && !sampled.shown(sampled.byId('view-scanning')),
			'a session with a sample opens on the walkthrough, whichever view the panel was left on');
		check(sampled.byId('view-tab-guided').getAttribute('aria-selected') === 'true', 'the Guided audit tab is selected on opening');
		check(sampled.local.panelSettings.panelView === 'guided', 'the walkthrough is stored as the view on show');
		sampled.close();

		// (c2) The sample pages, the results, the manual checks and the export
		// are plain headed sections that never fold, so a folded state stored
		// for any of them is ignored: each shows its content and nothing hides
		// it. The best-practice section
		// still folds, and its overview tile opens it.
		const stale = await bootFreshPanel({
			session: scannedSession(),
			panelSettings: { panelView: 'scanning', tutorialDone: 'done', collapsedSections: { session: true, results: true, review: true, export: true, advisory: true } },
		});
		['session', 'results', 'review', 'export'].forEach(key => {
			const heading = stale.doc.querySelector(`h2[data-section-heading="${key}"]`);
			const body = stale.byId(`${key}-body`);
			check(!!heading && heading.getAttribute('tabindex') === '-1' && !heading.querySelector('button'),
				`the ${key} section is headed by a plain h2 that takes focus from a route`);
			check(!stale.doc.querySelector(`[data-section-toggle="${key}"]`), `the ${key} section has no fold control`);
			check(stale.shown(body), `a stored folded state for the ${key} section hides nothing`);
		});
		check(!!stale.byId('results-list').querySelector('[data-finding-id="fresh-1"]'), 'the results list draws its cards under a stale folded state');
		const advisoryStat = stale.doc.querySelector('#summary-bar a[href="#advisory-region"]');
		check(!!advisoryStat && !stale.shown(stale.byId('advisory-body')), 'the best-practice section starts folded as stored');
		if (advisoryStat) await stale.press(advisoryStat);
		check(stale.shown(stale.byId('advisory-body'))
			&& stale.doc.activeElement === stale.doc.querySelector('[data-section-toggle="advisory"]')
			&& stale.doc.activeElement.getAttribute('aria-expanded') === 'true',
			'the best-practice link opens the folded section and focuses its toggle');
		stale.close();

		// A running tutorial follows its chapter's view.
		const startedAt = '2026-10-26T09:00:00.000Z';
		const practice = () => ({
			tutorialSession: emptySession({ samplePlan: [{ id: 'tutorial-practice-page', url: 'chrome-extension://smoke/tutorial/practice-page.html', name: 'Practice' }] }),
			tutorialPractice: { startedAt },
		});
		const onResults = await bootFreshPanel({
			session: emptySession(),
			panelSettings: { panelView: 'guided', tutorialDone: 'dismissed' },
			tutorialState: { active: true, chapter: 'results', step: 0, startedAt },
		}, practice());
		check(onResults.shown(onResults.byId('view-scanning')) && onResults.local.panelSettings.panelView === 'scanning',
			'a running tutorial still sets the view its chapter declares');
		onResults.close();

		// (e) While the tutorial runs, the sections its steps point at show
		// even in an empty practice session, and the sample list keeps a line
		// of its own for the coverage step to outline.
		const onCoverage = await bootFreshPanel({
			session: emptySession(),
			panelSettings: { panelView: 'scanning', tutorialDone: 'dismissed' },
			tutorialState: { active: true, chapter: 'sample', step: 2, startedAt },
		}, { tutorialSession: emptySession(), tutorialPractice: { startedAt } });
		check(!onCoverage.byId('tutorial-strip').hidden, 'a panel reopened on the coverage step resumes the tutorial');
		check(RESULT_SECTIONS.every(id => onCoverage.shown(onCoverage.byId(id))) && onCoverage.shown(onCoverage.byId('export-section')),
			'while the tutorial runs, the sections its steps point at show in an empty practice session');
		check(!onCoverage.shown(onCoverage.byId('scan-empty-line')), 'the line under Scan this page stays out of a running tutorial');
		const coverageTarget = onCoverage.byId('coverage-list');
		check(coverageTarget.classList.contains('is-tutorial-target')
			&& coverageTarget.textContent.trim() === copyText('sample.empty'),
			'the coverage step outlines a sample list that says it is empty');
		onCoverage.close();
	}

	// 2. Switching views flips visibility and persists.
	click(guidedTab);
	await tick();
	check(scanView.hidden && !guidedView.hidden, 'selecting the Guided audit tab shows the guided view');
	check(storageData.panelSettings && storageData.panelSettings.panelView === 'guided', 'the chosen view is persisted in panelSettings');
	{
		const result = copyText('scan.status.completeWithCounts', {
			problems: copyText('scan.status.problemOne'),
			checks: copyText('state.scan.checkOne'),
		});
		runtimeListeners.forEach(fn => fn({ type: 'guided:command', action: 'scan-page', ok: true, text: result }));
		const status = document.getElementById('guided-announce');
		check(status.textContent === result && !status.closest('[hidden]'), 'the scan shortcut speaks its results in the active Guided view');
	}
	const jumpDetails = document.getElementById('guided-jump-details');
	const stageNav = guidedView.querySelector('.guided-stage-nav');
	check(!!jumpDetails && !!stageNav && !!(stageNav.compareDocumentPosition(jumpDetails) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'jump-to-stage disclosure sits below the Previous/Next controls');
	const shortcuts = document.getElementById('guided-shortcuts');
	check(!!shortcuts && !!(stageNav.compareDocumentPosition(shortcuts) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'keyboard-shortcuts disclosure sits below the Previous/Next controls');

	/* The walkthrough's shortcuts help lists the panel and card keys and
	   sends the auditor to Settings › Keyboard for the browser commands. The
	   command list itself, rendered from what the browser reports, is pinned
	   in smoke_keyboard_settings.js. */
	{
		check(!document.getElementById('guided-command-shortcuts'), 'the walkthrough help no longer carries its own copy of the command list');
		const openKeyboardBtn = document.getElementById('guided-shortcuts-open-btn');
		check(!!openKeyboardBtn, 'the help offers a button that opens Keyboard settings');
		check(!/<kbd>(?:Ctrl|Command|Alt)<\/kbd>\+<kbd>Shift<\/kbd>/.test(html), 'the panel markup hard-codes no chord of its own');
	}

	// The walkthrough navigation reads as a hierarchy – Next is the forward
	// primary at the row's end, Previous the outlined secondary at its start,
	// and the rarer moves sit as text buttons on the quiet line under the row.
	const guidedNextBtn = document.getElementById('guided-next-btn');
	const guidedPrevBtn = document.getElementById('guided-prev-btn');
	const guidedUndoBtn = document.getElementById('guided-undo-btn');
	const guidedNavRow = guidedNextBtn && guidedNextBtn.closest('.guided-stage-nav');
	const guidedNavMore = guidedNavRow && guidedNavRow.nextElementSibling;
	check(!!guidedNextBtn && guidedNextBtn.classList.contains('btn-primary'), 'Next is the filled primary navigation action');
	check(!!guidedPrevBtn && guidedPrevBtn.classList.contains('btn-secondary'), 'Previous is the outlined secondary navigation partner');
	check(!!guidedUndoBtn && guidedUndoBtn.classList.contains('btn-ghost'), 'Undo stays a neutral ghost');
	check(!!guidedNavRow && guidedPrevBtn.parentElement === guidedNavRow && guidedNextBtn.parentElement === guidedNavRow
		&& !!(guidedPrevBtn.compareDocumentPosition(guidedNextBtn) & window.Node.DOCUMENT_POSITION_FOLLOWING)
		&& !!guidedNavMore && guidedUndoBtn.parentElement === guidedNavMore,
	'the nav row reads Previous then Next, and Undo sits on the line under it');
	// Next skips checks already answered, so no second forward button exists.
	check(!document.getElementById('guided-next-unanswered-btn'), 'Guided has one forward button, with no separate next-unanswered control');

	// Sending and exporting happen in Scanning only: Guided links to that pair.
	{
		check(!document.getElementById('guided-export-btn'), 'Guided has no export button of its own');
		const exportLink = document.getElementById('guided-export-link');
		check(!!exportLink && exportLink.tagName === 'A' && !exportLink.hidden, 'Guided shows a link to Scanning’s send and export pair once there is something to export');
		if (exportLink && !exportLink.hidden) {
			click(exportLink);
			await tick(); await tick(); await tick();
			const landed = document.activeElement;
			check(!scanView.hidden && guidedView.hidden && !!landed && (landed.id === 'bridge-send-btn' || landed.id === 'export-btn'),
				`the link opens Scanning with focus on Send to Workbench or Export as JSON (${landed && (landed.id || landed.tagName)})`);
			click(guidedTab);
			await tick(); await tick();
		}
	}

	// 3. Observation forms are open write-ups, and logging creates a finding.
	const obsWrap = document.getElementById('guided-observations');
	check(!!obsWrap && !obsWrap.hidden, 'a pending observation shows the observations block');
	const obsDesc = obsWrap.querySelector('textarea[data-obs-desc="po-1"]');
	const obsFilter = obsWrap.querySelector('input[data-obs-wcag-filter="po-1"]');
	const obsWcagList = obsWrap.querySelector('div[data-obs-wcag-list="po-1"]');
	const obsLog = obsWrap.querySelector('button[data-obs-log="po-1"]');
	check(!!obsDesc && !!obsFilter && !!obsWcagList && !!obsLog, 'the observation renders as an open finding form (description, criterion picker, log action)');
	// Counted with an observation waiting: each one carries its own log
	// action, so this is the state that multiplies accents on the view.
	{
		const primaries = Array.from(document.querySelectorAll('#view-guided .btn-primary')).filter(b => !b.closest('[hidden]'));
		check(primaries.length <= 1, `the Guided view keeps one accent with an observation waiting (${primaries.map(b => b.id || b.textContent.trim()).join(', ') || 'none'})`);
	}
	// The note/description field is an
	// autosizing .fix-reco textarea (grows downwards, never scrolls sideways).
	check(!!obsDesc && obsDesc.tagName === 'TEXTAREA' && obsDesc.classList.contains('fix-reco'), 'the observation description is an autosizing fix-reco textarea');
	check(obsDesc.value === 'Logo contrast looks weak', 'the captured note prefills the finding description');
	check(!obsWrap.querySelector('button[data-parked-attach], button[data-parked-convert]'), 'no parked-tray triage actions remain');
	// Discarding an observation destroys it and its screenshot, so it opens the
	// destructive two-step rather than sitting quietly beside Log a finding.
	const obsDiscard = obsWrap.querySelector('button[data-obs-discard="po-1"]');
	check(!!obsDiscard && obsDiscard.classList.contains('btn-danger-ghost'), 'Discard is the initiating destructive style');
	check(carriesIcon(obsDiscard, 'bin'), 'Discard carries the delete icon');
	// Retaking evidence belongs to the capture family, not the delete family.
	check(carriesIcon(obsWrap.querySelector('button[data-obs-retake="po-1"][data-obs-retake-area="false"]'), 'camera'), 'the full-page retake carries the capture icon');
	// The WCAG select was replaced by the Workbench's
	// accessible filter-plus-radiogroup picker (single select).
	check(obsWcagList.getAttribute('role') === 'radiogroup', 'the criterion picker is a radiogroup');
	const obsCount = obsWrap.querySelector('[data-obs-wcag-count="po-1"]');
	check(!!obsCount && (obsCount.textContent.match(/\d+/g) || []).join(',') === String(obsWcagList.querySelectorAll('input[type="radio"]').length), 'the count line reports the full criterion list when unfiltered');
	const firstRow = obsWcagList.querySelector('input[type="radio"][data-obs-wcag-radio="po-1"][value="1.1.1"]');
	const firstLabel = firstRow && firstRow.closest('label');
	check(!!firstLabel && /1\.1\.1 – Non-text Content/.test(firstLabel.textContent), 'a criterion row shows code – name without repeating the code');
	check(!obsWrap.querySelector('select[data-obs-wcag]'), 'the native WCAG select is gone');
	// The criterion picker is the suite's one picker: the Workbench's anatomy
	// and class names, with the row's name inside its label.
	{
		const picker = obsFilter && obsFilter.parentElement;
		check(!!picker && picker.classList.contains('picker') && obsFilter.classList.contains('picker-filter')
			&& !!picker.querySelector(`:scope > label.field-label[for="${obsFilter.id}"]`) && !!obsFilter.placeholder
			&& obsCount && obsCount.classList.contains('picker-count') && obsWcagList.classList.contains('picker-list')
			&& !!firstLabel && firstLabel.classList.contains('picker-option')
			&& /1\.1\.1 – Non-text Content/.test(firstLabel.querySelector('.picker-option-name')?.textContent || ''),
		'the criterion picker uses the shared picker anatomy: label, filter, count, list and picker rows');
	}
	// Follow-up wording for a hand-written observation is
	// written in the Workbench, so the write-up form has no recommendation field.
	check(!obsWrap.querySelector('[data-obs-reco]'), 'the observation write-up form carries no follow-up recommendation field');
	check(!/Follow-up recommendation/.test(obsWrap.textContent), 'the observation form offers no follow-up recommendation label');
	// The menu opens a finding directly. Older captures keep their forms.
	check(!document.getElementById('guided-observation-area-btn'), 'the observation-of-an-area button no longer exists');
	const logButton = document.getElementById('guided-log-btn');
	check(!!logButton && !!(logButton.compareDocumentPosition(obsWrap) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the walkthrough log sits above legacy write-ups');
	// Retake controls replace the stored screenshot in
	// place; the area retake asks the worker for an area-cropped capture.
	const obsDetails = obsWrap.querySelector('.guided-observation-item[data-obs-id="po-1"] details.guided-evidence');
	const retakeFull = obsDetails && obsDetails.querySelector('button[data-obs-retake="po-1"][data-obs-retake-area="false"]');
	const retakeArea = obsDetails && obsDetails.querySelector('button[data-obs-retake="po-1"][data-obs-retake-area="true"]');
	check(!!retakeFull && !!retakeArea, 'the screenshot section offers full-page and area retake controls');
	if (retakeArea) {
		sentMessages.length = 0;
		click(retakeArea);
		await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:observation-recapture' && m.id === 'po-1' && m.area === true), 'the area retake asks the worker for an area-cropped recapture');
	}
	// A successful recapture re-renders the form, so re-acquire the live nodes.
	const obsDesc2 = document.querySelector('textarea[data-obs-desc="po-1"]');
	const obsFilter2 = document.querySelector('input[data-obs-wcag-filter="po-1"]');
	const obsWcagList2 = document.querySelector('div[data-obs-wcag-list="po-1"]');
	const obsCount2 = document.querySelector('[data-obs-wcag-count="po-1"]');
	const obsLog2 = document.querySelector('button[data-obs-log="po-1"]');
	// The on-page card's presentation settings —
	// Minimal is the default detail level, and focus-follows is an explicit
	// opt-in (the settled outline-only walker rule stands until it is on).
	const cardStyleMinimal = document.querySelector('#settings-modal-overlay input[name="set-card-style"][value="minimal"]');
	const cardStyleFull = document.querySelector('#settings-modal-overlay input[name="set-card-style"][value="full"]');
	check(!!cardStyleMinimal && !!cardStyleFull && cardStyleMinimal.checked && !cardStyleFull.checked, 'the card detail setting exists and defaults to Minimal');
	if (cardStyleFull) {
		cardStyleFull.checked = true;
		change(cardStyleFull);
		await tick(); await tick();
		check(storageData.panelSettings.cardStyle === 'full', 'choosing Full persists in panelSettings.cardStyle');
		cardStyleMinimal.checked = true;
		change(cardStyleMinimal);
		await tick(); await tick();
	}
	const cardFocusSetting = document.querySelector('#settings-modal-overlay #set-card-focus');
	check(!!cardFocusSetting && !cardFocusSetting.checked, 'the focus-follows setting exists and defaults off');

	click(logButton);
	check(logButton.getAttribute('aria-expanded') === 'true' && document.activeElement === document.getElementById('guided-problem-btn'), 'the menu opens on the problem action');
	click(logButton);
	// Panel textareas grow to fit their content while
	// typing (jsdom has no layout, so scrollHeight is stubbed per element).
	Object.defineProperty(obsDesc2, 'scrollHeight', { value: 140 });
	obsDesc2.dispatchEvent(new window.Event('input', { bubbles: true }));
	await tick();
	check(obsDesc2.style.height === '142px', 'a fix-reco textarea autosizes to its content on input');
	// Logging with no criterion chosen is refused (the
	// picker starts unselected — no silent 1.1.1 default) and creates nothing.
	click(obsLog2);
	await tick(); await tick();
	check(document.getElementById('guided-stage-status').textContent.includes(copyText('guided.observation.chooseCriterion')), 'logging with no criterion chosen is refused with the error message');
	check(!(storageData.session.findings || []).some(f => f.source === 'observation'), 'a refused log creates no finding');
	check((storageData.session.parked || []).length === 1, 'the observation stays pending after a refused log');
	// Filter to "contrast": the list narrows and the count line updates.
	obsFilter2.value = 'contrast';
	obsFilter2.dispatchEvent(new window.Event('input', { bubbles: true }));
	await tick();
	const contrastRows = obsWcagList2.querySelectorAll('input[type="radio"][data-obs-wcag-radio="po-1"]');
	check(contrastRows.length > 0 && contrastRows.length < 10, 'typing a filter narrows the criterion list');
	check((obsCount2.textContent.match(/\d+/g) || []).join(',') === String(contrastRows.length), 'the count line updates to the filtered match count');
	// Choose 1.4.3, then log — the finding carries that criterion.
	const contrastRadio = obsWcagList2.querySelector('input[type="radio"][data-obs-wcag-radio="po-1"][value="1.4.3"]');
	check(!!contrastRadio, 'the filtered list includes 1.4.3 Contrast (Minimum)');
	contrastRadio.checked = true;
	change(contrastRadio);
	await tick();
	click(obsLog2);
	await tick(); await tick();
	const session = storageData.session;
	const logged = session.findings.find(f => f.source === 'observation');
	check(!!logged && logged.description === 'Logo contrast looks weak', 'logging the observation creates an observation-source finding');
	check(!!logged && logged.wcagCriteria && logged.wcagCriteria[0] && logged.wcagCriteria[0].wcag === '1.4.3', 'the logged finding carries the chosen 1.4.3 criterion');
	check(!!logged && !logged.recommendation, 'a hand-written observation exports with no Scanner-written recommendation');
	check(Array.isArray(session.parked) && session.parked.length === 0, 'the logged observation leaves the pending list');
	check(document.getElementById('guided-observations').hidden, 'the observations block hides once nothing is waiting');

	// 4. Manual checks surface on their mapped guided check.
	// Jump to the q-p1-alttext-exists check via the shared plan.
	const plan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(session) + ')');
	const checkIdx = plan.findIndex(step => step.kind === 'check' && step.questionId === 'q-p1-alttext-exists');
	check(checkIdx > -1, 'the seeded question appears in the guided plan');
	session.guided.planIndex = checkIdx;
	storageData.session = session;
	// Drive the panel to that step through a foreign storage write.
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, session, { rev: 'foreign-1' }) } }, 'local'));
	await tick(); await tick();
	// 4b. The element walker has a panel UI on element-tied check steps.
	// The verbs already run surface-agnostically in the worker, and the
	// on-page card carries them too — but the card is
	// switchable off and there are pages it cannot inject into, so the panel
	// carries the same moves and the walkthrough never depends on the card.
	const walkerStrip = document.querySelector('#guided-stage-card .guided-walker-strip');
	check(!!walkerStrip, 'an element-tied check shows the walker strip in the panel');
	const walkerVerbs = walkerStrip
		? Array.from(walkerStrip.querySelectorAll('button[data-guided-walker]')).map(b => b.dataset.guidedWalker)
		: [];
	['walker-advance', 'walker-prev', 'walker-next', 'walker-type', 'walker-focus'].forEach(verb => {
		check(walkerVerbs.includes(verb), `the panel walker strip offers ${verb}`);
	});
	check(!!walkerStrip && !!walkerStrip.querySelector('.guided-walker-line .hint-text')?.textContent.trim(),
		'the panel walker strip keeps the detection-honesty line');
	check(!!walkerStrip && !!walkerStrip.querySelector('.guided-walker-line') && !/\d/.test(walkerStrip.querySelector('.guided-walker-line').textContent),
		'an unstarted walker says so rather than claiming a position');
	// The verb travels to the worker on the same message the on-page card
	// sends — one walker implementation, two surfaces over it.
	sentMessages.length = 0;
	click(walkerStrip.querySelector('button[data-guided-walker="walker-next"]'));
	await tick(); await tick();
	const walkerMessage = sentMessages.find(m => m && m.type === 'guided:card-verb');
	check(!!walkerMessage && walkerMessage.verb === 'walker-next',
		'a panel walker button sends the shared card-verb message to the worker');

	/* 4c. The walker's code-only remainder. The walker can only visit
	   instances with a rendered box; the rest are named here with their
	   markup instead of being set aside. The snippets are page-controlled
	   input, so the load-bearing assertion below is that they render as text
	   and never as markup. */
	let codeOnlyRev = 0;
	async function rerenderGuidedStep() {
		codeOnlyRev += 1;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, session, { rev: `code-only-${codeOnlyRev}` }) } }, 'local'));
		await tick(); await tick(); await tick();
	}
	// A tab change is what invalidates the panel's per-page cache, so it is
	// also how this block moves between scripted responses.
	async function scriptCodeOnly(response) {
		stubCodeOnlyResponse = response;
		tabActivatedListeners.forEach(fn => fn({ tabId: 1, windowId: 1 }));
		await rerenderGuidedStep();
	}
	const codeOnlyDisclosure = () => document.querySelector('#guided-stage-card .guided-walker-strip .guided-code-only');
	// Synthetic markup, deliberately hostile: a page decides these bytes.
	const HOSTILE_SNIPPET = '<img alt="Specimen &amp; sample" src="specimen.png"><script>alert(1)</script>';
	await scriptCodeOnly({
		ok: true,
		instances: {
			images: {
				total: 2,
				items: [
					{ target: 'main > template > img', html: HOSTILE_SNIPPET },
					{ target: 'main > div > img', html: '<img alt="Second specimen" src="specimen-2.png">' },
				],
			},
			icons: { total: 0, items: [] },
		},
	});
	const lastCodeOnlyRequest = codeOnlyRequests[codeOnlyRequests.length - 1];
	check(!!lastCodeOnlyRequest && JSON.stringify(lastCodeOnlyRequest.typeIds) === JSON.stringify(['images', 'icons']),
		'the panel asks the worker for the code-only remainder of the check’s element types');
	const disclosure = codeOnlyDisclosure();
	check(!!disclosure, 'the walker strip carries the code-only disclosure');
	check(!!disclosure && disclosure.tagName === 'DETAILS' && disclosure.open === false,
		'the code-only listing is a disclosure, closed by default so the answer radios stay in view');
	const codeOnlySummary = disclosure && disclosure.querySelector('summary');
	check(!!codeOnlySummary && (codeOnlySummary.textContent.match(/\d+/g) || []).join(',') === '2',
		'the disclosure summary counts the remainder');
	const codeBlocks = disclosure ? Array.from(disclosure.querySelectorAll('li pre.code-block > code')) : [];
	check(codeBlocks.length === 2, 'each listed instance renders as a problem-code block');
	// The load-bearing security assertion: page markup is escaped into text
	// position, never injected.
	check(codeBlocks.length > 0 && codeBlocks[0].textContent.indexOf('<script>alert(1)</script>') !== -1,
		'a listed snippet keeps its markup as text');
	check(!!disclosure && disclosure.querySelector('script') === null && disclosure.querySelector('img') === null,
		'a listed snippet is never injected as markup');
	const firstName = disclosure && disclosure.querySelector('li > .announce-row');
	const firstSelector = disclosure && disclosure.querySelector('li > .element-selector');
	check(!!firstName && !!firstName.textContent.trim() && firstName.nextElementSibling === firstSelector && firstSelector.textContent === 'main > template > img',
		'each listed instance is named in words, then by its selector');
	// Panel-local render cache: a re-render of the same check on the same page
	// reuses the fetched list rather than firing a round trip per keypress.
	const requestsBeforeRerender = codeOnlyRequests.length;
	await rerenderGuidedStep();
	check(codeOnlyRequests.length === requestsBeforeRerender,
		'a re-render of the same check on the same page does not refetch the remainder');
	check(!!codeOnlyDisclosure(), 'the cached remainder still renders after a re-render');

	// The listing is capped; the true total is not.
	await scriptCodeOnly({
		ok: true,
		instances: {
			images: {
				total: 25,
				items: Array.from({ length: 20 }, (unused, i) => ({ target: `main > img:nth-of-type(${i + 1})`, html: `<img alt="Specimen ${i + 1}" src="specimen.png">` })),
			},
			icons: { total: 0, items: [] },
		},
	});
	check(codeOnlyRequests.length > requestsBeforeRerender, 'a tab change refetches the remainder');
	const cappedDisclosure = codeOnlyDisclosure();
	check(!!cappedDisclosure && Array.from(cappedDisclosure.querySelectorAll(':scope > p')).some(line => (line.textContent.match(/\d+/g) || []).join(',') === '5'),
		'a capped listing still names how many more are in the code');

	// Two element types with a remainder each: every group is named and the
	// summary counts them together.
	await scriptCodeOnly({
		ok: true,
		instances: {
			images: { total: 2, items: [{ target: 'main > img', html: '<img alt="Specimen" src="specimen.png">' }, { target: 'main > figure > img', html: '<img alt="Second specimen" src="specimen-2.png">' }] },
			icons: { total: 1, items: [{ target: 'main > button > svg', html: '<svg aria-label="Specimen icon"></svg>' }] },
		},
	});
	const multiDisclosure = codeOnlyDisclosure();
	check(!!multiDisclosure && (multiDisclosure.querySelector('summary').textContent.match(/\d+/g) || []).join(',') === '3',
		'the summary counts every element type’s remainder together');
	const groupHeadings = multiDisclosure ? Array.from(multiDisclosure.querySelectorAll('p.code-caption > strong')).map(el => el.textContent) : [];
	const elementTypeLabel = id => window.AuditQuestionBank.elementTypes.find(type => type.id === id).label;
	check(groupHeadings.length === 2
		&& groupHeadings[0].startsWith(elementTypeLabel('images')) && (groupHeadings[0].match(/\d+/g) || []).join(',') === '2'
		&& groupHeadings[1].startsWith(elementTypeLabel('icons')) && (groupHeadings[1].match(/\d+/g) || []).join(',') === '1',
		'each element type’s group is named with its own count');

	/* Capturing a listed instance. It has no box to point at, so the evidence
	   is the annotation card the page pins with the markup on it. The route is
	   the existing evidence capture, so the answer's one image is replaced
	   through the flow that already exists — nothing logs without the
	   auditor's action. */
	await scriptCodeOnly({
		ok: true,
		instances: {
			images: {
				total: 2,
				items: [
					{ target: 'main > template > img', html: HOSTILE_SNIPPET },
					{ target: 'main > div > img', html: '<img alt="Second specimen" src="specimen-2.png">' },
				],
			},
			icons: { total: 0, items: [] },
		},
	});
	const captureButtons = () => Array.from(document.querySelectorAll('#guided-stage-card .guided-code-only button[data-guided-code-capture]'));
	check(captureButtons().length === 2, 'every listed instance offers its own capture');
	check(captureButtons().every(btn => carriesIcon(btn, 'camera')),
		'the code capture reads as a capture, on the same icon family as every other one');
	check(captureButtons().map(btn => btn.dataset.codeIndex).join(',') === '0,1',
		'each capture carries the index of the instance it captures');
	const capturesBefore = codeCaptureRequests.length;
	captureButtons()[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	await tick(); await tick(); await tick();
	const codeCapture = codeCaptureRequests[codeCaptureRequests.length - 1];
	check(codeCaptureRequests.length === capturesBefore + 1
		&& !!codeCapture && codeCapture.codeInstance.typeId === 'images' && codeCapture.codeInstance.index === 1,
		'a capture names the element type and the instance index, never the snippet');
	check(!!codeCapture && codeCapture.area !== true, 'a code capture is not an area capture');

	// The page moved on since the list was fetched: the auditor is told, and
	// the list is read again rather than left describing a removed element.
	stubCodeCaptureResponse = { ok: false, stale: true, error: 'That element is no longer in the page code. The list has been refreshed.' };
	const listingsBeforeStale = codeOnlyRequests.length;
	captureButtons()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	await tick(); await tick(); await tick();
	check(/no longer in the page code/.test(document.querySelector('#guided-stage-status').textContent),
		'a stale capture says what happened and what was done about it');
	check(codeOnlyRequests.length > listingsBeforeStale, 'a stale capture reads the remainder again');
	check(captureButtons().every(btn => btn.disabled === false),
		'a refused capture leaves its button usable');
	stubCodeCaptureResponse = { ok: true, text: 'Evidence captured for: a stub check.' };

	// Nothing in the code: no disclosure at all.
	await scriptCodeOnly({ ok: true, instances: { images: { total: 0, items: [] }, icons: { total: 0, items: [] } } });
	check(!codeOnlyDisclosure(), 'a check with nothing in the code shows no disclosure');
	// A refused or unreachable page stays silent — the walker strip already
	// carries the detection-honesty line.
	await scriptCodeOnly({ ok: false, error: 'stubbed' });
	check(!codeOnlyDisclosure() && !!document.querySelector('#guided-stage-card .guided-walker-strip'),
		'a failed listing leaves the walker strip intact and says nothing');
	// A check with no element types to walk shows no strip at all.
	const genericIdx = plan.findIndex(step => step.kind === 'check'
		&& window.eval(`ScannerGuided.walkerTypesForQuestion(${JSON.stringify(step.questionId)}).length`) === 0);
	check(genericIdx > -1, 'the plan has a check with no element types to walk');
	if (genericIdx > -1) {
		const beforeIdx = session.guided.planIndex;
		session.guided.planIndex = genericIdx;
		storageData.session = session;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, session, { rev: 'foreign-walker' }) } }, 'local'));
		await tick(); await tick();
		check(!document.querySelector('#guided-stage-card .guided-walker-strip'),
			'a check with nothing to walk shows no walker strip');
		check(!document.querySelector('#guided-stage-card .guided-code-only'),
			'a check with nothing to walk shows no code-only disclosure either');
		session.guided.planIndex = beforeIdx;
		storageData.session = session;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, session, { rev: 'foreign-walker-back' }) } }, 'local'));
		await tick(); await tick();
	}

	// Listing the remainder needs the scan bundle on the page, so AT-safe mode
	// never even asks: the page belongs to the assistive technology.
	{
		session.guided.atSafe = true;
		storageData.session = session;
		const requestsBeforeAtSafe = codeOnlyRequests.length;
		tabActivatedListeners.forEach(fn => fn({ tabId: 1, windowId: 1 }));
		await rerenderGuidedStep();
		check(codeOnlyRequests.length === requestsBeforeAtSafe,
			'AT-safe mode never asks the page for the code-only remainder');
		check(!codeOnlyDisclosure(), 'AT-safe mode renders no code-only disclosure');
		delete session.guided.atSafe;
		storageData.session = session;
		await rerenderGuidedStep();
	}

	/* The guided block names each item's page from the finding's own
	   pageUrl and pageTitle, lists its elements (three, then Show more) with
	   a Focus action and the scan's evidence on each, and shows How to check
	   once per rule. */
	{
		const guidedSession = storageData.session;
		const button = (label, name) => `<button aria-label="${name}">${label}</button>`;
		const occurrencesOf = prefix => ['Send', 'Print', 'Share', 'Save', 'Close'].map((label, i) => ({
			target: `#${prefix}-${i}`, html: button(label, `${label} this form ${i}`),
		}));
		const injected = [
			{ id: 'nr-lin-a', status: 'needsReview', ruleId: 'label-content-name-mismatch', description: 'Visible label not in the accessible name.',
				checkGuidance: 'Read the visible label. Confirm the name contains it.', workbenchQuestions: ['q-p1-alttext-exists'],
				pageUrl: 'https://other.test/contact', pageTitle: 'Contact us', occurrences: occurrencesOf('a'), wcagCriteria: [{ wcag: '2.5.3', wcagText: 'Label in Name' }] },
			{ id: 'nr-lin-b', status: 'needsReview', ruleId: 'label-content-name-mismatch', description: 'Visible label not in the accessible name.',
				checkGuidance: 'Read the visible label. Confirm the name contains it.', workbenchQuestions: ['q-p1-alttext-exists'],
				pageUrl: 'https://other.test/help', occurrences: occurrencesOf('b').slice(0, 1), wcagCriteria: [{ wcag: '2.5.3', wcagText: 'Label in Name' }] },
		];
		guidedSession.findings = guidedSession.findings.concat(injected);
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, guidedSession, { rev: 'foreign-guided-elements-1' }) } }, 'local'));
		await tick(); await tick();
		const item = document.querySelector('#guided-stage-card .guided-manual-check[data-finding-id="nr-lin-a"]');
		const second = document.querySelector('#guided-stage-card .guided-manual-check[data-finding-id="nr-lin-b"]');
		check(!!item && /Contact us/.test(item.querySelector('.guided-manual-check-page')?.textContent || ''),
			'a finding with only pageUrl and pageTitle names its page in the guided block');
		check(!!second && /https:\/\/other\.test\/help/.test(second.querySelector('.guided-manual-check-page')?.textContent || ''),
			'a finding with only a pageUrl names that address');
		if (item) {
			check(item.querySelector('.guided-manual-check-count')?.textContent === copyText('review.guided.elements', { count: 5 }), 'the item counts its elements');
			const rows = Array.from(item.querySelectorAll('li.guided-manual-check-element'));
			check(rows.length === 5 && rows.filter(li => !li.hidden).length === 3, 'the first three elements show and the rest wait behind Show more');
			const firstLabel = rows[0].querySelector('.guided-manual-check-element-label').textContent;
			check(firstLabel.toLowerCase().startsWith(window.ScannerHelpers.controlRoleLabel({ tag: 'button' }))
				&& firstLabel.includes('Send this form 0') && !firstLabel.includes(occurrencesOf('a')[0].target)
				&& rows[0].querySelector('code').textContent === occurrencesOf('a')[0].target,
				`each element is named (${rows[0].querySelector('.guided-manual-check-element-label').textContent})`);
			check(rows[0].querySelector('.guided-manual-check-evidence')?.textContent === window.ScannerContent.text('review.evidence.labelInName', { visible: 'Send', name: 'Send this form 0' }),
				'label in name shows the visible text beside the accessible name');
			const focusIds = rows.map(li => li.querySelector('button[data-act="focus-occurrence"]')?.dataset.occurrenceId || '');
			check(focusIds.every(Boolean) && new Set(focusIds).size === 5, 'every element has its own Focus action');
			const describedBy = rows[1].querySelector('button[data-act="focus-occurrence"]').getAttribute('aria-describedby');
			check(document.getElementById(describedBy) === rows[1].querySelector('.guided-manual-check-element-label'), 'each Focus action is described by its element');
			const more = item.querySelector('button[data-guided-elements-more]');
			check(!!more && more.textContent === copyText('review.guided.moreElements', { count: 2 }) && more.getAttribute('aria-expanded') === 'false', 'Show more names how many elements it reveals');
			click(more);
			await tick();
			check(rows.every(li => !li.hidden) && more.getAttribute('aria-expanded') === 'true' && more.textContent === copyText('review.guided.fewerElements'), 'Show more reveals every element');
			check(!!item.querySelector('button[data-act="open-page"]'), 'an item on another page offers Open page');
			sentMessages.length = 0;
			click(rows[4].querySelector('button[data-act="focus-occurrence"]'));
			await tick(); await tick();
			check(!sentMessages.some(m => m && m.type === 'scanner:helper-run')
				&& item.querySelector('[data-role="card-status"]').textContent === copyText('review.guided.focusOtherPage'),
				'Focus on another page says to open the page first, beside the item');
			check(!!item.querySelector('.check-guidance') && !second.querySelector('.check-guidance'), 'How to check shows once per rule');
		}
		guidedSession.findings = guidedSession.findings.filter(f => !injected.some(x => x.id === f.id));
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, guidedSession, { rev: 'foreign-guided-elements-2' }) } }, 'local'));
		await tick(); await tick();
	}

	const manualBlock = document.querySelector('#guided-stage-card .guided-manual-checks');
	check(!!manualBlock, 'the mapped guided check shows the manual-checks block');
	check(!!manualBlock && matchesCopy(manualBlock.querySelector('summary .guided-summary-note')?.textContent, 'guided.suggested.count', { total: ANY_VALUE, left: ANY_VALUE }), 'the block carries the detected-automatically label');
	const guidedRadio = manualBlock && manualBlock.querySelector('input[name="gres-q-p1-alttext-exists-nr-1"][value="no-issue"]');
	check(!!guidedRadio, 'the manual check offers its resolution radios on the guided card');
	// The Outcome control is the shared answer group the guided question
	// cards use (a plain fieldset/legend wrapping an .answer-group of
	// .answer-option labels – no boxed review-resolution chrome), and the
	// radio labels are shortened (the export consequence lives in the status
	// line, not in a label).
	const outcomeFieldset = manualBlock && manualBlock.querySelector('fieldset.guided-manual-check-outcome');
	check(!!outcomeFieldset && !!outcomeFieldset.querySelector('legend'), 'the outcome control is a plain fieldset/legend, not the boxed review-resolution');
	check(!manualBlock.querySelector('fieldset.review-resolution'), 'the guided manual check drops the Scanning-view boxed chrome');
	check(!!outcomeFieldset && !!outcomeFieldset.querySelector('.answer-group .answer-option input[type="radio"]'), 'the outcome radios use the shared answer group');
	const manualLabel = guidedRadio && guidedRadio.closest('label');
	const findingLabel = manualBlock && manualBlock.querySelector('input[value="finding"]') && manualBlock.querySelector('input[value="finding"]').closest('label');
	const naLabelEl = manualBlock && manualBlock.querySelector('input[value="manual"]') && manualBlock.querySelector('input[value="manual"]').closest('label');
	check(!!naLabelEl && naLabelEl.textContent.trim() === copyText('review.outcome.manualShort'), 'the manual-check label is the shortened "Check manually"');
	check(!!findingLabel && findingLabel.textContent.trim() === copyText('review.outcome.finding'), 'the confirmed label reads "Confirmed – log as a finding"');
	check(!!manualLabel && manualLabel.textContent.trim() === copyText('review.outcome.noIssue'), 'the no-issue label reads "Checked – no issue"');
	check(!/exported as a Workbench reminder/.test(manualBlock.textContent), 'the export consequence is not repeated inside a radio label');
	check(matchesCopy(manualBlock.querySelector('summary .guided-summary-note')?.textContent, 'guided.suggested.count', { total: ANY_VALUE, left: ANY_VALUE }), 'the protected detected-automatically label stays verbatim');


	// Confirming a review item as a finding captures
	// its evidence screenshot automatically when the page is the current tab
	// (the stub refuses, and the failure is recorded honestly).
	const confirmRadio = manualBlock && manualBlock.querySelector('input[name="gres-q-p1-alttext-exists-nr-1"][value="finding"]');
	check(!!confirmRadio, 'the manual check offers the confirmed-finding radio');
	if (confirmRadio) {
		sentMessages.length = 0;
		confirmRadio.checked = true;
		change(confirmRadio);
		await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:recapture' && m.findingId === 'nr-1'), 'confirming a finding asks the worker to capture its screenshot');
		const nr1 = storageData.session.findings.find(f => f.id === 'nr-1');
		check(!!nr1.screenshotError, 'a refused capture is recorded on the finding');
		const statusLine = manualBlock.querySelector('[data-role="review-status"]');
		check(!!statusLine && statusLine.textContent.includes(copyText('screenshot.captureFailed')) && statusLine.textContent.includes(copyText('screenshot.retry')), 'the card status reports the explicit failed state with a retry route');
	}

	if (guidedRadio) {
		guidedRadio.checked = true;
		change(guidedRadio);
		await tick(); await tick();
		check(storageData.session.findings.find(f => f.id === 'nr-1').resolution.outcome === 'no-issue', 'resolving on the guided card stores the outcome on the finding');
	}

	// The same eyedropper route from a guided manual-check block. Guided
	// data-act buttons ride the finding-action dispatcher, and the step uses
	// the eyedropper, so it opens inside the step with a Hide control.
	{
		const guidedSession = storageData.session;
		const contrastItem = guidedSession.findings.find(f => f.id === 'nr-contrast');
		const restoreQuestions = contrastItem.workbenchQuestions.slice();
		contrastItem.workbenchQuestions = ['q-p1-alttext-exists'];
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, guidedSession, { rev: 'foreign-eyedrop-1' }) } }, 'local'));
		await tick(); await tick();
		const guidedContrast = document.querySelector('#guided-stage-card .guided-manual-check[data-finding-id="nr-contrast"]');
		check(!!guidedContrast, 'a colour-contrast check renders in the guided manual-check block');
		const guidedEyedrop = guidedContrast && guidedContrast.querySelector('button[data-act="open-eyedropper"]');
		check(!!guidedEyedrop, 'the guided manual-check block offers the eyedropper route');
		if (guidedEyedrop) {
			const eyedropperHelperCard = document.getElementById('helper-contrastEyedropper');
			eyedropperHelperCard.open = false;
			click(guidedEyedrop);
			await tick(); await tick();
			const toolSlot = document.querySelector('#guided-stage-card [data-guided-tool-slot]');
			check(document.getElementById('tool-view').hidden && !!toolSlot && toolSlot.contains(eyedropperHelperCard),
				'the guided eyedropper route opens the helper card inside the step');
			check(eyedropperHelperCard.open && !!toolSlot && document.activeElement === toolSlot.querySelector('.guided-tool-heading'),
				'the guided eyedropper route opens the helper card and focuses its heading in the step');
			click(document.querySelector('#guided-stage-card button[data-guided-tool-hide]'));
			await tick(); await tick();
			check(!document.getElementById('view-guided').hidden && !eyedropperHelperCard.open
				&& document.getElementById('helpers-list').contains(eyedropperHelperCard),
				'Hide on a tool opened in a step leaves the walkthrough shown and folds the card back home');
		}
		contrastItem.workbenchQuestions = restoreQuestions;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, guidedSession, { rev: 'foreign-eyedrop-2' }) } }, 'local'));
		click(guidedTab);
		await tick(); await tick();
	}

	// Question pack awareness for an export without pack documents: a stored
	// pack summary from the Workbench audit JSON puts a loud warning above the guided
	// flow and flags the removed check's own card, so surveyors know not
	// to answer it while the Scanner still runs the standard bank. The
	// panel is still on the q-p1-alttext-exists check from the blocks
	// above; the live session is storageData.session.
	const packSession = storageData.session;
	packSession.questionPackSummary = {
		packs: [{ layer: 'organisation', id: 'example-organisation', version: 2, operationCount: 3 }],
		removedQuestionIds: ['q-p1-alttext-exists'],
		addedQuestionIds: [],
		rewordedQuestionIds: [],
	};
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, packSession, { rev: 'foreign-pack-1' }) } }, 'local'));
	await tick(); await tick();
	const packWarning = document.getElementById('guided-pack-warning');
	check(!!packWarning && !packWarning.hidden, 'a stored pack summary shows the guided pack warning');
	check(!!packWarning && packWarning.textContent.includes('example-organisation') && (packWarning.textContent.match(/\d+/g) || []).includes('2'), 'the warning names the pack and its version');
	check(!!packWarning && packWarning.textContent.includes(window.eval("ScannerGuided.questionById('q-p1-alttext-exists').config.text")), 'the warning lists the removed check by its full text');
	const removedCardNote = document.querySelector('#guided-q-q-p1-alttext-exists .guided-pack-removed-note');
	check(!!removedCardNote && removedCardNote.textContent === copyText('pack.check.removed'), 'the removed check\'s own card carries the leave-unanswered note');
	delete packSession.questionPackSummary;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, packSession, { rev: 'foreign-pack-2' }) } }, 'local'));
	await tick(); await tick();
	check(document.getElementById('guided-pack-warning').hidden, 'clearing the summary hides the warning again');

	// Full composition: when the stored session
	// carries the pack documents themselves, the panel composes them —
	// the removed check leaves the guided plan entirely and the warning
	// becomes a calm applied note instead of a danger box.
	packSession.questionPackSummary = {
		packs: [{ layer: 'organisation', id: 'example-organisation', version: 2, operationCount: 1 }],
		removedQuestionIds: ['q-p1-alttext-exists'],
		addedQuestionIds: [],
		rewordedQuestionIds: [],
	};
	packSession.questionPackDocuments = [{
		schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-organisation', version: 2,
		operations: [{ op: 'remove', questionId: 'q-p1-alttext-exists' }],
	}];
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, packSession, { rev: 'foreign-pack-3' }) } }, 'local'));
	await tick(); await tick();
	const composedBox = document.getElementById('guided-pack-warning');
	check(!!composedBox && !composedBox.hidden && composedBox.classList.contains('is-composed')
		&& matchesCopy(composedBox.textContent, 'pack.guided.composed', { pack: ANY_VALUE }) && composedBox.textContent.includes('example-organisation'),
		'composed pack documents show the calm applied note');
	check(!/leave them unanswered/.test(composedBox.textContent), 'the composed note is not the interim warning');
	const composedPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(packSession) + ')');
	check(!composedPlan.some(step => step.questionId === 'q-p1-alttext-exists'),
		'the composed guided plan omits the removed check entirely');
	delete packSession.questionPackSummary;
	delete packSession.questionPackDocuments;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, packSession, { rev: 'foreign-pack-4' }) } }, 'local'));
	await tick(); await tick();
	check(document.getElementById('guided-pack-warning').hidden
		&& window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(packSession) + ')').some(step => step.questionId === 'q-p1-alttext-exists'),
		'clearing the documents restores the standard flow and hides the note');

	// Importing a pack in Settings: the panel composes the chosen document
	// before it stores anything, the block names the pack it is running, and
	// removing it hands the shipped question set back.
	// (extension/tests/smoke_scanner_pack_import.js carries the seam itself.)
	{
		const PANEL_PACK_TEXT = 'Do all images carry a text alternative that matches the page copy?';
		const packDocument = {
			schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-company', version: 3,
			operations: [{ op: 'reword', questionId: 'q-p1-alttext-exists', text: PANEL_PACK_TEXT }],
		};
		const chooseFile = async text => {
			const input = document.getElementById('question-pack-input');
			Object.defineProperty(input, 'files', {
				value: [new window.File([text], 'pack.json', { type: 'application/json' })],
				configurable: true,
			});
			change(input);
			await tick(); await tick();
		};
		click(document.getElementById('settings-btn'));
		await tick();
		const packBox = document.getElementById('question-pack-state');
		check(!!packBox && packBox.textContent.includes(copyText('pack.panel.none')),
			'Settings says no question pack is loaded before an import');
		check(document.getElementById('question-pack-remove-btn').hidden,
			'the remove control is hidden while no pack is loaded');
		check(document.getElementById('question-pack-import-btn').classList.contains('btn-primary')
			&& document.getElementById('question-pack-import-btn').textContent.includes(copyText('pack.panel.import')),
			'with no pack loaded, importing one is the page\'s primary action');

		await chooseFile(JSON.stringify(packDocument));
		check(!!storageData.questionPack && storageData.questionPack.id === 'example-company',
			'a valid pack is stored under its own storage key');
		check(packBox.textContent.includes(window.ScannerContent.text('pack.versionName', { pack: 'example-company', version: 3 })) && (packBox.querySelector('.pack-card-meta')?.textContent.match(/\d+/g) || []).join(',') === '1,1',
			'the block names the pack, its version and its operation counts');
		check(document.getElementById('question-pack-set-aside').hidden,
			'a pack that removes no tool\'s checks shows no set-aside line');
		check(document.getElementById('question-pack-import-btn').classList.contains('btn-secondary')
			&& document.getElementById('question-pack-import-btn').textContent.includes(copyText('pack.panel.replaceQuestion')),
			'with a pack loaded, importing is a secondary way to replace it');
		check(!document.getElementById('question-pack-remove-btn').hidden,
			'the remove control appears once a pack is loaded');
		check(window.eval("ScannerGuided.questionById('q-p1-alttext-exists').config.text") === PANEL_PACK_TEXT,
			'the guided flow runs the organisation\'s wording');

		// The AI group beside it: off until an address, a model and a key are
		// set, every feature rendered from the shared manifest with what it
		// would send named in plain words.
		const aiBox = document.getElementById('ai-state');
		check(!!aiBox && aiBox.textContent.includes(copyText('ai.panel.none')),
			'Settings says AI assistance is not set up before anything is entered');
		const removeAi = document.getElementById('ai-remove-btn');
		check(!removeAi.hidden && removeAi.getAttribute('aria-disabled') === 'true',
			'the AI remove control is unavailable while nothing is stored');
		const aiFeatures = Array.from(document.querySelectorAll('#ai-feature-list .ai-feature-toggle'));
		const FettleAiModule = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
		check(aiFeatures.length === FettleAiModule.featuresForProduct('scanner').length,
			'every Scanner feature in the manifest is offered as its own switch');
		check(FettleAiModule.AI_FEATURES.filter(entry => !entry.built)
				.every(entry => !document.querySelector(`#ai-feature-list [data-feature="${entry.id}"], #ai-feature-list .ai-feature-toggle[value="${entry.id}"]`)),
			'a feature the manifest marks unbuilt has no row in Settings');
		check(aiFeatures.every(box => box.checked === (box.value === 'scanner-testing-coach')),
			'no AI feature starts switched on except the coach pass, which starts on with the coach');
		// The features come in three groups, each behind its own disclosure:
		// the wording features, the page checks, and the Testing coach with
		// its one switch, off until the auditor turns it on, its grounding
		// choice, and the coach pass beneath.
		const scannerFeatures = FettleAiModule.featuresForProduct('scanner');
		const familyIds = family => (family === 'checks'
			? scannerFeatures.filter(entry => entry.family === 'coach' && entry.id !== 'scanner-testing-coach')
			: family === 'coach' ? scannerFeatures.filter(entry => entry.id === 'scanner-testing-coach')
				: scannerFeatures.filter(entry => entry.family === family)).map(entry => entry.id);
		const rowsIn = family => Array.from(document.querySelectorAll(`#ai-feature-list .ai-family[data-family="${family}"] .ai-feature-toggle`));
		check(JSON.stringify(rowsIn('writing').map(box => box.value)) === JSON.stringify(familyIds('writing'))
			&& JSON.stringify(rowsIn('checks').map(box => box.value)) === JSON.stringify(familyIds('checks'))
			&& JSON.stringify(rowsIn('coach').map(box => box.value)) === JSON.stringify(['scanner-testing-coach']),
			'each AI feature sits under its own group heading, the page checks apart from the Testing coach');
		check(document.querySelector('.ai-family[data-family="checks"] > h3').textContent.includes(copyText('ai.panel.checks.heading'))
			&& document.getElementById('ai-checks-count').textContent === copyText('ai.panel.count', { on: 0, total: familyIds('checks').length })
			&& rowsIn('checks').every(box => !box.disabled),
			'the Page checks group is named, counts its checks on and each check is usable with the coach off');
		check(document.querySelector('.ai-family[data-family="writing"] > h3').textContent.includes(copyText('ai.panel.writing.heading'))
			&& document.getElementById('ai-writing-count').textContent === copyText('ai.panel.count', { on: 0, total: familyIds('writing').length }),
			'the Writing help group is named and counts its features on');
		check(document.querySelector('.ai-family[data-family="coach"] > h3').textContent.includes(copyText('ai.panel.coach.heading'))
			&& document.getElementById('ai-coach-count').textContent === copyText('ai.panel.coach.off'),
			'the Testing coach group is named, marked experimental and counted as off');
		const coachSwitch = document.getElementById('ai-coach');
		check(!!coachSwitch && coachSwitch.checked === false
			&& coachSwitch.closest('label').textContent.trim() === copyText('ai.panel.coach.label')
			&& coachSwitch.getAttribute('role') === 'switch',
			'the Testing coach has one switch, off until the auditor turns it on');
		check(rowsIn('coach').every(box => box.disabled && box.getAttribute('aria-describedby') === 'ai-coach-rows-off')
			&& document.getElementById('ai-coach-rows-off').hidden === false
			&& document.getElementById('ai-coach-rows-off').textContent === copyText('ai.panel.coach.rowsOff')
			&& rowsIn('writing').every(box => !box.disabled),
			'with the coach off its features are disabled and say how to use them; Writing help is not');
		const groundingRadios = Array.from(document.querySelectorAll('#ai-feature-list .ai-family[data-family="coach"] input[type="radio"]'));
		check(groundingRadios.length === 3 && groundingRadios.every(radio => radio.name === 'ai-coach-grounding' && !radio.disabled)
			&& groundingRadios.map(radio => radio.value).join(',') === 'wcag-sources,curated,model'
			&& groundingRadios.find(radio => radio.checked).value === 'wcag-sources'
			&& document.getElementById('ai-coach-grounding-wcag-sources').closest('label').textContent.includes(copyText('ai.panel.coach.grounding.wcagSources')),
			'the coach group offers the three groundings, the WCAG 2.2 sources selected');
		check(Array.from(document.querySelectorAll('#ai-feature-list .ai-family[data-family="coach"] input'))
				.every(input => input.id === 'ai-coach' || input.name === 'ai-coach-grounding' || input.classList.contains('ai-coach-toggle') || input.classList.contains('ai-coach-option') || input.classList.contains('ai-coach-model')),
			'the coach group holds its switch, its grounding and the coach pass');
		check(['ai-pixels', 'ai-vision-cap', 'ai-vision-auto'].every(id => document.querySelector('#ai-feature-list .ai-family[data-family="checks"]').contains(document.getElementById(id))),
			'the image reading and its settings sit under Page checks');
		const visionRow = document.querySelector('#ai-feature-list [data-feature="alt-text-vision-check"]')
			|| (document.querySelector('#ai-feature-list .ai-feature-toggle[value="alt-text-vision-check"]') || { closest: () => null }).closest('.ai-feature-row, li, div');
		const pixelsSwitch = document.getElementById('ai-pixels');
		const visionCap = document.getElementById('ai-vision-cap');
		check(!!pixelsSwitch && pixelsSwitch.checked === false && !!visionRow && visionRow.contains(pixelsSwitch)
			&& !!visionCap && visionCap.value === '10' && visionCap.max === '25' && visionRow.contains(visionCap),
			'the image reading asks for its own consent to send images, off, and its audit allowance in its own row');
		const visionAuto = document.getElementById('ai-vision-auto');
		const visionAutoHint = () => document.getElementById(visionAuto.getAttribute('aria-describedby')).textContent;
		check(!!visionAuto && visionRow.contains(visionAuto) && visionAuto.checked === false && visionAuto.disabled === true
			&& visionAuto.closest('label').textContent.trim() === copyText('ai.panel.vision.autoLabel')
			&& visionAutoHint() === copyText('ai.panel.vision.autoNeedsPixels'),
			'reading images after each scan is off, in the image reading\'s row, and says the consent to send images comes first');
		pixelsSwitch.checked = true;
		pixelsSwitch.dispatchEvent(new window.Event('change', { bubbles: true }));
		check(visionAuto.disabled === true && visionAutoHint() === copyText('ai.panel.vision.autoNeedsService'),
			'with the consent ticked and no service, the setting stays unavailable and asks for the service');
		pixelsSwitch.checked = false;
		pixelsSwitch.dispatchEvent(new window.Event('change', { bubbles: true }));

		// The reading after a scan reports on its own line under the scan's
		// status: its start, each image, a Stop button while it runs, and an
		// end that names what happened and what to do next.
		{
			const autoLine = document.getElementById('ai-vision-auto-status');
			const autoStop = document.getElementById('ai-vision-auto-stop');
			const send = message => runtimeListeners.forEach(fn => fn(message));
			check(!!autoLine && autoLine.getAttribute('role') === 'status' && autoLine.textContent === '' && !!autoStop && autoStop.hidden === true
				&& autoStop.textContent === copyText('ai.vision.cancel'),
				'the after-scan reading has its own quiet status line and a hidden Stop button');
			send({ type: 'scanner:ai-vision-auto', phase: 'start', pageKey: 'https://example.test/' });
			check(autoLine.textContent === copyText('ai.vision.auto.started') && autoStop.hidden === false,
				'the line says the reading has started and Stop is offered');
			send({ type: 'scanner:ai-vision-progress', done: 1, total: 3, auto: true });
			check(autoLine.textContent === copyText('ai.vision.auto.progress', { current: 2, total: 3 }),
				'the line counts the images as they are read');
			const before = sentMessages.length;
			autoStop.focus();
			click(autoStop);
			await tick();
			const cancels = () => sentMessages.slice(before).filter(message => message && message.type === 'scanner:ai-vision-cancel').length;
			check(cancels() === 1 && autoLine.textContent === copyText('ai.vision.stopping'),
				'Stop asks the worker to end the reading after the image in hand');
			check(autoStop.getAttribute('aria-disabled') === 'true' && autoStop.disabled === false && document.activeElement === autoStop,
				'while the reading stops, Stop is marked unavailable and keeps focus');
			send({ type: 'scanner:ai-vision-progress', done: 2, total: 3, auto: true });
			check(autoLine.textContent === copyText('ai.vision.stopping'),
				'a progress report after Stop leaves “Stopping…” on the line');
			click(autoStop);
			await tick();
			check(cancels() === 1 && autoLine.textContent === copyText('ai.vision.stopping'),
				'a second press on the unavailable Stop asks for nothing more');
			send({ type: 'scanner:ai-vision-auto', phase: 'done', pageKey: 'https://example.test/',
				response: { ok: true, added: 1, askedCount: 2, unread: 0, cancelled: false, moved: false, skipped: 3, remaining: 0, cap: 10, readings: [] } });
			check(autoStop.hidden === true
				&& autoLine.textContent.startsWith(copyText('ai.vision.auto.done', { outcome: '' }))
				&& autoLine.textContent.includes(copyText('ai.vision.addedOne'))
				&& autoLine.textContent.includes(copyText('ai.vision.capLeft', { count: 3, cap: 10 })),
				'at the end the line names the review items and, with the allowance spent, how to read the rest');
			check(!autoStop.hasAttribute('aria-disabled') && document.activeElement !== autoStop && document.activeElement !== document.body,
				'at the end Stop is hidden and available again, and focus has moved on from it');
			send({ type: 'scanner:ai-vision-auto', phase: 'start', pageKey: 'https://example.test/' });
			send({ type: 'scanner:ai-vision-progress', done: 0, total: 2, auto: true });
			check(autoLine.textContent === copyText('ai.vision.auto.progress', { current: 1, total: 2 }) && !autoStop.hasAttribute('aria-disabled'),
				'the next reading counts its images again');
			send({ type: 'scanner:ai-vision-auto', phase: 'done', pageKey: 'https://example.test/',
				response: { ok: true, added: 0, askedCount: 2, unread: 0, cancelled: false, moved: false, skipped: 0, remaining: 6, cap: 10, readings: [] } });
			send({ type: 'scanner:ai-vision-auto', phase: 'done', pageKey: 'https://example.test/', response: { ok: false, reason: 'cap-reached', cap: 10 } });
			check(autoLine.textContent.includes(copyText('ai.run.capReached', { cap: 10 })) && autoLine.classList.contains('is-error'),
				'a reading refused at the allowance says so and how to raise it');
			send({ type: 'scanner:ai-vision-auto', phase: 'done', pageKey: 'https://example.test/', response: { ok: false, reason: 'no-evidence' } });
			check(autoLine.textContent.includes(copyText('ai.vision.auto.noImages')),
				'a page with no images to read says so');
			autoLine.textContent = '';
			autoLine.classList.remove('is-error');
		}
		check(document.getElementById('ai-feature-list').textContent.includes(copyText('ai.panel.field.textRuns')),
			'each feature names what it would send in plain words');
		check(document.getElementById('ai-feature-list').textContent.includes(copyText('ai.panel.sendsToUnset')),
			'with no address set the panel says where nothing is going yet');
		check(document.getElementById('ai-zero-retention').checked === true,
			'the zero-retention switch is on before anything is stored');
		check(document.getElementById('ai-zero-retention').closest('.ai-advanced').hidden
			&& document.getElementById('ai-zero-retention').labels[0].textContent.trim(),
			'the retention choice is labelled and sits under Advanced');

		const allButton = document.getElementById('ai-all-on-btn');
		check(!document.getElementById('ai-enabled') && allButton.dataset.turns === 'on',
			'there is no separate AI assistance switch, and the one button turns features on while nothing is on');
		document.getElementById('ai-base-url').value = 'https://ai.example.test/api/v1';
		document.getElementById('ai-model').value = 'example-text-model';
		document.getElementById('ai-key').value = 'sk-not-a-real-key-0000';
		document.querySelector('#ai-feature-list .ai-feature-toggle[value="scanner-prose-draft"]').checked = true;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(!!storageData.aiConfig && storageData.aiConfig.baseUrl === 'https://ai.example.test/api/v1'
			&& storageData.aiConfig.features['scanner-prose-draft'] === true && storageData.aiConfig.enabled === true,
			'saved AI settings are stored under their own storage key, AI assistance on with a feature on');
		check(allButton.dataset.turns === 'on' && allButton.textContent === allButton.dataset.labelOn,
			'with only some features on, the button still turns the rest on');
		check(!('coach' in storageData.aiConfig) && !('coachGrounding' in storageData.aiConfig),
			'saving with the coach untouched leaves the coach question unanswered');
		check(storageData.aiConfig.features['language-of-parts'] !== true,
			'a page check never switched on is not stored on');
		check(!('visionAutoRead' in storageData.aiConfig),
			'reading images after each scan is not stored until the auditor turns it on');

		// The after-scan reading becomes usable with the consent and a
		// complete service, and is stored with the other AI settings.
		{
			const pixels = document.getElementById('ai-pixels');
			pixels.checked = true;
			pixels.dispatchEvent(new window.Event('change', { bubbles: true }));
			const auto = document.getElementById('ai-vision-auto');
			// Settings is open over the walkthrough here, so the line names
			// where the suggested checks wait in that view.
			check(auto.disabled === false && storageData.panelSettings.panelView === 'guided'
				&& document.getElementById('ai-vision-auto-hint').textContent === copyText('ai.panel.vision.autoHintGuided'),
				'with the consent and a service the after-scan setting is usable and says what it does, worded for the view it opened over');
			auto.checked = true;
			click(document.getElementById('ai-save-btn'));
			await tick(); await tick();
			check(storageData.aiConfig.visionAutoRead === true && storageData.aiConfig.pixelsEnabled === true
				&& document.getElementById('ai-vision-auto').checked === true,
				'the after-scan setting is saved with the AI settings and drawn ticked again');
			const again = document.getElementById('ai-pixels');
			again.checked = false;
			again.dispatchEvent(new window.Event('change', { bubbles: true }));
			check(document.getElementById('ai-vision-auto').disabled === true && document.getElementById('ai-vision-auto').checked === true,
				'unticking the consent makes the setting unavailable without losing its answer');
			document.getElementById('ai-vision-auto').checked = false;
			click(document.getElementById('ai-save-btn'));
			await tick(); await tick();
			check(!('visionAutoRead' in storageData.aiConfig) && !('pixelsEnabled' in storageData.aiConfig),
				'turning both off stores neither');
		}

		// Reading typed wording for another check when the auditor leaves the
		// field is a consent of its own beneath the feature, off until ticked.
		{
			const box = () => document.getElementById('ai-wrong-check-auto');
			check(!!box() && box().checked === false && !('wrongCheckOnSave' in storageData.aiConfig)
				&& document.getElementById('ai-wrong-check-auto-hint').textContent === copyText('ai.panel.wrongCheck.autoHint'),
				'the save-time wrong-check reading is offered unticked and says what it sends');
			box().checked = true;
			click(document.getElementById('ai-save-btn'));
			await tick(); await tick();
			check(storageData.aiConfig.wrongCheckOnSave === true && box().checked === true,
				'ticking it stores the consent with the AI settings');
			box().checked = false;
			click(document.getElementById('ai-save-btn'));
			await tick(); await tick();
			check(!('wrongCheckOnSave' in storageData.aiConfig), 'unticking it stores nothing');
		}

		// Turning the coach on makes the coach pass usable; a page check is
		// usable whatever the coach says. Both are stored with it.
		document.getElementById('ai-coach').checked = true;
		document.getElementById('ai-coach').dispatchEvent(new window.Event('change', { bubbles: true }));
		check(rowsIn('coach').every(box => !box.disabled && !box.hasAttribute('aria-describedby'))
			&& document.getElementById('ai-coach-rows-off').hidden === true,
			'turning the coach on makes the coach pass usable and drops the note');
		const languageRow = document.querySelector('#ai-feature-list .ai-feature-toggle[value="language-of-parts"]');
		languageRow.checked = true;
		languageRow.dispatchEvent(new window.Event('change', { bubbles: true }));
		check(document.getElementById('ai-coach-count').textContent === copyText('ai.panel.count', { on: 1, total: 1 })
			&& document.getElementById('ai-checks-count').textContent === copyText('ai.panel.count', { on: 1, total: familyIds('checks').length }),
			'the coach count counts the coach pass, and the Page checks count its checks on');
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storageData.aiConfig.coach === true && !('coachGrounding' in storageData.aiConfig)
			&& storageData.aiConfig.features['language-of-parts'] === true
			&& storageData.aiConfig.features['scanner-testing-coach'] === true,
			'the coach switch, the coach pass and the page check are stored in the AI settings, the default grounding left unstored');
		check(document.getElementById('ai-coach').checked === true, 'the settings render the stored coach switch');
		// A grounding choice already in the stored settings is carried through
		// a save unchanged.
		storageData.aiConfig = Object.assign({}, storageData.aiConfig, { coachGrounding: 'model' });
		storageListeners.forEach(fn => fn({ aiConfig: { newValue: storageData.aiConfig } }, 'local'));
		await tick();
		// Turning the coach off turns the coach pass off and leaves the page
		// check running.
		document.getElementById('ai-coach').checked = false;
		document.getElementById('ai-coach').dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storageData.aiConfig.features['scanner-testing-coach'] === false && storageData.aiConfig.features['language-of-parts'] === true
			&& storageData.aiConfig.coachGrounding === 'model',
			'turning the coach off stores the coach pass off and keeps the page check and a stored grounding');
		{
			const resolved = FettleAiModule.resolveConfig({ preferences: storageData.aiConfig, sessionConfig: { apiKey: 'sk-not-a-real-key-0000', keyOrigin: storageData.aiConfig.keyOrigin, source: 'settings' } });
			check(FettleAiModule.featureEnabled(resolved, 'scanner-prose-draft') === true
				&& FettleAiModule.featureEnabled(resolved, 'language-of-parts') === true
				&& FettleAiModule.featureEnabled(resolved, 'scanner-testing-coach') === false,
				'with the coach off a page check and Writing help are offered, and the coach pass is not');
		}
		check(document.getElementById('ai-coach').checked === false
			&& document.querySelector('#ai-feature-list .ai-feature-toggle[value="language-of-parts"]').checked === true
			&& document.querySelector('#ai-feature-list .ai-feature-toggle[value="language-of-parts"]').disabled === false,
			'the coach switch then shows off and the page check shows on, usable');
		// Turn off all AI features turns everything off at a press, keeps the
		// service, and offers the way back on.
		allButton.focus();
		click(allButton);
		await tick(); await tick();
		check(allButton.dataset.turns === 'off' && allButton.textContent === allButton.dataset.labelOff
			&& !allButton.hidden && document.activeElement === allButton,
			'with everything on, the same button turns everything off and keeps focus');
		click(allButton);
		await tick(); await tick();
		check(storageData.aiConfig.enabled === false && storageData.aiConfig.baseUrl === 'https://ai.example.test/api/v1'
			&& Array.from(document.querySelectorAll('#ai-feature-list .ai-feature-toggle:not(.ai-coach-toggle)')).every(box => !box.checked)
			&& allButton.dataset.turns === 'on'
			&& document.getElementById('ai-status').textContent === copyText('ai.panel.allOffDone')
			&& document.activeElement === allButton,
			'Turn off all AI features stores AI assistance off, shows every feature off and reads Turn on all AI features again, in focus');
		check(document.getElementById('ai-state').textContent.includes(copyText('ai.panel.off')),
			'the state box says AI assistance is set up with every feature off, and how to turn features on');
		// Back on, as the auditor left it before the press.
		document.querySelector('#ai-feature-list .ai-feature-toggle[value="scanner-prose-draft"]').checked = true;
		document.querySelector('#ai-feature-list .ai-feature-toggle[value="language-of-parts"]').checked = true;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storageData.aiConfig.enabled === true && storageData.aiConfig.features['language-of-parts'] === true,
			'ticking features and saving turns AI assistance back on');
		check(storageData.aiConfig.zeroDataRetention === true,
			'saving without touching the zero-retention switch stores it on');
		// The key: with the remember option off it is held for the browser
		// session and reaches nothing on the device; ticked, it is kept on the
		// device as well; unticked again, the device copy goes on that save.
		check(document.getElementById('ai-remember-key').checked === false,
			'the remember option is off until the auditor ticks it');
		check(sessionStoreData.aiKey === 'sk-not-a-real-key-0000',
			'a key saved with the option off is held for the browser session');
		check(!JSON.stringify(storageData).includes('sk-not-a-real-key-0000'),
			'a key saved with the option off reaches nothing on the device');
		check(document.getElementById('ai-state').textContent.includes(copyText('ai.panel.keySet')),
			'the state box reports a session-only key without printing it');
		check(!document.getElementById('ai-state').innerHTML.includes('sk-not-a-real-key-0000'),
			'the key is never printed in the state box');
		document.getElementById('ai-remember-key').checked = true;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storageData.aiConfig.apiKey === 'sk-not-a-real-key-0000',
			'ticking the option keeps the key in use on the device, with no re-paste');
		check(document.getElementById('ai-state').textContent.includes(copyText('ai.panel.keySetRemembered'))
			&& document.getElementById('ai-remember-key').checked === true,
			'the state box then reports the key as remembered and the option as ticked');
		document.getElementById('ai-remember-key').checked = false;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(!('apiKey' in storageData.aiConfig) && sessionStoreData.aiKey === 'sk-not-a-real-key-0000',
			'unticking the option removes the device copy on that same save and keeps the session one');
		const rememberWarning = document.getElementById('ai-remember-key-warning');
		check(!!rememberWarning && document.getElementById('ai-remember-key').getAttribute('aria-describedby').split(' ')[0] === rememberWarning.id
			&& Boolean(rememberWarning.compareDocumentPosition(document.getElementById('ai-remember-key')) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the shared-profile warning describes the switch and precedes it');

		document.getElementById('ai-zero-retention').checked = false;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storageData.aiConfig.zeroDataRetention === false,
			'turning the zero-retention switch off is stored');
		document.getElementById('ai-zero-retention').checked = true;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storageData.aiConfig.zeroDataRetention === true,
			'turning it back on is stored too');
		check(!storageData.session || !JSON.stringify(storageData.session).includes('sk-not-a-real-key-0000'),
			'the AI key never reaches the audit session');
		check(document.getElementById('ai-state').textContent.includes(copyText('ai.panel.ready', { host: 'ai.example.test' })),
			'the state box names the service host once AI assistance is on');
		check(document.getElementById('ai-feature-list').textContent.includes(copyText('ai.panel.sendsTo', { host: 'ai.example.test' })),
			'the disclosure names the host it would go to');

		// The model is chosen from the list the service gives. Until a list
		// arrives the field is the text input; Test connection reads the list,
		// and from then on the field is a filter over it that still takes any
		// name.
		{
			const modelFilter = document.getElementById('ai-model-filter');
			const modelInput = document.getElementById('ai-model');
			const modelLabel = document.getElementById('ai-model-label');
			const model = () => aiModelPicker(document, window, 'ai-model');
			check(modelFilter.hidden === true && modelInput.hidden === false && modelLabel.htmlFor === 'ai-model'
				&& modelInput.value === 'example-text-model',
				'with no list of models the model field is the text input, holding the stored name');
			const panelFetch = window.fetch;
			const modelRequests = [];
			const requestBodies = [];
			const answer = payload => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, body: null, text: () => Promise.resolve(JSON.stringify(payload)) });
			window.fetch = (url, init) => {
				modelRequests.push(String(url));
				requestBodies.push(String((init && init.body) || ''));
				if (/\/models$/.test(url)) return answer({ data: [{ id: 'example/large-model' }, { id: 'example/small-model' }] });
				return answer({ choices: [{ message: { content: 'OK' }, finish_reason: 'length' }] });
			};
			const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
			click(document.getElementById('ai-test-btn'));
			await settle();
			check(modelRequests.some(url => /\/models$/.test(url)) && modelFilter.hidden === false && modelInput.hidden === true,
				'once the service has listed its models the field becomes a filter over the list');
			check(modelFilter.type === 'search' && model().list.getAttribute('role') === 'radiogroup'
				&& modelFilter.getAttribute('aria-labelledby') === 'ai-model-label' && modelLabel.htmlFor === 'ai-model-filter'
				&& model().list.getAttribute('aria-labelledby') === 'ai-model-label'
				&& modelFilter.getAttribute('aria-describedby') === 'ai-model-hint ai-model-count'
				&& document.getElementById('ai-model-count').getAttribute('aria-live') === 'polite',
				'the filter and its radio list are named by the field label, and the filter is described by its hint and its live count');
			check(JSON.stringify(model().values()) === JSON.stringify(['example-text-model'])
				&& JSON.stringify(model().checked()) === JSON.stringify(['example-text-model'])
				&& model().fold().textContent.trim() === copyText('ai.panel.model.showAll', { count: 2 }),
				`at rest the list shows the stored model, chosen as itself, and folds the rest (${model().values().join(', ')})`);
			check(model().count() === copyText('ai.panel.model.countAll', { total: 2, chosen: 'example-text-model' }),
				`the count line says how many models there are and which is chosen (${model().count()})`);
			check(!document.getElementById('settings-body-ai').textContent.includes('Other…'), 'the list has no Other entry');
			model().openFold();
			check(JSON.stringify(model().values()) === JSON.stringify(['example-text-model', 'example/large-model', 'example/small-model']),
				`opening the fold lists the offered models (${model().values().join(', ')})`);
			model().type('SMALL');
			check(model().values()[0] === 'example/small-model' && !model().values().includes('example/large-model')
				&& model().count() === copyText('ai.panel.model.count', { shown: 1, total: 2, chosen: 'example-text-model' }),
				`typing narrows the list and the count follows (${model().count()})`);
			model().type('example/typed-model');
			check(JSON.stringify(model().values()) === JSON.stringify(['example/typed-model'])
				&& model().names()[0] === copyText('ai.panel.model.useTyped', { name: 'example/typed-model' }),
				'text that matches nothing is offered as the model name itself');
			model().choose('example/typed-model');
			check(modelInput.value === 'example/typed-model', 'and choosing it makes it the model');
			model().type('');
			// A feature may use a model of its own, behind its own disclosure.
			const own = () => aiModelPicker(document, window, 'ai-feature-model-scanner-prose-draft');
			const ownDisclosure = own().store.closest('details.ai-feature-model-disclosure');
			check(!!ownDisclosure && ownDisclosure.open === false
				&& ownDisclosure.querySelector('summary').textContent === copyText('ai.panel.featureModel.summary')
				&& own().store.value === '' && own().values().length === 0,
				'each feature offers its own model behind a closed disclosure, its list not drawn until that opens');
			openDisclosure(window, ownDisclosure.closest('details.settings-group'));
			openDisclosure(window, ownDisclosure);
			check(JSON.stringify(own().values()) === JSON.stringify(['', 'example/large-model', 'example/small-model'])
				&& own().names()[0] === copyText('ai.panel.featureModel.main') && JSON.stringify(own().checked()) === JSON.stringify([''])
				&& document.querySelector(`label[for="${own().filter.id}"]`)?.textContent === copyText('ai.panel.featureModel.name', { name: copyText('ai.panel.feature.proseDraft') })
				&& own().list.getAttribute('aria-labelledby') === document.querySelector(`label[for="${own().filter.id}"]`)?.id
				&& own().filter.placeholder === copyText('ai.panel.model.filterPlaceholder') && !own().fold(),
				`the feature's own model is the same filtered list under a visible label, following the text model until one is chosen (${own().values().join(', ')})`);
			check(document.getElementById('ai-feature-model-scanner-testing-coach').disabled === true
				&& document.getElementById('ai-feature-model-scanner-testing-coach-filter').disabled === true
				&& document.getElementById('ai-feature-model-language-of-parts').disabled === false,
				'the coach pass\'s own model is disabled while the coach is off, and a page check\'s is not');
			own().choose('example/small-model');
			click(document.getElementById('ai-save-btn'));
			await tick(); await tick();
			check(storageData.aiConfig.model === 'example/typed-model',
				'a model name typed into the filter and chosen is the one stored');
			check(JSON.stringify(storageData.aiConfig.featureModels) === JSON.stringify({ 'scanner-prose-draft': 'example/small-model' }),
				`a feature's own model is stored against that feature alone (${JSON.stringify(storageData.aiConfig.featureModels)})`);
			check(modelInput.value === 'example/typed-model' && modelInput.hidden === true
				&& JSON.stringify(model().checked()) === JSON.stringify(['example/typed-model'])
				&& document.getElementById('ai-feature-model-scanner-prose-draft').value === 'example/small-model',
				'the settings render the stored model as itself and the feature\'s own choice');
			{
				const resolved = FettleAiModule.resolveConfig({ preferences: storageData.aiConfig, sessionConfig: { apiKey: 'sk-not-a-real-key-0000', keyOrigin: storageData.aiConfig.keyOrigin, source: 'settings' } });
				check(FettleAiModule.modelFor('scanner-prose-draft', resolved) === 'example/small-model'
					&& FettleAiModule.modelFor('page-state-naming', resolved) === 'example/typed-model',
					'the stored choice is the model that feature is sent to, and every other feature keeps the text model');
			}

			// Check this model asks the chosen model for one token and nothing else.
			{
				const checkButton = document.getElementById('ai-check-model-btn');
				const aiStatus = document.getElementById('ai-status');
				check(!!checkButton && checkButton.classList.contains('btn-secondary')
					&& !checkButton.classList.contains('btn-primary') && !!checkButton.closest('#ai-model-picker'),
					'Check this model is a secondary action beside the text model');
				modelRequests.length = 0;
				requestBodies.length = 0;
				click(checkButton);
				check(aiStatus.textContent === copyText('ai.panel.model.checking'), 'while the model is asked the status line says so');
				await settle();
				const probe = JSON.parse(requestBodies[requestBodies.length - 1] || '{}');
				check(modelRequests.length === 1 && /\/chat\/completions$/.test(modelRequests[0])
					&& probe.model === 'example/typed-model' && probe.max_tokens === 1 && probe.messages.length === 1,
					`the check is one completion of a single token to the model in the form, with no listing first (${modelRequests.join(', ')})`);
				check(aiStatus.textContent === copyText('ai.panel.model.checkPassed', { model: 'example/typed-model' }) && !aiStatus.classList.contains('is-error'),
					`a model that answers is reported as having answered (${aiStatus.textContent})`);
				const listing = window.fetch;
				window.fetch = () => Promise.resolve({ ok: false, status: 404, headers: { get: () => null }, body: null, text: () => Promise.resolve(JSON.stringify({ error: { message: 'No such model here' } })) });
				click(checkButton);
				await settle();
				check(aiStatus.textContent === copyText('ai.panel.model.checkSaid', { message: 'No such model here' }) && aiStatus.classList.contains('is-error'),
					`a model the service turns down is reported in the service's own words (${aiStatus.textContent})`);
				window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
				click(checkButton);
				await settle();
				check(aiStatus.textContent === copyText('ai.panel.model.checkFailed'), 'a check that gets no answer says what to do next');
				window.fetch = listing;
			}

			// The list follows the address and the key as they are entered.
			{
				const addressField = document.getElementById('ai-base-url');
				const modelStatusLine = document.getElementById('ai-models-status');
				const saved = addressField.value;
				document.getElementById('ai-key').value = 'sk-not-a-real-key-0000';
				const typeIn =field => field.dispatchEvent(new window.Event('input', { bubbles: true }));
				const commit = field => field.dispatchEvent(new window.Event('change', { bubbles: true }));
				const abandoned = [];
				const authorised = [];
				window.fetch = (url, init) => {
					modelRequests.push(String(url));
					authorised.push(String(((init && init.headers) || {}).Authorization || ''));
					if (/slow\.example\.test/.test(url)) {
						return new Promise((resolve, reject) => {
							const timer = setTimeout(() => resolve({ ok: true, status: 200, headers: { get: () => null }, body: null, text: () => Promise.resolve(JSON.stringify({ data: [{ id: 'example/slow-model' }] })) }), 150);
							init.signal.addEventListener('abort', () => {
								clearTimeout(timer);
								abandoned.push(String(url));
								reject(Object.assign(new Error('The request was abandoned'), { name: 'AbortError' }));
							});
						});
					}
					if (/detail\.example\.test/.test(url)) {
						return answer({ data: [
							{ id: 'example/wide-model', context_length: 128000, architecture: { input_modalities: ['text', 'image'] } },
							{ id: 'example/bare-model' },
						] });
					}
					return answer({ data: [{ id: 'example/large-model' }] });
				};
				modelRequests.length = 0;
				for (const partial of ['https', 'https://', 'typed.example.test/v1']) {
					addressField.value = partial;
					commit(addressField);
					typeIn(addressField);
				}
				await settle(750);
				check(modelRequests.length === 0, `a half-typed address is never asked for its list (${modelRequests.join(', ')})`);
				addressField.value = 'http://plain.example.test/v1';
				commit(addressField);
				check(modelRequests.length === 0 && modelStatusLine.textContent === copyText('ai.panel.models.insecure')
					&& modelInput.hidden === false,
					`a plain http address elsewhere is not asked, and the status line says the key is not sent to it (${modelStatusLine.textContent})`);
				addressField.value = 'http://localhost:8123/v1';
				commit(addressField);
				check(modelRequests.length === 1 && modelRequests[0] === 'http://localhost:8123/v1/models', 'an http address on this machine is asked');
				await settle();
				modelRequests.length = 0;
				addressField.value = 'https://typed.example.test/v1';
				typeIn(addressField);
				await settle(750);
				check(modelRequests.length === 0, 'typing an address asks nothing, however long the pause');
				commit(addressField);
				check(modelRequests.length === 1 && modelRequests[0] === 'https://typed.example.test/v1/models'
					&& authorised[authorised.length - 1] === 'Bearer sk-not-a-real-key-0000'
					&& storageData.aiConfig.baseUrl === saved,
					`leaving the field asks for the list with the address and the key in the form, and saves nothing (${modelRequests.join(', ')})`);
				await settle();
				check(modelFilter.hidden === false && modelStatusLine.textContent === copyText('ai.panel.models.loadedOne'),
					`the field then offers that list and the status line says how many models came (${modelStatusLine.textContent})`);
				commit(addressField);
				await settle();
				check(modelRequests.length === 1, 'a list is kept for its address and key and not asked for twice');
				// A request the form has moved on from is ended.
				addressField.value = 'https://slow.example.test/v1';
				commit(addressField);
				check(modelStatusLine.textContent === copyText('ai.panel.models.loading'), 'a slow listing shows as loading');
				addressField.value = 'https://typed.example.test/v1';
				typeIn(addressField);
				check(abandoned.length === 1 && modelStatusLine.textContent === copyText('ai.panel.models.loadedOne'),
					`changing the address ends the request in flight, and the field shows the list for the address now held (${modelStatusLine.textContent})`);
				await settle(260);
				check(!document.getElementById('settings-body-ai').innerHTML.includes('example/slow-model'),
					'the abandoned listing never arrives as the list for another address');
				// What the service says about each model.
				addressField.value = 'https://detail.example.test/v1';
				commit(addressField);
				await settle();
				model().openFold();
				check(model().meta('example/wide-model') === copyText('ai.panel.model.context', { size: '128,000' }) && model().meta('example/bare-model') === '',
					`a context size the listing gives is shown after the model's name (${model().meta('example/wide-model')})`);
				const pixels = FettleAiModule.featuresForProduct('scanner').find(entry => entry.vision || entry.sendsPixels);
				if (pixels) {
					const forImages = aiModelPicker(document, window, `ai-feature-model-${pixels.id}`);
					const disclosure = forImages.store.closest('details.ai-feature-model-disclosure');
					openDisclosure(window, disclosure.closest('details.settings-group'));
					openDisclosure(window, disclosure);
					check(JSON.stringify(forImages.values()) === JSON.stringify(['', 'example/wide-model']),
						`a feature that sends images is offered the models the listing says take them (${forImages.values().join(', ')})`);
				}
				addressField.value = saved;
				commit(addressField);
				await settle();
				window.fetch = (url, init) => {
					modelRequests.push(String(url));
					requestBodies.push(String((init && init.body) || ''));
					if (/\/models$/.test(url)) return answer({ data: [{ id: 'example/large-model' }, { id: 'example/small-model' }] });
					return answer({ choices: [{ message: { content: 'OK' }, finish_reason: 'length' }] });
				};
			}
			// A stored choice absent from the offered list reads as the text model,
			// and the next save drops it.
			storageData.aiConfig = Object.assign({}, storageData.aiConfig, { featureModels: { 'scanner-prose-draft': 'example/withdrawn-model' } });
			storageListeners.forEach(fn => fn({ aiConfig: { newValue: storageData.aiConfig } }, 'local'));
			await tick();
			check(document.getElementById('ai-feature-model-scanner-prose-draft').value === '',
				'a stored choice the list no longer holds shows as the text model');
			click(document.getElementById('ai-save-btn'));
			await tick(); await tick();
			check(!('featureModels' in storageData.aiConfig), 'and saving then stores no choice for it');

			// Opening the settings asks a service not yet asked this session.
			// A list that cannot be loaded leaves the text input, with a line
			// saying what to do instead.
			const modelStatus = document.getElementById('ai-models-status');
			check(modelStatus.getAttribute('role') === 'status' && modelStatus.getAttribute('aria-live') === 'polite'
				&& modelStatus.textContent === copyText('ai.panel.models.loaded', { count: 2 }),
				`the model list status line is a polite status region, saying how many models the service gave (${modelStatus.textContent})`);
			click(document.getElementById('settings-close-btn'));
			window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
			storageData.aiConfig = Object.assign({}, storageData.aiConfig, { baseUrl: 'https://unreachable.example.test/v1', keyOrigin: 'https://unreachable.example.test' });
			storageListeners.forEach(fn => fn({ aiConfig: { newValue: storageData.aiConfig } }, 'local'));
			await tick();
			click(document.getElementById('settings-btn'));
			check(modelStatus.textContent === copyText('ai.panel.models.loading'),
				`while the list is being fetched the status line says so (${modelStatus.textContent})`);
			await settle();
			check(modelFilter.hidden === true && modelInput.hidden === false && modelInput.value === 'example/typed-model'
				&& modelStatus.textContent === `${copyText('ai.panel.models.failed')} ${copyText('ai.panel.models.reason.network')}`
				&& document.getElementById('ai-feature-model-scanner-prose-draft').type === 'text',
				`a list that cannot be loaded leaves the text inputs, says to enter the model name and says why (${modelStatus.textContent})`);
			click(document.getElementById('settings-close-btn'));
			window.fetch = () => Promise.resolve({ ok: false, status: 403, headers: { get: () => null }, body: null,
				text: () => Promise.resolve(JSON.stringify({ error: { message: 'Key not allowed here' } })) });
			storageData.aiConfig = Object.assign({}, storageData.aiConfig, { baseUrl: 'https://refusing.example.test/v1', keyOrigin: 'https://refusing.example.test' });
			storageListeners.forEach(fn => fn({ aiConfig: { newValue: storageData.aiConfig } }, 'local'));
			await tick();
			click(document.getElementById('settings-btn'));
			await settle();
			check(modelStatus.textContent === `${copyText('ai.panel.models.failed')} ${copyText('ai.panel.models.reason.forbidden')} ${copyText('ai.panel.models.said', { message: 'Key not allowed here' })}`,
				`a list the service refuses carries the reason and the service's own words, as the Workbench's does (${modelStatus.textContent})`);
			click(document.getElementById('settings-close-btn'));
			modelRequests.length = 0;
			window.fetch = url => {
				modelRequests.push(String(url));
				return answer({ data: [{ id: 'example/large-model' }] });
			};
			storageData.aiConfig = Object.assign({}, storageData.aiConfig, { baseUrl: 'https://ai.example.test/api/v2', keyOrigin: 'https://ai.example.test' });
			storageListeners.forEach(fn => fn({ aiConfig: { newValue: storageData.aiConfig } }, 'local'));
			await tick();
			click(document.getElementById('settings-btn'));
			await settle();
			check(modelRequests.length === 1 && /\/api\/v2\/models$/.test(modelRequests[0]) && modelFilter.hidden === false
				&& modelStatus.textContent === copyText('ai.panel.models.loadedOne'),
				`opening the settings with an address and a key fetches that service's list once (${modelRequests.join(', ')})`);
			click(document.getElementById('settings-close-btn'));
			click(document.getElementById('settings-btn'));
			await settle();
			check(modelRequests.length === 1, 'the list is kept for the session and not fetched again on the next open');
			storageData.aiConfig = Object.assign({}, storageData.aiConfig, { baseUrl: 'https://ai.example.test/api/v1' });
			storageListeners.forEach(fn => fn({ aiConfig: { newValue: storageData.aiConfig } }, 'local'));
			await tick();
			window.fetch = panelFetch;
		}

		click(document.getElementById('ai-remove-btn'));
		await tick(); await tick();
		check(!storageData.aiConfig, 'removing the AI settings clears the storage key');
		check(!('aiKey' in sessionStoreData), 'removing the AI settings clears the session key too');
		check(document.getElementById('ai-state').textContent.includes(copyText('ai.panel.keyMissing')),
			'the state box then says no key is set');

		await chooseFile(JSON.stringify({ schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'broken', version: 1, operations: [{ op: 'remove', questionId: 'q-not-in-the-bank' }] }));
		const packStatus = document.getElementById('question-pack-status');
		check(/q-not-in-the-bank/.test(packStatus.textContent) && packStatus.classList.contains('is-error'),
			'an invalid document is refused with the failing operation named');
		check(!!storageData.questionPack && storageData.questionPack.id === 'example-company',
			'the refused document replaces nothing that was already stored');

		click(document.getElementById('question-pack-remove-btn'));
		await tick(); await tick();
		check(!storageData.questionPack, 'removing the pack clears the storage key');
		check(packBox.textContent.includes(copyText('pack.panel.none'))
			&& window.eval("ScannerGuided.questionById('q-p1-alttext-exists').config.text") !== PANEL_PACK_TEXT,
			'the shipped question set runs again after removal');

		// A pack that removes every check a tool serves sets that tool aside,
		// and the card names it with a way into Find's set-aside group.
		await chooseFile(JSON.stringify({
			schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-retail', version: 3,
			operations: ['q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript', 'q-p5-audio-control'].map(questionId => ({ op: 'remove', questionId })),
		}));
		const setAsideLine = document.getElementById('question-pack-set-aside');
		check(!setAsideLine.hidden && setAsideLine.textContent.includes(copyText('pack.panel.setAsideOne', { tools: 'Audio and video' })),
			'the card names the one tool the pack sets aside', setAsideLine.textContent);
		check(packBox.textContent.includes(window.ScannerContent.text('pack.versionName', { pack: 'example-retail', version: 3 })), 'the card titles the pack with its id and version');

		// An audit that brings its own organisation pack runs that one, so the
		// pack loaded here sets nothing aside while it is superseded.
		const reopenSettings = async () => {
			document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			await tick();
			click(document.getElementById('settings-btn'));
			await tick();
		};
		packSession.questionPackDocuments = [{
			schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-organisation', version: 2,
			operations: [{ op: 'remove', questionId: 'q-p1-alttext-exists' }],
		}];
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, packSession, { rev: 'foreign-pack-superseded' }) } }, 'local'));
		await tick(); await tick();
		await reopenSettings();
		check(packBox.textContent.includes(window.ScannerContent.text('pack.panel.superseded', { layer: 'organisation' })) && setAsideLine.hidden,
			'a superseded pack shows the superseded note and no set-aside line', setAsideLine.textContent);
		delete packSession.questionPackDocuments;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, packSession, { rev: 'foreign-pack-own' }) } }, 'local'));
		await tick(); await tick();
		await reopenSettings();
		check(!setAsideLine.hidden, 'the set-aside line returns once the audit stops superseding the pack');

		// Two tools set aside take the plural line, naming both.
		await chooseFile(JSON.stringify({
			schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-retail', version: 4,
			operations: ['q-p3-text-spacing', 'q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript', 'q-p5-audio-control'].map(questionId => ({ op: 'remove', questionId })),
		}));
		const pluralText = document.getElementById('question-pack-set-aside-text').textContent;
		check(!setAsideLine.hidden && matchesCopy(pluralText, 'pack.panel.setAside', { count: 2, tools: ANY_VALUE })
			&& pluralText.includes('Text-spacing test') && pluralText.includes('Audio and video'),
			'a pack that sets two tools aside counts and names both', pluralText);
		click(setAsideLine.querySelector('[data-pack-see-in-find]'));
		await tick(); await tick();
		const findInput = document.getElementById('find-input');
		check(document.getElementById('settings-modal-overlay').hidden && !document.getElementById('find-overlay').hidden,
			'See in Find leaves Settings and opens Find');
		check(document.activeElement === findInput, 'focus lands in Find');
		const activeOption = document.getElementById(findInput.getAttribute('aria-activedescendant') || '');
		check(!!activeOption && pluralText.includes(activeOption.querySelector('.find-option-name').textContent)
			&& activeOption.closest('[data-find-group]').dataset.findGroup === 'setAside',
			'Find opens on the set-aside group, at the tool the card named');
		findInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		await tick();
		click(document.getElementById('settings-btn'));
		await tick();
		click(document.getElementById('question-pack-remove-btn'));
		await tick(); await tick();
		check(!storageData.questionPack && setAsideLine.hidden, 'removing the pack clears the set-aside line');
		document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		await tick();
	}

	// Pass C: the guided duplicate radiogroup applies the same advisory gate.
	// The advisory link-styling item maps to q-p1-links-new-tab — its guided
	// card must offer exactly Check manually and Checked – no issue, never
	// the confirmed-finding option.
	const capsIdx = plan.findIndex(step => step.kind === 'check' && step.questionId === 'q-p1-links-new-tab');
	check(capsIdx > -1, 'the mapped advisory check appears in the guided plan');
	storageData.session.guided.planIndex = capsIdx;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-caps' }) } }, 'local'));
	await tick(); await tick();
	const capsBlock = document.querySelector('#guided-stage-card .guided-manual-checks');
	check(!!capsBlock, 'the advisory link-styling item surfaces on its mapped guided check');
	if (capsBlock) {
		const capsValues = Array.from(capsBlock.querySelectorAll('input[name="gres-q-p1-links-new-tab-nr-style"]')).map(r => r.value);
		check(JSON.stringify(capsValues) === JSON.stringify(['manual', 'no-issue']), 'the guided advisory card offers exactly manual and no-issue');
		check(!capsBlock.querySelector('input[type="radio"][value="finding"]'), 'the guided advisory card never offers Confirmed – log as a finding');
	}

	// The keyboard stage-review step surfaces the
	// manual checks mapped to its stage questions beside the question cards.
	const planForReview = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
	const kbReviewIdx = planForReview.findIndex(step => step.kind === 'stage-review' && step.stageId === 'keyboard');
	check(kbReviewIdx > -1, 'the plan has a keyboard stage-review step');
	storageData.session.guided.planIndex = kbReviewIdx;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-review' }) } }, 'local'));
	await tick(); await tick();
	const reviewStepCard = document.getElementById('guided-stage-card');
	const reviewManual = reviewStepCard.querySelector('.guided-manual-checks input[name="gres-q-p2-keyboard-access-nr-2"]');
	check(!!reviewManual, 'the stage-review step surfaces the manual check on its mapped question');

	// A check a page inspector covers arms its read-only list, and never
	// its probe: reaching the tooltip check reads the likely triggers
	// without hovering over or focusing any of them.
	for (const [questionId, helperId, collect, probe] of [
		['q-p4-table-headers', 'tables', 'helper:tables-collect', null],
		['q-p2-tooltips', 'hoverContent', 'helper:hover-collect', 'helper:hover-probe'],
		['q-p2-char-key-shortcuts', 'charKeys', 'helper:keys-collect', 'helper:keys-probe'],
	]) {
		const stepIdx = planForReview.findIndex(step => step.kind === 'check' && step.questionId === questionId);
		check(stepIdx > -1, `the plan has the ${questionId} check`);
		inspectRequests.length = 0;
		storageData.session.guided.planIndex = stepIdx;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: `foreign-${questionId}` }) } }, 'local'));
		await tick(); await tick();
		check(inspectRequests.some(m => m.type === 'scanner:helper-inspect' && m.helperId === helperId && m.command === collect),
			`reaching ${questionId} arms the ${helperId} list`);
		if (probe) check(!inspectRequests.some(m => m.command === probe), `reaching ${questionId} never runs the ${helperId} probe`);
	}

	// Reaching the keyboard stage must
	// never auto-arm the tab-stop recorder. Drive to the keyboard brief (where
	// an auto-arm would fire helper:tab-start) and confirm nothing started.
	const kbBriefIdx = planForReview.findIndex(step => step.kind === 'stage-brief' && step.stageId === 'keyboard');
	check(kbBriefIdx > -1, 'the plan has a keyboard stage-brief step');
	sentMessages.length = 0;
	storageData.session.guided.planIndex = kbBriefIdx;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-brief' }) } }, 'local'));
	await tick(); await tick();
	check(!sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'reaching the keyboard brief does not auto-arm the tab-stop recorder');
	/* 4b. One recorder control on each surface. In the panel a tab-stop
	   recording starts only from the tab-stop helper: the keyboard brief
	   offers the way to it and starts nothing itself, and the helper it
	   opens inside the brief holds the one Start. Counted over what the panel shows, so a
	   second start anywhere in view fails this. */
	const shownInPanel = el => {
		for (let node = el; node && node !== document.body; node = node.parentElement) {
			if (node.hidden) return false;
		}
		return true;
	};
	const shownRecorderStarts = () => Array.from(document.querySelectorAll('button'))
		.filter(button => shownInPanel(button) && (/^Start recording( tab stops)?$/.test(button.textContent.trim())
			|| button.matches('[data-helper-act="tab-start"], [data-guided-record-toggle]')));
	const briefRecorderRow = () => document.querySelector('#guided-stage-card [data-role="guided-recorder"]');
	const briefLaunch = () => document.querySelector('#guided-stage-card [data-role="guided-recorder"] button[data-guided-open-helper="tabStops"]');
	const briefStop = () => document.querySelector('#guided-stage-card [data-role="guided-recorder"] button[data-guided-record-stop]');
	// The helper opens inside the brief, in the tool slot under its launch.
	const toolStart = () => document.querySelector('#guided-stage-card [data-guided-tool-slot] #helper-tabStops button[data-helper-act="tab-start"]');
	const toolStop = () => document.querySelector('#guided-stage-card [data-guided-tool-slot] #helper-tabStops button[data-helper-act="tab-stop"]');
	const openToolFromBrief = async () => {
		click(briefLaunch());
		await tick();
	};
	const backToBrief = async () => {
		click(document.querySelector('#guided-stage-card button[data-guided-tool-hide]'));
		await tick(); await tick();
	};
	check(!!briefRecorderRow() && !!briefLaunch() && briefRecorderRow().querySelectorAll('button').length === 1,
		'the keyboard brief offers one recorder control: the way to the tab-stop helper');
	check(!document.querySelector('#guided-stage-card [data-guided-record-toggle]'), 'the keyboard brief carries no start of its own');
	check(shownRecorderStarts().length === 0, 'with the keyboard brief in view, the panel shows no recording start');

	/* 4b-i. Starting a recording closes this panel and moves the keyboard, so
	   the docked panel says so BESIDE the one Start, before it is pressed —
	   read from the catalogue that owns the line, so a look-alike literal in
	   the panel could not satisfy this. The brief starts nothing, so it
	   states no close, and nowhere the panel stays open says it either. */
	const RECORD_CLOSE_HINT = window.ScannerContent.text('guided.recording.closesPanel');
	check(!document.querySelector('#guided-stage-card [data-role="record-close-hint"]'),
		'the keyboard brief states no close – it starts nothing');
	const helperCloseHint = document.querySelector('#helper-tabStops [data-role="record-close-hint"]');
	check(!!helperCloseHint && helperCloseHint.textContent.trim() === RECORD_CLOSE_HINT,
		'the tab-stop helper card states that its Start closes the panel');
	check(!!helperCloseHint && !!helperCloseHint.nextElementSibling && !!helperCloseHint.nextElementSibling.querySelector('[data-helper-act="tab-start"]'),
		'the helper card hint sits immediately before its Start control');
	check(!document.querySelector('#helper-dialog [data-role="record-close-hint"]'),
		'the dialog card carries no such hint – its recording start keeps the panel');
	check(!panelSource.includes(RECORD_CLOSE_HINT),
		'the panel holds no literal copy of the line the catalogue owns');

	await openToolFromBrief();
	check(document.getElementById('tool-view').hidden && !!toolStart(), 'the brief\'s launch opens the tab-stop helper inside the brief, with its Start');
	check(shownRecorderStarts().length === 1 && shownRecorderStarts()[0] === toolStart(), 'the brief with its tool open shows exactly one recording start, the helper\'s');
	await backToBrief();
	check(!!briefLaunch() && !toolStart() && document.activeElement === briefLaunch(), 'Hide returns to the keyboard brief, with focus on its launch');

	/* 4c. Where keyboard focus goes across the panel's Start and Stop. No
	   extension API can move system focus from this panel into the page, so
	   a Start that succeeded closes the panel: losing the panel hands focus
	   back to the page, and the on-page numbered badges keep the record.
	   A Start that FAILED must leave the panel open, with its error
	   readable. Stopping is the opposite case — the auditor is back in the
	   panel and the card was rebuilt underneath them, so focus lands on the
	   control that replaces the Stop.

	   The line spoken as the panel goes is one shared constant, read here
	   from the catalogue the panel and the on-page card both consume, so an
	   equal-looking literal in either surface cannot pass this. */
	let recordingClosedPanel = 0;
	try { Object.defineProperty(window, 'close', { value: () => { recordingClosedPanel += 1; }, configurable: true }); }
	catch (err) { window.close = () => { recordingClosedPanel += 1; }; }
	const settleRecordClose = () => new Promise(resolve => setTimeout(resolve, 700));
	const RECORDING_STARTED_LINE = window.ScannerContent.text('guided.recording.started');
	/* A popped-out standalone window keeps its surface: closing it would take
	   the whole window the auditor chose, not a docked panel beside the page.
	   The auto-close exempts it the same way, so the exemption is pinned at
	   source — the standalone boot below runs a different document. */
	check(/function closePanelAfterAnnouncement\(\)\s*\{\s*if \(isStandaloneWindow\) return;/.test(functionSource('closePanelAfterAnnouncement', 'scanner-panel')),
		'a start never closes the popped-out standalone window');
	{
		/* The recorder is the page's. A Start pressed while the page is
		   already recording must not reset the stops it has collected: the
		   page is asked first, and the recording the panel had missed is
		   adopted. The brief then shows it, with its Stop, and stopping
		   announces the stops the page had collected. */
		stubRecorderStatus = { ok: true, present: true, recording: true, explicit: true, stops: RESTORED_STOPS, pageHasFocus: true };
		stubTabStopsResponse = RESTORED_STOPS;
		runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] }));
		await tick();
		await openToolFromBrief();
		sentMessages.length = 0;
		click(toolStart());
		await tick(); await tick();
		check(!sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'a Start over a recording the panel had missed never restarts the recorder');
		await backToBrief();
		check(!!briefStop() && !briefLaunch(),
			'while a recording runs, the keyboard brief names how to stop it');
		const briefStatus = document.querySelector('#guided-stage-card [data-role="guided-record-status"]');
		check(!!briefStatus && (briefStatus.textContent.match(/\d+/g) || []).join(',') === '2', 'the brief shows the recording with its stops so far');
		sentMessages.length = 0;
		click(briefStop());
		await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-stop'), 'the brief\'s Stop stops the recorder');
		check(!sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'the brief\'s Stop never starts a recording');
		const syncedAnnounce = document.getElementById('guided-announce');
		check(!!syncedAnnounce && (syncedAnnounce.textContent.match(/\d+/g) || []).join(',') === '2', 'the stops the page had already collected are announced, not discarded');
		stubRecorderStatus = { ok: true, present: false };
		stubTabStopsResponse = [];
		runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] }));
		await tick();
		check(!!briefLaunch() && !briefStop(), 'once the recording ends, the brief offers the way to the helper again');

		await openToolFromBrief();
		sentMessages.length = 0;
		click(toolStart());
		await tick(); await tick();
		const startedMsg = sentMessages.find(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start');
		check(!!startedMsg && startedMsg.extra && startedMsg.extra.resetPageTabStart === true, 'the Start asks for the page tab-start to be reset to the top');
		check(!!toolStop() && !toolStop().hidden, 'the helper offers Stop recording once the recording runs');
		const hintWhileRecording = document.querySelector('#helper-tabStops [data-role="record-close-hint"]');
		check(!!hintWhileRecording && hintWhileRecording.hidden, 'the close-the-panel hint goes while a recording runs');
		check(document.activeElement !== toolStart(), 'starting a recording does not pull keyboard focus back onto the Start');
		const startStatus = document.querySelector('#helper-tabStops [data-role="helper-status"]');
		check(!!startStatus && startStatus.textContent === RECORDING_STARTED_LINE, 'the Start speaks the shared recording line');
		check(recordingClosedPanel === 0, 'the panel is still open while the announcement is being made');
		/* Closing the panel is not always enough on its own: where the panel
		   held the keyboard as it went, focus can be stranded in browser
		   chrome. The worker puts that right once the panel has really closed,
		   so the panel arms it on the way out — after the start succeeded,
		   and while the panel is still open, so the flag is written before
		   the close it describes. */
		const startIdx = sentMessages.findIndex(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start');
		const armIdx = sentMessages.findIndex(m => m && m.type === 'scanner:focus-handover-arm');
		check(armIdx > -1 && armIdx > startIdx, 'the Start arms the focus handover once the recorder is running');
		check(recordingClosedPanel === 0, 'the handover is armed before the panel closes, not after');
		await settleRecordClose();
		check(recordingClosedPanel === 1, 'a Start that succeeded closes the panel');

		/* A page-focus handover broadcast is panel state, not a recorder
		   change: it re-renders the surfaces that already follow the
		   recorder, and leaves the recording and its stops exactly as they
		   were. Nothing renders the value yet — the waiting-state copy is
		   the owner's to write — so the stored field is pinned at source. */
		check(/helper:page-focus/.test(panelSource) && /helperState\.pageHasFocus\s*=/.test(panelSource), 'the panel stores the page-focus handover reported by the page');
		const tabStopResults = document.querySelector('#helper-tabStops [data-role="helper-results"]');
		if (tabStopResults) tabStopResults.innerHTML = '<p data-stale-marker>stale</p>';
		runtimeListeners.forEach(fn => fn({ type: 'helper:page-focus', focused: false }));
		await tick();
		check(!document.querySelector('#helper-tabStops [data-stale-marker]'), 'a page-focus handover re-renders the surfaces that follow the recorder');
		check(!!toolStop() && !toolStop().hidden, 'a page-focus handover does not stop the recording');

		await backToBrief();
		check(!!briefStop(), 'back on the brief, the running recording shows with its Stop');
		sentMessages.length = 0;
		click(briefStop());
		await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-stop'), 'the brief\'s Stop stops the recorder');
		check(!sentMessages.some(m => m && m.type === 'scanner:focus-handover-arm'), 'stopping arms no focus handover – the panel stays and keeps the auditor');
		const hintAfterStop = document.querySelector('#helper-tabStops [data-role="record-close-hint"]');
		check(!!hintAfterStop && !hintAfterStop.hidden, 'the hint returns once the recording has stopped and the control is a Start again');
		check(!!briefLaunch() && document.activeElement === briefLaunch(), 'stopping a recording puts keyboard focus on the control that replaces the Stop');
		await settleRecordClose();
		check(recordingClosedPanel === 1, 'stopping a recording from the panel leaves the panel open to review the stops');

		/* A start that fails hands the auditor nowhere: nothing moved to the
		   page, so the Start has to keep them and the panel has to stay up
		   with the error on it. */
		stubTabStartFailure = 'stubbed start failure';
		await openToolFromBrief();
		const failingStart = toolStart();
		failingStart.focus();
		sentMessages.length = 0;
		click(failingStart);
		await tick(); await tick();
		check(!sentMessages.some(m => m && m.type === 'scanner:focus-handover-arm'), 'a start that fails arms no focus handover – nothing is closing and nothing moved to the page');
		check(document.activeElement === toolStart(), 'a start that fails leaves keyboard focus on the Start');
		check(!!toolStop() && toolStop().hidden, 'a start that fails leaves the helper ready to start again');
		const failedStatus = document.querySelector('#helper-tabStops [data-role="helper-status"]');
		check(!!failedStatus && /stubbed start failure/.test(failedStatus.textContent), 'a start that fails leaves its error in the panel');
		await settleRecordClose();
		check(recordingClosedPanel === 1, 'a start that fails never closes the panel');
		await backToBrief();
	}

	/* 4d. Find still reaches recording: from the keyboard brief, its
	   tab-stop entry opens the helper inside the brief, where the one Start
	   is, with Hide back to the brief's launch. */
	{
		click(document.getElementById('find-btn'));
		await tick();
		const findInput = document.getElementById('find-input');
		findInput.value = 'tab stop';
		findInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		await tick();
		const tabStopOption = Array.from(document.querySelectorAll('#find-results [role="option"]'))
			.find(option => option.textContent.includes(window.ScannerHelpers.helperById('tabStops').title));
		check(!!tabStopOption, 'Find lists the tab-stop helper');
		if (tabStopOption) click(tabStopOption);
		await tick(); await tick();
		check(document.getElementById('tool-view').hidden && !!toolStart(), 'choosing the tab-stop helper in Find reaches the recording Start, inside the brief');
		check(shownRecorderStarts().length === 1, 'Find opens no second recording start beside the helper\'s');
		await backToBrief();
		check(!!briefLaunch() && document.activeElement === briefLaunch(), 'Hide on the helper Find opened returns to the keyboard brief');
	}

	/* 4e. The keyboard review offers no start of its own either: while no
	   recording runs its recorder row is the way to the helper, and while one
	   runs it is the Stop. */
	{
		const kbReviewIdx = planForReview.findIndex(step => step.kind === 'stage-review' && step.stageId === 'keyboard');
		check(kbReviewIdx > -1, 'the plan has a keyboard review step');
		storageData.session.guided.planIndex = kbReviewIdx;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-kb-review' }) } }, 'local'));
		await tick(); await tick();
		check(!!briefRecorderRow() && !!briefLaunch() && briefRecorderRow().querySelectorAll('button').length === 1,
			'the keyboard review\'s one recorder control is the way to the tab-stop helper');
		check(!document.querySelector('#guided-stage-card [data-guided-record-toggle]'), 'the keyboard review carries no start of its own');
		check(shownRecorderStarts().length === 0, 'with the keyboard review in view, the panel shows no recording start');
		runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: true, explicit: true, stops: [] }));
		await tick();
		check(!!briefStop() && !briefLaunch(), 'a recording started elsewhere turns the review\'s row into its Stop');
		runtimeListeners.forEach(fn => fn({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] }));
		await tick();
		check(!!briefLaunch() && !briefStop(), 'the row returns to the way to the helper once the recording ends');
		storageData.session.guided.planIndex = kbBriefIdx;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-kb-brief-again' }) } }, 'local'));
		await tick(); await tick();
	}

	// 5. Back in the Scanning view: sections collapse and persist; the
	// review queue folds to a compact disclosure while guided is underway.
	click(scanTab);
	await tick();
	// Give the walkthrough one answer so the queue treats guided as underway.
	storageData.session.guided.answers['q-p1-alttext-exists'] = { answer: 'yes' };
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-2' }) } }, 'local'));
	await tick(); await tick();
	// Sample pages is a plain headed section that never folds, so it shows
	// its body from the start and offers no fold control.
	const sessionHeading = document.querySelector('h2[data-section-heading="session"]');
	const sessionBody = document.getElementById('session-body');
	check(!!sessionHeading && !document.querySelector('[data-section-toggle="session"]') && !sessionBody.hidden, 'the Sample pages section starts expanded');

	// 5a. Section defaults with nothing stored: the scan output the auditor
	// acts on is open, the page-element inventory is folded behind its count.
	{
		const resultsHeading = document.querySelector('h2[data-section-heading="results"]');
		const resultsBody = document.getElementById('results-body');
		check(!!resultsHeading && !!resultsBody && !resultsBody.hidden, 'Results by criterion starts expanded');
		const elementsToggle = document.querySelector('.section-toggle[data-section-toggle="elements"]');
		const elementsBody = document.getElementById('elements-body');
		check(!!elementsToggle && elementsToggle.getAttribute('aria-expanded') === 'false' && !!elementsBody && elementsBody.hidden, 'Page elements detected starts collapsed');
		// The served markup carries the same defaults, so the first paint does
		// not flash an open inventory before the settings load.
		check(/data-section-toggle="elements"/.test(html) && /aria-expanded="false" aria-controls="elements-body"/.test(html), 'the panel markup ships the elements toggle collapsed');
		check(/<div class="section-body" id="elements-body" hidden>/.test(html), 'the panel markup ships the elements body hidden');
		check(!((storageData.panelSettings || {}).collapsedSections || {}).elements, 'the collapsed inventory is a default, not a stored choice');
		// The Scanning view opens to its working sections only: the
		// inventory and advisory lists fold by default, so the first paint stacks
		// fewer blocks. Pinned as sets, so a new default-open section is a
		// deliberate change here. A section headed by a plain h2 never folds,
		// so it is open while its body shows.
		const stateOf = key => {
			const toggle = document.querySelector(`.section-toggle[data-section-toggle="${key}"]`);
			const heading = document.querySelector(`h2[data-section-heading="${key}"]`);
			const body = toggle
				? document.getElementById(toggle.getAttribute('aria-controls') || '')
				: heading && heading.closest('.panel-section').querySelector('.section-body');
			if (!body) return 'missing';
			return (toggle ? toggle.getAttribute('aria-expanded') === 'true' : true) && !body.hidden ? 'open' : 'closed';
		};
		['session', 'results', 'review', 'export'].forEach(key => check(stateOf(key) === 'open', `the ${key} section starts open`));
		const defaultsBlock = (panelSource.match(/const SECTION_COLLAPSED_DEFAULTS = \{([\s\S]*?)\};/) || [, ''])[1];
		['elements', 'advisory'].forEach(key => {
			check(new RegExp(`(?:^|[\\s,])${key}: true`).test(defaultsBlock), `the ${key} section folds by default`);
			// An earlier route may have unfolded a section on the auditor's
			// behalf and stored that choice; the live check covers the rest.
			const stored = ((storageData.panelSettings || {}).collapsedSections || {})[key];
			if (stored === undefined) check(stateOf(key) === 'closed', `the ${key} section starts folded`);
		});
		const openDefaults = ['session', 'results', 'review', 'export'].filter(key => new RegExp(`(?:^|[\\s,])${key}: true`).test(defaultsBlock));
		check(openDefaults.length === 0, `no working section folds by default${openDefaults.length ? `: ${openDefaults.join(', ')}` : ''}`);
		check(/aria-expanded="false" aria-controls="advisory-body"/.test(html) && /id="advisory-body" hidden>/.test(html), 'the panel markup ships the advisory section folded');
		check(!/data-section-toggle="helpers"/.test(html) && /<div id="helpers-list" hidden><\/div>/.test(html),
			'the helper cards live in a hidden home, with no section of their own; each opens in the tool view');
		// A stored choice still wins over the default in either direction.
		click(elementsToggle);
		await tick();
		check(elementsToggle.getAttribute('aria-expanded') === 'true' && !elementsBody.hidden, 'opening the inventory expands it');
		check(storageData.panelSettings.collapsedSections.elements === false, 'the opened inventory persists in panelSettings');
		click(elementsToggle);
		await tick();
		check(elementsToggle.getAttribute('aria-expanded') === 'false' && elementsBody.hidden, 'folding the inventory again collapses it');
		check(storageData.panelSettings.collapsedSections && storageData.panelSettings.collapsedSections.elements === true, 'the collapsed state persists in panelSettings');
	}

	check(sessionHeading.contains(document.getElementById('session-note')) && ((document.getElementById('session-note').textContent || '').match(/\d+/g) || [])[0] === '2', 'the Sample pages heading shows the sample counts');
	const compact = document.querySelector('#review-list details.review-compact');
	check(!!compact, 'the standalone review queue folds to a compact disclosure once guided answers exist');

	// 6. Settings live in a modal dialog opened from the panel header, on the
	// Workbench's modal contract: focus into the dialog, Tab contained,
	// Escape and backdrop close, focus back to the opener. Settings still
	// apply as they are changed, so Close is the dialog's only action.
	const settingsBtn = document.getElementById('settings-btn');
	const settingsOverlay = document.getElementById('settings-modal-overlay');
	check(!!settingsBtn && settingsBtn.closest('.panel-header-row') && !settingsBtn.closest('.panel-header-actions'), 'Settings sits directly in the panel header');
	check((settingsBtn.textContent || '').trim() !== '', 'the header action is labelled Settings');
	check(!document.getElementById('settings-section') && !document.querySelector('.section-toggle[data-section-toggle="settings"]'), 'the bottom-of-panel settings section is gone');
	// The header sits outside both view containers, so the action opens the
	// dialog from the Scanning view and the Guided view alike.
	check(!document.getElementById('view-scanning').contains(settingsBtn) && !document.getElementById('view-guided').contains(settingsBtn), 'the Settings action is reachable from either view');
	check(!!settingsOverlay && settingsOverlay.hidden, 'the settings dialog starts closed');
	settingsBtn.focus();
	click(settingsBtn);
	await tick();
	check(!settingsOverlay.hidden, 'the Settings action opens the dialog');
	check(settingsOverlay.getAttribute('role') === 'dialog' && settingsOverlay.getAttribute('aria-modal') === 'true', 'the dialog carries role=dialog and aria-modal');
	const settingsDialogHeading = document.getElementById(settingsOverlay.getAttribute('aria-labelledby') || '');
	check(!!settingsDialogHeading && settingsDialogHeading.tagName === 'H2', 'the dialog is labelled by its own Settings heading');
	check(document.body.classList.contains('modal-open'), 'the panel behind the dialog is held from scrolling');
	check(settingsOverlay.contains(document.activeElement), 'focus moves into the dialog on open');
	check(['display', 'findings', 'screenshots', 'scanning', 'walkthrough', 'sample'].every(id =>
		settingsOverlay.querySelector(`#settings-heading-${id}, #settings-part-heading-${id}`)?.textContent.trim()), 'every settings group has a heading in the dialog');
	check(!!settingsOverlay.querySelector('#guided-quiet-toggle'), 'the quiet-mode toggle lives in the settings dialog');
	{
		const undescribed = Array.from(settingsOverlay.querySelectorAll('[aria-describedby]'))
			.filter(el => el.getAttribute('aria-describedby').split(/\s+/).some(id => !document.getElementById(id)));
		check(undescribed.length === 0, `every settings control points only at descriptions that exist${undescribed.length ? ` (${undescribed.map(el => el.id).join(', ')})` : ''}`);
	}
	// Search bypasses the other cards and opens only the match.
	{
		const search = settingsOverlay.querySelector('#settings-search');
		const groups = Array.from(settingsOverlay.querySelectorAll('#settings-body > .settings-group'));
		check(search.labels[0].textContent.trim(), 'the search field has a label');
		for (const group of groups.filter(item => !item.hidden)) {
			search.value = group.querySelector('.section-title').textContent.trim();
			search.dispatchEvent(new window.Event('input', { bubbles: true }));
			click(document.querySelector('#settings-matches button'));
			await tick();
			check(group.open && document.activeElement === group.querySelector('summary') && !search.value
				&& groups.filter(item => item.open).length === 1, `search opens and focuses ${group.id} alone`);
		}
		check(groups.every(group => group.hidden || !group.firstElementChild.hidden), 'clearing search restores every available card');
	}
	// A landmark list is a navigation aid: two landmarks under one name make
	// it useless, so the settings groups are plain containers with headings
	// rather than named regions repeating the view names behind the dialog.
	{
		const landmarkName = el => {
			const labelledBy = el.getAttribute('aria-labelledby');
			if (labelledBy) return (document.getElementById(labelledBy)?.textContent || '').trim().toLowerCase();
			return (el.getAttribute('aria-label') || '').trim().toLowerCase();
		};
		// Every view's regions are counted, hidden or not: switching view must
		// not be what keeps a landmark list unambiguous.
		const namedRegions = Array.from(document.querySelectorAll('section[aria-labelledby], section[aria-label], [role="region"]'))
			.map(landmarkName)
			.filter(Boolean);
		const repeated = namedRegions.filter((name, index) => namedRegions.indexOf(name) !== index);
		check(repeated.length === 0, `no two region landmarks share a name with the settings dialog open (${repeated.join(', ')})`);
		check(Array.from(settingsOverlay.querySelectorAll('.settings-group')).every(group => group.tagName === 'DETAILS'),
			'the settings groups are containers with headings, not landmarks of their own');
	}
	// Label in name: a control a speech-input user reads aloud is reachable
	// by the words they can see.
	{
		const visibleName = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
		// Punctuation and case are not part of what a speech-input user says.
		const flattenName = text => (text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
		const controlSelector = 'button[aria-label], a[aria-label], input[aria-label], select[aria-label], textarea[aria-label], summary[aria-label], [role="button"][aria-label], [role="link"][aria-label], [role="tab"][aria-label], [role="checkbox"][aria-label], [role="switch"][aria-label], [role="menuitem"][aria-label]';
		const mismatched = Array.from(document.querySelectorAll(controlSelector))
			.filter(el => !el.closest('[hidden]') && visibleName(el))
			.filter(el => !flattenName(el.getAttribute('aria-label')).includes(flattenName(visibleName(el))))
			.map(el => `${el.id || el.className}: "${visibleName(el)}" / "${el.getAttribute('aria-label')}"`);
		check(mismatched.length === 0, `every named control's accessible name contains its visible text (${mismatched.slice(0, 4).join(' | ')})`);
	}
	{
		const groups = Array.from(settingsOverlay.querySelectorAll('#settings-body > details.settings-group'));
		check(groups.map(group => group.dataset.settingsPage).join(',') === 'settings-walkthrough,settings-evidence,settings-organisation,settings-ai,settings-keyboard,settings-display,settings-setup'
			&& groups.every(group => group.firstElementChild.matches('summary.settings-group-heading')
				&& !group.querySelector('.section-toggle') && !group.querySelector(':scope > .section-body').hidden),
			'the seven groups use native disclosures independently of the Scanning toggles');
		const evidence = document.getElementById('settings-group-evidence');
		evidence.querySelector('summary').click();
		await tick();
		check(evidence.open && storageData.panelSettings.settingsPage === 'settings-evidence', 'expanding Evidence saves the section');
		settingsOverlay.querySelector('#settings-group-display > summary').click();
		await tick();
		check(!evidence.open && storageData.panelSettings.settingsPage === 'settings-display', 'opening Display updates the choice and closes Findings');
	}
	check(!!settingsOverlay.querySelector('#restore-hints-btn')
		&& !!settingsOverlay.querySelector('#sample-targets-list')
		&& !!settingsOverlay.querySelector('#set-theme option[value="system"]')
		&& !!settingsOverlay.querySelector('#tag-strip-toggle'), 'the known settings controls came across with their ids');
	const settingsActionButtons = Array.from(settingsOverlay.querySelectorAll('.settings-title-row button, .settings-footer button'));
	check(settingsActionButtons.length === 1 && settingsActionButtons[0].id === 'settings-close-btn', 'the dialog offers Close and no apply/cancel step');
	// Immediate application survives the move.
	const fixesSetting = settingsOverlay.querySelector('#set-fixes');
	check(!!fixesSetting && fixesSetting.checked, 'the guidance-on-findings setting reads its stored state in the dialog');
	fixesSetting.checked = false;
	change(fixesSetting);
	await tick(); await tick();
	check(storageData.panelSettings.showFixes === false, 'a change inside the dialog still persists to panelSettings immediately');
	fixesSetting.checked = true;
	change(fixesSetting);
	await tick(); await tick();
	// Close is the first control, so Shift+Tab must wrap inside.
	const settingsCloseBtn = settingsOverlay.querySelector('#settings-close-btn');
	settingsCloseBtn.focus();
	const settingsTabEvent = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
	settingsCloseBtn.dispatchEvent(settingsTabEvent);
	check(settingsTabEvent.defaultPrevented && settingsOverlay.contains(document.activeElement) && document.activeElement !== settingsCloseBtn, 'Shift+Tab from Close is contained inside the dialog');
	// Escape closes and hands focus back to the action that opened it.
	document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	await tick();
	check(settingsOverlay.hidden, 'Escape closes the dialog');
	check(!document.body.classList.contains('modal-open'), 'closing releases the panel scroll lock');
	check(document.activeElement === settingsBtn, 'closing returns focus to the Settings action');
	// The backdrop closes it too; a click on the dialog itself does not.
	click(settingsBtn);
	await tick();
	click(settingsOverlay.querySelector('.modal'));
	await tick();
	check(!settingsOverlay.hidden, 'a click inside the dialog leaves it open');
	click(settingsOverlay);
	await tick();
	check(settingsOverlay.hidden, 'clicking the backdrop closes the dialog');
	check(document.activeElement === settingsBtn, 'the backdrop close also returns focus to the Settings action');
	// Close does the same from its own button.
	click(settingsBtn);
	await tick();
	click(settingsOverlay.querySelector('#settings-close-btn'));
	await tick();
	check(settingsOverlay.hidden && document.activeElement === settingsBtn, 'the Close action closes the dialog and returns focus');
	// Settings are not bottom-of-the-Scanning-view work: the same
	// action opens the same dialog from the Guided audit view.
	click(guidedTab);
	await tick();
	settingsBtn.focus();
	click(settingsBtn);
	await tick();
	check(!settingsOverlay.hidden && settingsOverlay.contains(document.activeElement), 'the Guided audit view opens the same settings dialog');
	document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	await tick();
	check(settingsOverlay.hidden, 'Escape closes the dialog opened from the Guided audit view');
	click(scanTab);
	await tick();

	// 6b. Screen estate: the open-in-a-window preference is
	// a Settings toggle the worker reads, and the docked header button keeps
	// its pop-out label (the popped-out window relabels it to dock back).
	const openWindowSetting = document.querySelector('#settings-modal-overlay #set-open-window');
	check(!!openWindowSetting && !openWindowSetting.checked, 'the open-in-a-window setting exists and defaults off');
	if (openWindowSetting) {
		openWindowSetting.checked = true;
		change(openWindowSetting);
		await tick(); await tick();
		check(storageData.panelSettings.openInWindow === true, 'the open-in-a-window choice persists in panelSettings');
		openWindowSetting.checked = false;
		change(openWindowSetting);
		await tick();
	}
	check((document.getElementById('open-window-btn').textContent || '').trim() === copyText('window.open'), 'the docked header button still offers Open in a window');

	// The side panel narrows the page, so the Scanning view says so and
	// points to the header's Open in a window, which large text puts
	// behind More; the hint has no window button of its own.
	const captureHint = document.getElementById('capture-width-hint');
	check(!!captureHint && !captureHint.hidden, 'the side panel shows the capture-width hint');
	check(!!captureHint && captureHint.querySelector('span').textContent.trim() !== '' && captureHint.textContent.includes(copyText('window.open')), 'the capture-width hint states the consequence and names the header’s window button');
	check(!!captureHint && !captureHint.querySelector('#capture-width-open-window'), 'the capture-width hint carries no window button of its own');
	check(!!captureHint && captureHint.querySelector('span').textContent.includes(copyText('header.more')), 'the capture-width hint names the More menu that holds the window button at large text');
	check(!!captureHint && !/open the Scanner in its own window\./i.test(captureHint.querySelector('span').textContent), 'the hint text leaves the remedy to its action rather than repeating it');
	check(!!captureHint && !/open the panel in its own window/i.test(captureHint.textContent), 'the hint no longer says only "the panel" opens');
	// No section explainers: no What-is-this
	// disclosures anywhere in the panel, and the two load-bearing statements
	// survive as plain inline hint lines.
	{
		check(!document.querySelector('.section-info-btn, .section-info'), 'no section explainer disclosures remain anywhere in the panel');
		check(!document.getElementById('info-results') && !document.getElementById('info-export') && !document.getElementById('info-review'), 'the section explainer bodies are gone');
		const panelText = document.body.textContent;
		check(!/What is this\?/.test(panelText), 'no What is this? control is rendered');
		check(!/How this works/.test(panelText), 'helper cards carry no how-it-works disclosure');
		const helperHint = document.querySelector('#helpers-list .helper-card .helper-body > .section-hint');
		check(!!helperHint && helperHint.textContent.trim().length > 0, 'each helper card states what it does as a plain inline line');
		// The one hint the export section may carry is the dismissible
		// capture-width callout, which governs the screenshots the export
		// takes. Anything else is an explainer that has to earn its place.
		const exportHints = Array.from(document.querySelectorAll('#export-body > .section-hint'));
		check(exportHints.every(hint => hint.id === 'capture-width-hint' && !!hint.querySelector('#capture-width-dismiss')),
			'the export section carries no always-available hint');
		check(!/not a gate/.test(panelText), 'the export gate explainer line is gone');
		// The export consequence of leaving a check manually is stated on the
		// item when that outcome is chosen, so the section carries no
		// standing explainer; the tutorial teaches it once.
		check(!document.querySelector('#review-body > .section-hint'), 'the manual-checks section carries no standing explainer');
		check(/Will export as a manual-check reminder/.test(window.ScannerContent.text('review.status.manual')), 'the manual outcome states its export consequence where it is chosen');
		check(!/Advisory results – not WCAG violations/.test(panelText), 'the advisory explainer line is gone');
		check(!/A keyboard shortcut can be set at/.test(panelText), 'the Add this page shortcut hint is gone');
		check(!/Recorded pages are also scanned in the background/.test(panelText), 'the record-and-scan background hint is gone');
		const addPageBtn = document.getElementById('add-page-btn');
		const recordBtn = document.getElementById('record-toggle-btn');
		check(!!addPageBtn && !addPageBtn.hasAttribute('aria-describedby'), 'Add this page carries no dangling aria-describedby');
		check(!!recordBtn && !recordBtn.hasAttribute('aria-describedby'), 'Record and scan pages carries no dangling aria-describedby');
	}

	// First-paint boot: boot.js is the first
	// script the panel loads, its prefetch was consumed by the initial
	// loadState (cleared marker), and a stored explicit theme applies at
	// boot rather than after all modules parse.
	{
		const panelHtml = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
		const firstScript = (panelHtml.match(/<script src="([^"]+)"/) || [])[1];
		check(firstScript === 'boot.js', 'boot.js is the first script the panel page loads');
		check(window.__scannerBootStorage === null, 'the initial load consumed the boot prefetch');
	}
	const captureDismiss = captureHint && captureHint.querySelector('#capture-width-dismiss');
	check(!!captureDismiss, 'the capture-width hint offers a visible Dismiss action');
	check(!!captureDismiss && (captureDismiss.getAttribute('aria-label') || '').trim() !== '' && captureDismiss.getAttribute('aria-label') !== captureDismiss.textContent.trim(), 'the Dismiss action scopes its accessible name to the hint');
	if (captureDismiss) {
		click(captureDismiss);
		await tick();
		check(captureHint.hidden, 'dismissing hides the hint');
		check(!!((storageData.panelSettings || {}).dismissedNotices || {})['capture-width'], 'the dismissal persists in panel settings');
		// The restore route now runs through the settings dialog.
		document.getElementById('settings-btn').focus();
		click(document.getElementById('settings-btn'));
		await tick();
		const restoreBtn = document.querySelector('#settings-modal-overlay #restore-hints-btn');
		check(!!restoreBtn, 'Restore dismissed hints lives in the settings dialog');
		click(restoreBtn);
		await tick();
		check(!captureHint.hidden, 'Restore dismissed hints brings the hint back');
		check(Object.keys((storageData.panelSettings || {}).dismissedNotices || {}).length === 0, 'restoring clears the dismissed-notice map');
		check((document.getElementById('settings-status').textContent || '').trim() === copyText('settings.hintsRestored'), 'the restore outcome is announced inside the dialog');
		click(document.querySelector('#settings-modal-overlay #settings-close-btn'));
		await tick();
		check(document.getElementById('settings-modal-overlay').hidden, 'the dialog closes again after restoring');
	}

	// 6c. The bridge send leads the export actions,
	// the file export states its outcome plainly, and the advisory notes
	// drop the "never blocked" clause (the section hint already says it).
	const exportBtn = document.getElementById('export-btn');
	const bridgeBtn = document.getElementById('bridge-send-btn');
	check(!!(bridgeBtn.compareDocumentPosition(exportBtn) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'Send to Workbench tab renders before Export as JSON');
	// One primary control per view: Scan this page owns the Scanning view's
	// primary weight, so the hand-off leads its row at secondary weight and
	// the file export sits at ghost weight.
	check(bridgeBtn.classList.contains('btn-secondary') && !bridgeBtn.classList.contains('btn-primary'), 'Send to Workbench tab leads the export actions at secondary weight');
	check(exportBtn.classList.contains('btn-ghost') && !exportBtn.classList.contains('btn-primary'), 'Export as JSON sits at ghost weight');
	// Every visible accent-filled button counts, whatever its size: a small
	// primary beside the view's primary is two accents on one surface, which
	// is the thing the budget forbids.
	['view-scanning', 'view-guided'].forEach(viewId => {
		const primaries = Array.from(document.querySelectorAll(`#${viewId} .btn-primary`)).filter(b => !b.closest('[hidden]'));
		check(primaries.length <= 1, `${viewId} shows at most one primary control (${primaries.map(b => b.id || b.textContent.trim()).join(', ') || 'none'})`);
	});
	check(document.getElementById('scan-btn').classList.contains('btn-primary'), 'Scan this page keeps the Scanning view primary weight');
	// The capture-width hint governs the screenshots the export carries, so it
	// reads as a callout above the export controls and leaves the Scanning
	// view's primary action at the top of its view.
	const captureHintInExport = document.getElementById('capture-width-hint');
	check(!!captureHintInExport && captureHintInExport.closest('#export-body') === document.getElementById('export-body'), 'the capture-width hint sits in the export section it governs');
	check(!!captureHintInExport && !!(captureHintInExport.compareDocumentPosition(exportBtn) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the capture-width hint precedes the export controls in reading order');
	// The download status names the next action: the Workbench import route.
	{
		const urlApi = window.URL;
		const hadCreate = urlApi.createObjectURL;
		const anchorClick = window.HTMLAnchorElement.prototype.click;
		let anchorClicks = 0;
		urlApi.createObjectURL = () => 'blob:fettle-export';
		urlApi.revokeObjectURL = () => {};
		window.HTMLAnchorElement.prototype.click = function () { anchorClicks += 1; };
		click(exportBtn);
		await tick();
		const downloadStatus = document.getElementById('export-status');
		check(anchorClicks === 1, 'Export as JSON starts one download');
		check(!!downloadStatus && matchesCopy(downloadStatus.textContent, 'export.downloaded', { counts: ANY_VALUE }) && /\d/.test(downloadStatus.textContent), 'the download status confirms the export and its counts');
		// The revoke stub stays: the panel releases the object URL on a timer
		// that fires after this block.
		urlApi.createObjectURL = hadCreate;
		window.HTMLAnchorElement.prototype.click = anchorClick;
	}
	const warningBox = document.querySelector('#export-warnings .export-warning');
	check(!!warningBox && !/never blocked/.test(warningBox.textContent), 'the advisory notes lead with plain Worth knowing wording');
	const exportedAtWarning = window.ScannerExport.buildScannerExport(storageData.session);
	const unresolvedExportedReviews = exportedAtWarning.reviewItems.filter(item => item.disposition === 'unresolved').length;
	const exportCounts = document.querySelector('#export-warnings .export-counts');
	check(!!exportCounts && !/manual check|unresolved/.test(exportCounts.textContent) && unresolvedExportedReviews > 0
		&& !!warningBox && warningBox.textContent.includes(unresolvedExportedReviews === 1
			? copyText('export.unresolvedOne')
			: copyText('export.unresolved', { count: unresolvedExportedReviews })),
	'the export states unresolved manual checks once, in the note, counted from the exported review ledger');

	// 6d. Helpers: the tab-stop start resets the page's focus starting point
	// to the top (announced on the card), structure results
	// navigate to their elements, evidence drives Recommended findings, and
	// logging ends with a focused route to the results.
	const tabStopsCard = document.querySelector('#helper-tabStops');
	check(!/moves keyboard focus to the top of the page/.test(tabStopsCard.textContent), 'the tab-stop card claims no focus move on start');
	sentMessages.length = 0;
	click(tabStopsCard.querySelector('button[data-helper-act="tab-start"]'));
	await tick();
	const startMsg = sentMessages.find(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start');
	check(!!startMsg && startMsg.extra && startMsg.extra.resetPageTabStart === true, 'the helper start asks for the page tab-start to be reset to the top');
	// The helper card's Start is the panel's one start: the shared line and
	// the hand-back — the panel closes so the page takes focus.
	const helperStartStatus = tabStopsCard.querySelector('[data-role="helper-status"]');
	check(!!helperStartStatus && helperStartStatus.textContent === RECORDING_STARTED_LINE, 'the helper Start speaks the shared recording line');
	// The same hand-back arms the worker to recover the keyboard once the
	// panel has closed.
	const helperStartIdx = sentMessages.findIndex(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start');
	const helperArmIdx = sentMessages.findIndex(m => m && m.type === 'scanner:focus-handover-arm');
	check(helperArmIdx > -1 && helperArmIdx > helperStartIdx, 'the helper-card Start arms the focus handover once the recorder is running');
	check(recordingClosedPanel === 1, 'the panel is still open while the helper Start announcement is being made');
	await settleRecordClose();
	check(recordingClosedPanel === 2, 'a helper Start that succeeded closes the panel too');

	const structureCard = document.querySelector('#helper-structure');
	check(!structureCard.querySelector('[data-role="helper-presets"] .guided-summary-note')
		&& structureCard.querySelectorAll('[data-role="helper-presets"] button[data-preset-id]').length === window.ScannerHelpers.helperById('structure').findingPresets.length,
		'with no evidence, the full preset list renders under Log a finding');
	click(structureCard.querySelector('button[data-helper-act="structure-review"]'));
	await tick(); await tick();
	const headingBtn = structureCard.querySelector('button[data-helper-act="show-element"][data-selector="h2.empty"]');
	check(!!headingBtn, 'a heading in the outline is a button that navigates to it on the page');
	check(!!structureCard.querySelector('button[data-helper-act="show-element"][data-selector="nav.primary"]'), 'a landmark row navigates to its element too');

	/* 6d-i. Glanceable outline: a level chip and a clamped indent class per
	   row, a flat list on both surfaces, and no bypass link on a short
	   outline. The row markup and its scroll-only action are unchanged. */
	const shortOutlineRow = headingBtn.closest('li');
	check(shortOutlineRow.classList.contains('lvl-2'), 'an H2 row carries the clamped lvl-2 indent class');
	check(!shortOutlineRow.getAttribute('style'), 'outline depth is a class, not an inline offset');
	const shortBadge = shortOutlineRow.querySelector('.level-badge');
	check(!!shortBadge && shortBadge.textContent.trim() === 'H2', 'the outline row leads with an H2 level chip');
	check(!shortOutlineRow.classList.contains('outline-break'), 'a row with no hierarchy break carries no break accent class');
	const landmarkRow = structureCard.querySelector('button[data-selector="nav.primary"]').closest('li');
	const landmarkBadge = landmarkRow.querySelector('.level-badge');
	check(!!landmarkBadge && landmarkBadge.textContent.trim() === 'navigation', 'a landmark row leads with its role as a chip');
	check(!!landmarkRow.querySelector('.placeholder-note'), 'an unlabelled landmark still says so in the row text');
	const structureResults = structureCard.querySelector('[data-role="helper-results"]');
	check(!!structureResults.querySelector('ul.helper-landmark-list'), 'the landmarks list carries the no-bullets class');
	check(!structureResults.querySelector('ul.helper-outline ul, ul.helper-landmark-list ul'), 'neither list nests – a broken hierarchy is never healed by the markup');
	check(!structureResults.querySelector('a.section-skip'), 'a short outline gets no bypass link');

	/* 6d-ii. A long outline earns the bypass link, and a level skip draws the
	   break accent on the row it marks – never on its neighbours. */
	const longOutline = [
		{ level: 1, text: 'Welcome', selector: 'h1.main', hidden: false, flags: [] },
		{ level: 4, text: 'Jumped past two levels', selector: 'h4.skip', hidden: false, flags: [{ type: 'level-skip', message: 'This heading jumps from level 1 to level 4.' }] },
		{ level: 2, text: '', selector: 'h2.empty', hidden: false, flags: [{ type: 'empty-heading', message: 'This heading is empty.' }] },
	];
	for (let n = 0; n < 9; n++) {
		longOutline.push({ level: 3, text: `Section ${n + 1}`, selector: `h3.s${n}`, hidden: false, flags: [] });
	}
	stubStructureResponse = {
		ok: true,
		headings: longOutline.map(h => ({ level: h.level, text: h.text, selector: h.selector })),
		landmarks: [{ selector: 'nav.primary', role: 'navigation', label: '', order: 1 }],
		analysis: { outline: longOutline, pageFlags: [], landmarkFlags: [] },
	};
	click(structureCard.querySelector('button[data-helper-act="structure-review"]'));
	await tick(); await tick();
	const longSkip = structureResults.querySelector('a.section-skip');
	check(!!longSkip && (longSkip.textContent.match(/\d+/g) || []).join(',') === String(longOutline.length), 'a long outline offers a bypass link naming the number of headings');
	check(!!longSkip && longSkip.dataset.skipToSelector === '#helper-presets-structure', 'the outline bypass link lands on this card’s own actions');
	check(!!document.querySelector('#helper-presets-structure[tabindex="-1"]'), 'the helper actions container can take focus from the bypass link');
	click(longSkip);
	await tick();
	check(document.activeElement === document.getElementById('helper-presets-structure'), 'following the outline bypass link moves focus to the helper actions');
	const h1Row = structureResults.querySelector('button[data-selector="h1.main"]').closest('li');
	const skipRow = structureResults.querySelector('button[data-selector="h4.skip"]').closest('li');
	check(h1Row.querySelector('.level-badge').textContent.trim() === 'H1', 'the H1 row leads with an H1 level chip');
	check(h1Row.classList.contains('lvl-1') && skipRow.classList.contains('lvl-4'), 'each row carries the indent class for its own level');
	check(skipRow.classList.contains('outline-break'), 'a level-skip row carries the break accent class');
	check(!h1Row.classList.contains('outline-break'), 'the row before a skip keeps no break accent');
	check(!!skipRow.querySelector('button[data-helper-act="show-element"][data-selector="h4.skip"]'), 'a flagged outline row still scrolls to its element and nothing more');

	// Back to the short outline so the preset checks below read the seeded
	// empty-heading evidence.
	stubStructureResponse = {
		ok: true,
		headings: [{ level: 2, text: '', selector: 'h2.empty' }],
		landmarks: [{ selector: 'nav.primary', role: 'navigation', label: '', order: 1 }],
		analysis: {
			outline: [{ level: 2, text: '', selector: 'h2.empty', hidden: false, flags: [{ type: 'empty-heading', message: 'This heading is empty.' }] }],
			pageFlags: [],
			landmarkFlags: [],
		},
	};
	click(structureCard.querySelector('button[data-helper-act="structure-review"]'));
	await tick(); await tick();

	const presetsHolder = structureCard.querySelector('[data-role="helper-presets"]');
	check(!!presetsHolder.querySelector('.helper-log-label .guided-summary-note'), 'flagged evidence surfaces Recommended findings with the detected-automatically caveat');
	const recommendedBtn = presetsHolder.querySelector('.finding-actions button[data-preset-id="heading-labels"]');
	check(!!recommendedBtn && !recommendedBtn.closest('details.helper-more-presets'), 'the empty-heading flag recommends the unclear-headings preset up front');
	const morePresets = presetsHolder.querySelector('details.helper-more-presets');
	check(!!morePresets && !morePresets.open && !!morePresets.querySelector('button[data-preset-id="heading-structure"]'), 'the remaining presets sit behind a closed Log another finding disclosure');
	click(recommendedBtn);
	await tick();
	const logBtn = structureCard.querySelector('button[data-helper-act="log-finding"]');
	check(!!logBtn, 'choosing a recommended finding opens the prefilled log form');
	// The budget is counted with a helper form open, the state that puts a
	// second committing action on the Scanning view beside Scan this page.
	{
		const primaries = Array.from(document.querySelectorAll('#view-scanning .btn-primary')).filter(b => !b.closest('[hidden]'));
		check(primaries.length <= 1, `the Scanning view keeps one accent with a helper form open (${primaries.map(b => b.id || b.textContent.trim()).join(', ') || 'none'})`);
	}
	click(logBtn);
	await tick(); await tick();
	const loggedNote = structureCard.querySelector('[data-role="helper-form"]');
	check(loggedNote.textContent.includes(copyText('guided.review.loggedWithShot')), 'logging confirms what happened, in place of the destroyed form');
	const goResultsBtn = loggedNote.querySelector('button[data-helper-act="go-results"]');
	check(!!goResultsBtn && document.activeElement === goResultsBtn, 'focus lands on the Go to the results route after logging');
	click(goResultsBtn);
	await tick();
	check(document.activeElement === document.getElementById('results-region'), 'Go to the results focuses the results section');

	/* 6d-iii. Reading order rides the structure review: the worker's
	   analysis comes back beside the outline, only the blocks read out of
	   visual order are listed, and their flag recommends the 1.3.2 preset. */
	stubStructureInspection = window.eval(`ScannerHelpers.analyseReadingOrder(${JSON.stringify({
		blocks: [
			{ order: 1, selector: '#second', tag: 'p', text: 'Second on screen', rect: { x: 0, y: 200, width: 300, height: 20 } },
			{ order: 2, selector: '#first', tag: 'p', text: 'First on screen', rect: { x: 0, y: 100, width: 300, height: 20 } },
		],
	})})`);
	inspectRequests.length = 0;
	click(structureCard.querySelector('button[data-helper-act="structure-review"]'));
	await tick(); await tick();
	check(inspectRequests.some(m => m.type === 'scanner:helper-inspect' && m.helperId === 'structure' && m.command === 'helper:structure-collect'),
		'Review structure reads the page through the inspect route, which records the reading order');
	check(Array.from(structureResults.querySelectorAll('.helper-note')).some(note => (note.textContent.match(/\d+/g) || []).join(',') === '2,1'), 'the reading-order summary names the blocks read out of visual order');
	check(!!structureResults.querySelector('button[data-helper-act="show-element"][data-selector="#first"]')
		&& !structureResults.querySelector('button[data-helper-act="show-element"][data-selector="#second"]'),
	'only the flagged block is listed, as a row that scrolls to it');
	check(!!structureCard.querySelector('[data-role="helper-presets"] .finding-actions button[data-preset-id="reading-order"]'),
		'a reading-order flag recommends the reading-order preset up front');
	check(!!structureCard.querySelector('button[data-helper-act="reading-order-overlay"]'), 'the structure card offers Show reading order');
	stubStructureInspection = null;
	click(structureCard.querySelector('button[data-helper-act="structure-review"]'));
	await tick(); await tick();

	/* 6d-iv. The page inspectors: a card each, the two probes stating what
	   they do to the page before their buttons, read-only lists that never
	   run a probe, and flagged evidence that says where its review items
	   went and recommends its preset. */
	const inspectorCards = ['hoverContent', 'charKeys', 'tables', 'media', 'liveRegions', 'multipleWays'];
	inspectorCards.forEach(id => check(!!document.querySelector(`#helper-${id}`), `the ${id} inspector renders its own helper card`));
	{
		const hoverCard = document.querySelector('#helper-hoverContent');
		const hoverText = hoverCard.textContent;
		check(orderedIn(hoverText, 'The probe moves the pointer over each likely trigger', 'Probe hover and focus'),
		'the hover probe states what it does to the page before its button');
		const keysCard = document.querySelector('#helper-charKeys');
		check(orderedIn(keysCard.textContent, 'The probe presses each letter, number and punctuation key', 'Probe single-key shortcuts'),
		'the key probe states what it does to the page before its button');
		inspectorCards.forEach(id => {
			const card = document.querySelector(`#helper-${id}`);
			check(card.querySelectorAll('.finding-actions .btn-secondary:not([hidden])').length === 1, `the ${id} card has one main action`);
		});

		const tablesEvidence = {
			ok: true,
			tables: [
				{ selector: '#prices', html: '<table id="prices">', name: 'Prices', presentational: false, rows: 3, cols: 3, thCount: 0, sample: [] },
				{ selector: '#people', html: '<table id="people">', name: '', presentational: false, rows: 2, cols: 2, thCount: 2, cellsChecked: 2, cellsWithoutHeaders: 0, sample: [{ cell: 'Ada', headers: ['Name'] }] },
			],
			total: 2,
		};
		stubInspectResponses['helper:tables-collect'] = Object.assign({}, tablesEvidence, { inspection: window.eval(`ScannerHelpers.analyseTables(${JSON.stringify(tablesEvidence)})`) });
		inspectRequests.length = 0;
		const tablesCard = document.querySelector('#helper-tables');
		click(tablesCard.querySelector('button[data-helper-act="inspect-collect"]'));
		await tick(); await tick();
		check(inspectRequests.some(m => m.type === 'scanner:helper-inspect' && m.helperId === 'tables' && m.command === 'helper:tables-collect'),
			'Inspect tables asks the worker to read the tables and record what it flags');
		check((tablesCard.querySelector('[data-role="helper-status"]').textContent.match(/\d+/g) || []).join(',') === '2,1',
			'the status line counts the tables and says where the flagged one went');
		check(!!tablesCard.querySelector('button[data-helper-act="show-element"][data-selector="#prices"]'), 'each table is a row that scrolls to it on the page');
		check(/Ada.*Name/.test(tablesCard.querySelector('[data-role="helper-results"]').textContent), 'sample cells are read with the headers tied to them');
		check(!!tablesCard.querySelector('[data-role="helper-presets"] .finding-actions button[data-preset-id="table-no-headers"]')
			&& !tablesCard.querySelector('[data-role="helper-presets"] details.helper-more-presets .finding-actions button[data-preset-id="table-no-headers"]'),
		'a table with no header cells recommends the no-headers preset up front');

		const hoverEvidence = { ok: true, candidates: [{ selector: '#help', tag: 'button', name: 'Help', kind: 'describedby', focusable: true }], total: 1, probes: null };
		stubInspectResponses['helper:hover-collect'] = Object.assign({}, hoverEvidence, { inspection: window.eval(`ScannerHelpers.analyseHoverContent(${JSON.stringify(hoverEvidence)})`) });
		inspectRequests.length = 0;
		click(document.querySelector('#helper-hoverContent button[data-helper-act="inspect-collect"]'));
		await tick(); await tick();
		check(inspectRequests.some(m => m.command === 'helper:hover-collect') && !inspectRequests.some(m => m.command === 'helper:hover-probe'),
			'listing the likely triggers never runs the hover probe');
		const probedEvidence = Object.assign({}, hoverEvidence, { probes: [{ selector: '#help', appearedOnHover: true, appearedOnFocus: false, dismissedByEscape: false, staysOnPointerMove: true }] });
		stubInspectResponses['helper:hover-probe'] = Object.assign({}, probedEvidence, { inspection: window.eval(`ScannerHelpers.analyseHoverContent(${JSON.stringify(probedEvidence)})`) });
		click(document.querySelector('#helper-hoverContent button[data-helper-act="hover-probe"]'));
		await tick(); await tick();
		check(inspectRequests.some(m => m.command === 'helper:hover-probe'), 'Probe hover and focus runs the probe');
		const hoverPresets = document.querySelector('#helper-hoverContent [data-role="helper-presets"]');
		check(!!hoverPresets.querySelector('.finding-actions button[data-preset-id="hover-not-on-focus"]')
			&& !!hoverPresets.querySelector('.finding-actions button[data-preset-id="hover-not-dismissible"]'),
		'hover-only and Escape flags recommend their presets');

		inspectRequests.length = 0;
		click(document.querySelector('#helper-charKeys button[data-helper-act="keys-probe"]'));
		await tick(); await tick();
		check(document.querySelector('#helper-charKeys [data-role="helper-status"]').textContent === copyText('helper.keys.stopped'),
			'a key probe the page stops answering names the likely cause and the next step');

		const liveCard = document.querySelector('#helper-liveRegions');
		const liveStart = { ok: true, regions: [], total: 0, events: [], watching: true };
		stubInspectResponses['helper:live-watch-start'] = Object.assign({}, liveStart, { inspection: window.eval(`ScannerHelpers.analyseLiveRegions(${JSON.stringify(liveStart)})`) });
		click(liveCard.querySelector('button[data-helper-act="live-watch-start"]'));
		await tick(); await tick();
		check(liveCard.querySelector('button[data-helper-act="live-watch-start"]').hidden && !liveCard.querySelector('button[data-helper-act="live-watch-stop"]').hidden,
			'while the page is watched, Stop watching takes the place of Start');
		check(liveCard.querySelector('[data-role="helper-status"]').textContent === copyText('helper.live.watching'), 'starting the watch names the next step');
		const liveStop = { ok: true, regions: [], total: 0, events: [{ selector: '.toast', text: 'Saved', inRegion: false, looksLikeStatus: true }], watching: false };
		stubInspectResponses['helper:live-watch-stop'] = Object.assign({}, liveStop, { inspection: window.eval(`ScannerHelpers.analyseLiveRegions(${JSON.stringify(liveStop)})`) });
		click(liveCard.querySelector('button[data-helper-act="live-watch-stop"]'));
		await tick(); await tick();
		check(!liveCard.querySelector('button[data-helper-act="live-watch-start"]').hidden, 'stopping the watch brings Start back');
		check(liveCard.querySelector('[data-role="helper-results"]').textContent.includes('Saved') && !!liveCard.querySelector('[data-role="helper-results"] .helper-flag'), 'a message outside any live region is listed with what to check');
		check(!/Recommended findings/.test(liveCard.querySelector('[data-role="helper-presets"]').textContent), 'the live-region card stays advisory and recommends no finding');

		stubMultipleWaysResponse = { ok: true, page: 'not-scanned', analysis: window.eval(`ScannerHelpers.analyseMultipleWays(${JSON.stringify({ 'https://example.test/a': { url: 'https://example.test/a', consistency: { title: 'A', ways: { navigation: 1 } } } })})`) };
		click(document.querySelector('#helper-multipleWays button[data-helper-act="ways-add"]'));
		await tick(); await tick();
		const waysStatus = document.querySelector('#helper-multipleWays [data-role="helper-status"]').textContent;
		const waysAdd = document.querySelector('#helper-multipleWays button[data-helper-act="ways-add"]').textContent.trim();
		check((waysStatus.match(/\d+/g) || [])[0] === '1'
			&& matchesCopy(waysStatus, 'helper.ways.notScanned', { line: ANY_VALUE }) && waysStatus.includes(waysAdd),
			'adding an unscanned page gives the sample’s result first, then says to scan the page and add it again');
		check(!!document.querySelector('#helper-multipleWays [data-role="helper-results"] .helper-flag'), 'a sample page with one way is flagged');
	}

	// 6e. The 320 px reflow walkthrough helper: explicit arming with the
	// consequence stated first, one by-eye check at a time, and an advance
	// that answers nothing.
	const reflow320Card = document.querySelector('#helper-reflow320');
	check(!!reflow320Card, 'the 320 px reflow walkthrough renders its own helper card');
	check(['.section-hint', '.guided-record-consequence'].every(selector => {
		const note = reflow320Card.querySelector(selector);
		const control = reflow320Card.querySelector('button[data-helper-act="reflow320-arm"]');
		return !!note && note.textContent.trim() !== '' && !!control
			&& Boolean(note.compareDocumentPosition(control) & window.Node.DOCUMENT_POSITION_FOLLOWING);
	}),
	'the card states the move and the close-by-hand consequence before the control');
	// The window move lives in the hint and the close-by-hand hazard in the
	// consequence paragraph — each stated once, neither repeating the other.
	check((reflow320Card.textContent.match(/temporary/g) || []).length === 1,
		'the temporary-window move is stated once, not repeated across hint and consequence');
	const armBtn = reflow320Card.querySelector('button[data-helper-act="reflow320-arm"]');
	const disarmBtn = reflow320Card.querySelector('button[data-helper-act="reflow320-disarm"]');
	check(!!armBtn, 'the arming control reads Open 320 px view');
	check(!!disarmBtn, 'the restore control is offered beside it');
	check(!reflow320Card.querySelector('button[data-helper-act="reflow320-next"]'), 'no check is shown until the view is opened');

	// A polite refusal renders the panel's own wording on the helper card.
	stubReflow320Refusal = 'at-safe';
	click(armBtn);
	await tick(); await tick();
	check(reflow320Card.querySelector('[data-role="helper-status"]').classList.contains('is-error')
		&& reflow320Card.querySelector('[data-role="helper-status"]').textContent.trim() !== ''
		&& reflow320Card.querySelector('[data-role="helper-status"]').textContent !== copyText('error.reflow320'),
		'an AT-safe refusal is worded on the helper card');
	check(!stubReflow320, 'a refused arm leaves nothing armed');

	stubReflow320Refusal = null;
	click(armBtn);
	await tick(); await tick();
	const reflow320Results = reflow320Card.querySelector('[data-role="helper-results"]');
	check((reflow320Results.querySelector('.helper-note').textContent.match(/\d+/g) || []).join(',') === '1,4', 'the armed card counts the check the auditor is on');
	const firstStep = window.ScannerHelpers.walkthroughStep('reflow320', 0).step;
	check(reflow320Results.textContent.includes(firstStep.prompt), 'the armed card shows the first check prompt');
	const logFailureBtn = reflow320Results.querySelector('button[data-helper-act="preset"]');
	const nextCheckBtn = reflow320Results.querySelector('button[data-helper-act="reflow320-next"]');
	check(!!logFailureBtn && logFailureBtn.dataset.presetId === firstStep.presetId,
	'Log a finding opens the current check’s own preset');
	check(!!nextCheckBtn, 'the advance control is offered beside it');

	// Advancing moves the walkthrough on and writes nothing: no answer, no
	// finding, no session change.
	const sessionBeforeAdvance = JSON.stringify(storageData.session);
	sentMessages.length = 0;
	click(nextCheckBtn);
	await tick(); await tick();
	check((reflow320Results.querySelector('.helper-note').textContent.match(/\d+/g) || []).join(',') === '2,4', 'Looks fine moves on to the next check');
	check(JSON.stringify(storageData.session) === sessionBeforeAdvance, 'advancing the walkthrough answers nothing in the session');
	check(!sentMessages.some(m => m && m.type === 'scanner:helper-log-finding'), 'advancing the walkthrough logs no finding');

	// Recommended findings: only what the 320 px read can see.
	check(!reflow320Card.querySelector('[data-role="helper-presets"] .guided-summary-note')
		&& reflow320Card.querySelectorAll('[data-role="helper-presets"] button[data-preset-id]').length === window.ScannerHelpers.helperById('reflow320').findingPresets.length,
		'with no automated evidence the full preset list renders under Log a finding');
	stubReflow320Diff = { horizontalOverflowPx: 140, newlyClipped: [], offenders: [], offendersCapped: false, hasEvidence: true };
	click(reflow320Results.querySelector('button[data-helper-act="reflow320-next"]'));
	await tick(); await tick();
	const reflow320Presets = reflow320Card.querySelector('[data-role="helper-presets"]');
	check(!!reflow320Presets.querySelector('.helper-log-label .guided-summary-note'),
		'detected overflow surfaces Recommended findings with the detected-automatically caveat');
	const recommendedReflowBtn = reflow320Presets.querySelector('button[data-preset-id="reflow-horizontal-scroll"]');
	check(!!recommendedReflowBtn && !recommendedReflowBtn.closest('details.helper-more-presets'),
		'the two-dimensional-scrolling preset is offered up front');
	check(!!reflow320Presets.querySelector('details.helper-more-presets button[data-preset-id="reflow-overlap"]'),
		'overlap stays behind the Log another finding disclosure – nothing measures it');

	// Logging a failure WHILE the view is armed: the page's tab is in the
	// popup, so the active tab is the parked placeholder — the finding must
	// attach to the audited page the armed state names, and the capture
	// option stays offered (captures shoot the popup at 320 px).
	focusListeners.forEach(fn => fn());
	await tick(); await tick();
	check(document.getElementById('current-page-line').textContent.includes(copyText('page.notScannable')),
		'while armed, the active-tab line honestly shows the placeholder');
	click(recommendedReflowBtn);
	await tick();
	const reflowForm = reflow320Card.querySelector('[data-role="helper-form"]');
	const reflowLogBtn = reflowForm && reflowForm.querySelector('button[data-helper-act="log-finding"]');
	check(!!reflowLogBtn, 'the recommended reflow preset opens its log form while armed');
	const reflowCaptureBox = reflowForm && reflowForm.querySelector('[data-role="helper-capture"]');
	check(!!reflowCaptureBox && reflowCaptureBox.checked, 'the evidence screenshot option stays offered while armed');
	sentMessages.length = 0;
	click(reflowLogBtn);
	await tick(); await tick();
	const reflowLogMsg = sentMessages.find(m => m && m.type === 'scanner:helper-log-finding');
	check(!!reflowLogMsg && reflowLogMsg.finding && reflowLogMsg.finding.pageUrl === 'https://example.test/',
		'the logged failure attaches to the audited page the armed state names, not the placeholder');
	check(!!reflowLogMsg && reflowLogMsg.finding.pageTitle === 'Example',
		'the logged failure carries the audited page title');
	check(!!reflowLogMsg && reflowLogMsg.capture === 'viewport',
		'the logged failure still asks for the viewport capture');

	click(disarmBtn);
	await tick(); await tick();
	check(!reflow320Card.querySelector('button[data-helper-act="reflow320-next"]'), 'restoring the view clears the walkthrough from the card');
	check(!reflow320Card.querySelector('[data-role="helper-status"]').classList.contains('is-error')
		&& reflow320Card.querySelector('[data-role="helper-status"]').textContent.trim() !== '',
		'restoring says where the page went');
	stubReflow320Diff = { horizontalOverflowPx: 0, newlyClipped: [], offenders: [], offendersCapped: false, hasEvidence: false };
	// The restore focuses the original window again — the current-page line
	// returns to the audited page for the checks that follow.
	focusListeners.forEach(fn => fn());
	await tick(); await tick();
	check(/Example/.test(document.getElementById('current-page-line').textContent),
		'restoring the view brings the current-page line back to the audited page');

	// 7. Record and scan pages as I browse. Starting a recording
	// announces that the page the auditor is already on is collected too (the
	// worker seeds it through the same visited-page path as navigations).
	const recordToggleBtn = document.getElementById('record-toggle-btn');
	const recordBanner = document.getElementById('record-banner');
	const recordBannerControls = document.getElementById('record-banner-controls');
	const recordBannerInFlight = document.getElementById('record-banner-inflight');
	const recordWaitOverlay = document.getElementById('record-wait-modal-overlay');
	// Idle: no banner, and the toggle sits in the Sample pages row as a ghost.
	check(!!recordBanner && recordBanner.hidden, 'the recording banner is absent while no recording runs');
	check(!!recordBannerControls && !recordBannerControls.contains(recordToggleBtn), 'the toggle stays in the Sample pages row while no recording runs');
	check(recordToggleBtn.classList.contains('btn-secondary') && !recordToggleBtn.classList.contains('btn-tonal'), 'the idle recording button has an outline');
	check(!!recordWaitOverlay && recordWaitOverlay.hidden, 'the stop guard dialog starts closed');
	// The banner rides at the top of the panel rather than scrolling away with
	// the section the control sits in when idle.
	const recordBannerRule = (cssText.match(/\.record-banner\s*\{[^}]*\}/) || [''])[0];
	check(/position\s*:\s*sticky/.test(recordBannerRule) && /top\s*:\s*0/.test(recordBannerRule), 'the recording banner is sticky at the top of the panel');
	check(!document.getElementById('view-scanning').contains(recordBanner) && !document.getElementById('view-guided').contains(recordBanner), 'the banner sits outside both view containers, so it never hides behind the other view');
	click(recordToggleBtn);
	await tick(); await tick();
	const recordStatus = document.getElementById('record-status');
	const recordLive = document.getElementById('record-live');
	check(!recordBanner.hidden, 'starting a recording shows the banner');
	check(recordBannerControls.contains(recordToggleBtn), 'the banner takes over the one recording toggle');
	check(document.querySelectorAll('#record-toggle-btn').length === 1, 'the panel never shows two recording toggles');
	check(!recordToggleBtn.hasAttribute('aria-pressed'), 'the relabelled control carries no contradicting aria-pressed state');
	check(recordToggleBtn.classList.contains('btn-tonal') && !recordToggleBtn.classList.contains('btn-ghost'), 'Stop recording pages is promoted to the filled tonal tier while the banner carries it');
	check(!document.querySelector('#session-body .scan-actions #record-toggle-btn'), 'the Sample pages row gives up its copy of the control while the banner shows it');
	check(document.getElementById('scan-btn').classList.contains('btn-primary') && !recordToggleBtn.classList.contains('btn-primary'), 'Scan this page keeps the surface’s one accent-filled primary');
	check(recordStatus.textContent.includes(copyText('recording.started')), 'the start announcement says this page and every page visited are collected');
	check(storageData.recording && storageData.recording.active === true, 'starting the recording stores the active recording state');

	// The recording blocks below delete scan results and add plan entries.
	// Snapshot the seeded session and put it back before the guided checks.
	const sessionBeforeRecording = JSON.parse(JSON.stringify(storageData.session));
	let loadSessionCount = 0;
	const loadSession = async snapshot => {
		storageData.session = JSON.parse(JSON.stringify(snapshot));
		// A rev the panel wrote itself is skipped by its storage watcher, so
		// every load below arrives as a genuinely foreign write.
		storageData.session.rev = `smoke-foreign-${++loadSessionCount}`;
		storageListeners.forEach(fn => fn({ session: { newValue: storageData.session } }, 'local'));
		await tick(); await tick();
	};
	const recordingFinding = (id, pageUrl) => ({
		id,
		status: 'violation',
		description: 'The control has no accessible name.',
		ruleId: 'button-name',
		elements: [{ target: 'button.x', html: '<button class="x"></button>' }],
		wcagCriteria: [{ wcag: '4.1.2', wcagText: 'Name, Role, Value' }],
		pageUrl,
		page: { url: pageUrl, title: pageUrl },
	});

	// One live card at the point of the control: a counter with bold numbers
	// and one row per recorded page carrying its own status chip.
	// Live B is having its screenshots taken and Live A is still waiting for
	// its scan, so two pages are in flight; Live D's scan failed outright
	// (it carries a note), which is finished, not in flight.
	const liveCandidates = [
		{ url: 'https://example.test/live-a', name: 'Live A' },
		{ url: 'https://example.test/live-b', name: 'Live B', capturing: true },
		{ url: 'https://example.test/live-c', name: 'Live C', scanned: true, violationCount: 2, needsReviewCount: 1 },
		{ url: 'https://example.test/live-d', name: 'Live D', note: 'not scanned' },
		{ url: 'https://example.test/live-e', name: 'Live E', scanned: true, violationCount: 0, needsReviewCount: 0 },
	];
	const setRecording = async candidates => {
		storageData.recording = { active: true, candidates: JSON.parse(JSON.stringify(candidates)) };
		storageListeners.forEach(fn => fn({ recording: { newValue: storageData.recording } }, 'local'));
		await tick(); await tick();
	};
	await setRecording(liveCandidates);
	const recordBannerCounter = document.getElementById('record-banner-counter');
	check(!!recordBannerCounter, 'the banner leads with a Recording chip');
	const counterNumbers = recordBannerCounter ? Array.from(recordBannerCounter.querySelectorAll('.stat-number')).map(el => el.textContent) : [];
	const counterLabels = recordBannerCounter ? Array.from(recordBannerCounter.querySelectorAll('.stat-label')).map(el => el.textContent) : [];
	check(counterNumbers.join(',') === '5,2' && counterLabels.join(',') === 'visited,scanned', 'the banner counter carries the visited and scanned totals as stat numbers');
	check(!recordBannerInFlight.hidden && ((recordBannerInFlight.textContent || '').match(/\d+/g) || []).join(',') === '2', 'the banner carries a compact in-flight line, so the wait signal needs no scrolling');
	const liveRows = recordLive.querySelectorAll('.record-live-item');
	check(liveRows.length === 5, 'every recorded page gets its own live row while recording runs');
	const liveChips = Array.from(recordLive.querySelectorAll('.record-live-chip')).map(el => (el.textContent || '').trim());
	check(liveChips.length === 5 && liveChips.every(Boolean) && new Set(liveChips).size === 5, 'each recorded page state reads differently: waiting, capturing, scanned with counts, not scanned, clean');
	check((liveChips[2].match(/\d+/g) || []).join(',') === '2,1', 'a scanned page carries its finding and manual-check counts');
	check(document.getElementById('record-review').innerHTML === '', 'the candidate review stays empty while recording is still running');

	// The stop guard: pressing Stop while pages are still being scanned asks
	// before truncating those scans.
	click(recordToggleBtn);
	await tick(); await tick();
	check(!recordWaitOverlay.hidden, 'Stop with pages in flight opens the guard dialog instead of stopping');
	check(recordWaitOverlay.getAttribute('role') === 'dialog' && recordWaitOverlay.getAttribute('aria-modal') === 'true', 'the guard carries role=dialog and aria-modal');
	check(recordWaitOverlay.contains(document.activeElement), 'focus moves into the guard dialog on open');
	check(document.activeElement === document.getElementById('record-wait-continue-btn'), 'the guard opens on the waiting action');
	check(((document.getElementById('record-wait-text').textContent || '').match(/\d+/g) || []).join(',') === '2',
		'the guard names how many pages are unfinished and what stopping now does to them');
	const guardActions = Array.from(recordWaitOverlay.querySelectorAll('.modal-actions button')).map(b => b.textContent.trim());
	check(!!recordWaitOverlay.querySelector('.modal-actions #record-wait-continue-btn') && !!recordWaitOverlay.querySelector('.modal-actions #record-wait-stop-btn'), 'the guard offers waiting and stopping now');
	check(storageData.recording.active === true, 'opening the guard leaves the recording running');
	// Escape and the backdrop are the waiting answer, and say so: a dismissal
	// never leaves the auditor guessing what the dialog decided.
	recordStatus.textContent = '';
	document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	await tick();
	check(recordWaitOverlay.hidden && storageData.recording.active === true, 'Escape closes the guard without stopping the recording');
	check(recordStatus.textContent.includes(copyText('recording.waitingForScans')), 'Escape announces that the recording is waiting for the scans');
	await setRecording(liveCandidates.map(c => Object.assign({}, c, { capturing: false, scanned: !c.note })));
	check(recordStatus.textContent.includes(copyText('recording.allScanned')),
		'after an Escape dismissal the last page finishing is still announced');
	check(storageData.recording.active === true, 'an Escape dismissal never stops the recording');
	await setRecording(liveCandidates);
	click(recordToggleBtn);
	await tick(); await tick();
	check(!recordWaitOverlay.hidden, 'the guard opens again for the backdrop check');
	recordStatus.textContent = '';
	click(recordWaitOverlay);
	await tick();
	check(recordWaitOverlay.hidden && storageData.recording.active === true, 'a backdrop click closes the guard without stopping the recording');
	check(recordStatus.textContent.includes(copyText('recording.waitingForScans')), 'a backdrop click announces that the recording is waiting for the scans');
	await setRecording(liveCandidates.map(c => Object.assign({}, c, { capturing: false, scanned: !c.note })));
	check(recordStatus.textContent.includes(copyText('recording.allScanned')),
		'after a backdrop dismissal the last page finishing is still announced');
	await setRecording(liveCandidates);
	// Waiting closes the guard, keeps recording, and the panel says so politely
	// once the last page has finished.
	click(recordToggleBtn);
	await tick(); await tick();
	click(document.getElementById('record-wait-continue-btn'));
	await tick(); await tick();
	check(recordWaitOverlay.hidden, 'Wait for scanning to finish closes the guard');
	check(storageData.recording.active === true, 'Wait for scanning to finish leaves the recording running');
	check(recordBannerControls.contains(recordToggleBtn) && !recordBanner.hidden, 'the banner and its Stop control stay put while the auditor waits');
	await setRecording(liveCandidates.map(c => Object.assign({}, c, { capturing: false, scanned: !c.note })));
	check(recordBannerInFlight.hidden, 'the in-flight line goes once no page is still being scanned');
	check(recordStatus.textContent.includes(copyText('recording.allScanned')),
		'the last page finishing is announced through the polite recording status line');
	check(storageData.recording.active === true, 'the panel never stops the recording on the auditor’s behalf');
	// Nothing in flight: Stop stops straight away, and the control goes home.
	click(recordToggleBtn);
	await tick(); await tick(); await tick();
	check(recordWaitOverlay.hidden, 'Stop with nothing in flight opens no dialog');
	check(storageData.recording.active === false, 'Stop with nothing in flight stops the recording');
	check(recordBanner.hidden, 'stopping the recording takes the banner away');
	check(document.querySelector('.scan-primary-actions').contains(recordToggleBtn)
		&& recordToggleBtn.classList.contains('btn-secondary'), 'the control returns to the scanning actions as an outlined button');
	// Stop recording now: the guard's other answer stops the recording.
	await setRecording(liveCandidates);
	click(recordToggleBtn);
	await tick(); await tick();
	check(!recordWaitOverlay.hidden, 'the guard opens again for a recording with pages in flight');
	click(document.getElementById('record-wait-stop-btn'));
	await tick(); await tick(); await tick();
	check(recordWaitOverlay.hidden, 'Stop recording now closes the guard');
	check(storageData.recording.active === false, 'Stop recording now stops the recording');
	check(recordBanner.hidden, 'stopping from the guard takes the banner away too');
	// Back to a running recording for the checks that follow.
	await setRecording(liveCandidates);

	// One status source per page: the coverage list leaves out the pages the
	// live card is already reporting on.
	const livePagesSession = JSON.parse(JSON.stringify(sessionBeforeRecording));
	livePagesSession.samplePlan = [];
	livePagesSession.findings = [];
	livePagesSession.pages = {
		'https://example.test/live-c': { url: 'https://example.test/live-c', title: 'Live C', elementTypes: [], violationCount: 2 },
		'https://example.test/settled': { url: 'https://example.test/settled', title: 'Settled', elementTypes: [], violationCount: 0 },
	};
	await loadSession(livePagesSession);
	const noPlanSummary = document.querySelector('#coverage-list .coverage-summary');
	check(!!noPlanSummary && (noPlanSummary.textContent.match(/\d+/g) || []).join(',') === '1', 'the no-plan coverage line counts only pages the live card is not reporting');
	const noPlanUrls = Array.from(document.querySelectorAll('#coverage-list .coverage-url')).map(el => el.textContent);
	check(noPlanUrls.length === 1 && noPlanUrls[0] === 'https://example.test/settled', 'a live recording candidate is never listed again in the coverage list');
	const outsideRemoval = act => document.querySelector(`#coverage-list button[data-act="${act}"][data-url="https://example.test/settled"]`);
	check(!!outsideRemoval('remove-plan'), 'an unsampled scan offers removal without first joining the sample');
	if (outsideRemoval('remove-plan')) {
		click(outsideRemoval('remove-plan'));
		check(document.activeElement === outsideRemoval('confirm-remove-plan'), 'opening scan removal focuses its confirmation');
		click(outsideRemoval('cancel-remove-plan'));
		check(document.activeElement === outsideRemoval('remove-plan') && !!storageData.session.pages['https://example.test/settled'],
			'cancelling scan removal keeps the evidence and restores focus');
		click(outsideRemoval('remove-plan'));
		click(outsideRemoval('confirm-remove-plan'));
		await tick(); await tick(); await tick();
		check(!storageData.session.pages['https://example.test/settled'] && !!storageData.session.pages['https://example.test/live-c']
			&& storageData.session.samplePlan.length === 0, 'confirming deletes just the unsampled scan');
		check(document.activeElement === document.querySelector('[data-section-heading="session"]'),
			'confirming scan removal moves focus to the Sample pages heading');
	}

	// Long lists carry a bypass link; this one lands past the recorded pages.
	const manyCandidates = [];
	for (let i = 0; i < 11; i++) manyCandidates.push({ url: `https://example.test/many-${i}`, name: `Many ${i}` });
	storageData.recording = { active: true, candidates: manyCandidates };
	storageListeners.forEach(fn => fn({ recording: { newValue: storageData.recording } }, 'local'));
	await tick(); await tick();
	const liveSkip = recordLive.querySelector('a.section-skip');
	check(!!liveSkip && (liveSkip.textContent.match(/\d+/g) || []).join(',') === '11', 'more than ten recorded pages carry a bypass link naming the count');
	if (liveSkip) {
		click(liveSkip);
		await tick();
		check(document.activeElement === document.getElementById('coverage-list'), 'the recorded-pages bypass link lands on the sample pages list');
	}

	// Empty status lines take no space: with recording off and nothing
	// recorded, the whole card collapses.
	storageData.recording = { active: false, candidates: [] };
	storageListeners.forEach(fn => fn({ recording: { newValue: storageData.recording } }, 'local'));
	await tick(); await tick();
	check(recordStatus.textContent === '' && recordLive.innerHTML === '', 'the recording card renders nothing when recording is off and nothing was recorded');

	// Discard deletes what the recording scanned.
	const discardSession = JSON.parse(JSON.stringify(sessionBeforeRecording));
	discardSession.pages['https://example.test/rec-a'] = { url: 'https://example.test/rec-a', title: 'Rec A', elementTypes: [], violationCount: 1 };
	discardSession.findings.push(recordingFinding('rec-a-1', 'https://example.test/rec-a'));
	await loadSession(discardSession);
	storageData.recording = { active: false, candidates: [
		{ url: 'https://example.test/rec-a', name: 'Rec A', scanned: true, violationCount: 1, elementTypes: [] },
	] };
	storageListeners.forEach(fn => fn({ recording: { newValue: storageData.recording } }, 'local'));
	await tick(); await tick();
	const discardBtn = document.querySelector('#record-review button[data-candidate-act="discard"]');
	check(!!discardBtn && discardBtn.textContent.trim() === copyText('recording.discardAction'), 'the recording delete action says the scan results are deleted');
	if (discardBtn) {
		// The review sits in the Sample pages section, which always shows.
		check(!document.getElementById('session-body').hidden, 'the recording review sits in the open Sample pages section');
		discardBtn.focus();
		click(discardBtn);
		await tick(); await tick(); await tick();
		check(!storageData.session.pages['https://example.test/rec-a'], 'discarding the recording deletes the scan record of every page it scanned');
		check(!(storageData.session.findings || []).some(f => f.pageUrl === 'https://example.test/rec-a'), 'discarding the recording deletes those pages’ findings');
		check((recordStatus.textContent.match(/\d+/g) || []).join(',') === '1', 'the discard announcement states the consequence once');
		check(document.activeElement === document.getElementById('record-toggle-btn'), 'after Discard focus goes to the action that starts a new recording');
	}

	// Recording review: the coverage callout renders above the candidates,
	// and an unticked candidate's results go with it.
	const reviewSession = JSON.parse(JSON.stringify(sessionBeforeRecording));
	reviewSession.pages['https://example.test/rec-keep'] = { url: 'https://example.test/rec-keep', title: 'Rec keep', elementTypes: ['forms'], violationCount: 1 };
	reviewSession.pages['https://example.test/rec-drop'] = { url: 'https://example.test/rec-drop', title: 'Rec drop', elementTypes: [], violationCount: 1 };
	reviewSession.findings.push(recordingFinding('rec-keep-1', 'https://example.test/rec-keep'));
	reviewSession.findings.push(recordingFinding('rec-drop-1', 'https://example.test/rec-drop'));
	await loadSession(reviewSession);
	storageData.recording = { active: false, candidates: [
		{ url: 'https://example.test/rec-keep', name: 'Rec keep', scanned: true, violationCount: 1, newViolationCount: 1, elementTypes: ['forms'] },
		{ url: 'https://example.test/rec-drop', name: 'Rec drop', scanned: true, violationCount: 1, newViolationCount: 0, elementTypes: [] },
	] };
	storageListeners.forEach(fn => fn({ recording: { newValue: storageData.recording } }, 'local'));
	await tick(); await tick();
	const reviewBox = document.getElementById('record-review');
	const callout = reviewBox.querySelector('.coverage-callout');
	const list = reviewBox.querySelector('.candidate-list');
	check(!!callout && !!list, 'stopping a recording shows the sample-coverage callout and candidate list');
	check(!!callout && !!list && !!(callout.compareDocumentPosition(list) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the coverage callout renders above the candidate list');
	check((recordStatus.textContent.match(/\d+/g) || []).join(',') === '2', 'stopping the recording says how many new pages it found');
	check(recordLive.innerHTML === '', 'the live rows give way to the review list once recording stops');
	const recordBtn = document.getElementById('record-toggle-btn');
	check(/record and scan pages/i.test(recordBtn.textContent), 'the record button says it also scans');

	// An unrelated foreign storage write must not
	// rebuild the candidate review (rebuilding resets the auditor's ticks).
	const candidateBox = reviewBox.querySelector('input[data-candidate-checkbox]');
	if (candidateBox) {
		candidateBox.checked = !candidateBox.checked;
		const editedState = candidateBox.checked;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-unrelated' }) } }, 'local'));
		await tick(); await tick();
		const sameBox = document.querySelector('#record-review input[data-candidate-checkbox]');
		check(sameBox === candidateBox && sameBox.checked === editedState, 'an unrelated storage write leaves the candidate review (and its tick edits) alone');
	}

	const reviewBoxes = Array.from(reviewBox.querySelectorAll('input[data-candidate-checkbox]'));
	reviewBoxes.forEach(box => { box.checked = box.value === 'https://example.test/rec-keep'; });
	const confirmCandidatesBtn = reviewBox.querySelector('button[data-candidate-act="confirm"]');
	check(!!confirmCandidatesBtn, 'the review offers the add-selected action');
	// Adding deletes the unticked pages' scan results, so the label says so.
	check(!!confirmCandidatesBtn && confirmCandidatesBtn.textContent.trim() === copyText('recording.confirmAction'),
		'the recording add-selected action says the unticked pages\u2019 scan results are deleted');
	if (confirmCandidatesBtn) {
		click(confirmCandidatesBtn);
		await tick(); await tick(); await tick();
		check((storageData.session.samplePlan || []).some(p => p.url === 'https://example.test/rec-keep'), 'a ticked candidate joins the sample plan');
		check(!!storageData.session.pages['https://example.test/rec-keep'], 'a ticked candidate keeps its scan results');
		check(!storageData.session.pages['https://example.test/rec-drop'], 'an unticked candidate loses its scan record');
		check(!(storageData.session.findings || []).some(f => f.pageUrl === 'https://example.test/rec-drop'), 'an unticked candidate loses its findings');
		check(((document.getElementById('panel-announce')?.textContent || '').match(/\d+/g) || []).join(',') === '1,1', 'the review announcement states the discard consequence once');
	}

	// A completed review leaves the Sample pages section open, with focus
	// on its heading, so the coverage rows below stay reachable.
	check(!document.getElementById('session-body').hidden && !document.querySelector('[data-section-toggle="session"]'),
		'a completed review leaves the Sample pages section open');
	// Every sample page is scanned here, so Scan all sample pages has nothing
	// left to do and the completed review points to the results.
	const panelAnnounced = () => document.getElementById('panel-announce')?.textContent || '';
	check(panelAnnounced().includes(copyText('sample.established.allScanned'))
		&& !/Scan all sample pages/.test(panelAnnounced()),
		'the completed review names the next step: with every sample page scanned, the results');
	// The scan status line repaints on every scan progress write; the
	// confirmation has its own live region, so a repaint leaves it to be read.
	storageData.scanState = { phase: 'idle' };
	storageListeners.forEach(fn => fn({ scanState: { newValue: storageData.scanState } }, 'local'));
	await tick();
	check(panelAnnounced().includes(copyText('sample.established.allScanned')),
		'a scan status repaint after the confirmation leaves the confirmation in place');

	// One removal control per coverage row, and it is destructive.
	const removePlanBtn = document.querySelector('#coverage-list button[data-act="remove-plan"][data-url="https://example.test/rec-keep"]');
	check(removePlanBtn?.closest('.status-row-item')?.querySelectorAll('button[data-act^="remove"]').length === 1,
		'a sampled page has one removal control');
	check(!!removePlanBtn && removePlanBtn.classList.contains('btn-danger-ghost'), 'the initiating removal control is a red ghost button');
	if (removePlanBtn) {
		click(removePlanBtn);
		await tick();
		const commitBtn = document.querySelector('#coverage-list button[data-act="confirm-remove-plan"][data-url="https://example.test/rec-keep"]');
		check(!!commitBtn && commitBtn.classList.contains('btn-danger'), 'the committing step is the filled danger button');
		const confirmCopy = commitBtn ? (commitBtn.closest('.confirm-inline').textContent || '') : '';
		check(confirmCopy.replace(commitBtn ? commitBtn.textContent : '', '').trim() !== '', 'the confirm states the full consequence of removing the page');
		if (commitBtn) {
			click(commitBtn);
			await tick(); await tick(); await tick();
			check(!(storageData.session.samplePlan || []).some(p => p.url === 'https://example.test/rec-keep'), 'confirming removes the page from the sample plan');
			check(!storageData.session.pages['https://example.test/rec-keep'], 'confirming deletes the page’s scan results');
			check(!(storageData.session.findings || []).some(f => f.pageUrl === 'https://example.test/rec-keep'), 'confirming deletes the page’s findings');
			check(document.getElementById('auto-drive-status').textContent.includes(copyText('sample.removed')), 'the removal announcement states what was discarded');
		}
	}

	// With a sample page still to scan, the completed review points to the
	// scans.
	{
		const allScanned = JSON.parse(JSON.stringify(sessionBeforeRecording));
		allScanned.samplePlan = (allScanned.samplePlan || []).concat([{ id: 'sp-not-yet', url: 'https://example.test/not-yet', name: 'Not yet' }]);
		allScanned.pages['https://example.test/rec-all'] = { url: 'https://example.test/rec-all', title: 'Rec all', elementTypes: [], violationCount: 1 };
		allScanned.findings.push(recordingFinding('rec-all-1', 'https://example.test/rec-all'));
		await loadSession(allScanned);
		storageData.recording = { active: false, candidates: [
			{ url: 'https://example.test/rec-all', name: 'Rec all', scanned: true, violationCount: 1, newViolationCount: 1, elementTypes: [] },
		] };
		storageListeners.forEach(fn => fn({ recording: { newValue: storageData.recording } }, 'local'));
		await tick(); await tick();
		const addAll = document.querySelector('#record-review button[data-candidate-act="confirm"]');
		check(!!addAll, 'a review over a part-scanned sample offers the add-selected action');
		if (addAll) {
			click(addAll);
			await tick(); await tick(); await tick();
			const said = document.getElementById('panel-announce')?.textContent || '';
			check((storageData.session.samplePlan || []).some(entry => entry.url === 'https://example.test/rec-all')
				&& said.includes(copyText('sample.established.next'))
				&& !/Every sample page is scanned/.test(said),
				'with a sample page still to scan, the completed review points to the scans');
		}
	}

	await loadSession(sessionBeforeRecording);

	// 8. Lean guided copy, accurate lead-in,
	// auto-derived gates, coverage-aware scan-sample step, area capture.
	click(guidedTab);
	await tick();
	const summaryLine = document.getElementById('guided-summary-note');
	check(!!summaryLine && !summaryLine.hidden && (summaryLine.textContent.match(/\d+/g) || []).join(',') === '1', 'the summary line shows only a compact count once answers exist');
	check(!guidedView.querySelector('.section-hint'), 'the guided view carries no descriptive intro hint');

	// The whole sample stays in reach –
	// a closed disclosure beside the jump-to-stage one lists every sample-plan
	// page with its scanned state and an Open action, on every guided step.
	const samplePagesDetails = document.getElementById('guided-sample-pages');
	check(!!samplePagesDetails && !samplePagesDetails.hidden, 'the Sample pages disclosure renders when the plan has entries');
	check(!!samplePagesDetails && !samplePagesDetails.open, 'the Sample pages disclosure starts closed');
	const samplePagesNav = guidedView.querySelector('.guided-stage-nav');
	check(!!samplePagesDetails && !!(samplePagesNav.compareDocumentPosition(samplePagesDetails) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the Sample pages disclosure sits below the Previous/Next controls');
	check(((document.getElementById('guided-sample-pages-summary').textContent || '').match(/\d+/g) || []).join(',') === '2', 'the summary carries the plan page count');
	const samplePageItems = samplePagesDetails.querySelectorAll('#guided-sample-pages-list li');
	check(samplePageItems.length === 2, 'every sample-plan page is listed');
	const firstSampleItem = samplePageItems[0];
	check(!!firstSampleItem && /Example/.test(firstSampleItem.querySelector('.guided-sample-page-name').textContent) && firstSampleItem.querySelector('.guided-sample-page-state').textContent.trim() !== '', 'a scanned plan page shows its name and the Scanned state');
	const sampleOpenBtn = firstSampleItem && firstSampleItem.querySelector('button[data-guided-open-page="https://example.test/"]');
	check(!!sampleOpenBtn && sampleOpenBtn.textContent.includes('Example'), 'each page offers an Open action through the shared open-page handler');

	const currentSession = storageData.session;
	const planNow = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(currentSession) + ')');
	const goToStep = async idx => {
		currentSession.guided.planIndex = idx;
		storageData.session = currentSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, currentSession, { rev: `foreign-step-${idx}` }) } }, 'local'));
		await tick(); await tick();
	};

	// The seeded sample is fully scanned, so the
	// sample and scan-sample steps are omitted from the plan entirely, and
	// the close-the-panel signpost rides no lead step — it sits on the first
	// check step, where on-page testing begins.
	check(!planNow.some(step => step.kind === 'sample') && !planNow.some(step => step.kind === 'scan-sample'), 'a fully scanned sample omits the sample and scan-sample steps');
	await goToStep(planNow.findIndex(step => step.kind === 'setup'));
	const setupCard = document.getElementById('guided-stage-card');
	check(!setupCard.querySelector('button[data-guided-close-panel]'), 'the setup lead step no longer carries the close-panel signpost');

	// The first check of the page-scan stage: accurate lead-in, collapsed
	// gate disclosure (detector labels are advisory), no
	// taxonomy explainer, no separate note field, both capture buttons.
	await goToStep(planNow.findIndex(step => step.kind === 'check'));
	const checkCard = document.getElementById('guided-stage-card');
	check(!/Scan controls and Audit session above/.test(checkCard.textContent), 'the stale Workbench lead-in copy is gone');
	// No page-scan lead-in paragraph is drawn — step-top instructions read
	// as bloat.
	check(!/Scanning lives in the Scanning view/.test(checkCard.textContent), 'the page-scan lead-in paragraph no longer renders');
	const gateDetails = checkCard.querySelector('#guided-gate-details');
	check(!!gateDetails && !gateDetails.open, 'with scanned pages, the gate checkboxes fold into a closed disclosure');
	check(!!gateDetails && !!gateDetails.querySelector('#guided-gate-fieldset'), 'the gate fieldset still lives inside the disclosure for corrections');
	check(!!gateDetails && gateDetails.textContent.includes(copyText('guided.gate.limit')), 'the gate states the detector limit');
	check(!!gateDetails && gateDetails.textContent.includes(copyText('guided.gate.present')), 'the gate labels detected content as advisory evidence');
	check(!checkCard.querySelector('.guided-taxonomy'), 'no taxonomy explainer line renders on check cards');
	// Each check keeps one text field, its report wording: the panel draws
	// no separate note field.
	check(!checkCard.querySelector('textarea[data-guided-note]') && !/Observation note/.test(checkCard.textContent),
		'the check card draws no separate note field');
	/* Post-answer controls wait for the answer. The report-wording draft is
	   composed from the answer, so on an unanswered check there is no draft to
	   edit — the field, its label and the "edit the draft" hint stay away, and
	   so does Clear answer, which would have nothing to clear. Evidence
	   capture is NOT gated: capturing the page and then answering is a
	   supported order. */
	check(!checkCard.querySelector('textarea[data-guided-report-text]'),
		'an unanswered check renders no report-wording field');
	check(!/match the recorded evidence/.test(checkCard.textContent),
		'an unanswered check does not tell the auditor to edit a draft that does not exist');
	check(!checkCard.querySelector('.guided-clear-btn'),
		'an unanswered check offers no Clear answer');
	check(!!checkCard.querySelector('button[data-guided-capture]'), 'the full-page capture button remains');
	check(!!checkCard.querySelector('button[data-guided-capture-area]'), 'the area capture button is offered');
	check(!!checkCard.querySelector('.guided-report-block') && !!checkCard.querySelector('.guided-clear-slot'),
		'both post-answer controls have a slot the answer fills in place');
	// One primary per surface — a check step card offers no filled
	// primary of its own (its forward action is the shared nav Next).
	check(checkCard.querySelectorAll('.btn-primary').length === 0, 'a check step card renders no competing filled-primary button');

	// Answering fills those slots without a step change (a failing answer
	// stays on its check), and the draft, its label and its hint arrive
	// together.
	const firstCheckQuestion = checkCard.querySelector('.guided-question');
	const firstCheckQuestionId = firstCheckQuestion && firstCheckQuestion.dataset.questionId;
	check(!!firstCheckQuestionId, 'the check card names the question it is asking');
	// The answers are the suite's one answer control: segments of one row.
	check(!!checkCard.querySelector('.guided-radio-group.answer-group > .answer-option > input[data-guided-radio]')
		&& !checkCard.querySelector('.answer-group--compact input[data-guided-radio]'),
	'the check card offers its answers as a full answer group of answer segments');
	if (firstCheckQuestionId) {
		const failOn = window.eval(`ScannerGuided.questionById('${firstCheckQuestionId}').config.failOn`);
		const failRadio = checkCard.querySelector(`input[data-guided-radio="${firstCheckQuestionId}"][value="${failOn}"]`);
		failRadio.checked = true;
		change(failRadio);
		await tick(); await tick();
		const answeredCard = document.getElementById('guided-stage-card');
		const reportTextField = answeredCard.querySelector('textarea[data-guided-report-text]');
		const reportTextLabel = reportTextField && answeredCard.querySelector(`label[for="${reportTextField.id}"]`);
		const reportTextHint = reportTextField && document.getElementById(reportTextField.getAttribute('aria-describedby'));
		check(!!reportTextField && !!reportTextLabel && reportTextLabel.textContent.trim() === copyText('reportText.label')
			&& !!reportTextHint && reportTextHint.textContent.trim() === copyText('reportText.hint'),
			'the Scanner exposes an explicitly labelled and described report-text editor once the check is answered');
		if (reportTextField) {
			reportTextField.value = 'Tester-authored report wording.';
			reportTextField.dispatchEvent(new window.Event('focusout', { bubbles: true }));
			await tick();
			const savedReportAnswer = storageData.session.guided.answers[reportTextField.dataset.guidedReportText];
			// The draft the answer composed is the auditor's to rewrite: the
			// edit is recorded as theirs, and it never touches the note.
			check(savedReportAnswer.reportText === 'Tester-authored report wording.'
				&& savedReportAnswer.reportTextProvenance.source === 'edited'
				&& !String(savedReportAnswer.note || '').trim(),
				'editing the Scanner report field records the auditor\'s edit without writing a note');
			check(answeredCard.querySelectorAll('.guided-question textarea').length === 1,
				'an answered check holds one text field, its report wording');
		}
		// Clear answer commits immediately, so it is
		// the filled destructive style — danger is a role, not a second primary.
		const clearAnswerBtn = answeredCard.querySelector('.guided-clear-btn');
		check(!!clearAnswerBtn && clearAnswerBtn.classList.contains('btn-danger') && !clearAnswerBtn.classList.contains('btn-danger-ghost'), 'the guided Clear answer button is the filled destructive style');
		// Clearing takes the answer and both post-answer controls with it, and
		// leaves the keyboard on the answer row the check is back to.
		if (clearAnswerBtn) {
			click(clearAnswerBtn);
			await tick(); await tick();
			const clearedCard = document.getElementById('guided-stage-card');
			check(!storageData.session.guided.answers[firstCheckQuestionId], 'Clear answer clears the stored answer');
			check(!clearedCard.querySelector('textarea[data-guided-report-text]')
				&& !clearedCard.querySelector('.guided-clear-btn'),
				'clearing the answer takes the report-wording draft and Clear answer away with it');
			check(document.activeElement && document.activeElement.matches('input[data-guided-radio]'),
				'focus lands on the answer row rather than the control that has gone');
		}
	}
	// The close-the-panel signpost lands on
	// the first check step, not the panel-first lead steps.
	check(!checkCard.querySelector('button[data-guided-close-panel]'), 'the first check step keeps the panel open by default');

	// The opt-in auto-close fires only
	// on a FORWARD move from a lead step onto the first check in the side
	// panel, at most once per panel document — a panel rendered straight
	// onto a check step never closes itself.
	const closeChecksSetting = document.querySelector('#settings-modal-overlay #set-close-panel-checks');
	check(!!closeChecksSetting && !closeChecksSetting.checked, 'the close-on-checks setting exists and defaults off');
	const settleClose = () => new Promise(resolve => setTimeout(resolve, 700));
	let panelSelfClosed = 0;
	try { Object.defineProperty(window, 'close', { value: () => { panelSelfClosed += 1; }, configurable: true }); }
	catch (err) { window.close = () => { panelSelfClosed += 1; }; }
	const setupIdx = planNow.findIndex(step => step.kind === 'setup');
	const firstCheckIdx = planNow.findIndex(step => step.kind === 'check');
	await goToStep(setupIdx);
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 0, 'with the setting off, reaching the first check never closes the panel');
	if (closeChecksSetting) {
		closeChecksSetting.checked = true;
		change(closeChecksSetting);
		await tick(); await tick();
	}
	check(storageData.panelSettings.closePanelOnChecks === true, 'the close-on-checks choice persists in panelSettings');
	const cardSetting = document.getElementById('set-page-card');
	check(!cardSetting.checked, 'the experimental card switch defaults off');
	await goToStep(setupIdx);
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 0 && !document.querySelector('[data-guided-close-panel]'), 'with the card off both panel-closing routes stay away');
	cardSetting.checked = true;
	change(cardSetting);
	await tick(); await tick();
	check(storageData.panelSettings.experimentalPageCard === true, 'choosing the card persists the opt-in');
	await goToStep(firstCheckIdx);
	check(!!document.querySelector('#guided-stage-card button[data-guided-close-panel]'), 'the first check offers a close action with the card enabled');
	// A same-step re-render is not a transition: force one through the
	// foreign-write path the storage listeners use.
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 0, 'a re-render on the same check step does not close the panel - only a forward move does');
	// A backwards arrival from a later check is not a lead-step origin.
	const laterCheckIdx = planNow.findIndex((step, i) => step.kind === 'check' && i > firstCheckIdx);
	await goToStep(laterCheckIdx);
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 0, 'arriving at the first check from a later check never closes the panel');
	// With the Scanning view showing, a guided transition must not close
	// the panel out from under the auditor.
	document.getElementById('view-tab-scanning').dispatchEvent(new window.Event('click', { bubbles: true }));
	await tick();
	await goToStep(setupIdx);
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 0, 'a guided transition while the Scanning view is showing does not close the panel');
	document.getElementById('view-tab-guided').dispatchEvent(new window.Event('click', { bubbles: true }));
	await tick();
	// The genuine case: a forward move from a lead step onto the first check.
	await goToStep(setupIdx);
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 1, 'moving forward from a lead step onto the first check closes the panel once');
	// The one-shot latch: the same transition never fires a second time in
	// this panel document.
	await goToStep(setupIdx);
	await goToStep(firstCheckIdx);
	await settleClose();
	check(panelSelfClosed === 1, 'the auto-close is one-shot - a repeat transition leaves the panel open');
	if (closeChecksSetting) {
		closeChecksSetting.checked = false;
		change(closeChecksSetting);
		await tick();
	}
	// The detected-on list folds into a closed
	// disclosure whose summary carries the page count, so the radios stay up.
	const contextDetails = checkCard.querySelector('.guided-element-context-details');
	check(!!contextDetails && !contextDetails.open, 'the detected-on list is a closed disclosure');
	check(!!contextDetails && (contextDetails.querySelector('summary').textContent.match(/\d+/g) || []).join(',') === '1', 'the detected-on summary names the page count');
	// The detected-on list carries no "work through this check" note.
	check(!/Work through this check/.test(checkCard.textContent), 'the "work through this check against each of these pages" note no longer renders');

	click(logButton);
	click(document.getElementById('guided-people-btn'));
	const logForm = document.getElementById('guided-log-form');
	check(!logForm.hidden && logForm.querySelector('select#log-who') && !logForm.querySelector('input[type="checkbox"]:checked'), 'the log asks who can add content without ticking detected kinds');
	click(logForm.querySelector('[data-log-cancel]'));
	const areaBtn = checkCard.querySelector('button[data-guided-capture-area]');
	sentMessages.length = 0;
	click(areaBtn);
	await tick();
	check(sentMessages.some(m => m && m.type === 'scanner:guided-capture-evidence' && m.area === true), 'the area button asks the worker for an area capture');

	/* Escape while an area selection is in flight. The selection layer's own
	   Escape is a keydown on the page, so it never fires while the auditor
	   is still in the panel — which is exactly where they are when they
	   started the selection from this button. Without a panel binding the
	   page sits under the selection scrim with no keyboard way out. The
	   binding lasts for one selection only. */
	{
		let resolveArea = null;
		stubAreaCaptureDeferred = new Promise(resolve => { resolveArea = resolve; });
		sentMessages.length = 0;
		click(areaBtn);
		await tick();
		check(areaBtn.disabled, 'the area button stays disabled while the selection is in flight');
		document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		check(sentMessages.some(m => m && m.type === 'scanner:cancel-region'), 'Escape in the panel cancels the in-flight area selection');
		resolveArea({ ok: false, cancelled: true });
		await tick(); await tick();
		check(!areaBtn.disabled, 'the area button returns to normal once the cancelled selection resolves');
		sentMessages.length = 0;
		document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		check(!sentMessages.some(m => m && m.type === 'scanner:cancel-region'), 'Escape stops cancelling once no selection is in flight');
		stubAreaCaptureDeferred = null;
	}

	// 9. The guidance dial: Balanced keeps the default density,
	// Barebones trims helper copy to the checks and controls, Full helper
	// opens guidance ready-expanded — answer and evidence controls are
	// untouched at every position.
	const preset = document.getElementById('set-guidance-dial');
	check(Array.from(preset.options, item => item.value).join() === 'barebones,balanced,full', 'Settings offers all three Auditpad presets');
	check(preset.value === 'balanced', 'the preset defaults to Balanced');
	let dialCard = document.getElementById('guided-stage-card');
	const tipBalanced = dialCard.querySelector('.guided-question details.guided-tip');
	check(!!tipBalanced && !tipBalanced.open, 'Balanced renders the check tip as a closed disclosure');

	preset.value = 'barebones';
	change(preset);
	await tick(); await tick();
	check(storageData.panelSettings.guidanceDial === 'barebones', 'the dial position persists in panelSettings');
	await goToStep(planNow.findIndex(step => step.kind === 'check'));
	dialCard = document.getElementById('guided-stage-card');
	check(!dialCard.querySelector('.guided-question details.guided-tip'), 'Barebones drops the check tip');
	check(!dialCard.querySelector('.guided-lead-in'), 'Barebones drops the page-scan lead-in');
	check(!!dialCard.querySelector('.guided-radio-group'), 'Barebones keeps the answer radios');
	check(!!dialCard.querySelector('button[data-guided-capture]'), 'Barebones keeps the evidence capture controls');
	// The close-panel signpost sits on the first check step; Barebones keeps
	// its button but drops the reminder sentence (dial-gated helper copy).
	check(!!dialCard.querySelector('button[data-guided-close-panel]'), 'Barebones keeps the close-panel button on the first check step');
	check(!/on-page card shows each check/.test(dialCard.textContent), 'Barebones drops the close-panel reminder sentence');

	const briefIdx = planNow.findIndex(step => step.kind === 'stage-brief' && step.stageId === 'keyboard');
	check(briefIdx > -1, 'the plan has a keyboard stage brief');
	await goToStep(briefIdx);
	let briefCard = document.getElementById('guided-stage-card');
	check(!briefCard.querySelector('details.guided-tip'), 'Barebones drops the why-this-matters disclosure');
	check(!briefCard.querySelector('.guided-record-consequence'), 'the keyboard brief claims no focus move on start');

	preset.value = 'full';
	change(preset);
	await tick(); await tick();
	briefCard = document.getElementById('guided-stage-card');
	const whyFull = briefCard.querySelector('details.guided-tip');
	check(!!whyFull && whyFull.open, 'Full helper opens the why-this-matters disclosure ready-expanded');
	await goToStep(planNow.findIndex(step => step.kind === 'check'));
	const tipFull = document.getElementById('guided-stage-card').querySelector('.guided-question details.guided-tip');
	check(!!tipFull && tipFull.open, 'Full helper opens the check tip ready-expanded');

	// An unknown stored position reads as Balanced, arriving as a foreign
	// panelSettings write (for example from a newer panel in another window).
	storageData.panelSettings = Object.assign({}, storageData.panelSettings, { guidanceDial: 'maximal' });
	storageListeners.forEach(fn => fn({ panelSettings: { newValue: storageData.panelSettings } }, 'local'));
	await tick(); await tick();
	const tipUnknown = document.getElementById('guided-stage-card').querySelector('.guided-question details.guided-tip');
	check(!!tipUnknown && !tipUnknown.open, 'an unknown stored dial position reads as Balanced');

	// The sample and scan-sample steps act directly inside the step, docking
	// Sample pages controls in place rather than switching to Scanning view.
	// The seeded sample is fully scanned, so scan-sample is omitted — add an
	// unscanned sample page so the step returns, drive to it, confirm the
	// in-step scan controls mount inside the step, and confirm switching to
	// Scanning restores #session-body back home; then restore the scanned session.
	const unscannedSession = JSON.parse(JSON.stringify(currentSession));
	unscannedSession.samplePlan = unscannedSession.samplePlan.concat([{ id: 'sp-2', url: 'https://example.test/unscanned', name: 'Unscanned page' }]);
	const unscannedPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(unscannedSession) + ')');
	const scanSampleIdx = unscannedPlan.findIndex(step => step.kind === 'scan-sample');
	check(scanSampleIdx > -1, 'an unscanned sample page restores the scan-sample step');
	unscannedSession.guided.planIndex = scanSampleIdx;
	storageData.session = unscannedSession;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, unscannedSession, { rev: 'foreign-unscanned' }) } }, 'local'));
	await tick(); await tick();
	const scanSampleCard = document.getElementById('guided-stage-card');
	const inStepScanBtn = scanSampleCard.querySelector('button[data-guided-scan-page]');
	const inStepAutoDrive = scanSampleCard.querySelector('#auto-drive-btn');
	check(!!inStepScanBtn && !!inStepAutoDrive && !scanSampleCard.querySelector('button[data-guided-open-scanning]'),
		'the scan-sample step offers Scan this page and Scan all sample pages inside the step without switching view');
	check(storageData.panelSettings.panelView === 'guided', 'the scan-sample step keeps the panel in the Guided view');
	click(document.getElementById('view-tab-scanning'));
	await tick(); await tick();
	check(!!document.querySelector('#section-session #session-body'),
		'switching to the Scanning view returns Sample pages back into its Scanning section');
	click(document.getElementById('view-tab-guided'));
	await tick(); await tick();
	check(!!document.querySelector('#guided-stage-card #session-body'),
		'returning to Guided re-docks Sample pages inside the scan-sample step');
	// The sample disclosure reports an unscanned plan
	// page honestly, keeps its open state across step re-renders (the details
	// element is static – only its list is re-rendered), and hides entirely
	// on an empty plan.
	{
		const unscannedItems = Array.from(document.querySelectorAll('#guided-sample-pages-list li'));
		check(unscannedItems.length === 3, 'the sample disclosure follows the grown plan');
		const unscannedRow = unscannedItems.find(li => /Unscanned page/.test(li.textContent));
		check(!!unscannedRow && unscannedRow.querySelector('.guided-sample-page-state').textContent.trim() !== ''
			&& unscannedRow.querySelector('.guided-sample-page-state').textContent !== firstSampleItem.querySelector('.guided-sample-page-state').textContent,
			'an unscanned plan page shows Not scanned yet');
		const details = document.getElementById('guided-sample-pages');
		details.open = true;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, unscannedSession, { rev: 'foreign-open-state' }) } }, 'local'));
		await tick(); await tick();
		check(details.open, 'the disclosure keeps its open state across re-renders');
		details.open = false;
		const emptyPlanSession = JSON.parse(JSON.stringify(unscannedSession));
		emptyPlanSession.samplePlan = [];
		storageData.session = emptyPlanSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, emptyPlanSession, { rev: 'foreign-empty-plan' }) } }, 'local'));
		await tick(); await tick();
		check(document.getElementById('guided-sample-pages').hidden, 'an empty plan hides the Sample pages disclosure');
	}
	storageData.session = currentSession;
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, currentSession, { rev: 'foreign-restore' }) } }, 'local'));
	await tick(); await tick();

	// 10b. The page sweep loses its intro
	// paragraph, and its review lets each proposal carry an editable note.
	{
		const sweepSession = JSON.parse(JSON.stringify(currentSession));
		sweepSession.pages['https://example.test/b'] = { url: 'https://example.test/b', title: 'Page B', elementTypes: [] };
		// Build the sweep and one failing tick through the real shared logic.
		const sweepGuidedJSON = window.eval('(function(){'
			+ 'var s = ' + JSON.stringify(sweepSession) + ';'
			+ "ScannerGuided.startSweep(s.guided, 'keyboard', [{url:'https://example.test/'},{url:'https://example.test/b'}]);"
			+ "ScannerGuided.setSweepTick(s.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.test/', 'fail');"
			+ 'return JSON.stringify(s.guided);})()');
		sweepSession.guided = JSON.parse(sweepGuidedJSON);
		const sweepPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(sweepSession) + ')');
		const kbCheckIdx = sweepPlan.findIndex(step => step.kind === 'check' && step.stageId === 'keyboard');
		check(kbCheckIdx > -1, 'the plan has a keyboard check step to host the sweep');
		sweepSession.guided.planIndex = kbCheckIdx;
		storageData.session = sweepSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, sweepSession, { rev: 'foreign-sweep' }) } }, 'local'));
		await tick(); await tick();
		const sweepCard = document.getElementById('guided-stage-card');
		check(!!sweepCard.querySelector('button[data-guided-sweep-review]'), 'the sweep view takes over the keyboard check step');
		check(!/Work through this page once and tick/.test(sweepCard.textContent), 'the sweep intro paragraph is gone (item 8)');
		// Cancelling a sweep discards its ticks, so the action that starts that
		// step matches the destructive two-step used everywhere else.
		const sweepCancelBtn = sweepCard.querySelector('button[data-guided-sweep-cancel]');
		check(!!sweepCancelBtn && sweepCancelBtn.classList.contains('btn-danger-ghost'), 'the Cancel sweep action is the initiating destructive style');
		check(carriesIcon(sweepCancelBtn, 'bin'), 'the Cancel sweep action carries the delete icon');
		if (sweepCancelBtn) {
			click(sweepCancelBtn);
			await tick();
			const sweepCancelYes = document.querySelector('#guided-stage-card button[data-guided-sweep-cancel-yes]');
			check(!!sweepCancelYes && sweepCancelYes.classList.contains('btn-danger') && carriesIcon(sweepCancelYes, 'bin'), 'its committing confirm is the filled destructive style with the same icon');
			const sweepCancelNo = document.querySelector('#guided-stage-card button[data-guided-sweep-cancel-no]');
			check(!!sweepCancelNo && !sweepCancelNo.classList.contains('btn-icon'), 'Keep sweeping stays a plain text button');
			if (sweepCancelNo) { click(sweepCancelNo); await tick(); }
		}

		// Open the review: each proposal is an editable card whose text box
		// edits the check's report wording.
		click(sweepCard.querySelector('button[data-guided-sweep-review]'));
		await tick(); await tick();
		const reviewCard = document.getElementById('guided-stage-card');
		const noteArea = reviewCard.querySelector('textarea[data-guided-sweep-wording="q-p2-keyboard-access"]');
		check(!!noteArea, 'the review renders a report-wording textarea per proposal');
		const noteAreaLabel = noteArea && reviewCard.querySelector(`label[for="${noteArea.id}"]`);
		check(!!noteAreaLabel && noteAreaLabel.textContent.trim() === copyText('reportText.label'), 'the review\'s text box is labelled Report wording');
		check(!reviewCard.querySelector('textarea[data-guided-sweep-note]'), 'the review draws no separate note box');
		// A FAILING proposal never prefills – failure wording is the
		// auditor's own observation, so this box stays empty.
		check(!!noteArea && noteArea.value === '', 'a failing proposal leaves its wording box empty (no example wording)');
		check(!!reviewCard.querySelector('.guided-sweep-review-item'), 'proposals render as editable cards, not a wall of text');
		// One primary per surface: the sweep review keeps exactly one filled
		// primary (Apply).
		check(reviewCard.querySelectorAll('.btn-primary').length === 0
			&& !!reviewCard.querySelector('[data-guided-sweep-apply].btn-secondary'),
			'the sweep review card commits at secondary weight, leaving the view its one accent');
		check(!!reviewCard.querySelector('.guided-step-hint') && reviewCard.querySelector('.guided-step-hint').textContent.trim() !== '', 'the announced-consequence safety copy stays');
		if (noteArea) {
			noteArea.value = 'keyboard trap on the main menu';
			click(reviewCard.querySelector('button[data-guided-sweep-apply]'));
			await tick(); await tick();
			const applied = storageData.session.guided.answers['q-p2-keyboard-access'];
			check(!!applied && applied.reportText === 'keyboard trap on the main menu'
				&& applied.reportTextProvenance.source === 'tester' && !String(applied.note || '').trim(),
			'applying writes the edited wording onto the answer as the auditor\'s report wording');
		}
		// Restore the clean (sweep-free) session for the gate tests below.
		storageData.session = currentSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, currentSession, { rev: 'foreign-restore-2' }) } }, 'local'));
		await tick(); await tick();
	}

	// 10b-ii. The sweep answers the question as
	// asked (Yes/No/N-A, mapped failOn-aware onto the internal tick), and the
	// review offers the shared example wording on a passing proposal.
	{
		const sweepSession = JSON.parse(JSON.stringify(currentSession));
		sweepSession.pages['https://example.test/b'] = { url: 'https://example.test/b', title: 'Page B', elementTypes: [] };
		// A PASS tick on the keyboard-access question (failOn 'no', so Yes is
		// the passing answer) produces a passing proposal – the prefill case.
		const passGuidedJSON = window.eval('(function(){'
			+ 'var s = ' + JSON.stringify(sweepSession) + ';'
			+ "ScannerGuided.startSweep(s.guided, 'keyboard', [{url:'https://example.test/'},{url:'https://example.test/b'}]);"
			+ "ScannerGuided.setSweepTick(s.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.test/', 'pass');"
			+ "ScannerGuided.setSweepTick(s.guided, 'keyboard', 'q-p2-keyboard-access', 'https://example.test/b', 'pass');"
			+ 'return JSON.stringify(s.guided);})()');
		sweepSession.guided = JSON.parse(passGuidedJSON);
		const passPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(sweepSession) + ')');
		const kbIdx = passPlan.findIndex(step => step.kind === 'check' && step.stageId === 'keyboard');
		sweepSession.guided.planIndex = kbIdx;
		storageData.session = sweepSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, sweepSession, { rev: 'foreign-sweep-pass' }) } }, 'local'));
		await tick(); await tick();

		const sweepView = document.getElementById('guided-stage-card');
		// The keyboard-access row now shows Yes / No (no N/A – isNaAllowed
		// false) and never the old Pass / Fail vocabulary.
		const accessInputs = Array.from(sweepView.querySelectorAll('input[data-guided-sweep-tick="q-p2-keyboard-access"]'));
		check(accessInputs.length === 2, 'the keyboard-access sweep row renders two answer radios (no N/A – it is not allowed)');
		check(accessInputs.every(input => input.closest('.answer-group.answer-group--compact > .answer-option')),
			'the sweep row offers its answers as a compact answer group');
		const labelPairs = accessInputs.map(input => ({
			value: input.value,
			label: (input.closest('.answer-option') || {}).textContent ? input.closest('.answer-option').textContent.trim() : '',
		}));
		const yesOpt = labelPairs.find(p => p.label === copyText('answer.yes'));
		const noOpt = labelPairs.find(p => p.label === copyText('answer.no'));
		check(!!yesOpt && yesOpt.value === 'pass', 'the sweep Yes answer maps to the pass tick for a failOn-no question');
		check(!!noOpt && noOpt.value === 'fail', 'the sweep No answer maps to the fail tick for a failOn-no question');
		check(!/\bPass\b|\bFail\b/.test(sweepView.textContent), 'the sweep view no longer shows Pass / Fail labels');

		// The review prefills the passing proposal's wording with the shared
		// example wording and shows the edit-or-delete hint.
		click(sweepView.querySelector('button[data-guided-sweep-review]'));
		await tick(); await tick();
		const passReview = document.getElementById('guided-stage-card');
		const passNote = passReview.querySelector('textarea[data-guided-sweep-wording="q-p2-keyboard-access"]');
		const expectedExample = window.eval("ScannerGuided.sweepReviewExampleWording(ScannerGuided.questionById('q-p2-keyboard-access').config, 'yes')");
		check(!!passNote && passNote.value.length > 0 && passNote.value === expectedExample, 'a passing proposal prefills the wording with the shared example wording');
		check(!!passReview.querySelector('.guided-sweep-review-note'), 'the prefilled wording carries the example-wording hint');

		// An auditor accepting the proposal applies the (editable) example
		// wording; clearing it before applying would hand the field back to
		// the template's wording (the wording-map rule).
		click(passReview.querySelector('button[data-guided-sweep-apply]'));
		await tick(); await tick();
		const appliedPass = storageData.session.guided.answers['q-p2-keyboard-access'];
		check(!!appliedPass && appliedPass.answer === 'yes' && appliedPass.reportText === expectedExample
			&& !String(appliedPass.note || '').trim(), 'applying a passing proposal writes the example wording onto the Yes answer');

		storageData.session = currentSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, currentSession, { rev: 'foreign-restore-2b' }) } }, 'local'));
		await tick(); await tick();
	}

	// 10c. A failing answer with nothing recorded soft-gates the first
	// forward move, and offers a factual note starting point.
	{
		const gateQ = 'q-p1-links-meaningful';
		const gateIdx = planNow.findIndex(step => step.kind === 'check' && step.questionId === gateQ);
		check(gateIdx > -1, 'the plan has the link-text check to gate on');
		if (gateIdx > -1) {
			const failOn = window.eval(`ScannerGuided.questionById('${gateQ}').config.failOn`);
			await goToStep(gateIdx);
			const gateCard = document.getElementById('guided-stage-card');
			const failRadio = gateCard.querySelector(`input[data-guided-radio="${gateQ}"][value="${failOn}"]`);
			check(!!failRadio, 'the failing radio is present on the check card');
			failRadio.checked = true;
			change(failRadio);
			await tick(); await tick();
			const idxAfterAnswer = storageData.session.guided.planIndex;
			check(idxAfterAnswer === gateIdx, 'a failing answer does not auto-advance');

			const nextBtn = document.getElementById('guided-next-btn');
			const announce = document.getElementById('guided-announce');
			click(nextBtn);
			await tick(); await tick();
			check(storageData.session.guided.planIndex === idxAfterAnswer, 'the first Next is held back on a bare failing answer');
			check(announce.textContent.trim() !== '', 'the gate announces to add report wording or evidence');

			click(nextBtn);
			await tick(); await tick();
			check(storageData.session.guided.planIndex !== idxAfterAnswer, 'a repeat Next moves on');

			// Re-render on the still-failing, still-noteless check: there is no
			// note starter (page context is automatic, the note carries only
			// the auditor's own words), so no starter button may render while
			// the soft gate itself still works.
			await goToStep(gateIdx);
			const startCard = document.getElementById('guided-stage-card');
			const noteStartBtn = startCard.querySelector('button[data-guided-note-start]');
			check(!noteStartBtn, 'no note starting-point button renders on a failing empty-note check');
			// Clear the failing answer so later blocks see the seeded state.
			const clearBtn = startCard.querySelector(`button[data-guided-clear="${gateQ}"]`);
			if (clearBtn) { click(clearBtn); await tick(); await tick(); }
		}
	}

	// 10d. Next check steps over a check already answered.
	{
		const before = JSON.parse(JSON.stringify(storageData.session));
		const seeded = JSON.parse(JSON.stringify(storageData.session));
		const answered = id => !!(seeded.guided.answers[id] && seeded.guided.answers[id].answer);
		const run = planNow.findIndex((step, i) => i + 2 < planNow.length
			&& [0, 1, 2].every(o => planNow[i + o].kind === 'check' && !answered(planNow[i + o].questionId)));
		check(run > -1, 'the plan has three unanswered checks in a row');
		if (run > -1) {
			const skipQ = planNow[run + 1].questionId;
			const failOn = window.eval(`ScannerGuided.questionById('${skipQ}').config.failOn`);
			seeded.guided.answers[skipQ] = { answer: failOn === 'yes' ? 'no' : 'yes' };
			seeded.guided.planIndex = run;
			storageData.session = seeded;
			storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, seeded, { rev: 'next-skips-answered' }) } }, 'local'));
			await tick(); await tick();
			click(document.getElementById('guided-next-btn'));
			await tick(); await tick();
			check(storageData.session.guided.planIndex === run + 2, 'Next check skips the answered check and lands on the next unanswered one');
			storageData.session = before;
			storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, before, { rev: 'next-skips-answered-restore' }) } }, 'local'));
			await tick(); await tick();
		}
	}

	// With answer-and-advance on, arrowing through a check's radios saves each
	// answer and keeps the step and focus, so a keyboard user can reach a later
	// option; a pointer selection still advances.
	{
		const advanceBox = document.getElementById('set-answer-advance');
		const advanceWas = advanceBox.checked;
		if (!advanceBox.checked) { advanceBox.checked = true; change(advanceBox); await tick(); }
		const advPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const savedAdvAnswers = JSON.parse(JSON.stringify(storageData.session.guided.answers || {}));
		const candidates = advPlan.map((step, i) => ({ step, i })).filter(x => {
			if (x.step.kind !== 'check' || x.i >= advPlan.length - 1) return false;
			const cfg = window.eval(`ScannerGuided.questionById(${JSON.stringify(x.step.questionId)}).config`);
			return !cfg.subQuestion && cfg.isNaAllowed !== false && (cfg.failOn === 'no' || cfg.failOn === 'yes');
		});
		check(candidates.length >= 2, 'the plan has two plain four-answer checks to advance from');
		if (candidates.length >= 2) {
			const [arrowStep, clickStep] = candidates;
			const passOf = id => {
				const failOn = window.eval(`ScannerGuided.questionById(${JSON.stringify(id)}).config.failOn`);
				return { failOn, pass: failOn === 'no' ? 'yes' : 'no', key: failOn === 'no' ? 'ArrowUp' : 'ArrowDown' };
			};
			[arrowStep, clickStep].forEach(c => { delete storageData.session.guided.answers[c.step.questionId]; });

			const arrowId = arrowStep.step.questionId;
			const arrowInfo = passOf(arrowId);
			await goToStep(arrowStep.i);
			const arrowCard = document.getElementById('guided-stage-card');
			const fromRadio = arrowCard.querySelector(`input[data-guided-radio="${arrowId}"][value="${arrowInfo.failOn}"]`);
			const toRadio = arrowCard.querySelector(`input[data-guided-radio="${arrowId}"][value="${arrowInfo.pass}"]`);
			check(!!fromRadio && !!toRadio, 'the arrowed check offers the failing and the passing answer');
			// The browser's order for an arrow key on a radio: keydown, the
			// neighbouring radio becomes checked and focused, then change.
			fromRadio.focus();
			fromRadio.dispatchEvent(new window.KeyboardEvent('keydown', { key: arrowInfo.key, bubbles: true, cancelable: true }));
			toRadio.checked = true;
			toRadio.focus();
			change(toRadio);
			await tick(); await tick();
			check(storageData.session.guided.planIndex === arrowStep.i,
				`an arrow-key selection change on a check does not advance the step (index ${storageData.session.guided.planIndex}, expected ${arrowStep.i})`);
			const stillCard = document.getElementById('guided-stage-card');
			check(document.activeElement === stillCard.querySelector(`input[data-guided-radio="${arrowId}"][value="${arrowInfo.pass}"]`),
				'focus stays on the newly selected radio after an arrow key');
			check((storageData.session.guided.answers[arrowId] || {}).answer === arrowInfo.pass,
				'the answer is saved when an arrow key selects it');

			const clickId = clickStep.step.questionId;
			const clickInfo = passOf(clickId);
			await goToStep(clickStep.i);
			const clickRadio = document.getElementById('guided-stage-card').querySelector(`input[data-guided-radio="${clickId}"][value="${clickInfo.pass}"]`);
			clickRadio.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
			clickRadio.checked = true;
			change(clickRadio);
			await tick(); await tick();
			check(storageData.session.guided.planIndex !== clickStep.i, 'a pointer selection on a check still advances the step');
			check((storageData.session.guided.answers[clickId] || {}).answer === clickInfo.pass, 'the answer is saved when a click selects it');
		}
		storageData.session.guided.answers = savedAdvAnswers;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'advance-restore' }) } }, 'local'));
		await tick(); await tick();
		if (!advanceWas) { advanceBox.checked = false; change(advanceBox); await tick(); }
	}

	// 10d. Sweep offers render on
	// every check of a sweepable stage (full on the first, compact after), the
	// sweepOffers setting turns them off everywhere, and the worker-read
	// card shortcut-hints setting gains its Settings checkbox.
	{
		const sweepPlanNow = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const pageScanChecks = sweepPlanNow.map((step, i) => ({ step, i })).filter(x => x.step.kind === 'check' && x.step.stageId === 'page-scan');
		check(pageScanChecks.length >= 2, 'the page-scan stage has at least two check steps to offer sweeps on');
		const firstIdx = pageScanChecks[0].i;
		const laterIdx = pageScanChecks[1].i;
		await goToStep(firstIdx);
		let offer = document.querySelector('#guided-stage-card .guided-sweep-offer');
		check(!!offer && !!offer.querySelector('p') && !!offer.querySelector('button[data-guided-sweep-start="page-scan"]'), 'the first check of a sweepable stage keeps the full offer (explainer sentence and button)');
		await goToStep(laterIdx);
		offer = document.querySelector('#guided-stage-card .guided-sweep-offer');
		check(!!offer && !offer.querySelector('p') && !!offer.querySelector('button[data-guided-sweep-start="page-scan"]'), 'a later check of the stage renders the compact offer – the button alone');
		check(!!offer && !!offer.querySelector('button.btn-secondary.btn-sm[data-guided-sweep-start]'), 'the compact offer reuses the btn-secondary btn-sm sweep-start button');

		const sweepSetting = document.querySelector('#settings-modal-overlay #set-sweep-offers');
		check(!!sweepSetting && sweepSetting.checked, 'the sweep-offers setting exists and defaults on');
		check(!sweepSetting.hasAttribute('aria-describedby') && !document.getElementById('set-sweep-offers-hint'), 'the sweep-offers label states the setting on its own, with no hint to describe it');
		sweepSetting.checked = false;
		change(sweepSetting);
		await tick(); await tick();
		check(storageData.panelSettings.sweepOffers === false, 'turning sweep offers off persists in panelSettings');
		check(!document.querySelector('#guided-stage-card .guided-sweep-offer'), 'with the setting off, the later check offers no sweep');
		await goToStep(firstIdx);
		check(!document.querySelector('#guided-stage-card .guided-sweep-offer'), 'with the setting off, the first check offers no sweep either');
		sweepSetting.checked = true;
		change(sweepSetting);
		await tick(); await tick();
		check(storageData.panelSettings.sweepOffers === true, 'turning sweep offers back on persists too');

		const hintsSetting = document.querySelector('#settings-modal-overlay #set-card-shortcut-hints');
		check(!!hintsSetting && hintsSetting.checked, 'the card shortcut-hints setting exists and defaults on');
		check(!hintsSetting.hasAttribute('aria-describedby') && !document.getElementById('set-card-shortcut-hints-hint'), 'the shortcut-hints label states the setting on its own, with no hint to describe it');
		hintsSetting.checked = false;
		change(hintsSetting);
		await tick(); await tick();
		check(storageData.panelSettings.cardShortcutHints === false, 'turning the hints off persists in panelSettings.cardShortcutHints');
		hintsSetting.checked = true;
		change(hintsSetting);
		await tick(); await tick();
	}

	// 11. A long results list gets a focus-revealed
	// bypass link to the next section (W3C G123), and the inline rename
	// editor saves on Enter, cancels on Escape, and names its page.
	const manyFindings = [];
	for (let i = 0; i < 11; i++) {
		manyFindings.push({
			id: `v-${i}`, status: 'violation', ruleId: `rule-${i}`,
			description: `Violation number ${i}.`,
			wcag: '1.1.1', wcagText: '1.1.1 – Non-text Content',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }],
			pageUrl: 'https://example.test/', elements: [],
		});
	}
	storageData.session.findings = storageData.session.findings.concat(manyFindings);
	storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-skip' }) } }, 'local'));
	await tick(); await tick();
	const resultsSkip = document.querySelector('#results-list a.section-skip[data-skip-to-section="review"]');
	check(!!resultsSkip && /\d+/.test(resultsSkip.textContent), 'a long results list leads with a bypass link');
	if (resultsSkip) {
		click(resultsSkip);
		await tick();
		check(document.activeElement === document.querySelector('h2[data-section-heading="review"]'), 'the bypass link lands on the Manual checks suggested heading');
	}

	// Follow-up wording is written in the Workbench:
	// the Scanner has no Follow-up actions section and no recommendation
	// textarea, so the panel never overwrites a curated recommendation.
	check(!document.getElementById('followups-section') && !document.getElementById('followups-list'), 'the Follow-up actions section is gone from the panel');
	check(!document.querySelector('textarea[data-role="recommendation"]'), 'no follow-up recommendation textarea is rendered');
	check(!document.querySelector('.section-toggle[data-section-toggle="followups"]'), 'no Follow-up actions section toggle remains');
	const removeBtn = document.querySelector('#results-list [data-finding-id="v-0"] button[data-act="remove"]');
	check(!!removeBtn, 'finding cards offer Remove');
	if (removeBtn) {
		click(removeBtn);
		await tick();
		const confirmRemove = document.querySelector('#results-list [data-finding-id="v-0"] button[data-act="confirm-remove"]');
		check(!!confirmRemove, 'Remove opens its inline confirmation');
		// The committing confirm inside an inline
		// confirm/cancel step is filled danger; the initiating Remove stays
		// the red-outlined ghost.
		check(confirmRemove.classList.contains('btn-danger') && !confirmRemove.classList.contains('btn-danger-ghost'), 'the committing confirm button is the filled destructive style');
		check(removeBtn.classList.contains('btn-danger-ghost'), 'the initiating Remove button stays the destructive ghost style');
		// Both halves of the two-step carry the delete glyph, so the step that
		// initiates and the step that commits read as the same action.
		check(carriesIcon(removeBtn, 'bin'), 'the initiating Remove button carries the delete icon');
		check(carriesIcon(confirmRemove, 'bin'), 'the committing confirm button carries the same delete icon');
		click(confirmRemove);
		await tick(); await tick();
		check(!storageData.session.findings.some(f => f.id === 'v-0'), 'confirming removes the finding');
		check(document.activeElement === document.querySelector('h2[data-section-heading="results"]'), 'focus lands on the results heading after a confirmed removal');
	}

	const renameOpenBtn = document.querySelector('#coverage-list button[data-act="rename-page"]');
	check(!!renameOpenBtn, 'plan rows offer the rename action');
	if (renameOpenBtn) {
		click(renameOpenBtn);
		await tick();
		const renameInput = document.querySelector('#coverage-list input[data-rename-input]');
		check(!!renameInput, 'the rename editor opens');
		const renameLabel = renameInput && document.querySelector(`#coverage-list label[for="${renameInput.id}"]`);
		check(!!renameLabel && renameLabel.textContent.trim() !== '', 'the rename field names which page it renames');
		renameInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await tick();
		check(!document.querySelector('#coverage-list input[data-rename-input]'), 'Escape cancels the rename editor');
	}

	// 12. Scan this page state: the Settings toggle, the manual route,
	// the detected-state offer block (rendered on broadcast, label edits kept
	// across same-signature re-broadcasts, polite refusals), coverage state
	// lines, the findings-card state qualifier (one shared renderer serves
	// the results and review-queue cards) and the worker-composed completion
	// message.
	{
		click(scanTab);
		await tick();

		// Settings checkbox — the sweepOffers pattern: default on, hint wired.
		const stateSetting = document.querySelector('#settings-modal-overlay #set-state-scan-offers');
		check(!!stateSetting && stateSetting.checked, 'the state-scan offers setting exists and defaults on');
		// How to scan a state is the tutorial's to teach; the setting's own
		// label says what it switches, so it carries no operating hint.
		check(!!stateSetting && !stateSetting.hasAttribute('aria-describedby') && !document.getElementById('set-state-scan-offers-hint'), 'the state-scan offers checkbox carries no operating hint');
		check(window.ScannerTutorial.CHAPTERS.some(chapter => chapter.steps.some(step => /page state/.test(step.note))), 'the tutorial teaches scanning a page state instead');

		// Manual route: the current page has a base scan, so the compact
		// action shows — small and quiet beside the primary Scan this page.
		const manualBtn = document.getElementById('state-scan-btn');
		check(!!manualBtn && !manualBtn.hidden, 'the manual Scan with my own label action shows once the current page has a base scan');
		check(!!manualBtn && manualBtn.classList.contains('btn-ghost') && manualBtn.classList.contains('btn-sm'), 'the manual action is a small quiet button, never competing with Scan this page');
		click(manualBtn);
		await tick();
		const manualForm = document.getElementById('state-scan-form');
		const manualInput = document.getElementById('state-scan-label');
		check(!!manualForm && !manualForm.hidden, 'activating the manual action reveals the inline label form');
		const manualLabelEl = document.querySelector('label[for="state-scan-label"]');
		check(!!manualLabelEl, 'the manual input is named State label');
		check(!!manualInput && manualInput.value === '' && manualInput.placeholder.trim() !== '', 'the manual label input is empty with the example placeholder');
		// An empty label is refused client-side — no round trip.
		sentMessages.length = 0;
		click(document.getElementById('state-scan-confirm'));
		await tick();
		check(!sentMessages.some(m => m && m.type === 'scanner:scan-state'), 'an empty manual label sends no scan-state request');
		const labelError = document.getElementById('state-scan-label-error');
		check(!!labelError && labelError.textContent === copyText('state.refuse.noLabel') && manualInput.nextElementSibling === labelError
			&& manualInput.getAttribute('aria-invalid') === 'true' && manualInput.getAttribute('aria-describedby') === labelError.id
			&& document.activeElement === manualInput,
			'an empty label is refused beside its field, which takes focus');
		// A labelled confirm sends the null-signature manual route.
		stubScanStateResponse = { ok: true, summary: { label: 'Menu open', violations: 0, needsReview: 0, removedElementCount: 0, removedFindingCount: 0, pageTitle: 'Example' } };
		manualInput.value = 'Menu open';
		manualInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		check(!document.getElementById('state-scan-label-error') && !manualInput.hasAttribute('aria-invalid') && !manualInput.hasAttribute('aria-describedby'),
			'typing a label clears the refusal');
		sentMessages.length = 0;
		click(document.getElementById('state-scan-confirm'));
		await tick(); await tick();
		const manualMsg = sentMessages.find(m => m && m.type === 'scanner:scan-state');
		check(!!manualMsg && manualMsg.label === 'Menu open' && manualMsg.signature === null, 'the manual route sends scanner:scan-state with a null signature');
		check(manualForm.hidden && manualInput.value === '', 'a successful manual scan closes and clears the form');

		// The detected offer: a broadcast makes the panel re-query and render
		// the inline block — no modal, no focus move.
		stubStateOffer = { pageKey: 'https://example.test/', signature: 'dialog|cookie settings|div', label: 'Cookie settings dialog open', kind: 'dialog', detectedAt: '2026-07-22T10:00:00Z' };
		const focusBefore = document.activeElement;
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: stubStateOffer }));
		await tick(); await tick();
		const offerBox = document.getElementById('state-offer');
		check(!offerBox.hidden, 'a broadcast offer renders the inline offer block');
		check(offerBox.textContent.includes(copyText('state.detected', { label: 'Cookie settings dialog open' })), 'the offer line names the detected state with a spaced en dash');
		const offerInput = document.getElementById('state-offer-label');
		check(!!offerInput && offerInput.value === 'Cookie settings dialog open', 'the offer label input is prefilled with the derived label');
		check(!!offerBox.querySelector('label[for="state-offer-label"]'), 'the offer input is named State label');
		const offerScanBtn = offerBox.querySelector('button[data-state-act="scan"]');
		const offerDismissBtn = offerBox.querySelector('button[data-state-act="dismiss"]');
		check(!!offerScanBtn && !!offerDismissBtn, 'the offer carries Scan this page state and Dismiss actions');
		check(document.activeElement === focusBefore, 'the appearing offer moves no focus');
		check(document.getElementById('state-offer-announce').textContent.includes(copyText('state.detected', { label: 'Cookie settings dialog open' })), 'a new offer announces one polite line in its visually-hidden live region');
		check(!(document.getElementById('scan-status').textContent || '').includes('New page state detected'), 'the visible scan status does not repeat the offer block\'s own line');
		check(document.getElementById('state-scan-btn').hidden, 'the manual action hides while an offer is showing');

		// A same-signature re-broadcast keeps the auditor's edited label.
		offerInput.value = 'Cookie banner open';
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: stubStateOffer }));
		await tick(); await tick();
		check(document.getElementById('state-offer-label').value === 'Cookie banner open', 'a same-signature re-broadcast keeps the edited label text');

		// Scanning a state that has closed: the worker refuses with the
		// closed-state reason (consuming the offer) — a polite line replaces the offer.
		stubScanStateResponse = { ok: false, reason: 'state-gone' };
		stubStateOffer = null;
		sentMessages.length = 0;
		click(document.querySelector('#state-offer button[data-state-act="scan"]'));
		await tick(); await tick();
		const offerMsg = sentMessages.find(m => m && m.type === 'scanner:scan-state');
		check(!!offerMsg && offerMsg.label === 'Cookie banner open' && offerMsg.signature === 'dialog|cookie settings|div', 'the offer route sends the edited label with the offer signature');
		check(!document.getElementById('state-offer-status').classList.contains('is-error') && document.getElementById('state-offer-status').textContent.trim() !== '', 'a gone state is refused politely');
		check(document.getElementById('state-offer').hidden, 'a gone state clears the offer block');
		check(!document.getElementById('state-scan-btn').hidden, 'the manual action returns once the offer clears');

		// A second offer with a new signature renders afresh; the setting
		// gates rendering only — off hides the block, on shows the
		// still-pending offer again.
		stubStateOffer = { pageKey: 'https://example.test/', signature: 'menu|main navigation|nav', label: 'Menu open', kind: 'menu', detectedAt: '2026-07-22T10:05:00Z' };
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: stubStateOffer }));
		await tick(); await tick();
		check(!document.getElementById('state-offer').hidden, 'a second offer renders for its new signature');
		stateSetting.checked = false;
		change(stateSetting);
		await tick(); await tick();
		check(storageData.panelSettings.stateScanOffers === false, 'turning offers off persists in panelSettings.stateScanOffers');
		check(document.getElementById('state-offer').hidden, 'with the setting off, the offer block does not render');
		stateSetting.checked = true;
		change(stateSetting);
		await tick(); await tick();
		check(!document.getElementById('state-offer').hidden, 'turning the setting back on shows the pending offer again');

		// Dismiss: the worker is told, and the block clears.
		stubStateOffer = null;
		sentMessages.length = 0;
		click(document.querySelector('#state-offer button[data-state-act="dismiss"]'));
		await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:dismiss-state-offer'), 'Dismiss tells the worker to remember the dismissal');
		check(document.getElementById('state-offer').hidden, 'Dismiss clears the offer block');

		// A manual scan sends the typed label alone: the worker decides
		// whether an open overlay is the state being scanned.
		click(document.getElementById('state-scan-btn'));
		await tick();
		document.getElementById('state-scan-label').value = 'Account menu open';
		stubScanStateResponse = { ok: true, summary: { label: 'Account menu open', violations: 0, needsReview: 0 } };
		sentMessages.length = 0;
		click(document.getElementById('state-scan-confirm'));
		await tick(); await tick();
		const preferMsg = sentMessages.find(m => m && m.type === 'scanner:scan-state');
		check(!!preferMsg && preferMsg.label === 'Account menu open' && !('preferDetected' in preferMsg) && !preferMsg.id, 'a manual scan sends the typed label and no state id');

		// The Page states list: each state seen open and not scanned is one
		// row, a fixed page view is neither listed nor counted, and an open
		// in-place kind lists at most ten rows beside its true total.
		const openState = (id, label, kind, extra) => Object.assign({ id, label, kind, signature: `sig-${id}`, scanned: false, dismissed: false, includedInPageScan: false }, extra || {});
		const sections = Array.from({ length: 12 }, (_, i) => openState(`d${i}`, `Section ${i + 1} expanded`, 'disclosure'));
		const openStates = [openState('o1', 'Sign-in dialog open', 'dialog'), openState('o2', 'Help pop-up open', 'popover', { dismissed: true })].concat(sections);
		const seen = openStates.map(state => ({ id: state.id, label: state.label, kind: state.kind })).concat([{ id: 'c1', label: 'Filters menu open', kind: 'menu' }]);
		stubStateView = {
			pageKey: 'https://example.test/', armed: true, atSafe: false, hasPageScan: true,
			scanned: [
				{ id: 's1', label: 'Search menu open', kind: 'menu', origin: 'detected', trigger: { name: 'Search' }, violationCount: 1, needsReviewCount: 0, sharedInstanceCount: 0 },
				{ id: 'v1', label: 'Fixed page view', kind: 'view', origin: 'view', violationCount: 0, needsReviewCount: 0, sharedInstanceCount: 0 },
			],
			open: openStates.concat([openState('b1', 'Cookie banner open', 'dialog', { includedInPageScan: true })]),
			seenUnscanned: seen,
			dismissedCount: 1,
			hints: null,
			counts: { scanned: 1, total: 1 + seen.length },
		};
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: null }));
		await tick(); await tick();
		const statesBox = document.getElementById('page-states');
		const statesBody = document.getElementById('page-states-body');
		check(!!statesBox && !statesBox.hidden && statesBox.tagName === 'DETAILS' && !statesBox.open && !!statesBox.closest('.scan-controls'), 'known page states fold inside the scan card');
		statesBox.querySelector('summary').click();
		check(statesBox.open, 'the summary opens the page states');
		const progress = document.getElementById('page-states-progress');
		check(!progress.hidden && progress.value === 1 && progress.max === 16, 'the track uses scanned and known state counts');
		check(document.getElementById('page-states-summary').textContent === copyText('state.list.summary', { scanned: 1, total: 16 }), 'the summary counts scanned states against every state seen');
		const rowIds = Array.from(statesBody.querySelectorAll('[data-state-row]')).map(el => el.getAttribute('data-state-row'));
		check(!rowIds.includes('v1') && !rowIds.includes('b1'), 'a fixed page view and a state open at the page scan are not rows');
		check(rowIds.filter(id => /^d\d+$/.test(id)).length === 10, 'an open in-place kind lists ten rows');
		check(statesBody.textContent.includes(copyText('state.list.kindCapped', { kind: copyText('state.kind.disclosure'), shown: 10, count: 12 })), 'a capped kind names how many it shows of its true total');
		check(rowIds.length + 2 === 16 && ['o1', 'o2', 'c1', 's1'].every(id => rowIds.includes(id)), 'every counted state is a row once, apart from the capped in-place rows');
		check(new Set(rowIds).size === rowIds.length, 'no state is listed twice');

		// Rename keeps the row and moves focus back to it; Remove asks first.
		const scannedDetails = statesBody.querySelector('[data-state-status="scanned"] details');
		check(!!scannedDetails && !scannedDetails.open, 'a scanned state folds its actions under the tick');
		scannedDetails.querySelector('summary').click();
		click(statesBody.querySelector('[data-state-key="rename|s1"]'));
		await tick();
		const renameField = document.getElementById('page-state-rename-field');
		check(!!renameField && document.activeElement === renameField, 'Rename opens a labelled field with focus in it');
		renameField.value = 'Site search menu open';
		stubStateView.scanned[0] = Object.assign({}, stubStateView.scanned[0], { label: 'Site search menu open' });
		sentMessages.length = 0;
		click(statesBody.querySelector('[data-state-key="rename-save|s1"]'));
		await tick(); await tick(); await tick();
		const renameMsg = sentMessages.find(m => m && m.type === 'scanner:state-rename');
		check(!!renameMsg && renameMsg.id === 's1' && renameMsg.label === 'Site search menu open', 'Save label sends the new label for that state');
		check(document.activeElement && document.activeElement.getAttribute('data-state-row') === 's1', 'after a rename focus returns to the renamed row');
		sentMessages.length = 0;
		click(statesBody.querySelector('[data-state-key="remove|s1"]'));
		await tick();
		check(!sentMessages.some(m => m && m.type === 'scanner:state-remove') && document.activeElement === statesBody.querySelector('[data-state-key="remove-yes|s1"]'), 'Remove asks for confirmation before anything is removed');
		stubStateView.scanned = stubStateView.scanned.slice(1);
		stubStateView.counts = { scanned: 0, total: seen.length };
		click(statesBody.querySelector('[data-state-key="remove-yes|s1"]'));
		await tick(); await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:state-remove' && m.id === 's1'), 'confirming Remove tells the worker which state to remove');
		check(document.getElementById('page-states-summary').textContent === copyText('state.list.summary', { scanned: 0, total: 15 }) && document.activeElement === document.getElementById('page-states-summary'), 'after a removal the summary recounts and takes focus');
		sentMessages.length = 0;
		click(statesBody.querySelector('[data-state-list="restore"]'));
		await tick(); await tick();
		check(sentMessages.some(m => m && m.type === 'scanner:state-restore-dismissed'), 'Restore asks the worker to offer dismissed states again');

		// A typed label survives a second state opening: the newer offer
		// waits and is announced, and the block is not rebuilt.
		stubStateOffer = { id: 'o1', pageKey: 'https://example.test/', signature: 'sig-o1', label: 'Sign-in dialog open', kind: 'dialog' };
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: stubStateOffer }));
		await tick(); await tick();
		const firstInput = document.getElementById('state-offer-label');
		firstInput.value = 'Sign-in dialog, empty form';
		stubStateView.open.push(openState('o3', 'Basket dialog open', 'dialog'));
		stubStateView.seenUnscanned.push({ id: 'o3', label: 'Basket dialog open', kind: 'dialog' });
		stubStateOffer = { id: 'o3', pageKey: 'https://example.test/', signature: 'sig-o3', label: 'Basket dialog open', kind: 'dialog' };
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: stubStateOffer }));
		await tick(); await tick();
		check(document.getElementById('state-offer-label') === firstInput && firstInput.value === 'Sign-in dialog, empty form', 'a typed label survives a second state opening');
		check(document.getElementById('state-offer-announce').textContent.includes(copyText('state.offer.queued', { label: 'Basket dialog open' })), 'the waiting state is announced once');
		stubStateOffer = null;
		stubStateView = null;
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: null }));
		await tick(); await tick();

		// Coverage state lines and the findings-card state qualifier arrive
		// with the session (a state scan recorded by the worker).
		const stateSession = JSON.parse(JSON.stringify(storageData.session));
		stateSession.pages['https://example.test/'].states = [{
			label: 'Cookie settings dialog open',
			signature: 'dialog|cookie settings|div',
			scannedAt: '2026-07-22T10:06:00Z',
			violationCount: 2,
			needsReviewCount: 1,
			elementTypes: ['forms'],
			elementDetail: [],
		}];
		stateSession.findings.push({
			id: 'v-state-1', status: 'violation', ruleId: 'button-name',
			description: 'Buttons in the cookie dialog do not have an accessible name.',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: 'Name, Role, Value' }],
			pageUrl: 'https://example.test/', pageTitle: 'Example', elements: [],
			stateLabel: 'Cookie settings dialog open',
		});
		storageData.session = stateSession;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, stateSession, { rev: 'foreign-states' }) } }, 'local'));
		await tick(); await tick();
		const stateLine = document.querySelector('#coverage-list .coverage-state');
		check(!!stateLine && stateLine.textContent.includes('Cookie settings dialog open') && (stateLine.textContent.match(/\d+/g) || []).join(',') === '2,1', 'a recorded state renders its own coverage line with the base row count wording');
		const stateCard = document.querySelector('#results-list [data-finding-id="v-state-1"]');
		check(!!stateCard && stateCard.textContent.includes('Example') && stateCard.textContent.includes('Cookie settings dialog open'), 'a state finding names its state beside the page context on its card');

		// Both types of completed scan announce the worker's count summary.
		storageData.scanState = { phase: 'complete', done: 0, total: 0, message: 'Scanned Example – Cookie settings dialog open: 2 findings, 1 manual check. Instances already found on the base page were not repeated.' };
		storageListeners.forEach(fn => fn({ scanState: { newValue: storageData.scanState } }, 'local'));
		await tick(); await tick();
		check(document.getElementById('scan-status').textContent === storageData.scanState.message, 'the completion status renders the worker-composed state message');
		for (const [problems, checks] of [[0, 0], [1, 3]]) {
			const message = copyText('scan.status.completeWithCounts', {
				problems: problems === 1 ? copyText('scan.status.problemOne') : copyText('scan.status.problemCount', { count: problems }),
				checks: copyText('state.scan.checks', { count: checks }),
			});
			storageData.scanState = { phase: 'complete', tabUrl: 'https://example.test/', done: 0, total: 0, message };
			storageListeners.forEach(fn => fn({ scanState: { newValue: storageData.scanState } }, 'local'));
			await tick(); await tick();
			check(document.getElementById('scan-status').textContent === message, `base-scan completion announces ${problems} problems and ${checks} manual checks`);
		}
		// A capture pass writes scanState once per screenshot. Those writes
		// move one status line and no list, so the lists must not be rebuilt
		// for them.
		const listIds = ['results-list', 'advisory-list', 'review-list', 'elements-list'];
		const before = listIds.map(id => document.getElementById(id)?.innerHTML || '');
		let listRebuilds = 0;
		const listNodes = listIds.map(id => document.getElementById(id)).filter(Boolean);
		const innerHTMLDescriptor = Object.getOwnPropertyDescriptor(window.Element.prototype, 'innerHTML');
		Object.defineProperty(window.Element.prototype, 'innerHTML', {
			configurable: true,
			enumerable: innerHTMLDescriptor.enumerable,
			get: innerHTMLDescriptor.get,
			set(value) {
				if (listNodes.includes(this)) listRebuilds += 1;
				return innerHTMLDescriptor.set.call(this, value);
			},
		});
		for (let captured = 1; captured <= 6; captured += 1) {
			storageData.scanState = { phase: 'capturing', done: captured, total: 6 };
			storageListeners.forEach(fn => fn({ scanState: { newValue: storageData.scanState } }, 'local'));
			await tick();
		}
		Object.defineProperty(window.Element.prototype, 'innerHTML', innerHTMLDescriptor);
		check(document.getElementById('scan-status').textContent === copyText('scan.status.capturing', { done: 6, total: 6 }),
			'each capture progress write moves the scan status line');
		check(listRebuilds === 0, `capture progress rebuilds no finding list (${listRebuilds} list rebuilds over 6 progress writes)`);
		check(listIds.every((id, i) => (document.getElementById(id)?.innerHTML || '') === before[i]),
			'the finding lists still hold what the scan left in them');

		storageData.scanState = { phase: 'idle' };
		storageListeners.forEach(fn => fn({ scanState: { newValue: storageData.scanState } }, 'local'));
		await tick();
	}

	// 13. The automated 320 px reflow scan (pass 3 of the reflow-scan work):
	// the explicit action beside Scan with my own label, the inline confirm block
	// stating the window-move consequence BEFORE the committing click, the
	// dedicated polite live region, the worker refusals worded exactly, and
	// independence from pending state offers.
	{
		const reflowBtn = document.getElementById('reflow-scan-btn');
		const reflowForm = document.getElementById('reflow-scan-form');
		const reflowStatus = document.getElementById('reflow-scan-status');
		check(!!reflowBtn && !reflowBtn.hidden, 'the Scan at 320 px wide action shows once the current page has a base scan');
		check(!!reflowBtn && reflowBtn.textContent.trim() === copyText('scan.reflow.action'), 'the action is labelled Scan at 320 px wide');
		check(!!reflowBtn && reflowBtn.classList.contains('btn-ghost') && reflowBtn.classList.contains('btn-sm'), 'the reflow action is a small quiet button beside Scan with my own label');
		check(!!reflowStatus && reflowStatus.getAttribute('role') === 'status' && reflowStatus.getAttribute('aria-live') === 'polite', 'the reflow flow has its own live-region status line, separate from the state-scan one');

		// A pending state offer hides the manual state-scan action but never
		// the reflow action — the two routes are independent.
		stubStateOffer = { pageKey: 'https://example.test/', signature: 'dialog|newsletter|div', label: 'Newsletter dialog open', kind: 'dialog', detectedAt: '2026-07-22T10:10:00Z' };
		runtimeListeners.forEach(fn => fn({ type: 'scanner:state-offer', tabId: 1, offer: stubStateOffer }));
		await tick(); await tick();
		check(document.getElementById('state-scan-btn').hidden, 'the manual state-scan action hides while the offer shows (the established rule)');
		check(!reflowBtn.hidden, 'a pending state offer does not hide the reflow action');
		stubStateOffer = null;
		click(document.querySelector('#state-offer button[data-state-act="dismiss"]'));
		await tick(); await tick();

		// Reveal: the consequence is stated before any scan message is sent.
		sentMessages.length = 0;
		click(reflowBtn);
		await tick();
		check(!reflowForm.hidden && reflowBtn.getAttribute('aria-expanded') === 'true', 'activating the action reveals the inline confirm block');
		const reflowHint = document.getElementById('reflow-scan-hint');
		check(!!reflowHint && reflowHint.textContent.trim() === copyText('scan.reflow.hint'), 'the confirm block states the window-move consequence exactly');
		check(sentMessages.length === 0, 'revealing the confirm block sends no messages — the consequence is stated before any scan');
		const reflowConfirm = document.getElementById('reflow-scan-confirm');
		check(!!reflowConfirm && reflowConfirm.textContent.trim() === copyText('scan.reflow.confirm'), 'the committing button states the outcome');
		check(document.activeElement === reflowConfirm, 'revealing the confirm block moves focus to the confirm button');

		// Cancel: the form hides, nothing is sent, focus returns.
		sentMessages.length = 0;
		click(document.getElementById('reflow-scan-cancel'));
		await tick();
		check(reflowForm.hidden && reflowBtn.getAttribute('aria-expanded') === 'false', 'Cancel hides the confirm block');
		check(sentMessages.length === 0, 'Cancel sends nothing');
		check(document.activeElement === reflowBtn, 'Cancel returns focus to the reflow action');

		// The worker's polite refusals render their exact copy in the reflow
		// flow's own status line, never the state-scan one.
		click(reflowBtn);
		await tick();
		stubReflowResponse = { ok: false, reason: 'no-base-scan' };
		click(reflowConfirm);
		await tick(); await tick();
		check(reflowStatus.classList.contains('is-error') && reflowStatus.textContent.trim() !== '', 'the no-base-scan refusal renders its exact copy');
		stubReflowResponse = { ok: false, reason: 'at-safe' };
		click(reflowConfirm);
		await tick(); await tick();
		check(reflowStatus.textContent === "AT-safe mode is on – the reflow scan moves the page's window, so it stays off during assistive-technology testing.", 'the at-safe refusal renders its exact copy');
		check(!(document.getElementById('state-offer-status').textContent || '').includes('reflow'), 'reflow refusals never write into the state-scan status line');
		check(!reflowConfirm.disabled, 'the confirm control is re-enabled after a refusal');

		// A confirmed scan sends the bare scanner:scan-reflow message and
		// nothing else; completion arrives via the scanState storage path.
		stubReflowResponse = { ok: true, summary: { label: '320 px reflow view', violations: 1, needsReview: 1, pageTitle: 'Example' } };
		sentMessages.length = 0;
		click(reflowConfirm);
		await tick(); await tick();
		const reflowMsgs = sentMessages.filter(m => m && m.type === 'scanner:scan-reflow');
		check(reflowMsgs.length === 1 && Object.keys(reflowMsgs[0]).length === 1, 'confirming sends { type: scanner:scan-reflow } with no payload');
		check(sentMessages.length === 1, 'confirming sends nothing besides the reflow scan request');
		check(reflowForm.hidden && reflowBtn.getAttribute('aria-expanded') === 'false', 'a started reflow scan hides the confirm block');
		check(reflowStatus.textContent === '', 'a started reflow scan clears the reflow status — progress arrives through the shared scan status');
		stubReflowResponse = { ok: false, error: 'stubbed' };
	}

	// 13b. More scans: the extra scans sit in one disclosure beside the
	// primary, shown only while it holds a scan to offer; Find reaches a scan
	// inside it with the disclosure closed; and the reflow check's step offers
	// the same 320 px scan, sending the same request.
	{
		const scanBtn = document.getElementById('scan-btn');
		const moreBtn = document.getElementById('more-scans-btn');
		const moreBox = document.getElementById('more-scans');
		const stateBtn = document.getElementById('state-scan-btn');
		const reflowBtn = document.getElementById('reflow-scan-btn');
		if (moreBtn.getAttribute('aria-expanded') === 'true') click(moreBtn);
		await tick();
		check(!moreBtn.hidden && moreBtn.getAttribute('aria-controls') === 'more-scans',
			'More scans shows once the current page has a base scan, and names the block it opens');
		check(moreBox.hidden && moreBtn.getAttribute('aria-expanded') === 'false', 'More scans starts closed');
		check(moreBox.contains(stateBtn) && moreBox.contains(reflowBtn) && !stateBtn.hidden && !reflowBtn.hidden,
			'More scans holds both Scan with my own label and Scan at 320 px wide');
		const firstRow = scanBtn.parentElement;
		check(scanBtn.nextElementSibling === moreBtn && firstRow.contains(document.getElementById('record-toggle-btn'))
			&& !firstRow.contains(stateBtn) && !firstRow.contains(reflowBtn),
			'Scan, More scans and Record share the action row');
		check(document.querySelector('.scan-title-row').contains(document.getElementById('guided-log-btn')),
			'Log something sits alongside the page title in a wide window');
		const wideWidth = window.innerWidth;
		window.innerWidth = 360;
		window.dispatchEvent(new window.Event('resize'));
		check(firstRow.nextElementSibling.contains(document.getElementById('guided-log-btn')),
			'Log something follows the scan actions in a narrow panel');
		window.innerWidth = wideWidth;
		window.dispatchEvent(new window.Event('resize'));
		check(firstRow.querySelector('.btn-primary') === scanBtn && firstRow.querySelectorAll('.btn-primary').length === 1,
			'Scan this page is the only primary action in the row');
		check(moreBtn.classList.contains('btn-secondary') && !moreBtn.classList.contains('btn-primary'), 'More scans is a secondary control');
		click(moreBtn);
		await tick();
		check(!moreBox.hidden && moreBtn.getAttribute('aria-expanded') === 'true', 'More scans opens on activation');
		click(moreBtn);
		await tick();
		check(moreBox.hidden && moreBtn.getAttribute('aria-expanded') === 'false', 'More scans closes again on a second activation');

		// A page with no base scan shows the prerequisite in More scans.
		stubPageTab = { id: 7, url: 'https://elsewhere.test/', title: 'Elsewhere' };
		tabActivatedListeners.forEach(fn => fn({ tabId: 7 }));
		await tick(); await tick(); await tick();
		check(stateBtn.hidden && reflowBtn.hidden, 'a page with no base scan offers neither extra scan');
		check(!moreBtn.hidden && moreBox.hidden, 'More scans stays available on an unscanned page');
		click(moreBtn);
		check(!moreBox.hidden && !document.getElementById('more-scans-first').hidden,
			'More scans explains what must happen before an extra scan');
		stubPageTab = null;
		tabActivatedListeners.forEach(fn => fn({ tabId: 1 }));
		await tick(); await tick(); await tick();
		check(!moreBtn.hidden && moreBox.hidden, 'More scans returns, closed, on a page with a base scan');

		// Find reaches the 320 px scan with More scans closed: the disclosure
		// opens and the scan's confirm block takes focus.
		// The panel loads Find's index after the modules this smoke loads above.
		click(document.getElementById('find-btn'));
		await tick();
		const findInput = document.getElementById('find-input');
		findInput.value = '1.4.10';
		findInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		await tick();
		const scanOption = Array.from(document.querySelectorAll('#find-results [role="option"]')).find(option => option.textContent.includes(copyText('scan.reflow.action')));
		check(!!scanOption, 'Find lists the 320 px scan under 1.4.10');
		sentMessages.length = 0;
		if (scanOption) click(scanOption);
		await tick(); await tick();
		check(!moreBox.hidden && moreBtn.getAttribute('aria-expanded') === 'true', 'choosing the scan in Find opens More scans');
		check(!document.getElementById('reflow-scan-form').hidden && document.activeElement === document.getElementById('reflow-scan-confirm'),
			'choosing the scan in Find opens its confirm block with focus on the confirm button');
		check(!sentMessages.some(m => m && m.type === 'scanner:scan-reflow'), 'choosing the scan in Find runs nothing before the confirm');
		click(document.getElementById('reflow-scan-cancel'));
		await tick();
		check(document.activeElement === reflowBtn, 'Cancel returns focus to the scan inside More scans');
		// The request More scans sends, for the step's to match.
		click(reflowBtn);
		await tick();
		stubReflowResponse = { ok: true, summary: { label: '320 px reflow view', violations: 0, needsReview: 0, pageTitle: 'Example' } };
		sentMessages.length = 0;
		click(document.getElementById('reflow-scan-confirm'));
		await tick(); await tick();
		const hubRequests = sentMessages.filter(m => m && m.type === 'scanner:scan-reflow');
		check(hubRequests.length === 1, 'More scans sends one reflow scan request');
		const hubRequest = hubRequests[0] || null;
		stubReflowResponse = { ok: false, error: 'stubbed' };

		// The reflow check's step offers the same scan as the automated half
		// of 1.4.10.
		click(guidedTab);
		await tick();
		const priorIndex = storageData.session.guided.planIndex;
		const reflowPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const reflowIdx = reflowPlan.findIndex(step => step.kind === 'check' && step.questionId === 'q-p3-reflow');
		check(reflowIdx > -1, 'the plan has the reflow check');
		storageData.session.guided.planIndex = reflowIdx;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-reflow-step' }) } }, 'local'));
		await tick(); await tick();
		const stepCard = document.getElementById('guided-stage-card');
		const stepOpen = () => stepCard.querySelector('button[data-guided-reflow-scan="open"]');
		const stepForm = () => document.getElementById('guided-reflow-scan-form');
		const stepStatus = () => document.getElementById('guided-reflow-scan-status');
		const walkthroughLaunch = stepCard.querySelector('button[data-guided-open-helper="reflow320"]');
		check(!!stepOpen() && stepOpen().textContent.trim() === copyText('scan.reflow.action'), 'the reflow check offers Scan at 320 px wide');
		check(!!walkthroughLaunch && !!stepOpen() && walkthroughLaunch.parentElement === stepOpen().parentElement,
			'the step offers the scan in the same row as the walkthrough launch');
		check(!!stepForm() && stepForm().hidden && stepOpen().getAttribute('aria-expanded') === 'false' && stepOpen().getAttribute('aria-controls') === 'guided-reflow-scan-form',
			'the step’s confirm block starts closed, named by its control');
		sentMessages.length = 0;
		click(stepOpen());
		await tick();
		check(!stepForm().hidden && stepOpen().getAttribute('aria-expanded') === 'true', 'the step’s scan opens its confirm block');
		check(stepForm().querySelector('.reflow-scan-hint').textContent.trim() === copyText('scan.reflow.hint'),
			'the step states the window move before the committing click, in the hub’s words');
		const stepConfirm = () => stepCard.querySelector('button[data-guided-reflow-scan="confirm"]');
		check(!!stepConfirm() && stepConfirm().textContent.trim() === copyText('scan.reflow.confirm') && document.activeElement === stepConfirm(),
			'opening the step’s confirm block moves focus to its confirm button');
		check(sentMessages.length === 0, 'opening the step’s confirm block sends nothing');
		click(stepCard.querySelector('button[data-guided-reflow-scan="cancel"]'));
		await tick();
		check(stepForm().hidden && document.activeElement === stepOpen(), 'Cancel in the step closes the block and returns focus to its scan');

		click(stepOpen());
		await tick();
		stubReflowResponse = { ok: false, reason: 'at-safe' };
		click(stepConfirm());
		await tick(); await tick();
		check(stepStatus().textContent === "AT-safe mode is on – the reflow scan moves the page's window, so it stays off during assistive-technology testing."
			&& stepStatus().classList.contains('is-error') && !stepForm().hidden,
			'a refusal reads in the step’s own status line and keeps the confirm block open');

		stubReflowResponse = { ok: true, summary: { label: '320 px reflow view', violations: 0, needsReview: 1, pageTitle: 'Example' } };
		sentMessages.length = 0;
		click(stepConfirm());
		await tick(); await tick();
		const stepRequests = sentMessages.filter(m => m && m.type === 'scanner:scan-reflow');
		check(stepRequests.length === 1 && !!hubRequest && JSON.stringify(stepRequests[0]) === JSON.stringify(hubRequest),
			'the step’s confirm sends the same scan request as More scans');
		check(sentMessages.length === 1, 'the step’s confirm sends nothing besides the reflow scan request');
		check(stepForm().hidden && stepOpen().getAttribute('aria-expanded') === 'false', 'a finished scan closes the step’s confirm block');
		check(stepStatus().textContent === `${copyText('scan.status.complete')} ${copyText('scan.view.stepNext')}`,
			'the step’s status line reports the scan and names the next action');
		const reflowLegend = stepCard.querySelector('#guided-q-q-p3-reflow > fieldset > legend');
		check(!!reflowLegend && document.activeElement === reflowLegend, 'focus moves to the check’s question once the scan finishes');
		stubReflowResponse = { ok: false, error: 'stubbed' };

		// Another page without a base scan: the step does not offer the scan.
		stubPageTab = { id: 7, url: 'https://elsewhere.test/', title: 'Elsewhere' };
		tabActivatedListeners.forEach(fn => fn({ tabId: 7 }));
		await tick(); await tick(); await tick();
		check(!stepCard.querySelector('button[data-guided-reflow-scan="open"]'), 'the step does not offer the scan on a page with no base scan');
		stubPageTab = null;
		tabActivatedListeners.forEach(fn => fn({ tabId: 1 }));
		await tick(); await tick(); await tick();

		storageData.session.guided.planIndex = priorIndex;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-reflow-step-back' }) } }, 'local'));
		await tick(); await tick();
		click(scanTab);
		await tick();
	}

	// Dialog focus check card (Pass B of the modal-dialog preset): the four
	// controls in flow order, evidence-driven recommended findings through
	// ScannerHelpers.dialogRecommendedPresets, the shared tab-stop recorder
	// started without moving focus, and the polite no-dialog status.
	{
		const dialogCard = document.querySelector('#helper-dialog');
		check(!!dialogCard, 'the Dialog focus check card renders');
		// Operating the dialog check is the tutorial's to teach: the card
		// carries its controls and results, and no how-to paragraph.
		check(!dialogCard.querySelector('.section-hint') && !/Open the dialog or menu on the page first/.test(dialogCard.textContent), 'the dialog card carries no operating instructions');
		check(window.ScannerTutorial.CHAPTERS.some(chapter => chapter.steps.some(step => /Open the dialog or menu on the page first/.test(step.instruction))), 'the tutorial teaches opening the dialog before the check');
		const dialogActs = Array.from(dialogCard.querySelectorAll('button[data-helper-act]')).map(b => b.dataset.helperAct);
		check(['dialog-check-open', 'dialog-record-start', 'dialog-record-stop', 'dialog-check-closed'].every(a => dialogActs.includes(a)), 'the four dialog controls render');
		const dialogStartBtn = dialogCard.querySelector('button[data-helper-act="dialog-record-start"]');
		const dialogStopBtn = dialogCard.querySelector('button[data-helper-act="dialog-record-stop"]');
		check(dialogStopBtn.hidden && !dialogStartBtn.hidden, 'Stop and check the recording stays hidden until a dialog recording starts');
		const dialogResults = dialogCard.querySelector('[data-role="helper-results"]');
		const dialogPresets = dialogCard.querySelector('[data-role="helper-presets"]');
		const dialogStatus = dialogCard.querySelector('[data-role="helper-status"]');
		const stubDialog = { signature: 'dialog|cookie settings|div', label: 'Cookie settings dialog open', kind: 'dialog', selector: 'div.modal', html: '<div class="modal">' };

		// Check the open dialog, focus inside: evidence lines, no
		// recommendations — the flat Log a finding list stays.
		stubDialogCheckResponse = { ok: true, dialog: stubDialog, focus: { inside: true, selector: 'button.close', name: 'Close', tag: 'button', isBody: false }, stops: [] };
		click(dialogCard.querySelector('button[data-helper-act="dialog-check-open"]'));
		await tick(); await tick();
		check(dialogResults.textContent.includes('Cookie settings dialog open'), 'the evidence names the detected dialog');
		check(dialogResults.textContent.includes('Close'), 'the focus line names the focused control');
		check(!dialogPresets.querySelector('.guided-summary-note') && !!dialogPresets.querySelector('button[data-preset-id]'), 'clean evidence keeps the flat Log a finding list');

		// Focus outside the open dialog: the focus-not-moved preset is
		// recommended up front, with the detected-automatically caveat.
		stubDialogCheckResponse = { ok: true, dialog: stubDialog, focus: { inside: false, selector: 'input.search', name: 'Search', tag: 'input', isBody: false }, stops: [] };
		click(dialogCard.querySelector('button[data-helper-act="dialog-check-open"]'));
		await tick(); await tick();
		check(dialogResults.textContent.includes('Search'), 'the focus-outside line names where focus actually is');
		check(!!dialogPresets.querySelector('.helper-log-label .guided-summary-note'), 'focus-outside evidence surfaces Recommended findings with the caveat');
		const notMovedBtn = dialogPresets.querySelector('.finding-actions button[data-preset-id="dialog-focus-not-moved"]');
		check(!!notMovedBtn && !notMovedBtn.closest('details.helper-more-presets'), 'the focus-not-moved preset is recommended up front');

		// The shared recorder rules stand: section 6d's tab-stop recording is
		// still live, so a dialog start refuses politely.
		click(dialogStartBtn);
		await tick();
		check(dialogStatus.textContent.trim() !== '', 'starting over a live recording refuses politely');
		stubTabStopsResponse = [];
		click(tabStopsCard.querySelector('button[data-helper-act="tab-stop"]'));
		await tick();

		// A clean dialog start records from where focus is now — explicit,
		// and never resetting the page's focus starting point.
		sentMessages.length = 0;
		click(dialogStartBtn);
		await tick();
		const dialogStartMsg = sentMessages.find(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start');
		check(!!dialogStartMsg && dialogStartMsg.extra && dialogStartMsg.extra.explicit === true && dialogStartMsg.extra.resetPageTabStart === false, 'the dialog recording starts explicitly without resetting the page tab-start');
		/* The dialog card's Start keeps the panel: the auditor stays here to
		   Tab through the dialog and then Stop. Arming would have the worker
		   switch the active tab away and back under an open dialog, which can
		   dismiss the very dialog being checked — so this path never arms. */
		check(!sentMessages.some(m => m && m.type === 'scanner:focus-handover-arm'), 'the dialog recording never arms the focus handover');
		check(dialogStatus.textContent.trim() !== '', 'the start consequence is stated in the status line');
		check(!dialogStopBtn.hidden && dialogStartBtn.hidden, 'the stop control appears while the dialog recording runs');

		// Stop and check: one recorded stop lands outside the dialog, so the
		// outside list renders and the focus-escapes preset is recommended.
		stubTabStopsResponse = [
			{ selector: 'button.inside', name: 'Save choices', tag: 'button' },
			{ selector: 'a.behind', name: 'Skip to content', tag: 'a' },
		];
		stubDialogCheckResponse = {
			ok: true, dialog: stubDialog,
			focus: { inside: true, selector: 'button.inside', name: 'Save choices', tag: 'button', isBody: false },
			stops: [
				{ selector: 'button.inside', resolved: true, inside: true },
				{ selector: 'a.behind', resolved: true, inside: false },
			],
		};
		sentMessages.length = 0;
		click(dialogStopBtn);
		await tick(); await tick();
		const stopCheckMsg = sentMessages.find(m => m && m.type === 'scanner:dialog-check');
		check(!!stopCheckMsg && Array.isArray(stopCheckMsg.stops) && stopCheckMsg.stops.join(',') === 'button.inside,a.behind', 'stopping sends the recorded stop selectors to the dialog check');
		check((dialogResults.textContent.match(/\d+/g) || []).join(',').includes('1,2'), 'outside stops are counted honestly');
		check(/Skip to content/.test(dialogResults.textContent), 'the outside stop is listed by name');
		check(dialogStopBtn.hidden && !dialogStartBtn.hidden, 'the stop control hides again once the recording is checked');
		const escapesBtn = dialogPresets.querySelector('.finding-actions button[data-preset-id="dialog-focus-escapes"]');
		check(!!escapesBtn && !escapesBtn.closest('details.helper-more-presets'), 'the focus-escapes preset is recommended up front');

		// Logging from the recommended preset: prefilled description, the
		// dialog element and outside stop as evidence, in-place confirmation.
		click(escapesBtn);
		await tick();
		const dialogForm = dialogCard.querySelector('[data-role="helper-form"]');
		const dialogText = dialogForm.querySelector('textarea[data-role="helper-text"]');
		const escapesPreset = window.ScannerHelpers.presetFor('dialog', 'dialog-focus-escapes');
		check(!!dialogText && dialogText.value === escapesPreset.description, 'the log form prefills the preset description');
		sentMessages.length = 0;
		click(dialogForm.querySelector('button[data-helper-act="log-finding"]'));
		await tick(); await tick();
		const dialogLogMsg = sentMessages.find(m => m && m.type === 'scanner:helper-log-finding');
		check(!!dialogLogMsg && dialogLogMsg.finding && dialogLogMsg.finding.elements.some(e => e.target === 'div.modal'), 'the logged finding carries the dialog element as evidence');
		check(!!dialogLogMsg && dialogLogMsg.finding.elements.some(e => e.target === 'a.behind'), 'the logged finding carries the outside stop as evidence');
		check(['guided.review.logged', 'guided.review.loggedWithShot'].some(key => dialogForm.textContent.includes(copyText(key))), 'logging confirms in place of the destroyed form');

		// Check after closing, same signature still visible: still-open line
		// and the no-escape preset recommended.
		stubDialogCheckResponse = { ok: true, dialog: stubDialog, focus: { inside: true, selector: 'button.inside', name: 'Save choices', tag: 'button', isBody: false }, stops: [] };
		click(dialogCard.querySelector('button[data-helper-act="dialog-check-closed"]'));
		await tick(); await tick();
		const noEscapeBtn = dialogPresets.querySelector('.finding-actions button[data-preset-id="dialog-no-escape"]');
		check(!!noEscapeBtn && !noEscapeBtn.closest('details.helper-more-presets'), 'the no-escape preset is recommended up front');

		// Check after closing, dialog closed with focus dropped to the body:
		// the focus-lost preset is recommended.
		stubDialogCheckResponse = { ok: true, dialog: null, focus: { inside: false, selector: '', name: '', tag: 'body', isBody: true }, stops: [] };
		click(dialogCard.querySelector('button[data-helper-act="dialog-check-closed"]'));
		await tick(); await tick();
		const focusLostBtn = dialogPresets.querySelector('.finding-actions button[data-preset-id="dialog-focus-lost"]');
		check(!!focusLostBtn && !focusLostBtn.closest('details.helper-more-presets'), 'the focus-lost preset is recommended up front');

		// No open dialog on a fresh check: a polite, un-error-styled status
		// line, and the evidence lines clear.
		stubDialogCheckResponse = { ok: true, dialog: null, focus: { inside: false, selector: 'a.nav', name: 'Home', tag: 'a', isBody: false }, stops: [] };
		click(dialogCard.querySelector('button[data-helper-act="dialog-check-open"]'));
		await tick(); await tick();
		check(dialogStatus.textContent.trim() !== '', 'the no-dialog status asks for the dialog to be opened first');
		check(!dialogStatus.classList.contains('is-error'), 'the no-dialog status is not error-styled');
		check(dialogResults.textContent.trim() === '', 'a no-dialog check clears the evidence lines');
	}

	/* Long tab-stop evidence carries a bypass link (G123) on both surfaces
	   that render it: the helper card's recorded stops and the guided
	   keyboard review's twin of the same list. */
	{
		const manyStops = [];
		for (let n = 0; n < 12; n++) {
			manyStops.push({
				selector: `#stop-${n}`,
				name: `Control ${n + 1}`,
				tag: 'button',
				order: n + 1,
				// Two flagged stops, so the review filter has something to keep.
				obscured: (n === 2 || n === 7) ? 'full' : undefined,
			});
		}
		stubTabStopsResponse = manyStops;
		click(tabStopsCard.querySelector('button[data-helper-act="tab-start"]'));
		await tick();
		click(tabStopsCard.querySelector('button[data-helper-act="tab-stop"]'));
		await tick(); await tick();
		const stopResults = tabStopsCard.querySelector('[data-role="helper-results"]');
		check(stopResults.querySelectorAll('button[data-helper-act="stop-show"]').length === 12, 'every recorded stop stays its own row – the list is never truncated');
		const stopSkip = stopResults.querySelector('a.section-skip');
		check(!!stopSkip && (stopSkip.textContent.match(/\d+/g) || []).join(',') === '12', 'a long recorded-stops list offers a bypass link naming the number of stops');
		check(!!stopSkip && stopSkip.dataset.skipToSelector === '#helper-presets-tabStops', 'the tab-stop bypass link lands on the tab-stop card’s own actions');
		click(stopSkip);
		await tick();
		check(document.activeElement === document.getElementById('helper-presets-tabStops'), 'following the tab-stop bypass link moves focus to the helper actions');

		// The guided keyboard review renders the same recorded stops.
		click(guidedTab);
		await tick();
		const kbPlan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const kbIdx = kbPlan.findIndex(step => step.kind === 'stage-review' && step.stageId === 'keyboard');
		storageData.session.guided.planIndex = kbIdx;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-stops' }) } }, 'local'));
		await tick(); await tick();
		const stopsHolder = document.querySelector('#guided-stage-card [data-role="guided-review-stops"]');
		check(!!stopsHolder && stopsHolder.querySelectorAll('button[data-guided-review-reenact]').length === 12, 'the guided review lists every recorded stop');
		// The table rests behind one closed line under the line that counts it.
		const stopsTable = stopsHolder && stopsHolder.closest('details.guided-review-table');
		check(!!stopsTable && !stopsTable.open, 'the guided review keeps the tab-stop table behind one closed disclosure');
		const stopsSummary = document.querySelector('#guided-stage-card [data-role="guided-review-stops-summary"]');
		check(!!stopsSummary && !!stopsTable && !stopsTable.contains(stopsSummary) && (stopsSummary.textContent.match(/\d+/g) || [])[0] === '12'
			&& !!(stopsSummary.compareDocumentPosition(stopsTable) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the count of recorded stops stays in view above the table');
		const guidedSkip = stopsHolder.querySelector('a.section-skip');
		check(!!guidedSkip && (guidedSkip.textContent.match(/\d+/g) || []).join(',') === '12', 'the guided stops list names where its bypass link lands');
		check(!!guidedSkip && guidedSkip.dataset.skipToSelector === '#guided-review-log-presets', 'the guided bypass link targets the step’s log-failure row');
		click(guidedSkip);
		await tick();
		check(document.activeElement === document.getElementById('guided-review-log-presets'), 'following the guided bypass link moves focus to the log-failure actions');

		// Filtering to flagged stops drops the list under the threshold, and
		// each surviving row keeps its own number from the full walk.
		const filterBox = document.querySelector('#guided-stage-card input[data-guided-review-flagged]');
		filterBox.checked = true;
		filterBox.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick();
		const filteredHolder = document.querySelector('#guided-stage-card [data-role="guided-review-stops"]');
		const filteredRows = Array.from(filteredHolder.querySelectorAll('ol.tab-stop-list > li'));
		check(filteredRows.length === 2, 'the show-only-flagged filter keeps just the flagged stops');
		check(filteredRows.map(li => li.getAttribute('value')).join(',') === '3,8', 'a filtered row keeps its number from the full walk');
		check(!filteredHolder.querySelector('a.section-skip'), 'a filtered list under the threshold drops the bypass link');
		filterBox.checked = false;
		filterBox.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick();
		click(scanTab);
		await tick();
		stubTabStopsResponse = [];
		click(tabStopsCard.querySelector('button[data-helper-act="tab-stop"]'));
		await tick(); await tick();
	}

	// Panel layout rules jsdom cannot compute (it does no layout), pinned
	// structurally against the stylesheet: the wide-surface reflow, the
	// helper-card nesting treatment and the section-toggle marker centring.
	{
		const css = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.css'), 'utf8');
		const surface = (css.match(/@media \(min-width: 40rem\) \{([\s\S]*?)\n\}/) || [])[1] || '';
		const wide = (css.match(/@media \(min-width: 64rem\) \{([\s\S]*?)\n\}/) || [])[1] || '';
		check(!!surface, 'the stylesheet carries a surface block at 40rem');
		check(!!wide, 'the stylesheet carries a wide-surface block at 64rem');
		check(/main \{[^}]*max-width: none/.test(surface), 'the surface block releases the panel measure on main');
		['#results-list', '#advisory-list', '#review-list', '#helpers-list', '.coverage-entries', '.record-live-list', '.candidate-list']
			.forEach(sel => check(wide.includes(`\t${sel},`) || wide.includes(`\t${sel} {`), `the wide surface tiles ${sel} into columns`));
		// Few cards fill the row: auto-fit lets unused tracks collapse, and
		// the half-row floor keeps a tiled list to two cards a row. Measured in
		// tests/js/smoke_wide_layout.js; here the declared tracks are read.
		const tiling = cssDeclaration(css, '#results-list', 'grid-template-columns', 'min-width: 64rem');
		check(/^repeat\(auto-fit, minmax\(min\(100%, max\(\d+rem, calc\(50% - .+\)\)\), 1fr\)\)$/.test(tiling),
			'the tiled columns are auto-fit tracks no narrower than half the row, so one or two cards fill it');
		['#advisory-list > .criterion-group', '#review-list > .criterion-group', '#helpers-list > .helper-card', '.record-live-list > .record-live-item', '.candidate-list > .candidate-item']
			.forEach(sel => check(wide.includes(sel), `${sel} drops its stacking margin inside the grid`));
		// The measure the shell releases is the panel's, not prose's: the
		// running-text classes keep a bound of their own so a line never runs
		// the full width of a wide surface. The bound is read as a declared
		// value rather than pinned as stylesheet text, so reformatting the
		// block, or choosing a different measure, does not turn this red.
		check(!!cssDeclaration(css, '.empty-note', 'max-width', 'min-width: 40rem'),
			'continuous prose keeps a readable measure once the panel measure is released');
		// The tiled helper launchers stay one uniform shape (title line,
		// chips line), and the helper being worked in takes the whole row.
		check(/#helpers-list > \.helper-card > summary \{[^}]*display: grid/.test(wide), 'tiled helper summaries take the two-line grid shape');
		check(/#helpers-list > \.helper-card > summary > \.helper-wcag \{[^}]*grid-column: 2/.test(wide), 'the criteria chips drop onto their own line under the title');
		check(/#helpers-list > \.helper-card\[open\] \{[^}]*grid-column: 1 \/ -1/.test(wide), 'an open helper card spans the full row instead of holding one tall column');
		// jsdom cannot paint the empty state. Its own rules leave it without a box.
		check(cssRulesFor(css, '.empty-note').every(rule => !/(?:^|;)\s*(?:border|background)(?:-[\w-]+)?\s*:/.test(rule.declarations)),
			'empty states read as plain text without a border or fill');
		check(!/\.section-hint \{[^}]*dashed/.test(css), 'standing section hints do not take the placeholder boundary');
		// A preset label that wraps reads left-aligned, never centred.
		check(/\.finding-actions \.btn \{[^}]*text-align: left/.test(css), 'wrapped finding-action labels read left-aligned');
		// The measure is on the running text, never on the step body that
		// holds the fieldsets, answers and buttons; smoke_wide_layout.js
		// measures the step spanning the view.
		check(!cssRulesFor(css, '.guided-body').some(rule => /(?:^|;)\s*max-width\s*:/.test(rule.declarations)),
			'the guided step body takes the width of the view');
		check(!!cssDeclaration(css, '.guided-step-hint', 'max-width', 'min-width: 40rem')
			&& !!cssDeclaration(css, '.guided-check-legend', 'max-width', 'min-width: 40rem'),
			'the guided hints and question text keep a reading measure');
		// Working dialogs are sheets past the panel width; a confirmation keeps
		// the dialog measure. tests/js/smoke_wide_layout.js measures both.
		check(cssRulesFor(css, '.modal', 'min-width: 64rem').length === 0 && !!cssDeclaration(css, '.modal', 'max-width')
			&& cssDeclaration(css, '.modal.sheet', 'max-width', 'min-width: 40rem') === 'none'
			&& document.querySelector('#settings-modal-overlay > .modal').classList.contains('sheet')
			&& !document.querySelector('#record-wait-modal-overlay > .modal').classList.contains('sheet'),
		'the settings dialog is a sheet past the panel width and a confirmation keeps the dialog measure');
		// Helper cards are nested content, not top-level sections.
		check(/#helpers-list \{[^}]*border-left: 3px solid var\(--border-control\)/.test(css), 'the helpers list carries a left rule marking it as nested');
		check(/#helpers-list \{[^}]*padding-left: var\(--space-3\)/.test(css), 'the helpers list is inset from the section edge');
		check(/@media \(max-width: 20rem\)[\s\S]*#helpers-list \{[\s\S]*?padding-left: var\(--space-2\)/.test(css), 'the nesting inset shrinks at the narrowest panel width');
		// The +/- marker centres against the heading text.
		check(/\.section-toggle \{[^}]*align-items: center/.test(css), 'the section toggle centres its row rather than sitting items on the baseline');
		check(/\.section-toggle-marker \{[^}]*align-items: center/.test(css), 'the section toggle marker centres its box');
		check(/\.section-toggle-marker \{[^}]*min-height: 1\.45em/.test(css), 'the marker matches the heading line box so it centres against the heading text');
		// One card anatomy across the suite: the card ground, a 1px boundary, radius-md
		// and the panel's space-4 padding. The grey page ground is never
		// borrowed as a card fill.
		[['.finding-card', 'the finding card'], ['.guided-question', 'the guided question card'],
			['.modal', 'the settings dialog'], ['.guided-observation-item', 'the observation card']]
			.forEach(([selector, what]) => {
				const rule = css.match(new RegExp(`\\${selector} \\{[^}]*\\}`))?.[0] || '';
				check(/background: var\(--bg-card\)/.test(rule), `${what} sits on the card ground, not the page ground`);
			});
		check(/\.finding-card \{[^}]*padding: var\(--space-4\)/.test(css)
			&& /\.guided-question \{[^}]*padding: var\(--space-4\)/.test(css),
			'panel cards take the panel card padding');
		check(/\.finding-card \{[^}]*margin: var\(--space-6\) 0/.test(css)
			&& /\.guided-question \{[^}]*margin: var\(--space-6\) 0/.test(css),
			'panel cards stand apart by the between-cards step');
		// jsdom does not draw underlines or lay out wrapped rows.
		check(cssDeclaration(css, '.summary-stat', 'text-decoration') === 'underline'
			&& cssDeclaration(css, '.summary-bar', 'flex-wrap') === 'wrap',
			'the count links are underlined and wrap into the width available');
		// One banner anatomy, and forced colours separate the three by border
		// pattern rather than by colour.
		check(/\.coverage-callout \{[^}]*background: var\(--advisory-bg\)[\s\S]*?padding: var\(--space-3\) var\(--space-4\)/.test(css),
			'the advisory banner is the advisory pair on the banner anatomy');
		check(/\.coverage-callout\.is-warning,\s*\.coverage-callout\.is-fail,\s*\.export-warning \{[^}]*background: var\(--bg-card\)/.test(css),
			'the export caution shares the warning and failure banner style');
		check(/@media \(forced-colors: active\)[\s\S]*?\.coverage-callout \{\s*border: 1px solid CanvasText/.test(css)
			&& /@media \(forced-colors: active\)[\s\S]*?\.export-warning \{\s*border: 2px dashed CanvasText/.test(css),
			'forced colours separate the advisory and warning banners by border pattern');
		// One dialog shell across the suite: radius-lg, the dialog padding
		// step, 560px, the overlay elevation, and 440px for a confirmation.
		const modalRule = css.match(/\.modal \{[^}]*\}/)?.[0] || '';
		check(/border-radius: var\(--radius-lg\)/.test(modalRule)
			&& /padding: var\(--space-6\)/.test(modalRule)
			&& /box-shadow: var\(--shadow-overlay\)/.test(modalRule),
			'the panel dialog takes the shared shell and the overlay elevation');
		check(/#record-wait-modal-overlay \.modal \{ max-width: 440px; \}/.test(css),
			'the record-wait confirmation takes the narrower confirmation measure');
		check(/\.modal h2 \{[^}]*font-size: var\(--font-lg\)/.test(css),
			'a dialog title sits on the dialog-title step rather than the section step');
		// The skip link is the accent fill in both products, first in the
		// tab order.
		check(/\.skip-link \{[^}]*background: var\(--accent-fill\)[^}]*color: var\(--text-on-accent\)/.test(css),
			'the panel skip link takes the shared accent fill');
		check(/\.section-skip:focus \{[^}]*background: var\(--accent-fill\)/.test(css),
			'the in-flow bypass link matches it');
		// The suite's one table treatment.
		check(/\.element-inventory-table thead th \{[^}]*background: var\(--bg-input\)/.test(css),
			'the table header band sits on the input ground');
		check(/\.element-inventory-table th, \.element-inventory-table td \{[^}]*border-bottom: 1px solid var\(--border-light\)/.test(css),
			'table rows are separated by the quiet rule');
		check(/\.element-inventory-table \{[^}]*table-layout: fixed/.test(css)
			&& /\.element-inventory-table th, \.element-inventory-table td \{[^}]*overflow-wrap: anywhere/.test(css),
			'the table keeps its fixed layout and wraps long values rather than widening the panel');
		check(/\.element-inventory-table code \{[^}]*font-family: var\(--font-mono\)[^}]*font-size: var\(--font-md\)/.test(css),
			'a code cell is the mono face at the 16px floor');

		/* The panel body never scrolls sideways, down to the 20rem floor.
		   jsdom has no layout, so the rules that hold that are pinned here:
		   the rows that carry a count let it drop to its own line instead of
		   pushing past the edge (a nowrap count on a non-wrapping flex row
		   was 17px of horizontal scroll at a 360px panel), the flexible cells
		   may shrink below their content, and code wraps or scrolls inside
		   its own container. */
		const sectionToggleRule = css.match(/\.section-toggle \{[^}]*\}/)?.[0] || '';
		check(/flex-wrap: wrap/.test(sectionToggleRule),
			'a section header row wraps rather than overflowing at every width');
		const sectionNoteRule = css.match(/\.section-note \{[^}]*\}/)?.[0] || '';
		check(!/white-space: nowrap/.test(sectionNoteRule) && /overflow-wrap: anywhere/.test(sectionNoteRule),
			'the section count wraps instead of holding one unbreakable line');
		check(/\.section-title \{[^}]*min-width: 0/.test(css),
			'the section title may shrink below its content so the row can fit');
		check(/\.status-row-meta \{[^}]*min-width: 0[^}]*overflow-wrap: anywhere/.test(css),
			'a status row\'s meta shrinks and wraps rather than widening the row');
		const jumpProgressRule = css.match(/\.guided-jump-progress \{[^}]*\}/)?.[0] || '';
		check(!/white-space: nowrap/.test(jumpProgressRule)
			&& /\.guided-jump-btn \{[^}]*flex-wrap: wrap/.test(css),
			'the walkthrough jump row wraps its progress count too');
		const codeBlockRule = css.match(/\.code-block \{[^}]*\}/)?.[0] || '';
		check(/overflow-x: auto/.test(codeBlockRule) && /white-space: pre-wrap/.test(codeBlockRule)
			&& /word-break: break-word/.test(codeBlockRule) && /max-width: 100%/.test(codeBlockRule),
			'a code block wraps and scrolls inside its own container');
		check(/details\.element-list li \{[^}]*overflow-wrap: anywhere/.test(css),
			'selectors listed on a finding card wrap inside the card');
		check(/\.guided-shortcuts-route \{[^}]*overflow-wrap: anywhere/.test(css),
			'the rebind address wraps rather than pushing the panel sideways');

		/* The status column only lines titles up if the title actually sits
		   beside it. The panel is the narrow surface, so its title basis plus
		   the status column has to fit inside the 20rem floor with room for
		   the row's padding and gap — otherwise every title wraps onto a line
		   of its own and the row grows into a column. */
		const statusColumn = parseFloat((css.match(/--status-column:\s*([\d.]+)rem/) || [])[1]);
		const titleBasis = parseFloat((css.match(/\.status-row-title \{[^}]*flex: 1 1 ([\d.]+)rem/) || [])[1]);
		check(Number.isFinite(statusColumn) && Number.isFinite(titleBasis) && statusColumn + titleBasis <= 16,
			`the status column and the title basis share one line inside the floor (${statusColumn}rem + ${titleBasis}rem)`);
	}

	// The one disclosure pattern, on the results the panel has actually
	// rendered: every collapsible row is a summary or a button that states
	// its own expanded state, and nesting stops at two levels.
	{
		const summaries = Array.from(document.querySelectorAll('main details > summary'));
		check(summaries.length > 0, `the panel renders disclosure rows (${summaries.length})`);
		check(!document.querySelector('main details details details'),
			'no rendered disclosure nests more than two levels deep');
		const groupSummary = document.querySelector('.criterion-group > summary');
		check(!!groupSummary && !!groupSummary.querySelector('h3'),
			'a criterion group is a disclosure whose label is its group heading');
		check(!!groupSummary && groupSummary.lastElementChild?.classList.contains('count-chip'),
			'the group count sits at the trailing edge of the row');
		const group = groupSummary?.parentElement;
		const wasOpen = !!group?.open;
		if (group) {
			group.open = !wasOpen;
			check(group.open === !wasOpen, 'a criterion group opens and closes');
			group.open = wasOpen;
		}
	}

	// The panel's coverage list is the suite's shared status row.
	{
		const rows = Array.from(document.querySelectorAll('#coverage-list .status-row-item'));
		check(rows.length > 0, 'the coverage list renders status rows');
		check(rows.every(row => row.querySelector('.status-row > .status-row-status')),
			'every coverage row leads with its status cell');
		check(rows.every(row => {
			const line = row.querySelector('.status-row');
			const kids = Array.from(line.children);
			return kids.indexOf(line.querySelector('.status-row-status')) === 0
				&& kids.indexOf(line.querySelector('.status-row-title')) === 1;
		}), 'the status cell comes before the title in DOM order');
		check(rows.every(row => (row.querySelector('.status-row-status').textContent || '').trim().length > 1),
			'each coverage row states its status as text, never as colour alone');
		check(Array.from(document.querySelectorAll('#coverage-list .status-row-status svg'))
			.every(icon => icon.getAttribute('aria-hidden') === 'true'),
			'the icon beside the status word is hidden from assistive technology');
		check(rows.every(row => ['is-pass', 'is-fail', 'is-na', 'is-warning', 'is-neutral']
			.filter(tone => row.classList.contains(tone)).length === 1),
			'coverage rows use the one shared status vocabulary');

		/* The status cell is the row's fixed narrow column (--status-column),
		   so what goes in it has to be the status WORD. jsdom has no layout,
		   so the anatomy is pinned instead of the pixels: a sentence with the
		   page's counts in that cell is what stacked every coverage row four
		   lines tall beside a one-line page name at panel width. The counts
		   belong to the flexible column, as the row's meta after the title. */
		const statusWord = row => (row.querySelector('.status-row-status').textContent || '').trim();
		check(rows.every(row => statusWord(row).split(/\s+/).length <= 2),
			`every coverage status cell holds a status word, not a sentence (${[...new Set(rows.map(statusWord))].join(' / ')})`);
		check(rows.every(row => !/[–—:,]|\d/.test(statusWord(row))),
			'no coverage status cell carries counts or a dash-joined clause');
		check(rows.every(row => statusWord(row) !== '') && new Set(rows.map(statusWord)).size <= 2,
			'the coverage statuses are the two progress words');
		const scannedRow = rows.find(row => statusWord(row) === 'Scanned' && !row.classList.contains('is-extra'));
		const countMeta = scannedRow && scannedRow.querySelector('.status-row .coverage-count');
		check(!!countMeta && /\d/.test(countMeta.textContent),
			'a scanned page\'s counts travel with the page name as the row\'s meta');
		check(!!countMeta && countMeta.classList.contains('status-row-meta'),
			'the counts render as the shared row meta rather than a vocabulary of their own');
		check(!!scannedRow && (() => {
			const kids = Array.from(scannedRow.querySelector('.status-row').children);
			return orderedIn(kids, scannedRow.querySelector('.status-row-title'), countMeta);
		})(), 'the counts follow the page name, so the row reads status, page, detail');
	}

	// The button names the preference and flips the resolved theme.
	// With no system dark mode in jsdom, the first press chooses Dark.
	{
		const themeToggle = document.getElementById('theme-toggle');
		const themeSelect = document.getElementById('set-theme');
		check(Array.from(themeSelect.options, option => option.value).join() === 'system,light,dark', 'Settings offers System, Light and Dark theme choices');
		check(themeSelect.value === 'system', 'the theme preference defaults to System');
		const systemToggleText = (themeToggle.textContent || '').trim();
		check(systemToggleText.endsWith(copyText('theme.system')), 'the header names the default preference');
		const themeToggleName = () => themeToggle.getAttribute('aria-label') || '';
		check(themeToggleName().startsWith((themeToggle.textContent || '').trim()), 'the accessible name opens with the toggle\'s own visible text');
		click(themeToggle);
		await tick();
		check(document.documentElement.getAttribute('data-theme') === 'dark', 'one press flips the resolved light theme to explicit dark');
		check(storageData.theme === 'dark', 'the flipped theme persists');
		check(themeSelect.value === 'dark', 'the Settings choice follows the header toggle');
		check((themeToggle.textContent || '').trim().endsWith(copyText('theme.dark'))
			&& themeToggleName().startsWith(themeToggle.textContent.trim()), 'the header and its accessible name follow the dark preference');
		click(themeToggle);
		await tick();
		check(document.documentElement.getAttribute('data-theme') === 'light'
			&& themeToggle.textContent.trim().endsWith(copyText('theme.light'))
			&& themeToggleName().startsWith(themeToggle.textContent.trim()), 'a second press chooses and names explicit light');
		themeSelect.value = 'system';
		themeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick();
		check(!document.documentElement.hasAttribute('data-theme'), 'choosing System in Settings returns to the system-following state');
		check(storageData.theme === 'system', 'the System choice persists');
		check((themeToggle.textContent || '').trim() === systemToggleText, 'returning to System restores the original header label');

		const css = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.css'), 'utf8');
		// Both routes into the dark palette are served, and both take their
		// values from the one --dark-* set rather than a second hand-kept
		// copy: the media query for System, the attribute for an explicit
		// choice. Drift between two copies would be invisible.
		const systemRoute = (cssRulesFor(css, ':root:not([data-theme="light"])', 'prefers-color-scheme: dark')[0] || {}).declarations;
		const chosenRoute = (css.match(/:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/) || [])[1];
		check(!!systemRoute, 'the system setting still routes into the dark palette');
		check(!!chosenRoute, 'an explicit Dark choice still routes into the dark palette');
		const declarations = block => (block || '')
			.split(';')
			.map(line => line.trim())
			.filter(Boolean)
			.sort()
			.join('; ');
		check(declarations(systemRoute) === declarations(chosenRoute),
			'the two dark routes declare the same tokens');
		const darkLiterals = [systemRoute, chosenRoute]
			.join('')
			.match(/#[0-9a-f]{3,8}|rgba?\(/gi) || [];
		check(darkLiterals.length === 0,
			`neither dark route restates a colour – it points at the --dark-* source (found ${darkLiterals.join(', ')})`);
		const darkSource = (css.match(/:root \{([\s\S]*?)\n\}/) || [])[1] || '';
		const mapped = [...(systemRoute || '').matchAll(/var\((--dark-[a-z-]+)\)/g)].map(match => match[1]);
		check(mapped.length > 0 && mapped.every(name => darkSource.includes(`${name}:`)),
			'every value both routes point at is defined once in the light block');
	}

	// Action-family icons. Across the panel a row of
	// small ghost buttons carried several unrelated kinds of action, so the
	// family could only be told from the wording and the order of the row.
	// Each family now also carries its own glyph, always beside a visible
	// label and always hidden from assistive technology (WCAG 1.4.1: never
	// colour or word position alone).
	{
		click(scanTab);
		await tick();
		// A finding on another page is the only card that offers Open page.
		storageData.session.findings = (storageData.session.findings || []).concat([{
			id: 'v-offpage', status: 'violation', ruleId: 'rule-offpage',
			description: 'Violation found on a page that is not the current tab.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }],
			pageUrl: 'https://example.test/other',
			page: { url: 'https://example.test/other', title: 'Other page' },
			elements: [{ target: 'img.other', html: '<img class="other">' }],
		}]);
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-icons' }) } }, 'local'));
		await tick(); await tick();
		const offCard = document.querySelector('#results-list [data-finding-id="v-offpage"]');
		const openPageBtn = offCard && offCard.querySelector('button[data-act="open-page"]');
		check(!!openPageBtn, 'a finding on another page offers Open page');
		check(carriesIcon(openPageBtn, 'open'), 'the Open page action carries the open-a-page icon on a decorative svg');
		check(!!openPageBtn && openPageBtn.textContent.trim() !== '', 'the icon sits beside the label rather than replacing it');
		// Locating an element on the page is its own family, distinct from
		// opening the page and from capturing evidence.
		const highlightBtn = offCard && offCard.querySelector('button[data-act="highlight-occurrence"]');
		check(carriesIcon(highlightBtn, 'locate'), 'the highlight action carries the locate icon');
		check(carriesIcon(offCard && offCard.querySelector('button[data-act="recapture"]'), 'camera'), 'the capture action carries the capture icon');

		// Sample page rows: adding, renaming and removing are three families.
		check(carriesIcon(document.querySelector('#coverage-list button[data-act="rename-page"]'), 'pencil'), 'Rename page carries the rename icon');
		check(carriesIcon(document.querySelector('#coverage-list button[data-act="remove-plan"]'), 'bin'), 'Remove from the sample carries the delete icon');
		for (const id of ['add-page-btn', 'add-several-btn']) {
			const button = document.getElementById(id);
			check(button && button.classList.contains('btn-secondary') && !button.querySelector('svg') && button.textContent.trim(),
				`${id} is an outlined text button without an icon`);
		}
		check(carriesIcon(document.getElementById('clear-session-btn'), 'bin'), 'Clear all results carries the delete icon');
		check(carriesIcon(document.getElementById('clear-yes'), 'bin'), 'its committing confirm carries the same delete icon');
		check((document.getElementById('clear-yes').textContent || '').trim() !== '', 'the committing confirm names the outcome, verb and object');
		check(carriesIcon(document.getElementById('open-window-btn'), 'open'), 'the header Open in a window action carries the open icon');

		// Dismissal words are not an action family: Cancel, Close, Next,
		// Previous and Dismiss stay text-only.
		['clear-no', 'guided-next-btn', 'guided-prev-btn', 'capture-width-dismiss'].forEach(id => {
			const btn = document.getElementById(id);
			check(!!btn && !btn.classList.contains('btn-icon'), `${id} stays a plain text button`);
		});
		// Go to the results is an in-panel jump, not an open-a-page action.
		check(!document.getElementById('go-to-results-btn').classList.contains('btn-icon'), 'the in-panel jump to the results takes no open icon');

		// The two quiet scan actions keep their exact styling and size.
		['state-scan-btn', 'reflow-scan-btn'].forEach(id => {
			const btn = document.getElementById(id);
			check(!!btn && btn.classList.contains('btn-ghost') && btn.classList.contains('btn-sm') && !btn.classList.contains('btn-icon'),
				`${id} is unchanged – still the small quiet ghost, with no icon`);
		});

		// No button leans on its icon for its name: each has an accessible
		// name, and shows it as visible text or, where the button is
		// icon-only, as a tooltip on hover and on focus.
		const iconButtons = Array.from(document.querySelectorAll('button.btn-icon'));
		check(iconButtons.length > 0, 'the icon map reaches the rendered panel');
		const accessibleName = btn => (btn.getAttribute('aria-label') || btn.textContent || '').trim();
		const shownName = btn => Array.from(btn.children).some(node => node.tagName === 'SPAN' && node.textContent.trim()
			&& (!node.classList.contains('visually-hidden') || (node.classList.contains('icon-tip') && btn.classList.contains('btn-icon-only'))));
		const wordless = iconButtons.filter(btn => !accessibleName(btn) || !shownName(btn));
		if (wordless.length) console.error('  first wordless icon button: ' + wordless[0].outerHTML);
		const tipRule = cssText.match(/([^{}]*)\{([^}]*)\}/g) || [];
		const tipShows = tipRule.some(rule => /\.btn-icon-only[^,{]*:hover\s*>\s*\.icon-tip/.test(rule) && /\.btn-icon-only[^,{]*:focus-visible\s*>\s*\.icon-tip/.test(rule)
			&& /clip:\s*auto/.test(rule) && /width:\s*max-content/.test(rule));
		check(wordless.length === 0 && tipShows,
			'every icon button has an accessible name and shows it – as visible text, or as a tooltip on hover and focus'); 
		const undecorated = iconButtons.filter(btn => {
			const svg = btn.querySelector('svg');
			return !svg || svg.getAttribute('aria-hidden') !== 'true';
		});
		check(undecorated.length === 0, 'every icon button hides its glyph from assistive technology');

		// The stylesheet carries the icon layout as its own additive rules.
		check(/\.btn-icon\s*\{[^}]*display:\s*inline-flex/.test(cssText), 'the icon layout is an additive .btn-icon rule');
		check(/\.btn-icon svg\s*\{[^}]*stroke:\s*currentColor/.test(cssText), 'the glyph inherits its button variant colour through currentColor');
		// One size rule for every icon: em, so the glyph tracks its own text
		// line at any button size and at any zoom, with no per-variant copy.
		check(/\.btn-icon svg\s*\{[^}]*width:\s*1em/.test(cssText) && !/\.btn-sm\.btn-icon svg/.test(cssText),
			'icons are sized in em rather than per button variant');

		storageData.session.findings = (storageData.session.findings || []).filter(f => f.id !== 'v-offpage');
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-icons-done' }) } }, 'local'));
		await tick(); await tick();
	}

	/* The interactive tutorial.
	   Opt-in, replayable, never forced — and structurally unable to touch
	   audit data. The whole chapter walk is driven here, and the run is
	   bracketed by a deep comparison of the stored `session` key: the
	   tutorial's isolation invariant is that no panel path writes it while a
	   tutorial is running, so nothing short of a byte comparison proves it. */
	{
		// The two prefetch lists are a stated contract: a key in loadState
		// that boot.js does not prefetch is a first-paint-only bug jsdom
		// would never see.
		const bootKeys = (fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8')
			.match(/storage\.local\.get\(\[([^\]]+)\]\)/) || [])[1] || '';
		const loadKeys = (panelSource.match(/const STORAGE_KEYS = \[([^\]]+)\]/) || [])[1] || '';
		const normalise = list => (list.match(/'([^']+)'/g) || []).map(s => s.slice(1, -1)).sort().join(',');
		check(!!bootKeys && normalise(bootKeys) === normalise(loadKeys),
			'boot.js prefetches exactly the keys loadState reads');
		check(normalise(loadKeys).split(',').includes('tutorialState') && !normalise(loadKeys).split(',').includes('tutorialSession'),
			'the position is in the panel’s storage read and the in-memory practice session is not');

		const invite = document.getElementById('tutorial-invite');
		const strip = document.getElementById('tutorial-strip');
		const settingsStrip = document.getElementById('settings-tutorial-strip');
		const settingsAction = document.getElementById('tutorial-start-btn');
		const overlay = document.getElementById('settings-modal-overlay');

		check(!!invite && !!strip && !!settingsStrip && !!settingsAction, 'the tutorial surfaces are in the panel');
		// This audit has scanned pages, so the panel offers no invitation and
		// records no verdict: the tutorial stays in Settings under its
		// first-run label. The invitation on an unused panel, and its
		// Dismiss, are driven in a fresh panel beside the opening view.
		check(invite.hidden, 'an audit with a scanned page shows no invitation');
		check(strip.hidden && settingsStrip.hidden, 'no strip shows while nothing is running');
		check(settingsAction.textContent.trim() === window.ScannerTutorial.settingsActionLabel({}), 'the Settings action reads Take the tutorial before any verdict');
		check(!storageData.panelSettings.tutorialDone, 'the invitation goes without recording a tutorial verdict');
		click(document.getElementById('restore-hints-btn'));
		await tick(); await tick();
		check(invite.hidden, 'Restore dismissed hints does not bring the invitation back to a panel in use');
		check(!storageData.panelSettings.tutorialDone, 'Restore dismissed hints leaves the tutorial verdict alone');

		// ---- The invariant's baseline ------------------------------------
		const auditSessionBefore = JSON.stringify(storageData.session);
		check(!!auditSessionBefore && auditSessionBefore !== 'undefined', 'there is a real audit session to protect');
		delete storageData.tutorialSession;
		delete sessionStoreData.tutorialSession;
		// Every write the tutorial run makes to extension storage, by key.
		const localWritesBefore = localWriteLog.length;

		// ---- Chapter 1, in the settings dialog ---------------------------
		click(settingsAction);
		await tick(); await tick();
		check(!!storageData.tutorialState && storageData.tutorialState.active === true, 'starting stores a durable position');
		check(storageData.tutorialState.chapter === 'settings' && storageData.tutorialState.step === 0,
			'a replayed tutorial always starts at chapter 1, step 1');
		check(!overlay.hidden, 'chapter 1 opens the settings dialog');
		check(!settingsStrip.hidden && strip.hidden, 'chapter 1 renders inside the settings dialog');
		check(settingsStrip.compareDocumentPosition(document.getElementById('settings-body')) & window.Node.DOCUMENT_POSITION_FOLLOWING,
			'the settings strip is met before the settings groups');
		check(overlay.contains(settingsStrip), 'the settings strip joins the dialog’s focus trap');
		check((document.getElementById('settings-tutorial-progress').textContent.match(/\d+/g) || []).join(',') === '1,4,1,4',
			'the progress line names the chapter and the step');
		check(document.activeElement === document.querySelector('#guidance-dial-fieldset select'),
			'the current guidance option takes focus after the named action');
		check(document.getElementById('settings-tutorial-heading').tagName === 'H3',
			'the dialog’s strip heading is an h3 under the dialog’s own h2');
		check(document.getElementById('settings-tutorial-back').disabled, 'Back is refused at the very first step');
		check(document.querySelectorAll('.is-tutorial-target').length === 1
			&& document.getElementById('guidance-dial-fieldset').classList.contains('is-tutorial-target'),
			'step 1 outlines the guidance dial and nothing else');
		check(!invite.hidden === false, 'the invitation stays away while a tutorial runs');

		// The tutorial never writes the settings itself: the auditor operates
		// the real control and the panel's own handler does the writing.
		const advanceBox = document.getElementById('set-answer-advance');
		click(document.getElementById('settings-tutorial-next'));
		await tick(); await tick();
		check((document.getElementById('settings-tutorial-progress').textContent.match(/\d+/g) || []).join(',') === '1,4,2,4', 'Next moves one step on');
		check(document.querySelectorAll('.is-tutorial-target').length === 1
			&& advanceBox.classList.contains('is-tutorial-target'),
			'the outline moves with the step and never doubles up');
		advanceBox.checked = false;
		change(advanceBox);
		await tick(); await tick();
		check(storageData.panelSettings.answerAdvance === false, 'the auditor’s own change writes the real setting');

		// A re-render at the same step must not steal the keyboard back.
		document.getElementById('set-answer-advance').focus();
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-during-tutorial' }) } }, 'local'));
		await tick(); await tick();
		check(document.activeElement === document.getElementById('set-answer-advance'),
			'a foreign write re-renders the strip without moving focus');

		click(document.getElementById('settings-tutorial-back'));
		await tick(); await tick();
		check(storageData.tutorialState.step === 0, 'Back steps one back');
		check(document.activeElement === document.querySelector('#guidance-dial-fieldset select'), 'Back moves focus to the Auditpad preset');

		// ---- Skip into chapter 2 -----------------------------------------
		click(document.getElementById('settings-tutorial-skip'));
		await tick(); await tick();
		check(storageData.tutorialState.chapter === 'results' && storageData.tutorialState.step === 0,
			'Skip this chapter opens the next chapter at its first step');
		check(overlay.hidden, 'leaving chapter 1 closes the dialog the tutorial opened');
		check(!strip.hidden && settingsStrip.hidden, 'chapter 2 renders in the main strip');
		check(document.getElementById('tutorial-heading').tagName === 'H2', 'the main strip heading is an h2');
		check(storageData.panelSettings.panelView === 'scanning', 'chapter 2 brings the panel to the Scanning view');
		check(document.querySelectorAll('.is-tutorial-target').length === 0, 'a step with no named control outlines nothing');

		// Export and hand-off are refused while the tutorial runs: the panel's
		// session variable points at the scratch session.
		const exportBtn = document.getElementById('export-btn');
		const bridgeBtn = document.getElementById('bridge-send-btn');
		check(exportBtn.disabled && bridgeBtn.disabled, 'both hand-off actions are refused while the tutorial runs');
		check(exportBtn.getAttribute('aria-describedby') === 'export-tutorial-note'
			&& bridgeBtn.getAttribute('aria-describedby') === 'export-tutorial-note',
			'each refused action points at the note that states why');
		check(!!document.querySelector('#export-warnings #export-tutorial-note')
			&& document.getElementById('export-tutorial-note').textContent.trim() !== '',
			'the export block states the refusal and the way out');

		// ---- The practice page, and the seeded scratch session ------------
		const actionBtn = document.querySelector('#tutorial-step-actions button[data-tutorial-act="open-practice-page"]');
		const practiceLabel = window.ScannerTutorial.CHAPTERS.find(chapter => chapter.id === 'results').steps.find(step => step.id === 'practice-page').action.label;
		check(!!actionBtn && actionBtn.textContent.trim() === `${practiceLabel} ${window.ScannerContent.text('ai.coach.newTab')}` && !!actionBtn.querySelector('svg'),
			'chapter 2 step 1 offers the named action, marked as opening a new tab', actionBtn && actionBtn.textContent);
		createdTabs.length = 0;
		click(actionBtn);
		await tick(); await tick(); await tick();
		check(createdTabs.length === 1 && /\/tutorial\/practice-page\.html$/.test(createdTabs[0].url),
			'the action opens the bundled practice page and nothing else');
		check(!!sessionStoreData.tutorialSession, 'the scratch session is written to the scratch key, in the in-memory area');
		check(storageData.tutorialSession === undefined, 'no practice session is written to extension storage');
		check(!!sessionStoreData.tutorialPractice && sessionStoreData.tutorialPractice.startedAt === storageData.tutorialState.startedAt,
			'the start marks the in-memory practice with its own run');
		check(storageData.session === undefined || JSON.stringify(storageData.session) === auditSessionBefore,
			'opening the practice page wrote nothing to the audit session');
		// The tutorial scans the practice page for real, so nothing is seeded but
		// the sample plan the coverage chapter describes: the findings the
		// auditor reads are the ones their own browser produced.
		check((sessionStoreData.tutorialSession.findings || []).length === 0,
			'the scratch session carries no pre-baked findings – the next step scans');
		check((sessionStoreData.tutorialSession.samplePlan || []).length === 1, 'the scratch sample plan holds the practice page');
		check(/practice-page\.html$/.test(sessionStoreData.tutorialSession.samplePlan[0].url),
			'the scratch plan entry is the bundled practice page');
		check(!fixtureRequests.some(url => /tutorial\/fixture-results\.json$/.test(url)),
			'no committed detector output is read at run time any more');

		// ---- The live scan, and the panel gate that offers it -------------
		// The Scan action is offered on the practice page only while a
		// tutorial runs; every other extension page reads as unscannable, and
		// so does the practice page once the tutorial ends.
		const refreshPageLine = async () => { focusListeners.forEach(fn => fn()); await tick(); await tick(); };
		stubPageTab = { url: 'chrome-extension://smoke/tutorial/practice-page.html', title: 'Whitebridge Library' };
		await refreshPageLine();
		check(!document.getElementById('scan-btn').disabled,
			'Scan this page is offered on the practice page while a tutorial runs');
		check(/Whitebridge Library/.test(document.getElementById('current-page-line').textContent),
			'the current-page line names the practice page');
		stubPageTab = { url: 'chrome-extension://smoke/sidepanel/sidepanel.html', title: 'Auditpad Scanner' };
		await refreshPageLine();
		check(document.getElementById('scan-btn').disabled,
			'every other extension page stays unscannable while the tutorial runs');
		stubPageTab = { url: 'chrome-extension://smoke/tutorial/practice-page.html', title: 'Whitebridge Library' };
		await refreshPageLine();
		await new Promise(resolve => setTimeout(resolve, 750));
		check(storageData.tutorialState.chapter === 'results' && storageData.tutorialState.step === 1,
			'opening the practice page completes the step without Next');
		check(document.getElementById('tutorial-heading').textContent === window.ScannerTutorial.CHAPTERS.find(chapter => chapter.id === 'results').steps.find(step => step.id === 'scan-page').heading,
			'chapter 2 step 2 asks for a real scan');
		check(document.getElementById('scan-btn').classList.contains('is-tutorial-target'),
			'the scan step outlines Scan this page itself');

		const moveOn = document.getElementById('tutorial-move-on');
		moveOn.checked = false;
		change(moveOn);
		const practiceUrl = sessionStoreData.tutorialSession.samplePlan[0].url;
		const scanned = Object.assign({}, sessionStoreData.tutorialSession, {
			pages: { [practiceUrl]: { url: practiceUrl, title: 'Practice page', scannedAt: '2026-08-15T11:00:00Z' } },
		});
		sessionStoreData.tutorialSession = scanned;
		storageListeners.forEach(fn => fn({ tutorialSession: { newValue: scanned } }, 'session'));
		await new Promise(resolve => setTimeout(resolve, 750));
		check(storageData.panelSettings.tutorialMoveOn === false && storageData.tutorialState.step === 1,
			'a finished scan waits when moving on is turned off');

		click(document.getElementById('tutorial-skip'));
		await tick(); await tick();
		check(storageData.tutorialState.chapter === 'sample' && storageData.tutorialState.step === 0,
			'Skip from results reaches the sample chapter directly');
		check(JSON.stringify(storageData.session) === auditSessionBefore,
			'walking the tutorial wrote nothing to the audit session');

		// ---- Walk the rest of the tutorial to the finish ------------------
		let moves = 0;
		let ordinaryNextText = '';
		while (storageData.tutorialState && moves < 40) {
			moves += 1;
			const position = window.eval(`ScannerTutorial.stepAt(${JSON.stringify(storageData.tutorialState)})`);
			const nextBtn = document.getElementById(position.host === 'settings' ? 'settings-tutorial-next' : 'tutorial-next');
			if (position.last) check(nextBtn.textContent.trim() !== '' && nextBtn.textContent.trim() !== ordinaryNextText, 'the last step’s Next states the finish');
			else ordinaryNextText = nextBtn.textContent.trim();
			click(nextBtn);
			await tick(); await tick();
		}
		check(!storageData.tutorialState, 'the tutorial finishes past its last step');
		check(moves < 40, 'the walk terminates');
		check(sessionStoreData.tutorialSession === undefined && sessionStoreData.tutorialPractice === undefined,
			'finishing drops the practice session and its marker');
		check(!localWriteLog.slice(localWritesBefore).some(key => key === 'session' || key === 'tutorialSession'),
			'THE INVARIANT: the whole run wrote no session to extension storage');
		check(storageData.panelSettings.tutorialDone === 'done', 'finishing records the verdict');
		check(document.getElementById('tutorial-heading').textContent === copyText('tutorial.finishedHeading'), 'the finish screen names itself');
		check(document.getElementById('tutorial-instruction').textContent.includes(copyText('tutorial.replayHint')),
			'the finish screen says where the replay lives');
		check(settingsAction.textContent.trim() === window.ScannerTutorial.settingsActionLabel({ tutorialDone: 'done' }), 'a finished tutorial offers a replay');
		check(invite.hidden, 'a finished tutorial shows no invitation');

		// ---- The invariant -------------------------------------------------
		check(JSON.stringify(storageData.session) === auditSessionBefore,
			'THE INVARIANT: the stored audit session is byte-identical after the whole tutorial ran');
		check(!exportBtn.disabled && !bridgeBtn.disabled, 'the hand-off actions come back once the tutorial ends');
		check(!exportBtn.hasAttribute('aria-describedby'), 'the refusal note is no longer pointed at');

		/* A send in flight owns the bridge button: handleBridgeSend disables it
		   and restores it in its own finally, so a re-render landing mid-send
		   must leave it alone rather than offering the action again. */
		bridgeBtn.disabled = true;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'foreign-mid-send' }) } }, 'local'));
		await tick(); await tick();
		check(bridgeBtn.disabled, 'a re-render during a send leaves the bridge button disabled');
		bridgeBtn.disabled = false;

		click(document.querySelector('#tutorial-step-actions button[data-tutorial-act="close-finish"]'));
		await tick(); await tick();
		check(strip.hidden, 'the finish screen closes on its own action');

		// ---- Leave part-way, and the clear-all widening --------------------
		click(settingsAction);
		await tick(); await tick();
		click(document.getElementById('settings-tutorial-skip'));
		await tick(); await tick();
		click(document.querySelector('#tutorial-step-actions button[data-tutorial-act="open-practice-page"]'));
		await tick(); await tick(); await tick();
		check(!!storageData.tutorialState && !!sessionStoreData.tutorialSession, 'a second run seeds its own scratch session');
		click(document.getElementById('clear-session-btn'));
		await tick();
		check(!document.getElementById('clear-confirm-tutorial').hidden,
			'the clear-all confirmation states that it also closes the tutorial');
		click(document.getElementById('clear-no'));
		await tick();
		click(document.getElementById('clear-session-btn'));
		await tick();
		check(!document.getElementById('clear-confirm').hidden, 'a practice clear is pending before leaving');
		click(document.getElementById('tutorial-leave'));
		await tick(); await tick();
		check(document.getElementById('clear-confirm').hidden, 'leaving practice cancels its pending clear');
		click(document.getElementById('clear-yes'));
		await tick(); await tick();
		check(JSON.stringify(storageData.session) === auditSessionBefore, 'a stale practice confirmation cannot clear the audit');
		check(!storageData.tutorialState && sessionStoreData.tutorialSession === undefined && sessionStoreData.tutorialPractice === undefined,
			'Leave drops the position, the practice session and its marker');
		check(!localWriteLog.slice(localWritesBefore).some(key => key === 'session' || key === 'tutorialSession'),
			'a left run wrote no session to extension storage either');
		check(JSON.stringify(storageData.session) === auditSessionBefore, 'Leave leaves the audit exactly as it was');
		check(document.getElementById('tutorial-announce').textContent.includes(copyText('tutorial.closed')),
			'Leave says the audit is unchanged');
		check(document.getElementById('results-list').textContent !== '', 'the panel renders the real audit again after leaving');
		check(strip.hidden && settingsStrip.hidden, 'no strip shows once the tutorial is closed');
	}

	// Docking the popped-out window back to
	// the side panel must resolve the page tab BEFORE the gesture-carrying
	// open message — chrome.sidePanel.open only honours the forwarded user
	// gesture while the worker's message handler is still synchronous, so
	// the tab lookup cannot happen worker-side. A page
	// tab resolved within the last 30 seconds is cached, so the usual dock is
	// ONE round trip; the two-step path stays as the fallback. A second,
	// standalone-window boot (tabs.getCurrent returns a tab) drives the real
	// dock action through both paths – the stub returns an id-less tab while
	// booting, so nothing usable is cached before the first click.
	{
		const winMessages = [];
		let stubPageTabId; // undefined during boot – no usable cache builds up
		const dom2 = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
		const win2 = dom2.window;
		if (win2.HTMLElement) win2.HTMLElement.prototype.scrollIntoView = () => {};
		const storage2 = {};
		win2.chrome = {
			storage: {
				local: {
					get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage2) out[k] = storage2[k]; }); return Promise.resolve(out); },
					set: obj => { Object.keys(obj).forEach(k => { storage2[k] = obj[k]; }); return Promise.resolve(); },
					remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage2[k]; }); return Promise.resolve(); },
				},
				onChanged: { addListener() {} },
			},
			runtime: {
				connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
				onMessage: { addListener() {} },
				sendMessage: message => {
					winMessages.push(message);
					if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: stubPageTabId, url: 'https://example.test/', title: 'Example' } });
					if (message && message.type === 'scanner:open-side-panel') return Promise.resolve({ ok: true });
					// Enough of the recorder for a real Start in this window:
					// the page reports nothing running, and the start succeeds.
					if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
					if (message && message.type === 'scanner:helper-run') return Promise.resolve({ ok: true, stops: [] });
					return Promise.resolve({ ok: false, error: 'stubbed' });
				},
			},
			tabs: { getCurrent: cb => cb({ id: 42 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
			windows: { onFocusChanged: { addListener() {} } },
		};
		for (const file of SHARED) win2.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
		win2.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
		await tick(); await tick();
		const dockBtn = win2.document.getElementById('open-window-btn');
		check(!!dockBtn && (dockBtn.textContent || '').trim() !== '' && (dockBtn.textContent || '').trim() !== copyText('window.open'), 'the popped-out window relabels the header button to dock back');
		const win2CaptureHint = win2.document.getElementById('capture-width-hint');
		check(!!win2CaptureHint && win2CaptureHint.hidden, 'the standalone window hides the capture-width hint - the page already keeps its full width');
		let windowClosed = false;
		try { Object.defineProperty(win2, 'close', { value: () => { windowClosed = true; } }); }
		catch (err) { win2.close = () => { windowClosed = true; }; }

		/* A popped-out standalone window never closes on a recorder start, so
		   nothing strands the keyboard and there is nothing for the worker to
		   recover. Arming here would switch the auditor's active tab away and
		   back for no reason, so the exemption is the same one the close
		   itself takes. Driven for real in this window rather than pinned at
		   source: the start runs the whole path a docked panel runs. */
		{
			const win2TabStart = win2.document.querySelector('#helper-tabStops button[data-helper-act="tab-start"]');
			check(!!win2TabStart, 'the standalone window carries the tab-stop card’s Start control');
			// Nothing closes here, so the docked panel's close-and-hand-over
			// hint would be a claim about something that does not happen.
			check(!win2.document.querySelector('[data-role="record-close-hint"]'),
				'the standalone window carries no close-the-panel hint anywhere in its document');
			winMessages.length = 0;
			win2TabStart.dispatchEvent(new win2.Event('click', { bubbles: true }));
			await tick(); await tick();
			check(winMessages.some(m => m && m.type === 'scanner:helper-run' && m.command === 'helper:tab-start'), 'the standalone window still starts the recorder');
			check(!winMessages.some(m => m && m.type === 'scanner:focus-handover-arm'), 'the standalone window arms no focus handover');
			await new Promise(resolve => setTimeout(resolve, 700));
			check(!windowClosed, 'the standalone window is not closed by a recorder start');
		}

		// First dock: no fresh cache, so the two-step fallback resolves the
		// tab first, then sends the gesture-carrying open message.
		stubPageTabId = 7;
		winMessages.length = 0;
		dockBtn.dispatchEvent(new win2.Event('click', { bubbles: true }));
		await tick(); await tick();
		let getTabIdx = winMessages.findIndex(m => m && m.type === 'scanner:get-page-tab');
		let openIdx = winMessages.findIndex(m => m && m.type === 'scanner:open-side-panel');
		check(getTabIdx > -1 && openIdx > getTabIdx, 'with no fresh cache, docking resolves the page tab before sending the open message');
		check(openIdx > -1 && winMessages[openIdx].tabId === 7, 'the open message carries the resolved page tab id');
		check(windowClosed, 'a successful dock closes the standalone window');
		// Second dock: the fallback lookup refreshed the cache moments ago, so
		// the gesture-carrying open message goes immediately – one round trip.
		winMessages.length = 0;
		dockBtn.dispatchEvent(new win2.Event('click', { bubbles: true }));
		await tick(); await tick();
		check(!winMessages.some(m => m && m.type === 'scanner:get-page-tab'), 'a fresh cached page tab skips the lookup round trip');
		openIdx = winMessages.findIndex(m => m && m.type === 'scanner:open-side-panel');
		check(openIdx > -1 && winMessages[openIdx].tabId === 7, 'the cached dock still carries the page tab id on the open message');
	}

	/* A tutorial survives a panel close. The position is durable, so a panel
	   reopened mid-tutorial comes back to the chapter and step the auditor
	   was on and says so — and reads the SCRATCH session, never the audit's.
	   Only the position resumes: nothing about the audit is restored, because
	   nothing about the audit was ever written. Driven in a fresh panel
	   because that is exactly what a reopen is. */
	{
		const dom3 = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
		const win3 = dom3.window;
		const doc3 = win3.document;
		if (win3.HTMLElement) win3.HTMLElement.prototype.scrollIntoView = () => {};
		const storage3 = {
			session: { settings: {}, pages: {}, findings: [{ id: 'audit-only', status: 'violation', description: 'An audit finding.', ruleId: 'audit-rule', wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }], elements: [], occurrences: [], pageUrl: 'https://example.test/', page: { url: 'https://example.test/', title: 'Example' } }], samplePlan: [], parked: [] },
			tutorialState: { active: true, chapter: 'sample', step: 1, startedAt: '2026-08-14T00:00:00.000Z' },
			panelSettings: { tutorialDone: 'dismissed', panelView: 'scanning' },
		};
		// The practice session and its run's marker, in the in-memory area.
		const memory3 = {
			tutorialSession: { settings: {}, pages: {}, findings: [], samplePlan: [{ id: 'tutorial-practice-page', url: 'chrome-extension://smoke/tutorial/practice-page.html', name: 'Practice' }], parked: [] },
			tutorialPractice: { startedAt: '2026-08-14T00:00:00.000Z' },
		};
		const auditBefore = JSON.stringify(storage3.session);
		win3.chrome = {
			storage: {
				local: {
					get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage3) out[k] = storage3[k]; }); return Promise.resolve(out); },
					set: obj => { Object.keys(obj).forEach(k => { storage3[k] = obj[k]; }); return Promise.resolve(); },
					remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage3[k]; }); return Promise.resolve(); },
				},
				session: {
					get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in memory3) out[k] = memory3[k]; }); return Promise.resolve(out); },
					set: obj => { Object.keys(obj).forEach(k => { memory3[k] = obj[k]; }); return Promise.resolve(); },
					remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete memory3[k]; }); return Promise.resolve(); },
				},
				onChanged: { addListener() {} },
			},
			runtime: {
				connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
				onMessage: { addListener() {} },
				getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
				sendMessage: message => {
					if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: 'https://example.test/', title: 'Example' } });
					if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
					return Promise.resolve({ ok: false, error: 'stubbed' });
				},
			},
			tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
			commands: { getAll: () => Promise.resolve([]) },
			windows: { onFocusChanged: { addListener() {} } },
		};
		win3.fetch = () => Promise.reject(new Error('not needed on a resume'));
		for (const file of SHARED) win3.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
		win3.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
		await tick(); await tick(); await tick();

		check(!doc3.getElementById('tutorial-strip').hidden, 'a reopened panel resumes the running tutorial');
		check((doc3.getElementById('tutorial-progress').textContent.match(/\d+/g) || []).join(',') === '3,4,2,4',
			'the reopened panel comes back to the stored chapter and step');
		check(doc3.getElementById('tutorial-announce').textContent.includes(window.ScannerTutorial.CHAPTERS[2].title)
			&& (doc3.getElementById('tutorial-announce').textContent.match(/\d+/g) || []).join(',') === '3',
			'the resume is announced by chapter');
		check(doc3.getElementById('export-btn').disabled, 'the resumed tutorial still refuses the hand-off');
		check(!doc3.getElementById('results-list').textContent.includes('An audit finding.'),
			'the resumed panel renders the scratch session, never the audit');
		check(JSON.stringify(storage3.session) === auditBefore, 'a resume writes nothing to the audit session');
		check(doc3.getElementById('tutorial-invite').hidden, 'a resumed tutorial shows no invitation');
		// The tutorial's one focus move belongs to Back, Next or Skip. A panel
		// opening on a position the auditor already stood on is not a move.
		check(doc3.activeElement !== doc3.getElementById('tutorial-heading'),
			'a resume leaves focus alone rather than taking the step heading');

		// Leaving from the resumed position hands the audit straight back.
		doc3.getElementById('tutorial-leave').dispatchEvent(new win3.Event('click', { bubbles: true }));
		await tick(); await tick();
		check(!storage3.tutorialState && memory3.tutorialSession === undefined && memory3.tutorialPractice === undefined,
			'leaving a resumed tutorial drops the position, the practice session and its marker');
		check(doc3.getElementById('results-list').textContent.includes('An audit finding.'),
			'leaving a resumed tutorial brings the audit back');
		check(JSON.stringify(storage3.session) === auditBefore, 'the audit session survives the whole resume-and-leave round trip');
	}

	/* The same resume, on a chapter hosted inside the settings dialog. Opening
	   a dialog puts the auditor somewhere they did not ask to be, so a panel
	   loading on a chapter 1 position opens nothing: the strip states where the
	   tutorial stands and carries the one named action that opens the dialog. */
	{
		const dom4 = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
		const win4 = dom4.window;
		const doc4 = win4.document;
		if (win4.HTMLElement) win4.HTMLElement.prototype.scrollIntoView = () => {};
		const storage4 = {
			session: { settings: {}, pages: {}, findings: [], samplePlan: [], parked: [] },
			tutorialState: { active: true, chapter: 'settings', step: 2, startedAt: '2026-08-14T00:00:00.000Z' },
			panelSettings: { tutorialDone: 'dismissed', panelView: 'scanning' },
		};
		const memory4 = { tutorialPractice: { startedAt: '2026-08-14T00:00:00.000Z' } };
		win4.chrome = {
			storage: {
				local: {
					get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage4) out[k] = storage4[k]; }); return Promise.resolve(out); },
					set: obj => { Object.keys(obj).forEach(k => { storage4[k] = obj[k]; }); return Promise.resolve(); },
					remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage4[k]; }); return Promise.resolve(); },
				},
				session: {
					get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in memory4) out[k] = memory4[k]; }); return Promise.resolve(out); },
					set: obj => { Object.keys(obj).forEach(k => { memory4[k] = obj[k]; }); return Promise.resolve(); },
					remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete memory4[k]; }); return Promise.resolve(); },
				},
				onChanged: { addListener() {} },
			},
			runtime: {
				connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
				onMessage: { addListener() {} },
				getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
				sendMessage: message => {
					if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: 'https://example.test/', title: 'Example' } });
					if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
					return Promise.resolve({ ok: false, error: 'stubbed' });
				},
			},
			tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
			commands: { getAll: () => Promise.resolve([]) },
			windows: { onFocusChanged: { addListener() {} } },
		};
		win4.fetch = () => Promise.reject(new Error('not needed on a resume'));
		for (const file of SHARED) win4.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
		win4.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
		await tick(); await tick(); await tick();

		const overlay4 = doc4.getElementById('settings-modal-overlay');
		check(overlay4.hidden, 'a resumed chapter 1 opens no dialog as the panel loads');
		check(doc4.activeElement !== doc4.getElementById('settings-tutorial-heading')
			&& doc4.activeElement !== doc4.getElementById('tutorial-heading'),
			'the resume takes no focus of its own');
		check(!doc4.getElementById('tutorial-strip').hidden && doc4.getElementById('settings-tutorial-strip').hidden,
			'the resume shows in the main strip, where it can be read');
		check((doc4.getElementById('tutorial-progress').textContent.match(/\d+/g) || []).join(',') === '1,4,3,4',
			'the resumed strip states the stored chapter and step');
		check(doc4.getElementById('tutorial-instruction').textContent
			=== copyText('tutorial.settingsChapter'),
			'the resumed strip names the dialog and the action that opens it');
		const openHost = doc4.querySelector('#tutorial-step-actions button[data-tutorial-act="open-tutorial-host"]');
		check(!!openHost && openHost.textContent.trim() !== '', 'the resume carries one named action');
		check(!doc4.getElementById('tutorial-leave').hidden && !doc4.getElementById('tutorial-skip').hidden,
			'leaving and skipping stay available without the dialog');

		openHost.dispatchEvent(new win4.Event('click', { bubbles: true }));
		await tick(); await tick();
		check(!overlay4.hidden, 'the named action opens the dialog');
		check(!doc4.getElementById('settings-tutorial-strip').hidden && doc4.getElementById('tutorial-strip').hidden,
			'the step then renders in its own host');
		check(doc4.activeElement === doc4.getElementById('set-open-window'),
			'the one focus move happens on the auditor’s action');
		check(doc4.getElementById('settings-tutorial-instruction').textContent
			=== win4.eval('ScannerTutorial.CHAPTERS[0].steps[2].instruction'),
			'the step’s own instruction comes back with it');
	}

	/* The practice session is held in memory, so a browser that closed or an
	   extension that reloaded takes it away while the position stays. A panel
	   that opens on such a position restarts at the step that opens the
	   practice page again, says so where the strip reads, and moves no focus;
	   the audit is untouched throughout. */
	{
		const dom5 = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
		const win5 = dom5.window;
		const doc5 = win5.document;
		if (win5.HTMLElement) win5.HTMLElement.prototype.scrollIntoView = () => {};
		const storage5 = {
			session: { settings: {}, pages: {}, findings: [{ id: 'audit-only', status: 'violation', description: 'An audit finding.', ruleId: 'audit-rule', wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }], elements: [], occurrences: [], pageUrl: 'https://example.test/', page: { url: 'https://example.test/', title: 'Example' } }], samplePlan: [], parked: [] },
			tutorialState: { active: true, chapter: 'sample', step: 1, startedAt: '2026-08-14T00:00:00.000Z' },
			panelSettings: { tutorialDone: 'dismissed', panelView: 'scanning' },
		};
		// A fresh browser session: the in-memory area is empty.
		const memory5 = {};
		const auditBefore = JSON.stringify(storage5.session);
		const area = backing => ({
			get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in backing) out[k] = backing[k]; }); return Promise.resolve(out); },
			set: obj => { Object.keys(obj).forEach(k => { backing[k] = obj[k]; }); return Promise.resolve(); },
			remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete backing[k]; }); return Promise.resolve(); },
		});
		win5.chrome = {
			storage: { local: area(storage5), session: area(memory5), onChanged: { addListener() {} } },
			runtime: {
				connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
				onMessage: { addListener() {} },
				getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
				sendMessage: message => {
					if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: 'https://example.test/', title: 'Example' } });
					if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
					return Promise.resolve({ ok: false, error: 'stubbed' });
				},
			},
			tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
			commands: { getAll: () => Promise.resolve([]) },
			windows: { onFocusChanged: { addListener() {} } },
		};
		win5.fetch = () => Promise.reject(new Error('not needed on a resume'));
		for (const file of SHARED) win5.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
		win5.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
		await tick(); await tick(); await tick();

		check(storage5.tutorialState && storage5.tutorialState.chapter === 'results' && storage5.tutorialState.step === 0,
			'a position whose practice was lost restarts at the step that opens the practice page');
		check((doc5.getElementById('tutorial-progress').textContent.match(/\d+/g) || []).slice(0, 3).join(',') === '2,4,1',
			'the strip shows the restarted chapter and step');
		check(doc5.getElementById('tutorial-status').textContent.includes(win5.eval('ScannerTutorial.CHAPTERS[1].title'))
			&& (doc5.getElementById('tutorial-status').textContent.match(/\d+/g) || [])[0] === '2',
			'the strip says the tutorial restarted, and where');
		check(!!doc5.querySelector('#tutorial-step-actions button[data-tutorial-act="open-practice-page"]'),
			'the restarted step offers the action that opens the practice page again');
		check(doc5.activeElement !== doc5.getElementById('tutorial-heading'), 'a restart moves no focus of its own');
		check(!!memory5.tutorialPractice && memory5.tutorialPractice.startedAt === '2026-08-14T00:00:00.000Z',
			'the restart marks the new in-memory practice with the same run');
		check(storage5.tutorialSession === undefined && memory5.tutorialSession === undefined,
			'a restart writes no practice session anywhere');
		check(!doc5.getElementById('results-list').textContent.includes('An audit finding.'),
			'the restarted panel still keeps the audit out of view');
		check(JSON.stringify(storage5.session) === auditBefore, 'a restart writes nothing to the audit session');
	}

	/* The Testing coach in the panel. With the coach off, a coach feature
	   whose own switch is stored on has no trigger in the panel at all, while
	   Writing help keeps its own. The first AI action of an auditor who never
	   answered the coach question, and has not finished the tutorial, carries
	   a one-time offer beside the control pressed; the action runs as asked,
	   either answer is stored in the AI settings, and the offer is not shown
	   again. Each case is a fresh panel, as each is a different auditor. */
	{
		const KEY = 'sk-not-a-real-key-0000';
		const bootCoachPanel = async ({ coach, tutorialDone = 'dismissed', aiConfigExtra = {}, withKey = true, aiRun = null, fetchStub = null, localExtra = {}, memoryExtra = {} } = {}) => {
			const domC = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
			const win = domC.window;
			if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
			const page = { url: 'https://example.test/', title: 'Example' };
			const finding = (id, status, description) => ({ id, status, description, ruleId: 'smoke-uncatalogued-rule', help: 'A rule the catalogue does not cover.', wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }], elements: [], occurrences: [], pageUrl: page.url, page });
			const aiConfig = { enabled: true, baseUrl: 'https://ai.example.test/api/v1', model: 'example-text-model', apiKey: KEY, keyOrigin: 'https://ai.example.test',
				features: { 'recommendation-draft': true, 'needs-review-triage': true }, contextOptions: {}, zeroDataRetention: true };
			if (typeof coach === 'boolean') aiConfig.coach = coach;
			Object.assign(aiConfig, aiConfigExtra);
			if (!withKey) delete aiConfig.apiKey;
			const local = Object.assign({
				session: { settings: {}, pages: {}, findings: [finding('coach-violation', 'violation', 'A logged failure.'), finding('coach-review', 'needsReview', 'An item to review.')], samplePlan: [], parked: [] },
				panelSettings: { tutorialDone, panelView: 'scanning' },
				aiConfig,
			}, localExtra);
			const memory = Object.assign({}, memoryExtra);
			const sent = [];
			const area = backing => ({
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in backing) out[k] = backing[k]; }); return Promise.resolve(out); },
				set: obj => { Object.keys(obj).forEach(k => { backing[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete backing[k]; }); return Promise.resolve(); },
			});
			const storageHeard = [];
			win.chrome = {
				storage: { local: area(local), session: area(memory), onChanged: { addListener: fn => storageHeard.push(fn) } },
				runtime: {
					connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
					onMessage: { addListener() {} },
					getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
					sendMessage: message => {
						sent.push(message);
						if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: page.url, title: page.title } });
						if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
						if (message && message.type === 'scanner:ai-run') return Promise.resolve(aiRun ? aiRun(message) : { ok: true, draft: { recommendation: 'Give the control a text alternative.' } });
						return Promise.resolve({ ok: false, error: 'stubbed' });
					},
				},
				tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
				commands: { getAll: () => Promise.resolve([]) },
				windows: { onFocusChanged: { addListener() {} } },
			};
			win.fetch = fetchStub || (() => Promise.reject(new Error('no network in the coach panel')));
			for (const file of SHARED) win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
			win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
			await tick(); await tick(); await tick();
			const doc = win.document;
			return {
				win, doc, local, sent,
				// A storage write made elsewhere, as the browser reports it.
				storageChange: (key, newValue) => { local[key] = newValue; storageHeard.forEach(fn => fn({ [key]: { newValue } }, 'local')); },
				text: (key, values) => win.ScannerContent.text(key, values),
				press: element => element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })),
				writingTrigger: () => doc.querySelector('button.ai-trigger[data-act="ai-recommendation"]'),
				coachTrigger: () => doc.querySelector('button.ai-trigger[data-ai-triage]'),
				offer: () => doc.querySelector('.ai-coach-offer'),
				aiRuns: () => sent.filter(message => message && message.type === 'scanner:ai-run'),
			};
		};

		// Never asked, tutorial not finished: the offer comes with the first
		// AI action and is answered with a yes.
		{
			const panel = await bootCoachPanel();
			check(!!panel.writingTrigger(), 'with the coach never turned on, a Writing help trigger is in the panel');
			check(!panel.coachTrigger(), 'with the coach never turned on, a coach feature switched on has no trigger in the panel');
			check(!panel.offer(), 'no coach offer shows before any AI action');
			panel.press(panel.writingTrigger());
			await tick();
			const offer = panel.offer();
			check(!!offer && offer.getAttribute('role') === 'group'
				&& panel.doc.getElementById(offer.getAttribute('aria-labelledby')).textContent.trim() === panel.text('ai.coachOffer.label'),
				'the first AI action carries the coach offer as a named AI group');
			check(!!offer && !!offer.querySelector('.ai-label svg[aria-hidden="true"]'),
				'the offer is marked as AI with the sparkle as well as the word');
			const accept = offer && offer.querySelector('button[data-ai-coach-offer="accept"]');
			const decline = offer && offer.querySelector('button[data-ai-coach-offer="decline"]');
			check(!!offer && offer.textContent.includes(panel.text('ai.coachOffer.question'))
				&& accept.textContent === panel.text('ai.panel.coach.label') && decline.textContent === panel.text('ai.coachOffer.decline')
				&& [accept.textContent, decline.textContent].every(label => label.includes('Testing coach')),
				'the offer asks one question, and each answer names the Testing coach');
			check(!!offer && Array.from(offer.querySelectorAll('button')).every(button => !button.classList.contains('btn-primary')),
				'neither answer is drawn as a primary');
			await tick(); await tick();
			check(panel.aiRuns().length === 1 && panel.aiRuns()[0].feature === 'recommendation-draft',
				'the action the auditor asked for ran as asked');
			check(/Give the control a text alternative\./.test(panel.doc.getElementById('results-list').textContent),
				'and its answer rendered with the offer still unanswered');
			check(!('coach' in panel.local.aiConfig), 'an unanswered offer stores nothing');
			panel.press(panel.offer().querySelector('button[data-ai-coach-offer="accept"]'));
			await tick(); await tick();
			check(panel.local.aiConfig.coach === true && panel.local.aiConfig.features['recommendation-draft'] === true,
				'Turn on stores the answer in the AI settings and leaves the rest as stored');
			const line = panel.doc.querySelector('.ai-coach-offer-status');
			check(!panel.offer() && !!line && line.getAttribute('role') === 'status'
				&& line.textContent === panel.text('ai.coachOffer.accepted') && panel.doc.activeElement === line,
				'the offer gives way to a line that says what happens next, and the line takes focus');
			check(panel.doc.getElementById('ai-coach').checked === true, 'Settings then shows the coach switched on');
			panel.press(panel.writingTrigger());
			await tick(); await tick();
			check(!panel.offer() && panel.aiRuns().length === 2, 'the offer is shown once; later AI actions run without it');
		}

		// Keeping the coach off is remembered too.
		{
			const panel = await bootCoachPanel();
			panel.press(panel.writingTrigger());
			await tick();
			panel.press(panel.offer().querySelector('button[data-ai-coach-offer="decline"]'));
			await tick(); await tick();
			check(panel.local.aiConfig.coach === false, 'keeping the coach off stores a no');
			check(panel.doc.querySelector('.ai-coach-offer-status').textContent === panel.text('ai.coachOffer.declined'),
				'the decline line says where to turn the coach on later');
		}

		// An auditor who already answered, or who finished the tutorial, is
		// not asked.
		{
			const panel = await bootCoachPanel({ coach: false });
			check(!panel.coachTrigger(), 'with the coach declined, the coach trigger is not in the panel');
			panel.press(panel.writingTrigger());
			await tick(); await tick();
			check(!panel.offer() && panel.aiRuns().length === 1, 'an auditor who said no is not offered the coach again');
		}
		{
			const panel = await bootCoachPanel({ tutorialDone: 'done' });
			panel.press(panel.writingTrigger());
			await tick(); await tick();
			check(!panel.offer() && panel.aiRuns().length === 1, 'an auditor who finished the tutorial is not offered the coach on first use');
		}

		// The coach on: its switched-on feature has its trigger, and no offer.
		{
			const panel = await bootCoachPanel({ coach: true });
			check(!!panel.coachTrigger() && !!panel.writingTrigger(), 'with the coach on, a coach feature switched on has its trigger in the panel');
			panel.press(panel.writingTrigger());
			await tick(); await tick();
			check(!panel.offer(), 'an auditor whose coach is on is not offered it');
		}

		/* Feedback on AI results. An answered run carries a Useful / Not
		   right pair beside its result. A rating is stored on this device
		   under its own storage key, with the context that was sent and the
		   answer; nothing is stored for a result that is only shown, the
		   session and the export never carry any of it, and Settings counts,
		   exports and deletes it. With feedback switched off there is no
		   pair and nothing is written. */
		const FettleAiShared = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
		const ScannerAiShared = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
		const { ratingProblems } = require('../../tests/js/helpers/ai-suggestion.js');
		const wait = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
		const DRAFT_FEATURE = 'recommendation-draft';
		const declared = FettleAiShared.featureById(DRAFT_FEATURE).sends;
		const sentContext = Object.assign({ undeclaredField: 'never kept' }, ...declared.slice(0, 2).map(name => ({ [name]: `sent ${name}` })));
		const answeredRun = () => ({
			ok: true,
			draft: { recommendation: 'Give the control a text alternative.' },
			feedback: { input: sentContext, output: { recommendation: 'Give the control a text alternative.', uncertain: false }, promptVersion: FettleAiShared.featureById(DRAFT_FEATURE).promptVersion, model: 'example-text-model' },
		});
		const ratingHolder = panel => panel.doc.querySelector('[data-role="ai-recommendation"]');
		const ratingButton = (panel, verdict) => ratingHolder(panel).querySelector(`.ai-rating-btn[data-ai-rating="${verdict}"]`);
		{
			const panel = await bootCoachPanel({ coach: false, aiRun: answeredRun });
			check(!ratingHolder(panel).querySelector('.ai-rating'), 'before any AI run there is nothing to rate');
			panel.press(panel.writingTrigger());
			await wait();
			check(ratingProblems(ratingHolder(panel), { useful: panel.text('ai.feedback.useful'), notRight: panel.text('ai.feedback.notRight') }).length === 0,
				`an answered AI run carries the Useful / Not right pair, unrated (${ratingProblems(ratingHolder(panel)).join('; ')})`);
			check(ratingHolder(panel).querySelector('.ai-rating').getAttribute('aria-label') === panel.text('ai.feedback.group'),
				'the pair is a group named for assistive technology');
			check(!('aiFeedback' in panel.local), 'a result that is only shown stores nothing');
			const useful = ratingButton(panel, 'useful');
			useful.focus();
			panel.press(useful);
			await wait();
			check(ratingProblems(ratingHolder(panel), { pressed: 'useful' }).length === 0 && panel.doc.activeElement === useful,
				'pressing Useful presses it in place and keeps focus on it');
			const stored = panel.local.aiFeedback || [];
			const record = stored[0] || {};
			check(stored.length === 1 && record.verdict === 'useful' && record.schema === FettleAiShared.FEEDBACK_SCHEMA
				&& record.product === 'scanner' && record.feature === DRAFT_FEATURE && record.model === 'example-text-model'
				&& record.promptVersion === FettleAiShared.featureById(DRAFT_FEATURE).promptVersion,
				`the rating is stored as one record in the shared feedback shape (${JSON.stringify(record).slice(0, 200)})`);
			check(JSON.stringify(Object.keys(record.input)) === JSON.stringify(declared.slice(0, 2)) && !JSON.stringify(record).includes('never kept'),
				'the record holds the context that was sent, and only fields the feature declares');
			check(record.output && record.output.recommendation === 'Give the control a text alternative.', 'the record holds the answer');
			check(!JSON.stringify(panel.local.session).includes(record.id) && !JSON.stringify(panel.local.session).includes('aiFeedback'),
				'the audit session carries no feedback');
			{
				const exported = JSON.stringify(panel.win.ScannerExport.buildScannerExport(Object.assign({ aiFeedback: stored }, panel.local.session)));
				check(!exported.includes(record.id) && !exported.includes(FettleAiShared.FEEDBACK_SCHEMA) && !exported.includes('aiFeedback'),
					'an export built from the session carries no feedback, even where the session was handed some');
			}
			panel.press(ratingButton(panel, 'useful'));
			await wait();
			check((panel.local.aiFeedback || []).length === 0 && ratingProblems(ratingHolder(panel)).length === 0,
				'pressing the pressed rating again takes it back and removes its record');
			panel.press(ratingButton(panel, 'not-right'));
			await wait();
			check(panel.local.aiFeedback.length === 1 && panel.local.aiFeedback[0].verdict === 'not-right'
				&& ratingProblems(ratingHolder(panel), { pressed: 'not-right' }).length === 0,
				'pressing Not right stores that rating');
			{
				// A read the storage refuses must not become an empty list
				// written over the stored ratings.
				const storageArea = panel.win.chrome.storage.local;
				const realGet = storageArea.get;
				storageArea.get = keys => ((Array.isArray(keys) ? keys : [keys]).includes('aiFeedback')
					? Promise.reject(new Error('read refused')) : realGet(keys));
				panel.local.aiFeedback.push({ schema: FettleAiShared.FEEDBACK_SCHEMA, id: 'fb-earlier', verdict: 'useful', events: [] });
				panel.press(ratingButton(panel, 'useful'));
				await wait();
				storageArea.get = realGet;
				check(panel.local.aiFeedback.length === 2 && panel.local.aiFeedback.some(item => item.id === 'fb-earlier')
					&& panel.local.aiFeedback.some(item => item.verdict === 'not-right'),
					`a rating whose read is refused leaves the stored ratings as they were (${JSON.stringify(panel.local.aiFeedback.map(item => item.id))})`);
				check(ratingProblems(ratingHolder(panel), { pressed: 'not-right' }).length === 0
					&& (panel.doc.getElementById('panel-announce')?.textContent || '') === panel.text('ai.feedback.notKept'),
					`the rating goes back to the stored one and the status line says it was not stored (${panel.doc.getElementById('panel-announce')?.textContent})`);
				panel.local.aiFeedback = panel.local.aiFeedback.filter(item => item.id !== 'fb-earlier');
			}

			// Settings: count, export, delete with a question in the panel.
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			const section = panel.doc.getElementById('ai-feedback-details');
			check(!!section && section.open === false && section.querySelector('summary').textContent.includes(panel.text('ai.panel.feedback.heading'))
				&& panel.doc.getElementById('ai-feedback-count').textContent === panel.text('ai.panel.feedback.countOne'),
				'Settings has a Feedback section behind a disclosure, counting what this device holds');
			const capture = panel.doc.getElementById('ai-feedback-capture');
			check(capture.checked === true && capture.closest('label').textContent.trim() === panel.text('ai.panel.feedback.captureLabel'),
				'the feedback switch is on by default and has a label');
			check(Array.from(section.querySelectorAll('button')).every(button => !button.classList.contains('btn-primary'))
				&& !section.querySelector('.hint-text'),
				'the section adds no primary control and no hint');
			const downloads = [];
			const RealBlob = panel.win.Blob;
			let parts = [];
			panel.win.Blob = function (blobParts, init) { parts = blobParts; return new RealBlob(blobParts, init); };
			panel.win.URL.createObjectURL = () => 'blob:feedback-smoke';
			panel.win.URL.revokeObjectURL = () => {};
			panel.win.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, text: parts.join('') }); };
			panel.press(section.querySelector('[data-ai-feedback-act="export"]'));
			await wait();
			const file = downloads[0] || { name: '', text: '{}' };
			const set = JSON.parse(file.text);
			check(downloads.length === 1 && /^auditpad-scanner-ai-feedback-contains-audit-content-\d{4}-\d{2}-\d{2}\.json$/.test(file.name),
				`Export feedback downloads one file named as holding audit content (${file.name})`);
			check(set.schema === FettleAiShared.FEEDBACK_SET_SCHEMA && set.containsAuditContent === true && set.product === 'scanner'
				&& set.records.length === 1 && set.records[0].verdict === 'not-right',
				'the file is a feedback set that says it holds audit content');
			check(panel.doc.getElementById('ai-feedback-status').textContent === panel.text('ai.panel.feedback.exported', { count: panel.text('ai.panel.feedback.countOne') })
				&& panel.local.aiFeedback.length === 1,
				'the status line says what was exported and how to treat the file, and the records stay');
			panel.press(section.querySelector('[data-ai-feedback-act="delete"]'));
			await wait();
			const question = panel.doc.getElementById('ai-feedback-confirm');
			check(question.hidden === false && panel.doc.getElementById('ai-feedback-actions').hidden === true
				&& panel.doc.getElementById('ai-feedback-confirm-text').textContent === panel.text('ai.panel.feedback.deleteQuestion', { count: panel.text('ai.panel.feedback.countOne') })
				&& panel.doc.activeElement === question.querySelector('[data-ai-feedback-act="delete-confirm"]')
				&& panel.local.aiFeedback.length === 1,
				'Delete feedback asks first, in the panel itself, says what would go, and moves focus to the control that commits it');
			panel.press(question.querySelector('[data-ai-feedback-act="delete-cancel"]'));
			await wait();
			check(question.hidden === true && panel.local.aiFeedback.length === 1
				&& panel.doc.getElementById('ai-feedback-status').textContent === panel.text('ai.panel.feedback.kept')
				&& panel.doc.activeElement === section.querySelector('[data-ai-feedback-act="delete"]'),
				'Keep feedback closes the question, says so and returns focus to Delete feedback');
			panel.press(section.querySelector('[data-ai-feedback-act="delete"]'));
			await wait();
			panel.press(question.querySelector('[data-ai-feedback-act="delete-confirm"]'));
			await wait();
			check(!('aiFeedback' in panel.local)
				&& panel.doc.getElementById('ai-feedback-status').textContent === panel.text('ai.panel.feedback.deleted', { count: panel.text('ai.panel.feedback.countOne') })
				&& panel.doc.getElementById('ai-feedback-count').textContent === panel.text('ai.panel.feedback.countNone')
				&& panel.doc.activeElement === capture,
				'confirming removes the feedback from the device and says what to do to stop keeping more');
			check(ratingProblems(ratingHolder(panel)).length === 0, 'the result on screen goes back to unrated');
			check(!!panel.local.aiConfig, 'deleting feedback leaves the AI settings alone');
		}
		// Switched off: no pair, nothing written, and the switch shows off.
		{
			const panel = await bootCoachPanel({ coach: false, aiRun: answeredRun, aiConfigExtra: { feedbackCapture: false } });
			panel.press(panel.writingTrigger());
			await wait();
			check(/Give the control a text alternative\./.test(panel.doc.getElementById('results-list').textContent)
				&& !panel.doc.querySelector('.ai-rating') && !('aiFeedback' in panel.local),
				'with feedback switched off an answered run carries no pair and stores nothing');
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			check(panel.doc.getElementById('ai-feedback-capture').checked === false, 'Settings shows the switch as off');
			panel.doc.getElementById('ai-feedback-capture').checked = true;
			panel.press(panel.doc.getElementById('ai-save-btn'));
			await wait();
			check(!('feedbackCapture' in panel.local.aiConfig), 'turning it back on is stored with Save AI settings, as the default');
			panel.doc.getElementById('ai-feedback-capture').checked = false;
			panel.press(panel.doc.getElementById('ai-save-btn'));
			await wait();
			check(panel.local.aiConfig.feedbackCapture === false, 'turning it off is stored with Save AI settings');
		}
		// Clear all results removes the feedback with the session, since its
		// records hold audit content, and its confirmation says so. The AI
		// settings, the switch among them, stay.
		{
			const record = id => FettleAiShared.feedbackRecord({ id, product: 'scanner', feature: DRAFT_FEATURE, model: 'example-text-model', output: { recommendation: 'x' }, verdict: 'useful', recordedAt: '2026-10-06T09:00:00.000Z' });
			const panel = await bootCoachPanel({ coach: false, aiRun: answeredRun, localExtra: { aiFeedback: [record('fb-clear-1'), record('fb-clear-2')] } });
			panel.press(panel.writingTrigger());
			await wait();
			panel.press(ratingButton(panel, 'useful'));
			await wait();
			check(panel.local.aiFeedback.length === 3 && !!ratingHolder(panel).querySelector('.ai-rating'), 'three feedback records are held before the clear');
			panel.press(panel.doc.getElementById('clear-session-btn'));
			await wait();
			check(panel.doc.getElementById('clear-confirm').hidden === false
				&& !panel.doc.getElementById('clear-confirm-audit').hidden && panel.doc.getElementById('clear-confirm-tutorial').hidden,
				'the confirmation shows the audit consequences for a real audit');
			check(panel.local.aiFeedback.length === 3, 'nothing is removed until the confirmation is answered');
			panel.press(panel.doc.getElementById('clear-yes'));
			await wait(80);
			check(!('aiFeedback' in panel.local) && !('session' in panel.local), 'Clear all results removes the feedback with the session');
			check(!panel.doc.querySelector('.ai-rating'), 'no rating control is left for a result the clear removed');
			check(!!panel.local.aiConfig && panel.local.aiConfig.baseUrl === 'https://ai.example.test/api/v1', 'the AI settings survive the clear');
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			check(panel.doc.getElementById('ai-feedback-count').textContent === panel.text('ai.panel.feedback.countNone'),
				'Settings then counts no feedback');
		}
		// The tutorial keeps no feedback: a practice run carries no pair and
		// writes nothing.
		{
			const ScannerTutorialShared = require(path.join(ROOT, 'shared', 'tutorial.js'));
			const practice = { settings: {}, pages: {}, findings: [{ id: 'practice-violation', status: 'violation', description: 'A practice failure.', ruleId: 'smoke-uncatalogued-rule', help: 'A rule the catalogue does not cover.', wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }], elements: [], pageUrl: 'https://example.test/', pageTitle: 'Example' }], samplePlan: [], parked: [] };
			const panel = await bootCoachPanel({
				coach: false,
				aiRun: answeredRun,
				localExtra: { tutorialState: { active: true, chapter: 'sample', step: 1, startedAt: '2026-08-14T00:00:00.000Z' } },
				memoryExtra: { [ScannerTutorialShared.SCRATCH_SESSION_KEY]: practice, tutorialPractice: { startedAt: '2026-08-14T00:00:00.000Z' } },
			});
			const trigger = panel.writingTrigger();
			check(!!trigger, 'the practice session offers the same AI action');
			if (trigger) panel.press(trigger);
			await wait();
			check(panel.aiRuns().length === 1 && /Give the control a text alternative./.test(panel.doc.getElementById('results-list').textContent)
				&& !panel.doc.querySelector('.ai-rating') && !('aiFeedback' in panel.local),
				'while the tutorial runs an answered run carries no pair and no feedback is written');
		}
		// Removing the AI settings keeps the feedback and offers to delete it.
		{
			const kept = FettleAiShared.feedbackRecord({ id: 'fb-smoke-1', product: 'scanner', feature: DRAFT_FEATURE, model: 'example-text-model', output: { recommendation: 'x' }, verdict: 'useful', recordedAt: '2026-10-06T09:00:00.000Z' });
			const panel = await bootCoachPanel({ coach: false, localExtra: { aiFeedback: [kept], aiModels: { service: 'https://ai.example.test/api/v1', models: ['example-text-model'] } } });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			panel.press(panel.doc.getElementById('ai-remove-btn'));
			await wait();
			check(!panel.local.aiConfig && !('aiModels' in panel.local), 'Remove AI settings removes the settings and the stored list of models');
			check(panel.local.aiFeedback.length === 1
				&& panel.doc.getElementById('ai-status').textContent === `${panel.text('ai.panel.removed')} ${panel.text('ai.panel.feedback.keptAfterRemoval', { count: panel.text('ai.panel.feedback.countOne') })}`
				&& panel.doc.getElementById('ai-feedback-details').open === true
				&& !!panel.doc.querySelector('[data-ai-feedback-act="delete"]'),
				`the feedback is kept, the line that confirms the removal says so, and the Feedback section opens with Delete feedback (${panel.doc.getElementById('ai-status').textContent})`);
		}

		/* Turn on all AI features is the one primary action of the AI group.
		   It turns every Scanner feature on, with the Testing coach and image
		   sending and the wrong-check reading of typed wording, and saves the
		   form; reading images after each scan keeps the answer the auditor
		   gave it. Configuring alone turns nothing on. */
		{
			const panel = await bootCoachPanel({ coach: false });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			panel.doc.querySelector('#settings-group-ai > summary').click();
			await wait();
			const group = panel.doc.getElementById('settings-group-ai');
			const button = panel.doc.getElementById('ai-all-on-btn');
			check(!!button && group.querySelector('#ai-save-btn.btn-primary') && button.hidden === false
				&& group.querySelectorAll('.btn-primary').length === 1 && button.getAttribute('aria-describedby') === 'ai-hint',
				'Save is primary and turning on all features has its own warning');
			check(panel.doc.getElementById('ai-hint-shared').textContent === panel.text('ai.panel.hint'), 'that line is drawn from the copy owner');
			const wordingHint = panel.doc.getElementById('ai-all-on-wording-hint');
			check(!!wordingHint && panel.doc.getElementById('ai-hint').contains(wordingHint)
				&& wordingHint.textContent === panel.text('ai.panel.allOnWordingHint')
				&& /report wording you type/.test(wordingHint.textContent) && /when you leave the field|each time you leave the field/.test(wordingHint.textContent),
				'beside the button, a Scanner-only line in the same hint says it includes checking the wording you type when you leave the field');
			const FettleAiPanel = panel.win.FettleAi;
			check(!FettleAiPanel.allFeaturesOn(panel.local.aiConfig, 'scanner'), 'a configured service starts with only the features the auditor turned on');
			// An image allowance outside its range is refused beside the field,
			// kept as typed, and stops the save until it is corrected.
			{
				const cap = panel.doc.getElementById('ai-vision-cap');
				const fire = type => cap.dispatchEvent(new panel.win.Event(type, { bubbles: true }));
				const before = JSON.stringify(panel.local.aiConfig);
				cap.value = '400';
				fire('input');
				fire('change');
				const error = panel.doc.getElementById('ai-vision-cap-error');
				check(!!error && cap.value === '400' && cap.getAttribute('aria-invalid') === 'true'
					&& cap.getAttribute('aria-describedby') === 'ai-vision-cap-hint ai-vision-cap-error',
					'an image allowance over the limit is refused beside its field and kept as typed');
				panel.press(panel.doc.getElementById('ai-save-btn'));
				await wait(80);
				check(JSON.stringify(panel.local.aiConfig) === before && panel.doc.activeElement === cap && cap.value === '400',
					'saving with it stores nothing and moves focus to the field');
				cap.value = '10';
				fire('input');
				check(!panel.doc.getElementById('ai-vision-cap-error') && !cap.hasAttribute('aria-invalid')
					&& cap.getAttribute('aria-describedby') === 'ai-vision-cap-hint', 'a number in range clears the refusal');
			}
			button.focus();
			panel.press(button);
			await wait(80);
			const stored = panel.local.aiConfig;
			check(FettleAiPanel.allFeaturesOn(stored, 'scanner') && stored.enabled === true && stored.coach === true && stored.pixelsEnabled === true
				&& FettleAiPanel.featuresForProduct('scanner').filter(entry => entry.built !== false).every(entry => stored.features[entry.id] === true),
				'it stores every Scanner feature on, with the coach and image sending', JSON.stringify(stored.features));
			check(stored.visionAutoRead !== true, 'reading images after each scan stays off');
			check(stored.wrongCheckOnSave === true && panel.doc.getElementById('ai-wrong-check-auto').checked === true,
				'checking typed wording on leaving the field goes on with it, and its box is drawn ticked');
			check(panel.doc.getElementById('ai-wrong-check-auto-hint').textContent === panel.text('ai.panel.wrongCheck.autoHint')
				&& /when you leave the field/.test(panel.text('ai.panel.wrongCheck.autoHint'))
				&& /when you leave the field/.test(panel.text('ai.panel.allOnDone')),
				'the box and the confirmation both say typed wording is sent when you leave the field');
			check(panel.doc.getElementById('ai-status').textContent === panel.text('ai.panel.allOnDone'),
				'the status line says everything is on and saved, and where the automatic switch is', panel.doc.getElementById('ai-status').textContent);
			const save = panel.doc.getElementById('ai-save-btn');
			check(panel.doc.activeElement === button && button.hidden === false && button.dataset.turns === 'off',
				'the button keeps its place and its focus, and now turns everything off');
			check(panel.doc.getElementById('ai-hint').hidden === true && !button.hasAttribute('aria-describedby'),
				'with everything on, the hint about turning on is gone');
			check(save.classList.contains('btn-primary') && group.querySelectorAll('.btn-primary:not([hidden])').length === 1,
				'and Save AI settings is the one primary action');
			panel.doc.getElementById('ai-wrong-check-auto').checked = false;
			panel.press(save);
			await wait(80);
			check(panel.local.aiConfig.wrongCheckOnSave !== true && panel.local.aiConfig.features['wrong-check-detection'] === true
				&& button.dataset.turns === 'on',
				'unticking it alone keeps the feature on, and Turn on all AI features is offered again');
		}
		{
			const panel = await bootCoachPanel({ coach: false, withKey: false });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			panel.doc.querySelector('#settings-group-ai > summary').click();
			await wait();
			const before = JSON.stringify(panel.local.aiConfig);
			panel.press(panel.doc.getElementById('ai-all-on-btn'));
			await wait(80);
			check(panel.doc.getElementById('ai-status').textContent === copyText('ai.panel.allOnMissing', { fields: copyText('ai.panel.field.apiKey') }) && JSON.stringify(panel.local.aiConfig) === before,
				'without a key, Turn on all AI features stores nothing and names the key as the field to enter', panel.doc.getElementById('ai-status').textContent);
			check(panel.doc.activeElement === panel.doc.getElementById('ai-key'), 'and focus moves to the key');
			panel.doc.getElementById('ai-base-url').value = '';
			panel.press(panel.doc.getElementById('ai-all-on-btn'));
			await wait(80);
			const field = panel.doc.getElementById('ai-base-url');
			check(field.getAttribute('aria-invalid') === 'true' && field.getAttribute('aria-describedby').includes('ai-base-url-error')
				&& panel.doc.getElementById('ai-base-url-error').textContent === copyText('ai.panel.baseUrlInvalid')
				&& JSON.stringify(panel.local.aiConfig) === before && panel.doc.activeElement === field,
				'with the address cleared too, it shows an inline error and focuses the address');
			check(!panel.doc.getElementById('ai-base-url').closest('[hidden]'), 'the service address is visible when AI setup is incomplete');
		}

		/* Find must reach the service controls with Advanced off. */
		{
			const panel = await bootCoachPanel({ coach: false });
			const { doc, win } = panel;
			panel.press(doc.getElementById('settings-btn'));
			await wait();
			const body = doc.getElementById('settings-body-ai');
			const service = doc.getElementById('ai-service');
			check(body.parentElement.matches('details.settings-group') && !body.hidden, 'the AI section opens with a native disclosure');
			check(!!service && !service.querySelector('#ai-key').closest('.ai-advanced')
				&& !service.querySelector('#ai-model-picker').closest('[hidden]')
				&& service.querySelector('#ai-import-btn').closest('.ai-advanced').hidden
				&& ['ai-import-btn', 'ai-base-url', 'ai-model-picker', 'ai-key', 'ai-remember-key', 'ai-zero-retention'].every(id => service.contains(doc.getElementById(id))),
				'the service, key and text model remain available with Advanced off and import concealed');
			const families = Array.from(doc.querySelectorAll('#ai-feature-list > .ai-family')).map(family => family.dataset.family);
			const order = [doc.getElementById('ai-state'), service, doc.getElementById('ai-feature-list'), doc.getElementById('ai-remove-btn')];
			check(families.slice(0, 3).join(',') === 'writing,checks,coach'
				&& order.every((el, i) => !!el && (i === 0 || !!(order[i - 1].compareDocumentPosition(el) & win.Node.DOCUMENT_POSITION_FOLLOWING))),
				'the page reads the status, the service disclosure, the writing, checks and coach groups, then Remove AI settings', families.join(','));
			const writingRows = Array.from(doc.querySelectorAll('#ai-feature-list .ai-family[data-family="writing"] .ai-feature'));
			const withPrompt = writingRows.filter(row => row.querySelector(':scope > .ai-prompt-row > details.ai-prompt-edit'));
			check(withPrompt.length === win.ScannerAiScanner.STYLED_FEATURES.length
				&& withPrompt.every(row => win.ScannerAiScanner.STYLED_FEATURES.includes(row.dataset.feature)),
				'each writing feature with a prompt of its own carries its Edit this prompt disclosure in its row');
			panel.press(doc.getElementById('settings-close-btn'));
			await wait();
			panel.press(doc.getElementById('find-btn'));
			await wait();
			const findInput = doc.getElementById('find-input');
			const keyLabel = doc.querySelector('label[for="ai-key"]').textContent.trim();
			findInput.value = keyLabel;
			findInput.dispatchEvent(new win.Event('input', { bubbles: true }));
			await wait();
			const option = Array.from(doc.querySelectorAll('#find-results [role="option"]')).find(item => item.textContent.includes(keyLabel));
			check(!!option, 'Find lists the key field in the AI section');
			if (option) panel.press(option);
			await wait();
			check(!doc.getElementById('settings-modal-overlay').hidden && service.closest('details').open && doc.activeElement === doc.getElementById('ai-key'),
				'choosing it opens Settings with AI open and focus on the key');
		}

		/* The models on offer. Import AI settings reads a settings file into
		   the form – the address, the model and a labelled list of models
		   – and never a key or a feature switch; nothing is stored until
		   Save AI settings. A feature's own model can be any name, typed
		   into its filter, and a name typed that way stays usable; a choice
		   the list has dropped falls back to the text model when a request
		   is sent. */
		const chooseAiFile = async (panel, text) => {
			const input = panel.doc.getElementById('ai-import-input');
			Object.defineProperty(input, 'files', { value: [new panel.win.File([text], 'ai-settings.json', { type: 'application/json' })], configurable: true });
			input.dispatchEvent(new panel.win.Event('change', { bubbles: true }));
			await wait(60);
		};
		const FILE_KEY = 'sk-not-a-real-key-9999';
		const settingsFile = {
			baseUrl: 'https://models.example.test/v1',
			model: 'example/large-model',
			visionModel: 'example/vision-model',
			apiKey: FILE_KEY,
			models: [
				{ id: 'example/large-model', label: 'Large', note: 'slower, for drafting', authorization: `Bearer ${FILE_KEY}` },
				{ id: 'example/small-model', label: 'Small', note: 'fast' },
			],
			features: { 'recommendation-draft': false, 'scanner-prose-draft': true, 'summary-draft': true },
		};
		{
			// The key held was entered for the imported service's origin, so it stays in use.
			const panel = await bootCoachPanel({ coach: false, aiConfigExtra: { keyOrigin: 'https://models.example.test' } });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			const importButton = panel.doc.getElementById('ai-import-btn');
			check(!!importButton && !importButton.classList.contains('btn-primary')
				&& panel.doc.getElementById('ai-import-input').getAttribute('accept') === '.json',
				'the AI settings offer the import as a quiet action over a JSON file input');
			const hint = panel.doc.getElementById('ai-model-hint');
			const filter = panel.doc.getElementById('ai-model-filter');
			const input = panel.doc.getElementById('ai-model');
			const model = () => aiModelPicker(panel.doc, panel.win, 'ai-model');
			check(filter.hidden === true && hint.hidden && input.placeholder === panel.text('ai.panel.model.hint')
				&& filter.getAttribute('aria-describedby') === 'ai-model-hint ai-model-count',
				'with no list the model field is the text input with an example inside it');
			check(!!panel.doc.getElementById('ai-key-hint') && panel.doc.getElementById('ai-key').getAttribute('aria-describedby') === 'ai-key-hint',
				'the key field is described by the line that says where the key comes from');
			const before = JSON.stringify(panel.local.aiConfig);
			const switchesBefore = Array.from(panel.doc.querySelectorAll('#ai-feature-list .ai-feature-toggle')).map(box => box.checked).join();
			await chooseAiFile(panel, JSON.stringify(settingsFile));
			check(panel.doc.getElementById('ai-base-url').value === 'https://models.example.test/v1', 'the import fills in the service address');
			model().openFold();
			check(filter.hidden === false && input.value === 'example/large-model' && input.hidden === true
				&& JSON.stringify(model().checked()) === JSON.stringify(['example/large-model'])
				&& model().names().join('|') === 'Large|Small'
				&& /^example\/large-model\W+slower, for drafting$/.test(model().meta('example/large-model'))
				&& /^example\/small-model\W+fast$/.test(model().meta('example/small-model')),
				`the model field becomes a list showing each model's label, its id and its note, with the imported model chosen (${model().names().join('|')} / ${model().meta('example/large-model')})`);
			model().type('SMALL');
			check(JSON.stringify(model().values().slice(0, 1)) === JSON.stringify(['example/small-model']) && !model().values().includes('example/large-model'),
				'the filter reads a model\'s label as well as its id');
			model().type('');
			check(hint.textContent === panel.text('ai.panel.model.filterHint'), 'the hint then says how to enter a model that is not listed');
			check(Array.from(panel.doc.querySelectorAll('#ai-feature-list .ai-feature-toggle')).map(box => box.checked).join() === switchesBefore,
				'the import turns no feature on or off, whatever switches the file carries');
			const parts = `${panel.text('ai.panel.import.address')}, ${panel.text('ai.panel.import.model')}`;
			check(panel.doc.getElementById('ai-status').textContent === panel.text('ai.panel.import.done', {
				parts: panel.text('ai.panel.import.and', { first: parts, last: panel.text('ai.panel.import.models', { count: 2 }) }),
				key: panel.text('ai.panel.import.keyIgnored'),
				next: panel.text('ai.panel.import.nextSave'),
			}), `the status line names what was imported, says the key in the file was not, and names the next step (${panel.doc.getElementById('ai-status').textContent})`);
			check(panel.doc.activeElement === panel.doc.getElementById('ai-save-btn'), 'focus moves to Save AI settings, the next step');
			check(JSON.stringify(panel.local.aiConfig) === before, 'nothing is stored until Save AI settings');
			check(panel.doc.getElementById('ai-key').value === '' && !JSON.stringify(panel.local).includes(FILE_KEY),
				'the key in the file reaches neither the key field nor storage');

			// A feature's own model: the same list, and any name through its filter.
			const ownPicker = () => aiModelPicker(panel.doc, panel.win, 'ai-feature-model-scanner-prose-draft');
			const own = () => panel.doc.getElementById('ai-feature-model-scanner-prose-draft');
			{
				const disclosure = own().closest('details.ai-feature-model-disclosure');
				openDisclosure(panel.win, disclosure.closest('details.settings-group'));
				openDisclosure(panel.win, disclosure);
			}
			check(own().type === 'hidden'
				&& JSON.stringify(ownPicker().values()) === JSON.stringify(['', 'example/large-model', 'example/small-model']),
				'a feature\'s own model offers the text model, then the list');
			ownPicker().type('example/own-model');
			check(ownPicker().names().includes(panel.text('ai.panel.model.useTyped', { name: 'example/own-model' })),
				'a name the list does not hold is offered as itself');
			ownPicker().choose('example/own-model');
			panel.doc.getElementById('ai-feature-model-recommendation-draft').value = 'example/small-model';
			panel.press(panel.doc.getElementById('ai-save-btn'));
			await wait();
			const saved = panel.local.aiConfig;
			check(saved.baseUrl === 'https://models.example.test/v1' && saved.model === 'example/large-model'
				&& saved.modelsService === 'https://models.example.test/v1'
				&& JSON.stringify(saved.models) === JSON.stringify([
					{ id: 'example/large-model', label: 'Large', note: 'slower, for drafting', vision: false },
					{ id: 'example/small-model', label: 'Small', note: 'fast', vision: false },
				]),
				`Save AI settings stores the labelled list with the address it belongs to (${JSON.stringify(saved.models)})`);
			check(!JSON.stringify(panel.local).includes(FILE_KEY) && saved.apiKey === KEY, 'and the key stored is still the auditor\'s own');
			check(JSON.stringify(saved.featureModels) === JSON.stringify({ 'recommendation-draft': 'example/small-model', 'scanner-prose-draft': 'example/own-model' })
				&& JSON.stringify(saved.typedFeatureModels) === JSON.stringify(['scanner-prose-draft']),
				`a name typed into the filter and chosen is stored for its feature and remembered as typed (${JSON.stringify(saved.typedFeatureModels)})`);
			check(own().value === 'example/own-model' && own().dataset.typed === 'true',
				'the settings then keep the typed name chosen as itself');
			const sendModel = (featureId, config) => FettleAiShared.modelFor(featureId, {
				model: config.model,
				featureModels: config.featureModels,
				models: ScannerAiShared.offeredModelsFor(config, panel.local.aiModels, config.baseUrl),
			});
			check(sendModel('scanner-prose-draft', saved) === 'example/own-model' && sendModel('recommendation-draft', saved) === 'example/small-model',
				'a request for either feature goes to its own model');
			const withdrawn = Object.assign({}, saved, { featureModels: { 'recommendation-draft': 'example/withdrawn-model', 'scanner-prose-draft': 'example/own-model' } });
			check(sendModel('recommendation-draft', withdrawn) === 'example/large-model' && sendModel('scanner-prose-draft', withdrawn) === 'example/own-model',
				'a choice the list no longer holds goes to the text model when a request is sent, and a typed name does not');
			// Changing the address leaves the list behind.
			panel.doc.getElementById('ai-base-url').value = 'https://elsewhere.example.test/v1';
			panel.doc.getElementById('ai-key').value = KEY;
			panel.press(panel.doc.getElementById('ai-save-btn'));
			await wait();
			check(panel.local.aiConfig.baseUrl === 'https://elsewhere.example.test/v1'
				&& !('models' in panel.local.aiConfig) && !('modelsService' in panel.local.aiConfig),
				'a list is not kept for an address it did not come with');
		}
		// A file with no key, read by an auditor with no key yet.
		{
			const panel = await bootCoachPanel({ coach: false, withKey: false });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			await chooseAiFile(panel, JSON.stringify({ baseUrl: 'https://models.example.test/v1', models: ['example/large-model'] }));
			check(panel.doc.getElementById('ai-status').textContent === panel.text('ai.panel.import.done', {
				parts: panel.text('ai.panel.import.and', { first: panel.text('ai.panel.import.address'), last: panel.text('ai.panel.import.models', { count: 1 }) }),
				key: panel.text('ai.panel.import.keyNone'),
				next: panel.text('ai.panel.import.nextEnterKey'),
			}) && panel.doc.activeElement === panel.doc.getElementById('ai-key'),
				`with no key set the status line says to enter one by hand, and focus moves to the key field (${panel.doc.getElementById('ai-status').textContent})`);
			await chooseAiFile(panel, '{ not json');
			check(panel.doc.getElementById('ai-status').textContent === panel.text('ai.panel.import.unreadable')
				&& panel.doc.getElementById('ai-status').classList.contains('is-error'),
				'a file that is not JSON is refused with what to do');
			await chooseAiFile(panel, JSON.stringify({ apiKey: FILE_KEY, baseUrl: 'https://models.example.test/v1'.replace('://', `://${['user', FILE_KEY].join(':')}@`) }));
			check(panel.doc.getElementById('ai-status').textContent === panel.text('ai.panel.import.refused')
				&& panel.doc.getElementById('ai-base-url').value === 'https://models.example.test/v1'
				&& !JSON.stringify(panel.local).includes(FILE_KEY),
				'a file with nothing importable, or an address carrying a credential, changes nothing');
		}
		// The list the service gives is kept where the worker reads it.
		{
			const answer = payload => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, body: null, text: () => Promise.resolve(JSON.stringify(payload)) });
			const panel = await bootCoachPanel({ coach: false, fetchStub: () => answer({ data: [{ id: 'example/large-model' }, { id: 'example/small-model' }] }) });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait(80);
			check(JSON.stringify(panel.local.aiModels) === JSON.stringify({ service: 'https://ai.example.test/api/v1', models: ['example/large-model', 'example/small-model'] }),
				`the list the service gives is stored with its address under its own key (${JSON.stringify(panel.local.aiModels)})`);
			const config = Object.assign({}, panel.local.aiConfig, { featureModels: { 'recommendation-draft': 'example/withdrawn-model' } });
			check(FettleAiShared.modelFor('recommendation-draft', { model: config.model, featureModels: config.featureModels, models: ScannerAiShared.offeredModelsFor(config, panel.local.aiModels, config.baseUrl) }) === 'example-text-model',
				'so a feature\'s own model the service has dropped goes to the text model when a request is sent');
			check(panel.doc.getElementById('ai-model-hint').textContent === panel.text('ai.panel.model.filterHint'),
				'and the model list carries its hint');
		}

		/* Writing help: what it does and the style it drafts in. The mode is
		   a group of option cards and is saved the moment it changes; the
		   style is a file imported into this browser and removed again, both
		   saved at once, and Save AI settings keeps them. */
		const chooseStyleFile = async (panel, text) => {
			const input = panel.doc.getElementById('ai-writing-style-input');
			Object.defineProperty(input, 'files', { value: [new panel.win.File([text], 'house-style.json', { type: 'application/json' })], configurable: true });
			input.dispatchEvent(new panel.win.Event('change', { bubbles: true }));
			await wait(60);
		};
		const HOUSE_STYLE_TEXT = fs.readFileSync(path.join(ROOT, '..', 'tests', 'fixtures', 'org-style-invented.json'), 'utf8');
		{
			const panel = await bootCoachPanel({ coach: false });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			const writing = panel.doc.querySelector('#ai-feature-list .ai-family[data-family="writing"]');
			const group = writing && writing.querySelector('fieldset.ai-writing-mode');
			const radios = group ? Array.from(group.querySelectorAll('input[type="radio"][name="ai-writing-mode"]')) : [];
			check(!!group && group.querySelector('legend').textContent === panel.text('ai.panel.writingMode.legend')
				&& radios.map(radio => radio.value).join('|') === 'house-style|proofread'
				&& radios.every(radio => radio.closest('label.option-card') && radio.closest('.option-stack'))
				&& radios[0].checked === true,
				'Writing help offers what it does as option cards, House style chosen until the auditor changes it');
			check(radios.length === 2
				&& radios[0].closest('label').querySelector('.option-card-name').textContent === panel.text('ai.panel.writingMode.houseStyle')
				&& radios[1].closest('label').querySelector('.option-card-note').textContent === panel.text('ai.panel.writingMode.proofreadHint'),
				'each mode names itself and says what happens under it');
			check(panel.doc.getElementById('ai-writing-style-state').textContent === panel.text('ai.panel.writingStyle.statusNeutral')
				&& panel.doc.getElementById('ai-writing-style-import-btn').textContent === panel.text('ai.panel.writingStyle.import')
				&& panel.doc.getElementById('ai-writing-style-remove-btn').hidden === true,
				'with no style imported the panel says drafts use the neutral style, offers the import and no removal');

			radios[1].checked = true;
			radios[1].dispatchEvent(new panel.win.Event('change', { bubbles: true }));
			await wait();
			check(panel.local.aiConfig.writingMode === 'proofread'
				&& panel.doc.getElementById('ai-writing-mode-state').textContent === panel.text('ai.panel.writingMode.changedProofread'),
				'choosing Proofread only is saved at once and the line says what happens now');
			radios[0].checked = true;
			radios[0].dispatchEvent(new panel.win.Event('change', { bubbles: true }));
			await wait();
			check(!('writingMode' in panel.local.aiConfig)
				&& panel.doc.getElementById('ai-writing-mode-state').textContent === panel.text('ai.panel.writingMode.changedHouseStyle'),
				'going back to House style stores no mode at all');

			await chooseStyleFile(panel, '{ not json');
			check(panel.doc.getElementById('ai-writing-style-state').textContent === panel.text('ai.panel.writingStyle.notJson')
				&& !('styleDocument' in panel.local.aiConfig),
				'a style file that is not JSON is refused and nothing is stored');
			await chooseStyleFile(panel, JSON.stringify({ schema: 'not-a-style' }));
			check(panel.doc.getElementById('ai-writing-style-state').textContent.startsWith(panel.text('ai.panel.writingStyle.invalid', { errors: '' }).split(':')[0])
				&& !('styleDocument' in panel.local.aiConfig),
				`a file that is not a valid writing style says what is wrong and stores nothing (${panel.doc.getElementById('ai-writing-style-state').textContent})`);
			await chooseStyleFile(panel, HOUSE_STYLE_TEXT);
			check(!!panel.local.aiConfig.styleDocument
				&& panel.doc.getElementById('ai-writing-style-state').textContent === panel.text('ai.panel.writingStyle.imported', { name: 'Example organisation style' })
				&& panel.doc.getElementById('ai-writing-style-remove-btn').hidden === false,
				'a valid style is saved in this browser at once, named on the line, and can be removed');

			panel.doc.getElementById('ai-base-url').value = 'https://ai.example.test/api/v2';
			radios[1].checked = true;
			radios[1].dispatchEvent(new panel.win.Event('change', { bubbles: true }));
			await wait();
			panel.press(panel.doc.getElementById('ai-save-btn'));
			await wait();
			check(panel.local.aiConfig.baseUrl === 'https://ai.example.test/api/v2' && panel.local.aiConfig.writingMode === 'proofread'
				&& !!panel.local.aiConfig.styleDocument,
				'Save AI settings keeps the mode and the imported style beside the rest');
			check(panel.doc.getElementById('ai-writing-style-state').textContent === panel.text('ai.panel.writingStyle.statusImported', { name: 'Example organisation style' }),
				'after a save the line names the imported style');

			panel.press(panel.doc.getElementById('ai-writing-style-remove-btn'));
			await wait();
			check(!('styleDocument' in panel.local.aiConfig) && panel.local.aiConfig.writingMode === 'proofread'
				&& panel.doc.getElementById('ai-writing-style-state').textContent === panel.text('ai.panel.writingStyle.removed')
				&& panel.doc.getElementById('ai-writing-style-remove-btn').hidden === true
				&& panel.doc.activeElement === panel.doc.getElementById('ai-writing-style-import-btn'),
				'removing the style keeps the mode, says drafts follow the neutral style and moves focus to Import');
		}
		// A writing change made elsewhere redraws only the writing controls,
		// so wording typed into the form and not yet saved stays; any other
		// change draws the settings again from what is stored.
		{
			const panel = await bootCoachPanel({ coach: false });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			panel.doc.getElementById('ai-base-url').value = 'https://typed.example.test/v1';
			panel.storageChange('aiConfig', Object.assign({}, panel.local.aiConfig, { writingMode: 'proofread' }));
			await wait();
			check(panel.doc.getElementById('ai-writing-mode-proofread').checked === true
				&& panel.doc.getElementById('ai-base-url').value === 'https://typed.example.test/v1',
				'a mode chosen elsewhere is shown without losing what was typed and not saved');
			panel.storageChange('aiConfig', Object.assign({}, panel.local.aiConfig, { baseUrl: 'https://elsewhere.example.test/v1' }));
			await wait();
			check(panel.doc.getElementById('ai-base-url').value === 'https://elsewhere.example.test/v1',
				'a change to anything else draws the settings again');
		}
		// Under Proofread only no drafting trigger is offered.
		{
			const panel = await bootCoachPanel({ coach: false, aiConfigExtra: { writingMode: 'proofread' } });
			check(!panel.writingTrigger(), 'under Proofread only the panel offers no recommendation draft');
		}
		// A settings file naming the mode chooses it in the form; Save keeps it.
		{
			// The key held was entered for the imported service's origin, so it stays in use.
			const panel = await bootCoachPanel({ coach: false, aiConfigExtra: { keyOrigin: 'https://models.example.test' } });
			panel.press(panel.doc.getElementById('settings-btn'));
			await wait();
			await chooseAiFile(panel, JSON.stringify({ baseUrl: 'https://models.example.test/v1', writingMode: 'proofread' }));
			check(panel.doc.getElementById('ai-writing-mode-proofread').checked === true && !('writingMode' in panel.local.aiConfig)
				&& panel.doc.getElementById('ai-status').textContent.includes(panel.text('ai.panel.import.writingMode')),
				'an imported settings file chooses the mode it names and says so, storing nothing yet');
			panel.press(panel.doc.getElementById('ai-save-btn'));
			await wait();
			check(panel.local.aiConfig.writingMode === 'proofread', 'Save AI settings then stores the imported mode');
		}
	}

	// ---- One Clear page overlay control ----
	// The header carries the only Clear page overlay control. It shows while
	// anything the Scanner drew is on the page and no recording runs, clears
	// all of it in one click, and hands focus to a visible control when it
	// hides.
	{
		const clearBtn = document.getElementById('clear-overlay-btn');
		const overlayStatus = document.getElementById('overlay-status');
		const viewTab = () => document.querySelector('.view-tab[aria-selected="true"]');
		const clickClear = async () => {
			const more = document.getElementById('header-more-btn');
			if (more.getAttribute('aria-expanded') !== 'true') click(more);
			clearBtn.focus();
			click(clearBtn);
			await tick(); await tick();
		};
		check(!!clearBtn && !!clearBtn.closest('header.panel-header .panel-header-row')
			&& !clearBtn.closest('.panel-header-views'),
			'Clear page overlay sits in the header, outside both views');
		check(document.querySelectorAll('#clear-overlay-btn, [data-helper-act="helper-clear"]').length === 1
			&& ![...document.querySelectorAll('button')].some(b => b !== clearBtn && b.textContent.trim() === 'Clear page overlay'),
			'the panel offers one Clear page overlay control and no helper card carries its own');
		stubOverlayStatus = { ok: true, drawn: false };
		tabActivatedListeners.forEach(fn => fn({ tabId: 1 }));
		await tick(); await tick();
		check(clearBtn.hidden, 'with nothing drawn on the page the control is hidden');

		click(document.querySelector('button[data-act="highlight-occurrence"]'));
		await tick(); await tick();
		check(!clearBtn.hidden, 'highlighting a finding\'s element shows the control');

		stubOverlayDraws = true;
		click(document.querySelector('.helper-card[data-helper-id="structure"] [data-helper-act="structure-overlay"]'));
		await tick(); await tick();
		check(document.querySelector('.helper-card[data-helper-id="structure"] [data-role="helper-status"]').textContent.includes(copyText('overlay.clearHint')),
			'the structure card\'s status points to the one control after drawing labels');
		click(document.querySelector('.helper-card[data-helper-id="textSpacing"] [data-helper-act="spacing-apply"]'));
		await tick(); await tick();
		const spacingResults = () => document.querySelector('.helper-card[data-helper-id="textSpacing"] [data-role="helper-results"]').textContent;
		check(!clearBtn.hidden && /are applied/.test(spacingResults()),
			'labels and spacing overrides are on the page with the control shown');

		// The control that drew sits in a closed list, so focus goes to the
		// current view tab.
		const sentBefore = sentMessages.length;
		await clickClear();
		const sentNow = sentMessages.slice(sentBefore);
		check(sentNow.filter(m => m && m.type === 'scanner:clear-page-overlay').length === 1, 'one click asks the page to clear everything once');
		check(clearBtn.hidden, 'the control hides once the page is clear');
		check(!/are applied/.test(spacingResults()), 'the text-spacing card no longer claims its overrides are on');
		check(overlayStatus.textContent === copyText('overlay.cleared'), 'the clear is announced once, in the header');
		check(document.activeElement === viewTab(), 'with the drawing control out of view, focus moves to the current view tab');

		// Drawn from a control on screen: focus goes back to it.
		const contrastBtn = document.querySelector('#review-list [data-finding-id="nr-contrast"] button[data-act="open-eyedropper"]');
		click(contrastBtn);
		await tick(); await tick();
		click(document.getElementById('tool-view-back'));
		await tick(); await tick();
		// Another control that draws, opened from Find into the tool view.
		click(document.getElementById('find-btn'));
		await tick();
		const toolFind = document.getElementById('find-input');
		toolFind.value = window.ScannerHelpers.helperById('structure').title;
		toolFind.dispatchEvent(new window.Event('input', { bubbles: true }));
		await tick();
		const toolOption = Array.from(document.querySelectorAll('#find-results [role="option"]'))
			.find(item => item.textContent.includes(window.ScannerHelpers.helperById('structure').title));
		if (toolOption) click(toolOption);
		await tick(); await tick();
		const drawToggle = document.querySelector('#tool-view-host [data-helper-act="structure-overlay"]');
		check(!!drawToggle && !drawToggle.closest('[hidden]'), 'the structure overlay control is on screen in the tool view');
		drawToggle.focus();
		click(drawToggle);
		await tick(); await tick();
		check(!clearBtn.hidden, 'drawing labels shows the control');
		await clickClear();
		check(clearBtn.hidden, 'the clear hides the control');
		check(document.activeElement === drawToggle, 'focus returns to the control that drew the overlay');
		click(document.getElementById('tool-view-back'));
		await tick(); await tick();

		// Clearing stops a recording, so the control waits for Stop.
		click(document.querySelector('.helper-card[data-helper-id="tabStops"] [data-helper-act="tab-start"]'));
		await tick(); await tick();
		check(clearBtn.hidden, 'the control stays hidden while a tab-stop recording runs');
		stubTabStopsResponse = [];
		click(document.querySelector('.helper-card[data-helper-id="tabStops"] [data-helper-act="tab-stop"]'));
		await tick(); await tick();
		check(!clearBtn.hidden, 'the control appears once the recording stops and its marks stay on the page');
		await clickClear();

		// After a tab change, a navigation or a walker move the page's own
		// answer decides.
		stubOverlayStatus = { ok: true, drawn: true };
		tabActivatedListeners.forEach(fn => fn({ tabId: 2 }));
		await tick(); await tick();
		check(!clearBtn.hidden, 'a page that still has an overlay drawn shows the control after a tab change');
		stubOverlayStatus = { ok: true, drawn: false };
		tabActivatedListeners.forEach(fn => fn({ tabId: 3 }));
		await tick(); await tick();
		check(clearBtn.hidden, 'a page with nothing drawn hides it again');
		// A walker move from the on-page card writes where it landed.
		stubOverlayStatus = { ok: true, drawn: true };
		const movedGuided = Object.assign({}, storageData.session.guided || {}, { elementCursor: { questionId: 'q-p1-alttext-exists', typeId: 'images', index: 0 } });
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'walker-moved', guided: movedGuided }) } }, 'local'));
		await tick(); await tick();
		check(!clearBtn.hidden, 'a walker move made on the page shows the control once the page reports its outline');
		await clickClear();
		stubOverlayDraws = false;
		stubOverlayStatus = { ok: false, error: 'stubbed' };
	}

	/* The assistive-technology stage has one must-read callout above the
	   step: the order – collect the announcement preview, then turn on
	   AT-safe mode – with its two controls in that order, and what AT-safe
	   mode does to announcements. The collected lists follow the question
	   behind one disclosure, open on the stage's first check and one closed
	   line on the rest. */
	{
		const showStep = async (index, rev) => {
			storageData.session.guided.planIndex = index;
			storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev }) } }, 'local'));
			await tick(); await tick();
		};
		click(document.getElementById('view-tab-guided'));
		await tick(); await tick();
		const savedIndex = storageData.session.guided.planIndex;
		const plan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const atChecks = plan.map((step, index) => ({ step, index })).filter(({ step }) => step.kind === 'check' && step.stageId === 'at');
		check(atChecks.length >= 2, 'the plan has at least two assistive-technology checks');
		await showStep(atChecks[0].index, 'at-first');
		const callout = document.getElementById('guided-atsafe');
		const card = document.getElementById('guided-stage-card');
		check(!callout.hidden, 'the assistive-technology check shows its callout');
		check(!!(callout.compareDocumentPosition(card) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the callout sits above the step it governs');
		const calloutButtons = Array.from(callout.querySelectorAll('button'));
		check(calloutButtons.length === 2 && calloutButtons[0].matches('[data-guided-at-collect]') && calloutButtons[1].matches('[data-guided-atsafe="on"]'),
			'the callout offers Collect, then Turn on AT-safe mode, in that order');
		check(callout.textContent.includes(copyText('guided.atPrep.order')), 'the callout names the order');
		check(callout.textContent.includes(copyText('guided.atPrep.safeEffect')), 'the callout says AT-safe mode makes announcements quiet');
		check(!card.querySelector('[data-guided-at-collect]') && !card.querySelector('.guided-at-prep'), 'the step draws no second preparation block');
		check(!card.querySelector('details.guided-at-lists'), 'nothing is collected yet, so the step shows no lists');

		stubAnnounceCollect = {
			ok: true, total: 2, truncated: false,
			controls: [
				{ role: 'button', name: 'Send', visibleText: 'Send', states: [], selector: '#send' },
				{ role: 'link', name: 'Home page', visibleText: 'Home', states: [], selector: '#home' },
			],
		};
		calloutButtons[0].focus();
		click(calloutButtons[0]);
		await tick(); await tick();
		const lists = card.querySelector('details.guided-at-lists');
		check(!!lists, 'a collected preview shows its lists on the check');
		const question = card.querySelector('.guided-question');
		check(!!lists && !!question && !!(question.compareDocumentPosition(lists) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'the lists follow the question');
		check(!!lists && lists.open, 'the lists open on the stage’s first check');
		check(!!lists && lists.querySelectorAll('ol.guided-at-list > li').length === 2 && lists.querySelectorAll('ul.guided-at-list > li').length === 2,
			'one disclosure holds both the announcements and the speakable names');
		check(!!lists && !lists.querySelector('details'), 'the lists sit behind one disclosure, not one each');
		check(document.activeElement === callout.querySelector('button[data-guided-atsafe="on"]'), 'after collecting, focus goes to Turn on AT-safe mode');
		check(callout.querySelector('button[data-guided-at-collect]').textContent === copyText('guided.atPrep.collectAgain'), 'the collect is relabelled once a preview is held');
		checkDisclosureDepth('the first assistive-technology check with a preview collected');

		await showStep(atChecks[1].index, 'at-second');
		const laterLists = card.querySelector('details.guided-at-lists');
		check(!!laterLists && !laterLists.open, 'a later assistive-technology check shows the lists as one closed line');
		checkDisclosureDepth('a later assistive-technology check with a preview collected');

		// With an answer already chosen, turning AT-safe mode on lands on it.
		const laterId = atChecks[1].step.questionId;
		const laterAnswerWas = storageData.session.guided.answers[laterId];
		storageData.session.guided.answers[laterId] = { answer: 'na' };
		await showStep(atChecks[1].index, 'at-second-answered');
		click(callout.querySelector('button[data-guided-atsafe="on"]'));
		await tick(); await tick();
		check(storageData.session.guided.atSafe === true, 'Turn on AT-safe mode turns it on');
		const focused = document.activeElement;
		check(!!focused && focused.matches(`#guided-stage-card input[data-guided-radio="${laterId}"][value="na"]`), 'turning AT-safe mode on moves focus to the check’s chosen answer');
		check(!callout.querySelector('[data-guided-at-collect]'), 'with AT-safe mode on the callout offers no collect');
		// Off a step outside the stage the callout empties, so focus goes to
		// the step rather than the page body.
		const otherCheck = plan.findIndex(step => step.kind === 'check' && step.stageId !== 'at');
		await showStep(otherCheck, 'at-safe-elsewhere');
		click(callout.querySelector('button[data-guided-atsafe="off"]'));
		await tick(); await tick();
		check(storageData.session.guided.atSafe === false, 'Turn off AT-safe mode turns it off');
		check(callout.hidden && document.activeElement === card.querySelector('.guided-step'), 'turning AT-safe mode off outside the stage moves focus to the step');
		if (laterAnswerWas) storageData.session.guided.answers[laterId] = laterAnswerWas;
		else delete storageData.session.guided.answers[laterId];
		stubAnnounceCollect = { ok: false, error: 'stubbed' };
		await showStep(savedIndex, 'at-restored');
	}

	/* A stage review folds each resolved check to one line naming its
	   answer, with Change answer to reopen it; unanswered checks, checks with
	   an undecided suggested item and failing checks with nothing recorded
	   stay open. A check answered on the review stays open for the visit and
	   folds on the next one. */
	{
		const showStep = async (index, rev) => {
			storageData.session.guided.planIndex = index;
			storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev }) } }, 'local'));
			await tick(); await tick();
		};
		const advanceBox = document.getElementById('set-answer-advance');
		const advanceWas = advanceBox.checked;
		if (!advanceBox.checked) { advanceBox.checked = true; change(advanceBox); await tick(); }
		click(document.getElementById('view-tab-guided'));
		await tick(); await tick();
		const savedIndex = storageData.session.guided.planIndex;
		const savedAnswers = JSON.parse(JSON.stringify(storageData.session.guided.answers || {}));
		const plan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const reviewIdx = plan.findIndex(step => step.kind === 'stage-review' && step.stageId === 'keyboard');
		const ids = window.eval(`ScannerGuided.stageQuestionIds('keyboard', ${JSON.stringify(storageData.session.guided)}, ${JSON.stringify(storageData.session)})`);
		// Start from no answers on this stage, so every check is open.
		ids.forEach(id => { delete storageData.session.guided.answers[id]; });
		await showStep(reviewIdx, 'fold-empty');
		const card = document.getElementById('guided-stage-card');
		check(!card.querySelector('.guided-folded'), 'a review with nothing answered folds nothing');
		// Checks with an undecided suggested item stay open whatever they hold.
		const pendingIds = ids.filter(id => !!card.querySelector(`.guided-manual-checks[data-guided-checks-for="${id}"]`));
		const plainIds = ids.filter(id => !pendingIds.includes(id) && !window.eval(`ScannerGuided.questionById(${JSON.stringify(id)}).config.subQuestion`));
		check(pendingIds.length >= 1 && plainIds.length >= 3, `the keyboard review has a check with a suggested item and three without (${pendingIds.length}, ${plainIds.length})`);
		// The arrowed check offers all four answers.
		const naIds = plainIds.filter(id => window.eval(`ScannerGuided.questionById(${JSON.stringify(id)}).config.isNaAllowed`) !== false);
		const [answeredId, nextId] = plainIds.filter(id => id !== naIds[0]);
		const openId = naIds[0];
		storageData.session.guided.answers[answeredId] = { answer: 'yes' };
		storageData.session.guided.answers[pendingIds[0]] = { answer: 'yes' };
		await showStep(reviewIdx, 'fold-one');
		const folded = card.querySelector(`.guided-folded[data-guided-folded="${answeredId}"]`);
		check(!!folded, 'an answered check folds to one row');
		check(!!folded && folded.textContent.includes(copyText('guided.record.answered', { answer: copyText('answer.yes') })), 'the folded row names the answer it holds');
		check(!card.querySelector(`input[data-guided-radio="${answeredId}"]`), 'a folded check draws no answers');
		check(!!card.querySelector(`input[data-guided-radio="${openId}"]`), 'an unanswered check stays open');
		check(!!card.querySelector(`input[data-guided-radio="${pendingIds[0]}"]`) && !card.querySelector(`.guided-folded[data-guided-folded="${pendingIds[0]}"]`),
			'an answered check with an undecided suggested item stays open');
		checkDisclosureDepth('a stage review with a folded check');

		const change1 = folded && folded.querySelector('button[data-guided-change-answer]');
		check(!!change1, 'the folded row offers Change answer');
		check(!!change1 && change1.getAttribute('aria-describedby') === `guided-folded-line-${answeredId}`
			&& !!document.getElementById(`guided-folded-line-${answeredId}`), 'Change answer is described by its folded line');
		click(change1);
		await tick();
		const reopened = card.querySelector(`input[data-guided-radio="${answeredId}"][value="yes"]`);
		check(!!reopened && !card.querySelector(`.guided-folded[data-guided-folded="${answeredId}"]`), 'Change answer reopens the check');
		check(document.activeElement === reopened, 'Change answer moves focus to the check’s chosen answer');
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'fold-redraw' }) } }, 'local'));
		await tick(); await tick();
		check(!!card.querySelector(`input[data-guided-radio="${answeredId}"]`), 'a reopened check stays open through a redraw of the step');
		checkDisclosureDepth('a stage review with a reopened check');


		// Arrowing through a check's answers changes the answer at every step:
		// the check stays open with focus in its answers all the way through.
		const arrowed = [];
		for (const value of ['yes', 'no', 'na', 'untested']) {
			const radio = card.querySelector(`input[data-guided-radio="${openId}"][value="${value}"]`);
			if (!radio) { arrowed.push(`${value}: gone`); continue; }
			radio.focus();
			radio.checked = true;
			change(radio);
			await tick();
			const active = document.activeElement;
			if (!(active && active.matches(`input[data-guided-radio="${openId}"]`))) arrowed.push(`${value}: focus left`);
		}
		check(arrowed.length === 0 && !card.querySelector(`.guided-folded[data-guided-folded="${openId}"]`),
			`arrowing Yes, No, N/A and Could not test keeps the check open with focus in its answers${arrowed.length ? ` – ${arrowed.join(', ')}` : ''}`);
		// A passing answer given on the review keeps the check open too.
		const nextYes = card.querySelector(`input[data-guided-radio="${nextId}"][value="yes"]`);
		nextYes.focus();
		nextYes.checked = true;
		change(nextYes);
		await tick();
		check(!card.querySelector(`.guided-folded[data-guided-folded="${nextId}"]`) && document.activeElement === nextYes,
			'a passing answer given on the review keeps its check open, with focus where it was');
		// It folds on the next visit.
		await showStep(reviewIdx === 0 ? 1 : 0, 'fold-away');
		await showStep(reviewIdx, 'fold-back');
		const nowFolded = card.querySelector(`.guided-folded[data-guided-folded="${nextId}"]`);
		check(!!nowFolded && nowFolded.textContent.includes(copyText('guided.record.answered', { answer: copyText('answer.yes') })), 'a check answered on a visit folds on the next, naming the answer');

		// A failing answer with no wording and no screenshot stays open; with
		// wording of the auditor's own it folds.
		const failOn = window.eval(`ScannerGuided.questionById(${JSON.stringify(openId)}).config.failOn`);
		storageData.session.guided.answers[openId] = { answer: failOn };
		await showStep(reviewIdx === 0 ? 1 : 0, 'gap-away');
		await showStep(reviewIdx, 'gap-back');
		check(!!card.querySelector(`input[data-guided-radio="${openId}"]`), 'a failing answer with nothing recorded stays open');
		storageData.session.guided.answers[openId] = { answer: failOn, reportText: 'The focus order skips the menu.', reportTextProvenance: { source: 'tester' } };
		await showStep(reviewIdx === 0 ? 1 : 0, 'gap-away-2');
		await showStep(reviewIdx, 'gap-filled');
		check(!!card.querySelector(`.guided-folded[data-guided-folded="${openId}"]`), 'a failing answer with its own wording folds');

		// A redraw from elsewhere that folds the check holding focus moves
		// focus to its Change answer.
		const heldId = plainIds.find(id => ![answeredId, nextId, openId].includes(id));
		const heldRadio = heldId && card.querySelector(`input[data-guided-radio="${heldId}"][value="yes"]`);
		if (heldRadio) {
			heldRadio.focus();
			storageData.session.guided.answers[heldId] = { answer: 'yes' };
			storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'fold-elsewhere' }) } }, 'local'));
			await tick(); await tick();
			const heldChange = card.querySelector(`button[data-guided-change-answer="${heldId}"]`);
			check(!!heldChange && document.activeElement === heldChange, 'a redraw that folds the focused check moves focus to its Change answer');
		} else {
			check(false, 'the review has a fourth open check to hold focus');
		}

		storageData.session.guided.answers = savedAnswers;
		await showStep(savedIndex, 'fold-done');
		if (!advanceWas) { advanceBox.checked = false; change(advanceBox); await tick(); }
	}

	/* At most two levels of disclosure, measured on the panel as it renders:
	   the scan results and the review queue, every helper in the tool view,
	   every step of the walkthrough and every Settings page. */
	{
		click(document.getElementById('view-tab-scanning'));
		await tick(); await tick();
		const resultsList = document.getElementById('results-list');
		const reviewList = document.getElementById('review-list');
		check(!!resultsList.querySelector('details.criterion-group .finding-card, details.criterion-group [data-finding-id]'),
			'the depth check reads scan results drawn inside their criterion groups');
		check(!!reviewList.querySelector('details.criterion-group [data-finding-id], details.review-compact [data-finding-id]'),
			'the depth check reads a review queue with its cards drawn');
		checkDisclosureDepth('the scan results', resultsList);
		checkDisclosureDepth('the review queue', reviewList);
		checkDisclosureDepth('the Scanning view after a scan');

		for (const helperId of window.ScannerHelpers.HELPER_ORDER) {
			const title = window.ScannerHelpers.helperById(helperId).title;
			click(document.getElementById('find-btn'));
			await tick();
			const findInput = document.getElementById('find-input');
			findInput.value = title;
			findInput.dispatchEvent(new window.Event('input', { bubbles: true }));
			await tick();
			const option = Array.from(document.querySelectorAll('#find-results [role="option"]'))
				.find(item => item.textContent.includes(title));
			if (option) click(option);
			await tick(); await tick();
			const host = document.getElementById('tool-view-host');
			const opened = !document.getElementById('tool-view').hidden && !!host.querySelector(`.helper-card[data-helper-id="${helperId}"]`);
			check(opened, `Find opens the ${helperId} helper in the tool view`);
			if (opened) checkDisclosureDepth(`the ${helperId} helper in the tool view`);
			click(document.getElementById('tool-view-back'));
			await tick(); await tick();
		}

		click(document.getElementById('view-tab-guided'));
		await tick(); await tick();
		const savedIndex = storageData.session.guided.planIndex;
		const plan = window.eval('ScannerGuided.buildGuidedPlan(' + JSON.stringify(storageData.session) + ')');
		const kinds = new Set();
		const toolsInStep = new Set();
		for (let index = 0; index < plan.length; index += 1) {
			storageData.session.guided.planIndex = index;
			storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: `depth-${index}` }) } }, 'local'));
			await tick(); await tick();
			kinds.add(plan[index].kind);
			checkDisclosureDepth(`walkthrough step ${index + 1} (${plan[index].kind}${plan[index].questionId ? ` ${plan[index].questionId}` : plan[index].stageId ? ` ${plan[index].stageId}` : ''})`);
			// A check's tool opens inside its step, so the step is measured
			// again with the tool open.
			const toolLaunch = document.querySelector('#guided-stage-card [data-guided-tool-slot]')
				&& document.querySelector('#guided-stage-card .guided-question button[data-guided-open-helper]');
			if (toolLaunch) {
				const toolId = toolLaunch.dataset.guidedOpenHelper;
				click(toolLaunch);
				await tick(); await tick();
				toolsInStep.add(toolId);
				checkDisclosureDepth(`walkthrough step ${index + 1} with the ${toolId} tool open in it`);
				click(document.querySelector('#guided-stage-card button[data-guided-tool-hide]'));
				await tick(); await tick();
			}
		}
		check(toolsInStep.size > 1, `the depth check reads checks with their tools open in the step (${Array.from(toolsInStep).join(', ')})`);
		check(['stage-brief', 'check', 'stage-review'].every(kind => kinds.has(kind)),
			`the depth check reads briefs, checks and stage reviews (${Array.from(kinds).join(', ')})`);
		storageData.session.guided.planIndex = savedIndex;
		storageListeners.forEach(fn => fn({ session: { newValue: Object.assign({}, storageData.session, { rev: 'depth-restored' }) } }, 'local'));
		await tick(); await tick();

		click(document.getElementById('settings-btn'));
		await tick(); await tick();
		const groups = Array.from(document.querySelectorAll('#settings-body > details.settings-group'));
		check(groups.length === 7, 'the depth check reads every Settings section');
		for (const group of groups) {
			if (!group.open) group.querySelector('summary').click();
			await tick(); await tick();
			checkDisclosureDepth(`the ${group.querySelector('summary').textContent.trim()} Settings section`, group);
		}
		click(document.getElementById('settings-close-btn'));
		await tick(); await tick();
		click(document.getElementById('view-tab-scanning'));
		await tick(); await tick();
		const stale = Array.from(DISCLOSURE_DEPTH_KNOWN).filter(entry => !disclosureDepthSeen.has(entry));
		check(stale.length === 0, `every known three-deep path is still drawn, so a flattened one leaves the table${stale.length ? ` – ${stale.join('; ')}` : ''}`);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll side-panel view checks passed');
	process.exit(failures ? 1 : 0);
})();
