// why-test: bug. Word testing limits display the full checklist question.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { REPORT_COPY } = require('../../app/report-document.js');
const { PizZip, DOMParser } = require('../../tools/docx-runtime.js').loadLibraries();

const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-word-limits-'));
const qid = 'q-p2-keyboard-access';
const question = 'Can a keyboard reach every delivery filter on the page?';
const reportPrompt = 'Keyboard access';
const reason = 'The test keyboard was unavailable.';
const audit = {
	projectDetails: { title: 'Invented delivery audit' },
	checklist: { [qid]: { answer: 'untested', untestedReason: reason } },
	criteriaSnapshot: { [qid]: { text: question, reportPrompt, failOn: 'no' } },
};
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const tests = [
	[process.execPath, 'tools/generate-report.js'],
	['python3', 'report-kit/generate_report.py'],
];
let failures = 0;
try {
	const input = path.join(temp, 'audit.json');
	fs.writeFileSync(input, JSON.stringify(audit));
	for (const [program, writer] of tests) {
		const output = path.join(temp, 'report.docx');
		execFileSync(program, [writer, input, output, '--generation-date', '2026-04-01'], { cwd: root });
		const archive = new PizZip(fs.readFileSync(output));
		const xml = new DOMParser().parseFromString(archive.file('word/document.xml').asText(), 'application/xml');
		const paragraphs = Array.from(xml.getElementsByTagNameNS(word, 'p'), paragraph =>
			Array.from(paragraph.getElementsByTagNameNS(word, 't'), node => node.textContent).join(''));
		const section = paragraphs.slice(paragraphs.lastIndexOf(REPORT_COPY.limitations_heading));
		try {
			assert.ok(section.some(line => line.includes(question)), 'the testing limits print the full question');
			console.log('PASS ' + writer);
		} catch (error) {
			failures++;
			console.error('FAIL ' + writer + ' ' + error.message);
		}
	}
} finally {
	fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
