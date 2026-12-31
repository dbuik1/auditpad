'use strict';

/* Real-browser smoke for the tab-stop recorder's on-page surfaces: the
   recording bar and marks that stay attached to their elements.
   Run with: node extension/tests/smoke_tab_recorder_overlay_browser.js

   Loads the unpacked extension into a temporary Chromium profile, serves an
   invented page whose layout reflows with the viewport width, and drives real
   key presses and clicks through the browser's own input pipeline.

   What is asserted:
   - while a recording runs the page shows a fixed bar inside the viewport,
     with a Stop recording button, the stop shortcut written out, a polite
     status region announcing the recording, and a region label;
   - Tab never lands on the bar, and the bar never appears in the recorded
     sequence;
   - after the viewport is resized mid-recording (the side panel opening or
     closing does exactly this), and after the page scrolls, every tab-stop
     badge still sits on its element (within 2 px), and the path follows;
   - a badge whose element has left the page is hidden;
   - heading, landmark, target-size and reading-order marks follow their
     elements through a resize the same way;
   - clicking Stop recording stops the recording in every frame, and the bar
     then says what was recorded and what to do next;
   - Ctrl+Shift+. stops a recording too, and the key press does not reach the
     page;
   - the bar hides for evidence captures and clearing the overlay removes it.

   Standalone, no test framework — asserts and exits explicitly. Needs a local
   Chromium-family browser (see AGENTS.md, Verification). */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, waitForWorkerReady, setViewport } = require('../../tests/js/helpers/chromium.js');
const { missingExtension, until } = require('./helpers/browser-smoke.js');
const { recordingStopKey } = require('../shared/keyboard-bindings.js');

const EXTENSION_DIR = path.join(__dirname, '..');
const TOLERANCE_PX = 2;
const BAR_ID = '__a11y-scanner-recording-bar';

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

// Invented content. The columns are percentages of the viewport and the
// sidebar folds under the main column below 900 px, so a resize moves every
// control both across and down.
const PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Invented reflow page</title>
<style>
	body { margin: 0; font: 16px/1.5 sans-serif; }
	header { padding: 16px 5%; }
	.wrap { display: flex; gap: 4%; padding: 0 5%; }
	main { flex: 1 1 60%; }
	aside { flex: 0 0 30%; }
	@media (max-width: 900px) { .wrap { display: block; } }
	p { margin: 0 0 24px; }
	.tiny { display: inline-block; width: 12px; height: 12px; padding: 0; border: 1px solid; }
	.spacer { height: 900px; }
</style></head>
<body>
	<header><a id="home" href="#home">Example home</a></header>
	<div class="wrap">
		<main>
			<h1 id="title">An invented page</h1>
			<p>Some invented text that wraps differently at every width, so the controls below it move when the window changes size.</p>
			<p><a id="first" href="#first">First link</a> <button id="second" type="button">Second button</button></p>
			<p><a id="third" href="#third">Third link</a></p>
			<h2 id="sub">A subheading</h2>
			<p><button class="tiny" id="tiny-a" type="button" aria-label="Small one"></button><button class="tiny" id="tiny-b" type="button" aria-label="Small two"></button></p>
			<div class="spacer"></div>
			<p><a id="far" href="#far">A link far down</a></p>
		</main>
		<aside aria-label="Related"><a id="side" href="#side">Sidebar link</a></aside>
	</div>
	<p id="keylog" hidden></p>
	<script>
		document.addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && e.code === 'Period') document.getElementById('keylog').textContent += 'page saw the stop chord;'; });
	</script>
</body></html>`;

async function pressKey(cdp, key, opts = {}) {
	const base = Object.assign({ key, code: opts.code || key, windowsVirtualKeyCode: opts.vk || 9, nativeVirtualKeyCode: opts.vk || 9, modifiers: opts.modifiers || 0 });
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
	await new Promise(resolve => setTimeout(resolve, opts.gapMs == null ? 80 : opts.gapMs));
}

async function workerRun(sw, command, extra) {
	const raw = await evaluate(sw, `helperRun(${JSON.stringify(command)}, ${JSON.stringify(extra || null)})
		.then(r => JSON.stringify(r), e => JSON.stringify({ ok: false, error: String(e && e.message || e) }))`);
	return JSON.parse(raw);
}

async function frames(cdp, count = 3) {
	for (let i = 0; i < count; i += 1) {
		await evaluate(cdp, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
	}
	await new Promise(resolve => setTimeout(resolve, 100));
}

async function waitFor(cdp, expression, timeoutMs = 8000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (await evaluate(cdp, expression)) return true;
		await new Promise(resolve => setTimeout(resolve, 100));
	}
	return false;
}

// A badge sits beside the control or off a corner. Keep checking the
// attachment in both axes even if a neighbouring button changes its side.
function badgeReport(stopsJson) {
	return `(() => {
		const stops = ${stopsJson};
		return stops.map(stop => {
			const badge = document.querySelector('[data-a11y-stop-uid="' + stop.uid + '"]');
			const el = document.querySelector(stop.selector);
			if (!badge) return { selector: stop.selector, missing: 'badge' };
			const shown = badge.style.display !== 'none';
			if (!el) return { selector: stop.selector, shown };
			const r = el.getBoundingClientRect();
			const b = badge.getBoundingClientRect();
			const side = b.right <= r.left || b.left >= r.right;
			const left = side ? (b.right <= r.left ? r.left - b.width - 3 : r.right + 3) : r.left;
			const top = side ? Math.max(-scrollY, r.top - b.height / 2)
				: (b.bottom <= r.top ? r.top - b.height - 3 : r.bottom + 3);
			return {
				selector: stop.selector,
				shown,
				badgeX: b.left + window.scrollX, badgeY: b.top + window.scrollY,
				wantX: left + window.scrollX, wantY: top + window.scrollY,
				clear: side || b.bottom <= r.top || b.top >= r.bottom,
			};
		});
	})()`;
}

function offBy(entry) {
	return Math.max(Math.abs(entry.badgeX - entry.wantX), Math.abs(entry.badgeY - entry.wantY));
}

function allAttached(report) {
	return report.length > 0 && report.every(entry => entry.shown && entry.clear && typeof entry.badgeX === 'number' && offBy(entry) <= TOLERANCE_PX);
}

(async () => {
	console.log('Tab-stop recorder bar and anchored marks, real Chromium, real extension');
	const server = http.createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(PAGE);
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const url = `http://127.0.0.1:${server.address().port}/page.html`;

	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-tab-overlay-',
			extraArgs: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
		});
	} catch (e) {
		console.error(`FAIL: ${e.message}`);
		server.close();
		process.exit(1);
	}

	try {
		const swTarget = await browser.waitForTarget(t => t.type === 'service_worker' && t.url.includes('background/service-worker.js'), 90000);
		if (!swTarget) {
			const missing = await missingExtension(browser, EXTENSION_DIR);
			if (missing.skip) {
				console.log(`SKIP: ${missing.message}`);
				browser.close();
				server.close();
				process.exit(0);
			}
			throw new Error(missing.message);
		}
		const sw = browser.attach(swTarget);
		await sw.send('Runtime.enable');
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof helperRun === 'function'`);

		const cdp = browser.cdp;
		await setViewport(cdp, { cssWidth: 1280, cssHeight: 800 });
		await cdp.send('Page.navigate', { url });
		await waitFor(cdp, `document.readyState === 'complete'`);
		await cdp.send('Page.bringToFront');

		// ---- Start: the bar appears ----
		const start = await workerRun(sw, 'helper:tab-start', { explicit: true, resetPageTabStart: true });
		check('the recording starts', start.ok === true, JSON.stringify(start));
		await waitFor(cdp, `!!document.getElementById('${BAR_ID}') && document.getElementById('${BAR_ID}').getAttribute('data-state') === 'recording' && document.getElementById('${BAR_ID}').shadowRoot.querySelector('[role="status"]').textContent.trim().length > 0`);
		const bar = await evaluate(cdp, `(() => {
			const host = document.getElementById('${BAR_ID}');
			if (!host) return null;
			const root = host.shadowRoot;
			const button = root.querySelector('button');
			const status = root.querySelector('[role="status"]');
			const region = root.querySelector('[role="region"]');
			const r = host.getBoundingClientRect();
			return {
				position: getComputedStyle(host).position,
				inViewport: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
				button: button && button.textContent,
				buttonTabIndex: button && button.tabIndex,
				status: status && status.textContent,
				live: status && status.getAttribute('aria-live'),
				regionLabel: region && region.getAttribute('aria-label'),
				shortcut: root.querySelector('kbd')?.textContent,
			};
		})()`);
		check('a recording shows a bar fixed inside the viewport',
			!!bar && bar.position === 'fixed' && bar.inViewport, JSON.stringify(bar));
		check('the bar carries a Stop recording button', !!bar && typeof bar.button === 'string' && bar.button.trim().length > 0, JSON.stringify(bar));
		check('the bar writes out the stop shortcut', bar?.shortcut === recordingStopKey({}).split('+').join(' '), JSON.stringify(bar));
		check('the bar announces the recording through a polite status region with a labelled region around it',
			!!bar && bar.live === 'polite' && bar.status.trim().length > 0 && typeof bar.regionLabel === 'string' && bar.regionLabel.trim().length > 0, JSON.stringify(bar));
		check('the bar button stays out of the sequential focus order', !!bar && bar.buttonTabIndex === -1, JSON.stringify(bar));

		// ---- Tab through: the bar is never a stop ----
		const presses = 7;
		const landedOnBar = [];
		for (let i = 0; i < presses; i += 1) {
			await pressKey(cdp, 'Tab');
			landedOnBar.push(await evaluate(cdp, `document.activeElement && document.activeElement.id === '${BAR_ID}'`));
		}
		// Each press reaches the recording through the worker a little after
		// the key, so the wait is for one recorded stop per press.
		await until(async () => ((await workerRun(sw, 'helper:tab-status')).stops || []).length >= presses, 5000);
		let status = await workerRun(sw, 'helper:tab-status');
		const stops = status.stops || [];
		check('Tab never lands on the bar', !landedOnBar.some(Boolean), JSON.stringify(landedOnBar));
		check('every Tab press is one recorded stop and none of them is the bar',
			stops.length === presses && !stops.some(s => /recording-bar/.test(s.selector) || /recording-bar/.test(s.html || '')),
			JSON.stringify(stops.map(s => s.selector)));

		const stopsJson = JSON.stringify(stops.map(s => ({ uid: s.uid, selector: s.selector })));
		const before = await evaluate(cdp, badgeReport(stopsJson));
		check('every badge starts on its element', allAttached(before), JSON.stringify(before));

		// ---- Resize mid-recording: the panel opening narrows the viewport ----
		await setViewport(cdp, { cssWidth: 760, cssHeight: 800 });
		await frames(cdp);
		const narrow = await evaluate(cdp, badgeReport(stopsJson));
		const moved = narrow.some((entry, i) => before[i] && typeof entry.wantX === 'number' && (Math.abs(entry.wantX - before[i].wantX) > 20 || Math.abs(entry.wantY - before[i].wantY) > 20));
		check('the resize really moved the recorded elements', moved, JSON.stringify(narrow));
		check('after a narrowing resize every badge is still on its element (within 2 px)', allAttached(narrow), JSON.stringify(narrow));

		await setViewport(cdp, { cssWidth: 1440, cssHeight: 900 });
		await frames(cdp);
		const wide = await evaluate(cdp, badgeReport(stopsJson));
		check('after a widening resize every badge is still on its element (within 2 px)', allAttached(wide), JSON.stringify(wide));

		await evaluate(cdp, 'window.scrollTo(0, 400)');
		await frames(cdp);
		const scrolled = await evaluate(cdp, badgeReport(stopsJson));
		check('after a scroll every badge is still on its element (within 2 px)', allAttached(scrolled), JSON.stringify(scrolled));
		await evaluate(cdp, 'window.scrollTo(0, 0)');

		const path = await evaluate(cdp, `(() => {
			const line = document.querySelector('#__a11y-scanner-helper-overlay polyline');
			const first = document.querySelector('[data-a11y-stop-uid="${stops[0]?.uid}"]');
			if (!line || !first) return null;
			const r = first.getBoundingClientRect();
			const [x, y] = String(line.getAttribute('points')).split(' ')[0].split(',').map(Number);
			return { x, y, wantX: Math.round(r.left + scrollX + r.width / 2), wantY: Math.round(r.top + scrollY + r.height / 2) };
		})()`);
		check('the path follows the badges beside the moved elements',
			!!path && Math.abs(path.x - path.wantX) <= TOLERANCE_PX && Math.abs(path.y - path.wantY) <= TOLERANCE_PX, JSON.stringify(path));

		// ---- An element that leaves the page loses its badge ----
		const gone = stops.find(s => s.selector === '#third') || stops[stops.length - 1];
		await evaluate(cdp, `document.querySelector(${JSON.stringify(gone.selector)}).remove()`);
		await setViewport(cdp, { cssWidth: 1000, cssHeight: 900 });
		await frames(cdp);
		const goneBadge = await evaluate(cdp, `(() => { const b = document.querySelector('[data-a11y-stop-uid="${gone.uid}"]'); return b ? b.style.display : 'no badge'; })()`);
		check('the badge of an element that has gone is hidden', goneBadge === 'none', goneBadge);
		const rest = (await evaluate(cdp, badgeReport(JSON.stringify(stops.filter(s => s.uid !== gone.uid).map(s => ({ uid: s.uid, selector: s.selector }))))));
		check('the remaining badges stay on their elements', allAttached(rest), JSON.stringify(rest));

		// ---- Stop by clicking the bar ----
		const buttonPoint = await evaluate(cdp, `(() => { const b = document.getElementById('${BAR_ID}').shadowRoot.querySelector('button').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
		for (const type of ['mousePressed', 'mouseReleased']) {
			await cdp.send('Input.dispatchMouseEvent', { type, x: buttonPoint.x, y: buttonPoint.y, button: 'left', clickCount: 1 });
		}
		await waitFor(cdp, `document.getElementById('${BAR_ID}').getAttribute('data-state') === 'stopped'`);
		status = await workerRun(sw, 'helper:tab-status');
		check('clicking Stop recording stops the recording', status.recording === false, JSON.stringify({ recording: status.recording }));
		await waitFor(cdp, `(text => text.trim().length > 0 && text !== ${JSON.stringify(bar.status)})(document.getElementById('${BAR_ID}').shadowRoot.querySelector('[role="status"]').textContent)`);
		const stoppedBar = await evaluate(cdp, `(() => { const root = document.getElementById('${BAR_ID}').shadowRoot; return { status: root.querySelector('[role="status"]').textContent, button: root.querySelector('button').textContent }; })()`);
		check('after a stop the bar says what was recorded and where to review it',
			stoppedBar.status !== bar.status && stoppedBar.status.includes(String((status.stops || []).length)), JSON.stringify(stoppedBar));
		check('after a stop the bar offers Close', stoppedBar.button.trim().length > 0 && stoppedBar.button !== bar.button, JSON.stringify(stoppedBar));
		const keptBadges = await evaluate(cdp, `document.querySelectorAll('[data-a11y-stop-uid]').length`);
		check('the badges stay on the page after the stop', keptBadges >= stops.length - 1, String(keptBadges));

		// ---- Stop with the shortcut ----
		await workerRun(sw, 'helper:tab-start', { explicit: true, resetPageTabStart: true });
		await waitFor(cdp, `document.getElementById('${BAR_ID}').getAttribute('data-state') === 'recording'`);
		await pressKey(cdp, 'Tab');
		await pressKey(cdp, '>', { code: 'Period', vk: 190, modifiers: 2 | 8 });
		await waitFor(cdp, `document.getElementById('${BAR_ID}').getAttribute('data-state') === 'stopped'`);
		status = await workerRun(sw, 'helper:tab-status');
		check('Ctrl+Shift+. stops the recording', status.recording === false, JSON.stringify({ recording: status.recording }));
		check('the shortcut stops without counting as a stop', (status.stops || []).length === 1, JSON.stringify((status.stops || []).map(s => s.selector)));
		const pageSaw = await evaluate(cdp, `document.getElementById('keylog').textContent`);
		check('the stop shortcut does not reach the page', pageSaw === '', pageSaw);

		// ---- Evidence captures hide the bar ----
		const tabId = await evaluate(sw, `chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)`);
		await evaluate(sw, `sendToFrame(${tabId}, 0, { type: 'helper:bar-conceal' })`);
		const hidden = await evaluate(cdp, `getComputedStyle(document.getElementById('${BAR_ID}')).opacity`);
		await evaluate(sw, `sendToFrame(${tabId}, 0, { type: 'helper:bar-reveal' })`);
		const shownAgain = await evaluate(cdp, `getComputedStyle(document.getElementById('${BAR_ID}')).opacity`);
		check('the bar hides around an evidence capture and comes back after it', hidden === '0' && shownAgain === '1', `${hidden} / ${shownAgain}`);

		// ---- Clearing the overlay removes the bar ----
		await workerRun(sw, 'helper:clear');
		check('clearing the page overlay removes the bar', await evaluate(cdp, `!document.getElementById('${BAR_ID}')`));

		// ---- The other overlays follow their elements too ----
		await cdp.send('Page.reload');
		await waitFor(cdp, `document.readyState === 'complete'`);
		await setViewport(cdp, { cssWidth: 1280, cssHeight: 800 });
		await frames(cdp);
		const structure = await workerRun(sw, 'helper:structure-overlay', { kind: 'both' });
		check('the heading and landmark overlay draws', structure.ok === true, JSON.stringify(structure));
		const headingChips = `(() => {
			const chips = Array.from(document.querySelectorAll('#__a11y-scanner-helper-overlay > div')).filter(d => /^H[1-6]$/.test(d.textContent));
			const heads = [document.getElementById('title'), document.getElementById('sub')];
			return heads.map((h, i) => {
				const r = h.getBoundingClientRect();
				const c = chips[i] && chips[i].getBoundingClientRect();
				return c ? { off: Math.max(Math.abs(c.left + scrollX - Math.max(0, r.left + scrollX - 4)), Math.abs(c.top + scrollY - Math.max(0, r.top + scrollY - 22))) } : { off: 999 };
			});
		})()`;
		await setViewport(cdp, { cssWidth: 760, cssHeight: 800 });
		await frames(cdp);
		const headingReport = await evaluate(cdp, headingChips);
		check('heading labels follow their headings through a resize (within 2 px)',
			headingReport.every(e => e.off <= TOLERANCE_PX), JSON.stringify(headingReport));
		const landmarkReport = await evaluate(cdp, `(() => {
			const aside = document.querySelector('aside');
			const r = aside.getBoundingClientRect();
			const boxes = Array.from(document.querySelectorAll('#__a11y-scanner-helper-overlay > div')).filter(d => /dashed/.test(d.style.border));
			const best = boxes.map(b => b.getBoundingClientRect()).map(b => Math.max(Math.abs(b.left - r.left), Math.abs(b.top - r.top), Math.abs(b.width - r.width), Math.abs(b.height - r.height)));
			return Math.min.apply(null, best.concat([999]));
		})()`);
		check('landmark boxes follow their landmarks through a resize (within 2 px)', landmarkReport <= TOLERANCE_PX, String(landmarkReport));

		await setViewport(cdp, { cssWidth: 1280, cssHeight: 800 });
		await frames(cdp);
		const targets = await workerRun(sw, 'helper:targets-scan', { draw: true });
		check('the target-size overlay draws', targets.ok === true && targets.result.failures.length > 0, JSON.stringify(targets.result && targets.result.failures.map(f => f.selector)));
		await setViewport(cdp, { cssWidth: 760, cssHeight: 800 });
		await frames(cdp);
		const targetReport = await evaluate(cdp, `(() => {
			const el = document.getElementById('tiny-a');
			const r = el.getBoundingClientRect();
			const boxes = Array.from(document.querySelectorAll('#__a11y-scanner-helper-overlay > div')).filter(d => /solid/.test(d.style.border) && !d.textContent);
			return Math.min.apply(null, boxes.map(b => b.getBoundingClientRect()).map(b => Math.max(Math.abs(b.left + 2 - r.left), Math.abs(b.top + 2 - r.top))).concat([999]));
		})()`);
		check('target-size boxes follow their targets through a resize (within 2 px)', targetReport <= TOLERANCE_PX, String(targetReport));

		await setViewport(cdp, { cssWidth: 1280, cssHeight: 800 });
		await frames(cdp);
		const reading = await workerRun(sw, 'helper:reading-order-overlay');
		check('the reading-order overlay draws', reading.ok === true && reading.blockCount > 0, JSON.stringify(reading));
		await setViewport(cdp, { cssWidth: 760, cssHeight: 800 });
		await frames(cdp);
		const readingReport = await evaluate(cdp, `(() => {
			const r = document.getElementById('title').getBoundingClientRect();
			const badge = Array.from(document.querySelectorAll('[data-a11y-reading-order]')).find(b => b.textContent.replace('!', '') === '2');
			if (!badge) return 999;
			const b = badge.getBoundingClientRect();
			return Math.max(Math.abs(b.left - Math.max(0, r.left - 4)), Math.abs(b.top - Math.max(0, r.top - 4)));
		})()`);
		check('reading-order numbers follow their blocks through a resize (within 2 px)', readingReport <= TOLERANCE_PX, String(readingReport));
	} catch (err) {
		failures += 1;
		console.error(`FAIL: ${(err && err.stack) || err}`);
	} finally {
		browser.close();
		server.close();
	}

	if (failures) {
		console.error(`${failures} tab-recorder overlay smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All tab-recorder overlay smoke checks passed.');
	process.exit(0);
})();
