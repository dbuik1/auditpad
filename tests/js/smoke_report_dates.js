// Focused smoke for the Workbench half of the report details: the testing and
// publication dates are entered as separate month and year text inputs
// (`<input type="month">` is not dependable across browsers), so this proves
// the accessible structure, the validation, and that the stored value stays
// 'YYYY-MM' — the format the report generator and the export filename parse.
//
// The Python side (tests/python/smoke_report_metadata.py) proves the generator
// models the dates. Without this, that model would have no input path and the
// generator would silently fall back to the generation date for every audit.
//
// The same form carries the choice of Word report format, checked at the end
// of this file; tests/python/smoke_report_kits.py proves the generator
// produces each format. The public Workbench ships one format, so an invented
// second one is supplied (helpers/invented-report-kit.js) for the choice to
// be a choice.
//
// Run: node tests/js/smoke_report_dates.js
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const { INVENTED_KIT_ID, INVENTED_KIT_LABEL, supplyInventedReportKit } = require('./helpers/invented-report-kit.js');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

// The generator reads these exact keys. If either side is renamed without the
// other, dates silently stop reaching the report, so they are asserted here as
// a contract rather than left implicit.
const AUDIT_DATE_KEY = 'audit-date';
const PUBLICATION_DATE_KEY = 'publication-date';

const generator = fs.readFileSync(path.join(ROOT, 'report-kit', 'generate_report.py'), 'utf8');
check('the generator reads the audit-date key this form writes',
	generator.includes(`'${AUDIT_DATE_KEY}'`), AUDIT_DATE_KEY);
check('the generator reads the publication-date key this form writes',
	generator.includes(`'${PUBLICATION_DATE_KEY}'`), PUBLICATION_DATE_KEY);

function bootWorkbench(storedAudit) {
	const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
	const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
	const { window } = dom;

	const store = new Map();
	if (storedAudit) store.set('a11yAuditData', JSON.stringify(storedAudit));
	const storage = {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => { store.set(key, String(value)); },
		removeItem: key => { store.delete(key); },
		key: index => Array.from(store.keys())[index] ?? null,
		clear: () => store.clear(),
	};
	Object.defineProperty(storage, 'length', { get: () => store.size });
	Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });

	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.requestAnimationFrame = fn => setTimeout(() => fn(Date.now()), 0);
	window.cancelAnimationFrame = () => {};
	window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
	window.scrollTo = () => {};
	window.confirm = () => false;
	window.alert = () => {};
	if (!window.Element.prototype.scrollIntoView) window.Element.prototype.scrollIntoView = () => {};
	supplyInventedReportKit(window);

	const sources = [
		'question-bank.js',
		'workbench-profile.js',
		'report-prose.js',
		'workbench-utils.js',
		'workbench-question-pack.js',
		'workbench-page-identity.js',
		'workbench-evidence.js',
		'report-content-contract.js',
		'report-readiness-contract.js',
		'report-readiness.js',
		'workbench-audit-schema.js',
		'workbench-copy.js',
		'workbench-storage.js',
		'picker-markup.js',
		'script.js',
	].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

	window.eval(sources);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { window, store };
}

function parts(win, key) {
	return {
		month: win.document.getElementById(`${key}-month`),
		year: win.document.getElementById(`${key}-year`),
		error: win.document.getElementById(`${key}-error`),
		fieldset: win.document.getElementById(`${key}-month`)?.closest('fieldset'),
		hint: win.document.getElementById(`${key}-hint`),
	};
}

function type(win, input, value, { blur = false } = {}) {
	input.value = value;
	input.dispatchEvent(new win.Event('input', { bubbles: true }));
	if (blur) {
		input.dispatchEvent(new win.Event('change', { bubbles: true }));
	}
}

function stored(boot, key) {
	const saved = JSON.parse(boot.store.get('a11yAuditData') || '{}');
	return saved.projectDetails?.[key];
}

// --- Structure: a labelled fieldset with month and year inputs --------------
const fresh = bootWorkbench(null);
const audit = parts(fresh.window, AUDIT_DATE_KEY);
const publication = parts(fresh.window, PUBLICATION_DATE_KEY);

check('no browser-dependent month control is left in the form',
	!fresh.window.document.querySelector('input[type="month"]'));

const dateCopy = fresh.window.WorkbenchCopy.reportDates;
[[AUDIT_DATE_KEY, audit, dateCopy.audit], [PUBLICATION_DATE_KEY, publication, dateCopy.publication]].forEach(([key, els, fieldCopy]) => {
	check(`the ${key} field is a fieldset with a legend naming the date`,
		els.fieldset?.tagName === 'FIELDSET'
		&& els.fieldset.classList.contains('date-entry')
		&& (els.fieldset.querySelector('legend')?.textContent || '').includes(fieldCopy.legend),
		els.fieldset?.querySelector('legend')?.textContent);
	check(`the ${key} month and year inputs are separately labelled text inputs`,
		els.month?.type === 'text' && els.year?.type === 'text'
		&& fresh.window.document.querySelector(`label[for="${key}-month"]`)?.textContent.trim() === dateCopy.monthLabel
		&& fresh.window.document.querySelector(`label[for="${key}-year"]`)?.textContent.trim() === dateCopy.yearLabel,
		`${els.month?.type} / ${els.year?.type}`);
	check(`the ${key} inputs ask for numbers without guessing at autofill`,
		els.month?.getAttribute('inputmode') === 'numeric' && els.month?.getAttribute('maxlength') === '2'
		&& els.year?.getAttribute('inputmode') === 'numeric' && els.year?.getAttribute('maxlength') === '4'
		&& !els.month?.hasAttribute('autocomplete') && !els.year?.hasAttribute('autocomplete'));
	// The page reports 1 to 12 and four digits itself, in a message that stays
	// on screen. A pattern attribute would raise the browser's own bubble over
	// it on submit.
	check(`the ${key} inputs leave the reporting to the page's own message`,
		!els.month?.hasAttribute('pattern') && !els.year?.hasAttribute('pattern'));
	check(`the ${key} inputs need no description before validation`,
		!els.hint && [els.month, els.year].every(input => !input.hasAttribute('aria-describedby')));
});
check('testing date inputs show examples', audit.month.placeholder === dateCopy.monthPlaceholder
	&& audit.year.placeholder === dateCopy.yearPlaceholder);
const [issueYear, issueMonth] = fresh.window.WorkbenchUtils.localIsoDate().split('-');
check('optional issue date placeholders show the date the report uses',
	publication.month.placeholder === issueMonth && publication.year.placeholder === issueYear);

// The phase sections collapse by turning their legend into a toggle button.
// A date group is not a section, so its legend must stay plain text.
[[AUDIT_DATE_KEY, audit], [PUBLICATION_DATE_KEY, publication]].forEach(([key, els]) => {
	check(`the ${key} legend is not turned into a section toggle`,
		!els.fieldset?.querySelector('legend .legend-toggle'),
		els.fieldset?.querySelector('legend')?.innerHTML);
});
check('the testing date is programmatically required on both inputs',
	audit.month?.required && audit.month?.getAttribute('aria-required') === 'true'
	&& audit.year?.required && audit.year?.getAttribute('aria-required') === 'true');
check('the publication date stays optional',
	!publication.month?.required && publication.month?.getAttribute('aria-required') !== 'true'
	&& !publication.year?.required && publication.year?.getAttribute('aria-required') !== 'true');

// --- A complete month and year persists as YYYY-MM ---------------------------
type(fresh.window, audit.month, '6');
type(fresh.window, audit.year, '2026', { blur: true });
check('a month typed without a leading zero persists zero-padded under the generator key',
	stored(fresh, AUDIT_DATE_KEY) === '2026-06', stored(fresh, AUDIT_DATE_KEY));
check('a valid entry shows no error and is not marked invalid',
	audit.error.classList.contains('is-hidden')
	&& audit.month.getAttribute('aria-invalid') === 'false'
	&& audit.year.getAttribute('aria-invalid') === 'false',
	audit.error.textContent);

type(fresh.window, audit.month, '06', { blur: true });
check('a month typed with a leading zero persists the same value',
	stored(fresh, AUDIT_DATE_KEY) === '2026-06', stored(fresh, AUDIT_DATE_KEY));

type(fresh.window, publication.month, '11');
type(fresh.window, publication.year, '2027', { blur: true });
check('the publication month persists under the generator key',
	stored(fresh, PUBLICATION_DATE_KEY) === '2027-11', stored(fresh, PUBLICATION_DATE_KEY));

// --- Invalid and half-entered dates are reported and never stored -----------
type(fresh.window, audit.month, '13');
check('an impossible month is reported as soon as it cannot become valid',
	audit.error.textContent.includes(dateCopy.errors.month)
	&& !audit.error.classList.contains('is-hidden'),
	audit.error.textContent);
check('the offending input is marked invalid and points at the error text',
	audit.month.getAttribute('aria-invalid') === 'true'
	&& (audit.month.getAttribute('aria-describedby') || '').split(/\s+/).includes(`${AUDIT_DATE_KEY}-error`),
	audit.month.getAttribute('aria-describedby'));
check('an impossible month does not leave a stale date in storage',
	stored(fresh, AUDIT_DATE_KEY) === '', JSON.stringify(stored(fresh, AUDIT_DATE_KEY)));

type(fresh.window, audit.month, '6');
type(fresh.window, audit.year, '20', { blur: true });
check('a short year is reported once the field is left',
	audit.error.textContent.includes(dateCopy.errors.year)
	&& audit.year.getAttribute('aria-invalid') === 'true',
	audit.error.textContent);
check('the offending year input points at the error text',
	(audit.year.getAttribute('aria-describedby') || '').split(/\s+/).includes(`${AUDIT_DATE_KEY}-error`),
	audit.year.getAttribute('aria-describedby'));
check('a half-entered date is not stored',
	stored(fresh, AUDIT_DATE_KEY) === '', JSON.stringify(stored(fresh, AUDIT_DATE_KEY)));

type(fresh.window, audit.year, '2026', { blur: true });
check('completing the year clears the error and stores the date',
	audit.error.classList.contains('is-hidden') && stored(fresh, AUDIT_DATE_KEY) === '2026-06',
	`${audit.error.textContent} / ${stored(fresh, AUDIT_DATE_KEY)}`);
check('clearing the error takes the invalid state and the error reference off both inputs',
	audit.month.getAttribute('aria-invalid') === 'false'
	&& audit.year.getAttribute('aria-invalid') === 'false'
	&& !audit.month.hasAttribute('aria-describedby')
	&& !audit.year.hasAttribute('aria-describedby'),
	`${audit.month.getAttribute('aria-describedby')} / ${audit.year.getAttribute('aria-describedby')}`);

// A partly typed year is not an error while the person is still typing it.
type(fresh.window, audit.year, '20');
check('a year is not reported as wrong mid-typing',
	audit.error.classList.contains('is-hidden'), audit.error.textContent);

// --- The export review names the missing required date ----------------------
type(fresh.window, audit.month, '', { blur: true });
type(fresh.window, audit.year, '', { blur: true });
check('clearing both parts of an optional-shaped entry stores an empty value quietly',
	stored(fresh, AUDIT_DATE_KEY) === '' && audit.error.classList.contains('is-hidden'),
	audit.error.textContent);

fresh.window.document.getElementById('export-json-btn').dispatchEvent(new fresh.window.Event('click', { bubbles: true }));
const fixButton = Array.from(fresh.window.document.querySelectorAll('.review-fix-btn'))
	.find(btn => (btn.dataset.target || '').includes(`${AUDIT_DATE_KEY}-month`));
check('the export review offers a jump to the missing testing date', !!fixButton);
const detailsPanel = fresh.window.document.querySelector('#fs-details > .fieldset-content');
detailsPanel.classList.add('is-collapsed');
fixButton?.dispatchEvent(new fresh.window.Event('click', { bubbles: true }));
check('jumping to the testing date opens the collapsed project details section',
	!detailsPanel.classList.contains('is-collapsed'));
check('jumping from the export review names the missing testing date',
	audit.error.textContent.includes(dateCopy.errors.auditMissing)
	&& !audit.error.classList.contains('is-hidden')
	&& audit.month.getAttribute('aria-invalid') === 'true',
	audit.error.textContent);

// --- Stored dates restore into the form on load -------
const restored = bootWorkbench({
	projectDetails: { [AUDIT_DATE_KEY]: '2025-12', [PUBLICATION_DATE_KEY]: '2026-01' },
	samplePages: [],
	findings: [],
	checklist: {},
});
const restoredAudit = parts(restored.window, AUDIT_DATE_KEY);
const restoredPublication = parts(restored.window, PUBLICATION_DATE_KEY);
check('a stored publication month is restored into the form',
	restoredPublication.month?.value === '01' && restoredPublication.year?.value === '2026',
	`${restoredPublication.month?.value} / ${restoredPublication.year?.value}`);
check('a restored date starts without an error',
	restoredAudit.error?.classList.contains('is-hidden'), restoredAudit.error?.textContent);
restored.window.close();

const restoredMonthOnly = bootWorkbench({
	projectDetails: { [AUDIT_DATE_KEY]: '2025-12' },
	samplePages: [],
	findings: [],
	checklist: {},
});
const monthOnlyAudit = parts(restoredMonthOnly.window, AUDIT_DATE_KEY);
check('a stored YYYY-MM audit date restores as month 12 and year 2025',
	monthOnlyAudit.month?.value === '12' && monthOnlyAudit.year?.value === '2025',
	`${monthOnlyAudit.month?.value} / ${monthOnlyAudit.year?.value}`);
restoredMonthOnly.window.close();

// --- The report format the audit generates ----------------------------------
// The same report-details form carries the choice of Word report format. The
// generator reads it from the audit's preferences, so a chosen format has to
// reach storage under that key.
const formatSelect = fresh.window.document.getElementById('report-kit');
const formatLabel = fresh.window.document.querySelector('label[for="report-kit"]');
const shippedKits = fresh.window.AuditQuestionBank.REPORT_KITS;
check('the report details carry a labelled report-format control',
	formatSelect?.tagName === 'SELECT' && !!formatLabel?.textContent.trim(),
	formatLabel?.textContent);
check('the control offers exactly the formats available: the shipped one and the supplied one',
	shippedKits.map(kit => kit.id).join(',') === `twelve-area,${INVENTED_KIT_ID}`
	&& !!shippedKits[0].label && shippedKits[1].label === INVENTED_KIT_LABEL,
	shippedKits.map(kit => `${kit.id}:${kit.label}`).join(','));
check('the control lists the formats in that order',
	!!formatSelect && Array.from(formatSelect.options).map(option => option.value).join(',')
		=== shippedKits.map(kit => kit.id).join(','),
	Array.from(formatSelect?.options || []).map(option => option.value).join(','));
check('each option is named by the format it produces',
	!!formatSelect && Array.from(formatSelect.options).map(option => option.textContent.trim()).join(',')
		=== shippedKits.map(kit => kit.label).join(','),
	Array.from(formatSelect?.options || []).map(option => option.textContent.trim()).join(','));
check('a new audit starts on the effective profile\'s format',
	formatSelect?.value === fresh.window.AuditQuestionBank.DEFAULT_CONTENT_PROFILE.values.reportKit,
	formatSelect?.value);

formatSelect.value = INVENTED_KIT_ID;
formatSelect.dispatchEvent(new fresh.window.Event('change', { bubbles: true }));
const storedPreferences = JSON.parse(fresh.store.get('a11yAuditData') || '{}').preferences || {};
fresh.window.close();
// The generator reads this key; renaming either side silently sends every
// report back to the default format.
check('the chosen format persists under the key the generator reads',
	storedPreferences.reportKit === INVENTED_KIT_ID, JSON.stringify(storedPreferences.reportKit));
const generatorSource = fs.readFileSync(path.join(ROOT, 'report-kit', 'generate_report.py'), 'utf8');
check('the generator reads the reportKit preference this form writes',
	/preferences\.get\('reportKit'\)/.test(generatorSource));

const restoredFormat = bootWorkbench({
	projectDetails: {},
	samplePages: [],
	findings: [],
	checklist: {},
	preferences: { reportKit: INVENTED_KIT_ID },
});
check('a stored format is restored into the form',
	restoredFormat.window.document.getElementById('report-kit')?.value === INVENTED_KIT_ID,
	restoredFormat.window.document.getElementById('report-kit')?.value);
restoredFormat.window.close();

console.log(failures ? `\nFAILED (${failures})` : '\nReport details field checks passed');
process.exit(failures ? 1 : 0);
