/* Auditpad Workbench – the report formats a team pack supplies.

   The team gate (team/index.html) stores the report kit documents a team
   pack carries under the fettleReportKitDocuments session key. Each is a
   whole format – its content contract, layout and tagged Word template –
   so the Workbench writes it without anything else installed.
   question-bank.js and report-content-contract.js read the formats from
   the FettleReportKitDocuments global as they load, so this file runs
   before both and hands them the stored documents.

   A page that sets the global itself keeps it. Stored text that is not a
   list of documents is passed on as it is, so report-content-contract.js
   refuses it and the Workbench says why instead of starting without the
   team's formats.

   A signed pack loaded on Settings › Team is kept in this
   browser's localStorage under the same keys until it is removed, and is
   copied into the tab's session keys here, before anything reads them.
   A tab whose session keys hold the team gate's pack or the pack editor's
   keeps those. A tab running the kept pack takes it again at every load,
   so a pack replaced or removed in another tab is followed at the next
   reload. WorkbenchTeamBundle.SEED_KEYS and its PROVENANCE_KEY own the
   key names but load later, so this file lists them again;
   tests/js/smoke_team_pack_export.js fails when a key is in one list and
   not the other. */
(function (root) {
	'use strict';

	const STORAGE_KEY = 'fettleReportKitDocuments';
	const PROVENANCE_KEY = 'fettleTeamBundleProvenance';
	const PACK_KEYS = Object.freeze([
		'fettleQuestionPackDocuments',
		'fettleProfileLayerDocuments',
		'fettleAiStyleDocuments',
		STORAGE_KEY,
		'fettleAiOrganisationDocuments',
		PROVENANCE_KEY,
	]);

	// Only a provenance record marked kept describes the kept pack.
	function isKept(raw) {
		if (!raw) return false;
		try { return JSON.parse(raw).kept === true; } catch (error) { return false; }
	}

	function restoreKeptPack(session, local) {
		if (!session || !local || typeof local.getItem !== 'function') return;
		const sessionHolds = PACK_KEYS.some(key => session.getItem(key) !== null);
		if (sessionHolds && !isKept(session.getItem(PROVENANCE_KEY))) return;
		const kept = isKept(local.getItem(PROVENANCE_KEY));
		PACK_KEYS.forEach(key => {
			const value = kept ? local.getItem(key) : null;
			if (value === null) session.removeItem(key);
			else session.setItem(key, value);
		});
	}

	root.FettleKeptPack = Object.freeze({ PACK_KEYS, PROVENANCE_KEY, restoreKeptPack });
	try {
		restoreKeptPack(root.sessionStorage, root.localStorage);
	} catch (error) {
		// Storage blocked by the browser: the tab runs what its session holds.
	}

	if (Array.isArray(root.FettleReportKitDocuments)) return;
	let raw = null;
	try {
		raw = root.sessionStorage ? root.sessionStorage.getItem(STORAGE_KEY) : null;
	} catch (error) {
		// Storage blocked by the browser: nothing was stored to read.
		raw = null;
	}
	if (raw === null || raw === '') return;
	// Marks the formats as the session's rather than the host page's, so the
	// export can tell a signed pack's formats from a page's own.
	root.FettleReportKitDocumentsFromSession = true;
	try {
		root.FettleReportKitDocuments = JSON.parse(raw);
	} catch (error) {
		root.FettleReportKitDocuments = { unreadable: STORAGE_KEY };
	}
}(typeof globalThis !== 'undefined' ? globalThis : this));
