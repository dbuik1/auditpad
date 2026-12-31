const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const bank = require(path.join(ROOT, 'shared', 'question-bank.js'));
const prose = require(path.join(ROOT, 'shared', 'report-prose.js'));
const guided = require(path.join(ROOT, 'shared', 'guided.js'));
const exporter = require(path.join(ROOT, 'shared', 'export.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log('PASS: ' + message);
	else { console.error('FAIL: ' + message); failures++; }
}

// Like the question bank, report-prose.js is authored at the repository
// root and mirrored byte-identically here, because an extension can only
// load files inside its own directory. Drift would let the two products
// word the same finding differently while every smoke stayed green.
check(
	fs.readFileSync(path.join(ROOT, '..', 'app', 'report-prose.js'), 'utf8')
	=== fs.readFileSync(path.join(ROOT, 'shared', 'report-prose.js'), 'utf8'),
	'the root and extension report-prose copies are byte-identical'
);

const questionIds = [];
Object.values(bank.checklistConfig).flat().forEach(question => {
	if (!question || !question.id || question.type) return;
	questionIds.push(question.id);
	if (question.subQuestion && question.subQuestion.id) questionIds.push(question.subQuestion.id);
});
check(questionIds.every(id => prose.classifiedQuestionIds.includes(id))
	&& prose.classifiedQuestionIds.every(id => questionIds.includes(id)),
	'every answerable question has an explicit curated pass template');

const snapshots = {
	pass: prose.generatedText('q-p2-keyboard-access', 'yes', 'no', ''),
	fail: prose.generatedText('q-p1-color-only', 'yes', 'yes', 'Colour alone marks the required fields.'),
	na: prose.generatedText('q-p5-captions', 'na', 'no', 'No prerecorded video was present in the sample pages.'),
	unknown: prose.generatedText('q-new-check', 'yes', 'no', ''),
};
check(JSON.stringify(snapshots) === JSON.stringify({
	pass: 'Every control checked could be reached and operated with the keyboard by itself.',
	fail: 'Colour alone marks the required fields.',
	na: 'No prerecorded video was present in the sample pages.',
	unknown: 'The auditor recorded this check as passing for the pages tested.',
}), 'pass, fail, N/A and neutral-fallback semantics match the approved snapshots');
check(!/all|always|site worked correctly/i.test(snapshots.unknown),
	'the neutral fallback cannot broaden the recorded result');

const state = guided.defaultGuided();
guided.applyAnswer(state, 'q-p2-keyboard-access', { answer: 'yes', note: 'Keyboard evidence note.' });
const answer = state.answers['q-p2-keyboard-access'];
check(answer.note === 'Keyboard evidence note.'
	&& answer.reportText === snapshots.pass
	&& answer.reportTextProvenance.source === 'generated',
	'evidence note and generated report text are stored separately');
guided.applyAnswer(state, 'q-p2-keyboard-access', { reportText: 'Keyboard access was confirmed across the sampled workflows.' });
check(state.answers['q-p2-keyboard-access'].reportTextProvenance.source === 'edited'
	&& state.answers['q-p2-keyboard-access'].note === 'Keyboard evidence note.',
	'editing generated report text records edited provenance without changing the evidence note');

const testerState = guided.defaultGuided();
guided.applyAnswer(testerState, 'q-p1-color-only', { reportText: 'Tester-authored draft.' });
guided.applyAnswer(testerState, 'q-p1-color-only', { answer: 'yes', note: 'Evidence stays separate.' });
check(testerState.answers['q-p1-color-only'].reportText === 'Tester-authored draft.'
	&& testerState.answers['q-p1-color-only'].reportTextProvenance.source === 'tester',
	'original tester prose remains tester-authored when an answer is added');

const legacy = guided.normaliseGuided({
	answers: {
		'q-p5-captions': {
			answer: 'na',
			note: 'Legacy note.',
			narrative: 'Legacy narrative.',
			reportText: 'Imported historical prose.',
		},
	},
});
check(legacy.answers['q-p5-captions'].note === 'Legacy note.'
	&& legacy.answers['q-p5-captions'].narrative === 'Legacy narrative.'
	&& legacy.answers['q-p5-captions'].reportTextProvenance.source === 'imported',
	'legacy note and narrative fields survive provenance normalisation');

const cleared = guided.defaultGuided();
guided.applyAnswer(cleared, 'q-p2-keyboard-access', { answer: 'yes' });
guided.applyAnswer(cleared, 'q-p2-keyboard-access', { answer: '' });
check(!cleared.answers['q-p2-keyboard-access'],
	'explicit answer clearing removes generated report text with the whole answer entry');

const session = {
	scannerVersion: '0.4.0',
	engineVersion: '4.12.1',
	browser: { name: 'Chrome', version: '138' },
	pages: {},
	findings: [],
	guided: legacy,
};
const envelope = exporter.buildScannerExport(session, { exportedAt: '2026-07-23T12:00:00.000Z' });
const exported = envelope.checklistAnswers.find(item => item.question === 'q-p5-captions');
check(envelope.version === 2
	&& exported.note === 'Legacy note.'
	&& exported.narrative === 'Legacy narrative.'
	&& exported.reportText === 'Imported historical prose.'
	&& exported.reportTextProvenance.source === 'imported'
	&& exported.reportTextProvenance.contentVersion === 1
	&& exported.reportTextProvenance.templateVersion === 1,
	'Scanner export preserves report text, provenance, versions and legacy evidence fields');
check(exporter.validateScannerExport(envelope).length === 0,
	'report-text provenance export validates cleanly');

if (!failures) console.log('All report-prose checks passed.');
process.exit(failures ? 1 : 0);
