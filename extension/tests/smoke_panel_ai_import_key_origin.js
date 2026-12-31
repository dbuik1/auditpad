// why-test: security – the held key must never be sent or bound to an address it was not entered for, whether a file names it or it is typed
// Focused smoke for Settings, AI assistance: Import AI settings, and an
// address typed into the form. A key is entered for one service. A settings
// file naming a service on another origin fills the form, but neither Test
// connection nor Save AI settings sends that key there or stores it for that
// address: the status line names the new host and asks for its key, and focus
// moves to the key field. A key typed for the new host is then saved for it,
// and a file naming the key's own origin keeps the key in use. The same holds
// for a typed address, and no key goes to one that is still being typed.
// Drives the real sidepanel.html and sidepanel.js in jsdom behind a chrome.*
// stub, with no organisation settings in force.
//
// Run: node extension/tests/smoke_panel_ai_import_key_origin.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n    ${detail}` : '')); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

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

const KEY = 'sk-not-a-real-key-0002';
const NEW_KEY = 'sk-not-a-real-key-0003';
const OWN_CONFIG = {
	version: 1,
	enabled: true,
	baseUrl: 'https://own.example.test/v1',
	keyOrigin: 'https://own.example.test',
	model: 'example-text-model',
	apiKey: KEY,
	rememberKey: true,
	features: { 'recommendation-draft': true },
	contextOptions: {},
	zeroDataRetention: true,
};
const OTHER_FILE = { baseUrl: 'https://other.example.test/v1', model: 'example-text-model' };
const OTHER_HOST = 'other.example.test';

function boot(config = OWN_CONFIG) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = {
		session: { settings: {}, pages: {}, findings: [], samplePlan: [], parked: [] },
		panelSettings: { tutorialDone: 'dismissed', panelView: 'scanning' },
		aiConfig: { ...config },
	};
	const sessionStore = {};
	const area = held => ({
		get: keys => {
			const out = {};
			const list = keys === null || keys === undefined ? Object.keys(held) : (Array.isArray(keys) ? keys : [keys]);
			list.forEach(k => { if (k in held) out[k] = held[k]; });
			return Promise.resolve(out);
		},
		set: obj => { Object.keys(obj).forEach(k => { held[k] = obj[k]; }); return Promise.resolve(); },
		remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete held[k]; }); return Promise.resolve(); },
	});
	window.chrome = {
		storage: { local: area(storage), session: area(sessionStore), managed: area({}), onChanged: { addListener() {} } },
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: () => Promise.resolve({ ok: false, error: 'stubbed' }),
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 99 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	// Every request the panel makes is recorded with the key it carries; the
	// stub service answers with one model.
	const requests = [];
	window.fetch = (url, init = {}) => {
		const headers = init.headers || {};
		const auth = typeof headers.get === 'function' ? headers.get('Authorization') : (headers.Authorization || headers.authorization);
		requests.push({ url: String(url), auth: String(auth || '') });
		return Promise.resolve(new window.Response(JSON.stringify({ data: [{ id: 'example-text-model' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
	};
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	const doc = window.document;
	const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
	const openSettings = async () => { click(doc.getElementById('settings-btn')); await tick(); await tick(); };
	const importFile = async obj => {
		const input = doc.getElementById('ai-import-input');
		Object.defineProperty(input, 'files', { value: [new window.File([JSON.stringify(obj)], 'ai-settings.json', { type: 'application/json' })], configurable: true });
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
		await tick(); await tick();
	};
	const status = () => doc.getElementById('ai-status').textContent;
	// Every outcome of Save AI settings, a refusal included, ends by writing
	// the status line, and a stored save writes storage before it. Clearing
	// the line first makes its next text the sign that Save has finished.
	const save = async () => {
		doc.getElementById('ai-status').textContent = '';
		click(doc.getElementById('ai-save-btn'));
		if (!await until(() => status() !== '')) throw new Error('Save AI settings wrote no status line within three seconds');
	};
	const text = (key, values) => window.ScannerContent.text(key, values);
	// The key reaches a host when a request to it carries the key.
	const keySentTo = (host, key) => requests.some(r => r.auth.includes(key) && new window.URL(r.url).host === host);
	return { window, doc, storage, sessionStore, requests, click, openSettings, importFile, status, save, text, keySentTo };
}

(async () => {
	console.log('Import AI settings never moves the held key to another origin');
	await tick(); await tick();

	// ---- The import alone names the new host and asks for its key --------
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		await panel.importFile(OTHER_FILE);
		const asked = panel.text('ai.panel.organisation.keyNeededHint', { host: OTHER_HOST });
		check(panel.doc.getElementById('ai-base-url').value === OTHER_FILE.baseUrl, 'the import fills in the address the file names');
		check(panel.status().includes(OTHER_HOST) && panel.status().includes(asked)
			&& !panel.status().includes(panel.text('ai.panel.import.nextSave')),
			'the status line names the new host and asks for its key, not for Save', panel.status());
		check(panel.doc.activeElement === panel.doc.getElementById('ai-key'), 'focus moves to the key field');
		check(!panel.keySentTo(OTHER_HOST, KEY), 'the import sends the held key nowhere new', JSON.stringify(panel.requests));
	}

	// ---- Test connection does not send the held key to the new host ------
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		await panel.importFile(OTHER_FILE);
		panel.click(panel.doc.getElementById('ai-test-btn'));
		await tick(); await tick(); await tick();
		check(!panel.keySentTo(OTHER_HOST, KEY), 'Test connection sends the held key to no address the file named', JSON.stringify(panel.requests));
		check(panel.status().includes(OTHER_HOST), 'and the status line names the host that needs a key', panel.status());
	}

	// ---- Save AI settings does not bind the held key to the new host -----
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		await panel.importFile(OTHER_FILE);
		await panel.save();
		const stored = panel.storage.aiConfig;
		check(JSON.stringify(stored) === JSON.stringify(OWN_CONFIG),
			'Save stores nothing: the key stays bound to the origin it was entered for', JSON.stringify(stored));
		check(!JSON.stringify(panel.sessionStore).includes(KEY), 'and the session store is not given the key for the new address', JSON.stringify(panel.sessionStore));
		check(!panel.keySentTo(OTHER_HOST, KEY), 'and no request carries the key to the new host', JSON.stringify(panel.requests));
		check(panel.status().includes(panel.text('ai.panel.organisation.keyNeededHint', { host: OTHER_HOST }))
			&& panel.doc.activeElement === panel.doc.getElementById('ai-key'),
			'the status line asks for the key for the new host, with focus on the key field', panel.status());

		// The remedy: a key typed for the new host is saved for it.
		panel.doc.getElementById('ai-key').value = NEW_KEY;
		await panel.save();
		const saved = panel.storage.aiConfig;
		check(saved.baseUrl === OTHER_FILE.baseUrl && saved.keyOrigin === 'https://other.example.test' && saved.apiKey === NEW_KEY,
			'a key typed for the new host is saved for that host', JSON.stringify(saved));
		check(!JSON.stringify(panel.storage).includes(KEY) && !JSON.stringify(panel.sessionStore).includes(KEY),
			'and the old key is held for it nowhere');
	}

	// ---- A file naming the key's own origin keeps the key in use --------
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		await panel.importFile({ baseUrl: 'https://own.example.test/v2', model: 'example-text-model' });
		check(panel.status().includes(panel.text('ai.panel.import.nextSave')) && panel.doc.activeElement === panel.doc.getElementById('ai-save-btn'),
			'an address on the key\'s own origin keeps the key in use, with focus on Save', panel.status());
		await panel.save();
		const saved = panel.storage.aiConfig;
		check(saved.baseUrl === 'https://own.example.test/v2' && saved.keyOrigin === 'https://own.example.test' && saved.apiKey === KEY,
			'Save keeps the held key for its own origin', JSON.stringify(saved));
	}

	{
		const panel = boot({ ...OWN_CONFIG, keyOrigin: '' });
		await tick(); await tick();
		await panel.openSettings();
		panel.click(panel.doc.getElementById('ai-test-btn'));
		await tick(); await tick();
		await panel.save();
		check(!panel.keySentTo('own.example.test', KEY) && !panel.storage.aiConfig.keyOrigin,
			'Test and Save withhold a key whose origin was never recorded');
	}

	// ---- An address still being typed is asked for nothing --------------
	// The list of models is asked once typing has stopped, so each case waits
	// past that pause.
	const pastPause = () => new Promise(resolve => setTimeout(resolve, 900));
	const typeInto = (panel, id, value) => {
		const field = panel.doc.getElementById(id);
		field.focus();
		field.value = value;
		field.dispatchEvent(new panel.window.Event('input', { bubbles: true }));
	};
	const leave = (panel, id) => panel.doc.getElementById(id).dispatchEvent(new panel.window.Event('change', { bubbles: true }));
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		await pastPause();
		const before = panel.requests.length;
		typeInto(panel, 'ai-base-url', 'https://api.exam');
		await pastPause();
		check(panel.requests.length === before, 'a pause in typing an address sends nothing', JSON.stringify(panel.requests.slice(before)));

		typeInto(panel, 'ai-key', NEW_KEY);
		typeInto(panel, 'ai-base-url', 'https://api.examp');
		await pastPause();
		check(panel.requests.length === before, 'nor does a key typed a moment before', JSON.stringify(panel.requests.slice(before)));
	}

	// ---- A typed address on another host does not get the held key ------
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		typeInto(panel, 'ai-base-url', OTHER_FILE.baseUrl);
		leave(panel, 'ai-base-url');
		await pastPause();
		panel.click(panel.doc.getElementById('ai-test-btn'));
		await tick(); await tick(); await tick();
		panel.click(panel.doc.getElementById('ai-check-model-btn'));
		await tick(); await tick(); await tick();
		await panel.save();
		check(!panel.keySentTo(OTHER_HOST, KEY), 'leaving the field, Test, Check this model and Save send the held key to no other host', JSON.stringify(panel.requests));
		check(JSON.stringify(panel.storage.aiConfig) === JSON.stringify(OWN_CONFIG) && !JSON.stringify(panel.sessionStore).includes(OTHER_HOST),
			'Save stores nothing for the typed host while its key is missing', JSON.stringify(panel.storage.aiConfig));
		check(panel.status().includes(panel.text('ai.panel.organisation.keyNeededHint', { host: OTHER_HOST })),
			'and asks for the key for that host', panel.status());

		typeInto(panel, 'ai-key', NEW_KEY);
		await panel.save();
		const saved = panel.storage.aiConfig;
		check(saved.baseUrl === OTHER_FILE.baseUrl && saved.keyOrigin === 'https://other.example.test' && saved.apiKey === NEW_KEY,
			'a key typed for that host is saved for it', JSON.stringify(saved));
		check(!panel.keySentTo(OTHER_HOST, KEY), 'and the old key never reaches it');
	}

	// ---- A key saved in this same sitting is held, not still being typed
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		typeInto(panel, 'ai-key', NEW_KEY);
		await panel.save();
		check(panel.storage.aiConfig.apiKey === NEW_KEY && panel.doc.getElementById('ai-key').value === '', 'saving a key empties its field');
		const saved = JSON.stringify(panel.storage.aiConfig);
		typeInto(panel, 'ai-base-url', OTHER_FILE.baseUrl);
		leave(panel, 'ai-base-url');
		await pastPause();
		panel.click(panel.doc.getElementById('ai-test-btn'));
		await tick(); await tick(); await tick();
		await panel.save();
		check(!panel.keySentTo(OTHER_HOST, NEW_KEY) && JSON.stringify(panel.storage.aiConfig) === saved,
			'and a new address typed straight after neither gets that key nor takes it over', JSON.stringify(panel.requests));
	}

	// ---- Another path on the key's own host keeps the key ---------------
	{
		const panel = boot();
		await tick(); await tick();
		await panel.openSettings();
		typeInto(panel, 'ai-base-url', 'https://own.example.test/v2');
		leave(panel, 'ai-base-url');
		await panel.save();
		const saved = panel.storage.aiConfig;
		check(saved.baseUrl === 'https://own.example.test/v2' && saved.keyOrigin === 'https://own.example.test' && saved.apiKey === KEY,
			'a typed path on the same host keeps the held key', JSON.stringify(saved));
	}

	if (failures) {
		console.error(`\n${failures} check(s) failed`);
		process.exit(1);
	}
	console.log('\nAll checks passed');
	process.exit(0);
})();
