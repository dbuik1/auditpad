// why-test: data loss – a page that reloads or changes under the open panel lost tab stops and saved a state on the wrong page
// Drives the real panel in jsdom and the real worker functions in a vm. A
// reload during a tab-stop recording ends it and keeps its stops in the
// audit; the page's drawing follows the edited list; a state label typed for
// one page never reaches another; the first-time visitor names the other
// sites before it clears them; and with screenshots off, confirming a manual
// check takes none.
//
// Run: node extension/tests/smoke_page_moves_under_panel.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

const ROOT = path.join(__dirname, '..');
const text = require(path.join(ROOT, 'shared', 'copy.js')).text;
let failures = 0;
function check(ok, label, detail) {
	if (ok) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}`, detail ?? '');
	failures++;
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const settle = () => new Promise(resolve => setTimeout(resolve, 60));
const clone = value => JSON.parse(JSON.stringify(value));
const CART = 'https://shop.example.test/cart';
const ACCOUNT = 'https://shop.example.test/account';
const record = url => ({ url, title: 'Shop', scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: [], violationCount: 0 });

function area(store, listeners) {
	const list = keys => (keys == null ? Object.keys(store) : Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys));
	return {
		get: async keys => Object.fromEntries(list(keys).filter(key => key in store).map(key => [key, store[key]])),
		set: async values => {
			const changes = Object.fromEntries(Object.keys(values).map(key => [key, { oldValue: store[key], newValue: values[key] }]));
			Object.assign(store, values);
			if (listeners) setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
		},
		remove: async keys => { list(keys).forEach(key => { delete store[key]; }); },
	};
}

async function boot({ findings = [], panelSettings = {} } = {}) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => { if (!/getContext/.test(err.message)) console.error('JSDOM ERROR:', err.stack); });
	const { window } = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = {
		panelSettings: { panelView: 'scanning', ...panelSettings },
		session: { settings: { includeTagStrip: true }, pages: { [CART]: record(CART), [ACCOUNT]: record(ACCOUNT) }, samplePlan: [], findings, parked: [], guided: { answers: {}, planIndex: 0 } },
	};
	const changed = [];
	const messages = [];
	const activated = [];
	const updated = [];
	const panel = { window, document: window.document, storage, sent: [], tab: { id: 3, url: CART, title: 'Shop' }, answers: {} };
	const listen = list => ({ addListener: fn => list.push(fn) });
	window.chrome = {
		storage: { local: area(storage, changed), session: area({}), onChanged: listen(changed) },
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: listen(messages), getURL: name => `chrome-extension://smoke/${name}`,
			sendMessage: async message => {
				panel.sent.push(clone(message));
				if (message.type === 'scanner:get-page-tab') return { ok: true, tab: { ...panel.tab } };
				const answer = panel.answers[message.command || message.type];
				return answer ? clone(typeof answer === 'function' ? answer(message) : answer) : { ok: false, error: 'stubbed' };
			},
		},
		tabs: { getCurrent: done => done(null), create: async () => ({ id: 99 }), onActivated: listen(activated), onUpdated: listen(updated) },
		commands: { getAll: async () => [] },
		windows: { onFocusChanged: { addListener() {} } },
	};
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	panel.click = async target => {
		const el = typeof target === 'string' ? panel.document.querySelector(target) : target;
		if (!el) throw new Error(`nothing to click: ${target}`);
		el.dispatchEvent(new window.Event('click', { bubbles: true }));
		await settle();
	};
	panel.tell = async message => { messages.forEach(fn => fn(clone(message), {}, () => {})); await settle(); };
	panel.load = async () => {
		updated.forEach(fn => fn(panel.tab.id, { status: 'loading' }, { ...panel.tab }));
		await settle();
		updated.forEach(fn => fn(panel.tab.id, { status: 'complete' }, { ...panel.tab }));
		await settle();
	};
	panel.moveTo = async (tab, event) => {
		panel.tab = { title: 'Shop', ...tab };
		if (event === 'activated') activated.forEach(fn => fn({ tabId: tab.id }));
		await settle();
	};
	await settle();
	await settle();
	return panel;
}

const stop = order => ({ uid: `f:${order}`, frame: 'f', order, selector: `#stop-${order}`, tag: 'button', name: `Button ${order}`, rect: { x: 0, y: 0, width: 9, height: 9 }, at: order });
const card = (panel, id) => panel.document.querySelector(`.helper-card[data-helper-id="${id}"]`);
const rows = panel => card(panel, 'tabStops').querySelectorAll('.tab-stop-list > li').length;

(async () => {
	for (const ending of ['load', 'stop']) {
		const panel = await boot();
		const stops = [1, 2, 3, 4].map(stop);
		await panel.tell({ type: 'helper:tab-recording', recording: true, explicit: true, recordingId: 'first-1', stops: [] });
		for (const entry of stops) await panel.tell({ type: 'helper:tab-event', stop: entry });
		check(rows(panel) === 4, 'four stops are listed while recording', rows(panel));
		panel.answers['scanner:recorder-status'] = { ok: true, present: ending === 'stop', recording: false, recordingId: '', stops: [] };
		panel.answers['helper:tab-stop'] = { ok: true, recordingId: '', stops: [] };
		if (ending === 'load') await panel.load();
		else {
			await panel.tell({ type: 'helper:tab-recording', recording: false, explicit: false, recordingId: '', stops: [] });
			await panel.click(card(panel, 'tabStops').querySelector('[data-helper-act="tab-stop"]'));
		}
		check(rows(panel) === 4, `a page loaded again leaves the stops listed (${ending})`, rows(panel));
		check(card(panel, 'tabStops').querySelector('[data-helper-act="tab-start"]').hidden === false, 'and the recording has ended');
		check(panel.storage.session.tabStopRecordings?.['first-1']?.stops.length === 4, 'and the audit holds them', JSON.stringify(panel.storage.session.tabStopRecordings));

		panel.answers['helper:tab-keep'] = { ok: true };
		const starts = () => Array.from(card(panel, 'tabStops').querySelectorAll('[data-helper-act="tab-start-list"]'));
		check(starts().map(button => button.dataset.order).join(',') === '2,3,4' && starts().every(button => button.closest('.tab-stop-list')),
			'each later stop offers one start action in its own row');
		await panel.click(card(panel, 'tabStops').querySelector('[data-helper-act="tab-start-list"][data-order="3"]'));
		const kept = () => panel.sent.filter(message => message.command === 'helper:tab-keep').at(-1)?.extra?.removed;
		check(JSON.stringify(kept()) === '["f:1","f:2"]', 'starting the list at 3 takes 1 and 2 off the page', JSON.stringify(kept()));
		check(starts().length === 1 && starts()[0].dataset.order === '4' && starts()[0].closest('.tab-range-edit'),
			'after trimming, only the range editor offers a later start');
		const removed = card(panel, 'tabStops').querySelector('.tab-stop-removed');
		const numbered = Array.from(removed?.querySelectorAll('li') || []);
		check(numbered.map(row => row.value).join(',') === '1,2' && numbered.every(row => !!row.querySelector('s')) && rows(panel) === 2,
			'the removed group shows the crossed-out stops with their original numbers');
		await panel.click(card(panel, 'tabStops').querySelector('[data-helper-act="tab-undo"]'));
		check(JSON.stringify(kept()) === '[]', 'and Undo brings them back', JSON.stringify(kept()));
		panel.window.close();
	}

	{
		const panel = await boot();
		await panel.tell({ type: 'helper:tab-start-picked', name: 'Delivery options' });
		const tool = card(panel, 'tabStops');
		const announcement = text('tab.picked', { name: 'Delivery options' });
		const line = tool.querySelector('[data-role="tab-start-name"]');
		check(line.getAttribute('role') === 'status' && line.textContent === announcement
			&& line.classList.contains('visually-hidden') && tool.querySelector('summary h3').textContent === 'Delivery options'
			&& tool.textContent.split(announcement).length === 2, 'the picked name heads the tool with one live announcement');
		panel.window.close();
	}

	{
		const panel = await boot();
		panel.document.getElementById('view-tab-scanning').dispatchEvent(new panel.window.Event('click', { bubbles: true }));
		await settle();
		panel.answers['scanner:capture-problem'] = { ok: false, error: 'stubbed' };
		await panel.click('#guided-log-btn');
		await panel.click('#guided-problem-btn');
		const shown = [...panel.document.querySelectorAll('#view-scanning .guided-stage-status')].find(el => el.textContent && !el.classList.contains('visually-hidden'));
		check(!!shown, 'a problem that cannot be captured says so in the Scanning view');
		check(!panel.document.getElementById('guided-people').closest('[hidden]:not(#guided-people)'), 'what people can add is listed beside the form that adds it');
		const off = panel.document.getElementById('page-view-off-btn');
		panel.answers['helper:greyscale-remove'] = { ok: true };
		await panel.click(off);
		check(!panel.document.getElementById('page-view-btn').closest('[hidden]'), 'Show unchanged puts focus on a control that is showing');
		panel.window.close();
	}

	{
		const panel = await boot();
		panel.answers['scanner:scan-state'] = { ok: true };
		await panel.click('#more-scans-btn');
		await panel.click('#state-scan-btn');
		const input = panel.document.getElementById('state-scan-label');
		input.value = 'Checkout modal';
		check(!panel.document.getElementById('state-scan-form').hidden, 'the state form opens');
		await panel.moveTo({ id: 4, url: ACCOUNT }, 'activated');
		check(panel.document.getElementById('state-scan-form').hidden && input.value === '', 'moving to another page closes it and clears the label', input.value);
		await panel.click('#state-scan-btn');
		input.value = 'Address form';
		await panel.click('#state-scan-confirm');
		const request = panel.sent.find(message => message.type === 'scanner:scan-state');
		check(request?.label === 'Address form' && request.tabId === 4 && request.pageUrl === ACCOUNT, 'a scan request names its tab and page', JSON.stringify(request));
		panel.window.close();
	}

	{
		const panel = await boot();
		const tool = card(panel, 'firstVisitor');
		panel.answers['scanner:first-visitor-sites'] = { ok: true, sites: ['consent.example.net', '<img src=x>'] };
		panel.answers['scanner:first-visitor'] = { ok: true, failed: 0, leftAlone: 2 };
		await panel.click(tool.querySelector('[data-helper-act="visitor-review"]'));
		check(tool.textContent.includes('consent.example.net') && !tool.querySelector('img') && tool.textContent.includes('<img src=x>'), 'the other sites are named as text before anything is cleared', tool.textContent);
		await panel.click(tool.querySelector('[data-helper-act="visitor-clear"]'));
		const request = panel.sent.find(message => message.type === 'scanner:first-visitor');
		check(request.sites[0] === 'consent.example.net' && request.sites.length === 2, 'the names shown go with the request', JSON.stringify(request));
		check(panel.document.body.textContent.includes(text('visitor.left', { count: 2 })), 'frames left alone are counted');
		panel.tab = { id: 3, url: 'https://other.example.test/', title: 'Other' };
		await panel.load();
		check(!panel.document.body.textContent.includes(text('visitor.reloaded', { site: 'shop.example.test' })), 'another site loading in the tab is not called the reload');
		panel.window.close();
	}

	for (const scanScreenshots of [true, false]) {
		const panel = await boot({ panelSettings: { scanScreenshots }, findings: [{
			id: 'nr-1', status: 'needsReview', ruleId: 'color-contrast', description: 'Check the contrast.', workbenchQuestions: [],
			elements: [{ target: '.a', html: '<p>' }], wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
			pageUrl: CART, page: { url: CART, title: 'Shop' }, screenshotState: 'not-required',
		}] });
		panel.answers['scanner:recapture'] = { ok: true };
		const radio = panel.document.querySelector('#review-list [data-finding-id="nr-1"] input[type="radio"][value="finding"]');
		radio.checked = true;
		radio.dispatchEvent(new panel.window.Event('change', { bubbles: true }));
		await settle();
		const taken = panel.sent.some(message => message.type === 'scanner:recapture');
		const state = panel.storage.session.findings[0].screenshotState;
		check(taken === scanScreenshots && (scanScreenshots || state === 'not-required'), `confirming a manual check with screenshots ${scanScreenshots ? 'on takes one' : 'off takes none'}`, `${taken} ${state}`);
		panel.window.close();
	}

	{
		const context = vm.createContext({
			ScannerContent: { text }, ScannerEvidence: require(path.join(ROOT, 'shared', 'evidence.js')),
			pageKeyFor: url => url.split('#')[0], isViewStateFinding: () => false, isViewStateLabel: () => false,
			activeScannableTab: async () => ({ id: 4, url: ACCOUNT }), activePageTab: async () => ({ id: 4, url: ACCOUNT }),
			getSession: async () => ({ pages: {}, findings: [] }), scannedStatesOf: () => [],
		});
		vm.runInContext(['stateRequestMoved', 'stateMovedRefusal', 'scanPageState', 'renamePageState', 'removePageState', 'settleReviewScreenshotState']
			.map(name => functionSource(name, 'scanner-worker') || '').join('\n'), context);
		const from = { tabId: 3, pageUrl: CART, id: 'x', label: 'Checkout modal' };
		for (const name of ['scanPageState', 'renamePageState', 'removePageState']) {
			check((await context[name](from)).reason === 'page-changed', `${name} refuses a request made for another page`);
			check((await context[name]({ ...from, tabId: 4, pageUrl: `${ACCOUNT}#menu` })).reason !== 'page-changed', 'and takes one made for this page');
		}
		const finding = {};
		context.settleReviewScreenshotState(finding, 'finding', true);
		check(finding.screenshotState === 'not-required', 'the on-page card asks for no screenshot either', finding.screenshotState);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll page change checks passed.');
	process.exit(failures ? 1 : 0);
})();
