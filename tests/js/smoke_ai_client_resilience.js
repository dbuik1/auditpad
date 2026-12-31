// Focused smoke for how the shared AI client copes with the ways real
// OpenAI-compatible services differ, and how it reports a failure.
//
// Driven against the local mock, so nothing reaches a network:
//   - the reply shape travels in the system message, written from the same
//     schema the reply is validated against, after the shared preamble;
//   - a refused request steps down from json_schema to json_object to no
//     envelope at all, whatever words the refusal uses, and a request every
//     rung refuses is reported with the service's own message;
//   - the rung that answered is remembered for that service and model, so
//     the next request starts there instead of repeating the refusal;
//   - JSON wrapped in prose or a code fence, content sent as a list of
//     parts, and a reasoning block ahead of the answer are all read;
//   - a reply cut off at its length limit is named as cut off, not as a
//     reply of the wrong shape;
//   - the service's own error message is carried, one line long, with the
//     key and anything key-shaped removed;
//   - Test connection follows a passing model list with one single-token
//     completion, and a completion that fails with no status from a service
//     that has answered is reported as a withheld reply, not sent again;
//   - the models a configuration offers are validated, a feature's own
//     choice of model is resolved in one place, and the request, the
//     remembered reply format and the stamp all name the model asked;
//   - a completion's time limit follows the length it may write, and a
//     limit set on the request wins.
//
// The fixture credential is an obvious non-secret.
//
// Run: node tests/js/smoke_ai_client_resilience.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const path = require('path');
const { startMockAi } = require('./helpers/openai-mock');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));

const KEY = 'sk-not-a-real-key-0000';
const MODEL = 'test-model';
const SCHEMA = Object.freeze({
	type: 'object',
	additionalProperties: false,
	required: ['verdict', 'notes', 'count'],
	properties: {
		verdict: { type: 'string', enum: ['yes', 'no', 'uncertain'] },
		notes: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', maxLength: 80 } },
		count: { type: 'integer' },
	},
});
const GOOD = '{"verdict":"yes","notes":["A note."],"count":2}';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

function client(mock, extra = {}) {
	return FettleAi.createClient(Object.assign({
		baseUrl: mock.url,
		apiKey: KEY,
		model: MODEL,
		fetchImpl: (url, init) => fetch(url, init),
		now: () => new Date('2026-09-29T09:00:00.000Z'),
		sleep: () => Promise.resolve(),
		random: () => 0.5,
	}, extra));
}

function reply(content, finishReason = 'stop') {
	return { status: 200, json: { choices: [{ message: { content }, finish_reason: finishReason }], usage: { prompt_tokens: 10, completion_tokens: 5 } } };
}

async function ask(completions, request = {}, extra = {}) {
	const mock = await startMockAi({ completions });
	const result = await client(mock, extra).complete(Object.assign({
		feature: 'summary-draft',
		system: FettleAi.systemPrompt('Judge the thing.'),
		user: 'data',
		schema: SCHEMA,
	}, request));
	const requests = mock.requests.slice();
	await mock.close();
	return { result, requests };
}

(async () => {
	console.log('Shared AI client – resilience and failure reporting');

	// ---- 1. The prompt carries the preamble and the reply shape ----------

	{
		const { result, requests } = await ask([reply(GOOD)]);
		const system = requests[0].body.messages[0];
		check('the system message opens with the shared preamble, then the task',
			system.role === 'system' && system.content.startsWith(FettleAi.PROMPT_PREAMBLE) && system.content.includes('Judge the thing.'));
		check('the reply shape names every key, every allowed value and the list bounds',
			['"verdict"', '"notes"', '"count"', '"yes" | "no" | "uncertain"', '(1 to 3 items)', 'at most 80 characters', 'integer']
				.every(fragment => system.content.includes(fragment)), system.content.slice(-260));
		check('the reply shape is the last thing in the system message',
			system.content.endsWith(FettleAi.describeSchema(SCHEMA)));
		check('the data travels in the user message alone', requests[0].body.messages[1].content === 'data');
		check('a conforming reply is accepted', result.ok === true && result.data.count === 2);
	}
	check('the preamble states the house style and the refusals once',
		/British English/.test(FettleAi.PROMPT_PREAMBLE) && /spaced en dash/.test(FettleAi.PROMPT_PREAMBLE)
		&& /accessibility in full/.test(FettleAi.PROMPT_PREAMBLE) && /Do not:/.test(FettleAi.PROMPT_PREAMBLE)
		&& !/—/.test(FettleAi.PROMPT_PREAMBLE));
	check('a free-text request carries no reply shape',
		!FettleAi.systemPrompt('Write freely.').includes('Reply with one JSON object'));

	// ---- 2. The response-format ladder -----------------------------------

	{
		const { result, requests } = await ask([
			{ status: 400, json: { error: { message: 'Bad Request' } } },
			reply(GOOD),
		]);
		check('a refusal in words that never name the schema still steps down to json_object',
			result.ok === true && requests.length === 2
			&& requests[0].body.response_format.type === 'json_schema'
			&& requests[1].body.response_format.type === 'json_object'
			&& result.responseFormat === 'json_object' && result.jsonObjectFallback === true,
			JSON.stringify(requests.map(entry => entry.body.response_format)));
	}
	{
		const { result, requests } = await ask([
			{ status: 422, json: { detail: [{ msg: 'guided decoding backend does not support this schema' }] } },
			{ status: 400, json: { error: { message: 'response_format json_object is not supported' } } },
			reply(GOOD),
		]);
		check('a host refusing both envelopes is asked once more with none, and the shape still travels in the prompt',
			result.ok === true && requests.length === 3 && requests[2].body.response_format === undefined
			&& requests[2].body.messages[0].content.includes('"verdict"') && result.responseFormat === 'none',
			JSON.stringify(requests.map(entry => entry.body.response_format || null)));
	}
	{
		const { result, requests } = await ask([{ status: 400, json: { error: { message: 'max_tokens is too large for this model' } } }]);
		check('a request every rung refuses is reported as refused after three tries, never as a bad answer',
			result.ok === false && result.code === 'request-refused' && requests.length === 3, JSON.stringify(result));
		check('the refusal carries the service\'s own message', result.providerMessage === 'max_tokens is too large for this model', result.providerMessage);
	}
	{
		const { result, requests } = await ask([{ status: 400, json: { error: { message: 'Unknown model' } } }], { schema: undefined });
		check('a free-text request refused once is reported at once', result.code === 'request-refused' && requests.length === 1);
	}

	// ---- 2a. The rung that answered is where the next request starts -----
	//
	// A host that refuses json_schema should cost one refused request per
	// session, not one per call. An injected fetch refuses json_schema on one
	// service and answers everything else, so nothing reaches a network.
	{
		const base = 'https://ladder-memory.example.test/v1';
		const bodies = [];
		const fetchImpl = (url, init) => {
			const body = JSON.parse(init.body);
			bodies.push(body);
			const refused = String(url).startsWith(base) && body.response_format && body.response_format.type === 'json_schema';
			const payload = refused
				? { error: { message: 'response_format json_schema is not supported' } }
				: { choices: [{ message: { content: GOOD }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 4 } };
			return Promise.resolve({
				ok: !refused,
				status: refused ? 400 : 200,
				headers: { get: () => null },
				body: null,
				text: () => Promise.resolve(JSON.stringify(payload)),
			});
		};
		const make = (baseUrl = base, model = MODEL) => FettleAi.createClient({
			baseUrl, apiKey: KEY, model, fetchImpl,
			now: () => new Date('2026-09-29T09:00:00.000Z'), sleep: () => Promise.resolve(), random: () => 0.5,
		});
		const request = { feature: 'summary-draft', system: FettleAi.systemPrompt('Judge the thing.'), user: 'data', schema: SCHEMA };

		const first = await make().complete(request);
		check('the first request to a host that refuses json_schema steps down once',
			first.ok === true && bodies.length === 2 && bodies[0].response_format.type === 'json_schema'
			&& bodies[1].response_format.type === 'json_object', JSON.stringify(bodies.map(body => body.response_format)));

		bodies.length = 0;
		// A fresh client, as the Workbench builds whenever its settings are read.
		const second = await make().complete(request);
		check('the next request to the same service and model starts on the rung that answered',
			second.ok === true && bodies.length === 1 && bodies[0].response_format.type === 'json_object'
			&& second.responseFormat === 'json_object', JSON.stringify(bodies.map(body => body.response_format)));
		check('the shape still travels in the prompt on the remembered rung',
			bodies[0].messages[0].content.includes('"verdict"'));

		bodies.length = 0;
		await make(base, 'another-model').complete(request);
		check('another model on the same service starts at the strictest rung',
			bodies[0].response_format.type === 'json_schema', JSON.stringify(bodies.map(body => body.response_format)));

		bodies.length = 0;
		await make('https://ladder-other.example.test/v1').complete(request);
		check('another service starts at the strictest rung',
			bodies.length === 1 && bodies[0].response_format.type === 'json_schema', JSON.stringify(bodies.map(body => body.response_format)));

		bodies.length = 0;
		await make().complete({ feature: 'summary-draft', user: 'data' });
		check('a free-text request to the remembered service still sends no envelope',
			bodies.length === 1 && bodies[0].response_format === undefined);
	}
	{
		const { result, requests } = await ask([{ status: 402, json: { error: { message: 'Insufficient credits' } } }]);
		check('an account out of credit is a refused request, not retried, with the service\'s words',
			result.code === 'request-refused' && requests.length === 1 && result.providerMessage === 'Insufficient credits');
	}

	// ---- 3. Reading the answer out of what came back ---------------------

	{
		const { result } = await ask([reply(`Here is the JSON you asked for:\n${GOOD}\nI hope this helps.`)]);
		check('JSON wrapped in prose is read', result.ok === true && result.data.verdict === 'yes', JSON.stringify(result));
	}
	{
		const { result } = await ask([reply(`Sure.\n\`\`\`json\n${GOOD}\n\`\`\``)]);
		check('JSON inside a code fence after a sentence is read', result.ok === true && result.data.count === 2);
	}
	{
		const { result } = await ask([{ status: 200, json: { choices: [{ message: { content: [{ type: 'text', text: GOOD }] }, finish_reason: 'stop' }] } }]);
		check('content sent as a list of parts is read', result.ok === true && result.data.count === 2, JSON.stringify(result));
	}
	{
		const { result } = await ask([reply(`<think>The notes say {yes}. Count them.</think>\n${GOOD}`)]);
		check('a reasoning block ahead of the answer is set aside', result.ok === true && result.text === GOOD, JSON.stringify(result));
	}
	{
		const { result } = await ask([reply('not json at all')]);
		check('a reply with no JSON in it is still refused whole', result.ok === false && result.code === 'schema-refused' && result.data === undefined);
	}

	// ---- 4. A reply cut off at its limit ---------------------------------

	{
		const { result } = await ask([reply('{"verdict":"yes","notes":["A note th', 'length')]);
		check('JSON cut off at the length limit is reported as cut short', result.ok === false && result.code === 'truncated', JSON.stringify(result));
	}
	{
		const { result } = await ask([{ status: 200, json: { choices: [{ message: { content: null, reasoning: 'Thinking at length…' }, finish_reason: 'length' }] } }]);
		check('a reply that spent its whole limit reasoning is reported as cut short', result.ok === false && result.code === 'truncated', JSON.stringify(result));
	}
	{
		const { result } = await ask([reply('<think>Still weighing the notes and', 'length')]);
		check('an unclosed reasoning block at the limit is reported as cut short', result.ok === false && result.code === 'truncated', JSON.stringify(result));
	}
	check('every code the client can raise is registered', ['request-refused', 'truncated'].every(code => FettleAi.ERROR_CODES.includes(code)));

	// ---- 5. The service's own error message ------------------------------

	check('the message is read from { error: { message } }', FettleAi.providerMessageFrom('{"error":{"message":"Model not found"}}') === 'Model not found');
	check('the message is read from { error: "..." }', FettleAi.providerMessageFrom('{"error":"Rate limit"}') === 'Rate limit');
	check('the message is read from { detail: "..." }', FettleAi.providerMessageFrom('{"detail":"Not authenticated"}') === 'Not authenticated');
	check('the message is read from a validation list', FettleAi.providerMessageFrom('{"detail":[{"msg":"field required"},{"msg":"bad type"}]}') === 'field required; bad type');
	check('an HTML error page yields no message', FettleAi.providerMessageFrom('<html><body>502 Bad Gateway</body></html>') === '');
	check('plain text is the message', FettleAi.providerMessageFrom('upstream timed out') === 'upstream timed out');

	const leaked = FettleAi.safeProviderMessage(`Incorrect key ${KEY}; also Bearer abc.def and sk-live-1234567890 and ${'x'.repeat(40)}`, KEY);
	check('the configured key never survives into the message', !leaked.includes(KEY), leaked);
	check('anything key-shaped is removed', !/sk-live|abc\.def|xxxxxxxxxx/.test(leaked), leaked);
	const long = FettleAi.safeProviderMessage(`word ${'a b '.repeat(200)}`, KEY);
	check('the message is cut to one readable line', long.length <= 200 && !/\n/.test(long) && long.endsWith('…'), String(long.length));

	{
		const { result } = await ask([{ status: 401, json: { error: { message: `Invalid key ${KEY}` } } }]);
		check('a refused key is reported with the service\'s words and without the key',
			result.code === 'unauthorised' && result.providerMessage.startsWith('Invalid key') && !result.providerMessage.includes(KEY), result.providerMessage);
	}
	{
		const { result } = await ask([{ status: 200, json: { error: { message: 'Provider returned error', code: 502 } } }]);
		check('an upstream failure reported inside a 200 is a server failure with the service\'s words',
			result.ok === false && result.code === 'server' && result.providerMessage === 'Provider returned error', JSON.stringify(result));
	}
	{
		const mock = await startMockAi({ completions: [{ sse: [{ error: { message: 'Upstream overloaded' } }, '[DONE]'] }] });
		const result = await client(mock).complete({ feature: 'summary-draft', user: 'x', onDelta: () => {} });
		await mock.close();
		check('a stream that fails part-way is a server failure with the service\'s words',
			result.ok === false && result.code === 'server' && result.providerMessage === 'Upstream overloaded', JSON.stringify(result));
	}
	{
		const mock = await startMockAi({ models: { status: 403, json: { error: { message: 'Key not allowed from this network' } } } });
		const listed = await client(mock).listModels();
		await mock.close();
		check('Test connection carries the service\'s words on a failure',
			listed.available === false && listed.error.code === 'forbidden' && listed.error.providerMessage === 'Key not allowed from this network');
	}

	// ---- 5a. Test connection sends one real completion ---------------------
	//
	// A browser that discards a reply arrives at fetch as a TypeError with no
	// status, the same as an unreachable machine. An injected fetch stands in
	// for both, per service address, so nothing reaches a network.

	function injected(baseUrl, behaviour) {
		const sent = [];
		const answer = (status, payload) => Promise.resolve({
			ok: status >= 200 && status < 300,
			status,
			headers: { get: () => null },
			body: null,
			text: () => Promise.resolve(JSON.stringify(payload)),
		});
		const fetchImpl = (url, init) => {
			const pathname = String(url).slice(baseUrl.length);
			sent.push({ pathname, init });
			const outcome = behaviour[pathname];
			if (outcome === 'throw') return Promise.reject(new TypeError('Failed to fetch'));
			if (!outcome) return answer(404, { error: { message: 'no route' } });
			return answer(outcome.status, outcome.json);
		};
		const made = FettleAi.createClient({
			baseUrl, apiKey: KEY, model: MODEL, fetchImpl,
			now: () => new Date('2026-09-29T09:00:00.000Z'), sleep: () => Promise.resolve(), random: () => 0.5,
		});
		return { client: made, sent };
	}
	const MODELS_OK = { status: 200, json: { data: [{ id: MODEL }] } };
	const COMPLETION_OK = { status: 200, json: { choices: [{ message: { content: 'OK' }, finish_reason: 'length' }], usage: { prompt_tokens: 4, completion_tokens: 1 } } };

	check('a withheld reply has its own registered code', FettleAi.ERROR_CODES.includes('blocked-reply'));
	{
		const { client: probe, sent } = injected('https://probe-pass.example.test/v1', { '/models': MODELS_OK, '/chat/completions': COMPLETION_OK });
		const result = await probe.testConnection();
		const completion = sent.find(entry => entry.pathname === '/chat/completions');
		const body = completion ? JSON.parse(completion.init.body) : {};
		check('Test connection passes only after the model list and a completion both answer',
			result.available === true && result.completion === true && result.models.length === 1
			&& sent.map(entry => entry.pathname).join(',') === '/models,/chat/completions', JSON.stringify(sent.map(entry => entry.pathname)));
		check('the probe completion asks for one token, with no reply format and nothing from an audit',
			completion && completion.init.method === 'POST' && body.max_tokens === 1 && body.stream === false
			&& body.response_format === undefined && body.model === MODEL
			&& Array.isArray(body.messages) && body.messages.length === 1
			&& body.messages[0].role === 'user' && body.messages[0].content === 'Reply with OK.', JSON.stringify(body));
		check('the probe carries the key as every request does',
			completion && completion.init.headers.Authorization === `Bearer ${KEY}`);
	}
	{
		const { client: probe } = injected('https://probe-withheld.example.test/v1', { '/models': MODELS_OK, '/chat/completions': 'throw' });
		const result = await probe.testConnection();
		check('a completion that fails with no status after the model list answered is a withheld reply',
			result.available === false && result.error && result.error.code === 'blocked-reply', JSON.stringify(result));
	}
	{
		const { client: probe } = injected('https://probe-refused.example.test/v1', { '/models': MODELS_OK, '/chat/completions': { status: 404, json: { error: { message: 'No such model' } } } });
		const result = await probe.testConnection();
		check('a completion the service refuses is reported with its status and the service\'s words',
			result.available === false && result.error.code === 'not-found' && result.error.providerMessage === 'No such model', JSON.stringify(result));
	}
	{
		const { client: probe, sent } = injected('https://probe-down.example.test/v1', { '/models': 'throw', '/chat/completions': COMPLETION_OK });
		const result = await probe.testConnection();
		check('a model list that fails with no status stays a network failure and sends no completion',
			result.available === false && result.error.code === 'network' && !sent.some(entry => entry.pathname === '/chat/completions'), JSON.stringify(result));
	}

	// ---- 5b. A completion withheld after the service has answered -------

	{
		const unseen = injected('https://never-answered.example.test/v1', { '/chat/completions': 'throw' });
		const result = await unseen.client.complete({ feature: 'summary-draft', user: 'x' });
		check('a service that has never answered still reports a network failure, after its retries',
			result.ok === false && result.code === 'network' && unseen.sent.length === 3, `${result.code} after ${unseen.sent.length}`);
	}
	{
		const base = 'https://answered-before.example.test/v1';
		const first = injected(base, { '/models': MODELS_OK });
		await first.client.listModels();
		// A fresh client for the same service: the Workbench rebuilds its
		// client whenever the settings are read.
		const later = injected(base, { '/chat/completions': 'throw' });
		const result = await later.client.complete({ feature: 'summary-draft', user: 'x' });
		check('a statusless failure from a service that answered earlier this session is a withheld reply',
			result.ok === false && result.code === 'blocked-reply', JSON.stringify(result));
		check('a withheld reply is not sent again', later.sent.length === 1, String(later.sent.length));
		const other = injected('https://other-service.example.test/v1', { '/chat/completions': 'throw' });
		const otherResult = await other.client.complete({ feature: 'summary-draft', user: 'x' });
		check('an answer from one service says nothing about another', otherResult.code === 'network', otherResult.code);
	}

	// ---- 5b-i. What a service's listing says about each model -------------
	//
	// A listing entry is read for a context size and an image flag under the
	// field names services commonly use, whichever service sent it.

	{
		const listing = { status: 200, json: { data: [
			{ id: 'example/length-model', context_length: 128000, architecture: { input_modalities: ['text', 'image'] } },
			{ id: 'example/window-model', context_window: 8192, modalities: ['text'] },
			{ id: 'example/max-model', max_context_length: 32768, modalities: { input: ['text', 'image'] } },
			{ id: 'example/nested-model', capabilities: { vision: true, context_window: 4096 } },
			{ id: 'example/listed-model', input_modalities: ['image'], capabilities: ['chat'] },
			{ id: 'example/odd-model', context_length: 'plenty', capabilities: { vision: 'yes' }, apiKey: KEY, owned_by: 'someone' },
			{ id: 'example/bare-model' },
			'example/string-model',
			{ context_length: 9 },
			null,
		] } };
		const { client: lister } = injected('https://listing-details.example.test/v1', { '/models': listing });
		const listed = await lister.listModels();
		const byId = Object.fromEntries((listed.details || []).map(item => [item.id, item]));
		check('a listing still answers with its ids, in the order given',
			listed.available === true && JSON.stringify(listed.models) === JSON.stringify(['example/length-model', 'example/window-model', 'example/max-model', 'example/nested-model', 'example/listed-model', 'example/odd-model', 'example/bare-model']),
			JSON.stringify(listed.models));
		check('the context size is read under each common field name',
			byId['example/length-model'].context === 128000 && byId['example/window-model'].context === 8192
			&& byId['example/max-model'].context === 32768 && byId['example/nested-model'].context === 4096,
			JSON.stringify(listed.details));
		check('image input is read from the input modalities, the modalities or a vision capability',
			byId['example/length-model'].vision === true && byId['example/max-model'].vision === true
			&& byId['example/nested-model'].vision === true && byId['example/listed-model'].vision === true
			&& byId['example/window-model'].vision === false, JSON.stringify(listed.details));
		check('an entry that says nothing usable about itself is its id alone',
			JSON.stringify(byId['example/bare-model']) === JSON.stringify({ id: 'example/bare-model', label: '', note: '', vision: false })
			&& JSON.stringify(byId['example/odd-model']) === JSON.stringify({ id: 'example/odd-model', label: '', note: '', vision: false })
			&& !!byId['example/string-model'], JSON.stringify(listed.details));
		check('nothing else on a listing entry is carried, and no key', !JSON.stringify(listed.details).includes(KEY) && !JSON.stringify(listed.details).includes('owned_by'));
		check('the image flag fills the list of models for images',
			JSON.stringify(FettleAi.modelsFor(listed.details, true).map(item => item.id)) === JSON.stringify(['example/length-model', 'example/max-model', 'example/nested-model', 'example/listed-model'])
			&& FettleAi.modelsFor(listed.details, true)[0].context === 128000);
		check('a context size a configuration gives is kept, and one that is no whole number is not',
			FettleAi.normaliseModels([{ id: 'a', context: 2048 }])[0].context === 2048
			&& !('context' in FettleAi.normaliseModels([{ id: 'a', context: -1 }])[0])
			&& !('context' in FettleAi.normaliseModels([{ id: 'a', context: 1.5 }])[0])
			&& !('context' in FettleAi.normaliseModels([{ id: 'a', context: '2048' }])[0]));
		const { client: tested } = injected('https://listing-tested.example.test/v1', { '/models': listing, '/chat/completions': COMPLETION_OK });
		const result = await tested.testConnection();
		check('Test connection hands on the same details', result.available === true && (result.details || []).length === 8 && result.details[0].context === 128000);
	}

	// ---- 5b-ii. Which address may be asked for its list -------------------
	{
		const state = FettleAi.modelListAddress;
		check('an https address may be asked', state('https://ai.example.test/v1') === 'ok' && state('  HTTPS://ai.example.test  ') === 'ok');
		check('an http address on this machine may be asked',
			['http://localhost:8080/v1', 'http://127.0.0.1/v1', 'http://[::1]:11434/v1', 'http://dev.localhost/v1'].every(address => state(address) === 'ok'));
		check('an http address anywhere else is refused, so a key is never sent in the clear',
			['http://ai.example.test/v1', 'http://office.example.test:8080/v1', 'http://localhost.example.test/v1', 'http://127.0.0.1.example.test/v1'].every(address => state(address) === 'insecure'));
		check('an address that does not yet name a web host is not asked at all',
			['', 'https', 'https:', 'https://', 'https:///v1', 'ai.example.test/v1', 'ftp://ai.example.test', 'https:/ai.example.test', undefined, null].every(address => state(address) === 'incomplete'));
	}

	// ---- 5b-iii. The rows a model list shows for what is typed ------------
	{
		const offered = [
			{ id: 'example/large-model', label: 'Example Large' },
			{ id: 'example/small-model', label: 'Example Small' },
			{ id: 'example/plain-model' },
		];
		const rows = options => FettleAi.modelPickerRows(offered, options);
		const ids = view => view.rows.map(row => `${row.kind}:${row.id}`);
		check('with nothing typed every model is a row',
			rows({}).total === 3 && rows({}).shown === 3 && JSON.stringify(ids(rows({}))) === JSON.stringify(['model:example/large-model', 'model:example/small-model', 'model:example/plain-model']));
		check('what is typed is matched against the id and the label, whatever the case',
			JSON.stringify(ids(rows({ query: 'LARGE', chosen: 'example/large-model' })).slice(0, 1)) === JSON.stringify(['model:example/large-model'])
			&& rows({ query: 'plain' }).shown === 1 && rows({ query: 'example sm' }).shown === 1 && rows({ query: 'example' }).shown === 3);
		check('text that matches nothing is offered as a name in its own right',
			JSON.stringify(ids(rows({ query: 'other/typed-model' }))) === JSON.stringify(['typed:other/typed-model']) && rows({ query: 'other/typed-model' }).shown === 0);
		check('text that is exactly a listed id is that model and nothing more',
			JSON.stringify(ids(rows({ query: 'example/plain-model' }))) === JSON.stringify(['model:example/plain-model']));
		check('text that could not be a model name is not offered',
			rows({ query: 'two words' }).rows.length === 0 && rows({ query: KEY }).rows.length === 0);
		check('a chosen model the list does not hold is kept as a row of its own, while it matches what is typed',
			ids(rows({ chosen: 'other/stored-model' })).includes('kept:other/stored-model')
			&& ids(rows({ query: 'stored', chosen: 'other/stored-model' })).includes('kept:other/stored-model')
			&& !ids(rows({ query: 'large', chosen: 'other/stored-model' })).includes('kept:other/stored-model'));
		check('hundreds of models filter to the few that match',
			FettleAi.modelPickerRows(Array.from({ length: 400 }, (unused, index) => ({ id: `example/model-${index}` })), { query: 'model-39' }).shown === 11);
	}

	// ---- 5b-iv. Check this model ------------------------------------------
	//
	// One completion of a single token to the model in use, with no listing.
	{
		const { client: checker, sent } = injected('https://check-pass.example.test/v1', { '/chat/completions': COMPLETION_OK });
		const result = await checker.checkModel();
		const body = sent.length ? JSON.parse(sent[0].init.body) : {};
		check('a model that answers the check is reported as answering, from one request and no listing',
			result.available === true && result.completion === true && sent.length === 1 && sent[0].pathname === '/chat/completions', JSON.stringify(sent.map(entry => entry.pathname)));
		check('the check is the same one-token probe, with nothing from an audit',
			body.max_tokens === 1 && body.model === MODEL && body.messages.length === 1 && body.messages[0].content === 'Reply with OK.' && body.response_format === undefined, JSON.stringify(body));
	}
	{
		const { client: checker } = injected('https://check-refused.example.test/v1', { '/chat/completions': { status: 404, json: { error: { message: 'No such model' } } } });
		const result = await checker.checkModel();
		check('a model the service refuses is reported with the service\'s own words',
			result.available === false && result.error.code === 'not-found' && result.error.providerMessage === 'No such model', JSON.stringify(result));
	}
	{
		const { client: checker } = injected('https://check-silent.example.test/v1', { '/chat/completions': 'throw' });
		const result = await checker.checkModel();
		check('a check that gets no reply from a service that has not answered is a network failure, not a withheld reply',
			result.available === false && result.error.code === 'network', JSON.stringify(result));
		const unset = await FettleAi.createClient({ baseUrl: 'https://check-unset.example.test/v1', apiKey: KEY, fetchImpl: () => { throw new Error('no request is expected'); } }).checkModel();
		check('with no model to ask the check sends nothing', unset.available === false && unset.error.code === 'no-config');
	}

	// ---- 5c. The models a configuration offers, and a feature's own -------
	//
	// The model a request goes to is decided in one place, so the request,
	// the remembered reply format and the stamp cannot name different ones.

	{
		const offered = FettleAi.normaliseModels([
			{ id: 'example/large-model', label: 'Example Large', note: 'largest, slowest', vision: true, apiKey: KEY, extra: 'dropped' },
			{ id: 'example/small-model', label: `Bearer ${KEY}`, note: 'x'.repeat(400) },
			{ id: 'example/large-model', label: 'A repeat' },
			{ id: KEY },
			{ id: 'has a space' },
			{ id: `example/${'m'.repeat(300)}` },
			{ label: 'No id' },
			'example/bare-model',
			null,
		]);
		check('offered models keep their id, label, note and image marking, and nothing else',
			JSON.stringify(offered[0]) === JSON.stringify({ id: 'example/large-model', label: 'Example Large', note: 'largest, slowest', vision: true }),
			JSON.stringify(offered[0]));
		check('each id is offered once, and an entry with no usable id is dropped',
			JSON.stringify(offered.map(item => item.id)) === JSON.stringify(['example/large-model', 'example/small-model', 'example/bare-model']),
			JSON.stringify(offered.map(item => item.id)));
		check('nothing shaped like a key survives as an id, a label or a note',
			!JSON.stringify(offered).includes(KEY) && offered[1].label === '');
		check('a long note is cut to a short one', offered[1].note.length <= 120);
		check('something that is not a list offers nothing',
			FettleAi.normaliseModels({ id: 'example/large-model' }).length === 0 && FettleAi.normaliseModels(undefined).length === 0);
		check('for images only the models marked for them are offered, when any is marked',
			JSON.stringify(FettleAi.modelsFor(offered, true).map(item => item.id)) === JSON.stringify(['example/large-model'])
			&& FettleAi.modelsFor(offered, false).length === 3
			&& FettleAi.modelsFor([{ id: 'a' }, { id: 'b' }], true).length === 2);

		const base = { model: 'example/main-model', visionModel: 'example/vision-model' };
		check('with no choice of its own a feature uses the text model',
			FettleAi.modelFor('summary-draft', base) === 'example/main-model');
		check('a feature\'s own choice wins for that feature and no other',
			FettleAi.modelFor('summary-draft', Object.assign({ featureModels: { 'summary-draft': 'example/small-model' } }, base)) === 'example/small-model'
			&& FettleAi.modelFor('report-proofread', Object.assign({ featureModels: { 'summary-draft': 'example/small-model' } }, base)) === 'example/main-model');
		check('a choice the offered list does not hold falls back to the text model',
			FettleAi.modelFor('summary-draft', Object.assign({ models: offered, featureModels: { 'summary-draft': 'example/withdrawn-model' } }, base)) === 'example/main-model');
		check('a choice the offered list holds is used',
			FettleAi.modelFor('summary-draft', Object.assign({ models: offered, featureModels: { 'summary-draft': 'example/small-model' } }, base)) === 'example/small-model');
		check('a request that carries images resolves against the model for images',
			FettleAi.modelFor('summary-draft', base, { hasImages: true }) === 'example/vision-model'
			&& FettleAi.modelFor('summary-draft', { model: 'example/main-model' }, { hasImages: true }) === 'example/main-model');
		check('for images a choice not marked for them falls back to the model for images, and a marked one is used',
			FettleAi.modelFor('summary-draft', Object.assign({ models: offered, featureModels: { 'summary-draft': 'example/small-model' } }, base), { hasImages: true }) === 'example/vision-model'
			&& FettleAi.modelFor('summary-draft', Object.assign({ models: offered, featureModels: { 'summary-draft': 'example/large-model' } }, base), { hasImages: true }) === 'example/large-model');
		check('a choice stored for something that is not a feature is ignored',
			JSON.stringify(FettleAi.normaliseFeatureModels({ 'not-a-feature': 'example/small-model', 'summary-draft': '', 'report-proofread': KEY })) === '{}');

		const resolved = FettleAi.resolveConfig({
			globalConfig: { baseUrl: 'https://models.example.test/v1', model: 'example/main-model', apiKey: KEY, models: offered, featureModels: { 'report-proofread': 'example/large-model' } },
			sessionConfig: { models: [{ id: 'example/session-model' }] },
			preferences: { featureModels: { 'summary-draft': 'example/small-model', 'not-a-feature': 'x' } },
		});
		check('the resolved configuration carries the offered models from the first source that offers any',
			JSON.stringify(resolved.models.map(item => item.id)) === JSON.stringify(['example/large-model', 'example/small-model', 'example/bare-model']));
		check('a feature\'s own model is a stored preference and nothing else supplies one',
			JSON.stringify(resolved.featureModels) === JSON.stringify({ 'summary-draft': 'example/small-model' }), JSON.stringify(resolved.featureModels));
		check('the gate\'s list is used where no local configuration offers one',
			FettleAi.resolveConfig({ sessionConfig: { models: [{ id: 'example/session-model' }] } }).models[0].id === 'example/session-model'
			&& FettleAi.resolveConfig({}).models.length === 0);
	}
	{
		const base = 'https://own-model.example.test/v1';
		const bodies = [];
		const fetchImpl = (url, init) => {
			const body = JSON.parse(init.body);
			bodies.push(body);
			// Only the feature's own model refuses json_schema here.
			const refused = body.model === 'example/small-model' && body.response_format && body.response_format.type === 'json_schema';
			const payload = refused
				? { error: { message: 'response_format json_schema is not supported' } }
				: { choices: [{ message: { content: GOOD }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 4 } };
			return Promise.resolve({ ok: !refused, status: refused ? 400 : 200, headers: { get: () => null }, body: null, text: () => Promise.resolve(JSON.stringify(payload)) });
		};
		const make = featureModels => FettleAi.createClient({
			baseUrl: base, apiKey: KEY, model: 'example/main-model', featureModels, fetchImpl,
			now: () => new Date('2026-10-06T09:00:00.000Z'), sleep: () => Promise.resolve(), random: () => 0.5,
		});
		const request = feature => ({ feature, system: FettleAi.systemPrompt('Judge the thing.'), user: 'data', schema: SCHEMA, context: {} });
		const chosen = { 'summary-draft': 'example/small-model' };

		const own = await make(chosen).complete(request('summary-draft'));
		check('every attempt of a request names the feature\'s own model',
			own.ok === true && bodies.length === 2 && bodies.every(body => body.model === 'example/small-model'),
			JSON.stringify(bodies.map(body => body.model)));
		check('the stamp names the model that was asked', own.provenance.model === 'example/small-model', own.provenance.model);

		bodies.length = 0;
		const other = await make(chosen).complete(request('report-proofread'));
		check('another feature on the same client is sent to the text model and stamped with it',
			other.ok === true && bodies[0].model === 'example/main-model' && other.provenance.model === 'example/main-model');
		check('the reply format one model settled on is not carried over to another',
			bodies.length === 1 && bodies[0].response_format.type === 'json_schema', JSON.stringify(bodies.map(body => body.response_format)));

		bodies.length = 0;
		await make(chosen).complete(request('summary-draft'));
		check('the feature\'s own model starts on the reply format it last answered with',
			bodies.length === 1 && bodies[0].model === 'example/small-model' && bodies[0].response_format.type === 'json_object',
			JSON.stringify(bodies.map(body => body.response_format)));

		bodies.length = 0;
		const listed = FettleAi.createClient({
			baseUrl: base, apiKey: KEY, model: 'example/main-model', fetchImpl,
			models: [{ id: 'example/main-model' }], featureModels: { 'summary-draft': 'example/withdrawn-model' },
			now: () => new Date('2026-10-06T09:00:00.000Z'), sleep: () => Promise.resolve(), random: () => 0.5,
		});
		const fallen = await listed.complete(request('summary-draft'));
		check('a choice the offered list no longer holds is sent to the text model without a failure',
			fallen.ok === true && bodies[0].model === 'example/main-model' && fallen.provenance.model === 'example/main-model');
		check('the client echoes the choices it holds and still no key',
			JSON.stringify(make(chosen).config.featureModels) === JSON.stringify(chosen) && !JSON.stringify(make(chosen).config).includes(KEY));
	}

	// ---- 6. Time limits follow the length asked for ----------------------

	check('a longer answer is given longer to arrive',
		FettleAi.completionTimeoutMs(2400) > FettleAi.completionTimeoutMs(250));
	check('no completion is given less than a minute', FettleAi.completionTimeoutMs(50) >= 60000);
	check('a long draft is given well over the old thirty seconds', FettleAi.completionTimeoutMs(2000) >= 100000);
	{
		const mock = await startMockAi({ completions: [{ hang: true }] });
		const started = Date.now();
		const result = await client(mock).complete({ feature: 'summary-draft', user: 'x', timeoutMs: 40 });
		await mock.close();
		check('a limit set on the request wins', result.ok === false && result.code === 'timeout' && Date.now() - started < 5000);
	}
	{
		const enc = new TextEncoder();
		let cancelled = false;
		const stalledFetch = () => Promise.resolve({
			ok: true,
			status: 200,
			headers: { get: name => (name.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
			body: {
				getReader() {
					let reads = 0;
					return {
						read() {
							reads += 1;
							if (reads === 1) {
								return Promise.resolve({
									done: false,
									value: enc.encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n'),
								});
							}
							return new Promise(() => {});
						},
						cancel() { cancelled = true; return Promise.resolve(); },
					};
				},
			},
		});
		const streamClient = FettleAi.createClient({
			baseUrl: 'https://stream.example.test/v1', apiKey: KEY, model: 'example/main-model',
			fetchImpl: stalledFetch, sleep: () => Promise.resolve(), random: () => 0.5,
		});
		const timed = await streamClient.complete({ feature: 'summary-draft', user: 'x', timeoutMs: 40, onDelta() {} });
		check('a stalled SSE stream hits timeout and cancels its reader',
			timed.ok === false && timed.code === 'timeout' && cancelled, JSON.stringify(timed));

		cancelled = false;
		const abortedClient = FettleAi.createClient({
			baseUrl: 'https://stream.example.test/v1', apiKey: KEY, model: 'example/main-model',
			fetchImpl: stalledFetch, sleep: () => Promise.resolve(), random: () => 0.5,
		});
		const pending = abortedClient.complete({ feature: 'summary-draft', user: 'x', timeoutMs: 5000, onDelta() {} });
		setTimeout(() => abortedClient.abortAll(), 20);
		const aborted = await pending;
		check('abortAll() stops an active SSE stream and returns aborted',
			aborted.ok === false && aborted.code === 'aborted' && cancelled, JSON.stringify(aborted));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI client resilience checks passed');
	process.exit(failures ? 1 : 0);
})();
