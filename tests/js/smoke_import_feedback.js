// What an audit JSON import asks and says.
//
// Proves: importing into the empty first-run audit replaces it without
// asking, while an audit in progress is confirmed first; after the reload the
// success banner holds focus and the page is scrolled to it; and answers kept
// for questions outside the current question set are summarised in one calm
// line, with what to do about them behind a disclosure.
//
// Run: node tests/js/smoke_import_feedback.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
// The reload rejects inside the async import handler under jsdom.
process.on('unhandledRejection', () => {});

const fs = require('fs');
const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');
const { watchAppModals } = require('./helpers/app-modals.js');
const { openFile, chooseFile } = require('./helpers/open-file.js');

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
const text = node => (node && node.textContent || '').replace(/\s+/g, ' ').trim();

function boot({ local = {}, session = {} } = {}) {
	const state = { reloaded: false, scrolledTo: null };
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (/navigation|reload/i.test(err && err.message || '')) { state.reloaded = true; return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const booted = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			Object.entries(local).forEach(([key, value]) => win.localStorage.setItem(key, value));
			Object.entries(session).forEach(([key, value]) => win.sessionStorage.setItem(key, value));
			Object.defineProperty(win.document.documentElement, 'scrollTop', {
				configurable: true,
				get: () => (state.scrolledTo ? state.scrolledTo[1] : 400),
				set: value => { state.scrolledTo = [0, value]; },
			});
		},
	});
	const modals = watchAppModals(booted.window, { confirmAnswer: true });
	return Object.assign(booted, { state, modals });
}

function storageOf(storage) {
	const out = {};
	for (let i = 0; i < storage.length; i++) out[storage.key(i)] = storage.getItem(storage.key(i));
	return out;
}

const importFixture = ({ window }) => openFile(window, FIXTURE, { name: 'sample.json' });

async function main() {
	console.log('Importing into the empty first-run audit');
	const first = boot();
	await wait(50);
	importFixture(first);
	check(await until(() => first.state.reloaded), 'the import reloads with the imported audit');
	check(first.modals.state.dialogs.length === 0, 'nothing is asked, since there is nothing to replace', JSON.stringify(first.modals.state.dialogs));
	const carried = { local: storageOf(first.window.localStorage), session: storageOf(first.window.sessionStorage) };
	first.modals.stop();
	first.close();

	console.log('\nAfter the reload');
	const second = boot(carried);
	await wait(150);
	const banner = second.document.querySelector('#session-message-region .session-message');
	const importCopy = second.window.WorkbenchCopy.auditImport;
	check(banner && text(banner.querySelector('.session-message-text') || banner).startsWith(importCopy.success), 'the success banner shows', text(banner));
	check(second.document.activeElement === banner, 'the banner holds focus',
		second.document.activeElement && second.document.activeElement.outerHTML.slice(0, 80));
	check(second.state.scrolledTo && second.state.scrolledTo[1] === 0, 'the page is scrolled to the banner at the top', JSON.stringify(second.state.scrolledTo));
	const detail = banner && banner.querySelector('details.session-message-detail');
	const summary = detail && detail.querySelector('summary');
	const kept = Number((text(summary).match(/\d+/) || [])[0]);
	check(detail && !detail.open && kept > 1 && text(summary) === importCopy.unknownAnswers(kept).summary,
		'answers for questions outside the question set are summarised in one closed line', text(summary));
	const body = detail && text(detail.querySelector('p'));
	check(body === importCopy.unknownAnswers(kept).text,
		'the disclosure says the answers are kept and what to do about them', body);
	check(!/do not match|unknown|error/i.test(text(banner)), 'the banner raises no alarm', text(banner));
	second.modals.stop();
	second.close();

	console.log('\nImporting over an audit in progress');
	const third = boot({ local: { a11yAuditData: JSON.stringify({ projectDetails: { 'project-title': 'In progress' }, samplePages: [], checklist: {}, findings: [] }) } });
	await wait(50);
	const before = JSON.stringify(storageOf(third.window.localStorage));
	const scan = await chooseFile(third.window, JSON.stringify({ format: 'accessibility-audit-scanner-export', version: 2, findings: [] }));
	check(!!scan.dialog.querySelector('[data-act="scanner"]') && !scan.dialog.querySelector('[data-act="audit"]'),
		'a Scanner export opened as a file is offered as findings to add, never as an audit', scan.heading);
	check(!third.state.reloaded && JSON.stringify(storageOf(third.window.localStorage)) === before,
		'the misplaced Scanner export leaves the open audit and storage unchanged');
	importFixture(third);
	check(await until(() => third.state.reloaded), 'the import still reloads once confirmed');
	check(third.modals.state.dialogs.length === 1, 'the replacement is confirmed first', JSON.stringify(third.modals.state.dialogs));
	third.modals.stop();
	third.close();

	if (failures) {
		console.error(`\n${failures} import-feedback check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll import-feedback checks passed.');
	process.exit(0);
}

main().catch(error => { console.error(error && error.stack || error); process.exit(2); });
