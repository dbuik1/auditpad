// A random sample needs a structured sample before the comparison can finish.
'use strict';

const assert = require('node:assert/strict');
const method = require('../../app/workbench-method.js');
const report = require('../../app/report-document.js');
const statement = require('../../app/statement-data.js');
const { completeAnswers } = require('./helpers/complete-checklist.js');

const audit = {
	...completeAnswers(),
	projectDetails: { 'project-title': 'Example service', randomSampleNewContent: 'no' },
	preferences: { reportKit: 'twelve-area' },
	samplePages: [{ id: 'random', name: 'Random page', selection: 'random' }],
};
audit.criterionCoverage = statement.deriveCoverage(audit);

const comparison = method.deriveRandomComparison(audit, [], audit.criterionCoverage.criteria);
const model = report.reportModel(audit);
const blocks = model.sections.flatMap(section => section.blocks);
const comparisonHeading = blocks.findIndex(block => block.type === 'heading' && block.text === method.TEXT.comparisonHeading);
const heading = blocks[comparisonHeading];
const paragraph = blocks[comparisonHeading + 1];

assert.deepEqual(
	{ status: comparison.status, heading: heading?.text, paragraph: paragraph?.text },
	{ status: 'not-tested', heading: method.TEXT.comparisonHeading, paragraph: method.TEXT.comparison['not-tested'] },
	'a finished set of checks on the random sample alone leaves the comparison open in the report',
);
console.log('PASS a random sample alone leaves the comparison open in the report');
process.exit(0);
