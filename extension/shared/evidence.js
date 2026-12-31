/* Auditpad Scanner — screenshot evidence state contract. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.ScannerEvidence = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const SCREENSHOT_STATES = Object.freeze({
		PRESENT: 'present',
		NOT_REQUIRED: 'not-required',
		DECLINED: 'declined',
		UNSUPPORTED: 'unsupported',
		FAILED: 'failed',
		LOST: 'lost',
	});
	const SCREENSHOT_STATE_VALUES = Object.freeze(Object.values(SCREENSHOT_STATES));
	const LEGACY_STATE_ALIASES = Object.freeze({
		captured: SCREENSHOT_STATES.PRESENT,
		unavailable: SCREENSHOT_STATES.UNSUPPORTED,
		pending: SCREENSHOT_STATES.LOST,
	});

	// What the auditor sees. The stored states above never change, so every
	// stored session and export keeps loading, but every surface
	// renders one of four states the auditor can act on: the screenshot is
	// there, no screenshot has been taken yet, the capture failed and can be
	// retried, or no screenshot is needed. `lost` records no image and no
	// capture error: every path that writes it (a scan that skips capture, a
	// review item confirmed as a finding, a capture run stopped early) has not
	// attempted the capture, so it presents as not yet taken, never as failed.
	const PRESENTED_SCREENSHOT_STATES = Object.freeze({
		CAPTURED: 'captured',
		NOT_YET: 'not-yet',
		CAPTURE_FAILED: 'capture-failed',
		NOT_NEEDED: 'not-needed',
	});
	const PRESENTED_BY_STORED_STATE = Object.freeze({
		[SCREENSHOT_STATES.PRESENT]: PRESENTED_SCREENSHOT_STATES.CAPTURED,
		[SCREENSHOT_STATES.NOT_REQUIRED]: PRESENTED_SCREENSHOT_STATES.NOT_NEEDED,
		[SCREENSHOT_STATES.DECLINED]: PRESENTED_SCREENSHOT_STATES.NOT_NEEDED,
		[SCREENSHOT_STATES.UNSUPPORTED]: PRESENTED_SCREENSHOT_STATES.CAPTURE_FAILED,
		[SCREENSHOT_STATES.FAILED]: PRESENTED_SCREENSHOT_STATES.CAPTURE_FAILED,
		[SCREENSHOT_STATES.LOST]: PRESENTED_SCREENSHOT_STATES.NOT_YET,
	});

	function normaliseScreenshotState(value) {
		const state = String(value || '').trim().toLowerCase();
		if (SCREENSHOT_STATE_VALUES.includes(state)) return state;
		return LEGACY_STATE_ALIASES[state] || '';
	}

	function presentedScreenshotState(value) {
		return PRESENTED_BY_STORED_STATE[normaliseScreenshotState(value)]
			|| PRESENTED_SCREENSHOT_STATES.CAPTURE_FAILED;
	}

	/* The state each failure code sorts into. A capture that cannot work on
	   this page or finding is unsupported and needs other evidence; any
	   other failure can be tried again. */
	const SCREENSHOT_FAILURE_CODES = Object.freeze({
		'screenshot-no-element': SCREENSHOT_STATES.UNSUPPORTED,
		'screenshot-restricted': SCREENSHOT_STATES.UNSUPPORTED,
		'screenshot-tab-moved': SCREENSHOT_STATES.UNSUPPORTED,
		'screenshot-at-safe': SCREENSHOT_STATES.FAILED,
		'screenshot-overlay': SCREENSHOT_STATES.FAILED,
		'screenshot-annotation': SCREENSHOT_STATES.FAILED,
		'screenshot-page-changed': SCREENSHOT_STATES.FAILED,
		'screenshot-page-moved': SCREENSHOT_STATES.FAILED,
		'screenshot-tab-changed': SCREENSHOT_STATES.FAILED,
		'screenshot-failed': SCREENSHOT_STATES.FAILED,
	});

	// Wording that names a page or finding the capture cannot work on.
	const RESTRICTED_WORDING = /(?:active tab is no longer|cannot access|could not access|not permitted|permission|restricted|unsupported|not supported|no element selector|no element recorded|not an http|not a http|chrome:\/\/|edge:\/\/|about:)/;

	function restrictedWording(text) {
		return RESTRICTED_WORDING.test(String(text || '').toLowerCase());
	}

	// The code for an error the browser raised: the browser names a page it
	// will not capture only in its message.
	function failureCodeFor(detail) {
		return restrictedWording(detail) ? 'screenshot-restricted' : 'screenshot-failed';
	}

	/* A failure with a code sorts by its code. Text sorts only a failure
	   without one: a finding stored before failures carried codes, which may
	   hold an error and no state, and the capture routes that still send
	   text alone. */
	function failureState(error, code) {
		if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(SCREENSHOT_FAILURE_CODES, code)) {
			return SCREENSHOT_FAILURE_CODES[code];
		}
		return restrictedWording(error) ? SCREENSHOT_STATES.UNSUPPORTED : SCREENSHOT_STATES.FAILED;
	}

	function screenshotStateFor(evidence) {
		const source = evidence || {};
		if (String(source.screenshot || source.image || '').trim()) return SCREENSHOT_STATES.PRESENT;
		const explicit = normaliseScreenshotState(source.screenshotState);
		if (explicit) return explicit;
		if (String(source.screenshotError || '').trim()) return failureState(source.screenshotError);
		return SCREENSHOT_STATES.LOST;
	}

	function screenshotReasonFor(evidence) {
		const source = evidence || {};
		return String(source.screenshotReason || source.screenshotError || '').trim();
	}

	function screenshotEvidenceFor(evidence) {
		const state = screenshotStateFor(evidence);
		return {
			state,
			presented: presentedScreenshotState(state),
			reason: screenshotReasonFor(evidence),
			hasImage: state === SCREENSHOT_STATES.PRESENT,
			retryable: state === SCREENSHOT_STATES.LOST || state === SCREENSHOT_STATES.FAILED,
			needsAlternative: state === SCREENSHOT_STATES.UNSUPPORTED,
			needsDisclosure: state !== SCREENSHOT_STATES.PRESENT && state !== SCREENSHOT_STATES.NOT_REQUIRED,
		};
	}

	function applyScreenshotState(target, state, reason) {
		if (!target || typeof target !== 'object') throw new TypeError('Screenshot evidence target must be an object.');
		const normalised = normaliseScreenshotState(state);
		if (!normalised) throw new TypeError('Unknown screenshot evidence state.');
		target.screenshotState = normalised;
		const detail = String(reason || '').trim();
		if (detail) target.screenshotReason = detail;
		else delete target.screenshotReason;
		if (normalised === SCREENSHOT_STATES.FAILED || normalised === SCREENSHOT_STATES.UNSUPPORTED) {
			if (detail) target.screenshotError = detail;
		} else {
			delete target.screenshotError;
		}
		return target;
	}

	// `view` is the sentence naming the page view the image was taken under.
	// It always describes the image beside it, so a new image without one
	// takes the field away.
	function markScreenshotCaptured(target, image, includesTags, view) {
		target.screenshot = String(image || '');
		target.screenshotIncludesTags = includesTags == null ? null : !!includesTags;
		const viewText = String(view || '').trim();
		if (viewText) target.screenshotView = viewText;
		else delete target.screenshotView;
		delete target.screenshotRetaken;
		delete target.screenshotStateLabel;
		return applyScreenshotState(target, SCREENSHOT_STATES.PRESENT, '');
	}

	function markScreenshotFailure(target, error, code) {
		if (String(target && (target.screenshot || target.image) || '').trim()) {
			return applyScreenshotState(target, SCREENSHOT_STATES.PRESENT, '');
		}
		return applyScreenshotState(target, failureState(error, code), error);
	}

	function combineScreenshotEvidence(items) {
		const evidence = (Array.isArray(items) ? items : []).map(screenshotEvidenceFor);
		const order = [
			SCREENSHOT_STATES.PRESENT,
			SCREENSHOT_STATES.FAILED,
			SCREENSHOT_STATES.UNSUPPORTED,
			SCREENSHOT_STATES.LOST,
			SCREENSHOT_STATES.DECLINED,
			SCREENSHOT_STATES.NOT_REQUIRED,
		];
		const state = order.find(candidate => evidence.some(item => item.state === candidate)) || SCREENSHOT_STATES.LOST;
		const selected = evidence.find(item => item.state === state);
		return { state, reason: selected ? selected.reason : '' };
	}

	/* The bitmap region a crop reads, in bitmap pixels. `rect` is in CSS
	   pixels relative to the viewport; `margin` pads it on every side.
	   Device pixels are square, so one scale – taken from the widths – maps
	   both axes. A capture shorter than the reported viewport (browser
	   chrome or an emulated viewport the window does not match) then clips
	   the bottom instead of stretching every row and shifting the region
	   off the overlay it was measured from. */
	function cropBoundsFor(rect, bitmap, viewport, dpr, margin) {
		const pad = Number(margin) || 0;
		const viewportWidth = viewport && viewport.width ? viewport.width : bitmap.width / (dpr || 1);
		const scale = bitmap.width / viewportWidth;
		const sx = Math.max(0, Math.floor((rect.x - pad) * scale));
		const sy = Math.max(0, Math.floor((rect.y - pad) * scale));
		const ex = Math.min(bitmap.width, Math.ceil((rect.x + rect.width + pad) * scale));
		const ey = Math.min(bitmap.height, Math.ceil((rect.y + rect.height + pad) * scale));
		return { sx, sy, width: Math.max(1, ex - sx), height: Math.max(1, ey - sy) };
	}

	return {
		cropBoundsFor,
		SCREENSHOT_STATES,
		SCREENSHOT_STATE_VALUES,
		PRESENTED_SCREENSHOT_STATES,
		PRESENTED_BY_STORED_STATE,
		normaliseScreenshotState,
		presentedScreenshotState,
		failureCodeFor,
		failureState,
		screenshotStateFor,
		screenshotReasonFor,
		screenshotEvidenceFor,
		applyScreenshotState,
		markScreenshotCaptured,
		markScreenshotFailure,
		combineScreenshotEvidence,
	};
}));
