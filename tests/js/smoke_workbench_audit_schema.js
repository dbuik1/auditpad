// Focused smoke test for the versioned Auditpad Workbench whole-audit contract,
// and for the producer identity every export carries.
// Run: node tests/js/smoke_workbench_audit_schema.js
process.on('uncaughtException', error => { console.error('UNCAUGHT:', error && error.stack || error); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const AuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
const Utils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
const ImportCopy = require(path.join(ROOT, 'app', 'workbench-copy.js')).auditImport;
const FileCopy = require(path.join(ROOT, 'app', 'workbench-file-kind.js')).COPY;
const { openFile, appDialog } = require('./helpers/open-file.js');
const declaredVersions = JSON.parse(fs.readFileSync(path.join(ROOT, 'distribution', 'versions.json'), 'utf8'));
const schemaContract = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'fettle-workbench-audit-v1.schema.json'), 'utf8'));
const { JSDOM, VirtualConsole } = require('jsdom');

let failures = 0;
function assert(condition, message) {
	if (condition) console.log('  OK ' + message);
	else { console.error('  FAIL ' + message); failures++; }
}

const legacy = {
	projectDetails: { 'project-title': 'Legacy audit', browsers: [] },
	checklist: { q1: { answer: 'yes', reportText: 'Preserve this text.' } },
	samplePages: [],
	findings: [],
	customExtension: { keep: true },
};

console.log('Whole-audit schema contract');
assert(schemaContract.properties.schema.const === AuditSchema.SCHEMA
	&& Array.isArray(schemaContract.properties.schemaVersion.enum)
	&& schemaContract.properties.schemaVersion.enum.includes(AuditSchema.CURRENT_VERSION)
	&& Math.max(...schemaContract.properties.schemaVersion.enum) === AuditSchema.CURRENT_VERSION,
	'the published JSON Schema and runtime validator identify the same contract');
assert(schemaContract.properties.scannerReviewItems.type === 'array' && schemaContract.properties.reportReadinessOptions.type === 'object' && schemaContract.properties.reportReadiness.type === 'object', 'the published schema declares Scanner reviews, readiness choices and generated readiness metadata');
const legacySnapshot = JSON.stringify(legacy);
const adapted = AuditSchema.read(legacy);
assert(adapted.ok && adapted.legacy && adapted.sourceVersion === 0, 'an unversioned legacy audit uses the explicit legacy adapter');
assert(JSON.stringify(legacy) === legacySnapshot, 'validation and legacy adaptation do not mutate the source document');
assert(adapted.auditData.customExtension.keep && adapted.auditData.checklist.q1.reportText === 'Preserve this text.', 'legacy adaptation preserves recognised and additive audit data');

// The credential deny-list is data, pinned as a literal: a name dropped
// from the schema's list fails here rather than shortening a loop that
// iterates the list itself. Every name is also proved stripped from a
// document that carries it as a field.
console.log('\nCredential deny-list');
const EXPECTED_CREDENTIAL_KEYS = [
	'apiKey', 'api_key', 'aiApiKey', 'authorization', 'Authorization',
	'aiConfig', 'a11yAiSettings', 'fettleAiConfig', 'a11yAiKey',
	// Feedback on AI results, under each product's name for where it is
	// kept: audit content of its own, which no audit document may carry.
	'aiFeedback', 'a11yAiFeedback',
];
assert(JSON.stringify(Array.from(AuditSchema.CREDENTIAL_KEYS)) === JSON.stringify(EXPECTED_CREDENTIAL_KEYS),
	'the credential deny-list is exactly the expected set, a11yAiKey and both feedback names included: ' + JSON.stringify(AuditSchema.CREDENTIAL_KEYS));
{
	const carrying = AuditSchema.create(JSON.parse(JSON.stringify({ ...legacy, aiFeedback: [{ id: 'fb-1' }], preferences: { a11yAiFeedback: [{ id: 'fb-2' }], keep: true } })));
	assert(!('aiFeedback' in carrying) && !('a11yAiFeedback' in carrying.preferences) && carrying.preferences.keep === true
		&& JSON.stringify(carrying.strippedCredentialPaths) === JSON.stringify(['aiFeedback', 'preferences.a11yAiFeedback']),
		'feedback on AI results is stripped from a whole-audit document, top level and nested, and the rest is kept');
}
const credentialFixture = { ...legacy, a11yAiKey: 'sk-not-a-real-key-0000', preferences: { a11yAiKey: 'sk-not-a-real-key-0000', keep: true } };
const strippedFixture = AuditSchema.create(JSON.parse(JSON.stringify(credentialFixture)));
assert(!('a11yAiKey' in strippedFixture) && !('a11yAiKey' in strippedFixture.preferences)
	&& strippedFixture.preferences.keep === true
	&& !JSON.stringify(strippedFixture).includes('sk-not-a-real-key-0000'),
	'a document carrying a11yAiKey as a field, at the root and nested, leaves create() without it');
assert(!JSON.stringify(AuditSchema.withoutCredentials(credentialFixture).data).includes('a11yAiKey'),
	'the direct-serialisation strip drops a11yAiKey too');
EXPECTED_CREDENTIAL_KEYS.forEach(name => {
	const stripped = AuditSchema.create({ ...legacy, [name]: 'x', nested: { [name]: 'x' } });
	assert(!(name in stripped) && !(name in stripped.nested), `a field named ${name} is stripped at the root and nested`);
});

// Which summary issues have had a paragraph drafted is kept as an object
// keyed by queue entry, and carried through a save and a reload.
{
	const drafts = { 'criterion:q1': { fingerprint: 'fai1:abc', outcome: 'inserted', at: '2026-10-13T09:00:00.000Z' } };
	const withDrafts = AuditSchema.create({ ...legacy, aiSummaryDrafts: drafts });
	const readBack = AuditSchema.read(withDrafts);
	assert(schemaContract.properties.aiSummaryDrafts.type === 'object' && readBack.ok
		&& readBack.auditData.aiSummaryDrafts['criterion:q1'].outcome === 'inserted' && withDrafts.schemaVersion === 1,
		'drafted summary paragraphs are recorded as an object, published in the schema, and read back without a version change');
	assert(!AuditSchema.validateSource({ ...withDrafts, aiSummaryDrafts: [] }).ok,
		'a list in place of the drafted summary record is refused');
}

const current = AuditSchema.create(legacy, { exportedAt: '2026-07-23T12:00:00.000Z' });
assert(current.schema === 'fettle-workbench-audit' && current.schemaVersion === 1, 'a plain audit document stamps schema version 1');
assert(AuditSchema.read(current).ok, 'the current whole-audit schema validates');

// Version 2 is stamped only when a document carries the fields it added,
// so plain audits stay readable by older Workbenches while statement or
// review-feedback work is refused whole by an older reader.
const withStatement = AuditSchema.create({ ...legacy, statement: { organisationName: 'Example Organisation' } });
assert(withStatement.schemaVersion === 2 && AuditSchema.read(withStatement).ok,
	'statement inputs stamp schema version 2 and the reader accepts it');
const withFeedback = AuditSchema.create({ ...legacy, reviewFeedback: [{ id: 'comment-0', author: 'Reviewer', text: 'Check this.' }] });
assert(withFeedback.schemaVersion === 2 && AuditSchema.read(withFeedback).ok,
	'review feedback stamps schema version 2 and the reader accepts it');
const readBack = AuditSchema.read(withFeedback);
assert(readBack.auditData.reviewFeedback.length === 1 && readBack.auditData.reviewFeedback[0].author === 'Reviewer',
	'version-2 fields round-trip through the reader');
const emptyStatement = AuditSchema.create({ ...legacy, statement: { organisationName: '' } });
assert(emptyStatement.schemaVersion === 1, 'an empty statement object does not force version 2');

// Per-finding severity is an optional field inside the existing findings
// list, not a layer of its own, so it round-trips without moving the
// version an audit stamps.
const withSeverity = AuditSchema.create({
	...legacy,
	findings: [
		{ id: 1, section: 'p1-automated', description: 'A control had no accessible name.', severity: 'critical' },
		{ id: 2, section: 'p1-automated', description: 'A heading level was skipped.' },
	],
});
assert(withSeverity.schemaVersion === 1, 'a severity-carrying audit still stamps schema version 1');
const readSeverity = AuditSchema.read(withSeverity);
assert(readSeverity.ok && readSeverity.auditData.findings[0].severity === 'critical',
	'a recorded severity round-trips through the reader');
assert(!('severity' in readSeverity.auditData.findings[1]),
	'a finding saved without a severity round-trips with no severity field');

// Files written by other tools number their pages and quote their finding
// ids. Reading one changes both to the forms the Workbench compares, so
// every reference has to move with them.
{
	const read = AuditSchema.read({
		...legacy,
		projectDetails: { ...legacy.projectDetails, environment: { browsers: [{ name: 'Firefox', version: '140' }] } },
		samplePages: [{ id: 7, name: 'Home' }],
		checklist: { q1: { answer: 'no', pages: [7] } },
		findings: [
			{ id: '7', section: 'p1-automated', description: 'A control had no accessible name.', pages: [7] },
			{ id: 'abc', section: 'p1-automated', description: 'A heading level was skipped.', pages: [7] },
		],
		statement: { issuePlans: { 'finding:7': { plannedFix: 'June 2027' }, 'finding:abc': { plannedFix: 'July 2027' } } },
	});
	const audit = read.auditData;
	assert(read.ok && audit.projectDetails.environment.browsers[0].name === 'Firefox',
		'the recorded test environment survives a read');
	assert(audit.samplePages[0].id === '7' && audit.checklist.q1.pages[0] === '7'
		&& audit.findings.every(finding => finding.pages[0] === '7'),
		'answers and findings still point at a page whose id was a number');
	assert(audit.findings[0].id === 7 && audit.statement.issuePlans['finding:7'].plannedFix === 'June 2027',
		'a finding id written as text keeps its number and its plan');
	assert(audit.findings[1].id === 8 && audit.statement.issuePlans['finding:8'].plannedFix === 'July 2027'
		&& !('finding:abc' in audit.statement.issuePlans),
		'a finding given a new number takes its plan with it');
}
{
	const audit = AuditSchema.read({
		...legacy,
		samplePages: [{ id: 7, name: 'Home' }],
		findings: [
			{ id: 'abc', section: 'p1-automated', description: 'A heading level was skipped.', pages: [7] },
			{ id: '0', section: 'p1-automated', description: 'A control had no accessible name.', pages: [7] },
		],
		aiProvenance: { 'statementIssue:finding:abc': { status: 'ai' } },
		// Finding 4 was removed, and its plan was left behind.
		statement: { issuePlans: { 'finding:abc': { plannedFix: 'July 2027' }, 'finding:4': { plannedFix: 'May 2026' } } },
		retest: { baseSamplePageIds: [7], baseIssues: { checks: [], findings: [{ findingId: 'abc', title: 'A heading level was skipped.' }] } },
	}).auditData;
	assert(audit.retest.baseSamplePageIds[0] === audit.samplePages[0].id,
		'a retest still recognises the pages carried over from last year');
	assert(audit.findings[0].id === 5 && audit.retest.baseIssues.findings[0].findingId === 5,
		'last year\u2019s record of a finding follows it to its new number');
	assert(audit.aiProvenance['statementIssue:finding:5'].status === 'ai',
		'the record that AI drafted a finding\u2019s wording follows it to its new number');
	assert(audit.statement.issuePlans['finding:5'].plannedFix === 'July 2027' && audit.statement.issuePlans['finding:4'].plannedFix === 'May 2026',
		'a plan left behind by a removed finding never attaches to another');
	assert(audit.findings[1].id === 6, 'a finding numbered zero gets a number the interface can open');
}
{
	// Edit and Delete find a finding by its id, so two rows sharing one would
	// both change or go together.
	const audit = AuditSchema.read({
		...legacy,
		samplePages: [{ id: 7, name: 'Home' }],
		findings: ['First', 'Second', 'Third'].map((description, index) => (
			{ id: index === 1 ? 9 : 7, section: 'p1-automated', description, pages: [7] })),
		statement: { issuePlans: { 'finding:7': { plannedFix: 'June 2027' } } },
	}).auditData;
	assert(audit.findings.map(finding => `${finding.id} ${finding.description}`).join() === '7 First,9 Second,10 Third',
		'a finding that repeats another\u2019s number gets its own, and the order stays');
	assert(audit.statement.issuePlans['finding:7'].plannedFix === 'June 2027' && Object.keys(audit.statement.issuePlans).length === 1,
		'a plan for a repeated number stays with the first finding');
}

// A follow-up action's stable id is the same kind of additive field: anything
// held against a follow-up action keys on it, so an export has to carry it back
// unchanged, and an audit exported before the ids existed still reads.
const withActionIds = AuditSchema.create({
	...legacy,
	followUpItems: [
		{ id: 'fu-1', text: 'Give every image a text alternative.', pages: [], sourceRecommendations: [] },
		{ id: 'fu-2', text: 'Label the fields on the contact form.', pages: [], sourceRecommendations: [] },
	],
});
assert(withActionIds.schemaVersion === 1, 'an audit whose follow-up actions carry ids still stamps schema version 1');
const readActionIds = AuditSchema.read(withActionIds);
assert(readActionIds.ok && readActionIds.auditData.followUpItems.map(item => item.id).join(',') === 'fu-1,fu-2',
	'action-point ids round-trip through the reader unchanged');
assert(schemaContract.properties.followUpItems.items.type === 'object'
	&& schemaContract.properties.followUpItems.items.additionalProperties !== false,
	'the published schema names no closed set of action-point fields, so the id is additive');
const withoutActionIds = AuditSchema.read(AuditSchema.create({
	...legacy,
	followUpItems: [{ text: 'Give every image a text alternative.', pages: [] }],
}));
assert(withoutActionIds.ok && !('id' in withoutActionIds.auditData.followUpItems[0]),
	'an audit exported before the ids existed still reads, and gains no id in the reader');

// The wording a statement override was written against rides inside the
// statement object, which already moves an audit to version 2 on its own.
const withIssueSources = AuditSchema.create({
	...legacy,
	statement: {
		organisationName: 'Example Organisation',
		issueDescriptions: { 'check:q1': 'Some pages have no headings.' },
		issueDescriptionSources: { 'check:q1': 'Preserve this text.' },
	},
});
assert(withIssueSources.schemaVersion === 2, 'a statement carrying per-issue wording stamps version 2 as any statement does');
const readIssueSources = AuditSchema.read(withIssueSources);
assert(readIssueSources.ok
	&& readIssueSources.auditData.statement.issueDescriptionSources['check:q1'] === 'Preserve this text.',
	'the wording an override answers round-trips with it');

// The criteria unticked for an issue, its planned fix and the statement's
// added wording fields ride inside the same object and move no version.
const statementExtras = {
	criteriaExclusions: { 'check:q1': ['1.4.11'] },
	issuePlans: { 'check:q1': { plannedFix: 'the end of March 2027', controlledBy: 'supplier', sentence: 'We plan to fix this by the end of March 2027.' } },
	otherContact: 'write to the Digital Team',
	responseDays: '10',
	methodology: 'We tested a sample of pages.',
	userContent: 'People who use the forum can add their own images.',
	assurance: 'We test the website every year.',
};
const withStatementExtras = AuditSchema.create({ ...legacy, statement: { organisationName: 'Example Organisation', ...statementExtras } });
assert(withStatementExtras.schemaVersion === 2, 'a statement carrying unticked criteria and planned fixes stays on version 2');
const readStatementExtras = AuditSchema.read(withStatementExtras);
assert(readStatementExtras.ok && Object.keys(statementExtras).every(key =>
	JSON.stringify(readStatementExtras.auditData.statement[key]) === JSON.stringify(statementExtras[key])),
	'unticked criteria, planned fixes and the added statement wording round-trip through the reader unchanged');

// Version 3 is stamped only when a document carries the retest's
// provenance layer, following the same conditional-stamping discipline.
const withRetest = AuditSchema.create({ ...legacy, retest: {
	baseFileName: 'last-year.json',
	baseExportedAt: '2025-07-01T09:00:00.000Z',
	baseAuditDate: '2025-06-12',
	startedAt: '2026-07-01T09:00:00.000Z',
	baseFailingCriteria: [{ criterion: '1.4.10', name: '1.4.10 Reflow' }],
} });
assert(withRetest.schemaVersion === 3 && AuditSchema.read(withRetest).ok,
	'retest provenance stamps schema version 3 and the reader accepts it');
const retestBack = AuditSchema.read(withRetest);
assert(retestBack.auditData.retest.baseFileName === 'last-year.json'
	&& retestBack.auditData.retest.baseFailingCriteria[0].criterion === '1.4.10',
	'version-3 provenance round-trips through the reader');
const emptyRetest = AuditSchema.create({ ...legacy, retest: {} });
assert(emptyRetest.schemaVersion === 1, 'an empty retest object does not force version 3');

// Version 4 is stamped only when a checklist record carries a "Could not
// test" answer or a combination not tested: an older reader would print
// either as a pass, so it must refuse the document instead.
const withNotTested = AuditSchema.create({ ...legacy, checklist: {
	'q-p2-error-identification': { answer: 'untested', untestedReason: 'No test environment was available.' },
} });
assert(withNotTested.schemaVersion === 4, 'a "Could not test" answer stamps schema version 4');
const notTestedBack = AuditSchema.read(withNotTested);
assert(notTestedBack.ok && notTestedBack.auditData.checklist['q-p2-error-identification'].answer === 'untested'
	&& notTestedBack.auditData.checklist['q-p2-error-identification'].untestedReason === 'No test environment was available.',
	'the answer and its reason round-trip through the reader');
const withGap = AuditSchema.create({ ...legacy, checklist: {
	'q-p2-spellcheck': { answer: 'yes', untestedCombinations: [{ browser: 'Firefox', assistiveTech: '', reason: 'Spellcheck did not run.' }] },
} });
assert(withGap.schemaVersion === 4, 'a combination not tested on a passing check stamps schema version 4');
assert(AuditSchema.read(withGap).auditData.checklist['q-p2-spellcheck'].untestedCombinations[0].browser === 'Firefox',
	'the combination round-trips through the reader');
assert(AuditSchema.create({ ...legacy, checklist: { 'q-p2-spellcheck': { answer: 'yes', untestedCombinations: [] } } }).schemaVersion === 1,
	'an empty combination list does not force version 4');
const retestCarry = AuditSchema.create({ ...legacy, retest: {
	baseFileName: 'last-year.json',
	baseNotTested: [{ questionId: 'q-p2-error-identification', reason: 'No test environment was available.' }],
	baseCombinationGaps: [{ questionId: 'q-p2-spellcheck', browser: 'Firefox', assistiveTech: '', reason: 'Spellcheck did not run.' }],
} });
assert(retestCarry.schemaVersion === 3 && AuditSchema.read(retestCarry).auditData.retest.baseNotTested[0].questionId === 'q-p2-error-identification',
	'last year\'s checks not tested travel in the version-3 retest layer');

// Version 5 is stamped only when the document carries the WCAG-EM method
// record: an older reader would drop the random sample and the processes.
const withRandom = AuditSchema.create({ ...legacy, samplePages: [{ id: 'p1', name: 'Home', url: '' }, { id: 'p2', name: 'Random page', url: '', selection: 'random' }] });
assert(withRandom.schemaVersion === 5 && AuditSchema.read(withRandom).auditData.samplePages[1].selection === 'random',
	'a random-sample page stamps schema version 5 and round-trips');
const withProcess = AuditSchema.create({ ...legacy, processes: [{ id: 'pr1', name: 'Apply', steps: [{ pageId: 'p1', action: 'Continue' }] }] });
assert(withProcess.schemaVersion === 5 && AuditSchema.read(withProcess).auditData.processes[0].steps[0].action === 'Continue',
	'a process stamps schema version 5 and round-trips');
assert(AuditSchema.create({ ...legacy, processes: [] }).schemaVersion === 1,
	'an empty process list does not force version 5');
assert(AuditSchema.read({ ...withProcess, processes: {} }).code === 'invalid-shape',
	'a process list that is not a list is refused');
assert(schemaContract.properties.schemaVersion.enum.includes(5) && !schemaContract.properties.schemaVersion.enum.includes(6),
	'the published schema admits version 5 and nothing newer');
assert(!AuditSchema.read({ ...current, schemaVersion: 6 }).ok && AuditSchema.read({ ...current, schemaVersion: 6 }).code === 'unsupported-version', 'a newer schema version is refused whole');
assert(AuditSchema.read({ ...current, schema: 'different-product' }).code === 'wrong-schema', 'a different JSON product is refused whole');
assert(schemaContract.properties.findings.items.properties.recommendation?.type === "string", "the published schema requires text for a recommendation when present");
for (const fields of [{ recommendation: 123 }, { description: 12 }, { wcagCriteria: [null] }, { wcagCriteria: [{}] }, { wcagCriteria: [{ wcag: ' ' }] }]) {
	const finding = { id: 1, section: 'p1-automated', ...fields };
	assert(AuditSchema.read({ ...current, findings: [finding] }).code === 'invalid-shape',
		`a malformed finding is refused before it reaches the open audit: ${JSON.stringify(fields)}`);
}
assert(AuditSchema.read({ ...current, checklist: [] }).code === 'invalid-shape', 'current-version data is validated before migration');
assert(AuditSchema.read({ schema: current.schema, ...legacy }).code === 'incomplete-contract', 'partial schema metadata is refused instead of treated as legacy');

// The producing Workbench's identity is an additive metadata field, so it
// must not move the version a document stamps: an export from this build
// stays readable by an older Workbench that never heard of the field.
console.log('\nProducer identity');
assert(Utils.WORKBENCH_VERSION === declaredVersions.products.workbench,
	'the Workbench version constant matches the version distribution/versions.json declares');
const producer = { name: 'Auditpad Workbench', version: Utils.WORKBENCH_VERSION };
const withProducer = AuditSchema.create(legacy, { producer, exportedAt: '2026-08-13T12:00:00.000Z' });
assert(withProducer.schemaVersion === 1 && AuditSchema.versionFor(withProducer) === 1,
	'a producer-stamped plain audit still stamps schema version 1');
const producerBack = AuditSchema.read(withProducer);
assert(producerBack.ok && producerBack.auditData.producer.name === 'Auditpad Workbench'
	&& producerBack.auditData.producer.version === Utils.WORKBENCH_VERSION,
	'the producer identity round-trips through the reader');
assert(AuditSchema.create({ ...legacy, statement: { organisationName: 'Example Organisation' } }, { producer }).schemaVersion === 2,
	'the producer identity leaves a statement-carrying document on version 2');

// The tracked sample audits must stay loadable: they are the documented
// first-run inputs for the generator, and drift here breaks a recipient's
// first command rather than a test.
['sample-application-audit.json', 'sample-full-functionality-audit.json', 'sample-interface-audit.json'].forEach(name => {
	const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name), 'utf8'));
	const verdict = AuditSchema.validateSource(fixture);
	assert(verdict.ok, `${name} validates against the audit contract`);
	assert(AuditSchema.read(fixture).ok, `${name} loads through the version reader`);
});

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const auditSchemaSource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
const copySource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', error => {
	if (!/navigation to another Document/i.test(error && error.message || '')) console.error('JSDOM ERROR:', error && error.stack || error);
});
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
const { window } = dom;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
// Import errors render as the app's notice modal; read and dismiss it.
function takeNoticeText() {
	const overlay = window.document.querySelector('.app-notice-overlay');
	if (!overlay) return '';
	const text = overlay.querySelector('p')?.textContent || '';
	overlay.querySelector('[data-act="close"]')?.click();
	return text;
}
window.localStorage.setItem('a11yAuditData', JSON.stringify(legacy));
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);

window.eval(auditSchemaSource);
window.eval(copySource);
window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

// Importing replaces the open audit and reloads, so the app asks first.
// A file that cannot be read at all is refused before the question is put.
function takeConfirmOverlay() {
	return window.document.querySelector('.app-confirm-overlay');
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// The document Download audit JSON actually writes, taken from the blob the download
// is built from rather than rebuilt here.
function exportedDocument() {
	const originalBlob = window.Blob;
	const originalCreate = window.URL.createObjectURL;
	const originalRevoke = window.URL.revokeObjectURL;
	const originalClick = window.HTMLElement.prototype.click;
	let written = '';
	window.Blob = function (parts, options) {
		if (!written && Array.isArray(parts)) written = String(parts[0]);
		return new originalBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:audit-schema-smoke';
	window.URL.revokeObjectURL = () => {};
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return originalClick.call(this);
	};
	try {
		window.document.getElementById('export-json-btn').click();
		window.document.querySelector('.final-review-overlay [data-act="anyway"]')?.click();
	} finally {
		window.Blob = originalBlob;
		window.URL.createObjectURL = originalCreate;
		window.URL.revokeObjectURL = originalRevoke;
		window.HTMLElement.prototype.click = originalClick;
	}
	return written ? JSON.parse(written) : null;
}

(async () => {
	const exported = exportedDocument();
	assert(!!exported && exported.producer && exported.producer.name === 'Auditpad Workbench'
		&& exported.producer.version === Utils.WORKBENCH_VERSION,
		'an exported audit names the Workbench and the version that wrote it');
	assert(!!exported && exported.schemaVersion === 1 && AuditSchema.read(exported).ok,
		'the exported document still stamps schema version 1 and reads back');

	const versionLines = window.document.querySelectorAll('#tools-menu .header-tools-version');
	assert(versionLines.length === 1 && versionLines[0].textContent === `Version ${Utils.WORKBENCH_VERSION}`,
		'the Tools menu shows the running version once');

	const beforeImport = window.localStorage.getItem('a11yAuditData');
	const future = { ...current, schemaVersion: 6, projectDetails: { 'project-title': 'Must not import' } };
	const refusal = await openFile(window, JSON.stringify(future), { name: 'future-audit.json' });
	assert(!takeConfirmOverlay(), 'an unreadable version is refused without asking to replace the open audit');
	assert(refusal === FileCopy.newer, 'the refusal says the file is from a newer Auditpad and what to do next');
	assert(window.localStorage.getItem('a11yAuditData') === beforeImport, 'unsupported input changes no stored audit data');

	// Declining leaves the open audit exactly as it was.
	await openFile(window, JSON.stringify(current), { name: 'current-audit.json' });
	const askedOverlay = await appDialog(window);
	assert(!!askedOverlay, 'a readable audit file asks before replacing the open audit');
	assert(/Legacy audit/.test(askedOverlay?.textContent || ''), 'the question names the audit that is about to be replaced');
	assert(!!askedOverlay?.querySelector('.btn-danger[data-act="confirm"]'), 'the replacement is offered as the destructive action it is');
	assert((askedOverlay?.textContent || '').includes(ImportCopy.replaceConfirmMessage('Legacy audit')) && !/Export the current audit/.test(askedOverlay?.textContent || ''),
		'the question asks for a backup in the words of the action it offers');
	assert(window.document.activeElement === askedOverlay?.querySelector('[data-act="cancel"]'),
		'focus starts on Cancel, not on the action that replaces the audit');
	const backup = askedOverlay?.querySelector('[data-act="backup"]');
	assert(!!backup && backup.textContent === ImportCopy.backupLabel && !backup.classList.contains('btn-primary')
		&& !backup.classList.contains('btn-danger'),
		'the question offers Back up current audit as a secondary action');
	if (backup) {
		const NativeBlob = window.Blob;
		const nativeCreate = window.URL.createObjectURL;
		const nativeRevoke = window.URL.revokeObjectURL;
		const nativeClick = window.HTMLElement.prototype.click;
		let downloaded = '';
		let backedUpJSON = '';
		window.Blob = function (parts, options) {
			backedUpJSON = (parts || []).map(part => (typeof part === 'string' ? part : '')).join('');
			return new NativeBlob(parts, options);
		};
		window.URL.createObjectURL = () => 'blob:audit-schema-backup';
		window.URL.revokeObjectURL = () => {};
		window.HTMLElement.prototype.click = function () {
			if (this.tagName === 'A' && this.hasAttribute('download')) { downloaded = this.download; return; }
			return nativeClick.call(this);
		};
		try {
			backup.click();
			await settle();
		} finally {
			window.Blob = NativeBlob;
			window.URL.createObjectURL = nativeCreate;
			window.URL.revokeObjectURL = nativeRevoke;
			window.HTMLElement.prototype.click = nativeClick;
		}
		assert(/\.json$/.test(downloaded) && JSON.parse(backedUpJSON || '{}').projectDetails?.['project-title'] === 'Legacy audit',
			'Back up downloads the audit that is open now', downloaded);
		const status = askedOverlay.querySelector('.modal-status');
		assert(askedOverlay.isConnected && !!status && status.getAttribute('role') === 'status'
			// A plain download is not known to have arrived, so the line asks
			// the auditor to check it rather than calling it a backup.
			&& status.textContent.includes(downloaded)
			&& status.textContent.includes(require(path.join(ROOT, 'app', 'workbench-copy.js')).saveStatus.downloadSent(downloaded)),
			'the dialog stays open and its status line names the file and the next step', status && status.textContent);
	}
	askedOverlay.querySelector('[data-act="cancel"]').click();
	await settle();
	assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).projectDetails['project-title'] === 'Legacy audit',
		'declining the question leaves the open audit in place');

	// Accepting imports and preserves additive audit data.
	await openFile(window, JSON.stringify(current), { name: 'current-audit.json' });
	(await appDialog(window)).querySelector('[data-act="confirm"]').click();
	await settle();
	const storedCurrent = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(!takeNoticeText() && storedCurrent.customExtension.keep, 'a supported document imports and preserves additive audit data');
	console.log(failures ? `\nFAILED (${failures})` : '\nAll whole-audit schema checks passed');
	process.exit(failures ? 1 : 0);
})();
