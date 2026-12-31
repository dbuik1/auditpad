'use strict';

/* Focused smoke for the keyboard focus handover that follows a panel-driven
   tab-stop recorder start.

   Where the side panel held keyboard focus as it closed, some browsers strand
   focus in browser chrome instead of handing it to the page, so the auditor's
   next Tab records nothing. The worker recovers it by re-activating the audit
   tab once the panel has really closed. Everything about that is conditional: it
   probes the page first and moves nothing where focus already landed.

   The service worker as a whole cannot be loaded in Node (it needs the live
   chrome.* surface and importScripts), so the two blocks under test are cut
   out of the real worker source and run in a vm context against stubbed
   chrome.* and stubbed neighbours. The code driven here is therefore the
   shipped code, not a model of it — a rewrite that changes the behaviour
   fails these checks. What no Node smoke can prove is that re-activating a
   tab really does move system keyboard focus in a given browser; that is
   browser behaviour, established headed against a real Chromium.

   Run: node extension/tests/smoke_focus_handover.js */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
// The fallback line is read from the catalogue that owns it, so an equal-
// looking literal in the worker could never satisfy these checks.
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { functionSource } = require('../../tests/js/helpers/source-text.js');
const STRANDED_LINE = ScannerContent.text('guided.recording.pageNotReached');

function sliceBetween(startMark, endMark) {
	const start = worker.indexOf(startMark);
	const end = worker.indexOf(endMark, start + 1);
	if (start < 0 || end <= start) throw new Error(`the worker no longer contains ${startMark} … ${endMark}`);
	return worker.slice(start, end);
}

// The handover block itself, and the panel-port lifecycle that triggers it.
const HANDOVER_SOURCE = sliceBetween('const FOCUS_HANDOVER_TTL_MS', '/* Toggle the tab-stop recording');
const ONCONNECT_SOURCE = sliceBetween('chrome.runtime.onConnect.addListener(port => {', '// Navigation kills the injected card');

/* The block's own timings, read out of the same source that is driven below,
   so a changed number updates both sides of every check at once. They are
   read rather than reached for through the vm context because a top-level
   `const` in a vm script is lexically scoped and never becomes a property of
   the context object. */
function timingFromSource(name) {
	const match = HANDOVER_SOURCE.match(new RegExp(`const ${name} = (\\d+);`));
	if (!match) throw new Error(`the worker no longer declares ${name}`);
	return Number(match[1]);
}
const TTL_MS = timingFromSource('FOCUS_HANDOVER_TTL_MS');
const SETTLE_MS = timingFromSource('FOCUS_NUDGE_SETTLE_MS');
const RETURN_MS = timingFromSource('FOCUS_NUDGE_RETURN_MS');

// ---- The harness the sliced worker code runs against ----------------------

/* One ordered log of everything the handover does to the browser, so a check
   can assert not only WHICH calls were made but in what order — the single-tab
   variant is wrong if the temporary tab is removed before the audit tab has
   been re-activated and settled. */
function makeHarness(options) {
	const opts = options || {};
	const log = [];
	// Everything the handover hands to the card's announcement route, in order.
	const announced = [];
	const sessionStore = {};
	let nextTabId = 900;
	// Scripted answers to helper:tab-status, consumed in order; the last one
	// repeats, so a probe-only scenario needs a single entry.
	const focusAnswers = (opts.focusAnswers || []).slice();
	const tabs = (opts.tabs || [{ id: 7, windowId: 1, url: 'https://example.test/' }]).slice();
	const context = {
		console,
		Date,
		Number,
		Math,
		JSON,
		Promise,
		String,
		Array,
		Object,
		log,
		announced,
		sessionStore,
		atSafe: !!opts.atSafe,
		// The tab the on-page card is showing on: 7 (the audit tab) unless a
		// scenario says otherwise.
		cardTabId: opts.cardTabId === undefined ? 7 : opts.cardTabId,
		chrome: {
			storage: {
				session: opts.noSessionStorage ? undefined : {
					get: key => Promise.resolve(key in sessionStore ? { [key]: sessionStore[key] } : {}),
					set: obj => { Object.assign(sessionStore, obj); return Promise.resolve(); },
					remove: key => { delete sessionStore[key]; return Promise.resolve(); },
				},
			},
			tabs: {
				get: id => {
					const tab = tabs.find(t => t.id === id);
					return tab ? Promise.resolve(tab) : Promise.reject(new Error('No tab with that id.'));
				},
				query: query => Promise.resolve(tabs.filter(t => t.windowId === query.windowId)),
				update: (id, props) => {
					log.push(`update:${id}:active=${props.active}`);
					return Promise.resolve(tabs.find(t => t.id === id) || null);
				},
				create: props => {
					const tab = { id: (nextTabId += 1), windowId: props.windowId, url: 'chrome://newtab/' };
					tabs.push(tab);
					log.push(`create:${tab.id}:active=${props.active}`);
					return Promise.resolve(tab);
				},
				remove: id => {
					log.push(`remove:${id}`);
					const idx = tabs.findIndex(t => t.id === id);
					if (idx > -1) tabs.splice(idx, 1);
					return Promise.resolve();
				},
			},
			runtime: { onConnect: { addListener: fn => { context.connectListener = fn; } } },
		},
		// The worker neighbours the sliced code calls.
		activePageTab: () => Promise.resolve(opts.activeTab === undefined ? tabs[0] : opts.activeTab),
		sendToTopFrame: (tabId, message) => {
			log.push(`probe:${tabId}:${message.type}`);
			if (opts.probeThrows) return Promise.reject(new Error('No receiving end.'));
			const answer = focusAnswers.length > 1 ? focusAnswers.shift() : focusAnswers[0];
			if (answer === undefined) return Promise.resolve({ ok: true, recording: false, stops: [] });
			return Promise.resolve({ ok: true, recording: true, stops: [], pageHasFocus: answer });
		},
		assertPageTouchAllowed: () => {
			if (context.atSafe) return Promise.reject(new Error('AT-safe mode is on'));
			return Promise.resolve();
		},
		// Real waits would only make the smoke slow; the ordering they protect
		// is what matters, so each one is logged where it happened.
		sleep: ms => { log.push(`sleep:${ms}`); return Promise.resolve(); },
		setCardCollapsed: () => { log.push('setCardCollapsed'); return Promise.resolve(); },
		hideCardEverywhere: () => { log.push('hideCardEverywhere'); return Promise.resolve(); },
		maybeShowCard: () => { log.push('maybeShowCard'); return Promise.resolve(); },
		// The card-facing route the fallback line travels, and the card tab it
		// is written into.
		ScannerContent,
		notifyGuidedCommand: payload => { announced.push(payload); log.push('announce'); },
		getCardTabId: () => Promise.resolve(context.cardTabId),
		sendToTab: (tabId, message) => { log.push(`send:${tabId}:${message.type}`); return Promise.resolve({ ok: true }); },
	};
	vm.createContext(context);
	vm.runInContext(HANDOVER_SOURCE, context, { filename: 'service-worker.js (focus handover)' });
	vm.runInContext(ONCONNECT_SOURCE, context, { filename: 'service-worker.js (panel port)' });
	return context;
}

// Fire a panel-port connect/disconnect exactly as the browser does.
function disconnectPanelPort(ctx, portName) {
	let disconnect = null;
	// A real port always has onMessage; the panel names its window over it.
	ctx.connectListener({
		name: portName || 'a11y-panel',
		onMessage: { addListener: () => {} },
		onDisconnect: { addListener: fn => { disconnect = fn; } },
	});
	if (!disconnect) return Promise.resolve();
	disconnect();
	// The listener is fire-and-forget; let its promise chain drain.
	return new Promise(resolve => setTimeout(resolve, 0)).then(() => new Promise(resolve => setImmediate(resolve)));
}

// ---- Arming ---------------------------------------------------------------

(async () => {
	{
		const ctx = makeHarness({});
		const armed = await ctx.armFocusHandover();
		check('arming records the audit tab and the moment it was armed',
			armed.armed === true
			&& ctx.sessionStore.focusHandover.tabId === 7
			&& Number.isInteger(ctx.sessionStore.focusHandover.at));
	}
	{
		// A panel over a page that cannot be handed the keyboard back (no page
		// tab at all) arms nothing rather than storing a flag that can only
		// misfire later.
		const ctx = makeHarness({ activeTab: null });
		const armed = await ctx.armFocusHandover();
		check('with no page tab to hand back to, nothing is armed', armed.armed === false && !ctx.sessionStore.focusHandover);
	}
	{
		const ctx = makeHarness({ tabs: [{ id: 7, windowId: 1, url: 'chrome://settings' }] });
		const armed = await ctx.armFocusHandover();
		check('a tab that is not a web page arms nothing', armed.armed === false && !ctx.sessionStore.focusHandover);
	}

	{
		// A browser without session storage cannot carry a flag across a worker
		// eviction, so it arms nothing rather than half-arming.
		const ctx = makeHarness({ noSessionStorage: true });
		const armed = await ctx.armFocusHandover();
		const taken = await ctx.takeArmedFocusHandover();
		check('without session storage nothing is armed and nothing is taken', armed.armed === false && taken === null);
	}

	// ---- The armed flag is single-shot and time-bounded ----

	{
		const ctx = makeHarness({});
		await ctx.armFocusHandover();
		const first = await ctx.takeArmedFocusHandover();
		const second = await ctx.takeArmedFocusHandover();
		check('the armed flag is taken once and cleared', first && first.tabId === 7 && second === null);
	}
	{
		const ctx = makeHarness({});
		ctx.sessionStore.focusHandover = { tabId: 7, at: Date.now() - (TTL_MS + 1000) };
		const taken = await ctx.takeArmedFocusHandover();
		check('a flag older than the TTL is discarded, not acted on', taken === null);
		check('the stale flag is cleared as it is discarded', !ctx.sessionStore.focusHandover);
	}
	{
		const ctx = makeHarness({});
		ctx.sessionStore.focusHandover = { tabId: 7, at: Date.now() - 100 };
		const taken = await ctx.takeArmedFocusHandover();
		check('a flag inside the TTL is acted on', !!taken && taken.tabId === 7);
	}
	check('the TTL comfortably covers a panel close and the disconnect that follows it, without reaching minutes',
		Number.isInteger(TTL_MS) && TTL_MS >= 3000 && TTL_MS <= 60000);

	// ---- The probe decides; the nudge is the exception ----

	{
		const ctx = makeHarness({ focusAnswers: [true] });
		const outcome = await ctx.runFocusHandover(7);
		check('a page that already holds the keyboard is left alone',
			outcome.nudged === false && outcome.pageHasFocus === true
			&& ctx.log.join('|') === 'probe:7:helper:tab-status');
	}
	{
		const ctx = makeHarness({ probeThrows: true });
		const outcome = await ctx.runFocusHandover(7);
		check('a page that cannot answer is not nudged – there is no recorder there to hand back to',
			outcome.nudged === false && outcome.pageHasFocus === null
			&& !ctx.log.some(entry => entry.startsWith('update:')));
	}
	{
		const ctx = makeHarness({
			focusAnswers: [false, true],
			tabs: [{ id: 7, windowId: 1, url: 'https://example.test/' }, { id: 8, windowId: 1, url: 'https://other.test/' }],
		});
		const outcome = await ctx.runFocusHandover(7);
		check('a page without the keyboard gets the away-and-back pair on a sibling tab',
			ctx.log.join('|') === 'probe:7:helper:tab-status|update:8:active=true|update:7:active=true|probe:7:helper:tab-status');
		check('the recovered page is reported as recovered', outcome.nudged === true && outcome.pageHasFocus === true);
	}
	{
		// A tab in another window is not a sibling: switching to it would move
		// the auditor's focus to a different window entirely.
		const ctx = makeHarness({
			focusAnswers: [false, true],
			tabs: [{ id: 7, windowId: 1, url: 'https://example.test/' }, { id: 8, windowId: 2, url: 'https://other.test/' }],
		});
		await ctx.runFocusHandover(7);
		check('a tab in another window is never used as the away tab',
			!ctx.log.includes('update:8:active=true') && ctx.log.some(entry => entry.startsWith('create:')));
	}
	{
		const ctx = makeHarness({ focusAnswers: [false, true] });
		const outcome = await ctx.runFocusHandover(7);
		check('a window holding only the audit tab opens a temporary tab, switches back explicitly, and only then removes it',
			ctx.log.join('|') === [
				'probe:7:helper:tab-status',
				'create:901:active=true',
				`sleep:${SETTLE_MS}`,
				'update:7:active=true',
				`sleep:${RETURN_MS}`,
				'remove:901',
				'probe:7:helper:tab-status',
			].join('|'));
		check('the single-tab variant reports the recovery too', outcome.nudged === true && outcome.pageHasFocus === true);
		check('both settle delays are real waits', SETTLE_MS > 0 && RETURN_MS > 0);
	}
	{
		// Focus genuinely in the omnibox: nothing recovers it, so one nudge is
		// all there is. A retry loop would only churn the auditor's window.
		const ctx = makeHarness({
			focusAnswers: [false, false, false],
			tabs: [{ id: 7, windowId: 1, url: 'https://example.test/' }, { id: 8, windowId: 1, url: 'https://other.test/' }],
		});
		const outcome = await ctx.runFocusHandover(7);
		check('a nudge that did not work is not repeated',
			ctx.log.filter(entry => entry === 'update:8:active=true').length === 1
			&& ctx.log.filter(entry => entry === 'probe:7:helper:tab-status').length === 2);
		check('the failed recovery is reported honestly', outcome.nudged === true && outcome.pageHasFocus === false);
	}
	{
		const ctx = makeHarness({ atSafe: true, focusAnswers: [false] });
		let refused = false;
		try { await ctx.runFocusHandover(7); } catch (err) { refused = /AT-safe/.test(String(err && err.message)); }
		check('AT-safe mode refuses the handover before the page is touched at all',
			refused && ctx.log.length === 0);
	}

	// ---- The panel port's disconnect is the trigger ----

	{
		const ctx = makeHarness({
			focusAnswers: [false, true],
			tabs: [{ id: 7, windowId: 1, url: 'https://example.test/' }, { id: 8, windowId: 1, url: 'https://other.test/' }],
		});
		await ctx.armFocusHandover();
		ctx.log.length = 0;
		await disconnectPanelPort(ctx);
		check('an armed disconnect probes and nudges',
			ctx.log.join('|').startsWith('setCardCollapsed|hideCardEverywhere|probe:7:helper:tab-status|update:8:active=true|update:7:active=true'));
		check('the on-page card is shown only once the tab has stopped moving',
			ctx.log.indexOf('maybeShowCard') === ctx.log.length - 1
			&& ctx.log.indexOf('maybeShowCard') > ctx.log.lastIndexOf('update:7:active=true'));
	}
	{
		// An ordinary panel close: the auditor closed the panel without ever
		// starting a recording, so nothing was armed and nothing may move.
		const ctx = makeHarness({ focusAnswers: [false] });
		await disconnectPanelPort(ctx);
		check('a panel close that armed nothing touches no tab and probes nothing',
			!ctx.log.some(entry => entry.startsWith('probe:') || entry.startsWith('update:') || entry.startsWith('create:')));
		check('the card is still shown after an ordinary panel close', ctx.log.includes('maybeShowCard'));
	}
	{
		const ctx = makeHarness({ focusAnswers: [false] });
		ctx.sessionStore.focusHandover = { tabId: 7, at: Date.now() - (TTL_MS + 5000) };
		await disconnectPanelPort(ctx);
		check('a stale armed flag fires no handover on the next disconnect',
			!ctx.log.some(entry => entry.startsWith('probe:') || entry.startsWith('update:') || entry.startsWith('create:')));
	}
	{
		const ctx = makeHarness({ atSafe: true, focusAnswers: [false] });
		await ctx.armFocusHandover();
		ctx.log.length = 0;
		await disconnectPanelPort(ctx);
		check('a handover refused by AT-safe mode still leaves the card free to show',
			ctx.log.includes('maybeShowCard') && !ctx.log.some(entry => entry.startsWith('update:')));
	}
	{
		const ctx = makeHarness({ focusAnswers: [true] });
		await ctx.armFocusHandover();
		ctx.log.length = 0;
		await disconnectPanelPort(ctx, 'some-other-port');
		check('a port that is not the panel is ignored entirely', ctx.log.length === 0);
	}

	/* ---- The one outcome that is not silent ----

	   The nudge ran and the page still reports the keyboard elsewhere: the
	   recording is on, the auditor's Tab presses are going nowhere, and the
	   panel that would have said so has closed. The line goes to the on-page
	   card. Every other outcome stays silent, as built. */

	{
		const ctx = makeHarness({});
		check('only a nudge that left the keyboard off the page counts as stranded',
			ctx.handoverStrandedTheKeyboard({ nudged: true, pageHasFocus: false }) === true
			&& ctx.handoverStrandedTheKeyboard({ nudged: true, pageHasFocus: true }) === false
			&& ctx.handoverStrandedTheKeyboard({ nudged: false, pageHasFocus: true }) === false
			&& ctx.handoverStrandedTheKeyboard({ nudged: false, pageHasFocus: null }) === false
			&& ctx.handoverStrandedTheKeyboard(null) === false);
	}
	{
		const ctx = makeHarness({
			focusAnswers: [false, false, false],
			tabs: [{ id: 7, windowId: 1, url: 'https://example.test/' }, { id: 8, windowId: 1, url: 'https://other.test/' }],
		});
		await ctx.armFocusHandover();
		ctx.log.length = 0;
		await disconnectPanelPort(ctx);
		check('a stranded keyboard is announced to the on-page card, forced past the quiet gate',
			ctx.announced.length === 1
			&& ctx.announced[0].ok === true
			&& ctx.announced[0].force === true
			&& ctx.announced[0].text === STRANDED_LINE);
		check('the line is spoken only once the card it writes into has been shown',
			orderedIn(ctx.log, 'maybeShowCard', 'announce'));
		check('the tab is remembered so the page can take the line down again',
			!!ctx.sessionStore.handoverNotice && ctx.sessionStore.handoverNotice.tabId === 7);
	}
	{
		const ctx = makeHarness({
			focusAnswers: [false, true],
			tabs: [{ id: 7, windowId: 1, url: 'https://example.test/' }, { id: 8, windowId: 1, url: 'https://other.test/' }],
		});
		await ctx.armFocusHandover();
		await disconnectPanelPort(ctx);
		check('a handover that recovered the keyboard says nothing',
			ctx.announced.length === 0 && !ctx.sessionStore.handoverNotice);
	}
	{
		const ctx = makeHarness({ focusAnswers: [false] });
		await disconnectPanelPort(ctx);
		check('a panel close that armed nothing says nothing', ctx.announced.length === 0);
	}
	{
		const ctx = makeHarness({ atSafe: true, focusAnswers: [false] });
		await ctx.armFocusHandover();
		await disconnectPanelPort(ctx);
		check('a handover refused by AT-safe mode says nothing', ctx.announced.length === 0);
	}
	{
		const ctx = makeHarness({ probeThrows: true });
		await ctx.armFocusHandover();
		await disconnectPanelPort(ctx);
		check('a page that could not be probed at all says nothing',
			ctx.announced.length === 0 && !ctx.sessionStore.handoverNotice);
	}

	// ---- Taking the line down again ----

	{
		const ctx = makeHarness({});
		ctx.sessionStore.handoverNotice = { tabId: 7 };
		await ctx.clearStrandedKeyboardNotice(7);
		check('the page reporting the keyboard back empties the card status region',
			ctx.log.join('|') === 'send:7:card:status-clear' && !ctx.sessionStore.handoverNotice);
		ctx.log.length = 0;
		await ctx.clearStrandedKeyboardNotice(7);
		check('with no line outstanding, nothing is cleared', ctx.log.length === 0);
	}
	{
		const ctx = makeHarness({});
		ctx.sessionStore.handoverNotice = { tabId: 7 };
		await ctx.clearStrandedKeyboardNotice(11);
		check('another tab reporting focus leaves the line where it is',
			ctx.log.length === 0 && !!ctx.sessionStore.handoverNotice);
	}
	{
		// The card moved on to another page: the notice is spent either way,
		// but nothing is written into a card that is not the one that carries
		// the line.
		const ctx = makeHarness({ cardTabId: 11 });
		ctx.sessionStore.handoverNotice = { tabId: 7 };
		await ctx.clearStrandedKeyboardNotice(7);
		check('no status write reaches a card showing on a different page',
			ctx.log.length === 0 && !ctx.sessionStore.handoverNotice);
	}
	{
		const ctx = makeHarness({ focusAnswers: [true] });
		await ctx.armFocusHandover();
		ctx.log.length = 0;
		await disconnectPanelPort(ctx);
		check('a disconnect over a page that already has the keyboard makes no tab call',
			ctx.log.join('|') === 'setCardCollapsed|hideCardEverywhere|probe:7:helper:tab-status|maybeShowCard');
	}

	// ---- Wiring that cannot be sliced out ----

	check('the panel can ask the worker to arm the handover, and arming writes no scan-error state',
		/case 'scanner:focus-handover-arm':\s*\n\s*return respondWith\(armFocusHandover\(\), \{ scanState: false \}\);/.test(worker));

	const shortcut = functionSource('handleGuidedToggleRecording', 'scanner-worker');
	check('the recording shortcut hands the keyboard back after a start that succeeded',
		/await runFocusHandover\(tab\.id\)\.catch\(/.test(shortcut));
	check('the shortcut hands back before it announces, so the announcement lands on a settled tab',
		orderedIn(shortcut, 'runFocusHandover', 'notifyGuidedCommand')
		&& orderedIn(shortcut, "type: 'helper:tab-start'", 'runFocusHandover'));
	check('the shortcut hands nothing back when it STOPS a recording',
		(shortcut.match(/runFocusHandover/g) || []).length === 1);
	// The shortcut can strand the keyboard exactly as a panel close can — it is
	// pressed with the panel focused — so it reports the same outcome the same
	// way, in place of the ordinary start line rather than after it.
	check('the shortcut reads the same stranded outcome the disconnect path does',
		/handoverStrandedTheKeyboard\(handover\)/.test(shortcut)
		&& /rememberStrandedKeyboard\(tab\.id\)/.test(shortcut));
	check('a stranded shortcut start speaks the fallback line instead of the ordinary one',
		/stranded\s*\n?\s*\? ScannerContent\.text\('guided\.recording\.pageNotReached'\)\s*\n?\s*: ScannerContent\.text\('guided\.recording\.startedByShortcut'\)/.test(shortcut)
		&& (shortcut.match(/notifyGuidedCommand/g) || []).length === 1);

	// The page half already broadcasts both events; the worker reads them for
	// one purpose, so the line cannot outlive what it describes.
	check('the worker takes the line down when the page reports the keyboard back',
		/case 'helper:page-focus':\s*\n\s*if \(message\.focused\) \{\s*\n\s*clearStrandedKeyboardNotice\(/.test(worker));
	check('the worker takes the line down when the recording stops',
		/case 'helper:tab-recording':\s*\n\s*if \(!message\.recording\) \{\s*\n\s*clearStrandedKeyboardNotice\(/.test(worker));

	// The panel arms only from the one start that closes it, the tab-stop
	// helper's Start. The dialog card's start keeps the panel, and a tab
	// switch under an open dialog could dismiss the dialog being checked.
	check('the panel arms the handover from exactly one place',
		(panel.match(/^\t+armFocusHandover\(\);$/gm) || []).length === 1);
	const dialogAction = functionSource('handleDialogAction', 'scanner-panel');
	check('the dialog card never arms the handover', dialogAction.length > 200 && !/armFocusHandover/.test(dialogAction));
	check('a standalone window arms nothing, exactly as it closes nothing',
		/function armFocusHandover\(\) \{\s*\n\s*if \(isStandaloneWindow\) return;/.test(panel));

	if (failures) {
		console.error(`${failures} focus-handover smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All focus-handover smoke checks passed.');
	process.exit(0);
})();
