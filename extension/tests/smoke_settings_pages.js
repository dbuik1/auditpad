'use strict';

// why-test: logic – Settings routes focus through exclusive cards and nested disclosures.
process.on('uncaughtException', err => { console.error('UNCAUGHT:', (err && err.stack) || err); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const PAGE_URL = 'https://example.test/';

function baseSession() {
	return {
		settings: {},
		pages: { [PAGE_URL]: { url: PAGE_URL, title: 'Example', elementTypes: ['images'] } },
		findings: [],
		samplePlan: [{ id: 'sp-1', url: PAGE_URL, name: 'Example' }],
		parked: [{ id: 'po-1', image: TINY_PNG, url: PAGE_URL, pageTitle: 'Example', stepIndex: 0, stepLabel: 'Setup', note: 'An invented observation', at: '2026-10-27T10:00:00Z' }],
		guided: { answers: {}, planIndex: 0 },
	};
}

async function bootPanel(options) {
	const opts = options || {};
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', (err && err.stack) || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	const doc = win.document;
	const scrolled = [];
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = function (options) { scrolled.push({ el: this, options }); };
	if (opts.navigator) {
		Object.defineProperty(win.navigator, 'userAgent', { value: opts.navigator.userAgent || '', configurable: true });
		Object.defineProperty(win.navigator, 'userAgentData', { value: opts.navigator.userAgentData, configurable: true });
	}
	const local = Object.assign({}, opts.local || {});
	const listeners = [];
	const createdTabs = [];
	const commands = opts.commands || [];
	const pick = keys => {
		const out = {};
		(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in local) out[k] = local[k]; });
		return Promise.resolve(out);
	};
	win.chrome = {
		storage: {
			local: {
				get: pick,
				set: obj => { Object.assign(local, obj); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete local[k]; }); return Promise.resolve(); },
			},
			session: { get: () => Promise.resolve({}), set: () => Promise.resolve(), remove: () => Promise.resolve() },
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: PAGE_URL, title: 'Example' } });
				if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: {
			getCurrent: cb => cb(null),
			create: props => { createdTabs.push(props); return Promise.resolve({ id: 9 }); },
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve(commands.map(command => Object.assign({}, command))) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('not needed here'));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await tick(); await tick(); await tick();
	const byId = id => doc.getElementById(id);
	const click = async el => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); await tick(); await tick(); };
	const key = (el, name) => {
		const event = new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
		el.dispatchEvent(event);
		return event.defaultPrevented;
	};
	// A session written by another surface, delivered as the browser does.
	// Panel settings written by another surface, delivered as the browser does.
	const foreignPanelSettings = async next => {
		local.panelSettings = next;
		for (const fn of listeners) await fn({ panelSettings: { newValue: next } }, 'local');
		await tick(); await tick();
	};
	const foreignSession = async next => {
		local.session = next;
		for (const fn of listeners) await fn({ session: { newValue: next } }, 'local');
		await tick(); await tick();
	};
	return { win, doc, local, byId, click, key, createdTabs, commands, foreignSession, foreignPanelSettings, scrolled, close: () => win.close() };
}

const PAGES = [
	['settings-walkthrough'],
	['settings-evidence'],
	['settings-organisation'],
	['settings-ai'],
	['settings-keyboard'],
	['settings-display'],
	['settings-setup'],
];
const groups = doc => Array.from(doc.querySelectorAll('#settings-body > details.settings-group'));
const summary = (doc, key) => doc.querySelector(`[data-settings-page="${key}"] > summary`);
const pageHeading = (doc, key) => summary(doc, key).querySelector('.section-title').textContent.trim();
const shownPages = doc => groups(doc).filter(group => group.open).map(group => group.dataset.settingsPage);
function hiddenWithin(el, stop) {
	for (let node = el; node && node !== stop; node = node.parentElement) {
		if (node.hidden || (node.tagName === 'DETAILS' && !node.open)) return true;
	}
	return false;
}

(async () => {
	{
		const panel = await bootPanel({ local: { session: baseSession(), panelSettings: { panelView: 'scanning', tutorialDone: 'done' } } });
		const { doc, byId, local } = panel;
		byId('settings-btn').focus();
		await panel.click(byId('settings-btn'));
		const search = byId('settings-search');
		check('the search field takes focus with every card closed', doc.activeElement === search && !shownPages(doc).length);
		check('solo users can reach the Workbench address and team setup without seeing pack controls',
			byId('settings-group-organisation').hidden && byId('settings-body-setup').contains(byId('set-workbench-origin'))
			&& byId('settings-body-setup').contains(byId('set-team'))
			&& byId('question-pack-import-btn').closest('[hidden]') === byId('settings-group-organisation'));
		await panel.click(summary(doc, 'settings-setup'));
		await panel.click(byId('set-team'));
		check('the team choice is saved and shows Team with the address', local.panelSettings.worksInTeam
			&& !byId('settings-group-organisation').hidden && byId('settings-body-organisation').contains(byId('set-workbench-origin')));
		let opened = 0;
		byId('question-pack-input').addEventListener('click', () => { opened += 1; });
		await panel.click(summary(doc, 'settings-organisation'));
		const importPack = byId('question-pack-import-btn');
		importPack.focus();
		await panel.click(importPack);
		check('Team opens the file picker once and keeps the pack controls in Team',
			opened === 1 && shownPages(doc).join() === 'settings-organisation' && doc.activeElement === importPack);
		const sections = groups(doc);
		check('all seven sections have a visible, named summary in order',
			sections.map(group => group.dataset.settingsPage).join('|') === PAGES.flat().join('|')
			&& sections.every(group => !group.hidden && !group.firstElementChild.hidden
				&& group.firstElementChild.matches('summary.settings-group-heading') && pageHeading(doc, group.dataset.settingsPage)));
		await panel.click(summary(doc, 'settings-walkthrough'));
		await panel.click(summary(doc, 'settings-walkthrough'));
		check('every section can be closed', shownPages(doc).length === 0);
		for (const [key] of PAGES) {
			await panel.click(summary(doc, key));
			check(`opening ${key} closes the other cards and keeps their summaries available`,
				shownPages(doc).join() === key && sections.every(section => !section.hidden && !section.firstElementChild.hidden));
			check(`${key} is remembered`, local.panelSettings.settingsPage === key);
		}
		await panel.click(summary(doc, 'settings-setup'));
		check('closing the last card leaves no open card', !shownPages(doc).length && local.panelSettings.settingsPage === 'settings-setup');
		await panel.click(summary(doc, 'settings-evidence'));
		await panel.click(byId('settings-close-btn'));
		check('Close returns to the opener', doc.activeElement === byId('settings-btn'));
		await panel.click(byId('settings-btn'));
		check('reopening resets the cards and focuses search', !shownPages(doc).length && doc.activeElement === search);
		const type = value => {
			search.value = value;
			search.dispatchEvent(new panel.win.Event('input', { bubbles: true }));
		};
		type('zzzzzz');
		check('an empty result is announced', byId('settings-matches').hidden && byId('settings-search-status').textContent === ScannerContent.text('settings.noMatches'));
		const size = byId('set-reading-size');
		type(size.labels[0].textContent);
		panel.key(search, 'Enter');
		check('a second search focuses the individual setting', doc.activeElement === size && shownPages(doc).join() === 'settings-display');
		const model = byId('ai-model-label');
		type(model.textContent);
		await panel.click(byId('settings-matches').firstElementChild);
		check('finding the text model focuses its control with Advanced off', !byId('ai-advanced').checked
			&& doc.activeElement === model.control && shownPages(doc).join() === 'settings-ai' && !hiddenWithin(model.control, byId('settings-body')));
		const feedback = doc.querySelector('[data-ai-feedback-act="delete"]');
		type(feedback.textContent);
		panel.key(search, 'Enter');
		check('finding a nested action focuses it without triggering it', byId('ai-feedback-details').open
			&& doc.activeElement === feedback && byId('ai-feedback-confirm').hidden);
		panel.close();
	}

	// Stored section keys cannot override the initial collapsed state.
	{
		const stale = { 'settings-findings': true, 'settings-screenshots': true, 'settings-ai': true, 'settings-keyboard': true, 'settings-display': true, 'settings-packs': true };
		const panel = await bootPanel({ local: { session: baseSession(), panelSettings: { panelView: 'scanning', tutorialDone: 'done', settingsPage: 'settings-organisation', collapsedSections: stale } } });
		const { doc, byId } = panel;
		await panel.click(byId('settings-btn'));
		check('a stored page does not open the Team card', !shownPages(doc).length && byId('settings-group-organisation').hidden);
		const body = byId('settings-body');
		check('a solo setup shows the Workbench address and keeps packs with Team',
			byId('settings-body-setup').contains(byId('settings-part-workbench'))
			&& byId('settings-body-organisation').contains(byId('settings-part-packs')));
		const evidenceLink = summary(doc, 'settings-evidence');
		await panel.click(evidenceLink);
		const evidence = byId('settings-group-evidence');
		const controls = Array.from(evidence.querySelectorAll('input, button, select, textarea'));
		check('stored collapsedSections keys hide nothing on a page',
			controls.length > 0 && controls.every(control => !hiddenWithin(control, body)) && !hiddenWithin(byId('set-fixes'), body));
		await panel.click(summary(doc, 'settings-ai'));
		check('a stored AI collapsedSections key leaves the AI page open', !hiddenWithin(byId('ai-state'), body));
		panel.close();
	}

	{
		const panel = await bootPanel({ local: { session: baseSession(), panelSettings: { panelView: 'scanning', tutorialDone: 'done' } } });
		await panel.click(panel.byId('settings-btn'));
		await panel.click(summary(panel.doc, 'settings-display'));
		await panel.click(panel.byId('settings-close-btn'));
		await panel.foreignPanelSettings(Object.assign({}, panel.local.panelSettings, { settingsPage: 'settings-packs' }));
		await panel.click(panel.byId('settings-btn'));
		check('an unknown stored page leaves all cards closed', !shownPages(panel.doc).length);
		panel.close();
	}

	// ---- 5. Routes that name a control switch to its page ----
	{
		const panel = await bootPanel({ local: { session: baseSession(), panelSettings: { panelView: 'guided', tutorialDone: 'done' } } });
		const { win, doc, byId, local } = panel;
		await panel.click(byId('find-btn'));
		const findInput = byId('find-input');
		const keepRepeatsName = byId('set-keep-repeats').closest('label').textContent.trim();
		findInput.value = keepRepeatsName;
		findInput.dispatchEvent(new win.Event('input', { bubbles: true }));
		await tick();
		const option = Array.from(doc.querySelectorAll('#find-results [role="option"]'))
			.find(item => item.textContent.includes(keepRepeatsName));
		check('Find names the card holding the sample setting', !!option && option.textContent.includes(ScannerContent.text('find.settingIn', { group: pageHeading(doc, 'settings-walkthrough') })));
		if (option) await panel.click(option);
		await tick();
		check('choosing it opens Walkthrough alone', !byId('settings-modal-overlay').hidden && shownPages(doc).join(',') === 'settings-walkthrough', shownPages(doc).join(','));
		check('focus is on the setting Find named', doc.activeElement === byId('set-keep-repeats'));
		check('the page Find opened is kept', local.panelSettings.settingsPage === 'settings-walkthrough');
		check('Find scrolls to the control it focused', panel.scrolled.some(entry =>
			entry.el === doc.activeElement && entry.options.behavior === 'smooth'));
		await panel.click(byId('settings-close-btn'));
		await panel.click(byId('guided-shortcuts-open-btn'));
		await tick();
		check('the walkthrough help opens Settings on the Keyboard page alone, with focus on the switch',
			shownPages(doc).join(',') === 'settings-keyboard' && doc.activeElement === byId('set-single-keys')
			&& panel.scrolled.some(entry => entry.el === doc.activeElement));
		panel.close();
	}

	// ---- 6. The tutorial gives back the page the auditor left ----
	{
		const panel = await bootPanel({ local: { session: baseSession(), panelSettings: { panelView: 'scanning', tutorialDone: 'done', settingsPage: 'settings-ai', worksInTeam: true } } });
		const { doc, byId, local } = panel;
		await panel.click(byId('tutorial-start-btn'));
		await tick();
		for (const step of panel.win.ScannerTutorial.CHAPTERS[0].steps) {
			const target = doc.querySelector(step.target);
			const group = target.closest('details.settings-group');
			check(`${step.id} opens and focuses its setting`, !byId('settings-modal-overlay').hidden
				&& shownPages(doc).join() === group.dataset.settingsPage && target.contains(doc.activeElement)
				&& panel.scrolled.some(entry => entry.el === doc.activeElement));
			if (step.teamOnly) {
				await panel.click(doc.querySelector('[data-tutorial-act="show-practice-pack"]'));
				check('the sample pack opens in the tutorial without installing a pack',
					doc.activeElement.hasAttribute('data-tutorial-pack') && !local.organisationPack && !local.questionPack);
			}
			await panel.click(byId('settings-tutorial-next'));
			await tick();
		}
		check('leaving the settings chapter closes the dialog the tutorial opened', byId('settings-modal-overlay').hidden);
		check('the temporary card closes', !shownPages(doc).length);
		check('the tutorial preserves the stored section', local.panelSettings.settingsPage === 'settings-ai', String(local.panelSettings.settingsPage));
		panel.close();
	}

	{
		const panel = await bootPanel({ local: { session: baseSession(), panelSettings: { panelView: 'scanning', tutorialDone: 'done' } } });
		const { doc, byId, local } = panel;
		await panel.click(byId('settings-btn'));
		await panel.click(summary(doc, 'settings-display'));
		await panel.click(byId('tutorial-start-btn'));
		panel.key(doc.activeElement, 'Escape');
		await tick();
		check('Escape closes the tutorial card without overwriting the previous selection',
			byId('settings-modal-overlay').hidden && !shownPages(doc).length
			&& local.panelSettings.settingsPage === 'settings-display');
		await panel.click(byId('settings-btn'));
		check('Settings reopens at search after dismissal', doc.activeElement === byId('settings-search') && !shownPages(doc).length);
		panel.close();
	}

	if (failures) {
		console.error(`\n${failures} check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll Settings page checks passed.');
	process.exit(0);
})();
