/* Auditpad Workbench – the Testing coach's request and its verification.

   The coach pass asks for at most three notes about one check, each naming
   one thing the auditor could verify. This module is the pure half of that
   pass: the reply schema, the task text for each grounding mode, the values
   one request carries, and the rules every note in a reply must pass before
   anything renders. The audit reads, the settings, the loading of the WCAG
   sources, the drop counts and the rendering stay with the page.

   Pure: no document, storage, network or global. What the rules read beyond
   the reply and the context – the curated exceptions list, the WCAG sources
   retrieval module and its loaded sources, the auditor's AI settings and a
   sink for dropped notes – arrives as arguments. The Workbench and the
   Scanner share it, each under its own manifest entry: a caller names its
   entry as `deps.feature`, which sets the caps and the fields carried. Loads after fettle-ai.js.
   UMD: browser global `WorkbenchCoach`, module in Node, where
   tests/js/smoke_ai_coach_verify.js drives the verification directly. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./fettle-ai.js'));
	} else {
		root.WorkbenchCoach = factory(root.FettleAi);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (FettleAi) {
	'use strict';

	const FEATURE = 'testing-coach';

	const MAX_NOTES = 3;
	const KINDS = Object.freeze(['possible-exception', 'missing-evidence', 'answer-wording-disagree', 'scope-question', 'related-consideration']);
	// The note kinds that name an exception, a condition or a scope limit, and so
	// must cite a curated entry in the curated mode.
	const CITING_KINDS = Object.freeze(['possible-exception', 'scope-question', 'related-consideration']);
	// The field a note may point at, and the context field that carries it. A
	// field whose context field the request could not carry offers no jump.
	const FIELDS = Object.freeze({
		answer: 'answerState',
		reportText: 'reportText',
		component: 'component',
		observed: 'observed',
		impact: 'impact',
		pages: 'pageScopeCount',
		screenshot: 'screenshotPresent',
	});

	// The client's validator checks one type per property, so a value a note
	// does not give travels as an empty string and becomes null once verified.
	const SCHEMA = {
		type: 'object',
		additionalProperties: false,
		required: ['notes'],
		properties: {
			notes: {
				type: 'array',
				maxItems: MAX_NOTES,
				items: {
					type: 'object',
					additionalProperties: false,
					required: ['kind', 'criterion', 'grounding', 'exception_id', 'evidence_quote', 'source', 'message', 'field'],
					properties: {
						kind: { type: 'string', enum: KINDS.slice() },
						criterion: { type: 'string', maxLength: 8 },
						grounding: { type: 'string', enum: ['curated', 'wcag-sources', 'model'] },
						exception_id: { type: 'string', maxLength: 60 },
						evidence_quote: { type: 'string', maxLength: 300 },
						source: { type: 'string', maxLength: 80 },
						message: { type: 'string', minLength: 10, maxLength: 240 },
						field: { type: 'string', enum: [''].concat(Object.keys(FIELDS)) },
					},
				},
			},
		},
	};

	const TASK = [
		'You are a testing coach for the auditor. The data holds one checklist check: questionText is the check, answerState the auditor\'s answer, mappedCriteria the WCAG 2.2 success criteria the check maps to, component, observed and impact the failure the auditor recorded, reportText their report wording, screenshotPresent whether a screenshot is attached, and findingDescriptions automated findings logged against the same criteria. A field that is absent was empty.',
		'Raise at most three notes, each naming one concrete thing the auditor could verify. Never decide whether the check passes or fails, never suggest a different answer, never propose a severity and never propose a fix: the auditor decides. Open every message with the word Check, as one sentence of 30 words or fewer.',
		'kind is one of: possible-exception, where an exception or alternative condition the criterion states may apply; scope-question, where the criterion\'s stated scope may not cover this content; related-consideration, where a condition the criterion states may have been missed; missing-evidence, where a field the answer normally rests on is empty – name that field in field; answer-wording-disagree, where answerState and reportText point different ways – copy the words of reportText that disagree, character for character, into evidence_quote.',
		'field names where the auditor should look – answer, reportText, component, observed, impact or screenshot – or is an empty string for the check as a whole. criterion is the number of the success criterion the note concerns. Give an empty string, never null, for any value the note does not use.',
		'Most checks need no note. When nothing applies, return {"notes": []}. An empty list is a good answer.',
		'Example, invented, of a check that needs no note. questionText "Does every page have a title that names it?", answerState "pass", reportText "Every sample page had a title naming the page and the site." Reply: {"notes": []}.',
	];

	const MODE_TASK = Object.freeze({
		curated: [
			'Grounding mode: curated. groundingEntries lists the exceptions, alternative conditions and scope limits the mapped criteria state, each with its id. Set grounding to "curated" on every note, and criterion to one of mappedCriteria. Raise a possible-exception, scope-question or related-consideration note only by copying one id from groundingEntries into exception_id exactly as given, with that entry\'s criterion as criterion: a possible-exception note cites an entry of kind exception or condition, and a scope-question note an entry of kind scope. Where no entry fits, raise no such note. Leave exception_id empty on missing-evidence and answer-wording-disagree notes, and leave source empty on every note.',
			'Example, invented, of one note. questionText "Does text have a contrast ratio of at least 4.5:1?", answerState "fail", mappedCriteria ["1.4.3"], reportText "The company name in the header measured 2.1:1 against its background." One note: {"kind": "possible-exception", "criterion": "1.4.3", "grounding": "curated", "exception_id": "1.4.3-logotype", "evidence_quote": "", "source": "", "message": "Check whether the company name in the header is part of a logo.", "field": "reportText"}.',
		],
		'wcag-sources': [
			'Grounding mode: wcag-sources. wcagPassages holds passages of the WCAG 2.2 Recommendation and its Understanding documents, each with its id, its section, whether it is normative or informative, and the criterion it belongs to or, for a definition, the criteria that use it. Set grounding to "wcag-sources" on every note. Raise a possible-exception, scope-question or related-consideration note only where one passage supports it: copy the words that support it from that passage into evidence_quote, character for character and no more than 300 characters, and give that passage\'s id as source exactly as given. criterion is one of mappedCriteria, or the criterion of the passage quoted. Where no passage fits, raise no such note. A missing-evidence note leaves evidence_quote and source empty, and an answer-wording-disagree note quotes reportText and leaves source empty. Leave exception_id empty on every note.',
			'Example, invented, of one note. questionText "Does text have a contrast ratio of at least 4.5:1?", answerState "fail", mappedCriteria ["1.4.3"], reportText "The company name in the header measured 2.1:1 against its background.", and a passage with id "wcag22/1.4.3/sc" holding the sentence quoted. One note: {"kind": "possible-exception", "criterion": "1.4.3", "grounding": "wcag-sources", "exception_id": "", "evidence_quote": "Text that is part of a logo or brand name has no contrast requirement.", "source": "wcag22/1.4.3/sc", "message": "Check whether the company name in the header is part of a logo.", "field": "reportText"}.',
		],
		model: [
			'Grounding mode: model. No curated list is given; draw on your own knowledge of WCAG 2.2. In this mode alone, criterion may name a related WCAG 2.2 success criterion that the data does not give, where you are sure of its number and of what it says. Set grounding to "model" on every note. Leave exception_id and source empty on every note, and evidence_quote empty except on an answer-wording-disagree note.',
		],
	});
	function system(mode) {
		return TASK.concat(MODE_TASK[mode] || MODE_TASK[FettleAi.DEFAULT_COACH_GROUNDING]).join('\n');
	}

	// A message that states a verdict – an answer to change, a check that passes
	// or fails, a severity – is refused, whatever grounds it.
	const VERDICT_PATTERNS = Object.freeze([
		/\b(?:change|set|switch|mark|record)\b[^.]*\b(?:to|as)\s+(?:a\s+)?(?:pass|fail|yes|no|n\/a|not applicable)\b/i,
		/\bthe answer should be\b/i,
		/\b(?:this|the)\s+(?:check|criterion|page|site|content|component)\s+(?:passes|fails|is\s+(?:a\s+)?(?:pass|fail))\b/i,
		/\b(?:is|are)\s+(?:non-?)?(?:compliant|conformant)\b/i,
		/\b(?:meets|satisfies|violates|breaches)\s+(?:WCAG|the\s+(?:success\s+)?criterion|success\s+criterion|\d\.\d)/i,
		/\bseverity\b/i,
		/\b(?:critical|serious|minor|major|high|low)[\s-](?:priority|impact|issue|severity)\b/i,
	]);
	const CRITERION = /^[1-4]\.\d{1,2}\.\d{1,2}$/;

	// One value capped to the manifest's per-item length, after redaction.
	function capText(text, feature = FEATURE) {
		const entry = FettleAi.featureById(feature);
		return FettleAi.redact(text).slice(0, entry ? entry.cap.charsPerItem : 900);
	}

	// A list capped to the manifest's item count.
	function capList(list, feature = FEATURE) {
		const entry = FettleAi.featureById(feature);
		return (Array.isArray(list) ? list : []).slice(0, entry ? entry.cap.items : 20);
	}

	// Where a note's link goes when it quotes no passage: the curated entry's
	// own source, or the criterion in the WCAG 2.2 Recommendation. Empty where
	// neither is known.
	function criterionUrl(criterion, entry, exceptions) {
		if (entry && entry.source) return entry.source;
		const known = exceptions && exceptions.CRITERIA ? exceptions.CRITERIA[criterion] : null;
		return known ? `${exceptions.WCAG.url}#${known.slug}` : '';
	}

	// The curated entries for the check's own criteria, and nothing else: the
	// coach may cite an entry only when the check maps its criterion.
	function groundingEntries(exceptions, mappedCriteria) {
		if (!exceptions) return [];
		return exceptions.forCriteria(mappedCriteria).map(item => ({
			id: item.id,
			criterion: item.criterion,
			kind: item.kind,
			summary: item.summary,
			check: item.check,
		}));
	}

	// The passages that travel with one check, chosen on this machine from the
	// loaded WCAG sources: the mapped criteria's own text first, then a
	// keyword search with the check's own words. The passages are W3C text and
	// carry no audit data; the words searched with never leave the machine.
	function passages(retrieval, sources, mappedCriteria, values) {
		if (!retrieval || !sources) return [];
		const query = [values.questionText, values.reportText, values.component, values.observed, values.impact]
			.filter(text => typeof text === 'string' && text.trim()).join('\n');
		return retrieval.retrieve(sources, { criteria: mappedCriteria, query }).passages.map(passage => {
			const sent = { id: passage.id, section: passage.section, kind: passage.kind, text: FettleAi.redact(passage.text) };
			if (passage.criterion) sent.criterion = passage.criterion;
			else sent.usedBy = (passage.usedBy || []).slice();
			return sent;
		});
	}

	const PASSAGE_ID = /^(?:wcag22|understanding)\/[\w./-]{1,120}$/;
	const PASSAGE_KINDS = Object.freeze(['normative', 'informative']);

	// Passages chosen elsewhere – the Scanner chooses them in its panel, where
	// the WCAG sources load, and its service worker builds the request – kept
	// only in the shape `passages` returns: a WCAG sources id, a section, a
	// passage kind and its text, with a criterion or the criteria that use it.
	// Anything else is dropped, the text is redacted, and the whole is held to
	// the retrieval's own character budget.
	function passagesFrom(list, budgetChars = 10000) {
		let used = 0;
		const kept = [];
		(Array.isArray(list) ? list : []).forEach(item => {
			if (!item || typeof item !== 'object') return;
			const id = typeof item.id === 'string' ? item.id : '';
			const text = typeof item.text === 'string' ? FettleAi.redact(item.text) : '';
			if (!PASSAGE_ID.test(id) || !text.trim() || !PASSAGE_KINDS.includes(item.kind)) return;
			if (kept.some(passage => passage.id === id) || used + text.length > budgetChars) return;
			const sent = { id, section: String(item.section || '').slice(0, 120), kind: item.kind, text };
			if (typeof item.criterion === 'string' && CRITERION.test(item.criterion)) sent.criterion = item.criterion;
			else sent.usedBy = (Array.isArray(item.usedBy) ? item.usedBy : []).map(String).filter(value => CRITERION.test(value));
			used += text.length;
			kept.push(sent);
		});
		return kept;
	}

	// Every value one coach request could carry, capped and redacted, before
	// the manifest and the auditor's settings narrow it. `check` holds the
	// check as the page read it: questionText, answerState, mappedCriteria,
	// component, observed, impact, reportText, screenshotPresent and
	// findingDescriptions. Each mode carries its own grounding alone: the
	// curated entries from `exceptions` in the curated mode, and passages
	// from `retrieval` over the loaded `sources` in the WCAG sources mode –
	// or, where the caller chose them already, `passages`, held to the shape
	// and budget `passagesFrom` allows.
	function contextValues(check, mode, deps = {}) {
		const feature = deps.feature || FEATURE;
		const cap = text => capText(text, feature);
		const mappedCriteria = (check.mappedCriteria || []).map(String);
		const values = {
			questionText: cap(check.questionText),
			answerState: check.answerState,
			mappedCriteria,
			component: cap(check.component),
			observed: cap(check.observed),
			impact: cap(check.impact),
			reportText: cap(check.reportText),
			screenshotPresent: check.screenshotPresent === true,
			findingDescriptions: capList((check.findingDescriptions || [])
				.map(cap)
				.filter(text => text.trim()), feature),
			groundingEntries: mode === 'curated' ? capList(groundingEntries(deps.exceptions, mappedCriteria), feature) : [],
		};
		if (mode !== 'wcag-sources') values.wcagPassages = [];
		else if (Array.isArray(deps.passages)) values.wcagPassages = passagesFrom(deps.passages);
		else values.wcagPassages = passages(deps.retrieval, deps.sources, mappedCriteria, values);
		return values;
	}

	// Whether the context carried a value for one field. A screenshot that is
	// not attached travels as false, which is an empty field for this purpose.
	function fieldFilled(context, field) {
		const value = (context || {})[FIELDS[field]];
		if (field === 'screenshot') return value === true;
		if (typeof value === 'string') return value.trim() !== '';
		if (Array.isArray(value)) return value.length > 0;
		return value !== undefined && value !== null;
	}

	// Every note is checked before anything renders, and a note that fails any
	// rule is dropped whole and leaves no trace on the page. Every mode applies
	// the presentation rules: the kind, the criterion's form, a message that
	// opens "Check" and states no verdict, the mode the request was built for, a
	// jump only to a field the request could carry, no repeats and at most three
	// notes. A cited id must name a curated entry for the note's own criterion,
	// of a kind that fits the note. The curated mode also grounds every note in
	// what was sent: its criterion is one the check maps, an exception, scope or
	// related note cites an entry that was sent, a disagreement quotes the report
	// wording word for word, and a missing-evidence note names a field that was
	// empty. The WCAG sources mode grounds an exception, scope or related note in
	// a passage instead: the note names a passage that was sent and quotes it
	// word for word, white space aside, and its criterion is one the check maps
	// or the quoted passage's own – so a related criterion is reachable only
	// through a passage that was retrieved for the check. A disagreement and a
	// missing-evidence note are held to the check's own data, as in the curated
	// mode.
	//
	// The caller supplies what the rules read beyond the reply and the context:
	// `feature`, the manifest entry the request was sent under, by default the
	// Workbench's; `settings`, the auditor's AI settings, which with `feature`
	// narrow the fields a jump may name; `exceptions`, the curated exceptions list; `retrieval`, the WCAG
	// sources retrieval module; and `onDrop`, called with the rule's name for
	// every note dropped. A missing list or retrieval module drops every note
	// that would need it.
	function verify(data, context, mode, deps = {}) {
		const notes = Array.isArray(data && data.notes) ? data.notes : [];
		const exceptions = deps.exceptions || null;
		const retrieval = deps.retrieval || null;
		const drop = rule => { if (typeof deps.onDrop === 'function') deps.onDrop(rule); };
		const carried = new Set(FettleAi.contextFieldsFor(deps.feature || FEATURE, deps.settings || {}));
		// Without the retrieval module no passage quote can be found.
		const quoted = (passage, words) => !!retrieval && retrieval.quoteFound(passage.text, FettleAi.redact(words));
		const mapped = new Set((context.mappedCriteria || []).map(String));
		const sentIds = new Set((context.groundingEntries || []).map(entry => entry.id));
		const sentPassages = new Map((context.wcagPassages || []).map(passage => [passage.id, passage]));
		const reportText = FettleAi.redact(context.reportText || '');
		const seen = new Set();
		const kept = [];
		notes.forEach(raw => {
			const note = raw && typeof raw === 'object' ? raw : {};
			const kind = String(note.kind || '');
			const criterion = String(note.criterion || '').trim();
			const grounding = String(note.grounding || '');
			const exceptionId = String(note.exception_id || '').trim();
			let quote = String(note.evidence_quote || '').trim();
			let source = String(note.source || '').trim();
			const message = String(note.message || '').trim();
			let field = String(note.field || '');
			if (!KINDS.includes(kind) || (field && !Object.prototype.hasOwnProperty.call(FIELDS, field))) { drop('schema'); return; }
			if (!CRITERION.test(criterion)) { drop('criterion-form'); return; }
			if (!/^Check\s/.test(message)) { drop('message-opening'); return; }
			if (grounding !== mode) { drop('grounding-mode'); return; }
			if (VERDICT_PATTERNS.some(pattern => pattern.test(message))) { drop('verdict'); return; }
			if (field && !carried.has(FIELDS[field])) field = '';
			if (exceptionId) {
				const entry = exceptions ? exceptions.byId(exceptionId) : null;
				if (!entry || entry.criterion !== criterion) { drop('exception-unknown'); return; }
				if (kind === 'possible-exception' && !['exception', 'condition'].includes(entry.kind)) { drop('exception-kind'); return; }
				if (kind === 'scope-question' && entry.kind !== 'scope') { drop('exception-kind'); return; }
				if (mode === 'curated' && !sentIds.has(exceptionId)) { drop('exception-not-sent'); return; }
			}
			if (mode === 'curated') {
				if (!mapped.has(criterion)) { drop('criterion-unmapped'); return; }
				if (CITING_KINDS.includes(kind) && !exceptionId) { drop('exception-missing'); return; }
				if (kind === 'answer-wording-disagree') {
					const needle = FettleAi.redact(quote);
					if (!needle || !reportText.includes(needle)) { drop('quote-not-found'); return; }
				}
				if (kind === 'missing-evidence' && (!field || fieldFilled(context, field))) { drop('field-filled'); return; }
			}
			if (mode === 'wcag-sources') {
				const passage = source ? sentPassages.get(source) : null;
				if (source && !passage) { drop('source-unknown'); return; }
				if (!mapped.has(criterion) && !(passage && passage.criterion === criterion)) { drop('criterion-unmapped'); return; }
				if (CITING_KINDS.includes(kind)) {
					if (!passage) { drop('source-missing'); return; }
					if (!quoted(passage, quote)) { drop('quote-not-found'); return; }
				} else if (kind === 'answer-wording-disagree') {
					// The words quoted are the auditor's own, so no passage is cited.
					const needle = FettleAi.redact(quote);
					if (!needle || !reportText.includes(needle)) { drop('quote-not-found'); return; }
					source = '';
				} else {
					if (!field || fieldFilled(context, field)) { drop('field-filled'); return; }
					if (passage && !quoted(passage, quote)) { drop('quote-not-found'); return; }
					if (!passage) quote = '';
				}
			}
			const key = `${kind}|${criterion}|${exceptionId || source || field}`;
			if (seen.has(key)) { drop('duplicate'); return; }
			if (kept.length >= MAX_NOTES) { drop('over-limit'); return; }
			seen.add(key);
			kept.push({
				kind,
				criterion,
				grounding,
				exception_id: exceptionId || null,
				evidence_quote: quote || null,
				source: source || null,
				message,
				field: field || null,
			});
		});
		return kept.length ? { notes: kept } : null;
	}

	return Object.freeze({
		FEATURE,
		MAX_NOTES,
		KINDS,
		CITING_KINDS,
		FIELDS,
		SCHEMA,
		TASK,
		MODE_TASK,
		VERDICT_PATTERNS,
		CRITERION,
		system,
		groundingEntries,
		passages,
		passagesFrom,
		contextValues,
		criterionUrl,
		fieldFilled,
		verify,
	});
}));
