/* Auditpad Workbench — the method record CSV and the EARL results export.

   Two exports beside the findings list, built from the WCAG-EM 2.0 method
   record (workbench-method.js) and the criterion coverage rows
   (FettleStatementData.deriveCoverage). Both work from a file:// copy.

   The method record CSV is one table, one record per row, the first column
   naming the kind of record:
     Evaluation    one row per field: audit name, scope, commissioner,
                   evaluator, methodology, conformance target, each
                   technology relied upon, evaluation date, export date and
                   the random sample's method, content answer and note
     Sample page   one row per sample page: name, address, Structured or
                   Random sample, the reason it was chosen, its page states
                   and the processes it is a step of
     Process step  one row per step of each complete process, in order, with
                   its page and the action taken; a process with no steps
                   has one row with the process name alone
   Fields a record kind does not use stay empty, so the table sorts and
   filters as one sheet. It goes through report-exports.js's toCsv, the
   findings list's writer: RFC 4180 quoting, CRLF, a byte order mark, and an
   apostrophe before any cell a spreadsheet would read as a formula.

   The EARL results are W3C EARL 1.0 as JSON-LD, shaped as the WCAG-EM
   Report Tool writes an evaluation (Evaluation, defineScope, exploreTarget,
   selectSample, auditSample, reportFindings), so that tool and other EARL
   readers can load it:
     - one earl:Assertion per success criterion for the sample as a whole,
       its subject the website, its outcome from the coverage status:
         failing  earl:failed        passing      earl:passed
         na       earl:inapplicable  partial, needs-decision  earl:cantTell
         untested, unanswered, not-assessed     earl:untested
     - one earl:Assertion per page and criterion where a failure is
       attributed to that page (a Site-wide failure is on every page),
       outcome earl:failed. A pass is recorded for the sample, never per
       page, because checks are answered once for the whole sample.
     - the test is the criterion in WCAG 2.2 (WCAG22:<fragment>), typed
       earl:TestCriterion and earl:TestRequirement;
     - the assertor is the evaluator and Auditpad Workbench, the evaluator
       as main assertor when named;
     - the mode is earl:manual, or earl:semiAuto where only automated
       findings decide the outcome.
   Level A and AA criteria are always asserted, the conformance target being
   WCAG 2.2 Level AA; another criterion only when it has a result.

   Pure: no DOM, no state. UMD: browser global `WorkbenchExportsMethod`,
   module in Node. Loads after workbench-utils.js, workbench-method.js and
   report-exports.js; reads wcag-exceptions.js's criterion fragments when it
   is present. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(
			require('./workbench-utils.js'),
			require('./workbench-method.js'),
			require('./report-exports.js'),
			() => require('./wcag-exceptions.js'),
		);
	} else {
		root.WorkbenchExportsMethod = factory(root.WorkbenchUtils, root.WorkbenchMethod, root.FettleReportExports, () => root.WcagExceptions);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (utils, method, csv, wcagExceptions) {
	'use strict';

	if (!utils || !method || !csv || typeof csv.toCsv !== 'function') {
		throw new Error('workbench-exports-method.js needs workbench-utils.js, workbench-method.js and report-exports.js loaded first');
	}

	const TOOL_NAME = 'Auditpad Workbench';
	const WCAG_VERSION = '2.2';
	const CONFORMANCE_TARGET = 'AA';
	const TARGET_LEVELS = Object.freeze(['A', 'AA']);
	const RESULT_STATUSES = Object.freeze(['failing', 'passing', 'na', 'partial', 'untested', 'needs-decision', 'not-retested']);

	const TEXT = Object.freeze({
		recordKinds: Object.freeze({ evaluation: 'Evaluation', page: 'Sample page', step: 'Process step' }),
		fields: Object.freeze({
			auditName: 'Audit name',
			scope: 'Scope',
			scopeDescription: 'Scope description',
			commissioner: 'Evaluation commissioner',
			evaluator: 'Evaluator',
			evaluatorTeam: 'Evaluator team',
			methodology: 'Methodology',
			conformanceTarget: 'Conformance target',
			technology: 'Technology relied upon',
			evaluationDate: 'Evaluation date',
			exportDate: 'Exported',
			randomMethod: 'Random sample selection method',
			randomNewContent: 'Random sample shows new types of content',
			randomNote: 'Random sample note',
		}),
		methodologyValue: 'WCAG-EM 2.0',
		conformanceTargetValue: 'WCAG 2.2 Level AA',
		newContentAnswers: Object.freeze({ yes: 'Yes', no: 'No' }),
		samples: Object.freeze({ structured: 'Structured sample', random: 'Random sample' }),
		unnamedProcess: number => `Process ${number}`,
		unknownPage: 'A page no longer in the sample',
		earl: Object.freeze({
			untestedReasons: reasons => `Not tested: ${reasons}`,
			notCovered: 'Not covered by the checklist.',
			unanswered: 'No check for this criterion has an answer yet.',
			undecided: 'No result has been recorded for this criterion yet.',
			partial: 'Some checks for this criterion have no outcome yet.',
			failingCheck: text => `Failing check: ${text}`,
			failingFinding: text => `Automated finding: ${text}`,
			loggedFinding: text => `Logged finding: ${text}`,
			mixedFinding: text => `Automated testing and auditor observation. ${text}`,
			failingCounts: (checks, findings) => {
				const parts = [];
				if (checks) parts.push(`${checks} failing ${checks === 1 ? 'check' : 'checks'}`);
				if (findings) parts.push(`${findings} ${findings === 1 ? 'finding' : 'findings'}`);
				return parts.length ? `Failed by ${parts.join(' and ')}.` : '';
			},
			toolDescription: version => `Version ${version}`,
		}),
	});

	const COLUMNS = Object.freeze([
		Object.freeze({ key: 'record', label: 'Record' }),
		Object.freeze({ key: 'field', label: 'Field' }),
		Object.freeze({ key: 'value', label: 'Value' }),
		Object.freeze({ key: 'page', label: 'Page' }),
		Object.freeze({ key: 'url', label: 'Page URL' }),
		Object.freeze({ key: 'sample', label: 'Sample' }),
		Object.freeze({ key: 'reason', label: 'Selection reason' }),
		Object.freeze({ key: 'states', label: 'Page states' }),
		Object.freeze({ key: 'process', label: 'Process' }),
		Object.freeze({ key: 'step', label: 'Step' }),
		Object.freeze({ key: 'action', label: 'Action' }),
	]);

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}
	function asList(value) {
		return Array.isArray(value) ? value : [];
	}
	function clean(value) {
		return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
	}
	function details(audit) {
		return isObject(audit) && isObject(audit.projectDetails) ? audit.projectDetails : {};
	}
	function pagesOf(audit) {
		return asList(isObject(audit) ? audit.samplePages : null).filter(page => isObject(page) && page.id);
	}
	function pageName(page) {
		return clean(page.name) || clean(page.url);
	}
	function isoDate(now) {
		return utils.localIsoDate(now);
	}
	function webAddress(value) {
		const text = clean(value);
		return /^https?:\/\/\S+$/i.test(text) ? text : '';
	}

	// ---- The method record CSV ----

	/** Does the audit carry a method record to export? */
	function hasMethodRecordData(audit) {
		return method.hasMethodRecord(audit);
	}

	function testingDates(audit) {
		const pd = details(audit);
		const profile = isObject(audit) && isObject(audit.contentProfile) ? audit.contentProfile : {};
		return utils.reportDatesInForce({ start: pd['audit-start-date'], finish: pd['audit-date'] }, profile.reportDates).testing;
	}

	/** The method record as rows keyed by COLUMNS. `options.now` dates the
	 *  export. */
	function methodRecordRows(audit, options) {
		const opts = isObject(options) ? options : {};
		const pd = details(audit);
		const kinds = TEXT.recordKinds;
		const rows = [];
		const field = (name, value) => {
			const text = clean(value);
			if (text) rows.push({ record: kinds.evaluation, field: name, value: text });
		};
		field(TEXT.fields.auditName, pd['project-title']);
		field(TEXT.fields.scope, pd['project-url']);
		field(TEXT.fields.scopeDescription, pd['project-summary']);
		field(TEXT.fields.commissioner, pd.evaluationCommissioner);
		field(TEXT.fields.evaluator, pd['tester-name']);
		field(TEXT.fields.evaluatorTeam, pd['tester-department']);
		field(TEXT.fields.methodology, TEXT.methodologyValue);
		field(TEXT.fields.conformanceTarget, TEXT.conformanceTargetValue);
		method.technologiesList(pd.technologiesReliedUpon).forEach(name => field(TEXT.fields.technology, name));
		const tested = testingDates(audit);
		field(TEXT.fields.evaluationDate, [tested.start, tested.finish].filter(Boolean).join(' to '));
		field(TEXT.fields.exportDate, isoDate(opts.now));
		field(TEXT.fields.randomMethod, pd.randomSampleMethod);
		field(TEXT.fields.randomNewContent, TEXT.newContentAnswers[pd.randomSampleNewContent]);
		field(TEXT.fields.randomNote, pd.randomSampleNote);

		const pages = pagesOf(audit);
		const pageById = {};
		pages.forEach(page => { pageById[page.id] = page; });
		const processes = method.normaliseProcesses(isObject(audit) ? audit.processes : null)
			.filter(process => clean(process.name) || process.steps.length)
			.map((process, index) => Object.assign({}, process, { label: clean(process.name) || TEXT.unnamedProcess(index + 1) }));

		pages.forEach(page => {
			const inProcesses = processes.filter(process => process.steps.some(step => step.pageId === page.id)).map(process => process.label);
			rows.push({
				record: kinds.page,
				page: pageName(page),
				url: clean(page.url),
				sample: method.isRandomPage(page) ? TEXT.samples.random : TEXT.samples.structured,
				reason: clean(page.selectionReason),
				states: asList(page.states).map(clean).filter(Boolean),
				process: inProcesses,
			});
		});
		// Steps keep the numbers the record shows, including a step whose page
		// is not chosen yet, which exports with its page cells empty.
		processes.forEach(process => {
			if (!process.steps.length) {
				rows.push({ record: kinds.step, process: process.label });
				return;
			}
			process.steps.forEach((step, index) => {
				const page = step.pageId ? pageById[step.pageId] : null;
				rows.push({
					record: kinds.step,
					process: process.label,
					step: String(index + 1),
					page: page ? pageName(page) : (step.pageId ? TEXT.unknownPage : ''),
					url: page ? clean(page.url) : '',
					action: clean(step.action),
				});
			});
		});
		return rows;
	}

	function buildMethodRecordCsv(audit, options) {
		return csv.toCsv(COLUMNS, methodRecordRows(audit, options));
	}

	// ---- EARL 1.0 as JSON-LD ----

	// The WCAG-EM Report Tool's evaluation context, with WCAG 2.2, the EARL
	// assertor terms and the outcome and mode values resolved as IRIs.
	const CONTEXT = Object.freeze({
		wcagem: 'http://www.w3.org/TR/WCAG-EM/#',
		Evaluation: 'wcagem:procedure',
		defineScope: 'wcagem:step1',
		scope: 'wcagem:step1a',
		conformanceTarget: Object.freeze({ '@id': 'wcagem:step1b', '@type': '@vocab' }),
		exploreTarget: 'wcagem:step2',
		technologiesReliedUpon: 'wcagem:step2d',
		selectSample: 'wcagem:step3',
		structuredSample: 'wcagem:step3a',
		randomSample: 'wcagem:step3b',
		Website: 'wcagem:website',
		Webpage: 'wcagem:webpage',
		auditSample: 'wcagem:step4',
		reportFindings: 'wcagem:step5',
		commissioner: 'wcagem:commissioner',
		evaluator: 'wcagem:evaluator',
		evaluationSpecifics: 'wcagem:step5b',
		WCAG22: 'http://www.w3.org/TR/WCAG22/#',
		WAI: 'http://www.w3.org/WAI/',
		A: 'WAI:WCAG2A-Conformance',
		AA: 'WAI:WCAG2AA-Conformance',
		AAA: 'WAI:WCAG2AAA-Conformance',
		wcagVersion: 'WAI:standards-guidelines/wcag/#versions',
		earl: 'http://www.w3.org/ns/earl#',
		Assertion: 'earl:Assertion',
		Assertor: 'earl:Assertor',
		Software: 'earl:Software',
		TestMode: 'earl:TestMode',
		TestCriterion: 'earl:TestCriterion',
		TestRequirement: 'earl:TestRequirement',
		TestSubject: 'earl:TestSubject',
		TestResult: 'earl:TestResult',
		OutcomeValue: 'earl:OutcomeValue',
		Pass: 'earl:Pass',
		Fail: 'earl:Fail',
		CannotTell: 'earl:CannotTell',
		NotApplicable: 'earl:NotApplicable',
		NotTested: 'earl:NotTested',
		assertedBy: 'earl:assertedBy',
		mainAssertor: 'earl:mainAssertor',
		mode: Object.freeze({ '@id': 'earl:mode', '@type': '@id' }),
		result: 'earl:result',
		subject: 'earl:subject',
		test: 'earl:test',
		outcome: 'earl:outcome',
		dcterms: 'http://purl.org/dc/terms/',
		title: 'dcterms:title',
		description: 'dcterms:description',
		date: 'dcterms:date',
		hasPart: 'dcterms:hasPart',
		source: Object.freeze({ '@id': 'dcterms:source', '@type': '@id' }),
		id: '@id',
		type: '@type',
		language: '@language',
	});

	const OUTCOMES = Object.freeze({
		passed: Object.freeze({ id: 'earl:passed', type: Object.freeze(['OutcomeValue', 'Pass']) }),
		failed: Object.freeze({ id: 'earl:failed', type: Object.freeze(['OutcomeValue', 'Fail']) }),
		cantTell: Object.freeze({ id: 'earl:cantTell', type: Object.freeze(['OutcomeValue', 'CannotTell']) }),
		inapplicable: Object.freeze({ id: 'earl:inapplicable', type: Object.freeze(['OutcomeValue', 'NotApplicable']) }),
		untested: Object.freeze({ id: 'earl:untested', type: Object.freeze(['OutcomeValue', 'NotTested']) }),
	});

	// Coverage status (statement-data.js deriveCoverage) to EARL outcome.
	const STATUS_OUTCOMES = Object.freeze({
		failing: 'failed',
		passing: 'passed',
		na: 'inapplicable',
		partial: 'cantTell',
		'needs-decision': 'cantTell',
		untested: 'untested',
		unanswered: 'untested',
		'not-assessed': 'untested',
		'not-retested': 'untested',
	});

	function outcomeForStatus(status) {
		return STATUS_OUTCOMES[status] || 'untested';
	}

	/** Does the audit hold results EARL can carry: a sample page and at
	 *  least one criterion with a result? */
	function hasEarlData(audit, coverageRows) {
		if (!pagesOf(audit).length) return false;
		return asList(coverageRows).some(row => isObject(row) && RESULT_STATUSES.includes(row.status));
	}

	function criterionInfo(code) {
		let catalogue = null;
		try { catalogue = wcagExceptions(); } catch (err) { catalogue = null; }
		const known = catalogue && catalogue.CRITERIA ? catalogue.CRITERIA[code] : null;
		const entry = utils.wcagCriteria.find(item => item.value === code);
		const name = entry ? entry.text.replace(/^\d+\.\d+\.\d+\s*/, '') : '';
		const slug = known && known.slug
			? known.slug
			: name.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
		return { code, level: known ? known.level : '', title: entry ? entry.text : code, slug };
	}

	function testFor(code) {
		const info = criterionInfo(code);
		return {
			id: `WCAG22:${info.slug || code}`,
			type: ['TestCriterion', 'TestRequirement'],
			title: info.title,
		};
	}

	function subjectForPage(page, index) {
		const address = webAddress(page.url);
		const subject = {
			id: `_:page_${index + 1}`,
			type: ['TestSubject', 'Webpage'],
			title: pageName(page),
			description: clean(page.url),
		};
		if (address) subject.source = address;
		return subject;
	}

	function websiteSubject(pd) {
		const address = webAddress(pd['project-url']);
		const subject = {
			id: '_:website',
			type: ['TestSubject', 'Website'],
			title: clean(pd['project-title']),
			description: clean(pd['project-url']),
		};
		if (address) subject.source = address;
		return subject;
	}

	function assertorFor(pd, version) {
		const tool = {
			id: '_:fettle',
			type: ['Assertor', 'Software'],
			title: TOOL_NAME,
			description: TEXT.earl.toolDescription(version || utils.WORKBENCH_VERSION || ''),
		};
		const name = clean(pd['tester-name']);
		if (!name) return tool;
		const evaluator = { id: '_:evaluator', type: 'Assertor', title: name };
		return { id: '_:assertor', type: 'Assertor', title: name, mainAssertor: evaluator, hasPart: [evaluator, tool] };
	}

	function sampleResultDescription(row) {
		if (row.status === 'not-retested') return utils.NOT_CHECKED_AGAIN;
		if (row.status === 'untested') {
			const reasons = asList(row.untestedReasons).map(clean).filter(Boolean);
			return reasons.length ? TEXT.earl.untestedReasons(reasons.join('; ')) : '';
		}
		if (row.status === 'not-assessed') return TEXT.earl.notCovered;
		if (row.status === 'unanswered') return TEXT.earl.unanswered;
		if (row.status === 'needs-decision') return TEXT.earl.undecided;
		if (row.status === 'partial') return TEXT.earl.partial;
		return '';
	}

	function sampleMode(row) {
		const decidedByChecks = (row.failingChecks || 0) + (row.passingChecks || 0) + (row.naChecks || 0);
		return !decidedByChecks && row.findingCount && !row.hasManualFinding ? 'earl:semiAuto' : 'earl:manual';
	}

	function describeEarlFinding(record, title) {
		if (record.mixedSources) return TEXT.earl.mixedFinding(title);
		return record.logged ? TEXT.earl.loggedFinding(title) : TEXT.earl.failingFinding(title);
	}

	function defaultDescribeFailure(record) {
		return record.kind === 'finding'
			? describeEarlFinding(record, record.id)
			: TEXT.earl.failingCheck(record.id);
	}

	/** The evaluation as an EARL 1.0 JSON-LD document.
	 *    options.coverageRows    criterion coverage rows
	 *    options.failures        WorkbenchMethod.collectFailures result
	 *    options.describeFailure record => one line naming the failure
	 *    options.now             the export date
	 *    options.version         the Workbench version */
	function buildEarl(audit, options) {
		const opts = isObject(options) ? options : {};
		const pd = details(audit);
		const date = isoDate(opts.now);
		const describe = typeof opts.describeFailure === 'function' ? opts.describeFailure : defaultDescribeFailure;
		const assertor = assertorFor(pd, opts.version);
		const website = websiteSubject(pd);
		const pages = pagesOf(audit);
		const subjectById = {};
		pages.forEach((page, index) => { subjectById[page.id] = subjectForPage(page, index); });

		const assertion = (subject, code, outcome, mode, description, historical) => {
			const result = { type: 'TestResult', ...(historical ? {} : { date }), outcome: OUTCOMES[outcome] };
			if (description) result.description = description;
			return { type: 'Assertion', date, mode, assertedBy: assertor, subject, test: testFor(code), result };
		};

		// A website-level failure is described by every failure behind it, in
		// the per-page assertions' words, or by its counts where the caller
		// passed no failures.
		const manual = new Map(asList(opts.coverageRows).filter(row => row?.handSet && !row.handSet.pending).map(row => [row.criterion, row.handSet]));
		const perPage = new Map();
		const linesByCode = new Map();
		asList(opts.failures).filter(isObject).forEach(record => {
			const ids = record.siteWide ? pages.map(page => page.id) : asList(record.pageIds).filter(id => subjectById[id]);
			const line = [record.carriedFailure ? `${utils.NOT_CHECKED_AGAIN}.` : '', clean(describe(record))].filter(Boolean).join(' ');
			asList(record.criteria).map(clean).filter(code => /^\d+\.\d+\.\d+$/.test(code)).forEach(code => {
				if (manual.has(code) && manual.get(code).result !== 'fail') return;
				if (!linesByCode.has(code)) linesByCode.set(code, []);
				if (line && !linesByCode.get(code).includes(line)) linesByCode.get(code).push(line);
				ids.forEach(pageId => {
					const key = `${pageId}\u0000${code}`;
					if (!perPage.has(key)) perPage.set(key, { pageId, code, lines: [], manual: false, historical: true });
					const entry = perPage.get(key);
					if (!record.carriedFailure) entry.historical = false;
					if (line && !entry.lines.includes(line)) entry.lines.push(line);
					if (record.kind !== 'finding' || record.logged) entry.manual = true;
				});
			});
		});
		const auditSample = [];
		asList(opts.coverageRows).filter(isObject).forEach(row => {
			const code = clean(row.criterion);
			if (!/^\d+\.\d+\.\d+$/.test(code)) return;
			const level = criterionInfo(code).level;
			if (level && !TARGET_LEVELS.includes(level) && !RESULT_STATUSES.includes(row.status)) return;
			if (row.handSet && !row.handSet.pending) {
				const reason = row.carriedFailure ? utils.NOT_CHECKED_AGAIN : row.handSet.reason;
				auditSample.push(assertion(website, code, outcomeForStatus(row.status), 'earl:manual', reason, row.carriedFailure));
				return;
			}
			const description = row.carriedFailure && !linesByCode.get(code)?.length ? utils.NOT_CHECKED_AGAIN : row.status === 'failing'
				? ((linesByCode.get(code) || []).join('\n') || TEXT.earl.failingCounts(row.failingChecks || 0, row.findingCount || 0))
				: sampleResultDescription(row);
			auditSample.push(assertion(website, code, outcomeForStatus(row.status), sampleMode(row), description,
				row.carriedFailure || row.status === 'not-retested'));
		});

		const pageOrder = pages.map(page => page.id);
		Array.from(perPage.values())
			.sort((a, b) => pageOrder.indexOf(a.pageId) - pageOrder.indexOf(b.pageId) || utils.compareCriterionText(a.code, b.code))
			.forEach(entry => {
				const reason = entry.historical ? entry.lines.join('\n') : manual.get(entry.code)?.reason || entry.lines.join('\n');
				auditSample.push(assertion(subjectById[entry.pageId], entry.code, 'failed',
					entry.manual || manual.has(entry.code) ? 'earl:manual' : 'earl:semiAuto', reason, entry.historical));
			});

		const tested = testingDates(audit);
		const reportFindings = { title: clean(pd['project-title']), date: tested.finish || tested.start || date };
		const commissioner = clean(pd.evaluationCommissioner);
		if (commissioner) reportFindings.commissioner = commissioner;
		const evaluator = clean(pd['tester-name']);
		if (evaluator) reportFindings.evaluator = evaluator;
		reportFindings.evaluationSpecifics = `${TOOL_NAME} ${opts.version || utils.WORKBENCH_VERSION || ''}`.trim();

		return {
			'@context': CONTEXT,
			type: 'Evaluation',
			language: 'en',
			defineScope: {
				id: '_:defineScope',
				scope: { title: clean(pd['project-title']), description: clean(pd['project-url']) },
				wcagVersion: WCAG_VERSION,
				conformanceTarget: CONFORMANCE_TARGET,
			},
			exploreTarget: {
				id: '_:exploreTarget',
				technologiesReliedUpon: method.technologiesList(pd.technologiesReliedUpon),
			},
			selectSample: {
				id: '_:selectSample',
				structuredSample: pages.filter(page => !method.isRandomPage(page)).map(page => subjectById[page.id]),
				randomSample: pages.filter(page => method.isRandomPage(page)).map(page => subjectById[page.id]),
			},
			auditSample,
			reportFindings,
		};
	}

	function buildEarlJson(audit, options) {
		return `${JSON.stringify(buildEarl(audit, options), null, 2)}\n`;
	}

	return Object.freeze({
		TEXT,
		COLUMNS,
		CONTEXT,
		OUTCOMES,
		STATUS_OUTCOMES,
		hasMethodRecordData,
		methodRecordRows,
		buildMethodRecordCsv,
		hasEarlData,
		outcomeForStatus,
		describeEarlFinding,
		buildEarl,
		buildEarlJson,
	});
}));
