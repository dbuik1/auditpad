/* Auditpad Scanner — the panel's settings file.
   Save my setup writes the panel preferences to a JSON file, and
   Restore settings from file reads one back. The file carries only the
   preferences named in EXPORTABLE, an allow-list: a preference added to
   panelSettings later is left out until it is named here, so a credential
   stored beside the preferences can never reach a file by accident. The
   AI key, AI settings, question packs, the AI writing style, organisation
   policy and audit data live under other storage keys and are never read
   here. The Workbench address is left out too: the worker sends audit
   data to it, so a file must never be able to change where that goes.
   An import changes nothing unless the file is readable, of this kind and
   of a version this panel knows. Each preference is then checked on its
   own: one that fails is skipped and named, unknown names are ignored,
   and every key binding is checked again with ScannerKeyboard's
   validateBinding, the check the chord builder uses.
   Pure logic — no browser APIs — so Node smoke tests can drive it directly.
   Loadable in the browser (global `ScannerSettingsFile`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./keyboard-bindings.js'), require('./palette.js'), require('./reading-settings.js'));
	} else {
		root.ScannerSettingsFile = factory(root.ScannerKeyboard, root.ScannerPalette, root.ReadingSettings);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerKeyboard, ScannerPalette, ReadingSettings) {
	'use strict';

	const KIND = 'fettle-scanner-settings';
	const VERSION = 1;

	const isBoolean = value => typeof value === 'boolean';
	const oneOf = values => value => values.includes(value);
	const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	// A record read from JSON: an object whose prototype is Object's or none,
	// so a class instance never passes for one.
	const isRecord = value => isPlainObject(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

	/* Each exportable preference with the check its value must pass. A
	   check returns the value to store, or undefined to skip it. */
	const BOOLEAN_KEYS = [
		'openInWindow', 'closePanelOnChecks', 'showSummary', 'showAdvisory', 'showElements', 'showFixes',
		'showEnhancedContrast', 'includeTagStrip', 'fullDescriptions', 'manualCapture', 'keepRepeatedErrorPages', 'answerAdvance',
		'autoArmHelpers', 'experimentalPageCard', 'autoNavigate', 'cardFocusElements', 'sweepOffers',
		'cardShortcutHints', 'worksInTeam', ScannerKeyboard.SINGLE_KEY_SETTING, 'stateScanOffers', 'scanScreenshots',
	];
	const CHECKS = {
		cardStyle: value => (oneOf(['minimal', 'full'])(value) ? value : undefined),
		guidanceDial: value => (oneOf(['barebones', 'balanced', 'full'])(value) ? value : undefined),
		// A page key is checked against the pages the panel has, when it says.
		settingsPage: (value, options) => {
			if (value === null) return null;
			if (typeof value !== 'string' || !/^settings-[a-z]+$/.test(value)) return undefined;
			const pages = options && Array.isArray(options.settingsPages) ? options.settingsPages : null;
			if (value === 'settings-sample' && pages?.includes('settings-walkthrough')) return 'settings-walkthrough';
			return !pages || pages.includes(value) ? value : undefined;
		},
		// Targets the panel does not list are dropped; a listed one must be on or off.
		sampleTargets: (value, options) => {
			if (!isPlainObject(value)) return undefined;
			const known = options && Array.isArray(options.sampleTargetIds) ? options.sampleTargetIds : null;
			const out = {};
			const ids = Object.keys(value).filter(id => !known || known.includes(id));
			if (ids.some(id => !isBoolean(value[id]))) return undefined;
			ids.forEach(id => { out[id] = value[id]; });
			return out;
		},
		// The highlight, card and reading settings: each field is checked on its own
		// and one that fails takes its default, so the rest still apply.
		annotationStyle: value => (isRecord(value) ? ScannerPalette.normaliseAnnotationStyle(value) : undefined),
		annotationCard: value => (isRecord(value) ? ScannerPalette.normaliseAnnotationCard(value) : undefined),
		readingSettings: value => (isRecord(value) ? ReadingSettings.panel.normalise(value) : undefined),
	};
	BOOLEAN_KEYS.forEach(key => { CHECKS[key] = value => (isBoolean(value) ? value : undefined); });

	const BINDINGS = ScannerKeyboard.BINDINGS_SETTING;
	const EXPORTABLE = Object.freeze(BOOLEAN_KEYS.concat(['cardStyle', 'guidanceDial', 'sampleTargets', 'annotationStyle', 'annotationCard', 'readingSettings', 'settingsPage', BINDINGS]));

	// The auditor's own calendar day as YYYY-MM-DD, not the UTC one. Every
	// file the panel downloads is dated by it, so files saved together carry
	// one date.
	function localDay(date) {
		const when = date instanceof Date ? date : new Date();
		const pad = number => String(number).padStart(2, '0');
		return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
	}

	function fileName(date) {
		return `auditpad-scanner-settings-${localDay(date)}.json`;
	}

	// The bindings as stored, keeping only the surfaces and actions the
	// registry has and values that are strings. Whether each string is a
	// chord this browser allows is checked on import.
	function storedBindings(value) {
		if (!isPlainObject(value)) return null;
		const out = {};
		ScannerKeyboard.SURFACES.forEach(surface => {
			const stored = isPlainObject(value[surface]) ? value[surface] : {};
			const kept = {};
			Object.keys(stored).forEach(id => {
				if (ScannerKeyboard.actionOf(surface, id) && typeof stored[id] === 'string') kept[id] = stored[id];
			});
			if (Object.keys(kept).length) out[surface] = kept;
		});
		return Object.keys(out).length ? out : null;
	}

	/* The file for `settings`, the panel's preferences as it holds them. A
	   preference whose value would not pass its own import check is left
	   out. Key bindings are written as stored and checked against the
	   browser's own commands only on import: the file may be opened in
	   another browser profile, whose commands can differ, so a key that
	   clashes there is skipped and named then. */
	function buildSettingsFile(settings, now) {
		const source = isPlainObject(settings) ? settings : {};
		const out = {};
		EXPORTABLE.forEach(key => {
			if (!Object.prototype.hasOwnProperty.call(source, key)) return;
			if (key === BINDINGS) { out[key] = storedBindings(source[key]); return; }
			const value = CHECKS[key](source[key]);
			if (value !== undefined) out[key] = JSON.parse(JSON.stringify(value));
		});
		const when = now instanceof Date ? now : new Date();
		return { kind: KIND, version: VERSION, exported: when.toISOString(), settings: out };
	}

	/* The file's bindings merged over `current`'s, action by action: an
	   action the file does not name keeps its current key. Each binding is
	   checked with validateBinding against the merged set, so two keys
	   swapped in the file stay valid. When the file gives one key to two
	   actions that hear the same presses, the first in the registry's order
	   takes it and the second is skipped. A refused binding keeps its
	   current key, and the rest are checked again until none fails. */
	function importBindings(value, current, options) {
		const skipped = [];
		const candidates = [];
		ScannerKeyboard.SURFACES.forEach(surface => {
			const stored = isPlainObject(value[surface]) ? value[surface] : {};
			ScannerKeyboard.actionsFor(surface).forEach(action => {
				if (!Object.prototype.hasOwnProperty.call(stored, action.id)) return;
				const chord = stored[action.id];
				const entry = { surface, id: action.id, chord, label: action.label };
				if (typeof chord === 'string') candidates.push(entry);
				else skipped.push({ key: BINDINGS, surface, id: action.id, label: action.label, brief: ScannerKeyboard.validateBinding(surface, action.id, null).brief });
			});
		});
		const taken = [];
		const unique = candidates.filter(entry => {
			const text = entry.chord === '' ? '' : ScannerKeyboard.normaliseChord(entry.chord);
			if (!text) return true;
			const group = ScannerKeyboard.SHARED_KEYS[entry.surface] || [entry.surface];
			const first = taken.find(other => other.text === text && group.includes(other.surface));
			if (first) {
				skipped.push({ key: BINDINGS, surface: entry.surface, id: entry.id, label: entry.label, brief: `conflicts with ${first.label}` });
				return false;
			}
			taken.push({ text, surface: entry.surface, label: entry.label });
			return true;
		});
		const base = { [BINDINGS]: isPlainObject(current && current[BINDINGS]) ? current[BINDINGS] : null };
		const compose = list => list.reduce((settings, entry) => ({
			[BINDINGS]: ScannerKeyboard.withBinding(settings, entry.surface, entry.id, entry.chord),
		}), base);
		let accepted = unique;
		for (;;) {
			const settings = compose(accepted);
			const refused = accepted
				.filter(entry => entry.chord !== '')
				.map(entry => ({ entry, result: ScannerKeyboard.validateBinding(entry.surface, entry.id, entry.chord, settings, { commands: options && options.commands }) }))
				.filter(({ result }) => !result.ok);
			if (!refused.length) break;
			refused.forEach(({ entry, result }) => {
				skipped.push({ key: BINDINGS, surface: entry.surface, id: entry.id, label: entry.label, brief: result.brief });
			});
			accepted = accepted.filter(entry => !refused.some(({ entry: other }) => other === entry));
		}
		return { bindings: accepted.length ? compose(accepted)[BINDINGS] : base[BINDINGS], applied: accepted.length, skipped };
	}

	/* Reads a settings file's text against `current`, the panel's
	   preferences. `options.settingsPages` and `options.sampleTargetIds`
	   name what the panel has; `options.commands` is the browser's report
	   of its commands, as validateBinding takes it. Never throws: input it
	   cannot read is refused as 'unreadable'.
	   Refused: `{ ok: false, problem }`, where problem is 'unreadable',
	   'kind' or 'newer', and nothing is to change. Read: `{ ok: true,
	   settings, applied, skipped }` – the preferences to store, how many
	   entries were taken (each key binding counts as one), and the
	   entries skipped, each `{ key }`, or for a key binding `{ key,
	   surface, id, label, brief }`. */
	function readSettingsFile(text, current, options) {
		try {
			return readParsed(JSON.parse(String(text)), current, options);
		} catch (err) {
			return { ok: false, problem: 'unreadable' };
		}
	}

	function readParsed(file, current, options) {
		if (!isPlainObject(file) || file.kind !== KIND) return { ok: false, problem: 'kind' };
		if (!Number.isInteger(file.version) || file.version < 1) return { ok: false, problem: 'kind' };
		if (file.version > VERSION) return { ok: false, problem: 'newer' };
		if (!isPlainObject(file.settings)) return { ok: false, problem: 'unreadable' };
		const incoming = file.settings;
		const next = Object.assign({}, isPlainObject(current) ? current : {});
		const skipped = [];
		let applied = 0;
		EXPORTABLE.forEach(key => {
			if (!Object.prototype.hasOwnProperty.call(incoming, key)) return;
			const value = incoming[key];
			if (key === BINDINGS) {
				if (value === null) { next[key] = null; applied += 1; return; }
				if (!isPlainObject(value)) { skipped.push({ key }); return; }
				const result = importBindings(value, current, options);
				if (result.applied) next[key] = result.bindings;
				applied += result.applied;
				skipped.push(...result.skipped);
				return;
			}
			const checked = CHECKS[key](value, options);
			if (checked === undefined) { skipped.push({ key }); return; }
			next[key] = checked;
			applied += 1;
		});
		return { ok: true, settings: next, applied, skipped };
	}

	return {
		KIND,
		VERSION,
		EXPORTABLE,
		localDay,
		fileName,
		buildSettingsFile,
		readSettingsFile,
	};
}));
