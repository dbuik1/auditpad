/* Auditpad Workbench — redaction of identifying details in the page.
   Replaces names, organisations, addresses, postcodes, email addresses and
   telephone numbers in pasted report text with the placeholders
   tools/redact_report.py uses ([Organisation], [Person 1], [Email] …), and
   keeps a mapping in that tool's format so either one can carry on from the
   other's mapping. The pattern step, the term list, the placeholders, the
   mapping and the survivor check align with the Python tool; the in-page
   name step is rule-based rather than model-based, so nothing leaves the
   page and unfamiliar names still rely on human review or the CLI pass.

   The mapping is the key to undoing the redaction. Nothing here sends,
   stores or exports it: every function returns plain values to its caller
   and touches no network, storage or download interface.

   UMD: browser global `WorkbenchRedaction`, module in Node
   (tests/js/smoke_workbench_redaction.js,
   tests/python/smoke_workbench_redaction_parity.py). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchRedaction = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const MAP_FORMAT = 'fettle-redaction-map';
	const MAP_VERSION = 1;
	const MAP_WARNING = 'This file is the key to undoing the redaction. Keep it under local/, back it up '
		+ 'outside the repository, and never share it alongside the redacted text.';
	const KEEP_WORD = 'keep';

	const TERM_CATEGORIES = Object.freeze({
		organisation: 'organisation', organization: 'organisation', client: 'organisation',
		service: 'service', product: 'service', site: 'service',
		person: 'person', name: 'person',
		place: 'place', location: 'place',
		page: 'page',
		detail: 'detail', other: 'detail',
		url: 'url', email: 'email', phone: 'phone',
	});
	const CATEGORY_LABELS = Object.freeze({
		organisation: 'Organisation', service: 'Service', person: 'Person', place: 'Place',
		page: 'Page', detail: 'Detail', url: 'URL', email: 'Email', phone: 'Phone',
	});
	const NUMBERED_CATEGORIES = Object.freeze(['person', 'place']);
	const SOURCES = Object.freeze(['pattern', 'terms', 'model']);

	// The Python tool's patterns run on str, where \w, \d and \s are Unicode
	// classes; JavaScript's are ASCII unless spelt out, so they are spelt out
	// here to match the same text.
	const W = '[\\p{L}\\p{N}_]';
	const D = '\\p{Nd}';

	const PLACEHOLDER_BODY = `\\[(?:Organisation|Service|Person ${D}+|Place ${D}+|Page(?:: [a-z][a-z -]{0,39})?|Detail|URL|Email|Phone)\\]`;
	const placeholderPattern = () => new RegExp(PLACEHOLDER_BODY, 'gu');
	const PLACEHOLDER_WHOLE = new RegExp(`^(?:${PLACEHOLDER_BODY})$`, 'u');

	const EMAIL_BODY = '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+';
	const URL_BODY = '(?:https?://|ftp://|www\\.)[^\\s<>"\'|]+';
	// A bare domain is recognised by its ending, so file names such as
	// index.html and criterion numbers such as 1.4.3 are left alone.
	const DOMAIN_ENDINGS = 'com|org|net|edu|gov|io|uk|ie|eu|de|fr|nl|ca|au|nz|info|biz|app|dev|cloud|online|tech|'
		+ 'scot|wales|cymru|london|test|example|invalid';
	const DOMAIN_BODY = `(?<![\\p{L}\\p{N}_@.\\-/])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${DOMAIN_ENDINGS})(?![\\p{L}\\p{N}_-]|\\.${W})`
		+ '(?:/[^\\s<>"\'|]*)?';
	// Technology names that end like a domain.
	const DOMAIN_LOOKALIKES = new Set(['asp.net', 'ado.net', 'vb.net']);
	// A leading zero or an international prefix, then at least nine digits in
	// all. A date such as 03-12-2025 holds eight and is left alone.
	const PHONE_BODY = `(?<![\\p{L}\\p{N}_.+])(?:\\+${D}{1,3}[ \\t-]?(?:\\(0\\)[ \\t-]?)?|\\(?0)${D}(?:[ \\t()-]{0,2}${D}){7,13}(?!${W})`;
	const email = () => new RegExp(EMAIL_BODY, 'gu');
	const url = () => new RegExp(URL_BODY, 'giu');
	const domain = () => new RegExp(DOMAIN_BODY, 'giu');
	const phone = () => new RegExp(PHONE_BODY, 'gu');
	const TRAILING_PUNCTUATION = '.,;:!?)]}*_';

	// An original this long or longer must not survive in any form, such as a
	// plural the whole-word match leaves alone; a shorter one is checked as a
	// whole word, because short names occur inside ordinary words.
	const RESIDUE_SUBSTRING_LENGTH = 6;
	const MAX_SPAN_CHARS = 160;

	const WORD_START = new RegExp(`^${W}`, 'u');
	const WORD_END = new RegExp(`${W}$`, 'u');

	// ---- helpers that stand in for Python built-ins ----

	// str.casefold(): upper then lower case folds ß, ligatures and the final
	// sigma the way Python's full case folding does for Latin and Greek text.
	function casefold(value) {
		return String(value).toUpperCase().toLowerCase().replace(/\u00DF/g, 'ss').replace(/\u03C2/g, '\u03C3');
	}

	// The length in code points; a lone surrogate counts as one, as in Array.from.
	function codePointLength(value) {
		let length = 0;
		for (let at = 0; at < value.length; at += 1) {
			const unit = value.charCodeAt(at);
			if (unit >= 0xD800 && unit <= 0xDBFF && at + 1 < value.length) {
				const next = value.charCodeAt(at + 1);
				if (next >= 0xDC00 && next <= 0xDFFF) at += 1;
			}
			length += 1;
		}
		return length;
	}

	// str.split() with no argument: runs of whitespace, none at the ends.
	function splitWords(value) {
		const trimmed = String(value).trim();
		return trimmed ? trimmed.split(/\s+/u) : [];
	}

	function escapeRegExp(value) {
		return value.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
	}

	function rstrip(value, characters) {
		let end = value.length;
		while (end > 0 && characters.includes(value[end - 1])) end -= 1;
		return value.slice(0, end);
	}

	// str.splitlines(): every line boundary Python recognises.
	function splitLines(value) {
		const lines = String(value).split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
		if (lines.length && lines[lines.length - 1] === '') lines.pop();
		return lines;
	}

	// ---- the mapping ----

	function cleanPageType(value) {
		const words = String(value || '').toLowerCase().replace(/[^a-z -]/g, ' ').split(/\s+/).filter(Boolean);
		return words.slice(0, 3).join(' ').slice(0, 40).replace(/^[ -]+|[ -]+$/g, '');
	}

	class Registry {
		constructor(entries, options) {
			this.blankPages = Boolean(options && options.blankPages);
			this.entries = [];
			this.byOriginal = new Map();
			this.byFolded = new Map();
			(entries || []).forEach(entry => this._add(Object.assign({}, entry)));
		}

		_add(entry) {
			this.entries.push(entry);
			this.byOriginal.set(entry.original, entry);
			const folded = casefold(entry.original);
			if (!this.byFolded.has(folded)) this.byFolded.set(folded, entry);
		}

		_nextNumber(category) {
			let highest = 0;
			this.entries.forEach(entry => {
				if (entry.category !== category) return;
				const match = /(\p{Nd}+)\]$/u.exec(entry.placeholder);
				if (match) highest = Math.max(highest, Number(match[1]));
			});
			return highest + 1;
		}

		_newPlaceholder(original, category, pageType) {
			const label = CATEGORY_LABELS[category];
			if (NUMBERED_CATEGORIES.includes(category)) return `[${label} ${this._nextNumber(category)}]`;
			if (category === 'page') {
				const kind = cleanPageType(pageType);
				// A page type that repeats a known original would carry it
				// into the output inside the placeholder.
				const folded = casefold(kind);
				const own = casefold(original);
				const leaks = [...this.byFolded.keys()].some(known => known !== own && codePointLength(known) >= 4 && folded.includes(known));
				return kind && !leaks ? `[Page: ${kind}]` : '[Page]';
			}
			return `[${label}]`;
		}

		resolve(original, category, source, pageType) {
			const existing = this.byOriginal.get(original);
			if (existing) return existing;
			const twin = this.byFolded.get(casefold(original));
			const entry = twin
				? { original, category: twin.category, placeholder: twin.placeholder, source }
				: { original, category, placeholder: this._newPlaceholder(original, category, pageType || ''), source };
			this._add(entry);
			return entry;
		}

		// Another spelling of a name the mapping already holds, such as a
		// surname on its own, standing for the same placeholder.
		alias(original, entry) {
			if (this.byOriginal.has(original)) return this.byOriginal.get(original);
			const added = { original, category: entry.category, placeholder: entry.placeholder, source: 'model' };
			this._add(added);
			return added;
		}

		shown(entry) {
			if (entry.category === 'page' && this.blankPages) return '[Page]';
			return entry.placeholder;
		}
	}

	function createRegistry(entries, options) {
		return new Registry(entries, options);
	}

	// The entries of a mapping document, kept only where they are well formed.
	function readMap(source) {
		const parsed = typeof source === 'string' ? JSON.parse(source) : source;
		const entries = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.entries : null;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.format !== MAP_FORMAT || !Array.isArray(entries)) {
			throw new Error(`The mapping does not declare format ${MAP_FORMAT}.`);
		}
		const kept = [];
		entries.forEach(entry => {
			if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
			const { original, category, placeholder } = entry;
			if (typeof original === 'string' && original && Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, category)
				&& typeof placeholder === 'string' && PLACEHOLDER_WHOLE.test(placeholder)) {
				kept.push({ original, category, placeholder, source: SOURCES.includes(entry.source) ? entry.source : 'terms' });
			}
		});
		return kept;
	}

	// The mapping in the Python tool's file format, as a value for the caller
	// to hold in memory.
	function mapDocument(registry) {
		return {
			format: MAP_FORMAT,
			version: MAP_VERSION,
			warning: MAP_WARNING,
			entries: registry.entries.map(entry => ({
				original: entry.original, category: entry.category, placeholder: entry.placeholder, source: entry.source,
			})),
		};
	}

	// ---- the term list ----

	// One `term = Category` or bare term: the term to replace, or the string
	// to keep.
	function parseTerm(line) {
		let term = line;
		let category = 'detail';
		let pageType = '';
		const at = line.lastIndexOf('=');
		if (at !== -1) {
			const left = line.slice(0, at);
			const right = line.slice(at + 1).trim();
			const colon = right.indexOf(':');
			const name = colon === -1 ? right : right.slice(0, colon);
			const kind = colon === -1 ? '' : right.slice(colon + 1);
			if (name.trim().toLowerCase() === KEEP_WORD && left.trim()) return { term: null, keep: left.trim() };
			const known = TERM_CATEGORIES[name.trim().toLowerCase()];
			if (Object.prototype.hasOwnProperty.call(TERM_CATEGORIES, name.trim().toLowerCase()) && left.trim()) {
				term = left.trim();
				category = known;
				pageType = known === 'page' ? kind.trim() : '';
			}
		}
		return { term: { term, category, pageType }, keep: null };
	}

	// A terms file's text: the terms to replace and the strings to keep.
	function parseTerms(text) {
		const terms = [];
		const keeps = [];
		splitLines(String(text || '').replace(/^\uFEFF/, '')).forEach(raw => {
			const line = raw.trim();
			if (!line || line.startsWith('#')) return;
			const parsed = parseTerm(line);
			if (parsed.keep) keeps.push(parsed.keep);
			else terms.push(parsed.term);
		});
		return { terms, keeps };
	}

	// Terms in the terms file's own line format.
	function termsText(terms) {
		return terms.map(item => `${item.term} = ${item.category}${item.category === 'page' && item.pageType ? `: ${item.pageType}` : ''}`)
			.join('\n') + (terms.length ? '\n' : '');
	}

	// The keep list in the form the steps compare against.
	function keepSet(keeps) {
		const set = new Set();
		(keeps || []).forEach(text => {
			const trimmed = String(text || '').trim();
			if (trimmed) set.add(casefold(trimmed));
		});
		return set;
	}

	function text(value) {
		return typeof value === 'string' ? value.trim() : '';
	}

	function hostOf(address) {
		const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:\s]+)/i.exec(address);
		return match ? match[1].replace(/^www\./i, '') : '';
	}

	// The terms an audit and an organisation profile already name: the
	// organisation, the people, their contact details and the audited
	// addresses. The inputs are read and never changed.
	function seedTerms(sources) {
		const profile = sources && sources.profile;
		const audit = sources && sources.audit;
		const values = profile && typeof profile === 'object'
			? (profile.values && typeof profile.values === 'object' ? profile.values : profile) : {};
		const details = audit && audit.projectDetails && typeof audit.projectDetails === 'object' ? audit.projectDetails : {};
		const statement = audit && audit.statement && typeof audit.statement === 'object' ? audit.statement : {};
		const terms = [];
		const seen = new Set();
		const add = (value, category) => {
			const term = text(value);
			if (!term || seen.has(casefold(term))) return;
			seen.add(casefold(term));
			terms.push({ term, category, pageType: '' });
		};
		const addAddress = value => {
			add(value, 'url');
			add(hostOf(text(value)), 'url');
		};

		add(values.statementOrganisationName, 'organisation');
		add(statement.organisationName, 'organisation');
		add(details.evaluationCommissioner, 'organisation');
		add(values.statementTestedBy, 'organisation');
		add(statement.testedBy, 'organisation');
		add(details['tester-department'], 'organisation');
		add(details.secondTesterDepartment, 'organisation');
		add(details['project-title'], 'service');
		add(statement.siteName, 'service');
		add(details['tester-name'], isRoleLikeName(details['tester-name']) ? 'detail' : 'person');
		add(details.secondTesterName, isRoleLikeName(details.secondTesterName) ? 'detail' : 'person');
		(Array.isArray(details.contacts) ? details.contacts : []).forEach(contact => {
			if (!contact || typeof contact !== 'object') return;
			add(contact.name, isRoleLikeName(contact.name) ? 'detail' : 'person');
			add(contact.email, 'email');
			add(contact.phone, 'phone');
			add(contact.other, 'detail');
		});
		add(values.statementEmail, 'email');
		add(statement.email, 'email');
		add(values.statementPhone, 'phone');
		add(statement.phone, 'phone');
		addAddress(details['project-url']);
		addAddress(details.applicationUrl);
		(Array.isArray(audit && audit.samplePages) ? audit.samplePages : []).forEach(page => {
			if (page && typeof page === 'object') addAddress(page.url);
		});
		return terms;
	}

	// ---- replacing ----

	const WORD_CHARACTER = new RegExp(`^${W}$`, 'u');

	function wordBefore(value, at) {
		if (at === 0) return false;
		const unit = value.charCodeAt(at - 1);
		const point = unit >= 0xDC00 && unit <= 0xDFFF && at >= 2 && (value.charCodeAt(at - 2) & 0xFC00) === 0xD800
			? value.codePointAt(at - 2) : unit;
		return WORD_CHARACTER.test(String.fromCodePoint(point));
	}

	function wordAt(value, at) {
		return at < value.length && WORD_CHARACTER.test(String.fromCodePoint(value.codePointAt(at)));
	}

	// A term as a whole word, tolerant of how its spaces were wrapped. The
	// pattern holds the words only and the edges are checked by hand, because
	// a pattern with Unicode property classes costs far more to build than a
	// plain one. Where an edge fails the search goes on one character later,
	// as a lookaround would.
	class TermMatcher {
		constructor(parts, ignoreCase) {
			this.body = new RegExp(parts.map(escapeRegExp).join('\\s+'), ignoreCase ? 'giu' : 'gu');
			this.wordStart = WORD_START.test(parts[0]);
			this.wordEnd = WORD_END.test(parts[parts.length - 1]);
		}

		// Calls visit(start, end) for each match in order until it returns true.
		scan(value, visit) {
			const body = this.body;
			body.lastIndex = 0;
			for (let match = body.exec(value); match; match = body.exec(value)) {
				const start = match.index;
				const end = start + match[0].length;
				if ((this.wordStart && wordBefore(value, start)) || (this.wordEnd && wordAt(value, end))) {
					body.lastIndex = start + (value.codePointAt(start) > 0xFFFF ? 2 : 1);
				} else if (visit(start, end)) {
					break;
				}
			}
			body.lastIndex = 0;
		}

		first(value) {
			let found = -1;
			this.scan(value, start => {
				found = start;
				return true;
			});
			return found;
		}
	}

	function termMatcher(term, ignoreCase) {
		const parts = splitWords(term);
		return parts.length ? new TermMatcher(parts, ignoreCase) : null;
	}

	function patternCandidates(value) {
		const found = [];
		for (const match of value.matchAll(email())) found.push([match.index, match.index + match[0].length, 0, match[0], 'email']);
		for (const match of value.matchAll(url())) {
			const kept = rstrip(match[0], TRAILING_PUNCTUATION);
			if (codePointLength(kept) > 4) found.push([match.index, match.index + kept.length, 1, kept, 'url']);
		}
		for (const match of value.matchAll(domain())) {
			const kept = rstrip(match[0], TRAILING_PUNCTUATION);
			if (!DOMAIN_LOOKALIKES.has(kept.toLowerCase())) found.push([match.index, match.index + kept.length, 2, kept, 'url']);
		}
		for (const match of value.matchAll(phone())) found.push([match.index, match.index + match[0].length, 3, match[0], 'phone']);
		return found.map(([start, end, priority, original, category]) => ({
			start, end, priority, original, category, source: 'pattern', pageType: '', unsure: false,
		}));
	}

	// Every occurrence of one known original: a term, a saved entry or a span
	// from the name step.
	function occurrencesOf(value, item, matcher, priority, found) {
		matcher.scan(value, (start, end) => {
			found.push(Object.assign({}, item, { start, end, priority }));
		});
	}

	function knownCandidates(value, known, priority, job) {
		const found = [];
		known.forEach(item => {
			const matcher = job.matcher(item.original, item.source !== 'model');
			if (matcher) occurrencesOf(value, item, matcher, priority, found);
		});
		return found;
	}

	function newTally() {
		return { counts: {}, used: {}, unsure: {}, kept: {}, dropped: 0, unread: 0 };
	}

	function setDefault(object, key, value) {
		if (!Object.prototype.hasOwnProperty.call(object, key)) object[key] = value;
	}

	// Replace the chosen spans and nothing else. Where two candidates
	// overlap, the higher priority wins, then the longer. Text already
	// standing as a placeholder is never replaced.
	function applyCandidates(value, candidates, registry, tally) {
		const taken = [];
		const indexOf = start => {
			let low = 0;
			let high = taken.length;
			while (low < high) {
				const middle = (low + high) >> 1;
				if (taken[middle][0] < start) low = middle + 1;
				else high = middle;
			}
			return low;
		};
		const free = (start, end) => {
			const index = indexOf(start);
			if (index < taken.length && taken[index][0] < end) return false;
			return !(index > 0 && taken[index - 1][1] > start);
		};
		const take = (start, end, candidate) => {
			taken.splice(indexOf(start), 0, [start, end, candidate]);
		};

		for (const match of value.matchAll(placeholderPattern())) take(match.index, match.index + match[0].length, null);
		const ordered = candidates.slice().sort((a, b) => (a.priority - b.priority)
			|| ((b.end - b.start) - (a.end - a.start)) || (a.start - b.start));
		ordered.forEach(candidate => {
			if (candidate.end > candidate.start && free(candidate.start, candidate.end)) take(candidate.start, candidate.end, candidate);
		});

		const out = [];
		let position = 0;
		taken.forEach(([start, end, candidate]) => {
			if (!candidate) return;
			const entry = registry.resolve(candidate.original, candidate.category, candidate.source, candidate.pageType);
			const placeholder = registry.shown(entry);
			out.push(value.slice(position, start), placeholder);
			position = end;
			tally.counts[entry.category] = (tally.counts[entry.category] || 0) + 1;
			setDefault(tally.used, entry.original, placeholder);
			if (candidate.unsure) setDefault(tally.unsure, entry.original, placeholder);
		});
		out.push(value.slice(position));
		return out.join('');
	}

	// Addresses by pattern, then the term list, then every original the
	// mapping already holds.
	function patternPassWith(known, value, registry, tally) {
		const candidates = patternCandidates(value).concat(known.candidates(value, tally));
		return applyCandidates(value, candidates, registry, tally);
	}

	function patternPass(value, terms, registry, tally, keeps) {
		return patternPassWith(new KnownTerms(new Job(), terms, keeps, registry), value, registry, tally);
	}

	// Spans found after the pattern step, applied as the Python tool applies
	// its model step's spans: only a string that stands in the text exactly is
	// acted on, and one on the keep list is left as written.
	function applySpansWith(job, value, spans, registry, tally, keeps) {
		const known = [];
		const seen = new Set();
		spans.forEach(span => {
			const original = String(span.text || '').trim();
			const length = codePointLength(original);
			if (length < 2 || length > MAX_SPAN_CHARS || !value.includes(original) || placeholderPattern().test(original)) {
				tally.dropped += 1;
				return;
			}
			if (keeps.has(casefold(original))) {
				setDefault(tally.kept, original, 'listed by the name step');
				return;
			}
			if (seen.has(original)) return;
			seen.add(original);
			known.push({ original, category: span.category, source: 'model', pageType: span.pageType || '', unsure: Boolean(span.unsure) });
		});
		return applyCandidates(value, knownCandidates(value, known, 0, job), registry, tally);
	}

	function applySpans(value, spans, registry, tally, keeps) {
		return applySpansWith(new Job(), value, spans, registry, tally, keeps);
	}

	// Where an original, or anything shaped like an address, still stands.
	// Returns [line, what] pairs in line order.
	function residualFindings(value, registry, keeps) {
		return new Checker(new Job(), registry, keeps || new Set(), []).inspect(value).pairs;
	}

	// ---- the name step ----

	// UK postcodes: outward code, a space or none, inward code. Upper case
	// only, so ordinary words and criterion numbers are never read as one.
	const POSTCODE = /(?<![\p{L}\p{N}_])(?:[A-PR-UWYZ][A-HK-Y]?\d[A-Z\d]?|[A-PR-UWYZ]\d[A-HJKPSTUW]) ?\d[ABD-HJLNP-UW-Z]{2}(?![\p{L}\p{N}_])/gu;

	// A capitalised name word: Siân, O'Neill, McAllister, Rhys-Morgan,
	// Wiśniewski. Initials stand with a full stop: P. or J.R.
	const NAME_WORD = "(?:(?:Mc|Mac|O['’]|D['’]|Fitz)?\\p{Lu}[\\p{Ll}\\p{M}]+(?:[-'’]\\p{Lu}[\\p{Ll}\\p{M}]+)*)";
	const INITIAL = '(?:\\p{Lu}\\.\\s?)';
	const NAME_GROUP = `(?:${INITIAL}{1,2}${NAME_WORD}|${NAME_WORD}(?:[ \\t]${NAME_WORD}){0,3})`;
	const BEFORE = '(?<![\\p{L}\\p{N}_\\-’\'.])';
	const AFTER = '(?![\\p{L}\\p{N}_])';

	const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'professor', 'councillor', 'cllr', 'sir', 'dame',
		'lady', 'lord', 'rev', 'revd', 'reverend', 'father', 'sister', 'rabbi', 'imam']);
	const TITLE_PATTERN = new RegExp(`${BEFORE}(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Professor|Councillor|Cllr|Sir|Dame|Lady|Lord|Revd?|Reverend|Rabbi|Imam)\\.?[ \\t]+(${NAME_GROUP})${AFTER}`, 'gu');

	// Job words that can stand before a name, in a list or after a comma.
	const ROLE_WORDS = new Set(['group', 'station', 'watch', 'area', 'manager', 'head', 'officer', 'director', 'chief', 'senior',
		'lead', 'principal', 'deputy', 'assistant', 'associate', 'executive', 'team', 'service', 'project', 'product',
		'programme', 'content', 'web', 'digital', 'accessibility', 'data', 'protection', 'chair', 'vice', 'editor',
		'developer', 'designer', 'engineer', 'tester', 'auditor', 'consultant', 'coordinator', 'co-ordinator',
		'administrator', 'adviser', 'advisor', 'analyst', 'librarian', 'clerk', 'secretary', 'owner', 'of', 'the']);
	const ROLE_BEFORE_COMMA = new RegExp(`\\b(?:${['manager', 'developer', 'officer', 'director', 'chair', 'lead', 'coordinator',
		'co-ordinator', 'editor', 'engineer', 'designer', 'tester', 'auditor', 'consultant', 'librarian', 'administrator', 'adviser',
		'advisor', 'assistant', 'analyst', 'clerk', 'secretary', 'owner', 'colleague']
		.map(word => `[${word[0]}${word[0].toUpperCase()}]${word.slice(1)}`).join('|')}),[ \\t]+(${NAME_GROUP})${AFTER}`, 'gu');

	// Words a person does in a report's prose, after their name.
	const PERSON_VERBS = 'said|says|asked|noted|reported|confirmed|explained|suggested|arranged|observed|agreed|wrote|replied|added|'
		+ 'mentioned|recommended|retested|emailed|phoned|recalled|commented|described|found|chaired|attended|joined';
	const VERB_AFTER = new RegExp(`${BEFORE}(${NAME_GROUP})(?:,[ \\t]+who\\b|[ \\t]+who\\b|[ \\t]+(?:${PERSON_VERBS})\\b|[ \\t]+from[ \\t]+(?:the|our)\\b)`, 'gu');
	// Labels and phrases after which a name follows.
	const CUE_BEFORE = new RegExp('(?:\\b(?:Prepared|Reviewed|Approved|Written|Checked|Tested|Authored|Signed|Owner|Author|Contact|From|To|Cc|Attendee|Attendees|Present|Apologies|Distribution|Chair)[ \\t]*:'
		+ '|\\b(?:chaired|attended|led|run|presented|carried out|prepared|reviewed|approved|written|tested|signed off|supported|raised|sent|reported)[ \\t]+by'
		+ '|\\b(?:[Cc]ontact|[Mm]embers|[Hh]i|[Hh]ello|[Dd]ear)'
		+ `)[ \\t]+(${NAME_GROUP})${AFTER}`, 'gu');
	// A sign-off: the name on the line after "Best wishes," and its kin.
	const SIGN_OFF = new RegExp(`(?:^|\\n)[ \\t]*(?:Best wishes|Kind regards|Best regards|Regards|Many thanks|Thanks|Thank you|Yours sincerely|Yours faithfully|Cheers),?[ \\t]*\\r?\\n[ \\t]*(${NAME_GROUP})[ \\t]*(?=\\r?\\n|$)`, 'gu');

	// Organisation names end in one of these words.
	const ORGANISATION_ENDINGS = 'Ltd|Limited|plc|PLC|LLP|LLC|Inc|Council|Trust|University|College|Academy|School|Association|'
		+ 'Group|Systems|Software|Solutions|Partnership|Foundation|Society|Consulting|Technologies|Digital Ltd';
	const ORGANISATION = new RegExp(`${BEFORE}((?:${NAME_WORD}|\\p{Lu}{2,}|&|and|of)(?:[ \\t]+(?:${NAME_WORD}|\\p{Lu}{2,}|&|and|of)){0,4}[ \\t]+(?:${ORGANISATION_ENDINGS}))${AFTER}`, 'gu');

	// Last words that make a capitalised run a place, a page or a product
	// rather than a person.
	const NOT_A_PERSON_ENDING = new Set(['road', 'street', 'lane', 'house', 'hall', 'gallery', 'garden', 'gardens', 'park', 'centre',
		'square', 'avenue', 'way', 'close', 'drive', 'court', 'row', 'wynd', 'place', 'building', 'library', 'station',
		'hospital', 'school', 'college', 'university', 'council', 'trust', 'service', 'services', 'team', 'office',
		'offices', 'portal', 'search', 'online', 'page', 'pages', 'form', 'app', 'website', 'site', 'union', 'centre',
		'ltd', 'limited', 'plc', 'group', 'systems', 'software', 'academy', 'association', 'department', 'unit',
		'professional', 'naturallyspeaking', 'reader', 'results', 'record', 'us', 'times', 'content', 'value', 'visible',
		'support', 'desk', 'admissions', 'finance', 'estates', 'marketing', 'communications', 'resources', 'operations']);
	// Capitalised words that start sentences, headings and labels and are
	// never a person on their own.
	const NEVER_A_NAME = new Set(['the', 'this', 'that', 'these', 'those', 'there', 'their', 'they', 'we', 'our', 'you', 'your',
		'he', 'she', 'his', 'her', 'it', 'its', 'i', 'a', 'an', 'and', 'but', 'or', 'if', 'when', 'where', 'what', 'which',
		'who', 'how', 'why', 'all', 'some', 'most', 'many', 'each', 'every', 'both', 'no', 'not', 'nobody', 'everyone',
		'someone', 'anyone', 'staff', 'users', 'testing', 'testers', 'tester', 'auditor', 'auditors', 'issue', 'issues',
		'finding', 'findings', 'page', 'pages', 'site', 'website', 'service', 'team', 'monday', 'tuesday', 'wednesday',
		'thursday', 'friday', 'saturday', 'sunday', 'january', 'february', 'march', 'april', 'may', 'june', 'july',
		'august', 'september', 'october', 'november', 'december', 'subject', 're', 'fw', 'fwd', 'tel', 'email', 'phone',
		'mobile', 'web', 'next', 'actions', 'action', 'appendix', 'section', 'table', 'figure', 'version', 'scope',
		'summary', 'sample', 'apologies', 'present', 'attendees', 'distribution', 'chair', 'regards', 'thanks',
		'wishes', 'best', 'kind', 'many', 'please', 'contact', 'person', 'organisation', 'place', 'detail', 'url']);

	// Given names common in the UK, across the communities that live here.
	// Lower case and without accents; looked up the same way.
	const GIVEN_NAMES = new Set((
		// English, Scottish, Welsh, Irish and Cornish
		'aaron abbie abigail adam adrian agnes aidan ailsa aimee alan alastair alasdair albert alex alexander alexandra alexis '
		+ 'alfie alfred alice alison alistair amanda amelia amy andrea andrew andy angela angus anita ann anna anne annie anthony '
		+ 'archie arthur ashley audrey barbara barry beatrice becky ben benjamin bernard beth bethan bethany betty beverley '
		+ 'bill billy bobby brenda brian bridget bryony callum calum cameron carl carla carol caroline carys catherine catriona '
		+ 'charlie charlotte chloe chris christine christopher claire clare colin connor conor craig dafydd daisy dale damian '
		+ 'daniel danielle darren dave david dawn dean debbie deborah declan denise dennis derek diana diane dominic donald '
		+ 'donna dorothy douglas duncan dylan edward eileen eilidh elaine eleanor elin elizabeth ella ellie elliot emily emma '
		+ 'eric erin euan evan evie ewan fergus ffion fiona finlay finn fraser freddie freya gareth garry gary gavin gemma '
		+ 'geoffrey george georgia geraint gethin gillian gordon graham hamish hannah harriet harry harvey hayley heidi helen '
		+ 'henry hollie holly howard hugh hywel iain ian imogen iona isaac isabel isabella isla isobel ivan jack jackie jacob '
		+ 'jake james jamie jan jane janet jasmine jason jean jenna jennifer jenny jeremy jessica jill jim jo joan joanna '
		+ 'joanne jodie joe joel john jonathan jordan joseph josh joshua joyce judith julia julian julie justin karen kate '
		+ 'katherine kathleen kathryn katie kayleigh keith kelly kenneth kerry kevin kieran kim kirsty kirsten laura lauren '
		+ 'leah lee leanne leo lewis liam linda lindsay lisa lorna lorraine louis louise lowri lucy luke lydia lynn lynne '
		+ 'maisie malcolm margaret maria marian marie marion mark martin martyn mary matthew maureen megan melanie michael '
		+ 'michelle mike mildred millie molly morag morgan nathan neil nia nicholas nicola nigel niamh oliver olivia oscar '
		+ 'owain owen pamela patricia patrick paul paula pauline peter philip phoebe phillip rachel rebecca rhian rhiannon '
		+ 'rhodri rhys richard rob robert robyn rodney roger ronan rory rosie ross ruaridh ruairidh russell ruth ryan sally sam '
		+ 'samantha samuel sandra sarah scott sean shane sharon shaun sheila shirley sian simon sinead siobhan sophie stacey '
		+ 'stephanie stephen steven stewart stuart susan suzanne tamsin tanya teresa terry thomas tim timothy toby tom tony '
		+ 'tracey tracy trevor tristan vanessa vicky victor vincent wayne wendy william zoe aoife aisling ciara ciaran cormac '
		+ 'darragh eamon eoin fionnuala grainne oisin padraig roisin seamus sorcha una '
		// South Asian
		+ 'aarav aarti abdul abdullah aditya ahmed aisha akash amandeep amar amir amit amrit anil anjali ankit arjun asha '
		+ 'ashok bilal deepak dev dilip farah farhan gurpreet harjit harpreet harvinder hassan imran indira jasbir jaspreet '
		+ 'javed kamal kiran krishna kuldeep lakshmi mandeep manoj meena mohammed mohammad muhammad nadia naveen neha nikhil '
		+ 'nisha omar pooja prakash pradeep priya priyanka rahul raj rajesh rajinder ramesh ranjit ravi ravinder rohan rukhsana '
		+ 'sachin sajid salma sameer sana sandeep sanjay sarita shabana shahid shazia shreya simran sonia sunil sunita suresh '
		+ 'tariq usha vijay vikram yasmin zainab zara rumana nasrin shamima tahmina farzana jahanara rahima '
		// African and Caribbean
		+ 'abena abimbola adaeze adebayo adeola ade akua ama amara babajide chidi chiamaka chinedu chioma chukwuemeka delroy '
		+ 'efua emeka esi femi folake funke funmilayo ifeoma kemi kofi kojo kwabena kwame kwaku kwasi ngozi nkechi nnamdi '
		+ 'obinna olu olumide oluwaseun seun segun tayo temi tendai tunde uche yaw yetunde winston marcia desmond leroy '
		+ 'abdi abdirahman abdullahi amina faduma halima hodan hussein ifrah khadija mohamud ayaan sahra '
		// East and South-East Asian
		+ 'chen hui jun li lin ling mei min ming wei xin yan ying yu zhang hiroshi yuki kenji akiko thanh huong minh linh anh '
		+ 'trang duc hoa tuan ngoc '
		// European, Middle Eastern and Turkish
		+ 'agnieszka aleksandra anna andrzej katarzyna krzysztof lukasz magdalena marek marta michal piotr tomasz wojciech '
		+ 'lukas jonas tomas ruta egle ieva andrei ioana ionela mihai elena alexandru cristina bogdan dimitra eleni giorgos '
		+ 'nikos maria giulia marco luca francesca matteo sofia lucas joao ana pedro miguel carlos javier lucia pablo '
		+ 'ahmet mehmet mustafa deniz elif zeynep emre ayse fatima layla yusuf ali hamza khalid noor rania samir youssef '
		+ 'karim leila mariam bishnu sita gita ramesh binod'
	).split(/\s+/).filter(Boolean));
	// Given names that are also everyday words, accepted only beside a
	// surname, never on their own.
	const COMMON_WORD_NAMES = new Set(['will', 'mark', 'grace', 'rose', 'hope', 'faith', 'joy', 'may', 'june', 'april', 'summer',
		'autumn', 'bill', 'pat', 'sue', 'guy', 'frank', 'dawn', 'eve', 'holly', 'ivy', 'lily', 'ruby', 'amber', 'jade', 'pearl',
		'iris', 'heather', 'daisy', 'poppy', 'violet', 'hazel', 'robin', 'victoria', 'florence', 'jordan', 'dean', 'grant',
		'max', 'miles', 'christian', 'jack', 'ali', 'li', 'lin', 'min', 'yu', 'an', 'jo', 'jan', 'kim', 'lee', 'ade', 'dev',
		'sam', 'tim', 'tom', 'rob', 'olu', 'sita', 'gita', 'anna', 'maria', 'chen', 'ling', 'yan', 'jun', 'hui', 'ming']);
	COMMON_WORD_NAMES.forEach(name => GIVEN_NAMES.add(name));

	function plain(word) {
		return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	}

	function nameWords(group) {
		return group.split(/[ \t]+/).filter(Boolean);
	}

	function isInitial(word) {
		return /^\p{Lu}\.$/u.test(word) || /^(?:\p{Lu}\.){2,}$/u.test(word);
	}

	// Strip job words from the front of a capitalised run, and refuse a run
	// that names a place, a page or a product.
	function personPart(group) {
		let words = nameWords(group.replace(/\.(?=\S)/g, '. '));
		while (words.length && (TITLES.has(words[0].replace(/\.$/, '').toLowerCase())
			|| (ROLE_WORDS.has(words[0].toLowerCase()) && !GIVEN_NAMES.has(plain(words[0]))))) words = words.slice(1);
		if (!words.length) return '';
		const tail = words[words.length - 1];
		if (NOT_A_PERSON_ENDING.has(tail.toLowerCase())) return '';
		if (ROLE_WORDS.has(tail.toLowerCase()) && !GIVEN_NAMES.has(plain(tail))) return '';
		if (words.every(word => isInitial(word))) return '';
		if (words.length === 1 && NEVER_A_NAME.has(words[0].toLowerCase())) return '';
		if (words.some(word => NEVER_A_NAME.has(word.toLowerCase()) && !GIVEN_NAMES.has(plain(word)))) return '';
		// Take the run back out of the text exactly as it was written.
		const first = group.indexOf(words[0].replace(/\.$/, ''));
		return first === -1 ? '' : group.slice(first).trim();
	}

	const GROUP_IN_TEXT = new RegExp(`${BEFORE}${NAME_GROUP}${AFTER}`, 'gu');
	const LIST_SEPARATOR = /^(?:[ \t]*(?:\([^()\n]{0,30}\))?[ \t]*(?:,|;|,?[ \t]+and|,?[ \t]+&)[ \t]+)$/u;

	// Detected names, organisations and postcodes, as spans for applySpans.
	function detectSpansWith(table, value) {
		table.sync();
		const masked = value.replace(placeholderPattern(), match => match.startsWith('[Person') ? '\u0001'.repeat(match.length) : '\u0000'.repeat(match.length));
		const spans = [];
		const persons = new Set();
		const addPerson = group => {
			const part = personPart(group);
			if (part && !persons.has(part)) persons.add(part);
		};

		for (const match of masked.matchAll(TITLE_PATTERN)) addPerson(match[1]);
		for (const match of masked.matchAll(ROLE_BEFORE_COMMA)) addPerson(match[1]);
		for (const match of masked.matchAll(VERB_AFTER)) addPerson(match[1]);
		for (const match of masked.matchAll(CUE_BEFORE)) addPerson(match[1]);
		for (const match of masked.matchAll(SIGN_OFF)) addPerson(match[1]);

		// A capitalised run that starts with a given name is a person, unless
		// it ends like a place; a given name alone is one too, unless it is
		// also an everyday word.
		const groups = [...masked.matchAll(GROUP_IN_TEXT)].map(match => ({ start: match.index, end: match.index + match[0].length, text: match[0] }));
		groups.forEach(group => {
			const words = nameWords(group.text);
			const firstName = words.findIndex(word => GIVEN_NAMES.has(plain(word)));
			if (firstName === -1) return;
			const run = words.slice(firstName);
			if (NOT_A_PERSON_ENDING.has(run[run.length - 1].toLowerCase())) return;
			if (run.length === 1 && COMMON_WORD_NAMES.has(plain(run[0]))) return;
			addPerson(run.join(' '));
		});

		// In a list of names – "A, B and C" – one person makes the others
		// people too. A [Person n] placeholder counts as a person.
		const isPersonGroup = group => group.text.includes('\u0001') || persons.has(personPart(group.text));
		const items = [...masked.matchAll(new RegExp(`\\u0001+|${BEFORE}${NAME_GROUP}${AFTER}`, 'gu'))]
			.map(match => ({ start: match.index, end: match.index + match[0].length, text: match[0] }));
		// Two items need "and" between them, so "Head of Collections, Dr Lucas
		// Ferreira" is not read as a list; a job title in front of an item
		// must leave a full name behind it.
		let run = [];
		let joined = false;
		const closeRun = () => {
			if ((run.length >= 3 || (run.length === 2 && joined)) && run.some(isPersonGroup)) {
				run.forEach(item => {
					if (item.text.includes('\u0001')) return;
					const part = personPart(item.text);
					const words = nameWords(item.text);
					if (part && (part === item.text.trim() || nameWords(part).length >= 2 || !ROLE_WORDS.has(words[0].toLowerCase()))) addPerson(item.text);
				});
			}
			run = [];
			joined = false;
		};
		items.forEach(item => {
			const previous = run[run.length - 1];
			const between = previous ? masked.slice(previous.end, item.start) : '';
			if (previous && LIST_SEPARATOR.test(between)) {
				run.push(item);
				if (/\b(?:and)\b|&/.test(between)) joined = true;
			} else { closeRun(); run = [item]; }
		});
		closeRun();

		// Part of a longer name – "Owusu" beside "Ama Owusu" – is left for
		// aliasPass, so it shares that name's placeholder.
		const found = [...persons].map(name => splitWords(name));
		const partOfLonger = person => {
			const words = splitWords(person);
			return found.some(name => name.length > words.length && words.every(word => name.includes(word))) || table.hasLonger(words);
		};
		persons.forEach(person => {
			if (!partOfLonger(person)) spans.push({ text: person, category: 'person', pageType: '', unsure: false });
		});
		for (const match of masked.matchAll(ORGANISATION)) {
			const words = nameWords(match[1]);
			while (words.length && /^(?:and|of|&|The)$/.test(words[0])) words.shift();
			if (words.length >= 2) spans.push({ text: match[1].slice(match[1].indexOf(words[0])), category: 'organisation', pageType: '', unsure: false });
		}
		for (const match of masked.matchAll(POSTCODE)) spans.push({ text: match[0], category: 'place', pageType: '', unsure: false });
		return spans;
	}

	// The parts of a person's name that can stand for the person on their
	// own: every run of its words shorter than the whole name, longest first,
	// bar a run with an initial in it, one that starts with a title or a
	// lower-case letter, and a lone word that is also an everyday word.
	const ROLE_CONTACT_WORDS = new Set([
		'accessibility', 'disability', 'inclusion', 'digital', 'web', 'online', 'portal',
		'compliance', 'governance', 'feedback', 'enquiry', 'enquiries', 'inquiry', 'inquiries',
		'complaint', 'complaints', 'contact', 'contacts', 'desk', 'helpdesk', 'mailbox', 'inbox',
		'support', 'service', 'services', 'team', 'unit', 'office', 'department', 'division',
		'committee', 'group', 'board', 'champion', 'coordinator', 'representative', 'specialist',
		'advisor', 'adviser', 'administrator', 'admin', 'lead', 'officer', 'manager',
	]);

	function isNonPersonWord(word) {
		const folded = plain(word);
		return ROLE_WORDS.has(folded) || NOT_A_PERSON_ENDING.has(folded)
			|| NEVER_A_NAME.has(folded) || ROLE_CONTACT_WORDS.has(folded);
	}

	function isRoleLikeName(raw) {
		const words = splitWords(raw).map(word => word.replace(/[,;:]+$/, '')).filter(Boolean);
		const core = words.filter(word => !TITLES.has(plain(word).replace(/\.$/, '')));
		if (!core.length) return false;
		if (core.every(isNonPersonWord)) return true;
		const last = plain(core[core.length - 1]);
		return core.length >= 2 && (ROLE_WORDS.has(last) || NOT_A_PERSON_ENDING.has(last) || ROLE_CONTACT_WORDS.has(last));
	}

	function nameParts(original) {
		const words = splitWords(original).map(word => word.replace(/[,;:]+$/, ''));
		const parts = [];
		for (let size = words.length - 1; size >= 1; size -= 1) {
			for (let start = 0; start + size <= words.length; start += 1) {
				const slice = words.slice(start, start + size);
				const part = slice.join(' ');
				const folded = plain(slice[0]);
				if (slice.some(word => isInitial(word)) || codePointLength(part) < 2 || !/^\p{Lu}/u.test(part)
					|| TITLES.has(folded.replace(/\.$/, ''))) continue;
				if (size === 1 && (COMMON_WORD_NAMES.has(folded) || NEVER_A_NAME.has(folded))) continue;
				const keepSingleGivenName = size === 1 && GIVEN_NAMES.has(folded) && !COMMON_WORD_NAMES.has(folded);
				if (!keepSingleGivenName && slice.every(isNonPersonWord)) continue;
				parts.push(part);
			}
		}
		return parts;
	}

	function detectSpans(value, registry) {
		return detectSpansWith(new NameTable(registry, new Set()), value);
	}

	// The parts of each person's name – a surname, a given name on its own,
	// or two words of a longer name – that the text still holds, as
	// spellings of the same placeholder. A lone part that is also an
	// everyday word is left alone.
	function aliasPassWith(table, value, tally) {
		table.sync();
		table.syncAliases(tally);
		const claimed = new Set();
		const parts = [];
		table.aliasIndex.candidates(fragmentText(value)).forEach(id => {
			const item = table.aliasParts[id];
			if (table.originals.has(item.part) || claimed.has(item.part)) return;
			if (table.job.matcher(item.part, false).first(value) === -1) return;
			claimed.add(item.part);
			parts.push(item);
		});
		if (!parts.length) return value;
		parts.forEach(({ part, entry }) => table.registry.alias(part, entry));
		const known = parts.map(({ part, entry }) => ({ original: part, category: entry.category, source: 'model', pageType: '', unsure: false }));
		return applyCandidates(value, knownCandidates(value, known, 0, table.job), table.registry, tally);
	}

	function aliasPass(value, registry, tally, keeps) {
		return aliasPassWith(new NameTable(registry, keeps), value, tally);
	}

	// ---- work shared by the strings of one job ----

	// A term can only match where its text stands, in some letter case, so a
	// table of short ASCII fragments finds the terms worth running a pattern
	// for. The long s and the Kelvin sign are the only non-ASCII letters that
	// the case-insensitive patterns match with an ASCII letter. A term with no
	// such fragment is always worth running.
	const FRAGMENT_LENGTH = 3;
	const ASCII_ONLY = /^\p{ASCII}+$/u;

	function fragmentText(value) {
		return value.toLowerCase().replace(/\u017F/g, 's');
	}

	// The matchers of one job, built once each. Nothing outlives the job.
	class Job {
		constructor() {
			this.matchers = new Map();
		}

		matcher(term, ignoreCase) {
			const key = `${ignoreCase ? 'i' : 'c'}${term}`;
			if (!this.matchers.has(key)) this.matchers.set(key, termMatcher(term, ignoreCase));
			return this.matchers.get(key);
		}

		// A string of RESIDUE_SUBSTRING_LENGTH or more must not survive in any form,
		// so it is looked for as a substring.
		residual(original, ignoreCase) {
			const key = `r${ignoreCase ? 'i' : 'c'}${original}`;
			if (!this.matchers.has(key)) {
				let matcher;
				if (codePointLength(original) >= RESIDUE_SUBSTRING_LENGTH) {
					const pattern = new RegExp(splitWords(original).map(escapeRegExp).join('\\s+'), ignoreCase ? 'iu' : 'u');
					matcher = { first: value => { const match = pattern.exec(value); return match ? match.index : -1; } };
				} else {
					matcher = termMatcher(original, ignoreCase);
				}
				this.matchers.set(key, matcher);
			}
			return this.matchers.get(key);
		}
	}

	// Ids of the terms whose fragment stands in a text, in id order.
	class FragmentIndex {
		constructor() {
			this.byFragment = new Map();
			this.always = [];
			this.needles = [];
			this.stamps = [];
			this.stamp = 0;
		}

		addAlways(id) {
			this.always.push(id);
		}

		// Every all-ASCII word of the term must stand in the text whole.
		needlesOf(id, parts) {
			this.needles[id] = parts.map(part => part.toLowerCase()).filter(part => ASCII_ONLY.test(part));
		}

		// Files the term under its least shared fragment; a term with no words
		// is not filed.
		add(id, term) {
			const parts = splitWords(term);
			if (!parts.length) return;
			this.needlesOf(id, parts);
			let best = null;
			let bestLoad = 0;
			parts.forEach(part => {
				const lowered = part.toLowerCase();
				for (let at = 0; at + FRAGMENT_LENGTH <= lowered.length; at += 1) {
					const fragment = lowered.slice(at, at + FRAGMENT_LENGTH);
					if (!ASCII_ONLY.test(fragment)) continue;
					const list = this.byFragment.get(fragment);
					const load = list ? list.length : 0;
					if (best === null || load < bestLoad) {
						best = fragment;
						bestLoad = load;
					}
				}
			});
			if (best === null) {
				this.always.push(id);
			} else if (this.byFragment.has(best)) {
				this.byFragment.get(best).push(id);
			} else {
				this.byFragment.set(best, [id]);
			}
		}

		// `text` has been through fragmentText.
		candidates(text) {
			this.stamp += 1;
			const found = [];
			const take = id => {
				if (this.stamps[id] === this.stamp) return;
				this.stamps[id] = this.stamp;
				if (this.needles[id] && !this.needles[id].every(needle => text.includes(needle))) return;
				found.push(id);
			};
			this.always.forEach(take);
			for (let at = 0; at + FRAGMENT_LENGTH <= text.length; at += 1) {
				const list = this.byFragment.get(text.slice(at, at + FRAGMENT_LENGTH));
				if (list) list.forEach(take);
			}
			return found.sort((a, b) => a - b);
		}
	}

	// The terms and saved originals the pattern step replaces, in the order the
	// step lists them, kept in step with a mapping that only grows.
	class KnownTerms {
		constructor(job, terms, keeps, registry) {
			this.job = job;
			this.keeps = keeps;
			this.registry = registry;
			this.cursor = 0;
			this.seen = new Set();
			this.known = [];
			this.knownIndex = new FragmentIndex();
			this.kept = [];
			this.keptIndex = new FragmentIndex();
			(terms || []).forEach(({ term, category, pageType }) => {
				const folded = casefold(term);
				if (this.seen.has(folded) || keeps.has(folded)) return;
				this.seen.add(folded);
				this.addKnown({ original: term, category, source: 'terms', pageType: pageType || '', unsure: false });
			});
		}

		addKnown(item) {
			this.knownIndex.add(this.known.length, item.original);
			this.known.push(item);
		}

		sync() {
			const entries = this.registry.entries;
			for (; this.cursor < entries.length; this.cursor += 1) {
				const entry = entries[this.cursor];
				const folded = casefold(entry.original);
				if (entry.source === 'pattern' || this.seen.has(folded)) continue;
				this.seen.add(folded);
				if (this.keeps.has(folded)) {
					this.keptIndex.add(this.kept.length, entry.original);
					this.kept.push(entry);
				} else {
					this.addKnown({ original: entry.original, category: entry.category, source: entry.source, pageType: '', unsure: false });
				}
			}
		}

		candidates(value, tally) {
			this.sync();
			const text = fragmentText(value);
			this.keptIndex.candidates(text).forEach(id => {
				const entry = this.kept[id];
				if (this.job.matcher(entry.original, entry.source !== 'model').first(value) !== -1) {
					setDefault(tally.kept, entry.original, 'in the saved mapping');
				}
			});
			const found = [];
			this.knownIndex.candidates(text).forEach(id => {
				const item = this.known[id];
				occurrencesOf(value, item, this.job.matcher(item.original, item.source !== 'model'), 4, found);
			});
			return found;
		}
	}

	// What the name step reads from a mapping that only grows: every original,
	// the words of each person's name, and the parts of those names that may
	// still stand alone in a text.
	class NameTable {
		constructor(registry, keeps, job) {
			this.registry = registry;
			this.keeps = keeps;
			this.job = job || new Job();
			this.cursor = 0;
			this.originals = new Set();
			this.names = [];
			this.byWord = new Map();
			this.aliasCursor = 0;
			this.aliasParts = [];
			this.aliasIndex = new FragmentIndex();
		}

		sync() {
			const entries = this.registry.entries;
			for (; this.cursor < entries.length; this.cursor += 1) {
				const entry = entries[this.cursor];
				this.originals.add(entry.original);
				if (entry.category !== 'person') continue;
				const words = splitWords(entry.original);
				this.names.push(words);
				new Set(words).forEach(word => {
					if (this.byWord.has(word)) this.byWord.get(word).push(words);
					else this.byWord.set(word, [words]);
				});
			}
		}

		// Whether a mapped person's name is longer than `words` and holds them all.
		hasLonger(words) {
			const names = words.length ? this.byWord.get(words[0]) || [] : this.names;
			return names.some(name => name.length > words.length && words.every(word => name.includes(word)));
		}

		// The parts of each new person entry that the text could still hold.
		// A part on the keep list is noted as kept; a part the mapping holds
		// already is left out.
		syncAliases(tally) {
			const entries = this.registry.entries;
			for (; this.aliasCursor < entries.length; this.aliasCursor += 1) {
				const entry = entries[this.aliasCursor];
				if (entry.category !== 'person') continue;
				nameParts(entry.original).forEach(part => {
					if (this.originals.has(part)) return;
					if (this.keeps.has(casefold(part))) {
						setDefault(tally.kept, part, 'listed by the name step');
						return;
					}
					this.aliasIndex.add(this.aliasParts.length, part);
					this.aliasParts.push({ part, entry });
				});
			}
		}
	}

	// The survivor check: every saved original and listed term that stands in
	// a text, and anything shaped like an address or a postcode.
	class Checker {
		constructor(job, registry, keeps, terms) {
			this.job = job;
			this.checks = [];
			this.index = new FragmentIndex();
			const add = (original, ignoreCase, entry) => {
				const id = this.checks.length;
				this.checks.push({ original, ignoreCase, entry });
				if (splitWords(original).length) this.index.add(id, original);
				else if (codePointLength(original) >= RESIDUE_SUBSTRING_LENGTH) this.index.addAlways(id);
			};
			registry.entries.forEach(entry => {
				if (entry.source !== 'pattern' && keeps.has(casefold(entry.original))) return;
				add(entry.original, entry.source !== 'model', entry);
			});
			terms.forEach(({ term }) => {
				if (!keeps.has(casefold(term))) add(term, true, null);
			});
		}

		// The line of each finding, in line order, and the listed terms found.
		inspect(value) {
			const masked = value.replace(placeholderPattern(), match => '\u0000'.repeat(match.length));
			const found = new Map();
			const listed = [];
			const lineOf = position => masked.slice(0, position).split('\n').length;
			const note = (line, what) => found.set(`${line}\u0000${what}`, [line, what]);

			this.index.candidates(fragmentText(masked)).forEach(id => {
				const { original, ignoreCase, entry } = this.checks[id];
				const matcher = this.job.residual(original, ignoreCase);
				const at = matcher ? matcher.first(masked) : -1;
				if (at === -1) return;
				if (entry) note(lineOf(at), `an original mapped to ${entry.placeholder}`);
				else listed.push({ line: lineOf(at), what: 'a listed term' });
			});
			[['an email address', email()], ['a web address', url()], ['a telephone number', phone()]].forEach(([label, pattern]) => {
				for (const match of masked.matchAll(pattern)) note(lineOf(match.index), label);
			});
			for (const match of masked.matchAll(domain())) {
				if (!DOMAIN_LOOKALIKES.has(rstrip(match[0], TRAILING_PUNCTUATION).toLowerCase())) note(lineOf(match.index), 'a web address');
			}
			const pairs = [...found.values()].sort((a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
			return { pairs, listed, masked };
		}

		survivors(value) {
			const { pairs, listed, masked } = this.inspect(value);
			const found = pairs.map(([line, what]) => ({ line, what }));
			listed.forEach(item => found.push(item));
			for (const match of masked.matchAll(POSTCODE)) found.push({ line: masked.slice(0, match.index).split('\n').length, what: 'a postcode' });
			return found;
		}
	}

	// ---- whole jobs ----

	// Every listed term, saved original and address that survives, plus any
	// postcode, as { line, what } items.
	function survivors(value, registry, options) {
		return new Checker(new Job(), registry, keepSet(options && options.keeps), (options && options.terms) || []).survivors(value);
	}

	// Redact several documents as one job with one mapping. `options`:
	// profile and audit seed the term list; terms (parsed) and keeps (strings)
	// add to it; entries carries an earlier mapping on; names: false stops
	// after the pattern step, as the Python tool's --no-ai does.
	function redactDocuments(texts, options) {
		const settings = options || {};
		const keeps = keepSet(settings.keeps);
		const terms = seedTerms({ profile: settings.profile, audit: settings.audit }).concat(settings.terms || []);
		const registry = settings.registry || createRegistry(settings.entries || [], { blankPages: settings.blankPages });
		const tally = newTally();
		const job = new Job();
		const known = new KnownTerms(job, terms, keeps, registry);
		const table = new NameTable(registry, keeps, job);
		const redacted = texts.map(original => {
			let result = patternPassWith(known, String(original), registry, tally);
			if (settings.names !== false) {
				result = applySpansWith(job, result, detectSpansWith(table, result), registry, tally, keeps);
				result = aliasPassWith(table, result, tally);
			}
			return result;
		});
		const checker = new Checker(job, registry, keeps, terms);
		return {
			texts: redacted,
			registry,
			tally,
			terms,
			survivors: redacted.map(result => checker.survivors(result)),
		};
	}

	function redactText(original, options) {
		const result = redactDocuments([original], options);
		return { text: result.texts[0], registry: result.registry, tally: result.tally, terms: result.terms, survivors: result.survivors[0] };
	}

	return Object.freeze({
		MAP_FORMAT,
		MAP_VERSION,
		MAP_WARNING,
		CATEGORY_LABELS,
		casefold,
		parseTerm,
		parseTerms,
		termsText,
		keepSet,
		seedTerms,
		nameParts,
		createRegistry,
		readMap,
		mapDocument,
		newTally,
		patternPass,
		detectSpans,
		applySpans,
		aliasPass,
		residualFindings,
		survivors,
		redactDocuments,
		redactText,
	});
}));
