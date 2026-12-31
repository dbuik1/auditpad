/* Smoke test: the evaluation report's content in Word and as a page.

   Proves, on the invented full-functionality sample:
     - the file is named "<title> Accessibility Evaluation Report <date>"
       and titled as an accessibility evaluation report;
     - with the Assistive technology field empty, the baseline names the
       tools the tested assistive-technology checks name, in a fixed order,
       instead of the completion marker; the field wins when filled, and
       with nothing tested the marker stays;
     - area 8 is "Assistive technology and semantics", the area that holds
       the voice-control and reading-support checks;
     - a failing advisory check prints a line saying it fails no WCAG
       criterion, where a criterion line would sit;
     - the conformance legend explains "[to be completed]";
     - under Background colour customisation, Before and each browser are
       a level below it: H5 in Word and on the page;
     - the contact line links its email address with mailto, in Word and on
       the page;
     - a finding's paragraphs keep their lines together and each stays with
       the next, the last one excepted, and the Word XML carries both;
     - statement-input titles take their look in Word from the heading
       style, as finding titles under a test area do.

   Run: node tests/js/smoke_report_evaluation_content.js */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const { orderedIn } = require('./helpers/ordering.js');
const reportContract = require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(reportDocument.KIT_ID);
const { REPORT_COPY, REPORT_TEXT, QUESTION_HEADING_LABELS } = reportDocument;
const lineLead = template => template.split('{')[0];

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const skeleton = writer.readSkeleton(tagged, { libraries });
const fieldNames = writer.templateFieldNames(tagged, { libraries });
const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json'), 'utf8'));
const copy = value => JSON.parse(JSON.stringify(value));

const audit = copy(sample);
delete audit.projectDetails.assistiveTech;
audit.criteriaSnapshot = Object.assign({}, audit.criteriaSnapshot, {
	'q-p1-links-new-tab': { failOn: 'yes', authorityCategory: 'usability-guidance' },
});

const compose = data => reportDocument.compose(data, { skeleton, fieldNames, generationDate: '2026-03-14' });
const composed = compose(audit);
const blocks = composed.model.body;
const textOf = block => (block.runs || []).map(run => run.text).join('');
const indexOf = test => blocks.findIndex(test);
const headingAt = (text, level) => indexOf(b => b.type === 'heading' && textOf(b) === text && (level == null || b.level === level));

// ---- the report's name ----
check('the file is named as an accessibility evaluation report',
	composed.fileStem === 'Sample Accessibility Test Portal Accessibility Evaluation Report 14.03.2026', composed.fileStem);

// ---- assistive technology ----
const derived = reportDocument.assistiveTechFromAnswers(audit.checklist);
check('tested assistive-technology checks name their tools, in a fixed order',
	JSON.stringify(derived) === JSON.stringify(['JAWS', 'VoiceOver', 'TalkBack', 'Dragon', 'Read&Write']), JSON.stringify(derived));
const baselineLead = REPORT_TEXT.baselineAssistiveTech('');
const baseline = blocks.find(b => textOf(b).startsWith(baselineLead))
	|| blocks.find(b => b.type === 'list' && JSON.stringify(b).includes(baselineLead));
const baselineText = baseline ? JSON.stringify(baseline) : '';
check('with the field empty the baseline names the derived tools, not the completion marker',
	orderedIn(baselineText, 'JAWS', 'VoiceOver', 'TalkBack', 'Dragon', 'Read&Write') && !baselineText.includes('name the assistive technology tested'),
	baselineText.slice(0, 300));
check('the derived tools take assistive technology off the parts still to complete',
	!composed.incomplete || !JSON.stringify(composed.incomplete).includes('Assistive technology'));
const named = copy(audit);
named.projectDetails.assistiveTech = ['NVDA'];
check('a filled field wins over the answers',
	JSON.stringify(compose(named).model.body).includes(REPORT_TEXT.baselineAssistiveTech('NVDA')) || JSON.stringify(compose(named).model.body).includes('"NVDA"'));
const untested = copy(audit);
Object.keys(untested.checklist).forEach(qid => { if (qid.startsWith('q-p4-') || qid.startsWith('q-p3-tts-')) untested.checklist[qid].answer = 'na'; });
check('with nothing tested the completion marker stays',
	JSON.stringify(compose(untested).model.body).includes(REPORT_COPY.assistive_tech_missing));
check('notes on an untested check name nothing', reportDocument.assistiveTechFromAnswers({ 'q-p4-jaws-read-all': { answer: 'na', naReason: 'JAWS was not available.' } }).length === 0);

// ---- area 8 and its checks ----
const area8 = headingAt(reportContract.manual.areas.find(area => area.id === 'area-8-screen-reader').label, 3);
const area9 = indexOf(b => b.type === 'heading' && b.level === 3 && textOf(b).startsWith('9. '));
const voice = headingAt(QUESTION_HEADING_LABELS['q-p4-dragon-navigation']);
const readAloud = headingAt(QUESTION_HEADING_LABELS['q-p4-texthelp-read-aloud']);
check('area 8 is named for assistive technology and holds the voice-control and reading-support checks',
	area8 >= 0 && voice > area8 && voice < area9 && readAloud > area8 && readAloud < area9, `${area8} ${voice} ${readAloud} ${area9}`);
check('no area keeps the screen-reader-only name', headingAt('8. Screen reader and semantics') < 0);

// ---- a failing advisory check ----
const newTab = headingAt(QUESTION_HEADING_LABELS['q-p1-links-new-tab']);
const nextTitle = indexOf((b, at) => at > newTab && b.type === 'heading');
const noCriterion = nextTitle - 1;
check('a failing advisory check says it fails no WCAG criterion, as the last line of its block',
	newTab >= 0 && textOf(blocks[noCriterion]) === reportDocument.REPORT_COPY.finding_no_criterion,
	newTab >= 0 ? textOf(blocks[noCriterion]) : 'no title');
check('a failing check that is not advisory prints no such line',
	blocks.filter(b => textOf(b) === reportDocument.REPORT_COPY.finding_no_criterion).length === 1);

// ---- the conformance legend ----
const legendLine = REPORT_TEXT.conformanceLegend.find(line => line.startsWith(`${reportContract.automated.prose.completionMarker} `));
check('the legend explains the completion marker', !!legendLine);

// ---- background colour customisation ----
// The Before label is the heading directly over the before-customisation
// screenshot, and the customisation title sits directly over that label.
const beforeLabelIn = list => list.findIndex((b, at) => b.type === 'heading'
	&& list[at + 1] && ['image', 'figure'].includes(list[at + 1].type) && list[at + 1].alt === REPORT_COPY.image_alt_before_customisation);
const before = beforeLabelIn(blocks);
const custom = before - 1;
check('the customisation title is a level 4 heading in Word', before > 0 && blocks[custom].type === 'heading' && blocks[custom].level === 4);
const subLabels = [before, ...['Chrome', 'Edge', 'Firefox'].map(label => headingAt(label, 5))];
check('Before and each browser are level 5 headings under it in Word',
	blocks[before].level === 5 && subLabels.every(at => at > custom), JSON.stringify(subLabels));

// ---- finding blocks keep together ----
const whatToChange = indexOf((b, at) => at > newTab && b.type === 'paragraph' && textOf(b).startsWith(lineLead(REPORT_COPY.finding_recommendation)));
const observed = indexOf((b, at) => at > newTab && at < whatToChange && b.type === 'paragraph' && textOf(b).startsWith(lineLead(reportContract.manual.prose.observedBehaviour)));
check('each paragraph of a finding keeps its lines together',
	[newTab + 1, observed, whatToChange, noCriterion].every(at => at > 0 && blocks[at].keepLines === true));
check('each stays with the next, and the last one does not',
	[newTab + 1, observed, whatToChange].every(at => blocks[at].keepWithNext === true) && !blocks[noCriterion].keepWithNext);

// ---- statement inputs ----
const statementInputs = headingAt(REPORT_TEXT.headings.statementInputs, 2);
const currency = headingAt(QUESTION_HEADING_LABELS['q-p5-statement-up-to-date']);
check('statement-input titles are italic', currency > statementInputs && blocks[currency].runs.every(run => run.italic === true));
const areaTitle = headingAt(QUESTION_HEADING_LABELS['q-p1-alttext-exists'], 4);
check('finding titles under a test area take italic from their heading style, not their runs',
	areaTitle >= 0 && blocks[areaTitle].runs.every(run => !run.italic));

// ---- contact line ----
const contact = blocks.find(b => b.type === 'paragraph' && textOf(b).startsWith(REPORT_COPY.reading_contact));
check('the Word contact line links its email address',
	!!contact && contact.runs.some(run => run.text === 'service.owner@example.test' && run.href === 'mailto:service.owner@example.test'),
	contact && JSON.stringify(contact.runs));

// ---- the Word file ----
const PizZip = libraries.PizZip;
const rendered = writer.render(writer.bodyOnlyTemplate(tagged, { libraries }), composed.model, { libraries });
const xml = new PizZip(rendered.bytes).file('word/document.xml').asText();
check('the Word file keeps a finding\'s paragraphs together', xml.includes('<w:keepNext/><w:keepLines/>') && xml.includes('<w:keepLines/></w:pPr>'));
// The contents page may name the heading first, so the last mention is the title.
const currencyXml = (xml.match(new RegExp(`<w:p>(?:(?!</w:p>).)*${QUESTION_HEADING_LABELS['q-p5-statement-up-to-date']}(?:(?!</w:p>).)*</w:p>`, 'g')) || ['']).pop();
check('the Word file leaves the look of a statement-input title to its heading style', currencyXml.includes('w:val="Heading3Compact"') && !currencyXml.includes('<w:i/>'), currencyXml.slice(0, 300));
check('the Word file links the contact email', /<w:hyperlink [^>]*>(?:(?!<\/w:hyperlink>).)*service\.owner@example\.test/.test(xml));
const withOutcomes = copy(audit);
withOutcomes.criterionCoverage = { criteria: [{ criterion: '1.1.1', name: '1.1.1 Non-text Content', status: '', questionIds: ['q-p1-alttext-exists'] }] };
const outcomes = compose(withOutcomes).model.body;
const outcomesTable = outcomes.findIndex(b => b.type === 'table' && b.role === 'criteria');
const legendAt = outcomes.findIndex(b => JSON.stringify(b).includes(legendLine));
check('the Word report explains the completion marker under the table of outcomes', outcomesTable >= 0 && legendAt > outcomesTable, `${outcomesTable} ${legendAt}`);

// ---- the page ----
const page = reportDocument.reportModel(audit, { generationDate: '2026-03-14' });
const section = heading => page.sections.find(s => s.heading === heading);
const detailed = section(reportDocument.REPORT_TEXT.headings.detailed).blocks;
const pageBefore = beforeLabelIn(detailed);
const pageCustom = pageBefore - 1;
check('on the page the customisation title is an H4', pageBefore > 0 && detailed[pageCustom].type === 'heading' && detailed[pageCustom].level === 4);
check('on the page Before and each browser are H5',
	detailed[pageBefore].level === 5
	&& ['Chrome', 'Edge', 'Firefox'].every(label => detailed.some((b, at) => at > pageCustom && b.type === 'heading' && b.text === label && b.level === 5)));
const control = section(reportDocument.REPORT_TEXT.headings.documentControl).blocks.find(block => block.type === 'paragraph' && JSON.stringify(block).includes(REPORT_COPY.reading_contact.trim())) || {};
check('on the page the contact line links its email address',
	!!control.parts && control.parts.some(part => part.text === 'service.owner@example.test' && part.href === 'mailto:service.owner@example.test'),
	JSON.stringify(control));
const conformance = reportDocument.reportModel(withOutcomes, { generationDate: '2026-03-14' }).sections
	.find(s => s.heading === reportDocument.REPORT_TEXT.headings.conformance).blocks;
const pageTable = conformance.findIndex(b => b.type === 'table');
const pageLegend = conformance.findIndex(b => JSON.stringify(b).includes(JSON.stringify(legendLine).slice(1, -1)));
check('on the page the legend explains the completion marker under the table of outcomes', pageTable >= 0 && pageLegend > pageTable, `${pageTable} ${pageLegend}`);
check('on the page the baseline names the derived tools', orderedIn(JSON.stringify(page), 'JAWS', 'VoiceOver', 'TalkBack', 'Dragon', 'Read&Write'));
check('the page names the report an accessibility evaluation', page.subtitle === REPORT_TEXT.subtitle);

console.log(failures ? `\n${failures} evaluation report check(s) failed.` : '\nAll evaluation report content checks passed.');
process.exit(failures ? 1 : 0);
