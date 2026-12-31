// why-test: bug – deleting a carried-over finding in a retest made the report say it was fixed
// Proves: deleting a finding carried over from last year's audit leaves it in
// Not retested (carried / not checked again) rather than Fixed across the
// comparison model, the Workbench retest strip, the browser Word report, the
// Node and Python Word writers, the HTML report, EARL, the conformance report
// (ACR / OpenACR) and the statement comparison.
//
// Run: FETTLE_OVERLAY="" node tests/js/smoke_retest_deleted_finding.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const ReportExports = require(path.join(ROOT, 'app', 'report-exports.js'));
const ReportAcr = require(path.join(ROOT, 'app', 'report-acr.js'));
const ReportOpenAcr = require(path.join(ROOT, 'app', 'report-openacr.js'));
const StatementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const Method = require(path.join(ROOT, 'app', 'workbench-method.js'));
const ExportsMethod = require(path.join(ROOT, 'app', 'workbench-exports-method.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const { bootWorkbench } = require('./helpers/boot-workbench');

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const { REPORT_COPY, format: fill } = ReportDocument;

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else {
		failures += 1;
		console.error('  FAIL ' + msg + (detail === undefined ? '' : `\n       ${detail}`));
	}
}

function criteriaSnapshot() {
	const snap = {};
	Object.values(bank.checklistConfig || {}).forEach(questions => questions.forEach(q => {
		if (!q.id) return;
		snap[q.id] = { text: q.text || '', reportPrompt: q.reportPrompt || '', failOn: q.failOn || '' };
		if (q.subQuestion) snap[q.subQuestion.id] = { text: q.subQuestion.text || '', reportPrompt: q.subQuestion.reportPrompt || '', failOn: q.subQuestion.failOn || '' };
	}));
	return snap;
}

function docxParagraphs(docxBytes) {
	const zip = new libraries.PizZip(docxBytes);
	const xml = zip.file('word/document.xml').asText();
	const out = [];
	const paraRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
	const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
	let para;
	while ((para = paraRe.exec(xml))) {
		const pieces = [];
		let t;
		while ((t = textRe.exec(para[1]))) {
			pieces.push(t[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
		}
		const line = pieces.join('').trim();
		if (line) out.push(line);
	}
	return out;
}

const FINDING_TITLE = 'A form field has no label.';
const FIXED_PREFIX = REPORT_COPY.retest_fixed.replace(/\(.*/, '').trim();
const NOT_RETESTED_PREFIX = REPORT_COPY.retest_not_retested.replace(/\(.*/, '').trim();
const CARRIED_LINE = fill(REPORT_COPY.retest_item_carried, { title: FINDING_TITLE });

function makeBaseAudit() {
	return {
		projectDetails: {
			'project-title': 'Invented Retest Service',
			'project-url': 'https://example.invalid/',
			'audit-date': '2025-03-04',
			browsers: ['Chrome'],
			automatedTools: ['Auditpad Scanner'],
			contacts: [{ name: 'Invented Team', email: 'accessibility@example.invalid' }],
		},
		criteriaSnapshot: criteriaSnapshot(),
		samplePages: [
			{ id: 'home', name: 'Home', url: 'https://example.invalid/' },
			{ id: 'form', name: 'Contact form', url: 'https://example.invalid/contact' },
		],
		checklist: {},
		findings: [
			{
				id: 3,
				section: 'p1-automated',
				tool: 'Auditpad Scanner',
				description: `${FINDING_TITLE} It sits in the footer.`,
				pages: ['form'],
				page: 'form',
				wcag: '1.3.1',
				wcagText: '1.3.1 Info and Relationships',
				wcagCriteria: [{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' }],
			},
		],
		followUpItems: [],
		preferences: { reportKit: 'twelve-area' },
	};
}

function sectionSlice(lines, heading) {
	// The contents list the same heading first.
	const at = lines.lastIndexOf(heading);
	if (at < 0) return [];
	return lines.slice(at, at + 25);
}

function assertRetestLines(surface, lines) {
	const slice = sectionSlice(lines, REPORT_COPY.retest_heading);
	const fixedAt = slice.findIndex(line => line.startsWith(FIXED_PREFIX));
	const notRetestedAt = slice.findIndex(line => line.startsWith(NOT_RETESTED_PREFIX));
	check(fixedAt < 0, `${surface}: deleted carried finding does not produce a Fixed heading`, JSON.stringify(slice));
	check(notRetestedAt >= 0 && slice.slice(notRetestedAt).includes(CARRIED_LINE),
		`${surface}: deleted carried finding is listed under Not retested as not checked again`, JSON.stringify(slice));
}

// 1. Delete the carried-over finding inside the Workbench and inspect the retest strip.
const base = makeBaseAudit();
const snapshot = ReportDocument.retestIssueSnapshot(base);
const baseStatement = StatementData.deriveStatementData(base, bank);
const carriedAudit = makeBaseAudit();
carriedAudit.retest = {
	baseAuditDate: '2025-03-04',
	startedAt: '2026-03-04T09:00:00.000Z',
	baseFailingCriteria: baseStatement.auditFailingCriteria,
	baseSamplePageIds: ['home', 'form'],
	baseIssues: snapshot,
};

let afterDelete;
{
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(carriedAudit));
		},
	});
	const delBtn = document.querySelector('#finding-list-p1-automated .delete-finding-btn');
	check(!!delBtn, 'Workbench renders the carried finding with a delete control');
	delBtn.click();
	afterDelete = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	check(afterDelete.findings.length === 0, 'deleting removes the finding from the audit');
	const strip = document.querySelector('#retest-delta-strip');
	const copy = window.WorkbenchCopy.retestDelta;
	check(strip && strip.textContent.includes(`${copy.statuses.notRetested}: 1`) && strip.textContent.includes(`${copy.statuses.fixed}: 0`),
		'retest delta strip counts the deleted finding as Not retested, not Fixed', strip && strip.textContent.slice(0, 300));
	check(!strip.querySelector('[data-recheck-kind="finding"][data-recheck-id="3"]'),
		'retest delta strip offers no Still open button for a deleted finding', strip && strip.innerHTML.slice(0, 400));
	close();
}

// 2. Compare through ReportDocument and prepare the audit export.
const statementComparison = StatementData.deriveRetestComparison(afterDelete, bank);
const comparison = ReportDocument.retestIssueComparison(afterDelete, { statementComparison });
check(comparison.fixed.length === 0, 'retestIssueComparison leaves Fixed empty', JSON.stringify(comparison.fixed));
check(comparison.notRetested.length === 1 && String(comparison.notRetested[0].id) === '3' && comparison.notRetested[0].state === 'carried',
	'retestIssueComparison puts the deleted finding in notRetested with carried state', JSON.stringify(comparison.notRetested));

const coverage = StatementData.deriveCoverage(afterDelete, bank);
const exportAudit = Object.assign({}, afterDelete, {
	criteriaSnapshot: criteriaSnapshot(),
	criterionCoverage: coverage,
	retestIssueComparison: comparison,
});

// 3. Browser Word report path (report-document.js compose + report-docx-writer.js).
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const skeleton = writer.readSkeleton(tagged, { libraries });
const fieldNames = writer.templateFieldNames(tagged, { libraries });
const composed = ReportDocument.compose(exportAudit, { skeleton, fieldNames, generationDate: '2026-04-01', templateName: 'tagged' });
const browserTemplate = writer.bodyOnlyTemplate(tagged, { libraries });
const browserDocx = writer.render(browserTemplate, composed.model, { libraries }).bytes;
assertRetestLines('browser Word report', docxParagraphs(browserDocx));

// 4. HTML report path (report-document.js reportModel + report-exports.js).
const htmlModel = ReportDocument.reportModel(exportAudit, { now: new Date('2026-04-01T00:00:00Z') });
const htmlText = ReportExports.buildReportPage(htmlModel);
const retestSection = htmlModel.sections.find(section => section.heading === REPORT_COPY.retest_heading);
const itemText = entry => (typeof entry === 'string' ? entry : (entry.text || (entry.parts || []).map(part => part.text || '').join('')));
const htmlLines = retestSection
	? [retestSection.heading].concat(retestSection.blocks.flatMap(block => (block.type === 'list' ? block.items.map(itemText) : [itemText(block)])))
	: [];
assertRetestLines('HTML report model', htmlLines);
check(htmlText.includes(CARRIED_LINE) && !htmlText.includes(fill(REPORT_COPY.retest_fixed, { count: 1 })),
	'HTML report document renders Not retested (not checked again), not Fixed');

// 5. Node and Python Word writers on the exported JSON (with FETTLE_OVERLAY empty).
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-retest-deleted-'));
try {
	const jsonPath = path.join(tmpDir, 'audit.json');
	const nodeOut = path.join(tmpDir, 'node-report.docx');
	const pyOut = path.join(tmpDir, 'python-report.docx');
	fs.writeFileSync(jsonPath, JSON.stringify(exportAudit, null, 2));
	const env = Object.assign({}, process.env, { FETTLE_OVERLAY: '' });

	execFileSync(process.execPath, [path.join(ROOT, 'tools', 'generate-report.js'), jsonPath, nodeOut, '--generation-date', '2026-04-01'], { cwd: ROOT, env, stdio: 'pipe' });
	assertRetestLines('Node Word writer', docxParagraphs(fs.readFileSync(nodeOut)));

	execFileSync('python3', [path.join(ROOT, 'report-kit', 'generate_report.py'), jsonPath, pyOut, '--generation-date', '2026-04-01'], { cwd: ROOT, env, stdio: 'pipe' });
	assertRetestLines('Python Word writer', docxParagraphs(fs.readFileSync(pyOut)));
} finally {
	fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 6. Statement comparison, EARL export and conformance report (ACR / OpenACR).
check(statementComparison.fixed.length === 0 && statementComparison.notRetested.some(entry => entry.criterion === '1.3.1'),
	'statement retest comparison keeps 1.3.1 in notRetested, not fixed', JSON.stringify(statementComparison));

const earl = ExportsMethod.buildEarl(exportAudit, {
	coverageRows: coverage.criteria,
	failures: Method.collectFailures(exportAudit, {}),
	now: new Date('2026-04-01T00:00:00Z'),
});
const earl131 = earl.auditSample.find(entry => entry.subject.id === '_:website' && entry.test.title.startsWith('1.3.1 '));
check(!!earl131 && earl131.result.outcome.id === 'earl:untested',
	'EARL export marks 1.3.1 as untested, not passed', JSON.stringify(earl131));

const acr = ReportAcr.buildAcr(exportAudit, { questionSet: bank, generationDate: '2026-04-01' });
const acr131 = acr.tables.flatMap(table => table.rows).find(row => row.criterion === '1.3.1');
check(!!acr131 && acr131.conformance === 'not-evaluated',
	'ACR conformance report marks 1.3.1 as not-evaluated, not supports', JSON.stringify(acr131));
const openAcr = ReportOpenAcr.buildDocument(acr, { name: 'Invented Team', email: 'accessibility@example.invalid' });
const openAcr131 = openAcr.chapters.success_criteria_level_a.criteria.find(row => row.num === '1.3.1');
check(!!openAcr131 && openAcr131.components.length === 0,
	'OpenACR conformance report leaves 1.3.1 unevaluated', JSON.stringify(openAcr131));

if (failures) {
	console.error(`\n${failures} failure(s)`);
	process.exit(1);
}
console.log('\nAll deleted carried-finding retest checks passed.');
process.exit(0);
