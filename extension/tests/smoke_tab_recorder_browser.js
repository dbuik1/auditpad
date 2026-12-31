'use strict';

/* Real-browser smoke test for the multi-frame tab-stop recorder.
   Run with: node extension/tests/smoke_tab_recorder_browser.js

   The jsdom smokes (smoke_tab_recorder_frames.js, smoke_helper_frames_worker.js)
   model the cross-frame contract, but jsdom has no frame tree, no focus
   controller and no renderer processes, so they can only prove what their own
   model asserts. This one loads the UNPACKED EXTENSION into a temporary
   Chromium profile, opens a framed page, and drives real Tab keystrokes through
   the browser's own focus controller. Nothing about the recorder is stubbed:
   real per-frame injection, the real service worker, the real relay routes.

   The ground truth is taken from the browser, not from the Scanner: after every
   keystroke the harness walks document.activeElement down through the frame
   tree (attaching to out-of-process frames as their own targets, since a
   cross-origin frame is invisible to the top document) and records where the
   keyboard actually is. The Scanner's aggregated sequence has to equal that.

   Observed focus behaviour this pins (Chromium 140 / Playwright build 1194,
   headless=new, Linux):
     - Focus moving into a child browsing context fires NO focus and NO focusin
       on the frame element in the parent document — not for Tab, not for
       Shift+Tab, not for a click, not for a programmatic focus of a descendant.
       All the parent sees is its own window blur, by which time
       document.activeElement is already the frame element.
     - A frame element whose content holds nothing focusable IS a tab stop, and
       reaches focus the same silent way.
     - Focus reaches a frame's content directly: an iframe with tabindex="0" and
       focusable content is not a separate stop before its content.

   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke test convention. Needs a local Chromium-family browser
   (see AGENTS.md, Verification). */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension, until } = require('./helpers/browser-smoke.js');

const EXTENSION_DIR = path.join(__dirname, '..');
const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'tab-recorder-frames');
const ORIGIN_PLACEHOLDER = '__OTHER_ORIGIN__';

let failures = 0;
function check(label, condition, detail) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

function checkSequence(label, expected, actual) {
	check(label, expected.join('|') === actual.join('|'),
		`keyboard: ${expected.join(' | ')}\n      recorded: ${actual.join(' | ')}`);
}

// ---- Fixture server ----------------------------------------------------

/* Two servers on two host names. `localhost` and `127.0.0.1` are different
   sites, so frames served from the second one become out-of-process frames of
   a page served from the first. */
function startServer(host, otherOrigin) {
	const server = http.createServer((req, res) => {
		const name = path.basename(decodeURIComponent(req.url.split('?')[0])) || 'top.html';
		const file = path.join(FIXTURE_DIR, name);
		if (!file.startsWith(FIXTURE_DIR) || !fs.existsSync(file)) {
			res.statusCode = 404;
			res.end('not a fixture');
			return;
		}
		let body = fs.readFileSync(file, 'utf8');
		if (otherOrigin) body = body.split(ORIGIN_PLACEHOLDER).join(otherOrigin());
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(body);
	});
	return new Promise(resolve => server.listen(0, host, () => resolve(server)));
}

// ---- Ground truth ------------------------------------------------------

/* Where the keyboard actually is, asked of the browser. Walks
   document.activeElement down through same-origin frames; a frame it cannot see
   into answers with the frame element itself, and the caller resolves that
   against the out-of-process frame targets. */
const DEEPEST_ACTIVE = `(() => {
	let doc = document;
	let el = doc.activeElement;
	const framePath = [];
	while (el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME')) {
		framePath.push(el.id ? '#' + el.id : el.tagName.toLowerCase());
		let inner = null;
		try { inner = el.contentDocument; } catch (err) { inner = null; }
		if (!inner || !inner.activeElement || inner.activeElement === inner.body) break;
		doc = inner;
		el = inner.activeElement;
	}
	const atFrame = !!el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME');
	return {
		hasFocus: document.hasFocus(),
		atFrame,
		framePath,
		id: el && el.id ? '#' + el.id : (el ? el.tagName.toLowerCase() : ''),
	};
})()`;

/* One keyboard position, across processes. Every context that reports focus is
   asked; the answer is the deepest one — the context that landed on something
   other than a frame element. When every context stops at a frame element, that
   frame element IS the tab stop (a frame with nothing focusable inside). */
async function keyboardPosition(contexts) {
	const answers = [];
	for (const context of contexts) {
		let answer = null;
		try { answer = await evaluate(context, DEEPEST_ACTIVE); } catch (err) { answer = null; }
		if (answer && answer.hasFocus) answers.push(answer);
	}
	if (!answers.length) return '';
	const landed = answers.find(a => !a.atFrame);
	if (landed) return landed.id;
	// Deepest frame-element answer: the longest chain wins.
	return answers.sort((a, b) => b.framePath.length - a.framePath.length)[0].id;
}

// ---- Driving -----------------------------------------------------------

async function pressTab(cdp, { shift = false, gapMs = 60 } = {}) {
	const modifiers = shift ? 8 : 0;
	const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers };
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, key));
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, key));
	if (gapMs) await new Promise(resolve => setTimeout(resolve, gapMs));
}

// The worker is driven exactly as the panel drives it: one helperRun per
// command, so injection, frame discovery and relay routing are all real.
async function workerRun(sw, command, extra) {
	const raw = await evaluate(sw, `helperRun(${JSON.stringify(command)}, ${JSON.stringify(extra || null)})
		.then(r => JSON.stringify(r), e => JSON.stringify({ ok: false, error: String(e && e.message || e) }))`);
	return JSON.parse(raw);
}

async function recordedStops(sw) {
	const status = await workerRun(sw, 'helper:tab-status');
	return Array.isArray(status.stops) ? status.stops : [];
}

// ---- Scenario ----------------------------------------------------------

async function runScenario(browser, sw, options) {
	const { url, presses, gapMs = 60, reverseAfter = 0, lastingDoorways = [], beforeTabbing, beforeStopping } = options;
	await browser.cdp.send('Page.navigate', { url });
	await waitForLoad(browser);
	await browser.cdp.send('Page.bringToFront');

	const start = await workerRun(sw, 'helper:tab-start', { explicit: true, resetPageTabStart: true });
	if (!start.ok) throw new Error(`helper:tab-start failed: ${start.error || 'no reason given'}`);
	if (beforeTabbing) await beforeTabbing();

	// Out-of-process frames are their own targets and are only there once the
	// page has loaded them.
	const frameTargets = (await browser.listTargets()).filter(t => t.type === 'iframe');
	const contexts = [browser.cdp];
	for (const target of frameTargets) {
		const client = browser.attach(target);
		await client.send('Runtime.enable');
		contexts.push(client);
	}

	const keyboard = [];
	for (let i = 0; i < presses; i += 1) {
		await pressTab(browser.cdp, { gapMs });
		keyboard.push(await keyboardPosition(contexts));
	}
	for (let i = 0; i < reverseAfter; i += 1) {
		await pressTab(browser.cdp, { shift: true, gapMs });
		keyboard.push(await keyboardPosition(contexts));
	}
	// Every relay is two hops through the worker, so the recording catches up
	// with the keyboard a little after the last key: it has once it holds a
	// stop for every position the keyboard reached and ends where the
	// keyboard is. A frame the Scanner never got into is recorded as its
	// doorway, so positions are counted rather than matched by name. Any other
	// doorway still in the recording stands in for a stop that is on its way.
	const reached = keyboard.filter(Boolean);
	const caughtUp = await until(async () => {
		const held = await recordedStops(sw);
		const selectors = held.map(stop => stop.selector);
		return held.every(stop => !stop.frameEntry || lastingDoorways.includes(stop.selector))
			&& selectors.length >= reached.length
			&& selectors[selectors.length - 1] === reached[reached.length - 1];
	}, 10000);
	if (!caughtUp) console.log('RECORD: the recording never caught up with the keyboard; the checks below compare what it holds');

	const stops = await recordedStops(sw);
	const extra = beforeStopping ? await beforeStopping() : null;
	await workerRun(sw, 'helper:tab-stop');
	return { keyboard, stops, frameTargets, extra };
}

/* Every frame document the page can reach has loaded, and how many frames it
   cannot reach: those come from another origin and are out-of-process frames,
   each listed as a target of its own once it has loaded. Null while any
   reachable document is still loading. */
const FRAMES_LOADED = `(() => {
	let crossOrigin = 0;
	const loaded = doc => {
		if (doc.readyState !== 'complete') return false;
		for (const frame of doc.querySelectorAll('iframe')) {
			let inner = null;
			try { inner = frame.contentDocument; } catch (err) { inner = null; }
			if (!inner) { crossOrigin += 1; continue; }
			if (frame.getAttribute('src') && inner.URL === 'about:blank') return false;
			if (!loaded(inner)) return false;
		}
		return true;
	};
	return loaded(document) ? { crossOrigin } : null;
})()`;

async function waitForLoad(browser, timeoutMs = 15000) {
	const ready = await until(async () => {
		const frames = await evaluate(browser.cdp, FRAMES_LOADED);
		if (!frames) return false;
		const frameTargets = (await browser.listTargets()).filter(t => t.type === 'iframe');
		return frameTargets.length >= frames.crossOrigin;
	}, timeoutMs);
	if (!ready) throw new Error('Timed out waiting for the fixture page and its frames to load');
}

// ---- Run ---------------------------------------------------------------

(async () => {
	console.log('Multi-frame tab-stop recorder, real Chromium, real extension');

	let secondPort = 0;
	const primary = await startServer('127.0.0.1', () => `http://localhost:${secondPort}`);
	const secondary = await startServer('localhost', null);
	secondPort = secondary.address().port;
	const base = `http://127.0.0.1:${primary.address().port}`;

	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-tab-recorder-',
			extraArgs: [
				`--disable-extensions-except=${EXTENSION_DIR}`,
				`--load-extension=${EXTENSION_DIR}`,
			],
		});
	} catch (e) {
		console.error(`FAIL: ${e.message}`);
		primary.close();
		secondary.close();
		process.exit(1);
	}

	try {
		const swTarget = await browser.waitForTarget(t => t.type === 'service_worker' && t.url.includes('background/service-worker.js'), 90000);
		if (!swTarget) {
			const missing = await missingExtension(browser, EXTENSION_DIR);
			if (missing.skip) {
				console.log(`SKIP: ${missing.message}`);
				await browser.close();
				primary.close();
				secondary.close();
				process.exit(0);
			}
			throw new Error(missing.message);
		}
		const sw = browser.attach(swTarget);
		await sw.send('Runtime.enable');
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof getSession === 'function'`);

		// ---- Same-origin frames, unhurried ----
		const slow = await runScenario(browser, sw, { url: `${base}/top.html`, presses: 8, gapMs: 60 });
		checkSequence('the recorded order is the order the keyboard took through two frames and a nested frame',
			slow.keyboard, slow.stops.map(s => s.selector));
		check('the sequence is numbered 1..n with no gaps',
			slow.stops.every((s, i) => s.order === i + 1),
			JSON.stringify(slow.stops.map(s => s.order)));
		check('no doorway stop survives for a frame the Scanner recorded inside',
			!slow.stops.some(s => s.frameEntry),
			JSON.stringify(slow.stops.filter(s => s.frameEntry).map(s => s.selector)));
		check('every frame of the page reported stops of its own',
			new Set(slow.stops.map(s => s.frame)).size === 4,
			JSON.stringify(slow.stops.map(s => `${s.selector}:${s.frame}`)));

		// ---- Same-origin frames, as fast as the keys can be sent ----
		const fast = await runScenario(browser, sw, { url: `${base}/top.html`, presses: 8, gapMs: 0 });
		checkSequence('a fast walk records the same order, whatever order the relays arrive in',
			fast.keyboard, fast.stops.map(s => s.selector));

		// ---- Backwards out of the frames again ----
		const reverse = await runScenario(browser, sw, { url: `${base}/top.html`, presses: 8, reverseAfter: 4, gapMs: 60 });
		checkSequence('Shift and Tab back out through the frames is recorded in the order it happened',
			reverse.keyboard, reverse.stops.map(s => s.selector));

		// ---- Cross-origin frames, in their own renderer processes ----
		const cross = await runScenario(browser, sw, { url: `${base}/cross.html`, presses: 8, gapMs: 30 });
		check('the cross-origin frames really are out-of-process',
			cross.frameTargets.length >= 2,
			`iframe targets: ${cross.frameTargets.length}`);
		checkSequence('stops relayed from out-of-process frames keep the keyboard order',
			cross.keyboard, cross.stops.map(s => s.selector));
		check('no doorway stop survives for an out-of-process frame that reported',
			!cross.stops.some(s => s.frameEntry),
			JSON.stringify(cross.stops.filter(s => s.frameEntry).map(s => s.selector)));

		// ---- Two frames next to each other in tab order ----
		// Focus crossing straight from one frame into its sibling is the move
		// their shared parent cannot see at all, so the recording depends
		// entirely on the two frames reporting for themselves.
		const siblings = await runScenario(browser, sw, { url: `${base}/siblings.html`, presses: 5, gapMs: 60 });
		checkSequence('focus crossing straight from one frame into the next is recorded in order',
			siblings.keyboard, siblings.stops.map(s => s.selector));
		check('neither adjacent frame leaves a doorway behind',
			!siblings.stops.some(s => s.frameEntry),
			JSON.stringify(siblings.stops.map(s => `${s.selector}:${s.frameEntry}`)));

		// ---- A frame element that is itself a tab stop ----
		// frame-tabindex hosts a document the Scanner instruments, so its
		// doorway gives way to the stops inside it; frame-empty holds nothing
		// focusable, so the frame element is where the keyboard stops.
		const shapes = await runScenario(browser, sw, { url: `${base}/shapes.html`, presses: 6, gapMs: 60, lastingDoorways: ['#frame-empty'] });
		checkSequence('a frame element with nothing focusable inside is recorded as the stop it is',
			shapes.keyboard, shapes.stops.map(s => s.selector));
		check('the frame the keyboard stopped ON is marked as a frame doorway',
			(shapes.stops.find(s => s.selector === '#frame-empty') || {}).frameEntry === true,
			JSON.stringify(shapes.stops.map(s => `${s.selector}:${s.frameEntry}`)));
		check('the frame the keyboard went THROUGH left no doorway stop behind',
			!shapes.stops.some(s => s.selector === '#frame-tabindex'),
			JSON.stringify(shapes.stops.map(s => s.selector)));

		// ---- A frame the Scanner never got into ----
		// Added after the recording started, so it carries no helper and can
		// report nothing. Before doorways the recording closed over the stops
		// it swallowed and the auditor saw a page that tabbed straight from
		// #a-2 to #top-2.
		const late = await runScenario(browser, sw, {
			url: `${base}/top.html`,
			presses: 5,
			gapMs: 60,
			lastingDoorways: ['#frame-late'],
			beforeTabbing: async () => {
				// Page content either side of it, the shape an embedded widget
				// really has. Two frames adjacent in tab order are the case the
				// parent cannot see (see adoptStop's known limit).
				await evaluate(browser.cdp, `(() => {
					const frame = document.createElement('iframe');
					frame.id = 'frame-late';
					frame.title = 'Late frame';
					frame.src = 'frame-c.html';
					frame.width = 320;
					frame.height = 110;
					const after = document.createElement('a');
					after.id = 'late-after';
					after.href = '#late';
					after.textContent = 'After the late frame';
					document.getElementById('top-1').after(frame);
					frame.after(after);
					return new Promise(resolve => { frame.onload = () => resolve(true); });
				})()`);
				await until(() => evaluate(browser.cdp, `(() => {
					const doc = document.getElementById('frame-late').contentDocument;
					return !!doc && doc.readyState === 'complete' && !!doc.getElementById('c-1');
				})()`), 5000);
			},
		});
		const lateSelectors = late.stops.map(s => s.selector);
		check('a frame the Scanner could not instrument still shows in the recording',
			lateSelectors.includes('#frame-late'),
			`keyboard: ${late.keyboard.join(' | ')}\n      recorded: ${lateSelectors.join(' | ')}`);
		checkSequence('the uninstrumented frame is recorded where the keyboard entered it, and the stops either side keep their order',
			['#top-1', '#frame-late', '#late-after', '#a-1', '#a-2'], lateSelectors);
		check('the doorway stop is marked as a frame doorway',
			(late.stops.find(s => s.selector === '#frame-late') || {}).frameEntry === true,
			JSON.stringify(late.stops.map(s => `${s.selector}:${s.frameEntry}`)));
		check('the doorway of the frame the Scanner DID get into is still dropped',
			!lateSelectors.includes('#frame-a'),
			lateSelectors.join(' | '));

		// ---- Issue badges on the page ----
		// A stop with an advisory flag says so on its own badge, in text as
		// well as in style, so the page shows where to look without the panel.
		const badged = await runScenario(browser, sw, {
			url: `${base}/badges.html`,
			presses: 3,
			gapMs: 80,
			beforeStopping: () => evaluate(browser.cdp, `Array.from(document.querySelectorAll('[data-a11y-tab-badges] > div'))
				.map(el => ({ text: el.textContent, flagged: el.hasAttribute('data-a11y-stop-flagged'), border: el.style.getPropertyValue('border-style') }))`),
		});
		const badges = badged.extra || [];
		check('every recorded stop has a badge on the page', badges.length === 3, JSON.stringify(badges));
		check('the unnamed stop\u2019s badge carries the issue mark in text and a dashed ring',
			!!badges[1] && badges[1].text === '2!' && badges[1].flagged === true && badges[1].border === 'dashed',
			JSON.stringify(badges));
		check('a stop with no flag keeps a plain number',
			!!badges[0] && badges[0].text === '1' && badges[0].flagged === false,
			JSON.stringify(badges));

		/* ---- The focus handover's tab mechanics, against real tabs ----

		   A panel-driven recorder start closes the side panel, and on some
		   browsers that strands keyboard focus in browser chrome; the worker
		   recovers it by re-activating the audit tab. The side panel cannot be
		   opened from here (it needs a click in browser chrome), so the panel
		   half is not automated — but the worker half is driven directly, the
		   same way every helper command above is, so the tab bookkeeping runs
		   against a real browser rather than a stub: the audit tab must be the
		   active tab afterwards and no temporary tab may be left behind.

		   Whether re-activating the tab actually MOVES system keyboard focus
		   is not asserted here. It depends on the browser's own side-panel
		   close path and on a real windowing system, and it was established
		   headed against a real Chromium; a headless run would report a
		   comfortable false result either way. */
		const beforeNudge = JSON.parse(await evaluate(sw, `(async () => {
			const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
			const all = await chrome.tabs.query({ windowId: tab.windowId });
			return JSON.stringify({ tabId: tab.id, windowId: tab.windowId, count: all.length });
		})()`));
		const afterNudge = JSON.parse(await evaluate(sw, `(async () => {
			try {
				await nudgePageFocus(${beforeNudge.tabId});
				const [active] = await chrome.tabs.query({ active: true, windowId: ${beforeNudge.windowId} });
				const all = await chrome.tabs.query({ windowId: ${beforeNudge.windowId} });
				return JSON.stringify({ ok: true, activeId: active && active.id, count: all.length });
			} catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message || e) }); }
		})()`));
		check('the focus nudge leaves the audit tab active',
			afterNudge.ok === true && afterNudge.activeId === beforeNudge.tabId,
			JSON.stringify(afterNudge));
		check('the focus nudge leaves no tab behind in the window',
			afterNudge.count === beforeNudge.count,
			`before: ${beforeNudge.count}, after: ${afterNudge.count}`);

		// Probe first: a page that reports the keyboard is already with it is
		// never nudged, so the ordinary case costs one question and no motion.
		const probed = JSON.parse(await evaluate(sw, `(async () => {
			try { return JSON.stringify(Object.assign({ ok: true }, await runFocusHandover(${beforeNudge.tabId}))); }
			catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message || e) }); }
		})()`));
		check('the handover probes the page before it moves anything',
			probed.ok === true && (probed.pageHasFocus !== true || probed.nudged === false),
			JSON.stringify(probed));
	} finally {
		browser.close();
		primary.close();
		secondary.close();
	}

	if (failures) {
		console.error(`${failures} real-browser tab-recorder smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All real-browser tab-recorder smoke checks passed.');
	process.exit(0);
})();
