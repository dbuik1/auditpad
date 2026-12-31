// why-test: accessibility. Word can list and announce numbered figure and table captions.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { REPORT_TEXT } = require('../../app/report-document.js');
const { PizZip, DOMParser } = require('../../tools/docx-runtime.js').loadLibraries();

const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-word-captions-'));
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const recorded = 'Focus ring on the route selector.';
const manualCaption = 'Focus remains on the route list.';
const title = 'Route filter does not accept focus';
const audit = {
	projectDetails: { title: 'Invented route audit', automatedTools: ['axe'] },
	samplePages: [{ id: 'routes', name: 'Routes', url: 'https://example.test/routes' }],
	checklist: { 'q-p2-keyboard-access': { answer: 'no', pages: ['routes'], screenshotCaption: manualCaption, image } },
	criteriaSnapshot: { 'q-p2-keyboard-access': { failOn: 'no' } },
	criterionCoverage: { criteria: [{ criterion: '2.1.1', name: '2.1.1 Keyboard', status: 'failing' }] },
	findings: [
		{ id: 1, section: 'p1-automated', tool: 'axe', description: 'Route selector', screenshotCaption: recorded, image, pages: ['routes'], wcag: '2.1.1' },
		{ id: 2, section: 'p1-automated', tool: 'axe', title, image, pages: ['routes'], wcag: '2.1.1' },
	],
};
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const all = (node, name) => Array.from(node.getElementsByTagNameNS(word, name));
const adjacentElement = (node, side) => {
	let next = node[side];
	while (next && next.nodeType !== 1) next = next[side];
	return next;
};
const textOf = node => all(node, 't').map(t => t.textContent).join('');
const sequence = (node, label) => all(node, 'fldSimple').some(field =>
	field.getAttributeNS(word, 'instr').trim().split(/\s+/).slice(0, 2).join(' ') === 'SEQ ' + label);
let failures = 0;
try {
	const input = path.join(temp, 'audit.json');
	fs.writeFileSync(input, JSON.stringify(audit));
	for (const [program, writer] of [[process.execPath, 'tools/generate-report.js'], ['python3', 'report-kit/generate_report.py']]) {
		const output = path.join(temp, 'report.docx');
		execFileSync(program, [writer, input, output, '--generation-date', '2026-04-01'], { cwd: root });
		const archive = new PizZip(fs.readFileSync(output));
		const xml = new DOMParser().parseFromString(archive.file('word/document.xml').asText(), 'application/xml');
		const captions = all(xml, 'p').filter(p => all(p, 'pStyle').some(style => style.getAttributeNS(word, 'val') === 'Caption'));
		try {
			assert.equal(all(xml, 'drawing').length, 3, 'all invented pictures reach the Word file');
			const figures = captions.filter(caption => sequence(caption, 'Figure'));
			assert.equal(figures.length, 3, 'all pictures have numbered Word caption paragraphs');
			assert.ok(figures.every(caption => all(adjacentElement(caption, 'previousSibling'), 'drawing').length === 1),
				'each figure caption follows its picture');
			assert.deepEqual(figures.map(caption => all(caption, 'fldSimple').map(textOf).join('')), ['1', '2', '3']);
			assert.ok(figures.some(caption => textOf(caption).includes(recorded)), 'the recorded finding description is used');
			assert.ok(figures.some(caption => textOf(caption).includes(manualCaption)), 'the recorded checklist description is used');
			assert.ok(figures.some(caption => textOf(caption).includes(title)), 'the finding title is the fallback');
			assert.ok(all(xml, 'tbl').length > 0, 'the example reaches the table writer');
			const tables = captions.filter(caption => sequence(caption, 'Table'));
			assert.equal(tables.length, all(xml, 'tbl').length, 'each table has a numbered Word caption');
			assert.ok(tables.every(caption => adjacentElement(caption, 'nextSibling')?.localName === 'tbl'),
				'each table caption precedes its table');
			assert.ok(tables.some(caption => textOf(caption).includes(REPORT_TEXT.conformanceCaption)));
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
