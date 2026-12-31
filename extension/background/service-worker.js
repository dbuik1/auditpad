/* Auditpad Scanner — service worker.
   Owns scan orchestration, screenshot capture and cropping, and session
   state in chrome.storage.local. The content script does the in-page work;
   the side panel renders state and never talks to the page directly. */

/* global ScannerWcag, ScannerFinding, ScannerSessionMerge, ScannerTutorial, ScannerHelpers, ScannerNormalise, ScannerScanReconcile, ScannerDescriptions, ScannerRecommendations, ScannerReviewGuidance, ScannerAxeRules, ScannerExport, ScannerEvidence, ScannerContent, ScannerSamplePlan, ScannerBridgeOrigins, ScannerGuided, ScannerWalkerGuidance, ScannerConsistency, ScannerContrast, ScannerTargetSize, ScannerStateScan, ScannerReflowScan, ScannerReflowOrchestration, AuditQuestionBank, FettleReportProse, WorkbenchQuestionPack, ScannerOrganisationPack, ScannerFocusPixels, ScannerPalette */
importScripts(
	'/shared/wcag.js',
	// dom-identity.js has no dependencies and precedes every detector that
	// asks whether a node is the Scanner's own or builds a selector path.
	'/shared/dom-identity.js',
	// session-merge.js owns the rule both session writers follow.
	'/shared/session-merge.js',
	// finding.js precedes every module that builds or reads a finding:
	// helpers, normalise, scan-reconcile, state-scan and export.
	'/shared/finding.js',
	// tutorial.js reads its words from copy.js and builds the Scanner's
	// chapters on tutorial-engine.js, so both precede it.
	'/shared/copy.js',
	'/shared/tutorial-engine.js',
	'/shared/tutorial.js',
	// ai-session.js has no dependencies and owns the session key both the
	// worker and the panel read.
	'/shared/ai-session.js',
	'/shared/helpers.js',
	// palette.js reads helpers.js's hex checks for the annotation settings.
	'/shared/palette.js',
	'/shared/target-size.js',
	'/shared/axe-rules.js',
	'/shared/descriptions.js',
	'/shared/recommendations.js',
	'/shared/review-guidance.js',
	'/shared/normalise.js',
	'/shared/scan-reconcile.js',
	'/shared/question-bank.js',
	'/shared/workbench-question-pack.js',
	'/shared/report-prose.js',
	'/shared/fettle-ai.js',
	// The vendored language identifier, before ai-page-context, which takes
	// it as a factory dependency. It is loaded here and not in CONTENT_FILES
	// because the narrowing it judges runs in the worker: the page hands back
	// the passages it found, and nothing leaves the machine until this file
	// has read them. Never inject it into a page.
	'/vendor/franc.js',
	// check-detect before ai-page-context, which takes it as a factory
	// dependency: without it the alt-text check reads every image file name
	// as empty and counts no image as repeated.
	'/shared/check-detect.js',
	// ai-page-context before ai-scanner: the scanner adapter takes it as a
	// factory dependency for the caps and the language narrowing pass.
	'/shared/ai-page-context.js',
	// The writing style and its example texts, after report-prose and
	// fettle-ai and before ai-scanner, which builds its two report-text
	// drafts through them.
	'/shared/workbench-ai-style.js',
	'/shared/ai-exemplars.js',
	// The Testing coach pass, after fettle-ai and before ai-scanner, which
	// takes all three as factory dependencies. The WCAG 2.2 sources snapshot is
	// not loaded here: the panel loads it and sends the passages it chose.
	'/shared/wcag-exceptions.js',
	'/shared/workbench-wcag-retrieval.js',
	'/shared/workbench-coach.js',
	'/shared/ai-scanner.js',
	// The signed organisation pack's record check, after the question pack
	// and writing style validators it takes as factory dependencies, and the
	// mirrored verifier it reads provenance with. The worker checks the
	// stored record exactly as the panel does before applying any of it.
	'/shared/workbench-team-bundle.js',
	'/shared/picker-markup.js',
	'/shared/workbench-pack-trust.js',
	'/shared/organisation-pack.js',
	// The image copy the alt-text image reading sends. Worker-only: it
	// reads image files with the extension's own permission.
	'/shared/image-capture.js',
	// The page address matching form both products share, before
	// sample-plan, which takes it as a factory dependency.
	'/shared/workbench-page-identity.js',
	'/shared/sample-plan.js',
	'/shared/bridge-origins.js',
	'/shared/guided.js',
	// The panel's and the card's keys: the card payload carries the card's
	// live bindings. The chord core they are built on loads first.
	'/shared/keyboard-chords.js',
	'/shared/keyboard-bindings.js',
	'/shared/walker-guidance.js',
	'/shared/consistency.js',
	'/shared/contrast.js',
	'/shared/state-scan.js',
	'/shared/reflow-scan.js',
	// reflow-scan must precede reflow-orchestration: orchestration takes
	// ScannerReflowScan as a factory dependency (the one REFLOW_WIDTH
	// definition). Worker-only — never in CONTENT_FILES.
	'/shared/reflow-orchestration.js',
	// The 200% text scan's label and pseudo-rule builder; its page half
	// runs from CONTENT_FILES.
	'/shared/text-resize-scan.js',
	// sample-plan already precedes guided and export: both use its shared
	// coverage and URL-matching contracts.
	'/shared/evidence.js',
	'/shared/export.js',
	// The tab-stop recorder's picture comparison. Worker-only: the pictures
	// are taken and compared here and never reach the page.
	'/shared/focus-pixels.js'
);

'use strict';

/* Extension storage holds the audit session, its screenshots and, when the
   auditor asks for it to be remembered, the AI key. Content scripts run in the
   renderer of whatever page is being audited, so they are kept out of it: only
   the worker, the panel and the extension's own pages read or write it. The
   setting is not stored, so it is applied each time the worker starts. The
   on-page card takes everything it needs from the worker's messages. */
function restrictLocalStorageToExtension() {
	try {
		const local = chrome.storage && chrome.storage.local;
		if (!local || typeof local.setAccessLevel !== 'function') return;
		Promise.resolve(local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })).catch(() => { /* older browser — default access stays */ });
	} catch (err) { /* older browser — default access stays */ }
}
restrictLocalStorageToExtension();

const SCANNER_VERSION = chrome.runtime.getManifest().version;

// The panel shows a one-line notice after an update. The record has a key of
// its own: Settings' Restore dismissed hints clears dismissedNotices, which
// would bring back a notice about an old update. The listener registers at
// the worker's top level, since the browser delivers the event only to a
// listener added while the worker's script first runs.
chrome.runtime.onInstalled.addListener(details => {
	if (!details || details.reason !== 'update') return;
	if (!details.previousVersion || details.previousVersion === SCANNER_VERSION) return;
	Promise.resolve(chrome.storage.local.set({ updateNotice: { from: details.previousVersion, to: SCANNER_VERSION } }))
		.catch(() => { /* the panel shows no notice */ });
});

/* Reloading or updating the extension cuts off the scripts already in open
   pages, so no message can take their card, outlines or bars away. Session
   storage empties at the same moment, so a missing note there means the
   worker is starting for the first time since. */
async function removeStrandedMarks() {
	const { strandedMarksRemoved } = await chrome.storage.session.get('strandedMarksRemoved');
	if (strandedMarksRemoved) return;
	await chrome.storage.session.set({ strandedMarksRemoved: true });
	const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] });
	await Promise.all(tabs.map(tab => chrome.scripting.executeScript({
		target: { tabId: tab.id, allFrames: true },
		func: () => document.querySelectorAll('[id^="__a11y-scanner"]').forEach(node => node.remove()),
	}).catch(() => { /* a page the browser keeps closed */ })));
}
removeStrandedMarks().catch(() => { /* best effort */ });

const CONTENT_FILES = [
	'vendor/axe.min.js',
	// dom-identity.js first: check-detect, content-style, reflow-scan and
	// text-resize-scan all take it as a factory dependency for the own-node
	// rule and the one selector form, and content-script.js reads the
	// own-node rule too.
	'shared/dom-identity.js',
	'shared/axe-rules.js',
	'shared/element-detect.js',
	'shared/authoring-detect.js',
	'shared/check-detect.js',
	// content-style is the layout-reading sibling of check-detect: it reads
	// computed styles, so it cannot live under check-detect's no-layout
	// contract, but its pseudo-rules ride the same needs-review pipeline.
	'shared/content-style.js',
	// The page half of the AI second opinions: collects link contexts and
	// language runs on request only. It carries no client, no key and no
	// endpoint — fettle-ai.js is deliberately NOT in this bundle.
	'shared/ai-page-context.js',
	'shared/consistency.js',
	// finding.js before state-scan.js and helpers.js: both take it as a UMD
	// dependency for the occurrence ledger.
	'shared/finding.js',
	'shared/state-scan.js',
	'shared/reflow-scan.js',
	'shared/text-resize-scan.js',
	// wcag.js then helpers.js (its other UMD dependency): the area-selection
	// layer's keyboard route delegates to ScannerHelpers.nudgeRegionRect.
	'shared/wcag.js',
	'shared/helpers.js',
	'shared/palette.js',
	'content/content-script.js',
];
// The manual test helpers ship separately from the scan pipeline: pure
// analysis modules plus the in-page instrumentation file. contrast.js comes
// before link-cues.js, which measures link colours with it.
const HELPER_FILES = [
	'shared/dom-identity.js',
	'shared/copy.js',
	'shared/keyboard-chords.js',
	'shared/keyboard-bindings.js',
	'shared/wcag.js',
	'shared/finding.js',
	'shared/helpers.js',
	'shared/target-size.js',
	'shared/structure.js',
	'shared/consistency.js',
	'shared/palette.js',
	'shared/input-purpose.js',
	'content/input-purpose.js',
	'shared/contrast.js',
	'shared/link-cues.js',
	'shared/text-language.js',
	'content/helpers.js',
];
// captureVisibleTab is rate-limited by Chrome; space sequential captures out.
const CAPTURE_INTERVAL_MS = 650;
const CROP_MARGIN_CSS_PX = 24;
// Element-crop compression (see cropCapture): longest-edge cap and the JPEG
// quality used when JPEG beats PNG on size. Report evidence needs crisp
// text, not device-resolution pixels.
const CROP_MAX_EDGE_PX = 1920;
const CROP_JPEG_QUALITY = 0.9;

let lastCaptureAt = 0;

// Clicking the toolbar icon opens the side panel directly — no launcher —
// unless the panel's open-in-a-window setting is on (screen estate):
// then the click opens the Scanner in its own window instead, so
// the page keeps its full width on small screens.
const PANEL_URL = chrome.runtime.getURL('sidepanel/sidepanel.html');

/* Requests the audited page's own frames send: the Scanner's content
   scripts, the on-page card and the practice page that hosts them. Those
   share the page's renderer, so every other request (writing the audit
   session or the recorded pages, sending data to an AI service or the
   Workbench, driving or renaming pages) is answered only when the sender is
   the panel's own document, docked or in its own window. A request a page
   script starts sending joins this list. */
const PAGE_MESSAGES = new Set([
	'guided:card-verb',
	'helper:page-focus',
	'helper:tab-recording',
	'scanner:annotation-style-get',
	'scanner:contrast-unhide',
	'scanner:focus-picture',
	'scanner:focus-picture-drop',
	'scanner:helper-frame-broadcast',
	'scanner:helper-frame-relay',
	'scanner:recorder-key-get',
	'scanner:state-detected',
	'scanner:state-gone',
	'scanner:states-changed',
	'scanner:tab-recorder-stop',
]);

function senderIsPanel(sender) {
	return String((sender && sender.url) || '').split(/[?#]/)[0] === PANEL_URL;
}

let openInWindowCache;
let standaloneWindowId;
let openingPanelWindow;

async function syncActionClickBehaviour() {
	if (openInWindowCache === undefined) {
		const stored = await chrome.storage.local.get('panelSettings');
		openInWindowCache ??= !!((stored.panelSettings || {}).openInWindow);
	}
	await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: !openInWindowCache });
}
const panelPreferenceReady = syncActionClickBehaviour().catch(() => { openInWindowCache ??= false; });

// Extension contexts survive a worker restart. A panel opened as an ordinary
// tab is distinct from the standalone popup.
async function findStandaloneWindow() {
	const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
	for (const context of contexts || []) {
		const { documentUrl, windowId } = context;
		if (String(documentUrl || '').split(/[?#]/)[0] !== PANEL_URL || !Number.isInteger(windowId) || windowId < 0) continue;
		try {
			const win = await chrome.windows.get(windowId);
			if (win.type === 'popup' && standaloneWindowId === undefined) standaloneWindowId = windowId;
		} catch (err) { /* the window closed during discovery */ }
		if (standaloneWindowId != null) return;
	}
}
const panelWindowReady = findStandaloneWindow().catch(() => {}).finally(() => { standaloneWindowId ??= null; });

chrome.windows.onRemoved.addListener(windowId => {
	if (windowId === standaloneWindowId) standaloneWindowId = null;
});

function openPanelWindow() {
	if (!openingPanelWindow) {
		openingPanelWindow = (async () => {
			await panelWindowReady;
			const existing = standaloneWindowId;
			if (existing != null) {
				try {
					await chrome.windows.update(existing, { focused: true });
					return { ok: true };
				} catch (err) {
					if (standaloneWindowId === existing) standaloneWindowId = null;
				}
			}
			const win = await chrome.windows.create({ url: PANEL_URL, type: 'popup', width: 460, height: 900 });
			standaloneWindowId = win.id;
			return { ok: true };
		})().finally(() => { openingPanelWindow = null; });
	}
	return openingPanelWindow;
}

function openKnownPanel(target) {
	if (openInWindowCache || standaloneWindowId != null || openingPanelWindow) return openPanelWindow();
	return chrome.sidePanel.open(target).then(() => ({ ok: true }));
}

// The forwarded user gesture reaches Chrome on the synchronous stack. A cold
// worker has to resolve the destination before it can choose the docked panel.
function openSidePanelNow(target) {
	if (standaloneWindowId === undefined || openInWindowCache === undefined) {
		return Promise.all([panelWindowReady, panelPreferenceReady]).then(() => openKnownPanel(target));
	}
	return openKnownPanel(target);
}

// Fires only while openPanelOnActionClick is false, while the
// open-in-a-window setting is on.
chrome.action.onClicked.addListener(() => {
	openPanelWindow().catch(() => { /* window creation failed */ });
});

// ---- Session state ----

function defaultSession() {
	return {
		runId: opaqueIdentity('run'),
		identityVersion: ScannerScanReconcile.IDENTITY_VERSION,
		createdAt: new Date().toISOString(),
		updatedAt: null,
		scannerVersion: SCANNER_VERSION,
		engineVersion: '',
		browser: null,
		settings: { includeTagStrip: true },
		pages: {},
		findings: [],
		guided: ScannerGuided.defaultGuided(),
	};
}

function opaqueIdentity(kind) {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `${kind}-${crypto.randomUUID()}`;
	}
	return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// Per-worker-lifetime run identifier stamped onto active worker state and
// recording background scans so a restarted worker settles orphaned flags.
const WORKER_RUN_ID = opaqueIdentity('worker');
const RECORDING_SCAN_OWNER = WORKER_RUN_ID;

/* The interactive tutorial's isolation invariant, worker side. Every one of
   the worker's session reads and writes funnels through getSession and
   setSession; getSession resolves its key here and setSession carries that
   key from the read (see SESSION_KEY_STAMP below). While a tutorial is
   running the answer is the scratch key, held in the in-memory storage area
   (sessionStore below), so no tutorial data ever reaches the audit's own
   session or the disk. The cache is refreshed by the storage.onChanged
   listener below, primed at worker start, and read on demand when it is still
   cold. */
let tutorialActiveCache = null;

async function tutorialIsActive() {
	if (tutorialActiveCache === null) {
		const stored = await chrome.storage.local.get('tutorialState');
		// A tutorialState change can land while that read is in flight. The
		// listener's value is the newer one, so it is never overwritten here.
		if (tutorialActiveCache === null) {
			tutorialActiveCache = !!(stored.tutorialState && stored.tutorialState.active);
		}
	}
	return tutorialActiveCache;
}

// Primed at worker start: service workers wake constantly, and the storage
// listener below is synchronous, so it cannot read the position itself.
tutorialIsActive().catch(() => { /* the next read resolves it */ });

async function sessionStorageKey() {
	return ScannerTutorial.sessionKeyFor(await tutorialIsActive());
}

// The storage area a resolved session key lives in. Taken from the key, so a
// key carried from a read to its write carries its area with it.
function sessionStore(key) {
	return chrome.storage[ScannerTutorial.sessionAreaFor(key)];
}

// Only the bundled practice page can run the Scanner on an extension URL.
async function tabUrlIsWorkable(url) {
	if (ScannerSamplePlan.tabWorkability(url) === 'workable') return true;
	return ScannerTutorial.allowsPracticePage({
		tutorialActive: await tutorialIsActive(),
		url,
		baseUrl: chrome.runtime.getURL(''),
	});
}

async function tabDocumentWorkability(tab) {
	const url = tab.url || '';
	const kind = ScannerSamplePlan.tabWorkability(url);
	if ((kind === 'workable' || kind === 'file-page' || /^blob:https?:/i.test(url)) && Number.isInteger(tab.id)) {
		try {
			await assertPageTouchAllowed();
			const [probe] = await chrome.scripting.executeScript({
				target: { tabId: tab.id },
				func: () => document.contentType,
			});
			if (probe && typeof probe.result === 'string' && probe.result) {
				return ScannerSamplePlan.tabWorkability(url, probe.result);
			}
		} catch (err) { /* The address is the only signal when the document cannot be read. */ }
	}
	return ScannerSamplePlan.tabWorkability(url, null);
}

/* The key a session was read from, carried on the object that was read.

   Resolving the key again at write time is not safe: worker operations are
   long (runScan awaits capture and contrast for seconds), so a getSession /
   setSession pair straddles a Take-the-tutorial or Leave-the-tutorial
   transition, and the write would land in whichever store the tutorial
   happened to be in by then — practice findings over the real audit, or a
   real page's scan into the scratch session. getSession stamps the key it
   read; setSession writes back to that stamp, so every read/write pair in
   this worker writes to the store it read from, whichever way the tutorial
   flipped in between. Re-reads inside a long operation (the fresh-copy patch
   pattern) each carry their own stamp, so they too write where they read.

   The stamp is a symbol: structured clone copies string-keyed properties
   only, so it never reaches storage or an export. */
const SESSION_KEY_STAMP = Symbol('sessionStorageKey');
const SESSION_BASELINE_STAMP = Symbol('sessionBaseline');
const SESSION_NOT_STORED_STAMP = Symbol('sessionNotStored');

function stampSessionKey(session, key) {
	Object.defineProperty(session, SESSION_KEY_STAMP, {
		value: key, writable: true, configurable: true, enumerable: false,
	});
	return session;
}

function stampedSessionKey(session) {
	return (session && session[SESSION_KEY_STAMP]) || '';
}

/* The session as it stood when this copy was read. setSession merges against
   it, so a field this worker never touched keeps whatever the panel has
   written to it in the meantime. Non-enumerable, like the key stamp, so it
   never reaches the store. */
function stampSessionBaseline(session) {
	Object.defineProperty(session, SESSION_BASELINE_STAMP, {
		value: ScannerSessionMerge.snapshot(session), writable: true, configurable: true, enumerable: false,
	});
	return session;
}

/* The question pack documents loaded in the panel's settings, from the
   stored signed pack or the imported question pack, each checked as the
   panel checks it. */
async function readImportedPackDocuments() {
	const held = await chrome.storage.local.get(['questionPack', ScannerOrganisationPack.STORAGE_KEY]);
	return ScannerOrganisationPack.importedDocuments(held[ScannerOrganisationPack.STORAGE_KEY], held.questionPack);
}

/* Compose the question pack sources for `session`. The pack loaded in the
   panel's settings applies to every audit; documents carried in from a
   Workbench audit own their layer. Cached inside ScannerGuided, so
   unchanged documents cost nothing; a set that no longer validates falls
   back to the standard bank and the panel surfaces the error. The worker
   holds one composed set at a time, so every reader of a session's plan
   composes for that session first. */
function composePackSources(session, imported) {
	ScannerGuided.applyPackSources({ imported, session: session.questionPackDocuments });
}

// The panel takes the same named lock when it has to write the store itself.
const withSessionWriteLock = ScannerHelpers.createKeyedLock('stored-session');

// Every change to a stored recording takes this lock, keyed by storage key.
const withRecordingWriteLock = ScannerHelpers.createKeyedLock();

/* `since` is the session a longer job began with. A Clear between that read
   and this one marks the result as cleared, and setSession then drops it. */
async function getSession(pinnedKey, since) {
	if (pinnedKey) return getSessionForKey(pinnedKey, since);
	const key = await sessionStorageKey();
	return getSessionForKey(key, since);
}

async function getSessionForKey(key, since) {
	const store = sessionStore(key);
	const readAt = ScannerSessionMerge.clearsAt(key, since);
	const [[storedSession, stored], signedStored] = await Promise.all([
		Promise.all([store.get(key), chrome.storage.local.get('questionPack')]),
		chrome.storage.local.get(ScannerOrganisationPack.STORAGE_KEY),
	]);
	const session = storedSession[key] || defaultSession();
	const asRead = ScannerSessionMerge.snapshot(storedSession[key] || null);
	if (!session.settings) session.settings = { includeTagStrip: true };
	if (!session.pages) session.pages = {};
	if (!Array.isArray(session.findings)) session.findings = [];
	if (!Array.isArray(session.samplePlan)) session.samplePlan = [];
	if (!Array.isArray(session.parked)) session.parked = [];
	session.guided = ScannerGuided.normaliseGuided(session.guided);
	// Compose before this session is used: the guided plan, the on-page
	// card, answers and the export must all read one question set.
	composePackSources(session, ScannerOrganisationPack.importedDocuments(signedStored[ScannerOrganisationPack.STORAGE_KEY], stored.questionPack));
	const signedPack = ScannerOrganisationPack.normaliseRecord(signedStored[ScannerOrganisationPack.STORAGE_KEY]);
	const packAt = ScannerGuided.applyPackAssistiveTechnologies(session.guided, signedPack ? signedPack.assistiveTechnologies : []);
	if (packAt.changed) session.guided = packAt.guided;
	const identity = ScannerScanReconcile.ensureSessionIdentity(session, opaqueIdentity);
	if (identity.changed || packAt.changed) {
		await withSessionWriteLock(key, () => ScannerSessionMerge.writeMerged(store, key, session, asRead));
	} else if (!storedSession[key]) {
		Object.defineProperty(session, SESSION_NOT_STORED_STAMP, { value: true });
	}
	ScannerSessionMerge.readAtClears(session, readAt);
	return stampSessionBaseline(stampSessionKey(session, key));
}

/* `key` is optional: a session read through getSession carries the key it was
   read from, and that stamp is what this writes to. Pass a key explicitly only
   for a session that never came from getSession; a session with neither is
   written to the store the tutorial is in now, which is the pre-stamp
   behaviour and the best answer available for an object with no origin. */
function stampWorkerWrite(session) {
	session.updatedAt = new Date().toISOString();
	// Stamp a worker-side revision: the panel ignores storage changes whose
	// rev matches its own last write, so writing the session back with the
	// panel's stale rev (read via getSession) would make the open panel skip
	// this update entirely — scan results and global-command answers must
	// always reach it as a foreign write.
	session.rev = `worker-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function setSession(session, key) {
	stampWorkerWrite(session);
	const target = key || stampedSessionKey(session) || await sessionStorageKey();
	return withSessionWriteLock(target, async () => {
		// Whatever the panel has recorded since this copy was read survives.
		const written = await ScannerSessionMerge.writeMerged(sessionStore(target), target, session, session[SESSION_BASELINE_STAMP]);
		stampSessionBaseline(session);
		return written;
	});
}

/* The panel's session writes come here so the worker is the store's only
   writer and every write takes the same lock. The panel names the key it
   read from, its own revision so it can recognise the change when it comes
   back, and the snapshot it merged against. */
const PANEL_SESSION_KEYS = new Set([ScannerTutorial.AUDIT_SESSION_KEY, ScannerTutorial.SCRATCH_SESSION_KEY]);

async function writePanelSession(message) {
	const key = String(message.key || '');
	const session = message.session;
	if (!PANEL_SESSION_KEYS.has(key) || !session || typeof session !== 'object' || Array.isArray(session)) {
		return { ok: false, error: 'Not a session the panel writes.' };
	}
	const rev = String(message.rev || '');
	session.rev = rev;
	const written = await withSessionWriteLock(key, () => ScannerSessionMerge.writeMerged(sessionStore(key), key, session, message.baseline));
	return written ? { ok: true, written: rev, writes: session.writes, runId: session.runId } : { ok: true, cleared: true };
}

// Under the lock, so a write that has already read the audit lands before it
// is removed and not after. A scan of the whole sample stops with the audit
// it was scanning.
async function clearPanelSession() {
	const key = ScannerTutorial.AUDIT_SESSION_KEY;
	await withSessionWriteLock(key, async () => {
		await sessionStore(key).remove(key);
		ScannerSessionMerge.countClear(key);
	});
	if (autoDriveRunning) await chrome.storage.local.set({ autoDriveCancel: true });
	return { ok: true };
}

async function setScanState(patch) {
	const stored = await chrome.storage.local.get('scanState');
	const scanState = Object.assign({ phase: 'idle' }, stored.scanState, patch);
	if (['injecting', 'running', 'capturing'].includes(scanState.phase)) scanState.owner = WORKER_RUN_ID;
	else delete scanState.owner;
	await chrome.storage.local.set({ scanState });
}

// ---- Browser identification (tagged on every finding from day one) ----

function browserInfo() {
	try {
		const data = navigator.userAgentData;
		if (data && Array.isArray(data.brands)) {
			const known = data.brands.find(b => /Chrome|Chromium|Edge|Opera/i.test(b.brand) && !/Not.A.Brand/i.test(b.brand));
			const edge = data.brands.find(b => /Edg/i.test(b.brand));
			const pick = edge || known;
			if (pick) {
				let name = pick.brand;
				if (/^Google Chrome$/i.test(name)) name = 'Google Chrome';
				if (/^Microsoft Edge$/i.test(name) || /^Edge$/i.test(name)) name = 'Microsoft Edge';
				return { name, version: pick.version };
			}
		}
	} catch (err) { /* fall through to UA parsing */ }
	const ua = navigator.userAgent || '';
	const edge = ua.match(/Edg\/([\d.]+)/);
	if (edge) return { name: 'Microsoft Edge', version: edge[1] };
	const chromeMatch = ua.match(/Chrome\/([\d.]+)/);
	if (chromeMatch) return { name: 'Google Chrome', version: chromeMatch[1] };
	const firefox = ua.match(/Firefox\/([\d.]+)/);
	if (firefox) return { name: 'Firefox', version: firefox[1] };
	return { name: 'Unknown browser', version: '' };
}

// ---- Tab helpers ----

// The active page tab, ignoring the Scanner's own popped-out window. Chrome's
// getLastFocused windowTypes filter is unreliable when the extension's popup
// window holds focus (it can return the popup itself), so the worker tracks
// the last-focused NORMAL window explicitly and falls back sensibly.
let lastNormalWindowId = null;
const lastNormalWindowReady = chrome.storage.session
	? chrome.storage.session.get('lastNormalWindowId').then(stored => {
		if (lastNormalWindowId === null && stored && stored.lastNormalWindowId) lastNormalWindowId = stored.lastNormalWindowId;
	}).catch(() => { /* fresh session */ })
	: Promise.resolve();
chrome.windows.onFocusChanged.addListener(windowId => {
	if (windowId === chrome.windows.WINDOW_ID_NONE) return;
	chrome.windows.get(windowId).then(win => {
		if (win && win.type === 'normal') {
			lastNormalWindowId = windowId;
			if (chrome.storage.session) chrome.storage.session.set({ lastNormalWindowId: windowId }).catch(() => {});
		}
	}).catch(() => { /* window already gone */ });
});

async function activePageTab() {
	if (lastNormalWindowId === null) await lastNormalWindowReady;
	let windows = [];
	try {
		windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
	} catch (err) { /* fall through to currentWindow */ }
	const target = windows.find(w => w.focused)
		|| windows.find(w => w.id === lastNormalWindowId)
		|| windows[0]
		|| null;
	if (target) {
		const [tab] = await chrome.tabs.query({ active: true, windowId: target.id });
		if (tab) return tab;
	}
	const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
	return tab || null;
}

async function activeScannableTab(options) {
	const tab = await activePageTab();
	if (!tab) throw codedError('no-tab', ScannerContent.text('error.currentTab'));
	const url = tab.url || '';
	// The bridge may also talk to a Workbench opened from file:// (with the
	// extension's file-URL access enabled); scans stay http(s)-only.
	if (options && options.allowFile) {
		// The bridge gate asks whether the tab holds a Workbench, not whether
		// the Scanner may touch it, so the tutorial allowance stays out of it.
		if (/^(https?|file):/i.test(url)) return tab;
		throw new Error('This tab cannot be used. Open the Workbench (or a normal web page) in the active tab and try again.');
	}
	if (await tabUrlIsWorkable(url)) return tab;
	if (await tabDocumentWorkability(tab) === 'pdf-page') {
		throw codedError('pdf-page', ScannerContent.text('page.pdf'));
	}
	throw codedError('page-not-scannable', ScannerContent.text('error.pageNotScannable'));
}

/* AT-safe mode's enforced choke point: while
   `session.guided.atSafe` is on, the Scanner must not touch any page — no
   script injection, no overlays, no live-region announcements, no stolen
   focus — because interfering with the page invalidates assistive-
   technology testing. EVERY page-touching path funnels through the three
   ensure/inject functions below, so this one guard covers scans, helpers,
   highlights, captures-with-overlay, auto-drive, recording scans and the
   bridge. Reading pixels alone (captureVisibleTab with no overlay — guided
   evidence capture and parked observations) stays allowed: it touches
   nothing in the page. The global answer commands never touch the page and
   keep working — that is the whole point of the AT stage design. */
async function assertPageTouchAllowed() {
	const session = await getSession();
	if (session.guided && session.guided.atSafe) throw atSafeRefusal();
}

/* The refusal carries its reason to every caller, and the panel words it
   for the view it is read in. Its message is the Scanning view's line,
   which the scan status shows as it stands. A screenshot the refusal
   stopped records the neutral reason instead, since the finding keeps it
   and the export carries it to the Workbench. */
const AT_SAFE_REASON = 'at-safe';

function atSafeRefusal() {
	const err = new Error(ScannerContent.text('error.atSafe'));
	err.reason = AT_SAFE_REASON;
	return err;
}

// The reason field a failure built from a caught error carries, if any.
function refusalReason(err) {
	return err && err.reason === AT_SAFE_REASON ? { reason: AT_SAFE_REASON } : {};
}

/* A failure named by a code, which the panel words from its catalogue.
   `error` carries the same catalogue line for the card and the scan status,
   which read no codes. A caught error's own message, often the browser's
   wording, is kept as `detail` for diagnosis and never shown as the
   sentence. */
function codedFailure(code, text, err) {
	const failure = { ok: false, code, error: text };
	if (err !== undefined) failure.detail = String(err && err.message || err);
	return Object.assign(failure, refusalReason(err));
}

// A thrown failure named by a code. `detail` keeps the cause's own wording
// for diagnosis; the catalogue line is what the auditor reads.
function codedError(code, text, detail) {
	const err = new Error(text);
	err.code = code;
	if (detail !== undefined) err.detail = String(detail && detail.message || detail);
	return err;
}

/* A screenshot an error stopped. The AT-safe refusal records the neutral
   line, which reads the same in either view and in the Workbench the export
   reaches. The browser names a page it will not capture only in its
   message, so the message picks the code; the line stored on the finding is
   the catalogue's either way. */
function screenshotFailure(err) {
	if (err && err.code === 'screenshot-tab-changed') return codedFailure('screenshot-tab-changed', ScannerContent.text('error.screenshotTabChanged'), err);
	if (err && err.reason === AT_SAFE_REASON) return codedFailure('screenshot-at-safe', ScannerContent.text('screenshot.atSafe'), err);
	const detail = String(err && err.message || err);
	return ScannerEvidence.failureCodeFor(detail) === 'screenshot-restricted'
		? codedFailure('screenshot-restricted', ScannerContent.text('error.screenshotRestricted'), err)
		: codedFailure('screenshot-failed', ScannerContent.text('error.screenshotFailed'), err);
}

async function ensureContentScript(tabId) {
	await assertPageTouchAllowed();
	try {
		const pong = await chrome.tabs.sendMessage(tabId, { type: 'scanner:ping' });
		if (pong && pong.ok) return;
	} catch (err) { /* not injected yet */ }
	await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
}

/* Cross-origin iframes (payment frames, embedded forms, third-party
   widgets) escape a top-frame-only scan: axe's frame messenger aggregates
   child-frame results into the top-frame run, but only where the engine is
   present in the frame. Probe every frame and inject the vendored engine
   where it is missing — the top frame is excluded (ensureContentScript
   owns it). The scan content script itself stays top-frame only: the
   on-page card, capture overlay and walker are page-level surfaces, and
   only the top frame answers `scanner:` tab messages. The manual test
   helpers are the exception, with their own per-frame injection in
   ensureHelperScript — the tab-stop recorder has to see the focus in every
   frame. Frames the browser refuses to
   inject into (sandboxed frames and similar) degrade silently HERE — axe's
   own frame-tested incomplete result names untested frames in the review
   queue, so the loss is never silent to the auditor. */
async function ensureFrameAxe(tabId) {
	// The choke point applies to every injection path, subframes included.
	await assertPageTouchAllowed();
	let probes = [];
	try {
		probes = await chrome.scripting.executeScript({
			target: { tabId, allFrames: true },
			func: () => ({ hasAxe: typeof window.axe !== 'undefined', isTop: window === window.top }),
		});
	} catch (err) { return; /* no frames reachable — the top-frame scan still stands */ }
	const frames = probes.filter(p => p && p.result && !p.result.isTop && typeof p.frameId === 'number');
	for (const probe of frames) {
		// One frame per call: a single refused frame must not stop the rest.
		try {
			if (!probe.result.hasAxe) {
				await chrome.scripting.executeScript({ target: { tabId, frameIds: [probe.frameId] }, files: ['vendor/axe.min.js'] });
			}
			// axe's frame messenger is same-origin-only by default: the frame
			// engine must accept the top frame's messages (runAxe opens the
			// top side the same way, where the trade-off is recorded). A frame
			// that got its engine from the helper injection has the default
			// gate, so every frame is opened here, whoever injected it.
			await chrome.scripting.executeScript({
				target: { tabId, frameIds: [probe.frameId] },
				func: () => { try { window.axe.configure({ allowedOrigins: ['<unsafe_all_origins>'] }); } catch (err) { /* engine absent — frame-tested flags it */ } },
			});
		} catch (err) { /* frame refused injection — frame-tested flags it */ }
	}
}

/* Frames carrying the manual test helpers, per tab, as last established by
   ensureHelperScript. Rebuilt on every helper call (the page can navigate,
   add or drop frames between calls) and dropped with the tab; a restarted
   worker simply rebuilds it on the next call. */
const helperFrameIds = new Map();

chrome.tabs.onRemoved.addListener(tabId => { helperFrameIds.delete(tabId); });

/* The helpers name controls with the vendored engine's accessible name
   computation, so the engine has to be in each frame's world before the
   helpers are. Probe first and inject only where it is missing: evaluating
   the file again in a frame that has it would replace the engine under a
   scan that is running there. A probe that cannot run skips the injection,
   and the helpers fall back to their own heuristic name. The engine keeps
   its same-origin message gate here: only a scan opens it, in
   ensureFrameAxe, so using the helpers never widens what a frame accepts. */
async function injectHelperFiles(target) {
	let hasAxe = true;
	try {
		const [probe] = await chrome.scripting.executeScript({ target, func: () => typeof window.axe !== 'undefined' });
		hasAxe = !probe || probe.result !== false;
	} catch (err) { /* frame unreachable — the helper injection below reports it */ }
	if (!hasAxe) {
		try {
			await chrome.scripting.executeScript({ target, files: ['vendor/axe.min.js'] });
		} catch (err) { /* no engine here — the helpers use their heuristic name */ }
	}
	await chrome.scripting.executeScript({ target, files: HELPER_FILES });
}

/* Tab stops inside an iframe — a cookie banner, an embedded form, a video
   player, a map — are invisible to a top-frame-only recorder, because
   focusin does not cross a browsing-context boundary. The helpers therefore
   go into EVERY frame, following the per-frame pattern ensureFrameAxe
   established: probe first, inject only where the helper is missing, one
   frame per call so a single refused frame cannot stop the rest.

   The probe is also the injection guard, and it is deterministic where the
   old helper:ping was not: a tab-wide sendMessage reaches every frame and
   resolves on whichever answers first, so on a framed page it could report
   "already injected" while the frame that mattered had nothing in it. The
   probe answers per frame, so no frame is ever skipped on another's word.

   The top frame is not optional: its injection failure is the caller's
   error. Subframes that refuse injection (sandboxed
   frames and similar) degrade silently — their stops cannot be recorded,
   and the parent's own frame-entry stop is what the recording then shows. */
async function ensureHelperScript(tabId) {
	await assertPageTouchAllowed();
	let probes = null;
	try {
		probes = await chrome.scripting.executeScript({
			target: { tabId, allFrames: true },
			func: () => !!window.__a11yScannerHelpersLoaded,
		});
	} catch (err) { probes = null; /* frames unreachable — fall back to the top frame */ }
	if (!probes || !probes.length) {
		try {
			const ready = await sendToTopFrame(tabId, { type: 'helper:tab-status' });
			if (ready && ready.ok) {
				helperFrameIds.set(tabId, [0]);
				return [0];
			}
		} catch (err) { /* not self-hosted — proceed to injection */ }
		await injectHelperFiles({ tabId });
		helperFrameIds.set(tabId, [0]);
		return [0];
	}
	const frames = probes.filter(p => p && typeof p.frameId === 'number');
	for (const probe of frames) {
		if (probe.result) continue;
		try {
			await injectHelperFiles({ tabId, frameIds: [probe.frameId] });
		} catch (err) {
			if (probe.frameId === 0) throw err;
			/* subframe refused injection — the recording shows the frame entry */
		}
	}
	const frameIds = frames.map(p => p.frameId);
	if (!frameIds.includes(0)) frameIds.unshift(0);
	helperFrameIds.set(tabId, frameIds);
	return frameIds;
}

function sendToTab(tabId, message) {
	return chrome.tabs.sendMessage(tabId, message);
}

// One named frame. Everything the panel asks a helper for is addressed this
// way, so no answer is ever whichever frame replied first.
function sendToFrame(tabId, frameId, message) {
	return chrome.tabs.sendMessage(tabId, message, { frameId });
}

// The top frame owns the page-level helpers (structure, targets, spacing,
// annotation, focus) and holds the tab-stop recorder's aggregated sequence.
function sendToTopFrame(tabId, message) {
	return sendToFrame(tabId, 0, message);
}

/* Every frame carrying the helpers, addressed one at a time so a frame that
   has gone cannot swallow the rest. The top frame's answer is the page's
   answer — it is the frame that aggregates. */
async function sendToHelperFrames(tabId, message) {
	const frameIds = helperFrameIds.get(tabId) || [0];
	const answers = await Promise.all(frameIds.map(frameId =>
		sendToFrame(tabId, frameId, message).then(
			response => ({ frameId, response }),
			() => ({ frameId, response: null })
		)));
	const top = answers.find(answer => answer.frameId === 0);
	return top ? top.response : null;
}

// ---- Screenshot capture and cropping ----

function base64FromArrayBuffer(buffer) {
	const bytes = new Uint8Array(buffer);
	let binary = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
	}
	return btoa(binary);
}

async function blobToDataUrl(blob) {
	const buffer = await blob.arrayBuffer();
	return `data:${blob.type};base64,${base64FromArrayBuffer(buffer)}`;
}

/* Nothing the Scanner draws belongs in evidence. The highlight and annotation
   overlay are drawn and cleared by the capture pipeline itself; the walker's
   outline stays on the page until the walker moves on, so the overlay-free
   capture routes clear it before they shoot. Best effort: a page with no
   content script has nothing drawn on it to clear. */
// keepStaged leaves the auditor's staged overlay on the page; the caller
// hides it and shows it again itself.
async function clearScannerOverlays(tabId, keepStaged) {
	try { await sendToTab(tabId, keepStaged ? { type: 'scanner:clear-overlay', keepStaged: true } : { type: 'scanner:clear-overlay' }); }
	catch (err) { /* nothing of ours is on the page */ }
}

/* The sentence a kept screenshot carries for what the page was showing: the
   one the panel's bar shows for that view and those display changes, '' when
   neither is on. One function composes it for both, so they never differ. */
function pageViewRecordFor(mode, display) {
	const view = ScannerHelpers.PAGE_VIEW_MODES.includes(mode) ? ScannerContent.text(`pageView.bar.${mode}`) : '';
	return ScannerHelpers.displayBarSentence(view, display, ScannerContent.text, {
		join: ScannerContent.text('pageView.bar.join'),
		alone: parts => ScannerContent.text('pageView.bar.alone', { parts }),
		also: (viewSentence, parts) => ScannerContent.text('pageView.bar.also', { view: viewSentence, parts }),
	});
}

/* What a kept screenshot of this tab records about the page view and the
   display changes, '' for none. Asked right after the capture, because the
   throttle can hold a capture back and a change made in that gap would
   caption the wrong image. A view or display changes set aside for a measure
   were not on the pixels, so they count as none. A page that cannot answer
   (no helpers loaded, navigating, closed) counts as none, so a capture never
   waits on or fails for the question. */
async function pageViewRecordOn(tabId) {
	try {
		const answer = await sendToTopFrame(tabId, { type: 'helper:overlay-status' });
		if (!answer) return '';
		return pageViewRecordFor(answer.suspended ? '' : answer.view, answer.displaySuspended ? null : answer.display);
	} catch (err) { return ''; }
}

// A filter changes every pixel, so a capture that reads colours is taken
// with the view set aside. The paint settles before the shot.
const PAGE_VIEW_SETTLE_MS = 80;

/* Sets the tab's page view aside, returning what restorePageView needs to
   end that one suspension, or null when no view was on. The page holds the
   view's style element, disabled, and enables it again only if that same
   element is still there, so a view the person chooses or removes meanwhile
   stands. */
async function suspendPageView(tabId) {
	try {
		const answer = await sendToTopFrame(tabId, { type: 'helper:pageview-suspend' });
		if (!answer || !answer.ok || !answer.view) return null;
		await sleep(PAGE_VIEW_SETTLE_MS);
		return { tabId, token: answer.token };
	} catch (err) { return null; }
}

// Ends one suspension; the view returns when the last overlapping one ends.
async function restorePageView(hold) {
	if (!hold) return;
	try { await sendToTopFrame(hold.tabId, { type: 'helper:pageview-resume', token: hold.token }); }
	catch (err) { /* a page that unloaded has no view to restore */ }
}

/* One display operation at a time per tab. insertCSS stacks identical strings
   and removeCSS takes off one copy, so two operations that overlap can leave
   rules on the page that nothing removes. Apply, suspend, restore and clear
   each start when the one before has settled, whether it succeeded or not;
   a step must not wait on another queued step. */
const displayQueues = new Map();

function inDisplayOrder(tabId, step) {
	const run = (displayQueues.get(tabId) || Promise.resolve()).then(step);
	const settled = run.then(() => {}, () => {});
	displayQueues.set(tabId, settled);
	settled.then(() => { if (displayQueues.get(tabId) === settled) displayQueues.delete(tabId); });
	return run;
}

function displayTarget(tabId, documentId) {
	return documentId ? { tabId, documentIds: [documentId] } : { tabId, allFrames: true };
}

// Keep the exact string and document IDs needed to remove the installed rules.
async function updateDisplayCss(operation, tabId, style) {
	const { css, documents } = style;
	if (!css) return;
	const [top, ...children] = documents || [null];
	const send = id => chrome.scripting[operation]({ target: displayTarget(tabId, id), css, origin: 'USER' });
	await send(top);
	await Promise.all(children.map(id => send(id).catch(() => {})));
}

function recordedDisplayStyle(settings, style) {
	return style || { css: ScannerHelpers.displayCss(settings, true), documents: null };
}

// Takes the tab's display changes off, whether or not a measure has them set aside.
function clearDisplay(tabId) {
	return inDisplayOrder(tabId, () => takeDisplayOff(tabId).catch(() => {}));
}

async function takeDisplayOff(tabId, target = { frameId: 0 }) {
	const status = await chrome.tabs.sendMessage(tabId, { type: 'helper:overlay-status' }, target);
	if (!status || !status.display) return;
	if (!status.displaySuspended) await updateDisplayCss('removeCSS', tabId, recordedDisplayStyle(status.display, status.displayStyle));
	await chrome.tabs.sendMessage(tabId, { type: 'helper:display-record', settings: null }, target);
}

/* Replaces whatever the display tool applied to the audited tab with these
   settings; the page's own settings put the page back. Goes through
   helperTab, so a page the extension cannot change is refused as every
   other tool refuses it. The rules go in first and the page records the
   settings second; when the second step fails the first is undone, so the
   page never holds rules it does not know about. */
async function applyDisplay(raw) {
	const tab = await activeScannableTab();
	const settings = ScannerHelpers.normaliseDisplaySettings(raw);
	return inDisplayOrder(tab.id, async () => {
		await ensureHelperScript(tab.id);
		let frames;
		try {
			frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => null });
		} catch (err) {
			frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => null });
		}
		const documentId = frames.find(frame => frame.frameId === 0)?.documentId;
		if (!documentId) throw new Error(ScannerContent.text('display.failed'));
		const target = { documentId };
		await takeDisplayOff(tab.id, target);
		if (ScannerHelpers.displayIsPageOwn(settings)) return { ok: true, display: null };
		const documents = [documentId, ...frames.filter(frame => frame.frameId !== 0 && frame.documentId).map(frame => frame.documentId)];
		const style = { css: ScannerHelpers.displayCss(settings), documents };
		let recorded = null;
		try {
			await updateDisplayCss('insertCSS', tab.id, style);
			recorded = await chrome.tabs.sendMessage(tab.id, { type: 'helper:display-record', settings, style }, target);
		} catch (err) { recorded = null; }
		if (!recorded || !recorded.ok) {
			await updateDisplayCss('removeCSS', tab.id, style).catch(() => {});
			throw new Error(ScannerContent.text('display.failed'));
		}
		return { ok: true, display: recorded.display };
	});
}

/* Sets the tab's display changes aside, returning what restoreDisplay needs
   to end that one suspension, or null when none were on. The page counts
   suspensions and names the application of the settings by a serial. */
function suspendDisplay(tabId) {
	return inDisplayOrder(tabId, () => setDisplayAside(tabId));
}

async function setDisplayAside(tabId) {
	try {
		const answer = await sendToTopFrame(tabId, { type: 'helper:display-suspend' });
		if (!answer || !answer.ok || !answer.settings) return null;
		const documentId = answer.style?.documents?.[0];
		if (answer.first) {
			try { await updateDisplayCss('removeCSS', tabId, recordedDisplayStyle(answer.settings, answer.style)); }
			catch (err) {
				const target = documentId ? { documentId } : { frameId: 0 };
				await chrome.tabs.sendMessage(tabId, { type: 'helper:display-resume', serial: answer.serial }, target).catch(() => {});
				return null;
			}
		}
		await sleep(PAGE_VIEW_SETTLE_MS);
		return { tabId, serial: answer.serial, documentId };
	} catch (err) { return null; }
}

/* Ends one suspension. The rules go back only when the last overlapping one
   ends and the page still holds the settings that were taken off; a change
   the person made meanwhile stands. */
function restoreDisplay(hold) {
	if (!hold) return Promise.resolve();
	return inDisplayOrder(hold.tabId, () => putDisplayBack(hold));
}

async function putDisplayBack(hold) {
	try {
		const target = hold.documentId ? { documentId: hold.documentId } : { frameId: 0 };
		const answer = await chrome.tabs.sendMessage(hold.tabId, { type: 'helper:display-resume', serial: hold.serial }, target);
		if (!answer || !answer.resumed || !answer.settings) return;
		try { await updateDisplayCss('insertCSS', hold.tabId, recordedDisplayStyle(answer.settings, answer.style)); }
		catch (err) { await chrome.tabs.sendMessage(hold.tabId, { type: 'helper:display-record', settings: null }, target).catch(() => {}); }
	} catch (err) { /* a page that unloaded has no display changes to restore */ }
}

/* Sets aside everything that changes how the page looks, the view and the
   display changes, for a capture that measures colours. One settle covers both. */
async function suspendPageChanges(tabId) {
	const [view, display] = await Promise.all([suspendPageView(tabId), suspendDisplay(tabId)]);
	return { view, display };
}

async function restorePageChanges(holds) {
	await Promise.all([restorePageView(holds.view), restoreDisplay(holds.display)]);
}

/* Runs a capture that measures colours with the page view and the display
   changes set aside and ends the suspension afterwards, whether or not the
   capture succeeds. */
async function withPageViewOff(tabId, capture) {
	const holds = await suspendPageChanges(tabId);
	try {
		return await capture();
	} finally {
		await restorePageChanges(holds);
	}
}

let captureQueue = Promise.resolve();

/* `around`, where given, runs its `before` after the wait and just ahead of
   the capture, and its `after` once the capture has settled either way.
   captureVisibleTab shoots whatever tab is in front of the window, and the
   auditor can switch tabs while a scan waits here. So the capture names the
   tab it means, and is refused unless that tab is in front both just before
   the shot and once it is taken: a picture of another tab never becomes
   this page's evidence. */
function throttledCapture(tab, around) {
	if (!tab || typeof tab !== 'object' || !Number.isInteger(tab.id)) {
		return Promise.reject(new Error('A capture must name the tab it is for.'));
	}
	const windowId = tab.windowId;
	const tabInFront = async () => {
		if (await capturedTabId(windowId) !== tab.id) {
			throw codedError('screenshot-tab-changed', ScannerContent.text('error.screenshotTabChanged'));
		}
	};
	const run = async () => {
		const wait = lastCaptureAt + CAPTURE_INTERVAL_MS - Date.now();
		if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
		lastCaptureAt = Date.now();
		// Evidence hides the page controls. Focus comparisons exclude their pixels.
		const cardTabId = around?.preservePageUi ? null : tab.id;
		if (cardTabId) { try { await sendToTab(cardTabId, { type: 'card:conceal' }); } catch (err) { /* no card */ } }
		// The tab-stop recording bar is the Scanner's own control too.
		const barTabId = around?.preservePageUi ? null : await capturedTabId(windowId);
		if (barTabId !== null) { try { await sendToFrame(barTabId, 0, { type: 'helper:bar-conceal' }); } catch (err) { /* no helper on the page */ } }
		try {
			if (around && around.before) await around.before();
			await tabInFront();
			const shot = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
			await tabInFront();
			return shot;
		} finally {
			if (around && around.after) { try { await around.after(); } catch (err) { /* the page has gone */ } }
			if (cardTabId) { try { await sendToTab(cardTabId, { type: 'card:reveal' }); } catch (err) { /* no card */ } }
			if (barTabId !== null) { try { await sendToFrame(barTabId, 0, { type: 'helper:bar-reveal' }); } catch (err) { /* no helper on the page */ } }
		}
	};
	const next = captureQueue.then(run, run);
	captureQueue = next.catch(() => { /* keep later captures unblocked */ });
	return next;
}

// The tab captureVisibleTab will shoot: the active tab of that window.
async function capturedTabId(windowId) {
	try {
		const [tab] = await chrome.tabs.query(Number.isInteger(windowId) ? { active: true, windowId } : { active: true, lastFocusedWindow: true });
		return tab && Number.isInteger(tab.id) ? tab.id : null;
	} catch (err) { return null; }
}

/* Crop the captured viewport image to the highlighted element plus its
   annotation card, with a context margin, honouring device pixel ratio.
   `marginCssPx` defaults to the element-capture context margin; an
   auditor-drawn region crops exactly what was selected (margin 0).

   Storage headroom: crops are downscaled to
   CROP_MAX_EDGE_PX on the longest edge (high-DPI captures can be 2–3× the
   CSS size with no legibility gain in a report) and encoded as BOTH PNG and
   JPEG, keeping whichever is smaller — JPEG q0.9 wins by a large margin on
   big screenshot regions while PNG stays best for small flat crops. JPEG
   was chosen over WebP because python-docx embeds it natively; the review
   found WebP's extra ~25–30% saving is not worth a generator-side
   conversion dependency. */
async function cropCapture(dataUrl, rect, dpr, viewport, marginCssPx) {
	const margin = typeof marginCssPx === 'number' ? marginCssPx : CROP_MARGIN_CSS_PX;
	const blob = await (await fetch(dataUrl)).blob();
	const bitmap = await createImageBitmap(blob);
	// The bitmap covers the viewport at device resolution; the scale comes
	// from the bitmap itself in case dpr and capture size disagree.
	const { sx, sy, width, height } = ScannerEvidence.cropBoundsFor(rect, bitmap, viewport, dpr, margin);
	const scale = Math.min(1, CROP_MAX_EDGE_PX / Math.max(width, height));
	const outWidth = Math.max(1, Math.round(width * scale));
	const outHeight = Math.max(1, Math.round(height * scale));
	const canvas = new OffscreenCanvas(outWidth, outHeight);
	const ctx = canvas.getContext('2d');
	// A crop clamped at the viewport edge can leave transparent pixels,
	// which JPEG would turn black — fill white first.
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, outWidth, outHeight);
	ctx.drawImage(bitmap, sx, sy, width, height, 0, 0, outWidth, outHeight);
	bitmap.close();
	const png = await canvas.convertToBlob({ type: 'image/png' });
	const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: CROP_JPEG_QUALITY });
	return blobToDataUrl(jpeg.size < png.size ? jpeg : png);
}

// The tag strip names the rule in words, as the finding card does; an axe
// rule id is code vocabulary and stays off the evidence. With `withSources`
// each tag is { source, text }, so the card settings choose chips by where
// a tag came from and never by its wording.
function captureTagsForFinding(finding, withSources) {
	const tags = (finding.wcagCriteria || []).map(c => ({ source: 'criterion', text: `WCAG ${c.wcag}` }));
	if (finding.advisory) tags.push({ source: 'bestPractice', text: 'Best practice' });
	const ruleName = String(finding.axeHelp || '').trim();
	if (ruleName) tags.push({ source: 'rule', text: ScannerNormalise.toBritishEnglish(ruleName) });
	tags.push({ source: 'date', text: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) });
	return withSources ? tags : tags.map(tag => tag.text);
}

/* The chips one card shows, with the element, page and tool chips this
   capture can name. */
function chipTagsFor(sourced, annotation, extras) {
	const source = chipSourcesFor(sourced, extras);
	return ScannerPalette.annotationChipTexts(source.sourced, annotation, source.extras);
}

/* Every tag a card could show, kept by source, so a staged card can choose
   its chips again when the card settings change. */
function chipSourcesFor(sourced, extras) {
	const more = extras || {};
	return {
		sourced: Array.isArray(sourced) ? sourced : [],
		extras: { element: more.element, page: more.page, tool: ScannerFinding.TOOL_NAME },
	};
}

/* The page's name for the page chip: its path, or its host for the root. */
function pageChipText(pageUrl) {
	try {
		const url = new URL(pageUrl);
		return url.pathname && url.pathname !== '/' ? url.pathname : url.host;
	} catch (err) { return ''; }
}

/* The element chip: the announced role and name where the engine read
   them, else the selector. */
function elementChipText(occurrence) {
	const announced = occurrence && occurrence.announced;
	if (announced && (announced.role || announced.name)) {
		return [announced.role, announced.name].filter(Boolean).join(' ');
	}
	return String((occurrence && occurrence.target) || '');
}

/* The annotation settings as stored, read once before any payload is
   built: a cold worker holds nothing in memory, so every capture route
   awaits this read rather than trusting a cache. */
async function annotationSettingsNow() {
	const settings = await panelSettingsSnapshot();
	return { annotationStyle: settings.annotationStyle, annotationCard: settings.annotationCard };
}

function capturePayloadFor(finding, occurrence, includeTags, annotation) {
	const element = occurrence;
	if (!element || !element.target) return null;
	const chipSources = chipSourcesFor(captureTagsForFinding(finding, true), {
		element: elementChipText(element),
		page: pageChipText(finding.pageUrl),
	});
	return {
		// An element inside an iframe cannot be reached from the top
		// document — highlight its containing frame instead, with the
		// annotation card still carrying the error description.
		selector: element.frame || element.target,
		// Scrolling inside that frame still moves the element in the picture.
		framed: element.frame ? { path: element.targetPath, frame: element.frame, selector: element.target } : null,
		// The card reads compact like the panel: the problem clause only.
		// The stored finding and every export keep the full sentence.
		description: ScannerDescriptions.firstClause(finding.description),
		tags: ScannerPalette.annotationChipTexts(chipSources.sourced, annotation, chipSources.extras),
		chipSources,
		includeTags,
		// Shown on the annotation card for page-level issues, where a
		// highlight box would be meaningless (WAVE-style code evidence).
		codeSnippet: String(element.html || '').slice(0, 300),
		annotation,
	};
}

/* Drawing on, scrolling and shooting the page is one turn: a second capture,
   a highlight or a walker step that scrolled it meanwhile would put another
   element in the picture. An action inside a turn never takes one itself. */
let pageTurns = Promise.resolve();
function takePageTurn(action) {
	const turn = pageTurns.then(action);
	pageTurns = turn.catch(() => { /* keep later turns unblocked */ });
	return turn;
}

function captureFindingScreenshot(...args) {
	return takePageTurn(() => captureFindingInTurn(...args));
}

/* A picture is kept only where the page stood still from the drawing to the
   shot. The auditor can scroll at any moment, so a moved page is drawn on and
   shot again. An element that never stops moving, such as one in a carousel,
   is taken as it was on the last try. */
const CAPTURE_TRIES = 3;

async function captureFindingInTurn(tab, finding, includeTags, occurrenceId, elementIndex) {
	const selected = ScannerFinding.occurrenceForAction(finding, occurrenceId, elementIndex);
	if (!selected) return { ok: false, error: ScannerContent.text('occurrence.chooseCaptureElement') };
	const payload = capturePayloadFor(finding, selected.occurrence, includeTags, await annotationSettingsNow());
	if (!payload) return codedFailure('screenshot-no-element', ScannerContent.text('error.screenshotNoElement'));
	let prep;
	let shot;
	for (let left = CAPTURE_TRIES; left > 0; left -= 1) {
		try {
			prep = await sendToTab(tab.id, { type: 'scanner:prepare-capture', payload });
		} catch (err) {
			// The page navigated mid-scan — degrade to no screenshot rather than
			// failing the whole scan over one capture.
			return screenshotFailure(err);
		}
		if (!prep || !prep.ok) return codedFailure('screenshot-overlay', (prep && prep.error) || ScannerContent.text('error.screenshotOverlay'));
		let stand = null;
		try {
			shot = await throttledCapture(tab);
			stand = await sendToTab(tab.id, { type: 'scanner:capture-still' }).catch(() => null);
		} catch (err) {
			await clearCaptureOverlay(tab.id);
			return screenshotFailure(err);
		}
		if (!stand || (stand.still !== false && (!stand.moved || left === 1))) break;
		if (left === 1) {
			await clearCaptureOverlay(tab.id);
			return codedFailure('screenshot-page-moved', ScannerContent.text('error.screenshotPageMoved'));
		}
	}
	try {
		const view = await pageViewRecordOn(tab.id);
		// The throttle can hold a capture back for up to a second, and the tab
		// may navigate in that gap — attaching another page's pixels to this
		// finding would be worse than attaching nothing, so a tab whose URL no
		// longer matches the finding's page fails the capture instead. Guards
		// every capture path (scan loop, recapture, helper log, contrast).
		let liveUrl = '';
		try {
			const live = await chrome.tabs.get(tab.id);
			liveUrl = (live && live.url) || '';
		} catch (err) { liveUrl = ''; }
		const wantedUrl = finding.pageUrl || tab.url || '';
		if (ScannerSamplePlan.normalisePageUrl(liveUrl) !== ScannerSamplePlan.normalisePageUrl(wantedUrl)) {
			return codedFailure('screenshot-page-changed', ScannerContent.text('error.screenshotPageChanged'));
		}
		const cropped = await cropCapture(shot, prep.rect, prep.dpr, prep.viewport);
		return { ok: true, dataUrl: cropped, occurrenceId: selected.id, view };
	} catch (err) {
		return screenshotFailure(err);
	} finally {
		await clearCaptureOverlay(tab.id);
	}
}

async function clearCaptureOverlay(tabId) {
	try { await sendToTab(tabId, { type: 'scanner:clear-overlay', keepTextSize: true }); } catch (err) { /* page may have navigated */ }
}

// ---- Scan orchestration ----

async function scanActiveTab() {
	const tab = await activeScannableTab();
	const result = await scanTab(tab);
	// Where the auditor asked for it, the page's images are read once the
	// scan's result is in; the result is returned without waiting for them.
	if (result && result.ok === true) aiVisionAutoAfterScan(tab);
	return result;
}

async function autoDriveCancelled() {
	const { autoDriveCancel } = await chrome.storage.local.get('autoDriveCancel');
	return autoDriveCancel === true;
}

// One record per real page: fragment identifiers (#section) never denote a
// different page, so they are stripped before URLs become session keys.
// Delegates to the one exported hash-strip helper so this technique cannot
// drift between the worker, the panel and the sample-plan logic.
function pageKeyFor(url) {
	return ScannerSamplePlan.stripFragment(url);
}

/* Per-tab scan mutex: every scan of a tab — manual, auto-drive, sitemap
   scoring or the background recording pass — queues through one lock keyed
   by tab id, so two scans can never interleave their injection, axe run and
   session writes on the same tab. In-memory is enough: a scan in flight
   dies with the worker anyway, and a fresh worker starts with no scans. */
const withTabScanLock = ScannerHelpers.createKeyedLock();

async function scanTab(tab, opts) {
	return withTabScanLock(tab.id, () => runScanPipeline(tab, opts));
}

// The pipeline itself — call scanTab, not this, unless already holding the
// tab's scan lock (scanRecordingCandidate re-checks its guard under it).
async function runScanPipeline(tab, opts) {
	/* The panel's top scan status narrates the scan the auditor asked for.
	   A background recording scan passes quietStatus so it stays silent
	   there — its own candidate row carries the signal — and so it cannot
	   disable the Scan this page button while the auditor is browsing. */
	await assertPageTouchAllowed();
	const since = opts?.since;
	const started = await getSession(since && typeof stampedSessionKey === 'function' ? stampedSessionKey(since) : undefined, since);
	const stopIfCleared = cleared => {
		if (cleared) throw codedError('scan-cleared', ScannerContent.text('error.scanCleared'));
	};
	if (since) stopIfCleared(ScannerSessionMerge.wasCleared(started));
	if (await tabDocumentWorkability(tab) === 'pdf-page') {
		throw codedError('pdf-page', ScannerContent.text('page.pdf'));
	}
	const { panelSettings } = await chrome.storage.local.get('panelSettings');
	const screenshotsOff = panelSettings?.scanScreenshots === false;
	const autoScreenshots = !screenshotsOff && !opts?.skipCapture;
	const quiet = !!(opts && opts.quietStatus);
	const reportScanState = patch => (quiet ? Promise.resolve() : setScanState(patch));
	// A scan clears and draws overlays and captures the tab, which an image
	// reading in progress also does, so the reading stops after the image in
	// hand and keeps what it has read for its own page.
	if (aiVisionController) aiVisionController.abort();
	await reportScanState({ phase: 'injecting', tabUrl: tab.url, done: 0, total: 0, error: null });
	try {
		await ensureContentScript(tab.id);
	} catch (err) {
		// The AT-safe refusal carries its own line and reason.
		if (err && err.reason === AT_SAFE_REASON) throw err;
		throw codedError('scan-unreachable', ScannerContent.text('error.scanUnreachable'), err);
	}
	// Give every subframe the engine so the top-frame run can descend into
	// cross-origin iframes (see ensureFrameAxe).
	await ensureFrameAxe(tab.id);

	await reportScanState({ phase: 'running' });
	let axeResponse = null;
	try {
		// Only a page scan records which states were open as the page's own;
		// a state scan must leave that record as the page scan wrote it.
		axeResponse = await sendToTab(tab.id, { type: 'scanner:run-axe', recordBase: !(opts && opts.state) });
	} catch (err) {
		throw codedError('scan-no-results', ScannerContent.text('error.scanNoResults'), err);
	}
	if (!axeResponse || !axeResponse.ok) {
		throw codedError('scan-no-results', ScannerContent.text('error.scanNoResults'), (axeResponse && axeResponse.error) || 'The scan did not return any results.');
	}
	// Detection is additive: if the page navigates between the axe run and
	// this call, degrade to no detections rather than failing a scan whose
	// findings already exist.
	let elementResponse = null;
	try {
		elementResponse = await sendToTab(tab.id, { type: 'scanner:detect-elements' });
	} catch (err) { /* page gone mid-scan — findings still stand */ }
	const detectedElements = (elementResponse && elementResponse.ok) ? elementResponse.elements : [];
	// Advisory content-authoring signals — never auto-ticks
	// anything, just surfaced as a prompt on the guided authoring step.
	const detectedAuthoringSignals = (elementResponse && elementResponse.ok && Array.isArray(elementResponse.authoringSignals))
		? elementResponse.authoringSignals
		: [];
	// Cheap "manual checks suggested" pseudo-rules (generic link text,
	// CAPTCHA, paste-blocking, placeholder contrast), already in axe-rule
	// shape from shared/check-detect.js; normalised below alongside the real
	// axe incomplete results so they ride the same needs-review pipeline.
	const detectedManualCheckRules = (elementResponse && elementResponse.ok && Array.isArray(elementResponse.manualCheckRules))
		? elementResponse.manualCheckRules
		: [];
	// Advisory content-style pseudo-rules (shared/content-style.js) — the
	// layout-reading sibling of check-detect, run unconditionally in every
	// scan mode on the check-detect precedent: cheap, no extra injection,
	// same needs-review pipeline. Detection is advisory, so a failed read
	// simply means no readability reminders for this scan.
	try {
		const styleResponse = await sendToTab(tab.id, { type: 'scanner:content-style' });
		if (styleResponse && styleResponse.ok && Array.isArray(styleResponse.manualCheckRules)) {
			styleResponse.manualCheckRules.forEach(rule => { if (rule) detectedManualCheckRules.push(rule); });
		}
	} catch (err) { /* page gone mid-scan — the scan and its findings still stand */ }
	// Automatic target-size check: the same pure
	// 2.5.8 geometry the Target size overlay uses, run on every ordinary scan
	// and packaged as an advisory pseudo-rule for the needs-review pipeline —
	// the exceptions geometry cannot see stay the auditor's judgement. The
	// screenshot-free sitemap-scoring pass skips it (scoring needs counts,
	// not review items), and a mid-scan navigation degrades to no check
	// rather than failing the scan.
	if (!(opts && opts.skipCapture)) {
		try {
			await ensureHelperScript(tab.id);
			const targetsResponse = await sendToTopFrame(tab.id, { type: 'helper:targets-scan', draw: false });
			if (targetsResponse && targetsResponse.ok && targetsResponse.result) {
				const rule = ScannerTargetSize.manualCheckRuleFor(targetsResponse.result);
				if (rule) detectedManualCheckRules.push(rule);
			}
		} catch (err) { /* target sizing is additive — the scan still stands */ }
	}
	// Pseudo-rules handed in by an orchestrating caller (currently the
	// 320 px reflow scan's scanner-reflow rule): already in axe-rule shape,
	// concatenated with the detected rules so they ride the same
	// needs-review path — normalisation, the state-label stamp and the
	// base-scan dedupe apply to them like everything else in this run.
	if (opts && Array.isArray(opts.extraManualCheckRules)) {
		opts.extraManualCheckRules.forEach(rule => { if (rule) detectedManualCheckRules.push(rule); });
	}

	const session = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
	stopIfCleared(ScannerSessionMerge.wasCleared(session));
	session.browser = session.browser || browserInfo();
	const pageKey = pageKeyFor(tab.url);
	const context = {
		pageUrl: pageKey,
		pageTitle: axeResponse.pageTitle || tab.title || '',
		browser: session.browser,
		descriptions: ScannerDescriptions.DESCRIPTIONS,
		recommendations: ScannerRecommendations.RECOMMENDATIONS,
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		// Rules that need a person's judgement: their violations become
		// needs-review items, never confirmed findings (shared/axe-rules.js).
		reviewRuleIds: ScannerAxeRules.DEMOTED_RULE_IDS,
		capturedAt: new Date().toISOString(),
	};
	const { findings, needsReview } = ScannerNormalise.normaliseAxeResults(axeResponse.results, context);
	// Pseudo-rules ride the same normaliser as a fake axe result with no
	// violations, so they come out in the exact needs-review finding shape —
	// same status, same checkGuidance/workbenchQuestions lookup against
	// context.reviewGuidance — as a genuine axe "incomplete" result.
	const detectorReview = ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: detectedManualCheckRules }, context).needsReview;
	let nextFindings = findings.concat(needsReview, detectorReview);

	// A state scan (opts.state) records the page with a state open: every
	// finding is stamped with the state's label and id, and element
	// instances the page scan or another scanned state open at the same
	// time already holds are removed so the state contributes only what it
	// revealed.
	const stateScan = normaliseScanState(opts && opts.state);
	let removedElementCount = 0;
	let removedFindingCount = 0;
	let alsoOnPage = [];
	let stateRecordIndex = -1;
	let stateRecordMatch = null;
	if (stateScan) {
		const storedStates = scannedStatesOf(session, pageKey);
		const resolved = ScannerStateScan.resolveStateRecord(storedStates, stateScan);
		stateRecordMatch = resolved.match;
		stateRecordIndex = resolved.match ? (session.pages[pageKey].states || []).indexOf(resolved.match) : -1;
		const oldId = resolved.id;
		const oldLabel = resolved.match ? String(resolved.match.label || '').trim() : '';
		// A detected scan of a state first scanned by hand takes the detected
		// id; otherwise the stored record's id and label stand, so decisions
		// carry over.
		const adoptDetected = !!resolved.match && ScannerStateScan.isManualStateId(resolved.id)
			&& !ScannerStateScan.isManualStateId(stateScan.id);
		if (!adoptDetected) stateScan.id = resolved.id;
		stateScan.label = resolved.label;
		stateScan.signature = resolved.signature || stateScan.signature;
		if (resolved.match) {
			// Stored findings carry the resolved label and id before the rescan
			// reconciles against them, which matches by label.
			session.findings.forEach(f => {
				if (f.pageUrl !== pageKey || f.source === 'helper' || f.source === 'observation') return;
				if (!findingInState(f, oldId, oldLabel)) return;
				f.stateLabel = stateScan.label;
				f.stateId = stateScan.id;
				if (stateScan.signature) f.stateSignature = stateScan.signature;
			});
		}
		nextFindings.forEach(f => {
			f.stateLabel = stateScan.label;
			f.stateId = stateScan.id;
			if (stateScan.signature) f.stateSignature = stateScan.signature;
		});
		const holders = [{ holder: 'page', findings: session.findings.filter(f => f.pageUrl === pageKey && !f.stateLabel && !f.source) }];
		stateScan.openWith.forEach(otherId => {
			if (otherId === stateScan.id) return;
			const entry = storedStates.find(state => ScannerStateScan.stateIdOf(state) === otherId);
			if (!entry) return;
			holders.push({
				holder: otherId,
				findings: session.findings.filter(f => f.pageUrl === pageKey && !f.source && findingInState(f, otherId, entry.label)),
			});
		});
		// What the auditor recorded in this state stays in it, even where the
		// page or another open state now holds the same failure.
		const own = session.findings.filter(f => f.pageUrl === pageKey && !f.source && findingInState(f, stateScan.id, stateScan.label));
		const deduped = ScannerStateScan.dedupeAgainstHolders(nextFindings, holders, own);
		nextFindings = deduped.findings;
		removedElementCount = deduped.removedElementCount;
		removedFindingCount = deduped.removedFindingCount;
		alsoOnPage = deduped.alsoOnPage;
	}
	const previousPage = session.pages[pageKey];
	const sourcePageId = previousPage && previousPage.sourcePageId
		? previousPage.sourcePageId
		: opaqueIdentity('page');
	nextFindings.forEach(finding => { finding.sourcePageId = sourcePageId; });
	const reconciled = ScannerScanReconcile.reconcileRescan(
		session.findings,
		nextFindings,
		pageKey,
		stateScan ? stateScan.label : ''
	);
	nextFindings = reconciled.findings;
	// Decisions that now wait on occurrences the auditor has not seen are
	// named in the completion status as well as on each item.
	const reopenedDecisions = Number(reconciled.reopened || 0);
	nextFindings.forEach(finding => {
		const hasExistingScreenshotState = !!(
			finding.screenshot
			|| finding.screenshotError
			|| ScannerEvidence.normaliseScreenshotState(finding.screenshotState)
		);
		const screenshotEvidence = ScannerEvidence.screenshotEvidenceFor(finding);
		const state = screenshotsOff && !finding.screenshot
			? ScannerEvidence.SCREENSHOT_STATES.NOT_REQUIRED
			: hasExistingScreenshotState
			? screenshotEvidence.state
			: (finding.status === 'needsReview' && !(finding.resolution && finding.resolution.outcome === 'finding')
				? ScannerEvidence.SCREENSHOT_STATES.NOT_REQUIRED
				: ScannerEvidence.SCREENSHOT_STATES.LOST);
		ScannerEvidence.applyScreenshotState(finding, state, screenshotsOff && !finding.screenshot ? '' : screenshotEvidence.reason);
	});

	session.engineVersion = (axeResponse.results.testEngine && axeResponse.results.testEngine.version) || session.engineVersion;
	// A rescan replaces only its own state's previous SCAN results for the
	// page: a page scan replaces unlabelled scan findings (state findings
	// survive, rescannable through their own route), and a state scan
	// replaces only findings carrying the same state label. Findings logged
	// by the manual test helpers or as observations are the auditor's own
	// work and always survive.
	const stays = f => {
		if (f.pageUrl !== pageKey) return true;
		if (f.source === 'helper' || f.source === 'observation') return true;
		if (stateScan) return !findingInState(f, stateScan.id, stateScan.label);
		return !!f.stateLabel;
	};
	const { pictureKey } = ScannerScanReconcile;
	const readPictures = new Set(session.findings.map(pictureKey));
	const pageBefore = session.findings.filter(f => f.pageUrl === pageKey);
	session.findings = session.findings.filter(stays).concat(nextFindings);

	// This scan's surviving results (post-dedupe for a state scan): the
	// capture loop, the page/state record counts and the state summary all
	// read these, never the pre-dedupe arrays.
	const survivingViolations = nextFindings.filter(f => f.status !== 'needsReview');
	const stateViolationCount = survivingViolations.filter(f => !f.advisory).length;
	const stateNeedsReviewCount = nextFindings.length - survivingViolations.length;
	if (stateScan) {
		// A state scan leaves the page record's own fields alone – scannedAt,
		// counts, element inventory, authoring signals, consistency and the
		// states open at the page scan: it writes its own entry on the states
		// list, and the references other entries hold are pruned below.
		const existing = session.pages[pageKey] || { url: pageKey, title: context.pageTitle };
		const entry = {
			label: stateScan.label,
			signature: stateScan.signature,
			scannedAt: context.capturedAt,
			violationCount: stateViolationCount,
			needsReviewCount: stateNeedsReviewCount,
			elementTypes: detectedElements.map(e => e.type),
			elementDetail: detectedElements,
			id: stateScan.id,
			kind: stateScan.kind,
			origin: stateScan.origin,
			openWith: stateScan.openWith.filter(id => id !== stateScan.id),
			alsoOnPage,
			sharedInstanceCount: removedElementCount,
			sharedFindingCount: removedFindingCount,
		};
		const trigger = stateScan.trigger || (stateRecordMatch && stateRecordMatch.trigger) || null;
		if (trigger) entry.trigger = trigger;
		const existingStates = Array.isArray(existing.states) ? existing.states.slice() : [];
		// The resolved record is replaced in place, even when its id changes
		// from a manual one to the detected one.
		const replaceAt = stateRecordIndex !== -1 && existingStates[stateRecordIndex] === stateRecordMatch ? stateRecordIndex : -1;
		let nextStates;
		if (replaceAt !== -1) {
			existingStates[replaceAt] = entry;
			const oldId = ScannerStateScan.stateIdOf(stateRecordMatch);
			nextStates = oldId === entry.id ? existingStates : existingStates.map(state => (state === entry ? state : Object.assign({}, state, {
				openWith: (state.openWith || []).map(id => (id === oldId ? entry.id : id)),
				alsoOnPage: (state.alsoOnPage || []).map(ref => (ref.holder === oldId ? Object.assign({}, ref, { holder: entry.id }) : ref)),
			})));
		} else {
			nextStates = ScannerStateScan.upsertStateEntry(existingStates, entry);
		}
		session.pages[pageKey] = Object.assign({}, existing, {
			sourcePageId,
			identityVersion: ScannerScanReconcile.IDENTITY_VERSION,
			states: nextStates,
		});
	} else {
		// A page rescan keeps the page's recorded states – they are the
		// auditor's own labelled scans, rescanned through their own route and
		// removed with the page's results.
		const previousStates = session.pages[pageKey] && session.pages[pageKey].states;
		session.pages[pageKey] = {
			sourcePageId,
			identityVersion: ScannerScanReconcile.IDENTITY_VERSION,
			url: pageKey,
			title: context.pageTitle,
			scannedAt: context.capturedAt,
			elementTypes: detectedElements.map(e => e.type),
			elementDetail: detectedElements,
			authoringSignals: detectedAuthoringSignals,
			// Cross-sample consistency snapshot — compared across
			// the sample by the site-wide consistency step; Scanner-internal.
			consistency: (elementResponse && elementResponse.ok && elementResponse.consistency) || null,
			violationCount: findings.filter(f => !f.advisory).length,
			needsReviewCount: needsReview.length + detectorReview.length,
		};
		if (Array.isArray(previousStates)) session.pages[pageKey].states = previousStates;
		// The states open while the page scan ran: its results cover them,
		// so they are never offered or counted as unscanned, across a
		// reload, a worker restart or a return to the page. Kept on the
		// page record only, never exported.
		session.pages[pageKey].openAtScan = openStateIdsOf(axeResponse.stateReading);
	}
	// A reference to a failure its holder no longer has, after this scan
	// replaced that holder's results, goes, and the counts follow.
	if (Array.isArray(session.pages[pageKey].states)) {
		session.pages[pageKey].states = ScannerStateScan.pruneStateReferences(
			session.pages[pageKey].states,
			session.findings.filter(f => f.pageUrl === pageKey),
			pageBefore
		);
	}
	const stored = await setSession(session);
	stopIfCleared(stored === null);
	// A picture taken again after this scan read the audit is not on any new
	// finding yet. What no finding can hold is named in the completion status.
	const replaced = ScannerSessionMerge.replacedFindings(session);
	const missed = replaced.filter(f => f.screenshotRetaken && !readPictures.has(pictureKey(f)) && !stays(f) && !session.findings.some(kept => pictureKey(kept) === pictureKey(f)));
	if (missed.length) {
		const fresh = session.findings.filter(f => !stays(f));
		fresh.forEach(f => ScannerScanReconcile.carryPictures(missed.filter(before => before.ruleId === f.ruleId), [f], true));
		if (missed.some(f => fresh.some(kept => pictureKey(kept) === pictureKey(f)))) stopIfCleared(await setSession(session) === null);
	}
	const dropped = ScannerScanReconcile.droppedWork(replaced, session.findings);

	// Auto-capture evidence screenshots for violations, sequentially. The
	// sitemap-scoring pass (see scoreCandidatePage) skips this entirely —
	// scoring only needs the counts, and a scored page the auditor keeps is
	// rescanned for real before it carries evidence.
	const includeTags = session.settings.includeTagStrip !== false;
	// A reflow run also captures its scanner-reflow check's evidence NOW,
	// while the page really is 320 px wide: the check rides the needs-review
	// path (normally no auto-capture), but its screenshot is only honest at
	// this width — a capture after the window is restored would shoot the
	// page at its normal width and disprove the finding it is filed on.
	const reflowChecks = (stateScan && stateScan.label === ScannerReflowScan.REFLOW_LABEL)
		? nextFindings.filter(f => f.ruleId === 'scanner-reflow')
		: [];
	// The same holds for the 200% text check: only now is the text enlarged.
	const textResizeChecks = (stateScan && stateScan.label === ScannerTextResize.TEXT_RESIZE_LABEL)
		? nextFindings.filter(f => f.ruleId === 'scanner-text-resize')
		: [];
	// A picture the auditor took again is theirs to replace, never a scan's.
	const toCapture = autoScreenshots
		? survivingViolations.concat(reflowChecks, textResizeChecks).filter(f => !(f.screenshot && f.screenshotRetaken))
		: [];
	if (toCapture.length) await reportScanState({ phase: 'capturing', done: 0, total: toCapture.length });
	// An orchestrating caller that shows its own progress (the recording
	// candidate rows) is told when the capture phase starts, so it can warn
	// the auditor to stay on the page while screenshots are taken.
	if (toCapture.length && opts && typeof opts.onCaptureStart === 'function') {
		try { await opts.onCaptureStart(toCapture.length); }
		catch (err) { /* progress reporting must never fail a scan */ }
	}
	const taken = new Set();
	for (let i = 0; i < toCapture.length; i++) {
		// Auto-drive cancellation also interrupts a page's capture run, so
		// "Stop scanning" responds within a capture or two, not per page.
		if (opts && opts.cancelCheck && await opts.cancelCheck()) break;
		const representative = ScannerFinding.representativeOccurrenceFor(toCapture[i]);
		const result = await captureFindingScreenshot(
			tab,
			toCapture[i],
			includeTags,
			representative && representative.id,
			representative && representative.index
		);
		if (result.ok) {
			ScannerEvidence.markScreenshotCaptured(toCapture[i], result.dataUrl, includeTags, result.view);
			toCapture[i].screenshotOccurrenceId = result.occurrenceId;
			taken.add(toCapture[i].id);
		} else if (toCapture[i].screenshot) {
			// The picture carried over from the last scan still stands.
		} else if (toCapture[i].ruleId === 'scanner-text-resize' || toCapture[i].ruleId === 'scanner-reflow') {
			// A retry would shoot the page at its restored normal width or
			// text size, so a failed reflow or 200% text capture is
			// unsupported (alternative-evidence route), never retryable.
			ScannerEvidence.applyScreenshotState(toCapture[i], ScannerEvidence.SCREENSHOT_STATES.UNSUPPORTED, result.error);
		} else {
			ScannerEvidence.markScreenshotFailure(toCapture[i], result.error, result.code);
		}
		await reportScanState({ phase: 'capturing', done: i + 1, total: toCapture.length });
	}
	// The capture loop can run for seconds, during which a global command or
	// another handler may have written the session. Re-read and patch only the
	// screenshot fields onto the fresh copy rather than writing back the stale
	// in-memory object and clobbering that concurrent change (lost update).
	if (toCapture.length) {
		const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
		stopIfCleared(ScannerSessionMerge.wasCleared(fresh));
		const byId = new Map(fresh.findings.map(f => [f.id, f]));
		toCapture.forEach(captured => {
			const target = byId.get(captured.id);
			if (!target || (target.screenshot && target.screenshotRetaken)) return;
			if (taken.has(captured.id)) {
				if (!ScannerFinding.occurrenceForAction(target, captured.screenshotOccurrenceId, -1)) return;
				ScannerEvidence.markScreenshotCaptured(target, captured.screenshot, captured.screenshotIncludesTags, captured.screenshotView);
				target.screenshotOccurrenceId = captured.screenshotOccurrenceId;
			} else if (captured.screenshotError && !target.screenshot) {
				// Carry the loop's own classification across (a reflow check
				// records unsupported, not failed) rather than re-deriving it
				// from the error text.
				ScannerEvidence.applyScreenshotState(target, ScannerEvidence.screenshotStateFor(captured), captured.screenshotError);
			}
		});
		stopIfCleared(await setSession(fresh) === null);
	}

	// Canvas contrast sampler (assisted evidence): for each color-contrast
	// needs-review finding on this page, measure a contrast bracket from real
	// pixels and attach it as assisted evidence. Gated on the same
	// screenshot-capture flag as the loop above — the screenshot-free
	// sitemap-scoring and background-recording scans skip it. Advisory only:
	// it never resolves a review item or logs a finding, and a failed sample
	// leaves the finding without a contrastMeasure rather than failing the scan.
	if (autoScreenshots) {
		// Measured without a picture an earlier scan took, so a new measurement
		// brings the picture it was read from.
		const contrastFindings = nextFindings
			.filter(f => f.status === 'needsReview' && f.ruleId === 'color-contrast' && f.pageUrl === pageKey)
			.map(f => (f.screenshot && !f.screenshotRetaken ? { ...f, screenshot: null } : f));
		const contrastContext = contrastFindings.length
			? await (async () => { const s = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session); return { browser: s.browser, engineVersion: s.engineVersion }; })()
			: null;
		for (let i = 0; i < contrastFindings.length; i++) {
			if (opts && opts.cancelCheck && await opts.cancelCheck()) break;
			try { await sampleContrastForFinding(tab, contrastFindings[i], contrastContext); }
			catch (err) { /* a failed sample must never fail the scan */ }
		}
		const measured = contrastFindings.filter(f => f.contrastMeasure);
		if (measured.length) {
			const freshContrast = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
			const byIdContrast = new Map(freshContrast.findings.map(f => [f.id, f]));
			measured.forEach(f => {
				const target = byIdContrast.get(f.id);
				if (!target) return;
				target.contrastMeasure = f.contrastMeasure;
				fileContrastPicture(target, f);
			});
			stopIfCleared(await setSession(freshContrast) === null);
		}
	}

	// Start watching for new page states (dialogs, menus opening) after a
	// completed scan – the page-state offer machinery only ever exists
	// on pages the auditor has scanned. Best effort: a page that cannot
	// watch simply never offers. The screenshot-free sitemap-scoring and
	// background recording scans (skipCapture) never watch.
	// A page scan marks the states open while it ran as covered by it; a
	// state scan keeps the watcher running without re-marking anything.
	if (!(opts && opts.skipCapture)) {
		if (!stateScan) {
			const ids = openStateIdsOf(axeResponse.stateReading);
			try { await applyStateOfferEvent({ type: 'base-snapshot', tabId: tab.id, pageKey, ids }); } catch (err) { /* offers only */ }
		}
		try {
			const watch = await sendToTab(tab.id, stateScan
				? { type: 'scanner:watch-states', baseline: false }
				: { type: 'scanner:watch-states' });
			if (watch && watch.ok) await applyStateOfferEvent({ type: 'armed', tabId: tab.id, pageKey });
		} catch (err) { /* page gone – no offers */ }
	}

	// A detected state scan reads the page once more: a state that closed
	// while the scan ran is named, as is the next open state still to scan.
	let closedDuringScan = false;
	let nextLabel = '';
	let remaining = null;
	if (stateScan && stateScan.kind !== 'view' && !(opts && opts.skipCapture)) {
		const probe = await probePageStates(tab.id);
		if (probe) {
			const open = labelOpenStates(probe.open);
			closedDuringScan = stateScan.origin === 'detected' && !open.some(state => state.id === stateScan.id);
			try {
				const store = await getStateOfferStore();
				const latest = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
				const record = tabStateRecord(store, tab.id);
				const usable = record && record.pageKey === pageKey ? record : null;
				const skip = coveredStateIds(latest, pageKey).concat(usable ? (usable.dismissed || []).concat(usable.presentAtBase || []) : []);
				const next = ScannerStateScan.nextStateToScan(open, skip);
				nextLabel = next ? next.label : '';
				const overview = ScannerStateScan.stateOverview(store, tab.id, pageKey, scannedStatesOf(latest, pageKey).map(stateEntrySummary), openAtScanOf(latest, pageKey));
				remaining = {
					openUnscanned: overview.open.filter(state => !state.scanned && !state.dismissed && !state.includedInPageScan
						&& !ScannerStateScan.isTransientKind(state.kind)).length,
					hintsUnscanned: overview.hints ? Number(overview.hints.total || 0) : 0,
				};
			} catch (err) { /* the summary goes without them */ }
		}
	}

	const statusCheckCount = stateScan ? stateNeedsReviewCount : nextFindings.filter(finding =>
		finding.status === 'needsReview' && ScannerGuided.isUndecidedReview(finding)).length;
	const checkCount = statusCheckCount === 1
		? ScannerContent.text('state.scan.checkOne')
		: ScannerContent.text('state.scan.checks', { count: statusCheckCount });
	let completionMessage;
	if (stateScan) {
		completionMessage = ScannerContent.text('state.scan.done', {
			page: context.pageTitle || pageKey,
			label: stateScan.label,
			findings: stateViolationCount === 1
				? ScannerContent.text('state.scan.findingOne')
				: ScannerContent.text('state.scan.findings', { count: stateViolationCount }),
			checks: checkCount,
		});
		if (removedElementCount > 0) {
			completionMessage += ' ' + (removedElementCount === 1
				? ScannerContent.text('state.scan.sharedOne')
				: ScannerContent.text('state.scan.shared', { count: removedElementCount }));
		}
		if (closedDuringScan) completionMessage += ' ' + ScannerContent.text('state.scan.closedDuring');
		else if (nextLabel) completionMessage += ' ' + ScannerContent.text('state.scan.next', { label: nextLabel });
	} else {
		completionMessage = ScannerContent.text('scan.status.completeWithCounts', {
			problems: stateViolationCount === 1
				? ScannerContent.text('scan.status.problemOne')
				: ScannerContent.text('scan.status.problemCount', { count: stateViolationCount }),
			checks: checkCount,
		});
	}
	// An orchestrating caller may append its own honest measurement line
	// (opts.statusSuffix — the reflow scan's statusLineFor) so the auditor
	// reads one coherent completion message rather than two competing ones.
	if (opts && typeof opts.statusSuffix === 'string' && opts.statusSuffix.trim()) {
		completionMessage += ` ${opts.statusSuffix.trim()}`;
	}
	if (reopenedDecisions > 0) {
		const reopenedLine = reopenedDecisions === 1
			? ScannerContent.text('scan.status.reopenedOne')
			: ScannerContent.text('scan.status.reopened', { count: reopenedDecisions });
		completionMessage += ` ${reopenedLine}`;
	}
	if (dropped.pictures) {
		completionMessage += ` ${dropped.pictures === 1
			? ScannerContent.text('scan.status.droppedPictureOne')
			: ScannerContent.text('scan.status.droppedPictures', { count: dropped.pictures })}`;
	}
	if (dropped.notes) {
		completionMessage += ` ${dropped.notes === 1
			? ScannerContent.text('scan.status.droppedNoteOne')
			: ScannerContent.text('scan.status.droppedNotes', { count: dropped.notes })}`;
	}
	stopIfCleared(ScannerSessionMerge.wasCleared(session));
	await reportScanState({ phase: 'complete', done: toCapture.length, total: toCapture.length, message: completionMessage });
	return stateScan
		? {
			ok: true,
			summary: {
				label: stateScan.label,
				id: stateScan.id,
				kind: stateScan.kind,
				violations: stateViolationCount,
				needsReview: stateNeedsReviewCount,
				removedElementCount,
				removedFindingCount,
				sharedInstanceCount: removedElementCount,
				pageTitle: context.pageTitle,
				remaining,
				nextLabel: nextLabel || null,
				closedDuringScan,
				message: completionMessage,
			},
		}
		: { ok: true, message: completionMessage };
}

// Take the auditor to the finding's page in the active tab when they are
// somewhere else, rather than refusing the action.
async function ensureTabOnPage(tab, url) {
	if (pageKeyFor(tab.url) === pageKeyFor(url)) return tab;
	await chrome.tabs.update(tab.id, { url });
	await waitForTabLoad(tab.id, 30000);
	await sleep(600);
	return chrome.tabs.get(tab.id);
}

// Retakes run in the order they were asked for, so none leaves the page
// another is about to take, and a finding keeps the last one asked for.
let retakes = Promise.resolve();
function recaptureFinding(...args) {
	const turn = retakes.then(() => retakeFinding(...args));
	retakes = turn.catch(() => { /* keep later retakes unblocked */ });
	return turn;
}

async function retakeFinding(findingId, occurrenceId, elementIndex, includeTags) {
	const session = await getSession();
	const finding = session.findings.find(f => f.id === findingId);
	if (!finding) throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	let tab = await activeScannableTab();
	tab = await ensureTabOnPage(tab, finding.pageUrl);
	await ensureContentScript(tab.id);
	const closedRefusal = await stateCaptureRefusal(tab.id, finding);
	if (closedRefusal) throw codedError('state-closed', closedRefusal);
	const result = await captureFindingScreenshot(tab, finding, includeTags, occurrenceId, elementIndex);
	if (!result.ok) {
		const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
		const target = fresh.findings.find(f => f.id === findingId);
		if (target && !target.screenshot) {
			ScannerEvidence.markScreenshotFailure(target, result.error, result.code);
			await setSession(fresh);
		}
		throw codedError(result.code, result.error);
	}
	// The navigation and capture can take many seconds, during which another
	// handler may have written the session. Re-read and patch only the
	// screenshot fields onto the fresh copy rather than writing back the
	// stale in-memory object and clobbering that concurrent change.
	const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	const target = fresh.findings.find(f => f.id === findingId);
	// The finding was removed while the capture was in flight — nothing to
	// attach the new screenshot to, so surface that rather than resurrecting it.
	// The same goes for the element the screenshot shows.
	if (!target || !ScannerFinding.occurrenceForAction(target, result.occurrenceId, -1)) {
		throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	}
	ScannerEvidence.markScreenshotCaptured(target, result.dataUrl, includeTags, result.view);
	target.screenshotOccurrenceId = result.occurrenceId;
	target.screenshotRetaken = true;
	await setSession(fresh);
	// A rescan can remove the element between that read and this write.
	if (!fresh.findings.some(f => f.id === findingId && f.screenshot === result.dataUrl)) {
		throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	}
	return { ok: true };
}

/* ---- Canvas contrast sampler (flagship) ----
   For a `color-contrast` needs-review finding, measure the real pixels behind
   the flagged text and attach a worst–best contrast bracket with an evidence
   tier. Deterministic maths over real pixels, not ML.

   How the bracket is obtained: two captures of the same viewport, one as the
   page renders and one with the flagged text made transparent. Every pixel
   that differs between them is a pixel the `color` property paints — the W3C
   ACT definition of the foreground mask — and its background value is read
   from the text-free capture. That replaces the old colour-distance exclusion,
   which dropped exactly the low-contrast backgrounds that decide a failure.

   The capture arithmetic, stated honestly: three captures per scroll position
   (as-is, text hidden, and a repeat as-is stability check taken after the
   text is restored), at CAPTURE_INTERVAL_MS = 650 ms each, so about 2.0 s per
   scroll position — against up to five captures per finding before. One
   capture set serves every flagged element visible at that scroll position.

   The tier decides what the panel OFFERS, never what it decides: a measured
   pass offers a one-click resolve, a measured fail offers a one-click log,
   and anything else — including every tripped guard — stays "check manually"
   exactly as it does today. Nothing here resolves a review item, logs a
   finding or touches severity, and a failed sample simply leaves the finding
   without a contrastMeasure rather than failing the scan. */
const CONTRAST_ELEMENT_CAP = 5;
/* The hide rule, inserted at USER origin so no author `!important` can
   partially defeat it. `transition-property: none` is the load-bearing
   part: it cancels a running transition and stops one starting, so glyphs
   vanish in the very next frame even on a page running `transition: color
   6s`, which would otherwise outrank the hide for six seconds. Chromium
   transitions `-webkit-text-fill-color` as well as `color`, so neither
   colour alone is enough. `animation: none` is deliberately NOT set —
   it would snap an animated background to its base frame and corrupt the
   mask (a page that animates is caught by the motion guards and the
   stability pair instead). The content script owns the marker attribute, so
   clearing it restores the text with or without this sheet. */
const CONTRAST_HIDE_CSS = '[data-fettle-contrast-hide], [data-fettle-contrast-hide] * {'
	+ ' color: transparent !important;'
	+ ' -webkit-text-fill-color: transparent !important;'
	+ ' transition-property: none !important;'
	+ ' }';
// Per-channel slack for the stability pair and the calibration swatch. PNG is
// lossless, so this is scaling and colour-management noise only.
const CONTRAST_STABILITY_TOLERANCE = 2;
const CONTRAST_CALIBRATION_TOLERANCE = 2;
// Scroll positions attempted per finding, so a long list of occurrences can
// never loop the capture pipeline indefinitely.
const CONTRAST_MAX_BATCHES = 4;

/* Decode one capture once and read viewport-relative CSS-pixel rects out of
   it as { data, width, height } (the shape ScannerContrast expects). CSS px
   map to bitmap resolution through the same bounds cropCapture uses, so
   the scale comes from the bitmap in case dpr and capture size disagree. No
   downscaling: contrast wants the true rendered pixels, and the three
   captures of a batch must yield identical dimensions for the same rect. */
async function captureReader(dataUrl, dpr, viewport) {
	const blob = await (await fetch(dataUrl)).blob();
	const bitmap = await createImageBitmap(blob);
	const scaleX = bitmap.width / (viewport && viewport.width ? viewport.width : bitmap.width / dpr);
	return {
		scaleX,
		read(rect) {
			const { sx, sy, width, height } = ScannerEvidence.cropBoundsFor(rect, bitmap, viewport, dpr, 0);
			const canvas = new OffscreenCanvas(width, height);
			const ctx = canvas.getContext('2d', { willReadFrequently: true });
			ctx.drawImage(bitmap, sx, sy, width, height, 0, 0, width, height);
			const image = ctx.getImageData(0, 0, width, height);
			return { data: image.data, width, height };
		},
		close() { try { bitmap.close(); } catch (err) { /* already released */ } },
	};
}

/* ---- Focus pictures for the tab-stop recorder ----
   Whether a stop shows focus is read from the screen: the top frame asks
   for a picture once focus has settled on a stop, and the same picture is
   the unfocused one for the stops before it that were photographed with
   focus on them. Only the stop's box, grown a little, is kept for each, in
   worker memory until its comparison is made. The Scanner marks stay visible
   and their bounds are excluded in both pictures. A worker restart loses what it held, and those stops keep the
   style reading the page made. */
const FOCUS_PICTURE_KEEP = 6;
// A box bigger than this many device pixels, such as a link wrapping a
// whole card, is not kept: six of them would hold tens of megabytes.
const FOCUS_PICTURE_MAX_AREA = 500000;
// The page scrolled or the layout shifted between two pictures when a box
// moved by more than this many CSS pixels, so its pixels cannot be compared.
const FOCUS_PICTURE_MOVE_PX = 0.5;
// tabId -> { generation, regions: Map(uid -> { rect, pixels, marks }) }
const focusPictureStore = new Map();

function focusRegionsFor(tabId, generation) {
	let held = focusPictureStore.get(tabId);
	if (!held || held.generation !== generation) {
		held = { generation, regions: new Map() };
		focusPictureStore.set(tabId, held);
	}
	return held.regions;
}

function readPictureBox(bitmap, box) {
	const width = box.right - box.left;
	const height = box.bottom - box.top;
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(bitmap, box.left, box.top, width, height, 0, 0, width, height);
	return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

async function focusPicture(tab) {
	if (!tab || !Number.isInteger(tab.id) || !(await tabUrlIsWorkable(tab.url))) return { ok: false };
	// captureVisibleTab shoots whatever tab is showing in the window.
	if (await capturedTabId(tab.windowId) !== tab.id) return { ok: false };
	let held = null;
	let released = null;
	let shot = null;
	let tabMoved = false;
	try {
		shot = await throttledCapture(tab, {
			preservePageUi: true,
			before: async () => {
				if (await capturedTabId(tab.windowId) !== tab.id) {
					tabMoved = true;
					throw new Error('The active tab changed before the focus picture was captured.');
				}
				held = await sendToFrame(tab.id, 0, { type: 'helper:focus-picture-hold' });
				if (!held || !held.ok) throw new Error('The page is not recording');
			},
			after: async () => {
				if (held && held.ok) released = await sendToFrame(tab.id, 0, { type: 'helper:focus-picture-release' });
			},
		});
	} catch (err) {
		if (tabMoved || (err && err.code === 'screenshot-tab-changed')) return { ok: true, taken: null, results: {} };
		throw err;
	}
	if (await capturedTabId(tab.windowId) !== tab.id) return { ok: true, taken: null, results: {} };
	// Focus moved, or a recording started or stopped, while the picture was
	// taken: nobody can say which stop it shows.
	const stayed = !held.focused || released && released.focused === held.focused.uid;
	if (!released || released.serial !== held.serial || released.generation !== held.generation || !stayed
		|| released.viewport?.width !== held.viewport?.width || released.viewport?.height !== held.viewport?.height
		|| JSON.stringify(released.marks) !== JSON.stringify(held.marks)) {
		return { ok: true, taken: null, results: {} };
	}
	const blob = await (await fetch(shot)).blob();
	const bitmap = await createImageBitmap(blob);
	try {
		const scale = bitmap.width / (held.viewport && held.viewport.width ? held.viewport.width : bitmap.width);
		const regions = focusRegionsFor(tab.id, held.generation);
		const boxOf = entry => ScannerFocusPixels.pictureBox(entry.rect, scale, bitmap.width, bitmap.height);
		const focusedBox = held.focused ? boxOf(held.focused) : null;
		const marks = (held.marks || []).map(rect => boxOf({ rect })).filter(Boolean);
		const marksIn = box => marks.map(mark => ScannerFocusPixels.boxWithin(mark, box)).filter(Boolean);
		const results = {};
		const moved = (a, b) => ['x', 'y', 'width', 'height'].some(key => Math.abs(a[key] - b[key]) > FOCUS_PICTURE_MOVE_PX);
		(held.awaiting || []).forEach(entry => {
			const before = regions.get(entry.uid);
			regions.delete(entry.uid);
			const box = boxOf(entry);
			if (!before || !box || moved(before.rect, entry.rect)) { results[entry.uid] = null; return; }
			const skip = ScannerFocusPixels.boxWithin(focusedBox, box);
			const compared = ScannerFocusPixels.compareRegions(before.pixels, readPictureBox(bitmap, box), skip, before.marks.concat(marksIn(box)));
			results[entry.uid] = ScannerFocusPixels.verdict(compared, !!entry.textEntry);
		});
		let taken = null;
		const area = focusedBox ? (focusedBox.right - focusedBox.left) * (focusedBox.bottom - focusedBox.top) : 0;
		if (focusedBox && area <= FOCUS_PICTURE_MAX_AREA) {
			regions.set(held.focused.uid, { rect: held.focused.rect, pixels: readPictureBox(bitmap, focusedBox), marks: marksIn(focusedBox) });
			taken = held.focused.uid;
			while (regions.size > FOCUS_PICTURE_KEEP) regions.delete(regions.keys().next().value);
		}
		return { ok: true, taken, results };
	} finally {
		try { bitmap.close(); } catch (err) { /* already released */ }
	}
}

/* Read the calibration swatch out of the as-is capture and return the largest
   per-channel difference from the colours the page was told to paint. Colour
   management, a display filter or a scaling artefact shows up here, and any
   delta over the tolerance disables every assertion for the run. This catches
   GLOBAL transforms only — a filter over one element is caught separately by
   the page-side paint guard. Returns null when there was no swatch. */
function calibrationDeltaFor(reader, swatch) {
	if (!swatch || !swatch.rect || !Array.isArray(swatch.colours)) return null;
	const pixels = reader.read(swatch.rect);
	const halfDevice = (swatch.halfWidth || 8) * reader.scaleX;
	let delta = 0;
	for (let i = 0; i < swatch.colours.length; i++) {
		const x = Math.min(pixels.width - 1, Math.max(0, Math.floor(halfDevice * (i + 0.5))));
		const y = Math.max(0, Math.floor(pixels.height / 2));
		const offset = (y * pixels.width + x) * 4;
		const expected = swatch.colours[i];
		delta = Math.max(delta,
			Math.abs(pixels.data[offset] - expected.r),
			Math.abs(pixels.data[offset + 1] - expected.g),
			Math.abs(pixels.data[offset + 2] - expected.b));
	}
	return delta;
}

// axe records the ratio it expected on the occurrence's check data. When the
// sampler's own font-derived requirement disagrees with it, nothing is
// asserted — the two disagreeing is itself the doubt.
function expectedRatioFor(occurrence) {
	const groups = occurrence && occurrence.check ? [occurrence.check.any, occurrence.check.all, occurrence.check.none] : [];
	for (const group of groups) {
		if (!Array.isArray(group)) continue;
		for (const item of group) {
			const value = item && item.data && item.data.expectedContrastRatio;
			const ratio = ScannerContrast.normaliseExpectedRatio(value);
			if (ratio) return ratio;
		}
	}
	return null;
}

function unionRect(windows) {
	const left = Math.min(...windows.map(w => w.x));
	const top = Math.min(...windows.map(w => w.y));
	const right = Math.max(...windows.map(w => w.x + w.width));
	const bottom = Math.max(...windows.map(w => w.y + w.height));
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/* Measure one batch: hide the text between two captures of the same viewport,
   then repeat the as-is capture so a moving page is caught rather than
   measured. Returns the three readers plus the batch metadata, or null when
   the page could not be prepared. Always restores the text and removes the
   sheet, whatever happens in between. */
async function contrastCaptureSet(tab, batch) {
	let inserted = false;
	let shotA = null;
	let shotB = null;
	try {
		shotA = await throttledCapture(tab);
		await sendToTab(tab.id, { type: 'scanner:contrast-arm-hide' });
		await chrome.scripting.insertCSS({ target: { tabId: tab.id }, css: CONTRAST_HIDE_CSS, origin: 'USER' });
		inserted = true;
		shotB = await throttledCapture(tab);
	} finally {
		try { await sendToTab(tab.id, { type: 'scanner:contrast-show-text' }); } catch (err) { /* page gone */ }
		if (inserted) {
			try { await chrome.scripting.removeCSS({ target: { tabId: tab.id }, css: CONTRAST_HIDE_CSS, origin: 'USER' }); }
			catch (err) { /* the page-side watchdog has already restored the text */ }
		}
	}
	if (!shotA || !shotB) return null;
	const shotRepeat = await throttledCapture(tab);
	const readerA = await captureReader(shotA, batch.dpr, batch.viewport);
	const readerB = await captureReader(shotB, batch.dpr, batch.viewport);
	const readerRepeat = await captureReader(shotRepeat, batch.dpr, batch.viewport);
	return { shotA, readerA, readerB, readerRepeat };
}

/* Measure contrast for up to CONTRAST_ELEMENT_CAP elements of a finding,
   skipping any occurrence inside an iframe or a shadow root (neither can be
   reached by a selector from the top document). Mutates `finding` in place,
   setting `finding.contrastMeasure`; never throws for a page/capture failure —
   an unreadable element is recorded with its reason, and if nothing at all can
   be read the finding is left without a contrastMeasure. */
async function sampleContrastForFinding(tab, finding, context) {
	// Hiding the text is a page mutation, so it answers to the same choke
	// point as every injection. Both callers already pass it through
	// ensureContentScript; this keeps that true for any later caller. In
	// AT-safe mode measurement is unavailable and the item stays a manual
	// check — there is no reduced fallback to fall back to.
	await assertPageTouchAllowed();
	const occurrences = ScannerFinding.occurrencesOf(finding);
	const occurrenceTotal = occurrences.length;
	const skippedFrames = occurrences.filter(el => el && el.frame).length;
	const skippedShadow = occurrences.filter(el => el && el.shadow).length;
	const reachable = occurrences.filter(el => el && el.target && !el.frame && !el.shadow);
	const eligible = reachable.slice(0, CONTRAST_ELEMENT_CAP);
	if (!eligible.length) return;

	// The page-side paint check refuses text inside a filter, and a filter
	// changes every pixel the captures read, so the view stays set aside from
	// the first batch to the last.
	await withPageViewOff(tab.id, () => measureContrastElements(tab, finding, context, { eligible, occurrenceTotal, skippedFrames, skippedShadow }));
}

// One scroll position: the elements in view there and the captures of it. No
// batch where the page navigated or could not answer.
async function contrastBatch(tab, pending, round) {
	let batch;
	try {
		batch = await sendToTab(tab.id, {
			type: 'scanner:contrast-batch',
			payload: { scrollTo: pending[0], selectors: pending.slice(), token: `fettle-contrast-${Date.now()}-${round}` },
		});
	} catch (err) { return {}; }
	if (!batch || !batch.ok || !Array.isArray(batch.entries)) return {};
	let captures = null;
	try { captures = await contrastCaptureSet(tab, batch); }
	catch (err) { captures = null; }
	try { await sendToTab(tab.id, { type: 'scanner:contrast-cleanup' }); }
	catch (err) { /* the page-side watchdog handles it */ }
	return { batch, captures };
}

async function measureContrastElements(tab, finding, context, { eligible, occurrenceTotal, skippedFrames, skippedShadow }) {
	const bySelector = new Map(eligible.map(el => [String(el.target), el]));
	const pending = eligible.map(el => String(el.target));
	const records = [];
	let provenance = null;
	let calibrationDelta = null;
	let calibrated = false;
	let evidence = null; // capture A + rect of the first element measured as failing

	for (let round = 0; round < CONTRAST_MAX_BATCHES && pending.length; round++) {
		const { batch, captures } = await takePageTurn(() => contrastBatch(tab, pending, round));
		if (!batch) break;
		if (!provenance) {
			provenance = {
				browser: (context && context.browser) || null,
				engine: (context && context.engineVersion) || '',
				dpr: batch.dpr,
				viewport: batch.viewport,
				theme: batch.theme || '',
				forcedColors: !!batch.forcedColors,
				calibrationDelta: null,
			};
		}
		if (!captures) break;

		try {
			const delta = calibrationDeltaFor(captures.readerA, batch.swatch);
			if (delta !== null) {
				calibrationDelta = calibrationDelta === null ? delta : Math.max(calibrationDelta, delta);
				calibrated = calibrationDelta <= CONTRAST_CALIBRATION_TOLERANCE;
			}

			let resolved = 0;
			for (const entry of batch.entries) {
				// Not in view at this scroll position: leave it for the next batch.
				if (entry.found !== false && !entry.inViewport) continue;
				resolved += 1;
				const selector = String(entry.selector);
				const index = pending.indexOf(selector);
				if (index >= 0) pending.splice(index, 1);
				const occurrence = bySelector.get(selector);
				const record = {
					target: selector,
					worst: null,
					best: null,
					required: null,
					largeText: false,
					uniform: false,
					coverage: 0,
					logotype: !!entry.logotype,
					assertable: false,
					reason: entry.reason || 'the pixels could not be measured',
					unmeasurable: true,
				};
				records.push(record);
				if (!entry.eligible || !Array.isArray(entry.windows) || !entry.windows.length) continue;

				const required = ScannerContrast.requiredRatio(entry.fontSizePx, entry.fontWeight);
				const fg = ScannerContrast.parseCssColor(entry.fgColor);
				record.required = required.required;
				record.largeText = required.largeText;
				if (!fg) { record.reason = 'the text colour could not be read'; continue; }

				let stable = true;
				const windowResults = [];
				for (const sampleWindow of entry.windows) {
					const asIs = captures.readerA.read(sampleWindow);
					const hidden = captures.readerB.read(sampleWindow);
					const repeat = captures.readerRepeat.read(sampleWindow);
					if (!ScannerContrast.pixelsAgree(asIs, repeat, CONTRAST_STABILITY_TOLERANCE)) { stable = false; break; }
					windowResults.push(ScannerContrast.maskContrast(asIs, hidden, fg));
				}
				if (!stable) { record.reason = 'the page changed between captures'; continue; }
				const combined = ScannerContrast.combineWindows(windowResults);
				if (combined.unmeasurable) { record.reason = combined.reason; continue; }

				record.unmeasurable = false;
				record.worst = combined.worst;
				record.best = combined.best;
				record.uniform = !!combined.uniform;
				record.coverage = combined.coverage;
				// The two colours behind the advisory passing-colour suggestion:
				// the computed text colour and the background pixel with the
				// least contrast.
				record.fg = ScannerContrast.toHex(fg);
				record.worstBg = combined.worstBg ? ScannerContrast.toHex(combined.worstBg) : '';

				const expected = expectedRatioFor(occurrence);
				if (expected !== null && expected !== required.required) {
					record.reason = 'the required ratio could not be settled';
				} else if (batch.forcedColors) {
					record.reason = 'forced colours are on';
				} else if (!calibrated) {
					record.reason = 'the screen colours could not be checked';
				} else {
					record.assertable = true;
					record.reason = '';
					// Hold the as-is capture for the first element measured as
					// failing, so a one-click log has real evidence to attach.
					if (!evidence && !record.logotype
						&& combined.best < required.required - ScannerContrast.TIER_MARGIN) {
						evidence = { dataUrl: captures.shotA, rect: unionRect(entry.windows), dpr: batch.dpr, viewport: batch.viewport, occurrence };
					}
				}
			}
			if (!resolved) break; // no progress at this scroll position
		} finally {
			captures.readerA.close();
			captures.readerB.close();
			captures.readerRepeat.close();
		}
	}

	if (!records.length) return;

	const measuredRecords = records.filter(record => !record.unmeasurable);
	const measuredCount = measuredRecords.length;
	const fullCoverage = measuredCount === occurrenceTotal;
	records.forEach(record => {
		const tier = ScannerContrast.evidenceTier({
			worst: record.worst,
			best: record.best,
			required: record.required,
			uniform: record.uniform,
			coverage: record.coverage,
			unmeasurable: record.unmeasurable,
			reason: record.reason,
		}, {
			assertable: record.assertable,
			reason: record.reason,
			fullCoverage,
			logotype: record.logotype,
		});
		record.tier = tier.tier;
		record.reason = tier.reason || record.reason;
	});
	const rolled = ScannerContrast.rollUpTier(measuredRecords);

	const measure = {
		version: ScannerContrast.MEASURE_VERSION,
		elements: records.map(record => ({
			target: record.target,
			worst: record.worst,
			best: record.best,
			required: record.required,
			largeText: record.largeText,
			uniform: record.uniform,
			coverage: record.coverage,
			tier: record.tier,
			reason: record.reason,
			unmeasurable: record.unmeasurable,
			fg: record.fg || '',
			worstBg: record.worstBg || '',
		})),
		worst: measuredCount ? Math.min(...measuredRecords.map(r => r.worst)) : null,
		best: measuredCount ? Math.max(...measuredRecords.map(r => r.best)) : null,
		required: measuredCount ? Math.max(...measuredRecords.map(r => r.required)) : null,
		largeText: measuredCount ? measuredRecords.every(r => r.largeText) : false,
		uniform: measuredCount ? measuredRecords.every(r => r.uniform) : false,
		tier: rolled.tier,
		tierReason: rolled.reason,
		unmeasurable: measuredCount === 0,
		occurrenceTotal,
		measuredCount,
		skippedFrames,
		skippedShadow,
		cap: CONTRAST_ELEMENT_CAP,
		measuredAt: new Date().toISOString(),
		provenance: Object.assign({}, provenance || {}, { calibrationDelta }),
	};
	finding.contrastMeasure = measure;

	/* Evidence for a measured fail (Amendment E2). The as-is capture taken at
	   measure time IS the evidence for the assertion, so it is cropped around
	   the failing text and stored through the existing screenshot fields. The
	   one-click "Log a finding" action then runs the ordinary resolution
	   route with a screenshot already present, which is what keeps it off the
	   lost-screenshot path. Only a fail tier stores one, and never over an
	   existing screenshot. */
	if (rolled.tier === 'fail' && evidence && !finding.screenshot) {
		try {
			const cropped = await cropCapture(evidence.dataUrl, evidence.rect, evidence.dpr, evidence.viewport);
			ScannerEvidence.markScreenshotCaptured(finding, cropped, false);
			const index = ScannerFinding.occurrencesOf(finding).indexOf(evidence.occurrence);
			finding.screenshotOccurrenceId = ScannerFinding.occurrenceIdFor(finding.id, evidence.occurrence, index);
		} catch (err) { /* the measurement still stands without the crop */ }
	}
}

// Another element can fail while the one in the picture no longer does, and
// the other way round. A measurement that settles nothing leaves it standing.
function picturedElementNoLongerFails(finding) {
	const shown = ScannerFinding.representativeOccurrenceFor(finding);
	const measured = shown && finding.contrastMeasure.elements.find(element => element.target === shown.occurrence.target);
	return !!measured && (measured.tier === 'pass' || measured.reason === ScannerContrast.TIER_REASONS.partial);
}

/* Files the picture a contrast measurement took, which a scan or the button
   measured on `measured`, a copy without a picture the Scanner took. A fail
   brings its own, so the one-click log action has one to carry. The Scanner's
   picture goes once the element it shows no longer fails. A picture the
   auditor took stays. */
function fileContrastPicture(target, measured) {
	if (target.screenshot && target.screenshotRetaken) return;
	if (measured.screenshot && !measured.screenshotRetaken && ScannerFinding.occurrenceForAction(target, measured.screenshotOccurrenceId, -1)) {
		ScannerEvidence.markScreenshotCaptured(target, measured.screenshot, false);
		target.screenshotOccurrenceId = measured.screenshotOccurrenceId;
	} else if (target.screenshot && picturedElementNoLongerFails(target)) {
		ScannerScanReconcile.PICTURE_FIELDS.forEach(field => { delete target[field]; });
		settleReviewScreenshotState(target, ScannerFinding.resolutionOutcome(target), false);
	}
}

/* On-demand path (mirrors recaptureFinding): measure contrast for one finding
   from the current page. Unlike recapture, this refuses when the finding's
   page is not the active tab rather than navigating to it — the measurement
   must read the pixels as the auditor sees them, so the panel routes them to
   the page first (Open page) exactly as the capture-from-another-page flow. */
async function measureFindingContrast(findingId) {
	const session = await getSession();
	const finding = session.findings.find(f => f.id === findingId);
	if (!finding) throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	const tab = await activeScannableTab();
	if (pageKeyFor(tab.url) !== pageKeyFor(finding.pageUrl)) {
		throw new Error('Open the finding’s page in the active tab first, then measure contrast.');
	}
	await ensureContentScript(tab.id);
	// Pixels read outside the view or state a check belongs to say nothing
	// about it.
	if (isViewStateFinding(finding)) throw codedError('state-closed', ScannerContent.text('state.refuse.viewContrast'));
	if (finding.stateLabel && ScannerStateScan.isManualStateId(finding.stateId)) throw codedError('state-closed', ScannerContent.text('state.refuse.manualContrast'));
	if (await stateCaptureRefusal(tab.id, finding)) throw codedError('state-closed', ScannerContent.text('state.refuse.stateClosedContrast'));
	// Measured without a picture the Scanner took, so the measurement brings
	// the picture it was read from.
	if (finding.screenshot && !finding.screenshotRetaken) finding.screenshot = null;
	await sampleContrastForFinding(tab, finding, { browser: session.browser, engineVersion: session.engineVersion });
	if (!finding.contrastMeasure) {
		throw new Error('Contrast could not be measured on this page. Check it with an eyedropper.');
	}
	// The sample can take seconds; re-read and patch only the contrast field
	// onto the fresh copy so a concurrent write is not clobbered.
	const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	const target = fresh.findings.find(f => f.id === findingId);
	if (!target) throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	target.contrastMeasure = finding.contrastMeasure;
	fileContrastPicture(target, finding);
	await setSession(fresh);
	if (!fresh.findings.some(f => f.id === findingId)) throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	// The panel announces what the measurement found, so the outcome travels
	// back with it: a run that measured nothing must not be announced as a
	// measured range.
	return {
		ok: true,
		measured: !target.contrastMeasure.unmeasurable,
		status: ScannerContrast.measureStatusLine(target.contrastMeasure),
	};
}

/* Manual screenshot mode: draw the highlight and annotation card on the
   page and leave them there, so the auditor can take the screenshot with
   their own tooling. Cleared by the panel's Clear page overlay control (scanner:clear-page-overlay). */
async function stageFindingOverlay(findingId, occurrenceId, elementIndex, includeTags) {
	const session = await getSession();
	const finding = session.findings.find(f => f.id === findingId);
	if (!finding) throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	let tab = await activeScannableTab();
	tab = await ensureTabOnPage(tab, finding.pageUrl);
	await ensureContentScript(tab.id);
	const selected = ScannerFinding.occurrenceForAction(finding, occurrenceId, elementIndex);
	if (!selected) throw new Error(ScannerContent.text('occurrence.chooseOverlayElement'));
	const payload = capturePayloadFor(finding, selected.occurrence, includeTags, await annotationSettingsNow());
	if (!payload) throw codedError('screenshot-no-element', ScannerContent.text('error.screenshotNoElement'));
	const prep = await takePageTurn(() => sendToTab(tab.id, { type: 'scanner:prepare-capture', payload: Object.assign({}, payload, { staged: true }) }));
	if (!prep || !prep.ok) throw codedError('evidence-overlay', ScannerContent.text('error.evidenceOverlay'), (prep && prep.error) || 'no answer from the page');
	const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	const target = fresh.findings.find(f => f.id === findingId);
	if (target && !target.screenshot) {
		ScannerEvidence.applyScreenshotState(target, ScannerEvidence.SCREENSHOT_STATES.DECLINED, '');
		await setSession(fresh);
	}
	return { ok: true };
}

async function highlightFinding(findingId, occurrenceId, elementIndex) {
	const session = await getSession();
	const finding = session.findings.find(f => f.id === findingId);
	if (!finding) throw codedError('finding-gone', ScannerContent.text('error.findingGone'));
	let tab = await activeScannableTab();
	tab = await ensureTabOnPage(tab, finding.pageUrl);
	await ensureContentScript(tab.id);
	const selected = ScannerFinding.occurrenceForAction(finding, occurrenceId, elementIndex);
	const element = selected && selected.occurrence;
	if (!element) throw codedError('no-element', ScannerContent.text('error.screenshotNoElement'));
	const annotation = await annotationSettingsNow();
	const response = await takePageTurn(() => sendToTab(tab.id, { type: 'scanner:highlight', payload: {
		selector: element.target, frame: element.frame, path: element.targetRaw || element.targetPath,
		containerLabel: ScannerContent.text('highlight.container'),
		annotation,
	} }));
	if (!response) throw codedError('highlight-element', ScannerContent.text('error.highlightElement'));
	const explanation = highlightReason(response.reason);
	if (!response.ok) return { ok: false, code: 'highlight-element', reason: response.reason, error: explanation };
	if (!response.fallbackAncestor) return { ok: true };
	const label = response.ancestorLabel === ScannerContent.text('highlight.container') ? '' : ` “${response.ancestorLabel}”`;
	const nearby = ScannerContent.text('highlight.nearby', { label });
	return { ok: true, fallbackAncestor: true, reason: response.reason, ancestorLabel: response.ancestorLabel, message: `${explanation} ${nearby}` };
}

function highlightReason(reason) {
	switch (reason) {
		case 'missing': return ScannerContent.text('highlight.missing');
		case 'hidden': return ScannerContent.text('highlight.hidden');
		case 'zero-size': return ScannerContent.text('highlight.zeroSize');
		case 'off-screen': return ScannerContent.text('highlight.offScreen');
		case 'page-level': return ScannerContent.text('highlight.page');
		case 'frame-blocked': return ScannerContent.text('highlight.frame');
		default: return ScannerContent.text('error.highlightElement');
	}
}

/* The panel's one Clear page overlay control takes off everything the
   Scanner has drawn on or applied to the page: the highlight, the walker's
   outline, every helper mark in every frame, the recording bar, and the
   text-spacing and page view styles and the display changes. Only scripts already on the page are
   asked, so clearing never injects anything into a page that has nothing
   drawn on it. A script that is absent has nothing of ours to remove. */
async function clearPageOverlay() {
	let tab;
	try { tab = await activeScannableTab(); } catch (err) { return { ok: true }; }
	return takePageTurn(() => clearPageOverlayInTurn(tab));
}

async function clearPageOverlayInTurn(tab) {
	try { await sendToTab(tab.id, { type: 'scanner:clear-overlay' }); } catch (err) { /* no content script */ }
	const frameIds = await helperFramesOnPage(tab.id);
	await Promise.all(frameIds.map(frameId =>
		sendToFrame(tab.id, frameId, { type: 'helper:clear' }).catch(() => null)));
	try { await sendToTopFrame(tab.id, { type: 'helper:spacing-remove' }); } catch (err) { /* no helpers */ }
	try { await sendToTopFrame(tab.id, { type: 'helper:greyscale-remove' }); } catch (err) { /* no helpers */ }
	await clearDisplay(tab.id);
	return { ok: true };
}

/* Closing the panel takes off what the tools applied to pages: the
   text-spacing override, the page view and the display changes. Each stays on
   the tab it was applied to, so every tab of the panel's window is asked and
   not only the active one. A panel in a window of its own has no page tabs
   beside it, so every normal window is asked. Only scripts already on a page
   are asked, so closing never injects anything. */
async function stopLiveHelperModesInWindow(windowId) {
	let query = { windowType: 'normal' };
	if (Number.isInteger(windowId)) {
		try {
			const host = await chrome.windows.get(windowId);
			if (host && host.type === 'normal') query = { windowId };
		} catch (err) { /* the window has closed */ }
	}
	let tabs = [];
	try { tabs = await chrome.tabs.query(query); } catch (err) { tabs = []; }
	await Promise.all(tabs.filter(tab => Number.isInteger(tab.id)).map(async tab => {
		try { await sendToTopFrame(tab.id, { type: 'helper:inspect-stop' }); } catch (err) { /* no helpers */ }
		try { await sendToTopFrame(tab.id, { type: 'helper:live-watch-stop' }); } catch (err) { /* no helpers */ }
		try { await sendToTab(tab.id, { type: 'scanner:cancel-region' }); } catch (err) { /* no content script */ }
	}));
	return tabs;
}

async function clearPageChangesOnClose(windowId) {
	const tabs = await stopLiveHelperModesInWindow(windowId);
	const cardTabId = await getCardTabId();
	await Promise.all(tabs.filter(tab => Number.isInteger(tab.id)).map(async tab => {
		if (cardTabId === tab.id || await recorderActive(tab.id)) return;
		try { await sendToTopFrame(tab.id, { type: 'helper:spacing-remove' }); } catch (err) { /* no helpers */ }
		try { await sendToTopFrame(tab.id, { type: 'helper:greyscale-remove' }); } catch (err) { /* no helpers */ }
		await clearDisplay(tab.id);
	}));
	return { ok: true };
}

/* The frames that carry the helpers, for clearing them and for reporting
   whether they have drawn anything. The worker's list goes with the worker
   when it is discarded, so without it the frames are asked whether the
   helpers are loaded, injecting nothing. AT-safe mode allows no such probe,
   and the top frame is then the one asked. */
async function helperFramesOnPage(tabId) {
	if (helperFrameIds.has(tabId)) return helperFrameIds.get(tabId);
	try {
		await assertPageTouchAllowed();
		const probes = await chrome.scripting.executeScript({
			target: { tabId, allFrames: true },
			func: () => !!window.__a11yScannerHelpersLoaded,
		});
		const frameIds = (probes || []).filter(p => p && p.result && typeof p.frameId === 'number').map(p => p.frameId);
		if (!frameIds.includes(0)) frameIds.unshift(0);
		return frameIds;
	} catch (err) { return [0]; }
}

/* Whether anything the Scanner draws is on the active page, read from the
   page itself so the panel's control follows tab changes, navigation and
   captures that clear the page. Read-only messages to scripts already
   present: nothing is injected, and a page without them has nothing drawn. */
async function pageOverlayStatus() {
	let tab;
	try { tab = await activeScannableTab(); } catch (err) { return { ok: true, drawn: false, view: null, display: null }; }
	const frameIds = await helperFramesOnPage(tab.id);
	const answers = await Promise.all([
		sendToTopFrame(tab.id, { type: 'scanner:overlay-drawn' }).catch(() => null),
		...frameIds.map(frameId => sendToFrame(tab.id, frameId, { type: 'helper:overlay-status' }).catch(() => null)),
	]);
	// `view` is the page view that is on in the top frame, null for none.
	const topAnswer = answers.slice(1).find(answer => answer && answer.view);
	// `display` is the settings the display tool applied in the top frame, null for none.
	const displayAnswer = answers.slice(1).find(answer => answer && answer.display);
	return { ok: true, drawn: answers.some(answer => !!(answer && answer.drawn)), view: topAnswer ? topAnswer.view : null, display: displayAnswer ? displayAnswer.display : null };
}

/* ---- Page-state offers and scans ----
   The content script's watcher reports the whole set of states open on a
   scanned page – dialogs, menus, pop-ups, expanded sections, selected
   tabs, shown errors – each time it changes. The worker keeps one record
   per tab: the open set, every state seen open, dismissed ids, the closed
   controls counted as hints, the ids the page scan already covered and
   the page the watcher answers for. The record is ephemeral interface
   state, not audit data: it lives in chrome.storage.session, never in the
   audit session (Clear all results is irrelevant to it), and every change
   runs through the pure ScannerStateScan.applyStateEvent reducer, one
   event at a time. The worker never announces a state; the panel owns
   the announcement. */

const STATE_OFFER_STORE_KEY = 'stateOfferStore';
// Worker-local copy, used only where chrome.storage.session is unavailable
// or fails – losing the record with the worker is acceptable, because the
// next report from the page rebuilds it.
let stateOfferStoreFallback = null;
// Every event reads the store the previous one wrote: two reports read
// and written in parallel would lose one of them.
let stateOfferChain = Promise.resolve();

async function getStateOfferStore() {
	if (chrome.storage.session) {
		try {
			const stored = await chrome.storage.session.get(STATE_OFFER_STORE_KEY);
			if (stored && stored[STATE_OFFER_STORE_KEY]) return stored[STATE_OFFER_STORE_KEY];
		} catch (err) { /* fall through to the local copy */ }
	}
	return stateOfferStoreFallback || ScannerStateScan.emptyOfferStore();
}

// Run one event through the reducer, persisting only real changes (the
// reducer returns the same store object for no-ops).
async function applyStateOfferEventNow(event) {
	const store = await getStateOfferStore();
	const next = ScannerStateScan.applyStateEvent(store, event);
	if (next === store) return { changed: false, store };
	stateOfferStoreFallback = next;
	if (chrome.storage.session) {
		try { await chrome.storage.session.set({ [STATE_OFFER_STORE_KEY]: next }); } catch (err) { /* local copy stands */ }
	}
	return { changed: true, store: next };
}

function applyStateOfferEvent(event) {
	const run = stateOfferChain.then(() => applyStateOfferEventNow(event));
	stateOfferChain = run.catch(() => { /* the next event still runs */ });
	return run;
}

function tabStateRecord(store, tabId) {
	return (store && store.tabs && store.tabs[String(tabId)]) || null;
}

// The two fixed page views (320 px reflow, 200% text) are scanned under
// reserved labels; no other state may take one.
function isViewStateLabel(label) {
	const text = String(label || '').trim();
	return text === ScannerReflowScan.REFLOW_LABEL || text === ScannerTextResize.TEXT_RESIZE_LABEL;
}

// The label for a detected state, from its kind and accessible name.
function stateLabelWords(kind, name) {
	const values = { name: String(name || '').trim() };
	const named = !!values.name;
	switch (kind) {
		case 'menu':
			return named ? ScannerContent.text('state.label.menu', values) : ScannerContent.text('state.label.menuUnnamed');
		case 'popover':
			return named ? ScannerContent.text('state.label.popover', values) : ScannerContent.text('state.label.popoverUnnamed');
		case 'listbox':
			return named ? ScannerContent.text('state.label.listbox', values) : ScannerContent.text('state.label.listboxUnnamed');
		case 'overlay':
			return named ? ScannerContent.text('state.label.overlay', values) : ScannerContent.text('state.label.overlayUnnamed');
		case 'tooltip':
			return named ? ScannerContent.text('state.label.tooltip', values) : ScannerContent.text('state.label.tooltipUnnamed');
		case 'disclosure':
			return named ? ScannerContent.text('state.label.disclosure', values) : ScannerContent.text('state.label.disclosureUnnamed');
		case 'tab':
			return named ? ScannerContent.text('state.label.tab', values) : ScannerContent.text('state.label.tabUnnamed');
		case 'errors':
			return named ? ScannerContent.text('state.label.errors', values) : ScannerContent.text('state.label.errorsUnnamed');
		case 'message':
			return named ? ScannerContent.text('state.label.message', values) : ScannerContent.text('state.label.messageUnnamed');
		default:
			return named ? ScannerContent.text('state.label.dialog', values) : ScannerContent.text('state.label.dialogUnnamed');
	}
}

// The content script sends plain records without wording; the worker
// labels them before they are stored or shown.
function labelOpenStates(open) {
	return (Array.isArray(open) ? open : []).filter(state => state && state.id).map(state => Object.assign({}, state, {
		id: String(state.id),
		label: ScannerStateScan.stateLabelFor({ kind: state.kind, name: state.name }, null, stateLabelWords),
	}));
}

function scannedStatesOf(session, pageKey) {
	const page = session && session.pages && session.pages[pageKey];
	return page && Array.isArray(page.states) ? page.states.filter(Boolean) : [];
}

function scannedStateIds(session, pageKey) {
	return scannedStatesOf(session, pageKey).map(ScannerStateScan.stateIdOf);
}

// The most state ids a page record keeps as open at its page scan.
const OPEN_AT_SCAN_CAP = 100;

// The ids of the states a page scan's reading found open.
function openStateIdsOf(reading) {
	const ids = reading && Array.isArray(reading.openStates) ? reading.openStates : [];
	return Array.from(new Set(ids.map(String).filter(Boolean))).slice(0, OPEN_AT_SCAN_CAP);
}

// The states open when the page's last page scan ran.
function openAtScanOf(session, pageKey) {
	const page = session && session.pages && session.pages[pageKey];
	return page && Array.isArray(page.openAtScan) ? page.openAtScan.map(String) : [];
}

// Every state whose results the page already holds: scanned on its own,
// or open while the page scan ran.
function coveredStateIds(session, pageKey) {
	return scannedStateIds(session, pageKey).concat(openAtScanOf(session, pageKey));
}

// A scanned state as the panel reads it: no element inventory.
function stateEntrySummary(entry) {
	return {
		id: ScannerStateScan.stateIdOf(entry),
		label: String(entry.label || ''),
		kind: entry.kind || (isViewStateLabel(entry.label) ? 'view' : 'manual'),
		origin: entry.origin || (isViewStateLabel(entry.label) ? 'view' : 'manual'),
		trigger: entry.trigger || null,
		openWith: Array.isArray(entry.openWith) ? entry.openWith : [],
		scannedAt: entry.scannedAt || null,
		violationCount: Number(entry.violationCount || 0),
		needsReviewCount: Number(entry.needsReviewCount || 0),
		sharedInstanceCount: Number(entry.sharedInstanceCount || 0),
	};
}

// A finding belongs to a state by its id; a finding from before ids
// existed belongs by its label.
function findingInState(finding, id, label) {
	if (!finding || !finding.stateLabel) return false;
	if (finding.stateId) return String(finding.stateId) === id;
	return String(finding.stateLabel).trim() === String(label || '').trim();
}

/* The state a scan records, from a caller's request: a label is required;
   a view label is always kind and origin 'view'; a missing id is the
   view's or the label's manual id; an unknown kind is 'manual'. Null for
   a page scan. */
function normaliseScanState(state) {
	const label = state ? String(state.label || '').trim() : '';
	if (!label) return null;
	const view = isViewStateLabel(label);
	const kind = view ? 'view' : (ScannerStateScan.isKnownKind(state.kind) && state.kind !== 'view' ? state.kind : 'manual');
	const given = state.id ? String(state.id) : '';
	const id = view
		? (given.indexOf('view|') === 0 ? given : `view|${ScannerStateScan.normaliseLabel(label)}`)
		: (given || ScannerStateScan.manualStateId(label));
	let origin = 'manual';
	if (view) origin = 'view';
	else if (state.origin === 'detected' && kind !== 'manual' && !ScannerStateScan.isManualStateId(id)) origin = 'detected';
	const trigger = state.trigger && typeof state.trigger === 'object'
		? { name: String(state.trigger.name || ''), role: String(state.trigger.role || '') }
		: null;
	return {
		label,
		signature: state.signature ? String(state.signature) : null,
		id,
		kind,
		origin,
		trigger,
		openWith: Array.isArray(state.openWith) ? state.openWith.map(String).filter(Boolean) : [],
	};
}

/* What the panel shows for the tab: the offer and the joined view of the
   page's states (scanned, open, seen and not scanned, hints, counts). */
function stateOfferFor(store, tabId, pageKey, session) {
	if (session.guided && session.guided.atSafe) return null;
	const offer = ScannerStateScan.offerFor(store, tabId, coveredStateIds(session, pageKey));
	return offer && (!offer.pageKey || offer.pageKey === pageKey) ? offer : null;
}

function statesViewFor(store, tabId, pageKey, session) {
	const record = tabStateRecord(store, tabId);
	const overview = ScannerStateScan.stateOverview(store, tabId, pageKey, scannedStatesOf(session, pageKey).map(stateEntrySummary), openAtScanOf(session, pageKey));
	return Object.assign({
		pageKey,
		armed: !!(record && record.armedPageKey === pageKey),
		atSafe: !!(session.guided && session.guided.atSafe),
		hasPageScan: !!(session.pages && session.pages[pageKey]),
	}, overview);
}

// Best effort: the panel may be closed – a lost broadcast only means the
// panel asks again (scanner:state-offer-get) when it next renders.
function broadcastStateOffer(tabId, offer, states) {
	try {
		chrome.runtime.sendMessage({ type: 'scanner:state-offer', tabId, offer: offer || null, states: states || null })
			.catch(() => { /* no panel open */ });
	} catch (err) { /* extension reloading */ }
}

async function broadcastStatesFor(tabId) {
	try {
		const store = await getStateOfferStore();
		const record = tabStateRecord(store, tabId);
		if (!record) {
			broadcastStateOffer(tabId, ScannerStateScan.offerFor(store, tabId), null);
			return;
		}
		const session = await getSession();
		broadcastStateOffer(tabId, stateOfferFor(store, tabId, record.pageKey, session), statesViewFor(store, tabId, record.pageKey, session));
	} catch (err) { /* the panel asks again when it next renders */ }
}

async function handleStateDetected(sender, message) {
	const tabId = sender && sender.tab && sender.tab.id;
	if (!Number.isInteger(tabId)) return { ok: true };
	// AT-safe suppresses the feature whole: no offers while the Scanner must
	// not touch the page during assistive-technology testing.
	const session = await getSession();
	if (session.guided && session.guided.atSafe) return { ok: true };
	const { changed, store } = await applyStateOfferEvent({
		type: 'detected',
		tabId,
		pageKey: String(message.pageKey || ''),
		signature: String(message.signature || ''),
		label: String(message.label || ''),
		kind: message.kind === 'menu' ? 'menu' : 'dialog',
		at: new Date().toISOString(),
	});
	if (changed) broadcastStateOffer(tabId, ScannerStateScan.offerFor(store, tabId));
	return { ok: true };
}

async function handleStateGone(sender, message) {
	const tabId = sender && sender.tab && sender.tab.id;
	if (!Number.isInteger(tabId)) return { ok: true };
	const { changed } = await applyStateOfferEvent({
		type: 'gone',
		tabId,
		pageKey: String(message.pageKey || ''),
		signature: String(message.signature || ''),
	});
	if (changed) broadcastStateOffer(tabId, null);
	return { ok: true };
}

/* The watcher's report: the whole open set for one address. Only the top
   frame reports, and a report for an address the tab has already left is
   stale. A stopped watcher (the address changed without a load) moves the
   record to the tab's current address, which holds nothing open yet. */
async function handleStatesChanged(sender, message) {
	const tabId = sender && sender.tab && sender.tab.id;
	if (!Number.isInteger(tabId)) return { ok: true };
	if (typeof sender.frameId === 'number' && sender.frameId !== 0) return { ok: true };
	const session = await getSession();
	if (session.guided && session.guided.atSafe) return { ok: true };
	const pageKey = pageKeyFor(String(message && message.pageKey || ''));
	if (!pageKey) return { ok: true };
	let currentKey = pageKeyFor((sender.tab && sender.tab.url) || '');
	try {
		const tab = await chrome.tabs.get(tabId);
		if (tab && tab.url) currentKey = pageKeyFor(tab.url);
	} catch (err) { /* the sender's address stands */ }
	let result;
	if (message && message.stopped) {
		result = currentKey && currentKey !== pageKey
			? await applyStateOfferEvent({ type: 'navigated', tabId, pageKey: currentKey })
			: await applyStateOfferEvent({ type: 'open-set', tabId, pageKey, open: [], hints: null, at: new Date().toISOString() });
	} else {
		if (currentKey && currentKey !== pageKey) return { ok: true };
		result = await applyStateOfferEvent({
			type: 'open-set',
			tabId,
			pageKey,
			open: labelOpenStates(message && message.open),
			hints: (message && message.hints) || null,
			at: new Date().toISOString(),
		});
	}
	if (result.changed) await broadcastStatesFor(tabId);
	return { ok: true };
}

/* A reloaded page has lost its watcher. When the panel asks about a page
   that has a page scan and no watcher answering for it, the watcher is
   started again, marking nothing as part of the page scan. Gated like
   every page touch: a workable address and AT-safe off. */
async function rearmStateWatch(tab, session, pageKey, store) {
	if (!session.pages || !session.pages[pageKey]) return false;
	if (session.guided && session.guided.atSafe) return false;
	const record = tabStateRecord(store, tab.id);
	if (record && record.pageKey === pageKey && record.armedPageKey === pageKey) return false;
	if (!(await tabUrlIsWorkable(tab.url || ''))) return false;
	try {
		await ensureContentScript(tab.id);
		const answer = await sendToTab(tab.id, { type: 'scanner:watch-states', baseline: false });
		if (!answer || !answer.ok || pageKeyFor(answer.pageKey || '') !== pageKey) return false;
		await applyStateOfferEvent({ type: 'armed', tabId: tab.id, pageKey });
		return true;
	} catch (err) {
		return false;
	}
}

// Panel contract: the pending offer for the current active page tab, and
// the joined view of the page's states.
async function getStateOfferForPanel() {
	const tab = await activePageTab();
	if (!tab || !Number.isInteger(tab.id)) return { ok: true, offer: null, states: null };
	const session = await getSession();
	const pageKey = pageKeyFor(tab.url || '');
	await rearmStateWatch(tab, session, pageKey, await getStateOfferStore());
	const store = await getStateOfferStore();
	if (!tabStateRecord(store, tab.id)) {
		const legacyOffer = session.guided && session.guided.atSafe ? null : ScannerStateScan.offerFor(store, tab.id);
		return { ok: true, offer: legacyOffer, states: statesViewFor(store, tab.id, pageKey, session) };
	}
	return { ok: true, offer: stateOfferFor(store, tab.id, pageKey, session), states: statesViewFor(store, tab.id, pageKey, session) };
}

// Dismiss the current offer, or one open state by id.
async function dismissStateOffer(message) {
	const tab = await activePageTab();
	if (tab && Number.isInteger(tab.id)) {
		const session = await getSession();
		const id = message && message.id ? String(message.id) : '';
		const { changed } = id
			? await applyStateOfferEvent({ type: 'dismiss-id', tabId: tab.id, id })
			: await applyStateOfferEvent({ type: 'dismissed', tabId: tab.id, scannedIds: scannedStateIds(session, pageKeyFor(tab.url || '')) });
		if (changed) await broadcastStatesFor(tab.id);
	}
	return { ok: true };
}

async function restoreDismissedStates() {
	const tab = await activePageTab();
	if (tab && Number.isInteger(tab.id)) {
		const { changed } = await applyStateOfferEvent({ type: 'restore-dismissed', tabId: tab.id });
		if (changed) await broadcastStatesFor(tab.id);
	}
	return { ok: true };
}

async function consumeStateOffer(tabId) {
	const { changed } = await applyStateOfferEvent({ type: 'consumed', tabId });
	if (changed) broadcastStateOffer(tabId, null);
}

// One reading of the page's states. Null when the page cannot answer.
async function probePageStates(tabId) {
	try {
		const probe = await sendToTab(tabId, { type: 'scanner:state-probe' });
		return probe && probe.ok ? probe : null;
	} catch (err) {
		return null;
	}
}

/* The open overlay a scan without a named state records, read against the
   live page: one open overlay is one state however it is scanned, so the
   newest open overlay not yet scanned on its own lends the scan its
   identity. Null when every open overlay is scanned or none is open. */
function openOverlayToAdopt(store, tabId, open, scannedIds) {
	const scanned = new Set(scannedIds || []);
	const record = tabStateRecord(store, tabId);
	const firstSeen = new Map((record && Array.isArray(record.open) ? record.open : []).map(state => [state.id, String(state.firstSeenAt || '')]));
	let best = null;
	open.forEach(state => {
		if (!ScannerStateScan.isOverlayKind(state.kind) || scanned.has(state.id)) return;
		if (!best || (firstSeen.get(state.id) || '') >= (firstSeen.get(best.id) || '')) best = state;
	});
	return best;
}

/* The page-state scan route (panel contract): scan the active page in its
   current state. `id` or `signature` names a detected state, checked
   against the live page first because it may have closed since it was
   offered. Without either, the scan takes the identity of the newest open
   overlay not yet scanned on its own, under the typed label when there is
   one, unless the typed label names a detected state already scanned,
   which the scan records again. With no such overlay it is a manual
   state under the typed label, refused when nothing on the page has
   changed since the page scan unless `force` is set. Either way it
   dedupes against every scanned state open at that moment. Polite refusals
   resolve with a `reason`, and an `error` line where the panel has no
   wording for the reason; real scan failures throw as usual. */
async function scanPageState(message) {
	const request = message || {};
	const tab = await activeScannableTab();
	if (stateRequestMoved(request, tab)) return stateMovedRefusal();
	const session = await getSession();
	const pageKey = pageKeyFor(tab.url);
	// A state is a labelled scan OF an audited page: without a page scan
	// there is nothing to dedupe against and no page record to hold it.
	if (!session.pages[pageKey]) return { ok: false, reason: 'no-base-scan' };
	if (session.guided && session.guided.atSafe) return { ok: false, reason: AT_SAFE_REASON, error: ScannerContent.text('error.atSafe') };
	const typed = String(request.label || '').trim();
	if (typed && isViewStateLabel(typed)) {
		return { ok: false, reason: 'reserved-label', error: ScannerContent.text('state.refuse.reservedLabel') };
	}
	const wantedId = request.id ? String(request.id) : '';
	const signature = request.signature ? String(request.signature) : '';
	await ensureContentScript(tab.id);
	const probe = await probePageStates(tab.id);
	const open = probe ? labelOpenStates(probe.open) : [];
	const store = await getStateOfferStore();
	const record = tabStateRecord(store, tab.id);
	const scannedIds = scannedStateIds(session, pageKey);
	const coveredIds = coveredStateIds(session, pageKey);
	let chosen = null;
	if (wantedId || signature) {
		let id = wantedId;
		if (!id) {
			const offer = ScannerStateScan.offerFor(store, tab.id, coveredIds);
			if (offer && offer.id && offer.signature === signature) id = offer.id;
		}
		chosen = open.find(state => (id ? state.id === id : state.signature === signature)) || null;
		if (!chosen) {
			await consumeStateOffer(tab.id);
			await broadcastStatesFor(tab.id);
			return { ok: false, reason: 'state-gone' };
		}
	} else {
		const wanted = ScannerStateScan.normaliseLabel(typed);
		const rescan = !!typed && scannedStatesOf(session, pageKey).some(state => ScannerStateScan.normaliseLabel(state.label) === wanted
			&& !ScannerStateScan.isManualStateId(ScannerStateScan.stateIdOf(state)));
		if (!rescan) chosen = openOverlayToAdopt(store, tab.id, open, scannedIds);
	}
	const label = typed || (chosen ? chosen.label : '');
	// A state scan without a label would be indistinguishable from a rescan.
	if (!label) return { ok: false, reason: 'no-label' };
	const id = chosen ? chosen.id : ScannerStateScan.manualStateId(label);
	if (!chosen && probe && probe.changedSinceArm === false && !request.force) {
		const atBase = new Set(openAtScanOf(session, pageKey).concat(record && record.pageKey === pageKey ? record.presentAtBase || [] : []));
		if (!open.some(state => !state.presentAtArm && !atBase.has(state.id))) {
			return { ok: false, reason: 'page-unchanged', error: ScannerContent.text('state.refuse.pageUnchanged') };
		}
	}
	const openWith = open.filter(state => state.id !== id && scannedIds.indexOf(state.id) !== -1).map(state => state.id);
	const result = await scanTab(tab, {
		since: session,
		state: {
			label,
			signature: chosen ? chosen.signature : null,
			id,
			kind: chosen ? chosen.kind : 'manual',
			origin: chosen ? 'detected' : 'manual',
			trigger: chosen ? chosen.trigger || null : null,
			openWith,
		},
	});
	await consumeStateOffer(tab.id);
	await broadcastStatesFor(tab.id);
	return { ok: true, summary: (result && result.summary) || null };
}

// A request names the page it was made for, and the tab may have moved on
// since. Without this the state would be written under the page now showing.
function stateRequestMoved(message, tab) {
	return (Number.isInteger(message?.tabId) && message.tabId !== tab.id)
		|| (!!message?.pageUrl && pageKeyFor(message.pageUrl) !== pageKeyFor(tab.url || ''));
}

function stateMovedRefusal() {
	return { ok: false, reason: 'page-changed', error: ScannerContent.text('state.refuse.pageChanged') };
}

// Rename a scanned state on the active page: its entry and its findings.
async function renamePageState(message) {
	const tab = await activePageTab();
	if (!tab) throw codedError('no-tab', ScannerContent.text('error.currentTab'));
	if (stateRequestMoved(message, tab)) return stateMovedRefusal();
	const pageKey = pageKeyFor(tab.url || '');
	const id = String(message && message.id || '');
	const label = String(message && message.label || '').trim();
	if (!label) return { ok: false, reason: 'no-label' };
	if (isViewStateLabel(label)) return { ok: false, reason: 'reserved-label', error: ScannerContent.text('state.refuse.reservedLabel') };
	const session = await getSession();
	const states = scannedStatesOf(session, pageKey);
	const entry = states.find(state => ScannerStateScan.stateIdOf(state) === id);
	if (!entry) return { ok: false, reason: 'state-unknown', error: ScannerContent.text('error.stateScan') };
	if (isViewStateLabel(entry.label) || entry.kind === 'view') return { ok: false, reason: 'view-state', error: ScannerContent.text('state.refuse.viewState') };
	const wanted = ScannerStateScan.normaliseLabel(label);
	if (states.some(state => state !== entry && ScannerStateScan.normaliseLabel(state.label) === wanted)) {
		return { ok: false, reason: 'label-taken', error: ScannerContent.text('state.refuse.labelTaken') };
	}
	const oldLabel = String(entry.label || '');
	session.findings.forEach(finding => {
		if (finding.pageUrl !== pageKey || !findingInState(finding, id, oldLabel)) return;
		finding.stateLabel = label;
		finding.stateId = id;
	});
	session.pages[pageKey] = Object.assign({}, session.pages[pageKey], {
		states: session.pages[pageKey].states.map(state => (state === entry ? Object.assign({}, state, { label, id }) : state)),
	});
	await setSession(session);
	await broadcastStatesFor(tab.id);
	return { ok: true, id, label };
}

/* Remove a scanned state from the active page: its entry, and its
   findings, less each occurrence another scanned state still shows, which
   moves to that state (ScannerStateScan.removeStateFromPage). */
async function removePageState(message) {
	const tab = await activePageTab();
	if (!tab) throw codedError('no-tab', ScannerContent.text('error.currentTab'));
	if (stateRequestMoved(message, tab)) return stateMovedRefusal();
	const pageKey = pageKeyFor(tab.url || '');
	const id = String(message && message.id || '');
	const session = await getSession();
	const states = scannedStatesOf(session, pageKey);
	const entry = states.find(state => ScannerStateScan.stateIdOf(state) === id);
	if (!entry) return { ok: false, reason: 'state-unknown', error: ScannerContent.text('error.stateScan') };
	if (isViewStateLabel(entry.label) || entry.kind === 'view') return { ok: false, reason: 'view-state', error: ScannerContent.text('state.refuse.viewState') };
	const onPage = finding => finding && finding.pageUrl === pageKey;
	const result = ScannerStateScan.removeStateFromPage({
		states: session.pages[pageKey].states,
		findings: session.findings.filter(onPage),
	}, id);
	const replacements = new Map(result.replacements.map(entry => [entry.findingId, entry.findings]));
	const kept = new Set(result.findings);
	session.findings = session.findings.flatMap(finding => {
		if (!onPage(finding) || kept.has(finding)) return [finding];
		const parts = replacements.get(String(finding.id || '')) || [];
		parts.forEach(part => ScannerScanReconcile.carryDecisions([finding], part));
		const { NOT_REQUIRED, DECLINED, LOST } = ScannerEvidence.SCREENSHOT_STATES;
		const before = ScannerEvidence.normaliseScreenshotState(finding.screenshotState);
		const notNeeded = before === NOT_REQUIRED || before === DECLINED;
		parts.filter(part => !part.screenshot && !part.screenshotState).forEach(part => {
			ScannerEvidence.applyScreenshotState(part, notNeeded ? before : LOST, notNeeded ? finding.screenshotReason : '');
		});
		return parts;
	});
	session.pages[pageKey] = Object.assign({}, session.pages[pageKey], { states: result.states });
	await setSession(session);
	await broadcastStatesFor(tab.id);
	// What the auditor made on the state's findings that none of the findings
	// they became still holds.
	const noteOf = finding => String(finding && finding.resolution && finding.resolution.note || '').trim();
	const lost = (ScannerSessionMerge.replacedFindings(session) || []).filter(finding => replacements.has(String(finding.id || ''))).map(finding => {
		const parts = replacements.get(String(finding.id || '')).map(part => session.findings.find(held => held.id === part.id)).filter(Boolean);
		return {
			picture: !!finding.screenshotRetaken && !!finding.screenshot && !parts.some(part => part.screenshot === finding.screenshot),
			note: !!noteOf(finding) && !parts.some(part => noteOf(part).includes(noteOf(finding))),
		};
	});
	return {
		ok: true,
		id,
		removedFindingCount: result.removedFindingCount,
		movedFindingCount: result.movedFindingIds.length,
		droppedPictureCount: lost.filter(each => each.picture).length,
		droppedNoteCount: lost.filter(each => each.note).length,
	};
}

/* A detected state's screenshot is only honest while that state is open.
   Resolves to null when the capture may go ahead, or to the refusal line.
   A page that cannot answer is not refused: the capture reports its own
   failure. */
async function stateCaptureRefusal(tabId, finding) {
	const id = String(finding && finding.stateId || '');
	if (!id || ScannerStateScan.isManualStateId(id) || id.indexOf('view|') === 0 || isViewStateFinding(finding)) return null;
	const probe = await probePageStates(tabId);
	if (!probe) return null;
	return (probe.open || []).some(state => state && String(state.id) === id)
		? null
		: ScannerContent.text('state.refuse.stateClosed');
}

/* The keyboard command: scan the page state open now, with the label the
   Scanner derives. The outcome is spoken through the guided channel. */
async function handleScanOpenPageState() {
	let result;
	try {
		result = await scanPageState({});
	} catch (err) {
		notifyGuidedCommand({ ok: false, error: String(err && err.message || err) });
		return;
	}
	if (result.ok) {
		notifyGuidedCommand({ ok: true, action: 'scan-state', text: (result.summary && result.summary.message) || ScannerContent.text('scan.status.complete') });
		return;
	}
	if (result.reason === 'no-base-scan') {
		notifyGuidedCommand({ ok: false, error: ScannerContent.text('state.command.noBaseScan') });
		return;
	}
	if (result.reason === 'no-label' || result.reason === 'state-gone') {
		notifyGuidedCommand({ ok: false, error: ScannerContent.text('state.command.noOpenState') });
		return;
	}
	notifyGuidedCommand({ ok: false, error: result.error || ScannerContent.text('error.stateScan') });
}

// One metrics read from the page. ensureContentScript runs before EVERY
// read: the content script survives the tab's window move (no navigation
// happens), but that is never assumed — the ensure pings first, so a
// still-present script costs one message. A failed read degrades to null.
async function readReflowMetrics(tabId) {
	await ensureContentScript(tabId);
	try {
		const response = await sendToTab(tabId, { type: 'scanner:reflow-metrics' });
		return (response && response.ok && response.metrics) ? response.metrics : null;
	} catch (err) {
		return null;
	}
}

/* The automated 320 px reflow scan (WCAG 1.4.10): move the audited page's
   tab into a popup window calibrated to a 320 CSS px viewport, diff the
   layout against a base-width read, and run the ordinary scan pipeline in
   the narrow state — so the evidence rides the normal finding, needs-review
   and screenshot paths under the fixed '320 px reflow view' state label.
   Modelled on scanPageState: polite refusals resolve with a reason the
   panel words; real failures throw and surface as scan errors. Settled
   etiquette rules are commented where they apply. The route deliberately
   does NOT consume or interact with page-state offers — the reflow
   view is the Scanner's own fixed-label state, not an auditor-labelled
   dialog offer, so any pending offer is left exactly as it was. */
async function scanReflowView() {
	const tab = await activeScannableTab();
	const session = await getSession();
	// A reflow view is a labelled scan OF an audited page: the layout diff
	// and the element-level dedupe both compare against the page scan, so
	// without one there is nothing honest to report against and no page
	// record to hold the state entry.
	if (!session.pages[pageKeyFor(tab.url)]) return { ok: false, reason: 'no-base-scan' };
	// Checked BEFORE any window is touched: the reflow scan moves the
	// page's window, which must never happen during assistive-technology
	// testing. The injection choke (assertPageTouchAllowed) would catch the
	// scan later anyway, but by then the window would already have moved —
	// that is why this explicit early check exists.
	if (session.guided && session.guided.atSafe) return { ok: false, reason: 'at-safe' };
	// Everything from the baseline read to the restore holds the tab's scan
	// lock, taken exactly ONCE: createKeyedLock is a serial per-key queue,
	// so a nested acquisition (calling scanTab from inside the held lock)
	// would deadlock. runScanPipeline is therefore called directly, and the
	// window move and calibration sit inside the same hold so a concurrent
	// ordinary scan can never interleave with the moved window.
	return withTabScanLock(tab.id, () => reflowScanHoldingLock(tab, session));
}

// The locked body of scanReflowView — never call this without holding the
// tab's scan lock.
async function reflowScanHoldingLock(tab, session) {
	// BEFORE metrics at the page's normal width — the diff baseline. A
	// failed read degrades to null: diffReflowMetrics then counts every
	// narrow-width clip as new, which is the honest fallback.
	const before = await readReflowMetrics(tab.id);

	// Restore bookkeeping, decided before anything moves. Moving the only
	// tab out of a window would close the window — and the side panel
	// docked to it — so a single-tab window gets a placeholder tab parked
	// in it first.
	let tabsInWindow = [];
	try {
		tabsInWindow = await chrome.tabs.query({ windowId: tab.windowId });
	} catch (err) { /* degrade to no placeholder — the move itself still restores */ }
	const plan = ScannerReflowOrchestration.reflowRestorePlan(tabsInWindow, tab);
	const original = plan.original;
	let placeholderTabId = null;
	let popupWindowId = null;
	try {
		if (plan.needsPlaceholder) {
			const placeholder = await chrome.tabs.create({ windowId: tab.windowId, url: 'about:blank', active: false });
			placeholderTabId = placeholder.id;
		}

		// The popup keeps the original window's height so the narrow view
		// shows a realistic page length; an unreadable height falls back.
		let originalHeight = null;
		try {
			originalHeight = (await chrome.windows.get(tab.windowId)).height;
		} catch (err) { /* popupHeightFrom falls back */ }

		// Creating the popup WITH the tab moves it in the same call — no
		// separate tabs.move step for another handler to interleave with.
		const popup = await chrome.windows.create({
			tabId: tab.id,
			type: 'popup',
			width: ScannerReflowOrchestration.POPUP_WIDTH_GUESS_PX,
			height: ScannerReflowOrchestration.popupHeightFrom(originalHeight),
			focused: true,
		});
		popupWindowId = popup.id;

		// The tab now lives in the popup. The scan pipeline and screenshot
		// capture key off tab.windowId, so every step from here on uses a
		// fresh tab object, never the stale pre-move one.
		let freshTab = await chrome.tabs.get(tab.id);
		await sleep(ScannerReflowOrchestration.SETTLE_MS);
		let after = await readReflowMetrics(freshTab.id);

		// ONE calibration pass only: the outer window width includes chrome
		// the viewport does not, so the first guess rarely lands exactly on
		// 320. Adjust once by the measured miss and re-read; if it still
		// misses (Chrome's minimum window width, for instance),
		// statusLineFor reports the measured width honestly — no loop.
		const delta = ScannerReflowOrchestration.calibrationDelta(after && after.viewportWidth);
		if (delta !== 0) {
			try {
				const popupNow = await chrome.windows.get(popupWindowId);
				await chrome.windows.update(popupWindowId, {
					width: ScannerReflowOrchestration.calibratedOuterWidth(popupNow && popupNow.width, delta),
				});
				await sleep(ScannerReflowOrchestration.SETTLE_MS);
				const reread = await readReflowMetrics(freshTab.id);
				if (reread) after = reread;
			} catch (err) { /* keep the uncalibrated read — reported honestly */ }
		}

		const diff = ScannerReflowScan.diffReflowMetrics(before, after);
		const rule = ScannerReflowScan.manualCheckRuleFor(diff);

		// The ordinary pipeline, in the narrow state: findings carry the
		// fixed reflow state label (so cross-browser evidence for the same
		// page merges), the scanner-reflow pseudo-rule joins the
		// needs-review path, and the completion status carries the honest
		// measurement line after the pipeline's own state summary.
		freshTab = await chrome.tabs.get(tab.id);
		const result = await runScanPipeline(freshTab, {
			since: session,
			state: { label: ScannerReflowScan.REFLOW_LABEL, signature: null },
			extraManualCheckRules: rule ? [rule] : [],
			statusSuffix: ScannerReflowScan.statusLineFor(diff, after ? after.viewportWidth : NaN),
		});
		return { ok: true, summary: (result && result.summary) || null };
	} finally {
		// Guaranteed restore — every step individually guarded so one
		// failure never blocks the rest, in this order: tab back, activation
		// back, focus back, placeholder away, popup away.
		try {
			await chrome.tabs.move(tab.id, { windowId: original.windowId, index: original.index });
		} catch (err) { /* original window gone — the tab stays where it is */ }
		if (original.active) {
			try {
				await chrome.tabs.update(tab.id, { active: true });
			} catch (err) { /* tab gone */ }
		}
		try {
			await chrome.windows.update(original.windowId, { focused: true });
		} catch (err) { /* original window gone */ }
		if (placeholderTabId !== null) {
			try {
				await chrome.tabs.remove(placeholderTabId);
			} catch (err) { /* already closed */ }
		}
		if (popupWindowId !== null) {
			// Moving the last tab out usually closes the popup on its own —
			// swallow the "no window" error when it already has.
			try {
				await chrome.windows.remove(popupWindowId);
			} catch (err) { /* already closed */ }
		}
	}
}

/* The automated 200% text scan (WCAG 1.4.4): double every font size on the
   audited page through one injected stylesheet, at the page's own viewport
   and without page zoom, diff the text layout against a 100% read, and run
   the ordinary scan pipeline in that state under the fixed '200% text view'
   label – the reflow scan's route, with a stylesheet where that one moves a
   window. The scanner-text-resize check is raised whether or not anything
   was lost, so a clean read reaches the auditor as evidence to confirm,
   never as a pass. Polite refusals resolve with a reason the panel words;
   real failures throw and surface as scan errors. */
async function scanTextResizeView() {
	const tab = await activeScannableTab();
	const session = await getSession();
	// The diff and the element-level dedupe compare against the page scan,
	// and the page record holds the state entry.
	if (!session.pages[pageKeyFor(tab.url)]) return { ok: false, reason: 'no-base-scan' };
	// Checked before the page is touched: enlarged text changes what an
	// assistive-technology test is reading.
	if (session.guided && session.guided.atSafe) return { ok: false, reason: 'at-safe' };
	// One hold of the tab's scan lock from the 100% read to the restore, so
	// no other scan runs on the enlarged page; the lock is not re-entrant,
	// so the body calls runScanPipeline directly.
	return withTabScanLock(tab.id, () => textResizeScanHoldingLock(tab, session));
}

// The catalogue's sentences for the scanner-text-resize check.
function textResizeWords() {
	return {
		issue: issue => {
			const lost = [];
			if (issue.vanished) lost.push(ScannerContent.text('scan.textResize.issue.vanished'));
			if (issue.clippedPx) lost.push(ScannerContent.text('scan.textResize.issue.clipped', { px: issue.clippedPx }));
			if (issue.overlapText) lost.push(ScannerContent.text('scan.textResize.issue.overlap', { text: issue.overlapText }));
			if (issue.offCanvasPx) lost.push(ScannerContent.text('scan.textResize.issue.offCanvas', { px: issue.offCanvasPx }));
			return lost.join(' ');
		},
		none: () => ScannerContent.text('scan.textResize.issue.none'),
		lost: (count, capped) => (capped
			? ScannerContent.text('scan.textResize.rule.lostCapped', { count, cap: ScannerTextResize.REVIEW_NODE_CAP })
			: ScannerContent.text('scan.textResize.rule.lost')),
		clean: () => ScannerContent.text('scan.textResize.rule.clean'),
		unmeasured: counts => {
			const parts = [];
			const frames = Number(counts && counts.frames) || 0;
			const canvases = Number(counts && counts.canvases) || 0;
			const uncompared = Number(counts && counts.uncompared) || 0;
			if (frames) {
				parts.push(frames === 1
					? ScannerContent.text('scan.textResize.part.frame')
					: ScannerContent.text('scan.textResize.part.frames', { count: frames }));
			}
			if (canvases) {
				parts.push(canvases === 1
					? ScannerContent.text('scan.textResize.part.canvas')
					: ScannerContent.text('scan.textResize.part.canvases', { count: canvases }));
			}
			if (uncompared) {
				parts.push(uncompared === 1
					? ScannerContent.text('scan.textResize.part.uncomparedOne')
					: ScannerContent.text('scan.textResize.part.uncompared', { count: uncompared }));
			}
			if (counts && counts.capped) parts.push(ScannerContent.text('scan.textResize.part.capped', { count: ScannerTextResize.WALK_CAP.toLocaleString('en-GB') }));
			return parts.length ? ScannerContent.text('scan.textResize.unmeasured', { parts: parts.join(', ') }) : '';
		},
	};
}

// The completion sentence that follows the pipeline's own state summary.
function textResizeStatusLine(diff, words) {
	const issues = Array.isArray(diff.issues) ? diff.issues.length : 0;
	let lead = ScannerContent.text('scan.textResize.status.clean');
	if (issues === 1) lead = ScannerContent.text('scan.textResize.status.foundOne');
	else if (issues > 1) lead = ScannerContent.text('scan.textResize.status.found', { count: issues });
	const tail = words.unmeasured(diff.unmeasured);
	return tail ? `${lead} ${tail}` : lead;
}

// The locked body of scanTextResizeView – never call this without holding
// the tab's scan lock.
async function textResizeScanHoldingLock(tab, session) {
	await ensureContentScript(tab.id);
	let applied = null;
	try {
		applied = await sendToTab(tab.id, { type: 'scanner:text-resize-apply' });
	} catch (err) { /* page unreachable – reported as not measured */ }
	if (!applied || !applied.ok) return { ok: false, reason: 'not-measured' };
	try {
		// Layout, web fonts and the page's resize observers need a moment
		// to catch up with the larger text.
		await sleep(ScannerReflowOrchestration.SETTLE_MS);
		let measured = null;
		try {
			measured = await sendToTab(tab.id, { type: 'scanner:text-resize-measure' });
		} catch (err) { /* reported as not measured */ }
		if (!measured || !measured.ok || !measured.diff) return { ok: false, reason: 'not-measured' };
		const words = textResizeWords();
		const rule = ScannerTextResize.manualCheckRuleFor(measured.diff, words);
		// The pipeline runs with the text still enlarged, so its findings
		// and the check's screenshot show the 200% state.
		const freshTab = await chrome.tabs.get(tab.id);
		const result = await runScanPipeline(freshTab, {
			since: session,
			state: { label: ScannerTextResize.TEXT_RESIZE_LABEL, signature: null },
			extraManualCheckRules: rule ? [rule] : [],
			statusSuffix: textResizeStatusLine(measured.diff, words),
		});
		return { ok: true, summary: (result && result.summary) || null };
	} finally {
		// The stylesheet, the size markers and the scroll position go back
		// whatever happened above; a page that has gone needs nothing.
		try {
			await sendToTab(tab.id, { type: 'scanner:text-resize-restore', scroll: applied.scroll || null });
		} catch (err) { /* tab closed or navigated – nothing left to restore */ }
	}
}

/* ---- The manual 320 px reflow walkthrough (helper reflow320) ----
   The automated scan measures what a machine honestly can and moves the
   window back within one call. This helper does the same move and the same
   one-pass calibration, then LEAVES the page's tab in the narrow window so
   the auditor can work through four by-eye checks in it.

   Two divergences from scanReflowView, both deliberate:

   1. The tab's scan lock is taken for the move and calibration and RELEASED
      as soon as the view is armed. The automated scan holds the lock from
      baseline read to restore because the whole sequence is bounded machine
      work; here a human looks at the window for an unbounded time, and a
      held lock would block every ordinary scan on that tab until they
      finished — including the scans the walkthrough itself prompts.
   2. Restore is not in a finally block, because staying moved IS the
      arming's success. Restore runs on the arming's failure path, on
      disarm, and on the popup being closed by hand.

   Armed state lives in worker memory keyed by tab id: a restarted worker
   forgets it, which shows up as a narrow window the auditor closes by hand
   — the onRemoved listener below then clears the placeholder tab. */
const reflow320Armed = new Map();
const REFLOW320_STORE_KEY = 'reflow320Armed';
let reflow320Hydrated = null;

function hydrateReflow320Armed() {
	if (!reflow320Hydrated) {
		reflow320Hydrated = (async () => {
			if (!chrome.storage || !chrome.storage.session) return;
			try {
				const stored = await chrome.storage.session.get(REFLOW320_STORE_KEY);
				const mapObj = stored && stored[REFLOW320_STORE_KEY];
				if (mapObj && typeof mapObj === 'object') {
					Object.keys(mapObj).forEach(key => {
						const tabId = Number(key);
						if (Number.isInteger(tabId) && !reflow320Armed.has(tabId)) {
							reflow320Armed.set(tabId, mapObj[key]);
						}
					});
				}
			} catch (err) { /* session store unavailable */ }
		})();
	}
	return reflow320Hydrated;
}

async function persistReflow320Armed() {
	if (!chrome.storage || !chrome.storage.session) return;
	try {
		if (reflow320Armed.size === 0) {
			await chrome.storage.session.remove(REFLOW320_STORE_KEY);
		} else {
			const plain = {};
			reflow320Armed.forEach((entry, tabId) => { plain[String(tabId)] = entry; });
			await chrome.storage.session.set({ [REFLOW320_STORE_KEY]: plain });
		}
	} catch (err) { /* session store unavailable */ }
}

// The state shape both surfaces render: which check is showing, out of how
// many, and the automated evidence read while arming.
function reflow320StateFor(tabId) {
	const entry = reflow320Armed.get(tabId);
	if (!entry) return null;
	const position = ScannerHelpers.walkthroughStep('reflow320', entry.stepIndex);
	if (!position) return null;
	return {
		armed: true,
		tabId,
		// The audited page the armed view holds — the page a logged failure
		// attaches to while the page's tab is in the popup.
		pageUrl: entry.pageUrl,
		pageTitle: entry.pageTitle,
		stepIndex: position.index,
		stepCount: position.count,
		step: position.step,
		// The read-only automated evidence, in diffReflowMetrics shape: the
		// panel turns it into Recommended findings through the same pure
		// ScannerHelpers path the other helpers use.
		diff: entry.diff,
		measuredWidth: entry.measuredWidth,
	};
}

// The one armed view, if any. There is at most one in practice — arming
// moves a tab into a popup — so the surfaces need no tab id to address it.
function reflow320FirstArmedTabId() {
	const first = reflow320Armed.keys().next();
	return first.done ? null : first.value;
}

/* Put everything back exactly as reflowScanHoldingLock's finally block
   does, in the same order and with the same per-step guards: tab back,
   activation back, focus back, placeholder away, popup away. */
async function restoreReflow320View(entry) {
	const original = entry.original;
	try {
		await chrome.tabs.move(entry.tabId, { windowId: original.windowId, index: original.index });
	} catch (err) { /* original window gone — the tab stays where it is */ }
	if (original.active) {
		try {
			await chrome.tabs.update(entry.tabId, { active: true });
		} catch (err) { /* tab gone */ }
	}
	try {
		await chrome.windows.update(original.windowId, { focused: true });
	} catch (err) { /* original window gone */ }
	if (entry.placeholderTabId !== null) {
		try {
			await chrome.tabs.remove(entry.placeholderTabId);
		} catch (err) { /* already closed */ }
	}
	if (entry.popupWindowId !== null) {
		try {
			await chrome.windows.remove(entry.popupWindowId);
		} catch (err) { /* already closed */ }
	}
}

/* Arm the view. Both refusals are checked BEFORE any window is touched, for
   the same reason the automated scan checks them there: the injection choke
   would catch an AT-safe page later, but the window would already have
   moved. Polite refusals resolve with a reason the panel words. */
async function armReflow320View() {
	await hydrateReflow320Armed();
	const tab = await activeScannableTab();
	const session = await getSession();
	// The walkthrough's Recommended findings compare the narrow layout with a
	// base-width read of the same page, and a logged failure attaches to that
	// page's record.
	if (!session.pages[pageKeyFor(tab.url)]) return { ok: false, reason: 'no-base-scan' };
	if (session.guided && session.guided.atSafe) return { ok: false, reason: 'at-safe' };
	if (reflow320Armed.has(tab.id)) return { ok: true, state: reflow320StateFor(tab.id) };
	// The lock covers the move and calibration only — see divergence 1 above.
	await withTabScanLock(tab.id, () => armReflow320HoldingLock(tab));
	await updateCard(await getSession());
	return { ok: true, state: reflow320StateFor(tab.id) };
}

// The locked body of armReflow320View — never call this without holding the
// tab's scan lock.
async function armReflow320HoldingLock(tab) {
	// The diff baseline, read at the page's normal width before anything
	// moves. A failed read degrades to null, which counts every narrow-width
	// clip as new — the honest fallback.
	const before = await readReflowMetrics(tab.id);

	let tabsInWindow = [];
	try {
		tabsInWindow = await chrome.tabs.query({ windowId: tab.windowId });
	} catch (err) { /* degrade to no placeholder — the move itself still restores */ }
	const plan = ScannerReflowOrchestration.reflowRestorePlan(tabsInWindow, tab);
	const entry = {
		tabId: tab.id,
		// The audited page, recorded at arming: while the view is armed the
		// page's tab sits in a popup the active-tab lookup deliberately
		// skips, so the panel resolves "the page a logged failure is about"
		// from this armed state, never from the active tab.
		pageUrl: pageKeyFor(tab.url),
		pageTitle: tab.title || '',
		original: plan.original,
		placeholderTabId: null,
		popupWindowId: null,
		stepIndex: 0,
		diff: null,
		measuredWidth: null,
	};
	try {
		// Moving the only tab out of a window closes the window — and the
		// side panel docked to it — so a single-tab window gets a placeholder
		// tab parked in it first.
		if (plan.needsPlaceholder) {
			const placeholder = await chrome.tabs.create({ windowId: tab.windowId, url: 'about:blank', active: false });
			entry.placeholderTabId = placeholder.id;
		}

		let originalHeight = null;
		try {
			originalHeight = (await chrome.windows.get(tab.windowId)).height;
		} catch (err) { /* popupHeightFrom falls back */ }

		const popup = await chrome.windows.create({
			tabId: tab.id,
			type: 'popup',
			width: ScannerReflowOrchestration.POPUP_WIDTH_GUESS_PX,
			height: ScannerReflowOrchestration.popupHeightFrom(originalHeight),
			focused: true,
		});
		entry.popupWindowId = popup.id;

		await sleep(ScannerReflowOrchestration.SETTLE_MS);
		let after = await readReflowMetrics(tab.id);

		// ONE calibration pass, exactly as the automated scan does: adjust by
		// the measured miss, re-read, and live with whatever Chrome allows.
		const delta = ScannerReflowOrchestration.calibrationDelta(after && after.viewportWidth);
		if (delta !== 0) {
			try {
				const popupNow = await chrome.windows.get(entry.popupWindowId);
				await chrome.windows.update(entry.popupWindowId, {
					width: ScannerReflowOrchestration.calibratedOuterWidth(popupNow && popupNow.width, delta),
				});
				await sleep(ScannerReflowOrchestration.SETTLE_MS);
				const reread = await readReflowMetrics(tab.id);
				if (reread) after = reread;
			} catch (err) { /* keep the uncalibrated read — reported honestly */ }
		}

		// Read-only evidence for the walkthrough's Recommended findings. It
		// raises no findings of its own: the automated scan is the route that
		// records scanner-reflow evidence.
		entry.diff = ScannerReflowScan.diffReflowMetrics(before, after);
		entry.measuredWidth = after ? after.viewportWidth : null;
		reflow320Armed.set(tab.id, entry);
		await persistReflow320Armed();
	} catch (err) {
		// Arming failed part-way: put back whatever moved, then let the
		// failure surface — a half-moved window must never be left behind.
		await restoreReflow320View(entry);
		throw err;
	}
}

/* Disarm. Idempotent: with nothing armed it resolves as a plain success, so
   a second Restore press, a stale panel and a reopened panel all behave the
   same. No tab id needed — there is at most one armed view. */
async function disarmReflow320View() {
	await hydrateReflow320Armed();
	const tabId = reflow320FirstArmedTabId();
	if (tabId === null) return { ok: true, state: null };
	const entry = reflow320Armed.get(tabId);
	reflow320Armed.delete(tabId);
	await persistReflow320Armed();
	await restoreReflow320View(entry);
	await updateCard(await getSession());
	return { ok: true, state: null };
}

/* Read the armed state, or advance to the next by-eye check first. Moving on
   records nothing and answers nothing: the walkthrough is a reading order
   for the auditor's eyes, and only Log a finding writes anything. The last
   check stays put rather than wrapping. */
async function stepReflow320View(advance) {
	await hydrateReflow320Armed();
	const tabId = reflow320FirstArmedTabId();
	if (tabId === null) return { ok: true, state: null };
	if (advance) {
		const entry = reflow320Armed.get(tabId);
		const position = ScannerHelpers.walkthroughStep('reflow320', entry.stepIndex + 1);
		entry.stepIndex = position ? position.index : entry.stepIndex;
		await persistReflow320Armed();
		await updateCard(await getSession());
	}
	return { ok: true, state: reflow320StateFor(tabId) };
}

/* The popup closed by hand. Closing that window closes the page's tab with
   it, so there is nothing to move back — but the placeholder tab parked in
   the original window is still there, and the armed state would otherwise
   keep both surfaces offering Restore for a window that has gone. */
chrome.windows.onRemoved.addListener(async windowId => {
	await hydrateReflow320Armed();
	let removed = false;
	Array.from(reflow320Armed.entries()).forEach(([tabId, entry]) => {
		if (entry.popupWindowId !== windowId) return;
		reflow320Armed.delete(tabId);
		removed = true;
		if (entry.placeholderTabId !== null) {
			chrome.tabs.remove(entry.placeholderTabId).catch(() => { /* already closed */ });
		}
		chrome.windows.update(entry.original.windowId, { focused: true }).catch(() => { /* window gone */ });
		chrome.runtime.sendMessage({ type: 'scanner:reflow320-state', state: null }).catch(() => { /* no panel listening */ });
	});
	if (removed) await persistReflow320Armed();
});

// Offer hygiene: a closed tab forgets its offer and its dismissed memory; a
// navigating tab drops its offer (the watcher died with the page) and keeps
// dismissed memory only while it stays on the same page. The reducer's
// same-store no-op return keeps these high-frequency listeners cheap –
// nothing is persisted or broadcast unless something actually changed.
chrome.tabs.onRemoved.addListener(tabId => {
	focusPictureStore.delete(tabId);
	applyStateOfferEvent({ type: 'tab-removed', tabId })
		.then(({ changed }) => { if (changed) broadcastStateOffer(tabId, null); })
		.catch(() => { /* best effort */ });
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
	if (!changeInfo.url && changeInfo.status !== 'loading') return;
	const url = changeInfo.url || (tab && tab.url) || '';
	applyStateOfferEvent({ type: 'navigated', tabId, pageKey: pageKeyFor(url), loading: changeInfo.status === 'loading' })
		.then(({ changed }) => { if (changed) return broadcastStatesFor(tabId); return null; })
		.catch(() => { /* best effort */ });
});

// ---- Auto-drive (scan every pending sample page) ----

function sleep(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

function waitForTabLoad(tabId, timeoutMs) {
	return new Promise((resolve, reject) => {
		let settled = false;
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			chrome.tabs.onUpdated.removeListener(onUpdated);
			reject(codedError('page-load-timeout', ScannerContent.text('error.pageLoadTimeout')));
		}, timeoutMs);
		function finish() {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			chrome.tabs.onUpdated.removeListener(onUpdated);
			resolve();
		}
		function onUpdated(updatedTabId, info) {
			if (updatedTabId === tabId && info.status === 'complete') finish();
		}
		chrome.tabs.onUpdated.addListener(onUpdated);
		chrome.tabs.get(tabId).then(tab => {
			if (tab && tab.status === 'complete') finish();
		}).catch(() => { /* resolved or rejected by the listener/timer */ });
	});
}

async function setAutoDriveState(state) {
	const next = state && state.active ? Object.assign({}, state, { owner: WORKER_RUN_ID }) : state;
	await chrome.storage.local.set({ autoDrive: next });
}

// A scored candidate's findings, summarised to just what the novelty
// calculation in ScannerSamplePlan.scoreCandidates needs (ruleId + criteria
// set) — kept in scan order, matching the page's own finding order.
// The page's own findings in the unit the page record counts: confirmed
// findings from its page scan, never manual checks, best-practice
// suggestions or a labelled state's findings, so a candidate's new-finding
// count can never exceed the page's finding count.
function findingsSummaryForPage(session, pageKey) {
	return (session.findings || [])
		.filter(f => f.pageUrl === pageKey && f.status === 'violation' && !f.advisory && !String(f.stateLabel || '').trim())
		.map(f => ({ ruleId: f.ruleId || f.id || '', criteria: (f.wcagCriteria || []).map(c => c.wcag) }));
}

/* Score one sitemap candidate page for the "Suggest a sample from the
   sitemap" flow: read its violation/
   element-type counts. A page the auditor has already scanned for real is
   never rescanned — its existing coverage record is trusted and just read.
   A genuinely new candidate is scanned with the normal pipeline (skipping
   screenshot capture, which scoring never needs — the auditor rescans a
   page they keep to pick up evidence screenshots) and KEEPS its page and
   finding records exactly like a normal auto-drive scan: a page later
   accepted into the sample plan already carries real findings, and a
   discarded page's scan is simply left in the session (matching every other
   "scan a page, decide later" flow in the Scanner) rather than silently
   erased. */
async function scoreCandidatePage(tab, targetUrl) {
	const pageKey = pageKeyFor(targetUrl);
	let session = await getSession();
	if (session.pages[pageKey]) {
		const record = session.pages[pageKey];
		return {
			url: pageKey,
			name: record.title || pageKey,
			violationCount: Number(record.violationCount || 0),
			elementTypes: record.elementTypes || [],
			findings: findingsSummaryForPage(session, pageKey),
		};
	}
	await scanTab(tab, { skipCapture: true });
	session = await getSession();
	const record = session.pages[pageKey] || {};
	return {
		url: pageKey,
		name: record.title || tab.title || pageKey,
		violationCount: Number(record.violationCount || 0),
		elementTypes: record.elementTypes || [],
		findings: findingsSummaryForPage(session, pageKey),
	};
}

/* Walk a list of target pages in one foreground tab (captureVisibleTab
   needs the tab visible), scanning each with the same pipeline as a manual
   scan. Two modes share this machinery:
   - the default 'plan' mode walks every not-yet-scanned sample-plan page —
     a convenience for public sites, pages behind logins are better walked
     manually;
   - 'sitemap-score' walks a supplied list of sitemap candidate URLs,
     scoring rather than fully scanning each one (see scoreCandidatePage)
     for the sitemap-suggestion flow. Both modes report the same
     active/done/total/currentUrl progress shape (tagged with `mode`) so the
     panel's existing auto-drive status line and cancel button work for
     either without new plumbing. */
/* Both modes share the autoDrive state and the autoDriveCancel flag, so one
   drive runs at a time: a second start would reset the flag a Stop for the
   first had set. */
let autoDriveRunning = false;

async function autoDriveScan(options) {
	if (autoDriveRunning) throw new Error('An automatic scan is already running. Stop it before starting another.');
	autoDriveRunning = true;
	try {
		return await runAutoDrive(options);
	} finally {
		autoDriveRunning = false;
	}
}

async function driveTabOpen(tabId) {
	try {
		await chrome.tabs.get(tabId);
		return true;
	} catch (err) {
		return false;
	}
}

async function runAutoDrive(options) {
	const opts = options || {};
	const mode = opts.mode === 'sitemap-score' ? 'sitemap-score' : 'plan';
	let targets;
	let started;
	if (mode === 'sitemap-score') {
		targets = Array.isArray(opts.targets) ? opts.targets : [];
		if (!targets.length) throw new Error('No sitemap candidates to score.');
	} else {
		started = await getSession();
		targets = ScannerSamplePlan.pendingTargets(started.samplePlan, started.pages);
		if (!targets.length) {
			throw new Error('Every page in the sample has already been scanned in this browser.');
		}
	}
	await chrome.storage.local.set({ autoDriveCancel: false });
	const driveTab = await chrome.tabs.create({ url: targets[0].url, active: true });
	const results = [];
	const scored = [];
	let cancelled = false;
	try {
		for (let i = 0; i < targets.length; i++) {
			if (await autoDriveCancelled()) { cancelled = true; break; }
			await setAutoDriveState({ active: true, mode, done: i, total: targets.length, currentUrl: targets[i].url });
			try {
				if (i > 0) await chrome.tabs.update(driveTab.id, { url: targets[i].url, active: true });
				await waitForTabLoad(driveTab.id, 30000);
				// Give client-side rendering a moment to settle before axe runs.
				await sleep(900);
				if (await autoDriveCancelled()) { cancelled = true; break; }
				const tab = await chrome.tabs.get(driveTab.id);
				if (!await tabUrlIsWorkable(tab.url)) throw new Error('The page redirected somewhere that cannot be scanned.');
				// A page that sent the tab elsewhere, such as to a sign-in page,
				// was not scanned: scanning the landing page in its name would
				// mark it done and file another page's results under it.
				if (!WorkbenchPageIdentity.sameLandingPage(targets[i].url, tab.url)) {
					throw new Error(`The page went to ${tab.url} instead, so it was not scanned. Open it yourself, sign in if it asks, then scan it.`);
				}
				if (mode === 'sitemap-score') {
					scored.push(await scoreCandidatePage(tab, targets[i].url));
				} else {
					await scanTab(tab, { cancelCheck: autoDriveCancelled, since: started });
				}
				results.push({ url: targets[i].url, ok: true });
				// A Stop during a page's screenshots skips the rest of them.
				if (mode !== 'sitemap-score' && await autoDriveCancelled()) { cancelled = true; break; }
			} catch (err) {
				// Closing the drive's tab stops the drive: the pages not yet
				// reached were never tried, so none is listed as failed.
				if (err?.code === 'scan-cleared' || !await driveTabOpen(driveTab.id)) { cancelled = true; break; }
				results.push({ url: targets[i].url, ok: false, error: String(err && err.message || err) });
			}
		}
	} finally {
		// Nothing awaited in here may reject: a rejection escaping a finally
		// block replaces any in-flight exception from the try body — the same
		// hazard the `return` guard note below is about.
		try { await chrome.tabs.remove(driveTab.id); } catch (err) { /* already closed */ }
		try {
			await setAutoDriveState({
				active: false, mode, done: results.length, total: targets.length, results, cancelled,
				cleared: !!started && ScannerSessionMerge.wasCleared(started),
			});
		} catch (err) { /* state reset is best effort */ }
		if (mode === 'sitemap-score') {
			try {
				const { panelSettings } = await chrome.storage.local.get('panelSettings');
				const partition = ScannerSamplePlan.scoreCandidates(scored, {
					keepRepeatedErrorPages: !!(panelSettings && panelSettings.keepRepeatedErrorPages),
				});
				const sitemapTarget = await sitemapStorageTarget();
				const stored = await sitemapTarget.store.get(sitemapTarget.key);
				const suggestion = stored[sitemapTarget.key];
				// If the auditor discarded the suggestion while scoring was in
				// flight, the key is gone — don't resurrect it with scored data.
				// (Guard, not a `return`: a return here would run inside finally
				// and swallow any in-flight exception.)
				if (suggestion) {
					await sitemapTarget.store.set({
						[sitemapTarget.key]: Object.assign({}, suggestion, {
							phase: 'scored',
							keep: partition.keep,
							repeatsOnly: partition.repeatsOnly,
							discard: partition.discard,
							// Flat, true-scan-order facts: the panel re-derives
							// pre-ticks/reasons from this via ScannerSamplePlan.reviewCandidates
							// at render time, since the target-aware "first satisfier"
							// rule needs the real walk order, not the group-partitioned one.
							all: partition.all,
							// The review reports pages that did not load and a
							// stop before the last page.
							failed: results.filter(r => !r.ok).map(r => ({ url: r.url })),
							cancelled,
						}),
					});
				}
			} catch (err) { /* scoring hand-off is best effort */ }
		}
	}
	return { ok: true, results };
}

// ---- Manual test helpers ----

async function helperTab() {
	const tab = await activeScannableTab();
	await ensureHelperScript(tab.id);
	return tab;
}

/* The tab whose visible page is a helper finding's evidence. Normally the
   active page tab. While the 320 px reflow walkthrough is armed the page's
   tab sits in a popup window, which activePageTab skips by design, so that
   tab is resolved directly — the page AT 320 px is the evidence a 1.4.10
   failure needs, and the auditor is looking straight at it. */
async function helperEvidenceTab(finding) {
	if (typeof hydrateReflow320Armed === 'function') await hydrateReflow320Armed();
	const armedTabId = reflow320FirstArmedTabId();
	if (finding && finding.helperId === 'reflow320' && armedTabId !== null) {
		const tab = await chrome.tabs.get(armedTabId);
		await ensureHelperScript(tab.id);
		return tab;
	}
	return helperTab();
}

/* The recorder lives in every frame, so starting it, stopping it and
   clearing its overlay have to reach every frame. Everything else the panel
   asks for is a page-level question the top frame answers. */
const HELPER_ALL_FRAME_COMMANDS = new Set(['helper:tab-start', 'helper:tab-stop', 'helper:tab-keep', 'helper:clear']);

/* What the Workbench keeps in a browser. Every page on its address shares
   that storage, so these names tell whether audits are saved there even when
   the Workbench is closed or sits in another folder of the same site. */
const WORKBENCH_STORES = Object.freeze({
	databases: ['a11yAudit', 'a11yAiFeedback', 'fettleReportTemplate'],
	keys: '^(a11yAudit|a11yLastSeenVersion$|fettle[A-Z:])',
});

/* Runs in the page. With `checkOnly` it answers whether the Workbench or its
   saved work is here: true, false, or null when the page cannot tell. Without
   it, it clears only after an answer of false, and never removes a name the
   Workbench uses, so a Workbench opened meanwhile keeps its audits. */
async function clearVisitorDocument(expectedUrl, workbench, checkOnly) {
	if (location.href !== expectedUrl || !['http:', 'https:'].includes(location.protocol)) return null;

	const savedKey = new RegExp(workbench.keys);
	const holdsSavedKeys = () => Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).some(key => savedKey.test(key));
	const isWorkbenchDatabase = name => workbench.databases.includes(name);
	const holdsWorkbench = async () => {
		if (document.documentElement.getAttribute('data-a11y-workbench') === '1' || holdsSavedKeys()) return true;
		return (await indexedDB.databases()).some(({ name }) => isWorkbenchDatabase(name));
	};
	let checkTimer;
	const held = await Promise.race([
		Promise.resolve().then(holdsWorkbench).catch(() => null),
		new Promise(resolve => { checkTimer = setTimeout(() => resolve(null), 2500); }),
	]);
	clearTimeout(checkTimer);
	if (checkOnly) return { workbench: held };
	if (held !== false) return null;

	const cookieNames = () => document.cookie.split(';').map(cookie => cookie.trim().split('=')[0]).filter(Boolean);
	const clearCookies = () => {
		const names = cookieNames();
		if (!names.length) return true;
		const segments = location.pathname.split('/', 64);
		const paths = new Set(['/']);
		for (let index = 1; index <= segments.length; index++) {
			const prefix = segments.slice(0, index).join('/');
			paths.add(prefix);
			paths.add(prefix + '/');
		}
		const labels = location.hostname.split('.');
		const domains = [''].concat(labels.map((_, index) => '; Domain=' + labels.slice(index).join('.')));
		// In a frame from another site the browser ignores a cookie written
		// without SameSite=None, and the old one would stay.
		const crossSite = '; Secure; SameSite=None';
		const security = location.protocol === 'https:' ? [crossSite, crossSite + '; Partitioned'] : [''];
		for (const name of names) for (const path of paths) {
			if (/[;\r\n]/.test(path)) continue;
			for (const domain of domains) for (const flag of security) {
				document.cookie = name + '=; Max-Age=0; Path=' + path + domain + flag;
			}
		}
		return cookieNames().length === 0;
	};
	const clearDatabases = async () => {
		const databases = await indexedDB.databases();
		const results = await Promise.all(databases.map(({ name }) => new Promise(resolve => {
			if (isWorkbenchDatabase(name)) { resolve(false); return; }
			const request = indexedDB.deleteDatabase(name);
			request.onsuccess = () => resolve(true);
			request.onerror = request.onblocked = () => resolve(false);
		})));
		return results.every(Boolean);
	};
	const clearCaches = async () => {
		// A plain http page has no Cache Storage to clear.
		if (typeof caches === 'undefined') return true;
		const names = await caches.keys();
		await Promise.all(names.map(name => caches.delete(name)));
		return (await caches.keys()).length === 0;
	};
	const clearFiles = async () => {
		if (!navigator.storage?.getDirectory) return true;
		const root = await navigator.storage.getDirectory();
		for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
		return (await root.keys().next()).done;
	};
	const clearers = {
		cookies: clearCookies,
		localStorage: () => {
			if (holdsSavedKeys()) return false;
			localStorage.clear();
			return localStorage.length === 0;
		},
		sessionStorage: () => { sessionStorage.clear(); return sessionStorage.length === 0; },
		databases: clearDatabases,
		caches: clearCaches,
		files: clearFiles,
	};
	const status = Object.fromEntries(Object.keys(clearers).map(store => [store, 'unconfirmed']));
	const tasks = Promise.allSettled(Object.entries(clearers).map(([store, clear]) => Promise.resolve().then(clear).then(cleared => {
		status[store] = cleared === true ? 'cleared' : 'remaining';
	})));
	let timer;
	try {
		await Promise.race([tasks, new Promise(resolve => { timer = setTimeout(resolve, 2500); })]);
		return { ...status };
	} finally {
		clearTimeout(timer);
	}
}

const VISITOR_FRAME = () => ({ url: location.href, children: window.frames.length });

// Every document of the tab the Scanner can read. One frame that refuses
// must not hide the page itself.
async function visitorDocuments(tabId) {
	const read = target => chrome.scripting.executeScript({ target: { tabId, ...target }, func: VISITOR_FRAME, args: [] });
	try {
		return await read({ allFrames: true });
	} catch (err) {
		return read({ frameIds: [0] });
	}
}

// The site a document's data belongs to, or '' for one with none of its own.
function visitorSite(url) {
	try {
		const { protocol, host } = new URL(url);
		return protocol === 'http:' || protocol === 'https:' ? host : '';
	} catch (err) {
		return '';
	}
}

const VISITOR_TAB_WAIT_MS = 3000;

/* Why the page's data must stay, or null when it may go. The tool may not
   run where the Workbench is or keeps audits: a published address, the saved
   Workbench address, a page or frame that is the Workbench or holds its
   storage, or an address another open tab has the Workbench on. A page or tab
   that cannot answer is refused too. A frame that cannot answer goes in
   `unsure`, and the caller leaves it alone. */
async function visitorRefusal(tab, frames, unsure = new Set()) {
	const holdsAudits = url => codedFailure('visitor-workbench', ScannerContent.text('visitor.workbench', { site: visitorSite(url) }));
	const notKnown = url => codedFailure('visitor-unsure', ScannerContent.text('visitor.unsure', { site: visitorSite(url) }));
	const tabNotKnown = url => codedFailure('visitor-other-tab', ScannerContent.text('visitor.otherTab', { site: visitorSite(url) }));
	const ask = async (target, url) => {
		let timer;
		try {
			const [answer] = await Promise.race([
				chrome.scripting.executeScript({ target, func: clearVisitorDocument, args: [url, WORKBENCH_STORES, true] }),
				new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('No answer')), VISITOR_TAB_WAIT_MS); }),
			]);
			return typeof answer?.result?.workbench === 'boolean' ? answer.result.workbench : null;
		} catch (err) {
			return null;
		} finally {
			clearTimeout(timer);
		}
	};
	const known = new Set(ScannerBridgeOrigins.DEFAULT_ORIGINS);
	const saved = ScannerBridgeOrigins.normaliseOrigin(await workbenchOriginSetting());
	if (saved) known.add(saved);
	const documents = frames.filter(frame => visitorSite(frame.result?.url));
	const published = documents.find(frame => known.has(ScannerBridgeOrigins.originOf(frame.result.url)));
	if (published) return holdsAudits(published.result.url);
	const answers = await Promise.all(documents.map(frame => ask({ tabId: tab.id, documentIds: [frame.documentId] }, frame.result.url)));
	const holder = documents[answers.indexOf(true)];
	if (holder) return holdsAudits(holder.result.url);
	for (const [index, frame] of documents.entries()) {
		if (answers[index] === false) continue;
		if (frame.frameId === 0) return notKnown(frame.result.url);
		unsure.add(frame.documentId);
	}
	const origins = new Set(documents.map(frame => ScannerBridgeOrigins.originOf(frame.result.url)));
	let open;
	try { open = await chrome.tabs.query({}); }
	catch (err) { return notKnown(tab.url); }
	const others = open.filter(other => other.id !== tab.id && origins.has(ScannerBridgeOrigins.originOf(other.url)));
	const opened = await Promise.all(others.map(other => ask({ tabId: other.id, frameIds: [0] }, other.url)));
	const workbenchTab = others[opened.indexOf(true)];
	if (workbenchTab) return holdsAudits(workbenchTab.url);
	const silent = others[opened.indexOf(null)];
	return silent ? tabNotKnown(silent.url) : null;
}

// The other sites with a frame in the page, named before anything is cleared.
async function firstVisitorSites(message) {
	await assertPageTouchAllowed();
	const tab = await activeScannableTab();
	const frames = tab.url === message.url && tab.id === message.tabId ? await visitorDocuments(tab.id) : [];
	if (frames.find(frame => frame.frameId === 0)?.result?.url !== message.url) return codedFailure('visitor-page-changed', ScannerContent.text('visitor.changed'));
	const refusal = await visitorRefusal(tab, frames);
	if (refusal) return refusal;
	const own = visitorSite(message.url);
	return { ok: true, sites: [...new Set(frames.map(frame => visitorSite(frame.result?.url)))].filter(site => site && site !== own).sort() };
}

// Clears the page and the frames of the sites named in `message.sites`, the
// list the auditor agreed to. A frame from any other site is left alone.
async function firstVisitor(message) {
	await assertPageTouchAllowed();
	const tab = await activeScannableTab();
	const changed = () => codedFailure('visitor-page-changed', ScannerContent.text('visitor.changed'));
	if (tab.url !== message.url || tab.id !== message.tabId) return changed();
	if (!/^https?:/i.test(tab.url)) return codedFailure('visitor-page-scheme', ScannerContent.text('visitor.http'));
	const execute = (target, func, args) => chrome.scripting.executeScript({ target: { tabId: tab.id, ...target }, func, args });
	return withTabScanLock(tab.id, async () => {
		await assertPageTouchAllowed();
		const frames = await visitorDocuments(tab.id);
		const top = frames.find(frame => frame.frameId === 0);
		if (top?.result?.url !== message.url || !top.documentId) return changed();
		const expectedFrames = 1 + frames.reduce((total, frame) => total + (frame.result?.children || 0), 0);
		const agreed = new Set([visitorSite(message.url)].concat(Array.isArray(message.sites) ? message.sites : []));
		const own = frames.filter(frame => !frame.result || visitorSite(frame.result.url));
		const targets = own.filter(frame => !frame.result || agreed.has(visitorSite(frame.result.url)));
		const unsure = new Set();
		const refusal = await visitorRefusal(tab, targets, unsure);
		if (refusal) return refusal;
		const cleared = await Promise.allSettled(targets.map(frame => unsure.has(frame.documentId) ? null : execute(
			{ documentIds: [frame.documentId] }, clearVisitorDocument, [frame.result?.url || '', WORKBENCH_STORES, false]
		)));
		const missing = Math.max(0, expectedFrames - frames.length);
		const incomplete = cleared.flatMap((frame, index) => {
			const status = frame.status === 'fulfilled' ? frame.value?.[0]?.result : null;
			if (status && typeof status === 'object' && Object.values(status).every(value => value === 'cleared')) return [];
			const target = targets[index];
			return [{ site: visitorSite(target.result?.url), top: target.frameId === 0, status }];
		});
		try {
			const reload = await execute({ documentIds: [top.documentId] }, url => {
				if (location.href !== url) return false;
				setTimeout(() => location.reload(), 100);
				return true;
			}, [message.url]);
			if (!reload[0]?.result) return codedFailure('visitor-reload', ScannerContent.text('visitor.reloadFailed'));
		} catch (err) {
			return codedFailure('visitor-reload', ScannerContent.text('visitor.reloadFailed'));
		}
		return { ok: true, failed: missing + incomplete.length, incomplete, missing, leftAlone: own.length - targets.length };
	});
}

/* Generic passthrough for helper commands that need no service-worker
   involvement beyond injection: the panel names the in-page command, the
   content script answers. */
async function helperRun(command, extra) {
	const tab = await helperTab();
	const message = Object.assign({ type: command }, extra || {});
	let response;
	if (HELPER_ALL_FRAME_COMMANDS.has(command)) {
		response = await sendToHelperFrames(tab.id, message);
		if (command === 'helper:tab-start' && message.picked && !response?.ok) {
			await sendToHelperFrames(tab.id, { type: 'helper:tab-stop' });
		}
	}
	else if (message.frame) response = await sendToOwningFrame(tab.id, message);
	else response = await sendToTopFrame(tab.id, message);
	if (!response) throw new Error('The page did not respond – reload it and try again.');
	return response;
}

/* A command about one recorded stop — re-enacting it — belongs to the frame
   that recorded it: its selector means nothing in any other document. The
   stop carries its frame's token, every frame is asked, and the frame that
   owns the token is the one that acts. If that frame has gone (the page
   re-rendered, the iframe was replaced), the top frame answers as it always
   did, so the auditor gets the page's own account rather than silence. */
async function sendToOwningFrame(tabId, message) {
	const frameIds = helperFrameIds.get(tabId) || [0];
	const answers = await Promise.all(frameIds.map(frameId =>
		sendToFrame(tabId, frameId, message).then(
			response => ({ frameId, response }),
			() => ({ frameId, response: null })
		)));
	const owner = answers.find(answer => answer.response && !answer.response.notThisFrame);
	if (owner) return owner.response;
	const fallback = Object.assign({}, message);
	delete fallback.frame;
	return sendToTopFrame(tabId, fallback);
}

function helperCaptureTags(finding, annotation, pageUrl) {
	const sourced = (finding.wcagCriteria || []).map(c => ({ source: 'criterion', text: `WCAG ${c.wcag}` }));
	sourced.push({ source: 'rule', text: 'Manual test tool' });
	sourced.push({ source: 'date', text: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) });
	return chipTagsFor(sourced, annotation, { page: pageChipText(pageUrl || finding.pageUrl) });
}

/* Full-viewport captures are far larger than the scan pipeline's cropped
   element shots, and the Workbench stores every screenshot in
   localStorage — uncompressed PNGs of a whole high-DPI viewport blow its
   quota after a few imports. Downscale and re-encode as JPEG: still
   clearly legible evidence, roughly a tenth of the bytes. */
const VIEWPORT_CAPTURE_MAX_WIDTH = 1400; // device px
const VIEWPORT_CAPTURE_JPEG_QUALITY = 0.82;

async function compressViewportCapture(dataUrl) {
	const blob = await (await fetch(dataUrl)).blob();
	const bitmap = await createImageBitmap(blob);
	const scale = Math.min(1, VIEWPORT_CAPTURE_MAX_WIDTH / bitmap.width);
	const width = Math.max(1, Math.round(bitmap.width * scale));
	const height = Math.max(1, Math.round(bitmap.height * scale));
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext('2d');
	ctx.drawImage(bitmap, 0, 0, width, height);
	bitmap.close();
	const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: VIEWPORT_CAPTURE_JPEG_QUALITY });
	return blobToDataUrl(out);
}

/* Full-viewport evidence capture for helper findings whose evidence IS the
   page state (the tab-stop path overlay, the structure labels, the page
   under spacing overrides): draw the pinned annotation card, capture the
   whole visible tab, clear the card and leave any working overlay in
   place. */
function helperCaptureViewport(...args) {
	return takePageTurn(() => helperViewportInTurn(...args));
}

async function helperViewportInTurn(tab, finding, includeTags) {
	if (includeTags !== false) {
		const annotation = await annotationSettingsNow();
		const prep = await sendToTopFrame(tab.id, {
			type: 'helper:annotate',
			payload: { description: ScannerDescriptions.firstClause(finding.description), tags: helperCaptureTags(finding, annotation, tab.url), annotation },
		});
		if (!prep || !prep.ok) return codedFailure('screenshot-annotation', ScannerContent.text('error.screenshotAnnotation'), (prep && prep.error) || undefined);
	}
	try {
		const shot = await throttledCapture(tab);
		const view = await pageViewRecordOn(tab.id);
		const compressed = await compressViewportCapture(shot);
		return { ok: true, dataUrl: compressed, view };
	} catch (err) {
		return screenshotFailure(err);
	} finally {
		try { await sendToTopFrame(tab.id, { type: 'helper:annotate-clear' }); } catch (err) { /* page may have navigated */ }
	}
}

/* Store a helper outcome (finding or Workbench check pointer) in the
   session, capturing evidence on the way when asked: 'element' uses the
   scan pipeline's highlight-and-crop capture, 'viewport' captures the whole
   visible page with an annotation card. */
async function helperLogFinding(finding, captureMode, includeTags) {
	if (!finding || !finding.id) throw new Error('No finding supplied.');
	const session = await getSession();
	const browser = session.browser || browserInfo();
	finding.browser = finding.browser || browser;
	let failure = null;
	ScannerEvidence.applyScreenshotState(
		finding,
		captureMode === 'none' ? ScannerEvidence.SCREENSHOT_STATES.DECLINED : ScannerEvidence.SCREENSHOT_STATES.LOST,
		''
	);
	if (captureMode === 'element' || captureMode === 'viewport') {
		try {
			const tab = await helperEvidenceTab(finding);
			if (pageKeyFor(tab.url) !== pageKeyFor(finding.pageUrl)) {
				failure = codedFailure('screenshot-tab-moved', ScannerContent.text('error.screenshotTabMoved'));
			} else if (captureMode === 'element') {
				await ensureContentScript(tab.id);
				const representative = ScannerFinding.representativeOccurrenceFor(finding);
				const result = await captureFindingScreenshot(
					tab,
					finding,
					includeTags !== false,
					representative && representative.id,
					representative && representative.index
				);
				if (result.ok) {
					ScannerEvidence.markScreenshotCaptured(finding, result.dataUrl, includeTags !== false, result.view);
					finding.screenshotOccurrenceId = result.occurrenceId;
				} else {
					failure = result;
				}
			} else {
				const result = await helperCaptureViewport(tab, finding, includeTags);
				if (result.ok) {
					ScannerEvidence.markScreenshotCaptured(finding, result.dataUrl, includeTags !== false, result.view);
				} else {
					failure = result;
				}
			}
		} catch (err) {
			failure = screenshotFailure(err);
		}
	}
	if (failure) ScannerEvidence.markScreenshotFailure(finding, failure.error, failure.code);
	// The capture path can take seconds, during which another handler may
	// have written the session. Re-read and push the finding onto the fresh
	// copy rather than writing back the stale in-memory object and
	// clobbering that concurrent change.
	const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	fresh.browser = fresh.browser || browser;
	fresh.findings.push(finding);
	await setSession(fresh);
	return { ok: true, findingId: finding.id, screenshotCaptured: !!finding.screenshot, captureError: failure ? failure.error : null };
}

// ---- Workbench bridge (send findings / adopt pages over postMessage) ----

const BRIDGE_FILES = ['content/bridge.js'];

// The auditor's own Workbench address (Settings › Organisation › Workbench
// address), read fresh per action since the worker outlives many panel
// sessions.
async function workbenchOriginSetting() {
	const stored = await chrome.storage.local.get('panelSettings');
	return ScannerBridgeOrigins.normaliseAddress((stored.panelSettings || {}).workbenchOrigin);
}

async function probeBridgeCandidate(tab) {
	if (!tab || !tab.id) return false;
	try {
		await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: BRIDGE_FILES });
		const response = await sendToTab(tab.id, { type: 'bridge:check' });
		return !!(response && response.workbench);
	} catch (err) {
		return false;
	}
}

async function focusBridgeTab(tab) {
	if (!tab || !tab.id || typeof chrome === 'undefined') return;
	try {
		if (chrome.windows && typeof chrome.windows.update === 'function' && tab.windowId != null) {
			await chrome.windows.update(tab.windowId, { focused: true });
		}
		if (chrome.tabs && typeof chrome.tabs.update === 'function') {
			await chrome.tabs.update(tab.id, { active: true });
		}
	} catch (err) {
		// Focusing is best-effort; sending still proceeds if the browser refuses.
	}
}

async function bridgeTab() {
	// The bridge injects into a Workbench tab, not the page under test,
	// but AT-safe means the Scanner touches NO page — one rule, no carve-outs.
	await assertPageTouchAllowed();
	let active = null;
	let activeErr = null;
	try {
		active = await activeScannableTab({ allowFile: true });
	} catch (err) {
		activeErr = err;
	}
	const canQueryTabs = typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.query === 'function';
	if (!active && !canQueryTabs) {
		if (activeErr) throw activeErr;
		throw new Error(ScannerBridgeOrigins.refusalMessage(''));
	}
	const allowedOrigin = await workbenchOriginSetting();
	// The origin gate runs before any script reaches any tab: the bridge
	// carries the whole export, and a page's own marker attribute is not
	// proof that it is the Workbench. Local files share one origin, so a
	// file:// tab passes only when it is the exact saved Workbench file.
	const activeAllowed = !!(active && ScannerBridgeOrigins.isAllowed(active.url, allowedOrigin));
	if (activeAllowed) {
		await chrome.scripting.executeScript({ target: { tabId: active.id }, files: BRIDGE_FILES });
		const activeCheck = await sendToTab(active.id, { type: 'bridge:check' }).catch(() => null);
		if (activeCheck && activeCheck.workbench) return active;
	}
	// Search open tabs in normal windows so the auditor does not need to focus
	// the Workbench tab before sending findings or adopting sample pages.
	if (canQueryTabs) {
		let openTabs = [];
		try {
			openTabs = await chrome.tabs.query({ windowType: 'normal' });
		} catch (err) {
			openTabs = [];
		}
		const activeId = active && active.id;
		const activeWinId = active && active.windowId;
		const candidates = (openTabs || [])
			.filter(t => t && t.id != null && t.id !== activeId && ScannerBridgeOrigins.isAllowed(t.url, allowedOrigin))
			.sort((a, b) => {
				const sameWinA = activeWinId != null && a.windowId === activeWinId ? 1 : 0;
				const sameWinB = activeWinId != null && b.windowId === activeWinId ? 1 : 0;
				if (sameWinA !== sameWinB) return sameWinB - sameWinA;
				return (b.lastAccessed || 0) - (a.lastAccessed || 0);
			});
		for (const candidate of candidates) {
			if (await probeBridgeCandidate(candidate)) return candidate;
		}
	}
	if (activeAllowed) return active;
	if (active) throw new Error(ScannerBridgeOrigins.refusalMessage(active.url));
	if (activeErr) throw activeErr;
	throw new Error(ScannerBridgeOrigins.refusalMessage(''));
}

// Quick pre-check so the panel can warn (or not) before a bridge action:
// is the Workbench open in an allowed tab? A refusal carries the message the
// panel shows.
async function bridgeCheck() {
	try {
		const tab = await bridgeTab();
		const response = await sendToTab(tab.id, { type: 'bridge:check' });
		return { ok: true, workbench: !!(response && response.workbench), origin: ScannerBridgeOrigins.originOf(tab.url) };
	} catch (err) {
		return Object.assign({ ok: true, workbench: false, error: (err && err.message) || '' }, refusalReason(err));
	}
}

async function bridgeSendExport() {
	const session = await getSession();
	const payload = ScannerExport.buildScannerExport(ScannerExport.exportableSession(session));
	// An envelope that fails its own contract is refused here, before it
	// travels: the Workbench would reject it on import, and the panel's
	// export status line is where the auditor learns what to do next.
	if (ScannerExport.validateScannerExport(payload).length) throw new Error(ScannerContent.text('export.bridgeInvalid'));
	const message = { type: 'bridge:send-export', payload };
	// The browser refuses an extension message over 64 MiB, counted in bytes.
	if (new TextEncoder().encode(JSON.stringify(message)).byteLength > 64 * 1024 * 1024) throw new Error(ScannerContent.text('export.bridgeTooLarge'));
	const tab = await bridgeTab();
	// Bring the Workbench tab into view so its import confirmation prompt is
	// visible when the send was started from another tab.
	await focusBridgeTab(tab);
	const response = await sendToTab(tab.id, message);
	if (response && response.pending) return { pending: true };
	if (!response || !response.ok) throw new Error((response && response.error) || 'The Workbench did not accept the findings.');
	return { ok: true, summary: response.summary };
}

async function bridgeAdoptPages() {
	const tab = await bridgeTab();
	const response = await sendToTab(tab.id, { type: 'bridge:request-pages' });
	if (!response || !response.ok) throw new Error((response && response.error) || ScannerContent.text('error.adoptSample'));
	const seen = new Set();
	const plan = [];
	(response.samplePages || []).forEach(page => {
		const url = String(page && page.url || '').trim();
		if (!url) return;
		const key = ScannerSamplePlan.normalisePageUrl(url);
		if (seen.has(key)) return;
		seen.add(key);
		plan.push({ workbenchId: page.id || null, name: String(page.name || url).trim() || url, url });
	});
	if (!plan.length) throw new Error('The Workbench has no sample pages with URLs yet. Add pages there first, or import an audit JSON instead.');
	const session = await getSession();
	session.samplePlan = plan;
	await setSession(session);
	return { ok: true, count: plan.length };
}

// ---- Record pages as you browse ----

async function recordingStorageTarget() {
	if (await tutorialIsActive()) {
		return { store: (chrome.storage && chrome.storage.session) || chrome.storage.local, key: 'tutorialRecording' };
	}
	return { store: chrome.storage.local, key: 'recording' };
}

async function sitemapStorageTarget() {
	if (await tutorialIsActive()) {
		return { store: (chrome.storage && chrome.storage.session) || chrome.storage.local, key: 'tutorialSitemapSuggestion' };
	}
	return { store: chrome.storage.local, key: 'sitemapSuggestion' };
}

async function getRecordingState() {
	const target = await recordingStorageTarget();
	const stored = await target.store.get(target.key);
	return stored[target.key] || { active: false, candidates: [] };
}

/* Fired on every tab update/activation; almost always a no-op (recording
   off, or a tab other than the one the auditor is actually working in).
   Only the last-focused NORMAL window's active tab counts — the same
   tracking activePageTab() already provides for the rest of the worker — so
   background tabs and the Scanner's own popped-out window never pollute the
   candidate list. */
async function noteVisitedTab(tabId, url, title) {
	if (!ScannerSamplePlan.isRecordablePageUrl(url)) return;
	const recTarget = await recordingStorageTarget();
	const storedRec = await recTarget.store.get(recTarget.key);
	const recording = storedRec[recTarget.key] || { active: false, candidates: [] };
	if (!recording.active) return;
	const tracked = await activePageTab();
	if (!tracked || tracked.id !== tabId) return;
	const session = await getSession();
	let joined = false;
	await ScannerSamplePlan.updateStoredRecording(withRecordingWriteLock, recTarget, current => {
		if (!current || !current.active) return undefined;
		const before = current.candidates || [];
		const added = ScannerSamplePlan.addRecordingCandidate(before, { url, name: title }, session.samplePlan);
		if (added.length === before.length) return undefined;
		joined = true;
		// This worker run owns the new page's scan; a later run that finds it
		// still in flight knows nothing will finish it.
		const candidates = added.slice(0, -1).concat([Object.assign({}, added[added.length - 1], { scanOwner: RECORDING_SCAN_OWNER })]);
		return Object.assign({}, current, { candidates });
	});
	if (joined) {
		// Scan-as-you-browse: a quick,
		// screenshot-free scan of the newly recorded page queues up so its
		// candidate entry can carry real facts (violation/novelty counts,
		// detected elements) by the time recording stops, rather than the
		// review pre-ticking on guesswork alone. Sequential and best-effort
		// — a scan failure must never break recording itself.
		enqueueRecordingScan({ id: tabId, url, title }).catch(() => { /* best effort, see scanRecordingCandidate */ });
	}
}

// ---- Scan-as-you-browse: sequential, one page at a time ----

let recordingScanQueue = [];
let recordingScanBusy = false;
const RECORDING_SCAN_TIMED_OUT = Symbol('recording scan timed out');
// A let, not a const, so the browser smoke can shorten it.
let recordingScanTimeoutMs = ScannerSamplePlan.RECORDING_SCAN_TIMEOUT_MS;

/* Queue a candidate page for a quick background scan while recording is
   active. Never runs two RECORDING scans in parallel — a second call while
   one is already draining the queue just appends and returns. Racing a
   manual "Scan this page" on the same tab is prevented one level down, by
   the per-tab scan lock every scan path acquires. */
function enqueueRecordingScan(tab) {
	recordingScanQueue.push(tab);
	if (recordingScanBusy) return Promise.resolve();
	recordingScanBusy = true;
	return (async () => {
		try {
			while (recordingScanQueue.length) {
				const next = recordingScanQueue.shift();
				await scanRecordingCandidate(next).catch(() => { /* a single page's scan failure must not stop the queue */ });
			}
		} finally {
			recordingScanBusy = false;
		}
	})();
}

/* Patch one recording candidate in place, changing only the entry matching
   this page, under the recording lock, so a newly recorded page or the
   panel's stop is never replaced by a scan finishing seconds later. */
async function patchRecordingCandidate(pageKey, patch) {
	const recTarget = await recordingStorageTarget();
	await ScannerSamplePlan.updateStoredRecording(withRecordingWriteLock, recTarget, recording => {
		if (!recording || !recording.active) return undefined;
		const candidates = (recording.candidates || []).map(c =>
			ScannerSamplePlan.normalisePageUrl(c.url) === ScannerSamplePlan.normalisePageUrl(pageKey)
				? Object.assign({}, c, patch)
				: c
		);
		return Object.assign({}, recording, { candidates });
	});
}

const PANEL_RECORDING_TARGETS = {
	recording: () => chrome.storage.local,
	tutorialRecording: () => (chrome.storage && chrome.storage.session) || chrome.storage.local,
};

/* The panel's start, stop and clear, run under the same lock as the
   worker's own writes. Answers with what is stored afterwards. */
async function writePanelRecording(message) {
	const key = String(message.key || '');
	if (!Object.prototype.hasOwnProperty.call(PANEL_RECORDING_TARGETS, key) || !['start', 'stop', 'clear'].includes(message.op)) {
		return { ok: false, error: 'Not a recording change the panel makes.' };
	}
	const target = { store: PANEL_RECORDING_TARGETS[key](), key };
	const recording = await ScannerSamplePlan.updateStoredRecording(withRecordingWriteLock, target,
		stored => ScannerSamplePlan.recordingAfter(message.op, stored));
	return { ok: true, op: message.op, recording };
}

/* Scan one recorded candidate page with the full pipeline, screenshots
   included: an unkept candidate's results and screenshots are deleted when
   the review is discarded or its page left unticked, so a kept page carries
   its evidence straight away. The candidate entry records after-scan facts:
   violationCount, needsReviewCount, screenshotCount, newViolationCount (novelty
   against everything already in session.findings plus earlier candidates
   scanned this recording — since scanTab merges each page's findings into
   the shared session as it scans, "everything in session.findings before
   this page's own scan" already IS that combined set, so no separate
   running novelty Set needs to be persisted across worker restarts) and
   elementTypes. A scan failure (navigation error, content-script problem,
   page gone) is recorded as 'not scanned' rather than thrown — recording
   itself must survive it. */
async function scanRecordingCandidate(tab) {
	const pageKey = pageKeyFor(tab.url);
	const recording = await getRecordingState();
	if (!recording.active) return;
	await patchRecordingCandidate(pageKey, { scanStartedAt: Date.now(), scanOwner: RECORDING_SCAN_OWNER });

	// Set once the outcome is written, so a scan that finishes after its
	// timeout cannot mark the page as capturing again.
	let settled = false;
	let scanFacts;
	try {
		// The guard and the novelty baseline are read UNDER the tab's scan
		// lock: a manual scan of this same page may complete while this
		// background scan waits its turn, and rescanning it here would
		// replace that manual scan's findings (screenshots included) with a
		// screenshot-free copy.
		const scanning = withTabScanLock(tab.id, async () => {
			const session0 = await getSession();
			// Guard: a page already scanned for real (in the sample already, or
			// scanned earlier some other way) is never rescanned just for
			// recording. Its entry still finishes: it shows that earlier
			// scan's counts, and `scannedBefore` keeps those results when the
			// recorded pages are discarded.
			const earlier = session0.pages[pageKey];
			if (earlier) {
				return {
					scanned: true,
					capturing: false,
					scannedBefore: true,
					violationCount: Number(earlier.violationCount || 0),
					needsReviewCount: Number(earlier.needsReviewCount || 0),
					elementTypes: earlier.elementTypes || [],
				};
			}

			// The tab may have moved on while this page waited its turn; a scan
			// now would read the wrong page under this page's name.
			let live = null;
			try { live = await chrome.tabs.get(tab.id); } catch (err) { live = null; }
			if (!live || ScannerSamplePlan.normalisePageUrl(live.url || '') !== ScannerSamplePlan.normalisePageUrl(tab.url)) {
				return { scanned: false, capturing: false, note: ScannerContent.text('recording.scanPageLeft') };
			}

			const seenKeysBefore = new Set(
				(session0.findings || [])
					.filter(f => !f.advisory)
					.map(f => ScannerSamplePlan.findingNoveltyKey({ ruleId: f.ruleId || f.id || '', criteria: (f.wcagCriteria || []).map(c => c.wcag) }))
			);

			await runScanPipeline({ id: tab.id, url: tab.url, title: tab.title }, {
				quietStatus: true,
				onCaptureStart: () => (settled ? Promise.resolve() : patchRecordingCandidate(pageKey, { capturing: true })),
			});
			const session1 = await getSession();
			const record = session1.pages[pageKey] || {};
			const findings = findingsSummaryForPage(session1, pageKey);
			const newViolationCount = ScannerSamplePlan.countNewFindings(seenKeysBefore, findings);
			return {
				scanned: true,
				capturing: false,
				violationCount: Number(record.violationCount || 0),
				needsReviewCount: Number(record.needsReviewCount || 0),
				screenshotCount: (session1.findings || []).filter(f => f.pageUrl === pageKey && f.screenshot).length,
				newViolationCount,
				elementTypes: record.elementTypes || [],
			};
		});
		/* The timeout races the lock, not the pipeline inside it: a scan
		   that overruns keeps the tab's lock until it really ends, so no
		   other scan can start on the tab underneath it. */
		let timer = null;
		const timedOut = new Promise(resolve => { timer = setTimeout(() => resolve(RECORDING_SCAN_TIMED_OUT), recordingScanTimeoutMs); });
		try { scanFacts = await Promise.race([scanning, timedOut]); }
		finally { clearTimeout(timer); }
		if (scanFacts === RECORDING_SCAN_TIMED_OUT) {
			scanFacts = { scanned: false, capturing: false, note: ScannerContent.text('recording.scanTimedOut') };
			// A scan that does finish late still delivers its results.
			scanning.then(late => (late && late.scanned
				? patchRecordingCandidate(pageKey, Object.assign({}, late, { note: '' }))
				: undefined)).catch(() => { /* the timed-out note stands */ });
		}
	} catch (err) {
		scanFacts = { scanned: false, capturing: false, note: ScannerContent.text('recording.scanFailed') };
		if (err && err.code === 'pdf-page') scanFacts.note = err.message;
	}
	settled = true;

	// Recording may have been stopped (or the candidate list changed) while
	// the scan ran — patchRecordingCandidate re-reads fresh state and touches
	// only the matching candidate, never clobbering a concurrent toggle.
	await patchRecordingCandidate(pageKey, scanFacts);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
	if (changeInfo.status !== 'complete') return;
	noteVisitedTab(tabId, (tab && tab.url) || '', (tab && tab.title) || '').catch(() => { /* best effort */ });
});
chrome.tabs.onActivated.addListener(activeInfo => {
	removeDisabledCards().catch(() => { /* best effort */ });
	chrome.tabs.get(activeInfo.tabId)
		.then(tab => tab && noteVisitedTab(tab.id, tab.url || '', tab.title || ''))
		.catch(() => { /* tab gone before we could look at it */ });
});

/* Seed the page the auditor is ALREADY on when recording starts:
   the tab listeners above only fire
   for pages visited after the start, so without this the starting page never
   joined the candidates. Runs from the worker's storage watcher on the
   inactive→active `recording` transition (ScannerSamplePlan.recordingJustStarted),
   so every start path – panel button today, any future route – behaves the
   same. Seeding goes through the SAME noteVisitedTab path as a navigation,
   so the recordable-URL guard, active-tab tracking, dedupe, candidate shape
   and the background scan queue all apply; a non-recordable current tab
   (chrome://, a file: page) is silently skipped, exactly like a visit to one. */
/* A worker run starts with an empty scan queue, so any recorded page still
   in flight was queued by an earlier run that is gone: nothing will finish
   it. It is marked interrupted, so the panel never waits on it. */
async function settleOrphanedRecordingScans() {
	const targets = [{ store: chrome.storage.local, key: 'recording' }];
	if (chrome.storage && chrome.storage.session) {
		targets.push({ store: chrome.storage.session, key: 'tutorialRecording' });
	}
	await Promise.all(targets.map(async target => {
		await ScannerSamplePlan.updateStoredRecording(withRecordingWriteLock, target, recording => {
			if (!recording || !recording.active) return undefined;
			const candidates = ScannerSamplePlan.settleOrphanedRecordingCandidates(
				recording.candidates, RECORDING_SCAN_OWNER, ScannerContent.text('recording.scanInterrupted'));
			return candidates === recording.candidates ? undefined : Object.assign({}, recording, { candidates });
		});
	}));
}
settleOrphanedRecordingScans().catch(() => { /* best effort – the panel's stale limit still ends the wait */ });

async function settleOrphanedWorkerStates() {
	if (!chrome.storage || !chrome.storage.local) return;
	const stored = await chrome.storage.local.get(['scanState', 'autoDrive', 'sitemapSuggestion']);
	const updates = {};
	if (stored.scanState && ['injecting', 'running', 'capturing'].includes(stored.scanState.phase) && stored.scanState.owner !== WORKER_RUN_ID) {
		const next = Object.assign({}, stored.scanState, { phase: 'error', error: 'Scan interrupted before completion.' });
		delete next.owner;
		updates.scanState = next;
	}
	if (stored.autoDrive && stored.autoDrive.active && stored.autoDrive.owner !== WORKER_RUN_ID) {
		const next = Object.assign({}, stored.autoDrive, { active: false, error: 'Multi-page scan interrupted before completion.' });
		delete next.owner;
		updates.autoDrive = next;
	}
	if (stored.sitemapSuggestion && stored.sitemapSuggestion.phase === 'discovering' && stored.sitemapSuggestion.owner !== WORKER_RUN_ID) {
		const next = Object.assign({}, stored.sitemapSuggestion, { phase: 'error', outcome: 'interrupted' });
		delete next.owner;
		updates.sitemapSuggestion = next;
	}
	if (Object.keys(updates).length) await chrome.storage.local.set(updates);
	if (chrome.storage.session) {
		const mem = await chrome.storage.session.get('tutorialSitemapSuggestion');
		const tutorialSitemap = mem && mem.tutorialSitemapSuggestion;
		if (tutorialSitemap && tutorialSitemap.phase === 'discovering' && tutorialSitemap.owner !== WORKER_RUN_ID) {
			const next = Object.assign({}, tutorialSitemap, { phase: 'error', outcome: 'interrupted' });
			delete next.owner;
			await chrome.storage.session.set({ tutorialSitemapSuggestion: next });
		}
	}
}
settleOrphanedWorkerStates().catch(() => { /* best effort */ });

async function seedRecordingStartPage() {
	const tab = await activePageTab();
	if (!tab) return;
	await noteVisitedTab(tab.id, tab.url || '', tab.title || '');
}

// ---- Global keybind: add the current page to the sample ----

/* Adds the active page to the sample plan without opening the panel,
   reusing exactly the same normalise/dedupe/auto-name logic as the panel's
   own "Add this page" button (ScannerSamplePlan.addPageToPlan/autoPageName)
   so a page added by keybind and a page added by click behave identically.
   When recording is active, adding the page directly to the plan is itself
   the "kept" decision for that URL: recordingCandidatesForReview already
   excludes any candidate whose URL is already in the plan, so a page
   pressed via the keybind never shows up asking to be re-confirmed in the
   recording review list. If the panel is open, its storage.onChanged
   listener re-renders from the updated session. The key is pressed with the
   panel usually closed, so every outcome – added, already in the sample, or
   a page that cannot join it – is answered: in the open panel, on the card's
   status line, and, outside AT-safe mode, on the toolbar badge. */
async function addCurrentPageToPlan() {
	const tab = await activePageTab();
	if (!tab || !ScannerSamplePlan.isRecordablePageUrl(tab.url || '')) {
		return { ok: false, action: 'add-page', force: true, error: ScannerContent.text('error.tabNotScannable') };
	}
	const session = await getSession();
	const name = ScannerSamplePlan.autoPageName(tab.title, tab.url);
	const result = ScannerSamplePlan.addPageToPlan(session.samplePlan, { url: tab.url, name });
	if (!result.added) {
		return { ok: true, action: 'add-page', added: false, force: true, text: ScannerContent.text('sample.alreadyInSample', { name }) };
	}
	session.samplePlan = result.plan;
	await setSession(session);
	const count = result.plan.length;
	const text = count === 1
		? ScannerContent.text('sample.addedByShortcutOne', { name })
		: ScannerContent.text('sample.addedByShortcut', { name, count });
	return { ok: true, action: 'add-page', added: true, force: true, text };
}

// How long the badge shows the outcome of the add-page key before it goes
// back to the walkthrough's progress.
const ADD_PAGE_BADGE_MS = 4000;
let addPageBadgeTimer = null;

// The toolbar badge is the one place the outcome shows when neither the
// panel nor the on-page card is open. Its four characters name the outcome,
// and the button's tooltip carries the full sentence until the badge goes
// back.
async function flashCommandBadge(result, badge) {
	if (!chrome.action || !chrome.action.setBadgeText) return;
	// The timer starts first, so a progress update arriving between the
	// calls below cannot replace the outcome.
	if (addPageBadgeTimer) clearTimeout(addPageBadgeTimer);
	addPageBadgeTimer = setTimeout(() => {
		addPageBadgeTimer = null;
		getSession().then(updateGuidedBadge).catch(() => { /* best effort */ });
	}, ADD_PAGE_BADGE_MS);
	await chrome.action.setBadgeBackgroundColor({ color: result.ok ? '#00676a' : '#af0011' });
	if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
	await chrome.action.setBadgeText({ text: badge });
	await chrome.action.setTitle({ title: `Auditpad Scanner – ${result.ok ? result.text : result.error}` });
}

// AT-safe mode keeps its own badge, so the outcome then reaches the panel
// and the card only.
async function handleAddCurrentPage() {
	const result = await addCurrentPageToPlan();
	notifyGuidedCommand(result);
	const session = await getSession();
	if (session.guided && session.guided.atSafe) return;
	await flashCommandBadge(result, result.ok ? (result.added ? '+1' : '+0') : '!');
}

// ---- Global guided-walkthrough commands ----
// Pass/fail/next-unanswered/capture-evidence work from any page — including
// with the panel closed, which is the critical path to the assistive-
// technology stage (keyboard focus, and the screen reader, stay in the
// page). Every handler goes through the SAME shared answer logic as the
// panel (ScannerGuided.answerCurrentStep and friends) against the one
// stored guided state; the open panel refreshes via storage.onChanged, and
// a runtime message carries the announcement text so the panel's guided
// live region can speak the outcome. Focus is never moved.

const ANSWER_SPOKEN_LABELS = {
	yes: ScannerContent.text('answer.yes'),
	no: ScannerContent.text('answer.no'),
	na: ScannerContent.text('answer.na'),
	untested: ScannerContent.text('answer.untested'),
};

/* Both card tag verbs refuse the same way when the current answer is not the
   one that fails the check. The refusal names the answer the question needs,
   in the question's own vocabulary, rather than the derived value the mapping
   produces; the failOn direction is read per question, so a check that fails
   on Yes says Yes. */
function pageTagAnswerFirstMessage(config) {
	const label = ANSWER_SPOKEN_LABELS[config && config.config ? config.config.failOn : ''];
	return label
		? `Page tags mark affected pages – answer ${label} on this check first.`
		: 'Page tags mark affected pages – answer this check first.';
}

// The panel's answer-and-advance setting (default on) — read fresh per
// command, since the worker can outlive many panel sessions.
async function guidedAdvanceSetting() {
	const stored = await chrome.storage.local.get('panelSettings');
	const settings = stored.panelSettings || {};
	return settings.answerAdvance !== false;
}

// Announcement channel for global commands: received by the open panel's
// runtime listener and spoken from the guided live region — and, with the
// panel closed, delivered to the on-page card's status line instead.
// Quiet mode gates the card delivery unless the message is
// forced (the repeat-instruction command — an explicit request must always
// answer). The panel applies its own quiet gate on its side. Best effort
// throughout — the badge still updates regardless.
function notifyGuidedCommand(payload) {
	chrome.runtime.sendMessage(Object.assign({ type: 'guided:command' }, payload)).catch(() => { /* no panel open */ });
	(async () => {
		if (await panelIsOpen()) return;
		const cardTabId = await getCardTabId();
		if (!cardTabId) return;
		if (!payload.force) {
			const session = await getSession();
			if (ScannerGuided.quietMode(session.guided)) return;
		}
		await sendToTab(cardTabId, { type: 'card:announce', text: payload.ok ? payload.text : payload.error });
	})().catch(() => { /* card gone or unreachable */ });
}

async function handleGuidedAnswerCommand(verb) {
	// Settings are read before the session so no await sits between the
	// session read and its write-back (lost-update window).
	const advance = await guidedAdvanceSetting();
	const session = await getSession();
	const result = ScannerGuided.answerCurrentStep(session, verb, { advance });
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.error });
		return;
	}
	await setSession(session);
	await updateGuidedBadge(session);
	// The visible outcome stays calm — the card already shows the
	// question and the next check, so the announcement neither restates the
	// question nor narrates the move. Two short suffixes remain where the
	// auditor must act next.
	const spoken = ANSWER_SPOKEN_LABELS[result.answer] || result.answer;
	let text = `Answered ${spoken}.`;
	if (result.subQuestionRevealed) text += ' A follow-up question was revealed – answer it next.';
	else if (result.failing) text += ' Staying here – add pages, report wording or evidence first.';
	else if (result.needsReason) text += ` ${ScannerContent.text('guided.untested.answeredPrompt')}`;
	notifyGuidedCommand({ ok: true, action: 'answer', text, undoable: true });
}

// The soft gate on forward movement: the questionId a Next check move
// was last refused
// on, so an immediate repeat proceeds. Worker-local presentation state — a
// worker restart forgetting it is acceptable.
let guidedFailingGapAllowed = null;

// The guided-next-unanswered command and the card's next verb: the panel's
// Next check, which steps over checks already answered.
async function handleGuidedNextUnanswered() {
	const session = await getSession();
	const gap = ScannerGuided.failingDetailGap(session);
	if (gap) {
		if (guidedFailingGapAllowed !== gap.questionId) {
			guidedFailingGapAllowed = gap.questionId;
			notifyGuidedCommand({ ok: true, action: 'next', text: 'This check failed with nothing recorded – add report wording or evidence, or move on again to continue.' });
			return;
		}
	} else {
		guidedFailingGapAllowed = null;
	}
	const guided = session.guided;
	const plan = ScannerGuided.buildGuidedPlan(session);
	const from = ScannerGuided.clampPlanIndex(guided.planIndex, plan);
	const next = ScannerGuided.nextForwardIndex(session, from);
	if (next === -1) {
		notifyGuidedCommand({ ok: true, action: 'next', text: 'Every guided check is answered – nothing left to move to.' });
		return;
	}
	ScannerGuided.setPlanIndex(guided, next);
	await setSession(session);
	await updateGuidedBadge(session);
	notifyGuidedCommand({ ok: true, action: 'next', text: `Step ${next + 1} of ${plan.length}: ${ScannerGuided.planStepLabel(plan[next])}` });
}

// The pinned card's own line on a code-only capture. The card carries the
// markup and no criterion tags: it records what is in the page, and the
// auditor still judges.
const CODE_ONLY_CARD_DESCRIPTION = 'In the page code only – not rendered on this page.';

/* The shot itself: the code card or a clean page, then the picture, as one
   turn with the page. */
async function guidedPictureInTurn(tab, codeInstance, selection) {
	let codePrep = null;
	if (codeInstance) {
		try {
			await ensureContentScript(tab.id);
			codePrep = await sendToTab(tab.id, {
				type: 'walker:code-card',
				payload: {
					typeId: codeInstance.typeId,
					index: codeInstance.index,
					description: CODE_ONLY_CARD_DESCRIPTION,
				},
			});
		} catch (err) {
			return codedFailure('code-card', ScannerContent.text('error.codeCard'), err);
		}
		if (!codePrep || !codePrep.ok) {
			return {
				ok: false,
				stale: !!(codePrep && codePrep.stale),
				error: (codePrep && codePrep.error) || ScannerContent.text('error.codeCard'),
			};
		}
	}
	let dataUrl;
	let view = '';
	try {
		// The normal guided capture must be overlay-free; on the code-only
		// route the card IS the evidence, so it stays on the page for the shot.
		if (!codePrep) await clearScannerOverlays(tab.id);
		const shot = await throttledCapture(tab);
		view = await pageViewRecordOn(tab.id);
		let framed = shot;
		if (codePrep) framed = await cropCapture(shot, codePrep.rect, codePrep.dpr, codePrep.viewport);
		else if (selection) framed = await cropCapture(shot, selection.rect, selection.dpr, selection.viewport, 0);
		dataUrl = await compressViewportCapture(framed);
	} catch (err) {
		if (err && err.code === 'screenshot-tab-changed') return screenshotFailure(err);
		return codedFailure('capture-evidence', ScannerContent.text('error.captureEvidence'), err);
	} finally {
		// The card was drawn for this shot alone — take it back down whether or
		// not the capture succeeded.
		if (codePrep) await clearScannerOverlays(tab.id);
	}
	return { ok: true, dataUrl, view };
}

// Captures the visible page (compressed like helper viewport evidence — the
// Workbench's localStorage cannot take full-size PNGs) into the current
// check's answer `image` field. No overlay is drawn: the capture must never
// disturb the page under test. Shared by the global command and the panel's
// capture button (message `scanner:guided-capture-evidence`).
// `options.area` asks the content script for a
// drag-selected region first and crops the capture to it — full-viewport
// evidence is rarely the efficient shape. The selection layer needs the
// content script, so the AT-safe choke applies to area captures; the
// overlay-free full-viewport path keeps working in AT-safe mode.
// `options.codeInstance` ({ typeId, index }) is the walker's code-only
// remainder: the instance has no box to point at, so the page draws the
// pinned annotation card carrying its markup and the capture is cropped to
// that card. Drawing needs the content script, so the AT-safe choke applies
// there too.
// `options.detached` returns the capture to the caller instead of attaching
// it: the record-for-another-check form holds it until the auditor saves the record
// to the check they chose.
async function guidedCaptureEvidence(options) {
	const area = !!(options && options.area);
	const detached = !!(options && options.detached);
	const codeInstance = (options && options.codeInstance) || null;
	// Cheap pre-check on the session as it stands now — the binding
	// validation happens again on a fresh copy after the capture awaits.
	const session = await getSession();
	const plan = ScannerGuided.buildGuidedPlan(session);
	const step = plan[ScannerGuided.clampPlanIndex(session.guided.planIndex, plan)];
	if (!step || ScannerGuided.stepType(step) !== 'check') {
		return { ok: false, error: 'Evidence attaches to check steps. ' + ScannerGuided.stepInertMessage(step) };
	}
	if (ScannerGuided.stepSweepActive(step, session.guided)) {
		return { ok: false, error: ScannerGuided.sweepInertMessage(step) };
	}
	const tab = await activePageTab();
	if (!tab || !await tabUrlIsWorkable(tab.url)) {
		return { ok: false, error: 'Evidence capture needs an http(s) page in the active tab.' };
	}
	let selection = null;
	if (area) {
		try {
			await ensureContentScript(tab.id);
			selection = await sendToTab(tab.id, { type: 'scanner:select-region' });
		} catch (err) {
			return codedFailure('area-selection', ScannerContent.text('error.areaSelection'), err);
		}
		if (!selection || !selection.ok) {
			if (selection && selection.cancelled) return { ok: false, cancelled: true, error: selection.error };
			return codedFailure('area-selection', ScannerContent.text('error.areaSelection'), (selection && selection.error) || undefined);
		}
	}
	const picture = await takePageTurn(() => guidedPictureInTurn(tab, codeInstance, selection));
	if (!picture.ok) return picture;
	const { dataUrl, view } = picture;
	if (detached) return { ok: true, image: dataUrl, imageView: view };
	// The capture can take a while, during which another handler may have
	// written the session (or moved the current step). Re-read and attach the
	// evidence to whatever the current step now is on the fresh copy —
	// applyEvidenceToCurrentStep re-derives the plan and re-validates that
	// the step is a check, returning the same error shape if it no longer is.
	const freshSession = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	const result = ScannerGuided.applyEvidenceToCurrentStep(freshSession, dataUrl, view);
	if (!result.ok) return result;
	await setSession(freshSession);
	return { ok: true, action: 'capture', text: `Evidence captured for: ${result.questionText}`, undoable: true };
}

async function handleGuidedCaptureEvidence() {
	notifyGuidedCommand(await guidedCaptureEvidence());
}

// The command can open a new panel. Only one panel can claim it, and
// the worker holds no screenshot or session data while the panel loads.
let problemCommandUntil = 0;
let problemWindowId;
function openProblemForm(tab) {
	problemCommandUntil = Date.now() + 10000;
	problemWindowId = openInWindowCache || standaloneWindowId !== null || openingPanelWindow ? undefined : tab?.windowId;
	const target = Number.isInteger(tab?.id) ? { tabId: tab.id } : { windowId: chrome.windows.WINDOW_ID_CURRENT };
	openSidePanelNow(target).catch(() => {});
	chrome.runtime.sendMessage({ type: 'scanner:problem-command' }).catch(() => {});
}

async function captureProblem(id, area, target) {
	const initial = await getSession();
	const key = stampedSessionKey(initial);
	const store = sessionStore(key);
	// Reading an audit nobody has started stores nothing, so its first
	// finding is what stores it. The answer has to come from the read that
	// gave the audit: a Clear can land before a second one.
	const notStarted = initial[SESSION_NOT_STORED_STAMP] === true;
	const draft = initial.problemDraft;
	if (!id && draft) return { ok: true, existing: true };
	if (id && draft?.id !== id) return { ok: false, error: ScannerContent.text('guided.problem.closed') };
	const tab = await activePageTab();
	if (!tab || !await tabUrlIsWorkable(tab.url)) {
		return { ok: false, error: ScannerContent.text('error.captureProblem') };
	}
	if (target && (target.tabId !== tab.id || ScannerSamplePlan.stripFragment(target.url) !== ScannerSamplePlan.stripFragment(tab.url))) {
		return { ok: false, error: ScannerContent.text('guided.problem.pageChanged') };
	}
	if (id && ScannerSamplePlan.stripFragment(tab.url) !== ScannerSamplePlan.stripFragment(draft.url)) {
		return { ok: false, error: ScannerContent.text('guided.problem.samePage') };
	}
	const capture = await captureFindingImage(tab, area, id ? 'error.replaceScreenshot' : 'error.captureProblem');
	if (!capture.ok) return capture;
	try {
		return await withSessionWriteLock(key, async () => {
			const stored = (await store.get(key))[key];
			const current = stored || (notStarted ? initial : null);
			if (ScannerSessionMerge.wasCleared(initial) || !current || (!notStarted && current.runId !== initial.runId) || (id && current.problemDraft?.id !== id)) {
				return { ok: false, error: ScannerContent.text('guided.problem.closed') };
			}
			if (!id && current.problemDraft) return { ok: true, existing: true };
			const baseline = ScannerSessionMerge.snapshot(stored || null);
			current.problemDraft = {
				...(current.problemDraft || { id: opaqueIdentity('problem'), url: tab.url, pageTitle: tab.title || tab.url }),
				image: capture.image,
				imageView: capture.imageView,
			};
			stampWorkerWrite(current);
			await ScannerSessionMerge.writeMerged(store, key, current, baseline);
			return { ok: true };
		});
	} catch (err) {
		return codedFailure('capture-problem', ScannerContent.text('guided.problem.notSaved'), err);
	}
}

async function captureFindingImage(tab, area, errorKey) {
	let selection = null;
	if (area) {
		try {
			await ensureContentScript(tab.id);
			selection = await sendToTab(tab.id, { type: 'scanner:select-region' });
		} catch (err) {
			return codedFailure('area-selection', ScannerContent.text('error.areaSelection'), err);
		}
		if (!selection || !selection.ok) {
			if (selection && selection.cancelled) return { ok: false, cancelled: true, error: selection.error };
			return codedFailure('area-selection', ScannerContent.text('error.areaSelection'), (selection && selection.error) || undefined);
		}
	}
	try {
		const { shot, imageView } = await takePageTurn(async () => {
			await clearScannerOverlays(tab.id);
			const taken = await throttledCapture(tab);
			return { shot: taken, imageView: await pageViewRecordOn(tab.id) };
		});
		const framed = selection
			? await cropCapture(shot, selection.rect, selection.dpr, selection.viewport, 0)
			: shot;
		const image = await compressViewportCapture(framed);
		return { ok: true, image, imageView };
	} catch (err) {
		if (err && err.code === 'screenshot-tab-changed') return screenshotFailure(err);
		return codedFailure('finding-screenshot', ScannerContent.text(errorKey), err);
	}
}

async function recaptureObservation(id, area) {
	const tab = await activePageTab();
	if (!tab || !await tabUrlIsWorkable(tab.url)) {
		return { ok: false, error: 'Retaking the screenshot needs an http(s) page in the active tab.' };
	}
	const pinnedKey = stampedSessionKey(await getSession());
	const capture = await captureFindingImage(tab, area, 'error.replaceScreenshot');
	if (!capture.ok) return capture;
	// Read the session only after the capture awaits, so a concurrent write
	// landing during the capture is never clobbered by a stale write-back.
	const session = await getSession(pinnedKey);
	const entry = (session.parked || []).find(e => e.id === id);
	if (!entry) return { ok: false, error: 'That observation no longer exists.' };
	entry.image = capture.image;
	if (capture.imageView) entry.imageView = capture.imageView;
	else delete entry.imageView;
	await setSession(session);
	return { ok: true, text: 'Screenshot replaced.' };
}

/* Repeat the current step's instruction on request: quiet mode replaces pushed announcements with this explicit pull,
   so the message is forced through the quiet gate — an answer the auditor
   asked for is never interference. */
async function handleGuidedRepeatInstruction() {
	const session = await getSession();
	const plan = ScannerGuided.buildGuidedPlan(session);
	const idx = ScannerGuided.clampPlanIndex(session.guided.planIndex, plan);
	const step = plan[idx];
	const payload = ScannerGuided.cardPayload(session);
	let text = `Step ${idx + 1} of ${plan.length}: ${ScannerGuided.planStepLabel(step)}.`;
	if (payload.stepType === 'milestone' && payload.nextLine) text += ` ${payload.nextLine}`;
	else if (payload.answer) text += ` Answered ${ANSWER_SPOKEN_LABELS[payload.answer] || payload.answer}.`;
	notifyGuidedCommand({ ok: true, action: 'repeat', text, force: true });
}

/* ---- Focus handover after a panel-driven recorder start ----

   An explicit tab-stop start from the side panel closes the panel, because
   no extension API moves system keyboard focus from the panel into the host
   page. Closing the panel was supposed to be enough. It is not: in Chromium
   before 152, a side panel that HELD keyboard focus when it closed leaves
   focus orphaned in browser chrome — the auditor's next Tab goes nowhere
   near the page, and the recording they just started records nothing.
   Chromium 152 fixes this in the side panel's own close path, so the
   recovery below must be conditional rather than unconditional: it probes
   the page first and does nothing at all where focus already landed
   correctly. That makes it self-calibrating — no browser-version sniffing,
   and it becomes a no-op on browsers that do not have the defect.

   The one recovery that works is re-activating the audit tab: switching the
   active tab away and straight back makes the browser hand keyboard focus to
   the tab's web contents. It only works once the panel is really gone, which
   is why the trigger is the panel port's disconnect rather than a delay
   guessed after window.close(). The page's sequential-focus starting point
   and any focused element survive the switch, and the recorder logs no
   spurious stop for it (a body focus is ignored, and a frame entry needs a
   frame element as the active element).

   Nothing here can recover focus from a genuinely focused omnibox, so a
   probe that still reports no page focus after one nudge stops there — a
   second switch would only churn the auditor's window for nothing. */

// Longer than the panel's close delay plus the disconnect that follows it,
// short enough that a flag left behind by a panel that never closed (a
// crashed worker, a browser restart with session storage intact) cannot fire
// a tab switch minutes later against an unrelated page.
const FOCUS_HANDOVER_TTL_MS = 10000;
// The single-tab variant needs the temporary tab to settle before the switch
// back, and the audit tab to settle before the temporary tab is removed.
// Removing it any earlier hands focus back to browser chrome instead.
const FOCUS_NUDGE_SETTLE_MS = 400;
const FOCUS_NUDGE_RETURN_MS = 300;

/* Armed by the panel immediately before it closes, and read by the panel
   port's disconnect. Session storage, not a worker variable: the worker can
   be evicted between the close and the disconnect. */
async function armFocusHandover() {
	if (!chrome.storage.session) return { ok: true, armed: false };
	let tabId = null;
	try {
		const tab = await activePageTab();
		const workable = tab && (typeof tabUrlIsWorkable === 'function' ? await tabUrlIsWorkable(tab.url) : /^https?:/i.test(tab.url || ''));
		if (tab && Number.isInteger(tab.id) && workable) tabId = tab.id;
	} catch (err) { /* no page tab — nothing to hand the keyboard back to */ }
	if (tabId === null) return { ok: true, armed: false };
	try { await chrome.storage.session.set({ focusHandover: { tabId, at: Date.now() } }); }
	catch (err) { return { ok: true, armed: false }; }
	return { ok: true, armed: true };
}

// Single-shot read: the flag is cleared before the handover runs, so a
// handover that throws part-way cannot be replayed by the next disconnect,
// and an ordinary panel close (no recorder start, so nothing armed) finds
// nothing to do.
async function takeArmedFocusHandover() {
	if (!chrome.storage.session) return null;
	let stored = null;
	try { stored = await chrome.storage.session.get('focusHandover'); }
	catch (err) { return null; }
	const armed = stored && stored.focusHandover;
	if (!armed || !Number.isInteger(armed.tabId)) return null;
	try { await chrome.storage.session.remove('focusHandover'); }
	catch (err) { /* best effort — the TTL still bounds it */ }
	const age = Date.now() - Number(armed.at || 0);
	if (!(age >= 0 && age < FOCUS_HANDOVER_TTL_MS)) return null;
	return armed;
}

/* Does the page itself hold system keyboard focus? `helper:tab-status`
   already answers this (document.hasFocus() in the top frame) and injects
   nothing. `null` means the page could not answer at all — no helper, no
   page — and is deliberately NOT treated as "no focus": there is no running
   recorder there to hand the keyboard back to, and a tab switch for nothing
   is visible churn the auditor did not ask for. */
async function probePageFocus(tabId) {
	try {
		const status = await sendToTopFrame(tabId, { type: 'helper:tab-status' });
		if (!status || typeof status.pageHasFocus !== 'boolean') return null;
		return status.pageHasFocus;
	} catch (err) { return null; }
}

/* Away and back. The two updates go out with no delay between them — the
   browser applies them in order and the audit tab ends up active with the
   keyboard in its web contents. A window whose only tab is the audit tab has
   nowhere to switch away TO, so a temporary tab is opened for the trip; the
   switch back has to be explicit (create-then-remove alone leaves focus in
   chrome again) and the temporary tab is only removed once the audit tab has
   settled. */
async function nudgePageFocus(tabId) {
	const tab = await chrome.tabs.get(tabId);
	let siblings = [];
	try { siblings = await chrome.tabs.query({ windowId: tab.windowId }); }
	catch (err) { siblings = []; }
	const other = siblings.find(candidate => Number.isInteger(candidate.id) && candidate.id !== tabId);
	if (other) {
		await chrome.tabs.update(other.id, { active: true });
		await chrome.tabs.update(tabId, { active: true });
		return;
	}
	const temp = await chrome.tabs.create({ windowId: tab.windowId, active: true });
	await sleep(FOCUS_NUDGE_SETTLE_MS);
	await chrome.tabs.update(tabId, { active: true });
	await sleep(FOCUS_NUDGE_RETURN_MS);
	if (Number.isInteger(temp && temp.id)) {
		try { await chrome.tabs.remove(temp.id); } catch (err) { /* already gone */ }
	}
}

/* Probe, nudge once where the page says the keyboard is not with it, probe
   again. The AT-safe choke applies as it does to every page-touching path:
   stealing the active tab back is exactly the kind of interference that
   invalidates assistive-technology testing. Returns what happened so callers
   and smokes can read the outcome; nothing is announced from here. */
async function runFocusHandover(tabId) {
	await assertPageTouchAllowed();
	const before = await probePageFocus(tabId);
	if (before !== false) return { nudged: false, pageHasFocus: before };
	await nudgePageFocus(tabId);
	return { nudged: true, pageHasFocus: await probePageFocus(tabId) };
}

// The one outcome the handover cannot put right: the nudge ran and the page
// still reports the keyboard elsewhere. Every other outcome — recovered,
// never armed, refused by AT-safe, unreachable — stays silent.
function handoverStrandedTheKeyboard(outcome) {
	return !!(outcome && outcome.nudged === true && outcome.pageHasFocus === false);
}

// The tab is remembered so the page's own focus report can take the line down
// again. A browser without session storage still gets the line; only the
// clear-up is lost.
async function rememberStrandedKeyboard(tabId) {
	if (!chrome.storage.session) return;
	try { await chrome.storage.session.set({ handoverNotice: { tabId } }); }
	catch (err) { /* best effort */ }
}

/* A visible on-page card speaks the stranded-keyboard notice even in quiet mode. */
async function announceStrandedKeyboard(tabId) {
	await rememberStrandedKeyboard(tabId);
	notifyGuidedCommand({ ok: true, action: 'record-handover', force: true, text: ScannerContent.text('guided.recording.pageNotReached') });
}

/* Called when the page reports it has the keyboard, and when the recording
   stops: either way the line has served its purpose and the card's status
   region goes back to empty. Emptying the region is card:status-clear's job —
   the live region itself is never rebuilt. */
async function clearStrandedKeyboardNotice(tabId) {
	if (!chrome.storage.session) return;
	let stored = null;
	try { stored = await chrome.storage.session.get('handoverNotice'); }
	catch (err) { return; }
	const notice = stored && stored.handoverNotice;
	if (!notice) return;
	if (Number.isInteger(tabId) && notice.tabId !== tabId) return;
	try { await chrome.storage.session.remove('handoverNotice'); }
	catch (err) { /* best effort */ }
	const cardTabId = await getCardTabId();
	if (cardTabId !== notice.tabId) return;
	try { await sendToTab(cardTabId, { type: 'card:status-clear' }); }
	catch (err) { /* the card has gone with the page */ }
}

/* Toggle the tab-stop recording from any page:
   the explicit, announced start — which also resets the page's sequential
   focus navigation starting point to the top — and the matching stop.
   Handled here so it works with the panel closed; the content script
   broadcasts the state
   change (helper:tab-recording) so an open panel mirrors it. The outcome is
   forced through the quiet gate — an explicitly requested action must
   always answer. Injection passes the AT-safe choke point, so the recorder
   can never start during assistive-technology testing. */
async function handleGuidedToggleRecording() {
	let result;
	try {
		const tab = await helperTab();
		const status = await sendToTopFrame(tab.id, { type: 'helper:tab-status' });
		if (status && status.recording) {
			if (!helperFrameIds.has(tab.id)) helperFrameIds.set(tab.id, await helperFramesOnPage(tab.id));
			const stopped = await sendToHelperFrames(tab.id, { type: 'helper:tab-stop' });
			const count = ((stopped && stopped.stops) || []).length;
			result = { ok: true, action: 'record-stop', force: true, text: `Recording stopped – ${count} tab stop${count === 1 ? '' : 's'} recorded. Review them in the panel – use Open panel above.` };
		} else {
			await sendToHelperFrames(tab.id, { type: 'helper:tab-start', explicit: true, resetPageTabStart: true });
			/* The shortcut has no panel close to hang a handover off, but it
			   can be pressed WITH the panel focused, which leaves the keyboard
			   orphaned in browser chrome just the same. Same probe-first rule:
			   pressed from the page — the ordinary case — the probe reports
			   focus already there and nothing moves. Run before the outcome is
			   announced, so the announcement lands on a settled tab.

			   A handover that left the keyboard off the page replaces the
			   ordinary start line rather than following it: the card's status
			   region has one writer, and the fallback states the start too. */
			const handover = await runFocusHandover(tab.id).catch(() => null);
			const stranded = handoverStrandedTheKeyboard(handover);
			if (stranded) await rememberStrandedKeyboard(tab.id);
			result = {
				ok: true,
				action: 'record-start',
				force: true,
				text: stranded
					? ScannerContent.text('guided.recording.pageNotReached')
					: ScannerContent.text('guided.recording.startedByShortcut'),
			};
		}
	} catch (err) {
		result = Object.assign({ ok: false, error: String(err && err.message || err) }, refusalReason(err));
	}
	notifyGuidedCommand(result);
}

chrome.commands.onCommand.addListener((command, tab) => {
	if (command === 'add-current-page') handleAddCurrentPage().catch(() => { /* best effort */ });
	else if (command === 'guided-toggle-recording') handleGuidedToggleRecording().catch(() => { /* best effort */ });
	// The commands answer the question literally, exactly as the card's 1/2
	// keys and the panel radios do - Auditpad derives pass or fail from failOn.
	else if (command === 'guided-pass') handleGuidedAnswerCommand('yes').catch(() => { /* best effort */ });
	else if (command === 'guided-fail') handleGuidedAnswerCommand('no').catch(() => { /* best effort */ });
	else if (command === 'guided-next-unanswered') handleGuidedNextUnanswered().catch(() => { /* best effort */ });
	else if (command === 'guided-capture-evidence') handleGuidedCaptureEvidence().catch(() => { /* best effort */ });
	else if (command === 'guided-park-observation') openProblemForm(tab);
	else if (command === 'guided-repeat-instruction') handleGuidedRepeatInstruction().catch(() => { /* best effort */ });
	else if (command === 'guided-focus-card') handleGuidedFocusCard().catch(() => { /* best effort */ });
	else if (command === 'scan-current-page') handleScanCurrentPageCommand().catch(() => { /* best effort */ });
	else if (command === 'scan-open-page-state') handleScanOpenPageState().catch(() => { /* best effort */ });
	else if (command === 'clear-page-overlay') handleClearPageOverlayCommand().catch(() => { /* best effort */ });
});

async function handleScanCurrentPageCommand() {
	let outcome;
	try {
		const result = await scanActiveTab();
		outcome = { ok: true, text: result.message };
	} catch (err) {
		const error = String(err && err.message || err);
		await recordScanError(error);
		outcome = { ok: false, error };
	}
	const panelOpen = await panelIsOpen();
	if (panelOpen) {
		await chrome.runtime.sendMessage({ type: 'guided:command', action: 'scan-page', ...outcome }).catch(() => {});
	} else if (!(await getSession()).guided?.atSafe) {
		await flashCommandBadge(outcome, outcome.ok ? '✓' : '!');
	}
}

/* The shortcut does what the panel's Clear page overlay does, and an open
   panel is told so its control and status line follow. */
async function handleClearPageOverlayCommand() {
	await clearPageOverlay();
	try { await chrome.runtime.sendMessage({ type: 'scanner:page-overlay-cleared' }); } catch (err) { /* panel closed */ }
}

async function activeCardTabId() {
	try {
		const tab = await activePageTab();
		return (tab && tab.id) || null;
	} catch (err) { return null; }
}

async function sendCardFocus(tabId) {
	try {
		const answer = await sendToTab(tabId, { type: 'card:focus' });
		return !!(answer && answer.ok);
	} catch (err) { return false; }
}

/* The command is only ever a refusal once the card cannot be put in front of
   the auditor. A stored card on a background tab is never focused — the
   keyboard would land somewhere the auditor cannot see — so a missing or
   background card is re-shown on the active tab, subject to the usual gate.
   The focus message can land on the pill. */
async function handleGuidedFocusCard() {
	if ((await panelSettingsSnapshot()).experimentalPageCard !== true) {
		await notifyCardFocusRefusal(ScannerContent.text('card.focusOff'));
		return;
	}
	const activeTabId = await activeCardTabId();
	const focusable = tabId => !!tabId && (activeTabId === null || tabId === activeTabId);
	const cardTabId = await getCardTabId();
	if (focusable(cardTabId) && await sendCardFocus(cardTabId)) return;
	// Either nothing is stored, the stored card is on a background tab, or the
	// card has gone from its own tab (a navigation the re-show listener
	// missed). Show it on the tab in front of the auditor and try once more.
	await maybeShowCard();
	const shownTabId = await getCardTabId();
	if (focusable(shownTabId) && await sendCardFocus(shownTabId)) return;
	await notifyCardFocusRefusal(ScannerContent.text('card.focusUnavailable'));
}

async function notifyCardFocusRefusal(error) {
	const result = { ok: false, action: 'focus-card', force: true, error };
	if (await panelIsOpen()) {
		notifyGuidedCommand(result);
		return;
	}
	const session = await getSession();
	if (session.guided.atSafe) {
		const title = await chrome.action.getTitle({});
		if (!title.endsWith(error)) await chrome.action.setTitle({ title: `${title} ${error}` });
		return;
	}
	try {
		const tab = await activePageTab();
		if (tab && ScannerSamplePlan.isRecordablePageUrl(tab.url)) {
			await ensureCardScript(tab.id);
			await assertPageTouchAllowed();
			const answer = await sendToTab(tab.id, { type: 'card:notice', text: error });
			if (answer && answer.ok) return;
		}
	} catch (err) { /* The toolbar carries feedback on pages that cannot be touched. */ }
	await flashCommandBadge(result, '!');
}

// ---- On-page heads-up card ----
// The card shows the current check on the page itself, so the walkthrough
// works with the panel closed. It is a dumb view over the one stored guided
// state: the worker computes ScannerGuided.cardPayload and pushes it on
// every session change; the card sends verbs back through the same shared
// answer logic as everything else. The opted-in card can show when the panel
// disconnects and hides when the panel returns. AT-safe suppression is
// inherent: showing the card is an injection, and every injection passes
// the assertPageTouchAllowed choke point.

const CARD_FILES = ['shared/copy.js', 'shared/palette.js', 'shared/keyboard-chords.js', 'shared/keyboard-bindings.js', 'content/card.js'];

/* Panel presence. chrome.runtime.getContexts is the authority: it reports
   the actually-open extension documents, so it stays correct across worker
   restarts — a restarted worker has no port state, but the contexts list
   still shows the open panel. The manifest's minimum_chrome_version of 116
   guarantees the API exists (it arrived in 116), so no port-count fallback
   is needed. On an unexpected error the
   card side errs towards not appearing over an open panel. */
async function panelIsOpen() {
	try {
		const contexts = await chrome.runtime.getContexts({});
		return ScannerHelpers.hasPanelContext(contexts);
	} catch (err) {
		return true;
	}
}

async function getCardTabId() {
	if (!chrome.storage.session) return null;
	try {
		const stored = await chrome.storage.session.get('cardTabId');
		return stored.cardTabId || null;
	} catch (err) { return null; }
}

async function setCardTabId(tabId) {
	if (!chrome.storage.session) return;
	try {
		if (tabId) await chrome.storage.session.set({ cardTabId: tabId });
		else await chrome.storage.session.remove('cardTabId');
	} catch (err) { /* best effort */ }
}

/* The pill state survives navigation and clears when the panel returns. */
async function getCardCollapsed() {
	if (!chrome.storage.session) return false;
	try {
		const stored = await chrome.storage.session.get('cardCollapsed');
		return !!stored.cardCollapsed;
	} catch (err) { return false; }
}

async function setCardCollapsed(on) {
	if (!chrome.storage.session) return;
	try {
		if (on) await chrome.storage.session.set({ cardCollapsed: true });
		else await chrome.storage.session.remove('cardCollapsed');
	} catch (err) { /* best effort */ }
}

/* One read of the stored panel settings. Everything the card decides from
   them — whether it appears at all, which view the panel is parked in, its
   presentation style, its hint lines — comes from this one read, so a render
   costs one storage round trip rather than four and cannot disagree with
   itself when a write lands between two reads. */
async function panelSettingsSnapshot() {
	try {
		const stored = await chrome.storage.local.get('panelSettings');
		return (stored.panelSettings && typeof stored.panelSettings === 'object') ? stored.panelSettings : {};
	} catch (err) {
		return {};
	}
}

// Card presentation: Minimal — the
// question, the answers and one next-element control — is the default;
// Full keeps the progress line, guidance, instance counts and shortcut
// hints. Unknown stored values read as minimal.
function cardStyleOf(settings) {
	return (settings || {}).cardStyle === 'full' ? 'full' : 'minimal';
}

// Card shortcut hint lines: on by default; when off,
// the card renders no hint lines in either style.
function cardShortcutHintsOf(settings) {
	return (settings || {}).cardShortcutHints !== false;
}

// The "Single-key shortcuts" switch: on by default; when off, the card's
// keys that need no Ctrl or Alt do nothing and the card names none of them.
function singleKeyShortcutsOf(settings) {
	return (settings || {}).singleKeyShortcuts !== false;
}

// The card's keys that act now, as the auditor has set them and under the
// switch: the card handles, names and shows only these.
function cardKeysOf(settings) {
	return ScannerKeyboard.liveBindings('card', settings || {});
}

/* The card follows the panel's stored theme. The raw preference travels to
   the card, which resolves 'system' with its own matchMedia — the worker has
   no window to ask, and only the page knows what the operating system is
   currently doing. An unreadable or unknown value reads as system. */
async function storedThemePreference() {
	try {
		const stored = await chrome.storage.local.get('theme');
		return (stored.theme === 'light' || stored.theme === 'dark') ? stored.theme : 'system';
	} catch (err) {
		return 'system';
	}
}

/* The real shortcut bound to each command, so the card's hint lines can name
   what the auditor actually has rather than the manifest's suggestions —
   which Chrome does not honour once four are spent, and which the auditor can
   rebind or clear at any time. Cached so it is not a storage-speed round trip
   on every render, but only briefly: rebinding at
   chrome://extensions/shortcuts restarts nothing, so a cache held for the
   worker's life would leave the card naming a key the auditor has changed. */
const COMMAND_KEY_CACHE_MS = 30000;
let commandKeyCache = null;
let commandKeyCacheAt = 0;
async function commandShortcuts() {
	if (commandKeyCache && Date.now() - commandKeyCacheAt < COMMAND_KEY_CACHE_MS) return commandKeyCache;
	const keys = {};
	try {
		const commands = await chrome.commands.getAll();
		(Array.isArray(commands) ? commands : []).forEach(command => {
			if (command && command.name) keys[command.name] = String(command.shortcut || '');
		});
	} catch (err) { /* no commands API answer — the card omits every hint */ }
	commandKeyCache = keys;
	commandKeyCacheAt = Date.now();
	return keys;
}

// Focus-follows (an explicit setting like autoNavigate): while on,
// walker moves give the landed instance real keyboard focus where focus is
// the natural inspection tool (links, native form fields — everything else
// stays outline-only), and reaching a new check auto-moves to its first
// detected instance. Off by default: the settled walker rule stands unless
// the auditor opts in.
async function cardFocusFollows() {
	return (await panelSettingsSnapshot()).cardFocusElements === true;
}

async function ensureCardScript(tabId) {
	await assertPageTouchAllowed();
	try {
		const pong = await chrome.tabs.sendMessage(tabId, { type: 'card:ping' });
		if (pong && pong.ok) return;
	} catch (err) { /* not injected yet */ }
	await chrome.scripting.executeScript({ target: { tabId }, files: CARD_FILES });
}

/* The card payload, decorated with what only the worker can add: the cursor-aware guidance line (authored per check × element
   type, tip fallback) and best-effort live instance counts. Counts come from
   the content script ONLY when it is already on the page (a scan or a walker
   move put it there) — the card must never trigger a full injection just to
   show numbers; the first walker move injects and reports counts itself. */
async function cardPayloadFor(session, tabId, settings) {
	if (typeof hydrateReflow320Armed === 'function') await hydrateReflow320Armed();
	const panelSettings = settings || await panelSettingsSnapshot();
	const payload = ScannerGuided.cardPayload(session, { pageUrl: pageKeyFor(await cardTabUrl(tabId)) });
	payload.runId = session.runId || '';
	decorateManualCheckEvidence(session, payload.manualCheckItems);
	payload.style = cardStyleOf(panelSettings);
	payload.shortcutHints = cardShortcutHintsOf(panelSettings);
	payload.singleKeys = singleKeyShortcutsOf(panelSettings);
	payload.cardKeys = cardKeysOf(panelSettings);
	// Collapsed is worker-held state, not session data: the card renders its
	// pill from it, so an update can never silently re-expand the card.
	payload.collapsed = await getCardCollapsed();
	// The card resolves 'system' itself; the worker only carries what is
	// stored.
	payload.theme = await storedThemePreference();
	// The bindings the card's hint lines name. An unbound command arrives as
	// an empty string and the card omits it.
	payload.commandKeys = await commandShortcuts();
	// The 320 px reflow walkthrough takes the card over while it is armed:
	// the page in front of the auditor is the narrow window, and the check
	// they are working through is the only thing the card should be showing.
	const reflow320 = reflow320StateFor(tabId);
	if (reflow320) payload.reflow320 = reflow320;
	// Review-lite state for review steps, and the keyboard stage's
	// recording control on its brief and review steps.
	if (payload.stepType === 'review') {
		const hasEvidence = await reviewHasEvidence(payload.stageId, session);
		payload.reviewLite = hasEvidence
			? { offer: false }
			: { offer: true, line: REVIEW_LITE_LINES[payload.stageId] || 'Nothing was recorded for this stage – there is nothing to review here.' };
	}
	if (payload.stageId === 'keyboard' && (payload.kind === 'stage-brief' || payload.kind === 'stage-review')) {
		payload.recording = { active: await recorderActive(tabId) };
	}
	// A sweep-active check is panel-first (its affordances are nulled in the
	// payload), so it takes no guidance/counts decoration — like a non-check.
	if (payload.stepType !== 'check' || !payload.questionId || payload.sweepActive) return payload;
	// Saved reasons and limitations are suggestions from this browser
	// profile. Practice neither reads them nor offers to remember.
	if (payload.notTested || payload.combinations) {
		const usable = await notTestedMemoryUsable(session);
		const memory = usable ? await readNotTestedMemory() : { checks: {}, combinations: {} };
		payload.rememberOffered = usable;
		if (payload.notTested) payload.notTested.savedReason = memory.checks[payload.notTested.questionId] || '';
		if (payload.combinations) payload.combinations.saved = memory.combinations;
	}
	// The minimal card renders neither the guidance line nor the counts
	// strip, so their composition is Full-card work only.
	if (payload.style === 'full') {
		const entry = ScannerGuided.questionById(payload.questionId);
		const tip = entry && entry.config.tip ? String(entry.config.tip) : '';
		const activeTypeId = payload.walker ? payload.walker.activeTypeId : '';
		const guidance = ScannerWalkerGuidance.guidanceFor(payload.questionId, activeTypeId, tip);
		payload.guidance = guidance.line;
		payload.guidanceMore = guidance.more;
		if (payload.walker && tabId) {
			try {
				const counts = await sendToTab(tabId, { type: 'walker:counts', typeIds: payload.walker.types.map(t => t.id) });
				if (counts && counts.ok) {
					payload.walker.counts = counts.counts;
					// Additive: an older cached content script omits the key and
					// the card's code-only line simply does not render.
					if (counts.codeOnly) payload.walker.codeOnly = counts.codeOnly;
				}
			} catch (err) { /* content script not on this page yet — no counts */ }
		}
	}
	// The hint above the detail strip's report-wording field — template
	// composition over the page and the element type under the cursor,
	// never pre-filled wording. The minimal card never shows the hint,
	// so it is Full-card work only.
	if (payload.failing && payload.style === 'full') {
		let pageTitle = '';
		if (tabId) {
			try {
				const tab = await chrome.tabs.get(tabId);
				pageTitle = tab.title || '';
			} catch (err) { /* tab gone — the generic hint still helps */ }
		}
		const typeId = payload.walker ? payload.walker.activeTypeId : '';
		payload.noteHint = ScannerWalkerGuidance.noteHint({
			pageTitle,
			typeId,
			typePhrase: typeId ? ScannerGuided.elementPhrase(typeId) : '',
			typeIsMass: typeId ? ScannerGuided.elementPhrasesAreMass([typeId]) : false,
		});
	}
	// The this-page tag is a state, not only an action, and only this side knows
	// which page the auditor is looking at. Gated exactly as the button is: a
	// failing answer across a multi-page sample. An unreadable tab leaves the
	// untagged reading, which offers to tag rather than claiming a tag exists.
	if (payload.failing && payload.samplePageCount > 1 && tabId) {
		try {
			const tab = await chrome.tabs.get(tabId);
			const key = pageKeyFor(tab.url || '');
			const entry = session.guided.answers[payload.questionId];
			const pages = (entry && Array.isArray(entry.pages)) ? entry.pages : [];
			payload.pageTagged = !!key && pages.includes(key);
		} catch (err) { /* tab gone — the untagged reading stands */ }
	}
	return payload;
}

// The page the card sits on, so its suggested manual checks are this page's.
async function cardTabUrl(tabId) {
	if (!tabId) return '';
	try {
		const tab = await chrome.tabs.get(tabId);
		return (tab && tab.url) || '';
	} catch (err) {
		return '';
	}
}

// Contrast items carry their measured ratio per element; the card shows it
// beside the element as the evidence line.
function decorateManualCheckEvidence(session, list) {
	if (!list) return;
	(list.items || []).concat(list.decided || []).forEach(item => {
		const finding = (session.findings || []).find(f => f && f.id === item.id);
		const measures = finding && finding.contrastMeasure && Array.isArray(finding.contrastMeasure.elements)
			? finding.contrastMeasure.elements : [];
		if (!measures.length) return;
		item.occurrences.forEach(occurrence => {
			if (occurrence.evidence) return;
			const entry = measures.find(m => m && m.target === occurrence.target);
			if (entry) occurrence.evidence = ScannerContrast.elementLine(entry);
		});
	});
}

// The one line the card shows when review-lite finds nothing to triage —
// stage-specific so the claim is always concrete.
const REVIEW_LITE_LINES = {
	keyboard: 'No tab stops were recorded on this page – there is nothing to review here.',
	forms: 'No forms or free-text boxes were detected on the scanned pages – there is nothing to review here.',
	reflow: 'No text-spacing results were recorded – there is nothing to review here.',
	at: 'No heading or landmark structure was collected – there is nothing to review here.',
	content: 'No site-wide consistency differences were flagged across the scanned pages.',
};

/* Review-lite honesty: "nothing to review" is computed
   from the same data the panel review renders. The pure part lives in
   ScannerGuided.stageReviewEvidence; the keyboard stage's stops live in
   the page, so they are queried live — an uninjected helper means nothing
   was recorded. An active recording always counts as evidence. */
async function reviewHasEvidence(stageId, session) {
	const pure = ScannerGuided.stageReviewEvidence(stageId, session);
	if (pure) return pure.hasEvidence;
	try {
		const tab = await activePageTab();
		const workable = tab && (typeof tabUrlIsWorkable === 'function' ? await tabUrlIsWorkable(tab.url) : /^https?:/i.test(tab.url || ''));
		if (tab && workable) {
			const status = await sendToTopFrame(tab.id, { type: 'helper:tab-status' });
			if (status && ((Array.isArray(status.stops) && status.stops.length) || status.recording)) return true;
		}
	} catch (err) { /* helper not on this page — nothing recorded */ }
	return false;
}

async function recorderActive(tabId) {
	if (!tabId) return false;
	try {
		const status = await sendToTopFrame(tabId, { type: 'helper:tab-status' });
		return !!(status && status.recording);
	} catch (err) {
		return false;
	}
}

/* Render ordering: composing a card payload takes
   several awaits, so two renders triggered in quick succession can finish —
   and arrive at the card — in the wrong order. Each render is stamped with
   a seq at the moment it is TRIGGERED (before any await), and the card
   drops any message whose seq is not newer than the last one it applied.
   Anchored to Date.now() so a restarted worker's stamps still exceed every
   stamp the previous worker instance issued; the +1 keeps same-millisecond
   bursts strictly monotonic. */
let cardRenderSeq = 0;
let cardHiddenSeq = 0;
function nextCardRenderSeq() {
	cardRenderSeq = Math.max(cardRenderSeq + 1, Date.now());
	return cardRenderSeq;
}

async function renderCard(tabId, type, seq, session, settings) {
	const payload = await cardPayloadFor(session, tabId, settings);
	// A preference write or hide can overtake payload composition.
	if ((await panelSettingsSnapshot()).experimentalPageCard !== true || seq <= cardHiddenSeq) return false;
	const answer = await sendToTab(tabId, { type, seq, payload });
	return !!(answer && answer.ok && !answer.dropped && seq > cardHiddenSeq);
}

async function maybeShowCard() {
	const seq = nextCardRenderSeq();
	try {
		const settings = await panelSettingsSnapshot();
		if (settings.experimentalPageCard !== true) return;
		const panelOpen = await panelIsOpen();
		const session = await getSession();
		let tab = null;
		try { tab = await activePageTab(); } catch (err) { tab = null; }
		if (!ScannerGuided.shouldShowCard({
			panelOpen,
			settings,
			session,
			url: tab && tab.url,
		})) return;
		await ensureCardScript(tab.id);
		const before = await getCardTabId();
		if (await renderCard(tab.id, 'card:show', seq, session, settings)) {
			await setCardTabId(tab.id);
			// Only the stored tab hears a later hide, so one card stands at a time.
			if (before && before !== tab.id) {
				await sendToTab(before, { type: 'card:hide', seq }).catch(() => { /* tab gone */ });
				await clearScannerOverlays(before, true);
			}
		}
	} catch (err) { /* AT-safe or unreachable page — no card */ }
}

function atSafeTurnedOn(oldSession, newSession) {
	const was = !!(oldSession && oldSession.guided && oldSession.guided.atSafe);
	const is = !!(newSession && newSession.guided && newSession.guided.atSafe);
	return is && !was;
}

/* An all-tab hide also reaches cards left in background tabs and windows.
   The sequence invalidates renders already in flight. `clearOutline` is for
   a card turned off for good: nothing else would take its outline away. */
async function hideCardEverywhere(clearNotice = false, clearOutline = false) {
	const seq = cardHiddenSeq = nextCardRenderSeq();
	let tabs = [];
	try { tabs = await chrome.tabs.query({}); } catch (err) { return; }
	await setCardTabId(null);
	await Promise.all((tabs || []).filter(tab => typeof tab.id === 'number').map(async tab => {
		await sendToTab(tab.id, { type: 'card:hide', seq, clearNotice }).catch(() => { /* no card there */ });
		if (clearOutline) await clearScannerOverlays(tab.id, true);
	}));
}

async function updateCard(session) {
	const seq = nextCardRenderSeq();
	const cardTabId = await getCardTabId();
	if (!cardTabId) return;
	const settings = await panelSettingsSnapshot();
	const eligible = ScannerGuided.shouldShowCard({
		settings, session, panelOpen: await panelIsOpen(), url: await cardTabUrl(cardTabId),
	});
	try {
		if (eligible) await renderCard(cardTabId, 'card:update', seq, session, settings);
		else await sendToTab(cardTabId, { type: 'card:hide', seq });
	}
	catch (err) { /* page navigated — the onUpdated listener re-shows */ }
}

async function removeDisabledCards() {
	if (await getCardTabId() && (await panelSettingsSnapshot()).experimentalPageCard !== true) await hideCardEverywhere(false, true);
}
removeDisabledCards().catch(() => { /* best effort */ });

// Panel lifecycle events: the panel holds a long-lived port while open (and
// reconnects if this worker restarts). Connect/disconnect are the card's
// hide/show TRIGGERS; the presence DECISION is panelIsOpen's — maybeShowCard
// re-checks it, so a disconnect fired by a worker handover (rather than a
// real close) never shows the card over a still-open panel.
chrome.runtime.onConnect.addListener(port => {
	if (port.name !== 'a11y-panel') return;
	// A returning panel clears any collapse, so the card comes back whole once
	// the panel closes again.
	setCardCollapsed(false).catch(() => { /* best effort */ });
	hideCardEverywhere().catch(() => { /* best effort */ });
	// The panel names its window, so closing it clears that window's live
	// tools and leaves another window's panel working.
	let panelWindowId;
	port.onMessage.addListener(message => {
		if (message && Number.isInteger(message.windowId)) panelWindowId = message.windowId;
	});
	port.onDisconnect.addListener(() => {
		/* Order matters, and the handover goes first. maybeShowCard resolves
		   the ACTIVE tab and injects the card into it; the handover switches
		   the active tab away and back. Run together, the card can be built
		   against the tab the nudge is only passing through — injected into
		   the wrong page, or into the audit tab mid-switch. Finishing the
		   handover first costs one probe on browsers that do not need it, and
		   leaves the card to inject into a tab that has stopped moving. The
		   card is shown either way: a handover that refuses (AT-safe) or
		   fails must not take the on-page card down with it.

		   A handover that left the keyboard off the page speaks last of all:
		   the card it writes into has to exist first. */
		(async () => {
			let stranded = null;
			try {
				const armed = await takeArmedFocusHandover();
				if (armed) {
					const outcome = await runFocusHandover(armed.tabId);
					if (handoverStrandedTheKeyboard(outcome)) stranded = armed.tabId;
				}
			} catch (err) { /* AT-safe, or the page has gone */ }
			await maybeShowCard();
			if (stranded !== null) await announceStrandedKeyboard(stranded);
			if (typeof stopLiveHelperModesInWindow === 'function') await stopLiveHelperModesInWindow(panelWindowId);
		})().catch(() => { /* best effort */ });
	});
});

// Navigation kills the injected card — re-show it on the same tab once the
// new page settles, while the panel is still closed (maybeShowCard checks).
// A load also replaces every element the walker was counting, so the element
// cursor goes with the old page: "Show next element" starts from the first
// instance on the page now in front of the auditor.
chrome.tabs.onUpdated.addListener((tabId, info) => {
	if (info.status !== 'complete') return;
	getCardTabId().then(cardTabId => {
		if (cardTabId === tabId) maybeShowCard().catch(() => { /* best effort */ });
	}).catch(() => { /* best effort */ });
	resetWalkerCursorForLoadedTab(tabId).catch(() => { /* best effort */ });
});

async function resetWalkerCursorForLoadedTab(tabId) {
	const tab = await chrome.tabs.get(tabId);
	// Only the page in front of the auditor: a background tab finishing a
	// load is not the page being walked.
	if (!tab || !tab.active) return;
	const session = await getSession();
	if (!ScannerGuided.clearElementCursor(session.guided)) return;
	await setSession(session);
}

// A closed tab takes its card with it. Clearing the stored id here stops every
// later card update, announcement and focus command chasing a tab that has
// gone, and leaves the next maybeShowCard free to build the card afresh.
chrome.tabs.onRemoved.addListener(tabId => {
	getCardTabId().then(cardTabId => {
		if (cardTabId === tabId) return setCardTabId(null);
		return null;
	}).catch(() => { /* best effort */ });
});

/* The element walker: move between the detected instances
   of the current check's element types on the page under test. The instance
   list is resolved live by the content script; only the cursor position is
   written, through the one shared guided state, so panel, card and commands
   stay views over the same session. Focus is given only on the explicit
   Focus-instance action, and only where focus is the natural inspection tool
   (links, form fields) — plain navigation outlines and scrolls. Injection
   passes the AT-safe choke, so the walker can never run during
   assistive-technology testing. */
async function handleWalkerVerb(verb) {
	const session = await getSession();
	const plan = ScannerGuided.buildGuidedPlan(session);
	const step = plan[ScannerGuided.clampPlanIndex(session.guided.planIndex, plan)];
	if (!step || ScannerGuided.stepType(step) !== 'check') {
		notifyGuidedCommand({ ok: false, error: ScannerGuided.stepInertMessage(step) });
		return { ok: true };
	}
	if (ScannerGuided.stepSweepActive(step, session.guided)) {
		notifyGuidedCommand({ ok: false, error: ScannerGuided.sweepInertMessage(step) });
		return { ok: true };
	}
	const types = ScannerGuided.walkerTypesForQuestion(step.questionId);
	if (!types.length) {
		notifyGuidedCommand({ ok: false, error: 'This check has no element types to walk – inspect the page directly.' });
		return { ok: true };
	}
	const cursor = ScannerGuided.elementCursor(session.guided, step.questionId);
	let typeId = cursor ? cursor.typeId : types[0].id;
	let targetIndex;
	let focus = false;
	let sweptEverything = false;
	let result;
	try {
		const tab = await activeScannableTab();
		await ensureContentScript(tab.id);
		if (verb === 'walker-advance') {
			// The minimal card's one movement verb: walk every
			// detected instance of every type with a single key, rolling from
			// the last instance of one type to the first of the next. Focus
			// follows the move only under the explicit setting. Completing
			// the full circle is announced as the cue to check the rest of
			// the page by eye, then answer.
			focus = await cardFocusFollows();
			const countsResp = await sendToTab(tab.id, { type: 'walker:counts', typeIds: types.map(t => t.id) });
			const counts = countsResp && countsResp.ok ? countsResp.counts : {};
			const nonEmpty = types.filter(t => Number.isInteger(counts[t.id]) && counts[t.id] > 0);
			if (!nonEmpty.length) {
				notifyGuidedCommand({ ok: true, action: 'walker', force: true, text: 'No instances of this check’s element types were detected on this page – there may still be some the Scanner cannot see. Check the page by eye, then answer.' });
				return { ok: true };
			}
			const at = cursor && nonEmpty.some(t => t.id === cursor.typeId) ? cursor : null;
			if (!at) {
				typeId = nonEmpty[0].id;
				targetIndex = 0;
			} else if (at.index + 1 < counts[at.typeId]) {
				typeId = at.typeId;
				targetIndex = at.index + 1;
			} else {
				const i = nonEmpty.findIndex(t => t.id === at.typeId);
				typeId = nonEmpty[(i + 1) % nonEmpty.length].id;
				targetIndex = 0;
				sweptEverything = typeId === nonEmpty[0].id;
			}
		} else if (verb === 'walker-type') {
			const i = types.findIndex(t => t.id === typeId);
			typeId = types[(i + 1) % types.length].id;
			targetIndex = 0;
		} else if (verb === 'walker-focus') {
			targetIndex = cursor ? cursor.index : 0;
			focus = true;
		} else {
			targetIndex = cursor ? cursor.index + (verb === 'walker-prev' ? -1 : 1) : 0;
		}
		result = await takePageTurn(() => sendToTab(tab.id, { type: 'walker:move', payload: { typeId, index: targetIndex, focus } }));
	} catch (err) {
		notifyGuidedCommand(Object.assign({ ok: false, error: String(err && err.message || err) }, refusalReason(err)));
		return { ok: true };
	}
	if (!result || !result.ok) {
		notifyGuidedCommand({ ok: false, error: (result && result.error) || 'The instance walker could not run on this page.' });
		return { ok: true };
	}
	// The content script wraps against the live list — store where it
	// actually landed. The injection and round trip above take real time, so
	// re-read the session first: writing the pre-await copy would silently
	// revert any scan/answer that landed meanwhile (the same re-read-and-
	// patch rule every slow path in this file follows). The write refreshes
	// every surface, including the card's strip (now able to show live
	// counts).
	const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	if (ScannerGuided.setElementCursor(fresh.guided, step.questionId, typeId, result.index).ok) {
		await setSession(fresh);
	}
	// The per-move position/label line
	// ("<type>: instance N of M detected (there may be more) – <label>.") was
	// useless clutter in the card's status region and is gone – no visible
	// text, no push for an ordinary move. Only load-bearing outcomes still
	// speak: the "outlined instead" note when an explicit walker-focus move lands
	// on a control that takes no keyboard focus, and the swept-everything cue
	// after completing the circle (honest completeness copy).
	let text = '';
	if (verb === 'walker-focus' && !result.focused) {
		text = 'This instance does not take keyboard focus, so it is outlined instead.';
	}
	if (sweptEverything) {
		// Cycling continues after the last instance, so the cue must not read as
		// finished; with ordinary moves silent it would otherwise sit under the
		// card indefinitely. One short honest line, keeping the cannot-see
		// honesty rule.
		text += (text ? ' ' : '') + 'Every detected element shown – showing them again. Check the rest of the page by eye.';
	}
	// An explicitly requested outcome must always answer, even in quiet mode —
	// the same rule as the repeat-instruction command.
	if (text) notifyGuidedCommand({ ok: true, action: 'walker', text, force: true });
	else clearCardStatus();
	return { ok: true };
}

// Ordinary walker moves are deliberately silent, so without this the
// previous announcement would sit at the card bottom indefinitely.
// A silent move clears any stale status text – no announcement
// semantics, just an emptied region; the persistent live region itself is
// never rebuilt.
function clearCardStatus() {
	(async () => {
		const cardTabId = await getCardTabId();
		if (!cardTabId) return;
		await sendToTab(cardTabId, { type: 'card:status-clear' });
	})().catch(() => { /* card gone or unreachable */ });
}

const WALKER_VERBS = ['walker-next', 'walker-prev', 'walker-type', 'walker-focus', 'walker-advance'];

// The current plan step, refused politely when it is not a check — the
// shared pre-check for every card detail verb.
async function currentCheckStep(session) {
	const plan = ScannerGuided.buildGuidedPlan(session);
	const step = plan[ScannerGuided.clampPlanIndex(session.guided.planIndex, plan)];
	if (!step || ScannerGuided.stepType(step) !== 'check') {
		notifyGuidedCommand({ ok: false, error: ScannerGuided.stepInertMessage(step) });
		return null;
	}
	if (ScannerGuided.stepSweepActive(step, session.guided)) {
		notifyGuidedCommand({ ok: false, error: ScannerGuided.sweepInertMessage(step) });
		return null;
	}
	return step;
}

/* Save the card's note into the current check's answer —
   the same answers[id].note the panel edits; the Workbench routes it to
   `details` on import exactly as today. */
async function handleCardSaveWording(wordingText) {
	const session = await getSession();
	const step = await currentCheckStep(session);
	if (!step) return { ok: true };
	// Saving the card's report wording advances to the next unanswered check,
	// exactly as answer-and-advance does — the shared helper writes the
	// wording and moves planIndex on when the check is complete and there is
	// somewhere unanswered to go. Saved wording also satisfies the
	// failing-detail soft gate. Editing the panel's report wording never
	// calls this path, so only the card advances.
	const result = ScannerGuided.saveWordingToCurrentStep(session, String(wordingText || ''));
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.error });
		return { ok: true };
	}
	await setSession(session);
	await updateGuidedBadge(session);
	const text = result.advanced ? 'Wording saved – moving to the next check.' : 'Wording saved.';
	notifyGuidedCommand({ ok: true, action: 'wording', text, force: true });
	return { ok: true };
}

/* The card's page-tag toggle, both directions. Page tags mean affected
   pages, so tagging is only meaningful on a failing answer; the list is
   only ever changed by the page the auditor is on, and every refusal is
   spoken rather than written away quietly. */
async function handleCardPageTag(direction) {
	// The tab is read before the session so no await sits between the
	// session read and its write-back (lost-update window).
	const tab = await activePageTab();
	const session = await getSession();
	const step = await currentCheckStep(session);
	if (!step) return { ok: true };
	const entry = session.guided.answers[step.questionId];
	const config = ScannerGuided.questionById(step.questionId);
	if (!entry || !config || entry.answer !== config.config.failOn) {
		notifyGuidedCommand({ ok: false, error: pageTagAnswerFirstMessage(config) });
		return { ok: true };
	}
	if (!tab || !await tabUrlIsWorkable(tab.url)) {
		notifyGuidedCommand({ ok: false, error: 'Tagging needs an http(s) page in the active tab.' });
		return { ok: true };
	}
	const url = pageKeyFor(tab.url);
	const pages = Array.isArray(entry.pages) ? entry.pages.slice() : [];
	const adding = direction === 'add';
	if (pages.includes(url) === adding) {
		const text = adding ? 'This page is already tagged as affected.' : 'This page is not tagged as affected.';
		notifyGuidedCommand({ ok: true, action: 'tag', text, force: true });
		return { ok: true };
	}
	const next = adding ? pages.concat(url) : pages.filter(page => page !== url);
	const result = ScannerGuided.applyAnswer(session.guided, step.questionId, { pages: next });
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.error });
		return { ok: true };
	}
	await setSession(session);
	const text = adding ? `Tagged as affected: ${tab.title || url}.` : `Tag removed: ${tab.title || url}.`;
	notifyGuidedCommand({ ok: true, action: 'tag', text, force: true });
	return { ok: true };
}

function handleCardTagThisPage() {
	return handleCardPageTag('add');
}

function handleCardUntagThisPage() {
	return handleCardPageTag('remove');
}

/* The tester-confirmed quick N/A after a fully scanned sample. */
async function handleCardQuickNa() {
	// Settings first, session last — no await between the session read and
	// its write-back (lost-update window).
	const advance = await guidedAdvanceSetting();
	const session = await getSession();
	const step = await currentCheckStep(session);
	if (!step) return { ok: true };
	const current = session.guided.answers[step.questionId];
	if (current && current.answer) {
		notifyGuidedCommand({ ok: false, error: 'This check is already answered – clear the answer in the panel first; use Open panel above.' });
		return { ok: true };
	}
	// The same quick N/A as the panel's: the answer, its wording, the
	// advance and the one-action undo.
	const result = ScannerGuided.quickNa(session, step.questionId, { advance });
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.unavailable ? ScannerContent.text('guided.na.unavailableCard') : result.error });
		return { ok: true };
	}
	await setSession(session);
	await updateGuidedBadge(session);
	// A calm outcome, matching the answer commands — the card
	// shows the recorded N/A reason and the next check.
	notifyGuidedCommand({ ok: true, action: 'answer', text: ScannerContent.text('guided.na.marked'), undoable: true });
	return { ok: true };
}

/* Continue past a stage brief, or past a review step that
   review-lite confirmed has nothing to triage. The evidence check is
   re-run here so a stale card can never skip a review that has since
   gathered evidence. */
async function handleCardContinue() {
	const session = await getSession();
	const plan = ScannerGuided.buildGuidedPlan(session);
	const idx = ScannerGuided.clampPlanIndex(session.guided.planIndex, plan);
	const step = plan[idx];
	const type = ScannerGuided.stepType(step);
	if (!step || (step.kind !== 'stage-brief' && type !== 'review')) {
		notifyGuidedCommand({ ok: false, error: 'Continue works on stage briefs and reviews. On a check, use Go to the next check.' });
		return { ok: true };
	}
	if (type === 'review' && await reviewHasEvidence(step.stageId, session)) {
		notifyGuidedCommand({ ok: false, error: `${ScannerGuided.planStepLabel(step)} has recorded evidence to triage – use Open panel above to review it.` });
		return { ok: true };
	}
	const next = Math.min(idx + 1, plan.length - 1);
	if (next === idx) {
		notifyGuidedCommand({ ok: true, action: 'next', text: 'This is the last step of the walkthrough.', force: true });
		return { ok: true };
	}
	ScannerGuided.setPlanIndex(session.guided, next);
	await setSession(session);
	await updateGuidedBadge(session);
	notifyGuidedCommand({ ok: true, action: 'next', text: `Step ${next + 1} of ${plan.length}: ${ScannerGuided.planStepLabel(plan[next])}`, force: true });
	return { ok: true };
}

/* The one-action undo lives on the card. Same semantics
   as the panel's guidedUndo – ScannerGuided.undoLastAction on a fresh
   session read, saved back, outcome announced. Forced through the quiet
   gate: an explicitly requested action must always answer. */
async function handleCardUndo() {
	const session = await getSession();
	const result = ScannerGuided.undoLastAction(session);
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.error });
		return { ok: true };
	}
	await setSession(session);
	await updateGuidedBadge(session);
	const recorded = result.kind === 'record' ? ScannerGuided.questionById(result.questionId) : null;
	const text = result.kind === 'combination'
		? ScannerContent.text('guided.combination.undone')
		: result.kind === 'record'
			? ScannerContent.text('guided.record.undone', { check: recorded ? ScannerGuided.shortCheckName(recorded) : result.questionId })
			: 'Undone – back on the previous check.';
	notifyGuidedCommand({ ok: true, action: 'undo', text, force: true });
	return { ok: true };
}

/* Reasons and limitations the auditor chose to remember belong to this
   browser profile, not to the audit: they are offered as suggestions on
   later audits and never inserted without the auditor's say-so. Practice
   stays out of them in both directions — while the tutorial runs, or for a
   session read from the tutorial's scratch key, nothing is read or written. */
async function notTestedMemoryUsable(session) {
	if (stampedSessionKey(session) === ScannerTutorial.SCRATCH_SESSION_KEY) return false;
	return !(await tutorialIsActive());
}

async function readNotTestedMemory() {
	const key = ScannerGuided.NOT_TESTED_MEMORY_KEY;
	const stored = await chrome.storage.local.get(key);
	return ScannerGuided.normaliseNotTestedMemory(stored[key]);
}

async function rememberNotTested(session, field, memoryKey, reason) {
	if (!await notTestedMemoryUsable(session)) return false;
	const memory = await readNotTestedMemory();
	await chrome.storage.local.set({ [ScannerGuided.NOT_TESTED_MEMORY_KEY]: ScannerGuided.rememberInMemory(memory, field, memoryKey, reason) });
	return true;
}

/* Save the reason a check could not be tested from the card's reason strip.
   Like saving a note, it moves on once the check is complete. The remember
   choice is written only after the answer itself is stored. */
async function handleCardSaveReason(message) {
	const session = await getSession();
	const step = await currentCheckStep(session);
	if (!step) return { ok: true };
	const result = ScannerGuided.saveUntestedReasonToCurrentStep(session, message && message.reason);
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.error, force: true });
		return { ok: true };
	}
	await setSession(session);
	await updateGuidedBadge(session);
	if (message && message.remember === true) await rememberNotTested(session, 'checks', result.questionId, result.reason);
	let text = ScannerContent.text('guided.untested.saved');
	if (result.advanced) text = ScannerContent.text('guided.untested.savedAdvance');
	else if (ScannerGuided.nextUnansweredCheckIndex(session) === -1) text = ScannerContent.text('guided.untested.savedAllAnswered');
	notifyGuidedCommand({ ok: true, action: 'reason', text, force: true });
	return { ok: true };
}

/* Record one combination not tested from the card's form. The walkthrough
   stays on the check, so the confirmation names what to do next. */
async function handleCardSaveCombination(message) {
	const session = await getSession();
	const step = await currentCheckStep(session);
	if (!step) return { ok: true };
	const gap = {
		browser: message && message.browser,
		assistiveTech: message && message.assistiveTech,
		reason: message && message.reason,
	};
	const result = ScannerGuided.addCombinationToCurrentStep(session, gap);
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: result.error, force: true });
		return { ok: true };
	}
	await setSession(session);
	if (message && message.remember === true) {
		await rememberNotTested(session, 'combinations', ScannerGuided.combinationKey(result.gap), result.gap.reason);
	}
	const entry = session.guided.answers[result.questionId];
	const answered = !!(entry && entry.answer);
	const text = answered ? ScannerContent.text('guided.combination.savedAnswered') : ScannerContent.text('guided.combination.saved');
	notifyGuidedCommand({ ok: true, action: 'combination', text, force: true, undoable: true });
	return { ok: true };
}

/* Move to the next sample page straight from the card.
   Only meaningful across a multi-page plan (the card gates its button the
   same way). The current tab's plan entry is matched by normalised URL; a
   page outside the plan starts from the first entry; the last entry wraps to
   the first. Navigation uses the same machinery as scanner:open-page. The
   outcome is announced BEFORE navigating – navigation kills the injected
   card, and the re-shown card on the new page must not inherit the promise. */
async function handleCardNextPage() {
	const session = await getSession();
	const plan = (Array.isArray(session.samplePlan) ? session.samplePlan : [])
		.filter(p => p && typeof p === 'object' && String(p.url || '').trim());
	if (plan.length < 2) {
		notifyGuidedCommand({ ok: false, error: 'The sample has no other page to open – add sample pages in the panel first; use Open panel above.' });
		return { ok: true };
	}
	let tab;
	try {
		tab = await activeScannableTab();
	} catch (err) {
		notifyGuidedCommand({ ok: false, error: String(err && err.message || err) });
		return { ok: true };
	}
	const currentIdx = plan.findIndex(p => ScannerSamplePlan.normalisePageUrl(p.url) === ScannerSamplePlan.normalisePageUrl(tab.url || ''));
	const nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % plan.length;
	const next = plan[nextIdx];
	const name = String(next.name || '').trim() || next.url;
	notifyGuidedCommand({ ok: true, action: 'next-page', text: `Opening ${name} (${nextIdx + 1} of ${plan.length} sample pages).`, force: true });
	try {
		await ensureTabOnPage(tab, next.url);
	} catch (err) {
		notifyGuidedCommand({ ok: false, error: String(err && err.message || err) });
	}
	return { ok: true };
}

async function handleCardTurnOff() {
	const { panelSettings } = await chrome.storage.local.get('panelSettings');
	await chrome.storage.local.set({ panelSettings: { ...panelSettings, experimentalPageCard: false } });
	if (panelSettings?.experimentalPageCard === false) await hideCardEverywhere(false, true);
	return { ok: true };
}

/* The pill and its expanded card share the stored collapse state. */
async function handleCardCollapse(collapsed) {
	await setCardCollapsed(collapsed);
	const session = await getSession();
	await updateCard(session);
	notifyGuidedCommand({
		ok: true,
		action: 'collapse-card',
		text: collapsed ? 'Card collapsed.' : 'Card shown.',
		force: true,
	});
	return { ok: true };
}

/* Resolve a scan-suggested manual check straight from the card, through
   ScannerGuided.resolveReviewItem – the one writer of review outcomes – so
   the card writes exactly what the panel writes, keeping any note already
   on the resolution. A no-issue decision can be scoped to one element
   (`scope: 'element'` with `occurrenceId`) or reach the same elements on
   every sample page (`scope: 'sample'`). Confirming a non-advisory item as a
   finding auto-captures its evidence screenshot when it has none, manual
   screenshot mode is off and the finding's page is the card's own page (the
   sender tab), through the same captureFindingScreenshot pipeline the
   panel's scanner:recapture route uses. Advisory items never become
   findings – the panel omits that option, and resolveReviewItem refuses it
   so no surface can write it. */
const CARD_RESOLVE_OUTCOMES = ['manual', 'no-issue', 'finding'];

// The screenshot state a resolved review item settles into when it has no
// screenshot: a confirmed finding still owes one, the other outcomes need
// none. A reflow-view or 200% text finding's evidence record was written
// in that view (a capture, or its honest failure) – resolving never rewrites
// it, and never captures from the page as restored (the panel applies the
// same rule).
function isViewStateFinding(finding) {
	const label = String(finding && finding.stateLabel || '');
	return label === ScannerReflowScan.REFLOW_LABEL || label === ScannerTextResize.TEXT_RESIZE_LABEL;
}

function settleReviewScreenshotState(finding, outcome, screenshotsOff) {
	if (finding.screenshot) return;
	if (isViewStateFinding(finding)) {
		if (!ScannerEvidence.normaliseScreenshotState(finding.screenshotState)) {
			ScannerEvidence.applyScreenshotState(finding, ScannerEvidence.SCREENSHOT_STATES.NOT_REQUIRED, '');
		}
		return;
	}
	ScannerEvidence.applyScreenshotState(
		finding,
		outcome === 'finding' && !screenshotsOff ? ScannerEvidence.SCREENSHOT_STATES.LOST : ScannerEvidence.SCREENSHOT_STATES.NOT_REQUIRED,
		''
	);
}

// What the card offers next once a suggested check is resolved: the next
// one on this page, or the question itself.
function manualCheckNextLine(session, senderTab) {
	const payload = ScannerGuided.cardPayload(session, { pageUrl: pageKeyFor((senderTab && senderTab.url) || '') });
	const list = payload.manualCheckItems;
	return list && list.items.length
		? ScannerContent.text('review.card.nextShowing')
		: ScannerContent.text('review.card.noneLeft');
}

async function handleCardResolveCheck(message, senderTab) {
	const findingId = message && message.findingId;
	const outcome = message && message.outcome;
	if (!CARD_RESOLVE_OUTCOMES.includes(outcome)) {
		notifyGuidedCommand({ ok: false, error: ScannerContent.text('review.command.chooseOutcome') });
		return { ok: true };
	}
	// The manual-capture setting is read before the session so no await sits
	// between the session read and its write-back (lost-update window).
	const stored = await chrome.storage.local.get('panelSettings');
	const manualCapture = !!((stored.panelSettings || {}).manualCapture);
	const screenshotsOff = (stored.panelSettings || {}).scanScreenshots === false;
	const session = await getSession();
	const result = ScannerGuided.resolveReviewItem(session, findingId, outcome, {
		scope: message && message.scope,
		occurrenceId: message && message.occurrenceId,
	});
	if (!result.ok) {
		const error = result.error === 'advisory'
			? ScannerContent.text('review.command.advisoryFinding')
			: ScannerContent.text('error.checkGone');
		notifyGuidedCommand({ ok: false, error });
		return { ok: true };
	}
	const finding = result.changed[0];
	result.changed.forEach(changed => {
		if (ScannerFinding.resolutionOutcome(changed)) settleReviewScreenshotState(changed, outcome, screenshotsOff);
	});
	await setSession(session);
	const next = manualCheckNextLine(session, senderTab);
	if (outcome === 'no-issue') {
		let text = ScannerContent.text('review.command.noIssue');
		if (result.scope === 'element') text = ScannerGuided.reviewPendingLine(finding) || text;
		if (result.scope === 'sample' && result.changed.length > 1) {
			text = ScannerContent.text('review.command.sampleNoIssue', { count: result.changed.length });
		}
		notifyGuidedCommand({ ok: true, action: 'resolve-check', text: `${text} ${next}` });
		return { ok: true };
	}
	if (outcome === 'manual') {
		notifyGuidedCommand({ ok: true, action: 'resolve-check', text: `Kept as a Workbench reminder. ${next}` });
		return { ok: true };
	}
	// Confirmed as a finding. The panel's capture-on-confirm conditions,
	// mirrored: no screenshot yet, manual screenshot mode off, and the
	// finding's page is the page the card sits on (the panel checks the
	// active tab; the sender tab is the card's tab by construction).
	const reflowState = isViewStateFinding(finding);
	const onSenderTab = !!(senderTab && ScannerSamplePlan.normalisePageUrl(senderTab.url || '')
		=== ScannerSamplePlan.normalisePageUrl(finding.pageUrl || ''));
	if (finding.screenshot || manualCapture || screenshotsOff || !onSenderTab || reflowState) {
		const text = (finding.screenshot || reflowState || screenshotsOff)
			? 'Confirmed as a finding – it will export with the other findings.'
			: 'Confirmed as a finding – it will export with the other findings. Capture its evidence screenshot from the panel – use Open panel above.';
		notifyGuidedCommand({ ok: true, action: 'resolve-check', text });
		return { ok: true };
	}
	notifyGuidedCommand({ ok: true, action: 'resolve-check', text: 'Confirmed as a finding – capturing the evidence screenshot from the page.' });
	const includeTags = session.settings.includeTagStrip !== false;
	const representative = ScannerFinding.representativeOccurrenceFor(finding);
	let capture;
	try {
		await ensureContentScript(senderTab.id);
		const closedRefusal = await stateCaptureRefusal(senderTab.id, finding);
		capture = closedRefusal ? codedFailure('state-closed', closedRefusal) : await captureFindingScreenshot(
			senderTab,
			finding,
			includeTags,
			representative && representative.id,
			representative && representative.index
		);
	} catch (err) {
		capture = screenshotFailure(err);
	}
	// The capture takes seconds, during which another handler may have written
	// the session. Re-read and patch only the screenshot fields onto the fresh
	// copy (the recaptureFinding pattern); on failure, record screenshotError
	// exactly as the panel does so its retry route appears – only while the
	// finding still has no screenshot.
	const fresh = await getSession(typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	const target = fresh.findings.find(f => f && f.id === findingId);
	if (!target) return { ok: true };
	if (capture.ok && !ScannerFinding.occurrenceForAction(target, capture.occurrenceId, -1)) {
		capture = codedFailure('finding-gone', ScannerContent.text('error.findingGone'));
	}
	if (capture.ok) {
		ScannerEvidence.markScreenshotCaptured(target, capture.dataUrl, includeTags, capture.view);
		target.screenshotOccurrenceId = capture.occurrenceId;
		target.screenshotRetaken = true;
		await setSession(fresh);
		if (!fresh.findings.some(f => f.id === findingId && f.screenshot === capture.dataUrl)) {
			notifyGuidedCommand({ ok: false, error: ScannerContent.text('error.findingGone') });
			return { ok: true };
		}
		notifyGuidedCommand({
			ok: true,
			action: 'resolve-check',
			text: `Confirmed as a finding – evidence screenshot captured. ${manualCheckNextLine(fresh, senderTab)}`,
		});
	} else if (!target.screenshot) {
		ScannerEvidence.markScreenshotFailure(target, capture.error || 'the capture did not complete', capture.code);
		await setSession(fresh);
		// A capture worth trying again is retried from the panel. One that
		// cannot work here shows its catalogue line, which names the
		// alternative.
		const error = ScannerEvidence.screenshotEvidenceFor(target).retryable
			? ScannerContent.text('review.command.confirmedShotRetry')
			: ScannerContent.text('review.command.confirmedShotUnsupported', { reason: target.screenshotError });
		notifyGuidedCommand({ ok: false, error });
	}
	return { ok: true };
}

// The note a suggested check takes once it has an outcome, written to the
// resolution the export carries as the review item's note.
async function handleCardSaveCheckNote(message, senderTab) {
	const session = await getSession();
	const finding = session.findings.find(f => f && f.id === (message && message.findingId));
	if (!finding) {
		notifyGuidedCommand({ ok: false, error: ScannerContent.text('error.checkGone') });
		return { ok: true };
	}
	if (!finding.resolution || !ScannerFinding.resolutionOutcome(finding)) {
		notifyGuidedCommand({ ok: false, error: ScannerContent.text('review.command.noteNeedsOutcome') });
		return { ok: true };
	}
	ScannerFinding.setNote(finding, String((message && message.note) || '').trim().slice(0, 4000));
	await setSession(session);
	notifyGuidedCommand({ ok: true, action: 'save-check-note', text: `${ScannerContent.text('review.command.noteSaved')} ${manualCheckNextLine(session, senderTab)}` });
	return { ok: true };
}

// The card's Mark the rest no issue: every listed suggested check still
// undecided becomes no issue in one write, with one undo record named for
// the card's question and page.
async function handleCardResolveRest(message, senderTab) {
	const session = await getSession();
	const pageUrl = pageKeyFor((senderTab && senderTab.url) || '');
	const payload = ScannerGuided.cardPayload(session, { pageUrl });
	const result = ScannerGuided.markRestNoIssue(session, (message && message.findingIds) || [],
		ScannerGuided.reviewUndoScopeKey(payload.questionId, pageUrl));
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: 'Those checks already have an outcome – answer the question.' });
		return { ok: true };
	}
	result.changed.forEach(finding => settleReviewScreenshotState(finding, 'no-issue'));
	await setSession(session);
	notifyGuidedCommand({ ok: true, action: 'resolve-rest', text: `${ScannerContent.text('review.command.restNoIssue', { count: result.changed.length })} ${manualCheckNextLine(session, senderTab)}` });
	return { ok: true };
}

async function handleCardUndoRest() {
	const session = await getSession();
	const result = ScannerGuided.undoMarkRest(session);
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, error: 'There is nothing to undo – choose an outcome on the card.' });
		return { ok: true };
	}
	await setSession(session);
	notifyGuidedCommand({ ok: true, action: 'undo-rest', text: ScannerContent.text('review.command.restUndone', { count: result.changed.length }) });
	return { ok: true };
}

// The card's element controls: outline one occurrence of a suggested
// check on the card's page, and say which element it is.
async function handleCardManualCheckShow(message) {
	const session = await getSession();
	const finding = session.findings.find(f => f && f.id === (message && message.findingId));
	const selected = finding ? ScannerFinding.occurrenceForAction(finding, message.occurrenceId, -1) : null;
	if (!selected) {
		notifyGuidedCommand({ ok: false, error: 'That element is no longer in the check – run the scan again to refresh it.' });
		return { ok: true };
	}
	try {
		const result = await highlightFinding(finding.id, selected.id, -1);
		if (!result.ok || result.fallbackAncestor) {
			notifyGuidedCommand(result.ok ? { ok: true, action: 'manual-check-show', text: result.message } : result);
			return { ok: true };
		}
	} catch (err) {
		notifyGuidedCommand(Object.assign({ ok: false, error: `The element could not be outlined (${String(err && err.message || err)}). Run the scan again, then try again.` }, refusalReason(err)));
		return { ok: true };
	}
	notifyGuidedCommand({ ok: true, action: 'manual-check-show', text: ScannerContent.text('review.card.shown', { label: ScannerGuided.occurrenceLabel(selected.occurrence) }) });
	return { ok: true };
}

/* Recording for another check, from the card. The card holds the form and the
   auditor's typing; the worker gives it the checks to choose from, holds a
   screenshot taken in the form, and makes the write – through the same
   ScannerGuided rules the panel's form uses, so the record, its undo and the
   walkthrough's skip are the same wherever it starts. The screenshot waits
   in session storage, never in the page, until the record is saved, and it
   only goes to the check it was taken for. */
const CARD_RECORD_SHOT_KEY = 'cardRecordShot';
// The card is narrow, so its search lists the first matches and asks for
// more words beyond them.
const CARD_RECORD_LIST_LIMIT = 10;

// The current step, when it is a check that can record elsewhere, without
// announcing anything: the list is read quietly while the form is open.
function cardRecordStep(session) {
	const plan = ScannerGuided.buildGuidedPlan(session);
	const step = plan[ScannerGuided.clampPlanIndex(session.guided.planIndex, plan)];
	if (!step || ScannerGuided.stepType(step) !== 'check') return null;
	if (ScannerGuided.stepSweepActive(step, session.guided)) return null;
	return step;
}

const cardRecordMovedOn = () => ScannerContent.text('guided.record.movedOn');

function cardRecordOption(id, session) {
	const entry = ScannerGuided.questionById(id);
	if (!entry) return null;
	const criteria = ScannerGuided.criteriaForQuestion(id);
	const answered = session.guided.answers[id];
	const label = answered && answered.answer ? ScannerContent.text(`answer.${answered.answer}`) : '';
	return {
		id,
		name: criteria.length ? `${entry.config.text} (${criteria.join(', ')})` : entry.config.text,
		note: label ? ScannerContent.text('guided.record.answered', { answer: label }) : '',
	};
}

/* The choice the form shows: the recommended checks, the search's matches
   and count, and – once a check is chosen – what that check already holds,
   so the form opens on it as the panel's does. */
async function handleCardRecordTargets(message) {
	const tab = await activePageTab();
	const pageUrl = tab && await tabUrlIsWorkable(tab.url) ? pageKeyFor(tab.url) : '';
	const session = await getSession();
	const step = cardRecordStep(session);
	const fromQuestionId = String((message && message.fromQuestionId) || '');
	if (!step || step.questionId !== fromQuestionId) return { ok: false, error: cardRecordMovedOn() };
	const query = String((message && message.query) || '');
	const targets = ScannerGuided.recordTargets(fromQuestionId);
	const matches = ScannerGuided.filterRecordTargets(targets.all, query);
	const countText = !query.trim() ? ScannerContent.text('guided.record.countAll', { count: targets.all.length })
		: !matches.length ? ScannerContent.text('guided.record.countNone')
			: matches.length === 1 ? ScannerContent.text('guided.record.countOne')
				: ScannerContent.text('guided.record.countMatch', { count: matches.length });
	const view = {
		ok: true,
		fromQuestionId,
		related: targets.related.map(id => cardRecordOption(id, session)).filter(Boolean),
		matches: matches.slice(0, CARD_RECORD_LIST_LIMIT).map(id => cardRecordOption(id, session)).filter(Boolean),
		matchCount: matches.length,
		countText,
		target: null,
	};
	const targetId = String((message && message.targetId) || '');
	const entry = targetId && targets.all.includes(targetId) ? ScannerGuided.questionById(targetId) : null;
	if (entry) {
		const held = session.guided.answers[targetId] || {};
		const current = session.guided.answers[fromQuestionId] || {};
		// The follow-up a failing answer reveals, and the answer it holds.
		const followUp = ScannerGuided.recordFollowUp(targetId, entry.config.failOn);
		const followUpHeld = followUp ? (session.guided.answers[followUp.id] || {}).answer : '';
		view.target = {
			id: targetId,
			text: entry.config.text,
			shortName: ScannerGuided.shortCheckName(entry),
			followUp: followUp ? {
				text: String(followUp.text || ''),
				naAllowed: followUp.isNaAllowed !== false,
				answer: ScannerGuided.RECORD_ANSWERS.includes(followUpHeld) ? followUpHeld : '',
			} : null,
			failOn: entry.config.failOn,
			naAllowed: entry.config.isNaAllowed !== false,
			answer: ScannerGuided.RECORD_ANSWERS.includes(held.answer) ? held.answer : '',
			wording: ScannerGuided.wordingIsTyped(held) ? String(held.reportText) : '',
			pageTagged: !!pageUrl && Array.isArray(held.pages) && held.pages.includes(pageUrl),
			keepsShot: !!held.image,
			currentHasShot: !!current.image,
		};
	}
	return view;
}

async function setCardRecordShot(fromQuestionId, targetId, image, imageView) {
	await chrome.storage.session.set({ [CARD_RECORD_SHOT_KEY]: { fromQuestionId, targetId, image, imageView: imageView || '' } });
}

async function clearCardRecordShot() {
	await chrome.storage.session.remove(CARD_RECORD_SHOT_KEY);
	return { ok: true };
}

// A screenshot for the chosen check, held until the save. Area capture
// moves focus to the page, which is said before it starts.
async function handleCardRecordCapture(message) {
	const area = !!(message && message.area);
	const fromQuestionId = String((message && message.fromQuestionId) || '');
	const targetId = String((message && message.targetId) || '');
	if (area) {
		notifyGuidedCommand({ ok: true, action: 'capture-area', force: true, text: CARD_AREA_CAPTURE_INSTRUCTION });
	}
	const shot = await guidedCaptureEvidence({ area, detached: true });
	if (!shot || !shot.ok) {
		if (!(shot && shot.cancelled)) notifyGuidedCommand({ ok: false, force: true, error: (shot && shot.error) || ScannerContent.text('error.captureEvidence') });
		return { ok: false, cancelled: !!(shot && shot.cancelled), error: (shot && shot.error) || '' };
	}
	await setCardRecordShot(fromQuestionId, targetId, shot.image, shot.imageView);
	notifyGuidedCommand({ ok: true, action: 'capture', force: true, text: ScannerContent.text('guided.record.shotReady') });
	return { ok: true };
}

// The current check's own screenshot, used for the chosen check too.
async function handleCardRecordUseCurrent(message) {
	const fromQuestionId = String((message && message.fromQuestionId) || '');
	const targetId = String((message && message.targetId) || '');
	const session = await getSession();
	const current = session.guided.answers[fromQuestionId] || {};
	if (!current.image) {
		notifyGuidedCommand({ ok: false, force: true, error: ScannerContent.text('guided.record.noCurrentShot') });
		return { ok: false };
	}
	await setCardRecordShot(fromQuestionId, targetId, String(current.image), String(current.imageView || ''));
	notifyGuidedCommand({ ok: true, action: 'capture', force: true, text: ScannerContent.text('guided.record.shotReady') });
	return { ok: true };
}

/* Save the record. The page tag is this page, added to or taken from the
   pages the chosen check already holds, and only while its answer fails;
   the screenshot is the one held for this check, if any. The walkthrough
   stays on the current check, and the status line says where the record
   went and where the auditor is. */
async function handleCardRecordSave(message) {
	// The tab and the held screenshot are read before the session, so no
	// await sits between the session read and its write-back.
	const tab = await activePageTab();
	const pageUrl = tab && await tabUrlIsWorkable(tab.url) ? pageKeyFor(tab.url) : '';
	const held = (await chrome.storage.session.get(CARD_RECORD_SHOT_KEY))[CARD_RECORD_SHOT_KEY] || null;
	const session = await getSession();
	const msg = message || {};
	const fromQuestionId = String(msg.fromQuestionId || '');
	const targetId = String(msg.targetId || '');
	const step = cardRecordStep(session);
	if (!step || step.questionId !== fromQuestionId) {
		notifyGuidedCommand({ ok: false, force: true, error: cardRecordMovedOn() });
		return { ok: false, error: cardRecordMovedOn() };
	}
	const entry = ScannerGuided.questionById(targetId);
	const answer = String(msg.answer || '');
	let pages = [];
	if (entry && answer === entry.config.failOn) {
		const existing = session.guided.answers[targetId];
		pages = existing && Array.isArray(existing.pages) ? existing.pages.slice() : [];
		if (pageUrl && typeof msg.tagPage === 'boolean') {
			pages = pages.filter(page => page !== pageUrl);
			if (msg.tagPage) pages.push(pageUrl);
		}
	}
	const heldShot = held && held.fromQuestionId === fromQuestionId && held.targetId === targetId;
	const image = heldShot ? String(held.image || '') : '';
	const result = ScannerGuided.recordForCheck(session, targetId, {
		answer,
		followUpAnswer: String(msg.followUpAnswer || ''),
		reportText: String(msg.wording || ''),
		pages,
		image,
		imageView: heldShot ? String(held.imageView || '') : '',
	}, { fromQuestionId });
	if (!result.ok) {
		notifyGuidedCommand({ ok: false, force: true, error: result.error });
		return { ok: false, error: result.error };
	}
	await setSession(session);
	await updateGuidedBadge(session);
	await clearCardRecordShot();
	const text = ScannerContent.text('guided.record.saved', { check: result.shortName, current: result.fromShortName });
	notifyGuidedCommand({ ok: true, action: 'record', force: true, undoable: true, text });
	return { ok: true, text };
}

// What the card says before an area capture starts: the selection takes
// focus on the page, so the consequence comes first.
const CARD_AREA_CAPTURE_INSTRUCTION = 'Focus moves to the page to choose the area. Drag a rectangle, or move the box with the arrow keys and resize with Shift. Press Enter to capture, Escape to cancel. Capture evidence still takes the whole visible page with no overlay.';

async function handleCardVerb(verb, message, senderTab) {
	if (verb === 'next') {
		await handleGuidedNextUnanswered();
		return { ok: true };
	}
	if (verb === 'repeat-instruction') return handleGuidedRepeatInstruction().then(() => ({ ok: true }));
	if (verb === 'turn-off-card' && senderTab) return handleCardTurnOff();
	if (verb === 'shrink-card') return handleCardCollapse(true);
	if (verb === 'expand-card') return handleCardCollapse(false);
	if (WALKER_VERBS.includes(verb)) {
		return handleWalkerVerb(verb);
	}
	if (verb === 'resolve-check') return handleCardResolveCheck(message, senderTab);
	if (verb === 'resolve-rest') return handleCardResolveRest(message, senderTab);
	if (verb === 'save-check-note') return handleCardSaveCheckNote(message, senderTab);
	if (verb === 'undo-rest') return handleCardUndoRest();
	if (verb === 'manual-check-show') return handleCardManualCheckShow(message);
	if (verb === 'save-wording') return handleCardSaveWording(message && message.wording);
	if (verb === 'save-reason') return handleCardSaveReason(message);
	if (verb === 'save-combination') return handleCardSaveCombination(message);
	if (verb === 'undo') return handleCardUndo();
	if (verb === 'record-targets') return handleCardRecordTargets(message);
	if (verb === 'record-capture') return handleCardRecordCapture(message);
	if (verb === 'record-use-current') return handleCardRecordUseCurrent(message);
	if (verb === 'record-shot-remove' || verb === 'record-close') return clearCardRecordShot();
	if (verb === 'record-save') return handleCardRecordSave(message);
	if (verb === 'next-page') return handleCardNextPage();
	if (verb === 'tag-this-page') return handleCardTagThisPage();
	if (verb === 'untag-this-page') return handleCardUntagThisPage();
	if (verb === 'quick-na') return handleCardQuickNa();
	if (verb === 'continue-step') return handleCardContinue();
	if (verb === 'capture-evidence') {
		notifyGuidedCommand(await guidedCaptureEvidence());
		return { ok: true };
	}
	if (verb === 'capture-area') {
		// The selection overlay takes focus on the page, so the consequence
		// must be stated BEFORE the mode starts — the panel
		// path announces the same instruction first. Drag and keyboard both
		// work; the full-page capture stays the overlay-free route.
		notifyGuidedCommand({
			ok: true,
			action: 'capture-area',
			force: true,
			text: CARD_AREA_CAPTURE_INSTRUCTION,
		});
		notifyGuidedCommand(await guidedCaptureEvidence({ area: true }));
		return { ok: true };
	}
	if (verb === 'toggle-recording') {
		// Stopping from the card sends the auditor back to the panel, where
		// the recorded stops are reviewed. The card reports the recorder state
		// on the message so a stop is recognised HERE, with no await ahead of
		// it: the click's forwarded user gesture only survives while
		// chrome.sidePanel.open is reached on the synchronous stack (see
		// openSidePanelNow). The recorder work waits until the opener is away.
		// If Chrome still refuses, say where the panel lives, exactly as the
		// open-panel verb does.
		const opening = message && message.recordingActive
			? openSidePanelNow(senderTab && Number.isInteger(senderTab.id)
				? { tabId: senderTab.id }
				: { windowId: chrome.windows.WINDOW_ID_CURRENT })
			: null;
		if (opening) {
			try {
				await opening;
			} catch (err) {
				notifyGuidedCommand({ ok: true, action: 'open-panel', text: 'Open the panel from the Auditpad Scanner toolbar icon.', force: true });
			}
		}
		await handleGuidedToggleRecording();
		return { ok: true };
	}
	if (verb === 'reflow320-next') {
		// Advancing only moves the card on to the next by-eye check — nothing
		// is answered and nothing is recorded.
		const response = await stepReflow320View(true);
		const state = response.state;
		notifyGuidedCommand({
			ok: true,
			action: 'reflow320-next',
			force: true,
			text: state
				? `Check ${state.stepIndex + 1} of ${state.stepCount}. ${state.step.prompt}`
				: 'The 320 px view is closed.',
		});
		return { ok: true };
	}
	if (verb === 'reflow320-log') {
		// The finding form lives in the panel, so say where it is and open
		// the panel from the same click the auditor already made.
		notifyGuidedCommand({ ok: true, action: 'reflow320-log', force: true, text: 'Open the panel to log it.' });
		try {
			await openSidePanelNow(senderTab && Number.isInteger(senderTab.id)
				? { tabId: senderTab.id }
				: { windowId: chrome.windows.WINDOW_ID_CURRENT });
		} catch (err) {
			notifyGuidedCommand({ ok: true, action: 'reflow320-log', force: true, text: 'Open the panel from the Auditpad Scanner toolbar icon to log it.' });
		}
		return { ok: true };
	}
	if (verb === 'open-panel') {
		// The milestone card's single affordance. The click in
		// the card carries the user gesture through the runtime message; the
		// card's sender tab IS the page tab, and open() is reached with no
		// await before it so the gesture survives. If Chrome still refuses,
		// say where the panel lives instead of failing silently.
		try {
			await openSidePanelNow(senderTab && Number.isInteger(senderTab.id)
				? { tabId: senderTab.id }
				: { windowId: chrome.windows.WINDOW_ID_CURRENT });
			return { ok: true };
		} catch (err) {
			notifyGuidedCommand({ ok: true, action: 'open-panel', text: 'Open the panel from the Auditpad Scanner toolbar icon.', force: true });
			return { ok: true };
		}
	}
	if (verb === 'move-card') {
		// The card cycled its own corner (position is card-local
		// state); the worker owns the one status live region, so it speaks the
		// new position through card:announce. Forced — an explicit action must
		// always answer, even in quiet mode.
		const position = message && typeof message.position === 'string' ? message.position.trim() : '';
		if (position) notifyGuidedCommand({ ok: true, action: 'move-card', text: `Card moved to the ${position}.`, force: true });
		return { ok: true };
	}
	// Answer verbs (yes/no/na from the card's buttons and 1/2/3 keys) run
	// the same path as the global answer commands, so the outcome — or the
	// refusal — is announced through the card's status region exactly as a
	// Ctrl+Shift answer would be. The card discards message responses, so
	// announcing is the only feedback a panel-closed auditor gets.
	await handleGuidedAnswerCommand(verb);
	return { ok: true };
}

// ---- Toolbar badge progress ----
// The badge shows walkthrough progress as a percentage (four characters is
// all Chrome gives us); the tooltip carries the real numbers and the current
// step. Cleared while no guided answers exist so ordinary scanning keeps a
// clean icon.

async function updateGuidedBadge(session) {
	if (!chrome.action || !chrome.action.setBadgeText) return;
	// AT-safe mode owns the badge while it is on — it must be loudly
	// visible that the Scanner is deliberately hands-off.
	if (session.guided && session.guided.atSafe) {
		if (addPageBadgeTimer) {
			clearTimeout(addPageBadgeTimer);
			addPageBadgeTimer = null;
		}
		// The suite's fail fill and signature teal (--fail-fill and
		// --signature in style.css), both measured under white text (7.42:1
		// and 6.67:1). The toolbar badge takes a colour string, so these
		// cannot be custom properties.
		await chrome.action.setBadgeBackgroundColor({ color: '#af0011' });
		if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
		await chrome.action.setBadgeText({ text: 'AT' });
		await chrome.action.setTitle({ title: 'Auditpad Scanner – AT-safe mode is on: the Scanner will not touch the page while assistive-technology testing is under way.' });
		return;
	}
	// The add-page key's outcome holds the badge until its timer ends, so the
	// session write that added the page does not replace it at once.
	if (addPageBadgeTimer) return;
	const progress = ScannerGuided.guidedProgress(session);
	if (!progress.answered) {
		await chrome.action.setBadgeText({ text: '' });
		await chrome.action.setTitle({ title: 'Auditpad Scanner' });
		return;
	}
	const percent = Math.min(100, Math.round((progress.answered / Math.max(1, progress.total)) * 100));
	const plan = ScannerGuided.buildGuidedPlan(session);
	const step = plan[ScannerGuided.clampPlanIndex(session.guided.planIndex, plan)];
	await chrome.action.setBadgeBackgroundColor({ color: '#00676a' });
	if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
	await chrome.action.setBadgeText({ text: `${percent}%` });
	await chrome.action.setTitle({
		title: `Auditpad Scanner – guided audit: ${progress.answered} of ${progress.total} checks answered. Current step: ${ScannerGuided.planStepLabel(step)}`,
	});
}

// Keep the badge live from EVERY session write — the panel writes storage
// directly (it does not message the worker), so storage.onChanged is the one
// signal that covers both sides.
chrome.storage.onChanged.addListener((changes, area) => {
	// The practice session is written to the in-memory area; everything else
	// this listener follows is in extension storage.
	if (area !== 'local' && area !== ScannerTutorial.sessionAreaFor(ScannerTutorial.SCRATCH_SESSION_KEY)) return;
	if (area === 'local') followLocalChanges(changes);
	if (area === ScannerTutorial.sessionAreaFor(ScannerTutorial.SCRATCH_SESSION_KEY)
		&& changes.tutorialRecording
		&& ScannerSamplePlan.recordingJustStarted(changes.tutorialRecording.oldValue, changes.tutorialRecording.newValue)) {
		seedRecordingStartPage().catch(() => { /* best effort */ });
	}
	/* This listener is synchronous, so it cannot read the position itself, and
	   a worker woken by this very event can still hold a cold cache — the
	   prime at worker start is a promise that may not have settled. While it
	   is cold, follow whichever session key actually changed rather than
	   assuming the audit's: only a running tutorial writes the scratch key, so
	   a tutorial's badge and card updates are never dropped on the first event
	   after a wake. A key counts only in the area it lives in. */
	const followed = tutorialActiveCache === null
		? [ScannerTutorial.SCRATCH_SESSION_KEY, ScannerTutorial.AUDIT_SESSION_KEY]
		: [ScannerTutorial.sessionKeyFor(tutorialActiveCache)];
	const followedKey = followed.find(key => changes[key] && ScannerTutorial.sessionAreaFor(key) === area);
	const sessionChange = followedKey ? changes[followedKey] : null;
	if (!sessionChange) return;
	const incoming = sessionChange.newValue;
	const session = incoming && typeof incoming === 'object' ? incoming : { guided: null };
	session.guided = ScannerGuided.normaliseGuided(session.guided);
	// AT-safe removes every card at once; it reads no plan.
	if (atSafeTurnedOn(sessionChange.oldValue, session)) hideCardEverywhere(true).catch(() => { /* best effort */ });
	// The badge, the card and the walker all read the plan, so they wait
	// for this session's question set; a failed read keeps the last one.
	readImportedPackDocuments().then(imported => composePackSources(session, imported)).catch(() => { /* best effort */ }).then(() => {
		updateGuidedBadge(session).catch(() => { /* best effort */ });
		// The on-page card renders the same state — keep it in step too.
		updateCard(session).catch(() => { /* best effort */ });
		maybeAutoAdvanceOnStepChange(sessionChange.oldValue, session).catch(() => { /* best effort */ });
	});
});

function followLocalChanges(changes) {
	// The action-click behaviour follows the panel's open-in-a-window
	// setting the moment it changes, and a card style/focus-follows change
	// re-renders a showing card.
	if (changes.panelSettings) {
		const { oldValue, newValue } = changes.panelSettings;
		openInWindowCache = !!(newValue || {}).openInWindow;
		syncActionClickBehaviour().catch(() => { /* best effort */ });
		if (newValue?.experimentalPageCard === true) {
			getSession().then(updateCard).catch(() => { /* best effort */ });
		} else if (oldValue?.experimentalPageCard === true || (newValue?.experimentalPageCard === false && oldValue?.experimentalPageCard !== false)) {
			hideCardEverywhere(false, true).catch(() => { /* best effort */ });
		}
		if (annotationSettingsChanged(changes.panelSettings.oldValue, changes.panelSettings.newValue)) {
			broadcastAnnotationStyle(changes.panelSettings.newValue).catch(() => { /* best effort */ });
		}
		const before = ScannerKeyboard.recordingStopKey(changes.panelSettings.oldValue);
		const key = ScannerKeyboard.recordingStopKey(changes.panelSettings.newValue);
		if (key !== before) broadcastHelperPreferences({ type: 'helper:recorder-key', key }).catch(() => {});
	}
	// The card follows the panel's theme, so a theme change re-renders a
	// showing card straight away rather than waiting for the next session
	// write.
	if (changes.theme) {
		getSession().then(updateCard).catch(() => { /* best effort */ });
	}
	// A pack loaded, replaced or removed in the panel's settings changes the
	// question set with no session write, so the badge and a showing card
	// follow it here.
	if (changes.questionPack || changes[ScannerOrganisationPack.STORAGE_KEY]) {
		getSession().then(session => Promise.all([updateGuidedBadge(session), updateCard(session)])).catch(() => { /* best effort */ });
	}
	// Recording just started: the current page joins the candidates too.
	if (changes.recording && ScannerSamplePlan.recordingJustStarted(changes.recording.oldValue, changes.recording.newValue)) {
		seedRecordingStartPage().catch(() => { /* best effort */ });
	}
	// The tutorial's position decides which key the badge and the card follow.
	// It settles before the session change below is read, so a start or a
	// leave switches the worker over in the same event.
	if (changes.tutorialState) {
		tutorialActiveCache = !!(changes.tutorialState.newValue && changes.tutorialState.newValue.active);
	}
}

function annotationSettingsChanged(before, after) {
	const a = before || {};
	const b = after || {};
	return JSON.stringify([a.annotationStyle, a.annotationCard]) !== JSON.stringify([b.annotationStyle, b.annotationCard]);
}

/* Every frame of every tab hears a changed annotation style, so a staged
   overlay and the helper marks redraw in it wherever they are. A tab with
   no script of ours refuses the message, which costs nothing. */
async function broadcastAnnotationStyle(settings) {
	const source = settings || {};
	await broadcastHelperPreferences({
		type: 'scanner:annotation-style',
		settings: { annotationStyle: source.annotationStyle, annotationCard: source.annotationCard },
	});
}

async function broadcastHelperPreferences(message) {
	const tabs = await chrome.tabs.query({});
	await Promise.all(tabs.filter(tab => Number.isInteger(tab.id))
		.map(tab => chrome.tabs.sendMessage(tab.id, message).catch(() => null)));
}

/* Focus-follows on arrival (settings-gated): when the walkthrough
   moves to a new check while the on-page card is showing, move the walker
   to the check's first detected instance — with focus where the element
   naturally takes it. Only on a real planIndex change, never during
   AT-safe or quiet sessions (an automatic move must not push forced
   announcements through the quiet gate), and only under the explicit
   cardFocusElements setting. */
async function maybeAutoAdvanceOnStepChange(oldSession, newSession) {
	if (!oldSession || !oldSession.guided || !newSession || !newSession.guided) return;
	const oldIdx = oldSession.guided.planIndex;
	const newIdx = newSession.guided.planIndex;
	if (oldIdx === newIdx) return;
	if (newSession.guided.atSafe || ScannerGuided.quietMode(newSession.guided)) return;
	if (!(await cardFocusFollows())) return;
	if (!(await getCardTabId())) return;
	const plan = ScannerGuided.buildGuidedPlan(newSession);
	const step = plan[ScannerGuided.clampPlanIndex(newIdx, plan)];
	if (!step || ScannerGuided.stepType(step) !== 'check') return;
	if (!ScannerGuided.walkerTypesForQuestion(step.questionId).length) return;
	await handleWalkerVerb('walker-advance');
}

// Restore the badge when the worker (re)starts — service workers sleep and
// wake constantly, and the badge must survive that.
getSession().then(updateGuidedBadge).catch(() => { /* best effort */ });

// ---- Sitemap suggestion ----

/* One sitemap file for ScannerSamplePlan.discoverSitemapCandidates: at
   most `maxBytes` of the body, the rest left unread so a huge or endless
   response cannot fill the worker's memory, and an abort after
   `timeoutMs`. Resolves `{ ok, status, bytes, cut }`; rejects on a
   network failure or the timeout. */
async function fetchSitemapFile(url, { maxBytes, timeoutMs }) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(url, { signal: controller.signal });
		if (!response.ok) return { ok: false, status: response.status, bytes: new Uint8Array(0), cut: false };
		const chunks = [];
		let total = 0;
		let cut = false;
		if (response.body) {
			const reader = response.body.getReader();
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				if (total + value.length > maxBytes) {
					chunks.push(value.subarray(0, maxBytes - total));
					total = maxBytes;
					cut = true;
					reader.cancel().catch(() => {});
					break;
				}
				chunks.push(value);
				total += value.length;
			}
		}
		const bytes = new Uint8Array(total);
		let offset = 0;
		chunks.forEach(chunk => { bytes.set(chunk, offset); offset += chunk.length; });
		return { ok: true, status: response.status, bytes, cut };
	} finally {
		clearTimeout(timer);
	}
}

/* Discover candidate pages from the current tab's site, or from a sitemap
   address given by hand: robots.txt's Sitemap: lines first, falling back
   to /sitemap.xml. ScannerSamplePlan.discoverSitemapCandidates does the
   reading and choosing; this keeps the tab lookup, the requests and the
   stored state. Every result names its `outcome`; only an unreadable tab
   throws. */
async function discoverSitemap(givenSitemapUrl) {
	const tab = await activeScannableTab();
	let origin;
	try {
		origin = new URL(tab.url).origin;
	} catch (err) {
		throw codedError('sitemap-origin', ScannerContent.text('error.sitemapOrigin'), err);
	}
	const sitemapTarget = await sitemapStorageTarget();
	await sitemapTarget.store.set({ [sitemapTarget.key]: { phase: 'discovering', origin, owner: WORKER_RUN_ID } });
	const session = await getSession();
	const found = await ScannerSamplePlan.discoverSitemapCandidates({
		origin,
		robotsUrl: `${origin}/robots.txt`,
		fallbackUrl: `${origin}/sitemap.xml`,
		sitemapUrl: givenSitemapUrl,
		plan: session.samplePlan,
		fetchFile: fetchSitemapFile,
	});
	const facts = {
		origin,
		outcome: found.outcome,
		sitemapUrl: found.sitemapUrl,
		unreadableUrl: found.unreadableUrl,
		listedCount: found.listedCount,
		otherHostCount: found.otherHostCount,
		alreadyInSampleCount: found.alreadyInSampleCount,
		consideredCount: found.consideredCount,
		limitsHit: found.limitsHit,
		truncated: found.truncated,
	};

	// The panel words each outcome from these facts.
	if (found.outcome !== ScannerSamplePlan.SITEMAP_OUTCOMES.PAGES_FOUND) {
		await sitemapTarget.store.set({ [sitemapTarget.key]: Object.assign({ phase: 'error' }, facts) });
		return Object.assign({ ok: false }, facts);
	}

	if (found.truncated) console.log(`Scanner sitemap suggestion: ${found.candidates.length} of ${found.consideredCount} listed pages offered for ${origin}; limits reached: ${found.limitsHit.join(', ') || 'none'}.`);
	await sitemapTarget.store.set({
		[sitemapTarget.key]: Object.assign({ phase: 'discovered', candidates: found.candidates.map(url => ({ url })) }, facts),
	});
	return Object.assign({ ok: true, count: found.candidates.length }, facts);
}

/* ---- AI second opinions (catalogue F17 to F21, F26, F27, F30 to F33) ----

   Every call is made from here. The panel could not make them: a
   user-typed endpoint answers a side-panel fetch with a cross-origin
   refusal, while the worker's `<all_urls>` host permission covers it.

   Nothing in this block runs on its own. There is no post-scan hook and no
   timer: each route answers one explicit action the auditor took, and a
   refusal is a plain answer rather than a thrown scan error. Results are
   advisory in both directions — F17's verdicts never reach the session at
   all, and F18 to F21, F29 and F34 arrive as untagged pseudo-rules, which
   shared/normalise.js marks advisory and shared/export.js can never turn
   into a finding. The evaluators that annotate existing surfaces (F22 to
   F24, F26 to F28, F30 to F33) detect nothing and emit no rule: their
   answers go straight back to the panel. Three answers can reach a stored
   value, each by the auditor's own action — F32's accepted insert, F33's
   overtypable suggestion, and F25's Add to sample, which the panel runs
   through its own add-page route on a click.

   AT-safe mode is not carved out. Every route that reads the page goes
   through ensureContentScript like every other page-touching path, so
   assertPageTouchAllowed refuses them while an assistive-technology session
   is under way; the routes that read only stored evidence — the heading
   outline, the consistency flags, the sample coverage and the AT stage's
   own control census among them — keep working, as the global answer
   commands do. */

async function aiClientFor(featureId) {
	const stored = await chrome.storage.local.get('aiConfig');
	const preferences = (stored && stored.aiConfig && typeof stored.aiConfig === 'object') ? stored.aiConfig : {};
	// The key for this browser session lives in chrome.storage.session; a
	// copy sits in aiConfig only while the auditor's remember option is ticked.
	const sessionKey = await ScannerAiSession.readKey();
	// The organisation's AI settings, read on every call so a change applies
	// to the next request: managed policy where it sets any, else the signed
	// pack in use, through the reader the panel decides what it shows with.
	const held = await chrome.storage.local.get(ScannerOrganisationPack.STORAGE_KEY);
	const { state: organisation } = await ScannerOrganisationPack.aiSettingsInForce(ScannerAiScanner, chrome.storage, held && held[ScannerOrganisationPack.STORAGE_KEY]);
	const config = FettleAi.resolveConfig({
		preferences,
		// The key goes only to the origin it was entered for, which the panel
		// records beside the settings when the key is saved.
		sessionConfig: { apiKey: sessionKey || String(preferences.apiKey || ''), keyOrigin: String(preferences.keyOrigin || ''), source: 'settings' },
		organisation: organisation.ok ? organisation.document : null,
	});
	if (!FettleAi.featureEnabled(config, featureId)) return { config, client: null, style: null, prompts: null };
	// The models on offer for this service: the list an imported settings
	// file named for it, else the list the service last gave the panel.
	const listed = await chrome.storage.local.get('aiModels');
	return {
		config,
		// The report-text drafts are written in the style imported in
		// Settings, else the organisation's, else the neutral one.
		style: ScannerAiScanner.writingStyleFor(preferences, organisation.ok ? organisation.document : null).style,
		// The task text each styled draft is asked under: Auditpad's, the
		// organisation's override or the auditor's own edit.
		prompts: ScannerAiScanner.promptSourcesFor(organisation, preferences),
		client: FettleAi.createClient({
			baseUrl: config.baseUrl,
			apiKey: config.apiKey,
			model: config.model,
			// The model for features that send images where no feature
			// choice names one; empty falls back to the Text model.
			visionModel: config.visionModel,
			// A feature's own choice of model, where the auditor made one. It
			// is used only while the list on offer still holds it, or where
			// the auditor typed its name by hand; otherwise the request goes
			// to the model set in the Text model field.
			models: ScannerAiScanner.offeredModelsFor(preferences, listed && listed.aiModels, config.baseUrl),
			featureModels: config.featureModels,
			contextOptions: config.contextOptions,
			// The routing restriction the auditor's settings ask for, on the
			// services that honour it. The preference is read from the stored
			// settings rather than the resolved config: the client knows no
			// provider names and the resolver carries no routing fields.
			extraBody: ScannerAiScanner.providerPreferencesFor({
				baseUrl: config.baseUrl,
				zeroDataRetention: preferences.zeroDataRetention,
			}),
		}),
	};
}

// The page half, on request only. Refuses politely under AT-safe mode
// rather than throwing a scan error at the panel.
async function aiPageContextFor(tab) {
	try {
		await ensureContentScript(tab.id);
	} catch (err) {
		return { ok: false, reason: 'at-safe', detail: String(err && err.message || err) };
	}
	const response = await sendToTab(tab.id, { type: 'scanner:ai-page-context' });
	if (!response || !response.ok) return { ok: false, reason: 'no-evidence' };
	return response;
}

/* One advisory pseudo-rule into the needs-review queue, by the same route a
   detected one takes: normalised as an axe "incomplete" result so it gains
   the review guidance, the mapped checklist questions and the resolution
   carry-over every other manual check has.

   An earlier unresolved run of the same rule on the same page is replaced —
   the second opinion is about the page as it is now. A run the auditor has
   already resolved is left exactly where it is. */
async function applyAiAdvisoryRule(rule, pageKey, pageTitle, ruleId, pinnedKey, since) {
	const targetRuleId = (rule && rule.id) || ruleId || '';
	if (!targetRuleId) return 0;
	const session = await getSession(pinnedKey, since);
	const context = {
		pageUrl: pageKey,
		pageTitle: pageTitle || '',
		browser: session.browser || browserInfo(),
		descriptions: ScannerDescriptions.DESCRIPTIONS,
		recommendations: ScannerRecommendations.RECOMMENDATIONS,
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: ScannerAxeRules.DEMOTED_RULE_IDS,
		capturedAt: new Date().toISOString(),
	};
	const next = rule
		? ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, context).needsReview
		: [];
	const fresh = await getSession(pinnedKey || (typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined), session);
	fresh.browser = fresh.browser || context.browser;
	const page = (fresh.pages || {})[pageKey];
	const sourcePageId = page && page.sourcePageId ? page.sourcePageId : '';
	next.forEach(finding => { if (sourcePageId) finding.sourcePageId = sourcePageId; });
	const previous = (fresh.findings || []).filter(finding => finding.ruleId === targetRuleId
		&& finding.pageUrl === pageKey && !finding.stateLabel && !finding.source);
	const decided = previous.filter(finding => !!(finding.resolution && finding.resolution.outcome));
	let kept;
	if (!next.length) kept = decided;
	else if (sourcePageId) kept = ScannerScanReconcile.reconcileRescan(previous, next, pageKey, '').findings;
	else kept = decided.length ? decided : next;
	fresh.findings = (fresh.findings || []).filter(finding => !previous.includes(finding)).concat(kept);
	await setSession(fresh);
	return next.length;
}

/* A page inspector's review items for one page. The rule is the untagged
   advisory rule ScannerHelpers.helperAdvisoryRule built, or null when
   nothing is flagged now. The open items the inspector wrote for this page
   before are replaced; a decision the auditor already took carries over
   occurrence by occurrence, through the same matching a rescan uses, and
   survives on its own when nothing is flagged any more. */
async function applyHelperAdvisoryRule(ruleId, rule, pageKey, pageTitle, pinnedKey, since) {
	const session = await getSession(pinnedKey, since);
	const context = {
		pageUrl: pageKey,
		pageTitle: pageTitle || '',
		browser: session.browser || browserInfo(),
		descriptions: ScannerDescriptions.DESCRIPTIONS,
		recommendations: ScannerRecommendations.RECOMMENDATIONS,
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: ScannerAxeRules.DEMOTED_RULE_IDS,
		capturedAt: new Date().toISOString(),
	};
	const next = rule
		? ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, context).needsReview
		: [];
	const fresh = await getSession(pinnedKey || (typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined), session);
	fresh.browser = fresh.browser || context.browser;
	const page = (fresh.pages || {})[pageKey];
	const sourcePageId = page && page.sourcePageId ? page.sourcePageId : '';
	next.forEach(finding => { if (sourcePageId) finding.sourcePageId = sourcePageId; });
	const previous = (fresh.findings || []).filter(finding => finding.ruleId === ruleId
		&& finding.pageUrl === pageKey && !finding.stateLabel && !finding.source);
	const decided = previous.filter(finding => !!(finding.resolution && finding.resolution.outcome));
	let kept;
	if (!next.length) kept = decided;
	else if (sourcePageId) kept = ScannerScanReconcile.reconcileRescan(previous, next, pageKey, '').findings;
	else kept = decided.length ? decided : next;
	fresh.findings = (fresh.findings || []).filter(finding => !previous.includes(finding)).concat(kept);
	await setSession(fresh);
	return next.length;
}

/* A page inspector's collect or probe command, run on the page in front of
   the auditor, with its evidence analysed and written into the review
   ledger. The panel gets the page's answer back with the analysis. */
async function helperInspect(helperId, command, extra) {
	const helper = ScannerHelpers.helperById(helperId);
	if (!helper || !helper.ledgerRule) throw codedError('tool-start', ScannerContent.text('error.helperStart'));
	const started = await getSession();
	const tab = await helperTab();
	const response = await helperRun(command, extra);
	if (!response || response.ok === false) return response || { ok: false };
	const analysis = ScannerHelpers.analyseHelperEvidence(helperId, response);
	const rule = ScannerHelpers.helperAdvisoryRule(helperId, analysis);
	const ledgerCount = await applyHelperAdvisoryRule(helper.ledgerRule, rule, pageKeyFor(tab.url), tab.title || '', typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
	// `inspection`, not `analysis`: the structure collect already answers
	// with its own heading analysis under that name.
	return Object.assign({}, response, { inspection: analysis, ledgerCount });
}

/* Multiple ways across the sample. With `collect`, the page in front of the
   auditor is read first and its ways kept on its page record; a page the
   session has not scanned has no record to keep them on, and says so. Every
   recorded page then gets its review items. */
async function multipleWaysReview(collect) {
	let added = null;
	if (collect) {
		const tab = await helperTab();
		const response = await helperRun('helper:ways-collect');
		const pageKey = pageKeyFor(tab.url);
		const session = await getSession();
		if (!response || response.ok === false) throw new Error('The page did not respond – reload it and try again.');
		if (session.pages && session.pages[pageKey]) {
			session.pages[pageKey].multipleWays = response.ways;
			await setSession(session);
			added = 'recorded';
		} else {
			added = 'not-scanned';
		}
	}
	const session = await getSession();
	const analysis = ScannerHelpers.analyseMultipleWays(session.pages || {});
	for (const item of analysis.items) {
		const rule = ScannerHelpers.helperAdvisoryRule('multipleWays', { items: [item] });
		const page = (session.pages || {})[item.pageKey] || {};
		await applyHelperAdvisoryRule('scanner-multiple-ways', rule, item.pageKey, page.title || '', typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
	}
	return { ok: true, analysis, page: added };
}

// The sample's page titles, from the consistency snapshot each scan already
// records. No page is read for this one.
function aiSampleTitles(session) {
	const pages = (session && session.pages) || {};
	return Object.keys(pages).map(key => {
		const page = pages[key] || {};
		const record = page.consistency || {};
		return { url: page.url || key, title: String(record.title || page.title || ''), h1: String(record.h1 || '') };
	}).filter(entry => entry.title);
}

/* ---- The evaluator gathers (catalogue F26, F27, F31, F32, F33) ----

   Every one of these reads evidence the session already holds. None reads
   the page, so none needs the content script and none is refused under
   AT-safe mode — the same standing the page-title pass has. */

// The queue items waiting for an outcome, oldest first, capped at the
// manifest's batch size so each judgement stays independent.
function aiTriageItems(session, findingIds) {
	const wanted = Array.isArray(findingIds) && findingIds.length ? new Set(findingIds.map(String)) : null;
	return (session.findings || [])
		.filter(finding => finding.status === 'needsReview'
			&& !ScannerFinding.resolutionOutcome(finding)
			&& (!wanted || wanted.has(String(finding.id))))
		.slice(0, ScannerAiScanner.TRIAGE_BATCH_CAP)
		.map(finding => ({
			id: String(finding.id),
			ruleId: String(finding.ruleId || ''),
			helpText: String(finding.axeHelp || finding.checkGuidance || ''),
			markupSnippet: String(((finding.occurrences || finding.elements || [])[0] || {}).html || ''),
		}));
}

// One finding's rule, its help text and up to five failing snippets.
function aiRecommendationSubject(finding) {
	return {
		ruleId: String(finding.ruleId || ''),
		helpText: String(finding.axeHelp || finding.checkGuidance || ''),
		snippets: (finding.occurrences || finding.elements || []).slice(0, 5).map(occurrence => String(occurrence.html || '')),
	};
}

// Every element type the session has detected across its scanned pages.
function aiSessionElementTypes(session) {
	const types = new Set();
	Object.keys((session && session.pages) || {}).forEach(key => {
		((session.pages[key] || {}).elementTypes || []).forEach(type => types.add(String(type)));
	});
	return Array.from(types);
}

// The check as the guided walkthrough holds it: its wording, its bundled tip
// and the page's detected element types.
function aiCheckQuestion(session, questionId) {
	const entry = ScannerGuided.questionById(questionId);
	if (!entry) return null;
	return {
		text: String(entry.config.text || ''),
		tip: String(entry.config.tip || ''),
		elementTypes: aiSessionElementTypes(session),
	};
}

/* One answered check, as F32 sends it. The evidence snippets are the markup
   of the scan results already mapped to this check — the answer itself holds
   an image, which never travels. */
function aiProseSubject(session, questionId) {
	const entry = ScannerGuided.questionById(questionId);
	if (!entry) return null;
	const guided = ScannerGuided.normaliseGuided(session.guided);
	const answer = guided.answers[questionId];
	if (!answer || !answer.answer) return null;
	const pages = (session.pages || {});
	const samplePageNames = (answer.pages || []).map(url => {
		const page = pages[url] || {};
		return String(page.title || url);
	});
	const elementSnippets = (session.findings || [])
		.filter(finding => Array.isArray(finding.workbenchQuestions) && finding.workbenchQuestions.includes(questionId))
		.flatMap(finding => (finding.occurrences || finding.elements || []).map(occurrence => String(occurrence.html || '')))
		.filter(Boolean)
		.slice(0, 5);
	/* Each check keeps one text field, its report wording, so the wording
	   the auditor typed is what the draft writes from. A draft may replace
	   any wording but an AI draft the auditor has not edited yet; accepting
	   it keeps the typed wording for the Workbench (ScannerGuided.
	   applyWordingDraft). */
	return {
		replaceable: ScannerGuided.wordingDraftReplaceable(answer),
		subject: {
			questionText: String(entry.config.text || ''),
			answerState: String(answer.answer || ''),
			auditorNote: ScannerGuided.draftAuditorNote(answer),
			samplePageNames,
			elementSnippets,
		},
	};
}

/* The wrong-check reading of one guided check: the check, its criteria,
   its report wording and the audit's other checks as ids, questions and
   criteria. Only wording that is the auditor's own or an AI draft is read;
   the template's wording for an answer is never sent. */
function aiWrongCheckSubject(session, questionId) {
	const entry = ScannerGuided.questionById(questionId);
	if (!entry || entry.parentId) return null;
	const guided = ScannerGuided.normaliseGuided(session.guided);
	const answer = guided.answers[questionId];
	if (!ScannerGuided.wordingIsTyped(answer)) return null;
	return {
		questionId,
		questionText: String(entry.config.text || ''),
		mappedCriteria: ScannerGuided.criteriaForQuestion(questionId),
		reportText: String(answer.reportText || '').trim(),
		candidates: ScannerGuided.recordTargetChecks(questionId),
	};
}

/* The Testing coach pass's reading of one guided check: the question, the
   answer as the coach reads it, the criteria the check maps to in the
   active question set, the report text, whether a screenshot is
   attached, and the descriptions of the automated findings logged against
   the check. Never the answer's note, the pages the answer names or any
   markup. A check need not be answered for the coach to read it. */
function aiCoachCheck(session, questionId) {
	const entry = ScannerGuided.questionById(questionId);
	if (!entry) return null;
	const guided = ScannerGuided.normaliseGuided(session.guided);
	const answer = guided.answers[questionId] || {};
	return {
		questionText: String(entry.config.text || ''),
		answerState: ScannerAiScanner.coachAnswerState(answer.answer, entry.config.failOn),
		mappedCriteria: ScannerGuided.criteriaForQuestion(questionId),
		reportText: String(answer.reportText || ''),
		screenshotPresent: !!answer.image,
		findingDescriptions: (session.findings || [])
			.filter(finding => Array.isArray(finding.workbenchQuestions) && finding.workbenchQuestions.includes(questionId))
			.map(finding => String(finding.description || ''))
			.filter(Boolean),
	};
}

/* F25's two halves, both from evidence the session and the panel's own
   storage already hold. The plan entries carry the page kinds
   ScannerSamplePlan already derives from their recorded facts, so the model
   is told what the sample covers rather than asked to guess it. The
   candidates are every page the crawl found that is not in the plan yet —
   the record-as-you-browse list and the sitemap suggestion together. */
async function aiCoverageSubject(session) {
	const plan = (session && session.samplePlan) || [];
	const facts = ScannerSamplePlan.existingCandidateFacts(plan, (session && session.pages) || {});
	const reviewed = ScannerSamplePlan.reviewCandidates(facts, { existing: [] });
	const planEntries = reviewed.items.map(item => ({
		name: String(item.name || item.url || ''),
		pageTypes: (item.targetIds || []).slice(),
	}));
	const [recTarget, mapTarget] = await Promise.all([recordingStorageTarget(), sitemapStorageTarget()]);
	let storedRec;
	let storedMap;
	if (recTarget.store === mapTarget.store) {
		const both = await recTarget.store.get([recTarget.key, mapTarget.key]);
		storedRec = both;
		storedMap = both;
	} else {
		[storedRec, storedMap] = await Promise.all([recTarget.store.get(recTarget.key), mapTarget.store.get(mapTarget.key)]);
	}
	const recorded = ((storedRec && storedRec[recTarget.key] && storedRec[recTarget.key].candidates) || []);
	const suggestion = (storedMap && storedMap[mapTarget.key]) || {};
	const crawled = Array.isArray(suggestion.all)
		? suggestion.all
		: [].concat(suggestion.keep || [], suggestion.repeatsOnly || [], suggestion.discard || [], suggestion.candidates || []);
	const seen = new Set();
	const candidates = [];
	recorded.concat(crawled).forEach(candidate => {
		const url = String((candidate && candidate.url) || '');
		if (!url) return;
		const key = ScannerSamplePlan.normalisePageUrl(url);
		if (seen.has(key)) return;
		// A page already in the sample is not a gap in it.
		if (ScannerSamplePlan.matchPlanEntry(plan, url)) return;
		seen.add(key);
		candidates.push({
			url,
			name: String(candidate.name || ''),
			path: aiPathOf(url),
			elementTypes: (candidate.elementTypes || []).slice(),
		});
	});
	return { planEntries, candidates };
}

// The path only. The host, the query and the fragment stay on the machine,
// exactly as F18's destination path does.
function aiPathOf(url) {
	const raw = String(url || '');
	try {
		return new URL(raw).pathname || '/';
	} catch (err) {
		const match = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*(\/[^?#]*)/.exec(raw);
		return match ? match[1] : '';
	}
}

/* An answered run also carries what was sent and what came back, so the
   panel can keep them with the auditor's rating of the result. Nothing is
   stored here, and nothing is attached while the auditor has feedback
   switched off. */
async function aiRun(message) {
	const feature = String((message && message.feature) || '');
	// The image reading keeps one exchange for each image it shows, and
	// hands them back itself.
	if (feature === ScannerAiScanner.FEATURES.ALT_TEXT_VISION) return aiVisionRun(message);
	const response = await aiRunFeature(message);
	const taken = ScannerAiScanner.takeLastCall(feature);
	const call = (response && response.exchange) || taken;
	const clean = response && typeof response === 'object' && 'exchange' in response
		? (({ exchange, ...rest }) => rest)(response)
		: response;
	if (!call || !response || response.ok !== true) return clean;
	const stored = await chrome.storage.local.get('aiConfig');
	if (stored && stored.aiConfig && stored.aiConfig.feedbackCapture === false) return clean;
	const provenance = call.provenance || {};
	return Object.assign({}, clean, {
		feedback: {
			input: call.context,
			output: call.output,
			promptVersion: provenance.promptVersion,
			model: provenance.model,
			style: provenance.style,
			mode: provenance.mode,
			repairs: call.repairs,
		},
	});
}

async function aiRunFeature(message) {
	const feature = String((message && message.feature) || '');
	const { config, client, style, prompts } = await aiClientFor(feature);
	if (!client) return { ok: false, reason: 'disabled' };

	if (feature === ScannerAiScanner.FEATURES.TAB_STOPS) {
		// The recording is ground truth and the panel holds it, so nothing is
		// read from the page and nothing is written to the session.
		return ScannerAiScanner.reviewTabStopFlags({ client, config, analysis: message.analysis });
	}

	if (feature === ScannerAiScanner.FEATURES.PAGE_TITLES) {
		const session = await getSession();
		const pages = aiSampleTitles(session);
		if (!pages.length) return { ok: false, reason: 'no-evidence' };
		const result = await ScannerAiScanner.reviewPageTitles({ client, config, pages });
		if (result.ok !== true) return result;
		const landing = pages[0];
		const added = await applyAiAdvisoryRule(result.rule, landing.url, landing.title, ScannerAiScanner.RULE_IDS.PAGE_TITLES, typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined, session);
		return { ok: true, added, askedCount: result.askedCount, exchange: result.exchange };
	}

	if (feature === ScannerAiScanner.FEATURES.NEEDS_REVIEW_TRIAGE) {
		const session = await getSession();
		const items = aiTriageItems(session, message.findingIds);
		if (!items.length) return { ok: false, reason: 'no-evidence' };
		// Panel memory only: the verdicts go back to the caller and nothing
		// here writes a session, a disposition or a resolution.
		return ScannerAiScanner.triageNeedsReview({ client, config, items });
	}

	if (feature === ScannerAiScanner.FEATURES.RECOMMENDATION_DRAFT) {
		const session = await getSession();
		const finding = (session.findings || []).find(entry => String(entry.id) === String(message.findingId));
		if (!finding) return { ok: false, reason: 'no-evidence' };
		// Curated text always wins: a rule the catalogue covers never reaches
		// a model at all.
		const curated = (ScannerRecommendations.RECOMMENDATIONS[finding.ruleId] || {}).action || '';
		return ScannerAiScanner.draftRecommendation({
			client,
			config,
			style,
			prompts,
			curatedRecommendation: curated,
			finding: aiRecommendationSubject(finding),
		});
	}

	if (feature === ScannerAiScanner.FEATURES.CODE_VIEW) {
		// The snippet is the one already rendered in the panel, so nothing is
		// read from the page for this.
		return ScannerAiScanner.readCodeView({
			client,
			config,
			markupSnippet: message.markupSnippet,
			questionText: message.questionText,
		});
	}

	if (feature === ScannerAiScanner.FEATURES.CHECK_GUIDANCE) {
		const session = await getSession();
		const question = aiCheckQuestion(session, String(message.questionId || ''));
		if (!question) return { ok: false, reason: 'no-evidence' };
		return ScannerAiScanner.suggestCheckGuidance({ client, config, question });
	}

	if (feature === ScannerAiScanner.FEATURES.TESTING_COACH) {
		const session = await getSession();
		const check = aiCoachCheck(session, String(message.questionId || ''));
		if (!check) return { ok: false, reason: 'no-evidence' };
		// Panel memory only: the notes go back to the caller and nothing here
		// writes a session, an answer or a finding.
		return ScannerAiScanner.coachCheck({
			client,
			config,
			check,
			passages: Array.isArray(message.passages) ? message.passages : null,
		});
	}

	if (feature === ScannerAiScanner.FEATURES.PROSE_DRAFT) {
		const session = await getSession();
		const gathered = aiProseSubject(session, String(message.questionId || ''));
		if (!gathered) return { ok: false, reason: 'no-evidence' };
		// Wording the auditor has written or edited is theirs.
		if (!gathered.replaceable) return { ok: false, reason: 'occupied' };
		return ScannerAiScanner.draftReportProse({ client, config, style, prompts, answer: gathered.subject });
	}

	/* Panel memory only: the suggestion names a check and goes back to the
	   caller with the wording it read, and nothing here moves the wording.
	   A reading asked for when the auditor leaves the field runs only with
	   its own consent, which Turn on all AI features never gives. */
	if (feature === ScannerAiScanner.FEATURES.WRONG_CHECK) {
		if (message.trigger === 'save') {
			const stored = await chrome.storage.local.get('aiConfig');
			if (!stored || !stored.aiConfig || stored.aiConfig.wrongCheckOnSave !== true) return { ok: false, reason: 'disabled' };
		}
		const questionId = String(message.questionId || '');
		const session = await getSession();
		const subject = aiWrongCheckSubject(session, questionId);
		if (!subject) return { ok: false, reason: 'no-evidence' };
		const result = await ScannerAiScanner.detectWrongCheck({ client, config, subject });
		if (result.ok !== true) return result;
		return Object.assign({}, result, { questionId, text: subject.reportText });
	}

	if (feature === ScannerAiScanner.FEATURES.PAGE_STATE_NAMING) {
		const state = message.state && typeof message.state === 'object' ? message.state : null;
		const named = state ? ScannerAiScanner.stateNamingSubject(state) : { dialogName: '', dialogRole: '' };
		const subject = {
			pageTitle: String(message.pageTitle || ''),
			pagePath: aiPathOf(message.pageUrl),
			dialogName: named.dialogName,
			dialogRole: state ? named.dialogRole : '',
		};
		return ScannerAiScanner.suggestPageName({ client, config, subject });
	}

	/* F22. The outline is the one the structure review step already collected
	   and is rendering; the panel holds it, so nothing is read from the page
	   and the deterministic flags on it are neither consulted nor changed. */
	if (feature === ScannerAiScanner.FEATURES.HEADING_OUTLINE) {
		const outline = Array.isArray(message.outline) ? message.outline : [];
		if (!outline.length) return { ok: false, reason: 'no-evidence' };
		return ScannerAiScanner.reviewHeadingOutline({
			client,
			config,
			outline,
			pageTitle: message.pageTitle,
		});
	}

	/* F24. The flags come from the same analyseConsistency call the review
	   step renders, over the same session pages, so a verdict's flag index
	   names the flag the auditor is looking at. Only the flags the review
	   shows are read; the page-title flags show on the page-title check.
	   Nothing here writes a flag, removes one, or goes near
	   guidedReviewLogFromConsistency. */
	if (feature === ScannerAiScanner.FEATURES.CONSISTENCY_FLAGS) {
		const session = await getSession();
		const pages = session.pages || {};
		const analysis = ScannerConsistency.analyseConsistency(pages);
		if (!ScannerGuided.consistencyReviewFlags(analysis).length) return { ok: false, reason: 'no-evidence' };
		return ScannerAiScanner.reviewConsistencyFlags({ client, config, analysis, pages });
	}

	// F25. Panel memory: the suggestions go back to the caller, and a page
	// joins the plan only when the auditor presses Add to sample.
	if (feature === ScannerAiScanner.FEATURES.SAMPLE_COVERAGE) {
		const session = await getSession();
		const subject = await aiCoverageSubject(session);
		if (!subject.planEntries.length && !subject.candidates.length) return { ok: false, reason: 'no-evidence' };
		return ScannerAiScanner.adviseSampleCoverage({
			client,
			config,
			plan: subject.planEntries,
			candidates: subject.candidates,
		});
	}

	/* F28. The census the AT stage collected before AT-safe mode went on. It
	   is panel-held preparation data, so this route reads no page — which is
	   what lets it answer while the screen reader drives. */
	if (feature === ScannerAiScanner.FEATURES.ACCESSIBLE_NAMES) {
		const controls = Array.isArray(message.controls) ? message.controls : [];
		if (!controls.length) return { ok: false, reason: 'no-evidence' };
		return ScannerAiScanner.reviewAccessibleNames({ client, config, controls });
	}

	// The page-reading features need the page in front of the auditor.
	// A tab the Scanner may not touch is a plain answer, not a scan error.
	const started = await getSession();
	let tab = null;
	try {
		tab = await activeScannableTab();
	} catch (err) {
		return { ok: false, reason: 'no-page' };
	}
	const page = await aiPageContextFor(tab);
	if (!page.ok) return page;
	const pageKey = pageKeyFor(tab.url);
	const pageTitle = tab.title || '';

	if (feature === ScannerAiScanner.FEATURES.LINK_TEXT) {
		const result = await ScannerAiScanner.reviewLinkText({ client, config, links: page.links });
		if (result.ok !== true) return result;
		const added = await applyAiAdvisoryRule(result.rule, pageKey, pageTitle, ScannerAiScanner.RULE_IDS.LINK_TEXT, typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
		return { ok: true, added, askedCount: result.askedCount, exchange: result.exchange };
	}

	if (feature === ScannerAiScanner.FEATURES.LANGUAGE_OF_PARTS) {
		const result = await ScannerAiScanner.reviewLanguageOfParts({
			client,
			config,
			declaredLanguage: page.declaredLanguage,
			runs: page.runs,
		});
		if (result.ok !== true) return result;
		const added = await applyAiAdvisoryRule(result.rule, pageKey, pageTitle, ScannerAiScanner.RULE_IDS.LANGUAGE_OF_PARTS, typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
		return { ok: true, added, askedCount: result.askedCount, exchange: result.exchange };
	}

	// F21 shares F20's gather: the same one read of the page carries the
	// declared language, the passages and the main-text sample.
	if (feature === ScannerAiScanner.FEATURES.PAGE_LANGUAGE) {
		const result = await ScannerAiScanner.reviewPageLanguage({
			client,
			config,
			declaredLanguage: page.declaredLanguage,
			mainTextSample: page.mainTextSample,
		});
		if (result.ok !== true) return result;
		const added = await applyAiAdvisoryRule(result.rule, pageKey, pageTitle, ScannerAiScanner.RULE_IDS.PAGE_LANGUAGE, typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
		return { ok: true, added, askedCount: result.askedCount, reading: result.reading || null, exchange: result.exchange };
	}

	/* F23. The messages showing on the page right now, gathered by the same
	   one read the other page features share. Panel memory: nothing here
	   answers an error check or writes a session value. */
	if (feature === ScannerAiScanner.FEATURES.ERROR_MESSAGES) {
		if (!(page.errorMessages || []).length) return { ok: false, reason: 'no-evidence' };
		return ScannerAiScanner.reviewErrorMessages({ client, config, messages: page.errorMessages });
	}

	// F29. An untagged advisory rule into the manual-checks queue, exactly as
	// F18 to F21 arrive.
	if (feature === ScannerAiScanner.FEATURES.SENSORY_INSTRUCTIONS) {
		const result = await ScannerAiScanner.reviewSensoryInstructions({
			client,
			config,
			sentences: page.sentences,
		});
		if (result.ok !== true) return result;
		const added = await applyAiAdvisoryRule(result.rule, pageKey, pageTitle, ScannerAiScanner.RULE_IDS.SENSORY_INSTRUCTIONS, typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
		return { ok: true, added, askedCount: result.askedCount, exchange: result.exchange };
	}

	// F34. The same untagged-advisory route again, over the tables' shape.
	if (feature === ScannerAiScanner.FEATURES.TABLE_SEMANTICS) {
		const result = await ScannerAiScanner.reviewTableSemantics({ client, config, tables: page.tables });
		if (result.ok !== true) return result;
		const added = await applyAiAdvisoryRule(result.rule, pageKey, pageTitle, ScannerAiScanner.RULE_IDS.TABLE_SEMANTICS, typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
		return { ok: true, added, askedCount: result.askedCount, exchange: result.exchange };
	}

	// The alt-text context check: the same untagged-advisory route, over the
	// words around each image. No image and no image address is gathered.
	if (feature === ScannerAiScanner.FEATURES.ALT_TEXT) {
		const result = await ScannerAiScanner.reviewAltText({ client, config, images: page.images, pageTitle, pageLanguage: page.declaredLanguage });
		if (result.ok !== true) return result;
		const added = await applyAiAdvisoryRule(result.rule, pageKey, pageTitle, ScannerAiScanner.RULE_IDS.ALT_TEXT, typeof stampedSessionKey === 'function' ? stampedSessionKey(started) : undefined, started);
		return { ok: true, added, askedCount: result.askedCount, exchange: result.exchange };
	}

	return { ok: false, reason: 'disabled' };
}

/* ---- The alt-text image reading ----

   One image a request, each with its own context, for the page in front of
   the auditor. The images an audit may send are capped: VISION_AUDIT_CAP by
   default, which the auditor may raise to VISION_AUDIT_CEILING in the
   feature's settings. The count is kept per audit, against the session's
   run identity, so a new audit starts with a fresh allowance. Progress
   goes to the panel as each image is read, and the panel can stop the run;
   an image already sent is still counted. The readings that show become
   one untagged advisory rule, and a decision the auditor already took on
   an image carries over occurrence by occurrence. */
const AI_VISION_USAGE_KEY = 'aiVisionUsage';
// The usage of this many audits is kept, the most recent first, so moving
// to the tutorial's practice audit and back leaves a real audit's count
// where it was.
const AI_VISION_USAGE_RUNS = 5;
let aiVisionController = null;

// This audit's usage: how many images it has sent, and which images on
// each page have been read, by selector. An audit with none reads as none.
async function aiVisionUsage(runId) {
	const stored = await chrome.storage.local.get(AI_VISION_USAGE_KEY);
	const runs = stored && stored[AI_VISION_USAGE_KEY] && Array.isArray(stored[AI_VISION_USAGE_KEY].runs) ? stored[AI_VISION_USAGE_KEY].runs : [];
	const usage = runs.find(item => item && item.runId === runId);
	if (!usage) return { runId, count: 0, read: {} };
	return {
		runId,
		count: Math.max(0, Number(usage.count) || 0),
		read: usage.read && typeof usage.read === 'object' ? usage.read : {},
	};
}

async function aiVisionRecord(usage) {
	const stored = await chrome.storage.local.get(AI_VISION_USAGE_KEY);
	const runs = stored && stored[AI_VISION_USAGE_KEY] && Array.isArray(stored[AI_VISION_USAGE_KEY].runs) ? stored[AI_VISION_USAGE_KEY].runs : [];
	const kept = [usage].concat(runs.filter(item => item && item.runId !== usage.runId)).slice(0, AI_VISION_USAGE_RUNS);
	await chrome.storage.local.set({ [AI_VISION_USAGE_KEY]: { runs: kept } });
}

// The image items already on this page from earlier runs and not yet
// decided, as nodes, so a later run adds to them rather than replacing them.
function aiVisionOpenNodes(session, pageKey) {
	const ruleId = ScannerAiScanner.RULE_IDS.ALT_TEXT_VISION;
	const nodes = [];
	(session.findings || []).forEach(finding => {
		if (finding.ruleId !== ruleId || finding.pageUrl !== pageKey || (finding.resolution && finding.resolution.outcome)) return;
		(finding.occurrences || []).forEach(occurrence => {
			nodes.push({ target: (occurrence.targetPath || [occurrence.target]).slice(), html: occurrence.html || '', failureSummary: occurrence.summary || '' });
		});
	});
	return nodes;
}

function aiVisionProgress(done, total, auto) {
	chrome.runtime.sendMessage({ type: 'scanner:ai-vision-progress', done, total, auto: auto === true }).catch(() => {});
}

// Whether the tab still shows the page a reading started on. Where it does
// not, the reading stops: an image cut from the tab now would belong to
// another page.
async function aiVisionStillOn(tabId, pageKey) {
	try {
		const current = await chrome.tabs.get(tabId);
		return !!current && pageKeyFor(current.url) === pageKey;
	} catch (err) {
		return false;
	}
}

// The images worth reading: big enough to send, not hidden from everyone,
// each different image once, with how often it appears on the page.
function aiVisionCandidates(images) {
	const counts = new Map();
	const keyOf = image => image.address || image.fileName || image.selector;
	(images || []).forEach(image => counts.set(keyOf(image), (counts.get(keyOf(image)) || 0) + 1));
	const seen = new Set();
	const out = [];
	(images || []).forEach(image => {
		const key = keyOf(image);
		if (seen.has(key)) return;
		seen.add(key);
		if (ScannerImageCapture.routeFor(image) === 'skip') return;
		out.push({ image, repeatCount: counts.get(key) || 1 });
	});
	return out;
}

// The image's pixels: the file first, then a cut from the tab at the
// image's own edges. Null where neither gives an image.
async function aiVisionPixels(tab, image, signal, fetchOnly) {
	const primitives = { fetch: (input, init) => fetch(input, init), createImageBitmap: blob => createImageBitmap(blob), OffscreenCanvas, signal };
	if (ScannerImageCapture.routeFor(image) === 'fetch') {
		const fetched = await ScannerImageCapture.copyFrom(image.address, primitives);
		if (fetched.ok) return { data: fetched.data, capture: 'fetched' };
		if (fetched.reason === 'aborted' || fetchOnly) return null;
	} else if (fetchOnly) {
		return null;
	}
	if (signal && signal.aborted) return null;
	/* A filter would change the pixels the model reads, and a font or weight
	   change moves the image, so the view and the display changes are off
	   before the image is located: the rectangle is read from the page the
	   shot shows. */
	const taken = await takePageTurn(() => withPageViewOff(tab.id, async () => {
		// Locating hides a staged overlay, which is the auditor's, and the
		// reveal afterwards brings it back whatever happened in between.
		let located = null;
		try {
			try { located = await sendToTab(tab.id, { type: 'scanner:ai-locate-image', selector: image.selector }); } catch (err) { located = null; }
			if (!located || !located.ok) return null;
			await clearScannerOverlays(tab.id, true);
			const shot = await throttledCapture(tab);
			return { located, cut: await cropCapture(shot, located.rect, located.dpr, located.viewport, 0) };
		} finally {
			await sendToTab(tab.id, { type: 'scanner:staged-reveal' }).catch(() => null);
		}
	}));
	if (!taken) return null;
	const { located, cut } = taken;
	const copied = await ScannerImageCapture.copyFrom(cut, primitives);
	if (!copied.ok) return null;
	return { data: copied.data, capture: located.partial ? 'partial' : 'tab' };
}

async function aiVisionRun(message) {
	const feature = ScannerAiScanner.FEATURES.ALT_TEXT_VISION;
	const auto = !!(message && message.auto === true);
	const { config, client } = await aiClientFor(feature);
	if (!client) return { ok: false, reason: 'disabled' };
	let tab = null;
	try {
		tab = await activeScannableTab();
	} catch (err) {
		return { ok: false, reason: 'no-page' };
	}
	// A reading started for one scanned page reads that page or nothing.
	if (message && message.pageKey && (tab.id !== message.tabId || pageKeyFor(tab.url) !== message.pageKey)) {
		return { ok: false, reason: 'no-page' };
	}
	try {
		await ensureContentScript(tab.id);
	} catch (err) {
		return { ok: false, reason: 'at-safe' };
	}
	const page = await sendToTab(tab.id, { type: 'scanner:ai-image-contexts' });
	if (!page || !page.ok) return { ok: false, reason: 'no-evidence' };
	const candidates = aiVisionCandidates(page.images);
	if (!candidates.length) return { ok: false, reason: 'no-evidence' };
	const session = await getSession();
	const pinnedKey = typeof stampedSessionKey === 'function' ? stampedSessionKey(session) : undefined;
	const runId = String(session.runId || '');
	const stored = await chrome.storage.local.get('aiConfig');
	const preferences = (stored && stored.aiConfig) || {};
	const cap = ScannerAiScanner.visionAuditCap(preferences.visionImageCap);
	const usage = await aiVisionUsage(runId);
	const used = usage.count;
	const pageKey = pageKeyFor(tab.url);
	const readHere = new Set(Array.isArray(usage.read[pageKey]) ? usage.read[pageKey] : []);
	const unreadCandidates = candidates.filter(item => !readHere.has(item.image.selector));
	if (!unreadCandidates.length) return { ok: false, reason: 'all-read' };
	const allowance = Math.max(0, cap - used);
	if (!allowance) return { ok: false, reason: 'cap-reached', cap };
	const batch = unreadCandidates.slice(0, allowance);
	const pageTitle = tab.title || '';
	const keepFeedback = preferences.feedbackCapture !== false;
	if (aiVisionController) aiVisionController.abort();
	const controller = new AbortController();
	aiVisionController = controller;
	const nodes = [];
	const readings = [];
	let sent = 0;
	let unread = 0;
	let failure = null;
	let moved = false;
	try {
		for (let i = 0; i < batch.length; i += 1) {
			if (controller.signal.aborted) break;
			const midSession = await getSession(pinnedKey, session);
			if (ScannerSessionMerge.wasCleared(midSession)) { controller.abort(); break; }
			if (midSession && midSession.guided && midSession.guided.atSafe) { controller.abort(); break; }
			if (!await aiVisionStillOn(tab.id, pageKey)) { moved = true; controller.abort(); break; }
			aiVisionProgress(i, batch.length, auto);
			const { image, repeatCount } = batch[i];
			const pixels = await aiVisionPixels(tab, image, controller.signal, auto);
			if (controller.signal.aborted) break;
			if (pixels && pixels.capture !== 'fetched' && !await aiVisionStillOn(tab.id, pageKey)) { moved = true; controller.abort(); break; }
			if (!pixels) { unread += 1; continue; }
			sent += 1;
			readHere.add(image.selector);
			usage.count = used + sent;
			usage.read = Object.assign({}, usage.read, { [pageKey]: Array.from(readHere) });
			await aiVisionRecord(usage);
			const result = await ScannerAiScanner.reviewAltTextVision({
				client, config, image, imageData: pixels.data, capture: pixels.capture,
				pageTitle, pageLanguage: page.declaredLanguage, repeatCount, signal: controller.signal,
			});
			if (result.ok !== true) {
				if (result.reason === 'aborted') break;
				failure = failure || result;
				continue;
			}
			if (!result.node) continue;
			nodes.push(result.node);
			const reading = result.reading;
			const exchange = result.exchange || {};
			const provenance = exchange.provenance || {};
			readings.push({
				selector: image.selector,
				alt: String(image.alt || '').slice(0, 120),
				purpose: reading.purpose,
				fit: reading.captioned ? 'captioned-empty-alt' : reading.fit,
				capture: reading.capture,
				feedback: keepFeedback ? {
					input: exchange.context,
					output: exchange.output,
					promptVersion: provenance.promptVersion,
					model: provenance.model,
				} : null,
			});
		}
		aiVisionProgress(batch.length, batch.length, auto);
	} finally {
		if (aiVisionController === controller) aiVisionController = null;
	}
	const cancelled = controller.signal.aborted;
	if (!sent && failure) return failure;
	if (!sent && !cancelled) return { ok: false, reason: 'no-evidence' };
	const fresh = new Set(nodes.map(node => node.target.join(' ')));
	const kept = aiVisionOpenNodes(await getSession(pinnedKey, session), pageKey).filter(node => !fresh.has(node.target.join(' ')));
	await applyHelperAdvisoryRule(ScannerAiScanner.RULE_IDS.ALT_TEXT_VISION, ScannerAiScanner.altTextVisionRule(kept.concat(nodes)), pageKey, pageTitle, pinnedKey, session);
	const added = nodes.length;
	return {
		ok: true,
		added,
		askedCount: sent,
		unread,
		cancelled,
		moved,
		// The images on this page the allowance left unread.
		skipped: unreadCandidates.length - batch.length,
		remaining: Math.max(0, cap - used - sent),
		cap,
		readings,
	};
}

/* The image reading after a scan. It starts only where the auditor turned on
   the after-scan setting and the reading may run as if pressed, and never
   in the tutorial's practice audit. It is the manual
   reading's own run, bound to the page just scanned, so the cap, the
   context, the review items and the experimental label are the same. The
   panel hears it start and end, and its progress, on their own message. */
function aiVisionAutoAfterScan(tab) {
	aiVisionAutoRead(tab).catch(() => {});
}

function aiVisionAutoNotice(notice) {
	chrome.runtime.sendMessage(Object.assign({ type: 'scanner:ai-vision-auto' }, notice)).catch(() => {});
}

async function aiVisionAutoRead(tab) {
	const feature = ScannerAiScanner.FEATURES.ALT_TEXT_VISION;
	if (await tutorialIsActive()) return null;
	const stored = await chrome.storage.local.get('aiConfig');
	const preferences = (stored && stored.aiConfig) || {};
	if (preferences.visionAutoRead !== true) return null;
	const { config, client } = await aiClientFor(feature);
	if (!client || !ScannerAiScanner.visionAutoReadDue(preferences, config)) return null;
	const pageKey = pageKeyFor(tab.url);
	aiVisionAutoNotice({ phase: 'start', pageKey });
	let response = null;
	try {
		response = await aiVisionRun({ feature, auto: true, tabId: tab.id, pageKey });
	} catch (err) {
		response = { ok: false, reason: 'failed' };
	}
	aiVisionAutoNotice({ phase: 'done', pageKey, response });
	return response;
}

function aiVisionCancel() {
	if (aiVisionController) aiVisionController.abort();
	return { ok: true };
}

// ---- Message routing ----

async function recordScanError(error) {
	try { await setScanState({ phase: 'error', error }); } catch (err) { /* best effort */ }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (!message || typeof message.type !== 'string') return undefined;
	// Defence in depth: only accept messages from this extension's own
	// contexts (panel, card, our content scripts). A page cannot call
	// chrome.runtime.sendMessage directly and the manifest declares no
	// externally_connectable, so this is a backstop against a future
	// misconfiguration rather than a currently-reachable hole.
	if (sender.id !== chrome.runtime.id) return undefined;
	if (!PAGE_MESSAGES.has(message.type) && !senderIsPanel(sender)) return undefined;
	const respondWith = (promise, opts) => {
		promise.then(sendResponse).catch(async err => {
			const error = String(err && err.message || err);
			// Only a scan route opts in to the scan status: every other
			// failure is announced by its own caller, and the scan status
			// reads it as "Scan problem". Best effort – if recording the error
			// state itself fails, the caller must still get its response
			// rather than hanging.
			if (opts && opts.scanState === true) await recordScanError(error);
			// A thrown failure's code and detail go with it.
			const code = err && typeof err.code === 'string' ? { code: err.code } : {};
			const detail = err && typeof err.detail === 'string' ? { detail: err.detail } : {};
			sendResponse(Object.assign({ ok: false, error }, code, detail, refusalReason(err)));
		});
		return true;
	};
	switch (message.type) {
		case 'scanner:session-write':
			return respondWith(writePanelSession(message));
		case 'scanner:session-clear':
			return respondWith(clearPanelSession());
		case 'scanner:recording-write':
			return respondWith(writePanelRecording(message));
		// A fresh content or helper script asks once for the style to draw in,
		// because injected scripts cannot read extension storage.
		case 'scanner:annotation-style-get':
			return respondWith(annotationSettingsNow().then(annotation => ({ ok: true, annotation })));
		case 'scanner:recorder-key-get':
			return respondWith(chrome.storage.local.get('panelSettings')
				.then(({ panelSettings }) => ({ ok: true, key: ScannerKeyboard.recordingStopKey(panelSettings) })), { scanState: false });
		case 'scanner:scan-active-tab':
			return respondWith(scanActiveTab(), { scanState: true });
		case 'scanner:recapture':
			return respondWith(recaptureFinding(message.findingId, message.occurrenceId, message.elementIndex, message.includeTags), { scanState: true });
		case 'scanner:measure-contrast':
			return respondWith(measureFindingContrast(message.findingId), { scanState: false });
		/* The page's contrast watchdog asking for the hide sheet to go. The
		   page has already cleared its own markers, so the text is back
		   either way; this drops the sheet as well. Sender-authenticated by
		   the browser, and it only ever removes. */
		case 'scanner:contrast-unhide':
			return respondWith((async () => {
				if (!sender.tab || !Number.isInteger(sender.tab.id)) return { ok: false };
				try { await chrome.scripting.removeCSS({ target: { tabId: sender.tab.id }, css: CONTRAST_HIDE_CSS, origin: 'USER' }); }
				catch (err) { /* no sheet to remove */ }
				return { ok: true };
			})(), { scanState: false });
		case 'scanner:stage-overlay':
			return respondWith(stageFindingOverlay(message.findingId, message.occurrenceId, message.elementIndex, message.includeTags));
		case 'scanner:bridge-check':
			return respondWith(bridgeCheck());
		case 'scanner:highlight-finding':
			return respondWith(highlightFinding(message.findingId, message.occurrenceId, message.elementIndex));
		case 'scanner:clear-page-overlay':
			return respondWith(clearPageOverlay(), { scanState: false });
		case 'scanner:overlay-status':
			return respondWith(pageOverlayStatus(), { scanState: false });
		/* The Contrast eyedropper reads colours from the screen, so the panel
		   takes the page view and the display changes off for the pick and puts
		   the same ones back. */
		// The suspension names its tab, so ending it reaches that tab even
		// when another one is active by then.
		case 'scanner:page-view-suspend':
			return respondWith(activeScannableTab().then(async tab => {
				const holds = await suspendPageChanges(tab.id);
				return {
					ok: true,
					tabId: holds.view || holds.display ? tab.id : null,
					token: holds.view ? holds.view.token : 0,
					displaySerial: holds.display ? holds.display.serial : 0,
					displayDocumentId: holds.display?.documentId,
				};
			}), { scanState: false });
		case 'scanner:page-view-restore':
			return respondWith(Number.isInteger(message.tabId)
				? restorePageChanges({
					view: message.token ? { tabId: message.tabId, token: message.token } : null,
					display: message.displaySerial ? { tabId: message.tabId, serial: message.displaySerial, documentId: message.displayDocumentId } : null,
				}).then(() => ({ ok: true }))
				: Promise.resolve({ ok: true }), { scanState: false });
		case 'scanner:display-apply':
			return respondWith(applyDisplay(message.settings));
		case 'scanner:panel-closed':
			return respondWith(clearPageChangesOnClose(message.windowId), { scanState: false });
		case 'scanner:first-visitor-sites':
			return respondWith(firstVisitorSites(message), { scanState: false });
		case 'scanner:first-visitor':
			return respondWith(firstVisitor(message), { scanState: false });
		case 'scanner:helper-run':
			return respondWith(helperRun(message.command, message.extra));
		case 'scanner:helper-inspect':
			return respondWith(helperInspect(message.helperId, message.command, message.extra));
		case 'scanner:multiple-ways':
			return respondWith(multipleWaysReview(!!message.collect));
		/* Frames of one tab cannot message each other, so the recorder's
		   cross-frame traffic passes through here — where the sender frame
		   is authenticated by the browser rather than claimed by the page.
		   `relay` addresses the top frame (a child frame reporting a stop to
		   the aggregator); `broadcast` addresses every frame (the aggregator
		   telling each frame to re-label the badges it drew). */
		/* The page's recording bar, or its stop shortcut pressed in any
		   frame. The side panel is opened first, with no await ahead of it,
		   so the click's or key press's user gesture still holds; the
		   recorded stops are reviewed there. Every frame then stops, and the
		   top frame's bar says what was recorded. */
		case 'scanner:tab-recorder-stop': {
			const tabId = sender.tab && Number.isInteger(sender.tab.id) ? sender.tab.id : null;
			if (tabId === null) return undefined;
			const opening = message.openPanel
				? openSidePanelNow({ tabId }).then(() => true, () => false)
				: Promise.resolve(false);
			return respondWith((async () => {
				const panelOpened = await opening;
				if (!helperFrameIds.has(tabId)) helperFrameIds.set(tabId, await helperFramesOnPage(tabId));
				const stopped = await sendToHelperFrames(tabId, { type: 'helper:tab-stop' });
				const count = ((stopped && stopped.stops) || []).length;
				notifyGuidedCommand({
					ok: true,
					action: 'record-stop',
					force: true,
					text: `Recording stopped – ${count} tab stop${count === 1 ? '' : 's'} recorded.${panelOpened ? '' : ' Review them in the panel – use Open panel above.'}`,
				});
				return { ok: true, count, panelOpened };
			})(), { scanState: false });
		}
		// Only the top frame asks: a child frame's rectangles are in its own
		// coordinates, which the picture of the tab does not share.
		case 'scanner:focus-picture':
			return respondWith((async () => {
				if (!sender.tab || sender.frameId !== 0) return { ok: false };
				try { return await focusPicture(sender.tab); } catch (err) { return { ok: false }; }
			})(), { scanState: false });
		case 'scanner:focus-picture-drop':
			if (sender.tab && sender.frameId === 0) focusPictureStore.delete(sender.tab.id);
			return respondWith(Promise.resolve({ ok: true }), { scanState: false });
		case 'scanner:helper-frame-relay':
			return respondWith((async () => {
				if (!sender.tab || !Number.isInteger(sender.tab.id)) return { ok: false };
				return await sendToTopFrame(sender.tab.id, message.message);
			})(), { scanState: false });
		case 'scanner:helper-frame-broadcast':
			return respondWith((async () => {
				if (!sender.tab || !Number.isInteger(sender.tab.id)) return { ok: false };
				try { await sendToTab(sender.tab.id, message.message); } catch (err) { /* a frame has gone */ }
				return { ok: true };
			})(), { scanState: false });
		/* What the recorder is doing right now, read-only: the panel asks on
		   boot, because an explicit start closes the panel and the recording
		   keeps running in the page without it. Injects nothing — a tab with
		   no helper, no page or no answer reports `present: false` and the
		   panel keeps its empty state. */
		case 'scanner:recorder-status':
			return respondWith((async () => {
				try {
					const tab = await activePageTab();
					if (!tab || !(await tabUrlIsWorkable(tab.url))) return { ok: true, present: false };
					const status = await sendToTopFrame(tab.id, { type: 'helper:tab-status' });
					if (!status || status.ok === false) return { ok: true, present: false };
					return {
						ok: true,
						present: true,
						recording: !!status.recording,
						explicit: !!status.explicit,
						recordingId: status.recordingId,
						stops: Array.isArray(status.stops) ? status.stops : [],
						pageHasFocus: !!status.pageHasFocus,
					};
				} catch (err) {
					return { ok: true, present: false };
				}
			})(), { scanState: false });
		// One explicit action, one call. Panel-surface message: its own
		// caller announces the outcome, so it stays out of the scan status.
		case 'scanner:ai-run':
			return respondWith(aiRun(message), { scanState: false });
		case 'scanner:ai-vision-cancel':
			return respondWith(Promise.resolve(aiVisionCancel()), { scanState: false });
		case 'scanner:helper-log-finding':
			return respondWith(helperLogFinding(message.finding, message.capture, message.includeTags));
		case 'scanner:auto-drive':
			return respondWith(autoDriveScan(), { scanState: true });
		case 'scanner:auto-drive-cancel':
			return respondWith(chrome.storage.local.set({ autoDriveCancel: true }).then(() => ({ ok: true })));
		case 'scanner:bridge-send':
			return respondWith(bridgeSendExport());
		case 'scanner:bridge-adopt-pages':
			return respondWith(bridgeAdoptPages());
		case 'scanner:sitemap-discover':
			// A sitemap address given by hand is fetched with the extension's
			// host permission, so only the panel may name one; a content
			// script shares the audited page's renderer.
			return respondWith(discoverSitemap(senderIsPanel(sender) ? message.sitemapUrl : undefined));
		case 'scanner:sitemap-score':
			return respondWith((async () => {
				const sitemapTarget = await sitemapStorageTarget();
				const stored = await sitemapTarget.store.get(sitemapTarget.key);
				const state = stored[sitemapTarget.key] || {};
				const targets = (state.candidates || []).map(c => ({ url: c.url }));
				if (!targets.length) throw new Error('No sitemap candidates to score – suggest a sample again.');
				return autoDriveScan({ mode: 'sitemap-score', targets });
			})(), { scanState: true });
		case 'scanner:sitemap-discard':
			return respondWith((async () => {
				const sitemapTarget = await sitemapStorageTarget();
				await sitemapTarget.store.remove(sitemapTarget.key);
				return { ok: true };
			})());
		case 'scanner:get-page-tab':
			return respondWith((async () => {
				const tab = await activePageTab();
				if (!tab) return codedFailure('no-tab', ScannerContent.text('error.currentTab'));
				// The panel asks on every tab change, so the page itself is read
				// only where its address looks like a PDF.
				let workability = ScannerSamplePlan.tabWorkability(tab.url || '', null);
				if (workability === 'pdf-page') workability = await tabDocumentWorkability(tab);
				return { ok: true, tab: { id: tab.id, windowId: tab.windowId, url: tab.url || '', title: tab.title || '', workability } };
			})());
		case 'scanner:open-page':
			return respondWith((async () => {
				const tab = await activeScannableTab();
				await ensureTabOnPage(tab, message.url);
				return { ok: true };
			})());
		case 'scanner:guided-capture-evidence':
			return respondWith(guidedCaptureEvidence({ area: !!message.area, codeInstance: message.codeInstance || null, detached: !!message.detached }));
		case 'scanner:claim-problem': {
			if (Number.isInteger(problemWindowId) && message.windowId !== problemWindowId) {
				return respondWith(Promise.resolve({ ok: true, open: false }), { scanState: false });
			}
			const open = problemCommandUntil > Date.now();
			problemCommandUntil = 0;
			return respondWith(Promise.resolve({ ok: true, open }), { scanState: false });
		}
		case 'scanner:capture-problem':
			return respondWith(captureProblem(message.id, !!message.area, message.target), { scanState: false });
		case 'scanner:observation-recapture':
			return respondWith(recaptureObservation(message.id, !!message.area), { scanState: false });
		// Read the current step, the panel's button for the repeat shortcut.
		case 'scanner:guided-repeat-instruction':
			return respondWith(handleGuidedRepeatInstruction().then(() => ({ ok: true })), { scanState: false });
		case 'guided:card-verb':
			return respondWith(handleCardVerb(message.verb, message, sender.tab), { scanState: false });
		case 'scanner:state-detected':
			return respondWith(handleStateDetected(sender, message), { scanState: false });
		case 'scanner:state-gone':
			return respondWith(handleStateGone(sender, message), { scanState: false });
		case 'scanner:states-changed':
			return respondWith(handleStatesChanged(sender, message), { scanState: false });
		case 'scanner:state-offer-get':
			return respondWith(getStateOfferForPanel(), { scanState: false });
		case 'scanner:dismiss-state-offer':
			return respondWith(dismissStateOffer(message), { scanState: false });
		case 'scanner:state-restore-dismissed':
			return respondWith(restoreDismissedStates(), { scanState: false });
		case 'scanner:state-rename':
			return respondWith(renamePageState(message), { scanState: false });
		case 'scanner:state-remove':
			return respondWith(removePageState(message), { scanState: false });
		case 'scanner:scan-state':
			// A real scan: thrown failures write the scan error state exactly
			// like scanner:scan-active-tab. Polite refusals resolve with a
			// reason instead of throwing.
			return respondWith(scanPageState(message), { scanState: true });
		case 'scanner:scan-reflow':
			// The automated 320 px reflow scan. It opts in to the scan
			// status: hard failures surface as scan errors exactly like an
			// ordinary scan, while the polite refusals (no-base-scan, at-safe)
			// resolve normally for the caller to word. The route never consumes
			// or creates page-state offers (see scanReflowView).
			return respondWith(scanReflowView(), { scanState: true });
		case 'scanner:scan-text-resize':
			// The automated 200% text scan, under the reflow scan's status
			// contract: hard failures are scan errors, and the refusals
			// (no-base-scan, at-safe, not-measured) resolve for the panel to
			// word.
			return respondWith(scanTextResizeView(), { scanState: true });
		// The manual 320 px reflow walkthrough's three verbs. Polite refusals
		// resolve with a reason exactly as scanner:scan-reflow's do; unlike
		// that route these write no scan-error state, because arming a helper
		// is not a scan and the helper card announces its own failures.
		case 'scanner:reflow320-arm':
			return respondWith(armReflow320View(), { scanState: false });
		case 'scanner:reflow320-disarm':
			return respondWith(disarmReflow320View(), { scanState: false });
		case 'scanner:reflow320-step':
			return respondWith(stepReflow320View(!!(message && message.advance)), { scanState: false });
		case 'scanner:cancel-region':
			/* Cancel an area selection from the side panel. The layer's own
			   Escape is a page keydown, so it is unreachable whenever the
			   selection was started from the panel and focus never left it.
			   No injection step: with no content script there is no
			   selection to cancel, so an unreachable tab is simply nothing
			   to cancel. */
			return respondWith((async () => {
				const tab = await activePageTab();
				if (!tab) return { ok: true, cancelled: false };
				try {
					return await sendToTab(tab.id, { type: 'scanner:cancel-region' });
				} catch (err) {
					return { ok: true, cancelled: false };
				}
			})(), { scanState: false });
		case 'scanner:walker-code-instances':
			// The panel's read-only query for the walker's code-only remainder.
			// Injection still passes the AT-safe choke via ensureContentScript;
			// the panel words any refusal itself, so no scan-error state is
			// written.
			return respondWith((async () => {
				const tab = await activeScannableTab();
				await ensureContentScript(tab.id);
				return sendToTab(tab.id, { type: 'walker:code-instances', typeIds: message.typeIds });
			})(), { scanState: false });
		case 'scanner:dialog-check':
			// The dialog helper's read-only evidence query. Injection still
			// passes the AT-safe choke via ensureContentScript; the panel
			// words any refusal itself, so no scan-error state is written.
			return respondWith((async () => {
				const tab = await activeScannableTab();
				await ensureContentScript(tab.id);
				const answer = await sendToTab(tab.id, { type: 'scanner:dialog-check', stops: message.stops });
				// The page sends the dialog's name; the label is worded here.
				if (answer && answer.dialog && typeof answer.dialog === 'object') {
					answer.dialog.label = stateLabelWords(answer.dialog.kind || 'dialog', typeof answer.dialog.name === 'string' ? answer.dialog.name : (answer.dialog.label || ''));
				}
				return answer;
			})(), { scanState: false });
		/* The panel arming its own close (see armFocusHandover): sent from the
		   two starts that hand the auditor to the page, never from a close
		   that leaves them in the panel. Writes a flag and nothing else — the
		   work happens on the port disconnect, once the panel is really gone. */
		case 'scanner:focus-handover-arm':
			return respondWith(armFocusHandover(), { scanState: false });
		/* The page half's own broadcasts (content/helpers.js), which the panel
		   already mirrors. The worker reads them for one purpose: the card's
		   keyboard-not-on-the-page line comes down the moment the page reports
		   the keyboard has arrived, and when the recording it describes ends.
		   Fire-and-forget — neither broadcast expects an answer. */
		case 'helper:page-focus':
			if (message.focused) {
				clearStrandedKeyboardNotice(sender.tab && sender.tab.id).catch(() => { /* best effort */ });
			}
			return undefined;
		case 'helper:tab-recording':
			if (!message.recording) {
				clearStrandedKeyboardNotice(sender.tab && sender.tab.id).catch(() => { /* best effort */ });
			}
			return undefined;
		case 'scanner:open-window':
			return respondWith(openPanelWindow(), { scanState: false });
		case 'scanner:open-side-panel': {
			// The gesture-carrying path: the caller resolved the page tab
			// BEFORE sending, so open() is the first call on this stack.
			const target = Number.isInteger(message.tabId)
				? { tabId: message.tabId }
				: { windowId: chrome.windows.WINDOW_ID_CURRENT };
			return respondWith(chrome.sidePanel.open(target).then(() => ({ ok: true })), { scanState: false });
		}
		default:
			return undefined;
	}
});
