/* Smoke test: an organisation's own Word template is checked, mapped and
   used (report-template-check.js over report-docx-writer.js).

   Every template here is invented, built in memory from the tracked
   template's body-only copy (tests/js/helpers/invented-templates.js): a template with no body anchor, its own
   {{ }} fields and a named content control in body and header; one with
   two anchors; one with an unreadable field; one with macros; a .dotx; a
   file that is not Word at all; and one with no styles of its own.
   Run: node tests/js/smoke_template_check.js */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const templateCheck = require(path.join(ROOT, 'app', 'report-template-check.js'));
const { orderedIn } = require('./helpers/ordering');

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const { PizZip } = libraries;

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const fettleFieldNames = reportDocument.REQUIRED_TEMPLATE_FIELDS.concat(['audit_target_label']);
const options = { libraries, fettleFieldNames };
const { makeTemplate, houseTemplate, para, control, MACRO_CONTENT_TYPE, TEMPLATE_CONTENT_TYPE } = require('./helpers/invented-templates');

const documentText = bytes => new PizZip(bytes).file('word/document.xml').asText();
const headerText = bytes => {
	const file = new PizZip(bytes).file('word/header1.xml');
	return file ? file.asText() : '';
};
// A catalogue entry with its {name} slots filled.
const filled = (template, slots) => Object.entries(slots).reduce((text, [name, value]) => text.split(`{${name}}`).join(value), template);
// A message built from a catalogue entry around details the check writes.
const aroundDetails = (message, template, slot) => {
	const [head, tail] = template.split(`{${slot}}`);
	return message.startsWith(head) && message.endsWith(tail) && message.length > head.length + tail.length;
};
const visibleText = xmlText => Array.from(xmlText.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)).map(m => m[1]).join('');

// ---- a house template with no anchor, its own fields and controls ----

const house = houseTemplate();
const houseResult = templateCheck.check(house, options);
check('a template with no body anchor is ready, and asks where the report goes',
	houseResult.status === 'ready' && houseResult.needsPlacement === true && houseResult.errors.length === 0,
	JSON.stringify(houseResult.errors));
check('its own fields and named content controls are listed, header included, without Auditpad\'s own',
	JSON.stringify(houseResult.ownFields.map(f => [f.name, f.kind])) === JSON.stringify([
		['title', 'field'], ['client_name', 'field'], ['report_date', 'field'], ['Auditor', 'control'], ['Reference', 'control'],
	]), JSON.stringify(houseResult.ownFields));
check('a content control reports its placeholder text',
	houseResult.ownFields.find(f => f.name === 'Auditor').text === 'Click or tap here to enter text.');
check('its top-level paragraphs are offered as places for the report, numbered in order',
	houseResult.paragraphs.length === 5 && houseResult.paragraphs[3].text === 'Generated sections go here.' && houseResult.paragraphs[3].index === 3,
	JSON.stringify(houseResult.paragraphs));
const colourWarning = houseResult.warnings.find(w => w.code === 'colour-override');
check('a Normal style colour that Word shows in table header rows is warned about, with the fix',
	colourWarning && colourWarning.message === filled(templateCheck.COPY.colourOverride, { normal: 'Normal', table: 'House Findings' }),
	JSON.stringify(houseResult.warnings));

const suggested = templateCheck.suggestMapping(houseResult);
check('the suggested mapping puts the report at the end and matches fields by name alone',
	JSON.stringify(suggested) === JSON.stringify({
		placement: { mode: 'end' },
		fields: { title: 'report_title', client_name: '', report_date: 'publication_date', Auditor: 'tester_name', Reference: '' },
	}), JSON.stringify(suggested));
check('suggesting twice gives the same mapping',
	JSON.stringify(templateCheck.suggestMapping(houseResult)) === JSON.stringify(suggested));

const stale = templateCheck.normaliseMapping({
	placement: { mode: 'replace', paragraph: 3, text: 'Something else' },
	fields: { client_name: 'organisation', report_date: 'not-a-field', gone: 'organisation' },
}, houseResult);
check('a stored mapping keeps only what the template still offers',
	JSON.stringify(stale) === JSON.stringify({
		placement: { mode: 'end' },
		fields: { title: 'report_title', client_name: 'organisation', report_date: '', Auditor: 'tester_name', Reference: '' },
	}), JSON.stringify(stale));

// ---- the house template, used ----

const audit = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json'), 'utf8'));
const composed = reportDocument.compose(audit, {
	skeleton: writer.readSkeleton(tagged, { libraries }),
	fieldNames: writer.templateFieldNames(tagged, { libraries }),
	templateName: 'report-kit/report_template_tagged.docx',
	generationDate: '2026-03-14',
});
const values = templateCheck.fieldValues(composed);
check('Auditpad\'s values for a template\'s own fields come from the composed report',
	values.report_title === composed.metadata.title && values.publication_date === '14 March 2026'
	&& values.project_title === composed.model.fields.project_title && values.standard === 'WCAG 2.2 AA',
	JSON.stringify(values));

const mapping = {
	placement: { mode: 'replace', paragraph: 3, text: 'Generated sections go here.' },
	fields: { title: 'report_title', client_name: 'organisation', report_date: 'publication_date', Auditor: 'tester_name', Reference: '' },
};
const prepared = templateCheck.prepare(house, mapping, composed, houseResult, { libraries });
check('preparing keeps a placement whose paragraph still matches',
	JSON.stringify(prepared.mapping.placement) === JSON.stringify(mapping.placement));
const rendered = writer.render(prepared.templateBytes, prepared.model, { libraries });
const outBody = visibleText(documentText(rendered.bytes));
const outHeader = visibleText(headerText(rendered.bytes));
check('the report replaces the chosen paragraph, between the template\'s own text',
	orderedIn(outBody, 'About this report', 'Executive summary', 'This closing note stays after the report.')
	&& !outBody.includes('Generated sections go here.'), outBody.slice(0, 400));
check('mapped fields are filled in body and header',
	outBody.startsWith(composed.metadata.title)
	&& outBody.includes(`Prepared for ${values.organisation} on 14 March 2026.`)
	&& outHeader.includes(`House report – ${composed.metadata.title} – `), outHeader);
check('a mapped content control shows the value in place of its placeholder, and an unmapped one is left as it was',
	outBody.includes(values.tester_name) && !outBody.includes('Click or tap here to enter text.')
	&& outHeader.endsWith('Reference')
	&& !/<w:showingPlcHdr\/>[\s\S]*?Auditor/.test(documentText(rendered.bytes)), outHeader);
check('nothing is left unfilled', rendered.missingFields.length === 0 && !/\{\{/.test(outBody + outHeader),
	JSON.stringify(rendered.missingFields));

const blankMapping = { placement: { mode: 'end' }, fields: { title: '', client_name: '', report_date: '', Auditor: '', Reference: '' } };
const blank = templateCheck.prepare(house, blankMapping, composed, houseResult, { libraries });
const blankOut = writer.render(blank.templateBytes, blank.model, { libraries });
const blankBody = visibleText(documentText(blankOut.bytes));
check('fields mapped to nothing are left blank, and the report goes at the end',
	blankBody.includes('Prepared for  on .') && orderedIn(blankBody, 'This closing note stays after the report.', 'Executive summary')
	&& blankOut.missingFields.length === 0, blankBody.slice(0, 300));

// ---- placement ----

const placedEnd = writer.placeBody(house, { mode: 'end' }, { libraries });
check('placing at the end adds one {{@body}} paragraph before the section properties',
	(documentText(placedEnd).match(/\{\{@body\}\}/g) || []).length === 1
	&& /\{\{@body\}\}<\/w:t><\/w:r><\/w:p><w:sectPr/.test(documentText(placedEnd))
	&& templateCheck.check(placedEnd, options).needsPlacement === false);
let missingPlace = null;
try { writer.placeBody(house, { mode: 'replace', paragraph: 40 }, { libraries }); } catch (error) { missingPlace = error.message; }
check('placing on a paragraph that is not there is refused with the writer\'s own message',
	missingPlace === writer.COPY.placementMissing);

// ---- templates that cannot be used ----

const twoAnchors = templateCheck.check(makeTemplate({ body: para('{{@body}}') + para('{{@body}}') }), options);
check('a body anchor marked twice blocks the template, saying so',
	twoAnchors.status === 'blocked' && twoAnchors.errors.some(e => e.code === 'body-anchor'), JSON.stringify(twoAnchors.errors));
const unreadable = templateCheck.check(makeTemplate({ body: para('{{@body}}') + para('Prepared for {{client_name}') }), options);
check('a field docxtemplater cannot read blocks the template, naming the problem',
	unreadable.status === 'blocked' && unreadable.errors.some(e => e.code === 'fields-unreadable' && aroundDetails(e.message, templateCheck.COPY.fieldsUnreadable, 'details')),
	JSON.stringify(unreadable.errors));
const macros = templateCheck.check(makeTemplate({ contentType: MACRO_CONTENT_TYPE }), options);
check('a macro-enabled document is refused with the change to make',
	macros.status === 'blocked' && macros.errors[0].code === 'macros' && macros.errors[0].message === writer.COPY.macros);
const vba = templateCheck.check(makeTemplate({ extraFiles: { 'word/vbaProject.bin': 'x' } }), options);
check('a package carrying a macro project is refused too', vba.status === 'blocked' && vba.errors[0].code === 'macros');
const notWord = templateCheck.check(Buffer.from('This is not a Word document.'), options);
check('a file that is not Word is refused in plain terms',
	notWord.status === 'blocked' && notWord.errors[0].message === templateCheck.COPY.notWord);

// ---- templates that can be used, with notes ----

const dotx = makeTemplate({ contentType: TEMPLATE_CONTENT_TYPE });
const dotxResult = templateCheck.check(dotx, options);
check('a Word template file (.dotx) is accepted', dotxResult.status === 'ready' && dotxResult.inspection.kind === 'template');
const dotxOut = writer.render(dotx, { body: [{ type: 'paragraph', runs: [{ text: 'Body' }] }], fields: {}, language: 'en-GB' }, { libraries });
check('a report rendered from a .dotx is a Word document, not a template',
	/wordprocessingml\.document\.main\+xml/.test(new PizZip(dotxOut.bytes).file('[Content_Types].xml').asText()));
const bare = templateCheck.check(makeTemplate({ styles: null }), options);
check('a template with no styles of its own is usable, and says Word\'s built-in styles are used',
	bare.status === 'ready' && bare.warnings.some(w => w.code === 'no-styles'), JSON.stringify(bare.warnings));
const plain = templateCheck.check(makeTemplate({ styles: text => text.replace(/<w:style [^>]*w:styleId="Heading[234]"[\s\S]*?<\/w:style>/g, '') }), options);
const headingWarning = plain.warnings.find(w => w.code === 'headings-missing');
check('missing heading styles are named together',
	plain.status === 'ready' && headingWarning && aroundDetails(headingWarning.message, templateCheck.COPY.headingsMissingMany, 'styles')
		&& ['Heading 2', 'Heading 3', 'Heading 4'].every(name => headingWarning.message.includes(name)),
	JSON.stringify(plain.warnings));
const own = templateCheck.check(makeTemplate({ body: para('{{project_title}} for {{organisation}}') + control('tester_name', 'Name') + para('{{@body}}') }), options);
check('Auditpad\'s own field names are not offered for mapping',
	own.ownFields.length === 0 && own.needsPlacement === false, JSON.stringify(own.ownFields));
const ownPrepared = templateCheck.prepare(makeTemplate({ body: para('{{project_title}} for {{organisation}}') + control('tester_name', 'Name') + para('{{@body}}') }),
	null, composed, own, { libraries });
const ownOut = visibleText(documentText(writer.render(ownPrepared.templateBytes, ownPrepared.model, { libraries }).bytes));
check('a field or content control named after an Auditpad value fills itself',
	ownOut.startsWith(`${composed.model.fields.project_title} for ${values.organisation}${composed.model.fields.tester_name}`), ownOut.slice(0, 200));

if (failures) {
	console.error(`\n${failures} check(s) failed.`);
	process.exit(1);
}
console.log('\nAll template check smokes passed.');
process.exit(0);
