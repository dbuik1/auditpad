// Focused smoke for the Workbench tutorial's in-memory practice.
//
// A tutorial run must leave every store the real audit owns exactly as it was.
// This drives the application in jsdom across the page loads a tutorial spans
// — the real audit, the practising page, a reload mid-tutorial, and the real
// audit again — carrying browser storage, the IndexedDB evidence store and a
// linked auto-save file from one load to the next, as a browser would.
//
// The real audit is dirty, is linked to an auto-save file, and references a
// screenshot older than the sweep's grace period, so every persistence path
// that could leak has something to leak into. The run makes practice edits,
// switches mode, changes the workspace preset, closes three dialogs and the
// Tools menu with Escape, imports the tutorial's sample Scanner export on the
// step that teaches it, reloads mid-chapter, tries every import and a
// question pack's Apply, clears the practice audit with Clear all data, and leaves
// through Escape with a keystroke save still waiting. Afterwards every localStorage key other than the tutorial's
// own, both IndexedDB stores and the auto-save file must be untouched.
//
// The last step offers the Testing coach. The practising page stores no
// preference, so a tick there writes nothing: the choice leaves with the exit
// line and is applied to the AI settings by the real page, after the reload,
// which says so. Finishing past the offer unticked is stored as a no, and an
// auditor whose coach is already on is not asked.
//
// Run: node tests/js/smoke_workbench_tutorial_isolation.js
'use strict';

process.on('unhandledRejection', error => { console.error('UNHANDLED:', error && error.stack || error); process.exit(2); });

const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
const WorkbenchTutorial = require(path.join(ROOT, 'app', 'workbench-tutorial.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const LAST_CHAPTER_STEPS = WorkbenchTutorial.CHAPTERS[WorkbenchTutorial.CHAPTERS.length - 1].steps.length;
// The line shown on the page once the tutorial has been left.
const exitLine = doc => (doc.querySelector('#session-message-region .session-message-text')?.textContent || '').trim();

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The tutorial's own keys are the only ones a run may write.
const TUTORIAL_LOCAL_KEYS = new Set([WorkbenchTutorial.STATE_KEY, WorkbenchTutorial.INVITE_KEY]);

const SCREENSHOT_ID = 'realshot1';
const SCREENSHOT_REF = `fettle-screenshot:1:${SCREENSHOT_ID}`;
const REAL_TITLE = 'Stored audit – do not touch';
// The real audit carries its identity, as every stored audit does once it
// has been opened, so loading it writes nothing back.
const REAL_AUDIT = {
	auditId: '0b7f6a52-3c1d-4e8a-9f20-5d6c7b8a9e10',
	revision: 4,
	updatedAt: '2026-11-01T09:00:00.000Z',
	projectDetails: { 'project-title': REAL_TITLE, 'project-url': 'https://example.test', browsers: [], browserVersions: {}, contacts: [], automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {},
	findings: [{ id: 1, section: 'manual', description: 'Real finding', images: [SCREENSHOT_REF] }],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};
const NOW = Date.now();
const INITIAL_LOCAL = {
	a11yAuditData: JSON.stringify(REAL_AUDIT),
	a11yAuditData_backup: JSON.stringify({ at: NOW - 120000, data: REAL_AUDIT }),
	a11yGuidedState: JSON.stringify({ phaseIndex: 0, stepIndex: 0 }),
	// No stored mode, so a mode switch that wrote one would add a key.
	a11yLinearWorkspacePreset: 'balanced',
	a11yLinearWorkspaceSettings: JSON.stringify({}),
	// Modified after its last export: a dirty audit, which is what makes a
	// restored auto-save link catch the file up.
	a11yLastModified: String(NOW - 30000),
	a11yLastExport: String(NOW - 60000),
	a11yTheme: 'light',
	// Each step here is left by Next, so the tutorial does not move on by itself.
	[WorkbenchTutorial.MOVE_ON_KEY]: 'off',
};

// One evidence store for every load, as one browser profile has one.
const idb = createIndexedDb();
idb.version = 2;
idb.store('kv');
idb.store('screenshots').set(SCREENSHOT_ID, {
	dataUrl: 'data:image/png;base64,AAAA',
	at: NOW - 11 * 60 * 1000,
	bytes: 4,
});
const file = { writes: 0, contents: [] };
const handle = {
	name: 'audit-autosave.json',
	queryPermission: async () => 'granted',
	requestPermission: async () => 'granted',
	createWritable: async () => ({
		write: async data => { file.writes += 1; file.contents.push(String(data)); },
		close: async () => {},
	}),
};
idb.store('kv').set('autosaveHandle', handle);

// The page's navigation is the one thing jsdom does not do; everything else
// it reports is a real error. Each attempted navigation is counted, so a check
// can tell whether an action reloaded the page.
const navigation = { attempts: 0 };
function quietConsole() {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (/Not implemented: navigation/.test(String(error && error.message))) { navigation.attempts += 1; return; }
		console.error('JSDOM ERROR:', error && error.stack || error);
	});
	return virtualConsole;
}

// Timers of a second or more — the evidence sweep, the auto-save debounce and,
// on request, the rolling backup's interval — run at once, so each would have
// fired well within the smoke's waits. The keystroke save's 300 ms is left
// alone: it is the save that has to be caught still waiting. So is the
// deadline on reading the stored audit, which would otherwise race the read.
function boot(local, session, options = {}) {
	return bootWorkbench({
		virtualConsole: quietConsole(),
		beforeScripts(win) {
			Object.entries(local).forEach(([key, value]) => win.localStorage.setItem(key, value));
			Object.entries(session).forEach(([key, value]) => win.sessionStorage.setItem(key, value));
			win.indexedDB = idb.indexedDB;
			win.showSaveFilePicker = async () => handle;
			const setTimeoutReal = win.setTimeout.bind(win);
			const shorten = delay => ((delay || 0) >= 1000 && delay !== WorkbenchStorage.AUDIT_READ_DEADLINE_MS ? 10 : delay);
			win.setTimeout = (fn, delay, ...args) => setTimeoutReal(fn, shorten(delay), ...args);
			if (options.fastIntervals) {
				const setIntervalReal = win.setInterval.bind(win);
				win.setInterval = (fn, delay, ...args) => setIntervalReal(fn, (delay || 0) >= 1000 ? 25 : delay, ...args);
			}
		},
	});
}

function storageObject(storage) {
	const out = {};
	for (let index = 0; index < storage.length; index += 1) {
		const key = storage.key(index);
		out[key] = storage.getItem(key);
	}
	return out;
}

// What a browser does as the page goes: the unload events, then the page's
// storage is what the next load reads.
function unload(page) {
	const { window } = page;
	window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));
	window.dispatchEvent(new window.Event('pagehide'));
	const carried = { local: storageObject(window.localStorage), session: storageObject(window.sessionStorage) };
	page.close();
	return carried;
}

function realStores(local) {
	const kept = {};
	Object.keys(local).sort().forEach(key => { if (!TUTORIAL_LOCAL_KEYS.has(key)) kept[key] = local[key]; });
	const stores = {};
	idb.stores.forEach((entries, name) => {
		stores[name] = Array.from(entries.keys()).sort().map(key => {
			const value = entries.get(key);
			return [key, value === handle ? '<the linked file handle>' : JSON.stringify(value)];
		});
	});
	return JSON.stringify({ local: kept, idb: stores, fileWrites: file.writes });
}

function diff(before, after) {
	const a = JSON.parse(before);
	const b = JSON.parse(after);
	const lines = [];
	new Set([...Object.keys(a.local), ...Object.keys(b.local)]).forEach(key => {
		if (a.local[key] !== b.local[key]) lines.push(`localStorage ${key}: ${String(a.local[key]).slice(0, 60)} -> ${String(b.local[key]).slice(0, 60)}`);
	});
	if (JSON.stringify(a.idb) !== JSON.stringify(b.idb)) lines.push(`IndexedDB: ${JSON.stringify(a.idb)} -> ${JSON.stringify(b.idb)}`);
	if (a.fileWrites !== b.fileWrites) lines.push(`auto-save file writes: ${a.fileWrites} -> ${b.fileWrites}`);
	return lines.join('\n  ');
}

function position(page) {
	const raw = page.window.localStorage.getItem(WorkbenchTutorial.STATE_KEY);
	return raw ? JSON.parse(raw) : null;
}

function panelHeading(page) {
	return page.document.getElementById('workbench-tutorial-heading')?.textContent || '';
}

function next(page) {
	page.document.getElementById('workbench-tutorial-next').click();
}

function type(page, element, value) {
	element.focus();
	element.value = value;
	element.dispatchEvent(new page.window.Event('input', { bubbles: true }));
}

function pressEscape(page) {
	const target = page.document.activeElement || page.document.body;
	const event = new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
	target.dispatchEvent(event);
}

function sessionMessage(page) {
	return page.document.getElementById('session-message-region')?.textContent || '';
}

function visibleModal(page) {
	return page.document.querySelector('.modal-overlay:not(.is-hidden)');
}

function watchFilePicker(window) {
	const prototype = window.HTMLInputElement.prototype;
	const click = prototype.click;
	let count = 0;
	prototype.click = function () {
		if (this.matches('.open-file-input')) count += 1;
		return click.call(this);
	};
	return () => { prototype.click = click; return count; };
}

// The step that teaches the Scanner hand-off. Its Import Scanner findings
// entry brings the sample export into the practice audit: two pages, and
// three findings, since the contrast failure on both pages is one finding.
// The stored audit stays byte for byte as it was, nothing reloads, and the
// file window stays shut.
async function practiceImport(page, before) {
	const { document, localStorage } = page.window;
	const stopWatching = watchFilePicker(page.window);
	const reloadsBefore = navigation.attempts;
	document.getElementById('tools-btn').click();
	document.getElementById('import-scanner-btn').click();
	await wait(100);
	check('the practice import never opens a native file picker', stopWatching() === 0);
	check('the practice import does not reload the page', navigation.attempts === reloadsBefore);
	check('the practice import opens no window and shows no failure', !visibleModal(page));
	const findings = document.querySelectorAll('#finding-list-p1-automated .finding-item');
	check('the sample\'s three findings land in the practice audit', findings.length === 3, `${findings.length} findings`);
	const pages = Array.from(document.querySelectorAll('#fs-details .sample-pages-list .sp-name')).map(name => name.textContent);
	check('the sample\'s two pages join the practice audit', pages.includes('Home') && pages.includes('Contact us'), pages.join(', '));
	const message = sessionMessage(page);
	check('the confirmation reports the import', message.includes(WorkbenchCopy.scannerImport.imported(3)), message);
	check('the confirmation names the next tutorial action',
		message.includes(WorkbenchCopy.tutorial.practiceImport.nextChapter(WorkbenchCopy.tutorial.panel.next, 3, 'Record a failed check')), message);
	// The real page moved the stored audit into the evidence database as it
	// booted, so that is where it now lives.
	check('the stored audit is byte for byte as it was', idb.store('kv').get('a11yAuditData') === INITIAL_LOCAL.a11yAuditData);
	const after = realStores(storageObject(localStorage));
	check('the practice import touches no store the real audit owns', after === before, diff(before, after));
}

// Open a dialog, press Escape inside it, and report what became of the dialog
// and of the tutorial.
async function escapeFromDialog(page, label, open) {
	const before = position(page);
	open();
	await wait(20);
	const overlay = visibleModal(page);
	check(`${label} opens while the tutorial runs`, !!overlay);
	pressEscape(page);
	await wait(20);
	check(`Escape closes ${label}`, !visibleModal(page));
	check(`Escape in ${label} leaves the tutorial running`,
		JSON.stringify(position(page)) === JSON.stringify(before), JSON.stringify(position(page)));
	check(`Escape in ${label} does not hide the step panel`,
		page.document.getElementById('workbench-tutorial-panel')?.hidden === false);
}

(async () => {
	// ---- The real audit, before the tutorial ----
	const real = boot(INITIAL_LOCAL, {});
	await whenWorkbenchBooted(real.window);
	const autoSaveDeadline = Date.now() + 5000;
	while ((!file.writes || real.window.localStorage.getItem('a11yLastExport') === INITIAL_LOCAL.a11yLastExport)
		&& Date.now() < autoSaveDeadline) await wait(20);
	check('the real audit boots on its own data',
		real.document.getElementById('project-title')?.value === REAL_TITLE);
	check('the real audit reaches its linked file, so the link is live', file.writes >= 1, `${file.writes} writes`);
	check('the real audit\'s own sweep keeps the screenshot it references',
		idb.store('screenshots').has(SCREENSHOT_ID));
	const before = realStores(storageObject(real.window.localStorage));

	openSettingsPage(real.document, 'help');
	await wait(20);
	real.document.querySelector('.settings-page [data-tutorial-act="start"]').click();
	check('starting the tutorial stores its position at the first step',
		position(real) && position(real).chapter === 'setup' && position(real).step === 0);
	let carried = unload(real);

	// ---- The practising page ----
	let practice = boot(carried.local, carried.session, { fastIntervals: true });
	await wait(250);
	check('the practising page shows the tutorial', practice.document.getElementById('workbench-tutorial-panel')?.hidden === false);
	check('the practice audit starts empty rather than from the stored audit',
		practice.document.getElementById('project-title')?.value === '');
	check('the save status says the practice audit is not saved',
		practice.document.getElementById('save-status')?.getAttribute('aria-label') === WorkbenchCopy.saveStatus.practice,
		practice.document.getElementById('save-status')?.getAttribute('aria-label'));
	check('the auto-save control is not offered while practising',
		practice.document.getElementById('autosave-btn')?.classList.contains('is-hidden'));
	check('no restart notice on a fresh start',
		!/Tutorial restarted/.test(practice.document.getElementById('session-message-region')?.textContent || ''));

	// Chapter 1: a practice edit, typed and then settled.
	type(practice, practice.document.getElementById('project-title'), 'Practice audit');
	practice.document.getElementById('project-title').dispatchEvent(new practice.window.Event('change', { bubbles: true }));
	await wait(400);
	type(practice, practice.document.getElementById('project-url'), 'https://practice.test');
	await wait(400);
	for (let step = 0; step < WorkbenchTutorial.CHAPTERS[0].steps.length; step += 1) next(practice);

	// Chapter 2: open the phase and answer a check.
	check('chapter 2 is reached', (position(practice) || {}).chapter === 'answer', JSON.stringify(position(practice)));
	next(practice);
	const option = practice.document.querySelector('#fs-phase2 .checklist-options input[type="radio"]');
	check('a check can be answered in practice', !!option);
	if (option) {
		option.checked = true;
		option.dispatchEvent(new practice.window.Event('change', { bubbles: true }));
	}
	await wait(100);

	// Mode and workspace preferences change on screen and nowhere else.
	practice.document.querySelector('.mode-tab[data-mode="guided"]')?.click();
	practice.document.querySelector('.mode-tab[data-mode="linear"]')?.click();
	check('the mode switch still works while practising', practice.document.body.dataset.auditMode === 'linear');
	openSettingsPage(practice.document, 'screen');
	await wait(20);
	const preset = practice.document.getElementById('field-preset');
	preset.value = 'full';
	preset.dispatchEvent(new practice.window.Event('change', { bubbles: true }));
	closeSettings(practice.document);
	await wait(20);
	check('the Auditpad preset is applied to the practising page', !visibleModal(practice)
		&& practice.document.getElementById('linear-mode-container').dataset.linearPreset === 'full');
	let imported = false;
	while ((position(practice) || {}).chapter === 'answer') {
		next(practice);
		const here = WorkbenchTutorial.CHAPTERS[1].steps[(position(practice) || {}).step];
		if ((position(practice) || {}).chapter === 'answer' && here && here.practiceImport) {
			await practiceImport(practice, before);
			imported = true;
		}
	}
	check('chapter 2 ends on its practice Scanner import', imported);

	// ---- Escape closes a dialog and nothing more ----
	await escapeFromDialog(practice, 'the workspace settings dialog', () => practice.document.getElementById('linear-workspace-settings-btn').click());
	await escapeFromDialog(practice, 'the finding form', () => practice.document.getElementById('add-evidence-btn').click());

	// ---- A reload mid-chapter ----
	check('chapter 3 is reached', (position(practice) || {}).chapter === 'finding', JSON.stringify(position(practice)));
	next(practice);
	check('the auditor is part-way through chapter 3', (position(practice) || {}).chapter === 'finding' && (position(practice) || {}).step === 1);
	carried = unload(practice);
	practice = boot(carried.local, carried.session, { fastIntervals: true });
	await wait(250);
	check('a reload keeps the chapter and restarts it at its first step',
		(position(practice) || {}).chapter === 'finding' && (position(practice) || {}).step === 0, JSON.stringify(position(practice)));
	check('the restart says so where it can be seen',
		(practice.document.getElementById('session-message-region')?.textContent || '').includes(WorkbenchCopy.tutorial.restarted(3, 'Record a failed check')),
		practice.document.getElementById('session-message-region')?.textContent);
	check('the reloaded page is on a new practice audit',
		practice.document.getElementById('project-title')?.value === '');
	check('the restarted step is the one on screen',
		panelHeading(practice) === WorkbenchCopy.tutorial.chapters.finding.steps['fail-check'].heading, panelHeading(practice));

	// ---- The Tools menu's Escape ----
	{
		const tools = practice.document.getElementById('tools-menu');
		const toolsButton = practice.document.getElementById('tools-btn');
		const toolsBefore = position(practice);
		toolsButton.click();
		check('the Tools menu opens while the tutorial runs', !tools.hidden && toolsButton.getAttribute('aria-expanded') === 'true');
		practice.document.getElementById('import-json-btn').focus();
		pressEscape(practice);
		await wait(20);
		check('Escape closes the Tools menu', tools.hidden && toolsButton.getAttribute('aria-expanded') === 'false');
		check('Escape in the Tools menu leaves the tutorial running',
			JSON.stringify(position(practice)) === JSON.stringify(toolsBefore), JSON.stringify(position(practice)));
	}

	// ---- A showing tooltip's Escape ----
	{
		const probe = practice.document.createElement('button');
		probe.type = 'button';
		probe.setAttribute('aria-label', 'Remove this page');
		probe.textContent = '×';
		practice.document.querySelector('main')?.appendChild(probe);
		const tooltipBefore = position(practice);
		probe.focus();
		check('an icon-only control shows its tooltip on focus', !!practice.document.getElementById('app-tooltip'));
		pressEscape(practice);
		await wait(20);
		check('Escape dismisses the tooltip', !practice.document.getElementById('app-tooltip'));
		check('Escape that dismisses a tooltip leaves the tutorial running',
			JSON.stringify(position(practice)) === JSON.stringify(tooltipBefore), JSON.stringify(position(practice)));
		probe.remove();
	}

	// ---- Imports are refused while practising ----
	{
		const storesBeforeImports = realStores(storageObject(practice.window.localStorage));
		const navigationsBefore = navigation.attempts;
		const refusals = [
			['an audit file import', 'import-json-btn'],
			['a Scanner file import', 'import-scanner-btn'],
			['an import of review feedback', 'import-feedback-btn'],
			['a retest', 'start-retest-btn'],
		];
		for (const [label, buttonId] of refusals) {
			const stopWatching = watchFilePicker(practice.window);
			practice.document.getElementById(buttonId).click();
			const dialog = practice.document.querySelector('.open-file-dialog');
			check(`${label} offers no way to choose a file while practising`, !!dialog && !dialog.querySelector('[data-act="choose"]'));
			check(`${label} says why and offers the way out of the tutorial`,
				dialog?.querySelector('.open-file-drop-text')?.textContent === practice.window.WorkbenchOpenFile.COPY.practice
				&& dialog.querySelector('[data-act="leave"]')?.textContent === WorkbenchCopy.tutorial.importRefusedAction);

			// A file that reaches the window some other way is refused too,
			// before it is read.
			const input = dialog.querySelector('.open-file-input');
			let read = false;
			const chosen = new practice.window.File([JSON.stringify({ format: 'accessibility-audit-scanner-export', version: 2, findings: [] })], 'import.json', { type: 'application/json' });
			chosen.slice = () => { read = true; return practice.window.File.prototype.slice.call(chosen, 0, 0); };
			Object.defineProperty(input, 'files', { configurable: true, value: [chosen] });
			Object.defineProperty(input, 'value', { configurable: true, writable: true, value: '' });
			input.dispatchEvent(new practice.window.Event('change', { bubbles: true }));
			await wait(50);
			check(`${label} never opens a native file picker`, stopWatching() === 0);
			check(`a file chosen for ${label} is never read while practising`, !read && !dialog.querySelector('.open-file-found'));
		}
		practice.document.querySelector('.open-file-dialog [data-act="leave"]')?.click();
		check('the way out closes the window and moves focus to Exit the tutorial',
			!practice.document.querySelector('.open-file-dialog')
			&& practice.document.activeElement === practice.document.getElementById('workbench-tutorial-exit'));

		// Send to Workbench: the bridge answers with the refusal and asks nothing.
		const bridgeReplies = [];
		practice.window.addEventListener('message', event => {
			if (event.data && event.data.type === 'a11y-workbench-import-result') bridgeReplies.push(event.data);
		});
		practice.window.dispatchEvent(new practice.window.MessageEvent('message', {
			source: practice.window,
			data: { type: 'a11y-scanner-export', payload: { findings: [{ id: 'x' }], samplePages: [] } },
		}));
		await wait(50);
		check('Send to Workbench asks nothing while practising', !visibleModal(practice));
		check('Send to Workbench is answered with the refusal',
			bridgeReplies.some(reply => reply.ok === false && reply.error === WorkbenchCopy.tutorial.scannerRefusedReply), JSON.stringify(bridgeReplies));
		check('Send to Workbench says how to import instead', sessionMessage(practice).includes(WorkbenchCopy.tutorial.scannerRefused));
		check('and offers to exit the tutorial from the message',
			practice.document.querySelector('#session-message-region .session-message-action')?.textContent === WorkbenchCopy.tutorial.panel.exit);
		check('no refused import reloaded the page', navigation.attempts === navigationsBefore, `${navigation.attempts - navigationsBefore} reloads`);
		check('no refused import reached a real store',
			realStores(storageObject(practice.window.localStorage)) === storesBeforeImports);
	}

	// ---- Applying a question pack is refused while practising ----
	{
		const storesBefore = realStores(storageObject(practice.window.localStorage));
		const sessionBefore = JSON.stringify(storageObject(practice.window.sessionStorage));
		const navigationsBefore = navigation.attempts;
		practice.document.getElementById('session-message-region').innerHTML = '';
		openSettingsPage(practice.document, 'organisation');
		practice.document.getElementById('pack-editor-btn')?.click();
		await wait(20);
		const editor = practice.document.querySelector('.pack-editor-overlay');
		check('the question pack editor opens while practising', !!editor);
		// A pack the composition accepts, loaded the way an auditor would, so
		// Apply has something it would otherwise write.
		const loadInput = editor?.querySelector('.pe-load-input');
		const pack = { schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'practice-pack', version: 1,
			operations: [{ op: 'reword', questionId: 'q-p1-page-title', text: 'Does each page have a title that names it?' }] };
		if (loadInput) {
			Object.defineProperty(loadInput, 'files', { configurable: true,
				value: [new practice.window.File([JSON.stringify(pack)], 'pack.json', { type: 'application/json' })] });
			loadInput.dispatchEvent(new practice.window.Event('change', { bubbles: true }));
		}
		await wait(50);
		check('the loaded pack is in the editor', editor?.querySelector('.pe-id')?.value === 'practice-pack');
		const applyNote = editor?.querySelector('#' + editor?.querySelector('.pe-apply')?.getAttribute('aria-describedby'));
		check('the hint beside Apply says to exit the tutorial, not that Apply reloads',
			applyNote?.textContent === WorkbenchCopy.tutorial.packApplyRefused, applyNote?.textContent);
		editor?.querySelector('.pe-apply')?.click();
		await wait(50);
		check('Apply writes no question pack to session storage while practising',
			JSON.stringify(storageObject(practice.window.sessionStorage)) === sessionBefore,
			JSON.stringify(storageObject(practice.window.sessionStorage)));
		check('Apply does not reload the page while practising', navigation.attempts === navigationsBefore,
			`${navigation.attempts - navigationsBefore} reloads`);
		check('Apply says to exit the tutorial to apply a question pack',
			sessionMessage(practice).includes(WorkbenchCopy.tutorial.packApplyRefused), sessionMessage(practice));
		check('the refusal is not hidden behind the editor', !practice.document.querySelector('.pack-editor-overlay'));
		const action = practice.document.querySelector('#session-message-region .session-message-action');
		check('the refusal points at the control that exits the tutorial',
			action?.textContent === WorkbenchCopy.tutorial.importRefusedAction);
		action?.click();
		check('the refusal\'s action moves focus to Exit the tutorial',
			practice.document.activeElement === practice.document.getElementById('workbench-tutorial-exit'));
		check('the refused Apply reached no real store',
			realStores(storageObject(practice.window.localStorage)) === storesBefore);
		check('the tutorial is still running after the refused Apply',
			practice.document.getElementById('workbench-tutorial-panel')?.hidden === false);
	}

	// ---- Clear all data acts on the practice audit alone ----
	{
		check('Clear all data says it acts on the practice audit',
			practice.document.getElementById(practice.document.getElementById('clear-all-btn')?.getAttribute('aria-describedby') || '')?.textContent === WorkbenchCopy.clearAll.practice.toolDescription);
		type(practice, practice.document.getElementById('project-title'), 'Practice audit before Clear all data');
		await wait(400);
		const clearPosition = position(practice);
		const navigationsBefore = navigation.attempts;
		practice.document.getElementById('clear-all-btn').click();
		await wait(20);
		const confirm = visibleModal(practice);
		check('Clear all data asks about the practice audit',
			!!confirm && confirm.textContent.includes(WorkbenchCopy.clearAll.practice.heading)
			&& confirm.textContent.includes(WorkbenchCopy.clearAll.practice.message), confirm && confirm.textContent);
		confirm?.querySelector('[data-act="confirm"]')?.click();
		await wait(50);
		check('confirming reloads onto a new practice audit', navigation.attempts === navigationsBefore + 1,
			`${navigation.attempts - navigationsBefore} reloads`);
		carried = unload(practice);
		check('THE INVARIANT: Clear all data while practising leaves every real store exactly as it was',
			realStores(carried.local) === before, diff(before, realStores(carried.local)));
		check('Clear all data while practising keeps the auto-save link and the stored screenshot',
			idb.store('kv').get('autosaveHandle') === handle && idb.store('screenshots').has(SCREENSHOT_ID));
		practice = boot(carried.local, carried.session, { fastIntervals: true });
		await wait(250);
		check('after Clear all data the tutorial carries on in the same chapter',
			(position(practice) || {}).chapter === clearPosition.chapter && (position(practice) || {}).step === 0, JSON.stringify(position(practice)));
		check('after Clear all data the practice audit is new', practice.document.getElementById('project-title')?.value === '');
	}

	for (let step = 0; step < WorkbenchTutorial.CHAPTERS[2].steps.length; step += 1) next(practice);

	// Chapter 4: the summary editor, then on to the last step.
	check('chapter 4 is reached', (position(practice) || {}).chapter === 'report', JSON.stringify(position(practice)));
	check('the Testing coach is not offered before the last step',
		practice.document.querySelector('.tutorial-panel-coach')?.hidden === true);
	next(practice);
	await escapeFromDialog(practice, 'the summary editor', () => practice.document.querySelector('#fs-summary .summary-editor-open-btn').click());
	for (let step = 1; step < WorkbenchTutorial.CHAPTERS[3].steps.length; step += 1) next(practice);
	// Generate the report, then the statement chapter to its last step.
	const soloSteps = WorkbenchTutorial.CHAPTERS[4].steps.filter(step => !step.teamOnly);
	for (let step = 0; step < soloSteps.length; step += 1) next(practice);
	check('the statement chapter is reached', (position(practice) || {}).chapter === 'statement', JSON.stringify(position(practice)));
	for (let step = 1; step < LAST_CHAPTER_STEPS; step += 1) next(practice);
	check('the last step is reached', (position(practice) || {}).chapter === 'statement' && (position(practice) || {}).step === LAST_CHAPTER_STEPS - 1,
		JSON.stringify(position(practice)));

	// ---- The last step offers the Testing coach, and a tick writes nothing ----
	const coachLine = practice.document.querySelector('.tutorial-panel-coach');
	const coachBox = practice.document.getElementById('workbench-tutorial-coach');
	const coachCopy = WorkbenchCopy.tutorial.coachOffer;
	check('the last step offers the Testing coach as an unticked checkbox',
		!!coachLine && coachLine.hidden === false && !!coachBox && coachBox.type === 'checkbox' && coachBox.checked === false
		&& coachBox.closest('label')?.textContent.trim() === coachCopy.label);
	check('the offer is secondary: the step keeps its one primary control',
		practice.document.getElementById('workbench-tutorial-next')?.textContent === WorkbenchCopy.tutorial.panel.finish
		&& !coachLine.querySelector('button'));
	check('the offer\'s hint says when it takes effect and, with AI assistance not set up, where to set it up',
		practice.document.getElementById(coachBox.getAttribute('aria-describedby'))?.textContent === `${coachCopy.hint}. ${coachCopy.notSetUp}`,
		practice.document.getElementById(coachBox.getAttribute('aria-describedby'))?.textContent);
	coachBox.checked = true;
	coachBox.dispatchEvent(new practice.window.Event('change', { bubbles: true }));
	await wait(50);
	check('ticking the offer on the practising page writes no AI setting',
		practice.window.localStorage.getItem('a11yAiSettings') === null,
		String(practice.window.localStorage.getItem('a11yAiSettings')));

	// ---- Leaving through Escape with a keystroke save waiting ----
	const summary = practice.document.getElementById('s-summary-text');
	// Escape is pressed in the field itself, straight after the keystroke, so
	// the debounced save is still waiting and no blur has written it.
	type(practice, summary, 'PRACTICE EDIT – must never reach the stored audit');
	check('no dialog is open as Escape is pressed', !visibleModal(practice));
	pressEscape(practice);
	check('Escape with no dialog open leaves the tutorial', position(practice) === null);
	carried = unload(practice);
	await wait(500);

	const after = realStores(carried.local);
	check('every real store is exactly as it was before the tutorial', before === after, diff(before, after));
	check('the coach choice has reached no stored key as the practising page goes', !('a11yAiSettings' in carried.local));
	check('the coach choice leaves in the tutorial\'s own exit line',
		(() => {
			try {
				const record = JSON.parse(carried.session[WorkbenchTutorial.EXIT_KEY]);
				return record.coach === true && record.message === WorkbenchCopy.tutorial.exited;
			} catch (error) { return false; }
		})(), String(carried.session[WorkbenchTutorial.EXIT_KEY]));
	check('the practice edit reached no stored key',
		!Object.values(carried.local).some(value => String(value).includes('PRACTICE EDIT') || String(value).includes('Practice audit')));
	check('no write reached the linked auto-save file', !file.contents.some(text => text.includes('Practice audit')));
	check('the screenshot older than the grace period is still stored', idb.store('screenshots').has(SCREENSHOT_ID));
	check('the tutorial left no practice key behind',
		WorkbenchTutorial.RETIRED_PRACTICE_KEYS.every(key => !(key in carried.local)));

	// ---- The real audit, after the tutorial ----
	const back = boot(carried.local, carried.session);
	// The real page reads its audit from the database before it builds, so the
	// exit line is written only once that read is done.
	await whenWorkbenchBooted(back.window);
	await wait(100);
	check('the real audit is the one on screen again', back.document.getElementById('project-title')?.value === REAL_TITLE);
	check('the tutorial is not running', back.document.getElementById('workbench-tutorial-panel')?.hidden !== false);
	{
		const applied = JSON.parse(back.window.localStorage.getItem('a11yAiSettings') || 'null');
		check('the coach choice is applied to the AI settings once the real page is back',
			!!applied && applied.coach === true && applied.features['testing-coach'] === true, JSON.stringify(applied));
		check('the exit line says the Testing coach is on',
			exitLine(back.document) === `${WorkbenchCopy.tutorial.exited} ${WorkbenchCopy.tutorial.coachOn}`,
			exitLine(back.document));
		check('the exit line is spent once it is read', back.window.sessionStorage.getItem(WorkbenchTutorial.EXIT_KEY) === null);
		const others = storageObject(back.window.localStorage);
		delete others.a11yAiSettings;
		check('applying the choice changes no other stored key', realStores(others) === before, diff(before, realStores(others)));
	}
	back.close();

	// ---- Finishing past the offer unticked is a no, applied after leaving ----
	const lastChapter = { active: true, chapter: 'statement', step: 0, startedAt: '2026-08-14T00:00:00.000Z' };
	async function lastStep(local) {
		const page = boot(Object.assign({}, local, { [WorkbenchTutorial.STATE_KEY]: JSON.stringify(lastChapter) }), {}, { fastIntervals: true });
		await wait(250);
		for (let step = 1; step < LAST_CHAPTER_STEPS; step += 1) next(page);
		return page;
	}
	{
		const page = await lastStep(INITIAL_LOCAL);
		check('a second run reaches the last step', (position(page) || {}).chapter === 'statement' && (position(page) || {}).step === LAST_CHAPTER_STEPS - 1,
			JSON.stringify(position(page)));
		check('the offer is unticked again', page.document.getElementById('workbench-tutorial-coach')?.checked === false
			&& page.document.querySelector('.tutorial-panel-coach')?.hidden === false);
		next(page);
		const left = unload(page);
		check('finishing writes no AI setting on the practising page', !('a11yAiSettings' in left.local));
		const real2 = boot(left.local, left.session);
		await whenWorkbenchBooted(real2.window);
		await wait(100);
		const applied = JSON.parse(real2.window.localStorage.getItem('a11yAiSettings') || 'null');
		check('finishing past the offer unticked is stored as a no once the real page is back',
			!!applied && applied.coach === false && !('testing-coach' in (applied.features || {})), JSON.stringify(applied));
		check('the exit line then says nothing about the coach',
			exitLine(real2.document) === WorkbenchCopy.tutorial.finished,
			exitLine(real2.document));
		real2.close();
	}
	{
		// Leaving early, with the offer never reached, answers nothing.
		const page = boot(Object.assign({}, INITIAL_LOCAL, { [WorkbenchTutorial.STATE_KEY]: JSON.stringify(lastChapter) }), {}, { fastIntervals: true });
		await wait(250);
		page.document.getElementById('workbench-tutorial-exit').click();
		const left = unload(page);
		const real3 = boot(left.local, left.session);
		await whenWorkbenchBooted(real3.window);
		await wait(100);
		check('leaving before the offer leaves the coach question unanswered',
			!('coach' in JSON.parse(real3.window.localStorage.getItem('a11yAiSettings') || '{}')),
			String(real3.window.localStorage.getItem('a11yAiSettings')));
		real3.close();
	}
	{
		const page = await lastStep(Object.assign({}, INITIAL_LOCAL, { a11yAiSettings: JSON.stringify({ version: 1, coach: true, features: { 'testing-coach': true } }) }));
		check('an auditor whose coach is already on is not asked on the last step',
			page.document.querySelector('.tutorial-panel-coach')?.hidden === true);
		next(page);
		const left = unload(page);
		const real4 = boot(left.local, left.session);
		await whenWorkbenchBooted(real4.window);
		await wait(100);
		check('and finishing leaves their coach on',
			JSON.parse(real4.window.localStorage.getItem('a11yAiSettings') || '{}').coach === true);
		real4.close();
	}

	// ---- A practising page keeps no feedback on AI results ------------------
	// Feedback on AI results lives in an IndexedDB database of its own. On a
	// practising page an AI suggestion carries no rating pair, accepting it
	// records nothing, AI settings shows no Feedback section, and the
	// database is never so much as opened, so a record the real audit left
	// there is exactly as it was. The same page outside the tutorial does
	// carry the pair, which is what shows the practising page was withheld
	// it rather than never offered it.
	{
		const { bootAiWorkbench, chatReply, installExecCommand } = require('./helpers/ai-workbench');
		const { installIndexedDb } = require('./helpers/indexeddb-memory');
		const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
		const QID = 'q-p1-alttext-exists';
		const kept = FettleAi.feedbackRecord({
			id: 'fb-real-audit-1',
			product: 'workbench',
			feature: 'criterion-prose-polish',
			model: 'test-model',
			input: { reportText: 'Wording from the real audit.' },
			output: { rewritten: 'Wording from the real audit, tidied.', changes: [], uncertain: false },
			verdict: 'useful',
			recordedAt: '2026-10-06T09:00:00.000Z',
		});
		const polishOn = async practising => {
			let feedbackDb = null;
			const kit = await bootAiWorkbench({
				audit: {},
				withKey: !practising,
				features: { 'criterion-prose-polish': true },
				completions: [{ status: 200, json: chatReply({ rewritten: 'The images on the home page carry no text alternative.', changes: [], uncertain: false }) }],
				beforeScripts(win) {
					feedbackDb = installIndexedDb(win);
					const database = { name: 'a11yAiFeedback', version: 1, stores: new Map([['records', new Map([[kept.id, kept]])]]), connections: new Set() };
					feedbackDb.databases.set('a11yAiFeedback', database);
					win.localStorage.setItem('a11yAuditMode', 'linear');
					if (practising) win.localStorage.setItem(WorkbenchTutorial.STATE_KEY, JSON.stringify(lastChapter));
				},
			});
			installExecCommand(kit.window);
			await kit.settle(200);
			if (practising) {
				openSettingsPage(kit.document, 'ai');
				kit.type(kit.document.querySelector('#ai-key'), kit.FIXTURE_KEY);
				kit.click(kit.document.querySelector('[data-act="save"]'));
				closeSettings(kit.document);
			}
			const radio = kit.document.querySelector(`.checklist-options[data-question-id="${QID}"] input[type="radio"][value="no"]`);
			radio.checked = true;
			radio.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
			await kit.settle(100);
			kit.type(kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] textarea[data-input-key="reportText"]`), 'Images on the home page carry no text alternative.');
			await kit.settle(100);
			const slot = () => kit.document.querySelector(`.ai-report-slot[data-question-id="${QID}"]`);
			kit.click(slot().querySelector('.ai-action-btn'));
			// The suggestion renders after the mocked reply resolves, which can take
			// longer than a fixed pause on a busy machine, so wait for it to appear.
			for (let waited = 0; waited < 3000 && !slot().querySelector('.ai-suggestion'); waited += 50) await kit.settle(50);
			await kit.settle(100);
			return { kit, feedbackDb, slot, records: () => Array.from(feedbackDb.databases.get('a11yAiFeedback').stores.get('records').values()) };
		};

		const practice = await polishOn(true);
		check('the practising page is practising, and its AI suggestion arrived',
			practice.kit.window.WorkbenchTutorial.practising() === true && !!practice.slot().querySelector('.ai-suggestion'));
		check('a suggestion on a practising page carries no rating pair', !practice.slot().querySelector('.ai-rating'));
		practice.kit.click(practice.slot().querySelector('.ai-suggestion-primary'));
		await practice.kit.settle(150);
		openSettingsPage(practice.kit.document, 'ai');
		await practice.kit.settle(150);
		check('AI settings on a practising page shows no Feedback section',
			!!practice.kit.document.querySelector('.ai-settings-overlay')
			&& !practice.kit.document.querySelector('#ai-feedback-capture'));
		check('accepting a suggestion while practising never opens the feedback database',
			!practice.feedbackDb.log.some(entry => /a11yAiFeedback/.test(entry)), practice.feedbackDb.log.join(', '));
		check('the feedback the real audit left is exactly as it was',
			JSON.stringify(practice.records()) === JSON.stringify([kept]));
		// The practice Clear all data clears the practice audit and nothing of the
		// real audit's, the feedback included.
		closeSettings(practice.kit.document);
		practice.kit.document.getElementById('clear-all-btn').click();
		await practice.kit.settle(60);
		const practiceConfirm = Array.from(practice.kit.document.querySelectorAll('.modal-overlay')).find(node => node.querySelector('[data-act="confirm"]'));
		check('Clear all data on the practising page asks about the practice audit, and says nothing of feedback',
			!!practiceConfirm && practiceConfirm.textContent.includes(WorkbenchCopy.clearAll.practice.message)
			&& !/feedback/i.test(practiceConfirm.textContent), practiceConfirm && practiceConfirm.textContent);
		practiceConfirm?.querySelector('[data-act="confirm"]')?.click();
		await practice.kit.settle(200);
		check('the practice Clear all data neither opens nor empties the feedback database',
			!practice.feedbackDb.log.some(entry => /a11yAiFeedback/.test(entry))
			&& JSON.stringify(practice.records()) === JSON.stringify([kept]), practice.feedbackDb.log.join(', '));
		await practice.kit.close();

		const real = await polishOn(false);
		check('the same suggestion outside the tutorial does carry the rating pair',
			!!real.slot().querySelector('.ai-suggestion .ai-rating'));
		real.kit.click(real.slot().querySelector('.ai-suggestion-primary'));
		await real.kit.settle(150);
		check('and accepting it there is recorded beside the record already kept',
			real.records().length === 2 && real.records().some(record => record.outcome === 'accepted'));
		await real.kit.close();
	}

	if (failures) console.error(`\n${failures} Workbench tutorial isolation check(s) failed.`);
	else console.log('\nAll Workbench tutorial isolation checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	console.error(error && error.stack || error);
	process.exit(2);
});
