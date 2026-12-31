/* Auditpad Scanner — input purpose reading, page side.
   Answers helper:input-purpose-collect from the top frame with
   ScannerInputPurpose.collectInputPurpose, which only reads the page:
   nothing is focused, typed or changed. Injected with the helper files into
   every frame, so the guard keeps a second injection from adding a second
   listener. */
/* global ScannerInputPurpose */
(function () {
	'use strict';
	if (window.__a11yScannerInputPurposeLoaded) return;
	window.__a11yScannerInputPurposeLoaded = true;

	const IS_TOP_FRAME = (function () {
		try { return window === window.top; } catch (err) { return false; }
	}());

	chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (!message || message.type !== 'helper:input-purpose-collect') return undefined;
		if (!IS_TOP_FRAME) return undefined;
		try {
			sendResponse(Object.assign(ScannerInputPurpose.collectInputPurpose(document), { url: location.href }));
		} catch (err) {
			sendResponse({ ok: false, error: String(err && err.message || err) });
		}
		return undefined;
	});
}());
