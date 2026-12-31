// why-test: settings writes can lose working preferences or expose a service credential.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { BroadcastChannel } = require('node:worker_threads');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench');
const { sampleAudit } = require('./helpers/ai-fixtures');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
const { watchAppModals } = require('./helpers/app-modals.js');
const { chooseFile, pressFound } = require('./helpers/open-file');

const OLD = 'https://old.example.test/v1';
const NEXT = 'https://next.example.test/v1';
const KEY = 'sk-not-a-real-key-0000';
const SETTINGS = 'a11yAiSettings';
const SESSION = 'fettleAiConfig';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function remote(app, key, value) {
	const oldValue = app.local(key);
	if (value === null) app.w.localStorage.removeItem(key);
	else app.w.localStorage.setItem(key, value);
	app.w.dispatchEvent(new app.w.StorageEvent('storage', {
		key, oldValue, newValue: value, storageArea: app.w.localStorage,
	}));
}

function seedSignIn(w, config) {
	const page = readFileSync(join(ROOT, 'ai/index.html'), 'utf8');
	const block = page.match(/\/\* --- decrypt:[^\n]*\*\/([\s\S]*?)\/\* --- end decrypt --- \*\//)[1];
	const seed = w.eval(`${block}\nseedAiConfig`);
	seed({ source: 'gate', baseUrl: NEXT, model: 'gate-model', ...config }, w.sessionStorage, w.localStorage);
}

function captureAiClient(w) {
	Object.defineProperty(w, 'FettleAi', {
		configurable: true,
		set(ai) {
			Object.defineProperty(w, 'FettleAi', { value: { ...ai, createClient(options) {
				const client = ai.createClient(options);
				if (options.requestControllers) w.fixtureAiClient = client;
				return client;
			} } });
		},
	});
}

function holdCompletions(app) {
	const pending = [];
	app.w.fetch = (url, { signal }) => new Promise((resolve, reject) => {
		pending.push({ signal, reject });
		signal.addEventListener('abort', () => reject(new app.w.DOMException('', 'AbortError')), { once: true });
	});
	return pending;
}

async function cannotSend(client, request, pending) {
	const count = pending.length;
	const result = client.complete(request);
	assert.equal(pending.length, count, 'A client held before permission was withdrawn sends nothing further');
	assert.equal((await result).code, 'aborted');
}

function boot({ practice = false, seed } = {}) {
	const requests = [];
	const downloads = [];
	let refused = '';
	const page = bootWorkbench({ beforeScripts(w) {
		w.localStorage.setItem('a11yAuditData', JSON.stringify({ projectDetails: { 'project-title': 'Fixture audit' } }));
		w.localStorage.setItem('a11yTheme', 'light');
		w.localStorage.setItem('a11yLinearWorkspacePreset', 'balanced');
		w.localStorage.setItem('a11yLinearWorkspaceSettings', '{"summaryComposer":false}');
		w.localStorage.setItem(SETTINGS, JSON.stringify({ version: 2, baseUrl: OLD, model: 'example', rememberKey: true }));
		w.localStorage.setItem('a11yAiKey', KEY);
		w.localStorage.setItem('a11yAiKeyOrigin', new URL(OLD).origin);
		if (practice) w.localStorage.setItem('a11yTutorialState', '{"active":true,"chapter":"setup","step":0}');
		seed?.(w);
		for (const method of ['setItem', 'removeItem']) {
			const original = w.Storage.prototype[method];
			w.Storage.prototype[method] = function (key, ...args) {
				if (key === refused || (typeof refused === 'function' && refused(key, args[0]))) {
					throw new w.DOMException('Fixture refusal', 'QuotaExceededError');
				}
				return original.call(this, key, ...args);
			};
		}
		w.fetch = async (url, init) => {
			requests.push({ url: String(url), key: init.headers?.Authorization, redirect: init.redirect });
			return {
				ok: true, status: 200, headers: { get: () => null },
				text: async () => JSON.stringify({
					data: [
						{ id: 'example' },
						{ id: KEY },
						{ id: 'private-name', name: `echo ${KEY}` },
						{ id: 'private-note', description: `echo ${KEY}` },
					],
					choices: [{ message: { content: 'OK' } }],
				}),
			};
		};
		w.Blob = Blob;
		w.URL.createObjectURL = blob => { downloads.push(blob.text()); return 'blob:fixture'; };
		w.URL.revokeObjectURL = () => {};
		w.HTMLAnchorElement.prototype.click = () => {};
	} });
	const { window: w, document: d } = page;
	const find = selector => d.querySelector(selector);
	return {
		w, d, find, requests, downloads,
		refuse: key => { refused = key; },
		open: id => openSettingsPage(d, id),
		tab: id => find(`[data-settings-tab="${id}"]`).click(),
		click: selector => find(selector).click(),
		value(selector, value, event = 'change') {
			const field = find(selector);
			field.value = value;
			field.dispatchEvent(new w.Event(event, { bubbles: true }));
		},
		local: key => w.localStorage.getItem(key),
		prefs: () => JSON.parse(w.localStorage.getItem(SETTINGS)),
		session: () => JSON.parse(w.sessionStorage.getItem(SESSION)),
		close: page.close,
	};
}

const scenarios = {
	async unbound(app) {
		app.open('ai');
		app.click('[data-act="test"]');
		await wait(100);
		assert.deepEqual(app.requests, [], 'A remembered key needs a recorded origin');
		app.w.sessionStorage.setItem(SESSION, JSON.stringify({ apiKey: KEY, baseUrl: OLD, model: 'example' }));
		app.click('[data-act="test"]');
		await wait(100);
		assert.deepEqual(app.requests, [], 'A session key needs a recorded origin');
		app.click('[data-act="save"]');
		app.click('[data-act="test"]');
		await wait(100);
		assert.deepEqual(app.requests, [], 'Saving without typing does not bind the key');
	},
	async signIn(app) {
		assert.equal(app.session()?.connectionRevision, 'saved-before-sign-in');
		assert.equal(app.session()?.source, 'gate');
		app.open('ai');
		assert.equal(app.find('#ai-base-url').value, NEXT);
		app.click('[data-act="test"]');
		await wait(100);
		assert.deepEqual(app.requests, [], 'A sign-in for a different origin cannot take the remembered key');
		app.value('#ai-key', KEY, 'input');
		app.click('[data-act="save"]');
		assert.equal(app.session()?.keyOrigin, new URL(NEXT).origin);
		app.click('[data-act="test"]');
		await wait(100);
		assert.ok(app.requests.some(request => request.url === `${NEXT}/models` && request.key === `Bearer ${KEY}`));
		const revoked = app.session();
		app.click('[data-act="remove"]');
		const afterRemoval = app.local(SETTINGS);
		const reopened = boot({ seed(w) {
			w.localStorage.setItem(SETTINGS, afterRemoval);
			w.localStorage.removeItem('a11yAiKey');
			w.localStorage.removeItem('a11yAiKeyOrigin');
			w.sessionStorage.setItem(SESSION, JSON.stringify(revoked));
		} });
		try {
			reopened.open('ai');
			assert.equal(reopened.find('#ai-base-url').value, '');
			reopened.click('[data-act="test"]');
			await wait(100);
			assert.deepEqual(reopened.requests, [], 'A revoked sign-in is ignored after reload');
		} finally { reopened.close(); }
	},
	async practiceConnection(app) {
		app.open('ai');
		app.click('[data-act="test"]');
		await wait(100);
		assert.deepEqual(app.requests, [], 'Practice cannot test the real connection');
		assert.deepEqual(app.w.fixtureCredentialReads, [], 'Practice leaves real credentials unread at boot and in Settings');
	},
	async futurePending(app) {
		app.open('ai');
		app.value('#ai-key', KEY, 'input');
		app.click('[data-act="save"]');
		assert.equal(app.prefs().connectionPending, undefined, 'A future stamp cannot lock Save connection');
		app.click('[data-act="test"]');
		await wait(100);
		assert.ok(app.requests.some(request => request.key === `Bearer ${KEY}`));
		app.w.localStorage.setItem(SETTINGS, JSON.stringify({ ...app.prefs(), connectionPending: Date.now() + 60000 }));
		app.click('[data-act="remove"]');
		assert.equal(app.prefs().connectionPending, undefined, 'A future stamp cannot lock Remove');
		assert.equal(app.local('a11yAiKey'), null);
	},
	async clearAllRefused(app) {
		assert.equal(app.session()?.apiKey, KEY);
		app.refuse((key, value) => key === SETTINGS && value !== undefined);
		watchAppModals(app.w, { confirmAnswer: true });
		app.click('#clear-all-btn');
		await wait(300);
		assert.equal(app.local('a11yAiKey'), null, 'Clear all data removes the key when settings cannot be written');
		assert.equal(app.local('a11yAiKeyOrigin'), null);
		assert.equal(app.session(), null);
	},
	async clearAllAcrossTabs(app) {
		const other = boot();
		try {
			const revision = app.prefs().connectionRevision;
			assert.equal(other.session()?.apiKey, KEY);
			app.refuse((key, value) => key === SETTINGS && value !== undefined && app.local('a11yAiKey') !== null);
			watchAppModals(app.w, { confirmAnswer: true });
			app.click('#clear-all-btn');
			await wait(300);
			assert.notEqual(app.prefs().connectionRevision, revision, 'Clearing retries the revision after freeing the space used by the key');
			remote(other, SETTINGS, app.local(SETTINGS));
			for (const key of ['a11yAiKey', 'a11yAiKeyOrigin']) remote(other, key, null);
			assert.equal(other.session(), null);
		} finally { other.close(); }
	},
	async clearAllAcrossTabsRefused(app) {
		const other = boot();
		try {
			assert.equal(other.session()?.apiKey, KEY);
			app.refuse((key, value) => key === SETTINGS && value !== undefined);
			watchAppModals(app.w, { confirmAnswer: true });
			app.click('#clear-all-btn');
			await wait(300);
			for (const key of ['a11yAiKey', 'a11yAiKeyOrigin']) remote(other, key, app.local(key));
			assert.equal(other.session(), null, 'A remembered key cleared with the audits revokes the session even without a new revision');
			other.open('ai');
			other.click('[data-act="test"]');
			await wait(100);
			assert.deepEqual(other.requests, []);
		} finally { other.close(); }
	},
	async clearAllSessionOnlyRefused() {
		const channels = [];
		const seed = w => {
			w.BroadcastChannel = class extends BroadcastChannel {
				constructor(name) { super(name); channels.push(this); }
			};
			w.localStorage.removeItem('a11yAiKey');
			w.localStorage.removeItem('a11yAiKeyOrigin');
			w.localStorage.setItem(SETTINGS, JSON.stringify({ version: 2, baseUrl: OLD, model: 'example' }));
			w.sessionStorage.setItem(SESSION, JSON.stringify({ apiKey: KEY, baseUrl: OLD, model: 'example', keyOrigin: new URL(OLD).origin }));
		};
		const clearing = boot({ seed });
		const other = boot({ seed });
		try {
			assert.equal(other.session()?.apiKey, KEY);
			clearing.refuse((key, value) => key === SETTINGS && value !== undefined);
			watchAppModals(clearing.w, { confirmAnswer: true });
			clearing.click('#clear-all-btn');
			const deadline = Date.now() + 2000;
			while (other.session() !== null && Date.now() < deadline) await wait(20);
			assert.equal(other.session(), null, 'Clear all data revokes session-only keys in other tabs even without a new revision');
		} finally {
			channels.forEach(channel => channel.close());
			clearing.close();
			other.close();
		}
	},
	async expiredPending(app) {
		const stamp = Date.now() - 20000;
		app.w.localStorage.setItem(SETTINGS, JSON.stringify({ ...app.prefs(), connectionPending: stamp }));
		app.open('ai');
		app.click('#ai-feedback-capture');
		assert.equal(app.prefs().feedbackCapture, false);
		assert.equal(app.prefs().connectionPending, stamp);
		app.click('[data-act="save"]');
		assert.equal(app.local('a11yAiKey'), KEY);
		assert.equal(app.d.activeElement.id, 'ai-key');
		assert.equal(app.find('#ai-key').getAttribute('aria-invalid'), 'true');
		app.click('[data-act="test"]');
		await wait(100);
		assert.deepEqual(app.requests, []);
	},
	async practiceTeam(app) {
		app.w.showDirectoryPicker = async () => { throw new Error('The folder picker opened during practice.'); };
		app.open('team');
		app.value('#team-working-with', 'alone');
		assert.equal(app.local('a11yWorkingWith'), 'team', 'Practice leaves the real team choice alone');
		assert.equal(app.find('dialog[open] #team-working-with'), null, 'and closes Settings on the message that says why');
		assert.match(app.find('#session-message-region').textContent, /Exit the tutorial to change your team settings/);
		// The page's own check of the pack folder ends before the window closes.
		await wait(400);
	},
	async rememberAcrossTabs(app) {
		const other = boot();
		try {
			app.open('ai');
			const revision = app.prefs().connectionRevision;
			app.click('#ai-remember-key');
			assert.equal(app.local('a11yAiKey'), null);
			assert.equal(app.prefs().connectionRevision, revision);
			for (const key of [SETTINGS, 'a11yAiKey', 'a11yAiKeyOrigin']) remote(other, key, app.local(key));
			other.open('ai');
			other.click('[data-act="test"]');
			await wait(100);
			assert.ok(other.requests.some(request => request.key === `Bearer ${KEY}`));
			app.click('[data-act="remove"]');
			remote(other, SETTINGS, app.local(SETTINGS));
			other.requests.length = 0;
			other.click('[data-act="test"]');
			await wait(100);
			assert.equal(other.session(), null);
			assert.deepEqual(other.requests, []);
		} finally { other.close(); }
	},
	async rememberAcrossSignIn(app) {
		const other = boot({ seed: w => seedSignIn(w, { baseUrl: OLD }) });
		try {
			other.open('ai');
			other.click('[data-act="test"]');
			await wait(100);
			assert.ok(other.requests.some(request => request.key === `Bearer ${KEY}`));
			app.open('ai');
			app.click('#ai-remember-key');
			for (const key of [SETTINGS, 'a11yAiKey', 'a11yAiKeyOrigin']) remote(other, key, app.local(key));
			other.requests.length = 0;
			other.click('[data-act="test"]');
			await wait(100);
			assert.ok(other.requests.some(request => request.key === `Bearer ${KEY}`), 'A signed-in tab keeps its session key when another tab stops remembering it');
			assert.equal(other.session()?.source, 'gate');
			assert.equal(other.session()?.apiKey, KEY);
		} finally { other.close(); }
	},
	async turnOffAi(app) {
		const client = app.w.fixtureAiClient;
		const pending = holdCompletions(app);
		const request = { feature: 'summary-draft' };
		const result = client.complete(request);
		try {
			assert.equal(pending.length, 1);
			const fetch = app.w.fetch;
			let readRetry;
			const receivedRetry = new Promise(resolve => { readRetry = resolve; });
			app.w.fetch = async () => ({ ok: false, status: 429, headers: { get: () => '1' }, text: async () => { readRetry(); return ''; } });
			const retry = client.complete(request);
			app.w.fetch = fetch;
			await receivedRetry;
			app.open('ai');
			app.click('#ai-writing-partial-off');
			assert.equal(app.prefs().enabled, false);
			assert.equal(pending[0].signal.aborted, true, 'Turning AI off aborts a request already underway');
			assert.equal((await result).code, 'aborted');
			await cannotSend(client, request, pending);
			app.click('[data-act="all-on"]');
			await cannotSend(client, request, pending);
			await wait(1100);
			assert.equal(pending.length, 1);
			assert.equal((await retry).code, 'aborted');
		} finally { pending.forEach(item => item.reject(new app.w.DOMException('', 'AbortError'))); }
	},
	async turnOffFeatureOrPictures(app) {
		const client = app.w.fixtureAiClient;
		const pending = holdCompletions(app);
		const summary = { feature: 'summary-draft' };
		const training = { feature: 'training-second-check' };
		const pictured = { feature: 'report-setup-recording', images: ['data:image/png;base64,AAAA'] };
		const results = [summary, training, pictured].map(request => client.complete(request));
		try {
			assert.equal(pending.length, 3);
			remote(app, SETTINGS, JSON.stringify({ ...app.prefs(), features: { ...app.prefs().features, [training.feature]: false } }));
			assert.equal(pending[1].signal.aborted, true, 'A feature turned off in another tab aborts its request');
			assert.equal(pending[0].signal.aborted, false);
			assert.equal(pending[2].signal.aborted, false);
			assert.equal((await results[1]).code, 'aborted');
			await cannotSend(client, training, pending);
			app.open('ai');
			app.click('#ai-pixels');
			assert.equal(pending[2].signal.aborted, true);
			assert.equal(pending[0].signal.aborted, false);
			assert.equal((await results[2]).code, 'aborted');
			await cannotSend(client, pictured, pending);
			app.click('#ai-pixels');
			await cannotSend(client, pictured, pending);
			remote(app, SETTINGS, JSON.stringify({ ...app.prefs(), model: '' }));
			assert.equal(pending[0].signal.aborted, true, 'An incomplete connection in another tab aborts remaining requests');
			assert.equal((await results[0]).code, 'aborted');
			await cannotSend(client, summary, pending);
			assert.equal(pending.length, 3);
		} finally { pending.forEach(item => item.reject(new app.w.DOMException('', 'AbortError'))); }
	},
	async runningRequest(app) {
		let signal;
		let finish;
		const fetch = app.w.fetch;
		app.w.fetch = (url, init) => {
			const reply = fetch(url, init);
			if (JSON.parse(init.body || '{}').response_format?.json_schema?.name !== 'summary-draft') return reply;
			signal = init.signal;
			return new Promise(resolve => { finish = () => resolve(reply); });
		};
		try {
			app.click('#linear-mode-container .summary-editor-open-btn');
			await wait(50);
			app.click('.summary-editor-modal .ai-summary-slot .ai-action-btn');
			await wait(50);
			assert.ok(signal, 'A summary request is in flight');
			app.open('ai');
			app.click('.ai-context-option[data-feature="report-proofread"][value="exampleTexts"]');
			assert.equal(app.prefs().contextOptions['report-proofread'].exampleTexts, false);
			assert.equal(signal.aborted, false);
			const details = app.find('details[data-feature-model="report-proofread"]');
			details.open = true;
			app.value('#ai-feature-model-report-proofread', 'example-other-model');
			assert.equal(app.prefs().featureModels['report-proofread'], 'example-other-model');
			assert.equal(signal.aborted, false);
			app.click('[data-act="test"]');
			await wait(100);
			assert.ok(app.find('#ai-model-filter'), 'The catalogue learned which models are offered');
			app.click('.ai-context-option[data-feature="report-proofread"][value="exampleTexts"]');
			assert.ok(app.requests.some(request => request.url === `${OLD}/models`));
			assert.equal(signal.aborted, false);
			app.click('[data-act="remove"]');
			assert.equal(signal.aborted, true);
		} finally {
			finish?.();
			await wait(50);
		}
	},
	async closeUndo(app) {
		app.open('ai');
		app.click('[data-act="remove"]');
		closeSettings(app.d);
		app.open('ai');
		app.value('#ai-base-url', OLD, 'input');
		app.value('#ai-key', KEY, 'input');
		app.click('[data-act="save"]');
		assert.equal(app.session()?.apiKey, KEY);
		app.click('[data-act="remove"]');
		assert.equal(app.find('[data-act="undo-remove"]').hidden, false);
		closeSettings(app.d);
		app.open('ai');
		assert.equal(app.find('[data-act="undo-remove"]').hidden, true);
		app.click('[data-act="undo-remove"]');
		assert.equal(app.session(), null);
	},
	async draft(app) {
		app.open('ai');
		await wait(100);
		const opening = app.requests.length;
		app.value('#ai-key', KEY, 'input');
		app.value('#ai-base-url', 'https://draft.example', 'input');
		await wait(750);
		app.click('[data-act="test"]');
		await wait(50);
		assert.equal(opening, 0, 'Opening AI help leaves the network idle');
		assert.equal(app.requests.length, 0, 'A draft connection stays on the device before saving');
		app.value('#ai-base-url', 'https://', 'input');
		app.click('[data-act="save"]');
		assert.equal(app.prefs().baseUrl, OLD);
		assert.equal(app.session().apiKey, KEY);
		assert.equal(app.d.activeElement.id, 'ai-base-url');
		app.tab('display');
		app.tab('ai');
		assert.equal(app.find('#ai-key').value, '');
		app.value('#ai-key', KEY, 'input');
		app.value('#ai-base-url', NEXT, 'input');
		app.click('[data-act="save"]');
		await wait(100);
		assert.ok(app.requests.some(request => request.url === `${NEXT}/models`));
		assert.ok(app.requests.every(request => request.url.startsWith(`${NEXT}/`) && request.key === `Bearer ${KEY}`));
		assert.ok(app.requests.every(request => request.redirect === 'error'));
	},
	async echo(app) {
		app.open('ai');
		app.click('[data-act="test"]');
		await wait(200);
		const model = app.find('#ai-model-fields');
		assert.ok(model.querySelector('.ai-model-picker'), 'The safe list is still usable');
		const fold = model.querySelector('.ai-model-fold');
		if (fold) {
			fold.open = true;
			fold.dispatchEvent(new app.w.Event('toggle'));
		}
		const ids = [...model.querySelectorAll('.ai-model-radio')].map(radio => radio.value);
		assert.ok(ids.includes('example'));
		assert.ok(!ids.includes(KEY) && !ids.includes('private-name') && !ids.includes('private-note'));
		assert.ok(!model.innerHTML.includes(KEY));
	},
	async refused(app) {
		app.open('display');
		app.refuse('a11yTheme');
		app.value('#settings-theme', 'dark');
		assert.equal(app.d.documentElement.dataset.theme, 'light');
		assert.equal(app.find('#settings-theme').value, 'light');
		app.refuse('a11yLinearWorkspaceSettings');
		app.tab('screen');
		app.value('#field-preset', 'full');
		assert.equal(app.local('a11yLinearWorkspacePreset'), 'balanced');
		assert.equal(app.find('#field-preset').value, 'custom');
		app.tab('help');
		const tips = app.find('[name="settings-tips"]').checked;
		app.refuse('a11yTips');
		app.click('[name="settings-tips"]');
		assert.equal(app.find('[name="settings-tips"]').checked, tips);
		app.tab('ai');
		app.refuse('a11yAiAdvanced');
		app.click('#ai-advanced');
		assert.equal(app.find('#ai-advanced').checked, false);
		app.refuse(SETTINGS);
		app.click('[data-act="all-on"]');
		assert.equal(app.find('.ai-feature-toggle[value="summary-draft"]').checked, false);
		app.refuse('a11yAiKeyOrigin');
		app.value('#ai-base-url', NEXT, 'input');
		app.value('#ai-key', `${KEY}-replacement`, 'input');
		app.click('[data-act="save"]');
		assert.equal(app.prefs().baseUrl, OLD);
		assert.equal(app.session().apiKey, KEY);
		assert.equal(app.local('a11yAiKey'), KEY);
		app.refuse(SESSION);
		app.value('#ai-base-url', OLD, 'input');
		app.value('#ai-key', `${KEY}-replacement`, 'input');
		app.click('[data-act="save"]');
		assert.equal(app.session().apiKey, KEY);
		assert.equal(app.local('a11yAiKey'), KEY);
		app.click('[data-act="remove"]');
		assert.equal(app.session().apiKey, KEY);
		assert.equal(app.prefs().baseUrl, OLD);
		assert.ok(app.find('.settings-failure').textContent);
		app.refuse((key, value) => (key === SETTINGS && JSON.parse(value).baseUrl === NEXT)
			|| (key === 'a11yAiKey' && value === KEY));
		app.value('#ai-base-url', NEXT, 'input');
		app.value('#ai-key', `${KEY}-replacement`, 'input');
		app.click('[data-act="save"]');
		app.requests.length = 0;
		app.click('[data-act="test"]');
		await wait(100);
		assert.equal(app.requests.length, 0, 'A failed rollback cannot expose a mixed key and service address');
	},
	async tabs(app) {
		app.open('ai');
		remote(app, SETTINGS, JSON.stringify({ version: 2, baseUrl: NEXT, model: 'replacement' }));
		remote(app, 'a11yAiKey', null);
		remote(app, 'a11yAiKeyOrigin', null);
		app.requests.length = 0;
		app.click('[data-act="test"]');
		await wait(100);
		assert.ok(app.requests.every(request => !request.key));
		assert.ok(!app.session()?.apiKey);
		app.click('#ai-feedback-capture');
		assert.equal(app.prefs().baseUrl, NEXT);
		app.click('.ai-feature-toggle[value="summary-draft"]');
		assert.ok(app.find('[data-act="all-on"]') && app.find('[data-act="all-off"]'), 'Partial writing help offers both bulk actions');
		app.click('[data-act="remove"]');
		remote(app, SETTINGS, JSON.stringify({ ...app.prefs(), feedbackCapture: false }));
		app.click('[data-act="undo-remove"]');
		assert.equal(app.prefs().feedbackCapture, false);
		assert.notEqual(app.prefs().baseUrl, NEXT);
	},
	async practice(app) {
		const before = app.prefs();
		assert.equal(app.session(), null);
		app.open('display');
		app.value('#settings-theme', 'dark');
		app.tab('help');
		app.click('[name="settings-tips"]');
		app.tab('ai');
		app.click('#ai-advanced');
		app.click('[data-act="all-on"]');
		app.value('#ai-key', KEY, 'input');
		app.click('[data-act="save"]');
		assert.equal(app.local('a11yTheme'), 'light');
		assert.equal(app.local('a11yTips'), null);
		assert.equal(app.local('a11yAiAdvanced'), null);
		assert.deepEqual(app.prefs(), before);
		assert.equal(app.session(), null);
	},
	async setup(app) {
		app.w.localStorage.setItem(SETTINGS, JSON.stringify({ ...app.prefs(), features: { 'summary-draft': true } }));
		const aiBefore = app.local(SETTINGS);
		app.open('setup');
		await wait(200);
		const { dialog } = await chooseFile(app.w, JSON.stringify({
			kind: app.w.WorkbenchSettingsFile.KIND, version: app.w.WorkbenchSettingsFile.VERSION,
			settings: { theme: 'dark', workspacePreset: 'full', userDefaults: { testerName: 'Fixture tester' } },
		}), { opener: app.find('#open-setup-file') });
		pressFound(dialog, 'setup');
		await wait(200);
		assert.equal(app.local('a11yTheme'), 'dark');
		assert.equal(app.local(SETTINGS), aiBefore, 'A legacy preferences file leaves the AI connection alone');
		closeSettings(app.d);
		app.open('setup');
		await wait(200);
		const row = app.find('.is-tick input[value="preferences"]').closest('.is-tick');
		assert.ok(row.textContent.includes(app.w.WorkbenchSetupFile.COPY.withTesterNames), 'The list reflects newly opened preferences');
		app.w.localStorage.setItem('a11yTheme', 'system');
		app.click('#save-setup');
		await wait(150);
		const setup = JSON.parse(await app.downloads.at(-1));
		assert.notEqual(setup.parts.preferences.theme, 'light');
		assert.notEqual(setup.parts.preferences.theme, 'dark');
		assert.ok(setup.parts.ai);
		app.w.localStorage.removeItem(SETTINGS);
		const count = app.downloads.length;
		app.click('#save-setup');
		await wait(150);
		assert.equal(app.downloads.length, count, 'A missing selected part does not silently produce a partial download');
		assert.equal(app.find('.is-tick input[value="ai"]'), null);
	},
	async setupConnection(app) {
		const client = app.w.fixtureAiClient;
		const request = { feature: 'summary-draft' };
		const pending = holdCompletions(app);
		const running = client.complete(request);
		try {
			await wait(30);
			assert.equal(pending.length, 1);
			const { dialog } = await chooseFile(app.w, JSON.stringify({
				schema: 'fettle-setup', schemaVersion: 1,
				parts: { ai: {
					format: 'fettle-ai-organisation', version: 1, id: 'example-service', revision: 1,
					service: { baseUrl: NEXT, authentication: 'personal-key' },
					models: { writing: 'example' }, offeredFeatures: ['summary-draft'],
				} },
			}));
			dialog.querySelector('[data-part="ai"]').click();
			pressFound(dialog, 'setup');
			await wait(100);
			assert.equal(app.prefs().baseUrl, NEXT);
			assert.ok(app.prefs().connectionRevision);
			assert.equal(pending[0].signal.aborted, true);
			await cannotSend(client, request, pending);
		} finally {
			pending.forEach(entry => entry.reject(new app.w.DOMException('', 'AbortError')));
			await running;
		}
	},
};

const seeds = {
	unbound(w) {
		w.localStorage.removeItem('a11yAiKeyOrigin');
	},
	signIn(w) {
		const preferences = JSON.parse(w.localStorage.getItem(SETTINGS));
		w.localStorage.setItem(SETTINGS, JSON.stringify({ ...preferences, connectionRevision: 'saved-before-sign-in' }));
		seedSignIn(w);
	},
	practiceConnection(w) {
		const reads = w.fixtureCredentialReads = [];
		w.sessionStorage.setItem(SESSION, JSON.stringify({ apiKey: KEY, keyOrigin: OLD, baseUrl: OLD, model: 'example' }));
		Object.defineProperty(w, 'FettleAiConfig', { get() { reads.push('FettleAiConfig'); } });
		const get = w.Storage.prototype.getItem;
		w.Storage.prototype.getItem = function (key) {
			if ([SESSION, 'a11yAiKey', 'a11yAiKeyOrigin'].includes(key)) reads.push(key);
			return get.call(this, key);
		};
	},
	futurePending(w) {
		const preferences = JSON.parse(w.localStorage.getItem(SETTINGS));
		w.localStorage.setItem(SETTINGS, JSON.stringify({ ...preferences, connectionPending: Date.now() + 60000 }));
	},
	practiceTeam(w) {
		w.localStorage.setItem('a11yWorkingWith', 'team');
	},
	runningRequest(w) {
		w.localStorage.setItem('a11yAuditData', JSON.stringify(sampleAudit()));
		const preferences = JSON.parse(w.localStorage.getItem(SETTINGS));
		w.localStorage.setItem(SETTINGS, JSON.stringify({ ...preferences, enabled: true, features: { 'summary-draft': true } }));
	},
	turnOffAi(w) {
		seeds.runningRequest(w);
		captureAiClient(w);
	},
	setupConnection(w) {
		seeds.turnOffAi(w);
	},
	turnOffFeatureOrPictures(w) {
		seeds.turnOffAi(w);
		w.sessionStorage.setItem(SESSION, JSON.stringify({ baseUrl: OLD, apiKey: KEY, keyOrigin: new URL(OLD).origin }));
		const preferences = JSON.parse(w.localStorage.getItem(SETTINGS));
		w.localStorage.setItem(SETTINGS, JSON.stringify({ ...preferences, pixelsEnabled: true,
			features: { ...preferences.features, 'training-second-check': true, 'report-setup-recording': true },
		}));
	},
};

(async () => {
	const names = process.argv.slice(2);
	let failed = false;
	for (const name of names.length ? names : Object.keys(scenarios)) {
		const app = boot({ practice: name.startsWith('practice'), seed: seeds[name] });
		try {
			await wait(350);
			await scenarios[name](app);
			console.log(`OK ${name}`);
		} catch (error) {
			failed = true;
			console.error(`FAIL ${name}: ${error.stack}`);
		} finally {
			app.close();
		}
	}
	process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
