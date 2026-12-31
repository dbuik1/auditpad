/* Auditpad report structure: the parts a version 4 report format is made of,
   as data.

   A structure is { language?, numbering?, parts }. A part is a section, a
   text, a block, an image, a list, a table or a repeat, and sections, table
   cells and repeats hold further parts. Every value, block, image, filter and
   repeat source a part can name is in the closed registry below, so a format
   holds no expression and no code, and a name this Auditpad doesn't know is
   refused with the path to it.

     validateStructure(structure, path, context)  the structure checked and
                     copied, or a TypeError naming what is wrong and where;
     coverage(structure, context)  the kinds of recorded content that nothing
                     in the structure prints, or that it prints only in part;
     interpret(structure, source)  the structure filled in from one audit, as
                     the entries report-document.js lays out.

   interpret() reads the audit only through `source`, which report-document.js
   supplies:

     value(name, scope)           a value's lines, each a list of runs; an
                                  empty list where nothing is recorded;
     missing(name, scope)         the marker for a required value with nothing
                                  recorded, listed as a part to complete;
     gap(line, sentence)          told of a line of fixed text that holds a
                                  gap in square brackets, such as [number],
                                  which prints as it stands: the line as the
                                  structure has it, and the sentence of the
                                  report the gap is in;
     collection(over, scope, where)  the items a repeat prints, already kept
                                  to the enclosing items in `scope`;
     block(name, scope)           a block's entries;
     image(name, scope, caption)  a screenshot role's entries;
     within(heading, run)         run() with `heading` as the section that
                                  parts to complete are listed under;
     probe(run)                   run() with no lasting effect;
     about(names, scope)          the one thing a part is about, as the id a
                                  preview asks for it by, or '' where it is
                                  about none or several. `names` holds every
                                  value, block, image and repeat source the
                                  part names;
     reports(names, scope)        the ids whose result the values or blocks
                                  named tell the reader, as a list.

   Each entry interpret() returns for such a part carries that id as
   `about`, and placesFor(entries, ids) reads those back: what the report
   prints about the ids, under the headings it prints them under. Being
   about a check is not telling its result: a fixed introduction to one is
   about it too. An entry that does tell it carries the ids as `reports`, and
   reportedIn(entries) is every id they carry.

   A scope holds the item of every enclosing repeat, by its source's name.

   Loads in the browser as a classic script (window.FettleReportStructure)
   before report-content-contract.js, and in Node through require. It reads no
   other module. */
(function (root, factory) {
	const api = factory();
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.FettleReportStructure = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const freeze = value => {
		if (value && typeof value === 'object' && !Object.isFrozen(value)) {
			Object.freeze(value);
			Object.values(value).forEach(freeze);
		}
		return value;
	};
	const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

	// ---- the registry ----

	const RESULTS = ['pass', 'fail', 'na', 'untested'];
	const LEVELS = ['A', 'AA', 'AAA'];
	const METHODS = ['automated', 'manual'];

	/* What a part can repeat over. `within` names the enclosing sources an
	   item belongs to: a repeat inside another prints only the items that
	   belong to the outer one, so a nesting that isn't listed is refused
	   rather than printed in full under every outer item. `where` names the
	   fields it can be filtered by; area and severity ids come from the
	   format's own contract. */
	const SOURCES = freeze({
		browser: { label: 'browsers', within: [], where: {} },
		assistiveTechnology: { label: 'assistive technologies', within: [], where: {} },
		page: { label: 'sample pages', within: ['finding'], where: {} },
		area: { label: 'test areas', within: ['page', 'severity'], where: {} },
		check: { label: 'checks', within: ['area', 'page', 'criterion', 'principle'], where: { result: RESULTS, area: 'areas' } },
		finding: { label: 'findings', within: ['page', 'area', 'check', 'severity', 'criterion', 'principle'], where: { severity: 'severities', area: 'areas', level: LEVELS, method: METHODS } },
		severity: { label: 'severities', within: ['page', 'area', 'check', 'criterion', 'principle'], where: {}, needsSeverity: true },
		criterion: { label: 'success criteria', within: ['principle', 'area', 'check', 'finding', 'page', 'severity'], where: { level: LEVELS } },
		principle: { label: 'principles', within: ['page', 'severity'], where: {} },
	});

	/* The values a text can name. An optional value is one an audit can
	   rightly go without, so the line that names it is left out when it is
	   empty; any other prints the marker for a part still to complete.
	   Criterion and principle names come without their numbers, so a format
	   says where a number goes. */
	const VALUES = freeze({
		'project.title': {},
		'project.address': {},
		'project.summary': {},
		'project.target': {},
		'tester.names': {},
		'tester.departments': {},
		'audit.month': {},
		'audit.testingDate': {},
		'audit.issued': {},
		'audit.version': {},
		'audit.browsers': {},
		'audit.assistiveTechnology': {},
		'audit.tools': {},
		'device.ios': { optional: true },
		'device.android': { optional: true },
		'contact.line': {},
		'contact.altFormat': {},
		'summary.text': {},
		'browser.name': { source: 'browser' },
		'browser.version': { source: 'browser' },
		'browser.customisationResult': { source: 'browser' },
		'assistiveTechnology.name': { source: 'assistiveTechnology' },
		'page.name': { source: 'page' },
		'page.address': { source: 'page', optional: true },
		'page.reason': { source: 'page' },
		'area.name': { source: 'area' },
		'check.name': { source: 'check' },
		'check.result': { source: 'check' },
		'check.text': { source: 'check' },
		'check.recommendation': { source: 'check', optional: true },
		'check.criteria': { source: 'check', optional: true },
		'check.pages': { source: 'check', optional: true },
		'finding.name': { source: 'finding' },
		'finding.description': { source: 'finding' },
		'finding.scope': { source: 'finding' },
		'finding.criteria': { source: 'finding', optional: true },
		'finding.recommendation': { source: 'finding', optional: true },
		'finding.severity': { source: 'finding', optional: true, needsSeverity: true },
		'finding.tool': { source: 'finding', optional: true },
		'severity.name': { source: 'severity' },
		'severity.definition': { source: 'severity', optional: true },
		'criterion.name': { source: 'criterion' },
		'criterion.number': { source: 'criterion' },
		'criterion.level': { source: 'criterion' },
		'criterion.result': { source: 'criterion' },
		'criterion.reasons': { source: 'criterion', optional: true },
		'principle.name': { source: 'principle' },
	});
	// Every source also has a position: the item's place in its repeat.
	const POSITION = 'position';
	const valueRecord = name => {
		if (own(VALUES, name)) return VALUES[name];
		const [source, field, ...rest] = name.split('.');
		return field === POSITION && !rest.length && own(SOURCES, source) ? { source } : null;
	};

	// The blocks Auditpad composes itself; `source` is the repeat one belongs in.
	const BLOCKS = freeze({
		'document-control': {},
		summary: {},
		scope: {},
		methodology: {},
		'test-environments': {},
		sample: {},
		'conformance-table': {},
		'automated-testing': {},
		'area-checks': { source: 'area' },
		'check-result': { source: 'check' },
		'finding-details': { source: 'finding' },
		'browser-customisation': {},
		'severity-scale': { needsSeverity: true },
		limitations: {},
		'method-record': {},
		'retest-changes': {},
		'follow-up': {},
		'review-appendix': {},
		'alternative-formats': {},
	});

	const IMAGES = freeze({
		'customisation-before': {},
		'browser-customisation': { source: 'browser' },
		'check-evidence': { source: 'check' },
		'finding-screenshots': { source: 'finding' },
	});

	/* The kinds of recorded content a structure can leave out, and what
	   tells each. `where` is the part of a filtered repeat the kind is
	   about. */
	const CONTENT = freeze([
		{ id: 'summary', values: ['summary.text'], blocks: ['summary'] },
		{ id: 'sample', blocks: ['sample'], values: ['page.name', 'page.address'] },
		{ id: 'conformance', blocks: ['conformance-table'], values: ['criterion.result'] },
		{ id: 'checks', blocks: ['area-checks', 'check-result'], values: ['check.text'] },
		{ id: 'automated-findings', blocks: ['automated-testing', 'finding-details'], values: ['finding.name', 'finding.description'], where: { method: 'automated' } },
		{ id: 'customisation', blocks: ['browser-customisation', 'area-checks'], values: ['browser.customisationResult'] },
		{ id: 'limitations', blocks: ['limitations'] },
		{ id: 'method-record', blocks: ['method-record'] },
		{ id: 'retest-changes', blocks: ['retest-changes'] },
		{ id: 'follow-up', blocks: ['follow-up'] },
		{ id: 'review-appendix', blocks: ['review-appendix'] },
	]);

	// ---- templates: fixed text with {value} tokens ----

	/* A text's pieces: { text } and { value }. `{name}` is a value, `{{` and
	   `}}` are the brace itself, and a brace that opens no name is only a
	   brace. */
	function pieces(template) {
		const out = [];
		let text = '';
		const pattern = /\{\{|\}\}|\{([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*)\}|[^{}]+|[{}]/g;
		let match;
		while ((match = pattern.exec(template))) {
			if (match[1]) {
				if (text) out.push({ text });
				text = '';
				out.push({ value: match[1] });
			} else if (match[0] === '{{') text += '{';
			else if (match[0] === '}}') text += '}';
			else text += match[0];
		}
		if (text) out.push({ text });
		return out;
	}

	// ---- validation ----

	// Far above any real report, and low enough that a hostile file can't
	// hold the page up.
	const MAX_PARTS = 2000;
	const MAX_DEPTH = 24;
	const MAX_TEXT = 20000;
	const TOP_LEVEL = 2;
	const MAX_LEVEL = 6;
	const MAX_COLUMNS = 12;
	const NEWER = 'This format may need a newer Auditpad.';

	function fail(path, message) {
		throw new TypeError(`${path} ${message}`);
	}

	const PART_KEYS = freeze({
		section: ['heading', 'parts', 'when', 'startsOnNewPage'],
		text: ['text'],
		block: ['block'],
		image: ['image', 'caption'],
		list: ['items', 'ordered', 'over', 'where', 'empty'],
		table: ['columns', 'rows', 'over', 'where', 'empty'],
		repeat: ['over', 'where', 'parts', 'empty'],
	});
	const CELL_KINDS = ['text', 'list', 'image'];

	/* context: { contract, languagePattern }, the format's own contract,
	   whose areas and severities a filter names, and the pattern a language
	   tag matches. */
	function validateStructure(structure, path, context) {
		const at = path || 'structure';
		const contract = (context && context.contract) || {};
		const areaIds = (((contract.manual || {}).areas) || []).map(area => area.id);
		const severityIds = contract.severity ? contract.severity.levels.map(level => level.id).concat('unrated') : [];
		const printsSeverity = !!contract.severity;
		let count = 0;

		const keysOf = (value, allowed, where) => {
			if (!isObject(value)) fail(where, 'must be an object.');
			Object.keys(value).forEach(key => {
				if (!allowed.includes(key)) fail(where, `has an unknown key ${key}. ${NEWER}`);
			});
		};
		const known = (registry, name, where, what) => {
			if (typeof name !== 'string' || !own(registry, name)) fail(where, `names an unknown ${what}${typeof name === 'string' ? ` ${name}` : ''}. ${NEWER}`);
			return registry[name];
		};
		const severityGuard = (record, where) => {
			if (record.needsSeverity && !printsSeverity) fail(where, 'needs a format that prints severity.');
		};
		const scopeGuard = (record, outers, where) => {
			if (record.source && !outers.includes(record.source)) fail(where, `is only known inside a repeat over ${record.source}.`);
		};

		function textOf(value, where, outers, options) {
			const oneLine = !!(options && options.oneLine);
			if (typeof value !== 'string' || !value.trim()) fail(where, 'must be a non-empty string.');
			if (value.length > MAX_TEXT) fail(where, `must be no longer than ${MAX_TEXT} characters.`);
			const clean = value.replace(/\r\n?/g, '\n');
			// eslint-disable-next-line no-control-regex
			if (/[\u0000-\u0009\u000b-\u001f\u007f\ufffe\uffff]/.test(clean)) fail(where, 'must not contain control characters.');
			if (oneLine && clean.trim().includes('\n')) fail(where, 'must be one line.');
			pieces(clean).forEach(piece => {
				if (!piece.value) return;
				const record = valueRecord(piece.value);
				if (!record) fail(where, `names an unknown value {${piece.value}}. ${NEWER}`);
				scopeGuard(record, outers, `${where} {${piece.value}}`);
				severityGuard(record, `${where} {${piece.value}}`);
				if (options && options.required && record.optional) fail(where, `can't rest on {${piece.value}}, which an audit may go without.`);
			});
			return clean.trim();
		}

		function whereOf(value, over, where) {
			const fields = SOURCES[over].where;
			if (!isObject(value) || !Object.keys(value).length) fail(where, 'must name at least one field to filter by.');
			const out = {};
			Object.keys(value).forEach(field => {
				if (!own(fields, field)) fail(where, `can't filter ${SOURCES[over].label} by ${field}. ${NEWER}`);
				if (fields[field] === 'severities' && !printsSeverity) fail(`${where}.${field}`, 'needs a format that prints severity.');
				const allowed = fields[field] === 'areas' ? areaIds : fields[field] === 'severities' ? severityIds : fields[field];
				const wanted = value[field];
				if (!Array.isArray(wanted) || !wanted.length) fail(`${where}.${field}`, 'must be a non-empty list.');
				wanted.forEach(entry => {
					if (!allowed.includes(entry)) fail(`${where}.${field}`, `must hold only: ${allowed.join(', ')}.`);
				});
				out[field] = allowed.filter(entry => wanted.includes(entry));
			});
			return out;
		}

		// A repeat's source, filter and empty text, for each kind of part
		// that repeats, and the sources in force inside it.
		function repeatOf(part, out, where, outers) {
			const source = known(SOURCES, part.over, `${where}.over`, 'repeat source');
			severityGuard(source, `${where}.over`);
			if (outers.includes(part.over)) fail(`${where}.over`, `repeats over ${part.over} inside a repeat over ${part.over}.`);
			const nearest = outers[outers.length - 1];
			if (nearest && !source.within.includes(nearest)) {
				fail(`${where}.over`, `can't repeat ${source.label} inside ${SOURCES[nearest].label}, because an audit doesn't record which belong to which.`);
			}
			out.over = part.over;
			if (part.where !== undefined) out.where = whereOf(part.where, part.over, `${where}.where`);
			if (part.empty !== undefined) out.empty = textOf(part.empty, `${where}.empty`, outers);
			return outers.concat(part.over);
		}

		function whenOf(value, where, outers) {
			keysOf(value, ['value', 'block', 'is', 'not'], where);
			const out = {};
			if ((value.value === undefined) === (value.block === undefined)) fail(where, 'must name either a value or a block.');
			if (value.value !== undefined) {
				const record = typeof value.value === 'string' ? valueRecord(value.value) : null;
				if (!record) fail(`${where}.value`, `names an unknown value. ${NEWER}`);
				scopeGuard(record, outers, `${where}.value`);
				severityGuard(record, `${where}.value`);
				out.value = value.value;
				if (value.is !== undefined) {
					if (!Array.isArray(value.is) || !value.is.length || value.is.some(entry => typeof entry !== 'string' || !entry.trim())) fail(`${where}.is`, 'must be a non-empty list of text.');
					out.is = value.is.map(entry => entry.trim());
				}
			} else {
				if (value.is !== undefined) fail(`${where}.is`, 'goes with a value, not a block.');
				const record = known(BLOCKS, value.block, `${where}.block`, 'block');
				scopeGuard(record, outers, `${where}.block`);
				severityGuard(record, `${where}.block`);
				out.block = value.block;
			}
			if (value.not !== undefined) {
				if (typeof value.not !== 'boolean') fail(`${where}.not`, 'must be true or false.');
				if (value.not) out.not = true;
			}
			return out;
		}

		function cellOf(value, where, state) {
			return partsOf(value, where, Object.assign({}, state, { cell: true }));
		}

		function partOf(part, where, state) {
			count += 1;
			if (count > MAX_PARTS) fail(at, `must hold no more than ${MAX_PARTS} parts.`);
			if (state.depth > MAX_DEPTH) fail(where, `must be nested no deeper than ${MAX_DEPTH} parts.`);
			if (!isObject(part)) fail(where, 'must be an object.');
			known(PART_KEYS, part.kind, `${where}.kind`, 'kind of part');
			keysOf(part, ['kind'].concat(PART_KEYS[part.kind]), where);
			if (state.cell && !CELL_KINDS.includes(part.kind)) fail(`${where}.kind`, `must be one of ${CELL_KINDS.join(', ')} inside a table cell.`);
			const outers = state.outers;
			const out = { kind: part.kind };
			const deeper = Object.assign({}, state, { depth: state.depth + 1 });
			switch (part.kind) {
				case 'section':
					if (state.level > MAX_LEVEL) fail(where, `sits deeper than heading level ${MAX_LEVEL}.`);
					out.heading = textOf(part.heading, `${where}.heading`, outers, { oneLine: true, required: true });
					if (part.when !== undefined) out.when = whenOf(part.when, `${where}.when`, outers);
					if (part.startsOnNewPage !== undefined) {
						if (typeof part.startsOnNewPage !== 'boolean') fail(`${where}.startsOnNewPage`, 'must be true or false.');
						if (part.startsOnNewPage) out.startsOnNewPage = true;
					}
					out.parts = partsOf(part.parts, `${where}.parts`, Object.assign({}, deeper, { level: state.level + 1 }));
					break;
				case 'text':
					out.text = textOf(part.text, `${where}.text`, outers);
					break;
				case 'block': {
					const record = known(BLOCKS, part.block, `${where}.block`, 'block');
					scopeGuard(record, outers, `${where}.block`);
					severityGuard(record, `${where}.block`);
					out.block = part.block;
					break;
				}
				case 'image':
					scopeGuard(known(IMAGES, part.image, `${where}.image`, 'image'), outers, `${where}.image`);
					out.image = part.image;
					if (part.caption !== undefined) out.caption = textOf(part.caption, `${where}.caption`, outers, { oneLine: true, required: true });
					break;
				case 'list': {
					let inner = outers;
					if (part.over !== undefined) inner = repeatOf(part, out, where, outers);
					else if (part.where !== undefined || part.empty !== undefined) fail(where, 'takes where and empty only with over.');
					if (!Array.isArray(part.items) || !part.items.length) fail(`${where}.items`, 'must be a non-empty list.');
					out.items = part.items.map((entry, index) => {
						count += 1;
						return textOf(entry, `${where}.items[${index}]`, inner, { oneLine: true });
					});
					if (part.ordered !== undefined) {
						if (typeof part.ordered !== 'boolean') fail(`${where}.ordered`, 'must be true or false.');
						if (part.ordered) out.ordered = true;
					}
					break;
				}
				case 'table': {
					if ((part.over === undefined) === (part.rows === undefined)) fail(where, 'must have either over or rows.');
					const repeats = part.over !== undefined;
					if (!repeats && (part.where !== undefined || part.empty !== undefined)) fail(where, 'takes where and empty only with over.');
					const inner = repeats ? repeatOf(part, out, where, outers) : outers;
					if (!Array.isArray(part.columns) || !part.columns.length || part.columns.length > MAX_COLUMNS) fail(`${where}.columns`, `must list 1 to ${MAX_COLUMNS} columns.`);
					out.columns = part.columns.map((column, index) => {
						const place = `${where}.columns[${index}]`;
						keysOf(column, repeats ? ['heading', 'width', 'parts'] : ['heading', 'width'], place);
						const copy = { heading: textOf(column.heading, `${place}.heading`, outers, { oneLine: true, required: true }) };
						if (column.width !== undefined) {
							if (typeof column.width !== 'number' || !(column.width > 0) || column.width > 1000) fail(`${place}.width`, 'must be a number above 0, as a share of the table.');
							copy.width = column.width;
						}
						if (repeats) copy.parts = cellOf(column.parts, `${place}.parts`, Object.assign({}, deeper, { outers: inner }));
						return copy;
					});
					const widths = out.columns.filter(column => column.width !== undefined).length;
					if (widths && widths !== out.columns.length) fail(`${where}.columns`, 'must give every column a width, or none.');
					if (!repeats) {
						if (!Array.isArray(part.rows) || !part.rows.length) fail(`${where}.rows`, 'must be a non-empty list.');
						out.rows = part.rows.map((row, index) => {
							const place = `${where}.rows[${index}]`;
							if (!Array.isArray(row) || row.length !== out.columns.length) fail(place, 'must have one cell for each column.');
							return row.map((cell, cellIndex) => cellOf(cell, `${place}[${cellIndex}]`, deeper));
						});
					}
					break;
				}
				default: {
					const inner = repeatOf(part, out, where, outers);
					out.parts = partsOf(part.parts, `${where}.parts`, Object.assign({}, deeper, { outers: inner }));
				}
			}
			return out;
		}

		function partsOf(value, where, state) {
			if (!Array.isArray(value) || !value.length) fail(where, 'must be a non-empty list of parts.');
			return value.map((part, index) => partOf(part, `${where}[${index}]`, state));
		}

		keysOf(structure, ['language', 'numbering', 'parts'], at);
		const out = { language: 'en-GB', numbering: 'none' };
		if (structure.language !== undefined) {
			const pattern = context && context.languagePattern;
			if (typeof structure.language !== 'string' || (pattern && !pattern.test(structure.language.trim()))) fail(`${at}.language`, 'must be a valid language tag such as en-GB or fr-FR.');
			out.language = structure.language.trim();
		}
		if (structure.numbering !== undefined) {
			if (!['none', 'decimal'].includes(structure.numbering)) fail(`${at}.numbering`, 'must be none or decimal.');
			out.numbering = structure.numbering;
		}
		out.parts = partsOf(structure.parts, `${at}.parts`, { outers: [], level: TOP_LEVEL, depth: 1, cell: false });
		// Word gives the report its sections, and the page its contents
		// list, from the top-level headings, so nothing can come before one.
		const opens = part => (part.kind === 'repeat' ? !part.empty && part.parts.every(opens) : part.kind === 'section');
		out.parts.forEach((part, index) => {
			if (!opens(part)) fail(`${at}.parts[${index}]`, 'must be a section, or a repeat of sections with no empty text, because every part of a report sits under a heading.');
		});
		return freeze(out);
	}

	// ---- coverage ----

	/* Every kind of recorded content the structure doesn't print in full:
	   { id, printed: 'no' | 'partly' }. `partly` is content that prints only
	   through a filter, or only when a section's condition holds. Several
	   repeats that filter by one field and between them take in all of it
	   count as the whole. */
	function coverage(structure, context) {
		const contract = (context && context.contract) || {};
		const allowedFor = (over, field) => {
			const listed = SOURCES[over].where[field];
			if (listed === 'areas') return contract.manual.areas.map(area => area.id);
			if (listed === 'severities') return contract.severity.levels.map(level => level.id).concat('unrated');
			return listed;
		};
		const uses = [];
		const note = (type, name, state) => uses.push({ type, name, filters: state.filters, conditional: state.conditional });
		const texts = (template, state) => pieces(template).forEach(piece => { if (piece.value) note('value', piece.value, state); });
		const enter = (part, state) => {
			const filters = Object.entries(part.where || {}).map(([field, values]) => ({ over: part.over, field, values }));
			return Object.assign({}, state, { filters: state.filters.concat(filters) });
		};
		(function walk(parts, state) {
			parts.forEach(part => {
				if (part.kind === 'section') {
					texts(part.heading, state);
					walk(part.parts, part.when ? Object.assign({}, state, { conditional: true }) : state);
				} else if (part.kind === 'text') texts(part.text, state);
				else if (part.kind === 'block') note('block', part.block, state);
				else if (part.kind === 'image') note('image', part.image, state);
				else if (part.kind === 'repeat') walk(part.parts, enter(part, state));
				else {
					const inner = part.over ? enter(part, state) : state;
					if (part.kind === 'list') part.items.forEach(entry => texts(entry, inner));
					else {
						part.columns.forEach(column => { if (column.parts) walk(column.parts, inner); });
						(part.rows || []).forEach(row => row.forEach(cell => walk(cell, inner)));
					}
				}
			});
		}(structure.parts, { filters: [], conditional: false }));

		const out = [];
		CONTENT.forEach(kind => {
			const names = { value: kind.values || [], block: kind.blocks || [] };
			const aside = filter => !!(kind.where && kind.where[filter.field] && filter.values.includes(kind.where[filter.field]));
			const matching = uses.filter(use => own(names, use.type) && names[use.type].includes(use.name)
				&& !use.filters.some(filter => kind.where && kind.where[filter.field] && !aside(filter)));
			if (!matching.length) { out.push({ id: kind.id, printed: 'no' }); return; }
			const always = matching.filter(use => !use.conditional)
				.map(use => use.filters.filter(filter => !aside(filter)));
			if (always.some(filters => !filters.length)) return;
			const byField = {};
			always.filter(filters => filters.length === 1).forEach(([filter]) => {
				const key = `${filter.over}.${filter.field}`;
				byField[key] = byField[key] || { filter, values: new Set() };
				filter.values.forEach(value => byField[key].values.add(value));
			});
			const whole = Object.values(byField).some(({ filter, values }) => allowedFor(filter.over, filter.field).every(value => values.has(value)));
			if (!whole) out.push({ id: kind.id, printed: 'partly' });
		});
		return out;
	}

	// ---- interpretation ----

	/* A gap left in a format's own wording. An abbreviation in capitals and
	   "[sic]" are a report's own words, not gaps. */
	const GAP = /\[(?![sS]ic\])[^[\]\n]*[a-z][^[\]\n]*\]/;

	const textOfRuns = runs => runs.map(run => String(run.text)).join('');
	const hasText = lines => Array.isArray(lines) && lines.some(runs => textOfRuns(runs).trim());

	// Every part of a structure with its path, at any depth.
	function pathsOf(structure) {
		const paths = new Map();
		const walk = (parts, at) => parts.forEach((part, index) => {
			const path = `${at}[${index}]`;
			paths.set(part, path);
			walk(part.parts || [], `${path}.parts`);
			(part.columns || []).forEach((column, at_) => walk(column.parts || [], `${path}.columns[${at_}].parts`));
			(part.rows || []).forEach((row, y) => row.forEach((cell, x) => walk(cell, `${path}.rows[${y}][${x}]`)));
		});
		walk(structure.parts, 'parts');
		return paths;
	}

	/* The report's entries, in order. With options.trace each carries
	   `part`, the path of the innermost part that printed it, such as
	   parts[0].parts[2], or parts[0].parts[1].columns[2].parts[0] inside a
	   table. */
	function interpret(structure, source, options) {
		const paths = options && options.trace ? pathsOf(structure) : null;
		const value = (name, ctx) => {
			const [over, field] = name.split('.');
			if (field === POSITION) return [[{ text: String(ctx.positions[over]) }]];
			const lines = source.value(name, ctx.scope);
			return hasText(lines) ? lines.filter(runs => textOfRuns(runs).trim()) : [];
		};

		/* One line of a template as paragraphs of runs: more than one where a
		   value holds several. Null when an optional value it names is empty,
		   which leaves the whole line out. */
		function fillLine(line, ctx, isHeading) {
			const parts = pieces(line).map(piece => (piece.value ? { name: piece.value, lines: value(piece.value, ctx) } : piece));
			if (parts.some(part => part.name && !part.lines.length && (valueRecord(part.name).optional || (source.hidden && source.hidden(part.name))))) return null;
			const out = [{ runs: [], incomplete: false, reports: source.reports(parts.filter(part => part.name).map(part => part.name), ctx.scope) }];
			parts.forEach(part => {
				const last = () => out[out.length - 1];
				if (!part.name) { last().runs.push({ text: part.text }); return; }
				if (!part.lines.length) {
					last().runs.push({ text: source.missing(part.name, ctx.scope) });
					last().incomplete = true;
					return;
				}
				part.lines.forEach((runs, index) => {
					if (index) out.push({ runs: [], incomplete: false, reports: out[0].reports });
					last().runs.push(...runs);
				});
			});
			if (parts.some(part => !part.name && GAP.test(part.text))) {
				const shown = out.map(entry => textOfRuns(entry.runs)).join(' ').trim();
				const list = () => source.gap(line, shown.split(/(?<=[.!?])\s+/).find(sentence => GAP.test(sentence)) || shown);
				// A heading's own gap is listed under the section it opens.
				if (isHeading) source.within(shown, list);
				else list();
			}
			return out;
		}
		// A line that has to stay one line, its values' own lines joined.
		function fillOne(line, ctx, isHeading) {
			const filled = fillLine(line, ctx, isHeading);
			if (!filled) return null;
			return {
				runs: [].concat(...filled.map((entry, index) => (index ? [{ text: ' ' }] : []).concat(entry.runs))),
				incomplete: filled.some(entry => entry.incomplete),
				reports: filled[0].reports,
			};
		}
		const reporting = (entry, ids) => (ids.length ? Object.assign(entry, { reports: ids }) : entry);
		const entryOf = (kind, filled, extra) => reporting(Object.assign({ kind, runs: filled.runs }, filled.incomplete ? { incomplete: true } : {}, extra || {}), filled.reports);
		const textEntries = (template, ctx) => [].concat(...template.split('\n').filter(line => line.trim())
			.map(line => (fillLine(line, ctx) || []).map(filled => entryOf('paragraph', filled))));

		const items = (part, ctx) => source.collection(part.over, ctx.scope, part.where || {}).map((entry, index) => Object.assign({}, ctx, {
			scope: Object.assign({}, ctx.scope, { [part.over]: entry }),
			positions: Object.assign({}, ctx.positions, { [part.over]: index + 1 }),
		}));

		function holds(when, ctx) {
			let found;
			if (when.block) {
				// A block that holds only its marker has nothing recorded.
				found = source.probe(() => source.block(when.block, ctx.scope)).some(entry => !entry.incomplete && !entry.label && entry.kind !== 'heading');
			} else {
				const lines = source.probe(() => value(when.value, ctx));
				const text = lines.map(textOfRuns).join(' ').trim().toLowerCase();
				found = when.is ? when.is.some(entry => entry.toLowerCase() === text) : !!text;
			}
			return when.not ? !found : found;
		}

		/* A block's own headings and bold labels, as headings that start at
		   `level`. Past the deepest level a label stays a bold line. */
		function fitHeadings(entries, level) {
			const top = Math.min(...entries.filter(entry => entry.kind === 'heading').map(entry => entry.level));
			let current = level - 1;
			return entries.map(entry => {
				if (entry.kind !== 'heading' && !entry.label) return entry;
				const isHeading = entry.kind === 'heading';
				const wanted = isHeading ? level + (entry.level - top) : current + (entry.depth || 1);
				if (isHeading) current = wanted;
				const about = entry.about ? { about: entry.about } : {};
				if (wanted > MAX_LEVEL) return Object.assign({ kind: 'paragraph', runs: entry.runs, bold: true, keepWithNext: true }, about);
				return Object.assign({ kind: 'heading', level: wanted, runs: entry.runs }, about);
			});
		}

		// Every value, block, image and repeat source a part names, at any depth.
		const named = new Map();
		const namesOf = part => {
			if (!named.has(part)) named.set(part, findNames(part));
			return named.get(part);
		};
		const findNames = part => {
			const texts = [part.heading, part.text, part.caption].concat(part.items || []).filter(Boolean);
			const inner = (part.parts || []).concat(...(part.columns || []).map(column => column.parts || []), ...(part.rows || []).map(row => [].concat(...row)));
			return [part.over, part.block, part.image].filter(Boolean)
				.concat(...texts.map(template => pieces(template).filter(piece => piece.value).map(piece => piece.value)), ...inner.map(namesOf));
		};
		const tagged = (entries, part, ctx) => {
			const about = source.about(namesOf(part), ctx.scope);
			return about ? entries.map(entry => (entry.about ? entry : Object.assign({}, entry, { about }))) : entries;
		};

		function sectionEntries(part, ctx) {
			if (part.when && !holds(part.when, ctx)) return [];
			const heading = fillOne(part.heading, ctx, true);
			const inner = source.within(textOfRuns(heading.runs), () => partEntries(part.parts, Object.assign({}, ctx, { level: ctx.level + 1 })));
			if (!inner.length) return [];
			const entry = entryOf('heading', heading, { level: ctx.level, section: true });
			if (part.startsOnNewPage) entry.pageBreakBefore = true;
			return tagged([entry], part, ctx).concat(inner);
		}

		function listEntries(part, ctx) {
			const out = [];
			(part.over ? items(part, ctx) : [ctx]).forEach(inner => part.items.forEach(template => {
				const filled = fillOne(template, inner);
				if (filled) out.push(...tagged([entryOf('item', filled, Object.assign({ level: 0 }, part.ordered ? { ordered: true } : {}))], part, inner));
			}));
			// Two lists in a row stay two lists.
			if (out.length) out[0].startsList = true;
			return out;
		}

		function tableEntries(part, ctx) {
			let rows;
			if (part.over) {
				rows = items(part, ctx).map(inner => part.columns.map(column => ({ entries: partEntries(column.parts, inner) })));
			} else {
				// A row whose filled-in cells all came out empty says nothing,
				// so its fixed label goes with them.
				const fixed = cell => cell.every(entry => entry.kind === 'text' && pieces(entry.text).every(piece => !piece.value));
				rows = part.rows.map(row => {
					const cells = row.map(cell => ({ entries: partEntries(cell, ctx) }));
					const filled = cells.filter((cell, index) => !fixed(row[index]));
					return filled.length && filled.every(cell => !cell.entries.length) ? null : cells;
				}).filter(Boolean);
			}
			if (!rows.length) return [];
			const table = { kind: 'table', header: part.columns.map(column => fillOne(column.heading, ctx).runs), rows };
			if (part.columns[0].width !== undefined) {
				const total = part.columns.reduce((sum, column) => sum + column.width, 0);
				table.shares = part.columns.map(column => column.width / total);
			}
			return [table];
		}

		// A block that says what each of its entries is about reports those.
		function blockEntries(part, ctx) {
			const ids = source.reports([part.block], ctx.scope);
			return fitHeadings(source.block(part.block, ctx.scope), ctx.level)
				.map(entry => reporting(Object.assign({}, entry), entry.about ? [entry.about] : ids));
		}

		function entriesOf(part, ctx) {
			switch (part.kind) {
				case 'section': return sectionEntries(part, ctx);
				case 'text': return tagged(textEntries(part.text, ctx), part, ctx);
				case 'block': return tagged(blockEntries(part, ctx), part, ctx);
				case 'image': return tagged(source.image(part.image, ctx.scope, part.caption ? () => fillOne(part.caption, ctx).runs : null), part, ctx);
				case 'list': return listEntries(part, ctx);
				case 'table': return tableEntries(part, ctx);
				default: return [].concat(...items(part, ctx).map(inner => partEntries(part.parts, inner)));
			}
		}

		function partEntries(parts, ctx) {
			return [].concat(...parts.map(part => {
				const made = entriesOf(part, ctx);
				const entries = !made.length && part.empty ? textEntries(part.empty, ctx) : made;
				return paths ? entries.map(entry => (entry.part ? entry : Object.assign({}, entry, { part: paths.get(part) }))) : entries;
			}));
		}

		const entries = partEntries(structure.parts, { scope: {}, positions: {}, level: TOP_LEVEL });
		if (structure.numbering !== 'decimal') return entries;
		// Numbered as printed, so a section left out leaves no gap.
		const counters = [];
		return entries.map(entry => {
			if (!entry.section) return entry;
			const depth = entry.level - TOP_LEVEL;
			counters.length = Math.min(counters.length, depth + 1);
			while (counters.length < depth) counters.push(1);
			counters[depth] = (counters[depth] || 0) + 1;
			const number = `${counters.join('.')}${depth ? '' : '.'} `;
			return Object.assign({}, entry, { number, runs: [{ text: number }].concat(entry.runs) });
		});
	}

	/* What interpret()'s entries print about `ids`, as
	   [{ path, heading, entries }] in report order: `heading` is the section
	   the entries sit in and `path` the headings above it, outermost first.
	   A section that is about them comes whole, with its fixed text and the
	   sections in it; any other gives only the entries and table rows that
	   are. Headings come without their numbers, which shift as other parts
	   of the audit are filled in. */
	function placesFor(entries, ids) {
		const wanted = new Set(ids);
		const textOf = entry => textOfRuns(entry.runs.slice(entry.number ? 1 : 0));
		const places = [];
		const open = [];
		let whole = 0;
		const add = entry => {
			const headings = open.map(section => section.text);
			const last = places[places.length - 1];
			if (last && last.section === open[open.length - 1]) { last.entries.push(entry); return; }
			places.push({ section: open[open.length - 1], path: headings.slice(0, -1), heading: headings[headings.length - 1], entries: [entry] });
		};
		entries.forEach(entry => {
			if (entry.section) {
				if (whole && entry.level > whole) { places[places.length - 1].entries.push(Object.assign({}, entry, { runs: entry.runs.slice(entry.number ? 1 : 0) })); return; }
				whole = 0;
				while (open.length && open[open.length - 1].level >= entry.level) open.pop();
				open.push({ level: entry.level, text: textOf(entry) });
				if (!wanted.has(entry.about)) return;
				whole = entry.level;
				places.push({ section: open[open.length - 1], path: open.slice(0, -1).map(section => section.text), heading: textOf(entry), entries: [] });
				return;
			}
			if (whole) { places[places.length - 1].entries.push(entry); return; }
			if (wanted.has(entry.about)) { add(entry); return; }
			if (entry.kind !== 'table') return;
			const rows = entry.rows.filter(row => row.some(cell => Array.isArray(cell.entries) && cell.entries.some(inner => wanted.has(inner.about))));
			if (rows.length) add(Object.assign({}, entry, { rows }));
		});
		return places.map(({ path, heading, entries: printed }) => ({ path, heading, entries: printed }));
	}

	// Every id whose result interpret()'s entries tell, table cells included.
	function reportedIn(entries) {
		const found = new Set();
		entries.forEach(entry => {
			(entry.reports || []).forEach(id => found.add(id));
			if (entry.kind !== 'table') return;
			entry.rows.forEach(row => row.forEach(cell => {
				if (Array.isArray(cell.entries)) reportedIn(cell.entries).forEach(id => found.add(id));
			}));
		});
		return found;
	}

	return Object.freeze({
		SOURCES,
		VALUES,
		BLOCKS,
		IMAGES,
		CONTENT_KINDS: Object.freeze(CONTENT.map(kind => kind.id)),
		validateStructure,
		coverage,
		interpret,
		placesFor,
		reportedIn,
	});
}));
