// why-test: data loss – a closed database connection must not discard later edits.
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const { installIndexedDb } = require('./helpers/indexeddb-memory');
const { openFile } = require('./helpers/open-file');

async function main() {
	let db;
	const tab = bootWorkbench({ beforeScripts(win) {
		db = installIndexedDb(win);
		db.store('kv').set('a11yAuditData', JSON.stringify({ auditId: 'sample', projectDetails: {}, checklist: {} }));
	} });
	const { window, document } = tab;
	await whenWorkbenchBooted(window);
	const current = () => [...db.databases.get('a11yAudit').connections][0];
	const stored = () => JSON.parse(db.store('kv').get('a11yAuditData')).projectDetails['project-title'];
	const edit = async text => {
		const field = document.getElementById('project-title');
		field.value = text;
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
		window.dispatchEvent(new window.Event('pagehide'));
		for (let i = 0; i < 100 && stored() !== text && !(db.failOpen && db.log.includes('open-error:a11yAudit')); i++) {
			await new Promise(resolve => setTimeout(resolve, 20));
		}
	};
	current().close();
	await edit('First edit');
	assert.equal(stored(), 'First edit');
	const connection = current();
	connection.close();
	connection.onclose();
	await edit('Second edit');
	assert.equal(stored(), 'Second edit');
	current().close();
	db.failWritesTo = 'kv:a11yAuditData';
	await edit('Over quota');
	assert.equal(stored(), 'Second edit');
	assert.ok(document.getElementById('save-status').getAttribute('aria-label').includes(window.WorkbenchCopy.saveStatus.storageFull),
		'a refused write after reconnecting reports the storage limit');
	db.failWritesTo = '';
	current().close();
	db.failOpen = true;
	await edit('Uncommitted edit');
	assert.equal(db.log.filter(line => line === 'open-error:a11yAudit').length, 1);
	assert.equal(stored(), 'Second edit');
	const message = window.WorkbenchCopy.saveStatus.connectionLost;
	assert.ok(message && document.getElementById('session-message-region').textContent.includes(message));
	assert.ok(document.getElementById('save-status').getAttribute('aria-label').includes(message));
	assert.equal(await openFile(window, JSON.stringify({ projectDetails: {}, checklist: {} }), { name: 'example.json' }), '');
	for (let i = 0; i < 100 && !document.querySelector('.app-notice-overlay'); i++) {
		document.querySelector('.app-confirm-overlay [data-act="confirm"]')?.click();
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	assert.ok(document.querySelector('.app-notice-overlay')?.textContent.includes(message));
	document.querySelector('.app-notice-overlay [data-act="close"]').click();
	db.failOpen = false;
	await edit('Reconnected');
	assert.equal(stored(), 'Reconnected');
	assert.ok(!document.getElementById('session-message-region').textContent.includes(message));
	tab.close();
	await waitingTabKeepsStoredAudit();
}

// A tab still waiting for the audit's lock holds an older copy than the one
// another tab has since saved, so a lost connection must not write it back.
async function waitingTabKeepsStoredAudit() {
	const audit = title => JSON.stringify({ auditId: 'sample', projectDetails: { 'project-title': title }, checklist: {} });
	let db;
	let asked = false;
	const tab = bootWorkbench({ beforeScripts(win) {
		db = installIndexedDb(win);
		db.store('kv').set('a11yAuditData', audit('Older copy'));
		Object.defineProperty(win.navigator, 'locks', { configurable: true, value: {
			request() {
				asked = true;
				return new Promise(() => {});
			},
		} });
	} });
	const until = async (ready, what) => {
		for (let i = 0; i < 200 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 20));
		assert.ok(ready(), what);
	};
	await until(() => asked, 'the tab asks for the lock');
	db.store('kv').set('a11yAuditData', audit('Saved in another tab'));
	const connections = () => [...db.databases.get('a11yAudit').connections];
	const connection = connections()[0];
	connection.close();
	connection.onclose();
	await until(() => connections().some(open => open !== connection), 'the tab reconnects');
	await new Promise(resolve => setTimeout(resolve, 500));
	assert.equal(JSON.parse(db.store('kv').get('a11yAuditData')).projectDetails['project-title'], 'Saved in another tab');
	tab.close();
}

main().then(() => { console.log('Audit connection recovery passed'); process.exit(0); })
	.catch(error => { console.error(error); process.exit(1); });
