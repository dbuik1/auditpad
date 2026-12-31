/* Auditpad – a donor's finished audits, prepared as training text.

   An auditor chooses a folder of their own saved audits. This module takes
   only the text a fixed preset allows, replaces the people, organisations
   and websites in it with placeholders, searches the result for every
   original, and hands back plain values for the page to show and to write
   out. Nothing is read from a page, sent anywhere, stored or downloaded
   here, and nothing leaves a trace of the machine, the file names or the
   audit titles: the same input gives the same training set, byte for byte.

   The preset is an allow-list. A field it does not name is dropped, so a
   field added to audits later cannot reach the training set. Fields that
   hold a code from a closed set (a criterion number, a severity, an answer,
   a question id, an element type) travel only when the value is a member of
   the Workbench's own list for that set, read from the Workbench's own data;
   a value outside its set, or any set that cannot be reached, drops the
   value. Members are never redacted: they cannot hold a name, and a name
   that equals one must not rewrite the label. Every other string travels
   only as redacted text.

   Before redaction, invisible format characters are removed from carried
   text and from the names, and text shaped like one of the redaction
   module's placeholders has its square brackets turned round, so donor text
   is always ordinary text. The search for surviving originals runs on every
   redacted string and on the written form of the whole set, ignores case
   and also finds a several-word name joined by a hyphen, an underscore or
   nothing. While any original survives there is no training set.

   Pure, so it runs in the page and in Node smokes. UMD: browser global
   `WorkbenchTrainingPrep`, module in Node
   (tests/js/smoke_workbench_training_prep.js). The question bank, the
   criterion catalogue and the report content contract are optional
   dependencies: a set whose source is not loaded carries nothing. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		const optional = name => {
			try {
				return require(name);
			} catch (error) {
				return null;
			}
		};
		module.exports = factory(require('./workbench-redaction.js'), require('./workbench-audit-schema.js'), {
			bank: optional('./question-bank.js'),
			utils: optional('./workbench-utils.js'),
			contract: optional('./report-content-contract.js'),
		});
	} else {
		root.WorkbenchTrainingPrep = factory(root.WorkbenchRedaction, root.WorkbenchAuditSchema, {
			bank: root.AuditQuestionBank,
			utils: root.WorkbenchUtils,
			contract: root.FettleReportContentContract,
		});
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Redaction, AuditSchema, sources) {
	'use strict';

	if (!Redaction || !AuditSchema) {
		throw new Error('workbench-training-prep.js needs workbench-redaction.js and workbench-audit-schema.js loaded first');
	}

	const FORMAT = 'fettle-training-set';
	const VERSION = 1;

	// The written fields each record carries, in output order.
	const CHECK_TEXT = Object.freeze(['observed', 'impact', 'expected', 'recommendation', 'details', 'naReason', 'browserNote', 'reportText', 'passResult']);
	const ELEMENT_TEXT = Object.freeze(['name', 'notes']);

	// The answers a check can hold besides the one the Workbench names for
	// "not tested", and the code a criterion or a pack question carries when
	// it has no entry in the Workbench's own lists. They count only while the
	// Workbench's own data is loaded.
	const FIXED_ANSWERS = Object.freeze(['yes', 'no', 'na']);
	const CUSTOM = 'custom';
	const PACK_QUESTION = /^qx-/u;

	// The length from which the survivor check looks for a term inside longer
	// words rather than as a whole word.
	const SUBSTRING_LENGTH = 6;
	const WORD = '[\\p{L}\\p{N}_]';
	const WORD_START = new RegExp(`^${WORD}`, 'u');
	const WORD_END = new RegExp(`${WORD}$`, 'u');
	const WORD_RUN_BEFORE = new RegExp(`${WORD}+$`, 'u');
	const WORD_RUN_AFTER = new RegExp(`${WORD}*`, 'uy');
	// Between the words of a name: spaces, up to two characters that are
	// neither letters nor digits, or nothing.
	const JOINER = '(?:\\s*[^\\p{L}\\p{N}\\s\\u0000]{0,2}\\s*)';
	// The window searched for the start of a word that a match begins inside.
	const WORD_LOOKBACK = 128;
	const MAX_WINDOW_TOKENS = 4;
	// The shortest and longest key a watched name is filed under.
	const GRAM_SHORT = 2;
	const GRAM_LONG = 3;
	const BLANK = '\u0000';
	const ASCII = /^[\u0000-\u007F]*$/;
	const MARKS = /\p{M}/gu;
	const MARK_RUN = /\p{M}*/uy;
	const APOSTROPHES = /[\u2018\u2019\u02BC\u02B9\u2032\u0060\u00B4]/g;
	const DASHES = /[\p{Pd}\u2212]/gu;

	// Characters that print nothing and can split a name without changing how
	// it reads.
	const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
	/* The sharp s and the Latin ligatures, which case folding writes as two
	   letters. The redaction module lists a name once per folded spelling but
	   matches it letter for letter, so names and text both take the two-letter
	   spelling and a name listed either way is replaced however it is typed. */
	const TWO_LETTER_FOLDS = /[\u00DF\u1E9E\uFB00-\uFB06]/g;
	// Anything shaped like a placeholder of the redaction module, so that
	// donor text can never pass for one. The words come from the redaction
	// module, so a category added there is covered here too.
	const PLACEHOLDER_SHAPE = new RegExp(
		`\\[(?=(?:${Object.values(Redaction.CATEGORY_LABELS).map(escapeRegExp).join('|')})\\b)[^[\\]\\n]{0,60}\\]`, 'giu');

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	function written(value) {
		return typeof value === 'string' && value.trim() !== '';
	}

	function escapeRegExp(value) {
		return value.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
	}

	function wordsOf(value) {
		return value.split(/\s+/u).filter(Boolean);
	}

	function compareCodePoints(a, b) {
		const left = Array.from(a);
		const right = Array.from(b);
		const shared = Math.min(left.length, right.length);
		for (let index = 0; index < shared; index += 1) {
			const difference = left[index].codePointAt(0) - right[index].codePointAt(0);
			if (difference) return difference;
		}
		return left.length - right.length;
	}

	function withoutInvisible(value) {
		return value.replace(INVISIBLE, '').replace(TWO_LETTER_FOLDS, letter => Redaction.casefold(letter));
	}

	// Carried text as the redaction sees it: no invisible characters and no
	// placeholder-shaped text. The brackets become round ones, so every
	// offset holds.
	function carriedText(value) {
		return withoutInvisible(value).replace(PLACEHOLDER_SHAPE, match => `(${match.slice(1, -1)})`);
	}

	// ---- the closed sets ----

	function setOf(values) {
		return new Set(values.filter(value => typeof value === 'string' && value !== ''));
	}

	/* The members of each closed set, read from the Workbench's own data when
	   a run starts. A source that is not loaded gives an empty set, which
	   carries nothing. */
	function closedSets() {
		const { bank, utils, contract: loaded } = sources || {};
		const contract = loaded && (loaded.contract || loaded);
		const questionIds = [];
		if (bank && isObject(bank.checklistConfig)) {
			Object.values(bank.checklistConfig).forEach(list => {
				(Array.isArray(list) ? list : []).forEach(question => {
					if (!isObject(question)) return;
					questionIds.push(question.id);
					if (isObject(question.subQuestion)) questionIds.push(question.subQuestion.id);
				});
			});
		}
		const elementTypes = bank && Array.isArray(bank.elementTypes) ? bank.elementTypes.map(item => item && item.id) : [];
		const criteria = utils && Array.isArray(utils.wcagCriteria) ? utils.wcagCriteria.map(item => item && item.value).concat(CUSTOM) : [];
		const levels = contract && isObject(contract.severity) && Array.isArray(contract.severity.levels)
			? contract.severity.levels.map(level => level && level.id) : [];
		const answers = utils && typeof utils.NOT_TESTED_ANSWER === 'string' ? FIXED_ANSWERS.concat(utils.NOT_TESTED_ANSWER) : [];
		return {
			questionIds: setOf(questionIds),
			elementTypes: setOf(elementTypes),
			criteria: setOf(criteria),
			severities: setOf(levels),
			answers: setOf(answers),
		};
	}

	// The value a question id is carried as, or null to drop it. A question
	// a pack defines is carried as the constant, never as its own id.
	function carriedQuestionId(id, sets) {
		if (sets.questionIds.has(id)) return id;
		return sets.questionIds.size && PACK_QUESTION.test(id) ? CUSTOM : null;
	}

	// ---- reading the folder ----

	const UNSUPPORTED = 'unsupported-version';

	function readAudits(files) {
		const skipped = [];
		const audits = [];
		files
			.filter(file => file && typeof file.name === 'string')
			.sort((a, b) => compareCodePoints(a.name, b.name))
			.forEach(file => {
				let document;
				try {
					document = JSON.parse(String(file.text).replace(/^﻿/, ''));
				} catch (error) {
					skipped.push({ name: file.name, code: 'not-json' });
					return;
				}
				const read = AuditSchema.read(document);
				if (!read.ok) {
					skipped.push({ name: file.name, code: read.code === UNSUPPORTED ? UNSUPPORTED : 'not-an-audit' });
					return;
				}
				audits.push({ name: file.name, data: read.auditData });
			});
		return { audits, skipped };
	}

	// ---- the preset ----

	/* The records an audit contributes, with the written strings each holds
	   queued in `jobs`. A record with no written text is not carried. Closed-set
	   values that are members of their set are held as they are and never
	   queued. */
	function collectRecords(data, number, jobs, sets) {
		const records = [];
		const queue = value => {
			jobs.push(carriedText(value));
			return jobs.length - 1;
		};
		const add = (kind, label, fixed, source, textKeys) => {
			const texts = textKeys.filter(key => written(source[key]) && written(carriedText(source[key])));
			if (!texts.length) return;
			records.push({
				kind,
				label,
				number,
				fixed,
				text: texts.map(key => ({ key, index: queue(source[key]) })),
			});
		};

		(Array.isArray(data.findings) ? data.findings : []).forEach((finding, position) => {
			if (!isObject(finding)) return;
			const fixed = [];
			if (typeof finding.wcag === 'string' && sets.criteria.has(finding.wcag)) fixed.push(['wcag', finding.wcag]);
			const codes = (Array.isArray(finding.wcagCriteria) ? finding.wcagCriteria : [])
				.map(criterion => (isObject(criterion) ? criterion.wcag : null))
				.filter(code => typeof code === 'string' && sets.criteria.has(code));
			if (codes.length) fixed.push(['wcagCriteria', codes]);
			if (typeof finding.severity === 'string' && sets.severities.has(finding.severity)) fixed.push(['severity', finding.severity]);
			add('finding', { number: position + 1 }, fixed, finding, ['description']);
		});

		const checklist = isObject(data.checklist) ? data.checklist : {};
		Object.keys(checklist).forEach(id => {
			const check = checklist[id];
			if (!isObject(check)) return;
			const fixed = [];
			const carried = carriedQuestionId(id, sets);
			if (carried) fixed.push(['id', carried]);
			if (typeof check.answer === 'string' && sets.answers.has(check.answer)) fixed.push(['answer', check.answer]);
			add('check', { id }, fixed, check, CHECK_TEXT);
		});

		(Array.isArray(data.followUpItems) ? data.followUpItems : []).forEach((item, position) => {
			if (isObject(item)) add('followUp', { number: position + 1 }, [], item, ['text']);
		});

		(Array.isArray(data.elementLog) ? data.elementLog : []).forEach((element, position) => {
			if (!isObject(element)) return;
			const fixed = typeof element.type === 'string' && sets.elementTypes.has(element.type) ? [['type', element.type]] : [];
			add('element', { number: position + 1 }, fixed, element, ELEMENT_TEXT);
		});
		return records;
	}

	// ---- names to replace ----

	/* The donor's own list first, then each audit's seeds, so a donor's line
	   wins when both name a term. Invisible characters are removed from every
	   name, as they are from the text. */
	function termsFor(donor, audits) {
		const terms = donor.terms.slice();
		const seen = new Set(terms.map(item => Redaction.casefold(item.term)));
		audits.forEach(audit => {
			Redaction.seedTerms({ audit: audit.data }).forEach(item => {
				const term = withoutInvisible(item.term).trim();
				const folded = Redaction.casefold(term);
				if (!term || seen.has(folded)) return;
				seen.add(folded);
				terms.push(Object.assign({}, item, { term }));
			});
		});
		return terms;
	}

	// ---- locating what survived ----

	function mergeRanges(found) {
		const sorted = found.slice().sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]));
		const merged = [];
		sorted.forEach(range => {
			const last = merged[merged.length - 1];
			if (last && range[0] < last[1]) last[1] = Math.max(last[1], range[1]);
			else merged.push(range.slice());
		});
		return merged;
	}

	// A match inside a word, widened to the whole word.
	function wholeWord(masked, start, end) {
		const lookback = masked.slice(Math.max(0, start - WORD_LOOKBACK), start);
		const before = WORD_RUN_BEFORE.exec(lookback);
		WORD_RUN_AFTER.lastIndex = end;
		const after = WORD_RUN_AFTER.exec(masked);
		return [start - (before ? before[0].length : 0), end + (after ? after[0].length : 0)];
	}

	// One character as the name search reads it: compatibility forms taken
	// apart, accents and other marks dropped, case folded, and every
	// apostrophe and every dash written one way.
	function foldCharacter(character) {
		return Redaction.casefold(character.normalize('NFKD')).normalize('NFKD')
			.replace(MARKS, '').replace(APOSTROPHES, '\'').replace(DASHES, '-');
	}

	/* A text as the name search reads it, so that a name is found however its
	   case, accents, apostrophes and dashes are typed. `starts` and `ends` say
	   where the character behind each unit of the folded text begins and ends
	   in the given text; text that is all ASCII keeps its positions and needs
	   neither. */
	function skeletonOf(value) {
		if (ASCII.test(value)) return { text: value.toLowerCase(), starts: null, ends: null };
		const pieces = [];
		const starts = [];
		const ends = [];
		for (let at = 0; at < value.length;) {
			const code = value.codePointAt(at);
			const size = code > 0xFFFF ? 2 : 1;
			const folded = code < 0x80 ? value[at].toLowerCase() : foldCharacter(value.substr(at, size));
			for (let unit = 0; unit < folded.length; unit += 1) {
				starts.push(at);
				ends.push(at + size);
			}
			pieces.push(folded);
			at += size;
		}
		return { text: pieces.join(''), starts, ends };
	}

	// A range of the folded text as a range of the text it was folded from,
	// with any marks that follow the last character.
	function originalRange(value, skeleton, start, end) {
		if (!skeleton.starts) return [start, end];
		MARK_RUN.lastIndex = skeleton.ends[end - 1];
		return [skeleton.starts[start], skeleton.ends[end - 1] + MARK_RUN.exec(value)[0].length];
	}

	/* The text a name is filed under, so that a string is searched only for
	   the names that can occur in it: the first two or three ASCII letters or
	   digits that stand together in the folded name. A name with no such run
	   has no key and is searched for in every string. */
	function gramOf(folded) {
		const run = /[a-z0-9]{2,}/.exec(folded);
		return run ? run[0].slice(0, GRAM_LONG) : '';
	}

	/* Where a watched name stands in `masked`, however it is typed and with
	   its words joined by spaces, punctuation or nothing. A name that
	   survives inside a longer word is reported as that whole word: the name
	   is already listed, so the word is the string the donor can add. */
	function nameRanges(masked, context) {
		const skeleton = skeletonOf(masked);
		const folded = skeleton.text;
		const found = [];
		const collect = (pattern, inside) => {
			for (const match of folded.matchAll(pattern)) {
				const [start, end] = originalRange(masked, skeleton, match.index, match.index + match[0].length);
				found.push(inside ? wholeWord(masked, start, end) : [start, end]);
			}
		};
		if (context.substringPattern) collect(context.substringPattern, true);
		if (context.wholeWordPattern) collect(context.wholeWordPattern, false);
		if (context.filed.size) {
			const candidates = new Set();
			for (let index = 0; index + GRAM_SHORT <= folded.length; index += 1) {
				for (let size = GRAM_SHORT; size <= GRAM_LONG; size += 1) {
					const names = context.filed.get(folded.substr(index, size));
					if (names) names.forEach(name => candidates.add(name));
				}
			}
			candidates.forEach(name => {
				if (!name.pattern) name.pattern = new RegExp(name.source, 'gu');
				collect(name.pattern, name.inside);
			});
		}
		return found;
	}

	// Addresses, telephone numbers and postcodes are found by shape, the way
	// the redaction module finds them, in a scratch mapping of their own.
	function shapeRanges(masked) {
		const found = [];
		const occurrences = text => {
			if (!text) return;
			for (let from = masked.indexOf(text); from !== -1; from = masked.indexOf(text, from + text.length)) found.push([from, from + text.length]);
		};
		const scratch = Redaction.createRegistry([]);
		Redaction.patternPass(masked, [], scratch, Redaction.newTally(), new Set());
		scratch.entries.forEach(entry => occurrences(entry.original));
		Redaction.detectSpans(masked, scratch).forEach(span => {
			if (span.category === 'place') occurrences(span.text);
		});
		return found;
	}

	/* What the redaction module's check flags on a line that no search above
	   locates. The line, with what is already located blanked, is cut down to
	   the text a person can add: each word alone against the shape check, then
	   runs of two to four words, and last the whole line. */
	function unlocatedRanges(masked, items, located, survives, context) {
		const lines = [];
		let at = 0;
		masked.split('\n').forEach(text => {
			lines.push({ text, start: at });
			at += text.length + 1;
		});
		const found = [];
		[...new Set(items.map(item => item.line))].forEach(number => {
			const line = lines[number - 1];
			if (!line) return;
			let rest = line.text;
			located.forEach(([start, end]) => {
				const from = Math.max(start, line.start) - line.start;
				const to = Math.min(end, line.start + rest.length) - line.start;
				if (from < to) rest = rest.slice(0, from) + BLANK.repeat(to - from) + rest.slice(to);
			});
			if (!survives(rest)) return;

			const tokens = [...rest.matchAll(/\S+/gu)].map(match => ({ start: match.index, end: match.index + match[0].length }));
			const used = new Set();
			let any = false;
			for (let size = 1; size <= MAX_WINDOW_TOKENS; size += 1) {
				for (let index = 0; index + size <= tokens.length; index += 1) {
					const window = tokens.slice(index, index + size);
					if (window.some(token => used.has(token))) continue;
					const piece = rest.slice(window[0].start, window[size - 1].end);
					if (piece.includes(BLANK) || !context.shapeSurvives(piece)) continue;
					window.forEach(token => used.add(token));
					found.push([line.start + window[0].start, line.start + window[size - 1].end]);
					any = true;
				}
			}
			if (!any) {
				const lead = line.text.length - line.text.trimStart().length;
				const trimmed = line.text.trim();
				if (trimmed) found.push([line.start + lead, line.start + lead + trimmed.length]);
			}
		});
		return found;
	}

	/* Where in `masked` an original still stands, as sorted, disjoint
	   [start, end] pairs. `items` are what the redaction module's check
	   flagged in the same text; every flagged item ends in a range a person
	   can add as a name. `always` searches for names even when nothing was
	   flagged. */
	function survivingRanges(masked, items, context, always) {
		if (!items.length && !always) return [];
		const found = nameRanges(masked, context);
		if (items.length) {
			found.push(...shapeRanges(masked));
			let ranges = mergeRanges(found);
			ranges = mergeRanges(ranges.concat(unlocatedRanges(masked, items, ranges, context.survives, context)));
			if (!ranges.length) {
				const lead = masked.length - masked.trimStart().length;
				const trimmed = masked.trim();
				if (trimmed) ranges = [[lead, lead + trimmed.length]];
			}
			return ranges;
		}
		return mergeRanges(found);
	}

	function missedStrings(value, ranges) {
		return ranges.map(([start, end]) => value.slice(start, end).replace(/\s+/gu, ' ').trim()).filter(Boolean);
	}

	// A string taken from the written form of the set, as it reads in the
	// text it came from.
	function fromWrittenForm(value) {
		return value.replace(/\\[nrt]/g, ' ').replace(/\\(.)/g, '$1').replace(/^[\s"{},:]+|[\s"{},:\\]+$/gu, '');
	}

	// ---- the run's lookups ----

	function lookups(registry, terms, keepStrings, survives) {
		const keeps = Redaction.keepSet(keepStrings);
		// A placeholder as the redacted text shows it.
		const shown = entry => registry.shown(entry);
		const placeholders = [...new Set(registry.entries.map(shown))].sort((a, b) => b.length - a.length);
		const placeholderPattern = placeholders.length
			? new RegExp(placeholders.map(escapeRegExp).join('|'), 'gu')
			: null;
		const categoryOf = new Map();
		const byPlaceholder = new Map();
		registry.entries.forEach(entry => {
			const placeholder = shown(entry);
			if (!categoryOf.has(placeholder)) categoryOf.set(placeholder, entry.category);
			if (!byPlaceholder.has(placeholder)) byPlaceholder.set(placeholder, []);
			byPlaceholder.get(placeholder).push(entry);
		});

		/* Every name searched for, in its folded form: the listed terms and each
		   original in the mapping, bar those the donor keeps. A listed person is
		   also searched for by each part of the name that can stand for them,
		   since the text may hold a surname or a given name alone. */
		const watched = new Map();
		const watch = original => {
			const folded = skeletonOf(original).text;
			if (wordsOf(folded).length && !watched.has(folded)) watched.set(folded, Array.from(original).length);
		};
		terms.forEach(item => {
			if (keeps.has(Redaction.casefold(item.term))) return;
			watch(item.term);
			if (item.category !== 'person') return;
			Redaction.nameParts(item.term).forEach(part => {
				if (!keeps.has(Redaction.casefold(part))) watch(part);
			});
		});
		registry.entries.forEach(entry => {
			if (entry.source !== 'pattern' && keeps.has(Redaction.casefold(entry.original))) return;
			watch(entry.original);
		});
		const substring = [];
		const whole = [];
		const filed = new Map();
		[...watched.entries()].sort((a, b) => b[0].length - a[0].length).forEach(([folded, length]) => {
			const words = wordsOf(folded);
			const body = words.map(escapeRegExp).join(JOINER);
			const inside = length >= SUBSTRING_LENGTH;
			const before = !inside && WORD_START.test(words[0]) ? `(?<!${WORD})` : '';
			const after = !inside && WORD_END.test(words[words.length - 1]) ? `(?!${WORD})` : '';
			const source = before + body + after;
			const gram = gramOf(folded);
			if (!gram) {
				(inside ? substring : whole).push(source);
				return;
			}
			if (!filed.has(gram)) filed.set(gram, []);
			filed.get(gram).push({ source, inside, pattern: null });
		});

		const emptyRegistry = Redaction.createRegistry([]);
		const matchers = new Map();
		return {
			registry,
			categoryOf,
			byPlaceholder,
			filed,
			substringPattern: substring.length ? new RegExp(substring.join('|'), 'gu') : null,
			wholeWordPattern: whole.length ? new RegExp(whole.join('|'), 'gu') : null,
			survives,
			shapeSurvives: text => Redaction.survivors(text, emptyRegistry, { keeps: [], terms: [] }).length > 0,
			placeholderRanges(text) {
				if (!placeholderPattern) return [];
				return [...text.matchAll(placeholderPattern)].map(match => ({ start: match.index, end: match.index + match[0].length, text: match[0] }));
			},
			mask(text) {
				return placeholderPattern ? text.replace(placeholderPattern, match => BLANK.repeat(match.length)) : text;
			},
			// A sticky matcher for one mapped original, tolerant of how its
			// spaces were wrapped, for lining the redacted text up with the
			// original text.
			matcher(entry) {
				if (!matchers.has(entry)) {
					const words = wordsOf(entry.original);
					matchers.set(entry, words.length ? new RegExp(words.map(escapeRegExp).join('\\s+'), 'iuy') : null);
				}
				return matchers.get(entry);
			},
		};
	}

	// ---- segments ----

	function segmentsOf(text, ranges) {
		const segments = [];
		let position = 0;
		ranges.forEach(range => {
			if (range.start > position) segments.push({ text: text.slice(position, range.start), mark: '' });
			segments.push({ text: text.slice(range.start, range.end), mark: range.mark });
			position = range.end;
		});
		if (position < text.length) segments.push({ text: text.slice(position), mark: '' });
		return segments;
	}

	/* Where each placeholder of `after` stood in `before`, as [start, end]
	   pairs, or null when the two cannot be lined up. The text between
	   placeholders is copied unchanged, so each original is the mapped
	   original that matches at that point and leaves the next stretch of
	   copied text intact. */
	function alignOriginals(before, after, placeholders, context) {
		const spans = [];
		let position = 0;
		let copied = 0;
		for (let index = 0; index < placeholders.length; index += 1) {
			const placeholder = placeholders[index];
			const literal = after.slice(copied, placeholder.start);
			if (!before.startsWith(literal, position)) return null;
			position += literal.length;
			const nextEnd = index + 1 < placeholders.length ? placeholders[index + 1].start : after.length;
			const following = after.slice(placeholder.end, nextEnd);
			const last = index + 1 === placeholders.length;
			let best = -1;
			(context.byPlaceholder.get(placeholder.text) || []).forEach(entry => {
				const matcher = context.matcher(entry);
				if (!matcher) return;
				matcher.lastIndex = position;
				const match = matcher.exec(before);
				if (!match) return;
				const end = position + match[0].length;
				const fits = last ? before.slice(end) === following : before.startsWith(following, end);
				if (fits && end > best) best = end;
			});
			if (best < 0) return null;
			spans.push([position, best]);
			position = best;
			copied = placeholder.end;
		}
		return before.slice(position) === after.slice(copied) ? spans : null;
	}

	// ---- the run ----

	function neutralKeys(value) {
		if (Array.isArray(value)) return value.map(neutralKeys);
		if (!isObject(value)) return value;
		const out = {};
		Object.keys(value).forEach((key, index) => { out[`k${index}`] = neutralKeys(value[key]); });
		return out;
	}

	/* What each prepared run keeps for the functions below. A value the page
	   copies, builds by hand or keeps from a failed run is not in it. */
	const issued = new WeakMap();

	function prepare(input) {
		const files = Array.isArray(input && input.files) ? input.files.slice() : [];
		const { audits: read, skipped } = readAudits(files);
		if (!read.length) return { ok: false, code: 'no-audits', skipped };

		const sets = closedSets();
		const donor = Redaction.parseTerms(withoutInvisible(typeof (input && input.termsText) === 'string' ? input.termsText : ''));
		const terms = termsFor(donor, read);

		const jobs = [];
		const perAudit = read.map((audit, index) => ({ audit, records: collectRecords(audit.data, index + 1, jobs, sets) }));

		// One mapping across every audit. The first pass learns each name the
		// name step finds; the second replaces those names in every string,
		// including ones read before the name was found.
		// A page's placeholder carries no page type: the type is free text and
		// could hold a name.
		const options = { terms, keeps: donor.keeps, blankPages: true };
		const first = Redaction.redactDocuments(jobs, options);
		const run = Redaction.redactDocuments(jobs, Object.assign({ registry: first.registry }, options));
		const out = run.texts;
		const survives = text => Redaction.survivors(text, run.registry, { keeps: donor.keeps, terms }).length > 0;
		const context = lookups(run.registry, terms, donor.keeps, survives);

		const missed = [];
		const addMissed = text => { if (!missed.includes(text)) missed.push(text); };
		const rangesOf = new Map();
		const inspect = index => {
			if (!rangesOf.has(index)) rangesOf.set(index, survivingRanges(context.mask(out[index]), run.survivors[index], context, true));
			return rangesOf.get(index);
		};

		const totals = { audits: perAudit.length, entries: 0, replacements: 0 };
		const kinds = new Map();
		const set = [];

		const audits = perAudit.map(({ audit, records }, auditIndex) => {
			const project = audit.data.projectDetails && audit.data.projectDetails['project-title'];
			const entries = records.map(record => {
				const fields = [];
				let replaced = 0;
				let missedCount = 0;
				const text = {};
				record.text.forEach(({ key, index }) => {
					const before = jobs[index];
					const after = out[index];
					const placeholders = context.placeholderRanges(after);
					const ranges = inspect(index);
					const aligned = alignOriginals(before, after, placeholders, context);
					const originals = aligned ? aligned.map(([start, end]) => ({ start, end, mark: 'original' })) : [];
					const marks = placeholders.map(item => ({ start: item.start, end: item.end, mark: 'placeholder' }))
						.concat(ranges.map(([start, end]) => ({ start, end, mark: 'missed' })))
						.sort((a, b) => a.start - b.start);
					placeholders.forEach(item => {
						const kind = context.categoryOf.get(item.text);
						kinds.set(kind, (kinds.get(kind) || 0) + 1);
					});
					replaced += placeholders.length;
					missedCount += ranges.length;
					missedStrings(after, ranges).forEach(addMissed);
					fields.push({
						key,
						before: aligned ? segmentsOf(before, originals) : [{ text: before, mark: '' }],
						after: segmentsOf(after, marks),
					});
					text[key] = after;
				});
				const carried = {};
				record.fixed.forEach(([key, value]) => { carried[key] = value; });

				set.push(Object.assign({ audit: record.number, kind: record.kind }, carried, { text }));
				totals.entries += 1;
				totals.replacements += replaced;
				return { kind: record.kind, label: record.label, fields, replaced, missed: missedCount };
			});
			return {
				number: auditIndex + 1,
				title: written(project) ? project.trim() : audit.name,
				entries,
			};
		});

		// The written text of the whole set is searched once more in the form
		// the file takes, one record to a line: a pattern can appear only
		// there. Keys carry no data, so they are replaced by constants. Closed-set
		// values and record kinds are members of their sets and are not part of
		// it.
		const serial = set.map(record => JSON.stringify(neutralKeys(record.text))).join('\n');
		const flagged = serial ? Redaction.survivors(serial, run.registry, { keeps: donor.keeps, terms }) : [];
		if (flagged.length) {
			const masked = context.mask(serial);
			missedStrings(serial, survivingRanges(masked, flagged, context, false))
				.map(fromWrittenForm).filter(Boolean).forEach(addMissed);
		}

		const prepared = {
			ok: true,
			audits,
			skipped,
			totals: Object.assign(totals, {
				byKind: [...kinds.entries()]
					.filter(([, count]) => count > 0)
					.map(([kind, count]) => ({ kind, count }))
					.sort((a, b) => (b.count - a.count) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)),
			}),
			missed,
			listed: donor.terms.length,
			registry: run.registry,
		};
		issued.set(prepared, { set, registry: run.registry, terms, blocked: missed.length > 0 });
		return prepared;
	}

	// ---- results ----

	function trainingSet(prepared) {
		const state = isObject(prepared) ? issued.get(prepared) : null;
		if (!state || state.blocked) return null;
		return { format: FORMAT, version: VERSION, records: JSON.parse(JSON.stringify(state.set)) };
	}

	function mapping(prepared) {
		const state = isObject(prepared) ? issued.get(prepared) : null;
		return state ? Redaction.mapDocument(state.registry) : null;
	}

	/* A prepared run as a second redactor needs it: every record, even while
	   an original survives, and every value that must not reach the finished
	   set – every listed or seeded name, the mapped originals and the missed
	   strings – for it to replace and to search its own result for. */
	function redactorInput(prepared) {
		const state = isObject(prepared) ? issued.get(prepared) : null;
		if (!state) return null;
		const hide = [];
		const seen = new Set();
		state.terms.map(item => item.term).concat(state.registry.entries.map(entry => entry.original), prepared.missed).forEach(value => {
			const text = typeof value === 'string' ? value.trim() : '';
			const folded = Redaction.casefold(text);
			if (!text || seen.has(folded)) return;
			seen.add(folded);
			hide.push(text);
		});
		return { records: JSON.parse(JSON.stringify(state.set)), hide };
	}

	function canSave(prepared, agreed) {
		const state = isObject(prepared) ? issued.get(prepared) : null;
		return Boolean(state) && !state.blocked && agreed === true;
	}

	/* The missed strings added to a terms text, each on its own line and once.
	   A string holding `=` is written with a trailing category, so the terms
	   format reads everything before the last `=` as the name to replace. A
	   leading `#` would make a comment and is dropped. An item given as
	   `{ text, kind }` is written with its kind. */
	function addTerms(termsText, missed) {
		const base = typeof termsText === 'string' ? termsText : '';
		const parsed = Redaction.parseTerms(base);
		const have = new Set(parsed.terms.map(item => item.term).concat(parsed.keeps).map(Redaction.casefold));
		const lines = [];
		(Array.isArray(missed) ? missed : []).forEach(item => {
			const kinded = isObject(item) && typeof item.text === 'string';
			if (typeof item !== 'string' && !kinded) return;
			const line = (kinded ? item.text : item).replace(/[\s\u001c-\u001e\u0085]+/gu, ' ').replace(/^[#\s]+/u, '').trim();
			if (!line) return;
			let entry = line.includes('=') ? `${line} = detail` : line;
			if (kinded) entry = `${line} = ${termKind(item.kind)}`;
			const read = Redaction.parseTerm(entry);
			if (!read.term) return;
			const folded = Redaction.casefold(read.term.term);
			if (have.has(folded)) return;
			have.add(folded);
			lines.push(entry);
		});
		if (!lines.length) return base;
		return base + (base && !/\n$/u.test(base) ? '\n' : '') + lines.map(line => `${line}\n`).join('');
	}

	// ---- second reading ----
	// A second reading by a model looks for names on no list. It is given the
	// text the training set would hold, after replacement and never before:
	// while an original survives there is no set and nothing to read. This
	// module only cuts that text into parts and checks what comes back; the
	// page makes the request.

	const PART_ITEMS = 40;
	const ITEM_CHARS = 2000;
	const PART_CHARS = 12000;
	const NAME_LENGTH = 80;
	const LETTER_RUN = /\p{L}{2,}/u;
	const NAME_RUN = /[\p{L}\p{N}]{2,}/u;

	function positiveInteger(value, fallback) {
		return Number.isInteger(value) && value > 0 ? value : fallback;
	}

	// The kind a term line may carry. A page's kind takes a free-text type,
	// so a reported page is written as a detail.
	function termKind(kind) {
		const word = String(kind === undefined || kind === null ? '' : kind).replace(/[=:\s]+/gu, ' ').trim();
		const read = word ? Redaction.parseTerm(`x = ${word}`) : null;
		const known = read && read.term && read.term.term === 'x' && read.term.category !== 'page';
		return known ? read.term.category : 'detail';
	}

	// A long string in pieces of at most the limit, cut at white space
	// where there is any, and never between the halves of one character.
	function cutAtSpace(text, limit) {
		const pieces = [];
		let rest = text.trim();
		while (rest.length > limit) {
			let at = limit;
			while (at > 0 && !/\s/u.test(rest[at])) at -= 1;
			if (at === 0) {
				at = limit;
				const unit = rest.charCodeAt(at - 1);
				if (unit >= 0xD800 && unit <= 0xDBFF) at -= 1;
			}
			pieces.push(rest.slice(0, at).trim());
			rest = rest.slice(at).trim();
		}
		if (rest) pieces.push(rest);
		return pieces.filter(Boolean);
	}

	/* The set's text in parts for a second reading: each distinct string
	   once, in the set's order. A string with nothing to read once its
	   placeholders are taken away is left out. A set that is blocked has no
	   parts. */
	function secondCheckParts(prepared, limits) {
		const state = isObject(prepared) ? issued.get(prepared) : null;
		if (!state || state.blocked) return [];
		const items = positiveInteger(limits && limits.items, PART_ITEMS);
		const perItem = positiveInteger(limits && limits.charsPerItem, ITEM_CHARS);
		const perPart = Math.max(perItem, positiveInteger(limits && limits.chars, PART_CHARS));
		const seen = new Set();
		const parts = [];
		let part = [];
		let size = 0;
		const add = piece => {
			if (part.length && (part.length >= items || size + piece.length > perPart)) {
				parts.push(part);
				part = [];
				size = 0;
			}
			part.push(piece);
			size += piece.length;
		};
		state.set.forEach(record => {
			Object.keys(record.text).forEach(key => {
				const text = record.text[key];
				if (typeof text !== 'string' || seen.has(text)) return;
				seen.add(text);
				if (!LETTER_RUN.test(text.replace(PLACEHOLDER_SHAPE, ' '))) return;
				cutAtSpace(text, perItem).forEach(add);
			});
		});
		if (part.length) parts.push(part);
		return parts;
	}

	const WORD_CHARACTER = /[\p{L}\p{N}]/u;
	const NAME_EDGES = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

	// Whether `name` stands in `text` as whole words. A match that begins or
	// ends inside a run of letters or digits is part of another word, and
	// replacing it would cut that word in two.
	function standsWhole(text, name) {
		for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
			const before = Array.from(text.slice(Math.max(0, at - 2), at)).pop() || '';
			const after = Array.from(text.slice(at + name.length, at + name.length + 2))[0] || '';
			if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) return true;
		}
		return false;
	}

	/* What a second reading reported, checked against what it was sent. An
	   item is kept only when its text stands as whole words in the part it
	   was reported for, in any case and with or without accents, and it is
	   listed without the punctuation around it. A placeholder, a word the
	   reader keeps, an item the reader has declined and anything too long to
	   be a name are dropped. Each distinct item is listed once, in the order
	   found. `replies[n]` answers `parts[n]`; a part with no reply reports
	   nothing. */
	function secondCheckFound(parts, replies, options) {
		const settings = isObject(options) ? options : {};
		const donor = Redaction.parseTerms(withoutInvisible(typeof settings.termsText === 'string' ? settings.termsText : ''));
		const skip = new Set(donor.keeps.concat(donor.terms.map(item => item.term))
			.concat(Array.isArray(settings.declined) ? settings.declined.filter(item => typeof item === 'string') : [])
			.map(item => skeletonOf(item).text));
		const found = [];
		(Array.isArray(parts) ? parts : []).forEach((part, index) => {
			const reply = Array.isArray(replies) ? replies[index] : null;
			const reported = isObject(reply) && Array.isArray(reply.found) ? reply.found : [];
			if (!reported.length || !Array.isArray(part)) return;
			// A placeholder's own words are not the donor's text.
			const sent = skeletonOf(part.join(' ').replace(PLACEHOLDER_SHAPE, ' [] ').replace(/\s+/gu, ' ')).text;
			reported.forEach(item => {
				if (!isObject(item) || typeof item.text !== 'string') return;
				withoutInvisible(item.text).split(PLACEHOLDER_SHAPE).forEach(piece => {
					const reported = piece.replace(/\s+/gu, ' ').trim();
					const text = reported.replace(NAME_EDGES, '');
					if (!NAME_RUN.test(text) || Array.from(reported).length > NAME_LENGTH) return;
					const folded = skeletonOf(text).text;
					if (skip.has(folded) || !standsWhole(sent, folded)) return;
					skip.add(folded);
					found.push({ text, kind: termKind(item.kind) });
				});
			});
		});
		return found;
	}

	return Object.freeze({ FORMAT, VERSION, CHECK_TEXT, ELEMENT_TEXT, prepare, trainingSet, redactorInput, mapping, canSave, addTerms, secondCheckParts, secondCheckFound });
}));
