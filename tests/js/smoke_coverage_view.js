/* Focused smoke — the criterion coverage view.
   The plain answer to "what has and has not been
   tested": deriveCoverage classifies every WCAG catalogue criterion
   under the active question set – checked and passing / failing / not
   applicable, not tested, partly answered, not yet answered, or not assessed when
   the set carries no question for it – plus the unmapped practice
   checks. The jsdom half proves the summary-section panel renders the
   derivation, shows a pack's not-assessed row, and stays subordinate to
   the workspace preference.
   Run: node tests/js/smoke_coverage_view.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FettleStatementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));

let failures = 0;
function check(condition, message) {
	if (condition) { console.log('  OK ' + message); }
	else { console.error('  FAIL ' + message); failures++; }
}

console.log('Criterion coverage derivation');

// ---- statuses over the standard bank ----

const audit = {
	checklist: {
		// 2.5.4 maps to q-p3-motion-actuation alone: fully answered, passing.
		'q-p3-motion-actuation': { answer: 'yes' },
		// 2.2.1 maps to q-p2-time-limits alone: answered N/A.
		'q-p2-time-limits': { answer: 'na' },
		// 3.3.3 maps to q-p2-error-suggestions alone: failing.
		'q-p2-error-suggestions': { answer: 'no' },
		// Both mobile platforms must be answered for orientation.
		'q-p3-orientation-ios': { answer: 'yes' },
		// q-p3-resize-200 alone decides 1.4.4. The magnification level a page
		// was tested at relates to it and decides nothing.
		'q-p3-resize-200': { answer: 'yes' },
		// q-p1-non-text-contrast alone decides 1.4.11. Visible focus decides
		// 2.4.7 and only relates to 1.4.11, so failing it leaves 1.4.11 as its
		// own check found it.
		'q-p1-non-text-contrast': { answer: 'yes' },
		'q-p2-focus-visible': { answer: 'no' },
		// An unmapped practice check failing (the advisory OS-magnifier check).
		'q-p3-os-magnifier': { answer: 'no' },
	},
	findings: [
		// An automated finding fails 1.4.3 with no manual answer at all.
		{ id: 1, section: 'p1-automated', wcag: '1.4.3', description: 'Contrast failure' },
	],
};
const coverage = FettleStatementData.deriveCoverage(audit);
const byCode = Object.fromEntries(coverage.criteria.map(row => [row.criterion, row]));
check(byCode['2.5.4'].status === 'passing', 'a fully answered criterion with no failures reads checked and passing');
check(byCode['2.2.1'].status === 'na', 'a criterion answered entirely N/A reads checked and not applicable');
check(byCode['3.3.3'].status === 'failing', 'a failing mapped answer reads checked and failing');
check(byCode['1.3.4'].status === 'partial' && byCode['1.3.4'].answered === 1 && byCode['1.3.4'].questionCount === 2,
	'a partly answered criterion reports its progress honestly');
check(byCode['1.4.4'].status === 'passing', 'an unanswered related check leaves a passed criterion passing');
check(byCode['1.4.11'].status === 'passing', 'a failing related check does not fail a criterion its own check passed');
check(byCode['2.4.7'].status === 'failing', 'the same check fails the criterion it decides');
check(byCode['1.4.3'].status === 'failing' && byCode['1.4.3'].findingCount === 1,
	'an automated finding fails its criterion without a manual answer');
check(byCode['2.4.1'].status === 'unanswered', 'an untouched criterion reads not yet answered');
check(coverage.counts['not-assessed'] === 0, 'the standard bank leaves no criterion unassessed');
check(coverage.practiceChecks.total > 0 && coverage.practiceChecks.failing === 1
	&& coverage.practiceChecks.failingChecks.some(entry => entry.questionId === 'q-p3-os-magnifier'),
	'a failing unmapped practice check surfaces in the practice list');

// "Could not test" counts as answered only with its reason, and a criterion
// whose checks were all either not tested or passing reads not tested; a
// combination not tested leaves a passing criterion passing.
const notTested = FettleStatementData.deriveCoverage({ checklist: {
	'q-p2-time-limits': { answer: 'untested', untestedReason: 'The session timer could not be triggered.' },
	'q-p3-motion-actuation': { answer: 'untested' },
	'q-p2-error-suggestions': { answer: 'yes', untestedCombinations: [{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA stopped responding.' }] },
} });
const notTestedByCode = Object.fromEntries(notTested.criteria.map(row => [row.criterion, row]));
check(notTestedByCode['2.2.1'].status === 'untested' && notTestedByCode['2.2.1'].untestedReasons[0] === 'The session timer could not be triggered.',
	'a criterion whose check could not be tested reads not tested, with the reason');
check(notTestedByCode['2.5.4'].status === 'partial' && notTestedByCode['2.5.4'].needsReasonChecks === 1 && notTestedByCode['2.5.4'].answered === 0,
	'a "Could not test" answer without its reason leaves the criterion partly answered');
check(notTestedByCode['3.3.3'].status === 'passing' && notTestedByCode['3.3.3'].combinationGaps === 1,
	'a combination not tested leaves the criterion passing and is counted');
check(notTested.counts.untested === 1, 'the counts carry a not-tested total');
check(FettleStatementData.COVERAGE_STATUSES.includes('untested'), 'not tested is one of the coverage statuses');

const statusSum = Object.values(coverage.counts).reduce((sum, value) => sum + value, 0);
check(statusSum === coverage.criteria.length, 'every catalogue criterion carries exactly one status');

// ---- the pack lens: removal re-surfaces as not assessed ----

const packed = WorkbenchQuestionPack.composeQuestionPacks([{
	schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-organisation', version: 1,
	operations: [
		{ op: 'remove', questionId: 'q-p3-motion-actuation' },
		{ op: 'add', section: 'p5-compliance', question: { id: 'qx-exampleorg-jargon', text: 'Jargon?', failOn: 'no', criteria: ['3.1.2'] } },
	],
}]).effective;
const packedCoverage = FettleStatementData.deriveCoverage({ checklist: {} }, packed);
const packedByCode = Object.fromEntries(packedCoverage.criteria.map(row => [row.criterion, row]));
check(packedByCode['2.5.4'].status === 'not-assessed' && packedCoverage.counts['not-assessed'] === 1,
	'removing a criterion\'s only question reads not assessed under this question set');
check(packedByCode['3.1.2'].questionIds.includes('qx-exampleorg-jargon'),
	'a pack-added mapped question counts toward its criterion\'s coverage');
const packedFinding = FettleStatementData.deriveCoverage({
	checklist: {},
	findings: [{ id: 1, section: 'p1-automated', wcag: '2.5.4', description: 'Motion trap' }],
}, packed);
check(packedFinding.criteria.find(row => row.criterion === '2.5.4').status === 'failing',
	'an automated finding still fails a criterion the pack left unassessed');

// ---- the rendered panel ----

console.log('Criterion coverage panel');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const modules = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'workbench-audit-schema.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));
const script = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const { JSDOM, VirtualConsole } = require('jsdom');

function boot(packDocuments, storedAudit, preset = 'full') {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => console.error('JSDOM ERROR:', error && error.stack || error));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.scrollIntoView = () => {};
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.clear();
	// The coverage view is a Full helper component, so the panel is only shown
	// under that preset.
	window.localStorage.setItem('a11yLinearWorkspacePreset', preset);
	if (storedAudit) window.localStorage.setItem('a11yAuditData', JSON.stringify(storedAudit));
	if (packDocuments) window.FettleQuestionPackDocuments = packDocuments;
	modules.forEach(source => window.eval(source));
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return dom;
}

const dom = boot([{
	schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-organisation', version: 1,
	operations: [{ op: 'remove', questionId: 'q-p3-motion-actuation' }],
}], {
	projectDetails: { browsers: [] },
	samplePages: [],
	checklist: { 'q-p2-error-suggestions': { answer: 'no' } },
	findings: [],
	elementLog: [],
});
const { document } = dom.window;
const panel = document.querySelector('.coverage-view-panel');
check(!!panel, 'the summary section carries the coverage panel');
const view = panel && panel.querySelector('.coverage-view');
const rows = view ? view.querySelectorAll('.status-row-item') : [];
check(rows.length > 50, 'the panel lists every catalogue criterion');
const COVERAGE_COPY = dom.window.WorkbenchCopy.coverage;
const notAssessedRow = Array.from(rows).find(row => /2\.5\.4/.test(row.textContent));
check(!!notAssessedRow && notAssessedRow.textContent.includes(COVERAGE_COPY.statuses['not-assessed'])
	&& notAssessedRow.classList.contains('is-warning'),
	'the pack-removed criterion renders as not assessed');
const failingRow = Array.from(rows).find(row => /3\.3\.3/.test(row.textContent));
check(!!failingRow && failingRow.classList.contains('is-fail'), 'the failing answer renders as checked and failing');
check(view.querySelector('.status-row-summary-line').textContent.includes(COVERAGE_COPY.summaryCounts({ 'not-assessed': 1 }).pop()),
	'the summary line counts the not-assessed criteria');
check(!!view.querySelector('.status-row-aside'), 'the practice checks block renders');
const container = document.getElementById('linear-mode-container');
check(container.dataset.linearShowCoverageView === 'true', 'the coverage view is on under the Full helper preset');
dom.window.close();

// Balanced leaves the panel in the markup and gated off, the way every other
// workspace component is hidden.
const balancedDom = boot(null, { projectDetails: { browsers: [] }, samplePages: [], checklist: {}, findings: [], elementLog: [] }, 'balanced');
const balancedContainer = balancedDom.window.document.getElementById('linear-mode-container');
check(balancedContainer.dataset.linearShowCoverageView === 'false', 'the coverage view is off under the Balanced preset');
check(!!balancedDom.window.document.querySelector('.coverage-view-panel'),
	'Balanced gates the panel presentationally rather than dropping it');
balancedDom.window.close();

console.log(failures ? `\nFAILED (${failures})` : '\nAll criterion coverage checks passed');
process.exit(failures ? 1 : 0);
