// Focused smoke for the organisation's AI settings in the side panel's
// Settings, on the AI page: the line naming where the settings come from, a
// refused document named with its reason, the service address the policy
// fixes, the features it does not offer, Turn on all AI features turning on
// exactly the offered set, the prompt in force for each draft with one action
// back to Auditpad's prompt and one back to the organisation's, the person's own
// edit kept in this browser's AI settings alone, and a policy change applied
// while the panel is open, and a slow first policy read that never holds up
// the panel. Drives the real sidepanel.html and sidepanel.js in
// jsdom behind a chrome.* stub whose managed storage holds an invented
// document.
//
// Run: node extension/tests/smoke_panel_ai_organisation.js   (requires jsdom at the repo root)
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
const OWN_TASK = 'Write one plain instruction for the web team that starts with a verb. Reply with recommendation, verb, uncertain and evidence_quote.';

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

function boot({ aiConfig = null, managed = {}, withManaged = true, managedHeld = false } = {}) {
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
	console.log('Organisation AI settings in the side panel');

	// ---- No policy: the person's own settings ---------------------------
	{
		const panel = boot({ withManaged: false });
		await tick(); await tick();
		await panel.openSettings();
		const { document, window } = panel;
		const source = document.getElementById('ai-settings-source');
		check(!!source && source.textContent === text(window, 'ai.panel.organisation.sourceOwn'),
			'with no managed storage, the source line names the person\'s own settings', source && source.textContent);
		check(document.getElementById('ai-base-url').readOnly === false, 'the service address can be typed');
		check(!document.querySelector('[data-not-offered]'), 'no feature is marked as not offered');
		// Each draft's prompt sits in that draft's own row among the writing
		// features, behind one disclosure of its own, closed.
		const promptRow = document.querySelector(`#ai-feature-list .ai-family[data-family="writing"] .ai-feature[data-feature="${RECOMMENDATION}"] .ai-prompt-row[data-prompt-key="${RECOMMENDATION}"]`);
		const prompts = promptRow && promptRow.querySelector(':scope > details.ai-prompt-edit');
		check(!!prompts && !prompts.open && prompts.querySelector(':scope > summary').textContent.startsWith(text(window, 'ai.panel.prompts.editSummary')),
			'the prompts sit behind a disclosure of their own, closed');
		const state = prompts && prompts.querySelector('.ai-prompt-state');
		check(!!state && state.dataset.promptSource === 'fettle' && state.textContent.includes(text(window, 'ai.panel.prompts.fettle', { version: window.FettleAi.featureById(RECOMMENDATION).promptVersion })),
			'each draft names the prompt in force, with its version', state && state.textContent);
	}

	// ---- An accepted policy ---------------------------------------------
	{
		const document0 = documentWith();
		const panel = boot({ managed: { aiOrganisation: JSON.stringify(document0) } });
		await tick(); await tick();
		await panel.openSettings();
		const { document, window, storage, click } = panel;
		const source = document.getElementById('ai-settings-source');
		check(!!source && source.textContent === text(window, 'ai.panel.organisation.sourceManaged', { name: 'Example Organisation', revision: 2 }),
			'the source line names the organisation\'s managed policy, with its name and revision', source && source.textContent);
		check(source && source.closest('#ai-state') && document.getElementById('ai-state').firstElementChild === source,
			'the source line is the first line of AI assistance');
		check(!document.getElementById('settings-group-organisation').hidden
			&& document.getElementById('ai-base-url-hint').textContent === text(window, 'ai.panel.organisation.baseUrlFixed')
			&& document.getElementById('ai-service').contains(document.getElementById('ai-base-url')),
			'managed settings reveal Team and name the fixed service beside the address');
		const address = document.getElementById('ai-base-url');
		check(address.readOnly === true && address.value === 'https://ai.example.org/v1'
			&& document.getElementById('ai-base-url-hint').textContent === text(window, 'ai.panel.organisation.baseUrlFixed'),
			'the service address the policy fixes shows as fixed');
		const service = document.getElementById('ai-service-choice');
		check(service.disabled && service.selectedOptions[0].textContent === 'ai.example.org'
			&& !document.getElementById('ai-key').disabled && document.getElementById('ai-model').value === document0.models.writing,
			'the organisation fixes the service, with a key and editable model on the connection');
		const titleRow = document.querySelector('.ai-feature-toggle[value="page-title-quality"]');
		check(!!titleRow && titleRow.disabled && !titleRow.checked && titleRow.dataset.notOffered === 'true'
			&& titleRow.closest('.ai-feature').textContent.includes(text(window, 'ai.panel.organisation.notOffered')),
			'a feature the policy does not offer shows as fixed off, and says so');
		const offeredRow = document.querySelector(`.ai-feature-toggle[value="${RECOMMENDATION}"]`);
		check(!!offeredRow && !offeredRow.disabled, 'a feature the policy offers can be switched');
		check(document.getElementById('ai-hint-shared').textContent === text(window, 'ai.panel.organisation.allOnHint'),
			'the hint beside Turn on all AI features names the organisation\'s offer');
		check(storage.aiPromptVersionsSeen && storage.aiPromptVersionsSeen['example-recommendations'].version === 3,
			'the override versions used here are recorded on this device');

		// Turn on all AI features: only the key is needed.
		document.getElementById('ai-key').value = 'example-test-key';
		document.getElementById('ai-all-on-btn').focus();
		click(document.getElementById('ai-all-on-btn'));
		await tick(); await tick();
		const saved = storage.aiConfig || {};
		const on = Object.keys(saved.features || {}).filter(id => saved.features[id] === true).sort();
		check(on.join(',') === document0.offeredFeatures.slice().sort().join(','),
			'Turn on all AI features turns on exactly the offered set', on.join(','));
		check(!saved.baseUrl, 'the organisation\'s address is not stored as the person\'s own');
		check(!('apiKey' in saved) && !JSON.stringify(storage).includes('example-test-key'), 'the key stays out of the stored settings unless remembered');
		check(document.getElementById('ai-status').textContent === text(window, 'ai.panel.organisation.allOnDone'),
			'the confirmation names the organisation\'s offer');
		check(document.activeElement === document.getElementById('ai-all-on-btn') && document.activeElement.dataset.turns === 'off',
			'the button keeps focus and now turns everything off');

		// The prompt in force, and the two ways back.
		const row = () => document.querySelector(`.ai-prompt-row[data-prompt-key="${RECOMMENDATION}"]`);
		const state = () => row().querySelector('.ai-prompt-state');
		check(state().dataset.promptSource === 'organisation'
			&& state().textContent.includes(text(window, 'ai.panel.prompts.organisation', { id: 'example-recommendations', version: 3 })),
			'the draft the organisation overrides names its prompt and version', state().textContent);
		check(row().querySelector('textarea').value === OVERRIDE_TASK, 'the edit box starts from the prompt in force');
		check(!row().querySelector('[data-prompt-act="organisation"]'), 'no way back to the organisation\'s prompt while it is in use');
		click(row().querySelector('[data-prompt-act="fettle"]'));
		await tick(); await tick();
		check(storage.aiConfig.promptChoices[RECOMMENDATION].source === 'fettle' && state().dataset.promptSource === 'fettle',
			'one action returns to Auditpad\'s prompt, whatever the organisation document says');
		check(document.getElementById('ai-prompts-state').textContent === text(window, 'ai.panel.prompts.returnedFettle', { label: row().querySelector('.ai-prompt-name').textContent }),
			'the status line says what changed');
		check(document.activeElement === state(), 'focus lands on the line naming the prompt now in use');
		click(row().querySelector('[data-prompt-act="organisation"]'));
		await tick(); await tick();
		check(!(storage.aiConfig.promptChoices || {})[RECOMMENDATION] && state().dataset.promptSource === 'organisation',
			'one action returns to the organisation\'s prompt');

		// The person's own edit.
		row().querySelector('textarea').value = `${OWN_TASK} Read the samplePageNames too.`;
		click(row().querySelector('[data-prompt-act="save"]'));
		await tick(); await tick();
		check(/samplePageNames/.test(document.getElementById('ai-prompts-state').textContent) && !(storage.aiConfig.promptChoices || {})[RECOMMENDATION],
			'an edit naming an input the draft does not send is not saved, and the reason says why');
		row().querySelector('textarea').value = OWN_TASK;
		click(row().querySelector('[data-prompt-act="save"]'));
		await tick(); await tick();
		const choice = (storage.aiConfig.promptChoices || {})[RECOMMENDATION] || {};
		check(choice.source === 'own' && choice.task === OWN_TASK && choice.basedOn === 'organisation:example-recommendations@3',
			'the person\'s edit is saved in this browser\'s AI settings, with the prompt it started from', JSON.stringify(choice));
		check(state().dataset.promptSource === 'own', 'the line names the person\'s own edit');
		check(!JSON.stringify(panel.sessionStore).includes(OWN_TASK) && !JSON.stringify(storage.session || {}).includes(OWN_TASK),
			'the edit is never written into an audit session, so no export carries it');
		check(row().querySelector('[data-prompt-act="fettle"]') && row().querySelector('[data-prompt-act="organisation"]'),
			'from the person\'s edit, both ways back are one action away');

		// A policy change while the panel is open.
		panel.changeManaged(JSON.stringify(documentWith({ revision: 5, name: 'Example Organisation AI' })));
		await tick(); await tick();
		check(document.getElementById('ai-settings-source').textContent === text(window, 'ai.panel.organisation.sourceManaged', { name: 'Example Organisation AI', revision: 5 }),
			'a change to the managed policy is applied while the panel is open');
		panel.changeManaged(undefined);
		await tick(); await tick();
		check(document.getElementById('ai-settings-source').textContent === text(window, 'ai.panel.organisation.sourceOwn')
			&& document.getElementById('ai-base-url').readOnly === false,
			'removing the policy returns the panel to the person\'s own settings');
	}

	// ---- The Admin console's wrapped form ---------------------------------
	{
		const panel = boot({ managed: { aiOrganisation: { Value: JSON.stringify(documentWith()) } } });
		await tick(); await tick();
		await panel.openSettings();
		check(panel.document.getElementById('ai-settings-source').textContent.includes('Example Organisation'),
			'a value in the Admin console\'s { Value } form is read as the same document');
	}

	// ---- A slow first managed read ---------------------------------------
	{
		const panel = boot({ managed: { aiOrganisation: JSON.stringify(documentWith()) }, managedHeld: true });
		await tick(); await tick();
		await panel.openSettings();
		const { document } = panel;
		const overlay = document.getElementById('settings-modal-overlay');
		check(!!overlay && !overlay.hidden, 'Settings opens while the managed policy is still being read');
		panel.releaseManaged();
		await tick(); await tick();
		const source = document.getElementById('ai-settings-source');
		check(!!source && source.textContent.includes('Example Organisation') && document.getElementById('ai-base-url').readOnly === true,
			'once the policy arrives, the open AI settings name it and fix the service address', source && source.textContent);
		check(!!document.querySelector('[data-not-offered]'), 'once the policy arrives, features it does not offer are marked');
	}

	// ---- A refused document ---------------------------------------------
	{
		const keyed = documentWith({ service: { baseUrl: 'https://ai.example.org/v1', apiKey: 'example-not-a-key' } });
		const panel = boot({ managed: { aiOrganisation: JSON.stringify(keyed) }, aiConfig: { baseUrl: 'https://own.example.test/v1', model: 'own-model', features: {}, contextOptions: {} } });
		await tick(); await tick();
		await panel.openSettings();
		const { document, window } = panel;
		const source = document.getElementById('ai-settings-source');
		check(!!source && source.classList.contains('is-warning') && /service\.apiKey/.test(source.textContent)
			&& source.textContent.startsWith(text(window, 'ai.panel.organisation.refused', { reasons: '' }).split(':')[0]),
			'a refused document is named above the controls, with its reason', source && source.textContent);
		check(!source.textContent.includes('example-not-a-key'), 'the reason never repeats the credential');
		check(document.getElementById('ai-base-url').readOnly === false && document.getElementById('ai-base-url').value === 'https://own.example.test/v1',
			'with the document refused, the person\'s own settings apply');
		check(!document.querySelector('[data-not-offered]'), 'a refused document limits no feature');
	}

	// ---- A remembered key for another service ----------------------------
	// The policy names a service on another origin than the one the
	// auditor's remembered key was entered for: the key is never sent there,
	// and AI settings ask for the organisation's own key.
	{
		const REMEMBERED = 'sk-not-a-real-key-remembered-0001';
		const ENTERED = 'sk-not-a-real-key-entered-0002';
		const panel = boot({
			managed: { aiOrganisation: JSON.stringify(documentWith()) },
			aiConfig: { baseUrl: 'https://own.example.test/v1', model: 'example-writer', apiKey: REMEMBERED, keyOrigin: 'https://own.example.test', features: {}, contextOptions: {} },
		});
		const { document, window, storage, click } = panel;
		const sent = [];
		window.fetch = (url, init) => {
			const headers = (init && init.headers) || {};
			sent.push({ url: String(url), authorization: String(headers.Authorization || headers.authorization || '') });
			return Promise.reject(new Error('no network in this smoke'));
		};
		await tick(); await tick();
		await panel.openSettings();
		await tick(); await tick();
		const state = document.getElementById('ai-state');
		check(!!state && state.textContent.includes(text(window, 'ai.panel.organisation.keyNeeded', { host: 'ai.example.org' })),
			'AI settings say the organisation\'s service needs its own key, and name it', state && state.textContent);
		click(document.getElementById('ai-test-btn'));
		await tick(); await tick();
		check(!sent.some(entry => entry.authorization.includes(REMEMBERED)),
			'the remembered key is never sent to the organisation\'s service', JSON.stringify(sent));
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(document.getElementById('ai-status').textContent === text(window, 'ai.panel.organisation.keyNeeded', { host: 'ai.example.org' })
			&& document.activeElement === document.getElementById('ai-key'),
			'saving without a key for it asks for one, with focus in the key field', document.getElementById('ai-status').textContent);
		document.getElementById('ai-key').value = ENTERED;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check((storage.aiConfig || {}).keyOrigin === 'https://ai.example.org',
			'a key entered under the policy is saved with the origin of the organisation\'s service', JSON.stringify(storage.aiConfig));
		click(document.getElementById('ai-test-btn'));
		await tick(); await tick();
		check(sent.some(entry => entry.url.startsWith('https://ai.example.org/') && entry.authorization === `Bearer ${ENTERED}`)
			&& !sent.some(entry => entry.authorization.includes(REMEMBERED)),
			'Test connection sends the key entered for the organisation\'s service, and never the remembered one', JSON.stringify(sent));
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
	process.exit(failures ? 1 : 0);
})();
