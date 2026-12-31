// why-test: bug – a statement could claim full compliance while a hand-written finding named a failing criterion.
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench } = require('./helpers/boot-workbench');
const StatementData = require('../../app/statement-data');
const StatementHTML = require('../../app/statement-html');
const StatementDocument = require('../../app/statement-document');
const { completeAnswers } = require('./helpers/complete-checklist');

const FULL_SENTENCE = 'is fully compliant with';
// Nothing but the finding stands in the way of the claim.
const { checklist, criterionResults: SETTLED } = completeAnswers();
const audit = {
	projectDetails: { browsers: [] }, samplePages: [], elementLog: [], checklist, criterionResults: SETTLED,
	statement: { complianceStatus: 'fully', siteName: 'Sample site', scope: 'https://example.test' },
	findings: [{ id: 1, section: 'p2', wcag: '2.1.1', description: 'Menu cannot be opened with a keyboard.' }],
};

function documentText(data) {
	const { model } = StatementDocument.compose({ ...data, statementData: StatementData.deriveStatementData(data) });
	return JSON.stringify(model);
}

// Derived data names the criterion that needs a decision, and the export
// stamp carries it.
const derived = StatementData.deriveStatementData(audit);
assert.deepEqual(derived.undecidedCriteria.map(entry => entry.criterion), ['2.1.1']);
assert.equal(derived.counts.undecidedCriteria, 1);

// Every published form refuses the fully compliant wording.
assert.ok(!StatementHTML.buildStatementBody(audit).includes(FULL_SENTENCE));
assert.ok(!StatementHTML.buildStatementMarkdown(audit).includes(FULL_SENTENCE));
assert.ok(!documentText(audit).includes(FULL_SENTENCE));
assert.equal(StatementData.publishableComplianceStatus('fully', StatementData.fullyCompliantBlockers(derived)), 'partially');
assert.equal(StatementData.fullyCompliantBlockers({ undecidedCriteria: [{ criterion: '2.1.1' }] }), 1);

// A criterion can be stored in the finding's text alone.
for (const fields of [
	{ wcag: '', wcagCriteria: [{ text: '2.1.1 Keyboard' }] },
	{ wcag: undefined, wcagText: '2.1.1 Keyboard' },
	{ wcag: 'custom', wcagCriteria: [{ wcag: 'custom', wcagText: '2.1.1 Keyboard' }] },
]) {
	const stored = { ...audit, findings: [{ ...audit.findings[0], ...fields }] };
	assert.deepEqual(StatementData.deriveStatementData(stored).undecidedCriteria.map(entry => entry.criterion), ['2.1.1']);
	assert.ok(!StatementHTML.buildStatementBody(stored).includes(FULL_SENTENCE));
}

const PASS_211 = { ...SETTLED, '2.1.1': { result: 'pass', reason: 'Checked again.' } };

// One finding can name several criteria, and each needs its own decision.
for (const fields of [
	{ wcag: 'custom', wcagText: '2.1.1 Keyboard, 1.1.1 Non-text Content' },
	{ wcag: '2.1.1, 1.1.1' },
	{ wcag: '1.1.1', wcagCriteria: ['2.1.1'] },
]) {
	const several = { ...audit, findings: [{ ...audit.findings[0], ...fields }], criterionResults: PASS_211 };
	assert.deepEqual(StatementData.deriveStatementData(several).undecidedCriteria.map(entry => entry.criterion), ['1.1.1']);
	assert.ok(!StatementHTML.buildStatementBody(several).includes(FULL_SENTENCE));
	assert.ok(!StatementHTML.buildStatementMarkdown(several).includes(FULL_SENTENCE));
	assert.ok(!documentText(several).includes(FULL_SENTENCE));
}

// Only a recorded pass or not applicable decides a criterion, and every
// criterion a finding names in any field counts.
for (const [label, fields, criterionResults, blocked] of [
	['an empty result', {}, { '2.1.1': {} }, true],
	['a result set to fail', {}, { '2.1.1': { result: 'fail', reason: 'Still broken.' } }, true],
	['not applicable', {}, { '2.1.1': { result: 'na', reason: 'No controls.' } }, false],
	['a known code with a second criterion in its text', { wcagText: '2.1.1 Keyboard, 1.1.1 Non-text Content' }, PASS_211, true],
	['a list of plain codes', { wcagCriteria: ['2.1.1'] }, {}, true],
	['a list that names nothing', { wcagCriteria: [{}] }, {}, true],
	['a code that is an object property name', { wcag: 'constructor', text: '2.1.1' }, {}, true],
	['a criterion outside levels A and AA', { wcag: '1.4.6' }, {}, false],
	['an automated finding outside levels A and AA', { section: 'p1-automated', wcag: '1.4.6' }, {}, false],
	['an automated finding whose code has its name after it', { section: 'p1-automated', wcag: '1.4.6 Contrast (Enhanced)' }, {}, false],
	['an automated finding against a custom criterion', { section: 'p1-automated', wcag: 'house-rule-4' }, {}, true],
]) {
	const stored = { ...audit, findings: [{ ...audit.findings[0], ...fields }], criterionResults: { ...SETTLED, ...criterionResults } };
	assert.equal(!documentText(stored).includes(FULL_SENTENCE), blocked, `an export with ${label}`);
	assert.equal(!StatementHTML.buildStatementBody(stored).includes(FULL_SENTENCE), blocked, `the page with ${label}`);
}
assert.ok(!documentText({ ...audit, findings: [], criterionResults: { ...SETTLED, '1.1.1': { result: 'fail', reason: 'No text.' } } }).includes(FULL_SENTENCE), 'a failure set by hand blocks the claim without a finding');

// A full claim needs statement data that belongs to the audit beside it. An
// export with another status is still written.
const mismatched = { ...audit, statementData: StatementData.deriveStatementData({ ...audit, findings: [] }) };
assert.throws(() => StatementDocument.compose(mismatched), { code: 'statement-data-mismatch', message: StatementDocument.COPY.statementDataMismatch });
assert.ok(StatementDocument.compose({ ...mismatched, statement: { ...audit.statement, complianceStatus: 'partially' } }).model);

// Automated findings already enter the statement's own list.
const automated = { ...audit, findings: [{ ...audit.findings[0], section: 'p1-automated' }] };
assert.deepEqual(StatementData.deriveStatementData(automated).undecidedCriteria, []);

// Without such a finding the full wording stays available.
const clean = { ...audit, findings: [] };
assert.deepEqual(StatementData.deriveStatementData(clean).undecidedCriteria, []);
assert.ok(StatementHTML.buildStatementBody(clean).includes(FULL_SENTENCE));
assert.ok(documentText(clean).includes(FULL_SENTENCE));

// A result set by hand decides the criterion, where the Workbench offers one.
if (typeof StatementData.criterionBasis === 'function') {
	const passed = { ...audit, criterionResults: PASS_211 };
	assert.deepEqual(StatementData.deriveStatementData(passed).undecidedCriteria, []);
	assert.ok(StatementHTML.buildStatementBody(passed).includes(FULL_SENTENCE));
}

async function checkWorkbench() {
	const { window, document, close } = bootWorkbench({ beforeScripts(win) {
		win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
		win.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
	} });
	const tick = () => new Promise(resolve => window.requestAnimationFrame(resolve));
	if (document.querySelector('#fs-statement > .is-collapsed')) document.querySelector('#fs-statement > legend .legend-toggle').click();
	await tick();
	const select = document.querySelector('#statement-complianceStatus');
	assert.ok(select.querySelector('option[value="fully"]').disabled, 'Fully compliant cannot be chosen');
	const callout = document.querySelector('.statement-status-callout');
	assert.ok(callout, 'the status callout explains why');
	assert.ok(callout.textContent.includes('2.1.1'), 'the callout names the criterion that needs a decision');
	const preview = () => document.querySelector('.statement-live-preview').textContent;
	assert.ok(!preview().includes(FULL_SENTENCE));
	const decide = document.querySelector('[data-gap-criterion="2.1.1"]');
	if (decide) {
		decide.click();
		await tick();
		document.querySelector('#criterion-result').value = 'pass';
		document.querySelector('#criterion-reason').value = 'Checked again with a keyboard.';
		document.querySelector('[data-save-criterion]').click();
		await tick();
		assert.equal(select.value, 'fully', 'the stored choice shows again once nothing blocks it');
		assert.ok(preview().includes(FULL_SENTENCE), 'the preview matches what is published');
		assert.ok(!document.querySelector('.statement-status-callout'));
	}
	close();
}

async function checkBothReasons() {
	const both = { ...audit, findings: [...audit.findings, { id: 2, section: 'p1-automated', wcag: '1.1.1', description: 'Image has no text alternative.' }] };
	const { document, close } = bootWorkbench({ beforeScripts(win) {
		win.localStorage.setItem('a11yAuditData', JSON.stringify(both));
		win.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
	} });
	if (document.querySelector('#fs-statement > .is-collapsed')) document.querySelector('#fs-statement > legend .legend-toggle').click();
	await new Promise(resolve => setTimeout(resolve, 50));
	assert.ok(document.querySelector('.statement-status-callout').textContent.includes('2.1.1'), 'a failing criterion does not hide the undecided one');
	close();
}

// With every check answered, the last criterion can only be settled by hand, so
// the callout leads there.
async function checkSetByHand() {
	const { '1.4.13': unsettled, ...criterionResults } = SETTLED;
	assert.ok(unsettled, 'no check settles 1.4.13');
	const { window, document, close } = bootWorkbench({ beforeScripts(win) {
		win.localStorage.setItem('a11yAuditData', JSON.stringify({ ...audit, findings: [], criterionResults }));
		win.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
	} });
	const tick = () => new Promise(resolve => window.requestAnimationFrame(resolve));
	if (document.querySelector('#fs-statement > .is-collapsed')) document.querySelector('#fs-statement > legend .legend-toggle').click();
	await tick();
	const jump = document.querySelector('[data-act="statement-set-result"]');
	assert.equal(jump?.dataset.setCriterion, '1.4.13', 'the callout names the criterion left to settle');
	jump.click();
	await tick();
	document.querySelector('#criterion-result').value = 'pass';
	document.querySelector('#criterion-reason').value = 'Hovered and focused every tooltip.';
	document.querySelector('[data-save-criterion]').click();
	await tick();
	const select = document.querySelector('#statement-complianceStatus');
	assert.equal(select.value, 'fully', 'the last result set by hand makes the full claim available');
	assert.ok(!document.querySelector('.statement-status-callout'));
	assert.equal(document.activeElement, select, 'focus goes to the status once the callout has gone');
	close();
}

checkWorkbench().then(checkBothReasons).then(checkSetByHand).then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
