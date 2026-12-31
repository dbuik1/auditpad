// Focused smoke test for the queue-driven summary editor.
//
// Proves: the editor is a full-height two-pane writing surface - the summary
// field on the left, the list to cover on the right, each column scrolling on its
// own; the queue's current issue shows the wording the report will print, taken
// from the one composer the report preview and the Word generator already read,
// with the recorded evidence listed beside it under its own labels rather than
// run on to the end of that wording; "Up next" carries the rest of the queue -
// every uncovered issue after the current one, one compact line each, with the
// wording and the evidence kept for the issue on show - and the covered fold
// sits at the bottom; typing writes the summary without rebuilding the queue,
// which only a coverage change or a fresh open does; the paragraph and word count still reads
// the stored text the way the generator reads it; the audit fact picker and the
// "How this will print" preview do not sit between the writer and the queue,
// while the picker stays available to the follow-up organiser that also uses it;
// the organisation summary sentences still insert through the browser's own
// insertText command; and the coverage keys and the mark-covered shortcut
// survive the change, so an audit written before it keeps its covered flags.
// With the editor closed the summary is a plain field whatever the workspace
// components say; Hide guidance leaves the editor one plain field and is
// remembered; and the jump on each item is off unless its setting is on.
//
// Run: node tests/js/smoke_summary_composer.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');
const { orderedIn } = require('./helpers/ordering.js');
const { bracedBlockAfter, functionSource, functionBlock, constantValues } = require('./helpers/source-text.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
// The contract loads before the renderer, and the contract-order smoke checks
// that by first literal occurrence - keep report-content-contract.js named
// ahead of the script.js read.
const scriptSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'app', 'style.css'), 'utf8');
const workbenchSource = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-method.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-exports.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-document.js'), 'utf8') + '\n' +
	scriptSource;
const modules = [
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
	'workbench-settings.js',
	'workbench-settings-screen.js',
	'workbench-settings-ai.js',
	'keyboard-chords.js',
	'workbench-keyboard.js',
	'workbench-storage.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');
// The queue's evidence labels are a frozen object in script.js; reading them
// from there keeps the lookups below on the product's own labels.
const scriptConstant = name => {
	const found = constantValues(scriptSource, new RegExp(`^${name}$`))[0];
	return found ? new Function(`return ${found.value};`)() : {};
};
const QUEUE_LABELS = scriptConstant('SUMMARY_QUEUE_LABELS');
const QUEUE_SCREENSHOT = scriptConstant('SUMMARY_QUEUE_SCREENSHOT');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

// jsdom implements no editing commands, so the command is recorded here and
// applied by hand. Recording it is the point: an insertion has to go through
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

function boot(audit, profileValues) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
	if (profileValues) window.FettleContentProfileOverrides = { id: 'organisation-summary-example', version: 1, values: profileValues };
	window.eval(modules);
	window.eval(workbenchSource);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return window;
}

// The wording of the first failing criterion is written report-ready, with the
// structured fields still stored beside it - the shape a Scanner import leaves
// behind, and the shape the old queue concatenated into one run-on line.
const WRITTEN_WORDING = 'Images on the home page carry no text alternative.';
const LEGACY_IMPACT = 'blind users cannot know what the images show';
const LEGACY_OBSERVED = 'the banner images have empty alt attributes';
const LEGACY_COMPONENT = 'the promotional banner';
const AUTOMATED_DESCRIPTION = 'Form fields do not have an associated label, so screen reader users are not told what to enter.';

function fullAudit(summaryText, extra = {}) {
	return Object.assign({
		projectDetails: {
			'project-title': 'Customer Portal',
			'project-url': 'https://example.test',
			browsers: ['Chrome', 'Firefox'],
			browserVersions: { Chrome: '125', Firefox: '126' },
			automatedTools: ['axe'],
			contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		},
		samplePages: [
			{ id: 'home', name: 'Home', url: 'https://example.test' },
			{ id: 'search', name: 'Branch search', url: 'https://example.test/search' },
		],
		checklist: {
			'q-p1-alttext-exists': {
				answer: 'no',
				pages: ['home'],
				reportText: WRITTEN_WORDING,
				component: LEGACY_COMPONENT,
				observed: LEGACY_OBSERVED,
				impact: LEGACY_IMPACT,
			},
			'q-p2-keyboard-access': {
				answer: 'no',
				pages: ['search'],
				component: 'the filter chip row',
				observed: 'the filter chips cannot be reached with Tab',
				impact: 'keyboard users cannot narrow the results',
			},
			'q-p1-page-title': { answer: 'yes' },
			's-summary-text': summaryText === undefined ? undefined : { details: summaryText },
		},
		findings: [
			{
				id: 1,
				section: 'p1-automated',
				tool: 'axe',
				description: AUTOMATED_DESCRIPTION,
				page: 'home',
				wcagCriteria: [{ wcagText: '4.1.2 Name, Role, Value' }],
			},
		],
		elementInventory: {},
		followUpItems: [],
	}, extra);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function openEditor(window) {
	window.document.querySelector('#linear-mode-container .summary-editor-open-btn')
		.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	return window.document.querySelector('.summary-editor-modal');
}

function setWorkspaceComponent(window, key, on) {
	const { document } = window;
	openSettingsPage(document, 'screen');
	const box = document.querySelector(`.linear-workspace-component-toggle[value="${key}"]`);
	if (box.checked !== on) box.click();
	closeSettings(document);
}

const textOf = node => (node?.textContent || '').replace(/\s+/g, ' ').trim();
// The numbers in a line of text, so a count is checked without its wording.
const countsIn = node => (textOf(node).match(/\d+/g) || []).join(',');
const rowWording = row => Array.from(row.querySelectorAll('.summary-helper-snippet p')).map(textOf);
const rowEvidence = row => Array.from(row.querySelectorAll('.summary-helper-evidence-row'))
	.map(item => [textOf(item.querySelector('dt')), textOf(item.querySelector('dd'))]);

async function run() {
	console.log('Summary editor: queue-driven full-screen prose');

	/* ---- two panes, the writing field and the queue ---- */
	{
		const window = boot(fullAudit('Overall the site has barriers.'));
		const { document } = window;
		const modal = openEditor(window);
		assert(!!modal, 'the summary editor opens');

		const layout = modal.querySelector('.summary-editor-layout');
		assert(!!layout && layout.children.length === 2
			&& layout.children[0].classList.contains('summary-editor-main')
			&& layout.children[1].classList.contains('summary-helper-panel'),
			'the editor is two panes: the writing field, then the list to cover');
		assert(!!modal.querySelector('.summary-editor-main #summary-editor-text'),
			'the writing field sits in the left pane');
		assert(!!modal.querySelector('.summary-helper-panel .summary-helper .summary-helper-row'),
			'the list to cover sits in the right pane');
		assert(document.activeElement === modal.querySelector('#summary-editor-text'),
			'the editor opens with the caret in the writing field');
		assert(!!modal.querySelector('.summary-editor-tools .summary-count-line'),
			'the aids below the field are grouped under the field, not between it and the queue');

		/* ---- the panes scroll separately, at full page height ---- */
		// jsdom cannot lay the sheet out, so the sheet rule is read;
		// tests/js/smoke_wide_layout.js measures it.
		const sheetBlock = /\.modal\.sheet\s*\{([^}]*)\}/.exec(css)?.[1] || '';
		assert(modal.classList.contains('sheet') && /height:\s*calc\(100% - [\d.]+rem\)/.test(sheetBlock),
			'the editor fills the page height less a scrim gutter');
		const layoutBlock = /\.summary-editor-modal \.summary-editor-layout\s*\{([^}]*)\}/.exec(css)?.[1] || '';
		assert(/overflow:\s*hidden/.test(layoutBlock) && /align-items:\s*stretch/.test(layoutBlock),
			'the two columns stretch to the dialog height and the layout itself does not scroll');
		assert(/grid-template-columns:[^;]*1\.1fr/.test(layoutBlock),
			'the writing column is the wider of the two');
		assert(/\.summary-editor-modal \.summary-editor-main\s*\{[^}]*overflow:\s*auto/.test(css),
			'the writing column scrolls on its own');
		assert(/\.summary-editor-modal \.summary-helper\s*\{[^}]*overflow:\s*auto/.test(css),
			'the queue column scrolls on its own');
		assert(/\.summary-editor-modal \.summary-editor-text\s*\{[^}]*min-height:\s*min\(58vh, 32rem\)/.test(css),
			'the writing field starts tall');
		window.close();
	}

	/* ---- the queue quotes the report, it does not restate it ---- */
	{
		const window = boot(fullAudit(''));
		const { document } = window;
		const modal = openEditor(window);
		const current = modal.querySelector('.summary-helper-row.is-current');
		assert(!!current && current.dataset.summaryKey === 'criterion:q-p1-alttext-exists',
			'the current issue is the first failing criterion in report order');
		assert(textOf(current.querySelector('.summary-helper-report .summary-helper-subhead')) !== '',
			'the current issue names the wording it is quoting');

		const wording = rowWording(current);
		assert(wording.length === 1 && wording[0] === WRITTEN_WORDING,
			'the current issue shows exactly the wording the report will print');
		assert(!wording.join(' ').includes(LEGACY_IMPACT),
			'the quoted wording carries no user-impact clause appended to its end');
		assert(!wording.join(' ').includes(LEGACY_OBSERVED) && !wording.join(' ').includes(LEGACY_COMPONENT),
			'the quoted wording carries no structured field appended to its end');

		const evidence = rowEvidence(current);
		const evidenceMap = new Map(evidence);
		assert(!!current.querySelector('.summary-helper-evidence .summary-helper-subhead'),
			'the recorded evidence sits beside the wording under its own heading');
		assert(evidenceMap.get(QUEUE_LABELS.pages) === 'Home', 'the evidence names the pages the failure was recorded against');
		assert(evidenceMap.get(QUEUE_LABELS.criteria) === '1.1.1 Non-text Content', 'the evidence names the criterion');
		assert(evidenceMap.get(QUEUE_LABELS.impact) === LEGACY_IMPACT, 'the user impact is listed as evidence under its own label');
		assert(evidenceMap.get(QUEUE_LABELS.observed) === LEGACY_OBSERVED, 'the observed behaviour is listed as evidence under its own label');
		assert(evidenceMap.get(QUEUE_LABELS.component) === LEGACY_COMPONENT, 'the affected component is listed as evidence under its own label');
		assert(!!QUEUE_SCREENSHOT.missing && evidenceMap.get(QUEUE_LABELS.screenshot) === QUEUE_SCREENSHOT.missing, 'the evidence states whether a screenshot was recorded');

		/* ---- the same wording the report preview shows ---- */
		document.querySelector('.add-details-btn[data-question-id="q-p1-alttext-exists"]')
			.dispatchEvent(new window.Event('click', { bubbles: true }));
		const previewLines = Array.from(document.querySelectorAll('#details-for-q-p1-alttext-exists .report-preview-entry > p')).map(textOf);
		assert(previewLines.includes(WRITTEN_WORDING) && previewLines.every(line => wording.includes(line) || !line.startsWith('Images')),
			'the queue and the report preview show the same wording for the same criterion');

		/* ---- only the issue on show carries that weight ---- */
		const upcomingRows = Array.from(modal.querySelectorAll('.summary-helper-upcoming .summary-helper-row'));
		assert(upcomingRows.length === 2, 'every remaining uncovered issue is listed under Up next');
		assert(upcomingRows.every(row => !row.querySelector('.summary-helper-report')
			&& !row.querySelector('.summary-helper-evidence')
			&& !row.querySelector('.summary-helper-snippet')),
			'an upcoming issue carries no report wording and no evidence of its own');
		assert(upcomingRows.every(row => !!row.querySelector('.summary-helper-title')
			&& !!row.querySelector('.summary-helper-meta')
			&& !!row.querySelector('.summary-coverage-check')),
			'an upcoming issue is one line: what it is, where it was found, and its covered tick');
		// Following a jump closes the editor, so by default nothing in it leaves.
		assert(!modal.querySelector('.summary-evidence-jump-btn'),
			'the editor carries no jump to a related check by default');
		window.close();
	}

	/* ---- the jumps come back through their one workspace setting ---- */
	{
		const window = boot(fullAudit(''));
		const { document } = window;
		setWorkspaceComponent(window, 'summaryJumps', true);
		const modal = openEditor(window);
		const rows = Array.from(modal.querySelectorAll('.summary-helper-row'));
		const jumps = Array.from(modal.querySelectorAll('.summary-evidence-jump-btn'));
		assert(rows.length > 0 && jumps.length === rows.length,
			'with the setting on, every item to cover carries one jump');
		const copy = window.WorkbenchCopy.summaryQueue;
		assert(jumps.every(btn => [copy.openCheck, copy.openFinding].includes(textOf(btn))),
			'each jump reads as the queue copy names it');
		jumps[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		assert(!document.querySelector('.summary-editor-modal'), 'following a jump closes the editor');
		window.close();
	}

	/* ---- Hide guidance leaves a plain field at full width ---- */
	{
		const window = boot(fullAudit('Overall.'));
		const { document } = window;
		const modal = openEditor(window);
		const toggle = modal.querySelector('.summary-guidance-toggle');
		assert(!!toggle && !toggle.checked && !modal.classList.contains('is-plain'),
			'the editor opens with its guidance shown');
		toggle.checked = true;
		toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
		assert(modal.classList.contains('is-plain'), 'Hide guidance turns the editor plain');
		assert(JSON.parse(window.localStorage.getItem('a11yLinearWorkspaceSettings') || '{}').summaryHelper === false,
			'the choice is kept in the workspace settings');
		const field = modal.querySelector('#summary-editor-text');
		field.focus();
		field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }));
		assert(!JSON.parse(window.localStorage.getItem('a11yAuditData')).summaryCoverage?.['criterion:q-p1-alttext-exists'],
			'with the list hidden, the shortcut marks nothing covered');
		modal.querySelector('[data-act="close"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		assert(!document.querySelector('.summary-editor-modal'), 'Close shuts the plain editor');
		const reopened = openEditor(window);
		assert(reopened.classList.contains('is-plain') && reopened.querySelector('.summary-guidance-toggle').checked,
			'the editor opens plain again until the guidance is shown');
		window.close();
	}

	/* ---- current issue, then Up next, then the covered fold ---- */
	{
		const window = boot(fullAudit('', { summaryCoverage: { 'automated:1': true } }));
		const modal = openEditor(window);
		const queue = modal.querySelector('.summary-helper-queue');
		const order = Array.from(queue.children).map(node => node.className.split(' ')[0]);
		assert(orderedIn(order, 'summary-helper-row', 'summary-helper-upcoming', 'summary-helper-covered'),
			'the current issue leads, Up next follows, and the covered fold closes the queue');
		const upNext = queue.querySelector('.summary-helper-upcoming');
		assert(upNext.tagName === 'DETAILS' && upNext.open && countsIn(upNext.querySelector('summary')) === '1',
			'Up next is a disclosure, open beside the editor, that states how many findings are still waiting');
		assert(queue.querySelectorAll('.summary-helper-upcoming .summary-helper-row').length === 1,
			'every uncovered issue after the current one is listed');
		const fold = queue.querySelector('.summary-helper-covered');
		assert(fold.tagName === 'DETAILS' && !fold.open && countsIn(fold.querySelector('summary')) === '1',
			'the covered fold stays closed while uncovered issues remain');
		assert(!!fold.querySelector('.summary-helper-row.is-covered[data-summary-key="automated:1"]'),
			'a coverage flag stored before this editor keeps its issue marked as covered');
		// One of three covered: two failed checks and one automated finding.
		assert(countsIn(queue.querySelector('.summary-helper-progress')) === '1,3,2,1',
			'the queue states how much of it is covered', queue.querySelector('.summary-helper-progress').textContent);

		/* ---- the current issue heads the queue as a heading ---- */
		assert(queue.querySelector('.summary-helper-row.is-current .summary-helper-title').tagName === 'H4',
			'the current issue is a heading under the queue heading');
		assert(Array.from(queue.querySelectorAll('.summary-helper-row.is-current .summary-helper-subhead'))
			.every(node => node.tagName === 'H5'),
			'the wording and the evidence sit one level under the current issue');
		window.close();
	}

	/* ---- marking covered while typing ---- */
	{
		const window = boot(fullAudit('Overall.'));
		const { document } = window;
		const modal = openEditor(window);
		const field = modal.querySelector('#summary-editor-text');
		const key = modal.querySelector('.summary-helper-row.is-current .summary-coverage-check').dataset.summaryKey;
		assert(key === 'criterion:q-p1-alttext-exists', 'the coverage key is the stored criterion key');
		assert(modal.querySelector('.summary-helper-row.is-current .summary-coverage-check')
			.getAttribute('aria-keyshortcuts') === 'Control+Shift+Enter',
			'the current issue announces the shortcut that marks it covered');
		field.focus();
		field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }));
		assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).summaryCoverage[key] === true,
			'Ctrl+Shift+Enter marks the current issue covered from the writing field');
		assert(document.activeElement === field, 'the shortcut leaves the caret in the writing field');
		assert(document.querySelector('.summary-editor-modal .summary-helper-row.is-current').dataset.summaryKey
			=== 'criterion:q-p2-keyboard-access',
			'the queue advances to the next uncovered issue');

		/* ---- the wording follows whichever issue is on show ---- */
		const composed = document.querySelector('.summary-editor-modal .summary-helper-row.is-current');
		const composedText = textOf(composed.querySelector('.summary-helper-snippet'));
		assert(composedText.split(/(?<=\.)\s+/)[0].includes('Branch search'),
			'a criterion with no written wording is quoted through the report contract, starting with its page reference');
		assert(orderedIn(composedText, 'Branch search', 'the filter chip row'),
			'the composed wording follows the contract field order');

		field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }));
		const automated = document.querySelector('.summary-editor-modal .summary-helper-row.is-current');
		assert(automated.dataset.summaryKey === 'automated:1', 'the automated finding takes its turn as the current issue');
		assert(textOf(automated.querySelector('.summary-helper-snippet')) === AUTOMATED_DESCRIPTION,
			'an automated finding is quoted in full, as the report prints it');
		assert(!textOf(automated.querySelector('.summary-helper-title')).includes('...'),
			'the automated finding title carries no truncated copy of its description');
		window.close();
	}

	/* ---- typing writes the summary, it does not rebuild the queue ---- */
	{
		const window = boot(fullAudit(''));
		const { document } = window;
		const modal = openEditor(window);
		const field = modal.querySelector('#summary-editor-text');
		const currentRow = modal.querySelector('.summary-helper-row.is-current');
		const upcomingRow = modal.querySelector('.summary-helper-upcoming .summary-helper-row');
		field.value = 'The service has barriers on the home page.';
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
		assert(modal.querySelector('.summary-helper-row.is-current') === currentRow
			&& modal.querySelector('.summary-helper-upcoming .summary-helper-row') === upcomingRow,
			'typing in the editor leaves the queue rows exactly as they were');

		const check = modal.querySelector('.summary-helper-row.is-current .summary-coverage-check');
		check.checked = true;
		check.dispatchEvent(new window.Event('change', { bubbles: true }));
		const advanced = modal.querySelector('.summary-helper-row.is-current');
		assert(advanced !== currentRow && advanced.dataset.summaryKey === 'criterion:q-p2-keyboard-access',
			'marking an issue covered rebuilds the queue and advances it');
		window.close();
	}

	/* ---- the removals ---- */
	{
		const window = boot(fullAudit('First paragraph.\n\nSecond paragraph.\nSoft break inside it.'));
		const { document } = window;
		const modal = openEditor(window);
		assert(!modal.querySelector('.audit-fact-picker'), 'the editor offers no audit fact picker');
		assert(!modal.querySelector('.summary-print-preview'), 'the editor offers no print preview');
		assert(!/How this will print/.test(document.body.innerHTML), 'no surface offers the print preview');
		assert(!/summaryPrintPreviewHTML/.test(scriptSource), 'the print preview is gone from the source, not merely hidden');
		assert(functionSource('auditFactPickerHTML') !== '' && /followup-facts-/.test(scriptSource),
			'the fact picker remains available to the follow-up organiser that also uses it');

		const counts = modal.querySelector('.summary-count-line');
		assert(!!counts && counts.getAttribute('aria-live') === 'polite' && counts.getAttribute('aria-atomic') === 'true',
			'the count line is a polite atomic live region');
		assert(countsIn(counts) === '2,8', 'the count states paragraphs and words');
		assert(!/\b(limit|maximum|too long)\b/i.test(counts.textContent), 'the count states no cap');

		const field = modal.querySelector('#summary-editor-text');
		field.value = 'One.\n\nTwo.\n\nThree.';
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
		assert(countsIn(counts) === '2,8', 'the count waits for the typing to settle');
		await wait(900);
		assert(countsIn(counts) === '3,3', 'the count follows the settled text');

		const emptyWindow = boot(fullAudit(''));
		const emptyModal = openEditor(emptyWindow);
		assert(countsIn(emptyModal.querySelector('.summary-count-line')) === '0,0',
			'an empty summary counts nothing');
		emptyWindow.close();
		window.close();
	}

	/* ---- the setting, reachable from the modal, and lossless either way ---- */
	{
		const window = boot(fullAudit('Paragraph one.\n\nParagraph two.'));
		const { document } = window;
		const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['s-summary-text'].details;
		const before = stored();

		// The setting has one place, Settings › Audit screen; the editor carries
		// a link to it rather than a switch of its own.
		const modal = openEditor(window);
		const followLink = () => {
			const link = modal.querySelector('.workspace-setting-link[data-workspace-component="summaryComposer"]');
			link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			return link;
		};
		const link = followLink();
		const aids = () => document.querySelector('.settings-page .linear-workspace-component-toggle[value="summaryComposer"]');
		assert(!!aids() && aids().checked && document.activeElement === aids(),
			'the editor’s link opens Settings › Audit screen with focus on the aids, on by default');
		aids().click();
		closeSettings(document);
		assert(JSON.parse(window.localStorage.getItem('a11yLinearWorkspaceSettings') || '{}').summaryComposer === false,
			'the link reaches the same workspace component setting');
		assert(document.activeElement === link && !!document.querySelector('.summary-editor-modal'),
			'closing Settings returns to the link in the still-open editor');
		assert(!modal.querySelector('.summary-count-line'), 'turning the aids off leaves the editor field bare');
		assert(!!modal.querySelector('#summary-editor-text'), 'the editing surface is still the same textarea');
		assert(!!modal.querySelector('.summary-helper-row'), 'the list to cover is not a composition aid and stays');
		assert(stored() === before, 'turning the aids off leaves the stored summary byte-identical');

		modal.querySelector('#summary-editor-text').value = `${before} Written with the aids off.`;
		modal.querySelector('#summary-editor-text').dispatchEvent(new window.Event('input', { bubbles: true }));
		// Typing is coalesced, so leave the field: that is what commits it.
		modal.querySelector('#summary-editor-text').dispatchEvent(new window.Event('focusout', { bubbles: true }));
		const plainText = stored();

		followLink();
		aids().click();
		closeSettings(document);
		assert(stored() === plainText, 'turning the aids back on leaves the stored summary byte-identical');
		assert(countsIn(modal.querySelector('.summary-count-line')) === '2,9',
			'the returning count reads the text written while the aids were off');

		// The header's Settings reaches the same one setting.
		setWorkspaceComponent(window, 'summaryComposer', false);
		assert(!document.querySelector('.summary-editor-modal .summary-count-line'),
			'Settings › Audit screen governs the open editor too');
		window.close();
	}

	/* ---- with the editor closed, the summary is a plain field ---- */
	{
		// Every component on, so nothing below is absent only because a
		// preset turned it off.
		const window = boot(fullAudit('One paragraph only.'));
		const { document } = window;
		window.WorkbenchUtils.LINEAR_WORKSPACE_COMPONENTS
			.filter(c => !c.locked)
			.forEach(c => setWorkspaceComponent(window, c.key, true));
		const section = document.querySelector('#linear-mode-container textarea[data-question-id="s-summary-text"]')
			.closest('.summary-writing-workspace');
		assert(!!section.querySelector('textarea[data-input-key="details"]') && !!section.querySelector('.summary-editor-open-btn'),
			'the closed summary offers its field and the way into the editor');
		assert(!section.querySelector('.summary-helper-panel, .summary-helper-row, .summary-count-line, .summary-composer-slot, .summary-insert-panel, .ai-summary-slot'),
			'the closed summary carries no list to cover, no count, no inserts and no AI draft');
		assert(!section.querySelector('.field-hint') && !section.querySelector('textarea').hasAttribute('aria-describedby'),
			'the closed summary carries no instruction beside its field');
		window.close();
	}

	/* ---- the organisation sentences still insert ---- */
	{
		const SENTENCE = 'In summary, the website does have some non-compliances with the accessibility regulations that would benefit from being fixed.';
		const window = boot(fullAudit('Overall.'), { summaryInserts: [SENTENCE] });
		const calls = installExecCommand(window);
		const modal = openEditor(window);
		assert(modal.querySelector('#summary-insert-heading').textContent === window.WorkbenchCopy.summaryInserts.heading,
			'the organisation sentences render in the editor');
		assert(!!modal.querySelector('.summary-editor-tools .summary-insert-panel'),
			'the organisation sentences sit under the writing field, beside its count');
		modal.querySelector('.summary-insert-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		assert(calls.length === 1 && calls[0].command === 'insertText',
			'the insert goes through the browser insertText command, keeping it undoable');
		assert(modal.querySelector('#summary-editor-text').value === `Overall. ${SENTENCE}`,
			'the sentence lands at the end of what is already written');
		assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['s-summary-text'].details
			=== modal.querySelector('#summary-editor-text').value,
			'the insertion persists through the same path typing uses');
		window.close();
	}

	/* ---- source pins ---- */
	{
		assert(/return reportComposer\(\[qId\]\)\.checkLines\(qId\)/.test(functionSource('criterionQueueReportLines')),
			'a criterion queue entry is composed by the report composer, not by the queue');
		assert(/const description = String\(reportComposer\(\[\]\)\.findingFields\(finding\)\.description/.test(functionSource('automatedQueueReportLines')),
			'an automated queue entry is the description the report prints');
		assert(!/ans\.reportText,\s*ans\.component/.test(scriptSource),
			'the queue no longer concatenates the report wording with the structured fields');
		assert(/detail: summaryQueueDetail\(\(\) => \(\{/.test(scriptSource),
			'the wording and the evidence are derived for the row that shows them, not for the whole queue');
		const editorInput = bracedBlockAfter(scriptSource, "textarea.addEventListener('input', () =>");
		assert(!!editorInput && !/refreshSummaryHelpers/.test(editorInput),
			'the summary editor typing path binds no queue rebuild');
		const coverageChange = functionBlock('handleSummaryCoverageChange');
		assert(/cb\.addEventListener\('change', \(\) => handleSummaryCoverageChange\(container, cb\)\)/.test(scriptSource)
			&& !!coverageChange && /markSummaryIssueCovered\(key/.test(coverageChange) && /refreshSummaryHelpers\(/.test(coverageChange),
			'the coverage change path is what rebuilds the queue');
		assert(/document\.execCommand\('insertText', false, addition\)/.test(scriptSource),
			'insertion at the caret goes through the insertText command in the source');
		assert(!/\.contentEditable\s*=/.test(scriptSource) && !/<(?:div|p|span)[^>]*contenteditable/i.test(scriptSource),
			'no editing surface is made contenteditable');
		assert(/split\(\/\\n\\s\*\\n\+\//.test(scriptSource),
			'the paragraph rule matches the generator: a run of blank lines starts a paragraph');
		const inlineSlots = scriptSource.match(/class="summary-composer-slot" data-composer-context="inline"/g) || [];
		assert(inlineSlots.length === 1,
			'only the Guided step carries an inline count slot; the Linear field is plain until its editor opens');
		const generator = fs.readFileSync(path.join(ROOT, 'report-kit', 'generate_report.py'), 'utf8');
		assert(/re\.sub\(r'\\n\\s\*\\n\+', '\\a'/.test(generator),
			'the generator still turns a run of blank lines into a Word paragraph break');
	}
}

run().then(() => {
	console.log(failures ? `\nFAILED (${failures})` : '\nAll summary editor checks passed');
	process.exit(failures ? 1 : 0);
}).catch(error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
