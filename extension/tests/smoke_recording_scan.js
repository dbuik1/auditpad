/* Focused smoke for the record-as-you-browse worker contract: browse-mode
   scans capture evidence screenshots, they stay out of the panel's top scan
   status, the candidate entry carries the capture state the panel's chip
   reads, and a capture whose tab has navigated away is recorded as a failed
   capture rather than attached to the wrong page.

   The service worker cannot be loaded in Node (it needs chrome.* and
   importScripts), so these are source-shape assertions in the style of
   smoke_scan_reconcile.js. The behaviour itself needs an unpacked extension
   to verify end to end.

   Run: node extension/tests/smoke_recording_scan.js */
'use strict';

const fs = require('fs');
const path = require('path');
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

let failures = 0;
function check(message, condition) {
	if (condition) console.log(`PASS: ${message}`);
	else { console.error(`FAIL: ${message}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');

// ---- Browse-mode scans capture screenshots ----

const recordingScanStart = worker.indexOf('async function scanRecordingCandidate(');
const recordingScan = worker.slice(
	recordingScanStart,
	worker.indexOf('async function seedRecordingStartPage(', recordingScanStart)
);
check('the recording candidate scan is found in the worker', recordingScan.length > 200);
check('a browse-mode scan no longer skips screenshot capture',
	!/skipCapture/.test(recordingScan));
check('the sitemap scoring pass still skips screenshot capture',
	/scanTab\(tab, \{ skipCapture: true \}\)/.test(worker));

// ---- Background scans stay out of the panel's top scan status ----

check('a browse-mode scan runs the pipeline quietly',
	/quietStatus: true/.test(recordingScan));
check('the pipeline routes every scan-status write through the quiet-aware reporter',
	/const reportScanState = patch => \(quiet \? Promise\.resolve\(\) : setScanState\(patch\)\)/.test(worker)
	&& !/\bawait setScanState\(\{ phase: 'injecting'/.test(worker)
	&& !/\bawait setScanState\(\{ phase: 'capturing'/.test(worker)
	&& !/\bawait setScanState\(\{ phase: 'complete'/.test(worker));

// ---- The wait-before-you-browse-on signal ----

check('the capture phase tells an orchestrating caller it has started',
	/opts\.onCaptureStart\(toCapture\.length\)/.test(worker));
// Source read: the capture-start callback fires inside a real scan pipeline,
// which the end-to-end browser smoke covers but cannot pause to observe.
check('a browse-mode scan marks its candidate as capturing before the screenshots, unless it has already timed out',
	/onCaptureStart: \(\) => \(settled \? Promise\.resolve\(\) : patchRecordingCandidate\(pageKey, \{ capturing: true \}\)\)/.test(recordingScan));
check('the finished scan clears the capturing flag and records the screenshot count',
	/capturing: false,/.test(recordingScan)
	&& /screenshotCount: \(session1\.findings \|\| \[\]\)\.filter\(f => f\.pageUrl === pageKey && f\.screenshot\)\.length/.test(recordingScan));
// Source read: a pipeline that throws cannot be provoked on demand in a real
// browser; the timed-out and page-left outcomes are driven for real in
// smoke_recording_scan_browser.js.
check('a failed browse-mode scan also clears the capturing flag and names the next action',
	/scanFacts = \{ scanned: false, capturing: false, note: ScannerContent\.text\('recording\.scanFailed'\) \}/.test(recordingScan));

// ---- Every recorded page's scan ends: the pure settle rules ----

const plan = require('../shared/sample-plan.js');
const copy = require('../shared/copy.js');
const ScannerEvidence = require('../shared/evidence.js');
const STALE = plan.RECORDING_SCAN_STALE_MS;
check('the stale limit is longer than the worker\'s own scan time limit',
	STALE > plan.RECORDING_SCAN_TIMEOUT_MS);
const t0 = 1000000;
const running = { url: 'https://example.invalid/a', scanStartedAt: t0, scanOwner: 'run-1' };
const queued = { url: 'https://example.invalid/b', scanOwner: 'run-1' };
const done = { url: 'https://example.invalid/c', scanned: true, scanStartedAt: t0 };
const failed = { url: 'https://example.invalid/d', scanned: false, note: 'Not scanned – reason.' };
const capturing = { url: 'https://example.invalid/e', capturing: true, scanStartedAt: t0, scanOwner: 'run-1' };
const list = [running, queued, done, failed, capturing];
check('in flight means waiting, scanning or capturing – never finished or failed',
	list.map(plan.recordingCandidateInFlight).join() === 'true,true,false,false,true');
check('before the stale limit nothing is settled and the same list comes back',
	plan.settleRecordingCandidates(list, t0 + STALE - 1, 'stale') === list);
const settled = plan.settleRecordingCandidates(list, t0 + STALE, 'stale');
check('at the stale limit a running scan and a stuck capture read as not scanned with the note',
	settled[0].note === 'stale' && settled[0].scanned === false
	&& settled[4].note === 'stale' && settled[4].capturing === false);
check('a queued page that has not started, a finished page and a failed page are untouched',
	settled[1] === queued && settled[2] === done && settled[3] === failed);
check('the next stale moment is the earliest running scan\'s limit',
	plan.nextRecordingStaleAt(list) === t0 + STALE && plan.nextRecordingStaleAt([done, failed]) === null);
const orphans = plan.settleOrphanedRecordingCandidates(list, 'run-2', 'interrupted');
check('entries an earlier worker run left in flight are marked interrupted',
	orphans[0].note === 'interrupted' && orphans[1].note === 'interrupted' && orphans[4].note === 'interrupted');
check('finished and failed entries keep their outcome', orphans[2] === done && orphans[3] === failed);
check('entries the current run owns are left to finish',
	plan.settleOrphanedRecordingCandidates([running, queued], 'run-1', 'interrupted')[0] === running);

// ---- The panel reads the settled list ----

const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
// Source read: the panel's re-render timer needs a live panel and a clock
// minutes long; the settle rules it applies are exercised above.
check('the panel renders and guards the stop with the settled candidate list',
	/const all = settledRecordingCandidates\(\);/.test(panel)
	&& /recordingInFlight\(settledRecordingCandidates\(\)\)/.test(panel));
check('discarding recorded pages keeps the results of pages scanned before the recording',
	/candidate\.scanned\s*&& !candidate\.scannedBefore/.test(panel));
check('the candidate patch re-reads the stored recording under the recording lock',
	/async function patchRecordingCandidate\(pageKey, patch\) \{[\s\S]{0,120}ScannerSamplePlan\.updateStoredRecording\(withRecordingWriteLock,/.test(worker));
check('the panel reads a needs-review count from the candidate entry',
	/needsReviewCount: Number\(record\.needsReviewCount \|\| 0\)/.test(recordingScan));

// ---- Capture guard: the tab must still be on the finding's page ----

const capture = functionSource('captureFindingInTurn', 'scanner-worker');
check('the capture function is found in the worker', capture.length > 200);
check('every caller reaches the capture through the page turn',
	(worker.match(/captureFindingInTurn\(/g) || []).length === 2
	&& /takePageTurn\(\(\) => captureFindingInTurn\(\.\.\.args\)\)/.test(worker));
check('the capture re-reads the tab after the throttled gap',
	orderedIn(capture, 'shot = await throttledCapture(tab);', 'await chrome.tabs.get(tab.id)')
	&& /await chrome\.tabs\.get\(tab\.id\)/.test(capture));
check('the capture compares the live tab URL with the finding page through the shared normaliser',
	/ScannerSamplePlan\.normalisePageUrl\(liveUrl\) !== ScannerSamplePlan\.normalisePageUrl\(wantedUrl\)/.test(capture));
const PAGE_CHANGED = "return codedFailure('screenshot-page-changed', ScannerContent.text('error.screenshotPageChanged'));";
const mismatchBranch = capture.slice(capture.indexOf('ScannerSamplePlan.normalisePageUrl(liveUrl) !== ScannerSamplePlan.normalisePageUrl(wantedUrl)'));
check('a navigated-away tab fails the capture with the catalogue line naming what happened',
	/^ScannerSamplePlan\.normalisePageUrl\(liveUrl\) !== ScannerSamplePlan\.normalisePageUrl\(wantedUrl\)\) \{\s*return codedFailure\('screenshot-page-changed', ScannerContent\.text\('error\.screenshotPageChanged'\)\);\s*\}/.test(mismatchBranch));
// The builder the mismatch branch returns through, run as shipped: the
// failure it gives is not ok, carries the code, and its line is the
// catalogue's.
const codedFailure = new Function('refusalReason', `${functionSource('codedFailure', 'scanner-worker')}\nreturn codedFailure;`)(() => ({}));
const pageChanged = codedFailure('screenshot-page-changed', copy.text('error.screenshotPageChanged'));
check('the mismatch failure is not ok and carries its code and the catalogue line',
	pageChanged.ok === false
	&& pageChanged.code === 'screenshot-page-changed'
	&& pageChanged.error === copy.text('error.screenshotPageChanged'));
check('a mismatch is recorded as a failed capture the auditor can try again',
	ScannerEvidence.screenshotEvidenceFor(ScannerEvidence.markScreenshotFailure({}, pageChanged.error, pageChanged.code)).retryable === true);
check('the guard runs before the crop, so mismatched pixels are never attached',
	orderedIn(capture, PAGE_CHANGED, 'await cropCapture('));
check('a failed capture still routes through the shared screenshot-failure marker',
	/ScannerEvidence\.markScreenshotFailure\(toCapture\[i\], result\.error, result\.code\)/.test(worker));

if (failures) {
	console.error(`\n${failures} recording-scan check(s) failed.`);
	process.exit(1);
}
console.log('\nAll recording-scan smoke checks passed.');
process.exit(0);
