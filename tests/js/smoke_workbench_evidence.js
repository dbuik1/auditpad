/* Smoke test — workbench-evidence.js, the scanner evidence-identity cluster
   extracted from the script.js monolith. Drives the module directly
   in Node: tool-name and URL normalisation, criteria dedup, run/occurrence
   identity keys and signatures, evidence sanitisation, the merge rules and
   the screenshot compression pass an import runs before the merge.
   Also asserts the delegation seam: script.js aliases the module rather than
   keeping its own copies, and index.html loads the module between
   workbench-utils.js and script.js.
   Run: node tests/js/smoke_workbench_evidence.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const Evidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));
const { orderedIn } = require('./helpers/ordering.js');
const { functionSource } = require('./helpers/source-text.js');

// The identity keys join their parts with the unit separator so no page id,
// browser name or timestamp can collide with the joined form of another.
const SEP = String.fromCharCode(31);

let failures = 0;
function check(label, condition) {
	if (condition) { console.log(`PASS: ${label}`); }
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

// ---- tool-name normalisation ----

check('the pre-Auditpad Scanner name maps to the current display name',
	Evidence.normaliseScannerToolName('Accessibility Audit Scanner') === 'Auditpad Scanner');
check('the mapping applies after trimming', Evidence.normaliseScannerToolName('  Accessibility Audit Scanner  ') === 'Auditpad Scanner');
check('other tool names pass through trimmed', Evidence.normaliseScannerToolName('  axe  ') === 'axe');
check('a missing name becomes the empty string', Evidence.normaliseScannerToolName(null) === '');
check('the constants are exported for the import transaction',
	Evidence.SCANNER_TOOL_NAME === 'Auditpad Scanner' && Evidence.LEGACY_SCANNER_TOOL_NAME === 'Accessibility Audit Scanner');

// ---- import URL normalisation ----

check('fragments never distinguish sample pages',
	Evidence.normaliseImportUrl('https://example.test/page#section') === Evidence.normaliseImportUrl('https://example.test/page'));
check('trailing slashes and case do not distinguish pages',
	Evidence.normaliseImportUrl('https://Example.test/Page///') === 'https://example.test/page');
check('a missing URL becomes the empty string', Evidence.normaliseImportUrl(undefined) === '');

// ---- criteria normalisation ----

const criteria = Evidence.scannerImportCriteria([
	{ wcagText: '1.1.1 Non-text Content' },
	{ wcag: '1.1.1' },
	{ wcagText: '2.4.7 Focus Visible' },
]);
check('duplicate criteria collapse to one per WCAG number',
	criteria.length === 2 && criteria[0].wcag === '1.1.1' && criteria[1].wcag === '2.4.7');
check('the fallback criterion is used when the list is empty',
	Evidence.scannerImportCriteria([], { wcagText: '1.4.11 Non-text Contrast' }).map(c => c.wcag).join() === '1.4.11');
check('unmatched criterion text is kept as a custom criterion, not dropped',
	Evidence.scannerImportCriteria([{ wcagText: 'Organisation style rule' }], null)
		.map(c => c.wcag).join() === 'custom');
check('empty criterion input yields no criteria',
	Evidence.scannerImportCriteria([], null).length === 0
	&& Evidence.scannerImportCriteria([{ wcagText: '' }], null).length === 0);

// ---- identity version ----

check('a positive integer identity version is accepted from the envelope',
	Evidence.scannerImportIdentityVersion({ identityVersion: 1 }, {}) === 1);
check('the finding-level identity version outranks the envelope',
	Evidence.scannerImportIdentityVersion({ identityVersion: 1 }, { identityVersion: 2 }) === 2);
check('non-integer and missing versions read as the legacy 0',
	Evidence.scannerImportIdentityVersion({ identityVersion: 1.5 }, {}) === 0
	&& Evidence.scannerImportIdentityVersion({}, {}) === 0);

// ---- run provenance ----

const identityExport = {
	identityVersion: 1,
	runId: 'run-1',
	exportedAt: '2026-07-01T10:00:00Z',
	scanner: { name: 'Auditpad Scanner', version: '0.9.0' },
	browser: { name: 'Chromium', version: '120' },
	engine: { name: 'axe-core', version: '4.9' },
	tool: 'Auditpad Scanner',
};
const identityProvenance = Evidence.scannerImportRunProvenance(identityExport, { id: 'f1', ruleId: 'image-alt' }, ['p1']);
check('a persisted run id yields source provenance keyed by that id',
	identityProvenance.provenanceStatus === 'source' && identityProvenance.runKey === 'run-1' && identityProvenance.runId === 'run-1');
const legacyExport = {
	exportedAt: '2026-07-01T10:00:00Z',
	browser: { name: 'Chromium', version: '120' },
};
const legacyProvenance = Evidence.scannerImportRunProvenance(legacyExport, { id: 'f1' }, ['p1']);
check('a run without an id yields legacy-inferred provenance with a separator-joined key',
	legacyProvenance.provenanceStatus === 'legacy-inferred'
	&& legacyProvenance.runKey === ['legacy-run', '2026-07-01T10:00:00Z', 'Chromium', '120'].join(SEP));
check('provenance clones the browser record rather than referencing it',
	identityProvenance.browser !== identityExport.browser && identityProvenance.browser.name === 'Chromium');
const dirtySource = Evidence.scannerImportRunProvenance(
	{ identityVersion: 1, runId: 'run-1' },
	{ id: 'f1', sourceFindings: [{ note: 'kept', screenshot: 'data:text/html;base64,PGI+' }] },
	['p1']);
check('source findings pass through the evidence sanitiser',
	dirtySource.sourceFindings[0].note === 'kept' && dirtySource.sourceFindings[0].screenshot === '');

const sourcesOf = finding => Evidence.scannerImportRunProvenance(legacyExport, finding, ['p1']).sourceFindings;
check('an older export without source findings still says the auditor recorded the problem',
	sourcesOf({ id: 'f1', source: 'observation' })[0]?.source === 'observation'
	&& sourcesOf({ id: 'f1', source: 'observation', sourceFindings: [] })[0]?.source === 'observation'
	&& sourcesOf({ id: 'f1' }).length === 0);

// ---- legacy run key and run signature ----

check('the legacy run key is deterministic',
	Evidence.scannerLegacyRunKey(legacyExport) === Evidence.scannerLegacyRunKey(JSON.parse(JSON.stringify(legacyExport))));
check('a different browser produces a different legacy run key',
	Evidence.scannerLegacyRunKey(legacyExport) !== Evidence.scannerLegacyRunKey({ ...legacyExport, browser: { name: 'Firefox', version: '126' } }));
check('run identity signatures match for equal runs and differ on identity change',
	Evidence.scannerRunIdentitySignature({ runId: 'run-1', identityVersion: 1 }) === Evidence.scannerRunIdentitySignature({ identityVersion: 1, runId: 'run-1' })
	&& Evidence.scannerRunIdentitySignature({ runId: 'run-1' }) !== Evidence.scannerRunIdentitySignature({ runId: 'run-2' }));

// ---- evidence sanitisation ----

const sanitised = Evidence.sanitiseScannerSourceEvidence({
	nested: [{ image: 'data:image/png;base64,AAAA', screenshot: 'data:image/png;base64,BBB" onerror="x' }],
	dataUrl: 'https://example.test/x.png',
	label: 'plain text stays',
});
check('well-formed evidence images survive sanitisation',
	sanitised.nested[0].image === 'data:image/png;base64,AAAA');
check('an attribute-breakout payload in an image-named key is stripped',
	sanitised.nested[0].screenshot === '');
check('a non-data URL in an image-named key is stripped', sanitised.dataUrl === '');
check('non-image fields pass through untouched', sanitised.label === 'plain text stays');

// ---- occurrence construction ----

const occurrenceExport = {
	identityVersion: 1,
	runId: 'run-1',
	exportedAt: '2026-07-01T10:00:00Z',
	browser: { name: 'Chromium', version: '120' },
};
const identityOccurrences = Evidence.scannerImportOccurrences(
	occurrenceExport,
	{
		id: 'f1', ruleId: 'image-alt', description: 'An image has no text alternative.',
		pages: ['export-p1'],
		occurrences: [{ id: 'occ-1', pageId: 'export-p1', target: 'img.hero' }],
	},
	{ 'export-p1': 'wb-p1' },
	['wb-p1']);
check('an identity-bearing occurrence keys on version, run and occurrence id',
	identityOccurrences.length === 1
	&& identityOccurrences[0].occurrenceKey === ['1', 'run-1', 'occ-1'].join(SEP)
	&& identityOccurrences[0].workbenchPageId === 'wb-p1'
	&& identityOccurrences[0].ruleId === 'image-alt');
const legacyOccurrences = Evidence.scannerImportOccurrences(
	{ exportedAt: '2026-07-01T10:00:00Z', browser: { name: 'Chromium', version: '120' } },
	{ id: 'f1', pages: ['export-p1'] },
	{ 'export-p1': 'wb-p1' },
	['wb-p1']);
check('a legacy export still gets one occurrence per page with a legacy key',
	legacyOccurrences.length === 1
	&& legacyOccurrences[0].occurrenceKey.indexOf('legacy' + SEP) === 0
	&& legacyOccurrences[0].workbenchPageId === 'wb-p1');
check('the original source record is preserved losslessly on the occurrence',
	identityOccurrences[0].sourceRecord.target === 'img.hero');

// ---- occurrence signatures and merging ----

const baseOccurrence = identityOccurrences[0];
check('occurrence identity signatures ignore evidence-only fields',
	Evidence.scannerOccurrenceIdentitySignature({ ...baseOccurrence, findingDescription: 'changed' })
	=== Evidence.scannerOccurrenceIdentitySignature(baseOccurrence));

const finding = { sourceOccurrences: [] };
check('a new occurrence is appended to the finding',
	Evidence.mergeScannerSourceOccurrences(finding, [baseOccurrence]) === true
	&& finding.sourceOccurrences.length === 1);
check('re-importing the identical occurrence neither duplicates nor versions it',
	Evidence.mergeScannerSourceOccurrences(finding, [JSON.parse(JSON.stringify(baseOccurrence))]) === true
	&& finding.sourceOccurrences.length === 1
	&& !finding.sourceOccurrences[0].evidenceVersions);
const changedEvidence = { ...JSON.parse(JSON.stringify(baseOccurrence)), findingDescription: 'A sharper description.' };
check('changed evidence under the same identity is kept as an evidence version',
	Evidence.mergeScannerSourceOccurrences(finding, [changedEvidence]) === true
	&& finding.sourceOccurrences[0].evidenceVersions.length === 1);
const conflicting = { ...JSON.parse(JSON.stringify(baseOccurrence)), target: 'img.other' };
check('a conflicting identity under the same key refuses the merge',
	Evidence.mergeScannerSourceOccurrences(finding, [conflicting]) === false);

const provenanceTarget = {};
Evidence.mergeScannerRunProvenance(provenanceTarget, identityProvenance);
check('run provenance initialises with a runs ledger of one',
	provenanceTarget.scannerProvenance.runs.length === 1);
Evidence.mergeScannerRunProvenance(provenanceTarget, JSON.parse(JSON.stringify(identityProvenance)));
check('an identical run is not recorded twice', provenanceTarget.scannerProvenance.runs.length === 1);
Evidence.mergeScannerRunProvenance(provenanceTarget, legacyProvenance);
check('a different run joins the ledger', provenanceTarget.scannerProvenance.runs.length === 2);
const unlistedRun = { scannerProvenance: { sourceFindings: [{ id: 'o-1', source: 'observation' }] } };
Evidence.mergeScannerRunProvenance(unlistedRun, { browser: { name: 'Chrome' }, sourceFindings: [{ id: 's-1', source: 'scan' }] });
check('a finding stored without a run list keeps its own source when a run joins it',
	unlistedRun.scannerProvenance.runs.map(run => run.sourceFindings[0].source).join() === 'observation,scan');
const emptyList = { scannerProvenance: { browser: { name: 'Chrome' }, runs: [] } };
Evidence.mergeScannerRunProvenance(emptyList, { browser: { name: 'Chrome' } });
check('the same run joining an empty run list is recorded once', emptyList.scannerProvenance.runs.length === 1);
const chrome = { browser: { name: 'Chrome', version: '150' } };
const joined = (held, incoming) => {
	const finding = { scannerProvenance: JSON.parse(JSON.stringify(held)) };
	Evidence.mergeScannerRunProvenance(finding, incoming);
	return finding.scannerProvenance.runs;
};
check('a run arriving with its own empty run list is recorded once', joined(chrome, { ...chrome, runs: [] }).length === 1);
check('a run stored with an empty run list inside it is matched', joined({ runs: [{ ...chrome, runs: [] }] }, chrome).length === 1);
check('the same run with its fields in another order is recorded once',
	joined({ ...chrome, engine: { name: 'axe' } }, { engine: { name: 'axe' }, browser: { version: '150', name: 'Chrome' } }).length === 1);
check('an incoming run list joins as its runs, with no list inside a run', (() => {
	const runs = joined(chrome, { ...chrome, runs: [chrome, { browser: { name: 'Firefox' } }] });
	return runs.map(run => run.browser.name).join() === 'Chrome,Firefox' && runs.every(run => !('runs' in run));
})());
const browser = name => ({ browser: { name, version: '150' } });
const loaded = runs => {
	const audit = JSON.parse(JSON.stringify({ findings: [{ id: 1, scannerProvenance: { ...chrome, runs } }] }));
	Evidence.dedupeStoredScannerEvidence(audit);
	return audit.findings[0].scannerProvenance.runs;
};
const names = runs => runs.map(run => run.browser.name).join();
check('loading an audit keeps every scan nested inside a stored one, once each', (() => {
	const runs = loaded([
		{ ...chrome, runs: [browser('Chrome')] },
		{ ...chrome, runs: [browser('Edge'), { ...browser('Safari'), runs: [browser('Opera')] }] },
	]);
	return names(runs) === 'Chrome,Edge,Safari,Opera' && runs.every(run => !('runs' in run));
})());
check('joining keeps them as well', names(joined({ runs: [{ ...chrome, runs: [browser('Edge')] }] }, { ...chrome, runs: [browser('Safari')] })) === 'Chrome,Edge,Safari');
check('a stored scan with its own evidence keeps it beside the ones nested in it',
	JSON.stringify(loaded([{ ...chrome, sourceFindings: [{ id: 's-9' }], runs: [chrome] }])).includes('s-9'));
const tidied = finding => {
	const audit = { findings: [JSON.parse(JSON.stringify(finding))] };
	return [1, 2].map(() => JSON.stringify(Evidence.dedupeStoredScannerEvidence(audit).findings[0]));
};
const unlisted = image => ({
	...browser('Chrome'), runId: 'c', sourceFindings: [{ id: 's-1', image }], runs: [{ ...browser('Edge'), runId: 'e' }],
});
check('loading keeps a scan its own run list leaves out, screenshot included, and settles at once', (() => {
	const [first, second] = tidied({ id: 1, scannerProvenance: unlisted('data:image/png;base64,AAAA') });
	const { runs } = JSON.parse(first).scannerProvenance;
	return first === second && names(runs) === 'Chrome,Edge' && first.split('base64,AAAA').length === 2;
})());
check('merging findings keeps that scan as well', (() => {
	const runs = joined(browser('Firefox'), unlisted('data:image/png;base64,AAAA'));
	return names(runs) === 'Firefox,Chrome,Edge' && JSON.stringify(runs).includes('base64,AAAA');
})());
check('joining another scan keeps it too', names(joined(unlisted(''), browser('Firefox'))) === 'Chrome,Edge,Firefox');
check('a summary whose screenshot is already on the finding settles at once', (() => {
	const image = 'data:image/png;base64,BBBB';
	const run = { ...browser('Chrome'), runId: 'c', sourceFindings: [{ id: 's-1', image }] };
	const [first, second] = tidied({ id: 1, images: [image],
		scannerProvenance: { ...run, sourceFindings: [{ id: 's-1', image: '' }], runs: [run] } });
	return first === second && JSON.parse(first).scannerProvenance.runs.length === 1;
})());
check('a summary fills in the run with its id, and stays apart when differing runs share the id', (() => {
	const summary = { ...browser('Chrome'), runId: 'c', sourceFindings: [{ id: 's-1' }] };
	const bare = { runId: 'c', exportedAt: 't1' };
	const [one] = tidied({ id: 1, scannerProvenance: { ...summary, runs: [bare] } });
	const [two, settled] = tidied({ id: 1, scannerProvenance: { ...summary, runs: [bare, { ...bare, exportedAt: 't2', sourceFindingId: 's-2' }] } });
	const runs = JSON.parse(two).scannerProvenance.runs;
	return JSON.parse(one).scannerProvenance.runs.length === 1 && two === settled && runs.length === 3
		&& runs.every(run => !(run.sourceFindingId === 's-2' && (run.browser || run.sourceFindings)));
})());

// ---- duplicate-screenshot handling at intake, merge and load ----
// One stored copy per image: intake blanks the snapshot repeats, the merge
// rules recognise a re-export (new exportedAt, same evidence) as unchanged,
// and the load-time pass shrinks audits stored before these rules.

const SHOT = 'data:image/png;base64,SHOTAAAA';
const CROP = 'data:image/png;base64,CROPAAAA';
const NEWCROP = 'data:image/png;base64,NEWCROPA';
const OTHERSHOT = 'data:image/png;base64,OTHERAAA';

function richFindingImport() {
	return {
		id: 'f1', ruleId: 'image-alt', description: 'An image has no text alternative.',
		image: SHOT,
		pages: ['export-p1'],
		occurrences: [{ id: 'occ-1', pageId: 'export-p1', target: 'img.hero', capture: { image: CROP } }],
	};
}
const richOccurrences = Evidence.scannerImportOccurrences(
	occurrenceExport, richFindingImport(), { 'export-p1': 'wb-p1' }, ['wb-p1']);
check('an occurrence keeps its own capture image once, with the snapshot copy blanked',
	richOccurrences[0].capture.image === CROP
	&& richOccurrences[0].sourceRecord.capture.image === ''
	&& richOccurrences[0].sourceRecord.target === 'img.hero');
check('the representative screenshot is not re-stored on every occurrence',
	richOccurrences[0].sourceFinding.image === '');

// The stored shape is array-only; the dual shape stays a supported legacy
// input, so the known-set seeding has to survive both.
const arrayOnlyTarget = { images: [SHOT], sourceOccurrences: [] };
Evidence.mergeScannerSourceOccurrences(arrayOnlyTarget, Evidence.scannerImportOccurrences(
	occurrenceExport, richFindingImport(), { 'export-p1': 'wb-p1' }, ['wb-p1']));
check('an array-only finding still counts its screenshot as already stored',
	arrayOnlyTarget.sourceOccurrences[0].sourceFinding.image === ''
	&& arrayOnlyTarget.sourceOccurrences[0].capture.image === CROP);

const richTarget = { image: SHOT, images: [SHOT], sourceOccurrences: [] };
Evidence.mergeScannerSourceOccurrences(richTarget, richOccurrences);
const reExportOccurrences = Evidence.scannerImportOccurrences(
	Object.assign({}, occurrenceExport, { exportedAt: '2026-07-02T09:00:00Z' }),
	richFindingImport(), { 'export-p1': 'wb-p1' }, ['wb-p1']);
check('a re-export differing only in its export timestamp adds no evidence version',
	Evidence.mergeScannerSourceOccurrences(richTarget, reExportOccurrences) === true
	&& richTarget.sourceOccurrences.length === 1
	&& !richTarget.sourceOccurrences[0].evidenceVersions);
const changedCapture = Evidence.scannerImportOccurrences(
	Object.assign({}, occurrenceExport, { exportedAt: '2026-07-03T09:00:00Z' }),
	richFindingImport(), { 'export-p1': 'wb-p1' }, ['wb-p1']);
changedCapture[0].findingDescription = 'Updated wording.';
Evidence.mergeScannerSourceOccurrences(richTarget, changedCapture);
check('a genuine change is versioned with its already-stored images blanked',
	richTarget.sourceOccurrences[0].evidenceVersions.length === 1
	&& richTarget.sourceOccurrences[0].evidenceVersions[0].findingDescription === 'Updated wording.'
	&& richTarget.sourceOccurrences[0].evidenceVersions[0].capture.image === '');

const runWithEvidence = Evidence.scannerImportRunProvenance(
	identityExport,
	{ id: 'f1', ruleId: 'image-alt', sourceFindings: [{ id: 'sf-1', screenshot: SHOT }, { id: 'sf-2', screenshot: OTHERSHOT }] },
	['p1']);
const provFinding = { image: SHOT, images: [SHOT] };
Evidence.mergeScannerRunProvenance(provFinding, runWithEvidence);
check('the flattened provenance summary no longer repeats the per-run source evidence',
	!('sourceFindings' in provFinding.scannerProvenance)
	&& provFinding.scannerProvenance.runId === 'run-1'
	&& provFinding.scannerProvenance.runs[0].sourceFindings.length === 2);
check('a provenance screenshot already stored on the finding is blanked; unique evidence is kept',
	provFinding.scannerProvenance.runs[0].sourceFindings[0].screenshot === ''
	&& provFinding.scannerProvenance.runs[0].sourceFindings[1].screenshot === OTHERSHOT);
const reExportRun = Evidence.scannerImportRunProvenance(
	Object.assign({}, identityExport, { exportedAt: '2026-07-02T09:00:00Z' }),
	{ id: 'f1', ruleId: 'image-alt', sourceFindings: [{ id: 'sf-1', screenshot: SHOT }, { id: 'sf-2', screenshot: OTHERSHOT }] },
	['p1']);
Evidence.mergeScannerRunProvenance(provFinding, reExportRun);
check('a re-export of the same run is not recorded as a second run',
	provFinding.scannerProvenance.runs.length === 1);
const arrayOnlyProvFinding = { images: [SHOT] };
Evidence.mergeScannerRunProvenance(arrayOnlyProvFinding, Evidence.scannerImportRunProvenance(
	identityExport,
	{ id: 'f1', ruleId: 'image-alt', sourceFindings: [{ id: 'sf-1', screenshot: SHOT }, { id: 'sf-2', screenshot: OTHERSHOT }] },
	['p1']));
check('an array-only finding blanks the provenance copy of its screenshot and keeps unique evidence',
	arrayOnlyProvFinding.scannerProvenance.runs[0].sourceFindings[0].screenshot === ''
	&& arrayOnlyProvFinding.scannerProvenance.runs[0].sourceFindings[1].screenshot === OTHERSHOT);

const storedAudit = {
	findings: [{
		id: 1, image: SHOT, images: [SHOT],
		scannerProvenance: {
			identityVersion: 1, runId: 'run-1',
			sourceFindings: [{ id: 'sf-1', screenshot: SHOT }],
			runs: [
				{ runId: 'run-1', exportedAt: '2026-07-01T10:00:00Z', sourceFindings: [{ id: 'sf-1', screenshot: SHOT }] },
				{ runId: 'run-1', exportedAt: '2026-07-02T10:00:00Z', sourceFindings: [{ id: 'sf-1', screenshot: SHOT }] },
			],
		},
		sourceOccurrences: [{
			occurrenceKey: 'k1', target: 'img.hero',
			capture: { image: CROP },
			sourceRecord: { target: 'img.hero', capture: { image: CROP } },
			sourceFinding: { id: 'sf-1', image: SHOT },
			evidenceVersions: [
				{ occurrenceKey: 'k1', target: 'img.hero', capture: { image: CROP }, sourceRecord: { target: 'img.hero', capture: { image: CROP } }, sourceFinding: { id: 'sf-1', image: SHOT }, exportedAt: '2026-07-02T10:00:00Z' },
				{ occurrenceKey: 'k1', target: 'img.hero', capture: { image: NEWCROP }, sourceRecord: { target: 'img.hero', capture: { image: NEWCROP } }, sourceFinding: { id: 'sf-1', image: SHOT }, exportedAt: '2026-07-03T10:00:00Z' },
			],
		}],
	}],
};
Evidence.dedupeStoredScannerEvidence(storedAudit);
const dedupedFinding = storedAudit.findings[0];
check('the stored summary copy of run evidence is removed once the runs ledger holds it',
	!('sourceFindings' in dedupedFinding.scannerProvenance)
	&& dedupedFinding.scannerProvenance.runId === 'run-1');
check('stored runs differing only in export timestamp collapse, duplicate images blanked',
	dedupedFinding.scannerProvenance.runs.length === 1
	&& dedupedFinding.scannerProvenance.runs[0].sourceFindings[0].screenshot === '');
check('stored occurrence snapshot and per-occurrence finding copies are blanked, originals kept',
	dedupedFinding.images[0] === SHOT
	&& !('image' in dedupedFinding)
	&& dedupedFinding.sourceOccurrences[0].capture.image === CROP
	&& dedupedFinding.sourceOccurrences[0].sourceRecord.capture.image === ''
	&& dedupedFinding.sourceOccurrences[0].sourceFinding.image === '');
check('a stored version repeating the current evidence drops; unique evidence stays',
	dedupedFinding.sourceOccurrences[0].evidenceVersions.length === 1
	&& dedupedFinding.sourceOccurrences[0].evidenceVersions[0].capture.image === NEWCROP);
check('running the stored-audit dedupe again changes nothing',
	JSON.stringify(Evidence.dedupeStoredScannerEvidence(JSON.parse(JSON.stringify(storedAudit)))) === JSON.stringify(storedAudit));

// ---- the legacy scalar screenshot folds into the images array ----

check('a legacy scalar folds in first, ahead of the array it joins',
	JSON.stringify(Evidence.normaliseFindingImages({ image: SHOT, images: [OTHERSHOT] }))
		=== JSON.stringify({ images: [SHOT, OTHERSHOT] }));
check('a scalar already held in the array is not stored twice',
	JSON.stringify(Evidence.normaliseFindingImages({ image: SHOT, images: [SHOT] }))
		=== JSON.stringify({ images: [SHOT] }));
check('a finding with no screenshot keeps its shape, minus the empty scalar',
	JSON.stringify(Evidence.normaliseFindingImages({ id: 1, image: '' })) === JSON.stringify({ id: 1 })
	&& JSON.stringify(Evidence.normaliseFindingImages({ id: 1 })) === JSON.stringify({ id: 1 }));

const legacyAudit = {
	findings: [{
		id: 1, image: SHOT,
		sourceOccurrences: [{
			occurrenceKey: 'k1', capture: { image: CROP },
			sourceRecord: { capture: { image: CROP } },
			sourceFinding: { id: 'sf-1', image: SHOT },
		}],
	}],
};
Evidence.dedupeStoredScannerEvidence(legacyAudit);
const migrated = legacyAudit.findings[0];
check('a stored scalar-only finding migrates to the images array on the dedupe pass',
	migrated.images[0] === SHOT && migrated.images.length === 1 && !('image' in migrated));
check('the migrated finding still blanks the copies it holds the original of',
	migrated.sourceOccurrences[0].capture.image === CROP
	&& migrated.sourceOccurrences[0].sourceRecord.capture.image === ''
	&& migrated.sourceOccurrences[0].sourceFinding.image === '');
check('a second pass over a migrated audit changes nothing',
	JSON.stringify(Evidence.dedupeStoredScannerEvidence(JSON.parse(JSON.stringify(legacyAudit))))
		=== JSON.stringify(legacyAudit));

// ---- delegation seam ----

const scriptSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
check('script.js guards on the module before aliasing it',
	scriptSource.indexOf('workbench-evidence.js must be loaded') > -1
	&& orderedIn(scriptSource, 'workbench-evidence.js must be loaded', 'const normaliseImportUrl = WorkbenchEvidence'));
check('script.js keeps no copy of the extracted functions',
	['normaliseImportUrl', 'scannerImportOccurrences', 'mergeScannerSourceOccurrences', 'dedupeStoredScannerEvidence']
		.every(name => scriptSource.indexOf(`function ${name}`) === -1
			&& scriptSource.indexOf(`const ${name} = WorkbenchEvidence.${name}`) > -1));
check('index.html loads the module after workbench-utils.js and before script.js',
	orderedIn(indexSource, 'workbench-utils.js', 'workbench-evidence.js', 'script.js'));

// ---- the merge-import rules ----
// The whole rule body runs here with no jsdom: the envelope contract, the
// effective question bank, the id minter and the report-prose catalogue are
// injected, so the merge is provable as a pure function over a draft audit.
// tests/js/smoke_scanner_merge_import.js remains the end-to-end oracle.

const AuditQuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
const ReportProse = require(path.join(ROOT, 'app', 'report-prose.js'));

const MERGE_BANK = {
	checklistConfig: AuditQuestionBank.checklistConfig,
	elementTypes: AuditQuestionBank.elementTypes,
	criterionElements: AuditQuestionBank.criterionElements,
	authoringCapabilities: AuditQuestionBank.authoringCapabilities,
	contentKinds: AuditQuestionBank.contentKinds,
	contentContributors: AuditQuestionBank.contentContributors,
};

function emptyDraft() {
	return { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
}

let mintedIds = 0;
function mergeInto(draft, data, extra) {
	return Evidence.mergeScannerImportIntoDraft(draft, data, Object.assign({
		format: 'accessibility-audit-scanner-export',
		maxVersion: 2,
		bank: MERGE_BANK,
		newId: () => `stub-${++mintedIds}`,
		now: () => 5000,
		reportProse: ReportProse,
	}, extra || {}));
}

function scannerExport(extra) {
	return Object.assign({
		format: 'accessibility-audit-scanner-export',
		version: 2,
		tool: 'Auditpad Scanner',
		exportedAt: '2026-07-01T10:00:00Z',
	}, extra || {});
}

// 1. Envelope refusal — one code per refusal, no sentence in the module.
check('a file that is not a Scanner export is refused by code',
	mergeInto(emptyDraft(), { format: 'something-else' }).code === 'not-scanner-export');
check('a null payload is refused rather than throwing',
	mergeInto(emptyDraft(), null).code === 'not-scanner-export');
check('an envelope with no usable version number is refused by code',
	mergeInto(emptyDraft(), scannerExport({ version: 'two' })).code === 'invalid-version');
const tooNew = mergeInto(emptyDraft(), scannerExport({ version: 9 }));
check('a newer envelope version is refused, carrying the version for the sentence',
	tooNew.code === 'unsupported-version' && tooNew.detail.actualVersion === 9);
check('answers on a version-1 envelope are refused whole',
	mergeInto(emptyDraft(), scannerExport({ version: 1, checklistAnswers: [{ question: 'q-p1-alttext-exists', answer: 'no' }] })).code === 'answers-need-version-2');
check('a version-1 envelope with no answers still merges',
	mergeInto(emptyDraft(), scannerExport({ version: 1 })).ok === true);
let threw = false;
try { Evidence.mergeScannerImportIntoDraft(emptyDraft(), scannerExport({}), { format: 'accessibility-audit-scanner-export', maxVersion: 2, bank: MERGE_BANK }); }
catch (error) { threw = true; }
check('a caller that supplies no id minter is refused rather than given invented ids', threw);

// 2. Page mapping.
const pageDraft = emptyDraft();
pageDraft.samplePages = [
	{ id: 'wb-home', name: 'Home', url: 'https://example.test/home' },
	{ id: 'wb-search', name: 'Search', url: 'https://example.test/search' },
];
const pageResult = mergeInto(pageDraft, scannerExport({
	samplePages: [
		{ id: 'x1', url: 'https://other.test/anything', workbenchId: 'wb-home' },
		{ id: 'x2', url: 'https://Example.test/Search///#results' },
		{ id: 'x3', url: 'https://example.test/contact', name: 'Contact', states: ['Menu open', ' ', 'Menu open'] },
	],
}));
check('an explicit Workbench page id wins over the URL', pageResult.ok
	&& pageDraft.samplePages.length === 3 && pageDraft.samplePages[0].id === 'wb-home');
check('URL matching ignores case, trailing slashes and fragments',
	pageDraft.samplePages.filter(p => p.id === 'wb-search').length === 1);
check('an unmatched page is appended with the injected id minter',
	pageDraft.samplePages[2].id.startsWith('stub-') && pageDraft.samplePages[2].name === 'Contact');
check('state labels are deduplicated and blank labels dropped',
	JSON.stringify(pageDraft.samplePages[2].states) === '["Menu open"]');
check('the page count reports only genuinely new pages', pageResult.counts.newPages === 1);

const statesDraft = emptyDraft();
statesDraft.samplePages = [{ id: 'wb-home', name: 'Home', url: 'https://example.test/home', states: ['Dialog open'] }];
mergeInto(statesDraft, scannerExport({ samplePages: [{ id: 'x1', url: 'https://example.test/home', states: ['Menu open'] }] }));
check('incoming states union with the labels already on the page',
	JSON.stringify(statesDraft.samplePages[0].states) === '["Dialog open","Menu open"]');

// A hand-edited or hostile export: only strings become state text, control
// and bidirectional formatting characters are removed, the shared-instance
// list is capped, and a page id that names an object property maps nothing.
const hostileDraft = emptyDraft();
const hostileRefs = Array.from({ length: 6000 }, (_, i) => ({ ruleId: 'region', findingId: `sf-${i}`, occurrenceId: `sf-${i}-occ`, holder: 'page' }));
mergeInto(hostileDraft, scannerExport({
	samplePages: [{
		id: 'x1', url: 'https://example.test/home',
		states: [7, { label: 'Object state' }, 'Help\u0007 menu‮ open'],
		stateScans: [
			{ id: 7, label: 7 },
			{ id: 'dialog|search', label: 'Search\u0000 dialog\nopen', openWith: ['Search', 9], alsoOnPage: hostileRefs },
		],
	}],
	findings: [
		findingFixture({ id: 'h1', pages: ['__proto__'] }),
		findingFixture({ id: 'h2', pages: ['constructor'] }),
	],
}));
const hostilePage = hostileDraft.samplePages[0] || {};
const hostileScans = Array.isArray(hostilePage.stateScans) ? hostilePage.stateScans : [];
check('only string state labels are imported, with control and bidirectional characters removed',
	JSON.stringify(hostilePage.states) === '["Help menu open"]');
check('a state scan whose label is not a string is dropped',
	hostileScans.length === 1 && hostileScans[0].label === 'Search dialog open');
check('the ways to open a state keep only their string entries',
	hostileScans.length === 1 && JSON.stringify(hostileScans[0].openWith) === '["Search"]');
check('the shared-instance references on one state are capped at 5,000',
	hostileScans.length === 1 && hostileScans[0].alsoOnPage.length === 5000);
check('a page id naming an object property maps a finding to no page',
	hostileDraft.findings.every(finding => !Array.isArray(finding.pages) || finding.pages.every(id => typeof id === 'string' && id !== '__proto__' && id !== 'constructor')));

// 3. Finding append and malformed entries.
function findingFixture(extra) {
	return Object.assign({
		id: 'f1',
		description: 'The hero image has no text alternative.',
		wcagCriteria: [{ wcagText: '1.1.1 Non-text Content' }],
		pages: ['x1'],
	}, extra || {});
}
const findingDraft = emptyDraft();
const findingResult = mergeInto(findingDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [
		findingFixture({}),
		findingFixture({ id: 'f2', description: '' }),
		findingFixture({ id: 'f3', wcagCriteria: [] , wcag: '', wcagText: '' }),
	],
}));
check('a well-formed finding is appended in the finding-modal shape',
	findingDraft.findings.length === 1
	&& findingDraft.findings[0].section === 'p1-automated'
	&& findingDraft.findings[0].wcag === '1.1.1'
	&& findingDraft.findings[0].tool === 'Auditpad Scanner'
	&& Array.isArray(findingDraft.findings[0].images));
check('malformed findings are counted as skipped and never appended',
	findingResult.counts.skipped === 2 && findingResult.counts.imported === 1);
check('finding ids are seeded from the injected clock, not the real one',
	findingDraft.findings[0].id === 5000);
check('elements implied by the criterion are auto-logged for the finding pages',
	(findingDraft.elementInventory.images || []).length === 1);

// 4. Multi-browser aggregation.
function aggregationDraft() {
	const draft = emptyDraft();
	mergeInto(draft, scannerExport({
		samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
		findings: [findingFixture({})],
	}));
	return draft;
}
const sameAgain = aggregationDraft();
const secondRun = mergeInto(sameAgain, scannerExport({
	exportedAt: '2026-07-02T10:00:00Z',
	samplePages: [{ id: 'y1', url: 'https://example.test/search' }],
	findings: [findingFixture({ pages: ['y1'] })],
}));
check('the same tool, criteria and description extends the page scope instead of duplicating',
	sameAgain.findings.length === 1 && sameAgain.findings[0].pages.length === 2
	&& secondRun.counts.aggregated === 1 && secondRun.counts.imported === 0);

const stateSplit = aggregationDraft();
mergeInto(stateSplit, scannerExport({
	exportedAt: '2026-07-02T10:00:00Z',
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [findingFixture({ stateLabel: 'Menu open' })],
}));
check('a different page-state label never merges into the base finding',
	stateSplit.findings.length === 2 && stateSplit.findings[1].stateLabel === 'Menu open');

const toolSplit = aggregationDraft();
mergeInto(toolSplit, scannerExport({
	exportedAt: '2026-07-02T10:00:00Z',
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [findingFixture({ tool: 'axe' })],
}));
check('a different tool never merges into an existing finding', toolSplit.findings.length === 2);

function identityScannerExport(extra) {
	return scannerExport(Object.assign({
		identityVersion: 1,
		runId: 'run-1',
		run: { id: 'run-1', startedAt: '2026-07-01T09:00:00Z' },
		samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
		findings: [findingFixture({ ruleId: 'image-alt', occurrences: [{ id: 'o1', target: 'img.hero', sourcePageId: 'x1' }] })],
	}, extra || {}));
}
const identityDraft = emptyDraft();
mergeInto(identityDraft, identityScannerExport({}));
mergeInto(identityDraft, identityScannerExport({
	exportedAt: '2026-07-02T10:00:00Z',
	findings: [findingFixture({
		description: 'Rephrased by the tester.',
		ruleId: 'image-alt',
		occurrences: [{ id: 'o1', target: 'img.hero', sourcePageId: 'x1' }],
	})],
}));
check('under an identity version the match turns on the source rule id, not the description',
	identityDraft.findings.length === 1);

// 5. Identity conflict.
const conflictDraft = emptyDraft();
mergeInto(conflictDraft, identityScannerExport({}));
const conflict = mergeInto(conflictDraft, identityScannerExport({
	exportedAt: '2026-07-02T10:00:00Z',
	findings: [findingFixture({ ruleId: 'image-alt', occurrences: [{ id: 'o1', target: 'img.other', sourcePageId: 'x1' }] })],
}));
check('an occurrence whose identity signature changed is refused by code',
	conflict.ok === false && conflict.code === 'identity-conflict');
const runConflictDraft = emptyDraft();
mergeInto(runConflictDraft, identityScannerExport({}));
const runConflict = mergeInto(runConflictDraft, identityScannerExport({ run: { id: 'run-1', startedAt: '2026-07-05T09:00:00Z' } }));
check('a run ledger entry whose identity signature changed is refused by code',
	runConflict.ok === false && runConflict.code === 'identity-conflict');

// 5a. Evidence that changes state between two exports of one run.
const MENU = { id: 'menu|account|#menu', label: 'Account menu open' };
const DIALOG = { id: 'dialog|basket|#basket', label: 'Basket dialog open' };
// Each entry is [finding id, state, occurrences as [id, target, page, source finding id]].
function stateExport(entries, extra) {
	return identityScannerExport(Object.assign({
		samplePages: [{ id: 'x1', url: 'https://example.test/home' }, { id: 'x2', url: 'https://example.test/search' }],
		findings: entries.map(([id, state, occurrences]) => findingFixture({
			id,
			ruleId: 'button-name',
			stateLabel: state.label,
			stateId: state.id,
			pages: Array.from(new Set(occurrences.map(occurrence => occurrence[2]))),
			occurrences: occurrences.map(([occurrenceId, target, sourcePageId, sourceFindingId]) => ({
				id: occurrenceId, target, sourcePageId, sourceFindingId: sourceFindingId || `source-${sourcePageId}`, stateId: state.id,
			})),
		})),
	}, extra || {}));
}
const heldBy = (draft, label) => draft.findings.filter(finding => finding.scannerStateLabel === label);
const occurrenceIds = finding => finding.sourceOccurrences.map(occurrence => occurrence.sourceOccurrenceId).sort().join();
const pageUrls = (draft, finding) => finding.pages.map(id => draft.samplePages.find(page => page.id === id).url).sort().join();

const movedDraft = emptyDraft();
mergeInto(movedDraft, stateExport([['f1', MENU, [['o1', '#close', 'x1']]]]));
const moved = mergeInto(movedDraft, stateExport([['f1', DIALOG, [['o1', '#close', 'x1']]]], { exportedAt: '2026-07-02T10:00:00Z' }));
check('evidence handed to another state in the Scanner re-imports without a conflict', moved.ok === true);
check('the handed-over evidence sits once, under its new state',
	movedDraft.findings.length === 1 && heldBy(movedDraft, DIALOG.label).length === 1
	&& movedDraft.findings[0].sourceOccurrences.length === 1
	&& movedDraft.findings[0].sourceOccurrences[0].stateId === DIALOG.id);

const splitDraft = emptyDraft();
mergeInto(splitDraft, stateExport([['f1', MENU, [['o1', '#close', 'x1'], ['o2', '#save', 'x1']]]]));
const splitExport = exportedAt => stateExport([
	['f1', DIALOG, [['o1', '#close', 'x1']]],
	['f1-s2', { id: 'tabs|plans|#plans', label: 'Plans tab' }, [['o2', '#save', 'x1', 'source-x1-s2']]],
], { exportedAt });
const split = mergeInto(splitDraft, splitExport('2026-07-02T10:00:00Z'));
check('a finding the Scanner split between two states re-imports without a conflict', split.ok === true);
check('each part of a split finding sits once under its own state',
	splitDraft.findings.length === 2
	&& heldBy(splitDraft, DIALOG.label).map(occurrenceIds).join('|') === 'o1'
	&& heldBy(splitDraft, 'Plans tab').map(occurrenceIds).join('|') === 'o2');
check('the split export imports again without a conflict or a new finding',
	mergeInto(splitDraft, splitExport('2026-07-03T10:00:00Z')).ok === true && splitDraft.findings.length === 2);

const movedConflictDraft = emptyDraft();
mergeInto(movedConflictDraft, stateExport([['f1', MENU, [['o1', '#close', 'x1']]]]));
check('a different element under the same occurrence id still conflicts when the state changed too',
	mergeInto(movedConflictDraft, stateExport([['f1', DIALOG, [['o1', '#other', 'x1']]]])).code === 'identity-conflict');

// The Scanner groups one state's findings from several pages into one, and
// renames a state on one page at a time.
const pagesDraft = emptyDraft();
mergeInto(pagesDraft, stateExport([['f1', MENU, [['o1', '#close', 'x1'], ['o2', '#close', 'x2']]]]));
pagesDraft.findings[0].description = 'Wording the auditor wrote.';
pagesDraft.findings[0].severity = 'high';
pagesDraft.findings[0].sourceOccurrences.find(occurrence => occurrence.sourceOccurrenceId === 'o1').evidenceVersions = [{ html: '<button>' }];
const renamedMenu = { id: MENU.id, label: 'Profile menu open' };
const onePage = mergeInto(pagesDraft, stateExport([
	['f1', renamedMenu, [['o1', '#close', 'x1']]],
	['f2', MENU, [['o2', '#close', 'x2']]],
], { exportedAt: '2026-07-02T10:00:00Z' }));
const keptHalf = heldBy(pagesDraft, MENU.label)[0];
const renamedHalf = heldBy(pagesDraft, renamedMenu.label)[0];
check('renaming a state on one page leaves the other page under the old label',
	onePage.ok === true && pagesDraft.findings.length === 2
	&& !!keptHalf && occurrenceIds(keptHalf) === 'o2' && pageUrls(pagesDraft, keptHalf) === 'https://example.test/search'
	&& !!renamedHalf && occurrenceIds(renamedHalf) === 'o1' && pageUrls(pagesDraft, renamedHalf) === 'https://example.test/home');
check('the part that moves to the new label keeps what the auditor wrote and takes its own id',
	!!renamedHalf && !!keptHalf && renamedHalf.description === 'Wording the auditor wrote.'
	&& renamedHalf.severity === 'high' && renamedHalf.id !== keptHalf.id);

check('the part that moves keeps the earlier evidence stored for it',
	!!renamedHalf && renamedHalf.sourceOccurrences[0].evidenceVersions.some(version => version.html === '<button>'));

// A rename also carries evidence a rescan no longer finds on that page.
const goneDraft = emptyDraft();
mergeInto(goneDraft, stateExport([['f1', MENU, [['o1', '#close', 'x1'], ['o2', '#save', 'x1']]]]));
mergeInto(goneDraft, stateExport([['f1', renamedMenu, [['o1', '#close', 'x1']]]], { exportedAt: '2026-07-02T10:00:00Z' }));
check('evidence a rescan no longer finds follows its state to the new label',
	goneDraft.findings.length === 1 && heldBy(goneDraft, renamedMenu.label).map(occurrenceIds).join() === 'o1,o2'
	&& goneDraft.findings[0].sourceOccurrences.every(occurrence => occurrence.stateLabel === renamedMenu.label));

// An older Scanner sent no state id, so nothing says the state was renamed.
const olderDraft = emptyDraft();
mergeInto(olderDraft, stateExport([['f1', { id: '', label: MENU.label }, [['o1', '#close', 'x1'], ['o2', '#save', 'x1']]]]));
mergeInto(olderDraft, stateExport([['f1', DIALOG, [['o1', '#close', 'x1']]]], { exportedAt: '2026-07-02T10:00:00Z' }));
check('without a state id, evidence a rescan no longer finds stays under the state it was found in',
	heldBy(olderDraft, MENU.label).map(occurrenceIds).join('|') === 'o2'
	&& heldBy(olderDraft, DIALOG.label).map(occurrenceIds).join('|') === 'o1');

// One export finding can land on two audit findings; its screenshot belongs
// to one of them, however often the export is imported.
const picturedDraft = emptyDraft();
const withImages = (entries, images, extra) => {
	const payload = stateExport(entries, extra);
	payload.findings.forEach((finding, i) => Object.assign(finding, { image: images[i] }));
	return payload;
};
const [IMAGE_A, IMAGE_B] = ['QQ==', 'Qg=='].map(data => `data:image/png;base64,${data}`);
mergeInto(picturedDraft, withImages([['f1', MENU, [['o1', '#close', 'x1']]], ['f2', DIALOG, [['o3', '#pay', 'x1']]]], [IMAGE_A, IMAGE_B]));
const joinedExport = exportedAt => withImages([['f2', DIALOG, [['o1', '#close', 'x1'], ['o3', '#pay', 'x1']]]], [IMAGE_B], { exportedAt });
mergeInto(picturedDraft, joinedExport('2026-07-02T10:00:00Z'));
mergeInto(picturedDraft, joinedExport('2026-07-03T10:00:00Z'));
check('importing an export again never adds its screenshot to a second finding',
	picturedDraft.findings.map(finding => finding.images.join('+')).join('|') === `${IMAGE_A}|${IMAGE_B}`);

// Two runs recorded the same state under two labels; the first run is then
// renamed to the second one's label.
const runsDraft = emptyDraft();
const laterRun = { runId: 'run-2', run: { id: 'run-2', startedAt: '2026-07-03T09:00:00Z' } };
const scansOf = label => ({ samplePages: [{ id: 'x1', url: 'https://example.test/home', states: [label], stateScans: [{ id: MENU.id, label }] }] });
mergeInto(runsDraft, stateExport([['f1', MENU, [['o1', '#close', 'x1']]]], scansOf(MENU.label)));
mergeInto(runsDraft, stateExport([['f1', renamedMenu, [['o1', '#close', 'x1']]]], Object.assign(scansOf(renamedMenu.label), laterRun)));
const bothRuns = mergeInto(runsDraft, stateExport([['f1', renamedMenu, [['o1', '#close', 'x1']]]],
	Object.assign(scansOf(renamedMenu.label), { exportedAt: '2026-07-04T10:00:00Z' })));
check('renaming one run to a label another run already used leaves no finding under the old label',
	bothRuns.ok === true && heldBy(runsDraft, MENU.label).length === 0);
check('each occurrence is held once across the audit after that rename', (() => {
	const keys = runsDraft.findings.flatMap(finding => finding.sourceOccurrences.map(occurrence => occurrence.occurrenceKey));
	return keys.length === 2 && new Set(keys).size === 2;
})());
check('the page keeps one scan record and one label for the state both runs share',
	runsDraft.samplePages[0].stateScans.length === 1 && runsDraft.samplePages[0].stateScans[0].runKeys.length === 2
	&& runsDraft.samplePages[0].states.join() === renamedMenu.label);

const pointerStateDraft = emptyDraft();
const pointerStates = label => stateExport([], {
	manualChecks: [{ ruleId: 'color-contrast', description: 'Check the menu text.', pages: ['x1'], pageStates: [{ pageId: 'x1', stateId: MENU.id, stateLabel: label }] }],
});
mergeInto(pointerStateDraft, pointerStates(MENU.label));
mergeInto(pointerStateDraft, pointerStates(renamedMenu.label));
check('a manual check follows a renamed state instead of listing it twice',
	pointerStateDraft.scannerPointers[0].pageStates.map(entry => entry.stateLabel).join() === renamedMenu.label);

// 6. Element inventory, filtered by the injected bank.
const inventoryDraft = emptyDraft();
const inventoryResult = mergeInto(inventoryDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	elementInventory: { images: ['x1'], 'not-a-type': ['x1'], icons: ['ghost'] },
}));
check('only element types the bank knows are logged',
	Object.keys(inventoryDraft.elementInventory).join() === 'images'
	&& inventoryDraft.elementInventory.images.length === 1
	&& inventoryDraft.elementInventory.images[0] === inventoryDraft.samplePages[0].id);
check('an unmapped page contributes no inventory entry', !inventoryDraft.elementInventory.icons);
check('the pages-with-elements count follows the mapped pages', inventoryResult.counts.pagesWithElements === 1);

// 7. Review items — a Workbench resolution is never regressed.
const reviewDraft = emptyDraft();
mergeInto(reviewDraft, scannerExport({ reviewItems: [{ id: 'r1', description: 'Check the carousel controls.', disposition: 'unresolved' }] }));
reviewDraft.scannerReviewItems[0].disposition = 'no-issue';
mergeInto(reviewDraft, scannerExport({ reviewItems: [{ id: 'r1', description: 'Check the carousel controls.', disposition: 'unresolved' }] }));
check('an incoming unresolved never regresses a resolution recorded here',
	reviewDraft.scannerReviewItems.length === 1 && reviewDraft.scannerReviewItems[0].disposition === 'no-issue');
mergeInto(reviewDraft, scannerExport({ reviewItems: [{ id: 'r1', description: 'Check the carousel controls.', disposition: 'finding' }] }));
check('a Scanner-side resolution still arrives', reviewDraft.scannerReviewItems[0].disposition === 'finding');
check('review-item questions are filtered against the injected bank',
	JSON.stringify(reviewDraft.scannerReviewItems[0].questions) === '[]');

// 8. Manual-check pointers.
const pointerDraft = emptyDraft();
const pointerExport = scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	manualChecks: [
		{ ruleId: 'colour-contrast', description: 'Check the contrast of the hero text.', pages: ['x1'], questions: ['q-p1-alttext-exists', 'not-a-question'] },
		{ description: '' },
	],
});
const firstPointers = mergeInto(pointerDraft, pointerExport);
check('a manual-check pointer is stored with the injected id and the mapped page',
	pointerDraft.scannerPointers.length === 1 && firstPointers.counts.pointers === 1
	&& JSON.stringify(pointerDraft.scannerPointers[0].questions) === '["q-p1-alttext-exists"]');
const secondPointers = mergeInto(pointerDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }, { id: 'x2', url: 'https://example.test/search' }],
	manualChecks: [{ ruleId: 'colour-contrast', description: 'Check the contrast of the hero text.', pages: ['x1', 'x2'] }],
}));
check('a repeat pointer unions its pages rather than duplicating',
	pointerDraft.scannerPointers.length === 1 && pointerDraft.scannerPointers[0].pages.length === 2
	&& secondPointers.counts.pointers === 0);

// 9. Checklist answers.
const answerDraft = emptyDraft();
answerDraft.checklist = { 'q-p1-alttext-exists': { answer: 'yes', note: '' } };
const answerResult = mergeInto(answerDraft, scannerExport({
	checklistAnswers: [
		{ question: 'q-p1-alttext-exists', answer: 'no', note: 'Incoming note' },
		{ question: 'q-p1-links-meaningful', answer: 'yes', note: 'A meaningful note' },
		{ question: 'q-p1-images-of-text', answer: 'na' },
		{ question: 'not-a-question', answer: 'yes' },
		{ question: 'p1-automated-findings', answer: 'yes' },
	],
}));
check('an existing answer always wins and is counted as skipped',
	answerDraft.checklist['q-p1-alttext-exists'].answer === 'yes'
	&& !answerDraft.checklist['q-p1-alttext-exists'].note
	&& answerResult.counts.answersSkipped === 1);
check('a blank question takes the incoming answer', answerDraft.checklist['q-p1-links-meaningful'].answer === 'yes'
	&& answerResult.counts.answersImported === 1);
check('an unknown question and a typed question are counted as invalid',
	answerResult.counts.answersInvalid === 3 && !answerDraft.checklist['not-a-question']);
check('na is refused where the bank forbids it', !answerDraft.checklist['q-p1-images-of-text']);

const fillDraft = emptyDraft();
fillDraft.checklist = { 'q-p1-alttext-exists': { answer: 'yes' } };
mergeInto(fillDraft, scannerExport({
	checklistAnswers: [{ question: 'q-p1-alttext-exists', answer: 'yes', note: 'Filled from the Scanner', authoring: true }],
}));
check('an equal answer fills the blank fields it carries',
	fillDraft.checklist['q-p1-alttext-exists'].note === 'Filled from the Scanner');
check('authoring wording arrives as imported prose over a generated upstream',
	fillDraft.checklist['q-p1-alttext-exists'].reportText === 'Filled from the Scanner'
	&& fillDraft.checklist['q-p1-alttext-exists'].reportTextProvenance.source === 'imported'
	&& fillDraft.checklist['q-p1-alttext-exists'].reportTextProvenance.upstreamSource === 'generated');

const imageDraft = emptyDraft();
const GOOD_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
mergeInto(imageDraft, scannerExport({
	checklistAnswers: [
		{ question: 'q-p1-alttext-exists', answer: 'no', image: GOOD_IMAGE },
		{ question: 'q-p1-links-meaningful', answer: 'no', image: 'data:image/png;base64,AAA" onerror="alert(1)' },
	],
}));
check('an answer screenshot is stored only through safeImageSrc',
	imageDraft.checklist['q-p1-alttext-exists'].image === GOOD_IMAGE
	&& !imageDraft.checklist['q-p1-links-meaningful'].image);
const oversizeDraft = emptyDraft();
mergeInto(oversizeDraft, scannerExport({
	checklistAnswers: [{ question: 'q-p1-alttext-exists', answer: 'no', image: `data:image/png;base64,${'A'.repeat(13 * 1024 * 1024)}` }],
}));
check('an oversized answer screenshot is dropped rather than stored',
	!oversizeDraft.checklist['q-p1-alttext-exists'].image);

// A page-view sentence travels with the screenshot it describes and is
// cleaned like any imported text.
const VIEW_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const viewDraft = emptyDraft();
mergeInto(viewDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [
		findingFixture({ image: VIEW_IMAGE, imageView: '  Page shown\n in   greyscale ' }),
		findingFixture({ id: 'f5', description: 'Second issue.', image: VIEW_IMAGE, screenshotView: 'Page shown blurred' }),
		findingFixture({ id: 'f6', description: 'Third issue.', imageView: 'Page shown in greyscale' }),
		findingFixture({ id: 'f7', description: 'Fourth issue.', image: VIEW_IMAGE, imageView: 42 }),
		findingFixture({ id: 'f8', description: 'Fifth issue.', image: VIEW_IMAGE, imageView: 'x'.repeat(300) }),
	],
	reviewItems: [{ id: 'r1', description: 'Check the carousel.', context: { image: VIEW_IMAGE, imageView: 'Page shown in greyscale' } },
		{ id: 'r2', description: 'Check the menu.', context: { imageView: 'Page shown in greyscale' } }],
	checklistAnswers: [
		{ question: 'q-p1-alttext-exists', answer: 'no', image: VIEW_IMAGE, imageView: 'Page shown in greyscale' },
		{ question: 'q-p1-links-meaningful', answer: 'no', imageView: 'Page shown in greyscale' },
	],
}));
const viewFindings = viewDraft.findings;
check('an imported finding keeps its view sentence trimmed and on one line, from imageView or screenshotView',
	viewFindings[0].screenshotView === 'Page shown in greyscale' && viewFindings[1].screenshotView === 'Page shown blurred');
check('a finding with no stored screenshot or a non-string sentence keeps no label',
	!('screenshotView' in viewFindings[2]) && !('screenshotView' in viewFindings[3]));
check('an imported sentence is capped at 120 characters', viewFindings[4].screenshotView.length === 120);
{
	const moved = emptyDraft();
	mergeInto(moved, scannerExport({
		samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
		findings: [
			findingFixture({ image: VIEW_IMAGE, stateLabel: 'Help', screenshotStateLabel: 'Edit details' }),
			findingFixture({ id: 'f5', description: 'Second issue.', image: VIEW_IMAGE, imageView: 'Page shown blurred', screenshotStateLabel: 'Edit details' }),
		],
		reviewItems: [{ id: 'r1', description: 'Check the carousel.', context: { image: VIEW_IMAGE, imageStateLabel: 'Edit details' } }],
	}));
	check('a picture taken in another page state says which, after any page view',
		moved.findings[0].stateLabel === 'Help' && moved.findings[0].screenshotView === 'Screenshot taken in Edit details'
		&& moved.findings[1].screenshotView === 'Page shown blurred. Screenshot taken in Edit details'
		&& moved.scannerReviewItems[0].imageView === 'Screenshot taken in Edit details');

	// The same picture imported again after its finding moved, and a state
	// name as long as the importer takes.
	const again = emptyDraft();
	const longName = `Order ${'summary '.repeat(24)}`.trim();
	const arriving = fields => scannerExport({
		runId: 'run-1',
		samplePages: [{ id: 'x1', sourcePageId: 'source-x1', url: 'https://example.test/home' }],
		findings: [findingFixture({
			ruleId: 'image-alt', identityVersion: 1, image: VIEW_IMAGE, imageView: 'Page shown blurred', screenshotOccurrenceId: 'o1',
			sourceFindingIds: ['f1'], sourcePageIds: ['source-x1'],
			sourceFindings: [{ id: 'f1', identityVersion: 1, identitySource: 'persisted', pageId: 'x1', sourcePageId: 'source-x1', ruleId: 'image-alt', ...fields }],
			occurrences: [{ id: 'o1', identityVersion: 1, identitySource: 'persisted', sourceFindingId: 'f1', sourcePageId: 'source-x1', pageId: 'x1', target: '#preview', stateLabel: fields.stateLabel }],
			...fields,
		})],
	});
	mergeInto(again, arriving({ stateLabel: longName }));
	mergeInto(again, arriving({ stateLabel: 'Help', screenshotStateLabel: longName }));
	const held = again.findings.filter(finding => (finding.images || []).includes(VIEW_IMAGE));
	check('a picture imported again after its finding moved gains the whole name of the state it shows',
		held.length === 1 && held[0].screenshotView === `Page shown blurred. Screenshot taken in ${longName}`, JSON.stringify(again.findings.map(({ stateLabel, screenshotView }) => ({ stateLabel, screenshotView }))));

	// Two pages with one failure each, the first in a state that is then
	// removed in the Scanner, so both failures share a state name and the
	// export shows the second page's picture for them.
	const OTHER_IMAGE = 'data:image/png;base64,QUJDRA==';
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	const source = (page, image, stateLabel, extra) => ({
		id: `f-${page}`, identityVersion: 1, identitySource: 'persisted', pageId: page, sourcePageId: `source-${page}`,
		ruleId: 'image-alt', screenshot: image, stateLabel, stateId: `state-${stateLabel}`, ...(extra || {}),
	});
	const exported = (exportedAt, groups, more) => scannerExport({
		runId: 'run-2', identityVersion: 1, exportedAt,
		samplePages: ['x1', 'x2'].map(id => ({
			id, sourcePageId: `source-${id}`, url: `https://example.test/${id}`,
			states: groups.flat().filter(item => item.pageId === id).map(item => item.stateLabel),
			stateScans: groups.flat().filter(item => item.pageId === id).map(item => ({ id: item.stateId, label: item.stateLabel, kind: 'manual' })),
		})),
		findings: groups.map(sources => findingFixture({
			id: sources[0].id, ruleId: 'image-alt', identityVersion: 1, image: sources[0].screenshot, screenshotOccurrenceId: `o-${sources[0].pageId}`,
			stateLabel: sources[0].stateLabel, stateId: sources[0].stateId, pages: sources.map(item => item.pageId),
			sourceFindingIds: sources.map(item => item.id), sourcePageIds: sources.map(item => item.sourcePageId), sourceFindings: sources,
			occurrences: sources.map(item => ({
				id: `o-${item.pageId}`, identityVersion: 1, identitySource: 'persisted', sourceFindingId: item.id, sourcePageId: item.sourcePageId,
				pageId: item.pageId, target: `#${item.pageId}`, stateLabel: item.stateLabel, stateId: item.stateId,
			})),
		})),
		...(more || {}),
	});
	const review = extra => ({ reviewItems: [{ id: 'r1', description: 'Check the contrast.', disposition: 'unresolved', ...(extra || {}) }] });
	const first = exported('2026-07-01T10:00:00Z', [[source('x2', OTHER_IMAGE, 'Archive')], [source('x1', VIEW_IMAGE, 'Order')]], review());
	const second = exported('2026-07-02T10:00:00Z', [[source('x2', OTHER_IMAGE, 'Archive'), source('x1', VIEW_IMAGE, 'Archive', { screenshotStateLabel: 'Order' })]],
		review({ disposition: 'manual', note: 'Check the closed drawer.', context: { pageId: 'x1', image: VIEW_IMAGE, imageView: 'Page shown blurred' } }));
	const twoPages = emptyDraft();
	mergeInto(twoPages, first);
	mergeInto(twoPages, second);
	const showing = image => twoPages.findings.filter(finding => finding.images.includes(image)).map(finding => finding.screenshotView || '');
	check('a moved picture is named also when the export shows another picture for its finding',
		same(showing(VIEW_IMAGE), ['Screenshot taken in Order']) && same(showing(OTHER_IMAGE), ['']), JSON.stringify([showing(VIEW_IMAGE), showing(OTHER_IMAGE)]));

	const standing = () => JSON.parse(JSON.stringify([twoPages.findings, twoPages.scannerReviewItems, twoPages.samplePages]));
	const before = standing();
	const opened = mergeInto(twoPages, first);
	check('an earlier file of the same Scanner audit changes nothing that arrived since',
		opened.ok && same(standing(), before) && twoPages.scannerReviewItems[0].note === 'Check the closed drawer.' && twoPages.scannerReviewItems[0].image === VIEW_IMAGE);
	const removed = twoPages.findings.findIndex(finding => finding.images.includes(OTHER_IMAGE));
	twoPages.findings.splice(removed, 1);
	mergeInto(twoPages, first);
	check('and still brings back what is missing here',
		same(twoPages.findings.flatMap(finding => finding.images).sort(), [VIEW_IMAGE, OTHER_IMAGE].sort())
		&& twoPages.samplePages.every(page => twoPages.findings.some(finding => finding.pages.includes(page.id)))
		&& twoPages.findings.find(finding => finding.images.includes(VIEW_IMAGE)).stateLabel === 'Archive');

	const fullest = `${'v'.repeat(120)}. Screenshot taken in ${'s'.repeat(300)}`;
	const longest = emptyDraft();
	mergeInto(longest, scannerExport({
		samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
		findings: [findingFixture({ image: VIEW_IMAGE, imageView: 'v'.repeat(120), screenshotStateLabel: 's'.repeat(300) })],
	}));
	check('the longest page view and the longest state name both fit', longest.findings[0].screenshotView === fullest);
}
check('a review item keeps its sentence only beside its stored image',
	viewDraft.scannerReviewItems[0].imageView === 'Page shown in greyscale' && !('imageView' in viewDraft.scannerReviewItems[1]));
check('a checklist answer keeps its sentence only with the image this import stored',
	viewDraft.checklist['q-p1-alttext-exists'].imageView === 'Page shown in greyscale'
	&& !('imageView' in viewDraft.checklist['q-p1-links-meaningful']));
const viewAgain = {
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [findingFixture({ image: 'data:image/png;base64,QUJDRA==', imageView: 'Page shown blurred' })],
	reviewItems: [{ id: 'r1', description: 'Check the carousel.', context: {} }],
};
mergeInto(viewDraft, scannerExport(viewAgain));
check('a finding that extends an existing one keeps the existing screenshot label',
	viewFindings[0].images[0] === VIEW_IMAGE && viewFindings[0].screenshotView === 'Page shown in greyscale');
check('a further screenshot arrives with its own page view',
	viewFindings[0].images.length === 2 && viewFindings[0].pictureWords.map(entry => entry.view).join('|') === 'Page shown in greyscale|Page shown blurred');
check('a review item re-imported without its image loses the label of the image it replaced',
	!('imageView' in viewDraft.scannerReviewItems[0]));
const viewEmpty = emptyDraft();
mergeInto(viewEmpty, scannerExport({ samplePages: [{ id: 'x1', url: 'https://example.test/home' }], findings: [findingFixture({})] }));
mergeInto(viewEmpty, scannerExport({ samplePages: [{ id: 'x1', url: 'https://example.test/home' }], findings: [findingFixture({ image: VIEW_IMAGE, imageView: 'Page shown in greyscale' })] }));
check('a finding that had no screenshot takes the incoming screenshot with its label',
	viewEmpty.findings.length === 1 && viewEmpty.findings[0].images[0] === VIEW_IMAGE && viewEmpty.findings[0].screenshotView === 'Page shown in greyscale');

// 10. counts — every field script.js builds its sentence from.
const countsDraft = emptyDraft();
const countsResult = mergeInto(countsDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [findingFixture({}), findingFixture({ id: 'f2', description: '' })],
	elementInventory: { images: ['x1'] },
	manualChecks: [{ ruleId: 'colour-contrast', description: 'Check the hero contrast.', pages: ['x1'] }],
	checklistAnswers: [{ question: 'q-p1-links-meaningful', answer: 'yes' }],
	contentAuthoring: true,
	contentAuthoringCapabilities: ['images', 'not-a-capability'],
	assistiveTech: ['NVDA', ' ', 'VoiceOver'],
	coverage: [{ pageId: 'x1', violationsFound: 0 }],
}));
check('counts carries every number and flag the summary sentence needs',
	countsResult.counts.imported === 1 && countsResult.counts.aggregated === 0
	&& countsResult.counts.newPages === 1 && countsResult.counts.pagesWithElements === 1
	&& countsResult.counts.pointers === 1 && countsResult.counts.answersImported === 1
	&& countsResult.counts.answersSkipped === 0 && countsResult.counts.answersInvalid === 0
	&& countsResult.counts.skipped === 1 && countsResult.counts.authoringAdopted === true
	&& JSON.stringify(countsResult.counts.assistiveTech) === '["NVDA","VoiceOver"]');
check('an adopted authoring declaration keeps only capabilities the bank knows',
	JSON.stringify(countsDraft.projectDetails.contentAuthoringCapabilities) === '["images"]');
const logDraft = emptyDraft();
logDraft.samplePages.push({ id: 'local', url: 'https://example.test/home' });
const logEntry = { id: 'log-1', pageId: 'xp1', who: 'account', kinds: ['pictures', '<img>', 'pictures'], pictureText: 'no' };
const logExport = scannerExport({
	samplePages: [{ id: 'xp1', url: 'https://example.test/home' }],
	peopleContent: [logEntry, { ...logEntry, id: 'log-2', pageId: 'site-wide', pictureText: 'unknown' },
		{ ...logEntry, id: 'unknown', who: '<img>' }, { ...logEntry, id: 'missing', pageId: 'xp2' }],
});
mergeInto(logDraft, logExport);
const log = logDraft.projectDetails.peopleContent;
check('the page log maps to the local sample and accepts only known choices',
	log?.length === 2 && log[0].pageId === 'local' && log[0].kinds.join() === 'pictures' && log[0].pictureText === 'no'
	&& log[1].pageId === 'site-wide' && log[1].pictureText === '');
if (log?.length) log[0].who = 'staff';
check('reimport preserves a local edit without duplicating the log', mergeInto(logDraft, logExport).counts.peopleAdded === 0
	&& logDraft.projectDetails.peopleContent?.length === 2 && logDraft.projectDetails.peopleContent[0].who === 'staff');
check('the Scanner is made visible in the automated tools setup',
	countsDraft.projectDetails.automatedTools.includes('Other')
	&& countsDraft.projectDetails.automatedToolOther === 'Auditpad Scanner');
const namedOther = emptyDraft();
namedOther.projectDetails = { automatedTools: ['axe', 'Other'], automatedToolOther: 'Lighthouse' };
mergeInto(namedOther, scannerExport({ samplePages: [{ id: 'x1', url: 'https://example.test/home' }], findings: [findingFixture({})] }));
const namedOtherTools = require(path.join(ROOT, 'app', 'workbench-environment.js')).fromLegacy(namedOther.projectDetails).tools.map(tool => tool.name);
check('the Scanner joins the tools as an entry of its own beside a tool already named under Other',
	JSON.stringify(Evidence.automatedToolNames(namedOther)) === '["axe","Lighthouse","Auditpad Scanner"]'
	&& JSON.stringify(namedOtherTools) === '["axe DevTools","Lighthouse","Auditpad Scanner"]');

const alreadyAuthoring = emptyDraft();
alreadyAuthoring.projectDetails = { contentAuthoring: true, assistiveTech: ['JAWS'] };
const noAdoption = mergeInto(alreadyAuthoring, scannerExport({ contentAuthoring: true, assistiveTech: ['NVDA'] }));
check('an authoring flag already set is not re-announced, and a recorded matrix is never overwritten',
	noAdoption.counts.authoringAdopted === false
	&& noAdoption.counts.assistiveTech.length === 0
	&& JSON.stringify(alreadyAuthoring.projectDetails.assistiveTech) === '["JAWS"]');

const cleanDraft = emptyDraft();
const clean = mergeInto(cleanDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	coverage: [{ pageId: 'x1', violationsFound: 0 }],
}));
check('a clean scan records the prompt rather than confirming for the auditor',
	clean.cleanCoveragePrompt && clean.cleanCoveragePrompt.tool === 'Auditpad Scanner'
	&& clean.cleanCoveragePrompt.pageCount === 1
	&& !(cleanDraft.projectDetails.automatedToolNoErrors || {})['Auditpad Scanner']);
const dirtyDraft = emptyDraft();
const dirty = mergeInto(dirtyDraft, scannerExport({
	samplePages: [{ id: 'x1', url: 'https://example.test/home' }],
	findings: [findingFixture({})],
	coverage: [{ pageId: 'x1', violationsFound: 1 }],
}));
check('a scan that found something asks no clean-coverage question', dirty.cleanCoveragePrompt === null);

// 11. Determinism — the property that makes the move testable without a clock.
function determinismRun() {
	const draft = emptyDraft();
	let counter = 0;
	Evidence.mergeScannerImportIntoDraft(draft, scannerExport({
		samplePages: [{ id: 'x1', url: 'https://example.test/home' }, { id: 'x2', url: 'https://example.test/search' }],
		findings: [findingFixture({}), findingFixture({ id: 'f4', description: 'Second issue.', pages: ['x2'] })],
		manualChecks: [{ ruleId: 'colour-contrast', description: 'Check the hero contrast.', pages: ['x1'] }],
		checklistAnswers: [{ question: 'q-p1-links-meaningful', answer: 'yes' }],
		elementInventory: { images: ['x1'] },
	}), {
		format: 'accessibility-audit-scanner-export',
		maxVersion: 2,
		bank: MERGE_BANK,
		newId: () => `fixed-${++counter}`,
		now: () => 1000,
		reportProse: ReportProse,
	});
	return JSON.stringify(draft);
}
check('with the clock and the id minter stubbed, two runs produce byte-identical drafts',
	determinismRun() === determinismRun());

// 11b. A later scan keeps the auditor's clean-up: a merged finding takes
// every rule it absorbed, and a deleted finding comes back only on request.
function identityScan(runId, browser, rules) {
	return scannerExport({
		identityVersion: 1, runId, exportedAt: '2026-07-01T10:00:00Z',
		run: { id: runId, identitySource: 'persisted', startedAt: '2026-07-01T10:00:00Z' },
		browser: { name: browser, version: '140' },
		samplePages: [{ id: 'x1', sourcePageId: 'src-x1', sourcePageIdentity: 'persisted', url: 'https://example.test/home' }],
		findings: rules.map(rule => findingFixture({
			id: `${runId}-${rule}`, identityVersion: 1, ruleId: rule, description: `${rule} fails.`,
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], page: 'x1', pages: ['x1'],
			occurrences: [{ id: `${runId}-${rule}-occ`, identityVersion: 1, fingerprintVersion: 1, fingerprint: `ofp1-${runId}-${rule}`, target: '#a', targetPath: ['#a'], html: '<a></a>' }],
		})),
	});
}
const cleanedDraft = emptyDraft();
mergeInto(cleanedDraft, identityScan('run-1', 'Chrome', ['link-name', 'button-name']));
const [linkFinding, buttonFinding] = cleanedDraft.findings;
linkFinding.sourceOccurrences = linkFinding.sourceOccurrences.concat(buttonFinding.sourceOccurrences);
cleanedDraft.findings = [linkFinding];
mergeInto(cleanedDraft, identityScan('run-2', 'Edge', ['link-name', 'button-name']));
check('a scan from another browser lands on the finding that absorbed the rule', cleanedDraft.findings.length === 1);
Evidence.rememberDeletedScannerFindings(cleanedDraft, cleanedDraft.findings);
cleanedDraft.findings = [];
const leftOut = mergeInto(cleanedDraft, identityScan('run-3', 'Firefox', ['link-name']));
check('a deleted finding found again is counted and left out',
	leftOut.counts.deletedFound === 1 && cleanedDraft.findings.length === 0);
const broughtBack = mergeInto(cleanedDraft, identityScan('run-3', 'Firefox', ['link-name']), { restoreDeleted: true });
check('the same scan brings it back when asked, and forgets the deletion',
	broughtBack.counts.deletedRestored === 1 && cleanedDraft.findings.length === 1
	&& !cleanedDraft.deletedScannerFindings.some(entry => entry.ruleId === 'link-name'));

// A deletion covers the pages the finding was on when it was deleted. The
// same rule failing on another page is new evidence.
function twoPageScan(runId, pageIds) {
	const scan = identityScan(runId, 'Chrome', ['link-name']);
	scan.samplePages = pageIds.map(id => ({ id, sourcePageId: `src-${id}`, sourcePageIdentity: 'persisted', url: `https://example.test/${id}` }));
	scan.findings[0].page = pageIds[0];
	scan.findings[0].pages = pageIds;
	scan.findings[0].occurrences = pageIds.map(id => ({ ...scan.findings[0].occurrences[0], id: `${runId}-${id}-occ`, fingerprint: `ofp1-${id}`, pageId: id }));
	return scan;
}
const deletionDraft = emptyDraft();
mergeInto(deletionDraft, twoPageScan('pages-1', ['x1']));
Evidence.rememberDeletedScannerFindings(deletionDraft, deletionDraft.findings);
deletionDraft.findings = [];
const pageNames = () => deletionDraft.findings.flatMap(finding => finding.pages)
	.map(id => deletionDraft.samplePages.find(page => page.id === id).url).sort();
const partlyLeftOut = mergeInto(deletionDraft, twoPageScan('pages-2', ['x1', 'x2']));
check('a deleted finding stays off its own page and still arrives on a new one',
	partlyLeftOut.counts.deletedFound === 1
	&& JSON.stringify(pageNames()) === JSON.stringify(['https://example.test/x2']), JSON.stringify(pageNames()));
mergeInto(deletionDraft, twoPageScan('pages-3', ['x1', 'x2']), { restoreDeleted: true });
check('bringing the finding back returns the page it was deleted from',
	JSON.stringify(pageNames()) === JSON.stringify(['https://example.test/x1', 'https://example.test/x2']), JSON.stringify(pageNames()));

const deleteEverything = () => {
	Evidence.rememberDeletedScannerFindings(deletionDraft, deletionDraft.findings);
	deletionDraft.findings = [];
};
deleteEverything();
mergeInto(deletionDraft, twoPageScan('pages-4', ['x1']), { restoreDeleted: true });
mergeInto(deletionDraft, twoPageScan('pages-5', ['x2']));
check('bringing back one page leaves the other page deleted',
	JSON.stringify(pageNames()) === JSON.stringify(['https://example.test/x1']), JSON.stringify(pageNames()));

deletionDraft.findings[0].pages = ['site-wide'];
deleteEverything();
const siteWideLeftOut = mergeInto(deletionDraft, twoPageScan('pages-6', ['x1', 'x2']));
check('a finding deleted as Site-wide stays off every page in the sample',
	siteWideLeftOut.counts.deletedFound === 1 && deletionDraft.findings.length === 0);

const mergedDraft = emptyDraft();
const twoRules = identityScan('merged-1', 'Chrome', ['link-name', 'button-name']);
twoRules.samplePages = twoPageScan('merged-1', ['x1', 'x2']).samplePages;
twoRules.findings[1].page = 'x2';
twoRules.findings[1].pages = ['x2'];
mergeInto(mergedDraft, twoRules);
const [absorbing, absorbed] = mergedDraft.findings;
absorbing.sourceOccurrences = absorbing.sourceOccurrences.concat(absorbed.sourceOccurrences);
absorbing.pages = absorbing.pages.concat(absorbed.pages);
Evidence.rememberDeletedScannerFindings(mergedDraft, [absorbing]);
mergedDraft.findings = [];
mergeInto(mergedDraft, twoPageScan('merged-2', ['x2']));
check('deleting a merged finding leaves each rule free to arrive on a page where only the other failed',
	mergedDraft.findings.length === 1);

const otherPageDraft = emptyDraft();
mergeInto(otherPageDraft, twoPageScan('other-page-1', ['x1']));
Evidence.rememberDeletedScannerFindings(otherPageDraft, otherPageDraft.findings);
otherPageDraft.findings = [];
const otherPageScan = twoPageScan('other-page-2', ['x1', 'x2']);
otherPageScan.findings[0].image = GOOD_IMAGE;
otherPageScan.findings[0].sourceFindings = [{ id: 's1', pageId: 'x1', screenshot: GOOD_IMAGE }, { id: 's2', pageId: 'x2', screenshot: '' }];
mergeInto(otherPageDraft, otherPageScan);
check('a page still deleted keeps its screenshot off the page that arrives',
	otherPageDraft.findings.length === 1 && Evidence.findingImageList(otherPageDraft.findings[0]).length === 0);

// 12. Draft-scoped helpers, each addressed through the audit they read.
const helperAudit = { samplePages: [{ id: 'p1' }, { id: 'p2' }], findings: [], projectDetails: {} };
check('findingStateLabel trims the optional page-state qualifier',
	Evidence.findingStateLabel({ stateLabel: '  Menu open  ' }) === 'Menu open'
	&& Evidence.findingStateLabel({}) === '');
check('explicitScreenshotState accepts only the recorded states',
	Evidence.explicitScreenshotState({ screenshotState: 'declined' }) === 'declined'
	&& Evidence.explicitScreenshotState({ screenshotEvidence: { state: 'present' } }) === 'present'
	&& Evidence.explicitScreenshotState({ screenshotState: 'invented' }) === '');
check('findingImageList folds the legacy scalar and validates every entry',
	JSON.stringify(Evidence.findingImageList({ image: GOOD_IMAGE, images: [GOOD_IMAGE, 'javascript:alert(1)'] })) === JSON.stringify([GOOD_IMAGE]));
check('findingPageIds validates a selection against the audit sample',
	JSON.stringify(Evidence.findingPageIds(helperAudit, { pages: ['p2', 'ghost', 'p2'] })) === '["p2"]'
	&& JSON.stringify(Evidence.findingPageIds(helperAudit, { page: 'p1' })) === '["p1"]'
	&& JSON.stringify(Evidence.findingPageIds(helperAudit, {})) === '[]');
check('normaliseFindingPageSelection keeps individual pages rather than folding to Site-wide',
	JSON.stringify(Evidence.normaliseFindingPageSelection(helperAudit, ['p1', 'p2'])) === '["p1","p2"]');
const inventoryAudit = { };
check('addElementToInventory reports whether it added anything',
	Evidence.addElementToInventory(inventoryAudit, 'images', 'p1') === true
	&& Evidence.addElementToInventory(inventoryAudit, 'images', 'p1') === false
	&& Evidence.addElementToInventory(inventoryAudit, '', 'p1') === false);
const autoLogAudit = { samplePages: [{ id: 'p1' }] };
Evidence.autoLogElementsFromFinding(autoLogAudit, {
	section: 'p1-automated', pages: ['p1'], wcagCriteria: [{ wcagText: '1.1.1 Non-text Content' }],
}, AuditQuestionBank.criterionElements);
check('autoLogElementsFromFinding logs the element types the criterion implies',
	JSON.stringify(autoLogAudit.elementInventory) === '{"images":["p1"]}');
Evidence.autoLogElementsFromFinding(autoLogAudit, { section: 'p1-manual', pages: ['p1'] }, AuditQuestionBank.criterionElements);
check('a manual finding logs nothing', Object.keys(autoLogAudit.elementInventory).length === 1);
check('automatedToolNames resolves the free-text Other slot',
	JSON.stringify(Evidence.automatedToolNames({ projectDetails: { automatedTools: ['axe', 'Other'], automatedToolOther: ' Auditpad Scanner ' } })) === '["axe","Auditpad Scanner"]'
	&& JSON.stringify(Evidence.automatedToolNames({ projectDetails: { automatedTools: ['Other'] } })) === '["Other automated tool"]');
const toolAudit = { findings: [{ section: 'p1-automated', tool: 'axe' }, { section: 'p1-manual', tool: 'axe' }] };
check('automatedFindingsForTool reads only that tool’s automated findings',
	Evidence.automatedFindingsForTool(toolAudit, 'axe').length === 1
	&& Evidence.automatedFindingsForTool(toolAudit, '').length === 0);
const confirmationAudit = { projectDetails: {}, preferences: { guidedAutoNoErrorTools: ['axe'] } };
Evidence.setAutomatedNoErrorConfirmation(confirmationAudit, 'axe', true);
check('a no-error confirmation is recorded per tool', confirmationAudit.projectDetails.automatedToolNoErrors.axe === true);
Evidence.clearAutomatedNoErrorConfirmation(confirmationAudit, 'axe');
check('clearing a confirmation also drops the guided auto-confirmation record',
	!confirmationAudit.projectDetails.automatedToolNoErrors.axe
	&& JSON.stringify(confirmationAudit.preferences.guidedAutoNoErrorTools) === '[]');
check('findQuestionConfig resolves questions and sub-questions from the injected bank',
	Evidence.findQuestionConfig(AuditQuestionBank.checklistConfig, 'q-p1-alttext-exists').id === 'q-p1-alttext-exists'
	&& Evidence.findQuestionConfig(AuditQuestionBank.checklistConfig, 'q-p1-links-underlined').id === 'q-p1-links-underlined'
	&& Evidence.findQuestionConfig(AuditQuestionBank.checklistConfig, 'not-a-question') === null);

// Delegation seam for the merge rules: script.js keeps the transaction and the
// sentences, and calls the module for the rules.
check('script.js calls the module for the merge rules',
	scriptSource.indexOf('WorkbenchEvidence.mergeScannerImportIntoDraft(') > -1
	&& scriptSource.indexOf('function mergeScannerRunLedger') === -1);
check('the refusal sentences and the summary stay in the Workbench, under the copy scan',
	scriptSource.indexOf('function scannerImportErrorMessage') > -1
	&& scriptSource.indexOf('function scannerImportSummary') > -1
	&& scriptSource.indexOf('WorkbenchCopy.scannerImport.notScannerExport') > -1
	&& scriptSource.indexOf('WorkbenchCopy.scannerImport.unsupportedVersion(') > -1);
check('the module holds no user-facing refusal sentence',
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8').indexOf('newer than this tool understands') === -1);

// ---- the Scanner-import screenshot compression pass ----
// Drives the walk with a stub transform so the rewrite rules are provable
// without a canvas: the browser binds the Workbench's own compression.

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const OTHER_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAA==';
const SMALLER = 'data:image/jpeg;base64,ZmV0dGxl';

function exportWithScreenshots() {
	return {
		format: 'accessibility-audit-scanner-export',
		version: 2,
		exportedAt: '2026-07-01T10:00:00Z',
		findings: [{
			id: 'f1',
			description: 'The hero image has no text alternative.',
			image: PNG,
			occurrences: [{ id: 'o1', target: 'img.hero', screenshot: PNG }],
		}],
		checklistAnswers: [{ question: 'q-p1-alt', answer: 'no', image: OTHER_PNG }],
	};
}

(async () => {
	const seen = [];
	const compressed = await Evidence.compressScannerImportImages(exportWithScreenshots(), async value => {
		seen.push(value);
		return SMALLER;
	});
	check('every screenshot the import would accept is re-encoded',
		compressed.findings[0].image === SMALLER
		&& compressed.findings[0].occurrences[0].screenshot === SMALLER
		&& compressed.checklistAnswers[0].image === SMALLER);
	check('an identical screenshot is only handed to the transform once',
		seen.length === 2 && seen.includes(PNG) && seen.includes(OTHER_PNG));
	check('everything that is not a screenshot survives the walk untouched',
		compressed.format === 'accessibility-audit-scanner-export'
		&& compressed.version === 2
		&& compressed.findings[0].description === 'The hero image has no text alternative.'
		&& compressed.findings[0].occurrences[0].target === 'img.hero'
		&& compressed.checklistAnswers[0].answer === 'no');

	const source = exportWithScreenshots();
	await Evidence.compressScannerImportImages(source, async () => SMALLER);
	check('the parsed export handed in is not modified', source.findings[0].image === PNG);

	const rejected = await Evidence.compressScannerImportImages(exportWithScreenshots(), async () => {
		throw new Error('no canvas here');
	});
	check('a transform that fails keeps the screenshot that arrived',
		rejected.findings[0].image === PNG && rejected.checklistAnswers[0].image === OTHER_PNG);

	const unsafe = await Evidence.compressScannerImportImages(exportWithScreenshots(), async () => 'data:image/png;base64,"onerror=alert(1)');
	check('a result the import would refuse is discarded for the original',
		unsafe.findings[0].image === PNG);

	const unusable = await Evidence.compressScannerImportImages(exportWithScreenshots(), async () => null);
	check('a transform returning no string keeps the original', unusable.findings[0].image === PNG);

	const passthrough = await Evidence.compressScannerImportImages(exportWithScreenshots(), null);
	check('a missing transform leaves the export exactly as it arrived', passthrough.findings[0].image === PNG);

	const skipped = await Evidence.compressScannerImportImages({ note: 'data:text/plain;base64,ZmV0dGxl', count: 3, flag: null }, async () => SMALLER);
	check('a value the import would never store as a screenshot is not transformed',
		skipped.note === 'data:text/plain;base64,ZmV0dGxl' && skipped.count === 3 && skipped.flag === null);

	// The Workbench transform itself (compressImageDataUrl) must not put
	// Scanner evidence through a second generation of JPEG loss: an
	// already-JPEG input that needs no downscale keeps its bytes. The
	// canvas path cannot run under jsdom, so the guard is pinned at
	// source: the early return must sit between the scale computation
	// and the first canvas write.
	const workbenchSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'script.js'), 'utf8');
	const compressFn = functionSource('compressImageDataUrl');
	const scaleIdx = compressFn.indexOf('const scale = ');
	const guardIdx = compressFn.indexOf("scale === 1 && dataUrl.startsWith('data:image/jpeg')");
	const canvasWriteIdx = compressFn.indexOf('canvas.width =');
	check('an already-JPEG image needing no downscale skips the re-encode (no second generation of loss)',
		scaleIdx !== -1 && guardIdx > scaleIdx && canvasWriteIdx > guardIdx);

	check('script.js binds the pass rather than keeping its own copy',
		scriptSource.indexOf('function compressScannerImportImages') === -1
		&& scriptSource.indexOf('const compressScannerImportImages = WorkbenchEvidence.compressScannerImportImages') > -1);
	// The definition aside, every call that prepares a Scanner merge takes the
	// compression pass's output, so no entry point brings full-size
	// screenshots into the audit.
	const prepareCalls = scriptSource.match(/(?<!function )prepareScannerImport\(/g) || [];
	const compressedCalls = scriptSource.match(/prepareScannerImport\(await compressScannerImportPayload\(/g) || [];
	check('every Scanner import entry point runs the pass before preparing the merge',
		compressedCalls.length >= 2 && compressedCalls.length === prepareCalls.length);

	if (failures) {
		console.error(`${failures} workbench-evidence smoke check(s) failed.`);
	} else {
		console.log('All workbench-evidence smoke checks passed.');
	}
	process.exit(failures ? 1 : 0);
})();
