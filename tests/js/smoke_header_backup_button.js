// The header's backup control.
//
// Proves: an empty first-run audit shows no backup control; an audit saved
// only in this browser shows a real "Back up now" button beside a status
// that says why; selecting it downloads the audit JSON, announces where the
// file went and hands focus to the status, which the button gives way to;
// and a later change offers it again, with the status naming the last backup.
//
// Run: node tests/js/smoke_header_backup_button.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const text = node => (node && node.textContent || '').replace(/\s+/g, ' ').trim();

const AUDIT = {
	projectDetails: { 'project-title': 'Backup smoke', 'project-url': 'https://example.test', contacts: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
	checklist: {},
	findings: [],
	elementInventory: {},
	preferences: {},
};

function boot(audit) {
	const downloads = [];
	// A download clicks a link, a navigation jsdom does not implement.
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (/navigation/i.test(err && err.message || '')) return;
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const booted = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			if (audit) {
				win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
				win.localStorage.setItem('a11yLastModified', String(Date.now()));
			}
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.URL.createObjectURL = () => 'blob:backup-smoke';
			win.URL.revokeObjectURL = () => {};
			const click = win.HTMLAnchorElement.prototype.click;
			win.HTMLAnchorElement.prototype.click = function () {
				if (this.download) downloads.push(this.download);
				return click.call(this);
			};
		},
	});
	return Object.assign(booted, { downloads });
}

async function main() {
	console.log('An empty first-run audit');
	{
		const { document, close } = boot(null);
		await wait(100);
		const button = document.getElementById('backup-now-btn');
		check(button && button.hidden, 'offers no backup of an empty audit');
		check(document.getElementById('save-status').hidden, 'and no status asking for one');
		close();
	}

	console.log('\nAn audit saved only in this browser');
	const { window, document, close, downloads } = boot(AUDIT);
	await wait(100);
	const button = document.getElementById('backup-now-btn');
	check(button && button.tagName === 'BUTTON' && button.type === 'button' && !button.hidden, 'the header shows a real button');
	const copy = window.WorkbenchCopy.saveStatus;
	const saveStatus = document.getElementById('save-status');
	check(!saveStatus.hidden && text(saveStatus) === copy.savedInBrowserShort
		&& saveStatus.getAttribute('aria-label') === copy.unsaved && saveStatus.title === copy.unsaved,
		'the visible pill reports local saving, and its tooltip and accessible name explain the backup', saveStatus.getAttribute('aria-label'));
	check(!!saveStatus.querySelector('svg[aria-hidden="true"]'), 'the status word carries its icon');

	console.log('\nBacking up');
	button.focus();
	button.click();
	await wait(400);
	check(downloads.length === 1 && /\.json$/.test(downloads[0]), 'selecting it downloads the audit JSON', JSON.stringify(downloads));
	// A plain download is not known to have arrived, so the backup counts
	// only once the auditor confirms it.
	check(!button.hidden, 'the download alone does not count as a backup');
	const confirmArrived = document.querySelector('#session-message-region .session-message-action');
	check(!!confirmArrived && text(confirmArrived) === copy.confirmDownloadAction, 'the auditor is asked to confirm the file arrived');
	if (confirmArrived) confirmArrived.click();
	await wait(50);
	const announced = text(document.getElementById('app-announcer'));
	check(announced === copy.backedUp(downloads[0]),
		'the backup is announced with the file name and how to restore it', announced);
	const status = document.getElementById('save-status');
	check(button.hidden && !status.hidden, 'the button gives way to the status once the audit is backed up');
	check(document.activeElement === status, 'focus moves to the status rather than falling to the page',
		document.activeElement && (document.activeElement.id || document.activeElement.tagName));

	console.log('\nA change after the backup');
	const summary = document.getElementById('s-summary-text');
	summary.value = 'Backup smoke, revised';
	summary.dispatchEvent(new window.Event('input', { bubbles: true }));
	check(text(status) === copy.savingInBrowserShort && status.title === copy.savingInBrowser,
		'the pill reports that the typed change is still being saved');
	summary.dispatchEvent(new window.Event('change', { bubbles: true }));
	await wait(1500);
	// The words around the backup time, as the copy module writes them.
	const [sinceLead, sinceTail] = copy.backupLastAt('\u0000').split('\u0000');
	const since = status.getAttribute('aria-label') || '';
	check(!button.hidden && text(status) === copy.savedInBrowserShort && status.title === since
		&& since.startsWith(sinceLead) && since.endsWith(sinceTail) && since.length > sinceLead.length + sinceTail.length,
		'the button returns, and the status names the backup the change came after', since);

	close();
	if (failures) {
		console.error(`\n${failures} backup-button check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll backup-button checks passed.');
	process.exit(0);
}

main().catch(error => { console.error(error && error.stack || error); process.exit(2); });
