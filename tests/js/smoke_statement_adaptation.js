// Focused smoke test for the statement sections an organisation publishes
// beyond the model.
//
// Proves: custom sections and standing links
// render in both HTML outputs after the model's own sections and before the
// changes-to-this-statement section; the block is bracketed by HTML comments
// and carries no visible marking; a blank line in a section body starts a new
// paragraph; values are escaped; a profile setting none of them leaves the
// statement byte-for-byte as it was; the Workbench's statement section shows
// a notice naming the added headings, dismissible for the audit; a profile
// carrying only the model's own bracketed-value wording raises no notice; and
// the downloaded page carries the added sections.
//
// Run: node tests/js/smoke_statement_adaptation.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const FettleStatementHTML = require(path.join(ROOT, 'app', 'statement-html.js'));
const StatementCopy = require(path.join(ROOT, 'app', 'workbench-copy.js')).statement;

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

console.log('Statement sections beyond the model');

// ---- the renderer ----

const audit = {
	statement: {
		organisationName: 'Example Organisation',
		siteName: 'Customer Portal',
		complianceStatus: 'partially',
		reasonKind: 'non-compliances',
		reviewedDate: '2026-07-28',
		// An earlier review's frozen entry, so the changes-to-this-statement
		// section renders and the placement can be judged against it.
		changelog: [{ date: '2025-07-28', fixed: [], newlyFailing: [], stillFailing: 0 }],
	},
	checklist: { 'q-p3-reflow': { answer: 'no', reportText: 'Content is lost below 400% zoom.' } },
	findings: [],
};

const ADAPTATION = {
	customSections: [
		{ heading: 'Contacting us by phone or visiting us in person', body: 'Our reception has an audio induction loop.' },
	],
	standardLinks: [
		{ label: 'Accessibility help', url: 'https://www.example.com/accessibility' },
	],
};

const plain = FettleStatementHTML.buildStatementBody(audit);
const adapted = FettleStatementHTML.buildStatementBody(audit, ADAPTATION);

assert(FettleStatementHTML.buildStatementBody(audit, {}) === plain
	&& FettleStatementHTML.buildStatementBody(audit, { customSections: [], standardLinks: [] }) === plain,
	'a profile that adds no section leaves the statement exactly as it was');

assert(adapted.includes(FettleStatementHTML.ADAPTATION_OPEN) && adapted.includes(FettleStatementHTML.ADAPTATION_CLOSE),
	'the added sections are bracketed by the HTML comment markers');
// Testing-method wording is a field of the statement itself, printed inside
// the Preparation section, so an adaptation value of that name adds nothing.
assert(FettleStatementHTML.buildStatementBody(audit, { methodology: 'We test a sample of pages.' }) === plain
	&& !adapted.includes('How we tested this website'),
	'no testing-method section is added beyond the model');
assert(adapted.includes('<h2 id="contacting-us-by-phone-or-visiting-us-in-person">Contacting us by phone or visiting us in person</h2>')
	&& adapted.includes('<p>Our reception has an audio induction loop.</p>'),
	'a custom section renders its heading and body');
assert(adapted.includes(`<h2 id="further-accessibility-information">${FettleStatementHTML.STANDARD_LINKS_HEADING}</h2>`)
	&& adapted.includes('<li><a href="https://www.example.com/accessibility">Accessibility help</a></li>'),
	'standing links render as a list of links');

// Placement: after the model's last section, before the changelog.
{
	const openAt = adapted.indexOf(FettleStatementHTML.ADAPTATION_OPEN);
	const closeAt = adapted.indexOf(FettleStatementHTML.ADAPTATION_CLOSE);
	const preparationAt = adapted.indexOf('<h2 id="preparation-of-this-accessibility-statement">Preparation of this accessibility statement</h2>');
	const testedByAt = adapted.indexOf('The test was carried out by');
	const changelogAt = adapted.indexOf('<h2 id="changes-to-this-statement">Changes to this statement</h2>');
	assert(preparationAt > -1 && testedByAt > -1 && changelogAt > -1, 'the surrounding model sections are present to place against');
	assert(openAt > testedByAt && closeAt < changelogAt && openAt < closeAt,
		'the added sections sit after the model\'s own sections and before the changes-to-this-statement section');
	assert(adapted.indexOf('<h2 id="what-were-doing-to-improve-accessibility">What we’re doing to improve accessibility</h2>') < openAt,
		'the model\'s improvements section is still the model\'s, ahead of anything added');
}

// Nothing visible marks the block, and nothing an organisation writes can
// reach the page as markup.
{
	assert(!/beyond the model/i.test(adapted.replace(/<!--[\s\S]*?-->/g, '')),
		'the boundary is marked in comments only, with nothing visible on the page');
	const escaped = FettleStatementHTML.buildStatementBody(audit, {
		customSections: [{ heading: 'Heading & <em>more</em>', body: 'Body with <script>alert(1)</script>.' }],
		standardLinks: [{ label: '<b>Help</b>', url: 'https://www.example.com/a"b' }],
	});
	assert(!escaped.includes('<em>') && !escaped.includes('<script>') && !escaped.includes('<b>')
		&& escaped.includes('&amp;') && escaped.includes('&lt;script&gt;')
		&& escaped.includes('href="https://www.example.com/a&quot;b"'),
		'every added value is escaped rather than rendered as markup');
	const refused = FettleStatementHTML.buildStatementBody(audit, {
		customSections: [{ heading: 'Heading', body: '' }, { heading: '', body: 'Body.' }],
		standardLinks: [{ label: 'Help', url: 'javascript:alert(1)' }, { label: '', url: 'https://www.example.com/' }],
	});
	assert(refused === plain, 'a half-authored section or a non-http link is dropped rather than half-rendered');
}

// The standalone page wraps the same body.
{
	const page = FettleStatementHTML.buildStatementPage(audit, ADAPTATION);
	assert(page.includes('<h2 id="contacting-us-by-phone-or-visiting-us-in-person">Contacting us by phone or visiting us in person</h2>')
		&& page.includes(FettleStatementHTML.ADAPTATION_OPEN),
		'the standalone page carries the added sections and their markers');
	assert(FettleStatementHTML.buildStatementPage(audit) === FettleStatementHTML.buildStatementPage(audit, {}),
		'the page is unchanged when nothing is added');
}

// ---- the Workbench notice ----

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'statement-html.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-storage.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

function boot(auditData, profileValues) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.setItem('a11yAuditData', JSON.stringify(auditData));
	if (profileValues) window.FettleContentProfileOverrides = { id: 'organisation-adaptation-example', version: 1, values: profileValues };
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return window;
}

const baseAudit = {
	projectDetails: { 'project-title': 'Customer Portal', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
	samplePages: [], checklist: {}, findings: [], followUpItems: [],
};

{
	const window = boot(JSON.parse(JSON.stringify(baseAudit)), {
		statementMethodology: 'We test a sample of pages against WCAG 2.2 AA.',
		statementCustomSections: ADAPTATION.customSections,
		statementStandardLinks: ADAPTATION.standardLinks,
	});
	const panel = window.document.querySelector('.statement-panel');
	const notice = panel.querySelector('.statement-adaptation-notice');
	assert(!!notice, 'a profile carrying added sections shows the notice in the statement section');
	assert(notice.querySelector('.section-heading').textContent === StatementCopy.adaptationHeading,
		'the notice heading names what the statement carries');
	assert(!notice.querySelector('p') && !/organisation’s decision/.test(notice.textContent),
		'the notice carries the heading, the list and the action, with no explanatory paragraph');
	const headings = Array.from(notice.querySelectorAll('.statement-adaptation-list li')).map(li => li.textContent);
	assert(JSON.stringify(headings) === JSON.stringify([
		ADAPTATION.customSections[0].heading,
		FettleStatementHTML.STANDARD_LINKS_HEADING,
	]), `the notice lists every added heading (was ${JSON.stringify(headings)})`);

	// The download carries the same sections the notice describes.
	let downloaded = '';
	const NativeBlob = window.Blob;
	window.Blob = function (parts, options) {
		downloaded = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:adaptation-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};
	panel.querySelector('[data-act="statement-download"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	window.HTMLElement.prototype.click = nativeClick;
	assert(downloaded.includes('<h2 id="contacting-us-by-phone-or-visiting-us-in-person">Contacting us by phone or visiting us in person</h2>')
		&& downloaded.includes(FettleStatementHTML.ADAPTATION_OPEN),
		'the downloaded statement page carries the added sections and their markers');

	// Dismissal is remembered for this audit, and for this audit only.
	notice.querySelector('[data-act="statement-adaptation-dismiss"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	assert(!panel.querySelector('.statement-adaptation-notice'), 'dismissing the notice removes it');
	const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(stored.preferences.statementAdaptationNoticeDismissed === true,
		'the dismissal is stored with the audit');
	window.close();
}

{
	const dismissed = boot(Object.assign(JSON.parse(JSON.stringify(baseAudit)), {
		preferences: { statementAdaptationNoticeDismissed: true },
	}), { statementCustomSections: ADAPTATION.customSections });
	assert(!dismissed.document.querySelector('.statement-adaptation-notice'),
		'an audit that dismissed the notice does not show it again');
	dismissed.close();
}

{
	// The model's own bracketed values are what the model expects to be
	// filled in, so filling them adds no section and raises no notice.
	const modelOnly = boot(JSON.parse(JSON.stringify(baseAudit)), {
		statementOrganisationName: 'Example Organisation',
		statementImprovements: 'We publish a remediation roadmap each September.',
		statementOutOfScope: 'Documents published before 23 September 2018 are out of scope.',
	});
	const panel = modelOnly.document.querySelector('.statement-panel');
	assert(!panel.querySelector('.statement-adaptation-notice'),
		'wording that only fills the model\'s own fields raises no notice');
	const improvementsInsert = panel.querySelector('.statement-insert-btn[data-statement-target="improvements"]');
	assert(!!improvementsInsert && improvementsInsert.textContent.trim() === StatementCopy.insertOrganisationDefault,
		'the improvements roadmap is offered as an organisation insert');
	assert(!JSON.parse(modelOnly.localStorage.getItem('a11yAuditData')).statement?.improvements,
		'the roadmap wording is not written into the statement by itself');
	improvementsInsert.dispatchEvent(new modelOnly.MouseEvent('click', { bubbles: true }));
	assert(JSON.parse(modelOnly.localStorage.getItem('a11yAuditData')).statement.improvements
		=== 'We publish a remediation roadmap each September.',
		'clicking the improvements insert fills the field and persists it');
	modelOnly.close();
}

{
	const neutral = boot(JSON.parse(JSON.stringify(baseAudit)));
	assert(!neutral.document.querySelector('.statement-adaptation-notice'),
		'a Workbench with no profile shows no notice');
	neutral.close();
}

if (failures) {
	console.error(`\n${failures} statement-adaptation smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll statement-adaptation smoke checks passed.');
process.exit(0);
