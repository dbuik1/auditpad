/* Auditpad Workbench – the state of a report setup: the files someone has
   added, their answers and their heading changes, and the report format those
   make. Pure: no page, no storage and no interface wording.

   A state is plain data that IndexedDB can hold:

     { step, files, answers, split, headings, suggestions, settings, own, current }

   - files: { id, name, kind, looksLike, outline, bytes } for a Word file,
     { id, name, kind, looksLike, format, text } for a text file,
     { id, name, kind: 'setup', looksLike, document } for an Auditpad file,
     { id, name, kind: 'recording', looksLike, stills, passages, speakers }
     for a video of an audit or its transcript, or { id, name, error } for
     one that could not be read. `looksLike` is what the file was taken for
     and `kind` what the person says it is. A report format is drafted from
     the templates and filled-in reports alone; a recording only helps a
     model suggest answers.
   - answers: one entry per question, as FettleReportDraft.build takes them.
     One an AI model gave, until the person picks for themselves, has
     `by: 'ai'` as well.
   - split: the keys of questions being answered one item at a time.
   - headings: the person's own wording of a heading, by the drafted headings
     that lead to it. Answering a question redraws the draft and moves its
     parts, so a position would not keep an edit on its heading.
   - suggestions: what a model suggested, { choice, sure, moment } by the id
     of the question as it was asked, `moment` being the { name, at } of a
     recording that settled it, or null. They belong to the files they were made from,
     so a change of files drops them and the answers they gave.

   - settings: the person's answers to WorkbenchSetupChoices' settings.
   - own: true once they chose to go on without a document to draft from,
     or 'fettle' where they chose Auditpad's own format.

   Every function returns a new state and leaves the one it was given alone.

   UMD: browser global `WorkbenchReportSetup`, module in Node. Loads after
   report-structure.js, report-known-words.js and report-draft.js. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./report-draft.js'), require('./report-known-words.js'), require('./report-structure.js'));
	} else {
		root.WorkbenchReportSetup = factory(root.FettleReportDraft, root.FettleKnownWords, root.FettleReportStructure);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Drafting, words, structures) {
	'use strict';
	if (!Drafting || !words || !structures) throw new Error('The report draft is unavailable.');

	const STEPS = Object.freeze(['upload', 'check', 'finish']);
	const DRAFTED = Object.freeze(['template', 'report']);
	const KINDS = Object.freeze(DRAFTED.concat('statement', 'checklist', 'style-guide', 'setup', 'recording'));
	const TEXT_KINDS = Object.freeze(['statement', 'checklist', 'style-guide']);
	const VERSION = 1;
	const SHIPPED_STEM = 'report-format';

	const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const literal = text => String(text).replace(/\{/g, '{{').replace(/\}/g, '}}');
	const unescaped = text => String(text).replace(/\{\{/g, '{').replace(/\}\}/g, '}');
	const holdsValue = text => /\{/.test(String(text).replace(/\{\{/g, ''));

	const create = () => ({ step: 'upload', files: [], answers: {}, split: [], headings: {}, suggestions: {}, settings: {}, own: false, current: null });
	const withStep = (state, step) => (STEPS.includes(step) ? Object.assign({}, state, { step }) : state);
	const withCurrent = (state, id) => Object.assign({}, state, { current: id || null });

	// ---- files ----

	// Other files to draft from, without what a model made of the last ones.
	function withFiles(state, files) {
		const mine = answer => answer.by !== 'ai';
		const answers = {};
		Object.entries(state.answers).forEach(([key, answer]) => {
			if (!answer.items) { if (mine(answer)) answers[key] = answer; return; }
			const items = Object.fromEntries(Object.entries(answer.items).filter(([, given]) => mine(given)));
			if (Object.keys(items).length) answers[key] = { items };
		});
		return Object.assign({}, state, { files, answers, suggestions: {} });
	}

	/* `read` is { outline, bytes }, what WorkbenchSetupChoices.read gives, or
	   { error }, with `where` a key was found. */
	function withFile(state, name, read) {
		const id = `file-${1 + state.files.reduce((most, file) => Math.max(most, Number(/\d+$/.exec(file.id)[0])), 0)}`;
		const details = { ...(read.unusedParts ? { unusedParts: read.unusedParts } : {}), ...(read.where ? { where: read.where } : {}) };
		if (!read.outline && !read.looksLike) return Object.assign({}, state, { files: state.files.concat({ id, name, error: read.error || 'unreadable', ...details }) });
		const looksLike = read.outline ? Drafting.recognise(name, read.outline) : read.looksLike;
		const held = read.outline ? { outline: read.outline, bytes: read.bytes || null } : read.document ? { document: read.document } : read.stills ? { stills: read.stills, passages: read.passages, speakers: read.speakers } : { format: read.format, text: read.text };
		return withFiles(state, state.files.concat(Object.assign({ id, name, kind: looksLike, looksLike }, held, details)));
	}
	// The kinds a person can choose between for a file.
	const kindsFor = file => (file.document || file.stills ? [] : file.outline ? DRAFTED.concat(TEXT_KINDS) : TEXT_KINDS);
	const withoutFile = (state, id) => {
		const files = state.files.filter(file => file.id !== id);
		return state.files.some(file => file.id === id && file.error) ? Object.assign({}, state, { files }) : withFiles(state, files);
	};
	const withKind = (state, id, kind) => withFiles(state,
		state.files.map(file => (file.id === id && !file.error && kindsFor(file).includes(kind) ? Object.assign({}, file, { kind }) : file)));
	const readable = state => state.files.filter(file => !file.error);
	const used = state => readable(state).filter(file => DRAFTED.includes(file.kind));
	const canDraft = state => used(state).length > 0;
	const awaitingFile = file => file.error === 'redrop' || (!!file.error && KINDS.includes(file.kind));
	const needsFileAgain = state => state.files.some(awaitingFile);
	const recordings = state => readable(state).filter(file => file.stills);
	// A picture someone took out is gone from the setup, not only from what is sent.
	const withoutStill = (state, id, at) => Object.assign({}, state, {
		files: state.files.map(file => (file.id === id && file.stills ? Object.assign({}, file, { stills: file.stills.filter(still => still.at !== at) }) : file)),
	});
	// The files a setup takes settings, wording or checks from.
	const others = state => readable(state).filter(file => !DRAFTED.includes(file.kind) && !file.stills);
	const canCheck = state => !needsFileAgain(state) && (readable(state).some(file => !file.stills) || !!state.own);
	const withOwn = (state, own) => Object.assign({}, state, { own: own === 'fettle' ? own : !!own });
	// The Word file reports are made in: the first template added.
	const wordTemplate = state => used(state).find(file => file.kind === 'template' && file.bytes) || null;

	// ---- settings ----

	// A null answer leaves the setting as the setup has it.
	function withSetting(state, id, answer) {
		const settings = Object.assign({}, state.settings);
		if (answer) settings[id] = answer;
		else delete settings[id];
		return Object.assign({}, state, { settings });
	}

	// ---- answers ----

	const entryId = (key, item) => (item === undefined ? key : `${key}\n${item}`);

	/* `entry` is one of `questions()`. A null answer opens it again. */
	function withAnswer(state, entry, answer) {
		const answers = Object.assign({}, state.answers);
		if (entry.item === undefined) {
			if (answer) answers[entry.key] = answer;
			else delete answers[entry.key];
		} else {
			const items = Object.assign({}, answers[entry.key] && answers[entry.key].items);
			if (answer) items[entry.item] = answer;
			else delete items[entry.item];
			if (Object.keys(items).length) answers[entry.key] = { items };
			else delete answers[entry.key];
		}
		return Object.assign({}, state, { answers });
	}

	/* Answer a question's items one at a time. An answer already given to
	   them all is carried to each. */
	function withSplit(state, question) {
		if (state.split.includes(question.key)) return state;
		const given = state.answers[question.key];
		const answers = Object.assign({}, state.answers);
		if (given && !given.items) answers[question.key] = { items: Object.fromEntries(question.items.map(item => [item.id, given])) };
		const suggestions = Object.assign({}, state.suggestions);
		if (has(suggestions, question.key)) question.items.forEach(item => { suggestions[entryId(question.key, item.id)] = suggestions[question.key]; });
		return Object.assign({}, state, { split: state.split.concat(question.key), answers, suggestions, current: entryId(question.key, question.items[0].id) });
	}
	function withoutSplit(state, key) {
		const answers = Object.assign({}, state.answers);
		delete answers[key];
		return Object.assign({}, state, { split: state.split.filter(entry => entry !== key), answers, current: key });
	}

	/* The draft's questions as they are asked: one entry each, or one per
	   item where they are answered separately. An answer that did not reach
	   every place it was given for leaves its question open. */
	function questionsOf(state, questions) {
		return questions.flatMap(question => {
			const given = state.answers[question.key];
			const shared = { key: question.key, reason: question.reason, choices: question.choices, also: question.also };
			// A suggestion kept from an earlier draft can be one its question no
			// longer takes.
			const suggested = (id, { choices, also }) => (has(state.suggestions, id) && choices.concat(also).includes(state.suggestions[id].choice) ? state.suggestions[id] : null);
			if (question.items.length < 2 || !state.split.includes(question.key)) {
				const answer = given && !given.items && question.items.every(item => item.settled) ? given : null;
				return [Object.assign({ id: entryId(question.key), items: question.items, answer, suggestion: suggested(entryId(question.key), question) }, shared)];
			}
			return question.items.map(item => Object.assign({}, shared, {
				id: entryId(question.key, item.id), item: item.id, items: [item], answer: (given && given.items && item.settled && given.items[item.id]) || null,
				suggestion: suggested(entryId(question.key, item.id), item),
				reason: item.reason, choices: item.choices, also: item.also,
			}));
		});
	}
	// The next one with no answer after `id`, going round to the start.
	function nextOpen(questions, id) {
		const from = questions.findIndex(question => question.id === id);
		return questions.slice(from + 1).concat(questions.slice(0, from + 1)).find(question => !question.answer && question.id !== id) || null;
	}

	// ---- the draft ----

	/* Every heading in a structure: { path, key, at, heading, fixed }, with
	   `key` naming it by the headings that lead to it. */
	function headingsIn(structure) {
		const out = [];
		(function walk(parts, path, at) {
			const seen = {};
			parts.forEach((part, index) => {
				const here = `${path}[${index}]`;
				const next = part.kind === 'section' ? at.concat(part.heading) : at;
				if (part.kind === 'section') {
					const name = next.join('\n');
					seen[name] = (seen[name] || 0) + 1;
					out.push({ path: here, key: seen[name] > 1 ? `${name}\n(${seen[name]})` : name, at: next, heading: unescaped(part.heading), fixed: !holdsValue(part.heading) });
				}
				if (part.parts) walk(part.parts, `${here}.parts`, next);
			});
		}(structure.parts, 'parts', []));
		return out;
	}
	const withHeading = (state, key, text) => {
		const headings = Object.assign({}, state.headings);
		const clean = String(text || '').replace(/\s+/g, ' ').trim();
		if (clean) headings[key] = clean;
		else delete headings[key];
		return Object.assign({}, state, { headings });
	};
	const partAt = (structure, path) => path.split('.').reduce((at, step) => { const [, name, index] = /^(\w+)\[(\d+)\]$/.exec(step); return at[name][Number(index)]; }, structure);

	// The part a question is about, where the draft prints nothing for it:
	// the deepest section its place in the document leads to.
	function nearest(headings, at) {
		const wanted = at.map(words.plain);
		let best = null;
		headings.forEach(entry => {
			const here = entry.at.map(text => words.plain(unescaped(text)));
			if (here.length <= wanted.length && here.every((text, index) => text === wanted[index]) && (!best || here.length > best.at.length)) best = entry;
		});
		return best ? best.path : null;
	}

	function idFor(label) {
		const stem = words.plain(label).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
		return `own-${stem || SHIPPED_STEM}`;
	}

	/* What the state makes: { document, structure, headings, questions, notes }.
	   `document` is the version 4 report format document, null with
	   `structure` where the files give no parts for one; each question
	   carries `paths`, the parts of the structure it is about, and `sources`,
	   { templates, reports }, how many files of each kind its places were
	   read from. `options` is
	   { contract, label }; the label stands only where no template names the
	   format, since a filled-in report's file name may name a client. */
	function draft(state, options) {
		const readings = used(state).map(file => ({ id: file.id, name: file.name, kind: file.kind, outline: file.outline }));
		const made = Drafting.build(readings, state.answers, { contract: options.contract });
		const drafted = headingsIn(made.structure);
		drafted.forEach(entry => {
			if (!entry.fixed || !has(state.headings, entry.key)) return;
			entry.heading = state.headings[entry.key];
			partAt(made.structure, entry.path).heading = literal(entry.heading);
		});
		const template = used(state).find(file => file.kind === 'template');
		const label = (template && template.name.replace(/\.[a-z]+$/i, '').trim()) || options.label;
		const kinds = new Map(readings.map(reading => [reading.id, reading.kind]));
		const questions = questionsOf(state, made.questions).map(question => {
			const about = ask => ask.question === question.key && (question.item === undefined || ask.item === question.item);
			const own = made.parts.filter(part => about(part) || part.asks.some(about)).map(part => part.path);
			const near = own.length ? [] : question.items.map(item => nearest(drafted, item.at)).filter(Boolean).slice(0, 1);
			const read = [...new Set(question.items.flatMap(item => item.from || []))].map(id => kinds.get(id));
			const sources = { templates: read.filter(kind => kind === 'template').length, reports: read.filter(kind => kind === 'report').length };
			return Object.assign(question, { paths: own.length ? own : near, sources });
		});
		// A template with no headings gives its look and its fields, and no
		// parts, and a report format needs at least one.
		if (!made.structure.parts.length) return { document: null, structure: null, headings: [], questions, notes: made.notes };
		return {
			document: {
				schema: 'fettle-report-kit-document',
				schemaVersion: 4,
				id: idFor(label),
				label,
				contract: options.contract,
				layout: { schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area' },
				structure: made.structure,
			},
			structure: made.structure,
			headings: drafted,
			questions,
			notes: made.notes,
		};
	}

	// ---- what a model suggested ----

	/* A model may be told about these files only as client material unless each
	   is a blank template that names no client, whatever type the person gave
	   it, and no recording comes with them. The rest are
	   FettleReportDraft.namesIn's, with the people a recording names. */
	function privacy(state) {
		const files = used(state);
		const heard = recordings(state);
		const { terms, clientNamed, mentions, couldName } = Drafting.namesIn(files.map(file => ({ id: file.id, name: file.name, kind: file.kind, outline: file.outline })), heard.flatMap(file => file.passages.map(passage => passage.text)));
		const people = heard.flatMap(file => file.speakers).flatMap(name => [name].concat(name.split(' '))).filter(name => name.length > 2 && couldName(name));
		people.forEach(term => { if (!terms.some(entry => entry.term === term)) terms.push({ term, category: 'person' }); });
		return { terms, mentions, couldName, clientMaterial: clientNamed || heard.length > 0 || !files.every(blank) };
	}
	const blank = file => file.kind === 'template' && file.looksLike === 'template' && Drafting.isBlank(file.outline);

	// Answers a person gives themselves, however sure the model is: these
	// drop part of their report or change its names.
	const ASKED = Object.freeze(['leave-out', 'own-names', 'fettle-names', 'copies']);
	/* Whether a suggestion the model is sure of may stand as the answer. Words
	   read from a filled-in report may be a client's, so keeping those waits
	   for the person too. */
	function mayStand(state, question, choice) {
		if (ASKED.includes(choice)) return false;
		if (choice !== 'fixed') return true;
		const blanks = used(state).filter(blank).map(file => file.id);
		return blanks.length > 0 && question.items.every(item => item.from.every(id => blanks.includes(id)));
	}

	/* Take in `suggestions`, each { id, choice, sure, moment } for one of `questions`.
	   One that does not fit its question, or makes no valid format, is
	   dropped. An answer already given stays. Returns { state, kept, answered }. */
	function withSuggestions(state, questions, suggestions, options) {
		let next = state;
		let kept = 0;
		let answered = 0;
		suggestions.forEach(({ id, choice, sure, moment }) => {
			const question = questions.find(entry => entry.id === id);
			if (!question || question.answer || choice === 'text' || !question.choices.concat(question.also).includes(choice)) return;
			const tried = withAnswer(next, question, { choice, by: 'ai' });
			try {
				structures.validateStructure(draft(tried, options).structure, 'structure', { contract: options.contract });
			} catch (_) { return; }
			const stands = sure && mayStand(state, question, choice);
			next = Object.assign({}, stands ? tried : next, { suggestions: Object.assign({}, next.suggestions, { [id]: { choice, sure: !!sure, moment: moment || null } }) });
			kept += 1;
			if (stands) answered += 1;
		});
		return { state: next, kept, answered };
	}

	// ---- the Word template ----

	// The template field (report-template-check.js) that prints each value.
	const FIELD_FOR = Object.freeze({
		'project.title': 'project_title', 'project.address': 'project_url', 'tester.names': 'tester_name', 'tester.departments': 'tester_department',
		'audit.issued': 'publication_date', 'audit.month': 'report_month', 'contact.line': 'contact_line',
		'audit.version': 'report_version',
	});
	const given = (state, key) => {
		const choice = state.answers[key] && state.answers[key].choice;
		return (choice && choice.startsWith('value:') && FIELD_FOR[choice.slice(6)]) || '';
	};
	/* The field a gap on the cover prints, '' for one that stays blank. A
	   client's name has no value in a report, so it never falls to a field
	   of the same name that means the auditor's own organisation. */
	function fieldFor(state, name) {
		if (words.isClient(name)) return given(state, 'gap:client');
		if (words.isDate(name)) return /\b(?:start|end)\b/i.test(name) ? '' : given(state, 'gap:date') || given(state, 'gap:dates') || FIELD_FOR['audit.issued'];
		const value = words.valuesFor(name).find(id => has(FIELD_FOR, id));
		return value ? FIELD_FOR[value] : '';
	}

	// Names the report fills itself, whatever the mapping says.
	const FILLED_BY_REPORT = new Set(Object.values(FIELD_FOR).concat('organisation'));

	/* The Word file reports are made in, as { name, bytes, mapping, gaps }:
	   a copy of the first template added, with the report text the draft now
	   holds taken out of it. `mapping` is what WorkbenchGenerate.keepTemplate
	   takes; `gaps` gives the document's own words for each field the copy
	   gained. Null where no template was added. `engine` is
	   { writer, libraries }. */
	function wordTemplateFor(state, engine) {
		const file = wordTemplate(state);
		if (!file) return null;
		const start = Drafting.bodyStart(file.outline);
		const gaps = {};
		const bytes = engine.writer.frameTemplate(file.bytes, {
			paragraph: start === null ? null : file.outline.places[start],
			gapsIn: (text, label) => Drafting.gapsIn(text, label).map(gap => {
				const taken = FILLED_BY_REPORT.has(gap.name) && fieldFor(state, gap.words) !== gap.name;
				const name = taken ? `template_${gap.name}` : gap.name;
				if (!has(gaps, name)) gaps[name] = gap.words;
				return Object.assign({}, gap, { name });
			}),
		}, { libraries: engine.libraries });
		const fields = Object.fromEntries(Object.keys(gaps).map(name => [name, fieldFor(state, gaps[name])]));
		return { name: file.name, bytes, mapping: { fields }, gaps };
	}

	// ---- keeping a part-finished setup ----

	const toRecord = state => ({ version: VERSION, state });
	/* The state a stored record holds, or null for one this version can't
	   take up. */
	function fromRecord(record) {
		const state = isObject(record) && record.version === VERSION && isObject(record.state) ? record.state : null;
		if (!state || !Array.isArray(state.files) || !(state.files.length || state.own === true || state.own === 'fettle') || !Array.isArray(state.split) || !isObject(state.answers) || !isObject(state.headings)) return null;
		if (!state.files.every(file => isObject(file) && /^file-\d+$/.test(file.id) && typeof file.name === 'string')) return null;
		const files = state.files.map(file => {
			const { id, name, kind, error, unusedParts, where } = file;
			if (error) return { id, name, kind, error, unusedParts, where };
			const resolved = kind || file.looksLike;
			const holds = isObject(file.outline) ? Array.isArray(file.outline.nodes) && !!file.bytes?.byteLength
				: isObject(file.document) || (Array.isArray(file.stills) && Array.isArray(file.passages) && Array.isArray(file.speakers))
					|| (typeof file.text === 'string' && !!file.text.trim());
			return holds && KINDS.includes(resolved) ? Object.assign({}, file, { kind: resolved }) : { id, name, kind, error: 'redrop' };
		});
		const next = Object.assign(create(), state, { files, suggestions: isObject(state.suggestions) ? state.suggestions : {}, settings: isObject(state.settings) ? state.settings : {} });
		return STEPS.includes(next.step) && (next.step === 'upload' || canCheck(next)) ? next : withStep(next, 'upload');
	}

	function restoreFile(state, file, read) {
		const added = withFile(state, file.name, read).files.at(-1);
		const kind = added.error || kindsFor(added).includes(file.kind) ? file.kind : added.kind;
		return Object.assign({}, state, { files: state.files.map(item => item === file ? Object.assign(added, { id: file.id, kind }) : item) });
	}

	return Object.freeze({
		STEPS, KINDS,
		create, withStep, withCurrent,
		withFile, withoutFile, withKind, kindsFor, readable, others, recordings, withoutStill, canDraft, canCheck, awaitingFile, needsFileAgain, withOwn, wordTemplate,
		withSetting,
		withAnswer, withSplit, withoutSplit, nextOpen,
		withHeading, draft, privacy, withSuggestions, wordTemplateFor,
		toRecord, fromRecord, restoreFile,
	});
}));
