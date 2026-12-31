// why-test: data-loss – moving the stored audit from localStorage to IndexedDB must never drop the only copy.
/* Focused smoke for the audit record store in workbench-storage.js.
   Run: node tests/js/smoke_audit_record_store.js

   The store's database side is replaced here by a stand-in with the same two
   calls, so each failure can be made certain. This smoke proves:
   - an audit in localStorage moves to the database, and its localStorage
     copy is removed only after the database reads it back identical;
   - a write the database refuses, or reads back different, leaves the
     localStorage copy in place and the session on localStorage;
   - without a database every call reaches localStorage, throwing included;
   - differing copies stay separate even when they share an audit id;
   - once the marker says the database holds the audit, a database that
     cannot be read stops the session rather than handing it localStorage;
   - saves in one turn reach the database as one write of the last value,
     a refused write is reported, and a waiting caller hears where each key
     ended up. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const path = require('path');
const WorkbenchStorage = require(path.join(__dirname, '..', '..', 'app', 'workbench-storage.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

function memoryStorage(seed = {}) {
	const store = new Map(Object.entries(seed));
	return {
		store,
		quotaBytes: Infinity,
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem(key, value) {
			if (String(value).length > this.quotaBytes) {
				const error = new Error('quota');
				error.name = 'QuotaExceededError';
				throw error;
			}
			store.set(key, String(value));
		},
		removeItem: key => { store.delete(key); },
	};
}

// The database's two calls. `refuseReads` and `refuseWrites` reject every
// read or write; `refuseKey` rejects any write that carries that key;
// `corrupt` commits a write but reads it back changed.
function memoryDb(seed = {}) {
	const db = { records: new Map(Object.entries(seed)), writes: [], refuseReads: false, refuseWrites: false, refuseKey: '', corrupt: false };
	db.read = async keys => {
		if (db.refuseReads) throw new Error('unreadable');
		const found = {};
		keys.forEach(key => {
			if (!db.records.has(key)) return;
			found[key] = db.corrupt ? `${db.records.get(key)} ` : db.records.get(key);
		});
		return found;
	};
	db.write = async entries => {
		db.writes.push(Object.assign({}, entries));
		if (db.refuseWrites || Object.keys(entries).includes(db.refuseKey)) throw new Error('refused');
		Object.keys(entries).forEach(key => {
			if (entries[key] === null) db.records.delete(key);
			else db.records.set(key, entries[key]);
		});
	};
	return db;
}

const audit = (id, revision, title) => JSON.stringify({ auditId: id, revision, projectDetails: { 'project-title': title } });

async function main() {
	console.log('An audit in localStorage moves to the database');
	{
		const local = memoryStorage({ a11yAuditData: audit('a', 3, 'Kept'), a11yAuditData_backup: JSON.stringify({ at: 10, data: {} }) });
		const db = memoryDb();
		const records = WorkbenchStorage.createAuditRecords({ db, local });
		const opened = await records.open();
		check(opened.backend === 'indexeddb', 'the session uses the database');
		check(db.records.get('a11yAuditData') === audit('a', 3, 'Kept'), 'the database holds the audit unchanged');
		check(db.records.has('a11yAuditData_backup'), 'the database holds the backup');
		check(!local.store.has('a11yAuditData') && !local.store.has('a11yAuditData_backup'), 'the localStorage copies are gone');
		check(records.getItem('a11yAuditData') === audit('a', 3, 'Kept'), 'the audit reads back on this turn');
	}

	console.log('A move that is not verified removes nothing');
	for (const failure of ['refuseWrites', 'corrupt']) {
		const local = memoryStorage({ a11yAuditData: audit('a', 3, 'Kept') });
		const db = memoryDb();
		db[failure] = true;
		const records = WorkbenchStorage.createAuditRecords({ db, local });
		const opened = await records.open();
		check(opened.backend === 'localstorage' && !!opened.error, `${failure}: the session stays on localStorage and says why`);
		check(local.store.get('a11yAuditData') === audit('a', 3, 'Kept'), `${failure}: the localStorage copy is still there`);
		records.setItem('a11yAuditData', audit('a', 4, 'Later'));
		check(local.store.get('a11yAuditData') === audit('a', 4, 'Later'), `${failure}: later saves reach localStorage`);
	}

	console.log('Without a database the store is localStorage');
	{
		const local = memoryStorage({ a11yAuditData: audit('a', 1, 'Here') });
		const records = WorkbenchStorage.createAuditRecords({ db: null, local });
		check((await records.open()).backend === 'localstorage', 'the session uses localStorage');
		check(records.getItem('a11yAuditData') === audit('a', 1, 'Here'), 'the audit reads from localStorage');
		check(records.pending() === null, 'nothing is ever waiting to be written');
		local.quotaBytes = 5;
		let thrown = null;
		try { records.setItem('a11yAuditData', audit('a', 2, 'Too big')); } catch (e) { thrown = e; }
		check(thrown && thrown.name === 'QuotaExceededError', 'a refused write throws as localStorage does');
		check(local.store.get('a11yAuditData') === audit('a', 1, 'Here'), 'the refused write leaves the stored audit as it was');
	}

	console.log('Copies in both stores');
	{
		const local = memoryStorage({ a11yAuditData: audit('a', 5, 'Saved while the database was out') });
		const db = memoryDb({ a11yAuditData: audit('a', 4, 'Earlier') });
		const records = WorkbenchStorage.createAuditRecords({ db, local });
		await records.open();
		check(db.records.get('a11yAuditData') === audit('a', 4, 'Earlier'), 'a higher fallback revision cannot replace the database copy');
		check(local.store.get('a11yAuditData') === audit('a', 5, 'Saved while the database was out'), 'the fallback copy stays available for download');
	}
	{
		const local = memoryStorage({ a11yAuditData: audit('b', 9, 'Another audit') });
		const db = memoryDb({ a11yAuditData: audit('a', 2, 'This audit') });
		const records = WorkbenchStorage.createAuditRecords({ db, local });
		await records.open();
		check(records.getItem('a11yAuditData') === audit('a', 2, 'This audit'), 'a different audit in localStorage does not replace the database copy');
		check(local.store.get('a11yAuditData') === audit('b', 9, 'Another audit'), 'and is left where it is');
	}

	console.log('Once the database holds the audit, localStorage never stands in for it');
	{
		const local = memoryStorage({ a11yAuditData: audit('a', 1, 'Moved') });
		const records = WorkbenchStorage.createAuditRecords({ db: memoryDb(), local });
		await records.open();
		check(local.store.get(WorkbenchStorage.AUDIT_STORE_MARKER_KEY) === WorkbenchStorage.AUDIT_STORE_MARKER, 'a session on the database leaves the marker');
	}
	{
		const local = memoryStorage({ a11yAuditData: audit('a', 1, 'Before the move') });
		const db = memoryDb();
		db.refuseReads = true;
		const opened = await WorkbenchStorage.createAuditRecords({ db, local }).open();
		check(opened.backend === 'localstorage' && !opened.unreadable, 'without the marker, a database that cannot be read leaves the session on localStorage');
	}
	{
		const local = memoryStorage({
			[WorkbenchStorage.AUDIT_STORE_MARKER_KEY]: WorkbenchStorage.AUDIT_STORE_MARKER,
			a11yAuditData_backup: JSON.stringify({ at: 1, data: {} }),
		});
		const db = memoryDb({ a11yAuditData: audit('a', 7, 'In the database') });
		db.refuseReads = true;
		const records = WorkbenchStorage.createAuditRecords({ db, local });
		const opened = await records.open();
		check(opened.unreadable === true && !!opened.error, 'with the marker, a database that cannot be read is reported as unreadable');
		check(records.getItem('a11yAuditData') === null && records.getItem('a11yAuditData_backup') === null, 'and nothing is read from localStorage in its place');
		records.setItem('a11yAuditData', audit('b', 1, 'Empty'));
		records.removeItem('a11yAuditData_backup');
		check(!local.store.has('a11yAuditData') && local.store.has('a11yAuditData_backup') && db.writes.length === 0,
			'and a save reaches neither store');
	}
	{
		const local = memoryStorage({
			[WorkbenchStorage.AUDIT_STORE_MARKER_KEY]: WorkbenchStorage.AUDIT_STORE_MARKER,
			a11yAuditData: audit('a', 8, 'Later, in localStorage'),
		});
		const db = memoryDb({ a11yAuditData: audit('a', 7, 'In the database') });
		db.refuseWrites = true;
		const records = WorkbenchStorage.createAuditRecords({ db, local });
		const opened = await records.open();
		check(opened.backend === 'indexeddb' && !!opened.error, 'with the marker, a move that fails keeps the session on the database and says why');
		check(records.getItem('a11yAuditData') === audit('a', 7, 'In the database'), 'and reads the copy the database holds');
		check(local.store.get('a11yAuditData') === audit('a', 8, 'Later, in localStorage'), 'and leaves the localStorage copy where it is');
	}

	console.log('Saves reach the database in the background');
	{
		const db = memoryDb();
		const heard = [];
		const records = WorkbenchStorage.createAuditRecords({ db, local: memoryStorage(), onWrite: result => heard.push(result) });
		await records.open();
		records.setItem('a11yAuditData', audit('a', 1, 'First'));
		records.setItem('a11yAuditData', audit('a', 2, 'Second'));
		records.setItem('a11yAuditData', audit('a', 3, 'Third'));
		check(records.getItem('a11yAuditData') === audit('a', 3, 'Third'), 'a read on the same turn sees the last save');
		check(records.isPending('a11yAuditData') && !records.isPending('a11yAuditData_backup'),
			'only the audit is waiting to finish');
		const result = await records.pending();
		check(result.ok && db.records.get('a11yAuditData') === audit('a', 3, 'Third'), 'the database ends with the last save');
		check(db.writes.length === 2, `the first save writes at once and the other two as one (${db.writes.length} writes)`);
		check(records.pending() === null, 'nothing is waiting once the writes have landed');
		check(!records.isPending('a11yAuditData'), 'the audit is up to date once the final write lands');
		db.refuseWrites = true;
		records.setItem('a11yAuditData', audit('a', 4, 'Refused'));
		const refused = await records.pending();
		check(!refused.ok && heard.length && !heard[heard.length - 1].ok && heard[heard.length - 1].keys.includes('a11yAuditData'),
			'a refused write is reported with the key it held');
		check(db.records.get('a11yAuditData') === audit('a', 3, 'Third') && records.getItem('a11yAuditData') === audit('a', 3, 'Third'),
			'the refused write leaves the last stored audit in place, and reads return to it');
		// An import or a reload waits on pending() and acts on where the audit
		// ended up, not on how the first of several writes went.
		records.setItem('a11yAuditData', audit('a', 5, 'Refused'));
		db.refuseWrites = false;
		records.setItem('a11yAuditData_backup', JSON.stringify({ at: 1, data: {} }));
		const partly = await records.pending();
		check(!partly.ok && db.records.has('a11yAuditData_backup'),
			'an audit refused before a backup is stored is still reported as refused');
		db.refuseWrites = true;
		records.setItem('a11yAuditData', audit('a', 5, 'Refused'));
		db.refuseWrites = false;
		records.setItem('a11yAuditData', audit('a', 6, 'Stored'));
		const recovered = await records.pending();
		check(recovered.ok && db.records.get('a11yAuditData') === audit('a', 6, 'Stored'),
			'a key refused once and stored by the next write is reported as stored');
		// The rolling backup is the largest write and the likeliest to be
		// refused, and an import waits only on the audit that went beside it.
		db.refuseKey = 'a11yAuditData_backup';
		records.setItem('a11yAuditData_backup', JSON.stringify({ at: 2, data: {} }));
		records.setItem('a11yAuditData', audit('a', 7, 'Beside a refused backup'));
		const auditSettled = records.settled('a11yAuditData');
		const backupSettled = records.settled('a11yAuditData_backup');
		check((await auditSettled) === true && db.records.get('a11yAuditData') === audit('a', 7, 'Beside a refused backup'),
			'an audit stored beside a refused backup is reported as stored');
		check((await backupSettled) === false, 'the refused backup is reported as refused');
		check((await records.settled('a11yAuditData')) === true, 'a key with no write waiting is where it was left');
	}

	if (failures) {
		console.error(`\n${failures} audit record store check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll audit record store checks passed.');
	process.exit(0);
}

main().catch(error => { console.error((error && error.stack) || error); process.exit(2); });
