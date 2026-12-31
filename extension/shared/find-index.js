/* Auditpad Scanner — Find's index.
   One searchable list of every tool, scan mode, export, setting and
   command, and the search over it: by name, and by WCAG criterion number.
   The panel builds the entries from the helper registry and from its own
   controls; nothing here reads the page or the browser, so Node smokes can
   drive it directly. Find is an index only: it holds no work.
   Loadable in the browser (global `ScannerFind`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerFind = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	/* The result groups, in the order Find shows them. With nothing typed,
	   Find lists the tools only: the audit's own first, then any the
	   question packs set aside, which stay findable but out of the steps. */
	const GROUPS = ['audit', 'setAside', 'commands', 'settings'];
	const EMPTY_QUERY_GROUPS = ['audit', 'setAside'];

	/* A tool is set aside when the composed question set has none of the
	   checks it serves. A tool that claims no check is never set aside:
	   there is nothing a pack could have removed. */
	function isSetAside(helper, isActiveQuestion) {
		const questions = helper && Array.isArray(helper.questions) ? helper.questions : [];
		if (!questions.length || typeof isActiveQuestion !== 'function') return false;
		return questions.every(id => !isActiveQuestion(id));
	}

	// One entry per helper, in the registry's order.
	function toolEntries(helpers, order, isActiveQuestion) {
		return (Array.isArray(order) ? order : [])
			.map(id => helpers && helpers[id])
			.filter(helper => helper && helper.id && helper.title)
			.map(helper => ({
				id: `tool:${helper.id}`,
				kind: 'tool',
				toolId: helper.id,
				name: String(helper.title),
				criteria: Array.isArray(helper.wcag) ? helper.wcag.map(String) : [],
				group: isSetAside(helper, isActiveQuestion) ? 'setAside' : 'audit',
			}));
	}

	/* The tools a question set sets aside, read from that set's own
	   checklist rather than from the active one, so one pack's effect can be
	   named while another set is running. */
	function setAsideTools(helpers, order, checklistConfig) {
		const ids = new Set();
		const sections = checklistConfig && typeof checklistConfig === 'object' ? Object.values(checklistConfig) : [];
		sections.forEach(list => (Array.isArray(list) ? list : []).forEach(question => {
			if (!question || typeof question.id !== 'string') return;
			ids.add(question.id);
			if (question.subQuestion && typeof question.subQuestion.id === 'string') ids.add(question.subQuestion.id);
		}));
		return toolEntries(helpers, order, id => ids.has(id)).filter(entry => entry.group === 'setAside');
	}

	/* A query is read as a criterion number when it is one to three
	   dot-separated numbers, with or without a closing dot: "1", "1.4",
	   "1.4.10". */
	function criterionQuery(query) {
		const text = String(query || '').trim().replace(/\.$/, '');
		return /^\d+(?:\.\d+){0,2}$/.test(text) ? text : '';
	}

	/* A criterion number matches a code whole, or as its leading segments:
	   "1.4" finds 1.4.3 and 1.4.10, while "1.4.1" finds 1.4.1 and never
	   1.4.10 or 1.4.11. */
	function criterionMatches(code, query) {
		const c = String(code || '');
		return c === query || c.startsWith(`${query}.`);
	}

	function words(text) {
		return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
	}

	/* Every typed word starts a word of the entry's name or keywords, in
	   any order and any case, so "tab stop" finds "Tab-stop and focus-order
	   visualiser". A criterion-shaped query is matched against the name as
	   typed, so "320" finds a name holding "320 px" but "1.4.1" cannot match a
	   name through its separate digits. */
	function nameMatches(entry, query) {
		const haystack = [entry.name].concat(Array.isArray(entry.keywords) ? entry.keywords : []).join(' ');
		if (criterionQuery(query)) {
			const typed = String(query).trim().toLowerCase();
			return haystack.toLowerCase().split(/\s+/).some(word => word.startsWith(typed));
		}
		const typedWords = words(query);
		if (!typedWords.length) return false;
		const own = words(haystack);
		return typedWords.every(typed => own.some(word => word.startsWith(typed)));
	}

	function matches(entry, query) {
		if (!entry) return false;
		const text = String(query || '').trim();
		if (!text) return true;
		const code = criterionQuery(text);
		if (code && (entry.criteria || []).some(criterion => criterionMatches(criterion, code))) return true;
		return nameMatches(entry, text);
	}

	/* The entries a query finds, grouped in GROUPS order with each group in
	   the index's own order. Groups with no match are left out. */
	function search(entries, query) {
		const text = String(query || '').trim();
		const shown = text ? GROUPS : EMPTY_QUERY_GROUPS;
		const list = Array.isArray(entries) ? entries : [];
		return shown
			.map(group => ({ group, entries: list.filter(entry => entry && entry.group === group && matches(entry, text)) }))
			.filter(result => result.entries.length);
	}

	return {
		GROUPS,
		isSetAside,
		toolEntries,
		setAsideTools,
		criterionQuery,
		matches,
		search,
	};
}));
