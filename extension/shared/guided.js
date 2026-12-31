/* Auditpad Scanner — guided audit logic.
   Derives the Scanner's guided stage sequence from the shared question bank
   (question-bank.js, byte-identical to the Workbench's copy), holds the
   checklist-answer model stored in the Scanner session, and builds the
   `checklistAnswers` payload for the versioned export envelope. Pure logic —
   no browser APIs — so Node smoke tests can drive it directly. Loadable in
   the browser (global `ScannerGuided`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./question-bank.js'), require('./report-prose.js'), require('./sample-plan.js'), require('./copy.js'), require('./workbench-question-pack.js'), require('./finding.js'));
	} else {
		root.ScannerGuided = factory(root.AuditQuestionBank, root.FettleReportProse, root.ScannerSamplePlan, root.ScannerContent, root.WorkbenchQuestionPack, root.ScannerFinding);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (standardBank, reportProse, samplePlan, ScannerContent, WorkbenchQuestionPack, ScannerFinding) {
	'use strict';

	// ---- Question pack composition ----
	// The Scanner runs the standard bank until pack documents arrive in
	// session storage (imported from a Workbench audit JSON); then it
	// composes the same effective question set the Workbench composes,
	// through the byte-identical shared module. `bank` is the active view
	// every derivation below reads; applyQuestionPacks swaps it and
	// rebuilds the question index. An invalid document set refuses loudly
	// and falls back to the standard bank — the caller surfaces the error.
	let bank = standardBank;
	let appliedDocumentsKey = JSON.stringify([]);
	let appliedPackResult = { ok: true, packs: [] };

	function applyQuestionPacks(documents) {
		const input = Array.isArray(documents) ? documents : [];
		const key = JSON.stringify(input);
		if (key === appliedDocumentsKey) return appliedPackResult;
		const result = WorkbenchQuestionPack.composeQuestionPacks(input);
		bank = result.ok ? result.effective : standardBank;
		rebuildQuestionIndex();
		appliedDocumentsKey = key;
		appliedPackResult = result.ok
			? { ok: true, packs: result.packs, removedQuestionIds: result.removedQuestionIds, addedQuestionIds: result.addedQuestionIds, rewordedQuestionIds: result.rewordedQuestionIds }
			: { ok: false, errors: result.errors, packs: [] };
		return appliedPackResult;
	}

	function appliedQuestionPacks() {
		return appliedPackResult;
	}

	// The Scanner has two pack sources and one composed question set.
	// Documents carried inside a Workbench audit export describe the
	// question set that produced that audit, so they own their layer; a
	// pack imported in the panel supplies the layers the audit does not.
	// Panel, worker and on-page card all compose through applyPackSources,
	// so one load yields one effective question set everywhere.
	function packSourceDocuments(sources) {
		const supplied = sources && typeof sources === 'object' && !Array.isArray(sources) ? sources : {};
		const sessionDocuments = Array.isArray(supplied.session) ? supplied.session.filter(Boolean) : [];
		const importedDocuments = Array.isArray(supplied.imported)
			? supplied.imported.filter(Boolean)
			: (supplied.imported ? [supplied.imported] : []);
		const sessionLayers = new Set(sessionDocuments.map(document => document && document.layer));
		return importedDocuments
			.filter(document => !sessionLayers.has(document && document.layer))
			.concat(sessionDocuments);
	}

	function applyPackSources(sources) {
		return applyQuestionPacks(packSourceDocuments(sources));
	}

	// The fourth answer. A check answered this way counts as answered only
	// once it carries a reason: the report prints the reason beside "Not
	// tested", and an empty one would leave the reader with nothing.
	const NOT_TESTED_ANSWER = 'untested';
	const VALID_ANSWERS = ['yes', 'no', 'na', NOT_TESTED_ANSWER];
	// The browsers a combination not tested can name. The Scanner holds no
	// project browser list, so it offers the ones the report names.
	const COMBINATION_BROWSERS = ['Chrome', 'Edge', 'Firefox', 'Safari'];
	// The screen-reader clusters, by the ids stored gate choices are keyed on.
	const SCREEN_READER_CLUSTER_IDS = ['jaws-core', 'jaws-tooltips'];
	// The chrome.storage.local key for the reasons and limitations the
	// auditor chose to remember. They belong to this browser profile, not to
	// the audit, and are offered as suggestions only.
	const NOT_TESTED_MEMORY_KEY = 'notTestedReasons';
	const DETECTOR_STATES = Object.freeze({
		PRESENT: 'present',
		ABSENT: 'absent',
		UNCERTAIN: 'uncertain',
	});
	const DETECTION_DISPOSITION_BASES = ['detector-absence-confirmed', 'tester-selected', 'legacy-unrecorded'];
	const AUTHORING_CAPABILITY_MODEL_VERSION = 2;

	// The per-audit assistive-technology matrix.
	// Default = the neutral profile's one free desktop screen reader; the
	// matrix offers every assistive technology the question bank lists.
	const DEFAULT_AT_MATRIX = bank.effectiveContentProfile().values.assistiveTechnologies.slice();
	const AT_TOOL_OPTIONS = Object.freeze(standardBank.ASSISTIVE_TECHNOLOGIES.slice());

	// The AT stage's gateable clusters, keyed to the tool that must be in
	// the matrix for the cluster to default on. The screen-reader clusters
	// (jaws-core, always-on in the bank, and jaws-tooltips) are tool-neutral
	// and are not keyed to any tool.
	const AT_CLUSTER_TOOLS = {
		'dragon': 'Dragon',
		'readwrite': 'Read&Write',
	};

	// Project details, contacts and the final report stay in the Workbench.
	const EXCLUDED_STAGES = ['setup', 'report'];

	// ---- Question lookup ----

	// Map of every answerable question id → { config, parentId }. Sub-questions
	// resolve to their own config with parentId set; special entries (finding
	// loggers, textareas, follow-up) are excluded because they are not guided
	// checklist answers.
	const questionIndex = new Map();
	const questionOrder = [];
	// Rebuilt in place whenever applyQuestionPacks swaps the active bank,
	// so every closure holding these structures keeps reading the truth.
	function rebuildQuestionIndex() {
		questionIndex.clear();
		questionOrder.length = 0;
		Object.values(bank.checklistConfig).flat().forEach(q => {
			if (!q || typeof q.id !== 'string' || q.type) return;
			questionIndex.set(q.id, { config: q, parentId: null });
			questionOrder.push(q.id);
			if (q.subQuestion && typeof q.subQuestion.id === 'string') {
				questionIndex.set(q.subQuestion.id, { config: q.subQuestion, parentId: q.id });
				questionOrder.push(q.subQuestion.id);
			}
		});
	}
	rebuildQuestionIndex();

	function questionById(id) {
		return questionIndex.get(id) || null;
	}

	// The WCAG success criteria a check's answer passes or fails in the active
	// question set, as numbers in the bank's own order. Empty for a check that
	// decides none.
	function criteriaForQuestion(id) {
		return bank && typeof bank.decidedCriteria === 'function' ? bank.decidedCriteria(id) : [];
	}

	// Every criterion a check relates to, including those another check
	// decides: the background the coach reads for it.
	function relatedCriteriaForQuestion(id) {
		const map = (bank && bank.questionCriteriaMap) || {};
		return Object.prototype.hasOwnProperty.call(map, id) ? map[id].slice() : [];
	}

	// ---- Stage derivation ----

	// The extension's guided sequence, derived from the Workbench's guidedStages
	// so the two surfaces walk the same testing order. Every stage resolves to
	// clusters of question ids; scan stages keep their gating semantics.
	function guidedStageList() {
		return bank.guidedStages
			.filter(stage => !EXCLUDED_STAGES.includes(stage.id))
			.map(stage => {
				const derived = {
					id: stage.id,
					label: stage.label,
					icon: stage.icon || '',
					intro: stage.intro || '',
					kind: 'checks',
					scanId: null,
					gateLabel: null,
					elementLogger: false,
					clusters: [],
				};
				const questionCluster = { id: stage.id, label: stage.label, always: true, questionIds: [] };
				(stage.entries || []).forEach(entry => {
					if (entry.kind === 'page-scan') {
						derived.kind = 'page-scan';
						applyScanConfig(derived, 'visual');
					} else if (entry.kind === 'scan') {
						derived.kind = 'scan';
						applyScanConfig(derived, entry.scanId);
					} else if (entry.kind === 'question') {
						if (questionIndex.has(entry.id)) questionCluster.questionIds.push(entry.id);
					} else if (entry.kind === 'revisit') {
						derived.clusters.push({
							id: 'revisit',
							label: 'Re-check with the screen reader',
							always: true,
							revisit: true,
							questionIds: (entry.ids || []).filter(id => questionIndex.has(id)),
						});
					}
				});
				if (questionCluster.questionIds.length) derived.clusters.unshift(questionCluster);
				return derived;
			});
	}

	function applyScanConfig(derived, scanId) {
		const cfg = bank.scanConfigs[scanId];
		if (!cfg) return;
		derived.scanId = scanId;
		derived.gateLabel = cfg.gateLabel || null;
		derived.elementLogger = !!cfg.elementLogger;
		derived.defaultActive = (cfg.defaultActive || []).slice();
		cfg.clusters.forEach(cluster => {
			derived.clusters.push({
				id: cluster.id,
				label: cluster.label,
				always: !!cluster.always,
				questionIds: cluster.ids.filter(id => questionIndex.has(id)),
			});
		});
	}

	// ---- Guided session state ----

	function defaultGuided() {
		return {
			answers: {},
			scanElements: {},
			stageIndex: 0,
			pageScanDone: {},
			// The plan-step cursor.
			// `stageIndex` is kept, unused by the new UI, for backwards
			// compatibility with older stored sessions/imports.
			planIndex: 0,
			peopleContent: [],
			contentAuthoring: false,
			setupDeferred: false,
			authoringCapabilityModelVersion: AUTHORING_CAPABILITY_MODEL_VERSION,
			authoringCapabilities: {},
			authoringApplied: {},
			// The audit's own terms for the people who can author content (and,
			// optionally, a separate audience group where the platform has two
			// distinct groups, such as "customers" and "suppliers"). `author`
			// defaults to "users", matching the bank's un-templated wording.
			// One-action undo, the element-tied
			// page cursor, page-sweep ticks, and the AT-safe flag.
			lastAction: null,
			pageCursors: {},
			sweeps: {},
			atSafe: false,
			// The element walker's cursor — which detected instance of which element type
			// the current check is inspecting. The instance list itself is
			// derived live in the content script; only the position is state.
			// Working state, never exported.
			elementCursor: null,
			// The per-audit assistive-technology
			// matrix. The default is the neutral profile's screen reader;
			// the GDS-baseline and brand-specific tools are offerable.
			// Exports additively and drives the AT stage's cluster gate
			// defaults.
			atMatrix: DEFAULT_AT_MATRIX.slice(),
			// The signed pack's list the matrix was composed with, and the
			// auditor's own ticks and unticks against it.
			atPack: [],
			atAdded: [],
			atRemoved: [],
		};
	}

	function normaliseGuided(guided) {
		const g = guided && typeof guided === 'object' ? guided : {};
		if (!g.answers || typeof g.answers !== 'object') g.answers = {};
		if (!g.scanElements || typeof g.scanElements !== 'object') g.scanElements = {};
		if (!Number.isInteger(g.stageIndex) || g.stageIndex < 0) g.stageIndex = 0;
		if (!g.pageScanDone || typeof g.pageScanDone !== 'object') g.pageScanDone = {};
		if (!Number.isInteger(g.planIndex) || g.planIndex < 0) g.planIndex = 0;
		g.contentAuthoring = !!g.contentAuthoring;
		g.setupDeferred = !!g.setupDeferred;
		if (!g.authoringCapabilities || typeof g.authoringCapabilities !== 'object') g.authoringCapabilities = {};
		if (!g.authoringApplied || typeof g.authoringApplied !== 'object') g.authoringApplied = {};
		if (!Number.isInteger(g.authoringCapabilityModelVersion) || g.authoringCapabilityModelVersion < AUTHORING_CAPABILITY_MODEL_VERSION) {
			Object.assign(g, migrateAuthoringCapabilityModel(g));
		}
		delete g.authoringRoles;
		if (!Array.isArray(g.peopleContent)) {
			// The old plan put an extra step immediately after setup.
			if (g.contentAuthoring && g.planIndex > 0) g.planIndex--;
			g.peopleContent = [];
		}
		Object.keys(g.answers).forEach(questionId => {
			const answer = g.answers[questionId];
			const entry = questionIndex.get(questionId);
			if (!answer || typeof answer !== 'object' || !entry) return;
			if (answer.answer === 'na') {
				answer.detectionDisposition = normaliseDetectionDisposition(answer.detectionDisposition, 'legacy-unrecorded');
			} else {
				delete answer.detectionDisposition;
			}
			if (VALID_ANSWERS.includes(answer.answer) && !String(answer.reportText || '').trim()) {
				answer.reportText = reportProse.generatedText(questionId, answer.answer, entry.config.failOn, answer.note || answer.narrative);
				answer.reportTextProvenance = reportProse.provenance('generated');
			} else if (String(answer.reportText || '').trim()) {
				answer.reportTextProvenance = reportProse.normaliseProvenance(answer.reportTextProvenance, 'imported');
			}
		});
		// The one-action undo record for the most recent
		// answer/evidence action, from any surface (panel, global command).
		g.lastAction = (g.lastAction && typeof g.lastAction === 'object' && typeof g.lastAction.questionId === 'string') ? g.lastAction : null;
		// Per-question page cursor for element-tied
		// checks ("Testing on: Search results, 2 of 3") — question id → the
		// URL of the detected page currently being tested.
		if (!g.pageCursors || typeof g.pageCursors !== 'object') g.pageCursors = {};
		// Page-sweep working state for page-led stages
		// (stage id → { active, pageUrls, pageIndex, ticks }). Scanner-
		// internal — per-(check × page) ticks never export; only the answers
		// the auditor explicitly confirms at sweep end do.
		if (!g.sweeps || typeof g.sweeps !== 'object') g.sweeps = {};
		// The element walker's cursor. One cursor for the
		// whole walkthrough — it follows the current check; a cursor stored
		// for another question simply stops matching (see elementCursor).
		g.elementCursor = (g.elementCursor && typeof g.elementCursor === 'object'
			&& typeof g.elementCursor.questionId === 'string'
			&& typeof g.elementCursor.typeId === 'string'
			&& Number.isInteger(g.elementCursor.index) && g.elementCursor.index >= 0)
			? g.elementCursor : null;
		// The AT-safe flag. While true, the worker's
		// choke point refuses every page-touching call (no injection, no
		// overlays, no stolen focus) so assistive-technology testing is never
		// interfered with. One flag, enforced in one place — not a convention.
		g.atSafe = !!g.atSafe;
		// Quiet mode. While true, walkthrough
		// announcements are not pushed into card/panel live regions — the
		// repeat-instruction command replaces the push. AT-safe implies quiet
		// (see quietMode); this flag records the auditor's own choice.
		g.quiet = !!g.quiet;
		// The per-audit AT matrix. Unknown names are dropped;
		// an absent or emptied list falls back to what the matrix starts
		// from, so the AT stage never silently loses its core tools on an
		// older session. `atPack` is the signed pack's list the matrix was
		// last composed with, empty when no pack names any.
		g.atPack = offeredTools(g.atPack);
		const storedMatrix = Array.isArray(g.atMatrix) ? g.atMatrix.filter(t => AT_TOOL_OPTIONS.includes(t)) : [];
		g.atMatrix = storedMatrix.length ? storedMatrix : atMatrixBase(g.atPack);
		// The auditor's own ticks and unticks against what the matrix started
		// from, so a pack arriving or leaving keeps them. A session stored
		// without them takes them from the difference.
		const base = atMatrixBase(g.atPack);
		const added = Array.isArray(g.atAdded) ? g.atAdded : g.atMatrix.filter(t => !base.includes(t));
		const removed = Array.isArray(g.atRemoved) ? g.atRemoved : base.filter(t => !g.atMatrix.includes(t));
		g.atAdded = offeredTools(added).filter(t => g.atMatrix.includes(t));
		g.atRemoved = offeredTools(removed).filter(t => !g.atMatrix.includes(t));
		return g;
	}

	// The names in `tools` the matrix offers, once each, in its order.
	function offeredTools(tools) {
		const named = new Set(Array.isArray(tools) ? tools : []);
		return AT_TOOL_OPTIONS.filter(t => named.has(t));
	}

	// What the matrix starts from: a signed pack's list where it names any,
	// else the neutral default.
	function atMatrixBase(packTools) {
		const offered = offeredTools(packTools);
		return offered.length ? offered : DEFAULT_AT_MATRIX.slice();
	}

	// The tools the audit already holds a result for: an answer on a check
	// in the tool's own cluster, or a combination not tested that names it.
	function toolsWithResults(g) {
		const found = new Set();
		const scan = bank.scanConfigs && bank.scanConfigs.assistiveTech;
		((scan && scan.clusters) || []).forEach(cluster => {
			const tool = AT_CLUSTER_TOOLS[cluster.id];
			if (tool && (cluster.ids || []).some(id => g.answers[id] && VALID_ANSWERS.includes(g.answers[id].answer))) found.add(tool);
		});
		Object.values(g.answers).forEach(answer => {
			normaliseCombinationGaps(answer && answer.untestedCombinations).forEach(gap => {
				if (gap.assistiveTech) found.add(gap.assistiveTech);
			});
		});
		return found;
	}

	// Compose the audit's matrix with the list of the signed pack in force
	// (empty for none): the pack's list, or the default without one, less
	// the tools the auditor unticked, plus the ones they ticked. A tool
	// leaving with the pack stays while the audit holds a result for it.
	// Mutates guided; `changed` says whether anything stored moved.
	function applyPackAssistiveTechnologies(guided, packTools) {
		const g = normaliseGuided(guided);
		const nextPack = offeredTools(packTools);
		const after = atMatrixBase(nextPack);
		const recorded = toolsWithResults(g);
		const keep = new Set(after.filter(t => !g.atRemoved.includes(t))
			.concat(g.atAdded, g.atMatrix.filter(t => recorded.has(t))));
		const composed = AT_TOOL_OPTIONS.filter(t => keep.has(t));
		const next = composed.length ? composed : after;
		const changed = next.join('\n') !== g.atMatrix.join('\n') || nextPack.join('\n') !== g.atPack.join('\n');
		g.atMatrix = next;
		g.atPack = nextPack;
		g.atRemoved = g.atRemoved.filter(t => !next.includes(t));
		return { guided: g, changed };
	}

	// Replace the audit's AT matrix. At least one tool must
	// remain — an AT stage with nothing to test is a stage gate, not a
	// matrix. Mutates guided.
	function setAtMatrix(guided, tools) {
		const g = normaliseGuided(guided);
		const next = (Array.isArray(tools) ? tools : []).filter(t => AT_TOOL_OPTIONS.includes(t));
		if (!next.length) return { ok: false, error: 'Keep at least one assistive technology in the matrix.' };
		const ticked = next.filter(t => !g.atMatrix.includes(t));
		const unticked = g.atMatrix.filter(t => !next.includes(t));
		g.atAdded = offeredTools(g.atAdded.filter(t => !unticked.includes(t)).concat(ticked));
		g.atRemoved = offeredTools(g.atRemoved.filter(t => !ticked.includes(t)).concat(unticked));
		g.atMatrix = next;
		return { ok: true, atMatrix: next.slice() };
	}

	// The effective quiet state: the auditor's own quiet toggle, or AT-safe
	// mode, which always implies quiet — an injected announcement during a
	// screen-reader session is exactly the interference AT-safe forbids.
	function quietMode(guided) {
		const g = normaliseGuided(guided);
		return g.quiet || g.atSafe;
	}

	// ---- Content-authoring capabilities ----
	// Capability records describe what authors can add or format. They never
	// answer a conformance question: the auditor records pass, fail or N/A
	// separately after testing or documenting why a check could not be tested.

	function authoringCapabilityById(capId) {
		return (bank.authoringCapabilities || []).find(c => c.id === capId) || null;
	}

	function validPeopleContent(entry) {
		return !!entry && typeof entry.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(entry.id)
			&& typeof entry.pageId === 'string' && !!entry.pageId
			&& standardBank.contentContributors.some(person => person.id === entry.who)
			&& Array.isArray(entry.kinds) && entry.kinds.length > 0
			&& entry.kinds.every(id => standardBank.contentKinds.some(kind => kind.id === id))
			&& (entry.pictureText === '' || (entry.kinds.includes('pictures') && ['yes', 'no'].includes(entry.pictureText)));
	}

	function setPeopleContent(guided, entries) {
		const g = normaliseGuided(guided);
		// A declaration made before the page log has no page or contributor.
		// Keep it separate from the capabilities that edits can remove.
		if (!g.peopleContent.length) {
			g.previousAuthoring = { enabled: g.contentAuthoring, capabilities: { ...g.authoringCapabilities } };
		}
		const previous = g.previousAuthoring || {};
		g.peopleContent = entries.filter(validPeopleContent);
		g.contentAuthoring = !!previous.enabled || !!g.peopleContent.length;
		g.authoringCapabilities = { ...previous.capabilities };
		const kinds = new Set(g.peopleContent.flatMap(entry => entry.kinds));
		for (const kind of standardBank.contentKinds) {
			if (kinds.has(kind.id)) kind.capabilities.forEach(id => { g.authoringCapabilities[id] = true; });
		}
		if (!g.peopleContent.length) delete g.previousAuthoring;
		return g;
	}

	function authoringApplies(questionId, session, declared) {
		const guided = session && session.guided;
		if (!guided?.peopleContent?.length) return declared;
		return (bank.authoringCapabilities || standardBank.authoringCapabilities).some(cap => guided.authoringCapabilities[cap.id]
			&& cap.questions.some(question => question.id === questionId));
	}

	function untouchedLegacyAuthoringAnswer(answer, entry, phrase) {
		if (!answer || !entry || answer.answer !== entry.config.failOn) return false;
		if (String(answer.note || '').trim() !== phrase) return false;
		if (Array.isArray(answer.pages) && answer.pages.length) return false;
		if (String(answer.image || '').trim() || String(answer.narrative || '').trim()) return false;
		const reportText = String(answer.reportText || '').trim();
		const source = answer.reportTextProvenance && answer.reportTextProvenance.source;
		return !reportText || (source === 'generated' && reportText === phrase);
	}

	function migrateAuthoringCapabilityModel(guided) {
		const source = guided && typeof guided === 'object' ? guided : {};
		const next = Object.assign({}, source, {
			answers: Object.assign({}, source.answers || {}),
			authoringApplied: {},
			authoringCapabilityModelVersion: AUTHORING_CAPABILITY_MODEL_VERSION,
		});
		const applied = source.authoringApplied && typeof source.authoringApplied === 'object' ? source.authoringApplied : {};
		const author = String(source.authoringRoles?.author || '').trim() || 'users';
		(bank.authoringCapabilities || []).forEach(capability => {
			(Array.isArray(applied[capability.id]) ? applied[capability.id] : []).forEach(id => {
				const entry = questionById(id);
				const spec = capability.questions.find(question => question.id === id);
				const phrase = spec?.phrase?.replace(/\{authors\}/g, author);
				// A check the legacy model never wrote an answer for has no phrase, and
				// an answer to it is the auditor's own.
				if (phrase && untouchedLegacyAuthoringAnswer(next.answers[id], entry, phrase)) delete next.answers[id];
			});
		});
		return next;
	}

	// Turning content-authoring off clears capability metadata only. Recorded
	// checklist answers remain independent conformance evidence.
	function setContentAuthoring(guided, on) {
		const g = normaliseGuided(guided);
		if (!on) Object.keys(g.authoringCapabilities).forEach(capId => delete g.authoringCapabilities[capId]);
		g.contentAuthoring = !!on;
		return { ok: true };
	}

	// Older sessions used false for both No and an unanswered question.
	function peopleCanAddAnswer(guided) {
		if (guided.peopleContent?.length || guided.contentAuthoring) return 'yes';
		return guided.peopleCanAdd === 'no' ? 'no' : 'unsure';
	}

	function setPeopleCanAddAnswer(guided, answer) {
		if (!['yes', 'no', 'unsure'].includes(answer) || guided.peopleContent?.length) return;
		setContentAuthoring(guided, answer === 'yes');
		if (answer === 'no') guided.peopleCanAdd = 'no';
		else delete guided.peopleCanAdd;
	}

	// ---- Element-tied detection helpers ----
	// The shared bank's `elementTypes` table is the single source for which
	// checklist questions are evidence for which element type (the Workbench
	// uses it for 📌 reminders; the Scanner's guided flow uses it to sequence
	// element-led checks and auto-suggest scan gates against real per-page
	// detections).

	function elementTypeIdsForQuestion(questionId) {
		return bank.elementTypes.filter(et => Array.isArray(et.questions) && et.questions.includes(questionId)).map(et => et.id);
	}

	function elementTypeLabel(typeId) {
		const et = bank.elementTypes.find(e => e.id === typeId);
		return et ? et.label : typeId;
	}

	// The set of element-type ids detected anywhere in the session's scanned
	// pages. Tolerates a missing/partial session so callers never need to
	// guard first.
	function detectedElementTypeIds(session) {
		const set = new Set();
		const pages = session && session.pages && typeof session.pages === 'object' ? session.pages : {};
		Object.keys(pages).forEach(key => {
			const page = pages[key] || {};
			(Array.isArray(page.elementTypes) ? page.elementTypes : []).forEach(t => set.add(t));
		});
		return set;
	}

	/* detectedAuthoringSignals(session) → { [capabilityId]: [pageLabel, …] }
	   Advisory-only aggregation of the content-authoring signals recorded per
	   page during scans (`shared/authoring-detect.js`, stored on
	   `session.pages[url].authoringSignals`) against the shared bank's
	   `authoringCapabilities` ids. Only the tester can confirm a suggestion. */
	function detectedAuthoringSignals(session) {
		const map = {};
		const pages = session && session.pages && typeof session.pages === 'object' ? session.pages : {};
		Object.keys(pages).forEach(key => {
			const page = pages[key] || {};
			const label = page.title || page.url || key;
			(Array.isArray(page.authoringSignals) ? page.authoringSignals : []).forEach(capId => {
				if (!Array.isArray(map[capId])) map[capId] = [];
				if (!map[capId].includes(label)) map[capId].push(label);
			});
		});
		return map;
	}

	function clusterElementTypeIds(cluster) {
		const set = new Set();
		(cluster.questionIds || []).forEach(id => elementTypeIdsForQuestion(id).forEach(t => set.add(t)));
		return Array.from(set);
	}

	// A short, natural noun phrase for an element-type label: "Icons /
	// icon-only controls" → "icon-only controls", "Images" → "images".
	// Fallback only — authored phrases in ELEMENT_PHRASES win, because the
	// last slash-part of a bank label can over-claim ("Custom widgets /
	// controls" → "controls", which reads as ALL controls).
	function naturaliseElementLabel(label) {
		const parts = String(label || '').split('/').map(p => p.trim()).filter(Boolean);
		const chosen = parts[parts.length - 1] || label || '';
		return chosen.charAt(0).toLowerCase() + chosen.slice(1);
	}

	/* Authored mid-sentence phrases per element type, for every string that
	   speaks about a type in prose (quick-N/A reasons, authoring prompts,
	   note hints, element-context headings). `mass: true` marks phrases that
	   read as mass nouns and take a singular verb ("No video was found",
	   against "No images were found"). */
	const ELEMENT_PHRASES = {
		'images': { phrase: 'images' },
		'complex-images': { phrase: 'complex images' },
		'icons': { phrase: 'icon-only controls' },
		'video': { phrase: 'video', mass: true },
		'audio': { phrase: 'audio', mass: true },
		'forms': { phrase: 'forms' },
		'search': { phrase: 'search or free-text boxes' },
		'tables': { phrase: 'tables' },
		'tooltips': { phrase: 'tooltips' },
		'carousels': { phrase: 'carousels' },
		'animation': { phrase: 'animation', mass: true },
		'custom': { phrase: 'custom controls' },
		'drag': { phrase: 'drag-and-drop controls' },
		'documents': { phrase: 'downloadable documents' },
		'links': { phrase: 'links' },
	};

	// The prose phrase for one element type id (authored, with the label
	// heuristic as a fallback for any future unauthored type).
	function elementPhrase(typeId) {
		const authored = ELEMENT_PHRASES[typeId];
		return authored ? authored.phrase : naturaliseElementLabel(elementTypeLabel(typeId));
	}

	// True when every type in the list speaks as a mass noun, so the
	// surrounding sentence needs a singular verb.
	function elementPhrasesAreMass(typeIds) {
		return typeIds.length > 0 && typeIds.every(id => !!(ELEMENT_PHRASES[id] && ELEMENT_PHRASES[id].mass));
	}

	// One list-joining rule: a two-item list takes the conjunction alone, a
	// longer one takes commas up to the last item.
	function joinWith(items, conjunction) {
		const list = (items || []).filter(Boolean);
		if (list.length <= 1) return list[0] || '';
		if (list.length === 2) return `${list[0]} ${conjunction} ${list[1]}`;
		return `${list.slice(0, -1).join(', ')} ${conjunction} ${list[list.length - 1]}`;
	}

	function joinWithOr(items) {
		return joinWith(items, 'or');
	}

	function joinWithAnd(items) {
		return joinWith(items, 'and');
	}

	/* checkContext(questionId, session) → { elementLabels, elementPhrase,
	   detectedOn, tied }. `tied` is true when the question is evidence for at
	   least one element type in the shared bank. `elementPhrase` is the
	   and-joined prose phrase for the tied types ("images and icon-only
	   controls"), for headings that speak in sentences. `detectedOn` lists the
	   session's scanned pages whose detected element types intersect the
	   question's element types (`{ url, title }`), for "Open <title>"
	   navigation and element-led sequencing. Element ids always come from
	   `AuditQuestionBank.elementTypes`. */
	function checkContext(questionId, session) {
		const typeIds = elementTypeIdsForQuestion(questionId);
		const elementLabels = typeIds.map(elementTypeLabel);
		const phrase = joinWithAnd(typeIds.map(elementPhrase));
		const detectedOn = [];
		if (typeIds.length) {
			const pages = session && session.pages && typeof session.pages === 'object' ? session.pages : {};
			Object.keys(pages).forEach(key => {
				const page = pages[key] || {};
				const pageTypes = Array.isArray(page.elementTypes) ? page.elementTypes : [];
				if (typeIds.some(t => pageTypes.includes(t))) {
					detectedOn.push({ url: page.url || key, title: page.title || page.url || key });
				}
			});
		}
		return { elementLabels, elementPhrase: phrase, detectedOn, tied: typeIds.length > 0 };
	}

	function detectorAssessment(questionId, session) {
		const ctx = checkContext(questionId, session);
		if (!ctx.tied) return null;
		if (ctx.detectedOn.length) return { state: DETECTOR_STATES.PRESENT, phrase: ctx.elementPhrase };
		return {
			state: sampleFullyScanned(session) ? DETECTOR_STATES.ABSENT : DETECTOR_STATES.UNCERTAIN,
			phrase: ctx.elementPhrase,
		};
	}

	function clusterDetectorAssessment(cluster, session) {
		const tied = clusterElementTypeIds(cluster);
		if (!tied.length) return null;
		const detected = detectedElementTypeIds(session);
		if (tied.some(typeId => detected.has(typeId))) return { state: DETECTOR_STATES.PRESENT };
		return { state: sampleFullyScanned(session) ? DETECTOR_STATES.ABSENT : DETECTOR_STATES.UNCERTAIN };
	}

	function normaliseDetectionDisposition(value, fallbackBasis) {
		const input = value && typeof value === 'object' ? value : {};
		return {
			state: Object.values(DETECTOR_STATES).includes(input.state) ? input.state : DETECTOR_STATES.UNCERTAIN,
			outcome: 'not-applicable',
			basis: DETECTION_DISPOSITION_BASES.includes(input.basis) ? input.basis : fallbackBasis,
		};
	}

	function detectionDisposition(questionId, session, basis) {
		const assessment = detectorAssessment(questionId, session);
		const fallback = basis === 'detector-absence-confirmed' ? 'detector-absence-confirmed' : 'tester-selected';
		return normaliseDetectionDisposition({
			state: assessment ? assessment.state : DETECTOR_STATES.UNCERTAIN,
			basis,
		}, fallback);
	}

	/* A quick N/A is offered only after every sample page has been scanned and
	   the detector found none of the tied element types. The result remains
	   provisional until the tester confirms the disposition. */
	function naSuggestion(questionId, session, contentAuthoring) {
		if (authoringApplies(questionId, session, contentAuthoring)) return null;
		const ctx = checkContext(questionId, session);
		const assessment = detectorAssessment(questionId, session);
		if (!ctx.tied || !assessment || assessment.state !== DETECTOR_STATES.ABSENT) return null;
		const typeIds = elementTypeIdsForQuestion(questionId);
		const phrase = joinWithOr(typeIds.map(elementPhrase));
		return {
			reason: ScannerContent.text('guided.na.reason', { phrase }),
			wording: ScannerContent.text('guided.na.note', { phrase }),
			phrase,
			state: DETECTOR_STATES.ABSENT,
		};
	}

	/* The applyAnswer patch a quick N/A writes as the check's report
	   wording: the suggestion's sentence, with tester provenance, since the
	   tester confirmed the absence. Null where the check already holds
	   wording that is not the template's, which the quick N/A keeps. */
	function quickNaWording(answer, suggestion) {
		if (!suggestion || !String(suggestion.wording || '').trim()) return null;
		if (wordingIsTyped(answer)) return null;
		return { reportText: String(suggestion.wording), reportTextProvenance: reportProse.provenance('tester') };
	}

	/* authoringPrompt(questionId, session, contentAuthoring) → null, or a
	   fixed British-English string offered instead of the quick-N/A on a
	   content-authoring platform where the element type was not detected —
	   authors may add the content later, so the check still needs a real
	   report answer rather than a dismissal. */
	function authoringPrompt(questionId, session, contentAuthoring) {
		if (!authoringApplies(questionId, session, contentAuthoring)) return null;
		if (session?.guided?.peopleContent?.length) return ScannerContent.text('guided.authoring.check');
		const ctx = checkContext(questionId, session);
		if (!ctx.tied || ctx.detectedOn.length) return null;
		const typeIds = elementTypeIdsForQuestion(questionId);
		const phrase = joinWithOr(typeIds.map(elementPhrase));
		return ScannerContent.text('guided.authoring.absent', { phrase });
	}

	/* suggestedScanElements(session) → { [scanId]: [clusterId, …] }
	   For each scan-kind stage, the gateable (non-always) cluster ids whose
	   questions are element-tied AND whose element type was detected
	   somewhere in the session. Clusters with no element-tied questions at
	   all are undecided here — the bank's own `defaultActive` list keeps
	   deciding those, so a cluster like Dragon (untied) is unaffected. Used
	   only as a DEFAULT when `guided.scanElements[scanId]` is undefined —
	   never overwrites an explicit auditor choice. */
	function suggestedScanElements(session) {
		const detected = detectedElementTypeIds(session);
		const out = {};
		guidedStageList().forEach(stage => {
			if (!stage.scanId) return;
			const activeIds = [];
			stage.clusters.forEach(cluster => {
				if (cluster.always) return;
				const tied = clusterElementTypeIds(cluster);
				if (!tied.length) return;
				if (tied.some(t => detected.has(t))) activeIds.push(cluster.id);
			});
			out[stage.scanId] = activeIds;
		});
		return out;
	}

	// The default active-cluster ids for a stage when the auditor has not made
	// an explicit gate choice. Element-tied clusters stay active: detection is
	// an advisory starting point and never silently removes checks. Clusters
	// with no element-tied questions keep the bank's authored default.
	// The AT stage's brand-keyed clusters instead follow the audit's AT
	// matrix alone: the tool in the matrix defaults its cluster
	// on, a tool outside it defaults the cluster off, whatever the page
	// detections say — an explicit gate choice still always wins.
	function stageDefaultActiveIds(stage, session, guided) {
		const matrix = normaliseGuided(guided).atMatrix;
		return stage.clusters
			.filter(c => !c.always)
			.map(c => c.id)
			.filter(id => {
				if (stage.scanId === 'assistiveTech' && AT_CLUSTER_TOOLS[id]) return matrix.includes(AT_CLUSTER_TOOLS[id]);
				const cluster = stage.clusters.find(c => c.id === id);
				if (clusterElementTypeIds(cluster).length) return true;
				return (stage.defaultActive || []).includes(id);
			});
	}

	// The clusters currently shown for a stage, honouring scan gating — the
	// same rule as the Workbench's visibleScanClusters. `session` is optional
	// and read only to compute the auto-suggested default when the auditor
	// has not made an explicit gate choice for this scan; an explicit choice
	// in `guided.scanElements` always wins regardless of `session`.
	function visibleClusters(stage, guided, session) {
		const g = normaliseGuided(guided);
		if (!stage.scanId) return stage.clusters;
		const active = Array.isArray(g.scanElements[stage.scanId])
			? g.scanElements[stage.scanId]
			: stageDefaultActiveIds(stage, session, g);
		return stage.clusters.filter(c => c.always || active.includes(c.id));
	}

	// A sub-question surfaces only when its parent is answered at the parent's
	// failing value — the same rule the Workbench applies.
	function subQuestionVisible(parentId, guided) {
		const parent = questionIndex.get(parentId);
		if (!parent || !parent.config.subQuestion) return false;
		const g = normaliseGuided(guided);
		const parentAnswer = g.answers[parentId] && g.answers[parentId].answer;
		return !!parentAnswer && parentAnswer === parent.config.failOn;
	}

	// ---- Checks not tested, and combinations not tested ----

	function cleanText(value) {
		return String(value || '').replace(/\s+/g, ' ').trim();
	}

	function notTestedReason(record) {
		return cleanText(record && record.untestedReason);
	}

	// Whether an answer record counts as answered: any recorded answer except
	// the untested answer without its reason. Every progress count, the step
	// completion rule and the advance read this one rule.
	function answerComplete(record) {
		const answer = record && typeof record === 'object' ? record.answer : '';
		if (!answer) return false;
		return answer !== NOT_TESTED_ANSWER || !!notTestedReason(record);
	}

	function answerNeedsReason(record) {
		return !!(record && record.answer === NOT_TESTED_ANSWER && !notTestedReason(record));
	}

	// One key per browser and assistive-technology pair, case-blind, the same
	// key the Workbench merges on.
	function combinationKey(gap) {
		const browser = String(gap && gap.browser || '').trim().toLowerCase();
		const at = String(gap && gap.assistiveTech || '').trim().toLowerCase();
		return `${browser}|${at}`;
	}

	// Entries without a browser or a reason are dropped, and a repeated
	// combination keeps its last entry.
	function normaliseCombinationGaps(value) {
		const byKey = new Map();
		(Array.isArray(value) ? value : []).forEach(item => {
			if (!item || typeof item !== 'object') return;
			const gap = { browser: cleanText(item.browser), assistiveTech: cleanText(item.assistiveTech), reason: cleanText(item.reason) };
			if (!gap.browser || !gap.reason) return;
			byKey.delete(combinationKey(gap));
			byKey.set(combinationKey(gap), gap);
		});
		return Array.from(byKey.values());
	}

	// The phrase after "Not tested": "with NVDA and Firefox", or "in Firefox".
	function combinationPhrase(gap) {
		const browser = cleanText(gap && gap.browser);
		const at = cleanText(gap && gap.assistiveTech);
		return at ? `with ${at} and ${browser}` : `in ${browser}`;
	}

	// Browser-sensitive checks and screen-reader checks can record a
	// combination not tested; no other check offers it.
	function combinationEligible(questionId) {
		const entry = questionIndex.get(questionId);
		if (!entry) return false;
		if (entry.config.allowBrowserImpact === true || entry.config.needsBrowserConsistencyCheck === true) return true;
		return (bank.assistiveTechClusters || []).some(cluster => SCREEN_READER_CLUSTER_IDS.includes(cluster.id)
			&& (cluster.ids || []).includes(questionId));
	}

	// A gap only qualifies a Yes or No: a check not tested at all, or not
	// applicable, has no combination to single out.
	function combinationsApply(answer) {
		return !answer || answer === 'yes' || answer === 'no';
	}

	// The remembered reasons, keyed by question id, and limitations, keyed
	// by combinationKey. Anything malformed reads as empty.
	function normaliseNotTestedMemory(value) {
		const source = value && typeof value === 'object' ? value : {};
		const pick = field => {
			const out = {};
			const held = source[field] && typeof source[field] === 'object' ? source[field] : {};
			Object.keys(held).forEach(key => {
				const reason = cleanText(held[key]);
				if (reason) out[key] = reason;
			});
			return out;
		};
		return { checks: pick('checks'), combinations: pick('combinations') };
	}

	// Returns a new memory object with the reason stored, or the key removed
	// when the reason is blank.
	function rememberInMemory(memory, field, key, reason) {
		const next = normaliseNotTestedMemory(memory);
		const clean = cleanText(reason);
		if (clean) next[field][key] = clean;
		else delete next[field][key];
		return next;
	}

	/* Record, update or clear an answer. `patch` may carry:
	   - answer: 'yes' | 'no' | 'na' | 'untested' | '' ('' clears the whole entry)
	   - note: free text the Workbench imports as Additional notes. No Scanner
	     field edits it: it holds notes recorded before each check kept one
	     text field, and the wording an accepted AI draft replaced
	   - untestedReason: why the check could not be tested (kept only while
	     the answer is 'untested')
	   - untestedCombinations: [{ browser, assistiveTech, reason }] gaps for
	     one browser and assistive-technology pair
	   - reportText: report-ready criterion prose, stored independently
	   - pages: array of page URLs the failure affects (kept only while the
	     answer is the question's failing value)
	   - image: evidence screenshot data URL
	   - imageView: the sentence naming the page view the image was taken
	     under; kept only beside the image it describes, so an image that
	     changes without one takes it away
	   - detectionDisposition: structured N/A basis and detector state
	   Returns { ok: true } or { ok: false, error }. Mutates `guided`. */
	function applyAnswer(guided, questionId, patch) {
		const entry = questionIndex.get(questionId);
		if (!entry) return { ok: false, error: `Unknown question id: ${questionId}` };
		// Validate the incoming answer BEFORE normaliseGuided touches the
		// caller's object, so a rejected patch leaves `guided` unchanged — a
		// caller can rely on "not ok" meaning "nothing was written".
		if ('answer' in patch) {
			if (patch.answer !== '' && !VALID_ANSWERS.includes(patch.answer)) {
				return { ok: false, error: `Invalid answer value: ${patch.answer}` };
			}
			if (patch.answer === 'na' && entry.config.isNaAllowed === false) {
				return { ok: false, error: 'N/A is not an allowed answer for this question.' };
			}
		}
		const g = normaliseGuided(guided);
		if ('answer' in patch && patch.answer === '') {
			delete g.answers[questionId];
			return { ok: true };
		}
		const current = g.answers[questionId] || {};
		const next = Object.assign({}, current, {
			answer: 'answer' in patch ? patch.answer : (current.answer || ''),
			note: 'note' in patch ? String(patch.note || '') : (current.note || ''),
			pages: 'pages' in patch ? (patch.pages || []).map(String) : (current.pages || []),
			image: 'image' in patch ? String(patch.image || '') : (current.image || ''),
		});
		const patchedView = 'imageView' in patch ? String(patch.imageView || '').trim() : '';
		if (patchedView) next.imageView = patchedView;
		else if ('imageView' in patch || next.image !== (current.image || '')) delete next.imageView;
		if ('untestedReason' in patch) next.untestedReason = String(patch.untestedReason || '');
		if ('untestedCombinations' in patch) next.untestedCombinations = normaliseCombinationGaps(patch.untestedCombinations);
		if ('detectionDisposition' in patch) {
			next.detectionDisposition = patch.detectionDisposition
				? normaliseDetectionDisposition(patch.detectionDisposition, 'tester-selected')
				: null;
		}
		if ('reportText' in patch) {
			const previousText = String(current.reportText || '').trim();
			next.reportText = String(patch.reportText || '');
			next.reportTextProvenance = patch.reportTextProvenance
				? reportProse.normaliseProvenance(patch.reportTextProvenance, previousText ? 'edited' : 'tester')
				: reportProse.provenance(previousText ? 'edited' : 'tester');
		} else if (next.answer && (!String(current.reportText || '').trim()
			|| (current.reportTextProvenance && current.reportTextProvenance.source === 'generated'))) {
			next.reportText = reportProse.generatedText(questionId, next.answer, entry.config.failOn, next.note || next.narrative);
			next.reportTextProvenance = reportProse.provenance('generated');
		}
		// A reason only means something beside the untested answer; gaps are
		// recorded before the answer, so an entry holding only gaps is kept.
		if (next.answer !== NOT_TESTED_ANSWER) delete next.untestedReason;
		if (!Array.isArray(next.untestedCombinations) || !next.untestedCombinations.length) delete next.untestedCombinations;
		if (next.answer === '' && !next.note.trim() && !next.image && !String(next.reportText || '').trim() && !String(next.narrative || '').trim()
			&& !next.untestedCombinations) {
			delete g.answers[questionId];
			return { ok: true };
		}
		if (next.answer !== '' && !VALID_ANSWERS.includes(next.answer)) {
			return { ok: false, error: `Invalid answer value: ${next.answer}` };
		}
		if (next.answer === 'na' && entry.config.isNaAllowed === false) {
			return { ok: false, error: 'N/A is not an allowed answer for this question.' };
		}
		if (next.answer === 'na') {
			next.detectionDisposition = normaliseDetectionDisposition(next.detectionDisposition, 'tester-selected');
		} else {
			delete next.detectionDisposition;
		}
		// Page tags mean "affected pages" and only failures have them.
		if (next.answer !== entry.config.failOn) next.pages = [];
		g.answers[questionId] = next;
		return { ok: true };
	}

	// ---- The one text field per check: its report wording ----

	/* True when the check's report wording is the auditor's own record –
	   typed, edited, imported or drafted – rather than the wording the
	   curated template composed from the answer. */
	function wordingIsTyped(answer) {
		if (!answer || !String(answer.reportText || '').trim()) return false;
		const source = String((answer.reportTextProvenance || {}).source || '');
		return source !== 'generated';
	}

	/* The applyAnswer patch that writes `text` as the check's report wording,
	   or null when the wording would not change. Text written over the
	   template's wording records tester provenance; text written over the
	   auditor's own wording records an edit. An empty value hands the field
	   back to the template's wording for the recorded answer. */
	function wordingPatch(questionId, answer, text) {
		const entry = questionIndex.get(questionId);
		const current = answer || {};
		const value = String(text || '').trim();
		const typed = wordingIsTyped(current);
		if (!value) {
			if (!typed) return null;
			if (!entry || !VALID_ANSWERS.includes(current.answer)) return { reportText: '' };
			return {
				reportText: reportProse.generatedText(questionId, current.answer, entry.config.failOn, current.note || current.narrative),
				reportTextProvenance: reportProse.provenance('generated'),
			};
		}
		if (value === String(current.reportText || '').trim()) return null;
		return typed
			? { reportText: value }
			: { reportText: value, reportTextProvenance: reportProse.provenance('tester') };
	}

	/* An AI draft may replace any wording except an AI draft the auditor has
	   not yet edited. */
	function wordingDraftReplaceable(answer) {
		return !(wordingIsTyped(answer) && reportProse.isUnreviewedAi(answer.reportTextProvenance));
	}

	/* What the AI draft sends as `auditorNote`: the wording the auditor
	   typed, or, while the field still holds the template's wording, a note
	   recorded before the fold. */
	function draftAuditorNote(answer) {
		if (wordingIsTyped(answer)) return String(answer.reportText).trim();
		return String((answer && answer.note) || '').trim();
	}

	/* Accept an AI draft as the check's report wording, stamped with 'ai'
	   provenance and the run's stamp. Wording the auditor typed is kept in
	   the answer's `note`, which the Workbench imports as Additional notes,
	   beside any note already held there; template wording is not kept.
	   Refuses an unanswered check and an unedited AI draft, re-read at the
	   moment of the write. Returns { ok, kept } or { ok: false, reason }.
	   Mutates `guided`. */
	function applyWordingDraft(guided, questionId, description, stamp) {
		const g = normaliseGuided(guided);
		const current = g.answers[questionId];
		if (!current || !current.answer) return { ok: false, reason: 'unanswered' };
		if (!wordingDraftReplaceable(current)) return { ok: false, reason: 'occupied' };
		const patch = {
			reportText: String(description || ''),
			reportTextProvenance: reportProse.provenance('ai', '', { ai: stamp }),
		};
		const replaced = wordingIsTyped(current) ? String(current.reportText).trim() : '';
		if (replaced) {
			const held = String(current.note || '').trim();
			const paragraphs = held ? held.split(/\n{2,}/).map(part => part.trim()) : [];
			if (!paragraphs.includes(replaced)) patch.note = held ? `${held}\n\n${replaced}` : replaced;
		}
		const result = applyAnswer(g, questionId, patch);
		if (!result.ok) return result;
		return { ok: true, kept: !!replaced };
	}

	// ---- Progress ----

	// `session` is optional, passed through to visibleClusters so progress
	// counts reflect the same auto-suggested gate defaults the step cards show.
	function stageProgress(stage, guided, session) {
		const g = normaliseGuided(guided);
		let answered = 0;
		let total = 0;
		visibleClusters(stage, g, session).forEach(cluster => {
			cluster.questionIds.forEach(id => {
				total += 1;
				if (answerComplete(g.answers[id])) answered += 1;
				const q = questionIndex.get(id);
				if (q && q.config.subQuestion && subQuestionVisible(id, g)) {
					total += 1;
					const subId = q.config.subQuestion.id;
					if (answerComplete(g.answers[subId])) answered += 1;
				}
			});
		});
		return { answered, total };
	}

	function answeredCount(guided) {
		const g = normaliseGuided(guided);
		return Object.keys(g.answers).filter(id => answerComplete(g.answers[id])).length;
	}

	// Untested answers, and those still waiting for the
	// reason, over every answered question including follow-ups.
	function notTestedCounts(guided) {
		const g = normaliseGuided(guided);
		let untested = 0;
		let needsReason = 0;
		Object.keys(g.answers).forEach(id => {
			const record = g.answers[id];
			if (!record || record.answer !== NOT_TESTED_ANSWER || !questionIndex.has(id)) return;
			untested += 1;
			if (answerNeedsReason(record)) needsReason += 1;
		});
		return { untested, needsReason };
	}

	// ---- Export payload ----

	/* The checklistAnswers payload for the export envelope: bank-ordered,
	   answered entries only, page URLs still raw (buildScannerExport maps them
	   to exported sample-page ids exactly as it does for findings). */
	function buildChecklistAnswers(guided) {
		const g = normaliseGuided(guided);
		const out = [];
		questionOrder.forEach(id => {
			const a = g.answers[id];
			if (!a || !VALID_ANSWERS.includes(a.answer)) return;
			const item = { question: id, answer: a.answer };
			if (String(a.note || '').trim()) item.note = a.note.trim();
			if (String(a.narrative || '').trim()) item.narrative = a.narrative.trim();
			if (String(a.reportText || '').trim()) {
				item.reportText = a.reportText.trim();
				item.reportTextProvenance = reportProse.normaliseProvenance(a.reportTextProvenance, 'imported');
			}
			if (Array.isArray(a.pages) && a.pages.length) item.pages = a.pages.slice();
			if (a.image) {
				item.image = a.image;
				if (String(a.imageView || '').trim()) item.imageView = String(a.imageView).trim();
			}
			if (a.answer === 'na') item.detectionDisposition = Object.assign({}, a.detectionDisposition);
			if (a.answer === NOT_TESTED_ANSWER) item.untestedReason = notTestedReason(a);
			const gaps = combinationsApply(a.answer) ? normaliseCombinationGaps(a.untestedCombinations) : [];
			if (gaps.length) item.untestedCombinations = gaps;
			out.push(item);
		});
		return out;
	}

	// ---- Interactive-walkthrough plan ----

	/* buildGuidedPlan(session) → ordered step list:
	   three lead steps (setup, sample, scan-sample) followed by one
	   { kind: 'check', questionId, stageId, stageLabel, clusterLabel } step
	   per currently-visible question, walked in guidedStageList()/
	   visibleClusters() order. Sub-questions are never separate steps — they
	   stay revealed inside their parent's card, via subQuestionVisible. Cheap to rebuild on every render: it is a pure
	   function of the bank, `session.guided` (gating/answers) and
	   `session.pages` (element detection used by visibleClusters' auto-gate
	   default) — nothing here is cached. */
	function buildGuidedPlan(session) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		const steps = [
			{ kind: 'setup' },
		];
		// Satisfied lead steps are omitted entirely: a step whose only
		// content is "this is done –
		// press Next" is not a step. The sample step goes once a sample plan
		// exists (it is built and changed in the Scanning view either way),
		// and the scan-sample step goes once every sample page is scanned in
		// this browser. The plan is a pure function of the session, so either
		// step returns the moment its state regresses (a page added to the
		// plan, a new unscanned page).
		const hasSamplePlan = hasSample(s);
		if (!hasSamplePlan) steps.push({ kind: 'sample' });
		if (!hasSamplePlan || !sampleFullyScanned(s)) steps.push({ kind: 'scan-sample' });
		guidedStageList().forEach(stage => {
			// A stage with a stream opens with its brief and closes with
			// its review-and-log step, wrapping the stage's checks.
			const stream = stageStream(stage.id);
			if (stream) steps.push({ kind: 'stage-brief', stageId: stage.id, stageLabel: stage.label });
			visibleClusters(stage, g, s).forEach(cluster => {
				cluster.questionIds.forEach(questionId => {
					steps.push({
						kind: 'check',
						questionId,
						stageId: stage.id,
						stageLabel: stage.label,
						clusterLabel: cluster.label,
					});
				});
			});
			if (stream) steps.push({ kind: 'stage-review', stageId: stage.id, stageLabel: stage.label });
		});
		steps.forEach(step => { step.type = stepType(step); });
		return steps;
	}

	// ---- Check taxonomy ----
	// Every check is labelled automated / assisted / manual in the bank; the
	// label sets honest expectations and drives the step's presentation. The
	// bank authors `taxonomy` only where it is not 'manual' — resolve through
	// here, never by reading the field directly.

	const CHECK_TAXONOMIES = ['automated', 'assisted', 'manual'];

	function checkTaxonomy(questionId) {
		const entry = questionIndex.get(questionId);
		if (!entry) return 'manual';
		const authored = entry.config.taxonomy;
		return CHECK_TAXONOMIES.includes(authored) ? authored : 'manual';
	}

	// ---- Stage streams ----
	// A stage with a stream entry follows the Brief → Arm → Do → Review-and-log
	// pattern: the plan gains a brief step (milestone) before the stage's first
	// check and a review step after its last, and the panel renders both from
	// this config plus the mapped helper's recorded evidence. The keyboard
	// stage is the reference implementation; the remaining stages are added by
	// adding entries here and an evidence renderer in the panel — the review
	// surface itself is shared. Copy is imperative and short, with the
	// consequence stated before anything moves; how to operate each stage is
	// the tutorial's.
	const STAGE_STREAMS = {
		keyboard: {
			stageId: 'keyboard',
			helperId: 'tabStops',
			brief: {
				instruction: 'Test that the whole page works with the keyboard alone.',
				detail: 'Tab from the top and check focus order, visibility and traps.',
				why: 'Keyboard-only users – including screen reader, switch and many motor-impaired users – cannot operate anything the keyboard cannot reach. Focus order, a visible indicator and no traps are the foundations (WCAG 2.1.1, 2.4.3, 2.4.7).',
				startLabel: 'Start recording tab stops',
				recommendationTypes: ['forms', 'search', 'tooltips', 'carousels', 'animation', 'custom'],
			},
			review: {
				emptyNote: 'No tab stops recorded yet – record them with the tab-stop tool above.',
			},
		},
		// ---- Recorder-backed streams. helperId names the stage's mapped helper
		// where one exists, which the brief arms only if it is a read-only
		// collect: the structure review arms, while the tab-stop recorder and
		// text spacing wait for an explicit start. logHelperId names the
		// helper whose presets the review's Log-a-failure row offers
		// (defaults to helperId in the panel).
		forms: {
			stageId: 'forms',
			helperId: null,
			logHelperId: null,
			brief: {
				instruction: 'Test form submission, validation and error messages.',
				detail: 'Submit each form empty and with invalid data to trigger real errors.',
				why: 'Errors that are not identified, located and explained lock out users who cannot see the whole page at once (WCAG 3.3.1, 3.3.2, 3.3.3). Pop-up errors and low-contrast messages fail users of magnification and screen readers.',
				recommendationTypes: ['forms', 'search'],
			},
			review: {
				emptyNote: 'No forms detected yet – scan the sample pages, or answer from your own testing.',
				// Shown in place of the empty note once every sample page is
				// scanned, with no way to the scan.
				scannedNote: 'No forms detected on the scanned pages – answer from your own testing.',
			},
		},
		reflow: {
			stageId: 'reflow',
			helperId: 'textSpacing',
			brief: {
				instruction: 'Change the desktop display and re-check the sample.',
				detail: 'Test 400% zoom, custom fonts and colours, and screen magnification one change at a time.',
				why: 'Users with low vision rely on zoom, reflow and their own colour and font choices (WCAG 1.4.4, 1.4.10, 1.4.12). Content that clips, overlaps or disappears under these settings is lost to them.',
				openInWindow: true,
				openInWindowNote: 'Zoom with the Scanner in its own window. Opening it closes this side panel.',
				recommendationTypes: ['tables', 'forms', 'carousels', 'custom'],
			},
			review: {
				emptyNote: 'Text spacing not tested yet – run it from the browser customisation check, or answer from your own testing.',
			},
		},
		at: {
			stageId: 'at',
			helperId: 'structure',
			brief: {
				instruction: 'Test with the screen reader across the sample, then the voice-control and reading-support tools where they are in scope.',
				detail: 'Compare what the assistive technology announces against the expected preview.',
				why: 'Screen reader and voice users experience the page only through its semantics – structure, names, roles and states (WCAG 1.3.1, 4.1.2, 2.5.3). What the assistive technology cannot reach, its users cannot use.',
				recommendationTypes: ['icons', 'forms', 'search', 'tables', 'tooltips', 'custom'],
			},
			review: {
				emptyNote: 'No structure collected yet – collect it below before AT-safe mode goes on.',
			},
		},
		content: {
			stageId: 'content',
			helperId: null,
			logHelperId: 'consistency',
			brief: {
				instruction: 'Assess the documents and media you logged, then the site-wide items.',
				detail: 'Check logged documents and media, then compare navigation, naming and help across pages.',
				why: 'Cross-page criteria cannot be judged on one page: navigation, identification and help must be consistent across the site (WCAG 3.2.3, 3.2.4, 3.2.6), and documents and media carry their own access requirements.',
				recommendationTypes: ['documents', 'video', 'audio'],
			},
			review: {
				emptyNote: 'Scan at least two sample pages to compare them.',
				// Shown in place of the empty note while scanning the sample
				// cannot give two pages to compare, with the way to add pages.
				smallSampleNote: 'The sample has fewer than two pages to compare – add pages to it, or answer from your own testing.',
			},
		},
	};

	function stageStream(stageId) {
		return STAGE_STREAMS[stageId] || null;
	}

	// The parent question ids a stage currently shows (its visible clusters) —
	// the checks a stage review step answers. Sub-questions stay inside their
	// parent's card, revealed by a failing parent answer as everywhere else.
	function stageQuestionIds(stageId, guided, session) {
		const stage = guidedStageList().find(s => s.id === stageId);
		if (!stage) return [];
		return visibleClusters(stage, normaliseGuided(guided), session).flatMap(c => c.questionIds);
	}

	// ---- Step types ----
	// Every plan step has a behaviour class, and each surface only offers
	// what the step can actually take:
	// - 'milestone' — panel-first work (setup, sample building, scanning the
	//   sample, authoring capabilities; sweep reviews are milestones too but
	//   are panel UI, not plan steps). The on-page card never offers
	//   pass/fail, and the global answer commands are politely inert.
	// - 'check' — a yes/no/N-A question, answerable from the card, the panel
	//   or a global shortcut.
	// - 'review' — triage of recorded evidence into findings and answers, in
	//   the panel. Reserved here; the first review step is built by the
	//   keyboard reference stream.
	const STEP_TYPES = {
		'setup': 'milestone',
		'sample': 'milestone',
		'scan-sample': 'milestone',
		'check': 'check',
		'review': 'review',
		// Stage streams: the brief is panel-first work; the review step
		// triages recorded evidence in the panel.
		'stage-brief': 'milestone',
		'stage-review': 'review',
	};

	function stepType(step) {
		if (!step) return '';
		return STEP_TYPES[step.kind] || 'milestone';
	}

	/* True when the session's sample plan holds at least one page. The
	   walkthrough's lead steps and the panel's opening view both read this one
	   test, so "a sample" means the same thing in both places. */
	function hasSample(session) {
		const s = session || {};
		return Array.isArray(s.samplePlan) && s.samplePlan.length > 0;
	}

	/* A sample or an open finding form takes the panel to the walkthrough. */
	function openingPanelView(session) {
		return session?.problemDraft || hasSample(session) ? 'guided' : 'scanning';
	}

	/* True when the session has a sample plan and every planned page has been
	   scanned in this browser. Resolved through the sample-plan module's own
	   coverage logic (loaded alongside this file in the panel and the worker)
	   so URL matching can never drift; false when that module is absent. */
	function sampleFullyScanned(session) {
		const s = session || {};
		const plan = Array.isArray(s.samplePlan) ? s.samplePlan : [];
		if (!plan.length) return false;
		if (!samplePlan || !samplePlan.computeCoverage) return false;
		const coverage = samplePlan.computeCoverage(plan, s.pages || {});
		return coverage.scannedCount >= coverage.totalCount;
	}

	/* True when scanning the sample can give the consistency analysis two
	   pages to compare: every sample page counts, scanned or not, and so
	   does any other scanned page that already holds a consistency
	   snapshot. Resolved through the same coverage logic; true when that
	   module is absent, which keeps the way to the scan. */
	function sampleCanCompare(session) {
		const s = session || {};
		if (!samplePlan || !samplePlan.computeCoverage) return true;
		const coverage = samplePlan.computeCoverage(Array.isArray(s.samplePlan) ? s.samplePlan : [], s.pages || {});
		const others = coverage.extras.filter(page => !!(page && page.consistency && typeof page.consistency === 'object')).length;
		return coverage.totalCount + others >= 2;
	}

	// The one line of "what happens next" the card shows on a milestone step.
	// Copy rules: imperative, location before action,
	// under 25 words. A satisfied sample/scan-sample step never reaches here
	// — buildGuidedPlan omits it — so the lines
	// only ever prompt.
	function milestoneCardLine(step, guided, session) {
		if (!step) return '';
		const lines = {
			'setup': 'In the panel, confirm the project setup – use Open panel above.',
			'sample': 'In the panel, build the sample page list – use Open panel above.',
			'scan-sample': 'In the panel, scan the sample pages – use Open panel above.',
		};
		if (step.kind === 'stage-brief') {
			return `In the panel, read the ${step.stageLabel || 'stage'} stage brief and get set up – use Open panel above.`;
		}
		return lines[step.kind] || 'In the panel, work through this step – use Open panel above.';
	}

	// The polite refusal a global answer command or the card gives on a
	// non-check step: the step is inert to answers, and says so.
	function stepInertMessage(step) {
		const label = planStepLabel(step);
		if (stepType(step) === 'review') {
			return `${label} is reviewed in the panel – use Open panel above to triage the recorded evidence.`;
		}
		if (label) {
			return `${label} is panel work – use Open panel above to continue. Answer commands work on check steps.`;
		}
		return 'The current guided step is not a check – move to a check in the walkthrough first.';
	}

	/* Sweep interplay: a check step whose STAGE has an
	   active page sweep is panel-first. The sweep's per-(check × page) ticks
	   are Scanner-internal working state; the real per-question answers are
	   written only when the auditor confirms the sweep review
	   (applySweepProposals). While the sweep runs, the on-page card and the
	   global answer/evidence commands must not write an answer behind the
	   sweep's back — so treat the step as inert. Only check steps carry a
	   stageId, so a non-check step is never sweep-active. */
	function stepSweepActive(step, guided) {
		if (!step || stepType(step) !== 'check') return false;
		return !!sweepState(normaliseGuided(guided), step.stageId);
	}

	// The polite refusal the card and the global commands give while a check's
	// stage is being swept page by page:
	// name the sweep, point at the panel, and say when answers are written.
	function sweepInertMessage(step) {
		const stageLabel = step && step.stageLabel ? String(step.stageLabel) : '';
		const where = stageLabel
			? `A page sweep is running for the ${stageLabel} stage`
			: 'A page sweep is running for this stage';
		return `${where}. Answers are written when you confirm the sweep review.`;
	}

	/* The consistency analysis's flags show in two places. Its page-title
	   flags (2.4.2) show on the page-title check once two pages are scanned,
	   and the Docs & site review shows the rest (3.2.3, 3.2.4 and 3.2.6).
	   Each entry keeps the flag's index in the whole analysis, which is how
	   Log a finding and the AI reading name a flag. */
	const CONSISTENCY_TITLE_CRITERION = '2.4.2';
	const CONSISTENCY_TITLE_QUESTION_ID = 'q-p1-page-title';

	function consistencyFlagEntries(analysis, titles) {
		return ((analysis && analysis.flags) || [])
			.map((flag, index) => ({ flag, index }))
			.filter(entry => (String((entry.flag && entry.flag.wcag) || '') === CONSISTENCY_TITLE_CRITERION) === titles);
	}

	function consistencyTitleFlags(analysis) {
		return consistencyFlagEntries(analysis, true);
	}

	function consistencyReviewFlags(analysis) {
		return consistencyFlagEntries(analysis, false);
	}

	/* Review-lite: whether a stage's review step currently
	   has recorded evidence to triage, computed from the SAME data the panel
	   review renders so the card's "nothing to review" can never lie:
	   - forms: pages where forms or free-text boxes were detected;
	   - content: the cross-sample consistency analysis — the flags the
	     review shows, since a clean analysis leaves nothing to triage or log
	     and the page-title flags show on the page-title check;
	   - reflow: a scanned page carrying the automated 320 px reflow scan's
	     state entry (the fixed label) — that evidence lives in the session,
	     so the card can see it;
	   - at: structure evidence lives in panel memory, which cannot exist
	     while the card is showing (the card only appears with no panel
	     connected) — never evidence here;
	   - keyboard: null — the recorder's stops live in the page and must be
	     queried live (the worker does that part).
	   Unknown stages report unknown-with-evidence so callers keep pointing
	   at the panel rather than guessing. */
	function stageReviewEvidence(stageId, session) {
		const s = session || {};
		const pages = s.pages && typeof s.pages === 'object' ? s.pages : {};
		if (stageId === 'keyboard') return null;
		if (stageId === 'forms') {
			const has = Object.keys(pages).some(key => {
				const types = Array.isArray((pages[key] || {}).elementTypes) ? pages[key].elementTypes : [];
				return types.includes('forms') || types.includes('search');
			});
			return { known: true, hasEvidence: has };
		}
		if (stageId === 'content') {
			if (typeof ScannerConsistency === 'undefined' || !ScannerConsistency.analyseConsistency) {
				return { known: false, hasEvidence: true };
			}
			const analysis = ScannerConsistency.analyseConsistency(pages);
			return { known: true, hasEvidence: analysis.pageCount >= 2 && consistencyReviewFlags(analysis).length > 0 };
		}
		if (stageId === 'reflow') {
			// The fixed state labels the automated 320 px and 200% text scans
			// stamp – ScannerReflowScan.REFLOW_LABEL and
			// ScannerTextResize.TEXT_RESIZE_LABEL are the source of truth; the
			// literals are used because guided.js's UMD takes only the
			// question bank as a dependency.
			const has = Object.keys(pages).some(key => {
				const states = Array.isArray((pages[key] || {}).states) ? pages[key].states : [];
				return states.some(state => state && (state.label === '320 px reflow view' || state.label === '200% text view'));
			});
			return { known: true, hasEvidence: has };
		}
		if (stageId === 'at') return { known: true, hasEvidence: false };
		return { known: false, hasEvidence: true };
	}

	// ---- Frictionless walkthrough ----
	// One shared answer path for every guided surface: the side panel, the
	// worker's global keyboard commands and (later) the on-page card all call
	// these against the one stored guided state — panel, commands and card are
	// views over `session.guided`, synchronised only via storage change
	// events, never a second state machine.

	const LEAD_STEP_LABELS = {
		'setup': 'Project setup',
		'sample': 'Sample pages',
		'scan-sample': 'Scan the sample',
	};

	function planStepLabel(step) {
		if (!step) return '';
		if (step.kind === 'check') {
			const entry = questionIndex.get(step.questionId);
			return entry ? entry.config.text : step.questionId;
		}
		if (step.kind === 'stage-brief') return `${step.stageLabel || 'Stage'} stage brief`;
		if (step.kind === 'stage-review') return `${step.stageLabel || 'Stage'} stage review and log`;
		return LEAD_STEP_LABELS[step.kind] || step.kind;
	}

	/* Where a step sits, in the counts the auditor can picture: a check by
	   its stage's name and its place among that stage's checks, any other
	   stage step by the stage among the stages. A count across the whole plan
	   runs to dozens of steps and says nothing about how far the current
	   stage has to go. The lead steps before the first stage count among
	   themselves. The panel's status region and the on-page card both read
	   this, so the two surfaces never count differently, and the card reads
	   the check's place from the trailing "n of m". */
	function stepPositionText(plan, idx) {
		const steps = Array.isArray(plan) ? plan : [];
		const step = steps[idx];
		if (!step) return '';
		if (!step.stageId) {
			const leads = steps.filter(s => s && !s.stageId);
			return `Getting started ${leads.indexOf(step) + 1} of ${leads.length}`;
		}
		const stageIds = [];
		steps.forEach(s => { if (s && s.stageId && !stageIds.includes(s.stageId)) stageIds.push(s.stageId); });
		if (step.kind !== 'check') return `Stage ${stageIds.indexOf(step.stageId) + 1} of ${stageIds.length}`;
		const checks = steps.filter(s => s && s.kind === 'check' && s.stageId === step.stageId);
		return ScannerContent.text('guided.position.check', {
			stage: step.stageLabel || step.stageId,
			current: checks.indexOf(step) + 1,
			total: checks.length,
		});
	}

	function clampPlanIndex(index, plan) {
		return Math.min(Math.max(Number.isInteger(index) ? index : 0, 0), Math.max(0, plan.length - 1));
	}

	/* The one place the walkthrough's position moves. The element walker's
	   cursor belongs to the step it was set on and to the page as it was
	   then, so leaving a step drops it: coming back to a check starts "Show
	   next element" at the first detected instance again rather than
	   somewhere in the middle of a list the auditor cannot see.
	   Mutates guided; returns the index it settled on. */
	function setPlanIndex(guided, index) {
		const g = normaliseGuided(guided);
		const next = Number.isInteger(index) && index >= 0 ? index : 0;
		if (g.planIndex !== next) g.elementCursor = null;
		g.planIndex = next;
		return g.planIndex;
	}

	/* A page load replaces every element the cursor was counting, so the
	   walker starts again from the first instance. Returns whether anything
	   was cleared, so callers only write the session when it changed. */
	function clearElementCursor(guided) {
		const g = normaliseGuided(guided);
		if (!g.elementCursor) return false;
		g.elementCursor = null;
		return true;
	}

	// A check step is complete when its question is answered and any revealed
	// sub-question is answered too.
	function checkStepComplete(step, guided) {
		const g = normaliseGuided(guided);
		const entry = questionIndex.get(step.questionId);
		if (!entry) return true;
		if (!answerComplete(g.answers[step.questionId])) return false;
		if (entry.config.subQuestion && subQuestionVisible(step.questionId, g)) {
			const subId = entry.config.subQuestion.id;
			if (!answerComplete(g.answers[subId])) return false;
		}
		return true;
	}

	/* The plan index of the next incomplete check step after `fromIndex`
	   (defaulting to the current planIndex), wrapping past the end so late
	   answers still find earlier gaps. Returns -1 when every check is
	   complete. */
	function nextUnansweredCheckIndex(session, fromIndex) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		const plan = buildGuidedPlan(s);
		const start = Number.isInteger(fromIndex) ? fromIndex : clampPlanIndex(g.planIndex, plan);
		for (let offset = 1; offset <= plan.length; offset++) {
			const i = (start + offset) % plan.length;
			if (plan[i].kind === 'check' && !checkStepComplete(plan[i], g)) return i;
		}
		return -1;
	}

	/* Where Next check goes from `fromIndex` (defaulting to the current
	   planIndex): the first later step that is not a check or is a check
	   still incomplete, so answered checks are stepped over and stage briefs
	   and reviews are not. With nothing like that ahead, it wraps round to
	   the first incomplete check before `fromIndex`. Returns -1 when there is
	   nowhere to go. The backward button moves one plan step at a time. */
	function nextForwardIndex(session, fromIndex) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		const plan = buildGuidedPlan(s);
		const start = Number.isInteger(fromIndex) ? fromIndex : clampPlanIndex(g.planIndex, plan);
		for (let i = start + 1; i < plan.length; i++) {
			if (plan[i].kind !== 'check' || !checkStepComplete(plan[i], g)) return i;
		}
		const wrapped = nextUnansweredCheckIndex(s, start);
		return wrapped === start ? -1 : wrapped;
	}

	/* Answer a question through the walkthrough: applies the answer, records
	   the one-action undo (`guided.lastAction`), and — when opts.advance is
	   true — moves planIndex to the next unanswered check, provided the
	   question belongs to the current step, the step is now complete, and the
	   answer is not the question's failing value. Failing answers deliberately
	   stay put so affected pages, report wording and evidence can be added at
	   the point of testing; the auditor moves on explicitly (Enter / next-unanswered).
	   Mutates session.guided. */
	function answerQuestion(session, questionId, value, opts) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const entry = questionIndex.get(questionId);
		if (!entry) return { ok: false, error: `Unknown question id: ${questionId}` };
		const existing = g.answers[questionId];
		const previous = existing ? {
			answer: existing.answer || '',
			note: existing.note || '',
			pages: (existing.pages || []).slice(),
			image: existing.image || '',
			detectionDisposition: existing.detectionDisposition ? Object.assign({}, existing.detectionDisposition) : null,
			untestedReason: existing.untestedReason || '',
			untestedCombinations: normaliseCombinationGaps(existing.untestedCombinations),
			reportText: String(existing.reportText || ''),
			reportTextProvenance: existing.reportTextProvenance ? Object.assign({}, existing.reportTextProvenance) : null,
		} : null;
		if (previous && existing.imageView) previous.imageView = existing.imageView;
		const previousPlanIndex = g.planIndex;
		const answerPatch = { answer: value };
		if (value === 'na') {
			answerPatch.detectionDisposition = detectionDisposition(questionId, s, opts && opts.detectionBasis);
		}
		const result = applyAnswer(g, questionId, answerPatch);
		if (!result.ok) return result;
		g.lastAction = { kind: 'answer', questionId, previous, previousPlanIndex, at: Date.now() };
		const out = {
			ok: true,
			questionId,
			answer: value,
			failing: value === entry.config.failOn,
			// An untested answer stays on the check until its reason is saved.
			needsReason: answerNeedsReason(g.answers[questionId]),
			subQuestionRevealed: false,
			advanced: false,
			advancedTo: -1,
			nextLabel: '',
		};
		if (!entry.parentId && entry.config.subQuestion && subQuestionVisible(questionId, g)) {
			const subId = entry.config.subQuestion.id;
			if (!(g.answers[subId] && g.answers[subId].answer)) out.subQuestionRevealed = true;
		}
		if (opts && opts.advance && !out.failing && !out.needsReason && !out.subQuestionRevealed) {
			const plan = buildGuidedPlan(s);
			const idx = clampPlanIndex(g.planIndex, plan);
			const step = plan[idx];
			const parentId = step && step.kind === 'check' ? step.questionId : null;
			const parentEntry = parentId ? questionIndex.get(parentId) : null;
			const belongsToStep = !!parentEntry && (parentId === questionId
				|| (parentEntry.config.subQuestion && parentEntry.config.subQuestion.id === questionId));
			if (belongsToStep && checkStepComplete(step, g)) {
				const next = nextUnansweredCheckIndex(s, idx);
				if (next !== -1 && next !== idx) {
					// A stage-review step between here and the next unanswered
					// check is the stream's review-and-log beat — land
					// there rather than skipping past it. The explicit
					// next-unanswered command keeps its literal meaning.
					let target = next;
					const span = next > idx ? next - idx : plan.length - idx + next;
					for (let offset = 1; offset < span; offset++) {
						const i = (idx + offset) % plan.length;
						if (plan[i].kind === 'stage-review') { target = i; break; }
					}
					setPlanIndex(g, target);
					out.advanced = true;
					out.advancedTo = target;
					out.nextLabel = planStepLabel(plan[target]);
				}
			}
		}
		return out;
	}

	/* Answer the current plan step by verb ('pass'/'fail') or literal value.
	   The target question is the step's own check until it is answered, then a
	   revealed, unanswered sub-question — so pressing the global fail command
	   twice answers the parent and then its follow-up. */
	/* The tester-confirmed quick N/A, on every surface: answers N/A through
	   answerQuestion (so the one-action undo and opts.advance behave as any
	   answer does) with the detector-absence basis, then writes the
	   suggestion's sentence as the check's wording unless the check holds
	   wording of the auditor's own. Refused, writing nothing, where the
	   detector does not establish absence. Mutates session.guided. */
	function quickNa(session, questionId, opts) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const suggestion = naSuggestion(questionId, s, g.contentAuthoring);
		if (!suggestion) return { ok: false, unavailable: true, error: ScannerContent.text('guided.na.unavailable') };
		const result = answerQuestion(s, questionId, 'na', { advance: !!(opts && opts.advance), detectionBasis: 'detector-absence-confirmed' });
		if (!result.ok) return result;
		const wording = quickNaWording(g.answers[questionId], suggestion);
		if (wording) applyAnswer(g, questionId, wording);
		return Object.assign(result, { wordingWritten: !!wording });
	}

	function answerCurrentStep(session, verbOrValue, opts) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const plan = buildGuidedPlan(s);
		const idx = clampPlanIndex(g.planIndex, plan);
		const step = plan[idx];
		if (!step || stepType(step) !== 'check') {
			return { ok: false, error: stepInertMessage(step) };
		}
		if (stepSweepActive(step, g)) {
			return { ok: false, error: sweepInertMessage(step) };
		}
		let questionId = step.questionId;
		const parentEntry = questionIndex.get(questionId);
		const parentAnswered = !!(g.answers[questionId] && g.answers[questionId].answer);
		if (parentAnswered && parentEntry.config.subQuestion && subQuestionVisible(questionId, g)) {
			const subId = parentEntry.config.subQuestion.id;
			if (!(g.answers[subId] && g.answers[subId].answer)) questionId = subId;
		}
		const entry = questionIndex.get(questionId);
		let value = verbOrValue;
		if (verbOrValue === 'pass') value = entry.config.failOn === 'yes' ? 'no' : 'yes';
		else if (verbOrValue === 'fail') value = entry.config.failOn;
		const result = answerQuestion(s, questionId, value, opts);
		if (result.ok) {
			result.questionText = entry.config.text;
			result.stepNumber = (result.advanced ? result.advancedTo : idx) + 1;
			result.stepCount = plan.length;
		}
		return result;
	}

	/* Save report wording onto the current check step and advance to the
	   next unanswered check, mirroring answer-and-advance (saving wording on
	   the card moves on to the next check). The wording is written through
	   wordingPatch, so typing over the template's wording records tester
	   provenance; the answer value is left untouched. Advancing respects the
	   same guards answerQuestion's advance respects: it moves only when the
	   current check is already complete and there is an unanswered check to
	   move to, and it lands on an intervening stage-review beat rather than
	   skipping past it. Saved wording satisfies the failing-detail soft gate,
	   which reads the live wording. Mutates session.guided. Editing the
	   panel's report wording does not use this path, so it never advances. */
	function saveWordingToCurrentStep(session, text) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const plan = buildGuidedPlan(s);
		const idx = clampPlanIndex(g.planIndex, plan);
		const step = plan[idx];
		if (!step || stepType(step) !== 'check') {
			return { ok: false, error: stepInertMessage(step) };
		}
		if (stepSweepActive(step, g)) {
			return { ok: false, error: sweepInertMessage(step) };
		}
		const questionId = step.questionId;
		const patch = wordingPatch(questionId, g.answers[questionId], text);
		if (patch) {
			const result = applyAnswer(g, questionId, patch);
			if (!result.ok) return result;
		}
		const entry = questionIndex.get(questionId);
		const out = {
			ok: true,
			questionId,
			questionText: entry ? entry.config.text : questionId,
			advanced: false,
			advancedTo: -1,
			nextLabel: '',
		};
		advanceCompletedStep(s, g, plan, idx, out);
		return out;
	}

	// Move on from a completed check step to the next unanswered check,
	// landing on an intervening stage-review beat exactly as answerQuestion's
	// advance does. Writes the move onto `out`.
	function advanceCompletedStep(s, g, plan, idx, out) {
		const step = plan[idx];
		if (!step || !checkStepComplete(step, g)) return;
		const next = nextUnansweredCheckIndex(s, idx);
		if (next === -1 || next === idx) return;
		let target = next;
		const span = next > idx ? next - idx : plan.length - idx + next;
		for (let offset = 1; offset < span; offset++) {
			const i = (idx + offset) % plan.length;
			if (plan[i].kind === 'stage-review') { target = i; break; }
		}
		setPlanIndex(g, target);
		out.advanced = true;
		out.advancedTo = target;
		out.nextLabel = planStepLabel(plan[target]);
	}

	// The question on the current check step answered untested: the
	// check itself, or its revealed follow-up. Null when neither is.
	function notTestedTarget(step, g) {
		if (!step || step.kind !== 'check') return null;
		const parent = questionIndex.get(step.questionId);
		if (!parent) return null;
		const parentAnswer = g.answers[step.questionId];
		if (parentAnswer && parentAnswer.answer === NOT_TESTED_ANSWER) return step.questionId;
		if (parent.config.subQuestion && subQuestionVisible(step.questionId, g)) {
			const subId = parent.config.subQuestion.id;
			if (g.answers[subId] && g.answers[subId].answer === NOT_TESTED_ANSWER) return subId;
		}
		return null;
	}

	/* Save the reason a check could not be tested onto the current step, and
	   move on when the step is then complete, as saving a card note does. The
	   reason is required: a blank one is refused and nothing is written.
	   Mutates session.guided. */
	function saveUntestedReasonToCurrentStep(session, reason) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const plan = buildGuidedPlan(s);
		const idx = clampPlanIndex(g.planIndex, plan);
		const step = plan[idx];
		if (!step || stepType(step) !== 'check') {
			return { ok: false, error: stepInertMessage(step) };
		}
		if (stepSweepActive(step, g)) {
			return { ok: false, error: sweepInertMessage(step) };
		}
		const questionId = notTestedTarget(step, g);
		if (!questionId) return { ok: false, error: ScannerContent.text('guided.untested.answerFirst') };
		const clean = cleanText(reason);
		if (!clean) return { ok: false, error: ScannerContent.text('guided.untested.reasonError') };
		const result = applyAnswer(g, questionId, { untestedReason: clean });
		if (!result.ok) return result;
		const entry = questionIndex.get(questionId);
		const out = {
			ok: true,
			questionId,
			reason: clean,
			questionText: entry ? entry.config.text : questionId,
			advanced: false,
			advancedTo: -1,
			nextLabel: '',
		};
		advanceCompletedStep(s, g, plan, idx, out);
		return out;
	}

	/* Record one browser and assistive-technology combination that could not
	   be tested on the current check. Only eligible checks take one, and only
	   while the check is unanswered or answered Yes or No. The same
	   combination recorded again replaces its reason. Recorded for one-action
	   undo; the walkthrough does not move, because the check still needs its
	   answer. Mutates session.guided. */
	function addCombinationToCurrentStep(session, gap) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const plan = buildGuidedPlan(s);
		const idx = clampPlanIndex(g.planIndex, plan);
		const step = plan[idx];
		if (!step || stepType(step) !== 'check') {
			return { ok: false, error: stepInertMessage(step) };
		}
		if (stepSweepActive(step, g)) {
			return { ok: false, error: sweepInertMessage(step) };
		}
		const questionId = step.questionId;
		const current = g.answers[questionId] || {};
		if (!combinationEligible(questionId) || !combinationsApply(current.answer)) {
			return { ok: false, error: ScannerContent.text('guided.combination.notOffered') };
		}
		const clean = {
			browser: cleanText(gap && gap.browser),
			assistiveTech: cleanText(gap && gap.assistiveTech),
			reason: cleanText(gap && gap.reason),
		};
		if (!clean.browser) return { ok: false, error: ScannerContent.text('guided.combination.browserError') };
		if (!clean.reason) return { ok: false, error: ScannerContent.text('guided.combination.reasonError') };
		const previousCombinations = normaliseCombinationGaps(current.untestedCombinations);
		const result = applyAnswer(g, questionId, { untestedCombinations: previousCombinations.concat([clean]) });
		if (!result.ok) return result;
		g.lastAction = { kind: 'combination', questionId, previousCombinations, previousPlanIndex: idx, at: Date.now() };
		const entry = questionIndex.get(questionId);
		return {
			ok: true,
			questionId,
			gap: clean,
			phrase: combinationPhrase(clean),
			questionText: entry ? entry.config.text : questionId,
		};
	}

	/* Attach an evidence screenshot to the current check step's question
	   (recorded for one-action undo like an answer). The image lands in the
	   answer's existing `image` field — envelope and merge-import already
	   carry it. `view` is the sentence naming the page view the image was
	   taken under, stored beside it as `imageView`. */
	function applyEvidenceToCurrentStep(session, image, view) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const plan = buildGuidedPlan(s);
		const idx = clampPlanIndex(g.planIndex, plan);
		const step = plan[idx];
		if (!step || stepType(step) !== 'check') {
			return { ok: false, error: 'Evidence attaches to check steps. ' + stepInertMessage(step) };
		}
		if (stepSweepActive(step, g)) {
			return { ok: false, error: sweepInertMessage(step) };
		}
		const questionId = step.questionId;
		const previousImage = g.answers[questionId] ? String(g.answers[questionId].image || '') : '';
		const previousImageView = g.answers[questionId] ? String(g.answers[questionId].imageView || '') : '';
		const result = applyAnswer(g, questionId, { image: String(image || ''), imageView: String(view || '') });
		if (!result.ok) return result;
		g.lastAction = { kind: 'capture', questionId, previousImage, previousImageView, previousPlanIndex: idx, at: Date.now() };
		const entry = questionIndex.get(questionId);
		return { ok: true, questionId, questionText: entry ? entry.config.text : questionId };
	}

	/* Undo the most recent answer/evidence action: restores the previous
	   answer entry (or removes a first-time one) and returns the walkthrough
	   to the step the action was taken on. One level only, by design. */
	function undoLastAction(session) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const action = g.lastAction;
		if (!action) return { ok: false, error: 'Nothing to undo.' };
		if (action.kind === 'record') {
			if (action.previousEntry && typeof action.previousEntry === 'object') {
				g.answers[action.questionId] = cloneAnswerEntry(action.previousEntry);
			} else {
				delete g.answers[action.questionId];
			}
			const followUp = action.previousFollowUp;
			if (followUp && typeof followUp.id === 'string' && questionIndex.has(followUp.id)) {
				if (followUp.entry && typeof followUp.entry === 'object') g.answers[followUp.id] = cloneAnswerEntry(followUp.entry);
				else delete g.answers[followUp.id];
			}
			const from = action.previousFrom;
			if (from && typeof from.id === 'string' && questionIndex.has(from.id)) {
				if (from.entry && typeof from.entry === 'object') g.answers[from.id] = cloneAnswerEntry(from.entry);
				else delete g.answers[from.id];
			}
		} else if (action.kind === 'capture') {
			applyAnswer(g, action.questionId, { image: action.previousImage || '', imageView: action.previousImageView || '' });
		} else if (action.kind === 'combination') {
			applyAnswer(g, action.questionId, { untestedCombinations: action.previousCombinations || [] });
		} else if (action.previous) {
			// A previous entry with no answer (gaps recorded before answering)
			// is rebuilt from empty: an empty answer in the patch would clear
			// the whole entry.
			const restore = {
				note: action.previous.note || '',
				pages: (action.previous.pages || []).slice(),
				image: action.previous.image || '',
				imageView: action.previous.imageView || '',
				detectionDisposition: action.previous.detectionDisposition || null,
				untestedReason: action.previous.untestedReason || '',
				untestedCombinations: action.previous.untestedCombinations || [],
			};
			if (action.previous.answer) restore.answer = action.previous.answer;
			else applyAnswer(g, action.questionId, { answer: '' });
			applyAnswer(g, action.questionId, restore);
			// The wording goes back exactly as it was, provenance included: an
			// answer that wrote wording (a quick N/A) must not leave it behind.
			const restored = g.answers[action.questionId];
			if (restored && 'reportText' in action.previous) {
				if (action.previous.reportText) restored.reportText = action.previous.reportText;
				else delete restored.reportText;
				if (action.previous.reportTextProvenance) restored.reportTextProvenance = Object.assign({}, action.previous.reportTextProvenance);
				else delete restored.reportTextProvenance;
			}
		} else {
			applyAnswer(g, action.questionId, { answer: '', note: '', pages: [], image: '' });
		}
		if (Number.isInteger(action.previousPlanIndex) && action.previousPlanIndex >= 0) {
			setPlanIndex(g, action.previousPlanIndex);
		}
		g.lastAction = null;
		return { ok: true, questionId: action.questionId, kind: action.kind || 'answer' };
	}

	// ---- Recording for another check ----
	// What the auditor notices at one check can be recorded at another, in
	// one sitting. Every surface that offers it – the panel, the card, an
	// AI suggestion – chooses the target from recordTargets and writes
	// through recordForCheck, so the record, its undo and the walkthrough's
	// skip behave the same wherever it starts.

	// The answers a record can carry. An untested answer needs its reason,
	// which belongs at the check itself.
	const RECORD_ANSWERS = ['yes', 'no', 'na'];

	function recordTargetIds() {
		return questionOrder.filter(id => {
			const entry = questionIndex.get(id);
			return !!entry && !entry.parentId;
		});
	}

	/* The checks a record from `fromQuestionId` can go to: the checks it
	   recommends first – its bank `relatedChecks`, keeping only ids the
	   audit's composed question set holds – then every check in that set,
	   in bank order. The check itself and follow-up questions are never
	   targets. */
	function recordTargets(fromQuestionId) {
		const from = questionIndex.get(fromQuestionId);
		const listed = from && Array.isArray(from.config.relatedChecks) ? from.config.relatedChecks : [];
		const all = recordTargetIds().filter(id => id !== fromQuestionId);
		const related = [];
		listed.forEach(id => {
			if (all.includes(id) && !related.includes(id)) related.push(id);
		});
		return { related, all };
	}

	/* The checks among `ids` that every word of `query` finds in the check's
	   text, its criteria or its id, case-blind. An empty query keeps them
	   all. */
	function filterRecordTargets(ids, query) {
		const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
		const list = Array.isArray(ids) ? ids : [];
		if (!words.length) return list.slice();
		return list.filter(id => {
			const entry = questionIndex.get(id);
			if (!entry) return false;
			const haystack = [entry.config.text, id].concat(criteriaForQuestion(id)).join(' ').toLowerCase();
			return words.every(word => haystack.includes(word));
		});
	}

	/* Every check a record from `fromQuestionId` can go to, as the AI
	   wrong-check reading is shown them: the id, the question and the
	   criteria, in recordTargets order. Product or pack text only – no
	   answer, wording or page travels with it. */
	function recordTargetChecks(fromQuestionId) {
		return recordTargets(fromQuestionId).all.map(id => ({
			id,
			text: String(questionIndex.get(id).config.text || ''),
			criteria: criteriaForQuestion(id),
		}));
	}

	/* A few words naming a check, for a control or a status line where the
	   full question is too long to read: the check's `shortName` – from the
	   bank or from a question pack that adds or rewords it – where it
	   carries one, else the question cut at its first clause and, past
	   SHORT_NAME_MAX_WORDS words, shortened at a word with an ellipsis.
	   `q` is a question id, a questionById entry or a question config. */
	const SHORT_NAME_MAX_WORDS = 8;
	function shortCheckName(q) {
		let config = null;
		if (typeof q === 'string') {
			const entry = questionIndex.get(q);
			config = entry ? entry.config : null;
		} else if (q && typeof q === 'object') {
			config = q.config && typeof q.config === 'object' ? q.config : q;
		}
		if (!config) return typeof q === 'string' ? q : '';
		const authored = cleanText(config.shortName);
		if (authored) return authored;
		const text = cleanText(config.text);
		if (!text) return cleanText(config.id);
		const clause = cleanText(text.split(/\s[–—-]\s|[?(:;,]/)[0]) || text;
		const words = clause.split(' ');
		if (words.length <= SHORT_NAME_MAX_WORDS) return clause;
		return `${words.slice(0, SHORT_NAME_MAX_WORDS).join(' ')}…`;
	}

	/* The follow-up question a record at `targetId` must answer: the
	   target's sub-question when `answer` is the target's failing answer,
	   which is when the walkthrough reveals it. Null otherwise. */
	function recordFollowUp(targetId, answer) {
		const entry = questionIndex.get(targetId);
		if (!entry || entry.parentId) return null;
		const sub = entry.config.subQuestion;
		if (!sub || typeof sub.id !== 'string' || !questionIndex.has(sub.id)) return null;
		return answer && answer === entry.config.failOn ? sub : null;
	}

	function cloneAnswerEntry(entry) {
		return entry ? JSON.parse(JSON.stringify(entry)) : null;
	}

	/* Record an answer at another check without leaving the current one.
	   `record` carries:
	   - answer: 'yes' | 'no' | 'na' (required)
	   - reportText: the target's report wording, written as the panel's own
	     field writes it (empty hands the field back to the template wording)
	   - reportTextProvenance: optional, for wording a surface did not take
	     from the auditor's typing
	   - pages: affected page URLs, kept only while the answer fails
	   - image: an evidence screenshot; absent or empty keeps the target's own
	   - imageView: the sentence naming the page view the image was taken
	     under, kept beside the image
	   - followUpAnswer: the answer to the target's follow-up question, which
	     a failing answer reveals; required then unless the follow-up already
	     holds an answer, so the target is complete once it is saved
	   `opts.fromQuestionId` names the check the auditor is on, which cannot
	   be its own target. `opts.clearFromWording` moves the wording rather
	   than copying it: the check the auditor is on goes back to its template
	   wording, as clearing its field does. The walkthrough does not move.
	   The whole target entry as it was, its follow-up's, and the current
	   check's where its wording moved, are kept for the one-action undo,
	   which puts them back. Mutates session.guided. */
	function recordForCheck(session, targetId, record, opts) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		s.guided = g;
		const entry = questionIndex.get(targetId);
		if (!entry || entry.parentId) return { ok: false, error: ScannerContent.text('guided.record.unknown') };
		const fromQuestionId = (opts && opts.fromQuestionId) || '';
		if (fromQuestionId && fromQuestionId === targetId) return { ok: false, error: ScannerContent.text('guided.record.sameCheck') };
		const rec = record && typeof record === 'object' ? record : {};
		const value = String(rec.answer || '');
		if (!RECORD_ANSWERS.includes(value)) {
			return { ok: false, error: ScannerContent.text('guided.record.answerNeeded', { check: shortCheckName(entry) }) };
		}
		const followUp = recordFollowUp(targetId, value);
		const followUpValue = String(rec.followUpAnswer || '');
		if (followUp) {
			const held = g.answers[followUp.id] && g.answers[followUp.id].answer;
			if (followUpValue && !RECORD_ANSWERS.includes(followUpValue)) {
				return { ok: false, error: ScannerContent.text('guided.record.followUpNeeded', { check: shortCheckName(entry) }) };
			}
			if (followUpValue === 'na' && followUp.isNaAllowed === false) {
				return { ok: false, error: ScannerContent.text('guided.record.followUpNeeded', { check: shortCheckName(entry) }) };
			}
			if (!followUpValue && !held) {
				return { ok: false, error: ScannerContent.text('guided.record.followUpNeeded', { check: shortCheckName(entry) }) };
			}
		}
		const previousEntry = cloneAnswerEntry(g.answers[targetId]);
		const previousFollowUp = followUp ? { id: followUp.id, entry: cloneAnswerEntry(g.answers[followUp.id]) } : null;
		const patch = { answer: value, pages: Array.isArray(rec.pages) ? rec.pages : [] };
		if (rec.image) {
			patch.image = String(rec.image);
			patch.imageView = String(rec.imageView || '');
		}
		if (value === 'na') patch.detectionDisposition = detectionDisposition(targetId, s, 'tester-selected');
		const applied = applyAnswer(g, targetId, patch);
		if (!applied.ok) return applied;
		if ('reportText' in rec) {
			const wording = wordingPatch(targetId, g.answers[targetId], rec.reportText);
			if (wording && rec.reportTextProvenance && String(rec.reportText || '').trim()) {
				wording.reportTextProvenance = rec.reportTextProvenance;
			}
			if (wording) applyAnswer(g, targetId, wording);
		}
		if (followUp && followUpValue) {
			const followUpApplied = applyAnswer(g, followUp.id, { answer: followUpValue });
			if (!followUpApplied.ok) {
				if (previousEntry) g.answers[targetId] = previousEntry;
				else delete g.answers[targetId];
				return followUpApplied;
			}
		}
		let previousFrom = null;
		if (opts && opts.clearFromWording && fromQuestionId && questionIndex.has(fromQuestionId)) {
			const cleared = wordingPatch(fromQuestionId, g.answers[fromQuestionId], '');
			if (cleared) {
				previousFrom = { id: fromQuestionId, entry: cloneAnswerEntry(g.answers[fromQuestionId]) };
				applyAnswer(g, fromQuestionId, cleared);
			}
		}
		g.lastAction = {
			kind: 'record',
			questionId: targetId,
			fromQuestionId,
			previousEntry,
			previousPlanIndex: g.planIndex,
			at: Date.now(),
		};
		if (previousFollowUp) g.lastAction.previousFollowUp = previousFollowUp;
		if (previousFrom) g.lastAction.previousFrom = previousFrom;
		const from = fromQuestionId ? questionIndex.get(fromQuestionId) : null;
		return {
			ok: true,
			questionId: targetId,
			questionText: entry.config.text,
			shortName: shortCheckName(entry),
			fromQuestionId,
			fromText: from ? from.config.text : '',
			fromShortName: from ? shortCheckName(from) : '',
			failing: value === entry.config.failOn,
		};
	}

	// The undo control's name for the most recent action, on every surface.
	function lastActionUndoLabel(action) {
		if (!action) return '';
		if (action.kind === 'capture') return 'Undo evidence capture';
		if (action.kind === 'combination') return ScannerContent.text('guided.combination.undo');
		if (action.kind === 'record') return ScannerContent.text('guided.record.undo');
		return 'Undo last answer';
	}

	// ---- Page cursor ----
	// Element-tied checks are tested page by page across the pages their
	// element type was detected on. The cursor remembers which detected page
	// each check is currently being tested on ("Testing on: Search results,
	// 2 of 3"); it is working state, not audit data — it never exports.

	/* pageCursor(guided, questionId, session) → null for untied checks or
	   checks with no detections, else { pages, index, current, count } over
	   checkContext's detectedOn list. A stored URL that is not in the
	   detected list falls back to the first page rather than erroring. */
	function pageCursor(guided, questionId, session) {
		const g = normaliseGuided(guided);
		const ctx = checkContext(questionId, session);
		if (!ctx.tied || !ctx.detectedOn.length) return null;
		const stored = g.pageCursors[questionId];
		let index = ctx.detectedOn.findIndex(p => p.url === stored);
		if (index === -1) index = 0;
		return { pages: ctx.detectedOn, index, current: ctx.detectedOn[index], count: ctx.detectedOn.length };
	}

	// Step the cursor forwards or backwards (wrapping) through the check's
	// detected pages. Mutates guided.
	function movePageCursor(guided, questionId, session, delta) {
		const g = normaliseGuided(guided);
		const cursor = pageCursor(g, questionId, session);
		if (!cursor) return { ok: false, error: 'This check has no detected pages to move between.' };
		// Double modulo keeps the index in range for any delta, not just ±1
		// (JS % preserves the dividend's sign, so a large negative delta could
		// otherwise land negative).
		const next = ((cursor.index + (delta || 0)) % cursor.count + cursor.count) % cursor.count;
		g.pageCursors[questionId] = cursor.pages[next].url;
		return { ok: true, index: next, page: cursor.pages[next], count: cursor.count };
	}

	// ---- Element walker ----
	// The on-page card walks the detected instances of the current check's
	// element types: next form, next image, next link, scrolled into view and
	// outlined so the check is inspected in place. Bank ties come from the
	// shared `elementTypes` table; the extra table below adds Scanner-internal
	// walker-only kinds that are deliberately NOT inventory types (the
	// Workbench's ELEMENT_TYPES table is fixed). The instance list itself is
	// derived live in the content script — the DOM is the source of truth for
	// what is on the page right now — so only the cursor position is state.

	const WALKER_EXTRA_TYPES = [
		{ id: 'links', label: 'Links', questions: ['q-p1-links-meaningful', 'q-p1-links-new-tab'] },
	];

	/* walkerTypesForQuestion(questionId) → [{ id, label }] — the element
	   kinds the walker can step through for this check, bank ties first. An
	   empty array means the check has nothing to walk. */
	function walkerTypesForQuestion(questionId) {
		const types = elementTypeIdsForQuestion(questionId).map(id => ({ id, label: elementTypeLabel(id) }));
		WALKER_EXTRA_TYPES.forEach(extra => {
			if (extra.questions.includes(questionId)) types.push({ id: extra.id, label: extra.label });
		});
		return types;
	}

	/* The stored element cursor, validated for a question: null when the
	   cursor belongs to another question or to a type this question is not
	   tied to — the walker then starts from the first type's first instance. */
	function elementCursor(guided, questionId) {
		const g = normaliseGuided(guided);
		const c = g.elementCursor;
		if (!c || c.questionId !== questionId) return null;
		if (!walkerTypesForQuestion(questionId).some(t => t.id === c.typeId)) return null;
		return { typeId: c.typeId, index: c.index };
	}

	// Record where the walker now is. The index is the position the content
	// script actually landed on (it wraps against the live list), so an
	// out-of-range write can only come from a caller bug. Mutates guided.
	function setElementCursor(guided, questionId, typeId, index) {
		const g = normaliseGuided(guided);
		if (!walkerTypesForQuestion(questionId).some(t => t.id === typeId)) {
			return { ok: false, error: 'That element type is not tied to this check.' };
		}
		if (!Number.isInteger(index) || index < 0) {
			return { ok: false, error: 'Invalid walker instance index.' };
		}
		g.elementCursor = { questionId, typeId, index };
		return { ok: true };
	}

	/* The card's instance-strip data for a check: the walker types with the
	   validated cursor. Counts are live page facts, not session state — the
	   worker adds them best-effort when the content script is already on the
	   page (payload.walker.counts), and the walker itself reports "n of m"
	   as it moves. Null when the check has nothing to walk. */
	function walkerPayload(guided, questionId) {
		const types = walkerTypesForQuestion(questionId);
		if (!types.length) return null;
		const cursor = elementCursor(guided, questionId);
		return {
			types,
			activeTypeId: cursor ? cursor.typeId : types[0].id,
			index: cursor ? cursor.index : -1,
		};
	}

	// ---- Page sweep ----
	// Page-led stages can be swept pages-outer, checks-inner: one pass of a
	// page answers all its checks at once. The per-(check × page) ticks stay
	// Scanner-internal working state; the exported per-question answers are
	// PROPOSED at sweep end and written only when the auditor explicitly
	// confirms them — the announced-consequence exception, exactly like
	// authoring capabilities. The visual page-scan stage sweeps like
	// keyboard and forms: its checks are the
	// Workbench's multi-check visual scan by nature, so the sweep gives the
	// panel a per-page list of everything to look for at once.

	const SWEEP_STAGE_IDS = ['page-scan', 'keyboard', 'forms'];
	const SWEEP_TICK_VALUES = ['pass', 'fail', 'na'];

	function sweepableStage(stageId) {
		return SWEEP_STAGE_IDS.includes(stageId);
	}

	// The parent question ids a sweep covers: the stage's currently visible
	// clusters (the same set a stage review step answers). Sub-questions stay
	// out of the sweep — they surface in the normal card once a confirmed
	// failing answer reveals them.
	function sweepQuestionIds(stageId, guided, session) {
		return stageQuestionIds(stageId, guided, session);
	}

	function sweepState(guided, stageId) {
		const g = normaliseGuided(guided);
		const sweep = g.sweeps[stageId];
		return sweep && sweep.active ? sweep : null;
	}

	function startSweep(guided, stageId, pages) {
		const g = normaliseGuided(guided);
		if (!sweepableStage(stageId)) return { ok: false, error: 'This stage is not swept page by page.' };
		const urls = [];
		(pages || []).forEach(p => {
			const url = String((p && p.url) || p || '').trim();
			if (url && !urls.includes(url)) urls.push(url);
		});
		// One page is enough: the sweep is also the
		// "everything to look for on this page" list view, which is useful
		// on a single page — the outer loop just has one entry.
		if (!urls.length) return { ok: false, error: 'A page sweep needs at least one known page – add or scan a sample page first.' };
		g.sweeps[stageId] = { active: true, pageUrls: urls, pageIndex: 0, ticks: {} };
		return { ok: true, pageCount: urls.length };
	}

	function cancelSweep(guided, stageId) {
		const g = normaliseGuided(guided);
		delete g.sweeps[stageId];
		return { ok: true };
	}

	// Step the sweep's page pointer (clamped, not wrapping — a sweep is one
	// linear pass over the pages).
	function moveSweepPage(guided, stageId, delta) {
		const g = normaliseGuided(guided);
		const sweep = sweepState(g, stageId);
		if (!sweep) return { ok: false, error: 'No page sweep is running for this stage.' };
		const next = Math.min(Math.max(sweep.pageIndex + (delta || 0), 0), sweep.pageUrls.length - 1);
		sweep.pageIndex = next;
		return { ok: true, pageIndex: next, pageUrl: sweep.pageUrls[next], pageCount: sweep.pageUrls.length };
	}

	function setSweepTick(guided, stageId, questionId, pageUrl, value) {
		const g = normaliseGuided(guided);
		const sweep = sweepState(g, stageId);
		if (!sweep) return { ok: false, error: 'No page sweep is running for this stage.' };
		if (!sweep.pageUrls.includes(pageUrl)) return { ok: false, error: 'That page is not part of this sweep.' };
		const entry = questionIndex.get(questionId);
		if (!entry) return { ok: false, error: `Unknown question id: ${questionId}` };
		if (value === 'na' && entry.config.isNaAllowed === false) {
			return { ok: false, error: 'N/A is not an allowed answer for this question.' };
		}
		if (value && !SWEEP_TICK_VALUES.includes(value)) return { ok: false, error: `Invalid sweep tick: ${value}` };
		if (!sweep.ticks[questionId]) sweep.ticks[questionId] = {};
		if (!value) delete sweep.ticks[questionId][pageUrl];
		else sweep.ticks[questionId][pageUrl] = value;
		return { ok: true };
	}

	/* sweepTickLabels(question) → the ordered answer options the sweep panel
	   renders for one question, mapped failOn-aware onto the internal tick
	   store: the auditor answers the question asked — the settled check-step
	   rule extended to sweeps — while the 'pass'/'fail'/'na' tick vocabulary
	   stays Scanner-internal and is never exported. For a failOn 'yes'
	   question, Yes is the failing answer, so the Yes label maps to the
	   'fail' tick; for failOn 'no', Yes maps to 'pass'. Order is always
	   Yes, No, N/A; setSweepTick still enforces each question's own N/A
	   rule when a tick is written. */
	function sweepTickLabels(question) {
		const failOnYes = !!question && question.failOn === 'yes';
		return [
			{ value: failOnYes ? 'fail' : 'pass', label: ScannerContent.text('answer.yes') },
			{ value: failOnYes ? 'pass' : 'fail', label: ScannerContent.text('answer.no') },
			{ value: 'na', label: ScannerContent.text('answer.na') },
		];
	}

	/* sweepReviewExampleWording(question, proposalAnswer) → the shared
	   example pass sentence from the question bank for a PASSING proposal
	   only, or '' otherwise — failure wording is the auditor's own
	   observation, and N/A keeps the existing naSuggestion path. The sentence
	   is the same one the Workbench's Insert-example-wording button offers
	   (one source of truth in the bank), and it is only ever an offer:
	   nothing fills the wording without the auditor's explicit action. */
	function sweepReviewExampleWording(question, proposalAnswer) {
		if (!question || !proposalAnswer || proposalAnswer === 'na') return '';
		const passing = question.failOn === 'yes' ? 'no' : 'yes';
		if (proposalAnswer !== passing) return '';
		// A question pack carries its own pass wording for the checks it
		// adds; the shared catalogue answers for everything in the bank.
		if (typeof question.passText === 'string' && question.passText.trim()) return question.passText.trim();
		return reportProse.passText(question.id);
	}

	/* The per-question answers a finished (or part-finished) sweep proposes:
	   any failing page proposes the failing value with those pages tagged;
	   otherwise any pass proposes the passing value; otherwise all-N/A
	   proposes N/A. Untouched questions propose nothing and are skipped.
	   Nothing here writes an answer — applySweepProposals does, and only for
	   the question ids the auditor accepted. */
	function sweepProposals(guided, stageId, session) {
		const g = normaliseGuided(guided);
		const sweep = sweepState(g, stageId);
		if (!sweep) return [];
		return sweepQuestionIds(stageId, g, session).map(questionId => {
			const entry = questionIndex.get(questionId);
			const ticks = sweep.ticks[questionId] || {};
			const failPages = sweep.pageUrls.filter(url => ticks[url] === 'fail');
			const passCount = sweep.pageUrls.filter(url => ticks[url] === 'pass').length;
			const naCount = sweep.pageUrls.filter(url => ticks[url] === 'na').length;
			const tickedCount = failPages.length + passCount + naCount;
			let proposed = null;
			if (failPages.length) proposed = entry.config.failOn;
			else if (passCount) proposed = entry.config.failOn === 'yes' ? 'no' : 'yes';
			else if (naCount) proposed = 'na';
			const existing = g.answers[questionId] && g.answers[questionId].answer;
			return {
				questionId,
				questionText: entry.config.text,
				proposed,
				failing: proposed !== null && proposed === entry.config.failOn,
				pages: failPages,
				tickedCount,
				pageCount: sweep.pageUrls.length,
				existingAnswer: existing || '',
			};
		});
	}

	/* Write the accepted proposals as real answers (the auditor has just
	   confirmed them — the announced-consequence exception). Failing answers
	   tag their failing pages; evidence already on an answer is preserved.
	   `wordings` (optional) maps questionId → report wording edited in the
	   review: for an applied question a present key writes the trimmed
	   wording through wordingPatch once the answer is recorded (an empty
	   value deliberately hands the field back to the template's wording —
	   the auditor saw the box), an absent key leaves the existing wording
	   untouched. Wording for unaccepted questions is ignored. The sweep is
	   cleared afterwards. */
	function applySweepProposals(guided, stageId, session, acceptedQuestionIds, wordings) {
		const g = normaliseGuided(guided);
		const accepted = new Set(acceptedQuestionIds || []);
		const wordingMap = (wordings && typeof wordings === 'object') ? wordings : {};
		let applied = 0;
		sweepProposals(g, stageId, session).forEach(p => {
			if (!p.proposed || !accepted.has(p.questionId)) return;
			const patch = { answer: p.proposed };
			if (p.failing) patch.pages = p.pages.slice();
			if (!applyAnswer(g, p.questionId, patch).ok) return;
			applied += 1;
			if (Object.prototype.hasOwnProperty.call(wordingMap, p.questionId)) {
				const wording = wordingPatch(p.questionId, g.answers[p.questionId], wordingMap[p.questionId]);
				if (wording) applyAnswer(g, p.questionId, wording);
			}
		});
		delete g.sweeps[stageId];
		return { ok: true, applied };
	}

	/* A failing answer must not be walked away from with nothing recorded:
	   returns { questionId, questionText } when the CURRENT plan
	   step is a check answered at its failing value with no report wording
	   of the auditor's own (wordingIsTyped) and no evidence image, and null
	   otherwise. The template's wording does not count. Callers use it as a
	   SOFT gate on forward movement only — the first attempt announces, a
	   repeat attempt proceeds. The live answer entry is read each call, so
	   once wording or an image is saved the gate opens by itself. */
	function failingDetailGap(session) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		const plan = buildGuidedPlan(s);
		const step = plan[clampPlanIndex(g.planIndex, plan)];
		if (!step || step.kind !== 'check') return null;
		if (!failingAnswerHasGap(g, step.questionId)) return null;
		return { questionId: step.questionId, questionText: questionIndex.get(step.questionId).config.text };
	}

	/* A check answered at its failing value with neither report wording of
	   the auditor's own nor an evidence image. */
	function failingAnswerHasGap(guided, questionId) {
		const entry = questionIndex.get(questionId);
		if (!entry) return false;
		const answer = normaliseGuided(guided).answers[questionId];
		if (!answer || answer.answer !== entry.config.failOn) return false;
		return !(wordingIsTyped(answer) || answer.image);
	}

	/* The "Manual checks suggested" items mapped to a checklist question:
	   needs-review findings whose workbenchQuestions include it, in session
	   order. The card, the panel's guided block and the counts all start
	   here. */
	function manualChecksFor(session, questionId) {
		const findings = (session && Array.isArray(session.findings)) ? session.findings : [];
		return findings.filter(f => f && f.status === 'needsReview'
			&& Array.isArray(f.workbenchQuestions) && f.workbenchQuestions.includes(questionId));
	}

	// Undecided means no outcome yet. Keeping an item as a Workbench reminder
	// is an outcome, so it leaves the cycle like the others.
	function isUndecidedReview(finding) {
		return ScannerFinding.resolutionOutcome(finding) === '';
	}

	function unresolvedManualChecks(session, questionId) {
		return manualChecksFor(session, questionId).filter(isUndecidedReview);
	}

	/* The status line for a no-issue decision that does not yet speak for
	   every occurrence: new occurrences a rescan found, or the elements still
	   to check after a this-element decision. Empty when nothing is waiting. */
	function reviewPendingLine(finding) {
		const pending = ScannerFinding.pendingOccurrenceIds(finding);
		if (!pending.length) return '';
		const resolution = finding.resolution || {};
		if (resolution.pendingSource === 'element') {
			const total = ScannerFinding.occurrencesOf(finding).length;
			return ScannerContent.text('review.status.elementsLeft', { done: total - pending.length, total });
		}
		return pending.length === 1
			? ScannerContent.text('review.status.newSinceNoIssueOne')
			: ScannerContent.text('review.status.newSinceNoIssue', { count: pending.length });
	}

	function unresolvedManualCheckCount(session, questionId) {
		return unresolvedManualChecks(session, questionId).length;
	}

	function samePage(a, b) {
		const left = String(a || '');
		const right = String(b || '');
		if (left === right) return true;
		if (!samplePlan || typeof samplePlan.normalisePageUrl !== 'function') return false;
		return samplePlan.normalisePageUrl(left) === samplePlan.normalisePageUrl(right);
	}

	// ---- Occurrence identity and evidence ----
	// What an occurrence is called and what the scan saw on it, read from its
	// recorded markup. Shared by the card payload and the panel so both name
	// the element at issue the same way.

	function decodeEntities(value) {
		return String(value || '')
			.replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
			.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
	}

	function markupAttribute(html, name) {
		const open = (String(html || '').match(/^\s*<[^>]*>/) || [''])[0];
		const re = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
		const match = open.match(re);
		if (!match) return '';
		return decodeEntities(match[2] != null ? match[2] : (match[3] != null ? match[3] : match[4])).trim();
	}

	function markupText(html) {
		return decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
	}

	function shorten(value, limit) {
		const textValue = String(value || '');
		return textValue.length > limit ? `${textValue.slice(0, limit - 1).trimEnd()}…` : textValue;
	}

	function occurrenceLabel(occurrence) {
		const o = occurrence || {};
		const html = String(o.html || '');
		const tag = ((html.match(/^\s*<([a-z0-9-]+)/i) || [])[1] || '').toLowerCase();
		const words = markupText(html) || markupAttribute(html, 'aria-label') || markupAttribute(html, 'alt') || markupAttribute(html, 'title');
		if (tag && words) return `${tag} “${shorten(words, 40)}”`;
		if (tag) return tag;
		return shorten(String(o.target || ''), 60);
	}

	const LINK_RULE_IDS = ['scanner-generic-links', 'link-name', 'identical-links-same-purpose'];
	const ALT_RULE_IDS = ['scanner-alt-text', 'scanner-complex-image-alt', 'image-alt', 'image-redundant-alt'];

	/* The one evidence line beside an occurrence, where the markup holds it:
	   the visible text against the accessible name for label in name, the
	   link text and destination for link purpose, the alt text for images.
	   Other rules take their line from elsewhere (contrast measures) or have
	   none. */
	function occurrenceEvidence(finding, occurrence) {
		const ruleId = String(finding && finding.ruleId || '');
		const html = String(occurrence && occurrence.html || '');
		if (!html) return '';
		if (ruleId === 'label-content-name-mismatch') {
			const name = markupAttribute(html, 'aria-label') || markupAttribute(html, 'title');
			return ScannerContent.text('review.evidence.labelInName', { visible: shorten(markupText(html), 60), name: shorten(name, 60) });
		}
		if (LINK_RULE_IDS.includes(ruleId)) {
			const words = markupText(html) || markupAttribute(html, 'aria-label');
			return ScannerContent.text('review.evidence.link', { text: shorten(words, 60), href: shorten(markupAttribute(html, 'href'), 60) });
		}
		if (ALT_RULE_IDS.includes(ruleId)) {
			return ScannerContent.text('review.evidence.alt', { alt: shorten(markupAttribute(html, 'alt'), 80) });
		}
		return '';
	}

	/* The same rule's undecided items on the other sample pages that share at
	   least one element with this one (same stable key: same place, same
	   words). These are what a no-issue decision for every sample page
	   reaches. */
	function sampleScopeTargets(session, finding) {
		if (!finding) return [];
		const keys = new Set(ScannerFinding.occurrencesOf(finding).map(ScannerFinding.occurrenceStableKey));
		const findings = (session && Array.isArray(session.findings)) ? session.findings : [];
		return findings.filter(other => other && other !== finding && other.id !== finding.id
			&& other.status === 'needsReview'
			&& String(other.ruleId || '') === String(finding.ruleId || '')
			&& String(other.stateLabel || '') === String(finding.stateLabel || '')
			&& !samePage(other.pageUrl, finding.pageUrl)
			&& isUndecidedReview(other)
			&& ScannerFinding.occurrencesOf(other).some(o => keys.has(ScannerFinding.occurrenceStableKey(o))));
	}

	function reviewItemFor(session, f) {
		const occurrences = ScannerFinding.occurrencesOf(f);
		const sampleTargets = sampleScopeTargets(session, f);
		const pendingIds = new Set(ScannerFinding.pendingOccurrenceIds(f));
		return {
			id: f.id,
			ruleId: String(f.ruleId || ''),
			description: String(f.description || ''),
			checkGuidance: String(f.checkGuidance || ''),
			advisory: !!f.advisory,
			elementCount: occurrences.length || Number(f.elementCount) || 0,
			pageUrl: String(f.pageUrl || ''),
			pageTitle: String(f.pageTitle || ''),
			outcome: ScannerFinding.resolutionOutcome(f),
			statusLine: reviewPendingLine(f),
			note: String(f.resolution && f.resolution.note || ''),
			occurrences: occurrences.map((o, index) => ({
				id: ScannerFinding.occurrenceIdFor(f.id, o, index),
				target: String(o && (o.frame || o.target) || ''),
				label: occurrenceLabel(o),
				evidence: occurrenceEvidence(f, o),
				waiting: pendingIds.has(ScannerFinding.occurrenceIdFor(f.id, o, index)),
			})),
			samplePages: sampleTargets.length ? new Set(sampleTargets.map(other => String(other.pageUrl || ''))).size : 0,
		};
	}

	/* manualCheckItemsFor(session, questionId, pageUrl) → the card's
	   suggested checks for one question on one page: `items` (undecided, in
	   session order), `decided` (reachable behind the card's Show decided),
	   and `otherPages` (undecided items on the other sample pages, named in
	   one line). Without a page every page's items are listed. Undecided is
	   the unresolvedManualCheckCount predicate by construction. */
	function manualCheckItemsFor(session, questionId, pageUrl) {
		const all = manualChecksFor(session, questionId);
		const page = String(pageUrl || '');
		const here = page ? all.filter(f => samePage(f.pageUrl, page)) : all;
		const elsewhere = page ? all.filter(f => !samePage(f.pageUrl, page) && isUndecidedReview(f)) : [];
		return {
			items: here.filter(isUndecidedReview).map(f => reviewItemFor(session, f)),
			decided: here.filter(f => !isUndecidedReview(f)).map(f => reviewItemFor(session, f)),
			otherPages: elsewhere.length,
			pageUrl: page,
		};
	}

	// ---- Writing review outcomes ----
	// One writer for every surface: the panel, the card through the worker,
	// and the bulk action. Callers apply their own screenshot-state and
	// capture follow-ups to the findings returned in `changed`.

	const REVIEW_OUTCOMES = ['manual', 'no-issue', 'finding'];

	/* No issue for the elements `keys` names, on top of the ones an earlier
	   no-issue decision covered. */
	function clearElements(finding, keys, kept) {
		const earlier = finding.resolution && finding.resolution.outcome === 'no-issue' ? ScannerFinding.coveredKeysOf(finding) : [];
		ScannerFinding.applyNoIssue(finding, { outcome: 'no-issue', ...kept }, [...earlier, ...keys], 'element');
	}

	const shownKeys = finding => ScannerFinding.occurrencesOf(finding).map(ScannerFinding.occurrenceStableKey);

	/* resolveReviewItem(session, findingId, outcome, options) → { ok, changed,
	   error }. options.scope is 'page' (the default – the item, every
	   occurrence on its page), 'element' (no issue for options.occurrenceId
	   only; the item stays undecided until every element has an outcome) or
	   'sample' (no issue for the item and for the same elements in the same
	   rule's undecided items on the other sample pages). The existing note is
	   kept unless options.note is given. Mutates the session. */
	function resolveReviewItem(session, findingId, outcome, options) {
		const opts = options || {};
		const findings = (session && Array.isArray(session.findings)) ? session.findings : [];
		const finding = findings.find(f => f && f.id === findingId);
		if (!finding) return { ok: false, error: 'missing', changed: [] };
		if (!REVIEW_OUTCOMES.includes(outcome)) return { ok: false, error: 'outcome', changed: [] };
		if (finding.advisory && outcome === 'finding') return { ok: false, error: 'advisory', changed: [] };
		const scope = outcome === 'no-issue' && ['element', 'sample'].includes(opts.scope) ? opts.scope : 'page';
		// A later decision ends the window for undoing a Mark the rest: the
		// undo would otherwise put back outcomes over the newer one.
		delete session.reviewUndo;
		const previous = finding.resolution || {};
		const kept = ScannerFinding.keptNote(finding);
		if (Object.prototype.hasOwnProperty.call(opts, 'note')) {
			ScannerFinding.setNote({ occurrences: ScannerFinding.occurrencesOf(finding), resolution: kept }, String(opts.note || '').trim());
		}
		if (scope === 'element') {
			const selected = ScannerFinding.occurrenceForAction(finding, opts.occurrenceId, -1);
			if (!selected) return { ok: false, error: 'occurrence', changed: [] };
			const all = ScannerFinding.occurrencesOf(finding).map((o, index) => ScannerFinding.occurrenceIdFor(finding.id, o, index));
			const undecided = previous.outcome === 'no-issue' ? ScannerFinding.pendingOccurrenceIds(finding) : [];
			const waiting = undecided.length ? undecided : all;
			const pending = waiting.filter(id => id !== selected.id);
			const resolution = { outcome: 'no-issue', ...kept };
			// Elements marked earlier stay marked if a rescan finds them again.
			if (undecided.length) resolution.occurrenceKeys = [...new Set([...ScannerFinding.coveredKeysOf(finding), ScannerFinding.occurrenceStableKey(selected.occurrence)])];
			if (pending.length) {
				resolution.pendingOccurrenceIds = pending;
				resolution.pendingSource = 'element';
			}
			finding.resolution = resolution;
			return { ok: true, changed: [finding], scope };
		}
		if (outcome === 'no-issue') clearElements(finding, shownKeys(finding), kept);
		else finding.resolution = { outcome, ...kept };
		const changed = [finding];
		if (scope === 'sample') {
			sampleScopeTargets(session, finding).forEach(other => {
				const marked = new Set(shownKeys(finding));
				clearElements(other, shownKeys(other).filter(key => marked.has(key)), ScannerFinding.keptNote(other));
				changed.push(other);
			});
		}
		return { ok: true, changed, scope };
	}

	/* markRestNoIssue(session, findingIds, scopeKey) → { ok, changed }: every
	   listed item still undecided becomes no issue, and one undo record for
	   the whole action is kept on the session (`reviewUndo`), named by the
	   surface's scope key so the surface that offered the action offers its
	   undo. */
	function markRestNoIssue(session, findingIds, scopeKey) {
		const wanted = new Set((findingIds || []).map(String));
		const findings = (session && Array.isArray(session.findings)) ? session.findings : [];
		const targets = findings.filter(f => f && f.status === 'needsReview' && wanted.has(String(f.id)) && isUndecidedReview(f));
		if (!targets.length) return { ok: false, changed: [] };
		session.reviewUndo = {
			scopeKey: String(scopeKey || ''),
			entries: targets.map(f => ({
				id: f.id,
				resolution: f.resolution ? ScannerFinding.clone(f.resolution) : null,
				covered: ScannerFinding.coveredKeysOf(f),
			})),
		};
		targets.forEach(f => {
			clearElements(f, shownKeys(f), ScannerFinding.keptNote(f));
		});
		return { ok: true, changed: targets };
	}

	// Puts back the outcomes the last Mark the rest no issue replaced, and
	// forgets the undo record. Items removed since then are skipped. A note
	// typed since stays, and an element a scan has found since still waits.
	function undoMarkRest(session) {
		const record = session && session.reviewUndo;
		if (!record || !Array.isArray(record.entries)) return { ok: false, changed: [] };
		const byId = new Map((session.findings || []).map(f => [f && f.id, f]));
		const changed = [];
		record.entries.forEach(entry => {
			const f = byId.get(entry.id);
			if (!f) return;
			const kept = ScannerFinding.keptNote(f);
			const covered = entry.covered || [];
			const standing = entry.resolution && ScannerFinding.occurrencesOf(f).some(o => covered.includes(ScannerFinding.occurrenceStableKey(o)));
			const resolution = standing ? ScannerFinding.clone(entry.resolution) : null;
			if (resolution) delete resolution.noteKeys;
			f.resolution = resolution ? Object.assign(resolution, kept) : (kept.note ? { outcome: '', ...kept } : null);
			if (resolution && resolution.outcome === 'no-issue') {
				ScannerFinding.applyNoIssue(f, resolution, covered, resolution.pendingSource || 'rescan');
			}
			changed.push(f);
		});
		delete session.reviewUndo;
		return { ok: true, changed };
	}

	function reviewUndoFor(session, scopeKey) {
		const record = session && session.reviewUndo;
		if (!record || !Array.isArray(record.entries) || record.scopeKey !== String(scopeKey || '')) return null;
		return { count: record.entries.length };
	}

	// The undo record a card's Mark the rest belongs to: one question on one page.
	function reviewUndoScopeKey(questionId, pageUrl) {
		const page = samplePlan && typeof samplePlan.normalisePageUrl === 'function'
			? samplePlan.normalisePageUrl(String(pageUrl || '')) : String(pageUrl || '');
		return `card|${questionId}|${page}`;
	}

	/* The compact payload the on-page heads-up card renders: the card is a dumb view — the worker computes this from the
	   one stored guided state and pushes it on every session change.
	   options.pageUrl names the page the card sits on; the suggested manual
	   checks are filtered to it. Without it every page's checks are listed. */
	function cardPayload(session, options) {
		const opts = options || {};
		const s = session || {};
		const g = normaliseGuided(s.guided);
		const plan = buildGuidedPlan(s);
		const idx = clampPlanIndex(g.planIndex, plan);
		const step = plan[idx];
		const type = stepType(step);
		const isCheck = type === 'check';
		// A check whose stage is being swept page by page is panel-first: the
		// sweep's ticks are Scanner-internal and answers are written only on
		// confirmation, so the card and its keys must be inert by construction.
		const sweepActive = stepSweepActive(step, g);
		const entry = isCheck ? questionIndex.get(step.questionId) : null;
		const answerEntry = isCheck ? g.answers[step.questionId] : null;
		const manualList = (isCheck && !sweepActive) ? manualCheckItemsFor(s, step.questionId, opts.pageUrl) : null;
		if (manualList) manualList.undo = reviewUndoFor(s, reviewUndoScopeKey(step.questionId, opts.pageUrl));
		// The quick N/A is offered only while the check is
		// unanswered — on a small card an already-answered check keeps its
		// answer line, not a second answering affordance. Never during a sweep.
		const naSugg = isCheck && !sweepActive && !(answerEntry && answerEntry.answer)
			? naSuggestion(step.questionId, s, g.contentAuthoring)
			: null;
		// A revealed, unanswered sub-question is the next answer target
		// (answerCurrentStep retargets pass/fail and literal answers at it) —
		// the card must show the question the next answer will actually land
		// on, or the auditor answers a question they cannot read.
		let followUp = null;
		if (isCheck && !sweepActive && answerEntry && answerEntry.answer && entry && entry.config.subQuestion && subQuestionVisible(step.questionId, g)) {
			const subEntry = questionIndex.get(entry.config.subQuestion.id);
			const subAnswer = g.answers[entry.config.subQuestion.id];
			if (subEntry && !(subAnswer && subAnswer.answer)) followUp = subEntry;
		}
		// An untested answer opens the reason strip on whichever question it
		// answered, the check or its follow-up.
		const notTestedId = (isCheck && !sweepActive) ? notTestedTarget(step, g) : null;
		const notTestedRecord = notTestedId ? g.answers[notTestedId] : null;
		const parentAnswer = (answerEntry && answerEntry.answer) || '';
		const combinationGaps = normaliseCombinationGaps(answerEntry && answerEntry.untestedCombinations);
		const lastActionLabel = lastActionUndoLabel(g.lastAction);
		return {
			stepNumber: idx + 1,
			stepCount: plan.length,
			// The card's progress line, in the panel's stage and check counts.
			position: stepPositionText(plan, idx),
			kind: step ? step.kind : '',
			stageId: (step && step.stageId) || '',
			// The card renders per step type: checks get answer
			// buttons; milestones get the step name, one line of what happens
			// next, and a single Open-the-panel affordance.
			stepType: type,
			questionText: planStepLabel(step),
			// The check's short name, for the one-line bar a very short window
			// collapses the card to; empty off check steps.
			shortName: entry ? shortCheckName(entry) : '',
			// A sweep-active check points at the panel with the sweep notice; the
			// check-only affordances below are all nulled so the card and its
			// keys are inert by construction.
			nextLine: sweepActive ? sweepInertMessage(step)
				: type === 'milestone' ? milestoneCardLine(step, g, s)
					: type === 'review' ? 'In the panel, review the recorded evidence and log what you found – use Open panel above.'
						: '',
			// While a sweep runs, a swept check advertises this so the card and
			// the worker's decoration path branch to the panel-first shape.
			sweepActive,
			// When a follow-up is the answer target, the answer buttons act on
			// IT — so its N/A rule governs, and its text is shown.
			naAllowed: followUp
				? followUp.config.isNaAllowed !== false
				: !!(entry && entry.config.isNaAllowed !== false),
			followUpText: (!sweepActive && followUp) ? followUp.config.text : '',
			answer: (answerEntry && answerEntry.answer) || '',
			// The check's question id (kept for reference; the
			// worker skips guidance decoration while a sweep is active) and the
			// instance strip.
			questionId: isCheck ? step.questionId : '',
			walker: (isCheck && !sweepActive) ? walkerPayload(g, step.questionId) : null,
			// The scan's suggested manual checks on this question and page,
			// worked through and resolved on the card itself.
			manualChecks: manualList ? manualList.items.length : 0,
			// The per-item data behind that count, filtered to the page the card
			// sits on, so the card works through this page's suggested checks
			// and names how many wait on the other sample pages. Only on a check
			// step with its mapped question – null otherwise, like the payload's
			// other check-only fields.
			manualCheckItems: manualList,
			// A failing answer opens the card's detail strip
			// (report wording, captures, this-page tag). The field shows the
			// auditor's own wording and stays empty while the template's
			// wording stands. Suppressed during a sweep.
			failing: !sweepActive && !!(entry && answerEntry && answerEntry.answer === entry.config.failOn),
			wording: wordingIsTyped(answerEntry) ? String(answerEntry.reportText) : '',
			// The one-action undo reaches the card too.
			// Offered only on non-sweep check steps while an undoable action
			// exists; the label names what Undo reverses, mirroring the panel's
			// undo button.
			undo: (isCheck && !sweepActive && g.lastAction)
				? { label: lastActionLabel }
				: null,
			// The reason strip's state while a question on this check is
			// answered untested.
			notTested: notTestedId ? {
				questionId: notTestedId,
				reason: String(notTestedRecord.untestedReason || ''),
				needsReason: answerNeedsReason(notTestedRecord),
			} : null,
			// Combinations not tested, on eligible checks only. `offered` is
			// false once the answer is N/A or untested; recorded gaps
			// still travel so the card can say what is held.
			combinations: (isCheck && !sweepActive && combinationEligible(step.questionId)) ? {
				offered: combinationsApply(parentAnswer),
				browsers: COMBINATION_BROWSERS.slice(),
				assistiveTech: g.atMatrix.slice(),
				gaps: combinationGaps.map(gap => Object.assign({ phrase: combinationPhrase(gap) }, gap)),
			} : null,
			naSuggestion: naSugg ? naSugg.reason : '',
			naPhrase: naSugg ? naSugg.phrase : '',
			// The card's "Tag this page as
			// affected" action only makes sense across a multi-page sample, so
			// every surface reads the sample size and gates the button on it.
			samplePageCount: Array.isArray(s.samplePlan) ? s.samplePlan.length : 0,
			progress: guidedProgress(s),
			// The stage the auditor is inside, counted over that stage's own check
			// steps: the minimal card's one momentum line. Walkthrough-wide counts
			// stay with `progress` and the Full style.
			stageProgress: stageCheckProgress(s, (step && step.stageId) || ''),
			// Two fields only the worker can settle, defaulted here so the payload
			// shape is complete wherever it is read: whether the page in front of
			// the auditor is already tagged as affected for this check's failing
			// answer, and whether the card has been collapsed to its pill.
			pageTagged: false,
			collapsed: false,
			atSafe: g.atSafe,
			// Quiet mode: the card stops pushing announcements
			// into its live regions while this is true.
			quiet: quietMode(g),
		};
	}

	/* Every condition that decides whether the on-page card appears, in one
	   pure predicate the worker calls with what it has read.

	   Keeping them out of the worker's maybeShowCard lets a smoke reach every
	   condition without stubbing the worker. The conditions are:
	   - the panel is closed. The card is the panel-closed surface; the two
	     never show together.
	   - the experimental card setting is explicitly on. The pill uses the
	     same gate as the expanded card.
	   - the panel's active view is the guided walkthrough. The card renders
	     the walkthrough and nothing else, so a session parked in the Scanning
	     view has nothing for it to show.
	   - AT-safe mode is off. (The injection choke point refuses too; this
	     keeps the decision visible here rather than only as a thrown error.)
	   - a walkthrough is actually under way — something answered, or the plan
	     moved past its first step.
	   - the tab is an http(s) page the Scanner may touch.

	   `settings` is the stored panelSettings object, `session` the stored
	   session, and `url` the tab's URL. */
	function shouldShowCard(input) {
		const opts = input || {};
		const settings = opts.settings && typeof opts.settings === 'object' ? opts.settings : {};
		if (opts.panelOpen) return false;
		if (settings.experimentalPageCard !== true) return false;
		if (settings.panelView !== 'guided') return false;
		const session = opts.session || {};
		const g = normaliseGuided(session.guided);
		if (g.atSafe) return false;
		const progress = guidedProgress(session);
		if (!progress.answered && !(g.planIndex > 0)) return false;
		if (!samplePlan.isRecordablePageUrl(opts.url)) return false;
		return true;
	}

	// Walkthrough-wide progress over the plan's check steps (parent questions;
	// sub-questions stay inside their parent's card and are not counted here).
	// Drives the toolbar badge and the resume banner.
	function guidedProgress(session) {
		return countAnsweredChecks(session, () => true);
	}

	// The answered/total pair both progress readings return, over whichever
	// check steps the caller keeps.
	function countAnsweredChecks(session, keep) {
		const s = session || {};
		const g = normaliseGuided(s.guided);
		const checks = buildGuidedPlan(s).filter(step => step.kind === 'check' && keep(step));
		const answered = checks.filter(step => answerComplete(g.answers[step.questionId])).length;
		return { answered, total: checks.length };
	}

	/* The same count narrowed to one stage's check steps. The card's minimal
	   style shows this rather than the walkthrough-wide total: a stage is a
	   goal the auditor can finish in one sitting, and its count moves visibly
	   while the full-audit count barely does. An unknown or empty stage id
	   counts nothing, so a milestone payload carries a zero pair rather than a
	   missing field. */
	function stageCheckProgress(session, stageId) {
		const id = String(stageId || '');
		if (!id) return { answered: 0, total: 0 };
		return countAnsweredChecks(session, step => step.stageId === id);
	}

	return {
		EXCLUDED_STAGES,
		VALID_ANSWERS,
		NOT_TESTED_ANSWER,
		COMBINATION_BROWSERS,
		NOT_TESTED_MEMORY_KEY,
		answerComplete,
		answerNeedsReason,
		notTestedCounts,
		combinationKey,
		combinationPhrase,
		combinationEligible,
		combinationsApply,
		normaliseCombinationGaps,
		normaliseNotTestedMemory,
		rememberInMemory,
		saveUntestedReasonToCurrentStep,
		addCombinationToCurrentStep,
		DETECTOR_STATES,
		applyQuestionPacks,
		appliedQuestionPacks,
		packSourceDocuments,
		applyPackSources,
		guidedStageList,
		questionById,
		criteriaForQuestion,
		relatedCriteriaForQuestion,
		defaultGuided,
		normaliseGuided,
		visibleClusters,
		subQuestionVisible,
		applyAnswer,
		stageProgress,
		answeredCount,
		buildChecklistAnswers,
		authoringCapabilityById,
		setPeopleContent,
		validPeopleContent,
		setContentAuthoring,
		peopleCanAddAnswer,
		setPeopleCanAddAnswer,
		detectedAuthoringSignals,
		checkContext,
		detectorAssessment,
		clusterDetectorAssessment,
		detectionDisposition,
		elementPhrase,
		elementPhrasesAreMass,
		naSuggestion,
		quickNaWording,
		quickNa,
		authoringPrompt,
		suggestedScanElements,
		buildGuidedPlan,
		stepType,
		hasSample,
		openingPanelView,
		sampleFullyScanned,
		sampleCanCompare,
		milestoneCardLine,
		stepInertMessage,
		stepSweepActive,
		sweepInertMessage,
		checkTaxonomy,
		stageStream,
		stageQuestionIds,
		stageReviewEvidence,
		consistencyTitleFlags,
		consistencyReviewFlags,
		CONSISTENCY_TITLE_QUESTION_ID,
		DEFAULT_AT_MATRIX,
		AT_TOOL_OPTIONS,
		applyPackAssistiveTechnologies,
		setAtMatrix,
		quietMode,
		planStepLabel,
		stepPositionText,
		clampPlanIndex,
		setPlanIndex,
		checkStepComplete,
		failingAnswerHasGap,
		nextUnansweredCheckIndex,
		nextForwardIndex,
		answerQuestion,
		answerCurrentStep,
		saveWordingToCurrentStep,
		wordingIsTyped,
		wordingPatch,
		wordingDraftReplaceable,
		draftAuditorNote,
		applyWordingDraft,
		applyEvidenceToCurrentStep,
		undoLastAction,
		lastActionUndoLabel,
		recordTargets,
		filterRecordTargets,
		recordTargetChecks,
		recordForCheck,
		recordFollowUp,
		shortCheckName,
		RECORD_ANSWERS,
		guidedProgress,
		stageCheckProgress,
		unresolvedManualCheckCount,
		reviewPendingLine,
		manualChecksFor,
		isUndecidedReview,
		occurrenceLabel,
		occurrenceEvidence,
		sampleScopeTargets,
		resolveReviewItem,
		markRestNoIssue,
		undoMarkRest,
		reviewUndoFor,
		reviewUndoScopeKey,
		manualCheckItemsFor,
		cardPayload,
		shouldShowCard,
		pageCursor,
		movePageCursor,
		walkerTypesForQuestion,
		elementCursor,
		setElementCursor,
		clearElementCursor,
		walkerPayload,
		sweepableStage,
		sweepQuestionIds,
		sweepState,
		startSweep,
		cancelSweep,
		moveSweepPage,
		setSweepTick,
		sweepTickLabels,
		sweepReviewExampleWording,
		sweepProposals,
		applySweepProposals,
		failingDetailGap,
	};
}));
