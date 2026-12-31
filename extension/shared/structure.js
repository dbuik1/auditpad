/* Auditpad Scanner — headings/landmarks/reading-order review helper, one of
   the guided manual helpers. Its page half in `content/helpers.js` walks the
   page and collects raw heading and landmark records; this module is the
   pure analysis logic that turns those records into an outline plus review
   flags for the auditor, so the same logic can be exercised in a Node smoke
   test as well as in the browser side panel. No DOM/browser APIs — pure
   functions only. Loadable in the browser (global `ScannerStructure`) and in
   Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerStructure = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// The eight ARIA landmark roles the collector resolves to. Kept in step
	// with the Workbench's own vocabulary for these regions.
	var LANDMARK_ROLES = [
		'banner',
		'navigation',
		'main',
		'complementary',
		'contentinfo',
		'search',
		'form',
		'region',
	];

	// Single generic words that cannot describe a section on their own —
	// matched as the heading's whole (trimmed, case-folded) text, not a
	// substring, so a heading such as "More about our services" is untouched.
	var GENERIC_HEADING_WORDS = ['more', 'info', 'details', 'untitled', 'heading'];

	function byOrder(a, b) {
		var ao = Number(a && a.order);
		var bo = Number(b && b.order);
		if (!isFinite(ao)) ao = 0;
		if (!isFinite(bo)) bo = 0;
		return ao - bo;
	}

	function levelSkipMessage(prevLevel, level) {
		var skipped = (level - prevLevel === 2)
			? 'H' + (prevLevel + 1)
			: 'H' + (prevLevel + 1) + ' to H' + (level - 1);
		return 'Heading level jumps from H' + prevLevel + ' to H' + level + ', skipping '
			+ skipped + '; screen-reader users navigating by heading level may lose track of the page’s structure.';
	}

	function firstHeadingSkipMessage(level) {
		return 'The first heading on the page is an H' + level + ', and a lower-level heading appears '
			+ 'later in the page; heading levels do not build down consistently from the top, which may '
			+ 'disorient screen-reader users navigating by heading structure.';
	}

	function startsBelowH1Message(level) {
		return 'The first heading on the page is an H' + level + ', not an H1; screen-reader users often '
			+ 'jump straight to the first heading, so a missing H1 can leave the page’s structure unclear.';
	}

	var EMPTY_HEADING_MESSAGE = 'This heading has no accessible text, so screen-reader users navigating by '
		+ 'heading get no indication of the section it introduces.';

	function genericHeadingMessage(text) {
		return 'The heading text “' + text + '” is too generic to describe its section on its own; screen-reader '
			+ 'users scanning by heading need a more specific label.';
	}

	var NO_H1_MESSAGE = 'No level-1 heading (H1) was found on this page; the page’s main heading should '
		+ 'normally be marked up as an H1.';

	var MULTIPLE_H1_MESSAGE = 'More than one H1 heading was found on this page; this is not automatically a '
		+ 'failure, but the auditor should confirm that the heading structure is intentional.';

	var NO_HEADINGS_MESSAGE = 'No headings were found on this page; screen-reader users rely on headings to '
		+ 'navigate and understand how the page is structured.';

	var NO_MAIN_MESSAGE = 'No main landmark was found on this page; screen-reader users rely on a main '
		+ 'landmark to skip straight to the primary content.';

	var MULTIPLE_MAIN_MESSAGE = 'More than one main landmark was found on this page; there should normally be '
		+ 'exactly one main landmark identifying the primary content.';

	function duplicateUnlabelledMessage(role) {
		return 'Two or more ' + role + ' landmarks on this page have no label; repeated landmarks of the same '
			+ 'type need distinct labels so screen-reader users can tell them apart.';
	}

	function duplicateLabelMessage(role, label) {
		return 'Two ' + role + ' landmarks share the label “' + label + '”; each landmark should have a '
			+ 'distinct label so screen-reader users can tell them apart.';
	}

	var NO_LANDMARKS_MESSAGE = 'No landmarks were found on this page; screen-reader users rely on landmarks '
		+ 'such as navigation, search and main content to move around the page efficiently.';

	function contentOutsideLandmarksMessage(count) {
		var noun = count === 1 ? 'block' : 'blocks';
		var verb = count === 1 ? 'sits' : 'sit';
		return count + ' ' + noun + ' of content ' + verb + ' outside any landmark on this page; this content '
			+ 'is skipped when screen-reader users navigate by landmark.';
	}

	/* Build the heading outline and its per-heading flags. Returns
	   { outline, pageFlags } — pageFlags covers the whole-page heading checks
	   (no-h1, multiple-h1, no-headings, starts-below-h1). */
	function analyseHeadings(rawHeadings) {
		var sorted = (Array.isArray(rawHeadings) ? rawHeadings : []).slice().sort(byOrder);

		var outline = sorted.map(function (h) {
			return {
				selector: h && h.selector,
				level: Number(h && h.level),
				text: String((h && h.text) || ''),
				hidden: !!(h && h.hidden),
				// A record that says nothing about exposure is read as in the
				// accessibility tree, as every record was before it was kept.
				exposed: !(h && h.exposed === false),
				order: h && h.order,
				flags: [],
			};
		});

		// Empty/generic wording checks apply only to headings that are
		// actually exposed — a hidden heading never produces these flags.
		outline.forEach(function (entry) {
			if (entry.hidden || !entry.exposed) return;
			var trimmed = entry.text.trim();
			if (!trimmed) {
				entry.flags.push({ type: 'empty-heading', message: EMPTY_HEADING_MESSAGE, selector: entry.selector });
				return;
			}
			if (GENERIC_HEADING_WORDS.indexOf(trimmed.toLowerCase()) !== -1) {
				entry.flags.push({
					type: 'generic-heading',
					message: genericHeadingMessage(trimmed),
					selector: entry.selector,
				});
			}
		});

		// The level-skip sequence is built from non-hidden headings only —
		// a hidden heading is excluded from the comparison on both sides,
		// though it stays in the outline itself.
		var visible = outline.filter(function (entry) { return !entry.hidden && entry.exposed; });
		// A heading hidden from everyone (display:none, visibility:hidden,
		// aria-hidden or inert) gives a screen reader nothing, so the page
		// counts below leave it out.
		var inTree = outline.filter(function (entry) { return entry.exposed; });

		var pageFlags = [];

		if (visible.length > 0) {
			var first = visible[0];

			// The first heading only "skips" if it starts above H1 AND a
			// lower-level heading turns up later — otherwise the plain
			// starts-below-h1 page flag below already covers the gap.
			if (first.level > 1) {
				var hasLowerLater = visible.slice(1).some(function (entry) {
					return entry.level < first.level;
				});
				if (hasLowerLater) {
					first.flags.push({
						type: 'level-skip',
						message: firstHeadingSkipMessage(first.level),
						selector: first.selector,
					});
				}
			}

			for (var i = 1; i < visible.length; i++) {
				var prev = visible[i - 1];
				var current = visible[i];
				if (current.level > prev.level + 1) {
					current.flags.push({
						type: 'level-skip',
						message: levelSkipMessage(prev.level, current.level),
						selector: current.selector,
					});
				}
			}

			if (first.level > 1) {
				pageFlags.push({
					type: 'starts-below-h1',
					message: startsBelowH1Message(first.level),
					selector: first.selector,
				});
			}
		}

		var h1Count = inTree.filter(function (entry) { return entry.level === 1; }).length;

		if (inTree.length === 0) {
			pageFlags.push({ type: 'no-headings', message: NO_HEADINGS_MESSAGE });
		} else if (h1Count === 0) {
			pageFlags.push({ type: 'no-h1', message: NO_H1_MESSAGE });
		}

		if (h1Count > 1) {
			pageFlags.push({ type: 'multiple-h1', message: MULTIPLE_H1_MESSAGE });
		}

		return { outline: outline, pageFlags: pageFlags, h1Count: h1Count };
	}

	/* Build landmark review flags from the collected landmark records. */
	function analyseLandmarks(rawLandmarks, outsideLandmarkCount) {
		// Only landmarks a screen reader is given count: one hidden from
		// everyone is neither a missing label nor a second main.
		var landmarks = (Array.isArray(rawLandmarks) ? rawLandmarks : []).filter(function (l) {
			return !(l && l.exposed === false);
		}).sort(byOrder);
		var landmarkFlags = [];

		if (landmarks.length === 0) {
			landmarkFlags.push({ type: 'no-landmarks', message: NO_LANDMARKS_MESSAGE });
		}

		var mains = landmarks.filter(function (l) { return l && l.role === 'main'; });
		if (mains.length === 0) {
			landmarkFlags.push({ type: 'no-main', message: NO_MAIN_MESSAGE });
		} else if (mains.length > 1) {
			landmarkFlags.push({ type: 'multiple-main', message: MULTIPLE_MAIN_MESSAGE });
		}

		// Group landmarks by role, preserving document order within each group,
		// so duplicate-unlabelled/duplicate-label flags can name a first
		// offender and stay stable across re-runs.
		var byRoleGroups = {};
		landmarks.forEach(function (l) {
			var role = String((l && l.role) || '');
			if (!byRoleGroups[role]) byRoleGroups[role] = [];
			byRoleGroups[role].push(l);
		});

		Object.keys(byRoleGroups).forEach(function (role) {
			var group = byRoleGroups[role];

			var unlabelled = group.filter(function (l) { return !String((l && l.label) || '').trim(); });
			if (group.length >= 2 && unlabelled.length >= 2) {
				landmarkFlags.push({
					type: 'duplicate-unlabelled',
					message: duplicateUnlabelledMessage(role),
					selector: unlabelled[0].selector,
				});
			}

			var labelGroups = {};
			var labelOrder = [];
			group.forEach(function (l) {
				var label = String((l && l.label) || '').trim();
				if (!label) return;
				var key = label.toLowerCase();
				if (!labelGroups[key]) {
					labelGroups[key] = [];
					labelOrder.push(key);
				}
				labelGroups[key].push(l);
			});

			labelOrder.forEach(function (key) {
				var matches = labelGroups[key];
				if (matches.length >= 2) {
					landmarkFlags.push({
						type: 'duplicate-label',
						message: duplicateLabelMessage(role, matches[0].label),
						selector: matches[0].selector,
					});
				}
			});
		});

		var safeOutsideCount = Number(outsideLandmarkCount) || 0;
		if (safeOutsideCount > 0) {
			landmarkFlags.push({
				type: 'content-outside-landmarks',
				message: contentOutsideLandmarksMessage(safeOutsideCount),
			});
		}

		var byRole = {};
		landmarks.forEach(function (l) {
			var role = String((l && l.role) || '');
			byRole[role] = (byRole[role] || 0) + 1;
		});

		return { landmarkFlags: landmarkFlags, landmarkCount: landmarks.length, byRole: byRole };
	}

	/* Turn a content script's collected headings/landmarks into an outline
	   plus review flags. See the module header for the exact input/output
	   shapes. */
	function analyseStructure(data) {
		var safeData = (data && typeof data === 'object') ? data : {};

		var headingResult = analyseHeadings(safeData.headings);
		var landmarkResult = analyseLandmarks(safeData.landmarks, safeData.outsideLandmarkCount);

		return {
			outline: headingResult.outline,
			pageFlags: headingResult.pageFlags,
			landmarkFlags: landmarkResult.landmarkFlags,
			summary: {
				headingCount: headingResult.outline.length,
				h1Count: headingResult.h1Count,
				landmarkCount: landmarkResult.landmarkCount,
				byRole: landmarkResult.byRole,
			},
		};
	}

	/* Compact single-line descriptions of an outline, for the side panel's
	   condensed view — e.g. 'H2: Activity search', with hidden headings
	   suffixed ' (visually hidden)', or ' (hidden from everyone)' where no
	   screen reader gets them either. */
	function describeOutline(outline) {
		return (Array.isArray(outline) ? outline : []).map(function (entry) {
			var level = Number(entry && entry.level) || 0;
			var text = String((entry && entry.text) || '');
			var line = 'H' + level + ' – ' + text;
			if (entry && entry.exposed === false) return line + ' (hidden from everyone)';
			return (entry && entry.hidden) ? line + ' (visually hidden)' : line;
		});
	}

	return {
		LANDMARK_ROLES: LANDMARK_ROLES,
		analyseStructure: analyseStructure,
		describeOutline: describeOutline,
	};
}));
