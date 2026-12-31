// why-test: logic – the retest's issue-by-issue comparison: fixed, still failing, new and not retested
// Proves: last year's failing checks match this year's by question id and
// logged findings by finding id; a check now passing or not applicable is
// fixed, a removed finding is not retested; a check now "Could not test",
// unanswered or outside the question set is not retested, never fixed and
// never failing; issues failing only this year are new; still-failing
// issues carry this year's title and pages; the reports print only the
// comparison an export carries; and a retest without the recorded issues
// prints the report it printed before.
//
// Run: node tests/js/smoke_retest_issue_comparison.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const StatementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const { bootWorkbench } = require('./helpers/boot-workbench');

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const ids = list => list.map(entry => entry.id);
const same = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);

// ---- the comparison itself ----
{
	const base = {
		checks: [
			{ questionId: 'q-stays', title: 'Stays failing', pageIds: ['p1'] },
			{ questionId: 'q-passes', title: 'Now passes', pageIds: ['p1'] },
			{ questionId: 'q-na', title: 'Now not applicable', pageIds: [] },
			{ questionId: 'q-untested', title: 'Now could not test', pageIds: [] },
			{ questionId: 'q-cleared', title: 'Now unanswered', pageIds: [] },
			{ questionId: 'q-dropped', title: 'No longer in the question set', pageIds: [] },
		],
		findings: [
			{ findingId: 7, title: 'Removed finding', pageIds: ['p1'], criteria: ['1.1.1'] },
			{ findingId: 8, title: 'Old wording', pageIds: ['p1'], criteria: ['1.4.3'] },
		],
	};
	const current = {
		checks: [
			{ questionId: 'q-stays', title: 'Stays failing, reworded', pageIds: ['p2'] },
			{ questionId: 'q-new', title: 'Fails for the first time', pageIds: ['p3'] },
		],
		findings: [
			{ findingId: 8, title: 'New wording', pageIds: ['p2', 'p3'], criteria: ['1.4.3'] },
			{ findingId: 12, title: 'Logged this year', pageIds: ['p1'], criteria: ['2.4.7'] },
		],
	};
	const states = { 'q-stays': 'fail', 'q-passes': 'pass', 'q-na': 'na', 'q-untested': 'untested', 'q-dropped': 'unknown' };
	const reasons = { 'q-untested': 'No test account was available' };
	const result = ReportDocument.compareRetestIssues(base, current, states, reasons);

	assert(same(ids(result.fixed), ['q-passes', 'q-na']),
		'a check now passing or not applicable is fixed', JSON.stringify(ids(result.fixed)));
	assert(same(ids(result.stillFailing), ['q-stays', 8]),
		'a check and a finding failing in both audits are still failing', JSON.stringify(ids(result.stillFailing)));
	assert(same(result.stillFailing.map(entry => [entry.title, entry.pageIds]), [['Stays failing, reworded', ['p2']], ['New wording', ['p2', 'p3']]]),
		'a still-failing issue carries this year\'s title and pages');
	assert(same(ids(result.newIssues), ['q-new', 12]),
		'a check and a finding failing only this year are new', JSON.stringify(ids(result.newIssues)));
	assert(same(result.notRetested.map(entry => [entry.id, entry.state]), [['q-untested', 'untested'], ['q-cleared', 'unanswered'], ['q-dropped', 'unknown'], [7, 'carried']]),
		'a check now "Could not test", unanswered or outside the question set, and a removed finding, are not retested', JSON.stringify(result.notRetested));
	assert(result.notRetested[0].reason === 'No test account was available',
		'a check that could not be tested keeps its reason');
	assert(same(result.counts, { fixed: 2, stillFailing: 2, newIssues: 2, notRetested: 4 }),
		'the counts match the lists', JSON.stringify(result.counts));

	const empty = ReportDocument.compareRetestIssues({ checks: [], findings: [] }, { checks: [], findings: [] }, {});
	assert(same(empty.counts, { fixed: 0, stillFailing: 0, newIssues: 0, notRetested: 0 }),
		'two audits with no issues compare as no change');
}

// ---- through the report, from an audit's own answers ----

function criteriaSnapshot() {
	const snap = {};
	Object.values(bank.checklistConfig || {}).forEach(questions => questions.forEach(q => {
		if (!q.id) return;
		snap[q.id] = { text: q.text || '', reportPrompt: q.reportPrompt || '', failOn: q.failOn || '' };
		if (q.subQuestion) snap[q.subQuestion.id] = { text: q.subQuestion.text || '', reportPrompt: q.subQuestion.reportPrompt || '', failOn: q.subQuestion.failOn || '' };
	}));
	return snap;
}

function lastYear() {
	return {
		projectDetails: { 'project-title': 'Invented service', 'audit-date': '2025-03-04', browsers: ['Chrome'] },
		criteriaSnapshot: criteriaSnapshot(),
		samplePages: [{ id: 'home', name: 'Home' }, { id: 'form', name: 'Contact form' }],
		checklist: {
			'q-p1-alttext-exists': { answer: 'no', pages: ['home'] },
			'q-p2-keyboard-access': { answer: 'no', pages: ['form'] },
			'q-p1-text-contrast': { answer: 'no', pages: ['home'] },
		},
		findings: [
			{ id: 3, section: 'p1-automated', tool: 'Auditpad Scanner', description: 'A form field has no label. It sits in the footer.', pages: ['form'], wcagCriteria: [{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' }] },
		],
	};
}

{
	const audit = lastYear();
	const pass = 'q-p2-error-identification';
	const fail = 'q-p1-text-contrast';
	audit.checklist[pass] = { answer: 'yes', passResult: 'Invented earlier pass evidence.' };
	audit.retest = { copiedAnswers: [pass, fail], baseIssues: ReportDocument.retestIssueSnapshot(audit) };
	audit.criterionCoverage = StatementData.deriveCoverage(audit);
	const composer = ReportDocument.createComposer(audit);
	const copy = ReportDocument.REPORT_COPY;
	const warning = copy.not_checked_again;
	const row = audit.criterionCoverage.criteria.find(item => item.questionIds.includes(pass));
	assert(row && row.passingChecks === 0 && row.status === 'not-retested', 'a copied Yes supplies no passing criterion evidence');
	assert(!!warning && composer.checkLines(pass).some(line => line.includes(warning))
		&& !composer.checkLines(pass).join(' ').includes(audit.checklist[pass].passResult),
		'the shared HTML and Word content replaces the copied pass with its retest status');
	assert(composer.answerState(fail) === 'fail' && !!warning && composer.checkLines(fail).some(line => line.includes(warning)),
		'the shared report content keeps the historical failure with its retest status');
	const acr = require('../../app/report-acr').buildAcr(audit);
	const rows = acr.tables.flatMap(table => table.rows);
	const acrPass = rows.find(entry => entry.criterion === '3.3.1');
	const acrFail = rows.find(entry => entry.criterion === '1.4.3');
	assert(acrPass.conformance === 'not-evaluated' && acrPass.remarks.includes(warning)
		&& acrFail.conformance !== 'supports' && acrFail.remarks.toLowerCase().includes(warning.toLowerCase()),
		'the conformance report explains both historical results');
	const openAcr = require('../../app/report-openacr').buildOpenAcr(acr, { email: 'auditor@example.invalid' });
	assert(openAcr.includes(warning) && openAcr.includes(warning.toLowerCase()), 'the conformance remarks travel in OpenACR');
	const method = require('../../app/workbench-method');
	const exported = require('../../app/workbench-exports-method').buildEarl(audit, {
		coverageRows: audit.criterionCoverage.criteria,
		failures: method.collectFailures(audit, { failOn: id => audit.criteriaSnapshot[id]?.failOn, criteriaFor: bank.failingCriteriaFor }),
	});
	const earlPass = exported.auditSample.find(entry => entry.test.id === 'WCAG22:error-identification');
	const earlFail = exported.auditSample.filter(entry => entry.test.id === 'WCAG22:contrast-minimum');
	assert(earlPass?.result.outcome.id === 'earl:untested' && !earlPass.result.date && earlPass.result.description.includes(warning),
		'EARL does not issue a dated pass for a copied answer');
	assert(earlFail.length === 2 && earlFail.every(entry => entry.result.outcome.id === 'earl:failed'
		&& !entry.result.date && entry.result.description.includes(warning)),
		'EARL marks the criterion and page failures as historical');
	const statement = StatementData.deriveStatementData(audit);
	assert(statement.openCriteria.some(entry => entry.criterion === '3.3.1')
		&& statement.issues.some(issue => issue.carriedFailure && issue.criteria.some(entry => entry.criterion === '1.4.3')),
		'the statement keeps the copied pass open and marks the carried failure');
	audit.retest.recheckedIssues = { checks: [pass, fail] };
	const confirmed = ReportDocument.createComposer(audit);
	assert(confirmed.answerState(pass) === 'pass' && confirmed.checkLines(pass).join(' ').includes(audit.checklist[pass].passResult),
		'confirming Yes restores the passing result and its evidence');
}

{
	const base = lastYear();
	const snapshot = ReportDocument.retestIssueSnapshot(base);
	assert(same(snapshot.checks.map(entry => entry.questionId).sort(), ['q-p1-alttext-exists', 'q-p1-text-contrast', 'q-p2-keyboard-access']),
		'the snapshot records each failing check by question id', JSON.stringify(snapshot.checks));
	assert(snapshot.checks.every(entry => entry.title && entry.title !== entry.questionId),
		'each recorded check carries the label the report prints over it');
	assert(same(snapshot.findings.map(entry => [entry.findingId, entry.pageIds, entry.criteria]), [[3, ['form'], ['1.3.1']]]),
		'the snapshot records each finding by id with its pages and criteria', JSON.stringify(snapshot.findings));

	const thisYear = lastYear();
	thisYear.retest = { baseAuditDate: '2025-03-04', baseFailingCriteria: [], baseIssues: snapshot };
	thisYear.checklist['q-p1-alttext-exists'] = { answer: 'yes' };
	thisYear.checklist['q-p2-keyboard-access'] = { answer: 'untested', untestedReason: 'The form was offline' };
	thisYear.checklist['q-p5-page-language'] = { answer: 'no', pages: ['home'] };

	// Last year's answers carry over, so an unchanged failing answer or
	// finding is no record that anyone checked it again.
	const untouched = ReportDocument.retestIssueComparison(thisYear);
	assert(same(untouched.stillFailing, []) && same(untouched.notRetested.filter(entry => entry.state === 'carried').map(entry => entry.id), ['q-p1-text-contrast', 3]),
		'a carried-over check and finding are not retested until they are checked again', JSON.stringify(untouched));
	const criteriaOf = data => {
		const { stillFailing, notRetested } = StatementData.deriveRetestComparison(data);
		return [stillFailing, notRetested].map(list => list.map(entry => entry.criterion).includes('1.4.3'));
	};
	const baseFailingCriteria = [{ criterion: '1.4.3', name: '1.4.3 Contrast (Minimum)' }];
	const statementAudit = { ...thisYear, retest: { ...thisYear.retest, baseFailingCriteria } };
	assert(same(criteriaOf(statementAudit), [false, true]), 'nor does the statement say its criterion still fails');
	const withRetest = (changes, retest = {}) => ({ ...statementAudit, ...changes, retest: { ...statementAudit.retest, ...retest } });
	const contrast = answer => ({ checklist: { ...thisYear.checklist, 'q-p1-text-contrast': { answer: 'no', pages: ['home'], ...answer } } });
	for (const [how, data] of [
		['confirmed by the auditor', withRetest({}, { recheckedIssues: { checks: ['q-p1-text-contrast'] } })],
		['observed again', withRetest(contrast({ observed: 'The new footer text is too pale.' }))],
		['found on another page', withRetest(contrast({ pages: ['home', 'form'] }))],
	]) {
		assert(same(ids(ReportDocument.retestIssueComparison(data).stillFailing), ['q-p1-text-contrast']) && same(criteriaOf(data), [true, false]),
			`a carried-over check ${how} is still failing, in the report and the statement`);
	}

	thisYear.retest.recheckedIssues = { checks: ['q-p1-text-contrast'], findings: ['3'] };
	const c = ReportDocument.retestIssueComparison(thisYear);
	assert(same(ids(c.fixed), ['q-p1-alttext-exists']), 'a check answered as passing this year is fixed', JSON.stringify(ids(c.fixed)));
	assert(same(ids(c.notRetested), ['q-p2-keyboard-access']) && c.notRetested[0].state === 'untested',
		'a check answered "Could not test" this year is not retested, not fixed', JSON.stringify(c.notRetested));
	assert(same(ids(c.stillFailing), ['q-p1-text-contrast', 3]), 'the carried-over check and finding, checked again, are still failing', JSON.stringify(ids(c.stillFailing)));
	assert(same(ids(c.newIssues), ['q-p5-page-language']), 'a check failing for the first time is new', JSON.stringify(ids(c.newIssues)));

	// The reports print only the comparison an export carries, so the
	// Workbench's and the Python generator's reports print one derivation.
	const now = new Date('2026-04-01T00:00:00Z');
	const heading = ReportDocument.REPORT_COPY.retest_heading;
	const headingsOf = data => ReportDocument.reportModel(data, { now }).sections.map(section => section.heading);
	assert(!headingsOf(thisYear).includes(heading), 'an audit carrying no comparison prints no comparison section');
	const carried = Object.assign({}, thisYear, { retestIssueComparison: c });
	const headings = headingsOf(carried);
	assert(headings.includes(heading)
		&& headings.indexOf(heading) === headings.indexOf(ReportDocument.REPORT_TEXT.headings.followUp) - 1,
		'the HTML report prints the carried comparison just before Areas to follow up', JSON.stringify(headings));
	const section = ReportDocument.createComposer(carried, { images: 'sources' }).retestChanges();
	assert(same(section.groups.map(group => group.items.length), [1, 2, 1, 1]),
		'each group lists one line per compared issue', JSON.stringify(section.groups));

	const withoutIssues = lastYear();
	withoutIssues.retest = { baseAuditDate: '2025-03-04', baseFailingCriteria: [] };
	assert(ReportDocument.retestIssueComparison(withoutIssues) === null,
		'a retest that did not record last year\'s issues derives no comparison');
	assert(same(ReportDocument.reportModel(withoutIssues, { now }), ReportDocument.reportModel(lastYear(), { now })),
		'a retest that did not record last year\'s issues prints the report it printed before');
}

// ---- the auditor confirms an issue in the Workbench ----
{
	const audit = lastYear();
	audit.retest = { baseFailingCriteria: [], baseIssues: ReportDocument.retestIssueSnapshot(audit) };
	const { window, document, close } = bootWorkbench({ beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(audit)); } });
	const waiting = () => [...document.querySelectorAll('#retest-delta-strip [data-recheck-id]')].map(button => button.dataset.recheckId);
	const before = waiting();
	assert(before.length === 4, 'each carried-over issue can be confirmed', JSON.stringify(before));
	document.querySelector('#retest-delta-strip [data-recheck-id="3"]')?.click();
	const saved = JSON.parse(window.localStorage.getItem('a11yAuditData')).retest.recheckedIssues;
	assert(waiting().length === 3 && same(saved, { findings: ['3'] }), 'confirming one saves it and leaves the rest waiting', JSON.stringify(saved));
	assert(document.querySelector('#retest-delta-strip').contains(document.activeElement), 'focus stays in the list');
	document.querySelector('.undo-toast-undo').click();
	assert(waiting().length === 4, 'the confirmation can be undone');
	close();
}

if (failures) {
	console.error(`\n${failures} failure(s)`);
	process.exit(1);
}
console.log('\nAll retest issue comparison checks passed.');
process.exit(0);
