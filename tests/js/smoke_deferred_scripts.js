// why-test: bug – Report setup did nothing when it was the first thing opened,
// and stayed broken until a reload: a deferred script needed two that had not
// been asked for, and a script that failed counted as loaded.
//
// Each check opens one feature first, on a page where no deferred script has
// run. Smokes that boot without `deferred: 'inert'` run them all up front and
// cannot see a missing one.
//
// Run: node tests/js/smoke_deferred_scripts.js
'use strict';

// A feature that never opens can show itself only as a rejected promise.
let failures = 0;
process.on('unhandledRejection', error => {
	console.error(`FAIL: a promise was left rejected\n  ${error && error.stack || error}`);
	failures += 1;
});

const fs = require('fs');
const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT, section, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const { openSettingsPage } = require('./helpers/settings-pages');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}

// Resolves with the condition's value once it holds, or with false.
function until(condition, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise(resolve => {
		(function poll() {
			const value = condition();
			if (value || Date.now() > deadline) { resolve(value || false); return; }
			setTimeout(poll, 5);
		})();
	});
}

const words = (tag, name) => ((tag.match(new RegExp(`${name}="([^"]*)"`)) || [])[1] || '').split(' ').filter(Boolean);
const DEFERRED = [];
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
for (const [template, tag] of indexHtml.matchAll(/(<template\b[^>]*\bdeferred-scripts\b[^>]*>)[\s\S]*?<\/template>/g)) {
	const globals = words(tag, 'data-globals');
	[...template.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].forEach((script, index) => {
		DEFERRED.push({ src: script[1], global: globals[index], group: words(tag, 'data-group')[0], needs: words(tag, 'data-needs') });
	});
}

function groupsUnder(group, held = new Set()) {
	if (held.has(group)) return held;
	held.add(group);
	DEFERRED.filter(script => script.group === group).forEach(script => script.needs.forEach(need => groupsUnder(need, held)));
	return held;
}

const AUDIT = JSON.stringify({
	auditId: '4a1d7c02-6b35-4f0e-8d11-2e9f3a5b7c60',
	revision: 2,
	updatedAt: '2026-11-01T09:00:00.000Z',
	projectDetails: {
		'project-title': 'Example Service', 'project-url': 'https://example.invalid/', browsers: [], browserVersions: {}, automatedTools: [],
		contacts: [{ name: 'Alex Tester', email: 'alex@example.invalid' }],
	},
	samplePages: [{ id: 'p-home', name: 'Home', url: 'https://example.invalid/' }],
	checklist: { 'q-p1-page-title': { status: 'pass' } },
	findings: [], elementLog: [], elementInventory: {}, preferences: {},
});

async function boot({ local = {}, session = {}, faults = {}, database = null, prepare } = {}) {
	const virtualConsole = new VirtualConsole();
	const errors = [];
	virtualConsole.on('jsdomError', error => {
		if (/Not implemented/.test(String(error && error.message))) return;
		errors.push(String(error && (error.detail || error)));
	});
	const downloads = [];
	const page = bootWorkbench({
		virtualConsole,
		deferred: 'inert',
		scriptFault: src => faults[src],
		beforeScripts(win) {
			if (database) win.indexedDB = database.indexedDB;
			win.localStorage.setItem('a11yTutorialInvite', 'dismissed');
			win.localStorage.setItem('a11yAuditData', AUDIT);
			Object.entries(local).forEach(([key, value]) => win.localStorage.setItem(key, value));
			Object.entries(session).forEach(([key, value]) => win.sessionStorage.setItem(key, value));
			win.fetch = () => new Promise(() => {});
			win.URL.createObjectURL = () => 'blob:smoke';
			win.URL.revokeObjectURL = () => {};
			win.HTMLAnchorElement.prototype.click = function () { if (this.download) downloads.push(this.download); };
			if (prepare) prepare(win);
		},
	});
	page.faults = faults;
	page.errors = errors;
	page.downloads = downloads;
	await whenWorkbenchBooted(page.window);
	return page;
}

const click = (page, element) => element.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
const find = (page, selector) => page.document.querySelector(selector);
const notice = page => find(page, '.app-notice-overlay');
const seen = page => Array.from(page.document.querySelectorAll('.app-notice-overlay, .session-message')).map(node => node.textContent.replace(/\s+/g, ' ').trim()).join(' | ');

async function pressOnceDrawn(page, selector) {
	const button = await until(() => find(page, selector));
	if (button) click(page, button);
	return !!button;
}

const LIVE_EDIT = { a11yLiveQuestionPackDraft: JSON.stringify({ reworded: { 'q-p1-page-title': { text: 'Does each page title say what the page is for?' } } }) };

// `last` is a file whose loss must stop the feature opening, and `first` the
// earliest one it needs, which every later file is built on.
const FEATURES = [
	{
		name: 'Report setup', first: 'app/workbench-pack-editor.js', last: 'app/workbench-setup-ai.js',
		open: page => pressOnceDrawn(page, '#setup-wizard-btn'),
		opened: page => find(page, '.report-setup-overlay'),
	},
	{
		name: 'the question pack editor', first: 'app/workbench-pack-editor.js', last: 'app/workbench-pack-editor.js',
		async open(page) {
			if (!find(page, '#pack-editor-btn')) openSettingsPage(page.document, 'organisation');
			return pressOnceDrawn(page, '#pack-editor-btn');
		},
		opened: page => find(page, '.pack-editor-overlay'),
	},
	{
		name: 'Settings, AI help', first: 'app/ai-exemplars.js', last: 'app/workbench-ai-style.js',
		open: page => openSettingsPage(page.document, 'ai'),
		opened: page => find(page, '[data-settings-page="ai"]'),
	},
	{
		name: 'Settings, Team', first: 'app/workbench-pack-editor.js', last: 'app/workbench-team-pack.js',
		open: page => openSettingsPage(page.document, 'organisation'),
		opened: page => find(page, '[data-settings-page="team"]'),
	},
	{
		name: 'Training preparation', first: 'app/workbench-training-prep.js', last: 'app/workbench-training-prep.js',
		open: page => pressOnceDrawn(page, '#prepare-training-btn'),
		opened: page => find(page, '.training-prep-overlay'),
	},
	{
		name: 'the conformance report', first: 'app/report-acr.js', last: 'app/report-openacr.js',
		open: page => pressOnceDrawn(page, '#export-acr-btn'),
		opened: page => page.downloads.length === 1,
	},
	{
		name: 'the OpenACR file', first: 'app/report-acr.js', last: 'app/report-openacr.js',
		open: page => pressOnceDrawn(page, '#export-openacr-btn'),
		opened: page => page.downloads.length === 1,
	},
	{
		name: 'keeping edited wording', first: 'app/workbench-pack-editor.js', last: 'app/workbench-team-pack.js',
		local: LIVE_EDIT,
		async open(page) {
			if (!find(page, '#live-wording-bar')) click(page, find(page, '#live-wording-btn'));
			return pressOnceDrawn(page, '[data-live-act="keep"]');
		},
		opened: page => /what the page is for/.test(page.window.localStorage.getItem('a11yLocalSetupQuestionPack') || ''),
	},
];

(async () => {
	DEFERRED.forEach(script => {
		const source = fs.readFileSync(path.join(ROOT, script.src), 'utf8');
		check(`${script.src} sets the global index.html names`, script.global && source.includes(`root.${script.global} =`), String(script.global));
		const reached = groupsUnder(script.group);
		const unmet = DEFERRED.filter(other => new RegExp(`\\b(?:root|view)\\.${other.global}\\b`).test(source) && !reached.has(other.group));
		check(`${script.src} loads with every deferred module it reads`, unmet.length === 0, unmet.map(other => other.global).join(', '));
	});

	await section(async () => {
		const page = await boot();
		check('no deferred script loads at startup', page.requestedScripts.length === 0, page.requestedScripts.join(', '));
		page.close();
	});

	for (const feature of FEATURES) {
		await section(async () => {
			const page = await boot({ local: feature.local });
			const pressed = await feature.open(page);
			check(`${feature.name}: opens when it is the first thing used`, pressed && await until(() => feature.opened(page)),
				pressed ? `shown: ${seen(page) || 'nothing'}` : 'its control was not found');
			check(`${feature.name}: asks for no script twice`, new Set(page.requestedScripts).size === page.requestedScripts.length, page.requestedScripts.join(', '));
			check(`${feature.name}: opens without a message`, !notice(page), seen(page));
			page.close();
		});
		const broken = feature.first === feature.last ? [[feature.first, 'missing'], [feature.first, 'throws']] : [[feature.first, 'missing'], [feature.last, 'throws']];
		for (const [src, fault] of broken) {
			await section(async () => {
				const page = await boot({ local: feature.local, faults: { [src]: fault } });
				const what = `${feature.name}, with ${src} ${fault === 'missing' ? 'missing' : 'stopping part-way'}`;
				await feature.open(page);
				const shown = await until(() => notice(page));
				check(`${what}: says it could not load`, shown && shown.textContent.trim().length > 20, 'no message');
				check(`${what}: opens nothing half-loaded`, !feature.opened(page));
				delete page.faults[src];
				if (shown) click(page, shown.querySelector('button'));
				await until(() => !notice(page));
				await feature.open(page);
				check(`${what}: opens on the next try`, await until(() => feature.opened(page)), `shown: ${seen(page) || 'nothing'}`);
				page.close();
			});
		}
	}

	// One feature's scripts may already be here, or on their way, when another
	// asks for them.
	await section(async () => {
		const page = await boot();
		openSettingsPage(page.document, 'organisation');
		await until(() => find(page, '[data-settings-page="team"]'));
		click(page, find(page, '#setup-wizard-btn'));
		check('Report setup opens after Team', await until(() => find(page, '.report-setup-overlay')));
		check('and loads only what is still missing', new Set(page.requestedScripts).size === page.requestedScripts.length);
		page.close();
	});
	await section(async () => {
		const page = await boot();
		click(page, find(page, '#setup-wizard-btn'));
		click(page, find(page, '#setup-wizard-btn'));
		await until(() => find(page, '.report-setup-overlay'));
		await until(() => page.document.querySelectorAll('.report-setup-overlay').length > 1, 200);
		check('a second press while the scripts load opens one dialog', page.document.querySelectorAll('.report-setup-overlay').length === 1);
		page.close();
	});

	// Stored AI choices are checked by a deferred script. A page that could not
	// load it must neither drop them nor offer AI it cannot run.
	const AI_SETTINGS = JSON.stringify({ version: 2, enabled: true, baseUrl: 'http://localhost:11434/v1', model: 'example', localNoKey: true, serviceClass: 'local', styleChoice: 'own', coach: true, features: { 'testing-coach': true } });
	const coachOffered = page => !!find(page, '#coach-card:not([hidden])');
	await section(async () => {
		const page = await boot({ local: { a11yAiSettings: AI_SETTINGS }, faults: { 'app/workbench-ai-style.js': 'missing' } });
		check('a page that cannot load AI still opens the audit', find(page, '#project-title')?.value === 'Example Service');
		check('and says so', await until(() => seen(page).includes(WorkbenchCopy.startup.aiNotLoaded)), seen(page));
		check('and offers no AI', !coachOffered(page));
		delete page.faults['app/workbench-ai-style.js'];
		openSettingsPage(page.document, 'ai');
		check('the AI page opens once the script arrives', await until(() => find(page, '[data-settings-page="ai"]')));
		check('and the AI that was on is offered again, without the message', coachOffered(page) && !seen(page), seen(page));
		click(page, find(page, '[data-settings-page="ai"] [data-act="save"]'));
		check('the stored style choice is still there', JSON.parse(page.window.localStorage.getItem('a11yAiSettings')).styleChoice === 'own',
			page.window.localStorage.getItem('a11yAiSettings'));
		page.close();
	});

	// A supplied AI style that is not valid stops the page, whichever turn the
	// script that checks it arrives on.
	await section(async () => {
		const page = bootWorkbench({
			virtualConsole: new VirtualConsole(),
			deferred: 'inert',
			beforeScripts(win) {
				win.localStorage.setItem('a11yTutorialInvite', 'dismissed');
				win.localStorage.setItem('a11yAuditData', AUDIT);
				win.FettleAiStyleDocuments = [{ schema: 'not-a-style' }];
			},
		});
		await until(() => page.document.body.textContent.includes(WorkbenchCopy.startup.invalidAiStyles));
		check('an invalid supplied AI style is named', page.document.body.textContent.includes(WorkbenchCopy.startup.invalidAiStyles));
		await until(() => find(page, '#project-title'), 300);
		check('and the Workbench does not open without it', !find(page, '#project-title'));
		page.close();
	});
	await section(async () => {
		const page = bootWorkbench({
			virtualConsole: new VirtualConsole(),
			deferred: 'inert',
			beforeScripts(win) { win.FettleAiStyleDocuments = [{ schema: 'not-a-style' }]; },
		});
		await until(() => find(page, '[role="alert"]') || find(page, '#project-title'), 1000);
		check('a first visit refuses an invalid supplied AI style before the tutorial starts',
			find(page, '[role="alert"]')?.textContent.includes(WorkbenchCopy.startup.invalidAiStyles) && !find(page, '#project-title'));
		page.close();
	});

	// The remembered folder is looked at after the page has started, without
	// anyone asking, so a failure there says nothing.
	await section(async () => {
		const idb = createIndexedDb();
		idb.version = 2;
		idb.store('kv').set('packFolderHandle', { kind: 'directory' });
		idb.store('screenshots');
		const page = await boot({ database: idb, faults: { 'app/workbench-team-pack.js': 'missing' } });
		await until(() => page.requestedScripts.includes('app/workbench-team-pack.js'));
		await until(() => notice(page), 200);
		check('a background check that fails shows no message', !notice(page), seen(page));
		page.close();
	});

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll deferred script checks passed');
	process.exit(failures ? 1 : 0);
})();
