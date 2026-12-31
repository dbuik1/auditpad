/* why-test: security – the private pack key must reach nowhere but the file its owner saved

   Focused smoke – making an organisation pack on the Team page's own steps,
   from its name to the message for the team.

   Proves:
   - a pack key the browser failed to save signs nothing;
   - a key saved inside the shared folder stops the save, and nothing is
     written there;
   - the finished pack leaves the private key in no storage, no file in the
     folder, not in the message and nowhere on the page, while the owner's
     own file has it;
   - the public key file is written before the pack, and the message carries
     the code a colleague is then asked to compare;
   - a folder that holds a higher revision takes no pack;
   - a team's AI settings copied from the person's own carry no key.

   Run: node tests/js/smoke_pack_maker.js   (requires jsdom) */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');
const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('crypto');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');

const ROOT = path.join(__dirname, '..', '..');
const Trust = require(path.join(ROOT, 'app', 'workbench-pack-trust.js'));
const TeamAi = require(path.join(ROOT, 'app', 'workbench-team-ai.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const fixture = require(path.join(ROOT, 'extension', 'tests', 'helpers', 'signed-pack-fixture.js'));
const { parts: setupParts } = require('./helpers/invented-setup');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

const PRIVATE_DIGITS = 40;

(async () => {
	console.log('Making a pack: where the pack key goes');
	const ownFile = { text: '', fails: true };
	let keyWrites = 0;
	const keyHandle = {
		name: 'pack-key.json',
		async createWritable() {
			let text = '';
			return {
				async write(part) { keyWrites += 1; if (ownFile.fails) throw new Error('disk full'); text += part; },
				async close() { ownFile.text = text; },
				async abort() {},
			};
		},
		async getFile() { return {}; },
	};
	const written = [];
	const folder = {
		name: 'Shared packs',
		files: {},
		holdsKey: true,
		async resolve(handle) { return this.holdsKey && handle === keyHandle ? [handle.name] : null; },
		async queryPermission() { return 'granted'; },
		async requestPermission() { return 'granted'; },
		async* values() {
			for (const [name, text] of Object.entries(this.files)) yield { kind: 'file', name, getFile: async () => ({ size: text.length, text: async () => text }) };
		},
		async getFileHandle(name, { create = false } = {}) {
			if (!(name in folder.files)) {
				if (!create) throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
				folder.files[name] = '';
			}
			return {
				getFile: async () => ({ size: folder.files[name].length, text: async () => folder.files[name] }),
				createWritable: async () => {
					let text = '';
					return { write: async part => { text += part; }, close: async () => { folder.files[name] = text; written.push(name); }, abort: async () => {} };
				},
			};
		},
	};

	const virtualConsole = new VirtualConsole();
	const logged = [];
	let pickedFile;
	['log', 'info', 'warn', 'error', 'debug'].forEach(level => virtualConsole.on(level, (...parts) => logged.push(parts.map(String).join(' '))));
	const { window, close } = bootWorkbench({
		virtualConsole,
		beforeScripts(view) {
			view.localStorage.clear();
			view.sessionStorage.clear();
			Object.defineProperty(view, 'crypto', { configurable: true, value: webcrypto });
			view.showSaveFilePicker = async () => keyHandle;
			view.showOpenFilePicker = async () => [{ name: pickedFile.name, getFile: async () => pickedFile }];
			view.showDirectoryPicker = async () => folder;
		},
	});
	const doc = window.document;
	const { checks, report: { profile, reportKit }, ai } = setupParts();
	ai.name = 'Example Organisation';
	const setup = { name: 'Example Organisation', parts: { checks, report: { profile, reportKit }, ai } };
	let remembered = folder;
	const root = window.WorkbenchTeamPack.makePack(window.JSON.parse(JSON.stringify(setup)), { host: { window, packFolderHandle: async () => remembered } });
	doc.body.appendChild(root);
	const until = async done => { for (let tries = 0; tries < 200 && !done(); tries += 1) await new Promise(resolve => setTimeout(resolve, 5)); };
	const at = step => () => root.getAttribute('data-step') === step;
	const press = act => root.querySelector(`[data-make="${act}"]`).click();
	const said = () => root.querySelector('[role="alert"]').textContent;
	const focus = step => check(`the ${step} step focuses its heading`, at(step)() && doc.activeElement === root.querySelector('h4'));

	await until(at('details'));
	focus('details');
	root.querySelector('#pack-maker-website').value = 'https://www.example.org/audits';
	press('next');
	await until(at('key'));
	check('the name and website lead to saving the key', at('key')(), `${root.getAttribute('data-step')} ${root.textContent}`);
	focus('key');

	press('use-key');
	focus('choose-key');
	for (const [name, bytes] of [
		['malformed.json', new TextEncoder().encode('{')],
		['wrong-encoding.json', Uint8Array.of(0xff, 0xfe)],
	]) {
		pickedFile = { name, arrayBuffer: async () => bytes.buffer };
		press('choose-key');
		await until(() => said().includes(name));
		check(`the picker refuses ${name} and names the file`, at('choose-key')() && said().includes(name), said());
	}
	press('back');
	focus('key');

	ownFile.fails = false;
	press('save-key');
	await until(() => said() || at('folder')());
	check('a known shared folder is checked before any byte of the key is written',
		at('key')() && said() === TeamPack.COPY.maker.keyInFolder && keyWrites === 0 && !ownFile.text, said());
	if (at('folder')()) { root.remove(); close(); process.exit(1); }

	remembered = null;
	ownFile.fails = true;
	press('save-key');
	await until(() => said());
	check('a key that was not saved signs nothing', at('key')() && said() === TeamPack.COPY.maker.keyNotSaved && !written.length, said());

	ownFile.fails = false;
	press('save-key');
	await until(at('folder'));
	focus('folder');
	press('choose-folder');
	await until(() => said());
	check('a key saved in the shared folder stops the save, with nothing written there',
		at('folder')() && said() === TeamPack.COPY.maker.keyInFolder && !written.length, said());

	folder.holdsKey = false;
	press('choose-folder');
	await until(at('saved'));
	focus('saved');
	const packFile = written[1];
	check('the public key file is written first and the pack second',
		written.length === 2 && written[0] === 'auditpad-keys.json' && /\.signed\.json$/.test(packFile), JSON.stringify(written));

	const { privateKey, keyId } = JSON.parse(ownFile.text);
	const raw = Buffer.from(privateKey, 'base64');
	// The last 32 bytes of the file's key are the secret itself; its first
	// bytes are the same for every key.
	const secret = raw.subarray(raw.length - 32);
	const forms = [privateKey.slice(-PRIVATE_DIGITS), secret.toString('base64').slice(0, PRIVATE_DIGITS), secret.toString('hex')];
	const message = root.querySelector('#pack-maker-message').value;
	const packText = folder.files[packFile];
	const places = {
		'local storage': JSON.stringify(Object.assign({}, window.localStorage)),
		'session storage': JSON.stringify(Object.assign({}, window.sessionStorage)),
		'the key file in the folder': folder.files['auditpad-keys.json'],
		'the pack': packText,
		'the pack\'s content': Buffer.from(JSON.parse(packText).bundle, 'base64').toString('utf8'),
		'the message': message,
		'the page': doc.documentElement.outerHTML + Array.from(doc.querySelectorAll('input, textarea')).map(field => field.value).join('\n'),
		'the console': logged.join('\n'),
	};
	const found = Object.keys(places).filter(place => forms.some(form => places[place].includes(form)) || places[place].includes('fettle-signing-key"'));
	check('the private key is in none of the places a colleague or this browser keeps', ownFile.text.includes(forms[0]) && !found.length, found.join(', '));
	const publicKey = JSON.parse(folder.files[TeamBundle.KEY_FILE_NAME]).keys[0].publicKey;
	const code = createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 24);
	const groupedCode = code.match(/.{4}/g).join(' ');
	check('the message carries the six groups of the full check code and the file keeps its original ID',
		message.includes(groupedCode) && keyId === code.slice(0, 16), message);

	// A colleague with no website key file opens what is in the folder.
	const asked = [];
	const offered = window.WorkbenchPackFolder.survey(Object.entries(folder.files).map(([name, text]) => ({ name, text })), null);
	const opened = await window.WorkbenchTeamPack.loadFromFolder({
		window: {
			WorkbenchPackFolder: window.WorkbenchPackFolder,
			WorkbenchQuestionPack: window.WorkbenchQuestionPack,
			WorkbenchProfile: window.WorkbenchProfile,
			WorkbenchAiStyle: window.WorkbenchAiStyle,
			FettleReportContent: window.FettleReportContent,
			crypto: webcrypto,
			fetch: async () => ({ ok: false, status: 404, text: async () => '' }),
			sessionStorage: window.sessionStorage,
			localStorage: window.localStorage,
		},
		fettleVersion: window.WorkbenchUtils.WORKBENCH_VERSION,
		confirm: async () => true,
	}, folder, offered.offer, async details => { asked.push(details.code); return true; });
	check('a colleague is asked to compare the code in the message, and the pack then opens',
		opened.ok && asked.length === 1 && message.includes(Trust.grouped(asked[0])), JSON.stringify([opened.code, opened.errors, asked]));
	if (opened.ok) {
		const plain = value => JSON.parse(JSON.stringify(value));
		assert.deepEqual(plain(opened.bundle.questionPacks[0].operations), checks.operations);
		assert.deepEqual(plain(opened.bundle.reportKits[0]), reportKit);
		assert.deepEqual(plain(opened.bundle.profileLayers[0].values), { ...profile.values, reportKit: reportKit.id });
		assert.deepEqual(plain(opened.bundle.aiOrganisation), ai);
		console.log('  OK mixed pack opens with its checks, report format and AI settings');
	}

	// The folder now holds a later revision than the one about to be saved.
	const colleague = await fixture.publisher('example.org');
	folder.files['later.signed.json'] = await colleague.sign({ revision: 5 });
	const before = JSON.stringify(folder.files);
	const late = await window.WorkbenchPackFolder.savePack(folder, {
		subtle: webcrypto.subtle, publisher: 'example.org', revision: 2, fileName: 'second.signed.json',
		text: await colleague.sign({ revision: 2 }), keyFileText: colleague.keyFileText, keyHandle: null,
	});
	check('a folder that already holds a higher revision is left as it is',
		!late.ok && late.code === 'newer-in-folder' && late.revision === 5 && JSON.stringify(folder.files) === before, JSON.stringify(late));
	const unsigned = fixture.bundleText();
	const direct = window.WorkbenchTeamPack.makePack(null, {
		host: { window },
		bundle: { bytes: new TextEncoder().encode(unsigned), bundle: JSON.parse(unsigned) },
	});
	doc.body.appendChild(direct);
	await until(() => direct.getAttribute('data-step') === 'key');
	check('signing an existing unsigned file focuses the first step’s heading', doc.activeElement === direct.querySelector('h4'));
	close();

	const own = { baseUrl: 'https://ai.example.org/v1', model: 'example-writer', apiKey: 'invented-key-000', rememberKey: true };
	const values = TeamAi.valuesFromOwn({ getItem: () => JSON.stringify(own) }, TeamAi.valuesFrom(null));
	const document = TeamAi.documentFrom(values, { name: 'Example Organisation', publisher: 'example.org' });
	check('team AI settings filled in from the person\'s own carry the service and no key',
		document.service.baseUrl === own.baseUrl && !JSON.stringify([values, document]).includes(own.apiKey), JSON.stringify(document));

	console.log(failures ? `\nFAILED (${failures})` : '\nAll pack key checks passed');
	process.exit(failures ? 1 : 0);
})();
