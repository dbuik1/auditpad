// Answers for an audit with nothing left open, for tests that need one complete
// enough to be stated fully compliant: every check in the bank passes, and each
// criterion those answers cannot settle has a result set by hand.
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..', '..');
const Bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const FettleStatementData = require(path.join(ROOT, 'app', 'statement-data.js'));

function completeAnswers() {
	const checklist = Object.fromEntries(Object.values(Bank.checklistConfig).flat()
		.map(question => [question.id, { answer: question.failOn === 'yes' ? 'no' : 'yes' }]));
	const criterionResults = Object.fromEntries(FettleStatementData.deriveCoverage({ checklist }).criteria
		.filter(row => FettleStatementData.OPEN_STATUSES.includes(row.status))
		.map(row => [row.criterion, {
			result: 'pass', reason: 'Tested by hand.', setAt: '2026-03-01T09:00:00.000Z', basis: FettleStatementData.criterionBasis({ checklist }, row.criterion),
		}]));
	return { checklist, criterionResults };
}

module.exports = { completeAnswers };
