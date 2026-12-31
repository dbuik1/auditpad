// Focused smoke test for the Workbench's accessibility-statement section.
// Proves: the summary section renders the statement panel with the derived
// failing-criteria count and the not-assessed coverage note; the form is
// grouped in the published statement's own section order; statement inputs
// persist under auditData.statement; suggested wording from Project details
// and from the organisation profile is offered as an explicit insert and
// only reaches the statement on click; the disproportionate-burden and
// out-of-scope questions start unanswered with their claims closed;
// an export carrying statement inputs stamps whole-audit
// schema version 2 and includes the derived statementData metadata; a plain
// audit still stamps version 1; and the statement page download names the
// file after the project and lists each problem once with its WCAG criteria
// nested beneath it as links.
//
// Run: node tests/js/smoke_statement_section.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');
const StatementCopy = require(path.join(ROOT, 'app', 'workbench-copy.js')).statement;
const G = StatementCopy.groupHeadings;

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'report-content-contract.js',
	'statement-data.js',
	'statement-html.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-storage.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

function boot(auditData, profileValues) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.setItem('a11yAuditData', JSON.stringify(auditData));
	if (profileValues) {
		window.FettleContentProfileOverrides = { id: 'organisation-statement-example', version: 1, values: profileValues };
	}
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return window;
}

function exportedDocument(window) {
	let exportedJSON = '';
	const NativeBlob = window.Blob;
	window.Blob = function(parts, options) {
		exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:statement-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	const downloads = [];
	window.HTMLElement.prototype.click = function() {
		if (this.tagName === 'A' && this.hasAttribute('download')) { downloads.push(this.getAttribute('download')); return; }
		return nativeClick.call(this);
	};
	window.document.getElementById('export-json-btn').click();
	window.document.querySelector('.final-review-overlay [data-act="anyway"]').click();
	window.HTMLElement.prototype.click = nativeClick;
	return { document: JSON.parse(exportedJSON), downloads };
}

const window = boot({
	projectDetails: { 'project-title': 'Customer Portal', 'project-url': 'https://portal.example.org', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
	samplePages: [],
	checklist: {},
	findings: [{ id: 1, section: 'p1-automated', wcag: '1.4.10', description: 'Content is lost below 400% zoom.' }],
	followUpItems: [],
});
const { document } = window;

const panel = document.querySelector('.statement-panel');
assert(!!panel && !!panel.closest('#fs-statement') && !panel.closest('#fs-summary') && !!panel.querySelector('#statement-heading'), 'the statement panel renders in its own step, outside the summary section');
const note = panel.querySelector('.statement-derived-note')?.textContent || '';
assert(note.includes(StatementCopy.derivedCount(1)), 'the derived note counts the failing criteria');
assert(note.includes(StatementCopy.notAssessedNote(1)), 'the coverage note counts the criterion without a question');

// The form is grouped in the order the published statement reads.
{
	const headings = Array.from(panel.querySelectorAll('.statement-group > .section-heading')).map(h => h.textContent.trim());
	assert(JSON.stringify(headings) === JSON.stringify(
		['identity', 'howAccessible', 'contacts', 'compliance', 'nonAccessible', 'improvements', 'preparation'].map(key => G[key])), 'the statement form renders the published statement\'s sections as group headings');
	const contactsGroup = Array.from(panel.querySelectorAll('.statement-group'))
		.find(group => group.querySelector('.section-heading').textContent.trim() === G.contacts);
	assert(!!contactsGroup && !contactsGroup.querySelector('.field-hint'),
		'the contacts group heading and field labels stand without a hint');
	assert(!!panel.querySelector('.form-group-grid #statement-organisationName')
		&& !panel.querySelector('.form-group-grid #statement-howAccessible'),
		'short fields sit in the group grid and wide fields stand alone');
}

// Each claim under the regulations is a required question nothing answers for
// the auditor, with the claim itself closed until they say Yes.
{
	const claims = Array.from(panel.querySelectorAll('.statement-claim'));
	assert(claims.length === 2 && claims.every(node => node.querySelector('.statement-claim-detail').hidden),
		'a claim starts closed while its question has no answer');
	const questions = claims.map(node => node.querySelector('[role="radiogroup"]'));
	assert(questions.every(group => group.getAttribute('aria-required') === 'true'
		&& group.querySelectorAll('input[type="radio"]').length === 2 && !group.querySelector('input:checked')),
		'each question is required, offers No and Yes and starts with neither chosen');
	assert(questions.every((group, index) => panel.querySelector(`#${group.getAttribute('aria-labelledby')}`).textContent
		.includes(StatementCopy.claims.questions[['disproportionateBurden', 'outOfScope'][index]])),
		'each question is named by its own wording');
	assert(claims[0].querySelector('label[for="statement-disproportionateBurden"]').textContent === StatementCopy.fields.disproportionateBurden,
		'the disproportionate-burden claim asks why');
}

// Project details are offered as an explicit insert, never copied in.
{
	const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(!stored.statement || !stored.statement.siteName, 'the project title is not copied into the statement by itself');
	const button = panel.querySelector('.statement-insert-btn[data-statement-target="siteName"]');
	assert(!!button && button.textContent.trim() === StatementCopy.insertFromProject,
		'an empty website name offers the Project details insert');
	assert(!panel.querySelector('.statement-insert-btn[data-statement-target="organisationName"]'),
		'no organisation default is offered when the profile sets none');
	button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	const after = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(panel.querySelector('#statement-siteName').value === 'Customer Portal' && after.statement.siteName === 'Customer Portal',
		'clicking the insert writes the project title into the statement and persists it');
	assert(button.closest('.insert-example-slot').classList.contains('is-hidden'),
		'the insert stands down once the field holds text');
}

// The statement's own contact fields are checked as you type, with the same
// wording and the same visual and ARIA pattern the contacts manager uses.
{
	const Utils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
	const email = panel.querySelector('#statement-email');
	const emailError = panel.querySelector('#statement-email-error');
	assert(!!email && !!emailError && emailError.getAttribute('role') === 'status'
		&& email.getAttribute('aria-describedby') === 'statement-email-error',
		'the statement email field is described by its own live region');

	assert(!email.classList.contains('is-invalid') && emailError.textContent === '',
		'an untouched statement email field is not flagged');

	email.value = 'someone@example';
	email.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(email.classList.contains('is-invalid') && email.getAttribute('aria-invalid') === 'true'
		&& emailError.className === 'ct-hint is-error'
		&& emailError.textContent === Utils.emailValidationMessage('someone@example'),
		'an unusable statement email address is flagged in the shared wording');

	email.value = 'access@example.org';
	email.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(!email.classList.contains('is-invalid') && email.getAttribute('aria-invalid') === 'false'
		&& emailError.textContent === '',
		'correcting the statement email address clears the flag');

	email.value = '';
	email.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(!email.classList.contains('is-invalid') && emailError.textContent === '',
		'an empty statement email address stays valid, because the field is optional');

	const phone = panel.querySelector('#statement-phone');
	const phoneError = panel.querySelector('#statement-phone-error');
	phone.value = '01234 abc';
	phone.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(phone.classList.contains('is-invalid') && phone.getAttribute('aria-invalid') === 'true'
		&& phoneError.textContent === Utils.phoneValidationMessage('01234 abc'),
		'an unusable statement phone number is flagged in the shared wording');

	phone.value = '01632 960123';
	phone.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(!phone.classList.contains('is-invalid') && phoneError.textContent === '',
		'correcting the statement phone number clears the flag');

	assert(!panel.querySelector('#statement-feedbackContact-error') && !panel.querySelector('#statement-siteName-error'),
		'only the fields with a validator carry a live region');
}

const organisation = panel.querySelector('#statement-organisationName');
organisation.value = 'Example Organisation';
organisation.dispatchEvent(new window.Event('input', { bubbles: true }));
const status = panel.querySelector('#statement-complianceStatus');
status.value = 'partially';
status.dispatchEvent(new window.Event('change', { bubbles: true }));
const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
assert(stored.statement.organisationName === 'Example Organisation' && stored.statement.complianceStatus === 'partially',
	'statement inputs persist under auditData.statement');

// Download the statement page.
{
	let downloadName = null;
	let downloadedPage = '';
	const nativeClick = window.HTMLElement.prototype.click;
	const NativeBlob = window.Blob;
	window.Blob = function(parts, options) {
		downloadedPage = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:statement-smoke';
	window.URL.revokeObjectURL = () => {};
	window.HTMLElement.prototype.click = function() {
		if (this.tagName === 'A' && this.hasAttribute('download')) { downloadName = this.getAttribute('download'); return; }
		return nativeClick.call(this);
	};
	panel.querySelector('[data-act="statement-download"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	window.HTMLElement.prototype.click = nativeClick;
	window.Blob = NativeBlob;
	assert(downloadName === 'Accessibility statement Customer Portal.html', 'the statement page download names the file after the project');
	// The criterion links come from the report contract, which the page loads
	// before this module, so the in-page route renders the nested list.
	assert(downloadedPage.includes('<li>Content is lost below 400% zoom.\n<ul>\n<li><a href="https://www.w3.org/TR/WCAG22/#reflow">WCAG 2.2 1.4.10 Reflow</a></li>\n</ul>\n</li>'),
		'the downloaded statement lists the description once with its criterion nested beneath it as a link');
	assert(!downloadedPage.includes('This fails WCAG 2.2 success criterion'),
		'the downloaded statement drops the flat one-paragraph-per-criterion convention');
}

// Export carries version 2 plus the derived statement metadata.
{
	const { document: exported } = exportedDocument(window);
	assert(exported.schemaVersion === 2, 'an audit carrying statement inputs exports as schema version 2');
	assert(exported.statement.organisationName === 'Example Organisation', 'the statement inputs travel in the export');
	assert(exported.statementData && exported.statementData.failingCriteria.length === 1
		&& exported.statementData.failingCriteria[0].criterion === '1.4.10',
		'the export includes the derived statementData metadata');
	window.close();
}

// A plain audit still stamps version 1.
{
	const plain = boot({
		projectDetails: { 'project-title': 'Plain audit', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
	});
	const { document: exported } = exportedDocument(plain);
	assert(exported.schemaVersion === 1, 'a plain audit still exports as schema version 1');
	plain.close();
}

// An organisation profile supplies statement wording. It is offered as an
// insert beside each field, and reaches the audit only on click.
{
	const profiled = boot({
		projectDetails: { 'project-title': 'Customer Portal', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
	}, {
		statementOrganisationName: 'Example Organisation',
		statementDisproportionateBurden: 'We have assessed the cost of remediating the legacy course catalogue and claim disproportionate burden.',
	});
	const profiledPanel = profiled.document.querySelector('.statement-panel');
	const organisationInsert = profiledPanel.querySelector('.statement-insert-btn[data-statement-target="organisationName"]');
	assert(!!organisationInsert && organisationInsert.textContent.trim() === StatementCopy.insertOrganisationDefault,
		'a profile value offers the organisation default insert');
	assert(!JSON.parse(profiled.localStorage.getItem('a11yAuditData')).statement?.organisationName,
		'the profile value is not written into the statement by itself');
	organisationInsert.dispatchEvent(new profiled.MouseEvent('click', { bubbles: true }));
	assert(JSON.parse(profiled.localStorage.getItem('a11yAuditData')).statement.organisationName === 'Example Organisation',
		'clicking the organisation insert fills the field and persists it');

	const burden = profiledPanel.querySelector('#statement-disproportionateBurden');
	assert(burden.closest('.statement-claim-detail').hidden, 'profile wording does not answer the disproportionate-burden question');
	const yes = profiledPanel.querySelector('[data-claim-answer="disproportionateBurden"][value="yes"]');
	yes.checked = true;
	yes.dispatchEvent(new profiled.Event('change', { bubbles: true }));
	assert(!burden.closest('.statement-claim-detail').hidden, 'Yes opens the claim');
	const burdenInsert = profiledPanel.querySelector('.statement-insert-btn[data-statement-target="disproportionateBurden"]');
	assert(!!burdenInsert && burdenInsert.textContent.trim() === StatementCopy.insertOrganisationWording,
		'the empty claim offers the organisation wording insert');
	burdenInsert.dispatchEvent(new profiled.MouseEvent('click', { bubbles: true }));
	assert(JSON.parse(profiled.localStorage.getItem('a11yAuditData')).statement.disproportionateBurden
		=== 'We have assessed the cost of remediating the legacy course catalogue and claim disproportionate burden.',
		'clicking the wording insert writes it into auditData.statement');
	profiled.close();
}

// The last-tested date is a date input, which accepts only a full
// YYYY-MM-DD. Project details holds its audit date at month granularity, so
// no insert is offered there — an inserted month would be discarded by the
// control, and nothing here invents a day.
{
	const dated = boot({
		projectDetails: {
			'project-title': 'Customer Portal',
			'audit-date': '2026-07',
			browsers: ['Chrome'], browserVersions: { Chrome: '125' },
		},
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
		statement: { email: 'someone@example' },
	});
	const datedPanel = dated.document.querySelector('.statement-panel');
	// Drive one save so the loaded audit is written back, then read the date
	// the audit actually holds: this form keeps it at month granularity.
	const testedBy = datedPanel.querySelector('#statement-testedBy');
	testedBy.value = 'Example Organisation';
	testedBy.dispatchEvent(new dated.Event('input', { bubbles: true }));
	const storedAuditDate = JSON.parse(dated.localStorage.getItem('a11yAuditData')).projectDetails['audit-date'];
	assert(storedAuditDate === '2026-07',
		`the audit date is held at month granularity (was ${storedAuditDate})`);
	assert(!!datedPanel.querySelector('#statement-lastTestedDate'),
		'the last-tested date field still renders');
	assert(!datedPanel.querySelector('.statement-insert-btn[data-statement-target="lastTestedDate"]'),
		'no last-tested-date insert is offered for a value the date control would reject');
	assert(!!datedPanel.querySelector('.statement-insert-btn[data-statement-target="siteName"]'),
		'a text field with the same kind of source still offers its insert');

	// Wording carried in from a previous session is judged on render.
	const storedEmail = datedPanel.querySelector('#statement-email');
	assert(storedEmail.classList.contains('is-invalid')
		&& datedPanel.querySelector('#statement-email-error').textContent !== '',
		'an unusable address stored earlier is flagged as soon as the form renders');
	dated.close();
}

// The issues the statement lists are worked on in one panel that needs no AI
// assistance: this page loads no AI module at all. Each issue offers its own
// wording, the criteria listed beneath it, and an optional planned fix.
{
	const Copy = require(path.join(ROOT, 'app', 'workbench-copy.js')).statement;
	const issues = boot({
		projectDetails: { 'project-title': 'Customer Portal', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [],
		checklist: {},
		findings: [{ id: 2, section: 'p1-automated', wcagCriteria: [{ wcag: '1.4.3' }, { wcag: '1.4.11' }],
			description: 'Error text is hard to read against the page.' }],
		followUpItems: [],
	});
	const issuesPanel = issues.document.querySelector('.statement-panel');
	const stored = () => JSON.parse(issues.localStorage.getItem('a11yAuditData'));
	const disclosure = issuesPanel.querySelector('details.statement-issue-panel');
	assert(!!disclosure && disclosure.open === false
		&& disclosure.querySelector(':scope > summary').textContent
			=== Copy.issues.summary(1, Number((disclosure.querySelector(':scope > summary').textContent.match(/\d+/g) || []).map(Number).pop())),
		'the issues sit behind one disclosure that says how many there are, closed until something is recorded');
	assert(!disclosure.querySelector('.ai-action-btn'), 'no drafting action is offered while AI assistance is off');
	const row = disclosure.querySelector('.statement-issue-row');
	assert(row.querySelector('.statement-issue-source').textContent === 'Error text is hard to read against the page.'
		&& !!row.querySelector('textarea.statement-issue-wording'),
		'each issue shows the report\'s wording beside a field for the wording the statement prints');
	const boxes = Array.from(row.querySelectorAll('.statement-issue-criterion'));
	assert(JSON.stringify(boxes.map(box => box.dataset.criterion)) === JSON.stringify(['1.4.3', '1.4.11']) && boxes.every(box => box.checked)
		&& row.querySelector('.statement-issue-criteria fieldset > legend')?.textContent === Copy.issues.criteriaLegend(1, 2, 2)
		&& !row.querySelector('details'),
		'every criterion the issue is mapped to is a ticked box inside a named group that counts them, with no disclosure inside Findings listed');

	boxes[1].checked = false;
	boxes[1].dispatchEvent(new issues.Event('change', { bubbles: true }));
	assert(JSON.stringify(stored().statement.criteriaExclusions) === JSON.stringify({ 'finding:2': ['1.4.11'] }),
		'unticking a criterion is stored against the issue\'s source');
	assert(row.querySelector('.statement-issue-criteria fieldset > legend').textContent === Copy.issues.criteriaLegend(1, 1, 2)
		&& row.querySelector('.statement-issue-criteria-status').textContent === Copy.issues.criteriaSaved(1, 2)
		&& Copy.issues.criteriaSaved(1, 2).includes(Copy.downloadPage),
		'the confirmation gives the new count and names where to check the list');
	const derivedNote = issuesPanel.querySelector('.statement-derived-note').textContent;
	assert(derivedNote.includes(Copy.derivedCount(1)) && derivedNote.includes(Copy.untickedNote(1)),
		'the line under the stage heading counts what is listed and says one criterion is unticked and still failing');
	boxes[1].checked = true;
	boxes[1].dispatchEvent(new issues.Event('change', { bubbles: true }));
	assert(!('criteriaExclusions' in stored().statement), 'ticking it again removes the stored exclusion altogether');

	const plannedFix = row.querySelector('[data-plan-field="plannedFix"]');
	const controller = row.querySelector('[data-plan-field="controlledBy"]');
	const planGroup = row.querySelector('.statement-issue-plan');
	assert(issues.document.getElementById(planGroup.getAttribute('aria-labelledby'))?.textContent === Copy.issues.planHeading
		&& !!issues.document.querySelector(`label[for="${plannedFix.id}"]`) && !!issues.document.querySelector(`label[for="${controller.id}"]`)
		&& JSON.stringify(Array.from(controller.options).map(option => option.value)) === JSON.stringify(Object.keys(Copy.issues.controllerOptions)),
		'the planned fix is an optional named group, with a labelled date field and a labelled choice of who controls the fix');
	plannedFix.value = 'the end of March 2027';
	plannedFix.dispatchEvent(new issues.Event('input', { bubbles: true }));
	controller.value = 'supplier';
	controller.dispatchEvent(new issues.Event('input', { bubbles: true }));
	controller.dispatchEvent(new issues.Event('change', { bubbles: true }));
	assert(JSON.stringify(stored().statement.issuePlans) === JSON.stringify({ 'finding:2': { plannedFix: 'the end of March 2027', controlledBy: 'supplier' } }),
		'the plan is stored against the issue\'s source with the date exactly as typed');
	assert(row.querySelector('.statement-issue-plan-status').textContent === Copy.issues.planSaved,
		'leaving a plan field confirms the save and names where to check it');
	plannedFix.value = '';
	plannedFix.dispatchEvent(new issues.Event('input', { bubbles: true }));
	controller.value = '';
	controller.dispatchEvent(new issues.Event('input', { bubbles: true }));
	controller.dispatchEvent(new issues.Event('change', { bubbles: true }));
	assert(!('issuePlans' in stored().statement) && row.querySelector('.statement-issue-plan-status').textContent === Copy.issues.planCleared,
		'clearing the plan removes it from the audit and says nothing will be printed');
	issues.close();

	const saved = {
		projectDetails: { 'project-title': 'Customer Portal' }, samplePages: [], findings: [], followUpItems: [],
		checklist: { 'q-p5-pdf-accessible': { answer: 'no', reportText: 'The hire terms are a scan.' } },
		criterionResults: { '1.3.1': { result: 'fail', reason: 'The scan has no structure.', setAt: '2026-06-01T09:00:00.000Z', basis: 'invented' } },
		statement: { issuePlans: { 'check:q-p5-pdf-accessible': { plannedFix: 'May 2027' } } },
	};
	const { window: related } = bootWorkbench({ beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(saved)); } });
	const date = related.document.querySelector('.statement-issue-row [data-plan-field="plannedFix"]');
	const shown = date?.value;
	date.value = '';
	date.dispatchEvent(new related.Event('input', { bubbles: true }));
	date.dispatchEvent(new related.Event('change', { bubbles: true }));
	const kept = JSON.parse(related.localStorage.getItem('a11yAuditData'));
	const printed = related.FettleStatementData.deriveStatementData(kept).issues[0];
	assert(shown === 'May 2027' && !printed.plan && !printed.planSentences.length
		&& kept.statement.issuePlans['check:q-p5-pdf-accessible'].plannedFix === 'May 2027',
		'clearing a plan that came from a related check clears it for this issue and leaves the check\'s own');
	related.close();

	// Landmarks fails without deciding 2.4.1, so the note above the fields
	// names the check, with its plan only while no issue prints that plan.
	const undecided = {
		...saved,
		checklist: { 'q-p4-landmarks': { answer: 'no', reportText: 'The page has no landmarks.' } },
		statement: { issuePlans: { 'check:q-p4-landmarks': { plannedFix: 'May 2027' } } },
	};
	const { window: noted } = bootWorkbench({ beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(undecided)); } });
	const plan = noted.document.querySelector('.statement-issue-row [data-plan-field="plannedFix"]');
	const note = () => noted.document.querySelector('.statement-derived-more-text').textContent;
	const typed = value => {
		plan.value = value;
		plan.setSelectionRange(value.length, value.length);
		plan.dispatchEvent(new noted.Event('input', { bubbles: true }));
		return noted.document.activeElement === plan && plan.value === value && plan.selectionStart === value.length;
	};
	plan.closest('details').open = true;
	noted.document.querySelector('.statement-derived-more').open = true;
	plan.focus();
	const hidden = !note().includes('May 2027');
	const kept1 = typed('');
	const named = note().includes('May 2027');
	const kept2 = typed('May 2027');
	assert(hidden && named && !note().includes('May 2027'), 'the note names the check\'s plan as soon as the issue stops printing it, and drops it again');
	assert(kept1 && kept2 && noted.document.querySelector('.statement-derived-more').open,
		'typing a plan keeps focus, the text and the caret, and leaves the note open');
	noted.close();

	const none = boot({ projectDetails: { 'project-title': 'Plain audit' }, samplePages: [], checklist: {}, findings: [], followUpItems: [] });
	assert(!none.document.querySelector('.statement-issue-panel'), 'an audit with nothing failing shows no issues panel');
	none.close();
}

// The fields added beside the model's own: another contact line and the
// response time with the contacts, the testing method inside Preparation, and
// two optional blocks behind their own disclosures. Organisation wording for
// each is offered as an insert and reaches the audit only on click.
{
	const Copy = require(path.join(ROOT, 'app', 'workbench-copy.js')).statement;
	const values = {
		statementOtherContact: 'write to the Digital Team at the main office',
		statementResponseDays: '10',
		statementMethodology: 'We test a sample of pages by hand and with an automated tool.',
		statementUserContent: 'People who use the forum can add their own images.',
		statementAssurance: 'We test the website every year.',
	};
	const extra = boot({
		projectDetails: { 'project-title': 'Customer Portal', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
	}, values);
	const extraPanel = extra.document.querySelector('.statement-panel');
	const groupOf = key => extraPanel.querySelector(`#statement-${key}`).closest('.statement-group').querySelector('.section-heading').textContent.trim();
	assert(groupOf('otherContact') === G.contacts && groupOf('responseDays') === G.contacts
		&& groupOf('methodology') === G.preparation && groupOf('userContent') === G.nonAccessible
		&& groupOf('assurance') === G.improvements,
		'each added field sits in the group for the statement section that prints it');
	['otherContact', 'responseDays', 'methodology', 'userContent', 'assurance'].forEach(key => {
		const label = extra.document.querySelector(`label[for="statement-${key}"]`);
		assert(!!label && label.textContent.trim() === Copy.fields[key], `the ${key} field carries its visible label`);
	});
	['userContent', 'assurance'].forEach(key => {
		const wrap = extraPanel.querySelector(`#statement-${key}`).closest('details.statement-optional');
		assert(!!wrap && wrap.open === false && wrap.querySelector(':scope > summary').textContent.trim() === Copy.disclosures[key],
			`the optional ${key} block sits behind its own disclosure, closed while it is empty`);
	});
	assert(!extraPanel.querySelector('#statement-methodology').closest('details.statement-optional'),
		'the testing method is an ordinary field of the Preparation group');
	const statementOf = () => JSON.parse(extra.localStorage.getItem('a11yAuditData')).statement || {};
	assert(Object.keys(values).every(key => !Object.values(statementOf()).includes(values[key])),
		'no organisation wording is written into the statement by itself');
	[['otherContact', 'statementOtherContact'], ['responseDays', 'statementResponseDays'], ['methodology', 'statementMethodology'],
		['userContent', 'statementUserContent'], ['assurance', 'statementAssurance']].forEach(([key, profileKey]) => {
		const insert = extraPanel.querySelector(`.statement-insert-btn[data-statement-target="${key}"]`);
		assert(!!insert && [Copy.insertOrganisationDefault, Copy.insertOrganisationWording].includes(insert.textContent.trim()),
			`the ${key} field offers the organisation's value as an insert`);
		insert?.dispatchEvent(new extra.MouseEvent('click', { bubbles: true }));
		assert(statementOf()[key] === values[profileKey], `clicking it writes the ${key} value into the statement`);
	});
	extra.close();

	const filled = boot({
		projectDetails: { 'project-title': 'Customer Portal' },
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
		statement: { assurance: 'We test the website every year.' },
	});
	assert(filled.document.querySelector('#statement-assurance').closest('details.statement-optional').open === true
		&& filled.document.querySelector('#statement-userContent').closest('details.statement-optional').open === false,
		'an optional block that holds wording opens with the form, and an empty one stays closed');
	filled.close();
}

// The next review date lands in the month it names: a day that month lacks
// becomes its last day, on first render and after the date is edited.
{
	const due = boot({
		projectDetails: { 'project-title': 'Customer Portal' },
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
		statement: { preparedDate: '2026-01-31' },
	}, { accessibilityStatementReviewMonths: 1 });
	const duePanel = due.document.querySelector('.statement-panel');
	const expectedFor = iso => StatementCopy.nextReviewDue(due.FettleStatementHTML.displayDate(iso, iso));
	const line = () => (duePanel.querySelector('.statement-review-due')?.textContent || '').trim();
	assert(line() === expectedFor('2026-02-28'), 'a review one month after 31 January falls due on 28 February', line());
	const reviewed = duePanel.querySelector('[data-statement-key="reviewedDate"]');
	if (reviewed) {
		reviewed.value = '2026-03-31';
		reviewed.dispatchEvent(new due.Event('input', { bubbles: true }));
	}
	assert(!!reviewed && line() === expectedFor('2026-04-30'), 'editing the review date to 31 March moves the next review to 30 April', line());
	due.close();
}

if (failures) {
	console.error(`${failures} statement-section smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll statement-section smoke checks passed.');
process.exit(0);
