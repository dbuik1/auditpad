'use strict';

/* Smoke test for extension/content/content-script.js — cancelling an area
   selection from the side panel.
   Run with: node extension/tests/smoke_region_cancel.js

   The selection layer's own Escape is a keydown on the page, so it only
   reaches the layer when the page holds keyboard focus. A selection
   started from the side panel leaves focus in the panel, so without a
   message route the auditor is left with the page under the selection
   scrim and no keyboard way out. scanner:cancel-region runs the very
   cancel Escape runs: the pending scanner:select-region promise resolves
   with the same cancelled result, and the layer is torn down.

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

const REGION_ID = '__a11y-scanner-region';

const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1><button id="opener">Capture area</button></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
	pretendToBeVisual: true,
});
const { window } = dom;
const { document } = window;
window.ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
window.ScannerPalette = require(path.join(__dirname, '..', 'shared', 'palette.js'));
window.ScannerElementDetect = require(path.join(__dirname, '..', 'shared', 'element-detect.js'));
window.ScannerDomIdentity = require(path.join(__dirname, '..', 'shared', 'dom-identity.js'));

let onMessageListener = null;
window.chrome = {
	runtime: {
		sendMessage() { return Promise.resolve({ ok: true }); },
		onMessage: {
			addListener(fn) { onMessageListener = fn; },
		},
	},
};

window.eval(fs.readFileSync(path.join(__dirname, '..', 'content', 'content-script.js'), 'utf8'));
if (!onMessageListener) {
	console.error('FAIL: content/content-script.js did not register a runtime message listener.');
	process.exit(1);
}

// Message routing mirrors chrome.runtime: a handler returning true answers
// later, so the caller gets a promise for the eventual response.
function send(message) {
	return new Promise((resolve, reject) => {
		let settled = false;
		const async = onMessageListener(message, {}, r => { settled = true; resolve(r); });
		if (async !== true && !settled) reject(new Error(`no response for ${message.type}`));
	});
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

(async () => {
	// Nothing in flight: cancelling is a no-op that still answers, so a
	// stray Escape from the panel never rejects.
	const idle = await send({ type: 'scanner:cancel-region' });
	check('cancelling with no selection in flight answers without error',
		!!idle && idle.ok === true && idle.cancelled === false);

	const opener = document.getElementById('opener');
	opener.focus();

	const pending = send({ type: 'scanner:select-region' });
	await tick();
	check('the selection layer is up while the selection is in flight',
		!!document.getElementById(REGION_ID));

	const cancelResponse = await send({ type: 'scanner:cancel-region' });
	check('the cancel route reports that it cancelled a live selection',
		!!cancelResponse && cancelResponse.ok === true && cancelResponse.cancelled === true);

	const result = await pending;
	check('the pending selection resolves as cancelled, in the shape Escape already produced',
		!!result && result.ok === false && result.cancelled === true && typeof result.error === 'string');
	check('cancelling tears the selection layer down',
		!document.getElementById(REGION_ID));
	check('the opener gets keyboard focus back on cancel',
		document.activeElement === opener);

	// The reference is cleared on the way out, so a second cancel finds
	// nothing rather than firing into a finished selection.
	const again = await send({ type: 'scanner:cancel-region' });
	check('a second cancel finds nothing left to cancel',
		!!again && again.ok === true && again.cancelled === false);

	// Escape in the page is unchanged: same result, same teardown.
	const pendingTwo = send({ type: 'scanner:select-region' });
	await tick();
	const layer = document.getElementById(REGION_ID);
	check('a fresh selection puts the layer back up', !!layer);
	layer.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	const escResult = await pendingTwo;
	check('Escape in the page still cancels with the same result shape',
		!!escResult && escResult.ok === false && escResult.cancelled === true);
	check('Escape in the page still tears the layer down',
		!document.getElementById(REGION_ID));

	if (failures) {
		console.error(`${failures} region-cancel smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All region-cancel smoke checks passed.');
	process.exit(0);
})().catch(err => {
	console.error('FAIL: region-cancel smoke threw.');
	console.error(err && err.stack || err);
	process.exit(1);
});
