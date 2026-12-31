/* Auditpad Workbench – the settings file.
   A setup file carries the person's own Workbench preferences in the form
   checked here, and a settings file saved by an earlier Workbench holds
   them alone. The file carries
   only the preferences PREFERENCES names, an allow-list: the AI key and
   AI settings, organisation packs and settings, and every audit live under
   other storage keys and are never read here.
   An import changes nothing unless the file is readable, of this kind and
   of a version this Workbench knows. Each preference is then checked on
   its own: one that fails is skipped and named, unknown names are ignored,
   and every key binding is checked again with WorkbenchKeyboard's
   validate, the check Settings › Keyboard uses.
   Pure logic – no browser APIs – so Node smokes can drive it directly.
   Loadable in the browser (global `WorkbenchSettingsFile`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(
			require('./workbench-keyboard.js'),
			require('./workbench-utils.js'),
			require('./workbench-report-version.js'),
			require('./reading-settings.js')
		);
	} else {
		root.WorkbenchSettingsFile = factory(root.WorkbenchKeyboard, root.WorkbenchUtils, root.WorkbenchReportVersion, root.ReadingSettings);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Keyboard, Utils, ReportVersion, Reading) {
	'use strict';

	const KIND = 'fettle-workbench-settings';
	const VERSION = 1;
	const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

	function normaliseUserDefaults(value) {
		if (!isPlainObject(value)) return undefined;
		const out = {};
		if (value.defaultReportTextStyle === 'prose' || value.defaultReportTextStyle === 'structured') {
			out.defaultReportTextStyle = value.defaultReportTextStyle;
		}
		if (value.defaultAuditTarget === 'website' || value.defaultAuditTarget === 'application') {
			out.defaultAuditTarget = value.defaultAuditTarget;
		}
		if (typeof value.testerName === 'string') out.testerName = value.testerName.trim().slice(0, 120);
		if (typeof value.testerDepartment === 'string') out.testerDepartment = value.testerDepartment.trim().slice(0, 120);
		if (typeof value.secondTesterEnabled === 'boolean') out.secondTesterEnabled = value.secondTesterEnabled;
		if (typeof value.secondTesterSameDepartment === 'boolean') out.secondTesterSameDepartment = value.secondTesterSameDepartment;
		return Object.keys(out).length ? out : undefined;
	}

	/* How the report version is written: up to one each of a status, a date
	   and a number, in the order they print. A document with anything else in
	   it is not kept in part. */
	function reportVersionFormat(value) {
		if (!isPlainObject(value) || value.version !== 1 || !Array.isArray(value.parts) || value.parts.length > 3) return undefined;
		if (value.parts.some(part => !isPlainObject(part) || Object.keys(part).length !== (part.type === 'status' ? 1 : 2))) return undefined;
		return ReportVersion.normaliseFormat(value) || undefined;
	}

	/* Each preference the file carries: its name in the file, the
	   localStorage key it is kept under, and the check its value must pass.
	   A check returns the value to keep, or undefined to skip it. The
	   checks are the readers the Workbench already applies on load, held to
	   the stricter rule that a value they would replace is skipped. */
	const PREFERENCES = Object.freeze([
		{
			name: 'theme',
			storageKey: 'a11yTheme',
			check: value => (['light', 'dark', 'system'].includes(value) ? value : undefined),
		},
		{
			name: 'workspacePreset',
			storageKey: 'a11yLinearWorkspacePreset',
			check: value => (typeof value === 'string' && Utils.normaliseLinearWorkspacePreset(value) === value ? value : undefined),
		},
		{
			name: 'workspaceComponents',
			storageKey: 'a11yLinearWorkspaceSettings',
			check: value => (isPlainObject(value) ? Utils.normaliseLinearWorkspaceSettings(value) : undefined),
		},
		{
			name: 'reportVersionStyle',
			storageKey: 'a11yReportVersionStyle',
			check: value => (typeof value === 'string' && ReportVersion.normaliseStyle(value) === value ? value : undefined),
		},
		{
			name: 'reportVersionFormat',
			storageKey: 'a11yReportVersionFormat',
			check: reportVersionFormat,
		},
		{
			name: 'workingWith',
			storageKey: 'a11yWorkingWith',
			check: value => (value === 'alone' || value === 'team' ? value : undefined),
		},
		{
			name: 'reading',
			storageKey: 'a11yReadingSettings',
			// The defaults store nothing, so the file carries them outright and
			// an import always replaces the reading settings.
			absent: () => ({ ...Reading.DEFAULTS }),
			// The file must give at least one field the Workbench has, and every
			// field it gives must survive the reader unchanged, so a misspelt
			// or unknown value is skipped and named instead of resetting the
			// rest. The Workbench has no contrast setting, so it always keeps
			// 'system'.
			check: value => {
				if (!isPlainObject(value)) return undefined;
				const kept = Reading.normalise(value);
				const given = Object.keys(Reading.DEFAULTS).filter(key => key !== 'contrast' && Object.prototype.hasOwnProperty.call(value, key));
				if (!given.length || given.some(key => kept[key] !== value[key])) return undefined;
				return { ...kept, contrast: Reading.DEFAULTS.contrast };
			},
		},
		{
			name: 'tips',
			storageKey: 'a11yTips',
			check: value => (isPlainObject(value) && typeof value.show === 'boolean' ? { show: value.show } : undefined),
		},
		{
			name: 'keyBindings',
			storageKey: Keyboard.STORAGE_KEY,
			// Every key is checked again by the rule a stored key is read back
			// with; one that fails keeps its default and is named in `refused`.
			check: value => (isPlainObject(value) ? Keyboard.checkAll(value) : undefined),
		},
		{
			name: 'userDefaults',
			storageKey: 'a11yUserDefaults',
			check: normaliseUserDefaults,
		},
	]);

	function fileName(date) {
		return `auditpad-workbench-settings-${Utils.localIsoDate(date)}.json`;
	}

	// What a stored string holds, as the file writes it.
	function storedValue(raw) {
		if (typeof raw !== 'string') return undefined;
		try { return JSON.parse(raw); } catch (e) { return raw; }
	}

	/* The file for `read(storageKey)`, which returns the stored string or
	   null. Only preferences that pass their check are written, so a file
	   never carries a value an import would refuse. */
	function build(read, date) {
		const settings = {};
		PREFERENCES.forEach(pref => {
			let value = storedValue(read(pref.storageKey));
			if ((value === undefined || value === null) && pref.absent) value = pref.absent();
			if (value === undefined || value === null) return;
			const kept = pref.check(value);
			if (kept === undefined) return;
			settings[pref.name] = pref.name === 'keyBindings' ? kept.overrides : kept;
		});
		if (settings.reportVersionFormat || settings.reportVersionStyle) {
			settings.reportVersionFormat = ReportVersion.fromStored(settings.reportVersionStyle, JSON.stringify(settings.reportVersionFormat));
			delete settings.reportVersionStyle;
		}
		return { kind: KIND, version: VERSION, exported: (date instanceof Date ? date : new Date()).toISOString(), settings };
	}

	function versionWrites(values) {
		if (!values.reportVersionFormat && !values.reportVersionStyle) return [];
		const format = values.reportVersionFormat || ReportVersion.formatFromStyle(values.reportVersionStyle);
		const stored = ReportVersion.toStored(format);
		return [['a11yReportVersionStyle', stored.style], ['a11yReportVersionFormat', stored.format]];
	}

	/* A file's text, read. Returns `{ ok: false, code }` with code
	   unreadable, kind or version, or `{ ok: true, values, skipped,
	   refusedKeys }`: `values` the preferences to apply by name (a key
	   binding set as `{ overrides }`), `skipped` the names whose value
	   failed its check, `refusedKeys` the key ids that kept their default. */
	function read(text) {
		let file = null;
		try { file = JSON.parse(String(text || '')); } catch (e) { file = null; }
		if (!isPlainObject(file) || !isPlainObject(file.settings)) return { ok: false, code: 'unreadable' };
		if (file.kind !== KIND) return { ok: false, code: 'kind' };
		if (!Number.isInteger(file.version) || file.version < 1 || file.version > VERSION) return { ok: false, code: 'version' };
		const values = {};
		const skipped = [];
		let refusedKeys = [];
		PREFERENCES.forEach(pref => {
			if (!Object.prototype.hasOwnProperty.call(file.settings, pref.name)) return;
			const kept = pref.check(file.settings[pref.name]);
			if (kept === undefined) { skipped.push(pref.name); return; }
			if (pref.name === 'keyBindings') {
				refusedKeys = kept.refused;
				values.keyBindings = { overrides: kept.overrides };
			} else {
				values[pref.name] = kept;
			}
		});
		return { ok: true, values, skipped, refusedKeys };
	}

	return { KIND, VERSION, PREFERENCES, normaliseUserDefaults, fileName, build, read, versionWrites };
}));
