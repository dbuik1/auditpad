/* Auditpad Workbench — scanner evidence-identity cluster.
   Extracted from the script.js monolith: the pure functions that
   give imported Scanner evidence its identity — tool-name normalisation,
   URL and criteria normalisation, run and occurrence identity signatures,
   provenance construction and the occurrence/provenance merge rules.
   Everything here operates only on its arguments; the import transaction
   itself (which owns the audit state) stays in script.js.
   Loads after workbench-utils.js, whose image and criterion helpers it
   uses, workbench-question-pack.js, whose question id grammar decides
   which imported answers are kept, and workbench-page-identity.js, whose
   address matching form it shares with the Scanner. UMD: browser global
   `WorkbenchEvidence`, module in Node (tests/js/smoke_workbench_evidence.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./workbench-question-pack.js'), require('./workbench-page-identity.js'), () => require('./workbench-copy.js'));
	} else {
		root.WorkbenchEvidence = factory(root.WorkbenchUtils, root.WorkbenchQuestionPack, root.WorkbenchPageIdentity, () => root.WorkbenchCopy);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, WorkbenchQuestionPack, WorkbenchPageIdentity, copyOwner) {
	'use strict';

	if (!WorkbenchQuestionPack || !WorkbenchPageIdentity) {
		throw new Error('workbench-evidence.js needs workbench-question-pack.js and workbench-page-identity.js loaded first');
	}

	const wcagCriterionFromText = WorkbenchUtils.wcagCriterionFromText;
	const safeImageSrc = WorkbenchUtils.safeImageSrc;
	const MAX_IMPORT_IMAGE_CHARS = WorkbenchUtils.MAX_IMPORT_IMAGE_CHARS;
	const cleanImageView = WorkbenchUtils.cleanImageView;

	/* The sentence stored with an imported picture: the page view it was taken
	   under, then the page state it shows where the Scanner has since moved its
	   finding to another state. */
	function importedImageView(view, takenIn) {
		const state = importedStateText(takenIn);
		return cleanImageView([cleanImageView(view, WorkbenchUtils.PAGE_VIEW_CHARS), state && copyOwner().scannerImport.pictureState(state)].filter(Boolean).join('. '));
	}

	// A review item keeps at most this many of its elements; the count beside
	// them keeps the full total.
	const SCANNER_REVIEW_ELEMENT_CAP = 25;

	const SCANNER_TOOL_NAME = 'Auditpad Scanner';
	// The Scanner's pre-Auditpad product name. Exports and stored audits that
	// still carry it describe the same tool, so it is migrated to the new name
	// rather than reported as a second tool.
	const LEGACY_SCANNER_TOOL_NAME = 'Accessibility Audit Scanner';

	function normaliseScannerToolName(name) {
		const trimmed = String(name || '').trim();
		return [LEGACY_SCANNER_TOOL_NAME, 'Fettle Scanner'].includes(trimmed) ? SCANNER_TOOL_NAME : trimmed;
	}

	// The address matching form the Scanner's sample plan uses too, so a
	// Scanner export's pages land on the sample pages they were scanned as.
	const normaliseImportUrl = WorkbenchPageIdentity.normalisePageUrl;

	function scannerImportCriteria(rawCriteria, fallback) {
		const source = Array.isArray(rawCriteria) && rawCriteria.length ? rawCriteria : [fallback].filter(Boolean);
		return source
			.map(c => wcagCriterionFromText((c && (c.wcagText || c.text)) || (c && c.wcag) || ''))
			.filter(Boolean)
			.filter((item, index, arr) => arr.findIndex(other => other.wcag === item.wcag) === index);
	}

	function scannerImportIdentityVersion(data, incoming) {
		const value = Number((incoming && incoming.identityVersion) || (data && data.identityVersion) || 0);
		return Number.isInteger(value) && value > 0 ? value : 0;
	}

	function scannerImportRunProvenance(data, incoming, sourcePageIds) {
		const scanner = data && data.scanner && typeof data.scanner === 'object' ? data.scanner : {};
		const engine = data && data.engine && typeof data.engine === 'object' ? data.engine : {};
		const browser = data && data.browser && typeof data.browser === 'object' ? data.browser : null;
		const run = data && data.run && typeof data.run === 'object' ? data.run : {};
		const runId = String((data && data.runId) || run.id || '').trim();
		const runIdentitySource = String(run.identitySource || (runId ? 'persisted' : 'legacy-unavailable')).trim();
		return {
			identityVersion: scannerImportIdentityVersion(data, incoming),
			provenanceStatus: scannerImportIdentityVersion(data, incoming) && runId ? 'source' : 'legacy-inferred',
			runId,
			runIdentitySource,
			runKey: runId || `legacy-run\u001f${String(data && data.exportedAt || run.exportedAt || '')}\u001f${String(browser && browser.name || '')}\u001f${String(browser && browser.version || '')}`,
			scannerVersion: String(scanner.version || (run.scanner && run.scanner.version) || data.scannerVersion || '').trim(),
			browser: browser ? JSON.parse(JSON.stringify(browser)) : (run.browser ? JSON.parse(JSON.stringify(run.browser)) : null),
			engine: JSON.parse(JSON.stringify(Object.keys(engine).length ? engine : (run.engine || {}))),
			exportedAt: String(data && data.exportedAt || '').trim(),
			sourceFindingId: String(incoming && incoming.id || '').trim(),
			sourceFindingIds: Array.isArray(incoming && incoming.sourceFindingIds) ? incoming.sourceFindingIds.map(id => String(id || '').trim()).filter(Boolean) : [],
			sourceRuleId: String(incoming && incoming.ruleId || '').trim(),
			sourceStateLabel: importedStateText(incoming && incoming.stateLabel),
			sourceTool: String(incoming && incoming.tool || data.tool || scanner.name || '').trim(),
			sourcePageIds: Array.isArray(incoming && incoming.sourcePageIds)
				? incoming.sourcePageIds.map(id => String(id || '').trim()).filter(Boolean)
				: sourcePageIds.slice(),
			// An export that lists no source findings still says when the auditor
			// recorded the problem, and the report credits it from this list.
			sourceFindings: Array.isArray(incoming && incoming.sourceFindings) && incoming.sourceFindings.length
				? sanitiseScannerSourceEvidence(incoming.sourceFindings)
				: (incoming && incoming.source ? [{ id: String(incoming.id || '').trim(), source: String(incoming.source) }] : []),
		};
	}

	function scannerLegacyRunKey(data) {
		const scanner = data && data.scanner && typeof data.scanner === 'object' ? data.scanner : {};
		const browser = data && data.browser && typeof data.browser === 'object' ? data.browser : {};
		const engine = data && data.engine && typeof data.engine === 'object' ? data.engine : {};
		const material = JSON.stringify({
			exportedAt: String(data && data.exportedAt || ''),
			scanner: [String(scanner.name || data && data.tool || ''), String(scanner.version || '')],
			browser: [String(browser.name || ''), String(browser.version || '')],
			engine: [String(engine.name || ''), String(engine.version || '')],
			pages: (Array.isArray(data && data.samplePages) ? data.samplePages : []).map(page => [String(page && page.id || ''), String(page && page.url || '')]),
			coverage: Array.isArray(data && data.coverage) ? data.coverage : [],
		});
		let hash = 2166136261;
		for (let index = 0; index < material.length; index++) {
			hash ^= material.charCodeAt(index);
			hash = Math.imul(hash, 16777619);
		}
		return `legacy-run-${(hash >>> 0).toString(36)}`;
	}

	// The browser and the Scanner can both update during an audit, so neither
	// says whether two files are from the same one.
	function scannerRunIdentitySignature(run) {
		return JSON.stringify({
			identityVersion: Number(run && run.identityVersion || 0),
			runId: String(run && run.runId || ''),
			startedAt: String(run && run.startedAt || ''),
		});
	}

	// ---- Duplicate-screenshot handling ----
	// Screenshots are almost all of an audit's stored bytes, and the same
	// base64 string held twice doubles that cost while adding no evidence.
	// These helpers let intake and the merge rules keep exactly one stored
	// copy of each image: a blanked field always has a byte-identical
	// original retained on the same finding, so nothing is lost.

	// Bytes only. A `fettle-screenshot:` reference is deliberately not
	// recognised here: the dedupe compares and blanks image payloads, and a
	// reference is a name whose bytes live in the evidence store, so treating
	// one as an image would blank a pointer and lose the screenshot behind it.
	// workbench-storage.js carries the other half of this pair, at
	// stripEmbeddedImages.
	function isEmbeddedImage(value) {
		return typeof value === 'string' && /^data:/i.test(value.trim());
	}

	/** Every data: URL in a structure, collected into a Set (created or given). */
	function collectEmbeddedImages(value, into) {
		const set = into || new Set();
		if (Array.isArray(value)) { value.forEach(item => collectEmbeddedImages(item, set)); return set; }
		if (value && typeof value === 'object') {
			Object.keys(value).forEach(key => collectEmbeddedImages(value[key], set));
			return set;
		}
		if (isEmbeddedImage(value)) set.add(value.trim());
		return set;
	}

	/** Pure copy of `value` with every data: URL already in `known` emptied. */
	function blankKnownImages(value, known) {
		if (Array.isArray(value)) return value.map(item => blankKnownImages(item, known));
		if (value && typeof value === 'object') {
			const copy = {};
			Object.keys(value).forEach(key => { copy[key] = blankKnownImages(value[key], known); });
			return copy;
		}
		if (isEmbeddedImage(value) && known.has(value.trim())) return '';
		return value;
	}

	/** JSON with every object's fields in one order, so records that differ
	 *  only in field order compare equal. */
	function orderedJson(value) {
		return JSON.stringify(value, (key, held) => (held && typeof held === 'object' && !Array.isArray(held)
			? Object.fromEntries(Object.keys(held).sort().map(name => [name, held[name]]))
			: held));
	}

	/**
	 * The comparison form of an occurrence: everything except the export
	 * timestamp and the version ledger itself. A re-export of the same scan
	 * differs only in `exportedAt`, and treating that as changed evidence
	 * made every re-import append a full copy of every occurrence — the
	 * storage growth that filled the browser quota on repeat imports.
	 */
	function occurrenceEvidenceKey(occurrence) {
		const copy = JSON.parse(JSON.stringify(occurrence || {}));
		delete copy.exportedAt;
		delete copy.evidenceVersions;
		return orderedJson(copy);
	}

	/** The comparison form of a single run: everything except the export timestamp. */
	function runComparisonKey(run) {
		const copy = JSON.parse(JSON.stringify(run || {}));
		delete copy.exportedAt;
		return orderedJson(copy);
	}

	/**
	 * The single runs a record stands for. A record holding a run list is
	 * usually the summary of one of them. One that says more fills in what the
	 * run with its id leaves out. Where runs that differ share that id, or none
	 * has it, it joins the list as a run of its own, so no evidence goes with
	 * the nesting or moves to the wrong run.
	 */
	function singleRuns(record) {
		const { runs, ...own } = record || {};
		const listed = listedRuns(runs);
		const differing = run => Object.keys(own)
			.filter(field => field !== 'exportedAt' && orderedJson(own[field]) !== orderedJson(run[field]));
		if (listed.some(run => !differing(run).length)) return listed;
		const same = run => own.runId && run.runId === own.runId && differing(run).every(field => !(field in run));
		const oneRun = new Set(listed.filter(run => run.runId === own.runId).map(runComparisonKey)).size === 1;
		return oneRun && listed.some(same) ? listed.map(run => (same(run) ? { ...own, ...run } : run)) : [own, ...listed];
	}

	function listedRuns(runs) {
		return (Array.isArray(runs) ? runs : []).filter(run => run && typeof run === 'object').flatMap(singleRuns);
	}

	function sanitiseScannerSourceEvidence(value, key = '') {
		if (Array.isArray(value)) return value.map(item => sanitiseScannerSourceEvidence(item));
		if (value && typeof value === 'object') {
			const clean = {};
			Object.keys(value).forEach(childKey => { clean[childKey] = sanitiseScannerSourceEvidence(value[childKey], childKey); });
			return clean;
		}
		if (typeof value === 'string' && (/(?:image|screenshot|dataurl)$/i.test(key) || /^data:image\//i.test(value.trim()))) {
			const trimmed = value.trim();
			return trimmed.length <= MAX_IMPORT_IMAGE_CHARS ? safeImageSrc(trimmed) : '';
		}
		return value;
	}

	/**
	 * Re-encode every screenshot a parsed Scanner export carries.
	 *
	 * Pasted screenshots are compressed at intake; Scanner screenshots arrive
	 * already encoded and can be far larger, so stored as they came, an import
	 * would ask localStorage for far more than the same evidence would cost if
	 * the auditor had pasted it. `transform` is an async function taking a data
	 * URL and resolving to its replacement — script.js binds the Workbench's
	 * own compression, and a test can pass a stub.
	 *
	 * Only strings the import would accept anyway are transformed, and a result
	 * that fails the same check is discarded in favour of the original, so this
	 * pass can add nothing the validation would refuse. Identical images are
	 * transformed once: an export repeats the same screenshot across a
	 * finding, its occurrences and its source record.
	 *
	 * Pure: returns a new structure and never modifies its argument.
	 */
	async function compressScannerImportImages(data, transform) {
		if (typeof transform !== 'function') return data;
		const done = new Map();
		async function replacement(original) {
			if (done.has(original)) return done.get(original);
			let next = original;
			try {
				const result = await transform(original);
				if (typeof result === 'string' && result.length <= MAX_IMPORT_IMAGE_CHARS && safeImageSrc(result)) next = result;
			} catch (err) {
				// Keep what arrived; the import's own validation is the gate.
			}
			done.set(original, next);
			return next;
		}
		async function walk(value) {
			if (Array.isArray(value)) {
				const out = [];
				for (const item of value) out.push(await walk(item));
				return out;
			}
			if (value && typeof value === 'object') {
				const out = {};
				for (const key of Object.keys(value)) out[key] = await walk(value[key]);
				return out;
			}
			if (typeof value !== 'string') return value;
			const trimmed = value.trim();
			if (trimmed.length > MAX_IMPORT_IMAGE_CHARS || !safeImageSrc(trimmed)) return value;
			return replacement(trimmed);
		}
		return walk(data);
	}

	function scannerImportOccurrences(data, incoming, pageIdMap, mappedPages) {
		const sourcePageIds = (Array.isArray(incoming.pages) ? incoming.pages : [incoming.page]).filter(Boolean);
		const provenance = scannerImportRunProvenance(data, incoming, sourcePageIds);
		const rawOccurrences = Array.isArray(incoming.occurrences) && incoming.occurrences.length
			? incoming.occurrences
			: (Array.isArray(incoming.elements) && incoming.elements.length ? incoming.elements : []);
		// A problem logged by hand names no element. It takes its identity from
		// the Scanner finding, so a later file from the same audit finds it again.
		const wholeFindings = provenance.identityVersion && !rawOccurrences.length
			? provenance.sourceFindings.filter(source => String(source?.id || '').trim())
			: [];
		const occurrenceRows = rawOccurrences.length
			? rawOccurrences.map((occurrence, index) => ({ occurrence, index }))
			: wholeFindings.length ? wholeFindings.map((source, index) => ({
				occurrence: { id: `${source.id}:finding`, sourceFindingId: source.id, sourcePageId: source.sourcePageId, pageId: source.pageId },
				index,
			}))
			: sourcePageIds.map((sourcePageId, index) => ({ occurrence: { sourcePageId }, index }));
		if (!occurrenceRows.length) occurrenceRows.push({ occurrence: {}, index: 0 });
		return occurrenceRows.map(({ occurrence, index }) => {
			const raw = occurrence && typeof occurrence === 'object' ? sanitiseScannerSourceEvidence(occurrence) : {};
			// The raw fields spread onto the occurrence below carry the
			// occurrence's own screenshots; the lossless snapshot repeats
			// only the non-image fields, keeping each image stored once.
			const sourceRecord = blankKnownImages(JSON.parse(JSON.stringify(raw)), collectEmbeddedImages(raw));
			const sourcePageId = String(raw.sourcePageId || sourcePageIds[index] || sourcePageIds[0] || raw.pageId || '').trim();
			const exportPageId = String(raw.pageId || sourcePageIds[index] || sourcePageIds[0] || '').trim();
			const sourceOccurrenceId = String(raw.id || raw.occurrenceId || '').trim();
			const sourceFindingId = String(raw.sourceFindingId || provenance.sourceFindingId).trim();
			const legacyId = [
				provenance.exportedAt,
				provenance.browser && provenance.browser.name,
				provenance.browser && provenance.browser.version,
				sourceFindingId,
				sourcePageId,
				index,
			].map(value => String(value || '')).join('\u001f');
			const stateId = provenance.sourceStateLabel ? (importedStateText(raw.stateId) || importedStateText(incoming && incoming.stateId)) : '';
			const built = Object.assign({}, raw, {
				identityVersion: Number(raw.identityVersion) || provenance.identityVersion,
				provenanceStatus: provenance.provenanceStatus,
				sourceOccurrenceId,
				occurrenceKey: provenance.identityVersion
					? `${provenance.identityVersion}\u001f${provenance.runKey}\u001f${sourceOccurrenceId}`
					: `legacy\u001f${legacyId}`,
				runId: provenance.runId,
				runKey: provenance.runKey,
				sourceFindingId,
				sourcePageId,
				workbenchPageId: pageIdMap[exportPageId] || pageIdMap[sourcePageId] || mappedPages[index] || mappedPages[0] || '',
				ruleId: provenance.sourceRuleId,
				stateLabel: provenance.sourceStateLabel,
				sourceKind: String(incoming.source || '').trim(),
				browser: provenance.browser,
				engine: provenance.engine,
				scannerVersion: provenance.scannerVersion,
				exportedAt: provenance.exportedAt,
				findingDescription: String(incoming.description || ''),
				recommendation: String(incoming.recommendation || ''),
				recommendationKind: String(incoming.recommendationKind || ''),
				sourceRecord,
				sourceFinding: {
					id: provenance.sourceFindingId,
					description: String(incoming.description || ''),
					recommendation: String(incoming.recommendation || ''),
					recommendationKind: String(incoming.recommendationKind || ''),
					wcagCriteria: Array.isArray(incoming.wcagCriteria) ? JSON.parse(JSON.stringify(incoming.wcagCriteria)) : [],
					// The representative screenshot this described is stored on
					// the finding itself (import validates and keeps the same
					// value); a per-occurrence copy re-stored it once per
					// element, multiplying the audit's storage cost.
					image: '',
				},
			});
			// The state id rides beside the Scanner's state label only; an
			// occurrence scanned on the page itself carries neither.
			if (stateId) built.stateId = stateId;
			else delete built.stateId;
			return built;
		});
	}

	function scannerOccurrenceIdentitySignature(occurrence) {
		return JSON.stringify({
			sourceFindingId: occurrence.sourceFindingId || '',
			sourcePageId: occurrence.sourcePageId || '',
			ruleId: occurrence.ruleId || '',
			stateLabel: occurrence.stateLabel || '',
			targetPath: Array.isArray(occurrence.targetPath) ? occurrence.targetPath : null,
			target: occurrence.target || '',
			frame: occurrence.frame || '',
		});
	}

	/**
	 * How a stored occurrence relates to an arriving one under the same
	 * occurrence key: 'same' evidence, 'moved' (the same element on the same
	 * page under another state, because the Scanner renamed the state or
	 * handed the evidence to another state that shows it), or a 'conflict'.
	 * The source finding id may change in a move: the Scanner splits a finding
	 * whose elements go to different states.
	 */
	function scannerOccurrenceIdentityVerdict(previous, occurrence) {
		const before = scannerOccurrenceIdentitySignature(previous);
		const after = scannerOccurrenceIdentitySignature(occurrence);
		if (before === after) return 'same';
		if (!previous.stateLabel || !occurrence.stateLabel || previous.stateLabel === occurrence.stateLabel) return 'conflict';
		const element = item => scannerOccurrenceIdentitySignature(Object.assign({}, item, { stateLabel: '', sourceFindingId: '' }));
		return element(previous) === element(occurrence) ? 'moved' : 'conflict';
	}

	function mergeScannerSourceOccurrences(existing, incoming) {
		const target = Array.isArray(existing.sourceOccurrences) ? existing.sourceOccurrences : [];
		for (const occurrence of incoming) {
			const match = target.find(item => item.occurrenceKey === occurrence.occurrenceKey);
			if (!match) {
				target.push(occurrence);
				continue;
			}
			if (occurrence.identityVersion && scannerOccurrenceIdentityVerdict(match, occurrence) === 'conflict') {
				return false;
			}
			// Moved evidence takes its new state and source finding, so the next
			// export of it compares as the same. The stored label is the
			// Scanner's, never the auditor's wording.
			if (match.stateLabel !== occurrence.stateLabel) {
				match.stateLabel = occurrence.stateLabel;
				match.sourceFindingId = occurrence.sourceFindingId;
				if (occurrence.stateId) match.stateId = occurrence.stateId;
			}
			// Compare and store with duplicate images blanked: the images
			// the match already holds (and the finding's own) count as
			// present, so a re-export that repeats them is recognised as
			// unchanged and a genuinely new version stores only new bytes.
			const known = collectEmbeddedImages([existing.image, existing.images, match]);
			const incomingBlanked = blankKnownImages(occurrence, known);
			const incomingKey = occurrenceEvidenceKey(incomingBlanked);
			if (occurrenceEvidenceKey(blankKnownImages(match, known)) !== incomingKey) {
				if (!Array.isArray(match.evidenceVersions)) match.evidenceVersions = [];
				if (!match.evidenceVersions.some(version => occurrenceEvidenceKey(version) === incomingKey)) {
					match.evidenceVersions.push(incomingBlanked);
				}
			}
		}
		existing.sourceOccurrences = target;
		return true;
	}

	function mergeScannerRunProvenance(existing, incoming) {
		const [incomingRun, ...others] = singleRuns(incoming);
		if (others.length) {
			[incomingRun, ...others].forEach(run => mergeScannerRunProvenance(existing, run));
			return;
		}
		const provenance = existing.scannerProvenance;
		const known = collectEmbeddedImages([existing.image, existing.images]);
		if (provenance && typeof provenance === 'object') collectEmbeddedImages(provenance, known);
		const run = blankKnownImages(incomingRun, known);
		if (!provenance || typeof provenance !== 'object') {
			// The flattened summary repeats the run's scalar identity for the
			// finding-level readers; the heavy per-run source evidence lives
			// once, on the run entry itself.
			const summary = Object.assign({}, run);
			delete summary.sourceFindings;
			summary.runs = [run];
			existing.scannerProvenance = summary;
			return;
		}
		const runs = singleRuns(JSON.parse(JSON.stringify(provenance)));
		const incomingKey = runComparisonKey(run);
		if (!runs.some(entry => runComparisonKey(blankKnownImages(entry, known)) === incomingKey)) runs.push(run);
		existing.scannerProvenance.runs = runs;
	}

	/**
	 * Folds a finding's legacy scalar `image` into the canonical `images`
	 * array and removes the scalar. Screenshots are stored once, in `images`;
	 * a scalar `image` remains valid input from older exports and stored
	 * audits, so every reader still accepts it. Mutates and returns the
	 * finding; running it again changes nothing.
	 */
	function normaliseFindingImages(finding) {
		if (!finding || typeof finding !== 'object') return finding;
		const images = Array.isArray(finding.images) ? finding.images.slice() : [];
		const legacy = typeof finding.image === 'string' ? finding.image : '';
		if (legacy && !images.includes(legacy)) {
			// The page view describes the picture this one goes ahead of.
			if (images.length) delete finding.screenshotView;
			if (images.length && finding.pictureWords) delete finding.screenshotCaption;
			images.unshift(legacy);
		}
		if (Array.isArray(finding.images) || legacy) {
			finding.images = images.filter((src, index, arr) => arr.indexOf(src) === index);
		}
		if ('image' in finding) delete finding.image;
		return finding;
	}

	/**
	 * Storage dedupe for audits stored before the intake rules above.
	 *
	 * Earlier imports stored the same screenshot several times over: once on
	 * the finding, once per occurrence inside `sourceFinding`, again inside
	 * each occurrence's raw `sourceRecord` snapshot, and once per run in the
	 * provenance ledger — with the first run's evidence serialised twice via
	 * the flattened summary. Re-imports then appended occurrence versions and
	 * run entries that differed only in `exportedAt`. Together these filled
	 * the browser storage budget with byte-identical copies.
	 *
	 * This pass blanks every copy whose identical original is retained on the
	 * same finding and drops export-timestamp-only duplicates. Only byte-equal
	 * strings are ever blanked, so no unique evidence is touched. Mutates and
	 * returns `auditData`; running it again changes nothing.
	 */
	function dedupeStoredScannerEvidence(auditData) {
		const findings = Array.isArray(auditData && auditData.findings) ? auditData.findings : [];
		findings.forEach(finding => {
			if (!finding || typeof finding !== 'object') return;
			// Fold the legacy scalar into `images` first, so the retained
			// originals this pass blanks copies against are the same set as
			// before the fold.
			normaliseFindingImages(finding);
			const findingImages = collectEmbeddedImages([finding.images]);

			const provenance = finding.scannerProvenance;
			if (provenance && typeof provenance === 'object') {
				const listed = Array.isArray(provenance.runs) && provenance.runs.length > 0;
				const runs = listed ? singleRuns(blankKnownImages(provenance, findingImages)) : [];
				// The list now holds everything the record itself says, so
				// the source evidence stays once, on its run.
				if (listed) delete provenance.sourceFindings;
				// Drop runs that differ only in their export timestamp, then
				// blank each against every run kept before it.
				const seenRuns = new Set();
				const keptRuns = [];
				const runKnown = new Set(findingImages);
				runs.forEach(entry => {
					const key = runComparisonKey(entry);
					if (seenRuns.has(key)) return;
					const blanked = blankKnownImages(entry, runKnown);
					const blankedKey = runComparisonKey(blanked);
					if (seenRuns.has(blankedKey)) return;
					seenRuns.add(key).add(blankedKey);
					collectEmbeddedImages(blanked, runKnown);
					keptRuns.push(blanked);
				});
				if (listed) provenance.runs = keptRuns;
			}

			(Array.isArray(finding.sourceOccurrences) ? finding.sourceOccurrences : []).forEach(occurrence => {
				if (!occurrence || typeof occurrence !== 'object') return;
				if (occurrence.sourceFinding && typeof occurrence.sourceFinding === 'object'
					&& isEmbeddedImage(occurrence.sourceFinding.image)
					&& findingImages.has(occurrence.sourceFinding.image.trim())) {
					occurrence.sourceFinding.image = '';
				}
				if (occurrence.sourceRecord && typeof occurrence.sourceRecord === 'object') {
					const ownImages = collectEmbeddedImages(Object.assign({}, occurrence, { sourceRecord: null, evidenceVersions: null }));
					occurrence.sourceRecord = blankKnownImages(occurrence.sourceRecord, ownImages);
				}
				if (Array.isArray(occurrence.evidenceVersions)) {
					const withoutVersions = Object.assign({}, occurrence, { evidenceVersions: undefined });
					delete withoutVersions.evidenceVersions;
					const known = collectEmbeddedImages([finding.images, withoutVersions]);
					const currentKey = occurrenceEvidenceKey(blankKnownImages(withoutVersions, known));
					const seen = new Set([currentKey]);
					const kept = [];
					occurrence.evidenceVersions.forEach(version => {
						const blanked = blankKnownImages(version, known);
						const key = occurrenceEvidenceKey(blanked);
						if (seen.has(key)) return;
						seen.add(key);
						kept.push(blanked);
					});
					if (kept.length) occurrence.evidenceVersions = kept;
					else delete occurrence.evidenceVersions;
				}
			});
		});
		return auditData;
	}

	/* ---- Draft-scoped audit helpers ----------------------------------------
	   The audit-reading helpers the merge rules below need, each taking the
	   audit it works on as its first argument instead of reading a closure
	   variable. script.js keeps one-line binders over the audit it owns, so
	   no call site changed when these moved. */

	// Optional page-state qualifier (a page-state scan): a Scanner finding may
	// record that the page was scanned with a dialog or menu open. The label
	// only ever qualifies display text - it never joins page-id maths, so
	// Site-wide derivation is untouched.
	function findingStateLabel(finding) {
		return String(finding?.stateLabel || '').trim();
	}

	// The state label as the Scanner exported it. The auditor may reword the
	// visible label, so import matching reads this one; a finding stored
	// before it was kept falls back to the label its first run recorded, then
	// to the visible label.
	function findingScannerStateLabel(finding) {
		if (typeof finding?.scannerStateLabel === 'string') return finding.scannerStateLabel.trim();
		const recorded = finding?.scannerProvenance?.sourceStateLabel;
		if (typeof recorded === 'string') return recorded.trim();
		return findingStateLabel(finding);
	}

	function explicitScreenshotState(source) {
		const state = String(source?.screenshotState || source?.screenshotEvidence?.state || '').trim();
		return ['present', 'not-required', 'declined', 'unsupported', 'failed', 'lost'].includes(state) ? state : '';
	}

	// The only supported way to read a finding's screenshots. Findings store
	// them in `images`; a scalar `image` is accepted as legacy input from
	// older stored audits and older Scanner exports.
	function findingImageList(finding) {
		const images = Array.isArray(finding?.images) ? finding.images : [];
		const all = [...images];
		if (finding?.image) all.unshift(finding.image);
		// Strict validation, not a prefix check — an attribute-breakout payload
		// can hide behind a `data:image/` prefix (see safeImageSrc).
		return all.map(safeImageSrc).filter(Boolean)
			.filter((src, index, arr) => arr.indexOf(src) === index);
	}

	// Finding selections never fold all-pages to Site-wide — individual page
	// ids are preserved in JSON, with Site-wide derived only for labels.
	function normaliseFindingPageSelection(auditData, pageIds) {
		return WorkbenchUtils.normalisePageSelection(pageIds, ((auditData && auditData.samplePages) || []).map(p => p.id));
	}

	function findingPageIds(auditData, finding, { chosen = false } = {}) {
		const pages = Array.isArray(finding?.pages) ? finding.pages : [];
		if (!chosen && finding?.siteWide === true) return ['site-wide'];
		if (pages.length) return normaliseFindingPageSelection(auditData, pages);
		return finding?.page ? normaliseFindingPageSelection(auditData, [finding.page]) : [];
	}

	function elementInventory(auditData) {
		if (!auditData.elementInventory || typeof auditData.elementInventory !== 'object') auditData.elementInventory = {};
		return auditData.elementInventory;
	}

	function addElementToInventory(auditData, typeId, pageId) {
		if (!typeId || !pageId) return false;
		const inv = elementInventory(auditData);
		if (!Array.isArray(inv[typeId])) inv[typeId] = [];
		if (inv[typeId].includes(pageId)) return false;
		inv[typeId].push(pageId);
		return true;
	}

	// Auto-log element types implied by an automated finding's WCAG criterion.
	function autoLogElementsFromFinding(auditData, finding, criterionElements) {
		if (!finding || finding.section !== 'p1-automated') return;
		const pages = findingPageIds(auditData, finding);
		if (!pages.length) return;
		WorkbenchUtils.findingCriteria(finding).forEach(criterion => {
			const num = String(criterion.wcag || '').match(/\d+\.\d+\.\d+/);
			const key = num ? num[0] : criterion.wcag;
			const types = (criterionElements || {})[key];
			if (!types) return;
			pages.forEach(pageId => types.forEach(t => addElementToInventory(auditData, t, pageId)));
		});
	}

	function automatedToolNames(auditData) {
		const pd = auditData.projectDetails || {};
		// Every tool without a key of its own is stored as Other, its names
		// joined by commas in automatedToolOther; each is a tool of its own.
		return (pd.automatedTools || []).flatMap(t => {
			if (t !== 'Other') return [t];
			const names = String(pd.automatedToolOther || '').split(',').map(name => name.trim()).filter(Boolean);
			return names.length ? names : ['Other automated tool'];
		});
	}

	function automatedFindingsForTool(auditData, toolName) {
		if (!toolName) return [];
		return (auditData.findings || []).filter(f => f.section === 'p1-automated' && f.tool === toolName);
	}

	function automatedNoErrorStore(auditData) {
		const pd = auditData.projectDetails || (auditData.projectDetails = {});
		if (!pd.automatedToolNoErrors || typeof pd.automatedToolNoErrors !== 'object') pd.automatedToolNoErrors = {};
		return pd.automatedToolNoErrors;
	}

	function hasAutomatedNoErrorConfirmation(auditData, toolName) {
		return !!toolName && automatedNoErrorStore(auditData)[toolName] === true;
	}

	function setAutomatedNoErrorConfirmation(auditData, toolName, on) {
		if (!toolName) return;
		const store = automatedNoErrorStore(auditData);
		if (on) store[toolName] = true;
		else delete store[toolName];
	}

	function clearAutomatedNoErrorConfirmation(auditData, toolName) {
		setAutomatedNoErrorConfirmation(auditData, toolName, false);
		const created = auditData.preferences?.guidedAutoNoErrorTools;
		if (Array.isArray(created)) {
			const i = created.indexOf(toolName);
			if (i >= 0) created.splice(i, 1);
		}
	}

	function findQuestionConfig(checklistConfig, questionId) {
		for (const section of Object.values(checklistConfig || {})) {
			for (const q of section) {
				if (q.id === questionId) return q;
				if (q.subQuestion?.id === questionId) return q.subQuestion;
			}
		}
		return null;
	}

	const MAX_NAMED_PACKS = 5;
	const MAX_PACK_ID_LENGTH = 80;

	// The ids a question set can answer, by the question pack format's own
	// grammar: the shared bank's q-p<n>-… checks, which a pack may also
	// restore, and a pack's own qx-<organisation>-… checks. Any other id,
	// including a property name such as __proto__, is refused rather than
	// stored on the checklist.
	function isAnswerableQuestionId(questionId) {
		return WorkbenchQuestionPack.isQuestionId(questionId);
	}

	// The packs an export was answered under that this Workbench has not
	// composed at the same version, as { id, version } for the import message.
	function questionPacksNotComposed(incomingRecord, composedPacks) {
		const incoming = incomingRecord && Array.isArray(incomingRecord.packs) ? incomingRecord.packs : [];
		const composed = new Set((Array.isArray(composedPacks) ? composedPacks : [])
			.filter(pack => pack && typeof pack.id === 'string')
			.map(pack => `${pack.id}\u0000${Number(pack.version) || 1}`));
		const missing = [];
		incoming.forEach(pack => {
			if (!pack || typeof pack.id !== 'string' || missing.length >= MAX_NAMED_PACKS) return;
			const id = pack.id.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_PACK_ID_LENGTH);
			const version = Number.isInteger(pack.version) && pack.version > 0 ? pack.version : 1;
			if (!id || composed.has(`${id}\u0000${version}`)) return;
			if (missing.some(entry => entry.id === id && entry.version === version)) return;
			missing.push({ id, version });
		});
		return missing;
	}

	/* ---- Scanner merge-import rules ----------------------------------------
	   The whole rule body for merging a parsed Scanner export into a draft
	   audit. It mutates `draft` in place and returns codes and counts; every
	   user-facing sentence is assembled by script.js, which owns the copy
	   scan. No DOM, no storage, no wall clock and no id minting of its own —
	   the caller injects the envelope contract, the effective question bank,
	   the id minter and the report-prose catalogue, so this stays a leaf
	   module testable directly in Node. */

	/* What an export says of one picture, over every source record that holds
	   it: an empty string stands for a record that names no other state, so
	   records that disagree leave the words here alone. */
	function movedPictureViews(incoming, image) {
		const holding = sources => sources.filter(source => source && safeImageSrc(String(source.screenshot || '').trim()) === image);
		const recorded = holding(Array.isArray(incoming.sourceFindings) ? incoming.sourceFindings : []);
		const shown = { screenshot: incoming.image, screenshotView: incoming.imageView, screenshotStateLabel: incoming.screenshotStateLabel };
		return new Set((recorded.length ? recorded : holding([shown]))
			.map(source => (importedStateText(source.screenshotStateLabel) ? importedImageView(source.screenshotView, source.screenshotStateLabel) : '')));
	}

	const STATE_SCAN_TEXT_LIMIT = 300;
	const STATE_SCAN_REFERENCE_LIMIT = 5000;
	const STATE_TEXT_UNPRINTABLE = /[\u0000-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]/g;

	/* Imported page-state text: a state label, a state id or a trigger's
	   name. Only a string counts, so a number or an object in the file never
	   becomes a label. Control characters cannot go into a Word file and
	   bidirectional formatting characters would reorder the text around the
	   label, so both are removed; line and tab controls read as a space. */
	function importedStateText(value) {
		if (typeof value !== 'string') return '';
		const text = value.replace(/[\t\n\v\f\r\u0085]/g, ' ').replace(STATE_TEXT_UNPRINTABLE, '').trim();
		return Array.from(text).slice(0, STATE_SCAN_TEXT_LIMIT).join('').trim();
	}

	function stateScanLabelId(label) {
		return `manual|${String(label || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()}`;
	}

	/**
	 * The scanned states an export records for one page, kept as plain data
	 * on the page record. `runKey` names the run that exported them, so a
	 * later export of the same run can recognise a renamed state.
	 */
	function importedStateScans(incoming, runKey) {
		const text = importedStateText;
		const count = value => Math.max(0, Math.floor(Number(value) || 0));
		const seen = new Set();
		return (Array.isArray(incoming) ? incoming : []).reduce((list, scan) => {
			if (!scan || typeof scan !== 'object') return list;
			const label = text(scan.label);
			if (!label) return list;
			const id = text(scan.id) || stateScanLabelId(label);
			if (seen.has(id)) return list;
			seen.add(id);
			list.push({
				id,
				label,
				kind: text(scan.kind),
				origin: text(scan.origin),
				trigger: scan.trigger && typeof scan.trigger === 'object'
					? { name: text(scan.trigger.name), role: text(scan.trigger.role) }
					: null,
				openWith: (Array.isArray(scan.openWith) ? scan.openWith : []).map(text).filter(Boolean).slice(0, 20),
				scannedAt: typeof scan.scannedAt === 'string' || typeof scan.scannedAt === 'number' ? scan.scannedAt : null,
				violationCount: count(scan.violationCount),
				needsReviewCount: count(scan.needsReviewCount),
				sharedInstanceCount: count(scan.sharedInstanceCount),
				alsoOnPage: (Array.isArray(scan.alsoOnPage) ? scan.alsoOnPage.slice(0, STATE_SCAN_REFERENCE_LIMIT) : [])
					.filter(ref => ref && typeof ref === 'object')
					.map(ref => ({ ruleId: text(ref.ruleId), findingId: text(ref.findingId), occurrenceId: text(ref.occurrenceId), holder: text(ref.holder) })),
				runKeys: runKey ? [runKey] : [],
			});
			return list;
		}, []);
	}

	/**
	 * Fold one export's scanned states into a page record. A state seen again
	 * under the same id and label unions its runs and shared-instance
	 * references and takes the newer counts. The same id under a new label
	 * from a run the record already holds is the Scanner renaming that state:
	 * the record and the page's label list follow the new label, joining the
	 * record that already carries it. Any other difference is a separate
	 * state record.
	 */
	function mergePageStateScans(page, incomingScans) {
		if (!incomingScans.length) return;
		const scans = Array.isArray(page.stateScans) ? page.stateScans : [];
		const states = Array.isArray(page.states) ? page.states : [];
		const unionBy = (list, more, key) => {
			const keys = new Set(list.map(key));
			more.forEach(item => {
				if (!keys.has(key(item))) {
					keys.add(key(item));
					list.push(item);
				}
			});
			return list;
		};
		const refresh = (record, scan) => {
			['kind', 'origin', 'trigger', 'openWith', 'scannedAt', 'violationCount', 'needsReviewCount', 'sharedInstanceCount'].forEach(field => {
				record[field] = JSON.parse(JSON.stringify(scan[field]));
			});
			record.runKeys = unionBy(Array.isArray(record.runKeys) ? record.runKeys : [], scan.runKeys, item => item);
			record.alsoOnPage = unionBy(Array.isArray(record.alsoOnPage) ? record.alsoOnPage : [], scan.alsoOnPage, item => JSON.stringify(item))
				.slice(0, STATE_SCAN_REFERENCE_LIMIT);
		};
		const replaceLabel = (oldLabel, newLabel) => {
			const at = states.indexOf(oldLabel);
			if (at < 0) return;
			if (states.includes(newLabel)) states.splice(at, 1);
			else states[at] = newLabel;
		};
		incomingScans.forEach(scan => {
			const same = scans.find(record => record.id === scan.id && record.label === scan.label);
			if (same) {
				refresh(same, scan);
				// This run held the state under another label before, so its
				// share leaves that record, and a record no run holds goes.
				scans.filter(record => record !== same && record.id === scan.id
					&& (record.runKeys || []).some(key => scan.runKeys.includes(key))).forEach(record => {
					record.runKeys = record.runKeys.filter(key => !scan.runKeys.includes(key));
					if (record.runKeys.length) return;
					scans.splice(scans.indexOf(record), 1);
					if (!scans.some(other => other.label === record.label)) replaceLabel(record.label, same.label);
				});
				return;
			}
			const renamed = scan.runKeys.length
				? scans.find(record => record.id === scan.id && (record.runKeys || []).some(key => scan.runKeys.includes(key)))
				: null;
			if (!renamed) {
				scans.push(scan);
				return;
			}
			const oldLabel = renamed.label;
			let target = renamed;
			if ((renamed.runKeys || []).length > 1) {
				// Other runs still recorded the old label, so only this run's
				// share of the record moves to the new one.
				renamed.runKeys = renamed.runKeys.filter(key => !scan.runKeys.includes(key));
				target = Object.assign({}, scan, { runKeys: [] });
				scans.push(target);
			} else {
				renamed.label = scan.label;
			}
			refresh(target, scan);
			if (!scans.some(record => record.label === oldLabel)) replaceLabel(oldLabel, scan.label);
		});
		page.stateScans = scans;
		if (states.length) page.states = states;
	}

	/**
	 * A finding for evidence that leaves `holder` for another state while the
	 * rest of the holder's evidence stays. It repeats everything the auditor
	 * wrote there; the screenshots and run records describe the holder's own
	 * evidence and stay behind.
	 */
	function findingForMovedEvidence(holder, id) {
		const finding = JSON.parse(JSON.stringify(holder));
		['image', 'images', 'screenshotView', 'screenshotCaption', 'pictureWords', 'screenshotState', 'screenshotReason',
			'screenshotEvidence', 'scannerProvenance', 'scannerStateId', 'page'].forEach(field => delete finding[field]);
		return Object.assign(finding, { id, images: [], pages: [], sourceOccurrences: [] });
	}

	// A finding merged by the auditor holds the rules of every finding it
	// absorbed, so a later scan of any of them lands on it.
	function findingRuleIds(finding) {
		const rules = new Set();
		const provenance = finding && finding.scannerProvenance;
		if (provenance && provenance.sourceRuleId) rules.add(String(provenance.sourceRuleId).trim());
		(Array.isArray(finding && finding.sourceOccurrences) ? finding.sourceOccurrences : []).forEach(occurrence => {
			if (occurrence && occurrence.ruleId) rules.add(String(occurrence.ruleId).trim());
		});
		rules.delete('');
		return rules;
	}

	// What a deleted Scanner finding was, kept so the next import can tell
	// the auditor it was found again instead of listing it as new. One entry
	// per rule the finding held, with the tool, page state, pages and
	// occurrences it covered.
	const DELETED_SCANNER_MEMORY_CAP = 500;
	// Site-wide stands for every page in the sample.
	const deletionPages = (draft, pages) => ((pages || []).includes('site-wide')
		? (draft.samplePages || []).map(page => page.id) : (pages || []));

	// One helper rule covers every finding written with that tool, so its rule
	// and page don't say which one was deleted. Its words and criteria do.
	const HELPER_RULE = /^helper-/;
	const criteriaKeyOf = finding => WorkbenchUtils.findingCriteria(finding).map(c => c.wcag).sort().join(',');
	const sameWriteUp = (entry, description, criteriaKey) =>
		entry.description === description && entry.criteria === criteriaKey;

	function deletedScannerEntries(draft, findings) {
		const entries = [];
		(Array.isArray(findings) ? findings : []).forEach(finding => {
			if (!finding || finding.section !== 'p1-automated') return;
			const occurrences = Array.isArray(finding.sourceOccurrences) ? finding.sourceOccurrences.filter(Boolean) : [];
			const pages = deletionPages(draft, findingPageIds(draft, finding));
			findingRuleIds(finding).forEach(ruleId => {
				const ofRule = item => String(item.ruleId || '').trim() === ruleId;
				entries.push({
					...(HELPER_RULE.test(ruleId)
						? { description: String(finding.description || '').trim(), criteria: criteriaKeyOf(finding) } : {}),
					tool: String(finding.tool || '').trim(),
					ruleId,
					stateLabel: findingScannerStateLabel(finding),
					// A merged finding covers a rule only where that rule failed.
					// A page none of its evidence names belongs to every rule.
					pages: pages.filter(id => {
						const here = occurrences.filter(item => item.workbenchPageId === id);
						return !here.length || here.some(ofRule);
					}),
					keys: occurrences.filter(ofRule).map(item => item.occurrenceKey).filter(Boolean),
				});
			});
		});
		return entries;
	}

	function rememberDeletedScannerFindings(draft, findings) {
		const added = deletedScannerEntries(draft, findings);
		if (!added.length) return;
		const kept = (Array.isArray(draft.deletedScannerFindings) ? draft.deletedScannerFindings : []).concat(added);
		draft.deletedScannerFindings = kept.slice(-DELETED_SCANNER_MEMORY_CAP);
	}

	// Takes the pages and occurrences of `returned` off the deleted list. What
	// else was deleted with them stays deleted.
	function dropDeletedEntries(draft, returned) {
		if (!Array.isArray(draft.deletedScannerFindings) || !returned.length) return;
		draft.deletedScannerFindings = draft.deletedScannerFindings.flatMap(entry => {
			const back = returned.filter(item => entry && item.tool === entry.tool && item.ruleId === entry.ruleId && item.stateLabel === entry.stateLabel);
			if (!back.length) return [entry];
			const held = deletionPages(draft, entry.pages);
			const helper = HELPER_RULE.test(entry.ruleId);
			const keys = (entry.keys || []).filter(key => !back.some(item => item.keys.includes(key)));
			if (helper && !keys.length && (entry.keys || []).length) return [];
			const pages = held.filter(id => !back.some(item => item.pages.includes(id)
				&& (!helper || sameWriteUp(entry, item.description, item.criteria))));
			return pages.length || (!held.length && keys.length) ? [Object.assign({}, entry, { pages, keys })] : [];
		});
	}

	// An Undo that puts findings back also takes them off the deleted list.
	function forgetDeletedScannerFindings(draft, findings) {
		dropDeletedEntries(draft, deletedScannerEntries(draft, findings));
	}

	/**
	 * @param {object} draft the draft audit script.js clones before merging
	 * @param {object} data the parsed Scanner export envelope
	 * @param {object} options
	 *   @param {string}   options.format      the accepted envelope format id
	 *   @param {number}   options.maxVersion  the highest envelope version understood
	 *   @param {object}   options.bank        { checklistConfig, elementTypes,
	 *                                           criterionElements, authoringCapabilities,
	 *                                           questionPacks: [{ id, version }] composed here }
	 *   @param {function} options.newId       () => string, required
	 *   @param {function} [options.now]       () => number, defaults to Date.now
	 *   @param {object}   options.reportProse { provenance, normaliseProvenance }
	 *   @param {boolean}  [options.restoreDeleted] bring back findings the auditor deleted
	 * @returns {{ok:true, counts:object, cleanCoveragePrompt:?object}
	 *          |{ok:false, code:string, detail?:object}}
	 */
	function mergeScannerImportIntoDraft(draft, data, options) {
		const settings = options || {};
		const bank = settings.bank || {};
		const checklistConfig = bank.checklistConfig || {};
		const elementTypes = Array.isArray(bank.elementTypes) ? bank.elementTypes : [];
		const criterionElements = bank.criterionElements || {};
		const authoringCapabilities = bank.authoringCapabilities || [];
		const reportProse = settings.reportProse;
		const newId = settings.newId;
		// An invented id would mint audit identities the caller does not own.
		if (typeof newId !== 'function') throw new Error('mergeScannerImportIntoDraft needs an id minter');
		const now = typeof settings.now === 'function' ? settings.now : Date.now;

		if (!data || typeof data !== 'object' || data.format !== settings.format) {
			return { ok: false, code: 'not-scanner-export' };
		}
		if (!Number.isFinite(data.version) || data.version < 1) {
			return { ok: false, code: 'invalid-version' };
		}
		if (data.version > settings.maxVersion) {
			return { ok: false, code: 'unsupported-version', detail: { actualVersion: data.version } };
		}
		// Mirror the Scanner-side validator: answers only travel on version 2 or
		// later, so a version-1 envelope carrying them is malformed or hand-edited
		// and is refused whole rather than silently importing guided answers.
		if (Array.isArray(data.checklistAnswers) && data.checklistAnswers.length && data.version < 2) {
			return { ok: false, code: 'answers-need-version-2' };
		}

		// Map the export's pages onto the sample-page set: an explicit Workbench
		// page id (from a plan the Scanner adopted) wins, then URL matching, and
		// pages the audit does not have yet are added.
		if (!Array.isArray(draft.samplePages)) draft.samplePages = [];
		const pageIdMap = Object.create(null);
		let newPageCount = 0;
		const exportRunKey = scannerImportRunProvenance(data, null, []).runKey;
		// A file from before one this audit already holds, of the same Scanner
		// audit, adds what is missing here and changes nothing that arrived since.
		const heldRun = (Array.isArray(draft.scannerRuns) ? draft.scannerRuns : []).find(run => run && run.runId && run.runKey === exportRunKey);
		const olderExport = (Array.isArray(heldRun?.exports) ? heldRun.exports : [])
			.some(held => Date.parse(data.exportedAt) < Date.parse(held?.exportedAt));
		(Array.isArray(data.samplePages) ? data.samplePages : []).forEach(incoming => {
			if (!incoming || !incoming.id) return;
			const url = normaliseImportUrl(incoming.url);
			let existing = incoming.workbenchId ? draft.samplePages.find(p => p.id === incoming.workbenchId) : null;
			if (!existing && url) existing = draft.samplePages.find(p => normaliseImportUrl(p.url) === url);
			if (!existing) {
				existing = { id: newId(), name: String(incoming.name || incoming.url || 'Imported page').trim(), url: String(incoming.url || '').trim() };
				draft.samplePages.push(existing);
				newPageCount++;
			}
			// A state is a labelled scan OF the page, never a page of its own:
			// the labels are kept on the page record so the sample list can show
			// which pop-up and dialog views carry evidence.
			let incomingStates = Array.isArray(incoming.states)
				? incoming.states.map(importedStateText).filter(Boolean)
				: [];
			let incomingScans = importedStateScans(incoming.stateScans, exportRunKey);
			if (olderExport) {
				const heldIds = new Set((Array.isArray(existing.stateScans) ? existing.stateScans : [])
					.filter(scan => (scan.runKeys || []).includes(exportRunKey)).map(scan => scan.id));
				const heldLabels = new Set(incomingScans.filter(scan => heldIds.has(scan.id)).map(scan => scan.label));
				incomingScans = incomingScans.filter(scan => !heldIds.has(scan.id));
				incomingStates = incomingStates.filter(label => !heldLabels.has(label) || incomingScans.some(scan => scan.label === label));
			}
			// Scan records first, so a rename replaces the old label in place
			// before the union below adds the new one.
			mergePageStateScans(existing, incomingScans);
			if (incomingStates.length) {
				const known = Array.isArray(existing.states) ? existing.states : [];
				existing.states = Array.from(new Set(known.concat(incomingStates)));
			}
			pageIdMap[incoming.id] = existing.id;
		});
		const runLedgerResult = mergeScannerRunLedger(draft, data, pageIdMap);
		if (!runLedgerResult.ok) return runLedgerResult;

		// Append findings in the shape the finding modal saves. Malformed
		// entries (no description or no WCAG criterion) are skipped and counted
		// rather than silently imported as unusable evidence.
		if (!Array.isArray(draft.findings)) draft.findings = [];
		const defaultTool = normaliseScannerToolName(data.tool || (data.scanner && data.scanner.name)) || SCANNER_TOOL_NAME;
		let nextId = now();
		draft.findings.forEach(f => {
			const numeric = Number(f.id);
			if (Number.isFinite(numeric) && numeric >= nextId) nextId = numeric + 1;
		});
		const importedFindings = [];
		const aggregatedFindings = [];
		const occurrenceIdentityIndex = new Map();
		draft.findings.forEach(finding => {
			(Array.isArray(finding.sourceOccurrences) ? finding.sourceOccurrences : []).forEach(occurrence => {
				if (occurrence && occurrence.occurrenceKey) occurrenceIdentityIndex.set(occurrence.occurrenceKey, occurrence);
			});
		});
		const exportedOccurrenceIds = new Set((Array.isArray(data.findings) ? data.findings : [])
			.flatMap(finding => (Array.isArray(finding && finding.occurrences) ? finding.occurrences : []))
			.map(occurrence => String(occurrence && (occurrence.id || occurrence.occurrenceId) || '').trim()));
		let skippedCount = 0;
		let deletedFound = 0;
		let deletedRestored = 0;
		let identityConflict = false;
		(Array.isArray(data.findings) ? data.findings : []).forEach(incoming => {
			const description = String(incoming && incoming.description || '').trim();
			const criteria = scannerImportCriteria(incoming && incoming.wcagCriteria, incoming && { wcag: incoming.wcag, wcagText: incoming.wcagText });
			if (!description || !criteria.length) {
				skippedCount++;
				return;
			}
			let mappedPages = (Array.isArray(incoming.pages) ? incoming.pages : [incoming.page])
				.map(id => pageIdMap[id])
				.filter(Boolean)
				.filter((id, index, arr) => arr.indexOf(id) === index);
			// Only accept a well-formed base64 image data URL from an imported
			// file; anything else (including an attribute-breakout payload behind
			// a data:image/ prefix, or an oversized blob) is dropped rather than
			// stored and later rendered.
			const rawImage = String(incoming.image || '').trim();
			let image = (rawImage.length <= MAX_IMPORT_IMAGE_CHARS && safeImageSrc(rawImage)) || '';
			// The page-view sentence describes the screenshot beside it, so it
			// is kept only when that screenshot is.
			let imageView = image ? importedImageView(cleanImageView(incoming.imageView) || incoming.screenshotView, incoming.screenshotStateLabel) : '';
			const incomingTool = normaliseScannerToolName(incoming.tool) || defaultTool;
			// Multi-browser aggregation: the same tool reporting the same
			// criteria set with the same description (for example from a scan of
			// the same site in another browser) extends the existing finding's
			// page scope instead of duplicating it. Description and screenshot
			// stay untouched — the same rule the duplicate-suggestion flow
			// applies to hand-logged findings. The page-state label joins the
			// key (a page-state scan): the same state arriving from two
			// browsers merges page scope, but a base finding and a state finding
			// – or two different states – never merge.
			const incomingState = importedStateText(incoming.stateLabel);
			const identityVersion = scannerImportIdentityVersion(data, incoming);
			const sourcePageIds = (Array.isArray(incoming.pages) ? incoming.pages : [incoming.page]).filter(Boolean);
			const runProvenance = scannerImportRunProvenance(data, incoming, sourcePageIds);
			let sourceOccurrences = scannerImportOccurrences(data, incoming, pageIdMap, mappedPages);
			if (identityVersion && sourceOccurrences.some(occurrence => !occurrence.sourceOccurrenceId || !occurrence.runId || !occurrence.ruleId)) {
				identityConflict = true;
				return;
			}
			const incomingStateId = incomingState ? importedStateText(incoming.stateId) : '';
			// Takes occurrences out of what arrives, with the pages and the
			// screenshot only they brought.
			const leaveOut = dropped => {
				sourceOccurrences = sourceOccurrences.filter(occurrence => !dropped.includes(occurrence));
				const onlyDropped = field => {
					const kept = new Set(sourceOccurrences.map(occurrence => occurrence[field]));
					return new Set(dropped.map(occurrence => occurrence[field]).filter(id => !kept.has(id)));
				};
				const droppedPages = onlyDropped('workbenchPageId');
				const droppedSourcePages = onlyDropped('sourcePageId');
				mappedPages = mappedPages.filter(id => !droppedPages.has(id));
				runProvenance.sourcePageIds = runProvenance.sourcePageIds.filter(id => !droppedSourcePages.has(id));
				// A screenshot that names no occurrence is placed by the page
				// whose record holds the same picture.
				const pictured = String(incoming.screenshotOccurrenceId || '').trim();
				const picturedOn = pictured ? null : (Array.isArray(incoming.sourceFindings) ? incoming.sourceFindings : [])
					.find(source => source && String(source.screenshot || '').trim() === rawImage);
				if (pictured
					? dropped.some(occurrence => occurrence.sourceOccurrenceId === pictured)
					: picturedOn && droppedPages.has(pageIdMap[picturedOn.pageId])) {
					image = '';
					imageView = '';
				}
			};
			const movedFrom = new Map();
			for (const occurrence of sourceOccurrences) {
				const previous = occurrenceIdentityIndex.get(occurrence.occurrenceKey);
				if (identityVersion && previous) {
					const verdict = scannerOccurrenceIdentityVerdict(previous, occurrence);
					if (verdict === 'conflict') {
						identityConflict = true;
						return;
					}
					if (verdict === 'moved') movedFrom.set(occurrence.occurrenceKey, previous);
				}
				if (!previous) occurrenceIdentityIndex.set(occurrence.occurrenceKey, occurrence);
			}
			if (olderExport && identityVersion) {
				const holders = new Map();
				sourceOccurrences.forEach(occurrence => {
					const holder = draft.findings.find(f => f.section === 'p1-automated'
						&& (Array.isArray(f.sourceOccurrences) ? f.sourceOccurrences : []).some(item => item && item.occurrenceKey === occurrence.occurrenceKey));
					if (holder) holders.set(occurrence, holder);
				});
				if (holders.size) {
					leaveOut(Array.from(holders.keys()));
					if (!sourceOccurrences.length) {
						aggregatedFindings.push(...new Set(holders.values()));
						return;
					}
				}
			}
			const criteriaKey = criteria.map(c => c.wcag).sort().join(',');
			const handWritten = incoming.source === 'helper' || HELPER_RULE.test(String(incoming.ruleId || ''));
			const incomingByTool = runProvenance.sourceFindings.length
				? runProvenance.sourceFindings.every(source => (source?.source ?? '') === '')
				: (incoming?.source ?? '') === '';
			const ownFinding = f => f.section === 'p1-automated' && String(f.tool || '').trim() === incomingTool
				&& WorkbenchUtils.toolReported(f) === incomingByTool;
			const heldOccurrences = f => (Array.isArray(f.sourceOccurrences) ? f.sourceOccurrences : []).filter(Boolean);
			// Evidence of a state stays with the finding that already holds it:
			// two findings can carry one label after a rename, and the auditor
			// may have worded each differently. A finding merged into one from
			// another tool holds it just the same.
			const holderOf = occurrence => draft.findings.find(f => f.section === 'p1-automated'
				&& (findingScannerStateLabel(f) === incomingState || movedFrom.has(occurrence.occurrenceKey))
				&& heldOccurrences(f).some(item => item.occurrenceKey === occurrence.occurrenceKey));
			// Evidence the auditor deleted comes back only when they say so.
			// It is judged one occurrence at a time, so the same finding on a
			// page they never deleted it from still arrives.
			const pictured = String(incoming.screenshotOccurrenceId || '').trim();
			const incomingRule = String(incoming.ruleId || (sourceOccurrences[0] && sourceOccurrences[0].ruleId) || '').trim();
			const deletedEntries = !incomingRule || !Array.isArray(draft.deletedScannerFindings) ? [] : draft.deletedScannerFindings.filter(entry => entry
				&& entry.tool === incomingTool && entry.ruleId === incomingRule && entry.stateLabel === incomingState);
			if (deletedEntries.length) {
				const livePages = new Set(draft.findings
					.filter(f => ownFinding(f) && findingScannerStateLabel(f) === incomingState && findingRuleIds(f).has(incomingRule)
						&& (!handWritten || (String(f.description || '').trim() === description && criteriaKeyOf(f) === criteriaKey)))
					.flatMap(f => deletionPages(draft, findingPageIds(draft, f))));
				const isDeleted = occurrence => !holderOf(occurrence) && deletedEntries.some(entry =>
					(entry.keys || []).includes(occurrence.occurrenceKey)
					|| ((!handWritten || sameWriteUp(entry, description, criteriaKey))
						&& !livePages.has(occurrence.workbenchPageId) && deletionPages(draft, entry.pages).includes(occurrence.workbenchPageId)));
				const dropped = sourceOccurrences.filter(isDeleted);
				if (dropped.length && settings.restoreDeleted) {
					dropDeletedEntries(draft, [{
						tool: incomingTool,
						ruleId: incomingRule,
						stateLabel: incomingState,
						description,
						criteria: criteriaKey,
						pages: dropped.map(occurrence => occurrence.workbenchPageId),
						keys: dropped.map(occurrence => occurrence.occurrenceKey),
					}]);
					deletedRestored++;
				} else if (dropped.length) {
					deletedFound++;
					leaveOut(dropped);
					if (!sourceOccurrences.length) return;
				}
			}
			const placed = new Map();
			const unplaced = [];
			const leaving = new Map();
			const addTo = (map, f, occurrence) => map.set(f, (map.get(f) || []).concat(occurrence));
			if (identityVersion) {
				sourceOccurrences.forEach(occurrence => {
					const holder = holderOf(occurrence);
					if (!holder) unplaced.push(occurrence);
					else if (findingScannerStateLabel(holder) === incomingState) addTo(placed, holder, occurrence);
					else if (incomingState) addTo(leaving, holder, occurrence);
					else unplaced.push(occurrence);
				});
			} else {
				// Without an identity a key can repeat between findings of one
				// file, so the rule and the words have to agree as well.
				sourceOccurrences.forEach(occurrence => {
					const holder = draft.findings.find(f => f.section === 'p1-automated'
						&& findingScannerStateLabel(f) === incomingState
						&& heldOccurrences(f).some(item => item.occurrenceKey === occurrence.occurrenceKey
							&& item.ruleId === occurrence.ruleId && item.findingDescription === occurrence.findingDescription));
					if (holder) addTo(placed, holder, occurrence);
					else unplaced.push(occurrence);
				});
			}
			let carriedFrom = null;
			const detached = [];
			leaving.forEach((occurrences, holder) => {
				const keys = new Set(occurrences.map(occurrence => occurrence.occurrenceKey));
				// A rename covers the whole state on that page, including what a
				// rescan no longer finds there and so no longer exports.
				const renamedWith = item => !exportedOccurrenceIds.has(item.sourceOccurrenceId)
					&& occurrences.find(occurrence => {
						const previous = movedFrom.get(occurrence.occurrenceKey);
						return item.runKey === occurrence.runKey && item.workbenchPageId === occurrence.workbenchPageId
							&& item.stateLabel === previous.stateLabel
							&& String(item.stateId || '') === String(previous.stateId || '')
							&& !!previous.stateId && previous.stateId === occurrence.stateId;
					});
				const goes = [];
				const stays = [];
				const renames = [];
				heldOccurrences(holder).forEach(item => {
					if (keys.has(item.occurrenceKey)) {
						goes.push(item);
						return;
					}
					const lead = renamedWith(item);
					(lead ? goes : stays).push(item);
					if (lead) renames.push([item, lead]);
				});
				renames.forEach(([item, lead]) => {
					item.stateLabel = lead.stateLabel;
					if (lead.stateId) item.stateId = lead.stateId;
				});
				if (!stays.length) {
					placed.set(holder, occurrences);
					return;
				}
				holder.sourceOccurrences = stays;
				const stillCovered = new Set(stays.map(item => item.workbenchPageId));
				const left = new Set(goes.map(item => item.workbenchPageId).filter(id => !stillCovered.has(id)));
				const pages = findingPageIds(draft, holder, { chosen: true }).filter(id => !left.has(id));
				if (pages.length) {
					holder.pages = pages;
					holder.page = pages[0];
				}
				carriedFrom = carriedFrom || holder;
				detached.push(...goes);
				unplaced.push(...occurrences);
			});
			// The stored record moves first and the arriving one merges into it,
			// so evidence kept from earlier exports survives the move.
			const receive = (f, occurrences) => {
				f.sourceOccurrences = heldOccurrences(f).concat(detached);
				placed.set(f, (placed.get(f) || []).concat(occurrences));
			};
			if (unplaced.length) {
				const match = placed.keys().next().value || draft.findings.find(f => ownFinding(f)
					&& findingScannerStateLabel(f) === incomingState
					&& (identityVersion
						? !!f.scannerProvenance && Number(f.scannerProvenance.identityVersion) > 0
							&& findingRuleIds(f).has(String(incoming.ruleId || '').trim())
							// One rule id covers every write-up an auditor makes with one
							// listing tool, and the Scanner exports each as its own
							// finding, so a hand-written finding also matches on its words.
							&& (!handWritten || (String(f.description || '').trim() === description
								&& WorkbenchUtils.findingCriteria(f).map(c => c.wcag).sort().join(',') === criteriaKey))
						: String(f.description || '').trim() === description
							&& WorkbenchUtils.findingCriteria(f).map(c => c.wcag).sort().join(',') === criteriaKey));
				if (match) receive(match, unplaced);
			}
			if (!placed.size && carriedFrom) {
				const carried = findingForMovedEvidence(carriedFrom, nextId++);
				draft.findings.push(carried);
				receive(carried, unplaced);
			}
			// One arriving screenshot goes to one finding, and to the same one
			// each time the export is imported.
			const receivers = Array.from(placed.keys());
			const imageHolder = receivers.find(f => findingImageList(f).includes(image))
				|| receivers.find(f => pictured && placed.get(f).some(occurrence => occurrence.sourceOccurrenceId === pictured))
				|| receivers[0];
			placed.forEach((occurrences, existingMatch) => {
				if (identityConflict) return;
				const pages = placed.size === 1 ? mappedPages : occurrences.map(occurrence => occurrence.workbenchPageId).filter(Boolean);
				const combined = normaliseFindingPageSelection(draft, findingPageIds(draft, existingMatch, { chosen: true }).concat(pages));
				existingMatch.pages = combined;
				existingMatch.page = combined[0] || existingMatch.page || '';
				// Every existing screenshot keeps its own words, and an arriving
				// one brings its page view with it.
				const arrivingImage = existingMatch === imageHolder ? image : '';
				const pictures = WorkbenchUtils.findingPictures(existingMatch, findingImageList(existingMatch));
				if (arrivingImage && !pictures.some(picture => picture.image === arrivingImage)) {
					pictures.push({ image: arrivingImage, caption: '', view: imageView });
				}
				// The Scanner may have moved any picture held here since, also one
				// that isn't the picture this export shows for the finding.
				pictures.forEach(picture => {
					const views = movedPictureViews(incoming, picture.image);
					if (views.size === 1) picture.view = Array.from(views)[0] || picture.view;
				});
				existingMatch.images = pictures.map(picture => picture.image);
				WorkbenchUtils.setFindingPictureWords(existingMatch, pictures);
				delete existingMatch.image;
				// Occurrence and provenance merges run after the image update so
				// the arriving screenshot counts as already stored — their
				// duplicate-blanking then keeps exactly one copy of it.
				if (!mergeScannerSourceOccurrences(existingMatch, occurrences)) {
					identityConflict = true;
					return;
				}
				mergeScannerRunProvenance(existingMatch, runProvenance);
				if (incomingState) {
					// The visible label follows a Scanner rename only while the
					// auditor has left it as the Scanner worded it.
					if (findingStateLabel(existingMatch) === findingScannerStateLabel(existingMatch)) existingMatch.stateLabel = incomingState;
					existingMatch.scannerStateLabel = incomingState;
					if (incomingStateId) existingMatch.scannerStateId = incomingStateId;
				}
				const incomingScreenshotState = explicitScreenshotState(incoming);
				if (!image && incomingScreenshotState && !explicitScreenshotState(existingMatch)) existingMatch.screenshotState = incomingScreenshotState;
				if (!image && incomingScreenshotState && String(incoming.screenshotReason || '').trim() && !String(existingMatch.screenshotReason || '').trim()) existingMatch.screenshotReason = String(incoming.screenshotReason).trim();
				aggregatedFindings.push(existingMatch);
			});
			if (placed.size) return;
			const finding = {
				id: nextId++,
				section: 'p1-automated',
				wcag: criteria[0].wcag,
				wcagText: criteria[0].wcagText,
				wcagCriteria: criteria,
				description,
				images: image ? [image] : [],
				page: mappedPages[0] || '',
				pages: mappedPages,
				tool: incomingTool,
				includesUnscanned: false,
				sourceOccurrences,
			};
			if (imageView) finding.screenshotView = imageView;
			// Attached after construction so the merge rule sees the finding's
			// stored screenshot and blanks the provenance copies of it.
			mergeScannerRunProvenance(finding, runProvenance);
			const incomingScreenshotState = explicitScreenshotState(incoming);
			if (!image && incomingScreenshotState) finding.screenshotState = incomingScreenshotState;
			if (!image && incomingScreenshotState && String(incoming.screenshotReason || '').trim()) finding.screenshotReason = String(incoming.screenshotReason).trim();
			const recommendation = String(incoming.recommendation || '').trim();
			if (recommendation) {
				finding.recommendation = recommendation;
				finding.recommendationKind = String(incoming.recommendationKind || 'tester-recommendation').trim();
			}
			// The rebuild is field-by-field, so the optional state label must be
			// copied explicitly – base findings store no stateLabel field at all.
			if (incomingState) {
				finding.stateLabel = incomingState;
				finding.scannerStateLabel = incomingState;
				if (incomingStateId) finding.scannerStateId = incomingStateId;
			}
			draft.findings.push(finding);
			importedFindings.push(finding);
		});
		if (identityConflict) return { ok: false, code: 'identity-conflict' };

		// Reuse the finding modal's rules: arriving findings invalidate their
		// tool's "no errors" confirmation and auto-log implied element types —
		// including findings that only extended an existing finding's pages.
		const toolsWithFindings = new Set();
		importedFindings.concat(aggregatedFindings).forEach(finding => {
			if (finding.tool) toolsWithFindings.add(finding.tool);
			autoLogElementsFromFinding(draft, finding, criterionElements);
		});
		toolsWithFindings.forEach(tool => clearAutomatedNoErrorConfirmation(draft, tool));

		// Feed the page-element inventory from the Scanner's detection.
		const validTypes = new Set(elementTypes.map(t => t.id));
		const pagesWithElements = new Set();
		const inventory = (data.elementInventory && typeof data.elementInventory === 'object') ? data.elementInventory : {};
		Object.keys(inventory).forEach(typeId => {
			if (!validTypes.has(typeId) || !Array.isArray(inventory[typeId])) return;
			inventory[typeId].forEach(exportPageId => {
				const pageId = pageIdMap[exportPageId];
				if (!pageId) return;
				addElementToInventory(draft, typeId, pageId);
				pagesWithElements.add(pageId);
			});
		});

		if (!Array.isArray(draft.scannerReviewItems)) draft.scannerReviewItems = [];
		const reviewText = (value, limit) => String(value == null ? '' : value).trim().slice(0, limit);
		const reviewNumber = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
		// The contrast measured on one element, kept so the ratio the auditor
		// judged against arrives with the item and is never measured again.
		const reviewMeasure = measure => {
			if (!measure || typeof measure !== 'object') return null;
			if (measure.unmeasurable) {
				return { unmeasurable: true, reason: reviewText(measure.reason, 200), required: reviewNumber(measure.required), largeText: !!measure.largeText };
			}
			if (reviewNumber(measure.worst) === null) return null;
			return {
				best: reviewNumber(measure.best),
				worst: reviewNumber(measure.worst),
				required: reviewNumber(measure.required),
				tier: reviewText(measure.tier, 40),
				largeText: !!measure.largeText,
			};
		};
		(Array.isArray(data.reviewItems) ? data.reviewItems : []).forEach(incoming => {
			if (!incoming || !String(incoming.id || '').trim()) return;
			const sourceId = String(incoming.id).trim();
			const existing = draft.scannerReviewItems.find(item => item.sourceId === sourceId);
			if (existing && olderExport) return;
			const context = incoming.context && typeof incoming.context === 'object' ? incoming.context : {};
			const rawReviewImage = String(context.image || '').trim();
			const reviewImage = (rawReviewImage.length <= MAX_IMPORT_IMAGE_CHARS && safeImageSrc(rawReviewImage)) || '';
			const reviewImageView = reviewImage ? importedImageView(context.imageView, context.imageStateLabel) : '';
			const record = {
				sourceId,
				ruleId: String(incoming.ruleId || '').trim(),
				disposition: ['unresolved', 'manual', 'finding', 'no-issue'].includes(incoming.disposition) ? incoming.disposition : 'unresolved',
				description: String(incoming.description || '').trim(),
				questions: (Array.isArray(incoming.questions) ? incoming.questions : []).filter(questionId => typeof questionId === 'string' && findQuestionConfig(checklistConfig, questionId)),
				page: pageIdMap[context.pageId] || '',
				pageState: importedStateText(context.stateLabel),
				screenshotState: explicitScreenshotState(context),
				screenshotReason: String(context.screenshotReason || '').trim(),
				// The Scanner's evidence for the item travels whole, so the
				// review editor shows what the auditor saw: the note, the
				// how-to-check guidance, the criteria, the elements and the
				// screenshot.
				note: reviewText(incoming.note, 4000),
				check: reviewText(incoming.check, 4000),
				advisory: !!incoming.advisory,
				recordedOutcome: ['manual', 'finding', 'no-issue'].includes(incoming.recordedOutcome) ? incoming.recordedOutcome : '',
				wcagCriteria: (Array.isArray(context.wcagCriteria) ? context.wcagCriteria : [])
					.filter(criterion => criterion && typeof criterion.wcag === 'string' && criterion.wcag.trim())
					.slice(0, 20)
					.map(criterion => ({ wcag: reviewText(criterion.wcag, 20), wcagText: reviewText(criterion.wcagText, 200) })),
				elementCount: Math.max(0, Math.floor(Number(context.elementCount) || 0)),
				elements: (Array.isArray(context.elements) ? context.elements : [])
					.filter(element => element && typeof element === 'object')
					.slice(0, SCANNER_REVIEW_ELEMENT_CAP)
					.map(element => {
						const kept = {
							target: reviewText(element.target, 500),
							html: reviewText(element.html, 1000),
							summary: reviewText(element.summary, 500),
						};
						if (element.frame) kept.frame = reviewText(element.frame, 500);
						if (element.newSinceDecision === true) kept.newSinceDecision = true;
						const measure = reviewMeasure(element.measure);
						if (measure) kept.measure = measure;
						return kept;
					}),
				image: reviewImage,
			};
			if (reviewImageView) record.imageView = reviewImageView;
			const reviewStateId = record.pageState ? importedStateText(context.stateId) : '';
			if (reviewStateId) record.pageStateId = reviewStateId;
			// Outcomes recorded in the Workbench are final for the audit: an
			// incoming 'unresolved' never regresses a resolution recorded here,
			// while a Scanner-side resolution still arrives as usual.
			if (existing && record.disposition === 'unresolved' && existing.disposition && existing.disposition !== 'unresolved') {
				record.disposition = existing.disposition;
			}
			// The incoming image replaces the stored one, so the label of the
			// stored one goes with it.
			if (existing) {
				delete existing.imageView;
				delete existing.pageStateId;
				Object.assign(existing, record);
			} else draft.scannerReviewItems.push(record);
		});

		// Manual-check pointers: axe "incomplete" results the auditor left for
		// manual testing. They are stored as informational pointers surfaced on
		// the mapped checklist questions (like the page-element reminders) —
		// they never answer questions or create findings.
		if (!Array.isArray(draft.scannerPointers)) draft.scannerPointers = [];
		let pointerCount = 0;
		(Array.isArray(data.manualChecks) ? data.manualChecks : []).forEach(incoming => {
			const description = String(incoming && incoming.description || '').trim();
			if (!description) return;
			const questions = (Array.isArray(incoming.questions) ? incoming.questions : [])
				.filter(qid => typeof qid === 'string' && findQuestionConfig(checklistConfig, qid));
			const pages = (Array.isArray(incoming.pages) ? incoming.pages : [])
				.map(id => pageIdMap[id])
				.filter(Boolean)
				.filter((id, index, arr) => arr.indexOf(id) === index);
			const check = String(incoming.check || '').trim();
			const ruleId = String(incoming.ruleId || '').trim();
			// Which states of which pages the check was suggested in, on the
			// Workbench's own page ids; a pointer from the page itself has none.
			const pageStates = (Array.isArray(incoming.pageStates) ? incoming.pageStates : [])
				.filter(entry => entry && typeof entry === 'object' && pageIdMap[entry.pageId] && importedStateText(entry.stateLabel))
				.map(entry => ({
					pageId: pageIdMap[entry.pageId],
					stateId: importedStateText(entry.stateId),
					stateLabel: importedStateText(entry.stateLabel),
				}));
			const addPageStates = pointer => {
				if (!pageStates.length) return;
				const known = Array.isArray(pointer.pageStates) ? pointer.pageStates : [];
				pageStates.forEach(entry => {
					if (known.some(item => item.pageId === entry.pageId && item.stateLabel === entry.stateLabel)) return;
					const renamed = entry.stateId && known.find(item => item.pageId === entry.pageId && item.stateId === entry.stateId);
					if (!renamed) known.push(entry);
					else if (!olderExport) renamed.stateLabel = entry.stateLabel;
				});
				pointer.pageStates = known;
			};
			const existingPointer = draft.scannerPointers.find(p => p.ruleId === ruleId && p.description === description);
			if (existingPointer) {
				pages.forEach(id => {
					if (!existingPointer.pages.includes(id)) existingPointer.pages.push(id);
				});
				addPageStates(existingPointer);
				return;
			}
			const pointer = {
				id: newId(),
				ruleId,
				description,
				check,
				questions,
				pages,
				tool: defaultTool,
			};
			addPageStates(pointer);
			draft.scannerPointers.push(pointer);
			pointerCount++;
		});

		// Guided checklist answers (envelope version 2): answers recorded in the
		// Scanner's guided flow. Existing Workbench content always wins; incoming
		// evidence and report prose fill blank fields only.
		// An answer to a question this Workbench's question set does not hold –
		// one a pack added, or one a pack here removed – is stored whole under
		// its id like any other answer, and comes back when that question does.
		if (!draft.checklist || typeof draft.checklist !== 'object') draft.checklist = {};
		let answersImported = 0;
		let answersHeld = 0;
		let answersSkipped = 0;
		let answersInvalid = 0;
		const proseFilledQuestionIds = [];
		const conflictedQuestionIds = [];
		function fillScannerAnswerText(entry, incoming, qId) {
			const note = String(incoming.note || '').trim();
			const narrative = String(incoming.narrative || '').trim();
			if (note && !String(entry.note || '').trim()) entry.note = note;
			if (narrative && !String(entry.narrative || '').trim()) entry.narrative = narrative;
			if ((note || narrative) && !String(entry.details || '').trim()) entry.details = note || narrative;
			let reportText = String(incoming.reportText || '').trim();
			let sourceProvenance = incoming.reportTextProvenance;
			if (!reportText && incoming.authoring === true && note) {
				reportText = note;
				sourceProvenance = reportProse.provenance('generated');
			}
			if (reportText && !String(entry.reportText || '').trim()) {
				const upstream = reportProse.normaliseProvenance(sourceProvenance, 'imported');
				entry.reportText = reportText;
				entry.reportTextProvenance = reportProse.normaliseProvenance({
					source: 'imported',
					upstreamSource: upstream.source,
					contentVersion: upstream.contentVersion,
					templateVersion: upstream.templateVersion,
				}, 'imported');
				if (qId && !proseFilledQuestionIds.includes(qId)) proseFilledQuestionIds.push(qId);
			}
			// "Could not test" carries its reason; a blank one leaves the
			// check needing a reason, which the Workbench asks for. Gaps for
			// one browser and assistive-technology combination are added
			// beside any already recorded, and a combination the Workbench
			// already holds keeps its own reason.
			const untestedReason = String(incoming.untestedReason || '').trim();
			if (incoming.answer === WorkbenchUtils.NOT_TESTED_ANSWER && untestedReason && !String(entry.untestedReason || '').trim()) {
				entry.untestedReason = untestedReason;
			}
			const incomingGaps = WorkbenchUtils.normaliseCombinationGaps(incoming.untestedCombinations);
			if (incomingGaps.length) {
				const existingGaps = WorkbenchUtils.normaliseCombinationGaps(entry.untestedCombinations);
				const held = new Set(existingGaps.map(WorkbenchUtils.combinationKey));
				entry.untestedCombinations = existingGaps.concat(incomingGaps.filter(gap => !held.has(WorkbenchUtils.combinationKey(gap))));
			}
			const detector = incoming && incoming.detectionDisposition;
			if (!entry.detectionDisposition && incoming.answer === 'na' && detector && typeof detector === 'object'
				&& ['present', 'absent', 'uncertain'].includes(detector.state)
				&& detector.outcome === 'not-applicable'
				&& ['detector-absence-confirmed', 'tester-selected', 'legacy-unrecorded'].includes(detector.basis)) {
				entry.detectionDisposition = {
					state: detector.state,
					outcome: detector.outcome,
					basis: detector.basis,
				};
			}
		}
		function applyChecklistAnswerEvidence(entry, incoming, held, config) {
			if (held || (config && entry.answer === config.failOn)) {
				const mappedPages = (Array.isArray(incoming.pages) ? incoming.pages : [])
					.map(id => pageIdMap[id])
					.filter(Boolean);
				const combined = (Array.isArray(entry.pages) ? entry.pages : []).concat(mappedPages)
					.filter((id, index, arr) => arr.indexOf(id) === index);
				if (combined.length) entry.pages = combined;
			}
			// Same boundary rule as imported finding screenshots: only a
			// well-formed base64 image data URL within the size cap is stored —
			// a prefix check alone would let an attribute-breakout payload
			// through (see safeImageSrc).
			const rawAnswerImage = String(incoming.image || '').trim();
			const answerImage = (rawAnswerImage.length <= MAX_IMPORT_IMAGE_CHARS && safeImageSrc(rawAnswerImage)) || '';
			if (answerImage && !entry.image) {
				entry.image = answerImage;
				const answerImageView = cleanImageView(incoming.imageView, WorkbenchUtils.PAGE_VIEW_CHARS);
				if (answerImageView) entry.imageView = answerImageView;
				else delete entry.imageView;
			}
			const answerScreenshotState = explicitScreenshotState(incoming);
			if (!entry.image && !answerImage && answerScreenshotState && !entry.screenshotState) {
				entry.screenshotState = answerScreenshotState;
				if (String(incoming.screenshotReason || '').trim()) entry.screenshotReason = String(incoming.screenshotReason).trim();
			}
		}

		(Array.isArray(data.checklistAnswers) ? data.checklistAnswers : []).forEach(incoming => {
			const qId = incoming && typeof incoming.question === 'string' ? incoming.question : '';
			const config = qId ? findQuestionConfig(checklistConfig, qId) : null;
			const held = !config && isAnswerableQuestionId(qId);
			const answer = incoming && incoming.answer;
			const validAnswer = ['yes', 'no', 'na', WorkbenchUtils.NOT_TESTED_ANSWER].includes(answer) &&
				!(answer === 'na' && config && config.isNaAllowed === false);
			if ((!config && !held) || (config && config.type) || !validAnswer) {
				answersInvalid++;
				return;
			}
			const existing = draft.checklist[qId];
			if (existing && existing.answer) {
				if (existing.answer === answer) {
					fillScannerAnswerText(existing, incoming, qId);
					applyChecklistAnswerEvidence(existing, incoming, held, config);
				} else if (!conflictedQuestionIds.includes(qId)) {
					conflictedQuestionIds.push(qId);
				}
				answersSkipped++;
				return;
			}
			const entry = existing || {};
			entry.answer = answer;
			fillScannerAnswerText(entry, incoming, qId);
			// Without the question's definition the failing answer is unknown,
			// so a held answer keeps every page it names.
			applyChecklistAnswerEvidence(entry, incoming, held, config);
			draft.checklist[qId] = entry;
			if (held) answersHeld++;
			else answersImported++;
		});
		const missingQuestionPacks = answersHeld ? questionPacksNotComposed(data.questionPacks, bank.questionPacks) : [];

		// Clean coverage: the Scanner records that pages were scanned without
		// violations, but never silently sets the per-tool confirmation — the
		// auditor is asked to confirm on import.
		// The question itself is asked by the import flow after the merge, so
		// the transactional draft never blocks on a dialog; the merge only
		// records that there is something to ask.
		let cleanCoveragePrompt = null;
		const coverage = Array.isArray(data.coverage) ? data.coverage : [];
		if (coverage.length && !toolsWithFindings.has(defaultTool) && !automatedFindingsForTool(draft, defaultTool).length) {
			cleanCoveragePrompt = { tool: defaultTool, pageCount: coverage.length };
		}

		// Make the Scanner visible in the automated-tools setup so its coverage
		// controls appear alongside the other selected tools. The Scanner has no
		// key of its own, so it is added to the comma-separated Other names,
		// where the environment table reads each name as a tool entry of its
		// own; a tool already named there keeps its place.
		const pd = draft.projectDetails || (draft.projectDetails = {});
		if (!Array.isArray(pd.automatedTools)) pd.automatedTools = [];
		const scannerSelected = automatedToolNames(draft).includes(defaultTool);
		if ((importedFindings.length || aggregatedFindings.length || coverage.length) && !scannerSelected) {
			if (!pd.automatedTools.includes('Other')) pd.automatedTools.push('Other');
			const otherNames = String(pd.automatedToolOther || '').split(',').map(name => name.trim()).filter(Boolean);
			pd.automatedToolOther = otherNames.concat(defaultTool).join(', ');
		}

		// Each entry keeps what the Scanner last sent for it. An entry that still
		// matches that takes the Scanner's edits. One edited here, or one with no
		// such record, stands, and the count of skipped entries reports it. So
		// does one that came from a later export than this one.
		const { exportedAt, runId } = scannerImportRunProvenance(data, null, []);
		let peopleAdded = 0;
		let peopleUpdated = 0;
		let peopleSkipped = 0;
		const loggedCapabilities = new Set();
		const handledPeople = new Set();
		if (Array.isArray(data.peopleContent)) {
			const entries = Array.isArray(pd.peopleContent) ? pd.peopleContent : [];
			const contributors = new Set((bank.contentContributors || []).map(item => item.id));
			const knownKinds = new Map((bank.contentKinds || []).map(kind => [kind.id, kind]));
			const comparable = value => JSON.stringify([value?.pageId || '', value?.who || '', (Array.isArray(value?.kinds) ? value.kinds.slice() : []).sort(), value?.pictureText || '']);
			for (const entry of data.peopleContent) {
				if (!entry || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.id) || handledPeople.has(entry.id)) continue;
				if (typeof entry.pageId !== 'string' || !contributors.has(entry.who) || !Array.isArray(entry.kinds)) continue;
				const pageId = entry.pageId === 'site-wide' ? entry.pageId : pageIdMap[entry.pageId];
				const kinds = [...new Set(entry.kinds.filter(id => knownKinds.has(id)))];
				if (!pageId || !kinds.length) continue;
				handledPeople.add(entry.id);
				kinds.forEach(id => (knownKinds.get(id).capabilities || []).forEach(capability => loggedCapabilities.add(capability)));
				const pictureText = kinds.includes('pictures') && ['yes', 'no'].includes(entry.pictureText) ? entry.pictureText : '';
				const sent = { pageId, who: entry.who, kinds, pictureText };
				const held = entries.find(item => item.id === entry.id);
				const record = { ...sent, kinds: kinds.slice(), exportedAt, runId };
				const older = Date.parse(exportedAt) < Date.parse(held?.scanner?.exportedAt);
				if (!held) {
					entries.push({ id: entry.id, ...sent, scanner: record });
					peopleAdded++;
				} else if (comparable(held) === comparable(sent)) {
					if (!older) held.scanner = record;
				} else if (!older && held.scanner && comparable(held) === comparable(held.scanner)) {
					Object.assign(held, sent, { scanner: record });
					peopleUpdated++;
				} else {
					// A skipped newer version still makes every export before it old.
					if (!older && held.scanner) held.scanner.exportedAt = exportedAt;
					peopleSkipped++;
				}
			}
			if (peopleAdded) pd.peopleContent = entries;
		}

		// An entry this export no longer has stays, and an export made before
		// this one can no longer change it.
		for (const entry of Array.isArray(pd.peopleContent) ? pd.peopleContent : []) {
			const seen = entry.scanner;
			if (!seen || handledPeople.has(entry.id) || seen.runId !== runId) continue;
			if (!(Date.parse(exportedAt) < Date.parse(seen.exportedAt))) seen.exportedAt = exportedAt;
		}

		// Additive optional envelope flag: adopt a content-authoring declaration
		// (never unset an existing one — the auditor's own setting wins).
		const answerHere = WorkbenchUtils.peopleCanAdd(pd) || (pd.peopleCanAdd === 'unsure' ? 'unsure' : '');
		const answerSent = data.contentAuthoring === true || handledPeople.size ? 'yes' : data.contentAuthoring === false ? 'no' : '';
		const authoringAdopted = !answerHere && !!answerSent;
		if (authoringAdopted) {
			pd.contentAuthoring = answerSent === 'yes';
			pd.peopleCanAdd = answerSent;
		}
		if (draft.projectDetails.contentAuthoring && Array.isArray(data.contentAuthoringCapabilities)
			&& !(Array.isArray(draft.projectDetails.contentAuthoringCapabilities) && draft.projectDetails.contentAuthoringCapabilities.length)) {
			const knownCapabilityIds = new Set(authoringCapabilities.map(capability => capability.id));
			// What the logged entries stand for is read from the entries, so an
			// entry edited later leaves nothing behind.
			draft.projectDetails.contentAuthoringCapabilities = Array.from(new Set(
				data.contentAuthoringCapabilities.filter(id => typeof id === 'string' && knownCapabilityIds.has(id) && !loggedCapabilities.has(id))
			));
		}
		// Additive optional envelope field: the Scanner's own author/audience
		// terms (default author "users") fill blanks only, and only once the
		// audit is actually flagged as content-authoring — an auditor-typed term
		// always wins over the Scanner's.
		if (draft.projectDetails.contentAuthoring && data.contentAuthoringRoles && typeof data.contentAuthoringRoles === 'object') {
			const incomingRoles = data.contentAuthoringRoles;
			const roles = draft.projectDetails.contentAuthoringRoles && typeof draft.projectDetails.contentAuthoringRoles === 'object'
				? draft.projectDetails.contentAuthoringRoles
				: (draft.projectDetails.contentAuthoringRoles = { author: '', audience: '' });
			if (!String(roles.author || '').trim() && String(incomingRoles.author || '').trim()) roles.author = String(incomingRoles.author).trim();
			if (!String(roles.audience || '').trim() && String(incomingRoles.audience || '').trim()) roles.audience = String(incomingRoles.audience).trim();
		}
		// Additive optional envelope field: the audit's tested
		// assistive-technology matrix. Fill-blank only — an already-recorded
		// matrix here is the auditor's and is never overwritten.
		let adoptedAssistiveTech = [];
		if (Array.isArray(data.assistiveTech) && data.assistiveTech.length
			&& !(Array.isArray(draft.projectDetails.assistiveTech) && draft.projectDetails.assistiveTech.length)) {
			const incomingAt = data.assistiveTech.map(t => String(t || '').trim()).filter(Boolean).slice(0, 12);
			if (incomingAt.length) {
				draft.projectDetails.assistiveTech = incomingAt;
				adoptedAssistiveTech = incomingAt;
			}
		}

		return {
			ok: true,
			cleanCoveragePrompt,
			triage: {
				importedFindingIds: importedFindings.map(f => f.id),
				proseFilledQuestionIds,
				conflictedQuestionIds,
			},
			counts: {
				imported: importedFindings.length,
				aggregated: aggregatedFindings.length,
				newPages: newPageCount,
				pagesWithElements: pagesWithElements.size,
				pointers: pointerCount,
				answersImported,
				answersHeld,
				missingQuestionPacks,
				answersSkipped,
				answersInvalid,
				skipped: skippedCount,
				deletedFound,
				deletedRestored,
				authoringAdopted,
				authoringAnswer: answerSent,
				peopleAdded,
				authoringDiffers: answerHere && answerSent && answerHere !== answerSent ? { here: answerHere, scanner: answerSent } : null,
				peopleUpdated,
				peopleSkipped,
				peopleUnseen: handledPeople.size > 0 && pd.contentAuthoring !== true,
				assistiveTech: adoptedAssistiveTech,
			},
		};
	}

	/** @returns {{ok:true, run:object}|{ok:false, code:'identity-conflict'}} */
	function mergeScannerRunLedger(draft, data, pageIdMap) {
		if (!Array.isArray(draft.scannerRuns)) draft.scannerRuns = [];
		const scanner = data && data.scanner && typeof data.scanner === 'object' ? data.scanner : {};
		const browser = data && data.browser && typeof data.browser === 'object' ? data.browser : null;
		const engine = data && data.engine && typeof data.engine === 'object' ? data.engine : {};
		const sourceRun = data && data.run && typeof data.run === 'object' ? data.run : {};
		const identityVersion = Number(data && data.identityVersion || 0);
		const runId = String((data && data.runId) || sourceRun.id || '').trim();
		const runKey = runId || scannerLegacyRunKey(data);
		const pagesByExportId = new Map((Array.isArray(data && data.samplePages) ? data.samplePages : [])
			.filter(page => page && page.id)
			.map(page => [page.id, page]));
		const coverage = (Array.isArray(data && data.coverage) ? data.coverage : []).map(item => {
			const sourcePage = pagesByExportId.get(item && item.pageId) || {};
			const exportPageId = String(item && item.pageId || sourcePage.id || '').trim();
			return {
				sourcePageId: String(sourcePage.sourcePageId || exportPageId).trim(),
				sourcePageIdentity: String(sourcePage.sourcePageIdentity || (sourcePage.sourcePageId ? 'persisted' : 'legacy-inferred')),
				exportPageId,
				workbenchPageId: pageIdMap[exportPageId] || '',
				url: String(item && item.url || sourcePage.url || ''),
				title: String(item && item.title || sourcePage.name || ''),
				scannedAt: item && item.scannedAt || null,
				violationsFound: Number(item && item.violationsFound || 0),
			};
		});
		const run = {
			identityVersion: Number.isInteger(identityVersion) && identityVersion > 0 ? identityVersion : 0,
			provenanceStatus: identityVersion && runId ? 'source' : 'legacy-inferred',
			runId,
			runKey,
			startedAt: sourceRun.startedAt || null,
			scanner: sanitiseScannerSourceEvidence(Object.keys(scanner).length ? scanner : (sourceRun.scanner || {})),
			browser: sanitiseScannerSourceEvidence(browser || sourceRun.browser || null),
			engine: sanitiseScannerSourceEvidence(Object.keys(engine).length ? engine : (sourceRun.engine || {})),
			exports: [],
		};
		const exportSnapshot = {
			exportedAt: String(data && data.exportedAt || sourceRun.exportedAt || ''),
			coverage,
		};
		if (Array.isArray(data.tabStopRecordings)) {
			exportSnapshot.tabStopRecordings = data.tabStopRecordings
				.filter(record => record && Array.isArray(record.stops))
				.map(record => ({
					...sanitiseScannerSourceEvidence(record),
					workbenchPageId: pageIdMap[record.pageId] || '',
				}));
		}
		const existing = draft.scannerRuns.find(entry => entry && entry.runKey === runKey);
		if (existing) {
			// A file exported before the first scan has no start time or browser.
			const startedAt = existing.startedAt || run.startedAt;
			if (identityVersion && scannerRunIdentitySignature({ ...existing, startedAt }) !== scannerRunIdentitySignature({ ...run, startedAt: run.startedAt || startedAt })) {
				return { ok: false, code: 'identity-conflict' };
			}
			existing.startedAt = startedAt;
			existing.browser = existing.browser || run.browser;
			if (!Array.isArray(existing.exports)) existing.exports = [];
			if (!existing.exports.some(snapshot => JSON.stringify(snapshot) === JSON.stringify(exportSnapshot))) existing.exports.push(exportSnapshot);
			return { ok: true, run: existing };
		}
		run.exports.push(exportSnapshot);
		draft.scannerRuns.push(run);
		return { ok: true, run };
	}

	return {
		SCANNER_TOOL_NAME,
		LEGACY_SCANNER_TOOL_NAME,
		normaliseScannerToolName,
		normaliseImportUrl,
		scannerImportCriteria,
		scannerImportIdentityVersion,
		scannerImportRunProvenance,
		scannerLegacyRunKey,
		scannerRunIdentitySignature,
		sanitiseScannerSourceEvidence,
		compressScannerImportImages,
		scannerImportOccurrences,
		scannerOccurrenceIdentitySignature,
		normaliseFindingImages,
		mergeScannerSourceOccurrences,
		mergeScannerRunProvenance,
		singleRuns,
		dedupeStoredScannerEvidence,
		findingStateLabel,
		findingScannerStateLabel,
		explicitScreenshotState,
		findingImageList,
		normaliseFindingPageSelection,
		findingPageIds,
		elementInventory,
		addElementToInventory,
		autoLogElementsFromFinding,
		automatedToolNames,
		automatedFindingsForTool,
		hasAutomatedNoErrorConfirmation,
		setAutomatedNoErrorConfirmation,
		clearAutomatedNoErrorConfirmation,
		findQuestionConfig,
		mergeScannerImportIntoDraft,
		rememberDeletedScannerFindings,
		forgetDeletedScannerFindings,
		mergeScannerRunLedger,
	};
}));
