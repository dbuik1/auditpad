/* Auditpad Scanner — automated 320 px reflow scan logic (WCAG 1.4.10).
   The worker resizes the audited window to 320 CSS px – the width the
   criterion names, equivalent to 1280 px at 400% zoom – and asks the
   content script for one honest read of the resulting layout. This module
   holds the pure parts: the layout metrics collector, the before/after
   diff, the Scanner-native pseudo-rule builder (the shared/target-size.js
   convention, riding the needs-review pipeline) and the worker's
   completion status copy. Settled rules: the state label is fixed
   ('320 px reflow view') so cross-browser evidence for the same page
   merges; a reflow view is a labelled scan OF an existing sample page,
   never a new page; the 3 px edge tolerance mirrors the clip tolerance
   the text-spacing helper uses; offenders are topmost-only, so one wide
   band is one offender, not fifty descendants; and a clean result is
   reported as not-proven, never as a pass. The DOM-walking functions
   take (doc, win) arguments so jsdom can exercise them – the
   shared/state-scan.js precedent. Loadable in the browser (global
   `ScannerReflowScan`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./dom-identity.js'));
	} else {
		root.ScannerReflowScan = factory(root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerDomIdentity) {
	'use strict';

	const isScannerOwn = ScannerDomIdentity.isScannerOwn;
	const selectorFor = ScannerDomIdentity.cssPathFor;

	// The fixed state label for every reflow scan. A reflow view is a
	// labelled scan of an existing sample page; keeping the label constant
	// lets cross-browser evidence for the same page merge cleanly.
	const REFLOW_LABEL = '320 px reflow view';

	// The viewport width WCAG 1.4.10 names for vertically scrolling content.
	const REFLOW_WIDTH = 320;

	// Sub-pixel rounding and scrollbar noise must not become findings — the
	// same 3 px tolerance the text-spacing helper's clip detection uses.
	const EDGE_TOLERANCE_PX = 3;

	// Element-walk and evidence caps: the clippedTextElements precedent
	// (5000 elements) and the target-size REVIEW_NODE_CAP idiom (20 nodes).
	const WALK_CAP = 5000;
	const OFFENDER_CAP = 20;
	const REVIEW_NODE_CAP = 20;

	function emptyMetrics() {
		return {
			viewportWidth: 0,
			documentWidth: 0,
			horizontalOverflowPx: 0,
			clipped: [],
			offenders: [],
			offendersCapped: false,
		};
	}

	function eachBodyElement(doc, cap, visit) {
		if (!doc || !doc.body || typeof doc.body.querySelectorAll !== 'function') return;
		let count = 0;
		function walk(rootNode) {
			if (count >= cap) return false;
			const all = rootNode.querySelectorAll('*');
			for (let i = 0; i < all.length; i++) {
				if (count >= cap) return false;
				const el = all[i];
				if (isScannerOwn(el)) continue;
				count += 1;
				visit(el);
				if (el.shadowRoot && walk(el.shadowRoot) === false) return false;
			}
			return true;
		}
		walk(doc.body);
	}

	function parentOf(el) {
		if (el.parentElement) return el.parentElement;
		return el.parentNode && el.parentNode.host ? el.parentNode.host : null;
	}

	// Select an element in an open shadow root through its outermost light-DOM host.
	function targetSelectorFor(el) {
		if (!el) return '';
		let anchor = el;
		while (anchor.getRootNode && anchor.getRootNode() !== anchor.ownerDocument && anchor.getRootNode().host) {
			anchor = anchor.getRootNode().host;
		}
		return selectorFor(anchor);
	}

	/* One honest read of the current layout state: viewport and document
	   widths, the horizontal overflow they imply, elements clipping their
	   own text, and topmost elements protruding past the right viewport
	   edge. The clipped predicate is EXACTLY the clippedTextElements
	   predicate from content/helpers.js — computed overflowX/overflowY of
	   hidden|clip plus a scroll size more than 3 px beyond the client size,
	   on elements with visible text — reimplemented here because that
	   helper lives in the separately injected helper bundle the scan
	   bundle does not load. Never throws into the page: any failure
	   returns zeros and empty lists. */
	function collectReflowMetrics(doc, win) {
		try {
			if (!doc || !win || typeof doc.querySelectorAll !== 'function') return emptyMetrics();
			const viewportWidth = Number(win.innerWidth) || 0;
			const docEl = doc.documentElement;
			let documentWidth = (docEl && Number(docEl.scrollWidth)) || 0;
			try {
				const scrolling = doc.scrollingElement;
				if (scrolling && typeof scrolling.scrollWidth === 'number') {
					documentWidth = Math.max(documentWidth, scrolling.scrollWidth);
				}
			} catch (err) { /* scrollingElement is a guarded extra source */ }
			const horizontalOverflowPx = Math.max(0, documentWidth - viewportWidth);

			const clipped = new Set();
			const offenders = [];
			let offendersCapped = false;
			// Elements that met the protrusion predicate, recorded or not —
			// document order means parents are seen before children, so a
			// child of any qualifying element is never double-counted.
			const protruding = new Set();

			eachBodyElement(doc, WALK_CAP, el => {
				// Offenders: protruding past the right viewport edge,
				// topmost-only, capped.
				let rect = null;
				try {
					rect = (typeof el.getBoundingClientRect === 'function') ? el.getBoundingClientRect() : null;
				} catch (err) {
					rect = null; // a throwing rect read must not break the walk
				}
				if (rect && rect.right > viewportWidth + EDGE_TOLERANCE_PX) {
					const parent = parentOf(el);
					const parentProtrudes = !!(parent && protruding.has(parent));
					protruding.add(el);
					if (!parentProtrudes) {
						if (offenders.length < OFFENDER_CAP) {
							offenders.push({
								target: targetSelectorFor(el),
								html: String(el.outerHTML || '').slice(0, 200),
							});
						} else {
							offendersCapped = true;
						}
					}
				}

				// Clipped text: the clippedTextElements predicate.
				if (!(el.textContent || '').trim()) return;
				let style = null;
				try {
					style = win.getComputedStyle(el);
				} catch (err) {
					return; // an unreadable style is not evidence
				}
				if (!style) return;
				const clipsX = /(hidden|clip)/.test(style.overflowX);
				const clipsY = /(hidden|clip)/.test(style.overflowY);
				if (!clipsX && !clipsY) return;
				if ((clipsX && el.scrollWidth > el.clientWidth + EDGE_TOLERANCE_PX)
					|| (clipsY && el.scrollHeight > el.clientHeight + EDGE_TOLERANCE_PX)) {
					clipped.add(targetSelectorFor(el));
				}
			});

			return {
				viewportWidth,
				documentWidth,
				horizontalOverflowPx,
				clipped: Array.from(clipped),
				offenders,
				offendersCapped,
			};
		} catch (err) {
			return emptyMetrics();
		}
	}

	/* Pure diff of a base-width read against the 320 px read. Only clips
	   that appeared at the narrow width count — a page clipping the same
	   text at every width is a different problem, not reflow evidence.
	   Either argument may be null or partial: a missing before degrades to
	   empty (every after-clip counts as new), a missing after to zeros. */
	function diffReflowMetrics(before, after) {
		const beforeClipped = new Set(
			(before && Array.isArray(before.clipped)) ? before.clipped : []
		);
		const a = after || {};
		const horizontalOverflowPx = Math.max(0, Number(a.horizontalOverflowPx) || 0);
		const newlyClipped = (Array.isArray(a.clipped) ? a.clipped : [])
			.filter(selector => !beforeClipped.has(selector));
		return {
			horizontalOverflowPx,
			newlyClipped,
			offenders: Array.isArray(a.offenders) ? a.offenders : [],
			offendersCapped: !!a.offendersCapped,
			hasEvidence: horizontalOverflowPx > EDGE_TOLERANCE_PX || newlyClipped.length > 0,
		};
	}

	/* Package a reflow diff as a Scanner-native pseudo-rule in the axe-rule
	   shape shared/normalise.js reads (the shared/target-size.js
	   convention), so the evidence rides the needs-review ("Manual checks
	   suggested") pipeline. Advisory by design: content that must keep a
	   two-dimensional layout is excepted from 1.4.10 and the tool cannot
	   judge that. Returns null when the diff carries no evidence. */
	function manualCheckRuleFor(diff) {
		if (!diff || !diff.hasEvidence) return null;
		const offenders = Array.isArray(diff.offenders) ? diff.offenders : [];
		const newlyClipped = Array.isArray(diff.newlyClipped) ? diff.newlyClipped : [];
		const nodes = [];
		offenders.forEach(offender => {
			if (nodes.length >= REVIEW_NODE_CAP) return;
			nodes.push({
				target: [offender && offender.target ? offender.target : ''],
				html: (offender && offender.html) || '',
				failureSummary: 'Extends past the 320 px viewport edge.',
			});
		});
		newlyClipped.forEach(selector => {
			if (nodes.length >= REVIEW_NODE_CAP) return;
			nodes.push({
				target: [selector],
				html: '',
				failureSummary: 'Text is newly clipped at 320 px width.',
			});
		});
		if (!nodes.length && diff.horizontalOverflowPx > EDGE_TOLERANCE_PX) {
			// Overflow with no attributable element — still honest evidence,
			// anchored to the page itself.
			nodes.push({
				target: ['html'],
				html: '',
				failureSummary: `The page is ${diff.horizontalOverflowPx} px wider than the 320 px viewport.`,
			});
		}
		let help = 'Content needs horizontal scrolling or is clipped at a 320 px viewport width';
		if (offenders.length + newlyClipped.length > REVIEW_NODE_CAP || diff.offendersCapped) {
			help += ` (first ${REVIEW_NODE_CAP} shown)`;
		}
		return {
			id: 'scanner-reflow',
			tags: ['wcag22aa', 'wcag1410'],
			help,
			helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
			impact: null,
			nodes,
		};
	}

	/* The completion sentence fragment the worker composes its status
	   around — authored here so the copy is smoke-tested. Honest measured
	   style: overflow states the measurement, a clean read is explicitly
	   not-proven, and a viewport that did not reach 320 px says so. */
	function statusLineFor(diff, measuredWidth) {
		const overflow = diff ? Math.max(0, Number(diff.horizontalOverflowPx) || 0) : 0;
		let line = overflow > EDGE_TOLERANCE_PX
			? `Horizontal scrolling was needed – content is ${overflow} px wider than the viewport.`
			: 'No horizontal overflow was found – that alone does not prove the criterion passes.';
		const width = Number(measuredWidth);
		if (Number.isFinite(width) && Math.abs(width - REFLOW_WIDTH) > 2) {
			line += ` Measured width was ${width} px, not 320 px.`;
		}
		return line;
	}

	return {
		REFLOW_LABEL,
		REFLOW_WIDTH,
		EDGE_TOLERANCE_PX,
		collectReflowMetrics,
		diffReflowMetrics,
		manualCheckRuleFor,
		statusLineFor,
	};
}));
