// why-test: data loss – damage in one store must leave both copies accessible.
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const { installIndexedDb } = require('./helpers/indexeddb-memory');

async function checkCopy(damagedDatabase) {
	const key = 'a11yAuditData';
	const good = JSON.stringify({ auditId: 'sample', revision: 4, storageFormatVersion: 1,
		projectDetails: { 'project-title': 'Readable' }, checklist: {}, findings: [] });
	const damaged = damagedDatabase ? '{' : '{"findings":[{"recommendation":123}]}';
	let db;
	const tab = bootWorkbench({ beforeScripts(win) {
		db = installIndexedDb(win);
		db.store('kv').set(key, damagedDatabase ? damaged : good);
		win.localStorage.setItem('a11yAuditStore', 'indexeddb');
		win.localStorage.setItem(key, damagedDatabase ? good : damaged);
	}, dispatchReady: false });
	const { window, document } = tab;
	for (let i = 0; i < 100 && !document.querySelector('#session-message-region .session-message'); i++) {
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	assert.ok(!document.querySelector('[data-download="audit"]'), 'damage does not block startup');
	await whenWorkbenchBooted(window);
	assert.equal(document.getElementById('project-title').value, 'Readable');
	let file;
	window.Blob = Blob;
	window.URL.createObjectURL = blob => { file = blob; return 'blob:smoke'; };
	window.HTMLAnchorElement.prototype.click = () => {};
	document.querySelector('[data-message-key="damaged-audit"] .session-message-action').click();
	assert.equal(await file.text(), damaged);
	assert.equal(db.store('kv').get(key), damagedDatabase ? damaged : good);
	assert.equal(window.localStorage.getItem(key), damagedDatabase ? good : damaged);
	tab.close();
}

checkCopy(false).then(() => checkCopy(true)).then(() => process.exit(0))
	.catch(error => { console.error(error); process.exit(1); });
