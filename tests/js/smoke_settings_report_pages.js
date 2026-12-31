/* Smoke test: the Version and dates and Statement pages of Settings, and
   Draft or Final in the Generate Word report window.

   why-test: data loss – the pages write into the setup this browser already keeps, and every report reads the result

   Covered:
     - a report date and statement wording reach the open audit and the next
       load, and leave the rest of the stored setup as it was;
     - Leave out turns the switch beneath it off, and coming back restores it;
     - putting Auditpad's own layout back stores no layout;
     - angle brackets are refused, and typing is kept when the window closes;
     - parts save in their order, and the next version follows them;
     - Final chosen in the window is what the report issues and records;
     - with an organisation's own profile the rows it sets are off.

   Run: node tests/js/smoke_settings_report_pages.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { VirtualConsole } = require('jsdom');
const { bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench.js');
const { installIndexedDb } = require('./helpers/indexeddb-memory.js');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}
async function waitFor(test, what) {
	const deadline = Date.now() + 30000;
	for (;;) {
		const found = test();
		if (found) return found;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise(resolve => setTimeout(resolve, 10));
	}
}

async function openPage(storage, prepare = () => {}) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (!/navigation|not implemented/i.test(String(error && error.message))) console.error('JSDOM ERROR:', error && error.stack || error);
	});
	const page = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			installIndexedDb(win);
			win.URL.createObjectURL = () => 'blob:report';
			win.URL.revokeObjectURL = () => {};
			win.localStorage.setItem('a11yAuditMode', 'linear');
			Object.entries(storage).forEach(([key, value]) => win.localStorage.setItem(key, value));
			prepare(win);
		},
	});
	await whenWorkbenchBooted(page.window);
	const { window, document } = page;
	const find = selector => document.querySelector(selector);
	return {
		window, document, find,
		stored: key => JSON.parse(window.localStorage.getItem(key) || 'null'),
		change(selector, value) {
			const control = find(selector);
			if (control.type === 'checkbox') control.checked = value;
			else {
				control.value = value;
				control.dispatchEvent(new window.Event('input', { bubbles: true }));
			}
			control.dispatchEvent(new window.Event('change', { bubbles: true }));
		},
	};
}

const AUDIT = JSON.stringify({
	projectDetails: { 'project-title': 'Northgate', 'audit-date': '2026-11-20' },
	samplePages: [], findings: [], followUpItems: [], checklist: {},
	statement: { siteName: 'Northgate', complianceStatus: 'partially', burdenClaimed: 'yes', outOfScopeClaimed: 'no' },
});
const PROFILE = JSON.stringify({
	schema: 'fettle-profile', schemaVersion: 1, layer: 'organisation', id: 'northgate',
	values: { statementOrganisationName: 'Northgate Council', statementTemplate: { criterionForm: 'short' } },
});

(async () => {
	const page = await openPage({ a11yAuditData: AUDIT, a11yLocalSetupProfile: PROFILE });
	const { window, document, find, change, stored } = page;
	const values = () => stored('a11yLocalSetupProfile').values;
	const kept = (test, what) => waitFor(() => test(values()), what);

	openSettingsPage(document, 'report-presentation');
	change('[data-presentation="browserVersions"]', 'main');
	await kept(held => held.reportPresentation?.browserVersions === 'main', 'the browser version choice');
	change('[data-presentation="requirePassDetail"]', false);
	await kept(held => held.reportPresentation?.requirePassDetail === false, 'the pass detail choice');
	check('the report settings are independent', find('[data-presentation="screenReaderVersions"]').value === 'full'
		&& find('[data-presentation="requireFailDetail"]').checked);

	openSettingsPage(document, 'version');
	change('[data-date="testing"]', 'day');
	await kept(held => held.reportDates?.testing.show === 'day', 'the testing date');
	check('a full testing date is asked for in the open audit at once', !!find('#audit-date-day') && find('#audit-date-day').value === '20');
	check('the rest of the stored setup is as it was', values().statementOrganisationName === 'Northgate Council' && values().statementTemplate.criterionForm === 'short');
	check('how the person works is not written', window.localStorage.getItem('a11yUserDefaults') === null);
	change('[data-date="testing"]', 'none');
	await kept(held => held.reportDates.testing.show === 'none', 'the date left out');
	check('a date left out is not required, and its switch is off', values().reportDates.testing.required === false
		&& find('[data-date-required="testing"]').disabled && !find('[data-date-required="testing"]').checked);
	change('[data-date="testing"]', 'range');
	await kept(held => held.reportDates.testing.show === 'range', 'the date put back');
	check('a date put back is required again', values().reportDates.testing.required === true && !find('[data-date-required="testing"]').disabled);

	const tick = (part, on) => change(`[data-part="${part}"] input`, on);
	const example = () => find('.settings-version-example strong')?.textContent || '';
	tick('status', true);
	change('[data-part="date"] select', 'long');
	find('[data-part="status"] [data-move="-1"]').click();
	const today = window.WorkbenchUtils.longDate(window.WorkbenchReportVersion.first('date', new Date()));
	check('the example follows the parts and their order', example() === `Draft 1, ${today}`, example());
	check('the format is stored in that order beside its nearest style',
		stored('a11yReportVersionFormat').parts.map(part => part.type).join() === 'status,date' && window.localStorage.getItem('a11yReportVersionStyle') === 'draft');

	openSettingsPage(document, 'statement');
	const burden = '#settings-statement-disproportionateBurden-some';
	change(burden, 'Too much <b>work</b>');
	check('angle brackets are refused beside the box', find(burden).getAttribute('aria-invalid') === 'true' && !values().statementDisproportionateBurden);
	change(burden, 'Our budget does not reach.');
	await kept(held => held.statementDisproportionateBurden, 'the claim wording');
	check('the open audit offers the wording', !!find('.statement-insert-btn[data-statement-target="disproportionateBurden"]'));
	change('[data-none="outOfScope"]', 'omit');
	await kept(held => held.statementTemplate.whenNone, 'the layout');
	check('the open statement leaves the heading out', !find('.statement-live-preview').textContent.includes('outside the scope of the accessibility regulations'));
	change('[data-none="outOfScope"]', 'say');
	await kept(held => !held.statementTemplate.whenNone, 'the layout put back');
	check('Auditpad\u2019s own layout stores nothing and leaves the other choices', JSON.stringify(values().statementTemplate) === '{"criterionForm":"short"}');

	const line = find('[data-kind="pictures"]');
	line.value = 'Pictures may have no description.';
	line.dispatchEvent(new window.Event('input', { bubbles: true }));
	closeSettings(document);
	await kept(held => held.statementTemplate.contentPeopleAdd?.wording.pictures === 'Pictures may have no description.', 'the line being typed');
	check('wording being typed is kept when the window closes', true);

	find('.generate-report-action').click();
	await waitFor(() => find('.generate-version'), 'the Generate window');
	const choice = value => find(`.generate-version input[value="${value}"]`);
	const note = value => choice(value).closest('label').querySelector('.option-card-note').textContent;
	check('Draft is chosen first, and each choice shows its version', choice('draft').checked && note('draft') === `Draft 1, ${today}` && note('final') === `Final, ${today}`);
	choice('final').checked = true;
	choice('final').dispatchEvent(new window.Event('change', { bubbles: true }));
	find('[data-act="generate"]').click();
	await waitFor(() => find('.generate-report-outcome') || find('.generate-report-failure'), 'the report');
	check('the report issues the Final', find('#report-version-value').textContent === `Final, ${today}`, find('.generate-report-failure')?.textContent);
	check('and the window stays on Final', choice('final').checked);

	const local = Object.fromEntries(Object.entries({ ...window.localStorage }));
	const later = await openPage({ ...local, a11yAuditData: AUDIT });
	openSettingsPage(later.document, 'report-presentation');
	check('a reload keeps the report settings', later.find('[data-presentation="browserVersions"]').value === 'main'
		&& !later.find('[data-presentation="requirePassDetail"]').checked);
	openSettingsPage(later.document, 'statement');
	check('the next load shows what was kept', later.find(burden).value === 'Our budget does not reach.' && later.find('[data-kind="pictures"]').value === 'Pictures may have no description.');
	openSettingsPage(later.document, 'version');
	check('and the parts in their order', Array.from(later.document.querySelectorAll('.settings-part')).map(row => row.dataset.part).join() === 'status,date,number');

	const packed = await openPage({ a11yAuditData: AUDIT }, win => {
		const profile = JSON.parse(PROFILE);
		profile.values.reportPresentation = { brailleVersions: 'none', showFindingCriterion: false };
		win.FettleProfileLayerDocuments = [profile];
	});
	openSettingsPage(packed.document, 'report-presentation');
	const braille = packed.find('#settings-report-brailleVersions');
	const controls = braille.closest('.settings-card-rows').querySelectorAll('select, input, button');
	check('the pack supplies locked text with one help button and no editable settings',
		braille.textContent === packed.window.WorkbenchCopy.reportPresentation.levels.none
		&& controls.length === 1 && controls[0].matches('button.format-note-btn')
		&& !!packed.document.getElementById(controls[0].getAttribute('aria-controls'))?.textContent
		&& !!packed.document.getElementById(braille.getAttribute('aria-describedby'))?.textContent);
	openSettingsPage(packed.document, 'statement');
	const off = () => Array.from(packed.document.querySelectorAll('.settings-page-body :is(select, textarea, input):not(.settings-part *)')).every(control => control.disabled);
	check('with an organisation\u2019s profile the statement rows are off', off() && !!packed.find('.settings-card-lock'));
	openSettingsPage(packed.document, 'version');
	check('and so are the dates, while the version stays the person\u2019s own', off() && !packed.find('[data-part="date"] input').disabled);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll report settings checks passed');
	process.exit(failures ? 1 : 0);
})();
