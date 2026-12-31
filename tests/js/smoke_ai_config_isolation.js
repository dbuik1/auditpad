// Focused smoke for the invariant: AI configuration never enters auditData,
// an export, the stored audit, the rolling backup or the auto-save payload.
//
// The Workbench is booted for real through index.html's own script order,
// with an AI configuration seeded in every route it can arrive by and
// auditData deliberately poisoned with a nested credential. Every string the
// Workbench then writes is searched for the fixture key, the deny-listed key
// names and the configured host.
//
// The key's own storage rule is "never in localStorage unless the auditor
// ticks the remember option", and section 6 pins every side
// of that: nothing is written by default, a ticked save writes a11yAiKey and
// only a11yAiKey, a remembered key seeds a fresh boot's session store, the
// audit surfaces stay clean while it is remembered, and unticking, Remove AI
// settings and clearing all audit data each remove it.
//
// The fixture credential is an obvious non-secret, so this tracked file
// stays neutral while exercising the route a real key travels.
//
// Run: node tests/js/smoke_ai_config_isolation.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const path = require('path');
const { ROOT, bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const WorkbenchAuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
const AI_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).ai;
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));

const KEY = 'sk-not-a-real-key-0000';
const HOST = 'ai.example.test';
const BASE_URL = `https://${HOST}/api/v1`;
const ORIGIN = new URL(BASE_URL).origin;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('AI configuration isolation');

// ---- 1. The strip is structural, in the schema module -------------------

const poisoned = {
	checklist: {},
	preferences: { aiConfig: { apiKey: KEY, baseUrl: BASE_URL } },
	nested: [{ deeper: { Authorization: `Bearer ${KEY}` } }],
	fettleAiConfig: { apiKey: KEY },
};
const created = WorkbenchAuditSchema.create(JSON.parse(JSON.stringify(poisoned)));
const serialised = JSON.stringify(created);
check('a whole-audit document carries no credential, however deeply it was nested',
	!serialised.includes(KEY) && !serialised.includes('Bearer') && !serialised.includes('aiConfig'), serialised);
check('the strip reports what it removed, off the document itself',
	created.strippedCredentialPaths.length === 3
	&& !Object.keys(created).includes('strippedCredentialPaths'), JSON.stringify(created.strippedCredentialPaths));
check('every deny-listed name is stripped',
	WorkbenchAuditSchema.CREDENTIAL_KEYS.every(name => {
		const stripped = WorkbenchAuditSchema.create({ checklist: {}, [name]: 'x' });
		return !Object.prototype.hasOwnProperty.call(stripped, name);
	}));
check('stripping leaves the rest of the audit exactly as it was',
	JSON.stringify(WorkbenchAuditSchema.create({ checklist: { a: { answer: 'yes' } } }).checklist) === JSON.stringify({ a: { answer: 'yes' } }));
check('the direct-serialisation path shares the same strip',
	!JSON.stringify(WorkbenchAuditSchema.withoutCredentials(poisoned).data).includes(KEY)
	&& JSON.stringify(poisoned).includes(KEY), 'the caller keeps its own object');

// Feedback on AI results is kept in a store of its own and holds audit
// content from whichever audit it was given on, so no audit document may
// carry any: the same strip refuses it under either product's name for it,
// at any depth.
const FEEDBACK_MARKER = 'feedback-on-ai-results-marker';
const feedbackRecord = FettleAi.feedbackRecord({
	id: 'fb-isolation-1',
	product: 'workbench',
	feature: 'criterion-prose-polish',
	model: 'test-model',
	input: { reportText: FEEDBACK_MARKER },
	output: { rewritten: FEEDBACK_MARKER, changes: [], uncertain: false },
	verdict: 'useful',
	recordedAt: '2026-10-06T09:00:00.000Z',
});
{
	const carrying = { checklist: {}, aiFeedback: [feedbackRecord], preferences: { a11yAiFeedback: [feedbackRecord] }, findings: [{ id: 1, aiFeedback: feedbackRecord }] };
	const cleaned = WorkbenchAuditSchema.create(JSON.parse(JSON.stringify(carrying)));
	check('the feedback record under test is a real one', !!feedbackRecord && feedbackRecord.schema === FettleAi.FEEDBACK_SCHEMA);
	check('a whole-audit document carries no feedback on AI results, however deeply it was nested',
		!JSON.stringify(cleaned).includes(FEEDBACK_MARKER) && !JSON.stringify(cleaned).includes(FettleAi.FEEDBACK_SCHEMA)
		&& cleaned.strippedCredentialPaths.length === 3, JSON.stringify(cleaned.strippedCredentialPaths));
	check('the direct-serialisation path refuses feedback too',
		!JSON.stringify(WorkbenchAuditSchema.withoutCredentials(carrying).data).includes(FEEDBACK_MARKER));
}

// ---- 1b. Public references describe the remembered-key store ------------

const fs = require('fs');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
const PAGE = require(path.join(ROOT, 'app', 'workbench-settings-ai.js')).COPY;
[
	'docs/DESIGN_DECISIONS.md',
	'docs/OFFLINE_CAPABILITY.md',
].forEach(relative => {
	const text = fs.readFileSync(path.join(ROOT, relative), 'utf8');
	check(`${relative} no longer states that the key lives only in sessionStorage`,
		!/lives only in `sessionStorage`/.test(text) && !/lives only in sessionStorage/.test(text));
	check(`${relative} names the remembered-key store`, text.includes('a11yAiKey'));
});

// ---- 2. Resolution order at boot ----------------------------------------

const resolved = FettleAi.resolveConfig({
	globalConfig: { baseUrl: BASE_URL, model: 'g' },
	sessionConfig: { baseUrl: 'https://other.example.test/v1', model: 's', apiKey: KEY, keyOrigin: 'https://other.example.test' },
	preferences: { enabled: true, baseUrl: 'from-preferences', model: 'p' },
});
check('a local development include sets the address and model', resolved.baseUrl === BASE_URL && resolved.model === 'g');
check('the key is withheld when the include changes its origin', !resolved.apiKey && resolved.keyWithheld && !resolved.available);
check('the session key still works when the include uses its origin',
	FettleAi.resolveConfig({ globalConfig: { baseUrl: BASE_URL }, sessionConfig: { baseUrl: BASE_URL, model: 's', apiKey: KEY, keyOrigin: ORIGIN } }).apiKey === KEY);
check('a configuration with no key is not available',
	FettleAi.resolveConfig({ preferences: { enabled: true, baseUrl: BASE_URL, model: 'm' } }).available === false);
check('preferences alone still supply the address and the model',
	FettleAi.resolveConfig({ preferences: { baseUrl: BASE_URL, model: 'm' } }).baseUrl === BASE_URL);
// The offered models are the one list a configuration carries, and a
// credential written beside one must not come out the other side.
{
	const withModels = FettleAi.resolveConfig({
		sessionConfig: {
			baseUrl: BASE_URL, model: 'm', apiKey: KEY,
			models: [{ id: 'example/large-model', label: 'Example Large', apiKey: KEY, authorization: `Bearer ${KEY}` }, { id: KEY }],
		},
	});
	check('the offered models resolve to their four fields, with no credential among them',
		JSON.stringify(withModels.models) === JSON.stringify([{ id: 'example/large-model', label: 'Example Large', note: '', vision: false }]),
		JSON.stringify(withModels.models));
	check('a configuration that offers no models resolves to an empty list',
		FettleAi.resolveConfig({ preferences: { baseUrl: BASE_URL, model: 'm' } }).models.length === 0);
}

// ---- 3. Nothing seeded means nothing is offered -------------------------

const bare = bootWorkbench();
check('Settings › AI help opens with nothing set up', openSettingsPage(bare.document, 'ai'));
const bareDialog = bare.document.querySelector('.ai-settings-overlay');
check('the settings dialog opens with nothing configured', !!bareDialog);
check('the page says what AI help is, and names no service in use',
	!!bareDialog.querySelector('.ai-info') && !bareDialog.querySelector('.ai-connected'));
check('no feature is switched on by default',
	Array.from(bareDialog.querySelectorAll('.ai-feature-toggle, #ai-coach')).every(box => box.checked === false));
check('there is no master switch, and nothing to turn off with nothing on',
	!bareDialog.querySelector('#ai-enabled') && !bareDialog.querySelector('[data-act="all-off"]'));
check('the key field does not claim a key is saved',
	bareDialog.querySelector('#ai-key').placeholder !== PAGE.keyHeld);
check('no address is offered anywhere in the dialog',
	bareDialog.querySelector('#ai-base-url').value === '');
check('no model is named or listed anywhere in the dialog',
	bareDialog.querySelector('#ai-model').value === '' && bareDialog.querySelector('#ai-vision-model').value === ''
	&& !bareDialog.querySelector('.ai-model-picker')
	&& Array.from(bareDialog.querySelectorAll('.ai-feature-model')).every(control => control.value === ''));
check('the remember option is offered, and is off before the auditor asks for it',
	!!bareDialog.querySelector('#ai-remember-key') && bareDialog.querySelector('#ai-remember-key').checked === false);
check('nothing is remembered on this device before the auditor asks for it',
	bare.window.localStorage.getItem('a11yAiKey') === null);
bare.close();

// ---- 4. The whole Workbench, with a configuration in every route --------

const autosavePayloads = [];
const intervals = [];
const boot = bootWorkbench({
	beforeScripts(window) {
		window.localStorage.setItem('a11yAuditData', JSON.stringify({
			projectDetails: { 'project-title': 'Isolation smoke' },
			samplePages: [],
			checklist: {},
			findings: [],
			// Poisoned on purpose: nothing writes this, and the strip is what
			// makes that structural rather than a habit.
			preferences: { aiConfig: { apiKey: KEY, baseUrl: BASE_URL }, a11yAiFeedback: [feedbackRecord] },
			aiFeedback: [feedbackRecord],
		}));
		window.localStorage.setItem('a11yAiSettings', JSON.stringify({
			version: 1,
			enabled: true,
			baseUrl: BASE_URL,
			model: 'test-model',
			features: { 'summary-draft': true },
			// A credential written here by hand is dropped on read.
			apiKey: KEY,
		}));
		window.sessionStorage.setItem('fettleAiConfig', JSON.stringify({
			version: 1, baseUrl: BASE_URL, model: 'test-model', apiKey: KEY, keyOrigin: ORIGIN, source: 'gate',
		}));
		// The linked-file route, stubbed so its payload can be read.
		window.showSaveFilePicker = async () => ({
			name: 'audit.json',
			createWritable: async () => ({
				write: async payload => { autosavePayloads.push(String(payload)); },
				close: async () => {},
			}),
		});
		const nativeSetInterval = window.setInterval;
		window.setInterval = (callback, delay) => {
			intervals.push({ callback, delay });
			return nativeSetInterval(() => {}, 1e9);
		};
	},
});
const { window, document } = boot;

openSettingsPage(document, 'ai');
const dialog = document.querySelector('.ai-settings-overlay');
check('a seeded configuration reaches the dialog', dialog.querySelector('#ai-base-url').value === BASE_URL);
check('the dialog reports the key without printing it',
	dialog.querySelector('#ai-key').placeholder === PAGE.keyHeld && !dialog.innerHTML.includes(KEY));
check('the dialog names the service host in the disclosure, not the whole address',
	dialog.textContent.includes(AI_COPY.sendsTo(HOST)), dialog.textContent.slice(0, 300));
check('the dialog states what the enabled feature would send',
	dialog.textContent.includes(AI_COPY.fieldLabels.evidenceNotes)
	&& dialog.textContent.includes(AI_COPY.fieldLabels.samplePageNames));
check('the key written into the preferences by hand is dropped on read',
	!String(window.localStorage.getItem('a11yAiSettings')).includes(KEY),
	String(window.localStorage.getItem('a11yAiSettings')));
check('a key that arrived by the gate is not remembered on this device',
	window.localStorage.getItem('a11yAiKey') === null);
check('and the page does not say it is remembered', dialog.querySelector('#ai-remember-key').checked === false);

// Link the auto-save file, then write through it.
document.getElementById('autosave-btn').dispatchEvent(new window.Event('click', { bubbles: true }));

setTimeout(() => {
	// Drive a save the way a keystroke does, then the rolling backup the way
	// its timer does.
	const title = document.getElementById('project-title');
	if (title) {
		title.value = 'Isolation smoke run';
		title.dispatchEvent(new window.Event('input', { bubbles: true }));
	}
	const backupTimer = intervals.find(entry => entry.delay === 30000);
	check('the rolling backup timer was registered', !!backupTimer);
	if (backupTimer) backupTimer.callback();

	const surfaces = [
		['the stored audit', window.localStorage.getItem('a11yAuditData')],
		['the rolling backup', window.localStorage.getItem('a11yAuditData_backup')],
		['the auto-save payload', autosavePayloads.join('\n')],
	];
	check('the auto-save payload was captured', autosavePayloads.length > 0);
	surfaces.forEach(([name, payload]) => {
		const text = String(payload || '');
		check(`${name} was written`, text.length > 0);
		check(`${name} carries no key`, !text.includes(KEY), text.slice(0, 200));
		check(`${name} carries no bearer token`, !text.includes('Bearer'), text.slice(0, 200));
		check(`${name} carries no configured host`, !text.includes(HOST), text.slice(0, 200));
		check(`${name} carries no deny-listed key name`,
			WorkbenchAuditSchema.CREDENTIAL_KEYS.every(key => !text.includes(`"${key}"`)), text.slice(0, 200));
		check(`${name} carries no feedback on AI results`,
			!text.includes(FEEDBACK_MARKER) && !text.includes(FettleAi.FEEDBACK_SCHEMA) && !text.includes(feedbackRecord.id), text.slice(0, 200));
	});
	// The export is the fourth way out, built from the audit in memory.
	{
		const exported = [];
		const RealBlob = window.Blob;
		window.Blob = function (parts, init) { exported.push(parts.join('')); return new RealBlob(parts, init); };
		window.URL.createObjectURL = () => 'blob:isolation-smoke';
		window.URL.revokeObjectURL = () => {};
		window.HTMLAnchorElement.prototype.click = () => {};
		document.getElementById('export-json-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
		// The final review stands between the button and the file.
		const anyway = document.querySelector('.final-review-overlay [data-act="anyway"]');
		check('the final export review opened', !!anyway);
		if (anyway) anyway.dispatchEvent(new window.Event('click', { bubbles: true }));
		const text = exported.join('\n');
		check('the export was built', /"checklist"/.test(text), text.slice(0, 200));
		check('the export carries no feedback on AI results and no key',
			!text.includes(FEEDBACK_MARKER) && !text.includes(FettleAi.FEEDBACK_SCHEMA) && !text.includes(feedbackRecord.id)
			&& !text.includes('"aiFeedback"') && !text.includes('"a11yAiFeedback"') && !text.includes(KEY), text.slice(0, 200));
	}

	// ---- 5. Removing the configuration -----------------------------------
	const remove = dialog.querySelector('[data-act="remove"]');
	remove.dispatchEvent(new window.Event('click', { bubbles: true }));
	check('Remove AI settings removes the key from the browser session',
		window.sessionStorage.getItem('fettleAiConfig') === null);
	check('Remove AI settings turns every feature off',
		JSON.parse(window.localStorage.getItem('a11yAiSettings')).enabled === false);
	check('Remove AI settings says what has happened',
		document.querySelector('[data-ai-card="connection"] .settings-card-status').textContent.startsWith(PAGE.removed));

	// Clear all data's own three behaviours are pinned in tests/js/smoke_clear.js,
	// beside the rest of that path.

	boot.close();
	rememberOptionSection();
}, 40);

// ---- 6. The remember option, and the narrowed storage rule ---------------
//
// Written as its own boots because the point of each is what a *fresh* start
// finds in storage.

const AI_PREFERENCES = JSON.stringify({
	version: 1,
	enabled: true,
	baseUrl: BASE_URL,
	model: 'test-model',
	features: { 'summary-draft': true },
});

function openDialog(context) {
	openSettingsPage(context.document, 'ai');
	return context.document.querySelector('.ai-settings-overlay');
}

function clickAct(context, dialogEl, act) {
	dialogEl.querySelector(`[data-act="${act}"]`)
		.dispatchEvent(new context.window.Event('click', { bubbles: true }));
	return context.document.querySelector('.ai-settings-overlay');
}

function rememberOptionSection() {
	// 6a. Saving a key with the option off leaves this device untouched.
	const savedPayloads = [];
	const timers = [];
	const first = bootWorkbench({
		beforeScripts(window) {
			window.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails: { 'project-title': 'Remembered key smoke' },
				samplePages: [], checklist: {}, findings: [],
			}));
			window.localStorage.setItem('a11yAiSettings', AI_PREFERENCES);
			window.showSaveFilePicker = async () => ({
				name: 'audit.json',
				createWritable: async () => ({
					write: async payload => { savedPayloads.push(String(payload)); },
					close: async () => {},
				}),
			});
			const nativeSetInterval = window.setInterval;
			window.setInterval = (callback, delay) => {
				timers.push({ callback, delay });
				return nativeSetInterval(() => {}, 1e9);
			};
		},
	});

	let dialogEl = openDialog(first);
	check('the remember option sits inside a label that names it and says who else could read the key',
		[PAGE.remember, PAGE.rememberHint].every(words => dialogEl.querySelector('#ai-remember-key').closest('label')?.textContent.includes(words)),
		String(dialogEl.querySelector('#ai-remember-key').closest('label')?.textContent));

	dialogEl.querySelector('#ai-key').value = KEY;
	dialogEl = clickAct(first, dialogEl, 'save');
	check('a key saved with the option off is held for the session only',
		JSON.parse(first.window.sessionStorage.getItem('fettleAiConfig')).apiKey === KEY);
	check('a key saved with the option off is nowhere in localStorage',
		Object.keys(first.window.localStorage)
			.every(name => !String(first.window.localStorage.getItem(name)).includes(KEY)),
		JSON.stringify(Object.keys(first.window.localStorage)));

	// 6b. Turning it on writes exactly one thing.
	dialogEl.querySelector('#ai-remember-key').click();
	check('turning the option on remembers the key on this device',
		first.window.localStorage.getItem('a11yAiKey') === KEY,
		String(first.window.localStorage.getItem('a11yAiKey')));
	check('the key is remembered under that one name and no other',
		Object.keys(first.window.localStorage)
			.filter(name => String(first.window.localStorage.getItem(name)).includes(KEY))
			.join(',') === 'a11yAiKey',
		Object.keys(first.window.localStorage).join(','));
	closeSettings(first.document);
	dialogEl = openDialog(first);
	check('re-opening shows the option as the auditor left it and that a key is saved, without printing it',
		dialogEl.querySelector('#ai-remember-key').checked === true && dialogEl.querySelector('#ai-key').placeholder === PAGE.keyHeld
		&& !dialogEl.innerHTML.includes(KEY));
	closeSettings(first.document);
	check('the preferences still never hold the key',
		!String(first.window.localStorage.getItem('a11yAiSettings')).includes(KEY));

	// 6c. Every audit surface stays clean while the key is remembered.
	first.document.getElementById('autosave-btn')
		.dispatchEvent(new first.window.Event('click', { bubbles: true }));
	setTimeout(() => {
		const title = first.document.getElementById('project-title');
		if (title) {
			title.value = 'Remembered key smoke run';
			title.dispatchEvent(new first.window.Event('input', { bubbles: true }));
		}
		const backupTimer = timers.find(entry => entry.delay === 30000);
		if (backupTimer) backupTimer.callback();
		check('the auto-save payload was captured while a key was remembered', savedPayloads.length > 0);
		[
			['the stored audit', first.window.localStorage.getItem('a11yAuditData')],
			['the rolling backup', first.window.localStorage.getItem('a11yAuditData_backup')],
			['the auto-save payload', savedPayloads.join('\n')],
		].forEach(([name, payload]) => {
			const text = String(payload || '');
			check(`${name} was written with a key remembered`, text.length > 0);
			check(`${name} still carries no key`, !text.includes(KEY), text.slice(0, 200));
			check(`${name} still carries no configured host`, !text.includes(HOST), text.slice(0, 200));
			check(`${name} does not name the remembered-key store`, !text.includes('a11yAiKey'), text.slice(0, 200));
		});
		const exported = JSON.stringify(WorkbenchAuditSchema.create(
			JSON.parse(first.window.localStorage.getItem('a11yAuditData') || '{"checklist":{}}')));
		check('a whole-audit export built from the stored audit carries no key', !exported.includes(KEY));

		// 6d. Turning it off removes the device copy at once.
		const untickDialog = openDialog(first);
		untickDialog.querySelector('#ai-remember-key').click();
		check('turning the option off removes the remembered key immediately',
			first.window.localStorage.getItem('a11yAiKey') === null);
		check('and leaves the key working for this browser session',
			JSON.parse(first.window.sessionStorage.getItem('fettleAiConfig')).apiKey === KEY
			&& untickDialog.querySelector('#ai-key').placeholder === PAGE.keyHeld);
		first.close();

		seededBootSection();
	}, 40);
}

function seededBootSection() {
	// 6e. A fresh boot — a new tab — finds the remembered key and works.
	const fresh = bootWorkbench({
		beforeScripts(window) {
			window.localStorage.setItem('a11yAiSettings', AI_PREFERENCES);
			window.localStorage.setItem('a11yAiKey', KEY);
			window.localStorage.setItem('a11yAiKeyOrigin', ORIGIN);
		},
	});
	const seeded = JSON.parse(fresh.window.sessionStorage.getItem('fettleAiConfig') || 'null');
	check('a remembered key seeds a fresh boot with no re-paste', seeded && seeded.apiKey === KEY,
		String(fresh.window.sessionStorage.getItem('fettleAiConfig')));
	check('the seeded session config carries the stored address and model',
		seeded && seeded.baseUrl === BASE_URL && seeded.model === 'test-model');
	const freshDialog = openDialog(fresh);
	check('the fresh boot names the service in use',
		freshDialog.querySelector('.ai-connected')?.textContent === PAGE.using(HOST),
		freshDialog.querySelector('.ai-connected')?.textContent);
	check('the fresh boot shows the option ticked and the key unprinted',
		freshDialog.querySelector('#ai-remember-key').checked === true && !freshDialog.innerHTML.includes(KEY));
	fresh.close();

	// 6f. A session key already in place is not overwritten by the remembered one.
	const other = bootWorkbench({
		beforeScripts(window) {
			window.localStorage.setItem('a11yAiSettings', AI_PREFERENCES);
			window.localStorage.setItem('a11yAiKey', KEY);
			window.localStorage.setItem('a11yAiKeyOrigin', ORIGIN);
			window.sessionStorage.setItem('fettleAiConfig', JSON.stringify({
				version: 1, baseUrl: BASE_URL, model: 'test-model', apiKey: 'sk-not-a-real-key-1111', keyOrigin: ORIGIN, source: 'gate',
			}));
		},
	});
	check('a key already set for this session wins over the remembered one',
		JSON.parse(other.window.sessionStorage.getItem('fettleAiConfig')).apiKey === 'sk-not-a-real-key-1111');
	other.close();

	// 6g. Remove AI settings removes the remembered copy too, so the next boot is clean.
	const removed = bootWorkbench({
		beforeScripts(window) {
			window.localStorage.setItem('a11yAiSettings', AI_PREFERENCES);
			window.localStorage.setItem('a11yAiKey', KEY);
			window.localStorage.setItem('a11yAiKeyOrigin', ORIGIN);
		},
	});
	const removeDialog = openDialog(removed);
	clickAct(removed, removeDialog, 'remove');
	check('Remove AI settings removes the remembered key as well as the session one',
		removed.window.localStorage.getItem('a11yAiKey') === null
		&& removed.window.sessionStorage.getItem('fettleAiConfig') === null);
	removed.close();

	clearAllSection();
}

function clearAllSection() {
	// 6h. Clearing all audit data removes the remembered key.
	const { watchAppModals } = require('./helpers/app-modals');
	const { installIndexedDb } = require('./helpers/indexeddb-memory');
	const { VirtualConsole } = require('jsdom');
	const virtualConsole = new VirtualConsole();
	let reloaded = false;
	virtualConsole.on('jsdomError', error => {
		if (/navigation|reload/i.test((error && error.message) || '')) { reloaded = true; return; }
		console.error('JSDOM ERROR:', (error && error.stack) || error);
	});
	process.on('unhandledRejection', () => {});

	const cleared = bootWorkbench({
		virtualConsole,
		beforeScripts(window) {
			window.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails: { 'project-title': 'Remembered key clear-all' },
				samplePages: [], checklist: {}, findings: [],
			}));
			window.localStorage.setItem('a11yAiSettings', AI_PREFERENCES);
			window.localStorage.setItem('a11yAiKey', KEY);
			window.localStorage.setItem('a11yAiKeyOrigin', ORIGIN);
			installIndexedDb(window);
			watchAppModals(window, { confirmAnswer: true });
		},
	});
	check('the remembered key was in place before the clear',
		cleared.window.localStorage.getItem('a11yAiKey') === KEY);
	whenWorkbenchBooted(cleared.window).then(() => {
	cleared.document.getElementById('clear-all-btn')
		.dispatchEvent(new cleared.window.Event('click', { bubbles: true }));

	// The clear awaits its confirm dialog and two IndexedDB deletes before it
	// reloads, so the checks wait for the reload itself, up to a deadline long
	// enough for a loaded machine, rather than for a fixed delay.
	const deadline = Date.now() + 5000;
	(function settle() {
		if (!reloaded && Date.now() < deadline) { setTimeout(settle, 25); return; }
		check('clearing all audit data reached its reload', reloaded);
		check('clearing all audit data removes the remembered key',
			cleared.window.localStorage.getItem('a11yAiKey') === null,
			String(cleared.window.localStorage.getItem('a11yAiKey')));
		check('clearing all audit data removes the session key too',
			cleared.window.sessionStorage.getItem('fettleAiConfig') === null);
		check('the AI preferences survive the clear, as the theme does',
			cleared.window.localStorage.getItem('a11yAiSettings') !== null);
		cleared.close();

		console.log(failures ? `\nFAILED (${failures})` : '\nAll AI configuration isolation checks passed');
		process.exit(failures ? 1 : 0);
	}());
	});
}
