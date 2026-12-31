// Focused smoke test for the Workbench side of the Scanner live bridge.
// The Workbench must advertise itself on the root element, answer
// sample-page requests, refuse pushed exports the auditor declines, and
// merge accepted ones through the same path as the file-based import —
// never importing anything without the confirmation prompt.
//
// Run: node tests/js/smoke_workbench_bridge.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', () => {});
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
const ScannerImportCopy = require(path.join(ROOT, 'app', 'workbench-copy.js')).scannerImport;

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

const vc = new VirtualConsole();
let reloaded = false;
vc.on('jsdomError', err => {
	if (/navigation|reload/i.test(err && err.message || '')) { reloaded = true; return; }
	console.error('JSDOM ERROR:', err && err.stack || err);
});

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
const { watchAppModals } = require('./helpers/app-modals.js');
const modalWatch = watchAppModals(window, { confirmAnswer: false });
const confirmPrompts = modalWatch.state.dialogs;

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: { 'project-title': 'Bridge smoke', 'project-url': 'https://www.example.org', automatedTools: ['axe'], contacts: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://www.example.org' }],
	checklist: {},
	findings: [],
	elementInventory: {},
	preferences: {},
}));
window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);

window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

const received = [];
window.addEventListener('message', e => {
	if (e.data && typeof e.data.type === 'string' && /^a11y-workbench-/.test(e.data.type)) received.push(e.data);
});

function post(data, source) {
	window.dispatchEvent(new window.MessageEvent('message', { data, source: source === undefined ? window : source, origin: 'http://localhost' }));
}

function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition() || Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

console.log('Workbench bridge');

assert(window.document.documentElement.getAttribute('data-a11y-workbench') === '1', 'the Workbench advertises itself on the root element');

// Sample-page request.
post({ type: 'a11y-scanner-request-pages' });
waitFor(() => received.some(m => m.type === 'a11y-workbench-pages'), () => {
	const pages = received.find(m => m.type === 'a11y-workbench-pages');
	assert(!!pages && pages.samplePages.length === 1 && pages.samplePages[0].id === 'home', 'the Workbench answers with its sample-page list');

	// A message from a foreign source window must be ignored entirely.
	received.length = 0;
	post({ type: 'a11y-scanner-request-pages' }, null);
	setTimeout(() => {
		assert(received.length === 0, 'messages from a foreign source window are ignored');

		// A pushed export the auditor declines must change nothing.
		const exportData = ScannerExport.buildScannerExport({
			scannerVersion: '0.2.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
			pages: { 'https://www.example.org/library': { url: 'https://www.example.org/library', title: 'Library', scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: ['images'], violationCount: 1 } },
			findings: [{
				id: 'sf-1', ruleId: 'image-alt', status: 'violation', advisory: false, severity: 'critical',
				description: 'Images do not have a text alternative, so their content is not available to screen reader users.',
				wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
				pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
				elements: [{ target: 'img', html: '<img>' }], elementCount: 1,
				screenshot: 'data:image/png;base64,LIB', resolution: null,
			}],
		});
		modalWatch.state.confirmAnswer = false;
		received.length = 0;
		post({ type: 'a11y-scanner-export', payload: exportData });
		waitFor(() => received.some(m => m.type === 'a11y-workbench-import-result'), () => {
			const declined = received.find(m => m.type === 'a11y-workbench-import-result');
			assert(confirmPrompts.some(p => p.includes(ScannerImportCopy.bridgeMessage(1, 1, 0))), 'the auditor is asked before anything is imported');
			assert(!!declined && declined.ok === false, 'a declined push reports back as not imported');
			assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).findings.length === 0, 'a declined push changes nothing');

			// Accepted push merges through the same path as the file import.
			modalWatch.state.confirmAnswer = true;
			received.length = 0;
			post({ type: 'a11y-scanner-export', payload: exportData });
			waitFor(() => received.some(m => m.type === 'a11y-workbench-import-result'), () => {
				const result = received.find(m => m.type === 'a11y-workbench-import-result');
				assert(!!result && result.ok === true && result.summary.includes(ScannerImportCopy.imported(1)), 'an accepted push reports its merge summary back to the Scanner');
				const audit = JSON.parse(window.localStorage.getItem('a11yAuditData'));
				assert(audit.findings.length === 1 && audit.findings[0].tool === 'Auditpad Scanner', 'the pushed finding was merged and saved');
				assert(audit.samplePages.length === 2, 'the scanned page joined the sample set');
				waitFor(() => reloaded, () => {
					assert(reloaded, 'the Workbench reloads to rebuild every surface from the merged state');
					console.log(failures ? `\nFAILED (${failures})` : '\nAll Workbench bridge checks passed');
					process.exit(failures ? 1 : 0);
				});
			});
		});
	}, 300);
});
