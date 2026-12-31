// why-test: bug – one answer could decide several criteria it only helped explain.
'use strict';

const assert = require('node:assert/strict');
const bank = require('../../app/question-bank');
const { deriveCoverage, deriveStatementData } = require('../../app/statement-data');
const { composeQuestionPacks } = require('../../app/workbench-question-pack');

const audit = answers => ({ checklist: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answer }])) });
const status = (code, answers, set) => deriveCoverage(audit(answers), set).criteria.find(row => row.criterion === code).status;
const keyboard = audit({ 'q-p2-keyboard-access': 'no' });
assert.deepEqual(deriveCoverage(keyboard).criteria.filter(row => row.status === 'failing').map(row => row.criterion), ['2.1.1']);
assert.deepEqual(deriveStatementData(keyboard).failingCriteria.map(row => row.criterion), ['2.1.1']);
assert.equal(status('1.4.3', { 'q-p2-error-contrast': 'yes' }), 'partial');
assert.equal(status('1.4.3', { 'q-p2-error-contrast': 'no' }), 'failing');
assert.equal(status('1.4.3', { 'q-p1-text-contrast': 'yes' }), 'passing');
assert.equal(status('1.4.3', { 'q-p1-text-contrast': 'na', 'q-p2-error-contrast': 'yes' }), 'na');
assert.equal(status('2.4.4', { 'q-p1-links-meaningful': 'yes' }), 'passing');
assert.equal(status('2.4.4', { 'q-p1-links-meaningful': 'no' }), 'needs-decision');
assert.equal(status('2.4.4', { 'q-p1-links-meaningful': 'yes', 'q-p4-jaws-links': 'no' }), 'needs-decision');
assert.equal(status('2.4.1', { 'q-p4-landmarks': 'yes' }), 'partial');
assert.equal(status('2.4.11', { 'q-p2-focus-visible': 'no' }), 'unanswered');
assert.equal(status('2.4.11', { 'q-p2-focus-not-obscured': 'yes', 'q-p2-focus-visible': 'no' }), 'passing');
assert.equal(status('1.3.4', { 'q-p3-orientation-ios': 'yes' }), 'partial');
assert.equal(status('1.3.4', { 'q-p3-orientation-ios': 'yes', 'q-p3-orientation-android': 'na' }), 'passing');

const incomplete = audit({ 'q-p4-name-role-value': 'yes', 'q-p4-jaws-recognise-elements': 'untested' });
incomplete.checklist['q-p4-jaws-recognise-elements'].untestedReason = 'Unavailable';
const componentStatus = () => deriveCoverage(incomplete).criteria.find(row => row.criterion === '4.1.2').status;
const before = componentStatus();
incomplete.checklist['q-p5-doc-form-fields'] = { answer: 'yes' };
assert.deepEqual([before, componentStatus(), status('1.4.3', {
	'q-p1-text-contrast': 'yes', 'q-p2-error-contrast': 'untested',
})], ['untested', 'untested', 'partial']);

const alternatives = Object.keys(bank.criterionQuestionMap).filter(code => {
	const kinds = bank.criterionQuestionMap[code].map(id => bank.linkKind(code, id));
	return kinds.includes('passes-only') && !kinds.includes('decides');
});
assert.deepEqual([
	status('2.4.1', { 'q-p2-skip-link': 'na', 'q-p4-landmarks': 'yes' }),
	...alternatives.map(code => status(code, Object.fromEntries(bank.criterionQuestionMap[code].map(id => [id, 'na'])))),
], ['passing', ...alternatives.map(() => 'na')]);

function progress(code, answers) {
	const { answered, questionCount } = deriveCoverage(audit(answers)).criteria.find(row => row.criterion === code);
	return [answered, questionCount];
}
const nonRelated = bank.criterionQuestionMap['1.3.1'].filter(id => bank.linkKind('1.3.1', id) !== 'related');
assert.deepEqual([
	progress('1.3.1', Object.fromEntries(nonRelated.map(id => [id, 'yes']))),
	progress('1.4.10', { 'q-p3-reflow': 'no' }),
], [[nonRelated.length, nonRelated.length], [1, bank.criterionQuestionMap['1.4.10'].length]]);

const heading = audit({ 'q-p4-heading-markup': 'no' });
const structure = data => deriveCoverage(data).criteria.find(row => row.criterion === '1.3.1');
assert.equal(structure(heading).status, 'needs-decision');
assert.deepEqual(structure(heading).decisionChecks, ['q-p4-heading-markup']);
assert.equal(structure({ ...heading, findings: [{ section: 'p1-automated', wcag: '1.3.1' }] }).status, 'failing');
const logged = { ...heading, findings: [{ id: 1, section: 'manual', wcag: '1.3.1', pages: ['home'] }] };
assert.equal(structure(logged).status, 'failing');
assert.deepEqual(require('../../app/workbench-method').collectFailures(logged, {})[0]?.criteria, ['1.3.1']);
assert.equal(structure(audit({ 'q-p4-heading-markup': 'yes' })).status, 'unanswered');
const checked = audit(Object.fromEntries(bank.criterionQuestionMap['1.3.1'].map(id => [id, 'na'])));
assert.equal(structure(checked).status, 'needs-decision');
assert.deepEqual(structure(checked).decisionChecks, []);
assert.equal(status('2.3.1', { 'q-p2-flashing': 'yes' }), 'needs-decision');
assert.equal(status('1.4.10', { 'q-p3-reflow': 'no' }), 'unanswered');
assert.equal(status('1.4.10', { 'q-p3-reflow': 'yes', 'q-p3-magnification-level': 'yes' }), 'needs-decision');

const extra = 'qx-example-label';
const { effective } = composeQuestionPacks([{
	schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example', version: 1,
	operations: [
		{ op: 'remove', questionId: 'q-p4-jaws-links' },
		{ op: 'add', section: 'p5-compliance', question: { id: extra, text: 'Does the label describe the link?', failOn: 'no', criteria: ['2.4.4'] } },
	],
}]);
assert.equal(effective.criterionQuestionMap['2.4.4'][0], extra);
assert.deepEqual(effective.failingCriteriaFor(extra), ['2.4.4']);
assert.deepEqual(effective.failingCriteriaFor('q-p1-links-meaningful'), []);
assert.equal(status('2.4.4', { [extra]: 'no' }, effective), 'failing');
assert.equal(effective.criterionLinkKinds['2.4.4']['q-p4-jaws-links'], undefined);
assert.ok(Object.isFrozen(bank.criterionLinkKinds['2.4.4']));
console.log('Criterion link checks passed.');
process.exit(0);
