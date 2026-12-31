/* Auditpad Scanner — the finding shape's shared primitives.
   Three builders produce a finding record — axe results in normalise.js,
   helper outcomes and parked observations in helpers.js — and every consumer
   reads the occurrence list, mints an occurrence id and chooses the
   representative occurrence through the functions here. No other module
   falls back from `occurrences` to `elements` or spells the `-o<n>` id form;
   extension/tests/smoke_finding_shape.js fails on a second copy. No
   dependencies, so it loads ahead of every module that uses it in the
   worker, the panel and the injected page bundles. Loadable in the browser (global `ScannerFinding`) and in
   Node. */
(function (root, factory) {
	const mod = factory();
	if (typeof module === 'object' && module.exports) module.exports = mod;
	else root.ScannerFinding = mod;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// The product name stamped on every finding and export. The Workbench
	// matches it in workbench-evidence.js and compatibility/registry.json
	// registers it beside the input-only former name.
	const TOOL_NAME = 'Auditpad Scanner';
	const IDENTITY_VERSION = 1;

	// `elements` is the older name for the occurrence list: a session stored
	// before `occurrences` existed carries only that field.
	function occurrencesOf(finding) {
		if (finding && Array.isArray(finding.occurrences)) return finding.occurrences;
		return finding && Array.isArray(finding.elements) ? finding.elements : [];
	}

	// The base id is passed in so a caller minting against a source finding
	// and one minting against a merged export finding show which at the call.
	function occurrenceIdFor(baseId, occurrence, index) {
		return String(occurrence && occurrence.id || `${baseId}-o${index + 1}`);
	}

	function occurrenceAt(finding, occurrences, index) {
		return { occurrence: occurrences[index], index, id: occurrenceIdFor(finding.id, occurrences[index], index) };
	}

	// Resolves an action's target: an explicit occurrence id wins and misses
	// resolve to nothing; otherwise a valid index, or the only occurrence.
	function occurrenceForAction(finding, occurrenceId, elementIndex) {
		const occurrences = occurrencesOf(finding);
		const id = String(occurrenceId || '').trim();
		if (id) {
			const exactIndex = occurrences.findIndex((occurrence, index) => occurrenceIdFor(finding.id, occurrence, index) === id);
			return exactIndex >= 0 ? occurrenceAt(finding, occurrences, exactIndex) : null;
		}
		const index = Number(elementIndex);
		if (Number.isInteger(index) && index >= 0 && index < occurrences.length) return occurrenceAt(finding, occurrences, index);
		if (occurrences.length === 1) return occurrenceAt(finding, occurrences, 0);
		return null;
	}

	// The occurrence the representative screenshot belongs to: the recorded
	// one while it still resolves, else the first with a selector or frame.
	function representativeOccurrenceFor(finding) {
		const recordedId = String(finding && finding.screenshotOccurrenceId || '').trim();
		if (recordedId) {
			const recorded = occurrenceForAction(finding, recordedId, -1);
			if (recorded) return recorded;
		}
		const occurrences = occurrencesOf(finding);
		const index = occurrences.findIndex(occurrence => occurrence && (occurrence.target || occurrence.frame));
		return index >= 0 ? occurrenceAt(finding, occurrences, index) : null;
	}

	// Whether the element a recorded picture shows is still on the finding.
	function pictureHasElement(finding) {
		const recorded = String(finding && finding.screenshotOccurrenceId || '').trim();
		return !recorded || !!occurrenceForAction(finding, recorded, -1);
	}

	// The one deep copy on the Scanner side. Recursive rather than a JSON
	// round-trip so a key holding `undefined` survives and a stored session
	// cloned twice through different modules stays deep-equal.
	function clone(value) {
		if (Array.isArray(value)) return value.map(clone);
		if (value && typeof value === 'object') {
			const copy = {};
			Object.keys(value).forEach(key => { copy[key] = clone(value[key]); });
			return copy;
		}
		return value;
	}

	// Completes a builder's record with the fields every finding carries:
	// the occurrence list under both names (the same array, so capture and
	// render paths written against `elements` see exactly the ledger the
	// export reads), its count, the identity version and the tool name.
	function completeFinding(fields, occurrences) {
		const list = Array.isArray(occurrences) ? occurrences : [];
		return Object.assign(fields, {
			identityVersion: IDENTITY_VERSION,
			occurrences: list,
			elements: list,
			elementCount: list.length,
			tool: TOOL_NAME,
		});
	}

	function hash32(value, seed) {
		let hash = seed >>> 0;
		for (let i = 0; i < value.length; i += 1) {
			hash ^= value.charCodeAt(i);
			hash = Math.imul(hash, 16777619);
		}
		return (hash >>> 0).toString(16).padStart(8, '0');
	}

	// The words an element shows or announces, read from its recorded markup:
	// text content plus the naming attributes. Attributes that do not name the
	// element (classes, data attributes, inline styles) are left out, so a
	// change to them leaves the element's identity unchanged.
	const NAMING_ATTRIBUTE_RE = /\s(aria-label|alt|title|placeholder|value|aria-labelledby|href|src|name|type|role)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
	function occurrenceContentText(html) {
		const source = String(html || '');
		const names = [];
		const openTags = source.match(/<[a-z][^>]*>/gi) || [];
		openTags.forEach(tag => {
			const name = (tag.match(/^<([a-z0-9-]+)/i) || [])[1] || '';
			names.push(name.toLowerCase());
			NAMING_ATTRIBUTE_RE.lastIndex = 0;
			let match = NAMING_ATTRIBUTE_RE.exec(tag);
			while (match) {
				const value = match[3] != null ? match[3] : (match[4] != null ? match[4] : match[5]);
				names.push(`${match[1].toLowerCase()}=${String(value || '').trim()}`);
				match = NAMING_ATTRIBUTE_RE.exec(tag);
			}
		});
		const text = source.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
		return `${names.join(' ')}|${text}`;
	}

	/* A rescan-stable key for one occurrence: where it sits (the target path
	   and frame) and what it says (its text and naming attributes). The raw
	   markup is deliberately not part of it, so an unrelated attribute change
	   keeps the auditor's decision attached. It carries no page, so the same
	   element on two sample pages shares a key. */
	function occurrenceStableKey(occurrence) {
		const o = occurrence || {};
		const path = Array.isArray(o.targetPath) && o.targetPath.length
			? o.targetPath.map(step => String(step == null ? '' : step)).join(' ')
			: String(o.target || '');
		const material = `${path}\u0000${String(o.frame || '')}\u0000${occurrenceContentText(o.html)}`;
		return `osk1-${hash32(material, 2166136261)}${hash32(material, 3339675911)}`;
	}

	/* A no-issue decision covers the occurrences it was made on. Occurrences a
	   later scan found that the decision never saw are listed on the
	   resolution as pendingOccurrenceIds, and until the auditor looks at them
	   the item counts as undecided. Ids not on the finding are ignored. */
	function pendingOccurrenceIds(finding) {
		const resolution = finding && finding.resolution;
		if (!resolution || !Array.isArray(resolution.pendingOccurrenceIds) || !resolution.pendingOccurrenceIds.length) return [];
		const present = new Set(occurrencesOf(finding).map((occurrence, index) => occurrenceIdFor(finding.id, occurrence, index)));
		return resolution.pendingOccurrenceIds.map(String).filter(id => present.has(id));
	}

	// The occurrence keys a stored decision covers: the keys recorded on it by
	// an earlier carry-over, else every occurrence the finding held when the
	// decision was made, less any it was still waiting on.
	function coveredKeysOf(finding) {
		const resolution = finding && finding.resolution;
		if (!resolution) return [];
		if (Array.isArray(resolution.occurrenceKeys)) return resolution.occurrenceKeys.map(String);
		const pending = new Set(pendingOccurrenceIds(finding));
		return occurrencesOf(finding)
			.filter((occurrence, index) => !pending.has(occurrenceIdFor(finding.id, occurrence, index)))
			.map(occurrenceStableKey);
	}

	/* The elements a note was written about. They are kept apart from the
	   decision's own, because a decision can change while the note stays. */
	function notedKeysOf(finding) {
		const resolution = finding && finding.resolution;
		if (!resolution || !String(resolution.note || '').trim()) return [];
		return Array.isArray(resolution.noteKeys) ? resolution.noteKeys.map(String) : coveredKeysOf(finding);
	}

	// The note as a new decision on the finding keeps it.
	function keptNote(finding) {
		const note = String(finding && finding.resolution && finding.resolution.note || '');
		return note.trim() ? { note, noteKeys: notedKeysOf(finding) } : { note };
	}

	// A note the auditor types is about every element the finding shows then.
	function setNote(finding, note) {
		if (String(finding.resolution.note || '') === note) return;
		finding.resolution.note = note;
		if (note) finding.resolution.noteKeys = occurrencesOf(finding).map(occurrenceStableKey);
		else delete finding.resolution.noteKeys;
	}

	/* Puts a no-issue decision that covers `keys` on a finding, listing the
	   occurrences it does not cover as pending. `source` says why they wait:
	   elements the auditor had not reached stay "still to check" ('element'),
	   and anything else the decision never saw is new ('rescan'). */
	function applyNoIssue(finding, resolution, keys, source) {
		const covered = new Set(keys);
		const pending = [];
		occurrencesOf(finding).forEach((occurrence, index) => {
			if (!covered.has(occurrenceStableKey(occurrence))) pending.push(occurrenceIdFor(finding.id, occurrence, index));
		});
		resolution.occurrenceKeys = Array.from(covered);
		delete resolution.pendingOccurrenceIds;
		delete resolution.pendingSource;
		if (pending.length) {
			resolution.pendingOccurrenceIds = pending;
			resolution.pendingSource = source;
		}
		finding.resolution = resolution;
		return pending.length;
	}

	// The outcome every surface, count and export reads: the stored outcome,
	// except a no-issue decision with occurrences it never saw, which reads
	// as undecided.
	function resolutionOutcome(finding) {
		const outcome = String(finding && finding.resolution && finding.resolution.outcome || '').trim();
		if (outcome === 'no-issue' && pendingOccurrenceIds(finding).length) return '';
		return outcome;
	}

	return {
		TOOL_NAME,
		IDENTITY_VERSION,
		clone,
		occurrencesOf,
		occurrenceIdFor,
		occurrenceForAction,
		representativeOccurrenceFor,
		pictureHasElement,
		completeFinding,
		occurrenceStableKey,
		hash32,
		pendingOccurrenceIds,
		coveredKeysOf,
		notedKeysOf,
		keptNote,
		setNote,
		applyNoIssue,
		resolutionOutcome,
	};
}));
