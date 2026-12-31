// why-test: data loss and wrong claims – a report must print each date as
// precisely as the audit records it, never with a day nobody gave.
//
// Proves: every output prints the same precision, from the Word report to the
// Python writer; a month stored before full dates existed still reads as a
// month; an organisation's choice hides, requires or shortens a date; the form
// refuses a day the month does not have and a finish before the start; and the
// calendar and Today fill in only what was asked for, on the local date.
//
// Run: node tests/js/smoke_report_date_precision.js   (requires jsdom, python3)
'use strict';

// West of Greenwich, so a date read as UTC would print the day before.
process.env.TZ = 'America/Los_Angeles';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { readFullSample } = require('./helpers/sample-audit.js');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const methodExports = require(path.join(ROOT, 'app', 'workbench-exports-method.js'));
const acr = require(path.join(ROOT, 'app', 'report-acr.js'));
const statement = require(path.join(ROOT, 'app', 'statement-html.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const GENERATED = '2026-08-20';
const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const skeleton = writer.readSkeleton(tagged, { libraries });
const fieldNames = writer.templateFieldNames(tagged, { libraries });

function auditWith(details, reportDates) {
	const audit = readFullSample({ methodRecord: false });
	['audit-start-date', 'audit-date', 'publication-date'].forEach(key => { delete audit.projectDetails[key]; });
	Object.assign(audit.projectDetails, details);
	audit.contentProfile = { ...audit.contentProfile, reportDates };
	if (!reportDates) delete audit.contentProfile.reportDates;
	return audit;
}

// ---- the same precision in every output ----

const FULL = { 'audit-date': '2026-06-09', 'publication-date': '2026-07-01' };
const RANGE = { 'audit-start-date': '2026-05-28', 'audit-date': '2026-06-12' };
const MONTHS = { 'audit-date': '2026-06', 'publication-date': '2026-07' };
const none = { testing: { show: 'none', required: false }, issued: { show: 'none', required: false } };
const cases = [
	{ name: 'months stored before full dates', details: MONTHS, tested: 'June 2026', issued: 'July 2026', csv: '2026-06', acr: 'July 2026' },
	{ name: 'full dates', details: FULL, tested: '9 June 2026', issued: '1 July 2026', csv: '2026-06-09', acr: '1 July 2026' },
	{ name: 'a start and a finish', details: RANGE, tested: '28 May to 12 June 2026', issued: 'August 2026', csv: '2026-05-28 to 2026-06-12', acr: '20 August 2026' },
	{ name: 'full dates shortened to months', details: FULL, set: { testing: { show: 'month', required: true }, issued: { show: 'month', required: false } }, tested: 'June 2026', issued: 'July 2026', csv: '2026-06', acr: 'July 2026' },
	{ name: 'months where full dates are asked for', details: MONTHS, set: { testing: { show: 'day', required: true }, issued: { show: 'day', required: true } }, tested: 'June 2026', issued: 'July 2026', csv: '2026-06', acr: 'July 2026' },
	{ name: 'dates left out', details: FULL, set: none, tested: '', issued: '', csv: '', acr: '20 August 2026' },
	{ name: 'no dates given', details: {}, tested: '', issued: 'August 2026', csv: '', acr: '20 August 2026' },
];

// Every paragraph, wherever a block keeps its runs.
const paragraphs = node => (!node || typeof node !== 'object' ? []
	: Array.isArray(node) && node.length && node.every(run => run && typeof run.text === 'string') ? [node.map(run => run.text).join('')]
		: Object.values(node).flatMap(paragraphs));
cases.forEach(entry => {
	const audit = auditWith(entry.details, entry.set);
	const composed = reportDocument.compose(audit, { skeleton, fieldNames, generationDate: GENERATED, templateName: 'tagged' });
	check(`Word cover: ${entry.name}`, [].concat(composed.model.fields.report_month).map(run => run.text ?? run).join('') === entry.tested, JSON.stringify(composed.model.fields.report_month));
	// The label and its value sit either side of a tab in document control.
	const lines = paragraphs(composed.model.body).map(text => text.replace('\t', ' '));
	const line = label => lines.find(text => text.startsWith(label('').trim())) || '';
	const { FILLED_TEXT } = reportDocument;
	if (entry.details['audit-date']) {
		check(`Document control, testing: ${entry.name}`, line(FILLED_TEXT.tested) === (entry.tested ? FILLED_TEXT.tested(entry.tested) : ''), line(FILLED_TEXT.tested));
	}
	check(`Document control, issue: ${entry.name}`, line(FILLED_TEXT.issued) === (entry.issued ? FILLED_TEXT.issued(entry.issued) : ''), line(FILLED_TEXT.issued));

	const page = reportDocument.reportModel(audit, { generationDate: GENERATED });
	const control = page.sections.find(section => section.heading === reportDocument.REPORT_TEXT.headings.documentControl);
	const pageLines = control.blocks.map(block => (block.parts || [{ text: block.text }]).map(part => part.text).join('').replace('\t', ' '));
	const pageLine = label => pageLines.find(text => text.startsWith(label('').trim())) || '';
	check(`HTML report, testing: ${entry.name}`, pageLine(FILLED_TEXT.tested) === line(FILLED_TEXT.tested), JSON.stringify(pageLines));
	check(`HTML report, issue: ${entry.name}`, pageLine(FILLED_TEXT.issued) === line(FILLED_TEXT.issued), JSON.stringify(pageLines));

	const row = methodExports.methodRecordRows(audit, { now: new Date(2026, 7, 20) }).find(cells => JSON.stringify(cells).includes(methodExports.TEXT.fields.evaluationDate));
	check(`Method record CSV: ${entry.name}`, entry.csv ? JSON.stringify(row || '').includes(`"${entry.csv}"`) : !row, JSON.stringify(row));

	const built = acr.buildAcr(audit, { generationDate: GENERATED });
	const printed = built.details.find(detail => detail.key === 'reportDate').paragraphs[0][0].text;
	check(`Conformance report: ${entry.name}`, printed === entry.acr, printed);
});

check('a statement prints a month as a month and a full date whole',
	statement.displayDate('2026-06', '-') === 'June 2026' && statement.displayDate('2026-06-09', '-') === '9 June 2026' && statement.displayDate('2026-06-31', '-') === '-');

const python = spawnSync('python3', ['-c', `
import json, sys
sys.path.insert(0, 'report-kit')
import generate_report, generate_statement
out = []
for audit in json.load(sys.stdin):
    dates = generate_report.resolve_report_dates(audit, generation_override='${GENERATED}')
    out.append([dates['testingText'], dates['issuedText'], dates['issuedDateText']])
print(json.dumps({'dates': out, 'statement': [generate_statement.display_date(d, '-') for d in ('2026-06', '2026-06-09', '2026-06-31')]}))
`], { cwd: ROOT, encoding: 'utf8', input: JSON.stringify(cases.map(entry => auditWith(entry.details, entry.set))) });
const fromPython = python.status === 0 ? JSON.parse(python.stdout) : { dates: [], statement: [] };
cases.forEach((entry, index) => {
	const got = fromPython.dates[index] || [];
	check(`Python writer: ${entry.name}`, got[0] === entry.tested && got[1] === entry.issued && got[2] === (entry.set === none ? '' : entry.acr), JSON.stringify(got) + python.stderr);
});
check('the Python statement writer prints the same', JSON.stringify(fromPython.statement) === '["June 2026","9 June 2026","-"]', JSON.stringify(fromPython.statement));

// ---- the organisation's setting ----

const refused = value => { try { bank.effectiveContentProfile({ id: 'x', version: 1, values: { reportDates: value } }); return false; } catch (error) { return true; } };
check('a setting is refused where it names an unknown date or precision, or requires a hidden date',
	refused({ other: { show: 'day' } }) && refused({ issued: { show: 'range' } }) && refused({ testing: { show: 'none', required: true } }) && !refused({ testing: { show: 'range' } }));

// ---- the form ----

function boot(details, reportDates) {
	return bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', JSON.stringify({ projectDetails: details, samplePages: [], findings: [], checklist: {} }));
			if (reportDates) win.FettleContentProfileOverrides = { id: 'dates-example', version: 1, values: { reportDates } };
		},
	});
}
function form({ window }) {
	const box = (key, part) => window.document.getElementById(`${key}-${part}`);
	return {
		box,
		copy: window.WorkbenchCopy.reportDates,
		error: key => window.document.getElementById(`${key}-error`).textContent,
		shown: key => ['day', 'month', 'year'].map(part => box(key, part)?.value).join('/'),
		stored: key => JSON.parse(window.localStorage.getItem('a11yAuditData')).projectDetails[key],
		type(key, values) {
			Object.entries(values).forEach(([part, value]) => {
				box(key, part).value = value;
				box(key, part).dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			box(key, 'year').dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));
		},
		press(key) { window.document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); },
	};
}

const plain = boot({ 'audit-date': '2026-06', 'publication-date': '2026-07-01' });
const old = form(plain);
check('a stored month opens as a month and a stored full date opens whole',
	old.shown('audit-date') === '/06/2026' && old.shown('publication-date') === '01/07/2026', `${old.shown('audit-date')} ${old.shown('publication-date')}`);
plain.close();

const ranged = boot({ 'audit-date': '2026-06' }, { testing: { show: 'range' }, issued: { show: 'none' } });
const dates = form(ranged);
const { document } = ranged.window;
check('a hidden date is not asked for', !dates.box('publication-date', 'month'));
check('a month recorded before days were asked for is kept until a day is typed',
	(dates.type('audit-date', {}), dates.stored('audit-date')) === '2026-06' && dates.shown('audit-date') === '/06/2026', dates.stored('audit-date'));
dates.type('audit-start-date', { day: '31', month: '6', year: '2026' });
check('31 June is refused in the field and not stored',
	dates.error('audit-start-date') === dates.copy.errors.dayInMonth(30, 'June 2026') && !dates.stored('audit-start-date'), dates.error('audit-start-date'));
dates.type('audit-start-date', { day: '9' });
check('a one-digit day is accepted and stored with two', dates.stored('audit-start-date') === '2026-06-09' && !dates.error('audit-start-date'));
dates.type('audit-date', { day: '8' });
check('a finish before the start is refused and not stored',
	dates.error('audit-date') === dates.copy.errors.finishBeforeStart('9 June 2026') && dates.stored('audit-date') === '', dates.error('audit-date'));
dates.type('audit-start-date', { day: '1' });
check('moving the start clears the error on the finish', !dates.error('audit-date') && dates.stored('audit-date') === '2026-06-08', dates.error('audit-date'));

// ---- the calendar ----

const opener = document.querySelector('[data-date-calendar="audit-date"]');
const focused = () => document.activeElement.dataset.date;
opener.click();
check('the calendar opens on the date typed', focused() === '2026-06-08', focused());
const walked = ['Home', 'End', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'PageDown', 'PageUp'].map(key => { dates.press(key); return focused(); });
check('arrows move by day and week, Home and End to the ends of the week, Page Up and Page Down by month',
	walked.join() === '2026-06-08,2026-06-14,2026-06-21,2026-06-22,2026-06-15,2026-06-14,2026-07-14,2026-06-14', walked.join());
dates.press('Escape');
check('Escape closes without choosing and returns focus to the button',
	!document.querySelector('.date-calendar') && document.activeElement === opener && dates.stored('audit-date') === '2026-06-08');
opener.click();
dates.press('ArrowDown');
dates.press('Enter');
check('Enter fills in the chosen day and returns focus to the button',
	dates.shown('audit-date') === '15/06/2026' && dates.stored('audit-date') === '2026-06-15' && document.activeElement === opener, dates.shown('audit-date'));
ranged.close();

// ---- Today ----

// Late on 30 June in Los Angeles is already 1 July in UTC.
const NOW = new Date(2026, 5, 30, 20, 0, 0).getTime();
const todays = bootWorkbench({
	beforeScripts(win) {
		win.Date = class extends win.Date {
			constructor(...args) { super(...(args.length ? args : [NOW])); }
			static now() { return NOW; }
		};
		win.FettleContentProfileOverrides = { id: 'dates-example', version: 1, values: { reportDates: { testing: { show: 'day' } } } };
	},
});
const now = form(todays);
const page = todays.window.document;
check('no date is filled in until it is asked for', now.shown('audit-date') === '//' && now.shown('publication-date') === '//', `${now.shown('audit-date')} ${now.shown('publication-date')}`);
const press = selector => { const button = page.querySelector(selector); button.focus(); button.click(); return button; };
const monthButton = press('[data-date-today="publication-date"]');
check('Today fills in this month where a month is asked for, and focus stays',
	now.stored('publication-date') === '2026-06' && now.shown('publication-date') === '/06/2026' && page.activeElement === monthButton, now.stored('publication-date'));
press('[data-date-today="audit-date"]');
check('Today fills in the local day, not the UTC one', now.stored('audit-date') === '2026-06-30', now.stored('audit-date'));
setTimeout(() => {
	const said = page.getElementById('app-announcer').textContent;
	check('what Today filled in is announced', said === now.copy.todayFilled(now.copy.audit.legend, '30 June 2026'), said);
	now.type('audit-date', { day: '', month: '', year: '' });
	press('[data-date-calendar="audit-date"]');
	const inCalendar = press('[data-calendar-today]');
	check('Today in the calendar fills in the day and focus stays in the calendar',
		now.stored('audit-date') === '2026-06-30' && page.activeElement === inCalendar
		&& page.querySelector('.date-calendar [aria-selected="true"]').dataset.date === '2026-06-30');
	todays.close();
	console.log(failures ? `\nFAILED (${failures})` : '\nReport date precision checks passed');
	process.exit(failures ? 1 : 0);
}, 50);
