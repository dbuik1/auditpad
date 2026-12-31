/* Smoke test: a version 4 report format, whose parts come in any order,
   nested, with the organisation's own fixed text, prints the same in the
   Word file, the HTML report and the Workbench's preview.

   why-test: logic – three outputs of one structure, and findings a format leaves out

   Covered, with invented formats and invented audit answers only:
     - a browser customisation part made of a before section, an image and
       then a part per browser reads the same, in the same order, in the
       written Word file, the HTML report and the preview;
     - a format naming every value, block, image and repeat there is
       composes for a full audit and for an empty one;
     - a finding the format prints nowhere is named in the final review,
       including one from a question pack's own check, while a check kept
       from a pack no longer loaded is not;
     - a structure that names something unknown, nests what an audit does
       not relate, or prints severity without a severity scale is refused.

   Run: node tests/js/smoke_report_structure.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { readFullSample } = require('./helpers/sample-audit.js');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');
const { text, section, block, repeat, formatDocument, customisationFormat, everyPartFormat } = require('./helpers/invented-structure.js');

const fs = require('fs');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const ReportExports = require(path.join(ROOT, 'app', 'report-exports.js'));
const contentContract = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const { JSDOM } = require('jsdom');

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const skeleton = writer.readSkeleton(tagged, { libraries });
const fieldNames = writer.templateFieldNames(tagged, { libraries });

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const copyOf = value => JSON.parse(JSON.stringify(value));
const clean = value => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
const validKit = document => contentContract.validateReportKitDocument(copyOf(document));

function auditFor(kitId) {
	const audit = readFullSample();
	audit.preferences = Object.assign({}, audit.preferences, { reportKit: kitId });
	audit.checklist['q-p3-desktop-custom'] = {
		answer: 'no', customisationBeforeImage: PIXEL, beforeImageCaption: 'Default colours',
		browserResults: [
			{ browser: 'Chrome', text: 'The search box kept its white background.', image: PIXEL },
			{ browser: 'Firefox', text: 'Custom colours were applied throughout.', image: '' },
		],
	};
	return audit;
}

function writtenWord(audit, kit) {
	const composed = ReportDocument.compose(audit, { skeleton, fieldNames, generationDate: '2026-03-14', kit });
	const rendered = writer.render(writer.bodyOnlyTemplate(tagged, { libraries }), composed.model, { libraries });
	const xml = new libraries.PizZip(rendered.bytes).file('word/document.xml').asText();
	return new JSDOM(xml, { contentType: 'application/xml' }).window.document;
}

// Every paragraph in document order, as its text or [image] for a picture.
function wordLines(document) {
	return [...document.getElementsByTagName('w:p')].flatMap(p => {
		const fields = Array.from(p.getElementsByTagName('w:fldSimple'));
		if (fields.some(field => /^SEQ Figure\b/.test(field.getAttribute('w:instr').trim()))) return ['[figure caption]'];
		const words = clean([...p.getElementsByTagName('w:t')].map(t => t.textContent).join(''));
		return (words ? [words] : []).concat([...p.getElementsByTagName('w:drawing')].map(() => '[image]'));
	});
}

// The page and the preview list a figure's own caption with the picture.
function domLines(root) {
	const out = [];
	(function walk(element) {
		[...element.children].forEach(child => {
			if (child.matches('nav, style, script')) return;
			if (child.matches('figure')) {
				const caption = child.querySelector('figcaption');
				if (caption) out.push(clean(caption.textContent));
				out.push('[image]');
			} else if (child.matches('h1, h2, h3, h4, h5, h6, p, li')) out.push(clean(child.textContent));
			else walk(child);
		});
	}(root));
	return out.filter(Boolean);
}

const between = (lines, from, to) => (lines.includes(from) && lines.includes(to) ? lines.slice(lines.indexOf(from), lines.indexOf(to)) : lines);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- one structure, three outputs ----

const PART = ['3. Browser customisation', '4. Issues by severity'];
const EXPECTED = [
	'3. Browser customisation',
	'We changed the colours, text size and spacing in each browser.',
	'3.1 Before',
	'The home page as it first opens.',
	'The page before any change',
	'[image]',
	'3.2 Google Chrome',
	'The search box kept its white background.',
	'[image]',
	'3.3 Firefox',
	'Custom colours were applied throughout.',
	'3.4 Microsoft Edge',
	'[to be completed]',
];

const structureDocument = customisationFormat();
const structureKit = validKit(structureDocument);
const audit = auditFor(structureKit.id);
const wordDocument = writtenWord(audit, structureKit);
const wordPart = between(wordLines(wordDocument), ...PART);
const expectedWord = EXPECTED.flatMap(line => line === '[image]' ? [line, '[figure caption]'] : [line]);
check('the Word file prints the part in the format\'s order', same(wordPart, expectedWord), JSON.stringify(wordPart));

const page = ReportDocument.reportModel(audit, { kit: structureKit, generationDate: '2026-03-14' });
const pageDocument = new JSDOM(ReportExports.buildReportPage(page)).window.document;
const pagePart = between(domLines(pageDocument.querySelector('main') || pageDocument.body), ...PART);
check('the HTML report prints the part in the same order', same(pagePart, EXPECTED), JSON.stringify(pagePart));

// Headings are real headings at the depth the format nests them.
const pageHeading = words => [...pageDocument.querySelectorAll('h1, h2, h3, h4')].find(h => clean(h.textContent) === words);
const wordStyle = words => {
	const p = [...wordDocument.getElementsByTagName('w:p')].find(node => clean([...node.getElementsByTagName('w:t')].map(t => t.textContent).join('')) === words);
	const style = p && p.getElementsByTagName('w:pStyle')[0];
	return style ? style.getAttribute('w:val') : '';
};
check('a section and a browser inside it are headings one level apart in both',
	pageHeading('3. Browser customisation')?.tagName === 'H2' && pageHeading('3.3 Firefox')?.tagName === 'H3'
	&& wordStyle('3. Browser customisation') === 'Heading2' && wordStyle('3.3 Firefox') === 'Heading3',
	[pageHeading('3.3 Firefox')?.tagName, wordStyle('3. Browser customisation'), wordStyle('3.3 Firefox')].join(', '));

function boot(formats, storedAudit, packs) {
	return bootWorkbench({
		beforeScripts(win) {
			win.FettleReportKitDocuments = win.JSON.parse(JSON.stringify(formats));
			if (packs) win.FettleQuestionPackDocuments = win.JSON.parse(JSON.stringify(packs));
			win.localStorage.setItem('a11yAuditData', JSON.stringify(storedAudit));
		},
	});
}
const click = (workbench, element) => element.dispatchEvent(new workbench.window.Event('click', { bubbles: true }));

const addQuestion = (sectionId, question) => ({
	schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-organisation', version: 1,
	operations: [{ op: 'add', section: sectionId, question }],
});

const CUSTOMISATION = 'q-p3-desktop-custom';
const workbench = boot([structureDocument], audit, [addQuestion('p3-magnification', { id: CUSTOMISATION, text: 'Does the page keep browser colour and text settings?', failOn: 'no', category: 'organisation-policy' })]);
const preview = workbench.document.getElementById(`report-preview-slot-${CUSTOMISATION}`);
// The preview prints section headings without their numbers, and
// after this part it goes on to the check's place among the findings.
const unnumbered = EXPECTED.map(line => line.replace(/^\d+(\.\d+)*\.? /, ''));
const previewLines = between(preview ? domLines(preview) : [], 'Browser customisation', 'Issues by severity');
check('the preview shows the part in the same order', same(previewLines, unnumbered), JSON.stringify(previewLines));
workbench.close();

// ---- formats that leave out the Summary ----

const withoutSummary = [
	contentContract.buildModularReportKit({ id: 'example-no-summary', include: { executiveSummary: false } }),
	formatDocument('example-structure-no-summary', { parts: [section('Project scope', text('{project.title}'))] }),
];
for (const document of withoutSummary) {
	const data = { projectDetails: { 'project-title': 'Example warehouse' }, preferences: { reportKit: document.id } };
	const model = ReportDocument.reportModel(data, { kit: validKit(document) });
	check(`${document.id}: a report without Summary has no pending summary field`,
		!model.incomplete.some(entry => entry.source?.id === 's-summary-text'));
	const app = boot([document], data);
	const workspace = app.document.querySelector('#fs-summary .summary-writing-workspace');
	const generate = app.document.querySelector('#fs-summary .generate-report-panel');
	check(`${document.id}: Workbench hides the summary field and still offers Generate`,
		workspace?.hidden && generate && !generate.hidden);
	app.close();
}

// ---- every part there is ----

const everyKit = validKit(everyPartFormat());
[['a full audit', auditFor(everyKit.id)], ['an empty audit', {}]].forEach(([label, data]) => {
	const word = wordLines(writtenWord(data, everyKit));
	const web = domLines(new JSDOM(ReportExports.buildReportPage(ReportDocument.reportModel(data, { kit: everyKit, generationDate: '2026-03-14' }))).window.document.body);
	const leftover = word.concat(web).filter(line => /\{[a-zA-Z.]+\}|undefined|\[object/.test(line));
	check(`a format with every part composes for ${label}, with no value left unfilled`, word.length > 50 && web.length > 50 && !leftover.length, leftover.slice(0, 5).join(' | '));
});

// ---- findings a format leaves out ----

const PACK_CHECK = 'qx-example-jargon';
const pack = addQuestion('p5-compliance', { id: PACK_CHECK, text: 'Is the page free of unexplained jargon?', failOn: 'no', criteria: ['3.1.2'] });
const summaryOnly = formatDocument('example-summary', { parts: [section('Summary', block('summary'))] });
const everyFinding = formatDocument('example-findings', { parts: [section('Findings', Object.assign(repeat('finding', section('{finding.name}', block('finding-details'))), { empty: 'None.' }))] });

function reviewed(format) {
	const data = auditFor(format.id);
	data.checklist = {
		'q-p2-keyboard-access': { answer: 'no', observed: 'The filter chips cannot be reached' },
		'q-p2-focus-order': { answer: 'yes', passResult: 'Focus follows the page order' },
		[PACK_CHECK]: { answer: 'no', observed: 'Three terms are unexplained' },
		'qx-other-kiosk': { answer: 'no', observed: 'The kiosk was switched off' },
	};
	data.findings = [];
	const booted = boot([format], data, [pack]);
	click(booted, booted.document.querySelector('.generate-report-review'));
	// The warning about left-out findings is the one whose button opens the
	// report format choice.
	const opensFormat = [...booted.document.querySelectorAll('.final-review-overlay .review-fix-btn')]
		.find(button => JSON.parse(button.dataset.target || '{}').selector === '#report-kit');
	const names = opensFormat ? [...opensFormat.closest('li').querySelectorAll('.review-detail li')].map(li => clean(li.textContent)) : null;
	const reviewOpened = !!booted.document.querySelector('.final-review-overlay');
	booted.close();
	return { reviewOpened, names };
}
const narrowed = reviewed(summaryOnly);
check('the final review names each failing check the format prints nowhere, a loaded pack\'s included',
	same(narrowed.names, ['Keyboard navigation', 'Is the page free of unexplained jargon?']), JSON.stringify(narrowed));
const complete = reviewed(everyFinding);
check('the final review has no such warning when the format prints every finding',
	complete.reviewOpened && complete.names === null, JSON.stringify(complete));

// A part can be about a finding, or sit above one, without telling it.
const KEYBOARD = 'q-p2-keyboard-access';
const FOCUS = 'q-p2-focus-order';
function failingAudit(automated) {
	const data = auditFor('example');
	data.samplePages = [{ id: 'one', name: 'Page one' }, { id: 'two', name: 'Page two' }];
	data.checklist = {
		[KEYBOARD]: { answer: 'no', observed: 'The filter chips cannot be reached', pages: ['one'] },
		[FOCUS]: { answer: 'no', observed: 'Focus jumps to the footer', pages: ['two'] },
	};
	// The Workbench sends each question it holds with the audit.
	data.criteriaSnapshot = { [KEYBOARD]: { failOn: 'no' }, [FOCUS]: { failOn: 'no' } };
	data.findings = automated ? [Object.assign({}, data.findings[0], { questionId: KEYBOARD })] : [];
	data.projectDetails = Object.assign({}, data.projectDetails, { 'ios-device': '' });
	return data;
}
function leftOut(parts, data, contract) {
	const kit = validKit(formatDocument('example-left-out', { parts }, contract));
	return ReportDocument.buildReportModel(data, { kit }).unprinted().map(({ qid, record }) => (record ? 'automated' : qid));
}
const checksTold = section('Checks', repeat('check', section('{check.name}', block('check-result'))));
const leftOutCases = [
	['a repeat of findings that prints only fixed text tells none of them',
		leftOut([section('Findings', repeat('finding', text('We found a problem.')))], failingAudit()), [KEYBOARD, FOCUS]],
	['an introduction to automated testing doesn\'t stand in for the results its condition leaves out',
		leftOut([checksTold, section('Automated testing', text('We ran two tools.'), Object.assign(section('Results', block('automated-testing')), { when: { value: 'device.ios' } }))], failingAudit(true)), ['automated']],
	['a list of every check tested doesn\'t say which failed',
		leftOut([section('Checks', { kind: 'list', over: 'check', items: ['{check.name}'] })], failingAudit()), [KEYBOARD, FOCUS]],
	['a list of only the failing checks does',
		leftOut([section('Failed', { kind: 'list', over: 'check', where: { result: ['fail'] }, items: ['{check.name}'] })], failingAudit()), []],
];
const withoutKeyboard = JSON.parse(contentContract.rawJson);
withoutKeyboard.manual.areas.forEach(area => { area.questionIds = area.questionIds.filter(id => id !== KEYBOARD); });
leftOutCases.push(['a failing check the format lists in no area is still named',
	leftOut([section('Areas', repeat('area', section('{area.name}', block('area-checks'))))], failingAudit(), withoutKeyboard), [KEYBOARD]]);
leftOutCases.forEach(([label, found, expected]) => check(label, same(found, expected), JSON.stringify(found)));

const pageLines = parts => {
	const kit = validKit(formatDocument('example-lines', { parts }));
	return domLines(new JSDOM(ReportExports.buildReportPage(ReportDocument.reportModel(failingAudit(), { kit, generationDate: '2026-03-14' }))).window.document.body);
};
const byPage = pageLines([section('Pages', repeat('page', section('{page.name}', repeat('area', block('area-checks')))))]);
check('an area inside a page prints only the checks recorded on that page',
	byPage.slice(byPage.indexOf('Page one'), byPage.indexOf('Page two')).join(' ').includes('filter chips')
	&& !byPage.slice(byPage.indexOf('Page one'), byPage.indexOf('Page two')).join(' ').includes('jumps to the footer')
	&& !byPage.slice(byPage.indexOf('Page two')).join(' ').includes('filter chips'), JSON.stringify(byPage));

const numberedControl = (() => {
	try {
		const kit = validKit(formatDocument('example-numbered', { numbering: 'decimal', parts: [section('Document control', block('document-control')), section('Findings', text('Invented findings.'))] }));
		return domLines(new JSDOM(ReportExports.buildReportPage(ReportDocument.reportModel(failingAudit(), { kit, generationDate: '2026-03-14' }))).window.document.body);
	} catch (error) {
		return [error.message];
	}
})();
check('a numbered format with document control under a heading still builds',
	numberedControl.some(line => /^1\.? ?Document control$/.test(line)) && numberedControl.some(line => /^2\.? ?Findings$/.test(line)), JSON.stringify(numberedControl.slice(0, 8)));

// Word refuses a file whose table cell holds no paragraph.
const emptyCells = writtenWord(failingAudit(), validKit(formatDocument('example-cells', { parts: [
	section('Checks', { kind: 'table', over: 'check', columns: [{ heading: 'Check', parts: [text('{check.name}')] }, { heading: 'Advice', parts: [text('{check.recommendation}')] }] }),
] })));
const cells = [...emptyCells.getElementsByTagName('w:tc')];
check('a table cell with nothing recorded still holds a paragraph in the Word file',
	cells.length >= 6 && cells.every(cell => cell.getElementsByTagName('w:p').length > 0), `${cells.length} cells`);

// ---- what a format may not say ----

function refusal(parts, contract) {
	try {
		validKit(formatDocument('example-refused', { parts }, contract));
		return '';
	} catch (error) {
		return error.message;
	}
}
check('a plain section is accepted', refusal([section('Notes', text('Nothing to add.'))]) === '', refusal([section('Notes', text('Nothing to add.'))]));
[
	['a value an audit does not hold', [section('Notes', text('{project.budget}'))], 'project.budget'],
	['a browser value outside a browser part', [section('Notes', text('{browser.name}'))], 'browser'],
	['a page repeated inside a browser', [section('Notes', repeat('browser', repeat('page', text('{page.name}'))))], 'page'],
	['text that could print above the first heading', [Object.assign(repeat('finding', section('{finding.name}', block('finding-details'))), { empty: 'None.' })], 'parts[0]'],
	['a block that does not exist', [section('Notes', block('budget'))], 'budget'],
	['a key the structure does not have', [Object.assign(section('Notes', text('Nothing to add.')), { colour: 'red' })], 'colour'],
].forEach(([label, parts, named]) => {
	const message = refusal(parts);
	check(`a format naming ${label} is refused, and the refusal says which`, message.includes(named), message || 'accepted');
});
const unrated = JSON.parse(contentContract.rawJson);
delete unrated.severity;
const bySeverity = [section('Findings', repeat('severity', text('{severity.name}')))];
check('a format grouping findings by severity is refused only when it prints no severity scale',
	refusal(bySeverity) === '' && /severity/.test(refusal(bySeverity, unrated)) && refusal([section('Notes', text('Nothing to add.'))], unrated) === '',
	[refusal(bySeverity), refusal(bySeverity, unrated), refusal([section('Notes', text('Nothing to add.'))], unrated)].join(' | '));

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
