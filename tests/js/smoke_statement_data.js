// Focused smoke test for the statement data derivation.
// Proves: failing WCAG criteria derive from automated findings (including
// legacy single-criterion findings) and from failing checklist answers via
// the shared criterion ↔ question mapping; both sources merge under one
// criterion; failing practice checks with no mapping are listed separately
// and never enter the criteria list; the not-assessed list names exactly
// the catalogue criteria with no checklist question; and results sort in
// ascending criterion order.
//
// Run: node tests/js/smoke_statement_data.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FettleStatementData = require(path.join(ROOT, 'app', 'statement-data.js'));

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const audit = {
	findings: [
		{
			id: 1, section: 'p1-automated', tool: 'Auditpad Scanner',
			description: 'Images do not have a text alternative.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		},
		{
			id: 2, section: 'p1-automated', tool: 'WAVE',
			description: 'Very low contrast between text and background.',
			wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)',
		},
		{
			id: 3, section: 'p1-automated', tool: 'Auditpad Scanner',
			description: 'Images do not have a text alternative.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		},
		{ id: 5, section: 'p1-automated', wcag: '1.4.11', description: 'Error text fails contrast against the page background.' },
		{ id: 4, section: 'p2-keyboard', description: 'Manual finding outside the automated section.', wcagCriteria: [{ wcag: '2.1.1' }] },
	],
	checklist: {
		// Failing, mapped to 1.4.3 with a separate finding on 1.4.11.
		'q-p2-error-contrast': { answer: 'no', reportText: 'Error text fails contrast against the page background.' },
		// Failing, mapped to 1.4.4 only.
		'q-p3-resize-200': { answer: 'no' },
		// Failing practice check with no criterion mapping.
		'q-p3-os-magnifier': { answer: 'no', reportText: 'Content was lost at high magnifier levels.' },
		// Passing answers never derive anything.
		'q-p2-keyboard-access': { answer: 'yes' },
		'q-p2-focus-visible': { answer: 'yes' },
		// N/A answers never derive anything.
		'q-p2-time-limits': { answer: 'na' },
	},
};

const data = FettleStatementData.deriveStatementData(audit);
const codes = data.failingCriteria.map(entry => entry.criterion);

assert(JSON.stringify(codes) === JSON.stringify(['1.1.1', '1.4.3', '1.4.4', '1.4.11']),
	'failing criteria derive from both sources and sort in ascending criterion order');

const nonText = data.failingCriteria.find(entry => entry.criterion === '1.1.1');
assert(nonText.name === '1.1.1 Non-text Content', 'criterion names come from the WCAG catalogue');
assert(nonText.automated.length === 1, 'duplicate automated descriptions collapse to one');

const contrast = data.failingCriteria.find(entry => entry.criterion === '1.4.3');
assert(contrast.automated.length === 1 && contrast.manual.length === 1
	&& contrast.manual[0].questionId === 'q-p2-error-contrast'
	&& contrast.manual[0].reportText.includes('fails contrast'),
	'automated and manual evidence merge under one criterion with the auditor prose attached');

const resize = data.failingCriteria.find(entry => entry.criterion === '1.4.4');
assert(resize.automated.length === 0 && resize.manual.length === 1,
	'a manual-only failure still derives its criterion');

assert(!codes.includes('2.1.1'), 'findings outside the automated section do not derive criteria');

assert(data.unmappedFailingChecks.length === 1 && data.unmappedFailingChecks[0].questionId === 'q-p3-os-magnifier',
	'a failing practice check with no mapping is listed separately');

const notAssessed = data.notAssessedCriteria.map(entry => entry.criterion);
assert(JSON.stringify(notAssessed) === JSON.stringify(['1.4.13']),
	'the statement records the criterion with no check');

assert(data.counts.failingCriteria === 4 && data.counts.unmappedFailingChecks === 1 && data.counts.notAssessedCriteria === 1,
	'the counts summarise the three lists');

// The follow-up is asked only while its parent is answered no. An answer
// left behind after the parent changes to yes reports nothing.
const followUpFailures = parentAnswer => FettleStatementData.deriveStatementData({
	checklist: {
		'q-p1-links-meaningful': { answer: parentAnswer },
		'q-p1-links-underlined': { answer: 'no', reportText: 'Links in the footer had no underline.' },
	},
}).unmappedFailingChecks.map(record => record.questionId);
assert(JSON.stringify(followUpFailures('no')) === JSON.stringify(['q-p1-links-underlined']),
	'a failing follow-up is listed while its parent opens it');
assert(followUpFailures('yes').length === 0,
	'a follow-up answer its parent has closed is not listed as failing');

const empty = FettleStatementData.deriveStatementData({});
assert(empty.failingCriteria.length === 0 && empty.unmappedFailingChecks.length === 0,
	'an empty audit derives no failures');

assert(data.retestComparison === null && empty.retestComparison === null,
	'an audit without the retest layer derives no comparison');

// The changed-since-last-year comparison: the retest layer's snapshot of
// last year's failing criteria against the current derivation. This year
// the audit above fails 1.1.1, 1.4.3, 1.4.4, 1.4.11; last year it failed
// 1.4.3, 1.4.4 and 2.4.7. This year's 2.4.7 check passes, so 2.4.7 is
// fixed, and 1.1.1 and 1.4.11 are new.
const retestAudit = {
	...audit,
	retest: {
		baseFileName: 'last-year.json',
		baseExportedAt: '2025-07-01T09:00:00.000Z',
		baseAuditDate: '2025-06-12',
		startedAt: '2026-07-01T09:00:00.000Z',
		baseFailingCriteria: [
			{ criterion: '2.4.7', name: '' },
			{ criterion: '1.4.3', name: '1.4.3 Contrast (Minimum)' },
			{ criterion: '1.4.4', name: '1.4.4 Resize Text' },
		],
	},
};
const comparison = FettleStatementData.deriveStatementData(retestAudit).retestComparison;
assert(!!comparison, 'a retest audit derives the comparison inside the statement data');
assert(JSON.stringify(comparison.newlyFailing.map(entry => entry.criterion)) === JSON.stringify(['1.1.1', '1.4.11']),
	'criteria failing now but not last year are newly failing');
assert(JSON.stringify(comparison.stillFailing.map(entry => entry.criterion)) === JSON.stringify(['1.4.3', '1.4.4']),
	'criteria failing both years are still failing');
assert(JSON.stringify(comparison.fixed.map(entry => entry.criterion)) === JSON.stringify(['2.4.7'])
	&& comparison.notRetested.length === 0,
	'criteria failing last year that pass now are fixed');
const { 'q-p2-focus-visible': focusAnswer, ...withoutFocusAnswer } = audit.checklist;
[
	['with no answer', undefined, 'notRetested'],
	['that could not be tested', { answer: 'untested', untestedReason: 'The keyboard was not available.' }, 'notRetested'],
	['now not applicable', { answer: 'na' }, 'fixed'],
].forEach(([label, answer, expected]) => {
	const read = FettleStatementData.deriveStatementData({
		...retestAudit, checklist: answer ? { ...withoutFocusAnswer, 'q-p2-focus-visible': answer } : withoutFocusAnswer,
	}).retestComparison;
	const listed = name => read[name].some(entry => entry.criterion === '2.4.7');
	assert(listed(expected) && !listed(expected === 'fixed' ? 'notRetested' : 'fixed'),
		`last year's failure ${label} reads as ${expected}`);
});
assert(comparison.fixed[0].name === '2.4.7 Focus Visible',
	'a snapshot entry without a name falls back to the WCAG catalogue');
assert(comparison.counts.newlyFailing === 2 && comparison.counts.fixed === 1 && comparison.counts.stillFailing === 2,
	'the comparison counts summarise the three lists');
assert(comparison.baseAuditDate === '2025-06-12' && comparison.baseFileName === 'last-year.json',
	'the comparison carries the base provenance for display');
const direct = FettleStatementData.deriveRetestComparison(retestAudit);
assert(JSON.stringify(direct) === JSON.stringify(comparison),
	'the direct derivation matches the one embedded in the statement data');

// The statement changelog: entries frozen by earlier retests plus this
// retest's live entry from the comparison.
const changelogAudit = {
	...retestAudit,
	statement: {
		reviewedDate: '2026-07-28',
		changelog: [
			{ date: '2025-06-12', fixed: [{ criterion: '1.2.2' }], newlyFailing: [], stillFailing: 3 },
		],
	},
};
const changelog = FettleStatementData.deriveStatementData(changelogAudit).changelog;
assert(changelog.length === 2, "stored changelog entries precede this retest's live entry");
assert(changelog[0].date === '2025-06-12' && changelog[0].fixed[0].name === '1.2.2 Captions (Prerecorded)' && changelog[0].stillFailing === 3,
	'stored entries normalise and name their criteria from the catalogue');
assert(changelog[1].date === '2026-07-28'
	&& JSON.stringify(changelog[1].fixed.map(entry => entry.criterion)) === JSON.stringify(['2.4.7'])
	&& JSON.stringify(changelog[1].newlyFailing.map(entry => entry.criterion)) === JSON.stringify(['1.1.1', '1.4.11'])
	&& changelog[1].stillFailing === 2,
	"the live entry carries this retest's comparison, dated by the reviewed date");
assert(FettleStatementData.deriveStatementData(audit).changelog.length === 0,
	'an audit with no retest and no stored entries has no changelog');

// The statement's issue list: one entry per distinct description with every
// criterion it fails beneath it, read by the page, the Word document and the
// Workbench alike.
const issueShape = data.issues.map(issue => [issue.key, issue.criteria.map(entry => entry.criterion).join(' ')]);
assert(JSON.stringify(issueShape) === JSON.stringify([
	['finding:1', '1.1.1'],
	['check:q-p2-error-contrast', '1.4.3 1.4.11'],
	['finding:2', '1.4.3'],
	['criterion:1.4.4', '1.4.4'],
]), 'each distinct description is one issue, keyed by its first source, with its criteria in ascending order');
assert(JSON.stringify(data.issues[0].sourceKeys) === JSON.stringify(['finding:1', 'finding:3']),
	'findings sharing one description are one issue that names every source');
assert(data.issues[3].placeholder === true && data.issues[3].description === '' && data.issues[3].sourceKeys.length === 0,
	'a failing criterion with no description keeps a placeholder issue of its own');
assert(data.issues.every(issue => issue.untickedCriteria.length === 0 && issue.planSentences.length === 0 && !('plan' in issue))
	&& data.counts.untickedCriteria === 0 && data.counts.auditFailingCriteria === 4,
	'with nothing unticked and no plan recorded, every issue lists all its criteria and prints nothing about a fix');

// Unticking a criterion for one issue takes it out of what the statement
// lists and leaves what the audit records as failing untouched.
const unticked = FettleStatementData.deriveStatementData({
	...audit,
	statement: { criteriaExclusions: { 'check:q-p2-error-contrast': ['1.4.3'], 'finding:5': ['1.4.11'], 'finding:9': [], 'finding:2': 'not a list' } },
});
const contrastIssue = unticked.issues.find(issue => issue.key === 'check:q-p2-error-contrast');
assert(contrastIssue.criteria.length === 0
	&& JSON.stringify(contrastIssue.untickedCriteria.map(entry => entry.criterion)) === JSON.stringify(['1.4.3', '1.4.11'])
	&& contrastIssue.description.includes('fails contrast'),
	'an issue with every criterion unticked keeps its description and lists no criterion');
assert(JSON.stringify(unticked.failingCriteria.map(entry => entry.criterion)) === JSON.stringify(['1.1.1', '1.4.3', '1.4.4']),
	'a criterion unticked for its only source leaves the statement, and one another source still fails stays');
assert(unticked.failingCriteria.find(entry => entry.criterion === '1.4.3').manual.length === 0
	&& unticked.failingCriteria.find(entry => entry.criterion === '1.4.3').automated.length === 1,
	'the criterion that stays carries only the sources that still list it');
assert(JSON.stringify(unticked.auditFailingCriteria.map(entry => entry.criterion)) === JSON.stringify(['1.1.1', '1.4.3', '1.4.4', '1.4.11'])
	&& unticked.counts.auditFailingCriteria === 4 && unticked.counts.failingCriteria === 3 && unticked.counts.untickedCriteria === 2,
	'the audit still records every criterion as failing, and the counts say how many were unticked');
const untickedRetest = FettleStatementData.deriveStatementData({
	...retestAudit,
	statement: { criteriaExclusions: { 'finding:5': ['1.4.11'] } },
}).retestComparison;
assert(JSON.stringify(untickedRetest) === JSON.stringify(comparison),
	'unticking a criterion changes nothing in the comparison with last year, so it never reads as fixed');

// The optional plan against an issue.
const planned = FettleStatementData.deriveStatementData({
	...audit,
	statement: {
		issuePlans: {
			'finding:3': { plannedFix: ' the end of March 2027 ', controlledBy: 'supplier' },
			'check:q-p2-error-contrast': { plannedFix: 'June 2027', controlledBy: 'shared', sentence: 'We plan to darken the error text by June 2027.' },
			'finding:2': { controlledBy: 'somebody else' },
		},
	},
}).issues;
assert(JSON.stringify(planned[0].planSentences) === JSON.stringify(['We plan to fix this by the end of March 2027.', 'This fix depends on our supplier.'])
	&& planned[0].plan.plannedFix === 'the end of March 2027',
	'a plan stored against any source of an issue is read, with the date used exactly as typed');
assert(JSON.stringify(planned[1].planSentences) === JSON.stringify(['We plan to darken the error text by June 2027.']),
	'a sentence written for the plan stands in place of the fixed ones');
assert(planned[2].planSentences.length === 0 && !('plan' in planned[2]),
	'a controller outside the known list is read as not recorded');
assert(JSON.stringify(FettleStatementData.issuePlanSentences({ plannedFix: '', controlledBy: 'shared', sentence: '' })) === JSON.stringify(['This fix depends on us and on our supplier.'])
	&& FettleStatementData.issuePlanSentences({ plannedFix: '', controlledBy: 'organisation', sentence: '' }).length === 0
	&& FettleStatementData.issuePlanSentences(null).length === 0,
	'a fix the organisation controls adds no sentence about who it depends on');
assert(JSON.stringify(FettleStatementData.FIX_CONTROLLERS) === JSON.stringify(['organisation', 'supplier', 'shared']),
	'the controllers of a fix are the organisation, the supplier, or both');

// A failing check that only bears on a criterion proves no failure of it, so
// the auditor is told about it, with its planned fix, until a result is set.
{
	const related = {
		checklist: { 'q-p5-pdf-accessible': { answer: 'no', reportText: 'The hire terms are a scan.' } },
		statement: { issuePlans: { 'check:q-p5-pdf-accessible': { plannedFix: 'May 2027' } } },
	};
	const read = (result, source = related) => FettleStatementData.deriveStatementData(result ? { ...source, criterionResults: { '1.3.1': { result, reason: 'The scan has no structure.' } } } : source);
	const waiting = read();
	assert(waiting.failingCriteria.length === 0 && waiting.relatedFailingChecks.length === 1
		&& waiting.relatedFailingChecks[0].criteria[0].criterion === '1.3.1' && waiting.relatedFailingChecks[0].plan.plannedFix === 'May 2027',
		'a failing check that decides no criterion waits for the auditor with its planned fix, and fails nothing');
	const failed = read('fail');
	assert(!failed.relatedFailingChecks.length && failed.issues.length === 1 && failed.issues[0].plan?.plannedFix === 'May 2027',
		'setting its criterion to fail lists the problem with the fix planned for it');
	assert(!read('pass').relatedFailingChecks.length, 'setting its criterion to pass settles it');
	const cleared = read('fail', { ...related, statement: { issuePlans: { ...related.statement.issuePlans, 'criterion:1.3.1': {} } } });
	assert(failed.issues[0].inheritsPlan && !cleared.issues[0].plan && !cleared.issues[0].planSentences.length,
		'a plan the auditor cleared on the problem stays off the statement');
}

// why-test: bug – clearing one problem's plan dropped another's once the two shared their wording
{
	const first = 'q-p5-pdf-accessible';
	const second = 'q-p4-landmarks';
	const merged = FettleStatementData.deriveStatementData({
		checklist: { [first]: { answer: 'no', reportText: 'A scan.' }, [second]: { answer: 'no', reportText: 'No landmarks.' } },
		criterionResults: Object.fromEntries(['1.3.1', '2.4.1'].map(code => [code, { result: 'fail', reason: 'The terms cannot be read.' }])),
		statement: { issuePlans: { [`check:${second}`]: { plannedFix: 'May 2027' }, 'criterion:1.3.1': {} } },
	}).issues;
	assert(merged.length === 1 && merged[0].plan?.plannedFix === 'May 2027', 'a plan cleared for one criterion leaves the other criterion\'s plan on their shared problem', merged);
}

// why-test: bug – a check bearing on two criteria left the list of open decisions once one was set to fail
{
	const check = 'q-p4-landmarks';
	const read = (results, statement = { issuePlans: { [`check:${check}`]: { plannedFix: 'May 2027' } } }) => FettleStatementData.deriveStatementData({
		checklist: { [check]: { answer: 'no', reportText: 'The page has no landmarks.' } }, statement,
		criterionResults: Object.fromEntries(Object.entries(results).map(([code, result]) => [code, { result, reason: `Decided for ${code}.` }])),
	});
	const waitingFor = derived => derived.relatedFailingChecks.map(entry => entry.criteria.map(({ criterion }) => criterion).join(' ')).join('; ');
	const plans = derived => derived.issues.concat(derived.relatedFailingChecks).filter(entry => entry.plan?.plannedFix === 'May 2027').length;
	assert(waitingFor(read({})) === '1.3.1 2.4.1', 'a check that bears on two criteria waits for both', waitingFor(read({})));
	const oneFails = read({ '1.3.1': 'fail' });
	assert(waitingFor(oneFails) === '2.4.1', 'and still waits for the other once one is set to fail', waitingFor(oneFails));
	assert(plans(oneFails) === 1 && oneFails.issues[0].plan, 'its planned fix is given once, with the problem listed');
	assert(plans(read({ '1.3.1': 'pass' })) === 1, 'the fix stays with the waiting check when no problem lists it');
	const unticked = read({ '1.3.1': 'fail' }, {
		issuePlans: { [`check:${check}`]: { plannedFix: 'May 2027' } }, criteriaExclusions: { 'criterion:1.3.1': ['1.3.1'] },
	});
	assert(unticked.relatedFailingChecks[0]?.plan?.plannedFix === 'May 2027', 'or when the problem is unticked');
	assert(!waitingFor(read({ '1.3.1': 'fail', '2.4.1': 'na' })), 'a result for every criterion settles it');
}

if (failures) {
	console.error(`${failures} statement-data smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll statement-data smoke checks passed.');
process.exit(0);
