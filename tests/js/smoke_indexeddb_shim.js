// Focused smoke for the shared in-memory IndexedDB used by the storage smokes,
// and for the substrate it has to support.
//
// Run: node tests/js/smoke_indexeddb_shim.js
//
// Acceptance gate under test:
//   "A screenshot's bytes are committed before any stored audit can name them,
//    and a refused write leaves the audit exactly as it was."
//
// jsdom has no indexedDB, so every claim about the evidence store is tested
// against this stand-in. A stand-in that completed a transaction before its
// writes landed, or kept a half-written store after a refusal, would make the
// product's guarantees look proven while they were not - so the ordering and
// the rollback are asserted here, first, and the substrate is then driven over
// them the way the product will drive it.
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const { createIndexedDb, installIndexedDb } = require('./helpers/indexeddb-memory');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function finished(request) {
	return new Promise(resolve => {
		request.onsuccess = () => resolve('success');
		request.onerror = () => resolve('error');
		request.onblocked = () => resolve('blocked');
	});
}

// The opener from the design, transcribed so the shim is exercised by the shape
// of call the product will make. script.js owns the real copy; this one exists
// to prove the stand-in supports it.
function openAuditDb(indexedDB) {
	return new Promise(resolve => {
		if (typeof indexedDB === 'undefined' || !indexedDB) { resolve(null); return; }
		let open;
		try { open = indexedDB.open('a11yAudit', 2); } catch (e) { resolve(null); return; }
		open.onupgradeneeded = () => {
			const db = open.result;
			if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
			if (!db.objectStoreNames.contains('screenshots')) db.createObjectStore('screenshots');
		};
		open.onerror = () => resolve(null);
		open.onblocked = () => resolve(null);
		open.onsuccess = () => {
			const db = open.result;
			db.onversionchange = () => { try { db.close(); } catch (e) { /* already closed */ } };
			resolve(db);
		};
	});
}

const newScreenshotId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// Retention from the design: one transaction, and the reference registered in
// its oncomplete and nowhere else.
async function retainScreenshots(db, refs, blobs, dataUrls, hooks = {}) {
	const wanted = Array.from(new Set((dataUrls || [])
		.filter(url => typeof url === 'string' && url.startsWith('data:image/') && !refs.has(url))));
	if (!wanted.length) return 0;
	if (!db) return wanted.length;
	const staged = wanted.map(dataUrl => ({ dataUrl, id: newScreenshotId(), at: Date.now() }));
	const landed = await new Promise(resolve => {
		let tx;
		try { tx = db.transaction('screenshots', 'readwrite'); } catch (e) { resolve(false); return; }
		const store = tx.objectStore('screenshots');
		try {
			staged.forEach(item => {
				const request = store.put(
					{ dataUrl: item.dataUrl, at: item.at, bytes: WorkbenchStorage.byteLength(item.dataUrl) },
					item.id);
				if (hooks.onPutSuccess) request.onsuccess = () => hooks.onPutSuccess(item);
			});
		} catch (e) { resolve(false); return; }
		tx.oncomplete = () => resolve(true);
		tx.onerror = () => resolve(false);
		tx.onabort = () => resolve(false);
	});
	if (!landed) return wanted.length;
	staged.forEach(item => {
		refs.set(item.dataUrl, WorkbenchStorage.screenshotRef(item.id));
		blobs.set(item.id, item.dataUrl);
	});
	return 0;
}

function readScreenshotBlobs(db, ids) {
	return new Promise(resolve => {
		const found = new Map();
		let tx;
		try { tx = db.transaction('screenshots', 'readonly'); } catch (e) { resolve(found); return; }
		const store = tx.objectStore('screenshots');
		Array.from(ids).forEach(id => {
			const request = store.get(id);
			request.onsuccess = () => { if (request.result) found.set(id, request.result); };
		});
		tx.oncomplete = () => resolve(found);
		tx.onerror = () => resolve(found);
		tx.onabort = () => resolve(found);
	});
}

(async () => {
	// -----------------------------------------------------------------------
	// Opening and upgrading
	// -----------------------------------------------------------------------

	const idb = createIndexedDb();
	check('a fresh database starts at version 0 with no stores', idb.version === 0 && idb.stores.size === 0);

	const first = await openAuditDb(idb.indexedDB);
	check('the version 2 open creates both stores and hands back a connection',
		!!first && first.objectStoreNames.contains('kv') && first.objectStoreNames.contains('screenshots'),
		JSON.stringify(idb.log));
	check('the upgrade ran once, before the open succeeded',
		idb.log.indexOf('upgrade:a11yAudit:0:2') === 0 && idb.log.indexOf('open:a11yAudit:2') === 1,
		JSON.stringify(idb.log));
	check('the stored version is now 2', idb.version === 2);

	idb.log.length = 0;
	const second = await openAuditDb(idb.indexedDB);
	check('reopening at the same version does not upgrade again',
		!!second && !idb.log.some(entry => entry.startsWith('upgrade:')), JSON.stringify(idb.log));
	check('the conditional createObjectStore is what keeps the second open quiet',
		(() => { try { second.createObjectStore('kv'); return false; } catch (e) { return e.name === 'ConstraintError'; } })());
	second.close();

	// -----------------------------------------------------------------------
	// Every way the store can be unusable resolves to inline mode
	// -----------------------------------------------------------------------

	idb.failOpen = true;
	check('a refused open resolves to no store rather than an error', (await openAuditDb(idb.indexedDB)) === null);
	idb.failOpen = false;

	const blockedIdb = createIndexedDb();
	blockedIdb.blocked = true;
	check('an upgrade that never gets its turn resolves to no store',
		(await openAuditDb(blockedIdb.indexedDB)) === null && blockedIdb.log.includes('open-blocked:a11yAudit'));

	// An older build opening a migrated database: stated in the design, so the
	// stand-in has to reproduce it rather than quietly succeed.
	const downgrade = idb.indexedDB.open('a11yAudit', 1);
	check('opening at an older version fails with a version error',
		(await finished(downgrade)) === 'error' && downgrade.error.name === 'VersionError',
		downgrade.error && downgrade.error.name);

	check('no store at all resolves to no store', (await openAuditDb(undefined)) === null);

	// -----------------------------------------------------------------------
	// A second tab holding the old version
	// -----------------------------------------------------------------------

	// The first tab is opened without the design's stand-down handler, which is
	// what an older build's connection looks like to a newer one.
	const twoTab = createIndexedDb();
	const openA = twoTab.indexedDB.open('a11yAudit', 2);
	openA.onupgradeneeded = () => { openA.result.createObjectStore('kv'); };
	await finished(openA);
	const tabA = openA.result;
	check('the first tab has a connection', !!tabA && twoTab.version === 2);

	const stubborn = twoTab.indexedDB.open('a11yAudit', 3);
	stubborn.onupgradeneeded = () => {};
	const stubbornOutcome = await finished(stubborn);
	check('a connection that ignores the request to close blocks the upgrade',
		stubbornOutcome === 'blocked' && twoTab.version === 2, `${stubbornOutcome} at version ${twoTab.version}`);

	let versionChanges = 0;
	tabA.onversionchange = () => { versionChanges += 1; tabA.close(); };
	const polite = twoTab.indexedDB.open('a11yAudit', 3);
	polite.onupgradeneeded = () => {};
	const politeOutcome = await finished(polite);
	check('a connection that stands down lets the upgrade through',
		politeOutcome === 'success' && versionChanges === 1 && twoTab.version === 3,
		`${politeOutcome}, ${versionChanges} version changes`);
	polite.result.close();

	// -----------------------------------------------------------------------
	// Ordering: oncomplete lands once, after every result
	// -----------------------------------------------------------------------

	const ordered = createIndexedDb();
	const orderedDb = await openAuditDb(ordered.indexedDB);
	const seen = [];
	let resultsAtComplete = null;
	const results = [];
	await new Promise(resolve => {
		const tx = orderedDb.transaction('screenshots', 'readwrite');
		const store = tx.objectStore('screenshots');
		['one', 'two', 'three'].forEach(key => {
			const request = store.put({ dataUrl: `data:image/png;base64,${key}` }, key);
			request.onsuccess = () => { seen.push(key); results.push(request.result); };
		});
		tx.oncomplete = () => { resultsAtComplete = results.slice(); seen.push('complete'); resolve(); };
	});
	check('operations run in the order they were queued, and complete comes last',
		JSON.stringify(seen) === JSON.stringify(['one', 'two', 'three', 'complete']), JSON.stringify(seen));
	check('every request result is set before the transaction completes',
		JSON.stringify(resultsAtComplete) === JSON.stringify(['one', 'two', 'three']), JSON.stringify(resultsAtComplete));
	check('the writes are in the store once it completed', ordered.store('screenshots').size === 3);
	check('the transaction completed exactly once',
		ordered.log.filter(entry => entry === 'complete').length === 1, JSON.stringify(ordered.log));

	// A transaction is finished when its queue drains; a later operation on it
	// is a programming error rather than a silent write.
	let inactive = null;
	const finishedTx = orderedDb.transaction('screenshots', 'readwrite');
	const finishedStore = finishedTx.objectStore('screenshots');
	finishedStore.put({ dataUrl: 'data:image/png;base64,x' }, 'late');
	await settle();
	await settle();
	try { finishedStore.put({ dataUrl: 'data:image/png;base64,y' }, 'later'); } catch (error) { inactive = error; }
	check('an operation queued after the transaction finished is refused',
		!!inactive && inactive.name === 'TransactionInactiveError', inactive && inactive.name);

	// -----------------------------------------------------------------------
	// Atomicity: every write in a transaction, or none of them
	// -----------------------------------------------------------------------

	const atomic = createIndexedDb();
	const atomicDb = await openAuditDb(atomic.indexedDB);
	atomic.store('screenshots').set('already-here', { dataUrl: 'data:image/png;base64,kept' });
	const atomicEvents = [];
	await new Promise(resolve => {
		const tx = atomicDb.transaction('screenshots', 'readwrite');
		const store = tx.objectStore('screenshots');
		const good = store.put({ dataUrl: 'data:image/png;base64,first' }, 'first');
		// The refusal arrives between two writes of one batch, which is the case
		// that tells a rollback from a half-written store.
		good.onsuccess = () => { atomic.failWrites = true; };
		store.put({ dataUrl: 'data:image/png;base64,second' }, 'second');
		store.put({ dataUrl: 'data:image/png;base64,third' }, 'third');
		tx.oncomplete = () => { atomicEvents.push('complete'); resolve(); };
		tx.onerror = () => { atomicEvents.push('error'); };
		tx.onabort = () => { atomicEvents.push('abort'); resolve(); };
	});
	atomic.failWrites = false;
	check('a refused write reports an error and an abort, never a completion',
		JSON.stringify(atomicEvents) === JSON.stringify(['error', 'abort']), JSON.stringify(atomicEvents));
	check('the write that had already landed is rolled back with the rest',
		!atomic.store('screenshots').has('first') && !atomic.store('screenshots').has('second'),
		Array.from(atomic.store('screenshots').keys()).join(', '));
	check('the queue behind the refusal never ran',
		!atomic.log.some(entry => entry === 'put:screenshots:third'), JSON.stringify(atomic.log));
	check('what the store held before the transaction is still there',
		atomic.store('screenshots').get('already-here').dataUrl === 'data:image/png;base64,kept');

	// An explicit abort is not an error, and rolls back the same way.
	const abortEvents = [];
	await new Promise(resolve => {
		const tx = atomicDb.transaction('screenshots', 'readwrite');
		const store = tx.objectStore('screenshots');
		store.put({ dataUrl: 'data:image/png;base64,doomed' }, 'doomed');
		tx.onerror = () => abortEvents.push('error');
		tx.onabort = () => { abortEvents.push('abort'); resolve(); };
		tx.abort();
	});
	check('an explicit abort reports only itself and keeps nothing',
		JSON.stringify(abortEvents) === JSON.stringify(['abort']) && !atomic.store('screenshots').has('doomed'),
		JSON.stringify(abortEvents));

	// -----------------------------------------------------------------------
	// The refusals a caller has to guard where it calls
	// -----------------------------------------------------------------------

	atomic.throwOnPut = true;
	let threw = null;
	const throwingTx = atomicDb.transaction('screenshots', 'readwrite');
	try { throwingTx.objectStore('screenshots').put({ dataUrl: 'data:image/png;base64,no' }, 'no'); } catch (error) { threw = error; }
	atomic.throwOnPut = false;
	check('a write can also be refused where it is called', !!threw && threw.name === 'QuotaExceededError', threw && threw.name);

	let readOnly = null;
	try {
		atomicDb.transaction('screenshots', 'readonly').objectStore('screenshots').put({}, 'nope');
	} catch (error) { readOnly = error; }
	check('a read-only transaction refuses to write', !!readOnly && readOnly.name === 'ReadOnlyError', readOnly && readOnly.name);

	let missingStore = null;
	try { atomicDb.transaction('nowhere', 'readonly'); } catch (error) { missingStore = error; }
	check('a transaction over a store that does not exist is refused',
		!!missingStore && missingStore.name === 'NotFoundError', missingStore && missingStore.name);

	atomicDb.close();
	let closedError = null;
	try { atomicDb.transaction('screenshots', 'readwrite'); } catch (error) { closedError = error; }
	check('a closed connection cannot start a transaction',
		!!closedError && closedError.name === 'InvalidStateError', closedError && closedError.name);

	// -----------------------------------------------------------------------
	// The reads the substrate makes, and the by-reference divergence
	// -----------------------------------------------------------------------

	const reads = createIndexedDb();
	const readsDb = await openAuditDb(reads.indexedDB);
	// The autosave handle is a live object with methods; storing it by
	// reference rather than cloning it is what lets a smoke stand one in.
	const handle = { name: 'audit-autosave.json', queryPermission: async () => 'granted' };
	await new Promise(resolve => {
		const tx = readsDb.transaction('kv', 'readwrite');
		tx.objectStore('kv').put(handle, 'autosaveHandle');
		tx.oncomplete = resolve;
	});
	check('a stored value keeps its identity and its methods',
		reads.store('kv').get('autosaveHandle') === handle
		&& typeof reads.store('kv').get('autosaveHandle').queryPermission === 'function');

	await new Promise(resolve => {
		const tx = readsDb.transaction('screenshots', 'readwrite');
		const store = tx.objectStore('screenshots');
		store.put({ dataUrl: 'data:image/png;base64,a' }, 'ida');
		store.put({ dataUrl: 'data:image/png;base64,b' }, 'idb');
		tx.oncomplete = resolve;
	});
	const readBack = await new Promise(resolve => {
		const tx = readsDb.transaction('screenshots', 'readonly');
		const store = tx.objectStore('screenshots');
		const one = store.get('ida');
		const absent = store.get('missing');
		const keys = store.getAllKeys();
		const all = store.getAll();
		tx.oncomplete = () => resolve({ one: one.result, absent: absent.result, keys: keys.result, all: all.result });
	});
	check('get, getAll and getAllKeys answer what the store holds',
		readBack.one.dataUrl === 'data:image/png;base64,a'
		&& readBack.absent === undefined
		&& JSON.stringify(readBack.keys) === JSON.stringify(['ida', 'idb'])
		&& readBack.all.length === 2,
		JSON.stringify(readBack.keys));

	await new Promise(resolve => {
		const tx = readsDb.transaction('screenshots', 'readwrite');
		tx.objectStore('screenshots').delete('ida');
		tx.oncomplete = resolve;
	});
	check('delete removes one record and leaves the rest',
		!reads.store('screenshots').has('ida') && reads.store('screenshots').has('idb'));
	await new Promise(resolve => {
		const tx = readsDb.transaction('screenshots', 'readwrite');
		tx.objectStore('screenshots').clear();
		tx.oncomplete = resolve;
	});
	check('clear empties the store, which is what Clear all data needs', reads.store('screenshots').size === 0);

	// Without the stand-down handler the opener installs, a live connection
	// holds the database open against a delete.
	readsDb.onversionchange = null;
	const blockedDelete = reads.indexedDB.deleteDatabase('a11yAudit');
	check('a live connection blocks the database being deleted',
		(await finished(blockedDelete)) === 'blocked');
	readsDb.onversionchange = () => readsDb.close();
	const doneDelete = reads.indexedDB.deleteDatabase('a11yAudit');
	check('deleting the database empties it and resets its version',
		(await finished(doneDelete)) === 'success' && reads.stores.size === 0 && reads.version === 0);

	// -----------------------------------------------------------------------
	// The substrate over the store: a reference is never written before its
	// blob is committed
	// -----------------------------------------------------------------------

	const SHOT_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
	const SHOT_B = 'data:image/jpeg;base64,ZmV0dGxlIHNjcmVlbnNob3Q=';
	const auditData = {
		projectDetails: { 'project-title': 'Substrate smoke' },
		findings: [{ id: 1, description: 'The hero image has no text alternative.', image: SHOT_A, images: [SHOT_B] }],
		checklist: { 'q-p1-alt': { answer: 'no', image: SHOT_A } },
		preferences: {},
	};
	const auditJson = JSON.stringify(auditData);

	const live = createIndexedDb();
	const liveDb = await openAuditDb(live.indexedDB);
	const screenshotRefs = new Map();
	const screenshotBlobs = new Map();
	const shellsDuringWrite = [];
	const wanted = Array.from(WorkbenchStorage.collectScreenshotDataUrls(auditData));
	const refused = await retainScreenshots(liveDb, screenshotRefs, screenshotBlobs, wanted, {
		onPutSuccess: () => {
			shellsDuringWrite.push(WorkbenchStorage.externaliseScreenshots(auditData, url => screenshotRefs.get(url)));
		},
	});
	check('retention stores every screenshot the audit holds', refused === 0 && live.store('screenshots').size === 2);
	check('no reference exists while the writes are still in flight',
		shellsDuringWrite.length === 2 && shellsDuringWrite.every(shell => shell === auditData),
		`${shellsDuringWrite.length} snapshots taken`);
	check('a stored record carries the data URL, its size and when it was written',
		Array.from(live.store('screenshots').values()).every(record => record.dataUrl.startsWith('data:image/')
			&& record.bytes === WorkbenchStorage.byteLength(record.dataUrl)
			&& typeof record.at === 'number'));

	const usedIds = new Set();
	const stored = WorkbenchStorage.externaliseScreenshots(auditData, url => screenshotRefs.get(url), usedIds);
	const storedJson = JSON.stringify(stored);
	check('once the blobs are committed the stored audit names them instead',
		!storedJson.includes('data:image/')
		&& WorkbenchStorage.collectScreenshotRefs(stored).size === 2
		&& usedIds.size === 2,
		storedJson);
	check('the audit in memory still holds its screenshots', JSON.stringify(auditData) === auditJson);

	// The load path: read the blobs the stored audit names, then hydrate.
	const hydrationDb = await openAuditDb(live.indexedDB);
	const found = await readScreenshotBlobs(hydrationDb, WorkbenchStorage.collectScreenshotRefs(stored));
	const rehydrated = new Map();
	found.forEach((record, id) => rehydrated.set(id, record.dataUrl));
	const report = { missing: 0 };
	const hydrated = WorkbenchStorage.inlineScreenshots(stored, id => rehydrated.get(id), report);
	check('a reload reads the blobs back and rebuilds the audit byte for byte',
		JSON.stringify(hydrated) === auditJson && report.missing === 0,
		JSON.stringify(hydrated).slice(0, 200));

	// A retention that is refused registers nothing, so the audit is stored the
	// way a browser with no evidence store stores it.
	const refusedIdb = createIndexedDb();
	const refusedDb = await openAuditDb(refusedIdb.indexedDB);
	refusedIdb.failWrites = true;
	const refusedRefs = new Map();
	const refusedCount = await retainScreenshots(refusedDb, refusedRefs, new Map(), wanted);
	check('a refused retention reports every screenshot it could not store',
		refusedCount === 2 && refusedRefs.size === 0 && refusedIdb.store('screenshots').size === 0);
	const inlineShell = WorkbenchStorage.externaliseScreenshots(auditData, url => refusedRefs.get(url));
	check('the audit is then stored inline, exactly as it was before the store existed',
		inlineShell === auditData && JSON.stringify(inlineShell) === auditJson);

	refusedIdb.failWrites = false;
	const recovered = await retainScreenshots(refusedDb, refusedRefs, new Map(), wanted);
	check('the next retention after a refusal moves the screenshots out',
		recovered === 0 && refusedRefs.size === 2 && refusedIdb.store('screenshots').size === 2);

	// -----------------------------------------------------------------------
	// Installing into a window, the way a jsdom smoke will
	// -----------------------------------------------------------------------

	const fakeWindow = {};
	const installed = installIndexedDb(fakeWindow, { name: 'a11yAudit' });
	installed.store('kv').set('autosaveHandle', handle);
	check('installing puts the store on the window and keeps what was seeded',
		typeof fakeWindow.indexedDB.open === 'function'
		&& installed.stores.get('kv').get('autosaveHandle') === handle);
	// Version 1 with only kv is the database this product already has in the
	// field: the upgrade must add the screenshots store and disturb nothing.
	installed.version = 1;
	const seededDb = await openAuditDb(fakeWindow.indexedDB);
	check('the version 1 database gains the screenshots store and keeps its handle',
		!!seededDb
		&& installed.version === 2
		&& installed.store('kv').get('autosaveHandle') === handle
		&& seededDb.objectStoreNames.contains('screenshots')
		&& installed.store('screenshots').size === 0,
		JSON.stringify(installed.log));

	console.log(failures ? `\nFAILED (${failures})` : '\nIndexedDB stand-in checks passed');
	process.exit(failures ? 1 : 0);
})();
