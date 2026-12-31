// Focused smoke for the method record CSV and the EARL results export
// (workbench-exports-method.js), on invented audits only.
// Proves: the method record CSV is one table whose rows are the evaluation
// fields, one row per sample page with its sample, reason, states and
// processes, and one row per process step in order; it is written by the
// findings list's own CSV writer, so a cell a spreadsheet would read as a
// formula opens with an apostrophe and quotes and the byte order mark
// follow RFC 4180; the findings list's bytes are unchanged; the
// EARL document is JSON-LD in the WCAG-EM Report Tool's evaluation shape,
// every term it uses is defined in its context, every coverage status maps
// to its EARL outcome, the tests name WCAG 2.2 criterion fragments, failures
// attributed to pages become per-page earl:failed assertions (Site-wide on
// every page), and the assertor names the evaluator and Auditpad Workbench; an
// audit without the data offers no file. In the Workbench, both entries sit
// in Final report's More formats after the findings list, save a file whose confirmation
// names the next step, and say what to record when there is nothing to save.
//
// Run: node tests/js/smoke_method_exports.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const crypto = require('crypto');
const path = require('path');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench');
const exportsMethod = require(path.join(ROOT, 'app', 'workbench-exports-method.js'));
const reportExports = require(path.join(ROOT, 'app', 'report-exports.js'));

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

function csvRecords(text) {
	const rows = [];
	let row = [];
	let field = '';
	let quoted = false;
	const body = text.replace(/^﻿/, '');
	for (let i = 0; i < body.length; i += 1) {
		const ch = body[i];
		if (quoted) {
			if (ch === '"' && body[i + 1] === '"') { field += '"'; i += 1; }
			else if (ch === '"') quoted = false;
			else field += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ',') { row.push(field); field = ''; }
		else if (ch === '\r' && body[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i += 1; }
		else field += ch;
	}
	return rows;
}

function inventedAudit(overrides = {}) {
	return {
		projectDetails: {
			'project-title': 'Example Service',
			'project-url': 'https://example.invalid/',
			'project-summary': 'An invented service, "quoted" for the smoke.',
			'tester-name': 'Alex Tester',
			'tester-department': 'Example Team',
			'audit-date': '2026-03',
			browsers: ['Chrome'],
			evaluationCommissioner: '=HYPERLINK("https://example.invalid")',
			technologiesReliedUpon: 'HTML\nCSS, JavaScript; html',
			randomSampleMethod: 'Every tenth address in the invented site map',
			randomSampleNewContent: 'no',
			randomSampleNote: '+Nothing new',
		},
		preferences: { reportKit: 'twelve-area' },
		samplePages: [
			{ id: 'p-home', name: 'Home', url: 'https://example.invalid/', selectionReason: 'Common view' },
			{ id: 'p-form', name: 'Contact form', url: 'https://example.invalid/contact', selectionReason: '@Form with\nerrors', states: ['Error summary shown'] },
			{ id: 'p-random', name: 'Archive', url: 'https://example.invalid/archive', selection: 'random' },
		],
		processes: [
			{ id: 'proc-1', name: 'Send a message', steps: [{ pageId: 'p-home', action: 'Select Contact' }, { pageId: 'p-form', action: '-Submit the form' }] },
			{ id: 'proc-2', name: '', steps: [] },
			{ id: 'proc-3', name: 'Empty process', steps: [] },
		],
		checklist: {
			'q-p2-keyboard-access': { answer: 'no', pages: ['p-form'], observed: 'The send button cannot be reached with the keyboard.' },
			'q-p1-alttext-exists': { answer: 'yes', passResult: 'Images carry text alternatives.' },
		},
		findings: [],
		...overrides,
	};
}

console.log('Export date in the auditor\'s own time zone');
{
	// Just after midnight on 1 February in Auckland is still 31 January in
	// UTC; both exports must carry the auditor's own calendar day.
	const previousTz = process.env.TZ;
	process.env.TZ = 'Pacific/Auckland';
	const now = new Date(2026, 1, 1, 0, 30);
	const rows = csvRecords(exportsMethod.buildMethodRecordCsv(inventedAudit(), { now }));
	const exported = rows.find(row => row[0] === 'Evaluation' && row[1] === exportsMethod.TEXT.fields.exportDate);
	assert(!!exported && exported[2] === '2026-02-01', 'the method record CSV stamps the local date, not the UTC one', exported && exported[2]);
	const earl = exportsMethod.buildEarl(inventedAudit(), { coverageRows: [{ criterion: '1.1.1', status: 'passing', passingChecks: 1 }], failures: [], now });
	const assertion = earl.auditSample[0];
	assert(!!assertion && assertion.date === '2026-02-01' && assertion.result.date === '2026-02-01', 'the EARL results stamp the local date, not the UTC one', assertion && assertion.date);
	if (previousTz === undefined) delete process.env.TZ;
	else process.env.TZ = previousTz;
}

console.log('Method record CSV');
{
	const now = new Date('2026-04-02T10:00:00Z');
	const text = exportsMethod.buildMethodRecordCsv(inventedAudit(), { now });
	assert(text.startsWith('﻿') && text.endsWith('\r\n'), 'the file has a byte order mark and CRLF record ends');
	const rows = csvRecords(text);
	assert(JSON.stringify(rows[0]) === JSON.stringify(['Record', 'Field', 'Value', 'Page', 'Page URL', 'Sample', 'Selection reason', 'Page states', 'Process', 'Step', 'Action']), 'one header row names every column', rows[0].join('|'));
	assert(rows.every(row => row.length === rows[0].length), 'every row has every column, so the file is one table');
	const field = name => rows.filter(row => row[0] === 'Evaluation' && row[1] === name).map(row => row[2]);
	assert(field('Audit name')[0] === 'Example Service' && field('Scope')[0] === 'https://example.invalid/', 'the evaluation rows carry the audit name and scope');
	assert(field('Scope description')[0] === 'An invented service, "quoted" for the smoke.', 'a quote inside a field survives the round trip');
	assert(field('Evaluation commissioner')[0] === `'=HYPERLINK("https://example.invalid")`, 'a formula in the commissioner is prefixed with an apostrophe', field('Evaluation commissioner')[0]);
	assert(field('Random sample note')[0] === "'+Nothing new", 'a leading plus is guarded too');
	assert(JSON.stringify(field('Technology relied upon')) === JSON.stringify(['HTML', 'CSS', 'JavaScript']), 'one row per technology, each kept once');
	assert(field('Methodology')[0] === 'WCAG-EM 2.0' && field('Conformance target')[0] === 'WCAG 2.2 Level AA', 'the methodology and conformance target are named');
	// The methodology is named as the alignment record names the version it follows.
	const alignment = require('fs').readFileSync(path.join(ROOT, 'docs', 'WCAG_EM_ALIGNMENT.md'), 'utf8');
	assert(alignment.startsWith(`# Auditpad and ${exportsMethod.TEXT.methodologyValue}\n`), 'the methodology name matches the WCAG-EM alignment record', alignment.split('\n')[0]);
	assert(field('Evaluation date')[0] === '2026-03' && field('Exported')[0] === '2026-04-02', 'the evaluation and export dates are recorded');
	assert(field('Evaluator')[0] === 'Alex Tester' && field('Random sample shows new types of content')[0] === 'No', 'the evaluator and the random-sample answer are recorded');
	const pages = rows.filter(row => row[0] === 'Sample page');
	assert(pages.length === 3, 'one row per sample page');
	assert(pages[0][3] === 'Home' && pages[0][5] === 'Structured sample' && pages[0][6] === 'Common view' && pages[0][8] === 'Send a message', 'a structured page carries its sample, reason and process');
	assert(pages[1][6] === "'@Form with errors" && pages[1][7] === 'Error summary shown', 'a reason opening with @ is guarded and kept on one line; page states are listed', JSON.stringify(pages[1]));
	assert(pages[2][5] === 'Random sample' && pages[2][6] === '', 'a random page is marked Random sample');
	const steps = rows.filter(row => row[0] === 'Process step');
	assert(steps.length === 3, 'one row per process step, and one for a named process with no steps; an empty unnamed process is left out', JSON.stringify(steps));
	assert(steps[0][8] === 'Send a message' && steps[0][9] === '1' && steps[0][3] === 'Home' && steps[0][10] === 'Select Contact', 'the first step names its page and action');
	assert(steps[1][9] === '2' && steps[1][4] === 'https://example.invalid/contact' && steps[1][10] === "'-Submit the form", 'the second step follows, its leading minus guarded');
	assert(steps[2][8] === 'Empty process' && steps[2][9] === '', 'a named process with no steps still appears');
	const unchosen = csvRecords(exportsMethod.buildMethodRecordCsv(inventedAudit({
		processes: [{ id: 'proc-u', name: 'Half planned', steps: [{ pageId: 'p-home', action: 'Start' }, { pageId: '', action: 'Pick a page later' }] }],
	}), { now })).filter(row => row[0] === 'Process step');
	assert(unchosen.length === 2 && unchosen[1][9] === '2' && unchosen[1][3] === '' && unchosen[1][10] === 'Pick a page later',
		'a step whose page is not chosen yet keeps its step number, with its page cells empty', JSON.stringify(unchosen));
	assert(exportsMethod.hasMethodRecordData(inventedAudit()) && !exportsMethod.hasMethodRecordData({ samplePages: [{ id: 'a', name: 'A' }] }), 'an audit without a method record has nothing to export');
}

console.log('Sample audit');
{
	// The full sample audit ships with an invented method record, so the
	// method record export works on it.
	const { readFullSample } = require('./helpers/sample-audit.js');
	const sample = readFullSample();
	assert(exportsMethod.hasMethodRecordData(sample), 'the full sample audit has a WCAG-EM method record');
	const rows = csvRecords(exportsMethod.buildMethodRecordCsv(sample, { now: new Date('2026-04-02T10:00:00Z') }));
	const pages = rows.filter(row => row[0] === 'Sample page');
	assert(pages.length === sample.samplePages.length && pages.every(row => row[6]), 'every sample page exports with the reason it was chosen', JSON.stringify(pages.map(row => row[6])));
	assert(rows.filter(row => row[0] === 'Process step').every(row => /^\d+$/.test(row[9])), 'every process step exports with its number');
}

console.log('Issue list CSV unchanged');
{
	// The findings list's bytes for fixed invented records, pinned by hash: the
	// method record reuses its writer and must not change it.
	const records = [
		{ id: 'q-x', type: 'Manual check', title: '=SUM(A1)', status: 'Open', criteria: ['1.1.1 – Non-text Content', '2.1.1 – Keyboard'], description: 'Line one\r\nLine "two"', pages: ['Home'], screenshots: 2 },
		{ id: 7, title: ' +cmd', observed: '\t@x', recommendation: ['-a', 'b'] },
	];
	const hash = crypto.createHash('sha256').update(reportExports.buildIssueCsv(records)).digest('hex');
	assert(hash === '7501d385a8efa62e14450555f628a7cf12d9665ac1f4e69ef2d3cd4d57b0c17b', 'the findings list CSV is byte for byte as before', hash);
	assert(reportExports.ISSUE_COLUMNS.length === 20 && reportExports.ISSUE_COLUMNS[0].label === 'Issue ID' && reportExports.ISSUE_COLUMNS[19].label === 'Screenshots', 'the findings list keeps its columns');
}

console.log('EARL results');
{
	const statuses = { failing: 'earl:failed', passing: 'earl:passed', na: 'earl:inapplicable', partial: 'earl:cantTell', untested: 'earl:untested', unanswered: 'earl:untested', 'not-assessed': 'earl:untested' };
	Object.keys(statuses).forEach(status => {
		assert(exportsMethod.OUTCOMES[exportsMethod.outcomeForStatus(status)].id === statuses[status], `coverage status ${status} maps to ${statuses[status]}`);
	});
	const coverageRows = [
		{ criterion: '1.1.1', status: 'passing', passingChecks: 1 },
		{ criterion: '1.4.3', status: 'failing', findingCount: 1 },
		{ criterion: '2.1.1', status: 'failing', failingChecks: 1 },
		{ criterion: '1.2.1', status: 'na', naChecks: 2 },
		{ criterion: '3.1.1', status: 'untested', untestedReasons: ['The invented page could not be loaded'] },
		{ criterion: '2.4.7', status: 'partial', passingChecks: 1 },
		{ criterion: '4.1.3', status: 'not-assessed' },
		{ criterion: '2.4.13', status: 'unanswered' },
	];
	const failures = [
		{ kind: 'check', id: 'q-p2-keyboard-access', siteWide: false, pageIds: ['p-form'], criteria: ['2.1.1'] },
		{ kind: 'finding', id: '9', siteWide: true, pageIds: [], criteria: ['1.4.3'] },
	];
	const audit = inventedAudit();
	const earl = exportsMethod.buildEarl(audit, {
		coverageRows,
		failures,
		describeFailure: record => `Invented failure ${record.id}`,
		now: new Date('2026-04-02T10:00:00Z'),
		version: '0.0.0-smoke',
	});
	const json = JSON.parse(exportsMethod.buildEarlJson(audit, { coverageRows, failures, now: new Date('2026-04-02T10:00:00Z') }));
	assert(json.type === 'Evaluation' && Array.isArray(json.auditSample), 'the serialised document parses as JSON');

	const context = earl['@context'];
	assert(context.earl === 'http://www.w3.org/ns/earl#' && context.WCAG22 === 'http://www.w3.org/TR/WCAG22/#' && context.wcagem === 'http://www.w3.org/TR/WCAG-EM/#', 'the context declares the EARL, WCAG 2.2 and WCAG-EM namespaces');
	// Every key and every class name the document uses must be a term of its
	// own context or a prefixed name, or a JSON-LD processor drops it.
	const undefinedTerms = new Set();
	const prefixed = value => /^[A-Za-z]+:/.test(value) && Object.prototype.hasOwnProperty.call(context, value.split(':')[0]);
	const walk = node => {
		if (Array.isArray(node)) { node.forEach(walk); return; }
		if (!node || typeof node !== 'object') return;
		Object.keys(node).forEach(key => {
			if (key === '@context') return;
			if (!key.startsWith('@') && !Object.prototype.hasOwnProperty.call(context, key)) undefinedTerms.add(key);
			if (key === 'type') [].concat(node[key]).forEach(type => { if (!Object.prototype.hasOwnProperty.call(context, type) && !prefixed(type)) undefinedTerms.add(type); });
			walk(node[key]);
		});
	};
	walk(earl);
	assert(!undefinedTerms.size, 'every term and class the document uses is defined in its context', Array.from(undefinedTerms).join(', '));

	assert(earl.defineScope.wcagVersion === '2.2' && earl.defineScope.conformanceTarget === 'AA' && context[earl.defineScope.conformanceTarget], 'the scope names WCAG 2.2 and the Level AA target');
	assert(JSON.stringify(earl.exploreTarget.technologiesReliedUpon) === JSON.stringify(['HTML', 'CSS', 'JavaScript']), 'the technologies relied upon are listed');
	assert(earl.selectSample.structuredSample.length === 2 && earl.selectSample.randomSample.length === 1 && earl.selectSample.randomSample[0].title === 'Archive', 'the structured and random samples are listed separately');
	assert(earl.selectSample.structuredSample.every(page => page.type.includes('TestSubject') && page.type.includes('Webpage') && /^https:\/\/example\.invalid/.test(page.source)), 'each sample page is an earl:TestSubject web page with its address');
	assert(earl.reportFindings.commissioner === '=HYPERLINK("https://example.invalid")' && earl.reportFindings.evaluator === 'Alex Tester' && earl.reportFindings.date === '2026-03', 'the report findings name the commissioner, evaluator and evaluation date');

	const assertions = earl.auditSample;
	assert(assertions.every(a => a.type === 'Assertion' && a.result.type === 'TestResult' && a.test.type.includes('TestCriterion') && a.test.type.includes('TestRequirement') && a.subject.type.includes('TestSubject') && a.assertedBy && a.mode), 'every assertion carries an assertor, subject, test, mode and result');
	assert(assertions.every(a => Object.values(exportsMethod.OUTCOMES).some(outcome => outcome.id === a.result.outcome.id)), 'every outcome is one of the five EARL outcomes');
	const site = code => assertions.find(a => a.subject.id === '_:website' && a.test.title.startsWith(`${code} `));
	assert(site('1.1.1').test.id === 'WCAG22:non-text-content' && site('1.1.1').result.outcome.id === 'earl:passed', 'a passing criterion is earl:passed against its WCAG 2.2 fragment');
	assert(site('2.1.1').result.outcome.id === 'earl:failed' && site('2.1.1').mode === 'earl:manual', 'a failing check is earl:failed, tested manually');
	assert(site('2.1.1').result.description === 'Invented failure q-p2-keyboard-access', 'a website-level failure is described by the failures behind it', site('2.1.1').result.description);
	assert(assertions.filter(a => a.subject.id === '_:website' && a.result.outcome.id === 'earl:failed').every(a => a.result.description),
		'every website-level failure has a description');
	const counted = exportsMethod.buildEarl(audit, { coverageRows: [{ criterion: '2.1.1', status: 'failing', failingChecks: 2, findingCount: 1 }] });
	assert(counted.auditSample[0].result.description === exportsMethod.TEXT.earl.failingCounts(2, 1),
		'without the failures passed in, a website-level failure is described by its counts', counted.auditSample[0].result.description);
	assert(site('1.4.3').result.outcome.id === 'earl:failed' && site('1.4.3').mode === 'earl:semiAuto', 'a criterion decided by automated findings alone is semi-automatic');
	assert(site('1.2.1').result.outcome.id === 'earl:inapplicable' && site('2.4.7').result.outcome.id === 'earl:cantTell', 'not applicable and partly answered criteria map to inapplicable and cannot tell');
	assert(site('3.1.1').result.outcome.id === 'earl:untested' && /could not be loaded/.test(site('3.1.1').result.description), 'a criterion not tested says why');
	assert(site('4.1.3').result.outcome.id === 'earl:untested', 'a Level AA criterion with no result is still asserted, as untested');
	assert(!site('2.4.13'), 'a Level AAA criterion without a result is left out');
	const perPage = assertions.filter(a => a.subject.id !== '_:website');
	assert(perPage.every(a => a.result.outcome.id === 'earl:failed'), 'per-page assertions record failures only');
	const onForm = perPage.filter(a => a.subject.title === 'Contact form').map(a => a.test.id);
	assert(onForm.includes('WCAG22:keyboard') && onForm.includes('WCAG22:contrast-minimum'), 'the failing page carries its check failure and the Site-wide finding', onForm.join(','));
	assert(perPage.filter(a => a.test.id === 'WCAG22:contrast-minimum').length === 3, 'a Site-wide failure is asserted on every sample page');
	assert(perPage.find(a => a.test.id === 'WCAG22:keyboard').result.description === 'Invented failure q-p2-keyboard-access', 'a per-page result describes the failure');
	const assertor = assertions[0].assertedBy;
	assert(assertor.type === 'Assertor' && assertor.mainAssertor.title === 'Alex Tester' && assertor.hasPart.some(m => m.type.includes('Software') && m.title === 'Auditpad Workbench' && m.description === exportsMethod.TEXT.earl.toolDescription('0.0.0-smoke')), 'the assertor is the named evaluator with Auditpad Workbench');
	const byHand = { samplePages: [{ id: 'p-form', name: 'Contact form' }], findings: [{ id: 9, section: 'manual', wcag: '1.4.3', pages: ['p-form'] }] };
	const logged = exportsMethod.buildEarl(byHand, {
		coverageRows: [{ criterion: '1.4.3', status: 'failing', findingCount: 1, hasManualFinding: true }],
		failures: require('../../app/workbench-method.js').collectFailures(byHand),
	}).auditSample;
	assert(logged.length === 2 && logged.every(a => a.mode === 'earl:manual' && a.result.description === exportsMethod.TEXT.earl.loggedFinding('9')),
		'a finding logged by hand is a manual result and never called automated', JSON.stringify(logged));
	const unnamed = exportsMethod.buildEarl(inventedAudit({ projectDetails: { 'project-title': 'Example Service' } }), { coverageRows });
	assert(unnamed.auditSample[0].assertedBy.id === '_:fettle', 'without an evaluator the tool is the assertor');

	assert(exportsMethod.hasEarlData(audit, coverageRows), 'an audit with sample pages and results has EARL data');
	assert(!exportsMethod.hasEarlData({ samplePages: [] }, coverageRows), 'an audit without sample pages has none');
	assert(!exportsMethod.hasEarlData(audit, [{ criterion: '1.1.1', status: 'unanswered' }, { criterion: '1.1.2', status: 'not-assessed' }]), 'an audit without any result has none');
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30));

function boot(audit) {
	const booted = bootWorkbench({
		beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(audit)); },
	});
	const { window } = booted;
	const downloads = [];
	const blobs = [];
	const NativeBlob = window.Blob;
	window.Blob = function (parts, options) {
		blobs.push({ text: (parts || []).map(part => typeof part === 'string' ? part : '').join(''), type: options && options.type });
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:method-exports-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) {
			downloads.push({ name: this.getAttribute('download'), ...blobs[blobs.length - 1] });
			return;
		}
		return nativeClick.call(this);
	};
	return { ...booted, downloads };
}
const sessionMessage = window => (window.document.getElementById('session-message-region')?.textContent || '').replace(/\s+/g, ' ').trim();

async function workbench() {
	console.log('Workbench entries');
	{
		const { window, document, downloads, close } = boot(inventedAudit());
		await settle();
		const menu = [...document.querySelectorAll('.generate-report-panel .generate-report-more button[id^="export-"]')].map(b => b.id);
		const csvAt = menu.indexOf('export-issue-csv-btn');
		assert(csvAt >= 0 && menu[csvAt + 1] === 'export-pdf-btn' && menu[csvAt + 2] === 'export-method-csv-btn' && menu[csvAt + 3] === 'export-earl-btn' && menu[csvAt + 4] === 'export-acr-btn', 'both entries sit in More formats after the findings list and before the conformance report', menu.join(','));
		const entry = id => document.getElementById(id);
		const label = id => entry(id).textContent.trim();
		const copy = window.WorkbenchCopy.reportExports;
		assert(label('export-method-csv-btn') === copy.methodCsvMenuLabel && label('export-earl-btn') === copy.earlMenuLabel, 'both entries have their labels');
		for (const id of ['export-method-csv-btn', 'export-earl-btn', 'export-acr-btn', 'export-openacr-btn']) {
			const note = document.getElementById(`${id}-note`);
			const toggle = document.querySelector(`[aria-controls="${id}-note"]`);
			const closed = note.hidden && toggle.getAttribute('aria-expanded') === 'false';
			toggle.click();
			const opened = !note.hidden && toggle.getAttribute('aria-expanded') === 'true';
			toggle.click();
			assert(closed && opened && note.hidden && /^About /.test(toggle.getAttribute('aria-label')), `${id}: the button beside it opens and closes its note`);
		}
		assert(entry('export-earl-btn').classList.contains('btn-secondary') && !entry('export-earl-btn').classList.contains('btn-primary'), 'the entries are secondary controls');

		entry('export-method-csv-btn').click();
		await settle();
		const csvFile = downloads.find(d => /method record\.csv$/.test(d.name));
		assert(csvFile && /^text\/csv/.test(csvFile.type) && csvRecords(csvFile.text).some(row => row[0] === 'Sample page' && row[3] === 'Contact form'), 'the method record downloads as CSV with the sample pages', csvFile && csvFile.name);
		assert(sessionMessage(window).includes(copy.methodCsvSaved(3)), 'the confirmation names the next step', sessionMessage(window));

		entry('export-earl-btn').click();
		await settle();
		const earlFile = downloads.find(d => /EARL results\.jsonld$/.test(d.name));
		const earl = earlFile ? JSON.parse(earlFile.text) : null;
		assert(earlFile && /^application\/ld\+json/.test(earlFile.type), 'the EARL results download as JSON-LD', earlFile && earlFile.name);
		const keyboard = earl && earl.auditSample.find(a => a.subject.title === 'Contact form' && a.test.id === 'WCAG22:keyboard');
		assert(keyboard && keyboard.result.outcome.id === 'earl:failed' && keyboard.result.description.startsWith(exportsMethod.TEXT.earl.failingCheck('\u0000').split('\u0000')[0]), 'the failing check is asserted on its page, described by the check', keyboard && keyboard.result.description);
		const images = earl && earl.auditSample.find(a => a.subject.id === '_:website' && a.test.id === 'WCAG22:non-text-content');
		assert(images && images.result.outcome.id !== 'earl:failed', 'a criterion with no failure is not reported as failed');
		assert(!!earl && sessionMessage(window).includes(copy.earlSaved(earl.auditSample.length)), 'the confirmation names the next step', sessionMessage(window));
		close();
	}
	{
		const { window, document, downloads, close } = boot({ projectDetails: { 'project-title': 'Example Service' }, samplePages: [], checklist: {}, findings: [] });
		await settle();
		const copy = window.WorkbenchCopy.reportExports;
		document.getElementById('export-method-csv-btn').click();
		await settle();
		assert(!downloads.length && sessionMessage(window).includes(copy.methodCsvNone), 'without a method record nothing is saved and the message says what to record', sessionMessage(window));
		const jump = document.querySelector('#session-message-region .session-message-action');
		assert(!!jump && jump.textContent === copy.methodCsvOpenRecord, 'the refusal offers Open WCAG-EM method record', jump && jump.textContent);
		jump?.click();
		await settle();
		const record = document.querySelector('#fs-details details.method-record');
		assert(!!record && record.open && document.activeElement === record.querySelector(':scope > summary'),
			'the jump opens the method record and moves focus to it', document.activeElement && document.activeElement.outerHTML.slice(0, 80));
		document.getElementById('export-earl-btn').click();
		await settle();
		assert(!downloads.length && sessionMessage(window).includes(copy.earlNone), 'without results nothing is saved and the message says what to do', sessionMessage(window));
		close();
	}
}

workbench().then(() => {
	if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
	console.log('\nAll method export checks passed');
	process.exit(0);
});
