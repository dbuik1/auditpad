/* why-test: data loss – the Scanner keeps separately written findings of one
   kind apart, and an import that folded them into one dropped every write-up
   but the first from the report. Pins that each hand-written finding arrives
   as its own finding, that a re-import adds nothing, and that automated
   findings of one rule still fold together as before. */
'use strict';

const path = require('path');
const REPO = path.join(__dirname, '..', '..');
const WorkbenchEvidence = require(path.join(REPO, 'app', 'workbench-evidence.js'));
const AuditQuestionBank = require(path.join(REPO, 'app', 'question-bank.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  ok   ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? ` (${detail})` : ''}`); }
}

const PAGE = 'https://example.invalid/home';
const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

function finding(id, ruleId, description, recommendation, target) {
	return {
		id, identityVersion: 1, ruleId, section: 'p1-automated', tool: 'Auditpad Scanner',
		description, recommendation, wcag: '2.4.7', wcagText: '2.4.7 Focus Visible',
		wcagCriteria: [{ wcag: '2.4.7', wcagText: '2.4.7 Focus Visible' }],
		page: 'xp-home', pages: ['xp-home'], image: IMAGE,
		occurrences: [{ id: `${id}-occ`, identityVersion: 1, fingerprintVersion: 1, fingerprint: `ofp1-${id}`, target, targetPath: [target], frame: null, html: '<a href="#">x</a>' }],
	};
}

function exportOf(findings) {
	return {
		format: 'accessibility-audit-scanner-export', version: 1, identityVersion: 1,
		runId: 'run-1', exportedAt: '2026-12-25T10:00:00.000Z', tool: 'Auditpad Scanner',
		run: { id: 'run-1', identitySource: 'persisted', startedAt: '2026-12-25T10:00:00.000Z' },
		scanner: { name: 'Auditpad Scanner', version: '0.9.0' },
		engine: { name: 'axe-core', version: '4.12.1' },
		browser: { name: 'Chromium', version: '140' },
		samplePages: [{ id: 'xp-home', sourcePageId: 'source-home', sourcePageIdentity: 'persisted', name: 'Home', url: PAGE }],
		findings,
		elementInventory: {}, manualChecks: [], reviewItems: [],
		coverage: [{ pageId: 'xp-home', url: PAGE, title: 'Home', scannedAt: '2026-12-25T10:00:00.000Z', violationsFound: findings.length }],
		checklistAnswers: [],
	};
}

let minted = 0;
function merge(draft, data, options) {
	return WorkbenchEvidence.mergeScannerImportIntoDraft(draft, data, {
		...options,
		format: 'accessibility-audit-scanner-export',
		maxVersion: 2,
		bank: {
			checklistConfig: AuditQuestionBank.checklistConfig,
			elementTypes: AuditQuestionBank.elementTypes,
			criterionElements: AuditQuestionBank.criterionElements,
			authoringCapabilities: AuditQuestionBank.authoringCapabilities,
		},
		newId: () => `stub-${++minted}`,
		now: () => 5000,
		reportProse: require(path.join(REPO, 'app', 'report-prose.js')),
	});
}

const written = exportOf([
	finding('h1', 'helper-focus-visible', 'The menu button shows no focus outline.', 'Add a visible focus style to the menu button.', '#menu'),
	finding('h2', 'helper-focus-visible', 'The search field loses its outline on focus.', 'Restore the outline on the search field.', '#search'),
	finding('h3', 'helper-focus-visible', 'Footer links show no focus at all.', 'Give the footer links a focus style.', 'footer a'),
]);

const draft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
const result = merge(draft, JSON.parse(JSON.stringify(written)));
check('the export imports', result && result.ok === true, JSON.stringify(result && (result.errors || result.error) || ''));
const descriptions = draft.findings.map(f => f.description);
check('three hand-written findings arrive as three findings', draft.findings.length === 3, JSON.stringify(descriptions));
check('every write-up reaches the audit', ['menu button', 'search field', 'Footer links'].every(words => descriptions.some(text => String(text).includes(words))), JSON.stringify(descriptions));
check('every recommendation reaches the audit', ['menu button', 'search field', 'footer links'].every(words => draft.findings.some(f => String(f.recommendation).includes(words))));

merge(draft, JSON.parse(JSON.stringify(written)));
check('importing the same export again adds nothing', draft.findings.length === 3, String(draft.findings.length));

const automated = exportOf([
	finding('a1', 'focus-order-semantics', 'Elements in the focus order should have an appropriate role.', 'Give it a role.', '#one'),
]);
const later = exportOf([
	finding('a2', 'focus-order-semantics', 'Elements in the focus order need a role.', 'Give it a role.', '#two'),
]);
later.runId = 'run-2';
const autoDraft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
merge(autoDraft, automated);
merge(autoDraft, later);
check('an automated rule still folds into one finding when its wording changes', autoDraft.findings.length === 1, String(autoDraft.findings.length));

// Two write-ups made with one tool share a rule and a page, so deleting one
// says nothing about another.
const MENU = 'The menu button shows no focus outline.';
const SEARCH = 'The search field loses its outline on focus.';
const writeUp = (id, description, run) => Object.assign(exportOf([
	finding(id, 'helper-focus-visible', description, 'Add a visible focus style.', `#${id}`),
]), { runId: run, run: { id: run, identitySource: 'persisted', startedAt: '2026-12-25T10:00:00.000Z' } });
const remove = (target, description) => {
	const gone = target.findings.filter(f => f.description === description);
	WorkbenchEvidence.rememberDeletedScannerFindings(target, gone);
	target.findings = target.findings.filter(f => !gone.includes(f));
};
const words = target => JSON.stringify(target.findings.map(f => f.description).sort());
const deleted = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
merge(deleted, writeUp('d1', MENU, 'run-1'));
remove(deleted, MENU);
merge(deleted, writeUp('d2', SEARCH, 'run-2'));
check('a new write-up arrives on a page where another was deleted', words(deleted) === JSON.stringify([SEARCH]), words(deleted));
const again = merge(deleted, writeUp('d3', MENU, 'run-3'));
check('the deleted write-up stays out when it is exported again', again.counts.deletedFound === 1 && words(deleted) === JSON.stringify([SEARCH]), words(deleted));
remove(deleted, SEARCH);
merge(deleted, writeUp('d4', MENU, 'run-4'), { restoreDeleted: true });
const stillGone = merge(deleted, writeUp('d5', SEARCH, 'run-5'));
check('bringing one write-up back leaves the other deleted', stillGone.counts.deletedFound === 1 && words(deleted) === JSON.stringify([MENU]), words(deleted));

// A deletion recorded without the words covers only the evidence it names.
const older = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
merge(older, writeUp('o1', MENU, 'run-1'));
remove(older, MENU);
older.deletedScannerFindings.forEach(entry => { delete entry.description; delete entry.criteria; });
merge(older, writeUp('o1', MENU, 'run-1'));
check('a deletion without words still covers its own evidence', older.findings.length === 0, words(older));
merge(older, writeUp('o2', SEARCH, 'run-2'));
check('a deletion without words lets a new write-up through', older.findings.length === 1, words(older));

console.log(failures ? `\nFAILED (${failures})` : '\nAll hand-written finding import rules passed');
process.exit(failures ? 1 : 0);
