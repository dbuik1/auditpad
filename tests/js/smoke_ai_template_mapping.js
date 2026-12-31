// Focused smoke for AI help with organisation template mapping
// (template-mapping-assist).
//
// Proves, with recorded replies and no live service:
//   1. the feature is registered like every other: Workbench, off by
//      default, its own switch, turned on by Turn on all AI features, and
//      offered whatever the writing mode;
//   2. the request carries an outline of the template – ids, style names,
//      heading levels, field names and short excerpts – never the whole
//      document and never an audit's values, inside the fields the
//      auditor's settings allow, with the reply shape in the prompt;
//   3. through the shared client against a local stand-in service, every
//      invented template in tests/fixtures/template-mapping/cases.json gets
//      exactly the recorded outcome: suggestions naming ids the outline does
//      not hold, cover values Auditpad does not have, a paragraph that holds a
//      field, or a place a template with its own anchor does not need are
//      each discarded on their own; a service that refuses json_schema is
//      asked again more loosely, and one that ignores the reply format and
//      wraps the JSON in prose is still read;
//   4. the name-matching suggestion still works with AI off;
//   5. in the generate dialog: no AI trigger while the feature is off; with
//      it on, a marked trigger in the mapping disclosure; suggestions arrive
//      in a marked frame above the choices, fill the choices with each
//      marked, and change nothing stored – Generate waits – until Keep these
//      choices; a choice changed by hand loses its marker and keeps the
//      hand-made value; Discard leaves the mapping as it was; a failed
//      request says why and offers the trigger again;
//   6. the live evaluation (tools/eval_template_mapping.js) skips without
//      FETTLE_AI_KEY, refuses a key on the command line, and with a key
//      scores the recorded replies as recorded without writing the key.
//
// Run: node tests/js/smoke_ai_template_mapping.js   (requires jsdom)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const os = require('os');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { engineWindow } = require('./helpers/word-engine');
const { startMockAi } = require('./helpers/openai-mock');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const templates = require('./helpers/invented-templates');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const TemplateAi = require(path.join(ROOT, 'app', 'workbench-template-ai.js'));
const templateCheck = require(path.join(ROOT, 'app', 'report-template-check.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const evalTool = require(path.join(ROOT, 'tools', 'eval_template_mapping.js'));

const FEATURE = 'template-mapping-assist';
const COPY = WorkbenchCopy.aiFeatures.templateMapping;
const GENERATE_COPY = WorkbenchGenerate.COPY;
// An invented stand-in, never a real credential.
const FIXTURE_KEY = 'fixture-template-mapping-key';
const ICON = '<svg class="icon" aria-hidden="true" viewBox="0 0 16 16"></svg>';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(test, label) {
	for (let i = 0; i < 400; i += 1) {
		if (test()) return true;
		await delay(10);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

const cases = evalTool.loadCases();
const byId = id => cases.find(entry => entry.id === id);
const replyContent = entry => (typeof entry.recordedReply === 'string' ? entry.recordedReply : JSON.stringify(entry.recordedReply));
const replyEntry = entry => ({ status: 200, json: { choices: [{ message: { content: replyContent(entry) }, finish_reason: 'stop' }] } });

(async () => {
	// ---- 1. registration ---------------------------------------------------
	console.log('The feature is registered and opt-in');
	const entry = FettleAi.featureById(FEATURE);
	check('the manifest declares it for the Workbench', !!entry && entry.product === 'workbench' && entry.built);
	check('it is off by default', !!entry && entry.defaultEnabled === false);
	check('it reads rather than writes report text, so it is offered under Proofread only as well',
		!!entry && entry.family === 'writing' && entry.writingRole === 'reading' && FettleAi.featureOfferedInMode(FEATURE, 'proofread'));
	check('it sends no page content, no images and no web addresses',
		!!entry && !entry.sendsPageContent && !entry.sendsPixels && !entry.sendsUrls);
	const base = { enabled: true, baseUrl: 'https://ai.example.test/v1', model: 'example-model' };
	const sessionConfig = { apiKey: FIXTURE_KEY, keyOrigin: new URL(base.baseUrl).origin };
	const configured = FettleAi.resolveConfig({ preferences: base, sessionConfig });
	check('a configured service with the master switch on does not turn it on', !FettleAi.featureEnabled(configured, FEATURE));
	const own = FettleAi.resolveConfig({ preferences: Object.assign({}, base, { features: { [FEATURE]: true } }), sessionConfig });
	check('its own switch turns it on', FettleAi.featureEnabled(own, FEATURE));
	const allOn = FettleAi.turnOnAllFeatures({}, 'workbench');
	check('Turn on all AI features includes it', allOn.features[FEATURE] === true);
	const allButThis = Object.assign({}, allOn, { features: Object.assign({}, allOn.features, { [FEATURE]: false }) });
	check('everything is not on while it is off', FettleAi.allFeaturesOn(allOn, 'workbench') && !FettleAi.allFeaturesOn(allButThis, 'workbench'));

	// ---- 2. what the request carries ----------------------------------------
	console.log('The request carries an outline, never the document');
	const riverside = byId('riverside-trust');
	const riversideResult = evalTool.checkCase(riverside);
	const outline = TemplateAi.outline(riversideResult);
	const request = TemplateAi.request(outline, FettleAi.contextFieldsFor(FEATURE, {}));
	const context = request.context;
	check('every context field is declared', Object.keys(context).every(key => entry.sends.includes(key)), Object.keys(context).join(', '));
	check('paragraphs travel as ids with style names, heading levels and the fields they hold',
		JSON.stringify(context.templateOutline.slice(0, 4)) === JSON.stringify([
			{ id: 'p0', style: 'title', placeable: true, holds: ['f1'] },
			{ id: 'p1', style: 'subtitle', placeable: true, holds: ['f2'] },
			{ id: 'p2', style: 'normal', placeable: true, holds: ['f3', 'f4'] },
			{ id: 'p3', style: 'heading 1', placeable: true, level: 1 },
		]), JSON.stringify(context.templateOutline.slice(0, 4)));
	check('fields and content controls travel as ids, names and kinds',
		JSON.stringify(context.templateFields) === JSON.stringify([
			{ id: 'f1', name: 'subject_line', kind: 'field' }, { id: 'f2', name: 'svc', kind: 'field' }, { id: 'f3', name: 'issued', kind: 'field' },
			{ id: 'f4', name: 'assessor', kind: 'field' }, { id: 'f5', name: 'Classification', kind: 'control' },
		]), JSON.stringify(context.templateFields));
	check('cover values travel as ids and labels only, with no audit value',
		context.coverValues.length === templateCheck.FIELDS.length && context.coverValues.every(value => Object.keys(value).join() === 'id,label'));
	check('the body requirements say a place is needed', context.bodyRequirements.needsPlacement === true);
	check('the excerpts include a content control\'s placeholder', context.templateExcerpts.some(item => item.id === 'f5' && item.text === 'Choose a classification.'));
	check('the request is fenced as data and asks for the reply shape',
		/<<<AUDITPAD-DATA:TEMPLATE-OUTLINE>>>/.test(request.user) && /Reply with one JSON object/.test(FettleAi.replyShapeInstruction(request.schema)) && request.temperature === 0);

	const longText = 'This opening line of the template runs on far beyond the excerpt length the outline allows for any single paragraph of text.';
	const many = [templates.para(longText)].concat(Array.from({ length: 70 }, (unused, index) => templates.para(`Line ${index + 1}`))).join('');
	const manyResult = templateCheck.check(templates.makeTemplate({ body: many }), { libraries: require(path.join(ROOT, 'tools', 'docx-runtime.js')).loadLibraries() });
	const manyOutline = TemplateAi.outline(manyResult);
	const manyRequest = TemplateAi.request(manyOutline);
	check('an excerpt is cut to the declared length', manyOutline.paragraphs[0].text.length <= entry.cap.charsPerItem && !manyRequest.user.includes(longText));
	check('at most the declared number of paragraphs travels, and the rest are counted',
		manyOutline.paragraphs.length === entry.cap.items && manyOutline.left.paragraphs === 71 - entry.cap.items, `${manyOutline.paragraphs.length} ${manyOutline.left.paragraphs}`);
	const narrowed = TemplateAi.request(outline, FettleAi.contextFieldsFor(FEATURE, { contextOptions: { [FEATURE]: { templateExcerpts: false } } }));
	check('with the excerpts option off no template text travels',
		!('templateExcerpts' in narrowed.context) && !narrowed.user.includes('Report content starts here') && !narrowed.user.includes('Choose a classification'));

	// ---- 3. recorded replies through the shared client ------------------------
	console.log('Recorded replies, checked against each outline');
	const mock = await startMockAi({ completions: cases.map(replyEntry) });
	const client = FettleAi.createClient({ baseUrl: mock.url, apiKey: FIXTURE_KEY, model: 'example-model', sleep: async () => {} });
	for (const item of cases) {
		const result = evalTool.checkCase(item);
		const view = TemplateAi.outline(result);
		// eslint-disable-next-line no-await-in-loop
		const answer = await client.complete(TemplateAi.request(view));
		const verified = answer.ok ? TemplateAi.verify(answer.data, view, result) : null;
		const scored = evalTool.score(item, verified);
		const recorded = item.recordedOutcome;
		check(`${item.id}: the recorded reply is kept and discarded as recorded, and scores as recorded`,
			!!verified && scored.kept === recorded.kept && scored.discarded === recorded.discarded
			&& scored.bodyCorrect === recorded.bodyCorrect && scored.fieldsCorrect === recorded.fieldsCorrect,
			JSON.stringify(scored));
	}
	const first = mock.requests[0].body;
	check('the request asks for the reply shape through json_schema', first.response_format && first.response_format.type === 'json_schema'
		&& first.response_format.json_schema.name === FEATURE);
	check('the system prompt opens with the shared preamble and carries the shape', first.messages[0].content.startsWith(FettleAi.PROMPT_PREAMBLE)
		&& first.messages[0].content.includes('Reply with one JSON object'));
	check('a reply wrapped in prose and a code fence is still read, with one request per case',
		typeof byId('eastfield-letterhead').recordedReply === 'string' && byId('eastfield-letterhead').recordedOutcome.kept === 1
		&& mock.requests.length === cases.length);
	await mock.close();

	const refusing = await startMockAi({ completions: [
		{ status: 400, json: { error: { message: 'response_format json_schema is not supported' } } },
		replyEntry(byId('northgate-agency')),
	] });
	const looseClient = FettleAi.createClient({ baseUrl: refusing.url, apiKey: FIXTURE_KEY, model: 'loose-model', sleep: async () => {} });
	const northgate = evalTool.checkCase(byId('northgate-agency'));
	const northgateOutline = TemplateAi.outline(northgate);
	const loose = await looseClient.complete(TemplateAi.request(northgateOutline));
	check('a service that refuses json_schema is asked again more loosely, and answers',
		loose.ok && refusing.requests.length === 2 && refusing.requests[1].body.response_format.type === 'json_object',
		JSON.stringify(refusing.requests.map(record => record.body.response_format)));
	check('every request\'s key travels only in its authorisation header',
		refusing.requests.every(record => !record.raw.includes(FIXTURE_KEY) && record.headers.authorization === `Bearer ${FIXTURE_KEY}`));
	await refusing.close();

	const bad = TemplateAi.verify({ body: 'p2', fields: [{ field: 'svc', value: 'project_title' }, { field: 'f2', value: 'Project title' }] }, outline, riversideResult);
	check('a paragraph holding a field, a field named rather than given its id and a label in place of an id are each discarded',
		bad.placement === null && Object.keys(bad.fields).length === 0 && bad.discarded === 3, JSON.stringify(bad));
	check('a reply that is not an object is refused whole', TemplateAi.verify(['p4'], outline, riversideResult) === null);

	// ---- 4. the baseline without AI -------------------------------------------
	console.log('Name matching without AI');
	const eastbank = evalTool.checkCase(byId('eastbank-housing'));
	const suggested = templateCheck.suggestMapping(eastbank);
	check('the name-matching suggestion still fills what it recognises and places the body at the end',
		suggested.fields.Author === 'tester_name' && suggested.fields.client_service === '' && suggested.placement.mode === 'end', JSON.stringify(suggested));

	// ---- 5. the generate dialog --------------------------------------------
	console.log('The generate dialog');
	const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', virtualConsole: new VirtualConsole() });
	const win = dom.window;
	const riversideBytes = evalTool.buildTemplate(riverside.template);
	const makeView = () => Object.assign(engineWindow(), {
		document: win.document,
		Blob: win.Blob,
		URL: { createObjectURL: () => 'blob:stand-in', revokeObjectURL() {} },
		WorkbenchTemplateAi: TemplateAi,
	});
	function makeStore() {
		const record = { name: 'Riverside template.docx', bytes: riversideBytes, mapping: null, writes: 0 };
		return {
			record,
			get: async () => ({ name: record.name, bytes: record.bytes, mapping: record.mapping }),
			put: async () => true,
			setMapping: mapping => { record.mapping = JSON.parse(JSON.stringify(mapping)); record.writes += 1; return Promise.resolve(true); },
			remove: async () => {},
		};
	}
	const sent = [];
	function host(on, answer, allowed) {
		return {
			copy: COPY,
			icon: ICON,
			available: () => on,
			contextFields: () => allowed || FettleAi.contextFieldsFor(FEATURE, {}),
			complete: async requestBody => { sent.push(requestBody); return answer(); },
		};
	}
	const openDialog = async (templateAi, store) => {
		const overlay = await WorkbenchGenerate.openDialog({ window: makeView(), templateStore: store, templateAi, buildDocument: async () => ({}) });
		const modal = overlay.querySelector('.modal');
		modal.querySelector('details.generate-template-mapping').setAttribute('open', '');
		return modal;
	};

	const offModal = await openDialog(host(false, async () => ({ ok: false })), makeStore());
	check('with the feature off the mapping offers no AI trigger', !!offModal.querySelector('details.generate-template-mapping') && !offModal.querySelector('[data-act="ai-suggest"]'));
	const noHostModal = await openDialog(null, makeStore());
	check('with no AI host the mapping still offers the name-matching choices', !noHostModal.querySelector('[data-act="ai-suggest"]')
		&& noHostModal.querySelectorAll('select[data-role="field"]').length === 5);

	const store = makeStore();
	const modal = await openDialog(host(true, async () => ({ ok: true, data: riverside.recordedReply })), store);
	const trigger = modal.querySelector('[data-act="ai-suggest"]');
	check('with the feature on the mapping disclosure offers a marked AI trigger', !!trigger && aiTriggerProblems(trigger).length === 0
		&& !!trigger.closest('details.generate-template-mapping'), aiTriggerProblems(trigger).join('; '));
	const selectFor = name => modal.querySelector(`select[data-field="${name}"]`);
	const before = {
		placement: modal.querySelector('select[data-role="placement"]').value,
		svc: selectFor('svc').value,
	};
	trigger.focus();
	trigger.click();
	await waitFor(() => !!modal.querySelector('.generate-template-ai'), 'the suggestions');
	const frame = modal.querySelector('.generate-template-ai');
	check('the suggestions arrive in a marked AI frame', aiFrameProblems(frame).length === 0, aiFrameProblems(frame).join('; '));
	check('the frame sits above the choices it governs',
		!!(frame.compareDocumentPosition(modal.querySelector('select[data-role="placement"]')) & win.Node.DOCUMENT_POSITION_FOLLOWING));
	check('focus moves from the trigger to the suggestions', win.document.activeElement === frame);
	check('the frame says some suggestions did not fit', frame.textContent.includes(COPY.leftOut(2)), frame.textContent);
	const placementSelect = modal.querySelector('select[data-role="placement"]');
	check('the choices are filled with the suggestions',
		placementSelect.value === '4' && selectFor('subject_line').value === 'report_title' && selectFor('svc').value === 'project_title'
		&& selectFor('issued').value === 'publication_date' && selectFor('assessor').value === 'tester_name' && selectFor('Classification').value === '',
		`${before.placement} -> ${placementSelect.value}`);
	const markerOf = select => modal.querySelector(`label[for="${select.id}"] .ai-suggestion-marker`);
	check('each filled choice is marked, naming the choice it replaced',
		markerOf(placementSelect).textContent === COPY.markerWas(GENERATE_COPY.placementEnd)
		&& markerOf(selectFor('svc')).textContent === COPY.markerWas(GENERATE_COPY.fieldBlank));
	check('a suggestion to leave an already blank field blank carries no AI marker',
		selectFor('Classification').value === '' && !markerOf(selectFor('Classification')), `${selectFor('Classification').value} / ${markerOf(selectFor('Classification'))?.textContent}`);
	const generateButton = modal.querySelector('[data-act="generate"]');
	check('nothing is stored and Generate waits while the suggestions await a decision',
		store.record.writes === 0 && generateButton.disabled && modal.querySelector('.generate-report-status').textContent === COPY.pending);
	check('the request was built from the outline of the template in use',
		sent.length === 1 && sent[0].feature === FEATURE && sent[0].context.templateFields.length === 5);

	selectFor('svc').value = 'organisation';
	selectFor('svc').dispatchEvent(new win.Event('change', { bubbles: true }));
	check('a choice changed by hand loses its marker', !markerOf(selectFor('svc')) && store.record.writes === 0);
	modal.querySelector('[data-act="ai-keep"]').click();
	check('Keep these choices stores the mapping, with the hand-made change',
		store.record.writes === 1 && store.record.mapping.fields.svc === 'organisation' && store.record.mapping.fields.subject_line === 'report_title'
		&& store.record.mapping.placement.mode === 'replace' && store.record.mapping.placement.text === '[Report content starts here]',
		JSON.stringify(store.record.mapping));
	const keptLine = modal.querySelector('details.generate-template-mapping .ai-proposal-status');
	check('then the markers go, Generate is offered and takes focus, and a status line where the suggestions were says so',
		!modal.querySelector('.ai-suggestion-marker') && !modal.querySelector('[data-act="generate"]').disabled
		&& win.document.activeElement === modal.querySelector('[data-act="generate"]')
		&& !!keptLine && keptLine.textContent === COPY.kept && keptLine.getAttribute('role') === 'status'
		&& !!(keptLine.compareDocumentPosition(modal.querySelector('select[data-role="placement"]')) & win.Node.DOCUMENT_POSITION_FOLLOWING)
		&& modal.querySelector('.generate-report-status').textContent === ''
		&& modal.querySelector('[data-act="close"]').textContent === GENERATE_COPY.cancelLabel);

	const discardStore = makeStore();
	const discardModal = await openDialog(host(true, async () => ({ ok: true, data: riverside.recordedReply })), discardStore);
	discardModal.querySelector('[data-act="ai-suggest"]').click();
	await waitFor(() => !!discardModal.querySelector('.generate-template-ai'), 'the second suggestions');
	discardModal.querySelector('[data-act="ai-discard"]').click();
	check('Discard suggestions leaves the mapping and the store as they were',
		discardStore.record.writes === 0 && discardModal.querySelector('select[data-field="svc"]').value === before.svc
		&& discardModal.querySelector('select[data-role="placement"]').value === before.placement
		&& !discardModal.querySelector('.ai-suggestion-marker'));
	check('and focus returns to the trigger, with the status line saying nothing changed',
		win.document.activeElement === discardModal.querySelector('[data-act="ai-suggest"]')
		&& discardModal.querySelector('.generate-report-status').textContent === COPY.discarded);

	const failing = 'The AI service is busy – wait a moment, then try again.';
	const errorModal = await openDialog(host(true, async () => ({ ok: false, message: failing })), makeStore());
	errorModal.querySelector('[data-act="ai-suggest"]').click();
	await waitFor(() => !!errorModal.querySelector('.ai-proposal-error'), 'the failure');
	check('a failed request says why and offers the trigger again, with nothing filled in',
		errorModal.querySelector('.ai-proposal-error').textContent === failing && !!errorModal.querySelector('[data-act="ai-suggest"]')
		&& !errorModal.querySelector('.ai-suggestion-marker') && !errorModal.querySelector('[data-act="generate"]').disabled);

	const emptyModal = await openDialog(host(true, async () => ({ ok: true, data: { body: 'p99', fields: [{ field: 'f99', value: 'standard' }] } })), makeStore());
	emptyModal.querySelector('[data-act="ai-suggest"]').click();
	await waitFor(() => !!emptyModal.querySelector('.ai-proposal-status'), 'the empty outcome');
	check('a reply with nothing that fits says so and fills nothing in',
		emptyModal.querySelector('.ai-proposal-status').textContent === COPY.nothing && !emptyModal.querySelector('.generate-template-ai'));

	sent.length = 0;
	const narrowModal = await openDialog(host(true, async () => ({ ok: true, data: riverside.recordedReply }),
		FettleAi.contextFieldsFor(FEATURE, { contextOptions: { [FEATURE]: { templateExcerpts: false } } })), makeStore());
	narrowModal.querySelector('[data-act="ai-suggest"]').click();
	await waitFor(() => sent.length === 1, 'the narrowed request');
	check('the dialog sends only the fields the auditor\'s settings allow', !('templateExcerpts' in sent[0].context));
	win.close();

	// ---- 6. the live evaluation --------------------------------------------
	console.log('The live evaluation');
	const lines = [];
	const skipped = await evalTool.main([], { env: {}, log: line => lines.push(line) });
	check('without FETTLE_AI_KEY it is skipped, sending nothing', skipped === 0 && /FETTLE_AI_KEY is not set/.test(lines.join('\n')));
	let refusedCode = 0;
	try { await evalTool.main(['--api-key', 'x'], { env: {} }); } catch (error) { refusedCode = error.exitCode; }
	check('a key on the command line is refused as a usage error', refusedCode === 2);

	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-template-eval-'));
	const live = await startMockAi({ completions: cases.map(replyEntry) });
	const evalLines = [];
	const code = await evalTool.main(['--base-url', live.url, '--model', 'example-model', '--out', 'local/eval/template-mapping.json'],
		{ env: { FETTLE_AI_KEY: FIXTURE_KEY }, root: workspace, log: line => evalLines.push(line), sleep: async () => {} });
	await live.close();
	const report = JSON.parse(fs.readFileSync(path.join(workspace, 'local', 'eval', 'template-mapping.json'), 'utf8'));
	const expectedFields = cases.reduce((sum, item) => sum + item.recordedOutcome.fieldsCorrect, 0);
	check('with a key it scores every case as recorded', code === 0 && report.summary.answered === cases.length
		&& report.summary.fieldsCorrect === expectedFields && report.summary.bodyCorrect === cases.filter(item => item.recordedOutcome.bodyCorrect).length,
		JSON.stringify(report.summary));
	check('the key is never printed or written', !evalLines.join('\n').includes(FIXTURE_KEY) && !JSON.stringify(report).includes(FIXTURE_KEY));
	check('the report holds ids and numbers, not template text', !JSON.stringify(report).includes('Report content starts here'));
	const resolvedWorkspace = fs.realpathSync(workspace);
	if (resolvedWorkspace.startsWith(fs.realpathSync(os.tmpdir())) && path.basename(resolvedWorkspace).startsWith('fettle-template-eval-')) {
		fs.rmSync(resolvedWorkspace, { recursive: true, force: true });
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll template mapping AI checks passed');
	process.exit(failures ? 1 : 0);
})();
