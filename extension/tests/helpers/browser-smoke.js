/* Shared steps for the Scanner's real-browser smokes: what a missing unpacked
   extension means in the browser that ran, and bounded waits on a condition
   in place of fixed delays. */
'use strict';

const crypto = require('crypto');
const http = require('http');
const path = require('path');
const { evaluate, markDocument, settle } = require('../../../tests/js/helpers/chromium.js');

// Google Chrome removed --load-extension in version 137. Chromium, Chrome for
// Testing and Edge still load an unpacked extension from the command line.
const CHROME_IGNORES_LOAD_EXTENSION_FROM = 137;

const SKIP_MESSAGE = 'this browser did not load the unpacked extension (branded Google Chrome 137+ ignores --load-extension). Set A11Y_SMOKE_BROWSER to a Chromium or Chrome for Testing binary to run this smoke.';

/* Poll `probe` until it returns a truthy value or `timeoutMs` passes, and
   return its last value. A probe that throws counts as not yet: a page
   between documents rejects evaluations until the new one is up. The caller
   checks the value, so a condition that never holds fails the check it
   stands for rather than hanging the smoke. */
async function until(probe, timeoutMs = 10000) {
	const deadline = Date.now() + timeoutMs;
	let value;
	for (;;) {
		try { value = await probe(); } catch (e) { value = undefined; }
		if (value || Date.now() >= deadline) return value;
		await new Promise(resolve => setTimeout(resolve, 100));
	}
}

/* Open `url` in the page target and return once the new document satisfies
   `readyExpression`. The old document is marked first, so a reload of the
   same address cannot satisfy the wait on the page it replaces. */
async function navigateAndWait(cdp, url, readyExpression, timeoutMs = 15000) {
	await markDocument(cdp);
	await cdp.send('Page.navigate', { url });
	const ready = await until(() => evaluate(cdp, `!window.__previousDocument && (${readyExpression})`, 2000), timeoutMs);
	if (!ready) throw new Error(`${url} did not reach its ready state within ${timeoutMs} ms: ${readyExpression}`);
	await settle(cdp);
}

function requestJson(url, method) {
	return new Promise((resolve, reject) => {
		const req = http.request(url, { method }, res => {
			let body = '';
			res.setEncoding('utf8');
			res.on('data', chunk => { body += chunk; });
			res.on('end', () => {
				try { resolve(JSON.parse(body)); } catch (e) { reject(new Error(`${url} answered ${res.statusCode}: ${body.slice(0, 200)}`)); }
			});
		});
		req.on('error', reject);
		req.end();
	});
}

/* The browser's product name and major version. Browser.getVersion reports
   "Chrome/N" for Google Chrome, Chromium and Chrome for Testing alike, so the
   name is read from the first row of chrome://version, opened in a tab of its
   own and closed again. */
async function browserIdentity(browser) {
	const version = await browser.cdp.send('Browser.getVersion');
	const major = Number((/\/(\d+)\./.exec(version.product || '') || [])[1]) || 0;
	const base = `http://127.0.0.1:${browser.port}`;
	const tab = await requestJson(`${base}/json/new?chrome://version`, 'PUT');
	try {
		const client = browser.attach(tab);
		const text = await until(() => evaluate(client, `document.readyState === 'complete' && document.body ? document.body.innerText : ''`, 2000), 5000);
		const row = /^([^\t\n]+)\t\d+\.\d+/m.exec(text || '');
		return { name: row ? row[1].trim() : '', major, product: version.product || '' };
	} finally {
		await requestJson(`${base}/json/close/${tab.id}`, 'GET').catch(() => {});
	}
}

/* The id Chromium gives an unpacked extension with no "key" in its manifest:
   the first 32 hex digits of the SHA-256 of its absolute path, each digit
   written as a letter from a to p. */
function unpackedExtensionId(extensionDir) {
	const hex = crypto.createHash('sha256').update(path.resolve(extensionDir)).digest('hex').slice(0, 32);
	return Array.from(hex, digit => String.fromCharCode(97 + parseInt(digit, 16))).join('');
}

/* Call when the extension's service worker never appeared. Returns
   { skip: true, message } only where the browser is Google Chrome 137 or
   later and the extension in `extensionDir` has no target at all; every other
   case returns { skip: false, message } for the smoke to fail with. The
   browser's own component extensions run workers too, so only targets under
   this extension's id count. */
async function missingExtension(browser, extensionDir) {
	const targets = await browser.listTargets();
	const origin = `chrome-extension://${unpackedExtensionId(extensionDir)}/`;
	const extensionTargets = targets.filter(t => String(t.url || '').startsWith(origin));
	if (extensionTargets.length) {
		return { skip: false, message: `The unpacked extension did not start its service worker (extension targets present: ${extensionTargets.map(t => t.type).join(', ')})` };
	}
	let identity;
	try {
		identity = await browserIdentity(browser);
	} catch (e) {
		return { skip: false, message: `The unpacked extension did not load, and the browser could not be identified to tell why: ${e.message}` };
	}
	if (identity.name === 'Google Chrome' && identity.major >= CHROME_IGNORES_LOAD_EXTENSION_FROM) {
		return { skip: true, message: SKIP_MESSAGE };
	}
	const named = identity.name || identity.product || 'This browser';
	return { skip: false, message: `The unpacked extension did not load in ${named} ${identity.major || ''}`.trim() + `: no target under ${origin} appeared, and only Google Chrome ${CHROME_IGNORES_LOAD_EXTENSION_FROM} or later ignores --load-extension` };
}

module.exports = { browserIdentity, missingExtension, navigateAndWait, unpackedExtensionId, until };
