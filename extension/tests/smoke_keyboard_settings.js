// why-test: Browser command discovery must expose both assignable Scanner shortcuts and their current keys.
'use strict';

/* Focused smoke for Settings › Keyboard and the "Single-key shortcuts"
   switch.
   Run with: node extension/tests/smoke_keyboard_settings.js

   What is pinned:
   - the shared keyboard module: the command rows read from what the
     browser reports, the shortcut page's address in Chrome and in Edge,
     the switch's default, and which focused controls keep their own use of
     a character key;
   - Settings › Keyboard, in the real panel behind a stubbed
     chrome.commands.getAll(): every command with its live key, a command
     with no key identified as unassigned, the list rebuilt on the next
     look after a rebind, and a button
     that opens the browser's shortcut page (Edge's address in Edge);
   - the switch: on by default, persisted in panelSettings, and with it off
     the walkthrough's 1 to 4, Enter and P keys do nothing and the
     walkthrough's help says the keys are off;
   - the panel's answer keys: they still answer from a button or one of the
     check's own radios, and never from a control that takes typed text –
     the observation write-up's criterion filter is a search field, where
     typing "1.4.3" must not answer the check;
   - the on-page card with the switch off: no card key acts, no key chip or
     aria-keyshortcuts names one, and no "Card keys" line is shown, while
     the arrow keys and Escape still move around the card.

   Standalone, no test framework — asserts and exits explicitly. */

process.on('uncaughtException', err => { console.error('UNCAUGHT:', (err && err.stack) || err); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const ScannerKeyboard = require(path.join(ROOT, 'shared', 'keyboard-bindings.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

// ---- 1. The shared module ----------------------------------------------------

const reported = [
	{ name: 'guided-pass', description: 'Guided audit: answer Yes to the current check', shortcut: 'Ctrl+Shift+Y' },
	{ name: 'guided-next-unanswered', description: 'Guided audit: go to the next unanswered check', shortcut: '' },
	{ name: 'add-current-page', description: 'Add the current page to the sample plan' },
	{ name: '_execute_action', description: 'Activate the extension', shortcut: 'Ctrl+Shift+Z' },
];
const rows = ScannerKeyboard.commandRows(reported);
check('every extension command becomes a row, in the browser\'s order', rows.map(row => row.name).join(',') === reported.map(row => row.name).join(','));
check('the action command carries its live key', rows.find(row => row.name === '_execute_action').key === 'Ctrl+Shift+Z');
check('the manifest prefix is dropped and the label starts with a capital', rows[0].label === 'Answer Yes to the current check');
check('a bound command carries its live key', rows[0].key === 'Ctrl+Shift+Y');
check('a command with no key, or no shortcut field at all, carries an empty key', rows[1].key === '' && rows[2].key === '');
check('no report gives no rows', ScannerKeyboard.commandRows(null).length === 0 && ScannerKeyboard.commandRows({}).length === 0);

check('Chrome is sent to its own shortcut page',
	ScannerKeyboard.shortcutsPageUrl({ userAgent: 'Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36', userAgentData: { brands: [{ brand: 'Google Chrome' }, { brand: 'Chromium' }] } }) === 'chrome://extensions/shortcuts');
check('Edge is recognised by its client-hint brand',
	ScannerKeyboard.shortcutsPageUrl({ userAgent: '', userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Microsoft Edge' }] } }) === 'edge://extensions/shortcuts');
check('Edge is recognised by its user-agent string where there are no brands',
	ScannerKeyboard.shortcutsPageUrl({ userAgent: 'Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0' }) === 'edge://extensions/shortcuts');
check('an unknown browser is sent to Chrome\'s address', ScannerKeyboard.shortcutsPageUrl(null) === 'chrome://extensions/shortcuts');

check('the switch is on by default and for older settings', ScannerKeyboard.singleKeysOn(undefined) && ScannerKeyboard.singleKeysOn({}) && ScannerKeyboard.singleKeysOn({ singleKeyShortcuts: true }));
check('the switch turns off only when set off', !ScannerKeyboard.singleKeysOn({ singleKeyShortcuts: false }));

{
	const { document } = new JSDOM(`<body>
		<input id="text"><input id="search" type="search"><input id="number" type="number"><input id="url" type="url">
		<input id="radio" type="radio"><input id="box" type="checkbox"><button id="button">Go</button>
		<textarea id="area"></textarea><select id="select"><option>a</option></select>
		<div id="editable" contenteditable="true">x</div>
		<div role="listbox"><div id="option" role="option" tabindex="0">a</div></div>
		<div role="radiogroup"><input id="grouped" type="radio"></div>
	</body>`).window;
	const owns = id => ScannerKeyboard.ownsCharacterKeys(document.getElementById(id));
	check('every text entry keeps its keys, whatever its input type', ['text', 'search', 'number', 'url', 'area'].every(owns));
	check('a select keeps its keys for type-ahead', owns('select'));
	check('editable content keeps its keys', owns('editable'));
	check('an option in a listbox keeps its keys for type-ahead', owns('option'));
	check('a button, a checkbox and a native radio leave character keys to the shortcuts', !owns('button') && !owns('box') && !owns('radio') && !owns('grouped'));
	check('nothing focused owns nothing', !ScannerKeyboard.ownsCharacterKeys(null));
}

{
	const { document } = new JSDOM(`<body>
		<p id="text-node" tabindex="-1">Panel text</p><button id="loose-button">Next</button>
		<div class="check"><fieldset><input id="own-radio" type="radio"></fieldset><input id="own-box" type="checkbox"><button id="own-button">Clear</button>
			<section class="record"><input id="record-radio" type="radio"><button id="record-button">Save</button></section></div>
		<div class="observation"><button id="obs-button">Log a finding</button></div>
		<div role="radiogroup"><input id="other-radio" type="radio"></div>
		<fieldset><button id="fieldset-button">Apply</button></fieldset>
		<input id="settings-box" type="checkbox"><div role="switch" id="aria-switch" tabindex="0"></div>
		<div role="dialog"><button id="dialog-button">Close</button></div>
	</body>`).window;
	const scope = { check: '.check', forms: '.record, .observation' };
	const reaches = id => ScannerKeyboard.keysReachCheck(document.getElementById(id), scope);
	check('within the check, its radios, boxes and buttons reach it', ['own-radio', 'own-box', 'own-button'].every(reaches));
	check('neutral ground reaches the check: nothing focused, panel text, a button in no form',
		ScannerKeyboard.keysReachCheck(null, scope) && reaches('text-node') && reaches('loose-button')
		&& ScannerKeyboard.keysReachCheck(document.body, scope));
	check('another form drawn inside the check keeps the keys', !reaches('record-radio') && !reaches('record-button'));
	check('a surface\'s own form keeps the keys', !reaches('obs-button'));
	check('a form control outside the check keeps the keys, native or ARIA', !reaches('other-radio') && !reaches('settings-box') && !reaches('aria-switch'));
	check('a button inside a fieldset or dialog outside the check keeps the keys', !reaches('fieldset-button') && !reaches('dialog-button'));
}

// ---- 2. The panel ------------------------------------------------------------

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
check('the panel loads the keyboard module', SHARED.includes('keyboard-bindings.js'));

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const PAGE_URL = 'https://example.test/';

function baseSession() {
	return {
		settings: {},
		pages: { [PAGE_URL]: { url: PAGE_URL, title: 'Example', elementTypes: ['images'] } },
		findings: [],
		samplePlan: [{ id: 'sp-1', url: PAGE_URL, name: 'Example' }],
		parked: [{ id: 'po-1', image: TINY_PNG, url: PAGE_URL, pageTitle: 'Example', stepIndex: 0, stepLabel: 'Setup', note: 'An invented observation', at: '2026-10-27T10:00:00Z' }],
		guided: { answers: {}, planIndex: 0 },
	};
}

async function bootPanel(options) {
	const opts = options || {};
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', (err && err.stack) || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	const doc = win.document;
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
	if (opts.navigator) {
		Object.defineProperty(win.navigator, 'userAgent', { value: opts.navigator.userAgent || '', configurable: true });
		Object.defineProperty(win.navigator, 'userAgentData', { value: opts.navigator.userAgentData, configurable: true });
	}
	const local = Object.assign({}, opts.local || {});
	const listeners = [];
	const createdTabs = [];
	const commands = opts.commands || [];
	const pick = keys => {
		const out = {};
		(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in local) out[k] = local[k]; });
		return Promise.resolve(out);
	};
	win.chrome = {
		storage: {
			local: {
				get: pick,
				set: obj => { Object.assign(local, obj); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete local[k]; }); return Promise.resolve(); },
			},
			session: { get: () => Promise.resolve({}), set: () => Promise.resolve(), remove: () => Promise.resolve() },
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: PAGE_URL, title: 'Example' } });
				if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: {
			getCurrent: cb => cb(null),
			create: props => { createdTabs.push(props); return Promise.resolve({ id: 9 }); },
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve(commands.map(command => Object.assign({}, command))) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('not needed here'));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await tick(); await tick(); await tick();
	const byId = id => doc.getElementById(id);
	const click = async el => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); await tick(); await tick(); };
	const key = (el, name) => {
		const event = new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
		el.dispatchEvent(event);
		return event.defaultPrevented;
	};
	// A session written by another surface, delivered as the browser does.
	const foreignSession = async next => {
		local.session = next;
		for (const fn of listeners) await fn({ session: { newValue: next } }, 'local');
		await tick(); await tick();
	};
	return { win, doc, local, byId, click, key, createdTabs, commands, foreignSession, close: () => win.close() };
}

const COMMANDS = [
	{ name: 'guided-pass', description: 'Guided audit: answer Yes to the current check', shortcut: 'Ctrl+Shift+Y' },
	{ name: 'guided-fail', description: 'Guided audit: answer No to the current check', shortcut: 'Ctrl+Shift+X' },
	{ name: 'guided-next-unanswered', description: 'Guided audit: go to the next unanswered check', shortcut: '' },
	{ name: 'guided-focus-card', description: 'Guided audit: move keyboard focus into the on-page walkthrough card', shortcut: 'Ctrl+Shift+K' },
	{ name: 'add-current-page', description: 'Add the current page to the sample plan', shortcut: '' },
	{ name: '_execute_action', description: 'Activate the extension', shortcut: 'Ctrl+Shift+Z' },
	{ name: 'scan-current-page', description: 'Scan this page', shortcut: '' },
];

(async () => {
	// ---- 2a. Settings › Keyboard lists the commands the browser reports ----
	{
		const panel = await bootPanel({ commands: COMMANDS, local: { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done' } } });
		const { doc, byId } = panel;
		const group = byId('settings-group-keyboard');
		check('Settings has a Keyboard page', !!group && group.querySelector('.section-title').textContent.trim() !== '');
		check('the Keyboard card starts closed with a named summary', !group.open && group.querySelector('summary .section-title').textContent.trim());

		await panel.click(byId('settings-btn'));
		await tick();
		const list = byId('keyboard-command-list');
		const items = () => Array.from(list.querySelectorAll('li'));
		const keyOf = li => li.querySelector('kbd')?.textContent;
		const item = name => items().find(li => li.dataset.command === name);
		check('the rows include both Scanner shortcuts and follow the browser\'s order', items().map(li => li.dataset.command).join(',') === COMMANDS.map(row => row.name).join(','));
		check('the action shortcut shows its assigned key', keyOf(item('_execute_action')) === 'Ctrl Shift Z');
		check('a bound command names its live key in one cap', keyOf(item('guided-pass')) === 'Ctrl Shift Y' && item('guided-pass').querySelectorAll('kbd').length === 1);
		// An unbound row says so after its label, where a bound row names its key.
		const labelOf = name => ScannerKeyboard.commandRows(COMMANDS).find(row => row.name === name).label;
		const saysUnset = name => !item(name).querySelector('kbd') && item(name).textContent.trim().length > labelOf(name).length;
		check('a command with no key says so and names no key', saysUnset('guided-next-unanswered') && saysUnset('add-current-page') && saysUnset('scan-current-page'));
		check('the labels drop the manifest prefix', items().every(li => !/Guided audit:/i.test(li.textContent)) && /^Answer Yes to the current check/.test(item('guided-pass').textContent));

		// A key set on the browser's page changes nothing in the manifest, so
		// the list is read again the next time the page is looked at.
		panel.commands.find(c => c.name === 'guided-next-unanswered').shortcut = 'Ctrl+Shift+U';
		await panel.click(byId('settings-close-btn'));
		await panel.click(byId('settings-btn'));
		await tick();
		check('reopening Settings picks up a key set since the panel opened', keyOf(item('guided-next-unanswered')) === 'Ctrl Shift U');

		const openBtn = byId('keyboard-shortcuts-open-btn');
		await panel.click(openBtn);
		check('the button opens Chrome\'s shortcut page', panel.createdTabs.length === 1 && panel.createdTabs[0].url === 'chrome://extensions/shortcuts',
			JSON.stringify(panel.createdTabs));
		check('the route beside the button names Chrome\'s address', byId('keyboard-shortcuts-route').textContent === 'chrome://extensions/shortcuts');
		check('the button is described by the route hint', openBtn.getAttribute('aria-describedby') === 'keyboard-shortcuts-hint');
		panel.close();
	}

	// ---- 2a2. The Keyboard page: a plain heading, then the switch, Browser
	// commands, the panel's keys with Find first, and the card's keys ----
	{
		const panel = await bootPanel({ commands: COMMANDS, local: { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done' } } });
		const { win, doc, byId } = panel;
		const group = byId('settings-group-keyboard');
		const body = byId('settings-body-keyboard');
		check('the Keyboard card has a native disclosure without a nested toggle',
			!group.querySelector('.section-toggle') && !body.hidden && group.querySelector(':scope > summary .section-title').textContent.trim() !== '');
		const order = ['set-single-keys', 'keyboard-commands', 'keyboard-bindings-panel', 'keyboard-bindings-card'].map(id => byId(id));
		check('the page reads the switch, Browser commands, the panel\'s keys, then the card\'s keys',
			order.every((el, i) => !!el && body.contains(el) && (i === 0 || !!(order[i - 1].compareDocumentPosition(el) & win.Node.DOCUMENT_POSITION_FOLLOWING))));
		const commands = byId('keyboard-commands');
		check('Browser commands is one closed disclosure holding the list, the shortcut button and its hint',
			commands.tagName === 'DETAILS' && !commands.open && commands.querySelector(':scope > summary').textContent.trim() !== ''
			&& ['keyboard-command-list', 'keyboard-shortcuts-open-btn', 'keyboard-shortcuts-hint'].every(id => commands.contains(byId(id))));
		const panelKeys = byId('keyboard-bindings-panel');
		const firstRow = panelKeys.querySelector('.keyboard-binding');
		check('the panel\'s keys start with the Find row', !!firstRow && firstRow.id === 'keyboard-binding-panelWide-find'
			&& firstRow.querySelector('.keyboard-binding-name').textContent === win.ScannerKeyboard.actionOf('panelWide', 'find').label, firstRow && firstRow.id);

		// Opening Browser commands reads the browser's keys again.
		await panel.click(byId('settings-btn'));
		await panel.click(group.querySelector('summary'));
		await tick();
		panel.commands.find(c => c.name === 'add-current-page').shortcut = 'Ctrl+Shift+P';
		commands.open = true;
		commands.dispatchEvent(new win.Event('toggle'));
		await tick(); await tick();
		const added = byId('keyboard-command-list').querySelector('li[data-command="add-current-page"]');
		check('opening Browser commands picks up a key set since Settings opened',
			!!added && added.querySelector('kbd')?.textContent === 'Ctrl Shift P', added && added.textContent);
		await panel.click(byId('settings-close-btn'));
		commands.open = false;

		// Find reaches a control inside a closed disclosure on the page: the
		// disclosure opens and the control takes focus.
		await panel.click(byId('find-btn'));
		const findInput = byId('find-input');
		const openLabel = byId('keyboard-shortcuts-open-btn').textContent.trim();
		findInput.value = openLabel;
		findInput.dispatchEvent(new win.Event('input', { bubbles: true }));
		await tick();
		const option = Array.from(doc.querySelectorAll('#find-results [role="option"]'))
			.find(item => item.textContent.includes(openLabel));
		check('Find lists the shortcut settings button on the Keyboard page', !!option);
		if (option) await panel.click(option);
		await tick();
		check('choosing it opens Settings with Browser commands open and focus on the button',
			!byId('settings-modal-overlay').hidden && commands.open && doc.activeElement === byId('keyboard-shortcuts-open-btn'));
		panel.close();
	}

	// ---- 2b. Edge is given its own address ----
	{
		const panel = await bootPanel({
			commands: COMMANDS,
			navigator: { userAgent: 'Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0', userAgentData: { brands: [{ brand: 'Microsoft Edge' }] } },
			local: { session: baseSession(), panelSettings: { panelView: 'scanning', tutorialDone: 'done' } },
		});
		await panel.click(panel.byId('settings-btn'));
		await panel.click(panel.byId('keyboard-shortcuts-open-btn'));
		check('in Edge the button opens Edge\'s shortcut page', panel.createdTabs.length === 1 && panel.createdTabs[0].url === 'edge://extensions/shortcuts');
		check('in Edge the route names Edge\'s address', panel.byId('keyboard-shortcuts-route').textContent === 'edge://extensions/shortcuts');
		panel.close();
	}

	// ---- 2c. The answer keys and the switch, in the walkthrough ----
	// Answer-and-advance is off, so every key in this block answers the same
	// check.
	{
		const panel = await bootPanel({ commands: COMMANDS, local: { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done', answerAdvance: false } } });
		const { win, doc, byId } = panel;
		const session = baseSession();
		const plan = win.ScannerGuided.buildGuidedPlan(session);
		const checkIdx = plan.findIndex(step => step.kind === 'check' && step.questionId === 'q-p1-alttext-exists');
		check('the invented session reaches a check step', checkIdx > -1);
		session.guided.planIndex = checkIdx;
		await panel.foreignSession(session);
		const answerOf = () => {
			const answers = ((panel.local.session || {}).guided || {}).answers || {};
			return answers['q-p1-alttext-exists'] ? answers['q-p1-alttext-exists'].answer : undefined;
		};
		const radio = value => doc.querySelector(`input[data-guided-radio="q-p1-alttext-exists"][value="${value}"]`);
		check('the check step renders its answer radios', !!radio('yes'));

		// The switch: on by default, in Settings › Keyboard.
		const toggle = byId('set-single-keys');
		check('the switch is on by default', !!toggle && toggle.checked);
		check('the switch names Enter among the keys it rests', /\bEnter\b/.test(toggle.closest('label').textContent), toggle.closest('label').textContent);

		// From one of the check's own radios, a number answers the check.
		radio('no').focus();
		panel.key(radio('no'), '1');
		await tick(); await tick();
		check('1 pressed on one of the check\'s radios answers Yes', answerOf() === 'yes', String(answerOf()));

		// From a button, too: a button has no use of its own for a number.
		const nextBtn = byId('guided-next-btn');
		nextBtn.focus();
		panel.key(nextBtn, '2');
		await tick(); await tick();
		check('2 pressed on a button answers No', answerOf() === 'no', String(answerOf()));

		// A field that takes typed text keeps its keys: the observation
		// write-up's criterion filter is a search field.
		const filter = doc.querySelector('input[data-obs-wcag-filter]');
		check('the observation write-up renders its criterion filter as a search field', !!filter && filter.type === 'search');
		if (filter) {
			filter.focus();
			const taken = ['1', '.', '4', '.', '3'].map(ch => panel.key(filter, ch));
			await tick(); await tick();
			check('typing "1.4.3" in the criterion filter leaves the answer as it was', answerOf() === 'no', String(answerOf()));
			check('the typed digits are left to the field', taken.every(prevented => !prevented));
		}
		// Another form's controls keep the digits: the observation write-up's
		// criterion radios are a form of their own, not the check's.
		const filterValue = filter ? filter.value : '';
		if (filter) { filter.value = ''; filter.dispatchEvent(new win.Event('input', { bubbles: true })); }
		const criterionRadio = doc.querySelector('input[data-obs-wcag-radio]');
		check('the observation write-up renders its criterion radios', !!criterionRadio);
		if (criterionRadio) {
			criterionRadio.focus();
			const taken = ['1', '3', '4'].map(ch => panel.key(criterionRadio, ch));
			await tick(); await tick();
			check('digits pressed on an observation criterion radio leave the answer as it was', answerOf() === 'no', String(answerOf()));
			check('those digits are left to the radio', taken.every(prevented => !prevented));
			const planBefore = panel.local.session.guided.planIndex;
			check('Enter and P on that radio do nothing', !panel.key(criterionRadio, 'Enter') && !panel.key(criterionRadio, 'p'));
			await tick();
			check('so the walkthrough stays put', panel.local.session.guided.planIndex === planBefore);
		}
		const obsButton = doc.querySelector('button[data-obs-log]');
		if (obsButton) {
			obsButton.focus();
			check('a digit on the observation write-up\'s button is left to it', !panel.key(obsButton, '1'));
			await tick(); await tick();
			check('and answers nothing', answerOf() === 'no', String(answerOf()));
		}
		if (filter) { filter.value = filterValue; filter.dispatchEvent(new win.Event('input', { bubbles: true })); }
		// Neutral ground: the walkthrough's own card, outside any form.
		const stageCard = byId('guided-stage-card');
		stageCard.setAttribute('tabindex', stageCard.getAttribute('tabindex') || '-1');
		stageCard.focus();
		check('a digit on neutral ground answers the current check', panel.key(stageCard, '1'));
		await tick(); await tick();
		check('and the answer is recorded', answerOf() === 'yes', String(answerOf()));
		stageCard.focus();
		panel.key(stageCard, '2');
		await tick(); await tick();
		check('another digit there answers again', answerOf() === 'no', String(answerOf()));
		const numberField = doc.createElement('input');
		numberField.type = 'number';
		byId('guided-stage-card').appendChild(numberField);
		numberField.focus();
		panel.key(numberField, '3');
		await tick();
		check('a number field keeps its digits', answerOf() === 'no', String(answerOf()));
		numberField.remove();

		// Off: no key acts in the walkthrough, and the help says so.
		toggle.checked = false;
		toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
		await tick(); await tick();
		check('turning the switch off is stored in panelSettings', panel.local.panelSettings && panel.local.panelSettings.singleKeyShortcuts === false);
		radio('no').focus();
		const prevented = panel.key(radio('no'), '1');
		await tick(); await tick();
		check('with the switch off, 1 changes nothing', answerOf() === 'no' && !prevented, String(answerOf()));
		const parkedBefore = (panel.local.session.parked || []).length;
		byId('guided-stage-card').focus();
		check('with the switch off, P is left alone', !panel.key(byId('guided-stage-card'), 'p'));
		check('with the switch off, Enter is left alone', !panel.key(byId('guided-stage-card'), 'Enter'));
		await tick();
		check('with the switch off, no observation is added', (panel.local.session.parked || []).length === parkedBefore);
		check('the walkthrough help says the single keys are off', !byId('guided-single-keys-off').hidden
			&& Array.from(doc.querySelectorAll('#guided-shortcuts [data-single-key-help]')).every(item => item.hidden));

		// On again: the keys come back.
		toggle.checked = true;
		toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
		await tick(); await tick();
		check('turning the switch on is stored too', panel.local.panelSettings.singleKeyShortcuts === true);
		check('with the switch on, the help lists the keys again', byId('guided-single-keys-off').hidden
			&& Array.from(doc.querySelectorAll('#guided-shortcuts [data-single-key-help]')).every(item => !item.hidden));
		radio('no').focus();
		panel.key(radio('no'), '3');
		await tick(); await tick();
		check('with the switch on, 3 answers N/A', answerOf() === 'na', String(answerOf()));

		// The help's button opens Settings on the Keyboard page, with focus on
		// the switch.
		await panel.click(byId('settings-close-btn'));
		await panel.click(byId('guided-shortcuts-open-btn'));
		await tick();
		check('the help\'s button opens Settings', !byId('settings-modal-overlay').hidden);
		check('the Keyboard page is shown and focus is on the switch', !byId('settings-group-keyboard').hidden && doc.activeElement === toggle);
		panel.close();
	}

	// ---- 2d. A stored "off" is read back as the panel opens ----
	{
		const panel = await bootPanel({ commands: COMMANDS, local: { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done', singleKeyShortcuts: false } } });
		await panel.click(panel.byId('settings-btn'));
		check('a stored off reads back into the switch', panel.byId('set-single-keys').checked === false);
		check('a stored off is shown in the walkthrough help', !panel.byId('guided-single-keys-off').hidden);
		panel.close();
	}

	// ---- 2e. The record-for-another-check form keeps its keys, and Escape
	// closes it whether or not single-key shortcuts are on ----
	for (const on of [true, false]) {
		const state = on ? 'on' : 'off';
		const panel = await bootPanel({ commands: COMMANDS, local: { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done', answerAdvance: false, singleKeyShortcuts: on } } });
		const { win, doc } = panel;
		const session = baseSession();
		session.guided.planIndex = win.ScannerGuided.buildGuidedPlan(session).findIndex(step => step.kind === 'check' && step.questionId === 'q-p1-alttext-exists');
		await panel.foreignSession(session);
		const opener = () => doc.querySelector('#guided-stage-card button[data-record-other-open="q-p1-alttext-exists"]');
		check(`switch ${state}: the check step offers "Record for another check"`, !!opener());
		if (!opener()) { panel.close(); continue; }
		opener().focus();
		await panel.click(opener());
		const search = doc.querySelector('.guided-record input[data-record-other-filter]');
		check(`switch ${state}: the form opens with its search field`, !!search);
		if (search) {
			search.focus();
			const planIndexBefore = panel.local.session.guided.planIndex;
			const taken = ['1', '.', '4', 'Enter', 'p', 'P'].map(ch => panel.key(search, ch));
			await tick(); await tick();
			const guided = panel.local.session.guided;
			check(`switch ${state}: digits, Enter and P typed in the search answer nothing and add no page`,
				!('q-p1-alttext-exists' in (guided.answers || {})) && guided.planIndex === planIndexBefore && !!doc.querySelector('.guided-record'));
			check(`switch ${state}: the typed keys are left to the field`, taken.every(prevented => !prevented));
			check(`switch ${state}: Escape closes the form and returns focus to its control`,
				panel.key(search, 'Escape') && !doc.querySelector('.guided-record') && doc.activeElement === opener());
		}
		panel.close();
	}

	// ---- 3. The on-page card with the switch off ----
	{
		const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', { url: 'https://example.test/page', runScripts: 'outside-only' });
		const { window } = dom;
		window.ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
		window.ScannerPalette = require(path.join(ROOT, 'shared', 'palette.js'));
		window.ScannerKeyboard = ScannerKeyboard;
		const sent = [];
		let onMessage = null;
		window.chrome = {
			runtime: { sendMessage: message => { sent.push(message); return Promise.resolve({ ok: true }); }, onMessage: { addListener: fn => { onMessage = fn; } } },
			storage: { onChanged: { addListener() {} } },
		};
		const roots = [];
		const attach = window.Element.prototype.attachShadow;
		window.Element.prototype.attachShadow = function (init) { const root = attach.call(this, init); roots.push(root); return root; };
		const mediaQueries = [];
		window.matchMedia = query => {
			const listeners = [];
			const mql = {
				media: query,
				matches: false,
				addEventListener(type, fn) { if (type === 'change' && typeof fn === 'function') listeners.push(fn); },
				removeEventListener(type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
				setMatches(next) { mql.matches = !!next; listeners.slice().forEach(fn => fn({ matches: mql.matches, media: mql.media })); },
			};
			mediaQueries.push(mql);
			return mql;
		};
		window.eval(fs.readFileSync(path.join(ROOT, 'content', 'card.js'), 'utf8'));
		const compactMql = mediaQueries.find(q => /max-height:\s*360px/.test(q.media));
		const setCompact = (on, shadowRoot) => {
			if (!compactMql) return;
			compactMql.setMatches(on);
			if (on && shadowRoot) {
				const toggle = shadowRoot.querySelector('button[data-verb="compact-toggle"]');
				if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
			}
		};
		const payload = {
			stepType: 'check', kind: 'check', questionId: 'q-p1-alttext-exists', questionText: 'Do all images have appropriate alt text?',
			position: window.ScannerContent.text('guided.position.check', { stage: 'Images', current: 3, total: 5 }), progress: { answered: 1, total: 60 }, stageProgress: { answered: 1, total: 5 },
			naAllowed: true, failing: true, wording: '', style: 'full', guidance: 'Check this image.',
			walker: { types: [{ id: 'images', label: 'Images' }, { id: 'icons', label: 'Icons' }], activeTypeId: 'images', index: -1 },
			samplePageCount: 1, collapsed: false, theme: 'light', shortcutHints: true, singleKeys: false,
			commandKeys: { 'guided-pass': 'Ctrl+Shift+Y', 'guided-focus-card': 'Ctrl+Shift+K' },
		};
		onMessage({ type: 'card:show', payload }, {}, () => {});
		const host = window.document.getElementById('__a11y-scanner-card');
		const shadow = roots.find(root => root.host === host);
		check('the card renders', !!shadow);
		const press = (target, keyName, extra) => {
			const event = new window.KeyboardEvent('keydown', Object.assign({ key: keyName, bubbles: true, cancelable: true, composed: true }, extra || {}));
			target.dispatchEvent(event);
			return event;
		};
		onMessage({ type: 'card:focus' }, {}, () => {});
		const focused = shadow.activeElement;
		check('the card takes focus', !!focused && focused.tagName === 'BUTTON');
		sent.length = 0;
		['1', '2', '3', '4', 'e', 't', 'f', 'c'].forEach(k => press(focused, k));
		press(focused, 'E', { shiftKey: true });
		press(focused, 'C', { shiftKey: true });
		check('with the switch off, no card key sends a verb', !sent.some(m => m && m.type === 'guided:card-verb'), JSON.stringify(sent));
		press(focused, 'n');
		check('with the switch off, N does not move to the wording field', shadow.activeElement === focused);
		check('with the switch off, no button names a key to assistive technology', !shadow.querySelector('button[aria-keyshortcuts]') && !shadow.querySelector('textarea[aria-keyshortcuts]'));
		check('with the switch off, no button shows a key chip', !shadow.querySelector('.key-chip'));
		check('with the switch off, the card names no card key', !/Card keys:/.test(shadow.querySelector('.card').textContent));
		check('the global commands are still named', shadow.querySelector('.card').textContent.includes('Ctrl Shift Y'));
		const hintLinesOff = shadow.querySelectorAll('.card p.hint').length;
		setCompact(true, shadow);
		const compactHintLinesOff = shadow.querySelectorAll('.card p.hint').length;
		check('with the switch off in compact mode, the card names no card key', !/Card keys:/.test(shadow.querySelector('.card').textContent));
		setCompact(false, shadow);
		onMessage({ type: 'card:focus' }, {}, () => {});
		const refocused = shadow.activeElement;
		const arrow = press(refocused, 'ArrowRight');
		check('the arrow keys still move between the card\'s buttons', arrow.defaultPrevented && shadow.activeElement !== refocused);

		// On again: the card's keys and their names come back.
		onMessage({ type: 'card:update', seq: 2, payload: Object.assign({}, payload, { singleKeys: true }) }, {}, () => {});
		onMessage({ type: 'card:focus' }, {}, () => {});
		sent.length = 0;
		press(shadow.activeElement, '2');
		check('with the switch on, 2 sends the No answer', sent.some(m => m && m.verb === 'no'));
		check('with the switch on, the answer buttons show their key chips', !!shadow.querySelector('button[data-verb="yes"] .key-chip') && shadow.querySelector('button[data-verb="yes"]').getAttribute('aria-keyshortcuts') === '1');
		check('with the switch on, non-compact card keeps chips without duplicating a Card keys prose line',
			shadow.querySelectorAll('.card p.hint').length === hintLinesOff && !/Card keys:/.test(shadow.querySelector('.card').textContent),
			`${hintLinesOff} hint lines off`);
		setCompact(true, shadow);
		check('with the switch on in compact mode, the card adds a line naming its keys',
			shadow.querySelectorAll('.card p.hint').length === compactHintLinesOff + 1 && /Card keys:/.test(shadow.querySelector('.card').textContent),
			`${compactHintLinesOff} compact hint lines off`);
		setCompact(false, shadow);
		window.close();
	}

	// ---- 4. The worker carries the switch to the card ----
	{
		// The payload builder needs the whole worker, so the one function the
		// card reads is taken from the worker source by name and run here.
		const { functionSourceIn } = require(path.join(ROOT, '..', 'tests', 'js', 'helpers', 'source-text.js'));
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const body = functionSourceIn(worker, 'singleKeyShortcutsOf');
		const singleKeyShortcutsOf = body ? new Function(`${body}; return singleKeyShortcutsOf;`)() : null;
		check('the worker reads the switch, on unless set off',
			!!singleKeyShortcutsOf && singleKeyShortcutsOf({}) === true && singleKeyShortcutsOf(null) === true && singleKeyShortcutsOf({ singleKeyShortcuts: false }) === false);
		check('the worker puts the switch on the card payload', /payload\.singleKeys = singleKeyShortcutsOf\(panelSettings\);/.test(worker));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nKeyboard settings checks passed');
	process.exit(failures ? 1 : 0);
})();
