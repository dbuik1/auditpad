/* Auditpad Workbench — retrieval over the bundled WCAG 2.2 sources.

   The Testing coach's WCAG sources mode quotes the Recommendation and its
   Understanding documents from a snapshot that ships with the Workbench
   (vendor/wcag-sources.js, built by tools/build-wcag-sources.js). This
   module chooses which passages travel with one check, and checks a quote
   against the passage it claims to come from. It contacts nothing: the
   only thing it loads is the snapshot itself, as a script beside the page,
   so the mode works offline and from a file:// copy.

   Choosing is deterministic — the same check gives the same passages in
   the same order every time — and bounded by a character budget:

     1. the normative text of every criterion the check maps;
     2. the key sections for those criteria, taken in turn so no criterion
        crowds out another: the Understanding summary, the part of the
        intent closest to the check's own text, the criterion's notes, the
        definitions it uses, its failures, an example and its sufficient
        techniques;
     3. a keyword search (BM25) across the whole snapshot for a few
        passages from criteria the check does not map.

   Nothing here reads the audit; the caller passes the criteria and the
   text to search with.

   Loads in the page (global `WorkbenchWcagRetrieval`) and in Node, where
   it needs no document for anything but loadSnapshot. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchWcagRetrieval = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// Where the snapshot sits beside index.html. The packaging tools read
	// this line to ship the file with the Workbench.
	const SNAPSHOT_SCRIPT = 'vendor/wcag-sources.js';
	const SNAPSHOT_FORMAT = 'fettle-wcag-sources';
	const SNAPSHOT_VERSION = 1;
	const LOAD_TIMEOUT_MS = 10000;

	// About 2,500 tokens of passages at four characters to a token.
	const DEFAULT_BUDGET_CHARS = 10000;
	// The share of the budget kept back for criteria the check does not map.
	const RELATED_SHARE = 0.2;
	const RELATED_LIMIT = 3;
	const QUERY_TERM_LIMIT = 200;
	const BM25_K1 = 1.2;
	const BM25_B = 0.75;
	// A criterion the mapped criteria's own Understanding text refers to is
	// more likely to be the related one the auditor needs.
	const REFERRED_BOOST = 1.25;

	const STOP_WORDS = new Set(('a an and are as at be been but by can could did do does for from had has have how if in into is it its '
		+ 'may might more most must no nor not of on one or other should so some such than that the their them then there these they this '
		+ 'those to was were what when where whether which while who will with would you your all any each every also only same use used using')
		.split(' '));

	function usable(snapshot) {
		return Boolean(snapshot && snapshot.format === SNAPSHOT_FORMAT && snapshot.version === SNAPSHOT_VERSION
			&& Array.isArray(snapshot.passages) && snapshot.passages.length > 0 && snapshot.criteria);
	}

	// ---- loading ---------------------------------------------------------

	// One load per page at a time. A load that fails is forgotten, so the
	// next request for the snapshot tries again.
	// `options.src` names the snapshot for a page that does not sit beside
	// it, such as the Scanner's side panel; the default is SNAPSHOT_SCRIPT.
	const pendingLoads = new WeakMap();

	function loadSnapshot(view, options = {}) {
		if (!view || !view.document) return Promise.reject(new Error('The WCAG sources need a page to load into.'));
		if (usable(view.WcagSources)) return Promise.resolve(view.WcagSources);
		if (pendingLoads.has(view)) return pendingLoads.get(view);
		const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : LOAD_TIMEOUT_MS;
		const promise = new Promise((resolve, reject) => {
			const doc = view.document;
			const element = doc.createElement('script');
			let settled = false;
			let timer = null;
			const finish = loaded => {
				if (settled) return;
				settled = true;
				if (timer !== null) view.clearTimeout(timer);
				pendingLoads.delete(view);
				if (loaded && usable(view.WcagSources)) { resolve(view.WcagSources); return; }
				element.remove();
				reject(new Error('The WCAG sources could not be loaded.'));
			};
			element.src = typeof options.src === 'string' && options.src ? options.src : SNAPSHOT_SCRIPT;
			element.dataset.fettleWcagSources = String(SNAPSHOT_VERSION);
			element.addEventListener('load', () => finish(true));
			element.addEventListener('error', () => finish(false));
			timer = view.setTimeout(() => finish(false), timeoutMs);
			(doc.head || doc.documentElement).appendChild(element);
		});
		pendingLoads.set(view, promise);
		return promise;
	}

	// ---- text ------------------------------------------------------------

	function collapse(text) {
		return String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
	}

	// A quote is grounded when the passage holds it word for word. White
	// space is the one thing allowed to differ, since the snapshot keeps a
	// line break where the source had a block and a model may not.
	function quoteFound(passageText, quote) {
		const needle = collapse(quote);
		return needle !== '' && collapse(passageText).includes(needle);
	}

	function tokenize(text) {
		return (String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [])
			.map(token => (token.length > 3 && token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : token))
			.filter(token => token.length > 1 && !STOP_WORDS.has(token));
	}

	// ---- the index -------------------------------------------------------

	const indexes = new WeakMap();

	function indexFor(snapshot) {
		if (indexes.has(snapshot)) return indexes.get(snapshot);
		const documentFrequency = new Map();
		let totalLength = 0;
		const entries = snapshot.passages.map(passage => {
			const counts = new Map();
			const tokens = tokenize(passage.text);
			tokens.forEach(token => counts.set(token, (counts.get(token) || 0) + 1));
			counts.forEach((count, token) => documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1));
			totalLength += tokens.length;
			return { passage, counts, length: tokens.length };
		});
		const byId = new Map(snapshot.passages.map(passage => [passage.id, passage]));
		const index = { entries, documentFrequency, averageLength: entries.length ? totalLength / entries.length : 0, byId };
		indexes.set(snapshot, index);
		return index;
	}

	function passageById(snapshot, id) {
		if (!usable(snapshot)) return null;
		return indexFor(snapshot).byId.get(String(id || '')) || null;
	}

	// passage id -> { score, matched }, for every passage sharing a term
	// with the query.
	function scoresFor(snapshot, query) {
		const index = indexFor(snapshot);
		const terms = Array.from(new Set(tokenize(query))).slice(0, QUERY_TERM_LIMIT);
		const total = index.entries.length;
		const scores = new Map();
		index.entries.forEach(entry => {
			let score = 0;
			let matched = 0;
			terms.forEach(term => {
				const frequency = entry.counts.get(term);
				if (!frequency) return;
				const df = index.documentFrequency.get(term) || 0;
				const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
				const norm = frequency + BM25_K1 * (1 - BM25_B + BM25_B * (entry.length / (index.averageLength || 1)));
				score += idf * ((frequency * (BM25_K1 + 1)) / norm);
				matched += 1;
			});
			if (matched) scores.set(entry.passage.id, { score, matched });
		});
		return { scores, termCount: terms.length };
	}

	// ---- choosing --------------------------------------------------------

	function chunkNumber(passage) {
		const last = Number(String(passage.id).split('/').pop());
		return Number.isFinite(last) ? last : 0;
	}

	// The candidates for one mapped criterion beyond its own normative
	// text, most useful first.
	function keySectionsFor(snapshot, criterion, scores) {
		const scoreOf = passage => (scores.get(passage.id) || { score: 0 }).score;
		const own = snapshot.passages.filter(passage => passage.criterion === criterion);
		const section = name => own.filter(passage => passage.section === name);
		const ranked = list => list.slice().sort((a, b) => scoreOf(b) - scoreOf(a) || chunkNumber(a) - chunkNumber(b) || (a.id < b.id ? -1 : 1));
		const intent = ranked(section('intent'));
		const examples = ranked(section('examples')).filter(passage => scoreOf(passage) > 0);
		const definitions = ranked(snapshot.passages.filter(passage => passage.section === 'definition'
			&& Array.isArray(passage.usedBy) && passage.usedBy.includes(criterion) && scoreOf(passage) > 0)).slice(0, 2);
		const ordered = []
			.concat(section('brief'))
			.concat(intent.slice(0, 1))
			.concat(section('note'))
			.concat(definitions)
			.concat(section('failures').slice(0, 1))
			.concat(examples.slice(0, 1))
			.concat(intent.slice(1, 2).filter(passage => scoreOf(passage) > 0))
			.concat(section('sufficient-techniques').slice(0, 1));
		return ordered;
	}

	function outward(passage, tier) {
		const copy = {
			id: passage.id,
			criterion: passage.criterion,
			section: passage.section,
			kind: passage.kind,
			text: passage.text,
			url: passage.url,
			tier,
		};
		if (Array.isArray(passage.usedBy)) copy.usedBy = passage.usedBy.slice();
		return copy;
	}

	/* The passages for one check.
	     criteria      the criterion numbers the check maps, in its own order
	     query         the check's own text: question, wording, observations
	     budgetChars   the most passage text to return
	     relatedLimit  the most passages from criteria the check does not map
	   Returns { passages, usedChars, budgetChars }; each passage carries
	   `tier`, 'mapped' or 'related'. */
	function retrieve(snapshot, options = {}) {
		const budgetChars = Number.isFinite(options.budgetChars) && options.budgetChars > 0 ? Math.floor(options.budgetChars) : DEFAULT_BUDGET_CHARS;
		const relatedLimit = Number.isInteger(options.relatedLimit) && options.relatedLimit >= 0 ? options.relatedLimit : RELATED_LIMIT;
		const empty = { passages: [], usedChars: 0, budgetChars };
		if (!usable(snapshot)) return empty;
		const mapped = Array.from(new Set((options.criteria || []).map(String))).filter(criterion => snapshot.criteria[criterion]);
		const mappedSet = new Set(mapped);
		const { scores, termCount } = scoresFor(snapshot, options.query);
		const chosen = [];
		const taken = new Set();
		let used = 0;
		const take = (passage, tier, limit) => {
			if (!passage || taken.has(passage.id) || used + passage.text.length > limit) return false;
			taken.add(passage.id);
			chosen.push(outward(passage, tier));
			used += passage.text.length;
			return true;
		};

		// A related passage has to share more than one word with the check,
		// unless the check gave only one to search with.
		const neededMatches = termCount > 1 ? 2 : 1;
		const referred = new Set();
		mapped.forEach(criterion => ((snapshot.criteria[criterion] || {}).related || []).forEach(other => referred.add(other)));
		const relatedCandidates = relatedLimit === 0 ? [] : snapshot.passages
			.filter(passage => {
				if (passage.criterion) return !mappedSet.has(passage.criterion);
				return !(passage.usedBy || []).some(criterion => mappedSet.has(criterion));
			})
			.map(passage => {
				const found = scores.get(passage.id);
				if (!found || found.matched < neededMatches) return null;
				return { passage, score: found.score * (referred.has(passage.criterion) ? REFERRED_BOOST : 1) };
			})
			.filter(Boolean)
			.sort((a, b) => b.score - a.score || (a.passage.id < b.passage.id ? -1 : a.passage.id > b.passage.id ? 1 : 0));
		const mappedBudget = relatedCandidates.length ? budgetChars - Math.floor(budgetChars * RELATED_SHARE) : budgetChars;

		mapped.forEach(criterion => take(passageById(snapshot, `wcag22/${criterion}/sc`), 'mapped', budgetChars));
		const queues = mapped.map(criterion => keySectionsFor(snapshot, criterion, scores));
		for (let round = 0; queues.some(queue => round < queue.length); round += 1) {
			queues.forEach(queue => { if (round < queue.length) take(queue[round], 'mapped', mappedBudget); });
		}

		// One passage for each related criterion, best first.
		const relatedSeen = new Set();
		let relatedTaken = 0;
		relatedCandidates.forEach(candidate => {
			if (relatedTaken >= relatedLimit) return;
			const owner = candidate.passage.criterion || candidate.passage.id;
			if (relatedSeen.has(owner)) return;
			if (take(candidate.passage, 'related', budgetChars)) {
				relatedSeen.add(owner);
				relatedTaken += 1;
			}
		});
		return { passages: chosen, usedChars: used, budgetChars };
	}

	// Which document a passage comes from, by the family its id opens with.
	function documentOf(passage) {
		return String((passage && passage.id) || '').startsWith('understanding/') ? 'understanding' : 'wcag22';
	}

	return Object.freeze({
		SNAPSHOT_SCRIPT,
		SNAPSHOT_FORMAT,
		SNAPSHOT_VERSION,
		DEFAULT_BUDGET_CHARS,
		RELATED_LIMIT,
		usable,
		loadSnapshot,
		collapse,
		quoteFound,
		tokenize,
		passageById,
		retrieve,
		documentOf,
	});
}));
