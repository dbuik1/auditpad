/* why-test: data loss – Back up now marked the audit as backed up the moment
   the download was asked for, so a cancelled or refused download left a
   lasting "Backed up" and the close warning stayed quiet. Pins that the
   backup time moves only for a file write that finished, or once the
   auditor confirms a plain download arrived.
   Run: node tests/js/smoke_backup_confirmed.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', error && error.stack || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const { installIndexedDb } = require('./helpers/indexeddb-memory');
const { functionSource } = require('./helpers/source-text');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = [
	'workbench-copy.js', 'question-bank.js', 'workbench-profile.js', 'report-prose.js', 'workbench-utils.js',
	'workbench-question-pack.js', 'workbench-page-identity.js', 'workbench-evidence.js', 'workbench-audit-schema.js',
	'report-content-contract.js', 'report-readiness-contract.js', 'report-readiness.js', 'workbench-storage.js',
	'workbench-library.js', 'picker-markup.js', 'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else { console.error(`FAIL ${message}`); failures += 1; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const AUDIT = {
	projectDetails: { 'project-title': 'Backup smoke', automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {}, findings: [], elementLog: [], elementInventory: {}, preferences: {},
};
const OLD_EXPORT = '1000';

async function boot(picker) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', () => {});
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.URL.createObjectURL = () => 'blob:smoke';
	window.URL.revokeObjectURL = () => {};
	window.HTMLAnchorElement.prototype.click = function () { window.__downloads = (window.__downloads || []).concat(this.download); };
	window.localStorage.clear();
	window.localStorage.setItem('a11yAuditData', JSON.stringify(AUDIT));
	window.localStorage.setItem('a11yLastModified', String(Date.now()));
	window.localStorage.setItem('a11yLastExport', OLD_EXPORT);
	if (picker) window.showSaveFilePicker = picker;
	else delete window.showSaveFilePicker;
	installIndexedDb(window);
	sources.forEach(source => window.eval(source));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	await until(() => window.document.getElementById('project-title')?.value === AUDIT.projectDetails['project-title']);
	await wait(60);
	return window;
}

// A busy machine can take far longer than any fixed wait, so an outcome that
// should happen is waited for. The checks report one that never does.
async function until(happened, ms = 60000) {
	const started = Date.now();
	while (!happened() && Date.now() - started < ms) await wait(10);
}

// Back up now, as the auditor presses it. Returns what was announced as
// backed up, if anything.
async function backUp(window, finished) {
	const said = [];
	const live = window.document.querySelectorAll('[aria-live]');
	const observer = new window.MutationObserver(() => live.forEach(node => said.push(node.textContent)));
	live.forEach(node => observer.observe(node, { childList: true, characterData: true, subtree: true }));
	const button = window.document.getElementById('backup-now-btn');
	if (!button) throw new Error('no Back up now button');
	button.hidden = false;
	button.click();
	await until(finished);
	await wait(80);
	observer.disconnect();
	const backedUpWords = require(path.join(ROOT, 'app', 'workbench-copy.js')).saveStatus.backedUp('NAME').split('NAME')[0];
	return said.find(text => text.includes(backedUpWords.trim())) || '';
}

(async () => {
	// A picker the auditor cancels.
	{
		let asked = false;
		const window = await boot(async () => { asked = true; const error = new Error('The user aborted a request.'); error.name = 'AbortError'; throw error; });
		const done = await backUp(window, () => asked);
		check(asked, 'Back up now asks where to save');
		check(window.localStorage.getItem('a11yLastExport') === OLD_EXPORT, 'a cancelled save leaves the last backup time alone');
		check(!done, 'a cancelled save does not report a backup');
	}

	// A picker that writes the file.
	{
		const written = [];
		const window = await boot(async options => ({
			name: options && options.suggestedName,
			createWritable: async () => ({ write: async data => { written.push(String(data)); }, close: async () => { written.closed = true; } }),
		}));
		const done = await backUp(window, () => window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT);
		check(written.closed === true && written.length === 1 && written[0].includes('Backup smoke'), 'a chosen file receives the audit');
		check(window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT, 'a finished file write counts as a backup');
		check(!!done && /\.json/.test(done), `and is reported with its file name (${done})`);
	}

	// No picker: a plain download the page cannot see finish.
	{
		const window = await boot(null);
		const done = await backUp(window, () => window.document.querySelector('#session-message-region .session-message-action'));
		check((window.__downloads || []).length === 1, 'without a picker the file is downloaded');
		check(window.localStorage.getItem('a11yLastExport') === OLD_EXPORT, 'a download alone does not count as a backup');
		check(!done, 'and is not reported as backed up');
		const confirm = window.document.querySelector('#session-message-region .session-message-action');
		check(!!confirm, 'the auditor is offered a way to confirm the file arrived');
		if (confirm) confirm.click();
		await wait(20);
		check(window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT, 'confirming the download counts as a backup');
	}

	// A change made after the file was built is in no backup, however late the
	// auditor confirms the file or the write finishes.
	const editTitle = async (window, title) => {
		await wait(20);
		const field = window.document.getElementById('project-title');
		field.value = title;
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
		await wait(20);
	};
	const changeIsUnsaved = window => Number(window.localStorage.getItem('a11yLastModified')) > Number(window.localStorage.getItem('a11yLastExport'));
	{
		const window = await boot(null);
		// The clock stands still, as it does for two events in one millisecond.
		const now = window.Date.now();
		window.Date.now = () => now;
		await backUp(window, () => window.document.querySelector('#session-message-region .session-message-action'));
		await editTitle(window, 'Changed after the download');
		const confirm = window.document.querySelector('#session-message-region .session-message-action');
		if (confirm) confirm.click();
		await wait(20);
		check(!!confirm && window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT, 'confirming an earlier download records that backup');
		check(changeIsUnsaved(window), 'a change made before the confirmation still counts as not backed up');
	}
	{
		let window = null;
		window = await boot(async options => ({
			name: options && options.suggestedName,
			createWritable: async () => ({ write: async () => { await editTitle(window, 'Changed during the write'); }, close: async () => {} }),
		}));
		await backUp(window, () => window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT);
		check(window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT, 'a write that finishes records its backup');
		check(changeIsUnsaved(window), 'a change made during the write still counts as not backed up');
	}

	// Export JSON is a plain download whether or not the browser has a picker.
	for (const picker of [null, async () => { throw new Error('Export JSON asked where to save'); }]) {
		const window = await boot(picker);
		const beside = picker ? 'beside a picker' : 'without a picker';
		window.document.getElementById('export-json-btn').click();
		window.document.querySelector('.final-review-overlay [data-act="anyway"]').click();
		await wait(80);
		check((window.__downloads || []).length === 1, `Export JSON downloads the audit ${beside}`);
		check(window.localStorage.getItem('a11yLastExport') === OLD_EXPORT, `and does not count as a backup by itself ${beside}`);
		const confirm = window.document.querySelector('#session-message-region .session-message-action');
		check(!!confirm, `and offers a way to confirm the file arrived ${beside}`);
		if (confirm) confirm.click();
		await wait(20);
		check(window.localStorage.getItem('a11yLastExport') !== OLD_EXPORT, `and counts once confirmed ${beside}`);
	}

	// A copy of an audit kept beside the open one. The list needs Web Locks,
	// which jsdom lacks, so the download runs on its own here.
	{
		const entry = { key: 'library:one', value: { audit: '{}', lastExport: null } };
		const stored = new Map([[entry.key, entry.value]]);
		const downloads = [];
		let action = null;
		const context = vm.createContext({
			WorkbenchCopy: require(path.join(ROOT, 'app', 'workbench-copy.js')),
			WorkbenchStorage: require(path.join(ROOT, 'app', 'workbench-storage.js')),
			auditTabHeld: true,
			auditLibraryEntries: [entry],
			auditLibraryEntry: () => entry,
			auditWritesBlocked: () => false,
			shelvedAuditExport: async () => ({ document: {}, fileName: 'copy.json', missing: 0 }),
			downloadTextFile: name => { downloads.push(name); },
			showSessionMessage: (text, type, options) => { action = (options && options.action) || null; },
			idbGet: async key => stored.get(key),
			idbSet: async (key, value) => { stored.set(key, value); return true; },
		});
		vm.runInContext(['downloadAuditCopy', 'confirmDownloadArrived'].map(name => functionSource(name)).join('\n'), context);
		await context.downloadAuditCopy(entry.key);
		check(downloads.length === 1, 'a copy of another audit is downloaded');
		check(stored.get(entry.key).lastExport === null, 'and does not count as its backup by itself');
		check(!!action, 'and offers a way to confirm the file arrived');
		if (action) await action.run();
		check(Number(stored.get(entry.key).lastExport) > 0, 'and counts for that audit once confirmed');
	}

	if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
	console.log('\nAll backup confirmation checks passed');
	process.exit(0);
})();
