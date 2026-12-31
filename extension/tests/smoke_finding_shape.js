/* Focused smoke for the one finding shape and its one occurrence ledger.
   Every producer — axe results through normalise.js, helper outcomes and
   parked observations through helpers.js — completes its record through
   shared/finding.js, so each carries `occurrences`, the `elements` alias to
   the same array, `elementCount`, `identityVersion` and the tool name. The
   consumers read that ledger and mint occurrence ids through the same
   module: the source scan below fails on a second `occurrences`-or-
   `elements` fallback or a second `-o<n>` id derivation anywhere outside
   finding.js, and the export proof shows the exported occurrence id is the
   id the shared function mints for the source finding.
   Run: node extension/tests/smoke_finding_shape.js */
'use strict';

const fs = require('fs');
const path = require('path');

const EXTENSION = path.join(__dirname, '..');
const ScannerFinding = require(path.join(EXTENSION, 'shared', 'finding.js'));
const ScannerNormalise = require(path.join(EXTENSION, 'shared', 'normalise.js'));
const ScannerHelpers = require(path.join(EXTENSION, 'shared', 'helpers.js'));
const ScannerExport = require(path.join(EXTENSION, 'shared', 'export.js'));
const ScannerScanReconcile = require(path.join(EXTENSION, 'shared', 'scan-reconcile.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

// ---- One shape from every producer ----
function assertFindingShape(finding, label) {
	const problems = [];
	if (typeof finding.id !== 'string' || !finding.id) problems.push('id');
	if (finding.identityVersion !== ScannerFinding.IDENTITY_VERSION) problems.push('identityVersion');
	if (!Array.isArray(finding.occurrences)) problems.push('occurrences');
	if (finding.elements !== finding.occurrences) problems.push('elements is not the occurrence ledger');
	if (finding.elementCount !== finding.occurrences.length) problems.push('elementCount');
	if (finding.tool !== ScannerFinding.TOOL_NAME) problems.push('tool');
	if (!Array.isArray(finding.wcagCriteria)) problems.push('wcagCriteria');
	if (typeof finding.status !== 'string') problems.push('status');
	if (ScannerFinding.occurrencesOf(finding) !== finding.occurrences) problems.push('occurrencesOf');
	check(problems.length === 0, `${label} carries the shared finding shape${problems.length ? ` (missing: ${problems.join(', ')})` : ''}`);
}

console.log('Producers');
const axe = ScannerNormalise.normaliseAxeResults({
	url: 'https://example.test/',
	testEngine: { name: 'axe-core', version: '4.10.0' },
	violations: [{
		id: 'image-alt', impact: 'critical', help: 'Images must have alternate text', helpUrl: 'https://example.test/help',
		tags: ['wcag2a', 'wcag111'],
		nodes: [{ target: ['img.hero'], html: '<img class="hero">', failureSummary: 'Fix: add alt text' }],
	}],
	incomplete: [{
		id: 'color-contrast', impact: 'serious', help: 'Elements must have sufficient color contrast', helpUrl: 'https://example.test/help',
		tags: ['wcag2aa', 'wcag143'],
		nodes: [{ target: ['p.lead'], html: '<p class="lead">Text</p>', failureSummary: '' }],
	}],
}, { pageUrl: 'https://example.test/', pageTitle: 'Example', descriptions: {}, recommendations: {} });
assertFindingShape(axe.findings[0], 'an axe violation');
assertFindingShape(axe.needsReview[0], 'an axe needs-review item');
check(axe.findings[0].occurrences[0].id === ScannerFinding.occurrenceIdFor(axe.findings[0].id, null, 0),
	'an axe occurrence id is the shared derivation from its finding id');

const helperFinding = ScannerHelpers.buildHelperFinding({
	helperId: 'targetSize',
	presetId: 'small-targets',
	pageUrl: 'https://example.test/',
	pageTitle: 'Example',
	elements: [{ target: '#skip', html: '<a id="skip">Skip</a>', summary: 'Focus not visible' }],
});
assertFindingShape(helperFinding, 'a helper finding');
check(helperFinding.occurrences.length === 1 && helperFinding.occurrences[0].target === '#skip',
	'a helper finding keeps its logged elements as its occurrence ledger');

const observation = ScannerHelpers.buildObservationFinding({
	wcag: ['1.3.1'],
	description: 'The data table has no header cells.',
	pageUrl: 'https://example.test/',
	pageTitle: 'Example',
});
assertFindingShape(observation, 'a parked observation');

// A finding stored before `occurrences` existed reads through the alias.
const stored = { id: 'sf-old', elements: [{ target: 'h1' }] };
check(ScannerFinding.occurrencesOf(stored)[0].target === 'h1', 'a stored finding with only elements still yields its ledger');
check(ScannerFinding.occurrencesOf(null).length === 0 && ScannerFinding.occurrencesOf({}).length === 0, 'a missing ledger reads as empty');

// ---- One occurrence identity, from the panel to the export ----
console.log('Occurrence identity');
const idless = ScannerFinding.completeFinding({
	id: 'sf-v-image-alt-idless',
	ruleId: 'image-alt',
	status: 'violation',
	advisory: false,
	severity: null,
	description: 'Images have no text alternative.',
	descriptionCurated: true,
	recommendation: 'Add alt text.',
	recommendationKind: 'curated-recommendation',
	fixExample: null,
	fixExampleKind: null,
	checkGuidance: '',
	workbenchQuestions: [],
	axeHelp: '',
	helpUrl: '',
	wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
	pageUrl: 'https://example.test/',
	pageTitle: 'Example',
	screenshot: 'data:image/png;base64,AAAA',
	screenshotIncludesTags: false,
	capturedAt: '2026-01-01T00:00:00.000Z',
	browser: { name: 'Chrome', version: '125' },
	engine: { name: 'axe-core', version: '4.10.0' },
	resolution: null,
}, [{ target: 'img.one', html: '<img class="one">', summary: '' }, { target: 'img.two', html: '<img class="two">', summary: '' }]);
const secondId = ScannerFinding.occurrenceIdFor(idless.id, idless.occurrences[1], 1);
check(secondId === 'sf-v-image-alt-idless-o2', 'an id-less occurrence takes the shared derivation from its base id');
const resolved = ScannerFinding.occurrenceForAction(idless, secondId, -1);
check(resolved && resolved.index === 1 && resolved.id === secondId && resolved.occurrence === idless.occurrences[1],
	'the worker-side resolution finds the id-less occurrence by that same id');
check(ScannerFinding.occurrenceForAction(idless, 'sf-v-image-alt-idless-o9', 0) === null,
	'an id that resolves to nothing is a miss, never the first occurrence');
check(ScannerFinding.occurrenceForAction(idless, '', 0).index === 0, 'an index resolves when no id is given');
idless.screenshotOccurrenceId = secondId;
const representative = ScannerFinding.representativeOccurrenceFor(idless);
check(representative && representative.id === secondId, 'the representative occurrence is the recorded one while it resolves');

const session = {
	id: 'session-1',
	identityVersion: 1,
	scanRunId: 'run-1',
	browser: { name: 'Chrome', version: '125' },
	engineVersion: '4.10.0',
	scannerVersion: '1.0.0',
	samplePages: [{ id: 'page-1', name: 'Home', url: 'https://example.test/' }],
	pages: { 'https://example.test/': { id: 'page-1', sourcePageId: 'page-1', url: 'https://example.test/', title: 'Example', scannedAt: '2026-01-01T00:00:00.000Z' } },
	findings: [idless],
	needsReview: [],
	elementLog: [],
	settings: {},
};
const exported = ScannerExport.buildScannerExport(session);
const exportedFinding = exported.findings.find(finding => finding.sourceFindingIds.includes(idless.id));
check(!!exportedFinding, 'the id-less finding exports');
check(exportedFinding && exportedFinding.occurrences.map(occurrence => occurrence.id).join(',') === 'sf-v-image-alt-idless-o1,sf-v-image-alt-idless-o2',
	'the exported occurrence ids are the ids the panel renders and the worker resolves');
check(exportedFinding && exportedFinding.screenshotOccurrenceId === secondId,
	'the representative screenshot stays attributed to the same occurrence on export');
check(exportedFinding && exportedFinding.tool === ScannerFinding.TOOL_NAME && exported.tool === ScannerFinding.TOOL_NAME,
	'the export claims the one tool name');

// The state-dedupe path and the rescan matcher read the same ledger.
check(ScannerScanReconcile.IDENTITY_VERSION === undefined || ScannerScanReconcile.IDENTITY_VERSION === ScannerFinding.IDENTITY_VERSION,
	'the rescan matcher carries no second identity version');

// ---- Source scan: no second fallback, no second id derivation ----
console.log('Source scan');
const SCAN_DIRS = ['shared', 'background', 'sidepanel', 'content'];
const sources = SCAN_DIRS.flatMap(dir => fs.readdirSync(path.join(EXTENSION, dir))
	.filter(file => file.endsWith('.js'))
	.map(file => path.join(dir, file)))
	.filter(file => file !== path.join('shared', 'finding.js'));
const fallbackRe = /Array\.isArray\((?:[\w.]+\s*&&\s*)?[\w.]+\.elements\)|\.occurrences\s*\?[^:\n]*:\s*[^\n]*\.elements/;
const idFormRe = /-o\$\{/;
const toolNameRe = /TOOL_NAME = '[^']+'/;
const fallbackHits = [];
const idFormHits = [];
const toolNameHits = [];
sources.forEach(file => {
	const lines = fs.readFileSync(path.join(EXTENSION, file), 'utf8').split('\n');
	lines.forEach((line, index) => {
		// A contrast measure's `elements` is a different record, not the ledger.
		if (fallbackRe.test(line) && !/contrastMeasure\.elements/.test(line)) fallbackHits.push(`${file}:${index + 1}`);
		if (idFormRe.test(line)) idFormHits.push(`${file}:${index + 1}`);
		if (toolNameRe.test(line)) toolNameHits.push(`${file}:${index + 1}`);
	});
});
check(sources.length > 20, `the scan read the Scanner's modules (${sources.length} files)`);
check(fallbackHits.length === 0, `no module outside finding.js falls back from occurrences to elements${fallbackHits.length ? `: ${fallbackHits.join(', ')}` : ''}`);
check(idFormHits.length === 0, `no module outside finding.js derives an occurrence id${idFormHits.length ? `: ${idFormHits.join(', ')}` : ''}`);
check(toolNameHits.length === 0, `no module outside finding.js spells the tool name${toolNameHits.length ? `: ${toolNameHits.join(', ')}` : ''}`);

// The load-order contracts carry finding.js before its first dependant.
const worker = fs.readFileSync(path.join(EXTENSION, 'background', 'service-worker.js'), 'utf8');
const panelHtml = fs.readFileSync(path.join(EXTENSION, 'sidepanel', 'sidepanel.html'), 'utf8');
const practicePage = fs.readFileSync(path.join(EXTENSION, 'tutorial', 'practice-page.html'), 'utf8');
function precedes(source, first, second) {
	return source.indexOf(first) > -1 && source.indexOf(second) > -1 && orderedIn(source, first, second);
}
check(precedes(worker, "'/shared/finding.js'", "'/shared/helpers.js'") && precedes(worker, "'/shared/finding.js'", "'/shared/normalise.js'"),
	'the worker imports finding.js before helpers and normalise');
const contentBundle = worker.slice(worker.indexOf('const CONTENT_FILES = ['), worker.indexOf('const HELPER_FILES = ['));
const helperBundle = worker.slice(worker.indexOf('const HELPER_FILES = ['), worker.indexOf('];', worker.indexOf('const HELPER_FILES = [')));
check(precedes(contentBundle, "'shared/finding.js'", "'shared/state-scan.js'") && precedes(contentBundle, "'shared/finding.js'", "'shared/helpers.js'"),
	'the page bundle carries finding.js before state-scan and helpers');
check(precedes(helperBundle, "'shared/finding.js'", "'shared/helpers.js'"), 'the helper bundle carries finding.js before helpers');
check(precedes(panelHtml, 'shared/finding.js', 'shared/normalise.js') && precedes(panelHtml, 'shared/finding.js', 'shared/helpers.js'),
	'the panel loads finding.js before normalise and helpers');
check(precedes(practicePage, 'shared/finding.js', 'shared/state-scan.js'), 'the practice page loads finding.js before state-scan');

if (failures) {
	console.error(`\n${failures} finding-shape check(s) failed.`);
	process.exit(1);
}
console.log('\nAll finding-shape checks passed.');
process.exit(0);
