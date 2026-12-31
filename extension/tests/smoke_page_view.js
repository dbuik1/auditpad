/* Smoke test — the page views (colour-vision, greyscale and blur).
   why-test: logic – the view state is read by a menu and a bar; they must stay in step and reset when the page loses the view.

   Two halves:
   1. The pure definitions in shared/helpers.js: the three colour-vision
      matrices, which must keep white as white, and the filter each mode names.
   2. The real panel in jsdom with a stubbed page: the header menu, the bar
      share one state, greyscale has no control outside the menu, a page
      reporting no view takes the panel back to Unchanged, Clear page
      overlay does the same, and a view the page refuses changes nothing.

   Run: node extension/tests/smoke_page_view.js   (needs jsdom) */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const ScannerHelpers = require(path.join(ROOT, 'shared', 'helpers.js'));

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- 1. Pure definitions ----

check('the views are greyscale, the three colour-vision types and blur, in that order',
	ScannerHelpers.PAGE_VIEW_MODES.join() === 'greyscale,protanopia,deuteranopia,tritanopia,blur');
// Compared as numbers: 0.303900 and 0.3039 are the same entry.
const sameMatrix = (mode, published) => {
	const actual = ScannerHelpers.pageViewMatrix(mode).split(' ').map(Number);
	const expected = published.split(' ').map(Number);
	return actual.length === 20 && actual.every((value, i) => value === expected[i]);
};
check('protanopia carries the published severity 1.0 matrix',
	sameMatrix('protanopia', '0.152286 1.052583 -0.204868 0 0 0.114503 0.786281 0.099216 0 0 -0.003882 -0.048116 1.051998 0 0 0 0 0 1 0'));
check('deuteranopia carries the published severity 1.0 matrix',
	sameMatrix('deuteranopia', '0.367322 0.860646 -0.227968 0 0 0.280085 0.672501 0.047413 0 0 -0.011820 0.042940 0.968881 0 0 0 0 0 1 0'));
check('tritanopia carries the published severity 1.0 matrix',
	sameMatrix('tritanopia', '1.255528 -0.076749 -0.178779 0 0 -0.078411 0.930809 0.147602 0 0 0.004733 0.691367 0.303900 0 0 0 0 0 1 0'));
// A matrix whose row sums drift from 1 tints white, which no colour-vision
// type does; a mistyped digit shows here before it shows on a page.
check('every colour-vision matrix keeps white as white',
	['protanopia', 'deuteranopia', 'tritanopia'].every(mode => {
		const values = ScannerHelpers.pageViewMatrix(mode).split(' ').map(Number);
		return [0, 5, 10].every(start => Math.abs(values[start] + values[start + 1] + values[start + 2] - 1) < 0.001);
	}));
check('greyscale and blur have no matrix and name their own filter',
	ScannerHelpers.pageViewMatrix('greyscale') === null && ScannerHelpers.pageViewMatrix('blur') === null
	&& ScannerHelpers.pageViewFilter('greyscale', 'f') === 'grayscale(100%)'
	&& ScannerHelpers.pageViewFilter('blur', 'f') === 'blur(2px)');
check('a colour-vision view refers to the filter by id and an unknown mode names none',
	ScannerHelpers.pageViewFilter('deuteranopia', 'f') === 'url(#f)' && ScannerHelpers.pageViewFilter('nonsense', 'f') === '');

// ---- 2. The panel ----

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

// `page` is the view the stubbed page holds; `refuse` makes the page refuse the next apply.
function bootPanel() {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: 'chrome-extension://smoke/sidepanel/sidepanel.html',
	});
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const world = { page: null, refuse: false, sent: [], tabUpdated: [] };
	const storageData = {};
	window.chrome = {
		storage: {
			local: {
				get: keys => {
					const out = {};
					(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storageData) out[k] = storageData[k]; });
					return Promise.resolve(out);
				},
				set: obj => { Object.keys(obj).forEach(k => { storageData[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storageData[k]; }); return Promise.resolve(); },
			},
			onChanged: { addListener() {} },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			sendMessage: message => {
				world.sent.push(message);
				if (message && message.type === 'scanner:get-page-tab') {
					return Promise.resolve({ ok: true, tab: { url: 'https://example.test/', title: 'Example' } });
				}
				if (message && message.type === 'scanner:overlay-status') {
					return Promise.resolve({ ok: true, drawn: !!world.page, view: world.page });
				}
				if (message && message.type === 'scanner:clear-page-overlay') {
					world.page = null;
					return Promise.resolve({ ok: true });
				}
				if (message && message.type === 'scanner:helper-run') {
					const apply = message.command === 'helper:greyscale-apply' || message.command === 'helper:pageview-apply';
					if (apply && world.refuse) return Promise.resolve({ ok: false, error: 'refused' });
					if (message.command === 'helper:greyscale-apply') world.page = 'greyscale';
					else if (message.command === 'helper:pageview-apply') world.page = message.extra.mode;
					else if (message.command === 'helper:greyscale-remove') world.page = null;
					else return Promise.resolve({ ok: false, error: 'stubbed' });
					return Promise.resolve({ ok: true, greyscale: world.page === 'greyscale', view: world.page });
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), onActivated: { addListener() {} }, onUpdated: { addListener: fn => world.tabUpdated.push(fn) } },
		windows: { onFocusChanged: { addListener() {} } },
	};
	SHARED.forEach(file => {
		window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
	});
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return { window, world };
}

const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); };

(async () => {
	const { window, world } = bootPanel();
	await settle();
	const document = window.document;
	const ScannerContent = window.ScannerContent;
	const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	const choose = async mode => {
		click(document.getElementById('page-view-btn'));
		click(document.querySelector(`#page-view-menu [data-page-view="${mode}"]`));
		await settle();
	};
	const ticked = () => Array.from(document.querySelectorAll('#page-view-menu [aria-checked="true"]')).map(item => item.dataset.pageView).join();
	const bar = () => document.querySelector('#page-view-bar .view-bar');
	const barText = () => document.getElementById('page-view-bar-text').textContent;

	check('the menu offers Unchanged then the five views, with Unchanged ticked and no bar to begin with',
		Array.from(document.querySelectorAll('#page-view-menu [role="menuitemradio"]')).map(item => item.dataset.pageView).join() === ',greyscale,protanopia,deuteranopia,tritanopia,blur'
		&& ticked() === '' && bar().hidden);

	await choose('deuteranopia');
	const applied = world.sent.filter(m => m.type === 'scanner:helper-run').pop();
	check('choosing a colour-vision view asks the page for that mode',
		applied.command === 'helper:pageview-apply' && applied.extra.mode === 'deuteranopia' && world.page === 'deuteranopia');
	check('the tick moves, the bar appears with that view named and the menu closes',
		ticked() === 'deuteranopia' && !bar().hidden && barText() === ScannerContent.text('pageView.bar.deuteranopia')
		&& document.getElementById('page-view-menu').hidden);

	await choose('greyscale');
	check('choosing greyscale while another view is on replaces it with greyscale',
		world.page === 'greyscale' && ticked() === 'greyscale'
		&& barText() === ScannerContent.text('pageView.bar.greyscale'));

	await choose('blur');
	check('choosing another view from the menu moves the tick', ticked() === 'blur');

	await choose('greyscale');
	await choose('');
	check('choosing Unchanged while greyscale is on puts the page back and hides the bar',
		world.page === null && ticked() === '' && bar().hidden);

	await choose('protanopia');
	click(document.getElementById('page-view-off-btn'));
	await settle();
	check('Show unchanged on the bar puts the page back, hides the bar and moves focus to the menu button',
		world.page === null && ticked() === '' && bar().hidden && document.activeElement === document.getElementById('page-view-btn'));

	await choose('tritanopia');
	world.page = null;
	world.tabUpdated.forEach(fn => fn(1, { status: 'complete' }));
	await settle();
	check('a page that no longer holds the view takes the panel back to Unchanged',
		ticked() === '' && bar().hidden);

	await choose('greyscale');
	click(document.getElementById('clear-overlay-btn'));
	await settle();
	check('Clear page overlay takes the view off the page and out of the panel',
		world.page === null && ticked() === '' && bar().hidden);

	await choose('blur');
	world.refuse = true;
	await choose('tritanopia');
	check('a view the page refuses leaves the tick and the bar on the view that is still on',
		world.page === 'blur' && ticked() === 'blur' && barText() === ScannerContent.text('pageView.bar.blur'));

	if (failures) {
		console.error(`${failures} page view smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All page view smoke checks passed.');
	process.exit(0);
})();
