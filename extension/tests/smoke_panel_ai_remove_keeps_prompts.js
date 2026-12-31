// why-test: data-loss – Remove AI settings must keep the person's own prompt edits (promptChoices) while removing the rest
// Focused smoke for two panel behaviours in Settings, AI assistance. Remove AI
// settings removes the service, the model, the key, the writing mode and the
// stored model list but keeps the prompt edits, and says so on its status
// line; with no edits it removes the whole configuration. Until the first
// managed-policy read settles, by arrival or by failure, the page shows one
// loading line in place of the settings. Drives the real sidepanel.html and
// sidepanel.js in jsdom behind a chrome.* stub.
//
// Run: node extension/tests/smoke_panel_ai_remove_keeps_prompts.js   (requires jsdom at the repo root)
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

const RECOMMENDATION = 'recommendation-draft';
const PROSE = 'scanner-prose-draft';
const OVERRIDE_TASK = 'Write one short instruction to the web team that starts with a verb, about the rule and its help text. Reply with recommendation, verb, uncertain and evidence_quote.';
const OWN_CONFIG = {
	enabled: true,
	baseUrl: 'https://own.example.test/v1',
	model: 'own-model',
	apiKey: 'sk-not-a-real-key-0001',
	keyOrigin: 'https://own.example.test',
	features: {},
	contextOptions: {},
	zeroDataRetention: true,
	writingMode: 'proofread',
};
const EDIT = { source: 'fettle' };

function documentWith(changes) {
	return Object.assign({
		format: 'fettle-ai-organisation',
		version: 1,
		id: 'example-organisation',
		revision: 2,
		name: 'Example Organisation',
		service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
		models: { writing: 'example-writer', allowed: ['example-writer', 'example-checker'] },
		offeredFeatures: [RECOMMENDATION, PROSE, 'link-text-second-opinion'],
		promptOverrides: [{ id: 'example-recommendations', version: 3, feature: RECOMMENDATION, task: OVERRIDE_TASK }],
	}, changes || {});
}

function boot({ aiConfig = null, managed = {}, withManaged = true, managedHeld = false, managedFails = false } = {}) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = aiConfig ? { aiConfig: JSON.parse(JSON.stringify(aiConfig)) } : {};
	const sessionStore = {};
	const managedStore = JSON.parse(JSON.stringify(managed));
	const listeners = [];
	const area = held => ({
		get: keys => {
			const out = {};
			const list = keys === null || keys === undefined ? Object.keys(held) : (Array.isArray(keys) ? keys : [keys]);
			list.forEach(k => { if (k in held) out[k] = held[k]; });
			return Promise.resolve(out);
		},
	});
	window.chrome = {
		storage: {
			local: Object.assign(area(storage), {
				set: obj => {
					const changes = {};
					Object.keys(obj).forEach(k => { changes[k] = { oldValue: storage[k], newValue: obj[k] }; storage[k] = obj[k]; });
					setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
					return Promise.resolve();
				},
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			}),
			session: Object.assign(area(sessionStore), {
				set: obj => { Object.keys(obj).forEach(k => { sessionStore[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete sessionStore[k]; }); return Promise.resolve(); },
			}),
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: () => Promise.resolve({ ok: false, error: 'stubbed' }),
		},
		tabs: {
			getCurrent: cb => cb(null),
			create: () => Promise.resolve({ id: 99 }),
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	if (withManaged) window.chrome.storage.managed = area(managedStore);
	// A browser's first managed-storage read can take seconds: a held read
	// answers only when the smoke releases it.
	let releaseManaged = () => {};
	if (withManaged && managedHeld) {
		const read = window.chrome.storage.managed.get;
		window.chrome.storage.managed.get = keys => new Promise(resolve => { releaseManaged = () => resolve(read(keys)); });
	}
	if (withManaged && managedFails) window.chrome.storage.managed.get = () => Promise.reject(new Error('managed storage unavailable'));
	// No model list is fetched: the stub service never answers.
	window.fetch = () => Promise.reject(new Error('no network in this smoke'));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
	const changeManaged = value => {
		const before = managedStore.aiOrganisation;
		if (value === undefined) delete managedStore.aiOrganisation;
		else managedStore.aiOrganisation = value;
		listeners.forEach(fn => fn({ aiOrganisation: { oldValue: before, newValue: value } }, 'managed'));
	};
	const openSettings = async () => { click(window.document.getElementById('settings-btn')); await tick(); await tick(); };
	return { window, document: window.document, storage, sessionStore, click, changeManaged, openSettings, releaseManaged: () => releaseManaged() };
}

const text = (window, key, values) => window.ScannerContent.text(key, values);

(async () => {
	console.log('Remove AI settings and the organisation policy on open');

	// ---- Remove AI settings keeps the prompt edits ------------------------
	{
		const panel = boot({ withManaged: false, aiConfig: Object.assign({ promptChoices: { [RECOMMENDATION]: EDIT } }, OWN_CONFIG) });
		await tick(); await tick();
		await panel.openSettings();
		const { window, document, storage, click } = panel;
		const button = document.getElementById('ai-remove-btn');
		click(document.querySelector('#settings-group-ai > summary'));
		check(!button.hidden, 'Remove AI settings is offered while a service is set');
		button.focus();
		click(button);
		await tick(); await tick();
		check(JSON.stringify(storage.aiConfig) === JSON.stringify({ promptChoices: { [RECOMMENDATION]: EDIT } }),
			'only the prompt edits remain stored: no service, model, key or writing mode', JSON.stringify(storage.aiConfig));
		const status = document.getElementById('ai-status').textContent;
		check(status.startsWith(text(window, 'ai.panel.removed')) && status.includes(text(window, 'ai.panel.promptsKept')),
			'the status line says the prompt edits are kept', status);
		check(document.getElementById('ai-base-url').value === '' && document.getElementById('ai-model').value === '',
			'the service and model fields are empty');
		const reason = document.getElementById(button.getAttribute('aria-describedby'));
		check(!button.hidden && button.getAttribute('aria-disabled') === 'true' && reason && !reason.hidden && reason.textContent,
			'with only prompt edits left the remove control stays visible and explains why it is unavailable');
		check(document.activeElement === button, 'removing AI settings keeps focus on the remove control');
		const row = document.querySelector(`.ai-prompt-row[data-prompt-key="${RECOMMENDATION}"] .ai-prompt-state`);
		check(!!row && row.dataset.promptSource === 'fettle', 'the prompt row still shows the edit in force', row && row.dataset.promptSource);
	}

	// ---- With no prompt edits, everything goes ---------------------------
	{
		const panel = boot({ withManaged: false, aiConfig: OWN_CONFIG });
		await tick(); await tick();
		await panel.openSettings();
		panel.click(panel.document.getElementById('ai-remove-btn'));
		await tick(); await tick();
		check(!('aiConfig' in panel.storage), 'with no prompt edits the whole configuration is removed', JSON.stringify(panel.storage.aiConfig));
		check(panel.document.getElementById('ai-status').textContent === text(panel.window, 'ai.panel.removed'),
			'and the status line does not claim edits are kept', panel.document.getElementById('ai-status').textContent);
	}

	// ---- The settings wait for the first policy read ----------------------
	{
		const panel = boot({ managed: { aiOrganisation: JSON.stringify(documentWith()) }, managedHeld: true, aiConfig: OWN_CONFIG });
		await tick(); await tick();
		await panel.openSettings();
		const { window, document } = panel;
		const loading = document.getElementById('ai-organisation-loading');
		const content = document.getElementById('ai-settings-content');
		check(!loading.hidden && loading.getAttribute('role') === 'status' && loading.textContent === text(window, 'ai.panel.organisation.loading'),
			'while the policy is being read, one status line stands in for the settings', loading.textContent);
		check(content.hidden && document.getElementById('ai-state').textContent === '' && document.getElementById('ai-base-url').value === '',
			'the person\'s own settings are not drawn first');
		panel.releaseManaged();
		await tick(); await tick();
		check(loading.hidden && loading.textContent === '' && !content.hidden, 'once the policy arrives the settings replace the loading line');
		check(document.getElementById('ai-settings-source').textContent.includes('Example Organisation') && document.getElementById('ai-base-url').readOnly === true,
			'and they are drawn under the policy');
	}

	// ---- A failed first read also settles ---------------------------------
	{
		const panel = boot({ managed: { aiOrganisation: JSON.stringify(documentWith()) }, managedFails: true, aiConfig: OWN_CONFIG });
		await tick(); await tick();
		await panel.openSettings();
		const { document } = panel;
		check(document.getElementById('ai-organisation-loading').hidden && !document.getElementById('ai-settings-content').hidden
			&& document.getElementById('ai-base-url').value === OWN_CONFIG.baseUrl,
			'when the policy cannot be read the person\'s own settings are shown');
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
	process.exit(failures ? 1 : 0);
})();
