/* Smoke test: the WCAG-EM 2.0 method record (workbench-method.js) and what
   the default Word report prints from it (report-document.js).

   Holds the derived outcomes — the random sample's size and comparison, a
   complete process failing on any step, the five conformance requirements —
   the version-5 stamp of an audit carrying the record, and the two promises
   to everyone else: an audit without a method record composes exactly as
   before, and an organisation's template prints the same report whether or
   not the audit carries one.
   Run: node tests/js/smoke_wcag_em_method.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { withoutMethodRecord } = require('./helpers/sample-audit.js');
const { completeAnswers } = require('./helpers/complete-checklist.js');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const method = require(path.join(ROOT, 'app', 'workbench-method.js'));
const AuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const templateCheck = require(path.join(ROOT, 'app', 'report-template-check.js'));
const templates = require('./helpers/invented-templates');
const { orderedIn, orderingDetail } = require('./helpers/ordering.js');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json');
const statementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
// The Workbench exports the criterion coverage with the audit; the report
// reads the conformance level from it.
const withCoverage = audit => Object.assign(audit, { criterionCoverage: statementData.deriveCoverage(audit, bank) });
// The sample ships with an invented method record; these checks start from
// the same audit without one.
const plainAudit = () => withCoverage(withoutMethodRecord(JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))));

// The fixture fails checks on every page but the media page's own checks
// stay on it, so a random page can be given a failure the structured
// sample does not have.
function recordedAudit() {
	const audit = plainAudit();
	audit.samplePages.forEach(page => { page.selectionReason = `Representative ${page.name.toLowerCase()}`; });
	audit.samplePages.push({ id: 'random-1', name: 'Random news item', url: 'https://example.test/news/7', selection: 'random' });
	audit.projectDetails.evaluationCommissioner = 'Example Borough Council';
	audit.projectDetails.technologiesReliedUpon = 'HTML, CSS\nJavaScript; WAI-ARIA\nHTML';
	audit.projectDetails.randomSampleMethod = 'Every 20th address in the site map, from a random start';
	audit.projectDetails.randomSampleNewContent = 'no';
	audit.processes = [
		{ id: 'apply', name: 'Request support', steps: [{ pageId: 'home', action: 'Select Get help' }, { pageId: 'form', action: 'Fill in the form and submit' }] },
		{ id: 'watch', name: 'Watch training', steps: [{ pageId: 'media', action: '' }] },
	];
	audit.conformanceRequirements = { fullPages: { outcome: 'met', note: '' }, nonInterference: { outcome: 'not-met', note: 'The autoplaying carousel cannot be stopped.' } };
	return withCoverage(audit);
}

const failOnFor = audit => qid => (audit.criteriaSnapshot?.[qid]?.failOn) || 'no';
const criteriaFor = qid => (bank.questionCriteriaMap || {})[qid] || [];

// ---- the random sample ----
console.log('Random sample');
const recorded = recordedAudit();
check('a page marked random is in the random sample, every other page in the structured one',
	method.randomPages(recorded).map(p => p.id).join() === 'random-1'
	&& method.structuredPages(recorded).length === 6);
check('the suggested random sample is a tenth of the structured sample, rounded up, and none without one',
	method.suggestedRandomCount(6) === 1 && method.suggestedRandomCount(10) === 1 && method.suggestedRandomCount(11) === 2
	&& method.suggestedRandomCount(0) === 0);
check('technologies split on new lines, commas and semicolons, once each',
	method.technologiesList(recorded.projectDetails.technologiesReliedUpon).join('|') === 'HTML|CSS|JavaScript|WAI-ARIA');

const failures0 = method.collectFailures(recorded, { failOn: failOnFor(recorded), criteriaFor });
check('collected failures carry their pages and criteria',
	failures0.some(f => f.id === 'q-p2-keyboard-access' && f.pageIds.includes('search') && f.criteria.includes('2.1.1')));
const tested = [{ criterion: '1.1.1', status: 'passing' }];
let comparison = method.deriveRandomComparison(recorded, failures0, tested);
check('nothing is claimed about the random pages while a check is unanswered, or none was tested',
	[[], [{ criterion: '1.1.1', status: 'untested' }], [...tested, { criterion: '1.2.1', status: 'unanswered' }], [...tested, { criterion: '1.2.1', status: 'partial' }]]
		.every(rows => method.deriveRandomComparison(recorded, failures0, rows).status === 'not-tested'));
check('random pages with no failure of their own and no new content compare as consistent',
	comparison.status === 'consistent' && comparison.randomCount === 1 && comparison.newCriteria.length === 0, JSON.stringify(comparison));
const unanswered = recordedAudit();
unanswered.projectDetails.randomSampleNewContent = '';
check('an unanswered content question leaves the comparison open',
	method.deriveRandomComparison(unanswered, failures0, tested).status === 'content-not-recorded');
const newContent = recordedAudit();
newContent.projectDetails.randomSampleNewContent = 'yes';
check('new types of content on random pages are reported',
	method.deriveRandomComparison(newContent, failures0).status === 'new-content');
const newFindings = recordedAudit();
// A check unanswered in the fixture whose criteria fail nowhere else.
const failingElsewhere = new Set(failures0.flatMap(f => f.criteria));
const randomOnlyCheck = Object.keys(bank.questionCriteriaMap || {})
	.find(qid => !newFindings.checklist[qid] && criteriaFor(qid).length && criteriaFor(qid).every(code => !failingElsewhere.has(code)));
newFindings.checklist[randomOnlyCheck] = { answer: 'no', pages: ['random-1'] };
const newFailures = method.collectFailures(newFindings, { failOn: failOnFor(newFindings), criteriaFor });
comparison = method.deriveRandomComparison(newFindings, newFailures);
check('a failure only on a random page is a finding the structured sample missed, named by criterion',
	comparison.status === 'new-findings' && comparison.newCriteria.join() === criteriaFor(randomOnlyCheck).join(), JSON.stringify(comparison));
const unplaced = { id: 99, section: 'manual', wcag: criteriaFor(randomOnlyCheck)[0], description: 'A control has no label.' };
const unplacedAudit = { ...newFindings, findings: [...newFindings.findings, unplaced] };
const unplacedFailures = method.collectFailures(unplacedAudit, { failOn: failOnFor(unplacedAudit), criteriaFor });
const rechecking = { ...unplacedAudit, retest: { baseIssues: { findings: [{ findingId: unplaced.id }] } } };
const openUnplaced = method.deriveRandomComparison(rechecking, unplacedFailures, tested);
const checkedUnplaced = method.deriveRandomComparison(unplacedAudit, unplacedFailures, tested);
check('a failure without a page rules out novelty and keeps the retest open until rechecked',
	!checkedUnplaced.newCriteria.includes(unplaced.wcag) && !openUnplaced.newCriteria.includes(unplaced.wcag)
	&& openUnplaced.status === 'not-tested', JSON.stringify({ checkedUnplaced, openUnplaced }));
check('no random page means no comparison',
	method.deriveRandomComparison(plainAudit(), failures0).status === 'no-random');

// ---- complete processes ----
console.log('\nComplete processes');
const allAnswered = [{ criterion: '1.1.1', status: 'passing' }];
let outcomes = method.deriveProcessOutcomes(recorded, failures0, method.deriveConformanceLevel(allAnswered));
const apply = outcomes.find(o => o.id === 'apply');
check('a failure on any step fails the whole process, naming the failing step',
	apply.outcome === 'fail' && apply.failingSteps.map(s => s.number).join() === '1,2', JSON.stringify(apply));
const watch = outcomes.find(o => o.id === 'watch');
check('a process whose steps carry failures fails too',
	watch.outcome === 'fail' && watch.failingSteps[0].page === 'Training media page');
const passing = recordedAudit();
passing.processes = [{ id: 'clean', name: 'Clean', steps: [{ pageId: 'random-1', action: '' }] }];
outcomes = method.deriveProcessOutcomes(passing, failures0, method.deriveConformanceLevel(allAnswered));
check('a process with no failure on any step passes once every criterion has an outcome', outcomes[0].outcome === 'pass');
outcomes = method.deriveProcessOutcomes(passing, failures0, method.deriveConformanceLevel([{ criterion: '1.1.1', status: 'untested' }]));
check('the same process stays undetermined while criteria have no outcome', outcomes[0].outcome === 'undetermined');
const failedElsewhere = method.deriveConformanceLevel([{ criterion: '1.1.1', status: 'failing' }, { criterion: '1.2.1', status: 'untested' }]);
outcomes = method.deriveProcessOutcomes(passing, failures0, failedElsewhere);
check('a failure on another page does not make it pass while criteria have no outcome',
	failedElsewhere.outcome === 'not-met' && outcomes[0].outcome === 'undetermined', JSON.stringify(outcomes[0]));
const unnamed = method.normaliseProcesses([{ steps: [{ pageId: 'home' }] }, 'not a process']);
check('a process without an id or a name is kept and numbered, and junk is dropped',
	unnamed.length === 1 && unnamed[0].id && unnamed[0].steps[0].action === ''
	&& method.deriveProcessOutcomes({ processes: unnamed, samplePages: [] }, [], { outcome: 'met' })[0].name === 'Process 1');

// ---- the five conformance requirements ----
console.log('\nConformance requirements');
const failingRows = [{ criterion: '1.1.1', status: 'failing' }, { criterion: '2.1.1', status: 'passing' }];
const requirements = method.deriveRequirements(recorded, failingRows, failures0);
check('all five requirements are reported, in WCAG order',
	requirements.map(r => r.key).join() === 'conformanceLevel,fullPages,completeProcesses,accessibilitySupported,nonInterference');
const byKey = Object.fromEntries(requirements.map(r => [r.key, r]));
check('the conformance level is derived from the criteria and fails with a failing criterion',
	byKey.conformanceLevel.derived && byKey.conformanceLevel.outcome === 'not-met');
check('complete processes is derived from the process outcomes',
	byKey.completeProcesses.derived && byKey.completeProcesses.outcome === 'not-met' && /Request support/.test(byKey.completeProcesses.notes.join(' ')));
check('a failing process note names the processes and says they fail, in one sentence',
	byKey.completeProcesses.notes.join(' ') === method.TEXT.processesFailing(require(path.join(ROOT, 'app', 'workbench-utils.js')).joinWords(['Request support', 'Watch training']), 2), byKey.completeProcesses.notes.join(' '));
check('an open process note says the named process has no outcome yet, agreeing in number',
	method.TEXT.processesOpen('Request support', 1).startsWith('Request support ')
	&& method.TEXT.processesOpen('Request support and Pay a fine', 2).startsWith('Request support and Pay a fine ')
	&& method.TEXT.processesOpen('X', 1) !== method.TEXT.processesOpen('X', 2)
	&& !/No outcome yet:/.test(method.TEXT.processesOpen('Request support', 1)));
check('the processes hint is one sentence with no full stop, as every hint is',
	!/\./.test(require(path.join(ROOT, 'app', 'workbench-copy.js')).methodRecord.processesHint));
check('recorded requirements keep the auditor\'s outcome and note, and unrecorded ones say so',
	byKey.fullPages.outcome === 'met' && byKey.nonInterference.outcome === 'not-met'
	&& byKey.nonInterference.notes.join(' ').includes('carousel') && byKey.accessibilitySupported.outcome === 'not-recorded');
{
	const metAudit = Object.assign({}, recorded, { conformanceRequirements: { nonInterference: { outcome: 'met', note: '' } } });
	const rows = [{ criterion: '2.2.2', status: 'failing' }, { criterion: '1.4.2', status: 'failing' }, { criterion: '2.3.1', status: 'passing' }, { criterion: '1.1.1', status: 'failing' }];
	check('non-interference recorded as met names the failing criteria that contradict it, in order',
		method.nonInterferenceConflicts(metAudit, rows).join() === '1.4.2,2.2.2');
	check('a recorded outcome other than met raises no conflict, and the recorded outcome is kept',
		method.nonInterferenceConflicts(recorded, rows).length === 0
		&& method.deriveRequirements(metAudit, rows, failures0).find(r => r.key === 'nonInterference').outcome === 'met');
	check('the requirements row carries the conflict for the caller to raise',
		method.deriveRequirements(metAudit, rows, failures0).find(r => r.key === 'nonInterference').conflicts.join() === '1.4.2,2.2.2');
}
check('a level with no criterion failing and none open is met, and one not covered leaves it undetermined',
	method.deriveConformanceLevel([{ criterion: '1.1.1', status: 'passing' }, { criterion: '1.2.1', status: 'na' }]).outcome === 'met'
	&& method.deriveConformanceLevel([{ criterion: '1.1.1', status: 'passing' }, { criterion: '1.2.1', status: 'not-assessed' }]).outcome === 'undetermined');

// ---- the stored document ----
console.log('\nStored document');
check('an audit without the method record has none', !method.hasMethodRecord(plainAudit()));
check('an audit carrying the record stamps schema version 5 and reads back whole', (() => {
	const doc = AuditSchema.create(recorded);
	const back = AuditSchema.read(doc);
	return doc.schemaVersion === 5 && back.ok && back.auditData.processes.length === 2
		&& back.auditData.samplePages.find(p => p.id === 'random-1').selection === 'random'
		&& back.auditData.conformanceRequirements.nonInterference.outcome === 'not-met';
})());
check('a version-4 document without the record reads as before',
	AuditSchema.read(AuditSchema.create(plainAudit())).ok && AuditSchema.create(plainAudit()).schemaVersion < 5);

// ---- the default Word report ----
console.log('\nDefault report');
const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const composeOptions = extra => Object.assign({
	skeleton: writer.readSkeleton(tagged, { libraries }),
	fieldNames: writer.templateFieldNames(tagged, { libraries }),
	generationDate: '2026-03-14',
}, extra || {});
const runs = list => (list || []).map(run => run.text).join('');
function flatten(blocks) {
	const lines = [];
	const items = (list, depth) => list.forEach(item => {
		lines.push(`${'  '.repeat(depth)}- ${runs(item.runs)}`);
		if (item.children) items(item.children.items, depth + 1);
	});
	blocks.forEach(block => {
		if (block.type === 'list') items(block.items, 0);
		else if (block.type === 'table') {
			if (block.caption) lines.push(block.caption);
			lines.push(`[${(block.header || []).map(cell => typeof cell === 'string' ? cell : runs(cell)).join(' | ')}]`);
			block.rows.forEach(row => lines.push(row.map(cell => cell.paragraphs ? cell.paragraphs.map(runs).join(' / ') : runs(cell)).join(' | ')));
		} else lines.push(runs(block.runs));
	});
	return lines.join('\n');
}
const withRecordText = flatten(reportDocument.compose(recorded, composeOptions()).model.body);
const withoutText = flatten(reportDocument.compose(plainAudit(), composeOptions()).model.body);
// Whole lines, so a heading is not matched inside the report title.
const withRecord = withRecordText.split('\n');
const lineStarting = prefix => withRecord.find(line => line.startsWith(prefix)) || `(no line starting ${prefix})`;
check('the report names WCAG-EM 2.0 and the commissioner under Methodology',
	orderedIn(withRecord, 'Methodology', method.TEXT.methodSentence, 'The evaluation was commissioned by Example Borough Council.', 'Sample'),
	orderingDetail(withRecord, 'Methodology', method.TEXT.methodSentence, 'The evaluation was commissioned by Example Borough Council.', 'Sample'));
check('the scope names the technologies relied upon, once each',
	withRecord.includes('- Technologies relied upon: HTML, CSS, JavaScript and WAI-ARIA'), lineStarting('- Technologies'));
const sampleOrder = ['Sample', 'Structured sample', '- Home page: https://example.test/accessibility-test-portal', '  - Reason: Representative home page',
	'Random sample', method.TEXT.randomCount(1, 6), 'Selection method: Every 20th address in the site map, from a random start', '- Random news item: https://example.test/news/7'];
check('the sample lists structured pages with their reasons, then the random sample and its method',
	orderedIn(withRecord, ...sampleOrder), orderingDetail(withRecord, ...sampleOrder));
const processOrder = ['Complete processes', '- Request support', '  - Step 1: Home page', '    - Action: Select Get help', '  - Step 2: Request support form'];
check('the processes list their steps in order, with the action between them',
	orderedIn(withRecord, ...processOrder), orderingDetail(withRecord, ...processOrder));
const outcomeOrder = ['Conformance summary', 'Conformance requirements', '[Conformance requirement | Outcome]', `Conformance level | Not met / ${method.TEXT.levelFailing(recorded.criterionCoverage.criteria.filter(row => row.status === 'failing').length)}`,
	'Non-interference | Not met / The autoplaying carousel cannot be stopped.', 'Complete process outcomes',
	`Request support – ${method.TEXT.processOutcomeLabels.fail}`, `[${method.TEXT.processOutcomeColumns.join(' | ')}]`,
	'Random sample comparison', method.TEXT.comparison['not-tested'], 'Automated testing findings'];
check('the conformance summary ends with the five requirements, the process outcomes and the comparison',
	orderedIn(withRecord, ...outcomeOrder), orderingDetail(withRecord, ...outcomeOrder));
const processTables = reportDocument.compose(recorded, composeOptions()).model.body.filter(block => block.type === 'table' && recorded.processes.some(process => String(block.caption).startsWith(`${process.name} – `)));
check('each complete process has one outcome row per step and names the criteria at the failing step',
	processTables.length === recorded.processes.length && processTables.every((table, i) => table.rows.length === recorded.processes[i].steps.length)
	&& processTables[0].rows.some(row => row[1].outcome === 'fail' && row[2].paragraphs.some(line => runs(line).includes('1.4.3'))));
const completed = withCoverage({ ...recorded, ...completeAnswers(), findings: [] });
const completedLines = flatten(reportDocument.compose(completed, composeOptions()).model.body).split('\n');
check('a completed comparison with no new content or failures says what it found in the report',
	orderedIn(completedLines, method.TEXT.comparisonHeading, method.TEXT.comparison.consistent),
	orderingDetail(completedLines, method.TEXT.comparisonHeading, method.TEXT.comparison.consistent));
check('an audit without a method record composes without any of it',
	!withoutText.includes('WCAG-EM') && !withoutText.includes('Random sample comparison') && !withoutText.includes('Conformance requirements'));
// Switched off, as for an organisation's template, the template's own
// text stays and the record adds nothing to it.
check('switching the method record off composes the audit as if it had none',
	flatten(reportDocument.compose(recorded, composeOptions({ methodRecord: false })).model.body)
	=== flatten(reportDocument.compose(Object.assign(plainAudit(), { samplePages: recorded.samplePages.map(page => ({ id: page.id, name: page.name, url: page.url })) }), composeOptions({ methodRecord: false })).model.body));

// ---- an organisation's template ----
// The command line renders an invented organisation template under a
// mapping; the report it writes must not change with the method record.
console.log('\nOrganisation template');
const CLI = path.join(ROOT, 'tools', 'generate-report.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-wcag-em-'));
try {
	const house = path.join(tmp, 'house.docx');
	fs.writeFileSync(house, templates.houseTemplate());
	const placeholder = templateCheck.check(fs.readFileSync(house), { libraries }).paragraphs.find(p => p.text === templates.HOUSE.placeholder);
	const mapping = path.join(tmp, 'mapping.json');
	fs.writeFileSync(mapping, JSON.stringify({ placement: { mode: 'replace', paragraph: placeholder.index, text: placeholder.text }, fields: { client_name: 'organisation' } }));
	// Both audits carry the same pages, so only the method record differs.
	const plain = Object.assign(plainAudit(), { samplePages: recorded.samplePages.map(page => ({ id: page.id, name: page.name, url: page.url })) });
	const documentText = (audit, name) => {
		const input = path.join(tmp, `${name}.json`);
		const output = path.join(tmp, `${name}.docx`);
		fs.writeFileSync(input, JSON.stringify(audit));
		const result = spawnSync(process.execPath, [CLI, input, output, '--generation-date', '2026-03-14', '--template', house, '--mapping', mapping], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
		if (result.status !== 0) return `exit ${result.status}: ${result.stderr}`;
		return new libraries.PizZip(fs.readFileSync(output)).file('word/document.xml').asText();
	};
	const organisationPlain = documentText(plain, 'plain');
	const organisationRecorded = documentText(recorded, 'recorded');
	check('an organisation template prints the same document with or without the method record',
		organisationPlain.startsWith('<') && organisationPlain === organisationRecorded,
		organisationPlain.startsWith('<') ? 'the documents differ' : organisationPlain);
	check('and that document carries none of the default report\'s method record',
		!organisationRecorded.includes('WCAG-EM') && !organisationRecorded.includes('Random sample comparison'));
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures) {
	console.error(`\n${failures} WCAG-EM method check(s) failed.`);
	process.exit(1);
}
console.log('\nAll WCAG-EM method checks passed.');
process.exit(0);
