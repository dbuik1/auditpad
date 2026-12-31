// Audits for the "detected in one browser but not in another" note, built by
// the Scanner's own export builder and the Workbench's own import, so the
// report generators read run records in the shape they really arrive in.
// Run directly, it prints the cases as JSON for the Python generator's smoke.
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
const WorkbenchEvidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));

const HOME = 'https://example.test/';
const FORM = 'https://example.test/form';
const AT = '2026-07-14T10:00:00.000Z';
const DIALOG = { id: 'dialog|settings', label: 'Settings dialog open', kind: 'dialog', origin: 'detected', scannedAt: AT };

const page = (url, { scanned = true, states } = {}) => ({
	[url]: { url, title: url === HOME ? 'Home' : 'Form', ...(scanned ? { scannedAt: AT } : {}), ...(states ? { states } : {}) },
});
const finding = (url, extra = {}) => ({
	id: `sf-${url === HOME ? 'home' : 'form'}${extra.stateId || ''}`, identityVersion: 1, ruleId: 'button-name', status: 'violation', advisory: false,
	description: 'Buttons have no accessible name.', recommendation: '', workbenchQuestions: [],
	wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], pageUrl: url, pageTitle: '', screenshot: null,
	occurrences: [{ target: 'button', html: '<button></button>', summary: '' }], elementCount: 1, ...extra,
});
const inDialog = { stateLabel: DIALOG.label, stateId: DIALOG.id };

// `chrome` and `firefox` are what each browser's Scanner session holds, and
// `claimed` is whether the report may say the problem was not in Firefox.
const CASES = [
	{
		name: 'the page itself was scanned in both browsers',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		claimed: true,
	},
	{
		name: 'only an open dialog was scanned in the other browser',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME, { scanned: false, states: [DIALOG] }) },
		claimed: false,
	},
	{
		name: 'one of two pages was scanned only with its dialog open',
		chrome: { pages: { ...page(HOME), ...page(FORM) }, findings: [finding(HOME), finding(FORM)] },
		firefox: { pages: { ...page(HOME), ...page(FORM, { scanned: false, states: [DIALOG] }) } },
		claimed: false,
	},
	{
		name: 'the dialog a problem is in was scanned in both browsers',
		chrome: { pages: page(HOME, { scanned: false, states: [DIALOG] }), findings: [finding(HOME, inDialog)] },
		firefox: { pages: page(HOME, { scanned: false, states: [DIALOG] }) },
		claimed: true,
	},
	{
		name: 'the dialog a problem is in was never opened in the other browser',
		chrome: { pages: page(HOME, { states: [DIALOG] }), findings: [finding(HOME, inDialog)] },
		firefox: { pages: page(HOME) },
		claimed: false,
	},
	{
		name: 'the other browser scanned a different dialog with the same label',
		chrome: { pages: page(HOME, { states: [DIALOG] }), findings: [finding(HOME, inDialog)] },
		firefox: { pages: page(HOME, { states: [{ ...DIALOG, id: 'dialog|settings-2' }] }) },
		claimed: false,
	},
	{
		name: 'two findings are merged and only one of them is on the page itself',
		chrome: { pages: { ...page(HOME), ...page(FORM, { states: [DIALOG] }) }, findings: [finding(HOME), finding(FORM, inDialog)] },
		firefox: { pages: { ...page(HOME), ...page(FORM) } },
		merged: true,
		claimed: false,
	},
	{
		name: 'the auditor saw the problem, and no scan looks for it',
		chrome: { pages: page(HOME), findings: [finding(HOME, { source: 'observation', ruleId: 'sf-v-observation-1' })] },
		firefox: { pages: page(HOME) },
		claimed: false,
	},
	{
		name: 'a problem the auditor saw is merged into a scanned one',
		chrome: { pages: page(HOME), findings: [finding(HOME), finding(HOME, { id: 'sf-seen', source: 'observation', ruleId: 'sf-v-observation-1' })] },
		firefox: { pages: page(HOME) },
		merged: true,
		claimed: false,
	},
	{
		name: 'a problem logged by hand is merged into a scanned one',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		includesUnscanned: true,
		claimed: false,
	},
	{
		name: 'the file was edited so that how the problem was found is not text',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		editedSource: ['observation'],
		claimed: false,
	},
	{
		name: 'the file was edited so that a control character comes before how the problem was found',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		editedSource: '\u0085observation',
		claimed: false,
	},
	{
		name: 'two scanned findings are merged and both browsers scanned both pages',
		chrome: { pages: { ...page(HOME), ...page(FORM) }, findings: [finding(HOME), finding(FORM)] },
		firefox: { pages: { ...page(HOME), ...page(FORM) } },
		includesUnscanned: false,
		description: 'Buttons have no accessible name.\n\nIcons have no accessible name.',
		claimed: true,
	},
	{
		name: 'an older merge does not say whether it holds a problem logged by hand',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		older: true,
		claimed: false,
	},
	{
		name: 'the scans are last year\'s, carried into a retest',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		retest: { startedAt: '2027-07-14T10:00:00.000Z' },
		claimed: false,
	},
	{
		name: 'the file was edited so that the scan time is not a date',
		chrome: { pages: page(HOME), findings: [finding(HOME)] },
		firefox: { pages: page(HOME) },
		scannedAt: 'unknown',
		claimed: false,
	},
];

function auditFor(entry) {
	const audit = {
		projectDetails: { 'project-title': 'Browser coverage', browsers: ['Chrome', 'Firefox'], automatedTools: ['axe'] },
		samplePages: [], checklist: {}, findings: [], followUpItems: [], preferences: {},
	};
	let id = 0;
	[['Google Chrome', entry.chrome], ['Firefox', entry.firefox]].forEach(([name, held]) => {
		const session = {
			runId: `run-${name}`, startedAt: AT, scannerVersion: '1', engineVersion: '4', browser: { name, version: '1' }, findings: [], ...held,
		};
		const result = WorkbenchEvidence.mergeScannerImportIntoDraft(audit, ScannerExport.buildScannerExport(session, { exportedAt: AT }), {
			format: ScannerExport.EXPORT_FORMAT, maxVersion: 2, newId: () => `page-${++id}`, now: () => 1000,
			bank: { checklistConfig: {}, elementTypes: [], criterionElements: {}, authoringCapabilities: [], questionPacks: [] },
		});
		if (!result.ok) throw new Error(`${entry.name}: the import was refused (${result.code})`);
	});
	if (entry.merged) {
		// What Merge findings leaves: the first finding with both sets of
		// pages, occurrences and run records.
		const [kept, absorbed] = audit.findings;
		kept.pages = kept.pages.concat(absorbed.pages);
		kept.sourceOccurrences = kept.sourceOccurrences.concat(absorbed.sourceOccurrences);
		WorkbenchEvidence.mergeScannerRunProvenance(kept, absorbed.scannerProvenance);
		audit.findings = [kept];
	}
	if (entry.includesUnscanned !== undefined) audit.findings[0].includesUnscanned = entry.includesUnscanned;
	if (entry.description) audit.findings[0].description = entry.description;
	if (entry.older) delete audit.findings[0].includesUnscanned;
	if (entry.retest) audit.retest = entry.retest;
	if (entry.scannedAt) audit.scannerRuns.forEach(run => run.exports.forEach(held => held.coverage.forEach(scan => { scan.scannedAt = entry.scannedAt; })));
	if (entry.editedSource) audit.findings[0].scannerProvenance = { ...audit.findings[0].scannerProvenance, runs: [{ browser: { name: 'Google Chrome' }, sourceFindings: [{ source: entry.editedSource }] }] };
	if (audit.findings.length !== 1) throw new Error(`${entry.name}: expected one finding, got ${audit.findings.length}`);
	return audit;
}

const cases = () => CASES.map(entry => ({ name: entry.name, claimed: entry.claimed, audit: auditFor(entry) }));

module.exports = { cases };

if (require.main === module) process.stdout.write(JSON.stringify(cases()));
