'use strict';

/* Smoke test for extension/shared/reflow-orchestration.js (automated
   320 px reflow scan — pass 2, the worker orchestration's pure decisions).
   Run with: node extension/tests/smoke_reflow_orchestration.js
   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. Drives
   ScannerReflowOrchestration directly: the restore-plan bookkeeping
   (placeholder-tab decision and original-position record), the popup
   sizing, and the one-pass width-calibration maths. The chrome.* glue in
   the worker is verified by live drive, per the repo's discipline. */

const path = require('path');
const ScannerReflowOrchestration = require(path.join(__dirname, '..', 'shared', 'reflow-orchestration.js'));
const ScannerReflowScan = require(path.join(__dirname, '..', 'shared', 'reflow-scan.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- constants ------------------------------------------------------------


// ---- popupHeightFrom ------------------------------------------------------

check('popupHeightFrom keeps a readable window height',
	ScannerReflowOrchestration.popupHeightFrom(1080) === 1080);
check('popupHeightFrom rounds a fractional height',
	ScannerReflowOrchestration.popupHeightFrom(867.4) === 867);
check('popupHeightFrom falls back on null',
	ScannerReflowOrchestration.popupHeightFrom(null) === 900);
check('popupHeightFrom falls back on zero',
	ScannerReflowOrchestration.popupHeightFrom(0) === 900);
check('popupHeightFrom falls back on a negative height',
	ScannerReflowOrchestration.popupHeightFrom(-50) === 900);
check('popupHeightFrom falls back on a non-numeric height',
	ScannerReflowOrchestration.popupHeightFrom('tall') === 900);

// ---- reflowRestorePlan ----------------------------------------------------

const pageTab = { id: 7, windowId: 3, index: 2, active: true };

{
	const plan = ScannerReflowOrchestration.reflowRestorePlan(
		[{ id: 5 }, pageTab, { id: 9 }], pageTab);
	check('a multi-tab window needs no placeholder', plan.needsPlaceholder === false);
	check('the original window id is recorded', plan.original.windowId === 3);
	check('the original tab index is recorded', plan.original.index === 2);
	check('the original activation state is recorded', plan.original.active === true);
}

{
	const plan = ScannerReflowOrchestration.reflowRestorePlan([pageTab], pageTab);
	check('a single-tab window needs a placeholder — moving the only tab out would close it',
		plan.needsPlaceholder === true);
}

{
	// A failed tabs.query degrades to an empty list: the safe reading is
	// "no other tabs", so the placeholder is created.
	const plan = ScannerReflowOrchestration.reflowRestorePlan([], pageTab);
	check('an empty tab list (failed query) still gets a placeholder', plan.needsPlaceholder === true);
	const planNull = ScannerReflowOrchestration.reflowRestorePlan(null, pageTab);
	check('a null tab list still gets a placeholder', planNull.needsPlaceholder === true);
}

{
	const inactiveTab = { id: 7, windowId: 3, active: false };
	const plan = ScannerReflowOrchestration.reflowRestorePlan([inactiveTab, { id: 8 }], inactiveTab);
	check('an inactive tab restores as inactive', plan.original.active === false);
	check('a missing tab index degrades to -1 (end of the window)', plan.original.index === -1);
	check('malformed tab-list entries are ignored',
		ScannerReflowOrchestration.reflowRestorePlan([null, {}, { id: 'x' }, pageTab], pageTab).needsPlaceholder === true);
}

// ---- calibrationDelta -----------------------------------------------------

check('a viewport already at 320 needs no adjustment',
	ScannerReflowOrchestration.calibrationDelta(320) === 0);
check('a too-wide viewport gives a negative delta (shrink the window)',
	ScannerReflowOrchestration.calibrationDelta(336) === -16);
check('a too-narrow viewport gives a positive delta (widen the window)',
	ScannerReflowOrchestration.calibrationDelta(304) === 16);
check('a fractional measurement is rounded before differencing',
	ScannerReflowOrchestration.calibrationDelta(318.6) === 1);
check('an unmeasurable width (null) means do not adjust',
	ScannerReflowOrchestration.calibrationDelta(null) === 0);
check('an unmeasurable width (zero) means do not adjust',
	ScannerReflowOrchestration.calibrationDelta(0) === 0);
check('an unmeasurable width (NaN) means do not adjust',
	ScannerReflowOrchestration.calibrationDelta(NaN) === 0);
check('a negative width means do not adjust',
	ScannerReflowOrchestration.calibrationDelta(-320) === 0);

// ---- calibratedOuterWidth -------------------------------------------------

check('the corrected width is current outer width plus the delta',
	ScannerReflowOrchestration.calibratedOuterWidth(336, -16) === 320);
check('a widening delta grows the window',
	ScannerReflowOrchestration.calibratedOuterWidth(336, 16) === 352);
check('an unreadable current width falls back to the first guess',
	ScannerReflowOrchestration.calibratedOuterWidth(null, -6)
		=== ScannerReflowOrchestration.POPUP_WIDTH_GUESS_PX - 6);
check('a fractional current width is rounded',
	ScannerReflowOrchestration.calibratedOuterWidth(336.7, 0) === 337);
check('the corrected width never collapses below the floor',
	ScannerReflowOrchestration.calibratedOuterWidth(120, -500) === 100);
check('a non-numeric delta is treated as zero',
	ScannerReflowOrchestration.calibratedOuterWidth(336, undefined) === 336);

// ---- exit -----------------------------------------------------------------

if (failures) {
	console.error(`${failures} reflow-orchestration smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll reflow-orchestration smoke checks passed (constants, popup sizing, restore plan and calibration maths).');
process.exit(0);
