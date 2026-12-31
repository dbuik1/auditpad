'use strict';

/* Real-browser smoke for the card's suggested manual checks on a two-page
   sample.
   Run with: node extension/tests/smoke_card_manual_checks_browser.js

   smoke_card_keys.js drives the card's block against hand-written payloads
   and smoke_guided_walkthrough.js proves the filtering on synthetic
   findings. What only the running extension can show is the worker composing
   the card's payload for the tab it sits on after real scans of two sample
   pages, and its card verbs writing through the one stored session:

   - on page 2 the card lists only page 2's suggested checks and counts the
     ones waiting on page 1;
   - every occurrence carries its own id and a label naming the element;
   - Show element outlines an occurrence and says which;
   - Mark the rest no issue decides the rest, and its undo puts them back;
   - Check manually moves the card on and the status names what comes next;
   - a note saved on the card reaches the export as the review item note;
   - No issue on all sample pages reaches the same links on page 1.

   Standalone, no test framework — asserts and exits explicitly. Needs a
   local Chromium-family browser that can load an unpacked extension (see
   AGENTS.md, Verification); it reports a SKIP rather than a failure when the
   browser ignores --load-extension. Every fixture is synthetic. */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, settle, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension } = require('./helpers/browser-smoke.js');
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));

const EXTENSION_DIR = path.join(__dirname, '..');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

// Both pages share the navigation's generic links; page 2 adds its own.
const page = (title, extra) => `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${title}</title>
<style>body { font-family: Arial, sans-serif; margin: 0; padding: 16px; color: #222; background: #fff; }</style></head>
<body><main>
	<h1>${title}</h1>
	<ul class="news"><li>Library news <a href="#one">Read more</a></li><li>Road news <a href="#two">Read more</a></li></ul>
	${extra}
	<button aria-label="Submit the enquiry form">Send</button>
</main></body></html>`;

const PAGES = {
	'/one.html': page('Sample page one', ''),
	'/two.html': page('Sample page two', '<p>Parking news <a href="#three">Click here</a></p><button aria-label="Print this page">P</button>'),
};

function startServer() {
	const server = http.createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(PAGES[req.url.split('?')[0]] || PAGES['/one.html']);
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
	console.log('Card suggested manual checks on a two-page sample, real Chromium, real extension');
	const server = await startServer();
	const base = `http://127.0.0.1:${server.address().port}`;
	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-card-manual-',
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
		const run = inWorker(sw);
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof cardPayloadFor === 'function'`);
		const tabPage = browser.cdp;
		const one = `${base}/one.html`;
		const two = `${base}/two.html`;

		await run(`chrome.storage.local.set({ session: ${JSON.stringify({
			settings: { includeTagStrip: true }, pages: {}, findings: [], parked: [],
			samplePlan: [{ id: 'p1', url: one, name: 'One' }, { id: 'p2', url: two, name: 'Two' }],
			guided: { answers: {}, planIndex: 0 },
		})} }).then(() => true)`);
		const visit = async url => {
			await tabPage.send('Page.navigate', { url });
			await wait(800);
			await tabPage.send('Page.bringToFront');
			await settle(tabPage);
		};
		const scan = () => run('scanActiveTab().then(() => true)');
		await visit(one);
		await scan();
		await visit(two);
		await scan();

		// Put the walkthrough on the check the generic-link item maps to.
		const questionId = await run(`getSession().then(s => {
			const f = s.findings.find(x => x.status === 'needsReview' && x.ruleId === 'scanner-generic-links' && x.pageUrl.endsWith('/two.html'));
			return f && f.workbenchQuestions && f.workbenchQuestions[0] || '';
		})`);
		check('the generic-link item on page 2 maps to a checklist question', !!questionId, questionId);
		await run(`getSession().then(s => {
			const plan = ScannerGuided.buildGuidedPlan(s);
			s.guided.planIndex = plan.findIndex(step => step.kind === 'check' && step.questionId === ${JSON.stringify(questionId)});
			return setSession(s);
		}).then(() => true)`);

		const tabId = await run('activeScannableTab().then(tab => tab.id)');
		const cardList = () => run(`getSession().then(s => cardPayloadFor(s, ${tabId})).then(p => p.manualCheckItems)`);
		await run(`(() => {
			if (!globalThis.__smokeStatus) {
				globalThis.__smokeStatus = [];
				const original = notifyGuidedCommand;
				notifyGuidedCommand = payload => { globalThis.__smokeStatus.push(payload); return original(payload); };
			}
			return true;
		})()`);
		const lastCommand = () => run('globalThis.__smokeStatus[globalThis.__smokeStatus.length - 1] || null');
		const verb = (name, extra) => run(`activeScannableTab().then(tab => handleCardVerb(${JSON.stringify(name)}, ${JSON.stringify(Object.assign({ verb: name }, extra || {}))}, tab)).then(() => true)`);

		let list = await cardList();
		console.log(`  page 2 items: ${list.items.map(item => item.ruleId).join(', ')}`);
		const pageUrls = await run(`getSession().then(s => Object.fromEntries(s.findings.map(f => [f.id, f.pageUrl])))`);
		check('the card on page 2 lists only page 2\'s suggested checks',
			list.items.length > 0 && list.items.every(item => String(pageUrls[item.id]).endsWith('/two.html')),
			JSON.stringify(list.items.map(item => pageUrls[item.id])));
		check('the card counts the suggested checks waiting on page 1', list.otherPages > 0, String(list.otherPages));
		const links = list.items.find(item => item.ruleId === 'scanner-generic-links');
		check('every occurrence carries its own id and names the element',
			!!links && links.occurrences.length >= 3 && new Set(links.occurrences.map(o => o.id)).size === links.occurrences.length
			&& links.occurrences.every(o => /^a “/.test(o.label)), JSON.stringify(links && links.occurrences));
		check('the link item offers no issue on every sample page that shares its links', !!links && links.samplePages === 1);

		await verb('manual-check-show', { findingId: links.id, occurrenceId: links.occurrences[1].id });
		let command = await lastCommand();
		check('Show element outlines the occurrence and says which', !!command && command.ok && command.text === ScannerContent.text('review.card.shown', { label: links.occurrences[1].label }), JSON.stringify(command));

		const restIds = list.items.map(item => item.id);
		await verb('resolve-rest', { findingIds: restIds });
		let after = await cardList();
		command = await lastCommand();
		check('Mark the rest no issue decides every listed check and offers its undo',
			after.items.length === 0 && !!after.undo && after.undo.count === restIds.length, JSON.stringify(after.undo));
		check('its status says how to undo it', !!command && command.text.includes(ScannerContent.text('review.command.restNoIssue', { count: restIds.length })), JSON.stringify(command));
		await verb('undo-rest');
		after = await cardList();
		check('Undo mark the rest puts every one back on the card',
			after.items.map(item => item.id).join() === restIds.join() && !after.undo, JSON.stringify(after.items.map(item => item.id)));

		const before = after.items.length;
		await verb('resolve-check', { findingId: links.id, outcome: 'manual' });
		list = await cardList();
		command = await lastCommand();
		check('Check manually moves the card on from the item and keeps it under decided',
			list.items.length === before - 1 && !list.items.some(item => item.id === links.id)
			&& list.decided.some(item => item.id === links.id && item.outcome === 'manual'));
		check('the status names what comes next',
			!!command && ['review.card.nextShowing', 'review.card.noneLeft'].some(key => command.text.includes(ScannerContent.text(key))), JSON.stringify(command));

		await verb('save-check-note', { findingId: links.id, note: 'Checked the news links by hand.' });
		command = await lastCommand();
		const exportedNote = await run(`getSession().then(s => (ScannerExport.buildScannerExport(s).reviewItems.find(item => item.id === ${JSON.stringify(links.id)}) || {}).note || '')`);
		check('a note saved on the card travels in the export as the review item note',
			exportedNote === 'Checked the news links by hand.' && !!command && command.text.includes(ScannerContent.text('review.command.noteSaved')), `${exportedNote} ${JSON.stringify(command)}`);

		await verb('resolve-check', { findingId: links.id, outcome: 'no-issue', scope: 'sample' });
		const pageOne = await run(`getSession().then(s => { const f = s.findings.find(x => x.status === 'needsReview' && x.ruleId === 'scanner-generic-links' && x.pageUrl.endsWith('/one.html')); return { raw: f.resolution && f.resolution.outcome, outcome: ScannerFinding.resolutionOutcome(f) }; })`);
		check('No issue on all sample pages reaches the same links on page 1', pageOne.outcome === 'no-issue', JSON.stringify(pageOne));
		command = await lastCommand();
		check('its status names the pages it reached', !!command && command.text.includes(ScannerContent.text('review.command.sampleNoIssue', { count: 2 })), JSON.stringify(command));
	} catch (err) {
		failures += 1;
		console.error(`FAIL: ${err && err.stack || err}`);
	} finally {
		try { await browser.close(); } catch (err) { /* a closed browser needs no closing */ }
		server.close();
	}
	if (failures) console.error(`${failures} card manual-check browser check(s) failed.`);
	else console.log('All card manual-check browser checks passed.');
	process.exit(failures ? 1 : 0);
})();
