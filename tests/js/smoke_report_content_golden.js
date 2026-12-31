/* Preview renderer proof against the shared report-content golden fixture. */
'use strict';

process.on('uncaughtException', error => {
	console.error(error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'report-content-golden.json'), 'utf8'));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'workbench-method.js',
	'report-exports.js',
	'report-document.js',
	'script.js',
].map(file => fs.readFileSync(path.join(ROOT, 'app', file), 'utf8')).join('\n');

const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', error => console.error(error && error.stack || error));
const dom = new JSDOM(html, {
	runScripts: 'outside-only',
	pretendToBeVisual: true,
	url: 'http://localhost/',
	virtualConsole,
});
const { window } = dom;
const { document } = window;
window.scrollIntoView = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
window.localStorage.setItem('a11yAuditData', JSON.stringify(golden.audit));
window.eval(sources);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

// An item's own words, links included, without the list inside it.
function directText(element) {
	return Array.from(element.childNodes)
		.filter(node => node.nodeName !== 'UL')
		.map(node => node.textContent)
		.join('').trim().replace(/\s+/g, ' ');
}

// The preview draws the composer's automated entries as the report lays
// them out: paragraphs, then each tool's findings as a nested list (scope,
// description, then criteria and severity), then the screenshots. A
// paragraph followed by a list introduces that tool's findings.
function semanticRecord(element) {
	const text = element.textContent.trim().replace(/\s+/g, ' ');
	if (element.matches('.report-preview-entry > p')) {
		if (text.endsWith('found no errors on the pages tested.')) return { kind: 'no-errors', text };
		return { kind: element.nextElementSibling?.matches('ul') ? 'tool' : 'prose', text };
	}
	if (element.matches('.report-preview-entry > ul > li')) return { kind: 'scope', text: directText(element) };
	if (element.matches('.report-preview-entry > ul > li > ul > li')) return { kind: 'description', text: directText(element) };
	if (element.matches('.report-preview-entry > ul > li > ul > li > ul > li')) return { kind: element.querySelector('a') ? 'criterion' : 'severity', text };
	if (element.matches('.report-preview-entry > figure figcaption')) return { kind: 'screenshot', text };
	return null;
}

const sequence = [];
function visit(element) {
	const record = semanticRecord(element);
	if (record) sequence.push(record);
	Array.from(element.children).forEach(visit);
}

const preview = document.querySelector('.automated-report-preview');
// The hidden new-tab words belong to the preview's links, not to the report.
preview.querySelectorAll('.new-tab-end + .visually-hidden').forEach(words => words.remove());
visit(preview);

const expectedSequence = golden.expectedAutomatedSequence;

console.log('Report-content golden fixture (Workbench preview)');
if (JSON.stringify(sequence) !== JSON.stringify(expectedSequence)) {
	console.error('  FAIL preview semantic sequence differs from the shared golden fixture');
	console.error(JSON.stringify(sequence, null, 2));
	process.exit(1);
}
console.log('  OK preview semantic sequence matches the shared golden fixture');

document.querySelector('.add-details-btn[data-question-id="q-p2-keyboard-access"]')
	?.dispatchEvent(new window.Event('click', { bubbles: true }));
document.querySelectorAll('#details-for-q-p2-keyboard-access .new-tab-end + .visually-hidden').forEach(words => words.remove());
const expectedManualKinds = new Map(golden.expectedManualSequence.map(record => [record.text, record.kind]));
const manualSequence = Array.from(document.querySelectorAll('#details-for-q-p2-keyboard-access .report-preview-entry > p'))
	.map(paragraph => paragraph.textContent.trim().replace(/\s+/g, ' '))
	.filter(text => expectedManualKinds.has(text))
	.map(text => ({ kind: expectedManualKinds.get(text), text }));
if (JSON.stringify(manualSequence) !== JSON.stringify(golden.expectedManualSequence)) {
	console.error('  FAIL preview manual sequence differs from the shared golden fixture');
	console.error(JSON.stringify(manualSequence, null, 2));
	process.exit(1);
}
console.log('  OK preview manual sequence matches the shared golden fixture');
process.exit(0);
