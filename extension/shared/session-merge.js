/* Auditpad Scanner: the one rule for writing a session back.

   The stored session has two writers: the worker, which records scan results,
   and the panel, which records what the auditor types. Both read the whole
   object and both write the whole object, so without a rule the write that
   lands second replaces everything the first one recorded: a guided note
   typed during a scan, or the scan's findings, lost with no error.

   The rule is a three-way merge against the copy the writer started from.
   Take a snapshot when the session is read; at write time, re-read the store
   and, for every field the writer did not touch, keep whatever is there now.
   The writer only ever overwrites what it actually changed. Guided answers
   merge one question at a time, because the two writers routinely answer
   different questions in the same moment. Pages merge one page at a time,
   and where both writers changed one page, its scanned states merge record
   by record.

   It asks ScannerGuided for one thing, when both writers logged what people
   can add, and ScannerFinding for what a decision covers, so it still loads
   before both writers. Loadable in the browser
   (global `ScannerSessionMerge`) and in Node. */
(function (root, factory) {
	const mod = factory();
	if (typeof module === 'object' && module.exports) module.exports = mod;
	else root.ScannerSessionMerge = mod;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// Fields whose value is the write itself, never a field to preserve: the
	// revision tag identifies the writer, the timestamp records the write and
	// the count puts the writes in order.
	const WRITE_STAMPS = ['rev', 'updatedAt', 'writes'];

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	// Screenshots sit on the findings as inline data URLs, tens of kilobytes
	// each, and the session is fingerprinted on every read and every save, so
	// serialising their bodies would stall the panel as the audit grows. A data
	// URL changes only by being replaced, never edited in place, so its
	// length and two samples of its body tell one image from another.
	const DATA_URL_MIN_LENGTH = 1024;
	const DATA_URL_SAMPLE_LENGTH = 64;

	function collapseDataUrl(key, value) {
		if (typeof value !== 'string' || value.length < DATA_URL_MIN_LENGTH || !value.startsWith('data:image/')) return value;
		const middle = value.length >> 1;
		return `d${value.length}:${value.slice(middle, middle + DATA_URL_SAMPLE_LENGTH)}:${value.slice(-DATA_URL_SAMPLE_LENGTH)}`;
	}

	// One comparable string per value. `absent` is its own value, so a field
	// that neither writer had is not confused with one holding null, and an
	// unserialisable value compares as null so it always counts as changed.
	function fingerprint(value) {
		if (value === undefined) return 'absent';
		try {
			const text = JSON.stringify(value, collapseDataUrl);
			return text === undefined ? null : `v${text}`;
		} catch (error) {
			return null;
		}
	}

	function fingerprintsOf(source) {
		const map = {};
		Object.keys(isObject(source) ? source : {}).forEach(key => {
			if (WRITE_STAMPS.includes(key)) return;
			map[key] = fingerprint(source[key]);
		});
		return map;
	}

	// Lists merged one item at a time, by what tells their items apart.
	const LISTS = { samplePlan: 'url', parked: 'id' };

	function findingFingerprintsOf(list, idKey = 'id') {
		// A list nobody has started is empty, so everything in it later is new.
		if (list === undefined) return {};
		if (!Array.isArray(list)) return null;
		const map = {};
		for (let i = 0; i < list.length; i++) {
			const item = list[i];
			const id = isObject(item) && typeof item[idKey] === 'string' ? item[idKey] : '';
			if (!id || Object.prototype.hasOwnProperty.call(map, id)) return null;
			map[id] = fingerprint(item);
		}
		return map;
	}

	/* ---- Page states ----
	   A record's identity: its id where it has one, else its label. Labels
	   compare as state-scan.js compares them (NFKC, whitespace collapsed,
	   case folded), repeated here because this module loads before it. */
	function normaliseLabel(text) {
		let value = String(text == null ? '' : text);
		if (typeof value.normalize === 'function') value = value.normalize('NFKC');
		return value.replace(/\s+/g, ' ').trim().toLowerCase();
	}

	function stateKeyOf(record) {
		const source = isObject(record) ? record : {};
		return { id: String(source.id || source.stateId || ''), label: normaliseLabel(source.label) };
	}

	// The same state: equal ids where both records have one, else equal labels.
	function sameState(a, b) {
		if (a.id && b.id) return a.id === b.id;
		return !!a.label && a.label === b.label;
	}

	// The id findings and references use for a record, legacy records included.
	function effectiveStateId(record) {
		const key = stateKeyOf(record);
		return key.id || `manual|${key.label}`;
	}

	function stateKeysOf(pages) {
		const map = {};
		Object.keys(isObject(pages) ? pages : {}).forEach(pageKey => {
			const states = isObject(pages[pageKey]) && Array.isArray(pages[pageKey].states) ? pages[pageKey].states : [];
			map[pageKey] = states.filter(isObject).map(stateKeyOf);
		});
		return map;
	}

	/* The comparison basis: one fingerprint per top-level field, per guided
	   field, per guided answer, per identified finding and per page, with the
	   identity of every page's states. Taken when a session is read, spent
	   when it is written. */
	function snapshot(session) {
		const source = isObject(session) ? session : {};
		const guided = isObject(source.guided) ? source.guided : {};
		return {
			writes: Number(source.writes) || 0,
			fields: fingerprintsOf(source),
			problemDraft: fingerprintsOf(source.problemDraft),
			guided: fingerprintsOf(guided),
			answers: fingerprintsOf(isObject(guided.answers) ? guided.answers : {}),
			findings: findingFingerprintsOf(source.findings),
			peopleContent: findingFingerprintsOf(guided.peopleContent),
			samplePlan: findingFingerprintsOf(source.samplePlan, LISTS.samplePlan),
			parked: findingFingerprintsOf(source.parked, LISTS.parked),
			pages: fingerprintsOf(source.pages),
			tabStopRecordings: fingerprintsOf(source.tabStopRecordings),
			pageStates: stateKeysOf(source.pages),
		};
	}

	function unchanged(baseline, value) {
		const now = fingerprint(value);
		if (now === null) return false;
		return (baseline === undefined ? 'absent' : baseline) === now;
	}

	function shouldSkipField(skip, key) {
		if (!skip) return false;
		if (skip instanceof Set) return skip.has(key);
		return key === skip;
	}

	/* Every field of `stored` the writer left untouched is carried over, and
	   every field the writer left untouched that `stored` has since dropped
	   goes with it. What the writer changed is what the writer keeps. */
	function mergeFields(base, mine, stored, skip) {
		const merged = Object.assign({}, mine);
		Object.keys(stored).forEach(key => {
			if (WRITE_STAMPS.includes(key) || shouldSkipField(skip, key)) return;
			if (unchanged(base[key], mine[key])) merged[key] = stored[key];
		});
		Object.keys(mine).forEach(key => {
			if (WRITE_STAMPS.includes(key) || shouldSkipField(skip, key)) return;
			if (!(key in stored) && key in base && unchanged(base[key], mine[key])) delete merged[key];
		});
		return merged;
	}

	function findingMapOf(list, idKey) {
		if (!Array.isArray(list)) return null;
		const map = new Map();
		for (let i = 0; i < list.length; i++) {
			const item = list[i];
			const id = isObject(item) && typeof item[idKey] === 'string' ? item[idKey] : '';
			if (!id || map.has(id)) return null;
			map.set(id, item);
		}
		return map;
	}

	const PICTURE_FIELD = /^(screenshot|image)/;

	/* One item both writers changed: each field goes to the writer that changed
	   it, and to this one where both did. The item is read back from its own
	   fingerprint, where an image is already in its shortened form.

	   A picture and what is recorded about it (the element, the view, its
	   state) describe one capture, so they move together: from the writer
	   whose picture is new, and from this one where both or neither is. A
	   picture the auditor took again stands over one a scan took. */
	function mergeItem(base, mine, stored) {
		if (typeof base !== 'string' || base === 'absent' || unchanged(base, stored)) return mine;
		const before = JSON.parse(base.slice(1));
		const merged = { ...mine };
		const kept = (key, item) => unchanged(fingerprint(before[key]), item[key]);
		const pictureKept = item => kept('screenshot', item) && kept('image', item);
		const keys = [...new Set([...Object.keys(mine), ...Object.keys(stored)])];
		const pictures = keys.filter(key => PICTURE_FIELD.test(key));
		const storedPicture = !pictureKept(stored) && stored.screenshotRetaken && !mine.screenshotRetaken || pictureKept(mine) && (!pictureKept(stored) || pictures.every(key => kept(key, mine)));
		keys.forEach(key => {
			if (PICTURE_FIELD.test(key) ? !storedPicture : !kept(key, mine)) return;
			if (key in stored) merged[key] = stored[key];
			else delete merged[key];
		});
		return merged;
	}

	const findingRules = () => (typeof ScannerFinding !== 'undefined' ? ScannerFinding : require('./finding.js'));

	/* A finding both writers changed. The decision and its note are separate
	   edits. A no-issue decision covers the occurrences its writer had on
	   screen, so one a scan stored meanwhile is still waiting for a look. */
	function mergeFinding(base, mine, stored) {
		const merged = mergeItem(base, mine, stored);
		// A picture of an element the other writer's scan no longer found.
		if (merged !== mine && merged.screenshot && !findingRules().pictureHasElement(merged)) {
			Object.keys(merged).filter(key => PICTURE_FIELD.test(key)).forEach(key => { delete merged[key]; });
			merged.screenshotState = 'lost';
		}
		if (merged === mine || (!mine.resolution && !stored.resolution)) return merged;
		const before = JSON.parse(base.slice(1));
		const outcomeOf = item => String(item.resolution?.outcome || '');
		const noteOf = item => String(item.resolution?.note || '');
		const pick = read => (read(mine) === read(before) ? read(stored) : read(mine));
		const outcome = pick(outcomeOf);
		const note = pick(noteOf);
		const noteFrom = findingRules().keptNote([mine, stored].find(item => noteOf(item) === note));
		if (!outcome) {
			merged.resolution = note ? { outcome, ...noteFrom } : null;
			return merged;
		}
		const holders = [mine, stored].filter(item => outcomeOf(item) === outcome);
		const resolution = { ...holders[0].resolution };
		delete resolution.noteKeys;
		Object.assign(resolution, noteFrom);
		merged.resolution = resolution;
		if (outcome !== 'no-issue') return merged;
		const { coveredKeysOf, applyNoIssue } = findingRules();
		const earlier = new Set(outcomeOf(before) === outcome ? coveredKeysOf(before) : []);
		const covers = holders.map(item => new Set(coveredKeysOf(item)));
		const keys = [...new Set(covers.flatMap(set => [...set]))]
			.filter(key => !earlier.has(key) || covers.every(set => set.has(key)));
		applyNoIssue(merged, resolution, keys, holders.some(item => item.resolution.pendingSource === 'element') ? 'element' : 'rescan');
		return merged;
	}

	// What people can add is one choice per kind, and a kind's own follow-up
	// answer goes with it.
	function mergeEntry(base, mine, stored) {
		const merged = mergeItem(base, mine, stored);
		if (merged === mine || !Array.isArray(mine.kinds) || !Array.isArray(stored.kinds)) return merged;
		const before = JSON.parse(base.slice(1)).kinds || [];
		const kinds = stored.kinds.filter(kind => mine.kinds.includes(kind) || !before.includes(kind))
			.concat(mine.kinds.filter(kind => !stored.kinds.includes(kind) && !before.includes(kind)));
		if (kinds.length) merged.kinds = kinds;
		if (!merged.kinds.includes('pictures')) merged.pictureText = '';
		return merged;
	}

	/* A picture or a measurement of an item the other writer removed has
	   nothing to belong to. Anything else changed on it is kept with it. */
	function onlyScanned(base, mine) {
		if (typeof base !== 'string' || base === 'absent') return false;
		const before = JSON.parse(base.slice(1));
		return [...new Set([...Object.keys(before), ...Object.keys(mine)])]
			.every(key => PICTURE_FIELD.test(key) || key === 'contrastMeasure' || unchanged(fingerprint(before[key]), mine[key]));
	}

	function mergeFindings(baseMap, mineList, storedList, baseFieldFp, idKey = 'id', mergeOne = mergeItem) {
		if (unchanged(baseFieldFp, mineList)) return storedList;
		if (!isObject(baseMap) || !Array.isArray(mineList) || !Array.isArray(storedList)) return mineList;
		const mineById = findingMapOf(mineList, idKey);
		const storedById = findingMapOf(storedList, idKey);
		if (!mineById || !storedById) return mineList;
		const merged = [];
		mineList.forEach(mineItem => {
			const id = mineItem[idKey];
			if (Object.prototype.hasOwnProperty.call(baseMap, id) && unchanged(baseMap[id], mineItem)) {
				if (storedById.has(id)) merged.push(storedById.get(id));
			} else if (storedById.has(id)) {
				merged.push(mergeOne(baseMap[id], mineItem, storedById.get(id)));
			} else if (!onlyScanned(baseMap[id], mineItem)) {
				merged.push(mineItem);
			}
		});
		storedList.forEach(storedItem => {
			const id = storedItem[idKey];
			if (!mineById.has(id) && !Object.prototype.hasOwnProperty.call(baseMap, id)) {
				merged.push(storedItem);
			}
		});
		return merged;
	}

	/* One page's states when both writers changed them. The writer's records
	   stand; a stored record it has no match for stays unless the writer
	   removed it (the record was there at read time). Two records sharing a
	   label under different ids both stay, and the one that arrived later
	   takes a counter, "Dialog open (2)", the rule the worker follows: first
	   records both writers already had, then the stored additions, then the
	   writer's own. Returns the states and the restamps their findings need. */
	function mergePageStates(baseKeys, mineStates, storedStates) {
		const inBase = record => baseKeys.some(key => sameState(key, stateKeyOf(record)));
		const mineList = mineStates.filter(isObject).map(record => Object.assign({}, record));
		const restamps = [];
		const idRemap = new Map();
		const additions = [];
		storedStates.filter(isObject).forEach(record => {
			const key = stateKeyOf(record);
			const match = mineList.find(own => sameState(stateKeyOf(own), key));
			if (match) {
				const fromId = effectiveStateId(record);
				const toId = effectiveStateId(match);
				if (fromId !== toId) {
					idRemap.set(fromId, toId);
					restamps.push({ fromId, fromLabel: key.label, toId, toLabel: String(match.label || '') });
				}
				return;
			}
			if (inBase(record)) return;
			additions.push(Object.assign({}, record));
		});
		const remap = id => (idRemap.has(id) ? idRemap.get(id) : id);
		additions.forEach(record => {
			if (Array.isArray(record.openWith)) record.openWith = record.openWith.map(remap);
			if (Array.isArray(record.alsoOnPage)) {
				record.alsoOnPage = record.alsoOnPage.map(ref => (isObject(ref) && ref.holder ? Object.assign({}, ref, { holder: remap(ref.holder) }) : ref));
			}
		});
		const states = mineList.concat(additions);
		const order = mineList.filter(inBase).concat(additions, mineList.filter(record => !inBase(record)));
		const held = new Set();
		order.forEach(record => {
			const label = String(record.label || '');
			let finalLabel = label;
			for (let n = 2; held.has(normaliseLabel(finalLabel)); n += 1) finalLabel = `${label} (${n})`;
			held.add(normaliseLabel(finalLabel));
			if (finalLabel === label) return;
			const id = effectiveStateId(record);
			record.label = finalLabel;
			restamps.push({ fromId: id, fromLabel: normaliseLabel(label), toId: id, toLabel: finalLabel });
		});
		return { states, restamps };
	}

	function mergePages(baseline, mine, stored) {
		const basePages = baseline.pages || {};
		const baseStates = baseline.pageStates || {};
		const merged = mergeFields(basePages, mine, stored, null);
		const restamps = [];
		Object.keys(mine).forEach(pageKey => {
			const own = mine[pageKey];
			const theirs = stored[pageKey];
			if (!isObject(own) || !isObject(theirs)) return;
			if (unchanged(basePages[pageKey], own) || unchanged(basePages[pageKey], theirs)) return;
			if (!Array.isArray(own.states) || !Array.isArray(theirs.states)) return;
			const result = mergePageStates(baseStates[pageKey] || [], own.states, theirs.states);
			merged[pageKey] = Object.assign({}, own, { states: result.states });
			result.restamps.forEach(entry => restamps.push(Object.assign({ pageKey }, entry)));
		});
		return { pages: merged, restamps };
	}

	function restampFindings(findings, restamps) {
		if (!restamps.length || !Array.isArray(findings)) return findings;
		return findings.map(finding => {
			if (!isObject(finding) || !finding.stateLabel) return finding;
			const entry = restamps.find(item => item.pageKey === finding.pageUrl
				&& (finding.stateId ? String(finding.stateId) === item.fromId : normaliseLabel(finding.stateLabel) === item.fromLabel));
			return entry ? Object.assign({}, finding, { stateId: entry.toId, stateLabel: entry.toLabel }) : finding;
		});
	}

	/* `mine` is the writer's copy, mutated since `base` was taken from it.
	   `stored` is what is in the store right now. Returns the object to write:
	   the writer's own changes, over everything else the store has gained. */
	const TOP_LEVEL_MERGED = new Set(['guided', 'findings', 'pages', 'problemDraft', 'tabStopRecordings']);

	const guidedRules = () => (typeof ScannerGuided !== 'undefined' ? ScannerGuided : require('./guided.js'));

	function mergeProblemDraft(base, mine, stored) {
		if (mine?.id && mine.id === stored?.id) return mergeFields(base, mine, stored, null);
		// A screenshot retake and text edits can land independently. Closing
		// the form takes precedence over edits to that same draft.
		if (unchanged(base.id, mine?.id)) return stored;
		if (unchanged(base.id, stored?.id)) return mine;
		return stored;
	}

	function mergeSession(base, mine, stored) {
		if (!isObject(stored) || !isObject(mine)) return mine;
		const baseline = isObject(base) ? base : {};
		const fields = baseline.fields || {};
		const guidedBase = baseline.guided || {};
		const answersBase = baseline.answers || {};
		const merged = mergeFields(fields, mine, stored, TOP_LEVEL_MERGED);
		if (isObject(mine.tabStopRecordings) || isObject(stored.tabStopRecordings)) {
			const recordings = mergeFields(baseline.tabStopRecordings || {}, mine.tabStopRecordings || {}, stored.tabStopRecordings || {}, null);
			if (Object.keys(recordings).length) merged.tabStopRecordings = recordings;
			else delete merged.tabStopRecordings;
		}
		Object.keys(LISTS).forEach(key => {
			if (!Array.isArray(mine[key]) || !Array.isArray(stored[key])) return;
			merged[key] = mergeFindings(baseline[key], mine[key], stored[key], fields[key], LISTS[key]);
		});
		const problemDraft = mergeProblemDraft(baseline.problemDraft || {}, mine.problemDraft, stored.problemDraft);
		if (problemDraft) merged.problemDraft = problemDraft;
		else delete merged.problemDraft;
		if (Array.isArray(mine.findings) && Array.isArray(stored.findings)) {
			merged.findings = mergeFindings(baseline.findings, mine.findings, stored.findings, fields.findings, 'id', mergeFinding);
		} else if (unchanged(fields.findings, mine.findings)) {
			if ('findings' in stored) merged.findings = stored.findings;
			else delete merged.findings;
		}
		if (unchanged(fields.pages, mine.pages)) {
			if ('pages' in stored) merged.pages = stored.pages;
			else delete merged.pages;
		} else if (isObject(mine.pages) && isObject(stored.pages) && isObject(baseline.pages)) {
			const pages = mergePages(baseline, mine.pages, stored.pages);
			merged.pages = pages.pages;
			merged.findings = restampFindings(merged.findings, pages.restamps);
		}
		const mineGuided = isObject(mine.guided) ? mine.guided : null;
		const storedGuided = isObject(stored.guided) ? stored.guided : null;
		if (!mineGuided || !storedGuided) {
			if (unchanged(fields.guided, mine.guided)) merged.guided = stored.guided;
			return merged;
		}
		merged.guided = mergeFields(guidedBase, mineGuided, storedGuided, 'answers');
		// Entries logged by both writers all stay, and what they stand for is
		// worked out again from the list.
		if (Array.isArray(mineGuided.peopleContent) && Array.isArray(storedGuided.peopleContent)
			&& !unchanged(guidedBase.peopleContent, mineGuided.peopleContent) && !unchanged(guidedBase.peopleContent, storedGuided.peopleContent)) {
			const entries = mergeFindings(baseline.peopleContent || {}, mineGuided.peopleContent, storedGuided.peopleContent, guidedBase.peopleContent, 'id', mergeEntry);
			merged.guided = guidedRules().setPeopleContent(merged.guided, entries);
		}
		merged.guided.answers = mergeFields(
			answersBase,
			isObject(mineGuided.answers) ? mineGuided.answers : {},
			isObject(storedGuided.answers) ? storedGuided.answers : {},
			null,
		);
		return merged;
	}

	/* Applies a merge result onto the object the writer already holds, so a
	   caller that captured `session` or `session.guided` before the write
	   still sees the merged state. Only the answer map is replaced. */
	function applyMerged(target, merged) {
		if (!isObject(target) || !isObject(merged) || target === merged) return target;
		Object.keys(merged).forEach(key => {
			if (key === 'guided' && isObject(target.guided) && isObject(merged.guided)) return;
			target[key] = merged[key];
		});
		Object.keys(target).forEach(key => {
			if (!(key in merged) && !WRITE_STAMPS.includes(key)) delete target[key];
		});
		if (isObject(target.guided) && isObject(merged.guided)) {
			Object.keys(merged.guided).forEach(key => { target.guided[key] = merged.guided[key]; });
			// A field the merge dropped was removed by the other writer.
			Object.keys(target.guided).forEach(key => {
				if (!(key in merged.guided)) delete target.guided[key];
			});
		}
		return target;
	}

	/* How many times each stored audit has been cleared. A session read here
	   remembers the count, so work that outlives a Clear, such as a scan still
	   reading its page, cannot write into the audit started since. */
	const clears = new Map();
	const readAt = new WeakMap();
	const countOf = key => clears.get(key) || 0;

	function countClear(key) { clears.set(key, countOf(key) + 1); }

	// `since` is a session read earlier by the same piece of work.
	function clearsAt(key, since) {
		const earlier = since && readAt.get(since);
		return earlier && earlier.key === key ? earlier : { key, count: countOf(key) };
	}

	// The findings each write replaced, as they were in the store.
	const replaced = new WeakMap();
	function replacedFindings(session) { return replaced.get(session) || []; }

	function readAtClears(session, at) { readAt.set(session, at); }

	function wasCleared(session) {
		const at = readAt.get(session);
		return !!at && at.count !== countOf(at.key);
	}

	/* The read, merge and write that every session write is. Extension
	   storage has no compare-and-set, so a write that lands between this
	   read and this write is lost: every caller runs it inside the worker's
	   one lock for `key`, which is why the panel hands its writes to the
	   worker instead of writing the store itself. Returns null, with nothing
	   written, where the audit the writer read has since been cleared. */
	async function writeMerged(store, key, session, baseline) {
		if (wasCleared(session)) return null;
		const current = (await store.get(key))[key];
		// Every stored audit has a write counted on it; a new one has none.
		const wasStored = baseline?.writes > 0;
		if (wasStored && !isObject(current)) return null;
		if (wasStored && session.runId && unchanged(baseline.fields.runId, session.runId) && current.runId !== session.runId) return null;
		applyMerged(session, mergeSession(baseline, session, current));
		// Named when it is first stored, so a copy left from another audit can
		// always be told apart.
		if (!isObject(current) && !session.runId) session.runId = `run-${crypto.randomUUID()}`;
		session.writes = (Number(current?.writes) || 0) + 1;
		await store.set({ [key]: session });
		if (Array.isArray(current?.findings)) replaced.set(session, current.findings);
		return session;
	}

	/* What a reader holding `mine`, taken from the store at `baseline`, holds
	   once the store reports `incoming`: everything the store gained, with
	   the reader's own edits that have not reached it yet kept on top. A
	   different audit (another run id) replaces the reader's copy whole, so
	   nothing typed into one audit moves into the next. A copy with no run id
	   is the audit the worker has just given one. */
	function followStored(baseline, mine, incoming) {
		if (!isObject(incoming)) return incoming || null;
		if (!isObject(mine) || (mine.runId && mine.runId !== incoming.runId)) return incoming;
		return mergeSession(baseline, mine, incoming);
	}

	/* The baseline to follow the store with while `sent` is still being saved.
	   A value put back since it was sent equals the older baseline, yet it is
	   the reader's own edit, so a field the save changed matches neither. */
	function duringSave(baseline, sent) {
		const both = {};
		Object.keys(sent).forEach(part => {
			const before = baseline[part];
			const after = sent[part];
			if (part === 'writes') both[part] = before;
			else if (part === 'pageStates') {
				both[part] = {};
				new Set(Object.keys(before || {}).concat(Object.keys(after || {}))).forEach(key => {
					both[part][key] = (before?.[key] || []).concat(after?.[key] || []);
				});
			} else if (!isObject(before) || !isObject(after)) both[part] = null;
			else {
				both[part] = {};
				new Set(Object.keys(before).concat(Object.keys(after))).forEach(key => {
					both[part][key] = before[key] === after[key] ? before[key] : null;
				});
			}
		});
		return both;
	}

	/* What the save under way will have written, once the store has moved from
	   `baseline` to `incoming`: its own changes, over what is there now. */
	function savedOver(baseline, sent, incoming) {
		const next = {};
		Object.keys(sent).forEach(part => {
			const [before, mine, now] = [baseline[part], sent[part], incoming[part]];
			if (part === 'writes' || part === 'pageStates') next[part] = now;
			else if (!isObject(before) || !isObject(mine) || !isObject(now)) next[part] = mine;
			else {
				next[part] = {};
				new Set(Object.keys(before).concat(Object.keys(mine), Object.keys(now))).forEach(key => {
					const value = mine[key] === before[key] ? now[key] : mine[key];
					if (value !== undefined) next[part][key] = value;
				});
			}
		});
		return next;
	}

	// Whether `session` holds exactly what `baseline` was taken from.
	function sameContent(baseline, session) {
		const now = fingerprintsOf(session);
		const keys = Object.keys(now);
		return keys.length === Object.keys(baseline.fields).length && keys.every(key => now[key] === baseline.fields[key]);
	}

	return { snapshot, mergeSession, applyMerged, writeMerged, countClear, clearsAt, readAtClears, wasCleared, replacedFindings, followStored, duringSave, savedOver, sameContent };
}));
