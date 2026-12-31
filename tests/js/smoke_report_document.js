/* Smoke test: the report composer (report-document.js) builds the
   twelve-area report's content from an audit export, on the tracked
   template's skeleton, without Python.

   Whole-report agreement with report-kit/generate_report.py is
   tests/python/smoke_js_report_parity.py; this holds the composer's own
   rules: dates, file names, template checks, the report format, and the
   blocks it hands the Word writer.
   Run: node tests/js/smoke_report_document.js */
'use strict';

const fs = require('fs');
const path = require('path');
const { readFullSample } = require('./helpers/sample-audit.js');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const { orderedIn, orderingDetail } = require('./helpers/ordering.js');
const { REPORT_COPY, REPORT_TEXT, format: fill } = reportDocument;

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const elements = (node, local) => Array.from(node.getElementsByTagNameNS(W, local));
const wordValue = (node, name = 'val') => node?.getAttributeNS(W, name);
const paragraphText = node => elements(node, 't').map(t => t.textContent).join('');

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
const audit = readFullSample({ methodRecord: false });
const composeOptions = { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' };
const frame = writer.bodyOnlyTemplate(tagged, { libraries });
function wordPart(bytes, name) {
	const part = new libraries.PizZip(bytes).file(name).asText();
	return new libraries.DOMParser().parseFromString(part, 'application/xml');
}

// ---- dates and file names ----

const parse = value => {
	const d = reportDocument.parseReportDate(value);
	return d ? `${d.y}-${d.m}-${d.d}` : null;
};
check('report dates read ISO dates, timestamps, UK dates, months and epoch milliseconds',
	parse('2026-03-04') === '2026-3-4' && parse('2026-03-04T10:11:12.123Z') === '2026-3-4'
	&& parse('04/03/2026') === '2026-3-4' && parse('4.3.2026') === '2026-3-4' && parse('2026-03') === '2026-3-1'
	&& parse(Date.UTC(2026, 2, 4)) === '2026-3-4');
check('impossible and unreadable dates are refused',
	parse('2026-02-30') === null && parse('2025-02-29') === null && parse('soon') === null && parse('') === null && parse(true) === null);
const dates = reportDocument.resolveReportDates({ projectDetails: { auditDate: '2026-01-15' } }, '2026-03-14');
check('the audit date comes from the project, and publication falls back to the pinned generation date',
	dates.auditDate === '2026-01-15' && dates.auditDateSource === 'projectDetails.auditDate'
	&& dates.publicationDate === '2026-03-14' && dates.publicationDateSource === 'generation-date-fallback'
	&& dates.generationDateSource === 'override' && dates.reportMonth === 'January 2026');
const unpinned = reportDocument.resolveReportDates({}, null, new Date(2026, 9, 20, 12));
check('without a pinned date, today is used and the manifest says so',
	unpinned.generationDate === '2026-10-20' && unpinned.generationDateSource === 'generation-time-default'
	&& unpinned.auditDateSource === 'generation-date-fallback');
check('the report file name is the title, the report name and the publication date, safe on Windows',
	reportDocument.reportFilenameStem('Portal: "beta" <test>?', '2026-03-14') === 'Portal beta test Accessibility Evaluation Report 14.03.2026'
	&& reportDocument.reportFilenameStem('   ', '2026-03-14') === 'report Accessibility Evaluation Report 14.03.2026');
check('a publication date given as a month names the file by the month',
	reportDocument.reportFilenameStem('Portal', reportDocument.reportFilenameDate({ projectDetails: { 'publication-date': '2027-01' } }, { publicationDate: '2027-01-01' })) === 'Portal Accessibility Evaluation Report January 2027');

// ---- the template skeleton ----

check('the tracked template\'s skeleton passes the twelve-area structure checks',
	reportDocument.validateSkeleton(skeleton, fieldNames, 'tagged').status === 'passed');
const broken = skeleton.filter(p => p.text.trim() !== '[[FOLLOWUP]]' && p.text.trim() !== 'Methodology');
const brokenResult = reportDocument.validateSkeleton(broken, fieldNames.filter(name => name !== 'summary_text'), 'tagged');
check('a template missing a heading, a marker and a field fails with each named',
	brokenResult.status === 'failed'
	&& brokenResult.errors.some(e => e.message === fill(REPORT_COPY.missing_heading, { style: 'Heading 2', name: REPORT_TEXT.headings.methodology }))
	&& brokenResult.errors.some(e => e.message === fill(REPORT_COPY.missing_marker, { name: '[[FOLLOWUP]]' }))
	&& brokenResult.errors.some(e => e.message === fill(REPORT_COPY.missing_placeholder, { name: 'summary_text' })));
let refused = null;
try {
	reportDocument.compose(audit, { skeleton: broken, fieldNames, generationDate: '2026-03-14' });
} catch (error) {
	refused = error;
}
check('composing on an incomplete template stops, with the validation and readiness to report',
	refused && refused.code === 'template-validation-failed' && refused.validation.status === 'failed' && refused.readiness && refused.readiness.status === 'draft');
let unknownKit = null;
try {
	reportDocument.compose(audit, { skeleton, fieldNames, reportKit: 'invented-kit' });
} catch (error) {
	unknownKit = error;
}
check('an unknown report format is refused and the shipped one is named',
	unknownKit && unknownKit.code === 'unknown-report-kit'
	&& unknownKit.message === `${fill(REPORT_COPY.unknown_report_kit, { name: 'invented-kit' })} ${fill(REPORT_COPY.report_kit_choices, { choices: 'twelve-area' })}`);

// ---- the composed report ----

const composed = reportDocument.compose(audit, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' });
const blocks = composed.model.body;
const textOf = block => (block.runs || []).map(run => run.text).join('');
const headingTexts = blocks.filter(b => b.type === 'heading').map(b => `${b.level}:${textOf(b)}`);
check('the report opens with the project title as its level 1 heading, as plain text rather than a link',
	blocks[0].type === 'heading' && blocks[0].level === 1 && textOf(blocks[0]) === 'Sample Accessibility Test Portal'
	&& !blocks[0].runs.some(run => run.href));
check('the address still prints in the scope introduction',
	blocks.some(b => b.type === 'paragraph' && textOf(b).includes('https://example.test/accessibility-test-portal')));
const sectionOrder = [`2:${REPORT_TEXT.headings.methodology}`, `2:${REPORT_TEXT.headings.automated}`, `2:${REPORT_TEXT.headings.detailed}`, `3:${require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(reportDocument.KIT_ID).manual.areas[0].label}`, `2:${REPORT_TEXT.headings.followUp}`];
check('the sections follow the template\'s order', orderedIn(headingTexts, ...sectionOrder), orderingDetail(headingTexts, ...sectionOrder));
check('no template marker or field tag reaches the report',
	!JSON.stringify(blocks.map(textOf)).match(/\[\[(CONFORMANCE|AUTOMATED|FOLLOWUP)\]\]|\{\{/));
const lists = blocks.filter(b => b.type === 'list');
const nested = lists.find(list => list.items.some(item => item.children && item.children.items.some(child => child.children)));
check('automated findings nest scope, description and criteria as three list levels', !!nested);
const criterion = nested && nested.items[0].children.items[0].children.items[0];
check('a criterion links to its WCAG 2.2 understanding anchor',
	criterion && /^https:\/\/www\.w3\.org\/TR\/WCAG22\/#/.test(criterion.runs[0].href || ''));
const address = 'https://example.test/library';
const linkedAudit = {
	projectDetails: { automatedTools: ['axe'] },
	samplePages: [{ id: 'library', name: 'Library', url: address }, { id: 'desk', name: 'Help desk' }, { id: 'home', name: 'Home' }],
	findings: [{ id: 1, section: 'p1-automated', tool: 'axe', pages: ['library', 'desk'], description: 'Search has no label.' }],
};
const linked = reportDocument.compose(linkedAudit, { skeleton, fieldNames }).model.body;
const scope = linked.filter(block => block.type === 'list').flatMap(block => block.items)
	.find(item => item.children?.items.some(child => textOf(child) === linkedAudit.findings[0].description));
check('only the addressed page in a finding scope is linked in Word',
	scope?.runs.map(run => run.text).join('') === 'Library and Help desk'
	&& scope.runs.filter(run => run.href).length === 1 && scope.runs.find(run => run.href === address).text === 'Library');
const reportPage = require('../../app/report-exports.js').buildReportPage(reportDocument.reportModel(linkedAudit));
check('the HTML finding scope links the same page and keeps the same list wording',
	reportPage.includes(`<a href="${address}">Library</a> and Help desk`));
const images = blocks.filter(b => b.type === 'image');
check('every picture carries alternative text and a maximum width',
	images.length === composed.images.inserted && images.every(b => b.alt && b.maxWidthMm && b.bytes && b.bytes.length));
// A screenshot's page-view label closes both descriptions.
const viewAudit = JSON.parse(JSON.stringify(audit));
const viewFinding = viewAudit.findings.find(f => f.section === 'p1-automated' && (f.images || []).length);
viewFinding.screenshotView = 'Page shown in greyscale';
const viewQid = 'q-p1-alttext-exists';
viewAudit.checklist[viewQid].imageView = 'Page shown in greyscale';
const viewBlocks = reportDocument.compose(viewAudit, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body;
const textsOf = body => body.filter(b => b.type === 'paragraph').map(textOf);
const altsOf = body => body.filter(b => b.type === 'image').map(b => b.alt);
const VIEW_LABEL = 'Page shown in greyscale';
const plainBlocks = reportDocument.compose(JSON.parse(JSON.stringify(audit)), { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body;
const captionsOf = source => {
	const bytes = writer.render(frame, reportDocument.compose(source, composeOptions).model, { libraries }).bytes;
	return elements(wordPart(bytes, 'word/document.xml'), 'p')
		.filter(p => wordValue(elements(p, 'pStyle')[0]) === 'Caption').map(paragraphText).filter(caption => caption.startsWith('Figure '));
};
const numberedInOrder = captions => captions.every((caption, at) => caption.startsWith(`Figure ${at + 1}. `));
const viewCaptions = captionsOf(viewAudit);
const viewAlts = altsOf(viewBlocks);
check('every screenshot has a numbered caption, and a finding\'s names its tool and page view',
	viewCaptions.length === viewAlts.length && numberedInOrder(viewCaptions)
	&& viewCaptions.some(caption => caption.includes(viewFinding.tool) && caption.includes(VIEW_LABEL)));
const labelledAlts = altsOf(viewBlocks).filter(alt => alt.endsWith(`. ${VIEW_LABEL}`));
check('the labelled automated and manual screenshots carry the label as their own final sentence',
	labelledAlts.length === 2 && !labelledAlts.some(alt => alt.includes('..')));
check('screenshots and text without a label read exactly as before',
	JSON.stringify(altsOf(viewBlocks).map(alt => alt.endsWith(`. ${VIEW_LABEL}`) ? alt.slice(0, -`. ${VIEW_LABEL}`.length) : alt).map(alt => alt.replace(/\.$/, '')))
		=== JSON.stringify(altsOf(plainBlocks).map(alt => alt.replace(/\.$/, '')))
	&& textsOf(viewBlocks).length === textsOf(plainBlocks).length);
// The label belongs to the first screenshot of a finding only, and an
// alternative text built from the context alone does not repeat it.
const OTHER_SHOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAD0lEQVR42mP4z8Dwn4EBAAv2Af8Jc1wPAAAAAElFTkSuQmCC';
const multiAudit = JSON.parse(JSON.stringify(audit));
const multiAutomated = multiAudit.findings.filter(f => f.section === 'p1-automated');
multiAutomated[0].images.push(OTHER_SHOT);
multiAutomated[0].screenshotView = VIEW_LABEL;
multiAutomated[1].images = [multiAutomated[0].images[0]];
delete multiAutomated[1].image;
multiAutomated[1].description = '';
delete multiAutomated[1].screenshotCaption;
multiAutomated[1].screenshotView = 'Page shown blurred';
const multiBlocks = reportDocument.compose(multiAudit, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body;
const multiAlts = altsOf(multiBlocks);
const multiCaptions = captionsOf(multiAudit);
check('of a finding\'s two screenshots only the first caption and the first alternative text carry the label',
	multiAlts.filter(alt => alt.includes(VIEW_LABEL)).length === 1
	&& multiCaptions.filter(caption => caption.includes(VIEW_LABEL)).length === 1
	&& multiCaptions.length === multiAlts.length && numberedInOrder(multiCaptions)
	&& multiAlts.length === images.length + 2);
const contextAlts = multiAlts.filter(alt => alt.includes('Page shown blurred'));
check('an alternative text built from the context states the label once',
	contextAlts.length === 1 && contextAlts[0].endsWith('. Page shown blurred') && contextAlts[0].split('Page shown blurred').length === 2, contextAlts.join(' | '));
check('one contact paragraph covers questions and alternative formats',
	blocks.filter(b => b.role === 'Contact' && textOf(b).startsWith(REPORT_COPY.reading_contact)).length === 1
	&& !blocks.some(b => textOf(b).startsWith(reportDocument.STRUCTURE.altFormatPrefix) || textOf(b).startsWith(REPORT_TEXT.contactLine)));
check('mailto links are written for contacts reachable by email',
	JSON.stringify(blocks).includes('"href":"mailto:service.owner@example.test"'));
check('core properties are rebuilt from the audit, not inherited from the template',
	composed.model.core.title.startsWith('Sample Accessibility Test Portal ')
	&& !!composed.model.core.author && composed.model.core.modified === '2026-03-14'
	&& composed.metadata.modified === '2026-03-14T00:00:00+00:00'
	&& composed.model.language === 'en-GB');
check('plain field values are offered to organisation templates',
	composed.model.fields.project_title === 'Sample Accessibility Test Portal' && 'report_month' in composed.model.fields);
check('the file name uses the publication date', composed.fileStem === 'Sample Accessibility Test Portal Accessibility Evaluation Report 14.03.2026');
const withoutCover = reportDocument.compose(audit, { skeleton, fieldNames, generationDate: '2026-03-14', includeCover: false });
check('the cover can be left out for an organisation template that carries its own',
	withoutCover.model.body[0].type === 'heading' && withoutCover.model.body[0].level === 2 && textOf(withoutCover.model.body[0]) === REPORT_TEXT.headings.documentControl);

// ---- images the report cannot take ----

const webp = reportDocument.imageFromDataUrl('data:image/webp;base64,UklGRgAAAABXRUJQ');
check('a WebP screenshot is skipped with how to fix it',
	webp.status === 'skipped' && webp.message === fill(REPORT_COPY.image_unsupported, { format: 'image/webp' }));
check('a WebP or SVG screenshot is offered for conversion, and a picture Word takes or a missing one is not',
	reportDocument.imageNeedsConversion('data:image/webp;base64,UklGRgAAAABXRUJQ')
	&& reportDocument.imageNeedsConversion('data:image/svg+xml;base64,PHN2Zy8+')
	&& !reportDocument.imageNeedsConversion('data:image/png;base64,iVBORw0KGgo=')
	&& !reportDocument.imageNeedsConversion('data:image/gif;base64,R0lGODlh')
	&& !reportDocument.imageNeedsConversion('') && !reportDocument.imageNeedsConversion(null)
	&& !reportDocument.imageNeedsConversion('https://example.test/shot.webp'));
check('broken image data is reported as failed', reportDocument.imageFromDataUrl('data:image/png;base64,***').status === 'failed');
check('a missing image is skipped', reportDocument.imageFromDataUrl('').status === 'skipped');

// ---- what each finding prints ----

const StatementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const QuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
const covered = { ...audit, criterionCoverage: StatementData.deriveCoverage(audit, QuestionBank) };
const coveredBody = reportDocument.compose(covered, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body;
const coveredTexts = coveredBody.map(textOf);
const altAt = coveredTexts.indexOf(reportDocument.QUESTION_HEADING_LABELS['q-p1-alttext-exists']);
check('a failing check is a real heading in the Word report, one level below its area heading',
	altAt >= 0 && coveredBody[altAt].type === 'heading' && coveredBody[altAt].level === 4);
const following = coveredBody.slice(altAt + 1);
const checkBody = following.slice(0, following.findIndex(block => block.type === 'heading'));
check('a failing check prints its location, then its criterion with its evidence',
	checkBody[0]?.role === 'FindingLocation'
	&& checkBody.some((b, i) => b.role === 'FindingCriterion' && i > 1 && textOf(b).includes('1.1.1') && checkBody[i + 1]?.type === 'image'));
check('a failing check with a recommendation prints what to change',
	coveredTexts.slice(altAt, altAt + 10).some(text => text.startsWith(fill(REPORT_COPY.finding_recommendation, { recommendation: 'Add meaningful alternative text' }))));
// A pack can still assign several decisive links to one check.
const multiple = JSON.parse(JSON.stringify(covered));
multiple.criterionCoverage.criteria.slice(1, 3).forEach(row => {
	row.questionIds.push('q-p1-alttext-exists');
	row.failureQuestionIds.push('q-p1-alttext-exists');
	row.status = 'failing';
});
const multipleBody = reportDocument.compose(multiple, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body;
check('a check failing several criteria names each of them',
	multipleBody.map(textOf).some(text => text.startsWith(REPORT_COPY.finding_criteria.split('{criteria}')[0])
		&& (text.match(/\b\d\.\d{1,2}\.\d{1,2}\b/g) || []).length >= 3));

// The same cases as tests/python/smoke_report_browser_provenance.py.
const notInFirefox = fill(require(path.join(ROOT, 'app', 'report-content-contract.js')).contract.browser.prose.provenanceDiffered, { observed: 'Google Chrome', missing: 'Firefox' });
require('./helpers/browser-coverage-audits.js').cases().forEach(entry => {
	// The note is inside a nested list, so the whole model is read.
	const text = JSON.stringify(reportDocument.compose(entry.audit, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body);
	check(`when ${entry.name}, the report ${entry.claimed ? 'names' : 'does not name'} the other browser as clear`, text.includes(notInFirefox) === entry.claimed);
});

// A finding logged by hand with no check behind it prints in the Word report
// and in the page model the HTML report and the full preview share.
const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const logged = JSON.parse(JSON.stringify(covered));
logged.findings.push(
	{ id: 9001, section: 'manual', wcag: '1.4.1', wcagText: '1.4.1 Use of Color', description: 'The invented chart key relies on colour.', pages: [logged.samplePages[0].id], severity: 'serious', images: [PICTURE] },
	{ id: 9002, section: 'manual', wcag: 'custom', wcagText: '', description: 'The invented notice disappears.', pages: [] },
);
const loggedOptions = { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' };
const loggedWord = reportDocument.compose(logged, loggedOptions).model.body
	.map(block => (block.type === 'image' ? 'picture' : textOf(block))).filter(Boolean);
const loggedPage = [].concat(...reportDocument.buildReportModel(logged, loggedOptions).page().sections.map(section => section.blocks))
	.flatMap(block => (block.type === 'figure' ? [block.caption, 'picture'] : [block.text || (block.parts || []).map(part => part.text).join('')])).filter(Boolean);
const colourArea = reportDocument.createComposer(logged).areas.find(area => area.questionIds.includes('q-p1-color-only')).label;
const loggedFinding = 'The invented chart key relies on colour.';
const loggedCriterion = fill(REPORT_COPY.finding_criterion, { criteria: '1.4.1 Use of Color' });
[['Word report', loggedWord], ['report page', loggedPage]].forEach(([surface, texts]) => {
	const evidence = surface === 'Word report' ? [logged.samplePages[0].name, 'Serious', loggedCriterion] : [loggedCriterion, logged.samplePages[0].name, 'Serious'];
	const loggedOrder = [colourArea, loggedFinding, ...evidence, 'picture', REPORT_COPY.other_findings_heading, 'The invented notice disappears.'];
	const from = texts.lastIndexOf(colourArea);
	const found = loggedOrder.reduce((at, text) => (at < 0 ? -1 : texts.findIndex((line, index) => index >= at && line.includes(text))), from);
	check(`the ${surface} prints each finding logged by hand, under its criterion's area or on its own`, found > from, texts.slice(from, from + 40).join('\n      '));
	const block = texts.slice(texts.indexOf(loggedOrder[1]), texts.indexOf(loggedOrder[1]) + 6).join(' ');
	check(`the ${surface} credits no tool with a finding logged by hand`,
		!/automated/i.test(block) && !['axe', 'WAVE'].some(tool => block.includes(tool)), block);
});

// The auditor's own observation in the Scanner is no tool's finding, and a
// criterion they recorded as passed is named beside a finding without a failure.
const observedAudit = JSON.parse(JSON.stringify(covered));
observedAudit.findings.push({ id: 9003, section: 'p1-automated', tool: 'Auditpad Scanner', wcag: '1.4.1', wcagText: '1.4.1 Use of Color', description: 'The invented map key relies on colour.',
	pages: [observedAudit.samplePages[0].id], scannerProvenance: { sourceFindings: [{ source: 'observation' }] } });
const observedComposer = reportDocument.createComposer(observedAudit);
check('an observation made in the Scanner prints with the findings logged by hand',
	JSON.stringify(observedComposer.loggedFindings().map(entry => entry.entries())).includes('The invented map key')
	&& !JSON.stringify(observedComposer.automated()).includes('The invented map key'));
const passedByHand = JSON.parse(JSON.stringify(logged));
passedByHand.criterionCoverage.criteria.find(row => row.criterion === '1.4.1').status = 'passing';
const passedTexts = reportDocument.compose(passedByHand, loggedOptions).model.body.filter(block => block.type !== 'image').map(textOf);
check('a finding on a criterion the auditor passed does not say it failed',
	passedTexts.some(text => text.includes(fill(REPORT_COPY.finding_criterion_settled, { criteria: '1.4.1 Use of Color' })))
	&& !passedTexts.some(text => text.includes(fill(REPORT_COPY.finding_criterion, { criteria: '1.4.1 Use of Color' }))));

const noBefore = JSON.parse(JSON.stringify(covered));
['customisationBeforeImage', 'beforeImage', 'image'].forEach(key => { delete noBefore.checklist['q-p3-desktop-custom'][key]; });
const noBeforeBody = reportDocument.compose(noBefore, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body;
const labelsOverBeforeImage = body => body.filter((block, index) => block.type === 'heading'
	&& body[index + 1] && body[index + 1].type === 'image' && body[index + 1].alt === REPORT_COPY.image_alt_before_customisation);
const headingCount = body => body.filter(block => block.type === 'heading').length;
check('the Before label prints only over a before screenshot',
	labelsOverBeforeImage(coveredBody).length === 1 && headingCount(noBeforeBody) === headingCount(coveredBody) - 1);

// An answer whose question the report format does not hold (a pack's own
// check, or one this Workbench has not composed) is kept with the audit but
// prints nowhere in the report, while a check the format holds still does.
const reportContract = require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(reportDocument.KIT_ID);
const heldQid = 'qx-invented-kiosk-check';
const shownQid = reportContract.manual.areas.find(area => area.questionIds.length).questionIds[0];
check('the invented held check is outside the report format', !reportContract.manual.areas.some(area => area.questionIds.includes(heldQid)));
const held = JSON.parse(JSON.stringify(audit));
held.checklist[heldQid] = { answer: 'untested', untestedReason: 'The invented kiosk was switched off', recommendation: 'Fix the invented kiosk focus order' };
held.checklist['qx-invented-gap-check'] = { answer: 'no', untestedCombinations: [{ browser: 'Invented Browser', assistiveTech: '', reason: 'The invented browser was unavailable' }] };
held.checklist[shownQid] = { answer: 'untested', untestedReason: 'The invented shown check was out of reach' };
const heldComposer = reportDocument.createComposer(held, { generationDate: '2026-03-14' });
const heldLimitations = JSON.stringify(heldComposer.limitations());
const heldFollowUp = heldComposer.followUpLines();
check('a held answer\'s reason and combination gap stay out of the testing limitations',
	!heldLimitations.includes('invented kiosk') && !heldLimitations.includes('Invented Browser'), heldLimitations);
check('a check the format holds still lists its reason under the testing limitations',
	heldLimitations.includes('The invented shown check was out of reach'), heldLimitations);
check('a held answer\'s recommendation stays out of the areas to follow up',
	!heldFollowUp.some(line => line.includes('invented kiosk')), heldFollowUp.join(' | '));

check('the severity scale is left out while no finding has a severity',
	!headingTexts.includes(`2:${REPORT_TEXT.headings.severity}`) && !(audit.findings || []).some(f => f.severity));
const graded = JSON.parse(JSON.stringify(audit));
graded.findings[0].severity = require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(reportDocument.KIT_ID).severity.levels[0].id;
const gradedHeadings = reportDocument.compose(graded, { skeleton, fieldNames, generationDate: '2026-03-14', templateName: 'tagged' }).model.body
	.filter(b => b.type === 'heading').map(b => `${b.level}:${textOf(b)}`);
check('the severity scale prints once a finding has a severity', gradedHeadings.includes(`2:${REPORT_TEXT.headings.severity}`), gradedHeadings.join(' | '));

// ---- page states ----

// The states line counts every finding the report prints on that page in
// that state. A finding shared by every page counts on the page, and a page
// that records no states prints no line.
const stateLines = data => reportDocument.createComposer(data, { generationDate: '2026-03-14' }).automated().map(textOf)
	.filter(text => text.startsWith(REPORT_COPY.states_tested.split('{page}')[0]));
const stated = JSON.parse(JSON.stringify(audit));
const statedPage = stated.samplePages[0];
const statedAutomated = stated.findings.filter(f => f.section === 'p1-automated');
statedPage.states = ['Example dialog open', 'Example errors shown'];
statedPage.stateScans = [{ id: 'manual|example menu open', label: 'Example menu open', kind: 'manual', origin: 'manual', alsoOnPage: [] }];
statedAutomated[0].pages = stated.samplePages.map(page => page.id);
statedAutomated[0].stateLabel = 'Example dialog open';
stated.findings.push({ id: 990001, section: 'p2-manual', pages: [statedPage.id], stateLabel: 'Example dialog open', description: 'An example manual finding.' });
const statedLines = stateLines(stated);
const expectedStates = [
	fill(REPORT_COPY.state_tested_issues, { state: 'Example dialog open', count: 2 }),
	fill(REPORT_COPY.state_tested_clear, { state: 'Example errors shown' }),
	fill(REPORT_COPY.state_tested_clear, { state: 'Example menu open' }),
].join('; ');
check('a page with states prints one states line, counting all printed findings in each state',
	statedLines.length === 1 && statedLines[0] === fill(REPORT_COPY.states_tested, { page: statedPage.name, states: expectedStates }), statedLines.join(' | '));
check('without page states the automated section prints no states line',
	stateLines(audit).length === 0);
// A state is never called clean while the report prints a failure in it: a
// finding stored on every page counts on each page, and a Scanner label the
// tester renamed on the findings gives way to the renamed label.
const freshStated = () => {
	const data = JSON.parse(JSON.stringify(audit));
	data.samplePages.forEach(page => { delete page.states; delete page.stateScans; });
	data.findings.forEach(f => { delete f.stateLabel; delete f.scannerStateLabel; });
	return data;
};
const observedState = freshStated();
const observedPage = observedState.samplePages[0];
const observedLabel = 'Settings dialog open';
observedPage.states = [observedLabel];
observedState.findings.push({ id: 990002, section: 'p1-automated', tool: 'Auditpad Scanner', pages: [observedPage.id],
	stateLabel: observedLabel, description: 'The example settings dialog traps focus.',
	scannerProvenance: { sourceFindings: [{ source: 'observation' }] } });
const observedLine = fill(REPORT_COPY.states_tested, { page: observedPage.name,
	states: fill(REPORT_COPY.state_tested_issue, { state: observedLabel }) });
const observedHTML = require('../../app/report-exports.js').buildReportPage(reportDocument.reportModel(observedState, loggedOptions));
const observedWord = reportDocument.compose(observedState, loggedOptions).model.body.map(textOf);
check('the Word and HTML reports count a Scanner observation in its page state',
	observedWord.includes(observedLine) && observedHTML.replace(/<[^>]+>/g, '').includes(observedLine), stateLines(observedState).join(' | '));
const sitewide = freshStated();
const sitewidePage = sitewide.samplePages[0];
const sitewideFinding = sitewide.findings.find(f => f.section === 'p1-automated');
sitewideFinding.pages = ['site-wide'];
sitewideFinding.stateLabel = 'Example banner open';
sitewidePage.states = ['Example banner open'];
check('a finding stored as on every page counts in its state on each page',
	JSON.stringify(stateLines(sitewide)) === JSON.stringify([fill(REPORT_COPY.states_tested, { page: sitewidePage.name, states: fill(REPORT_COPY.state_tested_issue, { state: 'Example banner open' }) })]),
	stateLines(sitewide).join(' | '));
const renamed = freshStated();
const renamedPage = renamed.samplePages[0];
const renamedFindings = renamed.findings.filter(f => f.section === 'p1-automated').slice(0, 2);
renamedPage.states = ['Example settings dialog open'];
renamedPage.stateScans = [{ id: 'dialog|settings', label: 'Example settings dialog open', kind: 'dialog', origin: 'detected', alsoOnPage: [] }];
renamedFindings.forEach(f => {
	f.pages = [renamedPage.id];
	f.stateLabel = 'Example preferences panel';
	f.scannerStateLabel = 'Example settings dialog open';
});
check('a Scanner state label the tester renamed on its findings is left out, and the renamed label carries the count',
	JSON.stringify(stateLines(renamed)) === JSON.stringify([fill(REPORT_COPY.states_tested, { page: renamedPage.name, states: fill(REPORT_COPY.state_tested_issues, { state: 'Example preferences panel', count: 2 }) })]),
	stateLines(renamed).join(' | '));
const shared = freshStated();
const sharedPage = shared.samplePages[0];
sharedPage.stateScans = [
	{ id: 'dialog|a', label: 'Example shared dialog open', kind: 'dialog', origin: 'detected', sharedInstanceCount: 2, alsoOnPage: [] },
	{ id: 'menu|b', label: 'Example shared menu open', kind: 'menu', origin: 'detected', sharedInstanceCount: 0, alsoOnPage: [{ ruleId: 'region', findingId: 'f-example', occurrenceId: 'o-example', holder: 'base' }] },
	{ id: 'manual|c', label: 'Example plain state', kind: 'manual', origin: 'manual', sharedInstanceCount: 0, alsoOnPage: [] },
];
const sharedPhrases = [
	fill(REPORT_COPY.state_tested_clear_shared, { state: 'Example shared dialog open' }),
	fill(REPORT_COPY.state_tested_clear_shared, { state: 'Example shared menu open' }),
	fill(REPORT_COPY.state_tested_clear, { state: 'Example plain state' }),
];
check('a state whose failures the Scanner found shared with the page says no issues beyond those listed elsewhere',
	JSON.stringify(stateLines(shared)) === JSON.stringify([fill(REPORT_COPY.states_tested, { page: sharedPage.name, states: sharedPhrases.join('; ') })]),
	stateLines(shared).join(' | '));
// Four or more states on a page print a lead-in line and one list item per
// state; three or fewer stay one line.
const many = freshStated();
const manyPage = many.samplePages[0];
manyPage.states = ['Example state one', 'Example state two', 'Example state three', 'Example state four', 'Example state five'];
const manyEntries = reportDocument.createComposer(many, { generationDate: '2026-03-14' }).automated();
const leadAt = manyEntries.findIndex(entry => entry.kind === 'paragraph' && textOf(entry) === fill(REPORT_COPY.states_tested_lead, { page: manyPage.name }));
const manyItems = leadAt >= 0 ? manyEntries.slice(leadAt + 1, leadAt + 6) : [];
check('a page with five states prints a lead-in line and five state list items',
	leadAt >= 0 && manyItems.length === 5 && manyItems.every(entry => entry.kind === 'item' && entry.level === 0)
	&& JSON.stringify(manyItems.map(textOf)) === JSON.stringify(manyPage.states.map(state => fill(REPORT_COPY.state_tested_clear, { state })))
	&& !manyEntries.slice(leadAt + 6).some(entry => entry.kind === 'item' && manyPage.states.some(state => textOf(entry) === fill(REPORT_COPY.state_tested_clear, { state }))),
	manyEntries.map(textOf).join(' | '));
// Saved page-state text loses control and direction characters before the
// report prints it.
const controlled = freshStated();
controlled.samplePages[0].states = ['Example\u0007 menu‮ open'];
check('control and bidirectional characters in a saved state label never reach the report',
	JSON.stringify(stateLines(controlled)) === JSON.stringify([fill(REPORT_COPY.states_tested, { page: controlled.samplePages[0].name, states: fill(REPORT_COPY.state_tested_clear, { state: 'Example menu open' }) })]),
	JSON.stringify(stateLines(controlled)));
// A state screenshot's alternative text names the state unless it already
// does in any letter case as whole words, and stays within the length limit
// by shortening the description, never the state name.
const altOf = (description, state) => {
	const data = freshStated();
	const f = data.findings.find(item => item.section === 'p1-automated' && (item.images || []).length);
	data.findings = data.findings.filter(item => item === f || item.section !== 'p1-automated');
	f.description = description;
	delete f.screenshotCaption;
	delete f.screenshotView;
	f.stateLabel = state;
	return reportDocument.createComposer(data, { generationDate: '2026-03-14', images: 'sources' }).automated()
		.filter(entry => entry.kind === 'image').map(entry => entry.alt)[0];
};
check('alternative text that names the state in another letter case is left as it is',
	altOf('A button inside the example dialog open on the page has no name.', 'Example Dialog Open') === 'A button inside the example dialog open on the page has no name.');
check('a state name found only inside a longer word is still added as its own sentence',
	altOf('The reopened panel has no heading.', 'Open') === 'The reopened panel has no heading. Open');
const longAlt = altOf(`${'An example description word '.repeat(12).trim()}.`, 'Example cookie settings dialog open');
check('a state sentence counts towards the alternative-text limit and keeps the whole state name',
	!!longAlt && Array.from(longAlt).length <= 240 && longAlt.endsWith('... Example cookie settings dialog open'), longAlt);

// ---- the rendered report ----

const rendered = writer.render(frame, composed.model, { libraries });
check('the Word writer renders the composed report onto the tracked template without missing fields',
	rendered.bytes.length > 0 && rendered.missingFields.length === 0 && rendered.images.length === composed.images.inserted);

function checkContents(output, label) {
	const doc = wordPart(output.bytes, 'word/document.xml');
	const styles = wordPart(output.bytes, 'word/styles.xml');
	const paragraphs = elements(doc, 'p');
	const outlines = new Map(elements(styles, 'style').map(style => [
		wordValue(style, 'styleId'), wordValue(elements(style, 'outlineLvl')[0]),
	]));
	const headings = paragraphs.filter(p => ['1', '2'].includes(outlines.get(wordValue(elements(p, 'pStyle')[0]))));
	const links = elements(doc, 'hyperlink').filter(link => wordValue(link, 'anchor'));
	const bookmarks = elements(doc, 'bookmarkStart');
	const field = elements(doc, 'instrText').find(el => /\bTOC\b/.test(el.textContent));
	const settings = wordPart(output.bytes, 'word/settings.xml');
	check(`${label}: both contents levels cover every printed heading exactly once and in order`,
		headings.length === links.length && bookmarks.length === links.length
		&& headings.some(p => outlines.get(wordValue(elements(p, 'pStyle')[0])) === '2')
		&& links.every((link, index) => {
			const heading = headings[index];
			const name = wordValue(link, 'anchor');
			const marks = bookmarks.filter(mark => wordValue(mark, 'name') === name);
			const style = wordValue(elements(link, 'rStyle')[0]);
			return marks.length === 1 && marks[0].parentNode === heading && paragraphText(link) === paragraphText(heading)
				&& elements(heading, 'bookmarkEnd').some(end => wordValue(end, 'id') === wordValue(marks[0], 'id'))
				&& elements(styles, 'style').some(s => wordValue(s, 'styleId') === style && wordValue(elements(s, 'u')[0]) === 'single');
		}));
	check(`${label}: the links are in the stored TOC result without a refresh prompt`,
		!!field && field.textContent.includes('\\h') && field.textContent.includes('\\n')
		&& elements(doc, 'fldChar').map(el => wordValue(el, 'fldCharType')).join(',') === 'begin,separate,end'
		&& !!(field.compareDocumentPosition(links[0]) & 4)
		&& !!(links.at(-1).compareDocumentPosition(elements(doc, 'fldChar').at(-1)) & 4)
		&& !elements(settings, 'updateFields').length);
	return doc;
}
const doc = checkContents(rendered, 'The default report');
const linkedReadingAudit = {
	...covered,
	samplePages: covered.samplePages.concat(linkedAudit.samplePages[0]),
	checklist: {
		...covered.checklist,
		[viewQid]: { answer: covered.checklist[viewQid].answer, pages: ['library'], observed: 'The search icon has no text alternative.' },
	},
	findings: covered.findings.concat({ ...linkedAudit.findings[0], id: 9010, pages: ['library'], images: [PICTURE] }),
	followUpItems: [{ text: 'Label the search icon.', pages: ['library'] }],
};
const linkedReading = reportDocument.compose(linkedReadingAudit, composeOptions);
const linkedOutput = writer.render(frame, linkedReading.model, { libraries });
const linkedDoc = checkContents(linkedOutput, 'The report with a linked heading');
const relationships = wordPart(linkedOutput.bytes, 'word/_rels/document.xml.rels');
const pageLinkIds = Array.from(relationships.getElementsByTagName('Relationship'))
	.filter(rel => rel.getAttribute('Target') === address).map(rel => rel.getAttribute('Id'));
const pageLinks = elements(linkedDoc, 'hyperlink').filter(link => pageLinkIds.includes(link.getAttribute('r:id'))
	&& paragraphText(link) === linkedAudit.samplePages[0].name);
const linkedHeading = pageLinks.find(link => wordValue(elements(link.parentNode, 'pStyle')[0]) === 'Heading3Compact')?.parentNode;
const headingAnchor = linkedHeading && wordValue(elements(linkedHeading, 'bookmarkStart')[0], 'name');
const contentsLink = headingAnchor && elements(linkedDoc, 'hyperlink').find(link => wordValue(link, 'anchor') === headingAnchor);
check('the same page links from findings, the picture caption and the follow-up heading',
	pageLinks.some(link => elements(link.parentNode, 'numPr').length)
	&& pageLinks.some(link => wordValue(elements(link.parentNode, 'pStyle')[0]) === 'FindingLocation')
	&& pageLinks.some(link => wordValue(elements(link.parentNode, 'pStyle')[0]) === 'Caption')
	&& !!linkedHeading && !!contentsLink
	&& paragraphText(contentsLink) === paragraphText(linkedHeading)
	&& !elements(contentsLink, 'hyperlink').length);
const shipped = require(path.join(ROOT, 'app', 'report-content-contract.js')).kitForId(reportDocument.KIT_ID);
const disabled = reportDocument.compose(covered, { ...composeOptions, kit: { ...shipped, sections: { include: { automated: false, followUp: false } } } });
const disabledDoc = checkContents(writer.render(frame, disabled.model, { libraries }), 'The report with sections switched off');
check('switching off sections leaves their headings and entries out of Word',
	!elements(disabledDoc, 'p').some(p => [REPORT_TEXT.headings.automated, REPORT_TEXT.headings.followUp].includes(paragraphText(p))));
const prompts = new Set(skeleton.filter(p => p.list && p.text.endsWith('?')).map(p => p.text));
check('no worksheet prompt prints in the Word document', !elements(doc, 'p').some(p => prompts.has(paragraphText(p))));
const reverseCoverage = {
	...covered,
	criterionCoverage: { ...covered.criterionCoverage, criteria: covered.criterionCoverage.criteria.slice().reverse() },
};
const reverseModel = reportDocument.compose(reverseCoverage, composeOptions).model;
const tableBytes = writer.render(frame, reverseModel, { libraries }).bytes;
const results = elements(wordPart(tableBytes, 'word/document.xml'), 'tbl')[0];
const resultRows = elements(results, 'tr');
const codes = resultRows.slice(1).map(row => paragraphText(elements(row, 'tc')[0]));
const outcomes = resultRows.slice(1).map(row => elements(row, 'tc')[2]);
check('the result rows follow numeric WCAG order even when the audit arrives reversed',
	codes.length === reverseCoverage.criterionCoverage.criteria.length
	&& codes.join() === codes.slice().sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join());
check('the criteria table repeats its header, keeps rows together and carries a caption',
	!!elements(resultRows[0], 'tblHeader').length && resultRows.every(row => elements(row, 'cantSplit').length === 1)
	&& wordValue(elements(results, 'tblCaption')[0]) === REPORT_TEXT.conformanceCaption
	&& wordValue(elements(results, 'tblLayout')[0], 'type') === 'fixed');
check('failing results have a bold outcome and its own bar',
	outcomes.some(cell => elements(cell, 'tcBorders').length)
	&& outcomes.filter(cell => paragraphText(elements(cell, 'p')[0]) === 'Fail').every(cell => elements(cell, 'tcBorders').length === 1)
	&& outcomes.filter(cell => elements(cell, 'tcBorders').length).every(cell => {
		const outcome = elements(cell, 'p')[0];
		return paragraphText(outcome) === 'Fail' && wordValue(elements(outcome, 'rStyle')[0]) === 'Strong'
			&& wordValue(elements(elements(cell, 'tcBorders')[0], 'left')[0], 'color') === 'auto';
	}));
const readingStyles = wordPart(tableBytes, 'word/styles.xml');
check('the reading copy lets Word choose text colours and keeps headings upright',
	elements(readingStyles, 'color').every(colour => wordValue(colour) === 'auto')
	&& elements(readingStyles, 'i').every(italic => wordValue(italic) === '0')
	&& !elements(wordPart(tableBytes, 'word/document.xml'), 'background').length);

if (failures) {
	console.error(`\n${failures} report composer check(s) failed.`);
	process.exit(1);
}
console.log('\nAll report composer checks passed.');
process.exit(0);
