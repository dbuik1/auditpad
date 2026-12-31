/* Browser-level smoke — the canvas contrast sampler's text-mask measurement
   against a real engine. jsdom cannot help here: the whole method rests on
   what Chromium actually paints, so this drives a real Chromium through the
   repository's own CDP harness (tests/js/helpers/chromium.js).

   Run: node extension/tests/smoke_contrast_mask_browser.js
   No browser installed → the smoke reports the environment and exits 0; a
   runner without an engine is not a product failure.

   What runs is the real code, not a restatement of it. The page loads
   `extension/content/content-script.js` behind a small chrome.* stub and calls
   its own `scanner:contrast-batch` handler, so the eligibility guards under
   test are the ones that ship. The hide rule is read out of
   `extension/background/service-worker.js`, so the sheet under test is the
   sheet the worker inserts. The measurement is `ScannerContrast.maskContrast`
   and `ScannerContrast.evidenceTier` from `extension/shared/contrast.js`.

   One deliberate difference from production: the worker inserts the sheet at
   USER origin through chrome.scripting.insertCSS, which no CDP session can
   do. Here it is appended as the last author sheet with the same declarations.
   That is weaker than production against a page `!important` rule, and
   stronger nowhere — so a case that masks here masks in the extension too.

   The device pixel ratio is pinned at 2 so every assertion is stable. */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { evaluate, launchBrowser, settle, findBrowsers } = require(path.join(REPO, 'tests', 'js', 'helpers', 'chromium.js'));

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

const CONTRAST_SRC = fs.readFileSync(path.join(ROOT, 'shared', 'contrast.js'), 'utf8');
const CONTENT_SRC = fs.readFileSync(path.join(ROOT, 'content', 'content-script.js'), 'utf8');
// The injected surfaces' colour table: the calibration swatch takes its two
// measurement colours from it, exactly as it does in the extension.
const PALETTE_SRC = fs.readFileSync(path.join(ROOT, 'shared', 'palette.js'), 'utf8');
const DOM_IDENTITY_SRC = fs.readFileSync(path.join(ROOT, 'shared', 'dom-identity.js'), 'utf8');
const WORKER_SRC = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');

// The hide rule as the worker builds it, so the sheet under test cannot drift
// from the sheet that ships.
function workerHideCss() {
	const match = WORKER_SRC.match(/const CONTRAST_HIDE_CSS = ([\s\S]*?);\n/);
	if (!match) throw new Error('CONTRAST_HIDE_CSS could not be read out of the service worker');
	// The worker builds it by string concatenation; evaluate that expression.
	return Function(`return (${match[1].trim()});`)();
}
const HIDE_CSS = workerHideCss();

const DPR = 2;

// The panel's suggestion line, from the shared module the panel loads.
const ScannerContrastNode = require(path.join(ROOT, 'shared', 'contrast.js'));
function SC_SUGGEST(entry) {
	return ScannerContrastNode.suggestionLine({
		worst: entry.measure.worst, best: entry.measure.best, required: entry.measure.required,
		uniform: entry.measure.uniform, fg: entry.fg, worstBg: entry.worstBg,
	});
}
const VIEW = { width: 900, height: 760 };

// A two-band image: #000 then #404040, tiled across the box in 100 px steps
// with no interpolation, so every line of white text over it crosses both
// bands and the bracket has two exactly known ends.
const TWO_BAND = 'data:image/svg+xml;base64,' + Buffer.from(
	'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1" shape-rendering="crispEdges">'
	+ '<rect x="0" width="1" height="1" fill="#000000"/><rect x="1" width="1" height="1" fill="#404040"/></svg>'
).toString('base64');

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contrast mask cases</title><style>
 html, body { margin: 0; background: #ffffff; font-family: Arial, Helvetica, sans-serif; }
 body { padding: 24px 40px; }
 .case { font-size: 16px; line-height: 1.4; margin: 0 0 10px; width: 620px; }
 #blackOnWhite { color: #000000; background: #ffffff; }
 #greyOnBlack  { color: #333333; background: #000000; }
 #borderline   { color: #767676; background: #ffffff; }
 #gradient     { color: #ffffff; background: linear-gradient(#000000, #666666); }
 #padded       { color: #000000; background: #ffffff; padding: 40px; }
 #whiteOnGrey  { color: #ffffff; background: #767676; }
 #banded       { color: #ffffff; background-image: url('${TWO_BAND}'); background-size: 100px 100%;
                 background-repeat: repeat-x; image-rendering: pixelated; }
 #invisible    { color: #ffffff; background: #ffffff; }
 #halo         { color: #ffffff; background: #ffffff; text-shadow: 0 0 3px #000000, 0 0 2px #000000; }
 #transition   { color: #000000; background: #ffffff; transition: color 6s linear, -webkit-text-fill-color 6s linear; }
 #inverted     { color: #000000; background: #ffffff; }
 .invert-layer { filter: invert(1); }
</style></head><body>
<p class="case" id="blackOnWhite">Sphinx of black quartz judge my vow</p>
<p class="case" id="greyOnBlack">Sphinx of black quartz judge my vow</p>
<p class="case" id="borderline">Sphinx of black quartz judge my vow</p>
<p class="case" id="gradient">Sphinx of black quartz judge my vow</p>
<p class="case" id="padded">Sphinx of black quartz judge my vow</p>
<p class="case" id="whiteOnGrey">Sphinx of black quartz judge my vow</p>
<p class="case" id="banded">Sphinx of black quartz judge my vow</p>
<p class="case" id="invisible">Sphinx of black quartz judge my vow</p>
<p class="case" id="halo">Sphinx of black quartz judge my vow</p>
<p class="case" id="transition">Sphinx of black quartz judge my vow</p>
<div class="invert-layer"><p class="case" id="inverted">Sphinx of black quartz judge my vow</p></div>
</body></html>`;

const SELECTORS = ['#blackOnWhite', '#greyOnBlack', '#borderline', '#gradient', '#padded',
	'#whiteOnGrey', '#banded', '#invisible', '#halo', '#transition', '#inverted'];

// The page-side harness: the chrome.* stub the content script registers
// against, plus the pixel reading the worker does with OffscreenCanvas.
const HARNESS = `(() => {
	const calls = [];
	let handler = null;
	window.chrome = {
		runtime: {
			onMessage: { addListener(fn) { handler = fn; } },
			sendMessage(message) { calls.push(message); },
		},
	};
	window.__fettleCalls = calls;
	window.__fettleSend = (message) => new Promise(resolve => {
		const kept = handler(message, null, resolve);
		if (kept !== true) resolve(undefined);
	});
	window.__fettleReadRect = async (dataUrl, rect) => {
		if (!window.__fettleBitmaps) window.__fettleBitmaps = new Map();
		let bitmap = window.__fettleBitmaps.get(dataUrl);
		if (!bitmap) {
			bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
			window.__fettleBitmaps.set(dataUrl, bitmap);
		}
		const scaleX = bitmap.width / window.innerWidth;
		const scaleY = bitmap.height / window.innerHeight;
		const sx = Math.max(0, Math.floor(rect.x * scaleX));
		const sy = Math.max(0, Math.floor(rect.y * scaleY));
		const ex = Math.min(bitmap.width, Math.ceil((rect.x + rect.width) * scaleX));
		const ey = Math.min(bitmap.height, Math.ceil((rect.y + rect.height) * scaleY));
		const width = Math.max(1, ex - sx);
		const height = Math.max(1, ey - sy);
		const canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(bitmap, sx, sy, width, height, 0, 0, width, height);
		const image = ctx.getImageData(0, 0, width, height);
		return { data: image.data, width, height };
	};
	return true;
})()`;

(async () => {
	if (!findBrowsers().length) {
		console.log('SKIP: no Chromium-family browser is installed – the mask measurement was not exercised.');
		process.exit(0);
	}
	const pagePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-contrast-')), 'cases.html');
	fs.writeFileSync(pagePath, PAGE);
	const browser = await launchBrowser({ url: 'file://' + pagePath });
	const { cdp } = browser;
	try {
		await cdp.send('Emulation.setDeviceMetricsOverride', {
			width: VIEW.width, height: VIEW.height, deviceScaleFactor: DPR, mobile: false,
		});
		await settle(cdp);
		await evaluate(cdp, HARNESS);
		await evaluate(cdp, CONTRAST_SRC);
		await evaluate(cdp, PALETTE_SRC);
		await evaluate(cdp, DOM_IDENTITY_SRC);
		await evaluate(cdp, CONTENT_SRC);
		check('the device pixel ratio is pinned for the run', await evaluate(cdp, 'window.devicePixelRatio') === DPR);

		// 1. The page reports what may be measured — the real eligibility guards.
		const batch = await evaluate(cdp, `window.__fettleSend({ type: 'scanner:contrast-batch', payload: ${JSON.stringify({ selectors: SELECTORS, scrollTo: SELECTORS[0], token: 'smoke' })} })`);
		check('the page answers the batch request', !!batch && batch.ok === true);
		const entries = new Map((batch.entries || []).map(entry => [entry.selector, entry]));
		check('the batch pins the device pixel ratio it measured at', batch.dpr === DPR);
		check('the batch reports forced colours as inactive', batch.forcedColors === false);
		check('the calibration swatch found a corner clear of every sampled window', !!batch.swatch);

		// The guards that must refuse before any assertion is possible.
		const halo = entries.get('#halo');
		check('text with a shadow is refused', !!halo && halo.eligible === false && /shadow/.test(halo.reason));
		const inverted = entries.get('#inverted');
		check('text inside a filter ancestor is refused', !!inverted && inverted.eligible === false && /filter/.test(inverted.reason));
		SELECTORS.filter(s => s !== '#halo' && s !== '#inverted').forEach(selector => {
			const entry = entries.get(selector);
			if (!entry || entry.eligible) return;
			check(`${selector} was expected to be measurable (refused: ${entry.reason})`, false);
		});
		const marked = await evaluate(cdp, 'document.querySelectorAll("[data-fettle-contrast-hide]").length');
		check('every measurable element carries the hide marker', marked === SELECTORS.length - 2);

		// 2. The capture set: as-is, text hidden, then as-is again.
		const shotA = 'data:image/png;base64,' + (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;
		await evaluate(cdp, `window.__fettleSend({ type: 'scanner:contrast-arm-hide' })`);
		await evaluate(cdp, `(() => { const style = document.createElement('style'); style.id = '__fettle-hide'; style.textContent = ${JSON.stringify(HIDE_CSS)}; document.head.appendChild(style); return true; })()`);
		await settle(cdp);
		const shotB = 'data:image/png;base64,' + (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;
		await evaluate(cdp, `(() => { const style = document.getElementById('__fettle-hide'); if (style) style.remove(); return true; })()`);
		await evaluate(cdp, `window.__fettleSend({ type: 'scanner:contrast-show-text' })`);
		await settle(cdp);
		const shotRepeat = 'data:image/png;base64,' + (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;

		// 3. Measure each case exactly as the worker does.
		const measured = await evaluate(cdp, `(async () => {
			const SC = globalThis.ScannerContrast;
			const entries = ${JSON.stringify(batch.entries)};
			const out = {};
			for (const entry of entries) {
				if (!entry.eligible) continue;
				const fg = SC.parseCssColor(entry.fgColor);
				const results = [];
				let stable = true;
				for (const sampleWindow of entry.windows) {
					const a = await __fettleReadRect(${JSON.stringify(shotA)}, sampleWindow);
					const b = await __fettleReadRect(${JSON.stringify(shotB)}, sampleWindow);
					const again = await __fettleReadRect(${JSON.stringify(shotRepeat)}, sampleWindow);
					if (!SC.pixelsAgree(a, again, 2)) stable = false;
					results.push(SC.maskContrast(a, b, fg));
				}
				const required = SC.requiredRatio(entry.fontSizePx, entry.fontWeight);
				const combined = SC.combineWindows(results);
				const measure = Object.assign({}, combined, { required: required.required, largeText: required.largeText });
				const tier = SC.evidenceTier(measure, {
					assertable: stable && !combined.unmeasurable,
					reason: stable ? '' : 'the page changed between captures',
					fullCoverage: true,
					logotype: !!entry.logotype,
				});
				out[entry.selector] = { stable, measure, tier: tier.tier, reason: tier.reason, windows: entry.windows.length,
					worstBg: combined.worstBg ? SC.toHex(combined.worstBg) : '', fg: SC.toHex(fg) };
			}
			return out;
		})()`);

		const ratio = await evaluate(cdp, '(() => { const SC = globalThis.ScannerContrast; return { black: SC.contrastRatio({r:0,g:0,b:0},{r:255,g:255,b:255}), grey333: SC.contrastRatio({r:0x33,g:0x33,b:0x33},{r:0,g:0,b:0}), borderline: SC.contrastRatio({r:0x76,g:0x76,b:0x76},{r:255,g:255,b:255}), band: SC.contrastRatio({r:255,g:255,b:255},{r:0x40,g:0x40,b:0x40}) }; })()');
		const near = (value, target, slack) => typeof value === 'number' && Math.abs(value - target) <= (slack || 0.05);

		// FETTLE_DEBUG=1 prints every measured bracket, which is the only
		// practical way to see what a real engine painted when a case moves.
		if (process.env.FETTLE_DEBUG) console.log(JSON.stringify(measured, null, 1));
		const black = measured['#blackOnWhite'];
		check('black on white measures 21:1 exactly, worst and best',
			!!black && near(black.measure.worst, 21) && near(black.measure.best, 21) && black.measure.uniform === true);
		check('black on white is a measured pass', !!black && black.tier === 'pass');

		const grey = measured['#greyOnBlack'];
		check('#333 on #000 measures its true 1.66:1 – the case the distance exclusion could not see',
			!!grey && near(grey.measure.worst, ratio.grey333) && near(grey.measure.best, ratio.grey333));
		check('#333 on #000 is a measured fail', !!grey && grey.tier === 'fail');

		const borderline = measured['#borderline'];
		check('#767676 on #fff measures its true 4.54:1',
			!!borderline && near(borderline.measure.worst, ratio.borderline) && near(borderline.measure.best, ratio.borderline));
		check('#767676 on #fff is a measured pass on a uniform background',
			!!borderline && borderline.measure.uniform === true && borderline.tier === 'pass');

		check('the least-contrast background pixel of #767676 on #fff is the white itself',
			!!borderline && borderline.worstBg === '#ffffff');
		const borderlineSuggestion = borderline && SC_SUGGEST(borderline);
		check('a passing element is offered no colour suggestion', borderlineSuggestion === '');
		const greyCase = measured['#greyOnBlack'];
		const greySuggestionLine = greyCase && SC_SUGGEST(greyCase);
		check('#333 on #000 is offered a lighter passing colour against the black it was measured on',
			(() => {
				const line = greySuggestionLine || '';
				const hex = (line.match(/#[0-9a-f]{6}/) || [])[0];
				const offered = Number((line.match(/(\d+(?:\.\d+)?):1/) || [])[1]);
				return !!hex && hex !== greyCase.fg && hex !== '#000000' && line.includes('#000000')
					&& offered >= greyCase.measure.required;
			})());

		const gradient = measured['#gradient'];
		check('white on a gradient returns a bracket, not one number',
			!!gradient && gradient.measure.worst < gradient.measure.best && gradient.measure.uniform === false);
		check('the gradient bracket sits above the requirement, so it is a measured pass',
			!!gradient && gradient.tier === 'pass');

		const padded = measured['#padded'];
		check('a padded box measures the text, not the padding: 21:1 worst and best',
			!!padded && near(padded.measure.worst, 21) && near(padded.measure.best, 21));

		const whiteOnGrey = measured['#whiteOnGrey'];
		check('white on #767676 measures its true 4.54:1',
			!!whiteOnGrey && near(whiteOnGrey.measure.worst, ratio.borderline) && near(whiteOnGrey.measure.best, ratio.borderline));

		const banded = measured['#banded'];
		check('over two bands, the least-contrast pixel is the lighter band',
			!!banded && banded.worstBg === '#404040');
		check('white over a two-band image brackets both bands’ true ratios',
			!!banded && near(banded.measure.worst, ratio.band, 0.15) && near(banded.measure.best, 21, 0.15));
		check('a banded background is reported non-uniform', !!banded && banded.measure.uniform === false);

		const invisible = measured['#invisible'];
		check('white on white is unmeasurable, never auto-failed',
			!!invisible && invisible.measure.unmeasurable === true && invisible.tier === 'undecidable');

		check('a shadowed text case never reaches the fail tier',
			!measured['#halo'] && (!halo || halo.eligible === false));
		check('a filtered text case never reaches the fail tier',
			!measured['#inverted'] && (!inverted || inverted.eligible === false));

		// 4. The hide must win in the next frame even on a page running
		//    `transition: color 6s`. Chromium transitions
		//    -webkit-text-fill-color too, so what makes the hide instant is the
		//    rule's transition-property override, which cancels the running
		//    transition; the fill half then covers text whose colour the page
		//    sets through -webkit-text-fill-color rather than color.
		const transition = measured['#transition'];
		check('a page mid-transition still masks instantly: the hidden capture recovers 21:1',
			!!transition && near(transition.measure.worst, 21) && near(transition.measure.best, 21));
		// Restoring the text starts the page's own 6 s colour transition, so
		// the repeat capture does not match the first. The stability pair
		// catches that and the element stays a manual check — an assertion
		// refused on a moving page is the guard working.
		check('the transition restarting on restore is caught by the stability pair',
			!!transition && transition.stable === false && transition.tier === 'undecidable'
			&& transition.reason === 'the page changed between captures');
		await evaluate(cdp, `(() => { const style = document.createElement('style'); style.id = '__fettle-fill-only'; style.textContent = '#transition, #transition * { -webkit-text-fill-color: transparent !important; transition-property: none !important; }'; document.head.appendChild(style); return true; })()`);
		await settle(cdp);
		const shotFill = 'data:image/png;base64,' + (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;
		const fillOnly = await evaluate(cdp, `(async () => {
			const SC = globalThis.ScannerContrast;
			const entry = ${JSON.stringify(batch.entries.find(e => e.selector === '#transition'))};
			const a = await __fettleReadRect(${JSON.stringify(shotA)}, entry.windows[0]);
			const b = await __fettleReadRect(${JSON.stringify(shotFill)}, entry.windows[0]);
			return SC.maskContrast(a, b, SC.parseCssColor(entry.fgColor));
		})()`);
		check('-webkit-text-fill-color with transitions stopped hides the glyphs in the next frame, mid-transition',
			!!fillOnly && !fillOnly.unmeasurable && near(fillOnly.worst, 21) && near(fillOnly.best, 21));

		// 5. Teardown restores the page even when nothing else does.
		await evaluate(cdp, `window.__fettleSend({ type: 'scanner:contrast-cleanup' })`);
		check('cleanup removes every hide marker',
			await evaluate(cdp, 'document.querySelectorAll("[data-fettle-contrast-hide]").length') === 0);
		check('cleanup removes the calibration swatch',
			await evaluate(cdp, '!document.getElementById("__a11y-scanner-contrast-swatch")'));

		// 6. Classic scrollbars: the swatch must sit inside the client box, or
		//    its far half is painted under the scrollbar, read back as the
		//    scrollbar's colour, and calibration fails for every element.
		await evaluate(cdp, `(() => { const style = document.createElement('style'); style.id = '__fettle-scrollbars'; style.textContent = 'html { overflow: scroll !important; }'; document.head.appendChild(style); return true; })()`);
		await settle(cdp);
		const box = await evaluate(cdp, '({ client: document.documentElement.clientWidth, inner: window.innerWidth, clientH: document.documentElement.clientHeight })');
		check('the scrollbar case really narrows the client box', box.client < box.inner);
		const scrolled = await evaluate(cdp, `window.__fettleSend({ type: 'scanner:contrast-batch', payload: ${JSON.stringify({ selectors: ['#blackOnWhite'], scrollTo: '#blackOnWhite', token: 'smoke-scrollbars' })} })`);
		const swatch = scrolled && scrolled.swatch;
		check('a swatch is placed with scrollbars showing', !!swatch);
		check('the swatch lies inside the client box, clear of the scrollbars',
			!!swatch && swatch.rect.x + swatch.rect.width <= box.client && swatch.rect.y + swatch.rect.height <= box.clientH);
		const shotSwatch = 'data:image/png;base64,' + (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;
		const readBack = swatch ? await evaluate(cdp, `(async () => {
			const swatch = ${JSON.stringify(swatch)};
			const out = [];
			for (let i = 0; i < 2; i += 1) {
				const rect = { x: swatch.rect.x + i * swatch.halfWidth + 2, y: swatch.rect.y + 2, width: swatch.halfWidth - 4, height: swatch.rect.height - 4 };
				const px = await __fettleReadRect(${JSON.stringify(shotSwatch)}, rect);
				let r = 0, g = 0, b = 0;
				const n = px.data.length / 4;
				for (let j = 0; j < px.data.length; j += 4) { r += px.data[j]; g += px.data[j + 1]; b += px.data[j + 2]; }
				out.push({ r: r / n, g: g / n, b: b / n, hex: swatch.colours[i].hex });
			}
			return out;
		})()`) : [];
		const hexRgb = hex => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });
		check('both swatch halves read back as their own colours, so calibration can succeed',
			readBack.length === 2 && readBack.every(half => {
				const want = hexRgb(half.hex);
				return Math.abs(half.r - want.r) <= 3 && Math.abs(half.g - want.g) <= 3 && Math.abs(half.b - want.b) <= 3;
			}));
		await evaluate(cdp, `window.__fettleSend({ type: 'scanner:contrast-cleanup' })`);
	} finally {
		browser.close();
	}

	if (failures) {
		console.error(`${failures} contrast mask browser check(s) failed.`);
		process.exit(1);
	}
	console.log('All contrast mask browser checks passed.');
	process.exit(0);
})().catch(err => {
	console.error(err && err.stack || err);
	process.exit(1);
});
