// Focused smoke test for the report-summary sentences an organisation
// profile supplies.
//
// Proves: each sentence renders as an explicit insert beside the summary
// editor; a Workbench with no profile sentences renders no panel at all;
// clicking an insert appends the sentence through the browser's own
// insertText command, so it lands on the field's undo stack, and persists it
// through the same path typing uses; a sentence the summary already holds
// offers no insert, on first render and after an edit; and nothing is ever
// written into the summary without a click.
//
// Run: node tests/js/smoke_summary_inserts.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

console.log('Report-summary inserts');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'statement-html.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-storage.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

const SENTENCES = [
	'In summary, the website does have some non-compliances with the accessibility regulations that would benefit from being fixed.',
	'Finally, the site does not currently have an accessibility statement, so this will need to be rectified.',
];

// jsdom implements no editing commands, so the command is recorded and
// applied here. Recording it is the point: the insert has to go through
// insertText to stay on the field's own undo stack.
function installExecCommand(window) {
	const calls = [];
	window.document.execCommand = function (command, showUI, value) {
		calls.push({ command, value });
		const field = window.document.activeElement;
		if (command !== 'insertText' || !field || field.tagName !== 'TEXTAREA') return false;
		const start = typeof field.selectionStart === 'number' ? field.selectionStart : field.value.length;
		const end = typeof field.selectionEnd === 'number' ? field.selectionEnd : field.value.length;
		field.value = `${field.value.slice(0, start)}${value}${field.value.slice(end)}`;
		return true;
	};
	return calls;
}

function boot(auditData, profileValues) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.setItem('a11yAuditData', JSON.stringify(auditData));
	if (profileValues) window.FettleContentProfileOverrides = { id: 'organisation-summary-example', version: 1, values: profileValues };
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return window;
}

// The sentences are guidance, so they render in the summary editor only.
function openEditor(window) {
	window.document.querySelector('.summary-editor-open-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	return window.document.querySelector('.summary-editor-modal');
}

function auditWithSummary(details) {
	return {
		projectDetails: { 'project-title': 'Customer Portal', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [],
		checklist: details === undefined ? {} : { 's-summary-text': { details } },
		findings: [],
		followUpItems: [],
	};
}

// ---- with profile sentences ----

{
	const window = boot(auditWithSummary(), { summaryInserts: SENTENCES });
	const calls = installExecCommand(window);
	const { document } = window;
	assert(!document.querySelector('.summary-insert-panel'), 'the closed summary offers no sentences');
	const modal = openEditor(window);
	const panel = modal.querySelector('.summary-insert-panel');
	assert(!!panel, 'the summary editor renders the organisation sentences panel');
	assert(panel.querySelector('#summary-insert-heading').textContent === window.WorkbenchCopy.summaryInserts.heading,
		'the panel names what it offers');
	const items = Array.from(panel.querySelectorAll('.summary-insert-item'));
	assert(items.length === 2 && items.every(item => !item.classList.contains('is-hidden')),
		'every sentence the summary does not hold is offered');
	assert(items[0].querySelector('.summary-insert-text').textContent === SENTENCES[0],
		'each entry shows the sentence it would insert');
	const firstButton = items[0].querySelector('.summary-insert-btn');
	assert((firstButton.getAttribute('aria-label') || '').includes(SENTENCES[0]),
		'the insert button names the sentence it inserts');
	assert(!JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['s-summary-text'],
		'no sentence is written into the summary by itself');

	const field = modal.querySelector('#summary-editor-text');
	field.value = 'The audit covered ten pages.';
	field.dispatchEvent(new window.Event('input', { bubbles: true }));

	firstButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	assert(calls.length === 1 && calls[0].command === 'insertText',
		'the insert goes through the browser insertText command, keeping it undoable');
	assert(calls[0].value === ` ${SENTENCES[0]}`,
		'the sentence is appended to the text already written, separated from it');
	assert(field.value === `The audit covered ten pages. ${SENTENCES[0]}`,
		'the summary field holds the existing text and the inserted sentence');
	assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['s-summary-text'].details === field.value,
		'the inserted sentence persists through the same path typing uses');
	assert(items[0].classList.contains('is-hidden') && !items[1].classList.contains('is-hidden'),
		'the inserted sentence stands down and the other stays on offer');
	assert(document.activeElement === field, 'focus lands in the summary field after the insert');

	// A sentence typed rather than inserted stands the offer down too.
	field.value = `${field.value} ${SENTENCES[1]}`;
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(items[1].classList.contains('is-hidden') && panel.classList.contains('is-hidden'),
		'a sentence the summary already holds is no longer offered, and the panel stands down with the last of them');

	window.close();
}

// ---- an empty summary, and a summary that already holds a sentence ----

{
	const window = boot(auditWithSummary(''), { summaryInserts: [SENTENCES[0]] });
	const calls = installExecCommand(window);
	const modal = openEditor(window);
	const field = modal.querySelector('#summary-editor-text');
	modal.querySelector('.summary-insert-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	assert(calls.length === 1 && calls[0].value === SENTENCES[0],
		'an empty summary takes the sentence with no leading separator');
	assert(field.value === SENTENCES[0], 'the empty summary now holds the sentence alone');
	window.close();
}

{
	const window = boot(auditWithSummary(`Overall. ${SENTENCES[0]}`), { summaryInserts: SENTENCES });
	const items = Array.from(openEditor(window).querySelectorAll('.summary-insert-item'));
	assert(items[0].classList.contains('is-hidden') && !items[1].classList.contains('is-hidden'),
		'a sentence a stored summary already holds is not offered on first render');
	window.close();
}

// ---- with no profile sentences ----

{
	const window = boot(auditWithSummary());
	assert(!window.document.querySelector('.summary-insert-panel'),
		'a Workbench with no organisation sentences renders no panel');
	window.document.querySelector('.summary-editor-open-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	assert(!window.document.querySelector('.summary-editor-modal .summary-insert-panel'),
		'the summary editor renders no panel either');
	window.close();
}

if (failures) {
	console.error(`\n${failures} summary-insert smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll summary-insert smoke checks passed.');
process.exit(0);
