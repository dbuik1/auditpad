/* Auditpad Scanner — export contract with the Workbench.
   This is the single definition of the versioned JSON envelope the Workbench's
   "Import Scanner findings" merge-import accepts. Field semantics are
   identical to what the Workbench's finding modal enforces: explicit
   screenshot evidence state, at least one WCAG criterion, page recorded. Keep this file and
   the Workbench's `mergeScannerImportIntoDraft` (`script.js`) in step; both
   sides carry a smoke over the same shape, this one and
   `tests/js/smoke_scanner_merge_import.js`. Loadable in the browser (global
   `ScannerExport`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./finding.js'), require('./guided.js'), require('./sample-plan.js'), require('./evidence.js'), require('./state-scan.js'));
	} else {
		root.ScannerExport = factory(root.ScannerFinding, root.ScannerGuided, root.ScannerSamplePlan, root.ScannerEvidence, root.ScannerStateScan);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerFinding, ScannerGuided, ScannerSamplePlan, ScannerEvidence, ScannerStateScan) {
	'use strict';

	// The format id keeps the pre-Auditpad name deliberately: it is a machine
	// identifier, not user-facing copy, and older Workbench copies match on
	// it exactly. The product name is the one shared/finding.js stamps on
	// every finding.
	const EXPORT_FORMAT = 'accessibility-audit-scanner-export';
	// Version 1 is the plain scan export. Version 2 adds guided checklist
	// answers (`checklistAnswers`); an export without answers still stamps
	// version 1 so older Workbench copies keep accepting plain scan exports.
	const EXPORT_VERSION = 1;
	const EXPORT_VERSION_WITH_ANSWERS = 2;
	const IDENTITY_VERSION = ScannerFinding.IDENTITY_VERSION;
	const TOOL_NAME = ScannerFinding.TOOL_NAME;
	const cloneEvidence = ScannerFinding.clone;
	const VALID_ANSWER_VALUES = ['yes', 'no', 'na', 'untested'];
	const REVIEW_DISPOSITIONS = ['unresolved', 'manual', 'finding', 'no-issue'];
	const GUIDANCE_KINDS = new Set(['detector-guidance', 'curated-recommendation', 'tester-recommendation', 'general-example', 'element-example']);

	function stableToken(value) {
		const text = String(value || '');
		let hash = 2166136261;
		for (let index = 0; index < text.length; index += 1) {
			hash ^= text.charCodeAt(index);
			hash = Math.imul(hash, 16777619);
		}
		return (hash >>> 0).toString(36);
	}

	function pageNameFromTitleOrUrl(title, url) {
		const t = String(title || '').trim();
		if (t) return t;
		try {
			const parsed = new URL(url);
			const path = parsed.pathname.replace(/\/$/, '');
			return path ? `${parsed.hostname}${path}` : parsed.hostname;
		} catch (err) {
			return String(url || 'Untitled page');
		}
	}

	// A finding leaves the Scanner only when it is genuine WCAG audit
	// evidence: a violation, or a needs-review item the auditor resolved as a
	// finding. Advisory (best-practice) results never export as WCAG findings.
	function isExportableFinding(finding) {
		if (!finding || finding.advisory) return false;
		if (!Array.isArray(finding.wcagCriteria) || !finding.wcagCriteria.length) return false;
		if (finding.status === 'violation') return true;
		return finding.status === 'needsReview' && ScannerFinding.resolutionOutcome(finding) === 'finding';
	}

	function reviewItemIdentity(finding) {
		const nestedPage = finding && finding.page && typeof finding.page === 'object' ? finding.page : {};
		const elements = ScannerFinding.occurrencesOf(finding);
		return [
			finding && finding.ruleId,
			finding && (finding.pageUrl || nestedPage.url),
			finding && finding.stateLabel,
			finding && finding.description,
			elements.map(element => String(element && element.target || '')).join('|'),
		].map(value => String(value || '')).join('\u001f');
	}

	function reviewItemFingerprint(finding) {
		const identity = reviewItemIdentity(finding);
		let hash = 2166136261;
		for (let index = 0; index < identity.length; index += 1) {
			hash ^= identity.charCodeAt(index);
			hash = Math.imul(hash, 16777619);
		}
		return (hash >>> 0).toString(36);
	}

	// One element's contrast measurement as the export carries it: the
	// measured range, the requirement and the evidence tier. A measurement
	// the pixels could not give carries only that fact and its reason.
	function exportedMeasure(entry) {
		const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
		if (entry.unmeasurable || number(entry.worst) === null) {
			return { unmeasurable: true, reason: String(entry.reason || ''), required: number(entry.required), largeText: !!entry.largeText };
		}
		return {
			best: number(entry.best),
			worst: number(entry.worst),
			required: number(entry.required),
			tier: String(entry.tier || ''),
			largeText: !!entry.largeText,
		};
	}

	function reviewDisposition(finding) {
		const outcome = ScannerFinding.resolutionOutcome(finding);
		if (outcome === 'no-issue') return 'no-issue';
		if (outcome === 'finding') return finding && finding.advisory ? 'manual' : 'finding';
		if (outcome === 'manual') return 'manual';
		return 'unresolved';
	}

	const exportedStateId = (storedId, label) => ScannerStateScan.stateIdOf({ id: String(storedId || '').trim(), label });
	const STATE_KINDS = new Set(ScannerStateScan.STATE_KINDS);
	const STATE_ORIGINS = new Set(['detected', 'manual', 'view']);

	/* Each scanned state of a page, with what the scan found: a record from
	   before states carried an id, kind or origin exports as a manual one. */
	function exportedStateScans(states) {
		const seen = new Set();
		return (Array.isArray(states) ? states : []).reduce((list, state) => {
			const label = String(state && state.label || '').trim();
			if (!label) return list;
			const id = exportedStateId(state.id, label);
			if (seen.has(id)) return list;
			seen.add(id);
			const kind = STATE_KINDS.has(state.kind) ? state.kind : 'manual';
			const record = {
				id,
				label,
				kind,
				origin: STATE_ORIGINS.has(state.origin) ? state.origin : (kind === 'view' ? 'view' : 'manual'),
				trigger: state.trigger && typeof state.trigger === 'object'
					? { name: String(state.trigger.name || ''), role: String(state.trigger.role || '') }
					: null,
				openWith: Array.isArray(state.openWith) ? state.openWith.map(String).filter(Boolean) : [],
				scannedAt: state.scannedAt || null,
				violationCount: Number(state.violationCount || 0),
				needsReviewCount: Number(state.needsReviewCount || 0),
				sharedInstanceCount: Number(state.sharedInstanceCount || 0),
				alsoOnPage: (Array.isArray(state.alsoOnPage) ? state.alsoOnPage : []).map(ref => ({
					ruleId: String(ref && ref.ruleId || ''),
					findingId: String(ref && ref.findingId || ''),
					occurrenceId: String(ref && ref.occurrenceId || ''),
					holder: String(ref && ref.holder || ''),
				})),
			};
			list.push(record);
			return list;
		}, []);
	}

	// One matching form for both products, owned by workbench-page-identity.js
	// and reached through the sample plan, so an export names its pages the
	// way the sample plan and the Workbench's merge-import match them.
	const normalisePageUrl = ScannerSamplePlan.normalisePageUrl;

	/* The state a picture shows, where its finding has since moved to another. */
	function pictureState(finding) {
		const taken = String(finding && finding.screenshotStateLabel || '').trim();
		return finding && finding.screenshot && taken !== String(finding.stateLabel || '').trim() ? taken : '';
	}

	/* The part of a stored Scanner session an export reads, picked by name.
	   The download and Send to Workbench both build from this, so two
	   exports of one session carry the same run id and the Workbench files
	   them under one run. Anything else the session holds stays behind,
	   feedback on AI results and offered model lists included: neither is
	   audit data. */
	function exportableSession(session) {
		const stored = session && typeof session === 'object' ? session : {};
		return {
			runId: stored.runId || '',
			run: stored.run || null,
			startedAt: stored.startedAt || null,
			findings: stored.findings || [],
			pages: stored.pages || {},
			samplePlan: stored.samplePlan || [],
			browser: stored.browser || null,
			engineVersion: stored.engineVersion || '',
			scannerVersion: stored.scannerVersion || '',
			guided: stored.guided || null,
			tabStopRecordings: stored.tabStopRecordings || null,
		};
	}

	/* Build the versioned export envelope from Scanner session state.
	   `session`, usually from exportableSession, carries:
	   - findings: Scanner-shape findings (violations and resolved reviews)
	   - pages: map of pageUrl → { url, title, scannedAt, elementTypes,
	     violationCount } for every scanned page (coverage facts)
	   - samplePlan: optional adopted Workbench page list
	     [{ workbenchId, name, url }] — lets exported pages carry the
	     Workbench's own page id for exact round-trip matching
	   - browser: { name, version }, engineVersion, scannerVersion
	   - runId, run, startedAt: the persisted run identity; without a run id
	     the export says its identity is unavailable
	   Severity is deliberately stripped: axe impact is a triage hint in the
	   panel, and the Workbench's own severity is set by the auditor after
	   import, never seeded from here. Cross-page dedupe happens here: the same rule with
	   the same criteria set firing on several pages leaves the Scanner as
	   ONE multi-page finding with one representative screenshot. */
	function buildScannerExport(session, options) {
		const opts = options || {};
		const now = opts.exportedAt || new Date().toISOString();
		const persistedRunId = String(session.runId || (session.run && session.run.id) || '').trim();
		const pages = session.pages || {};
		const plan = Array.isArray(session.samplePlan) ? session.samplePlan : [];
		const workbenchIdByUrl = new Map();
		plan.forEach(entry => {
			if (entry && entry.workbenchId && entry.url) workbenchIdByUrl.set(normalisePageUrl(entry.url), entry.workbenchId);
		});
		const pageIds = new Map();
		const pageIdsByNormalised = new Map();
		const samplePages = Object.keys(pages).map((url, index) => {
			const id = `xp${index + 1}`;
			pageIds.set(url, id);
			const norm = normalisePageUrl(url);
			if (norm && !pageIdsByNormalised.has(norm)) pageIdsByNormalised.set(norm, id);
			const sourcePageId = String(pages[url].sourcePageId || pages[url].id || '').trim() || `sp-url-${stableToken(String(url).trim())}`;
			const entry = {
				id,
				name: pageNameFromTitleOrUrl(pages[url].title, url),
				url,
				sourcePageId,
				sourcePageIdentity: pages[url].sourcePageId || pages[url].id ? 'persisted' : 'url-derived',
			};
			const workbenchId = workbenchIdByUrl.get(normalisePageUrl(url));
			if (workbenchId) entry.workbenchId = workbenchId;
			// Additive within the version (the authoring precedent): the
			// page's scanned state labels, so the Workbench can show which
			// pop-up and dialog views of the page carry evidence.
			const stateLabels = Array.isArray(pages[url].states)
				? Array.from(new Set(pages[url].states.map(state => String(state && state.label || '').trim()).filter(Boolean)))
				: [];
			if (stateLabels.length) entry.states = stateLabels;
			const stateScans = exportedStateScans(pages[url].states);
			if (stateScans.length) entry.stateScans = stateScans;
			return entry;
		});

		function pageIdForUrl(url, title) {
			const normalised = normalisePageUrl(url);
			let pageId = pageIds.get(url) || (normalised ? pageIdsByNormalised.get(normalised) : undefined);
			if (pageId) {
				if (!pageIds.has(url)) pageIds.set(url, pageId);
				return pageId;
			}
			// Evidence on a page missing from the coverage map still needs
			// a page record — add one so the Workbench can pin it.
			pageId = `xp${samplePages.length + 1}`;
			pageIds.set(url, pageId);
			if (normalised && !pageIdsByNormalised.has(normalised)) pageIdsByNormalised.set(normalised, pageId);
			const matchKey = normalised || url;
			const sourceRecordKey = Object.keys(pages).find(candidate => normalisePageUrl(candidate) === matchKey);
			const sourceRecord = sourceRecordKey ? pages[sourceRecordKey] : null;
			const persistedSourceId = String(sourceRecord && (sourceRecord.sourcePageId || sourceRecord.id) || '').trim();
			const entry = {
				id: pageId,
				name: pageNameFromTitleOrUrl(title, url),
				url,
				sourcePageId: persistedSourceId || `sp-url-${stableToken(sourceRecordKey || String(url).trim() || pageNameFromTitleOrUrl(title, url))}`,
				sourcePageIdentity: persistedSourceId ? 'persisted' : 'url-derived',
			};
			const workbenchId = workbenchIdByUrl.get(normalised);
			if (workbenchId) entry.workbenchId = workbenchId;
			samplePages.push(entry);
			return pageId;
		}

		function pageIdFor(finding) {
			const nestedPage = finding && finding.page && typeof finding.page === 'object' ? finding.page : {};
			return pageIdForUrl(finding.pageUrl || nestedPage.url || '', finding.pageTitle || nestedPage.title || '');
		}

		function sourcePageFor(finding) {
			const pageId = pageIdFor(finding);
			return samplePages.find(page => page.id === pageId);
		}

		function sourceFindingIdentity(finding) {
			const persisted = String(finding && (finding.sourceFindingId || finding.id) || '').trim();
			if (persisted) return { id: persisted, source: persistedRunId && finding.identityVersion ? 'persisted' : 'content-derived' };
			return { id: `sf-legacy-${reviewItemFingerprint(finding)}`, source: 'content-derived' };
		}

		// Cross-page dedupe: group by rule and exact criteria set, so the
		// Workbench receives the consolidated multi-page view.
		const exportable = (session.findings || []).filter(isExportableFinding);
		const groups = new Map();
		exportable.forEach(finding => {
			const criteriaKey = finding.wcagCriteria.map(c => c.wcag).sort().join(',');
			// Include the description in the key: axe findings of the same rule
			// carry identical templated text (so cross-page dedupe is unchanged),
			// but helper findings share one ruleId (`helper-<preset>`) across
			// independently auditor-written instances — keying on ruleId alone
			// would silently merge two different write-ups into one, discarding
			// the second. Matches the Workbench's own tool+criteria+description
			// aggregation rule. The state label joins the key (Scan this
			// state): a base finding and a state finding never fold, while
			// the SAME state across pages still folds to one multi-page finding.
			// Helper findings share one ruleId per preset across distinct
			// auditor write-ups, so their description joins the grouping key
			// even under modern identity; automated findings still group
			// without relying on mutable prose.
			const hasDeclaredIdentity = Number(finding.identityVersion || 0) >= 1;
			const isHelperFinding = finding.source === 'helper' || /^helper-/.test(String(finding.ruleId || ''));
			const descriptionKey = String(finding.description || '').trim();
			const stateKey = String(finding.stateLabel || '').trim();
			const key = hasDeclaredIdentity
				? (isHelperFinding
					? `identity|${finding.ruleId || finding.id}|${criteriaKey}|${descriptionKey}|${stateKey}`
					: `identity|${finding.ruleId || finding.id}|${criteriaKey}|${stateKey}`)
				: `legacy|${finding.ruleId || finding.id}|${criteriaKey}|${descriptionKey}|${stateKey}`;
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(finding);
		});

		const findings = [];
		let exportIndex = 0;
		groups.forEach(group => {
			exportIndex += 1;
			const first = group[0];
			const criteria = first.wcagCriteria.map(c => ({ wcag: c.wcag, wcagText: c.wcagText }));
			const findingPages = [];
			group.forEach(finding => {
				const pageId = pageIdFor(finding);
				if (!findingPages.includes(pageId)) findingPages.push(pageId);
			});
			const withScreenshot = group.find(finding => finding.screenshot);
			const groupScreenshotEvidence = ScannerEvidence.combineScreenshotEvidence(group);
			const withRecommendation = group.find(finding => String(finding.recommendation || '').trim());
			// Additive optional field (no version bump — the authoring
			// precedent): the state a labelled scan recorded the finding in.
			// Base findings carry no stateLabel field at all.
			const stateLabel = String(first.stateLabel || '').trim();
			const sourceFindings = [];
			const occurrences = [];
			group.forEach(sourceFinding => {
				const nestedPage = sourceFinding.page && typeof sourceFinding.page === 'object' ? sourceFinding.page : {};
				const pageUrl = String(sourceFinding.pageUrl || nestedPage.url || '');
				const pageTitle = String(sourceFinding.pageTitle || nestedPage.title || '');
				const exportedPage = sourcePageFor(sourceFinding);
				const sourceIdentity = sourceFindingIdentity(sourceFinding);
				const sourceScreenshotEvidence = ScannerEvidence.screenshotEvidenceFor(sourceFinding);
				const sourceRecord = {
					id: sourceIdentity.id,
					identityVersion: persistedRunId ? (Number(sourceFinding.identityVersion || 0) || null) : null,
					identitySource: sourceIdentity.source,
					pageId: exportedPage.id,
					sourcePageId: exportedPage.sourcePageId,
					pageUrl,
					pageTitle,
					status: String(sourceFinding.status || ''),
					advisory: !!sourceFinding.advisory,
					description: String(sourceFinding.description || ''),
					recommendation: String(sourceFinding.recommendation || ''),
					recommendationKind: String(sourceFinding.recommendationKind || (sourceFinding.recommendation ? 'tester-recommendation' : '')),
					fixExample: sourceFinding.fixExample == null ? null : String(sourceFinding.fixExample),
					fixExampleKind: sourceFinding.fixExample == null ? null : String(sourceFinding.fixExampleKind || 'general-example'),
					screenshot: String(sourceFinding.screenshot || ''),
					screenshotState: sourceScreenshotEvidence.state,
					screenshotIncludesTags: sourceFinding.screenshotIncludesTags == null ? null : !!sourceFinding.screenshotIncludesTags,
					capturedAt: sourceFinding.capturedAt || null,
					browser: cloneEvidence(sourceFinding.browser || session.browser || null),
					engine: cloneEvidence(sourceFinding.engine || { name: 'axe-core', version: String(session.engineVersion || '') }),
					tool: String(sourceFinding.tool || TOOL_NAME),
				};
				if (sourceScreenshotEvidence.reason) sourceRecord.screenshotReason = sourceScreenshotEvidence.reason;
				const screenshotOccurrenceId = String(sourceFinding.screenshotOccurrenceId || '').trim();
				if (screenshotOccurrenceId) sourceRecord.screenshotOccurrenceId = screenshotOccurrenceId;
				const sourceScreenshotView = String(sourceFinding.screenshotView || '').trim();
				const sourcePictureState = pictureState(sourceFinding);
				if (sourcePictureState) sourceRecord.screenshotStateLabel = sourcePictureState;
				if (sourceScreenshotView && sourceRecord.screenshot) sourceRecord.screenshotView = sourceScreenshotView;
				const sourceStateLabel = String(sourceFinding.stateLabel || '').trim();
				if (sourceStateLabel) {
					sourceRecord.stateLabel = sourceStateLabel;
					sourceRecord.stateId = exportedStateId(sourceFinding.stateId, sourceStateLabel);
				}
				const source = String(sourceFinding.source || '').trim();
				if (source) sourceRecord.source = source;
				if (sourceFinding.resolution) sourceRecord.resolution = cloneEvidence(sourceFinding.resolution);
				sourceFindings.push(sourceRecord);

				ScannerFinding.occurrencesOf(sourceFinding).forEach((occurrence, occurrenceIndex) => {
					const exportedOccurrence = cloneEvidence(occurrence || {});
					// Minted against the source finding's persisted id, which
					// is what the panel renders and the worker resolves.
					exportedOccurrence.id = ScannerFinding.occurrenceIdFor(sourceIdentity.id, exportedOccurrence, occurrenceIndex);
					exportedOccurrence.identityVersion = persistedRunId ? (Number(exportedOccurrence.identityVersion || sourceFinding.identityVersion || 0) || null) : null;
					exportedOccurrence.identitySource = persistedRunId && occurrence && occurrence.identityVersion ? 'persisted' : 'content-derived';
					exportedOccurrence.sourceFindingId = sourceIdentity.id;
					exportedOccurrence.sourcePageId = exportedPage.sourcePageId;
					exportedOccurrence.pageId = exportedPage.id;
					exportedOccurrence.pageUrl = pageUrl;
					exportedOccurrence.pageTitle = pageTitle;
					if (sourceStateLabel) {
						exportedOccurrence.stateLabel = sourceStateLabel;
						exportedOccurrence.stateId = sourceRecord.stateId;
					}
					occurrences.push(exportedOccurrence);
				});
			});
			const representativeScreenshotOccurrenceId = String(withScreenshot && withScreenshot.screenshotOccurrenceId || '').trim();
			findings.push({
				id: first.id || `sf-export-${exportIndex}`,
				section: 'p1-automated',
				tool: TOOL_NAME,
				description: String(first.description || ''),
				wcag: criteria[0].wcag,
				wcagText: criteria[0].wcagText,
				wcagCriteria: criteria,
				page: findingPages[0],
				pages: findingPages,
				image: (withScreenshot && withScreenshot.screenshot) || '',
				screenshotState: groupScreenshotEvidence.state,
				// Imperative follow-up action for the Workbench's Areas to
				// follow up suggestion flow (auditor-editable in the Scanner).
				recommendation: (withRecommendation && withRecommendation.recommendation.trim()) || '',
				recommendationKind: withRecommendation
					? String(withRecommendation.recommendationKind || 'tester-recommendation')
					: '',
				ruleId: first.ruleId || '',
				elementCount: group.reduce((sum, finding) => {
					return sum + (finding.elementCount || ScannerFinding.occurrencesOf(finding).length || 0);
				}, 0),
				sourceFindingIds: sourceFindings.map(source => source.id),
				sourcePageIds: Array.from(new Set(sourceFindings.map(source => source.sourcePageId))),
				sourceFindings,
				occurrences,
			});
			if (representativeScreenshotOccurrenceId) findings[findings.length - 1].screenshotOccurrenceId = representativeScreenshotOccurrenceId;
			const representativeScreenshotView = String(withScreenshot && withScreenshot.screenshotView || '').trim();
			const representativePictureState = pictureState(withScreenshot);
			if (representativePictureState) findings[findings.length - 1].screenshotStateLabel = representativePictureState;
			if (representativeScreenshotView) findings[findings.length - 1].imageView = representativeScreenshotView;
			if (groupScreenshotEvidence.reason) findings[findings.length - 1].screenshotReason = groupScreenshotEvidence.reason;
			if (persistedRunId) findings[findings.length - 1].identityVersion = IDENTITY_VERSION;
			if (stateLabel) {
				findings[findings.length - 1].stateLabel = stateLabel;
				findings[findings.length - 1].stateId = exportedStateId(first.stateId, stateLabel);
			}
		});

		const elementInventory = {};
		Object.keys(pages).forEach(url => {
			const pageId = pageIds.get(url);
			// A page's inventory is the union of its base scan's detections and
			// every recorded state's — a dialog's form controls are still
			// elements on that page.
			const types = (pages[url].elementTypes || []).slice();
			(Array.isArray(pages[url].states) ? pages[url].states : []).forEach(state => {
				if (state && Array.isArray(state.elementTypes)) types.push(...state.elementTypes);
			});
			types.forEach(typeId => {
				if (!Array.isArray(elementInventory[typeId])) elementInventory[typeId] = [];
				if (!elementInventory[typeId].includes(pageId)) elementInventory[typeId].push(pageId);
			});
		});

		// Occurrence-level review records are the lossless review ledger. Every
		// needs-review item leaves the Scanner, including items with no mapped
		// Workbench question and items already disposed as a finding or no issue.
		// `manualChecks` below remains the compatibility presentation for mapped
		// reminders; its source ids link back to these stable records.
		const reviewFindings = (session.findings || []).filter(finding => finding && finding.status === 'needsReview');
		const sourceIdCounts = new Map();
		reviewFindings.forEach(finding => {
			const sourceId = String(finding.id || '').trim();
			if (sourceId) sourceIdCounts.set(sourceId, (sourceIdCounts.get(sourceId) || 0) + 1);
		});
		const allocatedReviewIds = new Map();
		function allocatedReviewItemId(finding) {
			const sourceId = String(finding.id || '').trim();
			const fingerprint = reviewItemFingerprint(finding);
			const base = sourceId
				? (sourceIdCounts.get(sourceId) > 1 ? `${sourceId}-${fingerprint}` : sourceId)
				: `review-${fingerprint}`;
			const occurrence = (allocatedReviewIds.get(base) || 0) + 1;
			allocatedReviewIds.set(base, occurrence);
			return occurrence === 1 ? base : `${base}-${occurrence}`;
		}
		const reviewRows = reviewFindings
			.map(finding => {
				const nestedPage = finding.page && typeof finding.page === 'object' ? finding.page : {};
				const pageUrl = String(finding.pageUrl || nestedPage.url || '');
				const pageTitle = String(finding.pageTitle || nestedPage.title || '');
				const pendingIds = new Set(ScannerFinding.pendingOccurrenceIds(finding));
				const measures = new Map();
				const contrastMeasure = finding.contrastMeasure;
				if (contrastMeasure && Array.isArray(contrastMeasure.elements)) {
					contrastMeasure.elements.forEach(entry => { if (entry && entry.target && !measures.has(entry.target)) measures.set(entry.target, entry); });
				}
				const context = {
					pageId: pageIdForUrl(pageUrl, pageTitle),
					pageUrl,
					pageTitle,
					wcagCriteria: Array.isArray(finding.wcagCriteria)
						? finding.wcagCriteria.map(criterion => ({ wcag: String(criterion.wcag || ''), wcagText: String(criterion.wcagText || '') }))
						: [],
					elementCount: Number(finding.elementCount || ScannerFinding.occurrencesOf(finding).length || 0),
					elements: ScannerFinding.occurrencesOf(finding).map((element, index) => {
						const exported = {
							target: String(element && element.target || ''),
							html: String(element && element.html || ''),
							summary: String(element && element.summary || ''),
							frame: element && element.frame ? String(element.frame) : null,
						};
						// An occurrence a later scan found after the no-issue
						// decision was made: the decision does not speak for it.
						if (pendingIds.has(ScannerFinding.occurrenceIdFor(finding.id, element, index))) exported.newSinceDecision = true;
						// The contrast measured on this element, so the
						// Workbench holds the ratio the auditor judged against
						// and never has to measure it again.
						const measure = measures.get(exported.target);
						if (measure) exported.measure = exportedMeasure(measure);
						return exported;
					}),
				};
				const stateLabel = String(finding.stateLabel || '').trim();
				if (stateLabel) {
					context.stateLabel = stateLabel;
					context.stateId = exportedStateId(finding.stateId, stateLabel);
				}
				const source = String(finding.source || '').trim();
				if (source) context.source = source;
				const hasRecordedScreenshotEvidence = !!(
					finding.screenshot
					|| finding.screenshotError
					|| ScannerEvidence.normaliseScreenshotState(finding.screenshotState)
				);
				const screenshotEvidence = ScannerEvidence.screenshotEvidenceFor(hasRecordedScreenshotEvidence
					? finding
					: Object.assign({}, finding, { screenshotState: ScannerEvidence.SCREENSHOT_STATES.NOT_REQUIRED }));
				const screenshot = String(finding.screenshot || '').trim();
				if (screenshot) {
					context.image = screenshot;
					const screenshotView = String(finding.screenshotView || '').trim();
					const imageState = pictureState(finding);
					if (imageState) context.imageStateLabel = imageState;
					if (screenshotView) context.imageView = screenshotView;
				}
				context.screenshotState = screenshotEvidence.state;
				if (screenshotEvidence.reason) context.screenshotReason = screenshotEvidence.reason;
				const item = {
					id: allocatedReviewItemId(finding),
					ruleId: String(finding.ruleId || ''),
					disposition: reviewDisposition(finding),
					advisory: !!finding.advisory,
					description: String(finding.description || ''),
					check: String(finding.checkGuidance || ''),
					questions: Array.isArray(finding.workbenchQuestions) ? finding.workbenchQuestions.slice() : [],
					context,
				};
				const recordedOutcome = String(finding.resolution && finding.resolution.outcome || '').trim();
				if (recordedOutcome && recordedOutcome !== item.disposition) item.recordedOutcome = recordedOutcome;
				const note = String(finding.resolution && finding.resolution.note || '').trim();
				if (note) item.note = note;
				return { finding, item };
			});
		const reviewItems = reviewRows.map(row => row.item);

		// Manual-check pointers: needs-review results the auditor did not
		// resolve (or resolved as notes) are exported as pointers for the
		// Workbench's mapped checklist questions — reminders, not findings.
		// Confirmed ADVISORY items also stay pointers: see the outcome guard.
		const manualChecks = [];
		const pointerGroups = new Map();
		reviewRows.forEach(({ finding, item }) => {
			const outcome = ScannerFinding.resolutionOutcome(finding);
			// 'no-issue' always drops the pointer: the auditor checked and
			// found nothing to carry forward. 'finding' drops it only for
			// NON-advisory items, where confirmation produced a real exported
			// finding a pointer would merely duplicate. An advisory item (no
			// WCAG criteria – the content-style rules and any unmapped axe
			// incomplete) can never export as a finding (isExportableFinding
			// blocks advisory results by design), so a confirmed advisory
			// item keeps its pointer – dropping it would silently discard
			// the auditor's judgement.
			if (outcome === 'no-issue') return;
			if (outcome === 'finding' && !finding.advisory) return;
			// A pointer with no mapped Workbench question has nothing to
			// attach to — the Workbench surfaces manual-check pointers as a
			// reminder on the mapped question, so a rule with an empty
			// `questions` mapping (e.g. WCAG 2.5.8 target size, which has no
			// checklist question) must not export a dangling pointer.
			if (!Array.isArray(finding.workbenchQuestions) || !finding.workbenchQuestions.length) return;
			const key = `${finding.ruleId}|${finding.description}`;
			if (!pointerGroups.has(key)) {
				pointerGroups.set(key, {
					ruleId: finding.ruleId || '',
					description: String(finding.description || ''),
					check: String(finding.checkGuidance || ''),
					questions: Array.isArray(finding.workbenchQuestions) ? finding.workbenchQuestions.slice() : [],
					pages: [],
					sourceReviewItemIds: [],
				});
				manualChecks.push(pointerGroups.get(key));
			}
			const pageId = pageIdFor(finding);
			const group = pointerGroups.get(key);
			if (!group.pages.includes(pageId)) group.pages.push(pageId);
			// The page states the pointer was raised in, beside the pages;
			// absent while every item came from a page scan.
			if (item.context.stateLabel) {
				if (!group.pageStates) group.pageStates = [];
				if (!group.pageStates.some(entry => entry.pageId === pageId && entry.stateId === item.context.stateId)) {
					group.pageStates.push({ pageId, stateId: item.context.stateId, stateLabel: item.context.stateLabel });
				}
			}
			if (!group.sourceReviewItemIds.includes(item.id)) group.sourceReviewItemIds.push(item.id);
		});

		const coverage = Object.keys(pages).map(url => ({
			pageId: pageIds.get(url),
			url,
			title: String(pages[url].title || ''),
			scannedAt: pages[url].scannedAt || null,
			violationsFound: Number(pages[url].violationCount || 0),
		}));

		// Guided checklist answers: bank-ordered answered entries
		// with their page URLs mapped to exported sample-page ids, exactly as
		// finding pages are. The sample plan supplies names for pages that
		// were answered against but never scanned.
		const planNameByUrl = new Map();
		plan.forEach(entry => {
			if (entry && entry.url) planNameByUrl.set(normalisePageUrl(entry.url), entry.name || '');
		});
		const checklistAnswers = (ScannerGuided && session.guided
			? ScannerGuided.buildChecklistAnswers(session.guided)
			: []
		).map(item => {
			const mapped = { question: item.question, answer: item.answer };
			if (item.note) mapped.note = item.note;
			if (item.narrative) mapped.narrative = item.narrative;
			if (item.reportText) mapped.reportText = item.reportText;
			if (item.reportTextProvenance) mapped.reportTextProvenance = cloneEvidence(item.reportTextProvenance);
			if (item.image) {
				mapped.image = item.image;
				if (item.imageView) mapped.imageView = item.imageView;
			}
			if (item.authoring) mapped.authoring = true;
			if (item.detectionDisposition) mapped.detectionDisposition = cloneEvidence(item.detectionDisposition);
			if (item.answer === 'untested') mapped.untestedReason = String(item.untestedReason || '');
			if (Array.isArray(item.untestedCombinations) && item.untestedCombinations.length) {
				mapped.untestedCombinations = item.untestedCombinations.map(gap => ({
					browser: String(gap.browser || ''),
					assistiveTech: String(gap.assistiveTech || ''),
					reason: String(gap.reason || ''),
				}));
			}
			if (Array.isArray(item.pages) && item.pages.length) {
				mapped.pages = item.pages.map(url => pageIdForUrl(url, planNameByUrl.get(normalisePageUrl(url)) || ''));
			}
			return mapped;
		});

		const run = {
			id: persistedRunId || null,
			identitySource: persistedRunId ? 'persisted' : 'legacy-unavailable',
			startedAt: session.startedAt || (session.run && session.run.startedAt) || null,
			exportedAt: now,
			scanner: { name: TOOL_NAME, version: String(session.scannerVersion || '') },
			engine: { name: 'axe-core', version: String(session.engineVersion || '') },
			browser: cloneEvidence(session.browser || null),
		};
		const envelope = {
			format: EXPORT_FORMAT,
			version: checklistAnswers.length ? EXPORT_VERSION_WITH_ANSWERS : EXPORT_VERSION,
			run,
			exportedAt: now,
			scanner: { name: TOOL_NAME, version: String(session.scannerVersion || '') },
			engine: { name: 'axe-core', version: String(session.engineVersion || '') },
			browser: session.browser || null,
			tool: TOOL_NAME,
			samplePages,
			findings,
			elementInventory,
			manualChecks,
			reviewItems,
			coverage,
			checklistAnswers,
		};
		if (persistedRunId) envelope.identityVersion = IDENTITY_VERSION;
		// Additive optional field: the audit's
		// assistive-technology matrix rides along with guided evidence, so
		// the Workbench can record which AT the audit tested against. Only
		// stamped when guided answers travel — a plain scan export carries no
		// guided context at all.
		if (checklistAnswers.length && ScannerGuided && session.guided) {
			const matrix = ScannerGuided.normaliseGuided(session.guided).atMatrix;
			if (Array.isArray(matrix) && matrix.length) envelope.assistiveTech = matrix.slice();
		}
		// Additive optional record (no version bump, like
		// contentAuthoringCapabilities): the question packs composed into the
		// question set this export was answered against, so the Workbench can
		// tell whether it holds the same packs. Identity only — the pack
		// documents themselves stay where they were loaded.
		const appliedPacks = ScannerGuided && ScannerGuided.appliedQuestionPacks
			? ScannerGuided.appliedQuestionPacks()
			: null;
		if (appliedPacks && appliedPacks.ok && Array.isArray(appliedPacks.packs) && appliedPacks.packs.length) {
			envelope.questionPacks = {
				packs: appliedPacks.packs.map(pack => ({
					layer: String(pack.layer || ''),
					id: String(pack.id || ''),
					version: Number(pack.version) || 1,
					operationCount: Number(pack.operationCount) || 0,
				})),
			};
		}
		const peopleContent = session.guided?.peopleContent;
		if (Array.isArray(peopleContent) && peopleContent.length) {
			envelope.peopleContent = peopleContent.filter(ScannerGuided.validPeopleContent).map(({ id, pageId, who, kinds, pictureText }) => ({
				id,
				pageId: pageId === 'site-wide' ? pageId : pageIdForUrl(pageId, planNameByUrl.get(normalisePageUrl(pageId)) || ''),
				who, kinds: kinds.slice(), pictureText,
			}));
		}
		// Additive optional flag (no version bump): a guided session flagged as
		// a content-authoring platform carries that context to the Workbench.
		if (session.guided && session.guided.contentAuthoring) {
			const guided = ScannerGuided ? ScannerGuided.normaliseGuided(session.guided) : session.guided;
			envelope.contentAuthoring = true;
			envelope.contentAuthoringCapabilities = Object.keys(guided.authoringCapabilities || {})
				.filter(id => guided.authoringCapabilities[id] && (!ScannerGuided || ScannerGuided.authoringCapabilityById(id)));
		} else if (session.guided?.peopleCanAdd === 'no' && !envelope.peopleContent?.length) {
			// An explicit No is sent. Without an answer the field stays out.
			envelope.contentAuthoring = false;
		}
		const tabStopRecordings = Object.entries(session.tabStopRecordings || {}).flatMap(([id, record]) => {
			if (!record || !record.url || !Array.isArray(record.stops) || !record.stops.length) return [];
			const removed = new Set(record.removed || []);
			return [{
				id, pageId: pageIdForUrl(record.url, record.title), editedAt: record.editedAt,
				startAt: record.startAt || null,
				stops: record.stops.map(stop => Object.assign(cloneEvidence(stop), { removed: removed.has(stop.order) })),
			}];
		});
		if (tabStopRecordings.length) envelope.tabStopRecordings = tabStopRecordings;
		return envelope;
	}

	// Shared validation, run before the bridge sends an envelope and after
	// the panel builds one for download; the Workbench's merge-import applies
	// the same rules on its side. The problem strings are internal
	// diagnostics for smokes and logs: every surface that shows the auditor a
	// result reports only that the export is incomplete and what to do about
	// it, and never prints these field names.
	const ENVELOPE_PROBLEMS = Object.freeze({
		notObject: 'Export is not an object.',
		format: 'Unrecognised export format.',
		version: 'Missing or invalid export version.',
		samplePages: 'samplePages must be an array.',
		findings: 'findings must be an array.',
	});
	function validateScannerExport(data) {
		const problems = [];
		if (!data || typeof data !== 'object') return [ENVELOPE_PROBLEMS.notObject];
		if (data.format !== EXPORT_FORMAT) problems.push(ENVELOPE_PROBLEMS.format);
		if (typeof data.version !== 'number' || data.version < 1) problems.push(ENVELOPE_PROBLEMS.version);
		if (!Array.isArray(data.samplePages)) problems.push(ENVELOPE_PROBLEMS.samplePages);
		if (!Array.isArray(data.findings)) problems.push(ENVELOPE_PROBLEMS.findings);
		const pageIds = new Set((data.samplePages || []).map(p => p && p.id));
		(Array.isArray(data.samplePages) ? data.samplePages : []).forEach((page, index) => {
			if (!page || page.stateScans === undefined) return;
			const label = `Sample page ${index + 1}`;
			if (!Array.isArray(page.stateScans)) {
				problems.push(`${label}: stateScans must be an array when present.`);
				return;
			}
			const exportedIds = new Set(page.stateScans.map(scan => String(scan && scan.id || '')).filter(Boolean));
			page.stateScans.forEach((scan, scanIndex) => {
				const scanLabel = `${label}, state ${scanIndex + 1}`;
				if (!scan || !String(scan.id || '').trim() || !String(scan.label || '').trim()) problems.push(`${scanLabel}: id and label are required.`);
				if (!scan || !STATE_KINDS.has(scan.kind) || !STATE_ORIGINS.has(scan.origin)) problems.push(`${scanLabel}: kind or origin is invalid.`);
				if (!scan || !Array.isArray(scan.openWith) || !Array.isArray(scan.alsoOnPage)) {
					problems.push(`${scanLabel}: openWith and alsoOnPage must be arrays.`);
					return;
				}
				const dangling = scan.openWith.map(String).filter(id => !exportedIds.has(id))
					.concat(scan.alsoOnPage.map(ref => String(ref && ref.holder || '')).filter(holder => holder !== 'page' && !exportedIds.has(holder)));
				if (dangling.length) problems.push(`${scanLabel}: names a state this page does not export (${Array.from(new Set(dangling)).join(', ')}).`);
			});
		});
		(data.findings || []).forEach((f, i) => {
			const label = `Finding ${i + 1}`;
			if (!f || f.section !== 'p1-automated') problems.push(`${label}: section must be p1-automated.`);
			if (!f || !String(f.description || '').trim()) problems.push(`${label}: description is required.`);
			if (!f || !Array.isArray(f.wcagCriteria) || !f.wcagCriteria.length) problems.push(`${label}: at least one WCAG criterion is required.`);
			const image = String(f && f.image || '').trim();
			const declaredScreenshotState = ScannerEvidence.normaliseScreenshotState(f && f.screenshotState);
			const screenshotState = declaredScreenshotState || (image ? ScannerEvidence.SCREENSHOT_STATES.PRESENT : '');
			if (f && f.screenshotState !== undefined && !declaredScreenshotState) problems.push(`${label}: screenshot state is invalid.`);
			if (!screenshotState) problems.push(`${label}: screenshot state is required when no image is present.`);
			if (screenshotState === ScannerEvidence.SCREENSHOT_STATES.PRESENT && !image) problems.push(`${label}: present screenshot evidence requires an image.`);
			if (screenshotState && screenshotState !== ScannerEvidence.SCREENSHOT_STATES.PRESENT && image) problems.push(`${label}: a screenshot image must use the present state.`);
			if (!f || !Array.isArray(f.pages) || !f.pages.length || !f.pages.every(id => pageIds.has(id))) problems.push(`${label}: pages must reference exported sample pages.`);
			if (f && f.recommendationKind !== undefined && f.recommendationKind !== '' && !GUIDANCE_KINDS.has(f.recommendationKind)) problems.push(`${label}: recommendation guidance kind is invalid.`);
		});
		if (data.checklistAnswers !== undefined && !Array.isArray(data.checklistAnswers)) {
			problems.push('checklistAnswers must be an array when present.');
		}
		(Array.isArray(data.checklistAnswers) ? data.checklistAnswers : []).forEach((a, i) => {
			const label = `Checklist answer ${i + 1}`;
			if (!a || !String(a.question || '').trim()) problems.push(`${label}: question id is required.`);
			if (!a || !VALID_ANSWER_VALUES.includes(a.answer)) problems.push(`${label}: answer must be yes, no, na or untested.`);
			if (a && a.untestedReason !== undefined && (a.answer !== 'untested' || typeof a.untestedReason !== 'string')) {
				problems.push(`${label}: a reason not tested belongs only to an untested answer.`);
			}
			if (a && a.untestedCombinations !== undefined) {
				const gaps = a.untestedCombinations;
				if (!Array.isArray(gaps) || !gaps.length
					|| !gaps.every(gap => gap && typeof gap.browser === 'string' && gap.browser.trim()
						&& typeof gap.assistiveTech === 'string'
						&& typeof gap.reason === 'string' && gap.reason.trim())) {
					problems.push(`${label}: combinations not tested are invalid.`);
				}
			}
			if (a && a.pages !== undefined && (!Array.isArray(a.pages) || !a.pages.every(id => pageIds.has(id)))) problems.push(`${label}: pages must reference exported sample pages.`);
			if (a && a.detectionDisposition !== undefined) {
				const disposition = a.detectionDisposition;
				if (a.answer !== 'na'
					|| !disposition || !['present', 'absent', 'uncertain'].includes(disposition.state)
					|| disposition.outcome !== 'not-applicable'
					|| !['detector-absence-confirmed', 'tester-selected', 'legacy-unrecorded'].includes(disposition.basis)) {
					problems.push(`${label}: detection disposition is invalid.`);
				}
			}
			if (a && String(a.reportText || '').trim()) {
				const provenance = a.reportTextProvenance;
				if (!provenance || !['generated', 'tester', 'imported', 'edited', 'ai'].includes(provenance.source)) problems.push(`${label}: report text provenance is required.`);
				if (!Number.isInteger(provenance && provenance.contentVersion) || provenance.contentVersion < 1) problems.push(`${label}: report text content version is required.`);
				if (!Number.isInteger(provenance && provenance.templateVersion) || provenance.templateVersion < 1) problems.push(`${label}: report text template version is required.`);
			}
		});
		if (Array.isArray(data.checklistAnswers) && data.checklistAnswers.length && data.version < 2) {
			problems.push('Exports carrying checklist answers must be version 2 or later.');
		}
		if (data.peopleContent !== undefined) {
			const entries = data.peopleContent;
			if (!Array.isArray(entries) || !entries.every(entry => ScannerGuided.validPeopleContent(entry)
				&& (entry.pageId === 'site-wide' || pageIds.has(entry.pageId)))
				|| new Set(entries.map(entry => entry.id)).size !== entries.length) {
				problems.push('peopleContent must contain distinct entries for exported pages or the whole site.');
			}
		}
		if (data.contentAuthoring !== undefined && typeof data.contentAuthoring !== 'boolean') {
			problems.push('contentAuthoring must be true or false.');
		}
		if (data.contentAuthoringCapabilities !== undefined) {
			if (!Array.isArray(data.contentAuthoringCapabilities)
				|| !data.contentAuthoringCapabilities.every(id => typeof id === 'string' && (!ScannerGuided || ScannerGuided.authoringCapabilityById(id)))) {
				problems.push('contentAuthoringCapabilities must contain recognised capability ids.');
			}
		}
		if (data.questionPacks !== undefined) {
			const packs = data.questionPacks && data.questionPacks.packs;
			if (!data.questionPacks || typeof data.questionPacks !== 'object' || Array.isArray(data.questionPacks)
				|| !Array.isArray(packs) || !packs.length
				|| !packs.every(pack => pack && typeof pack === 'object'
					&& typeof pack.id === 'string' && pack.id.trim()
					&& Number.isInteger(pack.version) && pack.version > 0)) {
				problems.push('questionPacks must list each composed pack with an id and a positive version.');
			}
		}
		if (data.reviewItems !== undefined && !Array.isArray(data.reviewItems)) {
			problems.push('reviewItems must be an array when present.');
		}
		const reviewIds = new Set();
		(Array.isArray(data.reviewItems) ? data.reviewItems : []).forEach((item, i) => {
			const label = `Review item ${i + 1}`;
			const id = String(item && item.id || '').trim();
			if (!id) problems.push(`${label}: stable id is required.`);
			else if (reviewIds.has(id)) problems.push(`${label}: stable id must be unique.`);
			else reviewIds.add(id);
			if (!item || !REVIEW_DISPOSITIONS.includes(item.disposition)) problems.push(`${label}: disposition is invalid.`);
			if (!item || !String(item.description || '').trim()) problems.push(`${label}: description is required.`);
			if (!item || !Array.isArray(item.questions)) problems.push(`${label}: questions must be an array.`);
			if (!item || !item.context || !pageIds.has(item.context.pageId)) problems.push(`${label}: context must reference an exported sample page.`);
		});
		if (data.identityVersion !== undefined) {
			if (data.identityVersion !== IDENTITY_VERSION) problems.push('Unsupported identity version.');
			if (!data.run || typeof data.run !== 'object') {
				problems.push('Identity exports must include run provenance.');
			} else {
				if (!['persisted', 'legacy-unavailable'].includes(data.run.identitySource)) problems.push('Run identity source is invalid.');
				if (data.run.identitySource === 'persisted' && !String(data.run.id || '').trim()) problems.push('Persisted run identity requires an id.');
				if (data.run.identitySource === 'legacy-unavailable' && data.run.id !== null) problems.push('Unavailable legacy run identity must use a null id.');
				if (!String(data.run.exportedAt || '').trim()) problems.push('Run export time is required.');
				if (!data.run.scanner || !data.run.engine || !('browser' in data.run)) problems.push('Run provenance must include scanner, engine and browser projections.');
			}
			const sourcePageIds = new Set();
			(data.samplePages || []).forEach((page, index) => {
				const label = `Sample page ${index + 1}`;
				const sourcePageId = String(page && page.sourcePageId || '').trim();
				if (!sourcePageId) problems.push(`${label}: source page id is required.`);
				else if (sourcePageIds.has(sourcePageId)) problems.push(`${label}: source page id must be unique.`);
				else sourcePageIds.add(sourcePageId);
				if (!page || !['persisted', 'url-derived'].includes(page.sourcePageIdentity)) problems.push(`${label}: source page identity is invalid.`);
			});
			(data.findings || []).forEach((finding, index) => {
				const label = `Finding ${index + 1}`;
				if (!finding || finding.identityVersion !== IDENTITY_VERSION) problems.push(`${label}: identity version is required.`);
				if (!finding || !Array.isArray(finding.sourceFindings) || !finding.sourceFindings.length) problems.push(`${label}: source findings are required.`);
				if (!finding || !Array.isArray(finding.sourceFindingIds) || finding.sourceFindingIds.length !== finding.sourceFindings.length) problems.push(`${label}: source finding ids must match source findings.`);
				if (!finding || !Array.isArray(finding.sourcePageIds) || !finding.sourcePageIds.length || !finding.sourcePageIds.every(id => sourcePageIds.has(id))) problems.push(`${label}: source page ids must reference exported source pages.`);
				if (!finding || !Array.isArray(finding.occurrences)) problems.push(`${label}: occurrences must be an array.`);
				const sourceIds = new Set();
				(finding && Array.isArray(finding.sourceFindings) ? finding.sourceFindings : []).forEach((source, sourceIndex) => {
					const sourceLabel = `${label}, source ${sourceIndex + 1}`;
					const sourceId = String(source && source.id || '').trim();
					if (!sourceId) problems.push(`${sourceLabel}: source finding id is required.`);
					else if (sourceIds.has(sourceId) && source && source.identitySource === 'persisted') problems.push(`${sourceLabel}: persisted source finding id must be unique.`);
					else sourceIds.add(sourceId);
					if (!source || !['persisted', 'content-derived'].includes(source.identitySource)) problems.push(`${sourceLabel}: identity source is invalid.`);
					if (!source || !sourcePageIds.has(source.sourcePageId) || !pageIds.has(source.pageId) || !finding.sourcePageIds.includes(source.sourcePageId)) problems.push(`${sourceLabel}: page references are invalid.`);
					if (finding.sourceFindingIds[sourceIndex] !== sourceId) problems.push(`${sourceLabel}: id does not match source finding ids.`);
					if (source && source.recommendationKind && !GUIDANCE_KINDS.has(source.recommendationKind)) problems.push(`${sourceLabel}: recommendation guidance kind is invalid.`);
					if (source && source.fixExampleKind && !GUIDANCE_KINDS.has(source.fixExampleKind)) problems.push(`${sourceLabel}: example guidance kind is invalid.`);
				});
				const occurrenceIds = new Set();
				(finding && Array.isArray(finding.occurrences) ? finding.occurrences : []).forEach((occurrence, occurrenceIndex) => {
					const occurrenceLabel = `${label}, occurrence ${occurrenceIndex + 1}`;
					const occurrenceId = String(occurrence && occurrence.id || '').trim();
					if (!occurrenceId) problems.push(`${occurrenceLabel}: id is required.`);
					else if (occurrenceIds.has(occurrenceId) && occurrence && occurrence.identitySource === 'persisted') problems.push(`${occurrenceLabel}: persisted id must be unique.`);
					else occurrenceIds.add(occurrenceId);
					if (!occurrence || !['persisted', 'content-derived'].includes(occurrence.identitySource)) problems.push(`${occurrenceLabel}: identity source is invalid.`);
					if (!occurrence || !sourceIds.has(occurrence.sourceFindingId)) problems.push(`${occurrenceLabel}: source finding reference is invalid.`);
					if (!occurrence || !sourcePageIds.has(occurrence.sourcePageId) || !pageIds.has(occurrence.pageId) || !finding.sourcePageIds.includes(occurrence.sourcePageId)) problems.push(`${occurrenceLabel}: page references are invalid.`);
					if (occurrence && occurrence.remediationKind && !GUIDANCE_KINDS.has(occurrence.remediationKind)) problems.push(`${occurrenceLabel}: remediation guidance kind is invalid.`);
				});
			});
		}
		return problems;
	}

	return { EXPORT_FORMAT, EXPORT_VERSION, EXPORT_VERSION_WITH_ANSWERS, IDENTITY_VERSION, TOOL_NAME, exportableSession, buildScannerExport, validateScannerExport, isExportableFinding, pageNameFromTitleOrUrl };
}));
