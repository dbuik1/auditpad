'use strict';

/* Real-browser smoke for needs-review carry-over across rescans.
   Run with: node extension/tests/smoke_review_carryover_browser.js

   smoke_scan_reconcile.js proves the matching rules on synthetic occurrence
   records. What only a real scan can show is that axe and the Scanner's own
   detectors give each rule one needs-review item per page, and that the
   occurrence records a real engine writes keep their keys when the page is
   rescanned unchanged, when an unrelated attribute changes, and when one
   more element joins a rule:

   - a rule that returns both incompletes and demoted violations
     (label-content-name-mismatch) is one item per page;
   - an unchanged rescan keeps every no-issue decision, that rule included;
   - an attribute-only change keeps the decision on that element;
   - one added link keeps the decision on the old links, waits on the new
     one, and the completion status says so.

   Standalone, no test framework — asserts and exits explicitly. Needs a
   local Chromium-family browser that can load an unpacked extension (see
   AGENTS.md, Verification); it reports a SKIP rather than a failure when the
   browser ignores --load-extension. Every fixture is synthetic. */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, settle, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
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

const PAGE = `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>Carry-over fixture</title>
<style>
	body { font-family: Arial, sans-serif; margin: 0; padding: 16px; color: #222; background: #fff; }
	.grad { background: linear-gradient(90deg, #fff, #555); padding: 12px; }
	.grad p { color: #777; }
	.icons button { width: 32px; height: 32px; }
</style></head>
<body><main>
	<h1>Carry-over fixture</h1>
	<div class="grad"><p>Opening times change over the holiday.</p></div>
	<ul id="news"><li>Library news <a href="#one">Read more</a></li><li>Road news <a href="#two">Read more</a></li></ul>
	<div class="icons"><button aria-label="Share this page">S</button><button aria-label="Print this page">P</button></div>
	<button aria-label="Submit the enquiry form">Send</button>
</main></body></html>`;

function startServer() {
	const server = http.createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(PAGE);
	});
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function inWorker(sw) {
	return async expression => {
		const raw = await evaluate(sw, `(async () => {
			try { return JSON.stringify({ ok: true, value: await (${expression}) }); }
			catch (err) { return JSON.stringify({ ok: false, error: String(err && err.message || err) }); }
		})()`);
		const parsed = JSON.parse(raw);
		if (!parsed.ok) throw new Error(parsed.error);
		return parsed.value;
	};
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
	console.log('Needs-review carry-over across rescans, real Chromium, real extension');
	const server = await startServer();
	const base = `http://127.0.0.1:${server.address().port}/`;
	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-carryover-',
			extraArgs: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`, '--window-size=1200,900'],
		});
	} catch (e) {
		console.error(`FAIL: ${e.message}`);
		server.close();
		process.exit(1);
	}
	try {
		const swTarget = await browser.waitForTarget(
			t => t.type === 'service_worker' && t.url.includes('background/service-worker.js'), 90000);
		if (!swTarget) {
			const missing = await missingExtension(browser, EXTENSION_DIR);
			if (missing.skip) {
				console.log(`SKIP: ${missing.message}`);
				await browser.close();
				server.close();
				process.exit(0);
			}
			throw new Error(missing.message);
		}
		const sw = browser.attach(swTarget);
		await sw.send('Runtime.enable');
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof getSession === 'function'`);
		const run = inWorker(sw);
		const page = browser.cdp;
		const pageUrl = `${base}one.html`;

		await run(`chrome.storage.local.set({ session: ${JSON.stringify({
			settings: { includeTagStrip: true }, pages: {}, findings: [], parked: [],
			samplePlan: [{ id: 'p1', url: pageUrl, name: 'One' }],
			guided: { answers: {}, planIndex: 0 },
		})} }).then(() => true)`);
		await page.send('Page.navigate', { url: pageUrl });
		await wait(800);
		await page.send('Page.bringToFront');
		await settle(page);

		const scan = () => run('scanActiveTab().then(() => true)');
		const reviewState = () => run(`getSession().then(s => s.findings.filter(f => f.status === 'needsReview').map(f => ({
			id: f.id, ruleId: f.ruleId, count: (f.occurrences || []).length,
			raw: f.resolution ? f.resolution.outcome : '', outcome: ScannerFinding.resolutionOutcome(f),
			pending: ScannerFinding.pendingOccurrenceIds(f).length, note: f.resolution ? f.resolution.note : '',
		})))`);

		await scan();
		const first = await reviewState();
		const labelItems = first.filter(item => item.ruleId === 'label-content-name-mismatch');
		check('a rule with incompletes and demoted violations is one needs-review item on the page',
			labelItems.length === 1 && labelItems[0].count >= 2, JSON.stringify(labelItems));
		const ruleIds = first.map(item => item.ruleId);
		check('every needs-review rule appears once per page', new Set(ruleIds).size === ruleIds.length, ruleIds.join(', '));
		check('the fixture yields the contrast and generic-link items the carry-over is measured on',
			ruleIds.includes('color-contrast') && ruleIds.includes('scanner-generic-links'), ruleIds.join(', '));

		await run(`getSession().then(s => { s.findings.filter(f => f.status === 'needsReview').forEach(f => { f.resolution = { outcome: 'no-issue', note: 'Checked in the smoke.' }; }); return setSession(s); }).then(() => true)`);
		await scan();
		const unchanged = await reviewState();
		check('an unchanged rescan keeps every no-issue decision',
			unchanged.length === first.length && unchanged.every(item => item.outcome === 'no-issue' && item.note === 'Checked in the smoke.'),
			JSON.stringify(unchanged.filter(item => item.outcome !== 'no-issue')));
		check('an unchanged rescan keeps every item identity',
			unchanged.map(item => item.id).sort().join() === first.map(item => item.id).sort().join());

		await evaluate(page, `(() => {
			document.querySelector('.grad p').setAttribute('data-changed', 'yes');
			const li = document.createElement('li');
			li.innerHTML = 'Parking news <a href="#three">Read more</a>';
			document.getElementById('news').appendChild(li);
			return true;
		})()`);
		await scan();
		const mutated = await reviewState();
		const contrast = mutated.find(item => item.ruleId === 'color-contrast');
		check('an attribute-only change keeps the contrast decision',
			!!contrast && contrast.outcome === 'no-issue', JSON.stringify(contrast));
		const links = mutated.find(item => item.ruleId === 'scanner-generic-links');
		check('one added link keeps the old links decided and waits on the new one',
			!!links && links.raw === 'no-issue' && links.outcome === '' && links.pending >= 1 && links.pending < links.count,
			JSON.stringify(links));
		const others = mutated.filter(item => item.ruleId !== 'scanner-generic-links');
		check('decisions on rules the change did not touch are kept',
			others.every(item => item.outcome === 'no-issue'), JSON.stringify(others.filter(item => item.outcome !== 'no-issue')));
		const status = await run(`chrome.storage.local.get('scanState').then(r => (r.scanState && r.scanState.message) || '')`);
		check('the completion status names the decision waiting on new occurrences',
			String(status).includes(ScannerContent.text('scan.status.reopenedOne')), String(status));
		const line = await run(`getSession().then(s => ScannerGuided.reviewPendingLine(s.findings.find(f => f.ruleId === 'scanner-generic-links')))`);
		const pendingLine = links.pending === 1
			? ScannerContent.text('review.status.newSinceNoIssueOne')
			: ScannerContent.text('review.status.newSinceNoIssue', { count: links.pending });
		check('the item states what changed since the decision', String(line).includes(pendingLine), line);
	} catch (err) {
		failures += 1;
		console.error(`FAIL: ${err && err.stack || err}`);
	} finally {
		try { await browser.close(); } catch (err) { /* a closed browser needs no closing */ }
		server.close();
	}
	if (failures) console.error(`${failures} carry-over browser check(s) failed.`);
	else console.log('All carry-over browser checks passed.');
	process.exit(failures ? 1 : 0);
})();
