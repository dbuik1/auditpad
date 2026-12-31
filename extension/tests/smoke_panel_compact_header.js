// why-test: bug – at large text the header's four buttons wrapped onto rows of their own and pushed Scan this page out of sight.
//
// Find, Settings and More stay in the header at every text size. More opens
// the browser actions as a single disclosure. Drives the real sidepanel.html,
// boot.js and sidepanel.js in jsdom behind a small chrome.* stub, with the
// stylesheet's text-size rules loaded so the root's font size follows the
// setting as it does in the browser.
//
// Run: node extension/tests/smoke_panel_compact_header.js   (requires jsdom at the repo root)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.css'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
// The text-size rules alone: jsdom resolves a percentage font size on the
// root, which is what the panel measures to decide the header's layout.
const sizeRules = Array.from(css.matchAll(/html\[data-reading-size=['"][\d.]+['"]\]\s*\{[^}]*\}/g), match => match[0]).join('\n');
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };

function boot() {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const style = window.document.createElement('style');
	style.textContent = sizeRules;
	window.document.head.appendChild(style);
	const storage = {};
	const listeners = [];
	window.chrome = {
		storage: {
			local: {
				get: keys => {
					const out = {};
					(keys == null ? Object.keys(storage) : (Array.isArray(keys) ? keys : [keys])).forEach(k => { if (k in storage) out[k] = storage[k]; });
					return Promise.resolve(JSON.parse(JSON.stringify(out)));
				},
				set: obj => {
					const changes = {};
					Object.keys(obj).forEach(k => { changes[k] = { oldValue: storage[k], newValue: obj[k] }; storage[k] = JSON.parse(JSON.stringify(obj[k])); });
					setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
					return Promise.resolve();
				},
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			},
			session: {
				get: () => Promise.resolve({}),
				set: () => Promise.resolve(),
				remove: () => Promise.resolve(),
			},
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, onMessage: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: 'https://example.test/', title: 'Example' } });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: {
			getCurrent: cb => cb(null),
			create: () => Promise.resolve({ id: 99 }),
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	window.fetch = url => {
		const file = path.join(ROOT, String(url).replace(/^chrome-extension:\/\/smoke\//, ''));
		if (!fs.existsSync(file)) return Promise.reject(new Error('no such bundled file'));
		const body = fs.readFileSync(file, 'utf8');
		return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(body)) });
	};
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	return { window, document: window.document };
}

(async () => {
	const { window, document } = boot();
	await settle();
	const copyText = key => window.ScannerContent.text(key);
	const MOVED = ['page-view-btn', 'theme-toggle', 'open-window-btn'];
	const byId = id => document.getElementById(id);
	// Hidden by its own attribute or by an ancestor's.
	const shown = el => !!el && !el.closest('[hidden]');
	const keyboardClick = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 0 }));
	const key = (el, name) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
	const setSize = async value => {
		const select = byId('set-reading-size');
		select.value = String(value);
		select.dispatchEvent(new window.Event('change', { bubbles: true }));
		await settle();
	};
	const moreButton = () => document.querySelector('.panel-header button[aria-controls][aria-expanded]:not([aria-haspopup])');
	const morePanel = () => {
		const button = moreButton();
		return button ? byId(button.getAttribute('aria-controls')) : null;
	};
	// A button's name from its own text, as nothing here sets aria-label.
	const nameOf = el => (el.getAttribute('aria-label') || el.textContent).replace(/\s+/g, ' ').trim();
	const namesAt100 = Object.fromEntries(MOVED.map(id => [id, nameOf(byId(id))]));

	// ---- Standard size ----
	check(!document.documentElement.hasAttribute('data-reading-large'), 'at 100% the panel is not marked as large text');
	const visibleMore = Array.from(document.querySelectorAll('.panel-header button')).filter(button => shown(button) && nameOf(button) === copyText('header.more'));
	check(visibleMore.length === 1, 'at 100% one More button shows');
	check(MOVED.every(id => !shown(byId(id))) && shown(byId('settings-btn')), 'the browser actions start behind More and Settings stays in the header');
	check(['find-btn', 'settings-btn', 'header-more-btn'].every(id => {
		const button = byId(id);
		return button.querySelector('svg[aria-hidden="true"]') && button.querySelector('.icon-tip.visually-hidden') && nameOf(button);
	}), 'the three header icons each carry their accessible name in the tooltip');

	// ---- 200% panel text: the four sit behind More ----
	await setSize(200);
	const more = moreButton();
	const panel = morePanel();
	check(document.documentElement.hasAttribute('data-reading-large'), 'at 200% the panel is marked as large text');
	check(!!more && shown(more) && more.tagName === 'BUTTON', 'at 200% a More button shows in the header');
	check(!!more && nameOf(more) === copyText('header.more'), 'the More button is named from the copy catalogue');
	check(!!more && more.getAttribute('aria-expanded') === 'false', 'More starts closed');
	check(!!panel && MOVED.every(id => panel.contains(byId(id))) && !panel.contains(byId('settings-btn')), 'browser actions sit in More and Settings stays outside');
	const order = MOVED.map(id => byId(id));
	check(order.every((el, i) => i === 0 || (order[i - 1].compareDocumentPosition(el) & window.Node.DOCUMENT_POSITION_FOLLOWING)),
		'they keep their usual order inside More');
	check(!!panel && !shown(panel) && MOVED.every(id => !shown(byId(id))), 'closed, More takes the browser actions out of the header');
	check(shown(byId('view-tab-scanning')) && shown(byId('view-tab-guided')), 'the Scanning and Guided audit tabs stay visible');
	check(!byId('scan-btn').closest('.panel-header') && !byId('scan-btn').parentElement.closest('[hidden]'),
		'Scan this page stays in the panel, not behind More');
	check(MOVED.every(id => nameOf(byId(id)) === namesAt100[id]), 'the moved controls keep their accessible names');
	check(new Set(Array.from(document.querySelectorAll('[id]'), el => el.id)).size === document.querySelectorAll('[id]').length,
		'no id is repeated in the panel');

	// ---- Keyboard ----
	more.focus();
	keyboardClick(more);
	check(more.getAttribute('aria-expanded') === 'true' && shown(panel), 'Enter on More opens it');
	check(MOVED.every(id => shown(byId(id))), 'open, More shows all available browser actions');
	check(!!(more.compareDocumentPosition(byId('page-view-btn')) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'Tab from More reaches Page view next');
	byId('theme-toggle').focus();
	key(byId('theme-toggle'), 'Escape');
	check(more.getAttribute('aria-expanded') === 'false' && !shown(panel), 'Escape closes More');
	check(document.activeElement === more, 'Escape puts focus back on More');
	keyboardClick(more);
	keyboardClick(more);
	check(more.getAttribute('aria-expanded') === 'false', 'More closes again from its own button');

	// ---- Focus across a size change ----
	keyboardClick(more);
	byId('settings-btn').focus();
	await setSize(100);
	check(document.activeElement === byId('settings-btn'), 'back at 100% focus stays on Settings');
	check(shown(moreButton()) && MOVED.every(id => shown(byId(id))), 'back at 100% More stays open across the size change');
	byId('settings-btn').focus();
	await setSize(200);
	check(document.activeElement === byId('settings-btn') && shown(byId('settings-btn')), 'going to 200% with focus on Settings keeps it focused and in view');
	check(more.getAttribute('aria-expanded') === 'true', 'changing to 200% preserves the disclosure state');
	key(more, 'Escape');

	// ---- Settings opened from the header returns focus there after a size change ----
	await setSize(100);
	byId('settings-btn').focus();
	byId('settings-btn').click();
	await settle();
	check(byId('settings-btn').getAttribute('aria-expanded') === 'true', 'the Settings icon exposes its open state');
	await setSize(200);
	byId('settings-close-btn').click();
	await settle();
	check(document.activeElement === byId('settings-btn'), 'closing Settings after a change to 200% puts focus back on its header icon');
	check(byId('settings-btn').getAttribute('aria-expanded') === 'false', 'the Settings icon exposes its closed state');

	// ---- The browser's own font size counts as large text too ----
	keyboardClick(more);
	await setSize(100);
	check(!document.documentElement.hasAttribute('data-reading-large'), 'at the browser default the header is standard');
	document.documentElement.style.fontSize = '28px';
	window.__scannerSyncReadingBreakpoints();
	await settle();
	check(document.documentElement.hasAttribute('data-reading-large') && shown(moreButton()), 'a browser font size of 175% shows More as well');
	document.documentElement.style.fontSize = '';
	window.__scannerSyncReadingBreakpoints();
	await settle();
	check(shown(moreButton()) && MOVED.every(id => shown(byId(id))), 'the disclosure remains open when the browser size goes back');

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('panel compact header smoke passed');
	process.exit(0);
})().catch(err => {
	console.error('FAIL: panel compact header smoke threw.');
	console.error(err && err.stack || err);
	process.exit(1);
});
