// why-test: non-trivial logic – a saved decision must survive changed evidence and agree across exports.
'use strict';

const assert = require('node:assert/strict');
const schema = require('../../app/workbench-audit-schema');
const { deriveCoverage, deriveStatementData, criterionBasis } = require('../../app/statement-data');
const { buildEarl, OUTCOMES } = require('../../app/workbench-exports-method');
const { bootWorkbench } = require('./helpers/boot-workbench');
const code = '2.1.1';
const id = 'q-p2-keyboard-access';
const method = require('../../app/workbench-method');
function processResult(result, pages, criteria = [code]) {
	const data = {
		processes: [{ name: 'Search', steps: [{ pageId: 'home' }] }],
		samplePages: [{ id: 'home' }, { id: 'other' }],
		criterionResults: { [code]: { result } },
		checklist: pages ? { [id]: { answer: 'no', pages } } : {},
		findings: pages ? [{ id: 7, wcag: code, pages }] : [],
	};
	const failures = method.collectFailures(data, { failOn: () => 'no', criteriaFor: () => criteria });
	const [process] = method.deriveProcessOutcomes(data, failures, result === 'fail' ? 'not-met' : 'met');
	return [process.outcome, process.failingSteps.flatMap(step => step.criteria)];
}
assert.deepEqual([
	processResult('fail'), processResult('pass', ['home']), processResult('na', ['home']),
	processResult('fail', ['other']), processResult('pass', ['home'], [code, '2.1.2']),
], [['undetermined', []], ['pass', []], ['pass', []], ['pass', []], ['fail', ['2.1.2']]]);

// Only a failure of a Level A or AA criterion fails a process, and a failure
// that counts for nothing leaves an open decision open.
function processWith(data, level, criteria = []) {
	const audit = { processes: [{ name: 'Search', steps: [{ pageId: 'home' }] }], samplePages: [{ id: 'home' }], ...data };
	const failures = method.collectFailures(audit, { failOn: () => 'no', criteriaFor: () => criteria });
	const [process] = method.deriveProcessOutcomes(audit, failures, level);
	return [process.outcome, process.failingSteps.flatMap(step => step.criteria)];
}
const found = (wcag, pages = ['home']) => ({ findings: [{ id: 7, section: 'p1-automated', wcag, pages }] });
const checked = { checklist: { [id]: { answer: 'no', pages: ['home'] } } };
assert.deepEqual([
	processWith(found('2.4.13'), 'met'), processWith(found('1.4.6'), 'met'), processWith(found('1.4.6', []), 'met'),
	processWith(checked, 'met'), processWith(checked, 'undetermined'),
	processWith({ criterionResults: { '2.4.13': { result: 'fail' } } }, 'met'),
	processWith(checked, 'not-met', ['1.4.6', code]),
], [['pass', []], ['pass', []], ['pass', []], ['pass', []], ['undetermined', []], ['pass', []], ['fail', [code]]]);

const audit = {
	projectDetails: { browsers: [] }, samplePages: [], elementLog: [],
	checklist: { [id]: { answer: 'no' }, 'q-p4-heading-markup': { answer: 'no' } },
	findings: [{ id: 7, section: 'p1-automated', wcag: code }],
};
const row = () => deriveCoverage(audit).criteria.find(item => item.criterion === code);
const old = schema.create(audit);
assert.deepEqual(schema.read(old).auditData, audit);
assert.equal(row().status, 'failing');
assert.ok(!('handSet' in row()));
const reason = 'The keyboard test covered the whole menu.';
for (const [result, status, outcome] of [['pass', 'passing', 'passed'], ['na', 'na', 'inapplicable'], ['fail', 'failing', 'failed']]) {
	if (result === 'fail') {
		audit.findings = [];
		audit.checklist[id].answer = 'yes';
	}
	const entry = { result, reason, setAt: new Date().toISOString(), basis: criterionBasis(audit, code) };
	audit.criterionResults = { [code]: entry };
	assert.equal(row().status, status);
	assert.equal(row().workedOut, result === 'fail' ? 'passing' : 'failing');
	assert.deepEqual(row().handSet, { result, reason, lookAgain: false });
	assert.equal(deriveStatementData(audit).failingCriteria.some(item => item.criterion === code), result === 'fail');
	const stamped = { ...audit, criterionCoverage: { criteria: [row()] } };
	const report = require('../../app/report-document').buildReportModel(stamped);
	assert.ok(report.composer.conformanceRows()[0][1].some(line => line.includes(reason)));
	const acr = require('../../app/report-acr').buildAcr(stamped).tables.flatMap(table => table.rows).find(item => item.criterion === code);
	assert.ok(acr.remarks.includes(reason));
	// The auditor's own label for a result set by hand stays on screen.
	const own = row().manualText.replace(reason, '').trim();
	assert.ok(own && ![report.composer.conformanceRows()[0][1].join(' '), acr.remarks].some(printed => printed.includes(own)));
	assert.equal(acr.conformance, { pass: 'supports', na: 'not-applicable', fail: 'does-not-support' }[result]);
	const { auditSample } = buildEarl({ ...audit, samplePages: [{ id: 'home' }] }, {
		coverageRows: [row()],
		failures: [{ kind: 'finding', id: 7, criteria: [code], pageIds: ['home'] }],
	});
	assert.equal(auditSample.length, result === 'fail' ? 2 : 1);
	const [assertion] = auditSample;
	assert.equal(assertion.mode, 'earl:manual');
	assert.equal(assertion.result.description, reason);
	assert.equal(assertion.result.outcome, OUTCOMES[outcome]);
	assert.deepEqual(schema.read(JSON.parse(JSON.stringify(schema.create(audit)))).auditData, audit);
	for (const invalid of [{ reason: ' ' }, { result: 'yes' }, { basis: null }, { setAt: 2 }]) {
		assert.equal(schema.validateSource({ ...audit, criterionResults: { [code]: { ...entry, ...invalid } } }).ok, false);
	}
}
// A criterion waiting for the auditor prints a marker for the client and keeps
// the note naming what to decide in the auditor's list of parts to complete.
{
	const undecided = { criterion: code, name: `${code} Keyboard`, status: 'needs-decision', questionIds: [id], decisionChecks: [id], decisionText: 'Note to the auditor' };
	const stamped = { ...audit, samplePages: [{ id: 'home', name: 'Home' }], criterionResults: {}, criterionCoverage: { criteria: [undecided] } };
	const report = require('../../app/report-document').buildReportModel(stamped);
	const acr = require('../../app/report-acr').buildAcr(stamped);
	const earl = buildEarl(stamped, { coverageRows: [undecided], failures: [] });
	for (const printed of [report.composer.conformanceRows(), acr.tables, earl]) assert.ok(!JSON.stringify(printed).includes(undecided.decisionText));
	assert.ok(report.composer.incomplete().some(item => item.part.includes(undecided.decisionText)));
}
audit.checklist[id].answer = 'no';
assert.ok(row().handSet.lookAgain);
audit.checklist[id].answer = 'yes';
assert.ok(!row().handSet.lookAgain);
audit.findings = old.findings;
assert.ok(row().handSet.lookAgain);
assert.equal(row().status, 'failing');

async function checkEditor() {
	const key = 'a11yAuditData';
	const { window, document, close } = bootWorkbench({ beforeScripts(win) {
		win.localStorage.setItem(key, JSON.stringify(old));
		win.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
	} });
	const get = selector => document.querySelector(selector);
	const announced = async (selector, message) => {
		for (let i = 0; i < 100; i++) {
			if (get(selector)?.textContent === message) return;
			await new Promise(resolve => setTimeout(resolve, 10));
		}
		assert.equal(get(selector)?.textContent, message);
	};
	const copy = window.WorkbenchCopy.coverage.manual;
	const saved = () => JSON.parse(window.localStorage.getItem(key)).criterionResults;
	get('[data-set-criterion="2.1.1"]').click();
	const select = get('#criterion-result');
	select.value = 'pass';
	select.dispatchEvent(new window.Event('change'));
	assert.equal(get('#criterion-warning').hidden, false);
	get('#criterion-reason').value = ' ';
	get('[data-save-criterion]').click();
	assert.equal(document.activeElement, get('#criterion-reason'));
	assert.ok(get('#criterion-error').textContent);
	assert.ok(!saved());
	get('#criterion-reason').value = reason;
	get('[data-save-criterion]').click();
	assert.equal(saved()[code].reason, reason);
	await announced('#undo-toast [role="status"]', copy.saved(code, copy.options.pass));
	const item = get('[data-set-criterion="2.1.1"]').closest('li');
	assert.ok(item.textContent.includes(reason));
	assert.ok(item.textContent.includes(window.WorkbenchCopy.coverage.manual.warning));
	document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
	assert.ok(!saved());
	await announced('#undo-toast [role="status"]', copy.undone(code));
	get('.generate-report-review').click();
	get('.final-review-modal [data-target*="1.3.1"]').click();
	get('#criterion-result').value = 'na';
	get('#criterion-reason').value = reason;
	get('[data-save-criterion]').click();
	const before = saved()['1.3.1'].basis;
	const reviewDecision = () => get('.final-review-modal [data-target*="1.3.1"]');
	get('.generate-report-review').click();
	assert.ok(!reviewDecision());
	get('.final-review-modal [data-act="back"]').click();
	get('input[name="q-p4-heading-markup"][value="yes"]').click();
	await announced('#criteria-announcer', copy.changed('1.3.1'));
	get('.generate-report-review').click();
	reviewDecision().click();
	assert.equal(get('#criterion-result').value, 'na');
	get('[data-save-criterion]').click();
	assert.notEqual(saved()['1.3.1'].basis, before);
	get('.generate-report-review').click();
	assert.ok(!reviewDecision());
	close();
}

checkEditor().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
