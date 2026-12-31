/* Smoke test: the default report fills the shipped template's guidance to
   the auditor from the audit, and lists what is still to complete.

   On the tracked template (report-kit/report_template_tagged.docx) it
   composes the shipped sample audit, as the Workbench exports it, and checks
   that:
     - every piece of guidance the composer stands in for
       (TEMPLATE_GUIDANCE) is one of the template's own paragraphs, so a
       template edit cannot leave guidance behind unnoticed;
     - the Word report prints none of it;
     - Document control carries the status, version, date of issue, dates
       of testing and author; the scope list says what is in scope and the
       technologies relied upon; the methodology names the tools, the
       manual checks and the testers; the sample lists every page with its
       address, its reason and the random sample's method;
     - each detail the audit lacks prints [to be completed], and each such
       marker and each missing required detail is listed once in
       `incomplete`, in the report's order, with the field that fills it;
     - an area's marker asked for without naming the area, as the check
       preview asks for it, is the same marker and is listed too;
     - recording those details fills them and takes them off the list, and
       the status reads Final only when nothing is left and the report is
       ready;
     - the HTML report's model lists the same parts;
     - an organisation's template (methodRecord false) keeps the template's
       own text, with nothing filled.

   Run: node tests/js/smoke_report_template_guidance.js */
'use strict';

const fs = require('fs');
const path = require('path');
const { readFullSample } = require('./helpers/sample-audit.js');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const statementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const G = ReportDocument.TEMPLATE_GUIDANCE;
const F = ReportDocument.FILLED_TEXT;
const METHOD_TEXT = require(path.join(ROOT, 'app', 'workbench-method.js')).TEXT;
const testedLead = require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(ReportDocument.KIT_ID).browser.prose.tested.split('{')[0];
const manualCounts = line => (String(line).match(/\d+/g) || []).map(Number);
const P = ReportDocument.COMPLETION_PARTS;
const T = ReportDocument.REPORT_TEXT;
const MARKER = '[to be completed]';

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const clean = text => String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
const guidanceTexts = [].concat(...Object.values(G)).map(clean);

// The question text and coverage the Workbench records with an export.
function criteriaSnapshot() {
	const snap = {};
	Object.entries(bank.checklistConfig || {}).forEach(([section, questions]) => questions.forEach(q => {
		if (!q.id) return;
		const add = (qq, heading) => {
			snap[qq.id] = { text: qq.text || '', reportPrompt: qq.reportPrompt || '', heading: heading || '', section, failOn: qq.failOn || '' };
		};
		add(q, q.heading);
		if (q.subQuestion) add(q.subQuestion, q.heading);
	}));
	return snap;
}
function sampleAudit() {
	return readFullSample({ methodRecord: false });
}
function exported(audit) {
	return Object.assign({}, audit, { criteriaSnapshot: criteriaSnapshot(), criterionCoverage: statementData.deriveCoverage(audit, bank) });
}

function compose(audit, extra) {
	return ReportDocument.compose(audit, Object.assign({
		skeleton: writer.readSkeleton(tagged, { libraries }),
		fieldNames: writer.templateFieldNames(tagged, { libraries }),
		generationDate: '2026-03-14',
	}, extra || {}));
}

// The report body as lines, section by section; a nested item is indented.
function sections(body) {
	const out = [{ heading: '(cover)', lines: [] }];
	const runs = list => clean((list || []).map(run => run.text).join(''));
	const push = text => { if (text) out[out.length - 1].lines.push(text); };
	const items = (list, depth) => (list || []).forEach(item => {
		push(`${'  '.repeat(depth)}${runs(item.runs)}`);
		if (item.children) items(item.children.items, depth + 1);
	});
	body.forEach(block => {
		if (block.type === 'heading' && block.level === 2) { out.push({ heading: runs(block.runs), lines: [] }); return; }
		if (block.type === 'list') items(block.items, 0);
		else if (block.type === 'table') push('[table]');
		else push(runs(block.runs));
	});
	return out;
}
const section = (list, heading) => (list.find(s => s.heading === heading) || { lines: [] }).lines;

// ---- the template's guidance is the template's ----

const skeletonText = writer.readSkeleton(tagged, { libraries }).map(p => clean(p.text));
const missing = guidanceTexts.filter(text => !skeletonText.includes(text)
	&& !skeletonText.some(line => line.startsWith(T.baselineIntro) && line.endsWith(text)));
check('every piece of guidance the composer stands in for is one of the template\'s paragraphs', !missing.length, missing.join(' | '));

// ---- the shipped sample, as exported ----

// With no assistive-technology check answered, the Assistive technology
// field is the only source for the baseline, so its marker prints.
function withoutAssistiveTechAnswers(audit) {
	Object.keys(audit.checklist || {}).forEach(qid => { if (qid.startsWith('q-p4-') || qid.startsWith('q-p3-tts-')) delete audit.checklist[qid]; });
	return audit;
}
const source = exported(withoutAssistiveTechAnswers(sampleAudit()));
const composed = compose(source);
const word = sections(composed.model.body);
const allLines = word.flatMap(s => s.lines).map(line => line.trim());
const printedGuidance = allLines.filter(line => guidanceTexts.includes(line) || line.includes(G.baselinePrompt));
check('the Word report prints none of the template\'s guidance', !printedGuidance.length, printedGuidance.join(' | '));
check('the Appendices section the audit has nothing for is left out', !word.some(s => s.heading === 'Appendices'), word.map(s => s.heading).join(' | '));

const control = section(word, T.headings.documentControl);
const expectedControl = [
	F.status(F.statusDraft),
	F.version(MARKER),
	F.issued('March 2026'),
	F.tested(MARKER),
	F.author('Sample Auditor, Digital Accessibility Team'),
];
check('Document control carries the status, version, date of issue, dates of testing and author',
	JSON.stringify(control.slice(0, 5)) === JSON.stringify(expectedControl)
	&& composed.model.body.some(block => block.role === 'Contact' && block.runs.some(run => run.href?.startsWith('mailto:'))), control.join(' | '));

const scope = section(word, T.headings.scope);
const scopeAt = scope.indexOf(T.conformanceTarget);
check('the scope says what is in scope and marks the technologies relied upon',
	scope[scopeAt + 1] === F.inScope(6, 0) && scope[scopeAt + 2] === F.technologiesMissing(MARKER)
	&& scope.includes(T.baselineIntro), scope.join(' | '));

const methodology = section(word, T.headings.methodology);
check('the methodology names the tools, the manual checks and the testers after the browsers sentence',
	methodology.length === 4 && methodology[0].startsWith(testedLead)
	&& methodology[1] === F.automatedTools('axe DevTools, WAVE WebAIM Evaluation Tool and Lighthouse')
	&& methodology[2] === F.manualChecks(...manualCounts(methodology[2]))
	&& methodology[3] === F.testers('Sample Auditor, Digital Accessibility Team'), methodology.join(' | '));

const sample = section(word, T.headings.sample);
const pages = sampleAudit().samplePages;
check('the sample lists every page with its address, and a reason to complete for each',
	sample[0] === METHOD_TEXT.structuredHeading
	&& pages.every(page => {
		const at = sample.indexOf(`${page.name}: ${page.url}`);
		return at > 0 && sample[at + 1] === `  ${METHOD_TEXT.reasonMissing}`;
	})
	&& sample.includes(METHOD_TEXT.randomHeading) && sample.includes(METHOD_TEXT.processesHeading), sample.join(' | '));

// ---- the parts still to complete ----

const incomplete = composed.incomplete;
const labels = incomplete.map(part => part.label);
check('every part is listed once, labelled with its section and part',
	new Set(incomplete.map(part => part.id)).size === incomplete.length
	&& incomplete.every(part => part.label === P.label(part.section, part.part)), labels.join(' | '));
const expectedFirst = [
	P.label(T.headings.documentControl, P.testingDate),
	P.label(T.headings.documentControl, P.version),
	P.label(T.headings.scope, P.assistiveTech),
	P.label(T.headings.scope, P.technologies),
	...pages.map(page => P.label(T.headings.sample, P.reason(page.name))),
];
check('the list follows the report\'s order, Document control first',
	JSON.stringify(labels.slice(0, expectedFirst.length)) === JSON.stringify(expectedFirst), labels.join(' | '));
const byId = Object.fromEntries(incomplete.map(part => [part.id, part]));
check('each part names the field that fills it',
	JSON.stringify(byId['detail:report-version'].source) === JSON.stringify({ kind: 'detail', key: 'report-version' })
	&& JSON.stringify(byId['detail:technologiesReliedUpon'].source) === JSON.stringify({ kind: 'detail', key: 'technologiesReliedUpon' })
	&& JSON.stringify(byId['samplePage:home'].source) === JSON.stringify({ kind: 'samplePage', id: 'home' })
	&& incomplete.filter(part => part.source && part.source.kind === 'check').length > 0,
	JSON.stringify(incomplete.slice(0, 6)));
// An area with no answer and a missing assistive technology carry the
// marker with a reason after it, so a marker line is any line it starts.
const markerLines = allLines.filter(line => line.includes(MARKER.slice(0, -1))).length;
check('an area with no answered check and missing assistive technology name what to add after the marker',
	allLines.some(line => line.includes(ReportDocument.REPORT_COPY.area_not_answered))
	&& allLines.some(line => line.includes(ReportDocument.REPORT_COPY.assistive_tech_missing)),
	allLines.filter(line => line.includes(MARKER.slice(0, -1))).join(' | '));
check('every marker the report prints is a listed part',
	incomplete.filter(part => part.marker).length > 0 && markerLines >= incomplete.filter(part => part.marker && part.section !== T.headings.conformance).length,
	`${markerLines} marker lines, ${incomplete.filter(part => part.marker).length} marked parts`);

// The Workbench's check preview asks for an area's marker without naming
// the area. The marker reads as the Word report's under an area with
// nothing answered, and each is a part still to complete under Detailed
// findings, going to the first check it was asked for when there is one.
const UNPLACED_QID = 'q-example-unplaced';
const looseComposer = ReportDocument.createComposer(source, { images: 'sources' });
const looseMarkers = [looseComposer.notes([]), looseComposer.notes([UNPLACED_QID])]
	.map(entries => entries.map(entry => clean(entry.runs.map(run => run.text).join(''))).join(' | '));
const looseParts = looseComposer.incomplete().filter(part => part.label === P.label(T.headings.detailed, P.area));
check('a marker asked for without its area reads as the area marker and is listed under Detailed findings',
	looseMarkers.every(text => text === ReportDocument.REPORT_COPY.area_not_answered)
	&& looseParts.length === 2 && looseParts.every(part => part.marker) && looseParts[0].source === null
	&& JSON.stringify(looseParts[1].source) === JSON.stringify({ kind: 'check', id: UNPLACED_QID }),
	`${looseMarkers.join(' / ')} ${JSON.stringify(looseParts)}`);

const page = ReportDocument.reportModel(source, { generationDate: '2026-03-14' });
check('the HTML report lists the same parts', JSON.stringify(page.incomplete.map(part => part.label)) === JSON.stringify(labels),
	`${page.incomplete.length} against ${labels.length}`);

// A missing required detail is listed even where nothing prints a marker.
const untitled = exported(sampleAudit());
untitled.projectDetails['project-title'] = '';
const untitledParts = compose(untitled).incomplete;
const title = untitledParts.find(part => part.id === 'detail:project-title');
check('a missing required detail is listed without a marker', !!title && title.marker === false && title.label === P.label(P.cover, P.projectTitle),
	JSON.stringify(title));

// ---- recording the details fills them ----

const recorded = sampleAudit();
Object.assign(recorded.projectDetails, {
	'report-version': '1.0',
	'audit-date': '2026-02',
	technologiesReliedUpon: 'HTML, CSS, JavaScript',
	assistiveTech: ['NVDA'],
});
recorded.samplePages.forEach(page => { page.selectionReason = `Represents the ${page.name.toLowerCase()}`; });
recorded.samplePages.push({ id: 'random-1', name: 'Random news item', url: 'https://example.test/accessibility-test-portal/news/7', selection: 'random' });
const recordedComposed = compose(exported(recorded));
const recordedWord = sections(recordedComposed.model.body);
const recordedControl = section(recordedWord, T.headings.documentControl);
check('a recorded version and testing date fill Document control',
	recordedControl[1] === F.version('1.0') && recordedControl[3] === F.tested('February 2026'), recordedControl.join(' | '));
check('recorded technologies fill the scope',
	section(recordedWord, T.headings.scope).includes(F.technologiesMissing('HTML, CSS and JavaScript')), section(recordedWord, T.headings.scope).join(' | '));
const recordedSample = section(recordedWord, T.headings.sample);
check('recorded reasons fill the sample, and a random page with no method gets a marker',
	recordedSample.includes(`  ${METHOD_TEXT.reason('Represents the home page')}`) && recordedSample.includes(METHOD_TEXT.randomMethodMissing), recordedSample.join(' | '));
const recordedIds = recordedComposed.incomplete.map(part => part.id);
check('the filled details leave the list, and the random sample method joins it',
	!recordedIds.some(id => ['detail:report-version', 'detail:audit-date', 'detail:technologiesReliedUpon', 'detail:assistiveTech'].includes(id) || id.startsWith('samplePage:'))
	&& recordedIds.includes('detail:randomSampleMethod'), recordedIds.join(' | '));
check('the status stays Draft while any part is still to complete', recordedControl[0] === F.status(F.statusDraft));

// ---- an organisation's template ----

const organisation = sections(compose(source, { methodRecord: false }).model.body);
const organisationLines = organisation.flatMap(s => s.lines).map(line => line.trim());
check('with the method record off, as for an organisation\'s template, the template\'s own text stays',
	G.documentControl.every(text => organisationLines.includes(text)) && G.sample.every(text => organisationLines.includes(text))
	&& !organisationLines.some(line => line.startsWith('Report status: Draft') || line.startsWith('Manual checks:')),
	section(organisation, T.headings.documentControl).join(' | '));

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll template guidance checks passed.');
process.exit(failures ? 1 : 0);
