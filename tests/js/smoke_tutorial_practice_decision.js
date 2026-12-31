// why-test: data-loss – the tutorial could open over a real audit with saving on,
// when another tab started it during startup or a storage call threw.
//
// One rule, checked on the finished page whatever happened while it started:
// the tutorial's card shows exactly when saving is off. A page showing the card
// writes no audit, and a page without it keeps an edit to the real one.
//
// Run: node tests/js/smoke_tutorial_practice_decision.js
'use strict';

process.on('unhandledRejection', error => { console.error('UNHANDLED:', error && error.stack || error); process.exit(2); });

const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT, section, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const Tutorial = require(path.join(ROOT, 'app', 'workbench-tutorial.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const POSITION = JSON.stringify(Tutorial.walk.start());
const REAL = JSON.stringify({
	auditId: '0b7f6a52-3c1d-4e8a-9f20-5d6c7b8a9e10',
	revision: 4,
	updatedAt: '2026-11-01T09:00:00.000Z',
	projectDetails: { 'project-title': 'Real audit', browsers: [], browserVersions: {}, contacts: [], automatedTools: [] },
	samplePages: [], checklist: {}, findings: [], elementLog: [], elementInventory: {}, preferences: {},
});

const navigation = { attempts: 0 };
function quiet() {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (/Not implemented: navigation/.test(String(error && error.message))) navigation.attempts += 1;
		else console.error('JSDOM ERROR:', error && error.stack || error);
	});
	return virtualConsole;
}

function boot({ local = {}, session = {}, audit = null, prepare }) {
	const idb = createIndexedDb();
	idb.version = 2;
	idb.store('kv');
	idb.store('screenshots');
	const stored = audit === null ? local : Object.assign({ a11yAuditData: audit }, local);
	const page = bootWorkbench({
		virtualConsole: quiet(),
		layout: true,
		dispatchReady: false,
		beforeScripts(win) {
			win.indexedDB = idb.indexedDB;
			Object.entries(stored).forEach(([key, value]) => win.localStorage.setItem(key, value));
			Object.entries(session).forEach(([key, value]) => win.sessionStorage.setItem(key, value));
			if (prepare) prepare(win);
		},
	});
	page.idb = idb;
	page.ready = () => page.document.dispatchEvent(new page.window.Event('DOMContentLoaded', { bubbles: true }));
	return page;
}

const cardShown = page => page.document.getElementById('workbench-tutorial-panel')?.hidden === false;
const storedAudit = page => `${page.window.localStorage.getItem('a11yAuditData') || ''}${page.idb.store('kv').get('a11yAuditData') || ''}`;

// Edits the title and says whether the edit reached storage.
async function editIsKept(page, words) {
	const title = page.document.getElementById('project-title');
	title.value = words;
	title.dispatchEvent(new page.window.Event('input', { bubbles: true }));
	title.dispatchEvent(new page.window.Event('change', { bubbles: true }));
	await wait(420);
	return storedAudit(page).includes(words);
}

async function holdsTheRule(page, label, expectCard) {
	await whenWorkbenchBooted(page.window);
	await wait(60);
	const card = cardShown(page);
	if (expectCard !== undefined) check(`${label}: ${expectCard ? 'the tutorial shows' : 'the real audit shows'}`, card === expectCard);
	const kept = await editIsKept(page, 'Edited after startup');
	check(`${label}: saving is ${card ? 'off beside the tutorial' : 'on for the real audit'}`, kept === !card);
	const off = page.document.getElementById('save-status')?.getAttribute('aria-label') === WorkbenchCopy.saveStatus.practice;
	check(`${label}: the save status agrees`, off === card);
}

(async () => {
	// Another tab starts, or leaves, the tutorial at each point of this tab's
	// startup.
	const moments = {
		'before the page is ready': page => { page.change(); page.ready(); },
		'while the stored audit is read': page => { page.ready(); page.change(); },
	};
	for (const [moment, run] of Object.entries(moments)) {
		await section(async () => {
			const page = boot({ audit: REAL });
			page.change = () => page.window.localStorage.setItem(Tutorial.STATE_KEY, POSITION);
			run(page);
			await holdsTheRule(page, `another tab starts the tutorial ${moment}`, false);
			page.close();
		});
		await section(async () => {
			const page = boot({ audit: REAL, local: { [Tutorial.STATE_KEY]: POSITION } });
			page.change = () => page.window.localStorage.removeItem(Tutorial.STATE_KEY);
			run(page);
			await holdsTheRule(page, `another tab leaves the tutorial ${moment}`, true);
			check(`another tab leaves the tutorial ${moment}: the real audit is untouched`, storedAudit(page) === REAL);
			page.close();
		});
	}

	// A first visit, with each storage call on the tutorial's keys throwing in
	// turn.
	const faults = [
		null,
		['localStorage', 'setItem', Tutorial.STATE_KEY],
		['localStorage', 'getItem', Tutorial.STATE_KEY],
		['localStorage', 'getItem', Tutorial.INVITE_KEY],
		['localStorage', 'removeItem', Tutorial.RETIRED_PRACTICE_KEYS[0]],
		['sessionStorage', 'removeItem', Tutorial.RETURN_KEY],
		['sessionStorage', 'getItem', Tutorial.EXIT_KEY],
	];
	for (const fault of faults) {
		await section(async () => {
			const before = navigation.attempts;
			const page = boot({
				prepare(win) {
					if (!fault) return;
					const [area, method, key] = fault;
					const target = win[area];
					const real = win.Storage.prototype[method];
					win.Storage.prototype[method] = function (name, ...rest) {
						if (this === target && name === key) throw new win.DOMException('refused', 'QuotaExceededError');
						return real.call(this, name, ...rest);
					};
				},
			});
			page.ready();
			const label = fault ? `a first visit where ${fault[0]}.${fault[1]}(${fault[2]}) throws` : 'a first visit';
			await holdsTheRule(page, label, false);
			check(`${label}: the page does not reload itself`, navigation.attempts === before);
			page.close();
		});
	}

	// Leaving is settled even where another practising tab has written the
	// shared position again by the time this one reloads.
	await section(async () => {
		const page = boot({ audit: REAL, local: { [Tutorial.STATE_KEY]: POSITION }, session: { [Tutorial.EXIT_KEY]: Tutorial.COPY.exited } });
		page.ready();
		await holdsTheRule(page, 'the reload after leaving, with another tab still practising', false);
		page.close();
	});

	// Starting from the real audit leaves this page real until it reloads.
	await section(async () => {
		const page = boot({ audit: REAL });
		page.ready();
		await whenWorkbenchBooted(page.window);
		await wait(60);
		const start = page.document.createElement('button');
		start.dataset.tutorialAct = 'start';
		page.document.body.append(start);
		const title = page.document.getElementById('project-title');
		title.value = 'Typed just before starting';
		title.dispatchEvent(new page.window.Event('input', { bubbles: true }));
		start.click();
		title.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		await wait(420);
		check('an edit made just before starting the tutorial is kept', storedAudit(page).includes('Typed just before starting'));
		check('Escape before the reload does not leave a tutorial this page never showed', page.window.localStorage.getItem(Tutorial.STATE_KEY) !== null);
		page.close();
	});

	// Opening the practice site ends the tutorial whichever click opened it.
	for (const [label, type, init, ends] of [
		['a Ctrl click', 'click', { ctrlKey: true }, true],
		['a middle click', 'auxclick', { button: 1 }, true],
		['a right click', 'auxclick', { button: 2 }, false],
	]) {
		await section(async () => {
			const page = boot({ local: { [Tutorial.STATE_KEY]: POSITION } });
			page.ready();
			await whenWorkbenchBooted(page.window);
			await wait(60);
			const link = page.document.getElementById('workbench-tutorial-practice');
			link.dispatchEvent(new page.window.MouseEvent(type, Object.assign({ bubbles: true, cancelable: true }, init)));
			await wait(20);
			const ended = page.window.localStorage.getItem(Tutorial.STATE_KEY) === null;
			check(`${label} on the practice site link ${ends ? 'ends the tutorial' : 'leaves the tutorial running'}`, ended === ends);
			page.close();
		});
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll tutorial practice decision checks passed');
	process.exit(failures ? 1 : 0);
})();
