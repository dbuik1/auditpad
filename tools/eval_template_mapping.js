#!/usr/bin/env node
/* Auditpad – score AI help with template mapping against invented templates.

   For development. Builds each invented template in
   tests/fixtures/template-mapping/cases.json in memory, checks it with the
   template checker the Workbench uses, builds the template-mapping-assist
   request through workbench-template-ai.js and the shared client in
   fettle-ai.js, asks an OpenAI-compatible service, checks the reply against
   the template's outline exactly as the Workbench does, and scores the
   suggestions that survive against the case's expected mapping:

   - whether the suggested place for the report body is the expected one;
   - how many template fields were given the expected cover value;
   - how many suggestions the check kept and how many it discarded.

   Optional, and live: it runs only when FETTLE_AI_KEY is set. Without the
   key it says it was skipped and exits 0, so it can sit beside the smokes.
   The key is read from that variable alone – never from the command line –
   and is never printed, logged or written. The templates are invented, so
   nothing from an audit or an organisation is sent. The report holds case
   ids and numbers only; --out writes it under local/, which git ignores.
   Plain http is refused unless the address is this machine's own.

   Run: FETTLE_AI_KEY=… node tools/eval_template_mapping.js
        --base-url <address> --model <name> [--case <id>] [--out local/eval/<name>.json]

   Exit codes: 0 scored or skipped, 1 a refusal or a failed request, 2 usage. */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const TemplateAi = require(path.join(REPO, 'app', 'workbench-template-ai.js'));
const templateCheck = require(path.join(REPO, 'app', 'report-template-check.js'));
const reportDocument = require(path.join(REPO, 'app', 'report-document.js'));
const runtime = require(path.join(REPO, 'tools', 'docx-runtime.js'));
const live = require(path.join(REPO, 'tools', 'live-eval.js'));
const templates = require(path.join(REPO, 'tests', 'js', 'helpers', 'invented-templates.js'));

const CASES_FILE = path.join(REPO, 'tests', 'fixtures', 'template-mapping', 'cases.json');
const REPORT_FORMAT = 'fettle-template-mapping-eval';
const REPORT_VERSION = 1;
const USAGE = live.usageOf('eval_template_mapping.js', 'case');

// ---- the cases ------------------------------------------------------------

function loadCases(file) {
	const parsed = JSON.parse(fs.readFileSync(file || CASES_FILE, 'utf8'));
	return Array.isArray(parsed.cases) ? parsed.cases : [];
}

/* The Word bytes of one case's template. */
function buildTemplate(spec) {
	const body = (spec.body || []).map(item => (item.control
		? templates.control(item.control, item.placeholder || '')
		: templates.para(item.text, item.style))).join('');
	const header = spec.header ? `<w:p><w:r><w:t xml:space="preserve">${String(spec.header).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>` : '';
	return templates.makeTemplate({ body, header: header || undefined });
}

/* One case's template, checked as the Workbench checks it. */
function checkCase(entry) {
	const libraries = runtime.loadLibraries();
	const fettleFieldNames = reportDocument.REQUIRED_TEMPLATE_FIELDS.concat(['audit_target_label']);
	return templateCheck.check(buildTemplate(entry.template), { libraries, fettleFieldNames });
}

/* The verified suggestions against the case's expected mapping. A field the
   reply left alone counts as right only where the expected value is blank. */
function score(entry, verified) {
	const expected = entry.expected || {};
	const placement = verified ? verified.placement : null;
	let bodyCorrect;
	if (expected.body === null || expected.body === undefined) bodyCorrect = placement === null;
	else if (expected.body === 'end') bodyCorrect = !!placement && placement.mode === 'end';
	else bodyCorrect = !!placement && placement.mode === 'replace' && placement.text === expected.body.paragraph;
	const wanted = expected.fields || {};
	const given = (verified && verified.fields) || {};
	const names = Object.keys(wanted);
	const fieldsCorrect = names.filter(name => (Object.prototype.hasOwnProperty.call(given, name) ? given[name] : '') === wanted[name]).length;
	return {
		bodyCorrect,
		fieldsCorrect,
		fieldsTotal: names.length,
		kept: verified ? verified.kept : 0,
		discarded: verified ? verified.discarded : 0,
	};
}

/* Ask for one case and score the answer. `client` is a FettleAi client. */
async function evaluateCase(entry, client, allowed) {
	const result = checkCase(entry);
	if (result.status !== 'ready') return { id: entry.id, ok: false, code: 'template-blocked' };
	const outline = TemplateAi.outline(result);
	const answer = await client.complete(TemplateAi.request(outline, allowed));
	if (!answer || !answer.ok) return { id: entry.id, ok: false, code: String((answer && answer.code) || 'bad-response') };
	return Object.assign({ id: entry.id, ok: true }, score(entry, TemplateAi.verify(answer.data, outline, result)));
}

function summarise(results) {
	const scored = results.filter(item => item.ok);
	const sum = key => scored.reduce((total, item) => total + item[key], 0);
	return {
		cases: results.length,
		answered: scored.length,
		bodyCorrect: scored.filter(item => item.bodyCorrect).length,
		fieldsCorrect: sum('fieldsCorrect'),
		fieldsTotal: sum('fieldsTotal'),
		kept: sum('kept'),
		discarded: sum('discarded'),
	};
}

// ---- the command line -----------------------------------------------------

async function main(argv, settings = {}) {
	const env = settings.env || process.env;
	const log = settings.log || (line => console.log(line));
	const root = settings.root || REPO;
	const options = live.parseArgs(argv, { usage: USAGE, choose: 'case' });
	const apiKey = String(env[live.KEY_VARIABLE] || '');
	if (!apiKey) {
		log(`${live.KEY_VARIABLE} is not set – the live template mapping evaluation is skipped.`);
		return 0;
	}
	const client = live.clientFor(options, apiKey, root, USAGE, settings);
	const cases = loadCases(settings.casesFile).filter(entry => !options.only || entry.id === options.only);
	if (!cases.length) throw new live.Refusal(`No case is named ${options.only}.`);
	const results = [];
	for (const entry of cases) {
		// eslint-disable-next-line no-await-in-loop
		const outcome = await evaluateCase(entry, client);
		results.push(outcome);
		log(outcome.ok
			? `${outcome.id}: body ${outcome.bodyCorrect ? 'right' : 'wrong'}, fields ${outcome.fieldsCorrect}/${outcome.fieldsTotal}, kept ${outcome.kept}, discarded ${outcome.discarded}`
			: `${outcome.id}: no answer (${outcome.code})`);
	}
	const summary = summarise(results);
	log(`Overall: body ${summary.bodyCorrect}/${summary.answered}, fields ${summary.fieldsCorrect}/${summary.fieldsTotal}, discarded ${summary.discarded}.`);
	live.writeReport(root, options, TemplateAi.FEATURE_ID, { format: REPORT_FORMAT, version: REPORT_VERSION, summary, results });
	return summary.answered === summary.cases ? 0 : 1;
}

if (require.main === module) live.runAsCommand(main);

module.exports = { loadCases, buildTemplate, checkCase, score, evaluateCase, summarise, main, Refusal: live.Refusal, CASES_FILE };
