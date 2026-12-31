// Opens a file through the Workbench's Open a file window in jsdom smokes: the
// Tools entry, the file, then the button on the card that says what it is.
//
// Usage:
//   const { openFile, chooseFile, pressFound } = require('./helpers/open-file');
//   const error = await openFile(window, JSON.stringify(audit));
//   const error = await openFile(window, JSON.stringify(scan), { from: 'scanner' });
//
// openFile() resolves to '' once the card's main button is pressed, or to what
// the window said when it would not take the file. What the press leads to, a
// question or a reload, is the smoke's to answer, and appDialog() waits for the
// question. chooseFile() stops at the card and returns it; `act` names another
// button on it.
'use strict';

const fs = require('fs');
const path = require('path');
const util = require('util');

const ROOT = path.join(__dirname, '..', '..', '..');

const BUTTONS = {
	open: 'import-json-btn',
	scanner: 'import-scanner-btn',
	feedback: 'import-feedback-btn',
	retest: 'start-retest-btn',
};

// What the window reads files with, in load order. A smoke that evaluates its
// own list of modules is given the ones it left out.
const MODULES = [
	['FettlePicker', 'picker-markup.js'],
	['FettleReportContent', 'report-content-contract.js'],
	['WorkbenchAuditSchema', 'workbench-audit-schema.js'],
	['WorkbenchTeamBundle', 'workbench-team-bundle.js'],
	['WorkbenchWordComments', 'workbench-word-comments.js'],
	['WorkbenchKeyFormats', 'workbench-key-formats.js'],
	['WorkbenchKeyCheck', 'workbench-key-check.js'],
	['WorkbenchFileKind', 'workbench-file-kind.js'],
	['WorkbenchOpenFile', 'workbench-open-file.js'],
];

function prepare(window) {
	if (!window.TextDecoder) window.TextDecoder = util.TextDecoder;
	if (!window.TextEncoder) window.TextEncoder = util.TextEncoder;
	MODULES.filter(([name]) => window.eval(`typeof ${name}`) === 'undefined')
		.forEach(([, file]) => window.eval(fs.readFileSync(path.join(ROOT, 'app', file), 'utf8')));
}

async function until(condition, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
	return condition();
}

// Resolves to { error, heading, dialog }: `error` is what the window said
// instead of naming the file, `heading` is what it says the file is.
async function chooseFile(window, contents, { from = 'open', name = 'file.json', type = 'application/json', opener } = {}) {
	prepare(window);
	const { document } = window;
	(opener || document.getElementById(BUTTONS[from])).click();
	const dialog = await until(() => document.querySelector('.open-file-dialog'), 1500);
	if (!dialog) return { error: 'the window did not open', heading: '', dialog: null };
	const input = dialog.querySelector('.open-file-input');
	const files = [contents].flat().map((content, index) => (content instanceof window.File ? content
		: new window.File([content], index ? `${index}-${name}` : name, { type })));
	Object.defineProperty(input, 'files', { configurable: true, value: files });
	// A browser empties the list with the value; jsdom refuses to for a list
	// set by hand.
	Object.defineProperty(input, 'value', { configurable: true, writable: true, value: '' });
	input.dispatchEvent(new window.Event('change', { bubbles: true }));
	const error = () => dialog.querySelector('#open-file-error')?.textContent || '';
	const found = () => dialog.querySelector('.open-file-found h3');
	if (!await until(() => error() || found())) return { error: 'the window named nothing', heading: '', dialog };
	return { error: error(), heading: found()?.textContent || '', dialog };
}

// Presses a button on the card: its main one, or the one named by `act`.
function pressFound(dialog, act = '') {
	const button = dialog.querySelector(`.open-file-acts ${act ? `[data-act="${act}"]` : '.btn'}`);
	button.click();
	return button;
}

async function openFile(window, contents, options = {}) {
	const chosen = await chooseFile(window, contents, options);
	if (chosen.error) return chosen.error;
	pressFound(chosen.dialog, options.act);
	return '';
}

// The question or notice the press leads to, or null when none comes.
async function appDialog(window) {
	const shown = () => window.document.querySelector('.app-confirm-overlay, .app-notice-overlay');
	await until(shown);
	return shown();
}

// The same steps as one browser expression, for an audit file whose text the
// expression `text` gives. It resolves to '' once the audit is being opened,
// or to what the window said.
function openFileScript(text, name = 'audit.json') {
	return `(async () => {
		document.getElementById('${BUTTONS.open}').click();
		const dialog = document.querySelector('.open-file-dialog');
		const input = dialog.querySelector('.open-file-input');
		const transfer = new DataTransfer();
		transfer.items.add(new File([${text}], ${JSON.stringify(name)}, { type: 'application/json' }));
		input.files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		const error = () => dialog.querySelector('#open-file-error')?.textContent || '';
		const main = () => dialog.querySelector('.open-file-acts .btn');
		while (!error() && !main()) await new Promise(resolve => setTimeout(resolve, 20));
		if (!error()) main().click();
		return error();
	})()`;
}

module.exports = { openFile, chooseFile, pressFound, appDialog, openFileScript };
