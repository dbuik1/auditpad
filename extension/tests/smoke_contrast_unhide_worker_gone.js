'use strict';

// why-test: bug – the contrast teardown's unhide request rejected unhandled when the worker had gone away.

/* Smoke test for extension/content/content-script.js — the contrast
   watchdog's teardown asks the worker to drop its hide sheet. When the
   worker has gone (the extension reloading, a discarded worker), that
   request rejects, and the rejection must be absorbed in the page.
   Run with: node extension/tests/smoke_contrast_unhide_worker_gone.js

   Standalone, no test framework — asserts and exits explicitly. */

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

const unhandled = [];
process.on('unhandledRejection', reason => { unhandled.push(reason); });

const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
	pretendToBeVisual: true,
});
const { window } = dom;
window.ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
window.ScannerPalette = require(path.join(__dirname, '..', 'shared', 'palette.js'));
window.ScannerElementDetect = require(path.join(__dirname, '..', 'shared', 'element-detect.js'));
window.ScannerDomIdentity = require(path.join(__dirname, '..', 'shared', 'dom-identity.js'));

let onMessageListener = null;
const sent = [];
window.chrome = {
	runtime: {
		sendMessage(message) {
			sent.push(message && message.type);
			if (message && message.type === 'scanner:contrast-unhide') {
				return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
			}
			return Promise.resolve({ ok: true });
		},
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

function send(message) {
	return new Promise((resolve, reject) => {
		let settled = false;
		const async = onMessageListener(message, {}, r => { settled = true; resolve(r); });
		if (async !== true && !settled) reject(new Error(`no response for ${message.type}`));
	});
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
	const armed = await send({ type: 'scanner:contrast-arm-hide' });
	check('arming the contrast hide answers', !!armed && armed.ok === true);

	// Leaving the page runs the teardown that asks the worker to unhide.
	window.dispatchEvent(new window.Event('pagehide'));
	await wait(20);

	check('the teardown asked the worker to drop its hide sheet',
		sent.includes('scanner:contrast-unhide'));
	check('a worker that has gone leaves no unhandled rejection behind',
		unhandled.length === 0);

	if (failures) {
		console.error(`${failures} contrast-unhide smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All contrast-unhide smoke checks passed.');
	process.exit(0);
})().catch(err => {
	console.error('FAIL: contrast-unhide smoke threw.');
	console.error(err && err.stack || err);
	process.exit(1);
});
