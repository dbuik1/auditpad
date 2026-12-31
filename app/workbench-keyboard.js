/* Auditpad Workbench – the Workbench's own keys.
   Every key the Workbench answers to, with its default, the person's
   changes, and the chords a key may not take. Settings › Keyboard changes,
   restores and turns off each key here; Find and the summary editor read
   the live bindings from here; the settings file checks every imported key
   with the same validate.
   The changes are kept in localStorage under STORAGE_KEY as JSON
   `{ id: chord }`: a chord sets the key, '' turns it off, and an absent or
   unreadable entry is the default.
   Every key carries Ctrl, or Command on a Mac, and may add Shift. Find acts
   from text fields, so a key with no Ctrl would type into them; Alt is
   AltGr's half on Windows and VoiceOver's modifier with Control on a Mac;
   and Option with a letter types a character on a Mac. A key the browser
   can give a page is allowed and named, so the person knows what that key
   stops doing while the Workbench has focus.
   Pure logic – no browser APIs – on keyboard-chords.js, which loads first.
   Loadable in the browser (global `WorkbenchKeyboard`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./keyboard-chords.js'));
	} else {
		root.WorkbenchKeyboard = factory(root.FettleChords);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Chords) {
	'use strict';

	const STORAGE_KEY = 'a11yKeyBindings';

	// Both keys are heard from the same document, so a chord can belong to
	// only one of them.
	const ACTIONS = Object.freeze([
		Object.freeze({ id: 'find', key: 'Ctrl+K' }),
		Object.freeze({ id: 'summary-cover', key: 'Ctrl+Shift+Enter' }),
	]);

	function actionOf(id) {
		return ACTIONS.find(action => action.id === id) || null;
	}

	const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

	// Each action's binding: the chord, or '' when it is off.
	function bindings(overrides) {
		const stored = overrides && typeof overrides === 'object' ? overrides : {};
		const out = {};
		ACTIONS.forEach(action => {
			if (!has(stored, action.id)) out[action.id] = action.key;
			else out[action.id] = stored[action.id] === '' ? '' : (Chords.normaliseChord(stored[action.id]) || action.key);
		});
		return out;
	}

	function isDefault(overrides, id) {
		const action = actionOf(id);
		return !!action && bindings(overrides)[id] === action.key;
	}

	/* Whether `chord` may be the key for `id`, given the other keys in
	   `overrides`. Returns `{ ok: true, chord, browser }`, with the chord in
	   its stored form and `browser` naming what the browser does with that
	   chord when a page does not take it ('' when nothing), or
	   `{ ok: false, code, chord, detail, other }`: `code` one of unknown,
	   unreadable, modifier, typing, browser, scanner or clash; `detail` the
	   typing or browser action the chord belongs to; `other` the action that
	   already has it. The caller words each code. */
	function validate(id, chord, overrides) {
		const refuse = (code, extra) => Object.assign({ ok: false, code, chord: '', detail: '', other: '' }, extra);
		if (!actionOf(id)) return refuse('unknown');
		const parsed = Chords.parseChord(chord);
		if (!parsed) return refuse('unreadable');
		const text = Chords.normaliseChord(parsed);
		if (!parsed.ctrl || parsed.alt || parsed.meta) return refuse('modifier', { chord: text });
		if (Chords.TEXT_EDITING[text]) return refuse('typing', { chord: text, detail: Chords.TEXT_EDITING[text] });
		if (Chords.BROWSER_FIXED[text]) return refuse('browser', { chord: text, detail: Chords.BROWSER_FIXED[text] });
		if (Chords.DEFAULT_COMMANDS.some(command => Chords.commandForm(command.key) === text)) return refuse('scanner', { chord: text });
		const current = bindings(overrides);
		const other = ACTIONS.find(action => action.id !== id && current[action.id] === text);
		if (other) return refuse('clash', { chord: text, other: other.id });
		const isOwnDefault = text === actionOf(id).key;
		return { ok: true, chord: text, browser: isOwnDefault ? '' : (Chords.BROWSER_RESERVED[text] || '') };
	}

	/* `overrides` with one binding changed: `value` a chord to set (validate
	   it first), '' to turn the key off, or null to restore its default. The
	   object passed in is not changed. */
	function withBinding(overrides, id, value) {
		const next = Object.assign({}, overrides && typeof overrides === 'object' ? overrides : {});
		const action = actionOf(id);
		if (!action) return next;
		if (value === null || value === undefined) delete next[id];
		else if (value === '') next[id] = '';
		else {
			const text = Chords.normaliseChord(value);
			if (!text || text === action.key) delete next[id];
			else next[id] = text;
		}
		return next;
	}

	/* `value`'s entries checked again: the keys turned off first, because
	   turning one off frees its default for another key, then each chord in
	   the order the keys are listed. Returns `{ overrides, refused }`, with
	   `refused` the ids whose chord failed and kept the default. */
	function checkAll(value) {
		let overrides = {};
		const refused = [];
		if (!value || typeof value !== 'object' || Array.isArray(value)) return { overrides, refused };
		ACTIONS.forEach(action => {
			if (has(value, action.id) && value[action.id] === '') overrides = withBinding(overrides, action.id, '');
		});
		ACTIONS.forEach(action => {
			if (!has(value, action.id) || value[action.id] === '') return;
			const check = typeof value[action.id] === 'string' ? validate(action.id, value[action.id], overrides) : { ok: false };
			if (check.ok) overrides = withBinding(overrides, action.id, check.chord);
			else refused.push(action.id);
		});
		return { overrides, refused };
	}

	/* The stored changes, read back through checkAll, so an entry edited by
	   hand, or one that now clashes, falls back to its default instead of
	   acting twice. */
	function readStored(raw) {
		let value = null;
		try { value = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { value = null; }
		return checkAll(value).overrides;
	}

	// The stored form, or null when every key is on its default.
	function serialise(overrides) {
		const clean = readStored(overrides);
		return Object.keys(clean).length ? JSON.stringify(clean) : null;
	}

	// The action a key press triggers, or null. With `mac`, Command plays
	// the part a stored Ctrl names.
	function pressed(event, overrides, mac) {
		const chord = Chords.pressedChord(event, mac);
		if (!chord) return null;
		const current = bindings(overrides);
		const action = ACTIONS.find(entry => current[entry.id] && current[entry.id] === chord);
		return action ? action.id : null;
	}

	return {
		STORAGE_KEY,
		ACTIONS,
		actionOf,
		bindings,
		isDefault,
		validate,
		withBinding,
		checkAll,
		readStored,
		serialise,
		pressed,
	};
}));
