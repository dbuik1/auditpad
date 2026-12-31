/* Focused smoke – what a signed organisation pack's key proves, and how a
   host's own organisation AI settings rank against a pack's.

   why-test: security – a key file the person chooses, a key file listing a
   key as both current and revoked, and a host-supplied organisation AI
   settings document must each never let a pack claim more than it proves.

   Proves:
   - a pack checked against a key file the person chose never says it was
     signed by the publisher's domain, in its confirmation or on the Team
     page; the person is asked to compare the full check code first, and the
     provenance record and the export carry how the key was found
     (keyRoute);
   - a pack checked against the publisher's own key file says "signed by",
     asks nothing, and its record names no key route;
   - a pack checked against a key file the person chose that sets an AI
     service is loaded only once the person agrees to that service's host,
     and stores nothing when they decline or cannot be asked; a pack
     checked against the publisher's own key file is not held for it;
   - a key file listing one key as both current and revoked is refused with
     a reason naming the key, and a key listed as revoked is refused however
     often it is listed;
   - a Workbench whose page supplies window.FettleAiOrganisation still
     loads a pack: the page's AI settings win over the pack's, which are
     not stored, the confirmation says the pack's were not used, the pack's
     questions run, and the export names the pack.

   Run: node tests/js/smoke_team_pack_key_trust.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { createHash, webcrypto } = require('crypto');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { openSettingsPage } = require('./helpers/settings-pages');

const ROOT = path.join(__dirname, '..', '..');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const FettleReportContent = require(path.join(ROOT, 'app', 'report-content-contract.js'));

const subtle = webcrypto.subtle;
const PUBLISHER = 'example.org';
const COPY = TeamPack.COPY;
let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

const bundleBytes = (revision, extra) => new TextEncoder().encode(`${JSON.stringify(Object.assign({
	format: 'fettle-team-bundle',
	version: 2,
	name: 'Example Organisation audit pack',
	publisher: PUBLISHER,
	revision,
	minFettleVersion: '0.1.0',
	questionPacks: [{
		schema: 'fettle-question-pack',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'example-organisation',
		version: 1,
		operations: [{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' }],
	}],
}, extra || {}), null, 2)}\n`);
const aiOrganisation = baseUrl => ({
	format: 'fettle-ai-organisation', version: 1, id: 'example-organisation', revision: 1,
	service: { baseUrl }, offeredFeatures: [],
});

function memoryStorage() {
	const store = {};
	return {
		store,
		getItem: key => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
		setItem: (key, value) => { store[key] = String(value); },
		removeItem: key => { delete store[key]; },
	};
}

const view = { WorkbenchQuestionPack, WorkbenchProfile, WorkbenchAiStyle, FettleReportContent };
const fetchOf = text => async () => ({ ok: true, status: 200, text: async () => text });

function quietConsole() {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (/navigation|Not implemented: window\.(scrollTo|print)/i.test(String(error && error.message || error))) return;
		console.error('JSDOM ERROR:', (error && error.stack) || error);
	});
	return virtualConsole;
}

function boot(sessionSeeds, beforeScripts) {
	return bootWorkbench({
		virtualConsole: quietConsole(),
		beforeScripts(window) {
			window.localStorage.clear();
			window.sessionStorage.clear();
			Object.entries(sessionSeeds || {}).forEach(([key, value]) => window.sessionStorage.setItem(key, value));
			if (beforeScripts) beforeScripts(window);
		},
	});
}

function exportOf(context) {
	const { window } = context;
	const NativeBlob = window.Blob;
	const nativeClick = window.HTMLElement.prototype.click;
	let written = '';
	window.Blob = function (parts, options) {
		if (!written && Array.isArray(parts)) written = parts.map(part => (typeof part === 'string' ? part : '')).join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:key-trust-smoke';
	window.URL.revokeObjectURL = () => {};
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) return undefined;
		return nativeClick.call(this);
	};
	try {
		window.document.getElementById('export-json-btn').click();
		window.document.querySelector('.final-review-overlay [data-act="anyway"]')?.click();
	} finally {
		window.Blob = NativeBlob;
		window.HTMLElement.prototype.click = nativeClick;
	}
	return written ? JSON.parse(written) : null;
}

function dialogLine(context) {
	openSettingsPage(context.window.document, 'organisation');
	const line = context.window.document.querySelector('.team-pack-overlay .team-pack-line');
	return line ? line.textContent : '';
}

(async () => {
	console.log('Signed organisation packs: what the key proves');

	const created = await TeamBundle.createSigningKey(subtle, PUBLISHER);
	const signingKey = JSON.stringify(created.signingKey);
	const keyFileText = JSON.stringify(created.keyFile);
	const signed = (await TeamBundle.signBundle(subtle, bundleBytes(3), signingKey)).text;
	const packBytes = new TextEncoder().encode(signed);

	// ---- a key file the person chose ----
	const chosenStorage = memoryStorage();
	const compared = [];
	const confirmCode = async details => { compared.push(details.code); return true; };
	const chosen = await TeamPack.loadSignedPack(packBytes, { subtle, keyFile: keyFileText, fettleVersion: '0.9.0', view, storage: chosenStorage, confirmCode });
	check('a pack checked against a key file the person chose loads', chosen.ok, JSON.stringify(chosen).slice(0, 200));
	check('its provenance records that the key came from a file the person chose', chosen.ok && chosen.provenance.keyRoute === 'chosen',
		JSON.stringify(chosen.provenance));
	const chosenMessage = typeof TeamPack.loadedMessage === 'function' ? TeamPack.loadedMessage(chosen) : '';
	check('its confirmation gives the publisher only as what the pack says',
		typeof COPY.loadedSupplied === 'function' && chosenMessage.startsWith(COPY.loadedSupplied('Example Organisation audit pack', 3, PUBLISHER))
		&& !chosenMessage.includes(`signed by ${PUBLISHER}`), chosenMessage);
	const code = createHash('sha256').update(Buffer.from(created.keyFile.keys[0].publicKey, 'base64')).digest('hex').slice(0, 24);
	check('the person was asked once to compare the full check code from the public key',
		chosen.ok && compared.length === 1 && compared[0] === code && created.keyId === code.slice(0, 16), JSON.stringify(compared));

	const chosenPage = boot(Object.assign({}, chosenStorage.store));
	const chosenLine = dialogLine(chosenPage);
	check('the Team page never says the pack was signed by the domain',
		chosenLine === COPY.inUse(3, false)
		&& !chosenPage.window.document.querySelector('.team-pack-overlay').textContent.includes(`signed by ${PUBLISHER}`), chosenLine);
	chosenPage.window.document.querySelector('.settings-close').click();
	const chosenExport = exportOf(chosenPage);
	check('the export records how the key was found', !!chosenExport && !!chosenExport.teamBundle && chosenExport.teamBundle.keyRoute === 'chosen',
		chosenExport && JSON.stringify(chosenExport.teamBundle));
	const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'fettle-workbench-audit-v1.schema.json'), 'utf8')).properties.teamBundle;
	check('the published audit schema allows the key route, and does not require it',
		!!schema.properties.keyRoute && JSON.stringify(schema.properties.keyRoute.enum) === '["chosen"]' && !schema.required.includes('keyRoute'));
	chosenPage.close();

	// ---- the publisher's own key file ----
	const fetchedStorage = memoryStorage();
	const fetched = await TeamPack.loadSignedPack(packBytes, { subtle, fetch: fetchOf(keyFileText), fettleVersion: '0.9.0', view, storage: fetchedStorage });
	check('a pack checked against the publisher\'s published key file records no chosen key route',
		fetched.ok && !('keyRoute' in fetched.provenance), JSON.stringify(fetched.provenance || fetched));
	const fetchedMessage = typeof TeamPack.loadedMessage === 'function' ? TeamPack.loadedMessage(fetched) : '';
	check('and its confirmation says it was signed by the domain', fetchedMessage.startsWith(COPY.loaded('Example Organisation audit pack', 3, PUBLISHER)), fetchedMessage);
	check('a stored record with an unknown key route is not a record',
		TeamBundle.normaliseProvenance(Object.assign({}, fetched.provenance, { keyRoute: 'guessed' })) === null);
	check('a record naming the publisher route is not one this Auditpad writes',
		TeamBundle.normaliseProvenance(Object.assign({}, fetched.provenance, { keyRoute: 'publisher' })) === null);

	// ---- a key listed as both current and revoked ----
	const entry = created.keyFile.keys[0];
	const conflicting = JSON.stringify(Object.assign({}, created.keyFile, { keys: [entry, Object.assign({}, entry, { status: 'revoked' })] }));
	const read = await TeamBundle.readKeyFile(subtle, conflicting);
	check('a key file listing one key as both current and revoked is refused, naming the key',
		!read.ok && read.errors.some(error => error.includes(entry.keyId) && /current/.test(error) && /revoked/.test(error)), JSON.stringify(read.errors || read));
	const conflicted = await TeamBundle.openSignedPack(packBytes, { subtle, fetch: fetchOf(conflicting), fettleVersion: '0.9.0' });
	check('a pack checked against it is not loaded, and the refusal gives the reason',
		!conflicted.ok && conflicted.code === 'key-file-invalid' && TeamPack.loadFailureMessage(conflicted).includes(entry.keyId), conflicted.ok ? 'loaded' : TeamPack.loadFailureMessage(conflicted));
	const revokedTwice = JSON.stringify(Object.assign({}, created.keyFile, {
		keys: [Object.assign({}, entry, { status: 'revoked' }), Object.assign({}, entry, { status: 'revoked' })],
	}));
	const twice = await TeamBundle.openSignedPack(packBytes, { subtle, fetch: fetchOf(revokedTwice), fettleVersion: '0.9.0' });
	check('a key listed as revoked more than once is refused as revoked', !twice.ok && twice.code === 'key-revoked', twice.code);
	const currentTwice = JSON.stringify(Object.assign({}, created.keyFile, { keys: [entry, entry] }));
	const same = await TeamBundle.openSignedPack(packBytes, { subtle, fetch: fetchOf(currentTwice), fettleVersion: '0.9.0' });
	check('a key listed twice as current still verifies', same.ok, same.code);

	// ---- a page that supplies its own organisation AI settings ----
	const aiPack = (await TeamBundle.signBundle(subtle, bundleBytes(4, { aiOrganisation: aiOrganisation('https://ai.pack.example/v1') }), signingKey)).text;
	const hostedStorage = memoryStorage();
	const hostedLoad = await TeamPack.loadSignedPack(new TextEncoder().encode(aiPack), {
		subtle, fetch: fetchOf(keyFileText), fettleVersion: '0.9.0', view, storage: hostedStorage, skipAiOrganisation: true,
	});
	check('a pack loads while the page supplies its own organisation AI settings, with its questions and without its AI settings',
		hostedLoad.ok && hostedLoad.aiSkipped === true && !('fettleAiOrganisationDocuments' in hostedStorage.store)
		&& JSON.parse(hostedStorage.store.fettleQuestionPackDocuments || '[]')[0].id === 'example-organisation', JSON.stringify(hostedStorage.store).slice(0, 300));
	const hostedMessage = hostedLoad.ok ? TeamPack.loadedMessage(hostedLoad) : '';
	check('its confirmation says the pack\'s AI settings were not used',
		typeof COPY.loadedAiByHost === 'string' && hostedMessage.includes(COPY.loadedAiByHost) && !hostedMessage.includes('ai.pack.example'), hostedMessage);
	const hosted = boot(Object.assign({}, hostedStorage.store), window => {
		window.FettleAiOrganisation = aiOrganisation('https://ai.example.org/v1');
	});
	openSettingsPage(hosted.window.document, 'organisation');
	hosted.window.document.querySelector('.team-pack-overlay [data-act="load"]').click();
	const refusal = hosted.window.document.querySelector('.team-pack-overlay .team-pack-failure');
	check('loading a pack is not refused while the page supplies its own organisation AI settings',
		!!refusal && refusal.hidden, refusal && refusal.textContent);
	hosted.window.document.querySelector('.settings-close').click();
	check('the pack\'s questions run on that page',
		hosted.window.document.body.textContent.includes('Does every field carry a visible label in the house wording?'));
	const hostedExport = exportOf(hosted);
	check('and the export names the pack', !!hostedExport && !!hostedExport.teamBundle && hostedExport.teamBundle.revision === 4,
		hostedExport && JSON.stringify(hostedExport.teamBundle));
	hosted.close();

	// ---- a key file the person chose, and a pack that sets an AI service ----
	// Such a key proves only that its holder signed the pack, so the pack's
	// AI service is used only once the person agrees to that host.
	const chosenAiPack = new TextEncoder().encode((await TeamBundle.signBundle(subtle,
		bundleBytes(5, { aiOrganisation: aiOrganisation('https://ai.chosen.example/v1') }), signingKey)).text);
	const asked = [];
	const declinedStorage = memoryStorage();
	const declined = await TeamPack.loadSignedPack(chosenAiPack, {
		subtle, keyFile: keyFileText, fettleVersion: '0.9.0', view, storage: declinedStorage, confirmCode,
		confirmAiService: host => { asked.push(host); return false; },
	});
	check('a pack checked against a chosen key file asks before it sets an AI service, naming that service\'s host',
		JSON.stringify(asked) === '["ai.chosen.example"]', JSON.stringify(asked));
	check('declined, the pack is not loaded and nothing is stored',
		!declined.ok && declined.code === 'ai-service-declined' && declined.host === 'ai.chosen.example'
		&& Object.keys(declinedStorage.store).length === 0, JSON.stringify(declinedStorage.store).slice(0, 200));
	const unaskedStorage = memoryStorage();
	const unasked = await TeamPack.loadSignedPack(chosenAiPack, { subtle, keyFile: keyFileText, fettleVersion: '0.9.0', view, storage: unaskedStorage, confirmCode });
	check('with no way to ask, the pack is not loaded and nothing is stored',
		!unasked.ok && unasked.code === 'ai-service-declined' && Object.keys(unaskedStorage.store).length === 0, unasked.ok ? 'loaded' : unasked.code);
	const agreedStorage = memoryStorage();
	const agreed = await TeamPack.loadSignedPack(chosenAiPack, {
		subtle, keyFile: keyFileText, fettleVersion: '0.9.0', view, storage: agreedStorage, confirmCode, confirmAiService: async () => true,
	});
	check('agreed, the pack loads with its AI service',
		agreed.ok && JSON.parse(agreedStorage.store.fettleAiOrganisationDocuments || '[]')[0].service.baseUrl === 'https://ai.chosen.example/v1',
		agreed.ok ? JSON.stringify(agreedStorage.store).slice(0, 200) : agreed.code);
	const publisherAsked = [];
	const publisherRoute = await TeamPack.loadSignedPack(new TextEncoder().encode(aiPack), {
		subtle, fetch: fetchOf(keyFileText), fettleVersion: '0.9.0', view, storage: memoryStorage(),
		confirmAiService: host => { publisherAsked.push(host); return false; },
	});
	check('a pack checked against the publisher\'s published key file sets its AI service without asking',
		publisherRoute.ok && publisherAsked.length === 0, publisherRoute.ok ? JSON.stringify(publisherAsked) : publisherRoute.code);

	// The dialog's own route: the host's confirmation dialog asks, and the
	// pack is stored in neither the tab nor the browser until it agrees.
	const hostWindow = Object.assign({}, view, { crypto: { subtle }, sessionStorage: memoryStorage(), localStorage: memoryStorage() });
	const questions = [];
	const queued = [];
	const dialogHost = answer => ({
		window: hostWindow,
		fettleVersion: '0.9.0',
		confirmCode,
		confirm: options => { questions.push(options); return Promise.resolve(answer); },
		queueSessionMessage: message => queued.push(message),
	});
	const dialogDeclined = await TeamPack.loadForHost(dialogHost(false), chosenAiPack, keyFileText);
	check('loading from the dialog asks through the host\'s confirmation dialog, naming the host',
		questions.length === 1 && JSON.stringify(questions[0]).includes('ai.chosen.example'), JSON.stringify(questions));
	check('declined there, nothing is stored in the tab or the browser and no confirmation is queued',
		!dialogDeclined.ok && Object.keys(hostWindow.sessionStorage.store).length === 0
		&& Object.keys(hostWindow.localStorage.store).length === 0 && queued.length === 0,
		JSON.stringify({ code: dialogDeclined.code, queued: queued.length }));
	const dialogAgreed = await TeamPack.loadForHost(dialogHost(true), chosenAiPack, keyFileText);
	check('agreed there, the pack is kept in the browser with its AI service',
		dialogAgreed.ok && questions.length === 2 && queued.length === 1
		&& JSON.parse(hostWindow.localStorage.store.fettleAiOrganisationDocuments || '[]').length === 1,
		dialogAgreed.ok ? JSON.stringify(Object.keys(hostWindow.localStorage.store)) : dialogAgreed.code);

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll key trust checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
