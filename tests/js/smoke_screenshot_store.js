// Focused smoke for the screenshot evidence store: where a screenshot's bytes
// physically live, and what happens on every rung of the ladder below that.
//
// Run: node tests/js/smoke_screenshot_store.js   (requires jsdom)
//
// Acceptance gates under test:
//   "A screenshot's bytes are committed before any stored audit can name them."
//   "A browser without a usable evidence store stores the audit exactly as it
//    did before there was one."
//   "Data is never silently lost."
//
// The failures these guard are the quiet ones: a reference written before its
// blob commits points at nothing after a crash; a migration that saves before
// it retains loses the screenshot it was moving; a sweep without a grace
// period collects a screenshot a second tab captured a moment ago.
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const MISSING_ONE = WorkbenchStorage.missingScreenshotsMessage(1);
// The save-status pill names its state in full in its accessible name.
const pillName = el => (el && el.getAttribute('aria-label')) || '';
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const { workbenchScriptSources, whenWorkbenchBooted } = require('./helpers/boot-workbench');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = workbenchScriptSources().map(src => fs.readFileSync(path.join(ROOT, src), 'utf8'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const SHOT_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SHOT_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const QUESTION_ID = 'q-p2-keyboard-access';

const settle = () => new Promise(resolve => setTimeout(resolve, 40));

// Poll rather than guess: a retention is a FileReader turn, an IndexedDB
// transaction and a save, and how long that takes varies with the machine.
async function waitUntil(condition) {
	for (let attempt = 0; attempt < 80; attempt += 1) {
		if (condition()) return true;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	return false;
}

const SAVE_CLOCK = Date.now();

// The seed carries its identity, as every stored audit does once it has been
// opened, so two boots of the same seed store the same audit.
function seedAudit(overrides) {
	return Object.assign({
		auditId: '5a1c9e2b-7d4f-4b6a-8c3e-2f1d0b9a8c7e',
		revision: 1,
		updatedAt: '2026-11-01T09:00:00.000Z',
		projectDetails: { 'project-title': 'Evidence store smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
		findings: [],
		checklist: {},
		elementLog: [],
		elementInventory: {},
		preferences: {},
	}, overrides || {});
}

// A localStorage stand-in that records its writes into the same log the
// evidence store writes into, so the order of the two can be compared.
function makeStorage(seed, log) {
	const store = new Map(Object.entries(seed || {}));
	// Set state.refuse to a key predicate to make those writes throw, which is
	// how a browser reports a refused write.
	const state = { refuse: null };
	const api = {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => {
			if (state.refuse && state.refuse(key)) throw new Error('QuotaExceededError');
			const text = String(value);
			store.set(key, text);
			if (log) log.push(text.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX) ? `stored-reference:${key}` : `stored:${key}`);
		},
		removeItem: key => { store.delete(key); },
		key: index => Array.from(store.keys())[index] ?? null,
		clear: () => store.clear(),
	};
	Object.defineProperty(api, 'length', { get: () => store.size });
	return { api, store, state };
}

function boot(options = {}) {
	const virtualConsole = new VirtualConsole();
	const reloads = [];
	virtualConsole.on('jsdomError', err => {
		const message = String((err && err.message) || '');
		// jsdom has no canvas, so the compression stage passes the original
		// bytes through, which is the behaviour every check below assumes.
		if (/Not implemented: HTMLCanvasElement/i.test(message)) return;
		if (/navigation|reload/i.test(message)) { reloads.push(message); return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
	window.scrollTo = () => {};
	window.confirm = () => false;
	window.alert = () => {};
	Object.defineProperty(window, 'localStorage', { value: options.storage.api, configurable: true });
	// Each save stamps its time on the audit. Two boots compared as the same
	// audit share one clock, so their saves stamp the same time.
	if (options.now) window.Date.now = () => options.now;

	// The sweep waits seconds, not minutes, after a save. Between those
	// bounds it is the only thing scheduled besides the deadline on reading
	// the stored audit, which is left to run; idle timers that wait a minute
	// or more run as normal. Capturing it keeps the test on the production
	// code path rather than adding a hook to it.
	const sweeps = [];
	const realSetTimeout = window.setTimeout.bind(window);
	window.setTimeout = (fn, ms, ...rest) => {
		const wait = Number(ms);
		if (typeof fn === 'function' && wait >= 4000 && wait < 60000 && wait !== WorkbenchStorage.AUDIT_READ_DEADLINE_MS) { sweeps.push(fn); return realSetTimeout(() => {}, 1e9); }
		return realSetTimeout(fn, ms, ...rest);
	};
	// The rolling backup runs on its own interval. Capture it so it can be
	// driven on demand, which keeps this on the production write path.
	const intervals = [];
	const realSetInterval = window.setInterval.bind(window);
	window.setInterval = fn => {
		if (typeof fn === 'function') intervals.push(fn);
		return realSetInterval(() => {}, 1e9);
	};

	if (options.indexedDb) window.indexedDB = options.indexedDb.indexedDB;
	sources.forEach(source => window.eval(source));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { dom, window, document: window.document, sweeps, intervals, reloads };
}

// Paste through the real interface: a paste event carrying an image file,
// which is what a browser hands the checklist paste box.
function pasteScreenshot(window, dataUrl) {
	const pasteBox = window.document.querySelector(`.paste-box-checklist[data-question-id="${QUESTION_ID}"]`);
	if (!pasteBox) return false;
	const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
	const file = new window.File([bytes], 'screenshot.png', { type: 'image/png' });
	const event = new window.Event('paste', { bubbles: true, cancelable: true });
	event.clipboardData = { items: [{ type: 'image/png', getAsFile: () => file }] };
	pasteBox.dispatchEvent(event);
	return true;
}

function bannerText(window) {
	const el = window.document.querySelector('#session-message-region .session-message');
	return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

function screenshotRecords(idb) {
	return idb.databases.get('a11yAudit').stores.get('screenshots') || new Map();
}

// With a usable evidence store the audit and its backup are kept in its kv
// store; without one, in browser storage as before.
function storedItem(storage, idb, key = 'a11yAuditData') {
	const kv = idb ? idb.databases.get('a11yAudit').stores.get('kv') : null;
	if (kv && kv.has(key)) return kv.get(key);
	return storage.store.has(key) ? storage.store.get(key) : null;
}

// Logs each write of the stored audit as the localStorage stand-in does, into
// the log the screenshot writes go to, so the order of the two can be compared.
function logAuditWrites(idb) {
	const kv = idb.store('kv');
	const set = kv.set.bind(kv);
	kv.set = (key, value) => {
		if (String(key).startsWith('a11yAuditData')) {
			idb.log.push(String(value).includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX) ? `stored-reference:${key}` : `stored:${key}`);
		}
		return set(key, value);
	};
}

(async () => {
	console.log('Screenshot evidence store');

	// -----------------------------------------------------------------------
	// 1. No store, no change
	// -----------------------------------------------------------------------
	// The fallback is not a degraded mode, it is the behaviour the product had
	// before the store existed. Nothing below is worth anything if this rung
	// is not exactly today's.
	const plainStorage = makeStorage({ a11yAuditData: JSON.stringify(seedAudit()) });
	const plain = boot({ storage: plainStorage, now: SAVE_CLOCK });
	check('the checklist paste box is available to drive an intake', pasteScreenshot(plain.window, SHOT_A));
	await waitUntil(() => (plainStorage.store.get('a11yAuditData') || '').includes('data:image/'));
	const plainStored = plainStorage.store.get('a11yAuditData') || '';
	check('without an evidence store the screenshot is stored inline, as before',
		plainStored.includes('data:image/') && !plainStored.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX),
		plainStored.slice(0, 200));
	check('without an evidence store the audit still holds the screenshot',
		(JSON.parse(plainStored).checklist[QUESTION_ID] || {}).image.startsWith('data:image/'));
	const plainReference = JSON.parse(plainStored);
	plain.window.close();

	// -----------------------------------------------------------------------
	// 2. Retention precedes reference
	// -----------------------------------------------------------------------
	// The structural claim: a reference cannot reach browser storage before the
	// transaction that made its blob durable has completed.
	const liveIdb = createIndexedDb();
	logAuditWrites(liveIdb);
	const liveStorage = makeStorage({ a11yAuditData: JSON.stringify(seedAudit()) }, liveIdb.log);
	const live = boot({ storage: liveStorage, indexedDb: liveIdb, now: SAVE_CLOCK });
	await whenWorkbenchBooted(live.window);
	liveIdb.log.length = 0;
	pasteScreenshot(live.window, SHOT_A);
	await waitUntil(() => liveIdb.log.includes('stored-reference:a11yAuditData'));

	const putIndex = liveIdb.log.findIndex(entry => entry.startsWith('put:screenshots:'));
	const completeIndex = liveIdb.log.indexOf('complete', putIndex);
	const referenceIndex = liveIdb.log.findIndex(entry => entry === 'stored-reference:a11yAuditData');
	check('the blob write happened', putIndex >= 0, liveIdb.log.join(' | '));
	check('its transaction completed', completeIndex > putIndex, liveIdb.log.join(' | '));
	check('no reference reached browser storage before that transaction completed',
		referenceIndex > completeIndex, liveIdb.log.join(' | '));

	const liveStored = storedItem(liveStorage, liveIdb) || '';
	check('the stored audit names the screenshot rather than carrying it',
		liveStored.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX) && !liveStored.includes('data:image/'),
		liveStored.slice(0, 200));
	check('the evidence store holds exactly one blob for one screenshot',
		screenshotRecords(liveIdb).size === 1, String(screenshotRecords(liveIdb).size));
	const record = Array.from(screenshotRecords(liveIdb).values())[0];
	check('the record carries the data URL, the time and the size',
		record.dataUrl === SHOT_A && record.at > 0 && record.bytes === SHOT_A.length * 2,
		JSON.stringify({ at: record.at, bytes: record.bytes }));

	// The rolling backup gains what it never had: a reference is not a data
	// URL, so it survives the strip and recovery restores the screenshots.
	live.intervals.forEach(fn => fn());
	await waitUntil(() => storedItem(liveStorage, liveIdb, 'a11yAuditData_backup'));
	const backup = JSON.parse(storedItem(liveStorage, liveIdb, 'a11yAuditData_backup') || 'null');
	check('the rolling backup carries the reference rather than an emptied field',
		!!backup && WorkbenchStorage.isScreenshotRef(backup.data.checklist[QUESTION_ID].image),
		JSON.stringify(backup && backup.data.checklist[QUESTION_ID]));

	// The stored form differs from the no-store form only in the image fields.
	const resolvedShell = WorkbenchStorage.inlineScreenshots(
		JSON.parse(liveStored),
		id => (screenshotRecords(liveIdb).get(id) || {}).dataUrl);
	check('the stored audit is the same audit, with only the screenshots moved out',
		JSON.stringify(resolvedShell) === JSON.stringify(plainReference),
		JSON.stringify(resolvedShell).slice(0, 200));
	live.window.close();

	// -----------------------------------------------------------------------
	// 3. Round trip across a reload
	// -----------------------------------------------------------------------
	const reopened = boot({ storage: liveStorage, indexedDb: liveIdb });
	await waitUntil(() => String(reopened.document.getElementById(`image-preview-${QUESTION_ID}`)?.getAttribute('src') || '').startsWith('data:image/'));
	const preview = reopened.document.getElementById(`image-preview-${QUESTION_ID}`);
	check('the screenshot renders from the evidence store after a reload',
		!!preview && String(preview.getAttribute('src') || '').startsWith('data:image/'),
		preview && String(preview.getAttribute('src')).slice(0, 60));
	check('browser storage still never held the bytes',
		!(storedItem(liveStorage, liveIdb) || '').includes('data:image/'));
	reopened.window.close();

	// -----------------------------------------------------------------------
	// 4. One-way migration of an audit stored inline
	// -----------------------------------------------------------------------
	// Sized like real evidence rather than like a fixture, so the saving the
	// migration is for is the thing being measured.
	const BIG_A = `data:image/png;base64,${'ABCD'.repeat(2000)}`;
	const BIG_B = `data:image/jpeg;base64,${'EFGH'.repeat(2000)}`;
	const legacyAudit = seedAudit({
		findings: [{ id: 1, description: 'The hero image has no text alternative.', images: [BIG_A, BIG_B] }],
		checklist: { [QUESTION_ID]: { answer: 'no', image: BIG_A, notes: 'Focus is lost after the dialog closes.' } },
	});
	// Opening an audit writes nothing, so it is stored again only once the
	// auditor changes it. Choosing the answer the seed already holds is that
	// change: a save of the same content, one revision on.
	const reaffirmAnswer = window => {
		const radio = window.document.querySelector(`input[name="${QUESTION_ID}"][value="no"]`);
		radio.checked = true;
		radio.dispatchEvent(new window.Event('change', { bubbles: true }));
	};
	const storedRevision = shell => JSON.parse(shell || '{}').revision || 0;
	// The same seed booted without a store, as the size the migration has to beat.
	const inlineStorage = makeStorage({ a11yAuditData: JSON.stringify(legacyAudit) });
	const inlineBoot = boot({ storage: inlineStorage, now: SAVE_CLOCK });
	reaffirmAnswer(inlineBoot.window);
	await waitUntil(() => storedRevision(inlineStorage.store.get('a11yAuditData')) === 2);
	const inlineShell = inlineStorage.store.get('a11yAuditData') || '';
	inlineBoot.window.close();

	const legacyIdb = createIndexedDb();
	const legacyStorage = makeStorage({ a11yAuditData: JSON.stringify(legacyAudit) });
	const legacy = boot({ storage: legacyStorage, indexedDb: legacyIdb, now: SAVE_CLOCK });
	await waitUntil(() => (storedItem(legacyStorage, legacyIdb) || '').includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX));
	const migratedShell = storedItem(legacyStorage, legacyIdb) || '';
	check('a stored audit written before the store is migrated out of it',
		migratedShell.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX) && !migratedShell.includes('data:image/'),
		migratedShell.slice(0, 200));
	check('one blob lands per distinct screenshot, not per use',
		screenshotRecords(legacyIdb).size === 2, String(screenshotRecords(legacyIdb).size));
	check('the migrated audit keeps its text exactly',
		JSON.parse(migratedShell).findings[0].description === 'The hero image has no text alternative.'
		&& JSON.parse(migratedShell).checklist[QUESTION_ID].notes === 'Focus is lost after the dialog closes.'
		&& JSON.parse(migratedShell).checklist[QUESTION_ID].answer === 'no');
	check('the migrated audit costs browser storage far less than the inline one',
		migratedShell.length < inlineShell.length / 2,
		`${migratedShell.length} vs ${inlineShell.length}`);
	check('opening and migrating the audit counts no revision',
		storedRevision(migratedShell) === 1, String(storedRevision(migratedShell)));
	// After the same change in both boots, the two stored audits differ only
	// in where the screenshots are.
	reaffirmAnswer(legacy.window);
	await waitUntil(() => storedRevision(storedItem(legacyStorage, legacyIdb)) === 2);
	const migratedSaved = storedItem(legacyStorage, legacyIdb) || '';
	check('the migration changes nothing but where the screenshots are',
		!migratedSaved.includes('data:image/')
		&& JSON.stringify(WorkbenchStorage.inlineScreenshots(
			JSON.parse(migratedSaved),
			id => (screenshotRecords(legacyIdb).get(id) || {}).dataUrl)) === JSON.stringify(JSON.parse(inlineShell)),
		migratedSaved.slice(0, 200));
	legacy.window.close();

	// -----------------------------------------------------------------------
	// 5. Idempotence
	// -----------------------------------------------------------------------
	const migratedAgain = boot({ storage: legacyStorage, indexedDb: legacyIdb });
	await waitUntil(() => String(migratedAgain.document.getElementById(`image-preview-${QUESTION_ID}`)?.getAttribute('src') || '').startsWith('data:image/'));
	check('running the migration again stores no second copy of the same image',
		screenshotRecords(legacyIdb).size === 2, String(screenshotRecords(legacyIdb).size));
	check('the hydrated audit still renders its screenshot',
		String(migratedAgain.document.getElementById(`image-preview-${QUESTION_ID}`)?.getAttribute('src') || '').startsWith('data:image/'));
	migratedAgain.window.close();

	// -----------------------------------------------------------------------
	// 6. A refused blob write
	// -----------------------------------------------------------------------
	// Rung 2: the store will not take it, so it stays inline. Nothing is lost,
	// and the interface says the store is full rather than implying a loss.
	const refusedIdb = createIndexedDb();
	const refusedStorage = makeStorage({ a11yAuditData: JSON.stringify(seedAudit()) });
	const refused = boot({ storage: refusedStorage, indexedDb: refusedIdb });
	await whenWorkbenchBooted(refused.window);
	refusedIdb.failWritesTo = 'screenshots';
	pasteScreenshot(refused.window, SHOT_A);
	await waitUntil(() => bannerText(refused.window).includes(WorkbenchCopy.saveStatus.screenshotStoreFull));
	await waitUntil(() => (storedItem(refusedStorage, refusedIdb) || '').includes('data:image/'));
	const refusedStored = storedItem(refusedStorage, refusedIdb) || '';
	check('a refused blob leaves the screenshot inline rather than dropping it',
		refusedStored.includes('data:image/') && !refusedStored.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX),
		refusedStored.slice(0, 200));
	check('a refused blob leaves nothing half-written in the store',
		screenshotRecords(refusedIdb).size === 0, String(screenshotRecords(refusedIdb).size));
	check('the interface says the evidence store is full',
		bannerText(refused.window).includes(WorkbenchCopy.saveStatus.screenshotStoreFull), bannerText(refused.window));
	check('the notice names the backup before the space-freeing control',
		bannerText(refused.window).indexOf(WorkbenchCopy.saveStatus.backupNowAction) > -1
		&& bannerText(refused.window).indexOf(WorkbenchCopy.saveStatus.backupNowAction) < bannerText(refused.window).indexOf('Remove screenshot'),
		bannerText(refused.window));
	const refusedBanner = refused.document.querySelector('#session-message-region .session-message');
	pasteScreenshot(refused.window, SHOT_B);
	await settle();
	check('a run of refusals leaves the same notice in place, not a new one',
		refused.document.querySelector('#session-message-region .session-message') === refusedBanner);

	// Recovery: the next successful retention moves the inline screenshots out.
	refusedIdb.failWritesTo = '';
	pasteScreenshot(refused.window, SHOT_A);
	await waitUntil(() => !(storedItem(refusedStorage, refusedIdb) || '').includes('data:image/'));
	check('the notice clears once the store accepts a blob again',
		!bannerText(refused.window).includes(WorkbenchCopy.saveStatus.screenshotStoreFull), bannerText(refused.window));
	check('the recovered screenshot moves out of browser storage',
		!(storedItem(refusedStorage, refusedIdb) || '').includes('data:image/'),
		String(storedItem(refusedStorage, refusedIdb)).slice(0, 200));
	refused.window.close();

	// The other shape of refusal: the second write throws where it is called,
	// part-way through staging a pair. The first is already on the transaction,
	// and a transaction nobody aborts commits it, so this is the case where
	// "every blob or none of them" is either kept or quietly broken.
	// The audit is already in the database, so moving it there takes none of
	// the puts and the first one counted is the first of the pair.
	const stagingIdb = createIndexedDb();
	stagingIdb.throwOnPutAfter = 1;
	stagingIdb.version = 2;
	stagingIdb.store('screenshots');
	stagingIdb.store('kv').set('a11yAuditData', JSON.stringify(seedAudit({
		checklist: { [QUESTION_ID]: { answer: 'no', image: SHOT_A, notes: 'Focus order jumps.' } },
		findings: [{ id: 1, section: 'p1-automated', description: 'The banner image has no text alternative.', pages: ['home'], images: [SHOT_B] }],
	})));
	const stagingStorage = makeStorage({});
	const staging = boot({ storage: stagingStorage, indexedDb: stagingIdb });
	await whenWorkbenchBooted(staging.window);
	await settle();
	check('a throw part-way through staging leaves no blob behind, not the first of a pair',
		screenshotRecords(stagingIdb).size === 0, String(screenshotRecords(stagingIdb).size));
	const stagingStored = storedItem(stagingStorage, stagingIdb) || '';
	check('both screenshots stay inline when the retention could not be staged',
		stagingStored.includes(SHOT_A) && stagingStored.includes(SHOT_B)
		&& !stagingStored.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX),
		stagingStored.slice(0, 200));
	staging.window.close();

	// -----------------------------------------------------------------------
	// 7. References with no blobs behind them
	// -----------------------------------------------------------------------
	// Rung 4: site data partly cleared, or a profile copied without it.
	const orphanRef = WorkbenchStorage.screenshotRef('sgonegone1');
	const missingIdb = createIndexedDb();
	missingIdb.store('screenshots');
	const missingStorage = makeStorage({
		a11yAuditData: JSON.stringify(seedAudit({
			checklist: { [QUESTION_ID]: { answer: 'no', image: orphanRef, notes: 'Keyboard focus is trapped.' } },
		})),
	});
	const missing = boot({ storage: missingStorage, indexedDb: missingIdb });
	await waitUntil(() => bannerText(missing.window).includes(MISSING_ONE));
	const missingAudit = JSON.parse(storedItem(missingStorage, missingIdb) || 'null');
	check('an unresolvable reference costs the screenshot and nothing else',
		missingAudit.checklist[QUESTION_ID].notes === 'Keyboard focus is trapped.'
		&& missingAudit.checklist[QUESTION_ID].answer === 'no',
		JSON.stringify(missingAudit.checklist[QUESTION_ID]));
	check('the interface says how many screenshots could not be read',
		bannerText(missing.window).includes(MISSING_ONE),
		bannerText(missing.window));
	check('the save-status pill carries the missing-evidence state',
		pillName(missing.document.getElementById('save-status')) === MISSING_ONE,
		missing.document.getElementById('save-status').textContent);

	// The pill's text ladder and its escalation ladder have to agree. A write
	// that is failing now outranks the missing-evidence state, which is fixed
	// for the session and was already said once, and the sentence announced has
	// to be the one the pill is showing.
	const missingStatus = missing.document.getElementById('save-status');
	missingIdb.failWritesTo = 'kv:a11yAuditData_backup';
	missing.intervals.forEach(fn => fn());
	await waitUntil(() => pillName(missingStatus) === WorkbenchCopy.saveStatus.backupFailing);
	check('a failing backup outranks the missing-evidence state on the pill',
		pillName(missingStatus) === WorkbenchCopy.saveStatus.backupFailing, pillName(missingStatus));
	check('the escalation announced is the sentence the pill is showing',
		bannerText(missing.window).includes(WorkbenchCopy.saveStatus.backupFailing),
		bannerText(missing.window));
	missingIdb.failWritesTo = '';
	missing.intervals.forEach(fn => fn());
	await waitUntil(() => pillName(missingStatus) === MISSING_ONE);
	check('the pill returns to the missing-evidence state once the backup succeeds',
		pillName(missingStatus) === MISSING_ONE, pillName(missingStatus));

	// Adding a screenshot is how the auditor puts the missing evidence right,
	// so the state has to come down with it rather than outlasting the session.
	pasteScreenshot(missing.window, SHOT_A);
	await waitUntil(() => pillName(missingStatus) !== MISSING_ONE);
	check('re-adding a screenshot clears the missing-evidence state',
		pillName(missingStatus) !== MISSING_ONE, pillName(missingStatus));
	check('the missing-evidence notice comes down with it',
		!bannerText(missing.window).includes(MISSING_ONE), bannerText(missing.window));
	missing.window.close();

	// -----------------------------------------------------------------------
	// 8. The sweep
	// -----------------------------------------------------------------------
	const sweepIdb = createIndexedDb();
	const sweepStore = sweepIdb.store('screenshots');
	const old = Date.now() - 60 * 60 * 1000;
	const keptId = 'skeptaaaa1';
	const backupOnlyId = 'sbackupaa2';
	const orphanId = 'sorphanaa3';
	const freshId = 'sfreshaaa4';
	sweepStore.set(keptId, { dataUrl: SHOT_A, at: old, bytes: 10 });
	sweepStore.set(backupOnlyId, { dataUrl: SHOT_B, at: old, bytes: 10 });
	sweepStore.set(orphanId, { dataUrl: SHOT_B, at: old, bytes: 10 });
	sweepStore.set(freshId, { dataUrl: SHOT_B, at: Date.now(), bytes: 10 });
	const sweepStorage = makeStorage({
		a11yAuditData: JSON.stringify(seedAudit({
			checklist: { [QUESTION_ID]: { answer: 'no', image: WorkbenchStorage.screenshotRef(keptId) } },
		})),
		a11yAuditData_backup: JSON.stringify({
			at: Date.now(),
			data: { findings: [{ id: 9, images: [WorkbenchStorage.screenshotRef(backupOnlyId)] }] },
		}),
	});
	const sweep = boot({ storage: sweepStorage, indexedDb: sweepIdb });
	await waitUntil(() => sweep.sweeps.length > 0);
	check('the sweep was scheduled after hydration', sweep.sweeps.length > 0, String(sweep.sweeps.length));
	sweep.sweeps.forEach(fn => fn());
	await waitUntil(() => !sweepStore.has(orphanId));
	check('a blob no longer named anywhere is deleted', !sweepStore.has(orphanId));
	check('a blob the stored audit still names survives', sweepStore.has(keptId));
	check('a blob only the rolling backup names survives', sweepStore.has(backupOnlyId));
	check('a blob written moments ago is never swept', sweepStore.has(freshId));
	sweep.window.close();

	// -----------------------------------------------------------------------
	// 9. Sweep safety
	// -----------------------------------------------------------------------
	// A stored audit that cannot be read says nothing about what is orphaned,
	// so the sweep cancels rather than guessing.
	const unreadableIdb = createIndexedDb();
	const unreadableStore = unreadableIdb.store('screenshots');
	unreadableStore.set(orphanId, { dataUrl: SHOT_B, at: old, bytes: 10 });
	const unreadableStorage = makeStorage({ a11yAuditData: JSON.stringify(seedAudit()) });
	const unreadable = boot({ storage: unreadableStorage, indexedDb: unreadableIdb });
	await waitUntil(() => unreadable.sweeps.length > 0);
	unreadableIdb.store('kv').set('a11yAuditData', '{ this is not JSON');
	unreadable.sweeps.forEach(fn => fn());
	await settle();
	check('a stored audit that cannot be parsed cancels the sweep entirely',
		unreadableStore.has(orphanId));
	unreadable.window.close();

	// -----------------------------------------------------------------------
	// 10. The version bump beside the store that was already there
	// -----------------------------------------------------------------------
	// The database is the one the auto-save file handle already lives in. The
	// upgrade adds a store beside it and must not disturb it.
	const upgradeIdb = createIndexedDb();
	upgradeIdb.store('kv').set('autosaveHandle', { name: 'audit-autosave.json' });
	upgradeIdb.version = 1;
	const upgradeStorage = makeStorage({ a11yAuditData: JSON.stringify(seedAudit()) });
	const upgraded = boot({ storage: upgradeStorage, indexedDb: upgradeIdb });
	await waitUntil(() => upgradeIdb.version === 2);
	await whenWorkbenchBooted(upgraded.window);
	pasteScreenshot(upgraded.window, SHOT_A);
	await waitUntil(() => screenshotRecords(upgradeIdb).size === 1);
	check('the shared database moves to the version that has both stores',
		upgradeIdb.version === 2, String(upgradeIdb.version));
	check('the auto-save file link survives the upgrade',
		upgradeIdb.store('kv').has('autosaveHandle'));
	check('the new store takes its first blob straight after the upgrade',
		screenshotRecords(upgradeIdb).size === 1, String(screenshotRecords(upgradeIdb).size));
	upgraded.window.close();

	// -----------------------------------------------------------------------
	// 11. An open the browser will not give us
	// -----------------------------------------------------------------------
	for (const lever of ['failOpen', 'blocked']) {
		const idb = createIndexedDb();
		idb[lever] = true;
		const storage = makeStorage({ a11yAuditData: JSON.stringify(seedAudit()) });
		const window = boot({ storage, indexedDb: idb });
		await whenWorkbenchBooted(window.window);
		pasteScreenshot(window.window, SHOT_A);
		await waitUntil(() => (storage.store.get('a11yAuditData') || '').includes('data:image/'));
		const stored = storage.store.get('a11yAuditData') || '';
		check(`a ${lever} open falls back to storing the audit inline`,
			stored.includes('data:image/') && !stored.includes(WorkbenchStorage.SCREENSHOT_REF_PREFIX),
			stored.slice(0, 160));
		check(`a ${lever} open raises no storage-full state`,
			!/Browser storage full|Screenshots full/.test(window.document.getElementById('save-status').textContent || ''),
			window.document.getElementById('save-status').textContent);
		window.window.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nScreenshot evidence store checks passed');
	process.exit(failures ? 1 : 0);
})();
