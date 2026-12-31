// why-test: data-loss – switching between audits kept in this browser must never drop the only copy of one.
/* Focused smoke for workbench-library.js.
   Run: node tests/js/smoke_audit_library.js

   The page's storage calls are replaced by an in-memory host, so each step
   can be made to fail. This smoke proves:
   - a switch shelves the open audit, writes the chosen one into the open
     keys and only then deletes its record, and stops this tab's writes
     before it reads anything;
   - a failure at any step leaves every audit in storage at least once, and
     lets the tab write again; an open that refuses takes back the copy it
     had just shelved;
   - a tab that may not write, or whose last save has not landed, changes
     nothing, and a tab that loses the audit before the delete leaves the
     chosen record in place;
   - shelved keys are random slots, never the audit's id, so two audits that
     share an id are both kept; an audit goes back to the slot it was opened
     from, never to the chosen audit's slot, and an audit from a file takes a
     fresh one;
   - an audit that was never stored is not shelved;
   - the list leaves out the copy in the open audit's own slot, lists other
     records of its id, and puts the latest change first;
   - search matches every word across title, site, organisation and
     department, ignoring case, accents and extra space;
   - the screenshot sweep's reachable set holds every shelved reference,
     and nothing is reachable when a shelved record cannot be read;
   - bringing audits back from a folder adds what is not kept here, puts a
     later or different save beside the copy here instead of over it, and
     counts a sync client's extra copies of one audit once. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const path = require('path');
const WorkbenchLibrary = require(path.join(__dirname, '..', '..', 'app', 'workbench-library.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const REF = id => `fettle-screenshot:1:${id}`;

function auditString(id, title, updatedAt, screenshot) {
	return JSON.stringify({
		auditId: id,
		revision: 3,
		updatedAt,
		projectDetails: { 'project-title': title, 'project-url': 'https://example.org/' },
		checklist: screenshot ? { q1: { image: REF(screenshot) } } : {},
	});
}

// A browser's storage as the switch sees it: the open keys, the shelved
// records and a log of every call in order. `fail` names a step that
// refuses; `throws` names one that throws.
function memoryHost(open, shelved = {}) {
	const host = {
		open: Object.assign({ audit: null, guided: null, lastModified: null, lastExport: null, autosaveHandle: null }, open),
		records: new Map(Object.entries(shelved)),
		log: [],
		blocked: false,
		reloaded: false,
		fail: new Set(),
		throws: new Set(),
		writable: true,
		settled: true,
		keys: 0,
	};
	const step = (name, work) => async (...args) => {
		host.log.push(name);
		if (host.throws.has(name)) throw new Error(`${name} threw`);
		if (host.fail.has(name)) return false;
		return work(...args);
	};
	Object.assign(host, {
		mayWrite: () => { host.log.push('mayWrite'); return host.writable; },
		settle: step('settle', () => host.settled),
		blockWrites: () => { host.log.push('blockWrites'); host.blocked = true; },
		allowWrites: () => { host.log.push('allowWrites'); host.blocked = false; },
		readOpen: step('readOpen', () => Object.assign({}, host.open, { progress: { done: 2, total: 10 } })),
		deleted: [],
		writeRecord: step('writeRecord', (key, record) => {
			if (!host.blocked) throw new Error('a shelved record was written while the tab could still save');
			host.records.set(key, JSON.parse(JSON.stringify(Object.assign({}, record, { autosaveHandle: null }))));
			return true;
		}),
		openRecord: step('openRecord', (record, open, key) => {
			host.open = record
				? { audit: record.audit, guided: record.guided, lastModified: record.lastModified, lastExport: record.lastExport, autosaveHandle: record.autosaveHandle, slot: key || null }
				: { audit: null, guided: null, lastModified: null, lastExport: null, autosaveHandle: null, slot: null };
			return true;
		}),
		deleteRecord: step('deleteRecord', key => { host.deleted.push(key); return host.records.delete(key); }),
		reload: () => { host.log.push('reload'); host.reloaded = true; },
		newKey: () => `library:slot${++host.keys}`,
	});
	return host;
}

// Every audit id held anywhere in the host's storage, with how many copies.
function copies(host) {
	const held = new Map();
	const add = audit => {
		if (!audit) return;
		const id = JSON.parse(audit).auditId;
		held.set(id, (held.get(id) || 0) + 1);
	};
	add(host.open.audit);
	host.records.forEach(record => add(record.audit));
	return held;
}

const A = auditString('audit-a', 'Customer portal', '2026-11-20T10:00:00.000Z', 'shota');
const B = auditString('audit-b', 'Booking app', '2026-10-12T10:00:00.000Z', 'shotb');
const recordB = { summary: { title: 'Booking app' }, refs: ['shotb'], audit: B, guided: '{"stepIndex":4}', lastModified: '5', lastExport: '4', autosaveHandle: null };

(async () => {
	console.log('A switch runs in an order that never loses an audit');
	{
		const host = memoryHost({ audit: A, guided: '{"stepIndex":1}', lastModified: '9', lastExport: '8' }, { 'library:b': recordB });
		const result = await WorkbenchLibrary.switchAudit(host, { key: 'library:b', record: recordB });
		check(result.ok, 'the switch reports success');
		check(JSON.stringify(host.log) === JSON.stringify(['mayWrite', 'settle', 'blockWrites', 'readOpen', 'writeRecord', 'openRecord', 'mayWrite', 'deleteRecord', 'reload']),
			`writes stop before the read, the open audit is shelved before the chosen one is opened, and the chosen record goes last, once the tab is seen still to hold the audit (${host.log.join(', ')})`);
		check(host.open.slot === 'library:b', 'the open audit remembers the slot it came from');
		check(host.open.audit === B && host.open.guided === '{"stepIndex":4}' && host.open.lastExport === '4', 'the chosen audit and its step position are in the open keys');
		check(!host.records.has('library:b'), 'the chosen audit\'s record is gone once it is open');
		const shelvedA = Array.from(host.records.values()).find(record => record.audit === A);
		check(!!shelvedA, 'the audit that was open is shelved byte for byte');
		check(shelvedA && shelvedA.guided === '{"stepIndex":1}' && shelvedA.lastModified === '9' && shelvedA.lastExport === '8', 'its step position and timestamps travel with it');
		check(shelvedA && shelvedA.summary.title === 'Customer portal' && shelvedA.summary.sectionsDone === 2 && shelvedA.summary.sectionsTotal === 10,
			'its summary names it and counts its sections');
		check(host.blocked && host.reloaded, 'writes stay stopped through the reload');
	}

	console.log('A failure at any step leaves every audit stored at least once');
	for (const failing of ['readOpen', 'writeRecord', 'openRecord', 'deleteRecord']) {
		for (const mode of ['fail', 'throws']) {
			if (failing === 'deleteRecord' && mode === 'fail') continue;
			const host = memoryHost({ audit: A }, { 'library:b': recordB });
			host[mode].add(failing);
			const result = await WorkbenchLibrary.switchAudit(host, { key: 'library:b', record: recordB });
			const held = copies(host);
			check(held.get('audit-a') >= 1 && held.get('audit-b') >= 1, `${failing} that ${mode === 'fail' ? 'refuses' : 'throws'} keeps both audits (${JSON.stringify(Array.from(held))})`);
			if (failing === 'deleteRecord') {
				check(result.ok && host.reloaded, 'a delete that fails still opens the chosen audit, leaving a duplicate');
			} else {
				check(!result.ok && !host.reloaded && !host.blocked, `${failing} failing stops the switch and lets the tab save again`);
				if (failing === 'openRecord' && mode === 'fail') {
					check(host.deleted.length === 1 && host.deleted[0] !== 'library:b' && host.records.size === 1,
						'an open that refuses takes back only the copy it had just shelved');
				} else {
					check(!host.log.includes('deleteRecord'), `${failing} failing deletes nothing`);
				}
			}
		}
	}
	{
		const host = memoryHost({ audit: A }, { 'library:b': recordB });
		let checks = 0;
		host.mayWrite = () => { host.log.push('mayWrite'); checks += 1; return checks === 1; };
		const result = await WorkbenchLibrary.switchAudit(host, { key: 'library:b', record: recordB });
		const held = copies(host);
		check(result.ok && host.records.has('library:b') && held.get('audit-a') >= 1,
			'a tab that loses the audit before the delete leaves the chosen record in place');
	}

	console.log('A tab that may not switch changes nothing');
	{
		const host = memoryHost({ audit: A }, { 'library:b': recordB });
		host.writable = false;
		const result = await WorkbenchLibrary.switchAudit(host, { key: 'library:b', record: recordB });
		check(!result.ok && result.reason === 'refused' && host.log.join() === 'mayWrite', 'a tab without the audit refuses before writing anything');
		const unsettled = memoryHost({ audit: A }, { 'library:b': recordB });
		unsettled.settled = false;
		const second = await WorkbenchLibrary.switchAudit(unsettled, { key: 'library:b', record: recordB });
		check(!second.ok && second.reason === 'unsaved' && !unsettled.log.includes('writeRecord') && !unsettled.blocked,
			'a save that has not landed stops the switch before anything is shelved');
		const unreadable = memoryHost({ audit: A }, { 'library:b': { audit: '{not json' } });
		const third = await WorkbenchLibrary.switchAudit(unreadable, { key: 'library:b', record: { audit: '{not json' } });
		check(!third.ok && third.reason === 'unreadable' && unreadable.log.length === 0 && unreadable.records.has('library:b'),
			'a shelved record that cannot be read is neither opened nor deleted');
	}

	console.log('New audit');
	{
		const host = memoryHost({ audit: A, guided: '{"stepIndex":1}' });
		const result = await WorkbenchLibrary.switchAudit(host, null);
		check(result.ok && host.open.audit === null && host.reloaded, 'the open keys are cleared and the page reloads');
		check(Array.from(host.records.values()).some(record => record.audit === A), 'the audit that was open is shelved');
		const empty = memoryHost({ audit: null });
		const second = await WorkbenchLibrary.switchAudit(empty, null);
		check(second.ok && empty.records.size === 0 && !empty.log.includes('writeRecord'), 'an audit that was never stored is not shelved');
		check(WorkbenchLibrary.shelvedRecord({ audit: null }, { done: 0, total: 10 }) === null, 'there is no shelved record of an unstored audit');
	}

	console.log('Shelved keys are slots, never audit ids');
	{
		const first = WorkbenchLibrary.newSlotKey();
		const second = WorkbenchLibrary.newSlotKey();
		check(WorkbenchLibrary.isSlotKey(first) && first !== second, 'each shelved key is new');
		const twin = auditString('audit-a', 'Customer portal (imported again)', '2026-11-21T10:00:00.000Z');
		const host = memoryHost({ audit: twin }, { 'library:a': { audit: A } });
		await WorkbenchLibrary.switchAudit(Object.assign(host, { newKey: undefined }), null);
		const keys = Array.from(host.records.keys());
		check(keys.length === 2 && keys.every(key => !key.includes('audit-a')), 'two audits with one id are both kept, under keys that do not name it');

		// The open audit came from library:a and a failed delete left its old
		// copy there: shelving it again replaces that copy.
		const back = memoryHost({ audit: twin, slot: 'library:a' }, { 'library:a': { audit: A }, 'library:b': recordB });
		await WorkbenchLibrary.switchAudit(back, { key: 'library:b', record: recordB });
		check(back.records.size === 1 && back.records.get('library:a').audit === twin, 'an audit goes back to the slot it was opened from');

		// Opening that old copy: the open audit must not be shelved over it.
		const own = memoryHost({ audit: twin, slot: 'library:a' }, { 'library:a': { audit: A } });
		await WorkbenchLibrary.switchAudit(own, { key: 'library:a', record: { audit: A } });
		check(own.open.audit === A && Array.from(own.records.values()).some(record => record.audit === twin),
			'opening the record in the open audit\'s own slot shelves the open audit somewhere else');

		// An audit from a file has no slot, even when its id is already shelved.
		const file = memoryHost({ audit: B, slot: 'library:x' }, { 'library:a': { audit: A } });
		const result = await WorkbenchLibrary.switchAudit(file, { record: { audit: twin } });
		check(result.ok && file.open.audit === twin && file.open.slot === null && file.deleted.length === 0
			&& file.records.get('library:a').audit === A && file.records.get('library:x').audit === B,
			'an audit from a file opens beside the shelved one of its id, deletes nothing and has no slot');
	}

	console.log('The list');
	{
		const entries = [
			{ key: 'library:1', value: { audit: auditString('audit-b', 'Booking app', '2026-10-12T10:00:00.000Z') } },
			{ key: 'library:2', value: { audit: auditString('audit-c', 'Council website', '2026-11-03T10:00:00.000Z') } },
			{ key: 'library:3', value: { audit: auditString('audit-a', 'Customer portal', '2026-11-20T10:00:00.000Z') } },
			{ key: 'autosaveHandle', value: { audit: A } },
		];
		const listed = WorkbenchLibrary.listEntries(entries, 'library:3');
		check(JSON.stringify(listed.map(entry => entry.key)) === JSON.stringify(['library:2', 'library:1']),
			'the copy in the open audit\'s own slot and keys outside the library are left out, latest change first');
		const imported = WorkbenchLibrary.listEntries(entries, null).map(entry => entry.key);
		check(imported.includes('library:3') && imported.length === 3,
			'an open audit from a file lists every shelved record, one of its own id included');
	}

	console.log('Search');
	{
		const summary = { title: 'Café  booking', site: 'https://shop.example.org/', organisation: 'Northfield Council', department: 'Digital team' };
		const cases = [
			['', true, 'an empty search matches every audit'],
			['   ', true, 'a search of spaces matches every audit'],
			['cafe', true, 'accents are ignored'],
			['CAFÉ', true, 'case is ignored'],
			['café booking', true, 'a run of spaces in the title still matches'],
			['booking northfield', true, 'every word may come from a different field'],
			['shop.example', true, 'the site matches'],
			['digital', true, 'the department matches'],
			['booking parking', false, 'every word has to match'],
			['cafébooking', false, 'words are not joined across a space'],
		];
		cases.forEach(([query, expected, name]) => {
			check(WorkbenchLibrary.matchesSearch(summary, query) === expected, `${name} (${JSON.stringify(query)})`);
		});
	}

	console.log('The screenshot sweep keeps every shelved screenshot');
	{
		const entries = [
			{ key: 'library:1', value: { audit: B, refs: ['shotb'] } },
			{ key: 'library:2', value: { audit: auditString('audit-c', 'Council website', '2026-11-03T10:00:00.000Z', 'shotc'), refs: [] } },
		];
		const reachable = WorkbenchLibrary.reachableRefs(entries, new Set(['shota']));
		check(reachable && ['shota', 'shotb', 'shotc'].every(id => reachable.has(id)), 'references named by a shelved audit stay reachable, even when its refs list misses one');
		const unreadable = WorkbenchLibrary.reachableRefs(entries.concat([{ key: 'library:3', value: { audit: '{not json' } }]));
		check(unreadable === null, 'a shelved record that cannot be read stops the sweep');
	}

	console.log('Bringing audits back from a folder never writes over a save');
	{
		const T1 = '2026-11-20T10:00:00.000Z';
		const T2 = '2026-11-21T10:00:00.000Z';
		const stored = [
			{ auditId: 'audit-a', revision: 5, updatedAt: T1 },
			{ auditId: 'audit-b', revision: 3, updatedAt: T1 },
			{ auditId: 'audit-b', revision: 7, updatedAt: T2 },
		];
		const file = (name, auditId, revision, updatedAt) => ({ name, auditId, revision, updatedAt });
		const names = list => list.map(item => item.name).join(',');
		// [files, add, beside, present, copies, name]
		const cases = [
			[[file('new.json', 'audit-n', 2, T1)], 'new.json', '', 0, 0, 'an audit not kept here is added'],
			[[file('a.json', 'audit-a', 5, T1)], '', '', 1, 0, 'the same save as the one kept here is left alone'],
			[[file('a.json', 'audit-a', 4, T2)], '', '', 1, 0, 'an earlier revision is left alone, whatever its clock says'],
			[[file('a.json', 'audit-a', 6, T1)], '', 'a.json', 0, 0, 'a later revision goes beside the copy here'],
			[[file('a.json', 'audit-a', 5, T2)], '', 'a.json', 0, 0, 'the same revision from another save goes beside the copy here'],
			[[file('b.json', 'audit-b', 6, T2)], '', '', 1, 0, 'a file is judged against the latest of two copies kept here'],
			[[file('a.json', 'audit-a', 6, T1), file('a (1).json', 'audit-a', 8, T1), file('a-laptop.json', 'audit-a', 6, T2)],
				'', 'a (1).json', 0, 2, 'of three files of one audit only the latest revision counts and the rest are copies'],
			[[file('n.json', 'audit-n', 2, T1), file('n (1).json', 'audit-n', 2, T1)],
				'n.json', '', 0, 1, 'of two identical files the one under the plain name is added'],
			[[file('old.json', '', 1, T1), file('older.json', undefined, 1, T1)], 'old.json,older.json', '', 0, 0, 'files without an id are each added'],
		];
		cases.forEach(([found, add, beside, present, copies, name]) => {
			const plan = WorkbenchLibrary.planFolderRestore(stored, found);
			check(names(plan.add) === add && names(plan.beside) === beside && plan.present === present && plan.copies === copies,
				`${name} (${JSON.stringify({ add: names(plan.add), beside: names(plan.beside), present: plan.present, copies: plan.copies })})`);
		});
	}

	if (failures) console.error(`${failures} audit-library smoke check(s) failed.`);
	else console.log('All audit-library smoke checks passed.');
	process.exit(failures ? 1 : 0);
})();
