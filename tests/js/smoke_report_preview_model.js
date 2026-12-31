/* Smoke test: the Word report, the HTML report and the Workbench's report
   previews say the same thing, because one composer (createComposer in
   report-document.js) builds all three.

   For a rich invented audit – a second tester, several contacts, every
   answer state, prose and structured wording, a browser customisation
   check with per-browser screenshots, combinations not tested, automated
   findings with severity, page states and screenshots, a WCAG-EM method
   record and the unresolved-review appendix – it composes the Word report
   on the tracked template and reads its text section by section, then
   checks that:
     - every sentence of the template the HTML report reprints
       (REPORT_TEXT) is the template's own;
     - the HTML report's sections carry the same text, in the same order,
       as the Word report's when the cover and Reading copy layout are out;
     - the Word report prints none of the template's guidance to the
       auditor (TEMPLATE_GUIDANCE), the sample included;
     - the Workbench's automated and criterion previews carry the same text
       as their corresponding Word sections and checks, and, on a supplied
       format, each area's preview is headed as
       the Word report heads it, on the shipped template or the format's
       own.
   A wording, order or evidence difference between any of them fails here.

   The HTML comparison uses the Word layout for an existing cover. The
   preview comparison uses the built-in Reading copy, including its
   captions and finding order. The conformance table caption is metadata
   in Word and the HTML page puts it on screen.

   Run: node tests/js/smoke_report_preview_model.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { readFullSample } = require('./helpers/sample-audit.js');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');

const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const statementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const skeleton = writer.readSkeleton(tagged, { libraries });
const fieldNames = writer.templateFieldNames(tagged, { libraries });
const T = ReportDocument.REPORT_TEXT;
const METHOD_TEXT = require(path.join(ROOT, 'app', 'workbench-method.js')).TEXT;

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

// ---- a rich invented audit ----

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// The question text the Workbench records with an export.
function criteriaSnapshot() {
	const snap = {};
	Object.entries(bank.checklistConfig || {}).forEach(([section, questions]) => questions.forEach(q => {
		if (!q.id) return;
		const add = (qq, heading) => {
			snap[qq.id] = { text: qq.text || '', reportPrompt: qq.reportPrompt || '', heading: heading || '', section, failOn: qq.failOn || '', authorityCategory: (qq.contentAuthority && qq.contentAuthority.category) || '' };
		};
		add(q, q.heading);
		if (q.subQuestion) add(q.subQuestion, q.heading);
	}));
	return snap;
}

function richAudit({ style, methodRecord }) {
	const audit = readFullSample({ methodRecord: false });
	audit.preferences = Object.assign({}, audit.preferences, { reportTextStyle: style });
	const pd = audit.projectDetails;
	pd.secondTesterEnabled = true;
	pd.secondTesterSameDepartment = false;
	pd.secondTesterDepartment = 'Example Service Team';
	pd['audit-date'] = '2026-03-02';
	pd.assistiveTech = ['NVDA', 'VoiceOver'];
	const c = audit.checklist;
	c['s-summary-text'] = { details: 'The service is largely usable.\nTwo barriers stand out.\n\nFix the keyboard trap first.' };
	c['q-p5-page-language'] = { answer: 'untested', untestedReason: 'The language attribute could not be inspected' };
	c['q-p2-keyboard-access'] = Object.assign({}, c['q-p2-keyboard-access'], {
		answer: 'no', pages: ['home'], observed: 'The filter chips cannot be reached', component: 'filter chips',
		impact: 'Keyboard users cannot filter results', browserIssues: ['Firefox'],
		untestedCombinations: [{ browser: 'Safari', assistiveTech: 'VoiceOver', reason: 'No Mac was available' }],
		recommendation: 'Make the chips focusable', image: PIXEL, screenshotCaption: 'Filter chips with no focus',
	});
	c['q-p1-alttext-exists'] = {
		answer: 'yes', passResult: 'All images had alternatives', passScope: 'every sample page',
		optionalFields: { passScreenshot: true }, image: PIXEL,
		untestedCombinations: [{ browser: 'Edge', reason: 'Edge was unavailable' }],
	};
	c['q-p1-color-only'] = { answer: 'na', naReason: 'No colour-coded content', naCaveat: 'Charts were absent from the sample' };
	c['q-p1-text-contrast'] = { answer: 'no', reportText: 'First line.\nSecond line.\n\nThird line.' };
	c['q-p5-help-section'] = { answer: 'no', observed: 'Help moves between pages', recommendation: 'Keep help in one place', pages: ['home', 'form'] };
	c['q-p3-desktop-custom'] = {
		answer: 'no', customisationBeforeImage: PIXEL, beforeImageCaption: 'Default colours',
		browserResults: [
			{ browser: 'Chrome', text: 'The extension changed the background but not the search box.', image: PIXEL },
			{ browser: 'Firefox', text: 'Custom colours were applied throughout.', image: '' },
			{ browser: 'Edge', text: 'The search box kept its white background.', image: PIXEL },
		],
	};
	c['q-p5-accessibility-statement'] = { answer: 'yes', passResult: 'A statement is linked from every page' };
	audit.findings.forEach((f, i) => {
		if (f.section !== 'p1-automated') return;
		f.severity = ['critical', 'serious', 'moderate', 'minor'][i % 4];
		f.images = [PIXEL, PIXEL];
		f.stateLabel = i % 2 ? 'Menu open' : '';
	});
	audit.scannerReviewItems = [
		{ id: 'r1', disposition: 'unresolved', description: 'Check the carousel controls', ruleId: 'region', page: 'home', pageState: 'Dialog open', screenshotState: 'not-captured', screenshotReason: 'The page blocked capture' },
		{ id: 'r2', disposition: 'unresolved' },
	];
	audit.reportReadinessOptions = { unresolvedReviewDisposition: 'appendix' };
	audit.followUpItems = (audit.followUpItems || []).concat([{ id: 'fu-help', text: 'Keep help in the footer of every page', pages: ['site-wide'], sourceRecommendations: ['q-p5-help-section'] }]);
	if (methodRecord) {
		audit.samplePages.forEach(page => { page.selectionReason = `Represents the ${page.name.toLowerCase()}`; });
		audit.samplePages.push({ id: 'random-1', name: 'Random news item', url: 'https://example.test/accessibility-test-portal/news/7', selection: 'random' });
		pd.evaluationCommissioner = 'Example Borough Council';
		pd.technologiesReliedUpon = 'HTML, CSS\nJavaScript; WAI-ARIA';
		pd.randomSampleMethod = 'Every twentieth address in the site map';
		pd.randomSampleNewContent = 'no';
		audit.processes = [{ id: 'request', name: 'Request support', steps: [{ pageId: 'home', action: 'Select Get help' }, { pageId: 'form', action: 'Send the form' }] }];
		audit.conformanceRequirements = { fullPages: { outcome: 'met', note: '' }, nonInterference: { outcome: 'not-met', note: 'The carousel cannot be paused.' }, alternateVersion: 'A text-only version' };
	}
	return audit;
}

// The audit as an export carries it: the question text and the coverage.
function exported(audit) {
	return Object.assign({}, audit, {
		criteriaSnapshot: criteriaSnapshot(),
		criterionCoverage: statementData.deriveCoverage(audit, bank),
	});
}

// ---- text, section by section ----

const clean = text => String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
const lines = text => String(text == null ? '' : text).split('\n').map(clean).filter(Boolean);
const runsText = runs => (runs || []).map(run => run.text).join('');
const IMAGE = alt => `[image] ${clean(alt)}`;

// The template's checklist prompts under each test area: its own
// paragraphs that hold no field, are no heading, are no sentence the HTML
// report reprints and are not the guidance the composer fills. The Word
// report keeps them under each area; the page does not print them.
const reprinted = new Set([
	T.subtitle, T.conformanceTarget, T.conformanceIntro, ...T.conformanceLegend, T.detailedIntro,
	T.severityIntro, ...T.severityDefinitions, T.statementInputsIntro, T.baselineHeading,
].map(clean));
const G = ReportDocument.TEMPLATE_GUIDANCE;
const guidance = new Set([].concat(...Object.values(G)).map(clean));
const prompts = new Set(skeleton
	.filter(p => !/^heading|^title$/.test(String(p.style)) && !/\{\{|\[\[/.test(p.text) && !reprinted.has(clean(p.text)) && !guidance.has(clean(p.text)))
	.map(p => clean(p.text))
	.filter(Boolean));

function wordSections(body) {
	const sections = [{ heading: '(cover)', lines: [] }];
	const push = text => lines(text).filter(line => !prompts.has(line)).forEach(line => sections[sections.length - 1].lines.push(line));
	const listItems = items => (items || []).forEach(node => {
		push(runsText(node.runs));
		if (node.children) listItems(node.children.items);
	});
	body.forEach(block => {
		if (block.type === 'heading' && block.level === 2) { sections.push({ heading: clean(runsText(block.runs)), lines: [] }); return; }
		if (block.type === 'heading' || block.type === 'paragraph') push(runsText(block.runs));
		else if (block.type === 'list') listItems(block.items);
		else if (block.type === 'image') {
			push(IMAGE(block.alt));
			if (block.caption) push(inlineText(block.caption));
		}
		else if (block.type === 'table') {
			(block.header || []).forEach(cell => push(typeof cell === 'string' ? cell : runsText(cell)));
			(block.rows || []).forEach(row => row.forEach(cell => {
				if (cell && cell.paragraphs) cell.paragraphs.forEach(p => push(runsText(p)));
				else push(runsText(cell));
			}));
		}
	});
	return sections.filter(section => section.lines.length || section.heading === '(cover)');
}

function inlineText(content) {
	return Array.isArray(content) ? content.map(part => part.text).join('') : content;
}
function pageBlockLines(blocks, out, captionAfter = false) {
	const listItems = items => (items || []).forEach(item => {
		if (typeof item === 'string') { out.push(...lines(item)); return; }
		out.push(...lines(inlineText(item.parts || item.text)));
		listItems(item.items);
	});
	(blocks || []).forEach(block => {
		if (block.type === 'heading') out.push(...lines(block.text));
		else if (block.type === 'paragraph') out.push(...(block.lines ? block.lines.flatMap(lines) : lines(inlineText(block.parts || block.text))));
		else if (block.type === 'list') listItems(block.items);
		else if (block.type === 'figure') out.push(...(captionAfter ? [IMAGE(block.alt), ...lines(block.caption)] : [...lines(block.caption), IMAGE(block.alt)]));
		else if (block.type === 'table') {
			out.push(...block.columns.map(clean));
			block.rows.forEach(row => row.map(cell => (cell && cell.fail ? cell.lines : cell)).forEach(cell => out.push(...(Array.isArray(cell) ? cell.flatMap(lines) : lines(cell)))));
		}
	});
	return out;
}

function pageSections(model, captionAfter) {
	const cover = [model.title, model.subtitle, ...model.bylines, `${model.altFormatLead}${inlineText(model.altFormatParts)}`].flatMap(lines);
	return [{ heading: '(cover)', lines: cover }].concat(model.sections.map(section => ({ heading: clean(section.heading), lines: pageBlockLines(section.blocks, [], captionAfter) })));
}

function firstDifference(a, b) {
	const at = a.findIndex((line, i) => line !== b[i]);
	const index = at < 0 ? Math.min(a.length, b.length) : at;
	return `at line ${index}: Word ${JSON.stringify(a[index])}, other ${JSON.stringify(b[index])}`;
}

// ---- the template's sentences ----

const skeletonText = skeleton.map(p => clean(p.text));
const filled = text => clean(text).replace(/\{\{\s*(?:r\s+)?[A-Za-z_]+\s*\}\}/g, '\u0001');
const filledTemplate = skeleton.map(p => filled(p.text));
check('the subtitle is the template\'s', skeleton.some(p => p.style === 'title' && clean(p.text) === T.subtitle));
check('the alternative-format sentence is the template\'s', filledTemplate.includes(filled(`${T.altFormat}{{ alt_format_contacts }}`)));
check('the contact sentence is the template\'s', filledTemplate.includes(filled(`${T.contactLine}{{ contact_line }}`)));
check('the conformance target, intro and outcome legend are the template\'s',
	[T.conformanceTarget, T.conformanceIntro, ...T.conformanceLegend].every(text => skeletonText.includes(text)));
check('the baseline heading and items are the template\'s, and its intro starts the template\'s paragraph',
	skeletonText.includes(T.baselineHeading) && skeletonText.some(text => text.startsWith(T.baselineIntro))
	&& [T.baselineAssistiveTech('{{ x }}'), T.baselineIos('{{ x }}'), T.baselineAndroid('{{ x }}')].every(text => filledTemplate.includes(filled(text))));
check('the findings, severity and statement intros and the severity scale are the template\'s',
	[T.detailedIntro, T.severityIntro, ...T.severityDefinitions, T.statementInputsIntro].every(text => skeletonText.includes(text)));
check('every piece of guidance the composer fills is the template\'s own paragraph',
	[].concat(...Object.values(G)).every(text => skeletonText.includes(clean(text)) || skeletonText.some(line => line.startsWith(T.baselineIntro) && line.endsWith(text))),
	[].concat(...Object.values(G)).filter(text => !skeletonText.includes(clean(text))).join(' | '));
check('every section heading is one of the template\'s',
	Object.values(T.headings).every(text => skeleton.some(p => p.style === 'heading 2' && clean(p.text) === text)));

// ---- the HTML report against the Word report ----

function compareReport(label, audit) {
	const source = exported(audit);
	const options = { skeleton, fieldNames, generationDate: '2026-03-14' };
	const word = ReportDocument.compose(source, options);
	const page = ReportDocument.reportModel(source, options);
	const wordList = wordSections(word.model.body);
	const sharedSections = wordList.slice(1);
	const pageList = pageSections(page, word.model.layout === 'reading-copy');
	const compared = pageList.slice(1);
	check(`${label}: the Word and HTML report covers share the project title and subtitle`,
		JSON.stringify(wordList[0].lines.slice(0, 2)) === JSON.stringify(pageList[0].lines.slice(0, 2)));
	const printedGuidance = wordList.flatMap(section => section.lines).filter(line => guidance.has(line) || line.includes(G.baselinePrompt));
	check(`${label}: the Word report prints none of the template's guidance`, !printedGuidance.length, printedGuidance.join(' | '));
	check(`${label}: the HTML report has the Word report's sections, in order`,
		JSON.stringify(compared.map(s => s.heading)) === JSON.stringify(sharedSections.map(s => s.heading)),
		`Word ${JSON.stringify(sharedSections.map(s => s.heading))}\n      page ${JSON.stringify(compared.map(s => s.heading))}`);
	compared.forEach(section => {
		const match = sharedSections.find(s => s.heading === section.heading);
		const wordLines = match ? match.lines : [];
		check(`${label}: "${section.heading}" says what the Word report says`,
			JSON.stringify(section.lines) === JSON.stringify(wordLines), firstDifference(wordLines, section.lines));
	});
	return { word, wordList };
}

const recorded = compareReport('structured wording with a method record', richAudit({ style: 'structured', methodRecord: true }));
const plain = compareReport('prose wording without a method record', richAudit({ style: 'prose', methodRecord: false }));

const recordedText = recorded.wordList.flatMap(section => section.lines).join('\n');
check('the comparison covers the method record, the limitations and the appendix',
	/Every twentieth address/.test(recordedText) && recordedText.includes(ReportDocument.REPORT_COPY.limitations_intro) && /Check the carousel controls/.test(recordedText),
	recordedText.slice(0, 200));
const plainSample = (plain.wordList.find(section => section.heading === T.headings.sample) || { lines: [] }).lines;
check('without a method record the sample still lists each page, with its reason to complete',
	plainSample.includes(METHOD_TEXT.structuredHeading) && plainSample.filter(line => line === METHOD_TEXT.reasonMissing).length === 6,
	plainSample.join(' | '));

// ---- the Workbench's previews against the Word report ----

const previewAudit = richAudit({ style: 'structured', methodRecord: true });
const { window, document, close } = bootWorkbench({
	beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(previewAudit)); },
});

function domLines(source, captionAfter = false) {
	// The hidden new-tab words belong to the preview's links, not to the report.
	const root = source.cloneNode(true);
	root.querySelectorAll('.new-tab-end + .visually-hidden').forEach(words => words.remove());
	const out = [];
	(function walk(element) {
		Array.from(element.children).forEach(child => {
			if (child.matches('p')) out.push(...lines(child.textContent));
			else if (child.matches('li')) {
				out.push(...lines(Array.from(child.childNodes).filter(node => !node.matches?.('ul, ol')).map(node => node.textContent).join('')));
				walk(child);
			} else if (child.matches('figure')) {
				const caption = child.querySelector('figcaption');
				if (caption && !captionAfter) out.push(...lines(caption.textContent));
				out.push(IMAGE(child.querySelector('img')?.getAttribute('alt')));
				if (caption && captionAfter) out.push(...lines(caption.textContent));
			} else walk(child);
		});
	}(root));
	return out;
}

const wordSection = heading => (recorded.wordList.find(s => s.heading === heading) || { lines: [] }).lines;

function wordCheckLines(areaLines, preview, groups) {
	if (!preview.closest('.linear-print-preview')) return areaLines;
	const qid = preview.querySelector('.report-preview-entry')?.dataset.previewEntryId;
	let offset = 0;
	for (const group of groups) {
		const count = pageBlockLines(ReportDocument.pageBlocks(group.entries), []).length;
		if (group.qid === qid) return areaLines.slice(offset, offset + count);
		offset += count;
	}
	throw new Error(`The printed report has no entry for ${qid}`);
}

const automatedPreview = document.querySelector('.automated-report-preview .report-preview-entry');
const automatedLines = automatedPreview ? domLines(automatedPreview, true) : [];
check('the automated preview says what the Word report\'s automated section says',
	automatedLines.length > 0 && JSON.stringify(automatedLines) === JSON.stringify(wordSection(T.headings.automated)),
	firstDifference(wordSection(T.headings.automated), automatedLines));

// Each area as the Word report prints it: the lines under its heading, up
// to the next area's.
const detailed = wordSection(T.headings.detailed);
const contract = require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(ReportDocument.KIT_ID);
const areas = contract.manual.areas.filter(area => area.anchor.kind === 'area');
function wordAreaLines(area) {
	const start = detailed.indexOf(area.label);
	const next = areas[areas.indexOf(area) + 1];
	const end = next ? detailed.indexOf(next.label) : detailed.length;
	return detailed.slice(start + 1, end);
}

let previewed = 0;
const previewModel = ReportDocument.buildReportModel(exported(previewAudit), { skeleton, readingCopy: true });
areas.concat(contract.manual.areas.filter(area => area.anchor.kind === 'section')).forEach(area => {
	const qid = area.questionIds.find(id => previewAudit.checklist[id] && previewAudit.checklist[id].answer);
	if (!qid) return;
	const opener = document.querySelector(`.add-details-btn[data-question-id="${qid}"]`);
	if (opener) opener.dispatchEvent(new window.Event('click', { bubbles: true }));
	const preview = Array.from(document.querySelectorAll('.report-preview'))
		.find(section => clean(section.querySelector('.report-preview-heading')?.textContent) === area.label);
	if (!preview) {
		check(`the ${area.label} preview is drawn`, false);
		return;
	}
	previewed += 1;
	const previewLines = Array.from(preview.querySelectorAll('.report-preview-entry')).flatMap(entry => domLines(entry, true));
	const wordLines = area.anchor.kind === 'area'
		? wordAreaLines(area)
		: wordSection(area.label).filter(line => line !== T.statementInputsIntro);
	const expected = wordCheckLines(wordLines, preview, previewModel.checkGroups(area.questionIds));
	check(`the ${area.label} preview says what the Word report says there`,
		JSON.stringify(previewLines) === JSON.stringify(expected), firstDifference(expected, previewLines));
});
check('every area with an answer was previewed', previewed >= 8, String(previewed));

close();

// ---- the previews against the Word report on a supplied format ----

// why-test: logic – preview and Word report read one model under a custom template
// The invented format leaves text contrast out of its colour area, so a
// preview composed on the shipped format, or with other options than the
// Word report's, prints a check there that the Word report does not. Each
// area is found in the Word report where its template puts it – a numbered
// area by its number, the statement inputs under their section heading –
// and the heading printed there is compared with the preview's. Written on
// the shipped template, a format's numbered areas print its own labels but
// its statement inputs keep the template's heading; on a template of its
// own, a numbered heading the format words differently from its label
// keeps the template's words.
const { inventedReportKitDocument } = require('./helpers/invented-report-kit.js');
const contentContract = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const PizZip = libraries.PizZip;

function comparePreviewsOnFormat(label, kitDocument) {
	const kit = contentContract.validateReportKitDocument(JSON.parse(JSON.stringify(kitDocument)));
	const template = kit.template ? Buffer.from(kit.template, 'base64') : tagged;
	const kitAudit = richAudit({ style: 'structured', methodRecord: true });
	kitAudit.preferences = Object.assign({}, kitAudit.preferences, { reportKit: kit.id });
	const kitWord = ReportDocument.compose(exported(kitAudit), {
		skeleton: writer.readSkeleton(template, { libraries }), fieldNames: writer.templateFieldNames(template, { libraries }), generationDate: '2026-03-14', kit,
	});
	const previewModel = ReportDocument.buildReportModel(exported(kitAudit), {
		skeleton: writer.readSkeleton(template, { libraries }), kit, readingCopy: true,
	});
	const kitSections = wordSections(kitWord.model.body);
	const kitDetailed = (kitSections.find(s => s.heading === T.headings.detailed) || { lines: [] }).lines;
	const kitAreas = kit.contract.manual.areas.filter(area => area.anchor.kind === 'area');
	const numberedAt = number => kitDetailed.findIndex(line => line.startsWith(`${number}. `));
	const wordLinesFor = area => {
		if (area.anchor.kind === 'area') {
			const next = kitAreas[kitAreas.indexOf(area) + 1];
			return kitDetailed.slice(numberedAt(area.anchor.area), next ? numberedAt(next.anchor.area) : kitDetailed.length);
		}
		const heading = kit.layout.anchors[area.anchor.kind].headings[0].names[area.anchor.section];
		// A supplied format keeps the template's guidance, which the
		// previews never show.
		const section = kitSections.find(s => s.heading === heading) || { lines: [] };
		return [heading].concat(section.lines.filter(line => line !== T.statementInputsIntro && !guidance.has(line)));
	};
	const kitBoot = bootWorkbench({
		beforeScripts(win) {
			win.FettleReportKitDocuments = win.JSON.parse(JSON.stringify([kitDocument]));
			win.localStorage.setItem('a11yAuditData', JSON.stringify(kitAudit));
		},
	});
	let kitPreviewed = 0;
	kit.contract.manual.areas.forEach(area => {
		const qid = area.questionIds.find(id => kitAudit.checklist[id] && kitAudit.checklist[id].answer);
		if (!qid) return;
		const opener = kitBoot.document.querySelector(`.add-details-btn[data-question-id="${qid}"]`);
		if (opener) opener.dispatchEvent(new kitBoot.window.Event('click', { bubbles: true }));
		const [heading, ...wordLines] = wordLinesFor(area);
		const preview = Array.from(kitBoot.document.querySelectorAll('.report-preview'))
			.find(section => section.querySelector(`.report-preview-entry[data-preview-entry-id="${qid}"]`));
		if (!preview) {
			check(`${label}: the ${area.label} preview is drawn`, false);
			return;
		}
		kitPreviewed += 1;
		const expected = [heading, ...wordCheckLines(wordLines, preview, previewModel.checkGroups(area.questionIds))];
		const previewLines = lines(preview.querySelector('.report-preview-heading').textContent)
			.concat(Array.from(preview.querySelectorAll('.report-preview-entry')).flatMap(entry => domLines(entry)));
		check(`${label}: the ${area.label} preview says what the Word report says there, under the same heading`,
			JSON.stringify(previewLines) === JSON.stringify(expected), firstDifference(expected, previewLines));
	});
	check(`${label}: every area with an answer was previewed`, kitPreviewed >= 9, String(kitPreviewed));
	kitBoot.close();
	// The HTML report reads the same model, so each numbered area carries the
	// heading the Word report prints over it.
	const kitPage = ReportDocument.buildReportModel(exported(kitAudit), { skeleton: writer.readSkeleton(template, { libraries }), kit }).page();
	const pageDetailed = kitPage.sections.find(section => clean(section.heading) === T.headings.detailed) || { blocks: [] };
	const pageHeadings = pageDetailed.blocks.filter(block => block.type === 'heading' && block.level === 3).map(block => clean(block.text))
		.filter(text => /^\d+\. /.test(text));
	const wordHeadings = kitAreas.map(area => kitDetailed[numberedAt(area.anchor.area)]).filter(Boolean).map(clean);
	check(`${label}: the HTML report heads each numbered area as the Word report does`,
		pageHeadings.length > 0 && JSON.stringify(pageHeadings) === JSON.stringify(wordHeadings), firstDifference(wordHeadings, pageHeadings));
}

comparePreviewsOnFormat('on a supplied format written on the shipped template', inventedReportKitDocument());

// The shipped template with one numbered heading worded as a question.
const REWORDED = ['5. Keyboard access and focus', '5. Can every control be reached and used from the keyboard?'];
const ownZip = new PizZip(tagged);
const ownXml = ownZip.file('word/document.xml').asText();
check('the template to reword carries the numbered heading once', ownXml.split(`>${REWORDED[0]}<`).length === 2);
ownZip.file('word/document.xml', ownXml.replace(`>${REWORDED[0]}<`, `>${REWORDED[1]}<`));
comparePreviewsOnFormat('on a supplied format with its own template', Object.assign(inventedReportKitDocument(), {
	schemaVersion: 2,
	layout: { schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: ReportDocument.KIT_ID },
	template: ownZip.generate({ type: 'nodebuffer' }).toString('base64'),
}));
console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
