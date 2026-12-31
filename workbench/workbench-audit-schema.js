/* Auditpad Workbench whole-audit JSON contract. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./question-bank.js'));
	} else {
		root.WorkbenchAuditSchema = factory(root.WorkbenchUtils, root.AuditQuestionBank);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, bank) {
	'use strict';

	if (!WorkbenchUtils) {
		throw new Error('workbench-audit-schema.js needs workbench-utils.js loaded first');
	}

	const clone = WorkbenchUtils.clone;

	const SCHEMA = 'fettle-workbench-audit';
	// Version 2 adds the accessibility-statement inputs (`statement`) and
	// the verification round's `reviewFeedback` list. Version 3 adds the
	// retest's `retest` provenance layer. Exports stamp the lowest
	// version that carries the document's fields, so a plain audit stays
	// readable by older Workbenches, while a document holding statement,
	// feedback or retest work is refused whole by an older reader rather
	// than silently shedding it. Version 4 adds the "Could not test" answer
	// (`answer: 'untested'` with `untestedReason`) and the
	// `untestedCombinations` list on a checklist record; an older reader
	// would print either as a pass, so a document carrying them is refused
	// by it instead. Version 5 adds the WCAG-EM method record: a sample
	// page's `selection` and `selectionReason`, the `processes` list, the
	// `conformanceRequirements` record and the method fields in
	// projectDetails (METHOD_DETAIL_FIELDS). An older reader would drop the
	// random sample and the processes without a word, so it refuses them.
	const CURRENT_VERSION = 5;
	const METHOD_DETAIL_FIELDS = Object.freeze([
		'evaluationCommissioner',
		'technologiesReliedUpon',
		'randomSampleMethod',
		'randomSampleNewContent',
		'randomSampleNote',
	]);

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	// AI configuration is not audit data. Nothing writes it into auditData,
	// but nothing structural stopped it either, so every whole-audit
	// document passes through this strip before it leaves the Workbench.
	// stripCredentials() is the single place the deny-list lives; the
	// storage path calls it too, so an export, a saved audit, the rolling
	// backup and the auto-save payload are covered by one rule.
	const CREDENTIAL_KEYS = Object.freeze([
		'apiKey', 'api_key', 'aiApiKey', 'authorization', 'Authorization',
		'aiConfig', 'a11yAiSettings', 'fettleAiConfig', 'a11yAiKey',
		// Feedback on AI results holds audit content of its own and is kept
		// apart from every audit, so it is refused here by the same rule.
		'aiFeedback', 'a11yAiFeedback',
	]);

	function stripCredentials(node, removed, path) {
		const trail = path || '';
		if (Array.isArray(node)) {
			node.forEach((item, index) => stripCredentials(item, removed, `${trail}[${index}]`));
			return node;
		}
		if (!isObject(node)) return node;
		Object.keys(node).forEach(key => {
			if (CREDENTIAL_KEYS.includes(key)) {
				delete node[key];
				removed.push(trail ? `${trail}.${key}` : key);
				return;
			}
			stripCredentials(node[key], removed, trail ? `${trail}.${key}` : key);
		});
		return node;
	}

	// A copy with the deny-list removed, for the paths that serialise
	// auditData directly rather than through create().
	function withoutCredentials(auditData) {
		const removed = [];
		const copy = stripCredentials(clone(auditData), removed, '');
		return { data: copy, removed };
	}

	function validateObjectEntries(value, path, errors) {
		if (!isObject(value)) {
			errors.push(`${path} must be an object`);
			return;
		}
		Object.keys(value).forEach(key => {
			if (!isObject(value[key])) errors.push(`${path}.${key} must be an object`);
		});
	}

	function validateObjectArray(value, path, errors) {
		if (!Array.isArray(value)) {
			errors.push(`${path} must be an array`);
			return;
		}
		value.forEach((item, index) => {
			if (!isObject(item)) errors.push(`${path}[${index}] must be an object`);
		});
	}

	function validCriterion(entry) {
		if (!isObject(entry)) return false;
		const fields = [entry.wcag, entry.wcagText, entry.text];
		return fields.every(value => value === undefined || typeof value === 'string')
			&& fields.some(value => value && value.trim());
	}

	function validateFinding(finding, index, errors) {
		if (!isObject(finding)) return;
		for (const field of ['description', 'recommendation', 'wcag', 'wcagText']) {
			if (finding[field] !== undefined && typeof finding[field] !== 'string') {
				errors.push(`findings[${index}].${field} must be text`);
			}
		}
		const criteria = finding.wcagCriteria;
		if (criteria !== undefined && (!Array.isArray(criteria) || !criteria.every(validCriterion))) {
			errors.push(`findings[${index}].wcagCriteria must list criteria with a code or text`);
		}
	}

	function validateAuditShape(document) {
		const errors = [];
		if (!isObject(document)) return ['audit must be an object'];
		if (!isObject(document.projectDetails)) errors.push('projectDetails must be an object');
		validateObjectEntries(document.checklist, 'checklist', errors);
		[
			['samplePages', document.samplePages],
			['findings', document.findings],
			['elementLog', document.elementLog],
			['followUpItems', document.followUpItems],
			['scannerPointers', document.scannerPointers],
			['scannerReviewItems', document.scannerReviewItems],
			['reviewFeedback', document.reviewFeedback],
			['processes', document.processes],
		].forEach(([path, value]) => {
			if (value !== undefined) validateObjectArray(value, path, errors);
		});
		if (Array.isArray(document.findings)) document.findings.forEach((item, index) => validateFinding(item, index, errors));
		['elementInventory', 'summaryCoverage', 'preferences', 'criteriaSnapshot', 'reportReadinessOptions', 'reportReadiness', 'statement', 'retest', 'aiSummaryDrafts', 'conformanceRequirements'].forEach(path => {
			if (document[path] !== undefined && !isObject(document[path])) errors.push(`${path} must be an object`);
		});
		if (document.criterionResults !== undefined) {
			if (!isObject(document.criterionResults)) errors.push('criterionResults must be an object');
			else Object.entries(document.criterionResults).forEach(([code, entry]) => {
				if (!/^\d+\.\d+\.\d+$/.test(code) || !isObject(entry)
					|| !['pass', 'fail', 'na'].includes(entry.result)
					|| typeof entry.reason !== 'string' || !entry.reason.trim()
					|| typeof entry.basis !== 'string' || !entry.basis.trim()
					|| typeof entry.setAt !== 'string' || !Number.isFinite(Date.parse(entry.setAt))) {
					errors.push(`criterionResults.${code} must contain a result, reason, date and evidence basis`);
				}
			});
		}
		if (document.exportedAt !== undefined && typeof document.exportedAt !== 'string') errors.push('exportedAt must be a string');
		return errors;
	}

	// An audit file or stored record can carry any JSON, and the Workbench
	// writes finding ids into attributes and compares text with string
	// methods. This is the one place an audit read from outside is brought
	// to the shape the rest of the code relies on, for imports and for the
	// stored audit alike: records are objects, prose fields are strings,
	// list fields are arrays, and every finding id is a finite number.
	const LIST_SECTIONS = Object.freeze([
		'samplePages', 'findings', 'elementLog', 'followUpItems',
		'scannerPointers', 'scannerReviewItems', 'reviewFeedback', 'processes',
	]);
	const TEXT_FIELDS = Object.freeze({
		samplePages: ['id', 'name', 'url', 'selection', 'selectionReason', 'notes'],
		findings: [
			'section', 'tool', 'wcag', 'wcagText', 'description', 'recommendation', 'recommendationKind',
			'page', 'stateLabel', 'scannerStateLabel', 'scannerStateId', 'screenshotView', 'screenshotState',
			'screenshotReason', 'screenshotCaption', 'severity', 'image', 'internalNote',
		],
		elementLog: ['type', 'name', 'page', 'notes'],
		followUpItems: ['text'],
		processes: ['id', 'name'],
	});
	const ARRAY_FIELDS = Object.freeze({
		findings: ['pages', 'images', 'pictureWords', 'wcagCriteria', 'sourceOccurrences'],
		followUpItems: ['pages', 'chosenPages', 'sourcePages', 'sourceRecommendations'],
		processes: ['steps'],
	});
	const CONTACT_TEXT_FIELDS = Object.freeze(['name', 'email', 'phone', 'other']);
	const ANSWER_TEXT = Object.freeze([
		'details', 'answer', 'component', 'observed', 'impact', 'expected', 'recommendation', 'screenshotCaption',
		'image', 'naReason', 'naScope', 'passScope', 'passResult', 'browserNote', 'customisationBeforeImage', 'conditionalValue',
	]);
	const ANSWER_LISTS = Object.freeze({
		pages: value => typeof value === 'string' || isFiniteNumber(value),
		browserIssues: value => typeof value === 'string',
		browserResults: isObject,
	});
	const DETAIL_ARRAYS = Object.freeze(['browsers', 'assistiveTech', 'automatedTools', 'contentAuthoringCapabilities', 'peopleContent', 'reportVersions']);
	const DETAIL_RECORDS = Object.freeze(['browserVersions', 'automatedToolNoErrors', 'contentAuthoringRoles', 'environment']);
	const PAGE_LIST_KEYS = Object.freeze(['pages', 'chosenPages', 'sourcePages']);
	const PAGE_ID_KEYS = Object.freeze(['page', 'pageId', 'workbenchPageId', 'guidedAutomatedPageId']);

	function coerceText(record, key) {
		const value = record[key];
		if (value === undefined || typeof value === 'string') return;
		if (typeof value === 'number' || typeof value === 'boolean') record[key] = String(value);
		else delete record[key];
	}

	function isFiniteNumber(value) {
		return typeof value === 'number' && Number.isFinite(value);
	}

	// Page ids are text everywhere the Workbench compares them, so a file
	// that numbers its pages keeps every reference to them only when the
	// references become text along with the ids.
	function textPageReferences(value) {
		if (Array.isArray(value)) {
			value.forEach(textPageReferences);
			return;
		}
		if (!isObject(value)) return;
		Object.keys(value).forEach(key => {
			if (PAGE_ID_KEYS.includes(key) && isFiniteNumber(value[key])) value[key] = String(value[key]);
			else if (PAGE_LIST_KEYS.includes(key) && Array.isArray(value[key])) value[key] = textIds(value[key]);
			textPageReferences(value[key]);
		});
	}

	function textIds(list) {
		return list.map(id => (isFiniteNumber(id) ? String(id) : id));
	}

	// Passes every place that names a finding by its id to `text` or
	// `number` and stores what comes back: `finding:<id>` and
	// `automated:<id>` as values or keys, `statementIssue:finding:<id>` in the
	// record of AI drafts, and the bare id in last year's list of issues.
	function mapFindingReferences(data, text, number) {
		const value = entry => (typeof entry === 'string' ? text(entry) : entry);
		const keys = held => Object.fromEntries(Object.entries(held).map(([key, entry]) => [text(key), entry]));
		(Array.isArray(data.followUpItems) ? data.followUpItems : []).forEach(item => {
			if (Array.isArray(item.sourceRecommendations)) item.sourceRecommendations = item.sourceRecommendations.map(value);
		});
		if (Array.isArray(data.dismissedFollowUpSuggestions)) data.dismissedFollowUpSuggestions = data.dismissedFollowUpSuggestions.map(value);
		['summaryCoverage', 'aiProvenance'].forEach(name => {
			if (isObject(data[name])) data[name] = keys(data[name]);
		});
		const statement = isObject(data.statement) ? data.statement : {};
		Object.keys(statement).forEach(name => {
			if (isObject(statement[name])) statement[name] = keys(statement[name]);
		});
		const baseIssues = isObject(data.retest) && isObject(data.retest.baseIssues) ? data.retest.baseIssues : {};
		(Array.isArray(baseIssues.findings) ? baseIssues.findings : []).filter(isObject).forEach(record => {
			record.findingId = number(record.findingId);
		});
	}

	const FINDING_REFERENCE = /^((?:statementIssue:)?finding:|automated:)(.+)$/s;

	// Gives every finding without a number of its own above zero one, and moves
	// the references that named the old id. Where findings share a number, the
	// first keeps it and every reference to it. An id that is a number written as text
	// becomes that number when no other finding holds it. The rest are
	// numbered above every id in use and every id a reference still names, so
	// what was kept for a finding since removed never attaches to another.
	function renumberFindings(data) {
		const findings = Array.isArray(data.findings) ? data.findings : [];
		const numbered = id => isFiniteNumber(id) && id > 0;
		const taken = new Set(findings.map(finding => finding.id).filter(numbered));
		// References to an id two findings share stay with the numeric one.
		const owned = new Set(Array.from(taken, String));
		const seen = new Set();
		findings.forEach(finding => {
			if (!numbered(finding.id)) return;
			if (seen.has(finding.id)) finding.id = null;
			else seen.add(finding.id);
		});
		findings.forEach(finding => {
			const number = typeof finding.id === 'string' ? Number(finding.id) : NaN;
			if (!Number.isSafeInteger(number) || number < 1 || String(number) !== finding.id || taken.has(number)) return;
			finding.id = number;
			taken.add(number);
			owned.add(String(number));
		});
		if (findings.every(finding => numbered(finding.id))) return;
		let next = Array.from(taken).reduce((max, id) => Math.max(max, id), 0);
		const countNamed = id => {
			if (Number.isSafeInteger(Number(id))) next = Math.max(next, Number(id));
			return id;
		};
		mapFindingReferences(data, text => {
			const named = FINDING_REFERENCE.exec(text);
			if (named) countNamed(named[2]);
			return text;
		}, countNamed);
		const renamed = new Map();
		findings.forEach(finding => {
			if (numbered(finding.id)) return;
			next = Math.floor(next) + 1;
			const old = finding.id === undefined || finding.id === null ? '' : String(finding.id);
			if (old && !owned.has(old) && !renamed.has(old)) renamed.set(old, next);
			finding.id = next;
		});
		if (!renamed.size) return;
		mapFindingReferences(data, text => {
			const named = FINDING_REFERENCE.exec(text);
			return named && renamed.has(named[2]) ? named[1] + renamed.get(named[2]) : text;
		}, id => (renamed.has(String(id)) ? renamed.get(String(id)) : id));
	}

	function normaliseChecklist(checklist) {
		Object.keys(checklist).forEach(id => {
			const answer = checklist[id];
			if (!isObject(answer)) {
				delete checklist[id];
				return;
			}
			ANSWER_TEXT.forEach(key => coerceText(answer, key));
			Object.keys(ANSWER_LISTS).forEach(key => {
				if (answer[key] === undefined) return;
				if (Array.isArray(answer[key])) answer[key] = answer[key].filter(ANSWER_LISTS[key]);
				else delete answer[key];
			});
			if (answer.optionalFields !== undefined && !isObject(answer.optionalFields)) delete answer.optionalFields;
		});
	}

	// A version with no record of the versions issued may already be on a
	// report, so it is recorded as issued and the next report never repeats
	// it. An empty record says that the version was typed and not used yet.
	function normaliseReportVersions(details) {
		const kept = details.reportVersions;
		if (kept && !kept.length) return;
		const log = (kept || []).filter(isObject);
		log.forEach(entry => {
			['version', 'content', 'issued'].forEach(key => coerceText(entry, key));
			if (entry.parts !== undefined && !isObject(entry.parts)) delete entry.parts;
		});
		const issued = log.filter(entry => entry.version && entry.version.trim());
		const current = typeof details['report-version'] === 'string' ? details['report-version'].trim() : '';
		if (!issued.length && current) issued.push({ version: current, content: '', issued: '' });
		if (issued.length) details.reportVersions = issued;
		else delete details.reportVersions;
	}

	function normaliseProjectDetails(details) {
		Object.keys(details).forEach(key => {
			if (details[key] === null) delete details[key];
			else if (typeof details[key] === 'number') details[key] = String(details[key]);
		});
		// Every other detail is a text or yes/no value.
		Object.keys(details).forEach(key => {
			if (DETAIL_ARRAYS.includes(key) || DETAIL_RECORDS.includes(key) || key === 'contacts') return;
			if (typeof details[key] === 'object') delete details[key];
		});
		DETAIL_ARRAYS.forEach(key => {
			if (details[key] !== undefined && !Array.isArray(details[key])) delete details[key];
		});
		DETAIL_RECORDS.forEach(key => {
			if (details[key] !== undefined && !isObject(details[key])) delete details[key];
		});
		normaliseReportVersions(details);
		if (Array.isArray(details.contacts)) {
			details.contacts = details.contacts.filter(isObject);
			details.contacts.forEach(contact => {
				CONTACT_TEXT_FIELDS.forEach(key => coerceText(contact, key));
				if (contact.methods !== undefined && !Array.isArray(contact.methods)) delete contact.methods;
			});
		} else if (details.contacts !== undefined) {
			delete details.contacts;
		}
	}

	// Changes `data` in place and returns it.
	function normaliseAuditData(data) {
		if (!isObject(data)) return data;
		textPageReferences(data);
		if (isObject(data.elementInventory)) {
			Object.keys(data.elementInventory).forEach(type => {
				if (Array.isArray(data.elementInventory[type])) data.elementInventory[type] = textIds(data.elementInventory[type]);
			});
		}
		if (isObject(data.retest) && Array.isArray(data.retest.baseSamplePageIds)) data.retest.baseSamplePageIds = textIds(data.retest.baseSamplePageIds);
		if (isObject(data.retest) && Array.isArray(data.retest.copiedAnswers)) data.retest.copiedAnswers = textIds(data.retest.copiedAnswers);
		if (isObject(data.retest) && data.retest.copiedAnswerValues !== undefined) {
			data.retest.copiedAnswerValues = Object.fromEntries(Object.entries(isObject(data.retest.copiedAnswerValues) ? data.retest.copiedAnswerValues : {})
				.filter(([, answer]) => typeof answer === 'string'));
		}
		LIST_SECTIONS.forEach(name => {
			if (!Array.isArray(data[name])) return;
			data[name] = data[name].filter(isObject);
			data[name].forEach(record => {
				(TEXT_FIELDS[name] || []).forEach(key => coerceText(record, key));
				(ARRAY_FIELDS[name] || []).forEach(key => {
					if (record[key] !== undefined && !Array.isArray(record[key])) delete record[key];
				});
			});
		});
		(Array.isArray(data.findings) ? data.findings : []).forEach(finding => {
			['siteWide', 'needsReview'].forEach(key => {
				if (typeof finding[key] !== 'boolean') delete finding[key];
			});
			if (Array.isArray(finding.images)) finding.images = finding.images.filter(image => typeof image === 'string');
			if (Array.isArray(finding.pictureWords)) {
				finding.pictureWords = finding.pictureWords.filter(isObject);
				finding.pictureWords.forEach(entry => ['picture', 'caption', 'view'].forEach(key => coerceText(entry, key)));
			}
			if (Array.isArray(finding.pages)) finding.pages = finding.pages.filter(page => typeof page === 'string' || isFiniteNumber(page));
			if (Array.isArray(finding.wcagCriteria)) finding.wcagCriteria = finding.wcagCriteria.filter(isObject);
		});
		(Array.isArray(data.followUpItems) ? data.followUpItems : []).forEach(item => {
			['pages', 'chosenPages', 'sourcePages'].forEach(key => {
				if (Array.isArray(item[key])) item[key] = item[key].filter(page => typeof page === 'string' || isFiniteNumber(page));
			});
			if (Array.isArray(item.sourceRecommendations)) item.sourceRecommendations = item.sourceRecommendations.filter(entry => typeof entry === 'string');
		});
		if (isObject(data.projectDetails)) normaliseProjectDetails(data.projectDetails);
		if (isObject(data.checklist)) normaliseChecklist(data.checklist);
		(Array.isArray(data.samplePages) ? data.samplePages : []).forEach(page => {
			if (!['untouched', 'started', 'done'].includes(page.progress)) delete page.progress;
		});
		renumberFindings(data);
		return data;
	}

	function validateSource(document) {
		if (!isObject(document)) return { ok: false, code: 'invalid-shape', errors: ['audit must be an object'] };
		const hasSchema = Object.prototype.hasOwnProperty.call(document, 'schema');
		const hasVersion = Object.prototype.hasOwnProperty.call(document, 'schemaVersion');
		if (!hasSchema && !hasVersion) {
			const errors = validateAuditShape(document);
			return errors.length
				? { ok: false, code: 'invalid-shape', errors }
				: { ok: true, legacy: true, version: 0 };
		}
		if (!hasSchema || !hasVersion) {
			return { ok: false, code: 'incomplete-contract', errors: ['schema and schemaVersion must be provided together'] };
		}
		if (document.schema !== SCHEMA) {
			return { ok: false, code: 'wrong-schema', actualSchema: document.schema, errors: ['schema is not supported'] };
		}
		if (!Number.isInteger(document.schemaVersion) || document.schemaVersion < 1) {
			return { ok: false, code: 'invalid-version', actualVersion: document.schemaVersion, errors: ['schemaVersion must be a positive integer'] };
		}
		if (document.schemaVersion > CURRENT_VERSION) {
			return { ok: false, code: 'unsupported-version', actualVersion: document.schemaVersion, supportedVersion: CURRENT_VERSION, errors: ['schemaVersion is newer than supported'] };
		}
		const errors = validateAuditShape(document);
		return errors.length
			? { ok: false, code: 'invalid-shape', version: document.schemaVersion, errors }
			: { ok: true, legacy: false, version: document.schemaVersion };
	}

	function carriesNotTested(document) {
		const checklist = isObject(document.checklist) ? document.checklist : {};
		return Object.keys(checklist).some(key => {
			const record = checklist[key];
			if (!isObject(record)) return false;
			return record.answer === WorkbenchUtils.NOT_TESTED_ANSWER
				|| (Array.isArray(record.untestedCombinations) && record.untestedCombinations.length > 0);
		});
	}

	function filled(value) {
		return value !== undefined && value !== null && String(value).trim() !== '';
	}

	function carriesMethodRecord(document) {
		const details = isObject(document.projectDetails) ? document.projectDetails : {};
		if (METHOD_DETAIL_FIELDS.some(key => filled(details[key]))) return true;
		const pages = Array.isArray(document.samplePages) ? document.samplePages : [];
		if (pages.some(page => isObject(page) && (filled(page.selection) || filled(page.selectionReason)))) return true;
		if (Array.isArray(document.processes) && document.processes.length > 0) return true;
		const requirements = document.conformanceRequirements;
		return isObject(requirements) && Object.keys(requirements).some(key => {
			const value = requirements[key];
			return isObject(value) ? Object.keys(value).some(inner => filled(value[inner])) : filled(value);
		});
	}

	// The version a document actually needs: the highest version whose
	// fields it carries, so plain audits stay maximally portable.
	function versionFor(document) {
		if (carriesMethodRecord(document)) return 5;
		if (carriesNotTested(document)) return 4;
		if (isObject(document.retest) && Object.keys(document.retest).length > 0) return 3;
		const hasStatement = isObject(document.statement) && Object.keys(document.statement).some(key => {
			const value = document.statement[key];
			return value !== undefined && value !== null && String(value).trim() !== '';
		});
		const hasFeedback = Array.isArray(document.reviewFeedback) && document.reviewFeedback.length > 0;
		return hasStatement || hasFeedback ? 2 : 1;
	}

	// Only the active question set can judge a stored answer. Preserve the
	// original value beside its evidence until the auditor chooses again.
	function reviewChecklist(checklist, config = bank.checklistConfig) {
		const review = [];
		const inspect = question => {
			const id = question?.id;
			const record = id && checklist?.[id];
			if (!isObject(record)) return;
			const answer = record.answer ?? record.unrecognisedAnswer;
			if (answer === undefined || answer === null || answer === '') return;
			if (WorkbenchUtils.recognisedAnswer(answer, question)) {
				record.answer = answer;
				delete record.unrecognisedAnswer;
			} else {
				record.unrecognisedAnswer = answer;
				delete record.answer;
				review.push(id);
			}
		};
		Object.values(config).forEach(section => section.forEach(question => {
			inspect(question);
			inspect(question.subQuestion);
		}));
		return review;
	}

	function read(document, config) {
		const validation = validateSource(document);
		if (!validation.ok) return validation;
		const auditData = clone(document);
		delete auditData.schema;
		delete auditData.schemaVersion;
		// Reviewed first: normalising would drop an answer of the wrong type
		// that the review keeps beside its evidence.
		const reviewAnswers = reviewChecklist(auditData.checklist, config);
		normaliseAuditData(auditData);
		return {
			ok: true,
			auditData,
			reviewAnswers,
			legacy: validation.legacy,
			sourceVersion: validation.version,
		};
	}

	function create(auditData, metadata = {}) {
		const document = clone(auditData);
		Object.keys(metadata).forEach(key => { document[key] = clone(metadata[key]); });
		const removed = [];
		stripCredentials(document, removed, '');
		document.schema = SCHEMA;
		document.schemaVersion = versionFor(document);
		// A side channel rather than a field: the caller can report a
		// removal without the paths becoming part of the exported document.
		Object.defineProperty(document, 'strippedCredentialPaths', {
			value: Object.freeze(removed),
			enumerable: false,
			writable: false,
			configurable: true,
		});
		return document;
	}

	return Object.freeze({
		SCHEMA,
		CURRENT_VERSION,
		CREDENTIAL_KEYS,
		stripCredentials,
		withoutCredentials,
		validateSource,
		reviewChecklist,
		normaliseAuditData,
		versionFor,
		read,
		create,
	});
}));
