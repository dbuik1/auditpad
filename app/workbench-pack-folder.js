/* Auditpad – signed organisation packs found in a folder the person chose.

   An organisation can keep its signed pack in a synced folder. The person
   chooses that folder once; at each start this module looks in it for a
   newer revision of the pack in use and says what, if anything, to offer.

   Looking for offers makes no network request and verifies no signatures.
   An offer only reports what a file's envelope claims. The caller must
   verify the pack before applying it.

   An offer is a revision higher than the one in use, from the same
   publisher: the publisher decides whether two revisions are comparable,
   never the pack's name. A pack from any other publisher is never offered;
   its publisher is reported so the caller can say why.

   Only the folder's top level is read, only files named `*.json`, at most
   MAX_FILES of them, none larger than MAX_FILE_BYTES.

   Saving a pack is the one thing that writes here, and write access is
   asked for only then. The publisher's public key file goes in first and
   the pack second, so a colleague never finds a pack without its key. A
   private signing key is never written, and a folder that holds one takes
   no pack.

   Pure apart from the directory handle each call is given, so it runs in
   the page and in Node smokes. UMD: browser global `WorkbenchPackFolder`,
   module in Node (tests/js/smoke_pack_folder.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-team-bundle.js'));
	} else {
		root.WorkbenchPackFolder = factory(root.WorkbenchTeamBundle);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TeamBundle) {
	'use strict';

	// The value a provenance record's `source` takes for a pack applied from
	// the folder.
	const SOURCE = 'folder';
	const MAX_FILES = 200;
	// The largest file read, in bytes: the same ceiling the Workbench puts on
	// a Word template it keeps.
	const MAX_FILE_BYTES = 20 * 1024 * 1024;
	const JSON_NAME = /\.json$/i;

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	/* What a file's envelope claims, unverified. Returns
	   { ok: true, publisher, keyId, revision, name } for text that is a
	   signed pack envelope whose inner bundle decodes, names the same
	   publisher and carries a positive whole-number revision; otherwise
	   { ok: false }. The signature is not checked, so none of these values
	   is known to be the publisher's. */
	function peek(text) {
		try {
			if (typeof text !== 'string') return { ok: false };
			const read = TeamBundle.readEnvelope(text);
			if (!read.ok) return { ok: false };
			const inner = TeamBundle.readJson(read.bytes);
			if (!inner.ok || !isObject(inner.value) || inner.value.format !== TeamBundle.BUNDLE_FORMAT) return { ok: false };
			const bundle = inner.value;
			if (!Number.isInteger(bundle.revision) || bundle.revision < 1) return { ok: false };
			if (typeof bundle.name !== 'string' || bundle.publisher !== read.envelope.publisher) return { ok: false };
			return { ok: true, publisher: read.envelope.publisher, keyId: read.envelope.keyId, revision: bundle.revision, name: bundle.name };
		} catch (error) {
			return { ok: false };
		}
	}

	function before(a, b) {
		if (a === b) return 0;
		return a < b ? -1 : 1;
	}

	/* What to offer from a folder's files. `files` is [{ name, text }];
	   `installed` is { publisher, revision } for the pack in use, or null.
	   Exactly one of:
	     { state: 'offer', offer: { fileName, revision, publisher, name, replaces } }
	     { state: 'current' }                           none higher than the one in use
	     { state: 'empty' }                             no signed pack file at all
	     { state: 'other-signer', publishers }          a pack is in use; the folder's packs are all from others
	     { state: 'mixed-signers', publishers }         no pack in use; more than one publisher
	   Publishers compare case-insensitively. Of equal revisions, the file
	   whose name sorts first. `replaces` is the revision in use, or 0. */
	function survey(files, installed) {
		const packs = [];
		(Array.isArray(files) ? files : []).forEach(file => {
			if (!file || typeof file.name !== 'string') return;
			const seen = peek(file.text);
			if (seen.ok) packs.push({ fileName: file.name, revision: seen.revision, publisher: seen.publisher, name: seen.name, key: seen.publisher.toLowerCase() });
		});
		if (!packs.length) return { state: 'empty' };

		const inUse = installed && typeof installed.publisher === 'string' ? installed.publisher.toLowerCase() : '';
		const candidates = inUse ? packs.filter(pack => pack.key === inUse) : packs;
		const publishers = Array.from(new Set(packs.map(pack => pack.key))).sort(before);
		if (inUse && !candidates.length) return { state: 'other-signer', publishers };
		if (!inUse && publishers.length > 1) return { state: 'mixed-signers', publishers };

		const best = candidates.reduce((top, pack) => {
			if (pack.revision !== top.revision) return pack.revision > top.revision ? pack : top;
			return before(pack.fileName, top.fileName) < 0 ? pack : top;
		});
		const replaces = inUse && Number.isInteger(installed.revision) && installed.revision > 0 ? installed.revision : 0;
		if (inUse && best.revision <= replaces) return { state: 'current' };
		return { state: 'offer', offer: { fileName: best.fileName, revision: best.revision, publisher: best.publisher, name: best.name, replaces } };
	}

	function failureCode(error) {
		const name = error && error.name;
		if (name === 'NotAllowedError' || name === 'SecurityError') return 'not-allowed';
		if (name === 'NotFoundError') return 'not-found';
		return 'unreadable';
	}

	/* The pack files in a directory handle, as [{ name, text }]: the top
	   level only, files named `*.json`, at most MAX_FILES of them, none over
	   MAX_FILE_BYTES. A file that cannot be read is left out. Resolves to
	   { ok: true, files, incomplete? } or { ok: false, code } with code `not-allowed`,
	   `not-found` or `unreadable`. */
	async function readFolder(handle) {
		const files = [];
		let incomplete = false;
		try {
			let considered = 0;
			for await (const entry of handle.values()) {
				if (!entry || entry.kind !== 'file' || typeof entry.name !== 'string' || !JSON_NAME.test(entry.name)) continue;
				if (considered >= MAX_FILES) { incomplete = true; break; }
				considered += 1;
				try {
					const file = await entry.getFile();
					files.push({ name: entry.name, text: await readFileText(file) });
				} catch (error) {
					incomplete = true;
				}
			}
		} catch (error) {
			return { ok: false, code: failureCode(error) };
		}
		return incomplete ? { ok: true, files, incomplete } : { ok: true, files };
	}

	async function readFileText(file) {
		if (!file || !(file.size <= MAX_FILE_BYTES)) throw new Error('File exceeds the pack folder read limit');
		return typeof file.arrayBuffer === 'function'
			? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
			: file.text();
	}

	/* The read permission a remembered handle still holds, without asking:
	   'granted', 'prompt' or 'denied'. A handle that cannot say is 'prompt'. */
	async function permission(handle) {
		try {
			const state = await handle.queryPermission({ mode: 'read' });
			return state === 'granted' || state === 'denied' ? state : 'prompt';
		} catch (error) {
			return 'prompt';
		}
	}

	/* Ask for read permission again. The browser only shows its question
	   while a click is being handled, so the caller calls this from one.
	   Resolves to 'granted', 'prompt' or 'denied'; a failure is 'denied'. */
	async function request(handle) {
		try {
			const state = await handle.requestPermission({ mode: 'read' });
			return state === 'granted' || state === 'prompt' ? state : 'denied';
		} catch (error) {
			return 'denied';
		}
	}

	/* Look in the remembered folder without prompting. Resolves to survey's
	   result, or { state: 'needs-permission' } when the browser has not
	   granted read access, or { state: 'unreadable', code } when the folder
	   cannot be read. */
	async function check(handle, installed) {
		if (await permission(handle) !== 'granted') return { state: 'needs-permission' };
		const read = await readFolder(handle);
		if (!read.ok) return read.code === 'not-allowed' ? { state: 'needs-permission' } : { state: 'unreadable', code: read.code };
		return survey(read.files, installed);
	}

	/* The text of the publisher's key file among a folder's files, or null. */
	function keyFileIn(files) {
		const found = (Array.isArray(files) ? files : []).find(file => file && file.name === TeamBundle.KEY_FILE_NAME);
		return found && typeof found.text === 'string' ? found.text : null;
	}

	function holdsSigningKey(text) {
		const parsed = TeamBundle.readJson(text);
		return parsed.ok && isObject(parsed.value) && parsed.value.format === TeamBundle.SIGNING_KEY_FORMAT;
	}

	// A handle keeps the place the file was saved, so a file since moved
	// away still resolves there and only its absence shows that it has gone.
	async function holdsFile(folder, file) {
		if (!file || typeof folder.resolve !== 'function' || await folder.resolve(file) === null) return false;
		try {
			await file.getFile();
		} catch (error) {
			return failureCode(error) !== 'not-found';
		}
		return true;
	}

	async function mayWrite(handle) {
		const mode = { mode: 'readwrite' };
		if (await handle.queryPermission(mode) === 'granted') return true;
		return await handle.requestPermission(mode) === 'granted';
	}

	async function readTarget(folder, name, code) {
		let handle;
		try {
			handle = await folder.getFileHandle(name);
		} catch (error) {
			return failureCode(error) === 'not-found' ? { ok: true, text: null } : { ok: false, code };
		}
		try {
			const file = await handle.getFile();
			return { ok: true, handle, text: await readFileText(file), size: file.size, lastModified: file.lastModified };
		} catch (error) {
			return { ok: false, code };
		}
	}

	function unchanged(before, after) {
		return after.ok && before.text === after.text && before.size === after.size && before.lastModified === after.lastModified;
	}

	// A new file can be left empty if the stream fails before its atomic close.
	async function writeFile(folder, name, target, text) {
		const file = target.handle || await folder.getFileHandle(name, { create: true });
		let empty;
		if (!target.handle) {
			const created = await file.getFile();
			if (created.size !== 0) return { ok: false, code: 'files-changed' };
			empty = { text: '', size: 0, lastModified: created.lastModified };
		}
		let stream;
		try {
			stream = await file.createWritable();
			await stream.write(text);
			await stream.close();
		} catch (error) {
			if (stream) {
				try { await stream.abort(); } catch (failed) { /* the first error is the one to report */ }
			}
			if (empty) {
				try {
					const now = await readTarget(folder, name, 'unreadable');
					if (unchanged(empty, now) && (typeof file.isSameEntry !== 'function' || await file.isSameEntry(now.handle))) {
						await folder.removeEntry(name);
					}
				} catch (failed) { /* the first error is the one to report */ }
			}
			throw error;
		}
		return { ok: true };
	}

	/* Add a key file's keys to the one already in the folder. Every key there
	   stays, so a revoked one stays revoked. An empty file is what a failed
	   write leaves and counts as none. Resolves to { ok: true, text } or
	   { ok: false, code }. */
	async function mergeKeyFile(subtle, existing, publisher, added) {
		if (existing === null || !existing.trim()) return { ok: true, text: added };
		const held = await TeamBundle.readKeyFile(subtle, existing);
		if (!held.ok) return { ok: false, code: 'key-file-unreadable' };
		if (held.publisher !== publisher) return { ok: false, code: 'other-publisher', publisher: held.publisher };
		const own = JSON.parse(added);
		const mine = own.keys[0];
		const same = held.keys.find(entry => entry.keyId === mine.keyId);
		if (same && TeamBundle.encodeBase64(same.raw) !== mine.publicKey) return { ok: false, code: 'key-id-in-use' };
		if (same && same.status === 'revoked') return { ok: false, code: 'key-revoked' };
		if (same) return { ok: true, text: existing };
		const file = JSON.parse(existing);
		return { ok: true, text: `${JSON.stringify(Object.assign({}, file, { keys: file.keys.concat(own.keys) }), null, '\t')}\n` };
	}

	/* Save a signed pack and its public key file in the folder. `pack` is
	   { subtle, publisher, revision, fileName, text, keyFileText, keyHandle },
	   where `keyHandle` is the saved private key's file handle, when the
	   browser gave one. Call it while a click is being handled. Nothing is
	   written unless every check passes. Resolves to { ok: true } or
	   { ok: false, code } with code
	     key-in-folder        the private key is in the folder
	     newer-in-folder      `revision` there is higher, or is the same
	                          revision with different content
	     other-publisher      the folder holds another publisher's pack or keys
	     key-revoked          the folder's key file lists this key as revoked
	     key-id-in-use       the key ID is already held for another key
	     key-file-unreadable the folder's key file cannot be read
	     pack-name-taken     the target file is not this publisher's pack
	     pack-file-unreadable the target file cannot be read
	     folder-incomplete   at least one JSON file could not be checked
	     files-changed       a target no longer matches the initial read
	     not-allowed, not-found, unreadable, not-written */
	async function savePack(handle, pack) {
		try {
			if (await holdsFile(handle, pack.keyHandle)) return { ok: false, code: 'key-in-folder' };
			if (!await mayWrite(handle)) return { ok: false, code: 'not-allowed' };
		} catch (error) {
			return { ok: false, code: failureCode(error) };
		}
		const readKeys = () => readTarget(handle, TeamBundle.KEY_FILE_NAME, 'key-file-unreadable');
		const readPack = () => readTarget(handle, pack.fileName, 'pack-file-unreadable');
		const [keyBefore, packBefore] = await Promise.all([readKeys(), readPack()]);
		if (!keyBefore.ok) return keyBefore;
		if (!packBefore.ok) return packBefore;
		if ([keyBefore, packBefore].some(file => holdsSigningKey(file.text))) return { ok: false, code: 'key-in-folder' };
		const previous = peek(packBefore.text);
		if (packBefore.handle && (!previous.ok || previous.publisher !== pack.publisher)) return { ok: false, code: 'pack-name-taken' };

		const read = await readFolder(handle);
		if (!read.ok) return read;
		if (read.incomplete) return { ok: false, code: 'folder-incomplete' };
		const files = read.files;
		if (files.some(file => holdsSigningKey(file.text))) return { ok: false, code: 'key-in-folder' };
		const packs = files.map(file => Object.assign({ text: file.text }, peek(file.text))).filter(entry => entry.ok);
		if (previous.ok) packs.push(Object.assign({ text: packBefore.text }, previous));
		const other = packs.find(entry => entry.publisher !== pack.publisher);
		if (other) return { ok: false, code: 'other-publisher', publisher: other.publisher };
		const blocking = packs.filter(entry => entry.revision > pack.revision || (entry.revision === pack.revision && entry.text !== pack.text));
		if (blocking.length) return { ok: false, code: 'newer-in-folder', revision: Math.max(...blocking.map(entry => entry.revision)) };
		const keys = await mergeKeyFile(pack.subtle, keyBefore.text, pack.publisher, pack.keyFileText);
		if (!keys.ok) return keys;
		if (previous.ok && packBefore.text !== pack.text) {
			const envelope = TeamBundle.readEnvelope(packBefore.text);
			const bundle = TeamBundle.readBundleBytes(envelope.bytes);
			if (!bundle.ok) return { ok: false, code: 'pack-name-taken' };
			const verified = await TeamBundle.openSignedPack(packBefore.text, {
				subtle: pack.subtle, keyFile: keys.text, fettleVersion: bundle.bundle.minFettleVersion,
			});
			if (!verified.ok) return { ok: false, code: 'pack-name-taken' };
		}
		const [keyNow, packNow] = await Promise.all([readKeys(), readPack()]);
		if (!unchanged(keyBefore, keyNow) || !unchanged(packBefore, packNow)) return { ok: false, code: 'files-changed' };
		try {
			const written = await writeFile(handle, TeamBundle.KEY_FILE_NAME, keyNow, keys.text);
			if (!written.ok) return written;
		} catch (error) {
			const code = failureCode(error);
			return { ok: false, code: code === 'unreadable' ? 'not-written' : code };
		}
		const [keysWritten, packAfterKeys] = await Promise.all([readKeys(), readPack()]);
		if (!keysWritten.ok || keysWritten.text !== keys.text || !unchanged(packNow, packAfterKeys)) {
			return { ok: false, code: 'files-changed' };
		}
		try {
			return await writeFile(handle, pack.fileName, packAfterKeys, pack.text);
		} catch (error) {
			return { ok: false, code: 'not-written' };
		}
	}

	// Whether this browser can show a folder picker.
	function supported(scope) {
		return !!scope && typeof scope.showDirectoryPicker === 'function';
	}

	return Object.freeze({
		SOURCE,
		MAX_FILES,
		MAX_FILE_BYTES,
		check,
		keyFileIn,
		peek,
		permission,
		readFolder,
		request,
		savePack,
		supported,
		survey,
	});
}));
