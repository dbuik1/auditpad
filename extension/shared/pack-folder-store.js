/* Auditpad Scanner — the folder the person chose for signed packs.
   A FileSystemDirectoryHandle can be kept only in IndexedDB: neither
   chrome.storage nor localStorage can hold one. This module keeps the one
   handle in a database of its own, so every panel window reads the same
   folder. Each call resolves and never rejects: a browser without
   IndexedDB, a blocked or failed database and a refused write all read as
   "nothing stored" (null) or "not stored" (false).
   Loadable in the browser (global `ScannerPackFolderStore`) and in Node,
   where there is no IndexedDB and every call resolves to its empty value. */
(function (root, factory) {
	const mod = factory();
	if (typeof module === 'object' && module.exports) module.exports = mod;
	else root.ScannerPackFolderStore = mod;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const DB_NAME = 'fettleScannerPackFolder';
	const STORE_NAME = 'handles';
	const KEY = 'packFolder';

	/* Runs one request in its own transaction and resolves to
	   `read(request.result)` once the transaction has committed, or to
	   `fallback` when anything fails. */
	function withStore(mode, perform, read, fallback) {
		return new Promise(resolve => {
			let db = null;
			let settled = false;
			const finish = value => {
				if (settled) return;
				settled = true;
				try { if (db) db.close(); } catch (error) { /* already closed */ }
				resolve(value);
			};
			try {
				const factory = typeof indexedDB !== 'undefined' ? indexedDB : null;
				if (!factory) { finish(fallback); return; }
				const opening = factory.open(DB_NAME, 1);
				opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE_NAME); };
				opening.onerror = () => finish(fallback);
				opening.onblocked = () => finish(fallback);
				opening.onsuccess = () => {
					db = opening.result;
					try {
						const transaction = db.transaction(STORE_NAME, mode);
						const request = perform(transaction.objectStore(STORE_NAME));
						transaction.oncomplete = () => finish(read(request.result));
						transaction.onerror = () => finish(fallback);
						transaction.onabort = () => finish(fallback);
					} catch (error) {
						finish(fallback);
					}
				};
			} catch (error) {
				finish(fallback);
			}
		});
	}

	// The stored folder handle, or null.
	function get() {
		return withStore('readonly', store => store.get(KEY), value => (value === undefined ? null : value), null);
	}

	// Keeps `handle` in place of any earlier one; resolves true when stored.
	function set(handle) {
		return withStore('readwrite', store => store.put(handle, KEY), () => true, false);
	}

	// Forgets the folder; resolves true when nothing is stored afterwards.
	function remove() {
		return withStore('readwrite', store => store.delete(KEY), () => true, false);
	}

	return Object.freeze({
		DB_NAME,
		KEY,
		STORE_NAME,
		get,
		remove,
		set,
	});
}));
