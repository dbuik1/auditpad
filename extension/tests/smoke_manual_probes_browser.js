/* Browser-level smoke — the manual-check page inspectors against a real
   engine. jsdom has no layout, no focus controller and no computed flex
   order, so the reading-order rectangles, the hover and key probes and the
   live-region watcher are only meaningful in a real Chromium, driven through
   the repository's own CDP harness (tests/js/helpers/chromium.js).

   Run: node extension/tests/smoke_manual_probes_browser.js
   No browser installed → the smoke reports the environment and exits 0; a
   runner without an engine is not a product failure.

   What runs is the shipped code. The page loads the worker's HELPER_FILES
   list, read out of extension/background/service-worker.js, behind a small
   chrome.* stub, and each case calls the content side's own `helper:*`
   handler. Its evidence is then judged by ScannerHelpers in Node, the same
   module the worker uses, so the flags asserted are the flags the review
   ledger would carry.

   The fixture is tests/fixtures/manual-probes.html. Its embedded player
   points at a known player host so the media inspector recognises it; every
   host name resolves to nothing for the run, so no request leaves the
   machine. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { evaluate, launchBrowser, settle, findBrowsers } = require(path.join(REPO, 'tests', 'js', 'helpers', 'chromium.js'));
const ScannerHelpers = require(path.join(ROOT, 'shared', 'helpers.js'));
const { orderedIn } = require(path.join(REPO, 'tests', 'js', 'helpers', 'ordering.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { failures += 1; console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`); }
}

// The bundle the worker injects for the helpers, so the page under test
// loads exactly the files that ship, in the same order.
function helperFiles() {
	const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
	const match = worker.match(/const HELPER_FILES = \[([\s\S]*?)\];/);
	if (!match) throw new Error('HELPER_FILES could not be read out of the service worker');
	return match[1].split(',').map(entry => entry.trim().replace(/^'|'$/g, '')).filter(Boolean);
}

const HARNESS = `(() => {
	let handler = null;
	window.chrome = {
		runtime: {
			onMessage: { addListener(fn) { handler = fn; } },
			sendMessage() {},
		},
	};
	window.__fettleSend = (message) => new Promise(resolve => {
		const kept = handler(message, null, resolve);
		if (kept !== true) resolve(undefined);
	});
	return true;
})()`;

const send = (cdp, message) => evaluate(cdp, `window.__fettleSend(${JSON.stringify(message)})`);
const flagTypes = item => (item ? item.flags.map(flag => flag.type) : []);
const itemFor = (analysis, pattern) => analysis.items.find(item => pattern.test(item.selector));

(async () => {
	if (!findBrowsers().length) {
		console.log('SKIP: no Chromium-family browser is installed – the page inspectors were not exercised.');
		process.exit(0);
	}
	const fixture = path.join(__dirname, 'fixtures', 'manual-probes.html');
	const browser = await launchBrowser({
		url: 'file://' + fixture,
		profilePrefix: 'fettle-manual-probes-',
		extraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND', '--autoplay-policy=user-gesture-required'],
	});
	const { cdp } = browser;
	try {
		await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
		await settle(cdp);
		await evaluate(cdp, HARNESS);
		for (const file of helperFiles()) {
			await evaluate(cdp, fs.readFileSync(path.join(ROOT, file), 'utf8'));
		}
		check('the helper bundle answers its ping', (await send(cdp, { type: 'helper:ping' }) || {}).ok === true);

		// 1. Reading order: a flex item moved first by `order`.
		const structure = await send(cdp, { type: 'helper:structure-collect' });
		check('the structure collect carries the reading order', !!(structure && structure.readingOrder && structure.readingOrder.blocks.length));
		const order = ScannerHelpers.analyseHelperEvidence('structure', structure || {});
		const moved = itemFor(order, /#moved$/);
		check('a block moved first by CSS order is flagged as read backwards and reordered',
			flagTypes(moved).includes('reads-backwards') && flagTypes(moved).includes('css-reordered'), JSON.stringify(moved));
		check('the block it was moved ahead of is not flagged', flagTypes(itemFor(order, /#first$/)).length === 0);
		const overlay = await send(cdp, { type: 'helper:reading-order-overlay' });
		check('the reading-order overlay numbers every block', !!overlay && overlay.ok && overlay.blockCount === structure.readingOrder.blocks.length);
		check('the overlay marks the flagged blocks',
			await evaluate(cdp, 'document.querySelectorAll("[data-a11y-reading-flagged]").length') === overlay.flaggedCount && overlay.flaggedCount >= 1);
		await send(cdp, { type: 'helper:clear' });

		// 2. Tables: header association read off the real grid.
		const tables = ScannerHelpers.analyseHelperEvidence('tables', await send(cdp, { type: 'helper:tables-collect' }));
		const headed = itemFor(tables, /#headed$/);
		check('a table with scoped column headers is not flagged', !!headed && flagTypes(headed).length === 0);
		check('its data cells are read with their column headers', !!headed && orderedIn(headed.detail, 'Tea', 'Item', '2', 'Price'), headed && headed.detail);
		check('a grid with no header cells is flagged', flagTypes(itemFor(tables, /#bare$/)).includes('no-header-cells'));
		const broken = flagTypes(itemFor(tables, /#broken$/));
		check('a headers attribute naming a missing id is flagged, and its cell has no header',
			broken.includes('broken-headers-reference') && broken.includes('cells-without-headers'));

		// 3. Media.
		const media = ScannerHelpers.analyseHelperEvidence('media', await send(cdp, { type: 'helper:media-collect' }));
		const clip = flagTypes(itemFor(media, /#clip$/));
		check('an autoplaying video with sound, no tracks and no transcript is flagged for each',
			['autoplay-sound', 'no-caption-track', 'no-description-track', 'no-transcript-nearby'].every(type => clip.includes(type)), clip.join());
		const player = flagTypes(itemFor(media, /#player$/));
		check('an embedded player set to autoplay without a mute parameter is flagged', player.includes('autoplay-sound') && player.includes('embedded-player'), player.join());
		check('a muted video with both tracks and a transcript link is not flagged', flagTypes(itemFor(media, /#described$/)).length === 0);

		// 4. Status messages: text arriving outside any live region.
		await send(cdp, { type: 'helper:live-watch-start' });
		await evaluate(cdp, '(() => { document.getElementById("toast-host").textContent = "Saved"; document.getElementById("announcer").textContent = "3 results"; return true; })()');
		await settle(cdp);
		const live = ScannerHelpers.analyseHelperEvidence('liveRegions', await send(cdp, { type: 'helper:live-watch-stop' }));
		const outside = live.items.find(item => /Saved/.test(item.label));
		check('a status message outside any live region is flagged under 4.1.3',
			!!outside && outside.flags.some(flag => flag.type === 'outside-live-region' && flag.wcag === '4.1.3'));
		const inside = live.items.find(item => item.label.includes('3 results'));
		check('a message arriving in a status region is listed and not flagged', !!inside && inside.flags.length === 0);
		check('the empty status region is listed and not flagged', flagTypes(itemFor(live, /#announcer$/)).length === 0);

		// 5. Content on hover or focus.
		const collected = await send(cdp, { type: 'helper:hover-collect' });
		check('the hover collect only reads the page – nothing is probed yet', !!collected && collected.probes === null && collected.candidates.length === 3);
		const hover = ScannerHelpers.analyseHelperEvidence('hoverContent', await send(cdp, { type: 'helper:hover-probe' }));
		const bad = flagTypes(itemFor(hover, /#bad$/));
		check('a tooltip shown on hover only, kept up by Escape and lost on the way to it is flagged for each',
			['hover-only', 'no-escape', 'not-hoverable'].every(type => bad.includes(type)), bad.join());
		check('a tooltip shown on hover and focus, hoverable and closed by Escape is not flagged', flagTypes(itemFor(hover, /#good$/)).length === 0,
			JSON.stringify(itemFor(hover, /#good$/)));
		check('a title-only tooltip is flagged', flagTypes(hover.items.find(item => /^abbr/.test(item.label))).includes('title-only'));
		check('the probe leaves both tooltips hidden', await evaluate(cdp, '!document.querySelector(".shown")'));
		const again = await send(cdp, { type: 'helper:hover-collect' });
		check('a later read-only collect still carries the probe results', !!again && Array.isArray(again.probes) && again.probes.length === 2);

		// 6. Character-key shortcuts and access keys.
		const keysBefore = await send(cdp, { type: 'helper:keys-collect' });
		check('the keys collect lists access keys without pressing anything', !!keysBefore && keysBefore.probed === false && keysBefore.accesskeys.length === 3);
		const keys = ScannerHelpers.analyseHelperEvidence('charKeys', await send(cdp, { type: 'helper:keys-probe' }));
		const shortcut = keys.items.filter(item => item.flags.some(flag => flag.type === 'key-acts'));
		check('only the page’s single-key shortcut is flagged under 2.1.4',
			shortcut.length === 1 && /“s”/.test(shortcut[0].label) && shortcut[0].flags[0].wcag === '2.1.4', shortcut.map(item => item.label).join());
		check('access keys differing only by case are flagged as a clash',
			keys.items.filter(item => item.flags.some(flag => flag.type === 'duplicate-accesskey')).length === 2);
		check('the probe returns focus to the page', await evaluate(cdp, 'document.activeElement === document.body'));

		// 7. Multiple ways, as the page records them.
		const ways = await send(cdp, { type: 'helper:ways-collect' });
		check('the page’s ways are read: one navigation menu, a search and a breadcrumb',
			!!ways && ways.ok && ways.ways.navigation === 1 && ways.ways.search === true && ways.ways.breadcrumb === true, JSON.stringify(ways));
		const across = ScannerHelpers.analyseMultipleWays({ page: { url: 'file:///fixture', multipleWays: ways.ways } });
		check('navigation and search count as two ways, so the page is not flagged', across.items.length === 1 && across.flaggedCount === 0);
	} finally {
		browser.close();
	}

	if (failures) {
		console.error(`${failures} manual probe browser check(s) failed.`);
		process.exit(1);
	}
	console.log('All manual probe browser checks passed.');
	process.exit(0);
})().catch(err => {
	console.error(err && err.stack || err);
	process.exit(1);
});
