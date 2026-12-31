/* Auditpad Workbench audits kept in this browser beside the open one.

   The open audit stays under the keys it has always had. Every other audit
   is shelved: one record in the audit database's key-value store, under a
   key made of the library prefix and a random slot. The slot is never the
   audit's id, because an imported audit keeps the id of the file it came
   from, so two shelved audits can share one.

   A shelved record carries the stored audit string exactly as it was
   stored, with screenshots still as references, so the screenshot store
   keeps holding every audit's images and the sweep keeps every shelved
   reference reachable. Beside it travel the step position, the two
   timestamps, the auto-save file handle and a summary the audits page lists.

   Opening a shelved audit, or starting a new one, writes in an order where
   a failure at any step leaves a duplicate and never a loss: the open audit
   is shelved first, the chosen audit is written into the open keys next,
   and only once that has committed is the chosen record deleted.

   Pure, apart from switchAudit, which runs those steps through the calls
   its host supplies, so it runs in Node against stand-ins. UMD: browser
   global `WorkbenchLibrary`, module in Node. WorkbenchStorage is an
   optional dependency, looked up on each call. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchLibrary = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const KEY_PREFIX = 'library:';
	// Every shelved key sorts between these two, so one key range reads or
	// deletes them all.
	const KEY_LOWER = KEY_PREFIX;
	const KEY_UPPER = `${KEY_PREFIX}￿`;

	function storageModule() {
		const loaded = typeof globalThis !== 'undefined' ? globalThis.WorkbenchStorage : undefined;
		if (loaded) return loaded;
		if (typeof module === 'object' && module.exports && typeof require === 'function') {
			try { return require('./workbench-storage.js'); } catch (e) { return null; }
		}
		return null;
	}

	function isSlotKey(key) {
		return typeof key === 'string' && key.startsWith(KEY_PREFIX) && key.length > KEY_PREFIX.length;
	}

	/** A key no other shelved audit holds. `random` is the crypto object to draw from. */
	function newSlotKey(random) {
		const source = random || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
		const bytes = new Uint8Array(12);
		if (source && typeof source.getRandomValues === 'function') source.getRandomValues(bytes);
		else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
		return KEY_PREFIX + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
	}

	function text(value) {
		return typeof value === 'string' ? value.trim() : '';
	}

	function count(value) {
		const number = Number(value);
		return Number.isInteger(number) && number >= 0 ? number : 0;
	}

	function parseAudit(audit) {
		if (typeof audit !== 'string' || !audit) return null;
		try {
			const parsed = JSON.parse(audit);
			return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
		} catch (e) {
			return null;
		}
	}

	/**
	 * What the audits page shows for an audit, and what a later search reads.
	 * `progress` is { done, total } sections and the number of failing
	 * checks, counted by the page from the audit while it was open. Pure.
	 */
	function summarise(audit, progress) {
		const data = audit && typeof audit === 'object' ? audit : {};
		const details = data.projectDetails && typeof data.projectDetails === 'object' ? data.projectDetails : {};
		const statement = data.statement && typeof data.statement === 'object' ? data.statement : {};
		const sections = progress || {};
		return {
			auditId: text(data.auditId),
			title: text(details['project-title']),
			site: text(details['project-url']),
			organisation: text(statement.organisationName),
			department: text(details['tester-department']),
			updatedAt: text(data.updatedAt),
			sectionsDone: count(sections.done),
			sectionsTotal: count(sections.total),
			failing: count(sections.failing),
		};
	}

	// Folded for matching: lower case, accents dropped and any run of white
	// space read as one space, so "Cafe" finds "Café".
	function searchText(value) {
		return String(value === undefined || value === null ? '' : value)
			.normalize('NFD')
			.replace(/[̀-ͯ]/g, '')
			.toLowerCase()
			.replace(/\s+/g, ' ')
			.trim();
	}

	/**
	 * Whether a summary holds every word of `query` somewhere in its title,
	 * site, organisation or department. An empty query matches every audit.
	 * Pure.
	 */
	function matchesSearch(summary, query) {
		const words = searchText(query).split(' ').filter(Boolean);
		if (!words.length) return true;
		const source = summary || {};
		const haystack = searchText([source.title, source.site, source.organisation, source.department].join(' '));
		return words.every(word => haystack.includes(word));
	}

	/** The screenshot ids an audit string names, or null when it cannot be read. */
	function auditRefIds(audit) {
		const storage = storageModule();
		const data = parseAudit(audit);
		if (!data || !storage) return null;
		return Array.from(storage.collectScreenshotRefs(data));
	}

	/**
	 * The shelved record of the open audit as it is stored, or null when there
	 * is nothing stored to keep: an audit nobody has changed was never written,
	 * and shelving it would list an empty audit. `open` holds the stored
	 * strings ({ audit, guided, lastModified, lastExport }) and the auto-save
	 * handle; the audit string is kept byte for byte. Pure.
	 */
	function shelvedRecord(open, progress) {
		const source = open || {};
		const data = parseAudit(source.audit);
		if (!data) return null;
		const refs = auditRefIds(source.audit);
		return {
			summary: summarise(data, progress),
			refs: refs || [],
			audit: source.audit,
			guided: typeof source.guided === 'string' ? source.guided : null,
			lastModified: typeof source.lastModified === 'string' ? source.lastModified : null,
			lastExport: typeof source.lastExport === 'string' ? source.lastExport : null,
			autosaveHandle: source.autosaveHandle || null,
		};
	}

	function isRecord(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value)
			&& typeof value.audit === 'string' && !!parseAudit(value.audit);
	}

	/**
	 * The shelved audits the page lists, latest change first. `entries` is
	 * [{ key, value }] as read from the store. The record in `openSlot`, the
	 * slot the open audit came from, is left out: it is a copy of the audit
	 * already open, left by a switch whose delete did not land, and the next
	 * shelve writes over it. Records that only share the open audit's id are
	 * listed, because an imported file keeps its id and both copies are kept.
	 * Pure.
	 */
	const SUMMARY_STRINGS = ['auditId', 'title', 'site', 'organisation', 'department', 'updatedAt'];
	const SUMMARY_COUNTS = ['sectionsDone', 'sectionsTotal', 'failing'];
	function hasCompleteSummary(summary) {
		if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return false;
		return SUMMARY_STRINGS.every(key => typeof summary[key] === 'string')
			&& SUMMARY_COUNTS.every(key => typeof summary[key] === 'number' && Number.isFinite(summary[key]) && summary[key] >= 0);
	}

	function listEntries(entries, openSlot) {
		const listed = [];
		for (const entry of (Array.isArray(entries) ? entries : [])) {
			if (!entry || !isSlotKey(entry.key) || entry.key === openSlot) continue;
			const value = entry.value;
			if (!value || typeof value !== 'object' || Array.isArray(value)
				|| typeof value.audit !== 'string' || !value.audit) continue;
			let summary;
			if (hasCompleteSummary(value.summary)) {
				summary = Object.assign({}, value.summary);
			} else {
				const parsed = parseAudit(value.audit);
				if (!parsed) continue;
				const stored = value.summary && typeof value.summary === 'object' && !Array.isArray(value.summary)
					? value.summary : null;
				summary = Object.assign(summarise(parsed, null), stored || {});
			}
			listed.push({ key: entry.key, summary });
		}
		listed.sort((a, b) => {
			const at = Date.parse(a.summary.updatedAt) || 0;
			const bt = Date.parse(b.summary.updatedAt) || 0;
			if (at !== bt) return bt - at;
			return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
		});
		return listed;
	}

	/**
	 * Every screenshot id a shelved audit names, added to `into`. Resolves to
	 * null when any record cannot be read, because a sweep that cannot see
	 * every shelved audit cannot tell an orphan from a shelved screenshot.
	 * Pure.
	 */
	function reachableRefs(entries, into) {
		const found = into || new Set();
		const list = Array.isArray(entries) ? entries : [];
		for (const entry of list) {
			if (!entry || !isSlotKey(entry.key)) continue;
			const value = entry.value;
			const ids = value && typeof value === 'object' ? auditRefIds(value.audit) : null;
			if (!ids) return null;
			ids.forEach(id => found.add(id));
			if (Array.isArray(value.refs)) value.refs.forEach(id => { if (typeof id === 'string' && id) found.add(id); });
		}
		return found;
	}

	/** The host part of a site address, or the address as typed when it is not a URL. */
	function siteLabel(address) {
		const raw = text(address);
		if (!raw) return '';
		try {
			const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
			return url.host || raw;
		} catch (e) {
			return raw;
		}
	}

	/** Whether `updatedAt` fell on the same local day as `now`, with its date; null when unreadable. */
	function changedOn(updatedAt, now) {
		const at = Date.parse(text(updatedAt));
		if (!Number.isFinite(at)) return null;
		const date = new Date(at);
		const today = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
		const sameDay = date.getFullYear() === today.getFullYear()
			&& date.getMonth() === today.getMonth()
			&& date.getDate() === today.getDate();
		return { today: sameDay, sameYear: date.getFullYear() === today.getFullYear(), date };
	}

	/**
	 * The file an audit's copy takes in the folder the person picked: its
	 * title as a readable slug and the start of its id, so a copy keeps one
	 * name from save to save and two audits of one title never share a file.
	 * Pure.
	 */
	function folderFileName(title, auditId) {
		const slug = searchText(title).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'audit';
		const short = text(auditId).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
		return `${slug}${short ? `-${short}` : ''}.json`;
	}

	/** An audit's id, revision and save time, read from its stored or exported form. */
	function saveOf(audit) {
		const data = audit && typeof audit === 'object' ? audit : {};
		const revision = Number(data.revision);
		return {
			auditId: text(data.auditId),
			revision: Number.isInteger(revision) && revision >= 1 ? revision : 1,
			updatedAt: text(data.updatedAt),
		};
	}

	/**
	 * What bringing audits back from a folder does with each file that read as
	 * an audit. `stored` is the save ({ auditId, revision, updatedAt }) of
	 * every audit this browser keeps, the open one included; `found` is the
	 * save of each file, with its `name`.
	 *
	 * Of several files of one audit – a sync client's conflict copy, a file
	 * left under an older title – only the latest save counts and the rest
	 * are `copies`. A file whose audit is not kept here is added. One that is
	 * kept goes `beside` the copy here when it holds a later revision, or the
	 * same revision from another save, as two machines editing one audit
	 * produce: both are then listed and neither is written over, so no save
	 * is lost whichever one the person keeps. Any other file holds a save
	 * already here and is `present`. Revisions decide, because clocks differ
	 * between machines; the save time only tells copies of one revision
	 * apart. Pure.
	 *
	 * Returns { add: [file], beside: [file], present, copies }.
	 */
	function planFolderRestore(stored, found) {
		const kept = new Map();
		(Array.isArray(stored) ? stored : []).forEach(item => {
			const save = saveOf(item);
			if (!save.auditId) return;
			if (!kept.has(save.auditId)) kept.set(save.auditId, []);
			kept.get(save.auditId).push(save);
		});
		const later = (a, b) => {
			if (a.revision !== b.revision) return a.revision > b.revision;
			if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
			// The shortest name is the one written last under the audit's own
			// name; a conflict copy adds to it.
			if (a.name.length !== b.name.length) return a.name.length < b.name.length;
			return a.name < b.name;
		};
		const latest = new Map();
		const loose = [];
		let copies = 0;
		(Array.isArray(found) ? found : []).forEach(item => {
			if (!item) return;
			const file = Object.assign({}, item, saveOf(item), { name: text(item.name) });
			// A file without an id names no audit to match, so it is added.
			if (!file.auditId) {
				loose.push(file);
				return;
			}
			const held = latest.get(file.auditId);
			if (!held) latest.set(file.auditId, file);
			else {
				copies += 1;
				if (later(file, held)) latest.set(file.auditId, file);
			}
		});
		const plan = { add: loose, beside: [], present: 0, copies };
		latest.forEach(file => {
			const saves = kept.get(file.auditId);
			if (!saves) {
				plan.add.push(file);
				return;
			}
			const top = Math.max(...saves.map(save => save.revision));
			const same = saves.some(save => save.revision === file.revision && save.updatedAt === file.updatedAt);
			if (!same && file.revision >= top) plan.beside.push(file);
			else plan.present += 1;
		});
		const byName = (a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0));
		plan.add.sort(byName);
		plan.beside.sort(byName);
		return plan;
	}

	/**
	 * Shelve the open audit and open `target` ({ key, record }) in its place,
	 * or start an empty audit when `target` is null. A target without a key is
	 * an audit arriving from a file: it is opened and there is no record to
	 * delete. Resolves to { ok } or { ok: false, reason }, reason being
	 * 'refused', 'unsaved', 'unreadable', 'shelve-failed' or 'open-failed'.
	 *
	 * The host supplies each step:
	 *   mayWrite()                 this tab may write the stored audit now
	 *   settle()                   writes a waiting save; resolves true once storage holds it
	 *   blockWrites(), allowWrites()  stop and restart this tab's own writes
	 *   readOpen()                 resolves to the open audit's stored strings,
	 *                              its auto-save handle, the slot it was opened
	 *                              from and its { done, total } progress
	 *   writeRecord(key, record)   resolves true once the record has committed
	 *   openRecord(record, open, key)  writes record into the open keys, noting
	 *                              `key` as its slot, or clears them for null, and
	 *                              resolves true once committed; on false the
	 *                              open keys are as `open` left them
	 *   deleteRecord(key)          resolves true once the record is gone
	 *   reload()                   reloads the page onto the open keys
	 *   newKey()                   optional: a fresh shelved key
	 *
	 * The open audit goes back to the slot it was opened from, so a copy a
	 * failed delete left there is replaced rather than listed twice. An audit
	 * that came from a file has no slot and takes a fresh one, so an import of
	 * an id already shelved keeps both.
	 *
	 * Writes stop before anything is read and stay stopped through the reload,
	 * so nothing this tab still had waiting can land on the switched keys.
	 */
	async function switchAudit(host, target) {
		if (target && ((target.key !== undefined && target.key !== null && !isSlotKey(target.key)) || !isRecord(target.record))) {
			return { ok: false, reason: 'unreadable' };
		}
		const targetKey = target && isSlotKey(target.key) ? target.key : null;
		if (!host.mayWrite()) return { ok: false, reason: 'refused' };
		if (!(await host.settle())) return { ok: false, reason: 'unsaved' };
		host.blockWrites();
		const fail = reason => {
			host.allowWrites();
			return { ok: false, reason };
		};
		let open;
		try {
			open = await host.readOpen();
		} catch (e) {
			return fail('shelve-failed');
		}
		// Without a readable answer the open audit's state is unknown, and
		// opening another audit over it could be its only copy going.
		if (!open || typeof open !== 'object') return fail('shelve-failed');
		const shelved = shelvedRecord(open, open.progress);
		if (open.audit && !shelved) return fail('shelve-failed');
		let shelvedKey = null;
		if (shelved) {
			// Never the chosen audit's own slot: writing there would overwrite
			// the audit about to be opened, and its delete would then take the
			// only copy of the one shelved.
			const ownSlot = isSlotKey(open.slot) && open.slot !== targetKey ? open.slot : null;
			shelvedKey = ownSlot || (typeof host.newKey === 'function' ? host.newKey() : newSlotKey());
			let written = false;
			try { written = await host.writeRecord(shelvedKey, shelved); } catch (e) { written = false; }
			if (!written) return fail('shelve-failed');
		}
		let opened = false;
		let threw = false;
		try { opened = await host.openRecord(target ? target.record : null, open, targetKey); } catch (e) { opened = false; threw = true; }
		if (!opened) {
			// A refusal leaves the open keys as they were, so the copy just
			// shelved is a duplicate of the audit still open. After a throw the
			// open keys are unknown and the copy stays.
			if (shelvedKey && !threw) {
				try { await host.deleteRecord(shelvedKey); } catch (e) {}
			}
			return fail('open-failed');
		}
		// The chosen audit is now in the open keys, so its record is a
		// duplicate. It is deleted only while this tab still holds the audit:
		// a tab that lost it meanwhile may have been switched by another, and a
		// duplicate left behind is replaced when this audit is next shelved.
		if (targetKey && host.mayWrite()) {
			try { await host.deleteRecord(targetKey); } catch (e) {}
		}
		host.reload();
		return { ok: true };
	}

	return Object.freeze({
		KEY_PREFIX,
		KEY_LOWER,
		KEY_UPPER,
		isSlotKey,
		newSlotKey,
		summarise,
		searchText,
		matchesSearch,
		shelvedRecord,
		isRecord,
		listEntries,
		reachableRefs,
		siteLabel,
		changedOn,
		folderFileName,
		saveOf,
		planFolderRestore,
		switchAudit,
	});
}));
