/* why-test: security – a key sent over plain http can be read on the way.
   Pins that the one AI client never sends a request carrying a key to an
   http address, except one on this computer, whichever call makes it. */
'use strict';

const path = require('path');
const FettleAi = require(path.join(__dirname, '..', '..', 'app', 'fettle-ai.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  ok   ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? ` (${detail})` : ''}`); }
}

const KEY = 'sk-test-transport';
const MODEL = 'test-model';

function clientFor(baseUrl, sent) {
	const fetchImpl = (url, init) => {
		sent.push({ url, auth: init && init.headers && init.headers.Authorization });
		const payload = url.endsWith('/models')
			? { data: [{ id: MODEL }] }
			: { choices: [{ message: { content: '{"verdict":"ok"}' }, finish_reason: 'stop' }] };
		return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, body: null, text: () => Promise.resolve(JSON.stringify(payload)) });
	};
	return FettleAi.createClient({
		baseUrl, apiKey: KEY, model: MODEL, fetchImpl,
		now: () => new Date('2026-12-25T09:00:00.000Z'), sleep: () => Promise.resolve(), random: () => 0.5,
	});
}

const request = { feature: 'summary-draft', system: FettleAi.systemPrompt('Judge the thing.'), user: 'data' };

(async () => {
	for (const address of ['http://ai.example.test/v1', 'http://model-box.example.test:11434/v1', 'http://localhost.example.test/v1']) {
		const sent = [];
		const client = clientFor(address, sent);
		const results = [
			await client.complete(request),
			await client.listModels(),
			await client.testConnection(),
			await client.checkModel(),
			await client.fetchCosts(),
		];
		check(`no request carrying the key goes to ${address}`, sent.length === 0, JSON.stringify(sent.map(item => item.url)));
		check(`and the completion reports that it was not sent to ${address}`, results[0] && results[0].ok === false, JSON.stringify(results[0]));
	}

	for (const address of ['https://ai.example.test/v1', 'http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:8080/v1']) {
		const sent = [];
		const result = await clientFor(address, sent).complete(request);
		check(`a key still goes to ${address}`, sent.length > 0 && sent.every(item => item.auth === `Bearer ${KEY}`) && result.ok === true, JSON.stringify(result));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI key transport rules passed');
	process.exit(failures ? 1 : 0);
})();
