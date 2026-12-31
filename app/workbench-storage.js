/* Auditpad Workbench browser-storage capacity and durability contract.
 *
 * An audit lives in browser storage until it is exported, and screenshot
 * evidence makes it grow quickly. The failure this module exists to prevent is
 * the silent one: an auditor works for an hour, the browser refuses a write,
 * and nothing says so until the work is already gone.
 *
 * Pure logic, plus the audit record store, which takes its backends as
 * arguments so it runs in Node against stand-ins. The DOM and the real
 * IndexedDB connection live in script.js.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchStorage = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// The budget an audit kept in localStorage plans against. That happens only
	// where IndexedDB cannot be used; the audit record store below says which.
	// localStorage capacity cannot be queried, and navigator.storage.estimate()
	// reports the whole origin budget, which overstates what localStorage will
	// accept. Every current engine applies a per-origin localStorage budget of
	// about 5 MiB, so that is the figure used, described as an estimate. An
	// audit in IndexedDB is measured against navigator.storage.estimate().
	const ESTIMATED_QUOTA_BYTES = 5 * 1024 * 1024;

	// Warn with enough headroom left to export the audit and carry on. A
	// single screenshot after compression is tens to hundreds of kilobytes, so
	// the remaining quarter is several more captures, not one.
	const WARNING_RATIO = 0.75;
	const CRITICAL_RATIO = 0.9;

	const LEVELS = Object.freeze({
		OK: 'ok',
		WARNING: 'warning',
		CRITICAL: 'critical',
		FULL: 'full',
	});

	/**
	 * Bytes a stored string is charged against the localStorage budget.
	 *
	 * Browsers account localStorage in UTF-16 code units at two bytes each,
	 * not in the string's UTF-8 encoding. Measuring the UTF-8 length reported
	 * roughly half the real cost for the base64 screenshot payloads that
	 * dominate an audit, so the browser could refuse a write while this module
	 * still described the store as comfortable.
	 */
	function byteLength(value) {
		if (typeof value !== 'string' || !value) return 0;
		return value.length * 2;
	}

	/**
	 * Total the payload across the stored keys.
	 * `entries` is [{ key, value }]; a value that is not a string counts as 0.
	 */
	function measure(entries) {
		const parts = (Array.isArray(entries) ? entries : []).map(entry => ({
			key: entry && entry.key ? String(entry.key) : '',
			bytes: byteLength(entry && entry.value),
		}));
		return {
			parts,
			totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
		};
	}

	/**
	 * A copy of an audit with every embedded data URL emptied.
	 *
	 * The rolling backup exists so the audit's text survives a main key that
	 * has become unreadable. Screenshots are almost all of an audit's bytes,
	 * and keeping a second full copy of them asks localStorage for twice what
	 * the audit needs — which is what tips a screenshot-heavy audit over the
	 * budget. Structure, keys, ordering and every other value are preserved,
	 * so a recovered audit is the same audit without its images.
	 *
	 * A reference to the evidence store is deliberately not a data: URL, so it
	 * is carried into the backup rather than emptied, and a backup written after
	 * the screenshots moved out recovers them as well as the text. The two
	 * predicates stay apart on purpose: this one blanks bytes, isScreenshotRef
	 * below recognises a name.
	 *
	 * Pure: the argument is never modified.
	 */
	function stripEmbeddedImages(value) {
		if (Array.isArray(value)) return value.map(item => stripEmbeddedImages(item));
		if (value && typeof value === 'object') {
			const copy = {};
			Object.keys(value).forEach(key => { copy[key] = stripEmbeddedImages(value[key]); });
			return copy;
		}
		// Any data: URL, not only data:image/. Whatever an embedded payload
		// turns out to be, it is bytes rather than the audit's text, and the
		// text is what this copy exists to recover.
		if (typeof value === 'string' && /^data:/i.test(value.trim())) return '';
		return value;
	}

	// A screenshot held in the evidence store is named in the stored audit by a
	// reference of this shape, in place of the data URL it replaces.
	//
	// Scheme-shaped on purpose: a reference that reaches an img src before it is
	// resolved is an unknown scheme, which the browser fails locally with no
	// network request, where a bare id would be read as a relative path and
	// fetched from the server. The 1 is the storage representation rather than
	// the audit schema, so it moves only when the shape of a stored record does.
	const SCREENSHOT_REF_PREFIX = 'fettle-screenshot:1:';
	const SCREENSHOT_REF = /^fettle-screenshot:1:[a-z0-9]{1,64}$/;

	function screenshotRef(id) {
		return SCREENSHOT_REF_PREFIX + String(id);
	}

	function isScreenshotRef(value) {
		return typeof value === 'string' && SCREENSHOT_REF.test(value.trim());
	}

	function screenshotRefId(value) {
		return isScreenshotRef(value) ? value.trim().slice(SCREENSHOT_REF_PREFIX.length) : '';
	}

	// The same test stripEmbeddedImages applies, kept beside the walkers that
	// need it rather than shared with it: one blanks a payload, these move it.
	function isDataUrl(value) {
		return typeof value === 'string' && /^data:/i.test(value.trim());
	}

	/**
	 * Rebuild `value` with `replace` applied to every string inside it.
	 *
	 * Structurally shared: a branch that comes back unchanged is returned as
	 * itself rather than as a copy, so a structure with nothing to replace comes
	 * back as the object it was given and serialises to the identical string.
	 * That is what lets a browser without an evidence store store exactly the
	 * bytes it stored before there was one.
	 *
	 * Key order, arrays, numbers, booleans and nulls are preserved exactly.
	 * Pure: the argument is never modified.
	 */
	function mapStringLeaves(value, replace) {
		if (Array.isArray(value)) {
			let changed = false;
			const out = value.map(item => {
				const next = mapStringLeaves(item, replace);
				if (next !== item) changed = true;
				return next;
			});
			return changed ? out : value;
		}
		if (value && typeof value === 'object') {
			let changed = false;
			const out = {};
			Object.keys(value).forEach(key => {
				const next = mapStringLeaves(value[key], replace);
				if (next !== value[key]) changed = true;
				out[key] = next;
			});
			return changed ? out : value;
		}
		if (typeof value !== 'string') return value;
		return replace(value);
	}

	/** The read-only twin of mapStringLeaves, for the two collectors. */
	function forEachStringLeaf(value, visit) {
		if (Array.isArray(value)) {
			value.forEach(item => forEachStringLeaf(item, visit));
			return;
		}
		if (value && typeof value === 'object') {
			Object.keys(value).forEach(key => forEachStringLeaf(value[key], visit));
			return;
		}
		if (typeof value === 'string') visit(value);
	}

	/**
	 * A copy of `value` with every data URL that has a reference replaced by it.
	 *
	 * `refFor` answers with the reference for a data URL, or with nothing when
	 * there is none: a screenshot whose blob was refused stays inline, so the
	 * stored audit is self-sufficient for everything the evidence store does not
	 * hold. A reference already in place is kept. Ids used are added to
	 * `usedIds` when one is supplied, which is what the sweep reads.
	 *
	 * Pure: the argument is never modified.
	 */
	function externaliseScreenshots(value, refFor, usedIds) {
		const lookup = typeof refFor === 'function' ? refFor : () => '';
		return mapStringLeaves(value, leaf => {
			if (isScreenshotRef(leaf)) {
				if (usedIds) usedIds.add(screenshotRefId(leaf));
				return leaf;
			}
			if (!isDataUrl(leaf)) return leaf;
			const ref = lookup(leaf.trim());
			// Only a well-formed reference may enter the stored audit. Anything
			// else names a blob that could never be looked up again, and the
			// data URL in hand is the safer thing to store.
			if (!isScreenshotRef(ref)) return leaf;
			if (usedIds) usedIds.add(screenshotRefId(ref));
			return ref;
		});
	}

	/**
	 * The inverse: every reference replaced by the data URL behind it.
	 *
	 * A reference with no data URL behind it becomes an empty string. An export
	 * is one self-contained file and a reference means nothing outside the
	 * browser that wrote it, so a reference can never be the thing that ships.
	 * What was lost that way is counted into `report`, so the interface can say
	 * how much rather than shipping gaps quietly: `missing` counts the places an
	 * unresolved reference stood, `missingIds` holds the screenshots behind
	 * them. One screenshot used on three findings is three places and one
	 * screenshot, so copy that says "screenshots" counts the ids.
	 *
	 * Pure: the argument is never modified.
	 */
	function inlineScreenshots(value, dataUrlFor, report) {
		const lookup = typeof dataUrlFor === 'function' ? dataUrlFor : () => '';
		return mapStringLeaves(value, leaf => {
			if (!isScreenshotRef(leaf)) return leaf;
			const id = screenshotRefId(leaf);
			const dataUrl = lookup(id);
			if (typeof dataUrl === 'string' && dataUrl) return dataUrl;
			if (report) {
				report.missing = (Number(report.missing) || 0) + 1;
				if (!(report.missingIds instanceof Set)) report.missingIds = new Set();
				report.missingIds.add(id);
			}
			return '';
		});
	}

	/** Every distinct data URL in a structure: the retention worklist. */
	function collectScreenshotDataUrls(value, into) {
		const found = into || new Set();
		forEachStringLeaf(value, leaf => {
			if (isDataUrl(leaf)) found.add(leaf.trim());
		});
		return found;
	}

	/** Every distinct reference id in a structure: the sweep's reachable set. */
	function collectScreenshotRefs(value, into) {
		const found = into || new Set();
		forEachStringLeaf(value, leaf => {
			if (isScreenshotRef(leaf)) found.add(screenshotRefId(leaf));
		});
		return found;
	}

	function formatBytes(bytes) {
		const value = Number(bytes) || 0;
		if (value < 1024) return `${value} bytes`;
		if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
		if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
		return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
	}

	/**
	 * Classify how close the audit is to the storage budget.
	 *
	 * `writeFailed` is authoritative: if the browser has already refused a
	 * write, the level is full whatever the measured ratio says, because our
	 * quota figure is only an estimate and the engine's answer is not.
	 */
	function assess(input) {
		const options = input || {};
		const usedBytes = Math.max(0, Number(options.usedBytes) || 0);
		const quotaBytes = Math.max(1, Number(options.quotaBytes) || ESTIMATED_QUOTA_BYTES);
		const ratio = usedBytes / quotaBytes;
		const percent = Math.min(100, Math.round(ratio * 100));

		let level = LEVELS.OK;
		if (options.writeFailed) level = LEVELS.FULL;
		else if (ratio >= CRITICAL_RATIO) level = LEVELS.CRITICAL;
		else if (ratio >= WARNING_RATIO) level = LEVELS.WARNING;

		return {
			level,
			ratio,
			percent,
			usedBytes,
			quotaBytes,
			headroomBytes: Math.max(0, quotaBytes - usedBytes),
			shouldPromptCheckpoint: level !== LEVELS.OK,
			message: messageFor(level, percent, usedBytes, quotaBytes),
		};
	}

	/**
	 * The save-status sentences live in WorkbenchCopy.saveStatus. The page
	 * loads that catalogue before this module and Node callers reach it through
	 * require; it is looked up on each call, so a context that loads the two in
	 * the other order still finds it. Without the catalogue the level has no
	 * sentence and the caller gets ''.
	 */
	function saveStatusCopy() {
		const loaded = typeof globalThis !== 'undefined' ? globalThis.WorkbenchCopy : undefined;
		if (loaded && loaded.saveStatus) return loaded.saveStatus;
		if (typeof module === 'object' && module.exports && typeof require === 'function') {
			return require('./workbench-copy.js').saveStatus;
		}
		return null;
	}

	/** The pill's accessible name for each storage level, from the copy catalogue. */
	function messageFor(level, percent, usedBytes, quotaBytes) {
		const copy = saveStatusCopy();
		if (!copy) return '';
		const used = formatBytes(usedBytes);
		const quota = formatBytes(Math.max(1, Number(quotaBytes) || ESTIMATED_QUOTA_BYTES));
		switch (level) {
			case LEVELS.FULL: return copy.storageFull;
			case LEVELS.CRITICAL: return copy.storageCritical(percent, used, quota);
			case LEVELS.WARNING: return copy.storageWarning(percent, used, quota);
			default: return '';
		}
	}

	/**
	 * The evidence store's own state.
	 *
	 * It speaks only when a blob write has actually been refused. An origin's
	 * IndexedDB budget runs to tens of gigabytes and is shared with every other
	 * backend, so a percentage of it says nothing useful about how much
	 * screenshot evidence an audit has room for. The engine refusing a write
	 * is the one signal that is never an estimate, and it is the only one this
	 * assessment reports.
	 */
	function assessEvidence(input) {
		const options = input || {};
		const writeFailed = !!options.writeFailed;
		const level = writeFailed ? LEVELS.FULL : LEVELS.OK;
		return {
			level,
			writeFailed,
			shouldPromptCheckpoint: level !== LEVELS.OK,
			message: evidenceMessageFor(level),
		};
	}

	/** Accessible name for the save-status pill while the evidence store is full. */
	function evidenceMessageFor(level) {
		const copy = saveStatusCopy();
		if (!copy) return '';
		switch (level) {
			case LEVELS.FULL: return copy.screenshotsFull;
			default: return '';
		}
	}

	/** Short label for the save-status pill, which is width-constrained. */
	function evidenceShortLabelFor(level) {
		switch (level) {
			case LEVELS.FULL: return 'Screenshots full';
			default: return '';
		}
	}

	/**
	 * A stored audit named screenshots the evidence store could not return.
	 *
	 * The audit's text is unaffected, so the message places the loss precisely
	 * and points at the two things that recover it: an earlier export, and
	 * re-adding the evidence. Returns '' when nothing is missing.
	 */
	function missingScreenshotsMessage(count) {
		const total = Math.max(0, Number(count) || 0);
		if (!total) return '';
		const subject = total === 1 ? '1 screenshot' : `${total} screenshots`;
		return `${subject} stored in this browser could not be read. The rest of the audit is unchanged, and an export made earlier still holds the evidence. Add the missing screenshots again where they are needed.`;
	}

	/** The same fact at export time: what the file does not contain. */
	function missingScreenshotExportText(count) {
		const total = Math.max(0, Number(count) || 0);
		if (!total) return '';
		const subject = total === 1 ? '1 screenshot' : `${total} screenshots`;
		const pronoun = total === 1 ? 'it is' : 'they are';
		return `${subject} could not be read, so ${pronoun} not in this file. The rest of the audit is complete.`;
	}

	/**
	 * Detail sentence for a refused import: how much the merged audit needs
	 * against what the estimate says the store has free. Appended to the
	 * import-failure copy so the auditor can see the actual gap rather than
	 * only that a limit exists. Returns '' when there is nothing to report.
	 */
	function importSizeDetail(input) {
		const options = input || {};
		const requiredBytes = Math.max(0, Number(options.requiredBytes) || 0);
		const freeBytes = Math.max(0, Number(options.freeBytes) || 0);
		if (!requiredBytes) return '';
		return `Storing this audit needs about ${formatBytes(requiredBytes)} – browser storage for this site has about ${formatBytes(freeBytes)} free.`;
	}

	// The format of the audit as it sits in browser storage, which is not the
	// export schema: an export is stamped by WorkbenchAuditSchema with the
	// lowest schema version its content needs, while this number names the
	// shape of the stored record, so a later build can tell what wrote it.
	const STORED_AUDIT_FORMAT_KEY = 'storageFormatVersion';
	const STORED_AUDIT_FORMAT_VERSION = 1;
	function isPlainRecord(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	/**
	 * The stored form of an audit: a shallow copy carrying the current format
	 * version. Anything that is not a plain object is returned unchanged.
	 * Pure: the argument is never modified.
	 */
	function stampStoredAudit(data) {
		if (!isPlainRecord(data)) return data;
		return Object.assign({}, data, { [STORED_AUDIT_FORMAT_KEY]: STORED_AUDIT_FORMAT_VERSION });
	}

	/**
	 * Read a stored audit back into the in-memory model.
	 *
	 * Keep the stored version separate from the editable audit.
	 */
	function readStoredAudit(stored) {
		if (!isPlainRecord(stored)) return { data: stored, version: 0, newer: false };
		const raw = stored[STORED_AUDIT_FORMAT_KEY];
		const version = Number.isInteger(raw) && raw >= 0 ? raw : 0;
		const data = Object.assign({}, stored);
		delete data[STORED_AUDIT_FORMAT_KEY];
		return { data, version, newer: version > STORED_AUDIT_FORMAT_VERSION };
	}

	// An audit's identity, at the top level of the audit beside its other
	// metadata. `auditId` is created with the audit and never changes, so a
	// copy of the same audit anywhere names it the same way. `revision`
	// counts the audit's saves from 1, so of two copies with one id the one
	// with the higher revision holds the later save. `updatedAt` is the UTC
	// time of the last save; clocks differ between machines, so it is shown
	// and exported, and audits are never ordered or compared by it.
	const AUDIT_ID_KEY = 'auditId';
	const AUDIT_REVISION_KEY = 'revision';
	const AUDIT_UPDATED_KEY = 'updatedAt';

	/**
	 * A version 4 UUID. `randomUUID` exists only in a secure context, and the
	 * Workbench also runs from a file:// address, so the bytes come from
	 * `getRandomValues` when it is missing. `source` is the crypto object to
	 * draw from; without one, the global crypto is used.
	 */
	function newAuditId(source) {
		const random = source || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
		if (random && typeof random.randomUUID === 'function') return random.randomUUID();
		const bytes = new Uint8Array(16);
		if (random && typeof random.getRandomValues === 'function') random.getRandomValues(bytes);
		else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
		bytes[6] = (bytes[6] & 0x0f) | 0x40;
		bytes[8] = (bytes[8] & 0x3f) | 0x80;
		const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
		return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
	}

	// Any id an audit already carries is kept, whatever made it: replacing
	// one would split a single audit into two.
	function hasAuditId(data) {
		return isPlainRecord(data) && typeof data[AUDIT_ID_KEY] === 'string' && data[AUDIT_ID_KEY].trim() !== '';
	}

	function auditRevision(data) {
		const raw = isPlainRecord(data) ? data[AUDIT_REVISION_KEY] : undefined;
		return Number.isInteger(raw) && raw >= 1 ? raw : 1;
	}

	function hasUpdatedAt(data) {
		return isPlainRecord(data) && typeof data[AUDIT_UPDATED_KEY] === 'string' && data[AUDIT_UPDATED_KEY] !== '';
	}

	/**
	 * The identity an audit read from storage or a file carries: its own id,
	 * revision and save time where it has them, and a new id, revision 1 and
	 * `now` where it does not. `assigned` is true when the id was created here,
	 * in which case the caller stores the audit so the id is read back on every
	 * later load rather than made again. Pure: the argument is never modified.
	 */
	function auditIdentity(data, options) {
		const settings = options || {};
		const assigned = !hasAuditId(data);
		return {
			identity: {
				[AUDIT_ID_KEY]: assigned ? newAuditId(settings.random) : data[AUDIT_ID_KEY],
				[AUDIT_REVISION_KEY]: auditRevision(data),
				[AUDIT_UPDATED_KEY]: hasUpdatedAt(data) ? data[AUDIT_UPDATED_KEY] : isoTime(settings.now),
			},
			assigned,
		};
	}

	/**
	 * The identity a save stores. A save counts one revision and stamps its
	 * time. With `keepRevision` the audit is stored as it stands: an import
	 * keeps the file's revision and save time, so the copy in this browser and
	 * the file it came from read as the same save. Pure.
	 */
	function savedIdentity(data, options) {
		const settings = options || {};
		const { identity } = auditIdentity(data, settings);
		if (settings.keepRevision) return identity;
		identity[AUDIT_REVISION_KEY] = auditRevision(data) + 1;
		identity[AUDIT_UPDATED_KEY] = isoTime(settings.now);
		return identity;
	}

	/**
	 * A retest is a new audit started from an earlier one. It takes a new id
	 * and revision 1, and names the audit it came from in `baseAuditId`
	 * (left out when that audit has no id). Keeping the base's id would make
	 * the retest a later save of the base, and storing it under that id would
	 * replace the base. Pure.
	 */
	function retestIdentity(base, options) {
		const settings = options || {};
		const identity = {
			[AUDIT_ID_KEY]: newAuditId(settings.random),
			[AUDIT_REVISION_KEY]: 1,
			[AUDIT_UPDATED_KEY]: isoTime(settings.now),
		};
		return hasAuditId(base)
			? { identity, baseAuditId: base[AUDIT_ID_KEY] }
			: { identity };
	}

	function isoTime(now) {
		const date = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
		return date.toISOString();
	}

	// The stored audit and its rolling backup. The names are a compatibility
	// contract and stay the same whichever backend holds them.
	const AUDIT_RECORD_KEY = 'a11yAuditData';
	const AUDIT_BACKUP_KEY = 'a11yAuditData_backup';
	const AUDIT_RECORD_KEYS = Object.freeze([AUDIT_RECORD_KEY, AUDIT_BACKUP_KEY]);
	// Written to localStorage once the database holds the audit. From then on
	// an empty localStorage says nothing about the audit, so a database that
	// cannot be read stops the boot rather than opening an empty audit.
	const AUDIT_STORE_MARKER_KEY = 'a11yAuditStore';
	const AUDIT_STORE_MARKER = 'indexeddb';
	// How long the first read may take before the page says the audit is
	// still loading. The boot keeps waiting for it either way.
	const AUDIT_READ_DEADLINE_MS = 6000;

	function parseRecord(value) {
		try { return JSON.parse(value); } catch (e) { return undefined; }
	}

	function localCopyIsLater(key, localValue, dbValue) {
		if (dbValue === null) return true;
		if (key !== AUDIT_BACKUP_KEY) return false;
		const local = parseRecord(localValue);
		const held = parseRecord(dbValue);
		return isPlainRecord(local) && isPlainRecord(held) && Number(local.at) > Number(held.at);
	}

	/**
	 * The stored audit and its backup, in IndexedDB where the browser allows it
	 * and in localStorage where it does not.
	 *
	 * localStorage holds about 5 MiB per site, which screenshot-heavy audits
	 * outgrow; IndexedDB's budget is a share of the disk. Reads stay
	 * synchronous: open() reads both records once, and getItem answers from
	 * that copy. setItem and removeItem change the copy at once and reach the
	 * database in the background, the latest value per key, one transaction at
	 * a time, so a burst of saves writes once. A refused write puts the copy
	 * back to what the database holds, as a refused localStorage write would.
	 *
	 * `db` is { read(keys), write(entries) }, or null where there is no
	 * database. read resolves to an object of the stored strings. write stores
	 * every entry in one transaction, null deleting its key, and rejects unless
	 * that transaction committed. `local` is a Storage. `onWrite` hears every
	 * background write as { ok, keys, error }.
	 *
	 * Without a database, or when open() cannot use it, every call goes
	 * straight to localStorage and behaves exactly as localStorage does,
	 * throwing included. When open() resolves `unreadable`, reads answer null
	 * and writes reach neither store.
	 */
	function createAuditRecords(options) {
		const settings = options || {};
		const local = settings.local || null;
		const onWrite = typeof settings.onWrite === 'function' ? settings.onWrite : () => {};
		const cache = new Map();
		const committed = new Map();
		const waiting = new Map();
		let db = null;
		let unreadable = false;
		let draining = false;
		let drained = Promise.resolve();

		function readLocal(key) {
			try { return local ? local.getItem(key) : null; } catch (e) { return null; }
		}

		/**
		 * Move a fallback audit into an empty database. Only a newer backup
		 * can replace an existing record.
		 *
		 * A localStorage copy is removed only once the database has committed it
		 * and reads it back identical. Resolves to the backend in use and what
		 * moved, with the error when something failed.
		 *
		 * Before the marker is written the audit may live only in localStorage,
		 * so a read, write or check that fails keeps the session there. Once
		 * the marker is written the database holds the audit: a read that fails
		 * resolves with `unreadable` and every later call does nothing, and a
		 * move that fails leaves the localStorage copy where it is while the
		 * database's copies stay in use.
		 */
		async function open() {
			if (!settings.db) return { backend: backend(), moved: [] };
			const marked = readLocal(AUDIT_STORE_MARKER_KEY) === AUDIT_STORE_MARKER;
			let held;
			try {
				held = (await settings.db.read(AUDIT_RECORD_KEYS.slice())) || {};
			} catch (error) {
				if (marked) unreadable = true;
				return { backend: backend(), moved: [], error, unreadable };
			}
			// An unreadable audit must stay in its original store for recovery.
			const localAudit = readLocal(AUDIT_RECORD_KEY);
			const databaseAudit = held[AUDIT_RECORD_KEY];
			const damaged = raw => typeof raw === 'string' && settings.readable && !settings.readable(parseRecord(raw));
			const localDamaged = damaged(localAudit);
			const databaseDamaged = damaged(databaseAudit);
			if (databaseDamaged && localAudit !== null && !localDamaged) {
				return { backend: backend(), moved: [], damaged: databaseAudit };
			}
			if (databaseDamaged || (localDamaged && databaseAudit == null)) {
				unreadable = true;
				return { backend: backend(), moved: [], unreadable, damaged: databaseAudit ?? localAudit,
					backup: held[AUDIT_BACKUP_KEY] ?? readLocal(AUDIT_BACKUP_KEY) };
			}
			// Tabs using different stores can advance independently. Keep a differing
			// fallback copy in localStorage for download alongside the database copy.
			// With no audit in the database there is nothing to conflict with, so the
			// localStorage copy moves in.
			const separate = localAudit !== null && databaseAudit != null && localAudit !== databaseAudit;
			const stored = new Map();
			const chosen = new Map();
			const moving = {};
			const redundant = [];
			AUDIT_RECORD_KEYS.forEach(key => {
				const dbValue = typeof held[key] === 'string' ? held[key] : null;
				const localValue = key === AUDIT_RECORD_KEY ? localAudit : readLocal(key);
				if (dbValue !== null) stored.set(key, dbValue);
				if (!separate && localValue !== null && localValue === dbValue) redundant.push(key);
				if (!separate && localValue !== null && localValue !== dbValue && localCopyIsLater(key, localValue, dbValue)) {
					moving[key] = localValue;
					chosen.set(key, localValue);
				} else if (dbValue !== null) {
					chosen.set(key, dbValue);
				}
			});
			let moved = Object.keys(moving);
			let error = separate && marked
				? Object.assign(new Error('Separate audit in localStorage'), { separateAudit: true }) : null;
			if (moved.length) {
				try {
					await settings.db.write(moving);
					const check = await settings.db.read(moved);
					if (!check || moved.some(key => check[key] !== moving[key])) {
						throw new Error('The audit read back from IndexedDB differs from the copy written.');
					}
				} catch (moveError) {
					if (!marked) return { backend: backend(), moved: [], error: moveError };
					// What the database held before the move is still what it
					// holds, so that is what this session reads.
					error = moveError;
					moved.forEach(key => {
						if (stored.has(key)) chosen.set(key, stored.get(key));
						else chosen.delete(key);
					});
					moved = [];
				}
			}
			// Verified, so the localStorage copies are now duplicates. A
			// removal that fails leaves a duplicate, which the next load
			// recognises and removes.
			moved.concat(redundant).forEach(key => {
				// Another tab may have saved while the database was committing.
				try { if (local && readLocal(key) === chosen.get(key)) local.removeItem(key); } catch (e) {}
			});
			try { if (local) local.setItem(AUDIT_STORE_MARKER_KEY, AUDIT_STORE_MARKER); } catch (e) {}
			chosen.forEach((value, key) => {
				cache.set(key, value);
				committed.set(key, value);
			});
			db = settings.db;
			return error ? { backend: backend(), moved, error } : { backend: backend(), moved };
		}

		function backend() {
			return db ? 'indexeddb' : 'localstorage';
		}

		function getItem(key) {
			if (unreadable) return null;
			if (!db) return local ? local.getItem(key) : null;
			return cache.has(key) ? cache.get(key) : null;
		}

		function setItem(key, value) {
			if (unreadable) return;
			if (!db) {
				if (local) local.setItem(key, value);
				return;
			}
			const text = String(value);
			cache.set(key, text);
			waiting.set(key, text);
			drain();
		}

		function removeItem(key) {
			if (unreadable) return;
			if (!db) {
				if (local) local.removeItem(key);
				return;
			}
			cache.delete(key);
			waiting.set(key, null);
			drain();
		}

		// The flag is cleared in the same turn the queue is found empty, so a
		// setItem arriving after that always starts a new drain.
		function drain() {
			if (draining) return;
			draining = true;
			drained = (async () => {
				// What a waiting caller hears is where every key it wrote ended
				// up: a key refused in one batch and stored in the next is stored.
				const refused = new Map();
				const touched = new Set();
				const outcomes = new Map();
				const recordSuccess = (key, value) => {
					if (value === null) committed.delete(key);
					else committed.set(key, value);
					refused.delete(key);
					outcomes.set(key, { ok: true, error: null });
				};
				const recordFailure = (key, error) => {
					if (!waiting.has(key)) {
						if (committed.has(key)) cache.set(key, committed.get(key));
						else cache.delete(key);
					}
					refused.set(key, error);
					outcomes.set(key, { ok: false, error });
				};
				try {
					while (waiting.size) {
						const entries = {};
						waiting.forEach((value, key) => { entries[key] = value; });
						waiting.clear();
						const keys = Object.keys(entries);
						keys.forEach(key => touched.add(key));
						try {
							await db.write(entries);
							keys.forEach(key => recordSuccess(key, entries[key]));
							try { onWrite({ ok: true, keys, error: null }); } catch (e) {}
						} catch (error) {
							// As in localStorage, a refused multi-key batch is retried
							// per key so one failing entry (for instance an oversized
							// backup) does not drop unrelated keys in the same turn.
							if (keys.length > 1 && !error?.connectionLost) {
								for (const key of keys) {
									try {
										await db.write({ [key]: entries[key] });
										recordSuccess(key, entries[key]);
										try { onWrite({ ok: true, keys: [key], error: null }); } catch (e) {}
									} catch (keyError) {
										recordFailure(key, keyError);
										try { onWrite({ ok: false, keys: [key], error: keyError }); } catch (e) {}
									}
								}
							} else {
								keys.forEach(key => recordFailure(key, error));
								try { onWrite({ ok: false, keys, error }); } catch (e) {}
							}
						}
					}
				} finally {
					draining = false;
				}
				return {
					ok: refused.size === 0,
					keys: Array.from(touched),
					outcomes: Object.fromEntries(outcomes),
					error: refused.size ? refused.values().next().value : null,
				};
			})();
		}

		/**
		 * A promise of the last write's outcome while a write is waiting or in
		 * flight, and null when there is none, so a caller with nothing to wait
		 * for carries on in the same turn.
		 */
		function pending() {
			return draining ? drained : null;
		}

		function isPending(key) {
			return waiting.has(key) || cache.get(key) !== committed.get(key);
		}

		/**
		 * Whether `key` is stored as last written: false only when the write
		 * in flight refused that key. The other keys written beside it do
		 * not count, so a refused backup never reports a stored audit as lost.
		 */
		async function settled(key) {
			const result = await pending();
			const outcome = result && result.outcomes[key];
			return outcome ? outcome.ok : true;
		}

		return Object.freeze({ open, backend, getItem, setItem, removeItem, pending, isPending, settled });
	}

	/** Short label for the save-status pill, which is width-constrained. */
	function shortLabelFor(level) {
		switch (level) {
			case LEVELS.FULL: return 'Browser storage full';
			case LEVELS.CRITICAL: return 'Storage nearly full';
			case LEVELS.WARNING: return 'Storage filling up';
			default: return '';
		}
	}

	return Object.freeze({
		ESTIMATED_QUOTA_BYTES,
		SCREENSHOT_REF_PREFIX,
		STORED_AUDIT_FORMAT_KEY,
		STORED_AUDIT_FORMAT_VERSION,
		stampStoredAudit,
		readStoredAudit,
		AUDIT_ID_KEY,
		AUDIT_REVISION_KEY,
		AUDIT_UPDATED_KEY,
		newAuditId,
		auditIdentity,
		savedIdentity,
		retestIdentity,
		AUDIT_RECORD_KEYS,
		AUDIT_STORE_MARKER_KEY,
		AUDIT_STORE_MARKER,
		AUDIT_READ_DEADLINE_MS,
		createAuditRecords,
		byteLength,
		measure,
		stripEmbeddedImages,
		screenshotRef,
		isScreenshotRef,
		screenshotRefId,
		externaliseScreenshots,
		inlineScreenshots,
		collectScreenshotDataUrls,
		collectScreenshotRefs,
		formatBytes,
		assess,
		assessEvidence,
		messageFor,
		evidenceMessageFor,
		missingScreenshotsMessage,
		missingScreenshotExportText,
		importSizeDetail,
		shortLabelFor,
		evidenceShortLabelFor,
	});
}));
