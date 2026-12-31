// Focused smoke: a saved AI key goes only to the service it was entered for.
//
// why-test: security – a signed pack's organisation AI settings name the
// service address, and the person's remembered key must never follow that
// address to a service the key was not entered for.
//
// Loads a signed pack through Settings › Team. The pack's
// organisation AI settings name a service on this computer; the person has a
// key remembered for their own service elsewhere. Proves:
// - the dialog's load hint says the pack can set the AI service, and the
//   confirmation names the service the pack sets and asks for a key for it;
// - after the reload, running a draft sends no Authorization header to any
//   service: the fetch adapter delivers every request to the local mock
//   whatever its address, so the mock sees everything that leaves the page;
// - AI settings say the organisation's service needs its own key, with focus
//   in the key field;
// - a key entered there is sent to the organisation's service, and the
//   remembered key never is;
// - the shared resolver withholds a key from a service on another origin, and
//   sends it to the origin it was entered for.
//
// Run: node tests/js/smoke_ai_key_origin.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { webcrypto } = require('crypto');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit, MODEL } = require('./helpers/ai-workbench');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchUtils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
const PAGE = require(path.join(ROOT, 'app', 'workbench-settings-ai.js')).COPY;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const ORG = WorkbenchCopy.ai.organisation;
const PUBLISHER = 'example.org';
const KEY_URL = TeamBundle.keyFileUrl(PUBLISHER);
const OWN_SERVICE = 'https://ai.example.org/v1';
const PACK_SERVICE = 'http://localhost:8787/v1';
const PACK_HOST = 'localhost:8787';
const REMEMBERED = 'sk-not-a-real-key-remembered-0001';
const ENTERED = 'sk-not-a-real-key-entered-0002';
const GIVE = chatReply({ rewritten: 'Give every image on the home page a text alternative.', verb: 'Give', uncertain: false });

const organisation = {
	format: 'fettle-ai-organisation',
	version: 1,
	id: 'example-organisation',
	revision: 1,
	name: 'Example Organisation',
	service: { baseUrl: PACK_SERVICE, authentication: 'personal-key' },
	models: { writing: MODEL },
	offeredFeatures: ['action-point-phrasing'],
};
const bundleText = `${JSON.stringify({
	format: 'fettle-team-bundle',
	version: 2,
	name: 'Example Organisation pack',
	publisher: PUBLISHER,
	revision: 1,
	minFettleVersion: '0.1.0',
	aiOrganisation: organisation,
}, null, '\t')}\n`;

const settle = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const authorised = kit => kit.mock.requests.filter(entry => entry.headers.authorization);

async function askForActionPoint(kit) {
	kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
	await kit.settle(10);
	const overlay = kit.document.querySelector('.followup-organiser-overlay');
	const button = overlay && overlay.querySelector('.ai-action-point-slot[data-index="0"] .ai-action-btn');
	if (button) kit.click(button);
	await kit.settle(120);
	overlay?.querySelector('[data-act="close"], .modal-close')?.click();
	return Boolean(button);
}

// The person's own service and a key remembered for it, before any pack.
function ownSettings(window) {
	window.localStorage.setItem('a11yAiKey', REMEMBERED);
	window.localStorage.setItem('a11yAiKeyOrigin', new URL(OWN_SERVICE).origin);
	const settings = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
	settings.rememberKey = true;
	window.localStorage.setItem('a11yAiSettings', JSON.stringify(settings));
}

async function run() {
	console.log('A saved AI key and the service it was entered for');

	// ---- the shared resolver --------------------------------------------
	{
		const preferences = { enabled: true, baseUrl: OWN_SERVICE, model: MODEL, features: { 'action-point-phrasing': true } };
		const elsewhere = FettleAi.resolveConfig({ preferences, sessionConfig: { apiKey: REMEMBERED, baseUrl: OWN_SERVICE, keyOrigin: OWN_SERVICE }, organisation });
		check('a key entered for another origin is not handed to the organisation\'s service',
			elsewhere.baseUrl === PACK_SERVICE && elsewhere.apiKey === '' && elsewhere.available === false && elsewhere.keyWithheld === true,
			JSON.stringify({ baseUrl: elsewhere.baseUrl, key: elsewhere.apiKey, keyWithheld: elsewhere.keyWithheld }));
		const bound = FettleAi.resolveConfig({ preferences, sessionConfig: { apiKey: ENTERED, baseUrl: OWN_SERVICE, keyOrigin: 'http://localhost:8787' }, organisation });
		check('a key entered for the organisation\'s origin is sent to it',
			bound.apiKey === ENTERED && bound.available === true && bound.keyWithheld === false);
		const port = FettleAi.resolveConfig({ preferences, sessionConfig: { apiKey: ENTERED, keyOrigin: 'http://localhost:9999' }, organisation });
		check('another port on the same host is another origin', port.apiKey === '' && port.keyWithheld === true);
		const own = FettleAi.resolveConfig({ preferences, sessionConfig: { apiKey: REMEMBERED, baseUrl: OWN_SERVICE, keyOrigin: OWN_SERVICE } });
		check('with no organisation document, the key goes to the person\'s own service', own.apiKey === REMEMBERED && own.keyWithheld === false);
	}

	// ---- loading the pack -----------------------------------------------
	const created = await TeamBundle.createSigningKey(webcrypto.subtle, PUBLISHER);
	const keyFileText = JSON.stringify(created.keyFile);
	const signed = await TeamBundle.signBundle(webcrypto.subtle, new TextEncoder().encode(bundleText), JSON.stringify(created.signingKey));

	const first = await bootAiWorkbench({
		audit: sampleAudit(),
		withKey: false,
		serviceBaseUrl: OWN_SERVICE,
		features: { 'action-point-phrasing': true },
		completions: [{ status: 200, json: GIVE }, { status: 200, json: GIVE }],
		beforeScripts(window) {
			ownSettings(window);
			Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
			const dialMock = window.fetch;
			window.fetch = (url, init) => (String(url) === KEY_URL
				? Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(keyFileText) })
				: dialMock(url, init));
		},
	});
	const { chooseFile, pressFound } = require('./helpers/open-file');
	const { dialog } = await chooseFile(first.window, signed.text, { name: 'pack.signed.json' });
	pressFound(dialog, 'pack');
	for (let tries = 0; tries < 50 && dialog.isConnected; tries += 1) await settle(20);
	const failure = dialog.querySelector('.open-file-notice [role="alert"]');
	check('the signed pack loads', !failure && !dialog.isConnected, failure && failure.textContent);
	const queued = JSON.parse(first.window.sessionStorage.getItem('a11ySessionMessage') || first.window.sessionStorage.getItem('fettleSessionMessage') || 'null')
		|| Object.keys(first.window.sessionStorage).map(key => { try { return JSON.parse(first.window.sessionStorage.getItem(key)); } catch (error) { return null; } })
			.find(value => value && typeof value.message === 'string');
	const confirmation = queued ? queued.message : '';
	const serviceLine = typeof TeamPack.COPY.loadedAiService === 'function' ? TeamPack.COPY.loadedAiService(PACK_HOST) : null;
	const keyLine = typeof TeamPack.COPY.loadedAiKeyNeeded === 'function' ? TeamPack.COPY.loadedAiKeyNeeded(PACK_HOST) : null;
	check('the confirmation names the AI service the pack sets', !!serviceLine && confirmation.includes(serviceLine), confirmation);
	check('the confirmation asks for a key for that service', !!keyLine && confirmation.includes(keyLine), confirmation);
	const session = {};
	Object.keys(first.window.sessionStorage).forEach(key => { session[key] = first.window.sessionStorage.getItem(key); });
	const local = {};
	Object.keys(first.window.localStorage).forEach(key => { local[key] = first.window.localStorage.getItem(key); });
	check('loading the pack sent nothing with a key', authorised(first).length === 0);
	await first.close();

	// ---- after the reload -----------------------------------------------
	const kit = await bootAiWorkbench({
		audit: sampleAudit(),
		withKey: false,
		serviceBaseUrl: OWN_SERVICE,
		features: { 'action-point-phrasing': true },
		completions: [{ status: 200, json: GIVE }, { status: 200, json: GIVE }],
		beforeScripts(window) {
			Object.keys(local).filter(key => key !== 'a11yAiSettings' && key !== 'a11yAuditData').forEach(key => window.localStorage.setItem(key, local[key]));
			ownSettings(window);
			Object.keys(session).forEach(key => window.sessionStorage.setItem(key, session[key]));
		},
	});
	installExecCommand(kit.window);
	check('the pack\'s organisation AI settings are in force',
		(() => {
			openSettingsPage(kit.document, 'ai');
			const address = kit.document.querySelector('#ai-base-url');
			const inForce = address.readOnly && address.value === PACK_SERVICE;
			closeSettings(kit.document);
			return inForce;
		})());
	await askForActionPoint(kit);
	await kit.settle(60);
	check('running a draft sends no Authorization header to any service',
		authorised(kit).length === 0, JSON.stringify(authorised(kit).map(entry => ({ path: entry.path, auth: entry.headers.authorization }))));
	check('the remembered key never leaves the page', !kit.mock.requests.some(entry => JSON.stringify(entry).includes(REMEMBERED)));

	// The message that asks for the key holds the button that goes to it.
	kit.click(kit.document.querySelector('.session-message-action'));
	const settings = kit.document.querySelector('.ai-settings-overlay');
	const state = settings.querySelector('.ai-connected');
	check('AI settings say the organisation\'s service needs its own key, and name it',
		!!state && state.textContent === PAGE.keyForAnother(PACK_HOST), state && state.textContent);
	check('focus is in the key field', kit.document.activeElement === settings.querySelector('#ai-key'),
		kit.document.activeElement && kit.document.activeElement.id);

	// The next action: a key entered for the organisation's service.
	settings.querySelector('#ai-key').value = ENTERED;
	kit.click(settings.querySelector('[data-act="save"]'));
	await kit.settle(60);
	check('the key remembered now is kept with the origin it was entered for',
		kit.window.localStorage.getItem('a11yAiKey') === ENTERED && kit.window.localStorage.getItem('a11yAiKeyOrigin') === 'http://localhost:8787',
		kit.window.localStorage.getItem('a11yAiKeyOrigin'));
	const before = authorised(kit).length;
	closeSettings(kit.document);
	const offered = await askForActionPoint(kit);
	await kit.settle(60);
	const sent = authorised(kit).slice(before).filter(entry => /\/chat\/completions$/.test(entry.path));
	check('with a key entered for it, the draft is sent to the organisation\'s service with that key',
		offered && sent.length === 1 && sent[0].headers.authorization === `Bearer ${ENTERED}`,
		JSON.stringify(sent.map(entry => entry.headers.authorization)));
	check('the remembered key was still never sent', !kit.mock.requests.some(entry => JSON.stringify(entry).includes(REMEMBERED)));
	await kit.close();

	console.log(failures ? `\nFAILED (${failures})` : '\nAll key origin checks passed');
	process.exit(failures ? 1 : 0);
}

run();
