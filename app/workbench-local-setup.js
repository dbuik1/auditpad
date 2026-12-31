/* Auditpad Workbench — unsigned local report format loader.

   Reads a user's personal local report format from localStorage strictly
   when neither the host page nor a signed organisation pack has supplied
   report kits. Kept separate from TeamBundle.SEED_KEYS and never touches
   AI organisation settings or signed-pack provenance. */
(function (root) {
	'use strict';
	if (!root || root.FettleReportKitDocuments !== undefined) return;
	// Never mix an unsigned local report kit into a signed team-pack session
	// or a tutorial practice session.
	try {
		if (root.sessionStorage && (root.sessionStorage.getItem('fettleTeamBundleProvenance') || root.sessionStorage.getItem('a11yTutorialPractice'))) {
			return;
		}
	} catch (_) {
		// Continue when sessionStorage is unavailable.
	}
	let raw = null;
	try {
		raw = root.localStorage ? root.localStorage.getItem('a11yLocalSetupReportKit') : null;
	} catch (_) {
		raw = null;
	}
	if (!raw) return;
	try {
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === 'object' && parsed.schema === 'fettle-report-kit-document') {
			root.FettleReportKitDocuments = [parsed];
			root.FettleReportKitDocumentsFromSession = true;
			root.FettleLocalSetupUnsigned = true;
		}
	} catch (_) {
		// Ignore unreadable local setup JSON rather than halting startup.
	}
}(typeof globalThis !== 'undefined' ? globalThis : this));
