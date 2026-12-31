/* why-test: data loss – a second app screen (#/payment) replaced the first
   (#/basket) because both were stored as one page, addresses that differ
   only in a case-sensitive query value were merged into one sample page,
   and an automatic scan that landed on a login page marked every page it
   was sent to as scanned. Pins page identity across the Scanner, the sample
   plan and the Workbench import, and the redirect rule in the drive. */
'use strict';

const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const WorkbenchPageIdentity = require(path.join(REPO, 'app', 'workbench-page-identity.js'));
global.WorkbenchPageIdentity = WorkbenchPageIdentity;
const ScannerSamplePlan = require(path.join(ROOT, 'shared', 'sample-plan.js'));
const WorkbenchEvidence = require(path.join(REPO, 'app', 'workbench-evidence.js'));
const AuditQuestionBank = require(path.join(REPO, 'app', 'question-bank.js'));
const { functionSource } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  ok   ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? ` (${detail})` : ''}`); }
}

const N = ScannerSamplePlan.normalisePageUrl;
const S = ScannerSamplePlan.stripFragment;

// ---- Matching form ----
check('two app screens are two pages', N('https://sample.invalid/home#/basket') !== N('https://sample.invalid/home#/payment'));
check('a hash-bang screen is its own page too', N('https://sample.invalid/#!/orders') !== N('https://sample.invalid/'));
check('the same app screen matches itself', N('https://sample.invalid/home#/basket') === N('https://sample.invalid/home/#/basket'));
check('an in-page anchor is still the same page', N('https://sample.invalid/library#main') === N('https://sample.invalid/library'));
check('a skip link target is still the same page', N('https://sample.invalid/#content') === N('https://sample.invalid/'));
check('query values keep their case', N('https://sample.invalid/item?id=Ab') !== N('https://sample.invalid/item?id=ab'));
check('paths still fold their case, as a case-blind server serves them', N('https://sample.invalid/Library') === N('https://sample.invalid/library'));
check('the scheme and host still fold their case', N('HTTPS://Sample.INVALID/library') === N('https://sample.invalid/library'));
check('a trailing slash still folds', N('https://sample.invalid/library/') === N('https://sample.invalid/library'));
check('the old loose form stays available for older records',
	typeof WorkbenchPageIdentity.loosePageUrl === 'function'
	&& WorkbenchPageIdentity.loosePageUrl('https://Sample.invalid/Library#/x') === 'https://sample.invalid/library');

// ---- Storage form ----
check('the stored key keeps an app screen', S('https://sample.invalid/home#/basket') === 'https://sample.invalid/home#/basket');
check('the stored key still drops an anchor', S('https://sample.invalid/library#main') === 'https://sample.invalid/library');

// ---- Sample plan ----
let plan = [];
plan = ScannerSamplePlan.addPageToPlan(plan, { url: 'https://sample.invalid/item?id=Ab' }).plan;
const second = ScannerSamplePlan.addPageToPlan(plan, { url: 'https://sample.invalid/item?id=ab' });
check('the plan takes both case-different addresses', second.added === true && second.plan.length === 2);
const screens = ScannerSamplePlan.addPageToPlan([{ url: 'https://sample.invalid/home#/basket', name: 'Basket' }], { url: 'https://sample.invalid/home#/payment' });
check('the plan takes a second app screen', screens.added === true && screens.plan[1].url === 'https://sample.invalid/home#/payment');

// ---- Workbench import ----
function scannerExport(urls) {
	return {
		format: 'accessibility-audit-scanner-export', version: 1, identityVersion: 1,
		runId: 'run-1', exportedAt: '2026-12-25T10:00:00.000Z', tool: 'Auditpad Scanner',
		run: { id: 'run-1', identitySource: 'persisted', startedAt: '2026-12-25T10:00:00.000Z' },
		scanner: { name: 'Auditpad Scanner', version: '0.9.0' }, engine: { name: 'axe-core', version: '4.12.1' },
		browser: { name: 'Chromium', version: '140' },
		samplePages: urls.map((url, i) => ({ id: `xp-${i}`, sourcePageId: `src-${i}`, sourcePageIdentity: 'persisted', name: `Page ${i}`, url })),
		findings: [], elementInventory: {}, manualChecks: [], reviewItems: [],
		coverage: urls.map((url, i) => ({ pageId: `xp-${i}`, url, title: `Page ${i}`, scannedAt: '2026-12-25T10:00:00.000Z', violationsFound: 0 })),
		checklistAnswers: [],
	};
}
let minted = 0;
function merge(draft, data) {
	return WorkbenchEvidence.mergeScannerImportIntoDraft(draft, data, {
		format: 'accessibility-audit-scanner-export', maxVersion: 2,
		bank: {
			checklistConfig: AuditQuestionBank.checklistConfig, elementTypes: AuditQuestionBank.elementTypes,
			criterionElements: AuditQuestionBank.criterionElements, authoringCapabilities: AuditQuestionBank.authoringCapabilities,
		},
		newId: () => `stub-${++minted}`, now: () => 5000, reportProse: require(path.join(REPO, 'app', 'report-prose.js')),
	});
}
const caseDraft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
merge(caseDraft, scannerExport(['https://sample.invalid/item?id=Ab', 'https://sample.invalid/item?id=ab']));
check('the Workbench keeps case-different addresses as two pages', caseDraft.samplePages.length === 2, JSON.stringify(caseDraft.samplePages.map(p => p.url)));
const routeDraft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
merge(routeDraft, scannerExport(['https://sample.invalid/home#/basket', 'https://sample.invalid/home#/payment']));
check('the Workbench keeps two app screens as two pages', routeDraft.samplePages.length === 2, JSON.stringify(routeDraft.samplePages.map(p => p.url)));
const savedDraft = { projectDetails: {}, samplePages: [{ id: 'wp-1', name: 'Library', url: 'https://sample.invalid/library/' }], findings: [], checklist: {} };
merge(savedDraft, scannerExport(['https://sample.invalid/library#main']));
check('a saved audit\'s page still takes a later scan of the same page', savedDraft.samplePages.length === 1, JSON.stringify(savedDraft.samplePages.map(p => p.url)));

// ---- Automatic scan that lands somewhere else ----
(async () => {
	const targets = [
		{ url: 'https://sample.invalid/account', name: 'Account' },
		{ url: 'http://sample.invalid/orders', name: 'Orders' },
	];
	const landed = { 'https://sample.invalid/account': 'https://sample.invalid/login?next=%2Faccount', 'http://sample.invalid/orders': 'https://www.sample.invalid/orders/' };
	let current = '';
	const scanned = [];
	const context = vm.createContext({
		ScannerSamplePlan,
		WorkbenchPageIdentity,
		getSession: async () => ({ samplePlan: [], pages: {} }),
		chrome: {
			storage: { local: { set: async () => {}, get: async () => ({}) } },
			tabs: {
				create: async ({ url }) => { current = landed[url] || url; return { id: 5 }; },
				update: async (id, { url }) => { current = landed[url] || url; },
				get: async () => ({ id: 5, windowId: 1, url: current }),
				remove: async () => {},
			},
		},
		setAutoDriveState: async () => {},
		autoDriveCancelled: async () => false,
		waitForTabLoad: async () => {},
		sleep: async () => {},
		tabUrlIsWorkable: async () => true,
		driveTabOpen: async () => true,
		scanTab: async tab => { scanned.push(tab.url); return { ok: true }; },
		scoreCandidatePage: async () => ({}),
		sitemapStorageTarget: async () => ({ store: { get: async () => ({}) }, key: 'k' }),
	});
	ScannerSamplePlan.pendingTargets = () => targets;
	vm.runInContext(functionSource('runAutoDrive', 'scanner-worker'), context, { filename: 'service-worker.js (runAutoDrive)' });
	const result = await context.runAutoDrive({});
	const byUrl = Object.fromEntries(result.results.map(r => [r.url, r]));
	check('a page that lands on another address is not counted as scanned', byUrl['https://sample.invalid/account'] && byUrl['https://sample.invalid/account'].ok === false, JSON.stringify(byUrl['https://sample.invalid/account']));
	check('and nothing is scanned in its name', !scanned.includes('https://sample.invalid/login?next=%2Faccount'), JSON.stringify(scanned));
	check('the reason names where it landed', byUrl['https://sample.invalid/account'] && /login/.test(byUrl['https://sample.invalid/account'].error || ''));
	check('a move to https, www or a trailing slash is still the same page', byUrl['http://sample.invalid/orders'] && byUrl['http://sample.invalid/orders'].ok === true && scanned.length === 1, JSON.stringify(byUrl['http://sample.invalid/orders']));

	console.log(failures ? `\nFAILED (${failures})` : '\nAll page identity rules passed');
	process.exit(failures ? 1 : 0);
})();
