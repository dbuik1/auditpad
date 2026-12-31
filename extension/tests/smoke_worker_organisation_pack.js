/* why-test: bug – the worker sent AI requests under managed policy only,
   ignoring a signed pack's AI settings that the panel showed as in force;
   and a session the worker created while a pack was loaded kept the default
   assistive technology matrix.

   Focused smoke for what the service worker takes from a signed pack: the
   AI settings it sends under (its own aiClientFor, with and without managed
   policy) and the assistive technology matrix of a session it reads or
   creates (its own getSession). Both run against stubbed storage holding a
   signed pack's record. Every document is invented, and nothing is sent.

   Run: node extension/tests/smoke_worker_organisation_pack.js */
'use strict';

const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerOrganisationPack = require(path.join(ROOT, 'shared', 'organisation-pack.js'));
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerTutorial = require(path.join(ROOT, 'shared', 'tutorial.js'));
const ScannerScanReconcile = require(path.join(ROOT, 'shared', 'scan-reconcile.js'));
const ScannerSessionMerge = require(path.join(ROOT, 'shared', 'session-merge.js'));
const fixture = require(path.join(__dirname, 'helpers', 'signed-pack-fixture.js'));
const { functionSource } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const CLIENT_SOURCE = functionSource('aiClientFor', 'scanner-worker');
if (!CLIENT_SOURCE) { console.error('FAIL the worker no longer declares aiClientFor'); process.exit(1); }

// The worker's session read, with the helpers it calls.
const SESSION_SOURCES = ['getSession', 'getSessionForKey', 'sessionStorageKey', 'sessionStore', 'tutorialIsActive',
	'composePackSources', 'defaultSession', 'opaqueIdentity', 'stampSessionKey', 'stampSessionBaseline']
	.map(name => functionSource(name, 'scanner-worker'));
if (SESSION_SOURCES.some(source => !source)) { console.error('FAIL the worker no longer declares the session read'); process.exit(1); }

/* A worker holding `local` as extension storage. Resolves the context and
   the backing store, so a test can see what the read wrote back. */
function sessionWorker(local) {
	const backing = JSON.parse(JSON.stringify(local));
	const area = store => ({
		get: key => {
			const keys = Array.isArray(key) ? key : [key];
			const out = {};
			keys.forEach(k => { if (k in store) out[k] = JSON.parse(JSON.stringify(store[k])); });
			return Promise.resolve(out);
		},
		set: patch => { Object.assign(store, JSON.parse(JSON.stringify(patch))); return Promise.resolve(); },
	});
	const context = {
		Promise, Object, Array, String, JSON, Symbol, Date, Math, Set,
		ScannerGuided, ScannerTutorial, ScannerScanReconcile, ScannerSessionMerge, ScannerOrganisationPack,
		SCANNER_VERSION: '0.0.0-smoke',
		tutorialActiveCache: null,
		crypto: { randomUUID: () => 'smoke-id' },
		chrome: { storage: { local: area(backing), session: area({}) } },
	};
	vm.createContext(context);
	vm.runInContext(`const SESSION_KEY_STAMP = Symbol('key'); const SESSION_BASELINE_STAMP = Symbol('baseline'); const SESSION_NOT_STORED_STAMP = Symbol('not stored');
		const withSessionWriteLock = (key, task) => task();
		${SESSION_SOURCES.join('\n')}`, context, { filename: 'service-worker.js (session read)' });
	return { context, backing };
}

const OWN_SERVICE = 'https://own.example.com/v1';

function workerWith(local, managed) {
	const context = {
		Promise, Object, Array, String, JSON,
		FettleAi, ScannerAiScanner, ScannerOrganisationPack,
		ScannerAiSession: { readKey: () => Promise.resolve('test-key') },
		chrome: {
			storage: {
				local: {
					get: key => {
						const keys = Array.isArray(key) ? key : [key];
						const out = {};
						keys.forEach(k => { if (k in local) out[k] = local[k]; });
						return Promise.resolve(out);
					},
				},
				managed: { get: () => Promise.resolve(managed || {}) },
			},
		},
	};
	vm.createContext(context);
	vm.runInContext(CLIENT_SOURCE, context, { filename: 'service-worker.js (aiClientFor)' });
	return context;
}

(async function main() {
	console.log('The AI settings the worker sends under');
	const preferences = {
		version: 1, enabled: true, baseUrl: OWN_SERVICE, model: 'own-model',
		features: { 'recommendation-draft': true },
	};
	// A stored record as the panel writes it: the pack's name, the
	// provenance its load recorded and the two layers.
	const provenance = {
		publisher: fixture.PUBLISHER, revision: 1, sha256: 'a'.repeat(64), keyId: '0123abcd',
		source: 'file', importedAt: '2026-11-01T09:00:00.000Z',
	};
	const pack = { name: fixture.PACK_NAME, provenance, aiOrganisation: fixture.aiOrganisation(), questionPacks: [] };

	{
		const worker = workerWith({ aiConfig: preferences, organisationPack: pack });
		const { config } = await worker.aiClientFor('recommendation-draft');
		check('with a signed pack and no managed policy, requests go to the pack\'s service',
			config.baseUrl === 'https://ai.example.org/v1', `baseUrl was ${config.baseUrl}`);
		check('and use the pack\'s model', config.model === 'example-writer', `model was ${config.model}`);
	}
	{
		const policy = Object.assign(fixture.aiOrganisation(), { id: 'example-policy', service: { baseUrl: 'https://policy.example.org/v1', authentication: 'personal-key' } });
		const worker = workerWith({ aiConfig: preferences, organisationPack: pack }, { aiOrganisation: JSON.stringify(policy) });
		const { config } = await worker.aiClientFor('recommendation-draft');
		check('managed policy wins over the pack', config.baseUrl === 'https://policy.example.org/v1', `baseUrl was ${config.baseUrl}`);
	}
	{
		const worker = workerWith({ aiConfig: preferences });
		const { config } = await worker.aiClientFor('recommendation-draft');
		check('with neither, requests go to the person\'s own service', config.baseUrl === OWN_SERVICE, `baseUrl was ${config.baseUrl}`);
	}
	{
		// The panel shows no pack for a record whose provenance fails its
		// check, so the worker must not send under that record's service.
		const unchecked = Object.assign({}, pack, { provenance: Object.assign({}, provenance, { source: 'future-source' }) });
		const worker = workerWith({ aiConfig: preferences, organisationPack: unchecked });
		const { config } = await worker.aiClientFor('recommendation-draft');
		check('a stored record that fails its check sets no AI service', config.baseUrl === OWN_SERVICE, `baseUrl was ${config.baseUrl}`);
	}

	console.log('The assistive technology matrix of a session the worker reads');
	{
		const AUDIT_KEY = ScannerTutorial.AUDIT_SESSION_KEY;
		const packTools = ['Narrator', 'Dragon'];
		const withTools = Object.assign({}, pack, { assistiveTechnologies: packTools });
		const defaults = ScannerGuided.defaultGuided().atMatrix;
		check('the pack names a matrix other than the default', JSON.stringify(defaults) !== JSON.stringify(packTools), JSON.stringify(defaults));

		// No stored session: the worker creates one, as on a first scan.
		const created = sessionWorker({ organisationPack: withTools });
		const fresh = await created.context.getSession();
		check('a session created while a pack is loaded starts on the pack\'s matrix',
			JSON.stringify(fresh.guided.atMatrix) === JSON.stringify(packTools), JSON.stringify(fresh.guided.atMatrix));
		check('and the matrix is stored at once, not when the panel next saves',
			JSON.stringify(created.backing[AUDIT_KEY] && created.backing[AUDIT_KEY].guided.atMatrix) === JSON.stringify(packTools));

		// A stored session that predates the pack follows it too.
		const earlier = sessionWorker({ organisationPack: withTools, [AUDIT_KEY]: { guided: ScannerGuided.defaultGuided() } });
		const followed = await earlier.context.getSession();
		check('a stored session read while a pack is loaded takes the pack\'s matrix',
			JSON.stringify(followed.guided.atMatrix) === JSON.stringify(packTools), JSON.stringify(followed.guided.atMatrix));

		const bare = sessionWorker({});
		const plain = await bare.context.getSession();
		check('with no pack a new session keeps the default matrix', JSON.stringify(plain.guided.atMatrix) === JSON.stringify(defaults));
	}

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('All checks passed');
	process.exit(0);
})().catch(error => { console.error((error && error.stack) || error); process.exit(1); });
