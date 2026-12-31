/* Real-browser proof that the Workbench keeps a WebP screenshot in the Word
   report by redrawing it as PNG before the report is written.

   Run: node tests/js/smoke_browser_image_conversion.js

   What it asserts, on a file:// copy of the Workbench:
   - WorkbenchGenerate.convertImages swaps a WebP picture for a PNG of the
     same pixel size, converts a repeated picture once, leaves a picture
     Word takes and one the browser cannot decode as they were, never
     changes the document it was given, and returns a document with
     nothing to convert as it is;
   - an audit carrying a WebP finding screenshot, imported and generated
     through the dialog, gives a report that says nothing was left out,
     with every picture a PNG or JPEG carrying alternative text, and the
     WebP screenshot present at its own pixel size.

   Environmental note: needs a local Edge/Chrome/Chromium build; fails with
   its remedy rather than skipping. */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, waitForNewDocument } = require('./helpers/chromium');
const { openFileScript } = require('./helpers/open-file');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const COPY = WorkbenchGenerate.COPY;

const VERSION_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).reportVersion;
// The done line may add the version the report issued, and nothing else, for nothing to be left out.
function saysOnlyDone(status) {
	if (status === COPY.statusDone) return true;
	const [before, after] = VERSION_COPY.issued('\u0000').split('\u0000');
	const rest = status.startsWith(`${COPY.statusDone} ${before}`) ? status.slice(COPY.statusDone.length + 1 + before.length) : null;
	return rest !== null && rest.endsWith(after) && rest.length > after.length && !rest.slice(0, rest.length - after.length).includes(' ');
}
const MENU = WorkbenchGenerate.MENU_BUTTON_ID;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

if (!findBrowsers().length) {
	console.error('  FAIL No test Chromium or Chrome for Testing build found (environmental, not a product regression)');
	process.exit(1);
}

// The size the WebP test picture is drawn at, distinct from the fixture's
// own 1 by 1 screenshots so the converted one can be found in the report.
const WIDTH = 7;
const HEIGHT = 3;

const INSTRUMENTATION = `(() => {
	window.__fettleRun = { blobs: [] };
	const createObjectURL = URL.createObjectURL.bind(URL);
	URL.createObjectURL = value => { window.__fettleRun.blobs.push(value); return createObjectURL(value); };
})();`;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(cdp, expression, { timeoutMs = 60000, label = expression } = {}) {
	const begun = Date.now();
	while (Date.now() - begun < timeoutMs) {
		if (await evaluate(cdp, expression)) return true;
		await delay(150);
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

function pngSize(bytes) {
	const signature = [0x89, 0x50, 0x4E, 0x47];
	if (!signature.every((value, index) => bytes[index] === value)) return null;
	return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
}

const dialog = '.generate-report-overlay';

(async () => {
	console.log('Screenshot conversion for the Word report');
	const url = fileUrl(path.join(ROOT, 'index.html'));
	const { cdp, close } = await launchBrowser({ url: 'about:blank', profilePrefix: 'fettle-image-convert-' });
	try { await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch (e) { /* older builds */ }
	await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENTATION });
	try {
		await cdp.send('Page.navigate', { url });
		await waitFor(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')`,
			{ timeoutMs: 30000, label: 'the Workbench booting with its Generate Word report button' });

		const webp = await evaluate(cdp, `(() => {
			const canvas = document.createElement('canvas');
			canvas.width = ${WIDTH};
			canvas.height = ${HEIGHT};
			const context = canvas.getContext('2d');
			context.fillStyle = '#b00';
			context.fillRect(0, 0, ${WIDTH}, ${HEIGHT});
			return canvas.toDataURL('image/webp', 1);
		})()`);
		check('the browser can make the WebP test picture', webp.startsWith('data:image/webp;base64,'), webp.slice(0, 40));

		// ---- the conversion itself ---------------------------------------------

		const unit = await evaluate(cdp, `(async () => {
			const webp = ${JSON.stringify(webp)};
			const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
			const broken = 'data:image/webp;base64,AAAA';
			const parts = { report: window.FettleReportDocument };
			const source = { findings: [{ image: webp, images: [webp, png] }, { image: broken }], note: 'kept' };
			const before = JSON.stringify(source);
			const converted = await WorkbenchGenerate.convertImages(window, parts, source);
			const untouched = { findings: [{ image: png }] };
			return {
				unchanged: JSON.stringify(source) === before,
				first: converted.findings[0].image,
				repeat: converted.findings[0].images[0],
				png: converted.findings[0].images[1] === png,
				broken: converted.findings[1].image === broken,
				note: converted.note,
				same: (await WorkbenchGenerate.convertImages(window, parts, untouched)) === untouched,
			};
		})()`);
		const firstSize = unit.first && unit.first.startsWith('data:image/png;base64,')
			? pngSize(Buffer.from(unit.first.split(',')[1], 'base64')) : null;
		check('a WebP picture becomes a PNG of the same pixel size',
			!!firstSize && firstSize.w === WIDTH && firstSize.h === HEIGHT, JSON.stringify(firstSize));
		check('a repeated picture is converted to the same PNG', unit.repeat === unit.first);
		check('a PNG and a picture the browser cannot decode stay as they were', unit.png && unit.broken);
		check('the document passed in is unchanged and other values are carried over', unit.unchanged && unit.note === 'kept');
		check('a document with nothing to convert is returned as it is', unit.same);

		// ---- the report, through the dialog ----------------------------------

		const audit = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
		audit.findings[0].image = webp;
		await markDocument(cdp);
		await evaluate(cdp, openFileScript(JSON.stringify(JSON.stringify(audit))));
		// The open audit is the empty first-run one, so the import replaces it
		// without asking and reloads with the imported audit.
		await waitForNewDocument(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')
			&& !!document.getElementById('project-title')?.value
			&& document.getElementById('project-title').value === ${JSON.stringify(audit.projectDetails['project-title'])}`,
			30000, 'the Workbench reloading with the imported audit');

		await evaluate(cdp, `document.getElementById('${MENU}').click(); true`);
		await waitFor(cdp, `!!document.querySelector('${dialog} [data-act="generate"]')`, { timeoutMs: 20000, label: 'the generate dialog' });
		await evaluate(cdp, `document.querySelector('${dialog} [data-act="generate"]').click(); true`);
		await waitFor(cdp, `window.__fettleRun.blobs.length >= 1 || !!document.querySelector('${dialog} .generate-report-failure')`,
			{ label: 'the report to be generated' });
		const status = await evaluate(cdp, `document.querySelector('${dialog} .generate-report-status')?.textContent || ''`);
		check('the report says nothing was left out', saysOnlyDone(status), status);

		const base64 = await evaluate(cdp, `(async () => {
			const bytes = new Uint8Array(await window.__fettleRun.blobs[0].arrayBuffer());
			let binary = '';
			for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
			return btoa(binary);
		})()`);
		const { PizZip } = runtime.loadLibraries();
		const zip = new PizZip(Buffer.from(base64, 'base64'));
		const media = Object.keys(zip.files).filter(name => name.startsWith('word/media/fettle-image'));
		const sizes = media.map(name => pngSize(Buffer.from(zip.file(name).asUint8Array())));
		check('every report picture is a PNG, the converted screenshot among them at its own size',
			media.length > 0 && media.every(name => name.endsWith('.png')) && sizes.some(size => size && size.w === WIDTH && size.h === HEIGHT),
			JSON.stringify({ media, sizes }));
		const documentXml = zip.file('word/document.xml').asText();
		const described = Array.from(documentXml.matchAll(/<pic:cNvPr [^>]*descr="([^"]*)"/g)).map(match => match[1]);
		check('every picture in the report carries alternative text',
			described.length === media.length && described.every(Boolean), JSON.stringify(described));
	} catch (error) {
		failures += 1;
		console.error(`  FAIL ${error.message}`);
	}
	close();
	console.log(failures ? `\nFAILED (${failures})` : '\nAll screenshot conversion checks passed');
	process.exit(failures ? 1 : 0);
})();
