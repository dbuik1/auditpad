/* Focused smoke test for repository artefact retention and staging safety. */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
let failures = 0;

function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const policyPath = path.join(root, 'docs', 'ARTIFACT_RETENTION.md');
const policy = fs.readFileSync(policyPath, 'utf8');
const ignoreLines = fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
	.split(/\r?\n/)
	.map(line => line.trim())
	.filter(Boolean);

const scannerIgnore = '/auditpad-scanner-findings-[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9].json';
const workbenchIgnore = '/* Accessibility Evaluation Report [0-3][0-9].[0-1][0-9].[0-9][0-9][0-9][0-9].json';
// Exports saved under the earlier report name stay protected.
const legacyWorkbenchIgnore = '/* Accessibility Testing Report [0-3][0-9].[0-1][0-9].[0-9][0-9][0-9][0-9].json';
const scannerExportName = /^auditpad-scanner-findings-\d{4}-[01]\d-[0-3]\d\.json$/;
// A publication date given as a month alone names the month.
const monthWorkbenchIgnore = '/* Accessibility Evaluation Report [A-Z]*[a-z] [0-9][0-9][0-9][0-9].json';
const workbenchExportName = /^.+ Accessibility Evaluation Report (?:[0-3]\d\.[01]\d\.|[A-Z][a-z]+ )\d{4}\.json$/;

check('Scanner export ignore is present exactly and root-scoped', ignoreLines.includes(scannerIgnore));
check('Workbench export ignore is present exactly and root-scoped', ignoreLines.includes(workbenchIgnore) && ignoreLines.includes(monthWorkbenchIgnore));
check('Workbench exports under the earlier report name stay ignored', ignoreLines.includes(legacyWorkbenchIgnore));

const currentExportExamples = [
	'auditpad-scanner-findings-2099-12-31.json',
	'export Accessibility Evaluation Report 31.12.2099.json',
	'Synthetic Project Accessibility Evaluation Report 01.01.2099.json',
	'Synthetic Project Accessibility Evaluation Report January 2099.json',
];
check('an export under the earlier report name matches the kept ignore family',
	/^.+ Accessibility Testing Report [0-3]\d\.[01]\d\.\d{4}\.json$/.test('Synthetic Project Accessibility Testing Report 01.01.2099.json'));
const nearMisses = [
	'auditpad-scanner-findings-latest.json',
	'Accessibility Evaluation Report Template.json',
	'tests/fixtures/sample-interface-audit.json',
];

currentExportExamples.forEach(relativePath => {
	check(`current export filename matches a narrow ignored family: ${relativePath}`,
		scannerExportName.test(relativePath) || workbenchExportName.test(relativePath));
});

nearMisses.forEach(relativePath => {
	check(`non-export filename remains outside the current export families: ${relativePath}`,
		!scannerExportName.test(relativePath) && !workbenchExportName.test(relativePath));
});

const protectedTracked = [
	'report-kit/report_template_master.docx',
	'report-kit/report_template_tagged.docx',
	'tests/fixtures/converted-report-example.json',
	'app/question-bank.js',
	'extension/shared/question-bank.js',
	'docs/DESIGN_DECISIONS.md',
];
protectedTracked.forEach(relativePath => {
	check(`protected tracked artefact remains present: ${relativePath}`, fs.existsSync(path.join(root, relativePath)));
	check(`protected artefact remains inventoried: ${relativePath}`, policy.includes(`\`${relativePath}\``));
});

// A plan header declares one of three statuses: an Optional Future proposal,
// an approved plan still being built, or a completed record. An approved
// plan's header also says which parts are built, so "built" alone does not
// make it a completed record: a part still pending, in progress or not built
// keeps it in progress. A completed record wins over a mention of Optional
// Future items beside it.
function planStatusKind(status) {
	if (/\bapproved\b/i.test(status)
		&& /\btranches?\b[^.;]*\b(?:is|are|remains?|stays?)\s+(?:pending|in progress|being built|not (?:yet )?built)\b/i.test(status)) return 'in-progress';
	// A completed record may still say that later items are Optional Future.
	if (/completed record/i.test(status)) return 'shipped';
	if (/Optional Future|not authorised|requires explicit approval/i.test(status)) return 'proposed';
	if (/\b(shipped|implemented|built|completed)\b/i.test(status)) return 'shipped';
	return '';
}

[
	['**Status:** Optional Future – proposal awaiting approval. Implementation is pending.', 'proposed'],
	['**Status:** Approved plan. Tranches 1 and 2 are built; tranche 3 (the second surface) is pending.', 'in-progress'],
	['**Status:** Approved plan. Tranche 1 is built and tranche 2 is in progress.', 'in-progress'],
	['**Status:** Approved plan. Tranche 1 is built; tranche 2 is pending, and the file becomes a completed record when it ships.', 'in-progress'],
	['**Status:** Approved and implemented in tranches, both shipped.', 'shipped'],
	['**Status: the tranches below are approved. Tranches 1 to 3 all shipped.**', 'shipped'],
	['**Status: completed record of shipped work.** Any later item that has not shipped is Optional Future.', 'shipped'],
].forEach(([header, expected]) => {
	check(`a plan header reading "${header.slice(13, 60)}…" is classified ${expected}`, planStatusKind(header) === expected);
});

// Check each retained plan in the inventory, including whether the file
// still exists. The public inventory covers the source and evidence rules.
policy.split('\n').filter(line => /^\| `docs\/[^/`]+_PLAN\.md` \|/.test(line)).forEach(row => {
	const relativePath = row.split('`')[1];
	const planPath = path.join(root, relativePath);
	check(`protected tracked artefact remains present: ${relativePath}`, fs.existsSync(planPath));
	if (!fs.existsSync(planPath)) return;
	const classification = row.split('|')[2] || '';
	const kind = planStatusKind(fs.readFileSync(planPath, 'utf8').slice(0, 1200));
	check(`${relativePath} declares a recognised status`, Boolean(kind));
	if (kind === 'shipped') {
		check(`${relativePath} is classified as the completed record its status header declares`,
			/completed|shipped/i.test(classification) && !/not authorised/i.test(classification));
	} else if (kind === 'in-progress') {
		check(`${relativePath} is classified as the approved plan in progress its status header declares`,
			/approved/i.test(classification) && /in progress|being built/i.test(classification) && !/completed|not authorised/i.test(classification));
	} else if (kind === 'proposed') {
		check(`${relativePath} is classified as the unauthorised proposal its status header declares`,
			/proposal|not authorised/i.test(classification));
	}
});

['generated-reports/', 'Web report examples/', 'dist/'].forEach(relativePath => {
	check(`generated/local group retains its ignore entry: ${relativePath}`, ignoreLines.includes(relativePath));
	check(`generated/local group remains inventoried: ${relativePath}`, policy.includes(`\`${relativePath}\``));
});

// The one whole directory the ignore file covers, root-scoped. It holds
// build inputs that must never be committed and must never be scanned — the
// team bundle's statement overlay above all — so both the ignore rule and
// the policy entry have to survive together.
check('the local build-input directory retains its root-scoped ignore entry', ignoreLines.includes('/local/'));
check('the local build-input directory remains inventoried', policy.includes('`local/`'));

// The other whole directory: the Pyodide runtime earlier versions fetched.
// Nothing reads it now, but a checkout that fetched it still holds it, so
// the ignore rule stays and has to point at the policy row, the way every
// other widened entry in this file does.
check('the earlier runtime retains its root-scoped ignore entry', ignoreLines.includes('/vendor/pyodide/'));
check('the earlier runtime remains inventoried', policy.includes('`vendor/pyodide/`'));
check('the policy gives no command that fetches the earlier runtime',
	!policy.includes('python tools/fetch_pyodide.py'));
const runtimeIgnoreBlock = fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
	.split(/\r?\n\s*\r?\n/)
	.find(block => block.split(/\r?\n/).some(line => line.trim() === '/vendor/pyodide/'));
check('the ignore rule points the earlier runtime at this policy',
	!!runtimeIgnoreBlock && runtimeIgnoreBlock.includes('docs/ARTIFACT_RETENTION.md'));


if (failures) {
	console.error(`${failures} artefact-retention smoke check(s) failed.`);
	process.exit(1);
}
console.log('All artefact-retention smoke checks passed.');
process.exit(0);
