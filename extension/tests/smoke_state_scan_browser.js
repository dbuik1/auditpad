'use strict';

/* Real-browser smoke: the page-state watcher, the worker's state record and
   state scans agree on a real page.
   why-test: non-trivial logic – detection, open-set tracking, offers, state ids and re-arming cross the content script, the worker and storage
   Run with: node extension/tests/smoke_state_scan_browser.js

   This drives the real worker in an unpacked extension against the invented
   page tests/fixtures/page-states.html and pins:
   - every overlay kind (dialog, menu, popover, listbox, overlay) is
     reported when it opens and withdrawn when it closes;
   - in-place kinds (disclosure, tab) are reported as in-place and never
     offered;
   - a dialog at opacity 0 and an inert dialog are not counted;
   - closing a nested dialog leaves its parent as the offer;
   - two unnamed dialogs are two records and two scanned states;
   - a manual scan of an unchanged page is refused, and force overrides it;
   - a state scan records the state id, kind, trigger and the failures it
     shares with the page;
   - a reload re-arms the watcher when the panel asks for the offer;
   - a single-page route change clears the open set;
   - the export validates and carries the state scans;
   - the panel, opened in its own window, offers an opened dialog, keeps a
     typed label while a newer state opens, scans from the offer, moves focus
     to the next action, lists rows that match its count, renames, removes,
     offers Scan anyway, restores dismissed states and shows the AT-safe
     note. Screenshots are written only when FETTLE_PANEL_SHOTS names a
     folder.

   Standalone, no test framework – asserts and exits explicitly. Needs a local
   Chromium-family browser (see AGENTS.md, Verification). */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension } = require('./helpers/browser-smoke.js');
const ScannerContent = require('../shared/copy.js');

const EXTENSION_DIR = path.join(__dirname, '..');
const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'page-states.html'), 'utf8');
const DELIVERY_ID = 'dialog|delivery preferences|dialog#delivery';

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

async function waitFor(fn, timeoutMs = 20000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const value = await fn();
		if (value) return value;
		await new Promise(resolve => setTimeout(resolve, 250));
	}
	return null;
}

(async () => {
	console.log('Page states are detected, tracked, scanned and exported, real Chromium, real extension');
	// Every address serves the fixture, so a reload of a pushed route still
	// answers with a page.
	const server = http.createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(FIXTURE);
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;
	const pageUrl = `${base}/page-states.html`;

	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-state-scan-',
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
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof scanPageState === 'function' && typeof getStateOfferStore === 'function'`);
		const cdp = browser.cdp;

		const inWorker = async expression => JSON.parse(await evaluate(sw, `(async () => JSON.stringify(await (async () => (${expression}))()))()`, 120000));
		const page = expression => evaluate(cdp, expression);
		const visit = async url => {
			await cdp.send('Page.navigate', { url });
			await waitFor(async () => page(`document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`), 15000);
			await cdp.send('Page.bringToFront');
		};

		await visit(pageUrl);
		const tabId = await inWorker('activePageTab().then(tab => tab && tab.id)');
		const pageKey = await inWorker(`pageKeyFor(${JSON.stringify(pageUrl)})`);
		const record = () => inWorker(`getStateOfferStore().then(store => tabStateRecord(store, ${tabId}))`);
		const openStates = async () => {
			const rec = await record();
			return rec && Array.isArray(rec.open) ? rec.open : [];
		};
		const waitOpen = (predicate, timeoutMs) => waitFor(async () => {
			const open = await openStates();
			return predicate(open) ? open : null;
		}, timeoutMs);
		const offer = async () => (await inWorker('getStateOfferForPanel()')).offer;
		const fresh = state => !state.presentAtArm;
		const ofKind = kind => open => open.some(state => state.kind === kind && fresh(state));
		// Settled: no overlay open beyond what the page scan saw.
		const settled = open => !open.some(state => fresh(state) && ['dialog', 'menu', 'popover', 'listbox', 'overlay'].indexOf(state.kind) !== -1);
		const scanned = async () => {
			const session = await inWorker('getSession()');
			return (session.pages[pageKey] && session.pages[pageKey].states) || [];
		};

		// ---- The page scan arms the watcher ----
		const pageScan = await inWorker('scanActiveTab()');
		check('the page scan finishes', !!pageScan && pageScan.ok !== false, JSON.stringify(pageScan));
		const armed = await waitFor(async () => {
			const rec = await record();
			return rec && rec.armedPageKey === pageKey ? rec : null;
		});
		check('the page scan arms the watcher for the page', !!armed, JSON.stringify(await record()));
		const tabAtArm = (await openStates()).find(state => state.kind === 'tab');
		check('the tab selected at the page scan is marked present at arm', !!tabAtArm && tabAtArm.presentAtArm === true, JSON.stringify(tabAtArm));
		const pageRecord = (await inWorker('getSession()')).pages[pageKey] || {};
		check('the page record keeps the states open at the page scan', !!tabAtArm && Array.isArray(pageRecord.openAtScan)
			&& pageRecord.openAtScan.indexOf(tabAtArm.id) !== -1, JSON.stringify(pageRecord.openAtScan));

		// ---- A manual scan of an unchanged page ----
		const refused = await inWorker(`scanPageState({ label: 'Invented typed state' })`);
		check('a manual scan of an unchanged page is refused', refused.ok === false && refused.reason === 'page-unchanged', JSON.stringify(refused));
		const forced = await inWorker(`scanPageState({ label: 'Invented typed state', force: true })`);
		check('force overrides the unchanged-page refusal', forced.ok === true && !!forced.summary, JSON.stringify(forced));
		const manualEntry = (await scanned()).find(state => state.label === 'Invented typed state');
		check('the forced scan records a manual state', !!manualEntry && manualEntry.kind === 'manual' && manualEntry.origin === 'manual'
			&& manualEntry.id === 'manual|invented typed state', JSON.stringify(manualEntry));

		// ---- Each overlay kind is reported and withdrawn ----
		const overlayCases = [['delivery', 'dialog'], ['account', 'menu'], ['quick', 'popover'], ['plants', 'listbox'], ['newsletter', 'overlay']];
		for (const [name, kind] of overlayCases) {
			await page(`fixture.open(${JSON.stringify(name)})`);
			const opened = await waitOpen(ofKind(kind));
			check(`an open ${kind} is reported`, !!opened, JSON.stringify(await openStates()));
			if (kind === 'dialog' && opened) {
				const delivery = opened.find(state => state.kind === 'dialog' && fresh(state));
				check('the dialog id reads kind, name and anchor', delivery.id === DELIVERY_ID, delivery.id);
				check('the dialog trigger is the control that names it', !!delivery.trigger && delivery.trigger.name === 'Delivery choices'
					&& delivery.trigger.role === 'button', JSON.stringify(delivery.trigger));
				const offered = await offer();
				check('the open dialog is offered', !!offered && offered.id === DELIVERY_ID && offered.kind === 'dialog', JSON.stringify(offered));
			}
			await page(`fixture.close(${JSON.stringify(name)})`);
			const closed = await waitOpen(open => !ofKind(kind)(open));
			check(`a closed ${kind} is withdrawn`, !!closed, JSON.stringify(await openStates()));
		}

		// ---- In-place kinds are in-place, never offered ----
		const inPlaceCases = [['notes', 'disclosure'], ['shipping', 'disclosure'], ['care', 'tab']];
		for (const [name, kind] of inPlaceCases) {
			await page(`fixture.open(${JSON.stringify(name)})`);
			const opened = await waitOpen(ofKind(kind));
			check(`an open ${name} is reported as kind ${kind}`, !!opened, JSON.stringify(await openStates()));
			const offered = await offer();
			check(`an open ${name} is not offered`, !offered, JSON.stringify(offered));
			const id = opened ? opened.find(state => state.kind === kind && fresh(state)).id : '';
			await page(`fixture.close(${JSON.stringify(name)})`);
			check(`a closed ${name} is withdrawn`, !!(await waitOpen(open => !open.some(state => state.id === id))), JSON.stringify(await openStates()));
		}
		// Closing the second tab selects the first again: the page scan
		// covered that tab, so it is listed as included and never offered,
		// counted or named as the next state to scan.
		const reselected = await waitOpen(open => !!tabAtArm && open.some(state => state.id === tabAtArm.id));
		check('the tab selected at the page scan is open again', !!reselected, JSON.stringify(await openStates()));
		const reselectedView = (await inWorker('getStateOfferForPanel()')).states || {};
		check('the reselected tab is listed as included in the page scan', !!tabAtArm
			&& (reselectedView.includedInPageScan || []).some(state => state.id === tabAtArm.id), JSON.stringify(reselectedView.includedInPageScan));
		check('the reselected tab is not seen but unscanned', !!tabAtArm
			&& !(reselectedView.seenUnscanned || []).some(state => state.id === tabAtArm.id), JSON.stringify(reselectedView.seenUnscanned));
		check('the reselected tab is not the next state to scan', !!tabAtArm
			&& !(reselectedView.next && reselectedView.next.id === tabAtArm.id), JSON.stringify(reselectedView.next));
		check('the reselected tab is not offered', !(await offer()), JSON.stringify(await offer()));

		// ---- Transparent and inert dialogs are not counted ----
		await page(`fixture.open('size-guide'); fixture.open('gift-wrap'); fixture.open('shipping')`);
		const withShipping = await waitOpen(ofKind('disclosure'));
		check('the evaluation after opening them ran', !!withShipping, JSON.stringify(await openStates()));
		const ghosts = (withShipping || []).filter(state => /size guide|gift wrap/.test(state.id));
		check('a dialog at opacity 0 and an inert dialog are not counted', ghosts.length === 0, JSON.stringify(ghosts));
		await page('fixture.closeAll()');
		await waitOpen(settled);

		// ---- Closing a nested state leaves its parent as the offer ----
		await page(`fixture.open('basket')`);
		const withBasket = await waitOpen(open => open.some(state => state.kind === 'dialog' && /\|basket\|/.test(state.id)));
		const basket = withBasket && withBasket.find(state => /\|basket\|/.test(state.id));
		check('the basket dialog is reported', !!basket, JSON.stringify(await openStates()));
		await page(`fixture.open('confirm')`);
		const withConfirm = await waitOpen(open => open.some(state => /remove this item/.test(state.id)));
		const confirm = withConfirm && withConfirm.find(state => /remove this item/.test(state.id));
		check('the nested confirm is reported while the basket stays open', !!confirm && !!basket
			&& withConfirm.some(state => state.id === basket.id), JSON.stringify(withConfirm));
		const nestedOffer = await offer();
		check('the newest nested state is the offer', !!nestedOffer && !!confirm && nestedOffer.id === confirm.id, JSON.stringify(nestedOffer));
		await page(`fixture.close('confirm')`);
		await waitOpen(open => !open.some(state => /remove this item/.test(state.id)));
		const parentOffer = await offer();
		check('closing the nested state leaves its parent as the offer', !!parentOffer && !!basket && parentOffer.id === basket.id, JSON.stringify(parentOffer));
		await page('fixture.closeAll()');
		await waitOpen(settled);

		// ---- Two unnamed dialogs are two records ----
		await page(`fixture.open('unnamed-a'); fixture.open('unnamed-b')`);
		const unnamedOpen = await waitOpen(open => open.filter(state => state.kind === 'dialog' && !state.name).length === 2);
		const unnamed = (unnamedOpen || []).filter(state => state.kind === 'dialog' && !state.name);
		check('two unnamed dialogs are two open records', unnamed.length === 2 && unnamed[0].id !== unnamed[1].id, JSON.stringify(await openStates()));
		for (const state of unnamed) {
			const result = await inWorker(`scanPageState({ id: ${JSON.stringify(state.id)} })`);
			check('an unnamed dialog scans as a state', result.ok === true, JSON.stringify(result));
		}
		const unnamedEntries = (await scanned()).filter(entry => unnamed.some(state => state.id === entry.id));
		check('two unnamed dialogs give two scanned states with distinct labels', unnamedEntries.length === 2
			&& unnamedEntries[0].label !== unnamedEntries[1].label, JSON.stringify(unnamedEntries.map(entry => [entry.id, entry.label])));
		await page('fixture.closeAll()');
		await waitOpen(settled);

		// ---- A state scan records id, kind, trigger and shared failures ----
		await page(`fixture.open('delivery')`);
		await waitOpen(open => open.some(state => state.id === DELIVERY_ID));
		const deliveryScan = await inWorker(`scanPageState({ id: ${JSON.stringify(DELIVERY_ID)} })`);
		check('the delivery dialog scans as a state', deliveryScan.ok === true && !!deliveryScan.summary
			&& deliveryScan.summary.id === DELIVERY_ID && deliveryScan.summary.kind === 'dialog', JSON.stringify(deliveryScan));
		const deliveryEntry = (await scanned()).find(entry => entry.id === DELIVERY_ID);
		check('the state entry records kind and origin', !!deliveryEntry && deliveryEntry.kind === 'dialog' && deliveryEntry.origin === 'detected',
			JSON.stringify(deliveryEntry && { kind: deliveryEntry.kind, origin: deliveryEntry.origin }));
		check('the state entry records its trigger', !!deliveryEntry && !!deliveryEntry.trigger && deliveryEntry.trigger.name === 'Delivery choices'
			&& deliveryEntry.trigger.role === 'button', JSON.stringify(deliveryEntry && deliveryEntry.trigger));
		check('the state entry records the failures it shares with the page', !!deliveryEntry && Array.isArray(deliveryEntry.alsoOnPage)
			&& deliveryEntry.alsoOnPage.length > 0 && deliveryEntry.alsoOnPage.every(ref => ref.holder === 'page'),
		JSON.stringify(deliveryEntry && deliveryEntry.alsoOnPage));
		const session = await inWorker('getSession()');
		const deliveryFindings = session.findings.filter(finding => finding.stateId === DELIVERY_ID);
		check('the dialog-only failure is a finding of the state', deliveryFindings.length > 0, `${deliveryFindings.length} findings`);
		check('the page failures are not repeated as state findings',
			!deliveryFindings.some(finding => (finding.occurrences || finding.elements || []).some(occ => /base-(img|btn)/.test(String(occ.target || occ.selector || '')))),
			JSON.stringify(deliveryFindings.map(finding => finding.ruleId)));
		await page('fixture.closeAll()');
		await waitOpen(settled);

		// ---- The export validates and carries the state scans ----
		const exported = await inWorker(`(async () => {
			const payload = ScannerExport.buildScannerExport(ScannerExport.exportableSession(await getSession()));
			return { payload, problems: ScannerExport.validateScannerExport(payload) };
		})()`);
		check('the export validates', Array.isArray(exported.problems) && exported.problems.length === 0, JSON.stringify(exported.problems));
		const samplePage = exported.payload.samplePages.find(entry => entry.url === pageKey);
		const scanIds = samplePage && Array.isArray(samplePage.stateScans) ? samplePage.stateScans.map(scan => scan.id) : [];
		check('the sample page carries its state scans', scanIds.indexOf(DELIVERY_ID) !== -1 && scanIds.indexOf('manual|invented typed state') !== -1
			&& scanIds.length === 4, JSON.stringify(scanIds));
		const exportedDelivery = samplePage && (samplePage.stateScans || []).find(scan => scan.id === DELIVERY_ID);
		check('the exported state scan keeps kind, trigger and shared failures', !!exportedDelivery && exportedDelivery.kind === 'dialog'
			&& !!exportedDelivery.trigger && exportedDelivery.trigger.name === 'Delivery choices' && exportedDelivery.alsoOnPage.length > 0,
		JSON.stringify(exportedDelivery));
		check('an exported finding carries the state id', exported.payload.findings.some(finding => finding.stateId === DELIVERY_ID),
			JSON.stringify(exported.payload.findings.map(finding => finding.stateId || null)));

		// ---- The side panel offers, scans and lists the same states ----
		// The panel opens as a standalone window, the route the toolbar takes
		// where the side panel API is missing, so the fixture page stays the
		// active tab of the one normal window.
		const extensionId = new URL(swTarget.url).host;
		const panelUrl = `chrome-extension://${extensionId}/sidepanel/sidepanel.html`;
		const panelWindowId = await inWorker(`chrome.windows.create({ url: ${JSON.stringify(panelUrl)}, type: 'popup', focused: false, width: 420, height: 1000 }).then(w => w.id)`);
		const panelTarget = await browser.waitForTarget(t => t.type === 'page' && t.url === panelUrl, 20000);
		check('the panel opens in its own window', !!panelTarget);
		if (!panelTarget) throw new Error('the panel window never opened');
		const panel = browser.attach(panelTarget);
		await panel.send('Runtime.enable');
		await panel.send('Page.enable');
		await panel.send('Emulation.setFocusEmulationEnabled', { enabled: true });
		await panel.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 1400, deviceScaleFactor: 1, mobile: false });
		const inPanel = expression => evaluate(panel, expression);
		const panelUntil = (expression, timeoutMs) => waitFor(async () => (await inPanel(expression)) || null, timeoutMs);
		// Screenshots are kept only when FETTLE_PANEL_SHOTS names a folder.
		const shotsDir = process.env.FETTLE_PANEL_SHOTS || '';
		const shot = async name => {
			if (!shotsDir) return;
			const { data } = await panel.send('Page.captureScreenshot', { format: 'png' });
			fs.mkdirSync(shotsDir, { recursive: true });
			fs.writeFileSync(path.join(shotsDir, `${name}.png`), Buffer.from(data, 'base64'));
		};
		const panelReady = await panelUntil(`document.readyState === 'complete' && !!document.getElementById('page-states')
			&& !document.getElementById('page-states').hidden`);
		check('the panel shows the page states disclosure once the page has a page scan', !!panelReady);
		const offerShown = `!document.getElementById('state-offer').hidden && !!document.getElementById('state-offer-label')`;
		const offerLabel = `document.getElementById('state-offer-label').value`;
		const panelView = async () => (await inWorker('getStateOfferForPanel()')).states;
		const typeInto = (selector, value) => inPanel(`(() => {
			const field = document.querySelector(${JSON.stringify(selector)});
			field.value = ${JSON.stringify(value)};
			field.dispatchEvent(new Event('input', { bubbles: true }));
			return true;
		})()`);
		const click = selector => inPanel(`(() => {
			const el = document.querySelector(${JSON.stringify(selector)});
			if (!el) return false;
			el.click();
			return true;
		})()`);

		// An opened dialog is offered with its label in the field.
		await page(`fixture.open('basket')`);
		const basketOffer = await waitFor(async () => {
			const current = await offer();
			return current && /\|basket\|/.test(current.id) ? current : null;
		});
		check('the worker offers the opened basket dialog', !!basketOffer, JSON.stringify(await offer()));
		const basketId = basketOffer ? basketOffer.id : '';
		const panelOffer = await panelUntil(`${offerShown} && ${offerLabel} === ${JSON.stringify(basketOffer ? basketOffer.label : '')}`);
		check('the panel offer names the opened dialog in its label field', !!panelOffer,
			JSON.stringify(await inPanel(`document.getElementById('state-offer').textContent`)));
		// A closed details element can still give its descendants an offset parent.
		check('only the offer Scan is visible as a primary until Page states opens', await inPanel(`(() => {
			const primaries = Array.from(document.querySelectorAll('#view-scanning .btn-primary')).filter(el => el.checkVisibility());
			return primaries.length === 1 && primaries[0].matches('#state-offer [data-state-act="scan"]');
		})()`), await inPanel(`Array.from(document.querySelectorAll('#view-scanning .btn-primary')).filter(el => el.checkVisibility()).map(el => el.id || el.textContent.trim()).join(' | ')`));
		await shot('offer');

		// A typed label survives a newer state opening on top.
		await typeInto('#state-offer-label', 'Invented basket label');
		await page(`fixture.open('confirm')`);
		const confirmOffer = await waitFor(async () => {
			const current = await offer();
			return current && /remove this item/.test(current.id) ? current : null;
		});
		check('the worker offers the nested confirm', !!confirmOffer, JSON.stringify(await offer()));
		const confirmId = confirmOffer ? confirmOffer.id : '';
		const counted = await panelUntil(`!document.getElementById('state-offer-others').hidden`);
		check('the panel counts the newer state beside the shown offer', !!counted);
		check('a typed label survives a second state opening', await inPanel(offerLabel) === 'Invented basket label', await inPanel(offerLabel));

		// Scanning from the offer records the typed label and offers the next state.
		await click('#state-offer [data-state-act="scan"]');
		const basketEntry = await waitFor(async () => (await scanned()).find(entry => entry.id === basketId) || null, 60000);
		check('the offer scan records the state under the typed label', !!basketEntry && basketEntry.label === 'Invented basket label',
			JSON.stringify(basketEntry && basketEntry.label));
		const nextFocused = await panelUntil(`${offerShown} && ${offerLabel} === ${JSON.stringify(confirmOffer ? confirmOffer.label : '')}
			&& document.activeElement === document.querySelector('#state-offer [data-state-act="scan"]')`, 30000);
		check('after a scan the next open state is offered and its Scan takes focus', !!nextFocused,
			await inPanel(`(document.activeElement && document.activeElement.outerHTML.slice(0, 120)) || ''`));
		await click('#state-offer [data-state-act="scan"]');
		const confirmEntry = await waitFor(async () => (await scanned()).find(entry => entry.id === confirmId) || null, 60000);
		check('the confirm scan names the basket scanned while open with it', !!confirmEntry && Array.isArray(confirmEntry.openWith)
			&& confirmEntry.openWith.indexOf(basketId) !== -1, JSON.stringify(confirmEntry && confirmEntry.openWith));
		const afterShown = await panelUntil(`!document.getElementById('state-after').hidden && !!document.getElementById('scan-status').textContent.trim()
			&& (document.activeElement === document.getElementById('scan-status') || document.getElementById('state-after').contains(document.activeElement))`, 30000);
		check('with nothing more to offer the next action is named and takes focus', !!afterShown,
			await inPanel(`document.getElementById('state-after').textContent + ' | ' + ((document.activeElement && document.activeElement.id) || '')`));
		await shot('after-scan');

		// The card's count matches its rows.
		const view = await panelView();
		const counts = (view && view.counts) || { scanned: 0, total: 0 };
		check('the scan card shows a folded page states summary', !!(await panelUntil(`!!document.querySelector('.scan-controls details#page-states:not([hidden], [open]) > summary')`)));
		await click('#page-states > summary');
		check('opening page states reveals its rows', !!(await panelUntil(`document.querySelector('#page-states[open] #page-states-body').offsetHeight > 0`)));
		check('the summary reads the worker count', await inPanel(`document.getElementById('page-states-summary').textContent`)
			=== ScannerContent.text('state.list.summary', { scanned: counts.scanned, total: counts.total }), JSON.stringify(counts));
		const listed = await inPanel(`(() => {
			const scannedRows = document.querySelectorAll('#page-states-body [data-state-status="scanned"]').length;
			const ids = Array.from(document.querySelectorAll('#page-states-body li[data-state-id]')).map(li => li.dataset.stateId);
			const lines = Array.from(document.querySelectorAll('#page-states-body .page-states-line')).map(p => p.textContent);
			return { scannedRows, ids, lines };
		})()`);
		check('the scanned rows match the scanned count', listed.scannedRows === counts.scanned, JSON.stringify({ listed, counts }));
		check('no state is listed twice', new Set(listed.ids).size === listed.ids.length, JSON.stringify(listed.ids));
		// Every counted state is reachable: a row, a covered-by-page-scan count,
		// or behind the seen group's Show more button.
		if (await inPanel(`!!document.querySelector('[data-state-list="seen-more"]')`)) {
			await click('[data-state-list="seen-more"]');
			await panelUntil(`!document.querySelector('[data-state-list="seen-more"]')`);
		}
		const reachable = await inPanel(`Array.from(document.querySelectorAll('#page-states-body li[data-state-id]')).map(li => li.dataset.stateId)`);
		const coveredIds = ((view && view.includedInPageScan) || []).map(entry => entry.id);
		const allIds = []
			.concat(((view && view.scanned) || []).map(entry => entry.id))
			.concat(((view && view.open) || []).map(entry => entry.id))
			.concat(((view && view.seenUnscanned) || []).map(entry => entry.id));
		const missing = allIds.filter(id => reachable.indexOf(id) === -1 && coveredIds.indexOf(id) === -1);
		check('every counted state is a row once more are shown, or counted as in the page scan', missing.length === 0,
			JSON.stringify({ missing, reachable, coveredIds }));
		check('the basket and confirm rows are listed', listed.ids.indexOf(basketId) !== -1 && listed.ids.indexOf(confirmId) !== -1, JSON.stringify(listed.ids));
		await shot('disclosure');

		// Rename and remove from the list.
		await click(`[data-state-key="rename|${basketId}"]`);
		const renameOpen = await panelUntil(`document.activeElement === document.getElementById('page-state-rename-field')`);
		check('Rename opens a field that takes focus', !!renameOpen);
		await typeInto('#page-state-rename-field', 'Invented renamed basket');
		await click(`[data-state-key="rename-save|${basketId}"]`);
		const renamed = await waitFor(async () => {
			const entry = (await scanned()).find(state => state.id === basketId);
			return entry && entry.label === 'Invented renamed basket' ? entry : null;
		});
		check('Rename saves the new label', !!renamed);
		const renameFocus = await panelUntil(`document.activeElement === document.querySelector('[data-state-row="${basketId}"]')`);
		check('focus returns to the row after a rename', !!renameFocus);
		await click(`[data-state-key="remove|${confirmId}"]`);
		const askRemove = await panelUntil(`!!document.querySelector('[data-state-key="remove-yes|${confirmId}"]')`);
		check('Remove asks first', !!askRemove);
		await click(`[data-state-key="remove-yes|${confirmId}"]`);
		const removed = await waitFor(async () => ((await scanned()).some(state => state.id === confirmId) ? null : true));
		check('Remove takes the state scan away', !!removed);
		await page('fixture.closeAll()');
		await waitOpen(settled);

		// Dismissed states come back with Restore.
		// The removed scan's dialog was open, so the panel may still be
		// offering it: wait for the menu's own offer before dismissing.
		await page(`fixture.open('account')`);
		const menuOffer = await waitFor(async () => {
			const current = await offer();
			return current && current.kind === 'menu' ? current : null;
		});
		const menuShown = menuOffer && await panelUntil(`${offerShown} && ${offerLabel} === ${JSON.stringify(menuOffer.label)}`);
		check('the panel offers the opened menu', !!menuShown, JSON.stringify(menuOffer));
		await click('#state-offer [data-state-act="dismiss"]');
		const restoreShown = await panelUntil(`document.getElementById('state-offer').hidden && !!document.querySelector('[data-state-key="restore|"]')`);
		check('a dismissed offer leaves a Restore control in the list', !!restoreShown);
		await click('[data-state-key="restore|"]');
		const restored = await panelUntil(offerShown);
		check('Restore brings the dismissed offer back', !!restored);

		// Narrow width and the dark theme keep the offer whole.
		await panel.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 1400, deviceScaleFactor: 1, mobile: false });
		await new Promise(resolve => setTimeout(resolve, 300));
		check('the panel has no sideways scroll at 320 pixels', await inPanel('document.documentElement.scrollWidth <= 320'),
			String(await inPanel('document.documentElement.scrollWidth')));
		await shot('narrow');
		await panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
		await new Promise(resolve => setTimeout(resolve, 300));
		await shot('dark');
		await panel.send('Emulation.setEmulatedMedia', { features: [] });
		await panel.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 1400, deviceScaleFactor: 1, mobile: false });
		await page('fixture.closeAll()');
		await waitOpen(settled);

		// AT-safe mode replaces the offer with its note.
		await inWorker(`getSession().then(s => { s.guided = Object.assign({}, s.guided, { atSafe: true }); return setSession(s); }).then(() => chrome.runtime.sendMessage({ type: 'scanner:state-offer' }).catch(() => null)).then(() => true)`);
		const atSafeNote = await panelUntil(`!document.getElementById('state-scan-note').hidden
			&& document.getElementById('state-scan-note').textContent === ${JSON.stringify(ScannerContent.text('state.note.atSafe'))}`);
		check('AT-safe mode shows its note in place of offers', !!atSafeNote, await inPanel(`document.getElementById('state-scan-note').textContent`));
		await shot('at-safe');
		await inWorker(`getSession().then(s => { s.guided = Object.assign({}, s.guided, { atSafe: false }); return setSession(s); }).then(() => chrome.runtime.sendMessage({ type: 'scanner:state-offer' }).catch(() => null)).then(() => true)`);

		// A page scan arms the page as it stands, so a manual scan of it
		// unchanged is refused with Scan anyway.
		await inWorker('scanActiveTab()');
		await panelUntil(`document.getElementById('state-offer').hidden && document.getElementById('state-scan-note').hidden`);
		if (await inPanel(`document.getElementById('more-scans-btn').getAttribute('aria-expanded') !== 'true'`)) await click('#more-scans-btn');
		await click('#state-scan-btn');
		await panelUntil(`!document.getElementById('state-scan-form').hidden`);
		await typeInto('#state-scan-label', 'Invented second typed state');
		await click('#state-scan-confirm');
		const anyway = await panelUntil(`!document.getElementById('state-scan-anyway').hidden && document.activeElement === document.getElementById('state-scan-anyway')`, 30000);
		check('an unchanged page offers Scan anyway, which takes focus', !!anyway,
			await inPanel(`document.getElementById('state-offer-status').textContent + ' | anyway hidden ' + document.getElementById('state-scan-anyway').hidden
				+ ' | focus ' + ((document.activeElement && (document.activeElement.id || document.activeElement.outerHTML.slice(0, 100))) || '')`));
		check('the refused manual scan records nothing', !(await scanned()).some(state => state.label === 'Invented second typed state'));
		await click('#state-scan-anyway');
		const forcedEntry = await waitFor(async () => (await scanned()).find(state => state.label === 'Invented second typed state') || null, 60000);
		check('Scan anyway records the manual state', !!forcedEntry && forcedEntry.origin === 'manual', JSON.stringify(forcedEntry));

		// The reload checks below need no panel asking on tab updates.
		panel.close();
		await inWorker(`chrome.windows.remove(${JSON.stringify(panelWindowId)}).then(() => true)`);

		// ---- A reload re-arms when the panel asks ----
		await cdp.send('Page.reload');
		await waitFor(async () => page(`document.readyState === 'complete' && typeof fixture === 'object'`), 15000);
		await cdp.send('Page.bringToFront');
		const disarmed = await waitFor(async () => {
			const rec = await record();
			return !rec || !rec.armedPageKey ? true : null;
		});
		check('a reload leaves the page unarmed', !!disarmed, JSON.stringify(await record()));
		const asked = await inWorker('getStateOfferForPanel()');
		check('the panel asking re-arms the watcher', !!asked.states && asked.states.armed === true, JSON.stringify(asked.states && { armed: asked.states.armed }));

		await page(`fixture.open('quick')`);
		const reArmedOffer = await waitFor(async () => {
			const current = await offer();
			return current && current.kind === 'popover' ? current : null;
		});
		check('a state opened after the reload is offered', !!reArmedOffer, JSON.stringify(await offer()));

		// ---- A single-page route change clears the open set ----
		await page(`fixture.open('account')`);
		await waitOpen(ofKind('menu'));
		await page(`document.getElementById('route-link').click()`);
		const cleared = await waitFor(async () => {
			const rec = await record();
			if (!rec) return { gone: true };
			return rec.pageKey !== pageKey && (rec.open || []).length === 0 ? rec : null;
		});
		check('a route change clears the open set', !!cleared, JSON.stringify(await record()));
		const routeOffer = await offer();
		check('nothing is offered on the new route', !routeOffer, JSON.stringify(routeOffer));
	} catch (e) {
		failures += 1;
		console.error(`FAIL: ${(e && e.stack) || e}`);
	} finally {
		if (browser) browser.close();
		server.close();
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll page-state browser checks passed');
	process.exit(failures ? 1 : 0);
})();
