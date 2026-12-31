/* Auditpad Workbench – the setup file: how a person works, in one JSON file.

     { schema: 'fettle-setup', schemaVersion: 1, name, saved, parts: {
         preferences,
         report: { profile, reportKit, wordTemplate },
         checks, writingStyle, ai } }

   Every part is optional and is the document Auditpad keeps for it, unchanged.
   `preferences` is the settings object of a settings file, `wordTemplate` is
   { name, data (base64), mapping }, and `ai` is an organisation AI settings
   document. A settings file, any one of the documents, an unsigned pack
   bundle and a Word template are each read as a setup too.

   Every function resolves or returns a result and none throws. A failure is
   { ok: false, code, message, errors? }, with code damaged, newer, key,
   too-large, not-setup, layered, invalid, empty or storage. `errors` holds
   the checkers' own reasons, for the console.

   read(input, options)            input is a parsed document or its text
   readTemplate(name, bytes, options)
     resolve to { ok: true, setup, skipped, refusedKeys }. `setup` is
     { name, saved, format, parts }. `skipped` names the preferences that
     failed their check and `refusedKeys` the shortcuts that did.

   summary(setup)
     lists the parts in file order as { part, label, ticked, address?,
     testerNames? }. `ticked` is whether the part starts ticked.

   apply(setup, parts, env)
     writes the named parts of a setup that read() accepted into this
     browser, or changes nothing. Resolves to { ok: true, parts, keyRemoved,
     notUsed, replaced }. `replaced` holds the before and after values for
     Undo, with credentials removed. `keyRemoved` says an AI key held for another address
     was dropped, and `notUsed` names fields of the AI part that a person's
     own AI settings have no place for. The page reads its settings when it
     loads, so the caller reloads it, and does not call apply while nothing
     may be stored.

   collect(env)                    resolves to { ok: true, name, parts, left }
     the parts stored in this browser, with `left` naming any whose stored
     document no longer passes its check.

   write({ name, parts }, options) resolves to { ok: true, document, text,
     fileName }.

   Collection never opens the credential stores. Files containing credentials
   are refused whole. Applying an AI service can drop incompatible credentials.

   `env` is { localStorage, sessionStorage, templateStore, now }, where
   templateStore is WorkbenchTemplateStore.create()'s result. `options.view`
   is the window whose Word engine checks a template.

   UMD: browser global `WorkbenchSetupFile`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(root, {
			KeyCheck: require('./workbench-key-check.js'),
			FileKind: require('./workbench-file-kind.js'),
			TeamBundle: require('./workbench-team-bundle.js'),
			SettingsFile: require('./workbench-settings-file.js'),
			Keyboard: require('./workbench-keyboard.js'),
			Reading: require('./reading-settings.js'),
			Ai: require('./fettle-ai.js'),
			Generate: require('./workbench-generate.js'),
			Wizard: require('./workbench-pack-wizard.js'),
			profile: require('./workbench-profile.js'),
			questionPack: require('./workbench-question-pack.js'),
			aiStyle: require('./workbench-ai-style.js'),
			reportContent: require('./report-content-contract.js'),
		});
	} else {
		// Some of these load on first use, so each is looked up when needed.
		root.WorkbenchSetupFile = factory(root, {
			get KeyCheck() { return root.WorkbenchKeyCheck; },
			get FileKind() { return root.WorkbenchFileKind; },
			get TeamBundle() { return root.WorkbenchTeamBundle; },
			get SettingsFile() { return root.WorkbenchSettingsFile; },
			get Keyboard() { return root.WorkbenchKeyboard; },
			get Reading() { return root.ReadingSettings; },
			get Ai() { return root.FettleAi; },
			get Generate() { return root.WorkbenchGenerate; },
			get Wizard() { return root.WorkbenchPackWizard; },
			get profile() { return root.WorkbenchProfile; },
			get questionPack() { return root.WorkbenchQuestionPack; },
			get aiStyle() { return root.WorkbenchAiStyle; },
			get reportContent() { return root.FettleReportContent; },
		});
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root, use) {
	'use strict';

	const PART_LABELS = Object.freeze({
		preferences: 'My preferences',
		report: 'Report format and wording',
		checks: 'Checks',
		writingStyle: 'Writing style',
		ai: 'AI service',
	});
	const PARTS = Object.freeze(Object.keys(PART_LABELS));

	const COPY = Object.freeze({
		partLabels: PART_LABELS,
		withTesterNames: 'With tester names',
		sendsTo: host => `Sends text to ${host}`,
		notSetup: 'This is not a setup file. Choose one saved from Auditpad.',
		damaged: 'This setup file is damaged or incomplete. Ask for a new copy.',
		newer: 'This file was saved by a newer version of Auditpad. Update Auditpad, then open the file again.',
		key: 'This file contains a key. Ask for a new copy.',
		keyAt: (where, kind) => kind
			? `This file contains a credential ${where} (${kind}). Ask for a new copy without it.`
			: `This file seems to hold a key or password ${where}. Ask for a new copy without it.`,
		tooLarge: 'This setup file is larger than 20 MB. Save it without the Word template, then try again.',
		layered: 'This Auditpad pack sets the same thing more than once, so it cannot be used as a setup. Ask for a signed pack.',
		invalid: part => `Auditpad cannot use this file. Its “${PART_LABELS[part]}” part has a mistake. Ask for a new copy.`,
		template: 'Auditpad cannot use the Word template in this file. Ask for a new copy.',
		empty: 'There is nothing to use in this file.',
		nothingToSave: 'Choose at least one part to save.',
		keyInPart: (part, where, kind) => kind
			? `“${PART_LABELS[part]}” contains a credential ${where} (${kind}). Take it out, then save again.`
			: `“${PART_LABELS[part]}” seems to hold a key or password ${where}. Take it out, then save again.`,
		cannotSave: part => `“${PART_LABELS[part]}” has a mistake, so it cannot be saved. Leave it out, or put it right first.`,
		storage: 'Your browser could not save this setup, so nothing has changed. Free some space, then try again.',
		notPutBack: 'Your browser could not save this setup, and some of your settings could not be put back. Check your settings before you carry on.',
	});

	const SCHEMA = 'fettle-setup';
	const SCHEMA_VERSION = 1;
	const MAX_BYTES = use.FileKind.MAX_SETUP_BYTES;
	const NAME_MAX = 120;
	const FILE_FIELDS = Object.freeze(['schema', 'schemaVersion', 'name', 'saved', 'parts']);
	const REPORT_FIELDS = Object.freeze(['profile', 'reportKit', 'wordTemplate']);
	const AI_SETTINGS_KEY = 'a11yAiSettings';
	const AI_KEY = 'a11yAiKey';
	const AI_KEY_ORIGIN = 'a11yAiKeyOrigin';
	const AI_SESSION_KEY = 'fettleAiConfig';
	const TIPS_KEY = 'a11yTips';
	const DEFAULT_NAME = 'Local setup';

	const has = (object, name) => Object.prototype.hasOwnProperty.call(object, name);
	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const clone = value => JSON.parse(JSON.stringify(value));
	const refused = (code, message, errors) => Object.assign({ ok: false, code, message: message || COPY[code] }, errors ? { errors } : {});
	const byteLength = text => new TextEncoder().encode(text).length;

	/* ---- each kind of file as parts ---- */

	const onlyFields = (object, allowed) => Object.keys(object).every(name => allowed.includes(name));

	function partsOfSetup(document) {
		const { parts } = document;
		const nameFits = document.name === undefined || (typeof document.name === 'string' && document.name.length <= NAME_MAX);
		const savedFits = document.saved === undefined || typeof document.saved === 'string';
		if (!onlyFields(document, FILE_FIELDS) || !nameFits || !savedFits || !isObject(parts) || !onlyFields(parts, PARTS)) return null;
		if (!Object.values(parts).every(isObject)) return null;
		if (parts.report && (!onlyFields(parts.report, REPORT_FIELDS) || !Object.values(parts.report).every(isObject))) return null;
		return parts;
	}

	function partsOfBundle(bundle) {
		const checked = use.TeamBundle.validateBundle(bundle);
		if (!checked.ok) return refused('damaged', '', checked.errors);
		const layers = { profile: bundle.profileLayers, reportKit: bundle.reportKits, checks: bundle.questionPacks, writingStyle: bundle.aiStyles };
		if (Object.values(layers).some(list => list && list.length > 1)) return refused('layered');
		const one = name => (layers[name] || [])[0];
		const report = { profile: one('profile'), reportKit: one('reportKit'), wordTemplate: bundle.wordTemplate };
		return { ok: true, parts: { report, checks: one('checks'), writingStyle: one('writingStyle'), ai: bundle.aiOrganisation } };
	}

	const ALONE = Object.freeze({
		'fettle-profile': document => ({ report: { profile: document } }),
		'fettle-report-kit-document': document => ({ report: { reportKit: document } }),
		'fettle-question-pack': document => ({ checks: document }),
		'fettle-ai-style': document => ({ writingStyle: document }),
		'fettle-ai-organisation': document => ({ ai: document }),
	});

	function partsOf(format, document) {
		let parts = null;
		if (format === SCHEMA) parts = partsOfSetup(document);
		else if (format === use.FileKind.SETTINGS_KIND) parts = isObject(document.settings) ? { preferences: document.settings } : null;
		else if (format === use.TeamBundle.BUNDLE_FORMAT) return partsOfBundle(document);
		else if (has(ALONE, format)) parts = ALONE[format](document);
		return parts ? { ok: true, parts } : refused('damaged');
	}

	// Parts and report fields with something in them, in file order.
	function present(parts) {
		const out = {};
		PARTS.forEach(part => {
			let value = parts[part];
			if (part === 'report' && value) value = Object.fromEntries(REPORT_FIELDS.filter(field => value[field]).map(field => [field, value[field]]));
			if (value && Object.keys(value).length) out[part] = value;
		});
		return out;
	}

	/* ---- checks ---- */

	function checkPreferences(settings) {
		const { SettingsFile } = use;
		const result = SettingsFile.read(JSON.stringify({ kind: SettingsFile.KIND, version: SettingsFile.VERSION, settings }));
		if (!result.ok) return { ok: false, errors: [result.code] };
		const kept = Object.fromEntries(Object.entries(result.values).map(([name, value]) => [name, name === 'keyBindings' ? value.overrides : value]));
		return { ok: true, value: kept, skipped: result.skipped, refusedKeys: result.refusedKeys };
	}

	// Checked by the rules a signed pack's documents meet.
	function checkDocuments(part, value) {
		const list = document => (document ? [document] : []);
		const layers = {
			report: () => ({ profileLayers: list(value.profile), reportKits: list(value.reportKit) }),
			checks: () => ({ questionPacks: [value] }),
			writingStyle: () => ({ aiStyles: [value] }),
			ai: () => ({ aiOrganisation: value }),
		}[part]();
		return use.TeamBundle.validateLayers(layers, use);
	}

	async function checkTemplate(template, options) {
		const bytes = use.TeamBundle.decodeBase64(template.data);
		if (!onlyFields(template, ['name', 'data', 'mapping']) || typeof template.name !== 'string' || !/^[^\\/]{1,200}\.do[ct]x$/i.test(template.name)
			|| !bytes || !bytes.length || (template.mapping !== undefined && !isObject(template.mapping))) {
			return { ok: false, errors: ['wordTemplate is not a Word template entry'] };
		}
		const kept = await use.Generate.keepTemplate(options.view || root, null, { name: template.name, bytes, mapping: template.mapping });
		if (!kept.ok) return { ok: false, code: kept.code, where: kept.where, kind: kept.kind, guess: kept.guess, errors: kept.errors.map(error => error.message) };
		return { ok: true, value: Object.assign({ name: template.name, data: template.data }, kept.record.mapping ? { mapping: kept.record.mapping } : {}) };
	}

	// The setups read() has accepted, the only ones apply() takes.
	const accepted = new WeakSet();

	// `guess` is set where only the person can say whether it is a key, for
	// WorkbenchKeyCheck.settle to ask.
	const keyAt = (where, guess, kind) => Object.assign(refused('key', COPY.keyAt(where, kind)), { where, guess: guess || null });
	const guessIn = (found, inside) => (found && found.marks ? Object.assign({}, found, inside ? { inside } : {}) : null);

	async function checkParts(parts, options) {
		const out = {};
		let skipped = [];
		let refusedKeys = [];
		for (const part of Object.keys(parts)) {
			if (part === 'preferences') {
				const checked = checkPreferences(parts.preferences);
				if (!checked.ok) return Object.assign(refused('invalid', COPY.invalid(part), checked.errors), { part });
				({ skipped, refusedKeys } = checked);
				if (Object.keys(checked.value).length) out.preferences = checked.value;
				continue;
			}
			const checked = checkDocuments(part, parts[part]);
			if (!checked.ok) {
				// A field the AI format does not have may be a key under
				// another name.
				const stray = part === 'ai' && checked.errors.some(error => /not a field this document can have|unknown field|credential/.test(error));
				return stray ? refused('key') : Object.assign(refused('invalid', COPY.invalid(part), checked.errors), { part });
			}
			out[part] = parts[part];
		}
		if (out.report && out.report.wordTemplate) {
			const checked = await checkTemplate(out.report.wordTemplate, options);
			if (checked.code === 'key') return keyAt(`in its Word template, ${checked.where}`, guessIn(checked.guess, 'in its Word template'), checked.kind);
			if (!checked.ok) return Object.assign(refused('invalid', COPY.template, checked.errors), { part: 'report' });
			out.report = Object.assign({}, out.report, { wordTemplate: checked.value });
		}
		return Object.keys(out).length ? { ok: true, parts: out, skipped, refusedKeys } : refused('empty');
	}

	async function readDocument(input, options) {
		let document = input;
		if (typeof input === 'string') {
			if (byteLength(input) > MAX_BYTES) return refused('too-large', COPY.tooLarge);
			const parsed = use.FileKind.readJson(input);
			if (!parsed.ok) return refused('damaged');
			document = parsed.value;
		}
		if (!isObject(document) || !use.FileKind.checkTree(document)) return refused('damaged');
		const found = use.FileKind.identifyDocument(document);
		if (!found) return refused('not-setup', COPY.notSetup);
		if (!found.ok) return refused(found.code, COPY[found.code]);
		if (found.kind !== 'setup') return refused(found.kind === 'packKey' ? 'key' : 'not-setup', found.kind === 'packKey' ? COPY.key : COPY.notSetup);
		if (typeof input !== 'string' && byteLength(JSON.stringify(document)) > MAX_BYTES) return refused('too-large', COPY.tooLarge);
		const key = use.KeyCheck.inValue(document);
		if (key) return keyAt(use.KeyCheck.place(key), guessIn(key), key.kind);
		const split = partsOf(found.format, document);
		if (!split.ok) return split;
		const checked = await checkParts(present(split.parts), options);
		if (!checked.ok) return checked;
		const setup = Object.freeze({
			name: typeof document.name === 'string' ? document.name.trim() : '',
			saved: typeof document.saved === 'string' ? document.saved : '',
			format: found.format,
			parts: checked.parts,
		});
		accepted.add(setup);
		return { ok: true, setup, skipped: checked.skipped, refusedKeys: checked.refusedKeys };
	}

	async function read(input, options) {
		try {
			return await readDocument(input, options || {});
		} catch (error) {
			return refused('damaged', '', [String((error && error.message) || error)]);
		}
	}

	async function readTemplate(name, bytes, options) {
		try {
			if (!bytes || !(bytes.byteLength <= MAX_BYTES)) return refused('too-large', COPY.tooLarge);
			const checked = await checkParts({ report: { wordTemplate: { name, data: use.TeamBundle.encodeBase64(bytes) } } }, options || {});
			if (!checked.ok) return checked;
			const setup = Object.freeze({ name: '', saved: '', format: 'word-template', parts: checked.parts });
			accepted.add(setup);
			return { ok: true, setup, skipped: [], refusedKeys: [] };
		} catch (error) {
			return refused('damaged', COPY.template, [String((error && error.message) || error)]);
		}
	}

	/* ---- what a file offers ---- */

	function summary(setup) {
		const parts = PARTS.filter(part => setup.parts[part]);
		return parts.map(part => {
			const line = { part, label: PART_LABELS[part], ticked: part !== 'ai' && (part !== 'preferences' || parts.length === 1) };
			if (part === 'ai') line.address = use.TeamBundle.aiServiceHost(setup.parts.ai);
			if (part === 'preferences') line.testerNames = Boolean((setup.parts.preferences.userDefaults || {}).testerName);
			return line;
		});
	}

	/* ---- writing into the browser ---- */

	function storedObject(storage, key) {
		try {
			const value = JSON.parse(storage.getItem(key));
			return isObject(value) ? value : null;
		} catch (error) { return null; }
	}

	function preferenceTexts(values, local) {
		const formats = use.SettingsFile.versionWrites(values);
		const entries = use.SettingsFile.PREFERENCES.filter(pref => has(values, pref.name) && !formats.some(([key]) => key === pref.storageKey)).map(pref => {
			const value = values[pref.name];
			let text = typeof value === 'string' ? value : JSON.stringify(value);
			if (pref.name === 'keyBindings') text = use.Keyboard.serialise(value);
			else if (pref.name === 'tips') text = JSON.stringify(Object.assign({}, storedObject(local, TIPS_KEY), { show: value.show }));
			else if (pref.name === 'workspaceComponents' && !Object.keys(value).length) text = null;
			else if (pref.name === 'reading' && use.Reading.isDefault(value)) text = null;
			return [pref.storageKey, text];
		});
		return [...entries, ...formats];
	}

	// Fields of the AI part that only an organisation's own settings use.
	function unusedAiFields(ai) {
		const models = ai.models || {};
		return [
			['name', ai.name], ['contractedForClientMaterial', ai.service.contractedForClientMaterial], ['coach', models.coach],
			['allowed', models.allowed], ['writingStyle', ai.writingStyle], ['promptOverrides', ai.promptOverrides],
		].filter(([, value]) => value).map(([field]) => field);
	}

	function nextAiSettings(held, setup, chosen) {
		const next = Object.assign({ version: 2 }, held);
		if (chosen.writingStyle) {
			// The opened style is the one in force, so an earlier choice of
			// another goes with it.
			delete next.styleDocument;
			delete next.styleChoice;
		}
		if (!chosen.ai) return next;
		const { service, models = {}, offeredFeatures } = chosen.ai;
		if (use.Ai.serviceOrigin(service.baseUrl) !== use.Ai.serviceOrigin(next.baseUrl)) {
			delete next.featureModels;
			delete next.typedFeatureModels;
		}
		next.baseUrl = service.baseUrl.trim();
		next.model = models.writing || '';
		next.visionModel = models.vision || '';
		next.localNoKey = service.authentication === 'none';
		// A setup file carries the features its owner had on. The other
		// formats say what may be on, and turn nothing on.
		const before = isObject(next.features) ? next.features : {};
		next.features = Object.fromEntries(offeredFeatures.filter(id => setup.format === SCHEMA || before[id] === true).map(id => [id, true]));
		return next;
	}

	function connectionPlan(env, next, { baseUrl = next.baseUrl, session, keepDevice = false } = {}) {
		const before = env.localStorage.getItem(AI_SETTINGS_KEY);
		const previous = storedObject(env.localStorage, AI_SETTINGS_KEY) || {};
		const held = storedObject(env.sessionStorage, AI_SESSION_KEY);
		const savedKey = env.localStorage.getItem(AI_KEY);
		const savedOrigin = env.localStorage.getItem(AI_KEY_ORIGIN);
		const connectionRevision = root.crypto?.randomUUID?.() || `file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		const validOrigin = origin => !!use.Ai.serviceOrigin(origin);
		const usesAddress = origin => use.Ai.keyServes(origin, baseUrl);
		const keepKey = held?.apiKey && held.connectionRevision === previous.connectionRevision && usesAddress(held.keyOrigin);
		const clearDevice = (savedKey || savedOrigin) && (!savedKey || !validOrigin(savedOrigin) || (!keepDevice && !usesAddress(savedOrigin)));
		const restored = session === undefined ? (keepKey ? held : null) : session;
		const newSession = restored || keepKey ? { ...(restored || {}), connectionRevision, baseUrl, model: next.model, visionModel: next.visionModel } : null;
		if (newSession) {
			delete newSession.apiKey;
			delete newSession.keyOrigin;
			if (keepKey) {
				newSession.apiKey = held.apiKey;
				newSession.keyOrigin = use.Ai.serviceOrigin(held.keyOrigin);
			}
		}
		const settings = use.KeyCheck.withoutKeys({ ...next, connectionRevision });
		delete settings.connectionPending;
		return {
			before, pending: JSON.stringify({ ...use.KeyCheck.withoutKeys(previous), connectionPending: Date.now() }),
			settings: JSON.stringify(settings),
			local: clearDevice ? [[AI_KEY, null], [AI_KEY_ORIGIN, null]] : [],
			session: newSession ? JSON.stringify(newSession) : null,
			keyRemoved: !!((savedKey && clearDevice) || (held?.apiKey && !keepKey)),
			blocked: !!previous.connectionPending,
		};
	}

	/* Everything the chosen parts store, worked out before any of it is
	   written: `local` and `session` as [key, text or null], and `template`
	   as the record to keep, null to remove the one kept, or undefined. */
	function planFor(setup, chosen, env) {
		const local = new Map();
		const keys = use.Wizard.LOCAL_STORAGE_KEYS;
		const held = storedObject(env.localStorage, AI_SETTINGS_KEY) || {};
		const personalStyle = setup.format === 'fettle-ai-style' && chosen.writingStyle;
		let template;
		const store = (key, document) => local.set(key, document ? JSON.stringify(document) : null);

		if (chosen.preferences) preferenceTexts(chosen.preferences, env.localStorage).forEach(([key, text]) => local.set(key, text));
		if (chosen.report) {
			// A whole setup says all of what the report looks like. One
			// document on its own replaces only its kind.
			const whole = setup.format === SCHEMA || setup.format === use.TeamBundle.BUNDLE_FORMAT;
			const { profile, reportKit, wordTemplate } = chosen.report;
			if (profile || whole) store(keys.profile, profile);
			if (reportKit || whole) store(keys.reportKit, reportKit);
			if (wordTemplate) template = { name: wordTemplate.name, bytes: use.TeamBundle.decodeBase64(wordTemplate.data), mapping: wordTemplate.mapping || null };
			else if (whole) template = null;
		}
		if (chosen.checks) store(keys.questionPack, chosen.checks);
		if (chosen.writingStyle && !personalStyle) store(keys.aiStyle, chosen.writingStyle);
		if (chosen.report || chosen.checks || (chosen.writingStyle && !personalStyle)) {
			const meta = storedObject(env.localStorage, keys.meta) || {};
			store(keys.meta, { name: setup.name || meta.name || DEFAULT_NAME, unsigned: true, updatedAt: nowOf(env).toISOString() });
		}
		const connection = chosen.ai ? connectionPlan(env, nextAiSettings(held, setup, chosen)) : null;
		if (personalStyle) store(AI_SETTINGS_KEY, { version: 2, ...held, styleDocument: personalStyle });
		else if (!connection && chosen.writingStyle && (held.styleDocument || held.styleChoice)) store(AI_SETTINGS_KEY, nextAiSettings(held, setup, chosen));
		return { local: Array.from(local), session: [], template, connection };
	}

	const nowOf = env => (typeof env.now === 'function' ? env.now() : new Date());

	function writeTexts(storage, entries, written) {
		const ordered = [...entries.filter(([, text]) => text === null), ...entries.filter(([, text]) => text !== null)];
		for (const [key, text] of ordered) {
			const before = storage.getItem(key);
			if (before === text) continue;
			if (text === null) storage.removeItem(key);
			else storage.setItem(key, text);
			written.push([key, before, text]);
		}
	}

	// Free space from new keys, then restore the old values without taking
	// existing keys out of the store.
	function putBack(storage, entries) {
		entries.forEach(([key, text]) => { try { if (text === null) storage.removeItem(key); } catch (error) { /* checked below */ } });
		entries.slice().reverse().forEach(([key, text]) => { try { if (text !== null) storage.setItem(key, text); } catch (error) { /* checked below */ } });
		return entries.every(([key, text]) => { try { return storage.getItem(key) === text; } catch (error) { return false; } });
	}

	// Keep the connection pending while its preferences, key and permissions are written.
	function writeStorage(env, plan, finish) {
		const { localStorage: localArea, sessionStorage: tabArea } = env;
		const { connection } = plan;
		const local = [];
		const session = [];
		let guarded = false;
		try {
			if (connection) {
				if (connection.blocked || localArea.getItem(AI_SETTINGS_KEY) !== connection.before) return { ok: false, restored: true };
				localArea.setItem(AI_SETTINGS_KEY, connection.pending);
				guarded = true;
			}
			writeTexts(localArea, [...plan.local, ...(connection?.local || [])], local);
			const tab = connection ? [...plan.session, [AI_SESSION_KEY, connection.session]] : plan.session;
			if (tab.length) writeTexts(tabArea, tab, session);
			if (connection) localArea.setItem(AI_SETTINGS_KEY, connection.settings);
			if (finish && !finish()) throw new Error('The final write was refused');
			if (connection) local.push([AI_SETTINGS_KEY, connection.before, connection.settings]);
			return { ok: true, local, session, keyRemoved: !!connection?.keyRemoved };
		} catch (error) {
			if (guarded) {
				try { localArea.setItem(AI_SETTINGS_KEY, connection.pending); } catch (_) { /* The earlier values still need restoring. */ }
			}
			const localRestored = putBack(localArea, local);
			const tabRestored = putBack(tabArea, session);
			let restored = localRestored && tabRestored;
			if (guarded && restored) {
				try { writeTexts(localArea, [[AI_SETTINGS_KEY, connection.before]], []); }
				catch (_) { restored = false; }
			}
			return { ok: false, restored };
		}
	}

	function sameTemplate(one, other) {
		if (!one || !other) return !one && !other;
		return one.name === other.name && one.bytes.length === other.bytes.length && one.bytes.every((byte, index) => byte === other.bytes[index])
			&& JSON.stringify(one.mapping) === JSON.stringify(other.mapping);
	}

	function undoText(key, text) {
		if ((key !== AI_SETTINGS_KEY && key !== AI_SESSION_KEY) || text === null) return text;
		try { return JSON.stringify(use.KeyCheck.withoutKeys(JSON.parse(text))); }
		catch (error) { return null; }
	}

	function undoTexts(entries, index) {
		return Object.fromEntries(entries.filter(([key]) => key !== AI_KEY && key !== AI_KEY_ORIGIN)
			.map(entry => [entry[0], undoText(entry[0], entry[index])]));
	}

	const templateText = record => record ? JSON.stringify({ name: record.name, data: use.TeamBundle.encodeBase64(record.bytes), mapping: record.mapping || null }) : '';

	async function applyParts(setup, names, env) {
		const chosen = Object.fromEntries(PARTS.filter(part => names.includes(part) && setup.parts[part]).map(part => [part, setup.parts[part]]));
		if (!Object.keys(chosen).length) return refused('empty');
		const { templateStore } = env;
		let plan;
		let templateBefore = null;
		try {
			plan = planFor(setup, chosen, env);
			if (plan.template !== undefined && templateStore && await templateStore.available()) {
				templateBefore = await templateStore.get();
				plan = planFor(setup, chosen, env);
			}
		} catch (error) {
			return refused('storage');
		}
		const changesTemplate = plan.template !== undefined && !sameTemplate(plan.template, templateBefore);
		const templateUndo = changesTemplate ? { template: templateText(templateBefore), written: { template: templateText(plan.template) } } : { written: {} };
		let templateWritten = false;
		let result;
		try {
			if (changesTemplate) {
				const stored = templateStore && (plan.template ? await templateStore.put(plan.template) : await templateStore.remove());
				if (!stored) throw new Error('the template store refused the change');
				templateWritten = true;
				plan = planFor(setup, chosen, env);
			}
			result = writeStorage(env, plan);
			if (!result.ok) throw new Error('the browser refused the change');
		} catch (error) {
			let restored = result?.restored !== false;
			if (templateWritten) {
				try { restored = !!await (templateBefore ? templateStore.put(templateBefore) : templateStore.remove()) && restored; }
				catch (_) { restored = false; }
			}
			return Object.assign(refused('storage', restored ? COPY.storage : COPY.notPutBack), { restored });
		}
		return {
			ok: true,
			parts: Object.keys(chosen),
			keyRemoved: result.keyRemoved,
			notUsed: chosen.ai ? unusedAiFields(chosen.ai) : [],
			replaced: {
				...templateUndo,
				local: undoTexts(result.local, 1), session: undoTexts(result.session, 1), keyLost: result.keyRemoved,
				connection: !!plan.connection,
				written: { ...templateUndo.written, local: undoTexts(result.local, 2), session: undoTexts(result.session, 2) },
			},
		};
	}

	async function apply(setup, parts, env) {
		try {
			if (!accepted.has(setup)) return refused('damaged');
			if (!env || !env.localStorage) return refused('storage');
			return await applyParts(setup, Array.isArray(parts) ? parts : [], env);
		} catch (error) {
			return refused('storage');
		}
	}

	/* ---- saving ---- */

	// The person's own AI settings as an organisation document. The key and
	// the person's prompt edits stay out of it.
	function aiPart(held) {
		if (!held || typeof held.baseUrl !== 'string' || !held.baseUrl.trim()) return null;
		const { Ai, aiStyle } = use;
		const models = {};
		if (held.model) models.writing = held.model;
		if (held.visionModel) models.vision = held.visionModel;
		const features = isObject(held.features) ? held.features : {};
		return Object.assign({
			format: aiStyle.ORGANISATION_FORMAT,
			version: aiStyle.ORGANISATION_VERSION,
			id: 'my-ai-service',
			revision: 1,
			service: {
				baseUrl: held.baseUrl.trim(),
				authentication: held.localNoKey === true && Ai.isLoopbackAddress(held.baseUrl) ? 'none' : 'personal-key',
			},
			offeredFeatures: Object.keys(features).filter(id => features[id] === true && Ai.featureById(id)),
		}, Object.keys(models).length ? { models } : {});
	}

	async function collectParts(env) {
		const { localStorage: local, templateStore } = env;
		const keys = use.Wizard.LOCAL_STORAGE_KEYS;
		const document = key => storedObject(local, key);
		const held = document(AI_SETTINGS_KEY) || {};
		const imported = isObject(held.styleDocument) ? held.styleDocument : null;
		const localStyle = document(keys.aiStyle);
		const style = use.aiStyle.styleSourceInForce({ supplied: localStyle, imported }, held.styleChoice) === 'imported' ? imported : localStyle;
		const template = templateStore ? await templateStore.get() : null;
		const parts = present({
			preferences: use.SettingsFile.build(key => local.getItem(key), nowOf(env)).settings,
			report: {
				profile: document(keys.profile),
				reportKit: document(keys.reportKit),
				wordTemplate: template && Object.assign({ name: template.name, data: use.TeamBundle.encodeBase64(template.bytes) }, template.mapping ? { mapping: template.mapping } : {}),
			},
			checks: document(keys.questionPack),
			writingStyle: style,
			ai: aiPart(held),
		});
		const left = PARTS.filter(part => parts[part] && part !== 'preferences' && !checkDocuments(part, parts[part]).ok);
		left.forEach(part => { delete parts[part]; });
		const { name } = document(keys.meta) || {};
		return { ok: true, name: typeof name === 'string' && name !== DEFAULT_NAME ? name : '', parts, left };
	}

	async function collect(env) {
		try {
			return await collectParts(env);
		} catch (error) {
			return refused('storage');
		}
	}

	function fileName(name) {
		const stem = String(name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
		return `${stem || 'my'}-setup.json`;
	}

	async function write(setup, options) {
		try {
			const opts = options || {};
			const name = String(setup.name || '').trim().slice(0, NAME_MAX);
			const parts = use.KeyCheck.withoutKeys(clone(present(setup.parts || {})));
			if (!Object.keys(parts).length) return refused('empty', COPY.nothingToSave);
			for (const part of Object.keys(parts)) {
				const key = use.KeyCheck.inValue(parts[part]);
				if (key) return Object.assign(refused('key', COPY.keyInPart(part, use.KeyCheck.place(key), key.kind)), { part, guess: guessIn(key, `in “${PART_LABELS[part]}”`) });
			}
			const document = Object.assign({ schema: SCHEMA, schemaVersion: SCHEMA_VERSION }, name ? { name } : {}, { saved: nowOf(opts).toISOString(), parts });
			const text = `${JSON.stringify(document, null, '\t')}\n`;
			// The file is read back by the rules it will be opened with.
			const checked = await read(text, opts);
			if (!checked.ok) return checked.part ? refused('invalid', COPY.cannotSave(checked.part), checked.errors) : checked;
			return { ok: true, document, text, fileName: fileName(name) };
		} catch (error) {
			return refused('invalid', COPY.damaged, [String((error && error.message) || error)]);
		}
	}

	return Object.freeze({ COPY, SCHEMA, SCHEMA_VERSION, MAX_BYTES, PARTS, read, readTemplate, summary, apply, collect, write, undoText, connectionPlan, writeStorage });
}));
