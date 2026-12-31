// A retest report carries this year's remedy with a problem still open.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const report = require('../../app/report-document.js');
const runtime = require('../../tools/docx-runtime.js');

const root = path.resolve(__dirname, '../..');
const qid = 'q-p1-text-contrast';
const findingTitle = 'The menu toggle has no accessible name';
const findingRemedy = 'Name the toggle after the menu it opens';
const checkRemedy = 'Darken the hint text on the sign-in form';
const oldRemedy = 'Rebuild the entire navigation';
const audit = {
	projectDetails: { 'project-title': 'Example service' },
	preferences: { reportKit: 'twelve-area' },
	samplePages: [{ id: 'home', name: 'Home' }],
	checklist: { [qid]: { answer: 'no', pages: ['home'], recommendation: checkRemedy } },
	findings: [{ id: 1, section: 'manual', wcag: '4.1.2', description: findingTitle, pages: ['home'], recommendation: findingRemedy }],
};
const lastYear = { ...audit, findings: [{ ...audit.findings[0], recommendation: oldRemedy }] };
audit.retest = {
	baseIssues: report.retestIssueSnapshot(lastYear),
	recheckedIssues: { checks: [qid], findings: ['1'] },
};
audit.retestIssueComparison = report.retestIssueComparison(audit);
const group = report.REPORT_COPY.retest_still_failing.replace('{count}', '2');

let failures = 0;
function check(label, lines) {
	try {
		// The contents list the same heading first.
		const start = lines.lastIndexOf(group);
		assert.ok(start >= 0, 'the still failing group is present');
		const checkLine = lines[start + 1];
		const findingLine = lines[start + 2];
		assert.ok(checkLine.includes(checkRemedy), `the check line carries its remedy: ${checkLine}`);
		assert.ok(findingLine.includes(findingTitle) && findingLine.includes(findingRemedy), `the finding line carries its remedy: ${findingLine}`);
		assert.ok(!findingLine.includes(oldRemedy), 'the finding line uses the current remedy');
		console.log(`PASS ${label}`);
	} catch (error) {
		console.error(`FAIL ${label}. ${error.message}`);
		failures++;
	}
}

const html = report.reportModel(audit).sections.find(section => section.heading === report.REPORT_COPY.retest_heading);
check('HTML report', html.blocks.flatMap(block => block.type === 'list'
	? block.items.map(item => item.text ?? item.parts.map(part => part.text).join('')) : [block.text]));

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const template = fs.readFileSync(path.join(root, 'report-kit', 'report_template_tagged.docx'));
const options = { skeleton: writer.readSkeleton(template, { libraries }), fieldNames: writer.templateFieldNames(template, { libraries }) };
const word = writer.render(writer.bodyOnlyTemplate(template, { libraries }), report.compose(audit, options).model, { libraries });
function wordLines(bytes) {
	const xml = new libraries.PizZip(bytes).file('word/document.xml').asText();
	const doc = new libraries.DOMParser().parseFromString(xml, 'application/xml');
	return Array.from(doc.getElementsByTagName('w:p'), paragraph => paragraph.textContent);
}
check('Word report', wordLines(word.bytes));

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-retest-remedy-'));
try {
	const input = path.join(scratch, 'audit.json');
	const output = path.join(scratch, 'report.docx');
	fs.writeFileSync(input, JSON.stringify(audit));
	const run = spawnSync('python3', [path.join(root, 'report-kit', 'generate_report.py'), input, output, '--report-kit', 'twelve-area'], { encoding: 'utf8' });
	assert.equal(run.status, 0, run.error?.message || run.stderr);
	check('Python report', wordLines(fs.readFileSync(output)));
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}

process.exit(failures ? 1 : 0);
