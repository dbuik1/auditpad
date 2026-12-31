'use strict';

/* Real-browser smoke: every background scan of a recorded page ends.
   Run with: node extension/tests/smoke_recording_scan_browser.js

   "Record and scan pages as I browse" shows each recorded page as
   "Scanning…" until its candidate entry says scanned or carries a note, and
   the stop guard waits on those entries. This drives the real worker in an
   unpacked extension against invented local pages and pins that every path
   writes a final state:
   - an ordinary page finishes scanned, with its counts;
   - a page that was already scanned before it was recorded finishes as
     scanned: the guard that skips the rescan must still write the entry's
     outcome, or the page reads "Scanning…" for good;
   - a page the tab moved away from before its turn came finishes as not
     scanned, with a reason and the next action;
   - a scan that overruns its time limit finishes as not scanned, and its
     late result still replaces that note when it arrives;
   - entries an earlier worker run left in flight are marked interrupted
     when the worker starts, and entries this run owns are left alone.

   Standalone, no test framework — asserts and exits explicitly. Needs a local
   Chromium-family browser (see AGENTS.md, Verification). */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension } = require('./helpers/browser-smoke.js');
const ScannerContent = require('../shared/copy.js');

const EXTENSION_DIR = path.join(__dirname, '..');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

function page(title) {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body><main><h1>${title}</h1><p>Invented content for a recording smoke.</p><a href="#more">More about this invented page</a></main></body></html>`;
}

async function waitFor(fn, timeoutMs = 60000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const value = await fn();
		if (value) return value;
		await new Promise(resolve => setTimeout(resolve, 250));
	}
	return null;
}

(async () => {
	console.log('Background scans of recorded pages always end, real Chromium, real extension');
	const server = http.createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(page(`Invented ${req.url.replace(/[^a-z-]/g, '')}`));
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;

	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-recording-scan-',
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
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof scanRecordingCandidate === 'function'`);
		const cdp = browser.cdp;

		const recording = async () => JSON.parse(await evaluate(sw, `chrome.storage.local.get('recording').then(s => JSON.stringify(s.recording || null))`));
		const candidateFor = async url => {
			const state = await recording();
			return state && (state.candidates || []).find(c => c.url === url);
		};
		const visit = async url => {
			await cdp.send('Page.navigate', { url });
			await waitFor(async () => evaluate(cdp, `document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`), 15000);
			await cdp.send('Page.bringToFront');
		};
		const finished = c => !!c && !c.capturing && (c.scanned || !!c.note);

		// ---- A page already scanned before it was recorded ----
		const earlier = `${base}/earlier`;
		await visit(earlier);
		await evaluate(sw, `(async () => {
			const s = await getSession();
			s.pages[pageKeyFor(${JSON.stringify(earlier)})] = { url: ${JSON.stringify(earlier)}, violationCount: 2, needsReviewCount: 1, elementTypes: [] };
			await setSession(s);
			return true;
		})()`);
		// Starting the recording seeds the page the auditor is on.
		await evaluate(sw, `chrome.storage.local.set({ recording: { active: true, candidates: [] } }).then(() => true)`);
		const earlierEntry = await waitFor(async () => {
			const c = await candidateFor(earlier);
			return finished(c) ? c : null;
		}, 15000);
		check('a page scanned before it was recorded does not stay "Scanning…"', !!earlierEntry, JSON.stringify(await candidateFor(earlier)));
		check('it finishes as scanned with the earlier scan’s counts, marked as scanned before',
			!!earlierEntry && earlierEntry.scanned === true && earlierEntry.scannedBefore === true
			&& earlierEntry.violationCount === 2 && earlierEntry.needsReviewCount === 1, JSON.stringify(earlierEntry));

		// ---- An ordinary page ----
		const ordinary = `${base}/ordinary`;
		await visit(ordinary);
		const ordinaryEntry = await waitFor(async () => {
			const c = await candidateFor(ordinary);
			return finished(c) ? c : null;
		}, 90000);
		check('an ordinary recorded page finishes scanned', !!ordinaryEntry && ordinaryEntry.scanned === true && !ordinaryEntry.scannedBefore, JSON.stringify(await candidateFor(ordinary)));
		check('its scan is stamped with when it began and which worker run owns it',
			!!ordinaryEntry && Number(ordinaryEntry.scanStartedAt) > 0 && typeof ordinaryEntry.scanOwner === 'string', JSON.stringify(ordinaryEntry));

		// ---- The tab moved on before the page's turn came ----
		const left = `${base}/left`;
		const tabId = await evaluate(sw, `chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)`);
		await evaluate(sw, `(async () => {
			const r = await getRecordingState();
			r.candidates = r.candidates.concat([{ url: ${JSON.stringify(left)}, name: 'Left page', scanOwner: RECORDING_SCAN_OWNER }]);
			await chrome.storage.local.set({ recording: r });
			await scanRecordingCandidate({ id: ${tabId}, url: ${JSON.stringify(left)}, title: 'Left page' });
			return true;
		})()`);
		const leftEntry = await candidateFor(left);
		check('a page the tab left before its scan finishes as not scanned with the reason and next action',
			!!leftEntry && leftEntry.scanned === false && leftEntry.note === ScannerContent.text('recording.scanPageLeft'), JSON.stringify(leftEntry));

		// ---- A scan that overruns its limit ----
		const slow = `${base}/slow`;
		await evaluate(sw, `chrome.storage.local.set({ recording: { active: false, candidates: [] } }).then(() => true)`);
		await visit(slow);
		await evaluate(sw, `(async () => {
			recordingScanTimeoutMs = 1;
			await chrome.storage.local.set({ recording: { active: true, candidates: [{ url: ${JSON.stringify(slow)}, name: 'Slow page', scanOwner: RECORDING_SCAN_OWNER }] } });
			await scanRecordingCandidate({ id: ${tabId}, url: ${JSON.stringify(slow)}, title: 'Slow page' });
			recordingScanTimeoutMs = ScannerSamplePlan.RECORDING_SCAN_TIMEOUT_MS;
			return true;
		})()`);
		const timedOut = await candidateFor(slow);
		check('a scan past its time limit finishes as not scanned with the reason and next action',
			!!timedOut && timedOut.scanned === false && timedOut.capturing === false && timedOut.note === ScannerContent.text('recording.scanTimedOut'), JSON.stringify(timedOut));
		const late = await waitFor(async () => {
			const c = await candidateFor(slow);
			return c && c.scanned ? c : null;
		}, 90000);
		check('the overrunning scan’s late result still replaces the note', !!late && late.scanned === true && !late.note, JSON.stringify(await candidateFor(slow)));

		// ---- Entries an earlier worker run left in flight ----
		const orphan = `${base}/orphan`;
		const owned = `${base}/owned`;
		await evaluate(sw, `(async () => {
			await chrome.storage.local.set({ recording: { active: true, candidates: [
				{ url: ${JSON.stringify(orphan)}, name: 'Orphan', scanOwner: 'worker-from-an-earlier-run', scanStartedAt: Date.now() },
				{ url: ${JSON.stringify(owned)}, name: 'Owned', scanOwner: RECORDING_SCAN_OWNER },
			] } });
			await settleOrphanedRecordingScans();
			return true;
		})()`);
		const orphanEntry = await candidateFor(orphan);
		const ownedEntry = await candidateFor(owned);
		check('an entry an earlier worker run left in flight is marked interrupted',
			!!orphanEntry && orphanEntry.scanned === false && orphanEntry.note === ScannerContent.text('recording.scanInterrupted'), JSON.stringify(orphanEntry));
		check('an entry this worker run owns is left to finish', !!ownedEntry && !ownedEntry.note && !ownedEntry.scanned, JSON.stringify(ownedEntry));
		await evaluate(sw, `chrome.storage.local.remove('recording').then(() => true)`);
	} catch (err) {
		failures += 1;
		console.error(`FAIL: ${(err && err.stack) || err}`);
	} finally {
		browser.close();
		server.close();
	}

	if (failures) {
		console.error(`${failures} recording-scan browser smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All recording-scan browser smoke checks passed.');
	process.exit(0);
})();
