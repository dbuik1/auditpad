/* Auditpad report document: composes a Word report's content from an audit
   export, as typed blocks the Word writer (report-docx-writer.js) renders
   onto any organisation's template.

   The composition is a report format's: the same sections, wording, order
   and evidence as report-kit/generate_report.py, which stays the reference
   (the JS/Python parity smokes compare their output). A format is its
   content contract and its layout (report-content-contract.js): the
   layout names the sections, markers and fields its tagged template
   carries and the heading path that anchors each of the contract's areas,
   so a further format is data this file interprets rather than code. The
   section skeleton is read from the format's tagged template — the
   shipped one is report-kit/report_template_tagged.docx — through
   FettleDocxWriter.readSkeleton, so the report's fixed text has one home.

   This is the one composer of the report's content. buildReportModel
   resolves a composition's options once (reportOptions) and builds every
   section's wording and evidence independent of any template, through
   createComposer; compose places it on the template for Word, reportModel
   lays it out as the HTML report's page (report-exports.js renders it), and
   the Workbench's report previews draw the same entries through pageBlocks. A
   supplied report format changes where answers sit and whether severity
   prints, so the page and the previews serve every format, and compose
   writes any format onto its own template.

   Block shapes (all text is plain; the template's styles do the rest):
     { type: 'heading', level, runs, pageBreakBefore? }
     { type: 'paragraph', runs, role?: 'title'|'noSpacing', bold?, keepWithNext? }
     { type: 'list', ordered, items: [{ runs, children? }] }
     { type: 'image', bytes, alt, maxWidthMm }
     { type: 'table', header, rows, widths }
   A run is { text, href?, bold? }. A table cell is runs, { paragraphs } or
   { blocks }, which holds paragraphs, lists and images.

   A format may carry a structure (report-structure.js): its own sections,
   fixed text and repeats, in its own order. The composer then fills that
   structure from the audit, for Word, the page and the previews alike, and
   the template gives the cover and the styles only.

   An audit carrying a WCAG-EM method record (workbench-method.js) adds the
   method's sample, process and conformance-requirement sections; without
   one, and whenever the report goes onto an organisation's template
   (options.organisation, or options.methodRecord false), the composition
   is unchanged. An export carrying a retest's
   issue comparison (retestIssueComparison, derived by
   retestIssueComparison() from retest.baseIssues) adds "Changes since the
   last audit" before Areas to follow up; without it, nothing changes.

   Loads in the browser as a classic script (window.FettleReportDocument)
   after report-content-contract.js, report-readiness-contract.js,
   report-readiness.js, workbench-utils.js, workbench-method.js and
   report-docx-writer.js, and workbench-environment.js and
   report-structure.js when they are there, and in Node through require.
   wcag-exceptions.js, which gives each criterion its level, is read when a
   structure asks for one, so it may load later. createComposer,
   reportModel and pageBlocks never read the template, so the page and the
   previews need no Word archive. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(
			require('./report-content-contract.js'),
			require('./report-readiness.js'),
			require('./workbench-utils.js'),
			require('./report-docx-writer.js'),
			require('./workbench-method.js'),
			require('./workbench-environment.js'),
			require('./report-structure.js'),
			() => require('./wcag-exceptions.js'),
		);
	} else {
		root.FettleReportDocument = factory(root.FettleReportContent, root.FettleReportReadiness, root.WorkbenchUtils, root.FettleDocxWriter, root.WorkbenchMethod, root.WorkbenchEnvironment, root.FettleReportStructure, () => root.WcagExceptions);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (content, readiness, utils, writer, method, environment, reportStructure, wcagExceptions) {
	'use strict';

	if (!content || !content.contract) throw new Error('The report content contract is unavailable.');
	if (!readiness || typeof readiness.evaluate !== 'function') throw new Error('The report readiness evaluator is unavailable.');
	if (!utils || typeof utils.joinWords !== 'function') throw new Error('The Workbench utilities are unavailable.');
	if (!method || typeof method.reportBlocks !== 'function') throw new Error('The WCAG-EM method record is unavailable.');

	const KIT_ID = 'twelve-area';
	const CONTRACT = content.contractForKit(KIT_ID);
	const MANUAL_PROSE = CONTRACT.manual.prose;
	const FIELD_ORDER = CONTRACT.manual.fieldOrder;
	const BROWSER = CONTRACT.browser;
	const AUTOMATED = CONTRACT.automated;
	const AUTOMATED_PROSE = AUTOMATED.prose;
	const SEVERITY = CONTRACT.severity || null;
	const SEVERITY_LABELS = Object.fromEntries((SEVERITY ? SEVERITY.levels : []).map(level => [level.id, level.label]));
	const TOOL_LINKS = Object.fromEntries(AUTOMATED.tools.map(tool => [tool.label, tool.url]));
	const COMPLETION = AUTOMATED_PROSE.completionMarker;

	// Wording only a format with its own structure prints. The Python
	// generator reads no structure, so these stay out of REPORT_COPY.
	const STRUCTURE_COPY = Object.freeze({
		severityUnrated: 'Unrated',
		sampleRandomReason: 'Chosen at random',
	});

	// Wording shared with generate_report.py's REPORT_COPY, held equal by
	// tests/python/smoke_report_document_sync.py. The unsupported-image
	// message alone differs: this engine cannot convert other formats itself.
	// The Workbench redraws a browser-decodable one as PNG before composing
	// (imageNeedsConversion), so the message reaches only an image no
	// converter could read.
	const REPORT_COPY = Object.freeze({
		template_validation_failed: 'Report generation stopped because the template structure is incomplete.',
		template_validation_action: 'Restore the listed template structure and run the generator again.',
		report_not_written: 'No report was written.',
		missing_placeholder: 'Missing required template field: {name}.',
		missing_marker: 'Missing required report marker: {name}.',
		duplicate_marker: 'The report marker {name} appears {count} times; it must appear once.',
		missing_heading: 'Missing required {style} heading: {name}.',
		duplicate_heading: 'The required {style} heading {name} appears {count} times; it must appear once.',
		missing_context_heading: 'Missing required {style} heading {name} under {parent}.',
		duplicate_context_heading: 'The required {style} heading {name} appears {count} times under {parent}; it must appear once.',
		heading_order: 'The heading {first} must appear before {second}.',
		marker_location: 'The report marker {marker} must appear between {first} and {second}.',
		marker_location_after: 'The report marker {marker} must appear after {heading}.',
		missing_insertion_boundary: 'No following heading was found after {name}; report content cannot be placed safely.',
		image_missing: 'The image data is empty or is not a supported data URL.',
		image_decode_failed: 'The image data could not be decoded.',
		image_unsupported: 'The image format {format} cannot go into a Word report. Save the screenshot as PNG or JPEG and add it again.',
		image_insert_failed: 'The image could not be inserted: {error}.',
		image_alt_manual: 'Screenshot evidence for {context}',
		image_alt_before_customisation: 'Screenshot before background colour customisation',
		image_alt_browser_customisation: '{browser} browser customisation screenshot',
		manifest_written: 'Generation manifest: {path}',
		validation_manifest_failed: 'Template validation details could not be saved: {error}',
		manifest_failed: 'The report was written, but its generation manifest could not be saved: {error}',
		image_summary: 'Images: {inserted} inserted, {skipped} skipped, {failed} failed.',
		readiness_summary: 'Report readiness: {status}.',
		'readiness_status_draft': 'Draft',
		'readiness_status_review-ready': 'Ready for report review',
		'readiness_status_publication-ready': 'Ready for publication',
		review_appendix_heading: 'Appendix: unresolved Scanner manual checks',
		review_appendix_intro: 'The following manual checks suggested by the Scanner remain unresolved and need consideration alongside this report.',
		review_appendix_rule: 'Rule: {rule}.',
		review_appendix_page: 'Page: {page}.',
		review_appendix_state: 'Page state: {state}.',
		review_appendix_item: 'Scanner manual check {number}',
		other_findings_heading: 'Other findings',
		area_not_answered: '[to be completed \u2013 no check in this area has been answered yet]',
		assistive_tech_missing: '[to be completed \u2013 name the assistive technology tested]',
		check_criterion: 'WCAG {criteria}',
		finding_criterion: 'Criterion failed: {criteria}',
		finding_criteria: 'Criteria failed: {criteria}',
		finding_criterion_settled: 'Related criterion: {criteria}',
		finding_criteria_settled: 'Related criteria: {criteria}',
		finding_no_criterion: 'No WCAG criterion: this check is recommended practice beyond WCAG.',
		finding_recommendation: 'What to change: {recommendation}',
		mixed_finding_source: 'From automated testing and auditor observation.',
		finding_found_on: 'Found on {count} of {total} sampled pages: {pages}',
		finding_found_sitewide: 'Found site-wide',
		browser_breadth_some: 'Findings name the browsers where the fault was seen, where this was recorded.',
		not_tested_check: 'Not tested: {reason}',
		not_tested_combination: 'Not tested {phrase}: {reason}',
		not_tested_outcome: 'Not tested',
		not_checked_again: utils.NOT_CHECKED_AGAIN,
		not_tested_outcome_reason: 'Reason: {reason}',
		not_covered_outcome: 'Not covered',
		limitations_heading: 'Testing limitations',
		limitations_intro: 'These checks, or these browser and assistive-technology combinations, could not be tested in this audit.',
		limitations_whole_check: 'Not tested in any combination',
		limitations_item: '{criteria} \u2013 {question} {reason}',
		limitations_item_unmapped: '{question} {reason}',
		conformance_caption: 'Outcome for each WCAG 2.2 level A and AA success criterion',
		reading_contents: 'Contents',
		reading_contact: 'For questions or a copy in another format, contact ',
		reading_criteria_number: 'WCAG',
		reading_outcome_key: 'What the outcomes mean',
		reading_follow_up_general: 'General actions',
		retest_heading: 'Changes since the last audit',
		retest_intro: 'This section compares this audit with the last audit. Each issue found then is listed as fixed, still failing or not retested, followed by the issues new in this audit.',
		retest_intro_dated: 'This section compares this audit with the last audit, carried out in {month}. Each issue found then is listed as fixed, still failing or not retested, followed by the issues new in this audit.',
		retest_none: 'Neither audit found an issue.',
		retest_fixed: 'Fixed ({count})',
		retest_still_failing: 'Still failing ({count})',
		retest_new: 'New in this audit ({count})',
		retest_not_retested: 'Not retested ({count})',
		retest_not_retested_intro: 'These issues count as neither fixed nor failing until their checks are tested again.',
		retest_item_pages: '{title} – {pages}',
		states_tested: 'States tested on {page}: {states}.',
		state_tested_issue: '{state} (1 issue)',
		state_tested_issues: '{state} ({count} issues)',
		state_tested_clear: '{state} (no issues reported)',
		state_tested_clear_shared: '{state} (no issues beyond those listed elsewhere for this page)',
		states_tested_lead: 'States tested on {page}:',
		retest_item_untested: '{title} – could not be tested',
		retest_item_untested_reason: '{title} – could not be tested: {reason}',
		retest_item_unanswered: '{title} – no answer yet',
		retest_item_carried: '{title} – not checked again yet',
		retest_item_not_in_audit: '{title} – not one of this audit’s checks',
		unknown_report_kit: 'The report format {name} is not one of the formats this report kit ships.',
		report_kit_choices: 'Choose one of: {choices}.',
		error_prefix: 'ERROR: {message}',
		generation_date_unreadable: '--generation-date could not be read as a date: {value}',
		generation_date_format: 'Give it as YYYY-MM-DD.',
		template_problem: '- {message}',
		report_written: 'Wrote {path}',
	});

	// The shipped format's structure: the template fields, sections and
	// markers its tagged template must carry, the label printed over each
	// check, and the template sentences the report rewrites. A further
	// format brings its own layout (report-content-contract.js), which the
	// composition reads in place of this one.
	const SHIPPED_KIT = content.kitForId(KIT_ID);
	const SHIPPED_LAYOUT = SHIPPED_KIT.layout;
	const SHIPPED_AREA_LABELS = new Set(SHIPPED_KIT.contract.manual.areas.map(area => area.label));
	const REQUIRED_TEMPLATE_FIELDS = SHIPPED_LAYOUT.templateFields;
	const REQUIRED_HEADING_2 = SHIPPED_LAYOUT.requiredHeadings;
	const REQUIRED_MARKERS = SHIPPED_LAYOUT.markers;
	const SCOPE_INTRO = SHIPPED_LAYOUT.scopeIntro;
	const ALT_FORMAT_PREFIX = SHIPPED_LAYOUT.altFormatPrefix;

	// The tracked template's own report text that the HTML report prints
	// beside the composed content. The Word report takes the same sentences
	// from the template itself; tests/js/smoke_report_preview_model.js holds
	// each one to the template's text. The template's prompts to the
	// auditor are not report content and are not carried.
	const REPORT_TEXT = Object.freeze({
		subtitle: 'Accessibility Evaluation',
		altFormat: 'To ask for this report in another format, such as large print or Braille, contact ',
		contactLine: 'For questions about this report, contact ',
		conformanceTarget: 'The evaluation was carried out against the Web Content Accessibility Guidelines (WCAG) 2.2 at conformance level AA.',
		baselineHeading: 'Accessibility support baseline',
		baselineIntro: 'Findings are reported against the assistive technology, browsers and devices listed here.',
		baselineAssistiveTech: at => `Assistive technology: ${at}`,
		baselineIos: device => `iOS (${device})`,
		baselineAndroid: device => `Android (${device})`,
		// The baseline's lines when Project details lists the environment as
		// entries; they stand in for the three lines above.
		baselineEnvironment: Object.freeze({
			labels: Object.freeze({ browsers: 'Browsers', at: 'Assistive technology', tools: 'Automated tools', devices: 'Mobile devices' }),
			with: 'with',
			emulatedIn: 'emulated in',
			emulated: 'emulated',
			ios: 'iOS',
			android: 'Android',
		}),
		conformanceIntro: 'Every WCAG 2.2 success criterion at level A and AA, with the outcome recorded for this service.',
		conformanceLegend: Object.freeze([
			'Pass \u2013 no failure was found in the sample.',
			'Fail \u2013 at least one failure was found.',
			'Not applicable \u2013 the criterion does not apply to the content tested.',
			'Not tested \u2013 the criterion applies but could not be tested; the reason is given in the table.',
			'Not covered \u2013 no check in this audit covers the criterion.',
			'[to be completed] \u2013 a check covers the criterion but has no answer yet.',
		]),
		conformanceCaption: REPORT_COPY.conformance_caption,
		conformanceColumns: Object.freeze(['Success criterion', 'Outcome']),
		detailedIntro: 'Each finding says what was found. It also gives the criterion it fails, where it was found and what to change, where the audit records them.',
		severityIntro: 'A finding with a severity uses the following scale. Severity describes the effect on the user, not the effort needed to fix it.',
		severityDefinitions: Object.freeze([
			'Critical \u2013 the barrier stops affected users completing the task at all, and no other route is available.',
			'Serious \u2013 the barrier makes the task very difficult, or forces a workaround most users would not find.',
			'Moderate \u2013 the barrier slows the task down or causes confusion, but the task can still be completed.',
			'Minor \u2013 the barrier is an inconvenience, with little effect on whether the task can be completed.',
		]),
		statementInputsIntro: 'The material an accessibility statement needs, taken from this evaluation.',
		contentsLabel: 'Contents',
		headings: Object.freeze({
			documentControl: 'Document control',
			executiveSummary: 'Executive summary',
			scope: 'Scope and conformance target',
			methodology: 'Methodology',
			sample: 'Sample',
			conformance: 'Conformance summary',
			automated: 'Automated testing findings',
			detailed: 'Detailed findings',
			severity: 'Severity definitions',
			followUp: 'Areas to follow up',
			statementInputs: 'Accessibility statement inputs',
		}),
	});

	// The tracked template's guidance to the auditor, paragraph by
	// paragraph, as the template words it. The default report never prints
	// it: compose() puts what the audit records in its place, a
	// [to be completed] marker where the audit has nothing yet, or nothing
	// where the audit holds no such data. The appendices entry is a whole
	// section, its heading included, that the audit has no material for. An
	// organisation's template and a supplied format keep their own text.
	const TEMPLATE_GUIDANCE = Object.freeze({
		documentControl: Object.freeze([
			'Report status: draft or final',
			'Version number and date of issue',
			'Dates on which the testing was carried out',
			'Author, and who to contact about this report',
		]),
		executiveSummary: Object.freeze([
			'Open with the overall outcome, the barriers that matter most, and what to do first. Keep it to a page or two, readable on its own.',
		]),
		scope: Object.freeze([
			'Parts of the service in scope, and anything excluded',
			'Technologies the service relies on to work (HTML, CSS, JavaScript, WAI-ARIA, embedded media, downloadable documents)',
			'Any conforming alternate version relied on',
		]),
		baselinePrompt: 'Record the version of each one.',
		methodology: Object.freeze([
			'Test the browsers and assistive technologies agreed for the audit, and record their versions and configurations.',
			'Automated tools run, with their versions',
			'Manual methods used, including keyboard-only and screen-reader passes',
			'Who carried out the testing, and any support they had',
		]),
		sample: Object.freeze([
			'List the pages and processes tested, and say how each one was chosen.',
			'Structured sample: the pages chosen to represent the service, with the reason each one is in the list',
			'Random sample: further pages chosen at random, with the method used to pick them',
			'Complete processes tested end to end, with the steps followed',
		]),
		statementInputs: Object.freeze([
			'Non-accessible content, listed with the criterion each item fails',
			'Anything claimed as a disproportionate burden, with the assessment behind it',
			'Content outside the scope of the accessibility regulations',
			'How to request an alternative format, and how to report a problem',
			'The date the statement was prepared, and the date it is next due for review',
		]),
		appendices: Object.freeze([
			'Appendices',
			'Supporting material for this evaluation.',
			'Evaluation specifics: the tools, versions and settings used',
			'The retest policy, and when the next test is due',
			'Any raw output kept alongside this report',
		]),
	});

	// What the default report prints in place of that guidance.
	const FILLED_TEXT = Object.freeze({
		status: label => `Report status: ${label}`,
		statusDraft: 'Draft',
		statusFinal: 'Final',
		version: value => `Version: ${value}`,
		issued: date => `Date of issue: ${date}`,
		tested: dates => `Dates of testing: ${dates}`,
		author: value => `Author: ${value}`,
		inScope: (pages, processes) => `In scope: the ${pages} ${pages === 1 ? 'page' : 'pages'}${processes ? ` and ${processes} complete ${processes === 1 ? 'process' : 'processes'}` : ''} listed under Sample.`,
		inScopeMissing: value => `In scope: ${value}`,
		technologiesMissing: value => `Technologies relied upon: ${value}`,
		automatedTools: value => `Automated tools: ${value}`,
		manualChecks: (done, total) => `Manual checks: ${done} of ${total} ${total === 1 ? 'check was' : 'checks were'} carried out, in the test areas under Detailed findings.`,
		testers: value => `Testing carried out by: ${value}`,
	});

	// The report part each remaining [to be completed] marker or missing
	// required detail stands in, as the generate dialog and the command
	// line list it: "<section> – <part>".
	const COMPLETION_PARTS = Object.freeze({
		cover: 'Cover',
		projectTitle: 'Project title',
		projectUrl: 'Project URL',
		projectSummary: 'Summary of the system',
		testerName: 'Tester name',
		testerDepartment: 'Tester department',
		secondTesterName: 'Second tester name',
		secondTesterDepartment: 'Second tester department',
		testingDate: 'Date testing was carried out',
		issueDate: 'Date the report is issued',
		version: 'Version number',
		summary: 'Summary',
		area: 'Check answers',
		// A check the format gives no heading label and the audit no
		// wording, named as a screenshot's description names it.
		check: 'Manual accessibility check',
		samplePages: 'Sample pages',
		technologies: 'Technologies relied upon',
		assistiveTech: 'Assistive technology',
		automatedTools: 'Automated tools',
		browsers: 'Browsers',
		browserVersion: browser => `${browser} version`,
		reason: page => `Why ${page} is in the sample`,
		randomMethod: 'How the random pages were chosen',
		conformance: 'Outcome for each success criterion',
		followUp: 'Actions',
		label: (section, part) => `${section} – ${part}`,
		summaryLine: count => `${count} ${count === 1 ? 'part' : 'parts'} still to complete:`,
		itemLine: label => `- ${label}`,
	});

	// The browser customisation check, which prints its before screenshot
	// and each browser's result rather than one block of text.
	const CUSTOM_QID = 'q-p3-desktop-custom';
	const ABOUT_AUTOMATED = 'automated-findings';

	// Checks whose failing answer is "yes", and the label printed over a
	// check, in the shipped format; a further format's layout carries its own.
	const FAIL_ON_YES = SHIPPED_LAYOUT.failOnYes;
	const QUESTION_HEADING_LABELS = SHIPPED_LAYOUT.questionHeadingLabels;

	const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

	// ---- small helpers with Python's semantics ----------------------------------

	const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const asObject = value => (isObject(value) ? value : {});
	const asList = value => (Array.isArray(value) ? value : []);
	const str = value => (value == null || value === false ? '' : String(value));
	const strip = value => str(value).trim();
	const cleanWords = value => str(value).replace(/\s+/g, ' ').trim();
	/* A page state's label as the report prints it. Only a string counts.
	   Control characters cannot go into a Word file and bidirectional
	   formatting characters would reorder the text around the label, so both
	   are removed; line and tab controls read as a space. */
	const stateText = value => (typeof value === 'string'
		? value.replace(/[\t\n\v\f\r\u0085]/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]/g, '').trim()
		: '');

	function format(template, values) {
		return String(template).replace(/\{(\w+)\}/g, (match, key) => (own(values, key) ? String(values[key]) : match));
	}

	// Python's str.strip(chars).
	function stripChars(text, chars) {
		let start = 0;
		let end = text.length;
		while (start < end && chars.includes(text[start])) start++;
		while (end > start && chars.includes(text[end - 1])) end--;
		return text.slice(start, end);
	}

	// Python's str.splitlines().
	function splitlines(text) {
		const lines = String(text).split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
		if (lines.length && lines[lines.length - 1] === '') lines.pop();
		return lines;
	}

	function sentence(text) {
		const clean = strip(text);
		if (!clean) return '';
		return '.!?'.includes(clean[clean.length - 1]) ? clean : clean + '.';
	}

	function compareKeys(a, b) {
		if (Array.isArray(a) && Array.isArray(b)) {
			for (let i = 0; i < Math.min(a.length, b.length); i++) {
				const c = compareKeys(a[i], b[i]);
				if (c) return c;
			}
			return a.length - b.length;
		}
		if (a < b) return -1;
		if (a > b) return 1;
		return 0;
	}

	function sortedBy(items, key) {
		return items.map((item, index) => ({ item, index, key: key(item) }))
			.sort((x, y) => compareKeys(x.key, y.key) || x.index - y.index)
			.map(entry => entry.item);
	}

	// ---- dates --------------------------------------------------------------------

	function validDate(y, m, d) {
		if (!(y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1)) return null;
		const days = new Date(Date.UTC(2000, m, 0)).getUTCDate();
		const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
		const limit = m === 2 ? (leap ? 29 : 28) : days;
		return d <= limit ? { y, m, d } : null;
	}

	const YEAR = '(\\d{4})';
	const MONTH = '(1[0-2]|0[1-9]|[1-9])';
	const DAY = '(3[01]|[12]\\d|0[1-9]|[1-9]| [1-9])';
	const TIME = '(?:2[0-3]|[01]\\d|\\d):(?:[0-5]\\d|\\d):(?:6[01]|[0-5]\\d|\\d)';
	const DATE_PATTERNS = [
		{ re: new RegExp(`^${YEAR}-${MONTH}-${DAY}$`), order: 'ymd', slice: 19 },
		{ re: new RegExp(`^${YEAR}-${MONTH}-${DAY}T${TIME}$`), order: 'ymd', slice: 19 },
		{ re: new RegExp(`^${YEAR}-${MONTH}-${DAY}T${TIME}\\.\\d{1,6}$`), order: 'ymd', slice: 26 },
		{ re: new RegExp(`^${YEAR}-${MONTH}$`), order: 'ym', slice: 19 },
		{ re: new RegExp(`^${DAY}/${MONTH}/${YEAR}$`), order: 'dmy', slice: 19 },
		{ re: new RegExp(`^${DAY}\\.${MONTH}\\.${YEAR}$`), order: 'dmy', slice: 19 },
	];

	/* An ISO date, an ISO timestamp, a dd/mm/yyyy or dd.mm.yyyy date, a
	   yyyy-mm month, or epoch milliseconds; null when none of them. */
	function parseReportDate(value) {
		if (value == null || value === '') return null;
		if (typeof value === 'number') {
			if (!Number.isFinite(value)) return null;
			const date = new Date(value);
			if (Number.isNaN(date.getTime())) return null;
			return validDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
		}
		if (typeof value === 'boolean') return null;
		const text = String(value).trim();
		if (!text) return null;
		for (const pattern of DATE_PATTERNS) {
			const m = text.slice(0, pattern.slice).match(pattern.re);
			if (!m) continue;
			let result = null;
			if (pattern.order === 'ymd') result = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
			else if (pattern.order === 'ym') result = validDate(Number(m[1]), Number(m[2]), 1);
			else result = validDate(Number(m[3]), Number(m[2]), Number(m[1].trim()));
			if (result) return result;
		}
		const iso = text.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$|^(\d{4})(\d{2})(\d{2})$/);
		if (iso) return validDate(Number(iso[1] || iso[4]), Number(iso[2] || iso[5]), Number(iso[3] || iso[6]));
		return null;
	}

	const pad = (n, width) => String(n).padStart(width, '0');
	const isoDate = d => `${pad(d.y, 4)}-${pad(d.m, 2)}-${pad(d.d, 2)}`;
	const dottedDate = d => `${pad(d.d, 2)}.${pad(d.m, 2)}.${pad(d.y, 4)}`;
	const fromIso = text => parseReportDate(text);

	function todayDate(now) {
		const date = now instanceof Date ? now : new Date();
		return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
	}

	function firstPresent(mapping, keys) {
		for (const key of keys) {
			if (isObject(mapping) && mapping[key] != null && mapping[key] !== '') return [mapping[key], key];
		}
		return [null, null];
	}

	const PUBLICATION_KEYS = Object.freeze(['publication-date', 'publicationDate', 'report-date', 'reportDate']);
	const AUDIT_KEYS = Object.freeze(['audit-date', 'auditDate', 'testing-date', 'testingDate']);
	const MONTH_ONLY = new RegExp(`^${YEAR}-${MONTH}$`);

	// A stored date as YYYY-MM or YYYY-MM-DD, whichever it was given as.
	function recordedDate(raw) {
		const date = parseReportDate(raw);
		if (!date) return '';
		return MONTH_ONLY.test(String(raw).trim()) ? isoDate(date).slice(0, 7) : isoDate(date);
	}

	function reportDatesInForce(data) {
		const pd = asObject(asObject(data).projectDetails);
		return utils.reportDatesInForce({
			start: recordedDate(pd['audit-start-date']),
			finish: recordedDate(firstPresent(pd, AUDIT_KEYS)[0]),
			issued: recordedDate(firstPresent(pd, PUBLICATION_KEYS)[0]),
		}, asObject(asObject(data).contentProfile).reportDates);
	}

	/* The audit, generation and publication dates, each with its source, and
	   the text the report prints for them. A generation override makes repeat
	   runs on the same input identical. */
	function resolveReportDates(data, generationOverride, now) {
		const pd = asObject(data.projectDetails);
		let generationSource = 'override';
		let generation = parseReportDate(generationOverride);
		if (!generation) {
			generation = todayDate(now);
			generationSource = 'generation-time-default';
		}
		const [rawAudit, auditKey] = firstPresent(pd, AUDIT_KEYS);
		let audit = parseReportDate(rawAudit);
		let auditSource = audit ? `projectDetails.${auditKey}` : 'unset';
		if (!audit) {
			audit = parseReportDate(data.lastModified || data.updatedAt);
			auditSource = audit ? 'audit-last-modified' : 'unset';
		}
		if (!audit) {
			audit = generation;
			auditSource = 'generation-date-fallback';
		}
		const { testing, issued } = reportDatesInForce(data);
		const [rawPublication, publicationKey] = issued.show === 'none' ? [null, null] : firstPresent(pd, PUBLICATION_KEYS);
		let publication = parseReportDate(rawPublication);
		let publicationSource = publication ? `projectDetails.${publicationKey}` : 'unset';
		if (!publication) {
			publication = generation;
			publicationSource = 'generation-date-fallback';
		}
		const month = date => utils.dateText(isoDate(date).slice(0, 7));
		const issuedOr = fallback => (issued.show === 'none' ? '' : issued.text || fallback);
		return {
			auditDate: isoDate(audit),
			auditDateSource: auditSource,
			generationDate: isoDate(generation),
			generationDateSource: generationSource,
			publicationDate: isoDate(publication),
			publicationDateSource: publicationSource,
			reportMonth: month(audit),
			testingText: testing.show === 'none' ? '' : testing.text,
			issuedText: issuedOr(issued.show === 'day' ? utils.longDate(isoDate(publication)) : month(publication)),
			issuedDateText: issuedOr(issued.show === 'month' ? month(publication) : utils.longDate(isoDate(publication))),
		};
	}

	// ---- file names ---------------------------------------------------------------

	function safeFilenameStem(value, fallback) {
		const fall = fallback == null ? 'report' : fallback;
		let stem = strip(value) || fall;
		stem = stem.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '');
		stem = stem.replace(/\s+/g, ' ').trim();
		return stem || fall;
	}

	// Assistive technology the report can name when the audit's own list is
	// empty, in the order the baseline prints them: the question bank's list
	// of the assistive technologies Auditpad offers, which the shipped contract
	// carries. A tested answer to an assistive-technology check names the
	// tool its check is for, and any of these names its notes mention.
	const ASSISTIVE_TECH_NAMES = Object.freeze(content.contract.assistiveTechnologies.slice());

	/** The baseline's lines for an environment table, in the report's
	   words: [{ group, label, items, text }], empty when the record lists
	   nothing or the environment module is not loaded. Project details
	   shows the same lines under "How the report lists it". */
	// The older Workbench's device choices read "iPhone (physical device)";
	// the report names the device alone.
	function deviceText(value) {
		return String(value || '').replace(/\s*\(\s*physical device\s*\)/gi, '').trim().replace(/,+$/, '').trim();
	}
	function environmentLines(record, presentation) {
		if (!environment || !environment.hasEntries(record)) return [];
		return environment.reportLines(record, Object.assign({}, REPORT_TEXT.baselineEnvironment, { join: utils.joinWords, note: deviceText, presentation }));
	}
	const ASSISTIVE_TECH_IMPLIED = Object.freeze([
		['q-p3-tts-ios', 'VoiceOver'],
		['q-p3-tts-android', 'TalkBack'],
		['q-p4-dragon-', 'Dragon'],
		['q-p4-texthelp-', 'Read&Write'],
	]);
	const TESTED_ANSWERS = Object.freeze(['yes', 'no']);
	// The question bank's category for a check grounded in accessibility and
	// usability practice rather than a WCAG success criterion.
	const ADVISORY_CATEGORY = 'usability-guidance';

	function assistiveTechFromAnswers(checklist) {
		const found = new Set();
		const textOf = value => {
			if (typeof value === 'string') return [value];
			if (Array.isArray(value)) return value.flatMap(textOf);
			if (value && typeof value === 'object') return Object.values(value).flatMap(textOf);
			return [];
		};
		Object.keys(asObject(checklist)).forEach(qid => {
			if (!qid.startsWith('q-p4-') && !qid.startsWith('q-p3-tts-')) return;
			const answer = asObject(checklist[qid]);
			if (!TESTED_ANSWERS.includes(answer.answer)) return;
			ASSISTIVE_TECH_IMPLIED.forEach(([prefix, name]) => { if (qid.startsWith(prefix)) found.add(name); });
			const text = textOf(answer).join(' ');
			ASSISTIVE_TECH_NAMES.forEach(name => {
				const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				if (new RegExp(`(^|[^A-Za-z])${escaped}(?![A-Za-z])`).test(text)) found.add(name);
			});
		});
		return ASSISTIVE_TECH_NAMES.filter(name => found.has(name));
	}

	// The publication date for the file name: the month alone when the audit
	// records only a month or the organisation asks for one, so the name gives
	// no day the audit does not hold.
	function reportFilenameDate(data, dates) {
		const { issued } = reportDatesInForce(data);
		return issued.value || (issued.show === 'month' ? dates.publicationDate.slice(0, 7) : dates.publicationDate);
	}

	function reportFilenameStem(projectTitle, publication) {
		const date = fromIso(publication) || todayDate();
		const shown = MONTH_ONLY.test(publication) ? `${MONTHS[date.m - 1]} ${pad(date.y, 4)}` : dottedDate(date);
		return `${safeFilenameStem(projectTitle, 'report')} Accessibility Evaluation Report ${shown}`;
	}

	// ---- readiness ----------------------------------------------------------------

	function auditReadinessSignals(data, templateValidation) {
		const checklist = asObject(data.checklist);
		const reviewItems = data.scannerReviewItems;
		const unresolvedCount = Array.isArray(reviewItems)
			? reviewItems.filter(item => isObject(item) && item.disposition === 'unresolved').length
			: (Array.isArray(data.scannerPointers) ? data.scannerPointers.length : 0);
		const options = asObject(data.reportReadinessOptions);
		const templateStatus = templateValidation == null ? 'not-checked' : (templateValidation.status || 'failed');
		const templateErrors = templateValidation == null ? [] : (templateValidation.errors || []);
		return {
			finalSummary: { present: !!strip(asObject(checklist['s-summary-text']).details) },
			unresolvedReviews: { count: unresolvedCount, disposition: strip(options.unresolvedReviewDisposition) },
			templateAnchors: { status: templateStatus, errorCount: Array.isArray(templateErrors) ? templateErrors.length : 0 },
			imageDisclosure: readiness.imageDisclosureSignals(data),
		};
	}

	function generationImageDisclosure(signals, images) {
		const disclosure = Object.assign({}, signals.imageDisclosure || {});
		let required = Number(disclosure.required || 0);
		let disclosed = Number(disclosure.disclosed || 0);
		const outcomes = asList(images.outcomes);
		outcomes.forEach(outcome => {
			if (!isObject(outcome) || !['skipped', 'failed'].includes(outcome.status)) return;
			required += 1;
			// The source is a record of where the image came from; any
			// non-empty one, with a message, discloses the gap.
			const source = isObject(outcome.source) ? Object.keys(outcome.source).length : strip(outcome.source);
			if (strip(outcome.message) && source) disclosed += 1;
		});
		const requested = Number.isInteger(images.requested) ? images.requested : 0;
		required += Math.max(0, requested - outcomes.length);
		disclosure.required = required;
		disclosure.disclosed = disclosed;
		return disclosure;
	}

	// ---- template skeleton and its validation ------------------------------------

	const styleKey = record => String(record.style || '').toLowerCase();
	const headingLevel = record => {
		const m = styleKey(record).match(/^heading ([1-9])$/);
		return m ? Number(m[1]) : 0;
	};
	const isHeading = record => headingLevel(record) >= 1 && headingLevel(record) <= 5;

	// ---- a format's headings ------------------------------------------------------
	// A layout's anchor kind names the heading path that finds it in the
	// template (report-content-contract.js): each step is a heading level
	// matched by the heading's leading number, its whole text, or its first
	// word. These read a template's headings against those paths.

	const leadingNumber = text => {
		const m = strip(text).match(/^(\d+)\./);
		return m ? Number(m[1]) : null;
	};
	const stepField = step => step.number || step.text || step.firstWord;
	// The value a heading gives one step, or null when it gives none.
	function stepValue(step, text) {
		const plain = strip(text);
		if (step.number !== undefined) return leadingNumber(plain);
		if (step.firstWord !== undefined) return plain.split(/\s+/)[0] || null;
		if (step.names) {
			const key = Object.keys(step.names).find(name => step.names[name] === plain);
			return key === undefined ? null : key;
		}
		return plain || null;
	}
	// How a step's value reads as a heading.
	const stepText = (step, value) => (step.names && own(step.names, value) ? step.names[value] : String(value));
	const anchorKey = (kind, values) => JSON.stringify([kind].concat(values));
	const anchorValues = (spec, anchor) => spec.headings.map(step => anchor[stepField(step)]);

	/* Calls visit(kind, values, record, path) for every heading that
	   completes an anchor kind's path, with the values the path gives its
	   steps and the path's headings, outermost first. A heading closes
	   every deeper one above it. */
	function walkAnchorHeadings(records, layout, visit) {
		const kinds = Object.entries(layout.anchors);
		const path = {};
		records.forEach(record => {
			const level = headingLevel(record);
			if (!level || level > 5) return;
			path[level] = record;
			for (let deeper = level + 1; deeper <= 5; deeper++) delete path[deeper];
			kinds.forEach(([kind, spec]) => {
				if (spec.headings[spec.headings.length - 1].level !== level) return;
				const values = [];
				for (const step of spec.headings) {
					const heading = path[step.level];
					const value = heading ? stepValue(step, heading.text) : null;
					if (value === null) return;
					values.push(value);
				}
				visit(kind, values, record, spec.headings.map(step => path[step.level]));
			});
		});
	}

	/* Where a format's areas sit on the template the Word report is written
	   on, and whose words head each one: every heading that completes an
	   area's anchor path places that area, as { area, kind, index, level,
	   path, printsLabel }, where index is the heading's paragraph in the
	   skeleton, path the paragraph indexes of the anchor path's headings,
	   outermost first, and printsLabel whether the report prints the area's
	   label in place of the heading's own text. A format with no template
	   of its own is written on the shipped one, whose numbered headings
	   name the shipped format's areas, so such a heading prints the
	   format's label. A format's own template keeps its headings, which may
	   word an area differently from its label. */
	function placeAreas(skeleton, kitRecord, areas) {
		const layout = kitRecord.layout;
		const records = skeleton.map((p, index) => ({ index, style: p.style, text: p.text }));
		const byAnchor = new Map();
		areas.forEach(area => {
			const spec = layout.anchors[area.anchor.kind];
			if (spec) byAnchor.set(anchorKey(area.anchor.kind, anchorValues(spec, area.anchor)), area);
		});
		const placements = [];
		walkAnchorHeadings(records, layout, (kind, values, record, path) => {
			const area = byAnchor.get(anchorKey(kind, values));
			if (!area) return;
			const spec = layout.anchors[kind];
			placements.push({
				area,
				kind,
				index: record.index,
				level: headingLevel(record) || 3,
				path: path.map(heading => heading.index),
				printsLabel: kitRecord !== SHIPPED_KIT && SHIPPED_AREA_LABELS.has(strip(record.text))
					&& spec.headings.length === 1 && spec.headings[0].number !== undefined,
			});
		});
		return placements;
	}

	// A template paragraph's text as runs, each {{ field }} filled from the
	// composition's field runs.
	function fillFields(text, fieldRuns) {
		const runs = [];
		const pattern = /\{\{\s*(?:r\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
		let last = 0;
		let m;
		while ((m = pattern.exec(text))) {
			if (m.index > last) runs.push({ text: text.slice(last, m.index) });
			(fieldRuns[m[1]] || []).forEach(run => runs.push(Object.assign({}, run)));
			last = m.index + m[0].length;
		}
		if (last < text.length) runs.push({ text: text.slice(last) });
		return runs.filter(run => run.text !== '');
	}

	/* The template structure a report format needs, checked the way
	   generate_report.py checks it: the layout's fields, markers and
	   sections, then a numbered heading for every number the contract's
	   anchors name and each sub-heading beneath one. Returns the validation
	   record; its status is 'failed' when anything is missing or out of
	   place. */
	function validateSkeleton(skeleton, fieldNames, templateName, kitRecord) {
		const kit = kitRecord || SHIPPED_KIT;
		const layout = kit.layout;
		// A format with a structure places every section itself, so it asks
		// nothing of the template's headings, fields or markers.
		if (kit.structure) return { status: 'passed', kit: kit.id, template: templateName || '', requiredTemplateFields: [], requiredMarkers: [], errors: [] };
		const records = skeleton.map((p, index) => ({ index, style: styleKey(p), text: strip(p.text) }));
		const errors = [];
		const addError = (code, message, anchor) => errors.push({ code, anchor, message });
		const fields = new Set(fieldNames || []);
		layout.templateFields.filter(name => !fields.has(name)).sort().forEach(name => {
			addError('missing-template-field', format(REPORT_COPY.missing_placeholder, { name }), `{{ ${name} }}`);
		});
		layout.markers.forEach(marker => {
			const count = records.filter(r => r.text === marker).length;
			if (!count) addError('missing-marker', format(REPORT_COPY.missing_marker, { name: marker }), marker);
			else if (count !== 1) addError('duplicate-marker', format(REPORT_COPY.duplicate_marker, { name: marker, count }), marker);
		});
		const h1 = records.filter(r => r.style === 'heading 1').length;
		if (!h1) addError('missing-heading', format(REPORT_COPY.missing_heading, { style: 'Heading 1', name: 'report title' }), 'Heading 1: report title');
		else if (h1 !== 1) addError('duplicate-heading', format(REPORT_COPY.duplicate_heading, { style: 'Heading 1', name: 'report title', count: h1 }), 'Heading 1: report title');
		layout.requiredHeadings.forEach(text => {
			const count = records.filter(r => r.style === 'heading 2' && r.text === text).length;
			if (!count) addError('missing-heading', format(REPORT_COPY.missing_heading, { style: 'Heading 2', name: text }), `Heading 2: ${text}`);
			else if (count !== 1) addError('duplicate-heading', format(REPORT_COPY.duplicate_heading, { style: 'Heading 2', name: text, count }), `Heading 2: ${text}`);
		});
		const headingIndexes = records.filter(r => ['heading 1', 'heading 2', 'heading 3', 'heading 4', 'heading 5'].includes(r.style)).map(r => r.index);
		const hasBoundary = record => headingIndexes.some(index => index > record.index);

		// The numbered headings: one for every number the contract's anchors
		// open their path with.
		const numberedKinds = Object.entries(layout.anchors).filter(([, spec]) => spec.headings[0].number !== undefined);
		const numberedLevel = numberedKinds.length ? numberedKinds[0][1].headings[0].level : 0;
		const areas = kit.contract.manual.areas.filter(area => own(layout.anchors, area.anchor.kind));
		const numberOf = area => area.anchor[layout.anchors[area.anchor.kind].headings[0].number];
		const numberedAreas = areas.filter(area => layout.anchors[area.anchor.kind].headings[0].number !== undefined);
		const numbers = Array.from(new Set(numberedAreas.map(numberOf))).sort((a, b) => a - b);
		const numberedRecords = {};
		records.forEach(r => {
			if (headingLevel(r) !== numberedLevel) return;
			const number = leadingNumber(r.text);
			if (number !== null) (numberedRecords[number] = numberedRecords[number] || []).push(r);
		});
		const named = layout.numberedHeadings;
		const style = `Heading ${numberedLevel}`;
		numbers.forEach(number => {
			const alone = numberedAreas.find(area => layout.anchors[area.anchor.kind].headings.length === 1 && numberOf(area) === number);
			const values = { number, label: alone ? alone.label : `${number}.` };
			const name = format(named.name, values);
			const anchor = format(named.anchor, values);
			const found = numberedRecords[number] || [];
			if (!found.length) addError(`missing-${named.code}-heading`, format(REPORT_COPY.missing_heading, { style, name }), anchor);
			else if (found.length !== 1) addError(`duplicate-${named.code}-heading`, format(REPORT_COPY.duplicate_heading, { style, name, count: found.length }), anchor);
			else if (!hasBoundary(found[0])) addError('missing-insertion-boundary', format(REPORT_COPY.missing_insertion_boundary, { name: format(named.boundaryName, values) }), anchor);
		});

		// The headings beneath a numbered one, each found once under its
		// own path.
		const seen = new Set();
		numberedAreas.forEach(area => {
			const spec = layout.anchors[area.anchor.kind];
			const values = anchorValues(spec, area.anchor);
			for (let depth = 1; depth < spec.headings.length; depth++) {
				const step = spec.headings[depth];
				const name = stepText(step, values[depth]);
				const parents = [values[0]].concat(spec.headings.slice(1, depth).map((above, i) => stepText(above, values[i + 1])));
				const parent = format(layout.contextParent, { parents: parents.join(' / ') });
				const contextStyle = `Heading ${step.level}`;
				const identity = JSON.stringify([contextStyle, name, parent]);
				if (seen.has(identity)) continue;
				seen.add(identity);
				const matches = [];
				const path = {};
				records.forEach(r => {
					const level = headingLevel(r);
					if (!level || level > 5) return;
					path[level] = r;
					for (let deeper = level + 1; deeper <= 5; deeper++) delete path[deeper];
					if (level !== step.level) return;
					const fits = spec.headings.slice(0, depth + 1).every((above, i) => {
						const heading = path[above.level];
						return !!heading && stepValue(above, heading.text) === values[i];
					});
					if (fits) matches.push(r);
				});
				const anchor = `${contextStyle}: ${parent} / ${name}`;
				if (!matches.length) addError('missing-context-heading', format(REPORT_COPY.missing_context_heading, { style: contextStyle, name, parent }), anchor);
				else if (matches.length !== 1) addError('duplicate-context-heading', format(REPORT_COPY.duplicate_context_heading, { style: contextStyle, name, count: matches.length, parent }), anchor);
				else if (!hasBoundary(matches[0])) addError('missing-insertion-boundary', format(REPORT_COPY.missing_insertion_boundary, { name: `${parent} / ${name}` }), anchor);
			}
		});

		const uniqueIndex = (style, text) => {
			const indexes = records.filter(r => r.style === style && r.text === text).map(r => r.index);
			return indexes.length === 1 ? indexes[0] : null;
		};
		layout.headingOrder.forEach(([first, second]) => {
			const a = uniqueIndex('heading 2', first);
			const b = uniqueIndex('heading 2', second);
			if (a != null && b != null && a >= b) addError('heading-order', format(REPORT_COPY.heading_order, { first, second }), `${first} -> ${second}`);
		});
		layout.markerBounds.forEach(([marker, first, second]) => {
			const a = uniqueIndex('heading 2', first);
			const b = uniqueIndex('heading 2', second);
			const markers = records.filter(r => r.text === marker).map(r => r.index);
			if (a == null || b == null || markers.length !== 1) return;
			if (!(a < markers[0] && markers[0] < b)) addError('marker-location', format(REPORT_COPY.marker_location, { marker, first, second }), marker);
		});
		const followHeading = uniqueIndex('heading 2', 'Areas to follow up');
		const followMarkers = records.filter(r => r.text === '[[FOLLOWUP]]').map(r => r.index);
		if (followHeading != null && followMarkers.length === 1 && followMarkers[0] <= followHeading) {
			addError('marker-location', format(REPORT_COPY.marker_location_after, { marker: '[[FOLLOWUP]]', heading: 'Areas to follow up' }), '[[FOLLOWUP]]');
		}
		const validation = {
			status: errors.length ? 'failed' : 'passed',
			kit: kit.id,
			template: templateName || '',
			requiredTemplateFields: layout.templateFields.slice().sort(),
			requiredMarkers: layout.markers.slice(),
		};
		if (numberedKinds.length) validation[named.summary] = numbers;
		validation.errors = errors;
		return validation;
	}

	// ---- images -------------------------------------------------------------------

	const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
	function decodeBase64(text) {
		if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
		const clean = text.replace(/=+$/, '');
		const bytes = new Uint8Array(Math.floor(clean.length * 3 / 4));
		let buffer = 0;
		let bits = 0;
		let out = 0;
		for (let i = 0; i < clean.length; i++) {
			buffer = (buffer << 6) | BASE64.indexOf(clean[i]);
			bits += 6;
			if (bits >= 8) {
				bits -= 8;
				bytes[out++] = (buffer >> bits) & 0xff;
			}
		}
		return bytes.subarray(0, out);
	}

	const NATIVE_IMAGE_KINDS = Object.freeze(['jpeg', 'jpg', 'png', 'gif', 'bmp', 'tiff']);
	const isImageDataUrl = url => typeof url === 'string' && url.startsWith('data:image/') && url.includes(',');
	const nativeImageHeader = header => NATIVE_IMAGE_KINDS.some(kind => header.includes(kind));

	/* Is this a picture data URL in a format the Word writer cannot take, so
	   a caller that can decode it should convert it to PNG first? */
	function imageNeedsConversion(url) {
		return isImageDataUrl(url) && !nativeImageHeader(url.slice(0, url.indexOf(',')));
	}

	/* A data URL's picture bytes, or why it cannot go into the report. */
	function imageFromDataUrl(url) {
		if (!isImageDataUrl(url)) {
			return { status: 'skipped', message: REPORT_COPY.image_missing };
		}
		const comma = url.indexOf(',');
		const header = url.slice(0, comma);
		const native = nativeImageHeader(header);
		const bytes = decodeBase64(url.slice(comma + 1));
		if (!bytes) return { status: 'failed', message: REPORT_COPY.image_decode_failed };
		if (!native) {
			return { status: 'skipped', message: format(REPORT_COPY.image_unsupported, { format: header.split(';')[0].replace('data:', '') }) };
		}
		const info = writer && writer.imageInfo ? writer.imageInfo(bytes) : null;
		if (!info) {
			return { status: 'failed', message: format(REPORT_COPY.image_insert_failed, { error: 'the data is not a picture Word can show' }) };
		}
		return { status: 'ready', bytes };
	}

	const IMAGE_DESCRIPTION_LIMIT = 240;
	function conciseImageDescription(candidates, fallback, limit = IMAGE_DESCRIPTION_LIMIT) {
		let text = '';
		for (const candidate of candidates) {
			if (strip(candidate)) { text = String(candidate).replace(/\s+/g, ' ').trim(); break; }
		}
		if (!text) text = fallback;
		const points = Array.from(text);
		if (points.length > limit) {
			const head = points.slice(0, limit - 3).join('');
			const cut = head.lastIndexOf(' ');
			text = stripRight(cut >= 0 ? head.slice(0, cut) : head, ' ,;:-') + '...';
		}
		return text;
	}
	const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	/* Whether a text already names a state: the state's words as whole
	   words, in any letter case. */
	function namesState(text, label) {
		const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(label.toLowerCase())}(?![\\p{L}\\p{N}_])`, 'u');
		return pattern.test(String(text).toLowerCase());
	}
	/* A screenshot's alternative text. A screenshot taken in a page state
	   shows that state, so the text names the state as its own sentence
	   unless the description already does. The state sentence counts towards
	   the length limit: the description is shortened to make room, never the
	   state name, and a state name too long to share the limit stands alone. */
	function stateImageDescription(candidates, fallback, state) {
		const full = conciseImageDescription(candidates, fallback);
		const label = stateText(state);
		if (!label || namesState(full, label)) return full;
		const room = IMAGE_DESCRIPTION_LIMIT - Array.from(label).length - 2;
		if (room < 4) return label;
		const description = conciseImageDescription(candidates, fallback, room);
		return `${description}${/[.!?]$/.test(description) ? '' : '.'} ${label}`;
	}
	function stripRight(text, chars) {
		let end = text.length;
		while (end > 0 && chars.includes(text[end - 1])) end--;
		return text.slice(0, end);
	}

	function summaryTextForTemplate(details) {
		const text = strip(details);
		if (!text) return '[to be completed]';
		return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n\s*\n+/g, '\x07');
	}

	// ---- the composer -------------------------------------------------------------

	// The kit a composition places answers by: one handed over whole, else
	// the one asked for, else the audit's own, else the shipped format.
	function requestedKitId(audit, opts) {
		if (isObject(opts.kit)) return strip(opts.kit.id);
		return strip(opts.reportKit) || strip(asObject(audit.preferences).reportKit) || KIT_ID;
	}

	// A kit handed over whole is one report-content-contract.js's
	// validateReportKitDocument returned, as a format read from an overlay
	// is; any other comes from the formats this page was given.
	function kitRecordFor(id, opts) {
		if (isObject(opts.kit)) {
			if (!isObject(opts.kit.layout) || !isObject(opts.kit.contract)) throw new Error('The report kit is incomplete.');
			return opts.kit;
		}
		return own(content.kits, id) ? content.kits[id] : null;
	}

	/* Every option a composition of the report reads, resolved once, so the
	   Word report, the HTML report, the Workbench's previews and readiness
	   count, and the conformance report compose one audit the same way.

	   options.kit / reportKit  the format, as for compose;
	   options.organisation     true when the report goes onto an
	                            organisation's own Word template, whose text
	                            then stands as it is: no method record and no
	                            guidance filled;
	   options.methodRecord     false for the same;
	   options.dates            resolved dates, else from
	                            options.generationDate and options.now;
	   options.images           'sources' for a composition that is only
	                            read, never written;
	   options.trace            true for the page blocks of a format with a
	                            structure to carry `part`, the path of the
	                            part that printed each.

	   Returns { requestedKit, kit, methodRecord, dates, images, trace },
	   where kit is the format's record, or null for a format this page was
	   not given. */
	function reportOptions(data, options) {
		const opts = options || {};
		const audit = asObject(data);
		const requestedKit = requestedKitId(audit, opts);
		return {
			requestedKit,
			kit: kitRecordFor(requestedKit, opts),
			methodRecord: !opts.organisation && opts.methodRecord !== false,
			dates: opts.dates || resolveReportDates(audit, opts.generationDate, opts.now),
			images: opts.images === 'sources' ? 'sources' : 'embed',
			trace: opts.trace === true,
		};
	}

	function usesReadingCopy({ kit, methodRecord }, options) {
		return kit?.id === KIT_ID && !kit.template && !kit.structure && methodRecord && options?.includeCover !== false;
	}

	// A format's own report areas, in its order: the findings areas and the
	// section the statement inputs sit under. The Word and HTML reports
	// print every one under its heading, an area no check maps to with the
	// marker.
	function areasOf(kitRecord) {
		return kitRecord.contract.manual.areas
			.map(area => ({ id: area.id, label: area.label, anchor: area.anchor, questionIds: area.questionIds.slice() }));
	}

	// The report's rules for an answer's optional modules: which fields each
	// edits, whether one is on, and whether its text prints in a state.
	const { optionalEnabled, prints: modulePrints } = content.modules;

	const para = (runs, extra) => Object.assign({ kind: 'paragraph', runs: typeof runs === 'string' ? [{ text: runs }] : runs }, extra || {});
	// A [to be completed] marker the report prints where a part is still to
	// complete. The flag is set where the marker is made, so a reader of the
	// entries tells a marker from the auditor's own text without reading it.
	const markerPara = (runs, extra) => para(runs, Object.assign({ incomplete: true }, extra || {}));
	const item = (runs, level) => ({ kind: 'item', runs: typeof runs === 'string' ? [{ text: runs }] : runs, level: level || 0 });
	// A label the report sets bold above the text it introduces, as Word's
	// run-in headings; it is never a heading in the document outline. A
	// label at depth 2 sits under another label, a heading level below it
	// wherever labels become headings.
	const pseudoHeading = (text, depth) => para(text, Object.assign({ bold: true, keepWithNext: true, label: true }, depth > 1 ? { depth } : {}));

	// ---- Retest: issue by issue ----

	/* One audit's failing issues as a retest records and compares them:
	   { checks: [{ questionId, title, pageIds }],
	     findings: [{ findingId, title, pageIds, criteria }] }, cleaned of
	   anything without an id, each id once. The recorded issues also hold
	   what was observed and the pages as they were chosen, which
	   utils.retestIssueRechecked reads. */
	function normaliseIssueSnapshot(value) {
		const snapshot = asObject(value);
		const ids = list => asList(list).map(id => strip(id)).filter(Boolean);
		const checks = [];
		const seenChecks = new Set();
		asList(snapshot.checks).forEach(entry => {
			const record = asObject(entry);
			const questionId = strip(record.questionId);
			if (!questionId || seenChecks.has(questionId)) return;
			seenChecks.add(questionId);
			checks.push({ questionId, title: cleanWords(record.title) || questionId, pageIds: ids(record.pageIds) });
		});
		const findings = [];
		const seenFindings = new Set();
		asList(snapshot.findings).forEach(entry => {
			const record = asObject(entry);
			if (record.findingId == null || strip(record.findingId) === '') return;
			const key = strip(record.findingId);
			if (seenFindings.has(key)) return;
			seenFindings.add(key);
			const kept = { findingId: record.findingId, title: cleanWords(record.title) || key, pageIds: ids(record.pageIds), criteria: ids(record.criteria) };
			const stateLabel = cleanWords(stateText(record.stateLabel));
			if (stateLabel) kept.stateLabel = stateLabel;
			findings.push(kept);
		});
		return { checks, findings };
	}

	/* Last year's failing issues against this year's. A check matches by
	   question id and a logged finding by finding id, because a retest
	   carries both over from last year's export. An issue failing in both
	   is still failing, with this year's title and pages; an issue failing
	   only last year is fixed once its check now passes or is not
	   applicable; deleting a carried finding leaves no record that it was
	   checked again, so it is not retested rather than fixed; an issue
	   failing only this year is new. A check last year failed that is now
	   "Could not test", unanswered or not in the question set is not
	   retested: inability to test is never a failure and never a fix.

	   checkStates maps a question id to this year's state: 'pass', 'na',
	   'fail', 'untested', 'unanswered' or 'unknown'; a missing state reads
	   as unanswered. A not-retested entry carries its state, and its
	   reason when the check could not be tested (checkReasons).
	   carriedOver(kind, id) is true for an issue still recorded as failing
	   only because the retest carried it over; it is not retested either. */
	function compareRetestIssues(baseIssues, currentIssues, checkStates, checkReasons, carriedOver) {
		const carried = (kind, id) => typeof carriedOver === 'function' && carriedOver(kind, id);
		const base = normaliseIssueSnapshot(baseIssues);
		const current = normaliseIssueSnapshot(currentIssues);
		const states = asObject(checkStates);
		const reasons = asObject(checkReasons);
		const checkEntry = record => ({ kind: 'check', id: record.questionId, title: record.title, pageIds: record.pageIds.slice() });
		const findingEntry = record => Object.assign(
			{ kind: 'finding', id: record.findingId, title: record.title, pageIds: record.pageIds.slice(), criteria: record.criteria.slice() },
			record.stateLabel ? { stateLabel: record.stateLabel } : {});
		const currentChecks = new Map(current.checks.map(record => [record.questionId, record]));
		const currentFindings = new Map(current.findings.map(record => [strip(record.findingId), record]));
		const baseCheckIds = new Set(base.checks.map(record => record.questionId));
		const baseFindingIds = new Set(base.findings.map(record => strip(record.findingId)));
		const fixed = [];
		const stillFailing = [];
		const notRetested = [];
		base.checks.forEach(record => {
			const now = currentChecks.get(record.questionId);
			if (now) {
				if (carried('check', record.questionId)) notRetested.push(Object.assign(checkEntry(now), { state: 'carried' }));
				else stillFailing.push(checkEntry(now));
				return;
			}
			const state = strip(states[record.questionId]) || 'unanswered';
			if (state === 'pass' || state === 'na') {
				fixed.push(checkEntry(record));
				return;
			}
			// A state of 'fail' with no current issue cannot arise from one
			// derivation; it is read as not retested rather than as a fix.
			const entry = Object.assign(checkEntry(record), { state: ['untested', 'unknown'].includes(state) ? state : 'unanswered' });
			const reason = cleanWords(reasons[record.questionId]);
			if (entry.state === 'untested' && reason) entry.reason = reason;
			notRetested.push(entry);
		});
		base.findings.forEach(record => {
			const now = currentFindings.get(strip(record.findingId));
			if (now && carried('finding', record.findingId)) notRetested.push(Object.assign(findingEntry(now), { state: 'carried' }));
			else if (now) stillFailing.push(findingEntry(now));
			else notRetested.push(Object.assign(findingEntry(record), { state: 'carried' }));
		});
		const newIssues = current.checks.filter(record => !baseCheckIds.has(record.questionId)).map(checkEntry)
			.concat(current.findings.filter(record => !baseFindingIds.has(strip(record.findingId))).map(findingEntry));
		return {
			fixed,
			stillFailing,
			newIssues,
			notRetested,
			counts: {
				fixed: fixed.length,
				stillFailing: stillFailing.length,
				newIssues: newIssues.length,
				notRetested: notRetested.length,
			},
		};
	}

	/* A carried comparison (an export's retestIssueComparison) cleaned to
	   the lists the report prints: entries without a title are dropped,
	   pages are id lists, and a not-retested state outside the known ones
	   reads as unanswered. */
	function normaliseRetestComparison(value) {
		const comparison = asObject(value);
		const ids = list => asList(list).map(id => strip(id)).filter(Boolean);
		const entries = list => asList(list).map(asObject).filter(entry => cleanWords(entry.title)).map(entry => {
			const out = { kind: ['finding', 'criterion'].includes(entry.kind) ? entry.kind : 'check', id: entry.id, title: cleanWords(entry.title), pageIds: ids(entry.pageIds) };
			if (entry.state != null) out.state = ['untested', 'unknown', 'carried'].includes(strip(entry.state)) ? strip(entry.state) : 'unanswered';
			if (cleanWords(entry.reason)) out.reason = cleanWords(entry.reason);
			if (out.kind === 'finding' && cleanWords(stateText(entry.stateLabel))) out.stateLabel = cleanWords(stateText(entry.stateLabel));
			const recommendation = cleanWords(entry.recommendation);
			if (recommendation) out.recommendation = recommendation;
			return out;
		});
		return {
			fixed: entries(comparison.fixed),
			stillFailing: entries(comparison.stillFailing),
			newIssues: entries(comparison.newIssues),
			notRetested: entries(comparison.notRetested).map(entry => Object.assign({ state: 'unanswered' }, entry)),
		};
	}

	/* The report's content for one audit, independent of any template: every
	   section's wording and evidence, as entries. compose() places these onto
	   the tracked template's skeleton for Word; reportModel() lays them out as
	   the HTML report; the Workbench's report previews read the same entries,
	   so all three say the same thing.

	   options.reportKit    a format id; it decides where answers sit and
	                        whether severity prints (default: the audit's);
	   options.kit          a whole format, as validateReportKitDocument
	                        returns one, in place of options.reportKit;
	   options.dates        resolved report dates, else they are resolved here
	                        from options.generationDate and options.now;
	   options.images       'sources' keeps each screenshot as its data URL,
	                        for a page; otherwise screenshots are decoded for
	                        Word and counted in `images`;
	   options.methodRecord false for an organisation's template: leaves out
	                        the WCAG-EM method record and the details that
	                        stand in the shipped template's guidance.

	   Entry shapes, before compose() nests list items into blocks:
	     { kind: 'heading', level, runs }
	     { kind: 'paragraph', runs, bold?, keepWithNext?, keepLines?, label?, depth?, figureCaption? }
	     { kind: 'item', runs, level, ordered?, startsList? }
	     { kind: 'image', bytes | src, alt, maxWidthMm }
	     { kind: 'table', header, rows, shares? }
	   A structure's table cells are { entries }, and its headings may carry
	   pageBreakBefore. */
	function createComposer(data, options) {
		const opts = options || {};
		const reading = opts.readingCopy === true;
		const source = asObject(data);
		const audit = Object.assign({}, source, {
			checklist: utils.offeredChecklist(source.checklist, asObject(source.criteriaSnapshot)),
		});
		const pd = asObject(audit.projectDetails);
		const resolved = reportOptions(audit, opts);
		const kitRecord = resolved.kit || SHIPPED_KIT;
		const kit = kitRecord.id;
		const kitContract = kitRecord.contract;
		const layout = kitRecord.layout;
		const structure = kitRecord.structure || null;
		const printsSeverity = !!kitContract.severity && (kitRecord.schemaVersion >= 3 || (!!SEVERITY && asList(SEVERITY.kits).includes(kit)));
		const failOnYes = layout.failOnYes;
		const headingLabels = layout.questionHeadingLabels;
		const reportQids = new Set([].concat(...kitContract.manual.areas.map(area => area.questionIds)));
		const unmappedPackQids = () => Object.keys(checklist).filter(qid => /^qx-[a-z0-9-]+$/.test(qid) && !reportQids.has(qid));
		const dates = resolved.dates;
		const embedImages = resolved.images !== 'sources';

		const checklist = asObject(audit.checklist);
		const findings = asList(audit.findings).filter(isObject).map(({ internalNote, ...finding }) => finding);
		const samplePages = asList(audit.samplePages).filter(isObject);
		const followUpItems = asList(audit.followUpItems).filter(isObject);
		const criteriaSnapshot = asObject(audit.criteriaSnapshot);
		const preferences = asObject(audit.preferences);
		const presentation = asObject(asObject(audit.contentProfile).reportPresentation);
		// Set where the auditor works without follow-up actions and holds none.
		const followUpOff = preferences.followUpActions === false && !followUpItems.some(entry => strip(entry.text));
		const reportTextStyle = ['structured', 'prose'].includes(preferences.reportTextStyle) ? preferences.reportTextStyle : 'prose';
		const samplePageIds = samplePages.map(p => p.id).filter(Boolean);
		const pageById = {};
		samplePages.forEach(p => { pageById[p.id] = str(p.name); });
		const pageAddresses = new Map(samplePages.map(page => [page.id, utils.safeLinkHref(page.url)]));
		const images = { requested: 0, inserted: 0, skipped: 0, failed: 0, outcomes: [] };

		const answerOf = qid => asObject(checklist[qid]);
		// The checklist also keeps answers to questions the report format does
		// not hold: a pack's own checks, and checks this Workbench has not
		// composed. Those answers travel with the audit but print nowhere in
		// the report.
		const reportedAnswerIds = () => Object.keys(checklist).filter(qid => reportQids.has(qid));
		const H = REPORT_TEXT.headings;

		const areas = areasOf(kitRecord);
		const areaFor = qid => areas.find(area => area.questionIds.includes(qid)) || null;
		const areaById = id => areas.find(area => area.id === id) || null;

		// Does this composition put the audit's own details in place of the
		// tracked template's guidance (TEMPLATE_GUIDANCE)? Only the shipped
		// format on its own template does; an organisation's template and a
		// supplied format keep theirs.
		const fillsTemplate = kit === KIT_ID && resolved.methodRecord;

		// -- parts still to complete --
		// Every [to be completed] marker the report prints, and every required
		// detail it goes without, once each, with the audit field that fills
		// it as a neutral source the Workbench turns into a jump.
		const todoItems = new Map();
		// A format with a structure names its own sections, so a part to
		// complete is listed under the section being filled in.
		let sectionNow = '';
		const sectionsSeen = [COMPLETION_PARTS.cover];
		function todo(id, usualSection, part, source, printed) {
			const section = structure ? sectionNow || COMPLETION_PARTS.cover : usualSection;
			const known = todoItems.get(id);
			if (known) {
				if (printed !== false) known.marker = true;
			} else {
				todoItems.set(id, { id, section, part, label: COMPLETION_PARTS.label(section, part), source: source || null, marker: printed !== false, order: todoItems.size });
			}
			return COMPLETION;
		}
		const sectionRank = (() => {
			if (structure) return section => Math.max(0, sectionsSeen.indexOf(section));
			const order = [COMPLETION_PARTS.cover, H.documentControl, H.executiveSummary, H.scope, H.methodology, H.sample, H.conformance, H.automated, H.detailed]
				.concat(areas.filter(area => area.anchor && area.anchor.kind !== 'section').map(area => area.label))
				.concat([REPORT_COPY.limitations_heading, H.followUp])
				.concat(areas.filter(area => area.anchor && area.anchor.kind === 'section').map(area => area.label));
			return section => {
				const at = order.indexOf(section);
				return at < 0 ? order.indexOf(H.detailed) : at;
			};
		})();
		/* The parts still to complete, in the report's order: each with its
		   section, its part, the label "<section> – <part>", the source that
		   fills it, and whether the report prints a marker for it. */
		function incomplete() {
			return Array.from(todoItems.values())
				.sort((a, b) => (sectionRank(a.section) - sectionRank(b.section)) || (a.order - b.order))
				.map(entry => ({ id: entry.id, section: entry.section, part: entry.part, label: entry.label, source: entry.source, marker: entry.marker }));
		}
		const checkTodo = qid => {
			const area = areaFor(qid);
			const part = questionHeadingLabel(qid, reportPrompt(qid, true)) || COMPLETION_PARTS.check;
			return todo(`check:${qid}`, area ? area.label : H.detailed, part, { kind: 'check', id: qid });
		};

		// -- project facts --
		const browserRecord = name => {
			const key = strip(name).toLowerCase();
			return BROWSER.aliases.find(record => record.aliases.includes(key)) || null;
		};
		const browserDisplayName = browser => { const r = browserRecord(browser); return r ? r.reportLabel : strip(browser); };
		const browserReportLabel = browserDisplayName;
		const browserShortName = browser => { const r = browserRecord(browser); return r ? r.shortLabel : strip(browser); };
		const joinWords = utils.joinWords;
		const testedBrowsers = asList(pd.browsers);
		const testedBrowserLabels = testedBrowsers.map(browserReportLabel);
		const versions = asObject(pd.browserVersions);
		const browserParts = testedBrowsers.map(b => {
			const version = environment?.reportVersion(versions[b], presentation.browserVersions) ?? versions[b];
			return version ? `${browserDisplayName(b)} (${version})` : browserDisplayName(b);
		});

		const cleanDevice = value => {
			return deviceText(strip(value)) || 'mobile device';
		};
		const assistiveTechNames = (() => {
			const names = [];
			asList(pd.assistiveTech).forEach(value => {
				const name = cleanWords(value);
				if (name && !names.includes(name)) names.push(name);
			});
			return names.length ? names : assistiveTechFromAnswers(Object.fromEntries(Object.entries(checklist)
				.filter(([id]) => !utils.isCopiedAnswer(audit, id))));
		})();
		const assistiveTech = (() => {
			if (!assistiveTechNames.length) {
				todo('detail:assistiveTech', H.scope, COMPLETION_PARTS.assistiveTech, { kind: 'detail', key: 'assistiveTech' });
				return REPORT_COPY.assistive_tech_missing;
			}
			return joinWords(assistiveTechNames);
		})();
		// The baseline as one line per group of the environment table, or
		// null for an audit that lists none, which keeps the template's own
		// three lines. With no assistive technology listed the line still
		// prints, from the checks' answers or as a part to complete.
		const baselineLines = (() => {
			const lines = environmentLines(pd.environment, presentation);
			if (!lines.length) return null;
			const texts = lines.map(line => line.text);
			if (!lines.some(line => line.group === 'at')) {
				const at = lines.findIndex(line => line.group !== 'browsers');
				texts.splice(at < 0 ? texts.length : at, 0, REPORT_TEXT.baselineAssistiveTech(assistiveTech));
			}
			return texts;
		})();
		const testerNames = joinWords([pd['tester-name'], ...(pd.secondTesterEnabled === true ? [pd.secondTesterName] : [])]);
		const testerDepartments = (() => {
			const departments = [pd['tester-department']];
			if (pd.secondTesterEnabled === true) departments.push(pd.secondTesterSameDepartment === false ? pd.secondTesterDepartment : pd['tester-department']);
			const seen = [];
			departments.forEach(d => { const clean = strip(d); if (clean && !seen.includes(clean)) seen.push(clean); });
			return joinWords(seen);
		})();
		const browserPhrase = ans => {
			const issues = asList(ans.browserIssues);
			const selected = testedBrowsers.filter(b => issues.includes(b));
			const extra = issues.filter(b => !selected.includes(b));
			if (!selected.length && !extra.length) return '';
			if (testedBrowsers.length && selected.length === testedBrowsers.length && !extra.length) return BROWSER.prose.allObserved;
			return format(BROWSER.prose.selectedObserved, { browsers: joinWords(selected.concat(extra)) });
		};
		// -- answers --
		const fallbackFailOn = qid => (failOnYes.includes(qid) ? 'yes' : (reportQids.has(qid) ? 'no' : ''));
		const failOnFor = qid => asObject(criteriaSnapshot[qid]).failOn || fallbackFailOn(qid);
		const answerState = (qid, ans) => {
			const failOn = failOnFor(qid);
			if (!utils.recognisedAnswer(ans.answer, criteriaSnapshot[qid])) return 'unanswered';
			if (ans.answer === 'untested') return 'untested';
			if (utils.isCopiedAnswer(audit, qid)) return failOn && ans.answer === failOn ? 'fail' : 'not-retested';
			if (ans.answer === 'na') return 'na';
			if (failOn && ans.answer === failOn) return 'fail';
			return 'pass';
		};

		// The methodology says each finding records where in the browsers it
		// happened only when every failing check prints that record and no
		// logged or automated finding is in the report, since those carry none.
		const breadthSentence = (() => {
			const failing = Object.keys(checklist).filter(qid => reportQids.has(qid) && isObject(checklist[qid]) && answerState(qid, checklist[qid]) === 'fail');
			const allRecorded = failing.length > 0 && !findings.length
				&& failing.every(qid => !strip(checklist[qid].reportText) && !!browserPhrase(checklist[qid]));
			return allRecorded ? BROWSER.prose.breadth : REPORT_COPY.browser_breadth_some;
		})();
		const browsersSentence = browserParts.length
			? format(BROWSER.prose.tested, {
				browsers: browserParts.length > 1 ? `${browserParts.slice(0, -1).join(', ')} and ${browserParts[browserParts.length - 1]}` : browserParts[0],
				breadth: breadthSentence,
			})
			: breadthSentence;
		const targetType = pd.auditTarget === 'application' || pd['audit-target'] === 'application' ? 'application' : 'website';
		const targetNoun = targetType === 'application' ? 'application' : 'site';
		const url = strip(pd['project-url']);
		const titleText = str(pd['project-title']) || 'Untitled project';

		// -- contacts --
		const contacts = asList(pd.contacts).filter(isObject);
		const methodsOf = c => (Array.isArray(c.methods) ? c.methods : null);
		const contactParts = c => {
			const methods = methodsOf(c);
			const on = kind => methods === null || methods.includes(kind);
			return {
				name: strip(c.name),
				email: on('email') ? strip(c.email) : '',
				phone: on('phone') ? strip(c.phone) : '',
				post: on('post') ? strip(c.other) : '',
			};
		};
		// "Name by phone on 01632 960000, by email at a@b or by post at
		// Address, or Other name by email at c@d." – one clause per contact.
		const altFormatRuns = [];
		const joinRunLists = (lists, last, between = ', ') => {
			const out = [];
			lists.forEach((runs, index) => {
				if (index > 0) out.push({ text: index === lists.length - 1 ? last : between });
				out.push(...runs);
			});
			return out;
		};
		const pageRuns = (ids, last = ' and ', unique = false) => {
			const pages = new Map();
			return joinRunLists(ids.flatMap(id => {
				const name = id === 'site-wide' ? AUTOMATED_PROSE.siteWideLabel : pageById[id];
				const text = last === ' and ' ? strip(name) : name;
				if (!text) return [];
				const href = id === 'site-wide' ? '' : pageAddresses.get(id);
				if (unique && pages.has(name)) {
					if (href && !pages.get(name).href) pages.get(name).href = href;
					return [];
				}
				const run = href ? { text, href } : { text };
				if (unique) pages.set(name, run);
				return [[run]];
			}), last);
		};
		const scopeWithState = (runs, state) => state ? runs.concat({ text: `${runs.length ? ' – ' : ''}${state}` }) : runs;
		const contactClauses = [];
		contacts.forEach(c => {
			const p = contactParts(c);
			if (!(p.name || p.email || p.phone || p.post)) return;
			const ways = [];
			if (p.phone) ways.push([{ text: `by phone on ${p.phone}` }]);
			if (p.email) ways.push([{ text: 'by email at ' }, { text: p.email, href: 'mailto:' + p.email }]);
			if (p.post) ways.push([{ text: `by post at ${p.post}` }]);
			const clause = [{ text: p.name || 'the project team' }];
			if (ways.length) clause.push({ text: ' ' }, ...joinRunLists(ways, ' or '));
			contactClauses.push(clause);
		});
		const addedContact = contactClauses.length > 0;
		if (addedContact) altFormatRuns.push(...joinRunLists(contactClauses, ', or '));
		else altFormatRuns.push({ text: 'the project team' });
		altFormatRuns.push({ text: '.' });
		// The first contact's details as runs, the email address linked.
		const contactLineRuns = (() => {
			const parts = contacts.map(contactParts).find(p => p.name || p.phone || p.email || p.post);
			if (!parts) return [{ text: 'the project team' }];
			const bits = parts.name ? [[{ text: parts.name }]] : [];
			if (parts.phone) bits.push([{ text: 'phone: ' + parts.phone }]);
			if (parts.email) bits.push([{ text: 'email: ' }, { text: parts.email, href: 'mailto:' + parts.email }]);
			if (parts.post) bits.push([{ text: parts.post }]);
			return joinRunLists(bits, ', ');
		})();
		const contactLine = contactLineRuns.map(run => run.text).join('');

		const projectUrlRuns = url ? [{ text: url, href: url }]
			: [{ text: targetType === 'application' ? '[application URL not applicable]' : '[URL not provided]' }];
		const summaryText = summaryTextForTemplate(answerOf('s-summary-text').details);
		if (summaryText === COMPLETION && kitRecord.sections?.include?.executiveSummary !== false) {
			todo('summary', H.executiveSummary, COMPLETION_PARTS.summary, { kind: 'check', id: 's-summary-text' });
		}
		const fieldRuns = {
			// The title is the report's heading; the address is linked in the
			// scope sentence, where it reads as a link.
			project_title: [{ text: titleText }],
			tester_name: [{ text: testerNames }],
			tester_department: [{ text: testerDepartments }],
			report_month: [{ text: dates.testingText }],
			audit_target_label: [{ text: targetType }],
			project_url: projectUrlRuns,
			project_summary: [{ text: str(pd['project-summary']) }],
			browsers_sentence: [{ text: browsersSentence }],
			alt_format_contacts: altFormatRuns,
			contact_line: contactLineRuns,
			assistive_tech: [{ text: assistiveTech }],
			ios_device: [{ text: cleanDevice(pd['ios-device']) }],
			android_device: [{ text: cleanDevice(pd['android-device']) }],
			summary_text: [{ text: summaryText }],
		};
		// The scope sentence names the project and its address in place of
		// the template's wording.
		const scopeIntroRuns = () => {
			const lead = format(url ? layout.scopeIntro.withAddress : layout.scopeIntro.withoutAddress, { title: titleText, target: targetType });
			return url ? [{ text: lead }, { text: ' ' }, { text: url, href: url }] : [{ text: lead }];
		};

		const add = (bits, text) => { const clean = strip(text); if (clean) bits.push(clean); };
		const checklistImageEnabled = (qid, ans) => {
			if (!ans.image) return false;
			const state = answerState(qid, ans);
			if (state === 'fail') return true;
			if (state === 'pass') return optionalEnabled(ans, 'passScreenshot');
			return false;
		};
		const answerPageIds = ans => {
			const rawIds = asList(ans.pages);
			const pageIds = rawIds.filter(pid => own(pageById, pid));
			if (rawIds.includes('site-wide')) return [];
			if (samplePageIds.length && samplePageIds.every(pid => pageIds.includes(pid))) return [];
			if (pageIds.length > 3) return [];
			return pageIds.filter(pid => pageById[pid]);
		};
		/* Where a failed check was found, whatever wording the check has:
		   the pages with their share of the sample, or site-wide when the
		   answer says so or names every page of a sample. One sampled page
		   shows nothing about the rest of a site, so a one-page sample is
		   site-wide only where the answer says so. Empty when no sampled page
		   is recorded. */
		const answerScopeRuns = (ans, explicitPages = false) => {
			const rawIds = asList(ans.pages);
			const siteWide = [{ text: REPORT_COPY.finding_found_sitewide }];
			if (rawIds.includes('site-wide')) return siteWide;
			const ids = rawIds.filter((pid, at) => own(pageById, pid) && rawIds.indexOf(pid) === at);
			if (!ids.length || (!explicitPages && samplePageIds.length === 1)) return [];
			if (!explicitPages && samplePageIds.length && samplePageIds.every(pid => ids.includes(pid))) return siteWide;
			const pages = pageRuns(ids, ' and ', true);
			return pages.length ? proseRuns(REPORT_COPY.finding_found_on, 'pages', pages, { count: ids.length, total: samplePageIds.length }) : [];
		};
		const answerPageTemplate = reportTextStyle === 'prose' ? MANUAL_PROSE.foundOn : MANUAL_PROSE.pageReference;
		function checkTextRuns(qid, ans, lines) {
			const pages = answerState(qid, ans) === 'fail' && !strip(ans.reportText) ? pageRuns(answerPageIds(ans), ', ') : [];
			const prefix = pages.length ? proseRuns(answerPageTemplate, 'pages', pages) : [];
			const prefixText = runText(prefix);
			return lines.map((line, index) => index === 0 && prefixText && line.startsWith(prefixText)
				? prefix.concat({ text: line.slice(prefixText.length) }) : [{ text: line }]);
		}
		const answerEvidenceText = (qid, ans) => {
			const bits = [];
			const prose = [];
			const state = answerState(qid, ans);
			const primary = strip(ans.reportText);
			if (state !== 'unanswered' && primary) return primary;
			// A module's text, where the report prints that module in this state.
			const printed = (key, value) => (modulePrints(ans, key, state) ? value : '');
			if (state === 'na') {
				const values = {
					reason: printed('naReason', ans.naReason),
					caveat: printed('naCaveat', ans.naCaveat),
					details: printed('details', ans.details),
					browserNote: printed('browserNote', ans.browserNote),
				};
				FIELD_ORDER.na.forEach(key => add(bits, values[key]));
				if (reportTextStyle === 'prose') {
					FIELD_ORDER.na.forEach(key => add(prose, sentence(values[key])));
					return prose.length ? prose.join(' ').trim() : '';
				}
				return bits.join('\n').trim();
			}
			if (state === 'pass') {
				const scopeOn = printed('passScope', ans.passScope);
				const values = {
					scope: scopeOn ? format(MANUAL_PROSE.scopeChecked, { scope: str(ans.passScope) }) : '',
					result: printed('passResult', ans.passResult || ans.narrative),
					caveat: printed('passCaveat', ans.passCaveat),
					details: printed('details', ans.details),
					browserNote: printed('browserNote', ans.browserNote),
				};
				FIELD_ORDER.pass.forEach(key => add(bits, values[key]));
				if (reportTextStyle === 'prose') {
					const proseValues = Object.assign({}, values, { scope: scopeOn ? format(MANUAL_PROSE.testingCovered, { scope: str(ans.passScope) }) : '' });
					FIELD_ORDER.pass.forEach(key => add(prose, sentence(proseValues[key])));
					return prose.length ? prose.join(' ').trim() : '';
				}
				return bits.join('\n').trim();
			}
			if (state !== 'fail') return '';
			const pages = answerPageIds(ans).map(id => pageById[id]);
			const component = strip(printed('structuredDraft', ans.component));
			const impact = strip(printed('structuredDraft', ans.impact));
			const observed = strip(printed('structuredDraft', ans.observed));
			const values = {
				pages: pages.length ? format(MANUAL_PROSE.pageReference, { pages: pages.join(', ') }) : '',
				component: component ? format(MANUAL_PROSE.affectedComponent, { component }) : '',
				impact: impact ? format(MANUAL_PROSE.userImpact, { impact }) : '',
				observed: observed ? format(MANUAL_PROSE.observedBehaviour, { observed }) : '',
				details: printed('details', ans.details),
				browserImpact: browserPhrase(ans),
				browserNote: printed('browserNote', ans.browserNote),
			};
			FIELD_ORDER.fail.forEach(key => add(bits, values[key]));
			if (reportTextStyle === 'prose') {
				const proseValues = {
					pages: pages.length ? format(MANUAL_PROSE.foundOn, { pages: pages.join(', ') }) : '',
					component: component ? format(MANUAL_PROSE.componentWas, { component }) : '',
					impact,
					observed,
					details: values.details,
					browserImpact: values.browserImpact,
					browserNote: values.browserNote,
				};
				FIELD_ORDER.fail.forEach(key => add(prose, sentence(proseValues[key])));
				return prose.length ? prose.join(' ').trim() : '';
			}
			return bits.join('\n').trim();
		};
		const optionalDetail = state => (state === 'pass' && presentation.requirePassDetail === false)
			|| (state === 'fail' && presentation.requireFailDetail === false);
		const evidenceText = (qid, ans) => {
			const state = answerState(qid, ans);
			if (state === 'not-retested') return sentence(REPORT_COPY.not_checked_again);
			if (state === 'untested') {
				const reason = utils.notTestedReason(ans);
				return reason ? sentence(format(REPORT_COPY.not_tested_check, { reason })) : '';
			}
			const recorded = answerEvidenceText(qid, ans);
			if (state === 'fail' && utils.isCopiedAnswer(audit, qid)) return [outcomeNotRechecked(), recorded].filter(Boolean).join('\n');
			const text = recorded || (optionalDetail(state) ? (state === 'pass' ? 'Pass' : 'Fail') : '');
			if (state !== 'pass' && state !== 'fail') return text;
			const gapLines = utils.normaliseCombinationGaps(ans.untestedCombinations)
				.map(gap => sentence(format(REPORT_COPY.not_tested_combination, { phrase: utils.combinationPhrase(gap), reason: gap.reason })));
			return [text, ...gapLines].filter(Boolean).join('\n').trim();
		};
		const reportPrompt = (qid, includeQuestionText) => {
			const snap = asObject(criteriaSnapshot[qid]);
			const prompt = strip(snap.reportPrompt);
			if (prompt) return prompt;
			if (includeQuestionText) {
				const text = strip(snap.text);
				if (text) return text;
			}
			return '';
		};
		const STARTERS = ['Do all ', 'Does the ', 'Does ', 'Do ', 'Are all ', 'Are ', 'Is there ', 'Is any ', 'Is ', 'How does the ', 'How does ', 'Can all ', 'Can '];
		const questionHeadingLabel = (qid, prompt) => {
			if (own(headingLabels, qid)) return headingLabels[qid];
			let text = strip(prompt || asObject(criteriaSnapshot[qid]).text || '');
			text = text.replace(/^\d+\.\s*/, '');
			text = text.replace(/\s*\([^)]*\)\s*/g, ' ');
			text = stripChars(text, ' ?.');
			for (const starter of STARTERS) {
				if (text.toLowerCase().startsWith(starter.toLowerCase())) { text = text.slice(starter.length); break; }
			}
			text = stripChars(text, ' ?.');
			if (!text) return '';
			const words = text.split(/\s+/).filter(Boolean);
			if (words.length > 7) text = words.slice(0, 7).join(' ');
			return text.slice(0, 1).toUpperCase() + text.slice(1);
		};

		function imageEntry(target, dataUrl, altText, source, maxWidthMm, wordCaption = altText) {
			const figure = { kind: 'image', alt: altText, maxWidthMm: maxWidthMm || 120, wordCaption };
			if (reading) figure.caption = altText;
			if (!embedImages) {
				if (typeof dataUrl !== 'string' || !dataUrl) return false;
				target.push({ ...figure, src: dataUrl });
				return true;
			}
			images.requested += 1;
			const outcome = { number: images.requested, source, alternativeText: altText };
			const prepared = imageFromDataUrl(dataUrl);
			if (prepared.status !== 'ready') {
				outcome.status = prepared.status;
				outcome.message = prepared.message;
				images[prepared.status] += 1;
				images.outcomes.push(outcome);
				return false;
			}
			outcome.status = 'inserted';
			images.inserted += 1;
			images.outcomes.push(outcome);
			target.push({ ...figure, bytes: prepared.bytes });
			return true;
		}

		// Customisation check: before screenshot, then per-browser results.
		function sentencesContaining(text, needle) {
			const n = strip(needle).toLowerCase();
			if (!n) return [];
			return strip(text).split(/(?<=[.!?])\s+/).filter(part => part.toLowerCase().includes(n)).map(part => part.trim());
		}
		function browserCustomisationText(ans, browser) {
			const label = browserShortName(browser);
			const full = browserDisplayName(browser);
			const note = str(ans.browserNote);
			const observed = ans.observed || ans.passResult || ans.narrative || '';
			let picked = sentencesContaining(note, label);
			if (!picked.length) picked = sentencesContaining(note, full);
			if (picked.length) return picked.join(' ');
			picked = sentencesContaining(observed, label);
			if (!picked.length) picked = sentencesContaining(observed, full);
			if (picked.length) return picked.join(' ');
			if (observed) return observed;
			if (answerState(CUSTOM_QID, ans) === 'pass') return `No ${label} customisation issues were recorded.`;
			return '';
		}
		function customisationOrder(browsers) {
			const order = {};
			BROWSER.customisationOrder.forEach((key, index) => { order[key] = index; });
			const clean = browsers.filter(b => strip(b));
			return sortedBy(clean, browser => {
				const key = strip(browser).toLowerCase();
				const record = browserRecord(browser);
				const rank = record && own(order, record.key) ? order[record.key] : 50;
				return [rank, key];
			});
		}
		// Each browser's customisation result as the report prints it: its
		// short label, its text and the recorded result its screenshots come
		// from. `recorded` says the answer carries per-browser results, which
		// then stand alone even when none of them names a browser.
		function customisationResults(ans) {
			const browserResults = asList(ans.browserResults);
			if (browserResults.length) {
				const results = [];
				results.recorded = true;
				browserResults.forEach(result => {
					const r = asObject(result);
					const label = strip(r.browser || r.name || '');
					if (!label) return;
					const recorded = strip(r.text || r.observed) || (optionalDetail(answerState(CUSTOM_QID, ans)) ? evidenceText(CUSTOM_QID, ans) : '');
					results.push({ label: browserShortName(label), text: recorded || checkTodo(CUSTOM_QID), incomplete: !recorded, result: r });
				});
				return results;
			}
			const browsers = customisationOrder(testedBrowsers.length ? testedBrowsers : asList(ans.browserIssues));
			const results = [];
			browsers.forEach(browser => {
				const label = browserShortName(browser);
				if (!label || results.some(entry => entry.label === label)) return;
				const found = browserCustomisationText(ans, browser) || (optionalDetail(answerState(CUSTOM_QID, ans)) ? evidenceText(CUSTOM_QID, ans) : '');
				results.push({ label, text: found || checkTodo(CUSTOM_QID), incomplete: !found, result: null });
			});
			return results;
		}
		const customisationBefore = ans => ans.customisationBeforeImage || ans.beforeImage || ans.image;
		function customisationBeforeImage(target, ans) {
			const beforeImage = customisationBefore(ans);
			if (!beforeImage) return;
			imageEntry(target, beforeImage, utils.altWithImageView(conciseImageDescription([ans.beforeImageCaption, ans.screenshotCaption], REPORT_COPY.image_alt_before_customisation), beforeImage === ans.image ? ans.imageView : ''),
				{ kind: 'manual', questionId: CUSTOM_QID, role: 'before-customisation' });
		}
		function browserResultImages(target, entry) {
			if (!entry.result) return;
			const r = entry.result;
			[r.image].concat(asList(r.images)).forEach((image, imageIndex) => {
				if (!image) return;
				imageEntry(target, image,
					conciseImageDescription([r.screenshotCaption, r.caption, r.text, r.observed], format(REPORT_COPY.image_alt_browser_customisation, { browser: entry.label })),
					{ kind: 'manual', questionId: CUSTOM_QID, role: 'browser-customisation', browser: entry.label, imageIndex });
			});
		}
		function customisationBlock(target) {
			const ans = answerOf(CUSTOM_QID);
			const txt = evidenceText(CUSTOM_QID, ans);
			if (!txt && !checklistImageEnabled(CUSTOM_QID, ans) && !ans.answer) {
				target.push(markerPara(checkTodo(CUSTOM_QID)));
				return;
			}
			if (['untested', 'not-retested'].includes(answerState(CUSTOM_QID, ans))) {
				target.push(pseudoHeading('Background colour customisation'));
				target.push(...checkCriterionParas(CUSTOM_QID, ans));
				target.push(txt ? para(txt) : markerPara(checkTodo(CUSTOM_QID)));
				return;
			}
			target.push(pseudoHeading('Background colour customisation'));
			target.push(...checkCriterionParas(CUSTOM_QID, ans));
			const carriedFailure = utils.isCopiedAnswer(audit, CUSTOM_QID);
			if (carriedFailure) target.push(para(outcomeNotRechecked()));
			if (customisationBefore(ans)) {
				target.push(pseudoHeading('Before', 2));
				customisationBeforeImage(target, ans);
			}
			const results = customisationResults(ans);
			results.forEach(entry => {
				target.push(pseudoHeading(entry.label, 2));
				target.push(entry.incomplete ? markerPara(entry.text) : para(entry.text));
				browserResultImages(target, entry);
			});
			if (!results.recorded && !results.length) splitlines(carriedFailure ? answerEvidenceText(CUSTOM_QID, ans) : txt).forEach(line => target.push(para(line)));
		}

		function checkImage(target, qid, ans) {
			const context = questionHeadingLabel(qid, reportPrompt(qid, true)) || 'manual accessibility check';
			const alt = utils.altWithImageView(conciseImageDescription([ans.screenshotCaption, ans.observed, ans.reportText, ans.passResult, ans.narrative, ans.details], format(REPORT_COPY.image_alt_manual, { context })), ans.imageView);
			const inserted = imageEntry(target, ans.image, alt,
				{ kind: 'manual', questionId: qid, role: 'evidence' });
			if (reading && inserted) {
				const figure = target[target.length - 1];
				figure.caption = pictureCaption(alt, pageRuns(normaliseSitewide(ans.pages), ', ', true));
				figure.wordCaption = figure.caption;
			}
		}

		// A finding reads as one block: no paragraph splits across a page,
		// and each stays on the page with what follows it.
		function keepTogether(target) {
			target.forEach((entry, index) => {
				if (entry.kind !== 'paragraph') return;
				entry.keepLines = true;
				if (index < target.length - 1) entry.keepWithNext = true;
			});
		}

		// One check's entries under its area: a label where the area prints
		// several, its text line by line, then its screenshot.
		function checkEntries(qid, ans, txt, includeQuestionText) {
			const target = [];
			if (qid === CUSTOM_QID && layout.customisationPlacement === 'inline') {
				customisationBlock(target);
				return target;
			}
			const showQuestion = includeQuestionText || utils.isCopiedAnswer(audit, qid);
			const prompt = reportPrompt(qid, showQuestion);
			const heading = (prompt || (showQuestion && own(headingLabels, qid))) ? questionHeadingLabel(qid, prompt) : '';
			if (heading) target.push(pseudoHeading(heading));
			// A failing check names the criteria it fails before its wording
			// and the change it needs after, where the audit records them.
			const failing = answerState(qid, ans) === 'fail';
			const criteria = checkCriterionParas(qid, ans);
			if (!reading || !failing) target.push(...criteria);
			// The structured wording names up to three pages itself; a check
			// with report wording, or with more pages, gets the scope here.
			const scope = failing && (strip(ans.reportText) || !answerPageIds(ans).length) ? answerScopeRuns(ans) : [];
			if (scope.length) target.push(para(scope, reading ? { role: 'FindingLocation' } : null));
			const pageReference = reading && failing && !strip(ans.reportText) && !scope.length
				? format(MANUAL_PROSE.pageReference, { pages: answerPageIds(ans).map(id => pageById[id]).join(', ') })
				: '';
			if (txt) checkTextRuns(qid, ans, splitlines(txt)).forEach((runs, index) => target.push(para(runs,
				index === 0 && runText(runs) === pageReference ? { role: 'FindingLocation' } : null)));
			else if ((failing ? presentation.requireFailDetail === true : answerState(qid, ans) === 'pass' && presentation.requirePassDetail === true)
				|| !checklistImageEnabled(qid, ans)) target.push(markerPara(checkTodo(qid)));
			const recommendation = failing ? cleanWords(ans.recommendation) : '';
			if (recommendation) target.push(recommendationEntry(recommendation));
			if (reading && failing) target.push(...criteria);
			if (checklistImageEnabled(qid, ans)) checkImage(target, qid, ans);
			keepTogether(target);
			return target;
		}

		/* The checks an area prints, each with its entries: every check with
		   an answer, text or screenshot, in the area's order. */
		function noteGroups(qids) {
			// A format that gives the customisation check a heading of its
			// own prints its whole block there, answered or not.
			const list = asList(qids);
			if (layout.customisationPlacement === 'anchor' && list.length === 1 && list[0] === CUSTOM_QID) {
				const target = [];
				customisationBlock(target);
				return [{ qid: CUSTOM_QID, entries: target }];
			}
			const entries = [];
			asList(qids).forEach(qid => {
				const ans = answerOf(qid);
				const txt = evidenceText(qid, ans);
				if (txt || checklistImageEnabled(qid, ans) || ans.answer) entries.push([qid, ans, txt]);
			});
			const includeQuestionText = entries.length > 1;
			return entries.map(([qid, ans, txt]) => ({ qid, entries: checkEntries(qid, ans, txt, includeQuestionText) }));
		}

		/* An area's entries: its checks, or the completion marker when
		   nothing in it was answered, then its logged findings. `areaId` names the area; without it the area is
		   the first check's, so an area no check maps to needs it. Every
		   marker is a part still to complete: listed under its area, else
		   under Detailed findings. */
		function notes(qids, areaId) {
			const groups = noteGroups(qids);
			const list = asList(qids);
			const area = areaById(areaId) || (list.length ? areaFor(list[0]) : null);
			const logged = loggedFindings().filter(entry => area && entry.area === area);
			return [].concat(...(groups.length ? groups.map(group => group.entries) : [areaMarker(list, area)]), ...logged.map(entry => entry.entries()));
		}
		function areaMarker(list, area) {
			todo(`area:${area ? area.id : list.join(',')}`, area ? area.label : H.detailed, COMPLETION_PARTS.area, list.length ? { kind: 'check', id: list[0] } : null);
			return [markerPara(REPORT_COPY.area_not_answered)];
		}

		/* One check's report text as lines, without its label or
		   screenshot; a customisation result reads "Browser: text".
		   options.markers false leaves out the [to be completed] line a
		   check with no text prints. */
		function checkLines(qid, options) {
			const ans = answerOf(qid);
			const txt = evidenceText(qid, ans);
			if (qid === CUSTOM_QID && ans.answer && !utils.isCopiedAnswer(audit, qid) && answerState(CUSTOM_QID, ans) !== 'untested') {
				const results = customisationResults(ans);
				if (results.length) return results.map(entry => `${entry.label}: ${entry.text}`);
			}
			if (txt) return splitlines(txt).map(line => line.trim()).filter(Boolean);
			const marked = answerState(qid, ans) === 'unanswered' || !checklistImageEnabled(qid, ans);
			if (!marked || (options && options.markers === false)) return [];
			return [checkTodo(qid)];
		}

		// -- automated findings --
		const isAutomated = utils.toolReported;
		const wcagLink = f => {
			// The Workbench stores 'custom' where no numbered criterion is set.
			const code = strip(f.wcag) === 'custom' ? '' : strip(f.wcag);
			const wt = strip(f.wcagText);
			let name;
			if (code && wt.startsWith(code)) name = stripChars(wt.slice(code.length), ' -–—');
			else name = wt.replace(/^\d+\.\d+(?:\.\d+)?\s+/, '');
			if (!name && !code) return [null, null];
			const display = code && name ? `${code} ${name}` : (name || code);
			const stripSet = AUTOMATED.wcag.anchorStripCharacters;
			let anchor = Array.from(name).filter(ch => !stripSet.includes(ch)).join('').toLowerCase();
			anchor = anchor.trim().replace(/\s+/g, '-');
			const base = AUTOMATED.wcag.baseUrl;
			return [display, anchor ? `${base}#${anchor}` : base];
		};
		const criterionSortKey = display => {
			const nums = (str(display).match(/\d+/g) || []).slice(0, 3).map(Number);
			return nums.length ? nums : [999];
		};
		const findingCriteria = f => {
			const out = [];
			asList(f.wcagCriteria).forEach(entry => {
				if (!isObject(entry)) return;
				const [display, link] = wcagLink({ wcag: entry.wcag || '', wcagText: entry.wcagText || entry.text || '' });
				if (display) out.push([display, link]);
			});
			if (out.length) return sortedBy(out, e => criterionSortKey(e[0]));
			const [display, link] = wcagLink(f);
			return display ? [[display, link]] : [];
		};
		const normaliseSitewide = (ids, convertAll = true) => {
			const valid = new Set(samplePageIds.concat(['site-wide']));
			const out = [];
			asList(ids).forEach(pid => { if (valid.has(pid) && !out.includes(pid)) out.push(pid); });
			if (out.includes('site-wide')) return ['site-wide'];
			if (convertAll && samplePageIds.length && samplePageIds.every(pid => out.includes(pid))) return ['site-wide'];
			return out;
		};
		const recordedFindingPageIds = f => {
			if (f.siteWide === true) return ['site-wide'];
			return asList(f.pages).length ? f.pages : (f.page ? [f.page] : []);
		};
		const findingPageIds = f => normaliseSitewide(recordedFindingPageIds(f), f.siteWide !== false);
		const findingImages = f => {
			const list = asList(f.images).slice();
			if (f.image) list.unshift(f.image);
			const out = [];
			list.forEach(src => { if (typeof src === 'string' && src.startsWith('data:image/') && !out.includes(src)) out.push(src); });
			return out;
		};
		const toolRecord = name => AUTOMATED.tools.find(tool => tool.key.toLowerCase() === strip(name).toLowerCase()) || null;
		const reportToolLabel = name => { const r = toolRecord(name); return r ? r.label : strip(name); };
		const toolRun = label => (TOOL_LINKS[label] ? { text: label, href: TOOL_LINKS[label] } : { text: label });
		const linkedToolList = labels => {
			const clean = labels.filter(Boolean);
			const runs = [];
			clean.forEach((label, index) => {
				if (index > 0) runs.push({ text: index === clean.length - 1 ? ' and ' : ', ' });
				runs.push(toolRun(label));
			});
			return runs;
		};
		const proseRuns = (template, token, fragments, values) => {
			const marker = '\u0000REPORT_FRAGMENT\u0000';
			const rendered = format(template, Object.assign({}, values || {}, { [token]: marker }));
			const [before, after] = rendered.split(marker);
			return [{ text: before }].concat(fragments, [{ text: after }]).filter(run => run.text);
		};
		const selectedToolRecords = () => {
			const records = [];
			const seen = new Set();
			// Every tool without a key of its own is stored as Other, its names
			// joined by commas in automatedToolOther; each is a tool of its own.
			asList(pd.automatedTools).forEach(tool => {
				const keys = tool === 'Other' ? String(pd.automatedToolOther || '').split(',').map(strip) : [strip(tool)];
				keys.forEach(key => {
					if (!key || seen.has(key)) return;
					seen.add(key);
					records.push({ key, label: reportToolLabel(key), selected: true });
				});
			});
			findings.forEach(f => {
				if (!isAutomated(f)) return;
				const key = strip(f.tool);
				if (key && !seen.has(key)) {
					seen.add(key);
					records.push({ key, label: reportToolLabel(key), selected: false });
				}
			});
			return records;
		};
		const stateLabel = f => stateText(f.stateLabel);
		const scopeSortKey = f => {
			const names = runText(pageRuns(findingPageIds(f), ', ', true));
			const kind = names === AUTOMATED_PROSE.siteWideLabel ? 'site-wide' : 'page';
			return [AUTOMATED.scopeOrder.indexOf(kind), names.toLowerCase(), stateLabel(f).toLowerCase()];
		};
		const orderedFindingsForTool = key => sortedBy(
			findings.filter(f => isAutomated(f) && strip(f.tool) === key),
			f => {
				const criteria = findingCriteria(f);
				return [scopeSortKey(f), criterionSortKey(criteria.length ? criteria[0][0] : ''), str(f.description).toLowerCase()];
			},
		);
		const withFindingAddress = (f, pages) => {
			const href = utils.safeLinkHref(f.url);
			if (!href || pages.some(run => run.href === href)) return pages;
			const address = { text: href, href };
			return pages.length ? pages.concat({ text: ' – ' }, address) : [address];
		};
		const findingScopeRuns = f => {
			const pages = withFindingAddress(f, pageRuns(findingPageIds(f), ' and ', true));
			return scopeWithState(pages.length ? pages : [{ text: AUTOMATED_PROSE.pageNotRecordedLabel }], stateLabel(f));
		};
		/* The states tested on each sample page that records page states:
		   each state with the number of the report's findings on that page
		   in that state. The counts come from the findings printed,
		   so a finding left out of the report is never counted, and a finding
		   stored as on every page counts on each page. A Scanner state the
		   tester renamed on its findings is left out when no printed finding
		   keeps its name, so the renamed state carries the count alone. A
		   state with no printed finding is never called clear of failures when
		   its scan found failures shared with the rest of the page. Up to
		   STATES_IN_ONE_LINE states read as one sentence; more read as a
		   lead-in and a list, one state per item. */
		const STATES_IN_ONE_LINE = 3;
		const stateCoverage = included => {
			const blocks = [];
			samplePages.forEach(page => {
				if (!page.id) return;
				const scans = asList(page.stateScans).filter(isObject);
				const listed = asList(page.states).map(stateText).filter(Boolean);
				if (!listed.length && !scans.length) return;
				const onPage = included.filter(f => {
					const ids = recordedFindingPageIds(f);
					return ids.includes(page.id) || ids.includes('site-wide');
				});
				const labels = [];
				const add = label => { if (label && !labels.includes(label)) labels.push(label); };
				listed.forEach(add);
				scans.forEach(scan => add(stateText(scan.label)));
				onPage.forEach(f => add(stateLabel(f)));
				const countIn = label => onPage.filter(f => stateLabel(f) === label).length;
				const renamed = label => onPage.some(f => stateText(f.scannerStateLabel) === label && stateLabel(f) !== label);
				const shown = labels.filter(label => countIn(label) || !renamed(label));
				if (!shown.length) return;
				const name = strip(page.name) || strip(page.url);
				if (!name) return;
				const sharedIn = label => scans.some(scan => stateText(scan.label) === label
					&& ((typeof scan.sharedInstanceCount === 'number' && scan.sharedInstanceCount > 0)
						|| asList(scan.alsoOnPage).length > 0));
				const states = shown.map(label => {
					const count = countIn(label);
					if (!count) return format(REPORT_COPY[sharedIn(label) ? 'state_tested_clear_shared' : 'state_tested_clear'], { state: label });
					return format(REPORT_COPY[count === 1 ? 'state_tested_issue' : 'state_tested_issues'], { state: label, count });
				});
				const href = pageAddresses.get(page.id);
				const pageLabel = reading && href ? { text: name, href } : { text: name };
				blocks.push(states.length > STATES_IN_ONE_LINE
					? { lead: proseRuns(REPORT_COPY.states_tested_lead, 'page', [pageLabel]), states }
					: { line: proseRuns(REPORT_COPY.states_tested, 'page', [pageLabel], { states: states.join('; ') }) });
			});
			return blocks;
		};
		const fieldOrder = printsSeverity ? SEVERITY.findingFieldOrder : AUTOMATED.findingFieldOrder;
		const isScanTime = value => utils.sortableTime(value) !== '';
		/* The page states a finding is in on one page: those its occurrences
		   there were scanned in, else the finding's own. An occurrence with no
		   state is on the page itself, unless the auditor has since named the
		   state of a finding the Scanner recorded without one. */
		const findingStatesOn = (f, pid) => {
			const scanned = { label: stateText(f.scannerStateLabel), id: stateText(f.scannerStateId) };
			const own = scanned.label ? scanned : { label: stateLabel(f), id: '' };
			const held = asList(f.sourceOccurrences).filter(entry => isObject(entry) && entry.workbenchPageId === pid)
				.map(entry => ({ label: stateText(entry.stateLabel), id: stateText(entry.stateId) }));
			return held.length ? held.map(state => (state.label || scanned.label ? state : own)) : [own];
		};
		/* Whether the Scanner's run records prove it scanned, in one browser,
		   every page and page state a finding is in. Only then does the
		   finding's absence there say anything. A page entered in a run only
		   for a scan of one of its states has no scan time of its own. */
		const scannedIn = (label, f) => {
			const ids = findingPageIds(f);
			const pageIds = ids.includes('site-wide') ? samplePageIds : ids;
			if (!utils.whollyScanned(f)) return false;
			const runs = asList(audit.scannerRuns).filter(run => isObject(run) && isObject(run.browser) && browserReportLabel(run.browser.name) === label);
			const pageScanned = (run, pid) => asList(run.exports).some(entry => asList(asObject(entry).coverage)
				.some(page => asObject(page).workbenchPageId === pid && isScanTime(asObject(page).scannedAt)));
			const stateScanned = (run, pid, state) => asList((samplePages.find(page => page.id === pid) || {}).stateScans)
				.some(scan => isObject(scan) && isScanTime(scan.scannedAt) && !!run.runKey && asList(scan.runKeys).includes(run.runKey)
					&& stateText(scan.label) === state.label && (!state.id || !stateText(scan.id) || stateText(scan.id) === state.id));
			return pageIds.length > 0 && pageIds.every(pid => findingStatesOn(f, pid)
				.every(state => runs.some(run => (state.label ? stateScanned(run, pid, state) : pageScanned(run, pid)))));
		};
		const findingContext = f => {
			const tested = testedBrowserLabels.filter(Boolean);
			if (tested.length < 2) return '';
			// A retest keeps last year's scans beside its own, and a page state
			// does not record which browser scanned it when.
			if (isObject(audit.retest) && Object.keys(audit.retest).length) return '';
			const provenance = f.scannerProvenance;
			if (!isObject(provenance)) return '';
			const names = [];
			utils.provenanceRuns(provenance).forEach(run => {
				if (!isObject(run.browser)) return;
				const label = browserReportLabel(run.browser.name);
				if (label && !names.includes(label)) names.push(label);
			});
			const observed = names.filter(label => tested.includes(label));
			if (!observed.length) return '';
			const missing = tested.filter(label => !observed.includes(label) && scannedIn(label, f));
			if (!missing.length) return '';
			return format(BROWSER.prose.provenanceDiffered, { observed: joinWords(observed), missing: joinWords(missing) });
		};
		/* An automated finding as the report prints it: its scope, its
		   description with any browser difference, its criteria as
		   [display, link] pairs, and its severity where the format prints it. */
		const findingFields = f => {
			const finding = asObject(f);
			let description = strip(finding.description) || AUTOMATED_PROSE.missingDescription;
			const context = findingContext(finding);
			if (context) description = `${description} ${context}`.trim();
			if (utils.isCarriedFailure(audit, 'finding', finding.id)) description = `${description} ${sentence(REPORT_COPY.not_checked_again)}`;
			const label = printsSeverity ? (SEVERITY_LABELS[strip(finding.severity)] || '') : '';
			return {
				scope: findingScopeRuns(finding),
				description,
				criteria: findingCriteria(finding),
				severity: label ? format(SEVERITY.prose.findingSeverity, { severity: label }) : '',
			};
		};

		function pictureCaption(alt, context) {
			const label = runText(context);
			if (!label) return alt;
			const at = alt.indexOf(label);
			return at < 0 ? [{ text: alt + ' – ' }, ...context]
				: [{ text: alt.slice(0, at) }, ...context, { text: alt.slice(at + label.length) }];
		}

		/* A finding's screenshots, each with a caption naming where and how
		   it was found; `captioned` false leaves the captions to the caller. */
		function findingScreenshots(target, f, captioned) {
			const list = findingImages(f);
			const state = stateLabel(f);
			const pages = scopeWithState(pageRuns(findingPageIds(f), ', ', true), state);
			const criteria = findingCriteria(f).map(e => e[0]).join('; ');
			const byTool = isAutomated(f);
			const captionValues = {
				scope: pages.length ? pages : byTool ? [] : [{ text: AUTOMATED_PROSE.pageNotRecordedLabel }],
				tool: byTool ? [{ text: reportToolLabel(f.tool) }] : [],
				criteria: criteria ? [{ text: criteria }] : [],
			};
			const bits = AUTOMATED.screenshotContextOrder.map(key => captionValues[key]).filter(runs => runText(runs));
			list.forEach((image, index) => {
				// The page view is the last part of its picture's caption context.
				const { caption: ownCaption, view: imageView } = utils.findingPictureWords(f, image, index === 0);
				const bareContext = bits.map(runText).join(' – ');
				const context = joinRunLists(imageView ? bits.concat([[{ text: imageView }]]) : bits, ' – ', ' – ');
				const template = AUTOMATED_PROSE[list.length > 1 ? 'screenshotNumbered' : 'screenshot'];
				const caption = proseRuns(template, 'context', context, { number: index + 1 });
				if (!reading && captioned !== false) target.push(para(caption, { bold: true, figureCaption: true }));
				const alt = utils.altWithImageView(stateImageDescription([ownCaption, f.description], format(byTool ? AUTOMATED_PROSE.screenshotAlt : REPORT_COPY.image_alt_manual, { context: bareContext || (f.description || 'finding evidence') }), state), imageView);
				const figureContext = joinRunLists(bits, ' – ', ' – ');
				const figureWords = utils.altWithImageView(stateImageDescription(
					[ownCaption],
					cleanWords(f.title) || utils.issueTitle(f.description, AUTOMATED_PROSE.missingDescription),
					reading && bareContext.includes(state) ? '' : state), imageView);
				const wordCaption = reading ? pictureCaption(figureWords, figureContext) : figureWords;
				const inserted = imageEntry(target, image, alt,
					byTool
						? { kind: 'automated', findingId: f.id == null ? null : f.id, tool: strip(f.tool), imageIndex: index }
						: { kind: 'manual', findingId: f.id == null ? null : f.id, role: 'evidence', imageIndex: index },
					byTool || !reading ? 130 : 120, wordCaption);
				if (reading && inserted) target[target.length - 1].caption = pictureCaption(alt, figureContext);
			});
		}

		/* The findings logged by hand, with no tool behind them. Each prints
		   under the test area of its own check, else the first area holding a
		   check for its first criterion; `area` is null where neither names
		   one. In the order the automated findings follow: scope, criterion,
		   then description. */
		const loggedFindings = () => sortedBy(findings.filter(f => !isAutomated(f)), f => {
			const criteria = findingCriteria(f);
			return [scopeSortKey(f), criterionSortKey(criteria.length ? criteria[0][0] : ''), str(f.description).toLowerCase()];
		}).map(f => {
			const codes = findingCriteria(f).map(([display]) => criterionCode(display)).filter(Boolean);
			return { record: f, codes, area: loggedArea(f, codes[0]), entries: () => loggedEntries(f) };
		});
		const testAreaOf = ids => areas.find(area => area.anchor.kind !== 'section' && area.questionIds.some(qid => ids.includes(qid))) || null;
		function loggedArea(f, code) {
			const own = testAreaOf([strip(f.questionId)]);
			if (own || !code) return own;
			const row = asList(coverageRows()).find(entry => isObject(entry) && strip(entry.criterion) === code);
			return row ? testAreaOf(asList(row.questionIds).concat(asList(row.failureQuestionIds))) : null;
		}
		/* The criteria a failing check or a finding names. One the auditor has
		   recorded as passed or not applicable is named without a failure. */
		function criterionParas(criteria, nameOf, runsOf) {
			const settled = item => {
				const [code] = nameOf(item).match(/\d+\.\d+\.\d+/) || [];
				const row = asList(coverageRows()).find(entry => isObject(entry) && strip(entry.criterion) === code);
				return !!code && !!row && ['passing', 'na'].includes(row.status);
			};
			const line = (items, one, many) => (items.length ? [para(proseRuns(items.length === 1 ? one : many, 'criteria', runsOf(items)), reading ? { role: 'FindingCriterion' } : null)] : []);
			return line(criteria.filter(item => !settled(item)), REPORT_COPY.finding_criterion, REPORT_COPY.finding_criteria)
				.concat(line(criteria.filter(settled), REPORT_COPY.finding_criterion_settled, REPORT_COPY.finding_criteria_settled));
		}
		function checkCriterionParas(qid, ans) {
			if (presentation.showCheckCriterion === false) return [];
			const failing = answerState(qid, ans) === 'fail';
			const criteria = criteriaForCheck(qid);
			if (criteria.length) {
				if (failing) return criterionParas(criteria, name => name, names => [{ text: joinWords(names) }]);
				return [para(format(REPORT_COPY.check_criterion, { criteria: joinWords(criteriaForCheck(qid, true)) }))];
			}
			if (failing && asObject(criteriaSnapshot[qid]).authorityCategory === ADVISORY_CATEGORY) return [para(REPORT_COPY.finding_no_criterion)];
			return [];
		}
		const findingCriterionParas = f => presentation.showFindingCriterion === false ? [] : criterionParas(findingCriteria(f), ([display]) => display,
			items => joinRunLists(items.map(([display, link]) => [{ text: display, href: link }]), ' and '));
		function recommendationEntry(recommendation) {
			const text = sentence(format(REPORT_COPY.finding_recommendation, { recommendation }));
			if (!reading) return para(text);
			const labelEnd = REPORT_COPY.finding_recommendation.indexOf('{recommendation}');
			return para([{ text: text.slice(0, labelEnd), bold: true }, { text: text.slice(labelEnd) }]);
		}
		function loggedScope(f) {
			const ids = recordedFindingPageIds(f);
			const scope = answerScopeRuns({ pages: ids }, f.siteWide === false);
			const pages = withFindingAddress(f, scope.length ? scope : pageRuns(ids, ' and ', true));
			return scopeWithState(pages.length ? pages : [{ text: AUTOMATED_PROSE.pageNotRecordedLabel }], stateLabel(f));
		}
		function loggedEntries(f) {
			const target = [];
			const description = strip(f.description);
			const title = utils.issueTitle(description, AUTOMATED_PROSE.missingDescription);
			target.push(pseudoHeading(title));
			if (!reading) target.push(...findingCriterionParas(f));
			target.push(para(loggedScope(f), reading ? { role: 'FindingLocation' } : null));
			if (utils.isCarriedFailure(audit, 'finding', f.id)) target.push(para(sentence(REPORT_COPY.not_checked_again)));
			if (utils.mixedFindingSources(f)) target.push(para(REPORT_COPY.mixed_finding_source));
			if (cleanWords(description) && cleanWords(description) !== title) splitlines(description).filter(line => strip(line)).forEach(line => target.push(para(line)));
			const severity = findingFields(f).severity;
			if (severity) target.push(para(severity));
			const recommendation = cleanWords(f.recommendation);
			if (recommendation) target.push(recommendationEntry(recommendation));
			if (reading) target.push(...findingCriterionParas(f));
			findingScreenshots(target, f);
			keepTogether(target);
			return target;
		}

		// The logged findings no test area takes, under a heading of their own.
		function unplacedFindings(level) {
			const entries = [].concat(...loggedFindings().filter(entry => !entry.area).map(entry => entry.entries()));
			if (reading) entries.filter(entry => entry.kind === 'paragraph' && !entry.role).forEach(entry => { entry.role = 'OtherObservation'; });
			return entries.length ? [{ kind: 'heading', level, runs: [{ text: REPORT_COPY.other_findings_heading }] }].concat(entries) : [];
		}

		/* The automated testing section's entries: the tools run, each tool's
		   errors page by page, then the screenshots with their captions. */
		function automated() {
			const target = [];
			const records = selectedToolRecords();
			const labels = records.map(r => r.label);
			if (!labels.length) {
				target.push(markerPara(todo('detail:automatedTools', H.automated, COMPLETION_PARTS.automatedTools, { kind: 'detail', key: 'automatedTools' })));
				return target;
			}
			target.push(para(proseRuns(AUTOMATED_PROSE.intro, 'tools', linkedToolList(labels), { target: targetNoun })));
			target.push(para(AUTOMATED_PROSE.limitations));
			const included = records.flatMap(record => orderedFindingsForTool(record.key))
				.concat(loggedFindings().map(entry => entry.record));
			stateCoverage(included).forEach(block => {
				if (block.line) { target.push(para(block.line)); return; }
				target.push(para(block.lead));
				block.states.forEach(state => target.push(item(state, 0)));
			});
			const forScreenshots = [];
			records.forEach(record => {
				const fs = orderedFindingsForTool(record.key);
				forScreenshots.push(...fs);
				if (fs.length) {
					const template = AUTOMATED_PROSE[fs.length === 1 ? 'findingsSingular' : 'findingsPlural'];
					target.push(para(proseRuns(template, 'tool', [toolRun(record.label)])));
					let lastScope = null;
					fs.forEach(f => {
						const fields = findingFields(f);
						const scopeKey = JSON.stringify(fields.scope);
						fieldOrder.forEach(key => {
							if (key === 'scope') {
								if (scopeKey !== lastScope) {
									target.push({ ...item(fields.scope, 0), pageGroup: reading });
									lastScope = scopeKey;
								}
							} else if (key === 'description') {
								target.push(item(fields.description, 1));
							} else if (key === 'criteria' && presentation.showFindingCriterion !== false) {
								fields.criteria.forEach(([display, link]) => target.push(item([{ text: display, href: link }], 2)));
							} else if (key === 'severity' && fields.severity) {
								target.push(item(fields.severity, 2));
							}
						});
					});
				} else if (record.selected && asObject(pd.automatedToolNoErrors)[record.key] === true) {
					target.push(para(proseRuns(AUTOMATED_PROSE.noErrors, 'tool', [toolRun(record.label)])));
				}
			});
			forScreenshots.forEach(f => findingScreenshots(target, f));
			return target;
		}

		// -- conformance summary --
		const OUTCOMES = {
			passing: 'Pass',
			failing: 'Fail',
			na: 'Not applicable',
			untested: REPORT_COPY.not_tested_outcome,
			'not-retested': REPORT_COPY.not_checked_again,
			'not-assessed': REPORT_COPY.not_covered_outcome,
		};
		const outcomeNotRechecked = () => sentence(`${OUTCOMES.failing} – ${REPORT_COPY.not_checked_again}`);
		const coverageRows = () => {
			const coverage = audit.criterionCoverage;
			const rows = isObject(coverage) ? coverage.criteria : null;
			return Array.isArray(rows) ? rows : null;
		};
		// Older exports only recorded the checks linked to each row.
		const failureIds = row => asList(row.failureQuestionIds || row.questionIds);
		const checksFor = (row, qid) => answerState(qid, answerOf(qid)) === 'fail' ? failureIds(row) : asList(row.questionIds);
		const criteriaForCheck = (qid, includeCode = false) => asList(coverageRows())
			.filter(row => isObject(row) && strip(row.criterion) && checksFor(row, qid).includes(qid))
			.map(row => {
				const code = strip(row.criterion);
				const name = cleanWords(row.name || code);
				return includeCode && name !== code && !name.startsWith(`${code} `) ? `${code} ${name}` : name;
			});
		const criterionName = code => {
			const row = asList(coverageRows()).find(entry => isObject(entry) && strip(entry.criterion) === code);
			return row ? cleanWords(row.name || code) : code;
		};
		// A criterion with no outcome yet is completed through its first
		// unanswered check.
		/* A result set by hand prints the auditor's reason alone. manualText
		   words the same reason for the auditor's own lists. The reason for a
		   result still to be confirmed waits with it. */
		const handSetReason = row => {
			if (asObject(row.handSet).pending) return '';
			const reason = cleanWords(isObject(row.handSet) ? row.handSet.reason : row.manualText);
			return reason ? sentence(reason) : '';
		};
		// decisionText is addressed to the auditor, so only the marker prints.
		const criterionTodo = (row, criterion, name) => {
			if (row.status === 'needs-decision') {
				const id = asList(row.decisionChecks)[0];
				return todo(`criterion:${criterion}`, H.conformance, `${name} – ${row.decisionText}`, id ? { kind: 'check', id } : null);
			}
			const qids = asList(row.questionIds).filter(qid => typeof qid === 'string' && qid);
			const qid = qids.find(id => answerState(id, answerOf(id)) === 'unanswered') || qids[0];
			return todo(`criterion:${criterion}`, H.conformance, name, qid ? { kind: 'check', id: qid } : null);
		};
		/* The conformance table's rows: each criterion's name, then its
		   outcome and any reason it could not be tested. */
		function conformanceRows(reading) {
			const rows = [];
			asList(coverageRows()).forEach(row => {
				if (!isObject(row)) return;
				const criterion = strip(row.criterion);
				if (!criterion) return;
				const name = cleanWords(row.name || criterion);
				const status = str(row.status);
				const lines = [own(OUTCOMES, status) ? OUTCOMES[status] : criterionTodo(row, criterion, name)];
				if (status === 'failing' && row.carriedFailure) lines.push(REPORT_COPY.not_checked_again);
				const reason = handSetReason(row);
				if (reason) lines.push(format(REPORT_COPY.not_tested_outcome_reason, { reason }));
				if (status === 'untested') {
					asList(row.untestedReasons).forEach(reason => {
						const clean = cleanWords(reason);
						if (clean) lines.push(format(REPORT_COPY.not_tested_outcome_reason, { reason: sentence(clean) }));
					});
				}
				rows.push(reading ? [name, lines, criterion] : [name, lines]);
			});
			return rows;
		}

		// -- WCAG-EM method record --
		/* The method record's blocks (workbench-method.js) for this audit,
		   whether or not it records any part of the record. */
		function methodBlocks(processTables) {
			const criteriaByCheck = {};
			asList(coverageRows()).forEach(row => {
				if (!isObject(row)) return;
				failureIds(row).forEach(qid => {
					(criteriaByCheck[qid] = criteriaByCheck[qid] || []).push(strip(row.criterion));
				});
			});
			const failures = method.collectFailures(audit, {
				failOn: failOnFor,
				criteriaFor: qid => criteriaByCheck[qid] || [],
			});
			return method.reportBlocks(audit, { coverageRows: coverageRows(), failures, processTables });
		}
		/* The method record's blocks, or null when the audit has none, the
		   format is an organisation's, or it is switched off. */
		function methodRecord(processTables) {
			if (!(fillsTemplate || structure) || !method.hasMethodRecord(audit)) return null;
			return methodBlocks(processTables);
		}

		// -- the template's guidance, filled from the audit --
		// Each returns composer entries for the part of the shipped template
		// its guidance (TEMPLATE_GUIDANCE) stands in. They are read only
		// where fillsTemplate holds.

		const detailTodo = (key, section, part, printed) => todo(`detail:${key}`, section, part, { kind: 'detail', key }, printed);
		const { testing, issued } = reportDatesInForce(audit);
		const testingMissing = testing.required && !testing.finish;
		const issuedMissing = issued.required && !issued.value;
		const testingDates = () => (testingMissing ? '' : testing.text);
		const issuedDate = () => (issuedMissing ? '' : dates.issuedText);
		const testersWithDepartments = () => (testerNames && testerDepartments ? `${testerNames}, ${testerDepartments}` : testerNames);

		/* The required details the Workbench asks for, which the report
		   prints in fields rather than as markers: each one missing is a part
		   still to complete. */
		function requiredDetails() {
			const missing = key => !strip(pd[key]);
			if (missing('project-title')) detailTodo('project-title', COMPLETION_PARTS.cover, COMPLETION_PARTS.projectTitle, false);
			if (targetType === 'website' && !url) detailTodo('project-url', H.scope, COMPLETION_PARTS.projectUrl, false);
			if (missing('project-summary')) detailTodo('project-summary', H.scope, COMPLETION_PARTS.projectSummary, false);
			if (missing('tester-name')) detailTodo('tester-name', COMPLETION_PARTS.cover, COMPLETION_PARTS.testerName, false);
			if (missing('tester-department')) detailTodo('tester-department', COMPLETION_PARTS.cover, COMPLETION_PARTS.testerDepartment, false);
			if (pd.secondTesterEnabled === true) {
				if (missing('secondTesterName')) detailTodo('secondTesterName', COMPLETION_PARTS.cover, COMPLETION_PARTS.secondTesterName, false);
				if (pd.secondTesterSameDepartment === false && missing('secondTesterDepartment')) {
					detailTodo('secondTesterDepartment', COMPLETION_PARTS.cover, COMPLETION_PARTS.secondTesterDepartment, false);
				}
			}
			// The shipped format prints the testing date under Document
			// control; another format has it on its cover.
			const datesSection = fillsTemplate ? H.documentControl : COMPLETION_PARTS.cover;
			if (testingMissing) detailTodo('audit-date', datesSection, COMPLETION_PARTS.testingDate, false);
			if (issuedMissing) detailTodo('publication-date', datesSection, COMPLETION_PARTS.issueDate, false);
			if (presentation.browserVersions !== 'none') testedBrowsers.forEach(browser => {
				const name = strip(browser);
				if (name && !strip(versions[browser])) {
					todo(`detail:browserVersion:${name}`, H.methodology, COMPLETION_PARTS.browserVersion(browserDisplayName(name)), { kind: 'detail', key: 'browserVersions', browser: name }, false);
				}
			});
		}

		/* Document control: the status, version, date of issue, dates of
		   testing and author. The status is Draft while any other part is
		   still to complete or the report is not ready for review, so read
		   this after every other section. */
		function documentControlEntries() {
			const version = cleanWords(pd['report-version']) || detailTodo('report-version', H.documentControl, COMPLETION_PARTS.version);
			const issuedOn = issuedMissing ? detailTodo('publication-date', H.documentControl, COMPLETION_PARTS.issueDate) : issuedDate();
			const tested = testingMissing ? detailTodo('audit-date', H.documentControl, COMPLETION_PARTS.testingDate) : testingDates();
			const author = testersWithDepartments() || detailTodo('tester-name', H.documentControl, COMPLETION_PARTS.testerName);
			const blocked = readiness.evaluate(auditReadinessSignals(audit, null)).issues.length > 0;
			const status = todoItems.size || blocked ? FILLED_TEXT.statusDraft : FILLED_TEXT.statusFinal;
			const records = [
				item(FILLED_TEXT.status(status), 0),
				item(FILLED_TEXT.version(version), 0),
				...(issuedOn ? [item(FILLED_TEXT.issued(issuedOn), 0)] : []),
				...(tested ? [item(FILLED_TEXT.tested(tested), 0)] : []),
				item(FILLED_TEXT.author(author), 0),
			];
			if (!reading) return records;
			return records.map(record => {
				const text = record.runs[0].text;
				const split = text.indexOf(': ') + 1;
				return para([{ text: text.slice(0, split), bold: true }, { text: '\t' + text.slice(split + 1) }], { role: 'ControlRecord' });
			});
		}

		/* The scope list: what is in scope, the technologies relied upon and
		   any conforming alternate version. */
		function scopeEntries() {
			const record = method.reportBlocks(audit, { coverageRows: [], failures: [] }).scope;
			const pages = samplePages.filter(page => page.id && (strip(page.name) || strip(page.url))).length;
			const processes = method.normaliseProcesses(audit.processes).filter(process => strip(process.name) || process.steps.length).length;
			const entries = [];
			entries.push(item(pages
				? FILLED_TEXT.inScope(pages, processes)
				: FILLED_TEXT.inScopeMissing(todo('samplePages', H.scope, COMPLETION_PARTS.samplePages, { kind: 'samplePages' })), 0));
			entries.push(item(record.technologies || FILLED_TEXT.technologiesMissing(detailTodo('technologiesReliedUpon', H.scope, COMPLETION_PARTS.technologies)), 0));
			if (record.alternateVersion) entries.push(item(record.alternateVersion, 0));
			return entries;
		}

		/* Methodology after the browsers sentence: the method record's
		   sentences, then the automated tools, the manual checks and who
		   carried out the testing. */
		function methodologyEntries() {
			const record = methodRecord();
			const entries = record ? record.methodology.map(text => para(text)) : [];
			const tools = selectedToolRecords().map(entry => entry.label).filter(Boolean);
			const toolRuns = tools.length
				? proseRuns(FILLED_TEXT.automatedTools('{tools}'), 'tools', linkedToolList(tools))
				: [{ text: FILLED_TEXT.automatedTools(detailTodo('automatedTools', H.methodology, COMPLETION_PARTS.automatedTools)) }];
			entries.push(item(toolRuns, 0));
			const checks = activeCheckIds();
			const done = checks.filter(qid => !utils.isCopiedAnswer(audit, qid)
				&& ['pass', 'fail', 'na'].includes(answerState(qid, answerOf(qid)))).length;
			entries.push(item(FILLED_TEXT.manualChecks(done, checks.length), 0));
			entries.push(item(FILLED_TEXT.testers(testersWithDepartments() || detailTodo('tester-name', H.methodology, COMPLETION_PARTS.testerName)), 0));
			return entries;
		}

		/* The checks this audit offered, in the report's order: the report
		   format's checks that the audit's own question set holds and
		   answers by choosing, as the Workbench's progress counts them. A
		   check the question set does not hold, such as one only a question
		   pack restores or a field that is not a question, is never counted
		   as skipped. An audit without a recorded question set counts every
		   check the format holds. */
		function activeCheckIds() {
			const all = Array.from(reportQids);
			const recorded = Object.keys(criteriaSnapshot).filter(qid => isObject(criteriaSnapshot[qid]));
			if (!recorded.length) return all;
			return all.filter(qid => {
				const entry = criteriaSnapshot[qid];
				if (!isObject(entry) || (entry.type && entry.type !== 'checklist')) return false;
				// A follow-up check is offered only once its parent has failed.
				const parent = entry.parent && criteriaSnapshot[entry.parent];
				return !isObject(parent) || answerState(entry.parent, answerOf(entry.parent)) === 'fail';
			});
		}

		/* The sample: the structured pages with why each is in it, the random
		   pages with how they were picked, and the complete processes. */
		function sampleEntries() {
			const structured = method.structuredPages(audit).filter(page => strip(page.name) || strip(page.url));
			const random = method.randomPages(audit).filter(page => strip(page.name) || strip(page.url));
			if (!structured.length) todo('samplePages', H.sample, COMPLETION_PARTS.samplePages, { kind: 'samplePages' });
			structured.forEach(page => {
				if (!strip(page.selectionReason)) {
					todo(`samplePage:${page.id}`, H.sample, COMPLETION_PARTS.reason(cleanWords(page.name) || cleanWords(page.url)), { kind: 'samplePage', id: page.id });
				}
			});
			if (random.length && !strip(pd.randomSampleMethod)) detailTodo('randomSampleMethod', H.sample, COMPLETION_PARTS.randomMethod);
			return methodEntries(methodBlocks().sample);
		}

		// -- testing limitations --
		/* Every check that could not be tested, then every browser and
		   assistive-technology combination a tested check could not be tested
		   in, grouped by combination; null when there is nothing to list. */
		function limitations(reading) {
			const criteriaByQuestion = {};
			asList(coverageRows()).forEach(row => {
				if (!isObject(row)) return;
				const name = cleanWords(row.name || row.criterion);
				asList(row.questionIds).forEach(qid => {
					const list = criteriaByQuestion[qid] = criteriaByQuestion[qid] || [];
					if (name && !list.includes(name)) list.push(name);
				});
			});
			const wholeChecks = [];
			const byCombination = new Map();
			reportedAnswerIds().forEach(qid => {
				const ans = checklist[qid];
				if (!isObject(ans)) return;
				const state = answerState(qid, ans);
				if (state === 'untested') {
					const reason = utils.notTestedReason(ans);
					if (reason) wholeChecks.push([qid, reason]);
				} else if (state === 'pass' || state === 'fail') {
					utils.normaliseCombinationGaps(ans.untestedCombinations).forEach(gap => {
						const label = utils.combinationLabel(reading ? { ...gap, browser: browserShortName(gap.browser) } : gap);
						if (!byCombination.has(label)) byCombination.set(label, []);
						byCombination.get(label).push([qid, gap.reason]);
					});
				}
			});
			if (!wholeChecks.length && !byCombination.size) return null;
			const limitationQuestion = qid => cleanWords(asObject(criteriaSnapshot[qid]).text || reportPrompt(qid, true)) || qid;
			const limitationItem = (qid, reason) => {
				const question = limitationQuestion(qid);
				const names = criteriaByQuestion[qid] || [];
				if (names.length) return format(REPORT_COPY.limitations_item, { criteria: names.join(', '), question, reason: sentence(reason) });
				return format(REPORT_COPY.limitations_item_unmapped, { question, reason: sentence(reason) });
			};
			const groups = [];
			if (wholeChecks.length) groups.push([REPORT_COPY.limitations_whole_check, wholeChecks]);
			byCombination.forEach((list, label) => groups.push([label, list]));
			const readingGroup = (heading, list) => {
				const byReason = new Map();
				list.forEach(([qid, reason]) => {
					const check = limitationQuestion(qid);
					const criteria = criteriaByQuestion[qid] || [];
					const label = criteria.length ? `${check} – ${criteria.join(', ')}` : check;
					if (!byReason.has(reason)) byReason.set(reason, []);
					byReason.get(reason).push(label);
				});
				return { heading, reasons: byReason };
			};
			return {
				heading: REPORT_COPY.limitations_heading,
				intro: REPORT_COPY.limitations_intro,
				groups: groups.map(([heading, list]) => reading
					? readingGroup(heading, list)
					: { heading, items: list.map(([qid, reason]) => limitationItem(qid, reason)) }),
			};
		}

		// -- retest: issue by issue --
		// A check the question set gives no failing answer cannot be judged,
		// so it never reads as passing here.
		const retestCheckState = qid => (failOnFor(qid) ? answerState(qid, answerOf(qid)) : 'unknown');
		const checkTitle = qid => questionHeadingLabel(qid, reportPrompt(qid, true)) || cleanWords(asObject(criteriaSnapshot[qid]).text) || qid;
		const criterionCode = text => (str(text).match(/\d+\.\d+\.\d+/) || [''])[0];
		/* This audit's failing issues, as the retest snapshot records them:
		   each failing check in the format's order, with the label the
		   report prints over it, then each logged finding by id, and the
		   criteria the auditor failed by hand. */
		function failingIssues() {
			const order = [].concat(...areas.map(area => area.questionIds));
			const rank = qid => { const at = order.indexOf(qid); return at < 0 ? order.length : at; };
			const checks = Object.keys(checklist)
				.filter(qid => isObject(checklist[qid]) && retestCheckState(qid) === 'fail')
				.map((qid, index) => ({ qid, index }))
				.sort((a, b) => (rank(a.qid) - rank(b.qid)) || (a.index - b.index))
				.map(({ qid }) => ({ questionId: qid, title: checkTitle(qid), pageIds: normaliseSitewide(answerOf(qid).pages), markedPages: asList(answerOf(qid).pages), observed: cleanWords(answerOf(qid).observed) }));
			const logged = sortedBy(findings.filter(f => f.id != null && strip(f.id) !== ''), f => [Number(f.id) || 0, str(f.id)])
				.map(f => Object.assign({
					findingId: f.id,
					title: utils.issueTitle(f.description, AUTOMATED_PROSE.missingDescription),
					pageIds: findingPageIds(f),
					markedPages: asList(f.pages).length ? asList(f.pages) : [f.page].filter(Boolean),
					observed: cleanWords(f.description),
					criteria: findingCriteria(f).map(([display]) => criterionCode(display)).filter(Boolean),
				}, cleanWords(stateText(f.stateLabel)) ? { stateLabel: cleanWords(stateText(f.stateLabel)) } : {}));
			const decisions = Object.keys(asObject(audit.criterionResults))
				.filter(code => asObject(audit.criterionResults[code]).result === 'fail' && !utils.isLevelAaa(code));
			return { checks, findings: logged, decisions };
		}
		/* What changed since the last audit, issue by issue, or null when
		   the audit is not a retest or its retest did not record last
		   year's failing issues. */
		function retestComparison() {
			const retest = asObject(audit.retest);
			if (!isObject(retest.baseIssues)) return null;
			const states = {};
			const reasons = {};
			asList(retest.baseIssues.checks).forEach(entry => {
				const qid = strip(asObject(entry).questionId);
				if (!qid) return;
				states[qid] = retestCheckState(qid);
				if (states[qid] === 'untested') reasons[qid] = utils.notTestedReason(answerOf(qid));
			});
			const comparison = compareRetestIssues(retest.baseIssues, failingIssues(), states, reasons,
				(kind, id) => (kind === 'check' && utils.isCopiedAnswer(audit, id)) || !utils.retestIssueRechecked(audit, kind, id));
			const findingRecommendations = new Map(findings.map(finding => [strip(finding.id), finding.recommendation]));
			comparison.stillFailing.forEach(entry => {
				const recommendation = cleanWords(entry.kind === 'finding'
					? findingRecommendations.get(strip(entry.id)) : answerOf(entry.id).recommendation);
				if (recommendation) entry.recommendation = recommendation;
			});
			return comparison;
		}
		/* The section the reports print from the comparison an export
		   carries (retestIssueComparison), or null when it carries none.
		   Both generators print from that one derivation, so they agree. */
		function retestChanges() {
			if (!isObject(audit.retestIssueComparison)) return null;
			const comparison = normaliseRetestComparison(audit.retestIssueComparison);
			const scoped = withPageNames => entry => {
				const scope = scopeWithState(withPageNames ? pageRuns(normaliseSitewide(entry.pageIds)) : [], entry.stateLabel);
				return scope.length ? proseRuns(REPORT_COPY.retest_item_pages, 'pages', scope, { title: stripRight(entry.title, '.') }) : entry.title;
			};
			const withPages = scoped(true);
			const stillFailingLine = entry => {
				const line = withPages(entry);
				if (!entry.recommendation) return line;
				const remedy = format(REPORT_COPY.finding_recommendation, { recommendation: entry.recommendation });
				if (!Array.isArray(line)) return `${sentence(line)} ${sentence(remedy)}`;
				const stop = '.!?'.includes(runText(line).slice(-1)) ? '' : '.';
				return line.concat({ text: `${stop} ${sentence(remedy)}` });
			};
			const notRetestedLine = entry => {
				if (entry.state === 'untested') {
					return entry.reason
						? format(REPORT_COPY.retest_item_untested_reason, { title: entry.title, reason: sentence(entry.reason) })
						: format(REPORT_COPY.retest_item_untested, { title: entry.title });
				}
				if (entry.state === 'carried') return format(REPORT_COPY.retest_item_carried, { title: entry.title });
				if (entry.state === 'unknown') return format(REPORT_COPY.retest_item_not_in_audit, { title: entry.title });
				return format(REPORT_COPY.retest_item_unanswered, { title: entry.title });
			};
			const groups = [];
			const group = (key, list, line, intro) => {
				if (list.length) groups.push({ heading: format(REPORT_COPY[key], { count: list.length }), intro: intro || '', items: list.map(line) });
			};
			group('retest_fixed', comparison.fixed, scoped(false));
			group('retest_still_failing', comparison.stillFailing, stillFailingLine);
			group('retest_new', comparison.newIssues, withPages);
			group('retest_not_retested', comparison.notRetested, notRetestedLine, REPORT_COPY.retest_not_retested_intro);
			const baseDate = parseReportDate(strip(asObject(audit.retest).baseAuditDate));
			return {
				heading: REPORT_COPY.retest_heading,
				intro: baseDate ? format(REPORT_COPY.retest_intro_dated, { month: `${MONTHS[baseDate.m - 1]} ${pad(baseDate.y, 4)}` }) : REPORT_COPY.retest_intro,
				none: groups.length ? '' : REPORT_COPY.retest_none,
				groups,
			};
		}

		// -- areas to follow up --
		/* The auditor's actions with their pages, then each check
		   recommendation no action already carries. */
		function followUpLines(grouped) {
			const pagesOf = ids => normaliseSitewide(ids).flatMap(id => pageRuns([id], ', '));
			const lines = [];
			const covered = new Set();
			followUpItems.forEach(entry => {
				const text = strip(entry.text).replace(/\s+/g, ' ');
				if (!text) return;
				asList(entry.sourceRecommendations).forEach(qid => { if (typeof qid === 'string' && qid.trim()) covered.add(qid.trim()); });
				const pages = pagesOf(entry.pages);
				lines.push({ text, pages });
			});
			const scoped = ({ text, pages }) => text + (pages.length ? ` (${pages.map(page => page.text).join(', ')})` : '');
			const scopeKey = entry => grouped ? JSON.stringify([entry.text, entry.pages]) : scoped(entry);
			const seen = new Set(lines.map(scopeKey));
			reportedAnswerIds().forEach(qid => {
				if (covered.has(qid)) return;
				const ans = asObject(checklist[qid]);
				const text = strip(ans.recommendation).replace(/\s+/g, ' ');
				if (!text) return;
				const pages = pagesOf(ans.pages);
				const entry = { text, pages };
				const key = scopeKey(entry);
				if (!seen.has(key)) { lines.push(entry); seen.add(key); }
			});
			if (!lines.length && followUpOff) return [];
			if (!lines.length) return [todo('followUp', H.followUp, COMPLETION_PARTS.followUp, { kind: 'followUp' })];
			if (!grouped) return lines.map(scoped);
			const groups = new Map();
			lines.forEach(({ text, pages }) => {
				const key = JSON.stringify(Array.from(new Set(pages.map(page => JSON.stringify(page)))).sort());
				if (!groups.has(key)) {
					const heading = joinRunLists(pages.map(page => [{ ...page, text: strip(page.text) }]).filter(([page]) => page.text), ' and ');
					groups.set(key, { heading: heading.length ? heading : [{ text: REPORT_COPY.reading_follow_up_general }], items: new Set() });
				}
				groups.get(key).items.add(text);
			});
			return Array.from(groups.values()).flatMap(group => [
				{ kind: 'heading', level: 3, compact: true, runs: group.heading },
				...Array.from(group.items, line => item(line, 0)),
			]);
		}

		// -- unresolved Scanner reviews, as an appendix --
		function reviewAppendix() {
			const readinessOptions = asObject(audit.reportReadinessOptions);
			if (readinessOptions.unresolvedReviewDisposition !== 'appendix') return null;
			const reviews = Array.isArray(audit.scannerReviewItems)
				? audit.scannerReviewItems.filter(r => isObject(r) && r.disposition === 'unresolved')
				: asList(audit.scannerPointers).filter(isObject);
			if (!reviews.length) return null;
			const items = reviews.map((review, i) => {
				const description = cleanWords(review.description || review.check || '') || format(REPORT_COPY.review_appendix_item, { number: i + 1 });
				const details = [];
				const rule = strip(review.ruleId);
				if (rule) details.push(format(REPORT_COPY.review_appendix_rule, { rule }));
				const context = asObject(review.context);
				const pageId = review.page || context.pageId;
				const page = pageId === 'site-wide' ? 'Site-wide' : (pageById[pageId] || '');
				if (page) details.push(format(REPORT_COPY.review_appendix_page, { page }));
				const pageState = stateText(review.pageState) || stateText(context.stateLabel);
				if (pageState) details.push(format(REPORT_COPY.review_appendix_state, { state: pageState }));
				return description + (details.length ? ` ${details.join(' ')}` : '');
			});
			return { heading: REPORT_COPY.review_appendix_heading, intro: REPORT_COPY.review_appendix_intro, items };
		}

		// The severity scale prints only beside a finding that carries a
		// severity.
		const printsSeverityScale = printsSeverity && findings.some(f => !!SEVERITY_LABELS[strip(f.severity)]);

		// ---- a format that gives its own structure ----
		// What report-structure.js reads this audit through. A repeat's item
		// is the record its values come from; a finding is an automated one,
		// one logged by hand, or a check with a failing answer.

		const memo = make => {
			let made;
			return () => {
				if (made === undefined) made = make();
				return made;
			};
		};
		const oneLine = text => (strip(text) ? [[{ text: strip(text) }]] : []);
		const textLines = lines => lines.map(text => [{ text }]);
		const criterionLevel = code => {
			const known = wcagExceptions && wcagExceptions();
			return known && own(known.CRITERIA, code) ? known.CRITERIA[code].level : '';
		};
		const checkCodes = qid => criterionCodesIn(criteriaForCheck(qid));
		const recorded = qid => {
			const ans = answerOf(qid);
			return !!(evidenceText(qid, ans) || checklistImageEnabled(qid, ans) || ans.answer);
		};
		// A failing check is as severe as the worst finding recorded against
		// it or against a criterion it fails.
		const checkSeverity = qid => {
			const snap = asObject(criteriaSnapshot[qid]);
			const codes = criterionCodesIn(criteriaForCheck(qid).concat(asList(snap.criteria), [snap.wcag]));
			return findings.reduce((worst, f) => {
				const own = criterionCodesIn([f.wcag, f.wcagText].concat(asList(f.wcagCriteria).map(entry => (isObject(entry) ? `${str(entry.wcag)} ${str(entry.wcagText || entry.text)}` : ''))));
				return strip(f.questionId) === qid || own.some(code => codes.includes(code)) ? moreSevere(worst, findingSeverityId(f)) : worst;
			}, findingSeverityId(answerOf(qid)));
		};
		// In the report's order, then the answered checks the format puts in no
		// area: a loaded question pack's, and any the format's own list goes
		// without. An answer kept from a pack no longer loaded has no question
		// in the snapshot, and prints nowhere.
		const allChecks = memo(() => [].concat(...areas.map(area => area.questionIds),
			Object.keys(checklist).filter(qid => /^qx?-[a-z0-9-]+$/.test(qid) && !reportQids.has(qid) && isObject(criteriaSnapshot[qid]))));
		const allFindings = memo(() => {
			const found = [];
			selectedToolRecords().forEach(record => orderedFindingsForTool(record.key).forEach(f => {
				const qid = strip(f.questionId);
				found.push({
					method: 'automated',
					about: `${ABOUT_AUTOMATED}:${found.length}`,
					record: f,
					qid,
					area: areaFor(qid),
					pages: findingPageIds(f),
					codes: findingCriteria(f).map(([display]) => criterionCode(display)).filter(Boolean),
					severity: findingSeverityId(f),
				});
			}));
			loggedFindings().forEach((entry, index) => {
				const f = entry.record;
				found.push({
					method: 'manual',
					about: `logged-finding:${index}`,
					record: f,
					qid: strip(f.questionId),
					area: entry.area,
					pages: findingPageIds(f),
					codes: entry.codes,
					severity: findingSeverityId(f),
				});
			});
			allChecks().forEach(qid => {
				if (answerState(qid, answerOf(qid)) !== 'fail') return;
				found.push({ method: 'manual', about: qid, record: null, qid, area: areaFor(qid), pages: normaliseSitewide(answerOf(qid).pages), codes: checkCodes(qid), severity: checkSeverity(qid) });
			});
			return found;
		});

		const onPage = (pages, page) => pages.includes(page.id) || pages.includes('site-wide');
		const FINDING_IN = {
			page: (f, page) => onPage(f.pages, page),
			area: (f, area) => !!f.area && f.area.id === area.id,
			check: (f, check) => f.qid === check.qid,
			severity: (f, severity) => (f.severity || 'unrated') === severity.id,
			criterion: (f, criterion) => f.codes.includes(criterion.code),
			principle: (f, principle) => f.codes.some(code => code.startsWith(`${principle.number}.`)),
			finding: (f, finding) => f === finding,
		};
		const findingsIn = scope => allFindings().filter(f => Object.keys(scope).every(over => !FINDING_IN[over] || FINDING_IN[over](f, scope[over])));
		const CHECK_IN = {
			page: (qid, page) => onPage(normaliseSitewide(answerOf(qid).pages), page),
			area: (qid, area) => area.questionIds.includes(qid),
			criterion: (qid, criterion) => checksFor(criterion.row, qid).includes(qid),
			principle: (qid, principle) => checkCodes(qid).some(code => code.startsWith(`${principle.number}.`)),
			severity: (qid, severity) => allFindings().some(f => f.method === 'manual' && !f.record && f.qid === qid && FINDING_IN.severity(f, severity)),
		};
		const checksIn = scope => allChecks()
			.filter(qid => recorded(qid) && Object.keys(scope).every(over => !CHECK_IN[over] || CHECK_IN[over](qid, scope[over])));
		// Items tied to an enclosing page, severity or finding only through
		// the findings they share with it.
		const sharesFinding = (over, entry, scope) => !(scope.page || scope.severity || scope.finding)
			|| findingsIn(Object.assign({}, scope, { [over]: entry })).length > 0;

		const customisationByBrowser = memo(() => {
			const ans = answerOf(CUSTOM_QID);
			return ['untested', 'not-retested'].includes(answerState(CUSTOM_QID, ans)) ? [] : probe(() => customisationResults(ans));
		});
		const namedPages = memo(() => samplePages.filter(page => page.id && (strip(page.name) || strip(page.url))));
		const COLLECTIONS = {
			browser: () => {
				const out = [];
				customisationOrder(testedBrowsers).concat(asList(answerOf(CUSTOM_QID).browserResults).map(result => strip(asObject(result).browser || asObject(result).name)))
					.forEach(name => {
						const short = browserShortName(name);
						if (!short || out.some(entry => entry.short === short)) return;
						out.push({ name, short, result: customisationByBrowser().find(entry => entry.label === short) || null });
					});
				if (!out.length) detailTodo('browsers', H.methodology, COMPLETION_PARTS.browsers, false);
				return out;
			},
			assistiveTechnology: () => {
				if (!assistiveTechNames.length) detailTodo('assistiveTech', H.scope, COMPLETION_PARTS.assistiveTech, false);
				return assistiveTechNames.map(name => ({ name }));
			},
			page: scope => {
				if (!namedPages().length) todo('samplePages', H.sample, COMPLETION_PARTS.samplePages, { kind: 'samplePages' }, false);
				return namedPages().filter(page => !scope.finding || onPage(scope.finding.pages, page));
			},
			area: scope => areas.filter(area => {
				const inScope = Object.assign({}, scope, { area });
				if (scope.severity) return findingsIn(inScope).length > 0;
				if (scope.page) return findingsIn(inScope).length > 0 || checksIn(inScope).length > 0;
				// The statement's own questions are not a test area, so they
				// are no gap in the report when nobody answered them.
				return !(area.anchor && area.anchor.kind === 'section') || checksIn(inScope).length > 0;
			}),
			check: (scope, where) => {
				const found = checksIn(scope);
				if (!found.length && scope.area && Object.keys(scope).length === 1) {
					todo(`area:${scope.area.id}`, scope.area.label, COMPLETION_PARTS.area, scope.area.questionIds.length ? { kind: 'check', id: scope.area.questionIds[0] } : null, false);
				}
				return found.filter(qid => (!where.result || where.result.includes(answerState(qid, answerOf(qid))))
					&& (!where.area || where.area.includes(asObject(areaFor(qid)).id))).map(qid => ({ qid, onlyFailing: !!where.result && where.result.every(result => result === 'fail') }));
			},
			finding: (scope, where) => findingsIn(scope).filter(f => (!where.severity || where.severity.includes(f.severity || 'unrated'))
				&& (!where.area || where.area.includes(asObject(f.area).id))
				&& (!where.level || f.codes.some(code => where.level.includes(criterionLevel(code))))
				&& (!where.method || where.method.includes(f.method))),
			severity: scope => asList(asObject(kitContract.severity).levels)
				.concat(allFindings().some(f => !f.severity) ? [{ id: 'unrated', label: STRUCTURE_COPY.severityUnrated }] : [])
				.filter(severity => !Object.keys(scope).length || findingsIn(Object.assign({}, scope, { severity })).length > 0),
			criterion: (scope, where) => {
				const rows = asList(coverageRows()).filter(row => isObject(row) && strip(row.criterion));
				if (!rows.length) todo('conformance', H.conformance, COMPLETION_PARTS.conformance, null, false);
				return rows.map(row => ({ row, code: strip(row.criterion), name: cleanWords(row.name || row.criterion) })).filter(entry => (!where.level || where.level.includes(criterionLevel(entry.code)))
					&& (!scope.principle || entry.code.startsWith(`${scope.principle.number}.`))
					&& (!scope.area || asList(entry.row.questionIds).some(qid => scope.area.questionIds.includes(qid)))
					&& (!scope.check || checksFor(entry.row, scope.check.qid).includes(scope.check.qid))
					&& sharesFinding('criterion', entry, scope));
			},
			principle: scope => Object.keys(PRINCIPLE_NAMES).map(number => ({ number, name: PRINCIPLE_NAMES[number].replace(/^\d+\.\s*/, '') }))
				.filter(principle => sharesFinding('principle', principle, scope)),
		};

		const linkedCriteria = f => joinRunLists(findingCriteria(f.record).map(([display, link]) => [{ text: display, href: link }]), ' and ');
		const fixedLines = runs => (runs.length ? [runs] : []);
		const severityDefinition = severity => {
			if (strip(severity.definition)) return strip(severity.definition);
			const lead = `${severity.label} – `;
			const line = REPORT_TEXT.severityDefinitions.find(text => text.startsWith(lead));
			return line ? `${line.charAt(lead.length).toUpperCase()}${line.slice(lead.length + 1)}` : '';
		};
		const STRUCTURE_VALUES = {
			'project.title': () => oneLine(pd['project-title']),
			'project.address': () => (url || targetType === 'application' ? [projectUrlRuns] : []),
			'project.summary': () => textLines(splitlines(str(pd['project-summary'])).map(strip)),
			'project.target': () => oneLine(targetType),
			'tester.names': () => oneLine(testerNames),
			'tester.departments': () => oneLine(testerDepartments),
			'audit.month': () => oneLine(dates.testingText),
			'audit.testingDate': () => oneLine(testingDates()),
			'audit.issued': () => oneLine(issuedDate()),
			'audit.version': () => oneLine(cleanWords(pd['report-version'])),
			'audit.browsers': () => oneLine(joinWords(browserParts)),
			'audit.assistiveTechnology': () => oneLine(joinWords(assistiveTechNames)),
			'audit.tools': () => fixedLines(linkedToolList(selectedToolRecords().map(record => record.label))),
			'device.ios': () => oneLine(deviceText(strip(pd['ios-device']))),
			'device.android': () => oneLine(deviceText(strip(pd['android-device']))),
			'contact.line': () => [contactLineRuns],
			'contact.altFormat': () => [altFormatRuns],
			'summary.text': () => (summaryText === COMPLETION ? [] : textLines([].concat(...summaryText.split('\x07').map(chunk => chunk.split('\n'))).map(strip))),
			'browser.name': ({ browser }) => oneLine(browserDisplayName(browser.name)),
			'browser.version': ({ browser }) => oneLine(environment?.reportVersion(versions[browser.name], presentation.browserVersions) ?? versions[browser.name]),
			'browser.customisationResult': ({ browser }) => {
				const ans = answerOf(CUSTOM_QID);
				if (['untested', 'not-retested'].includes(answerState(CUSTOM_QID, ans))) return textLines(splitlines(evidenceText(CUSTOM_QID, ans)).map(strip));
				return browser.result && !browser.result.incomplete ? textLines(splitlines(browser.result.text).map(strip)) : [];
			},
			'assistiveTechnology.name': ({ assistiveTechnology }) => oneLine(assistiveTechnology.name),
			'page.name': ({ page, finding }) => {
				const href = finding && utils.safeLinkHref(page.url);
				return href ? [[{ text: strip(page.name) || strip(page.url), href }]] : oneLine(page.name || page.url);
			},
			'page.address': ({ page }) => (strip(page.url) ? [[{ text: strip(page.url), href: strip(page.url) }]] : []),
			'page.reason': ({ page }) => oneLine(page.selectionReason || (method.randomPages(audit).includes(page) ? STRUCTURE_COPY.sampleRandomReason : '')),
			'area.name': ({ area }) => oneLine(area.label),
			'check.name': ({ check }) => oneLine(checkTitle(check.qid)),
			'check.result': ({ check }) => {
				const state = answerState(check.qid, answerOf(check.qid));
				if (state === 'fail' && utils.isCopiedAnswer(audit, check.qid)) return textLines([OUTCOMES.failing, REPORT_COPY.not_checked_again]);
				return oneLine({ pass: OUTCOMES.passing, fail: OUTCOMES.failing, na: OUTCOMES.na, untested: OUTCOMES.untested, 'not-retested': OUTCOMES['not-retested'] }[state]);
			},
			'check.text': ({ check }) => recordedCheckRuns(check.qid),
			'check.recommendation': ({ check }) => oneLine(cleanWords(answerOf(check.qid).recommendation)),
			'check.criteria': ({ check }) => presentation.showCheckCriterion === false ? [] : oneLine(joinWords(criteriaForCheck(check.qid))),
			'check.pages': ({ check }) => fixedLines(pageRuns(normaliseSitewide(answerOf(check.qid).pages))),
			'finding.name': ({ finding }) => oneLine(finding.record ? utils.issueTitle(finding.record.description, AUTOMATED_PROSE.missingDescription) : checkTitle(finding.qid)),
			'finding.description': ({ finding }) => finding.record ? textLines(splitlines(findingFields(finding.record).description).map(strip)) : recordedCheckRuns(finding.qid),
			'finding.scope': ({ finding }) => {
				const runs = finding.record ? findingScopeRuns(finding.record) : pageRuns(finding.pages);
				return [runs.length ? runs : [{ text: AUTOMATED_PROSE.pageNotRecordedLabel }]];
			},
			'finding.criteria': ({ finding }) => presentation.showFindingCriterion === false ? []
				: finding.record ? fixedLines(linkedCriteria(finding)) : oneLine(joinWords(criteriaForCheck(finding.qid))),
			'finding.recommendation': ({ finding }) => oneLine(cleanWords((finding.record || answerOf(finding.qid)).recommendation)),
			'finding.severity': ({ finding }) => oneLine(SEVERITY_LABELS[finding.severity]),
			'finding.tool': ({ finding }) => (finding.method === 'automated' && strip(finding.record.tool) ? [[toolRun(reportToolLabel(finding.record.tool))]] : []),
			'severity.name': ({ severity }) => oneLine(severity.label),
			'severity.definition': ({ severity }) => oneLine(severityDefinition(severity)),
			'criterion.name': ({ criterion }) => oneLine(criterion.name.startsWith(criterion.code) ? stripChars(criterion.name.slice(criterion.code.length), ' -–—') || criterion.name : criterion.name),
			'criterion.number': ({ criterion }) => oneLine(criterion.code),
			'criterion.level': ({ criterion }) => oneLine(criterionLevel(criterion.code)),
			'criterion.result': ({ criterion }) => {
				const { status, carriedFailure } = criterion.row;
				if (status === 'failing' && carriedFailure) return textLines([OUTCOMES.failing, REPORT_COPY.not_checked_again]);
				return oneLine(status === 'needs-decision'
					? criterionTodo(criterion.row, criterion.code, criterion.name)
					: own(OUTCOMES, str(status)) ? OUTCOMES[status] : '');
			},
			'criterion.reasons': ({ criterion }) => handSetReason(criterion.row) ? textLines([handSetReason(criterion.row)]) : (criterion.row.status === 'untested' ? textLines(asList(criterion.row.untestedReasons).map(cleanWords).filter(Boolean).map(sentence)) : []),
			'principle.name': ({ principle }) => oneLine(principle.name),
		};
		const recordedCheckRuns = qid => {
			const lines = probe(() => checkLines(qid, { markers: false }));
			return lines.includes(COMPLETION) ? [] : checkTextRuns(qid, answerOf(qid), lines);
		};
		const STRUCTURE_MISSING = {
			'project.title': () => detailTodo('project-title', COMPLETION_PARTS.cover, COMPLETION_PARTS.projectTitle),
			'project.address': () => detailTodo('project-url', H.scope, COMPLETION_PARTS.projectUrl),
			'project.summary': () => detailTodo('project-summary', H.scope, COMPLETION_PARTS.projectSummary),
			'tester.names': () => detailTodo('tester-name', COMPLETION_PARTS.cover, COMPLETION_PARTS.testerName),
			'tester.departments': () => detailTodo('tester-department', COMPLETION_PARTS.cover, COMPLETION_PARTS.testerDepartment),
			'audit.issued': () => detailTodo('publication-date', H.documentControl, COMPLETION_PARTS.issueDate),
			'audit.version': () => detailTodo('report-version', H.documentControl, COMPLETION_PARTS.version),
			'audit.browsers': () => detailTodo('browsers', H.methodology, COMPLETION_PARTS.browsers),
			'audit.assistiveTechnology': () => detailTodo('assistiveTech', H.scope, COMPLETION_PARTS.assistiveTech),
			'audit.tools': () => detailTodo('automatedTools', H.automated, COMPLETION_PARTS.automatedTools),
			'summary.text': () => todo('summary', H.executiveSummary, COMPLETION_PARTS.summary, { kind: 'check', id: 's-summary-text' }),
			'browser.version': ({ browser }) => todo(`detail:browserVersion:${strip(browser.name)}`, H.methodology, COMPLETION_PARTS.browserVersion(browserDisplayName(browser.name)), { kind: 'detail', key: 'browserVersions', browser: strip(browser.name) }),
			'browser.customisationResult': () => checkTodo(CUSTOM_QID),
			'page.reason': ({ page }) => todo(`samplePage:${page.id}`, H.sample, COMPLETION_PARTS.reason(cleanWords(page.name) || cleanWords(page.url)), { kind: 'samplePage', id: page.id }),
		};
		// Any value not listed there belongs to a check, a criterion or a
		// date, whichever the scope or its name says.
		function structureMissing(name, scope) {
			if (STRUCTURE_MISSING[name]) return STRUCTURE_MISSING[name](scope);
			if (name.startsWith('criterion.')) return criterionTodo(scope.criterion.row, scope.criterion.code, scope.criterion.name);
			if (name.startsWith('check.')) return checkTodo(scope.check.qid);
			if (name.startsWith('finding.')) return scope.finding.record ? AUTOMATED_PROSE.missingDescription : checkTodo(scope.finding.qid);
			return detailTodo('audit-date', H.documentControl, COMPLETION_PARTS.testingDate);
		}

		// The format gives these blocks their heading, so the label that
		// would repeat it goes and the labels under it move up to its place.
		const withoutLabel = entries => {
			if (!entries.length || !entries[0].label) return entries;
			return entries.slice(1).map(entry => (entry.label && entry.depth > 1 ? Object.assign({}, entry, { depth: entry.depth - 1 }) : entry));
		};
		const checkBlock = qid => {
			const entries = [];
			if (qid === CUSTOM_QID) customisationBlock(entries);
			else entries.push(...checkEntries(qid, answerOf(qid), evidenceText(qid, answerOf(qid)), false));
			return withoutLabel(entries);
		};
		const listOf = lines => lines.map(line => item(line, 0));
		const STRUCTURE_BLOCKS = {
			// Its status reads every other part, so it is filled in last.
			'document-control': () => [{ kind: 'document-control', under: sectionNow }],
			summary: () => {
				const lines = STRUCTURE_VALUES['summary.text']().filter(([run]) => run.text);
				return lines.length ? lines.map(runs => para(runs)) : [markerPara(STRUCTURE_MISSING['summary.text']())];
			},
			scope: () => {
				const summary = STRUCTURE_VALUES['project.summary']().filter(([run]) => run.text);
				return [para(scopeIntroRuns())].concat(summary.map(runs => para(runs)), [para(REPORT_TEXT.conformanceTarget)], scopeEntries());
			},
			methodology: () => [para(browsersSentence)].concat(methodologyEntries()),
			'test-environments': () => {
				if (!assistiveTechNames.length) detailTodo('assistiveTech', H.scope, COMPLETION_PARTS.assistiveTech);
				return [para(REPORT_TEXT.baselineIntro)].concat(listOf(baselineLines || [
					REPORT_TEXT.baselineAssistiveTech(assistiveTech),
					REPORT_TEXT.baselineIos(cleanDevice(pd['ios-device'])),
					REPORT_TEXT.baselineAndroid(cleanDevice(pd['android-device'])),
				]));
			},
			sample: () => (namedPages().length ? sampleEntries() : [markerPara(todo('samplePages', H.sample, COMPLETION_PARTS.samplePages, { kind: 'samplePages' }))]),
			'conformance-table': () => {
				const rows = conformanceRows();
				if (!rows.length) return [markerPara(todo('conformance', H.conformance, COMPLETION_PARTS.conformance, null))];
				return [para(REPORT_TEXT.conformanceIntro)].concat(listOf(REPORT_TEXT.conformanceLegend), [{
					kind: 'table',
					caption: REPORT_TEXT.conformanceCaption,
					header: REPORT_TEXT.conformanceColumns.slice(),
					rows: rows.map(([name, lines]) => [[{ text: name }], { paragraphs: lines.map(line => [{ text: line }]) }]),
				}]);
			},
			'automated-testing': () => automated(),
			'area-checks': scope => {
				const { area } = scope;
				const narrowed = Object.keys(scope).some(over => over !== 'area' && CHECK_IN[over]);
				const inScope = narrowed ? checksIn(scope) : area.questionIds;
				const logged = findingsIn(scope).filter(found => found.record && found.method === 'manual')
					.map(found => ({ about: found.about, entries: loggedEntries(found.record) }));
				const groups = noteGroups(inScope).map(group => ({ about: group.qid, entries: group.entries }));
				const marker = groups.length || (narrowed && (!inScope.length || logged.length)) ? [] : areaMarker(area.questionIds, area);
				return marker.concat(...groups.concat(logged).map(group => group.entries.map(entry => Object.assign({}, entry, { about: group.about }))));
			},
			'check-result': ({ check }) => checkBlock(check.qid),
			'finding-details': ({ finding }) => {
				if (!finding.record) return checkBlock(finding.qid);
				const fields = findingFields(finding.record);
				const recommendation = cleanWords(finding.record.recommendation);
				const entries = [para(fields.scope)];
				entries.push(...findingCriterionParas(finding.record));
				if (utils.mixedFindingSources(finding.record)) entries.push(para(REPORT_COPY.mixed_finding_source));
				entries.push(para(fields.description));
				if (fields.severity) entries.push(para(fields.severity));
				if (recommendation) entries.push(para(sentence(format(REPORT_COPY.finding_recommendation, { recommendation }))));
				findingScreenshots(entries, finding.record);
				return entries;
			},
			'browser-customisation': () => checkBlock(CUSTOM_QID),
			'severity-scale': () => (printsSeverityScale ? [para(REPORT_TEXT.severityIntro)].concat(listOf(REPORT_TEXT.severityDefinitions)) : []),
			limitations: () => {
				const limits = limitations();
				if (!limits) return [];
				return [para(limits.intro)].concat(...limits.groups.map(group => [{ kind: 'heading', level: 3, runs: [{ text: group.heading }] }].concat(listOf(group.items))));
			},
			'method-record': () => {
				const record = methodRecord();
				return record ? methodEntries(record.outcomes) : [];
			},
			'retest-changes': () => {
				const changes = retestChanges();
				return changes ? retestEntries(changes).slice(1) : [];
			},
			'follow-up': () => followUpLines().map(line => (line === COMPLETION ? Object.assign(item(line, 0), { incomplete: true }) : item(line, 0))),
			'review-appendix': () => {
				const appendix = reviewAppendix();
				return appendix ? [para(appendix.intro)].concat(listOf(appendix.items)) : [];
			},
			'alternative-formats': () => [para([{ text: REPORT_TEXT.altFormat }].concat(altFormatRuns))],
		};
		const STRUCTURE_IMAGES = {
			'customisation-before': target => {
				if (answerState(CUSTOM_QID, answerOf(CUSTOM_QID)) !== 'not-retested') customisationBeforeImage(target, answerOf(CUSTOM_QID));
			},
			'browser-customisation': (target, { browser }) => { if (browser.result) browserResultImages(target, browser.result); },
			'check-evidence': (target, { check }) => { if (checklistImageEnabled(check.qid, answerOf(check.qid))) checkImage(target, check.qid, answerOf(check.qid)); },
			'finding-screenshots': (target, { finding }) => {
				if (finding.record) findingScreenshots(target, finding.record, false);
				else STRUCTURE_IMAGES['check-evidence'](target, { check: finding });
			},
		};
		// What a part is about: the check or the automated finding it reports,
		// or ABOUT_AUTOMATED for the block that prints all of those. The
		// customisation check has parts of its own, so a section made only of
		// those is about it, with no repeat over checks.
		const PART_ABOUT = {
			'browser.customisationResult': CUSTOM_QID,
			'browser-customisation': CUSTOM_QID,
			'customisation-before': CUSTOM_QID,
			'automated-testing': ABOUT_AUTOMATED,
		};
		const structureAbout = (names, { check, finding }) => {
			if (finding) return finding.about;
			if (check) return check.qid;
			// Values and the browser repeat give a part no subject of their
			// own; any other block, image or repeat does.
			const subjects = new Set(names.filter(name => own(PART_ABOUT, name) || !(name.includes('.') || name === 'browser'))
				.map(name => (own(PART_ABOUT, name) ? PART_ABOUT[name] : '')));
			return subjects.size === 1 ? Array.from(subjects)[0] : '';
		};
		/* The findings a line or block tells the reader about. A screenshot or a
		   page list alone doesn't say what is wrong, and a check's name says it
		   failed only where every check listed has. */
		const structureReports = (names, { check, finding }) => {
			const says = (...telling) => names.some(name => telling.includes(name));
			const out = [];
			if (says('automated-testing')) out.push(ABOUT_AUTOMATED);
			if (says('browser-customisation', 'browser.customisationResult')) out.push(CUSTOM_QID);
			if (check && (says('check-result', 'check.result', 'check.text', 'check.recommendation') || (check.onlyFailing && says('check.name')))) out.push(check.qid);
			if (finding && says('finding-details', 'finding.name', 'finding.description', 'finding.recommendation')) out.push(finding.about);
			return out;
		};
		// A screenshot that can't be read goes with its caption; the readiness
		// check lists it.
		function structureImage(name, scope, caption) {
			const shots = [];
			STRUCTURE_IMAGES[name](shots, scope);
			return [].concat(...shots.filter(shot => embedImages || isImageDataUrl(shot.src))
				.map(shot => (caption ? [para(caption(), { bold: true, figureCaption: true }), shot] : [shot])));
		}

		function inSection(heading, run) {
			const outer = sectionNow;
			sectionNow = heading;
			if (!sectionsSeen.includes(heading)) sectionsSeen.push(heading);
			try { return run(); } finally { sectionNow = outer; }
		}
		// run() for its answer only: no part to complete it lists and no
		// screenshot it counts is kept.
		function probe(run) {
			const listed = Array.from(todoItems, ([id, entry]) => [id, Object.assign({}, entry)]);
			const counted = Object.assign({}, images, { outcomes: images.outcomes.slice() });
			try { return run(); } finally {
				todoItems.clear();
				listed.forEach(([id, entry]) => todoItems.set(id, entry));
				Object.assign(images, counted);
			}
		}
		const structureEntries = memo(() => {
			// What the audit goes without is listed where the structure prints
			// it, not where the composer first met it.
			todoItems.clear();
			const filled = reportStructure.interpret(structure, {
				value: (name, scope) => STRUCTURE_VALUES[name](scope),
				missing: structureMissing,
				hidden: name => ({
					'audit.month': !testing.required, 'audit.testingDate': !testing.required, 'audit.issued': !issued.required,
					'browser.version': presentation.browserVersions === 'none',
					'check.criteria': presentation.showCheckCriterion === false,
					'finding.criteria': presentation.showFindingCriterion === false,
				})[name] === true,
				gap: (line, sentence) => todo(`gap:${sectionNow}:${line}`, '', sentence),
				collection: (over, scope, where) => COLLECTIONS[over](scope, where),
				block: (name, scope) => STRUCTURE_BLOCKS[name](scope),
				image: structureImage,
				within: inSection,
				probe,
				about: structureAbout,
				reports: structureReports,
			}, { trace: resolved.trace });
			requiredDetails();
			const placed = (entries, part) => (part ? entries.map(entry => Object.assign({}, entry, { part })) : entries);
			return [].concat(...filled.map(entry => (entry.kind === 'document-control' ? placed(inSection(entry.under, documentControlEntries), entry.part) : [entry])));
		});

		return {
			kit,
			kitRecord,
			layout,
			structure,
			structureEntries,
			allFindings,
			options: resolved,
			printsSeverity,
			printsSeverityScale,
			dates,
			images,
			fieldRuns,
			title: titleText,
			url,
			targetType,
			testerNames,
			testerDepartments,
			contactLine,
			contactLineRuns,
			altFormatRuns,
			browsersSentence,
			assistiveTech,
			baselineLines,
			iosDevice: cleanDevice(pd['ios-device']),
			androidDevice: cleanDevice(pd['android-device']),
			summaryText,
			scopeIntroRuns,
			areas,
			unmappedPackQids,
			criteriaForCheck,
			criterionName,
			checkTitle,
			answerState: qid => answerState(qid, answerOf(qid)),
			answerOf,
			coverageRows: () => asList(coverageRows()).filter(isObject),
			noteGroups,
			loggedFindings,
			unplacedFindings,
			notes,
			checkLines,
			findingFields,
			automated,
			conformanceRows,
			methodRecord,
			limitations,
			failingIssues,
			retestComparison,
			retestChanges,
			followUpLines,
			followUpOff,
			reviewAppendix,
			fillsTemplate,
			requiredDetails,
			documentControlEntries,
			scopeEntries,
			methodologyEntries,
			sampleEntries,
			incomplete,
			conformanceMissing: () => todo('conformance', H.conformance, COMPLETION_PARTS.conformance, null),
			samplePagesMissing: () => todo('samplePages', H.sample, COMPLETION_PARTS.samplePages, { kind: 'samplePages' }),
		};
	}

	/* The failing issues a retest records from last year's audit, when it
	   starts: each failing check with the label that year's report printed
	   over it, and each logged finding. options as for createComposer. */
	function retestIssueSnapshot(data, options) {
		return createComposer(data, Object.assign({}, options, { images: 'sources' })).failingIssues();
	}

	/* Last year's issues against this year's, for an audit whose retest
	   layer carries baseIssues, else null. An export carries the result as
	   retestIssueComparison, which every report prints from.
	   options as for createComposer, and options.statementComparison, the
	   statement's own retest comparison, for the criteria set by hand. */
	function retestIssueComparison(data, options) {
		const comparison = createComposer(data, Object.assign({}, options, { images: 'sources' })).retestComparison();
		if (comparison) addDecisions(comparison, asObject(data), asObject(asObject(options).statementComparison));
		return comparison;
	}

	/* A criterion result set by hand is an issue of its own, in the state the
	   statement gives its criterion, so the two documents say the same. One
	   the statement's comparison leaves out did not change. A failure
	   carried over is not retested, even when a new finding fails its
	   criterion again. A pass carried over is no issue. */
	function addDecisions(comparison, audit, statementComparison) {
		const codes = new Set([...asList(audit.retest.baseIssues.decisions).map(strip), ...Object.keys(asObject(audit.criterionResults))]);
		[['fixed', 'fixed'], ['stillFailing', 'stillFailing'], ['newlyFailing', 'newIssues'], ['notRetested', 'notRetested']].forEach(([from, to]) => {
			asList(statementComparison[from]).filter(entry => codes.has(entry.criterion)).forEach(entry => {
				const issue = { kind: 'criterion', id: entry.criterion, title: entry.name, pageIds: [] };
				if (utils.criterionResultPending(audit, entry.criterion)) return;
				const carried = utils.criterionResultCarried(audit, entry.criterion);
				const group = carried ? 'notRetested' : to;
				if (group === 'notRetested') issue.state = carried ? 'carried' : 'unanswered';
				comparison[group].push(issue);
				comparison.counts[group] += 1;
			});
		});
	}

	// The retest comparison's section as composer entries: a level 2
	// heading, its introduction, then each group under a level 3 heading.
	function retestEntries(changes) {
		const entries = [{ kind: 'heading', level: 2, runs: [{ text: changes.heading }] }, para(changes.intro)];
		if (changes.none) entries.push(para(changes.none));
		changes.groups.forEach(group => {
			entries.push({ kind: 'heading', level: 3, runs: [{ text: group.heading }] });
			if (group.intro) entries.push(para(group.intro));
			group.items.forEach(line => entries.push(item(line, 0)));
		});
		return entries;
	}

	// The method record's neutral blocks as composer entries.
	function outcomeCell([outcome, ...reasons]) {
		const fail = outcome === 'Fail' || outcome === method.TEXT.outcomeLabels['not-met'];
		const underline = outcome === REPORT_COPY.not_tested_outcome;
		return {
			outcome: fail ? 'fail' : 'other',
			paragraphs: [[{ text: outcome, bold: fail || underline || outcome === COMPLETION, underline }], ...reasons.map(text => [{ text }])],
		};
	}

	// The criteria in number order, then what each outcome means.
	function readingCriteria(rows) {
		return [
			{
				kind: 'table',
				role: 'criteria',
				header: [REPORT_COPY.reading_criteria_number, ...REPORT_TEXT.conformanceColumns],
				widths: [13, 47, 40],
				caption: REPORT_TEXT.conformanceCaption,
				description: REPORT_TEXT.conformanceIntro,
				rows: sortedBy(rows, row => criterionSortNumbers(row[2])).map(([name, lines, code]) => [
					[{ text: code, bold: true }],
					[{ text: name.startsWith(code + ' ') ? name.slice(code.length + 1) : (name === code ? '' : name) }],
					outcomeCell(lines),
				]),
			},
			para(REPORT_COPY.reading_outcome_key, { role: 'TableCaption' }),
			...REPORT_TEXT.conformanceLegend.map(line => item(line, 0)),
		];
	}

	const followUpBlocks = lines => (typeof lines[0] === 'string' ? [{ type: 'list', items: lines.slice() }] : pageBlocks(lines));

	function methodEntries(blocks, reading) {
		const runsOf = parts => asList(parts).map(part => (part.href ? { text: part.text, href: part.href } : { text: part.text }));
		const listEntries = (items, level, out) => {
			asList(items).forEach(entry => {
				out.push(item(runsOf(entry.parts), level));
				listEntries(entry.items, level + 1, out);
			});
			return out;
		};
		const out = [];
		asList(blocks).forEach((block, index) => {
			if (block.type === 'heading') out.push({ kind: 'heading', level: block.level, runs: [{ text: block.text }] });
			else if (block.type === 'paragraph') out.push(para(block.text,
				reading && blocks[index + 1]?.type === 'table' ? { role: 'TableCaption' } : null));
			else if (block.type === 'list') listEntries(block.items, 0, out);
			else if (block.type === 'table') {
				out.push({
					kind: 'table',
					header: block.columns.slice(),
					caption: block.caption,
					...(reading ? {
						description: block.description || method.TEXT.requirementsIntro,
						widths: block.widths || [56, 44],
					} : {}),
					rows: block.rows.map(row => row.map((cell, index) => (index === 0
						? [{ text: cell }]
						: reading && index === 1 ? outcomeCell(cell) : { paragraphs: asList(cell).map(line => [{ text: line }]) }))),
				});
			}
		});
		return out;
	}

	/* The report's one model for one audit: every option resolved once
	   (reportOptions) and the content each surface reads. The Word report
	   (compose) places it on its template, the HTML report lays out page(),
	   and the Workbench's previews, readiness count and issue list, and the
	   conformance report, read the same parts, so none of them can print
	   what the Word report does not. A surface that shows less than the
	   report, such as a preview without its markers, filters what the model
	   returns rather than composing its own.

	   options as for reportOptions, and options.skeleton, the paragraphs of
	   the template the Word report is written on (FettleDocxWriter.readSkeleton),
	   when the caller has them.

	   Returns {
	     kit, kitRecord, layout, requestedKit, kitFound,
	     options          the resolved options;
	     dates, composer  the one composer over those options;
	     areas            the format's report areas, in its order,
	                      { id, label, anchor, questionIds, heading,
	                      headingPath }, where heading is what the Word
	                      report prints over the area and headingPath the
	                      headings above it down to that one, outermost
	                      first; without a skeleton, or for an area the
	                      template does not place, both are its label, or
	                      the layout's name for a section it names;
	     placements       where each area sits on the skeleton
	                      (placeAreas), empty without one;
	     areaFor(qid)     the area a check prints under, or null;
	     areaEntries(id)  an area's entries as the report prints them, its
	                      marker where nothing in it is answered;
	     checkGroups(qids)  the checks of qids the report prints, each with
	                      its entries;
	     checkLines(qid, options)  one check's text as lines;
	     automated()      the automated section's entries;
	     places(ids)      for a format with a structure, what the report
	                      prints about the checks named, or about automated
	                      testing for ABOUT_AUTOMATED, as
	                      [{ path, heading, entries }]; null for any other;
	     loggedFindings(id)  one area's logged findings, each { qid, entries },
	                      which the area prints after its checks;
	     unprinted()      the failing checks and findings that a format with
	                      a structure never tells, each { qid, record },
	                      where record is the finding, or null for a check;
	                      empty for any other format, whose sections print
	                      them all;
	     coverageRows()   the criterion rows the conformance summary prints;
	     modulePrints(qid, key)  whether a check's optional module prints;
	     page()           the HTML report's page model;
	     incomplete()     the parts still to complete in that page
	   }
	   An entry the report prints as a [to be completed] marker carries
	   incomplete: true. */
	function buildReportModel(data, options) {
		const audit = asObject(data);
		const resolved = reportOptions(audit, options);
		const kitRecord = resolved.kit || SHIPPED_KIT;
		const readingCopy = options?.readingCopy === true && usesReadingCopy(resolved, options);
		const composer = createComposer(audit, { kit: kitRecord, dates: resolved.dates, methodRecord: resolved.methodRecord, images: resolved.images, trace: resolved.trace, readingCopy });
		const skeleton = options && Array.isArray(options.skeleton) ? options.skeleton : [];
		const placed = placeAreas(skeleton, kitRecord, composer.areas);
		const labelAt = new Map(placed.filter(p => p.printsLabel).map(p => [p.index, p.area.label]));
		const headingAt = index => (labelAt.has(index)
			? labelAt.get(index)
			: strip(fillFields(str(skeleton[index].text), composer.fieldRuns).map(run => run.text).join('')));
		// A section named by the layout keeps that name in the template,
		// whatever a supplied format calls the area.
		const unplacedHeading = area => {
			const spec = kitRecord.layout.anchors[area.anchor.kind];
			const step = spec && spec.headings.length === 1 ? spec.headings[0] : null;
			return step && step.names ? stepText(step, anchorValues(spec, area.anchor)[0]) : area.label;
		};
		const areas = composer.areas.map(area => {
			const at = placed.find(p => p.area === area);
			const headingPath = at ? at.path.map(headingAt) : [unplacedHeading(area)];
			return Object.assign({}, area, { heading: headingPath[headingPath.length - 1], headingPath });
		});
		const placements = placed.map(p => Object.assign({}, p, { area: areas[composer.areas.indexOf(p.area)] }));
		const areaById = id => areas.find(area => area.id === id) || null;
		let page = null;
		const model = {
			kit: kitRecord.id,
			kitRecord,
			layout: kitRecord.layout,
			requestedKit: resolved.requestedKit,
			kitFound: !!resolved.kit,
			options: resolved,
			dates: resolved.dates,
			composer,
			areas,
			placements,
			areaFor: qid => areas.find(area => area.questionIds.includes(qid)) || null,
			areaEntries: id => {
				const area = areaById(id);
				return area ? composer.notes(area.questionIds, area.id) : [];
			},
			checkGroups: qids => composer.noteGroups(qids),
			loggedFindings: id => composer.loggedFindings().filter(entry => entry.area && entry.area.id === id).map(entry => ({ qid: '', entries: entry.entries() })),
			checkLines: (qid, lineOptions) => composer.checkLines(qid, lineOptions),
			automated: () => composer.automated(),
			places: ids => {
				if (!composer.structure) return null;
				const automated = ids.includes(ABOUT_AUTOMATED) ? composer.allFindings().filter(found => found.method === 'automated').map(found => found.about) : [];
				return reportStructure.placesFor(composer.structureEntries(), ids.concat(automated));
			},
			unprinted: () => {
				if (!composer.structure) return [];
				const printed = reportStructure.reportedIn(composer.structureEntries());
				return composer.allFindings()
					.filter(found => !printed.has(found.about) && !(found.method === 'automated' && printed.has(ABOUT_AUTOMATED)))
					.map(({ qid, record }) => ({ qid, record }));
			},
			coverageRows: () => composer.coverageRows(),
			modulePrints: (qid, key) => modulePrints(composer.answerOf(qid), key, composer.answerState(qid)),
			page: () => page || (page = pageModel(audit, composer, areas, options, readingCopy)),
			incomplete: () => model.page().incomplete,
		};
		return model;
	}

	const SEVERITY_ORDER = (SEVERITY ? SEVERITY.levels : []).map(level => level.id);
	const PRINCIPLE_NAMES = Object.freeze({
		1: '1. Perceivable',
		2: '2. Operable',
		3: '3. Understandable',
		4: '4. Robust',
	});

	function findingSeverityId(record) {
		const id = strip(isObject(record) ? record.severity : '').toLowerCase();
		return own(SEVERITY_LABELS, id) ? id : '';
	}

	function moreSevere(a, b) {
		if (!a) return b || '';
		if (!b) return a;
		const ia = SEVERITY_ORDER.indexOf(a);
		const ib = SEVERITY_ORDER.indexOf(b);
		if (ia < 0) return b;
		if (ib < 0) return a;
		return ia <= ib ? a : b;
	}

	function criterionCodesIn(values) {
		const codes = [];
		asList(values).forEach(value => {
			const matches = str(value).match(/\b\d+\.\d+\.\d+\b/g) || [];
			matches.forEach(code => { if (!codes.includes(code)) codes.push(code); });
		});
		return codes;
	}

	function criterionSortNumbers(label) {
		const nums = (str(label).match(/\d+/g) || []).slice(0, 3).map(Number);
		return nums.length ? nums : [999];
	}

	function groupedDetailedFindings(audit, composer, mappedDetailedAreas, grouping) {
		const allQids = [].concat(...mappedDetailedAreas.map(area => area.questionIds));
		const groups = composer.noteGroups(allQids);
		const severityByQid = new Map();
		const severityByCriterion = new Map();
		if (grouping === 'severity') {
			asList(asObject(audit).findings).filter(isObject).forEach(finding => {
				const sev = findingSeverityId(finding);
				if (!sev) return;
				const qid = strip(finding.questionId);
				if (qid) severityByQid.set(qid, moreSevere(severityByQid.get(qid), sev));
				const texts = [finding.wcag, finding.wcagText].concat(
					asList(finding.wcagCriteria).map(entry => (isObject(entry) ? `${str(entry.wcag)} ${str(entry.wcagText || entry.text)}` : '')),
				);
				criterionCodesIn(texts).forEach(code => {
					severityByCriterion.set(code, moreSevere(severityByCriterion.get(code), sev));
				});
			});
		}
		const buckets = new Map();
		const addToBucket = (label, group) => {
			if (!buckets.has(label)) buckets.set(label, []);
			buckets.get(label).push(group);
		};
		const bucketOf = (criteria, severity) => {
			if (grouping === 'severity') return severity ? SEVERITY_LABELS[severity] : 'Unrated';
			if (grouping === 'wcag-criterion') return criteria.length ? criteria.join(', ') : 'Other checks';
			return PRINCIPLE_NAMES[criteria.length ? Number(String(criteria[0]).split('.')[0]) : 0] || 'Other checks';
		};
		groups.forEach(group => {
			const criteria = asList(composer.criteriaForCheck(group.qid));
			let sev = '';
			if (grouping === 'severity') {
				const ans = composer.answerOf(group.qid);
				sev = moreSevere(findingSeverityId(ans), severityByQid.get(group.qid) || '');
				if (composer.answerState(group.qid) === 'fail') {
					const snap = asObject(asObject(asObject(audit).criteriaSnapshot)[group.qid]);
					const checkCriteria = criteria.concat(asList(snap.criteria), [snap.wcag]);
					criterionCodesIn(checkCriteria).forEach(code => {
						sev = moreSevere(sev, severityByCriterion.get(code) || '');
					});
				}
			}
			addToBucket(bucketOf(criteria, sev), group);
		});
		composer.loggedFindings().forEach(entry => {
			addToBucket(bucketOf(entry.codes.map(code => composer.criterionName(code)), findingSeverityId(entry.record)), { entries: entry.entries() });
		});
		const orderedKeys = grouping === 'wcag-principle'
			? ['1. Perceivable', '2. Operable', '3. Understandable', '4. Robust', 'Other checks'].filter(k => buckets.has(k))
			: grouping === 'severity'
				? SEVERITY_ORDER.map(id => SEVERITY_LABELS[id]).concat(['Unrated']).filter(k => buckets.has(k))
				: sortedBy(Array.from(buckets.keys()), key => (key === 'Other checks' ? [[999], key] : [criterionSortNumbers(key), key]));
		return orderedKeys.map(heading => ({
			heading,
			entries: [].concat(...buckets.get(heading).map(g => g.entries)),
		}));
	}

	/* Compose the report for one audit export.

	   options.skeleton     the tracked template's paragraphs, from
	                        FettleDocxWriter.readSkeleton (required);
	   options.fieldNames   the field names the tracked template holds;
	   options.templateName how the manifest names the tracked template;
	   options.generationDate  YYYY-MM-DD to pin the generation date;
	   options.now          the clock, for the unpinned default;
	   options.reportKit    a format id that overrides the audit's own;
	   options.kit          a whole format, as validateReportKitDocument
	                        returns one (a format read from an overlay); the
	                        skeleton and field names are then its template's;
	   options.includeCover false to leave out the cover block, for an
	                        organisation template that carries its own;
	   options.organisation true for an organisation's template: the
	                        template's own text then stands as it is, with
	                        no method record and no guidance filled;
	   options.methodRecord false for the same;
	   options.images       'sources' for a composition that is only read,
	                        never written: screenshots stay undecoded.
	   The options resolve through reportOptions and the content comes from
	   buildReportModel, as every other surface's does.

	   Returns { model, dates, templateValidation, readiness, images,
	   metadata, fileStem, kit, incomplete }, where model is what the Word
	   writer takes and incomplete lists the parts still to complete
	   (createComposer's incomplete()). */
	function compose(data, options) {
		const opts = options || {};
		const audit = asObject(data);
		const resolved = reportOptions(audit, opts);
		if (!resolved.kit) {
			const error = new Error(`${format(REPORT_COPY.unknown_report_kit, { name: resolved.requestedKit })} ${format(REPORT_COPY.report_kit_choices, { choices: Object.keys(content.kits).join(', ') })}`);
			error.code = 'unknown-report-kit';
			throw error;
		}
		const kitRecord = resolved.kit;
		const layout = kitRecord.layout;
		const reading = usesReadingCopy(resolved, opts);
		if (!Array.isArray(opts.skeleton) || !opts.skeleton.length) throw new Error('The report template skeleton is missing.');

		const pd = asObject(audit.projectDetails);
		const dates = resolved.dates;
		const templateValidation = validateSkeleton(opts.skeleton, opts.fieldNames || layout.templateFields, opts.templateName, kitRecord);
		if (templateValidation.status === 'failed') {
			const error = new Error(REPORT_COPY.template_validation_failed);
			error.code = 'template-validation-failed';
			error.validation = templateValidation;
			error.readiness = readiness.evaluate(auditReadinessSignals(audit, templateValidation));
			throw error;
		}

		const report = buildReportModel(audit, Object.assign({}, opts, { kit: kitRecord, dates, readingCopy: reading }));
		const composer = report.composer;
		const fieldRuns = composer.fieldRuns;

		// -- the flat block stream, built against the skeleton --
		// Each skeleton paragraph keeps a list of entries to place before it;
		// entries after the last paragraph go to `tail`. List items are flat
		// entries with a level here and nest into list blocks at the end.
		const skeleton = opts.skeleton.map((p, index) => ({
			index,
			style: styleKey(p),
			text: str(p.text),
			list: !!p.list,
			ilvl: Number(p.ilvl) || 0,
			before: [],
			removed: false,
			replacement: null,
		}));
		if (kitRecord.structure) {
			const bodyStart = skeleton.findIndex(p => p.style === 'heading 2');
			// An organisation's template carries its own cover, so the cover
			// block would print the title and the testers a second time.
			const ownCover = opts.includeCover === false || opts.organisation === true;
			const cover = ownCover ? [] : skeleton.slice(0, Math.max(0, bodyStart));
			return finish([].concat(...cover.map(p => skeletonEntries(p, composer)), composer.structureEntries()), kitRecord.structure.language);
		}
		const tail = [];
		const nextHeadingAfter = index => skeleton.slice(index + 1).find(isHeading) || null;
		const H = REPORT_TEXT.headings;
		const summaryHeading = skeleton.find(p => p.style === 'heading 2' && strip(p.text) === H.executiveSummary);
		const controlHeading = skeleton.find(p => p.style === 'heading 2' && strip(p.text) === H.documentControl);

		// -- v3 modular section controls (Workbench v3 kits only) --
		const v3Sections = kitRecord.sections || null;
		const v3SectionOn = (key, fallback = true) => (v3Sections && v3Sections.include && typeof v3Sections.include[key] === 'boolean' ? v3Sections.include[key] : fallback);
		const v3HeadingOf = (key, fallback) => (v3Sections && v3Sections.headings && v3Sections.headings[key] ? v3Sections.headings[key] : fallback);
		const v3Grouping = (v3Sections && v3Sections.grouping) || 'areas';
		const stripH2Section = headingText => {
			const start = skeleton.find(p => p.style === 'heading 2' && strip(p.text) === headingText);
			if (!start) return;
			const next = skeleton.find(p => p.index > start.index && p.style === 'heading 2');
			const end = next ? next.index : skeleton.length;
			start.removed = true;
			start.replacement = null;
			for (let i = start.index + 1; i < end; i++) {
				skeleton[i].removed = true;
				skeleton[i].before = [];
				skeleton[i].replacement = null;
			}
		};

		// A check's label is a heading one level below the heading its area
		// sits under, as in the HTML report. Under a section anchor the label
		// sits a level higher than a test area's, whose heading style is
		// italic, so its runs carry the italic themselves to read the same.
		const labelsAsHeadings = (entries, level, italic) => entries.map(entry => (entry.kind === 'paragraph' && entry.label
			? { kind: 'heading', level: Math.min(6, level + (entry.depth || 1)), runs: italic ? entry.runs.map(run => Object.assign({}, run, { italic: true })) : entry.runs }
			: entry));

		// Manual answers, under the heading each of the format's anchors
		// names, before the heading that follows it. The model placed the
		// areas on this skeleton and settled each heading's words, which the
		// previews print too.
		const activePlacements = report.placements.filter(placed => (placed.kind === 'section'
			? v3SectionOn('statementInputs')
			: (v3SectionOn('detailedFindings') && v3Grouping === 'areas')));
		const anchors = activePlacements.map(placed => {
			const p = skeleton[placed.index];
			if (placed.printsLabel) p.replacement = [{ kind: 'heading', level: headingLevel(p), runs: [{ text: placed.area.heading }] }];
			if (reading && placed.kind !== 'section') {
				const end = nextHeadingAfter(placed.index)?.index ?? skeleton.length;
				skeleton.slice(placed.index + 1, end).filter(line => line.list).forEach(line => { line.removed = true; });
			}
			return [nextHeadingAfter(placed.index), placed.area, placed.level, placed.kind];
		});
		anchors.forEach(([boundary, area, level, kind]) => { if (boundary) boundary.before.push(...labelsAsHeadings(report.areaEntries(area.id), level, kind === 'section')); });

		// A logged finding no test area can take ends the detailed findings.
		const lastArea = activePlacements.filter(placed => placed.kind !== 'section').pop();
		if (lastArea) {
			const boundary = nextHeadingAfter(lastArea.index);
			(boundary ? boundary.before : tail).push(...labelsAsHeadings(composer.unplacedFindings(3), 3, false));
		}

		if (v3SectionOn('detailedFindings') && v3Grouping !== 'areas') {
			const detailedStart = skeleton.find(p => p.style === 'heading 2' && strip(p.text) === layout.manualHeading);
			if (detailedStart) {
				const detailedEnd = skeleton.find(p => p.index > detailedStart.index && p.style === 'heading 2') || null;
				const detailedEndIdx = detailedEnd ? detailedEnd.index : skeleton.length;
				const firstSub = skeleton.slice(detailedStart.index + 1, detailedEndIdx).find(p => headingLevel(p) >= 3);
				const clearFrom = firstSub ? firstSub.index : detailedStart.index + 1;
				for (let i = clearFrom; i < detailedEndIdx; i++) {
					skeleton[i].removed = true;
					skeleton[i].before = [];
					skeleton[i].replacement = null;
				}
				const mappedDetailedAreas = report.areas.filter(area => area.anchor && area.anchor.kind !== 'section');
				const grouped = groupedDetailedFindings(audit, composer, mappedDetailedAreas, v3Grouping);
				const target = detailedEnd ? detailedEnd.before : tail;
				if (!grouped.length) {
					target.push(markerPara(REPORT_COPY.area_not_answered));
				} else {
					grouped.forEach(group => {
						target.push({ kind: 'heading', level: 3, runs: [{ text: group.heading }] });
						target.push(...labelsAsHeadings(group.entries, 3, false));
					});
				}
			}
		}

		// -- automated findings --
		const automatedHeading = (() => {
			const bound = layout.markerBounds.find(([marker]) => marker === '[[AUTOMATED]]');
			const heading = bound ? bound[1] : null;
			let auto = null;
			let manual = null;
			for (const p of skeleton) {
				if (heading && p.style === 'heading 2' && strip(p.text) === heading) { auto = p; continue; }
				if (auto && p.style === 'heading 2' && strip(p.text) === layout.manualHeading) { manual = p; break; }
			}
			return { auto, manual };
		})();
		if (v3SectionOn('automated')) {
			if (automatedHeading.auto && automatedHeading.manual) {
				skeleton.slice(automatedHeading.auto.index + 1, automatedHeading.manual.index).forEach(p => { p.removed = true; });
				automatedHeading.manual.before.push(...composer.automated());
			} else {
				const marker = skeleton.find(p => strip(p.text) === '[[AUTOMATED]]');
				if (marker) marker.replacement = composer.automated();
			}
		} else {
			const marker = skeleton.find(p => strip(p.text) === '[[AUTOMATED]]');
			if (marker) {
				marker.removed = true;
				marker.replacement = null;
			}
		}

		// -- conformance summary --
		const conformanceMarker = skeleton.find(p => strip(p.text) === '[[CONFORMANCE]]');
		if (conformanceMarker) {
			if (v3SectionOn('conformance')) {
				const rows = composer.conformanceRows(reading);
				if (rows.length) {
					conformanceMarker.replacement = reading ? readingCriteria(rows) : [{
						kind: 'table',
						caption: REPORT_TEXT.conformanceCaption,
						header: REPORT_TEXT.conformanceColumns.slice(),
						rows: rows.map(([name, lines]) => [[{ text: name }], { paragraphs: lines.map(line => [{ text: line }]) }]),
					}];
				} else {
					conformanceMarker.replacement = [para(composer.conformanceMissing(), { style: conformanceMarker.style })];
				}
			} else {
				conformanceMarker.removed = true;
				conformanceMarker.replacement = null;
			}
		}
		if (reading) skeleton.filter(p => p.index < (conformanceMarker?.index ?? 0) && REPORT_TEXT.conformanceLegend.includes(p.text)).forEach(p => { p.removed = true; });

		// -- the template's guidance, filled from the audit --
		// Each group of guidance paragraphs (TEMPLATE_GUIDANCE) is found by
		// its text; the entries go in place of its first paragraph and the
		// rest of the group goes. A template without the group takes the
		// entries at the end of the named section instead.
		const sectionEnd = heading => {
			const at = skeleton.find(p => p.style === 'heading 2' && strip(p.text) === heading);
			if (!at) return null;
			return skeleton.find(p => p.index > at.index && p.style === 'heading 2') || null;
		};
		const fillGroup = (group, entries, heading) => {
			const texts = new Set(TEMPLATE_GUIDANCE[group]);
			const found = skeleton.filter(p => texts.has(strip(p.text)));
			if (found.length) {
				found.slice(1).forEach(p => { p.removed = true; });
				found[0].replacement = entries;
				return;
			}
			if (!heading || !entries.length) return;
			const boundary = sectionEnd(heading);
			(boundary ? boundary.before : tail).push(...entries);
		};
		composer.requiredDetails();
		if (composer.fillsTemplate) {
			if (v3SectionOn('executiveSummary')) fillGroup('executiveSummary', []);
			if (v3SectionOn('scope')) {
				fillGroup('scope', composer.scopeEntries(), H.scope);
				const baseline = skeleton.find(p => strip(p.text).startsWith(REPORT_TEXT.baselineIntro) && strip(p.text) !== REPORT_TEXT.baselineIntro);
				if (baseline) baseline.replacement = [para(REPORT_TEXT.baselineIntro)];
			}
		}
		// An environment listed as entries prints its lines where the
		// template names the assistive technology, in that line's list, and
		// the template's iOS and Android lines go.
		if (v3SectionOn('scope') && composer.baselineLines) {
			const atLine = skeleton.find(p => p.text.includes('{{ assistive_tech }}'));
			if (atLine) {
				atLine.replacement = composer.baselineLines.map(line => (atLine.list ? item(line, atLine.ilvl) : para(line)));
				skeleton.filter(p => p.text.includes('{{ ios_device }}') || p.text.includes('{{ android_device }}')).forEach(p => { p.removed = true; });
			}
		}
		if (composer.fillsTemplate) {
			if (v3SectionOn('methodology')) fillGroup('methodology', composer.methodologyEntries(), H.methodology);
			if (v3SectionOn('sample')) fillGroup('sample', composer.sampleEntries(), H.sample);
			if (v3SectionOn('statementInputs')) fillGroup('statementInputs', []);
			fillGroup('appendices', []);
		}

		// -- WCAG-EM method record --
		// The conformance requirements and the process and random-sample
		// outcomes, after the conformance summary.
		const record = v3SectionOn('conformance') ? composer.methodRecord(reading) : null;
		if (record) {
			const afterConformance = conformanceMarker
				? skeleton.find(p => p.index > conformanceMarker.index && p.style === 'heading 2')
				: null;
			if (afterConformance) afterConformance.before.push(...methodEntries(record.outcomes, reading));
			else if (conformanceMarker) tail.push(...methodEntries(record.outcomes, reading));
		}

		// -- testing limitations --
		const limits = composer.limitations(reading);
		if (limits) {
			const closing = ['Severity definitions', 'Summary', 'Areas to follow up'];
			const boundary = skeleton.find(p => p.style === 'heading 2' && closing.includes(strip(p.text)));
			const target = boundary ? boundary.before : tail;
			target.push({ kind: 'heading', level: 2, runs: [{ text: limits.heading }] });
			target.push(para(limits.intro));
			limits.groups.forEach(group => {
				target.push({ kind: 'heading', level: 3, runs: [{ text: group.heading }] });
				if (reading) group.reasons.forEach((checks, reason) => {
					target.push(para(sentence(reason), { keepWithNext: true }));
					checks.forEach(line => target.push(item(line, 0)));
				});
				else group.items.forEach(line => target.push(item(line, 0)));
			});
		}

		// -- severity definitions --
		// The format's severity scale goes when no finding carries a
		// severity; anything placed before its heading stays. An
		// organisation's template keeps its own text.
		if ((!composer.printsSeverityScale && resolved.methodRecord) || (v3Sections && !v3SectionOn('severityScale'))) {
			stripH2Section(H.severity);
		}

		// -- changes since the last audit, for a retest --
		const changes = composer.retestChanges();
		if (changes) {
			const followHeading = skeleton.find(p => p.style === 'heading 2' && strip(p.text) === H.followUp);
			(followHeading ? followHeading.before : tail).push(...retestEntries(changes));
		}

		// -- areas to follow up --
		const followMarker = skeleton.find(p => strip(p.text) === '[[FOLLOWUP]]');
		if (followMarker) {
			if (v3SectionOn('followUp') && !composer.followUpOff) {
				const follow = composer.followUpLines(reading);
				followMarker.replacement = typeof follow[0] === 'string' ? follow.map(line => item(line, 0)) : follow;
			} else {
				followMarker.removed = true;
				followMarker.replacement = null;
			}
		}

		if (v3Sections) {
			if (!v3SectionOn('executiveSummary')) stripH2Section(H.executiveSummary);
			if (!v3SectionOn('scope')) stripH2Section(H.scope);
			if (!v3SectionOn('methodology')) stripH2Section(H.methodology);
			if (!v3SectionOn('sample')) stripH2Section(H.sample);
			if (!v3SectionOn('conformance')) stripH2Section(H.conformance);
			if (!v3SectionOn('automated')) stripH2Section(H.automated);
			if (!v3SectionOn('detailedFindings')) stripH2Section(H.detailed);
			if (!v3SectionOn('severityScale')) stripH2Section(H.severity);
			if (!v3SectionOn('followUp') || composer.followUpOff) stripH2Section(H.followUp);
			if (!v3SectionOn('statementInputs')) stripH2Section(H.statementInputs);
			if (isObject(v3Sections.headings)) {
				[
					['executiveSummary', H.executiveSummary],
					['scope', H.scope],
					['methodology', H.methodology],
					['sample', H.sample],
					['conformance', H.conformance],
					['automated', H.automated],
					['detailedFindings', H.detailed],
					['severityScale', H.severity],
					['followUp', H.followUp],
					['statementInputs', H.statementInputs],
				].forEach(([key, defaultHeading]) => {
					const custom = v3HeadingOf(key, '');
					if (!custom) return;
					const heading = skeleton.find(p => !p.removed && p.style === 'heading 2' && strip(p.text) === defaultHeading);
					if (heading) heading.replacement = [{ kind: 'heading', level: 2, runs: [{ text: custom }] }];
				});
			}
		}

		// -- opt-in custom pack checks (v3 kits only) --
		if (v3Sections && v3SectionOn('additionalChecks', false)) {
			const extraGroups = composer.noteGroups(composer.unmappedPackQids());
			if (extraGroups.length) {
				const extraHeading = (v3Sections.headings && v3Sections.headings.additionalChecks) || 'Additional checks';
				tail.push({ kind: 'heading', level: 2, runs: [{ text: extraHeading }] });
				extraGroups.forEach(group => {
					tail.push(...labelsAsHeadings(group.entries, 2, false));
				});
			}
		}

		// -- unresolved Scanner reviews, as an appendix --
		const appendix = v3SectionOn('reviewAppendix') ? composer.reviewAppendix() : null;
		if (appendix) {
			tail.push({ kind: 'heading', level: 2, runs: [{ text: appendix.heading }] });
			tail.push(para(appendix.intro));
			appendix.items.forEach(line => tail.push(item(line, 0)));
		}

		// Document control last: its status reads every other part.
		if (composer.fillsTemplate) fillGroup('documentControl', composer.documentControlEntries(), H.documentControl);

		// -- the skeleton's own paragraphs, with fields filled --
		const coverEnd = (() => {
			const firstH2 = skeleton.find(p => p.style === 'heading 2');
			return firstH2 ? firstH2.index : 0;
		})();
		const flat = [];
		skeleton.forEach(p => {
			if (opts.includeCover === false && p.index < coverEnd) return;
			if (reading && (p.index < coverEnd && p.style !== 'heading 1' && p.style !== 'title')) return;
			if (reading && p.text.includes('{{ contact_line }}')) return;
			if (p.before.length && (!p.removed || headingLevel(p) === 2)) flat.push(...p.before);
			if (!p.removed) {
				const entries = p.replacement || skeletonEntries(p, composer);
				if (reading && p.text.includes('{{ summary_text }}') && entries.length) entries[0].role = 'SummaryLead';
				if (reading && p.text === REPORT_TEXT.conformanceIntro && entries.length) entries[0].role = 'TableCaption';
				if (reading && entries.length && (p === summaryHeading || p === controlHeading)) {
					entries[0].coverHeading = p === summaryHeading ? 'summary' : 'control';
				}
				flat.push(...entries);
			}
		});
		flat.push(...tail);

		return finish(reading ? readingOrder(flat, fieldRuns.alt_format_contacts, layout.manualHeading) : flat,
			reading ? 'en-GB' : (v3Sections && v3Sections.language) || 'en-GB');

		function finish(entries, language) {
			const model = {
				body: toBlocks(entries),
				fields: plainFields(fieldRuns),
				language,
				title: '',
				core: null,
			};
			if (reading) {
				model.layout = 'reading-copy';
				model.contentsTitle = REPORT_COPY.reading_contents;
			}
			const organisation = strip(pd.organisation || pd['tester-organisation'] || '');
			const metadata = coreProperties(strip(pd['project-title']), dates, organisation);
			model.core = {
				title: metadata.title,
				subject: metadata.subject,
				author: metadata.author,
				lastModifiedBy: metadata.author,
				keywords: 'accessibility, WCAG 2.2, audit',
				category: metadata.category,
				revision: metadata.revision,
				created: dates.generationDate,
				modified: dates.publicationDate,
			};
			model.title = metadata.title;

			const images = composer.images;
			const signals = auditReadinessSignals(audit, templateValidation);
			signals.imageDisclosure = generationImageDisclosure(signals, images);
			return {
				kit: kitRecord.id,
				model,
				dates,
				templateValidation,
				readiness: readiness.evaluate(signals),
				images,
				metadata,
				reportVersion: cleanWords(pd['report-version']),
				fileStem: reportFilenameStem(pd['project-title'], reportFilenameDate(audit, dates)),
				incomplete: composer.incomplete(),
			};
		}
	}

	function readingOrder(entries, contacts, manualHeading) {
		const firstSection = entries.findIndex(entry => entry.kind === 'heading' && entry.level === 2);
		const cover = firstSection < 0 ? entries.slice() : entries.slice(0, firstSection);
		const sections = firstSection < 0 ? [] : entries.slice(firstSection);
		const coverSections = {};
		const body = [];
		let target = body;
		let detailed = false;
		let findingCount = 0;
		sections.forEach(entry => {
			if (entry.kind === 'heading' && entry.level === 2) {
				target = entry.coverHeading ? (coverSections[entry.coverHeading] = []) : body;
				detailed = runText(entry.runs) === manualHeading;
				if (entry.coverHeading) entry.compact = true;
			}
			if (entry.kind === 'heading' && entry.level === 3 && !(detailed && /^\d+\. /.test(runText(entry.runs)))) entry.compact = true;
			if (entry.kind === 'heading' && entry.level <= 3) findingCount = 0;
			if (detailed && entry.kind === 'heading' && entry.level === 4) entry.divider = findingCount++ > 0;
			if (entry.kind === 'paragraph' && !runText(entry.runs).trim()) return;
			target.push(entry);
		});
		if (body.length && body[0].kind === 'heading') body[0].pageBreakBefore = true;
		return cover.concat(coverSections.summary || [], coverSections.control || [],
			para([{ text: REPORT_COPY.reading_contact }, ...contacts], { role: 'Contact' }), { kind: 'contents' }, body);
	}

	// A field value's \x07 starts a new paragraph with the same style.
	function splitParagraphs(runs) {
		const paragraphs = [[]];
		runs.forEach(run => {
			const pieces = String(run.text).split('\x07');
			pieces.forEach((piece, i) => {
				if (i > 0) paragraphs.push([]);
				if (piece) paragraphs[paragraphs.length - 1].push(Object.assign({}, run, { text: piece }));
			});
		});
		return paragraphs;
	}
	// One of the template's own paragraphs, with its fields filled.
	function skeletonEntries(p, composer) {
		const layout = composer.layout;
		let runs = fillFields(p.text, composer.fieldRuns);
		const plain = runs.map(run => run.text).join('').trim();
		if (plain.startsWith(layout.scopeIntro.match)) runs = composer.scopeIntroRuns();
		if (plain.startsWith(layout.altFormatPrefix)) runs = runs.map(run => Object.assign({}, run, { bold: true }));
		return splitParagraphs(runs).map(r => {
			const level = headingLevel(p);
			if (level) return { kind: 'heading', level, runs: r };
			if (p.list) return item(r, p.ilvl);
			if (p.style === 'title') return para(r, { role: 'title' });
			if (p.style === 'no spacing') return para(r, { role: 'noSpacing' });
			return para(r);
		});
	}

	function coreProperties(projectTitle, dates, organisation) {
		const clean = cleanWords(projectTitle);
		const title = (clean ? `${clean} accessibility evaluation report` : 'Accessibility evaluation report').slice(0, 255);
		const author = organisation || 'Accessibility audit team';
		return {
			title,
			subject: 'WCAG 2.2 AA accessibility audit',
			author,
			category: 'Accessibility audit report',
			created: `${dates.generationDate}T00:00:00+00:00`,
			modified: `${dates.publicationDate}T00:00:00+00:00`,
			revision: 1,
		};
	}

	function plainFields(fieldRuns) {
		const fields = {};
		Object.keys(fieldRuns).forEach(name => {
			fields[name] = fieldRuns[name].map(run => run.text).join('').replace(/\x07/g, '\n');
		});
		return fields;
	}

	// Flat entries to writer blocks: consecutive list items become one list,
	// nested by level; a level that skips one attaches to the deepest open item.
	// A new list starts at an item that says so, or where the numbering does.
	function toBlocks(flat) {
		const blocks = [];
		let current = null;
		let stack = [];
		flat.forEach(entry => {
			if (entry.kind !== 'item') {
				current = null;
				stack = [];
				if (entry.kind === 'heading') {
					const block = { type: 'heading', level: entry.level, runs: entry.runs };
					if (entry.pageBreakBefore) block.pageBreakBefore = true;
					if (entry.compact) block.compact = true;
					if (entry.divider) block.divider = true;
					blocks.push(block);
				} else if (entry.kind === 'contents') {
					blocks.push({ type: 'contents' });
				} else if (entry.kind === 'paragraph') {
					const block = { type: 'paragraph', runs: entry.runs };
					if (entry.role) block.role = entry.role;
					if (entry.bold) block.bold = true;
					if (entry.keepWithNext) block.keepWithNext = true;
					if (entry.keepLines) block.keepLines = true;
					blocks.push(block);
				} else if (entry.kind === 'image') {
					const block = { type: 'image', bytes: entry.bytes, alt: entry.alt, maxWidthMm: entry.maxWidthMm, wordCaption: entry.wordCaption };
					if (entry.caption) block.caption = entry.caption;
					blocks.push(block);
				}
				else if (entry.kind === 'table') {
					blocks.push({
						type: 'table',
						header: entry.header,
						rows: asList(entry.rows).map(row => asList(row).map(cell => (cell && Array.isArray(cell.entries) ? { blocks: toBlocks(cell.entries) } : cell))),
						widths: entry.shares || entry.widths,
						role: entry.role,
						caption: entry.caption,
						description: entry.description,
					});
				}
				return;
			}
			if (!current || entry.startsList || (!entry.level && current.ordered !== !!entry.ordered)) {
				current = { type: 'list', ordered: !!entry.ordered, items: [] };
				blocks.push(current);
				stack = [current];
			}
			const level = Math.min(Math.max(0, entry.level), stack.length - 1);
			stack = stack.slice(0, level + 1);
			const list = stack[level];
			const node = { runs: entry.runs };
			if (entry.pageGroup) node.pageGroup = true;
			list.items.push(node);
			node.children = { ordered: false, items: [] };
			stack.push(node.children);
		});
		// Drop empty child lists left by leaf items.
		(function prune(list) {
			list.forEach(block => {
				if (block.type !== 'list') return;
				(function walk(items) {
					items.forEach(node => {
						if (node.children && !node.children.items.length) delete node.children;
						else if (node.children) walk(node.children.items);
					});
				}(block.items));
			});
		}(blocks));
		return blocks;
	}

	// ---- the report as a page -----------------------------------------------------

	const runText = runs => asList(runs).map(run => str(run.text)).join('');
	const runParts = runs => asList(runs).map(run => {
		const part = { text: str(run.text) };
		if (run.href) part.href = run.href;
		if (run.bold) part.strong = true;
		return part;
	});
	// Inline content in the page's shape: plain text where the runs carry no
	// link or emphasis, else the parts.
	const inlineOf = runs => {
		const parts = runParts(runs);
		return parts.every(part => !part.href && !part.strong) ? { text: parts.map(part => part.text).join('') } : { parts };
	};
	const pageListItems = items => asList(items).map(node => {
		const entry = inlineOf(node.runs);
		if (node.children && node.children.items.length) entry.items = pageListItems(node.children.items);
		return entry;
	});

	/* Composer entries as the HTML report's blocks (report-exports.js):
	   a bold run-in label becomes a heading at options.labelLevel (default
	   4), one level deeper for a label under a label, a screenshot caption
	   and the screenshot after it one figure, and consecutive list items one
	   nested list. A block keeps the `part` its entries carry. */
	function pageBlocks(entries, options) {
		const labelLevel = (options && options.labelLevel) || 4;
		const list = asList(entries);
		const out = [];
		let items = [];
		const partOf = entry => (entry.part ? { part: entry.part } : null);
		const flush = () => {
			if (!items.length) return;
			toBlocks(items).forEach(block => out.push(Object.assign({ type: 'list', items: pageListItems(block.items) }, block.ordered ? { ordered: true } : null, partOf(items[0]))));
			items = [];
		};
		for (let i = 0; i < list.length; i++) {
			const entry = list[i];
			if (entry.kind === 'item') {
				if (items.length && items[0].part !== entry.part) flush();
				items.push(entry);
				continue;
			}
			flush();
			const before = out.length;
			if (entry.kind === 'heading') {
				out.push(Object.assign({ type: 'heading', level: entry.level, text: runText(entry.runs) }, inlineOf(entry.runs), entry.pageBreakBefore ? { pageBreakBefore: true } : null));
			} else if (entry.kind === 'paragraph' && entry.label) {
				out.push({ type: 'heading', level: Math.min(6, labelLevel + (entry.depth || 1) - 1), text: runText(entry.runs) });
			} else if (entry.kind === 'paragraph' && entry.figureCaption && list[i + 1] && list[i + 1].kind === 'image') {
				const image = list[i + 1];
				const caption = inlineOf(entry.runs);
				out.push({ type: 'figure', src: image.src, alt: image.alt, caption: runText(entry.runs), ...(caption.parts ? { captionParts: caption.parts } : {}) });
				i += 1;
			} else if (entry.kind === 'paragraph') {
				const block = Object.assign({ type: 'paragraph' }, inlineOf(entry.runs));
				if (entry.bold) block.strong = true;
				out.push(block);
			} else if (entry.kind === 'image') {
				const block = { type: 'figure', src: entry.src, alt: entry.alt };
				if (Array.isArray(entry.caption)) {
					block.captionParts = runParts(entry.caption);
					block.caption = runText(entry.caption);
				} else if (entry.caption) {
					block.caption = entry.caption;
				}
				out.push(block);
			} else if (entry.kind === 'table') {
				out.push(Object.assign({
					type: 'table',
					columns: asList(entry.header).map(cell => (typeof cell === 'string' ? cell : inlineOf(cell).parts || runText(cell))),
					rows: asList(entry.rows).map(row => row.map(cell => {
						if (cell && Array.isArray(cell.entries)) return { blocks: pageBlocks(cell.entries) };
						const lines = cell && cell.paragraphs ? cell.paragraphs.map(runText) : runText(cell);
						return cell && cell.outcome === 'fail' ? { fail: true, lines } : lines;
					})),
				}, entry.caption ? { caption: entry.caption } : null, entry.shares ? { shares: entry.shares } : null));
			}
			if (out.length > before) Object.assign(out[out.length - 1], partOf(entry));
		}
		flush();
		return out;
	}

	/* The HTML report's page model (report-exports.js buildReportPage).
	   The page uses the chosen format's wording, evidence and details
	   in place of the template's guidance. Its `incomplete` lists the
	   parts still to complete, as compose() does.

	   options as for reportOptions; screenshots stay as their sources. The
	   page is buildReportModel's page(). */
	function reportModel(data, options) {
		return buildReportModel(data, Object.assign({ readingCopy: true }, options, { images: 'sources' })).page();
	}

	// The page around a report's sections: its title, bylines and the parts
	// still to complete.
	function pageOf(composer, sections) {
		const T = REPORT_TEXT;
		return {
			title: strip(composer.title) || 'Untitled project',
			subtitle: T.subtitle,
			bylines: [composer.testerNames, composer.testerDepartments, composer.dates.testingText],
			altFormatLead: T.altFormat,
			altFormatParts: runParts(composer.altFormatRuns),
			contentsLabel: T.contentsLabel,
			sections,
			incomplete: composer.incomplete(),
		};
	}

	// A structure's sections for the page, each with the blocks under its
	// heading.
	function structureSections(composer) {
		const sections = [];
		pageBlocks(composer.structureEntries()).forEach(block => {
			if (block.type === 'heading' && block.level === 2) {
				sections.push(Object.assign({ heading: block.text, blocks: [] }, block.parts ? { headingParts: block.parts } : null, block.pageBreakBefore ? { pageBreakBefore: true } : null, block.part ? { part: block.part } : null));
			} else sections[sections.length - 1].blocks.push(block);
		});
		return sections;
	}

	// The page model laid out from one composer over the audit, its areas as
	// the report model placed them.
	function pageModel(audit, composer, areas, options, reading) {
		const pd = asObject(audit.projectDetails);
		const T = REPORT_TEXT;
		if (composer.structure) {
			const own = structureSections(composer);
			return Object.assign(pageOf(composer, own), { language: composer.structure.language, numberedHeadings: composer.structure.numbering !== 'none' });
		}
		const H = T.headings;
		const paragraph = text => ({ type: 'paragraph', text });
		const textList = lines => ({ type: 'list', items: lines.slice() });
		const record = composer.methodRecord(reading);
		const fills = composer.fillsTemplate;
		composer.requiredDetails();

		const scope = [Object.assign({ type: 'paragraph' }, inlineOf(composer.scopeIntroRuns()))];
		const projectSummary = strip(pd['project-summary']);
		if (projectSummary) scope.push(paragraph(projectSummary));
		scope.push(paragraph(T.conformanceTarget));
		if (fills) scope.push(...pageBlocks(composer.scopeEntries()));
		scope.push(
			{ type: 'heading', level: 3, text: T.baselineHeading },
			paragraph(T.baselineIntro),
			textList(composer.baselineLines || [T.baselineAssistiveTech(composer.assistiveTech), T.baselineIos(composer.iosDevice), T.baselineAndroid(composer.androidDevice)]),
		);

		const samplePages = asList(audit.samplePages).filter(page => isObject(page) && (page.name || page.url));
		const sample = fills ? pageBlocks(composer.sampleEntries()) : samplePages.length
			? [{ type: 'list', items: samplePages.map(page => {
				const name = strip(page.name || page.url);
				const address = strip(page.url);
				return { parts: address && address !== name ? [{ text: `${name}: ` }, { text: address, href: address }] : [{ text: name, href: address }] };
			}) }]
			: [paragraph(composer.samplePagesMissing())];
		const methodology = [paragraph(composer.browsersSentence)].concat(fills ? pageBlocks(composer.methodologyEntries()) : []);

		const rows = composer.conformanceRows(reading);
		const conformance = [paragraph(T.conformanceIntro)];
		if (!reading) conformance.push(textList(T.conformanceLegend));
		if (!rows.length) conformance.push(paragraph(composer.conformanceMissing()));
		else if (reading) conformance.push(...pageBlocks(readingCriteria(rows)));
		else conformance.push({ type: 'table', caption: T.conformanceCaption, columns: T.conformanceColumns.slice(), rows });
		if (record) conformance.push(...(reading ? pageBlocks(methodEntries(record.outcomes, true)) : record.outcomes));

		const v3Sections = composer.kitRecord && composer.kitRecord.sections ? composer.kitRecord.sections : null;
		const sectionOn = (key, fallback = true) => (v3Sections && v3Sections.include && typeof v3Sections.include[key] === 'boolean' ? v3Sections.include[key] : fallback);
		const headingOf = (key, fallback) => (v3Sections && v3Sections.headings && v3Sections.headings[key] ? v3Sections.headings[key] : fallback);
		const grouping = (v3Sections && v3Sections.grouping) || 'areas';

		const detailed = [paragraph(T.detailedIntro)];
		if (sectionOn('detailedFindings')) {
			const mappedDetailedAreas = (areas || composer.areas).filter(area => area.anchor && area.anchor.kind !== 'section');
			if (grouping === 'areas') {
				// Each area under the heading the Word report prints over it.
				mappedDetailedAreas.forEach(area => {
					detailed.push({ type: 'heading', level: 3, text: area.heading || area.label }, ...pageBlocks(composer.notes(area.questionIds, area.id), { labelLevel: 4 }));
				});
				detailed.push(...pageBlocks(composer.unplacedFindings(3), { labelLevel: 4 }));
			} else {
				const grouped = groupedDetailedFindings(audit, composer, mappedDetailedAreas, grouping);
				if (!grouped.length) {
					detailed.push(paragraph(REPORT_COPY.area_not_answered));
				} else {
					grouped.forEach(group => {
						detailed.push({ type: 'heading', level: 3, text: group.heading }, ...pageBlocks(group.entries, { labelLevel: 4 }));
					});
				}
			}
		}

		const sections = [
			{
				heading: H.documentControl,
				blocks: [Object.assign({ type: 'paragraph' }, inlineOf(reading
					? [{ text: REPORT_COPY.reading_contact }].concat(composer.altFormatRuns)
					: [{ text: T.contactLine }].concat(composer.contactLineRuns)))],
			},
		];
		if (sectionOn('executiveSummary')) {
			sections.push({ heading: headingOf('executiveSummary', H.executiveSummary), blocks: composer.summaryText.split('\x07').map(chunk => ({ type: 'paragraph', lines: chunk.split('\n').map(line => line.trim()) })) });
		}
		if (sectionOn('scope')) sections.push({ heading: headingOf('scope', H.scope), blocks: scope });
		if (sectionOn('methodology')) sections.push({ heading: headingOf('methodology', H.methodology), blocks: methodology });
		if (sectionOn('sample')) sections.push({ heading: headingOf('sample', H.sample), blocks: sample });
		if (sectionOn('conformance')) sections.push({ heading: headingOf('conformance', H.conformance), blocks: conformance });
		if (sectionOn('automated')) sections.push({ heading: headingOf('automated', H.automated), blocks: pageBlocks(composer.automated()) });
		if (sectionOn('detailedFindings')) sections.push({ heading: headingOf('detailedFindings', H.detailed), blocks: detailed });
		const limits = composer.limitations(reading);
		if (limits) {
			const blocks = [paragraph(limits.intro)];
			limits.groups.forEach(group => {
				blocks.push({ type: 'heading', level: 3, text: group.heading });
				if (reading) group.reasons.forEach((checks, reason) => blocks.push(paragraph(sentence(reason)), textList(checks)));
				else blocks.push(textList(group.items));
			});
			sections.push({ heading: limits.heading, blocks });
		}
		if (composer.printsSeverityScale && sectionOn('severityScale')) {
			sections.push({ heading: headingOf('severityScale', H.severity), blocks: [paragraph(T.severityIntro), textList(T.severityDefinitions)] });
		}
		const changes = composer.retestChanges();
		if (changes) {
			sections.push({ heading: changes.heading, blocks: pageBlocks(retestEntries(changes).slice(1)) });
		}
		const statementArea = composer.areas.find(area => area.anchor && area.anchor.kind === 'section');
		const profileValues = asObject(options && options.profile && options.profile.values);
		const statementRequired = profileValues.accessibilityStatementRequired !== false;
		const statementHasAnswers = !!statementArea && statementArea.questionIds.some(qid => {
			const ans = asObject(asObject(audit && audit.checklist)[qid]);
			return !!(ans.status || ans.answer || ans.notes || ans.details);
		});
		if (sectionOn('followUp') && !composer.followUpOff) {
			sections.push({ heading: headingOf('followUp', H.followUp), blocks: followUpBlocks(composer.followUpLines(reading)) });
		}
		if (sectionOn('statementInputs') && (statementRequired || statementHasAnswers)) {
			sections.push({
				heading: headingOf('statementInputs', statementArea ? statementArea.label : H.statementInputs),
				blocks: [paragraph(T.statementInputsIntro)].concat(statementArea ? pageBlocks(composer.notes(statementArea.questionIds, statementArea.id), { labelLevel: 3 }) : []),
			});
		}
		if (v3Sections && sectionOn('additionalChecks', false)) {
			const extraGroups = composer.noteGroups(composer.unmappedPackQids());
			if (extraGroups.length) {
				const extraEntries = [].concat(...extraGroups.map(group => group.entries));
				sections.push({
					heading: headingOf('additionalChecks', 'Additional checks'),
					blocks: pageBlocks(extraEntries, { labelLevel: 3 }),
				});
			}
		}
		const appendix = sectionOn('reviewAppendix') ? composer.reviewAppendix() : null;
		if (appendix) sections.push({ heading: appendix.heading, blocks: [paragraph(appendix.intro), textList(appendix.items)] });

		// Document control last: its status reads every other part.
		if (fills) sections[0].blocks.unshift(...pageBlocks(composer.documentControlEntries()));

		const modelOut = pageOf(composer, sections);
		// The reading copy opens with the summary, then document control with
		// the one contact line, all before the contents.
		if (reading) {
			if (sectionOn('executiveSummary')) sections.unshift(...sections.splice(1, 1));
			sections.slice(0, sectionOn('executiveSummary') ? 2 : 1).forEach(section => { section.cover = true; });
			modelOut.bylines = [];
			modelOut.altFormatParts = [];
		}
		if (v3Sections && v3Sections.language) modelOut.language = v3Sections.language;
		return modelOut;
	}

	return Object.freeze({
		compose,
		createComposer,
		buildReportModel,
		reportOptions,
		reportModel,
		pageBlocks,
		ABOUT_AUTOMATED,
		retestIssueSnapshot,
		retestIssueComparison,
		compareRetestIssues,
		REPORT_TEXT,
		TEMPLATE_GUIDANCE,
		FILLED_TEXT,
		COMPLETION_PARTS,
		parseReportDate,
		resolveReportDates,
		reportFilenameDate,
		reportFilenameStem,
		ASSISTIVE_TECH_NAMES,
		assistiveTechFromAnswers,
		environmentLines,
		safeFilenameStem,
		auditReadinessSignals,
		generationImageDisclosure,
		validateSkeleton,
		conciseImageDescription,
		summaryTextForTemplate,
		imageFromDataUrl,
		imageNeedsConversion,
		format,
		REPORT_COPY,
		QUESTION_HEADING_LABELS,
		FAIL_ON_YES,
		REQUIRED_TEMPLATE_FIELDS,
		STRUCTURE: Object.freeze({
			requiredHeading2: REQUIRED_HEADING_2,
			requiredMarkers: REQUIRED_MARKERS,
			scopeIntro: SCOPE_INTRO,
			altFormatPrefix: ALT_FORMAT_PREFIX,
		}),
		KIT_ID,
	});
}));
