// Every reload the Workbench starts itself leaves the unsaved-changes guard
// silent. The guard asks "Leave site?" when the audit has changed since its
// last backup; a reload the Workbench chose after writing storage must not
// ask, because cancelling it would leave the screen showing an audit that
// differs from the one in storage.
//
// Each path starts from an audit changed since its last backup, so the guard
// is shown to fire first, then drives the path through its real controls up
// to the reload and checks the guard again.
//
// Run: node tests/js/smoke_deliberate_reload.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
// The reload itself rejects inside the async handlers under jsdom.
process.on('unhandledRejection', () => {});

const fs = require('fs');
const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');
const { watchAppModals } = require('./helpers/app-modals.js');
const { openFile } = require('./helpers/open-file.js');
const { openSettingsPage } = require('./helpers/settings-pages.js');
const { stripJsComments, functionBody } = require('./helpers/source-text.js');
const ScannerExport = require(path.join(ROOT, 'extension', 'shared', 'export.js'));

const FIXTURE = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json'), 'utf8');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	while (!condition() && Date.now() < deadline) await wait(25);
	return condition();
}

const CHANGED_AUDIT = {
	projectDetails: { 'project-title': 'Reload smoke', 'project-url': 'https://example.test', automatedTools: ['axe'], contacts: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
	checklist: {},
	findings: [],
	elementInventory: {},
	preferences: {},
};

function boot({ audit = CHANGED_AUDIT } = {}) {
	const virtualConsole = new VirtualConsole();
	const state = { reloaded: false };
	virtualConsole.on('jsdomError', err => {
		if (/navigation|reload/i.test(err && err.message || '')) { state.reloaded = true; return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const booted = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			if (audit) win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
			win.localStorage.setItem('a11yLastModified', String(Date.now()));
			win.localStorage.setItem('a11yLastExport', '0');
			win.localStorage.setItem('a11yTutorialInvite', 'done');
		},
	});
	const modals = watchAppModals(booted.window, { confirmAnswer: true });
	return Object.assign(booted, { state, modals });
}

function guardFires(window) {
	let fired = false;
	const event = new window.Event('beforeunload', { cancelable: true });
	event.preventDefault = () => { fired = true; };
	window.dispatchEvent(event);
	return fired;
}

async function path_(label, run, { audit, expectConfirm } = {}) {
	console.log(`\n${label}`);
	const booted = boot({ audit });
	const { window } = booted;
	await wait(50);
	if (audit !== null) check(guardFires(window), 'the changed audit makes the guard ask before the path runs');
	await run(booted);
	const reloaded = await until(() => booted.state.reloaded);
	check(reloaded, 'the path reloads the page');
	if (expectConfirm !== undefined) {
		check(expectConfirm ? booted.modals.state.dialogs.length > 0 : booted.modals.state.dialogs.length === 0,
			expectConfirm ? 'the auditor confirmed the replacement first' : 'nothing is asked before the reload', JSON.stringify(booted.modals.state.dialogs));
	}
	check(!guardFires(window), 'the guard stays silent for the reload the Workbench started');
	booted.modals.stop();
	booted.close();
}

function scannerExport() {
	return ScannerExport.buildScannerExport({
		scannerVersion: '0.2.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		pages: { 'https://example.test/library': { url: 'https://example.test/library', title: 'Library', scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: ['images'], violationCount: 1 } },
		findings: [{
			id: 'sf-1', ruleId: 'image-alt', status: 'violation', advisory: false, severity: 'critical',
			description: 'An image has no text alternative.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			pageUrl: 'https://example.test/library', pageTitle: 'Library',
			elements: [{ target: 'img', html: '<img>' }], elementCount: 1,
			screenshot: null, resolution: null,
		}],
	});
}

async function main() {
	await path_('Open an audit file over an audit in progress', ({ window }) => openFile(window, FIXTURE, { name: 'audit.json' }),
		{ expectConfirm: true });

	await path_('Open an audit file into the empty first-run audit', ({ window }) => openFile(window, FIXTURE, { name: 'audit.json' }),
		{ audit: null, expectConfirm: false });

	await path_('Start a retest', ({ window }) => openFile(window, FIXTURE, { from: 'retest', name: 'last-year.json' }),
		{ expectConfirm: true });

	await path_('Import a Scanner file', ({ window }) => openFile(window, JSON.stringify(scannerExport()), { from: 'scanner', name: 'scanner.json' }));

	await path_('Accept a Scanner push over the live bridge', async ({ window }) => {
		window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'a11y-scanner-export', payload: scannerExport() }, source: window, origin: 'http://localhost' }));
	}, { expectConfirm: true });

	await path_('Start the tutorial from Settings › Help', async ({ document }) => {
		openSettingsPage(document, 'help');
		await wait(50);
		const start = document.querySelector('.settings-page [data-tutorial-act="start"]');
		check(!!start, 'Settings › Help offers the tutorial');
		start.click();
	});

	// Clear all data and the question pack editor's apply are driven in
	// smoke_clear.js and smoke_pack_editor.js. Taking the audit over from
	// another tab needs a second tab holding the lock, which jsdom cannot
	// provide, so the source is read for it: the one reload call in
	// script.js is the shared helper that sets the flag the guard reads, and
	// the takeover and the tutorial hook go through that helper.
	console.log('\nThe shared reload helper');
	const script = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8'));
	const reloadCalls = script.match(/location\.reload\s*\(/g) || [];
	const helper = functionBody(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8'), 'reloadDeliberately');
	check(reloadCalls.length === 1 && /reloadingDeliberately\s*=\s*true[\s\S]*location\.reload\s*\(/.test(helper),
		'script.js reloads in one place, the helper that marks the reload deliberate first', `${reloadCalls.length} reload call(s)`);
	check(/reloadDeliberately\s*\(\s*\)/.test(functionBody(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8'), 'takeOverAuditTab')),
		'taking the audit over from another tab reloads through the helper');
	check(/reload:\s*\(\)\s*=>\s*reloadDeliberately\(true\)/.test(functionBody(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8'), 'setupTutorial')),
		'the tutorial reloads through the helper, marked as practice');

	if (failures) {
		console.error(`\n${failures} deliberate-reload check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll deliberate-reload checks passed.');
	process.exit(0);
}

main().catch(error => { console.error(error && error.stack || error); process.exit(2); });
