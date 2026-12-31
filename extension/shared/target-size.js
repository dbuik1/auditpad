/* Auditpad Scanner — WCAG 2.2 SC 2.5.8 Target Size (Minimum) overlay
   helper. A content script (built elsewhere) collects raw geometry for every
   interactive target on the page; this module is the pure evaluation logic
   that decides which targets fail 2.5.8, so the same logic can be exercised in
   a Node smoke test as well as in the browser overlay. No DOM/browser APIs —
   pure functions only. Loadable in the browser (global `ScannerTargetSize`)
   and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerTargetSize = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// SC 2.5.8 Target Size (Minimum): the target's bounding box, or its
	// undersized-but-spaced allowance, is measured against this CSS px value.
	var MIN_TARGET_SIZE = 24;
	var TARGET_RADIUS = MIN_TARGET_SIZE / 2; // the 24 px-diameter circle's radius.

	/* Does a circle of the given radius, centred at (cx, cy), intersect the
	   axis-aligned rectangle `rect`? Clamp the circle's centre to the rect to
	   find the nearest point on/in the rect, then compare the squared distance
	   to the squared radius. Touching exactly at the boundary does NOT count
	   as intersecting — the Understanding 2.5.8 guidance treats the minimum
	   spacing as satisfied at exactly 24 px, so this uses a strict `<`. */
	function circleIntersectsRect(cx, cy, radius, rect) {
		var left = rect.x;
		var top = rect.y;
		var right = rect.x + rect.width;
		var bottom = rect.y + rect.height;

		var clampedX = Math.max(left, Math.min(cx, right));
		var clampedY = Math.max(top, Math.min(cy, bottom));

		var dx = cx - clampedX;
		var dy = cy - clampedY;
		return (dx * dx + dy * dy) < (radius * radius);
	}

	/* Do two circles of the given radius, centred at (c1x, c1y) and (c2x, c2y),
	   intersect? Equivalent to asking whether the centres are closer together
	   than the sum of the radii (here, both circles share the same radius, so
	   that sum is the 24 px target diameter). Exactly 24 px apart does NOT
	   count as intersecting (strict `<`), matching the "distance between
	   centres of 24 CSS pixels" wording in the Understanding 2.5.8 guidance. */
	function circlesIntersect(c1x, c1y, c2x, c2y, radius) {
		var dx = c1x - c2x;
		var dy = c1y - c2y;
		var distanceSquared = (dx * dx) + (dy * dy);
		var threshold = (radius * 2) * (radius * 2);
		return distanceSquared < threshold;
	}

	/* Does `outer` fully contain `inner`? Every edge of `inner` must sit within
	   or exactly on `outer`'s edges. This recognises nested/composite
	   controls (e.g. an icon button inside a larger link block) so the pair is
	   not penalised for "overlapping" each other in the spacing check — they
	   are effectively one control for 2.5.8 purposes. */
	function rectContainsRect(outer, inner) {
		return inner.x >= outer.x
			&& inner.y >= outer.y
			&& (inner.x + inner.width) <= (outer.x + outer.width)
			&& (inner.y + inner.height) <= (outer.y + outer.height);
	}

	// Round a CSS px dimension to at most one decimal place, preferring a
	// whole number when the rounded value is integral (e.g. 24 rather than
	// 24.0), for compact, readable reporting.
	function roundDimension(value) {
		return Math.round(value * 10) / 10;
	}

	/* A dimension as the auditor reads it: whole CSS pixels, since a tenth
	   of a pixel is layout noise. The one exception keeps a decimal: a size
	   just under the 24 px minimum that whole-pixel rounding would show as
	   24, which would read as meeting the minimum it fails. */
	function formatDimension(value) {
		var number = Number(value);
		if (!isFinite(number)) return '';
		var whole = Math.round(number);
		if (number < MIN_TARGET_SIZE && whole >= MIN_TARGET_SIZE) {
			return (Math.floor(number * 10) / 10).toFixed(1);
		}
		return String(whole);
	}

	function sizeLabel(width, height) {
		return formatDimension(width) + '×' + formatDimension(height);
	}

	function buildReason(width, height, kind) {
		var dims = sizeLabel(width, height);
		if (kind === 'large-neighbour') {
			return 'The target is ' + dims + ' CSS px and its 24 px target area overlaps a neighbouring target’s boundary.';
		}
		return 'The target is ' + dims + ' CSS px and sits closer than 24 px to a neighbouring target.';
	}

	/* Evaluate a page's collected interactive targets against WCAG 2.2 SC 2.5.8
	   Target Size (Minimum). See the module header for the exact record shapes
	   this consumes and returns.

	   Geometry rules implemented:
	   1. A target at least 24x24 CSS px passes on size alone.
	   2. An undersized target still passes via the spacing exemption: a 24 px
	      diameter circle centred on it must not intersect (a) any other
	      target's bounding box, or (b) the 24 px circle of any other
	      undersized target.
	   3. Inline targets (sitting within a sentence or line of text) are never
	      failed — they are counted separately.
	   4. When one target's bounding box fully contains another's, that pair is
	      skipped in the spacing check (nested/composite control).
	   5. Zero-size or invisible targets are skipped entirely.
	   6. Equivalent-target, user-agent-default and essential exceptions cannot
	      be determined from geometry — these are surfaced only as notes for
	      the auditor to apply manually. */
	function evaluateTargets(targets) {
		var list = Array.isArray(targets) ? targets : [];

		var notes = [
			'Geometry alone cannot confirm three further 2.5.8 exceptions, so treat every automatic failure below as provisional and check it by eye: a target may still pass if an equivalent target elsewhere on the same page is at least 24 by 24 CSS pixels, if the target’s size is set by the user agent and not altered by the author, or if the small size is essential to the information being conveyed.'
		];

		var skipped = 0;
		var valid = [];

		list.forEach(function (item) {
			var rect = item && item.rect;
			var width = rect ? Number(rect.width) : NaN;
			var height = rect ? Number(rect.height) : NaN;
			if (!rect || !(width >= 1) || !(height >= 1)) {
				skipped += 1;
				return;
			}
			valid.push(item);
		});

		// Pre-compute size classification and circle centre for every valid
		// target once, so the spacing checks below can reuse it freely.
		var sized = valid.map(function (item) {
			var rect = item.rect;
			var width = Number(rect.width);
			var height = Number(rect.height);
			return {
				target: item,
				width: width,
				height: height,
				meetsSize: width >= MIN_TARGET_SIZE && height >= MIN_TARGET_SIZE,
				centreX: rect.x + (width / 2),
				centreY: rect.y + (height / 2),
			};
		});

		var undersizedEntries = sized.filter(function (entry) {
			return !entry.meetsSize;
		});

		var inlineExcluded = 0;
		var passedCount = 0;
		var failures = [];
		var undersizedButSpaced = [];

		sized.forEach(function (entry) {
			var target = entry.target;

			// Rule 3: inline targets are excluded from failure outright and
			// tracked in their own bucket, regardless of measured size.
			if (target.inline) {
				inlineExcluded += 1;
				return;
			}

			if (entry.meetsSize) {
				passedCount += 1;
				return;
			}

			// Undersized, non-inline target: run the spacing exemption check.
			var intersects = false;
			var reasonKind = null;

			for (var i = 0; i < sized.length && !intersects; i++) {
				var other = sized[i];
				if (other === entry) continue;

				// Rule 4: nested/composite controls are not penalised against
				// each other.
				if (rectContainsRect(entry.target.rect, other.target.rect)
					|| rectContainsRect(other.target.rect, entry.target.rect)) {
					continue;
				}

				// 2(a): the circle must not intersect ANY other target's box.
				if (circleIntersectsRect(entry.centreX, entry.centreY, TARGET_RADIUS, other.target.rect)) {
					intersects = true;
					reasonKind = other.meetsSize ? 'large-neighbour' : 'undersized-neighbour';
				}
			}

			if (!intersects) {
				// 2(b): the circle must not intersect the circle of any other
				// undersized target.
				for (var j = 0; j < undersizedEntries.length && !intersects; j++) {
					var otherUndersized = undersizedEntries[j];
					if (otherUndersized === entry) continue;

					if (rectContainsRect(entry.target.rect, otherUndersized.target.rect)
						|| rectContainsRect(otherUndersized.target.rect, entry.target.rect)) {
						continue;
					}

					if (circlesIntersect(entry.centreX, entry.centreY, otherUndersized.centreX, otherUndersized.centreY, TARGET_RADIUS)) {
						intersects = true;
						reasonKind = 'undersized-neighbour';
					}
				}
			}

			var record = {
				selector: target.selector,
				html: target.html,
				tag: target.tag || '',
				role: target.role || '',
				type: target.type || '',
				name: target.name || '',
				rect: target.rect,
				width: roundDimension(entry.width),
				height: roundDimension(entry.height),
				size: sizeLabel(entry.width, entry.height),
			};

			if (intersects) {
				record.reason = buildReason(entry.width, entry.height, reasonKind);
				failures.push(record);
			} else {
				undersizedButSpaced.push(record);
			}
		});

		failures.sort(function (a, b) {
			if (a.rect.y !== b.rect.y) return a.rect.y - b.rect.y;
			return a.rect.x - b.rect.x;
		});

		return {
			failures: failures,
			undersizedButSpaced: undersizedButSpaced,
			inlineExcluded: inlineExcluded,
			skipped: skipped,
			passedCount: passedCount,
			total: list.length,
			notes: notes,
		};
	}

	/* Package an evaluateTargets result as a Scanner-native pseudo-rule in
	   the axe-rule shape shared/normalise.js reads (the shared/check-detect.js
	   convention), so every scan can run the 2.5.8 geometry automatically and
	   ride the findings through the needs-review ("Manual checks suggested")
	   pipeline. Advisory by design: the three exceptions geometry cannot see
	   (equivalent control, user-agent default, essential size) stay the
	   auditor's judgement, and the scanner-target-size entry in
	   shared/review-guidance.js names them — the help text here states only
	   what was measured. Returns null when no target failed. */
	var REVIEW_NODE_CAP = 20;

	function manualCheckRuleFor(result) {
		var failures = (result && result.failures) || [];
		if (!failures.length) return null;
		var nodes = failures.slice(0, REVIEW_NODE_CAP).map(function (f) {
			return {
				target: [f.selector],
				html: f.html || '',
				failureSummary: (sizeLabel(f.width, f.height) + ' CSS px. ' + (f.reason || '')).trim(),
			};
		});
		var help = 'Some interactive targets measure under 24 by 24 CSS pixels without enough spacing from their neighbours, making them hard to hit accurately.';
		if (failures.length > REVIEW_NODE_CAP) help += ' (first ' + REVIEW_NODE_CAP + ' shown).';
		return {
			id: 'scanner-target-size',
			tags: ['wcag22aa', 'wcag258'],
			help: help,
			helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html',
			impact: null,
			nodes: nodes,
		};
	}

	// Move overlapping dimension labels down while keeping them aligned to
	// their targets. The gap includes the painted outlines around the labels.
	function placeDimensionLabels(labels, rightEdge) {
		const gap = 6;
		const byPosition = labels.map((label, index) => ({
			...label,
			index,
			x: label.x >= rightEdge ? label.x : Math.max(0, Math.min(label.x, rightEdge - label.width - gap)),
			y: Math.max(0, label.y),
		})).sort((a, b) => a.y - b.y || a.x - b.x);
		const positions = [];
		let nearby = [];
		for (const label of byPosition) {
			nearby = nearby.filter(other => other.y + other.height + gap > label.y);
			for (const other of nearby) {
				if (label.x < other.x + other.width + gap && label.x + label.width + gap > other.x
					&& label.y < other.y + other.height + gap && label.y + label.height + gap > other.y) {
					label.y = other.y + other.height + gap;
				}
			}
			const next = nearby.findIndex(other => other.y > label.y);
			nearby.splice(next === -1 ? nearby.length : next, 0, label);
			positions[label.index] = { x: label.x, y: label.y };
		}
		return positions;
	}

	return {
		placeDimensionLabels,
		MIN_TARGET_SIZE: MIN_TARGET_SIZE,
		evaluateTargets: evaluateTargets,
		formatDimension: formatDimension,
		sizeLabel: sizeLabel,
		manualCheckRuleFor: manualCheckRuleFor,
		circleIntersectsRect: circleIntersectsRect,
		rectContainsRect: rectContainsRect,
	};
}));
