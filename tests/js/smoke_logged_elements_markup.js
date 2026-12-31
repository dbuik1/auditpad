// why-test: bug – the logged-elements label sat directly inside its <ul>, which screen readers skip or misread.
//
// Focused smoke for the Workbench's logged-elements list (renderLoggedElements
// in script.js). The current checklist renders no slot for the list, so the
// renderer is read from source and run against a jsdom container with
// invented logged elements. Proves: the list holds only list items, its label
// sits outside the list and names it, and the label's text comes from
// WorkbenchCopy.
//
// Run: node tests/js/smoke_logged_elements_markup.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { JSDOM } = require('jsdom');
const { functionSource } = require('./helpers/source-text');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const WorkbenchUtils = require(path.join(ROOT, 'app', 'workbench-utils.js'));

let failures = 0;
function check(condition, label, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`);
	}
}

const source = functionSource('renderLoggedElements');
if (!source) {
	console.error('FAIL: renderLoggedElements was not found in the Workbench sources.');
	process.exit(1);
}

const dom = new JSDOM('<!DOCTYPE html><html><body><div id="logged-elements-for-q-example"></div></body></html>');
const { document } = dom.window;
const auditData = {
	elementLog: [
		{ type: 'Tooltip', name: 'Help text', url: 'https://example.invalid/help' },
		{ type: 'Carousel', name: 'Hero slides', url: '' },
		{ type: 'Tooltip', name: 'Second tip', url: '' },
	],
};
// The renderer reads these from the Workbench's script scope.
const renderLoggedElements = new Function(
	'document', 'auditData', 'escapeHtml', 'safeLinkHref', 'WorkbenchCopy', 'newTabText',
	`${source}\nreturn renderLoggedElements;`,
)(document, auditData, WorkbenchUtils.escapeHtml, WorkbenchUtils.safeLinkHref, WorkbenchCopy, WorkbenchUtils.escapeHtml);

renderLoggedElements('q-example', ['Tooltip']);
const container = document.getElementById('logged-elements-for-q-example');
const list = container.querySelector('ul');
check(!!list, 'the logged elements render as a list');
const children = list ? Array.from(list.children) : [];
check(children.length === 2 && children.every(child => child.tagName === 'LI'),
	'the list holds only list items, one per relevant element',
	children.map(child => child.tagName).join(','));

const labelId = list && list.getAttribute('aria-labelledby');
const label = labelId ? document.getElementById(labelId) : null;
check(!!label && !list.contains(label), 'a label outside the list names it');
const labelText = label ? label.textContent.trim() : '';
const catalogue = WorkbenchCopy.checklistActions || {};
check(!!labelText && Object.values(catalogue).includes(labelText),
	'the label text comes from the WorkbenchCopy checklist catalogue', labelText);

if (failures) {
	console.error(`\n${failures} logged-elements check(s) failed`);
	process.exit(1);
}
console.log('\nAll logged-elements checks passed');
process.exit(0);
