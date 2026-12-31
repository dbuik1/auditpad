/* Smoke test — workbench-question-pack.js, the question pack composition.
   Drives the module directly in Node: whole-document validation and loud
   refusal, the three operations (add, remove, reword) and their layering
   bank → organisation → audit, the honesty rules — namespaced ids, no
   normative authority for pack additions, rewording keeping id and
   mapping stable, removals pruning every composed structure and
   re-populating the statement's not-assessed machinery — and the JSON
   Schema document staying in step with the runtime rules.
   Run: node tests/js/smoke_question_packs.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const AuditQuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
const FettleStatementData = require(path.join(ROOT, 'app', 'statement-data.js'));

let failures = 0;
function check(label, condition) {
	if (condition) { console.log(`PASS: ${label}`); }
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

function packDocument(layer, id, operations, extra) {
	return Object.assign({
		schema: 'fettle-question-pack', schemaVersion: 1, layer, id, version: 1, operations,
	}, extra || {});
}

function flatQuestions(config) {
	return Object.values(config).flat();
}

// ---- document validation ----

check('a well-formed remove document validates',
	WorkbenchQuestionPack.validatePackDocument(
		packDocument('organisation', 'org-example', [{ op: 'remove', questionId: 'q-p3-os-magnifier' }])
	).ok);
check('a wrong schema id is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		Object.assign(packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }]), { schema: 'fettle-profile' })
	).ok);
check('a future schema version is refused rather than guessed at',
	!WorkbenchQuestionPack.validatePackDocument(
		Object.assign(packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }]), { schemaVersion: 2 })
	).ok);
check('a profile layer name that packs do not use is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('jurisdiction', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }])
	).ok);
check('a missing pack version is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		(() => { const doc = packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }]); delete doc.version; return doc; })()
	).ok);
check('an optional provenance description validates',
	WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }], { description: 'Where these checks come from.' })
	).ok);
check('an empty provenance description is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }], { description: '  ' })
	).ok);
check('a moved check may be added back under its original bank id',
	WorkbenchQuestionPack.validatePackDocument(
		packDocument('organisation', 'x', [{ op: 'add', section: 'p2-keyboard', question: {
			id: 'q-p2-spellcheck', text: 'Does spellcheck keep working?', failOn: 'no',
			reportPrompt: 'Which free-text fields does the site provide?',
			relevantElements: ['Form'], allowBrowserImpact: true, needsBrowserConsistencyCheck: true,
			structuredDetails: [{ id: 'sd-a', text: 'Some fields do not offer spellcheck' }],
		} }])
	).ok);
check('an added id that is neither namespaced nor a bank id is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('organisation', 'x', [{ op: 'add', section: 'p2-keyboard', question: { id: 's-summary-copy', text: 'T?', failOn: 'no' } }])
	).ok);
check('re-adding a question the bank still carries refuses the composition',
	!WorkbenchQuestionPack.composeQuestionPacks([
		packDocument('organisation', 'x', [{ op: 'add', section: 'p2-keyboard', question: { id: 'q-p2-auth', text: 'T?', failOn: 'no' } }]),
	]).ok);
check('a malformed conditional input is rejected by name',
	WorkbenchQuestionPack.validatePackDocument(
		packDocument('organisation', 'x', [{ op: 'add', section: 'p3-magnification', question: {
			id: 'q-p3-win-magnifier', text: 'T?', failOn: 'no',
			conditionalInput: { id: 'q-p3-max-win-magnifier', label: 'Highest level:', type: 'slider', options: ['200'] },
		} }])
	).errors.some(error => error.includes('conditionalInput type')));
check('an unknown document field is rejected by name',
	WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-p2-auth' }], { notes: 'hello' })
	).errors.some(error => error.includes('notes')));
check('an empty operations list is rejected',
	!WorkbenchQuestionPack.validatePackDocument(packDocument('audit', 'x', [])).ok);
check('an unknown operation type is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'hide', questionId: 'q-p2-auth' }])
	).ok);
check('a reword with no fields to change is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-auth' }])
	).ok);
// ---- packs carry wording, never markup ----
// A pack travels between organisations as a file. Every renderer escapes
// what it inserts, and the document is refused as well, so a pack that
// carries angle brackets never reaches a renderer to begin with.
check('a reword carrying markup in its text is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-auth', text: 'Does it work? <span id="pack-markup">x</span>' }])
	).ok);
check('a reword carrying markup in its tip or heading is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-auth', tip: 'Check <b>this</b>' }])
	).ok
	&& !WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-auth', heading: 'Area <b>one</b>' }])
	).ok);
check('an added question carrying markup in text, tip or heading is rejected',
	['text', 'tip', 'heading'].every(field => !WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: Object.assign(
			{ id: 'qx-org-check', text: 'T?', failOn: 'no' }, { [field]: 'A? <img src="x">' })
		}])
	).ok));
check('an added question carrying markup in a structuredDetails text is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: {
			id: 'qx-org-check', text: 'T?', failOn: 'no',
			structuredDetails: [{ id: 'sd-a', text: 'Some fields <b>fail</b>' }],
		} }])
	).ok);
check('an added question carrying markup in a conditionalInput label is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p3-magnification', question: {
			id: 'qx-org-check', text: 'T?', failOn: 'no',
			conditionalInput: { id: 'qx-org-level', label: 'Highest <b>level</b>', type: 'datalist', options: ['200'] },
		} }])
	).ok);
check('the shared bank itself carries no markup in the fields a pack may reword',
	flatQuestions(AuditQuestionBank.checklistConfig).every(question =>
		['text', 'tip', 'heading'].every(field => typeof question[field] !== 'string' || !/[<>]/.test(question[field]))));

// ---- short names ----
// A pack may name a check it adds or rewords with a few words, which the
// Scanner shows where the full question is too long; a check without one
// keeps the name derived from its question.
function addWithShortName(shortName) {
	return packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: {
		id: 'qx-org-jargon', text: 'Is the page free of unexplained jargon?', failOn: 'no', shortName,
	} }]);
}
function composedQuestion(result, id) {
	const all = flatQuestions(result.effective.checklistConfig);
	return all.find(question => question.id === id)
		|| all.map(question => question.subQuestion).find(sub => sub && sub.id === id);
}
check('an added question may carry a short name, and composition keeps it',
	(() => {
		const result = WorkbenchQuestionPack.composeQuestionPacks([addWithShortName('Unexplained jargon')]);
		return result.ok && composedQuestion(result, 'qx-org-jargon').shortName === 'Unexplained jargon';
	})());
check('an added question without a short name composes without one',
	(() => {
		const result = WorkbenchQuestionPack.composeQuestionPacks([addWithShortName(undefined)]);
		return result.ok && !('shortName' in composedQuestion(result, 'qx-org-jargon'));
	})());
check('a reword may set only a short name, replacing the bank\'s',
	(() => {
		const result = WorkbenchQuestionPack.composeQuestionPacks([
			packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-error-contrast', shortName: 'Error colours' }]),
		]);
		const question = composedQuestion(result, 'q-p2-error-contrast');
		return result.ok && question.shortName === 'Error colours'
			&& question.text === composedQuestion(WorkbenchQuestionPack.composeQuestionPacks([]), 'q-p2-error-contrast').text
			&& result.rewordedQuestionIds.includes('q-p2-error-contrast');
	})());
check('a reword of the text alone drops the bank\'s short name, so the name is derived from the new question',
	(() => {
		const result = WorkbenchQuestionPack.composeQuestionPacks([
			packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-error-contrast', text: 'Do error messages stand out without colour?' }]),
		]);
		return result.ok && !('shortName' in composedQuestion(result, 'q-p2-error-contrast'));
	})());
check('a reword of the text with a short name keeps the one it gives',
	(() => {
		const result = WorkbenchQuestionPack.composeQuestionPacks([
			packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-error-contrast', text: 'Do error messages stand out without colour?', shortName: 'Error emphasis' }]),
		]);
		return result.ok && composedQuestion(result, 'q-p2-error-contrast').shortName === 'Error emphasis';
	})());
check('a reword of the tip alone keeps the bank\'s short name',
	(() => {
		const result = WorkbenchQuestionPack.composeQuestionPacks([
			packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-error-contrast', tip: 'Measure the error text against its background.' }]),
		]);
		return result.ok && composedQuestion(result, 'q-p2-error-contrast').shortName === composedQuestion(WorkbenchQuestionPack.composeQuestionPacks([]), 'q-p2-error-contrast').shortName;
	})());
check('a sub-question may take a short name by reword',
	(() => {
		const parent = flatQuestions(AuditQuestionBank.checklistConfig).find(question => question.subQuestion);
		const result = WorkbenchQuestionPack.composeQuestionPacks([
			packDocument('audit', 'x', [{ op: 'reword', questionId: parent.subQuestion.id, shortName: 'Follow-up' }]),
		]);
		return result.ok && composedQuestion(result, parent.subQuestion.id).shortName === 'Follow-up';
	})());
check('a short name of eight words and sixty characters is accepted',
	WorkbenchQuestionPack.validatePackDocument(addWithShortName('One two three four five six seven eight')).ok
	&& WorkbenchQuestionPack.validatePackDocument(addWithShortName(`${'a'.repeat(29)} ${'b'.repeat(30)}`)).ok);
check('a short name past eight words is refused, naming the limit',
	WorkbenchQuestionPack.validatePackDocument(addWithShortName('One two three four five six seven eight nine'))
		.errors.some(error => /\b8\b/.test(error)));
check('a short name past sixty characters is refused, naming the limit',
	WorkbenchQuestionPack.validatePackDocument(addWithShortName('a'.repeat(61)))
		.errors.some(error => /\b60\b/.test(error)));
check('an empty, blank or non-string short name is refused',
	['', '   ', 42, null].every(value => !WorkbenchQuestionPack.validatePackDocument(addWithShortName(value)).ok));
check('a short name with spaces at either end, a line break or doubled spaces is refused',
	[' Jargon', 'Jargon ', 'Plain\nwords', 'Plain  words', 'Plain\twords']
		.every(value => !WorkbenchQuestionPack.validatePackDocument(addWithShortName(value)).ok));
check('a short name carrying markup is refused',
	!WorkbenchQuestionPack.validatePackDocument(addWithShortName('Jargon <b>x</b>')).ok
	&& !WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-auth', shortName: '<i>Sign</i>' }])
	).ok);
check('a reword short name is held to the same rules',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p2-auth', shortName: 'One two three four five six seven eight nine' }])
	).ok);
check('every short name the bank carries would pass the pack rules',
	flatQuestions(AuditQuestionBank.checklistConfig)
		.flatMap(question => [question, question.subQuestion].filter(Boolean))
		.filter(question => question.shortName !== undefined)
		.every(question => WorkbenchQuestionPack.validatePackDocument(addWithShortName(question.shortName)).ok));
check('the module states its short name limits',
	WorkbenchQuestionPack.SHORT_NAME_MAX_WORDS === 8 && WorkbenchQuestionPack.SHORT_NAME_MAX_LENGTH === 60);

check('an added question without the qx- namespace is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: { id: 'q-sneaky', text: 'T?', failOn: 'no' } }])
	).ok);
check('an added question cannot claim normative authority',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: { id: 'qx-org-check', text: 'T?', failOn: 'no', category: 'wcag-requirement' } }])
	).ok);
check('an added question cannot claim jurisdictional authority',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: { id: 'qx-org-check', text: 'T?', failOn: 'no', category: 'uk-regulatory-practice' } }])
	).ok);
check('an added mapping to a criterion outside the catalogue is rejected',
	WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: { id: 'qx-org-check', text: 'T?', failOn: 'no', criteria: ['9.9.9'] } }])
	).errors.some(error => error.includes('9.9.9')));
check('an added question without failOn is rejected',
	!WorkbenchQuestionPack.validatePackDocument(
		packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', question: { id: 'qx-org-check', text: 'T?' } }])
	).ok);

// ---- composition: identity ----

const identity = WorkbenchQuestionPack.composeQuestionPacks([]);
check('no documents compose to the bank itself',
	identity.ok && identity.effective === AuditQuestionBank && identity.packs.length === 0);

// ---- composition: the three operations over two layers ----

const organisationPack = packDocument('organisation', 'example-organisation', [
	{ op: 'remove', questionId: 'q-p3-motion-actuation' },
	{ op: 'remove', questionId: 'q-p1-links-underlined' },
	{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?', tip: 'Organisation wording.' },
	{ op: 'add', section: 'p5-compliance', after: 'q-p5-help-section', question: {
		id: 'qx-exampleorg-plain-language', text: 'Is the page free of unexplained jargon?', tip: 'House style guide.',
		failOn: 'no', criteria: ['3.1.2'], passText: 'The pages tested used plain language throughout.',
	} },
	{ op: 'add', section: 'p1-visual', question: { id: 'qx-exampleorg-house-style', text: 'Does the page follow the house style?', failOn: 'no' } },
], { version: 3 });
const auditPack = packDocument('audit', 'spring-audit', [
	{ op: 'remove', questionId: 'qx-exampleorg-house-style' },
]);
const composed = WorkbenchQuestionPack.composeQuestionPacks([organisationPack, auditPack]);
check('a two-layer composition succeeds', composed.ok);
const effective = composed.effective;

check('a removed question leaves the checklist',
	!flatQuestions(effective.checklistConfig).some(question => question.id === 'q-p3-motion-actuation'));
check('the bank itself is never edited by composition',
	flatQuestions(AuditQuestionBank.checklistConfig).some(question => question.id === 'q-p3-motion-actuation'));
check('a removed sub-question leaves its parent, which survives',
	(() => {
		const parent = flatQuestions(effective.checklistConfig).find(question => question.id === 'q-p1-links-meaningful');
		return parent && parent.subQuestion === undefined;
	})());
check('the bank parent keeps its sub-question',
	!!flatQuestions(AuditQuestionBank.checklistConfig).find(question => question.id === 'q-p1-links-meaningful').subQuestion);
check('rewording changes display text in place',
	flatQuestions(effective.checklistConfig).find(question => question.id === 'q-p2-visible-labels').text === 'Does every field carry a visible label in the house wording?');
check('rewording keeps the question id, mapping and authority stable',
	(() => {
		const question = flatQuestions(effective.checklistConfig).find(entry => entry.id === 'q-p2-visible-labels');
		return question.contentAuthority === AuditQuestionBank.checkAuthority('q-p2-visible-labels')
			&& (effective.questionCriteriaMap['q-p2-visible-labels'] || []).join(',') === (AuditQuestionBank.questionCriteriaMap['q-p2-visible-labels'] || []).join(',');
	})());
check('an added question lands after its named position',
	(() => {
		const ids = effective.checklistConfig['p5-compliance'].map(question => question.id);
		return ids.indexOf('qx-exampleorg-plain-language') === ids.indexOf('q-p5-help-section') + 1;
	})());
check('an added question defaults to organisation-policy authority',
	(() => {
		const metadata = effective.checkAuthority('qx-exampleorg-plain-language');
		return metadata && metadata.authority === 'policy' && metadata.category === 'organisation-policy';
	})());
check('an added mapping joins the effective criterion map',
	(effective.criterionQuestionMap['3.1.2'] || []).includes('qx-exampleorg-plain-language'));
check('the audit layer can remove an organisation-layer addition',
	!flatQuestions(effective.checklistConfig).some(question => question.id === 'qx-exampleorg-house-style')
	&& !composed.addedQuestionIds.includes('qx-exampleorg-house-style')
	&& !composed.removedQuestionIds.includes('qx-exampleorg-house-style'));
check('the effective authority metadata still covers exactly the user-facing checks',
	effective.validateAuthorityCoverage().length === 0);
check('provenance names each pack with layer, id, version and operation count',
	JSON.stringify(composed.packs) === JSON.stringify([
		{ layer: 'organisation', id: 'example-organisation', version: 3, operationCount: 5 },
		{ layer: 'audit', id: 'spring-audit', version: 1, operationCount: 1 },
	]));

// ---- removals disappear from every composed structure ----

check('a removed question leaves the guided stages',
	!effective.guidedStages.some(stage => stage.entries.some(entry => entry.kind === 'question' && entry.id === 'q-p3-motion-actuation')));
check('a removed question leaves the scan clusters and their gate defaults stay valid',
	Object.values(effective.scanConfigs).every(config => {
		const clusterIds = new Set(config.clusters.map(cluster => cluster.id));
		return config.clusters.every(cluster => !cluster.ids.includes('q-p3-motion-actuation'))
			&& config.defaultActive.every(id => clusterIds.has(id));
	}));
check('a removed question leaves the element-type reminders',
	effective.elementTypes.every(type => !type.questions.includes('q-p3-motion-actuation')));
check('a removed question leaves the effective criterion map',
	Object.values(effective.criterionQuestionMap).every(ids => !ids.includes('q-p3-motion-actuation')));

// ---- guided placement of added questions ----

function guidedQuestionIndex(bank, stageId, questionId) {
	const stage = bank.guidedStages.find(entry => entry.id === stageId);
	return stage ? stage.entries.findIndex(entry => entry.kind === 'question' && entry.id === questionId) : -1;
}
function clusterHolding(bank, questionId) {
	for (const key of ['visualClusters', 'keyboardClusters', 'formsClusters', 'assistiveTechClusters']) {
		for (const cluster of bank[key]) {
			const index = cluster.ids.indexOf(questionId);
			if (index !== -1) return { list: key, cluster: cluster.id, index, ids: cluster.ids };
		}
	}
	return null;
}

check('an added question joins the guided stage entry after its anchor',
	guidedQuestionIndex(effective, 'content', 'qx-exampleorg-plain-language')
		=== guidedQuestionIndex(effective, 'content', 'q-p5-help-section') + 1);
const clusterPlacement = WorkbenchQuestionPack.composeQuestionPacks([
	packDocument('organisation', 'example-organisation', [
		{ op: 'add', section: 'p1-visual', after: 'q-p1-color-only', question: { id: 'qx-exampleorg-brand', text: 'T?', failOn: 'no' } },
		{ op: 'add', section: 'p2-keyboard', after: 'q-p2-visible-labels', question: { id: 'qx-exampleorg-form-tone', text: 'T?', failOn: 'no' } },
		{ op: 'add', section: 'p1-visual', question: { id: 'qx-exampleorg-tail', text: 'T?', failOn: 'no' } },
	]),
]).effective;
check('a cluster-hosted anchor places the addition in the same scan cluster',
	(() => {
		const location = clusterHolding(clusterPlacement, 'qx-exampleorg-brand');
		return location && location.cluster === 'general' && location.ids[location.index - 1] === 'q-p1-color-only';
	})());
check('a forms-cluster anchor places the addition in the forms scan',
	(() => {
		const location = clusterHolding(clusterPlacement, 'qx-exampleorg-form-tone');
		return location && location.cluster === 'forms' && location.ids[location.index - 1] === 'q-p2-visible-labels';
	})());
check('an addition without a position follows its section\'s last placed question',
	(() => {
		const location = clusterHolding(clusterPlacement, 'qx-exampleorg-tail');
		return location && location.ids[location.index - 1] === 'q-p1-page-title';
	})());
check('the bank\'s guided structures never gain pack questions',
	AuditQuestionBank.visualClusters.every(cluster => cluster.ids.every(id => !id.startsWith('qx-')))
	&& AuditQuestionBank.guidedStages.every(stage => stage.entries.every(entry => entry.kind !== 'question' || !entry.id.startsWith('qx-'))));
const replacedSection = WorkbenchQuestionPack.composeQuestionPacks([
	packDocument('organisation', 'example-organisation', [
		{ op: 'remove', questionId: 'q-p5-captions' },
		{ op: 'remove', questionId: 'q-p5-audio-description' },
		{ op: 'remove', questionId: 'q-p5-transcript' },
		{ op: 'remove', questionId: 'q-p5-audio-control' },
		{ op: 'remove', questionId: 'q-p5-pdf-accessible' },
		{ op: 'add', section: 'p5-media', question: { id: 'qx-exampleorg-media-policy', text: 'T?', failOn: 'no' } },
	]),
]).effective;
check('a fully replaced section still reaches the guided flow through its host stage',
	guidedQuestionIndex(replacedSection, 'content', 'qx-exampleorg-media-policy') !== -1);
const removedAnchor = WorkbenchQuestionPack.composeQuestionPacks([
	packDocument('organisation', 'example-organisation', [
		{ op: 'add', section: 'p5-compliance', after: 'q-p5-multiple-ways', question: { id: 'qx-exampleorg-nav', text: 'T?', failOn: 'no' } },
	]),
	packDocument('audit', 'one-off', [
		{ op: 'remove', questionId: 'q-p5-multiple-ways' },
	]),
]).effective;
check('an addition whose anchor a later layer removed lands where the anchor was',
	guidedQuestionIndex(removedAnchor, 'content', 'qx-exampleorg-nav')
		=== guidedQuestionIndex(removedAnchor, 'content', 'q-p5-consistent-navigation') - 1);
refuses('adding into a workflow-only section refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'add', section: 'summary', question: { id: 'qx-org-extra', text: 'T?', failOn: 'no' } }])],
	'no checklist questions');

// ---- statement honesty: the machinery that matters most ----

const statement = FettleStatementData.deriveStatementData({}, effective);
check('removing the only question for a criterion re-populates notAssessedCriteria',
	statement.notAssessedCriteria.some(entry => entry.criterion === '2.5.4'));
check('the bank without packs identifies the criterion with no link',
	FettleStatementData.deriveStatementData({}).notAssessedCriteria.map(entry => entry.criterion).join() === '1.4.13');
check('a criterion the question set cannot test keeps full compliance out of reach',
	statement.openCriteria.some(entry => entry.criterion === '2.5.4'));
const answered = FettleStatementData.deriveStatementData({
	checklist: {
		'qx-exampleorg-plain-language': { answer: 'no', reportText: 'Jargon was unexplained on the pages tested.' },
		'q-p3-motion-actuation': { answer: 'no', reportText: 'A recorded answer to a question this pack removed.' },
	},
}, effective);
check('a failing added question reaches its mapped criterion in the statement',
	answered.failingCriteria.some(entry => entry.criterion === '3.1.2'
		&& entry.manual.some(record => record.questionId === 'qx-exampleorg-plain-language')));
check('an answer to a removed question is kept but never counts in the statement',
	!answered.failingCriteria.some(entry => entry.criterion === '2.5.4')
	&& !answered.unmappedFailingChecks.some(record => record.questionId === 'q-p3-motion-actuation'));
const unmappedEffective = WorkbenchQuestionPack.composeQuestionPacks([
	packDocument('organisation', 'example-organisation', [
		{ op: 'add', section: 'p1-visual', question: { id: 'qx-exampleorg-tone', text: 'Is the tone appropriate?', failOn: 'no' } },
	]),
]).effective;
check('a failing unmapped added question surfaces as a practice check',
	FettleStatementData.deriveStatementData({
		checklist: { 'qx-exampleorg-tone': { answer: 'no', reportText: 'Tone issues.' } },
	}, unmappedEffective).unmappedFailingChecks.some(record => record.questionId === 'qx-exampleorg-tone'));

// ---- loud refusal of context errors ----

function refuses(label, documents, fragment) {
	const result = WorkbenchQuestionPack.composeQuestionPacks(documents);
	check(label, !result.ok && result.errors.some(error => error.includes(fragment)));
}
refuses('removing an unknown question refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'remove', questionId: 'q-does-not-exist' }])], 'q-does-not-exist');
refuses('removing a workflow surface refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'remove', questionId: 's-summary-text' }])], 's-summary-text');
refuses('rewording the automated finding logger refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'reword', questionId: 'p1-automated-findings', text: 'New' }])], 'p1-automated-findings');
refuses('adding into an unknown section refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'add', section: 'p9-extra', question: { id: 'qx-org-check', text: 'T?', failOn: 'no' } }])], 'p9-extra');
refuses('adding after a question outside the section refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'add', section: 'p1-visual', after: 'q-p2-auth', question: { id: 'qx-org-check', text: 'T?', failOn: 'no' } }])], 'q-p2-auth');
refuses('adding a duplicate id refuses the whole composition',
	[packDocument('audit', 'x', [
		{ op: 'add', section: 'p1-visual', question: { id: 'qx-org-check', text: 'T?', failOn: 'no' } },
		{ op: 'add', section: 'p1-visual', question: { id: 'qx-org-check', text: 'T?', failOn: 'no' } },
	])], 'qx-org-check');
refuses('two packs on the same layer refuse the whole composition',
	[
		packDocument('audit', 'first-audit-pack', [{ op: 'remove', questionId: 'q-p2-auth' }]),
		packDocument('audit', 'second-audit-pack', [{ op: 'remove', questionId: 'q-p2-drag' }]),
	], 'first-audit-pack');
refuses('rewording a sub-question heading refuses the whole composition',
	[packDocument('audit', 'x', [{ op: 'reword', questionId: 'q-p1-links-underlined', heading: 'New heading' }])], 'q-p1-links-underlined');

// ---- JSON Schema document consistency ----

const schemaDocument = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'fettle-question-pack-v1.schema.json'), 'utf8'));
check('the schema document pins the runtime schema id and version',
	schemaDocument.properties.schema.const === WorkbenchQuestionPack.PACK_SCHEMA
	&& schemaDocument.properties.schemaVersion.const === WorkbenchQuestionPack.PACK_SCHEMA_VERSION);
check('the schema document lists the runtime layers',
	JSON.stringify(schemaDocument.properties.layer.enum) === JSON.stringify(Array.from(WorkbenchQuestionPack.PACK_LAYERS)));
const schemaOperations = schemaDocument.properties.operations.items.oneOf;
check('the schema document covers exactly the three operations',
	JSON.stringify(schemaOperations.map(entry => entry.properties.op.const).sort()) === JSON.stringify(['add', 'remove', 'reword']));
const schemaAdd = schemaOperations.find(entry => entry.properties.op.const === 'add');
const schemaReword = schemaOperations.find(entry => entry.properties.op.const === 'reword');
check('the schema document offers the qx- namespace and the restored-bank-id form for added ids',
	JSON.stringify(schemaAdd.properties.question.properties.id.oneOf.map(entry => entry.pattern))
	=== JSON.stringify(['^qx-[a-z0-9]+(-[a-z0-9]+)+$', '^q-p[1-5]-[a-z0-9]+(-[a-z0-9]+)*$']));
check('the schema document carries the evidence-shape fields a moved check keeps',
	['reportPrompt', 'relevantElements', 'allowBrowserImpact', 'needsBrowserConsistencyCheck',
		'structuredDetails', 'conditionalInput']
		.every(field => !!schemaAdd.properties.question.properties[field]));
check('the schema document refuses markup in every field a pack words',
	[schemaReword.properties.text, schemaReword.properties.tip, schemaReword.properties.heading,
		schemaAdd.properties.question.properties.text, schemaAdd.properties.question.properties.tip,
		schemaAdd.properties.question.properties.heading,
		schemaAdd.properties.question.properties.structuredDetails.items.properties.text,
		schemaAdd.properties.question.properties.conditionalInput.properties.label]
		.every(field => field && field.pattern === '^[^<>]*$'));
check('the schema document holds short names to the runtime rules',
	[schemaReword.properties.shortName, schemaAdd.properties.question.properties.shortName].every(field => {
		if (!field || field.type !== 'string' || field.minLength !== 1
			|| field.maxLength !== WorkbenchQuestionPack.SHORT_NAME_MAX_LENGTH) return false;
		const pattern = new RegExp(field.pattern);
		return pattern.test('Unexplained jargon') && pattern.test('One two three four five six seven eight')
			&& !pattern.test('One two three four five six seven eight nine')
			&& !pattern.test(' Jargon') && !pattern.test('Plain  words') && !pattern.test('Jargon <b>');
	})
	&& !schemaAdd.properties.question.required.includes('shortName')
	&& schemaReword.anyOf.some(entry => JSON.stringify(entry.required) === '["shortName"]'));
check('the schema document allows the optional provenance description',
	schemaDocument.properties.description.type === 'string'
	&& !schemaDocument.required.includes('description'));
check('the schema document offers no normative or jurisdictional category',
	schemaAdd.properties.question.properties.category.enum.every(category =>
		category !== 'wcag-requirement' && category !== 'uk-regulatory-practice'));

if (failures) {
	console.error(`${failures} check(s) failed`);
	process.exit(1);
}
console.log('smoke_question_packs: all checks passed');
process.exit(0);
