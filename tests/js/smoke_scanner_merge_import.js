// Focused smoke test for the Scanner merge-import ("Import Scanner findings").
// The import file is built with the extension's real export builder
// (extension/shared/export.js), so this exercises both sides of the versioned
// contract: page mapping by URL, appended findings in the finding-modal shape,
// element-inventory feeding, per-tool no-error clearing, the clean-coverage
// confirmation prompt, and rejection of non-Scanner files.
//
// Run: node tests/js/smoke_scanner_merge_import.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', () => {});
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
const { watchAppModals } = require('./helpers/app-modals.js');
const { openFile } = require('./helpers/open-file.js');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const FileCopy = require(path.join(ROOT, 'app', 'workbench-file-kind.js')).COPY;
// The import notice prints its counts in a fixed order: the counts in its
// lead sentence, and in the whole notice.
const leadOf = message => String(message).split('. ')[0];
const numbersIn = text => (String(text).match(/\d+/g) || []).join(',');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const workbenchStorage = fs.readFileSync(path.join(ROOT, 'app', 'workbench-storage.js'), 'utf8');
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

// A window left open keeps its timers running, and with them its whole
// Workbench, until the process exits. Each scenario starts by closing the
// windows the one before it booted, so the run holds one scenario's windows
// and not all of them.
const bootedWindows = [];
function closeBootedWindows() {
	bootedWindows.splice(0).forEach(window => window.close());
}

function bootApp(seed, options = {}) {
	const vc = new VirtualConsole();
	const state = { reloaded: false, alerts: [] };
	vc.on('jsdomError', err => {
		if (/navigation|reload/i.test(err && err.message || '')) { state.reloaded = true; return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	bootedWindows.push(window);
	window.scrollIntoView = () => {};
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	const modalWatch = watchAppModals(window, { confirmAnswer: options.confirmAnswer !== false });
	state.alerts = modalWatch.state.dialogs;
	window.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
	window.eval(questionBank);
	window.eval(workbenchProfile);
	window.eval(reportProse);
	window.eval(workbenchUtils);
	window.eval(workbenchQuestionPack);
	window.eval(workbenchEvidence);
	window.eval(workbenchCopy);
	window.eval(workbenchStorage);
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { window, state };
}

// Resolves to what the file window said when it would not take the file.
const importScannerText = (window, text) => openFile(window, text, { from: 'scanner', name: 'scanner-findings.json' });
const importScannerFile = (window, exportData) => importScannerText(window, JSON.stringify(exportData));

function storedAudit(window) {
	return JSON.parse(window.localStorage.getItem('a11yAuditData'));
}

// jsdom delivers FileReader results noticeably late once the app is booted,
// so poll for the expected effect rather than sleeping a fixed time.
function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition()) { then(); return; }
	if (Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

// A representative Scanner session, run through the extension's real
// export builder so the envelope is exactly what the Scanner produces.
const scannerSession = {
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	pages: {
		'https://www.example.org/library': {
			url: 'https://www.example.org/library',
			title: 'Library',
			scannedAt: '2026-07-14T10:00:00.000Z',
			elementTypes: ['images', 'forms'],
			violationCount: 1,
		},
		'https://www.example.org/contact': {
			url: 'https://www.example.org/contact',
			title: 'Contact us',
			scannedAt: '2026-07-14T11:00:00.000Z',
			elementTypes: ['forms'],
			violationCount: 1,
		},
	},
	findings: [
		{
			id: 'sf-1', ruleId: 'image-alt', status: 'violation', advisory: false, severity: 'critical',
			description: 'Images do not have a text alternative, so their content is not available to screen reader users.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
			elements: [{ target: '#hero img', html: '<img>' }], elementCount: 1,
			recommendation: 'Ensure all images have a meaningful text alternative.', recommendationKind: 'curated-recommendation',
			screenshot: 'data:image/png;base64,LIB', resolution: null,
		},
		{
			id: 'sf-2', ruleId: 'select-name', status: 'violation', advisory: false, severity: 'serious',
			description: 'Select elements do not have an accessible name.',
			wcagCriteria: [
				{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' },
				{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' },
			],
			pageUrl: 'https://www.example.org/contact', pageTitle: 'Contact us',
			elements: [{ target: 'select', html: '<select>' }], elementCount: 2,
			screenshot: 'data:image/png;base64,CON', resolution: null,
		},
		// Advisory — the builder must keep this out of the export.
		{
			id: 'sf-3', ruleId: 'region', status: 'violation', advisory: true, severity: 'moderate',
			description: 'Content sits outside landmarks.', wcagCriteria: [],
			pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
			elements: [], elementCount: 0, screenshot: null, resolution: null,
		},
		// Unresolved needs-review — exported as a manual-check pointer, with
		// a question mapping the Workbench must validate and keep.
		{
			id: 'sf-4', ruleId: 'bypass', status: 'needsReview', advisory: false, severity: 'serious',
			description: 'The scan could not confirm a way to bypass repeated navigation.',
			wcagCriteria: [{ wcag: '2.4.1', wcagText: '2.4.1 Bypass Blocks' }],
			pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
			elements: [{ target: 'html', html: '<html>' }], elementCount: 1,
			screenshot: null, resolution: null,
			checkGuidance: 'Load the page fresh and press Tab once; confirm a working skip link appears.',
			workbenchQuestions: ['q-p2-skip-link', 'q-not-a-real-question'],
		},
	],
};
const scannerExport = ScannerExport.buildScannerExport(scannerSession, { exportedAt: '2026-07-14T12:00:00.000Z' });

const seed = {
	projectDetails: {
		'project-title': 'Merge-import smoke',
		'project-url': 'https://www.example.org',
		automatedTools: ['axe'],
		// Pre-existing confirmation that must be cleared when findings arrive.
		automatedToolNoErrors: { 'Auditpad Scanner': true },
		contacts: [{ name: 'Team', email: 'team@example.org', phone: '', other: '', methods: ['email'] }],
	},
	// Trailing slash and capital letters: URL matching must normalise.
	samplePages: [{ id: 'home', name: 'Library', url: 'https://www.example.org/Library/' }],
	checklist: {},
	findings: [{ id: 111, section: 'p1-automated', tool: 'axe', wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)', wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }], description: 'Existing axe finding.', image: 'data:image/png;base64,X', images: ['data:image/png;base64,X'], page: 'home', pages: ['home'] }],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

console.log('Scanner merge-import');

const { window, state } = bootApp(seed);

// A non-Scanner file must be rejected without touching the audit.
importScannerFile(window, { some: 'other json' }).then(refusal => {
	assert(refusal === FileCopy.unknown('scanner-findings.json'), 'JSON that Auditpad did not write is refused by name');
	assert(!state.reloaded, 'a rejected import does not reload the page');
	assert(storedAudit(window).findings.length === 1, 'a rejected import leaves the audit untouched');

	importScannerText(window, 'not json at all').then(unreadable => {
	assert(unreadable === FileCopy.damaged, `a .json file that is not JSON is refused as damaged (${unreadable})`);

	// A newer export version must be refused, not half-imported.
	importScannerFile(window, Object.assign({}, scannerExport, { version: 99 })).then(newer => {
		assert(newer === FileCopy.newer, 'a newer export version is refused with guidance');

		// The Scanner-side validator's invariant is mirrored on import: answers
		// only travel on version 2 or later, so a version-1 envelope carrying
		// them (hand-edited or corrupted — the real builder never makes one) is
		// refused whole rather than silently importing guided answers.
		importScannerFile(window, Object.assign({}, scannerExport, {
			version: 1,
			checklistAnswers: [{ question: 'q-p2-keyboard-access', answer: 'yes', note: 'Sneaked in on a v1 envelope.' }],
		}));
		waitFor(() => state.alerts.length >= 1, () => {
			assert(state.alerts.some(a => a.includes(WorkbenchCopy.scannerImport.answersNeedVersion2)), 'a version-1 envelope carrying checklist answers is refused whole');
			assert(!storedAudit(window).checklist || !storedAudit(window).checklist['q-p2-keyboard-access'], 'the refused envelope wrote no checklist answer');

		// The real import.
		importScannerFile(window, scannerExport);
		waitFor(() => state.reloaded, () => {
			const audit = storedAudit(window);
			assert(state.reloaded, 'a successful import saves and reloads');

			assert(audit.samplePages.length === 2, 'one new sample page was added, one matched by URL');
			const contact = audit.samplePages.find(p => /contact/.test(p.url));
			assert(!!contact && contact.name === 'Contact us', 'the new page takes its name from the scanned page title');

			const imported = audit.findings.filter(f => f.tool === 'Auditpad Scanner');
			assert(audit.findings.length === 3 && imported.length === 2, 'both Scanner findings were appended, none skipped');
			const originApp = bootApp(audit);
			const originCards = Array.from(originApp.window.document.querySelectorAll('#finding-list-p1-automated .finding-item'));
			const scannerCards = originCards.filter(card => /Auditpad Scanner/.test(card.querySelector('.finding-meta-line')?.textContent || ''));
			assert(originCards.length === 3 && scannerCards.length === 2, 'imported findings name the Auditpad Scanner as their tool, and a hand-logged finding does not');
			originApp.window.close();
			assert(!audit.findings.some(f => /landmarks/.test(f.description || '')), 'advisory results never arrive as findings');
			const ids = audit.findings.map(f => f.id);
			assert(new Set(ids).size === ids.length && imported.every(f => Number.isFinite(Number(f.id))), 'imported findings get unique numeric ids');

			const imageAlt = imported.find(f => f.wcag === '1.1.1');
			assert(!!imageAlt && imageAlt.pages.length === 1 && imageAlt.pages[0] === 'home' && imageAlt.page === 'home', 'the library finding was pinned to the existing page despite URL case/slash differences');
			assert(imageAlt.section === 'p1-automated' && imageAlt.images[0] === 'data:image/png;base64,LIB' && !('image' in imageAlt), 'imported findings use the finding-modal shape, storing the screenshot in the images array only');
			assert(imageAlt.recommendation === 'Ensure all images have a meaningful text alternative.', 'the Scanner’s follow-up recommendation lands on the imported finding');
			assert(imageAlt.recommendationKind === 'curated-recommendation', 'the Scanner recommendation provenance lands on the imported finding');

			const multi = imported.find(f => (f.wcagCriteria || []).length === 2);
			assert(!!multi && multi.pages[0] === contact.id, 'the multi-criterion finding was pinned to the new page');
			assert(multi.wcagCriteria[0].wcagText === '4.1.2 Name, Role, Value', 'multi-criterion findings keep all criteria in Workbench shape');

			assert((audit.elementInventory.images || []).includes('home'), 'detected images feed the element inventory on the matched page');
			assert((audit.elementInventory.forms || []).length === 2, 'detected forms feed the inventory on both pages');

			assert(audit.projectDetails.automatedToolNoErrors['Auditpad Scanner'] !== true, 'arriving findings clear the tool’s no-error confirmation');
			assert(audit.projectDetails.automatedTools.includes('Other') && audit.projectDetails.automatedToolOther === 'Auditpad Scanner', 'the Scanner joins the selected tools via the free Other slot under the new name');

			const queued = JSON.parse(window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
			assert(!!queued && queued.message.startsWith(`${WorkbenchCopy.scannerImport.imported(2)}, `) && numbersIn(leadOf(queued.message)) === '2,1,2,1', 'the summary notice reports findings, new pages and element logging');
			assert(numbersIn(leadOf(queued.message)).split(',').pop() === String((audit.scannerPointers || []).length), 'the notice reports the manual check in plain words');
			assert(!!queued.action && queued.action.label === WorkbenchCopy.scannerImport.openImported && queued.action.target?.type === 'selector'
				&& !!window.document.querySelector(queued.action.target.selector), 'the notice offers Open imported findings, aimed at the automated findings list', JSON.stringify(queued.action));
			assert(queued.message.endsWith(WorkbenchCopy.scannerImport.reviewImported), 'the notice ends by naming the check to make next', queued.message);

			const pointers = audit.scannerPointers || [];
			assert(pointers.length === 1 && pointers[0].ruleId === 'bypass' && pointers[0].pages[0] === 'home', 'the unresolved review arrives as a manual-check pointer on the matched page');
			assert(JSON.stringify(pointers[0].questions) === JSON.stringify(['q-p2-skip-link']), 'pointer question ids are validated against the checklist (unknown ids dropped)');
			assert(pointers[0].check.includes('press Tab once'), 'the pointer keeps its how-to-check guidance');

			// Multi-browser aggregation: importing the same export again (as a
			// second browser's Scanner would) must extend page scopes, not
			// duplicate findings.
			window.sessionStorage.removeItem('a11yAuditSessionMessage');
			importScannerFile(window, scannerExport);
			waitFor(() => !!window.sessionStorage.getItem('a11yAuditSessionMessage'), () => {
				const again = storedAudit(window);
				assert(again.findings.length === 3, 'a repeat import adds no duplicate findings');
				assert((again.scannerPointers || []).length === 1, 'a repeat import adds no duplicate pointers');
				const message = JSON.parse(window.sessionStorage.getItem('a11yAuditSessionMessage')).message;
				assert(numbersIn(leadOf(message)) === '2,2', 'the notice reports repeat findings as merged', message);
				assert(!/\b0 new sample pages\b|\bon 0 pages\b/.test(message), 'a count of nothing is left out of the notice', message);
				assert(!/Imported 0\b|\b0 findings?\b/.test(message) && /^[A-Z]/.test(message),
					'with no new findings the notice leads with what did change, not a count of nothing', message);
				assert(!/Check the imported findings/.test(message), 'with no new findings the notice asks for no check of imported findings', message);

				// An export that adds nothing says so in a sentence, not as a
				// list of zero counts.
				const emptySession = {
					...scannerSession,
					pages: { 'https://www.example.org/library': { ...scannerSession.pages['https://www.example.org/library'], elementTypes: [], violationCount: 0 } },
					findings: [],
				};
				window.sessionStorage.removeItem('a11yAuditSessionMessage');
				importScannerFile(window, ScannerExport.buildScannerExport(emptySession, { exportedAt: '2026-07-15T12:00:00.000Z' }));
				waitFor(() => !!window.sessionStorage.getItem('a11yAuditSessionMessage'), () => {
					const queuedEmpty = JSON.parse(window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
					const emptyMessage = queuedEmpty ? queuedEmpty.message : '';
					assert(emptyMessage.startsWith(WorkbenchCopy.scannerImport.nothingNew) && !/\b0\b/.test(emptyMessage),
						'an export that adds nothing says so without a count of nothing', emptyMessage);
					assert(!!queuedEmpty && !queuedEmpty.action, 'an export that adds nothing offers no Open imported findings');

					runIdentityProvenanceScenario();
				});
			});
		});
		});
	});
	});
});

function identityExport(runId, browserName, exportedAt, findingId, occurrenceId, pageId, url, description, targetPath) {
	return {
		format: 'accessibility-audit-scanner-export', version: 1, identityVersion: 1,
		runId, exportedAt, tool: 'Auditpad Scanner',
		run: { id: runId, identitySource: 'persisted', startedAt: exportedAt },
		scanner: { name: 'Auditpad Scanner', version: '0.2.0' },
		engine: { name: 'axe-core', version: '4.12.1' },
		browser: { name: browserName, version: '140' },
		samplePages: [{ id: pageId, sourcePageId: `source-${pageId}`, sourcePageIdentity: 'persisted', name: pageId, url }],
		findings: [{
			id: findingId, identityVersion: 1, ruleId: 'button-name', section: 'p1-automated', tool: 'Auditpad Scanner',
			description, recommendation: 'Give the control an accessible name.', recommendationKind: 'curated-recommendation', wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
			page: pageId, pages: [pageId], image: 'data:image/png;base64,iVBORw0KGgo=',
			occurrences: [{
				id: occurrenceId, identityVersion: 1, fingerprintVersion: 1, fingerprint: `ofp1-${occurrenceId}`,
				target: targetPath.join(' '), targetPath, frame: null, html: '<button></button>',
				summary: 'Element does not have an accessible name.', remediation: 'Add an accessible name.', remediationKind: 'detector-guidance',
			}],
		}],
		elementInventory: {}, manualChecks: [], reviewItems: [],
		coverage: [{ pageId, url, title: pageId, scannedAt: exportedAt, violationsFound: 1 }],
		checklistAnswers: [],
	};
}

function runIdentityProvenanceScenario() {
	closeBootedWindows();
	console.log('Lossless Scanner identity and provenance');
	const identitySeed = JSON.parse(JSON.stringify(seed));
	identitySeed.findings = [];
	const first = identityExport('run-chrome', 'Google Chrome', '2026-07-21T10:00:00.000Z', 'sf-chrome', 'occ-chrome', 'xp-home', 'https://www.example.org/library', 'Chrome wording.', ['#first']);
	first.findings[0].occurrences[0].capture = { screenshot: 'data:image/png;base64,AAAA" onerror="window.__occurrenceXss=1' };
	first.findings[0].occurrences[0].detectorContext = { arbitraryAdditiveField: 'preserved' };
	const app = bootApp(identitySeed);
	importScannerFile(app.window, first);
	waitFor(() => app.state.reloaded, () => {
		const afterFirst = storedAudit(app.window);
		const finding = afterFirst.findings[0];
		assert(finding.scannerProvenance.identityVersion === 1 && finding.scannerProvenance.runId === 'run-chrome', 'identity version and run id are preserved on the imported finding');
		assert(finding.scannerProvenance.browser.name === 'Google Chrome' && finding.scannerProvenance.engine.version === '4.12.1', 'browser and engine provenance are preserved');
		assert(finding.sourceOccurrences.length === 1 && finding.sourceOccurrences[0].sourceOccurrenceId === 'occ-chrome', 'the source occurrence id is preserved');
		assert(JSON.stringify(finding.sourceOccurrences[0].targetPath) === JSON.stringify(['#first']), 'the occurrence target path remains lossless');
		assert(finding.sourceOccurrences[0].detectorContext.arbitraryAdditiveField === 'preserved', 'unknown additive occurrence evidence remains lossless');
		assert(finding.recommendationKind === 'curated-recommendation'
			&& finding.sourceOccurrences[0].recommendationKind === 'curated-recommendation'
			&& finding.sourceOccurrences[0].remediationKind === 'detector-guidance', 'guidance provenance survives the Workbench import');
		assert(finding.sourceOccurrences[0].capture.screenshot === '' && finding.sourceOccurrences[0].sourceRecord.capture.screenshot === '', 'unsafe nested occurrence screenshots are dropped from normalised and raw source records');
		assert(afterFirst.scannerRuns.length === 1 && afterFirst.scannerRuns[0].runId === 'run-chrome', 'the audit ledger preserves the first Scanner run');
		assert(afterFirst.scannerRuns[0].exports[0].coverage[0].sourcePageId === 'source-xp-home'
			&& afterFirst.scannerRuns[0].exports[0].coverage[0].workbenchPageId === 'home', 'run coverage preserves source and mapped Workbench page identity');

		const second = identityExport('run-firefox', 'Firefox', '2026-07-21T11:00:00.000Z', 'sf-firefox', 'occ-firefox', 'xp-contact', 'https://www.example.org/contact', 'Firefox wording differs.', ['#second']);
		const app2 = bootApp(afterFirst);
		importScannerFile(app2.window, second);
		waitFor(() => app2.state.reloaded, () => {
			const afterSecond = storedAudit(app2.window);
			const aggregate = afterSecond.findings[0];
			assert(afterSecond.findings.length === 1, 'stable rule, tool and state identity aggregates findings even when prose differs');
			assert(aggregate.sourceOccurrences.length === 2, 'aggregation retains both source occurrences');
			assert(aggregate.scannerProvenance.runs.length === 2 && aggregate.scannerProvenance.runs.some(run => run.browser.name === 'Firefox'), 'aggregation retains both browser runs');
			assert(aggregate.sourceOccurrences.some(occurrence => occurrence.findingDescription === 'Firefox wording differs.'), 'the later source wording remains attributable to its occurrence');
			assert(afterSecond.scannerRuns.length === 2 && afterSecond.scannerRuns.some(run => run.browser.name === 'Firefox'), 'the audit ledger retains both browser runs independently of presentation aggregation');
			assert(aggregate.images.length === 1 && aggregate.images[0] === 'data:image/png;base64,iVBORw0KGgo=' && !('image' in aggregate), 'a second import into an existing finding keeps one copy of the screenshot, in the images array only');

			app2.window.sessionStorage.removeItem('a11yAuditSessionMessage');
			importScannerFile(app2.window, second);
			waitFor(() => !!app2.window.sessionStorage.getItem('a11yAuditSessionMessage'), () => {
				const afterRepeat = storedAudit(app2.window);
				assert(afterRepeat.findings[0].sourceOccurrences.length === 2, 'an exact identity-aware reimport is idempotent');
				assert(afterRepeat.findings[0].scannerProvenance.runs.length === 2, 'an exact reimport adds no duplicate run provenance');
				assert(afterRepeat.scannerRuns.length === 2 && afterRepeat.scannerRuns.find(run => run.runId === 'run-firefox').exports.length === 1, 'an exact reimport adds no duplicate run or export snapshot');

				// The auditor exports the same run again and re-imports it:
				// identical evidence under a new export timestamp. The stored
				// audit must not grow occurrence versions or run provenance —
				// repeat imports once filled browser storage this way. Only
				// the run ledger records the later export event.
				const reExport = identityExport('run-firefox', 'Firefox', '2026-07-21T11:00:00.000Z', 'sf-firefox', 'occ-firefox', 'xp-contact', 'https://www.example.org/contact', 'Firefox wording differs.', ['#second']);
				reExport.exportedAt = '2026-07-21T13:00:00.000Z';
				app2.window.sessionStorage.removeItem('a11yAuditSessionMessage');
				importScannerFile(app2.window, reExport);
				waitFor(() => !!app2.window.sessionStorage.getItem('a11yAuditSessionMessage'), () => {
					const afterReExport = storedAudit(app2.window);
					assert(afterReExport.findings[0].sourceOccurrences.length === 2
						&& afterReExport.findings[0].sourceOccurrences.every(occurrence => !occurrence.evidenceVersions),
						'a re-export with a new export timestamp adds no occurrence evidence versions');
					assert(afterReExport.findings[0].scannerProvenance.runs.length === 2, 'a re-export adds no duplicate run provenance');
					assert(afterReExport.scannerRuns.find(run => run.runId === 'run-firefox').exports.length === 2, 'the run ledger still records the later export event');

					const conflicting = identityExport('run-firefox', 'Firefox', '2026-07-21T11:00:00.000Z', 'sf-firefox', 'occ-firefox', 'xp-contact', 'https://www.example.org/contact', 'Changed wording is allowed.', ['#different-target']);
					const collisionApp = bootApp(afterReExport);
					const beforeCollision = collisionApp.window.localStorage.getItem('a11yAuditData');
					importScannerFile(collisionApp.window, conflicting);
					waitFor(() => collisionApp.state.alerts.length > 0, () => {
						assert(collisionApp.state.alerts.some(message => message.includes(WorkbenchCopy.scannerImport.identityConflict)), 'a conflicting occurrence identity is refused with a recovery action');
						assert(collisionApp.window.localStorage.getItem('a11yAuditData') === beforeCollision, 'an identity collision leaves the stored audit byte-equivalent');
						runSameRunExportsScenario();
					});
				});
			});
		});
	});
}

// Both routes out of the Scanner build from ScannerExport.exportableSession
// over the stored session, which the worker gives a persisted run id. Two
// exports of that session at different times are one run with two export
// events, never two runs.
function runSameRunExportsScenario() {
	closeBootedWindows();
	console.log('Two exports of one Scanner run');
	const ScannerScanReconcile = require(path.join(ROOT, 'extension', 'shared', 'scan-reconcile.js'));
	const storedSession = JSON.parse(JSON.stringify(scannerSession));
	let nextId = 0;
	ScannerScanReconcile.ensureSessionIdentity(storedSession, kind => `${kind}-same-run-${++nextId}`);
	const firstExport = ScannerExport.buildScannerExport(ScannerExport.exportableSession(storedSession), { exportedAt: '2026-07-24T10:00:00.000Z' });
	const laterExport = ScannerExport.buildScannerExport(ScannerExport.exportableSession(storedSession), { exportedAt: '2026-07-24T15:00:00.000Z' });
	const runSeed = JSON.parse(JSON.stringify(seed));
	runSeed.findings = [];
	const app = bootApp(runSeed);
	importScannerFile(app.window, firstExport);
	waitFor(() => app.state.reloaded, () => {
		app.window.sessionStorage.removeItem('a11yAuditSessionMessage');
		importScannerFile(app.window, laterExport);
		waitFor(() => !!app.window.sessionStorage.getItem('a11yAuditSessionMessage'), () => {
			const runs = storedAudit(app.window).scannerRuns || [];
			assert(runs.length === 1 && runs[0].runId === storedSession.runId && runs[0].exports.length === 2,
				'two exports of one Scanner run make one run in the audit ledger with both exports recorded');
			runWorkbenchIdScenario();
		});
	});
}

// A page adopted from the Workbench keeps its Workbench id even if the
// Workbench URL was edited afterwards: id matching beats URL matching. The
// envelope deliberately carries the Scanner's pre-Auditpad tool name, so this
// scenario also covers import compatibility for exports made before the
// rename.
function runWorkbenchIdScenario() {
	closeBootedWindows();
	console.log('Workbench page-id mapping (legacy-named export)');
	const app = bootApp(JSON.parse(JSON.stringify(seed)));
	importScannerFile(app.window, {
		format: 'accessibility-audit-scanner-export',
		version: 1,
		tool: 'Accessibility Audit Scanner',
		samplePages: [{ id: 'xp1', workbenchId: 'home', name: 'Moved page', url: 'https://moved.example/very-different' }],
		findings: [{
			id: 'sf-x', section: 'p1-automated', tool: 'Accessibility Audit Scanner',
			description: 'Images do not have a text alternative on the moved page.',
			wcag: '1.1.1', wcagText: '1.1.1 Non-text Content',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			page: 'xp1', pages: ['xp1'], image: 'data:image/png;base64,MOV',
		}],
		// Unknown element-type ids and non-array values must be dropped
		// silently — only the fixed ELEMENT_TYPES table feeds the inventory.
		elementInventory: { images: ['xp1'], 'not-a-real-type': ['xp1'], forms: 'not-an-array' },
		coverage: [],
	});
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		assert(audit.samplePages.length === 1, 'a workbenchId match adds no duplicate page even when the URL differs');
		const finding = audit.findings.find(f => /moved page/.test(f.description || ''));
		assert(!!finding && finding.pages.length === 1 && finding.pages[0] === 'home', 'the finding lands on the Workbench page by id');
		assert(!!finding && finding.tool === 'Auditpad Scanner', 'a pre-rename export naming the old tool imports under the new tool name');
		assert((audit.elementInventory.images || []).includes('home'), 'a valid inventory type maps through the workbenchId onto the audit page');
		assert(!('not-a-real-type' in (audit.elementInventory || {})), 'an unknown element-type id is dropped at import');
		assert(!('forms' in (audit.elementInventory || {})), 'a non-array inventory value is dropped at import');
		runCleanCoverageScenario();
	});
}

// Clean scans: coverage facts arrive, no findings — the auditor is asked to
// confirm the no-error record, never silently set.
function runCleanCoverageScenario() {
	closeBootedWindows();
	console.log('Clean coverage confirmation');
	const cleanSession = {
		scannerVersion: '0.1.0',
		engineVersion: '4.12.1',
		browser: { name: 'Google Chrome', version: '138' },
		pages: {
			'https://www.example.org/news': {
				url: 'https://www.example.org/news', title: 'News',
				scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: ['images'], violationCount: 0,
			},
		},
		findings: [],
	};
	const cleanExport = ScannerExport.buildScannerExport(cleanSession, { exportedAt: '2026-07-14T12:00:00.000Z' });

	const freshSeed = JSON.parse(JSON.stringify(seed));
	freshSeed.projectDetails.automatedToolNoErrors = {};
	freshSeed.findings = [];

	const accept = bootApp(freshSeed, { confirmAnswer: true });
	importScannerFile(accept.window, cleanExport);
	waitFor(() => accept.state.reloaded, () => {
		const audit = storedAudit(accept.window);
		assert(audit.projectDetails.automatedToolNoErrors['Auditpad Scanner'] === true, 'confirming the prompt records the no-error confirmation');
		assert(audit.findings.length === 0, 'a clean import adds no findings');
		assert(audit.samplePages.some(p => /news/.test(p.url)), 'scanned pages still join the sample set on a clean import');
		assert(audit.scannerRuns.length === 1 && audit.scannerRuns[0].provenanceStatus === 'legacy-inferred', 'a clean legacy scan is retained as an explicitly inferred run');
		assert(audit.scannerRuns[0].exports[0].coverage.length === 1
			&& audit.scannerRuns[0].exports[0].coverage[0].violationsFound === 0
			&& !!audit.scannerRuns[0].exports[0].coverage[0].workbenchPageId, 'clean per-page coverage remains attributable after import');

		const decline = bootApp(freshSeed, { confirmAnswer: false });
		importScannerFile(decline.window, cleanExport);
		waitFor(() => decline.state.reloaded, () => {
			const declined = storedAudit(decline.window);
			assert(declined.projectDetails.automatedToolNoErrors['Auditpad Scanner'] !== true, 'declining the prompt leaves the confirmation unticked');
			const queued = JSON.parse(decline.window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
			assert(!!queued && queued.message.split('. ').slice(1).join('. ').includes('Auditpad Scanner'), 'the notice still records that the scans were clean', queued && queued.message);

			runGuidedAnswersScenario();
		});
	});
}

// Guided checklist answers (envelope version 2): built with the extension's
// real guided + export builders. Existing Workbench answers always win;
// unknown or invalid incoming answers are dropped and counted.
function runGuidedAnswersScenario() {
	closeBootedWindows();
	console.log('Guided checklist answers');
	const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
	const guided = ScannerGuided.defaultGuided();
	// Fails with an affected page (maps to the seed's existing 'home' page by URL).
	ScannerGuided.applyAnswer(guided, 'q-p1-color-only', {
		answer: 'yes',
		pages: ['https://www.example.org/Library/'],
		note: 'Colour alone marks required fields in the enquiry form.',
	});
	// A check that exists only in newer Scanner builds, so a merge-import must
	// carry it in exactly as it carries the long-standing ids.
	ScannerGuided.applyAnswer(guided, 'q-p2-visible-labels', {
		answer: 'no',
		pages: ['https://www.example.org/Library/'],
		note: 'The enquiry form relies on placeholder text in place of labels.',
	});
	// Passing answer with a note; and a conflict the Workbench must skip.
	ScannerGuided.applyAnswer(guided, 'q-p2-keyboard-access', { answer: 'yes', note: 'Checked with keyboard only.' });
	ScannerGuided.applyAnswer(guided, 'q-p3-reflow', { answer: 'no' });
	ScannerGuided.setContentAuthoring(guided, true);
	// A stored user declaration may still carry the old capability metadata.
	guided.authoringCapabilities.documents = true;
	ScannerGuided.applyAnswer(guided, 'q-p5-pdf-accessible', {
		answer: 'no',
		note: 'A document upload was tested and the uploaded PDF lacked a usable tag structure.',
	});

	const guidedSession = {
		scannerVersion: '0.1.0',
		engineVersion: '4.12.1',
		browser: { name: 'Google Chrome', version: '138' },
		pages: {
			'https://www.example.org/library': {
				url: 'https://www.example.org/library', title: 'Library',
				scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: [], violationCount: 0,
			},
		},
		findings: [],
		guided,
	};
	ScannerGuided.answerQuestion(guidedSession, 'q-p5-captions', 'na', { detectionBasis: 'tester-selected' });
	const guidedExport = ScannerExport.buildScannerExport(guidedSession, { exportedAt: '2026-07-14T12:00:00.000Z' });
	assert(guidedExport.version === 2, 'the extension stamps answer-carrying exports as version 2');
	assert(guidedExport.contentAuthoring === true, 'the content-authoring flag rides the envelope');
	assert(JSON.stringify(guidedExport.contentAuthoringCapabilities) === JSON.stringify(['documents']),
		'authoring capability metadata rides the envelope separately from checklist answers');
	assert(JSON.stringify(guidedExport.assistiveTech) === JSON.stringify(['NVDA']),
		'the neutral default AT matrix rides answer-carrying envelopes (3.6g)');
	// Hand-appended invalid entries the import must drop and count: an unknown
	// question id, and an N/A answer where the bank forbids N/A.
	guidedExport.checklistAnswers.push({ question: 'q-not-a-real-question', answer: 'yes' });
	guidedExport.checklistAnswers.push({ question: 'q-p1-links-meaningful', answer: 'na' });

	const guidedSeed = JSON.parse(JSON.stringify(seed));
	guidedSeed.findings = [];
	// Pre-existing Workbench answer: the incoming q-p3-reflow answer must not overwrite it.
	guidedSeed.checklist = {
		'q-p3-reflow': { answer: 'yes', reportText: 'Reflow verified at 400% zoom.' },
		'q-p2-keyboard-access': { answer: 'yes' },
	};

	const app = bootApp(guidedSeed);
	importScannerFile(app.window, guidedExport);
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);

		const colour = audit.checklist['q-p1-color-only'];
		assert(!!colour && colour.answer === 'yes', 'a failing guided answer arrives with its answer value');
		assert(!!colour && colour.details === 'Colour alone marks required fields in the enquiry form.', 'the Scanner note lands in the details field');
		assert(!!colour && colour.reportText === 'Colour alone marks required fields in the enquiry form.', 'the Scanner report wording imports separately from its evidence note');
		assert(!!colour && colour.reportTextProvenance?.source === 'imported'
			&& colour.reportTextProvenance?.upstreamSource === 'generated'
			&& colour.reportTextProvenance?.contentVersion === 1
			&& colour.reportTextProvenance?.templateVersion === 1,
			'import records generated Scanner prose as imported while retaining its source and versions');
		assert(!!colour && JSON.stringify(colour.pages) === JSON.stringify(['home']), 'failing-answer pages map to the matched Workbench page id');

		const keyboard = audit.checklist['q-p2-keyboard-access'];
		assert(!!keyboard && keyboard.answer === 'yes' && !keyboard.pages, 'passing answers arrive without page tags');
		assert(!!keyboard && keyboard.reportText === 'Every control checked could be reached and operated with the keyboard by itself.'
			&& keyboard.reportTextProvenance?.source === 'imported',
			'a matching existing answer receives Scanner report prose only while its report field is blank');

		const reflow = audit.checklist['q-p3-reflow'];
		assert(!!reflow && reflow.answer === 'yes' && reflow.reportText === 'Reflow verified at 400% zoom.', 'an existing Workbench answer wins over the incoming one');

		const visibleLabels = audit.checklist['q-p2-visible-labels'];
		assert(!!visibleLabels && visibleLabels.answer === 'no'
			&& visibleLabels.details === 'The enquiry form relies on placeholder text in place of labels.'
			&& JSON.stringify(visibleLabels.pages) === JSON.stringify(['home']),
			'an answer to a newly added conformance check imports with its evidence and pages');

		assert(!audit.checklist['q-not-a-real-question'], 'unknown incoming question ids are dropped');
		assert(!audit.checklist['q-p1-links-meaningful'], 'N/A answers are dropped where the checklist forbids N/A');

		assert(audit.projectDetails.contentAuthoring === true, 'the content-authoring declaration is adopted from the envelope');
		assert(JSON.stringify(audit.projectDetails.contentAuthoringCapabilities) === JSON.stringify(['documents']),
			'the Scanner authoring capabilities arrive separately on projectDetails');
		assert(!audit.projectDetails.contentAuthoringRoles?.author && !audit.projectDetails.contentAuthoringRoles?.audience,
			'new Scanner exports leave the Workbench role terms empty');
		assert(JSON.stringify(audit.projectDetails.assistiveTech) === JSON.stringify(['NVDA']),
			'the tested AT matrix is recorded on projectDetails (fill-blank, 3.6g)');

		const pdf = audit.checklist['q-p5-pdf-accessible'];
		assert(!!pdf && pdf.answer === 'no', 'an explicitly confirmed document failure arrives failed');
		assert(!!pdf && pdf.reportText === 'A document upload was tested and the uploaded PDF lacked a usable tag structure.',
			'the confirmed failure report wording arrives independently from capability metadata');
		assert(!!pdf && pdf.details === 'A document upload was tested and the uploaded PDF lacked a usable tag structure.',
			'the original confirmed-failure evidence note remains distinct from report wording');
		const captions = audit.checklist['q-p5-captions'];
		assert(!!captions && captions.answer === 'na'
			&& captions.detectionDisposition?.state === 'uncertain'
			&& captions.detectionDisposition?.basis === 'tester-selected',
			'the Scanner N/A detector disposition survives Workbench import');

		const queued = JSON.parse(app.window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
		assert(!!queued && numbersIn(leadOf(queued.message)) === '4', 'the notice counts imported answers');
		// Four: the colour failure, the newer visible-labels failure, the
		// document failure and the
		// captions N/A. The keyboard answer matched an existing one and the
		// reflow answer conflicted, so neither counts as an import.
		assert(!!queued && numbersIn(queued.message).split(',')[1] === '2', 'the notice counts conflict skips');
		assert(!!queued && numbersIn(queued.message) === '4,2,2', 'the notice counts dropped invalid answers');

		// contentAuthoringRoles is fill-blank: an import naming a different
		// author term must not overwrite one an audit already recorded. Uses
		// a fresh boot (rather than a second import on the same window) so
		// the scenario is independent of the earlier import in this run.
		runPackHeldAnswersScenario();
	});
}

// An audit answered under an organisation question pack this Workbench has
// not composed: every answer to a pack-added check is kept whole on the
// audit, counted apart from invalid answers, and the import message names
// the missing pack, its version and where to apply it.
function runPackHeldAnswersScenario() {
	closeBootedWindows();
	console.log('Answers to checks from a pack this Workbench lacks');
	const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
	const WorkbenchAuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
	const guided = ScannerGuided.defaultGuided();
	ScannerGuided.applyAnswer(guided, 'q-p2-keyboard-access', { answer: 'yes', note: 'Checked with keyboard only.' });
	const packSession = {
		scannerVersion: '0.1.0',
		engineVersion: '4.12.1',
		browser: { name: 'Google Chrome', version: '138' },
		pages: {
			'https://www.example.org/library': {
				url: 'https://www.example.org/library', title: 'Library',
				scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: [], violationCount: 0,
			},
		},
		findings: [],
		guided,
	};
	const packExport = ScannerExport.buildScannerExport(packSession, { exportedAt: '2026-07-14T12:00:00.000Z' });
	const libraryPageId = packExport.samplePages[0].id;
	// The Scanner composed an organisation pack that adds two checks.
	packExport.questionPacks = { packs: [{ layer: 'organisation', id: 'example-org-checks', version: 3, operationCount: 2 }] };
	packExport.checklistAnswers.push({
		question: 'qx-exampleorg-staff-directory',
		answer: 'no',
		note: 'The staff directory search has no visible label.',
		reportText: 'The staff directory search field has no visible label.',
		reportTextProvenance: { source: 'tester', contentVersion: 1, templateVersion: 1 },
		pages: [libraryPageId],
	});
	packExport.checklistAnswers.push({ question: 'qx-exampleorg-plain-summary', answer: 'yes' });
	// Still refused: an id no question set can hold.
	packExport.checklistAnswers.push({ question: 'q-not-a-real-question', answer: 'yes' });

	const packSeed = JSON.parse(JSON.stringify(seed));
	packSeed.findings = [];
	const app = bootApp(packSeed);
	importScannerFile(app.window, packExport);
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		const held = audit.checklist['qx-exampleorg-staff-directory'];
		assert(!!held && held.answer === 'no', 'an answer to a check the pack added is kept with its answer');
		assert(!!held && held.details === 'The staff directory search has no visible label.', 'the held answer keeps its evidence note');
		assert(!!held && held.reportText === 'The staff directory search field has no visible label.'
			&& held.reportTextProvenance?.source === 'imported'
			&& held.reportTextProvenance?.upstreamSource === 'tester',
			'the held answer keeps its report wording and where it came from');
		assert(!!held && JSON.stringify(held.pages) === JSON.stringify(['home']), 'the held answer keeps its pages');
		const passing = audit.checklist['qx-exampleorg-plain-summary'];
		assert(!!passing && passing.answer === 'yes', 'every answer to the pack\'s checks is kept');
		assert(!audit.checklist['q-not-a-real-question'], 'an id no question set can hold is still dropped');

		const queued = JSON.parse(app.window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
		const message = queued ? queued.message : '';
		assert(/1 checklist answer imported from the guided flow/.test(message), 'held answers are not counted as imported');
		assert(/2 incoming answers were kept for questions not in this question set/.test(message), 'the notice counts held answers');
		assert(/example-org-checks version 3/.test(message), 'the notice names the missing pack and its version');
		assert(/on Settings › Team/.test(message), 'the notice says where to import the pack');
		assert(/1 incoming answer was dropped as unrecognised or invalid/.test(message), 'held answers are counted apart from invalid ones');

		// Saved, exported and read back: the held answers travel with the audit.
		const reloaded = bootApp(audit);
		const resaved = storedAudit(reloaded.window);
		const roundTrip = WorkbenchAuditSchema.read(JSON.parse(JSON.stringify(WorkbenchAuditSchema.create(resaved))));
		const carried = roundTrip.ok && roundTrip.auditData.checklist['qx-exampleorg-staff-directory'];
		assert(!!carried && carried.answer === 'no' && carried.reportText === 'The staff directory search field has no visible label.',
			'the held answer survives a reload, an export and a re-import');

		runAuthoringRolesFillBlankScenario();
	});
}

function runAuthoringRolesFillBlankScenario() {
	closeBootedWindows();
	console.log('Content-authoring role terms (fill-blank)');
	const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
	const roleGuided = ScannerGuided.defaultGuided();
	ScannerGuided.setContentAuthoring(roleGuided, true);
	roleGuided.authoringCapabilities.images = true;
	const roleExport = ScannerExport.buildScannerExport({
		scannerVersion: '0.1.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		pages: {}, findings: [], guided: roleGuided,
	}, { exportedAt: '2026-07-16T12:00:00.000Z' });
	roleExport.contentAuthoringRoles = { author: 'staff', audience: 'readers' };
	// Hand-stamp a differing incoming matrix so the fill-blank rule below is
	// exercised against a real conflict, not an absent field.
	roleExport.assistiveTech = ['JAWS'];

	const roleSeed = JSON.parse(JSON.stringify(seed));
	roleSeed.findings = [];
	roleSeed.projectDetails.contentAuthoring = true;
	roleSeed.projectDetails.contentAuthoringRoles = { author: 'editors', audience: 'members' };
	roleSeed.projectDetails.contentAuthoringCapabilities = ['documents'];
	// An auditor-recorded AT matrix must survive an incoming one (fill-blank).
	roleSeed.projectDetails.assistiveTech = ['NVDA'];

	const app = bootApp(roleSeed);
	importScannerFile(app.window, roleExport);
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		assert(audit.projectDetails.contentAuthoringRoles.author === 'editors', 'an already-recorded author term is never overwritten by an incoming one (fill-blank)');
		assert(audit.projectDetails.contentAuthoringRoles.audience === 'members', 'an already-recorded audience term is likewise left alone');
		assert(JSON.stringify(audit.projectDetails.contentAuthoringCapabilities) === JSON.stringify(['documents']),
			'already-recorded authoring capabilities are never overwritten by incoming ones (fill-blank)');
		assert(JSON.stringify(audit.projectDetails.assistiveTech) === JSON.stringify(['NVDA']),
			'an already-recorded AT matrix is never overwritten by an incoming one (fill-blank)');

		runMatrixOnlyScenario(roleExport);
	});
}

// An export whose only effect is to record the tested assistive-technology
// list reports that, and does not also claim there was nothing new.
function runMatrixOnlyScenario(incoming) {
	closeBootedWindows();
	console.log('Import notice when only the AT matrix is recorded');
	const matrixSeed = JSON.parse(JSON.stringify(seed));
	matrixSeed.findings = [];
	matrixSeed.projectDetails.contentAuthoring = true;
	matrixSeed.projectDetails.contentAuthoringRoles = { author: 'editors', audience: 'members' };
	matrixSeed.projectDetails.contentAuthoringCapabilities = ['documents'];
	delete matrixSeed.projectDetails.assistiveTech;
	const app = bootApp(matrixSeed);
	importScannerFile(app.window, incoming);
	waitFor(() => app.state.reloaded, () => {
		const queued = JSON.parse(app.window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
		const message = queued ? queued.message : '';
		assert(/^The tested assistive-technology list \(JAWS\) was recorded from the Scanner export\./.test(message)
			&& !/Nothing new to add/.test(message) && !/\b0\b/.test(message),
			'a notice whose only news is the AT matrix leads with it and claims nothing contrary', message);

		runPeopleContentWithNoScenario();
	});
}

function runPeopleContentWithNoScenario(here = 'no') {
	closeBootedWindows();
	const source = JSON.parse(JSON.stringify(seed));
	source.projectDetails.peopleCanAdd = here;
	source.projectDetails.contentAuthoring = false;
	const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
	const entry = { id: 'content-1', pageId: 'site-wide', who: 'staff', kinds: ['pictures'], pictureText: 'no' };
	const guided = ScannerGuided.setPeopleContent(ScannerGuided.defaultGuided(), [entry]);
	const app = bootApp(source);
	importScannerFile(app.window, ScannerExport.buildScannerExport({ pages: {}, findings: [], guided }));
	waitFor(() => app.state.reloaded, () => {
		const { projectDetails } = storedAudit(app.window);
		const queued = JSON.parse(app.window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null');
		assert(projectDetails.peopleCanAdd === here && !projectDetails.contentAuthoring,
			`an explicit "${here}" survives the import of logged content`);
		assert(projectDetails.peopleContent?.some(item => item.id === entry.id && item.pictureText === 'no'),
			'the content entry is kept with its picture description answer');
		assert(numbersIn(leadOf(queued?.message)) === '1'
			&& queued.message.includes(`${WorkbenchCopy.scannerImport.answerDiffers(here, 'yes')} ${WorkbenchCopy.scannerImport.peopleUnseen}`),
			'the notice counts the hidden entry, gives both answers and says when the entry appears', queued?.message);
		if (here === 'no') runPeopleContentWithNoScenario('unsure');
		else runPeopleAnswerScenario();
	});
}

// Whether people can add content crosses as Yes, No or nothing. An answer
// already given here stands, Not sure yet included, and the notice says when
// the two differ.
function runPeopleAnswerScenario() {
	const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
	const { answerYes, answerNo, answerDiffers } = WorkbenchCopy.scannerImport;
	const cases = [
		{ here: 'unsure', scanner: 'no', becomes: 'unsure', says: answerDiffers('unsure', 'no') },
		{ here: 'unsure', scanner: 'yes', becomes: 'unsure', says: answerDiffers('unsure', 'yes') },
		{ here: 'unsure', scanner: 'unsure', becomes: 'unsure' },
		{ here: '', scanner: 'no', becomes: 'no', says: answerNo },
		{ here: '', scanner: 'yes', becomes: 'yes', says: answerYes },
		{ here: '', scanner: 'unsure', becomes: '' },
		{ here: 'yes', scanner: 'unsure', becomes: 'yes' },
		{ here: 'yes', scanner: 'no', becomes: 'yes', says: answerDiffers('yes', 'no') },
		{ here: 'no', scanner: 'yes', becomes: 'no', says: answerDiffers('no', 'yes') },
	];
	const next = () => {
		const item = cases.shift();
		if (!item) { runNotTestedScenario(); return; }
		closeBootedWindows();
		const source = JSON.parse(JSON.stringify(seed));
		source.projectDetails.peopleCanAdd = item.here;
		source.projectDetails.contentAuthoring = item.here === 'yes';
		const guided = ScannerGuided.defaultGuided();
		ScannerGuided.setPeopleCanAddAnswer(guided, item.scanner);
		const file = ScannerExport.buildScannerExport({ pages: {}, findings: [], guided });
		assert(ScannerExport.validateScannerExport(file).length === 0, `the export saying ${item.scanner} is valid`);
		const app = bootApp(source);
		importScannerFile(app.window, file);
		waitFor(() => app.state.reloaded, () => {
			const { projectDetails } = storedAudit(app.window);
			const message = JSON.parse(app.window.sessionStorage.getItem('a11yAuditSessionMessage') || 'null')?.message || '';
			assert((projectDetails.peopleCanAdd || '') === item.becomes && !!projectDetails.contentAuthoring === (item.becomes === 'yes'),
				`"${item.here}" here and "${item.scanner}" in the Scanner leaves "${item.becomes}"`, JSON.stringify([projectDetails.peopleCanAdd, projectDetails.contentAuthoring]));
			assert([answerYes, answerNo, answerDiffers('yes', 'no'), answerDiffers('no', 'yes'), answerDiffers('unsure', 'no'), answerDiffers('unsure', 'yes')].every(text => message.includes(text) === (text === item.says)),
				'and the notice says so', message);
			next();
		});
	};
	next();
}

// "Could not test" arrives as the fourth answer on a version-2 envelope. Its
// reason fills a blank field only; a blank reason leaves the check needing
// one. Combinations not tested are added beside those already recorded, and
// one the Workbench already holds keeps its own reason.
function runNotTestedScenario() {
	closeBootedWindows();
	console.log('Could not test and combinations not tested');
	const notTestedSeed = JSON.parse(JSON.stringify(seed));
	notTestedSeed.findings = [];
	notTestedSeed.checklist = {
		'q-p4-jaws-recognise-elements': {
			answer: 'yes',
			untestedCombinations: [{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'Kept from the Workbench.' }],
		},
	};
	const app = bootApp(notTestedSeed);
	importScannerFile(app.window, {
		format: 'accessibility-audit-scanner-export',
		version: 2,
		tool: 'Accessibility Audit Scanner',
		samplePages: [],
		findings: [],
		checklistAnswers: [
			{ question: 'q-p2-error-identification', answer: 'untested', untestedReason: 'No test environment was available.' },
			{ question: 'q-p2-error-presentation', answer: 'untested', untestedReason: '   ' },
			{
				question: 'q-p4-jaws-recognise-elements', answer: 'yes',
				untestedCombinations: [
					{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'Incoming reason must not replace the kept one.' },
					{ browser: 'Safari', assistiveTech: 'VoiceOver', reason: 'No Mac was available.' },
				],
			},
		],
	});
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		const whole = audit.checklist['q-p2-error-identification'];
		assert(!!whole && whole.answer === 'untested' && whole.untestedReason === 'No test environment was available.',
			'a "Could not test" answer imports with its reason');
		const blank = audit.checklist['q-p2-error-presentation'];
		assert(!!blank && blank.answer === 'untested' && !String(blank.untestedReason || '').trim(),
			'a "Could not test" answer without a reason imports and still needs one');
		const gaps = (audit.checklist['q-p4-jaws-recognise-elements'].untestedCombinations || [])
			.map(gap => `${gap.browser}/${gap.assistiveTech}/${gap.reason}`);
		assert(JSON.stringify(gaps) === JSON.stringify(['Firefox/NVDA/Kept from the Workbench.', 'Safari/VoiceOver/No Mac was available.']),
			`combinations merge additively and a held one keeps its reason (${gaps.join(' | ')})`);

		runImportedImageSanitisationScenario();
	});
}

// A malicious "Scanner export" file must not smuggle a stored-XSS payload
// through a finding's screenshot field: a value that merely starts with
// data:image/ but carries an attribute-breakout payload is dropped at the
// import boundary, never stored and never rendered.
function runImportedImageSanitisationScenario() {
	closeBootedWindows();
	console.log('Imported screenshot sanitisation (stored-XSS guard)');
	const app = bootApp(JSON.parse(JSON.stringify(seed)));
	const evil = 'data:image/png;base64,AAAA" onerror="window.__xss=1';
	importScannerFile(app.window, {
		format: 'accessibility-audit-scanner-export',
		version: 2,
		tool: 'Accessibility Audit Scanner',
		samplePages: [],
		findings: [{
			id: 'sf-evil', section: 'p1-automated', tool: 'Accessibility Audit Scanner',
			description: 'Finding carrying a hostile screenshot payload.',
			wcag: '1.1.1', wcagText: '1.1.1 Non-text Content',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			page: 'home', pages: ['home'], image: evil,
		}],
		// The same boundary rule applies to a guided answer's evidence image.
		checklistAnswers: [{ question: 'q-p2-keyboard-access', answer: 'yes', image: evil }],
		elementInventory: {},
		coverage: [],
	});
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		const finding = audit.findings.find(f => /hostile screenshot/.test(f.description || ''));
		assert(!!finding, 'the finding itself still imports');
		assert(!!finding && !(finding.images || []).length && !finding.image, 'the breakout-payload screenshot is dropped, not stored');
		const evilAnswer = audit.checklist['q-p2-keyboard-access'];
		assert(!!evilAnswer && evilAnswer.answer === 'yes', 'the checklist answer itself still imports');
		assert(!!evilAnswer && !evilAnswer.image, 'a breakout payload on a checklist answer image is likewise dropped');
		assert(app.window.__xss === undefined, 'no injected handler ran during import or render');
		// A legitimate base64 screenshot still survives the same boundary.
		const app2 = bootApp(JSON.parse(JSON.stringify(seed)));
		importScannerFile(app2.window, {
			format: 'accessibility-audit-scanner-export', version: 2, tool: 'Accessibility Audit Scanner',
			samplePages: [],
			findings: [{
				id: 'sf-ok', section: 'p1-automated', tool: 'Accessibility Audit Scanner',
				description: 'Finding with a valid screenshot.',
				wcag: '1.1.1', wcagText: '1.1.1 Non-text Content',
				wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
				page: 'home', pages: ['home'], image: 'data:image/png;base64,iVBORw0KGgo=',
			}],
			checklistAnswers: [{ question: 'q-p2-keyboard-access', answer: 'yes', image: 'data:image/png;base64,iVBORw0KGgo=' }],
			elementInventory: {}, coverage: [],
		});
		waitFor(() => app2.state.reloaded, () => {
			const audit2 = storedAudit(app2.window);
			const ok = audit2.findings.find(f => /valid screenshot/.test(f.description || ''));
			assert(!!ok && ok.images[0] === 'data:image/png;base64,iVBORw0KGgo=' && !('image' in ok), 'a well-formed base64 screenshot still imports intact, into the images array only');
			const okAnswer = audit2.checklist['q-p2-keyboard-access'];
			assert(!!okAnswer && okAnswer.image === 'data:image/png;base64,iVBORw0KGgo=', 'a well-formed checklist answer evidence image still imports intact');

			runStateLabelScenario();
		});
	});
}

// Page-state scans: a Scanner finding may carry an optional
// stateLabel meaning the page was scanned with that dialog or menu open.
// The label is copied onto the stored finding, and it joins the
// multi-browser aggregation key: the same state arriving from two browsers
// extends page scope, while a base finding and a state finding never merge.
function runStateLabelScenario() {
	closeBootedWindows();
	console.log('State-labelled findings (page-state scans)');
	const stateSession = {
		scannerVersion: '0.1.0',
		engineVersion: '4.12.1',
		browser: { name: 'Google Chrome', version: '138' },
		pages: {
			'https://www.example.org/library': {
				url: 'https://www.example.org/library', title: 'Library',
				scannedAt: '2026-07-20T10:00:00.000Z', elementTypes: [], violationCount: 2,
				states: [{
					label: 'Cookie settings dialog open',
					signature: 'dialog|cookie settings|div',
					scannedAt: '2026-07-20T10:05:00.000Z',
					violationCount: 1, needsReviewCount: 0,
					elementTypes: [], elementDetail: [],
				}],
			},
		},
		findings: [
			{
				id: 'sf-base', ruleId: 'button-name', status: 'violation', advisory: false, severity: 'critical',
				description: 'Buttons do not have an accessible name.',
				wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
				pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
				elements: [{ target: 'button.icon', html: '<button>' }], elementCount: 1,
				screenshot: 'data:image/png;base64,BASE', resolution: null,
			},
			{
				// Same rule, criteria and description as the base finding –
				// only the state differs, so the two must stay separate.
				id: 'sf-state', ruleId: 'button-name', status: 'violation', advisory: false, severity: 'critical',
				description: 'Buttons do not have an accessible name.',
				wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
				pageUrl: 'https://www.example.org/library', pageTitle: 'Library',
				elements: [{ target: '.cookie-dialog button.close', html: '<button>' }], elementCount: 1,
				screenshot: 'data:image/png;base64,STATE', resolution: null,
				stateLabel: 'Cookie settings dialog open',
			},
		],
	};
	const stateExport = ScannerExport.buildScannerExport(stateSession, { exportedAt: '2026-07-20T12:00:00.000Z' });
	const exported = stateExport.findings.filter(f => /accessible name/.test(f.description || ''));
	assert(exported.length === 2, 'the export keeps a base finding and a state finding separate (dedupe key includes the state)');
	assert(exported.some(f => f.stateLabel === 'Cookie settings dialog open') && exported.some(f => !('stateLabel' in f)), 'only the state finding carries stateLabel in the export');
	// The Scanner's axe impact stays a panel-side triage hint: the session
	// findings above carry one, the export carries none, and the Workbench's
	// own severity is set by the auditor after import.
	assert(stateSession.findings.every(f => f.severity) && exported.every(f => !('severity' in f)),
		'the Scanner strips its own severity on export');

	const stateSeed = JSON.parse(JSON.stringify(seed));
	stateSeed.findings = [];
	const app = bootApp(stateSeed);
	importScannerFile(app.window, stateExport);
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		const arrived = audit.findings.filter(f => /accessible name/.test(f.description || ''));
		assert(arrived.length === 2, 'a base finding and a state finding import as two findings, never merged');
		const stateFinding = arrived.find(f => f.stateLabel);
		const baseFinding = arrived.find(f => !('stateLabel' in f));
		assert(!!stateFinding && stateFinding.stateLabel === 'Cookie settings dialog open', 'the state label is copied onto the stored finding');
		assert(!!baseFinding, 'the base finding stores no stateLabel field at all');
		assert(arrived.every(f => !('severity' in f)), 'imported findings arrive with no severity for the auditor to set');
		const homePage = audit.samplePages.find(p => p.id === 'home') || {};
		assert(JSON.stringify(homePage.states) === JSON.stringify(['Cookie settings dialog open']), 'the scanned state labels land on the matched page record');
		assert(audit.samplePages.length === 1 && !audit.samplePages.some(p => /dialog/i.test(p.name || '')), 'a page state never becomes a sample page of its own');

		// A second browser's scan of the same site in the same state: same
		// tool, criteria, description and state on a different page must
		// extend the page scope, not duplicate. The hand-added whitespace
		// around the label exercises trimming at the import boundary (the
		// real builder always exports it trimmed).
		const secondSession = JSON.parse(JSON.stringify(stateSession));
		secondSession.browser = { name: 'Firefox', version: '141' };
		secondSession.pages = {
			'https://www.example.org/contact': {
				url: 'https://www.example.org/contact', title: 'Contact us',
				scannedAt: '2026-07-20T11:00:00.000Z', elementTypes: [], violationCount: 2,
			},
		};
		secondSession.findings.forEach(f => {
			f.pageUrl = 'https://www.example.org/contact';
			f.pageTitle = 'Contact us';
		});
		const secondExport = ScannerExport.buildScannerExport(secondSession, { exportedAt: '2026-07-20T12:30:00.000Z' });
		secondExport.findings.forEach(f => {
			if (f.stateLabel) f.stateLabel = `  ${f.stateLabel}  `;
		});

		const app2 = bootApp(storedAudit(app.window));
		const statesLine = app2.window.document.querySelector('.sample-pages-manager .sp-states');
		assert(!!statesLine && /Page states scanned Cookie settings dialog open/.test(statesLine.textContent), 'the sample list shows which page states carry evidence');

		// The tool label is the only sign of where a finding came from.
		const importedCards = Array.from(app2.window.document.querySelectorAll('#finding-list-p1-automated .finding-item'));
		assert(importedCards.length > 0 && importedCards.every(card => card.querySelector('.finding-meta-line').textContent.split('Scanner').length === 2), 'an imported finding card names the Scanner once');

		// A stale state label can be removed on its own; the page survives.
		const removeStateBtn = app2.window.document.querySelector('.sample-pages-manager .sp-state-remove');
		assert(!!removeStateBtn && /Remove page state Cookie settings dialog open/.test(removeStateBtn.getAttribute('aria-label') || ''), 'each state label carries its own labelled remove control');
		removeStateBtn.dispatchEvent(new app2.window.Event('click', { bubbles: true }));
		const afterRemoval = storedAudit(app2.window);
		const homeAfterRemoval = afterRemoval.samplePages.find(p => p.id === 'home') || {};
		assert(!('states' in homeAfterRemoval) && afterRemoval.samplePages.length === 1, 'removing a state label drops only the label, never the page');
		assert(!app2.window.document.querySelector('.sample-pages-manager .sp-states'), 'the states line disappears once its last label is removed');
		importScannerFile(app2.window, secondExport);
		waitFor(() => app2.state.reloaded, () => {
			const merged = storedAudit(app2.window);
			const after = merged.findings.filter(f => /accessible name/.test(f.description || ''));
			assert(after.length === 2, 'a second-browser import of the same state extends scope instead of duplicating, and never folds base into state');
			const mergedState = after.find(f => f.stateLabel);
			const mergedBase = after.find(f => !('stateLabel' in f));
			const contactId = (merged.samplePages.find(p => /contact/.test(p.url || '')) || {}).id;
			assert(!!mergedState && mergedState.stateLabel === 'Cookie settings dialog open', 'the incoming state label is trimmed before matching and storing');
			assert(!!mergedState && !!contactId && mergedState.pages.includes('home') && mergedState.pages.includes(contactId), 'the state finding page scope now covers both browsers’ pages');
			assert(!!mergedBase && !!contactId && mergedBase.pages.includes('home') && mergedBase.pages.includes(contactId), 'the base finding likewise merges with its own base twin only');

			runStateIdentityScenario();
		});
	});
}

// A state's Workbench label belongs to the auditor, and the Scanner's label
// and id are kept beside it: editing the visible label must not detach the
// finding from later imports of the same evidence, and renaming the state in
// the Scanner within one run relabels what is stored instead of refusing the
// import or forking duplicates.
function runStateIdentityScenario() {
	closeBootedWindows();
	console.log('Page state identity across edits and Scanner renames');
	const ScannerScanReconcile = require(path.join(ROOT, 'extension', 'shared', 'scan-reconcile.js'));
	const dialogId = 'dialog|cookie settings|#cookie-dialog';
	const PNG = 'data:image/png;base64,iVBORw0KGgo=';
	const libraryUrl = 'https://www.example.org/library';
	function stateFinding(id, ruleId, criteria, target, label) {
		return {
			id, ruleId, status: 'violation', advisory: false,
			description: `${ruleId} example description.`,
			wcagCriteria: criteria,
			pageUrl: libraryUrl, pageTitle: 'Library',
			occurrences: [{ id: `${id}-occ`, identityVersion: 1, target, html: '<button>' }],
			elementCount: 1, screenshot: PNG, resolution: null,
			stateLabel: label, stateId: dialogId,
		};
	}
	function identitySession(label) {
		const session = {
			scannerVersion: '0.2.0', engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '140' },
			pages: {
				[libraryUrl]: {
					url: libraryUrl, title: 'Library', scannedAt: '2026-07-25T10:00:00.000Z', elementTypes: [], violationCount: 0,
					states: [{
						id: dialogId, label, kind: 'dialog', origin: 'detected',
						scannedAt: '2026-07-25T10:05:00.000Z', violationCount: 2, needsReviewCount: 0,
						alsoOnPage: [{ ruleId: 'region', findingId: 'sf-region', occurrenceId: 'sf-region-occ', holder: 'page' }],
					}],
				},
			},
			findings: [
				stateFinding('sf-name', 'button-name', [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], '#cookie-dialog .close', label),
				stateFinding('sf-contrast', 'color-contrast', [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }], '#cookie-dialog .save', label),
			],
		};
		session.runId = 'run-state-identity';
		ScannerScanReconcile.ensureSessionIdentity(session, kind => `${kind}-state-identity`);
		return session;
	}
	const exportOf = (label, exportedAt) => ScannerExport.buildScannerExport(ScannerExport.exportableSession(identitySession(label)), { exportedAt });
	const stateFindingsOf = audit => (audit.findings || []).filter(f => f.tool === 'Auditpad Scanner');
	const identitySeed = JSON.parse(JSON.stringify(seed));
	identitySeed.findings = [];
	const app = bootApp(identitySeed);
	importScannerFile(app.window, exportOf('Cookie settings dialog open', '2026-07-25T11:00:00.000Z'));
	waitFor(() => app.state.reloaded, () => {
		const first = storedAudit(app.window);
		const arrived = stateFindingsOf(first);
		assert(arrived.length === 2 && arrived.every(f => f.scannerStateLabel === 'Cookie settings dialog open' && f.scannerStateId === dialogId),
			'each imported state finding keeps the Scanner label and id beside its visible label');
		const home = first.samplePages.find(p => p.id === 'home') || {};
		const scans = Array.isArray(home.stateScans) ? home.stateScans : [];
		assert(scans.length === 1 && scans[0].id === dialogId && scans[0].kind === 'dialog' && scans[0].label === 'Cookie settings dialog open',
			'the page keeps the imported state scan record beside its labels');
		assert(scans.length === 1 && Array.isArray(scans[0].alsoOnPage) && scans[0].alsoOnPage.length === 1 && scans[0].alsoOnPage[0].findingId === 'sf-region',
			'shared-instance references stay on the page record');

		// The auditor rewords one finding's Page state in the finding modal.
		const edited = JSON.parse(JSON.stringify(first));
		stateFindingsOf(edited).find(f => f.description.startsWith('button-name')).stateLabel = 'Cookie preferences panel';
		const app2 = bootApp(edited);
		importScannerFile(app2.window, exportOf('Cookie settings dialog open', '2026-07-25T12:00:00.000Z'));
		waitFor(() => app2.state.reloaded, () => {
			const afterEdit = storedAudit(app2.window);
			const findings = stateFindingsOf(afterEdit);
			const named = findings.filter(f => f.description.startsWith('button-name'));
			assert(findings.length === 2 && named.length === 1, 'a re-import after the auditor edits the Page state adds no duplicate finding', findings.map(f => f.stateLabel));
			assert(named.length === 1 && named[0].stateLabel === 'Cookie preferences panel', 'the auditor’s Page state wording survives a re-import');

			// The state is renamed in the Scanner and the same run exported again.
			const app3 = bootApp(afterEdit);
			importScannerFile(app3.window, exportOf('Cookie preferences dialog open', '2026-07-25T13:00:00.000Z'));
			waitFor(() => app3.state.reloaded || app3.state.alerts.length > 0, () => {
				assert(!app3.state.alerts.some(message => message.includes(WorkbenchCopy.scannerImport.identityConflict)), 'a state renamed in the Scanner is not refused as an identity conflict');
				const afterRename = storedAudit(app3.window);
				const renamed = stateFindingsOf(afterRename);
				assert(renamed.length === 2, 'a state renamed in the Scanner adds no duplicate findings', renamed.map(f => f.stateLabel));
				assert(renamed.every(f => f.scannerStateLabel === 'Cookie preferences dialog open'), 'the stored Scanner label follows the rename');
				const contrastFinding = renamed.find(f => f.description.startsWith('color-contrast'));
				const nameFinding = renamed.find(f => f.description.startsWith('button-name'));
				assert(!!contrastFinding && contrastFinding.stateLabel === 'Cookie preferences dialog open', 'an unedited Page state follows the rename');
				assert(!!nameFinding && nameFinding.stateLabel === 'Cookie preferences panel', 'an edited Page state keeps the auditor’s wording through a rename');
				const renamedHome = afterRename.samplePages.find(p => p.id === 'home') || {};
				assert(JSON.stringify(renamedHome.states) === JSON.stringify(['Cookie preferences dialog open']), 'the page lists the new label in place of the old one', renamedHome.states);
				assert(Array.isArray(renamedHome.stateScans) && renamedHome.stateScans.length === 1 && renamedHome.stateScans[0].label === 'Cookie preferences dialog open',
					'the page keeps one state scan record under its new label');

				runAdvisoryPointerScenario();
			});
		});
	});
}

// Advisory content-style pointers (pass C): an advisory needs-review item
// (advisory: true, no WCAG criteria — the Scanner's readability rules)
// resolved as 'finding' can never export as a finding, so the Scanner keeps
// its manual-check pointer instead. This scenario proves the Workbench end:
// the confirmed advisory pointer survives export AND import, unknown
// question ids are dropped while valid ones are kept, and the 🔍 reminders
// render on the mapped checklist questions — including a SUB-question slot,
// which exists in the DOM only once its parent is answered at the failing
// value (the sub-question box is built lazily on the parent's answer, and
// refreshElementHints then fills its element-hint slot like any other).
function runAdvisoryPointerScenario() {
	closeBootedWindows();
	console.log('Advisory content-style pointers (confirmed advisory survives)');
	const advisorySession = {
		scannerVersion: '0.1.0',
		engineVersion: '4.12.1',
		browser: { name: 'Google Chrome', version: '138' },
		pages: {
			'https://www.example.org/news': {
				url: 'https://www.example.org/news', title: 'News',
				scannedAt: '2026-07-23T10:00:00.000Z', elementTypes: [], violationCount: 0,
			},
		},
		findings: [
			// (a) Unresolved advisory — the ordinary pointer case.
			{
				id: 'sf-style-spacing', ruleId: 'avoid-inline-spacing', status: 'needsReview', advisory: true,
				description: 'Inline spacing was found that overrides the reader\u2019s own text spacing.',
				checkGuidance: 'Apply the WCAG text-spacing values to the flagged element and confirm nothing is clipped.',
				workbenchQuestions: ['q-p3-text-spacing'], wcagCriteria: [],
				pageUrl: 'https://www.example.org/news', pageTitle: 'News',
				elements: [], elementCount: 1, screenshot: null, resolution: null,
			},
			// (b) Advisory resolved { outcome: 'finding' } — the pass C case:
			// the confirmation cannot produce an exported finding, so the
			// pointer must survive instead. Its question is a SUB-question of
			// q-p1-links-meaningful.
			{
				id: 'sf-style-links', ruleId: 'scanner-links-not-underlined', status: 'needsReview', advisory: true,
				description: 'In-text links without an underline were found – links relying on colour alone are easy to miss.',
				checkGuidance: 'Confirm in-page links are distinguishable without colour.',
				workbenchQuestions: ['q-p1-links-underlined'], wcagCriteria: [],
				pageUrl: 'https://www.example.org/news', pageTitle: 'News',
				elements: [], elementCount: 2, screenshot: null,
				resolution: { outcome: 'finding', note: 'Genuinely colour-only links.' },
			},
			// (c) A pointer whose questions mix one unknown id with a valid
			// one — the import must drop the unknown and keep the valid.
			{
				id: 'sf-style-target', ruleId: 'target-size', status: 'needsReview', advisory: true,
				description: 'A pointer target smaller than 24 by 24 CSS pixels was found.',
				// Two sentences, so the Workbench reminder must fold the second
				// one behind More guidance.
				checkGuidance: 'Measure the flagged target in the developer tools. Compare it with the spacing around it before deciding.',
				workbenchQuestions: ['q-p2-target-size', 'q-zz-nonexistent'], wcagCriteria: [],
				pageUrl: 'https://www.example.org/news', pageTitle: 'News',
				elements: [], elementCount: 1, screenshot: null, resolution: null,
			},
		],
	};
	const advisoryExport = ScannerExport.buildScannerExport(advisorySession, { exportedAt: '2026-07-23T12:00:00.000Z' });
	assert(advisoryExport.findings.length === 0, 'no advisory item leaves the Scanner as a finding, whatever its resolution');
	assert((advisoryExport.manualChecks || []).some(m => m.ruleId === 'scanner-links-not-underlined'), 'the confirmed advisory item keeps its pointer in the export (pass C)');
	assert((advisoryExport.manualChecks || []).length === 3, 'all three advisory items export pointers');

	const advisorySeed = JSON.parse(JSON.stringify(seed));
	advisorySeed.findings = [];
	// Answer the links parent at its failing value so the second boot below
	// reveals the q-p1-links-underlined sub-question and its hint slot.
	advisorySeed.checklist = { 'q-p1-links-meaningful': { answer: 'no' } };

	const app = bootApp(advisorySeed);
	importScannerFile(app.window, advisoryExport);
	waitFor(() => app.state.reloaded, () => {
		const audit = storedAudit(app.window);
		const pointers = audit.scannerPointers || [];
		assert(pointers.length === 3, 'all three advisory pointers are stored');
		const spacing = pointers.find(p => p.ruleId === 'avoid-inline-spacing');
		const links = pointers.find(p => p.ruleId === 'scanner-links-not-underlined');
		const target = pointers.find(p => p.ruleId === 'target-size');
		assert(!!spacing && JSON.stringify(spacing.questions) === JSON.stringify(['q-p3-text-spacing']), 'the unresolved advisory pointer arrives on q-p3-text-spacing');
		assert(!!links && JSON.stringify(links.questions) === JSON.stringify(['q-p1-links-underlined']), 'the CONFIRMED advisory links pointer survived export and import onto the sub-question');
		assert(!!target && JSON.stringify(target.questions) === JSON.stringify(['q-p2-target-size']), 'the unknown question id was dropped at import while the valid one was kept');
		assert(!audit.findings.some(f => f.tool === 'Auditpad Scanner'), 'no advisory item arrived as a finding');

		// Boot a fresh Workbench from the imported state: the checklist
		// renders, repopulateForm reveals the answered-failing parent's
		// sub-question box (building its hint slot), and refreshElementHints
		// fills every slot — so both 🔍 reminders must be visible.
		const app2 = bootApp(storedAudit(app.window));
		const doc = app2.window.document;
		const spacingSlot = doc.querySelector('.element-hint-slot[data-qid="q-p3-text-spacing"]');
		assert(!!spacingSlot && !!spacingSlot.querySelector('.scanner-pointer-hint') && /Inline spacing was found/.test(spacingSlot.textContent), 'the 🔍 reminder renders on q-p3-text-spacing with the pointer description');
		const subSlot = doc.querySelector('#sub-question-for-q-p1-links-meaningful .element-hint-slot[data-qid="q-p1-links-underlined"]');
		assert(!!subSlot, 'the revealed sub-question has its own element-hint slot');
		assert(!!subSlot && !!subSlot.querySelector('.scanner-pointer-hint') && /links without an underline/.test(subSlot.textContent), 'the confirmed advisory pointer renders as a 🔍 reminder on the sub-question slot');

		// An unanswered question shows its reminders open, with no fold.
		assert(!spacingSlot.querySelector('.scanner-pointer-fold'), 'an unanswered question keeps its reminders visible');

		// Single-sentence guidance gets no More guidance button; two-sentence
		// guidance shows its first sentence and hides the rest behind one.
		assert(!spacingSlot.querySelector('.scanner-pointer-guidance-more'), 'single-sentence guidance offers no More guidance button');
		const targetSlot = doc.querySelector('.element-hint-slot[data-qid="q-p2-target-size"]');
		const moreBtn = targetSlot && targetSlot.querySelector('.scanner-pointer-guidance-more');
		assert(!!moreBtn, 'multi-sentence guidance folds behind a More guidance button');
		assert(!!moreBtn && moreBtn.getAttribute('aria-expanded') === 'false', 'the More guidance button starts collapsed');
		assert(/Measure the flagged target in the developer tools\./.test(targetSlot.textContent), 'the first sentence of the guidance stays visible');
		const restSpan = targetSlot.querySelector('[data-role="pointer-guidance-rest"]');
		assert(!!restSpan && restSpan.hidden === true, 'the remaining sentences start hidden');
		assert(/Compare it with the spacing around it before deciding\./.test(restSpan.textContent), 'the remaining sentences stay in the DOM while folded');
		moreBtn.click();
		assert(restSpan.hidden === false && moreBtn.getAttribute('aria-expanded') === 'true' && moreBtn.textContent === 'Less guidance',
			'More guidance reveals the remaining sentences in place');
		moreBtn.click();
		assert(restSpan.hidden === true && moreBtn.getAttribute('aria-expanded') === 'false' && moreBtn.textContent === 'More guidance',
			'the disclosure folds the guidance back');

		// An answered question collapses the whole reminder block behind a
		// closed disclosure – still in the DOM, still reachable.
		const answeredSeed = JSON.parse(JSON.stringify(storedAudit(app.window)));
		answeredSeed.checklist['q-p3-text-spacing'] = { answer: 'yes' };
		const app3 = bootApp(answeredSeed);
		const answeredSlot = app3.window.document.querySelector('.element-hint-slot[data-qid="q-p3-text-spacing"]');
		const fold = answeredSlot && answeredSlot.querySelector('.scanner-pointer-fold');
		assert(!!fold, 'an answered question collapses its reminders behind a disclosure');
		assert(!!fold && fold.open === false, 'the answered question\'s reminder disclosure starts closed');
		assert(!!fold && fold.querySelector('summary').textContent === 'Scanner reminders (1)', 'the closed disclosure names how many reminders it holds');
		assert(/Inline spacing was found/.test(answeredSlot.textContent), 'the collapsed reminder stays in the DOM');

		console.log(failures ? `\nFAILED (${failures})` : '\nAll Scanner merge-import checks passed');
		process.exit(failures ? 1 : 0);
	});
}
