/* Auditpad Workbench — question pack composition.
   A question pack is a layer document that reshapes the shared question
   bank for one organisation or one audit: add a namespaced question,
   remove a bank question, or reword one in the organisation's own voice.
   Packs follow the profile layer rules exactly — validated whole before
   any operation applies, refused loudly when invalid, at most one
   document per layer, composed bank → organisation → audit — and they
   compose at load only: the bank files are never edited per institution.
   Customisation is unrestricted, honesty is not. Additions carry their
   own authority (never normative — a pack cannot claim WCAG conformance
   weight for its own checks); removals prune the effective
   criterion ↔ question mapping so a criterion left without a question
   re-surfaces through the statement's not-assessed machinery; rewording
   keeps the id, mapping, authority and stored answers stable.
   This file serves both products: the Workbench loads it after
   question-bank.js and workbench-utils.js, and the Scanner ships a
   byte-identical mirror at extension/shared/workbench-question-pack.js
   (an extension can only load files inside its own directory) where the
   criterion catalogue comes from wcag.js instead of workbench-utils.js.
   extension/tests/smoke_question_bank_sync.js fails if the copies
   drift — after editing this file, copy it over the mirror. UMD:
   browser global `WorkbenchQuestionPack`, module in Node
   (tests/js/smoke_question_packs.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		let catalogue;
		try { catalogue = require('./workbench-utils.js'); } catch (error) { catalogue = require('./wcag.js'); }
		module.exports = factory(require('./question-bank.js'), catalogue);
	} else {
		root.WorkbenchQuestionPack = factory(root.AuditQuestionBank, root.WorkbenchUtils || root.ScannerWcag);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (AuditQuestionBank, criterionCatalogue) {
	'use strict';

	// The catalogue arrives as WorkbenchUtils (wcagCriteria) in the
	// Workbench and as ScannerWcag (WCAG_CRITERIA) in the Scanner — the
	// same codes and display text, mirrored by contract.
	const wcagCriteria = criterionCatalogue
		&& (criterionCatalogue.wcagCriteria || criterionCatalogue.WCAG_CRITERIA);
	if (!AuditQuestionBank || !wcagCriteria) {
		throw new Error('workbench-question-pack.js needs question-bank.js and a WCAG criterion catalogue loaded first');
	}

	const PACK_SCHEMA = 'fettle-question-pack';
	const PACK_SCHEMA_VERSION = 1;
	// Precedence order, least to most specific. The shared question bank is
	// not a document: it is always present underneath.
	const PACK_LAYERS = Object.freeze(['organisation', 'audit']);

	// `description` is optional and carries the pack's provenance – who
	// authored it and which published source its checks come from – so an
	// adopter can cite it. It is metadata only: no operation reads it.
	const DOCUMENT_KEYS = Object.freeze(['schema', 'schemaVersion', 'layer', 'id', 'version', 'description', 'operations']);
	const OPERATION_TYPES = Object.freeze(['add', 'remove', 'reword']);
	const REWORD_FIELDS = Object.freeze(['text', 'tip', 'heading', 'shortName', 'passText']);
	// A short name labels a check where the full question is too long to
	// read – a button that saves to the check, a status line naming it – so
	// it is held to the length of the names ScannerGuided.shortCheckName
	// derives for a check without one: at most SHORT_NAME_MAX_WORDS words,
	// on one line, with a character cap so one long word cannot fill a
	// button. A check without one keeps the derived name.
	const SHORT_NAME_MAX_WORDS = 8;
	const SHORT_NAME_MAX_LENGTH = 60;
	// A pack's own new checks are namespaced (qx-<org>-…) so they can never
	// collide with the shared bank – whose ids start q-/s-/p1- – or with
	// another pack. A pack may also carry a check the shared bank once owned,
	// under its original q-p<n>-… id, so answers already stored against that
	// id still bind when the pack is composed. Composition refuses the
	// addition if the bank, or an earlier pack layer, still holds the id.
	const ADDED_ID_PATTERN = /^qx-[a-z0-9]+(-[a-z0-9]+)+$/;
	const RESTORED_ID_PATTERN = /^q-p[1-5]-[a-z0-9]+(-[a-z0-9]+)*$/;

	// True for an id a pack may carry: its own qx-<organisation>-… id, or the
	// q-p<n>-… id of a shared-bank check. Merge-import keeps an exported
	// answer only when its id passes this, so a pack's checks and the
	// answers imported for them follow one grammar.
	function isQuestionId(id) {
		return typeof id === 'string' && (ADDED_ID_PATTERN.test(id) || RESTORED_ID_PATTERN.test(id));
	}
	// The authorities a pack may claim for its own checks. Normative WCAG
	// and jurisdictional practice are external authorities the bank alone
	// asserts; an added check defaults to organisation policy.
	const ADDED_CATEGORIES = Object.freeze(['organisation-policy', 'usability-guidance', 'workflow-preference']);
	const DEFAULT_ADDED_CATEGORY = 'organisation-policy';
	const CATEGORY_SOURCES = Object.freeze({
		'organisation-policy': 'organisation-profile',
		'usability-guidance': 'accessibility-usability-practice',
		'workflow-preference': 'fettle-workflow',
	});
	const QUESTION_KEYS = Object.freeze([
		'id', 'text', 'tip', 'heading', 'failOn', 'isNaAllowed', 'allowImage',
		'screenshotRequired', 'criteria', 'passText', 'category', 'shortName',
		// Evidence-shape fields, carried so a check moved out of the bank
		// keeps the recording surfaces it was authored with.
		'reportPrompt', 'relevantElements', 'allowBrowserImpact',
		'needsBrowserConsistencyCheck', 'structuredDetails', 'conditionalInput',
	]);
	const CONDITIONAL_INPUT_KEYS = Object.freeze(['id', 'label', 'type', 'options']);
	const CONDITIONAL_INPUT_TYPES = Object.freeze(['datalist']);
	const CRITERION_CODES = new Set(wcagCriteria.map(entry => entry.value));

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	function isFilledString(value) {
		return typeof value === 'string' && value.trim() !== '';
	}

	function checkOptionalString(value, label, errors) {
		if (value !== undefined && !isFilledString(value)) errors.push(`${label} must be a non-empty string when set`);
	}

	function checkOptionalBoolean(value, label, errors) {
		if (value !== undefined && typeof value !== 'boolean') errors.push(`${label} must be a boolean when set`);
	}

	// A pack changes wording, never markup: the renderers escape what they
	// insert, and a pack carrying angle brackets is either a mistake or an
	// attempt to reach the page, so the document is refused whole rather
	// than quietly rendered as literal text.
	function checkNoMarkup(value, label, errors) {
		if (typeof value === 'string' && /[<>]/.test(value)) {
			errors.push(`${label} must be plain wording without < or >`);
		}
	}

	function checkShortName(value, label, errors) {
		if (value === undefined) return;
		if (typeof value !== 'string' || !value.trim()) {
			errors.push(`${label} must be a non-empty string when set`);
			return;
		}
		if (!/^\S+( \S+)*$/.test(value)) {
			errors.push(`${label} must be one line of words separated by single spaces, with no space at either end`);
		}
		if (value.trim().split(/\s+/).length > SHORT_NAME_MAX_WORDS) {
			errors.push(`${label} must be at most ${SHORT_NAME_MAX_WORDS} words`);
		}
		if (value.length > SHORT_NAME_MAX_LENGTH) {
			errors.push(`${label} must be at most ${SHORT_NAME_MAX_LENGTH} characters`);
		}
		checkNoMarkup(value, label, errors);
	}

	function validateStructuredDetails(value, errors) {
		if (value === undefined) return;
		if (!Array.isArray(value) || !value.length) {
			errors.push('question structuredDetails must be a non-empty array when set');
			return;
		}
		const seen = new Set();
		value.forEach(entry => {
			if (!isObject(entry)) {
				errors.push('each structuredDetails entry must be an object');
				return;
			}
			Object.keys(entry).forEach(key => {
				if (!['id', 'text'].includes(key)) errors.push(`unknown structuredDetails field: ${key}`);
			});
			if (!isFilledString(entry.id)) errors.push('each structuredDetails entry must have a non-empty id');
			else if (seen.has(entry.id)) errors.push(`structuredDetails contain a duplicate id: ${entry.id}`);
			else seen.add(entry.id);
			if (!isFilledString(entry.text)) errors.push('each structuredDetails entry must have non-empty text');
			checkNoMarkup(entry.text, 'a structuredDetails text', errors);
		});
	}

	function validateConditionalInput(value, errors) {
		if (value === undefined) return;
		if (!isObject(value)) {
			errors.push('question conditionalInput must be an object when set');
			return;
		}
		Object.keys(value).forEach(key => {
			if (!CONDITIONAL_INPUT_KEYS.includes(key)) errors.push(`unknown conditionalInput field: ${key}`);
		});
		if (!isFilledString(value.id)) errors.push('a conditionalInput must have a non-empty id');
		if (!isFilledString(value.label)) errors.push('a conditionalInput must have a non-empty label');
		checkNoMarkup(value.label, 'a conditionalInput label', errors);
		if (!CONDITIONAL_INPUT_TYPES.includes(value.type)) {
			errors.push(`a conditionalInput type must be one of: ${CONDITIONAL_INPUT_TYPES.join(', ')}`);
		}
		if (!Array.isArray(value.options) || !value.options.length || value.options.some(option => !isFilledString(option))) {
			errors.push('a conditionalInput must offer a non-empty list of option strings');
		}
	}

	function validateAddedQuestion(question, errors) {
		if (!isObject(question)) {
			errors.push('an add operation must supply a question object');
			return;
		}
		Object.keys(question).forEach(key => {
			if (!QUESTION_KEYS.includes(key)) errors.push(`unknown question field: ${key}`);
		});
		const addedId = String(question.id || '');
		if (!isQuestionId(addedId)) {
			errors.push('an added question id must be namespaced qx-<organisation>-<name>, or the q-p<n>-<name> id of a check the shared bank once carried, in lower case');
		}
		if (!isFilledString(question.text)) errors.push('an added question must have non-empty text');
		checkNoMarkup(question.text, 'an added question text', errors);
		if (question.failOn !== 'yes' && question.failOn !== 'no') errors.push('an added question must set failOn to "yes" or "no"');
		checkOptionalString(question.tip, 'question tip', errors);
		checkOptionalString(question.heading, 'question heading', errors);
		checkNoMarkup(question.tip, 'a question tip', errors);
		checkNoMarkup(question.heading, 'a question heading', errors);
		checkShortName(question.shortName, 'question shortName', errors);
		checkOptionalString(question.passText, 'question passText', errors);
		checkOptionalString(question.reportPrompt, 'question reportPrompt', errors);
		checkOptionalBoolean(question.isNaAllowed, 'question isNaAllowed', errors);
		checkOptionalBoolean(question.allowImage, 'question allowImage', errors);
		checkOptionalBoolean(question.screenshotRequired, 'question screenshotRequired', errors);
		checkOptionalBoolean(question.allowBrowserImpact, 'question allowBrowserImpact', errors);
		checkOptionalBoolean(question.needsBrowserConsistencyCheck, 'question needsBrowserConsistencyCheck', errors);
		if (question.relevantElements !== undefined
			&& (!Array.isArray(question.relevantElements) || !question.relevantElements.length
				|| question.relevantElements.some(entry => !isFilledString(entry)))) {
			errors.push('question relevantElements must be a non-empty array of names when set');
		}
		validateStructuredDetails(question.structuredDetails, errors);
		validateConditionalInput(question.conditionalInput, errors);
		if (question.criteria !== undefined) {
			if (!Array.isArray(question.criteria) || !question.criteria.length) {
				errors.push('question criteria must be a non-empty array when set');
			} else {
				question.criteria.forEach(code => {
					if (!CRITERION_CODES.has(String(code))) errors.push(`question criteria contain an unknown WCAG criterion: ${String(code)}`);
				});
			}
		}
		if (question.category !== undefined && !ADDED_CATEGORIES.includes(question.category)) {
			errors.push(`question category must be one of: ${ADDED_CATEGORIES.join(', ')} – a pack cannot claim normative or jurisdictional authority`);
		}
	}

	function validateOperation(operation, errors) {
		if (!isObject(operation)) {
			errors.push('each operation must be an object');
			return;
		}
		if (!OPERATION_TYPES.includes(operation.op)) {
			errors.push(`operation op must be one of: ${OPERATION_TYPES.join(', ')}`);
			return;
		}
		if (operation.op === 'remove') {
			Object.keys(operation).forEach(key => {
				if (!['op', 'questionId'].includes(key)) errors.push(`unknown remove field: ${key}`);
			});
			if (!isFilledString(operation.questionId)) errors.push('a remove operation must name a questionId');
			return;
		}
		if (operation.op === 'reword') {
			Object.keys(operation).forEach(key => {
				if (!['op', 'questionId', ...REWORD_FIELDS].includes(key)) errors.push(`unknown reword field: ${key}`);
			});
			if (!isFilledString(operation.questionId)) errors.push('a reword operation must name a questionId');
			REWORD_FIELDS.filter(field => field !== 'shortName')
				.forEach(field => checkOptionalString(operation[field], `reword ${field}`, errors));
			REWORD_FIELDS.filter(field => field !== 'shortName')
				.forEach(field => checkNoMarkup(operation[field], `a reword ${field}`, errors));
			checkShortName(operation.shortName, 'reword shortName', errors);
			if (!REWORD_FIELDS.some(field => operation[field] !== undefined)) {
				errors.push(`a reword operation must set at least one of: ${REWORD_FIELDS.join(', ')}`);
			}
			return;
		}
		Object.keys(operation).forEach(key => {
			if (!['op', 'section', 'after', 'question'].includes(key)) errors.push(`unknown add field: ${key}`);
		});
		if (!isFilledString(operation.section)) errors.push('an add operation must name a section');
		checkOptionalString(operation.after, 'add after', errors);
		validateAddedQuestion(operation.question, errors);
	}

	// Whole-document validation, shape only. Whether each operation's target
	// exists is composition context – composeQuestionPacks checks that with
	// equally loud errors, because it depends on the layers underneath.
	function validatePackDocument(document) {
		const errors = [];
		const value = isObject(document) ? document : null;
		if (!value) return { ok: false, errors: ['a question pack document must be an object'] };
		if (value.schema !== PACK_SCHEMA) errors.push(`schema must be "${PACK_SCHEMA}"`);
		if (value.schemaVersion !== PACK_SCHEMA_VERSION) errors.push(`schemaVersion must be ${PACK_SCHEMA_VERSION}`);
		if (!PACK_LAYERS.includes(value.layer)) errors.push(`layer must be one of: ${PACK_LAYERS.join(', ')}`);
		if (!isFilledString(value.id)) errors.push('id must be a non-empty string');
		if (!Number.isInteger(value.version) || value.version < 1) errors.push('version must be a positive integer');
		checkOptionalString(value.description, 'description', errors);
		Object.keys(value).forEach(key => {
			if (!DOCUMENT_KEYS.includes(key)) errors.push(`unknown document field: ${key}`);
		});
		if (!Array.isArray(value.operations) || !value.operations.length) {
			errors.push('operations must be a non-empty array');
			return { ok: !errors.length, errors };
		}
		value.operations.forEach((operation, index) => {
			const operationErrors = [];
			validateOperation(operation, operationErrors);
			operationErrors.forEach(message => errors.push(`operation ${index + 1}: ${message}`));
		});
		return { ok: !errors.length, errors };
	}

	// ---- Composition ----

	function cloneQuestion(question) {
		const copy = Object.assign({}, question);
		if (question.subQuestion) copy.subQuestion = Object.assign({}, question.subQuestion);
		return copy;
	}

	// Mutable working state: checklist sections of cloned questions, plus an
	// id index into them so operations resolve targets in one step.
	function createWorkingSet() {
		const sections = {};
		const index = new Map();
		Object.entries(AuditQuestionBank.checklistConfig).forEach(([sectionId, questions]) => {
			sections[sectionId] = questions.map(question => {
				const copy = cloneQuestion(question);
				index.set(copy.id, { question: copy, sectionId, parent: null });
				if (copy.subQuestion) index.set(copy.subQuestion.id, { question: copy.subQuestion, sectionId, parent: copy });
				return copy;
			});
		});
		return { sections, index };
	}

	function applyRemove(working, operation, removedIds, rewordedIds, added, errors) {
		const target = working.index.get(operation.questionId);
		if (!target) {
			errors.push(`remove: no question "${operation.questionId}" in the question set at this layer`);
			return;
		}
		if (target.question.type) {
			errors.push(`remove: "${operation.questionId}" is a workflow surface, not a question, and cannot be removed`);
			return;
		}
		// Removing a question a lower pack layer added takes it out of the
		// addition record rather than the bank filters – it was never a bank
		// question, so no bank structure needs to forget it.
		const markRemoved = id => {
			rewordedIds.delete(id);
			if (added.has(id)) added.delete(id);
			else removedIds.add(id);
		};
		if (target.parent) {
			delete target.parent.subQuestion;
		} else {
			working.sections[target.sectionId] = working.sections[target.sectionId].filter(question => question.id !== operation.questionId);
			if (target.question.subQuestion) {
				working.index.delete(target.question.subQuestion.id);
				markRemoved(target.question.subQuestion.id);
			}
		}
		working.index.delete(operation.questionId);
		markRemoved(operation.questionId);
	}

	function applyReword(working, operation, rewordedIds, errors) {
		const target = working.index.get(operation.questionId);
		if (!target) {
			errors.push(`reword: no question "${operation.questionId}" in the question set at this layer`);
			return;
		}
		if (target.question.type) {
			errors.push(`reword: "${operation.questionId}" is a workflow surface, not a question, and cannot be reworded`);
			return;
		}
		if (target.parent && operation.heading !== undefined) {
			errors.push(`reword: "${operation.questionId}" is a sub-question and has no heading`);
			return;
		}
		REWORD_FIELDS.forEach(field => {
			if (operation[field] !== undefined) target.question[field] = operation[field];
		});
		// A short name names the question it was written for: reworded text
		// without a short name of its own takes the name derived from it.
		if (operation.text !== undefined && operation.shortName === undefined) delete target.question.shortName;
		rewordedIds.add(operation.questionId);
	}

	function applyAdd(working, operation, added, errors) {
		const question = operation.question;
		if (working.index.has(question.id) || added.has(question.id)) {
			errors.push(`add: a question with id "${question.id}" already exists in the question set`);
			return;
		}
		const section = working.sections[operation.section];
		if (!section) {
			errors.push(`add: no checklist section "${operation.section}" – sections are defined by the question bank`);
			return;
		}
		// Sections that carry only workflow surfaces (the automated finding
		// logger, the summary steps) have no place in the guided flow for a
		// pack question to appear – a check added there would be invisible
		// to a guided audit, which is exactly the silence packs must never
		// create.
		if (!AuditQuestionBank.checklistConfig[operation.section].some(entry => entry && entry.failOn)) {
			errors.push(`add: section "${operation.section}" carries no checklist questions, so a pack question added there would never appear in a guided audit`);
			return;
		}
		const copy = {
			id: question.id,
			text: question.text,
			failOn: question.failOn,
		};
		if (question.heading !== undefined) copy.heading = question.heading;
		if (question.tip !== undefined) copy.tip = question.tip;
		if (question.shortName !== undefined) copy.shortName = question.shortName;
		if (question.isNaAllowed !== undefined) copy.isNaAllowed = question.isNaAllowed;
		if (question.allowImage !== undefined) copy.allowImage = question.allowImage;
		if (question.screenshotRequired !== undefined) copy.screenshotRequired = question.screenshotRequired;
		if (question.passText !== undefined) copy.passText = question.passText;
		if (question.reportPrompt !== undefined) copy.reportPrompt = question.reportPrompt;
		if (question.allowBrowserImpact !== undefined) copy.allowBrowserImpact = question.allowBrowserImpact;
		if (question.needsBrowserConsistencyCheck !== undefined) copy.needsBrowserConsistencyCheck = question.needsBrowserConsistencyCheck;
		if (question.relevantElements !== undefined) copy.relevantElements = question.relevantElements.slice();
		if (question.structuredDetails !== undefined) {
			copy.structuredDetails = question.structuredDetails.map(entry => Object.assign({}, entry));
		}
		if (question.conditionalInput !== undefined) {
			copy.conditionalInput = Object.assign({}, question.conditionalInput, {
				options: question.conditionalInput.options.slice(),
			});
		}
		const category = question.category || DEFAULT_ADDED_CATEGORY;
		copy.contentAuthority = AuditQuestionBank.createAuthorityMetadata({
			category,
			authority: AuditQuestionBank.CATEGORY_AUTHORITY[category],
			source: CATEGORY_SOURCES[category],
		});
		if (operation.after !== undefined) {
			const position = section.findIndex(entry => entry.id === operation.after);
			if (position === -1) {
				errors.push(`add: "${operation.after}" is not in section "${operation.section}", so "${question.id}" has no position`);
				return;
			}
			section.splice(position + 1, 0, copy);
		} else {
			section.push(copy);
		}
		working.index.set(copy.id, { question: copy, sectionId: operation.section, parent: null });
		added.set(copy.id, { criteria: Array.isArray(question.criteria) ? question.criteria.map(String) : [] });
	}

	function filterIds(ids, removedIds) {
		return ids.filter(id => !removedIds.has(id));
	}

	// The composed counterparts of every bank structure that names question
	// ids: removals disappear from each of them, so no surface can show or
	// count a question the pack removed. Additions join the linear checklist
	// and the mappings only; nothing here places them in the guided flow.
	function deriveEffective(working, removedIds, added) {
		const checklistConfig = {};
		Object.entries(working.sections).forEach(([sectionId, questions]) => {
			checklistConfig[sectionId] = questions.slice();
		});

		const links = {};
		Object.entries(AuditQuestionBank.criterionLinkKinds).forEach(([criterion, kinds]) => {
			links[criterion] = Object.fromEntries(Object.entries(kinds).filter(([id]) => !removedIds.has(id)));
		});
		added.forEach((record, id) => {
			record.criteria.forEach(criterion => {
				if (!links[criterion]) links[criterion] = {};
				links[criterion][id] = 'decides';
			});
		});

		const checkAuthorityMap = {};
		Object.entries(AuditQuestionBank.CHECK_AUTHORITY).forEach(([id, metadata]) => {
			if (!removedIds.has(id)) checkAuthorityMap[id] = metadata;
		});
		added.forEach((record, id) => {
			checkAuthorityMap[id] = working.index.get(id).question.contentAuthority;
		});

		const guidedStages = AuditQuestionBank.guidedStages.map(stage => Object.assign({}, stage, {
			entries: stage.entries
				.map(entry => {
					if (entry.kind === 'question') return removedIds.has(entry.id) ? null : entry;
					if (entry.kind === 'revisit') {
						const ids = filterIds(entry.ids, removedIds);
						return ids.length ? Object.assign({}, entry, { ids }) : null;
					}
					return entry;
				})
				.filter(Boolean),
		}));

		const filterClusters = clusters => clusters
			.map(cluster => Object.assign({}, cluster, { ids: filterIds(cluster.ids, removedIds) }))
			.filter(cluster => cluster.ids.length);
		const visualClusters = filterClusters(AuditQuestionBank.visualClusters);
		const keyboardClusters = filterClusters(AuditQuestionBank.keyboardClusters);
		const formsClusters = filterClusters(AuditQuestionBank.formsClusters);
		const assistiveTechClusters = filterClusters(AuditQuestionBank.assistiveTechClusters);
		const clustersByScan = {
			visual: visualClusters,
			keyboard: keyboardClusters,
			forms: formsClusters,
			assistiveTech: assistiveTechClusters,
		};
		const scanConfigs = {};
		Object.entries(AuditQuestionBank.scanConfigs).forEach(([scanId, config]) => {
			const clusters = clustersByScan[scanId];
			const clusterIds = new Set(clusters.map(cluster => cluster.id));
			scanConfigs[scanId] = Object.assign({}, config, {
				clusters,
				defaultActive: config.defaultActive.filter(id => clusterIds.has(id)),
			});
		});

		// ---- Guided placement of added questions ----
		// The composed checklist order drives the guided flow too: an added
		// question appears beside its checklist neighbours, in whichever
		// guided container – scan cluster or stage question entry – hosts
		// them. Walking each section keeps chained additions together, and
		// an addition whose anchor was itself removed lands in the
		// anchor's place.
		const clusterLists = [visualClusters, keyboardClusters, formsClusters, assistiveTechClusters];
		function guidedLocation(questionId) {
			for (const clusters of clusterLists) {
				for (const cluster of clusters) {
					const index = cluster.ids.indexOf(questionId);
					if (index !== -1) return { kind: 'cluster', ids: cluster.ids, index };
				}
			}
			for (const stage of guidedStages) {
				const index = stage.entries.findIndex(entry => entry.kind === 'question' && entry.id === questionId);
				if (index !== -1) return { kind: 'stage', entries: stage.entries, index };
			}
			return null;
		}
		function insertIntoGuided(location, questionId, afterAnchor) {
			const position = location.index + (afterAnchor ? 1 : 0);
			if (location.kind === 'cluster') location.ids.splice(position, 0, questionId);
			else location.entries.splice(position, 0, { kind: 'question', id: questionId });
		}
		// Fallback for a section whose bank questions were all removed: the
		// addition joins the end of the stage that hosted the section in the
		// bank, so a fully replaced section still reaches the guided flow.
		function bankHostStage(sectionId) {
			const bankIds = new Set(AuditQuestionBank.checklistConfig[sectionId]
				.filter(entry => entry && entry.failOn).map(entry => entry.id));
			for (const stage of AuditQuestionBank.guidedStages) {
				for (const entry of stage.entries) {
					if (entry.kind === 'question' && bankIds.has(entry.id)) return stage.id;
					if (entry.kind === 'scan' || entry.kind === 'page-scan') {
						const scanId = entry.kind === 'page-scan' ? 'visual' : entry.scanId;
						const clusters = AuditQuestionBank.scanConfigs[scanId] && AuditQuestionBank.scanConfigs[scanId].clusters;
						if (clusters && clusters.some(cluster => cluster.ids.some(id => bankIds.has(id)))) return stage.id;
					}
				}
			}
			return null;
		}
		Object.entries(checklistConfig).forEach(([sectionId, questions]) => {
			questions.forEach((question, position) => {
				if (!added.has(question.id)) return;
				for (let index = position - 1; index >= 0; index--) {
					const location = guidedLocation(questions[index].id);
					if (location) { insertIntoGuided(location, question.id, true); return; }
				}
				for (let index = position + 1; index < questions.length; index++) {
					const location = guidedLocation(questions[index].id);
					if (location) { insertIntoGuided(location, question.id, false); return; }
				}
				const stageId = bankHostStage(sectionId);
				const stage = guidedStages.find(entry => entry.id === stageId);
				if (stage) stage.entries.push({ kind: 'question', id: question.id });
			});
		});

		const elementTypes = AuditQuestionBank.elementTypes.map(type =>
			Object.assign({}, type, { questions: filterIds(type.questions, removedIds) }));

		const authoringCapabilities = AuditQuestionBank.authoringCapabilities.map(capability =>
			Object.assign({}, capability, {
				questions: capability.questions.filter(entry => !removedIds.has(entry.id)),
			}));

		return Object.assign({}, AuditQuestionBank, {
			checklistConfig,
			...AuditQuestionBank.criterionLinks(links),
			CHECK_AUTHORITY: checkAuthorityMap,
			checkAuthority: id => checkAuthorityMap[String(id || '')] || null,
			validateAuthorityCoverage: (config, metadata) =>
				AuditQuestionBank.validateAuthorityCoverage(config || checklistConfig, metadata || checkAuthorityMap),
			guidedStages,
			visualClusters,
			keyboardClusters,
			formsClusters,
			assistiveTechClusters,
			scanConfigs,
			elementTypes,
			authoringCapabilities,
		});
	}

	// Compose zero, one or two pack documents over the shared bank. With no
	// documents the bank itself is the effective set – byte-for-byte the
	// uncustomised product. Any invalid document, unknown target or id
	// collision refuses the whole composition: a mis-specified pack must
	// never silently fall back to a question set that claims to be the
	// organisation's.
	function composeQuestionPacks(documents) {
		const input = Array.isArray(documents) ? documents : [];
		const errors = [];
		const byLayer = new Map();
		input.forEach((document, index) => {
			const result = validatePackDocument(document);
			if (!result.ok) {
				result.errors.forEach(message => errors.push(`document ${index + 1}: ${message}`));
				return;
			}
			if (byLayer.has(document.layer)) {
				errors.push(`document ${index + 1}: duplicate ${document.layer} layer (already supplied by ${byLayer.get(document.layer).id})`);
				return;
			}
			byLayer.set(document.layer, document);
		});
		if (errors.length) return { ok: false, errors };

		if (!byLayer.size) {
			return {
				ok: true,
				effective: AuditQuestionBank,
				packs: [],
				removedQuestionIds: [],
				addedQuestionIds: [],
				rewordedQuestionIds: [],
			};
		}

		const working = createWorkingSet();
		const removedIds = new Set();
		const rewordedIds = new Set();
		const added = new Map();
		const packs = [];
		PACK_LAYERS.forEach(layer => {
			const document = byLayer.get(layer);
			if (!document) return;
			document.operations.forEach((operation, index) => {
				const operationErrors = [];
				if (operation.op === 'remove') applyRemove(working, operation, removedIds, rewordedIds, added, operationErrors);
				else if (operation.op === 'reword') applyReword(working, operation, rewordedIds, operationErrors);
				else applyAdd(working, operation, added, operationErrors);
				operationErrors.forEach(message => errors.push(`${layer} pack ${document.id}, operation ${index + 1}: ${message}`));
			});
			packs.push({
				layer,
				id: document.id,
				version: document.version,
				operationCount: document.operations.length,
			});
		});
		if (errors.length) return { ok: false, errors };

		return {
			ok: true,
			effective: deriveEffective(working, removedIds, added),
			packs: packs.map(entry => Object.freeze(entry)),
			removedQuestionIds: Array.from(removedIds),
			addedQuestionIds: Array.from(added.keys()),
			rewordedQuestionIds: Array.from(rewordedIds),
		};
	}

	return {
		PACK_SCHEMA,
		PACK_SCHEMA_VERSION,
		PACK_LAYERS,
		SHORT_NAME_MAX_WORDS,
		SHORT_NAME_MAX_LENGTH,
		isQuestionId,
		validatePackDocument,
		composeQuestionPacks,
	};
}));
