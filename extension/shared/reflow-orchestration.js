/* Auditpad Scanner — pure decisions for the 320 px reflow scan orchestration.
   The worker's scanReflowView moves the audited page's tab into a resized
   popup window, calibrates the width, runs the ordinary scan pipeline and
   restores everything; this module holds the parts of that sequence that
   are pure and therefore Node-testable — the restore bookkeeping (does the
   original window need a placeholder tab to survive the move?), the popup
   sizing, and the one-pass width-calibration maths. The chrome.* glue
   stays thin and obvious in the worker, verified by live drive. Worker
   only — never injected into pages. Takes ScannerReflowScan as a factory
   dependency (the one REFLOW_WIDTH definition — the shared/export.js ×
   ScannerSamplePlan precedent). Loadable in the browser (global
   `ScannerReflowOrchestration`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./reflow-scan.js'));
	} else {
		root.ScannerReflowOrchestration = factory(root.ScannerReflowScan);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerReflowScan) {
	'use strict';

	const REFLOW_WIDTH = ScannerReflowScan.REFLOW_WIDTH;

	// First-guess popup outer width: the 320 CSS px viewport target plus an
	// allowance for window chrome and a scrollbar. Deliberately a guess —
	// the calibration pass corrects it from a real measurement.
	const POPUP_WIDTH_GUESS_PX = REFLOW_WIDTH + 16;

	// How long to let layout settle between a window change and a metrics
	// read. Reflow (media queries, container queries, JS resize handlers)
	// is not instantaneous.
	const SETTLE_MS = 400;

	// Popup height when the original window's height cannot be read.
	const FALLBACK_HEIGHT_PX = 900;

	// The popup keeps the original window's height so the narrow view shows
	// a realistic page length; anything unreadable falls back.
	function popupHeightFrom(windowHeight) {
		const height = Number(windowHeight);
		return (Number.isFinite(height) && height > 0) ? Math.round(height) : FALLBACK_HEIGHT_PX;
	}

	/* Decide the restore bookkeeping BEFORE anything moves. Moving the only
	   tab out of a window closes the window — and the side panel docked to
	   it — so a single-tab window needs a placeholder tab parked in it
	   first. The original position is recorded so the finally block can put
	   the tab back exactly where it was; a missing index degrades to -1
	   (chrome.tabs.move's "end of the window"). */
	function reflowRestorePlan(tabsInWindow, tab) {
		const tabId = tab && tab.id;
		const others = (Array.isArray(tabsInWindow) ? tabsInWindow : [])
			.filter(entry => entry && Number.isInteger(entry.id) && entry.id !== tabId);
		return {
			needsPlaceholder: others.length === 0,
			original: {
				windowId: tab ? tab.windowId : undefined,
				index: (tab && Number.isInteger(tab.index)) ? tab.index : -1,
				active: !!(tab && tab.active),
			},
		};
	}

	/* The one-pass calibration maths: how far the measured viewport missed
	   the 320 px target. Zero means "do not adjust" — either the popup
	   landed exactly, or the measurement is unusable (null, zero or
	   non-numeric), in which case adjusting would be guesswork. */
	function calibrationDelta(measuredWidth) {
		const width = Number(measuredWidth);
		if (!Number.isFinite(width) || width <= 0) return 0;
		return REFLOW_WIDTH - Math.round(width);
	}

	/* The corrected popup outer width: current outer width plus the
	   measured miss. An unreadable current width falls back to the first
	   guess, and the result never collapses below a floor Chrome would
	   refuse anyway — if Chrome's own minimum keeps the viewport above
	   320 px, statusLineFor reports the measured width honestly. */
	function calibratedOuterWidth(currentOuterWidth, delta) {
		const current = Number(currentOuterWidth);
		const base = (Number.isFinite(current) && current > 0) ? Math.round(current) : POPUP_WIDTH_GUESS_PX;
		return Math.max(100, base + (Number(delta) || 0));
	}

	return {
		POPUP_WIDTH_GUESS_PX,
		SETTLE_MS,
		FALLBACK_HEIGHT_PX,
		popupHeightFrom,
		reflowRestorePlan,
		calibrationDelta,
		calibratedOuterWidth,
	};
}));
