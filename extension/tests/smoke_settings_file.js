'use strict';

// why-test: data-loss – an import replaces the panel preferences, so a bad file must change nothing and an export must never carry the AI key.
/* Focused smoke for backup and restore in Settings › My setup.
   Run with: node extension/tests/smoke_settings_file.js

   What is pinned:
   - the file's header and its local-date name, and that it carries only
     allow-listed panel preferences: never the AI key, the Workbench
     address, an unknown field or view state;
   - a round trip – export, change, import – restores the exported values;
   - a file of the wrong kind, of a newer or impossible version, without
     a settings object or that is not JSON is refused, nothing is written,
     and the reader never throws;
   - each per-entry check skips a bad value and names it;
   - key bindings merge over the current ones action by action, and a key
     given to two actions goes to the first;
   - a key binding that fails the chord builder's check is skipped and
     named, and the rest of the file still applies;
   - unknown names are ignored;
   - in the real panel: both buttons sit in My setup and in Find,
     the import is one write, the status line names what was applied and
     skipped and ends with the AI key line, an import that applies nothing
     says so, and focus stays on the restore button.

   Standalone, no test framework – asserts and exits explicitly. */

process.on('uncaughtException', err => { console.error('UNCAUGHT:', (err && err.stack) || err); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SettingsFile = require(path.join(ROOT, 'shared', 'settings-file.js'));
const ScannerKeyboard = require(path.join(ROOT, 'shared', 'keyboard-bindings.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const { orderedIn } = require(path.join(ROOT, '..', 'tests', 'js', 'helpers', 'ordering.js'));
const T = (key, params) => ScannerContent.text(key, params);
const actionLabel = (surface, id) => ScannerKeyboard.actionOf(surface, id).label;

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
const fileText = settings => JSON.stringify({ kind: 'fettle-scanner-settings', version: 1, exported: '2026-10-31T09:00:00.000Z', settings });

// ---- 1. The module: what a file carries ----
{
	const held = {
		answerAdvance: false,
		cardStyle: 'full',
		guidanceDial: 'barebones',
		workbenchOrigin: 'https://audit.example/',
		keyBindings: { panel: { observation: 'Shift+P' } },
		panelView: 'guided',
		tutorialDone: 'done',
		dismissedNotices: { welcome: true },
		apiKey: 'sk-test-not-a-real-key',
		aiKey: 'sk-test-not-a-real-key',
	};
	const file = SettingsFile.buildSettingsFile(held, new Date('2026-10-31T09:30:00Z'));
	check('the file has the settings header', file.kind === 'fettle-scanner-settings' && file.version === 1 && file.exported === '2026-10-31T09:30:00.000Z',
		JSON.stringify([file.kind, file.version, file.exported]));
	check('the file is named for its date', SettingsFile.fileName(new Date(2026, 9, 31, 9, 30)) === 'auditpad-scanner-settings-2026-10-31.json');
	// 09:00 on 31 October in Auckland is 20:00 on 30 October in UTC.
	const zone = process.env.TZ;
	process.env.TZ = 'Pacific/Auckland';
	const localName = SettingsFile.fileName(new Date(2026, 9, 31, 9, 0));
	if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
	check('the file is named for the local date, not the UTC one', localName === 'auditpad-scanner-settings-2026-10-31.json', localName);
	check('the file carries the preferences it holds',
		file.settings.answerAdvance === false && file.settings.cardStyle === 'full' && file.settings.guidanceDial === 'barebones'
		&& file.settings.keyBindings.panel.observation === 'Shift+P',
		JSON.stringify(file.settings));
	check('the Workbench address is never in the file', !('workbenchOrigin' in file.settings) && !JSON.stringify(file).includes('audit.example'), JSON.stringify(file.settings));
	const text = JSON.stringify(file);
	check('the AI key is never in the file, even when held beside the preferences', !text.includes('sk-test') && !('apiKey' in file.settings) && !('aiKey' in file.settings), text);
	check('view state and read-once notices stay out of the file',
		!('panelView' in file.settings) && !('tutorialDone' in file.settings) && !('dismissedNotices' in file.settings), Object.keys(file.settings).join(','));
}

// ---- 2. The module: the round trip ----
{
	const original = { answerAdvance: false, cardStyle: 'full', sampleTargets: { homepage: false }, keyBindings: { panel: { yes: 'Q', no: 'W' }, card: { 'capture-evidence': '' } } };
	const exported = JSON.stringify(SettingsFile.buildSettingsFile(original));
	const changed = { answerAdvance: true, cardStyle: 'minimal', sampleTargets: { homepage: true }, keyBindings: null };
	const result = SettingsFile.readSettingsFile(exported, changed, { sampleTargetIds: ['homepage'] });
	check('importing the export restores every exported value',
		result.ok && result.settings.answerAdvance === false && result.settings.cardStyle === 'full' && result.settings.sampleTargets.homepage === false
		&& JSON.stringify(result.settings.keyBindings.panel) === '{"yes":"Q","no":"W"}' && result.settings.keyBindings.card['capture-evidence'] === '',
		JSON.stringify(result.settings));
	check('nothing in the round trip is skipped', result.ok && result.skipped.length === 0, JSON.stringify(result.skipped));
	const swapped = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { yes: '2', no: '1' } } }), {});
	check('two keys swapped in one file are both taken', swapped.ok && swapped.applied === 2 && swapped.skipped.length === 0, JSON.stringify(swapped));
}

// ---- 3. The module: refusals ----
{
	const current = { answerAdvance: true };
	const kind = SettingsFile.readSettingsFile(JSON.stringify({ kind: 'accessibility-audit-scanner-export', version: 1, settings: { answerAdvance: false } }), current);
	check('a file of another kind is refused', !kind.ok && kind.problem === 'kind' && !('settings' in kind), JSON.stringify(kind));
	const newer = SettingsFile.readSettingsFile(JSON.stringify({ kind: 'fettle-scanner-settings', version: 2, settings: { answerAdvance: false } }), current);
	check('a file of a newer version is refused', !newer.ok && newer.problem === 'newer' && !('settings' in newer), JSON.stringify(newer));
	const broken = SettingsFile.readSettingsFile('{"kind": "fettle-scanner-settings", ', current);
	check('a file that is not JSON is refused', !broken.ok && broken.problem === 'unreadable', JSON.stringify(broken));
}

// ---- 4. The module: invalid entries skipped and named, unknown names ignored ----
{
	const result = SettingsFile.readSettingsFile(fileText({
		answerAdvance: false,
		cardStyle: 'enormous',
		keyBindings: { panel: { observation: 'Ctrl+K', yes: 'Q', nonsense: 'Z' }, card: { 'walker-next': 'Ctrl+S' }, elsewhere: { yes: 'R' } },
		mystery: 1,
		aiKey: 'sk-test-not-a-real-key',
		panelView: 'guided',
	}), { panelView: 'scanning' });
	check('the valid entries apply: one preference and one key', result.ok && result.applied === 2 && result.settings.answerAdvance === false
		&& JSON.stringify(result.settings.keyBindings) === '{"panel":{"yes":"Q"},"panelWide":{},"card":{}}', JSON.stringify(result));
	const names = (result.skipped || []).map(entry => entry.id ? `${entry.surface}:${entry.id} ${entry.brief}` : entry.key);
	check('a value outside its choices is skipped and named', names.includes('cardStyle'), names.join(' | '));
	check('a key that clashes with Find is skipped and named', names.some(name => name.startsWith('panel:observation ') && name.includes(actionLabel('panelWide', 'find'))), names.join(' | '));
	check('a key the browser keeps is skipped and named', names.some(name => name.startsWith('card:walker-next ') && name.includes('Ctrl+S')), names.join(' | '));
	check('exactly those three are skipped', names.length === 3, names.join(' | '));
	check('unknown names, unknown keys and view state are ignored',
		!('mystery' in result.settings) && !('aiKey' in result.settings) && result.settings.panelView === 'scanning', JSON.stringify(result.settings));
	const fallback = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { yes: 'Ctrl+S', observation: '1' } } }), {});
	check('a key that clashes only with a refused key\'s default is skipped too',
		fallback.ok && fallback.applied === 0 && fallback.skipped.map(entry => entry.id).sort().join(',') === 'observation,yes', JSON.stringify(fallback));
}

// ---- 5. The module: each per-entry check ----
{
	const BOOLEANS = [
		'openInWindow', 'closePanelOnChecks', 'showSummary', 'showAdvisory', 'showElements', 'showFixes',
		'showEnhancedContrast', 'fullDescriptions', 'manualCapture', 'keepRepeatedErrorPages', 'answerAdvance',
		'autoArmHelpers', 'experimentalPageCard', 'autoNavigate', 'cardFocusElements', 'sweepOffers',
		'cardShortcutHints', 'singleKeyShortcuts', 'stateScanOffers', 'worksInTeam',
	];
	const skippedKeys = result => (result.skipped || []).map(entry => entry.key);
	const skipsOnly = (settings, key, options, current) => {
		const result = SettingsFile.readSettingsFile(fileText(settings), current || {}, options);
		return result.ok && result.applied === 0 && skippedKeys(result).join(',') === key && !(key in result.settings);
	};
	BOOLEANS.forEach(key => {
		check(`${key} set to text is skipped and named`, skipsOnly({ [key]: 'true' }, key));
	});
	check('guidanceDial outside its choices is skipped and named', skipsOnly({ guidanceDial: 'loud' }, 'guidanceDial'));
	check('settingsPage that is not a page key is skipped and named', skipsOnly({ settingsPage: 'keyboard' }, 'settingsPage'));
	check('settingsPage that is not text is skipped and named', skipsOnly({ settingsPage: ['settings-keyboard'] }, 'settingsPage'));
	check('settingsPage the panel does not have is skipped and named',
		skipsOnly({ settingsPage: 'settings-nowhere' }, 'settingsPage', { settingsPages: ['settings-keyboard'] }));
	const page = SettingsFile.readSettingsFile(fileText({ settingsPage: 'settings-keyboard' }), {}, { settingsPages: ['settings-keyboard'] });
	check('settingsPage the panel has is taken', page.ok && page.applied === 1 && page.settings.settingsPage === 'settings-keyboard', JSON.stringify(page));
	const sample = SettingsFile.readSettingsFile(fileText({ settingsPage: 'settings-sample' }), {}, { settingsPages: ['settings-walkthrough'] });
	check('a saved Sample page maps to its new card', sample.ok && sample.settings.settingsPage === 'settings-walkthrough');
	const ids = { sampleTargetIds: ['homepage'] };
	check('sampleTargets that is text is skipped and named', skipsOnly({ sampleTargets: 'homepage' }, 'sampleTargets', ids));
	check('sampleTargets that is a list is skipped and named', skipsOnly({ sampleTargets: ['homepage'] }, 'sampleTargets', ids));
	check('sampleTargets with a target that is not on or off is skipped and named', skipsOnly({ sampleTargets: { homepage: 'yes' } }, 'sampleTargets', ids));
	const targets = SettingsFile.readSettingsFile(fileText({ sampleTargets: { homepage: false, mystery: 'x' } }), {}, ids);
	check('sampleTargets keeps the targets the panel lists and drops the rest', targets.ok && targets.applied === 1 && targets.skipped.length === 0
		&& JSON.stringify(targets.settings.sampleTargets) === '{"homepage":false}', JSON.stringify(targets));
	const notText = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { yes: { key: 'Q' } } } }), {});
	check('a key binding that is not text is skipped and named', notText.ok && notText.applied === 0
		&& notText.skipped.length === 1 && notText.skipped[0].id === 'yes' && typeof notText.skipped[0].brief === 'string' && notText.skipped[0].brief.length > 0, JSON.stringify(notText));

	const origin = SettingsFile.readSettingsFile(fileText({ workbenchOrigin: 'https://elsewhere.example/', answerAdvance: false }),
		{ workbenchOrigin: 'https://audit.example/', answerAdvance: true });
	check('a file carrying the Workbench address leaves the current address unchanged', origin.ok && origin.applied === 1
		&& origin.settings.workbenchOrigin === 'https://audit.example/' && origin.settings.answerAdvance === false && origin.skipped.length === 0, JSON.stringify(origin));

	const header = { kind: 'fettle-scanner-settings' };
	for (const [label, file] of [
		['a file without settings', Object.assign({ version: 1 }, header)],
		['a file whose settings are null', Object.assign({ version: 1, settings: null }, header)],
		['a file whose settings are a list', Object.assign({ version: 1, settings: [] }, header)],
		['a file whose settings are text', Object.assign({ version: 1, settings: 'answerAdvance' }, header)],
	]) {
		const result = SettingsFile.readSettingsFile(JSON.stringify(file), { answerAdvance: true });
		check(`${label} is refused as unreadable`, !result.ok && result.problem === 'unreadable' && !('settings' in result), JSON.stringify(result));
	}
	for (const [label, version] of [['version 0', 0], ['version 1.5', 1.5], ['version "1"', '1'], ['no version', undefined]]) {
		const result = SettingsFile.readSettingsFile(JSON.stringify(Object.assign({ version, settings: { answerAdvance: false } }, header)), {});
		check(`a file with ${label} is refused`, !result.ok && result.problem === 'kind', JSON.stringify(result));
	}
	const hostile = [
		[undefined, {}, undefined],
		[null, {}, undefined],
		[{ toString() { throw new Error('no text'); } }, {}, undefined],
		[fileText({ answerAdvance: false, keyBindings: { panel: { yes: 'Q' } } }), 'not settings', 7],
		[fileText({ keyBindings: { panel: { yes: 'Q' } } }), { keyBindings: 'broken' }, { commands: 'none' }],
		[fileText({ answerAdvance: false }), Object.defineProperty({}, 'answerAdvance', { enumerable: true, get() { throw new Error('unreadable store'); } }), undefined],
	];
	let threw = null;
	const outcomes = hostile.map(([text, current, options]) => {
		try { return SettingsFile.readSettingsFile(text, current, options); } catch (err) { threw = err; return null; }
	});
	check('the reader never throws, whatever it is given', !threw && outcomes.every(result => result && typeof result.ok === 'boolean'), threw && threw.message);
	check('text it cannot turn into a file is refused', outcomes.slice(0, 3).every(result => result && !result.ok), JSON.stringify(outcomes.slice(0, 3)));
}

// ---- 6. The module: key bindings merge, and a key given twice ----
{
	const current = { keyBindings: { panel: { no: 'W', observation: 'Shift+P' }, card: { 'capture-evidence': 'X' } } };
	const merged = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { yes: 'Q' } } }), current);
	check('a file naming one panel key keeps the other panel keys and the card keys', merged.ok && merged.applied === 1
		&& JSON.stringify(merged.settings.keyBindings.panel) === JSON.stringify({ no: 'W', observation: 'Shift+P', yes: 'Q' })
		&& JSON.stringify(merged.settings.keyBindings.card) === JSON.stringify({ 'capture-evidence': 'X' }), JSON.stringify(merged.settings.keyBindings));
	check('the current settings are not changed by the read', JSON.stringify(current.keyBindings.panel) === JSON.stringify({ no: 'W', observation: 'Shift+P' }));
	const clashCurrent = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { yes: 'W' } } }), current);
	check('a file key that clashes with a current key is skipped and the current keys stay', clashCurrent.ok && clashCurrent.applied === 0
		&& clashCurrent.skipped.length === 1 && clashCurrent.skipped[0].id === 'yes'
		&& JSON.stringify(clashCurrent.settings.keyBindings) === JSON.stringify(current.keyBindings), JSON.stringify(clashCurrent));

	const twice = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { no: 'Q', yes: 'Q' } } }), {});
	check('a key given to two actions goes to the first in order and the second is skipped and named', twice.ok && twice.applied === 1
		&& twice.settings.keyBindings.panel.yes === 'Q' && !('no' in twice.settings.keyBindings.panel)
		&& twice.skipped.length === 1 && twice.skipped[0].surface === 'panel' && twice.skipped[0].id === 'no' && twice.skipped[0].brief.includes(actionLabel('panel', 'yes')),
	JSON.stringify(twice));
	const acrossPanel = SettingsFile.readSettingsFile(fileText({ keyBindings: { panelWide: { find: 'Shift+Q' }, panel: { yes: 'Shift+Q' } } }), {});
	check('the panel and Find hear the same keys, so a shared key goes to the panel action first', acrossPanel.ok && acrossPanel.applied === 1
		&& acrossPanel.settings.keyBindings.panel.yes === 'Shift+Q' && acrossPanel.skipped.length === 1 && acrossPanel.skipped[0].id === 'find', JSON.stringify(acrossPanel));
	const panelAndCard = SettingsFile.readSettingsFile(fileText({ keyBindings: { panel: { yes: 'Q' }, card: { yes: 'Q' } } }), {});
	check('the same key in the panel and on the card is two keys, both taken', panelAndCard.ok && panelAndCard.applied === 2 && panelAndCard.skipped.length === 0, JSON.stringify(panelAndCard));
}

// ---- 6b. The module: the highlight and card settings ----
{
	const style = { colour: 'custom', custom: '#0a7d5f', thickness: 6, line: 'dashed' };
	const card = {
		position: 'belowEnd', detail: 'compact', scheme: 'dark', accent: true,
		chips: { criterion: false, bestPractice: true, rule: false, date: true, element: true, page: false, tool: true },
	};
	const exported = JSON.stringify(SettingsFile.buildSettingsFile({ annotationStyle: style, annotationCard: card }));
	const round = SettingsFile.readSettingsFile(exported, {});
	check('the highlight and card settings survive a round trip', round.ok && round.applied === 2 && round.skipped.length === 0
		&& round.settings.annotationStyle.colour === 'custom' && round.settings.annotationStyle.custom.toLowerCase() === '#0a7d5f'
		&& round.settings.annotationStyle.thickness === 6 && round.settings.annotationStyle.line === 'dashed'
		&& ['position', 'detail', 'scheme', 'accent'].every(key => round.settings.annotationCard[key] === card[key])
		&& Object.keys(card.chips).every(key => round.settings.annotationCard.chips[key] === card.chips[key]), JSON.stringify(round));
	for (const [label, value] of [['text', 'magenta'], ['a list', ['magenta']], ['null', null], ['a number', 3]]) {
		const result = SettingsFile.readSettingsFile(fileText({ annotationStyle: value, annotationCard: value, answerAdvance: false }), {});
		check(`highlight and card settings that are ${label} are skipped and named`, result.ok && result.applied === 1
			&& result.skipped.map(entry => entry.key).sort().join(',') === 'annotationCard,annotationStyle'
			&& !('annotationStyle' in result.settings) && !('annotationCard' in result.settings), JSON.stringify(result));
	}
	const bad = SettingsFile.readSettingsFile(fileText({
		annotationStyle: { colour: 'gold', custom: 'teal', thickness: 5, line: 'dashed' },
		annotationCard: { position: 'left', detail: 'compact', scheme: 7, accent: 'yes', chips: { tool: true, rule: 'no' } },
	}), {});
	check('a bad field takes its default and the good fields still apply', bad.ok && bad.applied === 2 && bad.skipped.length === 0
		&& bad.settings.annotationStyle.colour === 'magenta' && bad.settings.annotationStyle.custom === ''
		&& bad.settings.annotationStyle.thickness === 3 && bad.settings.annotationStyle.line === 'dashed'
		&& bad.settings.annotationCard.position === 'auto' && bad.settings.annotationCard.detail === 'compact'
		&& bad.settings.annotationCard.scheme === 'light' && bad.settings.annotationCard.accent === false
		&& bad.settings.annotationCard.chips.tool === true && bad.settings.annotationCard.chips.rule === true, JSON.stringify(bad));
	const proto = SettingsFile.readSettingsFile('{"kind":"fettle-scanner-settings","version":1,"settings":{"annotationStyle":{"__proto__":{"colour":"blue"},"line":"dashed"},"annotationCard":{"chips":{"__proto__":{"page":true}}}}}', {});
	check('a __proto__ key inside the highlight and card settings is ignored', proto.ok && proto.applied === 2
		&& proto.settings.annotationStyle.colour === 'magenta' && proto.settings.annotationStyle.line === 'dashed'
		&& proto.settings.annotationCard.chips.page === false && ({}).colour === undefined && ({}).page === undefined, JSON.stringify(proto));
	check('a class instance is not taken as highlight settings', SettingsFile.readSettingsFile(fileText({}), {}).ok
		&& !SettingsFile.buildSettingsFile({ annotationStyle: new Date() }).settings.annotationStyle, 'a Date was carried');
}

// ---- 6c. The module: the reading settings ----
{
	const reading = { font: 'browser', textSize: 175, spacing: 'widest', motion: 'reduce', contrast: 'more', lightColours: 'sage', darkColours: 'black' };
	const round = SettingsFile.readSettingsFile(JSON.stringify(SettingsFile.buildSettingsFile({ readingSettings: reading })), {});
	check('the reading settings survive a round trip', round.ok && round.applied === 1 && round.skipped.length === 0
		&& Object.keys(reading).every(key => round.settings.readingSettings[key] === reading[key]), JSON.stringify(round));
	for (const [label, value] of [['text', '{"font":"browser"}'], ['a list', ['browser']], ['null', null], ['a number', 150], ['a class instance', new Date()]]) {
		const result = SettingsFile.readSettingsFile(fileText({ readingSettings: value, answerAdvance: false }), {});
		const refused = label === 'a class instance' || (result.ok && result.applied === 1
			&& result.skipped.map(entry => entry.key).join(',') === 'readingSettings' && !('readingSettings' in result.settings));
		check(`reading settings that are ${label} are skipped and named`, refused, JSON.stringify(result));
	}
	check('a class instance is not exported as reading settings', !('readingSettings' in SettingsFile.buildSettingsFile({ readingSettings: new Date() }).settings), 'a Date was carried');
	const large = SettingsFile.readSettingsFile(JSON.stringify(SettingsFile.buildSettingsFile({ readingSettings: { ...reading, textSize: 300 }, worksInTeam: true })), {});
	check('a backup keeps the largest text size and team preference', large.settings.readingSettings.textSize === 300 && large.settings.worksInTeam === true);
	const bad = SettingsFile.readSettingsFile(fileText({ readingSettings: { font: 'Comic Sans', textSize: 301, spacing: 'wider', motion: true, contrast: 'more', colour: 'red' } }), {});
	check('a bad reading field takes its default, the good fields still apply and an unknown field is dropped', bad.ok && bad.applied === 1
		&& JSON.stringify(bad.settings.readingSettings) === JSON.stringify({ font: 'default', textSize: 100, spacing: 'wider', motion: 'system', contrast: 'more', lightColours: 'white', darkColours: 'graphite' }), JSON.stringify(bad));
	const proto = SettingsFile.readSettingsFile('{"kind":"fettle-scanner-settings","version":1,"settings":{"readingSettings":{"__proto__":{"font":"device"},"spacing":"widest"}}}', {});
	check('a __proto__ key inside the reading settings is ignored', proto.ok && proto.applied === 1
		&& proto.settings.readingSettings.font === 'default' && proto.settings.readingSettings.spacing === 'widest' && ({}).font === undefined, JSON.stringify(proto));
}

// ---- 7. The real panel ----
const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

async function bootPanel(local) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => { if (!/navigation/i.test(String(err && err.message))) console.error('JSDOM ERROR:', (err && err.stack) || err); });
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	const doc = win.document;
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = function () {};
	const writes = [];
	const blobs = [];
	const downloads = [];
	win.URL.createObjectURL = blob => { blobs.push(blob); return 'blob:smoke'; };
	win.URL.revokeObjectURL = () => {};
	win.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
	const pick = keys => {
		const out = {};
		(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in local) out[k] = JSON.parse(JSON.stringify(local[k])); });
		return Promise.resolve(out);
	};
	const session = { aiKey: 'sk-test-session-key' };
	win.chrome = {
		storage: {
			local: {
				get: pick,
				set: obj => { writes.push(Object.keys(obj)); Object.assign(local, JSON.parse(JSON.stringify(obj))); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete local[k]; }); return Promise.resolve(); },
			},
			session: { get: key => Promise.resolve(key in session ? { [key]: session[key] } : {}), set: obj => { Object.assign(session, obj); return Promise.resolve(); }, remove: () => Promise.resolve() },
			onChanged: { addListener() {} },
			managed: { get: () => Promise.resolve({}) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 9 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('not needed here'));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await tick(); await tick(); await tick();
	const byId = id => doc.getElementById(id);
	const click = async el => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); await tick(); await tick(); };
	const blobText = blob => new Promise(resolve => {
		const reader = new win.FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.readAsText(blob);
	});
	const importText = async text => {
		const input = byId('settings-import-input');
		Object.defineProperty(input, 'files', { value: [new win.File([text], 'settings.json', { type: 'application/json' })], configurable: true });
		input.dispatchEvent(new win.Event('change', { bubbles: true }));
		for (let i = 0; i < 6; i += 1) await tick();
	};
	return { win, doc, byId, click, local, writes, blobs, downloads, blobText, importText, close: () => win.close() };
}

const panelWrites = writes => writes.filter(keys => keys.includes('panelSettings')).length;

(async () => {
	const held = {
		panelView: 'scanning',
		tutorialDone: 'done',
		settingsPage: 'settings-keyboard',
		answerAdvance: false,
		cardStyle: 'full',
		workbenchOrigin: 'https://audit.example/',
		keyBindings: { panel: { observation: 'Shift+P' } },
	};
	const panel = await bootPanel({ panelSettings: JSON.parse(JSON.stringify(held)), aiConfig: { baseUrl: 'https://ai.example/v1', model: 'm', apiKey: 'sk-test-remembered-key' } });
	const { doc, byId, local, writes } = panel;
	await panel.click(byId('settings-btn'));
	const setupPage = doc.querySelector('[data-settings-page="settings-setup"]');
	await panel.click(setupPage.querySelector('summary'));
	const exportBtn = byId('settings-export-btn');
	const importBtn = byId('settings-import-btn');
	check('the settings file controls sit in the open My setup card',
		!!exportBtn && !!importBtn && setupPage.contains(exportBtn) && setupPage.contains(importBtn) && setupPage.open
		&& exportBtn.textContent.trim().length > 0 && importBtn.textContent.trim().length > 0);
	check('both are secondary', exportBtn.classList.contains('btn-secondary') && importBtn.classList.contains('btn-secondary'));
	check('the import button is described by the line that says where the file comes from',
		!!byId('settings-import-hint')?.textContent.trim() && importBtn.getAttribute('aria-describedby') === 'settings-import-hint');

	// Export.
	await panel.click(exportBtn);
	check('Save my setup downloads one dated settings file', panel.downloads.length === 1 && /^auditpad-scanner-settings-\d{4}-\d{2}-\d{2}\.json$/.test(panel.downloads[0]), panel.downloads.join(','));
	const exported = panel.blobs.length ? await panel.blobText(panel.blobs[0]) : '';
	const parsed = JSON.parse(exported || '{}');
	check('the export holds the panel preferences', parsed.kind === 'fettle-scanner-settings' && parsed.settings && parsed.settings.answerAdvance === false
		&& parsed.settings.cardStyle === 'full' && parsed.settings.keyBindings.panel.observation === 'Shift+P', exported.slice(0, 200));
	check('the export never holds the AI key, held for the session or remembered', !exported.includes('sk-test'), exported.slice(0, 200));
	check('the export status names the file and what to do with it',
		byId('settings-file-status').textContent === T('settingsFile.exported', { file: panel.downloads[0] }), byId('settings-file-status').textContent);

	// Change, then import the export back.
	local.panelSettings = Object.assign({}, local.panelSettings);
	const answerBox = byId('set-answer-advance');
	answerBox.checked = true;
	answerBox.dispatchEvent(new panel.win.Event('change', { bubbles: true }));
	await tick(); await tick();
	check('the change is stored before the import', local.panelSettings.answerAdvance === true);
	const before = panelWrites(writes);
	importBtn.focus();
	await panel.importText(exported);
	check('the import is one write', panelWrites(writes) - before === 1, `${panelWrites(writes) - before} writes`);
	check('the round trip restores the exported values', local.panelSettings.answerAdvance === false && local.panelSettings.cardStyle === 'full'
		&& local.panelSettings.keyBindings.panel.observation === 'Shift+P', JSON.stringify(local.panelSettings));
	check('Settings shows the imported value', answerBox.checked === false);
	check('the AI settings and the remembered key are untouched', local.aiConfig.apiKey === 'sk-test-remembered-key' && local.aiConfig.baseUrl === 'https://ai.example/v1');
	check('the round trip leaves the Workbench address as it was', local.panelSettings.workbenchOrigin === 'https://audit.example/', local.panelSettings.workbenchOrigin);
	check('focus stays on the restore button', doc.activeElement === importBtn, doc.activeElement && doc.activeElement.id);

	// Refusals write nothing.
	for (const [label, text, expected] of [
		['a file of another kind', JSON.stringify({ kind: 'something-else', version: 1, settings: { answerAdvance: true } }), T('error.settingsFileKind')],
		['a newer version', JSON.stringify({ kind: 'fettle-scanner-settings', version: 2, settings: { answerAdvance: true } }), T('error.settingsFileNewer')],
		['a file that is not JSON', '{ not json', T('error.settingsFileUnreadable')],
		['a file without settings', JSON.stringify({ kind: 'fettle-scanner-settings', version: 1 }), T('error.settingsFileUnreadable')],
	]) {
		const writesBefore = panelWrites(writes);
		const settingsBefore = JSON.stringify(local.panelSettings);
		await panel.importText(text);
		check(`${label} is refused and nothing is written`, panelWrites(writes) === writesBefore && JSON.stringify(local.panelSettings) === settingsBefore);
		check(`${label} is named in the status line`, byId('settings-file-status').textContent === expected, byId('settings-file-status').textContent);
	}

	// One binding skipped and named; the rest applies; unknown names ignored.
	const writesBefore = panelWrites(writes);
	await panel.importText(fileText({ answerAdvance: true, showSummary: false, keyBindings: { panel: { observation: 'Ctrl+K', yes: 'Q' } }, mystery: true, apiKey: 'sk-test-x', workbenchOrigin: 'https://elsewhere.example/' }));
	check('the valid entries apply in one write', panelWrites(writes) - writesBefore === 1 && local.panelSettings.answerAdvance === true && local.panelSettings.showSummary === false
		&& local.panelSettings.keyBindings.panel.yes === 'Q' && local.panelSettings.keyBindings.panel.observation === 'Shift+P', JSON.stringify(local.panelSettings));
	check('unknown names are not stored', !('mystery' in local.panelSettings) && !('apiKey' in local.panelSettings));
	check('a file carrying the Workbench address leaves the panel\'s address unchanged', local.panelSettings.workbenchOrigin === 'https://audit.example/', local.panelSettings.workbenchOrigin);
	check('the status line names what applied and what was skipped, then the AI key',
		byId('settings-file-status').textContent.startsWith(T('settingsFile.imported', { count: 3 }))
		&& byId('settings-file-status').textContent.endsWith(T('settingsFile.aiKeyUnchanged'))
		&& orderedIn(byId('settings-file-status').textContent, T('settingsFile.imported', { count: 3 }), actionLabel('panel', 'observation'),
			actionLabel('panelWide', 'find'), T('settingsFile.skippedKeysNext'), T('settingsFile.aiKeyUnchanged')),
		byId('settings-file-status').textContent);
	check('the key list shows the imported key', /Q/.test((doc.querySelector('#keyboard-binding-list-panel') || {}).textContent || ''));

	// Nothing applied: nothing is written and the status says nothing changed.
	const writesBeforeNone = panelWrites(writes);
	await panel.importText(fileText({ keyBindings: { panel: { observation: 'Ctrl+K' } }, mystery: true }));
	check('a file with nothing to apply writes nothing', panelWrites(writes) === writesBeforeNone);
	check('a file with nothing to apply says nothing changed and names what it skipped',
		orderedIn(byId('settings-file-status').textContent, T('settingsFile.importedNone'), actionLabel('panel', 'observation'), actionLabel('panelWide', 'find'))
		&& byId('settings-file-status').textContent.startsWith(T('settingsFile.importedNone'))
		&& !byId('settings-file-status').textContent.includes(T('settingsFile.skippedKeysNext'))
		&& !byId('settings-file-status').textContent.includes(T('settingsFile.aiKeyUnchanged')),
		byId('settings-file-status').textContent);

	// Find lists both from any page.
	await panel.click(byId('settings-close-btn'));
	await panel.click(byId('find-btn'));
	const findInput = byId('find-input');
	for (const name of [exportBtn.textContent.trim(), importBtn.textContent.trim()]) {
		findInput.value = name;
		findInput.dispatchEvent(new panel.win.Event('input', { bubbles: true }));
		await tick();
		const option = Array.from(doc.querySelectorAll('#find-results [role="option"]')).find(item => item.textContent.includes(name));
		check(`Find lists ${name}`, !!option);
		if (name === importBtn.textContent.trim() && option) {
			await panel.click(option);
			check('choosing it in Find opens My setup at the restore action', doc.activeElement === importBtn && setupPage.open, doc.activeElement && doc.activeElement.id);
		}
	}
	panel.close();

	if (failures) {
		console.error(`\n${failures} settings-file check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll settings-file checks passed.');
	process.exit(0);
})().catch(err => { console.error((err && err.stack) || err); process.exit(1); });
