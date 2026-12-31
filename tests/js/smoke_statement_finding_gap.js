// why-test: bug – a statement could leave out a failure the auditor wrote down.
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { deriveStatementData, findingsMissingFromStatement } = require('../../app/statement-data');
const { wcagCriteria } = require('../../app/workbench-utils');
const code = '2.1.1';
const name = wcagCriteria.find(entry => entry.value === code).text;
const finding = { id: 1, section: 'p2', wcag: code };
const audit = {
	projectDetails: { browsers: [] }, samplePages: [], elementLog: [],
	checklist: {}, findings: [finding],
};
assert.deepEqual(findingsMissingFromStatement(audit), [{ criterion: code, name }]);
assert.deepEqual(deriveStatementData(audit).failingCriteria, []);
for (const result of ['pass', 'fail', 'na']) {
	assert.deepEqual(findingsMissingFromStatement({ ...audit, criterionResults: { [code]: { result } } }), []);
}
const automated = { ...finding, id: 3, section: 'p1-automated' };
assert.deepEqual(findingsMissingFromStatement({ findings: [automated] }), []);
assert.deepEqual(findingsMissingFromStatement({ findings: [finding, automated] }), []);
assert.deepEqual(findingsMissingFromStatement({ ...audit, checklist: { 'q-p2-keyboard-access': { answer: 'no' } } }), []);

async function checkNotice() {
	audit.findings.push({ id: 2, section: 'p4', wcagCriteria: [{ wcag: code }, { wcag: '1.3.1' }] });
	const { window, document, close } = bootWorkbench({ beforeScripts(win) {
		win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
		win.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
	} });
	const copy = window.WorkbenchCopy.statement;
	const get = selector => document.querySelector(selector);
	const tick = () => new Promise(resolve => window.requestAnimationFrame(resolve));
	if (get('#fs-statement > .is-collapsed')) get('#fs-statement > legend .legend-toggle').click();
	await tick();
	const notices = () => [...document.querySelectorAll('.statement-finding-gap [role="note"]')];
	assert.equal(notices().length, 2);
	for (const notice of notices()) {
		assert.ok(!notice.closest('[hidden]'));
		assert.equal(notice.querySelector('p').textContent, copy.findingGap(2));
		assert.equal(notice.querySelectorAll('button').length, 2);
		for (const entry of findingsMissingFromStatement(audit)) assert.ok(notice.textContent.includes(entry.name));
	}
	notices()[1].querySelector('[data-gap-criterion="2.1.1"]').click();
	await tick();
	assert.equal(get('#criterion-heading').textContent, name);
	assert.equal(document.activeElement, get('#criterion-result'));
	get('#criterion-result').value = 'pass';
	get('#criterion-reason').value = 'Checked again with a keyboard.';
	get('[data-save-criterion]').click();
	await tick();
	for (const notice of notices()) {
		assert.equal(notice.querySelector('p').textContent, copy.findingGap(1));
		assert.ok(!notice.textContent.includes(name));
	}
	assert.equal(notices().length, 2);
	assert.equal(get('#statement-announcer').textContent, copy.findingGap(1));
	assert.equal(document.activeElement, notices()[1].querySelector('button'));
	document.activeElement.click();
	get('#criterion-result').value = 'na';
	get('#criterion-reason').value = 'No applicable content.';
	get('[data-save-criterion]').click();
	await tick();
	assert.equal(notices().length, 0);
	assert.equal(get('#statement-announcer').textContent, copy.findingGapCleared);
	assert.equal(document.activeElement, get('.statement-actions button'));
	assert.deepEqual(deriveStatementData(JSON.parse(window.localStorage.getItem('a11yAuditData'))).failingCriteria, []);
	close();
}

checkNotice().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
