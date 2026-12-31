// Focused smoke for the tutorial moving on by itself, and for stepping aside
// to Report setup and carrying on after it.
//
// why-test: data – the setup must run on the real page, and a step must never
// move on from under someone still typing or choosing.
//
// Run: node tests/js/smoke_tutorial_moves_on.js
'use strict';

process.on('unhandledRejection', error => { console.error('UNHANDLED:', error && error.stack || error); process.exit(2); });

const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench');
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const Tutorial = require(path.join(ROOT, 'app', 'workbench-tutorial.js'));

const idb = createIndexedDb();
idb.version = 2;
idb.store('kv');
idb.store('screenshots');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const PAUSE = 750;

function stepIndex(chapter, id) {
	return Tutorial.CHAPTERS.find(entry => entry.id === chapter).steps.findIndex(step => step.id === id);
}

// `at` is [chapter, step id], or null for the real page. A step past the first
// boots through the hand-back key, so the chapter does not restart.
async function open(at, { local = {}, session = {} } = {}) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (!/Not implemented: navigation/.test(String(error && error.message))) console.error('JSDOM ERROR:', error && error.stack || error);
	});
	const page = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			// Closing Report setup keeps its draft here, and asks first where it cannot.
			win.indexedDB = idb.indexedDB;
			if (at) {
				win.localStorage.setItem(Tutorial.STATE_KEY, JSON.stringify({ active: true, chapter: at[0], step: stepIndex(at[0], at[1]), startedAt: '' }));
				win.sessionStorage.setItem(Tutorial.SETUP_KEY, 'back');
			}
			Object.entries(local).forEach(([key, value]) => win.localStorage.setItem(key, value));
			Object.entries(session).forEach(([key, value]) => win.sessionStorage.setItem(key, value));
		},
	});
	await wait(150);
	return page;
}

const position = page => {
	const raw = page.window.localStorage.getItem(Tutorial.STATE_KEY);
	if (!raw) return '';
	const state = JSON.parse(raw);
	return Tutorial.CHAPTERS.find(entry => entry.id === state.chapter).steps[state.step].id;
};
const fire = (page, element, type, Kind = 'Event', init = {}) =>
	element.dispatchEvent(new page.window[Kind](type, Object.assign({ bubbles: true }, init)));

(async () => {
	{
		const page = await open(['setup', 'project-title']);
		const field = page.document.getElementById('project-title');
		field.focus();
		field.value = 'Library website';
		fire(page, field, 'input');
		await wait(PAUSE);
		check('typing in a field does not move on while focus is in it', position(page) === 'project-title', position(page));
		field.blur();
		await wait(PAUSE);
		check('leaving a filled field moves on', position(page) === 'project-url', position(page));
		const url = page.document.getElementById('project-url');
		url.focus();
		url.blur();
		await wait(PAUSE);
		check('leaving an empty field stays', position(page) === 'project-url', position(page));
		url.focus();
		url.value = 'https://example.org/';
		fire(page, url, 'input');
		page.document.getElementById('workbench-tutorial-exit').focus();
		await wait(PAUSE);
		check('moving to another control keeps the step', position(page) === 'project-url', position(page));
		page.close();
	}
	{
		const page = await open(['finding', 'fail-check']);
		const radio = value => page.document.querySelector(`#fs-phase2 .checklist-options input[value="${value}"]`);
		radio('yes').click();
		await wait(PAUSE);
		check('an answer the step did not ask for stays', position(page) === 'fail-check', position(page));
		fire(page, radio('yes'), 'keydown', 'KeyboardEvent', { key: 'ArrowRight' });
		radio('no').focus();
		radio('no').click();
		await wait(PAUSE);
		check('an answer reached with an arrow key waits for focus to leave', position(page) === 'fail-check', position(page));
		radio('no').blur();
		await wait(PAUSE);
		check('then moves on', position(page) === 'show-detail', position(page));
		page.close();
	}
	{
		const page = await open(['answer', 'open-phase']);
		await wait(PAUSE);
		check('a step does nothing by itself as it arrives', position(page) === 'open-phase', position(page));
		page.document.querySelector('#fs-phase2 > legend .legend-toggle').click();
		await wait(PAUSE);
		check('opening the section by its own toggle moves on', position(page) === 'answer-meanings', position(page));
		await wait(PAUSE);
		check('a step to read waits for Next', position(page) === 'answer-meanings', position(page));
		page.close();
	}
	{
		const page = await open(['answer', 'open-phase'], { local: { [Tutorial.MOVE_ON_KEY]: 'off' } });
		const box = page.document.getElementById('workbench-tutorial-move-on');
		check('the card shows moving on is off', !!box && !box.checked);
		page.document.querySelector('#fs-phase2 > legend .legend-toggle').click();
		await wait(PAUSE);
		check('with it off every step waits for Next', position(page) === 'open-phase', position(page));
		page.close();
	}
	{
		const page = await open(['setup', 'welcome']);
		page.document.getElementById('workbench-tutorial-setup').click();
		await wait(50);
		const { localStorage, sessionStorage } = page.window;
		check('setting up the organisation leaves practice first', localStorage.getItem(Tutorial.STATE_KEY) === null);
		const session = {
			[Tutorial.SETUP_KEY]: sessionStorage.getItem(Tutorial.SETUP_KEY),
			[Tutorial.EXIT_KEY]: sessionStorage.getItem(Tutorial.EXIT_KEY),
		};
		page.close();
		const real = await open(null, { session });
		await wait(1000);
		const setup = real.document.querySelector('.report-setup-overlay');
		check('Report setup opens on the real page', !!setup);
		check('the tutorial waits while it is open', real.window.localStorage.getItem(Tutorial.STATE_KEY) === null);
		if (setup) {
			fire(real, setup, 'keydown', 'KeyboardEvent', { key: 'Escape', cancelable: true });
			await wait(900);
			check('closing it carries the tutorial on after the welcome', position(real) === 'project-title', position(real));
		}
		real.close();
		const saved = await open(null, { session: { [Tutorial.SETUP_KEY]: 'open' } });
		check('a page the setup reloaded carries the tutorial on too', position(saved) === 'project-title', position(saved));
		saved.close();
	}
	console.log(failures ? `\n${failures} check(s) failed` : '\nAll tutorial move-on checks passed');
	process.exit(failures ? 1 : 0);
})();
