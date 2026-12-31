/* Focused smoke for auto-save restore and resume-on-gesture.
   Run: node tests/js/smoke_autosave_resume.js */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const SAVE_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).saveStatus;
// Auto-save is live while the save pill reports a write to the linked file.
const autosaveLive = document => [SAVE_COPY.saving('audit-autosave.json'), SAVE_COPY.autoSaving('audit-autosave.json')]
	.includes(document.getElementById('save-status').getAttribute('aria-label'));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sources = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'workbench-storage.js',
	'workbench-library.js',
	'workbench-audit-schema.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

const { installIndexedDb } = require('./helpers/indexeddb-memory');

function makeHandle(state) {
	return {
		name: 'audit-autosave.json',
		queryPermission: async () => state.permission,
		requestPermission: async () => {
			state.permissionRequests += 1;
			// A real permission prompt takes time - resolving over several
			// turns is what exposes the double-prompt race.
			await new Promise(resolve => setTimeout(resolve, 15));
			return state.grantOnRequest ? 'granted' : 'denied';
		},
		createWritable: async () => {
			if (state.failWrites) throw new Error('file moved');
			return {
				write: async data => { state.written.push(String(data)); },
				close: async () => {},
			};
		},
	};
}

const settle = () => new Promise(resolve => setTimeout(resolve, 60));

async function boot(state) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', () => {});
	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: 'http://localhost/',
	});
	const { window } = dom;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.clear();
	window.showSaveFilePicker = async () => { throw new Error('picker should not open in this smoke'); };
	if (state.seedAudit) window.localStorage.setItem('a11yAuditData', JSON.stringify(state.seedAudit));
	// The shared stand-in, so this smoke drives the same opener the evidence
	// store does. state.idb is rebound to the live kv store, so what was
	// seeded before boot is what the product reads back.
	const idb = installIndexedDb(window);
	const kv = idb.store('kv');
	state.idb.forEach((value, key) => kv.set(key, value));
	state.idb = kv;
	state.indexedDb = idb;
	sources.forEach(source => window.eval(source));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	// restoreAutosave resolves over several microtask/timer turns.
	for (let i = 0; i < 6; i += 1) await tick();
	return dom;
}

(async () => {
	console.log('Auto-save restore and resume');

	// A stored handle whose permission needs a fresh grant resumes on the
	// first real gesture anywhere in the page, without a dedicated button
	// click - and the pill states the consequence before the gesture.
	const state = { permission: 'prompt', grantOnRequest: true, permissionRequests: 0, failWrites: false, written: [], idb: new Map() };
	state.idb.set('autosaveHandle', makeHandle(state));
	const dom = await boot(state);
	const { window } = dom;
	const document = window.document;
	const status = () => document.getElementById('save-status').getAttribute('aria-label') || '';

	check(status() === SAVE_COPY.pausedReconnect, 'the pill states the permission prompt consequence before any gesture');

	// Gestures that cannot carry a permission decision do not spend the
	// single attempt.
	document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
	document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	await settle();
	check(state.permissionRequests === 0, 'modifier and Escape keys never trigger the permission request');

	document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
	await settle();
	check(state.permissionRequests === 1, 'the first real gesture asks the browser to re-grant file permission');
	check(status() === SAVE_COPY.autoSaving('audit-autosave.json'), 'the save status shows auto-saving after the gesture resume');
	check(state.written.length === 1 && JSON.parse(state.written[0]).projectDetails !== undefined, 'the resumed link writes the audit to the file immediately');

	document.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
	await settle();
	check(state.permissionRequests === 1, 'later gestures do not ask again once auto-save is running');
	dom.window.close();

	// The likely first gesture is a click on the Resume button itself: the
	// capture listener fires on pointerdown and the button handler on click.
	// That must produce ONE permission prompt and a live auto-save link.
	const raceState = { permission: 'prompt', grantOnRequest: true, permissionRequests: 0, failWrites: false, written: [], idb: new Map() };
	raceState.idb.set('autosaveHandle', makeHandle(raceState));
	const raceDom = await boot(raceState);
	const raceDocument = raceDom.window.document;
	const raceButton = raceDocument.getElementById('autosave-btn');
	raceButton.dispatchEvent(new raceDom.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
	raceButton.dispatchEvent(new raceDom.window.Event('click', { bubbles: true }));
	await settle();
	await settle();
	check(raceState.permissionRequests === 1, 'a click on the resume button produces exactly one permission prompt');
	check(raceState.written.length === 1, 'the resumed link writes once after the button race');
	const raceTitle = raceDocument.getElementById('project-title');
	raceTitle.value = 'Race smoke';
	raceTitle.dispatchEvent(new raceDom.window.Event('input', { bubbles: true }));
	await new Promise(resolve => setTimeout(resolve, 1700));
	await settle();
	check(raceState.written.length === 2, 'auto-save keeps writing after the button race - the link survived');
	raceDom.window.close();

	// A denied prompt keeps the pending link and the button path intact.
	const deniedState = { permission: 'prompt', grantOnRequest: false, permissionRequests: 0, failWrites: false, written: [], idb: new Map() };
	deniedState.idb.set('autosaveHandle', makeHandle(deniedState));
	const deniedDom = await boot(deniedState);
	const deniedDocument = deniedDom.window.document;
	deniedDocument.dispatchEvent(new deniedDom.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
	await settle();
	check(deniedState.permissionRequests === 1, 'a denied prompt happens once');
	const deniedStatus = deniedDocument.getElementById('save-status').getAttribute('aria-label') || '';
	check(deniedStatus === SAVE_COPY.pausedResume, 'after a denial the pill points at the button instead of promising another prompt');
	deniedDocument.dispatchEvent(new deniedDom.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
	await settle();
	check(deniedState.permissionRequests === 1, 'after a denial, ordinary gestures stop prompting');
	deniedState.grantOnRequest = true;
	deniedDocument.getElementById('autosave-btn').dispatchEvent(new deniedDom.window.Event('click', { bubbles: true }));
	await settle();
	await settle();
	check(deniedState.permissionRequests === 2 && autosaveLive(deniedDocument), 'the resume button still works after a denied gesture prompt');
	deniedDom.window.close();

	// A granted handle resumes without asking.
	const grantedState = { permission: 'granted', grantOnRequest: true, permissionRequests: 0, failWrites: false, written: [], idb: new Map() };
	grantedState.idb.set('autosaveHandle', makeHandle(grantedState));
	const grantedDom = await boot(grantedState);
	check(autosaveLive(grantedDom.window.document) && grantedState.permissionRequests === 0, 'an already granted handle resumes silently with no permission prompt');
	grantedDom.window.close();

	// A failing write pauses auto-save and keeps the stored handle, so the
	// auditor can resume rather than silently losing the link.
	const failState = { permission: 'granted', grantOnRequest: true, permissionRequests: 0, failWrites: false, written: [], idb: new Map() };
	failState.idb.set('autosaveHandle', makeHandle(failState));
	const failDom = await boot(failState);
	const failDocument = failDom.window.document;
	failState.failWrites = true;
	const title = failDocument.getElementById('project-title');
	title.value = 'Autosave smoke';
	title.dispatchEvent(new failDom.window.Event('input', { bubbles: true }));
	await new Promise(resolve => setTimeout(resolve, 1700));
	for (let i = 0; i < 6; i += 1) await tick();
	check(failDocument.getElementById('save-status').getAttribute('aria-label') === SAVE_COPY.pausedResume, 'a failed write pauses auto-save instead of forgetting the file');
	check(failState.idb.has('autosaveHandle'), 'the stored handle survives a failed write so resume can work');
	failDocument.dispatchEvent(new failDom.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
	await settle();
	check(failState.permissionRequests === 0, 'a pause after a failed write never arms gesture prompts - the button is the route back');
	failDom.window.close();

	// The auto-saved file is an export-like artefact, so it carries the
	// screenshot bytes even once browser storage has stopped carrying them.
	// A file holding a reference would mean nothing on another machine.
	const SHOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
	const evidenceState = {
		permission: 'granted', grantOnRequest: true, permissionRequests: 0, failWrites: false, written: [], idb: new Map(),
		seedAudit: {
			projectDetails: { 'project-title': 'Autosave evidence' },
			samplePages: [],
			findings: [{ id: 1, description: 'The hero image has no text alternative.', images: [SHOT] }],
			checklist: { 'q-p1-alt': { answer: 'no', image: SHOT } },
			elementLog: [],
			elementInventory: {},
			preferences: {},
		},
	};
	evidenceState.idb.set('autosaveHandle', makeHandle(evidenceState));
	const evidenceDom = await boot(evidenceState);
	// The migration retains and re-stores on load; an ordinary edit then arms
	// the auto-save timer that writes the file.
	const evidenceTarget = evidenceDom.window.document.getElementById('audit-target');
	evidenceTarget.value = 'application';
	evidenceTarget.dispatchEvent(new evidenceDom.window.Event('change', { bubbles: true }));
	await new Promise(resolve => setTimeout(resolve, 1700));
	await settle();
	// With a database the stored audit lives in its kv store.
	const storedShell = evidenceState.idb.get('a11yAuditData') || '';
	check(storedShell.includes('fettle-screenshot:') && !storedShell.includes('data:image/'),
		'the stored audit names the screenshot instead of carrying it', storedShell.slice(0, 200));
	check(evidenceState.indexedDb.store('screenshots').size === 1,
		'one blob per distinct screenshot reaches the evidence store',
		String(evidenceState.indexedDb.store('screenshots').size));
	const autosaved = evidenceState.written[evidenceState.written.length - 1] || '';
	check(autosaved.includes(SHOT), 'the auto-saved file carries the screenshot bytes', autosaved.slice(0, 200));
	check(!autosaved.includes('fettle-screenshot:'), 'the auto-saved file carries no reference token');
	evidenceDom.window.close();

	if (failures) {
		console.error(`\n${failures} auto-save resume smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll auto-save resume checks passed.');
	process.exit(0);
})();
