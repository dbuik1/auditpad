/* Auditpad Workbench — the WCAG-EM 2.0 method record.

   The default audit method follows the W3C WCAG Evaluation Methodology
   (WCAG-EM) 2.0. This module holds the parts of that method an audit records
   beyond its checks and findings, and what the default report says about
   them:

     samplePages[].selection        'random' for a page in the random sample;
                                    absent for the structured sample
     samplePages[].selectionReason  why the page is in the sample
     projectDetails.evaluationCommissioner
     projectDetails.technologiesReliedUpon   one technology per line or comma
     projectDetails.randomSampleMethod       how the random pages were picked
     projectDetails.randomSampleNewContent   'yes' | 'no' | '' — did the random
                                    pages show content types the structured
                                    sample lacks
     projectDetails.randomSampleNote
     processes: [{ id, name, steps: [{ pageId, action }] }]
     conformanceRequirements: { fullPages, accessibilitySupported,
                                nonInterference: { outcome, note },
                                alternateVersion }

   Every field is optional and additive. An audit with none of them yields no
   method record (hasMethodRecord): the default report still prints the
   sample section from the sample pages, with a [to be completed] marker
   for each reason or selection method not yet recorded, and leaves out the
   method sentences and the conformance requirements. Organisation formats
   never read these fields.

   Outcomes are derived, never stored: the conformance level from the
   criterion coverage rows, a complete process from the failures attributed
   to its steps' pages, and the random-sample comparison from the criteria
   failing on random pages against those failing on structured ones.

   Report text is returned as neutral blocks in the HTML report's shape
     { type: 'heading', level, text }
     { type: 'paragraph', text }
     { type: 'list', items: [{ parts: [{ text, href? }], items? }] }
     { type: 'table', caption, columns, rows: [[cell, lines[]]] }
   which the Word engine (report-document.js) converts to its own entries, so
   the Word and HTML reports share one wording.

   Pure: no DOM, no state. UMD: browser global `WorkbenchMethod`, module in
   Node. Loads after workbench-utils.js. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'));
	} else {
		root.WorkbenchMethod = factory(root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (utils) {
	'use strict';

	if (!utils || typeof utils.findingCriteria !== 'function') {
		throw new Error('workbench-method.js needs workbench-utils.js loaded first');
	}

	const RANDOM = 'random';
	const SITE_WIDE = 'site-wide';
	// WCAG-EM 2.0, Methodology Requirement 3.2: the random sample is 10% of
	// the structured sample, added on top of it.
	const RANDOM_SHARE = 0.1;
	const REQUIREMENT_KEYS = Object.freeze(['fullPages', 'accessibilitySupported', 'nonInterference']);
	const RECORDED_OUTCOMES = Object.freeze(['met', 'not-met']);
	const NEW_CONTENT_ANSWERS = Object.freeze(['yes', 'no']);
	const DETAIL_FIELDS = Object.freeze([
		'evaluationCommissioner',
		'technologiesReliedUpon',
		'randomSampleMethod',
		'randomSampleNewContent',
		'randomSampleNote',
	]);

	const TEXT = Object.freeze({
		methodSentence: 'The evaluation followed the WCAG Evaluation Methodology (WCAG-EM) 2.0, published by the W3C.',
		commissioned: name => `The evaluation was commissioned by ${name}.`,
		technologies: list => `Technologies relied upon: ${list}`,
		alternateVersion: value => `Conforming alternate version relied on: ${value}`,
		structuredHeading: 'Structured sample',
		structuredIntro: 'The pages chosen to represent the service, with the reason each one was chosen.',
		noStructured: '[to be completed]',
		reason: value => `Reason: ${value}`,
		reasonMissing: 'Reason: [to be completed]',
		randomHeading: 'Random sample',
		randomCount: (random, structured) => `${random} ${random === 1 ? 'page was' : 'pages were'} chosen at random, in addition to the ${structured} ${structured === 1 ? 'page' : 'pages'} of the structured sample.`,
		randomMethod: value => `Selection method: ${value}`,
		randomMethodMissing: 'Selection method: [to be completed]',
		noRandom: 'No random sample was recorded.',
		processesHeading: 'Complete processes',
		unnamedProcess: number => `Process ${number}`,
		processesIntro: 'Each process was followed from start to finish, through the steps listed.',
		noProcesses: 'No complete processes were recorded.',
		step: (number, page) => `Step ${number}: ${page}`,
		action: value => `Action: ${value}`,
		unknownPage: 'a page no longer in the sample',
		requirementsHeading: 'Conformance requirements',
		requirementsIntro: 'The five WCAG 2.2 conformance requirements, checked for the sample as a whole.',
		requirementsColumns: Object.freeze(['Conformance requirement', 'Outcome']),
		requirementLabels: Object.freeze({
			conformanceLevel: 'Conformance level',
			fullPages: 'Full pages',
			completeProcesses: 'Complete processes',
			accessibilitySupported: 'Only accessibility-supported ways of using technologies',
			nonInterference: 'Non-interference',
		}),
		outcomeLabels: Object.freeze({
			met: 'Met',
			'not-met': 'Not met',
			undetermined: 'Not determined',
			'not-recorded': 'Not recorded',
		}),
		levelFailing: count => `${count} success ${count === 1 ? 'criterion fails' : 'criteria fail'}.`,
		levelOpen: count => `${count} success ${count === 1 ? 'criterion has' : 'criteria have'} no outcome yet.`,
		processesFailing: (names, count) => `${names} ${count === 1 ? 'fails' : 'fail'}.`,
		processesOpen: (names, count) => `${names} ${count === 1 ? 'has' : 'have'} no outcome yet.`,
		processOutcomesHeading: 'Complete process outcomes',
		processOutcomesIntro: 'A process fails when any of its steps fails.',
		processOutcomeLabels: Object.freeze({ pass: 'Pass', fail: 'Fail', undetermined: 'Not determined' }),
		processOutcomeColumns: Object.freeze(['Step', 'Outcome', 'Failed criteria']),
		processStepWithoutFailure: 'No failure recorded',
		processOutcome: (name, outcome) => `${name}: ${outcome}`,
		failingStep: (number, page, criteria) => `Step ${number} (${page}) fails ${criteria}`,
		failingStepUnmapped: (number, page) => `Step ${number} (${page}) has a failing check`,
		comparisonHeading: 'Random sample comparison',
		comparison: Object.freeze({
			'no-random': 'No random sample was recorded, so no comparison was made.',
			'not-tested': 'The random sample comparison is incomplete.',
			consistent: 'The random sample showed no new types of content and no failures that the structured sample had not already found.',
			'content-not-recorded': 'The random sample found no failures that the structured sample had not already found.',
			'new-content': 'The random sample contained types of content not present in the structured sample. The structured sample may not fully represent the service.',
			'new-findings': 'The random sample found failures the structured sample did not. The structured sample may not fully represent the service.',
		}),
		newFindings: criteria => `Found only on random pages: ${criteria}.`,
		note: value => `Note: ${value}`,
	});

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}
	function asList(value) {
		return Array.isArray(value) ? value : [];
	}
	function clean(value) {
		return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
	}

	function isRandomPage(page) {
		return isObject(page) && page.selection === RANDOM;
	}
	function samplePagesOf(audit) {
		return asList(isObject(audit) ? audit.samplePages : null).filter(page => isObject(page) && page.id);
	}
	function structuredPages(audit) {
		return samplePagesOf(audit).filter(page => !isRandomPage(page));
	}
	function randomPages(audit) {
		return samplePagesOf(audit).filter(isRandomPage);
	}

	/** The random pages WCAG-EM 2.0 asks for: 10% of the structured sample,
	 *  rounded up, and none for an empty structured sample. */
	function suggestedRandomCount(structuredCount) {
		const count = Math.max(0, Math.floor(Number(structuredCount) || 0));
		return count ? Math.ceil(count * RANDOM_SHARE) : 0;
	}

	/** The recorded technologies as a list: one per line, comma or
	 *  semicolon, each kept once. */
	function technologiesList(value) {
		const seen = new Set();
		const list = [];
		String(value == null ? '' : value).split(/[\n,;]+/).forEach(part => {
			const name = clean(part);
			const key = name.toLowerCase();
			if (!name || seen.has(key)) return;
			seen.add(key);
			list.push(name);
		});
		return list;
	}

	function normaliseProcesses(value) {
		return asList(value).filter(isObject).map((process, index) => ({
			id: clean(process.id) || `process-${index + 1}`,
			name: String(process.name == null ? '' : process.name),
			steps: asList(process.steps).filter(isObject).map(step => ({
				pageId: clean(step.pageId),
				action: String(step.action == null ? '' : step.action),
			})),
		}));
	}

	function normaliseRequirements(value) {
		const source = isObject(value) ? value : {};
		const result = {};
		REQUIREMENT_KEYS.forEach(key => {
			const entry = isObject(source[key]) ? source[key] : {};
			result[key] = {
				outcome: RECORDED_OUTCOMES.includes(entry.outcome) ? entry.outcome : '',
				note: String(entry.note == null ? '' : entry.note),
			};
		});
		result.alternateVersion = String(source.alternateVersion == null ? '' : source.alternateVersion);
		return result;
	}

	/** Does the audit record any part of the method record? Without one the
	 *  default report prints the sample from the sample pages alone, with no
	 *  method sentences and no conformance requirements. */
	function hasMethodRecord(audit) {
		if (!isObject(audit)) return false;
		const pd = isObject(audit.projectDetails) ? audit.projectDetails : {};
		if (DETAIL_FIELDS.some(key => clean(pd[key]))) return true;
		if (samplePagesOf(audit).some(page => isRandomPage(page) || clean(page.selectionReason))) return true;
		if (normaliseProcesses(audit.processes).some(process => clean(process.name) || process.steps.length)) return true;
		const requirements = normaliseRequirements(audit.conformanceRequirements);
		if (clean(requirements.alternateVersion)) return true;
		return REQUIREMENT_KEYS.some(key => requirements[key].outcome || clean(requirements[key].note));
	}

	// ---- failures attributed to pages ----

	/** Every failure the audit records, with the pages it was found on.
	 *  `resolve.failOn(questionId)` names the answer that fails a check and
	 *  `resolve.criteriaFor(questionId)` the criteria it can fail. Both come
	 *  from the caller's question set. Findings carry their own
	 *  criteria. A failure on Site-wide is on every page. */
	function collectFailures(audit, resolve) {
		const source = isObject(audit) ? audit : {};
		const options = isObject(resolve) ? resolve : {};
		const failOn = typeof options.failOn === 'function' ? options.failOn : () => '';
		const criteriaFor = typeof options.criteriaFor === 'function' ? options.criteriaFor : () => [];
		const records = [];
		const pagesOf = (list, single) => {
			const ids = asList(list).map(clean).filter(Boolean);
			const one = clean(single);
			if (one && !ids.includes(one)) ids.push(one);
			return ids;
		};
		const add = (kind, id, ids, criteria, logged, mixedSources) => {
			const codes = Array.from(new Set(asList(criteria).map(clean).filter(Boolean)));
			const remaining = codes.filter(code => !['pass', 'na'].includes(source.criterionResults?.[code]?.result)
				|| utils.criterionResultPending(source, code));
			if (codes.length && !remaining.length) return;
			records.push({
				kind,
				id,
				siteWide: ids.includes(SITE_WIDE),
				pageIds: ids.filter(pageId => pageId !== SITE_WIDE),
				criteria: remaining,
				...(utils.isCarriedFailure(source, kind, id) ? { carriedFailure: true } : {}),
				...(logged ? { logged: true } : {}),
				...(mixedSources ? { mixedSources: true } : {}),
			});
		};
		const checklist = isObject(source.checklist) ? source.checklist : {};
		Object.keys(checklist).forEach(questionId => {
			const answer = checklist[questionId];
			if (!isObject(answer) || !answer.answer) return;
			const failing = failOn(questionId);
			if (!failing || answer.answer !== failing) return;
			add('check', questionId, pagesOf(answer.pages), criteriaFor(questionId));
		});
		asList(source.findings).filter(isObject).forEach(finding => {
			const criteria = utils.findingCriteria(finding).map(entry => entry.wcag).filter(code => /^\d+\.\d+\.\d+$/.test(code));
			if (finding.section !== 'p1-automated' && !criteria.length) return;
			const ids = finding.siteWide === true ? [SITE_WIDE] : pagesOf(finding.pages, finding.page);
			add('finding', clean(finding.id), ids, criteria, !utils.toolReported(finding), utils.mixedFindingSources(finding));
		});
		return records;
	}

	function failuresOnPage(failures, pageId) {
		return asList(failures).filter(record => record.siteWide || record.pageIds.includes(pageId));
	}

	// ---- derived outcomes ----

	/** Conformance level for the audit as a whole, from the criterion
	 *  coverage rows: any failing criterion means not met, every criterion
	 *  passing or not applicable means met, anything else is not determined. */
	function deriveConformanceLevel(coverageRows) {
		const rows = asList(coverageRows).filter(isObject);
		const failures = rows.filter(row => row.status === 'failing');
		const failing = failures.length;
		const open = rows.filter(row => !['failing', 'passing', 'na'].includes(row.status)).length;
		if (failing) return { outcome: 'not-met', failing, open,
			...(failures.every(row => row.carriedFailure) ? { carriedFailure: true } : {}) };
		if (!rows.length || open) return { outcome: 'undetermined', failing, open: open || 0 };
		return { outcome: 'met', failing, open };
	}

	function pageLabel(pageById, pageId) {
		const page = pageById[pageId];
		if (!page) return TEXT.unknownPage;
		return clean(page.name) || clean(page.url) || TEXT.unknownPage;
	}

	/** Each recorded process with its outcome. A step fails when a failure is
	 *  attributed to its page; a process fails when any step fails. With no
	 *  failing step, a process passes only once every criterion has an outcome
	 *  and every failure names its pages. Only a failure of a
	 *  Level A or AA criterion counts. */
	function deriveProcessOutcomes(audit, allFailures, level) {
		const counts = code => !utils.isLevelAaa(code);
		const failures = asList(allFailures)
			.map(record => ({ ...record, criteria: asList(record.criteria).filter(counts) }))
			.filter(record => record.criteria.length);
		const pageById = {};
		samplePagesOf(audit).forEach(page => { pageById[page.id] = page; });
		const unattributed = failures.some(record => !record.siteWide && !record.pageIds.length)
			|| Object.entries(audit?.criterionResults || {}).some(([code, entry]) =>
				entry.result === 'fail' && counts(code) && !failures.some(record => record.criteria.includes(code)
					&& (record.siteWide || record.pageIds.some(id => pageById[id]))));
		const criteriaOpen = isObject(level) ? level.outcome === 'undetermined' || level.open > 0 : level === 'undetermined';
		return normaliseProcesses(audit && audit.processes)
			.filter(process => clean(process.name) || process.steps.length)
			.map((process, position) => {
				const steps = process.steps.filter(step => step.pageId);
				const failingSteps = [];
				steps.forEach((step, index) => {
					const onPage = failuresOnPage(failures, step.pageId);
					if (!onPage.length) return;
					const criteria = Array.from(new Set(onPage.flatMap(record => record.criteria))).sort(compareCriteria);
					failingSteps.push({ number: index + 1, pageId: step.pageId, page: pageLabel(pageById, step.pageId), criteria,
						...(onPage.every(record => record.carriedFailure) ? { carriedFailure: true } : {}) });
				});
				let outcome = 'pass';
				if (failingSteps.length) outcome = 'fail';
				else if (!steps.length || unattributed || criteriaOpen) outcome = 'undetermined';
				return {
					id: process.id,
					name: clean(process.name) || TEXT.unnamedProcess(position + 1),
					steps: steps.map((step, index) => ({ number: index + 1, pageId: step.pageId, page: pageLabel(pageById, step.pageId), action: clean(step.action) })),
					outcome,
					failingSteps,
				};
			});
	}

	/** WCAG-EM 4.3: do the random pages show findings or content types the
	 *  structured sample does not? New findings are criteria failing on a
	 *  random page and on no structured page; new content is the auditor's
	 *  own judgement, recorded in projectDetails.randomSampleNewContent.
	 *  Finding nothing new is claimed only once testing is finished. A
	 *  retest comparison stays open while there is unchecked evidence it
	 *  depends on. A current random-page failure is new only if that criterion
	 *  has no current or carried failure on a structured page or without
	 *  a recorded page. */
	function deriveRandomComparison(audit, failures, coverageRows) {
		const random = randomPages(audit);
		const pd = isObject(audit && audit.projectDetails) ? audit.projectDetails : {};
		const note = clean(pd.randomSampleNote);
		const newContent = NEW_CONTENT_ANSWERS.includes(pd.randomSampleNewContent) ? pd.randomSampleNewContent : '';
		if (!random.length) return { status: 'no-random', randomCount: 0, newCriteria: [], newContent, note, needs: [] };
		const randomIds = new Set(random.map(page => page.id));
		const structuredIds = new Set(structuredPages(audit).map(page => page.id));
		if (!structuredIds.size) return { status: 'not-tested', randomCount: random.length, newCriteria: [], newContent, note, needs: [] };
		// A failure with no recorded page can already affect the structured sample.
		const possiblyStructured = { current: new Set(), carried: new Set() };
		const picked = { current: new Set(), carried: new Set() };
		asList(failures).forEach(record => {
			const state = utils.retestIssueRechecked(audit, record.kind, record.id) ? 'current' : 'carried';
			if (record.siteWide || !record.pageIds.length || record.pageIds.some(id => structuredIds.has(id))) {
				record.criteria.forEach(code => possiblyStructured[state].add(code));
			}
			if (!record.siteWide && record.pageIds.some(id => randomIds.has(id))) record.criteria.forEach(code => picked[state].add(code));
		});
		const unsettled = code => !possiblyStructured.current.has(code) && (possiblyStructured.carried.has(code) || !picked.current.has(code));
		// Checks are answered once for the whole sample and comparison needs
		// at least one tested Level A or AA outcome.
		const rows = asList(coverageRows).filter(isObject).filter(row => !utils.isLevelAaa(clean(row.criterion)));
		const checksOpen = !rows.some(row => !row.carriedFailure && ['passing', 'failing', 'needs-decision'].includes(row.status))
			|| rows.some(row => ['unanswered', 'partial', 'not-retested'].includes(row.status));
		const resultCarried = rows.some(row => row.handSet?.carried);
		const needs = [];
		if (checksOpen) needs.push('checks');
		if (!newContent) needs.push('content');
		if (resultCarried) needs.push('results');
		if (audit.retest && [...picked.current, ...picked.carried].some(unsettled)) needs.push('confirm');
		const newCriteria = Array.from(picked.current)
			.filter(code => !possiblyStructured.current.has(code) && !possiblyStructured.carried.has(code)).sort(compareCriteria);
		let status = 'content-not-recorded';
		if (audit.retest && needs.length) status = 'not-tested';
		else if (newCriteria.length) status = 'new-findings';
		else if (newContent === 'yes') status = 'new-content';
		else if (checksOpen) status = 'not-tested';
		else if (newContent === 'no') status = 'consistent';
		return { status, randomCount: random.length, newCriteria, newContent, note, needs };
	}

	/** The criteria that govern non-interference. A page that fails one of
	 *  them can interfere with the rest of the page, so recording
	 *  non-interference as met contradicts the audit's own results. */
	const NON_INTERFERENCE_CRITERIA = Object.freeze(['1.4.2', '2.1.2', '2.2.2', '2.3.1']);

	/** Which of the non-interference criteria fail while the audit records
	 *  non-interference as met, in criterion order. Empty when the auditor
	 *  recorded any other outcome or none fails. The recorded outcome is
	 *  never changed; the caller decides how to raise the conflict. */
	function nonInterferenceConflicts(audit, coverageRows) {
		const recorded = normaliseRequirements(isObject(audit) ? audit.conformanceRequirements : null);
		if (recorded.nonInterference.outcome !== 'met') return [];
		const failing = new Set(asList(coverageRows).filter(isObject)
			.filter(row => row.status === 'failing').map(row => clean(row.criterion)));
		return NON_INTERFERENCE_CRITERIA.filter(code => failing.has(code));
	}

	/** The five WCAG 2.2 conformance requirements for the audit as a whole:
	 *  conformance level and complete processes derived, the other three as
	 *  the auditor recorded them. */
	function deriveRequirements(audit, coverageRows, failures) {
		const level = deriveConformanceLevel(coverageRows);
		const processes = deriveProcessOutcomes(audit, failures, level);
		const recorded = normaliseRequirements(audit && audit.conformanceRequirements);
		const levelNotes = [];
		if (level.failing) levelNotes.push(TEXT.levelFailing(level.failing));
		else if (level.open) levelNotes.push(TEXT.levelOpen(level.open));
		if (level.carriedFailure) levelNotes.push(`${utils.NOT_CHECKED_AGAIN}.`);
		let processOutcome = 'not-recorded';
		const processNotes = [];
		if (processes.length) {
			const failing = processes.filter(process => process.outcome === 'fail');
			const open = processes.filter(process => process.outcome === 'undetermined');
			if (failing.length) {
				processOutcome = 'not-met';
				processNotes.push(TEXT.processesFailing(utils.joinWords(failing.map(process => process.name)), failing.length));
				if (failing.every(process => process.failingSteps.every(step => step.carriedFailure))) processNotes.push(`${utils.NOT_CHECKED_AGAIN}.`);
			} else if (open.length) {
				processOutcome = 'undetermined';
				processNotes.push(TEXT.processesOpen(utils.joinWords(open.map(process => process.name)), open.length));
			} else {
				processOutcome = 'met';
			}
		}
		const userRow = key => ({
			key,
			outcome: recorded[key].outcome || 'not-recorded',
			notes: clean(recorded[key].note) ? [clean(recorded[key].note)] : [],
			derived: false,
		});
		return [
			{ key: 'conformanceLevel', outcome: level.outcome, notes: levelNotes, derived: true },
			userRow('fullPages'),
			{ key: 'completeProcesses', outcome: processOutcome, notes: processNotes, derived: true },
			userRow('accessibilitySupported'),
			Object.assign(userRow('nonInterference'), { conflicts: nonInterferenceConflicts(audit, coverageRows) }),
		].map(row => Object.assign(row, { label: TEXT.requirementLabels[row.key], outcomeLabel: TEXT.outcomeLabels[row.outcome] }));
	}

	function compareCriteria(a, b) {
		const parts = value => String(value).split('.').map(part => Number(part) || 0);
		const left = parts(a);
		const right = parts(b);
		for (let i = 0; i < 3; i++) {
			if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0);
		}
		return 0;
	}

	function criterionNames(codes) {
		const names = Object.fromEntries(utils.wcagCriteria.map(entry => [entry.value, entry.text]));
		return utils.joinWords(asList(codes).map(code => names[code] || code));
	}

	// ---- report blocks ----

	function pageParts(page) {
		const name = clean(page.name) || clean(page.url);
		const url = clean(page.url);
		if (url && url !== name) return [{ text: `${name}: ` }, { text: url, href: url }];
		return url ? [{ text: name, href: url }] : [{ text: name }];
	}

	/** What the default report adds for an audit with a method record.
	 *  `context.coverageRows` are the criterion coverage rows and
	 *  `context.failures` the result of collectFailures.
	 *    scope        lines replacing the scope section's prompts, keyed
	 *                 'technologies' and 'alternateVersion'; a key is absent
	 *                 when nothing is recorded for it
	 *    methodology  paragraphs after the browsers sentence
	 *    sample       blocks replacing the sample section's prompts
	 *    outcomes     blocks after the conformance summary table
	 *  `context.processTables` gives the Word reading copy a table per process. */
	function reportBlocks(audit, context) {
		const source = isObject(audit) ? audit : {};
		const ctx = isObject(context) ? context : {};
		const failures = asList(ctx.failures);
		const pd = isObject(source.projectDetails) ? source.projectDetails : {};

		const scope = {};
		const technologies = technologiesList(pd.technologiesReliedUpon);
		if (technologies.length) scope.technologies = TEXT.technologies(utils.joinWords(technologies));
		const alternate = clean(normaliseRequirements(source.conformanceRequirements).alternateVersion);
		if (alternate) scope.alternateVersion = TEXT.alternateVersion(alternate);

		const methodology = [TEXT.methodSentence];
		const commissioner = clean(pd.evaluationCommissioner);
		if (commissioner) methodology.push(TEXT.commissioned(commissioner));

		const sample = [];
		const structured = structuredPages(source).filter(page => clean(page.name) || clean(page.url));
		const random = randomPages(source).filter(page => clean(page.name) || clean(page.url));
		sample.push({ type: 'heading', level: 3, text: TEXT.structuredHeading });
		if (structured.length) {
			sample.push({ type: 'paragraph', text: TEXT.structuredIntro });
			sample.push({
				type: 'list',
				items: structured.map(page => ({
					parts: pageParts(page),
					items: [{ parts: [{ text: clean(page.selectionReason) ? TEXT.reason(clean(page.selectionReason)) : TEXT.reasonMissing }] }],
				})),
			});
		} else {
			sample.push({ type: 'paragraph', text: TEXT.noStructured });
		}
		sample.push({ type: 'heading', level: 3, text: TEXT.randomHeading });
		if (random.length) {
			const method = clean(pd.randomSampleMethod);
			sample.push({ type: 'paragraph', text: TEXT.randomCount(random.length, structured.length) });
			sample.push({ type: 'paragraph', text: method ? TEXT.randomMethod(method) : TEXT.randomMethodMissing });
			sample.push({ type: 'list', items: random.map(page => ({ parts: pageParts(page) })) });
		} else {
			sample.push({ type: 'paragraph', text: TEXT.noRandom });
		}
		const level = deriveConformanceLevel(ctx.coverageRows);
		const processes = deriveProcessOutcomes(source, failures, level);
		sample.push({ type: 'heading', level: 3, text: TEXT.processesHeading });
		if (processes.length) {
			sample.push({ type: 'paragraph', text: TEXT.processesIntro });
			sample.push({
				type: 'list',
				items: processes.map(process => ({
					parts: [{ text: process.name }],
					items: process.steps.map(step => ({
						parts: [{ text: TEXT.step(step.number, step.page) }],
						items: step.action ? [{ parts: [{ text: TEXT.action(step.action) }] }] : [],
					})),
				})),
			});
		} else {
			sample.push({ type: 'paragraph', text: TEXT.noProcesses });
		}

		const outcomes = [];
		const requirements = deriveRequirements(source, ctx.coverageRows, failures);
		outcomes.push({ type: 'heading', level: 3, text: TEXT.requirementsHeading });
		outcomes.push({ type: 'paragraph', text: TEXT.requirementsIntro });
		outcomes.push({
			type: 'table',
			caption: TEXT.requirementsHeading,
			columns: TEXT.requirementsColumns.slice(),
			rows: requirements.map(row => [row.label, [row.outcomeLabel].concat(row.notes)]),
		});
		if (processes.length) {
			outcomes.push({ type: 'heading', level: 3, text: TEXT.processOutcomesHeading });
			outcomes.push({ type: 'paragraph', text: TEXT.processOutcomesIntro });
			if (ctx.processTables) processes.forEach(process => {
				const failing = new Map(process.failingSteps.map(step => [step.number, step]));
				const historical = process.failingSteps.length && process.failingSteps.every(step => step.carriedFailure);
				const caption = `${process.name} – ${TEXT.processOutcomeLabels[process.outcome]}${historical ? ` – ${utils.NOT_CHECKED_AGAIN}` : ''}`;
				outcomes.push({
					type: 'table',
					caption,
					description: TEXT.processOutcomesIntro,
					columns: TEXT.processOutcomeColumns.slice(),
					widths: [27, 20, 53],
					rows: process.steps.map(step => {
						const failure = failing.get(step.number);
						const outcome = failure ? TEXT.processOutcomeLabels.fail : (process.outcome === 'pass' ? TEXT.processOutcomeLabels.pass : TEXT.processStepWithoutFailure);
						return [`${step.number}. ${step.page}`, failure?.carriedFailure ? [outcome, utils.NOT_CHECKED_AGAIN] : [outcome],
							asList(failure?.criteria).map(code => criterionNames([code]))];
					}),
				});
			});
			else outcomes.push({
				type: 'list',
				items: processes.map(process => ({
					parts: [{ text: TEXT.processOutcome(process.name, TEXT.processOutcomeLabels[process.outcome]) }],
					items: process.failingSteps.map(step => ({
						parts: [
							{ text: step.criteria.length ? TEXT.failingStep(step.number, step.page, criterionNames(step.criteria)) : TEXT.failingStepUnmapped(step.number, step.page) },
							...(step.carriedFailure ? [{ text: ` ${utils.NOT_CHECKED_AGAIN}.` }] : []),
						],
					})),
				})),
			});
		}
		const comparison = deriveRandomComparison(source, failures, ctx.coverageRows);
		outcomes.push({ type: 'heading', level: 3, text: TEXT.comparisonHeading });
		outcomes.push({ type: 'paragraph', text: TEXT.comparison[comparison.status] });
		if (comparison.status === 'not-tested' && comparison.newContent === 'yes') outcomes.push({ type: 'paragraph', text: TEXT.comparison['new-content'] });
		if (comparison.newCriteria.length) outcomes.push({ type: 'paragraph', text: TEXT.newFindings(criterionNames(comparison.newCriteria)) });
		if (comparison.note) outcomes.push({ type: 'paragraph', text: TEXT.note(comparison.note) });

		return { scope, methodology, sample, outcomes };
	}

	return Object.freeze({
		RANDOM,
		RANDOM_SHARE,
		REQUIREMENT_KEYS,
		RECORDED_OUTCOMES,
		NEW_CONTENT_ANSWERS,
		DETAIL_FIELDS,
		TEXT,
		isRandomPage,
		structuredPages,
		randomPages,
		suggestedRandomCount,
		technologiesList,
		normaliseProcesses,
		normaliseRequirements,
		hasMethodRecord,
		collectFailures,
		deriveConformanceLevel,
		deriveProcessOutcomes,
		deriveRandomComparison,
		deriveRequirements,
		nonInterferenceConflicts,
		NON_INTERFERENCE_CRITERIA,
		reportBlocks,
	});
}));
