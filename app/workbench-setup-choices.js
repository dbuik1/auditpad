/* Auditpad Workbench – what a report setup holds besides the drafted report
   format: the other files someone adds (an accessibility statement, a
   checklist, a style guide, an Auditpad file) and the settings it asks about.
   Pure: no page, no storage beyond the one it is handed, and no interface
   wording.

   A setup here is the state WorkbenchPackWizard edits and saves. Two things
   are kept apart from it, so that changing a file or an answer never has to
   be undone: the files, and `answers`, one { field: value } by setting id.
   `settle()` puts them over the setup a person starts from.

   A setting is { id, scope, fields, applies, known, read, write }:

   - scope: 'device' is kept in this browser and never travels in a signed
     pack; 'pack' travels.
   - fields: { name, type, options }, where type is 'choice', 'flag', 'text',
     'line' for a printed sentence that may be left empty, or 'email'.
   - applies(setup): false where an earlier answer leaves nothing to ask.
   - suggested(setup), where a setting has it: the value an earlier answer
     points to, or null.
   - known(setup, chosen): true where the setup already holds the answer.
   - read(setup) and write(setup, value, reportContent).

   UMD: browser global `WorkbenchSetupChoices`, module in Node. Loads after
   workbench-pack-wizard.js, workbench-pack-import.js, question-bank.js and
   statement-html.js. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-pack-wizard.js'), require('./workbench-pack-import.js'), require('./question-bank.js'), require('./statement-html.js'), require('./workbench-setup-file.js'), require('./workbench-file-kind.js'), require('./workbench-key-check.js'));
	} else {
		root.WorkbenchSetupChoices = factory(root.WorkbenchPackWizard, root.FettlePackImport, root.AuditQuestionBank, root.FettleStatementHTML, root.WorkbenchSetupFile, root.WorkbenchFileKind, root.WorkbenchKeyCheck);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Wizard, Import, Bank, Statement, SetupFile, FileKind, KeyCheck) {
	'use strict';
	if (!Wizard || !Import || !Bank || !Statement || !SetupFile || !FileKind || !KeyCheck) throw new Error('The setup choices are unavailable.');

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);

	// ---- files ----

	// What a file other than a Word document may hold, by its extension.
	const FORMATS = Object.freeze({ json: 'json', html: 'html', htm: 'html', csv: 'csv', tsv: 'tsv', md: 'text', txt: 'text' });
	const formatOf = name => FORMATS[(/\.([a-z]+)$/i.exec(String(name)) || ['', ''])[1].toLowerCase()] || '';
	const TEXT_KINDS = Object.freeze(['statement', 'checklist', 'style-guide']);

	const parsers = {
		statement: (text, format) => Import.parseStatementSource(text, format === 'html' ? 'html' : 'text'),
		checklist: (text, format) => Import.parseChecklistSource(text, ['csv', 'tsv'].includes(format) ? format : 'markdown'),
		'style-guide': text => Import.parseStyleGuideSource(text),
	};
	const holdsSomething = {
		statement: found => !!(found.headings || []).length || Object.keys(found.profileCandidates || {}).length > 0,
		checklist: found => (found.operations || []).length > 0,
		'style-guide': found => Object.keys(found.guidance || {}).length > 0,
	};

	function guess(text, format) {
		if (format === 'csv' || format === 'tsv') return 'checklist';
		if (format === 'html' || /accessibility statement/i.test(text)) return 'statement';
		const style = parsers['style-guide'](text);
		return style.ok && holdsSomething['style-guide'](style) ? 'style-guide' : 'checklist';
	}

	async function readSetup(document, view) {
		const found = FileKind.identifyDocument(document);
		if (found?.kind === 'signedPack') return { error: 'signed' };
		if (['audit', 'scannerExport', 'reviewFeedback'].includes(found?.kind)) return { error: 'audit' };
		const checked = await SetupFile.read(document, { view });
		if (!checked.ok) return checked.code === 'key' ? { error: 'key', where: checked.where, guess: checked.guess } : { error: 'setup' };
		const { name, parts: { report, checks, writingStyle, preferences, ai } } = checked.setup;
		const unusedParts = [...(preferences ? ['preferences'] : []), ...(ai ? ['ai'] : [])];
		if (!report && !checks && !writingStyle) return { error: 'setupParts', unusedParts };
		const parts = Object.fromEntries(Object.entries({ report, checks, writingStyle }).filter(([, value]) => value));
		return { looksLike: 'setup', document: { schema: SetupFile.SCHEMA, schemaVersion: SetupFile.SCHEMA_VERSION, name, parts }, ...(unusedParts.length ? { unusedParts } : {}) };
	}

	async function read(name, bytes, view) {
		if (/\.pdf$/i.test(name) || new TextDecoder().decode(bytes.subarray(0, 1024)).trimStart().startsWith('%PDF-')) return { error: 'pdf' };
		const format = formatOf(name);
		if (!format) return { error: 'type' };
		const text = new TextDecoder().decode(bytes);
		if (!text.trim()) return { error: 'empty' };
		if (format === 'json' || /^\s*(?:\{|\x60{3}json\b)/i.test(text)) {
			const parsed = FileKind.parseJsonText(text);
			if (parsed.ok) return readSetup(parsed.value, view);
			if (format === 'json') return { error: 'setup' };
		}
		const key = KeyCheck.inText(text);
		if (key) return { error: 'key', where: KeyCheck.place(key), guess: key.sure ? null : key };
		return { looksLike: guess(text, format), format, text };
	}

	const textIn = pieces => pieces.map(piece => piece.text).join('').replace(/\s+/g, ' ').trim();
	/* A Word document's text in its own order, marked up the way the parsers
	   read plain text. A checklist kept as a table becomes rows of it. */
	function textOf(outline, kind) {
		const tables = outline.nodes.filter(node => node.kind === 'table');
		if (kind === 'checklist' && tables.length) {
			const cell = nodes => nodes.map(node => (node.pieces ? textIn(node.pieces) : (node.items || []).map(item => textIn(item.pieces)).join(' '))).join(' ').trim();
			return { format: 'tsv', text: tables.flatMap(table => table.rows.map(row => row.map(cell).join('\t'))).join('\n') };
		}
		const lines = outline.nodes.flatMap(node => {
			if (node.kind === 'heading') return [`${'#'.repeat(Math.min(6, Math.max(1, node.level || 1)))} ${textIn(node.pieces)}`, ''];
			if (node.kind === 'list') return node.items.map(item => `- ${textIn(item.pieces)}`).concat('');
			return node.pieces ? [textIn(node.pieces), ''] : [];
		});
		return { format: 'text', text: lines.join('\n') };
	}

	function templateContact(outline) {
		const { text } = textOf(outline, 'statement');
		const addresses = new Set(text.toLowerCase().match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g) || []);
		return addresses.size === 1 ? addresses.values().next().value : '';
	}

	/* What a file gives a setup, as WorkbenchPackWizard.fromImport takes it;
	   { ok: false } where nothing of its kind is found in it. */
	function parsed(file) {
		const source = file.outline ? textOf(file.outline, file.kind) : file;
		const found = source.text.trim() ? parsers[file.kind](source.text, source.format) : { ok: false };
		return found.ok && holdsSomething[file.kind](found) ? found : { ok: false };
	}

	// An Auditpad file sets more than one thing, and a file of one kind is meant
	// to have the last word on it.
	const ORDER = Object.freeze(['setup', 'statement', 'checklist', 'style-guide']);

	function importSetup(document, start, reportContent) {
		const { report = {}, checks, writingStyle } = document.parts;
		let state = Object.assign({}, start, { name: start.name || document.name });
		for (const [kind, value] of [['reportKit', report.reportKit], ['profile', report.profile], ['questionPack', checks], ['aiStyle', writingStyle]]) {
			if (!value) continue;
			const merged = Wizard.fromImport({ ok: true, kind, document: value }, state, reportContent);
			if (!merged.ok) return merged;
			state = merged.state;
		}
		if (report.wordTemplate) return Wizard.withWordTemplate(state, report.wordTemplate);
		return { ok: true, state };
	}

	/* The setup someone starts from with their files over it: { setup,
	   warnings, failed }, with `failed` the ids of files nothing was read
	   from. */
	function withFiles(start, files, reportContent) {
		let setup = start;
		const warnings = [];
		const failed = [];
		ORDER.flatMap(kind => files.filter(file => !file.error && file.kind === kind)).forEach(file => {
			const found = file.kind === 'setup' ? null : parsed(file);
			const merged = found ? (found.ok ? Wizard.fromImport(found, setup, reportContent) : found) : importSetup(file.document, setup, reportContent);
			if (!merged.ok) { failed.push(file.id); return; }
			setup = merged.state;
			[...(merged.warnings || []), ...(found?.warnings || [])].forEach(text => warnings.push({ file: file.id, text }));
		});
		return { setup, warnings, failed };
	}

	// ---- settings ----

	const NO_STATEMENT = 'none';
	const PRESETS = Object.freeze(Statement.STATEMENT_PRESETS.map(preset => preset.id).filter(id => id !== 'custom'));
	const DEFAULT_PRESET = 'uk-psbar-gb';
	const REQUIRED_BY_LAW = Object.freeze(['uk-psbar-gb', 'uk-psbar-ni', 'eu-wad']);
	const CONTACT = Object.freeze({
		neutral: Bank.NEUTRAL_CONTACT_METHOD_POLICY,
		'one-required': Object.assign({}, Bank.DEFAULT_CONTACT_METHOD_POLICY, { minimumMethods: 1, recommendedMethods: 1 }),
		'two-recommended': Bank.DEFAULT_CONTACT_METHOD_POLICY,
	});
	const PARTS = Object.freeze(['executiveSummary', 'scope', 'methodology', 'sample', 'conformance', 'automated', 'detailedFindings', 'severityScale', 'followUp', 'statementInputs', 'additionalChecks', 'reviewAppendix']);
	const GROUPINGS = Object.freeze(['areas', 'wcag-principle', 'wcag-criterion', 'severity']);

	const choice = (name, options) => Object.freeze({ name, type: 'choice', options: Object.freeze(options) });
	const field = (name, type) => Object.freeze({ name, type });
	const setValues = (setup, values) => Object.entries(values).reduce((next, [key, value]) => {
		const done = Wizard.withStructuredProfileValue(next, key, value);
		return done.ok ? done.state : next;
	}, setup);

	const presetOf = setup => {
		const chosen = isObject(setup.profile.statementTemplate) && setup.profile.statementTemplate.preset;
		if (chosen) return chosen;
		return setup.profile.accessibilityStatementRequired === false ? NO_STATEMENT : DEFAULT_PRESET;
	};
	const hasStatement = setup => presetOf(setup) !== NO_STATEMENT;
	const policyOf = setup => {
		const policy = setup.profile.alternativeFormatContactPolicy || Bank.DEFAULT_CONTACT_METHOD_POLICY;
		if (!policy.minimumMethods) return 'neutral';
		return policy.recommendedMethods > policy.minimumMethods ? 'two-recommended' : 'one-required';
	};

	/* Whether the report format in force prints Auditpad's own parts, so they can
	   be chosen one by one. */
	const ownKit = setup => setup.reportKit && setup.reportKit.own;
	const isModular = setup => {
		const kit = ownKit(setup);
		return kit ? kit.schemaVersion === 3 : setup.reportKit.id === Bank.DEFAULT_REPORT_KIT_ID;
	};
	function formatOfKit(setup, reportContent) {
		const kit = ownKit(setup);
		const include = Object.assign({}, reportContent.DEFAULT_V3_SECTIONS.include, kit && kit.sections && kit.sections.include);
		return {
			include: Object.fromEntries(PARTS.map(part => [part, include[part] === true])),
			grouping: (kit && kit.sections && kit.sections.grouping) || GROUPINGS[0],
			severity: kit ? !!(kit.contract && kit.contract.severity) : true,
		};
	}
	// Settings an imported format holds beyond the ones asked about stay as
	// they were; a format with nothing changed is the shipped one.
	const inFettleFormat = setup => Object.assign({}, setup, { reportKit: { id: Bank.DEFAULT_REPORT_KIT_ID, own: null } });
	function withFormat(setup, patch, reportContent) {
		const next = Object.assign(formatOfKit(setup, reportContent), patch);
		const kit = ownKit(setup);
		const built = reportContent.buildModularReportKit({
			id: kit ? kit.id : 'own-report', label: kit ? kit.label : setup.name || 'Own report format',
			include: next.include, grouping: next.grouping, printSeverity: next.severity,
		});
		const full = reportContent.buildModularReportKit({ id: built.id, label: built.label }).contract;
		const contractOf = document => Object.assign({}, document.contract, { severity: next.severity ? document.contract.severity || full.severity : undefined });
		const made = kit ? Object.assign({}, kit, { contract: JSON.parse(JSON.stringify(contractOf(kit))), sections: Object.assign({}, kit.sections, built.sections) }) : built;
		const shipped = inFettleFormat(setup);
		const extra = made.template || Object.keys(made.sections).some(key => key !== 'include' && key !== 'grouping') || !same(made.contract, full);
		if (!extra && same(next, formatOfKit(shipped, reportContent))) return shipped;
		const done = Wizard.withOwnReportKit(setup, made, reportContent);
		return done.ok ? done.state : setup;
	}

	const device = (id, fields, keys, stored) => Object.freeze({
		id, scope: 'device', fields,
		applies: () => true,
		known: (setup, chosen) => chosen.includes(stored || id),
		read: setup => Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, Object.assign(Wizard.defaultWorkflow(), setup.workflow)[key]])),
		write: (setup, value) => Wizard.withWorkflow(setup, Object.fromEntries(Object.entries(keys).filter(([name]) => name in value).map(([name, key]) => [key, value[name]]))),
	});

	const reportDate = (id, date, show, required) => Object.freeze({
		id, scope: 'pack', keepExplicit: true, fields: [choice('show', Bank.REPORT_DATE_OPTIONS[date]), field('required', 'flag')],
		applies: () => true,
		known: setup => !!(setup.profile.reportDates || {})[date],
		read: setup => Object.assign({ show, required }, (setup.profile.reportDates || {})[date]),
		write: (setup, value) => setValues(setup, { reportDates: Object.assign({}, setup.profile.reportDates, { [date]: value }) }),
	});

	// The statement's own layout choices keep only what differs from Auditpad's
	// defaults, so a setup that changes nothing stores nothing.
	const DEFAULT_LAYOUT = Object.freeze({ after: 'nonCompliance', show: 'yes', burden: 'say', scope: 'say' });
	const templateOf = setup => (isObject(setup.profile.statementTemplate) ? setup.profile.statementTemplate : {});
	const peopleContentOf = setup => templateOf(setup).contentPeopleAdd || {};
	const filledOnly = value => Object.fromEntries(Object.entries(value).filter(([, held]) => held !== undefined && !(isObject(held) && !Object.keys(held).length)));
	function withTemplate(setup, patch) {
		const next = filledOnly(Object.assign({}, templateOf(setup), patch));
		return setValues(setup, { statementTemplate: Object.keys(next).length ? next : null });
	}
	const changed = (value, usual) => (value === usual ? undefined : value);

	const SETTINGS = Object.freeze([
		Object.freeze({
			id: 'statement', scope: 'pack', fields: [choice('preset', PRESETS.concat(NO_STATEMENT))],
			applies: () => true,
			known: setup => isObject(setup.profile.statementTemplate) || typeof setup.profile.accessibilityStatementRequired === 'boolean',
			read: setup => ({ preset: presetOf(setup) }),
			write(setup, { preset }) {
				if (preset === NO_STATEMENT) return setValues(setup, { accessibilityStatementRequired: false, statementTemplate: null });
				const byLaw = REQUIRED_BY_LAW.includes(preset);
				return setValues(setup, Object.assign({
					accessibilityStatementRequired: byLaw,
					statementTemplate: Object.assign({ subjectTerm: 'website' }, setup.profile.statementTemplate, { preset }),
				}, byLaw && !setup.profile.accessibilityStatementReviewMonths ? { accessibilityStatementReviewMonths: 12 } : {}));
			},
		}),
		Object.freeze({
			id: 'organisation', scope: 'pack', fields: [field('name', 'text'), field('email', 'email')],
			applies: hasStatement,
			known: setup => !!(setup.profile.statementOrganisationName || setup.profile.statementEmail),
			read: setup => ({ name: setup.profile.statementOrganisationName || '', email: setup.profile.statementEmail || '' }),
			write: (setup, value) => setValues(setup, { statementOrganisationName: value.name || null, statementEmail: value.email || null }),
		}),
		// These three stand as they are unless someone changes them, so none is
		// left as a question to answer.
		Object.freeze({
			id: 'criteria', scope: 'pack', fields: [choice('form', ['named', 'short'])],
			applies: hasStatement,
			known: () => true,
			read: setup => ({ form: templateOf(setup).criterionForm || 'named' }),
			write: (setup, { form }) => withTemplate(setup, { criterionForm: changed(form, 'named') }),
		}),
		Object.freeze({
			id: 'peopleContent', scope: 'pack', fields: Bank.contentKinds.map(kind => field(kind.id, 'line')),
			applies: hasStatement,
			known: () => true,
			read: setup => Object.fromEntries(Bank.contentKinds.map(kind => [kind.id, Object.assign({ [kind.id]: kind.line }, peopleContentOf(setup).wording)[kind.id]])),
			write: (setup, value) => withTemplate(setup, {
				contentPeopleAdd: filledOnly(Object.assign({}, peopleContentOf(setup), {
					wording: filledOnly(Object.fromEntries(Bank.contentKinds.map(kind => [kind.id, changed(value[kind.id], kind.line)]))),
				})),
			}),
		}),
		Object.freeze({
			id: 'outline', scope: 'pack',
			fields: [choice('after', Statement.PEOPLE_CONTENT_PLACES), choice('show', ['yes', 'no']), choice('burden', ['say', 'omit']), choice('scope', ['say', 'omit'])],
			applies: hasStatement,
			known: () => true,
			read(setup) {
				const people = peopleContentOf(setup);
				const none = templateOf(setup).whenNone || {};
				return {
					after: people.after || DEFAULT_LAYOUT.after, show: people.show === false ? 'no' : 'yes',
					burden: none.disproportionateBurden || DEFAULT_LAYOUT.burden, scope: none.outOfScope || DEFAULT_LAYOUT.scope,
				};
			},
			write: (setup, value) => withTemplate(setup, {
				contentPeopleAdd: filledOnly(Object.assign({}, peopleContentOf(setup), {
					after: changed(value.after, DEFAULT_LAYOUT.after), show: value.show === 'no' ? false : undefined,
				})),
				whenNone: filledOnly({ disproportionateBurden: changed(value.burden, DEFAULT_LAYOUT.burden), outOfScope: changed(value.scope, DEFAULT_LAYOUT.scope) }),
			}),
		}),
		Object.freeze({
			id: 'contact', scope: 'pack', fields: [choice('policy', Object.keys(CONTACT))],
			applies: () => true,
			suggested: setup => (['voluntary', NO_STATEMENT].includes(presetOf(setup)) ? { policy: 'neutral' } : null),
			known: setup => isObject(setup.profile.alternativeFormatContactPolicy),
			read: setup => ({ policy: policyOf(setup) }),
			write: (setup, { policy }) => setValues(setup, { alternativeFormatContactPolicy: CONTACT[policy] }),
		}),
		Object.freeze({
			id: 'parts', scope: 'pack', fields: PARTS.map(part => field(part, 'flag')),
			applies: isModular,
			known: setup => !!ownKit(setup),
			read: (setup, reportContent) => formatOfKit(setup, reportContent).include,
			write: (setup, value, reportContent) => withFormat(setup, { include: Object.assign(formatOfKit(setup, reportContent).include, value) }, reportContent),
		}),
		Object.freeze({
			id: 'grouping', scope: 'pack', fields: [choice('by', GROUPINGS), field('severity', 'flag')],
			applies: isModular,
			known: setup => !!ownKit(setup),
			read: (setup, reportContent) => { const format = formatOfKit(setup, reportContent); return { by: format.grouping, severity: format.severity }; },
			write: (setup, value, reportContent) => withFormat(setup, { grouping: value.by, severity: value.severity }, reportContent),
		}),
		reportDate('testingDates', 'testing', 'month', true),
		reportDate('issueDate', 'issued', 'month', false),
		reportDate('fixDates', 'fixes', 'words', false),
		device('version', [choice('style', ['date', 'number', 'draft', 'none'])], { style: 'reportVersionStyle' }),
		device('followUp', [choice('use', ['yes', 'no', 'none'])], { use: 'followupStructured', kept: 'followup' }),
		device('textStyle', [choice('style', ['prose', 'structured'])], { style: 'defaultReportTextStyle' }),
		device('target', [choice('target', ['website', 'application'])], { target: 'defaultAuditTarget' }),
		device('workspace', [choice('preset', ['barebones', 'balanced', 'full']), field('tips', 'flag')], { preset: 'workspacePreset', tips: 'tipsShow' }),
		device('testers', [field('name', 'text'), field('department', 'text'), field('second', 'flag'), field('sameDepartment', 'flag')],
			{ name: 'testerName', department: 'testerDepartment', second: 'secondTesterEnabled', sameDepartment: 'secondTesterSameDepartment' }),
	].map(setting => (setting.id !== 'followUp' ? setting : Object.freeze(Object.assign({}, setting, {
		read: setup => { const { use, kept } = setting.read(setup); return { use: !kept ? 'none' : use ? 'yes' : 'no' }; },
		write: (setup, { use }) => setting.write(setup, use === 'none' ? { kept: false } : { use: use === 'yes', kept: true }),
	})))));

	function readStored(storage, key) {
		let raw = null;
		try { raw = storage.getItem(key); } catch (_) { return null; }
		try { return JSON.parse(raw); } catch (_) { return raw; }
	}
	/* The ids of the device settings this browser already holds a choice for. */
	function chosenIn(storage) {
		const stored = key => readStored(storage, key);
		const defaults = stored('a11yUserDefaults');
		const components = stored('a11yLinearWorkspaceSettings');
		const given = key => isObject(defaults) && defaults[key] !== undefined && defaults[key] !== '';
		return [
			['version', stored('a11yReportVersionStyle') !== null],
			['workspace', stored('a11yLinearWorkspacePreset') !== null],
			['followUp', isObject(components) && (typeof components.followupStructured === 'boolean' || typeof components.followup === 'boolean')],
			['textStyle', given('defaultReportTextStyle')],
			['target', given('defaultAuditTarget')],
			['testers', given('testerName')],
		].filter(([, held]) => held).map(([id]) => id);
	}

	/* What a drafted format shows about how its people work: a report that
	   prints no version needs none, and one with no follow-up part has no
	   use for follow-up actions. */
	function shownBy(structure) {
		if (!structure) return {};
		let version = false;
		let followUp = false;
		(function look(value) {
			if (typeof value === 'string') { if (value.includes('{audit.version}')) version = true; return; }
			if (!value || typeof value !== 'object') return;
			if (value.block === 'document-control') version = true;
			if (value.block === 'follow-up') followUp = true;
			Object.values(value).forEach(look);
		}(structure));
		return Object.assign({ followUp: { use: followUp ? 'yes' : 'none' } }, version ? {} : { version: { style: 'none' } });
	}

	const trimmed = value => String(value || '').replace(/\s+/g, ' ').trim();
	/* An answer with only what its setting takes: { value } or { error },
	   the name of the field that needs another answer. */
	function checkAnswer(id, answer, fields = SETTINGS.find(setting => setting.id === id).fields) {
		const value = {};
		for (const { name, type, options } of fields) {
			if (type === 'flag') value[name] = answer[name] === true;
			else if (type === 'choice') {
				if (!options.includes(answer[name])) return { error: name };
				value[name] = answer[name];
			} else if (type === 'line') {
				value[name] = trimmed(answer[name]).slice(0, 400);
				if (/[<>]/.test(value[name])) return { error: name };
			} else {
				value[name] = trimmed(answer[name]).slice(0, 120);
				if (type === 'email' && value[name] && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value[name])) return { error: name };
			}
		}
		// Findings can't be grouped by a severity the report leaves out.
		if (id === 'grouping' && value.by === 'severity') value.severity = true;
		if (value.show === 'none') value.required = false;
		return { value };
	}

	/* Put the answers over a setup. `context` is { answers, origin, chosen,
	   structure, reportContent }: origin is 'new', 'saved' for a setup kept in
	   this browser or 'pack' for the next revision of a signed pack; `chosen`
	   is chosenIn()'s; `structure` is the drafted format's, if one was.
	   Returns { setup, settings }, each setting { id, scope, fields, value,
	   state }: 'answered', 'known' for one the setup already held, or 'open'.
	   An open setting's value is the one shown for the person to check, and
	   it is in the setup too, so the list they finish from is what they get. */
	function settle(start, context) {
		const { answers, origin, reportContent } = context;
		const shown = shownBy(context.structure);
		let setup = start;
		const settings = [];
		SETTINGS.forEach(setting => {
			if (origin === 'pack' && setting.scope === 'device') return;
			if (context.structure && (setting.id === 'parts' || setting.id === 'grouping')) return;
			if (!setting.applies(setup)) return;
			const fields = setting.id === 'testers' && context.withTeam === false ? setting.fields.filter(field => field.type !== 'flag') : setting.fields;
			const given = answers[setting.id] && checkAnswer(setting.id, answers[setting.id], fields).value;
			const known = origin === 'saved' || setting.known(start, context.chosen || []);
			const current = setting.read(setup, reportContent);
			const value = given ? Object.assign({}, current, given) : (!known && (shown[setting.id] || (setting.suggested && setting.suggested(setup)))) || current;
			if (!same(value, current) || (given && (setting.keepExplicit || setting.id === 'statement'))) setup = setting.write(setup, value, reportContent);
			settings.push({ id: setting.id, scope: setting.scope, fields, value, state: given ? 'answered' : known ? 'known' : 'open' });
		});
		return { setup, settings };
	}

	return Object.freeze({
		TEXT_KINDS, NO_STATEMENT, PARTS,
		formatOf, read, readSetup, parsed, withFiles, inFettleFormat, templateContact,
		chosenIn, checkAnswer, settle,
	});
}));
