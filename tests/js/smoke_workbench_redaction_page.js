// why-test: security – the redaction mapping is the key to undoing the redaction, so running it in the page must send, store and export nothing.
//
// Run: node tests/js/smoke_workbench_redaction_page.js
//
// Loads the Workbench from file:// with every external origin blocked,
// then redacts the invented corpus in the page through the
// WorkbenchRedaction global that index.html loads. It checks that the page
// gives the same text and mapping as Node, and that while it runs nothing
// is requested, stored, posted or offered for download.
//
// Environmental note: needs a local Edge/Chrome/Chromium build. If none is
// installed this fails for environmental reasons, not as a regression.
'use strict';
process.on('uncaughtException', error => { console.error('UNCAUGHT:', error && error.stack || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, waitForNewDocument } = require('./helpers/chromium');

const ROOT = path.join(__dirname, '..', '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));
const Redaction = require(path.join(ROOT, 'app', 'workbench-redaction.js'));
const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'redaction-uk-corpus.json'), 'utf8'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log('  OK ' + label);
	} else {
		console.error('  FAIL ' + label + (detail ? `\n       ${detail}` : ''));
		failures++;
	}
}

const expected = corpus.documents.map(doc => {
	const result = Redaction.redactText(doc.text, { profile: doc.profile, audit: doc.audit });
	return { text: result.text, map: Redaction.mapDocument(result.registry) };
});

if (!findBrowsers().length) {
	console.error('  FAIL No test Chromium or Chrome for Testing build found (environmental, not a product regression)');
	process.exit(1);
}

(async () => {
	console.log('Redaction in the page');
	const { cdp, close } = await launchBrowser({ url: APP_URL, profilePrefix: 'fettle-redaction-' });
	try {
		await cdp.send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
		await cdp.send('Network.enable');
		const requests = [];
		let recording = false;
		cdp.ws.addEventListener('message', event => {
			const message = JSON.parse(event.data);
			if (!recording || message.method !== 'Network.requestWillBeSent') return;
			// Chrome reports the stylesheet's inline icons as requests whenever it paints them; a data: address never leaves the page.
			const url = message.params?.request?.url || '';
			if (!url.startsWith('data:')) requests.push(url);
		});
		await markDocument(cdp);
		await cdp.send('Page.navigate', { url: APP_URL });
		await waitForNewDocument(cdp, `document.readyState === 'complete' && !!document.getElementById('workbench-tutorial-panel')`);
		check('index.html loads the module as a classic script', await evaluate(cdp, `typeof WorkbenchRedaction === 'object' && typeof WorkbenchRedaction.redactText === 'function'`));

		recording = true;
		const outcome = await evaluate(cdp, `(async () => {
			const calls = [];
			const watch = (owner, name, label) => {
				const original = owner[name];
				if (typeof original !== 'function') return;
				owner[name] = function (...args) { calls.push(label); return original.apply(this, args); };
			};
			watch(window, 'fetch', 'fetch');
			watch(XMLHttpRequest.prototype, 'open', 'XMLHttpRequest');
			watch(navigator, 'sendBeacon', 'sendBeacon');
			watch(Storage.prototype, 'setItem', 'Storage.setItem');
			watch(IDBFactory.prototype, 'open', 'indexedDB.open');
			watch(window, 'postMessage', 'postMessage');
			watch(URL, 'createObjectURL', 'createObjectURL');
			watch(HTMLAnchorElement.prototype, 'click', 'anchor click');
			const OriginalSocket = window.WebSocket;
			window.WebSocket = function (...args) { calls.push('WebSocket'); return new OriginalSocket(...args); };
			const storedBefore = JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage));
			const documents = ${JSON.stringify(corpus.documents)};
			const results = documents.map(doc => {
				const result = WorkbenchRedaction.redactText(doc.text, { profile: doc.profile, audit: doc.audit });
				return { text: result.text, map: WorkbenchRedaction.mapDocument(result.registry) };
			});
			// Keep recording to catch deferred requests, writes and downloads.
			await new Promise(resolve => setTimeout(resolve, 300));
			const storedAfter = JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage));
			const originals = results.flatMap(result => result.map.entries.map(entry => entry.original));
			return { results, calls, storageUnchanged: storedBefore === storedAfter, storedOriginals: originals.filter(value => storedAfter.includes(value)) };
		})()`, 60000);
		recording = false;

		check('the page gives the same text and mapping as Node', JSON.stringify(outcome.results) === JSON.stringify(expected));
		check('nothing is requested while the page redacts', requests.length === 0, requests.join(', '));
		check('no network, storage, messaging or download interface is called', outcome.calls.length === 0, outcome.calls.join(', '));
		check('browser storage is the same after the run as before it', outcome.storageUnchanged);
		check('no original from the mapping is in browser storage', outcome.storedOriginals.length === 0, outcome.storedOriginals.join(', '));
	} finally {
		await close();
	}
	if (failures) {
		console.error(`\n${failures} page redaction check(s) failed.`);
		process.exit(1);
	}
	console.log('\nPage redaction checks passed.');
	process.exit(0);
})();
