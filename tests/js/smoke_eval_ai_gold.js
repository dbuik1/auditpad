// Focused smoke for tools/eval_ai_gold.js, the development command that
// scores AI drafts against gold items.
//
// Runs the command against an invented gold fixture in a temporary directory
// and the local OpenAI-compatible mock, and pins:
//   - every feature that follows the writing style is scored, the Scanner's
//     two drafts among them;
//   - each request is built by the Workbench's own assembly, so the neutral
//     and the team style send different tasks and reply shapes;
//   - the writing mode: under proofread a drafting feature is counted and
//     not sent, and a feature with a proofread variant is asked for it;
//   - a gold item is never one of its own examples;
//   - the scores: the feature's own check, conformance to the style's
//     directives, the house-style issues and style breaches before repair,
//     the length ratio and the similarity measures;
//   - a summary is read whole: the keys each paragraph names, the keys left
//     uncovered and whether a part was to write the opening;
//   - the report is written under local/ only, and neither it nor anything
//     printed carries a word of a gold item or of a draft, or the key;
//   - the refusals: no key, a key on the command line, plain http beyond
//     this machine, a report path outside local/.
//
// Run: node tests/js/smoke_eval_ai_gold.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { startMockAi } = require('./helpers/openai-mock');

const ROOT = path.join(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'tools', 'eval_ai_gold.js');
const Eval = require(TOOL);
const Style = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const STYLE_DOC = path.join(ROOT, 'tests', 'fixtures', 'org-style-invented.json');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// The command's requests travel over Node's own http to the mock. The
// platform fetch keeps connections alive past the mock's close, which this
// smoke's explicit exit would cut across.
function httpFetch(url, init = {}) {
	return new Promise((resolve, reject) => {
		const target = new URL(String(url));
		const request = http.request({ host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: init.method || 'GET', headers: init.headers || {}, agent: false }, response => {
			const chunks = [];
			response.on('data', chunk => chunks.push(chunk));
			response.on('end', () => {
				const text = Buffer.concat(chunks).toString('utf8');
				resolve({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, headers: { get: name => response.headers[String(name).toLowerCase()] ?? null }, body: null, text: () => Promise.resolve(text) });
			});
		});
		request.on('error', reject);
		if (init.body) request.write(init.body);
		request.end();
	});
}

// An obvious non-secret, and words that appear nowhere but in the fixture
// and the stubbed drafts, so a leak of either is detectable.
const FIXTURE_KEY = 'sk-not-a-real-key-0000';
const GOLD_WORD = 'zeppelin';
const DRAFT_WORD = 'marzipan';

const GOLD = {
	schema: 'fettle-exemplar-set',
	exemplars: [
		{
			id: 'gold-summary-0001',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-a', title: '5. Keyboard access and focus', wording: [`The ${GOLD_WORD} menu could not be opened with the keyboard.`] },
					{ key: 'criterion:q-b', title: 'Accessibility statement inputs', wording: ['No accessibility statement was linked.'] },
				],
				criterionCounts: ['2 pages tested', '2 checks failed'],
				unknownField: 'never sent',
			},
			output: { paragraphs: [`People who use a keyboard met barriers in the ${GOLD_WORD} menu.`, 'The menu cannot be opened with the keyboard.', 'No accessibility statement is linked.'] },
			tags: { areas: [5, 13] },
		},
		{
			id: 'gold-finding-0001',
			feature: 'finding-description-draft',
			input: { component: `${GOLD_WORD} menu`, observed: 'Enter did nothing', impact: 'Keyboard users cannot open it', mappedCriteria: ['2.1.1'], screenshotPresent: false },
			output: { description: `The ${GOLD_WORD} menu did not open when Enter was pressed. Keyboard users could not open it.`, missing_inputs: [], uncertain: false },
			tags: { areas: [5], criteria: ['2.1.1'] },
		},
		{
			id: 'gold-action-0001',
			feature: 'action-point-phrasing',
			input: { actionText: `${GOLD_WORD} menu does not open with the keyboard` },
			output: { rewritten: `Ensure the ${GOLD_WORD} menu can be opened with the keyboard.`, verb: 'Ensure', uncertain: false },
			tags: { areas: [5] },
		},
		// The built-in set's own id: it must not be shown to itself.
		{
			id: 'ex-action-0001',
			feature: 'action-point-phrasing',
			input: { actionText: 'placeholder text used instead of labels on the join form fields' },
			output: { rewritten: 'Add a visible label above each field on the Join form.', verb: 'Add', uncertain: false },
			tags: { areas: [7], criteria: ['3.3.2'] },
		},
		{ id: 'gold-other-0001', feature: 'criterion-prose-polish', input: { reportText: 'x' }, output: { rewritten: 'x' } },
	],
};

const chat = payload => ({ status: 200, json: { choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 60 } } });

// The stub answers by the feature the request names, in the shape the
// request's own schema asks for.
function route(record) {
	const format = record.body.response_format.json_schema;
	if (format.name === 'summary-draft') {
		const perArea = !format.schema.properties.themes;
		return chat(perArea
			? {
				paragraphs: [
					{ text: `People who use a keyboard met ${DRAFT_WORD} barriers.`, entry_keys: [] },
					{ text: 'The menu cannot be opened with the keyboard.', entry_keys: ['criterion:q-a'] },
					{ text: 'No accessibility statement is linked.', entry_keys: ['criterion:q-b'] },
				],
				uncovered_entry_keys: [],
			}
			: { paragraphs: [`Two checks failed on 2 pages and the ${DRAFT_WORD} menu is the worst.`, 'Short.'].map(text => ({ text, entry_keys: [] })), themes: [], uncovered_entry_keys: [] });
	}
	if (format.name === 'criterion-prose-polish') {
		return chat({ rewritten: `The ${DRAFT_WORD} menu can't be opened \u2013 e.g. with the keyboard.`, changes: [], uncertain: false });
	}
	if (format.name === 'finding-description-draft') {
		return chat({ description: `The ${DRAFT_WORD} menu did not open when Enter was pressed. Keyboard users could not open it.`, missing_inputs: [], uncertain: false });
	}
	return chat({ rewritten: `Ensure the ${DRAFT_WORD} menu can be opened with the keyboard.`, verb: 'Ensure', uncertain: false });
}

function runTool(args, env) {
	const environment = Object.assign({}, process.env, env);
	if (!env || env.FETTLE_AI_KEY === undefined) delete environment.FETTLE_AI_KEY;
	try {
		const stdout = execFileSync(process.execPath, [TOOL, ...args], { env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
		return { code: 0, stdout, stderr: '' };
	} catch (error) {
		return { code: error.status === undefined ? -1 : error.status, stdout: String(error.stdout || ''), stderr: String(error.stderr || '') };
	}
}

async function run() {
	console.log('AI gold evaluation command');

	// ---- the measures -------------------------------------------------------
	const same = Eval.similarity('the menu did not open', 'The menu did not open.');
	check('identical wording scores 1 on every similarity measure', same.unigramF1 === 1 && same.bigramF1 === 1 && same.rougeL === 1, JSON.stringify(same));
	const apart = Eval.similarity('orchard ladders lean', 'the menu did not open');
	check('unrelated wording scores 0', apart.unigramF1 === 0 && apart.bigramF1 === 0 && apart.rougeL === 0);
	const partial = Eval.similarity('the menu opened late', 'the menu did not open');
	check('partly shared wording scores between the two', partial.unigramF1 > 0 && partial.unigramF1 < 1 && partial.bigramF1 > 0 && partial.bigramF1 < partial.unigramF1 && partial.rougeL > 0);
	const team = Style.composeStyles([JSON.parse(fs.readFileSync(STYLE_DOC, 'utf8'))]).style;
	const tidy = Eval.structuralChecks('summary-draft', { paragraphs: ['People met barriers.', 'The menu is closed to keyboards.', 'No accessibility statement is linked.'] }, GOLD.exemplars[0].input, team);
	check('a per-area summary that follows the directives passes every structural check', Eval.conformance(tidy) === 1, JSON.stringify(tidy));
	const untidy = Eval.structuralChecks('summary-draft', { paragraphs: ['Two sentences here. And a count of 4 pages.', 'The accessibility statement is missing.', 'The menu fails 2.1.1 and is the worst.'] }, GOLD.exemplars[0].input, team);
	check('counts, ranking, a criterion number, a long opening and a misplaced statement each fail their check',
		!untidy.noCounts && !untidy.noRanking && !untidy.noCriterionNumber && !untidy.framingSentenceFirst && !untidy.statementLast, JSON.stringify(untidy));
	check('an action point that opens with Ensure conforms under the team style and not under the neutral one',
		Eval.structuralChecks('action-point-phrasing', { rewritten: 'Ensure the menu opens.' }, {}, team).namesTheChange === undefined
		&& Eval.structuralChecks('action-point-phrasing', { rewritten: 'Ensure the menu opens.' }, {}, Style.NEUTRAL_STYLE).namesTheChange === false);

	// A summary is read whole: the keys its paragraphs name, the keys it
	// leaves uncovered, and whether this part was to write the opening.
	const keyedInput = GOLD.exemplars[0].input;
	const keyed = (keysA, keysB, extra = {}) => Object.assign({ paragraphs: [
		{ text: 'People who use a keyboard met barriers.', entry_keys: [] },
		{ text: 'The menu is closed to keyboards.', entry_keys: keysA },
		{ text: 'No accessibility statement is linked.', entry_keys: keysB },
	], uncovered_entry_keys: [] }, extra);
	const whole = Eval.structuralChecks('summary-draft', keyed(['criterion:q-a'], ['criterion:q-b']), keyedInput, team);
	check('a summary whose paragraphs name every entry sent, and only those, passes the key checks',
		whole.namesOnlySentEntries === true && whole.accountsForEveryEntry === true && whole.openingNamesNoEntry === true && Eval.conformance(whole) === 1, JSON.stringify(whole));
	const strayKey = Eval.structuralChecks('summary-draft', keyed(['criterion:q-a', 'criterion:q-z'], ['criterion:q-b']), keyedInput, team);
	check('a key that was never sent fails', strayKey.namesOnlySentEntries === false && strayKey.accountsForEveryEntry === true);
	const dropped = Eval.structuralChecks('summary-draft', keyed(['criterion:q-a'], []), keyedInput, team);
	check('an entry neither described nor named as uncovered fails, and naming it uncovered passes',
		dropped.accountsForEveryEntry === false
		&& Eval.structuralChecks('summary-draft', keyed(['criterion:q-a'], [], { uncovered_entry_keys: ['criterion:q-b'] }), keyedInput, team).accountsForEveryEntry === true);
	check('an opening that names an entry fails under the per-area shape',
		Eval.structuralChecks('summary-draft', { paragraphs: [{ text: 'People met barriers.', entry_keys: ['criterion:q-a'] }, { text: 'No statement is linked.', entry_keys: ['criterion:q-b'] }], uncovered_entry_keys: [] }, keyedInput, team).openingNamesNoEntry === false);
	const laterPart = Eval.structuralChecks('summary-draft', { paragraphs: [{ text: 'The menu is closed to keyboards. It traps focus.', entry_keys: ['criterion:q-a'] }], uncovered_entry_keys: [] },
		{ failingCriteria: [keyedInput.failingCriteria[0]], draftPart: { part: 2, of: 2, writeOpening: false } }, team);
	check('a later part with no opening to write is scored on its own paragraphs, with no framing sentence asked of it',
		laterPart.paragraphCount === true && laterPart.framingSentenceFirst === undefined && laterPart.openingNamesNoEntry === undefined
		&& laterPart.shortParagraphs === true && Eval.conformance(laterPart) === 1, JSON.stringify(laterPart));
	check('human wording written before paragraphs named their keys is still read, with no key checks',
		tidy.namesOnlySentEntries === undefined && tidy.paragraphCount === true);

	// Every feature that follows the writing style is scored, the Scanner's
	// two drafts among them, each by its own reply shape.
	check('every styled feature is scored', JSON.stringify(Eval.SCORED_FEATURES) === JSON.stringify(Style.FEATURES), Eval.SCORED_FEATURES.join(', '));
	const recommendation = Eval.structuralChecks('recommendation-draft', { recommendation: 'Ensure each toggle exposes its state.', verb: 'Ensure' }, {}, Style.NEUTRAL_STYLE);
	check('a recommendation is scored like an action point, under the style in force',
		recommendation.namesTheChange === false && recommendation.oneSentence === true
		&& Eval.structuralChecks('recommendation-draft', { recommendation: 'Ensure each toggle exposes its state.', verb: 'Ensure' }, {}, team).namesTheChange === undefined);
	const prose = Eval.structuralChecks('scanner-prose-draft', { description: 'The links read <a>Read more</a>. They should be renamed.' }, {}, Style.NEUTRAL_STYLE);
	check('Scanner report wording is scored on markup and fix wording', prose.noMarkup === false && prose.noFixWording === false, JSON.stringify(prose));
	check('a report proofread is scored on quoting wording that was sent',
		Eval.structuralChecks('report-proofread', { issues: [{ offending_text: 'cant', suggested_text: 'cannot' }] }, { reportText: 'Users cant tab.' }, team).quotesSentWording === true
		&& Eval.structuralChecks('report-proofread', { issues: [{ offending_text: 'never sent', suggested_text: 'x' }] }, { reportText: 'Users cant tab.' }, team).quotesSentWording === false);
	const counts = Eval.styleCounts('action-point-phrasing', { rewritten: "Ensure the menu can't be opened \u2013 e.g. with a mouse only.", verb: 'Ensure' }, {}, Style.NEUTRAL_STYLE, 'rewrite');
	check('the house-style issues and the style breaches are counted before repair',
		counts.houseStyleIssues === 2 && counts.styleBreaches === 1, JSON.stringify(counts));
	check('a proofread variant is held to no style limit',
		Eval.styleCounts('action-point-phrasing', { rewritten: 'Ensure the menu opens.', verb: 'Ensure' }, {}, Style.NEUTRAL_STYLE, 'proofread').styleBreaches === 0);

	// The statement features: each reply is scored by the shape its variant
	// returns, and a gold item's scope picks the variant its request is built for.
	const issueChecks = Eval.structuralChecks('statement-issue-description', { public_sentence: 'Some form fields have no label.' }, {}, team);
	check('a short statement sentence passes its checks under the team style', Eval.conformance(issueChecks) === 1 && issueChecks.wordLimit === true, JSON.stringify(issueChecks));
	const longIssue = 'Some of the form fields on some of the pages of this website have not been given a label of any kind.';
	check('the same checks apply the limit of the style in force',
		Eval.structuralChecks('statement-issue-description', { public_sentence: longIssue }, {}, team).wordLimit === false
		&& Eval.structuralChecks('statement-issue-description', { public_sentence: longIssue }, {}, Style.NEUTRAL_STYLE).wordLimit === true);
	const planChecks = Eval.structuralChecks('statement-issue-description', { plan_sentence: 'Labels will be added by June 2027.' }, {}, team);
	check('a planned-fix sentence is scored on its opening and not on the word limit of a description',
		planChecks.opensWithWePlanTo === false && planChecks.wordLimit === undefined, JSON.stringify(planChecks));
	const listChecks = Eval.structuralChecks('statement-narrative-draft', { items: ['some images have no text alternative', 'some videos fail 1.2.2'] }, {}, team);
	check('a list of known problems is scored on its items, and a criterion number fails it',
		listChecks.itemCount === true && listChecks.itemLength === true && listChecks.noCriterionNumber === false, JSON.stringify(listChecks));
	check('a statement paragraph is scored as a paragraph',
		Eval.conformance(Eval.structuralChecks('statement-narrative-draft', { paragraph: 'We tested a sample of pages by hand.' }, {}, team)) === 1);
	const planGold = { id: 'gold-plan-0001', feature: 'statement-issue-description', input: { issueReportText: 'Some form fields have no label.', plannedFix: 'June 2027', unknownField: 'never sent' }, tags: { scope: 'plan' } };
	const planRequest = Eval.requestFor(planGold, Style.NEUTRAL_STYLE);
	check('the scope of a gold item picks the variant its request is built for',
		planRequest.variant === 'plan' && JSON.stringify(planRequest.schema.required) === JSON.stringify(['plan_sentence', 'uncertain'])
		&& !JSON.stringify(planRequest.context).includes('never sent'));
	check('and an item with no scope gets the first variant of its feature',
		Eval.requestFor({ id: 'gold-issue-0001', feature: 'statement-issue-description', input: { issueReportText: 'x' }, tags: {} }, Style.NEUTRAL_STYLE).variant === 'description');

	// ---- the refusals -------------------------------------------------------
	check('plain http is accepted for this machine alone',
		Eval.checkedBaseUrl('http://127.0.0.1:9/v1') && Eval.checkedBaseUrl('http://localhost:9/v1') && Eval.checkedBaseUrl('https://ai.example.test/v1'));
	let httpRefused = '';
	let httpExit = 0;
	try { Eval.checkedBaseUrl('http://ai.example.test/v1'); } catch (error) { httpRefused = error.message; httpExit = error.exitCode; }
	check('plain http to another machine is refused', !!httpRefused && httpExit === 1, httpRefused);
	const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
	const sameVerdict = ['http://127.0.0.2:8080/v1', 'http://llm.localhost/v1', 'http://[::1]:9/v1', 'http://ai.example.test/v1', 'ftp://ai.example.test/v1']
		.map(address => {
			let accepted = true;
			try { Eval.checkedBaseUrl(address); } catch (error) { accepted = false; }
			return { address, accepted, workbench: FettleAi.modelListAddress(address) === 'ok' };
		});
	check('every address gets the verdict the Workbench gives it', sameVerdict.every(row => row.accepted === row.workbench), JSON.stringify(sameVerdict));
	check('a report path must sit inside local/',
		Eval.insideLocal(ROOT, 'local/eval/a.json') && !Eval.insideLocal(ROOT, 'docs/a.json') && !Eval.insideLocal(ROOT, 'local/../a.json') && !Eval.insideLocal(ROOT, 'local'));
	const noKey = runTool(['--base-url', 'http://127.0.0.1:9/v1', '--model', 'example-model']);
	check('with no key the command refuses and names the variable', noKey.code === 1 && /FETTLE_AI_KEY/.test(noKey.stderr), `${noKey.code} ${noKey.stderr}`);
	const keyFlag = runTool(['--base-url', 'http://127.0.0.1:9/v1', '--model', 'example-model', '--api-key', FIXTURE_KEY]);
	check('a key on the command line is refused and not echoed', keyFlag.code === 2 && !keyFlag.stderr.includes(FIXTURE_KEY) && keyFlag.stderr.includes('FETTLE_AI_KEY'), keyFlag.stderr);
	const farHttp = runTool(['--base-url', 'http://ai.example.test/v1', '--model', 'example-model'], { FETTLE_AI_KEY: FIXTURE_KEY });
	check('the command refuses plain http beyond this machine before anything is read', farHttp.code === 1 && /Plain http/.test(farHttp.stderr), farHttp.stderr);
	const outside = runTool(['--base-url', 'http://127.0.0.1:9/v1', '--model', 'example-model', '--out', 'docs/eval.json'], { FETTLE_AI_KEY: FIXTURE_KEY });
	check('the command refuses a report path outside local/', outside.code === 1 && outside.stderr.includes('--out'), outside.stderr);
	check('a bad style name is a usage error', runTool(['--base-url', 'http://127.0.0.1:9/v1', '--model', 'm', '--style', 'house'], { FETTLE_AI_KEY: FIXTURE_KEY }).code === 2);
	check('a writing mode the products do not have is a usage error', runTool(['--base-url', 'http://127.0.0.1:9/v1', '--model', 'm', '--mode', 'rewrite-everything'], { FETTLE_AI_KEY: FIXTURE_KEY }).code === 2);

	// ---- a whole run, under each style --------------------------------------
	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-eval-'));
	fs.mkdirSync(path.join(workspace, 'local', 'gold'), { recursive: true });
	fs.writeFileSync(path.join(workspace, 'local', 'gold', 'items.json'), JSON.stringify(GOLD), 'utf8');
	const mock = await startMockAi({ route });
	const lines = [];
	const settings = { root: workspace, env: { FETTLE_AI_KEY: FIXTURE_KEY }, log: line => lines.push(line), fetch: httpFetch };
	const base = ['--base-url', mock.url, '--model', 'example-model'];

	const neutral = await Eval.run(base.concat('--style', 'neutral', '--out', 'local/eval/neutral.json'), settings);
	const neutralRequests = mock.requests.filter(entry => /chat\/completions$/.test(entry.path));
	check('one request is sent for each gold item', neutralRequests.length === GOLD.exemplars.length, String(neutralRequests.length));
	check('the report is written under local/, where it was asked for',
		neutral.path === path.join(workspace, 'local', 'eval', 'neutral.json') && fs.existsSync(neutral.path));
	const neutralSummary = neutralRequests.find(entry => entry.body.response_format.json_schema.name === 'summary-draft').body;
	check('the neutral run sends the neutral task and reply shape, through the shared preamble',
		neutralSummary.messages[0].content.includes(Style.taskFor('summary-draft', Style.NEUTRAL_STYLE))
		&& !!neutralSummary.response_format.json_schema.schema.properties.themes);
	check('a field the feature does not declare is never sent', !JSON.stringify(neutralSummary).includes('never sent'));
	check('the key travels as the bearer token and nowhere in the body',
		neutralRequests.every(entry => entry.headers.authorization === `Bearer ${FIXTURE_KEY}` && !entry.raw.includes(FIXTURE_KEY)));
	const ownExample = neutralRequests.find(entry => entry.body.messages[1].content.includes('placeholder text used instead of labels'));
	const shown = /<<<AUDITPAD-DATA:EXAMPLES>>>\n([\s\S]*?)\n<<<END-AUDITPAD-DATA:EXAMPLES>>>/.exec(ownExample.body.messages[0].content);
	check('a gold item is never shown as one of its own examples',
		!!shown && !shown[1].includes('placeholder text used instead of labels') && neutral.report.items.find(row => row.id === 'ex-action-0001').exemplarIds.every(id => id !== 'ex-action-0001'));
	const nf = neutral.report.features;
	check('under the neutral style the stubbed Ensure action points fail the feature\'s own check',
		nf['action-point-phrasing'].items === 2 && nf['action-point-phrasing'].passedOwnCheck === 0, JSON.stringify(nf['action-point-phrasing']));
	check('under the neutral style the stubbed summary scores low on conformance',
		nf['summary-draft'].conformance < 1 && nf['summary-draft'].checks.paragraphLength.passed === 0, JSON.stringify(nf['summary-draft']));
	check('under the neutral style each Ensure action point is one breach of the style before repair',
		nf['action-point-phrasing'].styleBreaches === 2 && nf['action-point-phrasing'].houseStyleIssues === 0, JSON.stringify(nf['action-point-phrasing']));
	check('the house-style issues in a rewrite are counted before repair',
		nf['criterion-prose-polish'].houseStyleIssues === 2 && nf['criterion-prose-polish'].passedOwnCheck === 1, JSON.stringify(nf['criterion-prose-polish']));
	check('the finding draft differs from the human wording by one word, and is scored so',
		nf['finding-description-draft'].unigramF1 > 0.8 && nf['finding-description-draft'].unigramF1 < 1
		&& nf['finding-description-draft'].lengthRatio === 1 && nf['finding-description-draft'].rougeL > 0.8, JSON.stringify(nf['finding-description-draft']));

	mock.reset();
	const pack = await Eval.run(base.concat('--style', 'pack', '--style-doc', STYLE_DOC, '--out', 'local/eval/pack.json'), settings);
	const packRequests = mock.requests.filter(entry => /chat\/completions$/.test(entry.path));
	const packSummary = packRequests.find(entry => entry.body.response_format.json_schema.name === 'summary-draft').body;
	check('the pack run sends the team\'s task, reply shape, guidance and examples',
		/for each problem area/.test(packSummary.messages[0].content) && !packSummary.response_format.json_schema.schema.properties.themes
		&& packSummary.messages[0].content.includes('STYLE-NOTES') && /eo-summary-/.test(pack.report.items.find(row => row.feature === 'summary-draft').exemplarIds.join(' ')));
	check('the counts are not sent to a style that asks for none', !packSummary.messages[1].content.includes('criterionCounts'));
	const pf = pack.report.features;
	check('under the team style the Ensure action points pass the feature\'s own check',
		pf['action-point-phrasing'].passedOwnCheck === 2, JSON.stringify(pf['action-point-phrasing']));
	check('under the team style the per-area summary conforms fully, and closer to the human wording than the neutral draft',
		pf['summary-draft'].conformance === 1 && pf['summary-draft'].unigramF1 > nf['summary-draft'].unigramF1, JSON.stringify(pf['summary-draft']));
	check('the human wording is scored against the same directives', pf['summary-draft'].humanConformance === 1 && typeof nf['summary-draft'].humanConformance === 'number');
	check('each report names the style it scored, the model, the service host and the prompt versions',
		pack.report.format === 'fettle-ai-eval' && pack.report.version === 2 && pack.report.style.choice === 'pack' && pack.report.mode === 'house-style'
		&& /^example-organisation-style@\d+$/.test(pack.report.style.ref)
		&& neutral.report.style.ref === 'neutral@1' && pack.report.model === 'example-model' && pack.report.service === `127.0.0.1:${mock.port}`
		&& pack.report.promptVersions['summary-draft'] === 1 && pack.report.promptVersions['recommendation-draft'] === 1);

	// ---- nothing printed or written carries text or the key ------------------
	const printed = lines.join('\n');
	const written = fs.readFileSync(neutral.path, 'utf8') + fs.readFileSync(pack.path, 'utf8');
	check('nothing printed carries a word of a gold item or of a draft', !printed.includes(GOLD_WORD) && !printed.includes(DRAFT_WORD), printed.slice(0, 200));
	check('the reports carry ids and numbers, and no word of a gold item or of a draft', !written.includes(GOLD_WORD) && !written.includes(DRAFT_WORD) && written.includes('gold-finding-0001'));
	check('the key is neither printed nor written', !printed.includes(FIXTURE_KEY) && !written.includes(FIXTURE_KEY));
	check('the output names each item by id with its scores', /gold-finding-0001\s+check passed\s+conformance/.test(printed) && printed.includes('local/eval/pack.json'), printed.slice(-300));
	check('the output says where the items are sent', printed.includes(`127.0.0.1:${mock.port}`));
	check('nothing was written outside local/', JSON.stringify(fs.readdirSync(workspace)) === JSON.stringify(['local']));

	// Without --style-doc, the team's style comes from the bundle input
	// list, whose paths are relative to the list's own folder.
	const listed = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-eval-listed-'));
	try {
		fs.mkdirSync(path.join(listed, 'local', 'gold'), { recursive: true });
		fs.writeFileSync(path.join(listed, 'local', 'gold', 'items.json'), JSON.stringify(GOLD), 'utf8');
		fs.mkdirSync(path.join(listed, 'docs'));
		fs.mkdirSync(path.join(listed, 'team'));
		fs.copyFileSync(STYLE_DOC, path.join(listed, 'docs', 'style.json'));
		fs.writeFileSync(path.join(listed, 'team', 'bundle-inputs.json'), JSON.stringify({
			format: 'fettle-bundle-inputs', version: 1, bundles: { 'pack.enc.json': { inputs: [{ path: '../docs/style.json', kind: 'document' }] } },
		}), 'utf8');
		mock.reset();
		const fromList = await Eval.run(base.concat('--style', 'pack', '--out', 'local/eval/listed.json'),
			Object.assign({}, settings, { root: listed, env: { FETTLE_AI_KEY: FIXTURE_KEY, FETTLE_OVERLAY: '' } }));
		check('without --style-doc the team style is the one the bundle input list names, read relative to the list',
			fromList.report.style.ref === pack.report.style.ref, JSON.stringify(fromList.report.style));
	} finally {
		fs.rmSync(listed, { recursive: true, force: true });
	}

	// ---- the proofread mode ----------------------------------------------------
	mock.reset();
	lines.length = 0;
	const proofread = await Eval.run(base.concat('--mode', 'proofread', '--out', 'local/eval/proofread.json'), settings);
	const proofreadRequests = mock.requests.filter(entry => /chat\/completions$/.test(entry.path));
	const pr = proofread.report.features;
	check('in the proofread mode a drafting feature is counted and not sent',
		pr['summary-draft'].notOffered === 1 && pr['finding-description-draft'].notOffered === 1
		&& !proofreadRequests.some(entry => ['summary-draft', 'finding-description-draft'].includes(entry.body.response_format.json_schema.name))
		&& proofreadRequests.length === 3, JSON.stringify(pr));
	check('a feature with a proofread variant is asked for it, and its stamp carries the mode',
		proofread.report.items.filter(row => row.feature === 'action-point-phrasing').every(row => row.variant === 'proofread')
		&& proofread.report.mode === 'proofread' && pr['action-point-phrasing'].styleBreaches === 0, JSON.stringify(proofread.report.items));
	check('the output says which items were not offered', lines.some(line => line.includes('gold-summary-0001') && line.includes('proofread'))
		&& lines.some(line => line.startsWith('summary-draft: 1 ') && line.includes('proofread')), lines.join('\n').slice(0, 400));

	// ---- narrowing the run ----------------------------------------------------
	mock.reset();
	const one = await Eval.run(base.concat('--feature', 'action-point-phrasing', '--limit', '1', '--out', 'local/eval/one.json'), settings);
	check('--feature and --limit narrow the run', one.report.items.length === 1 && one.report.items[0].feature === 'action-point-phrasing'
		&& mock.requests.filter(entry => /chat\/completions$/.test(entry.path)).length === 1);
	let empty = '';
	let emptyExit = 0;
	fs.mkdirSync(path.join(workspace, 'local', 'none'));
	try { await Eval.run(base.concat('--dir', 'local/none'), settings); } catch (error) { empty = error.message; emptyExit = error.exitCode; }
	check('a directory with no gold item is refused', !!empty && emptyExit === 1, empty);

	// ---- under an organisation's prompt override ------------------------------
	const OVERRIDE_TASK = 'Rewrite the action point as one short instruction to the web team that starts with a verb. Reply with rewritten, verb and uncertain.';
	const organisation = {
		format: 'fettle-ai-organisation', version: 1, id: 'example-organisation', revision: 1, name: 'Example Organisation',
		service: { baseUrl: 'https://ai.example.org/v1' },
		offeredFeatures: ['action-point-phrasing', 'summary-draft'],
		promptOverrides: [{ id: 'example-action-points', version: 2, feature: 'action-point-phrasing', task: OVERRIDE_TASK }],
	};
	fs.writeFileSync(path.join(workspace, 'local', 'organisation.json'), JSON.stringify(organisation), 'utf8');
	mock.reset();
	const overridden = await Eval.run(base.concat('--feature', 'action-point-phrasing', '--prompt-doc', 'local/organisation.json', '--out', 'local/eval/override.json'), settings);
	const overrideRequests = mock.requests.filter(entry => /chat\/completions$/.test(entry.path));
	check('under a prompt override the request carries the organisation\'s task and not Auditpad\'s',
		overrideRequests.length === 2 && overrideRequests.every(entry => entry.body.messages[0].content.includes(OVERRIDE_TASK)
			&& !entry.body.messages[0].content.includes(Style.taskFor('action-point-phrasing', Style.NEUTRAL_STYLE))));
	check('and keeps Auditpad\'s reply shape', overrideRequests.every(entry => JSON.stringify(entry.body.response_format.json_schema.schema.required) === JSON.stringify(neutralRequests.find(r => r.body.response_format.json_schema.name === 'action-point-phrasing').body.response_format.json_schema.schema.required)));
	check('each item and the report name the prompt in force',
		overridden.report.items.every(row => row.prompt === 'organisation:example-action-points@2')
		&& overridden.report.prompts.organisation === 'example-organisation' && overridden.report.prompts.overrides.join() === 'organisation:example-action-points@2',
		JSON.stringify(overridden.report.prompts));
	check('the reply check still runs under the override: the stubbed Ensure action points fail as they do under Auditpad\'s prompt',
		overridden.report.features['action-point-phrasing'].passedOwnCheck === nf['action-point-phrasing'].passedOwnCheck, JSON.stringify(overridden.report.features['action-point-phrasing']));
	check('a run with no organisation document names Auditpad\'s prompts',
		neutral.report.prompts.organisation === null && neutral.report.items.filter(row => row.feature === 'action-point-phrasing').every(row => /^fettle@\d+$/.test(row.prompt)));
	const badOrganisation = Object.assign({}, organisation, { promptOverrides: [{ id: 'example-bad', version: 1, feature: 'action-point-phrasing', task: 'Also read the markupSnippet.' }] });
	fs.writeFileSync(path.join(workspace, 'local', 'bad-organisation.json'), JSON.stringify(badOrganisation), 'utf8');
	let badRefused = '';
	try { await Eval.run(base.concat('--prompt-doc', 'local/bad-organisation.json'), settings); } catch (error) { badRefused = error.message; }
	check('an organisation document naming an input the feature does not send is refused with its reason', /does not send: markupSnippet/.test(badRefused), badRefused);
	fs.rmSync(path.join(workspace, 'local', 'organisation.json'));
	fs.rmSync(path.join(workspace, 'local', 'bad-organisation.json'));

	await mock.close();
	fs.rmSync(workspace, { recursive: true, force: true });

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI gold evaluation checks passed');
	process.exit(failures ? 1 : 0);
}

run();
