/* Focused smoke for the Scanner's question pack awareness on an export
   without pack documents: the pack summary
   the Workbench stamps into its whole-audit export – pack layer, id,
   version, operation count, plus removed/added/reworded question ids –
   is extracted only from a Workbench export, normalised for session
   storage, and resolved against the local standard bank so the guided
   flow can flag the removed checks surveyors must not answer.
   Run: node extension/tests/smoke_question_pack_summary.js */
'use strict';

const path = require('path');
const ScannerQuestionPack = require(path.join(__dirname, '..', 'shared', 'question-pack-summary.js'));
const bank = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

console.log('Scanner question pack summary');

const packRecord = {
	packs: [
		{ layer: 'organisation', id: 'example-organisation', version: 2, operationCount: 3 },
		{ layer: 'audit', id: 'spring-audit', version: 1, operationCount: 1 },
	],
	removedQuestionIds: ['q-p3-motion-actuation', 'qx-exampleorg-retired-check'],
	addedQuestionIds: ['qx-exampleorg-plain-language'],
	rewordedQuestionIds: ['q-p2-visible-labels'],
};
const workbenchExport = {
	projectDetails: {},
	checklist: {},
	samplePages: [],
	questionPacks: packRecord,
};

// ---- extraction ----

const extracted = ScannerQuestionPack.extractPackSummary(workbenchExport);
check(!!extracted && extracted.workbenchExport === true && !!extracted.summary,
	'a Workbench export with packs yields a summary');
check(JSON.stringify(extracted.summary.packs) === JSON.stringify(packRecord.packs),
	'the summary keeps each pack: layer, id, version, operation count');
check(JSON.stringify(extracted.summary.removedQuestionIds) === JSON.stringify(packRecord.removedQuestionIds),
	'the summary keeps the removed question ids');
const noPacks = ScannerQuestionPack.extractPackSummary({ projectDetails: {}, checklist: {} });
check(!!noPacks && noPacks.workbenchExport === true && noPacks.summary === null,
	'a Workbench export without packs is authoritative: standard bank, summary null');
check(ScannerQuestionPack.extractPackSummary({ format: 'accessibility-audit-scanner-export', samplePages: [] }) === null,
	'a Scanner envelope says nothing about packs');
check(ScannerQuestionPack.extractPackSummary(['not', 'an', 'audit']) === null
	&& ScannerQuestionPack.extractPackSummary(null) === null,
	'unrecognised JSON says nothing about packs');

// ---- normalisation for session storage ----

check(ScannerQuestionPack.normalisePackSummary({ packs: [] }) === null
	&& ScannerQuestionPack.normalisePackSummary('bad') === null
	&& ScannerQuestionPack.normalisePackSummary(undefined) === null,
	'an empty or malformed stored summary normalises to null');
const roundTrip = ScannerQuestionPack.normalisePackSummary(JSON.parse(JSON.stringify(extracted.summary)));
check(!!roundTrip && JSON.stringify(roundTrip) === JSON.stringify(extracted.summary),
	'a stored summary round-trips unchanged');
const coerced = ScannerQuestionPack.normalisePackSummary({
	packs: [{ id: 'org-pack', layer: 'organisation', version: 0, operationCount: -1 }, { id: '  ' }],
	removedQuestionIds: ['q-one', '', null],
});
check(!!coerced && coerced.packs.length === 1 && coerced.packs[0].version === 1 && coerced.packs[0].operationCount === 0
	&& JSON.stringify(coerced.removedQuestionIds) === JSON.stringify(['q-one']),
	'malformed entries are coerced or dropped rather than stored');

// ---- display ----

check(ScannerQuestionPack.packDisplayName(extracted.summary) === 'example-organisation v2 + spring-audit v1',
	'the display name joins each pack with its version');

const details = ScannerQuestionPack.removedQuestionDetails(extracted.summary);
const motionText = Object.values(bank.checklistConfig).flat().find(question => question.id === 'q-p3-motion-actuation').text;
check(details.length === 2, 'every removed id surfaces in the warning list');
check(details.some(entry => entry.id === 'q-p3-motion-actuation' && entry.text === motionText),
	'a bank question resolves to its full text for the warning');
check(details.some(entry => entry.id === 'qx-exampleorg-retired-check' && entry.text === ''),
	'an id the local bank does not know still surfaces by id rather than vanishing');

const removedSet = ScannerQuestionPack.removedQuestionIdSet(extracted.summary);
check(removedSet.has('q-p3-motion-actuation') && !removedSet.has('q-p2-visible-labels'),
	'the per-question removed set flags exactly the removed checks');
check(ScannerQuestionPack.removedQuestionIdSet(null).size === 0,
	'no summary means no flagged checks');

// ---- a removed sub-question resolves too ----

const subSummary = ScannerQuestionPack.normalisePackSummary({
	packs: [{ layer: 'organisation', id: 'org', version: 1, operationCount: 1 }],
	removedQuestionIds: ['q-p1-links-underlined'],
});
check(ScannerQuestionPack.removedQuestionDetails(subSummary).some(entry =>
	entry.id === 'q-p1-links-underlined' && entry.text.length > 0),
	'a removed sub-question resolves to its own text');

// ---- the guided flow consults the summary (panel wiring is proven in
// smoke_panel_views.js; here the shared surface stays coherent) ----

check(typeof ScannerQuestionPack.extractPackSummary === 'function'
	&& typeof ScannerQuestionPack.removedQuestionIdSet === 'function'
	&& typeof ScannerQuestionPack.packDisplayName === 'function',
	'the panel-facing surface is complete');

if (failures) {
	console.error(`${failures} check(s) failed`);
	process.exit(1);
}
console.log('All Scanner question pack summary checks passed');
process.exit(0);
