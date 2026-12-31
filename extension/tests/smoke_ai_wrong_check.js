/* Focused smoke for wrong-check detection: noticing when a check's report
   wording belongs to another check in the audit.

   Driven against tests/js/helpers/openai-mock.js with invented wording only.
   What is pinned:
     - the golden context: only the declared fields, with the audit's other
       checks as ids, questions and criteria, and the current check never
       among them;
     - the reply schema limits the suggested id to the ids sent;
     - wording that belongs to the current check gives no suggestion;
     - wording that belongs to another check gives that check, with the
       model's reason;
     - a low confidence, an id that was not sent, the current check's own id,
       a reason carrying markup, an empty reason and a quote that is not in
       the wording each give no suggestion;
     - a cited criterion settles the reading without a request: one the
       check maps keeps the wording here, and criteria only one other check
       maps suggest that check;
     - short wording and a feature that is off send nothing;
     - the worker reads only wording that is the auditor's own or a draft,
       and the audit's other checks come from Record for another check's
       list.

   Run: node extension/tests/smoke_ai_wrong_check.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const { functionSource } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.WRONG_CHECK;
const FROM = 'q-p2-error-identification';
const TARGET = 'q-p2-error-contrast';

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

function configFor(features) {
	return FettleAi.resolveConfig({
		preferences: {
			enabled: true,
			baseUrl: 'http://127.0.0.1:1/v1',
			model: 'test-model',
			features: features || { [FEATURE]: true },
		},
		sessionConfig: { apiKey: 'test-key', keyOrigin: 'http://127.0.0.1:1', source: 'settings' },
	});
}

function clientFor(mock, config) {
	return FettleAi.createClient({
		baseUrl: mock.url,
		apiKey: 'test-key',
		model: 'test-model',
		contextOptions: config.contextOptions,
		fetchImpl: (url, init) => fetch(url, init),
		maxRetries: 0,
	});
}

function answer(value) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] } };
}

// Invented wording for an invented sign-up form.
const ABOUT_CONTRAST = 'The red error text under the postcode field on the invented sign-up form is pale pink on white and hard to read.';
const ABOUT_ERRORS = 'Submitting the invented sign-up form with an empty postcode showed a red outline but no text saying what was wrong.';

function subjectFor(reportText) {
	return {
		questionId: FROM,
		questionText: ScannerGuided.questionById(FROM).config.text,
		mappedCriteria: ScannerGuided.criteriaForQuestion(FROM),
		reportText,
		candidates: ScannerGuided.recordTargetChecks(FROM),
	};
}

const MOVE = {
	verdict: 'other-check',
	other_check_id: TARGET,
	confidence: 'high',
	reason: 'The wording describes how readable the error text is, not whether the error is named.',
	evidence_quote: 'pale pink on white',
};
const STAY = {
	verdict: 'belongs-here', other_check_id: '', confidence: 'high',
	reason: 'The wording says the error was not described in text.', evidence_quote: 'no text saying what was wrong',
};

async function detect(reply, reportText, features) {
	const mock = await startMockAi({ completions: answer(reply) });
	const config = Object.assign(configFor(features), { baseUrl: mock.url });
	const result = await ScannerAiScanner.detectWrongCheck({ client: clientFor(mock, config), config, subject: subjectFor(reportText) });
	const requests = mock.requests.slice();
	await mock.close();
	return { result, requests };
}

(async function main() {
	console.log('AI wrong-check detection');

	// ---- The audit's other checks ----------------------------------------
	{
		const checks = ScannerGuided.recordTargetChecks(FROM);
		check('the other checks are Record for another check’s list, as ids, questions and criteria',
			checks.length === ScannerGuided.recordTargets(FROM).all.length && checks.length > 10
			&& checks.every(entry => typeof entry.id === 'string' && entry.text && Array.isArray(entry.criteria)),
			String(checks.length));
		check('the current check is never among them', !checks.some(entry => entry.id === FROM));
		// Visible focus decides 2.4.7 and relates to 1.4.11, 2.4.11 and 2.4.13.
		const target = checks.find(entry => entry.id === 'q-p2-focus-visible');
		check('a candidate carries the criteria it decides, not those it only relates to',
			!!target && JSON.stringify(target.criteria) === JSON.stringify(['2.4.7']),
			JSON.stringify(target));
	}

	// ---- The golden context and the schema -------------------------------
	{
		const { result, requests } = await detect(STAY, ABOUT_ERRORS);
		const body = requests[0] && requests[0].body;
		check('wording without a citation is asked about once', requests.length === 1 && !!body);
		check('wording that belongs here gives no suggestion', result.ok === true && result.suggestion === null && result.asked === true,
			JSON.stringify(result));
		const config = configFor();
		const built = ScannerAiScanner.buildWrongCheckContext(subjectFor(ABOUT_ERRORS), config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.includes(field))
			&& ['questionText', 'mappedCriteria', 'reportText', 'candidateChecks'].every(field => field in built.context),
			Object.keys(built.context).join(', '));
		check('the current check is not offered as a candidate',
			!built.candidateIds.includes(FROM) && built.candidateIds.includes(TARGET));
		const enumIds = body.response_format.json_schema.schema.properties.other_check_id.enum;
		check('the reply may name only an id that was sent, or none',
			Array.isArray(enumIds) && enumIds[0] === '' && enumIds.length === built.candidateIds.length + 1
			&& !enumIds.includes(FROM), JSON.stringify(enumIds && enumIds.slice(0, 3)));
		check('the request carries this feature’s own length limit and temperature',
			body.max_tokens === ScannerAiScanner.BUDGETS[FEATURE].maxTokens && body.temperature === 0);
		const sent = JSON.stringify(body);
		check('no page address, snippet or screenshot travels',
			!/https?:\/\/(?!127\.0\.0\.1)/.test(sent) && !/data:image/.test(sent));
		check('the prompt prefers the current check and asks for an id from the list',
			/belongs-here/.test(String(body.messages[0].content)) && /candidateChecks/.test(String(body.messages[0].content)));
		check('the schema without ids keeps a plain string',
			ScannerAiScanner.SCHEMAS[FEATURE].properties.other_check_id.type === 'string'
			&& !ScannerAiScanner.SCHEMAS[FEATURE].properties.other_check_id.enum);
	}

	// ---- Wording that belongs to another check ----------------------------
	{
		const { result, requests } = await detect(MOVE, ABOUT_CONTRAST);
		check('wording about another check suggests that check, with the model’s reason',
			requests.length === 1 && result.ok === true && result.suggestion
			&& result.suggestion.checkId === TARGET && result.suggestion.source === 'model'
			&& result.suggestion.reason === MOVE.reason, JSON.stringify(result));
		check('the run carries its provenance', !!result.provenance);
	}

	// ---- Replies that leave the wording where it is -----------------------
	const doubtful = [
		['a low confidence', Object.assign({}, MOVE, { confidence: 'low' })],
		['an uncertain verdict', Object.assign({}, MOVE, { verdict: 'uncertain' })],
		['an id that was not sent', Object.assign({}, MOVE, { other_check_id: 'q-invented-not-in-the-bank' })],
		['the current check’s own id', Object.assign({}, MOVE, { other_check_id: FROM })],
		['an empty reason', Object.assign({}, MOVE, { reason: '  ' })],
		['a reason carrying markup', Object.assign({}, MOVE, { reason: 'Move it <b>now</b>.' })],
		['a quote that is not in the wording', Object.assign({}, MOVE, { evidence_quote: 'contrast ratio against its background' })],
	];
	for (const [label, reply] of doubtful) {
		// The service is held to the schema, which already refuses an id that
		// was not sent; a client that lets one through still meets the
		// module's own reading.
		const { result } = await detect(reply, ABOUT_CONTRAST);
		check(`${label} gives no suggestion`, !result.suggestion, JSON.stringify(result));
		const config = configFor();
		const lenient = { complete: async () => ({ ok: true, data: reply, provenance: { model: 'test-model' } }) };
		const read = await ScannerAiScanner.detectWrongCheck({ client: lenient, config, subject: subjectFor(ABOUT_CONTRAST) });
		check(`${label} past a lenient client gives no suggestion`, read.ok === true && read.suggestion === null, JSON.stringify(read));
	}

	// ---- A cited criterion settles it without a request -------------------
	{
		const cites = 'The error text on the invented sign-up form offers no correction, failing SC 3.3.3.';
		const moved = await detect(STAY, cites);
		check('criteria only one other check maps suggest that check, with nothing sent',
			moved.requests.length === 0 && moved.result.suggestion && moved.result.suggestion.checkId === 'q-p2-error-suggestions'
			&& moved.result.suggestion.source === 'rule'
			&& JSON.stringify(moved.result.suggestion.cited) === JSON.stringify(['3.3.3']),
			JSON.stringify(moved.result));
		const both = await detect(STAY, 'The postcode error on the invented sign-up form fails SC 1.2.3 and 1.2.5: its help video has no audio description.');
		check('two criteria cited together suggest the one check that covers both, with nothing sent',
			both.requests.length === 0 && both.result.suggestion && both.result.suggestion.checkId === 'q-p5-audio-description'
			&& both.result.suggestion.source === 'rule'
			&& JSON.stringify(both.result.suggestion.cited) === JSON.stringify(['1.2.3', '1.2.5']),
			JSON.stringify(both.result));
		const own = await detect(MOVE, 'The postcode error fails SC 3.3.1 and its text is pale pink on white.');
		check('a criterion the check maps keeps the wording here, with nothing sent',
			own.requests.length === 0 && own.result.ok === true && own.result.suggestion === null, JSON.stringify(own.result));
		const shared = await detect(MOVE, 'The postcode error text is pale pink on white and fails SC 1.4.3.');
		check('a criterion two other checks map is left to the model',
			shared.requests.length === 1 && shared.result.suggestion && shared.result.suggestion.source === 'model');
		check('a bare number is not read as a citation',
			ScannerAiScanner.citedCriteria('Version 1.2.3 of the invented app, release 2.4.7').length === 0);
		check('listed criteria after a citation are all read',
			JSON.stringify(ScannerAiScanner.citedCriteria('WCAG criteria 1.4.3, 1.4.11 & 2.4.7')) === JSON.stringify(['1.4.3', '1.4.11', '2.4.7']));
	}

	// ---- Nothing is sent --------------------------------------------------
	{
		const short = await detect(MOVE, 'Pale pink text.');
		check('wording under four words sends nothing', short.requests.length === 0 && short.result.suggestion === null);
		const off = await detect(MOVE, ABOUT_CONTRAST, { [FEATURE]: false });
		check('with the feature off nothing is sent', off.requests.length === 0 && off.result.ok === false && off.result.reason === 'disabled',
			JSON.stringify(off.result));
		const empty = await detect(MOVE, '');
		check('no wording is refused before any request', empty.requests.length === 0 && empty.result.ok === false);
	}

	// ---- The worker's reading ---------------------------------------------
	{
		const source = functionSource('aiWrongCheckSubject', 'scanner-worker');
		check('the worker declares its subject builder', !!source);
		// eslint-disable-next-line no-new-func -- kit-allow: builds the worker's subject function from its own source to test it in isolation
		const build = new Function('ScannerGuided', `${source}; return aiWrongCheckSubject;`)(ScannerGuided);
		const session = { guided: { answers: {
			[FROM]: { answer: 'no', reportText: ABOUT_CONTRAST, reportTextProvenance: { source: 'auditor' } },
			'q-p1-text-contrast': { answer: 'no', reportText: 'Template wording.', reportTextProvenance: { source: 'generated' } },
		} } };
		const subject = build(session, FROM);
		check('typed wording is read with the check, its criteria and the other checks',
			!!subject && subject.reportText === ABOUT_CONTRAST && subject.mappedCriteria.includes('3.3.1')
			&& subject.candidates.length === ScannerGuided.recordTargetChecks(FROM).length, JSON.stringify(subject && Object.keys(subject)));
		check('template wording is never read', build(session, 'q-p1-text-contrast') === null);
		check('an unknown check is never read', build(session, 'q-invented-not-in-the-bank') === null);
		const runner = functionSource('aiRunFeature', 'scanner-worker');
		check('a save-time reading needs its own consent in the worker',
			/trigger\s*===\s*'save'/.test(runner) && /wrongCheckOnSave\s*!==\s*true/.test(runner));
	}

	console.log(failures ? `\n${failures} failure(s)` : '\nAll wrong-check detection checks passed');
	process.exit(failures ? 1 : 0);
})();
