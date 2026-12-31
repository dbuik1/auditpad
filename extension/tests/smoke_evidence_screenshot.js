/* Smoke test — one screenshot evidence state contract. */
'use strict';

const path = require('path');
const ScannerEvidence = require(path.join(__dirname, '..', 'shared', 'evidence.js'));
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const S = ScannerEvidence.SCREENSHOT_STATES;
const P = ScannerEvidence.PRESENTED_SCREENSHOT_STATES;

check('the contract exposes exactly the supported stored states',
	JSON.stringify(ScannerEvidence.SCREENSHOT_STATE_VALUES.slice().sort())
	=== JSON.stringify(['declined', 'failed', 'lost', 'not-required', 'present', 'unsupported']));
check('missing legacy evidence becomes explicit lost state',
	ScannerEvidence.screenshotStateFor({}) === S.LOST);
check('a compatibility screenshot payload becomes present state',
	ScannerEvidence.screenshotStateFor({ screenshot: 'data:image/png;base64,AAAA' }) === S.PRESENT);
check('a compatibility export image becomes present state',
	ScannerEvidence.screenshotStateFor({ image: 'data:image/png;base64,AAAA' }) === S.PRESENT);
// The failures the worker sends: a code and the catalogue line it names.
const sent = (code, key) => [ScannerContent.text(key), code];
check('page and permission restrictions become unsupported',
	ScannerEvidence.failureState(...sent('screenshot-restricted', 'error.screenshotRestricted')) === S.UNSUPPORTED
	&& ScannerEvidence.failureState(...sent('screenshot-no-element', 'error.screenshotNoElement')) === S.UNSUPPORTED
	&& ScannerEvidence.failureState(...sent('screenshot-tab-moved', 'error.screenshotTabMoved')) === S.UNSUPPORTED);
check('an attempted technical capture error becomes failed',
	ScannerEvidence.failureState(...sent('screenshot-failed', 'error.screenshotFailed')) === S.FAILED
	&& ScannerEvidence.failureState(...sent('screenshot-page-changed', 'error.screenshotPageChanged')) === S.FAILED
	&& ScannerEvidence.failureState(...sent('screenshot-overlay', 'error.screenshotOverlay')) === S.FAILED
	&& ScannerEvidence.failureState(...sent('screenshot-annotation', 'error.screenshotAnnotation')) === S.FAILED
	&& ScannerEvidence.failureState(...sent('screenshot-at-safe', 'screenshot.atSafe')) === S.FAILED);
check('a code, not the wording beside it, decides the state',
	ScannerEvidence.failureState('Cannot access this restricted page.', 'screenshot-failed') === S.FAILED
	&& ScannerEvidence.failureState('Image decoding timed out.', 'screenshot-restricted') === S.UNSUPPORTED);
check('the browser’s refusal of a page picks the restricted code, any other error the failed one',
	ScannerEvidence.failureCodeFor('Cannot access contents of url "chrome://settings/".') === 'screenshot-restricted'
	&& ScannerEvidence.failureCodeFor('Image decoding timed out.') === 'screenshot-failed');
check('a finding stored before codes, with an error and no state, still sorts by its wording',
	ScannerEvidence.screenshotStateFor({ screenshotError: 'Cannot access this restricted page.' }) === S.UNSUPPORTED
	&& ScannerEvidence.screenshotStateFor({ screenshotError: 'No element selector recorded for this finding.' }) === S.UNSUPPORTED
	&& ScannerEvidence.screenshotStateFor({ screenshotError: 'Image decoding timed out.' }) === S.FAILED);

const transition = {};
ScannerEvidence.applyScreenshotState(transition, S.LOST, '');
check('lost is stored explicitly when the payload is missing', transition.screenshotState === S.LOST && !transition.screenshotError);
ScannerEvidence.markScreenshotFailure(transition, 'Image decoding timed out.');
check('failed preserves its compatibility error and reason',
	transition.screenshotState === S.FAILED
	&& transition.screenshotError === 'Image decoding timed out.'
	&& transition.screenshotReason === transition.screenshotError);
ScannerEvidence.markScreenshotCaptured(transition, 'data:image/jpeg;base64,AAAA', false);
check('retry success becomes captured and clears stale failure state',
	transition.screenshotState === S.PRESENT
	&& transition.screenshot === 'data:image/jpeg;base64,AAAA'
	&& transition.screenshotIncludesTags === false
	&& !transition.screenshotError
	&& !transition.screenshotReason);
const declined = {};
ScannerEvidence.applyScreenshotState(declined, S.DECLINED, '');
check('an intentional omission is stored as declined', declined.screenshotState === S.DECLINED);
const notRequired = {};
ScannerEvidence.applyScreenshotState(notRequired, S.NOT_REQUIRED, '');
check('evidence that is not needed is stored as not-required', notRequired.screenshotState === S.NOT_REQUIRED);
ScannerEvidence.markScreenshotFailure(transition, 'A later retry timed out.');
check('a failed retry never replaces usable present evidence',
	transition.screenshotState === S.PRESENT && !transition.screenshotError);

check('a captured representative wins grouped screenshot readiness',
	ScannerEvidence.combineScreenshotEvidence([
		{ screenshotState: S.FAILED, screenshotError: 'Timed out.' },
		{ screenshot: 'data:image/png;base64,AAAA' },
	]).state === S.PRESENT);
check('a failed group stays actionable when no screenshot exists',
	ScannerEvidence.combineScreenshotEvidence([
		{ screenshotState: S.DECLINED },
		{ screenshotState: S.FAILED, screenshotError: 'Timed out.' },
	]).state === S.FAILED);
check('readiness derives from the same state contract',
	ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.DECLINED }).needsDisclosure === true
	&& ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.DECLINED }).retryable === false
	&& ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.NOT_REQUIRED }).needsDisclosure === false
	&& ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.UNSUPPORTED }).needsAlternative === true
	&& ScannerEvidence.screenshotEvidenceFor({ screenshot: 'data:image/png;base64,AAAA' }).needsDisclosure === false);
check('pre-contract state names remain input aliases only',
	ScannerEvidence.normaliseScreenshotState('captured') === S.PRESENT
	&& ScannerEvidence.normaliseScreenshotState('unavailable') === S.UNSUPPORTED
	&& ScannerEvidence.normaliseScreenshotState('pending') === S.LOST);

// --- The four presented states --------------------------------------------
check('exactly four states are presented',
	JSON.stringify(Object.values(P).slice().sort())
	=== JSON.stringify(['capture-failed', 'captured', 'not-needed', 'not-yet']));
check('a stored screenshot presents as captured',
	ScannerEvidence.presentedScreenshotState(S.PRESENT) === P.CAPTURED);
check('every state that narrates a failed capture presents as one capture failure',
	ScannerEvidence.presentedScreenshotState(S.FAILED) === P.CAPTURE_FAILED
	&& ScannerEvidence.presentedScreenshotState(S.UNSUPPORTED) === P.CAPTURE_FAILED);
// A capture that was never attempted (a sitemap-scored page, a review item
// confirmed as a finding) stores lost: no image and no error.
check('a screenshot never attempted presents as not yet taken, never as a failure',
	ScannerEvidence.presentedScreenshotState(S.LOST) === P.NOT_YET
	&& ScannerEvidence.presentedScreenshotState(S.LOST) !== P.CAPTURE_FAILED);
check('a not-yet screenshot keeps its capture route',
	ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.LOST }).retryable === true
	&& ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.LOST }).needsAlternative === false);
check('a finding with no image and no error presents as not yet taken',
	ScannerEvidence.screenshotEvidenceFor({}).presented === P.NOT_YET);
check('a recorded omission presents as no screenshot needed',
	ScannerEvidence.presentedScreenshotState(S.NOT_REQUIRED) === P.NOT_NEEDED
	&& ScannerEvidence.presentedScreenshotState(S.DECLINED) === P.NOT_NEEDED);
check('a legacy stored state still maps through its alias',
	ScannerEvidence.presentedScreenshotState('pending') === P.NOT_YET
	&& ScannerEvidence.presentedScreenshotState('captured') === P.CAPTURED
	&& ScannerEvidence.presentedScreenshotState('unavailable') === P.CAPTURE_FAILED);
check('an unreadable stored state stays actionable rather than silent',
	ScannerEvidence.presentedScreenshotState('mystery') === P.CAPTURE_FAILED);
check('evidence carries its presented state beside the stored one',
	ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.FAILED }).presented === P.CAPTURE_FAILED
	&& ScannerEvidence.screenshotEvidenceFor({ screenshotState: S.LOST }).state === S.LOST
	&& ScannerEvidence.screenshotEvidenceFor({ screenshot: 'data:image/png;base64,AAAA' }).presented === P.CAPTURED);
check('every presented state has central visible copy',
	[
		ScannerContent.text('screenshot.captured'),
		ScannerContent.text('screenshot.notYet'),
		ScannerContent.text('screenshot.captureFailed'),
		ScannerContent.text('screenshot.notNeeded'),
	].every(value => typeof value === 'string' && value.length > 0));

// Crop bounds: one scale for both axes, padded by the margin, clamped to the
// bitmap. A capture shorter than the reported viewport clips the bottom
// rather than stretching rows, so the region stays on the overlay it was
// measured from.
{
	const rect = { x: 100, y: 200, width: 300, height: 150 };
	const even = ScannerEvidence.cropBoundsFor(rect, { width: 2200, height: 1600 }, { width: 1100, height: 800 }, 2, 24);
	check('a device-pixel-ratio 2 capture maps the padded rect at twice its size',
		even.sx === 152 && even.sy === 352 && even.width === 696 && even.height === 396);
	const short = ScannerEvidence.cropBoundsFor(rect, { width: 1100, height: 661 }, { width: 1100, height: 800 }, 1, 24);
	check('a capture shorter than the viewport keeps the rect where it was measured',
		short.sx === 76 && short.sy === 176 && short.width === 348 && short.height === 198);
	const clipped = ScannerEvidence.cropBoundsFor({ x: 900, y: 600, width: 400, height: 300 }, { width: 1100, height: 800 }, { width: 1100, height: 800 }, 1, 24);
	check('a rect past the viewport edge is clamped to the bitmap',
		clipped.sx + clipped.width === 1100 && clipped.sy + clipped.height === 800);
	const unpadded = ScannerEvidence.cropBoundsFor(rect, { width: 1100, height: 800 }, { width: 1100, height: 800 }, 1, 0);
	check('a zero margin crops exactly the rect', unpadded.sx === 100 && unpadded.sy === 200 && unpadded.width === 300 && unpadded.height === 150);
}

if (failures) console.error(`${failures} screenshot evidence smoke check(s) failed.`);
else console.log('All screenshot evidence smoke checks passed.');
process.exit(failures ? 1 : 0);
