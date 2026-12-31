// Focused smoke for tools/score_feedback.js, the feedback scorer.
//
// The scorer reads a feedback file exported from AI settings and prints
// precision per feature, per prompt version, per writing style, per writing
// mode, per coach note kind, per grounding mode, and per image purpose,
// capture route and Not right reason for image readings, with
// counts and abstentions. It is pure: it reads one file and opens no
// connection. Scored here against an invented fixture whose counts are known.
//
// Run: node tests/js/smoke_ai_feedback_scorer.js
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'tools', 'score_feedback.js');
const FIXTURE = path.join(__dirname, 'fixtures', 'ai-feedback-invented.json');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const { isAbstention, scoreFeedback, reportLines, main } = require(TOOL);

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('Feedback scorer');

const document = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const score = scoreFeedback(document);
const row = (rows, key) => rows.find(item => item.key === key) || {};

// ---- the fixture is a feedback set of invented records --------------------
check('the fixture is a feedback set in the shared shape',
	document.schema === FettleAi.FEEDBACK_SET_SCHEMA && document.containsAuditContent === true && document.records.length === 11);
check('every scored fixture record round-trips through the shared record builder',
	document.records.filter(record => FettleAi.featureById(record.feature))
		.every(record => JSON.stringify(FettleAi.feedbackRecord(Object.assign({}, record))) === JSON.stringify(record)));
check('the fixture is neutral: no address but example.test, no email address',
	// A style reference carries an @ before its version, so an address is
	// an @ between a name and a dotted domain.
	!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(JSON.stringify(document)) && !/https?:\/\/(?!example\.test)/.test(JSON.stringify(document)));

// ---- counts and precision --------------------------------------------------
check('a record naming no known feature is skipped and counted as skipped', score.records === 10 && score.skipped === 1);
const polish = row(score.byFeature, 'criterion-prose-polish');
check('per feature: shown, rated, useful, not right and unrated are counted',
	polish.shown === 3 && polish.rated === 2 && polish.useful === 1 && polish.notRight === 1 && polish.unrated === 1,
	JSON.stringify(polish));
check('per feature: precision is useful over rated', polish.precision === 0.5 && row(score.byFeature, 'finding-description-draft').precision === 1);
check('per feature: what the auditor did is counted beside the ratings',
	polish.accepted === 2 && polish.dismissed === 1 && polish.editedAfterAccept === 1, JSON.stringify(polish));
const coach = row(score.byFeature, 'testing-coach');
check('an answer that offered nothing is an abstention, not a shown result',
	coach.records === 6 && coach.shown === 5 && coach.abstentions === 1 && coach.rated === 4 && coach.precision === 0.5, JSON.stringify(coach));
check('per coach note kind: each kind is scored on its own',
	score.byCoachKind.map(item => item.key).join(',') === 'missing-evidence,possible-exception,related-consideration,scope-question'
	&& row(score.byCoachKind, 'possible-exception').precision === 0.5
	&& row(score.byCoachKind, 'missing-evidence').precision === 1
	&& row(score.byCoachKind, 'related-consideration').precision === 0,
	JSON.stringify(score.byCoachKind));
check('a kind nobody rated has no precision rather than a zero',
	row(score.byCoachKind, 'scope-question').rated === 0 && row(score.byCoachKind, 'scope-question').precision === null
	&& row(score.byCoachKind, 'scope-question').unrated === 1);
const curated = row(score.byGrounding, 'curated');
check('per grounding mode: each mode is scored on its own, with its abstentions',
	score.byGrounding.map(item => item.key).join(',') === 'curated,model'
	&& curated.shown === 3 && curated.useful === 2 && curated.notRight === 1 && curated.abstentions === 1
	&& Math.abs(curated.precision - 2 / 3) < 1e-9 && row(score.byGrounding, 'model').precision === 0,
	JSON.stringify(score.byGrounding));

// ---- prompt version, writing style and writing mode ------------------------
check('per prompt version: each version of a feature is scored on its own',
	row(score.byPromptVersion, 'criterion-prose-polish v3').precision === 1
	&& row(score.byPromptVersion, 'criterion-prose-polish v3').unrated === 1
	&& row(score.byPromptVersion, 'criterion-prose-polish v2').precision === 0
	&& row(score.byPromptVersion, 'testing-coach v2').precision === 0.5,
	JSON.stringify(score.byPromptVersion));
check('a rating saved under a test build\'s version 1 is never added to those of the released version 1',
	(() => {
		const rated = (id, verdict, promptSet) => FettleAi.feedbackRecord({ id, feature: 'template-mapping-assist', promptVersion: 1, promptSet, output: { body: 'end' }, verdict });
		const rows = scoreFeedback([rated('fb-old', 'not-right'), rated('fb-new', 'useful', FettleAi.PROMPT_SET)]).byPromptVersion;
		return rows.length === 2 && row(rows, 'template-mapping-assist v1').precision === 0 && row(rows, 'template-mapping-assist v1 (release)').precision === 1;
	})());
check('per writing style: each style is scored on its own, and records naming none are left out',
	score.byStyle.map(item => item.key).join(',') === 'example-organisation-style@1,neutral@1'
	&& row(score.byStyle, 'example-organisation-style@1').precision === 1
	&& row(score.byStyle, 'neutral@1').records === 3 && row(score.byStyle, 'neutral@1').precision === 0.5,
	JSON.stringify(score.byStyle));
check('per writing mode: each mode is scored on its own',
	score.byMode.map(item => item.key).join(',') === 'house-style,proofread'
	&& Math.abs(row(score.byMode, 'house-style').precision - 2 / 3) < 1e-9
	&& row(score.byMode, 'proofread').precision === null && row(score.byMode, 'proofread').unrated === 1,
	JSON.stringify(score.byMode));
check('results the reply check repaired are counted beside the ratings',
	polish.repaired === 1 && row(score.byFeature, 'finding-description-draft').repaired === 1 && coach.repaired === 0
	&& row(score.byStyle, 'example-organisation-style@1').repaired === 1);
check('a record keeps its style, its mode and its repair count, and drops what it cannot name',
	(() => {
		const built = FettleAi.feedbackRecord({ id: 'fb-x', feature: 'criterion-prose-polish', style: 'neutral@1', mode: 'proofread', repairs: 0 });
		const bad = FettleAi.feedbackRecord({ id: 'fb-y', feature: 'criterion-prose-polish', style: '', mode: 'rewrite-everything', repairs: -1 });
		return built.style === 'neutral@1' && built.mode === 'proofread' && built.repairs === 0
			&& !('style' in bad) && !('mode' in bad) && !('repairs' in bad);
	})());
check('the repair count is the repairs the check made, not the ones it only noted',
	FettleAi.repairCount(Object.defineProperty({}, 'houseStyleRepairs', { value: [{ repaired: true }, { repaired: false }, { repaired: true }] })) === 2
	&& FettleAi.repairCount({ description: 'x' }) === undefined && FettleAi.repairCount(null) === undefined);

// ---- image readings: purpose, capture route and reason ---------------------
{
	const VISION = 'alt-text-vision-check';
	const reading = (id, verdict, purpose, capture, reason, fit = 'missing_information') => FettleAi.feedbackRecord({
		id, product: 'scanner', feature: VISION, output: { purpose, fit, omitted: 'the figures' },
		verdict, reason, imageSent: true, vision: { purpose, fit, capture }, recordedAt: '2026-10-20T09:00:00.000Z',
	});
	const vision = scoreFeedback([
		reading('fb-v1', 'useful', 'informative', 'fetched'),
		reading('fb-v2', 'not-right', 'informative', 'fetched', 'missed-context'),
		reading('fb-v3', 'not-right', 'functional', 'tab', 'wrong-purpose', 'wrong_function'),
		reading('fb-v4', 'useful', 'functional', 'partial', 'wrong-purpose'),
	]);
	check('per image purpose: each purpose is scored on its own',
		row(vision.byImagePurpose, 'informative').precision === 0.5 && row(vision.byImagePurpose, 'functional').precision === 0.5,
		JSON.stringify(vision.byImagePurpose));
	check('per capture route: each way the image was obtained is scored on its own',
		vision.byImageCapture.map(item => item.key).join(',') === 'fetched,partial,tab'
		&& row(vision.byImageCapture, 'tab').precision === 0 && row(vision.byImageCapture, 'partial').precision === 1);
	check('per reason: each Not right reason is counted, and a Useful rating carries none',
		vision.byReason.map(item => item.key).join(',') === 'missed-context,wrong-purpose'
		&& row(vision.byReason, 'wrong-purpose').notRight === 1 && row(vision.byReason, 'wrong-purpose').records === 1);
	check('per finding: each kind of reading is scored on its own',
		vision.byImageFit.map(item => item.key).join(',') === 'missing_information,wrong_function'
		&& row(vision.byImageFit, 'wrong_function').precision === 0 && row(vision.byImageFit, 'missing_information').records === 3,
		JSON.stringify(vision.byImageFit));
	check('a record without an image reading is left out of those groupings', score.byImagePurpose.length === 0 && score.byImageFit.length === 0 && score.byReason.length === 0);
}

// ---- what counts as an abstention -----------------------------------------
check('no output, an uncertain answer and an answer of empty lists are abstentions',
	isAbstention(null) && isAbstention({ uncertain: true, rewritten: 'x' }) && isAbstention({ notes: [] }) && isAbstention({ issues: [], themes: [] }));
check('an answer with wording or a non-empty list is not',
	!isAbstention({ rewritten: 'x', changes: [], uncertain: false }) && !isAbstention({ notes: [{}] }) && !isAbstention({ kind: 'scope-question', message: 'Check it.' }));

// ---- the report prints counts, never a record's text ----------------------
const printed = reportLines(score).join('\n');
// Each grouping, and the closing note, starts after a blank line; a row's
// last column is its repaired count.
check('the report names the nine groupings',
	printed.split('\n\n').length - 1 >= 10
	&& / 1$/.test(printed.split('\n').find(line => line.startsWith('  finding-description-draft ')) || ''));
check('the report prints precision to two places and n/a where none were rated', /0\.67/.test(printed) && /n\/a/.test(printed));
check('the report carries no wording from any record',
	document.records.every(record => {
		const output = record.output || {};
		return [output.rewritten, output.description, output.message].filter(Boolean).every(text => !printed.includes(text));
	}));

// ---- the command itself ----------------------------------------------------
const ran = spawnSync(process.execPath, [TOOL, FIXTURE], { encoding: 'utf8' });
check('the command prints the same report and exits 0', ran.status === 0 && ran.stdout.trim() === printed.trim(), ran.stderr);
check('a bare list of records is accepted as well as a set', scoreFeedback(document.records).records === 10);
const quiet = { log: console.log, error: console.error };
const said = [];
console.log = () => {};
console.error = message => said.push(String(message));
const noFile = main([]);
const notFeedback = scoreFeedback({ schema: 'something-else', records: [] });
const missing = main([path.join(__dirname, 'fixtures', 'no-such-feedback-file.json')]);
console.log = quiet.log;
console.error = quiet.error;
check('with no file named the command says how to run it and exits 1', noFile === 1 && (said[0] || '').includes('score_feedback.js'));
check('a file that cannot be read exits 1 and says what to do', missing === 1 && (said[1] || '').includes('no-such-feedback-file.json'));
check('a document that is not a feedback file is refused', notFeedback === null);

// The command reads one file and prints: it has no way to reach a network.
// This cannot be observed from a run, so the source is read for it.
const source = fs.readFileSync(TOOL, 'utf8');
check('the scorer loads no network module and calls no fetch',
	!/require\(['"](?:node:)?(?:https?|net|tls|dgram|dns)['"]\)/.test(source) && !/\bfetch\s*\(/.test(source));

console.log(failures ? `\nFAILED (${failures})` : '\nAll feedback scorer checks passed');
process.exit(failures ? 1 : 0);
