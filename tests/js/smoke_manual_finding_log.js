// Log a finding from the sidebar, for something found by hand.
//
// Proves: the tool field offers "None – found by hand" first and starts on
// it, while an automated finding still has to name its tool; a finding saved
// with no tool and no criterion exports blank tool and criteria cells rather
// than an internal placeholder; the confirmation names where the finding is
// listed and its jump opens that row; and saving it leaves every progress
// line as it was on the shipped sample audit.
//
// Run: node tests/js/smoke_manual_finding_log.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');
const FettleReportExports = require(path.join(ROOT, 'app', 'report-exports.js'));

const FIXTURE = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json'), 'utf8');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const text = node => (node && node.textContent || '').replace(/\s+/g, ' ').trim();

// Quoted fields may hold commas, quotes and line breaks.
function parseCsv(source) {
	const rows = [];
	let row = [];
	let field = '';
	let quoted = false;
	for (let i = 0; i < source.length; i++) {
		const char = source[i];
		if (quoted) {
			if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
			else if (char === '"') quoted = false;
			else field += char;
		} else if (char === '"') quoted = true;
		else if (char === ',') { row.push(field); field = ''; }
		else if (char === '\n' || char === '\r') {
			if (char === '\r' && source[i + 1] === '\n') i++;
			row.push(field); rows.push(row); row = []; field = '';
		} else field += char;
	}
	if (field || row.length) { row.push(field); rows.push(row); }
	return rows;
}

async function main() {
	let csv = '';
	// The CSV download clicks a link, a navigation jsdom does not implement.
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (/navigation/i.test(err && err.message || '')) return;
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const { window, document, close } = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', FIXTURE);
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.URL.createObjectURL = () => 'blob:manual-finding-smoke';
			win.URL.revokeObjectURL = () => {};
			const NativeBlob = win.Blob;
			win.Blob = function (parts, options) {
				if (options && /text\/csv/.test(options.type || '')) csv = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
				return new NativeBlob(parts, options);
			};
		},
	});
	await wait(100);
	const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
	const progress = () => text(document.getElementById('progress-card'));

	console.log('The tool field');
	const progressBefore = progress();
	const findingsBefore = stored().findings.length;
	document.getElementById('add-evidence-btn').click();
	await wait(50);
	const tool = document.getElementById('finding-tool');
	check(tool && tool.options[0].value === '' && text(tool.options[0]) === window.WorkbenchCopy.findingDialog.toolNone,
		'the first tool choice is None – found by hand', tool && text(tool.options[0]));
	check(tool && tool.value === '', 'a finding logged from the sidebar starts on None – found by hand', tool && tool.value);

	const overlay = document.getElementById('finding-modal-overlay');
	const field = document.getElementById('finding-state');
	const cancel = document.getElementById('cancel-finding-btn');
	const escape = () => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	const prompt = () => document.querySelector('.app-confirm-overlay');
	const draft = 'Search panel open';
	for (const [route, leave] of [
		['Escape', escape],
		['Cancel', () => { cancel.focus(); cancel.click(); }],
		['backdrop', () => { field.blur(); overlay.click(); }],
	]) {
		field.focus();
		field.value = draft;
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
		leave();
		check(prompt() && document.activeElement === prompt().querySelector('[data-act="cancel"]'),
			route + ' asks before discarding and focuses the safe choice');
		if (!prompt()) break;
		if (route === 'Escape') escape();
		else if (route === 'backdrop') prompt().querySelector('.modal-close-btn').click();
		else prompt().querySelector('[data-act="cancel"]').click();
		await wait(0);
		check(!prompt() && !overlay.classList.contains('is-hidden') && document.activeElement === field && field.value === draft,
			route + ' lets the auditor return to the same field with the draft intact');
	}
	field.value = '';
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
	cancel.click();
	check(!prompt() && overlay.classList.contains('is-hidden'), 'reverting the changes allows immediate dismissal');
	document.getElementById('add-evidence-btn').click();
	await wait(0);

	console.log('\nSaving it');
	const description = document.getElementById('finding-description');
	description.value = 'The cookie banner close button has no accessible name.';
	description.dispatchEvent(new window.Event('input', { bubbles: true }));
	document.getElementById('save-finding-btn').click();
	await wait(300);
	const saved = stored().findings;
	const finding = saved[saved.length - 1];
	check(saved.length === findingsBefore + 1 && finding.description.startsWith('The cookie banner'), 'the finding is saved');
	check(!finding.tool, 'no tool is recorded for a finding found by hand', JSON.stringify(finding.tool));

	const message = document.querySelector('#session-message-region .session-message');
	const evidenceCopy = window.WorkbenchCopy.evidence;
	check(text(message).includes(evidenceCopy.savedToPage(evidenceCopy.notAssignedToPage)),
		'the confirmation names where the finding is listed', text(message));
	const jump = message && message.querySelector('.session-message-action');
	check(jump && text(jump) === evidenceCopy.openFinding, 'the confirmation offers a jump to the finding', text(jump));
	jump.click();
	await wait(100);
	const row = document.querySelector('.page-summary-panel .status-row-item[data-page-row="unassigned"]');
	check(row && row.open !== false && (document.activeElement === row || row.contains(document.activeElement)),
		'the jump opens the row the finding is listed in and moves focus there', document.activeElement && document.activeElement.outerHTML.slice(0, 120));
	check(row && text(row).includes('The cookie banner close button'), 'the row lists the new finding');

	check(progress() === progressBefore, 'saving the finding leaves every progress line as it was',
		`${progressBefore}\n       ${progress()}`);

	console.log('\nThe issue list');
	document.getElementById('export-issue-csv-btn').click();
	await wait(300);
	const rows = parseCsv(csv.replace(/^\uFEFF/, ''));
	const header = rows[0] || [];
	const issueRow = rows.find(cells => cells.some(cell => cell.includes('The cookie banner close button')));
	check(!!issueRow, 'the finding is in the issue list', csv.slice(0, 200));
	const cell = label => issueRow ? issueRow[header.indexOf(label)] : undefined;
	const toolLabel = FettleReportExports.ISSUE_COLUMNS.find(column => column.key === 'tool').label;
	check(cell(toolLabel) === '' && cell('WCAG criteria') === '',
		'the tool and criteria cells are blank for a finding found by hand with no criterion', JSON.stringify(issueRow));
	check(issueRow && !issueRow.some(value => /\bcustom\b/i.test(value)), 'no internal placeholder reaches the issue list', JSON.stringify(issueRow));

	console.log('\nAn automated finding');
	document.getElementById('cancel-finding-btn')?.click();
	const automatedButton = document.querySelector('.finding-logger[data-section-id="p1-automated"] .add-finding-btn');
	if (automatedButton) {
		automatedButton.click();
		await wait(50);
		const automatedTool = document.getElementById('finding-tool');
		check(automatedTool && !Array.from(automatedTool.options).some(option => option.value === ''),
			'an automated finding offers no None choice and still has to name its tool');
		document.getElementById('cancel-finding-btn')?.click();
	} else {
		check(false, 'the automated findings section offers its own Log button');
	}

	close();
	if (failures) {
		console.error(`\n${failures} manual-finding check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll manual-finding checks passed.');
	process.exit(0);
}

main().catch(error => { console.error(error && error.stack || error); process.exit(2); });
