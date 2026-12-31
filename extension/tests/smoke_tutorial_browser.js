'use strict';

/* Real-browser acceptance smoke for the interactive tutorial's practice page.
   Run with: node extension/tests/smoke_tutorial_browser.js

   The tutorial's practice page is a chrome-extension:// page, and
   `chrome.scripting.executeScript` cannot target one. Four gates refused the
   scheme outright, so the tutorial rests on two platform facts that source
   alone cannot settle and jsdom cannot reach:

   - a bundled page that loads the Scanner's own content scripts itself answers
     the `scanner:ping` that ensureContentScript sends before it injects, so the injection line is never
     reached and `chrome.tabs.sendMessage` drives the page like any other;
   - `chrome.tabs.captureVisibleTab` reads the extension's own page, so
     evidence capture is taught by doing rather than described.

   Everything here therefore runs against an unpacked extension in a
   temporary Chromium profile, through the worker's own routes. The three
   properties it exists for:

   1. THE GATE, both directions. With no tutorial running the practice page is
      refused exactly as it always was; with one running it is allowed, and
      nothing else is — the panel's own URL stays refused either way.
   2. The practice page can be scanned while the card stays away.
   3. THE ISOLATION INVARIANT, in a real browser. A scan and a global answer
      writes `tutorialSession` in the browser's in-memory storage area, never
      in extension storage, and leaves the stored `session` byte-identical.

   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke test convention. Needs a local Chromium-family browser
   that can load an unpacked extension (see AGENTS.md, Verification); it
   reports a SKIP rather than a failure when the browser ignores
   --load-extension, exactly as smoke_card_browser.js does. */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const path = require('path');
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const { evaluate, launchBrowser, settle, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension, until } = require('./helpers/browser-smoke.js');

const EXTENSION_DIR = path.join(__dirname, '..');
const HOST_ID = '__a11y-scanner-card';

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

// The audit session the invariant is measured against. Deliberately shaped
// like a real one — a finding with a screenshot is the irreplaceable thing
// the scratch-session namespace exists to protect.
const AUDIT_SESSION = {
	settings: { includeTagStrip: true },
	pages: { 'https://example.test/': { url: 'https://example.test/', title: 'The audited page', elementTypes: ['images'] } },
	samplePlan: [{ id: 'p1', url: 'https://example.test/', name: 'Home' }],
	findings: [{
		id: 'audit-finding-1',
		ruleId: 'image-alt',
		pageUrl: 'https://example.test/',
		pageTitle: 'The audited page',
		description: 'An audit finding that must survive the tutorial untouched.',
		criteria: ['1.1.1'],
		screenshot: 'data:image/png;base64,IRREPLACEABLE',
		elements: [],
	}],
	parked: [],
	guided: { answers: {}, planIndex: 0 },
};

/* A failed invariant has to say WHICH field moved: the session is long, and
   "not byte-identical" on its own would send the next reader back to the
   browser rather than to the cause. */
function describeDrift(before, after) {
	let a; let b;
	try { a = JSON.parse(before); b = JSON.parse(after); }
	catch (err) { return `before: ${String(before).slice(0, 200)}\n      after:  ${String(after).slice(0, 200)}`; }
	const keys = Array.from(new Set(Object.keys(a || {}).concat(Object.keys(b || {}))));
	const moved = keys.filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
	return moved.map(key =>
		`${key}\n        before: ${JSON.stringify(a[key]).slice(0, 160)}\n        after:  ${JSON.stringify(b[key]).slice(0, 160)}`).join('\n      ');
}

/* Every worker call goes through one helper that returns a JSON string, so a
   thrown error is reported as data rather than vanishing into the protocol. */
function inWorker(sw) {
	return async expression => {
		const raw = await evaluate(sw, `(async () => {
			try { return JSON.stringify({ ok: true, value: await (${expression}) }); }
			catch (err) { return JSON.stringify({ ok: false, error: String(err && err.message || err) }); }
		})()`);
		try { return JSON.parse(raw); } catch (err) { return { ok: false, error: `unreadable worker reply: ${raw}` }; }
	};
}

// ---- Run ---------------------------------------------------------------

(async () => {
	console.log('The interactive tutorial on its practice page, real Chromium, real extension');

	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-tutorial-',
			extraArgs: [
				`--disable-extensions-except=${EXTENSION_DIR}`,
				`--load-extension=${EXTENSION_DIR}`,
			],
		});
	} catch (e) {
		console.error(`FAIL: ${e.message}`);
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
				process.exit(0);
			}
			throw new Error(missing.message);
		}
		const sw = browser.attach(swTarget);
		await sw.send('Runtime.enable');
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof getSession === 'function'`);
		const run = inWorker(sw);

		const extensionId = new URL(swTarget.url).host;
		const practiceUrl = `chrome-extension://${extensionId}/tutorial/practice-page.html`;
		const panelUrl = `chrome-extension://${extensionId}/sidepanel/sidepanel.html`;

		// ---- The page self-hosts the Scanner's surfaces --------------------
		// The route through the platform limit: the page answers the ping, so
		// the injection line the gates guard is never reached.

		await browser.cdp.send('Page.navigate', { url: practiceUrl });
		await until(() => evaluate(browser.cdp, `location.href === ${JSON.stringify(practiceUrl)} && document.readyState === 'complete'
			&& typeof window.axe === 'object' && typeof window.ScannerElementDetect === 'object'`), 15000);
		await browser.cdp.send('Page.bringToFront');

		check('the practice page loaded the vendored engine itself',
			await evaluate(browser.cdp, 'typeof window.axe') === 'object');
		check('the practice page loaded the Scanner’s element detection itself',
			await evaluate(browser.cdp, 'typeof window.ScannerElementDetect') === 'object');

		// The worker learns of the tab's new address a moment after the page
		// itself has loaded.
		const tabId = await until(async () => (await run(`chrome.tabs.query({}).then(tabs => {
			const t = tabs.find(t => (t.url || '').indexOf('tutorial/practice-page.html') > -1);
			return t ? t.id : 0;
		})`)).value, 5000);
		check('the practice page is a tab the worker can see', !!tabId, `tab id ${tabId}`);
		if (!tabId) throw new Error('the practice page never became a visible tab');

		const ping = await run(`chrome.tabs.sendMessage(${tabId}, { type: 'scanner:ping' })`);
		check('tabs.sendMessage reaches the bundled page and its content script answers',
			ping.ok && ping.value && ping.value.ok === true, ping.error || JSON.stringify(ping.value));
		const cardPing = await run(`chrome.tabs.sendMessage(${tabId}, { type: 'card:ping' })`);
		check('the bundled page does not host the card script', cardPing.value?.ok !== true);

		// ---- The gate, with no tutorial running ----------------------------
		// Every refusal the practice page met before the tutorial existed still stands
		// while nothing is running. This is the half a mistaken widening
		// would break, so it is measured first and measured again at the end.

		await run(`chrome.storage.local.remove(['tutorialState', 'tutorialSession']).then(() => true)`);
		await run(`chrome.storage.session.remove(['tutorialSession', 'tutorialPractice']).then(() => true)`);
		await run(`chrome.storage.local.set({ session: ${JSON.stringify(AUDIT_SESSION)} }).then(() => true)`);
		// The worker follows the tutorial position through its storage
		// listener; getSession reads the audit's key only once that has run.
		await until(async () => (await run('tutorialIsActive()')).value === false, 5000);
		/* The baseline is read back OUT of storage, not taken from the literal
		   above: chrome.storage round-trips its values through its own
		   serialisation, so the bytes the browser holds are the only honest
		   thing to compare the bytes at the end against. One getSession first,
		   so the worker's own session-identity stamp is already on the record
		   and the comparison measures the tutorial rather than that stamp. */
		await run('getSession().then(() => true)');
		await until(async () => (await run(`chrome.storage.local.get('session').then(s => !!s.session && !!s.session.runId && !!s.session.identityVersion)`)).value === true, 5000);
		const auditSessionBefore = (await run(`chrome.storage.local.get('session').then(s => JSON.stringify(s.session))`)).value;
		check('there is a real audit session to protect',
			!!auditSessionBefore && /IRREPLACEABLE/.test(auditSessionBefore));

		const refusedScan = await run(`activeScannableTab().then(t => t.url)`);
		check('with no tutorial running the practice page cannot be scanned',
			refusedScan.ok === false && (refusedScan.error || '').includes(ScannerContent.text('error.pageNotScannable')), refusedScan.error);
		const refusedWorkable = await run(`tabUrlIsWorkable(${JSON.stringify(practiceUrl)})`);
		check('with no tutorial running the practice page is not a page the Scanner may touch',
			refusedWorkable.value === false);
		const refusedRecordable = await run(`ScannerSamplePlan.isRecordablePageUrl(${JSON.stringify(practiceUrl)})`);
		check('the practice page is never recordable into a sample plan',
			refusedRecordable.value === false);

		// ---- Start the results chapter --------------------------------------

		const scratchSession = {
			settings: { includeTagStrip: true },
			pages: {},
			samplePlan: [{ id: 'tutorial-practice-page', url: practiceUrl, name: 'Whitebridge Library – practice page' }],
			findings: [],
			parked: [],
			guided: { answers: {}, planIndex: 0 },
		};
		await run(`chrome.storage.session.set({
			tutorialSession: ${JSON.stringify(scratchSession)},
			tutorialPractice: { startedAt: '2026-08-14T00:00:00.000Z' },
		}).then(() => true)`);
		await run(`chrome.storage.local.set({
			tutorialState: { active: true, chapter: 'results', step: 1, startedAt: '2026-08-14T00:00:00.000Z' },
			panelSettings: { panelView: 'scanning' },
		}).then(() => true)`);
		await until(async () => (await run(`tabUrlIsWorkable(${JSON.stringify(practiceUrl)})`)).value === true, 5000);

		const allowedWorkable = await run(`tabUrlIsWorkable(${JSON.stringify(practiceUrl)})`);
		check('a running tutorial makes the practice page a page the Scanner may touch',
			allowedWorkable.value === true);
		const panelRefused = await run(`tabUrlIsWorkable(${JSON.stringify(panelUrl)})`);
		check('a running tutorial widens nothing for the panel’s own URL',
			panelRefused.value === false);
		const lookalikeRefused = await run(`tabUrlIsWorkable(${JSON.stringify(`${practiceUrl}.evil`)})`);
		check('a running tutorial widens nothing for a lookalike URL',
			lookalikeRefused.value === false);
		const allowedScan = await run(`activeScannableTab().then(t => t.url)`);
		check('a running tutorial lets the practice page through the scan gate',
			allowedScan.ok === true && /practice-page\.html/.test(String(allowedScan.value || '')),
			allowedScan.error || String(allowedScan.value));

		// ---- Chapter 2's live scan ------------------------------------------
		// The real pipeline, on the real page: injection short-circuits on the
		// ping, axe runs, and the findings land in the SCRATCH session.

		const scan = await run(`scanActiveTab().then(r => ({ ok: !!(r && r.ok), error: r && r.error }))`);
		check('the practice page scans through the ordinary pipeline',
			scan.ok && scan.value && scan.value.ok === true, scan.error || JSON.stringify(scan.value));

		const scanned = (await run(`Promise.all([chrome.storage.local.get(['session', 'tutorialSession']), chrome.storage.session.get('tutorialSession')])
			.then(([local, memory]) => Object.assign({}, local, { tutorialSession: memory.tutorialSession, onDisk: !!local.tutorialSession }))
			.then(s => ({
			onDisk: s.onDisk,
			scratchFindings: ((s.tutorialSession || {}).findings || []).length,
			scratchRules: Array.from(new Set(((s.tutorialSession || {}).findings || []).map(f => f.ruleId))).sort(),
			scratchPages: Object.keys((s.tutorialSession || {}).pages || {}),
			auditFindings: ((s.session || {}).findings || []).length,
		}))`)).value || {};
		check('the scan wrote findings into the scratch session',
			scanned.scratchFindings > 0, `findings: ${scanned.scratchFindings}`);
		check('the scan recorded the practice page in the scratch session',
			(scanned.scratchPages || []).some(url => /practice-page\.html/.test(url)),
			JSON.stringify(scanned.scratchPages));
		check('the scan found the practice page’s built-in defects',
			['image-alt', 'label', 'color-contrast', 'link-name'].some(rule => (scanned.scratchRules || []).includes(rule)),
			JSON.stringify(scanned.scratchRules));
		check('the scan wrote nothing to the audit session',
			scanned.auditFindings === 1, `audit findings: ${scanned.auditFindings}`);
		check('the scan wrote no practice session to extension storage', scanned.onDisk === false);

		await run(`getSession().then(async session => {
			session.guided.planIndex = ScannerGuided.buildGuidedPlan(session).findIndex(step => step.kind === 'check');
			await setSession(session);
			await chrome.storage.local.set({ panelSettings: { panelView: 'guided', experimentalPageCard: true } });
		})`);
		const shown = await run('maybeShowCard().then(() => true)');
		check('maybeShowCard ran without refusing', shown.ok === true, shown.error);
		await settle(browser.cdp);

		const cardPresent = await evaluate(browser.cdp, `!!document.getElementById(${JSON.stringify(HOST_ID)})`);
		check('the card stays off the practice page even with the setting on', cardPresent === false);
		await run(`handleGuidedAnswerCommand('no').then(() => true)`);
		await until(async () => (await run(`chrome.storage.session.get('tutorialSession').then(s =>
			Object.keys(((s.tutorialSession || {}).guided || {}).answers || {}).length > 0)`)).value === true, 5000);

		const afterAnswer = (await run(`Promise.all([chrome.storage.local.get('session'), chrome.storage.session.get('tutorialSession')])
			.then(([local, memory]) => Object.assign({}, local, memory))
			.then(s => ({
			scratchAnswers: Object.keys(((s.tutorialSession || {}).guided || {}).answers || {}).length,
			auditAnswers: Object.keys(((s.session || {}).guided || {}).answers || {}).length,
			auditFindings: ((s.session || {}).findings || []).length,
			auditScreenshot: (((s.session || {}).findings || [])[0] || {}).screenshot || '',
		}))`)).value || {};
		check('a global answer with no panel or card lands in the scratch session',
			afterAnswer.scratchAnswers > 0, `scratch answers: ${afterAnswer.scratchAnswers}`);
		check('the answer wrote nothing into the audit session’s walkthrough',
			afterAnswer.auditAnswers === 0, `audit answers: ${afterAnswer.auditAnswers}`);
		check('the audit’s irreplaceable evidence is untouched',
			afterAnswer.auditScreenshot === 'data:image/png;base64,IRREPLACEABLE');

		// ---- Evidence capture over the extension's own page ------------------
		// The second platform question. A refusal here would mean the chapter
		// teaches capture without pressing it, so it is measured rather than
		// assumed.

		const capture = await run(`chrome.tabs.get(${tabId})
			.then(tab => chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }))
			.then(url => ({ bytes: (url || '').length, isPng: /^data:image\\/png;base64,/.test(url || '') }))`);
		check('captureVisibleTab reads the extension’s own page',
			capture.ok && capture.value && capture.value.isPng && capture.value.bytes > 1000,
			capture.error || JSON.stringify(capture.value));

		// ---- The gate closes again -------------------------------------------

		await run(`chrome.storage.local.remove('tutorialState').then(() => true)`);
		await run(`chrome.storage.session.remove(['tutorialSession', 'tutorialPractice']).then(() => true)`);
		await new Promise(resolve => setTimeout(resolve, 400));
		const closedAgain = await run(`tabUrlIsWorkable(${JSON.stringify(practiceUrl)})`);
		check('ending the tutorial closes the gate again', closedAgain.value === false);
		const refusedAfter = await run(`activeScannableTab().then(t => t.url)`);
		check('the practice page cannot be scanned once the tutorial ends',
			refusedAfter.ok === false && (refusedAfter.error || '').includes(ScannerContent.text('error.pageNotScannable')), refusedAfter.error);

		// ---- THE INVARIANT ----------------------------------------------------

		const finalAudit = (await run(`chrome.storage.local.get('session').then(s => JSON.stringify(s.session))`)).value;
		check('the stored audit session is byte-identical after practice',
			finalAudit === auditSessionBefore,
			describeDrift(auditSessionBefore, finalAudit));
		check('the scratch keys are gone with the tutorial',
			(await run(`chrome.storage.local.get(['tutorialState', 'tutorialSession']).then(s => Object.keys(s).length)`)).value === 0
			&& (await run(`chrome.storage.session.get(['tutorialSession', 'tutorialPractice']).then(s => Object.keys(s).length)`)).value === 0);
	} catch (err) {
		failures += 1;
		console.error(`FAIL: ${String(err && err.message || err)}`);
	} finally {
		try { await browser.close(); } catch (err) { /* already closed */ }
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nTutorial browser acceptance passed');
	process.exit(failures ? 1 : 0);
})();
