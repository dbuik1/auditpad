'use strict';

/* Focused smoke: the signed organisation pack on the panel's
   Settings › Organisation page.

   why-test: security – the panel must store nothing from a pack that fails
   its signature, must name both revisions when a revision does not rise,
   and must leave the AI settings to managed policy where one is set.

   Drives the real sidepanel.html and sidepanel.js in jsdom behind a small
   chrome.* stub, with Node's WebCrypto and a stubbed fetch serving the
   invented publisher's key file. Proves:
   - the one import action takes a signed pack: the card names the pack,
     its revision and its publisher, the status line confirms what changed
     and names the next step, the pack's question wording reaches the
     guided audit, and the AI page names the signed pack as the source;
   - a lower revision from the same publisher is put to the person first,
     with Cancel focused: Cancel stores nothing, and once agreed it loads
     and the confirmation opens with both revisions;
   - a changed byte is refused with the publisher's remedy, and storage is
     unchanged;
   - when the website is unreachable, the remembered key can verify the
     pack. A pack setting an AI service still asks before it loads, then
     names the key id and how the signature was checked;
   - Remove takes the pack, its questions and its AI settings away;
   - with managed policy set, the pack loads but the AI settings stay the
     policy's, and the card and confirmation say so;
   - with the pack's service in force and no key held, the AI page asks
     only for the key;
   - focus stays on the import control after a key-file load and after a
     plain pack is removed;
   - a stored pack's card names no refusal while the first policy read is
     open, and redraws once it settles.

   Run: node extension/tests/smoke_panel_organisation_pack.js   (requires jsdom at the repo root) */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const fixture = require('./helpers/signed-pack-fixture.js');

const ROOT = path.join(__dirname, '..');
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const PAGE = 'https://example.test/';
const KEY_FILE_URL = 'https://example.org/.well-known/auditpad-keys.json';
const t = (key, params) => ScannerContent.text(key, params);
const { PUBLISHER, PACK_NAME } = fixture;
const AI = fixture.aiOrganisation();
const AI_HOST = new URL(AI.service.baseUrl).host;
const loadedLine = revision => t('pack.signed.loaded', { name: PACK_NAME, revision, publisher: PUBLISHER });
const packTitle = revision => t('pack.signed.title', { name: PACK_NAME, revision });
const packSource = t('ai.panel.organisation.sourcePack', { name: AI.name, revision: AI.revision });
const ownSource = t('ai.panel.organisation.sourceOwn');
const setsAi = t('pack.signed.setsAi', { host: AI_HOST });

// Waits on the condition itself, never on a fixed delay; gives up after
// three seconds so a broken flow fails rather than hangs.
async function until(condition) {
	const deadline = Date.now() + 3000;
	while (Date.now() < deadline) {
		if (condition()) return true;
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	return condition();
}

function boot(options) {
	const opts = options || {};
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', (err && err.stack) || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
	const storage = Object.assign({}, opts.storage);
	const sessionStore = {};
	const listeners = [];
	const net = { keyFileText: opts.keyFileText || '', online: true, requests: [] };
	window.chrome = {
		storage: {
			local: {
				get: keys => {
					const out = {};
					(keys == null ? Object.keys(storage) : (Array.isArray(keys) ? keys : [keys])).forEach(k => { if (k in storage) out[k] = storage[k]; });
					return Promise.resolve(out);
				},
				set: obj => { Object.keys(obj).forEach(k => { storage[k] = JSON.parse(JSON.stringify(obj[k])); }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			},
			session: {
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in sessionStore) out[k] = sessionStore[k]; }); return Promise.resolve(out); },
				set: obj => { Object.assign(sessionStore, obj); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete sessionStore[k]; }); return Promise.resolve(); },
			},
			// `managedGate` holds the managed-policy read open until the smoke
			// resolves it, as a slow first read does in the browser.
			managed: opts.managed || opts.managedGate ? { get: () => Promise.resolve(opts.managedGate).then(() => Object.assign({}, opts.managed)) } : undefined,
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			getManifest: () => ({ version: '0.9.0' }),
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: PAGE, title: 'Example' } });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 9 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	window.fetch = async url => {
		net.requests.push(String(url));
		if (!net.online || String(url) !== KEY_FILE_URL) throw new Error('offline');
		return { ok: true, status: 200, text: async () => net.keyFileText };
	};
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	const byId = id => window.document.getElementById(id);
	const text = id => ((byId(id) && byId(id).textContent) || '').replace(/\s+/g, ' ').trim();
	function choose(inputId, fileText) {
		const input = byId(inputId);
		const file = new window.File([fileText], 'chosen.json', { type: 'application/json' });
		Object.defineProperty(input, 'files', { value: [file], configurable: true });
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
	}
	return { window, byId, text, storage, net, choose };
}

(async () => {
	console.log('The signed organisation pack on Settings › Organisation');
	const publisher = await fixture.publisher();
	const revision5 = await publisher.sign({ revision: 5, aiOrganisation: fixture.aiOrganisation() });
	const revision3 = await publisher.sign({ revision: 3 });
	// The record the first case stores for revision 5, reused as stored state.
	let storedWithAi = null;

	// ---- Load, revision warning, refusal, chosen key file, Remove ----
	{
		const panel = boot({ keyFileText: publisher.keyFileText });
		await until(() => panel.text('question-pack-import-btn') !== '');
		panel.byId('settings-btn').click();
		await until(() => panel.text('question-pack-state') !== '');
		const importButton = panel.byId('question-pack-import-btn');
		check('with no pack, the import is the page\'s one primary action',
			importButton.classList.contains('btn-primary') && panel.byId('settings-part-packs').querySelectorAll('.btn-primary').length === 1);
		check('the key file button stays hidden until it is needed', panel.byId('organisation-key-file-btn').hidden === true);

		panel.choose('question-pack-input', revision5);
		await until(() => panel.text('question-pack-status').startsWith(loadedLine(5)));
		const loaded = panel.text('question-pack-status');
		console.log(`  status: ${loaded}`);
		check('the confirmation names the pack, revision and publisher',
			loaded.startsWith(loadedLine(5)), loaded);
		check('the confirmation says what changed and names the next step',
			loaded.includes(t('pack.signed.loadedQuestions'))
			&& loaded.includes(t('pack.signed.loadedAiService', { host: AI_HOST }))
			&& loaded.endsWith(t('pack.signed.loadedAiKeyNeeded', { host: AI_HOST })), loaded);
		check('the key file came from the publisher\'s own domain', panel.net.requests.includes(KEY_FILE_URL));
		const card = panel.text('question-pack-state');
		console.log(`  card: ${card}`);
		check('the card names the pack, its revision and its publisher',
			card.includes(packTitle(5)) && card.includes(t('pack.signed.signedBy', { publisher: PUBLISHER })) && card.includes(setsAi), card);
		check('Remove is offered and the import becomes secondary',
			panel.byId('question-pack-remove-btn').hidden === false && importButton.classList.contains('btn-secondary'));
		const stored = panel.storage.organisationPack;
		check('the pack is stored with its provenance, questions and AI settings',
			!!stored && stored.provenance.revision === 5 && stored.provenance.publisher === 'example.org'
			&& stored.questionPacks.length === 1 && stored.aiOrganisation.id === 'example-organisation' && !('questionPack' in panel.storage));
		const applied = panel.window.ScannerGuided.appliedQuestionPacks();
		check('the pack\'s question pack is applied', applied.ok && applied.packs.some(pack => pack.id === 'example-organisation'), JSON.stringify(applied));
		check('the pack\'s wording reaches the guided audit',
			panel.window.ScannerGuided.questionById('q-p2-visible-labels').config.text === fixture.REWORDED);
		const source = panel.text('ai-settings-source');
		console.log(`  AI source: ${source}`);
		check('the AI page names the signed pack as the source',
			source === packSource, source);
		const aiState = panel.text('ai-state');
		console.log(`  AI state: ${aiState}`);
		check('with the service set by the pack and no key held, the AI page asks only for the key',
			aiState.includes(t('ai.panel.organisation.keyToEnter', { host: AI_HOST }))
			&& !aiState.includes('Enter a service address'), aiState);
		storedWithAi = JSON.parse(JSON.stringify(panel.storage.organisationPack));

		panel.choose('question-pack-input', revision3);
		await until(() => panel.byId('organisation-pack-confirm').hidden === false);
		const asking = panel.text('organisation-pack-confirm-text');
		console.log(`  confirm: ${asking}`);
		check('a lower revision is put to the person before it loads, naming both revisions, with Cancel focused',
			asking.includes(t('pack.signed.confirmOlder', { revision: 3, installed: 5, publisher: PUBLISHER }))
			&& panel.window.document.activeElement === panel.byId('organisation-pack-confirm-no')
			&& panel.storage.organisationPack.provenance.revision === 5, asking);
		const beforeCancel = JSON.stringify(panel.storage);
		panel.byId('organisation-pack-confirm-no').click();
		await until(() => panel.byId('organisation-pack-confirm').hidden === true);
		const cancelled = panel.text('question-pack-status');
		console.log(`  status: ${cancelled}`);
		check('Cancel stores nothing, says so and names the next step',
			JSON.stringify(panel.storage) === beforeCancel && cancelled === t('pack.signed.cancelled', { publisher: PUBLISHER, control: t('pack.panel.replace') })
			&& panel.window.document.activeElement === importButton, cancelled);
		panel.choose('question-pack-input', revision3);
		await until(() => panel.byId('organisation-pack-confirm').hidden === false);
		panel.byId('organisation-pack-confirm-yes').click();
		const notRising = t('pack.signed.notRising', { revision: 3, installed: 5 });
		await until(() => panel.text('question-pack-status').startsWith(notRising));
		const lower = panel.text('question-pack-status');
		console.log(`  status: ${lower}`);
		check('a lower revision loads, and the confirmation opens with both revisions',
			lower.startsWith(notRising) && lower.includes(loadedLine(3)), lower);
		check('the lower revision is the one in use', panel.storage.organisationPack.provenance.revision === 3 && panel.text('question-pack-state').includes(packTitle(3)));
		check('a revision without AI settings returns the AI page to the auditor\'s own settings',
			panel.text('ai-settings-source') === ownSource, panel.text('ai-settings-source'));

		const envelope = JSON.parse(revision5);
		const bytes = Buffer.from(envelope.bundle, 'base64');
		bytes[bytes.indexOf('Example'.charCodeAt(0))] = 'F'.charCodeAt(0);
		envelope.bundle = bytes.toString('base64');
		const before = JSON.stringify(panel.storage);
		panel.choose('question-pack-input', JSON.stringify(envelope));
		const tamperedLine = t('pack.signed.tampered', { publisher: PUBLISHER });
		await until(() => panel.text('question-pack-status') === tamperedLine);
		const tampered = panel.text('question-pack-status');
		console.log(`  status: ${tampered}`);
		check('a changed byte is refused with the publisher\'s remedy',
			tampered === tamperedLine
			&& panel.byId('question-pack-status').classList.contains('is-error'), tampered);
		check('a refused pack leaves storage unchanged', JSON.stringify(panel.storage) === before);

		panel.net.online = false;
		panel.choose('question-pack-input', revision5);
		const unverified = panel.byId('organisation-pack-trust');
		await until(() => !unverified.hidden && unverified.querySelector('[data-trust="yes"]'));
		check('an unreachable website asks before the remembered key is used, and needs no key file',
			panel.byId('organisation-key-file-btn').hidden
			&& unverified.textContent.includes(panel.window.WorkbenchPackTrust.COPY.warningHeading)
			&& panel.storage.organisationPack.provenance.revision === 3, unverified.textContent);
		unverified.querySelector('[data-trust="yes"]').click();
		await until(() => panel.byId('organisation-pack-confirm').hidden === false);
		const aiAsking = panel.text('organisation-pack-confirm-text');
		console.log(`  confirm: ${aiAsking}`);
		check('a pack checked with a remembered key asks before it sets its AI service, naming the host',
			aiAsking.includes('ai.example.org') && panel.storage.organisationPack.provenance.revision === 3
			&& panel.window.document.activeElement === panel.byId('organisation-pack-confirm-no'), aiAsking);
		panel.byId('organisation-pack-confirm-yes').click();
		const suppliedLine = t('pack.signed.loadedSupplied', { name: PACK_NAME, revision: 5, publisher: PUBLISHER });
		await until(() => panel.text('question-pack-status').startsWith(suppliedLine));
		const supplied = panel.text('question-pack-status');
		console.log(`  status: ${supplied}`);
		check('a pack checked with a remembered key names how the signature was checked',
			supplied.startsWith(suppliedLine)
			&& panel.text('question-pack-state').includes(t('pack.signed.signedBySupplied', { publisher: PUBLISHER }))
			&& panel.storage.organisationPack.provenance.keyRoute === 'chosen'
			&& panel.byId('organisation-key-file-btn').hidden === true, supplied);
		check('the confirmation names the key id, so it can be checked with the publisher another way',
			supplied.includes(panel.storage.organisationPack.provenance.keyId), supplied);
		check('after a pack loads through the remembered key, focus stays in Settings on the import control',
			panel.window.document.activeElement === importButton, panel.window.document.activeElement && panel.window.document.activeElement.id);

		panel.byId('question-pack-remove-btn').click();
		const removedLine = t('pack.signed.removed', { name: PACK_NAME });
		await until(() => panel.text('question-pack-status').startsWith(removedLine));
		const removed = panel.text('question-pack-status');
		console.log(`  status: ${removed}`);
		check('Remove names the pack and what applies now',
			removed === `${removedLine} ${t('pack.signed.removedAi')}`, removed);
		check('Remove clears the stored pack, its questions and its AI settings',
			!('organisationPack' in panel.storage)
			&& !panel.window.ScannerGuided.appliedQuestionPacks().packs.length
			&& panel.text('ai-settings-source') === ownSource
			&& panel.byId('question-pack-import-btn').classList.contains('btn-primary'));

		panel.choose('question-pack-input', JSON.stringify(fixture.questionPack()));
		await until(() => 'questionPack' in panel.storage && panel.byId('question-pack-remove-btn').hidden === false);
		const plainLoaded = panel.text('question-pack-status');
		panel.byId('question-pack-remove-btn').focus();
		panel.byId('question-pack-remove-btn').click();
		await until(() => !('questionPack' in panel.storage) && panel.text('question-pack-status') !== plainLoaded);
		check('after the only pack is removed in solo mode, focus moves to the team setting',
			panel.window.document.activeElement === panel.byId('set-team') && panel.byId('settings-group-organisation').hidden,
			panel.window.document.activeElement && panel.window.document.activeElement.id);
		const afterRemoval = JSON.parse(panel.storage.a11yPackKeys)[PUBLISHER];
		check('Remove forgets the confirmed key and keeps that the website has answered',
			afterRemoval.publicKey === null && afterRemoval.siteSeen === true, JSON.stringify(afterRemoval));

		const keyButton = panel.byId('organisation-key-file-btn');
		const trust = panel.byId('organisation-pack-trust');
		panel.choose('question-pack-input', revision5);
		await until(() => !keyButton.hidden);
		panel.choose('question-pack-input', 'not a pack');
		await until(() => panel.text('question-pack-status') === t('pack.panel.unreadable'));
		check('another file takes the first pack\'s key file button away', keyButton.hidden);
		panel.choose('question-pack-input', revision5);
		await until(() => !keyButton.hidden);
		panel.choose('organisation-key-file-input', publisher.keyFileText);
		await until(() => !trust.hidden && trust.querySelector('code'));
		check('a chosen key file is used only once its check code is agreed',
			trust.querySelector('code').textContent.replace(/\s/g, '').length === 24 && !('organisationPack' in panel.storage));
		trust.querySelector('[data-trust="yes"]').click();
		await until(() => !panel.byId('organisation-pack-confirm').hidden);
		panel.byId('organisation-pack-confirm-yes').click();
		await until(() => panel.text('question-pack-status').startsWith(suppliedLine));
		check('the agreed key is kept with the pack', PUBLISHER in JSON.parse(panel.storage.a11yPackKeys)
			&& panel.storage.organisationPack.provenance.revision === 5);
		panel.window.close();
	}

	// ---- A stored pack while the first policy read is slow ----
	{
		let release = null;
		const managedGate = new Promise(resolve => { release = resolve; });
		const panel = boot({ keyFileText: publisher.keyFileText, storage: { organisationPack: storedWithAi }, managedGate });
		await until(() => panel.text('question-pack-import-btn') !== '');
		panel.byId('settings-btn').click();
		await until(() => panel.text('question-pack-state').includes(packTitle(5)));
		const waiting = panel.text('question-pack-state');
		console.log(`  card while the policy read is open: ${waiting}`);
		check('until the policy read settles, the card does not say the pack\'s AI settings were refused',
			!waiting.includes('The pack’s AI settings were not used'), waiting);
		release();
		await until(() => panel.text('ai-settings-source') === packSource);
		await until(() => panel.text('question-pack-state').includes(setsAi));
		const settled = panel.text('question-pack-state');
		console.log(`  card once the read settles: ${settled}`);
		check('once the read settles, the open card says the pack sets the AI service, as the AI page does',
			settled.includes(setsAi) && !settled.includes('The pack’s AI settings were not used')
			&& panel.text('ai-settings-source') === packSource, settled);
		panel.window.close();
	}

	// ---- Managed policy keeps the AI settings ----
	{
		const policy = Object.assign(fixture.aiOrganisation(), { id: 'example-policy', name: 'Example policy', revision: 9 });
		const panel = boot({ keyFileText: publisher.keyFileText, managed: { [ScannerAiScanner.MANAGED_POLICY_NAME]: JSON.stringify(policy) } });
		await until(() => panel.text('question-pack-import-btn') !== '');
		panel.byId('settings-btn').click();
		const managedSource = t('ai.panel.organisation.sourceManaged', { name: policy.name, revision: policy.revision });
		await until(() => panel.text('ai-settings-source') === managedSource);
		panel.choose('question-pack-input', revision5);
		await until(() => panel.text('question-pack-status').startsWith(loadedLine(5)));
		const status = panel.text('question-pack-status');
		console.log(`  status: ${status}`);
		check('with managed policy set, the confirmation says the policy keeps the AI settings',
			status.includes(t('pack.signed.aiByPolicy')) && !status.includes('AI features now use'), status);
		check('the card says the same', panel.text('question-pack-state').includes(t('pack.signed.aiByPolicy')));
		check('the AI page still names the managed policy',
			panel.text('ai-settings-source') === managedSource, panel.text('ai-settings-source'));
		check('the pack\'s questions still apply', panel.window.ScannerGuided.questionById('q-p2-visible-labels').config.text === fixture.REWORDED);
		panel.window.close();
	}

	// ---- A sample import composes on top of the signed pack ----
	{
		// The signed pack adds a check; a Workbench audit's own layer rewords
		// it, so that layer composes only on top of the pack's.
		const ADDED = 'qx-exampleorg-plain-language';
		const AUDIT_WORDING = 'Is the page free of jargon the audit names?';
		const organisation = fixture.questionPack();
		organisation.operations.push({ op: 'add', section: 'p5-compliance', after: 'q-p5-help-section', question: { id: ADDED, text: 'Is the page free of jargon?', failOn: 'no' } });
		const audit = { schema: 'fettle-question-pack', schemaVersion: 1, layer: 'audit', id: 'example-audit', version: 1, operations: [{ op: 'reword', questionId: ADDED, text: AUDIT_WORDING }] };
		const signed = await publisher.sign({ revision: 7, questionPacks: [organisation] });
		const workbenchExport = {
			projectDetails: {}, checklist: {},
			samplePages: [{ url: 'https://example.test/one' }],
			questionPacks: {
				packs: [{ layer: 'audit', id: 'example-audit', version: 1, operationCount: 1 }],
				removedQuestionIds: [], addedQuestionIds: [], rewordedQuestionIds: [ADDED],
				documents: [audit],
			},
		};
		const panel = boot({ keyFileText: publisher.keyFileText });
		await until(() => panel.text('question-pack-import-btn') !== '');
		panel.byId('settings-btn').click();
		panel.choose('question-pack-input', signed);
		await until(() => panel.text('question-pack-status').startsWith(loadedLine(7)));
		panel.choose('import-plan-input', JSON.stringify(workbenchExport));
		await until(() => !!(panel.storage.session && (panel.storage.session.samplePlan || []).length));
		const stored = panel.storage.session || {};
		check('an audit layer that builds on the signed pack is kept with the sample',
			Array.isArray(stored.questionPackDocuments) && stored.questionPackDocuments.length === 1, JSON.stringify(stored.questionPackDocuments));
		const added = panel.window.ScannerGuided.questionById(ADDED);
		check('the guided audit keeps the pack\'s added check in the audit\'s wording',
			!!added && added.config.text === AUDIT_WORDING, JSON.stringify(added && added.config));
		check('the pack\'s own wording still applies',
			panel.window.ScannerGuided.questionById('q-p2-visible-labels').config.text === fixture.REWORDED);
		panel.window.close();
	}

	// ---- A pack whose AI settings are refused ----
	{
		// This device already used the override at a higher version, so the
		// pack's AI document is refused and nothing may claim it applies.
		const task = 'Write one short instruction to the web team that starts with a verb, about the rule and its help text. Reply with recommendation, verb, uncertain and evidence_quote.';
		const older = Object.assign(fixture.aiOrganisation(), {
			promptOverrides: [{ id: 'example-recommendations', version: 2, feature: ScannerAiScanner.FEATURES.RECOMMENDATION_DRAFT, task }],
		});
		const signed = await publisher.sign({ revision: 6, aiOrganisation: older });
		const panel = boot({ keyFileText: publisher.keyFileText, storage: { aiPromptVersionsSeen: { 'example-recommendations': { version: 4 } } } });
		await until(() => panel.text('question-pack-import-btn') !== '');
		panel.byId('settings-btn').click();
		panel.choose('question-pack-input', signed);
		await until(() => panel.text('question-pack-status').startsWith(loadedLine(6)));
		const status = panel.text('question-pack-status');
		console.log(`  status: ${status}`);
		check('a refused AI document is not confirmed as in use',
			!status.includes('AI features now use') && status.includes(t('pack.signed.aiRefused')), status);
		check('the card does not claim the pack sets the AI service',
			!panel.text('question-pack-state').includes('Sets the AI service') && panel.text('question-pack-state').includes(t('pack.signed.aiRefused')));
		const [refusedLead] = t('ai.panel.organisation.refusedPack', { reasons: '\u0000' }).split('\u0000');
		check('the AI page names the refusal', panel.text('ai-settings-source').startsWith(refusedLead), panel.text('ai-settings-source'));
		panel.window.close();
	}

	if (failures) {
		console.error(`FAILED (${failures})`);
		process.exit(1);
	}
	console.log('All signed organisation pack panel checks passed.');
	process.exit(0);
})();
