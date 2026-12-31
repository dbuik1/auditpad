/* Auditpad Workbench — question pack editor logic.
   The pure half of the in-app pack editor: a draft model over the fettle-question-pack
   document format, round-tripped losslessly so the editor writes packs
   without ever becoming a second source of truth — the JSON file stays
   the only thing an organisation ships, and the Workbench still applies
   packs only at load through the host page. Validation and preview
   delegate to the same composition module the Workbench and Scanner
   run, so the editor can never bless a pack the products would refuse.
   Loads after question-bank.js, workbench-utils.js and
   workbench-question-pack.js. UMD: browser global `WorkbenchPackEditor`,
   module in Node (tests/js/smoke_pack_editor.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./question-bank.js'), require('./workbench-question-pack.js'), require('./workbench-utils.js'));
	} else {
		root.WorkbenchPackEditor = factory(root.AuditQuestionBank, root.WorkbenchQuestionPack, root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (AuditQuestionBank, WorkbenchQuestionPack, WorkbenchUtils) {
	'use strict';

	if (!AuditQuestionBank || !WorkbenchQuestionPack || !WorkbenchUtils) {
		throw new Error('workbench-pack-editor.js needs question-bank.js, workbench-question-pack.js and workbench-utils.js loaded first');
	}

	const clone = WorkbenchUtils.clone;

	function emptyDraft() {
		return { id: '', layer: 'organisation', version: 1, operations: [] };
	}

	// A draft is the document minus its schema envelope. Only a document
	// the composition module accepts becomes a draft, so the editor never
	// holds state it could not write back out.
	function draftFromDocument(document) {
		const result = WorkbenchQuestionPack.validatePackDocument(document);
		if (!result.ok) return { ok: false, errors: result.errors };
		return {
			ok: true,
			draft: {
				id: document.id,
				layer: document.layer,
				version: document.version,
				description: document.description,
				operations: clone(document.operations),
			},
		};
	}

	function documentFromDraft(draft) {
		const value = draft && typeof draft === 'object' ? draft : emptyDraft();
		const result = {
			schema: WorkbenchQuestionPack.PACK_SCHEMA,
			schemaVersion: WorkbenchQuestionPack.PACK_SCHEMA_VERSION,
			layer: value.layer,
			id: String(value.id || '').trim(),
			version: value.version,
		};
		// Provenance is optional metadata; an absent one must not become an
		// empty string, which the document schema refuses.
		if (value.description !== undefined) result.description = value.description;
		result.operations = clone(Array.isArray(value.operations) ? value.operations : []);
		return result;
	}

	// Validate the draft exactly as the products will, and preview its
	// honesty consequences: what changes, and which criteria the composed
	// set leaves without a question.
	function validateDraft(draft) {
		const result = WorkbenchQuestionPack.composeQuestionPacks([documentFromDraft(draft)]);
		if (!result.ok) return { ok: false, errors: result.errors };
		const notAssessedCriteria = Object.entries(result.effective.criterionQuestionMap)
			.filter(([criterion, ids]) => !ids.some(id => result.effective.linkKind(criterion, id) !== 'related'))
			.map(([criterion]) => criterion);
		return {
			ok: true,
			packs: result.packs,
			removedQuestionIds: result.removedQuestionIds,
			addedQuestionIds: result.addedQuestionIds,
			rewordedQuestionIds: result.rewordedQuestionIds,
			notAssessedCriteria,
		};
	}

	function serialiseDraft(draft) {
		return JSON.stringify(documentFromDraft(draft), null, '\t') + '\n';
	}

	// ---- Option lists for the editor's controls ----

	// Sections a pack may add into: those carrying checklist questions.
	function sectionOptions() {
		return Object.entries(AuditQuestionBank.checklistConfig)
			.filter(([, questions]) => questions.some(question => question && question.failOn))
			.map(([sectionId]) => sectionId);
	}

	// Trim to a readable length. The editor names questions by what they
	// ask, and a full question sentence is longer than a picker row or an
	// operation line can carry.
	function shortText(value, max) {
		const clean = String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
		if (!max || clean.length <= max) return clean;
		return clean.slice(0, max - 1).trimEnd() + '…';
	}

	// The bank prints a heading once and lets the questions beneath it
	// inherit it, so the heading in force is carried down the section the
	// same way the checklist renders it.
	function buildIndex() {
		const index = new Map();
		Object.entries(AuditQuestionBank.checklistConfig).forEach(([sectionId, questions]) => {
			let heading = '';
			(questions || []).forEach(question => {
				if (!question) return;
				if (question.heading) heading = String(question.heading);
				if (!question.failOn) return;
				index.set(question.id, {
					id: question.id,
					sectionId,
					heading,
					text: String(question.text || ''),
					subQuestion: false,
				});
				if (question.subQuestion && question.subQuestion.id) {
					index.set(question.subQuestion.id, {
						id: question.subQuestion.id,
						sectionId,
						heading,
						text: String(question.subQuestion.text || ''),
						subQuestion: true,
					});
				}
			});
		});
		return index;
	}

	// Cached against the bank object itself, so a rebuilt bank rebuilds the index.
	let indexCache = null;
	let indexCacheSource = null;
	function questionIndex() {
		if (indexCacheSource !== AuditQuestionBank.checklistConfig) {
			indexCache = buildIndex();
			indexCacheSource = AuditQuestionBank.checklistConfig;
		}
		return indexCache;
	}

	// What a question is called in the editor: its bank heading plus what it
	// asks, with the id kept separate so callers can name the question
	// without showing its id.
	function questionDisplay(questionId) {
		const id = String(questionId === undefined || questionId === null ? '' : questionId);
		const entry = questionIndex().get(id);
		if (!entry) return { id, sectionId: '', heading: '', text: '', name: id, known: false };
		const name = [entry.heading, shortText(entry.text, 72)].filter(Boolean).join(' – ');
		return {
			id: entry.id,
			sectionId: entry.sectionId,
			heading: entry.heading,
			text: entry.text,
			name: name || entry.id,
			known: true,
		};
	}

	function questionIds() {
		return Array.from(questionIndex().keys());
	}

	// The bank's answerable questions grouped by section, for remove /
	// reword / after pickers. Sub-questions ride along flagged, so the
	// editor can offer them for remove and reword but never as an anchor.
	function questionOptions() {
		return Object.entries(AuditQuestionBank.checklistConfig).map(([sectionId, questions]) => {
			let heading = '';
			return {
				sectionId,
				questions: (questions || []).flatMap(question => {
					if (!question) return [];
					if (question.heading) heading = String(question.heading);
					if (!question.failOn) return [];
					const groupHeading = heading;
					const options = [{
						id: question.id,
						text: String(question.text || ''),
						heading: groupHeading,
						name: questionDisplay(question.id).name,
						subQuestion: false,
					}];
					if (question.subQuestion && question.subQuestion.id) {
						options.push({
							id: question.subQuestion.id,
							text: String(question.subQuestion.text || ''),
							heading: groupHeading,
							name: questionDisplay(question.subQuestion.id).name,
							subQuestion: true,
						});
					}
					return options;
				}),
			};
		}).filter(entry => entry.questions.length);
	}

	function questionText(questionId) {
		return questionDisplay(questionId).text;
	}

	// An operation split into the parts the editor renders: what it does,
	// the question by name, its id for the pack file, and where it lands.
	function describeOperationParts(operation) {
		if (!operation || typeof operation !== 'object') return { action: '', name: '', id: '', detail: '' };
		if (operation.op === 'remove') {
			const display = questionDisplay(operation.questionId);
			return { action: 'Remove', name: display.name, id: display.id, detail: '' };
		}
		if (operation.op === 'reword') {
			const display = questionDisplay(operation.questionId);
			const fields = [['text', 'text'], ['tip', 'tip'], ['heading', 'heading'], ['shortName', 'short name']]
				.filter(([field]) => operation[field] !== undefined).map(([, label]) => label);
			return { action: 'Reword', name: display.name, id: display.id, detail: fields.length ? `new ${fields.join(', ')}` : '' };
		}
		if (operation.op === 'add') {
			const question = operation.question || {};
			const name = [question.heading ? String(question.heading) : '', shortText(question.text, 72)]
				.filter(Boolean).join(' – ');
			const anchor = operation.after ? questionDisplay(operation.after) : null;
			return {
				action: 'Add',
				name: name || String(question.id || ''),
				id: String(question.id || ''),
				detail: `into ${operation.section}${anchor ? `, after ${anchor.name}` : ', at the end of the section'}`,
			};
		}
		return { action: '', name: '', id: '', detail: '' };
	}

	// One line per operation for the editor's list.
	function describeOperation(operation) {
		const parts = describeOperationParts(operation);
		if (!parts.action) return '';
		return `${parts.action} ${parts.name}${parts.detail ? ` – ${parts.detail}` : ''}`.trim();
	}

	/* ---- Editor derivations -------------------------------------------------
	   The pure half of the modal in script.js. Every function takes the draft
	   or the field values as arguments, so the editor's DOM half keeps the overlay, the
	   markup templates and every interface sentence; this half decides what
	   the rows, the suggested id, the operation and the preview contain. */

	// A question the draft itself adds is named from the pending operation,
	// so an added question reads by name before the pack is ever written.
	function draftQuestionName(draft, questionId) {
		const operations = draft && Array.isArray(draft.operations) ? draft.operations : [];
		const added = operations.find(operation => operation && operation.op === 'add'
			&& operation.question && operation.question.id === questionId);
		if (added) return describeOperationParts(added).name;
		return questionDisplay(questionId).name;
	}

	// ---- picker rows ----

	// `kind` is 'after' for the placement picker, which offers a
	// section-scoped list of anchors led by the caller's end-of-section row
	// and never offers a sub-question; any other kind lists every answerable
	// question, sub-questions flagged.
	function pickerRows(questionGroups, kind, sectionId, endOfSectionLabel) {
		const groups = Array.isArray(questionGroups) ? questionGroups : [];
		if (kind === 'after') {
			const endLabel = String(endOfSectionLabel === undefined || endOfSectionLabel === null ? '' : endOfSectionLabel);
			const group = groups.find(entry => entry.sectionId === (sectionId || ''));
			const rows = [{ value: '', name: endLabel, id: '', meta: '', search: endLabel.toLowerCase() }];
			(group ? group.questions.filter(option => !option.subQuestion) : []).forEach(option => {
				rows.push({
					value: option.id,
					name: option.name,
					id: option.id,
					meta: '',
					search: `${option.name} ${option.id}`.toLowerCase(),
				});
			});
			return rows;
		}
		const rows = [];
		groups.forEach(group => group.questions.forEach(option => {
			rows.push({
				value: option.id,
				name: option.name,
				id: option.id,
				meta: option.subQuestion ? 'sub-question' : '',
				search: `${option.name} ${option.id} ${group.sectionId}`.toLowerCase(),
			});
		}));
		return rows;
	}

	function filterPickerRows(rows, query) {
		const clean = String(query === undefined || query === null ? '' : query).trim().toLowerCase();
		return (rows || []).filter(row => !clean || row.search.includes(clean));
	}

	// A filter that hides the chosen row must not change the choice, so the
	// value is reconciled against the whole row set, not the shown one.
	function resolvePickerValue(rows, value) {
		const all = rows || [];
		if (all.some(row => row.value === value)) return value;
		return all.length ? all[0].value : '';
	}

	// ---- WCAG criteria picker rows ----

	function criteriaRows(query, selectedValues) {
		const clean = String(query === undefined || query === null ? '' : query).trim().toLowerCase();
		const selected = new Set(selectedValues || []);
		return WorkbenchUtils.wcagCriteria
			.filter(entry => !clean || entry.text.toLowerCase().includes(clean) || entry.value.toLowerCase().includes(clean))
			.map(entry => ({
				value: entry.value,
				text: entry.text,
				name: entry.text.replace(`${entry.value} `, ''),
				selected: selected.has(entry.value),
			}));
	}

	// ---- generated question id ----

	// The pack format namespaces added ids (qx-<organisation>-<name>). The
	// id is derived from the wording as it is typed and stays editable, so an
	// id is something to adjust rather than invent first.
	const ID_STOPWORDS = new Set(['a', 'an', 'the', 'is', 'are', 'do', 'does', 'did', 'and', 'or', 'of', 'to', 'for',
		'in', 'on', 'at', 'by', 'with', 'that', 'this', 'these', 'those', 'all', 'any', 'has', 'have', 'been', 'be',
		'can', 'it', 'its', 'as', 'from', 'every', 'each', 'when', 'where', 'there']);

	function slugWords(value) {
		return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
	}

	function suggestQuestionId(fields) {
		const values = fields || {};
		const words = slugWords(`${values.heading || ''} ${values.text || ''}`)
			.filter(word => !ID_STOPWORDS.has(word)).slice(0, 3);
		if (!words.length) return '';
		const namespace = slugWords(values.packId);
		return ['qx', ...(namespace.length ? namespace : ['pack']), ...words].join('-');
	}

	// ---- draft fields, operations and preview ----

	function normaliseDraftVersion(value) {
		return Math.max(1, parseInt(value, 10) || 1);
	}

	// Builds an operation from harvested field values. Optional keys are
	// omitted rather than written blank, so the pack file carries only what
	// the editor was actually given.
	function operationFromFields(fields) {
		const values = fields || {};
		if (values.type === 'remove') return { op: 'remove', questionId: values.removeQuestionId };
		if (values.type === 'reword') {
			const operation = { op: 'reword', questionId: values.rewordQuestionId };
			if (values.rewordText) operation.text = values.rewordText;
			if (values.rewordTip) operation.tip = values.rewordTip;
			if (values.rewordHeading) operation.heading = values.rewordHeading;
			if (values.rewordShortName) operation.shortName = values.rewordShortName;
			return operation;
		}
		const question = {
			id: values.addId,
			text: values.addText,
			failOn: values.addFailOn,
		};
		if (values.addTip) question.tip = values.addTip;
		if (values.addHeading) question.heading = values.addHeading;
		if (values.addShortName) question.shortName = values.addShortName;
		if (values.addPassText) question.passText = values.addPassText;
		if (values.addNoNa) question.isNaAllowed = false;
		if (values.addAllowImage) question.allowImage = true;
		if (values.addScreenshotRequired) question.screenshotRequired = true;
		const criteria = values.addCriteria || [];
		if (criteria.length) question.criteria = criteria;
		const operation = { op: 'add', section: values.addSection, question };
		if (values.addAfter) operation.after = values.addAfter;
		return operation;
	}

	// One operation on its own, so a malformed operation is refused as it is
	// built. Whole-pack problems - a duplicate id, a missing pack id - are
	// left to validateDraft and the preview panel.
	function validateOperation(draft, operation) {
		const value = draft && typeof draft === 'object' ? draft : emptyDraft();
		return WorkbenchQuestionPack.validatePackDocument({
			schema: WorkbenchQuestionPack.PACK_SCHEMA,
			schemaVersion: WorkbenchQuestionPack.PACK_SCHEMA_VERSION,
			layer: value.layer,
			id: value.id || 'draft-pack',
			version: value.version || 1,
			operations: [operation],
		});
	}

	// The page loads the copy catalogue after this module and Node callers
	// reach it through require, so it is looked up on each call.
	function packEditorCopy() {
		return typeof WorkbenchCopy !== 'undefined' ? WorkbenchCopy.packEditor : (typeof require === 'function' ? require('./workbench-copy.js').packEditor : {});
	}

	// A validator message as the editor shows it: the whole-document
	// problems an empty or half-built draft has in plain words, and the
	// document and operation numbering read as the change it is about.
	// Messages that name a question pass through so its name can be shown.
	const PLAIN_PACK_ERRORS = Object.freeze({
		'id must be a non-empty string': () => packEditorCopy().needsName,
		'operations must be a non-empty array': () => packEditorCopy().needsChange,
		'version must be a positive integer': () => packEditorCopy().needsVersion,
	});
	function plainError(message) {
		const text = String(message || '')
			.replace(/^document \d+: /, '')
			.replace(/^(?:organisation|audit) pack [^,]*, operation (\d+): /, 'Change $1: ')
			.replace(/^operation (\d+): /, 'Change $1: ');
		const plain = PLAIN_PACK_ERRORS[text];
		return (plain && plain()) || text;
	}

	// The preview's model: the effect groups keyed rather than labelled, so
	// the editor keeps every user-facing word.
	function previewModel(draft) {
		const result = validateDraft(draft);
		if (!result.ok) return { ok: false, errors: result.errors.map(plainError) };
		return {
			ok: true,
			effect: [
				{ key: 'removed', ids: result.removedQuestionIds },
				{ key: 'added', ids: result.addedQuestionIds },
				{ key: 'reworded', ids: result.rewordedQuestionIds },
			],
			notAssessedCriteria: result.notAssessedCriteria,
		};
	}

	return {
		emptyDraft,
		draftFromDocument,
		documentFromDraft,
		validateDraft,
		plainError,
		serialiseDraft,
		sectionOptions,
		questionOptions,
		questionText,
		questionDisplay,
		questionIds,
		shortText,
		describeOperation,
		describeOperationParts,
		draftQuestionName,
		pickerRows,
		filterPickerRows,
		resolvePickerValue,
		criteriaRows,
		slugWords,
		suggestQuestionId,
		normaliseDraftVersion,
		operationFromFields,
		validateOperation,
		previewModel,
	};
}));
