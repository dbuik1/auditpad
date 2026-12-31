'use strict';

/* Focused smoke for the focus-card command and the card tab's lifetime.

   Two worker behaviours are driven here:

   - the guided-focus-card command puts the keyboard in the on-page card. A
     card that is missing, or showing on a tab the auditor is not looking at,
     is re-shown on the active tab and tried once more before the command
     refuses — and the keyboard is never sent to a background tab's card,
     where the auditor could not see where it went;
   - a closed tab clears the stored card tab id, so nothing later chases a tab
     that has closed.

   The service worker as a whole cannot be loaded in Node (it needs the live
   chrome.* surface and importScripts), so the blocks under test are cut out of
   the real worker source and run in a vm context against stubbed chrome.* and
   stubbed neighbours. The code driven here is therefore the shipped code, not
   a model of it.

   Run: node extension/tests/smoke_focus_card_command.js */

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
const ScannerContent = require('../shared/copy.js');

function sliceBetween(startMark, endMark) {
	const start = worker.indexOf(startMark);
	const end = worker.indexOf(endMark, start + 1);
	if (start < 0 || end <= start) throw new Error(`the worker no longer contains ${startMark} … ${endMark}`);
	return worker.slice(start, end);
}

const FOCUS_SOURCE = sliceBetween('async function activeCardTabId', '\nasync function notifyCardFocusRefusal');
const TAB_CLEANUP_SOURCE = sliceBetween('// A closed tab takes its card with it', '/* The element walker');
const REFUSAL = ScannerContent.text('card.focusUnavailable');

/* The harness: one card tab id in session-style storage, an active tab, and a
   scripted answer for each tab the focus message is sent to.

   `showsOn` is what maybeShowCard would leave behind — the tab the card ends
   up on, or null where every gate refuses (panel open, AT-safe, a page the
   card cannot reach). */
function makeHarness(options) {
	const opts = options || {};
	const log = [];
	const announced = [];
	const context = {
		console,
		Promise,
		String,
		Boolean,
		Object,
		Array,
		log,
		announced,
		ScannerContent,
		cardTabId: opts.cardTabId === undefined ? null : opts.cardTabId,
		chrome: {
			tabs: { onRemoved: { addListener: fn => { context.tabRemovedListener = fn; } } },
		},
		activePageTab: () => {
			log.push('activePageTab');
			if (opts.activeTabThrows) return Promise.reject(new Error('No window to ask.'));
			return Promise.resolve(opts.activeTab === undefined ? { id: 7, url: 'https://example.test/' } : opts.activeTab);
		},
		maybeShowCard: () => {
			log.push('maybeShowCard');
			const shows = opts.showsOn === undefined ? null : opts.showsOn;
			if (shows) context.cardTabId = shows;
			return Promise.resolve();
		},
		getCardTabId: () => Promise.resolve(context.cardTabId),
		panelSettingsSnapshot: async () => ({ experimentalPageCard: opts.enabled !== false }),
		setCardTabId: tabId => { context.cardTabId = tabId || null; log.push(`setCardTabId:${tabId || 'null'}`); return Promise.resolve(); },
		sendToTab: (tabId, message) => {
			log.push(`send:${tabId}:${message.type}`);
			const answers = opts.focusAnswers || {};
			const answer = Object.prototype.hasOwnProperty.call(answers, tabId) ? answers[tabId] : true;
			if (answer === 'throw') return Promise.reject(new Error('No receiving end.'));
			return Promise.resolve({ ok: !!answer });
		},
		notifyCardFocusRefusal: async error => { announced.push({ ok: false, error }); log.push('announce'); },
	};
	vm.createContext(context);
	vm.runInContext(FOCUS_SOURCE, context, { filename: 'service-worker.js (focus card command)' });
	vm.runInContext(TAB_CLEANUP_SOURCE, context, { filename: 'service-worker.js (card tab cleanup)' });
	return context;
}

// The cleanup listener is fire-and-forget; let its promise chain drain.
function drain() {
	return new Promise(resolve => setTimeout(resolve, 0)).then(() => new Promise(resolve => setImmediate(resolve)));
}

(async () => {
	{
		const ctx = makeHarness({ cardTabId: 7, enabled: false });
		await ctx.handleGuidedFocusCard();
		check('the focus command explains the opt-in without focusing or showing a card',
			ctx.announced.length === 1 && ctx.announced[0].error === ScannerContent.text('card.focusOff')
			&& !ctx.log.some(entry => entry === 'maybeShowCard' || entry.includes('card:focus')));
	}

	// ---- The card is already in front of the auditor ----

	{
		const ctx = makeHarness({ cardTabId: 7 });
		await ctx.handleGuidedFocusCard();
		check('a card on the active tab is focused without re-showing anything',
			ctx.log.indexOf('send:7:card:focus') > -1 && ctx.log.indexOf('maybeShowCard') === -1);
		check('a focused card announces no refusal', ctx.announced.length === 0);
	}

	// ---- Nothing stored: show the card, then focus it ----

	{
		const ctx = makeHarness({ cardTabId: null, showsOn: 7 });
		await ctx.handleGuidedFocusCard();
		check('with no card stored the card is shown on the active tab and then focused',
			ctx.log.indexOf('maybeShowCard') > -1 && ctx.log.indexOf('send:7:card:focus') > -1);
		check('showing and focusing announces no refusal', ctx.announced.length === 0);
	}

	// ---- A card on a background tab is never focused ----

	{
		// The stored card is on tab 4; the auditor is looking at tab 7, and
		// nothing can be shown there.
		const ctx = makeHarness({ cardTabId: 4, activeTab: { id: 7, url: 'https://example.test/' }, showsOn: null });
		await ctx.handleGuidedFocusCard();
		check('a background tab\'s card is never sent the focus message',
			!ctx.log.some(entry => entry === 'send:4:card:focus'));
		check('a background tab\'s card is re-shown on the active tab first',
			ctx.log.indexOf('maybeShowCard') > -1);
		check('with nothing showable on the active tab the command refuses out loud',
			ctx.announced.length === 1 && ctx.announced[0].ok === false && ctx.announced[0].error === REFUSAL);
	}
	{
		const ctx = makeHarness({ cardTabId: 4, activeTab: { id: 7, url: 'https://example.test/' }, showsOn: 7 });
		await ctx.handleGuidedFocusCard();
		check('a card re-shown on the active tab takes the keyboard, and the background tab never does',
			ctx.log.indexOf('send:7:card:focus') > -1 && !ctx.log.some(entry => entry === 'send:4:card:focus'));
		check('the recovered focus announces no refusal', ctx.announced.length === 0);
	}

	// ---- The tab is right but the card is not shown ----

	{
		// A navigation the re-show listener missed: the stored tab is the
		// active one, but nothing answers there until the card is re-shown.
		let shown = false;
		const ctx = makeHarness({
			cardTabId: 7,
			showsOn: 7,
			focusAnswers: { 7: 'throw' },
		});
		ctx.maybeShowCard = () => { shown = true; ctx.log.push('maybeShowCard'); return Promise.resolve(); };
		ctx.sendToTab = (tabId, message) => {
			ctx.log.push(`send:${tabId}:${message.type}`);
			return shown ? Promise.resolve({ ok: true }) : Promise.reject(new Error('No receiving end.'));
		};
		await ctx.handleGuidedFocusCard();
		check('a card that has gone from its own tab is re-shown and the focus message retried once',
			ctx.log.filter(entry => entry === 'send:7:card:focus').length === 2 && ctx.log.indexOf('maybeShowCard') > -1);
		check('the retry that lands announces no refusal', ctx.announced.length === 0);
	}
	{
		const ctx = makeHarness({ cardTabId: 7, showsOn: 7, focusAnswers: { 7: false } });
		await ctx.handleGuidedFocusCard();
		check('a card that never answers refuses once, after one retry',
			ctx.announced.length === 1 && ctx.announced[0].error === REFUSAL
			&& ctx.log.filter(entry => entry === 'send:7:card:focus').length === 2);
	}

	// ---- The active tab cannot be resolved ----

	{
		// No active tab to compare against: the stored card is still tried,
		// rather than the command refusing on a lookup failure alone.
		const ctx = makeHarness({ cardTabId: 7, activeTab: null });
		await ctx.handleGuidedFocusCard();
		check('with no active tab resolved the stored card is still tried',
			ctx.log.indexOf('send:7:card:focus') > -1 && ctx.announced.length === 0);
	}
	{
		const ctx = makeHarness({ cardTabId: 7, activeTabThrows: true });
		await ctx.handleGuidedFocusCard();
		check('an active-tab lookup that throws does not take the command down with it',
			ctx.log.indexOf('send:7:card:focus') > -1 && ctx.announced.length === 0);
	}

	// ---- A closed tab clears the stored card tab ----

	{
		const ctx = makeHarness({ cardTabId: 7 });
		check('the worker registers a tab-removal listener', typeof ctx.tabRemovedListener === 'function');
		ctx.tabRemovedListener(7);
		await drain();
		check('closing the card\'s tab clears the stored card tab id', ctx.cardTabId === null);
	}
	{
		const ctx = makeHarness({ cardTabId: 7 });
		ctx.tabRemovedListener(4);
		await drain();
		check('closing any other tab leaves the stored card tab id alone', ctx.cardTabId === 7);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nFocus-card command checks passed');
	process.exit(failures ? 1 : 0);
})().catch(err => { console.error('UNCAUGHT:', (err && err.stack) || err); process.exit(2); });
