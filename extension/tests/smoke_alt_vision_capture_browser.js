/* Browser-level smoke – the two routes that give the alt-text image reading
   its pixels, against a real engine. jsdom decodes no image and draws
   nothing, so the file copy, the tab cut and the colours they carry are
   only meaningful in a real Chromium, driven through the repository's own
   CDP harness (tests/js/helpers/chromium.js).

   Run: node extension/tests/smoke_alt_vision_capture_browser.js
   No browser installed → the smoke reports the environment and exits 0; a
   runner without an engine is not a product failure.

   What runs is the shipped code. A page served from this machine loads the
   worker's CONTENT_FILES list, read out of
   extension/background/service-worker.js, behind a small chrome.* stub,
   plus shared/image-capture.js. The tab cut is the worker's own
   cropCapture, read out of the worker source, run on a CDP capture of the
   viewport, which is what captureVisibleTab returns.

   Pinned:
     - the page half gathers each image's address and loaded size, and the
       route rule picks the file for a loaded image, the tab for an inline
       drawing, and skips a one-pixel spacer;
     - the file route returns encoded JPEG no larger than 1024 pixels on
       its longer edge, with the image's own colours, and refuses a file
       that is not an image;
     - the tab route brings the image into view, takes down anything the
       Scanner drew over it, and cuts exactly the image: the cut carries
       the image's colour and not the overlay's. */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { evaluate, launchBrowser, settle, findBrowsers } = require(path.join(REPO, 'tests', 'js', 'helpers', 'chromium.js'));
const { stripJsComments, bracedBlockAfter } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));
const Images = require(path.join(REPO, 'tools', 'alt-vision-images.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { failures += 1; console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`); }
}

const WORKER = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');

// The bundle the worker injects for a scan, so the page under test loads
// exactly the files that ship, in the same order.
function contentFiles() {
	const match = WORKER.match(/const CONTENT_FILES = \[([\s\S]*?)\];/);
	if (!match) throw new Error('CONTENT_FILES could not be read out of the service worker');
	return stripJsComments(match[1]).split(',').map(entry => entry.trim().replace(/^'|'$/g, '')).filter(Boolean);
}

// The worker's tab cut and the helpers it calls, as the worker defines them.
function workerCropSource() {
	const constant = name => {
		const found = new RegExp(`const ${name} = [^;]+;`).exec(WORKER);
		if (!found) throw new Error(`${name} could not be read out of the service worker`);
		return found[0];
	};
	const fn = (prefix, name) => {
		const body = bracedBlockAfter(WORKER, `${prefix}function ${name}(`);
		const signature = new RegExp(`${prefix}function ${name}\\(([^)]*)\\)`).exec(WORKER);
		if (!body || !signature) throw new Error(`${name} could not be read out of the service worker`);
		return `${prefix}function ${name}(${signature[1]}) ${body}`;
	};
	return [
		constant('CROP_MARGIN_CSS_PX'),
		constant('CROP_MAX_EDGE_PX'),
		constant('CROP_JPEG_QUALITY'),
		fn('', 'base64FromArrayBuffer'),
		fn('async ', 'blobToDataUrl'),
		fn('async ', 'cropCapture'),
	].join('\n');
}

const CHART = { width: 480, height: 300, background: '#ffffff', shapes: [{ rect: [0, 0, 240, 300], colour: '#1f6feb' }, { rect: [240, 0, 240, 300], colour: '#d32f2f' }] };
const WIDE = { width: 2000, height: 1000, background: '#0b8043', shapes: [] };
const BANNER = { width: 200, height: 120, background: '#f4b400', shapes: [] };
const PIXEL = { width: 1, height: 1, background: '#ffffff', shapes: [] };

const PAGE = `<!doctype html><html lang="en-GB"><head><title>Capture</title>
<style>body { margin: 0; font: 16px sans-serif; } .spacer { height: 1600px; }</style></head><body>
<main>
	<h1>Images</h1>
	<img id="chart" src="/chart.png" alt="Chart" width="480" height="300">
	<img id="wide" src="/wide.png" alt="Field" width="400" height="200">
	<img id="pixel" src="/pixel.png" alt="spacer" width="1" height="1">
	<svg id="drawing" role="img" aria-label="Drawn shape" width="120" height="80"><rect width="120" height="80" fill="#7e57c2"></rect></svg>
	<div class="spacer"></div>
	<img id="banner" src="/banner.png" alt="Open day" width="200" height="120">
	<div class="spacer"></div>
</main>
</body></html>`;

function serve() {
	const files = {
		'/': { type: 'text/html; charset=utf-8', body: Buffer.from(PAGE) },
		'/chart.png': { type: 'image/png', body: Images.encodePng(Images.render(CHART)) },
		'/wide.png': { type: 'image/png', body: Images.encodePng(Images.render(WIDE)) },
		'/banner.png': { type: 'image/png', body: Images.encodePng(Images.render(BANNER)) },
		'/pixel.png': { type: 'image/png', body: Images.encodePng(Images.render(PIXEL)) },
		'/not-image': { type: 'text/html; charset=utf-8', body: Buffer.from('<p>Not an image</p>') },
	};
	const server = http.createServer((request, response) => {
		const file = files[new URL(request.url, 'http://127.0.0.1').pathname];
		if (!file) { response.writeHead(404); response.end(); return; }
		response.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.body.length, 'Cache-Control': 'no-store' });
		response.end(file.body);
	});
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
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

// The colour at a point of an encoded image, decoded by the engine.
const SAMPLE = `window.__fettleSample = async (data, x, y) => {
	const bitmap = await createImageBitmap(await (await fetch(data)).blob());
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d');
	context.drawImage(bitmap, 0, 0);
	const pixel = Array.from(context.getImageData(Math.round(x * bitmap.width), Math.round(y * bitmap.height), 1, 1).data).slice(0, 3);
	return { width: bitmap.width, height: bitmap.height, pixel };
}; true`;

const PRIMITIVES = '{ fetch: (input, init) => fetch(input, init), createImageBitmap: blob => createImageBitmap(blob), OffscreenCanvas }';
const send = (cdp, message) => evaluate(cdp, `window.__fettleSend(${JSON.stringify(message)})`);
const near = (pixel, hex, tolerance = 14) => {
	const rgb = Images.colourOf(hex);
	return Array.isArray(pixel) && pixel.every((value, index) => Math.abs(value - rgb[index]) <= tolerance);
};

(async () => {
	if (!findBrowsers().length) {
		console.log('SKIP: no Chromium-family browser is installed – the image capture routes were not exercised.');
		process.exit(0);
	}
	const server = await serve();
	const origin = `http://127.0.0.1:${server.address().port}`;
	const browser = await launchBrowser({ url: `${origin}/`, profilePrefix: 'fettle-alt-vision-capture-' });
	const { cdp } = browser;
	try {
		await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
		await settle(cdp);
		await evaluate(cdp, `new Promise(resolve => { const all = Array.from(document.images); let left = all.length; if (!left) resolve(true); all.forEach(img => { if (img.complete) { if (!--left) resolve(true); } else img.addEventListener('load', () => { if (!--left) resolve(true); }, { once: true }); }); })`);
		await evaluate(cdp, HARNESS);
		for (const file of contentFiles()) {
			await evaluate(cdp, fs.readFileSync(path.join(ROOT, file), 'utf8'));
		}
		await evaluate(cdp, fs.readFileSync(path.join(ROOT, 'shared', 'image-capture.js'), 'utf8'));
		// The crop's bounds come from the shared evidence module, which the
		// worker imports before it.
		await evaluate(cdp, fs.readFileSync(path.join(ROOT, 'shared', 'evidence.js'), 'utf8'));
		await evaluate(cdp, `${workerCropSource()}\nwindow.__fettleCrop = cropCapture; true`);
		await evaluate(cdp, SAMPLE);

		// 1. The page half and the route rule.
		const page = await send(cdp, { type: 'scanner:ai-image-contexts' });
		check('the page half answers with every image', !!page && page.ok && Array.isArray(page.images), JSON.stringify(page && page.error));
		const images = (page && page.images) || [];
		const bySelector = selector => images.find(entry => entry.selector === selector) || {};
		const chart = bySelector('#chart');
		check('a loaded image carries its address and its loaded size',
			chart.address === `${origin}/chart.png` && chart.loaded === true && chart.naturalWidth === 480 && chart.naturalHeight === 300, JSON.stringify(chart));
		const routes = await evaluate(cdp, `(${JSON.stringify(images)}).map(entry => [entry.selector, ScannerImageCapture.routeFor(entry)])`);
		const routeOf = selector => (routes.find(pair => pair[0] === selector) || [])[1];
		check('the file route is taken for a loaded image', routeOf('#chart') === 'fetch' && routeOf('#banner') === 'fetch', JSON.stringify(routes));
		check('an inline drawing is cut from the tab', routeOf('#drawing') === 'tab', JSON.stringify(routes));
		check('a one-pixel spacer is skipped', routeOf('#pixel') === 'skip', JSON.stringify(routes));

		// 2. The file route.
		const fetched = await evaluate(cdp, `ScannerImageCapture.copyFrom(${JSON.stringify(chart.address)}, ${PRIMITIVES})`);
		check('the file route returns encoded JPEG at the file\'s own size', !!fetched && fetched.ok && /^data:image\/jpeg;base64,/.test(fetched.data) && fetched.width === 480 && fetched.height === 300, JSON.stringify(fetched && { ok: fetched.ok, reason: fetched.reason }));
		const left = fetched && fetched.ok ? await evaluate(cdp, `window.__fettleSample(${JSON.stringify(fetched.data)}, 0.25, 0.5)`) : null;
		const right = fetched && fetched.ok ? await evaluate(cdp, `window.__fettleSample(${JSON.stringify(fetched.data)}, 0.75, 0.5)`) : null;
		check('the copy carries the image\'s own colours', !!left && near(left.pixel, '#1f6feb') && near(right.pixel, '#d32f2f'), JSON.stringify([left, right]));
		const wide = await evaluate(cdp, `ScannerImageCapture.copyFrom(${JSON.stringify(`${origin}/wide.png`)}, ${PRIMITIVES})`);
		check('a file larger than 1024 pixels is made smaller, keeping its shape', !!wide && wide.ok && wide.width === 1024 && wide.height === 512, JSON.stringify(wide && { ok: wide.ok, width: wide.width, height: wide.height }));
		const notImage = await evaluate(cdp, `ScannerImageCapture.copyFrom(${JSON.stringify(`${origin}/not-image`)}, ${PRIMITIVES})`);
		check('a file that is not an image is refused', !!notImage && notImage.ok === false && notImage.reason === 'not-an-image', JSON.stringify(notImage));

		// 3. The tab route.
		await evaluate(cdp, `(() => {
			const box = document.getElementById('banner').getBoundingClientRect();
			const overlay = document.createElement('div');
			overlay.id = '__a11y-scanner-overlay';
			overlay.style.cssText = 'position:absolute;background:#00ff00;left:' + (box.left + scrollX) + 'px;top:' + (box.top + scrollY) + 'px;width:' + box.width + 'px;height:' + box.height + 'px;z-index:2147483646';
			document.body.appendChild(overlay);
			return true;
		})()`);
		const located = await send(cdp, { type: 'scanner:ai-locate-image', selector: '#banner' });
		check('the image below the fold is brought into view whole',
			!!located && located.ok && located.partial === false && Math.round(located.rect.width) === 200 && Math.round(located.rect.height) === 120 && located.rect.y >= 0 && located.rect.y + located.rect.height <= located.viewport.height, JSON.stringify(located));
		check('anything the Scanner drew over the page is taken down first', await evaluate(cdp, '!document.getElementById("__a11y-scanner-overlay")') === true);
		await settle(cdp);
		const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
		const cut = located && located.ok
			? await evaluate(cdp, `window.__fettleCrop(${JSON.stringify(`data:image/png;base64,${shot.data}`)}, ${JSON.stringify(located.rect)}, ${located.dpr}, ${JSON.stringify(located.viewport)}, 0)`)
			: null;
		const copied = cut ? await evaluate(cdp, `ScannerImageCapture.copyFrom(${JSON.stringify(cut)}, ${PRIMITIVES})`) : null;
		check('the cut is made into the same encoded copy', !!copied && copied.ok && /^data:image\/jpeg;base64,/.test(copied.data), JSON.stringify(copied && { ok: copied.ok, reason: copied.reason }));
		const centre = copied && copied.ok ? await evaluate(cdp, `window.__fettleSample(${JSON.stringify(copied.data)}, 0.5, 0.5)`) : null;
		const corner = copied && copied.ok ? await evaluate(cdp, `window.__fettleSample(${JSON.stringify(copied.data)}, 0.04, 0.06)`) : null;
		check('the cut is the image at its own edges', !!centre && Math.abs(centre.width - 200) <= 1 && Math.abs(centre.height - 120) <= 1, JSON.stringify(centre));
		check('the cut carries the image\'s colour and not the overlay\'s, to its corners', !!centre && near(centre.pixel, '#f4b400') && near(corner.pixel, '#f4b400'), JSON.stringify([centre, corner]));
	} catch (error) {
		failures += 1;
		console.error(`FAIL: the run stopped: ${(error && error.stack) || error}`);
	} finally {
		await browser.close();
		server.close();
	}
	if (failures) {
		console.error(`\n${failures} check${failures === 1 ? '' : 's'} failed.`);
		process.exit(1);
	}
	console.log('\nAll checks passed.');
	process.exit(0);
})();
