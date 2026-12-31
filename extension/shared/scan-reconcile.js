/* Auditpad Scanner — persistent scan identity and conservative rescan matching.
   Pure data logic: browser storage and id generation stay with the worker. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./finding.js'));
	} else {
		root.ScannerScanReconcile = factory(root.ScannerFinding);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerFinding) {
	'use strict';

	const IDENTITY_VERSION = ScannerFinding.IDENTITY_VERSION;
	const occurrencesOf = ScannerFinding.occurrencesOf;
	const clone = ScannerFinding.clone;

	function text(value) {
		return String(value == null ? '' : value).trim();
	}

	function stateLabel(finding) {
		return text(finding && finding.stateLabel);
	}

	function stateSignature(finding) {
		return text(finding && finding.stateSignature);
	}

	function validId(value) {
		return text(value).length > 0;
	}

	function ensureSessionIdentity(session, createId) {
		const target = session && typeof session === 'object' ? session : {};
		const makeId = typeof createId === 'function'
			? createId
			: kind => `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
		let changed = false;
		if (!validId(target.runId)) {
			target.runId = makeId('run');
			changed = true;
		}
		if (Number(target.identityVersion || 0) !== IDENTITY_VERSION) {
			target.identityVersion = IDENTITY_VERSION;
			changed = true;
		}
		const pages = target.pages && typeof target.pages === 'object' ? target.pages : {};
		if (pages !== target.pages) {
			target.pages = pages;
			changed = true;
		}
		Object.keys(pages).forEach(pageKey => {
			const page = pages[pageKey] && typeof pages[pageKey] === 'object' ? pages[pageKey] : {};
			if (page !== pages[pageKey]) {
				pages[pageKey] = page;
				changed = true;
			}
			if (!validId(page.sourcePageId)) {
				page.sourcePageId = makeId('page');
				changed = true;
			}
			if (Number(page.identityVersion || 0) !== IDENTITY_VERSION) {
				page.identityVersion = IDENTITY_VERSION;
				changed = true;
			}
		});
		return { session: target, changed };
	}

	function dimensionsMatch(previous, next, pageUrl, label) {
		return sameView(previous, next, pageUrl, label) && text(previous.status) === text(next.status);
	}

	function sameView(previous, next, pageUrl, label) {
		return text(previous && previous.pageUrl) === text(pageUrl)
			&& text(next && next.pageUrl) === text(pageUrl)
			&& validId(previous && previous.sourcePageId)
			&& text(previous && previous.sourcePageId) === text(next && next.sourcePageId)
			&& stateLabel(previous) === text(label)
			&& stateLabel(next) === text(label)
			&& stateSignature(previous) === stateSignature(next)
			&& text(previous && previous.ruleId) === text(next && next.ruleId);
	}

	function exactOccurrencePairs(previous, next) {
		const before = occurrencesOf(previous);
		const after = occurrencesOf(next);
		if (!before.length || before.length !== after.length) return null;
		const byFingerprint = new Map();
		for (const occurrence of before) {
			const fingerprint = text(occurrence && occurrence.fingerprint);
			if (!fingerprint || byFingerprint.has(fingerprint)) return null;
			byFingerprint.set(fingerprint, occurrence);
		}
		const seen = new Set();
		const pairs = [];
		for (const occurrence of after) {
			const fingerprint = text(occurrence && occurrence.fingerprint);
			if (!fingerprint || seen.has(fingerprint) || !byFingerprint.has(fingerprint)) return null;
			seen.add(fingerprint);
			pairs.push({ previous: byFingerprint.get(fingerprint), next: occurrence });
		}
		return seen.size === byFingerprint.size ? pairs : null;
	}

	function stableKeyOf(occurrence) {
		return ScannerFinding.occurrenceStableKey(occurrence);
	}

	const { coveredKeysOf, notedKeysOf } = ScannerFinding;

	const PICTURE_FIELDS = ['screenshot', 'screenshotOccurrenceId', 'screenshotView', 'screenshotState', 'screenshotReason', 'screenshotError', 'screenshotIncludesTags', 'screenshotRetaken', 'screenshotStateLabel'];

	// A saved picture stays with the element it shows for as long as a rescan
	// still finds that element, even where the rest of the finding changed.
	// `newer` is a picture taken since the one on `after`.
	function carryPicture(before, after, newer) {
		if (!before.screenshot || (after.screenshot && !newer && (after.screenshotRetaken || !before.screenshotRetaken)) || !ScannerFinding.pictureHasElement(before)) return false;
		const shown = ScannerFinding.representativeOccurrenceFor(before);
		if (!shown) return false;
		const found = occurrencesOf(after);
		const idAt = index => ScannerFinding.occurrenceIdFor(after.id, found[index], index);
		const at = [
			(occurrence, index) => idAt(index) === shown.id,
			occurrence => !!text(occurrence && occurrence.fingerprint) && text(occurrence.fingerprint) === text(shown.occurrence.fingerprint),
			occurrence => stableKeyOf(occurrence) === stableKeyOf(shown.occurrence),
		].map(same => found.findIndex(same)).find(index => index >= 0);
		if (at === undefined) return false;
		PICTURE_FIELDS.forEach(field => {
			if (field in before) after[field] = before[field];
			else delete after[field];
		});
		after.screenshotOccurrenceId = idAt(at);
		return true;
	}

	/* A finding holds one picture, so where a rescan joins several findings one
	   the auditor took goes before one a scan took. */
	function carryPictures(beforeGroup, afterGroup, newer) {
		afterGroup.forEach(after => {
			const rank = before => (before.screenshotRetaken ? 2 : 0) + (before.id === after.id ? 1 : 0);
			beforeGroup.slice().sort((a, b) => rank(b) - rank(a)).some(before => carryPicture(before, after, newer));
		});
	}

	// A saved picture by its image, its view and the element it shows. Two
	// pages, or two elements on one, can have pictures with the same pixels.
	function pictureKey(finding) {
		const shown = ScannerFinding.representativeOccurrenceFor(finding);
		return JSON.stringify([finding.screenshot, finding.pageUrl, finding.ruleId, stateLabel(finding), shown ? stableKeyOf(shown.occurrence) : '']);
	}

	/* What the auditor recorded on `before` that no finding in `after` holds:
	   pictures they took again and notes they wrote. Findings a rescan joined
	   keep one copy of a note they shared. */
	function droppedWork(before, after) {
		const pictures = new Set(after.map(pictureKey));
		return {
			pictures: before.filter(finding => finding.screenshotRetaken && finding.screenshot && !pictures.has(pictureKey(finding))).length,
			notes: before.filter(before => {
				const note = text(before.resolution && before.resolution.note);
				return note && !after.some(finding => finding.ruleId === before.ruleId && finding.pageUrl === before.pageUrl
					&& stateLabel(finding) === stateLabel(before) && sharesElement(before, finding, notedKeysOf)
					&& text(finding.resolution && finding.resolution.note).includes(note));
			}).length,
		};
	}

	function outcomeOf(finding) {
		return text(finding.resolution && finding.resolution.outcome);
	}

	function noteOf(finding) {
		return text(finding.resolution && finding.resolution.note);
	}

	const allKeys = (findings, keysOf) => [...new Set(findings.flatMap(keysOf))];

	/* Whether `after` still has an element the decision (or with
	   `notedKeysOf` the note) on `before` was made on, which is not every
	   element a rescan has since added to it. A finding about the whole page
	   has no elements to share, so it is the same one wherever its rule is. */
	function sharesElement(before, after, keysOf = coveredKeysOf) {
		const [old, next] = [occurrencesOf(before), occurrencesOf(after)];
		if (!old.length || !next.length) return !old.length && !next.length;
		const covered = new Set(keysOf(before));
		return next.some(occurrence => covered.has(stableKeyOf(occurrence)));
	}

	// A confirmed finding outranks a Workbench reminder, which outranks no
	// issue: when two earlier items for one rule disagree, the merged item
	// keeps the decision that carries the most forward.
	const OUTCOME_RANK = { finding: 3, manual: 2, 'no-issue': 1 };

	/* Needs-review carry-over, per occurrence. The previous items for one rule
	   on one page (more than one only in a session stored before duplicates
	   were merged) are matched to the new item occurrence by occurrence: the
	   exact fingerprint first, then the stable key (target path, frame and
	   the element's own words). Matched occurrences keep their ids; the item
	   keeps the id of the previous item it shares most occurrences with. */
	function carryReviewGroup(beforeGroup, after) {
		const afterOccurrences = occurrencesOf(after);
		const usedIds = new Set();
		const tally = new Map();
		const byFingerprint = new Map();
		const byKey = new Map();
		beforeGroup.forEach(before => {
			occurrencesOf(before).forEach((occurrence, index) => {
				const entry = { finding: before, occurrence, id: ScannerFinding.occurrenceIdFor(before.id, occurrence, index) };
				const fingerprint = text(occurrence && occurrence.fingerprint);
				if (fingerprint) {
					if (!byFingerprint.has(fingerprint)) byFingerprint.set(fingerprint, []);
					byFingerprint.get(fingerprint).push(entry);
				}
				const key = stableKeyOf(occurrence);
				if (!byKey.has(key)) byKey.set(key, []);
				byKey.get(key).push(entry);
			});
		});
		const takeFrom = list => (list || []).find(entry => !usedIds.has(entry.id) && validId(entry.id));
		afterOccurrences.forEach(occurrence => {
			const match = takeFrom(byFingerprint.get(text(occurrence && occurrence.fingerprint)))
				|| takeFrom(byKey.get(stableKeyOf(occurrence)));
			if (!match) return;
			usedIds.add(match.id);
			occurrence.id = match.id;
			tally.set(match.finding, (tally.get(match.finding) || 0) + 1);
		});
		let identity = null;
		tally.forEach((count, finding) => {
			if (!identity || count > tally.get(identity)) identity = finding;
		});
		if (identity && validId(identity.id)) after.id = identity.id;

		return !!identity;
	}

	/* The decision and the notes on `after`, from every earlier finding of its
	   rule in this view. A confirmation follows its element between a
	   suggested check and a certain failure; the other decisions are about
	   suggested checks alone. A note stays with its element whichever decision
	   wins, except on a failure nobody confirmed, which shows no note.

	   A no-issue decision that does not cover every new occurrence lists the
	   uncovered ones as pendingOccurrenceIds, which every surface reads as
	   undecided and names ("1 new occurrence since you marked this no
	   issue"). A confirmed finding or a Workbench reminder speaks for the whole rule on the page
	   while any element it was made on is still there, so it carries whole
	   then. No decision or note carries once every one has gone. */
	function carryDecisions(view, after) {
		const review = after.status === 'needsReview';
		const decided = view.filter(before => OUTCOME_RANK[outcomeOf(before)] && sharesElement(before, after)
			&& (outcomeOf(before) === 'finding' || (review && before.status === 'needsReview')));
		const best = decided.slice().sort((a, b) => OUTCOME_RANK[outcomeOf(b)] - OUTCOME_RANK[outcomeOf(a)])[0];
		const outcome = best ? outcomeOf(best) : '';
		const noted = review || outcome === 'finding' ? view.filter(before => noteOf(before) && sharesElement(before, after, notedKeysOf)) : [];
		noted.sort((a, b) => (b.status === after.status) - (a.status === after.status));
		after.resolution = null;
		if (!best && !noted.length) return { carried: false, pending: 0 };
		const resolution = best ? clone(best.resolution) : {};
		['pendingOccurrenceIds', 'pendingSource', 'noteKeys'].forEach(field => { delete resolution[field]; });
		Object.assign(resolution, { outcome, note: [...new Set(noted.map(noteOf))].join('\n') });
		if (noted.length) resolution.noteKeys = allKeys(noted, notedKeysOf);
		after.resolution = resolution;
		const same = decided.filter(before => outcomeOf(before) === outcome);
		if (!best) return { carried: false, pending: 0 };
		if (outcome !== 'no-issue') {
			// The decision shows for the whole finding, and is remembered as
			// made on these elements, so it goes when the last of them has.
			resolution.occurrenceKeys = allKeys(same, coveredKeysOf);
			return { carried: true, pending: 0 };
		}
		const source = same.some(before => before.resolution.pendingSource === 'element') ? 'element' : 'rescan';
		return { carried: true, pending: ScannerFinding.applyNoIssue(after, resolution, allKeys(same, coveredKeysOf), source) };
	}

	function reconcileRescan(previousFindings, nextFindings, pageUrl, label) {
		const previous = Array.isArray(previousFindings) ? previousFindings : [];
		const next = Array.isArray(nextFindings) ? nextFindings : [];
		const eligiblePrevious = previous.filter(finding =>
			finding && !finding.source && dimensionsMatch(finding, finding, pageUrl, label));
		const groups = new Map();
		eligiblePrevious.forEach(finding => {
			const key = `${text(finding.ruleId)}\u0000${text(finding.status)}`;
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(finding);
		});
		const nextGroups = new Map();
		next.forEach(finding => {
			if (!dimensionsMatch(finding, finding, pageUrl, label)) return;
			const key = `${text(finding.ruleId)}\u0000${text(finding.status)}`;
			if (!nextGroups.has(key)) nextGroups.set(key, []);
			nextGroups.get(key).push(finding);
		});

		let matched = 0;
		let carried = 0;
		let reopened = 0;
		const previousFor = (afterGroup, key) => (groups.get(key) || []).filter(before => dimensionsMatch(before, afterGroup[0], pageUrl, label));
		nextGroups.forEach((afterGroup, key) => {
			const beforeGroup = previousFor(afterGroup, key);
			if (!beforeGroup.length) return;
			if (afterGroup.length === 1 && afterGroup[0].status === 'needsReview') {
				if (carryReviewGroup(beforeGroup, afterGroup[0])) matched += 1;
				return;
			}
			// Violations keep the conservative one-to-one exact match: their
			// identity feeds the exported occurrence ledger. The confirmation a
			// violation can hold from when it was a check is carried below.
			const before = beforeGroup[0];
			const after = afterGroup[0];
			const pairs = beforeGroup.length === 1 && afterGroup.length === 1 ? exactOccurrencePairs(before, after) : null;
			if (!pairs || !validId(before.id) || pairs.some(pair => !validId(pair.previous.id))) return;
			after.id = before.id;
			pairs.forEach(pair => { pair.next.id = pair.previous.id; });
			matched += 1;
		});
		// Last, because a picture is filed by the ids settled above.
		nextGroups.forEach(afterGroup => afterGroup.forEach(after => {
			const view = eligiblePrevious.filter(before => sameView(before, after, pageUrl, label));
			carryPictures(view, [after]);
			const result = carryDecisions(view, after);
			if (after.status !== 'needsReview') return;
			if (result.carried && !result.pending) carried += 1;
			if (result.pending) reopened += 1;
		}));
		return { findings: next, matched, carried, reopened };
	}

	return {
		IDENTITY_VERSION,
		PICTURE_FIELDS,
		ensureSessionIdentity,
		exactOccurrencePairs,
		coveredKeysOf,
		droppedWork,
		pictureKey,
		carryPictures,
		carryDecisions,
		reconcileRescan,
	};
}));
