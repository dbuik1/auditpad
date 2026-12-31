/* Browser-level smoke – the 200% text scan's page half against a real
   engine. Clipping, overlap and reachability are layout facts jsdom does not
   have, so the content script's own apply, measure and restore handlers run
   in Chromium through the repository's CDP harness
   (tests/js/helpers/chromium.js), on the worker's CONTENT_FILES list read
   out of extension/background/service-worker.js behind a small chrome.*
   stub.
   // why-test: logic – the 100%-against-200% layout diff and the exact restore are non-trivial page logic

   Run: node extension/tests/smoke_text_resize_browser.js
   No browser installed → the smoke reports the environment and exits 0.

   The fixture is tests/fixtures/text-resize.html: a fixed-height box that
   hides overflow, two absolutely placed labels, a line pushed past a root
   that hides horizontal overflow, a paragraph with room to grow, a span
   pinned by an inline !important size, the same fixed-height box inside an
   open shadow root, a frame and a canvas. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { evaluate, launchBrowser, settle, findBrowsers } = require(path.join(REPO, 'tests', 'js', 'helpers', 'chromium.js'));
const ScannerTextResize = require(path.join(ROOT, 'shared', 'text-resize-scan.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { failures += 1; console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`); }
}

// The bundle the worker injects into the top frame, in the order it ships.
function contentFiles() {
	const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
	const match = worker.match(/const CONTENT_FILES = \[([\s\S]*?)\];/);
	if (!match) throw new Error('CONTENT_FILES could not be read out of the service worker');
	const entries = match[1].replace(/\/\/[^\n]*/g, '');
	return (entries.match(/'[^']+'/g) || []).map(entry => entry.slice(1, -1));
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
const fontSize = (cdp, id) => evaluate(cdp, `getComputedStyle(document.getElementById(${JSON.stringify(id)})).fontSize`);
const issueFor = (diff, pattern) => diff.issues.find(issue => pattern.test(issue.target));

// Words that name which callback built each sentence, so the rule's shape
// can be read without depending on catalogue wording.
const WORDS = {
	issue: () => 'issue',
	none: () => 'none',
	lost: (count, capped) => `lost:${count}:${capped}`,
	clean: () => 'clean',
	unmeasured: counts => ((counts.frames || counts.canvases || counts.uncompared || counts.capped) ? 'unmeasured' : ''),
};

(async () => {
	if (!findBrowsers().length) {
		console.log('SKIP: no Chromium-family browser is installed – the 200% text scan was not exercised.');
		process.exit(0);
	}
	const fixture = path.join(__dirname, 'fixtures', 'text-resize.html');
	const browser = await launchBrowser({
		url: 'file://' + fixture,
		profilePrefix: 'fettle-text-resize-',
		extraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND'],
	});
	const { cdp } = browser;
	try {
		await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
		await settle(cdp);
		await evaluate(cdp, HARNESS);
		for (const file of contentFiles()) {
			await evaluate(cdp, fs.readFileSync(path.join(ROOT, file), 'utf8'));
		}
		check('the content bundle answers its ping', (await send(cdp, { type: 'scanner:ping' }) || {}).ok === true);
		check('the measure refuses before any apply', (await send(cdp, { type: 'scanner:text-resize-measure' }) || {}).ok === false);

		await evaluate(cdp, 'window.scrollTo(0, 50)');
		const applied = await send(cdp, { type: 'scanner:text-resize-apply' });
		check('apply reports the scroll position it found', !!applied && applied.ok && applied.scroll.x === 0 && applied.scroll.y === 50, JSON.stringify(applied));
		check('text is doubled without page zoom', await fontSize(cdp, 'calm') === '32px' && await evaluate(cdp, 'window.devicePixelRatio') === 1);
		check('the open shadow root gets the stylesheet too',
			await evaluate(cdp, `!!document.getElementById('host').shadowRoot.getElementById(${JSON.stringify(ScannerTextResize.STYLE_ID)})`));
		check('an inline !important size keeps its size', await fontSize(cdp, 'pinned') === '14px');

		await settle(cdp);
		const measured = await send(cdp, { type: 'scanner:text-resize-measure' });
		const diff = measured && measured.diff;
		check('measure returns a diff', !!measured && measured.ok && !!diff && Array.isArray(diff.issues), JSON.stringify(measured));
		if (diff) {
			const clipped = issueFor(diff, /#clipped$/);
			check('text cut off by a fixed-height box is reported as clipped', !!clipped && clipped.clippedPx > ScannerTextResize.EDGE_TOLERANCE_PX, JSON.stringify(clipped));
			const shadowed = issueFor(diff, /#host$/);
			check('the same loss inside an open shadow root is reported against its host', !!shadowed && shadowed.clippedPx > ScannerTextResize.EDGE_TOLERANCE_PX, JSON.stringify(shadowed));
			const overA = issueFor(diff, /#over-a$/);
			const overB = issueFor(diff, /#over-b$/);
			check('labels that collide only at 200% are each reported as overlapping the other',
				!!overA && !!overB && !!overA.overlapText && !!overB.overlapText, JSON.stringify([overA, overB]));
			const far = issueFor(diff, /#far$/);
			check('text pushed past an edge that cannot scroll is reported as off the page', !!far && far.offCanvasPx > ScannerTextResize.EDGE_TOLERANCE_PX, JSON.stringify(far));
			check('a paragraph with room to grow is not reported', !issueFor(diff, /#calm$/));
			check('a span whose size did not grow is not reported', !issueFor(diff, /#pinned$/));
			check('nothing else is reported', diff.issues.length === 5, diff.issues.map(issue => issue.target).join(' | '));
			check('the frame, the canvas and the pinned span are named as not measured',
				diff.unmeasured.frames === 1 && diff.unmeasured.canvases === 1 && diff.unmeasured.uncompared === 1, JSON.stringify(diff.unmeasured));

			const rule = ScannerTextResize.manualCheckRuleFor(diff, WORDS);
			check('the losses become one 1.4.4 review rule with a node each',
				rule.id === 'scanner-text-resize' && rule.tags.includes('wcag144') && rule.nodes.length === diff.issues.length
				&& rule.nodes.every(node => node.failureSummary === 'issue' && node.target.length === 1));
			check('the rule says what could not be measured', rule.help === 'lost:5:false unmeasured', rule.help);
		}
		const clean = ScannerTextResize.manualCheckRuleFor({ issues: [], unmeasured: {} }, WORDS);
		check('a clean read is still raised, as one page-level item to confirm',
			clean.help === 'clean' && clean.nodes.length === 1 && clean.nodes[0].target[0] === 'html' && clean.nodes[0].failureSummary === 'none');

		const restored = await send(cdp, { type: 'scanner:text-resize-restore', scroll: applied.scroll });
		check('restore answers', !!restored && restored.ok);
		check('restore leaves no stylesheet and no size marker in the page or its shadow root', await evaluate(cdp, `(() => {
			const shadow = document.getElementById('host').shadowRoot;
			const style = ${JSON.stringify(ScannerTextResize.STYLE_ID)};
			const marker = ${JSON.stringify(`[${ScannerTextResize.SIZE_ATTRIBUTE}]`)};
			return !document.getElementById(style) && !shadow.getElementById(style)
				&& !document.querySelector(marker) && !shadow.querySelector(marker);
		})()`));
		check('restore puts the text size back', await fontSize(cdp, 'calm') === '16px');
		check('restore puts the scroll position back', await evaluate(cdp, 'window.scrollX === 0 && window.scrollY === 50'));
		check('the measure refuses once the page is restored', (await send(cdp, { type: 'scanner:text-resize-measure' }) || {}).ok === false);
	} finally {
		browser.close();
	}

	if (failures) {
		console.error(`${failures} 200% text browser check(s) failed.`);
		process.exit(1);
	}
	console.log('All 200% text browser checks passed.');
	process.exit(0);
})().catch(err => {
	console.error(err && err.stack || err);
	process.exit(1);
});
