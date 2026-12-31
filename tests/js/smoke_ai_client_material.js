// Focused smoke: where client material may go.
//
// why-test: security – a filled-in report or a recording must never reach an
// AI service the person has not declared to be private, or one whose contract
// the organisation has not allowed.
//
// Proves, against a local mock that sees everything sent:
// - a request holding client material is refused with nothing sent while the
//   service is undeclared or declared as any other service;
// - it is sent to the person's own computer, to the organisation's own
//   servers, and to a contracted service only where the organisation's AI
//   settings document allows that;
// - a declaration stays with the service it was made about, and neither an
//   organisation document nor a host page can declare one;
// - the choice is saved from Settings › AI help, empties when the address names
//   another service and goes with Remove AI settings.
//
// Run: node tests/js/smoke_ai_client_material.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, sampleAudit, MODEL } = require('./helpers/ai-workbench');
const { openSettingsPage } = require('./helpers/settings-pages');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const Style = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const SERVICE = 'https://ai.example.org/v1';
const ELSEWHERE = 'https://other.example.com/v1';
const KEY = 'sk-not-a-real-key-client-material';

const organisation = service => ({
	format: 'fettle-ai-organisation',
	version: 1,
	id: 'example-organisation',
	revision: 1,
	name: 'Example Organisation',
	service: Object.assign({ baseUrl: SERVICE, authentication: 'personal-key' }, service),
	models: { writing: MODEL },
	offeredFeatures: ['action-point-phrasing'],
});

const configFor = (preferences, more = {}) => FettleAi.resolveConfig(Object.assign({
	preferences: Object.assign({ enabled: true, baseUrl: SERVICE, model: MODEL }, preferences),
	sessionConfig: { apiKey: KEY, keyOrigin: SERVICE },
}, more));

// Sends one request and says what came of it and how many calls left.
async function attempt(config, clientMaterial) {
	let calls = 0;
	const client = FettleAi.createClient(Object.assign({}, config, {
		fetchImpl: async () => {
			calls += 1;
			return {
				ok: true,
				status: 200,
				headers: { get: () => 'application/json' },
				text: async () => JSON.stringify({ choices: [{ message: { content: 'Read.' }, finish_reason: 'stop' }] }),
				json: async () => ({ choices: [{ message: { content: 'Read.' }, finish_reason: 'stop' }] }),
			};
		},
	}));
	const result = await client.complete({ feature: 'action-point-phrasing', messages: [{ role: 'user', content: 'An invented report.' }], clientMaterial });
	return { calls, ok: result.ok === true, code: result.error && result.error.code ? result.error.code : result.code || '', result };
}

async function run() {
	console.log('Where client material may go');

	const declared = (serviceClass, origin = SERVICE) => ({ serviceClass, serviceClassOrigin: origin });

	for (const [name, config] of [
		['an undeclared service', configFor({})],
		['a service declared as any other', configFor(declared('standard'))],
		['a class Auditpad does not know', configFor(declared('private'))],
		['a contracted service with no organisation document', configFor(declared('contracted'))],
		['a contracted service the organisation has not allowed', configFor(declared('contracted'), { organisation: organisation() })],
		['a service on another origin than the one declared', configFor(declared('device', ELSEWHERE))],
		['an undeclared address on this computer', configFor({ baseUrl: 'http://localhost:11434/v1' }, { sessionConfig: { apiKey: KEY, keyOrigin: 'http://localhost:11434' } })],
	]) {
		const made = await attempt(config, true);
		check(`${name} is sent no client material`, made.calls === 0 && made.code === 'client-material', JSON.stringify(made));
	}

	for (const [name, config] of [
		['the person\'s own computer', configFor(declared('device'))],
		['the organisation\'s own servers', configFor(declared('institution'))],
		['a contracted service the organisation allows', configFor(declared('contracted'), { organisation: organisation({ contractedForClientMaterial: true }) })],
	]) {
		const made = await attempt(config, true);
		check(`${name} may be sent client material`, made.calls === 1 && made.ok, JSON.stringify(made));
	}

	const ordinary = await attempt(configFor({}), false);
	check('a request holding none is sent to an undeclared service as before', ordinary.calls === 1 && ordinary.ok, JSON.stringify(ordinary));

	// Nothing but the person's stored choice declares a service.
	const allowing = organisation({ contractedForClientMaterial: true });
	check('an organisation document that allows its service declares nothing for the person',
		(await attempt(configFor({}, { organisation: allowing }), true)).calls === 0);
	check('a declaration for the person\'s own service does not reach the one a document names',
		(await attempt(configFor(Object.assign({ baseUrl: ELSEWHERE }, declared('device', ELSEWHERE)), { organisation: organisation() }), true)).calls === 0);
	for (const source of ['globalConfig', 'sessionConfig']) {
		const config = configFor({}, { [source]: { apiKey: KEY, keyOrigin: SERVICE, baseUrl: SERVICE, serviceClass: 'device', serviceClassOrigin: SERVICE } });
		check(`a class in ${source} is not a declaration`, (await attempt(config, true)).calls === 0);
	}
	check('the document may say its contracted service is allowed, in true or false only',
		Style.validateOrganisationDocument(allowing).ok
		&& !Style.validateOrganisationDocument(organisation({ contractedForClientMaterial: 'yes' })).ok,
		Style.validateOrganisationDocument(allowing).errors.join(' | '));

	// ---- Settings › AI help --------------------------------------------------
	const kit = await bootAiWorkbench({ audit: sampleAudit(), serviceBaseUrl: SERVICE, features: { 'action-point-phrasing': true } });
	const stored = () => JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
	const overlay = () => kit.document.querySelector('.ai-settings-overlay');
	const field = () => overlay().querySelector('#ai-service-class');
	const choose = value => {
		field().value = value;
		field().dispatchEvent(new kit.window.Event('change', { bubbles: true }));
	};
	const save = async () => {
		kit.click(overlay().querySelector('[data-act="save"]'));
		await kit.settle(60);
	};
	openSettingsPage(kit.document, 'ai');
	check('nothing is chosen to begin with', field().value === '');
	check('a contracted service is not offered without the organisation\'s say',
		![...field().options].some(option => option.value === 'contracted'));
	choose('institution');
	await save();
	check('the choice is saved with the service it was made about',
		stored().serviceClass === 'institution' && stored().serviceClassOrigin === 'https://ai.example.org', JSON.stringify(stored()));
	check('and is shown again', field().value === 'institution');

	kit.type(overlay().querySelector('#ai-base-url'), ELSEWHERE);
	check('another address empties the choice', field().value === '');
	kit.type(overlay().querySelector('#ai-base-url'), `${SERVICE}/`);
	check('the first address brings it back', field().value === 'institution');
	kit.type(overlay().querySelector('#ai-base-url'), ELSEWHERE);
	await save();
	check('saving the other address keeps no declaration', !stored().serviceClass && !stored().serviceClassOrigin, JSON.stringify(stored()));

	choose('device');
	await save();
	check('a new choice belongs to the new address',
		stored().serviceClass === 'device' && stored().serviceClassOrigin === 'https://other.example.com', JSON.stringify(stored()));
	kit.click(overlay().querySelector('[data-act="remove"]'));
	await kit.settle(40);
	check('Remove AI settings removes it', !stored().serviceClass && !stored().serviceClassOrigin, JSON.stringify(stored()));
	await kit.close();

	console.log(failures ? `\nFAILED (${failures})` : '\nAll client material checks passed');
	process.exit(failures ? 1 : 0);
}

run();
