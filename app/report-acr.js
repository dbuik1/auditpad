/* Auditpad Accessibility Conformance Report (ACR): the WCAG edition of a
   report in the shape of VPAT version 2.5, built from an audit export's
   existing data. Only WCAG 2.2 Level A and AA are reported.

   buildAcr turns the audit into a neutral model: the report details, the
   applicable standards, the five conformance terms and one row per Level A
   and Level AA success criterion. docModel lays the model out as typed
   blocks for the Word writer (report-docx-writer.js); pageModel lays it out
   for the HTML report page (FettleReportExports.buildReportPage).

   Each criterion's conformance level comes from the criterion coverage
   roll-up (FettleStatementData.deriveCoverage, or the copy an export
   stamps as criterionCoverage) and the failures attributed to sample pages
   (WorkbenchMethod.collectFailures):
     passing                                  Supports
     not applicable                           Not Applicable
     failing, every failure names its pages
       and they cover at most half the sample Partially Supports
     failing, on more than half the sample,
       Site-wide, or on pages not recorded    Does Not Support
     not tested, partly answered, unanswered
       or not covered by any check            Not Evaluated
   A criterion that could not be tested is never a failure. A failure whose
   pages are unknown cannot show that it is limited, so it does not support.

   The remarks name every failing issue once per criterion, with the share
   of the sample it was found on; the audit's evidence is read, never
   changed or dropped.

   Pure: no DOM, no state. UMD: browser global `FettleAcr`, module in Node.
   Loads after question-bank.js, workbench-utils.js, wcag-exceptions.js,
   statement-data.js, workbench-method.js, report-exports.js,
   workbench-exports-method.js and report-document.js. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(
			require('./question-bank.js'),
			require('./workbench-utils.js'),
			require('./wcag-exceptions.js'),
			require('./statement-data.js'),
			require('./workbench-method.js'),
			require('./report-exports.js'),
			require('./workbench-exports-method.js'),
			require('./report-document.js'),
		);
	} else {
		root.FettleAcr = factory(root.AuditQuestionBank, root.WorkbenchUtils, root.WcagExceptions, root.FettleStatementData,
			root.WorkbenchMethod, root.FettleReportExports, root.WorkbenchExportsMethod, root.FettleReportDocument);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (bank, utils, wcag, statementData, method, reportExports, methodExports, reportDocument) {
	'use strict';

	if (!bank || !utils || !wcag || !statementData || !method || !reportExports || !methodExports || !reportDocument) {
		throw new Error('report-acr.js needs the question bank, the Workbench utilities, the WCAG catalogue, the statement data, the method record and the report modules loaded first');
	}

	const LEVELS = Object.freeze(['A', 'AA']);
	const CONFORMANCE = Object.freeze(['supports', 'partially-supports', 'does-not-support', 'not-applicable', 'not-evaluated']);

	// The conformance terms are the VPAT's defined terms, so they keep its
	// capitals wherever they print.
	const COPY = Object.freeze({
		title: 'Accessibility Conformance Report',
		edition: 'WCAG edition',
		basedOn: 'Based on VPAT® version 2.5',
		markNotice: 'VPAT is a registered service mark of the Information Technology Industry Council (ITI).',
		headings: Object.freeze({
			details: 'Report details',
			standards: 'Applicable standards',
			terms: 'Terms',
			report: 'WCAG 2.2 report',
		}),
		details: Object.freeze({
			productName: 'Product name',
			productVersion: 'Product version',
			reportDate: 'Report date',
			description: 'Product description',
			contact: 'Contact',
			notes: 'Notes',
			methods: 'Evaluation methods',
		}),
		methods: Object.freeze({
			sample: count => `Manual testing of ${count} sampled ${count === 1 ? 'page' : 'pages'} against WCAG 2.2 Level A and AA.`,
			browsers: list => `Browsers: ${list}.`,
			assistiveTech: list => `Assistive technology: ${list}.`,
		}),
		standards: Object.freeze({
			caption: 'Standards and guidelines in this report',
			columns: Object.freeze(['Standard or guideline', 'Included in this report']),
			rows: Object.freeze([
				Object.freeze(['Web Content Accessibility Guidelines 2.2, Level A', 'Yes']),
				Object.freeze(['Web Content Accessibility Guidelines 2.2, Level AA', 'Yes']),
				Object.freeze(['Web Content Accessibility Guidelines 2.2, Level AAA', 'No – not evaluated']),
			]),
		}),
		termsIntro: 'Each success criterion has one of these conformance levels.',
		levels: Object.freeze({
			supports: 'Supports',
			'partially-supports': 'Partially Supports',
			'does-not-support': 'Does Not Support',
			'not-applicable': 'Not Applicable',
			'not-evaluated': 'Not Evaluated',
		}),
		definitions: Object.freeze({
			supports: 'No failure of the criterion was found in the content evaluated.',
			'partially-supports': 'The criterion fails on some of the content, on no more than half of the sampled pages.',
			'does-not-support': 'The criterion fails on more than half of the sampled pages, or on pages that were not recorded.',
			'not-applicable': 'The content evaluated has nothing the criterion applies to.',
			'not-evaluated': 'The criterion was not tested, or its testing is not finished.',
		}),
		tableHeading: level => (level === 'A' ? 'Table 1: Success criteria, Level A' : 'Table 2: Success criteria, Level AA'),
		tableCaption: level => `WCAG 2.2 Level ${level} success criteria and their conformance`,
		columns: Object.freeze(['Criteria', 'Conformance Level', 'Remarks and Explanations']),
		remarks: Object.freeze({
			share: (affected, total) => `${affected} of ${total} sampled ${total === 1 ? 'page' : 'pages'}`,
			unrecorded: 'pages not recorded',
			withIssues: (issues, scope) => `${issues} (${scope}).`,
			noIssues: scope => `Fails (${scope}).`,
			untitledFinding: 'Automated finding with no description',
		}),
		// Messages the command line shows.
		exportMissing: 'Audit export not found: {path}',
		unreadable: 'The audit export could not be read: {message}',
		written: 'Wrote {path}',
		blankDetails: 'Fill in before sharing: {details}.',
	});

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const asObject = value => (isObject(value) ? value : {});
	const asList = value => (Array.isArray(value) ? value : []);
	const clean = value => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();

	// A criterion's catalogue entry: its number, its name as the report
	// prints it ("1.1.1 Non-text Content") and its level.
	function catalogue() {
		return utils.wcagCriteria
			.map(entry => ({ criterion: entry.value, name: entry.text, level: asObject(wcag.CRITERIA[entry.value]).level || '' }))
			.filter(entry => LEVELS.includes(entry.level))
			.sort((a, b) => statementData.compareCriteria(a.criterion, b.criterion));
	}

	function questionIndex(questionSet) {
		const index = {};
		Object.values(asObject(questionSet.checklistConfig)).forEach(questions => {
			asList(questions).forEach(question => {
				if (!isObject(question)) return;
				index[question.id] = question;
				const followUp = question.subQuestion;
				if (isObject(followUp)) index[followUp.id] = Object.assign({}, followUp, { parent: question.id });
			});
		});
		return index;
	}

	// The audit with the coverage rows its report prints: the export's
	// stamped copy, which reflects the question packs it was audited with,
	// else derived now and stamped, so the report model reads the same rows.
	function withCoverage(audit, questionSet) {
		if (Array.isArray(asObject(audit.criterionCoverage).criteria)) return audit;
		return Object.assign({}, audit, { criterionCoverage: { criteria: statementData.deriveCoverage(audit, questionSet).criteria } });
	}

	// An issue title as the report and the issue list give it, without its
	// closing punctuation, so a remark reads as a phrase. The ellipsis of a
	// title cut for length stays, so a remark never ends mid-phrase unmarked.
	function titleFrom(text) {
		const title = utils.issueTitle(text);
		return /\.{3}$/.test(title) ? title : title.replace(/[.!?]+$/, '').trim();
	}

	/* The conformance level for one criterion.
	     row        its coverage row, or null when no row covers it
	     failures   the failure records naming the criterion
	     sampleIds  the ids of the audit's sample pages
	   Returns { conformance, affected, total, recorded }. */
	function conformanceFor(row, failures, sampleIds) {
		const status = isObject(row) ? row.status : '';
		const total = asList(sampleIds).length;
		const result = { conformance: 'not-evaluated', affected: 0, total, recorded: true };
		if (status === 'passing') result.conformance = 'supports';
		else if (status === 'na') result.conformance = 'not-applicable';
		if (status !== 'failing') return result;

		const inSample = new Set(sampleIds);
		const affected = new Set();
		const records = asList(failures).filter(isObject);
		// A failing row with no failure behind it was failed by a check this
		// export cannot resolve, so its pages are unknown too.
		let recorded = records.length > 0 && total > 0;
		records.forEach(record => {
			if (record.siteWide) {
				sampleIds.forEach(id => affected.add(id));
				return;
			}
			const pages = asList(record.pageIds).filter(id => inSample.has(id));
			if (!pages.length) recorded = false;
			pages.forEach(id => affected.add(id));
		});
		result.recorded = recorded;
		result.affected = affected.size;
		result.conformance = recorded && affected.size * 2 <= total ? 'partially-supports' : 'does-not-support';
		return result;
	}

	function notEvaluatedRemark(row) {
		const earl = methodExports.TEXT.earl;
		const status = isObject(row) ? row.status : '';
		if (status === 'not-retested') return `${utils.NOT_CHECKED_AGAIN}.`;
		if (status === 'untested') {
			const reasons = asList(row.untestedReasons).map(clean).filter(Boolean);
			return reasons.length ? `${earl.untestedReasons(reasons.join('; '))}.` : '';
		}
		if (status === 'needs-decision') return earl.undecided;
		if (status === 'partial') return earl.partial;
		if (status === 'unanswered') return earl.unanswered;
		return earl.notCovered;
	}

	/* The ACR model for an audit export.
	     options.questionSet     the question set the audit was answered
	                             with; the shared bank by default
	     options.generationDate  the report date, YYYY-MM-DD
	     options.now             today, for a report date not given
	     options.organisation    true when the Word report goes onto an
	                             organisation's template, as for the
	                             report model (report-document.js
	                             reportOptions)
	   The conformance rows, dates, methods and contact come from the Word
	   report's model (buildReportModel), so a criterion reads here as it
	   does in the report's conformance summary. */
	function buildAcr(data, options) {
		const opts = asObject(options);
		const questionSet = isObject(opts.questionSet) ? opts.questionSet : bank;
		const questions = questionIndex(questionSet);
		const source = withCoverage(asObject(data), questionSet);
		const snapshot = asObject(source.criteriaSnapshot);
		const checklist = utils.offeredChecklist(source.checklist, Object.assign({}, questions, snapshot));
		const audit = Object.assign({}, source, { checklist });
		const report = reportDocument.buildReportModel(audit, {
			generationDate: opts.generationDate,
			now: opts.now,
			organisation: opts.organisation,
			images: 'sources',
		});
		const pd = asObject(audit.projectDetails);
		const rows = report.coverageRows();
		const rowByCode = new Map(rows.map(row => [clean(row.criterion), row]));

		// Failures read through the same checks the coverage rows name, so a
		// criterion's level and its remarks agree with its row.
		const criteriaByCheck = {};
		rows.forEach(row => {
			asList(row.failureQuestionIds || row.questionIds).forEach(qid => {
				(criteriaByCheck[qid] = criteriaByCheck[qid] || []).push(clean(row.criterion));
			});
		});
		const failures = method.collectFailures(audit, {
			failOn: qid => asObject(snapshot[qid]).failOn || asObject(questions[qid]).failOn || '',
			criteriaFor: qid => criteriaByCheck[qid] || [],
		});
		const findingById = new Map(asList(audit.findings).filter(isObject).map(finding => [clean(finding.id), finding]));
		const titleOf = record => {
			if (record.kind === 'finding') {
				const description = asObject(findingById.get(record.id)).description;
				if (record.mixedSources) {
					const titles = String(description || '').split(/\r?\n/).map(titleFrom).filter(Boolean);
					const credit = reportDocument.REPORT_COPY.mixed_finding_source.replace(/\.$/, '');
					return titles.length ? `${titles.join('; ')}. ${credit}` : credit;
				}
				return titleFrom(description) || COPY.remarks.untitledFinding;
			}
			const answer = asObject(checklist[record.id]);
			// A check with no wording of its own is named by its report
			// heading, never by the question put to the auditor.
			return titleFrom(answer.reportText) || titleFrom(answer.observed) || titleFrom(answer.component)
				|| clean(report.composer.checkTitle(record.id)) || record.id;
		};
		const sampleIds = asList(audit.samplePages).filter(page => isObject(page) && clean(page.id)).map(page => clean(page.id));

		const tables = LEVELS.map(level => ({
			level,
			heading: COPY.tableHeading(level),
			caption: COPY.tableCaption(level),
			rows: catalogue().filter(entry => entry.level === level).map(entry => {
				const row = rowByCode.get(entry.criterion) || null;
				const own = failures.filter(record => record.criteria.includes(entry.criterion));
				const outcome = conformanceFor(row, own, sampleIds);
				let remarks = '';
				if (outcome.conformance === 'not-evaluated') remarks = notEvaluatedRemark(row);
				else if (['partially-supports', 'does-not-support'].includes(outcome.conformance)) {
					const titles = [];
					own.forEach(record => {
						const title = titleOf(record);
						const marked = record.carriedFailure && title ? `${title} (${utils.NOT_CHECKED_AGAIN.toLowerCase()})` : title;
						if (marked && !titles.includes(marked)) titles.push(marked);
					});
					const scope = outcome.recorded ? COPY.remarks.share(outcome.affected, outcome.total) : COPY.remarks.unrecorded;
					remarks = titles.length ? COPY.remarks.withIssues(titles.join('; '), scope) : COPY.remarks.noIssues(scope);
				}
				return {
					criterion: entry.criterion,
					name: entry.name,
					conformance: outcome.conformance,
					conformanceLabel: COPY.levels[outcome.conformance],
					remarks: [
						row?.handSet?.pending || row?.carriedFailure ? '' : clean(row?.handSet?.reason),
						row?.carriedFailure && !own.some(record => record.carriedFailure) ? `${utils.NOT_CHECKED_AGAIN}.` : '',
						remarks,
					].filter(Boolean).join(' '),
					affectedPages: outcome.affected,
					sampledPages: outcome.total,
				};
			}),
		}));

		const dates = report.dates;
		const composer = report.composer;
		const env = asObject(pd.environment);
		const hasVisibleContact = contact => {
			if (!isObject(contact)) return false;
			const contactMethods = Array.isArray(contact.methods) ? contact.methods : null;
			const on = kind => contactMethods === null || contactMethods.includes(kind);
			return !!(clean(contact.name)
				|| (on('email') && clean(contact.email))
				|| (on('phone') && clean(contact.phone))
				|| (on('post') && clean(contact.other)));
		};
		const contacts = asList(pd.contacts).filter(hasVisibleContact);

		const productName = clean(pd['project-title']);
		const productVersion = clean(pd['product-version']);
		// A product without versions has no version line, rather than a line
		// left blank.
		const versionless = clean(pd['product-version-scheme']) === 'none';
		const url = clean(pd['project-url']);
		const description = [clean(pd['project-summary']), url].filter(Boolean);
		const notes = String(asObject(checklist['s-summary-text']).details || '')
			.split(/\n\s*\n/).map(clean).filter(Boolean);

		const namedEntry = entry => {
			if (!isObject(entry)) return clean(entry);
			const name = clean(entry.name);
			const version = clean(entry.version);
			return name ? (version ? `${name} ${version}` : name) : '';
		};
		const envToolNames = asList(env.tools).map(tool => (isObject(tool) ? clean(tool.name) : clean(tool))).filter(Boolean);
		const methods = [];
		const toolsPrefix = reportDocument.FILLED_TEXT.automatedTools('');
		const testersPrefix = reportDocument.FILLED_TEXT.testers('');
		const runsText = runs => asList(runs).map(run => (run && run.text) || '').join('');
		if (sampleIds.length) methods.push([{ text: COPY.methods.sample(sampleIds.length) }]);
		composer.methodologyEntries().forEach(entry => {
			const text = runsText(entry.runs);
			if (entry.kind === 'paragraph') methods.push(entry.runs);
			else if (text.startsWith(toolsPrefix)) {
				if (asList(pd.automatedTools).length) methods.push(entry.runs);
				else if (envToolNames.length) methods.push([{ text: `${toolsPrefix}${utils.joinWords(envToolNames)}` }]);
			} else if (text.startsWith(testersPrefix) && clean(pd['tester-name'])) methods.push(entry.runs);
		});
		const versions = asObject(pd.browserVersions);
		const legacyBrowsers = asList(pd.browsers).map(clean).filter(Boolean).map(name => (clean(versions[name]) ? `${name} ${clean(versions[name])}` : name));
		const browsers = legacyBrowsers.length ? legacyBrowsers : asList(env.browsers).map(namedEntry).filter(Boolean);
		if (browsers.length) methods.push([{ text: COPY.methods.browsers(utils.joinWords(browsers)) }]);
		const legacyAssistive = asList(pd.assistiveTech).map(clean).filter(Boolean);
		const envAssistive = asList(env.at).map(namedEntry).filter(Boolean);
		const assistiveNames = legacyAssistive.length
			? legacyAssistive
			: (envAssistive.length ? envAssistive : reportDocument.assistiveTechFromAnswers(Object.fromEntries(Object.entries(checklist)
				.filter(([id]) => !utils.isCopiedAnswer(source, id)))));
		if (assistiveNames.length) methods.push([{ text: COPY.methods.assistiveTech(utils.joinWords(assistiveNames)) }]);

		// A conformance report always carries its date, whatever the
		// organisation chose for its audit reports.
		const reportDate = reportDocument.reportFilenameDate(audit, dates);
		const details = [
			{ key: 'productName', label: COPY.details.productName, paragraphs: productName ? [[{ text: productName }]] : [] },
			...(versionless ? [] : [{ key: 'productVersion', label: COPY.details.productVersion, paragraphs: productVersion ? [[{ text: productVersion }]] : [] }]),
			{ key: 'reportDate', label: COPY.details.reportDate, paragraphs: [[{ text: utils.dateText(reportDate) }]] },
			{ key: 'description', label: COPY.details.description, paragraphs: description.map(text => [text === url ? { text, href: url } : { text }]) },
			{ key: 'contact', label: COPY.details.contact, paragraphs: contacts.length ? [composer.contactLineRuns] : [] },
			{ key: 'notes', label: COPY.details.notes, paragraphs: notes.map(text => [{ text }]) },
			{ key: 'methods', label: COPY.details.methods, items: methods },
		];

		return {
			title: COPY.title,
			edition: COPY.edition,
			basedOn: COPY.basedOn,
			markNotice: COPY.markNotice,
			productName,
			reportDate,
			details,
			blankDetails: details.filter(detail => !(detail.paragraphs || detail.items).length).map(detail => detail.label),
			standards: COPY.standards,
			terms: CONFORMANCE.map(key => ({ key, term: COPY.levels[key], definition: COPY.definitions[key] })),
			tables,
			fileStem: reportDocument.safeFilenameStem(`${COPY.title} ${productName}`, COPY.title),
		};
	}

	/* The ACR as typed blocks for the Word writer. Returns the writer's
	   model: { body, fields, language, title, core }. */
	function docModel(acr) {
		const body = [];
		const heading = (level, text) => body.push({ type: 'heading', level, runs: [{ text }] });
		const paragraph = (runs, extra) => body.push(Object.assign({ type: 'paragraph', runs: typeof runs === 'string' ? [{ text: runs }] : runs }, extra || {}));
		heading(1, acr.title);
		paragraph(acr.edition);
		paragraph(acr.basedOn);
		paragraph(acr.markNotice);

		heading(2, COPY.headings.details);
		acr.details.forEach(detail => {
			const label = { text: `${detail.label}: `, bold: true };
			if (detail.items) {
				paragraph([label], { keepWithNext: detail.items.length > 0 });
				if (detail.items.length) body.push({ type: 'list', ordered: false, items: detail.items.map(runs => ({ runs })) });
				return;
			}
			const [first, ...rest] = detail.paragraphs;
			paragraph([label].concat(first || []));
			rest.forEach(runs => paragraph(runs));
		});

		heading(2, COPY.headings.standards);
		body.push({ type: 'table', caption: acr.standards.caption, header: acr.standards.columns.slice(), rows: acr.standards.rows.map(row => row.slice()), widths: [70, 30] });

		heading(2, COPY.headings.terms);
		paragraph(COPY.termsIntro);
		body.push({ type: 'list', ordered: false, items: acr.terms.map(term => ({ runs: [{ text: term.term, bold: true }, { text: ` – ${term.definition}` }] })) });

		heading(2, COPY.headings.report);
		acr.tables.forEach(table => {
			heading(3, table.heading);
			body.push({
				type: 'table',
				caption: table.caption,
				header: COPY.columns.slice(),
				rows: table.rows.map(row => [row.name, row.conformanceLabel, row.remarks]),
				widths: [30, 20, 50],
			});
		});

		const title = acr.productName ? `${acr.title} for ${acr.productName}` : acr.title;
		return {
			body,
			fields: {},
			language: 'en-GB',
			title,
			core: { title, revision: 1 },
		};
	}

	/* The ACR as the HTML report page's model
	   (FettleReportExports.buildReportPage). */
	function pageModel(acr) {
		const parts = runs => asList(runs).map(run => (run.href ? { text: run.text, href: run.href } : { text: run.text }));
		const detailBlocks = [];
		acr.details.forEach(detail => {
			const label = { text: `${detail.label}: `, strong: true };
			if (detail.items) {
				detailBlocks.push({ type: 'paragraph', parts: [label] });
				if (detail.items.length) detailBlocks.push({ type: 'list', items: detail.items.map(runs => ({ parts: parts(runs) })) });
				return;
			}
			const [first, ...rest] = detail.paragraphs;
			detailBlocks.push({ type: 'paragraph', parts: [label].concat(parts(first)) });
			rest.forEach(runs => detailBlocks.push({ type: 'paragraph', parts: parts(runs) }));
		});
		const reportBlocks = [];
		acr.tables.forEach(table => {
			reportBlocks.push({ type: 'heading', level: 3, text: table.heading });
			reportBlocks.push({
				type: 'table',
				caption: table.caption,
				columns: COPY.columns.slice(),
				rows: table.rows.map(row => [[row.name], [row.conformanceLabel], [row.remarks]]),
			});
		});
		return {
			title: acr.title,
			subtitle: acr.edition,
			bylines: [acr.basedOn, acr.markNotice],
			contentsLabel: 'Contents',
			sections: [
				{ heading: COPY.headings.details, blocks: detailBlocks },
				{ heading: COPY.headings.standards, blocks: [{ type: 'table', caption: acr.standards.caption, columns: acr.standards.columns.slice(), rows: acr.standards.rows.map(row => row.map(cell => [cell])) }] },
				{ heading: COPY.headings.terms, blocks: [
					{ type: 'paragraph', text: COPY.termsIntro },
					{ type: 'list', items: acr.terms.map(term => ({ parts: [{ text: term.term, strong: true }, { text: ` – ${term.definition}` }] })) },
				] },
				{ heading: COPY.headings.report, blocks: reportBlocks },
			],
		};
	}

	function buildHtml(acr) {
		return reportExports.buildReportPage(pageModel(acr));
	}

	return Object.freeze({
		COPY,
		LEVELS,
		CONFORMANCE,
		conformanceFor,
		buildAcr,
		docModel,
		pageModel,
		buildHtml,
	});
}));
