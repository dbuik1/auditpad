/* Auditpad Scanner — sample-plan and coverage logic.
   The Scanner adopts the Workbench's sample of pages (or its own prior
   export), tracks which of those pages have been scanned in the current
   session, and drives the auto-drive scan-all mode from the pages still
   pending. No extension APIs, so Node smoke tests can drive it directly;
   sitemap reading takes its fetcher as an argument and uses only web
   platform globals Node also has (Blob, DecompressionStream, TextDecoder). Loadable in the browser (global `ScannerSamplePlan`) and in
   Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-page-identity.js'));
	} else {
		root.ScannerSamplePlan = factory(root.WorkbenchPageIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchPageIdentity) {
	'use strict';

	if (!WorkbenchPageIdentity) throw new Error('sample-plan.js needs workbench-page-identity.js loaded first');

	// The address matching form the Workbench's merge-import uses too, so a
	// page recognised as "the same" in the Workbench is the same page here.
	const normalisePageUrl = WorkbenchPageIdentity.normalisePageUrl;

	// Fragment-only stripping shares normalisePageUrl's technique (fragments
	// never denote a different page, so example.com and example.com#main must
	// never become two page records) but keeps the URL's own case and
	// trailing slash intact — the storage form for plan entries, recording
	// candidates and session page keys, as opposed to normalisePageUrl's
	// matching form. Exported as THE one hash-strip/page-key helper: the
	// worker and panel delegate here rather than keeping their own
	// split('#') variants. Callers needing hash-stripped-and-comparable
	// behaviour should use normalisePageUrl/matchPlanEntry instead.
	function stripFragment(url) {
		return WorkbenchPageIdentity.withoutAnchor(url);
	}

	/* Pull a sample-page plan out of an imported JSON file. Recognises two
	   shapes:
	   - a Workbench whole-audit export (has `checklist` and `projectDetails`);
	   - a Scanner export envelope (`format === 'accessibility-audit-scanner-export'`).
	   Anything else is not a recognised source and returns null. */
	function extractSamplePages(json) {
		if (!json || typeof json !== 'object') return null;

		let rawPages;
		let isScannerEnvelope = false;
		if (json.format === 'accessibility-audit-scanner-export') {
			isScannerEnvelope = true;
			rawPages = json.samplePages;
		} else if (
			Object.prototype.hasOwnProperty.call(json, 'checklist')
			&& Object.prototype.hasOwnProperty.call(json, 'projectDetails')
		) {
			rawPages = json.samplePages;
		} else {
			return null;
		}

		if (!Array.isArray(rawPages)) return [];

		const result = [];
		const seen = new Set();
		rawPages.forEach(entry => {
			if (!entry || typeof entry !== 'object') return;
			const url = String(entry.url || '').trim();
			if (!url) return;
			const normalised = normalisePageUrl(url);
			if (seen.has(normalised)) return;
			seen.add(normalised);

			let workbenchId = null;
			if (isScannerEnvelope) {
				// A Scanner envelope's own page id is not a Workbench id — only an
				// explicit workbenchId field (a future Scanner export field) counts.
				if (Object.prototype.hasOwnProperty.call(entry, 'workbenchId') && entry.workbenchId != null) {
					workbenchId = entry.workbenchId;
				}
			} else if (entry.id != null) {
				workbenchId = entry.id;
			}

			const name = String(entry.name || '').trim() || url;
			result.push({ workbenchId, name, url });
		});
		return result;
	}

	/* The plan entry whose normalised URL matches the given URL, or null. */
	function matchPlanEntry(plan, url) {
		const safePlan = Array.isArray(plan) ? plan : [];
		const target = normalisePageUrl(url);
		for (let i = 0; i < safePlan.length; i++) {
			const item = safePlan[i];
			if (!item || typeof item !== 'object') continue;
			if (normalisePageUrl(item.url) === target) return item;
		}
		return null;
	}

	/* Coverage of a sample plan against the session's scanned pages. Each plan
	   entry is matched to at most one session page (first unmatched session
	   page whose normalised URL agrees), so plan entries never share a scan
	   record even if the session happens to hold near-duplicate URLs. Session
	   pages that match no plan entry are reported as extras, in the map's own
	   (insertion) order. */
	function computeCoverage(plan, sessionPages) {
		const safePlan = Array.isArray(plan) ? plan : [];
		const pages = (sessionPages && typeof sessionPages === 'object') ? sessionPages : {};
		const pageKeys = Object.keys(pages);
		const matchedKeys = new Set();

		const entries = [];
		safePlan.forEach(item => {
			if (!item || typeof item !== 'object') return;
			const url = String(item.url || '').trim();
			if (!url) return;
			const normalised = normalisePageUrl(url);
			const workbenchId = item.workbenchId != null ? item.workbenchId : null;
			const name = item.name != null && String(item.name).trim() ? item.name : url;

			let matchedKey = null;
			for (let i = 0; i < pageKeys.length; i++) {
				const key = pageKeys[i];
				if (matchedKeys.has(key)) continue;
				if (normalisePageUrl(key) === normalised) {
					matchedKey = key;
					break;
				}
			}

			if (matchedKey) {
				matchedKeys.add(matchedKey);
				const record = pages[matchedKey] || {};
				entries.push({
					workbenchId,
					name,
					url,
					scanned: true,
					scannedAt: record.scannedAt || null,
					violationCount: Number(record.violationCount || 0),
					needsReviewCount: Number(record.needsReviewCount || 0),
				});
			} else {
				entries.push({
					workbenchId,
					name,
					url,
					scanned: false,
					scannedAt: null,
					violationCount: 0,
					needsReviewCount: 0,
				});
			}
		});

		const extras = pageKeys
			.filter(key => !matchedKeys.has(key))
			.map(key => pages[key]);

		const scannedCount = entries.filter(entry => entry.scanned).length;

		return { entries, extras, scannedCount, totalCount: entries.length };
	}

	/* Plan entries not yet scanned, in plan order — the queue the auto-drive
	   scan-all mode works through. */
	function pendingTargets(plan, sessionPages) {
		const coverage = computeCoverage(plan, sessionPages);
		return coverage.entries
			.filter(entry => !entry.scanned)
			.map(entry => ({ workbenchId: entry.workbenchId, name: entry.name, url: entry.url }));
	}

	/* Sample-building tools. Every route below ends in an
	   explicit auditor confirmation before anything reaches the plan (the
	   direct "Add this page" add is itself that confirmation); these are the
	   pure building blocks the side panel and service worker share. */

	// Trimmed page title, falling back to the URL when there is no usable
	// title — used for "Add this page", recorded candidates and sitemap
	// scoring results alike, so a page always gets a sensible name.
	function autoPageName(title, url) {
		const trimmed = String(title || '').trim();
		return trimmed || String(url || '').trim();
	}

	/* Add a single page to the plan unless a page with the same normalised
	   URL is already present. Never mutates the input; the returned `plan`
	   is the existing array reference when nothing changed. The stored URL
	   is hash-stripped (fragments never denote a different page). */
	function addPageToPlan(plan, page) {
		const safePlan = Array.isArray(plan) ? plan : [];
		const rawUrl = String(page && page.url || '').trim();
		if (!rawUrl) return { plan: safePlan, added: false, duplicate: false };
		if (matchPlanEntry(safePlan, rawUrl)) {
			return { plan: safePlan, added: false, duplicate: true };
		}
		const url = stripFragment(rawUrl);
		const name = autoPageName(page && page.name, url);
		const entry = { workbenchId: (page && page.workbenchId) != null ? page.workbenchId : null, name, url };
		return { plan: safePlan.concat([entry]), added: true, duplicate: false };
	}

	/* Add several candidate pages at once — the record-as-you-browse and
	   sitemap-suggestion confirm actions both add a batch of auditor-ticked
	   candidates in one go. Duplicates (already in the plan, or repeated
	   within the batch) are silently skipped rather than erroring: the
	   auditor only ever ticks candidates that survived the earlier
	   plan-aware dedup, so a skip here means the plan changed concurrently,
	   not a mistake to report. */
	function addPagesToPlan(plan, pages) {
		let current = Array.isArray(plan) ? plan : [];
		let addedCount = 0;
		(Array.isArray(pages) ? pages : []).forEach(page => {
			const result = addPageToPlan(current, page);
			current = result.plan;
			if (result.added) addedCount += 1;
		});
		return { plan: current, addedCount };
	}

	/* Rename a plan entry in place (matched by normalised URL) — the
	   coverage list's inline Rename action, usable on every plan entry, not
	   only newly-added ones. Only `name` changes: an adopted-from-Workbench
	   entry keeps its `workbenchId`, and the URL is untouched. Entries that
	   do not match the given URL are returned unchanged. An empty new name
	   falls back to the entry's own URL, mirroring extractSamplePages'
	   empty-name handling. */
	function renamePlanEntry(plan, url, newName) {
		const safePlan = Array.isArray(plan) ? plan : [];
		const target = normalisePageUrl(url);
		const trimmedName = String(newName || '').trim();
		return safePlan.map(item => {
			if (!item || typeof item !== 'object') return item;
			if (normalisePageUrl(item.url) !== target) return item;
			return Object.assign({}, item, { name: trimmedName || item.url });
		});
	}

	// URL-only callers omit contentType. A failed or blocked document read
	// passes null to fall back to the address. A reported MIME type wins.
	function tabWorkability(url, contentType) {
		const value = String(url || '').trim();
		let page;
		try { page = new URL(value); } catch { return 'browser-page'; }
		const web = /^https?:\/\//i.test(value);
		const file = page.protocol === 'file:';
		const host = page.hostname.replace(/\.$/, '');
		if (web && (host === 'chromewebstore.google.com'
			|| (host === 'chrome.google.com' && /^\/webstore(?:\/|$)/i.test(page.pathname))
			|| (host === 'microsoftedge.microsoft.com' && /^\/addons(?:\/|$)/i.test(page.pathname)))) return 'browser-store';
		const pdfType = /^(?:application\/(?:x-)?pdf|text\/pdf)(?:\s*;|$)/i;
		if (pdfType.test(String(contentType || '').trim())
			|| (contentType === null && (
				((web || file) && /(?:\.|%2e)pdf$/i.test(page.pathname))
				|| (page.protocol === 'data:' && pdfType.test(page.pathname.split(',', 1)[0]))
			))) return 'pdf-page';
		if (file) return 'file-page';
		return web ? 'workable' : 'browser-page';
	}

	function isRecordablePageUrl(url) {
		return tabWorkability(url) === 'workable';
	}

	/* ---- Background scans of recorded pages: every one ends ----
	   A recorded page reads "Scanning…" from the moment it joins the list
	   until its candidate entry says scanned or carries a note. The worker
	   holds the scan queue in memory and bounds each scan with a timeout, but
	   a worker that is discarded mid-scan, or a scan that never answers,
	   would otherwise leave the entry in flight for good — and the stop
	   guard waiting on it. So each scan stamps when it began
	   (`scanStartedAt`) and which worker run owns it (`scanOwner`), and two
	   backstops settle what is left: the worker marks entries owned by an
	   earlier run as interrupted when it starts, and the panel treats an
	   entry still in flight past RECORDING_SCAN_STALE_MS as not scanned. */
	const RECORDING_SCAN_TIMEOUT_MS = 180000;
	const RECORDING_SCAN_STALE_MS = RECORDING_SCAN_TIMEOUT_MS + 30000;

	function recordingCandidateInFlight(candidate) {
		return !!candidate && (!!candidate.capturing || (!candidate.scanned && !candidate.note));
	}

	// When an in-flight candidate stops being believable, or null where it is
	// not in flight or its scan has not started yet.
	function recordingCandidateStaleAt(candidate) {
		if (!recordingCandidateInFlight(candidate)) return null;
		const started = Number(candidate.scanStartedAt);
		return Number.isFinite(started) && started > 0 ? started + RECORDING_SCAN_STALE_MS : null;
	}

	/* The candidates as the auditor should see them at `now`: one whose scan
	   began longer ago than the stale limit is settled as not scanned with
	   `staleNote`. Returns the same array when nothing is stale. */
	function settleRecordingCandidates(candidates, now, staleNote) {
		const safe = Array.isArray(candidates) ? candidates : [];
		let changed = false;
		const settled = safe.map(candidate => {
			const staleAt = recordingCandidateStaleAt(candidate);
			if (staleAt === null || now < staleAt) return candidate;
			changed = true;
			return Object.assign({}, candidate, { scanned: false, capturing: false, note: staleNote });
		});
		return changed ? settled : safe;
	}

	// The earliest moment a still-running scan would turn stale, so a view
	// can re-render then; null when nothing is waiting to turn.
	function nextRecordingStaleAt(candidates) {
		let next = null;
		(Array.isArray(candidates) ? candidates : []).forEach(candidate => {
			const staleAt = recordingCandidateStaleAt(candidate);
			if (staleAt !== null && (next === null || staleAt < next)) next = staleAt;
		});
		return next;
	}

	/* Entries a previous worker run left in flight: nothing will ever finish
	   them, so they are marked with `note`. Entries this run owns are left
	   alone. Returns the same array when there is nothing to settle. */
	function settleOrphanedRecordingCandidates(candidates, owner, note) {
		const safe = Array.isArray(candidates) ? candidates : [];
		let changed = false;
		const settled = safe.map(candidate => {
			if (!recordingCandidateInFlight(candidate) || candidate.scanOwner === owner) return candidate;
			changed = true;
			return Object.assign({}, candidate, { scanned: false, capturing: false, note });
		});
		return changed ? settled : safe;
	}

	/* The one way to change a stored recording. Extension storage has no
	   compare-and-set, and the list is written whole, so every change runs
	   under `withLock` (a keyed lock from ScannerHelpers.createKeyedLock)
	   and reads the stored list inside it. `change` receives the stored
	   recording (or null) and returns the next one, null to remove it, or
	   undefined to leave it as it is. Resolves to what is stored afterwards. */
	function updateStoredRecording(withLock, target, change) {
		return withLock(target.key, async () => {
			const stored = (await target.store.get(target.key))[target.key] || null;
			const next = await change(stored);
			if (next === undefined) return stored;
			if (next === null) {
				await target.store.remove(target.key);
				return null;
			}
			await target.store.set({ [target.key]: next });
			return next;
		});
	}

	/* The panel's changes to a recording: start a new one, stop the stored
	   one keeping every page the worker added, or clear it once reviewed.
	   Returns what updateStoredRecording should do with the stored value. */
	function recordingAfter(op, stored) {
		if (op === 'start') return { active: true, candidates: [] };
		if (op === 'stop') return stored ? Object.assign({}, stored, { active: false }) : undefined;
		if (op === 'clear') return null;
		return undefined;
	}

	/* Add one visited page to the recording candidate list, deduplicating
	   against both the sample plan (already sampled) and candidates already
	   collected this recording session. Returns the existing `candidates`
	   array reference when nothing changed, so callers can cheaply detect
	   "did this add anything" by reference/length comparison. */
	function addRecordingCandidate(candidates, page, plan) {
		const safeCandidates = Array.isArray(candidates) ? candidates : [];
		const rawUrl = String(page && page.url || '').trim();
		if (!rawUrl || !isRecordablePageUrl(rawUrl)) return safeCandidates;
		const url = stripFragment(rawUrl);
		const normalised = normalisePageUrl(url);
		if (matchPlanEntry(plan, url)) return safeCandidates;
		if (safeCandidates.some(c => normalisePageUrl(c.url) === normalised)) return safeCandidates;
		const name = autoPageName(page && page.name, url);
		return safeCandidates.concat([{ url, name }]);
	}

	/* Recording start transition: the page the auditor is already on when
	   recording starts must
	   join the candidates – navigation listeners only fire for pages visited
	   AFTER the start. The worker watches the `recording` storage key and
	   seeds the active page tab through its normal visited-page path on
	   exactly this transition: inactive (or absent) to active. A worker
	   candidate write while recording stays active is not a start, and
	   stopping or discarding never seeds. Pure so the decision is testable
	   outside Chrome. */
	function recordingJustStarted(oldValue, newValue) {
		return !!(newValue && newValue.active) && !(oldValue && oldValue.active);
	}

	/* Candidates worth showing once recording stops: pages already in the
	   plan (e.g. adopted from the Workbench while recording ran) never
	   appear, even if they were recorded before that late addition. */
	function recordingCandidatesForReview(candidates, plan) {
		const safeCandidates = Array.isArray(candidates) ? candidates : [];
		return safeCandidates.filter(c => !matchPlanEntry(plan, c.url));
	}

	// ---- Sitemap suggestion ----

	// Candidates offered for scoring. Scoring walks each one in its own tab,
	// so the list stays short enough to finish in minutes.
	const SITEMAP_CANDIDATE_CAP = 100;
	// Child sitemaps followed from any one index, chosen across the index.
	const SITEMAP_INDEX_CHILD_CAP = 10;
	// Indexes nested below the first sitemap that are still followed: an
	// index at this depth is read for nothing further.
	const SITEMAP_INDEX_DEPTH_CAP = 3;
	// Files requested in one discovery, robots.txt included.
	const SITEMAP_FETCH_CAP = 25;
	// Bytes read from one file, after decompression. The sitemap protocol
	// allows 50 MB per file; a tenth of that keeps the worker's memory small
	// and still holds tens of thousands of addresses.
	const SITEMAP_MAX_BYTES = 5 * 1024 * 1024;
	// Addresses kept across every file read, the protocol's per-file limit.
	const SITEMAP_ENTRY_CAP = 50000;
	// One request's wait, and the whole discovery's.
	const SITEMAP_FETCH_TIMEOUT_MS = 10000;
	const SITEMAP_TIME_BUDGET_MS = 60000;

	// What one discovery found, as data the panel turns into its message.
	const SITEMAP_OUTCOMES = Object.freeze({
		INVALID_ADDRESS: 'invalid-address',
		NO_SITEMAP: 'no-sitemap',
		UNREADABLE: 'sitemap-unreadable',
		NO_PAGES_ON_SITE: 'no-pages-on-site',
		ALL_IN_SAMPLE: 'all-in-sample',
		PAGES_FOUND: 'pages-found',
	});

	/* `Sitemap:` lines from a robots.txt body (case-insensitive directive
	   name, one address per line). A trailing `# comment` is dropped; an
	   address with a space in it is kept whole and encoded when resolved. */
	function parseRobotsSitemapLines(text) {
		const out = [];
		String(text || '').split(/\r?\n/).forEach(line => {
			const match = line.match(/^\s*sitemap\s*:\s*(.+?)\s*$/i);
			if (!match) return;
			const value = match[1].replace(/\s+#.*$/, '').trim();
			if (value) out.push(value);
		});
		return out;
	}

	const NAMED_XML_ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

	// One pass, so an escaped reference such as `&amp;#38;` decodes to the
	// literal text `&#38;` and is never decoded twice.
	function decodeXmlEntities(s) {
		return String(s || '').replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|lt|gt|quot|apos|amp);/g, (whole, ref) => {
			if (ref[0] !== '#') return NAMED_XML_ENTITIES[ref];
			const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
			if (!(code > 0 && code <= 0x10FFFF) || (code >= 0xD800 && code <= 0xDFFF)) return whole;
			return String.fromCodePoint(code);
		});
	}

	// Comments removed and CDATA sections kept whole, so a commented-out
	// <loc> is never read and a `<!--` inside CDATA stays text.
	function stripXmlComments(xmlText) {
		return String(xmlText || '').replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?(?:-->|$)/g,
			part => (part.startsWith('<!--') ? '' : part));
	}

	// An element's text: CDATA taken literally, everything else
	// entity-decoded, white space at either end dropped.
	function xmlTextValue(raw) {
		let out = '';
		String(raw || '').split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).forEach(part => {
			out += part.startsWith('<![CDATA[') ? part.slice(9, -3) : decodeXmlEntities(part);
		});
		return out.trim();
	}

	function escapeRegExp(s) {
		return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	}

	// The document's first element: its namespace prefix (with the colon,
	// or '') and local name. Declarations, processing instructions and
	// closing tags are skipped.
	function xmlRootElement(xmlText) {
		const match = /<(?![?!/])((?:[A-Za-z_][\w.-]*:)?)([A-Za-z_][\w.-]*)/.exec(String(xmlText || ''));
		return match ? { prefix: match[1], name: match[2] } : null;
	}

	// The text of every `<loc>` in the root element's namespace prefix. An
	// unprefixed sitemap never matches `<image:loc>` or `<video:loc>`, and a
	// `<sm:urlset>` sitemap is read through `<sm:loc>`.
	function locValues(cleanXml, prefix) {
		const p = escapeRegExp(prefix || '');
		const re = new RegExp(`<${p}loc(?:\\s[^>]*)?>([\\s\\S]*?)</${p}loc\\s*>`, 'gi');
		const out = [];
		let match = re.exec(cleanXml);
		while (match !== null) {
			const value = xmlTextValue(match[1]);
			if (value) out.push(value);
			match = re.exec(cleanXml);
		}
		return out;
	}

	function elementBlocks(cleanXml, prefix, name) {
		const p = escapeRegExp(prefix || '');
		const re = new RegExp(`<${p}${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${p}${name}\\s*>`, 'gi');
		const out = [];
		let match = re.exec(cleanXml);
		while (match !== null) {
			out.push(match[1]);
			match = re.exec(cleanXml);
		}
		return out;
	}

	function xmlAttribute(attributes, name) {
		const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(attributes);
		if (!match) return null;
		return decodeXmlEntities(match[2] != null ? match[2] : match[3]).trim();
	}

	/* What a sitemap file holds and the addresses in it. `kind` is one of
	   'urlset' and 'index' (sitemap protocol), 'rss', 'atom', 'text' (one
	   address per line), 'html' (a web page, not a sitemap) or 'unknown'.
	   A regex reader rather than an XML parser: a Manifest V3 service worker
	   has neither DOMParser nor any other XML parser. */
	function parseSitemapText(text) {
		const body = String(text || '').replace(/^﻿/, '').trim();
		if (!body) return { kind: 'unknown', addresses: [] };
		if (body[0] !== '<') {
			const lines = body.split(/\r?\n/).map(line => line.trim()).filter(line => /^https?:\/\/\S+$/i.test(line));
			return { kind: lines.length ? 'text' : 'unknown', addresses: lines };
		}
		const clean = stripXmlComments(body);
		const root = xmlRootElement(clean);
		const name = root ? root.name.toLowerCase() : '';
		const prefix = root ? root.prefix : '';
		if (name === 'urlset') return { kind: 'urlset', addresses: locValues(clean, prefix) };
		if (name === 'sitemapindex') return { kind: 'index', addresses: locValues(clean, prefix) };
		if (name === 'rss' || name === 'rdf') {
			const addresses = [];
			elementBlocks(clean, '', 'item').forEach(item => {
				const link = elementBlocks(item, '', 'link')[0];
				const value = link != null ? xmlTextValue(link) : '';
				if (value) addresses.push(value);
			});
			return { kind: 'rss', addresses };
		}
		if (name === 'feed') {
			const addresses = [];
			elementBlocks(clean, prefix, 'entry').forEach(entry => {
				const re = new RegExp(`<${escapeRegExp(prefix)}link\\b([^>]*)>`, 'gi');
				let match = re.exec(entry);
				while (match !== null) {
					const rel = xmlAttribute(match[1], 'rel');
					const href = xmlAttribute(match[1], 'href');
					if (href && (!rel || rel === 'alternate')) { addresses.push(href); break; }
					match = re.exec(entry);
				}
			});
			return { kind: 'atom', addresses };
		}
		if (name === 'html') return { kind: 'html', addresses: [] };
		return { kind: 'unknown', addresses: [] };
	}

	/* <loc> values from sitemap XML, in the root element's namespace prefix,
	   with comments ignored, CDATA read and character references decoded. */
	function extractLocsFromXml(xmlText) {
		const clean = stripXmlComments(xmlText);
		const root = xmlRootElement(clean);
		return locValues(clean, root ? root.prefix : '');
	}

	// True when the XML text is a sitemap index (a list of child sitemaps)
	// rather than a list of pages.
	function isSitemapIndex(xmlText) {
		const root = xmlRootElement(stripXmlComments(xmlText));
		return !!root && root.name.toLowerCase() === 'sitemapindex';
	}

	/* The site an address belongs to: host without a leading `www.`, plus
	   any non-default port. http and https share it, so example.org,
	   www.example.org and http://example.org are one site and
	   council.example is another. */
	function siteKey(parsed) {
		return `${parsed.hostname.toLowerCase().replace(/^www\./, '')}:${parsed.port}`;
	}

	function parseHttpAddress(raw, base) {
		try {
			const parsed = new URL(String(raw || '').trim(), base);
			return /^https?:$/i.test(parsed.protocol) ? parsed : null;
		} catch (err) {
			return null;
		}
	}

	/* Sitemap addresses sorted into this site's pages and the rest. A page
	   on this site under its `www.` twin or the other scheme is rewritten
	   onto `origin`, so the tab's own address form is the one scanned.
	   Pages are fragment-stripped and deduplicated by the page matching
	   form; relative addresses resolve against `origin`. Addresses whose
	   matching form is in `excluded` (sitemap files themselves) are left
	   out. Returns null for an origin that is not an address. */
	function sortSiteAddresses(urls, origin, excluded) {
		let base;
		try {
			base = new URL(origin);
		} catch (err) {
			return null;
		}
		const site = siteKey(base);
		const pages = [];
		const seen = new Set();
		let otherHostCount = 0;
		(Array.isArray(urls) ? urls : []).forEach(raw => {
			const parsed = parseHttpAddress(raw, base.origin);
			if (!parsed) return;
			if (siteKey(parsed) !== site) { otherHostCount += 1; return; }
			const href = stripFragment(new URL(parsed.pathname + parsed.search, base.origin).href);
			const normalised = normalisePageUrl(href);
			if (seen.has(normalised) || (excluded && excluded.has(normalised))) return;
			seen.add(normalised);
			pages.push(href);
		});
		return { pages, otherHostCount };
	}

	/* This site's http(s) pages from a raw sitemap address list,
	   fragment-stripped and deduplicated, first `cap` in list order.
	   The site includes its `www.` twin and the other scheme, rewritten
	   onto `origin`. */
	function filterSameOriginCandidates(urls, origin, cap) {
		const sorted = sortSiteAddresses(urls, origin, null);
		return sorted ? sorted.pages.slice(0, cap || SITEMAP_CANDIDATE_CAP) : [];
	}

	/* `cap` items spread across `items`: groups by `keyOf` share the slots
	   in turn, each group's share is taken evenly through the group, and
	   the chosen items keep their list order. A site whose sitemap lists
	   thousands of blog posts first still has its other sections offered. */
	function spreadPick(items, cap, keyOf) {
		const safe = Array.isArray(items) ? items : [];
		if (safe.length <= cap) return safe.slice();
		const groups = new Map();
		safe.forEach((item, index) => {
			const key = keyOf(item);
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(index);
		});
		const lists = Array.from(groups.values());
		const shares = lists.map(() => 0);
		let left = cap;
		while (left > 0) {
			let gave = false;
			for (let g = 0; g < lists.length && left > 0; g++) {
				if (shares[g] < lists[g].length) { shares[g] += 1; left -= 1; gave = true; }
			}
			if (!gave) break;
		}
		const chosen = [];
		lists.forEach((list, g) => {
			for (let j = 0; j < shares[g]; j++) chosen.push(list[Math.floor(j * list.length / shares[g])]);
		});
		chosen.sort((a, b) => a - b);
		return chosen.map(index => safe[index]);
	}

	function firstPathSegment(url) {
		try { return (new URL(url).pathname.split('/')[1] || '').toLowerCase(); } catch (err) { return ''; }
	}

	// Numbered child sitemaps (posts-1.xml, posts-2.xml) form one group.
	function childSitemapFamily(url) {
		return String(url).toLowerCase().replace(/\d+/g, '#');
	}

	/* Text of a fetched sitemap file, at most `maxBytes` long. Gzip bytes
	   (a `.gz` file, or a server that sends it compressed without saying
	   so) are decompressed through DecompressionStream, which the worker and
	   Node 18+ both provide, and the cap applies to the decompressed size.
	   A `.gz` address whose bytes are not gzip was already decompressed in
	   transit and is read as it is. `cut` is true when the cap stopped the
	   read or the compressed data ended early. */
	async function decodeSitemapBytes(bytes, maxBytes) {
		const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
		const limit = maxBytes || SITEMAP_MAX_BYTES;
		let out = data;
		let cut = false;
		if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) {
			const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
			const chunks = [];
			let total = 0;
			try {
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					if (total + value.length > limit) {
						chunks.push(value.subarray(0, limit - total));
						total = limit;
						cut = true;
						reader.cancel().catch(() => {});
						break;
					}
					chunks.push(value);
					total += value.length;
				}
			} catch (err) {
				if (!total) throw err;
				cut = true;
			}
			out = new Uint8Array(total);
			let offset = 0;
			chunks.forEach(chunk => { out.set(chunk, offset); offset += chunk.length; });
		} else if (data.length > limit) {
			out = data.subarray(0, limit);
			cut = true;
		}
		return { text: new TextDecoder('utf-8').decode(out), cut };
	}

	/* Find, read and choose sitemap candidates for one site. Every request
	   goes through `fetchFile(url, { maxBytes, timeoutMs })`, which resolves
	   `{ ok, status, bytes, cut }` (bytes a Uint8Array of at most maxBytes,
	   cut true when the body was longer) and rejects on a network failure
	   or timeout; the worker passes one built on fetch, and Node smokes pass
	   a fake. Nothing here throws for what a site serves: every case ends
	   in an outcome.

	   `options`:
	     - origin: the tab's origin, whose pages are wanted;
	     - fetchFile: as above;
	     - robotsUrl, fallbackUrl: robots.txt, then the sitemap tried when
	       robots.txt names none (default `${origin}/robots.txt` and
	       `${origin}/sitemap.xml`);
	     - sitemapUrl: an address given by hand, read in place of robots.txt;
	       it must be http(s);
	     - plan: the sample plan, whose pages are left out before choosing;
	     - now: a clock for the time budget (default Date.now).

	   Files are read breadth first. A robots.txt address may be on any host;
	   a child of an index is followed only on this site or on the index's
	   own host, so an index cannot send requests anywhere else. A page
	   address on another site is counted and dropped, and no sitemap
	   file's own address is ever a page.

	   Returns:
	     - outcome: a SITEMAP_OUTCOMES value;
	     - origin, sitemapUrl (first file read, or null), unreadableUrl (the
	       address that could not be read, for 'sitemap-unreadable');
	     - sitemapsRead: addresses read; sitemapsUnreadable: [{ url, reason,
	       status }] with reason 'status', 'network', 'timeout' or
	       'not-a-sitemap';
	     - listedCount: this site's distinct pages the files listed;
	       otherHostCount: addresses on other sites; alreadyInSampleCount;
	       consideredCount: listed pages not in the sample;
	     - candidates: at most SITEMAP_CANDIDATE_CAP addresses spread across
	       the considered pages;
	     - limitsHit: which caps stopped reading ('bytes', 'entries',
	       'children', 'depth', 'fetches', 'time');
	     - truncated: true only when pages were left out, by the candidate
	       cap or by a limit. */
	async function discoverSitemapCandidates(options) {
		const opts = options || {};
		const now = typeof opts.now === 'function' ? opts.now : Date.now;
		const started = now();
		const origin = String(opts.origin || '');
		const result = {
			outcome: SITEMAP_OUTCOMES.NO_SITEMAP,
			origin,
			sitemapUrl: null,
			unreadableUrl: null,
			sitemapsRead: [],
			sitemapsUnreadable: [],
			listedCount: 0,
			otherHostCount: 0,
			alreadyInSampleCount: 0,
			consideredCount: 0,
			candidates: [],
			limitsHit: [],
			truncated: false,
		};
		let base;
		try {
			base = new URL(origin);
		} catch (err) {
			result.outcome = SITEMAP_OUTCOMES.INVALID_ADDRESS;
			return result;
		}
		const limitsHit = new Set();
		let fetches = 0;

		async function read(url) {
			if (fetches >= SITEMAP_FETCH_CAP) { limitsHit.add('fetches'); return { skipped: true }; }
			const remaining = SITEMAP_TIME_BUDGET_MS - (now() - started);
			if (remaining <= 0) { limitsHit.add('time'); return { skipped: true }; }
			fetches += 1;
			let response;
			try {
				response = await opts.fetchFile(url, {
					maxBytes: SITEMAP_MAX_BYTES,
					timeoutMs: Math.min(SITEMAP_FETCH_TIMEOUT_MS, remaining),
				});
			} catch (err) {
				return { failure: { url, reason: err && err.name === 'AbortError' ? 'timeout' : 'network', status: null } };
			}
			if (!response || !response.ok) {
				return { failure: { url, reason: 'status', status: response ? Number(response.status) || null : null } };
			}
			let decoded;
			try {
				decoded = await decodeSitemapBytes(response.bytes, SITEMAP_MAX_BYTES);
			} catch (err) {
				return { failure: { url, reason: 'not-a-sitemap', status: null } };
			}
			if (response.cut || decoded.cut) limitsHit.add('bytes');
			return { text: decoded.text };
		}

		// Matching forms of every sitemap file named, so none is offered as
		// a page.
		const sitemapFiles = new Set();
		const queue = [];
		function enqueue(url, depth, source) {
			const key = normalisePageUrl(url);
			if (sitemapFiles.has(key)) return;
			sitemapFiles.add(key);
			queue.push({ url, depth, source });
		}

		if (opts.sitemapUrl != null && String(opts.sitemapUrl).trim() !== '') {
			const given = parseHttpAddress(opts.sitemapUrl);
			if (!given) {
				result.outcome = SITEMAP_OUTCOMES.INVALID_ADDRESS;
				return result;
			}
			enqueue(stripFragment(given.href), 0, 'given');
		} else {
			const robotsUrl = opts.robotsUrl || `${base.origin}/robots.txt`;
			const robots = await read(robotsUrl);
			if (robots.text != null) {
				parseRobotsSitemapLines(robots.text).forEach(line => {
					const parsed = parseHttpAddress(line, base.origin);
					if (parsed) enqueue(stripFragment(parsed.href), 0, 'robots');
				});
			}
			if (!queue.length) enqueue(opts.fallbackUrl || `${base.origin}/sitemap.xml`, 0, 'fallback');
		}

		const site = siteKey(base);
		const listed = [];
		while (queue.length) {
			const item = queue.shift();
			const got = await read(item.url);
			if (got.skipped) break;
			if (got.failure) {
				if (item.source !== 'fallback') result.sitemapsUnreadable.push(got.failure);
				continue;
			}
			const parsed = parseSitemapText(got.text);
			if (parsed.kind === 'html' || parsed.kind === 'unknown') {
				// A site with no sitemap often answers /sitemap.xml with a web
				// page; that is a missing sitemap, not an unreadable one.
				if (!(item.source === 'fallback' && parsed.kind === 'html')) result.sitemapsUnreadable.push({ url: item.url, reason: 'not-a-sitemap', status: null });
				continue;
			}
			result.sitemapsRead.push(item.url);
			if (parsed.kind === 'index') {
				if (item.depth >= SITEMAP_INDEX_DEPTH_CAP) { limitsHit.add('depth'); continue; }
				const indexHost = parseHttpAddress(item.url);
				const children = [];
				const childKeys = new Set();
				parsed.addresses.forEach(raw => {
					const child = parseHttpAddress(raw, item.url);
					if (!child) return;
					if (siteKey(child) !== site && (!indexHost || child.host !== indexHost.host)) return;
					const href = stripFragment(child.href);
					const key = normalisePageUrl(href);
					if (sitemapFiles.has(key) || childKeys.has(key)) return;
					childKeys.add(key);
					children.push(href);
				});
				if (children.length > SITEMAP_INDEX_CHILD_CAP) limitsHit.add('children');
				spreadPick(children, SITEMAP_INDEX_CHILD_CAP, childSitemapFamily)
					.forEach(child => enqueue(child, item.depth + 1, 'index'));
				continue;
			}
			const room = SITEMAP_ENTRY_CAP - listed.length;
			if (parsed.addresses.length > room) limitsHit.add('entries');
			parsed.addresses.slice(0, Math.max(0, room)).forEach(address => listed.push(address));
		}

		result.sitemapUrl = result.sitemapsRead[0] || null;
		result.limitsHit = Array.from(limitsHit);
		if (!result.sitemapsRead.length) {
			if (result.sitemapsUnreadable.length) {
				result.outcome = SITEMAP_OUTCOMES.UNREADABLE;
				result.unreadableUrl = result.sitemapsUnreadable[0].url;
			} else {
				result.outcome = SITEMAP_OUTCOMES.NO_SITEMAP;
			}
			result.truncated = result.limitsHit.length > 0;
			return result;
		}

		const sorted = sortSiteAddresses(listed, base.origin, sitemapFiles);
		const plan = Array.isArray(opts.plan) ? opts.plan : [];
		const considered = sorted.pages.filter(url => !matchPlanEntry(plan, url));
		result.listedCount = sorted.pages.length;
		result.otherHostCount = sorted.otherHostCount;
		result.alreadyInSampleCount = sorted.pages.length - considered.length;
		result.consideredCount = considered.length;
		result.candidates = spreadPick(considered, SITEMAP_CANDIDATE_CAP, firstPathSegment);
		result.truncated = result.candidates.length < considered.length || result.limitsHit.length > 0;
		if (!sorted.pages.length) result.outcome = SITEMAP_OUTCOMES.NO_PAGES_ON_SITE;
		else if (!considered.length) result.outcome = SITEMAP_OUTCOMES.ALL_IN_SAMPLE;
		else result.outcome = SITEMAP_OUTCOMES.PAGES_FOUND;
		return result;
	}

	/* A single finding's novelty key: rule id plus its exact WCAG criteria
	   set, sorted so criteria order never affects the key. Must agree with
	   how the service worker summarises a scored page's findings
	   (`ruleId` + `criteria`, an array of WCAG codes). */
	function findingNoveltyKey(finding) {
		const ruleId = (finding && finding.ruleId) || '';
		const criteria = Array.isArray(finding && finding.criteria) ? finding.criteria.slice().sort() : [];
		return `${ruleId}|${criteria.join(',')}`;
	}

	/* How many of a page's findings are "new" against a running Set of
	   novelty keys already seen earlier in the same walk — sitemap scoring
	   (scoreCandidates) and the scan-as-you-browse recording pipeline
	   both need exactly this "not seen on an earlier page this
	   run" test, so the logic is extracted here once rather than
	   duplicated. Mutates `seenKeys` with this page's own keys so the next
	   call (the next page walked) counts them as already seen — callers walk
	   pages in the order novelty should be judged (scan order for sitemap
	   scoring; visit order for recording). `findings` is the same
	   `{ ruleId, criteria }` shape `findingNoveltyKey` expects (criteria =
	   an array of WCAG codes); callers hold the real finding shape and map
	   it down to this first (see the service worker's
	   `findingsSummaryForPage`). */
	function countNewFindings(seenKeys, findings) {
		const keys = (Array.isArray(findings) ? findings : []).map(findingNoveltyKey);
		let newCount = 0;
		keys.forEach(key => { if (!seenKeys.has(key)) newCount += 1; });
		keys.forEach(key => seenKeys.add(key));
		return newCount;
	}

	/* Score sitemap candidate pages into
	   three groups the auditor reviews, each candidate carrying its own
	   plain-English `reasons` so the tool's suggestion is never a black box:
	   - `keep` (pre-ticked): the page has at least one NEW violation (a
	     rule + criteria-set combination not already seen on an earlier
	     candidate this run) or at least one detected element type.
	   - `repeatsOnly`: the page has violations, but every one of them is a
	     repeat of something already seen on an earlier candidate this run,
	     and no notable elements were detected. Listed unticked by default —
	     the repeats already have sample coverage elsewhere — unless
	     `options.keepRepeatedErrorPages` is set, in which case these are
	     also pre-ticked (the reason is still shown either way).
	   - `discard`: zero violations and zero detected elements.
	   Novelty is computed by walking `scored` in scan order and remembering
	   every finding key seen on any earlier scored candidate, regardless
	   of which group that earlier candidate ended up in — a page's findings
	   only count as "new" the first time they appear in the run. Each
	   candidate keeps its real page/finding records (the scoring pass no
	   longer deletes them), so nothing here mutates `scored`. */
	function scoreCandidates(scored, options) {
		const opts = options || {};
		const keepRepeats = !!opts.keepRepeatedErrorPages;
		const seenKeys = new Set();
		const keep = [];
		const repeatsOnly = [];
		const discard = [];
		// Every record, in true scan order, regardless of which of the three
		// groups above it landed in — reviewCandidates needs the
		// real walk order (not a group-concatenated order) to judge "first
		// candidate to satisfy a target" correctly, so this is returned
		// alongside the existing partition rather than reconstructed from it.
		const all = [];

		(Array.isArray(scored) ? scored : []).forEach(page => {
			if (!page || !page.url) return;
			const violationCount = Number(page.violationCount || 0);
			const elementTypes = Array.isArray(page.elementTypes) ? page.elementTypes : [];
			const newViolationCount = countNewFindings(seenKeys, page.findings);

			const reasons = [];
			if (violationCount > 0) reasons.push(`${violationCount} finding${violationCount === 1 ? '' : 's'} (${newViolationCount} new)`);
			if (elementTypes.length) reasons.push(`${elementTypes.join(', ')} detected`);

			const record = { url: page.url, name: page.name || page.url, violationCount, newViolationCount, elementTypes, reasons };

			if (newViolationCount > 0 || elementTypes.length > 0) {
				record.checked = true;
				keep.push(record);
			} else if (violationCount > 0) {
				record.reasons = reasons.concat(['only findings already seen on other pages']);
				record.checked = keepRepeats;
				repeatsOnly.push(record);
			} else {
				record.reasons = ['no findings and no notable elements'];
				record.checked = false;
				discard.push(record);
			}
			all.push(record);
		});

		return { keep, repeatsOnly, discard, all };
	}

	// ---- Target-aware candidate review ----
	// The problem this solves: the old "pre-tick anything with a
	// detected element type" rule marked every images-bearing page in a
	// recording/sitemap batch as worth keeping, even though most images
	// don't need a dedicated sample page once one example is covered.
	// reviewCandidates replaces that pre-tick rule for BOTH the
	// record-as-you-browse review and the sitemap-suggestion review: a
	// candidate is pre-ticked only for a genuinely new error, or for being
	// the FIRST candidate to satisfy a sample-composition target the
	// current sample does not already cover.

	function pageOrigin(url) {
		try { return new URL(url).origin; } catch (err) { return null; }
	}

	function pagePathname(url) {
		try { return new URL(url).pathname || '/'; } catch (err) { return null; }
	}

	/* One homepage guess per origin across every page under consideration
	   (pages already in the sample plus the candidates being reviewed): the page
	   at path '/' if one is present, otherwise the shortest path on that
	   origin — but only once there is more than one known page for that
	   origin to compare against. A single known page is not enough evidence
	   to call it "the homepage" just because nothing shorter exists; it
	   only earns that label outright by literally being at '/'. Computed
	   over the whole set so "first candidate satisfying the homepage
	   target" is judged consistently, not page-by-page. */
	function computeHomepageUrls(items) {
		const byOrigin = new Map();
		(Array.isArray(items) ? items : []).forEach(item => {
			const url = item && item.url;
			const origin = pageOrigin(url);
			const path = pagePathname(url);
			if (!origin || path == null) return;
			const rec = byOrigin.get(origin) || { rootUrl: null, shortestUrl: null, shortestLen: Infinity, count: 0 };
			rec.count += 1;
			if (path === '/' && !rec.rootUrl) rec.rootUrl = url;
			if (path.length < rec.shortestLen) { rec.shortestLen = path.length; rec.shortestUrl = url; }
			byOrigin.set(origin, rec);
		});
		const out = new Set();
		byOrigin.forEach(rec => {
			if (rec.rootUrl) { out.add(rec.rootUrl); return; }
			if (rec.count > 1 && rec.shortestUrl) out.add(rec.shortestUrl);
		});
		return out;
	}

	function candidateHasElement(candidate, type) {
		return Array.isArray(candidate && candidate.elementTypes) && candidate.elementTypes.includes(type);
	}

	/* A scanned page's consistency snapshot records whether the page offers a
	   site search; the element detector counts every text area as search, so
	   the snapshot decides whenever the page has one. */
	function candidateHasSearch(candidate) {
		const snapshot = candidate && candidate.consistency;
		const ways = (candidate && candidate.ways) || (snapshot && snapshot.ways);
		if (ways && typeof ways === 'object') return !!ways.search;
		return candidateHasElement(candidate, 'search');
	}

	function isHelpLikeCandidate(candidate) {
		return /help|support|contact|faq/i.test(`${(candidate && candidate.name) || ''} ${(candidate && candidate.url) || ''}`);
	}

	// WCAG-EM/GOV.UK page-kind matchers: same recorded-facts
	// rule as isHelpLikeCandidate — name and URL only, never the DOM.
	function candidateText(candidate) {
		return `${(candidate && candidate.name) || ''} ${(candidate && candidate.url) || ''}`;
	}

	function isAccessibilityLikeCandidate(candidate) {
		return /accessib/i.test(candidateText(candidate));
	}

	function isContactLikeCandidate(candidate) {
		return /contact/i.test(candidateText(candidate));
	}

	function isLegalLikeCandidate(candidate) {
		return /\b(legal|privacy|terms|cookies?|disclaimer|gdpr)\b/i.test(candidateText(candidate));
	}

	function isSettingsLikeCandidate(candidate) {
		return /\b(settings|preferences|account|profile)\b/i.test(candidateText(candidate));
	}

	/* The sample-composition targets table: every settings
	   checklist entry, sample-coverage line and "first page with X" reason
	   is driven from this one list. `plainLabel` names the target as a bare
	   descriptor ("images"); `firstReason` is the full sentence fragment
	   used when a candidate is the first to satisfy it; `checklistLabel`
	   is the Settings checkbox wording, and also names the target in the
	   sample-coverage recommendation callout. These targets are
	   recommendations only — not every site has every page type. Kept
	   deliberately small and specific to the Workbench's own
	   page-element/report vocabulary — do not add generic items such as
	   CAPTCHA (matching the root tool's own convention). */
	const SAMPLE_TARGET_DEFS = [
		{
			id: 'homepage', plainLabel: 'homepage', firstReason: 'this is the homepage',
			checklistLabel: 'The homepage',
		},
		{
			id: 'help', plainLabel: 'help page', firstReason: 'first help page found',
			checklistLabel: 'A help/support/contact page',
		},
		{
			id: 'forms', plainLabel: 'forms', firstReason: 'first page with forms',
			checklistLabel: 'A page with forms',
		},
		{
			id: 'tables', plainLabel: 'tables', firstReason: 'first page with tables',
			checklistLabel: 'A page with tables',
		},
		{
			id: 'documents', plainLabel: 'downloads', firstReason: 'first page with downloads',
			checklistLabel: 'A page with downloadable documents',
		},
		{
			id: 'images', plainLabel: 'images', firstReason: 'first page with images',
			checklistLabel: 'A page with images',
		},
		{
			id: 'video', plainLabel: 'video/audio', firstReason: 'first page with video or audio',
			checklistLabel: 'A page with video or audio',
		},
		{
			id: 'search', plainLabel: 'search', firstReason: 'first page with search',
			checklistLabel: 'A page with search',
		},
		// WCAG-EM Step 3 / GOV.UK coverage targets.
		// "One page per distinct template" and "every step of each essential
		// process" are not detectable from recorded facts — they stay as
		// guidance copy beside the checklist, never a false tick.
		{
			id: 'accessibility', plainLabel: 'accessibility information', firstReason: 'first accessibility-information page found',
			checklistLabel: 'The accessibility statement or accessibility-information page',
		},
		{
			id: 'contact', plainLabel: 'contact page', firstReason: 'first contact page found',
			checklistLabel: 'A contact page',
		},
		{
			id: 'legal', plainLabel: 'legal page', firstReason: 'first legal page found',
			checklistLabel: 'A legal page (privacy, terms or cookies)',
		},
		{
			id: 'settings', plainLabel: 'settings page', firstReason: 'first settings or preferences page found',
			checklistLabel: 'A settings or preferences page',
		},
	];
	const SAMPLE_TARGETS_BY_ID = SAMPLE_TARGET_DEFS.reduce((o, t) => { o[t.id] = t; return o; }, {});

	function defaultSampleTargets() {
		return SAMPLE_TARGET_DEFS.reduce((o, t) => { o[t.id] = true; return o; }, {});
	}

	// Which sample-composition targets a candidate's own recorded facts
	// satisfy (URL/title for homepage and help, detected element types for
	// the rest) — never inspects the DOM, only what the scan/recording
	// pipeline already recorded on the candidate.
	function candidateTargetIds(candidate, homepageUrls) {
		const ids = [];
		if (homepageUrls.has(candidate.url)) ids.push('homepage');
		if (isHelpLikeCandidate(candidate)) ids.push('help');
		if (candidateHasElement(candidate, 'forms')) ids.push('forms');
		if (candidateHasElement(candidate, 'tables')) ids.push('tables');
		if (candidateHasElement(candidate, 'documents')) ids.push('documents');
		if (candidateHasElement(candidate, 'images') || candidateHasElement(candidate, 'complex-images')) ids.push('images');
		if (candidateHasElement(candidate, 'video') || candidateHasElement(candidate, 'audio')) ids.push('video');
		if (candidateHasSearch(candidate)) ids.push('search');
		if (isAccessibilityLikeCandidate(candidate)) ids.push('accessibility');
		if (isContactLikeCandidate(candidate)) ids.push('contact');
		if (isLegalLikeCandidate(candidate)) ids.push('legal');
		if (isSettingsLikeCandidate(candidate)) ids.push('settings');
		return ids;
	}

	/* Facts about pages already in the sample plan, in the shape
	   reviewCandidates' `options.existing` expects: each plan entry's own
	   detected element types when the page has been scanned in this
	   browser (from session.pages), or just its url/name when it has not.
	   Pure data reshaping — no browser APIs — so the panel/service worker
	   can pass session.samplePlan and session.pages straight through. */
	function existingCandidateFacts(plan, sessionPages) {
		const safePlan = Array.isArray(plan) ? plan : [];
		const pages = (sessionPages && typeof sessionPages === 'object') ? sessionPages : {};
		const pageKeys = Object.keys(pages);
		return safePlan.map(entry => {
			const url = String((entry && entry.url) || '').trim();
			const wanted = normalisePageUrl(url);
			const matchedKey = pageKeys.find(key => normalisePageUrl(key) === wanted);
			const page = matchedKey ? pages[matchedKey] : null;
			const ways = page && page.consistency && page.consistency.ways;
			return {
				url,
				name: (entry && entry.name) || url,
				elementTypes: page ? (page.elementTypes || []) : [],
				ways: ways && typeof ways === 'object' ? ways : null,
				scanned: !!page,
			};
		});
	}

	/* Target-aware candidate review: the single source of
	   pre-tick decisions and reasons for BOTH the record-as-you-browse
	   review and the sitemap-suggestion review. A candidate is pre-ticked
	   only if it has at least one NEW error (novelty as scoreCandidates/
	   countNewFindings define it — `candidate.newViolationCount` when
	   present, falling back to `violationCount` for a candidate that was
	   never scanned for novelty, e.g. a recorded page with no scan facts at
	   all), OR it is the FIRST candidate in the given order to satisfy an
	   enabled sample-composition target not already satisfied by the
	   existing sample plan or an earlier candidate this same run — so a run
	   of ten pages that all contain images pre-ticks only the first. With
	   `keepRepeatedErrorPages` set, a candidate whose only findings repeat
	   ones already seen is pre-ticked too.
	   `options`:
	     - targets: { [targetId]: boolean } — enabled targets, defaults to
	       every target enabled;
	     - existing: candidate-shaped facts (see existingCandidateFacts)
	       for pages already in the sample plan, whose targets count as
	       already satisfied before this batch is considered;
	     - keepRepeatedErrorPages: boolean — the auditor's Sample
	       suggestions setting that also pre-ticks repeat-only pages;
	     - absent: target ids the auditor marked as not on this site, which
	       the unmet lists leave out.
	   Returns `{ items, unmetTargets, unmetTargetIds }`: `items` is
	   `candidates` in the same order, each extended with `ticked`,
	   `reasons` (why ticked, or why not when left unticked) and
	   `targetIds`; `unmetTargets` names, as page types, the enabled targets
	   no page — existing or reviewed — satisfies and the auditor has not
	   marked absent, and `unmetTargetIds` holds their ids. */
	function reviewCandidates(candidates, options) {
		const opts = options || {};
		const enabledTargets = Object.assign({}, defaultSampleTargets(), opts.targets || {});
		const existing = Array.isArray(opts.existing) ? opts.existing : [];
		// The auditor's "keep pages whose only findings repeat ones already
		// seen" preference: it decides these ticks for both reviews, so a
		// repeat-only page is pre-ticked exactly when the setting is on.
		const keepRepeats = !!opts.keepRepeatedErrorPages;
		const safeCandidates = Array.isArray(candidates) ? candidates : [];

		const homepageUrls = computeHomepageUrls(existing.concat(safeCandidates));

		// Targets the existing sample plan already satisfies, before this
		// batch is considered at all.
		const satisfied = new Set();
		existing.forEach(c => candidateTargetIds(c, homepageUrls).forEach(id => satisfied.add(id)));

		const items = safeCandidates.map(candidate => {
			const targetIds = candidateTargetIds(candidate, homepageUrls);
			const newErrors = Number(
				candidate.newViolationCount != null ? candidate.newViolationCount : (candidate.violationCount || 0)
			);

			let ticked = false;
			const reasonsForTicking = [];
			if (newErrors > 0) {
				ticked = true;
				reasonsForTicking.push(`${newErrors} new finding${newErrors === 1 ? '' : 's'}`);
			}
			if (!ticked && keepRepeats && Number(candidate.violationCount || 0) > 0) {
				ticked = true;
				reasonsForTicking.push('repeat findings kept – your setting on the Sample page');
			}

			// Targets this candidate is the first (so far) to satisfy —
			// these both justify a tick and mark the target as covered for
			// every candidate considered afterwards.
			const firstFor = targetIds.filter(id => enabledTargets[id] && !satisfied.has(id));
			if (firstFor.length) {
				ticked = true;
				firstFor.forEach(id => {
					reasonsForTicking.push(SAMPLE_TARGETS_BY_ID[id].firstReason);
					satisfied.add(id);
				});
			}

			const namedNotFirst = targetIds.filter(id => !firstFor.includes(id));
			let reasons;
			if (ticked) {
				// Ticked for novelty and/or a first-satisfied target — still
				// name any other targets this page happens to match, so the
				// reasons stay a complete, honest description.
				if (namedNotFirst.length) reasonsForTicking.push(namedNotFirst.map(id => SAMPLE_TARGETS_BY_ID[id].plainLabel).join(', '));
				reasons = reasonsForTicking;
			} else {
				const reasonsAgainst = [];
				if (namedNotFirst.length) {
					reasonsAgainst.push(`${namedNotFirst.map(id => SAMPLE_TARGETS_BY_ID[id].plainLabel).join(', ')} already covered`);
				} else {
					reasonsAgainst.push('no notable elements');
				}
				reasonsAgainst.push('no new findings');
				reasons = reasonsAgainst;
			}

			return Object.assign({}, candidate, { ticked, reasons, targetIds });
		});

		// The page types list and the review callout read one coverage
		// answer, so they always agree on what is still to find. Unmet
		// targets are named as page types (checklistLabel): a recommendation,
		// not a failure list.
		const unmetRows = sampleCoverage(existing.concat(safeCandidates), { targets: opts.targets, absent: opts.absent })
			.rows.filter(row => row.state === 'unmet');
		const unmetTargets = unmetRows.map(row => SAMPLE_TARGETS_BY_ID[row.id].checklistLabel);
		const unmetTargetIds = unmetRows.map(row => row.id);

		return { items, unmetTargets, unmetTargetIds };
	}

	/* Which enabled page types a set of sample pages covers. `pages` are
	   candidate-shaped facts (see existingCandidateFacts); `options`:
	     - targets: { [targetId]: boolean }, merged over every target enabled;
	     - absent: target ids the auditor marked as not on this site (an
	       array or a Set).
	   Returns `{ rows, met, total, unscanned }`: one row per enabled target
	   in SAMPLE_TARGET_DEFS order, each `{ id, state, pages }`. A row is
	   'met' when any page has it, whatever the absent mark says, else
	   'absent' when marked, else 'unmet'; `pages` lists `{ url, name }` for
	   every page that has it. `total` counts the rows not marked absent,
	   `met` the rows met, and `unscanned` the pages known to be unscanned,
	   whose element-based types (forms, tables, documents, images, video,
	   search) cannot count until they are scanned. */
	function sampleCoverage(pages, options) {
		const opts = options || {};
		const enabledTargets = Object.assign({}, defaultSampleTargets(), opts.targets || {});
		const absentIds = opts.absent instanceof Set ? opts.absent : new Set(Array.isArray(opts.absent) ? opts.absent : []);
		const safePages = (Array.isArray(pages) ? pages : []).filter(page => page && typeof page === 'object');
		const homepageUrls = computeHomepageUrls(safePages);
		const pagesById = {};
		safePages.forEach(page => {
			candidateTargetIds(page, homepageUrls).forEach(id => {
				(pagesById[id] = pagesById[id] || []).push({ url: page.url, name: page.name || page.url });
			});
		});
		const rows = SAMPLE_TARGET_DEFS.filter(t => enabledTargets[t.id]).map(t => {
			const covering = pagesById[t.id] || [];
			let state = 'unmet';
			if (covering.length) state = 'met';
			else if (absentIds.has(t.id)) state = 'absent';
			return { id: t.id, state, pages: covering };
		});
		return {
			rows,
			met: rows.filter(row => row.state === 'met').length,
			total: rows.filter(row => row.state !== 'absent').length,
			unscanned: safePages.filter(page => page.scanned === false).length,
		};
	}

	/* Remove a plan entry (matched by normalised URL) — the per-row
	   "Remove from sample" action. Removing a page from the plan never
	   touches that page's own scan results (session.pages/session.findings
	   are untouched); a removed page can be re-added later through any of
	   the sample-building routes. Entries not matching the URL are left in
	   place; never mutates the input array. */
	function removePlanEntry(plan, url) {
		const safePlan = Array.isArray(plan) ? plan : [];
		const target = normalisePageUrl(url);
		return safePlan.filter(item => !(item && typeof item === 'object' && normalisePageUrl(item.url) === target));
	}

	return {
		normalisePageUrl,
		stripFragment,
		extractSamplePages,
		computeCoverage,
		matchPlanEntry,
		pendingTargets,
		autoPageName,
		addPageToPlan,
		addPagesToPlan,
		renamePlanEntry,
		tabWorkability,
		isRecordablePageUrl,
		parseHttpAddress,
		addRecordingCandidate,
		RECORDING_SCAN_TIMEOUT_MS,
		RECORDING_SCAN_STALE_MS,
		recordingCandidateInFlight,
		recordingCandidateStaleAt,
		settleRecordingCandidates,
		nextRecordingStaleAt,
		settleOrphanedRecordingCandidates,
		updateStoredRecording,
		recordingAfter,
		recordingJustStarted,
		recordingCandidatesForReview,
		SITEMAP_CANDIDATE_CAP,
		SITEMAP_INDEX_CHILD_CAP,
		SITEMAP_INDEX_DEPTH_CAP,
		SITEMAP_FETCH_CAP,
		SITEMAP_MAX_BYTES,
		SITEMAP_ENTRY_CAP,
		SITEMAP_FETCH_TIMEOUT_MS,
		SITEMAP_TIME_BUDGET_MS,
		SITEMAP_OUTCOMES,
		parseRobotsSitemapLines,
		extractLocsFromXml,
		isSitemapIndex,
		parseSitemapText,
		decodeSitemapBytes,
		filterSameOriginCandidates,
		discoverSitemapCandidates,
		scoreCandidates,
		findingNoveltyKey,
		countNewFindings,
		SAMPLE_TARGET_DEFS,
		defaultSampleTargets,
		existingCandidateFacts,
		reviewCandidates,
		sampleCoverage,
		removePlanEntry,
	};
}));
