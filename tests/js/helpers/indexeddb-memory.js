// Shared in-memory IndexedDB for the Workbench smokes.
//
// jsdom has no indexedDB at all, so a smoke that needs the evidence store has
// to bring one. This is that store: enough of the API for the Workbench's own
// use and no more, with the ordering that makes the persistence guarantees
// testable rather than assumed.
//
// Modelled faithfully, because the substrate rests on it:
//   - operations queue on their transaction and drain on a later turn.
//     oncomplete fires once, after the whole queue has drained and every
//     request result is set, so "register the reference only in oncomplete" is
//     a claim a smoke can actually falsify.
//   - an operation that fails aborts the transaction it is in: the queue behind
//     it does not run, writes already applied are rolled back, and onerror then
//     onabort fire where oncomplete does not.
//   - an open that needs a higher version asks every live connection to stand
//     down (onversionchange) and is blocked by any that does not close, which
//     is the second-tab case.
//
// Divergences, deliberate:
//   - values are stored by reference rather than structured-cloned, so a smoke
//     can store a stand-in file handle with methods on it.
//   - key ranges, cursors, indexes and key generators do not exist. A store is
//     a Map and every key is explicit.
//
// Levers, all on the returned state: failOpen (the open is refused),
// blocked (an upgrade never gets its turn), failWrites (every put is refused
// as the queue drains, the quota case), failWritesTo (the same for the puts to
// one named store, or to one key as 'store:key', so the audit can be refused
// while screenshots land), throwOnPut (put throws where it is
// called, the inactive-or-read-only case), throwOnPutAfter (put throws where it
// is called once that many puts have been made, so a caller staging several
// writes in one transaction can be failed part-way through staging them).
//
// Contents are at state.stores, a Map of store name to Map; state.store(name)
// creates one so a smoke can seed before boot; state.version is the stored
// version; state.log records what happened in the order it happened.
//
// Usage:
//   const { installIndexedDb } = require('./helpers/indexeddb-memory');
//   const idb = installIndexedDb(window);
//   idb.store('kv').set('autosaveHandle', handle);
'use strict';

function domError(name, message) {
	const error = new Error(message || name);
	error.name = name;
	return error;
}

function createIndexedDb(options = {}) {
	const later = options.setTimeout || ((fn) => setTimeout(fn, 0));

	const state = {
		defaultName: options.name || 'a11yAudit',
		databases: new Map(),
		failOpen: false,
		blocked: false,
		failWrites: false,
		failWritesTo: '',
		throwOnPut: false,
		throwOnPutAfter: 0,
		putCount: 0,
		log: [],
	};

	function database(name) {
		let entry = state.databases.get(name);
		if (!entry) {
			entry = { name, version: 0, stores: new Map(), connections: new Set() };
			state.databases.set(name, entry);
		}
		return entry;
	}

	const primary = database(state.defaultName);
	state.stores = primary.stores;
	state.store = name => {
		const key = String(name);
		if (!primary.stores.has(key)) primary.stores.set(key, new Map());
		return primary.stores.get(key);
	};
	Object.defineProperty(state, 'version', {
		get: () => primary.version,
		set: value => { primary.version = Number(value) || 0; },
	});

	function makeRequest() {
		return {
			result: undefined,
			error: null,
			onsuccess: null,
			onerror: null,
			onblocked: null,
			onupgradeneeded: null,
		};
	}

	function makeTransaction(entry, connection, names, mode) {
		const wanted = (Array.isArray(names) ? names : [names]).map(String);
		wanted.forEach(storeName => {
			if (!entry.stores.has(storeName)) throw domError('NotFoundError', `no object store named ${storeName}`);
		});

		// The rollback material. Taken before anything runs, so an abort puts
		// every store back exactly as the transaction found it - which is what
		// makes "every blob or none of them" a property rather than a hope.
		const snapshots = mode === 'readwrite'
			? wanted.map(storeName => [storeName, new Map(entry.stores.get(storeName))])
			: [];

		const queue = [];
		let settled = false;
		let scheduled = false;

		const tx = {
			db: connection,
			mode,
			error: null,
			oncomplete: null,
			onerror: null,
			onabort: null,
		};

		function finish(outcome, error) {
			if (settled) return;
			settled = true;
			queue.length = 0;
			if (outcome === 'complete') {
				state.log.push('complete');
				if (tx.oncomplete) tx.oncomplete({ target: tx });
				return;
			}
			snapshots.forEach(([storeName, contents]) => {
				const store = entry.stores.get(storeName);
				if (!store) return;
				store.clear();
				contents.forEach((value, key) => store.set(key, value));
			});
			tx.error = error || null;
			state.log.push('abort');
			// A failed operation surfaces as an error before the abort; an
			// explicit abort() is not an error and only reports itself.
			if (outcome === 'error' && tx.onerror) tx.onerror({ target: tx });
			if (tx.onabort) tx.onabort({ target: tx });
		}

		function drain() {
			scheduled = false;
			while (!settled && queue.length) {
				const job = queue.shift();
				let result;
				try {
					result = job.run();
				} catch (error) {
					job.request.error = error;
					state.log.push(`error:${job.label}`);
					if (job.request.onerror) job.request.onerror({ target: job.request });
					finish('error', error);
					return;
				}
				job.request.result = result;
				state.log.push(job.label);
				if (job.request.onsuccess) job.request.onsuccess({ target: job.request });
			}
			if (!settled) finish('complete');
		}

		function enqueue(label, run) {
			if (settled) throw domError('TransactionInactiveError', 'the transaction has finished');
			const request = makeRequest();
			queue.push({ label, run, request });
			if (!scheduled) {
				scheduled = true;
				later(drain);
			}
			return request;
		}

		tx.abort = () => { finish('abort', domError('AbortError', 'the transaction was aborted')); };

		tx.objectStore = storeName => {
			const key = String(storeName);
			if (!wanted.includes(key)) throw domError('NotFoundError', `${key} is not part of this transaction`);
			const contents = () => entry.stores.get(key);
			const requireWritable = () => {
				if (mode !== 'readwrite') throw domError('ReadOnlyError', 'the transaction is read-only');
			};
			return {
				name: key,
				get: dbKey => enqueue(`get:${key}:${dbKey}`, () => contents().get(dbKey)),
				getAll: () => enqueue(`getAll:${key}`, () => Array.from(contents().values())),
				getAllKeys: () => enqueue(`getAllKeys:${key}`, () => Array.from(contents().keys())),
				put: (value, dbKey) => {
					requireWritable();
					state.putCount += 1;
					if (state.throwOnPut || (state.throwOnPutAfter && state.putCount > state.throwOnPutAfter)) {
						throw domError('QuotaExceededError', 'the write was refused');
					}
					return enqueue(`put:${key}:${dbKey}`, () => {
						if (state.failWrites || state.failWritesTo === key || state.failWritesTo === `${key}:${dbKey}`) throw domError('QuotaExceededError', 'the write was refused');
						contents().set(dbKey, value);
						return dbKey;
					});
				},
				delete: dbKey => {
					requireWritable();
					return enqueue(`delete:${key}:${dbKey}`, () => { contents().delete(dbKey); });
				},
				clear: () => {
					requireWritable();
					return enqueue(`clear:${key}`, () => { contents().clear(); });
				},
			};
		};

		return tx;
	}

	function makeConnection(entry) {
		let closed = false;
		const connection = {
			name: entry.name,
			version: entry.version,
			onversionchange: null,
			objectStoreNames: {
				contains: storeName => entry.stores.has(String(storeName)),
				item: index => Array.from(entry.stores.keys())[index] ?? null,
				get length() { return entry.stores.size; },
			},
			createObjectStore(storeName) {
				const key = String(storeName);
				if (entry.stores.has(key)) throw domError('ConstraintError', `object store ${key} already exists`);
				entry.stores.set(key, new Map());
				return { name: key };
			},
			deleteObjectStore(storeName) { entry.stores.delete(String(storeName)); },
			close() {
				if (closed) return;
				closed = true;
				entry.connections.delete(connection);
				state.log.push(`close:${entry.name}`);
			},
			transaction(names, mode) {
				if (closed) throw domError('InvalidStateError', 'the database connection is closing');
				return makeTransaction(entry, connection, names, mode || 'readonly');
			},
		};
		return connection;
	}

	function open(name, version) {
		const entry = database(String(name));
		const wanted = version === undefined ? Math.max(1, entry.version) : Number(version);
		const request = makeRequest();
		later(() => {
			if (state.failOpen) {
				request.error = domError('UnknownError', 'the database could not be opened');
				state.log.push(`open-error:${entry.name}`);
				if (request.onerror) request.onerror({ target: request });
				return;
			}
			if (wanted < entry.version) {
				request.error = domError('VersionError', `version ${wanted} is older than the stored ${entry.version}`);
				state.log.push(`open-version-error:${entry.name}`);
				if (request.onerror) request.onerror({ target: request });
				return;
			}
			const upgrading = wanted > entry.version;
			if (upgrading) {
				entry.connections.forEach(live => {
					if (live.onversionchange) live.onversionchange({ target: live, oldVersion: entry.version, newVersion: wanted });
				});
				if (state.blocked || entry.connections.size) {
					state.log.push(`open-blocked:${entry.name}`);
					if (request.onblocked) request.onblocked({ target: request });
					return;
				}
			}
			const connection = makeConnection(entry);
			request.result = connection;
			if (upgrading) {
				const oldVersion = entry.version;
				entry.version = wanted;
				connection.version = wanted;
				state.log.push(`upgrade:${entry.name}:${oldVersion}:${wanted}`);
				if (request.onupgradeneeded) request.onupgradeneeded({ target: request, oldVersion, newVersion: wanted });
			}
			entry.connections.add(connection);
			state.log.push(`open:${entry.name}:${entry.version}`);
			if (request.onsuccess) request.onsuccess({ target: request });
		});
		return request;
	}

	function deleteDatabase(name) {
		const entry = database(String(name));
		const request = makeRequest();
		later(() => {
			entry.connections.forEach(live => {
				if (live.onversionchange) live.onversionchange({ target: live, oldVersion: entry.version, newVersion: null });
			});
			if (entry.connections.size) {
				state.log.push(`delete-blocked:${entry.name}`);
				if (request.onblocked) request.onblocked({ target: request });
				return;
			}
			entry.stores.forEach(store => store.clear());
			entry.stores.clear();
			entry.version = 0;
			state.log.push(`delete:${entry.name}`);
			if (request.onsuccess) request.onsuccess({ target: request });
		});
		return request;
	}

	state.indexedDB = { open, deleteDatabase };
	// A helper handed only the window can still reach the contents.
	Object.defineProperty(state.indexedDB, 'memory', { value: state });
	return state;
}

function installIndexedDb(window, options = {}) {
	const state = createIndexedDb(options);
	window.indexedDB = state.indexedDB;
	return state;
}

module.exports = { createIndexedDb, installIndexedDb };
