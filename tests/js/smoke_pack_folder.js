/* why-test: logic – choosing which pack revision in a folder to offer, and refusing other signers

   Focused smoke – looking for a newer signed pack in a folder the person chose.

   Proves:
   - peek reads a signed pack's envelope claims and refuses anything else;
   - survey offers only a higher revision from the publisher of the pack in
     use, breaks ties by file name, and reports other publishers instead of
     offering them;
   - readFolder keeps to the top level, `.json` names, the file count and the
     size limit, skips a file that cannot be read and names the failure codes;
   - check asks for permission rather than failing, and ends in an offer.

   Run: node tests/js/smoke_pack_folder.js */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PackFolder = require(path.join(ROOT, 'app', 'workbench-pack-folder.js'));
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const fixture = require(path.join(ROOT, 'extension', 'tests', 'helpers', 'signed-pack-fixture.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const MEGABYTES_20 = 20 * 1024 * 1024;

function domainError(name) {
	return Object.assign(new Error(name), { name });
}

// A directory handle with the parts of the File System Access API the module
// reads. `entries` is a list of { kind, name, size, text, failOn }.
function fakeHandle(entries, options) {
	const opts = options || {};
	const calls = { query: 0, request: 0 };
	const handle = {
		calls,
		async queryPermission() { calls.query += 1; if (opts.queryThrows) throw new Error('no'); return opts.permission || 'granted'; },
		async requestPermission() { calls.request += 1; if (opts.requestThrows) throw new Error('no'); return opts.requested || 'granted'; },
		values() {
			return (async function* values() {
				if (opts.valuesThrows) throw opts.valuesThrows;
				for (const entry of entries) {
					yield {
						kind: entry.kind || 'file',
						name: entry.name,
						async getFile() {
							if (entry.failOn === 'getFile') throw domainError('NotAllowedError');
							return {
								size: entry.size === undefined ? String(entry.text || '').length : entry.size,
								async text() { if (entry.failOn === 'text') throw new Error('read failed'); return entry.text === undefined ? '' : entry.text; },
							};
						},
					};
				}
			}());
		},
	};
	return handle;
}

function writableFolder(entries, options = {}) {
	const files = new Map(entries.map(entry => [entry.name, entry]));
	const reads = [];
	const writes = [];
	const removed = [];
	const folder = Object.assign(fakeHandle([]), {
		values: () => fakeHandle([...files.values()].filter(entry => !entry.unlisted)).values(),
		async getFileHandle(name, { create = false } = {}) {
			if (!create) {
				reads.push(name);
				if (options.onRead) options.onRead(name, reads, files);
			}
			if (!files.has(name)) {
				if (!create) throw domainError('NotFoundError');
				files.set(name, { name, text: '' });
			}
			return {
				async getFile() {
					const entry = files.get(name);
					if (entry.failOn) throw domainError(entry.failOn);
					return { size: entry.size ?? entry.text.length, text: async () => entry.text };
				},
				async createWritable() {
					let text;
					return {
						async write(value) {
							writes.push(name);
							if (name === options.failWrite) throw domainError('NotAllowedError');
							text = value;
						},
						async close() {
							files.set(name, { name, text });
							if (options.afterClose) options.afterClose(name, files);
						},
						async abort() {},
					};
				},
			};
		},
		async removeEntry(name) { removed.push(name); files.delete(name); },
	});
	return { folder, files, reads, writes, removed };
}

(async () => {
	console.log('Packs in a folder: reading and choosing');
	const A = fixture.PUBLISHER;
	const B = 'next.example.org';
	const C = 'other.example';
	const publishers = { [A]: await fixture.publisher(A), [B]: await fixture.publisher(B), [C]: await fixture.publisher(C) };
	const signed = (publisher, revision, name) => publishers[publisher].sign({ revision, name: name || `Pack ${publisher} ${revision}` });
	const file = async (fileName, publisher, revision, name) => ({ name: fileName, text: await signed(publisher, revision, name) });
	const envelopeWith = (envelopeText, change) => JSON.stringify(Object.assign(JSON.parse(envelopeText), change));
	const innerEnvelope = async (innerText) => envelopeWith(await signed(A, 1), { bundle: TeamBundle.encodeBase64(innerText) });

	// ---- peek ----
	const real = await signed(A, 3, 'Example pack');
	check('peek reports a signed pack\'s claims',
		same(PackFolder.peek(real), { ok: true, publisher: A, keyId: publishers[A].keyId, revision: 3, name: 'Example pack' }), JSON.stringify(PackFolder.peek(real)));
	const baseBundle = JSON.parse(fixture.bundleText({ revision: 2 }));
	const notPeeked = {
		'an unsigned bundle': fixture.bundleText({ revision: 2 }),
		'plain JSON': '{"a":1}',
		'a JSON array': '[1,2]',
		'text that is not JSON': 'not json at all',
		'an empty file': '',
		'a value that is not text': null,
		'an inner bundle that is garbage': await innerEnvelope('not json'),
		'an inner document of another format': await innerEnvelope(JSON.stringify(Object.assign({}, baseBundle, { format: 'other' }))),
		'a revision of zero': await innerEnvelope(JSON.stringify(Object.assign({}, baseBundle, { revision: 0 }))),
		'a fractional revision': await innerEnvelope(JSON.stringify(Object.assign({}, baseBundle, { revision: 1.5 }))),
		'a revision written as text': await innerEnvelope(JSON.stringify(Object.assign({}, baseBundle, { revision: '2' }))),
		'no revision': await innerEnvelope(JSON.stringify(Object.assign({}, baseBundle, { revision: undefined }))),
		'an inner publisher that differs from the envelope': await innerEnvelope(JSON.stringify(Object.assign({}, baseBundle, { publisher: B }))),
	};
	Object.keys(notPeeked).forEach(label => {
		let result;
		try { result = PackFolder.peek(notPeeked[label]); } catch (error) { result = { threw: String(error) }; }
		check(`peek refuses ${label}`, same(result, { ok: false }), JSON.stringify(result));
	});

	// ---- survey ----
	const junk = [
		{ name: 'notes.json', text: '{"a":1}' },
		{ name: 'plain.json', text: fixture.bundleText({ revision: 9 }) },
		{ name: 'broken.json', text: '{' },
	];
	const offer = (fileName, publisher, revision, replaces) => ({ state: 'offer', offer: { fileName, revision, publisher, name: `Pack ${publisher} ${revision}`, replaces } });
	const surveys = [
		['no files', [], { publisher: A, revision: 1 }, { state: 'empty' }],
		['files that are not signed packs', junk, { publisher: A, revision: 1 }, { state: 'empty' }],
		['a higher revision from the same publisher', [await file('r5.json', A, 5), await file('r3.json', A, 3), ...junk], { publisher: A, revision: 2 }, offer('r5.json', A, 5, 2)],
		['an equal revision', [await file('r5.json', A, 5)], { publisher: A, revision: 5 }, { state: 'current' }],
		['a lower revision', [await file('r4.json', A, 4)], { publisher: A, revision: 5 }, { state: 'current' }],
		['an equal and a lower revision', [await file('r5.json', A, 5), await file('r4.json', A, 4)], { publisher: A, revision: 5 }, { state: 'current' }],
		['a higher revision that is not signed', [{ name: 'plain.json', text: fixture.bundleText({ revision: 9 }) }, await file('r2.json', A, 2)], { publisher: A, revision: 2 }, { state: 'current' }],
		['packs from another publisher only', [await file('b.json', B, 9)], { publisher: A, revision: 1 }, { state: 'other-signer', publishers: [B] }],
		['several other publishers, one twice, in the wrong order', [await file('c.json', C, 1), await file('b1.json', B, 1), await file('b2.json', B, 2)], { publisher: A, revision: 1 }, { state: 'other-signer', publishers: [B, C] }],
		['a higher revision from another publisher beside a lower one from the same', [await file('b.json', B, 9), await file('a.json', A, 3)], { publisher: A, revision: 3 }, { state: 'current' }],
		['another publisher\'s higher revision beside the right publisher\'s higher one', [await file('b.json', B, 9), await file('a.json', A, 4)], { publisher: A, revision: 3 }, offer('a.json', A, 4, 3)],
		['no pack in use and one publisher', [await file('r1.json', A, 1), await file('r4.json', A, 4), await file('r2.json', A, 2)], null, offer('r4.json', A, 4, 0)],
		['no pack in use and two publishers', [await file('c.json', C, 1), await file('a.json', A, 2)], null, { state: 'mixed-signers', publishers: [A, C] }],
		['no pack in use and no signed pack', junk, null, { state: 'empty' }],
		['equal highest revisions, the later name first in the list', [await file('b.json', A, 4), await file('a.json', A, 4)], null, offer('a.json', A, 4, 0)],
		['equal highest revisions, the earlier name first in the list', [await file('a.json', A, 4), await file('b.json', A, 4)], { publisher: A, revision: 1 }, offer('a.json', A, 4, 1)],
		['the pack in use named in capitals', [await file('r2.json', A, 2)], { publisher: A.toUpperCase(), revision: 1 }, offer('r2.json', A, 2, 1)],
		['the pack in use named in capitals and an equal revision', [await file('r2.json', A, 2)], { publisher: A.toUpperCase(), revision: 2 }, { state: 'current' }],
	];
	surveys.forEach(([label, files, installed, expected]) => {
		const got = PackFolder.survey(files, installed);
		check(`survey, ${label}`, same(got, expected), `got ${JSON.stringify(got)}`);
	});

	// ---- readFolder ----
	const text = name => ({ name, text: `{"file":"${name}"}` });
	let read = await PackFolder.readFolder(fakeHandle([
		text('a.json'), { name: 'b.txt', text: 'x' }, { kind: 'directory', name: 'folder.json' }, text('c.json'),
	]));
	check('readFolder takes top-level files named .json and their text',
		read.ok && same(read.files, [{ name: 'a.json', text: '{"file":"a.json"}' }, { name: 'c.json', text: '{"file":"c.json"}' }]), JSON.stringify(read));

	read = await PackFolder.readFolder(fakeHandle(Array.from({ length: 250 }, (_, index) => text(`f${index}.json`))));
	check('readFolder stops at 200 files', read.ok && read.files.length === 200, JSON.stringify(read.ok ? read.files.length : read));

	read = await PackFolder.readFolder(fakeHandle([
		{ name: 'exact.json', size: MEGABYTES_20, text: 'x' }, { name: 'over.json', size: MEGABYTES_20 + 1, text: 'x' }, text('small.json'),
	]));
	check('readFolder skips a file over 20 MB and keeps one of exactly 20 MB',
		read.ok && same(read.files.map(entry => entry.name), ['exact.json', 'small.json']), JSON.stringify(read));

	read = await PackFolder.readFolder(fakeHandle([
		text('a.json'), { name: 'locked.json', failOn: 'getFile' }, { name: 'torn.json', failOn: 'text' }, text('d.json'),
	]));
	check('readFolder skips a file that cannot be read and keeps the rest',
		read.ok && same(read.files.map(entry => entry.name), ['a.json', 'd.json']), JSON.stringify(read));

	const failures3 = [
		['NotAllowedError', 'not-allowed'], ['SecurityError', 'not-allowed'], ['NotFoundError', 'not-found'], ['TypeError', 'unreadable'], ['Error', 'unreadable'],
	];
	for (const [errorName, code] of failures3) {
		read = await PackFolder.readFolder(fakeHandle([], { valuesThrows: domainError(errorName) }));
		check(`readFolder names a ${errorName} as ${code}`, same(read, { ok: false, code }), JSON.stringify(read));
	}
	read = await PackFolder.readFolder({});
	check('readFolder names a handle that cannot be listed as unreadable', same(read, { ok: false, code: 'unreadable' }), JSON.stringify(read));

	// ---- permission and request ----
	const states = [
		['granted', 'granted'], ['prompt', 'prompt'], ['denied', 'denied'], ['something else', 'prompt'],
	];
	for (const [given, expected] of states) {
		const got = await PackFolder.permission(fakeHandle([], { permission: given }));
		check(`permission passes ${given} through as ${expected}`, got === expected, got);
	}
	check('permission is prompt for a handle that cannot be queried', await PackFolder.permission({}) === 'prompt');
	check('permission is prompt when the query throws', await PackFolder.permission(fakeHandle([], { queryThrows: true })) === 'prompt');
	check('request returns what the browser answers', await PackFolder.request(fakeHandle([], { requested: 'granted' })) === 'granted'
		&& await PackFolder.request(fakeHandle([], { requested: 'denied' })) === 'denied');
	check('request is denied when it throws', await PackFolder.request(fakeHandle([], { requestThrows: true })) === 'denied');
	check('request is denied for a handle that cannot be asked', await PackFolder.request({}) === 'denied');

	// ---- check ----
	for (const permission of ['prompt', 'denied']) {
		const handle = fakeHandle([await file('r2.json', A, 2)], { permission });
		const got = await PackFolder.check(handle, { publisher: A, revision: 1 });
		check(`check needs permission when it is ${permission}, and does not ask`, same(got, { state: 'needs-permission' }) && handle.calls.request === 0, JSON.stringify(got));
	}
	let got = await PackFolder.check(fakeHandle([], { valuesThrows: domainError('NotAllowedError') }), null);
	check('check needs permission when the folder refuses the read', same(got, { state: 'needs-permission' }), JSON.stringify(got));
	got = await PackFolder.check(fakeHandle([], { valuesThrows: domainError('NotFoundError') }), null);
	check('check reports a folder that is gone', same(got, { state: 'unreadable', code: 'not-found' }), JSON.stringify(got));
	got = await PackFolder.check(fakeHandle([], { valuesThrows: new Error('boom') }), null);
	check('check reports any other failure', same(got, { state: 'unreadable', code: 'unreadable' }), JSON.stringify(got));
	got = await PackFolder.check(fakeHandle([await file('r2.json', A, 2), text('other.json')]), { publisher: A, revision: 1 });
	check('check ends in an offer', same(got, offer('r2.json', A, 2, 1)), JSON.stringify(got));
	got = await PackFolder.check(fakeHandle([]), { publisher: A, revision: 1 });
	check('check reports an empty folder', same(got, { state: 'empty' }), JSON.stringify(got));

	const keyName = TeamBundle.KEY_FILE_NAME;
	const packName = 'pack.signed.json';
	const saving = { subtle: fixture.subtle, publisher: A, revision: 3, fileName: packName, text: real, keyFileText: publishers[A].keyFileText };
	const prior = await file(packName, A, 2);
	async function saveCase(label, entries, code, options) {
		const fake = writableFolder(entries, options);
		const before = JSON.stringify([...fake.files]);
		const result = await PackFolder.savePack(fake.folder, saving);
		check(label, !result.ok && result.code === code && !fake.writes.length
			&& (options?.onRead || JSON.stringify([...fake.files]) === before), JSON.stringify(result));
		return fake;
	}
	const ignored = await saveCase('an unrelated file at the target name is protected even when it was not listed',
		[{ ...text(packName), unlisted: true }], 'pack-name-taken');
	check('both target names are read directly even if the folder scan omits them',
		ignored.reads.includes(keyName) && ignored.reads.includes(packName), JSON.stringify(ignored.reads));
	await saveCase('another publisher’s file at the target name is protected',
		[{ ...await file(packName, B, 2), unlisted: true }], 'pack-name-taken');
	await saveCase('a target pack from this publisher with a broken signature is protected',
		[{ ...prior, text: envelopeWith(prior.text, { signature: JSON.parse(real).signature }) }, { name: keyName, text: saving.keyFileText }], 'pack-name-taken');
	await saveCase('an unreadable target pack is present even if getFile reports it missing',
		[{ name: packName, unlisted: true, failOn: 'NotFoundError' }], 'pack-file-unreadable');
	await saveCase('an unreadable key file is protected even when it was not listed',
		[{ name: keyName, unlisted: true, failOn: 'NotAllowedError' }], 'key-file-unreadable');
	await saveCase('a skipped oversized JSON file stops the save',
		[{ ...text('large.json'), size: MEGABYTES_20 + 1 }], 'folder-incomplete');
	await saveCase('an unreadable JSON file stops the save',
		[{ name: 'locked.json', failOn: 'text' }], 'folder-incomplete');
	await saveCase('a JSON file beyond the scan limit stops the save',
		[...Array.from({ length: PackFolder.MAX_FILES }, (_, index) => text(`f${index}.json`)), await file('higher.json', A, 4)], 'folder-incomplete');
	for (const target of [packName, keyName]) {
		const fake = await saveCase(`a change to ${target} after the first read stops both writes`,
			[prior, { name: keyName, text: saving.keyFileText }], 'files-changed', {
				onRead(name, reads, files) {
					if (name === target && reads.filter(entry => entry === name).length === 2) files.set(name, text(name));
				},
			});
		check(`the changed ${target} is left in place`, fake.files.get(target)?.text === text(target).text, JSON.stringify(fake.reads));
	}
	for (const existing of [null, prior]) {
		const oldSigner = await fixture.publisher(A);
		const fake = writableFolder([{ name: keyName, text: oldSigner.keyFileText }, ...(existing ? [existing] : [])], { failWrite: packName });
		// The key for the prior pack must also be available for its signature check.
		if (existing) fake.files.set(keyName, { name: keyName, text: JSON.stringify({ ...oldSigner.keyFile, keys: [...oldSigner.keyFile.keys, ...publishers[A].keyFile.keys] }) });
		const result = await PackFolder.savePack(fake.folder, saving);
		const merged = await TeamBundle.readKeyFile(fixture.subtle, fake.files.get(keyName).text);
		check(`a failed second write ${existing ? 'preserves an existing pack' : 'removes only the new pack file'} and keeps the merged keys`,
			!result.ok && result.code === 'not-written' && merged.ok && merged.keys.length === 2
			&& same(fake.writes, [keyName, packName])
			&& (existing ? fake.files.get(packName)?.text === existing.text && !fake.removed.length
				: !fake.files.has(packName) && same(fake.removed, [packName])), JSON.stringify(result));
	}
	for (const changed of [keyName, packName]) {
		const fake = writableFolder([], {
			afterClose(name, files) { if (name === keyName) files.set(changed, text(changed)); },
		});
		const result = await PackFolder.savePack(fake.folder, saving);
		check(`a change to ${changed} during the key write leaves the changed file and stops the pack write`,
			!result.ok && result.code === 'files-changed' && same(fake.writes, [keyName])
			&& fake.files.get(changed).text === text(changed).text, JSON.stringify(result));
	}

	// ---- supported and SOURCE ----
	check('supported needs showDirectoryPicker to be a function',
		PackFolder.supported({ showDirectoryPicker() {} }) === true && PackFolder.supported({}) === false
		&& PackFolder.supported({ showDirectoryPicker: 1 }) === false && PackFolder.supported(undefined) === false);
	check('SOURCE is folder and is a recognised provenance source', PackFolder.SOURCE === 'folder' && TeamBundle.SOURCES.includes('folder'));

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('All checks passed');
	process.exit(0);
})();
