#!/usr/bin/env node
/* Auditpad – score one AI model on the questions a report setup leaves open.

   The sets in tests/fixtures/report-drafts/ are drafted as setup drafts them,
   and the model is asked about the questions left over with the request the
   Workbench sends (workbench-setup-ai.js). Each answer is then judged by what
   it does to the drafted format, compared with the set's key:

   - right: more of the format matches the key;
   - wrong: a line the key does not have, or one of its lines gone;
   - undecided: the format is no nearer and no further.

   Answers the model was sure of are counted apart from the rest, because
   setup uses most of those without asking. "Settled wrongly" counts the
   lines that differ from the key once setup has taken the answers in, and
   belongs at 0. "Answerable" counts the questions with a right answer on
   offer, which is the most a model can reach.

   The documents are invented, so any service may be asked about them. The
   report holds ids and numbers, and no document text.

   The sets in tests/fixtures/report-drafts-held-out/ are kept for measuring
   alone: setup is never tuned against them. `--sets held-out` asks about
   those instead.

   Run: FETTLE_AI_KEY=… node tools/eval_report_setup.js
        --base-url <address> --model <name> [--set <id>] [--sets held-out] [--out local/eval/<name>.json]

   Exit codes: 0 scored or skipped, 1 a refusal or a failed request, 2 usage. */
'use strict';

const path = require('path');

const REPO = path.join(__dirname, '..');
const FettleAi = require(path.join(REPO, 'app', 'fettle-ai.js'));
const Setup = require(path.join(REPO, 'app', 'workbench-report-setup.js'));
const SetupAi = require(path.join(REPO, 'app', 'workbench-setup-ai.js'));
const SetupUi = require(path.join(REPO, 'app', 'workbench-report-setup-ui.js'));
const { reasons } = require(path.join(REPO, 'app', 'workbench-copy.js')).reportSetup;
const contentContract = require(path.join(REPO, 'app', 'report-content-contract.js'));
const drafts = require(path.join(REPO, 'tools', 'eval_report_drafts.js'));
const live = require(path.join(REPO, 'tools', 'live-eval.js'));

const REPORT_FORMAT = 'fettle-report-setup-eval';
const REPORT_VERSION = 1;
const HELD_OUT = path.join(REPO, 'tests', 'fixtures', 'report-drafts-held-out');
const USAGE = `${live.usageOf('eval_report_setup.js', 'set')}\nAdd --sets held-out to ask about the held-out sets.`;
const OPTIONS = Object.freeze({ contract: JSON.parse(contentContract.rawJson), label: 'Report format' });
const WORDING = Object.freeze({
	ask: question => (reasons[question.reason] || reasons.varies).ask,
	answer: (question, choice) => SetupUi.choiceLabel(question.reason, choice),
});

const scored = (set, state) => drafts.score(set, drafts.draftOf(state.files, state.answers));
const off = result => result.wrong.length + result.missed.length;

function judge(set, state, question, choice, before) {
	const after = scored(set, Setup.withAnswer(state, question, { choice }));
	if (after.wrong.length > before.wrong.length || after.missed.length > before.missed.length) return 'wrong';
	return after.right > before.right || off(after) < off(before) || after.open < before.open ? 'right' : 'undecided';
}

/* One set as setup would hold it: the state, its open questions, the outline
   a request carries and how the draft scores with nothing answered. */
function prepare(set) {
	const { readings } = drafts.readDocuments(set);
	const state = readings.reduce((held, reading) => Setup.withFile(held, reading.name, { outline: reading.outline }), Setup.create());
	const made = Setup.draft(state, OPTIONS);
	const privacy = Setup.privacy(state);
	return { state, made, privacy, outline: SetupAi.outline(made, privacy, WORDING), before: scored(set, state) };
}

function scoreReply(set, prepared, reply) {
	const { state, made, outline, before } = prepared;
	const verified = SetupAi.verify(reply, outline) || { suggestions: [], discarded: 0 };
	const taken = Setup.withSuggestions(state, made.questions, verified.suggestions, OPTIONS);
	const questions = outline.questions.map(({ id, answers }) => {
		const question = made.questions.find(entry => entry.id === outline.ids.get(id));
		const verdicts = Object.fromEntries(answers.map(answer => [answer.id, judge(set, state, question, answer.id, before)]));
		const given = taken.state.suggestions[question.id];
		return {
			id,
			reason: question.reason,
			answerable: Object.values(verdicts).includes('right'),
			answer: given ? given.choice : '',
			sure: !!given && given.sure,
			verdict: given ? verdicts[given.choice] : '',
		};
	});
	const after = scored(set, taken.state);
	const count = (sure, verdict) => questions.filter(question => question.answer && question.sure === sure && question.verdict === verdict).length;
	const tally = sure => ({ right: count(sure, 'right'), wrong: count(sure, 'wrong'), undecided: count(sure, 'undecided') });
	return {
		asked: questions.length,
		answerable: questions.filter(question => question.answerable).length,
		sure: tally(true),
		unsure: tally(false),
		discarded: verified.discarded + verified.suggestions.length - taken.kept,
		used: taken.answered,
		settledWrongly: after.wrong.length - before.wrong.length,
		questions,
	};
}

/* Ask about one set and score the reply. `client` is a FettleAi client. */
async function evaluateSet(set, client, allowed) {
	const prepared = prepare(set);
	if (!prepared.outline.safe) return { id: set.set, ok: false, code: 'name-left' };
	if (!prepared.outline.questions.length) return { id: set.set, ok: true, ...scoreReply(set, prepared, { answers: [] }) };
	const answer = await client.complete(SetupAi.request(prepared.outline, allowed, prepared.privacy.clientMaterial));
	if (!answer || !answer.ok) return { id: set.set, ok: false, code: String((answer && answer.code) || 'bad-response') };
	return { id: set.set, ok: true, ...scoreReply(set, prepared, answer.data) };
}

function summarise(results) {
	const done = results.filter(item => item.ok);
	const sum = read => done.reduce((total, item) => total + read(item), 0);
	const tally = key => ({ right: sum(item => item[key].right), wrong: sum(item => item[key].wrong), undecided: sum(item => item[key].undecided) });
	return {
		sets: results.length,
		answered: done.length,
		asked: sum(item => item.asked),
		answerable: sum(item => item.answerable),
		sure: tally('sure'),
		unsure: tally('unsure'),
		discarded: sum(item => item.discarded),
		used: sum(item => item.used),
		settledWrongly: sum(item => item.settledWrongly),
	};
}

const line = item => `${item.asked} questions, ${item.answerable} answerable; sure ${item.sure.right} right and ${item.sure.wrong} wrong, `
	+ `unsure ${item.unsure.right} right and ${item.unsure.wrong} wrong; ${item.used} used, ${item.discarded} discarded, ${item.settledWrongly} settled wrongly`;

async function main(argv, settings = {}) {
	const env = settings.env || process.env;
	const log = settings.log || (words => console.log(words));
	const root = settings.root || REPO;
	const options = live.parseArgs(argv, { usage: USAGE, choose: 'set', more: { '--sets': 'sets' } });
	if (options.sets && options.sets !== 'held-out') throw new live.Refusal(USAGE, 2);
	const folder = options.sets ? HELD_OUT : undefined;
	const apiKey = String(env[live.KEY_VARIABLE] || '');
	if (!apiKey) {
		log(`${live.KEY_VARIABLE} is not set – the live report setup evaluation is skipped.`);
		return 0;
	}
	// Nothing in an invented set is about a client, so the class that lets
	// filled-in reports through holds for any service asked here.
	const client = live.clientFor(options, apiKey, root, USAGE, settings, { serviceClass: 'contracted' });
	const names = drafts.setNames(folder).filter(name => !options.only || name === options.only);
	if (!names.length) throw new live.Refusal(`No set is named ${options.only}.`);
	const allowed = FettleAi.contextFieldsFor(SetupAi.FEATURE_ID, {});
	const results = [];
	for (const name of names) {
		// eslint-disable-next-line no-await-in-loop
		const outcome = await evaluateSet(drafts.readSet(name, folder), client, allowed);
		results.push(outcome);
		log(outcome.ok ? `${outcome.id}: ${line(outcome)}` : `${outcome.id}: no answer (${outcome.code})`);
	}
	const summary = summarise(results);
	log(`Overall: ${line(summary)}.`);
	live.writeReport(root, options, SetupAi.FEATURE_ID, { format: REPORT_FORMAT, version: REPORT_VERSION, summary, results });
	return summary.answered === summary.sets ? 0 : 1;
}

if (require.main === module) live.runAsCommand(main);

module.exports = { prepare, scoreReply, evaluateSet, summarise, main, Refusal: live.Refusal };
