// Focused smoke test for the accessibility-statement builder.
// Proves: the legally required model-statement sentences render exactly
// (commitment, enforcement, non-accessible content opener, preparation);
// the compliance sentence follows the chosen status and reason variant;
// each distinct problem description is listed once, with the WCAG criteria
// it fails nested beneath it as links in the report's convention; a
// description mapped to several criteria is not repeated; a criterion with
// no evidence keeps its own bracketed placeholder; a fully compliant statement omits the
// non-accessible content section; missing inputs render as bracketed
// placeholders, never as silently finished text; Project details values do
// not stand in for empty statement fields; and the standalone page wraps the
// same body.
//
// Run: node tests/js/smoke_statement_html.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const fs = require('fs');
const FettleStatementHTML = require(path.join(ROOT, 'app', 'statement-html.js'));
const { orderedIn } = require('./helpers/ordering.js');
const { completeAnswers } = require('./helpers/complete-checklist.js');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const audit = {
	projectDetails: { 'project-title': 'Customer Portal', 'project-url': 'https://portal.example.org', 'audit-date': '2026-07-01' },
	statement: {
		organisationName: 'Example Organisation',
		siteName: 'Customer Portal',
		scope: 'https://portal.example.org',
		complianceStatus: 'partially',
		reasonKind: 'non-compliances',
		email: 'digital.accessibility@example.org',
		phone: '01632 960000',
		preparedDate: '2026-07-20',
		reviewedDate: '2026-07-28',
		lastTestedDate: '2026-07-01',
		testedBy: 'the Example Organisation digital accessibility team',
	},
	findings: [
		{
			id: 1, section: 'p1-automated', tool: 'Auditpad Scanner',
			description: 'Images do not have a text alternative, so their content is not available to screen reader users.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		},
		{ id: 2, section: 'p1-automated', wcag: '1.4.11', description: 'Error messages fail contrast against the page background.' },
	],
	checklist: {
		'q-p2-error-contrast': { answer: 'no', reportText: 'Error messages fail contrast against the page background.' },
		'q-p2-focus-visible': { answer: 'yes' },
	},
};

const body = FettleStatementHTML.buildStatementBody(audit);

assert(body.includes('<h1>Accessibility statement for Customer Portal</h1>'), 'the title names the website');
assert(body.includes('This accessibility statement applies to https://portal.example.org.'), 'the scope line uses the statement scope');
assert(body.includes('Example Organisation is committed to making its website accessible, in accordance with the Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018.'),
	'the legally required commitment sentence renders exactly');
assert(body.includes('The Equality and Human Rights Commission (EHRC) is responsible for enforcing the Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 (the ‘accessibility regulations’). If you’re not happy with how we respond to your complaint, <a href="https://www.equalityadvisoryservice.com/" rel="external">contact the Equality Advisory and Support Service (EASS)</a>.'),
	'the enforcement paragraph renders exactly with the EASS link');
assert(body.includes('The website has been tested against the Web Content Accessibility Guidelines (WCAG) 2.2 AA standard.'),
	'the compliance section opens with the tested-against sentence');
assert(body.includes('This website is partially compliant with the <a href="https://www.w3.org/TR/WCAG22/">Web Content Accessibility Guidelines version 2.2</a> AA standard, due to the non-compliances listed below.'),
	'the partially compliant sentence renders exactly with the WCAG link');
assert(body.includes('<p>The content listed below is non-accessible for the following reasons.</p>')
	&& !body.includes('for the following reasons:'),
	'the legally required non-accessible content opener renders exactly');
assert(body.includes('<li>Images do not have a text alternative, so their content is not available to screen reader users.\n<ul>\n<li><a href="https://www.w3.org/TR/WCAG22/#non-text-content">WCAG 2.2 1.1.1 Non-text Content</a></li>\n</ul>\n</li>'),
	'an automated finding is listed once with its criterion nested beneath it as a link');
assert(body.includes('<li>Error messages fail contrast against the page background.\n<ul>\n<li><a href="https://www.w3.org/TR/WCAG22/#contrast-minimum">WCAG 2.2 1.4.3 Contrast (Minimum)</a></li>\n<li><a href="https://www.w3.org/TR/WCAG22/#non-text-contrast">WCAG 2.2 1.4.11 Non-text Contrast</a></li>\n</ul>\n</li>'),
	'a description failing two criteria is written once, with both criteria nested beneath it');
assert(body.split('Error messages fail contrast against the page background.').length === 2,
	'a description mapped to several criteria is never repeated');
assert(orderedIn(body, '>WCAG 2.2 1.1.1 ', '>WCAG 2.2 1.4.3 '),
	'non-compliance items sort in criterion order');
assert(!body.includes('This fails WCAG 2.2 success criterion'),
	'the flat one-paragraph-per-criterion convention is gone');
assert(!body.includes('page 1') && !/\bpage\s+\d/i.test(body),
	'the statement carries no page references');

// A failing criterion with nothing written yet still asks for a description.
{
	const undescribed = FettleStatementHTML.buildStatementBody({
		...audit,
		findings: [],
		checklist: { 'q-p2-error-contrast': { answer: 'no', reportText: '' }, 'q-p3-resize-200': { answer: 'no' } },
	});
	// An undescribed issue prints a bracketed placeholder in place of its description.
	const placeholder = (undescribed.match(/<li>(\[[^\]<]+\])\n<ul>/) || [])[1] || '';
	assert(!!placeholder && undescribed.includes(`<li>${placeholder}\n<ul>\n<li><a href="https://www.w3.org/TR/WCAG22/#contrast-minimum">WCAG 2.2 1.4.3 Contrast (Minimum)</a></li>\n</ul>\n</li>`),
		'a criterion with no evidence keeps its own bracketed placeholder and its own criterion');
	assert(undescribed.split(placeholder).length === 3,
		'two undescribed criteria are not merged into one problem');
}

// The link convention is the report's, read from the shared contract rather
// than restated in the statement builder.
{
	const wcag = require(path.join(ROOT, 'app', 'report-content-contract.js')).contract.automated.wcag;
	assert(body.includes(`href="${wcag.baseUrl}#non-text-content"`),
		'criterion links use the contract\'s guidelines base URL');
	assert(wcag.anchorStripCharacters.includes('(') && body.includes('#contrast-minimum'),
		'the contract\'s anchor strip characters shape the criterion anchor');
}

// The display text and the anchor are the shared Workbench utilities' own, not
// a second implementation kept in step by hand.
{
	const source = require('fs').readFileSync(path.join(ROOT, 'app', 'statement-html.js'), 'utf8');
	const Utils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
	const wcag = require(path.join(ROOT, 'app', 'report-content-contract.js')).contract.automated.wcag;
	const criterion = { wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' };
	assert(/WorkbenchUtils\.wcagDisplayText\(/.test(source) && /WorkbenchUtils\.wcagUrlForCriterion\(/.test(source),
		'the statement builder calls the shared criterion display and URL helpers');
	assert(!/anchorStripCharacters\.includes\(/.test(source),
		'the statement builder keeps no anchor-building copy of its own');
	const short = FettleStatementHTML.buildStatementBody(audit, { statementTemplate: { criterionForm: 'short' } });
	assert(short.includes(`<a href="${Utils.wcagUrlForCriterion(criterion, wcag)}">${Utils.wcagDisplayText(criterion)}</a>`),
		'an organisation that chooses the short form gets exactly what the shared helpers return');
}
assert(body.includes('<h3>Disproportionate burden</h3>') && body.includes('<h3>Content that’s not within the scope of the accessibility regulations</h3>'),
	'the legally required subsection headings render');
assert(body.includes('This statement was prepared on 20 July 2026. It was last reviewed on 28 July 2026.'),
	'the preparation sentence renders exactly with display dates');
assert(body.includes('This website was last tested on 1 July 2026 against the WCAG 2.2 AA standard.'),
	'the last-tested sentence uses the statement date');
assert(body.includes('The test was carried out by the Example Organisation digital accessibility team.'),
	'the tested-by sentence renders');
assert(body.includes('email digital.accessibility@example.org') && body.includes('call 01632 960000'),
	'the statement contacts render in the feedback section');
assert(body.includes('<p>We know some parts of this website are not fully accessible:</p>\n<ul>\n<li>[Describe each thing people cannot do on the website, based on the audit.]</li>\n</ul>'),
	'an unwritten how-accessible list renders the fixed lead-in and one bracketed placeholder bullet');
assert(body.includes('We’ll consider your request and get back to you in [number] days.'),
	'an unwritten response time keeps the model\'s bracketed placeholder');
assert(!body.includes('How we tested this website'), 'the statement has no testing-method section of its own');

const fully = FettleStatementHTML.buildStatementBody({
	...audit,
	statement: { ...audit.statement, complianceStatus: 'fully' },
	findings: [],
	...completeAnswers(),
});
assert(fully.includes('This website is fully compliant with the <a href="https://www.w3.org/TR/WCAG22/">Web Content Accessibility Guidelines version 2.2</a> AA standard.'),
	'the fully compliant sentence renders exactly as the model words it');
assert(!fully.includes('How accessible this website is') && !fully.includes('We know some parts of this website are not fully accessible:'),
	'a fully compliant statement with nothing written omits the how-accessible section');
assert(FettleStatementHTML.buildStatementBody({
	...audit,
	statement: { ...audit.statement, complianceStatus: 'fully', howAccessible: 'the site map is hard to use at high zoom' },
	findings: [],
	...completeAnswers(),
}).includes('<li>the site map is hard to use at high zoom</li>'),
	'a fully compliant statement still prints a how-accessible list the auditor wrote');

// The optional wording: each block prints where the model places it, and
// nothing prints for a block left empty.
{
	const written = FettleStatementHTML.buildStatementBody({
		...audit,
		statement: {
			...audit.statement,
			howAccessible: 'some images do not have a text description\n\n  some error messages are hard to read  \n',
			otherContact: 'write to the Digital Team, Example Organisation',
			responseDays: '10',
			outOfScope: 'Documents published before 23 September 2018.',
			userContent: 'Members can add their own images to forum posts.\n\nSome of that content may not be fully accessible.',
			improvements: 'We are fixing the issues listed above.',
			assurance: 'We test the portal each year.',
			methodology: 'We tested a sample of 12 pages.\n\nEach page was checked with an automated tool and by hand.',
			criteriaExclusions: { 'finding:2': ['1.4.11'] },
			issuePlans: {
				'finding:1': { plannedFix: 'the end of term (July 2027)', controlledBy: 'supplier' },
				'check:q-p2-error-contrast': { plannedFix: 'March 2027', sentence: 'We plan to darken every error message by March 2027.' },
			},
		},
	});
	assert(written.includes('<ul>\n<li>some images do not have a text description</li>\n<li>some error messages are hard to read</li>\n</ul>'),
		'each line of the how-accessible field that holds text is one bullet, with blank lines dropped');
	assert(orderedIn(written, 'call 01632 960000', '<li>write to the Digital Team, Example Organisation</li>', 'get back to you in 10 days.'),
		'the other contact line closes the contact list and the response time fills the request sentence');
	assert(!body.includes('write to'), 'no other-contact bullet is printed when none is written');
	assert(orderedIn(written, '<h3>Content that’s not within the scope of the accessibility regulations</h3>', '<p>Documents published before 23 September 2018.</p>',
		'<p>Members can add their own images to forum posts.</p>', '<p>Some of that content may not be fully accessible.</p>', '<h2 id="what-were-doing-to-improve-accessibility">What we’re doing to improve accessibility</h2>'),
		'the note about users\' content follows the out-of-scope claim inside the same subsection');
	const onlyUsers = FettleStatementHTML.buildStatementBody({ ...audit, statement: { ...audit.statement, userContent: 'Members can add their own images.' } });
	assert(!onlyUsers.includes('[List content that is out of scope'), 'a written note about users\' content stands in for the out-of-scope placeholder');
	assert(orderedIn(written, '<p>We are fixing the issues listed above.</p>', '<p>We test the portal each year.</p>', '<h2 id="preparation-of-this-accessibility-statement">Preparation of this accessibility statement</h2>'),
		'the standing assurance follows the improvements wording');
	assert(orderedIn(written, '<h2 id="preparation-of-this-accessibility-statement">Preparation of this accessibility statement</h2>', 'The test was carried out by', '<p>We tested a sample of 12 pages.</p>',
		'<p>Each page was checked with an automated tool and by hand.</p>') && !written.includes('How we tested this website'),
		'the testing method follows the fixed preparation sentences inside the Preparation section, a paragraph to each block');
	assert(written.includes('Images do not have a text alternative, so their content is not available to screen reader users. We plan to fix this by the end of term (July 2027). This fix depends on our supplier.'),
		'a planned fix prints beneath its issue with the date exactly as typed, and says when a supplier controls it');
	assert(written.includes('Error messages fail contrast against the page background. We plan to darken every error message by March 2027.')
		&& !written.includes('We plan to fix this by March 2027.'),
		'a sentence the auditor wrote for the plan is printed in place of the standard one');
	assert(written.includes('#contrast-minimum') && !written.includes('#non-text-contrast'),
		'a criterion unticked for an issue is left out of the list beneath it');
	assert(!body.includes('We plan to'), 'nothing about a fix prints for an issue with no plan recorded');
}
assert(!fully.includes('Non-accessible content'), 'a fully compliant statement omits the non-accessible content section');

const notCompliant = FettleStatementHTML.buildStatementBody({
	...audit,
	statement: { ...audit.statement, complianceStatus: 'not', reasonKind: 'both' },
});
assert(notCompliant.includes('This website is not compliant with the') && notCompliant.includes('AA standard. The non-compliances and exemptions are listed below.'),
	'the not compliant sentence renders with the combined reason variant');

const page = FettleStatementHTML.buildStatementPage(audit);
assert(page.startsWith('<!DOCTYPE html>') && page.includes('lang="en-GB"') && page.includes('<h1>Accessibility statement for Customer Portal</h1>'),
	'the standalone page wraps the same body');

const empty = FettleStatementHTML.buildStatementBody({});
assert(empty.includes('[Name of organisation] is committed to making its website accessible'),
	'an empty audit still renders the required skeleton with placeholders');

// Project details reach the statement only through the auditor's explicit
// insert in the Workbench, so an unfilled statement field stays a bracketed
// placeholder here however complete the project details are.
{
	const projectOnly = {
		projectDetails: { 'project-title': 'Customer Portal', 'project-url': 'https://portal.example.org', 'audit-date': '2026-07-01' },
		statement: { organisationName: 'Example Organisation', complianceStatus: 'partially', reasonKind: 'non-compliances' },
	};
	const projectOnlyBody = FettleStatementHTML.buildStatementBody(projectOnly);
	assert(projectOnlyBody.includes('<h1>Accessibility statement for [website name]</h1>')
		&& !projectOnlyBody.includes('Customer Portal'),
		'an empty website name stays a placeholder rather than taking the project title');
	assert(projectOnlyBody.includes('This accessibility statement applies to [scope of statement, for example, website or domain to which the statement applies].')
		&& !projectOnlyBody.includes('portal.example.org'),
		'an empty scope stays a placeholder rather than taking the project URL');
	assert(projectOnlyBody.includes('This website was last tested on [date] against the WCAG 2.2 AA standard.')
		&& !projectOnlyBody.includes('1 July 2026'),
		'an empty last-tested date stays a placeholder rather than taking the audit date');
	assert(FettleStatementHTML.buildStatementPage(projectOnly).includes('<title>Accessibility statement for Customer Portal</title>'),
		'the page title still names the project so the downloaded file is identifiable');
}

// The changelog renders at the bottom for retest audits, newest entry
// first, in the plain dated-entry style of published statements.
assert(!body.includes('Changes to this statement'), 'a statement without retest history has no changelog section');
const retestBody = FettleStatementHTML.buildStatementBody({
	...audit,
	retest: {
		baseFailingCriteria: [
			{ criterion: '1.4.3', name: '1.4.3 Contrast (Minimum)' },
			{ criterion: '2.4.7', name: '2.4.7 Focus Visible' },
		],
	},
	statement: {
		...audit.statement,
		changelog: [{ date: '2025-06-12', fixed: [], newlyFailing: [{ criterion: '1.4.3' }], stillFailing: 1 }],
	},
});
assert(/<h2 id="changes-to-this-statement">[^<]+<\/h2>/.test(retestBody), 'a retest statement gains the changelog section at the bottom');
assert(orderedIn(retestBody, 'Preparation of this accessibility statement', 'id="changes-to-this-statement"'),
	'the changelog sits below the preparation section');
assert(retestBody.includes('<h3>28 July 2026</h3>') && retestBody.includes('<h3>12 June 2025</h3>')
	&& orderedIn(retestBody, '<h3>28 July 2026</h3>', '<h3>12 June 2025</h3>'),
	'entries are dated and the newest renders first');
const entrySentences = entry => FettleStatementHTML.changelogEntrySentences(entry);
assert(retestBody.split(entrySentences({})[0]).length === 3,
	'each entry opens with the re-test sentence');
assert(retestBody.includes(entrySentences({ fixed: [{ name: '2.4.7 Focus Visible' }] })[1]),
	"this retest's entry names the fixed criteria");
assert(retestBody.includes(entrySentences({ newlyFailing: [{ name: '1.1.1 Non-text Content' }, { name: '1.4.11 Non-text Contrast' }] })[2]),
	"this retest's entry names the newly failing criteria");
assert(retestBody.includes(entrySentences({ stillFailing: 1 })[3]),
	'the still-failing count renders with singular grammar');
assert(retestBody.includes(entrySentences({})[1])
	&& retestBody.includes(entrySentences({ newlyFailing: [{ name: '1.4.3 Contrast (Minimum)' }] })[2]),
	'the frozen earlier entry renders its own record');

// Escaping has one home: the shared Workbench helper, which also escapes
// the apostrophe. The published statement must not carry a weaker copy.
const apostropheBody = FettleStatementHTML.buildStatementBody({
	...audit,
	statement: { ...audit.statement, organisationName: "King's Market" },
});
assert(apostropheBody.includes('King&#39;s Market') && !apostropheBody.includes("King's Market"),
	'an apostrophe in a statement value renders as &#39; through the shared helper');
const statementSource = fs.readFileSync(path.join(ROOT, 'app', 'statement-html.js'), 'utf8');
assert(!/function escapeHtml/.test(statementSource) && statementSource.includes('WorkbenchUtils.escapeHtml'),
	'statement-html.js defines no escapeHtml of its own and delegates to WorkbenchUtils');

// A section heading's id is what a link names (…#enforcement-procedure), so
// each must be unique in the page whatever headings an organisation adds.
{
	const linkedBody = FettleStatementHTML.buildStatementBody(audit, { customSections: [
		{ heading: 'Enforcement procedure', body: 'A second section with a heading the statement already has.' },
		{ heading: 'Cysylltu â ni', body: 'A heading with an accented letter.' },
		{ heading: 'お問い合わせ', body: 'A heading with no Latin letters.' },
		{ heading: '日本語', body: 'A second heading with no Latin letters.' },
	] });
	const headingIds = [...linkedBody.matchAll(/<h2 id="([^"]*)">/g)].map(match => match[1]);
	assert(headingIds.length === (linkedBody.match(/<h2[ >]/g) || []).length && new Set(headingIds).size === headingIds.length,
		'every section heading carries an id, and no two share one');
	assert(['enforcement-procedure', 'enforcement-procedure-2', 'cysylltu-a-ni', 'section', 'section-2'].every(id => headingIds.includes(id)),
		'a repeated heading gains a number, an accent is dropped, and a heading with no Latin letters still gets an id');
}

// Active question packs shape which criteria failing answers list.
{
	const Bank = require(path.join(ROOT, 'app', 'question-bank.js'));
	const packAudit = {
		statement: { complianceStatus: 'partially', reasonKind: 'non-compliances' },
		checklist: { 'q-pack-only': { answer: 'no', reportText: 'Custom pack check failed.' } },
		findings: [],
	};
	const customSet = {
		checklistConfig: Object.assign({}, Bank.checklistConfig, {
			'p1-visual': Bank.checklistConfig['p1-visual'].concat([{
				id: 'q-pack-only',
				heading: 'Pack check',
				text: 'Does the custom pack check pass?',
				failOn: 'no',
			}]),
		}),
		questionCriteriaMap: Object.assign({}, Bank.questionCriteriaMap, {
			'q-pack-only': ['2.4.7'],
		}),
		criterionQuestionMap: Object.assign({}, Bank.criterionQuestionMap),
	};
	const withPack = FettleStatementHTML.buildStatementBody(packAudit, { questionSet: customSet });
	const withoutPack = FettleStatementHTML.buildStatementBody(packAudit);
	assert(withPack.includes('Custom pack check failed.') && withPack.includes('2.4.7') && !withoutPack.includes('Custom pack check failed.'),
		'buildStatementBody forwards options.questionSet to statement-data derivation');
}

if (failures) {
	console.error(`${failures} statement-html smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll statement-html smoke checks passed.');
process.exit(0);
