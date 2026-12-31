'use strict';

/* why-test: bug – overlay status misses iframe marks after a worker restart

   Focused smoke for which frames the worker asks when the panel wants to know
   whether anything the Scanner drew is still on the page. A helper can draw
   marks inside an iframe. Chrome discards an idle Manifest V3 worker, and the
   frame list the worker kept in memory goes with it, so the status has to ask
   the page which frames carry the helpers, as Clear page overlay does. Asking
   only the top frame reports a page with iframe marks as clear, and the panel
   then hides Clear page overlay while the marks are still showing.

   The service worker as a whole cannot be loaded in Node (it needs the live
   chrome.* surface and importScripts), so the blocks under test are cut out
   of the real worker source and run in a vm context. Only chrome.* is faked,
   as a page with a top frame and one iframe; the tab lookup and the AT-safe
   gate are stubbed neighbours. A restart is a fresh context over the same
   page.

   Run: node extension/tests/smoke_overlay_status_frames.js */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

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

function sliceBetween(startMark, endMark) {
	const start = worker.indexOf(startMark);
	const end = worker.indexOf(endMark, start + 1);
	if (start < 0 || end <= start) throw new Error(`the worker no longer contains ${startMark} … ${endMark}`);
	return worker.slice(start, end);
}

// The frame list, the helper injection and frame messaging; then Clear page
// overlay, the frame resolution it uses and the overlay status.
const FRAMES_SOURCE = sliceBetween('const helperFrameIds = new Map();', '// ---- Screenshot capture and cropping ----');
const OVERLAY_SOURCE = sliceBetween('async function clearPageOverlay()', '/* ---- Page-state offers');

const TAB_ID = 7;
const IFRAME_ID = 5;

/* A page with a top frame and one iframe. Each frame records whether the
   helpers are loaded in it and whether they have marks drawn. The content
   script lives in the top frame and has nothing drawn. */
function makePage() {
	return {
		frames: { 0: { loaded: false, marks: false }, [IFRAME_ID]: { loaded: false, marks: false } },
		injections: [],
	};
}

function makeChrome(page) {
	return {
		tabs: {
			onRemoved: { addListener() {} },
			async sendMessage(tabId, message, options) {
				const frameId = options && typeof options.frameId === 'number' ? options.frameId : 0;
				const frame = page.frames[frameId];
				if (message.type === 'scanner:overlay-drawn') {
					if (frameId !== 0) throw new Error('Could not establish connection. Receiving end does not exist.');
					return { drawn: false };
				}
				if (!frame || !frame.loaded) throw new Error('Could not establish connection. Receiving end does not exist.');
				if (message.type === 'helper:overlay-status') return { drawn: frame.marks };
				if (message.type === 'helper:clear') { frame.marks = false; return { ok: true }; }
				return { ok: true };
			},
		},
		scripting: {
			async executeScript({ target, func, files }) {
				if (target.tabId !== TAB_ID) throw new Error('No tab with that id.');
				if (files) {
					const frameIds = target.frameIds || [0];
					page.injections.push(frameIds.slice());
					frameIds.forEach(frameId => { page.frames[frameId].loaded = true; });
					return [];
				}
				if (func) {
					const frameIds = target.allFrames ? Object.keys(page.frames).map(Number) : (target.frameIds || [0]);
					return frameIds.map(frameId => ({ frameId, result: page.frames[frameId].loaded }));
				}
				return [];
			},
		},
	};
}

// One worker lifetime over the page. A fresh call is a restarted worker.
function startWorker(page) {
	const context = {
		console,
		Promise,
		Map,
		Array,
		Object,
		Error,
		HELPER_FILES: ['shared/helpers.js', 'content/helpers.js'],
		chrome: makeChrome(page),
		async assertPageTouchAllowed() {},
		async clearDisplay() {},
		takePageTurn: action => action(),
		async activeScannableTab() { return { id: TAB_ID, url: 'https://example.test/' }; },
	};
	vm.createContext(context);
	return vm.runInContext(`${FRAMES_SOURCE}\n${OVERLAY_SOURCE}\n;({ ensureHelperScript, clearPageOverlay, pageOverlayStatus });`, context);
}

(async () => {
	// ---- The worker that injected the helpers knows which frames carry them ----

	const page = makePage();
	let sw = startWorker(page);
	await sw.ensureHelperScript(TAB_ID);
	check('the helpers are injected into the iframe as well as the top frame',
		page.frames[0].loaded && page.frames[IFRAME_ID].loaded);
	page.frames[IFRAME_ID].marks = true;
	const before = await sw.pageOverlayStatus();
	check('marks drawn in the iframe report the page as drawn', before.ok === true && before.drawn === true);

	// ---- After a restart the status asks the page, as clearing does ----

	sw = startWorker(page);
	const injectionsBefore = page.injections.length;
	const after = await sw.pageOverlayStatus();
	check('after a worker restart, marks drawn in the iframe still report the page as drawn',
		after.ok === true && after.drawn === true);
	check('the status injects nothing into the page', page.injections.length === injectionsBefore);

	// ---- The probe does not make a clear page read as drawn ----

	await sw.clearPageOverlay();
	check('Clear page overlay takes the iframe marks off after a restart', page.frames[IFRAME_ID].marks === false);
	const cleared = await sw.pageOverlayStatus();
	check('a page with nothing drawn reports nothing drawn after a restart', cleared.ok === true && cleared.drawn === false);

	const bare = makePage();
	const fresh = startWorker(bare);
	const untouched = await fresh.pageOverlayStatus();
	check('a page the helpers were never injected into reports nothing drawn', untouched.drawn === false);
	check('and the status leaves that page without the helpers',
		bare.injections.length === 0 && !bare.frames[0].loaded && !bare.frames[IFRAME_ID].loaded);

	if (failures) {
		console.error(`${failures} overlay status frame smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All overlay status frame smoke checks passed.');
	process.exit(0);
})();
