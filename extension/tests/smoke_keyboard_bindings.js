'use strict';

/* Focused smoke for the panel's and the card's own keys: the chord builder
   in Settings › Keyboard, and every hint and aria-keyshortcuts value that
   names one.
   Run with: node extension/tests/smoke_keyboard_bindings.js

   What is pinned:
   - the bindings registry in extension/shared/keyboard-bindings.js: every
     panel and card key with its default; a chord refused, with a plain
     reason, when it clashes with another key on the same surface, is one
     the browser keeps, is one of the extension's global commands or the
     recording stop, or would break text entry; set, off and restore; the
     Single-key shortcuts switch resting only the keys with no Ctrl or Alt;
     and a key press read as a chord;
   - Settings › Keyboard, in the real panel: a panel key and a card key are
     each changed with the chord builder (modifier checkboxes and one Key
     field, no key recorder), restored to their default and turned off,
     each outcome named in the status line with focus back on the row, and
     a refused chord explained beside the field with nothing stored;
   - the panel naming the live key: the answer radios' aria-keyshortcuts,
     the problem menu item's, and the walkthrough's Keyboard
     shortcuts help, after a rebind, a restore and a turn-off, with the key
     acting as named;
   - the card naming the live key: the worker's payload carries the card's
     live keys, and the record-for-another-check button's aria-keyshortcuts,
     its key chip and the "Card keys" line follow a rebind and a turn-off,
     with the key acting as named.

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

// ---- 1. The registry ---------------------------------------------------------

{
	const panelDefaults = ScannerKeyboard.bindingsFor('panel', {});
	check('the panel keys default to 1 to 4, Enter and P',
		JSON.stringify(panelDefaults) === JSON.stringify({ yes: '1', no: '2', na: '3', untested: '4', 'next-unanswered': 'Enter', observation: 'P' }), JSON.stringify(panelDefaults));
	const cardDefaults = ScannerKeyboard.bindingsFor('card', {});
	check('the card keys default to 1 to 4, E, Shift+E, T, F, C, Shift+C, N and O',
		Object.values(cardDefaults).join(' ') === '1 2 3 4 E Shift+E T F C Shift+C N O', JSON.stringify(cardDefaults));
	check('every key has a name to show', ['panel', 'card'].every(surface => ScannerKeyboard.actionsFor(surface).every(action => action.label)));

	const reasonOf = (surface, id, chord, settings, options) => {
		const result = ScannerKeyboard.validateBinding(surface, id, chord, settings || {}, options);
		return result.ok ? '' : result.reason;
	};
	check('a free chord is accepted in its stored form', JSON.stringify(ScannerKeyboard.validateBinding('panel', 'yes', { alt: true, key: 'y' }, {})) === JSON.stringify({ ok: true, chord: 'Alt+Y' }));
	check('a clash on the same surface is refused, naming the other key',
		reasonOf('panel', 'yes', '2').includes('2') && reasonOf('panel', 'yes', '2').includes(ScannerKeyboard.actionOf('panel', 'no').label), reasonOf('panel', 'yes', '2'));
	check('the same key on the other surface is no clash', ScannerKeyboard.validateBinding('card', 'yes', 'P', {}).ok);
	check('a key turned off frees its chord', ScannerKeyboard.validateBinding('panel', 'yes', '2', { keyBindings: { panel: { no: '' } } }).ok);
	check('a chord the browser keeps is refused, naming the chord',
		reasonOf('panel', 'yes', 'Ctrl+T').includes('Ctrl+T'), reasonOf('panel', 'yes', 'Ctrl+T'));
	const commands = ScannerKeyboard.commandRows([{ name: 'guided-pass', description: 'Guided audit: answer Yes to the current check', shortcut: 'Ctrl+Shift+Y' }, { name: 'guided-next-unanswered', description: 'Guided audit: go to the next unanswered check', shortcut: 'Alt+Shift+N' }]);
	check('a chord a global command holds is refused, naming the command',
		reasonOf('card', 'yes', 'Alt+Shift+N', {}, { commands }).includes('Alt+Shift+N') && !!commands[1].label && reasonOf('card', 'yes', 'Alt+Shift+N', {}, { commands }).includes(commands[1].label), reasonOf('card', 'yes', 'Alt+Shift+N', {}, { commands }));
	check('a command key on macOS is read as its Ctrl form', !ScannerKeyboard.validateBinding('card', 'yes', 'Ctrl+Shift+Y', {}, { commands: [{ label: 'Answer Yes', key: '⇧⌘Y' }] }).ok);
	check('without a report from the browser the manifest\'s command keys are refused', !ScannerKeyboard.validateBinding('panel', 'yes', 'Ctrl+Shift+K', {}).ok);
	const stopKey = ScannerKeyboard.recordingStopKey({});
	check('the recording stop is refused for a card action on the same page', !ScannerKeyboard.validateBinding('card', 'yes', stopKey, {}).ok);
	check('the former recording stop is free in the panel', ScannerKeyboard.validateBinding('panel', 'yes', 'Ctrl+Shift+S', {}).ok);
	check('the text-editing chords are refused, each with its own reason',
		reasonOf('panel', 'yes', 'Ctrl+C').includes('Ctrl+C') && reasonOf('card', 'no', 'Ctrl+V').includes('Ctrl+V')
		&& reasonOf('panel', 'yes', 'Ctrl+C').replace('Ctrl+C', '') !== reasonOf('card', 'no', 'Ctrl+V').replace('Ctrl+V', ''));
	check('Ctrl+Alt, which types characters on many keyboards, is refused', reasonOf('panel', 'yes', 'Ctrl+Alt+Y').includes('Ctrl+Alt'));
	check('Shift+Enter, a new line in report wording, is refused', reasonOf('panel', 'next-unanswered', 'Shift+Enter').includes('Shift+Enter'));
	check('a bare Enter on the card, which presses the focused button, is refused', reasonOf('card', 'yes', 'Enter').includes('Enter'));
	check('an unreadable key is refused with a reason', !!reasonOf('panel', 'yes', { ctrl: true, key: 'F5' }) && !reasonOf('panel', 'yes', { ctrl: true, key: 'F5' }).includes('F5'));
	// Each refusal names its own cause, so no two of these reasons are alike.
	{
		const reasons = [
			reasonOf('panel', 'yes', '2'), reasonOf('panel', 'yes', 'Ctrl+T'), reasonOf('card', 'yes', 'Alt+Shift+N', {}, { commands }),
			reasonOf('card', 'yes', stopKey), reasonOf('panel', 'yes', 'Ctrl+C'), reasonOf('card', 'no', 'Ctrl+V'),
			reasonOf('panel', 'yes', 'Ctrl+Alt+Y'), reasonOf('panel', 'next-unanswered', 'Shift+Enter'), reasonOf('card', 'yes', 'Enter'),
			reasonOf('panel', 'yes', { ctrl: true, key: 'F5' }),
		];
		check('every refusal reason is a distinct sentence', reasons.every(Boolean) && new Set(reasons).size === reasons.length, JSON.stringify(reasons));
	}

	const set = { keyBindings: ScannerKeyboard.withBinding({}, 'panel', 'yes', 'Alt+Y') };
	check('a set key is stored as an override', set.keyBindings.panel.yes === 'Alt+Y' && ScannerKeyboard.bindingsFor('panel', set).yes === 'Alt+Y');
	const off = { keyBindings: ScannerKeyboard.withBinding(set, 'panel', 'yes', '') };
	check('a key turned off is stored as an empty chord', off.keyBindings.panel.yes === '' && !('yes' in ScannerKeyboard.liveBindings('panel', off)));
	const restored = { keyBindings: ScannerKeyboard.withBinding(off, 'panel', 'yes', null) };
	check('restoring the default drops the override', !('yes' in restored.keyBindings.panel) && ScannerKeyboard.isDefaultBinding('panel', 'yes', restored));
	check('changing one key leaves the settings passed in as they were', set.keyBindings.panel.yes === 'Alt+Y');

	const switchOff = Object.assign({ singleKeyShortcuts: false }, set);
	check('with the switch off, a chord with Alt keeps working and single keys rest',
		JSON.stringify(ScannerKeyboard.liveBindings('panel', switchOff)) === JSON.stringify({ yes: 'Alt+Y' }), JSON.stringify(ScannerKeyboard.liveBindings('panel', switchOff)));
	check('Shift alone is still a single key', ScannerKeyboard.isSingleKey('Shift+E') && !ScannerKeyboard.isSingleKey('Alt+E'));
	check('aria-keyshortcuts spells Ctrl as Control', ScannerKeyboard.ariaChord('Ctrl+Shift+1') === 'Control+Shift+1');

	check('a letter is read as typed', ScannerKeyboard.eventChord({ key: 'e' }) === 'E' && ScannerKeyboard.eventChord({ key: 'E', shiftKey: true }) === 'Shift+E');
	check('Shift with a digit is read from the physical key', ScannerKeyboard.eventChord({ key: '!', code: 'Digit1', shiftKey: true }) === 'Shift+1');
	check('a digit typed with Shift, as some layouts need, is the digit', ScannerKeyboard.eventChord({ key: '1', code: 'Digit1', shiftKey: true }) === '1');
	check('Alt with a letter is read from the physical key when it types another character', ScannerKeyboard.eventChord({ key: 'ÿ', code: 'KeyY', altKey: true }) === 'Alt+Y');
	check('a key press finds its action among the live keys', ScannerKeyboard.actionFor({ key: 'y', code: 'KeyY', altKey: true }, ScannerKeyboard.liveBindings('panel', set)) === 'yes'
		&& ScannerKeyboard.actionFor({ key: '1' }, ScannerKeyboard.liveBindings('panel', set)) === null);
}

// ---- 2. The panel ------------------------------------------------------------

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const PAGE_URL = 'https://example.test/';
const CHECK = 'q-p1-alttext-exists';

function baseSession() {
	return {
		settings: {},
		pages: { [PAGE_URL]: { url: PAGE_URL, title: 'Example', elementTypes: ['images'] } },
		findings: [],
		samplePlan: [{ id: 'sp-1', url: PAGE_URL, name: 'Example' }],
		guided: { answers: {}, planIndex: 0 },
	};
}

const COMMANDS = [
	{ name: 'guided-pass', description: 'Guided audit: answer Yes to the current check', shortcut: 'Ctrl+Shift+Y' },
	{ name: 'guided-next-unanswered', description: 'Guided audit: go to the next unanswered check', shortcut: 'Alt+Shift+N' },
	{ name: 'guided-focus-card', description: 'Guided audit: move keyboard focus into the on-page walkthrough card', shortcut: 'Ctrl+Shift+K' },
];

async function bootPanel(local) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', (err && err.stack) || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	const doc = win.document;
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
	const listeners = [];
	const pick = keys => {
		const out = {};
		(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in local) out[k] = local[k]; });
		return Promise.resolve(out);
	};
	win.chrome = {
		storage: {
			local: {
				get: pick,
				set: obj => { Object.assign(local, JSON.parse(JSON.stringify(obj))); return Promise.resolve(); },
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
			create: () => Promise.resolve({ id: 9 }),
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve(COMMANDS.map(command => Object.assign({}, command))) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('not needed here'));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await tick(); await tick(); await tick();
	const click = async el => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); await tick(); await tick(); };
	const key = (el, init) => {
		const event = new win.KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, init));
		el.dispatchEvent(event);
		return event.defaultPrevented;
	};
	const foreignSession = async next => {
		local.session = next;
		for (const fn of listeners) await fn({ session: { newValue: next } }, 'local');
		await tick(); await tick();
	};
	return { win, doc, local, byId: id => doc.getElementById(id), click, key, foreignSession, close: () => win.close() };
}

// The card, in jsdom, with the payload the worker would send.
function bootCard() {
	const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', { url: 'https://example.test/page', runScripts: 'outside-only' });
	const { window } = dom;
	window.ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
	window.ScannerPalette = require(path.join(ROOT, 'shared', 'palette.js'));
	window.ScannerKeyboard = ScannerKeyboard;
	const sent = [];
	let onMessage = null;
	window.chrome = {
		runtime: { sendMessage: message => { sent.push(message); return Promise.resolve({ ok: true, related: [], matches: [], matchCount: 0, countText: 'No checks match.', target: null }); }, onMessage: { addListener: fn => { onMessage = fn; } } },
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
	let seq = 0;
	const show = payload => {
		seq += 1;
		onMessage({ type: seq === 1 ? 'card:show' : 'card:update', seq, payload }, {}, () => {});
		const host = window.document.getElementById('__a11y-scanner-card');
		return roots.find(root => root.host === host);
	};
	const setCompact = (on, shadow) => {
		if (!compactMql) return;
		compactMql.setMatches(on);
		if (on && shadow) {
			const toggle = shadow.querySelector('button[data-verb="compact-toggle"]');
			if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
		}
	};
	const press = (target, init) => {
		const event = new window.KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true, composed: true }, init));
		target.dispatchEvent(event);
		return event;
	};
	return { window, sent, show, setCompact, press, focus: () => onMessage({ type: 'card:focus' }, {}, () => {}), close: () => window.close() };
}

// The card's key list: the hint whose list, after its label, opens with
// `firstChord`, split into one "<chord> <what>" part per key.
function cardKeyParts(shadow, firstChord) {
	const line = Array.from(shadow.querySelectorAll('.hint')).map(p => p.textContent)
		.find(text => text.includes(': ') && text.slice(text.indexOf(': ') + 2).startsWith(`${firstChord} `));
	return line ? line.slice(line.indexOf(': ') + 2).split(', ') : [];
}

function cardPayload(cardKeys) {
	return {
		stepType: 'check', kind: 'check', questionId: CHECK, questionText: 'Do all images have appropriate alt text?',
		position: require(path.join(ROOT, 'shared', 'copy.js')).text('guided.position.check', { stage: 'Stage 2 of 12', current: 3, total: 5 }), progress: { answered: 1, total: 60 }, stageProgress: { answered: 1, total: 5 },
		naAllowed: true, failing: false, wording: '', style: 'full', guidance: 'Check this image.',
		samplePageCount: 1, collapsed: false, theme: 'light', shortcutHints: true, singleKeys: true,
		commandKeys: { 'guided-focus-card': 'Ctrl+Shift+K' }, cardKeys,
	};
}

// The worker's own reading of the card's live keys, taken from its source by
// name: the payload builder needs the whole worker.
const { functionSourceIn } = require(path.join(ROOT, '..', 'tests', 'js', 'helpers', 'source-text.js'));
const workerSource = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const cardKeysOfBody = functionSourceIn(workerSource, 'cardKeysOf');
const cardKeysOf = cardKeysOfBody ? new Function('ScannerKeyboard', `${cardKeysOfBody}; return cardKeysOf;`)(ScannerKeyboard) : null;
check('the worker reads the card\'s live keys for the payload', !!cardKeysOf);
// The payload line itself cannot be run without the whole worker.
check('the worker puts the card\'s live keys on the payload', /payload\.cardKeys = cardKeysOf\(panelSettings\);/.test(workerSource));

{
	const key = ScannerKeyboard.recordingStopKey({});
	const press = { ctrlKey: true, shiftKey: true, key: '>', code: 'Period' };
	check('the default stop follows the physical Period key across keyboard layouts',
		ScannerKeyboard.isRecordingStop(press, key)
		&& !ScannerKeyboard.isRecordingStop({ ...press, code: 'KeyS' }, key)
		&& !ScannerKeyboard.isRecordingStop({ ...press, altKey: true }, key));
	const settings = { keyBindings: ScannerKeyboard.withBinding({}, 'recorder', 'stop', 'Alt+Shift+U') };
	const rebound = ScannerKeyboard.recordingStopKey(settings);
	check('rebinding uses the new chord and leaves the old chord alone',
		ScannerKeyboard.isRecordingStop({ code: 'KeyU', altKey: true, shiftKey: true }, rebound)
		&& !ScannerKeyboard.isRecordingStop(press, rebound));
	check('the recording shortcut requires a modifier and can be turned off',
		!ScannerKeyboard.validateBinding('recorder', 'stop', 'U', {}).ok
		&& ScannerKeyboard.recordingStopKey({ keyBindings: { recorder: { stop: '' } } }) === '');
}
check('the card is injected with the keyboard module before card.js',
	/const CARD_FILES = \[[^\]]*'shared\/keyboard-bindings\.js', 'content\/card\.js'\]/.test(workerSource));

(async () => {
	const local = { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done', answerAdvance: false } };
	const panel = await bootPanel(local);
	const { win, doc, byId } = panel;
	const session = baseSession();
	session.guided.planIndex = win.ScannerGuided.buildGuidedPlan(session).findIndex(step => step.kind === 'check' && step.questionId === CHECK);
	await panel.foreignSession(session);
	const answerOf = () => (((panel.local.session || {}).guided || {}).answers || {})[CHECK]?.answer;
	const radio = value => doc.querySelector(`input[data-guided-radio="${CHECK}"][value="${value}"]`);
	const row = (surface, id) => byId(`keyboard-binding-${surface}-${id}`);
	const status = () => byId('keyboard-bindings-status').textContent;
	const stored = surface => ((panel.local.panelSettings || {}).keyBindings || {})[surface] || {};
	const panelHelp = () => byId('guided-panel-keys-help');
	const cardHelp = () => byId('guided-card-keys-help');
	const copyText = (key, params) => win.ScannerContent.text(key, params);
	// The chords the panel's help lists, in order, read from between the
	// catalogue line's own words; null when the help is not that line.
	const [helpStart, helpEnd] = copyText('keyboard.help.panel', { keys: '\u0000' }).split('\u0000');
	const panelHelpChords = () => {
		const text = panelHelp().textContent;
		if (!text.startsWith(helpStart) || !text.endsWith(helpEnd)) return null;
		return Array.from(panelHelp().querySelectorAll('kbd'), cap => cap.textContent.replaceAll(' ', '+'));
	};
	const naming = (surface, id) => ({ name: ScannerKeyboard.actionOf(surface, id).label });
	const commandRows = ScannerKeyboard.commandRows(COMMANDS);
	const reasonFor = (surface, id, chord, settings) => ScannerKeyboard.validateBinding(surface, id, chord, settings || {}, { commands: commandRows }).reason.replace(chord, chord.replaceAll('+', ' '));

	check('the check step renders its answer radios', !!radio('yes'));
	check('before any change, the Yes radio names its key 1', radio('yes').getAttribute('aria-keyshortcuts') === '1');
	check('before any change, the problem action names its key P', byId('guided-problem-btn').getAttribute('aria-keyshortcuts') === 'P');
	check('the card\'s N key is named for the report wording, in the list and the help',
		!!ScannerKeyboard.actionOf('card', 'wording').label && ScannerKeyboard.actionOf('card', 'wording').key === 'N'
		&& cardHelp().innerHTML.includes('<kbd>N</kbd>'), cardHelp().textContent);
	check('before any change, the help names 1 for Yes', JSON.stringify(panelHelpChords()) === JSON.stringify(['1', '2', '3', '4', 'Enter', 'P']), panelHelp().textContent);

	await panel.click(byId('settings-btn'));
	await tick();

	// The Keyboard page: two disclosures of editable rows, one per surface.
	const panelList = byId('keyboard-binding-list-panel');
	const cardList = byId('keyboard-binding-list-card');
	check('the panel\'s keys sit behind a disclosure', !!panelList && !!panelList.closest('details'));
	check('the card\'s keys sit behind a disclosure', !!cardList && !!cardList.closest('details'));
	check('every panel and card key has a row', panelList.querySelectorAll('.keyboard-binding').length === 6 && cardList.querySelectorAll('.keyboard-binding').length === 12);
	check('a default row offers Change and Turn off, and no Restore default',
		!!row('panel', 'yes').querySelector('[data-binding-edit]') && !!row('panel', 'yes').querySelector('[data-binding-off]') && !row('panel', 'yes').querySelector('[data-binding-restore]'));
	check('each row\'s buttons are named for their key', row('panel', 'yes').querySelector('[data-binding-edit]').getAttribute('aria-label') === copyText('keyboard.binding.changeName', naming('panel', 'yes')));

	// ---- A panel key: change, refuse, restore, turn off ----
	await panel.click(row('panel', 'yes').querySelector('[data-binding-edit]'));
	let builder = row('panel', 'yes').querySelector('[data-chord-builder]');
	check('Change opens a chord builder beneath the row', !!builder && builder.tagName === 'FIELDSET');
	check('the builder is modifier checkboxes and one Key field, with no key recorder',
		['ctrl', 'alt', 'shift'].every(mod => builder.querySelector(`input[type="checkbox"][data-chord-mod="${mod}"]`))
		&& builder.querySelectorAll('input[type="text"]').length === 1 && builder.querySelector('[data-chord-key]').value === '1');
	check('the builder\'s legend names the key and where it acts', builder.querySelector('legend').textContent === copyText('keyboard.binding.legendPanel', naming('panel', 'yes')));
	check('the builder\'s Cancel reads in the catalogue\'s words', builder.querySelector('[data-chord-cancel]').textContent === win.ScannerContent.text('action.cancel'));
	check('focus moves to the first modifier', doc.activeElement === builder.querySelector('[data-chord-mod="ctrl"]'));
	check('the Change button says its builder is open', row('panel', 'yes').querySelector('[data-binding-edit]').getAttribute('aria-expanded') === 'true');

	const fill = async (mods, keyText) => {
		builder = row('panel', 'yes').querySelector('[data-chord-builder]');
		['ctrl', 'alt', 'shift'].forEach(mod => { builder.querySelector(`[data-chord-mod="${mod}"]`).checked = mods.includes(mod); });
		builder.querySelector('[data-chord-key]').value = keyText;
		await panel.click(builder.querySelector('[data-chord-save]'));
	};
	const builderError = () => row('panel', 'yes').querySelector('[data-chord-error]');
	await fill(['ctrl'], 't');
	check('a chord the browser keeps is refused beside the field', !builderError().hidden && builderError().textContent === reasonFor('panel', 'yes', 'Ctrl+T'), builderError().textContent);
	check('a refused shortcut shows a dismissible Settings failure banner',
		builderError().nextElementSibling?.classList.contains('panel-failure')
		&& Array.from(builderError().nextElementSibling.querySelectorAll('kbd')).some(cap => cap.textContent === 'Ctrl T'));
	check('the refused field is marked invalid and keeps focus', row('panel', 'yes').querySelector('[data-chord-key]').getAttribute('aria-invalid') === 'true'
		&& doc.activeElement === row('panel', 'yes').querySelector('[data-chord-key]'));
	await fill([], '2');
	check('a clash in the panel is refused, naming the other key', builderError().textContent === reasonFor('panel', 'yes', '2'), builderError().textContent);
	await fill(['alt', 'shift'], 'n');
	check('a global command\'s chord, as the browser reports it, is refused', builderError().textContent === reasonFor('panel', 'yes', 'Alt+Shift+N'), builderError().textContent);
	check('nothing is stored while the chord is refused', !('yes' in stored('panel')));

	await fill(['alt'], 'y');
	check('a free chord is stored in panelSettings', stored('panel').yes === 'Alt+Y', JSON.stringify(stored('panel')));
	check('the status line names the new key in one cap', status() === copyText('keyboard.binding.savedPanel', Object.assign(naming('panel', 'yes'), { key: 'Alt Y' }))
		&& byId('keyboard-bindings-status').querySelector('kbd')?.textContent === 'Alt Y', status());
	check('the builder closes and focus returns to the row', !row('panel', 'yes').querySelector('[data-chord-builder]') && doc.activeElement === row('panel', 'yes').querySelector('[data-binding-edit]'));
	check('the row shows the new key and offers Restore default',
		row('panel', 'yes').querySelector('[data-binding-key] kbd').textContent === 'Alt Y' && !!row('panel', 'yes').querySelector('[data-binding-restore]'));
	check('Restore default reads in the catalogue\'s words',
		row('panel', 'yes').querySelector('[data-binding-restore]').textContent === win.ScannerContent.text('keyboard.binding.restore'));

	// The panel names the live key, and the key acts as named.
	check('the Yes radio names Alt+Y to assistive technology', radio('yes').getAttribute('aria-keyshortcuts') === 'Alt+Y', radio('yes').getAttribute('aria-keyshortcuts'));
	check('the help names Alt+Y for Yes, and no longer 1', JSON.stringify(panelHelpChords()) === JSON.stringify(['Alt+Y', '2', '3', '4', 'Enter', 'P']) && !/\b1 Yes/.test(panelHelp().textContent), panelHelp().textContent);
	await panel.click(byId('settings-close-btn'));
	radio('no').focus();
	check('1 no longer answers', !panel.key(radio('no'), { key: '1' }));
	await tick(); await tick();
	check('so the check stays unanswered', answerOf() === undefined, String(answerOf()));
	panel.key(radio('no'), { key: 'y', code: 'KeyY', altKey: true });
	await tick(); await tick();
	check('Alt+Y answers Yes', answerOf() === 'yes', String(answerOf()));

	// A failing answer names the way on: the live next-unanswered key, or
	// the Next button where that key is off or resting.
	const answerVia = async value => {
		radio(value).checked = true;
		radio(value).dispatchEvent(new win.Event('change', { bubbles: true }));
		await tick(); await tick();
		return byId('guided-announce').textContent;
	};
	const failingWithKey = await answerVia('no');
	check('a failing answer names the live next-unanswered key', failingWithKey.includes('Enter'), failingWithKey);
	await answerVia('yes');

	// The switch off rests the single keys but not the chord with Alt.
	await panel.click(byId('settings-btn'));
	const toggle = byId('set-single-keys');
	toggle.checked = false;
	toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
	await tick(); await tick();
	check('with the switch off, a single key\'s row says it rests', row('panel', 'no').querySelector('[data-binding-key]').textContent === copyText('keyboard.binding.resting', { key: '2' }));
	check('with the switch off, the help lists only the key with Alt', JSON.stringify(panelHelpChords()) === JSON.stringify(['Alt+Y']) && !panelHelp().hidden, panelHelp().textContent);
	check('with the switch off, the No radio names no key and the Yes radio still names Alt+Y',
		!radio('no').hasAttribute('aria-keyshortcuts') && radio('yes').getAttribute('aria-keyshortcuts') === 'Alt+Y');
	check('with the switch off, the problem action names no key', !byId('guided-problem-btn').hasAttribute('aria-keyshortcuts'));
	await panel.click(byId('settings-close-btn'));
	radio('yes').focus();
	panel.key(radio('yes'), { key: '2' });
	await tick(); await tick();
	check('with the switch off, 2 does nothing', answerOf() === 'yes', String(answerOf()));
	panel.key(radio('no'), { key: 'y', code: 'KeyY', altKey: true });
	await tick(); await tick();
	check('with the switch off, Alt+Y still answers', answerOf() === 'yes');
	const failingResting = await answerVia('no');
	check('with the next-unanswered key resting, a failing answer names the Next button instead',
		!!byId('guided-next-btn').textContent.trim() && failingResting.includes(byId('guided-next-btn').textContent.trim()) && !/press Enter/.test(failingResting), failingResting);
	await answerVia('yes');
	await panel.click(byId('settings-btn'));
	toggle.checked = true;
	toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
	await tick(); await tick();

	// Restore default.
	await panel.click(row('panel', 'yes').querySelector('[data-binding-restore]'));
	check('Restore default drops the stored key', !('yes' in stored('panel')), JSON.stringify(stored('panel')));
	check('the status line names the default', status() === copyText('keyboard.binding.restoredPanel', Object.assign(naming('panel', 'yes'), { key: '1' })), status());
	check('focus returns to the row', doc.activeElement === row('panel', 'yes').querySelector('[data-binding-edit]'));
	check('the Yes radio names 1 again', radio('yes').getAttribute('aria-keyshortcuts') === '1');

	// Turn off.
	await panel.click(row('panel', 'yes').querySelector('[data-binding-off]'));
	check('Turn off stores the key as off', stored('panel').yes === '', JSON.stringify(stored('panel')));
	check('the status line says it is off and how to bring it back', status() === copyText('keyboard.binding.turnedOffPanel', naming('panel', 'yes')), status());
	check('focus moves to Restore default, the row\'s way back', doc.activeElement === row('panel', 'yes').querySelector('[data-binding-restore]'));
	check('the row reads off and offers no Turn off', row('panel', 'yes').querySelector('[data-binding-key]').textContent === copyText('keyboard.binding.off') && !row('panel', 'yes').querySelector('[data-binding-off]'));
	check('the Yes radio names no key', !radio('yes').hasAttribute('aria-keyshortcuts'));
	check('the help leaves Yes out', JSON.stringify(panelHelpChords()) === JSON.stringify(['2', '3', '4', 'Enter', 'P']) && !/Yes/.test(panelHelp().textContent), panelHelp().textContent);

	// A key turned off frees its chord; restoring a default that is now taken
	// is refused with a reason, and nothing changes.
	await panel.click(row('panel', 'no').querySelector('[data-binding-edit]'));
	const noBuilder = row('panel', 'no').querySelector('[data-chord-builder]');
	noBuilder.querySelector('[data-chord-key]').value = '1';
	noBuilder.querySelector('[data-chord-key]').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
	await tick(); await tick();
	check('Enter in the Key field saves, and the freed chord is accepted', stored('panel').no === '1', JSON.stringify(stored('panel')));
	await panel.click(row('panel', 'yes').querySelector('[data-binding-restore]'));
	check('restoring a default another key now holds is refused, naming it',
		status() === reasonFor('panel', 'yes', '1', panel.local.panelSettings) && byId('keyboard-bindings-status').classList.contains('is-error') && stored('panel').yes === '', status());
	await panel.click(row('panel', 'no').querySelector('[data-binding-restore]'));
	await panel.click(row('panel', 'yes').querySelector('[data-binding-restore]'));
	check('once freed, both restore', !('yes' in stored('panel')) && !('no' in stored('panel')), JSON.stringify(stored('panel')));

	// A write the storage refuses leaves the keys as they were, in storage and
	// in the panel, and the status line says the key was not saved.
	const storageSet = win.chrome.storage.local.set;
	win.chrome.storage.local.set = obj => ('panelSettings' in obj ? Promise.reject(new Error('QUOTA_BYTES quota exceeded')) : storageSet(obj));
	const storedBeforeRefusal = JSON.stringify(panel.local.panelSettings);
	await panel.click(row('panel', 'no').querySelector('[data-binding-off]'));
	win.chrome.storage.local.set = storageSet;
	check('a refused write stores nothing', JSON.stringify(panel.local.panelSettings) === storedBeforeRefusal, JSON.stringify(panel.local.panelSettings));
	check('a refused write says the key was not saved, as an error',
		status() === copyText('keyboard.binding.notSaved', naming('panel', 'no'))
		&& byId('keyboard-bindings-status').classList.contains('is-error'), status());
	// Reopening Settings draws the rows again from what the panel holds.
	await panel.click(byId('settings-close-btn'));
	await panel.click(byId('settings-btn'));
	check('a refused write leaves the panel on the key it had',
		row('panel', 'no').querySelector('[data-binding-key]').textContent === '2' && radio('no').getAttribute('aria-keyshortcuts') === '2',
		row('panel', 'no').querySelector('[data-binding-key]').textContent);

	await panel.click(row('recorder', 'stop').querySelector('[data-binding-edit]'));
	const recorderBuilder = row('recorder', 'stop').querySelector('[data-chord-builder]');
	recorderBuilder.querySelector('[data-chord-mod="ctrl"]').checked = false;
	recorderBuilder.querySelector('[data-chord-mod="alt"]').checked = true;
	recorderBuilder.querySelector('[data-chord-key]').value = 'u';
	await panel.click(recorderBuilder.querySelector('[data-chord-save]'));
	check('the recording stop shortcut is editable in Settings and updates the panel hint',
		stored('recorder').stop === 'Alt+Shift+U'
		&& doc.querySelector('[data-role="recording-key-hint"]').textContent === copyText('keyboard.binding.recordingHint', { key: stored('recorder').stop }));
	await panel.click(row('recorder', 'stop').querySelector('[data-binding-restore]'));

	// Escape closes the builder without closing Settings.
	await panel.click(row('panel', 'observation').querySelector('[data-binding-edit]'));
	const escField = row('panel', 'observation').querySelector('[data-chord-key]');
	escField.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	await tick();
	check('Escape closes the builder and returns focus to its row, leaving Settings open',
		!row('panel', 'observation').querySelector('[data-chord-builder]') && doc.activeElement === row('panel', 'observation').querySelector('[data-binding-edit]') && !byId('settings-modal-overlay').hidden);

	// ---- A card key: change, restore, turn off ----
	await panel.click(row('card', 'record-open').querySelector('[data-binding-edit]'));
	const cardBuilder = row('card', 'record-open').querySelector('[data-chord-builder]');
	check('the card row\'s builder says the key acts on the card', cardBuilder.querySelector('legend').textContent === copyText('keyboard.binding.legendCard', naming('card', 'record-open')));
	cardBuilder.querySelector('[data-chord-key]').value = 'e';
	await panel.click(cardBuilder.querySelector('[data-chord-save]'));
	check('a clash on the card is refused', row('card', 'record-open').querySelector('[data-chord-error]').textContent === reasonFor('card', 'record-open', 'E'));
	row('card', 'record-open').querySelector('[data-chord-key]').value = 'r';
	await panel.click(row('card', 'record-open').querySelector('[data-chord-save]'));
	check('the card key is stored', stored('card')['record-open'] === 'R', JSON.stringify(stored('card')));
	check('the status line names the card key', status() === copyText('keyboard.binding.savedCard', Object.assign(naming('card', 'record-open'), { key: 'R' })), status());
	check('the walkthrough help names R for the card\'s record key, and no longer O', cardHelp().innerHTML.includes('<kbd>R</kbd>') && !cardHelp().innerHTML.includes('<kbd>O</kbd>') && !/\bO record/.test(cardHelp().textContent), cardHelp().textContent);

	// The card, with the payload the worker builds from these settings.
	{
		const keys = cardKeysOf(panel.local.panelSettings);
		check('the payload carries R for the record key', keys['record-open'] === 'R' && keys.yes === '1', JSON.stringify(keys));
		const card = bootCard();
		const shadow = card.show(cardPayload(keys));
		const recordButton = () => shadow.querySelector('button[data-verb="record-open"]');
		check('the record button names R to assistive technology', !!recordButton() && recordButton().getAttribute('aria-keyshortcuts') === 'R');
		check('the record button\'s key chip shows R', recordButton().querySelector('.key-chip').textContent === 'R');
		const cardText = () => shadow.querySelector('.card').textContent;
		check('non-compact card omits the duplicate "Card keys" prose line', !/Card keys:/.test(cardText()), cardText());
		card.setCompact(true, shadow);
		const parts = cardKeyParts(shadow, '1');
		check('in compact mode, the "Card keys" line names R, and no longer O', parts.some(part => part.startsWith('R ')) && !parts.some(part => part.startsWith('O ')) && !/\bO record/.test(cardText()), cardText());
		card.setCompact(false, shadow);
		card.focus();
		const focused = shadow.activeElement;
		card.press(focused, { key: 'o' });
		await tick();
		check('O no longer opens the record form', !shadow.querySelector('[data-record-form]'));
		card.press(shadow.activeElement, { key: 'r' });
		await tick(); await tick();
		check('R opens it', !!shadow.querySelector('[data-record-form]'));
		card.close();
	}

	await panel.click(row('card', 'record-open').querySelector('[data-binding-restore]'));
	check('the card key restores to O', !('record-open' in stored('card')) && status() === copyText('keyboard.binding.restoredCard', Object.assign(naming('card', 'record-open'), { key: 'O' })), status());
	await panel.click(row('card', 'record-open').querySelector('[data-binding-off]'));
	check('the card key turns off', stored('card')['record-open'] === '' && status() === copyText('keyboard.binding.turnedOffCard', naming('card', 'record-open')), status());
	check('the walkthrough help leaves the record key out', !/record for another check/.test(cardHelp().textContent), cardHelp().textContent);
	{
		const keys = cardKeysOf(panel.local.panelSettings);
		check('the payload leaves the record key out', !('record-open' in keys), JSON.stringify(keys));
		const card = bootCard();
		const shadow = card.show(cardPayload(keys));
		const recordButton = shadow.querySelector('button[data-verb="record-open"]');
		check('the record button still shows, naming no key and showing no chip', !!recordButton && !recordButton.hasAttribute('aria-keyshortcuts') && !recordButton.querySelector('.key-chip'));
		card.setCompact(true, shadow);
		check('in compact mode, the "Card keys" line leaves it out', !/record for another check/.test(shadow.querySelector('.card').textContent));
		card.setCompact(false, shadow);
		card.focus();
		card.press(shadow.activeElement, { key: 'o' });
		await tick();
		check('O does nothing', !shadow.querySelector('[data-record-form]'));
		card.close();
	}

	// A card key with Alt keeps working with the switch off.
	{
		const settings = { singleKeyShortcuts: false, keyBindings: { card: { yes: 'Alt+1' } } };
		const keys = cardKeysOf(settings);
		check('with the switch off, the payload keeps only the key with Alt', JSON.stringify(keys) === JSON.stringify({ yes: 'Alt+1' }), JSON.stringify(keys));
		const card = bootCard();
		const shadow = card.show(cardPayload(keys));
		check('the Yes button names Alt+1', shadow.querySelector('button[data-verb="yes"]').getAttribute('aria-keyshortcuts') === 'Alt+1');
		const chips = Array.from(shadow.querySelectorAll('.key-chip')).map(el => el.textContent);
		check('non-compact key chips name only Alt+1', JSON.stringify(chips) === JSON.stringify(['Alt 1']), JSON.stringify(chips));
		card.setCompact(true, shadow);
		const parts = cardKeyParts(shadow, 'Alt 1');
		check('in compact mode, the "Card keys" line names only Alt+1', parts.length === 1 && parts[0].startsWith('Alt 1 '));
		card.setCompact(false, shadow);
		card.focus();
		card.sent.length = 0;
		card.press(shadow.activeElement, { key: '2' });
		card.press(shadow.activeElement, { key: '¡', code: 'Digit1', altKey: true });
		check('2 rests and Alt+1 answers Yes', card.sent.filter(m => m && m.type === 'guided:card-verb').map(m => m.verb).join(',') === 'yes',
			JSON.stringify(card.sent));
		card.close();
	}

	panel.close();
	console.log(failures ? `\nFAILED (${failures})` : '\nKeyboard bindings checks passed');
	process.exit(failures ? 1 : 0);
})();
