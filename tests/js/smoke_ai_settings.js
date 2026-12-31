// why-test: a key or a setting could be lost or sent to the wrong service – drives Settings › AI help for real.
//
// AI help is the only page where AI is set up, and the only place that says
// what each feature would send. It is driven through index.html's own script
// order. Rows store their change as they are made; the address, the key and
// the models wait for Save connection. A key is only ever sent to the service
// it was entered for. The model is chosen from a list – the configuration's
// own, or the one requested from the saved connection – through a filter
// that also takes any other name, and each feature
// may name a model of its own.
//
// The fixture credential is an obvious non-secret, so this tracked file
// stays neutral while exercising the route a real key travels.
//
// Run: node tests/js/smoke_ai_settings.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
process.on('unhandledRejection', error => {
	console.error('UNHANDLED:', (error && error.stack) || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const { orderedIn } = require('./helpers/ordering.js');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');

const KEY = 'sk-not-a-real-key-0000';
const HOST = 'ai.example.test';
const BASE_URL = `https://${HOST}/api/v1`;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('Workbench AI settings');

// A minimal service, standing in for the network jsdom does not have.
// With `completionsWithheld` set, a completion fails as a browser-discarded
// reply does: a TypeError with no status.
const requested = [];
let completionsWithheld = false;
// The Authorization header of each request, so a smoke can tell which key a
// request was sent with.
const headersSeen = [];
// The body of each request, and the address of each one that was abandoned.
const bodiesSeen = [];
const aborted = [];

function fakeFetch(url, init) {
	requested.push(String(url));
	headersSeen.push(String(((init && init.headers) || {}).Authorization || ((init && init.headers) || {}).authorization || ''));
	bodiesSeen.push(String((init && init.body) || ''));
	if (/down\.example\.test/.test(url)) {
		return Promise.resolve({
			ok: false, status: 403, headers: { get: () => null }, body: null,
			text: () => Promise.resolve(JSON.stringify({ error: { message: 'Key not allowed here' } })),
		});
	}
	// A listing that takes its time, and ends when the request is abandoned.
	if (/slow\.example\.test/.test(url)) {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => resolve({
				ok: true, status: 200, headers: { get: () => null }, body: null,
				text: () => Promise.resolve(JSON.stringify({ data: [{ id: 'example-slow-model' }] })),
			}), 150);
			init.signal.addEventListener('abort', () => {
				clearTimeout(timer);
				aborted.push(String(url));
				reject(Object.assign(new Error('The request was abandoned'), { name: 'AbortError' }));
			});
		});
	}
	if (/\/chat\/completions$/.test(url)) {
		if (completionsWithheld) return Promise.reject(new TypeError('Failed to fetch'));
		return Promise.resolve({
			ok: true,
			status: 200,
			headers: { get: () => null },
			body: null,
			text: () => Promise.resolve(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'length' }] })),
		});
	}
	const answer = (status, payload) => Promise.resolve({
		ok: status >= 200 && status < 300,
		status,
		headers: { get: () => null },
		body: null,
		text: () => Promise.resolve(JSON.stringify(payload)),
	});
	// A listing that says what each model takes, under field names services
	// commonly use, and one long enough to need its filter.
	if (/detail\.example\.test.*\/models$/.test(url)) {
		return answer(200, { data: [
			{ id: 'example/wide-model', context_length: 128000, architecture: { input_modalities: ['text', 'image'] } },
			{ id: 'example/window-model', context_window: 8192 },
			{ id: 'example/eyes-model', capabilities: { vision: true } },
			{ id: 'example/bare-model' },
		] });
	}
	if (/many\.example\.test.*\/models$/.test(url)) {
		return answer(200, { data: Array.from({ length: 300 }, (unused, index) => ({ id: `example/model-${index}` })) });
	}
	if (/\/models$/.test(url)) return answer(200, { data: [{ id: 'example-text-model' }, { id: 'example-vision-model' }] });
	if (/\/costs$/.test(url)) return answer(200, { usage: 12.4, limit: 50, currency: 'GBP', asOf: '2026-08-14T00:00:00.000Z' });
	return answer(404, {});
}

const boot = bootWorkbench({
	beforeScripts(window) {
		window.localStorage.setItem('a11yAuditData', JSON.stringify({
			projectDetails: { 'project-title': 'AI settings smoke' },
			samplePages: [], checklist: {}, findings: [], elementInventory: {},
		}));
		window.fetch = fakeFetch;
	},
});
const { window, document } = boot;
const words = window.WorkbenchSettingsAi.COPY;
const copy = WorkbenchCopy.ai;
let dialog;
const click = element => element.dispatchEvent(new window.Event('click', { bubbles: true }));
const change = element => element.dispatchEvent(new window.Event('change', { bubbles: true }));
const typeInto = element => element.dispatchEvent(new window.Event('input', { bubbles: true }));
const settle = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const open = () => {
	openSettingsPage(document, 'ai');
	dialog = document.querySelector('.ai-settings-overlay');
	return dialog;
};
const reopen = () => { closeSettings(document); return open(); };
const find = selector => dialog.querySelector(selector);
const act = name => click(find(`[data-act="${name}"]`));
const turn = (selector, on) => {
	find(selector).checked = on;
	change(find(selector));
};
const enter = fields => Object.entries(fields).forEach(([id, value]) => { find(`#${id}`).value = value; });
const status = (card = 'connection') => find(`[data-ai-card="${card}"] > .settings-card > .settings-card-status`).textContent;
const storedText = () => window.localStorage.getItem('a11yAiSettings') || 'null';
const storedSettings = () => JSON.parse(storedText());
const session = () => JSON.parse(window.sessionStorage.getItem('fettleAiConfig') || 'null');
const rememberedKey = () => window.localStorage.getItem('a11yAiKey');
const featureBox = id => find(`.ai-feature-toggle[value="${id}"]`);
const turnFeature = (id, on) => turn(`.ai-feature-toggle[value="${id}"]`, on);

const workbenchFeatures = FettleAi.featuresForProduct('workbench');
const writing = workbenchFeatures.filter(entry => entry.family === 'writing');
const checkFeatures = workbenchFeatures.filter(entry => entry.family === 'coach' && entry.id !== 'testing-coach').map(entry => entry.id);

function pageBeforeSetUp() {
	open();
	const page = dialog.closest('.settings-page');
	const heading = page.querySelector('#settings-heading-ai');
	check('the Settings dialog is named in part by the AI help heading',
		heading?.textContent === words.title && page.closest('[role="dialog"]').getAttribute('aria-labelledby').split(' ').includes(heading.id));
	check('AI notices use polite status regions',
		['connection', 'writing'].every(card => find(`[data-ai-card="${card}"] .settings-card-status`).getAttribute('role') === 'status')
		&& find('#ai-models-status').getAttribute('role') === 'status');
	const grounding = find('#ai-coach-grounding');
	check('the coach sources are offered in order, with WCAG first and selected',
		same(Array.from(grounding.options, row => row.value), FettleAi.COACH_GROUNDINGS_AVAILABLE)
		&& grounding.value === FettleAi.DEFAULT_COACH_GROUNDING);
	const deleteButton = find('[data-act="feedback-delete"]');
	check('an unavailable Delete feedback button points to the empty state',
		deleteButton.getAttribute('aria-disabled') === 'true'
		&& document.getElementById(deleteButton.getAttribute('aria-describedby'))?.textContent === words.noFeedback);
	check('every field, menu and switch on the page has a name', Array.from(page.querySelectorAll('input:not([type="hidden"]):not([type="file"]), select, textarea'))
		.every(control => control.getAttribute('aria-label') || Array.from(control.labels).some(label => label.textContent.trim())));
	check('Save connection is the only primary button', JSON.stringify(Array.from(page.querySelectorAll('.btn-primary'), button => button.dataset.act)) === JSON.stringify(['save']));
	check('what AI help adds is shown until there is a connection', !!find('.ai-info') && !find('.ai-connected'));
	check('the key field is a password field that no browser offers to remember, and starts empty',
		find('#ai-key').type === 'password' && find('#ai-key').getAttribute('autocomplete') === 'off' && find('#ai-key').value === '');
	check('nothing is remembered on this device and nothing is stored before a change', find('#ai-remember-key').checked === false && rememberedKey() === null && storedSettings() === null);
	const service = find('#ai-service');
	service.value = copy.openRouterAddress;
	change(service);
	check('choosing a known service fills only its address',
		find('#ai-base-url').value === copy.openRouterAddress && find('#ai-base-url').readOnly
		&& find('#ai-key').value === '' && find('#ai-model').value === '' && storedSettings() === null);
	find('#ai-key').value = 'unsaved-example-key';
	service.value = 'other';
	change(service);
	check('switching to Other leaves the address open and discards the previous service’s unsaved key',
		!find('#ai-base-url').readOnly && find('#ai-base-url').value === '' && find('#ai-key').value === '');
	service.value = '';
	change(service);
	check('asking the service not to store what is sent is on from the start, and shows only for the service it works with',
		find('#ai-zero-retention').checked === true && find('#ai-zero-retention-row').hidden === true);
	enter({ 'ai-base-url': 'https://openrouter.ai/api/v1' });
	typeInto(find('#ai-base-url'));
	check('it appears for that service\'s address', find('#ai-zero-retention-row').hidden === false);
	enter({ 'ai-base-url': 'https://openrouter.ai.example.test/v1' });
	typeInto(find('#ai-base-url'));
	check('an address that only looks like it is another service', find('#ai-zero-retention-row').hidden === true);
	enter({ 'ai-base-url': 'http://localhost:11434/v1' });
	typeInto(find('#ai-base-url'));
	check('an address on this computer needs no key', find('#ai-key').placeholder === words.noKeyNeeded);
	enter({ 'ai-base-url': '' });
	typeInto(find('#ai-base-url'));

	act('remove');
	check('with nothing to remove, Remove keeps its place and says why', storedSettings() === null && status() === words.nothingToRemove);

	// ---- the feature list comes from the manifest
	const rendered = Array.from(dialog.querySelectorAll('.ai-feature'), row => row.dataset.feature);
	check('every built Workbench feature has one row, grouped by family',
		JSON.stringify(rendered) === JSON.stringify([...writing.map(entry => entry.id), ...checkFeatures, 'testing-coach']), rendered.join(', '));
	check('nothing is on by default', Array.from(dialog.querySelectorAll('.ai-feature-toggle, #ai-coach, #ai-pixels')).every(box => box.checked === false));
	workbenchFeatures.forEach(entry => {
		const block = find(`.ai-feature[data-feature="${entry.id}"]`);
		const listed = Array.from(block.querySelectorAll('.ai-sent li')).map(item => item.textContent);
		const expected = FettleAi.contextFieldsFor(entry.id).map(field => copy.fieldLabels[field]);
		check(`${entry.id} lists exactly what it would send, and in what words`,
			JSON.stringify(listed) === JSON.stringify(expected), `${listed.join(' | ')} vs ${expected.join(' | ')}`);
		check(`${entry.id} says plainly whether page content travels`,
			block.textContent.includes(copy.sendsPageContent) === FettleAi.effectiveDeclaration(entry.id).sendsPageContent);
		check(`${entry.id} offers a switch for each narrowing it declares, and shows any automatic sending outside its disclosure`,
			block.querySelectorAll('.ai-context-option').length === entry.options.length
			&& entry.options.every(option => Boolean(block.querySelector(`.ai-context-option[value="${option.id}"]`).closest('details')) === !option.autoRun));
	});
	check('summary drafting includes the evidence notes by default', find('.ai-feature[data-feature="summary-draft"] .ai-context-option[value="evidenceNotes"]').checked === true);

	// ---- Advanced
	const extras = () => Array.from(dialog.querySelectorAll('.ai-more'));
	check('models, prompts and what is sent are out of the way at first', extras().length === workbenchFeatures.length && extras().every(node => node.hidden));
	const advanced = page.querySelector('#ai-advanced');
	advanced.checked = true;
	change(advanced);
	check('Advanced shows them before anything is set up, and is remembered', extras().every(node => !node.hidden) && window.localStorage.getItem('a11yAiAdvanced') === '1');
	reopen();
	check('it is still on when the page opens again', extras().every(node => !node.hidden) && dialog.closest('.settings-page').querySelector('#ai-advanced').checked);
	const again = dialog.closest('.settings-page').querySelector('#ai-advanced');
	again.checked = false;
	change(again);
	check('turned off, nothing is left stored for it', window.localStorage.getItem('a11yAiAdvanced') === null && extras().every(node => node.hidden));
}

function rememberBeforeKey() {
	turn('#ai-remember-key', true);
	check('the choice to remember a key is stored on its own, with no key', storedSettings().rememberKey === true && rememberedKey() === null && !storedText().includes('apiKey'));
	reopen();
	check('it is still on when the page opens again', find('#ai-remember-key').checked === true);
	enter({ 'ai-base-url': BASE_URL, 'ai-key': KEY });
	act('save');
	check('a key saved later is remembered with no second choice', rememberedKey() === KEY);
	act('remove');
	check('removing the settings takes the choice and the key', storedSettings().rememberKey === false && rememberedKey() === null && session() === null
		&& find('#ai-remember-key').checked === false);
}

// The page checks and the Testing coach share one stored flag, and each keeps
// its own switch.
function checksAndCoach() {
	check('Page checks holds the checks, each usable on its own',
		JSON.stringify(Array.from(dialog.querySelectorAll('.ai-check-toggle'), box => box.value)) === JSON.stringify(checkFeatures)
		&& Array.from(dialog.querySelectorAll('.ai-check-toggle')).every(box => !box.disabled && box.closest('[data-ai-card="checks"]')));
	turnFeature('summary-draft', true);
	check('a writing switch leaves the coach question unanswered', !('coach' in storedSettings()) && !('coachGrounding' in storedSettings()), storedText());
	turnFeature('summary-draft', false);
	const base = storedSettings();

	window.localStorage.setItem('a11yAiSettings', JSON.stringify(Object.assign({}, base, {
		enabled: false, coach: true, features: { 'answer-cross-check': true, 'evidence-gap-sweep': false },
	})));
	reopen();
	check('with AI help off, a page check stored on reads as off', featureBox('answer-cross-check').checked === false);
	turnFeature('summary-draft', true);
	check('and turning on something else does not start it', storedSettings().features['answer-cross-check'] === false && storedSettings().enabled === true, storedText());
	turnFeature('summary-draft', false);

	turnFeature('answer-cross-check', true);
	let stored = storedSettings();
	check('a page check runs without the coach: the shared flag is on and the coach\'s own switch is off',
		stored.enabled === true && stored.coach === true && stored.features['testing-coach'] === false
		&& stored.features['answer-cross-check'] === true && stored.features['evidence-gap-sweep'] === false, storedText());
	reopen();
	check('and the page shows them that way', featureBox('answer-cross-check').checked === true && find('#ai-coach').checked === false);

	turn('#ai-coach', true);
	find('#ai-coach-grounding').value = 'model';
	change(find('#ai-coach-grounding'));
	stored = storedSettings();
	check('turning the coach on stores the answer, where its notes come from and its own switch',
		stored.coach === true && stored.coachGrounding === 'model' && stored.features['testing-coach'] === true
		&& stored.features['answer-cross-check'] === true, storedText());
	reopen();
	check('the page opens again with the coach on and that choice', find('#ai-coach').checked === true && find('#ai-coach-grounding').value === 'model');
	turn('#ai-coach', false);
	stored = storedSettings();
	check('turning the coach off stops it and leaves the page check running',
		stored.enabled === true && stored.coach === true && stored.features['testing-coach'] === false && stored.features['answer-cross-check'] === true, storedText());

	act('all-on');
	stored = storedSettings();
	check('Turn on all turns on every writing feature, and leaves pictures, automatic drafting and the coach alone',
		writing.every(entry => stored.features[entry.id] === true) && stored.pixelsEnabled !== true && stored.features['testing-coach'] === false
		&& !(((stored.contextOptions || {})['summary-draft'] || {}).autoDraft), storedText());
	check('the same button then turns them all off', !find('[data-act="all-on"]') && Boolean(find('[data-act="all-off"]')));
	act('all-off');
	stored = storedSettings();
	check('Turn off all leaves the page check running', writing.every(entry => stored.features[entry.id] === false)
		&& stored.features['answer-cross-check'] === true && stored.enabled === true, storedText());
	turnFeature('answer-cross-check', false);
	check('with nothing left on, AI help is off', storedSettings().enabled === false && storedSettings().coach === false, storedText());

	['curated', 'wcag-sources'].forEach(mode => {
		window.localStorage.setItem('a11yAiSettings', JSON.stringify(Object.assign({}, stored, { coachGrounding: mode })));
		reopen();
		check(`a stored ${mode} choice shows as the one chosen`, find('#ai-coach-grounding').value === mode);
		act('save');
		check(`and saving the connection keeps it`, storedSettings().coachGrounding === mode);
	});

	const picture = workbenchFeatures.find(entry => entry.family === 'coach' && entry.optIn === 'pixels');
	if (picture) {
		turnFeature(picture.id, true);
		check('a check that needs pictures never turns on sending them, and says what it needs',
			storedSettings().pixelsEnabled !== true && status('checks') === words.picturesNeeded);
		turnFeature(picture.id, false);
	}

	act('remove');
	check('removing the AI settings clears the coach answer with the rest', !('coach' in storedSettings()) && !('coachGrounding' in storedSettings()), storedText());
}

function savingTheConnection() {
	enter({ 'ai-base-url': BASE_URL, 'ai-model': 'example-text-model', 'ai-vision-model': 'example-vision-model', 'ai-key': KEY });
	// A row stored now must not lose what is typed in the connection.
	turnFeature('summary-draft', true);
	turn('.ai-feature[data-feature="summary-draft"] .ai-context-option[value="evidenceNotes"]', false);
	check('a row keeps its change at once and leaves the connection being typed alone',
		storedSettings().contextOptions['summary-draft'].evidenceNotes === false && storedSettings().baseUrl === ''
		&& find('#ai-base-url').value === BASE_URL && find('#ai-key').value === KEY && session() === null, storedText());
	act('save');
	const preferences = storedSettings();
	check('the preferences keep the address, the models and the switches',
		preferences.baseUrl === BASE_URL && preferences.model === 'example-text-model' && preferences.visionModel === 'example-vision-model'
		&& preferences.enabled === true && preferences.features['summary-draft'] === true && preferences.zeroDataRetention === true, storedText());
	check('the preferences never hold the key, which is held for this session only', !storedText().includes(KEY) && session().apiKey === KEY && rememberedKey() === null);
	check('saving an untouched coach leaves its question unanswered', !('coach' in preferences) && !('coachGrounding' in preferences));
	check('the narrowed feature no longer lists the evidence notes, and names the host',
		!Array.from(dialog.querySelectorAll('.ai-feature[data-feature="summary-draft"] .ai-sent li')).some(item => item.textContent === copy.fieldLabels.evidenceNotes)
		&& find('.ai-feature[data-feature="summary-draft"] .ai-sent').textContent.includes(copy.sendsTo(HOST)));
	check('one line then names the service in place of what AI help adds, and the key is never printed',
		!find('.ai-info') && find('.ai-connected').textContent.includes(HOST) && find('#ai-key').value === '' && !dialog.innerHTML.includes(KEY));

	turn('#ai-zero-retention', false);
	check('asking the service not to store what is sent can be turned off', storedSettings().zeroDataRetention === false);
	turn('#ai-zero-retention', true);
	check('and on again', storedSettings().zeroDataRetention === true);

	turn('#ai-remember-key', true);
	check('remembering the key takes the one already in use, with no second entry', rememberedKey() === KEY && !storedText().includes(KEY));
	turn('#ai-remember-key', false);
	check('turning it off takes the key off this device at once, and keeps it for the session', rememberedKey() === null && session().apiKey === KEY);
	turn('#ai-remember-key', true);
}

// A key goes only to the service it was entered for.
async function keyAndAddress() {
	const OTHER = 'https://other.example.test/v1';
	requested.length = 0;
	enter({ 'ai-base-url': OTHER });
	typeInto(find('#ai-base-url'));
	change(find('#ai-base-url'));
	await settle(TYPING_PAUSE_MS);
	act('test');
	act('check-model');
	await settle();
	check('a saved key is never sent to another address typed since', requested.length === 0, requested.join(', '));
	act('save');
	await settle();
	check('saving the new address drops the key held for the old one, from this session and this device',
		storedSettings().baseUrl === OTHER && session().apiKey === '' && rememberedKey() === null && requested.length === 0, `${JSON.stringify(session())} | ${requested.join(', ')}`);
	check('and says so', status() === words.keyDropped('other.example.test'), status());
	enter({ 'ai-base-url': BASE_URL, 'ai-key': KEY });
	act('save');
	check('a key typed with the new address is kept for it', session().apiKey === KEY && rememberedKey() === KEY);
	enter({ 'ai-base-url': `https://${HOST}/api/v2` });
	act('save');
	check('another path at the same service keeps its key', session().apiKey === KEY && rememberedKey() === KEY);
	enter({ 'ai-base-url': BASE_URL });
	act('save');
	await settle();
}

async function testAndUsage() {
	requested.length = 0;
	act('test');
	await settle(60);
	check('the connection test asks for the model list, then for one completion',
		requested.filter(url => /\/chat\/completions$/.test(url)).length === 1
		&& requested.findIndex(url => /\/models$/.test(url)) >= 0
		&& requested.findIndex(url => /\/models$/.test(url)) < requested.findIndex(url => /\/chat\/completions$/.test(url)), requested.join(', '));
	check('the connection test says the service answered', status() === copy.testPassed(2), status());
	check('what has been spent then shows on one line', find('#ai-usage').hidden === false
		&& find('#ai-usage').textContent.includes(copy.spendOf('£12.40', '£50.00', '14 August 2026')), find('#ai-usage').textContent);
	check('the session counter says when counting began', find('#ai-usage').textContent.includes(copy.sessionHeading)
		&& find('#ai-usage').textContent.includes(copy.sessionHint));
	completionsWithheld = true;
	act('test');
	await settle(60);
	check('a completion withheld after the model list answered is named as a blocked reply', status() === copy.errors['blocked-reply'], status());
	completionsWithheld = false;
}

function removeAndUndo() {
	const before = storedText();
	act('remove');
	check('removing the settings clears them, the session key and the remembered key',
		storedSettings().baseUrl === '' && storedSettings().enabled === false && session() === null && rememberedKey() === null, storedText());
	check('it says so and offers Undo, holding the key nowhere but this page\'s memory', status().startsWith(words.removed)
		&& document.activeElement === find('[data-act="undo-remove"]') && !JSON.stringify(Object.entries(window.localStorage)).includes(KEY)
		&& !JSON.stringify(Object.entries(window.sessionStorage)).includes(KEY) && !document.documentElement.innerHTML.includes(KEY));
	act('undo-remove');
	const preferences = text => {
		const value = JSON.parse(text);
		delete value.connectionRevision;
		return value;
	};
	check('Undo puts back the settings and the key', same(preferences(storedText()), preferences(before)) && session().apiKey === KEY && rememberedKey() === KEY, storedText());
	act('remove');
	turnFeature('summary-draft', true);
	act('undo-remove');
	check('Undo protects a newer change and says why', find('[data-act="undo-remove"]').hidden
		&& storedSettings().features['summary-draft'] === true && status() === words.undoChanged);
	turnFeature('summary-draft', false);
	enter({ 'ai-base-url': BASE_URL, 'ai-key': KEY });
	act('save');
	act('remove');
	reopen();
	check('closing Settings ends it too', find('[data-act="undo-remove"]').hidden === true && session() === null);
}

// ---- The model is chosen from a list ------------------------------------
//
// With no list in the configuration the saved service can be asked for one.
// Each model field is then a filter over
// that list: typing narrows it, text that is no listed name can be used as
// the name itself, and each feature may name a model of its own.

// A draft stays unsent even after the previous discovery pause.
const TYPING_PAUSE_MS = 750;

// One model field's filtered list, driven the way an auditor drives it.
function pickerIn(root, win, id) {
	const picker = root.querySelector(`[data-model-picker="${id}"]`);
	const radios = () => Array.from(picker.querySelectorAll('.ai-model-radio'));
	return {
		node: picker,
		filter: picker ? picker.querySelector('.ai-model-filter') : null,
		store: picker ? picker.querySelector('.ai-model-value') : null,
		list: picker ? picker.querySelector('.picker-list') : null,
		count: () => picker.querySelector('.picker-count').textContent,
		values: () => radios().map(radio => radio.value),
		names: () => radios().map(radio => radio.closest('label').querySelector('.picker-option-name').textContent),
		meta: value => radios().find(radio => radio.value === value)?.closest('label').querySelector('.picker-option-note')?.textContent || '',
		checked: () => radios().filter(radio => radio.checked).map(radio => radio.value),
		type(text) {
			this.filter.value = text;
			this.filter.dispatchEvent(new win.Event('input', { bubbles: true }));
		},
		choose(value) {
			const radio = radios().find(item => item.value === value);
			if (!radio) return false;
			radio.checked = true;
			radio.dispatchEvent(new win.Event('change', { bubbles: true }));
			return true;
		},
		fold: () => picker.querySelector('.ai-model-fold'),
		openFold() {
			const fold = picker.querySelector('.ai-model-fold');
			if (!fold) return;
			fold.open = true;
			fold.dispatchEvent(new win.Event('toggle'));
		},
	};
}
const pickerFor = id => pickerIn(dialog, window, id);
const same = (list, expected) => JSON.stringify(list) === JSON.stringify(expected);
const openDisclosure = details => {
	details.open = true;
	details.dispatchEvent(new window.Event('toggle'));
};

async function modelChoices() {
	const SECOND = 'https://second.example.test/v1';
	const modelsLine = () => find('#ai-models-status').textContent;
	check('with no address and no key the model fields are text inputs and nothing is being loaded',
		!find('.ai-model-picker') && find('#ai-model').type === 'text' && modelsLine() === '');

	// ---- Asking once the connection is saved ---------------------------
	const address = () => find('#ai-base-url');
	const keyField = () => find('#ai-key');
	const modelRequests = host => requested.filter(url => url === `${host}/models`).length;
	requested.length = 0;
	address().value = SECOND;
	change(address());
	typeInto(address());
	await settle(TYPING_PAUSE_MS);
	check('an address with no key beside it is not asked for its list', requested.length === 0, requested.join(', '));
	keyField().value = KEY;
	for (const partial of ['https', 'https://', 'second.example.test/v1', 'ftp://second.example.test/v1']) {
		address().value = partial;
		change(address());
		typeInto(address());
	}
	await settle(TYPING_PAUSE_MS);
	check('a half-typed address, or one that names no web host, is never asked', requested.length === 0 && modelsLine() === '', requested.join(', '));
	// The key goes to an https address, or to this machine, and nowhere else.
	address().value = 'http://plain.example.test/v1';
	change(address());
	typeInto(address());
	act('save');
	check('a plain http address elsewhere is not asked, so the key is not sent to it', requested.length === 0, requested.join(', '));
	check('the address field reports why and keeps focus', address().getAttribute('aria-invalid') === 'true' && document.activeElement === address());
	address().value = 'http://127.0.0.1:8123/v1';
	typeInto(address());
	act('save');
	check('a saved http address on this machine is asked', modelRequests('http://127.0.0.1:8123/v1') === 1, requested.join(', '));
	await settle();

	requested.length = 0;
	const TYPED = 'https://typed.example.test/v1';
	address().value = TYPED;
	keyField().value = KEY;
	typeInto(address());
	change(address());
	await settle(TYPING_PAUSE_MS);
	check('typing, pausing and leaving the field send nothing', requested.length === 0 && storedSettings().baseUrl !== TYPED, requested.join(', '));
	act('save');
	check('saving sends the key to the saved service for its list',
		modelRequests(TYPED) === 1 && storedSettings().baseUrl === TYPED && headersSeen[headersSeen.length - 1] === `Bearer ${KEY}`, requested.join(', '));
	await settle();
	check('the fields then offer that list', !!pickerFor('ai-model').node && modelsLine() === copy.modelsLoaded(2), modelsLine());
	typeInto(address());
	await settle(TYPING_PAUSE_MS);
	check('a list is kept for its address and key, and not asked for twice', modelRequests(TYPED) === 1, requested.join(', '));
	keyField().value = 'sk-not-a-real-key-other';
	change(keyField());
	act('save');
	check('another saved key at the same address is asked afresh', modelRequests(TYPED) === 2
		&& headersSeen[headersSeen.length - 1] === 'Bearer sk-not-a-real-key-other', requested.join(', '));
	await settle();
	keyField().value = KEY;
	act('save');
	await settle();

	// A replaced connection's request ends when the new connection is saved.
	const SLOW = 'https://slow.example.test/v1';
	const AFTER = 'https://after.example.test/v1';
	requested.length = 0;
	address().value = SLOW;
	keyField().value = KEY;
	act('save');
	check('a slow listing shows as loading', modelRequests(SLOW) === 1 && modelsLine() === copy.modelsLoading);
	address().value = AFTER;
	typeInto(address());
	check('the draft address sends nothing', modelRequests(AFTER) === 0);
	keyField().value = KEY;
	act('save');
	check('saving a new address ends the request in flight',
		aborted.includes(`${SLOW}/models`), aborted.join(', '));
	await settle(260);
	const replaced = pickerFor('ai-model');
	replaced.openFold();
	check('the list shown is the one for the address the page now holds',
		modelRequests(AFTER) === 1 && replaced.values().includes('example-text-model')
		&& !dialog.innerHTML.includes('example-slow-model'), replaced.values().join(', '));
	address().value = SLOW;
	keyField().value = KEY;
	act('save');
	check('the abandoned address was not remembered as answered, so it is asked again', modelRequests(SLOW) === 2, requested.join(', '));
	await settle(260);
	const finished = pickerFor('ai-model');
	finished.openFold();
	check('and its own list arrives when it is left to finish', finished.values().includes('example-slow-model'), finished.values().join(', '));

	// ---- The filtered list --------------------------------------------
	address().value = SECOND;
	keyField().value = KEY;
	// Whatever the earlier lists left chosen, the model is set afresh here.
	act('save');
	await settle();
	check('the service is asked for its list once', modelRequests(SECOND) === 1, requested.join(', '));
	const text = pickerFor('ai-model');
	text.type('example-text-model');
	text.choose('example-text-model');
	text.type('');
	requested.length = 0;
	act('save');
	await settle();
	const vision = pickerFor('ai-vision-model');
	check('saving does not ask again for a list already held', modelRequests(SECOND) === 0, requested.join(', '));
	check('the text model is a filter over a radio list, holding the stored model',
		!!text.node && text.filter.type === 'search' && text.list.getAttribute('role') === 'radiogroup'
		&& text.store.id === 'ai-model' && text.store.value === 'example-text-model' && storedSettings().model === 'example-text-model'
		&& same(text.checked(), ['example-text-model']), text.node ? text.values().join(', ') : 'no picker');
	check('the filter is labelled, the list takes the same name, and the filter is described by its hint and its count',
		find('label[for="ai-model-filter"]')?.textContent === words.textModel
		&& text.list.getAttribute('aria-labelledby') === 'ai-model-label'
		&& text.filter.getAttribute('aria-describedby') === 'ai-model-hint ai-model-count');
	check('the count line is a polite live region, and says how many models there are and which is chosen',
		text.node.querySelector('.picker-count').getAttribute('aria-live') === 'polite'
		&& text.count() === copy.modelCountAll(2, 'example-text-model'), text.count());
	// At rest the list shows what is chosen, and the rest sits behind one
	// disclosure drawn when it is opened.
	check('at rest the list shows the chosen model and folds the rest',
		same(text.values(), ['example-text-model']) && text.fold()?.querySelector('summary').textContent === copy.modelShowAll(1), text.values().join(', '));
	text.openFold();
	check('opening the fold lists the other models', same(text.values(), ['example-text-model', 'example-vision-model']), text.values().join(', '));
	check('the image model opens on following the text model, and offers every model while none is marked for images',
		!!vision.node && vision.store.value === '' && vision.names()[0] === words.sameAsText && same(vision.checked(), [''])
		&& (vision.openFold(), same(vision.values(), ['', 'example-text-model', 'example-vision-model'])), vision.node ? vision.values().join(', ') : 'no picker');

	text.type('VISION');
	check('typing filters the list, whatever the case',
		text.values()[0] === 'example-vision-model' && !text.values().includes('example-text-model'), text.values().join(', '));
	check('the count line says how many of the models are shown, and nothing chosen has changed',
		text.count() === copy.modelCount(1, 2, 'example-text-model') && text.store.value === 'example-text-model', text.count());
	text.type('example/typed-model');
	check('text that matches nothing is offered as the model name itself',
		same(text.values(), ['example/typed-model']) && text.names()[0] === copy.modelUseTyped('example/typed-model')
		&& text.count() === copy.modelCount(0, 2, 'example-text-model'), `${text.names().join(', ')} | ${text.count()}`);
	text.choose('example/typed-model');
	check('choosing it makes it the model, and the count line says so',
		text.store.value === 'example/typed-model' && text.count() === copy.modelCount(0, 2, 'example/typed-model'), text.count());
	text.type('example-text');
	check('part of a listed name still offers the typed text beside the matches',
		same(text.values(), ['example-text-model', 'example-text']), text.values().join(', '));
	text.type('two words');
	check('text that could not be a model name is not offered', text.values().length === 0 && text.list.hidden === true);
	text.type('');

	// A feature's own model, behind that feature's own disclosure.
	const disclosure = id => find(`.ai-feature[data-feature="${id}"] details[data-feature-model="${id}"]`);
	check('each feature row keeps its own model behind a closed disclosure whose name ends with the feature',
		workbenchFeatures.every(({ id }) => disclosure(id)?.open === false && disclosure(id).querySelector('summary').getAttribute('aria-label').startsWith(words.more)));
	const own = pickerFor('ai-feature-model-summary-draft');
	check('a feature\'s list is not drawn while its disclosure is closed', !!own.node && own.values().length === 0);
	openDisclosure(disclosure('summary-draft'));
	check('the feature\'s own model is the same filtered list, following the text model until another is chosen, with no further disclosure inside it',
		own.filter.type === 'search' && find(`label[for="${own.filter.id}"]`)?.textContent === copy.featureModelName(words.featureLabels['summary-draft'])
		&& own.store.value === '' && own.names()[0] === words.sameAsText && same(own.checked(), [''])
		&& same(own.values(), ['', 'example-text-model', 'example-vision-model']) && !own.fold(), own.names().join(', '));
	own.type('vision');
	check('its filter narrows it and its count follows',
		same(own.values(), ['', 'example-vision-model', 'vision']) && own.count() === copy.modelCount(1, 2, words.sameAsText), `${own.values().join(', ')} | ${own.count()}`);
	own.choose('example-vision-model');
	check('a feature\'s own model is stored as it is chosen, against that feature alone',
		same(storedSettings().featureModels, { 'summary-draft': 'example-vision-model' }) && !('typedFeatureModels' in storedSettings()), storedText());
	check('while the text model being chosen above still waits for Save connection', storedSettings().model === 'example-text-model' && text.store.value === 'example/typed-model');
	act('save');
	check('a model name typed into the filter and chosen is the one stored', storedSettings().model === 'example/typed-model', storedSettings().model);
	check('the choices live in the preferences, never in the audit', !String(window.localStorage.getItem('a11yAuditData')).includes('featureModels'));
	reopen();
	await settle();
	{
		const kept = pickerFor('ai-model');
		check('a stored model the list does not hold stays chosen as itself',
			kept.store.value === 'example/typed-model' && same(kept.checked(), ['example/typed-model'])
			&& kept.count() === copy.modelCountAll(2, 'example/typed-model'), `${kept.values().join(', ')} | ${kept.count()}`);
		check('the list was not fetched again', modelRequests(SECOND) === 0);
		act('save');
		check('saving again without touching the fields keeps the unlisted model', storedSettings().model === 'example/typed-model');
	}

	// A feature's own model takes any name the same way, remembered as typed.
	openDisclosure(disclosure('summary-draft'));
	let mine = pickerFor('ai-feature-model-summary-draft');
	mine.type('example/own-typed-model');
	check('a name the feature\'s list does not hold is offered as itself', mine.names().includes(copy.modelUseTyped('example/own-typed-model')), mine.names().join(', '));
	mine.choose('example/own-typed-model');
	check('a name typed for a feature is stored for that feature, and remembered as typed',
		storedSettings().featureModels['summary-draft'] === 'example/own-typed-model' && same(storedSettings().typedFeatureModels, ['summary-draft']), storedText());
	reopen();
	await settle();
	openDisclosure(disclosure('summary-draft'));
	mine = pickerFor('ai-feature-model-summary-draft');
	check('the typed name is then shown chosen as itself',
		mine.store.value === 'example/own-typed-model' && same(mine.checked(), ['example/own-typed-model']) && mine.names().includes('example/own-typed-model'), mine.names().join(', '));
	{
		const listed = [{ id: 'example-text-model' }, { id: 'example-vision-model' }];
		const offered = FettleAi.offeredWithTyped(listed, storedSettings().featureModels, storedSettings().typedFeatureModels);
		const sent = featureModels => FettleAi.modelFor('summary-draft', { model: 'example/typed-model', featureModels, models: FettleAi.offeredWithTyped(listed, featureModels, []) });
		check('a request for that feature goes to the typed name, and a choice the list has dropped goes to the text model',
			FettleAi.modelFor('summary-draft', { model: 'example/typed-model', featureModels: storedSettings().featureModels, models: offered }) === 'example/own-typed-model'
			&& sent({ 'summary-draft': 'example/withdrawn-model' }) === 'example/typed-model');
	}
	mine.choose('example-vision-model');
	check('choosing a listed model again stores it as a plain choice',
		storedSettings().featureModels['summary-draft'] === 'example-vision-model' && !('typedFeatureModels' in storedSettings()), storedText());

	// A connection test waits for the new connection to be saved.
	{
		const THIRD = 'https://third.example.test/v1';
		requested.length = 0;
		headersSeen.length = 0;
		enter({ 'ai-key': 'sk-not-a-real-key-typed', 'ai-base-url': THIRD });
		change(address());
		act('test');
		await settle(80);
		check('Test connection waits for Save connection before using a draft address and key',
			requested.length === 0 && storedSettings().baseUrl === SECOND && status() === words.saveBeforeTest, requested.join(', '));
		act('save');
		await settle();
		requested.length = 0;
		act('test');
		await settle(80);
		check('Test connection asks the newly saved service',
			requested.some(url => url === `${THIRD}/models`) && requested.some(url => url === `${THIRD}/chat/completions`)
			&& !requested.some(url => url.startsWith(SECOND)), requested.join(', '));
		check('and says the saved service answered', status() === copy.testPassed(2) && storedSettings().baseUrl === THIRD);

		// ---- Check this model -----------------------------------------
		requested.length = 0;
		bodiesSeen.length = 0;
		act('check-model');
		check('while the model is asked the status line says so', status() === copy.modelChecking);
		await settle(80);
		const probe = JSON.parse(bodiesSeen[bodiesSeen.length - 1] || '{}');
		check('the check is one completion of a single token, to the model on the page, with no listing first',
			same(requested, [`${THIRD}/chat/completions`]) && probe.model === 'example/typed-model' && probe.max_tokens === 1
			&& Array.isArray(probe.messages) && probe.messages.length === 1, `${requested.join(', ')} | ${bodiesSeen[bodiesSeen.length - 1]}`);
		check('the check carries nothing from the audit', !String(bodiesSeen[bodiesSeen.length - 1]).includes('AI settings smoke'));
		check('a model that answers is reported as having answered', status() === copy.modelCheckPassed('example/typed-model'), status());
		address().value = 'https://down.example.test/v1';
		keyField().value = KEY;
		act('save');
		await settle();
		act('check-model');
		await settle(80);
		check('a model the service turns down is reported in the service\'s own words',
			status() === `${copy.errors.forbidden} ${copy.serviceSaid('Key not allowed here')}`, status());
		address().value = '';
		act('check-model');
		check('with no address the check identifies that field', document.activeElement === address() && address().getAttribute('aria-invalid') === 'true');
		act('test');
		check('with no address the test identifies that field', document.activeElement === address() && address().getAttribute('aria-invalid') === 'true');
		enter({ 'ai-base-url': SECOND, 'ai-key': KEY });
		act('save');
		await settle();
	}

	// A stored choice absent from the offered list reads as the text model.
	window.localStorage.setItem('a11yAiSettings', JSON.stringify(Object.assign(storedSettings(), {
		featureModels: { 'summary-draft': 'example/withdrawn-model', 'not-a-feature': 'example-text-model' },
	})));
	reopen();
	check('a feature’s withdrawn model clears the choice and falls back to the text model',
		find('#ai-feature-model-summary-draft').value === '' && !('summary-draft' in storedSettings().featureModels));

	// A list that cannot be loaded falls back to the text inputs, with the reason.
	enter({ 'ai-base-url': 'https://down.example.test/v1', 'ai-key': KEY });
	act('save');
	await settle();
	check('a list that cannot be loaded leaves the text inputs, holding the stored model',
		!find('.ai-model-picker') && find('#ai-model').type === 'text' && find('#ai-model').value === 'example/typed-model'
		&& find('#ai-feature-model-summary-draft').type === 'text');
	check('the status line says so and gives the reason',
		modelsLine() === `${copy.modelsFailed} ${copy.errors.forbidden} ${copy.serviceSaid('Key not allowed here')}`, modelsLine());
	enter({ 'ai-feature-model-summary-draft': 'example/own-model' });
	change(find('#ai-feature-model-summary-draft'));
	check('with no list a feature\'s own model can still be typed and stored', storedSettings().featureModels['summary-draft'] === 'example/own-model');

	// ---- What the service says about each model -------------------------
	{
		enter({ 'ai-base-url': 'https://detail.example.test/v1', 'ai-key': KEY });
		act('save');
		await settle();
		const detailed = pickerFor('ai-model');
		detailed.openFold();
		check('a context size the listing gives is shown after the model\'s name',
			detailed.meta('example/wide-model') === copy.modelContext('128,000')
			&& detailed.meta('example/window-model') === copy.modelContext('8,192')
			&& detailed.meta('example/bare-model') === '', detailed.values().map(value => `${value}: ${detailed.meta(value)}`).join(' | '));
		const forImages = pickerFor('ai-vision-model');
		forImages.openFold();
		check('the models for images are the ones the listing says take images',
			same(forImages.values().filter(value => value.startsWith('example/')), ['example/wide-model', 'example/eyes-model']), forImages.values().join(', '));
	}

	// ---- A long list ---------------------------------------------------
	{
		enter({ 'ai-base-url': 'https://many.example.test/v1', 'ai-key': KEY });
		act('save');
		await settle();
		const long = pickerFor('ai-model');
		check('a list of hundreds draws no row for a model until it is asked for, and says how many there are',
			long.values().length <= 1 && long.fold()?.querySelector('summary').textContent === copy.modelShowAll(300)
			&& long.count() === copy.modelCountAll(300, 'example/typed-model'), `${long.values().length} rows, ${long.count()}`);
		long.type('model-29');
		check('the filter narrows hundreds to the few that match',
			long.values().filter(value => value.startsWith('example/model-29')).length === 11
			&& long.count() === copy.modelCount(11, 300, 'example/typed-model'), long.count());
		long.type('');
		long.openFold();
		check('opening the fold lists them all', long.values().filter(value => value.startsWith('example/model-')).length === 300);
	}
	act('remove');
	closeSettings(document);
}

// A configuration that offers its own list, which the service is not asked for.
async function configuredList() {
	const offered = [
		{ id: 'example/large-model', label: 'Example Large', note: 'largest, slowest', vision: true, apiKey: KEY },
		{ id: 'example/small-model', label: 'Example Small' },
		{ id: 'example/plain-model' },
	];
	requested.length = 0;
	const second = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', JSON.stringify({ projectDetails: {}, samplePages: [], checklist: {}, findings: [], elementInventory: {} }));
			win.localStorage.setItem('a11yAiSettings', JSON.stringify({
				version: 1, enabled: true, featureModels: { 'summary-draft': 'example/small-model', 'report-proofread': 'example/gone-model' },
			}));
			win.FettleAiConfig = { baseUrl: 'https://listed.example.test/v1', model: 'example/small-model', visionModel: 'example/unlisted-vision', apiKey: KEY, keyOrigin: 'https://listed.example.test', models: offered };
			win.fetch = fakeFetch;
		},
	});
	openSettingsPage(second.document, 'ai');
	await settle();
	const listed = second.document.querySelector('.ai-settings-overlay');
	const listedText = pickerIn(listed, second.window, 'ai-model');
	const listedVision = pickerIn(listed, second.window, 'ai-vision-model');
	check('a list in the configuration fills the field at once, and the service is not asked',
		!!listedText.node && listedText.store.value === 'example/small-model' && same(listedText.checked(), ['example/small-model'])
		&& !requested.some(url => /\/models$/.test(url)) && listed.querySelector('#ai-models-status').textContent === '',
		`${listedText.node ? listedText.values().join(', ') : 'no picker'} | ${requested.join(', ')}`);
	listedText.openFold();
	check('each model is listed by its label, with its id and its note after it',
		same(listedText.names(), ['Example Small', 'Example Large', 'example/plain-model'])
		&& /^example\/large-model\W+largest, slowest$/.test(listedText.meta('example/large-model'))
		&& listedText.meta('example/small-model') === 'example/small-model' && listedText.meta('example/plain-model') === '', listedText.names().join(' | '));
	check('the count line names the chosen model by its label', listedText.count() === copy.modelCountAll(3, 'Example Small'), listedText.count());
	listedText.type('LARGE');
	check('the filter reads a model\'s label as well as its id',
		listedText.values()[0] === 'example/large-model' && !listedText.values().includes('example/small-model'), listedText.values().join(', '));
	listedVision.openFold();
	check('the image model lists only the models marked for images, and keeps a stored one it does not list',
		same(listedVision.values(), ['', 'example/unlisted-vision', 'example/large-model'])
		&& listedVision.store.value === 'example/unlisted-vision' && same(listedVision.checked(), ['example/unlisted-vision']), listedVision.values().join(', '));
	check('nothing but the model fields reaches the page from an offered model', !listed.innerHTML.includes(KEY));
	check('a feature\'s stored choice from the list is shown, and one the list does not hold reads as the text model',
		listed.querySelector('#ai-feature-model-summary-draft').value === 'example/small-model'
		&& listed.querySelector('#ai-feature-model-report-proofread').value === '');
	second.close();
}

// The Scanner group is the same contract, panel-side.
function scannerPanel() {
	const panelMarkup = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.html'), 'utf8');
	const panelScript = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.js'), 'utf8');
	const bootScript = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'boot.js'), 'utf8');
	check('the Scanner panel carries an AI settings page',
		// The page is named by the plain heading over it.
		/<span class="section-title" id="settings-heading-ai">[^<]+<\/span>/.test(panelMarkup));
	['ai-state', 'ai-import-btn', 'ai-all-on-btn','ai-base-url', 'ai-model', 'ai-model-hint', 'ai-key', 'ai-remember-key', 'ai-remember-key-warning', 'ai-remember-key-hint', 'ai-zero-retention', 'ai-feature-list', 'ai-feedback-settings', 'ai-status'].forEach(id => {
		check(`the Scanner panel carries #${id}`, panelMarkup.includes(`id="${id}"`));
	});
	check('the Scanner key field is described by the line that says where the key comes from',
		panelMarkup.includes('id="ai-key-hint"') && /id="ai-key"[^>]*aria-describedby="ai-key-hint"/.test(panelMarkup.replace(/\s+/g, ' ')));
	check('the Scanner model field, in either form, is described by its hint',
		/id="ai-model-filter"[^>]*aria-describedby="ai-model-hint ai-model-count"/.test(panelMarkup.replace(/\s+/g, ' '))
		&& /id="ai-model"[^>]*aria-describedby="ai-model-hint"/.test(panelMarkup.replace(/\s+/g, ' ')));
	// The same choice, in the same words, with the cost read before the box.
	const panelPage = new JSDOM(panelMarkup).window.document;
	const panelText = (id) => (panelPage.getElementById(id)?.textContent || '').replace(/\s+/g, ' ').trim();
	const rememberSwitch = panelPage.getElementById('ai-remember-key');
	check('the Scanner offers the remember option under the Workbench\'s label',
		panelText(rememberSwitch.getAttribute('aria-labelledby')) === copy.rememberKeyLabel && words.remember === copy.rememberKeyLabel);
	check('the Scanner remember option is off until the auditor ticks it',
		!/id="ai-remember-key"[^>]*checked/.test(panelMarkup.replace(/\s+/g, ' ')));
	check('the Scanner states the same cost in sight, before the option',
		panelText('ai-remember-key-warning') === WorkbenchCopy.ai.rememberKeyWarning
		&& !panelPage.getElementById('ai-remember-key-warning').matches('.visually-hidden, [hidden]')
		&& orderedIn(panelMarkup, 'id="ai-remember-key-warning"', 'id="ai-remember-key"'));
	check('the Scanner remember option carries the same hint and points at it and the warning',
		panelText('ai-remember-key-hint') === WorkbenchCopy.ai.rememberKeyHint
		&& ['ai-remember-key-hint', 'ai-remember-key-warning'].every(id => rememberSwitch.getAttribute('aria-describedby').split(' ').includes(id)));
	check('the Scanner panel holds the key for the browser session and on the device only by choice',
		/ScannerAiSession\.(?:readKey|writeKey)\(/.test(panelScript) && /rememberKey/.test(panelScript));
	const workerScript = fs.readFileSync(path.join(ROOT, 'extension', 'background', 'service-worker.js'), 'utf8');
	check('the Scanner panel offers the same zero-retention switch, on before anything is stored',
		/id="ai-zero-retention"[^>]*checked/.test(panelMarkup.replace(/\s+/g, ' ')));
	check('the Scanner says where the restriction applies in the shared words',
		(/<p class="hint-text" id="ai-zero-retention-hint">([^<]+)<\/p>/.exec(panelMarkup) || [])[1] === copy.zeroRetentionHint,
		(/<p class="hint-text" id="ai-zero-retention-hint">([^<]+)<\/p>/.exec(panelMarkup) || [])[1]);
	check('the Scanner worker reads the session copy of the key before the remembered one',
		/const sessionKey = await ScannerAiSession\.readKey\(\)/.test(workerScript)
		&& /apiKey: sessionKey \|\| String\(preferences\.apiKey \|\| ''\)/.test(workerScript));
	// One owner for the session key: a rename in the panel that misses the
	// worker is the drift that leaves the worker reading a key nothing
	// writes, so the literal lives in the shared module and nowhere else.
	const aiSessionSource = fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'ai-session.js'), 'utf8');
	check('the session key is spelled in the shared module alone',
		/const SESSION_KEY = 'aiKey';/.test(aiSessionSource)
		&& !/'aiKey'/.test(panelScript) && !/'aiKey'/.test(workerScript));
	// A read or write that fails says so; answering it as "no key" hides a
	// quota refusal or an invalidated context behind a settings problem.
	check('the shared session store reports a failed read or write instead of swallowing it',
		(aiSessionSource.match(/console\.warn\(/g) || []).length === 2
		&& !/catch \([A-Za-z]+\) \{ ?\}/.test(aiSessionSource));
	check('the Scanner asks for the routing restriction where it builds the client',
		/extraBody: ScannerAiScanner\.providerPreferencesFor\(/.test(workerScript)
		&& /zeroDataRetention: preferences\.zeroDataRetention/.test(workerScript));
	check('the Scanner key field is a password field', /id="ai-key" type="password"|type="password" id="ai-key"/.test(panelMarkup.replace(/\s+/g, ' ')));
	check('the Scanner status line is a polite status region',
		/id="ai-status"[^>]*role="status"[^>]*aria-live="polite"/.test(panelMarkup));
	check('the Scanner renders its own features from the shared manifest',
		panelScript.includes("FettleAi.featuresForProduct('scanner')")
		&& panelScript.includes('FettleAi.effectiveDeclaration')
		&& panelScript.includes('FettleAi.contextFieldsFor'));
	check('the Scanner stores its configuration under its own key, in both files of the contract',
		panelScript.includes("'aiConfig'") && bootScript.includes("'aiConfig'"));
	check('the Scanner never writes its configuration into the audit session',
		!/session\.aiConfig/.test(panelScript));
	check('the Scanner does not proxy AI calls for the Workbench',
		!/aiConfig/.test(fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'export.js'), 'utf8')));
}

(async () => {
	pageBeforeSetUp();
	rememberBeforeKey();
	checksAndCoach();
	savingTheConnection();
	await settle();
	await keyAndAddress();
	await testAndUsage();
	removeAndUndo();
	await modelChoices();
	await configuredList();
	scannerPanel();
	boot.close();
	console.log(failures ? `\nFAILED (${failures})` : '\nAll Workbench AI settings checks passed');
	process.exit(failures ? 1 : 0);
})();
