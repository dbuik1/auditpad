/* Focused smoke – what a signed organisation pack leaves in this browser,
   and what of it travels in an audit export.

   Signs an invented pack carrying all four kinds of document and a Word
   template, loads it through the Organisation pack module, then boots the
   real Workbench on what the load stored and exports. Proves:
   - the pack's Word template passes the same check as a template the
     person chooses (WorkbenchGenerate.keepTemplate, the one path both
     take), is kept in the template store with the mapping that check
     gives, and is refused whole – with nothing stored – when it fails it;
   - the export records the pack in one teamBundle record of exactly six
     fields: publisher, revision, SHA-256 digest, signing key id, source
     and import time;
   - the export keeps the question pack documents it already carries, and
     carries no profile document, writing style, report format or Word
     template, and not the pack's name;
   - no record is exported when no signed pack is in use, or when the page
     supplies its own documents;
   - importing an exported audit drops the record, as it drops the other
     export-only records;
   - the pack this browser keeps reaches a new tab under every key the
     pack module writes, and leaves a tab under each of them once removed;
   - the team gate's unlock removes the stored record with the documents
     it described (the pack editor's Apply is checked in
     tests/js/smoke_pack_editor.js).

   Run: node tests/js/smoke_team_pack_export.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto, createHash } = require('crypto');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { engineWindow } = require('./helpers/word-engine');
const templates = require('./helpers/invented-templates');
const { inventedReportKitDocument } = require('./helpers/invented-report-kit');
const { stripJsComments } = require('./helpers/source-text');
const { openSettingsPage } = require('./helpers/settings-pages');
const { openFile, appDialog } = require('./helpers/open-file');

const ROOT = path.join(__dirname, '..', '..');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const FettleReportContent = require(path.join(ROOT, 'app', 'report-content-contract.js'));

const subtle = webcrypto.subtle;
let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

const STYLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'org-style-invented.json'), 'utf8'));
const KIT = inventedReportKitDocument();
const TEMPLATE_BYTES = templates.houseTemplate();
const TEMPLATE_NAME = 'example-organisation-house.dotx';
const questionPack = {
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation',
	version: 4,
	operations: [
		{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' },
	],
};
const profileLayer = {
	schema: 'fettle-profile',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation-profile',
	values: { accessibilityStatementReviewMonths: 7 },
};

function bundleBytes(overrides) {
	return new TextEncoder().encode(`${JSON.stringify(Object.assign({
		format: 'fettle-team-bundle',
		version: 2,
		name: 'Example Organisation audit pack',
		publisher: 'example.org',
		revision: 5,
		minFettleVersion: '0.9.0',
		questionPacks: [questionPack],
		profileLayers: [profileLayer],
		aiStyles: [STYLE],
		reportKits: [KIT],
		wordTemplate: { name: TEMPLATE_NAME, data: Buffer.from(TEMPLATE_BYTES).toString('base64') },
	}, overrides || {}), null, 2)}\n`);
}

function memoryStorage(initial) {
	const store = Object.assign({}, initial || {});
	return {
		store,
		getItem: key => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
		setItem: (key, value) => { store[key] = String(value); },
		removeItem: key => { delete store[key]; },
	};
}

function templateStore() {
	const puts = [];
	return { puts, put: async record => { puts.push(record); return true; } };
}

function pageView() {
	return engineWindow({ WorkbenchGenerate, WorkbenchQuestionPack, WorkbenchProfile, WorkbenchAiStyle, FettleReportContent });
}

const sha256 = bytes => createHash('sha256').update(Buffer.from(bytes)).digest('hex');

// A refusal built from a catalogue template around details the template
// check writes: the message keeps the template's text either side of them.
function fromTemplate(message, template) {
	const [head, tail] = template('\u0000').split('\u0000');
	return message.startsWith(head) && message.endsWith(tail) && message.length > head.length + tail.length;
}

// Every object in a document, however deep.
function objectsIn(node, found = []) {
	if (Array.isArray(node)) node.forEach(item => objectsIn(item, found));
	else if (node && typeof node === 'object') {
		found.push(node);
		Object.values(node).forEach(value => objectsIn(value, found));
	}
	return found;
}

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
	window.URL.createObjectURL = () => 'blob:team-pack-export-smoke';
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
	return { text: written, document: written ? JSON.parse(written) : null };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

(async () => {
	console.log('Signed organisation packs: the template store and the export');

	const created = await TeamBundle.createSigningKey(subtle, 'example.org');
	const signingKey = JSON.stringify(created.signingKey);
	const keyFile = JSON.stringify(created.keyFile);
	const signedText = (await TeamPack.signPackFile(pageView(), subtle, bundleBytes(), signingKey)).text;
	check('the dialog signs a pack carrying all four kinds of document and a Word template', typeof signedText === 'string');

	// ---- the Word template ----
	const view = pageView();
	const store = templateStore();
	const storage = memoryStorage();
	const loaded = await TeamPack.loadSignedPack(new TextEncoder().encode(signedText), {
		subtle, fetch: async () => ({ ok: true, status: 200, text: async () => keyFile }), fettleVersion: '0.9.0', source: 'file', view, store, storage, now: () => new Date('2026-10-27T11:30:00Z'),
	});
	check('the signed pack loads', loaded.ok, JSON.stringify(loaded).slice(0, 300));
	const chosen = await WorkbenchGenerate.keepTemplate(pageView(), null, { name: TEMPLATE_NAME, bytes: TEMPLATE_BYTES });
	const kept = store.puts[0];
	check('the pack\'s Word template is kept in the template store, byte for byte, under its own name',
		store.puts.length === 1 && kept.name === TEMPLATE_NAME && Buffer.from(kept.bytes).equals(Buffer.from(TEMPLATE_BYTES))
		&& loaded.template && loaded.template.kept === true);
	check('it passes the same check, with the same mapping, as the same template chosen by hand',
		chosen.ok && chosen.result.status === 'ready' && JSON.stringify(kept.mapping) === JSON.stringify(chosen.mapping));

	const next = await TeamBundle.signBundle(subtle, bundleBytes({ revision: 6 }), signingKey);
	const expected = { ...storage.store };
	const keyStore = require(path.join(ROOT, 'app', 'workbench-pack-trust.js')).KEYS_STORE;
	const history = JSON.parse(expected[keyStore]);
	history[loaded.provenance.publisher].lastListed = '2026-10-28';
	expected[keyStore] = JSON.stringify(history);
	const refusedWrite = await TeamPack.loadSignedPack(next.text, {
		subtle, fetch: async () => ({ ok: true, status: 200, text: async () => keyFile }),
		fettleVersion: '0.9.0', view, storage, now: () => new Date('2026-10-28T11:30:00Z'),
		store: { get: async () => kept, put: async () => false },
	});
	check('a valid template the store refuses leaves the earlier pack in force',
		!refusedWrite.ok && refusedWrite.code === 'not-stored' && JSON.stringify(storage.store) === JSON.stringify(expected));

	const broken = await TeamPack.signPackFile(pageView(), subtle, bundleBytes({ wordTemplate: { name: 'broken.docx', data: Buffer.from('not a Word file').toString('base64') } }), signingKey);
	check('a pack whose template fails the template check is not signed',
		broken.code === 'template' && fromTemplate(TeamPack.signFailureMessage(broken), TeamPack.COPY.templateNotSignable));
	const brokenEnvelope = await TeamBundle.signBundle(subtle, bundleBytes({ wordTemplate: { name: 'broken.docx', data: Buffer.from('not a Word file').toString('base64') } }), signingKey);
	const brokenStore = templateStore();
	const brokenStorage = memoryStorage({ fettleQuestionPackDocuments: '[]' });
	const refused = await TeamPack.loadSignedPack(new TextEncoder().encode(brokenEnvelope.text), {
		subtle, keyFile, fettleVersion: '0.9.0', view: pageView(), store: brokenStore, storage: brokenStorage,
	});
	check('a signed pack whose template fails the check is refused whole: nothing kept, nothing seeded',
		refused.code === 'template' && brokenStore.puts.length === 0
		&& JSON.stringify(brokenStorage.store) === '{"fettleQuestionPackDocuments":"[]"}'
		&& fromTemplate(TeamPack.loadFailureMessage(refused), details => TeamPack.COPY.templateRefused('example.org', details)));

	// ---- the export ----
	const seeded = Object.assign({}, storage.store);
	const booted = boot(seeded);
	const exported = exportOf(booted);
	const record = exported.document && exported.document.teamBundle;
	check('the export carries one teamBundle record of exactly six fields',
		!!record && Object.keys(record).join(',') === 'publisher,revision,sha256,keyId,source,importedAt', JSON.stringify(record));
	check('the record names the publisher, revision, digest, key, source and import time of the pack loaded',
		!!record && record.publisher === 'example.org' && record.revision === 5
		&& record.sha256 === sha256(bundleBytes()) && record.keyId === created.keyId
		&& record.source === 'file' && record.importedAt === '2026-10-27T11:30:00.000Z');
	check('the export keeps the question pack documents it already carries',
		!!exported.document && exported.document.questionPacks.documents.length === 1
		&& exported.document.questionPacks.documents[0].id === 'example-organisation');
	const objects = objectsIn(exported.document);
	check('the export carries no profile document and no profile value of the pack',
		!objects.some(object => object.schema === 'fettle-profile') && !/"accessibilityStatementReviewMonths":\s*7/.test(exported.text));
	check('the export carries no writing style',
		!objects.some(object => object.schema === 'fettle-ai-style') && !exported.text.includes(STYLE.description));
	check('the export carries no report format',
		!objects.some(object => object.schema === KIT.schema) && !exported.text.includes(KIT.contract.manual.areas[0].label));
	check('the export carries no Word template, by content or by name',
		!exported.text.includes(Buffer.from(TEMPLATE_BYTES).toString('base64').slice(0, 64)) && !exported.text.includes(TEMPLATE_NAME));
	check('the export does not carry the pack\'s name', !exported.text.includes('Example Organisation audit pack'));
	check('the record passes the published audit schema\'s shape',
		(() => {
			const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'fettle-workbench-audit-v1.schema.json'), 'utf8')).properties.teamBundle;
			return !!schema && schema.required.every(key => key in record) && schema.additionalProperties === false
				&& new RegExp(schema.properties.sha256.pattern).test(record.sha256);
		})());

	// The Team page names the pack in use.
	openSettingsPage(booted.window.document, 'organisation');
	const overlay = booted.window.document.querySelector('.team-pack-overlay');
	const line = overlay.querySelector('.team-pack-line');
	check('Settings › Team names the pack in use and its revision',
		!!line && line.textContent === TeamPack.COPY.inUse(5, false)
		&& line.closest('.settings-row').textContent.includes('Example Organisation audit pack'), line && line.textContent);
	const alone = overlay.querySelector('#team-working-with option[value="alone"]');
	check('while a pack is in use the page is set to a team, and working alone cannot be chosen',
		overlay.querySelector('#team-working-with').value === 'team' && alone.disabled);
	check('the page has at most one primary action, and keeps the tools few people need behind a closed disclosure',
		overlay.querySelectorAll('.btn-primary').length <= 1
		&& !!overlay.querySelector('details#team-pack-tools [data-act="sign"]')
		&& !overlay.querySelector('details#team-pack-tools').open);

	// ---- Settings pages: one window lists them all, in either mode ----
	{
		const doc = booted.window.document;
		const pages = () => Array.from(doc.querySelectorAll('[data-settings-tab]')).map(tab => `${tab.dataset.settingsTab}${tab.getAttribute('aria-selected') === 'true' ? '*' : ''}`).sort().join(',');
		const choose = id => doc.querySelector(`[data-settings-tab="${id}"]`).click();
		check('in Linear, Settings › Team lists every Settings page and marks itself current',
			pages() === 'ai,display,help,keyboard,report-presentation,screen,setup,statement,team*,version', pages());
		choose('screen');
		check('the Audit screen entry replaces Team with that page, under the one Settings heading',
			!!doc.getElementById('field-preset') && !doc.querySelector('.team-pack-overlay')
			&& doc.getElementById('settings-window-title').textContent === booted.window.WorkbenchCopy.settingsPages.heading
			&& pages() === 'ai,display,help,keyboard,report-presentation,screen*,setup,statement,team,version', pages());
		choose('team');
		check('the Team entry returns to Settings › Team',
			!doc.getElementById('field-preset') && !!doc.querySelector('.team-pack-overlay [data-act="load"]'));
		doc.querySelector('.settings-close').click();
		doc.getElementById('linear-workspace-settings-btn').click();
		check('Linear’s header Settings control opens on the page used last, with focus on its entry',
			!!doc.querySelector('.team-pack-overlay') && doc.activeElement.dataset.settingsTab === 'team');
		choose('screen');
		doc.querySelector('.settings-close').click();
		check('Close closes Settings from any page', !doc.querySelector('.settings-window'));
		doc.getElementById('tab-guided').click();
		const guidedSettings = doc.getElementById('settings-btn');
		check('in Guided, the header Settings control shows in place of Linear’s',
			!guidedSettings.hidden && doc.getElementById('linear-workspace-settings-btn').hidden);
		guidedSettings.click();
		check('Guided’s Settings lists the same pages as Linear’s',
			!!doc.getElementById('field-preset') && pages() === 'ai,display,help,keyboard,report-presentation,screen*,setup,statement,team,version', pages());
		choose('team');
		check('Guided’s Team entry opens Settings › Team',
			!!doc.querySelector('.team-pack-overlay [data-act="load"]'));
		doc.querySelector('.settings-close').click();
		doc.getElementById('tab-linear').click();
	}

	// ---- moving between Settings pages keeps a pack being built, and closing
	// Settings discards it ----
	{
		const doc = booted.window.document;
		const choose = id => doc.querySelector(`[data-settings-tab="${id}"]`).click();
		doc.getElementById('linear-workspace-settings-btn').click();
		choose('team');
		doc.querySelector('.team-pack-overlay [data-act="team-ai"]').click();
		for (let tries = 0; tries < 20 && !doc.getElementById('team-ai-address'); tries += 1) await settle();
		doc.getElementById('team-ai-address').value = 'https://ai.example.org/v1';
		choose('screen');
		choose('team');
		const address = doc.getElementById('team-ai-address');
		check('team AI settings being written survive a visit to Audit screen', !!address && address.value === 'https://ai.example.org/v1', address && address.value);
		doc.querySelector('.settings-close').click();
		doc.getElementById('linear-workspace-settings-btn').click();
		choose('team');
		check('and closes the unfinished team AI settings', !doc.getElementById('team-ai-address'));
		doc.querySelector('.settings-close').click();
	}

	// ---- importing drops the record ----
	const { window } = booted;
	await openFile(window, exported.text, { name: 'with-pack.json' });
	(await appDialog(window))?.querySelector('[data-act="confirm"]')?.click();
	for (let tries = 0; tries < 20; tries += 1) await settle();
	const storedAudit = JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}');
	check('importing an exported audit drops the teamBundle record with the other export-only records',
		Object.keys(storedAudit).length > 0 && !('teamBundle' in storedAudit) && !('questionPacks' in storedAudit), Object.keys(storedAudit).join(','));
	booted.close();

	// ---- no record without a signed pack ----
	const plain = boot({ fettleQuestionPackDocuments: seeded.fettleQuestionPackDocuments });
	const plainExport = exportOf(plain).document;
	check('without a signed pack the export carries no teamBundle record',
		!!plainExport && !('teamBundle' in plainExport) && plainExport.questionPacks.documents.length === 1);
	plain.close();
	const hosted = boot(seeded, window_ => { window_.FettleQuestionPackDocuments = [questionPack]; });
	const hostedExport = exportOf(hosted).document;
	check('when the page supplies its own documents the export names no signed pack',
		!!hostedExport && !('teamBundle' in hostedExport));
	hosted.close();

	// ---- the kept pack reaches every new tab whole ----
	// workbench-report-kits.js copies the kept pack into a new tab before
	// workbench-team-bundle.js loads, so it keeps its own list of the keys;
	// a key that list misses is a kind every new tab drops.
	const keptPackSource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-report-kits.js'), 'utf8');
	const runKeptPack = (session, local) => {
		const sandbox = { sessionStorage: session, localStorage: local, FettleReportKitDocuments: [] };
		sandbox.globalThis = sandbox;
		vm.runInNewContext(keptPackSource, sandbox);
	};
	const packKeys = Object.values(TeamBundle.SEED_KEYS).concat(TeamBundle.PROVENANCE_KEY);
	const keptLocal = memoryStorage(Object.fromEntries(packKeys.map(key =>
		[key, key === TeamBundle.PROVENANCE_KEY ? '{"kept":true}' : JSON.stringify([key])])));
	const newTab = memoryStorage();
	runKeptPack(newTab, keptLocal);
	const notCopied = packKeys.filter(key => newTab.store[key] !== keptLocal.store[key]);
	check('a new tab takes every key the pack module writes from the pack this browser keeps',
		!notCopied.length, notCopied.join(', '));
	const followingTab = memoryStorage(Object.assign({}, keptLocal.store));
	runKeptPack(followingTab, memoryStorage());
	const leftInTab = packKeys.filter(key => key in followingTab.store);
	check('a tab running the kept pack drops every key of it once the pack is removed',
		!leftInTab.length, leftInTab.join(', '));

	// ---- whatever replaces the pack's documents removes its record ----
	// The pack editor's Apply is driven in tests/js/smoke_pack_editor.js,
	// which checks the record goes with the question pack it replaces.
	// The gate's seeding runs on unlock with a passphrase and a fetched blob;
	// its own smoke (tests/js/smoke_team_gate.js) drives the routine and
	// checks the key goes. Here only the literal is confirmed, which that
	// smoke reaches through the same function.
	const gate = stripJsComments(fs.readFileSync(path.join(ROOT, 'team', 'index.html'), 'utf8'));
	check('the team gate\'s seeding names the record it removes', gate.includes("storage.removeItem('fettleTeamBundleProvenance')"));

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll signed pack export checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
