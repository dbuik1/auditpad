/* Focused smoke for full Scanner question pack composition
   the Scanner
   composes the same pack documents the Workbench composes, through the
   byte-identical shared module, so the guided flow runs the
   organisation's question set — removed checks leave the plan, added
   checks join it beside their neighbours, rewording shows the
   organisation's voice, answers to added checks export, and an invalid
   document set refuses loudly and falls back to the standard bank.
   Run: node extension/tests/smoke_scanner_pack_composition.js */
'use strict';

const path = require('path');
const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
const ScannerQuestionPack = require(path.join(__dirname, '..', 'shared', 'question-pack-summary.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

console.log('Scanner full pack composition');

const packDocuments = [{
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation',
	version: 2,
	operations: [
		{ op: 'remove', questionId: 'q-p3-motion-actuation' },
		{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' },
		{ op: 'add', section: 'p5-compliance', after: 'q-p5-help-section', question: {
			id: 'qx-exampleorg-plain-language', text: 'Is the page free of unexplained jargon?', failOn: 'no',
		} },
	],
}];

function minimalSession(guided) {
	return { guided, samplePlan: [], pages: {}, findings: [], parked: [] };
}

// ---- the standard bank before composition ----

check(!!ScannerGuided.questionById('q-p3-motion-actuation'), 'the standard bank carries the motion check');
check(ScannerGuided.appliedQuestionPacks().ok && ScannerGuided.appliedQuestionPacks().packs.length === 0,
	'no packs are applied at module load');

// ---- composing the pack ----

const applied = ScannerGuided.applyQuestionPacks(packDocuments);
check(applied.ok && applied.packs.length === 1 && applied.packs[0].id === 'example-organisation',
	'the pack documents compose and report their identity');
check(ScannerGuided.questionById('q-p3-motion-actuation') === null,
	'the removed check leaves the question index');
check(!!ScannerGuided.questionById('qx-exampleorg-plain-language'),
	'the added check joins the question index');
check(ScannerGuided.questionById('q-p2-visible-labels').config.text === 'Does every field carry a visible label in the house wording?',
	'the reworded check shows the organisation\'s wording');

const stages = ScannerGuided.guidedStageList();
const contentStage = stages.find(stage => stage.id === 'content');
const contentIds = contentStage.clusters.flatMap(cluster => cluster.questionIds || []);
check(contentIds.indexOf('qx-exampleorg-plain-language') === contentIds.indexOf('q-p5-help-section') + 1,
	'the added check sits beside its checklist neighbour in the guided stage');
check(stages.every(stage => stage.clusters.every(cluster => !(cluster.questionIds || []).includes('q-p3-motion-actuation'))),
	'the removed check leaves every guided cluster');

const plan = ScannerGuided.buildGuidedPlan(minimalSession(ScannerGuided.defaultGuided()));
check(!plan.some(step => step.questionId === 'q-p3-motion-actuation'),
	'the guided plan omits the removed check');
check(plan.some(step => step.questionId === 'qx-exampleorg-plain-language'),
	'the guided plan walks the added check');

// ---- answers to added checks export ----

const guided = ScannerGuided.defaultGuided();
guided.answers['qx-exampleorg-plain-language'] = { answer: 'no', note: 'Unexplained jargon on the fees page.' };
const answers = ScannerGuided.buildChecklistAnswers(guided);
check(answers.some(entry => entry.question === 'qx-exampleorg-plain-language' && entry.answer === 'no'),
	'an answer to an added check exports in checklistAnswers');

// ---- caching, refusal and restoration ----

check(ScannerGuided.applyQuestionPacks(JSON.parse(JSON.stringify(packDocuments))) === applied,
	'unchanged documents are a cached no-op');
const refused = ScannerGuided.applyQuestionPacks([{
	schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'broken', version: 1,
	operations: [{ op: 'remove', questionId: 'q-does-not-exist' }],
}]);
check(!refused.ok && refused.errors.some(message => message.includes('q-does-not-exist')),
	'an invalid document set refuses with the failing operation named');
check(!!ScannerGuided.questionById('q-p3-motion-actuation') && ScannerGuided.questionById('qx-exampleorg-plain-language') === null,
	'the refusal falls back to the standard bank');
check(!ScannerGuided.appliedQuestionPacks().ok, 'the refusal stays visible to the panel');
const restored = ScannerGuided.applyQuestionPacks([]);
check(restored.ok && restored.packs.length === 0 && !!ScannerGuided.questionById('q-p3-motion-actuation'),
	'clearing the documents restores the standard bank');

// ---- short names from a pack ----

ScannerGuided.applyQuestionPacks([{
	schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-organisation-names', version: 1,
	operations: [
		{ op: 'add', section: 'p5-compliance', question: {
			id: 'qx-exampleorg-named', text: 'Is the page free of unexplained jargon?', failOn: 'no', shortName: 'Unexplained jargon',
		} },
		{ op: 'add', section: 'p5-compliance', question: {
			id: 'qx-exampleorg-unnamed', text: 'Do forms keep values, after an error, when sent back?', failOn: 'no',
		} },
		{ op: 'reword', questionId: 'q-p2-error-contrast', shortName: 'Error colours' },
	],
}]);
check(ScannerGuided.shortCheckName('qx-exampleorg-named') === 'Unexplained jargon',
	'a pack check names itself by the short name the pack sets');
check(ScannerGuided.shortCheckName('qx-exampleorg-unnamed') === 'Do forms keep values',
	'a pack check without a short name keeps the automatic one');
check(ScannerGuided.shortCheckName('q-p2-error-contrast') === 'Error colours',
	'a pack reword replaces the bank\'s short name');
ScannerGuided.applyQuestionPacks([]);
check(ScannerGuided.shortCheckName('q-p2-error-contrast') === 'Error contrast',
	'clearing the pack restores the bank\'s short name');

// ---- the export record carries documents to the Scanner ----

const workbenchExport = {
	projectDetails: {}, checklist: {},
	questionPacks: {
		packs: [{ layer: 'organisation', id: 'example-organisation', version: 2, operationCount: 3 }],
		removedQuestionIds: ['q-p3-motion-actuation'],
		addedQuestionIds: ['qx-exampleorg-plain-language'],
		rewordedQuestionIds: ['q-p2-visible-labels'],
		documents: packDocuments,
	},
};
const extracted = ScannerQuestionPack.extractPackSummary(workbenchExport);
check(!!extracted && Array.isArray(extracted.documents) && extracted.documents.length === 1,
	'the summary extraction hands over the full pack documents');
const summaryOnly = ScannerQuestionPack.extractPackSummary({
	projectDetails: {}, checklist: {},
	questionPacks: { packs: [{ layer: 'organisation', id: 'old', version: 1, operationCount: 1 }], removedQuestionIds: ['q-p2-auth'] },
});
check(!!summaryOnly && summaryOnly.documents === null && !!summaryOnly.summary,
	'an older export without documents still yields the summary for the interim warning');

if (failures) {
	console.error(`${failures} check(s) failed`);
	process.exit(1);
}
console.log('All Scanner pack composition checks passed');
process.exit(0);
