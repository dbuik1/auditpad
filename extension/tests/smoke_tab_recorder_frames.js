'use strict';

/* Smoke test for extension/content/helpers.js across frames — the tab-stop
   recorder's cross-frame contract.
   Run with: node extension/tests/smoke_tab_recorder_frames.js

   focusin does not cross a browsing-context boundary, so a top-frame-only
   recorder never sees a tab stop inside a cookie banner, an embedded form or
   a video player, and the recorded order is not the order the auditor's
   keyboard took. The helper therefore runs in every frame: each frame
   instruments its own document and draws its own badges in its own
   coordinates, and the TOP frame holds the one aggregated sequence that the
   panel and the guided review read.

   Two jsdom windows stand in for a top frame and a child frame, wired
   together by a stub of the worker's two relay routes
   (scanner:helper-frame-relay addresses the top frame,
   scanner:helper-frame-broadcast addresses every frame). What that CANNOT
   prove is that Chrome delivers focusin to a real cross-origin frame's
   content script, or that chrome.scripting reaches every frame of a real
   page — those need an unpacked extension in a browser, which is what
   smoke_tab_recorder_browser.js does.

   FRAME ENTRY IS MODELLED ON THE REAL BROWSER, not on jsdom's convenience.
   Measured in Chromium 140 (Playwright build 1194, headless=new, Linux) and
   pinned by smoke_tab_recorder_browser.js: focus crossing into a child
   browsing context fires NO focus and NO focusin on the frame element in the
   parent document. The parent's window fires blur, and by then
   document.activeElement is already the frame element. jsdom has no frame
   tree, and calling .focus() on its <iframe> element fires a focusin the real
   browser never sends — modelling entry that way is what let a recorder that
   silently swallowed whole frames pass this file. `enterFrame` below does
   what Chromium does instead.

   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. */

const path = require('path');
const fs = require('fs');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const HELPERS_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'content', 'helpers.js'), 'utf8');
const OVERLAY_ID = '__a11y-scanner-helper-overlay';

// Everything each frame sent to the extension: panel broadcasts and the
// cross-frame relay/broadcast envelopes alike.
const frames = [];

function makeFrame(name, html, url, isTop) {
	const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
	const { window } = dom;
	window.ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
	window.ScannerTargetSize = require(path.join(__dirname, '..', 'shared', 'target-size.js'));
	window.ScannerStructure = require(path.join(__dirname, '..', 'shared', 'structure.js'));
	window.ScannerPalette = require(path.join(__dirname, '..', 'shared', 'palette.js'));
	window.ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
	window.ScannerKeyboard = require(path.join(__dirname, '..', 'shared', 'keyboard-bindings.js'));
	window.scrollTo = () => {};
	// A child frame is a frame whose window is not window.top. jsdom has no
	// real frame tree, so the identity check is what gets faked here.
	if (!isTop) dom.reconfigure({ windowTop: { notThisWindow: true } });

	const frame = { name, dom, window, document: window.document, sent: [], listener: null, isTop };
	/* jsdom cannot put focus inside a frame, so the document's activeElement
	   is made overridable: entering a frame forces it to the frame element,
	   exactly as the browser leaves it, and any ordinary focus clears it. */
	const realActiveElement = Object.getOwnPropertyDescriptor(window.Document.prototype, 'activeElement');
	let forcedActive = null;
	Object.defineProperty(window.document, 'activeElement', {
		configurable: true,
		get() { return forcedActive || realActiveElement.get.call(window.document); },
	});
	frame.forceActive = el => { forcedActive = el; };
	frame.clearForcedActive = () => { forcedActive = null; };
	window.chrome = {
		runtime: {
			sendMessage(message) {
				frame.sent.push(message);
				return route(message);
			},
			onMessage: { addListener(fn) { frame.listener = fn; } },
		},
	};
	window.eval(HELPERS_SOURCE);
	if (!frame.listener) {
		console.error(`FAIL: content/helpers.js registered no message listener in the ${name} frame.`);
		process.exit(1);
	}
	frames.push(frame);
	return frame;
}

// Deliver a message to one frame's in-page listener, resolving whatever it
// answers (the real path is chrome.tabs.sendMessage with a frameId).
function deliver(frame, message) {
	let response;
	frame.listener(message, {}, r => { response = r; });
	return response;
}

/* The worker's two relay routes, stubbed. Asynchronous on purpose: a real
   relay is two IPC hops, and the recorder must not depend on it being
   instant. `relayHold` parks the next relay so a late arrival can be
   exercised. */
let relayHold = null;
function route(message) {
	if (!message || typeof message.type !== 'string') return Promise.resolve(undefined);
	if (message.type === 'scanner:helper-frame-relay') {
		const run = () => Promise.resolve(deliver(top, message.message));
		if (relayHold) {
			const held = relayHold;
			relayHold = null;
			return held.gate.then(run);
		}
		return Promise.resolve().then(run);
	}
	if (message.type === 'scanner:helper-frame-broadcast') {
		return Promise.resolve().then(() => {
			frames.forEach(frame => deliver(frame, message.message));
			return { ok: true };
		});
	}
	return Promise.resolve({ ok: true });
}

const settle = () => new Promise(resolve => setTimeout(resolve, 10));

// Focus only fires when it MOVES, so each block starts from nothing focused
// anywhere — otherwise a re-focus of the element already holding focus would
// silently record nothing.
function resetFocus() {
	frames.forEach(frame => {
		frame.clearForcedActive();
		const el = frame.document.activeElement;
		if (el && typeof el.blur === 'function') el.blur();
	});
}

/* Focus lands on an ordinary element of `frame`'s own document. */
function focusIn(frame, id) {
	frame.clearForcedActive();
	frame.document.getElementById(id).focus();
}

/* Focus crosses out of `frame` into the child browsing context that
   `frameElementId` hosts. What the browser gives the parent is a window blur
   with document.activeElement already moved to the frame element — no focus
   event on the frame element itself, ever (see the file header). */
function enterFrame(frame, frameElementId) {
	const el = frame.document.getElementById(frameElementId);
	frame.forceActive(el);
	frame.window.dispatchEvent(new frame.window.Event('blur'));
}

const top = makeFrame(
	'top',
	'<!DOCTYPE html><html><body><main><a id="top-a" href="#1">Before</a><iframe id="widget" src="https://widget.test/"></iframe><a id="top-b" href="#2">After</a></main></body></html>',
	'https://example.test/page',
	true
);
const child = makeFrame(
	'child',
	'<!DOCTYPE html><html><body><button id="child-btn">Accept</button><input id="child-input"></body></html>',
	'https://widget.test/',
	false
);

// Panel-facing messages only — the relay envelopes are plumbing.
function panelMessages(frame, type) {
	return frame.sent.filter(m => m && m.type === type);
}

function stopsInTop() {
	const status = deliver(top, { type: 'helper:tab-status' });
	return (status && status.stops) || [];
}

/* A stop as it reaches the aggregator from a frame these two jsdom windows do
   not model — a frame nested inside the child frame. Only the fields the
   aggregator reads matter. */
function relayedStop(frameToken, selector, frameEntry, at) {
	return {
		uid: `${frameToken}:1`,
		frame: frameToken,
		at,
		frameEntry,
		order: 0,
		selector,
		tag: frameEntry ? 'iframe' : 'button',
		rect: { x: 0, y: 0, width: 0, height: 0 },
	};
}

function badgeNumbers(frame) {
	const root = frame.document.getElementById(OVERLAY_ID);
	if (!root) return [];
	// The number alone: a flagged stop's badge adds an issue mark after it,
	// which smoke_tab_recorder_browser.js pins.
	return Array.from(root.querySelectorAll('[data-a11y-tab-badges] > div')).map(el => el.textContent.replace(/!$/, ''));
}

(async () => {
	// ---- Start reaches every frame ----
	const startTop = deliver(top, { type: 'helper:tab-start', explicit: true, resetPageTabStart: true });
	const startChild = deliver(child, { type: 'helper:tab-start', explicit: true, resetPageTabStart: true });
	check('the start is accepted in the top frame', !!(startTop && startTop.ok));
	check('the start is accepted in the child frame', !!(startChild && startChild.ok));
	check('only the top frame broadcasts the recorder state to the panel',
		panelMessages(top, 'helper:tab-recording').length === 1
		&& panelMessages(child, 'helper:tab-recording').length === 0);

	// ---- A focus in the child frame lands in the right sequence position ----
	focusIn(top, 'top-a');
	await settle();
	focusIn(child, 'child-btn');
	await settle();
	focusIn(child, 'child-input');
	await settle();
	focusIn(top, 'top-b');
	await settle();

	let stops = stopsInTop();
	check('every frame\'s stops aggregate into one sequence in the top frame', stops.length === 4);
	check('the sequence is numbered 1..n with no gaps',
		stops.every((s, i) => s.order === i + 1));
	check('the child frame\'s stops sit between the top frame\'s, in keyboard order',
		stops.map(s => s.selector).join('|') === '#top-a|#child-btn|#child-input|#top-b');
	check('a child-frame stop carries the frame identity that keys its updates',
		!!stops[1].uid && stops[1].frame === stops[2].frame && stops[1].frame !== stops[0].frame);

	// ---- Badges are drawn per document, never into the wrong one ----
	check('the top frame badges only the stops it recorded itself',
		badgeNumbers(top).join(',') === '1,4');
	check('the child frame badges its own stops with the aggregated numbers',
		badgeNumbers(child).join(',') === '2,3');

	// ---- A stop left out of the kept recording leaves the page's drawing too ----
	const shown = frame => Array.from(frame.document.getElementById(OVERLAY_ID).querySelectorAll('[data-a11y-tab-badges] > div'))
		.filter(el => el.style.visibility !== 'hidden').map(el => el.textContent.replace(/!$/, '')).join(',');
	const keep = removed => [top, child].forEach(frame => deliver(frame, { type: 'helper:tab-keep', removed }));
	keep([stops[3].uid, stops[1].uid]);
	check('a removed stop takes its badge off in the frame that drew it', shown(top) === '1' && shown(child) === '3');
	keep([]);
	check('putting it back shows the badge again', shown(top) === '1,4' && shown(child) === '2,3');

	// ---- The panel sees one live stream of stops ----
	const events = panelMessages(top, 'helper:tab-event').map(m => m.stop);
	check('the panel receives one tab-event per stop, from the aggregating frame only',
		events.length === 4 && panelMessages(child, 'helper:tab-event').length === 0);
	check('the panel\'s tab-events carry the aggregated order',
		events.map(s => s.order).join(',') === '1,2,3,4');

	// ---- Late-resolved evidence still finds its stop ----
	const updates = panelMessages(top, 'helper:tab-update');
	check('late signals about a stop are keyed by uid, not by position',
		updates.length > 0 && updates.every(u => typeof u.uid === 'string' && u.uid));
	const childUid = stops[1].uid;
	check('a child frame\'s late signal reaches the panel through the aggregator',
		updates.some(u => u.uid === childUid));
	check('the aggregate keeps the child frame\'s late signal, so a reopened panel restores it',
		stops[1].focusStyleChanged !== null);

	// ---- The doorway the parent records is not a second stop ----
	// The parent notes that focus went into one of its frames. Once the frame
	// reports a stop of its own, keeping both would insert a stop the
	// auditor's keyboard never made.
	resetFocus();
	deliver(top, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	deliver(child, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	focusIn(top, 'top-a');
	await settle();
	enterFrame(top, 'widget');
	await settle();
	check('the parent records a doorway when focus crosses into one of its frames',
		stopsInTop().map(s => s.selector).join('|') === '#top-a|#widget'
		&& stopsInTop()[1].frameEntry === true);
	focusIn(child, 'child-btn');
	await settle();
	stops = stopsInTop();
	check('the parent\'s doorway stop is dropped once the frame reports for itself',
		stops.map(s => s.selector).join('|') === '#top-a|#child-btn');
	check('the sequence is renumbered after the drop', stops.map(s => s.order).join(',') === '1,2');
	check('the dropped stop\'s badge is removed from the parent\'s own overlay',
		badgeNumbers(top).join(',') === '1');
	check('the child frame\'s badge takes the number the drop freed',
		badgeNumbers(child).join(',') === '2');
	check('the panel is resynced with the whole sequence when it is re-ordered',
		(panelMessages(top, 'helper:tab-recording').pop() || {}).stops.length === 2);

	// ---- A frame the Scanner cannot see inside still shows as a stop ----
	resetFocus();
	deliver(top, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	deliver(child, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	focusIn(top, 'top-a');
	await settle();
	enterFrame(top, 'widget');
	await settle();
	focusIn(top, 'top-b');
	await settle();
	check('a frame that never reports leaves its doorway in the recording',
		stopsInTop().map(s => s.selector).join('|') === '#top-a|#widget|#top-b');

	// ---- Focus two frames down gives up every doorway on the way ----
	// Each browsing context the keyboard passes through records a doorway of
	// its own, so a control inside a nested frame arrives behind two of them.
	// The middle frame reporting its own doorway is already proof that focus
	// crossed the outer one, so each doorway replaces the one before it and
	// the real stop finally replaces them all. The middle frame's doorway and
	// the deep stop are relays this pair of jsdom windows has no third frame
	// to send, so they are handed to the aggregator directly.
	resetFocus();
	deliver(top, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	deliver(child, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	focusIn(top, 'top-a');
	await settle();
	enterFrame(top, 'widget');
	await settle();
	const nestedAt = Date.now();
	deliver(top, { type: 'helper:tab-adopt', stop: relayedStop('f-middle', '#inner-widget', true, nestedAt) });
	await settle();
	check('the deeper doorway replaces the one it came through, which has served its purpose',
		stopsInTop().map(s => s.selector).join('|') === '#top-a|#inner-widget');
	deliver(top, { type: 'helper:tab-adopt', stop: relayedStop('f-deep', '#deep-btn', false, nestedAt + 1) });
	await settle();
	check('a stop two frames down gives up every doorway it passed through',
		stopsInTop().map(s => s.selector).join('|') === '#top-a|#deep-btn');

	// ---- A doorway that loses the race to the stop it leads to ----
	// A doorway and the frame's first stop are one focus move and routinely
	// share a millisecond, and they travel as two independent relays. The
	// doorway must give way whichever of the pair reaches the aggregator
	// second — the browser smoke caught one surviving beside its own stop.
	resetFocus();
	deliver(top, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	deliver(child, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	focusIn(top, 'top-a');
	await settle();
	const tiedAt = Date.now();
	deliver(top, { type: 'helper:tab-adopt', stop: relayedStop('f-deep', '#deep-btn', false, tiedAt) });
	await settle();
	const lateDoorway = deliver(top, { type: 'helper:tab-adopt', stop: relayedStop('f-middle', '#inner-widget', true, tiedAt) });
	await settle();
	check('a doorway arriving after the stop inside its frame is refused outright',
		!!lateDoorway && lateDoorway.order === 0 && lateDoorway.dropped === true);
	check('a doorway that lost the race leaves no stop behind it',
		stopsInTop().map(s => s.selector).join('|') === '#top-a|#deep-btn');

	// ---- Ordering does not depend on when a relay arrives ----
	// The child's stop happens first but is held in flight until after the
	// top frame has recorded and numbered a later one.
	resetFocus();
	deliver(top, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	deliver(child, { type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	let release;
	relayHold = { gate: new Promise(resolve => { release = resolve; }) };
	focusIn(child, 'child-btn');
	await settle();
	check('a held relay leaves the aggregator with nothing yet', stopsInTop().length === 0);
	focusIn(top, 'top-b');
	await settle();
	check('the top frame numbers its own stop while the relay is still in flight',
		stopsInTop().length === 1 && stopsInTop()[0].selector === '#top-b');
	release();
	await settle();
	stops = stopsInTop();
	check('a late-arriving stop takes the position its focus instant earns, not its arrival order',
		stops.map(s => s.selector).join('|') === '#child-btn|#top-b');
	check('the stops either side of a late arrival are renumbered',
		stops.map(s => s.order).join(',') === '1,2');
	check('the badge the top frame already drew is re-labelled after the renumber',
		badgeNumbers(top).join(',') === '2');

	// ---- Stop and clear reach every frame ----
	const stoppedTop = deliver(top, { type: 'helper:tab-stop' });
	deliver(child, { type: 'helper:tab-stop' });
	check('the top frame\'s stop response carries the whole page\'s sequence',
		!!stoppedTop && stoppedTop.ok && stoppedTop.stops.length === 2);
	const beforeStopped = stopsInTop().length;
	resetFocus();
	focusIn(child, 'child-input');
	await settle();
	check('a stopped child frame records nothing more', stopsInTop().length === beforeStopped);

	deliver(top, { type: 'helper:clear' });
	deliver(child, { type: 'helper:clear' });
	check('clear removes the overlay in every frame',
		!top.document.getElementById(OVERLAY_ID) && !child.document.getElementById(OVERLAY_ID));
	check('clear leaves the recorded stops readable for the guided review',
		stopsInTop().length === beforeStopped);

	// ---- Re-enacting a stop runs in the frame that recorded it ----
	// A selector recorded inside a frame means nothing in another document,
	// and acting on it there could move focus to whatever happened to match.
	const childOwned = stopsInTop().find(s => s.selector === '#child-btn');
	const disowned = deliver(top, { type: 'helper:focus-element', selector: '#child-btn', frame: childOwned.frame });
	check('a frame disowns a stop another frame recorded, and touches nothing',
		!!disowned && disowned.ok === false && disowned.notThisFrame === true);
	const owned = deliver(child, { type: 'helper:focus-element', selector: '#child-btn', frame: childOwned.frame });
	check('the frame that recorded the stop re-enacts it',
		!!owned && owned.ok === true && child.document.activeElement === child.document.getElementById('child-btn'));
	check('a request with no frame named is still answered by the frame asked',
		(deliver(top, { type: 'helper:focus-element', selector: '#top-a' }) || {}).ok === true);

	// ---- The tabbable census leaves frame elements to their own frames ----
	// jsdom lays nothing out, so the census's visibility test needs a rect.
	top.window.Element.prototype.getClientRects = function () { return [{ width: 100, height: 20 }]; };
	top.window.Element.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20, x: 0, y: 0 }; };
	const census = deliver(top, { type: 'helper:tab-expected' });
	check('the expected-tabbables census skips the frame element itself',
		!!census && census.ok && !census.tabbables.some(t => t.tag === 'iframe'));
	check('the census still lists the top frame\'s own controls',
		!!census && census.tabbables.some(t => t.selector === '#top-a'));


	if (failures) {
		console.error(`${failures} cross-frame tab-recorder smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All cross-frame tab-recorder smoke checks passed.');
	process.exit(0);
})();
