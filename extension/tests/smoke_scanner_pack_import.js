/* Focused smoke for importing an organisation question pack into the
   Scanner (docs/QUESTION_PACKS.md, "Loading a pack in the Scanner"): an
   auditor imports the pack document in the side panel's settings, it is
   stored under its own extension storage key, and every surface then runs
   the composed question set. This file covers the seam and the contracts
   around it — the composition sources and their precedence, the guided
   stages and checklist that follow the composed bank, the loud refusal a
   stored document that fails validation produces, the additive pack
   identity in the export envelope, the storage key conventions, and the
   panel's import/remove surface. The running panel itself is proved in
   extension/tests/smoke_panel_views.js.
   Run: node extension/tests/smoke_scanner_pack_import.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'shared', 'workbench-question-pack.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

console.log('Scanner question pack import');

const panelSource = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
const panelHtml = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const bootSource = fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8');
const workerSource = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');

const REWORDED = 'Do all images carry a text alternative that matches the page copy?';
const ORGANISATION_PACK = Object.freeze({
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-company',
	version: 3,
	operations: [
		{ op: 'reword', questionId: 'q-p1-alttext-exists', text: REWORDED },
		{ op: 'remove', questionId: 'q-p3-motion-actuation' },
		{
			op: 'add',
			section: 'p5-compliance',
			after: 'q-p5-help-section',
			question: { id: 'qx-examplecompany-plain-language', text: 'Is the page free of unexplained jargon?', failOn: 'no' },
		},
	],
});
const BANK_ALT_TEXT = ScannerGuided.questionById('q-p1-alttext-exists').config.text;

function copyOf(value) {
	return JSON.parse(JSON.stringify(value));
}

// ---- 1. Storage key conventions ----
// The imported document lives in its own extension storage key, beside
// the panel's existing keys, so clearing an audit session never clears
// the organisation's question set.

const STORAGE_KEY = 'questionPack';
function keyList(source, pattern, label) {
	const match = source.match(pattern);
	return match ? Array.from(match[1].matchAll(/'([A-Za-z]+)'/g), entry => entry[1]) : [`no key list found in ${label}`];
}
const panelKeys = keyList(panelSource, /const STORAGE_KEYS = \[([^\]]*)\]/, 'sidepanel.js');
const bootKeys = keyList(bootSource, /chrome\.storage\.local\.get\(\[([^\]]*)\]\)/, 'boot.js');
check(panelKeys.includes(STORAGE_KEY), 'the panel reads the question pack key at load');
check(JSON.stringify(panelKeys) === JSON.stringify(bootKeys), 'the boot prefetch reads exactly the panel\'s key list');
// The worker resolves its session key through ScannerTutorial (the interactive
// tutorial reads and writes a practice session, held in memory, instead of the
// audit's), so the read names that resolved key and its storage area rather
// than the literal 'session'. The pack key is read from extension storage in
// the same step.
check(/const key = await sessionStorageKey\(\);/.test(workerSource)
	&& /Promise\.all\(\[store\.get\(key\), chrome\.storage\.local\.get\('questionPack'\)\]\)/.test(workerSource),
	'the worker reads the question pack key with the session it composes into');
check(/^[a-z][A-Za-z]*$/.test(STORAGE_KEY) && !/^a11y/.test(STORAGE_KEY),
	'the key follows the extension\'s camelCase naming and claims no legacy a11y name');
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'compatibility', 'registry.json'), 'utf8'));
check(!registry.entries.some(entry => entry.kind === 'storage-key' && !/^a11y/.test(entry.value))
	&& registry.entries.some(entry => entry.kind === 'scanner-storage-key' && entry.value === STORAGE_KEY),
	'the registry lists the pack key as a Scanner storage key, apart from the a11y-prefixed Workbench keys');

// ---- 2. A stored pack composes into the guided flow and the checklist ----

const applied = ScannerGuided.applyPackSources({ imported: copyOf(ORGANISATION_PACK) });
check(applied.ok && applied.packs.length === 1
	&& applied.packs[0].id === 'example-company' && applied.packs[0].version === 3,
	'the stored document composes and reports its identity');
check(ScannerGuided.questionById('q-p1-alttext-exists').config.text === REWORDED,
	'the reworded check shows the organisation\'s wording through ScannerGuided');
check(ScannerGuided.questionById('q-p3-motion-actuation') === null,
	'the removed check leaves the question index');
check(!!ScannerGuided.questionById('qx-examplecompany-plain-language'),
	'the added check joins the question index');

const stages = ScannerGuided.guidedStageList();
const stageIds = stages.flatMap(stage => stage.clusters.flatMap(cluster => cluster.questionIds || []));
check(stageIds.includes('qx-examplecompany-plain-language'), 'the added check reaches a guided stage cluster');
check(!stageIds.includes('q-p3-motion-actuation'), 'the removed check leaves every guided stage cluster');

const session = {
	guided: ScannerGuided.defaultGuided(),
	samplePlan: [],
	pages: {},
	findings: [],
	parked: [],
	browser: null,
	engineVersion: '',
	scannerVersion: '',
};
const plan = ScannerGuided.buildGuidedPlan(session);
check(plan.some(step => step.questionId === 'qx-examplecompany-plain-language'),
	'the guided plan walks the added check');
check(!plan.some(step => step.questionId === 'q-p3-motion-actuation'),
	'the guided plan omits the removed check');
session.guided.answers['qx-examplecompany-plain-language'] = { answer: 'no', note: 'Jargon on the fees page.' };
session.guided.answers['q-p1-alttext-exists'] = { answer: 'yes' };
check(ScannerGuided.buildChecklistAnswers(session.guided)
	.some(entry => entry.question === 'qx-examplecompany-plain-language' && entry.answer === 'no'),
	'an answer to the added check exports in checklistAnswers');

// ---- 3. Export metadata: additive pack identity ----

const exported = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-07T09:00:00.000Z' });
check(!!exported.questionPacks && Array.isArray(exported.questionPacks.packs)
	&& exported.questionPacks.packs.length === 1
	&& exported.questionPacks.packs[0].id === 'example-company'
	&& exported.questionPacks.packs[0].version === 3
	&& exported.questionPacks.packs[0].layer === 'organisation'
	&& exported.questionPacks.packs[0].operationCount === 3,
	'the export envelope carries the composed pack\'s layer, id, version and operation count');
check(exported.format === 'accessibility-audit-scanner-export'
	&& exported.version === ScannerExport.EXPORT_VERSION_WITH_ANSWERS,
	'the additive record leaves the format id and the answer-carrying version unchanged');
check(ScannerExport.validateScannerExport(exported).length === 0, 'the pack-carrying export validates clean');
check(ScannerExport.validateScannerExport(Object.assign({}, exported, {
	questionPacks: { packs: [{ layer: 'organisation', id: '', version: 0, operationCount: 1 }] },
})).some(problem => problem.includes('questionPacks')),
	'validation refuses a pack record without an id and a version');

// ---- 4. Precedence: an audit's own documents own their layer ----

const AUDIT_PACK = Object.freeze({
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'audit',
	id: 'spring-review',
	version: 1,
	operations: [{ op: 'remove', questionId: 'q-p2-visible-labels' }],
});
const WORKBENCH_ORGANISATION_PACK = Object.freeze(Object.assign({}, copyOf(ORGANISATION_PACK), {
	id: 'audit-carried',
	operations: [{ op: 'remove', questionId: 'q-p2-visible-labels' }],
}));
const bothLayers = ScannerGuided.packSourceDocuments({
	imported: copyOf(ORGANISATION_PACK),
	session: [copyOf(AUDIT_PACK)],
});
check(bothLayers.length === 2 && bothLayers.map(document => document.layer).join(',') === 'organisation,audit',
	'the imported pack supplies the layer the audit does not');
const collided = ScannerGuided.packSourceDocuments({
	imported: copyOf(ORGANISATION_PACK),
	session: [copyOf(WORKBENCH_ORGANISATION_PACK)],
});
check(collided.length === 1 && collided[0].id === 'audit-carried',
	'a pack carried in with the audit runs in place of the imported pack on the same layer');
const composedBoth = ScannerGuided.applyPackSources({
	imported: copyOf(ORGANISATION_PACK),
	session: [copyOf(AUDIT_PACK)],
});
check(composedBoth.ok && composedBoth.packs.length === 2
	&& ScannerGuided.questionById('q-p1-alttext-exists').config.text === REWORDED
	&& ScannerGuided.questionById('q-p2-visible-labels') === null,
	'both layers compose into one effective question set');

// ---- 5. Removing the pack restores the shipped question set ----

const removed = ScannerGuided.applyPackSources({ imported: null, session: [] });
check(removed.ok && removed.packs.length === 0, 'removing the pack composes no packs');
check(ScannerGuided.questionById('q-p1-alttext-exists').config.text === BANK_ALT_TEXT
	&& !!ScannerGuided.questionById('q-p3-motion-actuation')
	&& ScannerGuided.questionById('qx-examplecompany-plain-language') === null,
	'the shipped question bank runs again after removal');
const plainExport = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-07T09:00:00.000Z' });
check(plainExport.questionPacks === undefined, 'an export with no packs composed carries no pack record');

// ---- 6. A stored document that fails validation refuses loudly ----

const BROKEN_PACK = Object.freeze({
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-company',
	version: 4,
	operations: [{ op: 'remove', questionId: 'q-retired-in-a-later-bank' }],
});
const refused = ScannerGuided.applyPackSources({ imported: copyOf(BROKEN_PACK) });
check(!refused.ok && refused.errors.some(message => message.includes('q-retired-in-a-later-bank')),
	'a stored document that no longer matches the bank refuses with the failing operation named');
check(!ScannerGuided.appliedQuestionPacks().ok, 'the refusal stays visible to the panel');
check(!!ScannerGuided.questionById('q-p3-motion-actuation'), 'nothing partial applies from a refused document');
const reported = ScannerContent.text('pack.stored.invalid', {
	pack: 'example-company v4',
	errors: WorkbenchQuestionPack.composeQuestionPacks([copyOf(BROKEN_PACK)]).errors.join('; '),
});
check(/example-company v4/.test(reported) && /q-retired-in-a-later-bank/.test(reported),
	'the reported message names the pack and the reason');
check(panelSource.includes("contentText('pack.stored.invalid'"),
	'the panel reports that message on the pack surface');
ScannerGuided.applyPackSources({ imported: null, session: [] });

// ---- 7. The panel's import and remove surface ----

// Question packs is a part of the Organisation page, under its own heading.
check(/<h[34] class="settings-part-heading" id="settings-part-heading-packs">[^<]*\S[^<]*<\/h[34]>/.test(panelHtml),
	'settings carries a Question packs group');
check(/id="question-pack-input"[^>]*accept="\.json"/.test(panelHtml),
	'the import control takes a .json file');
check(/id="question-pack-remove-btn"/.test(panelHtml) && /id="question-pack-state"/.test(panelHtml),
	'the group carries a remove control and a state region');
check(/id="question-pack-status"[^>]*role="status"[^>]*aria-live="polite"/.test(panelHtml),
	'import and removal results are announced politely');
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const importHandler = functionSource('handleQuestionPackFile', 'scanner-panel');
check(importHandler.indexOf('composeQuestionPacks') !== -1
	&& orderedIn(importHandler, 'composeQuestionPacks', 'chrome.storage.local.set'),
	'the imported document is composed before anything is stored');
check(/if \(!result\.ok\) \{[\s\S]{0,200}pack\.panel\.refused[\s\S]{0,60}return;/.test(importHandler),
	'a refused document is reported and nothing is stored');
check(/await forgetPack\(\(\) => chrome\.storage\.local\.remove\('questionPack'\)\)/.test(functionSource('removePackInUse', 'scanner-panel')),
	'the remove control clears the stored document and the confirmed publisher keys');

if (failures) {
	console.error(`${failures} check(s) failed`);
	process.exit(1);
}
console.log('All Scanner pack import checks passed');
process.exit(0);
