// Security smoke for the Scanner's file and folder open handlers.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { isDeepStrictEqual } = require('node:util');
const { functionSourceIn, stripJsComments } = require('../../tests/js/helpers/source-text.js');
const Trust = require('../../app/workbench-pack-trust.js');
const Bundle = require('../shared/workbench-team-bundle.js');
const Organisation = require('../shared/organisation-pack.js');
const QuestionPack = require('../shared/workbench-question-pack.js');
const Folder = require('../shared/workbench-pack-folder.js');
const AiScanner = require('../shared/ai-scanner.js');
const Copy = require('../shared/copy.js');
const Settings = require('../shared/settings-file.js');
const ScannerExport = require('../shared/export.js');
const fixture = require('./helpers/signed-pack-fixture.js');

const panelPath = path.join(__dirname, '../sidepanel/sidepanel.js');
const panel = stripJsComments(fs.readFileSync(panelPath, 'utf8'));
const handlers = [
	'handleQuestionPackFile', 'handleOrganisationKeyFile', 'applyPackFolderOffer',
	'loadSignedPack', 'storeSignedPack', 'signedPackQuestions', 'signedPackFailureMessage', 'signedPackLoadedMessage',
	'confirmSignedPack', 'cancelSignedPack', 'packRetryControlLabel', 'packFileActionLabel', 'focusPackRetryControl',
	'handleModalKeydown', 'closeSettingsModal', 'beginPackOpen', 'cancelPackOpen',
	'askPackKey', 'withPackStorageLock', 'savePackKeys', 'keysWithoutConfirmed', 'forgetPack', 'storedOrganisationPack',
].map(name => functionSourceIn(panel, name, true)).join('\n');
const pagehide = panel.match(/window\.addEventListener\('pagehide', cancelPackOpen\);/)?.[0] || '';

class Element extends EventTarget {
	constructor(doc, tag) {
		super();
		this.ownerDocument = doc;
		this.tagName = tag;
		this.children = [];
		this.attributes = {};
	}
	setAttribute(name, value) { this.attributes[name] = value; }
	get classList() { return { contains: name => (this.attributes.class || '').split(/\s+/).includes(name) }; }
	appendChild(child) { this.children.push(child); }
	replaceChildren(...children) { this.children = children; }
	cloneNode(deep) {
		const copy = this.ownerDocument.createElement(this.tagName);
		copy.attributes = { ...this.attributes };
		copy.text = this.text;
		if (deep) copy.children = this.children.map(child => child.cloneNode(true));
		return copy;
	}
	get textContent() { return this.text || this.children.map(child => child.textContent).join(' '); }
	set textContent(value) { this.text = value; }
	querySelector(selector) { return this.querySelectorAll(selector)[0]; }
	querySelectorAll(selector) {
		const matches = child => selector === child.tagName
			|| selector === '.' + child.attributes.class
			|| selector === '[data-trust="' + child.attributes['data-trust'] + '"]';
		return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
	}
	focus() { this.ownerDocument.activeElement = this; }
	click() { this.dispatchEvent(new Event('click')); }
}

function setup(initial = {}) {
	const data = structuredClone(initial);
	const writes = [];
	const fetches = [];
	const logs = [];
	const status = { text: '', error: false };
	const doc = { createElement: tag => new Element(doc, tag) };
	const elements = new Map();
	doc.getElementById = id => {
		if (!elements.has(id)) elements.set(id, doc.createElement('div'));
		return elements.get(id);
	};
	doc.querySelector = selector => doc.getElementById(selector.slice(1));
	const trust = doc.getElementById('organisation-pack-trust');
	trust.hidden = true;
	let website = null;
	let folder;
	let failWrite = false;
	let failRead = false;
	let settingsClosed = false;
	const overlay = doc.getElementById('settings-modal-overlay');
	const window = new EventTarget();
	const local = {
		async get(keys) {
			if (failRead) throw new Error('Storage read failed');
			return structuredClone(Object.fromEntries([keys].flat().map(key => [key, data[key]])));
		},
		async set(values) {
			if (failWrite) throw new Error('Storage write failed');
			writes.push(structuredClone(values));
			Object.assign(data, structuredClone(values));
		},
		async remove(key) { delete data[key]; },
	};
	const context = vm.createContext({
		$: doc.querySelector, document: doc, window, crypto: { subtle: fixture.subtle }, AbortController,
		chrome: { storage: { local }, runtime: { getManifest: () => ({ version: '0.10.0' }) } },
		navigator: { locks: { request: async (name, act) => act() } },
		WorkbenchPackTrust: Trust, WorkbenchPackFolder: Folder, ScannerOrganisationPack: Organisation, ScannerAiScanner: AiScanner,
		WorkbenchQuestionPack: QuestionPack,
		contentText: Copy.text, console: { log: value => logs.push(value), error: value => logs.push(value), warn: value => logs.push(value) },
		async fetch(url) {
			fetches.push(url);
			if (website === null) throw new Error('Offline');
			const [status, body] = website;
			return { status, ok: status === 200, text: async () => body };
		},
		FileReader: class { readAsText(text) { this.result = this.onload({ target: { result: text } }); readerDone = this.result; } },
		announceTo(selector, text, error = false) { Object.assign(status, { text, error }); },
		renderQuestionPackSettings() {
			doc.getElementById('organisation-key-file-btn').hidden = !context.pendingKey();
		},
		focusSettingsControl: node => node?.focus(),
		packDocumentName: pack => pack.id,
		closeModal() { overlay.hidden = true; settingsClosed = true; },
		releaseTutorialSettings() {},
		async signedPackAiChanged() {},
		async questionPackChanged() {},
		currentPackFolderHandle: async () => folder,
		focusPackFolderControl: id => doc.getElementById(id).focus(),
	});
	let readerDone;
	vm.runInContext(`
		let organisationPack = null, questionPack = null, organisationPendingPack = null, organisationPendingOrigin = null;
		let organisationPendingConfirm = null, packOpen = null, packRemovePending = false;
		let packFolder = { result: null }, packFolderSeq = 0, tutorialOpenedSettings = false;
		let aiOrganisation = { source: '' };
		const activeModalOverlay = $('#settings-modal-overlay');
		const modalDismissHandlers = new Map([[activeModalOverlay, closeSettingsModal]]);
		${handlers}
		${pagehide}
		function seed(pack, questions) { organisationPack = pack; questionPack = questions; }
		function pendingKey() { return organisationPendingPack; }
		function pendingConfirm() { return organisationPendingConfirm; }
		function offer(result) { packFolder.result = result; }
		function packFolderInstalled() { return organisationPack?.provenance || null; }
	`, context);
	context.seed(data.organisationPack || null, data.questionPack || null);
	const byId = doc.getElementById;
	return {
		data, status, writes, fetches, logs, trust, doc, byId,
		serve: (body, code = 200) => { website = [code, body]; },
		offline: () => { website = null; },
		failWrite: () => { failWrite = true; },
		failRead: () => { failRead = true; },
		startFile(text) {
			byId('question-pack-import-btn').focus();
			context.handleQuestionPackFile(text);
			return readerDone;
		},
		startKey(text) {
			context.handleOrganisationKeyFile(text);
			return readerDone;
		},
		folder(files) {
			folder = {
				async *values() {
					for (const { name, text } of files) yield { name, kind: 'file', getFile: async () => ({ size: text.length, text: async () => text }) };
				},
			};
			context.offer(Folder.survey(files, data.organisationPack?.provenance));
			byId('pack-folder-top-btn').focus();
			return context.applyPackFolderOffer();
		},
		press: action => trust.querySelector('[data-trust="' + action + '"]').click(),
		forget: key => context.forgetPack(() => local.remove(key)),
		escape: () => context.handleModalKeydown({ key: 'Escape', preventDefault() {} }),
		close: () => context.closeSettingsModal(),
		pagehide: () => window.dispatchEvent(new Event('pagehide')),
		isClosed: () => settingsClosed,
		pendingConfirm: context.pendingConfirm,
	};
}

async function heading(panel, expected) {
	for (let attempt = 0; attempt < 300 && panel.trust.hidden; attempt += 1) {
		await new Promise(resolve => setTimeout(resolve, 2));
	}
	assert.equal(panel.trust.hidden, false, 'the Scanner must ask on the pack card');
	assert.equal(panel.trust.querySelector('h4').textContent, expected);
	assert.equal(panel.doc.activeElement, panel.trust.querySelector('h4'));
}

function noChange(panel, before) {
	assert.ok(isDeepStrictEqual(panel.data, before), 'storage must be unchanged');
	assert.equal(panel.writes.length, 0);
}

// What the website said about its keys is kept even when the pack is refused.
function packUnchanged(panel, before) {
	const rest = ({ [Trust.KEYS_STORE]: keys, ...others }) => others;
	assert.ok(isDeepStrictEqual(rest(panel.data), rest(before)), 'the pack and settings must be unchanged');
	assert.ok(panel.writes.every(values => isDeepStrictEqual(Object.keys(values), [Trust.KEYS_STORE])));
}

async function acceptUnverified(panel, opening) {
	await heading(panel, Trust.COPY.warningHeading);
	panel.press('yes');
	await opening;
}

function remembered(panel,domain = fixture.PUBLISHER) {
	return JSON.parse(panel.data[Trust.KEYS_STORE] || '{}')[domain]?.publicKey;
}

async function main() {
	const publisher = await fixture.publisher();
	const replacement = await fixture.publisher();
	const other = await fixture.publisher('other.example.org');
	const publicKey = publisher.keyFile.keys[0].publicKey;
	const pack = await publisher.sign({ revision: 1 });
	const update = await publisher.sign({ revision: 2 });
	const changedKey = await replacement.sign({ revision: 3 });
	const otherPack = await other.sign();
	const plain = { questionPack: fixture.questionPack(), panelSettings: { guidanceDial: 'full' } };

	const first = setup(plain);
	await first.startFile(pack);
	assert.equal(first.byId('organisation-key-file-btn').hidden, false);
	const open = first.startKey(publisher.keyFileText);
	await heading(first, Trust.COPY.question);
	const expectedCode = await Trust.checkCodeFor(fixture.subtle, Bundle.decodeBase64(publicKey));
	assert.ok(first.trust.querySelector('code').textContent === Trust.grouped(expectedCode), 'the card shows the full check code');
	noChange(first, plain);
	first.press('yes');
	await open;
	assert.ok(remembered(first) === publicKey, 'stores the full confirmed key');
	assert.equal(first.data.organisationPack.provenance.revision, 1);
	assert.equal(first.data.questionPack ?? null, null);
	assert.equal(first.writes.length, 1);
	assert.deepEqual(first.data.panelSettings, plain.panelSettings);
	assert.equal(first.doc.activeElement, first.byId('question-pack-import-btn'));
	console.log('Pass. Manual key file asks on the card and stores the full key with the pack.');

	const later = setup(first.data);
	await acceptUnverified(later, later.startFile(update));
	assert.equal(later.trust.hidden, true);
	assert.equal(later.data.organisationPack.provenance.revision, 2);
	assert.ok(remembered(later) === publicKey, 'retains the same key');
	const online = setup(first.data);
	online.serve(publisher.keyFileText);
	await online.startFile(update);
	assert.equal(online.trust.hidden, true);
	assert.equal(online.data.organisationPack.provenance.revision, 2);
	console.log('Pass. A known key opens without a question when the website lists it, and asks when the website is unreachable.');

	for (const route of ['website', 'file', 'folder']) {
		const scan = setup(first.data);
		if (route === 'website') scan.serve(replacement.keyFileText);
		if (route === 'file') await scan.startFile(changedKey);
		const pending = route === 'website' ? scan.startFile(changedKey) : route === 'file' ? scan.startKey(replacement.keyFileText)
			: scan.folder([{ name: 'pack.json', text: changedKey }, { name: Bundle.KEY_FILE_NAME, text: replacement.keyFileText }]);
		await heading(scan, Trust.COPY.differentHeading);
		assert.equal(scan.trust.querySelector('[data-trust="check-new"]'), undefined);
		scan.press('keep');
		await pending;
		packUnchanged(scan, first.data);
		assert.ok(remembered(scan) === publicKey, 'keeps the confirmed key');
	}
	console.log('Pass. A different key is refused on the website, file and folder routes.');

	const workbench = setup();
	let showedReplacement = false;
	let workbenchKeys = first.data[Trust.KEYS_STORE];
	const review = Trust.open(changedKey, {
		subtle: fixture.subtle, fettleVersion: '0.10.0', inUse: first.data.organisationPack.provenance,
		fetch: async () => ({ status: 200, ok: true, text: async () => replacement.keyFileText }),
		storage: { getItem: () => workbenchKeys, setItem: (_key, value) => { workbenchKeys = value; } },
		confirmCode: details => {
			showedReplacement = details.different;
			workbench.trust.hidden = false;
			return Trust.askIn(workbench.trust)(details);
		},
	});
	await heading(workbench, Trust.COPY.differentHeading);
	workbench.press('check-new');
	await heading(workbench, Trust.COPY.question);
	workbench.press('yes');
	assert.ok(showedReplacement && (await review).ok, 'the Workbench can still review and accept a new key');
	console.log('Pass. Workbench still offers review of a replacement key.');

	const folderFiles = [{ name: 'pack.json', text: update }, { name: Bundle.KEY_FILE_NAME, text: publisher.keyFileText }];
	const folderScan = setup();
	const folderOpen = folderScan.folder(folderFiles);
	await heading(folderScan, Trust.COPY.question);
	noChange(folderScan, {});
	folderScan.press('yes');
	await folderOpen;
	assert.equal(folderScan.data.organisationPack.provenance.source, 'folder');
	assert.ok(remembered(folderScan) === publicKey, 'stores the full folder key');
	const folderLater = setup(first.data);
	await acceptUnverified(folderLater, folderLater.folder(folderFiles));
	assert.equal(folderLater.trust.hidden, true);
	assert.equal(folderLater.data.organisationPack.provenance.revision, 2);
	console.log('Pass. The folder uses its adjacent file and asks until the key is remembered.');

	for (const action of ['no', 'escape', 'close', 'pagehide', 'write failure']) {
		const scan = setup(plain);
		await scan.startFile(pack);
		const pending = scan.startKey(publisher.keyFileText);
		await heading(scan, Trust.COPY.question);
		if (action === 'no') scan.press(action);
		if (action === 'escape') scan.escape();
		if (action === 'close') scan.close();
		if (action === 'pagehide') scan.pagehide();
		if (action === 'write failure') { scan.failWrite(); scan.press('yes'); }
		await pending;
		noChange(scan, plain);
		assert.equal(scan.trust.hidden, true);
		assert.equal(scan.isClosed(), action === 'close');
		if (action !== 'close' && action !== 'pagehide') assert.equal(scan.doc.activeElement, scan.byId('question-pack-import-btn'));
	}
	const readFailure = setup(first.data);
	readFailure.failRead();
	await readFailure.startFile(update);
	noChange(readFailure, first.data);
	assert.equal(readFailure.status.error, true);
	const updateFailure = setup(first.data);
	updateFailure.failWrite();
	await acceptUnverified(updateFailure, updateFailure.startFile(update));
	noChange(updateFailure, first.data);
	const stale = setup(plain);
	await stale.startFile(pack);
	const staleOpen = stale.startKey(publisher.keyFileText);
	await heading(stale, Trust.COPY.question);
	Object.assign(stale.data, structuredClone(later.data));
	stale.press('yes');
	await staleOpen;
	noChange(stale, later.data);
	console.log('Pass. Refusal, Escape, closing and storage failures leave storage unchanged.');

	const revoked = structuredClone(publisher.keyFile);
	revoked.keys[0].status = 'revoked';
	for (const [code, answer] of [[200, JSON.stringify(revoked)], [200, replacement.keyFileText], [200, '{'], [403, '']]) {
		const scan = setup(first.data);
		scan.serve(answer, code);
		await scan.folder(folderFiles);
		packUnchanged(scan, first.data);
		assert.equal(scan.byId('organisation-key-file-btn').hidden, true);
		assert.deepEqual(scan.fetches, [Bundle.keyFileUrl(fixture.PUBLISHER)]);
	}
	const live = setup();
	live.serve(publisher.keyFileText);
	await live.folder([{ name: 'pack.json', text: update }, { name: Bundle.KEY_FILE_NAME, text: replacement.keyFileText }]);
	assert.equal(live.trust.hidden, true);
	assert.ok(remembered(live) === publicKey, 'stores the website key');
	const missing = setup();
	missing.serve('', 404);
	const missingOpen = missing.folder(folderFiles);
	await heading(missing, Trust.COPY.question);
	missing.press('no');
	await missingOpen;
	const wrongFile = setup();
	await wrongFile.startFile(pack);
	await wrongFile.startKey(replacement.keyFileText);
	noChange(wrongFile, {});
	assert.equal(wrongFile.byId('organisation-key-file-btn').hidden, false);
	const offlineRevoked = setup(first.data);
	await offlineRevoked.folder([{ name: 'pack.json', text: update }, { name: Bundle.KEY_FILE_NAME, text: JSON.stringify(revoked) }]);
	noChange(offlineRevoked, first.data);
	console.log('Pass. The website is final. An offline revoked or unlisted key cannot open a new pack.');

	const withdrawn = setup(first.data);
	withdrawn.serve(JSON.stringify(revoked));
	await withdrawn.startFile(update);
	assert.ok(JSON.parse(withdrawn.data[Trust.KEYS_STORE])[fixture.PUBLISHER].withdrawnKeys.length, 'a withdrawal is kept though the pack is refused');
	withdrawn.offline();
	await withdrawn.startFile(update);
	assert.equal(withdrawn.trust.hidden, true, 'a withdrawn key is never offered as a question');
	packUnchanged(withdrawn, first.data);
	await withdrawn.forget('organisationPack');
	assert.equal(withdrawn.data.organisationPack, undefined);
	const reopened = setup(withdrawn.data);
	await reopened.startFile(pack);
	if (!reopened.byId('organisation-key-file-btn').hidden) await reopened.startKey(publisher.keyFileText);
	assert.equal(reopened.trust.hidden, true);
	noChange(reopened, withdrawn.data);
	const unsaved = setup(first.data);
	unsaved.serve(JSON.stringify(revoked));
	unsaved.failWrite();
	await unsaved.startFile(update);
	noChange(unsaved, first.data);
	assert.ok(unsaved.status.error && unsaved.status.text.includes(Copy.text('pack.signed.withdrawalNotSaved', { publisher: fixture.PUBLISHER, control: Copy.text('pack.panel.replace') })),unsaved.status.text);
	console.log('Pass. A withdrawn key stays refused offline and after its pack is taken out, and a failed save is said.');

	const questions = JSON.stringify(fixture.questionPack());
	const swapped = setup(first.data);
	await swapped.startFile(questions);
	assert.equal(swapped.data.organisationPack, null);
	assert.ok(!remembered(swapped), 'a question pack taking the pack\'s place forgets its confirmed key');
	swapped.serve(replacement.keyFileText);
	await swapped.startFile(changedKey);
	assert.equal(swapped.trust.hidden, true);
	assert.equal(swapped.data.organisationPack.provenance.revision, 3);
	const swappedWithdrawn = setup(first.data);
	swappedWithdrawn.serve(JSON.stringify(revoked));
	await swappedWithdrawn.startFile(update);
	await swappedWithdrawn.startFile(questions);
	assert.ok(JSON.parse(swappedWithdrawn.data[Trust.KEYS_STORE])[fixture.PUBLISHER].withdrawnKeys.length, 'the withdrawal outlives the swap');
	console.log('Pass. A question pack in place of a signed pack forgets the confirmed key and keeps withdrawals.');

	const oldKeyAgain = await publisher.sign({ revision: 4 });
	const fromWebsite = setup();
	fromWebsite.serve(publisher.keyFileText);
	await fromWebsite.startFile(pack);
	assert.equal(fromWebsite.data.organisationPack.provenance.revision, 1);
	for (const [route, takeOut] of [
		['Remove', panel => panel.forget('organisationPack')],
		['a question pack', panel => panel.startFile(questions)],
	]) {
		const taken = setup(fromWebsite.data);
		await takeOut(taken);
		taken.serve(replacement.keyFileText);
		await taken.startFile(changedKey);
		assert.equal(taken.data.organisationPack.provenance.revision, 3, `${route}: the publisher's new key opens its pack`);
		assert.ok(JSON.parse(taken.data[Trust.KEYS_STORE])[fixture.PUBLISHER].withdrawnKeys.includes(publicKey),
			`${route}: the forgotten key is withdrawn once the website lists only another`);
		const offline = setup(taken.data);
		await offline.startFile(oldKeyAgain);
		assert.equal(offline.trust.hidden, true, `${route}: the old key is refused offline without a question`);
		noChange(offline, taken.data);

		const relisted = setup(fromWebsite.data);
		await takeOut(relisted);
		relisted.serve(publisher.keyFileText);
		await relisted.startFile(oldKeyAgain);
		assert.equal(relisted.trust.hidden, true, `${route}: a key the website still lists opens with no question`);
		assert.equal(relisted.data.organisationPack.provenance.revision, 4);
	}
	console.log('Pass. A key forgotten by Remove or a question pack is withdrawn when the website stops listing it.');

	const tampered = JSON.parse(update);
	const bytes = Buffer.from(tampered.bundle, 'base64');
	bytes[0] ^= 1;
	tampered.bundle = bytes.toString('base64');
	const damaged = setup(first.data);
	damaged.serve(publisher.keyFileText);
	await damaged.startFile(JSON.stringify(tampered));
	packUnchanged(damaged, first.data);
	assert.equal(damaged.status.error, true);

	const another = setup(first.data);
	another.serve(other.keyFileText);
	await another.startFile(otherPack);
	assert.ok(another.pendingConfirm(), 'replacing a pack from another publisher requires agreement');
	packUnchanged(another, first.data);
	another.escape();
	assert.equal(another.pendingConfirm(), null);
	another.offline();
	await another.startFile(otherPack);
	assert.equal(another.byId('organisation-key-file-btn').hidden, false, 'a remembered key applies only to its publisher');
	console.log('Pass. Changed bytes are refused and another publisher needs separate agreement.');

	const outputs = [pack, first.data.organisationPack, Settings.buildSettingsFile({ ...first.data.panelSettings, ...first.data }),
		ScannerExport.buildScannerExport(first.data), first.status, first.logs];
	for (const output of outputs) {
		assert.equal(JSON.stringify(output).includes(publicKey), false);
		assert.equal(JSON.stringify(output).includes(Trust.KEYS_STORE), false);
	}
	assert.equal(first.logs.length, 0);
	console.log('Pass. Pack data, settings, audit exports and logs omit the remembered key.');
}

process.on('beforeExit', () => {
	console.error('The Scanner open route stopped before the smoke completed.');
	process.exitCode = 1;
});
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
