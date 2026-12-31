// why-test: bug – a second file from the same Scanner audit was refused
//
// A file exported before the first scan has no start time or browser, and a
// Scanner update between two exports changes the engine version. The audit's
// id and start time say whether two files are from the same audit.
//
// Run: node tests/js/smoke_scanner_second_file.js
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const Evidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));

let failures = 0;
function check(ok, label, detail) {
	if (ok) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}`, detail ?? ''); }
}

const STARTED = '2026-07-01T09:00:00.000Z';
const file = (extra, exportedAt) => ScannerExport.buildScannerExport({
	runId: 'run-1', identityVersion: ScannerExport.IDENTITY_VERSION, scannerVersion: '1', engineVersion: '', browser: null,
	pages: {}, findings: [], guided: {}, samplePlan: [{ url: 'https://example.test/', name: 'Home' }], ...extra,
}, { exportedAt });
const merge = (draft, data) => Evidence.mergeScannerImportIntoDraft(draft, JSON.parse(JSON.stringify(data)), {
	format: ScannerExport.EXPORT_FORMAT, maxVersion: 2, bank: { questions: [] }, newId: () => `id-${Math.random()}`, now: () => 5000, reportProse: require(path.join(ROOT, 'app', 'report-prose.js')),
});
const emptyDraft = () => ({ projectDetails: {}, samplePages: [], findings: [], checklist: {} });

const beforeScan = file({}, '2026-07-01T08:00:00.000Z');
const scanned = file({ startedAt: STARTED, engineVersion: '4.10.0', browser: { name: 'Chrome', version: '140' } }, '2026-07-01T10:00:00.000Z');
const updated = file({ startedAt: STARTED, engineVersion: '4.11.0', scannerVersion: '2', browser: { name: 'Chrome', version: '140' } }, '2026-07-02T10:00:00.000Z');
const otherStart = file({ startedAt: '2026-07-05T09:00:00.000Z' }, '2026-07-05T10:00:00.000Z');

const draft = emptyDraft();
const first = merge(draft, beforeScan);
check(first.ok !== false, 'a file exported before the first scan comes in', first);
const second = merge(draft, scanned);
check(second.ok !== false, 'the file exported after the scan comes in too', second.code);
const run = draft.scannerRuns[0];
check(run.startedAt === STARTED && run.browser?.name === 'Chrome', 'and the audit takes the start time and browser it lacked', run);
check(merge(draft, updated).ok !== false, 'a file from an updated Scanner comes in');
check(merge(draft, beforeScan).ok !== false, 'the first file can come in again');
check(draft.scannerRuns.length === 1 && run.exports.length === 3, 'all three exports sit under one audit', run.exports.length);
check(merge(draft, otherStart).code === 'identity-conflict', 'a file with the same id and another start time is still refused');

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nA second file from one audit comes in.');
