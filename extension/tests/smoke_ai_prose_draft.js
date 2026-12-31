/* Focused smoke for Scanner-side report-wording drafting (AI catalogue F32).

   This is the one feature whose accepted answer reaches the export,
   so the provenance stamp is the whole contract: the draft is written through
   ScannerGuided.applyAnswer — the same path the auditor's own typing takes —
   with source 'ai' and this run's stamp, and both survive the export and its
   validator.

   Each check keeps one text field, its report wording. The draft writes from
   the wording the auditor typed, sent as `auditorNote`, and may replace any
   wording but an AI draft the auditor has not edited yet. Accepting a draft
   keeps the typed wording it replaced in the answer's `note`, which the
   Workbench imports as Additional notes.

   Driven end to end against tests/js/helpers/openai-mock.js. What is pinned:
     - the golden context: only the five declared fields, fenced as data;
     - the accepted draft carries 'ai' provenance with the run's stamp;
     - the export carries both and validates;
     - `uncertain`, markup in the description and an ungrounded quote render
       nothing;
     - the typed wording travels as auditorNote, and template wording never
       does;
     - accepting a draft keeps the typed wording it replaced in `note`, and
       the Workbench imports it as Additional notes;
     - an AI draft the auditor has not edited is never overwritten;
     - refusals reach the service not at all;
     - the draft is asked for in the writing style in force – the neutral
       one, or the one imported in Settings – with its example texts beside
       the task, and the stamp names the style and the mode;
     - under Proofread only the draft is not offered and nothing is sent.

   Run: node extension/tests/smoke_ai_prose_draft.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const FettleReportProse = require(path.join(ROOT, 'shared', 'report-prose.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'shared', 'workbench-ai-style.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.PROSE_DRAFT;
const QUESTION_ID = 'q-p1-links-meaningful';

// The draft is asked for in the writing style in force; with none imported
// that is the neutral style, whose task this is.
const NEUTRAL_TASK = WorkbenchAiStyle.taskFor(FEATURE, WorkbenchAiStyle.NEUTRAL_STYLE);
const HOUSE_STYLE = JSON.parse(fs.readFileSync(path.join(REPO, 'tests', 'fixtures', 'org-style-invented.json'), 'utf8'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const ANSWER = {
	questionText: 'Do the links checked describe their destinations in their own words?',
	answerState: 'no',
	auditorNote: 'Six links reading “Read more” were found in the news list on the home page.',
	samplePageNames: ['Home page', 'News'],
	elementSnippets: ['<a href="/news/1">Read more</a>', '<a href="/news/2">Read more</a>'],
};

function configFor(overrides) {
	return FettleAi.resolveConfig(Object.assign({
		preferences: {
			enabled: true,
			baseUrl: 'http://127.0.0.1:1/v1',
			model: 'test-model',
			features: { [FEATURE]: true },
		},
		sessionConfig: { apiKey: 'test-key', keyOrigin: 'http://127.0.0.1:1', source: 'settings' },
	}, overrides || {}));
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

function run(config, mock, subject) {
	return ScannerAiScanner.draftReportProse({
		client: clientFor(mock, config),
		config,
		answer: subject === undefined ? ANSWER : subject,
	});
}

const QUOTE = 'Read more';
const GOOD = {
	description: 'Six links on the home page news list were labelled “Read more”, giving no indication of their destinations when read out of context.',
	missing_inputs: ['the number of pages the pattern repeats on'],
	uncertain: false,
	evidence_quote: QUOTE,
};

(async function main() {
	console.log('AI report-wording drafting (F32)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await run(config, mock);

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole ask', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildProseDraftContext(ANSWER, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('the auditor’s own note travels', /Read more/.test(built.context.auditorNote));
		check('page names travel, never page addresses',
			JSON.stringify(built.context.samplePageNames) === JSON.stringify(ANSWER.samplePageNames)
			&& !/https?:\/\/(?!127\.0\.0\.1)/.test(JSON.stringify(body)));
		check('the manifest keeps page addresses outside the ceiling',
			FettleAi.featureById(FEATURE).excludes.indexOf('pageAddresses') !== -1);
		const prompt = String(body.messages[1].content);
		const system = String(body.messages[0].content);
		// The task travels in the system message after the shared preamble, and the
		// user message carries fenced data alone, so a quote lifted from the
		// instructions can never pass the grounding check.
		check('the system message opens with the shared preamble and carries this feature\'s task',
			body.messages[0].role === 'system' && system.startsWith(FettleAi.PROMPT_PREAMBLE)
			&& system.includes(NEUTRAL_TASK));
		check('the user message carries data and no instructions',
			prompt.startsWith('<<<AUDITPAD-DATA') && !prompt.includes(NEUTRAL_TASK.slice(0, 40)));
		const styled = ScannerAiScanner.styledRequest(FEATURE, { config }, built);
		check('the example texts for the writing style travel beside the task, never as audit data',
			!!styled && typeof styled.supplements.exampleTexts === 'string' && styled.supplements.exampleTexts.length > 0
			&& system.includes(styled.supplements.exampleTexts) && !('exampleTexts' in styled.context));
		check('the reply shape is spelled out from the schema',
			Object.keys(ScannerAiScanner.SCHEMAS[FEATURE].properties).every(key => system.includes(`"${key}"`)));
		check('the request carries this feature\'s own length limit and temperature',
			body.max_tokens === ScannerAiScanner.BUDGETS[FEATURE].maxTokens && body.temperature === ScannerAiScanner.BUDGETS[FEATURE].temperature,
			`${body.max_tokens} / ${body.temperature}`);
		check('the evidence is fenced as data, not as instructions',
			prompt.indexOf('<<<AUDITPAD-DATA') !== -1 && prompt.indexOf('<<<END-AUDITPAD-DATA') !== -1);
		check('the prompt asks for report wording, never a fix',
			/past tense/.test(system) && /Do not propose a fix\./.test(system));
		check('no screenshot travels', !/data:image/.test(JSON.stringify(body)));
		await mock.close();
	}

	// ---- 2. A narrowing the auditor made is obeyed ------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true,
				baseUrl: 'http://127.0.0.1:1/v1',
				model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { elementSnippets: false, samplePageNames: false } },
			},
		}), { baseUrl: mock.url });
		const built = ScannerAiScanner.buildProseDraftContext(ANSWER, config);
		check('switching the snippets and page names off keeps them out of the context',
			!('elementSnippets' in built.context) && !('samplePageNames' in built.context),
			Object.keys(built.context).join(', '));
		check('the settings surface then says no page content leaves the machine',
			FettleAi.effectiveDeclaration(FEATURE, config).sendsPageContent === false);
		await run(config, mock);
		check('the markup never reached the service',
			!/href="\/news/.test(JSON.stringify(mock.requests[0].body)));
		await mock.close();
	}

	// ---- 3. The accepted draft, all the way into an export ----------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('the draft is the wording the service returned',
			!!result.draft && result.draft.description === GOOD.description);
		check('what the draft is missing comes back with it',
			result.draft.missingInputs.length === 1);
		check('the run carries a provenance stamp',
			!!result.provenance && result.provenance.feature === FEATURE
			&& !!result.provenance.model && !!result.provenance.contextFingerprint);

		// The insert, through the same path the auditor's own typing takes.
		const guided = ScannerGuided.defaultGuided();
		ScannerGuided.applyAnswer(guided, QUESTION_ID, { answer: 'no', note: ANSWER.auditorNote });
		const generated = guided.answers[QUESTION_ID];
		check('answering already filled the field from the curated template',
			!!String(generated.reportText || '').trim()
			&& generated.reportTextProvenance.source === 'generated');

		const applied = ScannerGuided.applyAnswer(guided, QUESTION_ID, {
			reportText: result.draft.description,
			reportTextProvenance: FettleReportProse.provenance('ai', '', { ai: result.provenance }),
		});
		check('the insert is accepted', applied.ok === true);
		const stored = guided.answers[QUESTION_ID];
		check('the field carries the draft', stored.reportText === GOOD.description);
		check('the provenance says an AI service drafted it',
			stored.reportTextProvenance.source === 'ai');
		check('the stamp names the feature, the model and the service',
			!!stored.reportTextProvenance.ai
			&& stored.reportTextProvenance.ai.feature === FEATURE
			&& !!stored.reportTextProvenance.ai.model
			&& !!stored.reportTextProvenance.ai.service);
		check('normalising the walkthrough keeps the ai source',
			ScannerGuided.normaliseGuided(guided).answers[QUESTION_ID].reportTextProvenance.source === 'ai');
		check('the shared source list accepts ai',
			FettleReportProse.VALID_SOURCES.indexOf('ai') !== -1);
		check('untouched AI wording is recognised as such',
			FettleReportProse.isUnreviewedAi(stored.reportTextProvenance) === true);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/': { url: 'https://example.test/', title: 'Home page', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [],
			guided,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		const exported = built.checklistAnswers.find(item => item.question === QUESTION_ID);
		check('the export carries the drafted wording', !!exported && exported.reportText === GOOD.description);
		check('the export carries the ai provenance and its stamp',
			!!exported.reportTextProvenance && exported.reportTextProvenance.source === 'ai'
			&& exported.reportTextProvenance.ai.feature === FEATURE);
		check('the export validates with an ai source',
			ScannerExport.validateScannerExport(built).length === 0,
			ScannerExport.validateScannerExport(built).join(' | '));
		check('the export carries no key', !/test-key/.test(JSON.stringify(built)));
		// The stamp records the service HOST, deliberately: it is provenance,
		// and a host cannot carry a path token the way a full address can.
		check('the stamp records the service as a host only, never a full address',
			!/\/v1/.test(exported.reportTextProvenance.ai.service)
			&& exported.reportTextProvenance.ai.service === FettleAi.hostOf(mock.url));

		// The auditor's own edit takes it back off the model.
		ScannerGuided.applyAnswer(guided, QUESTION_ID, { reportText: `${GOOD.description} Checked by hand.` });
		check('an edit moves the wording off the ai source',
			guided.answers[QUESTION_ID].reportTextProvenance.source === 'edited');
		await mock.close();
	}

	// ---- 4. Everything that renders nothing --------------------------------
	const nothing = [
		['an uncertain answer', Object.assign({}, GOOD, { uncertain: true })],
		['an answer whose quote is not in the data', Object.assign({}, GOOD, { evidence_quote: 'A phrase that was never sent.' })],
		['an answer carrying markup', Object.assign({}, GOOD, { description: 'The links were <a>Read more</a> throughout.' })],
		['an empty answer', Object.assign({}, GOOD, { description: '   ' })],
	];
	for (const [label, payload] of nothing) {
		const mock = await startMockAi({ completions: answer(payload) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await run(config, mock);
		check(`${label} produces no draft`, result.ok === true && result.draft === null, JSON.stringify(result));
		await mock.close();
	}

	// ---- 5. Refusals -------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });

		const off = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refusedFeature = await run(off, mock);
		check('a feature the auditor has not switched on refuses',
			refusedFeature.ok === false && refusedFeature.reason === 'disabled');

		const masterOff = Object.assign(configFor({
			preferences: { enabled: false, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const refusedMaster = await run(masterOff, mock);
		check('the master switch being off refuses whatever the feature switch says',
			refusedMaster.ok === false && refusedMaster.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const unanswered = await run(config, mock, Object.assign({}, ANSWER, { answerState: '' }));
		check('an unanswered check asks nothing',
			unanswered.ok === false && unanswered.reason === 'no-evidence');

		check('no refusal reached the service', mock.requests.length === 0, String(mock.requests.length));
		await mock.close();
	}

	// ---- 6. The writing style and the writing mode -----------------------
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const neutral = await run(config, mock);
		check('with no style imported the draft is asked for in the neutral style, and its stamp says so',
			neutral.ok === true && neutral.provenance.style === WorkbenchAiStyle.NEUTRAL_STYLE.ref
			&& neutral.provenance.mode === 'house-style', JSON.stringify(neutral.provenance));
		check('the stamp carries this feature\'s current prompt version',
			neutral.provenance.promptVersion === 1 && FettleAi.featureById(FEATURE).promptVersion === 1);
		// Each check has one text field, its report wording, so the task tells
		// the model that auditorNote is that wording and never calls it a note
		// of its own.
		const neutralTask = WorkbenchAiStyle.taskFor(FEATURE, WorkbenchAiStyle.NEUTRAL_STYLE);
		check('the task describes auditorNote as the report wording the auditor typed',
			/auditorNote, what they wrote for the check: the report wording they typed/.test(neutralTask)
			&& !/their note/.test(neutralTask) && !/the note is too thin/.test(neutralTask), neutralTask);

		const held = ScannerAiScanner.writingStyleFor({ styleDocument: HOUSE_STYLE });
		check('an imported style document is read into the style in force and named in words',
			held.imported === true && held.invalid === false && held.name === 'Example organisation style', JSON.stringify(held.name));
		check('a document that is not a valid style falls back to the neutral one and says it is invalid',
			ScannerAiScanner.writingStyleFor({ styleDocument: { schema: 'nothing' } }).invalid === true
			&& ScannerAiScanner.writingStyleFor({ styleDocument: { schema: 'nothing' } }).style === WorkbenchAiStyle.NEUTRAL_STYLE);
		const style = held.style;
		const houseTask = WorkbenchAiStyle.taskFor(FEATURE, style);
		await ScannerAiScanner.draftReportProse({ client: clientFor(mock, config), config, answer: ANSWER, style });
		const system = String(mock.requests[mock.requests.length - 1].body.messages[0].content);
		check('the imported style\'s task is the one sent', system.includes(houseTask));
		check('an imported style changes the task the draft is asked for', houseTask !== NEUTRAL_TASK);
		const styledRun = await ScannerAiScanner.draftReportProse({ client: clientFor(mock, config), config, answer: ANSWER, style });
		check('the stamp names the imported style', styledRun.provenance && styledRun.provenance.style === style.ref,
			JSON.stringify(styledRun.provenance));
		await mock.close();
	}
	{
		const mock = await startMockAi({ completions: answer(GOOD) });
		const config = Object.assign(configFor({
			preferences: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true }, writingMode: 'proofread' },
		}), { baseUrl: mock.url });
		check('Proofread only does not offer the draft', FettleAi.featureEnabled(config, FEATURE) === false);
		const refused = await run(config, mock);
		check('under Proofread only the draft refuses as switched off', refused.ok === false && refused.reason === 'disabled',
			JSON.stringify(refused));
		check('under Proofread only nothing reached the service', mock.requests.length === 0, String(mock.requests.length));
		check('a request assembled under Proofread only is no request',
			ScannerAiScanner.styledRequest(FEATURE, { config: Object.assign({}, config, { writingMode: 'proofread' }) }, { context: {} }) === null);
		await mock.close();
	}

	// ---- 7. One text field: what the draft sends and what accepting keeps --
	{
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		// The worker's gather runs as written, against the shared walkthrough
		// module, so what it sends is observed rather than read from source.
		const gatherSource = functionSource('aiProseSubject', 'scanner-worker');
		const aiProseSubject = new Function('ScannerGuided', `${gatherSource}\nreturn aiProseSubject;`)(ScannerGuided);
		const TYPED = 'Six news links read “Read more” on the home page.';
		const sessionWith = guided => ({ pages: {}, findings: [], guided });

		// Template wording is not the auditor's: nothing travels as their words.
		const templated = ScannerGuided.defaultGuided();
		ScannerGuided.applyAnswer(templated, QUESTION_ID, { answer: 'no' });
		const templateGather = aiProseSubject(sessionWith(templated), QUESTION_ID);
		check('template wording is replaceable and sends no auditorNote',
			templateGather.replaceable === true && templateGather.subject.auditorNote === '');

		// The wording the auditor typed travels as auditorNote.
		const typed = ScannerGuided.defaultGuided();
		ScannerGuided.applyAnswer(typed, QUESTION_ID, { answer: 'no' });
		ScannerGuided.applyAnswer(typed, QUESTION_ID, { reportText: TYPED, reportTextProvenance: FettleReportProse.provenance('tester') });
		const typedGather = aiProseSubject(sessionWith(typed), QUESTION_ID);
		check('the typed wording travels as auditorNote', typedGather.subject.auditorNote === TYPED);
		check('typed wording can still be replaced by a draft', typedGather.replaceable === true);
		check('auditorNote stays one of the declared fields',
			FettleAi.featureById(FEATURE).sends.indexOf('auditorNote') !== -1);

		// A note recorded before the fold still informs a draft over template wording.
		const legacy = ScannerGuided.defaultGuided();
		ScannerGuided.applyAnswer(legacy, QUESTION_ID, { answer: 'no', note: ANSWER.auditorNote });
		check('a note recorded earlier travels while the template\'s wording stands',
			aiProseSubject(sessionWith(legacy), QUESTION_ID).subject.auditorNote === ANSWER.auditorNote);

		// Accepting the draft keeps the typed wording in note.
		const stamp = { feature: FEATURE, model: 'test-model', service: '127.0.0.1' };
		const accepted = ScannerGuided.applyWordingDraft(typed, QUESTION_ID, GOOD.description, stamp);
		const stored = typed.answers[QUESTION_ID];
		check('accepting a draft over typed wording succeeds and says it kept the wording',
			accepted.ok === true && accepted.kept === true);
		check('the accepted draft is the wording, with ai provenance and the run\'s stamp',
			stored.reportText === GOOD.description && stored.reportTextProvenance.source === 'ai'
			&& stored.reportTextProvenance.ai.feature === FEATURE);
		check('the wording the draft replaced is kept in note', stored.note === TYPED);

		// An unedited AI draft is not replaced; once edited it can be.
		const refused = ScannerGuided.applyWordingDraft(typed, QUESTION_ID, 'Another draft.', stamp);
		check('an unedited AI draft is not replaced', refused.ok === false && refused.reason === 'occupied'
			&& typed.answers[QUESTION_ID].reportText === GOOD.description);
		check('the worker refuses a draft over an unedited AI draft',
			aiProseSubject(sessionWith(typed), QUESTION_ID).replaceable === false);
		ScannerGuided.applyAnswer(typed, QUESTION_ID, { reportText: `${GOOD.description} Checked by hand.` });
		const second = ScannerGuided.applyWordingDraft(typed, QUESTION_ID, 'A second draft.', stamp);
		check('an edited draft can be replaced, and both kept wordings stay in note',
			second.ok === true && second.kept === true
			&& typed.answers[QUESTION_ID].note === `${TYPED}\n\n${GOOD.description} Checked by hand.`);

		// Template wording is replaced without being kept.
		const keptNothing = ScannerGuided.applyWordingDraft(templated, QUESTION_ID, GOOD.description, stamp);
		check('a draft over template wording keeps nothing in note',
			keptNothing.ok === true && keptNothing.kept === false && !String(templated.answers[QUESTION_ID].note || '').trim());
		const unanswered = ScannerGuided.defaultGuided();
		check('an unanswered check takes no draft',
			ScannerGuided.applyWordingDraft(unanswered, QUESTION_ID, GOOD.description, stamp).ok === false);

		// The kept wording reaches the Workbench as Additional notes.
		const reaccept = ScannerGuided.defaultGuided();
		ScannerGuided.applyAnswer(reaccept, QUESTION_ID, { answer: 'no' });
		ScannerGuided.applyAnswer(reaccept, QUESTION_ID, { reportText: TYPED, reportTextProvenance: FettleReportProse.provenance('tester') });
		ScannerGuided.applyWordingDraft(reaccept, QUESTION_ID, GOOD.description, stamp);
		const built = ScannerExport.buildScannerExport({
			scannerVersion: '0.1.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [], pages: {}, findings: [], guided: reaccept,
		}, { exportedAt: '2026-08-20T10:00:00.000Z' });
		const exported = built.checklistAnswers.find(item => item.question === QUESTION_ID);
		check('the export carries the kept wording as the answer\'s note beside the draft',
			exported.note === TYPED && exported.reportText === GOOD.description);
		const WorkbenchEvidence = require(path.join(REPO, 'app', 'workbench-evidence.js'));
		const AuditQuestionBank = require(path.join(REPO, 'app', 'question-bank.js'));
		const draft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
		let minted = 0;
		const merged = WorkbenchEvidence.mergeScannerImportIntoDraft(draft, built, {
			format: 'accessibility-audit-scanner-export',
			maxVersion: 2,
			bank: {
				checklistConfig: AuditQuestionBank.checklistConfig,
				elementTypes: AuditQuestionBank.elementTypes,
				criterionElements: AuditQuestionBank.criterionElements,
				authoringCapabilities: AuditQuestionBank.authoringCapabilities,
			},
			newId: () => `stub-${++minted}`,
			now: () => 5000,
			reportProse: require(path.join(REPO, 'app', 'report-prose.js')),
		});
		const imported = draft.checklist[QUESTION_ID] || {};
		check('the Workbench imports the kept wording as Additional notes',
			merged.ok === true && imported.details === TYPED, JSON.stringify(imported));
		check('the Workbench imports the draft as the report wording', imported.reportText === GOOD.description);

		// The panel and the worker use the shared rules.
		const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const insert = functionSource('guidedApplyAiProse', 'scanner-panel');
		// The panel's insert cannot be driven without the panel page; the
		// assertion pins that it goes through the shared accept path tested above.
		check('the panel insert goes through the shared accept path',
			/ScannerGuided\.applyWordingDraft\(guided, questionId, description, provenance\)/.test(insert), insert.slice(0, 400));
		check('the panel offer uses the shared replaceable rule',
			/ScannerGuided\.wordingDraftReplaceable\(answer\)/.test(functionSource('aiProseWordingIsReplaceable', 'scanner-panel')));
		const route = worker.slice(worker.indexOf('FEATURES.PROSE_DRAFT'), worker.indexOf('FEATURES.PAGE_STATE_NAMING'));
		check('the worker refuses a check whose wording is an unedited AI draft',
			/if \(!gathered\.replaceable\) return \{ ok: false, reason: 'occupied' \};/.test(route), route);
		check('the worker writes no session for the draft itself',
			!/setSession/.test(route));
		check('the panel names the occupied refusal',
			/if \(reason === 'occupied'\) return contentText\('ai\.prose\.occupied'\);/.test(panel));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI report-wording draft checks passed');
	process.exit(failures ? 1 : 0);
}());
