// What is typed into the audit while a Scanner import is storing its
// screenshots, and what the page allows while the import itself is saved.
//
// why-test: data loss – the import was prepared before its screenshots were
// stored, so an answer saved in between was replaced by the older copy.
//
// Run: node tests/js/smoke_scanner_import_live_edits.js   (requires jsdom)
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openFile } = require('./helpers/open-file.js');
const { watchAppModals } = require('./helpers/app-modals.js');
const { installIndexedDb } = require('./helpers/indexeddb-memory');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const Copy = require(path.join(ROOT, 'app', 'workbench-copy.js')).scannerImport;
const html = read('index.html');
const SOURCES = ['app/question-bank.js', 'app/workbench-profile.js', 'app/report-prose.js', 'app/workbench-utils.js', 'app/workbench-question-pack.js',
	'app/workbench-page-identity.js', 'app/workbench-evidence.js', 'app/workbench-storage.js', 'app/workbench-library.js', 'app/workbench-copy.js'];
const APP = ['app/report-content-contract.js', 'app/report-readiness-contract.js', 'app/report-readiness.js', 'app/picker-markup.js', 'app/script.js'].map(read).join('\n');

let failures = 0;
function check(condition, label, detail) {
	console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}${condition || detail === undefined ? '' : ` – ${JSON.stringify(detail)}`}`);
	if (!condition) failures += 1;
}
async function until(condition, limit = 15000) {
	const deadline = Date.now() + limit;
	while (!condition()) {
		if (Date.now() > deadline) return false;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	return true;
}

const seed = {
	projectDetails: { 'project-title': 'Before', automatedTools: [], browsers: ['chrome'] },
	samplePages: [{ id: 'existing', name: 'Existing page', url: 'https://example.test/existing' }],
	checklist: {}, findings: [], elementLog: [], elementInventory: {}, preferences: {},
};
const scannerExport = {
	format: 'accessibility-audit-scanner-export', version: 2, tool: 'Auditpad Scanner', exportedAt: '2026-12-01T10:00:00.000Z',
	contentAuthoring: false,
	samplePages: [{ id: 'new', name: 'New page', url: 'https://example.test/new' }],
	findings: [{
		id: 'finding', description: 'An image has no text alternative.', wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		pages: ['new'], image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
	}],
};

function boot() {
	const consoleChannel = new VirtualConsole();
	const { window } = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: consoleChannel, url: 'http://localhost/' });
	window.scrollIntoView = () => {};
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	const dialogs = watchAppModals(window, { confirmAnswer: true }).state.dialogs;
	window.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
	const idb = installIndexedDb(window);
	SOURCES.forEach(file => window.eval(read(file)));
	window.eval(APP);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { window, idb, dialogs };
}
const stored = idb => JSON.parse(idb.store('kv').get('a11yAuditData') || 'null');
const send = (window, route) => {
	if (route === 'file') openFile(window, JSON.stringify(scannerExport), { from: 'scanner', name: 'scanner.json' });
	else window.dispatchEvent(new window.MessageEvent('message', { source: window, data: { type: 'a11y-scanner-export', payload: scannerExport } }));
};
// Runs once, as the database is asked to do the named thing.
function when(idb, start, act) {
	const push = idb.log.push;
	idb.log.push = function (line) {
		const length = push.call(this, line);
		if (String(line).startsWith(start)) { idb.log.push = push; act(); }
		return length;
	};
}

(async () => {
	for (const route of ['file', 'send']) {
		const { window, idb } = boot();
		await until(() => window.document.getElementById('project-title') && stored(idb));
		let edited = false;
		when(idb, 'put:screenshots:', () => {
			edited = true;
			window.document.querySelector('input[name="people-can-add"][value="yes"]').click();
			const title = window.document.getElementById('project-title');
			title.value = 'Typed during the import';
			title.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		send(window, route);
		await until(() => stored(idb)?.findings.length === 1);
		const audit = stored(idb);
		const notice = window.sessionStorage.getItem('a11yAuditSessionMessage') || '';
		check(edited, `${route}: the audit was edited while the screenshot was being stored`);
		check(audit.projectDetails.peopleCanAdd === 'yes', `${route}: the answer given meanwhile stands`, audit.projectDetails.peopleCanAdd);
		check(audit.projectDetails['project-title'] === 'Typed during the import', `${route}: so does the title typed meanwhile`, audit.projectDetails['project-title']);
		check(notice.includes(Copy.answerDiffers('yes', 'no')), `${route}: the notice gives both answers`, notice);
		check(audit.findings.length === 1 && audit.samplePages.length === 2, `${route}: the finding and page arrive once`, [audit.findings.length, audit.samplePages.length]);
		check(audit.findings[0].images[0].startsWith('fettle-screenshot:'), `${route}: with the stored screenshot`);
		check(window.document.body.inert === true, `${route}: the page takes nothing more before it reloads with the import`);
		window.close();
	}

	const { window, idb, dialogs } = boot();
	await until(() => window.document.getElementById('project-title') && stored(idb));
	const title = window.document.getElementById('project-title');
	title.focus();
	let heldWhileSaving = null;
	when(idb, 'put:screenshots:', () => {
		idb.failWritesTo = 'kv';
		when(idb, 'error:put:kv:a11yAuditData', () => { heldWhileSaving = window.document.body.inert; });
	});
	send(window, 'send');
	await until(() => dialogs.some(text => text.includes(Copy.storageFailed)));
	idb.failWritesTo = '';
	check(heldWhileSaving === true, 'nothing can be typed while a save that may be put back is under way', heldWhileSaving);
	check(window.document.body.inert === false, 'and the page is open again once it is refused');
	check(stored(idb).findings.length === 0 && stored(idb).projectDetails['project-title'] === 'Before', 'a refused import leaves the audit as it was');
	window.close();

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('Scanner import live edit checks passed');
	process.exit(0);
})();
