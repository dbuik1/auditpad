// why-test: logic – what a retest copied from last year counts as checked only once the auditor confirms or changes it
// Proves: a criterion failed by hand last year is not retested in the report
// and in the statement until the auditor confirms it in the retest strip or
// changes it; a pass set by hand last year leaves the criterion open; a
// one-page sample last year does not hide a failure found on a page added
// this year; and the report and the statement give each criterion set by
// hand the same state.
//
// Run: node tests/js/smoke_retest_carried_evidence.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const AuditSchema = require('../../app/workbench-audit-schema.js');
const StatementData = require('../../app/statement-data.js');
const Method = require('../../app/workbench-method.js');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { completeAnswers } = require('./helpers/complete-checklist');
const { joinWords } = require('../../app/workbench-utils.js');
const { openFile } = require('./helpers/open-file');

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail === undefined ? '' : `\n       ${JSON.stringify(detail)}`)); failures++; }
}
const KEY = 'a11yAuditData';
const BY_HAND = '1.3.1';
const PASSED_BY_HAND = '2.1.1';

const lastYear = {
	projectDetails: { 'project-title': 'Invented service', 'audit-date': '2025-06', browsers: ['Chrome'], randomSampleNewContent: 'no', randomSampleNote: 'Nothing new last year.' },
	samplePages: [{ id: 'home', name: 'Home' }],
	checklist: { 'q-p1-text-contrast': { answer: 'no', pages: ['home'], observed: 'The footer text is too pale.' } },
	findings: [{ id: 3, section: 'p1-automated', wcag: '4.1.2', description: 'A button has no name.', pages: ['home'] }],
	followUpItems: [],
};
lastYear.criterionResults = {
	[BY_HAND]: { result: 'fail', reason: 'The tables have no headers.', setAt: '2025-06-12T00:00:00Z', basis: StatementData.criterionBasis(lastYear, BY_HAND) },
	[PASSED_BY_HAND]: { result: 'pass', reason: 'The keyboard test covered every page.', setAt: '2025-06-12T00:00:00Z', basis: StatementData.criterionBasis(lastYear, PASSED_BY_HAND) },
};

const boot = audit => bootWorkbench({ beforeScripts(win) { win.localStorage.setItem(KEY, JSON.stringify(audit)); } });
const saved = window => JSON.parse(window.localStorage.getItem(KEY));

/* The audit a retest started in the Workbench from last year's export saves. */
async function startRetest(base) {
	const { window, document, close } = boot({ projectDetails: {}, samplePages: [], checklist: {}, findings: [], followUpItems: [] });
	await openFile(window, JSON.stringify(AuditSchema.create(base, { exportedAt: '2025-07-01T09:00:00.000Z' })), { from: 'retest', name: 'last-year.json' });
	const until = async ready => { for (let i = 0; i < 300 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 10)); };
	const confirm = () => document.querySelector('.app-confirm-overlay [data-act="confirm"]');
	await until(confirm);
	confirm().click();
	await until(() => saved(window).retest);
	const retest = saved(window);
	close();
	return retest;
}

(async () => {
	const retest = await startRetest(lastYear);
	assert(retest.retest && retest.criterionResults[BY_HAND].result === 'fail', 'the retest carries last year\'s results over');

	const criteriaIn = audit => {
		const { stillFailing, notRetested, fixed, newlyFailing } = StatementData.deriveRetestComparison(audit);
		return Object.fromEntries(Object.entries({ stillFailing, notRetested, fixed, newlyFailing })
			.flatMap(([state, list]) => list.map(entry => [entry.criterion, state])));
	};
	assert(criteriaIn(retest)[BY_HAND] === 'notRetested', 'a result copied over is not retested', criteriaIn(retest));
	const intact = { ...retest, criterionResults: lastYear.criterionResults };
	assert(criteriaIn(intact)[BY_HAND] === 'notRetested', 'nor is one copied over with its evidence basis intact', criteriaIn(intact));

	const derived = StatementData.deriveStatementData(retest);
	assert(derived.openCriteria.some(entry => entry.criterion === PASSED_BY_HAND), 'a pass copied over leaves its criterion open in the statement');
	const passRow = StatementData.deriveCoverage(retest).criteria.filter(row => row.criterion === PASSED_BY_HAND);
	assert(Method.deriveConformanceLevel(passRow).outcome === 'undetermined', 'and in the conformance level');

	// No other output counts that pass as this year's result.
	const Report = require('../../app/report-document.js');
	const outcomes = audit => {
		const coverage = StatementData.deriveCoverage(audit);
		const row = Report.createComposer({ ...audit, criterionCoverage: coverage }, { images: 'sources' }).conformanceRows()
			.find(([name]) => name.includes(PASSED_BY_HAND));
		const level = require('../../app/report-acr.js').buildAcr({ ...audit, criterionCoverage: coverage }, { generationDate: '2026-06-01' })
			.tables.flatMap(table => table.rows).find(entry => entry.criterion === PASSED_BY_HAND);
		const assertion = require('../../app/workbench-exports-method.js').buildEarl(audit, { coverageRows: coverage.criteria, now: new Date('2026-06-01') })
			.auditSample.find(entry => JSON.stringify(entry.test).includes('keyboard'));
		return { word: JSON.stringify(row[1]), acr: [level.conformance, level.remarks], earl: JSON.stringify(assertion.result) };
	};
	const open = outcomes(retest);
	assert(!/Pass|every page/.test(open.word), 'the report prints no pass and no reason for it', open.word);
	assert(open.acr[0] === 'not-evaluated' && !open.acr[1].includes('every page'), 'the conformance report does not say it supports the criterion', open.acr);
	assert(!/passed|every page/.test(open.earl), 'the EARL results do not say it passed', open.earl);

	// Last year's pass hides nothing found since.
	const fresh = { ...retest, findings: [...retest.findings, { id: 88, section: 'p1-automated', wcag: PASSED_BY_HAND, wcagCriteria: [{ wcag: PASSED_BY_HAND }], description: 'A menu ignores the keyboard.', pages: ['home'] }] };
	const freshOut = outcomes(fresh);
	assert(StatementData.deriveStatementData(fresh).failingCriteria.some(entry => entry.criterion === PASSED_BY_HAND) && criteriaIn(fresh)[PASSED_BY_HAND] === 'newlyFailing',
		'the statement lists a failure found since on a criterion last year passed', criteriaIn(fresh));
	assert(/Fail/.test(freshOut.word) && freshOut.acr[0] !== 'not-evaluated' && /failed/.test(freshOut.earl) && !/every page/.test(JSON.stringify(freshOut)),
		'so do the report, the conformance report and the EARL results, without last year\'s reason', freshOut);
	assert(Method.collectFailures(fresh, {}).some(record => record.id === '88' && record.criteria.includes(PASSED_BY_HAND)), 'and it counts on its page');
	const passConfirmed = { ...retest, criterionResults: { ...retest.criterionResults, [PASSED_BY_HAND]: {
		...retest.criterionResults[PASSED_BY_HAND], setAt: '2999-01-01T00:00:00Z', basis: StatementData.criterionBasis(retest, PASSED_BY_HAND) } } };
	const closed = outcomes(passConfirmed);
	assert(/Pass/.test(closed.word) && closed.acr[0] === 'supports' && /passed/.test(closed.earl), 'a confirmed pass prints as a pass in all three', closed);

	// A page picked at random this year has only last year's results behind it.
	const compare = (audit, answer) => Method.deriveRandomComparison({ ...audit,
		samplePages: [...audit.samplePages, { id: 'dice', name: 'Dice', selection: 'random' }], projectDetails: { ...audit.projectDetails, randomSampleNewContent: answer } },
	[], StatementData.deriveCoverage(audit).criteria.filter(row => row.criterion === PASSED_BY_HAND)).status;
	assert(compare(retest, 'no') === 'not-tested', 'a random page is not compared on last year\'s pass', compare(retest, 'no'));
	assert(compare(passConfirmed, '') === 'not-tested' && compare(passConfirmed, 'no') === 'consistent', 'it is compared once the pass is confirmed and the auditor has answered for this year\'s pages');
	// A failure last year's audit found on the page picked at random.
	const onDice = (audit, answer, extra = {}) => {
		const sampled = { ...audit, ...extra, samplePages: [...audit.samplePages, { id: 'dice', name: 'Dice', selection: 'random' }],
			projectDetails: { ...audit.projectDetails, randomSampleNewContent: answer } };
		const failures = [{ kind: 'finding', id: '3', siteWide: false, pageIds: ['dice'], criteria: ['4.1.2'] }];
		return Method.deriveRandomComparison(sampled, failures, StatementData.deriveCoverage(audit).criteria.filter(row => row.criterion === PASSED_BY_HAND));
	};
	const recheckedFinding = { retest: { ...passConfirmed.retest, recheckedIssues: { findings: ['3'] } } };
	assert(['', 'no'].every(answer => onDice(passConfirmed, answer).status === 'not-tested' && !onDice(passConfirmed, answer).newCriteria.length),
		'a failure copied over is not something this year\'s random page showed', onDice(passConfirmed, 'no'));
	assert(onDice(passConfirmed, '', recheckedFinding).status === 'not-tested', 'nor is one checked again before the auditor has answered for this year\'s pages');
	assert(onDice(passConfirmed, 'no', recheckedFinding).status === 'new-findings', 'it is once it was checked again and the auditor has answered', onDice(passConfirmed, 'no', recheckedFinding));
	// Last year's failure on a structured page, and this year's on the random one.
	const onEither = findings => Method.deriveRandomComparison({ ...passConfirmed, retest: { ...passConfirmed.retest, recheckedIssues: { findings } },
		samplePages: [...passConfirmed.samplePages, { id: 'dice', name: 'Dice', selection: 'random' }], projectDetails: { ...passConfirmed.projectDetails, randomSampleNewContent: 'no' } },
	[{ kind: 'finding', id: '3', siteWide: false, pageIds: ['home'], criteria: ['4.1.2'] }, { kind: 'finding', id: '90', siteWide: false, pageIds: ['dice'], criteria: ['4.1.2'] }],
	StatementData.deriveCoverage(passConfirmed).criteria.filter(row => row.criterion === PASSED_BY_HAND)).status;
	assert(onEither([]) === 'not-tested', 'a failure copied over on a structured page does not hide one found on the random page', onEither([]));
	assert(onEither(['3']) === 'consistent', 'the pages agree once it was checked again', onEither(['3']));

	const randomOnly = '2.1.2';
	const mixed = { ...passConfirmed,
		samplePages: [...passConfirmed.samplePages, { id: 'dice', name: 'Dice', selection: 'random' }],
		projectDetails: { ...passConfirmed.projectDetails, randomSampleNewContent: 'no' },
		findings: [...passConfirmed.findings,
			{ id: 91, section: 'p1-automated', wcag: '4.1.2', pages: ['dice'], description: 'The toggle has no name.' },
			{ id: 92, section: 'p1-automated', wcag: randomOnly, pages: ['dice'], description: 'The menu traps keyboard focus.' }],
	};
	const mixedContext = { failures: Method.collectFailures(mixed, {}), coverageRows: StatementData.deriveCoverage(mixed).criteria };
	const mixedResult = Method.deriveRandomComparison(mixed, mixedContext.failures, mixedContext.coverageRows);
	const mixedReport = Method.reportBlocks(mixed, mixedContext).outcomes.map(block => block.text);
	const mixedWorkbench = boot(mixed);
	const methodDetails = mixedWorkbench.document.querySelector('#fs-details details.method-record');
	const methodOpened = new Promise(resolve => methodDetails.addEventListener('toggle', resolve, { once: true }));
	methodDetails.open = true;
	await methodOpened;
	const mixedLine = methodDetails.querySelector('.method-comparison').textContent;
	const criterionName = mixedWorkbench.window.WorkbenchUtils.wcagCriteria.find(entry => entry.value === randomOnly).text;
	const { methodRecord: methodCopy, retestDelta, coverage: coverageCopy } = mixedWorkbench.window.WorkbenchCopy;
	const mixedActions = methodCopy.comparisonActions;
	const mixedPrompt = methodCopy.comparisonNext(joinWords([mixedActions.checks, mixedActions.results(coverageCopy.manual.edit), mixedActions.confirm(retestDelta)]));
	mixedWorkbench.close();
	assert(mixedResult.status === 'not-tested' && mixedResult.newCriteria.join() === randomOnly
		&& mixedReport.includes(Method.TEXT.comparison['not-tested']) && mixedReport.includes(Method.TEXT.newFindings(criterionName))
		&& mixedLine.includes(mixedPrompt) && mixedLine.includes(methodCopy.comparisonCriteria(criterionName)),
		'an open retest names a settled random-page criterion in the report and Workbench', { mixedResult, mixedReport, mixedLine });

	for (const reasons of [['checks'], ['content'], ['results'], ['confirm'], ['checks', 'content', 'results', 'confirm']]) {
		const complete = completeAnswers();
		Object.values(complete.criterionResults).forEach(result => { result.setAt = mixed.retest.startedAt; });
		if (reasons.includes('results')) Object.values(complete.criterionResults)[0].setAt = '2000-01-01T00:00:00Z';
		if (reasons.includes('checks')) delete complete.checklist['q-p1-alttext-exists'];
		const { window, document, close } = boot({
			...mixed, ...complete,
			findings: mixed.findings.filter(f => f.id !== 92),
			retest: { ...mixed.retest, recheckedIssues: {
				checks: mixed.retest.copiedAnswers.filter(id => complete.checklist[id]?.answer),
				findings: reasons.includes('confirm') ? [] : ['3'],
			} },
			projectDetails: { ...mixed.projectDetails, randomSampleNewContent: reasons.includes('content') ? '' : 'no' },
		});
		try {
			const details = document.querySelector('#fs-details details.method-record');
			const opened = new Promise(resolve => details.addEventListener('toggle', resolve, { once: true }));
			details.open = true;
			await opened;
			const line = details.querySelector('.method-comparison').textContent;
			const { methodRecord, retestDelta, coverage } = window.WorkbenchCopy;
			const { checks, content, results, confirm } = methodRecord.comparisonActions;
			const actions = { checks, content, results: results(coverage.manual.edit), confirm: confirm(retestDelta) };
			const expected = methodRecord.comparisonNext(joinWords(reasons.map(reason => actions[reason])));
			assert(line === expected, `the comparison asks only for ${joinWords(reasons)}`, line);
		} finally {
			close();
		}
	}

	// A scan begun after the retest started reports last year's finding again.
	const scannedAgain = startedAt => ({ ...retest, scannerRuns: [{ runKey: 'run-new', startedAt }],
		findings: [{ ...retest.findings[0], scannerProvenance: { runKey: 'run-old', runs: [{ runKey: 'run-new' }] } }] });
	assert(criteriaIn(scannedAgain('2999-01-01T00:00:00.000Z'))['4.1.2'] === 'stillFailing', 'a fresh scan that reports the finding again has checked it', criteriaIn(scannedAgain('2999-01-01T00:00:00.000Z')));
	assert(criteriaIn(scannedAgain('2025-06-12T00:00:00.000Z'))['4.1.2'] === 'notRetested', 'a scan from before the retest has not');
	assert(!retest.projectDetails.randomSampleNewContent && !retest.projectDetails.randomSampleNote, 'last year\'s answer about its random pages is not carried over');

	// The strip lists the same issues as the report's comparison.
	const { window, document, close } = boot(retest);
	const copy = window.WorkbenchCopy;
	const strip = () => document.querySelector('#retest-delta-strip');
	const button = () => strip().querySelector(`[data-recheck-kind="criterion"][data-recheck-id="${BY_HAND}"]`);
	const wordFor = () => [...strip().querySelectorAll('.status-row')].find(row => row.textContent.includes(BY_HAND))?.textContent || '';
	assert(!!button() && wordFor().includes(copy.retestDelta.statuses.notRetested), 'the retest strip lists the copied failure and offers to confirm it', strip().textContent.slice(0, 300));
	const coverage = () => document.querySelector(`.coverage-view [data-set-criterion="${BY_HAND}"]`).closest('li').textContent;
	assert(coverage().includes(copy.coverage.manual.carried), 'the coverage view says the result is carried over', coverage());
	const passBadge = document.querySelector(`.coverage-view [data-set-criterion="${PASSED_BY_HAND}"]`).closest('.status-row').textContent;
	assert(!passBadge.includes(copy.coverage.manual.options.pass) && passBadge.includes(copy.coverage.statuses['needs-decision']), 'and shows no pass for one that waits', passBadge);
	strip().querySelector(`[data-target*="${BY_HAND}"]`)?.click();
	const sheet = document.querySelector('.criterion-result-overlay');
	assert(!!sheet && sheet.textContent.includes(copy.coverage.manual.carried), 'its Open shows the result with what to do');
	sheet?.querySelector('[data-cancel]').click();

	button()?.click();
	assert(criteriaIn(saved(window))[BY_HAND] === 'stillFailing' && !button() && wordFor().includes(copy.retestDelta.statuses.stillFailing),
		'confirming it makes it still failing in the statement and in the strip', wordFor());
	assert(strip().contains(document.activeElement), 'focus stays in the strip');
	assert(!StatementData.deriveCoverage(saved(window)).criteria.find(row => row.criterion === BY_HAND).handSet.lookAgain, 'and nothing asks for it again');
	const confirmed = saved(window);
	document.querySelector('.undo-toast-undo').click();
	assert(!!button() && criteriaIn(saved(window))[BY_HAND] === 'notRetested', 'the confirmation can be undone');
	close();

	// Evidence that changes later does not turn this year's decision back
	// into last year's.
	const later = { ...confirmed, checklist: { ...confirmed.checklist, 'q-p4-heading-markup': { answer: 'no', pages: ['home'] } } };
	assert(criteriaIn(later)[BY_HAND] === 'stillFailing', 'a confirmed result stays this year\'s when an answer changes', criteriaIn(later));

	// Last year's sample was one page, so its scope reads as site-wide.
	const added = page => ({ ...retest, samplePages: [...retest.samplePages, { id: 'form', name: 'Form' }],
		checklist: { 'q-p1-text-contrast': { ...retest.checklist['q-p1-text-contrast'], pages: page } },
		findings: [{ ...retest.findings[0], pages: page }] });
	// The report prints each result set by hand in the statement's state.
	const printed = audit => {
		const comparison = Report.retestIssueComparison(audit, { statementComparison: StatementData.deriveRetestComparison(audit) });
		const section = Report.createComposer({ ...audit, retestIssueComparison: comparison }, { images: 'sources' }).retestChanges();
		return section.groups.find(group => group.items.some(item => item.includes(BY_HAND)))?.heading.replace(/ \(.*/, '');
	};
	const headingOf = key => Report.REPORT_COPY[key].replace(/ \(.*/, '');
	const setNow = result => ({ ...confirmed, criterionResults: { ...confirmed.criterionResults, [BY_HAND]: { ...confirmed.criterionResults[BY_HAND], result } } });
	for (const [how, audit, key] of [['copied over', retest, 'retest_not_retested'], ['confirmed', confirmed, 'retest_still_failing'], ['changed to a pass', setNow('pass'), 'retest_fixed']]) {
		assert(printed(audit) === headingOf(key), `the report lists a result ${how} where the statement does`, [printed(audit), criteriaIn(audit)[BY_HAND]]);
	}

	// A new finding under the same criterion does not show last year's was
	// checked again.
	const alsoNew = { ...retest, findings: [...retest.findings, { id: 77, section: 'p1-automated', wcag: BY_HAND, wcagCriteria: [{ wcag: BY_HAND }], description: 'A different table has no caption.', pages: ['home'] }] };
	assert(printed(alsoNew) === headingOf('retest_not_retested'), 'a result copied over stays not retested when a new finding fails its criterion', printed(alsoNew));

	const failing = audit => Report.retestIssueComparison(audit).stillFailing.map(entry => String(entry.id)).sort();
	const both = ['3', 'q-p1-text-contrast'];
	assert(failing(added(['home'])).length === 0, 'an added page alone confirms nothing', failing(added(['home'])));
	for (const [how, pages] of [['on the added page', ['home', 'form']], ['only on the added page', ['form']], ['site-wide', ['site-wide']]]) {
		const audit = added(pages);
		assert(JSON.stringify(failing(audit)) === JSON.stringify(both) && ['1.4.3', '4.1.2'].every(code => criteriaIn(audit)[code] === 'stillFailing'),
			`a failure found ${how} is still failing in the report and the statement`, [failing(audit), criteriaIn(audit)]);
	}

	// Marked site-wide last year and left as it was.
	const wide = await startRetest({ ...lastYear, checklist: { 'q-p1-text-contrast': { ...lastYear.checklist['q-p1-text-contrast'], pages: ['site-wide'] } } });
	wide.samplePages.push({ id: 'form', name: 'Form' });
	assert(!failing(wide).includes('q-p1-text-contrast'), 'an unchanged site-wide failure is not retested when a page is added');

	if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
	console.log('\nAll carried-over evidence checks passed.');
	process.exit(0);
})();
