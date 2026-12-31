/* Auditpad Scanner — the AI key held for one browser session.

   The panel writes the key and the worker reads it, so the storage key and
   both accessors have one owner here, so a rename reaches both contexts
   and neither reads a key nothing writes.

   chrome.storage.session is present in every browser the manifest accepts,
   so its absence is not a case to guard. A read or write that does fail —
   an invalidated context, a quota refusal — is reported rather than passed
   off as "no key", which would send the auditor looking at their settings
   for a fault that is not there.

   Loadable in the browser (global `ScannerAiSession`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerAiSession = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const SESSION_KEY = 'aiKey';

	function sessionArea(store) {
		return store || chrome.storage.session;
	}

	// '' when no key is held. A read that fails is reported and answered as
	// no key, so the caller's own no-key path still runs.
	async function readKey(store) {
		try {
			const held = await sessionArea(store).get(SESSION_KEY);
			return String((held && held[SESSION_KEY]) || '');
		} catch (error) {
			console.warn('The AI key held for this browser session could not be read.', error);
			return '';
		}
	}

	// False when the key did not reach the store, so the caller can say so
	// instead of leaving later AI calls to fail for a reason nothing names.
	async function writeKey(key, store) {
		try {
			if (key) await sessionArea(store).set({ [SESSION_KEY]: key });
			else await sessionArea(store).remove(SESSION_KEY);
			return true;
		} catch (error) {
			console.warn('The AI key could not be held for this browser session.', error);
			return false;
		}
	}

	return {
		SESSION_KEY,
		readKey,
		writeKey,
	};
}));
