/* Auditpad Workbench — tips.
   The tips the corner note offers after a pause, the order they come round
   in, and the stored Show tips preference. Each tip's words are in
   workbench-copy.js under tips.clauses, by the same id; whether a tip's
   feature is there to show, and already in use, is read from the live page
   by script.js and passed in, so everything here is pure and Node smokes
   drive it directly.
   UMD: browser global `WorkbenchTips`, module in Node
   (tests/js/smoke_workbench_tips.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchTips = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	/* `place` is where a tip can show: `page` in the corner of the audit,
	   `editor` inside the summary editor only, since its feature is there. */
	const TIPS = Object.freeze([
		{ id: 'find', place: 'page' },
		{ id: 'retest', place: 'page' },
		{ id: 'statement', place: 'page' },
		{ id: 'all-audits', place: 'page' },
		{ id: 'scanner-import', place: 'page' },
		{ id: 'folder-copies', place: 'page' },
		{ id: 'full-report-preview', place: 'page' },
		{ id: 'summary-editor', place: 'page' },
		{ id: 'summary-key', place: 'editor' },
		{ id: 'bulk-sample-pages', place: 'page' },
		{ id: 'copy-environment', place: 'page' },
		{ id: 'paste-screenshot', place: 'page' },
		{ id: 'bulk-findings', place: 'page' },
		{ id: 'organiser', place: 'page' },
		{ id: 'more-formats', place: 'page' },
		{ id: 'acr', place: 'page' },
		{ id: 'template', place: 'page' },
		{ id: 'live-wording-edit', place: 'page' },
		{ id: 'report-format', place: 'page' },
		{ id: 'packs', place: 'page' },
		{ id: 'combinations-not-tested', place: 'page' },
		{ id: 'remember-reason', place: 'page' },
		{ id: 'scanner-flags', place: 'page' },
		{ id: 'scanner-tabs', place: 'page' },
		{ id: 'review-feedback', place: 'page' },
		{ id: 'workspace', place: 'page' },
		{ id: 'keyboard-settings', place: 'page' },
		{ id: 'ai-proposes', place: 'page' },
		{ id: 'ai-draft-summary', place: 'editor' },
		{ id: 'ai-testing-coach', place: 'page' },
		{ id: 'ai-house-style', place: 'page' },
		{ id: 'ai-mode', place: 'page' },
		{ id: 'ai-check-answer', place: 'page' },
		{ id: 'ai-thin-evidence', place: 'page' },
	].map(Object.freeze));

	/* The next tip for `place`: the first one after `last` in the table's
	   order, going round, that has not shown this session and that
	   `offered(id)` accepts, which says the feature is there and not yet in
	   use. `last` is the tip shown most recently, kept between sessions, so
	   each session carries on where the one before stopped. Null when none
	   is left. */
	function nextTip(options = {}) {
		const tips = Array.isArray(options.tips) ? options.tips : TIPS;
		const seen = new Set(options.seen || []);
		const offered = typeof options.offered === 'function' ? options.offered : () => true;
		const start = tips.findIndex(tip => tip.id === options.last) + 1;
		for (let step = 0; step < tips.length; step += 1) {
			const tip = tips[(start + step) % tips.length];
			if (tip.place !== (options.place || 'page') || seen.has(tip.id)) continue;
			if (offered(tip.id)) return tip.id;
		}
		return null;
	}

	/* The stored preference is { show, last }. `show` is absent until the
	   person sets Show tips; until then tips follow the workspace preset,
	   off under Barebones, which leaves just the form. */
	function readPreference(raw) {
		let value = null;
		try { value = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { value = null; }
		const result = {};
		if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
		if (typeof value.show === 'boolean') result.show = value.show;
		if (typeof value.last === 'string' && TIPS.some(tip => tip.id === value.last)) result.last = value.last;
		return result;
	}

	function tipsShown(preference, preset) {
		if (preference && typeof preference.show === 'boolean') return preference.show;
		return preset !== 'barebones';
	}

	return { TIPS, nextTip, readPreference, tipsShown };
}));
