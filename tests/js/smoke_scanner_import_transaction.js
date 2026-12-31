// Focused smoke test for Scanner-import transactionality.
// Run: node tests/js/smoke_scanner_import_transaction.js   (requires jsdom)
process.on('uncaughtException', error => { console.error('UNCAUGHT:', error && error.stack || error); process.exit(2); });
process.on('unhandledRejection', () => {});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openFile } = require('./helpers/open-file.js');

const ROOT = path.join(__dirname, '..', '..');
const ScannerImportCopy = require(path.join(ROOT, 'app', 'workbench-copy.js')).scannerImport;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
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
function assert(condition, message) {
	if (condition) console.log(`  ✓ ${message}`);
	else { console.error(`  ✗ ${message}`); failures++; }
}

function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition() || Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

function importScannerFile(window, payload) {
	openFile(window, JSON.stringify(payload), { from: 'scanner', name: 'scanner-findings.json' });
}

const seed = {
	projectDetails: { 'project-title': 'Transactional import smoke', automatedTools: [] },
	samplePages: [{ id: 'existing-page', name: 'Existing page', url: 'https://example.test/existing' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

const SCREENSHOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const scannerExport = {
	format: 'accessibility-audit-scanner-export',
	version: 1,
	tool: 'Auditpad Scanner',
	samplePages: [{ id: 'scanner-new-page', name: 'New page', url: 'https://example.test/new' }],
	findings: [{
		id: 'scanner-finding',
		description: 'The new page contains an image without a text alternative.',
		wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		pages: ['scanner-new-page'],
		image: SCREENSHOT,
	}],
	elementInventory: { images: ['scanner-new-page'] },
};

console.log('Scanner import transaction rollback');

const virtualConsole = new VirtualConsole();
const state = { alerts: [], reloaded: false };
virtualConsole.on('jsdomError', error => {
	if (/navigation|reload/i.test(error && error.message || '')) { state.reloaded = true; return; }
	// jsdom has no canvas, so the screenshot compression stage cannot
	// re-encode anything here and passes the original bytes through. That is
	// the behaviour the checks below assert; the notice itself is noise.
	if (/Not implemented: HTMLCanvasElement/i.test(error && error.message || '')) return;
	console.error('JSDOM ERROR:', error && error.stack || error);
});
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
const { window } = dom;
window.scrollIntoView = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
const { watchAppModals } = require('./helpers/app-modals.js');
const modalWatch = watchAppModals(window, { confirmAnswer: true });
state.alerts = modalWatch.state.dialogs;
window.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);
window.eval(fs.readFileSync(path.join(ROOT, 'app', 'workbench-storage.js'), 'utf8'));
window.eval(fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8'));
window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

const baseline = window.localStorage.getItem('a11yAuditData');
const baselineLastModified = window.localStorage.getItem('a11yLastModified');
const baselineSaveStatus = window.document.getElementById('save-status').getAttribute('aria-label');
const bridgePageResponses = [];
window.addEventListener('message', event => {
	if (event.data?.type === 'a11y-workbench-pages') bridgePageResponses.push(event.data.samplePages);
});
function readInMemoryPages(then) {
	const responseCount = bridgePageResponses.length;
	window.dispatchEvent(new window.MessageEvent('message', {
		source: window,
		data: { type: 'a11y-scanner-request-pages' },
	}));
	waitFor(() => bridgePageResponses.length > responseCount, () => then(bridgePageResponses[bridgePageResponses.length - 1]));
}
// A payload that throws part-way through being read. Enumerable, so the
// screenshot compression pass that now runs before the merge meets it too:
// a pass that cannot complete must hand the payload on as it arrived rather
// than swallow the import, leaving the merge to fail transactionally.
const lateConversionFailure = { ...scannerExport };
Object.defineProperty(lateConversionFailure, 'coverage', {
	enumerable: true,
	get() { throw new Error('Simulated late conversion failure'); },
});
window.dispatchEvent(new window.MessageEvent('message', {
	source: window,
	data: { type: 'a11y-scanner-export', payload: lateConversionFailure },
}));

waitFor(() => state.alerts.length >= 2, () => {
	assert(state.alerts.some(message => message.includes(ScannerImportCopy.transactionFailed)), 'a late conversion failure is reported');
	assert(window.localStorage.getItem('a11yAuditData') === baseline, 'a late conversion failure leaves storage unchanged');
	assert(!window.sessionStorage.getItem('a11yAuditSessionMessage'), 'a late conversion failure queues no success notice');
	readInMemoryPages(pagesAfterConversionFailure => {
		assert(pagesAfterConversionFailure.length === 1 && pagesAfterConversionFailure[0].id === 'existing-page', 'a late conversion failure leaves in-memory audit state unchanged');

		state.alerts.length = 0;
		const storagePrototype = Object.getPrototypeOf(window.localStorage);
		const originalSetItem = storagePrototype.setItem;
		let failAfterWrite = true;
		storagePrototype.setItem = function (key, value) {
			if (key === 'a11yAuditData' && failAfterWrite) {
				failAfterWrite = false;
				originalSetItem.call(this, key, value);
				throw new Error('Simulated late storage failure');
			}
			return originalSetItem.call(this, key, value);
		};

		importScannerFile(window, scannerExport);
		waitFor(() => state.alerts.length > 0, () => {
			assert(state.alerts.some(message => message.includes(ScannerImportCopy.storageFailed)), 'a late commit failure is reported');
			assert(window.localStorage.getItem('a11yAuditData') === baseline, 'a failed commit restores the exact stored audit');
			assert(window.localStorage.getItem('a11yLastModified') === baselineLastModified, 'a failed commit does not change the dirty timestamp');
			assert(window.document.getElementById('save-status').getAttribute('aria-label') === baselineSaveStatus, 'a failed commit does not change save status');
			assert(!window.sessionStorage.getItem('a11yAuditSessionMessage'), 'a failed commit queues no success notice');
			assert(!state.reloaded, 'a failed commit does not reload');

			readInMemoryPages(pagesAfterCommitFailure => {
				assert(pagesAfterCommitFailure.length === 1 && pagesAfterCommitFailure[0].id === 'existing-page', 'a failed commit leaves in-memory audit state unchanged');
				storagePrototype.setItem = originalSetItem;
				importScannerFile(window, scannerExport);
				waitFor(() => !!window.sessionStorage.getItem('a11yAuditSessionMessage'), () => {
					const saved = JSON.parse(window.localStorage.getItem('a11yAuditData'));
					const notice = JSON.parse(window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
					assert(saved.samplePages.length === 2 && saved.findings.length === 1, 'the next successful import commits one clean draft');
				// Screenshots pass through the compression stage before the
				// merge. Where the environment cannot re-encode an image, the
				// bytes that arrived are what gets stored.
				assert(saved.findings[0].images[0] === SCREENSHOT, 'the imported screenshot survives the compression stage');
					assert((notice && notice.message || '').includes(ScannerImportCopy.imported(1)), 'failed drafts did not leak into the next import');
					evidenceStoreSection();
				});
			});
		});
	});
});

// ---------------------------------------------------------------------------
// The same transaction, with an evidence store behind it
// ---------------------------------------------------------------------------
// A Scanner import retains its screenshots before the shell that names them is
// offered to storage. A commit that fails must therefore still leave the
// stored audit exactly as it was, holding no reference to anything; and a
// retention that fails must leave the store whole rather than half written.
const { installIndexedDb } = require('./helpers/indexeddb-memory');
const SECOND_SCREENSHOT = 'data:image/jpeg;base64,ZmV0dGxlIHNjcmVlbnNob3Q=';
const twoShotExport = {
	...scannerExport,
	findings: [
		scannerExport.findings[0],
		{
			id: 'scanner-finding-2',
			description: 'A second page contains an image without a text alternative.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			pages: ['scanner-new-page'],
			image: SECOND_SCREENSHOT,
		},
	],
};

// With a database the Workbench reads the stored audit before it builds the
// interface, so a window is ready once the project title exists. The audit
// lives in the database's kv store from then on.
function bootEvidenceWindow(options = {}) {
	const evidenceConsole = new VirtualConsole();
	const evidenceState = { reloaded: false };
	evidenceConsole.on('jsdomError', error => {
		const message = String(error && error.message || '');
		if (/navigation|reload/i.test(message)) { evidenceState.reloaded = true; return; }
		if (/Not implemented: HTMLCanvasElement/i.test(message)) return;
		console.error('JSDOM ERROR:', error && error.stack || error);
	});
	const evidenceDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: evidenceConsole, url: 'http://localhost/' });
	const evidenceWindow = evidenceDom.window;
	evidenceWindow.scrollIntoView = () => {};
	evidenceWindow.HTMLElement.prototype.scrollIntoView = () => {};
	evidenceWindow.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	const evidenceModals = watchAppModals(evidenceWindow, { confirmAnswer: true });
	evidenceWindow.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
	const idb = installIndexedDb(evidenceWindow);
	if (options.estimate) Object.defineProperty(evidenceWindow.navigator, 'storage', { configurable: true, value: { estimate: async () => options.estimate } });
	evidenceWindow.eval(questionBank);
	evidenceWindow.eval(workbenchProfile);
	evidenceWindow.eval(reportProse);
	evidenceWindow.eval(workbenchUtils);
	evidenceWindow.eval(workbenchQuestionPack);
	evidenceWindow.eval(workbenchEvidence);
	evidenceWindow.eval(fs.readFileSync(path.join(ROOT, 'app', 'workbench-storage.js'), 'utf8'));
	evidenceWindow.eval(fs.readFileSync(path.join(ROOT, 'app', 'workbench-library.js'), 'utf8'));
	evidenceWindow.eval(fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8'));
	evidenceWindow.eval(script);
	evidenceWindow.document.dispatchEvent(new evidenceWindow.Event('DOMContentLoaded'));
	return { window: evidenceWindow, idb, state: evidenceState, dialogs: evidenceModals.state.dialogs };
}

function screenshotStore(idb) {
	return idb.databases.get('a11yAudit').stores.get('screenshots') || new Map();
}

function storedAudit(idb) {
	return idb.store('kv').get('a11yAuditData') || null;
}

function retainedBeforeRefusal(idb, count) {
	const refusal = idb.log.lastIndexOf('error:put:kv:a11yAuditData');
	return refusal >= 0 && idb.log.slice(0, refusal).filter(line => line.startsWith('put:screenshots:')).length === count;
}

function whenBooted(evidence, then) {
	waitFor(() => !!evidence.window.document.getElementById('project-title'), then);
}

function evidenceStoreSection() {
	// A commit the store refuses.
	const refused = bootEvidenceWindow();
	whenBooted(refused, () => {
	const refusedBaseline = storedAudit(refused.idb);
	refused.idb.failWritesTo = 'kv';
	importScannerFile(refused.window, twoShotExport);
	// The byte-identical checks hold vacuously unless the import really reached
	// the commit, so wait for the refusal it raises and the retention before it.
	waitFor(() => refused.dialogs.some(text => text.includes(ScannerImportCopy.storageFailed)), () => {
		refused.idb.failWritesTo = '';
		assert(refused.dialogs.some(text => text.includes(ScannerImportCopy.storageFailed)), 'the import reached the commit and the refusal was reported');
		assert(retainedBeforeRefusal(refused.idb, 2), 'both screenshots were retained before the refused commit');
		assert(screenshotStore(refused.idb).size === 0, 'the refused commit removes the two unused screenshots');
		const afterRefusal = storedAudit(refused.idb);
		assert(!!refusedBaseline && afterRefusal === refusedBaseline, 'a failed commit leaves the stored audit byte-identical, evidence store or not');
		assert(!String(afterRefusal).includes('fettle-screenshot:'), 'a failed commit leaves no reference in the stored audit');
		assert(!refused.state.reloaded, 'a failed commit does not reload');
		refused.window.close();

		// What the refusal says, and what it measures. A retained screenshot is
		// a reference of about twenty bytes in the stored form, so removing one
		// frees nothing worth naming, and a measurement taken on the inline
		// draft would report a size the browser was never asked for.
		const bigShot = `data:image/png;base64,${'A'.repeat(240000)}`;
		const bigExport = { ...scannerExport, findings: [{ ...scannerExport.findings[0], image: bigShot }] };
		const measured = bootEvidenceWindow({ estimate: { usage: 1024 * 1024, quota: 2 * 1024 * 1024 } });
		whenBooted(measured, () => {
		measured.idb.failWritesTo = 'kv';
		importScannerFile(measured.window, bigExport);
		waitFor(() => measured.dialogs.some(text => text.includes(ScannerImportCopy.storageFailed)), () => {
			measured.idb.failWritesTo = '';
			const notice = measured.dialogs.find(text => text.includes(ScannerImportCopy.storageFailed)) || '';
			assert(notice.startsWith(ScannerImportCopy.storageFailed) && notice.length > ScannerImportCopy.storageFailed.length,
				'the refusal names the controls that free the space');
			assert(!/screenshot/i.test(notice),
				'the refusal no longer offers the screenshot remedy the evidence store made stale');
			const reportedKb = Number((notice.slice(ScannerImportCopy.storageFailed.length).match(/([\d.]+) KB/) || [])[1] || 0);
			assert(reportedKb > 0 && reportedKb < 100,
				`the refusal measures the stored form rather than the inline draft (reported ${reportedKb} KB of a 234 KB screenshot)`);
			assert(retainedBeforeRefusal(measured.idb, 1), 'the screenshot was retained before the shell was offered to storage');
			assert(screenshotStore(measured.idb).size === 0, 'the screenshot was removed after the refusal');
			measured.window.close();

			// The all-or-nothing property of the retention transaction itself.
			const partial = bootEvidenceWindow();
			whenBooted(partial, () => {
			partial.idb.failWritesTo = 'screenshots';
			importScannerFile(partial.window, twoShotExport);
			waitFor(() => {
				const stored = storedAudit(partial.idb) || '';
				return stored.includes(SCREENSHOT) && stored.includes(SECOND_SCREENSHOT);
			}, () => {
				assert(screenshotStore(partial.idb).size === 0, 'a refused retention leaves no blob behind, not a half-written pair');
				const partialStored = storedAudit(partial.idb) || '';
				assert(partialStored.includes(SCREENSHOT) && partialStored.includes(SECOND_SCREENSHOT), 'a refused retention keeps both screenshots inline rather than dropping them');
				partial.window.close();

				// The ordinary case.
				const committed = bootEvidenceWindow();
				whenBooted(committed, () => {
				importScannerFile(committed.window, twoShotExport);
				waitFor(() => (storedAudit(committed.idb) || '').includes('fettle-screenshot:'), () => {
					const shell = storedAudit(committed.idb) || '';
					assert(shell.includes('fettle-screenshot:') && !shell.includes('data:image/'), 'a committed import stores references rather than screenshot bytes');
					assert(screenshotStore(committed.idb).size === 2, 'one blob lands per distinct imported screenshot');
					const saved = JSON.parse(shell);
					assert(saved.samplePages.length === 2 && saved.findings.length === 2, 'the committed import is otherwise the same import');
					committed.window.close();

					// Repeat Scanner import onto an existing same-answer check merges new pages and a missing screenshot.
					const Bank = require(path.join(ROOT, 'app', 'question-bank.js'));
					const Evidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));
					const ReportProse = require(path.join(ROOT, 'app', 'report-prose.js'));
					let seq = 0;
					const draft = {
						projectDetails: {},
						samplePages: [{ id: 'p1', name: 'Home', url: 'https://example.test/home' }],
						checklist: { 'q-p2-visible-labels': { answer: 'no', pages: ['p1'] } },
						findings: [],
						elementLog: [],
						elementInventory: {},
					};
					const merged = Evidence.mergeScannerImportIntoDraft(draft, {
						format: 'accessibility-audit-scanner-export',
						version: 2,
						tool: 'Auditpad Scanner',
						samplePages: [
							{ id: 'sp1', name: 'Home', url: 'https://example.test/home' },
							{ id: 'sp2', name: 'Contact', url: 'https://example.test/contact' },
						],
						findings: [],
						checklistAnswers: [
							{ question: 'q-p2-visible-labels', answer: 'no', pages: ['sp2'], image: SCREENSHOT },
						],
					}, { format: 'accessibility-audit-scanner-export', maxVersion: 2, bank: Bank, reportProse: ReportProse, newId: () => `imp-${++seq}` });
					const mergedAnswer = draft.checklist['q-p2-visible-labels'];
					assert(merged.ok && mergedAnswer.image === SCREENSHOT
						&& mergedAnswer.pages.includes('p1') && mergedAnswer.pages.length === 2,
						'repeat Scanner import fills missing screenshot and merges new pages on same-answer checks');

					console.log(failures ? `\nFAILED (${failures})` : '\nAll Scanner import transaction checks passed');
					process.exit(failures ? 1 : 0);
				});
				});
			});
			});
		});
		});
	});
	});
}
