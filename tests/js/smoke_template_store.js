// The organisation's Word template, kept in this browser.
//
// Pins workbench-template-store.js against the shared in-memory IndexedDB:
// a chosen template round-trips byte for byte in its own database, the
// mapping is saved alongside it, removal forgets it, nothing is written
// while persistence is suspended, oversized files are refused, and a
// browser without IndexedDB (or one that refuses it) resolves rather than
// rejects.
'use strict';

const assert = require('assert');
const path = require('path');
const { createIndexedDb } = require('./helpers/indexeddb-memory');

const Store = require(path.join(__dirname, '..', '..', 'app', 'workbench-template-store.js'));

async function main() {
	const idb = createIndexedDb({ name: Store.DB_NAME });
	let suspended = false;
	const store = Store.create({
		indexedDB: idb.indexedDB,
		suspended: () => suspended,
		now: () => new Date('2026-03-04T05:06:07Z'),
	});

	assert.strictEqual(await store.available(), true, 'an IndexedDB browser can keep a template');
	assert.strictEqual(await store.get(), null, 'nothing is stored before a template is chosen');

	const chosen = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
	assert.strictEqual(await store.put({ name: 'Our template.docx', bytes: chosen, mapping: null }), true);
	chosen[4] = 99;
	let record = await store.get();
	assert.ok(record, 'the template is stored');
	assert.strictEqual(record.name, 'Our template.docx');
	assert.deepStrictEqual(Array.from(record.bytes), [80, 75, 3, 4, 1, 2, 3], 'the stored bytes are a copy of the file as chosen');
	assert.strictEqual(record.size, 7);
	assert.strictEqual(record.savedAt, '2026-03-04T05:06:07.000Z');
	assert.strictEqual(record.mapping, null);
	assert.ok(idb.databases.has('fettleReportTemplate'), 'the template lives in a database of its own');
	assert.ok(!idb.databases.get('fettleReportTemplate').stores.get('templates').has('audit'), 'only the one template key is used');

	const mapping = { placement: { mode: 'end' }, fields: { client_name: 'organisation', report_date: '' } };
	assert.strictEqual(await store.setMapping(mapping), true, 'the mapping is saved alongside the template');
	record = await store.get();
	assert.deepStrictEqual(record.mapping, mapping);
	assert.strictEqual(record.name, 'Our template.docx', 'saving a mapping keeps the template');

	assert.strictEqual(await store.put({ name: 'Second.docx', bytes: new Uint8Array([1]) }), true);
	record = await store.get();
	assert.strictEqual(record.name, 'Second.docx', 'choosing another template replaces the first');
	assert.strictEqual(record.mapping, null);

	assert.strictEqual(await store.put({ name: 'Empty.docx', bytes: new Uint8Array(0) }), false, 'an empty file is refused');
	assert.strictEqual(await store.put({ name: 'Huge.docx', bytes: new Uint8Array(Store.MAX_BYTES + 1) }), false, 'an oversized file is refused');
	assert.strictEqual(await store.put({ bytes: new Uint8Array([1]) }), false, 'a record without a name is refused');
	assert.strictEqual((await store.get()).name, 'Second.docx', 'refused writes leave the stored template alone');

	suspended = true;
	assert.strictEqual(await store.put({ name: 'Practice.docx', bytes: new Uint8Array([2]) }), false, 'nothing is written while persistence is suspended');
	assert.strictEqual(await store.setMapping({ placement: null, fields: {} }), false);
	assert.strictEqual(await store.remove(), false);
	assert.strictEqual((await store.get()).name, 'Second.docx');
	suspended = false;

	assert.strictEqual(await store.remove(), true, 'removing forgets the template');
	assert.strictEqual(await store.get(), null);
	assert.strictEqual(await store.setMapping(mapping), false, 'there is no mapping without a template');

	idb.failWrites = true;
	assert.strictEqual(await store.put({ name: 'Quota.docx', bytes: new Uint8Array([3]) }), false, 'a refused write resolves to false');
	assert.strictEqual(await store.get(), null);
	idb.failWrites = false;

	const none = Store.create({ indexedDB: null });
	assert.strictEqual(await none.available(), false, 'a browser without IndexedDB has no stored template');
	assert.strictEqual(await none.get(), null);
	assert.strictEqual(await none.put({ name: 'x.docx', bytes: new Uint8Array([1]) }), false);
	assert.strictEqual(await none.remove(), false);

	const refusing = createIndexedDb({ name: Store.DB_NAME });
	refusing.failOpen = true;
	const privateWindow = Store.create({ indexedDB: refusing.indexedDB });
	assert.strictEqual(await privateWindow.available(), false, 'a refused open resolves rather than rejects');
	assert.strictEqual(await privateWindow.get(), null);

	const throwing = Store.create({ indexedDB: { open() { throw new Error('SecurityError'); } } });
	assert.strictEqual(await throwing.available(), false, 'an open that throws resolves rather than rejects');

	console.log('smoke_template_store: all checks passed');
}

main().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
