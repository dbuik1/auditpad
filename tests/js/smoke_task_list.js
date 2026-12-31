// Focused smoke for the sidebar task list and the three writing jobs Phase 7
// leaves after an import.
//
// A complete Scanner audit leaves three jobs in the Workbench — report
// details, the summary, and areas to follow up (docs/VISION.md). The sidebar
// task list names those three beside the phase rows, tracks each from the
// data the final review already reads, and signs the auditor to the section
// that answers it. It is informational: nothing in it gates export.
//
// What this pins:
//   * the task list carries the three writing jobs, in report order;
//   * each row's state follows the audit data, not a stored flag;
//   * each row signs to the section that answers it;
//   * typing coalesces into one render rather than one per keystroke;
//   * the export review is identical whatever the rows say;
//   * a stored postImportGuideDismissed preference is left alone and changes
//     nothing, so an audit that stored it still opens.
//
// Run: node tests/js/smoke_task_list.js   (requires jsdom)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', () => {});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const INDEX_HTML = path.join(ROOT, 'index.html');
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const { watchAppModals } = require('./helpers/app-modals.js');
const { openFile } = require('./helpers/open-file.js');
const { functionSource } = require('./helpers/source-text.js');

const html = fs.readFileSync(INDEX_HTML, 'utf8');
// index.html's script order is the load-order contract, so the boot reads the
// list out of the page rather than repeating it. Comments are stripped first,
// so the commented optional organisation-config.js never loads.
const SOURCES = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g)].map(m => m[1]);

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); return; }
	failures += 1;
	console.error('  FAIL ' + msg);
}

function bootApp(seed, options = {}) {
	const virtualConsole = new VirtualConsole();
	const state = { reloaded: false };
	virtualConsole.on('jsdomError', err => {
		if (/navigation|reload/i.test((err && err.message) || '')) { state.reloaded = true; return; }
		console.error('JSDOM ERROR:', (err && err.stack) || err);
	});
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.scrollIntoView = () => {};
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.URL.createObjectURL = () => 'blob:writing-jobs-smoke';
	window.URL.revokeObjectURL = () => {};
	const modalWatch = watchAppModals(window, { confirmAnswer: true });
	window.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
	// The plain follow-up editor keeps its fields on the page, so the row's
	// follow-up state can be driven without opening the organiser dialog.
	if (options.plainFollowUps) window.localStorage.setItem('a11yLinearWorkspaceSettings', JSON.stringify({ followupStructured: false }));
	SOURCES.forEach(src => window.eval(fs.readFileSync(path.join(ROOT, src), 'utf8')));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { window, state, modalWatch };
}

function storedAudit(window) {
	return JSON.parse(window.localStorage.getItem('a11yAuditData'));
}

function rows(window) {
	return Array.from(window.document.querySelectorAll('#task-list .task-list-item'));
}

const JOBS = WorkbenchCopy.taskList.jobs;
const WRITING_JOBS = [JOBS.details, JOBS.summary, JOBS.followup];

// The list's three status words, read from the function every phase row
// states its status through, so each assertion names a state rather than its
// wording. The function is not reachable from the window, so its source is
// read.
const taskListStatus = new Function(`return ${functionSource('taskListStatus')};`)();
const STATUS = {
	notStarted: taskListStatus(0, 1),
	inProgress: taskListStatus(1, 2),
	complete: taskListStatus(1, 1),
};

// The numbers in a row's count line, so a count is checked without its wording.
const countsOf = meta => (meta.match(/\d+/g) || []).join(',');

function writingRows(window) {
	return rows(window).filter(row => WRITING_JOBS.includes((row.querySelector('.task-list-link')?.textContent || '').trim()));
}

function rowState(window, title) {
	const row = rows(window).find(item => (item.querySelector('.task-list-link')?.textContent || '').trim() === title);
	if (!row) return null;
	return {
		row,
		link: row.querySelector('.task-list-link'),
		status: (row.querySelector('.task-list-status')?.textContent || '').trim(),
		meta: (row.querySelector('.task-list-count')?.textContent || '').trim(),
	};
}

// The list coalesces the typing path: a row read in the same tick as the
// keystroke would still be the row as it stood before it, so typing waits for
// the list to settle before anything reads it.
const TASK_LIST_SETTLE_MS = 450;
const settle = ms => new Promise(resolve => setTimeout(resolve, ms));

async function type(window, field, value) {
	field.value = value;
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
	await settle(TASK_LIST_SETTLE_MS);
}

// jsdom delivers FileReader results late once the app is booted, so poll for
// the expected effect rather than sleeping a fixed time.
function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition() || Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

// The smallest real Scanner session: one scanned page carrying one reportable
// finding, run through the extension's own export builder.
const scannerExport = ScannerExport.buildScannerExport({
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	pages: {
		'https://www.example.org/library': {
			url: 'https://www.example.org/library',
			title: 'Library',
			scannedAt: '2026-07-14T10:00:00.000Z',
			elementTypes: ['images'],
			violationCount: 1,
		},
	},
	findings: [{
		id: 'sf-1', ruleId: 'image-alt', status: 'violation', advisory: false, severity: 'critical',
		description: 'Images do not have a text alternative, so their content is not available to screen reader users.',
		wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
		elements: [{ target: '#hero img', html: '<img>' }], elementCount: 1,
		recommendation: 'Ensure all images have a meaningful text alternative.', recommendationKind: 'curated-recommendation',
		screenshot: null, resolution: null,
	}],
}, { exportedAt: '2026-07-14T12:00:00.000Z' });

const seed = {
	projectDetails: {
		'project-title': 'Writing jobs smoke',
		'project-url': 'https://www.example.org',
		automatedTools: ['axe'],
		contacts: [{ name: 'Team', email: 'team@example.org', phone: '', other: '', methods: ['email'] }],
	},
	samplePages: [],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	followUpItems: [],
	preferences: {},
};

console.log('Cold start');

const cold = bootApp(seed);
assert(rows(cold.window).length > 3, `the sidebar carries the task list (${rows(cold.window).length} rows)`);
assert(writingRows(cold.window).length === 3, 'the three writing jobs are on the list before any import');

const coldFollowUp = rowState(cold.window, JOBS.followup);
assert(coldFollowUp.status === STATUS.notStarted && coldFollowUp.meta !== '' && countsOf(coldFollowUp.meta) === '',
	`an audit with nothing to follow up reads as outstanding (${coldFollowUp.status} – ${coldFollowUp.meta})`);

console.log('Scanner import');

openFile(cold.window, JSON.stringify(scannerExport), { from: 'scanner', name: 'scanner-findings.json' });

async function afterImport() {
	assert(cold.state.reloaded, 'the import saves and reloads');
	const imported = storedAudit(cold.window);
	assert(Array.isArray(imported.scannerRuns) && imported.scannerRuns.length === 1,
		'the import records a scanner run');
	assert(imported.preferences.postImportGuideDismissed === undefined,
		'the import adds no visibility flag of its own');
	cold.modalWatch.stop();

	// The reload the import ends with: the landing state is a fresh boot from
	// the audit the import stored.
	const landed = bootApp(imported, { plainFollowUps: true });
	console.log('Landing state after the reload');

	const titles = writingRows(landed.window).map(row => (row.querySelector('.task-list-link')?.textContent || '').trim());
	assert(JSON.stringify(titles) === JSON.stringify(WRITING_JOBS),
		`the three jobs are the three the vision names, in report order (${titles.join(', ')})`);
	assert(writingRows(landed.window).every(row => row.querySelectorAll('.task-list-status').length === 1
		&& (row.querySelector('.task-list-status').textContent || '').trim().length > 1),
		'each row states its status as a word, never colour alone');
	assert(writingRows(landed.window).every(row => {
		const link = row.querySelector('.task-list-link');
		const described = (link.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
		return described.length === 2 && described.every(id => !!landed.window.document.getElementById(id));
	}), 'each row points its link at the count and the status it carries');

	console.log('States track the audit data');

	const summaryBefore = rowState(landed.window, JOBS.summary);
	assert(summaryBefore.status === STATUS.notStarted && summaryBefore.meta === WorkbenchCopy.taskList.summaryMeta(0, 1),
		`an unwritten summary reads as outstanding and counts what it has to cover (${summaryBefore.status} – ${summaryBefore.meta})`);

	// The imported finding carries a recommendation, so Phase 7 lands with the
	// follow-up action already made.
	const followUpBefore = rowState(landed.window, JOBS.followup);
	assert(followUpBefore.status === STATUS.complete && countsOf(followUpBefore.meta) === '1',
		`an imported recommendation lands as a follow-up action (${followUpBefore.status} – ${followUpBefore.meta})`);
	assert(storedAudit(landed.window).followUpItems[0].text === 'Ensure all images have a meaningful text alternative.',
		'the follow-up action starts as the imported recommendation');

	const detailsBefore = rowState(landed.window, JOBS.details);
	assert(detailsBefore.status === STATUS.inProgress && /^\d+$/.test(countsOf(detailsBefore.meta)),
		`part-filled report details count what is left (${detailsBefore.status} – ${detailsBefore.meta})`);

	// Filling one of the counted fields moves the count, so the row reads the
	// details form rather than a stored figure. Every row is derived from the
	// whole audit, so the keystrokes coalesce: the list follows the typing
	// rather than each character of it.
	const detailCount = meta => Number(meta.split(' ')[0]);
	const summaryDetail = landed.window.document.getElementById('project-summary');
	summaryDetail.value = 'A library catalogue and account service.';
	summaryDetail.dispatchEvent(new landed.window.Event('input', { bubbles: true }));
	assert(rowState(landed.window, JOBS.details).meta === detailsBefore.meta,
		'a single keystroke does not re-derive the whole list');
	await settle(TASK_LIST_SETTLE_MS);
	assert(detailCount(rowState(landed.window, JOBS.details).meta) === detailCount(detailsBefore.meta) - 1,
		`completing a report detail lowers the count once the typing settles (${rowState(landed.window, JOBS.details).meta})`);

	// Every row signs to the section that answers it.
	assert(rowState(landed.window, JOBS.details).link.dataset.target === JSON.stringify({ type: 'section', id: 'fs-details' }),
		'report details signs to the details section');
	assert(rowState(landed.window, JOBS.summary).link.dataset.target === JSON.stringify({ type: 'question', id: 's-summary-text' }),
		'the summary signs to the summary field');
	assert(rowState(landed.window, JOBS.followup).link.dataset.target === JSON.stringify({ type: 'section', id: 'fs-summary' }),
		'areas to follow up signs to the final report section');
	assert(rowState(landed.window, JOBS.summary).link.getAttribute('href') === '#fs-summary'
		&& rowState(landed.window, JOBS.details).link.getAttribute('href') === '#fs-details',
		'each row is a link to the fieldset that holds the job');

	// Following the link opens the fieldset the job lives in.
	rowState(landed.window, JOBS.summary).link.dispatchEvent(new landed.window.Event('click', { bubbles: true, cancelable: true }));
	assert(!landed.window.document.querySelector('#fs-summary > .fieldset-content').classList.contains('is-collapsed'),
		'following a row opens the section that answers it');
	assert(rowState(landed.window, JOBS.summary).link.getAttribute('aria-current') === 'step',
		'the section being worked in is marked as the current step');

	const onlyCurrent = job => {
		const links = landed.window.document.querySelectorAll('#task-list .task-list-link[aria-current="step"]');
		return links.length === 1 && links[0] === rowState(landed.window, job).link;
	};
	assert(onlyCurrent(JOBS.summary), 'only the chosen summary row is current');
	rowState(landed.window, JOBS.followup).link.click();
	assert(onlyCurrent(JOBS.followup), 'choosing areas to follow up moves the current step within the same section');
	rowState(landed.window, JOBS.summary).link.click();

	// Write the summary through the field the auditor types into.
	const summaryField = landed.window.document.querySelector('textarea[data-question-id="s-summary-text"][data-input-key="details"]');
	assert(!!summaryField, 'the summary field is in the workspace');
	await type(landed.window, summaryField, 'Keyboard access fails across the sample.\n\nContrast fails on the account tables.');
	assert(onlyCurrent(JOBS.summary), 'the summary stays the only current row after typing refreshes the list');
	const summaryAfter = rowState(landed.window, JOBS.summary);
	assert(summaryAfter.status === STATUS.inProgress && summaryAfter.meta === WorkbenchCopy.taskList.summaryMeta(2, 1),
		`a written summary stays in progress while a finding is not covered in it (${summaryAfter.status} – ${summaryAfter.meta})`);

	// Covering every item completes the summary.
	const written = storedAudit(landed.window);
	const coveredAudit = { ...written, summaryCoverage: Object.fromEntries((written.findings || []).map(finding => [`automated:${finding.id}`, true])) };
	const covered = bootApp(coveredAudit);
	const summaryCovered = rowState(covered.window, JOBS.summary);
	assert(summaryCovered.status === STATUS.complete && summaryCovered.meta === WorkbenchCopy.taskList.summaryMeta(2, 0),
		`a written summary that covers every item is complete (${summaryCovered.status} – ${summaryCovered.meta})`);
	assert(summaryCovered.row.querySelector('.task-list-status').classList.contains('is-complete'),
		'a completed job marks its status cell as complete');
	covered.modalWatch.stop();
	covered.window.close();

	// The row reads the follow-up actions themselves, so clearing the one that
	// landed returns it to outstanding: the state is derived, never latched.
	const followUpField = landed.window.document.querySelector('.follow-up-manager .fu-text');
	assert(!!followUpField, 'the follow-up action renders its field');
	await type(landed.window, followUpField, '');
	assert(rowState(landed.window, JOBS.followup).status === STATUS.notStarted,
		'clearing the follow-up action returns the row to outstanding');
	await type(landed.window, followUpField, 'Fix the missing image text alternatives.');
	const followUpTyped = rowState(landed.window, JOBS.followup);
	assert(followUpTyped.status === STATUS.complete && countsOf(followUpTyped.meta) === '1',
		`rewriting the follow-up action flips the follow-up row back (${followUpTyped.status} – ${followUpTyped.meta})`);

	// Add an area to follow up through the follow-up manager. An empty one
	// counts for nothing until it says something.
	const addFollowUp = landed.window.document.querySelector('.follow-up-manager .fu-add-plain');
	assert(!!addFollowUp, 'the follow-up manager offers its add control');
	addFollowUp.click();
	assert(countsOf(rowState(landed.window, JOBS.followup).meta) === '1',
		'an empty follow-up action is not counted');
	const addedField = landed.window.document.querySelector('.follow-up-manager .followup-plain-row:last-child .fu-text');
	await type(landed.window, addedField, 'Retest the library catalogue after the fix.');
	const followUpAfter = rowState(landed.window, JOBS.followup);
	assert(followUpAfter.status === STATUS.complete && countsOf(followUpAfter.meta) === '2',
		`a second written follow-up action is counted (${followUpAfter.status} – ${followUpAfter.meta})`);

	console.log('Nothing is gated');

	const reviewIssues = win => {
		win.document.getElementById('export-json-btn').click();
		const overlay = win.document.querySelector('.final-review-overlay');
		const items = Array.from(overlay.querySelectorAll('.validation-list li')).map(li => li.textContent.trim());
		const exportAction = overlay.querySelector('[data-act="anyway"]');
		const gated = !exportAction || exportAction.disabled;
		overlay.querySelector('[data-act="back"]').click();
		return { items, gated };
	};
	const review = reviewIssues(landed.window);
	assert(!review.gated, 'the export action stays available whatever the task list says');
	assert(!review.items.some(text => /remaining jobs|task list/i.test(text)),
		'the task list adds no export blocker or warning of its own');

	console.log('Audits saved before the card was retired');

	const legacy = storedAudit(landed.window);
	legacy.preferences = { ...(legacy.preferences || {}), postImportGuideDismissed: true };
	const reopened = bootApp(legacy);
	assert(writingRows(reopened.window).length === 3,
		'a stored dismissal no longer hides anything');
	assert(storedAudit(reopened.window).preferences.postImportGuideDismissed === true,
		'the stored preference is left exactly as it was found');
	const legacyReview = reviewIssues(reopened.window);
	assert(!legacyReview.gated, 'the stored preference gates nothing either');

	[cold, landed, reopened].forEach(app => {
		app.modalWatch.stop();
		app.window.close();
	});

	console.log(failures ? `\nFAILED (${failures})` : '\nWriting-job task list checks passed');
	process.exit(failures ? 1 : 0);
}

waitFor(() => cold.state.reloaded, () => {
	afterImport().catch(error => {
		console.error('UNCAUGHT:', (error && error.stack) || error);
		process.exit(2);
	});
});
