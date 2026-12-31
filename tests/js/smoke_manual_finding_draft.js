// why-test: data loss
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench.js');

async function open(storage = {}) {
	const backups = [];
	const app = bootWorkbench({
		beforeScripts(window) {
			for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
			window.showSaveFilePicker = async () => ({
				createWritable: async () => ({
					write: async data => backups.push(data),
					close: async () => {},
				}),
			});
		},
	});
	await whenWorkbenchBooted(app.window);
	return { ...app, backups };
}

(async () => {
	const auditKey = 'a11yAuditData';
	const slotKey = 'a11yAuditSlot';
	const text = 'Filter panel keeps keyboard focus';
	const start = app => app.document.getElementById('add-evidence-btn').click();
	const field = (app, id) => app.document.getElementById(id);
	const snapshot = app => Object.fromEntries(Object.entries(app.window.localStorage));
	const change = (app, input) => input.dispatchEvent(new app.window.Event('change', { bubbles: true }));
	const enter = (app, value) => {
		const input = field(app, 'finding-description');
		input.value = value;
		input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
	};
	let app = await open({
		a11yTutorialInvite: 'done',
		[auditKey]: JSON.stringify({
			projectDetails: { 'project-title': 'Made-up shop audit' },
			samplePages: [{ id: 'filter', name: 'Filter results', url: 'https://example.test/filters' }],
			checklist: {},
			findings: [],
		}),
	});
	start(app);
	enter(app, text);
	const filter = field(app, 'finding-wcag-filter');
	filter.value = '2.1.2';
	filter.dispatchEvent(new app.window.Event('input', { bubbles: true }));
	app.document.querySelector('#finding-wcag-list input').click();
	app.document.querySelector('#finding-page-options input').click();
	const severity = field(app, 'finding-severity');
	severity.selectedIndex = 1;
	const severityId = severity.value;
	assert.ok(severityId);
	change(app, severity);
	const before = snapshot(app);
	assert.ok(before[slotKey]);
	assert.ok(!before[auditKey].includes(text), 'the audit record used for export excludes the draft');
	field(app, 'backup-now-btn').click();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.ok(app.backups[0] && !app.backups[0].includes(text), 'the exported audit excludes the draft');
	app.close();

	app = await open({ ...before, [slotKey]: before[slotKey] + '-copy' });
	start(app);
	assert.equal(field(app, 'finding-description').value, '', 'a separate local copy with the same audit id has no draft');
	app.close();

	app = await open(before);
	const resume = app.document.querySelector('#session-message-region .session-message-action');
	assert.ok(resume, 'reopening the draft’s audit offers to resume');
	resume.click();
	assert.equal(field(app, 'finding-description').value, text);
	assert.match(field(app, 'finding-wcag').value, /^2\.1\.2\b/);
	assert.equal(field(app, 'finding-page').value, 'filter');
	assert.equal(field(app, 'finding-severity').value, severityId);
	field(app, 'finding-form').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
	await new Promise(resolve => setTimeout(resolve, 0));
	const afterSave = snapshot(app);
	assert.equal(JSON.parse(afterSave[auditKey]).findings[0].description, text);
	app.close();

	app = await open(afterSave);
	start(app);
	assert.equal(field(app, 'finding-description').value, '', 'saving clears the draft');
	enter(app, 'Draft to discard');
	field(app, 'cancel-finding-btn').click();
	app.document.querySelector('.app-confirm-overlay [data-act="confirm"]').click();
	await new Promise(resolve => setTimeout(resolve, 0));
	const afterDiscard = snapshot(app);
	app.close();

	app = await open(afterDiscard);
	start(app);
	assert.equal(field(app, 'finding-description').value, '', 'discarding clears the draft');
	app.close();

	app = await open({ a11yTutorialInvite: 'done' });
	start(app);
	enter(app, text);
	const fresh = snapshot(app);
	app.close();
	app = await open(fresh);
	start(app);
	assert.equal(field(app, 'finding-description').value, text, 'a draft can be the first thing entered in a new audit');
	app.close();
	console.log('Finding draft restored after closing, isolated to its local audit, and cleared after saving or discarding.');
	process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
