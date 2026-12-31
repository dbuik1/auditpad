/* Auditpad Workbench – the organisation's own Word template, kept in this
   browser.

   One template at a time, with the mapping that fits the report to it, in
   an IndexedDB database of its own (fettleReportTemplate). The template is
   never part of the audit, an export, a save, a backup or the auto-save
   file, and is never sent anywhere: it stays in the browser profile that
   chose it until it is removed or the browser's site data is cleared.

   A record is { name, bytes, size, savedAt, mapping }: bytes is the
   template file exactly as chosen (a Uint8Array), and mapping is the
   template checker's { placement, fields } (report-template-check.js).

   Every call resolves rather than rejects. get() resolves to the record or
   null; put(), setMapping() and remove() resolve to whether the change was
   stored. A browser with no IndexedDB, or one that refuses it (some private
   windows), has no stored template and says so through `available`.

   UMD: browser global `WorkbenchTemplateStore`, module in Node
   (tests/js/smoke_template_store.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchTemplateStore = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const DB_NAME = 'fettleReportTemplate';
	const DB_VERSION = 1;
	const STORE = 'templates';
	const KEY = 'organisation';
	// A Word template is a few hundred kilobytes at most; anything far larger
	// is not a template worth keeping in the browser.
	const MAX_BYTES = 20 * 1024 * 1024;

	function toBytes(value) {
		if (value instanceof Uint8Array) return value;
		if (value instanceof ArrayBuffer) return new Uint8Array(value);
		if (value && value.buffer instanceof ArrayBuffer) return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
		return null;
	}

	function cleanRecord(record) {
		if (!record || typeof record !== 'object') return null;
		const bytes = toBytes(record.bytes);
		if (!bytes || !bytes.length || typeof record.name !== 'string') return null;
		return {
			name: record.name,
			bytes,
			size: bytes.length,
			savedAt: typeof record.savedAt === 'string' ? record.savedAt : '',
			mapping: record.mapping && typeof record.mapping === 'object' ? record.mapping : null,
		};
	}

	/* `options.indexedDB` is the factory to use (window.indexedDB in the
	   page); `options.suspended` returns true while nothing may be written,
	   as on a tutorial practice page; `options.now` is the clock. */
	function create(options) {
		const opts = options || {};
		const factory = opts.indexedDB || null;
		const suspended = typeof opts.suspended === 'function' ? opts.suspended : () => false;
		const now = typeof opts.now === 'function' ? opts.now : () => new Date();
		let dbPromise = null;

		function open() {
			if (dbPromise) return dbPromise;
			dbPromise = new Promise(resolve => {
				let request;
				try {
					if (!factory) { resolve(null); return; }
					request = factory.open(DB_NAME, DB_VERSION);
				} catch (error) { resolve(null); return; }
				request.onupgradeneeded = () => {
					const db = request.result;
					if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
				};
				request.onerror = () => resolve(null);
				request.onblocked = () => resolve(null);
				request.onsuccess = () => {
					const db = request.result;
					db.onversionchange = () => {
						try { db.close(); } catch (error) { /* already closed */ }
						dbPromise = null;
					};
					resolve(db);
				};
			});
			return dbPromise;
		}

		function run(mode, work) {
			return open().then(db => new Promise(resolve => {
				if (!db) { resolve({ ok: false, value: null }); return; }
				let tx;
				let request;
				try {
					tx = db.transaction(STORE, mode);
					request = work(tx.objectStore(STORE));
				} catch (error) { resolve({ ok: false, value: null }); return; }
				tx.oncomplete = () => resolve({ ok: true, value: request ? request.result : null });
				tx.onerror = () => resolve({ ok: false, value: null });
				tx.onabort = () => resolve({ ok: false, value: null });
			}));
		}

		function get() {
			return run('readonly', store => store.get(KEY)).then(outcome => (outcome.ok ? cleanRecord(outcome.value) : null));
		}

		function put(record) {
			const clean = cleanRecord(Object.assign({}, record, { savedAt: now().toISOString() }));
			if (!clean || clean.size > MAX_BYTES || suspended()) return Promise.resolve(false);
			// Stored as a copy of exactly the bytes chosen, so a later change
			// to the caller's buffer cannot reach the stored template.
			const stored = Object.assign({}, clean, { bytes: clean.bytes.slice() });
			return run('readwrite', store => store.put(stored, KEY)).then(outcome => outcome.ok);
		}

		function setMapping(mapping) {
			return get().then(record => (record ? put(Object.assign({}, record, { mapping })) : false));
		}

		function remove() {
			if (suspended()) return Promise.resolve(false);
			return run('readwrite', store => store.delete(KEY)).then(outcome => outcome.ok);
		}

		return Object.freeze({
			available: () => open().then(db => !!db),
			get,
			put,
			setMapping,
			remove,
		});
	}

	return Object.freeze({ create, DB_NAME, STORE, KEY, MAX_BYTES });
}));
