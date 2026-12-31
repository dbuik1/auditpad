// Focused smoke test for the shared report-readiness contract.
process.on('uncaughtException', error => { console.error('UNCAUGHT:', error && error.stack || error); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const readiness = require(path.join(ROOT, 'app', 'report-readiness.js'));
const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'report-readiness-cases.json'), 'utf8'));
// The same cases drive report-kit/generate_report.py in
// tests/python/smoke_report_readiness.py, which holds the two in parity.
const imageCases = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'image-disclosure-cases.json'), 'utf8'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));

let failures = 0;
function assert(condition, message) {
	if (condition) console.log('  OK ' + message);
	else { console.error('  FAIL ' + message); failures++; }
}

console.log('Report readiness');
assert(readiness.contract.schema === 'fettle-report-readiness' && readiness.contract.schemaVersion === 1, 'runtime loads the versioned machine-readable contract');
// Both branches of the auditor's choice are decisions: placing the unresolved
// items in an appendix and leaving them out clear the same readiness issue.
assert(JSON.stringify(readiness.contract.checks.unresolvedReviews.dispositions) === JSON.stringify(['appendix', 'omit']),
	'the contract offers both unresolved-review dispositions');
const undecided = readiness.evaluate({
	finalSummary: { present: true },
	unresolvedReviews: { count: 1, disposition: '' },
	templateAnchors: { status: 'passed', errorCount: 0 },
	imageDisclosure: { required: 0, disclosed: 0 },
});
assert(undecided.status === 'draft' && undecided.issues.includes('unresolved-review-disposition-missing'),
	'an unresolved queue with no choice made keeps the report a draft');
cases.forEach(testCase => {
	const result = readiness.evaluate(testCase.signals);
	assert(result.status === testCase.status, `${testCase.name}: status`);
	assert(JSON.stringify(result.issues) === JSON.stringify(testCase.issues), `${testCase.name}: issue codes`);
});

console.log('Image disclosure');
imageCases.forEach(testCase => {
	const expected = JSON.stringify(testCase.imageDisclosure);
	assert(JSON.stringify(readiness.imageDisclosureSignals(testCase.audit)) === expected, `${testCase.name}: shared counter`);
	assert(JSON.stringify(reportDocument.auditReadinessSignals(testCase.audit, null).imageDisclosure) === expected,
		`${testCase.name}: report readiness signals`);
});
const lostOnly = readiness.evaluate({
	finalSummary: { present: true },
	unresolvedReviews: { count: 0, disposition: '' },
	templateAnchors: { status: 'passed', errorCount: 0 },
	imageDisclosure: readiness.imageDisclosureSignals({ findings: [{ section: 'p1-automated', screenshotState: 'lost' }] }),
});
assert(lostOnly.status === 'draft' && lostOnly.issues.includes('image-disclosure-incomplete'),
	'a finding with no screenshot yet keeps the report a draft');

console.log(failures ? `\nFAILED (${failures})` : '\nAll report-readiness checks passed');
process.exit(failures ? 1 : 0);
