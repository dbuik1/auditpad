// why-test: bug – one problem logged by hand in the Scanner made the Workbench refuse the whole file
//
// A problem logged by hand names no element, so the Scanner exports it with an
// empty occurrence list. It is still a finding with an id of its own.
//
// Run: node tests/js/smoke_scanner_logged_problem.js
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const Evidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));
const ScannerHelpers = require(path.join(ROOT, 'extension', 'shared', 'helpers.js'));

let failures = 0;
function check(ok, label, detail) {
	if (ok) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}`, detail ?? ''); }
}

const HOME = 'https://example.test/';
const problem = description => ScannerHelpers.buildObservationFinding({ wcag: ['4.1.2'], description, pageUrl: HOME, pageTitle: 'Home' });
const first = problem('The menu button has no name.');
const second = problem('The search button has no name.');
const file = (findings, exportedAt) => ScannerExport.buildScannerExport({
	runId: 'run-1', identityVersion: ScannerExport.IDENTITY_VERSION, scannerVersion: '1', engineVersion: '4.10.0',
	browser: { name: 'Chrome', version: '140' }, startedAt: '2026-07-01T09:00:00.000Z',
	pages: {}, findings, guided: {}, samplePlan: [{ url: HOME, name: 'Home' }],
}, { exportedAt });
const merge = (draft, data) => Evidence.mergeScannerImportIntoDraft(draft, JSON.parse(JSON.stringify(data)), {
	format: ScannerExport.EXPORT_FORMAT, maxVersion: 2, bank: { questions: [] }, newId: () => `id-${Math.random()}`, now: () => 5000, reportProse: require(path.join(ROOT, 'app', 'report-prose.js')),
});

const draft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
const result = merge(draft, file([first, second], '2026-07-01T10:00:00.000Z'));
check(result.ok !== false, 'a file holding problems logged by hand comes in', result.code);
check(draft.findings.length === 2, 'each problem is its own finding', draft.findings.length);
const held = draft.findings.flatMap(finding => finding.sourceOccurrences || []);
check(held.length === 2 && new Set(held.map(item => item.occurrenceKey)).size === 2, 'and each keeps its own evidence identity', held.map(item => item.occurrenceKey));
check(held.every(item => item.workbenchPageId === draft.samplePages[0]?.id), 'on the page it was logged on');

const again = merge(draft, file([first, second], '2026-07-02T10:00:00.000Z'));
check(again.ok !== false && draft.findings.length === 2, 'a later file with the same problems adds nothing twice', draft.findings.length);
check(draft.findings.every(finding => finding.sourceOccurrences.length === 1), 'and their evidence stays single');

const broken = file([first], '2026-07-03T10:00:00.000Z');
broken.findings[0].sourceFindings[0].id = '';
broken.findings[0].id = '';
check(merge(draft, broken).code === 'identity-conflict', 'a problem with no id at all is still refused');

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nProblems logged by hand come in from the Scanner.');
