/* Focused smoke for the stored audit's format stamp.
   Run: node tests/js/smoke_storage_format.js

   The audit in browser storage carries a format version, so a later build can
   tell what wrote it. This smoke proves:
   - the module stamps and reads purely and
     reports one written by a later build;
   - the rolling backup is stamped too, and recovers through the same read;
   - the stamp stays out of the in-memory audit, so an export never carries
     it;
   - every audit carries an id made once and kept through save, load, export
     and import, a revision that rises by one with each save, and the time of
     its last save; an audit stored without an id is given one and keeps it,
     and Clear all data starts an audit with a new id. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const path = require('path');
const { bootWorkbench, section } = require('./helpers/boot-workbench');
const { openFile } = require('./helpers/open-file');
const { VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const KEY = WorkbenchStorage.STORED_AUDIT_FORMAT_KEY;
const VERSION = WorkbenchStorage.STORED_AUDIT_FORMAT_VERSION;

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const AUDIT = {
	projectDetails: { 'project-title': 'Stored format smoke', automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

// The rolling backup runs every 30 seconds. It is held off unless a check
// asks for it, and then it runs at once, so a check reads it without waiting.
function boot(seed, options = {}) {
	const warnings = [];
	const extras = { warnings };
	// An import and Clear all data end in a reload, which jsdom does not perform;
	// the next boot reads what storage held at that point instead.
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (!/navigation to another Document/i.test(String(err && err.message))) console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const booted = bootWorkbench({
		virtualConsole,
		beforeScripts(window) {
			seed(window.localStorage);
			const realWarn = window.console.warn.bind(window.console);
			window.console.warn = (...args) => { warnings.push(args.map(String).join(' ')); if (process.env.SMOKE_VERBOSE) realWarn(...args); };
			const realSetInterval = window.setInterval.bind(window);
			window.setInterval = (fn, ms) => {
				if (ms < 30000) return realSetInterval(fn, ms);
				if (options.backupNow) extras.backupNow = fn;
				return realSetInterval(() => {}, 1e9);
			};
		},
	});
	return Object.assign(booted, extras);
}

function type(tab, value) {
	const field = tab.document.getElementById('s-summary-text');
	field.value = value;
	field.dispatchEvent(new tab.window.Event('input', { bubbles: true }));
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Everything the page left in browser storage, to seed the next load with, as
// a reload of the same browser would find it.
function storedEntries(tab) {
	const storage = tab.window.localStorage;
	const entries = {};
	for (let index = 0; index < storage.length; index++) {
		const key = storage.key(index);
		entries[key] = storage.getItem(key);
	}
	return entries;
}

function seedWith(entries) {
	return storage => Object.keys(entries).forEach(key => storage.setItem(key, entries[key]));
}

function storedAudit(tab) {
	return JSON.parse(tab.window.localStorage.getItem('a11yAuditData') || 'null');
}

// The export is built from the in-memory audit, so the file the download is
// made from shows what the audit in memory holds.
async function exportDocument(tab) {
	let exported = null;
	const RealBlob = tab.window.Blob;
	tab.window.Blob = class extends RealBlob {
		constructor(parts, options) {
			super(parts, options);
			try { exported = JSON.parse(parts.map(String).join('')); } catch (e) { /* not the export */ }
		}
	};
	tab.window.URL.createObjectURL = () => 'blob:smoke';
	tab.window.URL.revokeObjectURL = () => {};
	const nativeClick = tab.window.HTMLElement.prototype.click;
	tab.window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};
	tab.document.getElementById('export-json-btn').click();
	const anyway = tab.document.querySelector('.final-review-overlay [data-act="anyway"]');
	if (anyway) anyway.click();
	for (let i = 0; i < 200 && !exported; i += 1) await wait(10);
	tab.window.HTMLElement.prototype.click = nativeClick;
	tab.window.Blob = RealBlob;
	return exported;
}

async function importFile(tab, text) {
	await openFile(tab.window, text, { name: 'audit.json' });
	for (let i = 0; i < 200; i += 1) {
		const stored = storedAudit(tab);
		if (stored && stored.projectDetails && stored.projectDetails['project-title'] === JSON.parse(text).projectDetails['project-title']) return;
		await wait(10);
	}
}

(async () => {
	console.log('Module');
	await section(async () => {
		const audit = JSON.parse(JSON.stringify(AUDIT));
		const stamped = WorkbenchStorage.stampStoredAudit(audit);
		check(Number.isInteger(VERSION) && VERSION >= 1, 'the current stored format is a positive whole number');
		check(stamped[KEY] === VERSION && !(KEY in audit), 'stamping returns a stamped copy and leaves the audit untouched');
		const read = WorkbenchStorage.readStoredAudit(stamped);
		check(!(KEY in read.data) && read.version === VERSION && !read.newer, 'reading a stamped audit removes the stamp and names its version');
		check(KEY in stamped, 'reading leaves the stored copy untouched');
		check(JSON.stringify(read.data) === JSON.stringify(audit), 'the round trip returns the audit it was given');
		const later = WorkbenchStorage.readStoredAudit(Object.assign({}, audit, { [KEY]: VERSION + 5 }));
		check(later.newer && later.version === VERSION + 5 && !(KEY in later.data), 'an audit from a later build is reported as newer');
		check(WorkbenchStorage.readStoredAudit(null).data === null && WorkbenchStorage.stampStoredAudit(null) === null,
			'a value that is not an audit passes through');
		check(WorkbenchStorage.readStoredAudit(Object.assign({}, audit, { [KEY]: 'x' })).version === 0, 'a malformed stamp reads as unstamped');
	});

	console.log('A stamped audit and its backup');
	await section(async () => {
		const stampedJson = JSON.stringify(WorkbenchStorage.stampStoredAudit(AUDIT));
		const tab = boot(storage => storage.setItem('a11yAuditData', stampedJson), { backupNow: true });
		await wait(20);
		check(tab.document.getElementById('project-title').value === 'Stored format smoke', 'a stamped audit loads');
		type(tab, 'Saved twice.');
		await wait(450);
		const raw = tab.window.localStorage.getItem('a11yAuditData');
		check((raw.match(new RegExp(`"${KEY}"`, 'g')) || []).length === 1, 'a re-save carries exactly one stamp');
		check(typeof tab.backupNow === 'function', 'the rolling backup is scheduled');
		if (tab.backupNow) tab.backupNow();
		const backup = JSON.parse(tab.window.localStorage.getItem('a11yAuditData_backup') || 'null');
		check(!!backup && backup.data && backup.data[KEY] === VERSION
			&& backup.data.checklist['s-summary-text'].details === 'Saved twice.', 'the rolling backup is stamped too');
		tab.close();
	});

	for (const raw of ['{not json', 'null', '', '{"projectDetails":{},"findings":[{"description":4}]}']) {
		await section(async () => {
			const tab = boot(storage => {
				storage.setItem('a11yAuditData', raw);
				if (raw === '{not json') storage.setItem('a11yAuditData_backup', JSON.stringify({ data: AUDIT }));
			});
			tab.window.Blob = Blob;
			let download;
			tab.window.URL.createObjectURL = blob => { download = blob; return 'blob:smoke'; };
			tab.window.HTMLAnchorElement.prototype.click = () => {};
			const region = tab.document.getElementById('session-message-region');
			region.querySelector('[data-download="audit"]')?.click();
			check(region.textContent.includes(tab.window.WorkbenchCopy.startup.auditDamaged)
				&& download && await download.text() === raw, 'the notice offers the exact damaged record');
			if (raw === '{not json') {
				region.querySelector('[data-download="backup"]')?.click();
				check(download && await download.text() === JSON.stringify(AUDIT), 'the backup is available separately');
			}
			if (tab.document.getElementById('s-summary-text')) type(tab, 'Replacement');
			tab.window.dispatchEvent(new tab.window.Event('pagehide'));
			check(tab.window.localStorage.getItem('a11yAuditData') === raw, 'an edit cannot replace damaged data');
			tab.close();
		});
	}

	console.log('Recovery from the backup');
	await section(async () => {
		const backup = JSON.stringify({ at: Date.now(), data: WorkbenchStorage.stampStoredAudit(AUDIT) });
		const tab = boot(storage => {
			storage.setItem('a11yAuditData_backup', backup);
		});
		await wait(20);
		check(tab.document.getElementById('project-title').value === 'Stored format smoke', 'a stamped backup recovers the audit');
		type(tab, 'Recovered.');
		await wait(450);
		const stored = JSON.parse(tab.window.localStorage.getItem('a11yAuditData'));
		check(stored[KEY] === VERSION && stored.checklist['s-summary-text'].details === 'Recovered.', 'the recovered audit saves stamped');
		tab.close();
	});

	console.log('An audit from a later build');
	await section(async () => {
		const tab = boot(storage => storage.setItem('a11yAuditData', JSON.stringify(Object.assign({}, AUDIT, { [KEY]: VERSION + 1 }))));
		await wait(20);
		check(tab.document.getElementById('project-title').value === 'Stored format smoke', 'an audit a later build stored still opens');
		check(tab.warnings.some(line => line.includes(String(VERSION + 1))), 'the console notes the newer format');
		tab.close();
	});

	console.log('The stamp stays out of the audit in memory');
	await section(async () => {
		// The export is built from the in-memory audit, so the file the download
		// is made from shows what the audit in memory holds.
		let exported = null;
		const tab = boot(storage => {
			storage.setItem('a11yAuditData', JSON.stringify(WorkbenchStorage.stampStoredAudit(AUDIT)));
		});
		const RealBlob = tab.window.Blob;
		tab.window.Blob = class extends RealBlob {
			constructor(parts, options) {
				super(parts, options);
				try { exported = JSON.parse(parts.map(String).join('')); } catch (e) { /* not the export */ }
			}
		};
		tab.window.URL.createObjectURL = () => 'blob:smoke';
		tab.window.URL.revokeObjectURL = () => {};
		const nativeClick = tab.window.HTMLElement.prototype.click;
		tab.window.HTMLElement.prototype.click = function () {
			if (this.tagName === 'A' && this.hasAttribute('download')) return;
			return nativeClick.call(this);
		};
		await wait(20);
		tab.document.getElementById('export-json-btn').click();
		const anyway = tab.document.querySelector('.final-review-overlay [data-act="anyway"]');
		check(!!anyway, 'the export review opens');
		if (anyway) anyway.click();
		for (let i = 0; i < 200 && !exported; i += 1) await wait(10);
		check(!!exported, 'the audit exports');
		check(!!exported && !JSON.stringify(exported).includes(`"${KEY}"`), 'the exported file carries no storage stamp');
		tab.close();
	});

	console.log('Audit identity in the module');
	await section(async () => {
		const first = WorkbenchStorage.newAuditId();
		const second = WorkbenchStorage.newAuditId();
		check(UUID_V4.test(first) && UUID_V4.test(second) && first !== second, 'a new audit id is a version 4 UUID, and two are different');
		// A page opened from a file has getRandomValues but no randomUUID.
		const bytesOnly = { getRandomValues: array => require('crypto').webcrypto.getRandomValues(array) };
		const third = WorkbenchStorage.newAuditId(bytesOnly);
		const fourth = WorkbenchStorage.newAuditId(bytesOnly);
		check(UUID_V4.test(third) && UUID_V4.test(fourth) && third !== fourth, 'without randomUUID the id is built from random bytes and is still version 4');
		check(WorkbenchStorage.newAuditId({ getRandomValues: array => array.fill(0xff) }) === 'ffffffff-ffff-4fff-bfff-ffffffffffff',
			'the version and variant bits are set over the random bytes');

		const now = new Date('2026-11-10T10:00:00Z');
		const audit = JSON.parse(JSON.stringify(AUDIT));
		const given = WorkbenchStorage.auditIdentity(audit, { now });
		check(given.assigned && UUID_V4.test(given.identity.auditId) && given.identity.revision === 1
			&& given.identity.updatedAt === '2026-11-10T10:00:00.000Z' && !('auditId' in audit),
			'an audit without an id is given one, revision 1 and a save time, and the argument is untouched');
		const own = Object.assign({}, AUDIT, { auditId: 'kept-id', revision: 7, updatedAt: '2026-01-02T03:04:05.000Z' });
		const read = WorkbenchStorage.auditIdentity(own, { now });
		check(!read.assigned && read.identity.auditId === 'kept-id' && read.identity.revision === 7
			&& read.identity.updatedAt === '2026-01-02T03:04:05.000Z', 'an audit that has an id keeps its id, revision and save time');
		const saved = WorkbenchStorage.savedIdentity(own, { now });
		check(saved.auditId === 'kept-id' && saved.revision === 8 && saved.updatedAt === '2026-11-10T10:00:00.000Z',
			'a save keeps the id, counts one revision and stamps its time');
		const kept = WorkbenchStorage.savedIdentity(own, { now, keepRevision: true });
		check(kept.auditId === 'kept-id' && kept.revision === 7 && kept.updatedAt === '2026-01-02T03:04:05.000Z',
			'a save that keeps the revision stores the audit as it stands');
		const retest = WorkbenchStorage.retestIdentity(own, { now });
		check(UUID_V4.test(retest.identity.auditId) && retest.identity.auditId !== 'kept-id' && retest.identity.revision === 1
			&& retest.baseAuditId === 'kept-id', 'a retest takes a new id and revision 1, and names the audit it came from');
		check(!('baseAuditId' in WorkbenchStorage.retestIdentity(AUDIT, { now })), 'a retest of an audit without an id names no base id');
	});

	console.log('A new audit');
	let firstId = '';
	let afterReload = null;
	await section(async () => {
		const tab = boot(() => {});
		await wait(20);
		check(tab.window.localStorage.getItem('a11yAuditData') === null, 'opening a new audit stores nothing until it changes');
		type(tab, 'First change.');
		await wait(450);
		const once = storedAudit(tab);
		firstId = once && once.auditId;
		check(!!once && UUID_V4.test(once.auditId), 'the first save stores a version 4 id');
		check(!!once && once.revision === 2, 'a new audit is revision 1, and its first save stores revision 2');
		check(!!once && typeof once.updatedAt === 'string' && new Date(once.updatedAt).toISOString() === once.updatedAt,
			'the save stores its time in ISO 8601 UTC');
		type(tab, 'Second change.');
		await wait(450);
		const twice = storedAudit(tab);
		check(!!twice && twice.auditId === firstId && twice.revision === 3, 'the next save keeps the id and counts one more revision');
		afterReload = storedEntries(tab);
		tab.close();
	});
	await section(async () => {
		const tab = boot(seedWith(afterReload));
		await wait(20);
		type(tab, 'After a reload.');
		await wait(450);
		const stored = storedAudit(tab);
		check(!!stored && stored.auditId === firstId && stored.revision === 4, 'after a reload the audit keeps its id and its revision count');
		tab.close();
	});

	console.log('An audit stored before audits had ids');
	await section(async () => {
		const tab = boot(storage => storage.setItem('a11yAuditData', JSON.stringify(AUDIT)));
		await wait(20);
		const stored = storedAudit(tab);
		check(!!stored && UUID_V4.test(stored.auditId) && stored.revision === 1,
			'loading gives it an id and stores it without counting a revision');
		check(tab.window.localStorage.getItem('a11yLastModified') === null, 'storing the id does not mark the audit as changed');
		const entries = storedEntries(tab);
		tab.close();
		const again = boot(seedWith(entries));
		await wait(20);
		check(storedAudit(again).auditId === stored.auditId, 'the next load reads the same id');
		again.close();
	});

	console.log('Export and import');
	await section(async () => {
		const own = Object.assign({}, AUDIT, { auditId: 'c6f1a3d2-9b8e-4f7a-a5c4-3e2d1b0a9f8e', revision: 5, updatedAt: '2026-11-09T16:30:00.000Z' });
		const tab = boot(storage => storage.setItem('a11yAuditData', JSON.stringify(own)));
		await wait(20);
		const exported = await exportDocument(tab);
		tab.close();
		check(!!exported && exported.auditId === own.auditId && exported.revision === 5 && exported.updatedAt === own.updatedAt,
			'the export carries the id, the revision and the save time');
		const fresh = boot(() => {});
		await wait(20);
		await importFile(fresh, JSON.stringify(exported));
		const stored = storedAudit(fresh);
		check(!!stored && stored.auditId === own.auditId && stored.revision === 5 && stored.updatedAt === own.updatedAt,
			'importing the file keeps its id, revision and save time');
		fresh.close();

		const legacyFile = JSON.parse(JSON.stringify(exported));
		delete legacyFile.auditId;
		delete legacyFile.revision;
		delete legacyFile.updatedAt;
		legacyFile.projectDetails['project-title'] = 'Exported before ids';
		const older = boot(() => {});
		await wait(20);
		await importFile(older, JSON.stringify(legacyFile));
		const given = storedAudit(older);
		check(!!given && UUID_V4.test(given.auditId) && given.revision === 1, 'a file without an id is given one as it is imported, and it is stored');
		older.close();
	});

	console.log('Clear all data');
	await section(async () => {
		const own = Object.assign({}, AUDIT, { auditId: '0d9c8b7a-6f5e-4d3c-b2a1-0f9e8d7c6b5a', revision: 3 });
		const tab = boot(storage => storage.setItem('a11yAuditData', JSON.stringify(own)));
		await wait(20);
		tab.document.getElementById('clear-all-btn').click();
		const confirm = tab.document.querySelector('.app-confirm-overlay [data-act="confirm"]');
		check(!!confirm, 'Clear all data asks for confirmation');
		if (confirm) confirm.click();
		for (let i = 0; i < 200 && tab.window.localStorage.getItem('a11yAuditData') !== null; i += 1) await wait(10);
		const entries = storedEntries(tab);
		tab.close();
		const cleared = boot(seedWith(entries));
		await wait(20);
		type(cleared, 'A new audit.');
		await wait(450);
		const stored = storedAudit(cleared);
		check(!!stored && UUID_V4.test(stored.auditId) && stored.auditId !== own.auditId && stored.revision === 2,
			'the audit after Clear all data has a new id and starts its revisions again');
		cleared.close();
	});

	if (failures) {
		console.error(`\n${failures} stored-format check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll stored-format checks passed.');
	process.exit(0);
})();
