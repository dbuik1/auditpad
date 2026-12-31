/* Auditpad Workbench — report versions.
   A report's version is issued rather than typed. Each Word report whose
   content changed since the last one takes the next version in the
   auditor's version format, and a report of unchanged content keeps the
   version it had. A version typed by hand, or a free-text version an older
   build stored, is issued as it stands by the next report, and the ones
   after it continue from it where the format can read it.

   A format is the parts of a version in the order they print:
     { version: 1, parts: [{ type: 'status' }, { type: 'date', format: 'long' }] }
   with no parts for no version. A style is one of four formats with a name:
   none, date (2026-11-26), number (1.0) and draft (Draft 1).

   The audit keeps the current version in projectDetails['report-version'],
   the field every report reader prints, and the versions issued so far in
   projectDetails.reportVersions, each with the `parts` it was made from
   unless it was typed. An audit read with a version and no such record has
   the version recorded as issued (workbench-audit-schema.js), because it may
   already be on a report. The format is the auditor's own preference and is
   not part of the audit.

   Pure: no document and no storage. UMD: browser global
   `WorkbenchReportVersion`, module in Node (tests/js/smoke_report_version.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchReportVersion = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const STYLES = Object.freeze(['none', 'date', 'number', 'draft']);
	const DEFAULT_STYLE = 'date';
	const PART_TYPES = Object.freeze(['status', 'date', 'number']);
	// Each part's formats, the one a part starts with first.
	const PART_FORMATS = Object.freeze({
		date: Object.freeze(['long', 'short', 'slash', 'iso', 'month']),
		number: Object.freeze(['decimal', 'whole']),
	});
	const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
	const VERSION_FIELD = 'report-version';
	const LOG_FIELD = 'reportVersions';
	// The record of issued versions only ever needs its last entry; the rest
	// is history, kept short so a long-lived audit does not grow with it.
	const LOG_LIMIT = 50;

	function normaliseStyle(value) {
		return STYLES.includes(value) ? value : DEFAULT_STYLE;
	}

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const formatOf = parts => ({ version: 1, parts });

	const STYLE_PARTS = Object.freeze({
		none: () => [],
		date: () => [{ type: 'date', format: 'iso' }],
		number: () => [{ type: 'number', format: 'decimal' }],
		draft: () => [{ type: 'status' }],
	});

	function formatFromStyle(style) {
		return formatOf(STYLE_PARTS[normaliseStyle(style)]());
	}

	// A format as it is stored, or null where it is not one: another version,
	// an unknown part or format, or the same part twice.
	function normaliseFormat(value) {
		if (!isObject(value) || value.version !== 1 || !Array.isArray(value.parts)) return null;
		const parts = [];
		for (const part of value.parts) {
			if (!isObject(part) || !PART_TYPES.includes(part.type) || parts.some(kept => kept.type === part.type)) return null;
			const formats = PART_FORMATS[part.type];
			if (formats && !formats.includes(part.format)) return null;
			parts.push(formats ? { type: part.type, format: part.format } : { type: part.type });
		}
		return formatOf(parts);
	}

	const partIn = (format, type) => format.parts.find(part => part.type === type) || null;

	// The style nearest a format: the one that counts the same way.
	function styleOf(format) {
		if (partIn(format, 'status')) return 'draft';
		if (partIn(format, 'number')) return 'number';
		return partIn(format, 'date') ? 'date' : 'none';
	}

	const isStyle = format => JSON.stringify(format) === JSON.stringify(formatFromStyle(styleOf(format)));

	/* What a browser stores for a format: the nearest style, and the format's
	   own text, or null where the style says it all. Other parts of the
	   Workbench read and write the style alone. */
	function toStored(format) {
		return { style: styleOf(format), format: isStyle(format) ? null : JSON.stringify(format) };
	}

	// The format those two values give. A stored style that is not the
	// format's nearest was chosen after it, so it wins.
	function fromStored(style, text) {
		let format = null;
		try { format = text ? normaliseFormat(JSON.parse(text)) : null; } catch (error) { format = null; }
		return format && (!style || style === styleOf(format)) ? format : formatFromStyle(style);
	}

	function clean(value) {
		return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	}

	// Whether text is a date that exists, so not 2026-31-12 or 2026-02-30.
	function isCalendarDate(text) {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
		const day = new Date(`${text}T00:00:00Z`);
		return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text;
	}

	// The local calendar date, as the auditor's own clock reads it.
	function isoDate(date) {
		const day = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
		const pad = number => String(number).padStart(2, '0');
		return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
	}

	/* What a version says in a style, or null where the style cannot read
	   it. Date: 2026-11-26, and 2026-11-26.2 for the second report that day.
	   Number: 1.0, 1.1 (a bare 2 or v2 reads as 2.0). Draft then final:
	   Draft 1, Draft 2, Final, Final 2. */
	function parse(value, style) {
		const text = clean(value);
		const kind = normaliseStyle(style);
		if (kind === 'none') return null;
		if (kind === 'number') {
			const match = /^v?(\d+)(?:\.(\d+))?$/i.exec(text);
			return match ? { major: Number(match[1]), minor: match[2] === undefined ? 0 : Number(match[2]) } : null;
		}
		if (kind === 'draft') {
			const match = /^(draft|final)(?:\s*(\d+))?$/i.exec(text);
			return match ? { final: match[1].toLowerCase() === 'final', count: match[2] === undefined ? 1 : Number(match[2]) } : null;
		}
		const match = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?$/.exec(text);
		return match && isCalendarDate(match[1]) ? { date: match[1], count: match[2] === undefined ? 1 : Number(match[2]) } : null;
	}

	/* The version after `previous` in a style. A version the style cannot
	   read starts the style again from its first version. */
	function next(previous, style, today) {
		const format = formatFromStyle(style);
		if (!format.parts.length) return '';
		const log = clean(previous) ? [{ version: previous }] : [];
		return write(nextValues(log, format, { final: lastWasFinal(log, format), today, changed: true }), format);
	}

	const first = (style, today) => next('', style, today);

	// An ISO date as a date part writes it.
	function writtenDate(iso, format) {
		const [year, month, day] = iso.split('-');
		const name = MONTHS[Number(month) - 1];
		if (format === 'iso') return iso;
		if (format === 'slash') return `${day}/${month}/${year}`;
		if (format === 'month') return `${name} ${year}`;
		return `${Number(day)} ${format === 'short' ? name.slice(0, 3) : name} ${year}`;
	}

	/* The version a set of values prints: `{ date, count, major, minor,
	   final }`. The number counts where there is one, then Draft and Final,
	   then the reports of one date. */
	function write(values, format) {
		const numbered = !!partIn(format, 'number');
		const alone = format.parts.length === 1;
		return format.parts.reduce((text, part, index) => {
			let piece;
			if (part.type === 'status') {
				piece = values.final ? 'Final' : 'Draft';
				if (!numbered && !(values.final && values.count === 1)) piece += ` ${values.count}`;
			} else if (part.type === 'number') {
				piece = part.format === 'whole' ? String(values.major) : `${values.major}.${values.minor}`;
			} else {
				piece = writtenDate(values.date, part.format);
				if (alone && values.count > 1) piece += part.format === 'iso' ? `.${values.count}` : ` (${values.count})`;
			}
			if (!index) return piece;
			const beside = [part.type, format.parts[index - 1].type];
			return `${text}${beside.includes('status') && beside.includes('number') ? ' ' : ', '}${piece}`;
		}, '');
	}

	/* The values a recorded version was made from. One recorded without them
	   is read back from its text, whole or, for a format of several parts, a
	   part at a time. */
	function valuesOf(entry, format) {
		if (isObject(entry.parts)) return entry.parts;
		const text = clean(entry.version);
		const pieces = format.parts.length > 1
			? [text].concat(text.split(', ')).flatMap(piece => [piece].concat(/^(draft|final) (\d+(?:\.\d+)?)$/i.exec(piece)?.slice(1) || []))
			: [text];
		const read = style => pieces.map(piece => parse(piece, style)).find(Boolean) || {};
		if (partIn(format, 'number')) return Object.assign({}, read('draft'), { count: undefined }, read('number'));
		return partIn(format, 'status') ? read('draft') : partIn(format, 'date') ? read('date') : {};
	}

	// How many reports of a written date the last version's own text counts:
	// `31 December 2026` is one and `31 December 2026 (2)` is two.
	function sameDateCount(log, date) {
		const text = log.length ? clean(log[log.length - 1].version).toLowerCase() : '';
		const start = date.toLowerCase();
		if (text === start) return 1;
		const count = text.startsWith(start) ? /^ \((\d+)\)$/.exec(text.slice(start.length)) : null;
		return count ? Number(count[1]) : 0;
	}

	const wholeFrom = value => (Number.isInteger(value) && value >= 0 ? value : null);

	/* The values of the version after the last one in `log`. `changed` is
	   false where the audit's content did not, and only Draft or Final did:
	   the number then stands. */
	function nextValues(log, format, { final, today, changed }) {
		const last = log.length ? valuesOf(log[log.length - 1], format) : {};
		const values = {};
		if (partIn(format, 'date')) values.date = isoDate(today);
		if (partIn(format, 'status')) values.final = final;
		if (partIn(format, 'number')) {
			const major = wholeFrom(last.major);
			const minor = wholeFrom(last.minor) || 0;
			const step = changed ? 1 : 0;
			const whole = partIn(format, 'number').format === 'whole';
			values.major = major === null ? 1 : whole ? major + step : major;
			values.minor = major === null || whole ? 0 : minor + step;
		} else if (partIn(format, 'status')) {
			const alike = log.map(entry => valuesOf(entry, format)).filter(entry => entry.final === final).pop();
			values.count = (wholeFrom(alike && alike.count) || 0) + 1;
		} else {
			const written = partIn(format, 'date').format;
			const repeated = wholeFrom(last.count) && typeof last.final !== 'boolean' && isCalendarDate(last.date || '') && writtenDate(last.date, written) === writtenDate(values.date, written);
			values.count = repeated ? last.count + 1 : sameDateCount(log, writtenDate(values.date, written)) + 1;
		}
		return values;
	}

	// Whether two versions are the same version, whatever their spacing.
	function same(a, b) {
		return clean(a).toLowerCase() === clean(b).toLowerCase();
	}

	function issuedLog(details) {
		const log = details && Array.isArray(details[LOG_FIELD]) ? details[LOG_FIELD] : [];
		return log.filter(entry => entry && typeof entry === 'object' && clean(entry.version));
	}

	/* The version the next Word report prints, given the audit's project
	   details, the auditor's format or style, a key for the audit's content
	   and the day. `final` is the choice between Draft and Final, and without
	   one the version stays what the last one was. `changed` is false where
	   the report keeps the version it already has; otherwise `log` is the
	   record that issuing it leaves. */
	function issue(details, options = {}) {
		const current = clean(details && details[VERSION_FIELD]);
		const log = issuedLog(details);
		const last = log[log.length - 1] || null;
		const content = String(options.content || '');
		const format = normaliseFormat(options.format) || formatFromStyle(options.style);
		const wasFinal = lastWasFinal(log, format);
		const final = typeof options.final === 'boolean' ? options.final : wasFinal;
		const record = (version, parts) => ({
			version, changed: true, final,
			log: log.concat(Object.assign({ version, content, issued: isoDate(options.today) }, parts ? { parts } : {})).slice(-LOG_LIMIT),
		});
		if (current && !(last && same(last.version, current))) return record(current);
		if (!format.parts.length) return { version: '', changed: false, final, log };
		const unchanged = !!current && last.content === content;
		if (unchanged && final === wasFinal) return { version: current, changed: false, final, log };
		const values = nextValues(log, format, { final, today: options.today, changed: !unchanged });
		return record(write(values, format), values);
	}

	// Whether the last version issued was a Final, in a format that says so.
	function lastWasFinal(log, format) {
		return !!partIn(format, 'status') && log.length > 0 && valuesOf(log[log.length - 1], format).final === true;
	}

	/* Text in the same order whatever order the keys were written in, so
	   two copies of one audit give one key. */
	function stableText(value) {
		if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
		if (value && typeof value === 'object') {
			return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${stableText(value[key])}`).join(',')}}`;
		}
		if (typeof value === 'string' && value.startsWith('data:')) {
			// An inline image is long; its length and its last characters
			// tell one image from another without reading all of it.
			return JSON.stringify(`data:${value.length}:${value.slice(-64)}`);
		}
		return value === undefined ? 'null' : JSON.stringify(value);
	}

	// FNV-1a over UTF-16 code units, twice with different offsets, as hex.
	function hash(text) {
		let a = 0x811c9dc5;
		let b = 0x01000193 ^ text.length;
		for (let index = 0; index < text.length; index += 1) {
			const code = text.charCodeAt(index);
			a = Math.imul(a ^ code, 0x01000193) >>> 0;
			b = Math.imul(b ^ code, 0x85ebca6b) >>> 0;
		}
		return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
	}

	// What every save stamps on the audit. Recording an issued version is a
	// save, so a key that read these would see a change after every report.
	const SAVE_STAMPS = Object.freeze(['revision', 'updatedAt']);

	/* A key for what a report prints from the audit: every field but the
	   version, its record and the save stamps, which issuing a report itself
	   changes. */
	function contentKey(audit) {
		const source = Object.assign({}, audit && typeof audit === 'object' ? audit : {});
		SAVE_STAMPS.forEach(key => { delete source[key]; });
		const details = Object.assign({}, source.projectDetails || {});
		delete details[VERSION_FIELD];
		delete details[LOG_FIELD];
		return hash(stableText(Object.assign(source, { projectDetails: details })));
	}

	return {
		STYLES,
		DEFAULT_STYLE,
		VERSION_FIELD,
		LOG_FIELD,
		PART_TYPES,
		PART_FORMATS,
		normaliseStyle,
		formatFromStyle,
		normaliseFormat,
		toStored,
		fromStored,
		writtenDate,
		parse,
		first,
		next,
		same,
		issue,
		contentKey,
	};
}));
