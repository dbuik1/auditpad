/* Auditpad Workbench — word-level text diff for AI suggestions.
   A suggestion that rewrites wording the auditor already has is shown as one
   inline diff of that wording against the suggestion, and the auditor can
   leave individual changes out before accepting. This module is the pure
   half of that: it splits text into words, whitespace runs and single
   punctuation marks, aligns the two token lists, groups the differences into
   numbered changes, and rebuilds the text with any set of changes left out.
   The DOM rendering and the field writes stay in script.js.
   UMD: browser global `WorkbenchDiff`, module in Node
   (tests/js/smoke_workbench_diff.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchDiff = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// A word keeps an inner apostrophe ("don't", "auditor’s") so a contraction
	// changes as one unit. Every other mark stands alone, so a changed comma
	// does not take the word beside it with it.
	const TOKEN = /\s+|[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*|[^\s\p{L}\p{N}\p{M}]/gu;

	// Above this many alignment cells the middle of the text is treated as one
	// replacement. Wording this long and this different reads no better as a
	// fragmented diff, and the table would cost more memory than it is worth.
	const MAX_CELLS = 1500000;

	function tokenize(text) {
		return String(text === undefined || text === null ? '' : text).match(TOKEN) || [];
	}

	function pushOp(ops, type, text) {
		if (!text) return;
		const last = ops[ops.length - 1];
		if (last && last.type === type) last.text += text;
		else ops.push({ type, text });
	}

	// Equal, delete and insert runs, in reading order. Within a replacement
	// the deleted words come before the inserted ones.
	function diffWords(before, after) {
		const a = tokenize(before);
		const b = tokenize(after);
		let start = 0;
		while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
		let endA = a.length;
		let endB = b.length;
		while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }

		const ops = [];
		pushOp(ops, 'equal', a.slice(0, start).join(''));
		const midA = a.slice(start, endA);
		const midB = b.slice(start, endB);
		const n = midA.length;
		const m = midB.length;
		if (n && m && (n + 1) * (m + 1) <= MAX_CELLS) {
			// lcs[i * (m + 1) + j] is the longest common run of midA[i..] and
			// midB[j..], so the walk below can move forward through both.
			const width = m + 1;
			const lcs = new Uint32Array((n + 1) * width);
			for (let i = n - 1; i >= 0; i -= 1) {
				for (let j = m - 1; j >= 0; j -= 1) {
					lcs[i * width + j] = midA[i] === midB[j]
						? lcs[(i + 1) * width + j + 1] + 1
						: Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
				}
			}
			let i = 0;
			let j = 0;
			while (i < n && j < m) {
				if (midA[i] === midB[j]) { pushOp(ops, 'equal', midA[i]); i += 1; j += 1; }
				else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) { pushOp(ops, 'delete', midA[i]); i += 1; }
				else { pushOp(ops, 'insert', midB[j]); j += 1; }
			}
			while (i < n) { pushOp(ops, 'delete', midA[i]); i += 1; }
			while (j < m) { pushOp(ops, 'insert', midB[j]); j += 1; }
		} else {
			pushOp(ops, 'delete', midA.join(''));
			pushOp(ops, 'insert', midB.join(''));
		}
		pushOp(ops, 'equal', a.slice(endA).join(''));
		return mergeReplacements(ops);
	}

	// An insert that the alignment placed before a delete is the same
	// replacement read the other way round; it is put back deletion first so
	// every change reads as what goes, then what comes.
	function mergeReplacements(ops) {
		const out = [];
		ops.forEach(op => {
			const last = out[out.length - 1];
			if (op.type === 'delete' && last && last.type === 'insert') {
				const previous = out[out.length - 2];
				if (previous && previous.type === 'delete') previous.text += op.text;
				else out.splice(out.length - 1, 0, { type: 'delete', text: op.text });
				return;
			}
			pushOp(out, op.type, op.text);
		});
		return out;
	}

	function isBlank(text) {
		return /^\s+$/.test(text);
	}

	// The whitespace a change's two sides share at either end is not part of
	// the change: it moves out into the equal text beside it, so a change
	// reads "dont" to "does not" rather than "dont " to "does not ".
	function sharedEdgeWhitespace(removed, added, fromEnd) {
		let length = 0;
		while (length < removed.length && length < added.length) {
			const r = fromEnd ? removed[removed.length - 1 - length] : removed[length];
			const a = fromEnd ? added[added.length - 1 - length] : added[length];
			if (r !== a || !/\s/.test(r)) break;
			length += 1;
		}
		return length;
	}

	function appendEqual(segments, text) {
		if (!text) return;
		const last = segments[segments.length - 1];
		if (last && last.type === 'equal') last.text += text;
		else segments.push({ type: 'equal', text });
	}

	// Equal text and numbered changes. A change is one run of deletions and
	// insertions; a bare space between two such runs joins them, so "does
	// not" replacing "dont" is one change rather than two.
	function changeSegments(before, after) {
		const ops = diffWords(before, after);
		const raw = [];
		let current = null;
		ops.forEach((op, position) => {
			if (op.type === 'equal') {
				const next = ops[position + 1];
				if (current && isBlank(op.text) && next && next.type !== 'equal') {
					current.removed += op.text;
					current.added += op.text;
					return;
				}
				if (current) raw.push(current);
				current = null;
				raw.push({ type: 'equal', text: op.text });
				return;
			}
			if (!current) current = { type: 'change', removed: '', added: '' };
			if (op.type === 'delete') current.removed += op.text;
			else current.added += op.text;
		});
		if (current) raw.push(current);

		const segments = [];
		let count = 0;
		raw.forEach(segment => {
			if (segment.type === 'equal') { appendEqual(segments, segment.text); return; }
			let { removed, added } = segment;
			const lead = sharedEdgeWhitespace(removed, added, false);
			appendEqual(segments, removed.slice(0, lead));
			removed = removed.slice(lead);
			added = added.slice(lead);
			const trail = sharedEdgeWhitespace(removed, added, true);
			const trailing = removed.slice(removed.length - trail);
			removed = removed.slice(0, removed.length - trail);
			added = added.slice(0, added.length - trail);
			if (removed || added) {
				segments.push({ type: 'change', index: count, removed, added });
				count += 1;
			}
			appendEqual(segments, trailing);
		});
		return segments;
	}

	function changeCount(segments) {
		return (segments || []).filter(segment => segment.type === 'change').length;
	}

	function isLeftOut(leftOut, index) {
		if (!leftOut) return false;
		if (typeof leftOut.has === 'function') return leftOut.has(index);
		if (Array.isArray(leftOut)) return leftOut.includes(index);
		return leftOut[index] === true;
	}

	// The text with every change applied except the ones left out. With none
	// left out it is the suggestion; with all left out it is the original.
	function applyChanges(segments, leftOut) {
		return (segments || []).map(segment => {
			if (segment.type === 'equal') return segment.text;
			return isLeftOut(leftOut, segment.index) ? segment.removed : segment.added;
		}).join('');
	}

	// The smallest single edit on word boundaries that turns `before` into
	// `after`: replacing before.slice(start, end) with `text`. A field write
	// that replaces only this range leaves the caret after the last changed
	// word, never inside one.
	function editRange(before, after) {
		const a = tokenize(before);
		const b = tokenize(after);
		let first = 0;
		while (first < a.length && first < b.length && a[first] === b[first]) first += 1;
		let lastA = a.length;
		let lastB = b.length;
		while (lastA > first && lastB > first && a[lastA - 1] === b[lastB - 1]) { lastA -= 1; lastB -= 1; }
		const start = a.slice(0, first).join('').length;
		const suffix = a.slice(lastA).join('').length;
		const whole = String(after === undefined || after === null ? '' : after);
		const beforeLength = a.join('').length;
		return { start, end: beforeLength - suffix, text: whole.slice(start, whole.length - suffix) };
	}

	return Object.freeze({
		tokenize,
		diffWords,
		changeSegments,
		changeCount,
		applyChanges,
		editRange,
	});
}));
