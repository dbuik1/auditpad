/* Focused smoke for the Scanner's list of models and its settings import.

   Four things are pinned, each against the shared modules the panel and the
   worker both load:
     - the service's own listing reaches the panel's model lists with each
       model's context size and image flag, a filter narrows it, and Check
       this model asks the chosen model for one token;
     - an AI settings file brings in an address, a model and a labelled list
       of models, never a feature switch and never a credential, wherever in
       the file one sits;
     - the list a feature's own model is checked against when a request is
       sent is the one that belongs to the service the request goes to: a
       choice the list has dropped goes to the text model, and a name the
       auditor typed by hand does not;
     - an answered request leaves behind, once and in memory only, what was
       sent and received, for the panel to keep with a rating.

   Requests go to tests/js/helpers/openai-mock.js, so the model each one was
   sent to is read from what the service received.

   Run: node extension/tests/smoke_ai_model_list.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));
const { functionBody } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

const FEATURE = ScannerAiScanner.FEATURES.RECOMMENDATION_DRAFT;
const KEY = 'sk-not-a-real-key-0000';

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const FINDING = {
	ruleId: 'scanner-uncurated-example',
	helpText: 'Interactive controls must expose their current state to assistive technology',
	snippets: ['<div class="switch" onclick="toggle()">Email alerts</div>'],
};
const GOOD = {
	recommendation: 'Give each toggle a button role and expose its pressed state to assistive technology.',
	verb: 'Give',
	uncertain: false,
	evidence_quote: 'Email alerts',
};
const answer = value => ({ status: 200, json: { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] } });

(async function main() {
	console.log('Scanner AI model list and settings import');

	// ---- 1. What a settings file may bring in -------------------------------
	{
		const imported = ScannerAiScanner.importableAiConfig({
			format: 'fettle-ai-config',
			baseUrl: ' https://models.example.test/v1 ',
			model: 'example/large-model',
			visionModel: 'example/vision-model',
			apiKey: KEY,
			models: [
				{ id: 'example/large-model', label: 'Large', note: 'slower, for drafting', vision: true, token: KEY },
				'example/small-model',
				{ id: `Bearer ${KEY}` },
				{ id: 'example/large-model', label: 'Repeated' },
			],
			features: { 'recommendation-draft': true, 'scanner-prose-draft': false, 'summary-draft': true, 'tab-stop-flag-review': 'yes', 'not-a-feature': true },
			contextOptions: { 'recommendation-draft': { elementSnippets: false } },
		});
		check('a settings file with an address, a model and a list is importable', imported.ok === true);
		check('the address and the model are taken as written', imported.baseUrl === 'https://models.example.test/v1' && imported.model === 'example/large-model');
		check('the list keeps each model\'s id, label, note and image marking, once each, and nothing else',
			JSON.stringify(imported.models) === JSON.stringify([
				{ id: 'example/large-model', label: 'Large', note: 'slower, for drafting', vision: true },
				{ id: 'example/small-model', label: '', note: '', vision: false },
			]), JSON.stringify(imported.models));
		check('a settings file never turns a feature on: its feature switches are left out',
			!('features' in imported), JSON.stringify(imported.features));
		check('the file is reported as having held a key', imported.keyInFile === true);
		check('no credential survives the import, wherever it sat', !JSON.stringify(imported).includes(KEY));
		check('nothing but the declared fields comes back',
			JSON.stringify(Object.keys(imported).sort()) === JSON.stringify(['baseUrl', 'keyInFile', 'model', 'models', 'ok']));

		['api_key', 'key', 'Authorization', 'token', 'accessToken', 'secret', 'password'].forEach(name => {
			check(`a field named ${name} is recognised as a credential`, ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1', [name]: KEY }).keyInFile === true);
		});
		check('a credential nested inside a list entry is recognised too',
			ScannerAiScanner.importableAiConfig({ models: [{ id: 'example/large-model', apiKey: KEY }] }).keyInFile === true);
		check('a file with no credential says so', ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1' }).keyInFile === false);
		check('an empty credential field is not a credential', ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1', apiKey: '' }).keyInFile === false);

		// A user name and password in front of the host, added here so no address in
		// this file reads as one.
		const withUserInfo = address => address.replace('://', `://${['user', KEY].join(':')}@`);
		const refusedAddresses = [withUserInfo('https://models.example.test/v1'), `https://models.example.test/v1?key=${KEY}`, 'ftp://models.example.test/v1', 'models.example.test/v1', 42];
		check('an address carrying a credential, or not a web address, is refused whole',
			refusedAddresses.every(value => ScannerAiScanner.importableAiConfig({ baseUrl: value, model: 'example/large-model' }).baseUrl === ''));
		check('a model name shaped like a key is refused', ScannerAiScanner.importableAiConfig({ model: KEY }).model === '');
		check('a document with nothing importable is refused',
			ScannerAiScanner.importableAiConfig({ features: { 'recommendation-draft': true } }).ok === false
			&& ScannerAiScanner.importableAiConfig([]).ok === false
			&& ScannerAiScanner.importableAiConfig(null).ok === false
			&& ScannerAiScanner.importableAiConfig('https://models.example.test/v1').ok === false);
		check('the writing mode a settings file names comes with it',
			ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1', writingMode: 'proofread' }).writingMode === 'proofread'
			&& ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1', writingMode: 'house-style' }).writingMode === 'house-style');
		check('a writing mode this version does not know is left out, and the file is still read',
			!('writingMode' in ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1', writingMode: 'rewrite-everything' }))
			&& ScannerAiScanner.importableAiConfig({ baseUrl: 'https://models.example.test/v1', writingMode: 'rewrite-everything' }).ok === true);
		check('a writing mode alone is not a settings file',
			ScannerAiScanner.importableAiConfig({ writingMode: 'proofread' }).ok === false);
	}

	// ---- 2. The list a request is checked against ---------------------------
	const SERVICE = 'https://models.example.test/v1';
	const ids = list => list.map(item => item.id).join(',');
	{
		const imported = { models: [{ id: 'example/large-model', label: 'Large' }, { id: 'example/small-model' }], modelsService: `${SERVICE}/` };
		const discovered = { service: SERVICE, models: ['example/large-model', 'example/tiny-model'] };
		check('a list an imported file named for the service is the one on offer',
			ids(ScannerAiScanner.offeredModelsFor(imported, discovered, SERVICE)) === 'example/large-model,example/small-model');
		check('with none imported, it is the list the service last gave',
			ids(ScannerAiScanner.offeredModelsFor({}, discovered, `${SERVICE}/`)) === 'example/large-model,example/tiny-model');
		check('a list kept for another address says nothing about this one',
			ScannerAiScanner.offeredModelsFor(imported, discovered, 'https://elsewhere.example.test/v1').length === 0);
		check('with no list at all, nothing is on offer', ScannerAiScanner.offeredModelsFor({}, null, SERVICE).length === 0);
		const typed = { featureModels: { [FEATURE]: 'example/own-model', 'scanner-prose-draft': 'example/withdrawn-model' }, typedFeatureModels: [FEATURE] };
		check('a name the auditor typed by hand is added to the list on offer, and a dropped choice is not',
			ids(ScannerAiScanner.offeredModelsFor(typed, discovered, SERVICE)) === 'example/large-model,example/tiny-model,example/own-model');
		check('a typed name is not added where no list is known',
			ScannerAiScanner.offeredModelsFor(typed, null, SERVICE).length === 0);
		const marked = FettleAi.offeredWithTyped([{ id: 'example/vision-model', vision: true }, { id: 'example/text-model' }], typed.featureModels, typed.typedFeatureModels);
		check('a typed name counts as usable for images where the list marks any model for them',
			marked.find(item => item.id === 'example/own-model').vision === true);
		check('only a registered feature with a stored choice counts as typed',
			JSON.stringify(FettleAi.normaliseTypedFeatureModels([FEATURE, FEATURE, 'not-a-feature', 'scanner-prose-draft'], { [FEATURE]: 'example/own-model' })) === JSON.stringify([FEATURE]));
	}

	// ---- 3. The model a request is sent to ----------------------------------
	// Built as the worker builds its client: the stored settings resolved, and
	// the list on offer for the configured address handed to the client.
	async function sentModel(preferences, discovered) {
		const mock = await startMockAi({ completions: answer(GOOD) });
		const stored = Object.assign({ enabled: true, baseUrl: mock.url, model: 'example/main-model', features: { [FEATURE]: true } }, preferences);
		const config = FettleAi.resolveConfig({ preferences: stored, sessionConfig: { apiKey: KEY, keyOrigin: new URL(mock.url).origin, source: 'settings' } });
		const client = FettleAi.createClient({
			baseUrl: config.baseUrl,
			apiKey: config.apiKey,
			model: config.model,
			models: ScannerAiScanner.offeredModelsFor(stored, discovered ? Object.assign({ service: mock.url }, discovered) : null, config.baseUrl),
			featureModels: config.featureModels,
			contextOptions: config.contextOptions,
			fetchImpl: (url, init) => fetch(url, init),
			maxRetries: 0,
		});
		const result = await ScannerAiScanner.draftRecommendation({ client, config, curatedRecommendation: '', finding: FINDING });
		const request = mock.requests.find(entry => /\/chat\/completions$/.test(entry.path));
		await mock.close();
		return { model: request && request.body ? request.body.model : '', result };
	}
	{
		const listed = { models: ['example/main-model', 'example/small-model'] };
		const chosen = await sentModel({ featureModels: { [FEATURE]: 'example/small-model' } }, listed);
		check('a feature\'s own model the list holds is the model the request is sent to', chosen.model === 'example/small-model', chosen.model);
		check('and the request is answered', chosen.result.ok === true && !!chosen.result.draft);
		const stale = await sentModel({ featureModels: { [FEATURE]: 'example/withdrawn-model' } }, listed);
		check('a choice the list no longer holds is sent to the text model', stale.model === 'example/main-model', stale.model);
		const typed = await sentModel({ featureModels: { [FEATURE]: 'example/own-model' }, typedFeatureModels: [FEATURE] }, listed);
		check('a name the auditor typed by hand is sent as typed', typed.model === 'example/own-model', typed.model);
		const unlisted = await sentModel({ featureModels: { [FEATURE]: 'example/withdrawn-model' } }, null);
		check('with no list known, a stored choice is sent as it stands', unlisted.model === 'example/withdrawn-model', unlisted.model);
		const elsewhere = await sentModel({ featureModels: { [FEATURE]: 'example/withdrawn-model' } }, { service: 'https://elsewhere.example.test/v1', models: ['example/main-model'] });
		check('a list kept for another service does not decide it', elsewhere.model === 'example/withdrawn-model', elsewhere.model);
	}

	// ---- 4. What an answered request leaves for a rating --------------------
	{
		check('before any request there is nothing to take', ScannerAiScanner.takeLastCall('heading-outline-quality') === null);
		ScannerAiScanner.takeLastCall(FEATURE);
		const mock = await startMockAi({ completions: [answer(GOOD), { status: 401, json: { error: 'no' } }] });
		const config = FettleAi.resolveConfig({ preferences: { enabled: true, baseUrl: mock.url, model: 'example/main-model', features: { [FEATURE]: true } }, sessionConfig: { apiKey: KEY, keyOrigin: new URL(mock.url).origin, source: 'settings' } });
		const client = FettleAi.createClient({ baseUrl: mock.url, apiKey: KEY, model: config.model, contextOptions: config.contextOptions, fetchImpl: (url, init) => fetch(url, init), maxRetries: 0 });
		await ScannerAiScanner.draftRecommendation({ client, config, curatedRecommendation: '', finding: FINDING });
		const call = ScannerAiScanner.takeLastCall(FEATURE);
		check('an answered request leaves what was sent and what came back',
			!!call && call.feature === FEATURE && JSON.stringify(call.output) === JSON.stringify(GOOD)
			&& call.provenance && call.provenance.model === 'example/main-model'
			&& Object.keys(call.context).every(name => FettleAi.featureById(FEATURE).sends.includes(name)),
			JSON.stringify(call));
		check('it is handed over once and not kept', ScannerAiScanner.takeLastCall(FEATURE) === null);
		const record = FettleAi.feedbackRecord({ id: 'fb-smoke-1', product: 'scanner', feature: FEATURE, promptVersion: call.provenance.promptVersion, model: call.provenance.model, input: call.context, output: call.output, verdict: 'useful' });
		check('and it makes a feedback record in the shared shape',
			record.schema === FettleAi.FEEDBACK_SCHEMA && record.verdict === 'useful' && JSON.stringify(record.input) === JSON.stringify(call.context));
		check('a credential is not part of it', !JSON.stringify(call).includes(KEY));
		await ScannerAiScanner.draftRecommendation({ client, config, curatedRecommendation: '', finding: FINDING });
		check('a request the service refused leaves nothing', ScannerAiScanner.takeLastCall(FEATURE) === null);
		await mock.close();
	}

	// ---- 4a. What the service's own listing gives the Scanner's list -------
	// The panel fills its model lists from the shared client: the listing's
	// context sizes and image flags, the rows a filter leaves, the address a
	// key may be sent to, and the one-token check of a chosen model.
	{
		const mock = await startMockAi({
			models: { status: 200, json: { data: [
				{ id: 'example/wide-model', context_length: 128000, architecture: { input_modalities: ['text', 'image'] } },
				{ id: 'example/small-model', context_window: 8192 },
				{ id: 'example/bare-model' },
			] } },
			completions: [{ json: { choices: [{ message: { content: 'OK' }, finish_reason: 'length' }] } }],
		});
		const client = FettleAi.createClient({ baseUrl: mock.url, apiKey: KEY, model: 'example/small-model', sleep: () => Promise.resolve() });
		const listed = await client.listModels();
		check('the listing reaches the panel as models with their context size and image flag',
			listed.available === true && listed.details.length === 3
			&& listed.details[0].context === 128000 && listed.details[0].vision === true
			&& listed.details[1].context === 8192 && listed.details[1].vision === false
			&& !('context' in listed.details[2]), JSON.stringify(listed.details));
		check('a feature that sends images is offered the models the listing says take them',
			JSON.stringify(FettleAi.modelsFor(listed.details, true).map(item => item.id)) === JSON.stringify(['example/wide-model']));
		check('the ids the worker reads are the same list',
			JSON.stringify(ScannerAiScanner.offeredModelsFor({ model: 'example/small-model' }, { service: mock.url, models: listed.details.map(item => item.id) }, mock.url).map(item => item.id))
			=== JSON.stringify(['example/wide-model', 'example/small-model', 'example/bare-model']));
		const view = FettleAi.modelPickerRows(listed.details, { query: 'WIDE', chosen: 'example/small-model' });
		check('typing in the filter leaves the models that match, and offers the text as a name of its own',
			view.total === 3 && view.shown === 1 && JSON.stringify(view.rows.map(row => `${row.kind}:${row.id}`)) === JSON.stringify(['model:example/wide-model', 'typed:WIDE']),
			JSON.stringify(view.rows));
		const before = mock.requests.length;
		const checked = await client.checkModel();
		const sent = mock.requests.slice(before);
		check('Check this model is one completion of a single token to the chosen model, with no listing',
			checked.available === true && sent.length === 1 && /\/chat\/completions$/.test(sent[0].path)
			&& sent[0].body.model === 'example/small-model' && sent[0].body.max_tokens === 1, JSON.stringify(sent.map(entry => entry.path)));
		await mock.close();
		check('the panel\'s key goes to an https address or to this machine, and to no other http address',
			FettleAi.modelListAddress('https://ai.example.test/v1') === 'ok' && FettleAi.modelListAddress('http://localhost:11434/v1') === 'ok'
			&& FettleAi.modelListAddress('http://ai.example.test/v1') === 'insecure' && FettleAi.modelListAddress('https://') === 'incomplete');
	}

	// ---- 5. The worker's side of both ---------------------------------------
	// The worker runs only inside the extension, so its part is read from its
	// source: that the client is built with the list on offer for the stored
	// address, and that what a run leaves behind is attached to the answer
	// only while feedback is switched on, and stored nowhere by the worker.
	{
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const clientFor = functionBody(worker, 'aiClientFor');
		const run = functionBody(worker, 'aiRun');
		check('the worker reads the list the panel stored and hands the list on offer to its client',
			/chrome\.storage\.local\.get\('aiModels'\)/.test(clientFor)
			&& /models:\s*ScannerAiScanner\.offeredModelsFor\(preferences,/.test(clientFor));
		check('the worker attaches what a run sent and received only to an answered run, and not while feedback is off',
			/ScannerAiScanner\.takeLastCall\(feature\)/.test(run) && /response\.ok !== true/.test(run) && /feedbackCapture === false/.test(run));
		check('the worker never writes feedback anywhere', !/aiFeedback/.test(worker));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll Scanner AI model list checks passed');
	process.exit(failures ? 1 : 0);
}());
