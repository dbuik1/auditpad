/* Auditpad Scanner — keyboard bindings.
   The panel's reading of the keyboard: the browser commands as the browser
   reports them, the address of the browser's own shortcut page, the
   "Single-key shortcuts" setting, which focused controls keep their own
   use of a character key, and the panel's and the card's own keys – their
   defaults, the auditor's changes, and which chords they may not take. Pure logic — no browser APIs are called here; the
   callers pass in what they read — so Node smoke tests can drive it directly.
   The copy catalogue (shared/copy.js) loads first: the keys' names reuse
   its answer and control labels. How a chord is written, read, shown and
   refused comes from keyboard-chords.js, which the Workbench shares, and
   loads before this file.
   Loadable in the browser (global `ScannerKeyboard`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./copy.js'), require('./keyboard-chords.js'));
	} else {
		root.ScannerKeyboard = factory(root.ScannerContent, root.FettleChords);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerContent, FettleChords) {
	'use strict';

	// The panelSettings field the switch writes. Absent reads as on: the
	// switch ships on, and an install that predates it keeps its keys.
	const SINGLE_KEY_SETTING = 'singleKeyShortcuts';

	function singleKeysOn(settings) {
		return !settings || settings[SINGLE_KEY_SETTING] !== false;
	}

	/* One row per command the browser reports, in the browser's order.
	   _execute_action runs the toolbar action. The manifest prefixes
	   the walkthrough's commands with "Guided audit: ", which reads as noise in
	   a list that is all commands. `key` is the binding the browser holds,
	   or '' when none is set: Chrome refuses a suggested key that collides
	   with one of its own and the auditor can clear any binding, so only this
	   report is true. */
	function commandRows(commands) {
		return (Array.isArray(commands) ? commands : [])
			.filter(command => command && typeof command.name === 'string' && command.name
				&& (command.name === '_execute_action' || !command.name.startsWith('_')))
			.map(command => {
				const text = command.name === '_execute_action'
					? ScannerContent.text('keyboard.commands.openScanner')
					: String(command.description || command.name).replace(/^Guided audit:\s*/i, '').trim();
				return {
					name: command.name,
					label: text ? text.charAt(0).toUpperCase() + text.slice(1) : '',
					key: String(command.shortcut || '').trim(),
				};
			})
			.filter(row => row.label);
	}

	/* The browser's shortcut page. Edge serves it at its own scheme and shows
	   that address in its address bar, so an Edge user is given the address
	   Edge itself uses. Edge names itself in the client-hint brands where
	   they exist, and with "Edg/" in the user-agent string where they do
	   not. */
	const CHROME_SHORTCUTS_URL = 'chrome://extensions/shortcuts';
	const EDGE_SHORTCUTS_URL = 'edge://extensions/shortcuts';

	function isEdge(nav) {
		if (!nav) return false;
		const brands = nav.userAgentData && Array.isArray(nav.userAgentData.brands) ? nav.userAgentData.brands : null;
		if (brands && brands.length) return brands.some(entry => entry && /Microsoft Edge/i.test(String(entry.brand || '')));
		return /\bEdg\//.test(String(nav.userAgent || ''));
	}

	function shortcutsPageUrl(nav) {
		return isEdge(nav) ? EDGE_SHORTCUTS_URL : CHROME_SHORTCUTS_URL;
	}

	/* Whether a focused element keeps its own use of a character key, so a
	   single-key shortcut must leave the key to it. That is every control
	   that takes typed text – an input of any type that is not a button,
	   checkbox, radio, range or colour control, a textarea, a select (its
	   type-ahead), and editable content – and every ARIA widget whose
	   pattern gives typed characters a meaning of its own (type-ahead in a
	   listbox, a menu or a tree, typing into a combobox, searchbox or
	   textbox). A button or a native radio has no use for a character key,
	   so a shortcut pressed there still acts. */
	const NON_TEXT_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);
	const CHARACTER_KEY_ROLE_SELECTOR = ['combobox', 'listbox', 'menu', 'menubar', 'searchbox', 'spinbutton', 'textbox', 'tree', 'treegrid', 'grid']
		.map(role => `[role="${role}"]`).join(', ');

	function ownsCharacterKeys(el) {
		if (!el || el.nodeType !== 1) return false;
		const tag = String(el.tagName || '').toUpperCase();
		if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
		if (tag === 'INPUT') return !NON_TEXT_INPUT_TYPES.has(String(el.type || el.getAttribute('type') || 'text').toLowerCase());
		if (el.isContentEditable) return true;
		const editable = el.getAttribute && el.getAttribute('contenteditable');
		if (editable !== null && editable !== undefined && String(editable).toLowerCase() !== 'false') return true;
		return !!(el.closest && el.closest(CHARACTER_KEY_ROLE_SELECTOR));
	}

	/* Whether a single key pressed with `el` focused may act on the current
	   check. It may from within the check itself (`opts.check`, a selector)
	   and from neutral ground – nothing focused, the panel body, a heading,
	   a button or link that belongs to no form. It may not from another
	   form's controls or from inside another form: a native or ARIA form
	   control outside the check, anything inside a form, a fieldset, a
	   dialog or a radio group outside the check, or inside `opts.forms`, a
	   selector for the surface's own forms, which wins even within the
	   check. A control that keeps its character keys never yields them. */
	const FORM_CONTROL_SELECTOR = ['input', 'select', 'textarea', '[role="radio"]', '[role="checkbox"]', '[role="switch"]', '[role="option"]', '[role="slider"]'].join(', ');
	const FORM_REGION_SELECTOR = ['form', 'fieldset', '[role="form"]', '[role="dialog"]', '[role="radiogroup"]'].join(', ');

	function keysReachCheck(el, opts) {
		if (!el || el.nodeType !== 1) return true;
		if (ownsCharacterKeys(el)) return false;
		const o = opts || {};
		if (!el.closest) return true;
		if (o.forms && el.closest(o.forms)) return false;
		if (o.check && el.closest(o.check)) return true;
		if (el.matches && el.matches(FORM_CONTROL_SELECTOR)) return false;
		return !el.closest(FORM_REGION_SELECTOR);
	}

	/* ---- Panel and card keys ----
	   Every key the panel's walkthrough and the on-page card answer to,
	   with its default, and the keys that act anywhere in the panel
	   (`panelWide`). The auditor's changes are kept in
	   panelSettings.keyBindings as `{ panel: { id: chord }, card: { id:
	   chord } }`: a chord sets the key, '' turns it off, and an absent or
	   unreadable entry is the default. A chord is written with its
	   modifiers first, always in the order Ctrl, Alt, Shift, and one key
	   last: a letter, a digit, a full stop or Enter. */
	const BINDINGS_SETTING = 'keyBindings';
	const RECORDING_STOP = 'Ctrl+Shift+.';
	const SURFACES = ['panel', 'panelWide', 'card', 'recorder'];
	// Surfaces that hear the same key presses, so a chord can belong to only
	// one action across them.
	const SHARED_KEYS = { panel: ['panel', 'panelWide'], panelWide: ['panel', 'panelWide'], card: ['card', 'recorder'], recorder: ['recorder', 'card'] };
	const contentText = key => ScannerContent.text(key);
	const ANSWER_ACTIONS = [
		{ id: 'yes', label: `Answer ${contentText('answer.yes')}`, key: '1' },
		{ id: 'no', label: `Answer ${contentText('answer.no')}`, key: '2' },
		{ id: 'na', label: `Answer ${contentText('answer.na')}`, key: '3' },
		{ id: 'untested', label: `Answer ${contentText('answer.untested')}`, key: '4' },
	];
	const ACTIONS = {
		panel: ANSWER_ACTIONS.concat([
			{ id: 'next-unanswered', label: 'Go to the next check', key: 'Enter' },
			{ id: 'observation', label: 'Log a problem', key: 'P' },
		]),
		// Ctrl+K on Windows and Linux; macOS reads the stored Ctrl as Command.
		panelWide: [
			{ id: 'find', label: contentText('find.button'), key: 'Ctrl+K' },
		],
		card: ANSWER_ACTIONS.concat([
			{ id: 'walker-next', label: contentText('walker.next'), key: 'E' },
			{ id: 'walker-prev', label: contentText('walker.previous'), key: 'Shift+E' },
			{ id: 'walker-type', label: 'Next element type', key: 'T' },
			{ id: 'walker-focus', label: contentText('walker.focus'), key: 'F' },
			{ id: 'capture-evidence', label: 'Capture evidence', key: 'C' },
			{ id: 'capture-area', label: 'Capture an area', key: 'Shift+C' },
			{ id: 'wording', label: 'Go to report wording', key: 'N' },
			{ id: 'record-open', label: contentText('guided.record.open'), key: 'O' },
		]),
		recorder: [{ id: 'stop', label: contentText('keyboard.binding.stopRecording'), key: RECORDING_STOP }],
	};

	function actionsFor(surface) {
		return (ACTIONS[surface] || []).map(action => Object.assign({}, action));
	}

	function actionOf(surface, id) {
		return (ACTIONS[surface] || []).find(action => action.id === id) || null;
	}

	const {
		parseChord, normaliseChord, ariaChord, isSingleKey, eventChord, isMac, eventChordOnMac, chordLabel, ariaChordFor,
		commandForm, TEXT_EDITING, BROWSER_RESERVED, BROWSER_FIXED, DEFAULT_COMMANDS,
	} = FettleChords;

	function storedBindings(settings, surface) {
		const all = settings && settings[BINDINGS_SETTING];
		const stored = all && typeof all === 'object' ? all[surface] : null;
		return stored && typeof stored === 'object' ? stored : {};
	}

	/* Each action's binding on a surface, as set: the chord, or '' when the
	   auditor turned it off. A stored chord that cannot be read is the
	   default. */
	function bindingsFor(surface, settings) {
		const stored = storedBindings(settings, surface);
		const out = {};
		(ACTIONS[surface] || []).forEach(action => {
			const value = Object.prototype.hasOwnProperty.call(stored, action.id) ? stored[action.id] : undefined;
			if (value === '') out[action.id] = '';
			else {
				const chord = parseChord(value);
				out[action.id] = chord && (surface !== 'recorder' || chord.ctrl || chord.alt)
					? normaliseChord(chord) : action.key;
			}
		});
		return out;
	}

	function isDefaultBinding(surface, id, settings) {
		const action = actionOf(surface, id);
		return !!action && bindingsFor(surface, settings)[id] === action.key;
	}

	/* The keys that act now: every binding that is not off, less the
	   single keys while the Single-key shortcuts switch is off. Chords with
	   Ctrl or Alt keep working with the switch off. */
	function liveBindings(surface, settings) {
		const all = bindingsFor(surface, settings);
		const on = singleKeysOn(settings);
		const out = {};
		Object.keys(all).forEach(id => {
			if (all[id] && (on || !isSingleKey(all[id]))) out[id] = all[id];
		});
		return out;
	}

	// The action a key press triggers among `live` (from liveBindings),
	// or null. With `mac`, Command plays the part a stored Ctrl names.
	function actionFor(event, live, mac) {
		const chord = mac ? eventChordOnMac(event) : eventChord(event);
		if (!chord || !live) return null;
		return Object.keys(live).find(id => live[id] === chord) || null;
	}

	function recordingStopKey(settings) {
		return liveBindings('recorder', settings).stop || '';
	}

	function isRecordingStop(event, chord) {
		if (!event || !chord || event.isComposing) return false;
		const code = event.code;
		const letter = /^Key([A-Z])$/.exec(code);
		const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
		const key = code === 'Period' ? '.' : code === 'Enter' ? 'Enter' : letter?.[1] || digit?.[1];
		return normaliseChord({ key, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey }) === chord;
	}

	/* Whether `chord` may be the key for `id` on `surface`, given the
	   current `settings`. `options.commands` is the browser's report of
	   the global commands, as commandRows gives it; without one the
	   manifest's suggestions stand in. Returns `{ ok: true, chord }` with
	   the chord in its stored form, or `{ ok: false, reason, brief }`:
	   `reason` a sentence that names the clash and what to do, `brief` the
	   same clash as a clause that follows "the key for <action>", for a
	   list of refused keys. */
	function validateBinding(surface, id, chord, settings, options) {
		const action = actionOf(surface, id);
		if (!action) return { ok: false, reason: 'That key cannot be changed here.', brief: 'cannot be changed' };
		const parsed = parseChord(chord);
		if (!parsed) return { ok: false, reason: contentText('keyboard.binding.keyError'), brief: contentText('keyboard.binding.keyErrorBrief') };
		if (parsed.meta) return { ok: false, reason: 'Use Ctrl, Alt or Shift with the key.', brief: 'uses Command or the Windows key' };
		if (surface === 'recorder' && !parsed.ctrl && !parsed.alt) {
			return { ok: false, reason: contentText('keyboard.binding.stopModifier'), brief: contentText('keyboard.binding.stopModifierBrief') };
		}
		const text = normaliseChord(parsed);
		const another = ' – choose another key.';
		if (TEXT_EDITING[text]) return { ok: false, reason: `${text} ${TEXT_EDITING[text]}${another}`, brief: `is ${text}, which ${TEXT_EDITING[text]}` };
		if (parsed.ctrl && parsed.alt) return { ok: false, reason: `Ctrl+Alt types characters on many keyboards${another}`, brief: `is ${text}, and Ctrl+Alt types characters on many keyboards` };
		if (surface === 'card' && parsed.key === 'Enter' && !parsed.ctrl && !parsed.alt) {
			return { ok: false, reason: `${text} presses the focused button on the card${another}`, brief: `is ${text}, which presses the focused button on the card` };
		}
		const kept = BROWSER_RESERVED[text] || BROWSER_FIXED[text];
		if (kept) return { ok: false, reason: `The browser keeps ${text}: it ${kept}${another}`, brief: `is ${text}, which the browser keeps` };
		const commands = options && Array.isArray(options.commands) ? options.commands : DEFAULT_COMMANDS;
		const command = commands.find(row => row && row.key && commandForm(row.key) === commandForm(text));
		if (command) {
			const which = command.label ? `the browser command “${command.label}”` : 'one of Auditpad Scanner’s browser commands';
			return { ok: false, reason: `${text} is ${which}${another}`, brief: `is ${text}, which is ${which}` };
		}
		const clash = (SHARED_KEYS[surface] || [surface]).map(name => {
			const current = bindingsFor(name, settings);
			return (ACTIONS[name] || []).find(other => !(name === surface && other.id === id) && current[other.id] === text);
		}).find(Boolean);
		if (clash) return { ok: false, reason: `${text} already runs ${clash.label} – choose another key.`, brief: `conflicts with ${clash.label}` };
		return { ok: true, chord: text };
	}

	/* The keyBindings value with one binding changed: `value` a chord to
	   set (validate it first), '' to turn the key off, or null to restore
	   its default. The settings passed in are not changed. */
	function withBinding(settings, surface, id, value) {
		const all = settings && settings[BINDINGS_SETTING] && typeof settings[BINDINGS_SETTING] === 'object' ? settings[BINDINGS_SETTING] : {};
		const next = {};
		SURFACES.forEach(name => {
			if (name === 'recorder' && surface !== name && !all[name]) return;
			const stored = all[name] && typeof all[name] === 'object' ? all[name] : {};
			next[name] = Object.assign({}, stored);
		});
		const action = actionOf(surface, id);
		if (!action) return next;
		if (value === null || value === undefined) delete next[surface][id];
		else if (value === '') next[surface][id] = '';
		else {
			const text = normaliseChord(value);
			if (!text || text === action.key) delete next[surface][id];
			else next[surface][id] = text;
		}
		return next;
	}

	return {
		BINDINGS_SETTING,
		SURFACES,
		SHARED_KEYS,
		DEFAULT_COMMANDS,
		RECORDING_STOP,
		recordingStopKey,
		isRecordingStop,
		actionsFor,
		actionOf,
		parseChord,
		normaliseChord,
		ariaChord,
		isSingleKey,
		bindingsFor,
		isDefaultBinding,
		liveBindings,
		eventChord,
		actionFor,
		isMac,
		eventChordOnMac,
		chordLabel,
		ariaChordFor,
		validateBinding,
		withBinding,
		SINGLE_KEY_SETTING,
		CHROME_SHORTCUTS_URL,
		EDGE_SHORTCUTS_URL,
		singleKeysOn,
		commandRows,
		isEdge,
		shortcutsPageUrl,
		ownsCharacterKeys,
		keysReachCheck,
	};
}));
