// End-to-end exchange for the untested answer and combinations not tested:
// the Scanner's real guided logic and export builder produce the file, the
// Scanner's own validator accepts it, and the Workbench imports it through
// its real "Import Scanner findings" control.
//
// Run: node tests/js/smoke_scanner_not_tested_exchange.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', () => {});
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { VirtualConsole } = require('jsdom');
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
const { watchAppModals } = require('./helpers/app-modals.js');
const { bootWorkbench } = require('./helpers/boot-workbench.js');
const { openFile } = require('./helpers/open-file.js');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

function bootApp(seed) {
	const virtualConsole = new VirtualConsole();
	const state = { reloaded: false };
	virtualConsole.on('jsdomError', err => {
		if (/navigation|reload/i.test(err && err.message || '')) { state.reloaded = true; return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const { window } = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			watchAppModals(win, { confirmAnswer: true });
			win.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
		},
	});
	return { window, state };
}

function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition() || Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

console.log('Scanner to Workbench: untested answers and combinations not tested');

const guided = ScannerGuided.defaultGuided();
ScannerGuided.applyAnswer(guided, 'q-p2-error-identification', {
	answer: 'untested', untestedReason: 'No test account could reach the form.',
});
ScannerGuided.applyAnswer(guided, 'q-p2-keyboard-access', {
	answer: 'yes',
	untestedCombinations: [
		{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA was not installed.' },
		{ browser: 'Safari', assistiveTech: '', reason: 'No Mac was available.' },
	],
});
const session = {
	scannerVersion: '0.1.0', engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	pages: {}, findings: [], guided,
};
const exported = ScannerExport.buildScannerExport(session, { exportedAt: '2026-09-24T12:00:00.000Z' });
const problems = ScannerExport.validateScannerExport(exported);
assert(Array.isArray(problems) && problems.length === 0, `the Scanner validator accepts the export (${JSON.stringify(problems)})`);

const untestedEntry = (exported.checklistAnswers || []).find(a => a.question === 'q-p2-error-identification');
assert(!!untestedEntry && untestedEntry.answer === 'untested'
	&& untestedEntry.untestedReason === 'No test account could reach the form.',
	'the export carries the untested answer with its reason');
const keyboardEntry = (exported.checklistAnswers || []).find(a => a.question === 'q-p2-keyboard-access');
assert(!!keyboardEntry && keyboardEntry.answer === 'yes' && JSON.stringify(keyboardEntry.untestedCombinations) === JSON.stringify([
	{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA was not installed.' },
	{ browser: 'Safari', assistiveTech: '', reason: 'No Mac was available.' },
]), 'the export carries combinations on a yes answer, with an empty assistive technology for a browser-only gap');

const seed = {
	projectDetails: {
		'project-title': 'Untested exchange smoke', 'project-url': 'https://www.example.org',
		automatedTools: [], automatedToolNoErrors: {},
		contacts: [{ name: 'Team', email: 'team@example.org', phone: '', other: '', methods: ['email'] }],
	},
	samplePages: [], checklist: {}, findings: [], elementLog: [], elementInventory: {}, preferences: {},
};
const { window, state } = bootApp(seed);
openFile(window, JSON.stringify(exported), { from: 'scanner', name: 'scanner-findings.json' });

waitFor(() => state.reloaded, () => {
	assert(state.reloaded, 'the Workbench saves the import');
	const audit = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	const untested = audit.checklist['q-p2-error-identification'];
	assert(!!untested && untested.answer === 'untested'
		&& untested.untestedReason === 'No test account could reach the form.',
		'the Workbench stores the untested answer with its reason');
	const keyboard = audit.checklist['q-p2-keyboard-access'];
	const gaps = (keyboard && keyboard.untestedCombinations || [])
		.map(gap => `${gap.browser}/${gap.assistiveTech}/${gap.reason}`);
	assert(!!keyboard && keyboard.answer === 'yes'
		&& JSON.stringify(gaps) === JSON.stringify(['Firefox/NVDA/NVDA was not installed.', 'Safari//No Mac was available.']),
		`the Workbench stores both combinations on the yes answer (${gaps.join(' | ')})`);
	window.close();
	console.log(failures ? `\n${failures} failure(s)` : '\nAll checks passed.');
	process.exit(failures ? 1 : 0);
});
