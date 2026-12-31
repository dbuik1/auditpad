/* Focused smoke for report formats described as data: a kit's layout.

   Proves: the shipped format is itself a layout the contract module
   exports; a layout that extends the shipped one resolves over it, and a
   malformed layout or report kit document is refused with the path that
   is wrong; a version 2 report kit document carries its own layout and
   may carry its own tagged template; the composer places answers under a
   nested heading path a layout invents – a number at one level, a named
   sub-heading below it – gives the customisation check a heading of its
   own when the layout says so, prints the area marker under a sub-heading
   whose area no check maps to and lists it once among the parts still to
   complete, where the heading sits, prints and lists that area the same
   way in the HTML report, under the area's own heading, lists a check the
   format gives no heading label and the audit no wording as a manual
   accessibility check rather than by its id, and names a missing numbered
   heading or sub-heading in the template check; the Node loader reads a
   kit folder from the overlay and refuses one that does not name or list
   its files; the command line writes an overlay format chosen with --kit;
   workbench-report-kits.js hands the Workbench the formats a team pack
   stored, keeps a page's own, and passes unreadable storage on to be
   refused; and the Workbench writes a supplied format on its own
   template.

   The nested layout, its headings and its contract are invented here
   from the shipped contract; nothing in them comes from any
   organisation's report.

   Run: node tests/js/smoke_report_kit_layout.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const content = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const writer = require(path.join(ROOT, 'app', 'report-docx-writer.js'));
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const kitLoader = require(path.join(ROOT, 'tools', 'report-kit-loader.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const { engineWindow } = require('./helpers/word-engine');
const { inventedReportKitDocument } = require('./helpers/invented-report-kit');

const AUDIT_PATH = path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json');
const audit = JSON.parse(fs.readFileSync(AUDIT_PATH, 'utf8'));
const TEMPLATE_PATH = path.join(ROOT, 'report-kit', 'report_template_tagged.docx');
const templateBytes = fs.readFileSync(TEMPLATE_PATH);
const libraries = runtime.loadLibraries();
const skeleton = writer.readSkeleton(templateBytes, { libraries });
const fieldNames = writer.templateFieldNames(templateBytes, { libraries });
const CUSTOM_QID = 'q-p3-desktop-custom';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}
function refusal(run) {
	try {
		run();
		return '';
	} catch (error) {
		return error.message || String(error);
	}
}
const copy = value => JSON.parse(JSON.stringify(value));

// ---- the shipped format as a layout ----

console.log('The shipped format as a layout');
check('the contract module exports the layout schema, the shipped layout and its resolver',
	content.REPORT_KIT_LAYOUT_SCHEMA === 'fettle-report-kit-layout'
	&& content.DEFAULT_LAYOUT.schema === content.REPORT_KIT_LAYOUT_SCHEMA && Object.isFrozen(content.DEFAULT_LAYOUT)
	&& typeof content.resolveReportKitLayout === 'function' && typeof content.validateLayoutContract === 'function');
const shippedKit = content.kitForId(content.SHIPPED_KIT_ID);
check('the shipped kit carries the shipped layout and no template of its own',
	shippedKit.layout === content.DEFAULT_LAYOUT && shippedKit.template === null && shippedKit.contract === content.contract);
check('the composer\'s template fields and question headings are the shipped layout\'s',
	JSON.stringify(reportDocument.REQUIRED_TEMPLATE_FIELDS) === JSON.stringify(content.DEFAULT_LAYOUT.templateFields)
	&& JSON.stringify(reportDocument.QUESTION_HEADING_LABELS) === JSON.stringify(content.DEFAULT_LAYOUT.questionHeadingLabels));

const extended = content.resolveReportKitLayout({
	schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area', altFormatPrefix: 'For another format',
});
check('a layout that extends the shipped one takes its keys and overrides only what it gives',
	extended.altFormatPrefix === 'For another format' && extended.extends === undefined
	&& JSON.stringify(extended.anchors) === JSON.stringify(content.DEFAULT_LAYOUT.anchors));

const layoutRefusals = [
	['an unknown key', { extends: 'twelve-area', headingColour: 'red' }, ['headingColour']],
	['a format other than the shipped one to extend', { extends: 'another-format' }, ['layout.extends', 'twelve-area']],
	['a heading step matching two ways', { extends: 'twelve-area', anchors: { area: { fields: { area: { type: 'number' } }, headings: [{ level: 3, number: 'area', text: 'area' }] } } }, ['layout.anchors.area.headings[0]', 'number', 'text', 'firstWord']],
	['a field no heading step names', { extends: 'twelve-area', anchors: { area: { fields: { area: { type: 'number' }, part: { type: 'text' } }, headings: [{ level: 3, number: 'area' }] } } }, ['layout.anchors.area.headings', 'part']],
	['a step no deeper than the one before', { extends: 'twelve-area', anchors: { area: { fields: { area: { type: 'number' }, part: { type: 'text' } }, headings: [{ level: 3, number: 'area' }, { level: 3, text: 'part' }] } } }, ['layout.anchors.area.headings[1].level']],
	['numbered paths opening at different levels', { extends: 'twelve-area', anchors: { area: { fields: { area: { type: 'number' } }, headings: [{ level: 3, number: 'area' }] }, part: { fields: { part: { type: 'number' } }, headings: [{ level: 2, number: 'part' }] } } }, ['layout.anchors ']],
	['a marker bound on a marker the layout lacks', { extends: 'twelve-area', markerBounds: [['[[ELSEWHERE]]', 'Sample', 'Appendices']] }, ['layout.markerBounds[0][0]']],
	['an unknown customisation placement', { extends: 'twelve-area', customisationPlacement: 'footnote' }, ['layout.customisationPlacement', 'inline', 'anchor']],
];
// A refusal names the path of the field it refuses and the values it would accept.
const namesAll = (message, fragments) => !!message && fragments.every(fragment => message.includes(fragment));
layoutRefusals.forEach(([what, given, expected]) => {
	const message = refusal(() => content.resolveReportKitLayout(Object.assign({ schema: 'fettle-report-kit-layout', schemaVersion: 1 }, given)));
	check(`a layout with ${what} is refused`, namesAll(message, expected), message);
});

// ---- report kit documents ----

console.log('Report kit documents');
const version1 = inventedReportKitDocument();
const version2 = Object.assign({}, copy(version1), {
	schemaVersion: 2,
	layout: { schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area' },
	template: templateBytes.toString('base64'),
});
const kit1 = content.validateReportKitDocument(copy(version1));
check('a version 1 document takes the shipped layout and template', kit1.layout === content.DEFAULT_LAYOUT && kit1.template === null);
const kit2 = content.validateReportKitDocument(copy(version2));
check('a version 2 document brings its own layout and template',
	kit2.layout.schema === content.REPORT_KIT_LAYOUT_SCHEMA && kit2.template === version2.template && Object.isFrozen(kit2));
const withoutTemplate = copy(version2);
delete withoutTemplate.template;
check('a version 2 document may leave the template to the shipped one', content.validateReportKitDocument(withoutTemplate).template === null);
const documentRefusals = [
	['a template that is not base64', Object.assign(copy(version2), { template: 'not base64!' }), ['document.template'], []],
	['no layout', (() => { const d = copy(version2); delete d.layout; return d; })(), ['layout'], []],
	['a version 1 document with a layout', Object.assign(copy(version1), { layout: version2.layout }), ['contract', 'schemaVersion'], ['layout']],
	['an area under an anchor kind its layout lacks', (() => {
		const d = copy(version2);
		d.contract.manual.areas[0].anchor = { kind: 'chapter', chapter: 1 };
		return d;
	})(), ['contract.manual.areas[0].anchor.kind', 'area', 'section'], []],
	['a shared block that differs from the shipped contract', (() => {
		const d = copy(version2);
		d.contract.manual.prose = {};
		return d;
	})(), ['contract.manual.prose'], []],
];
documentRefusals.forEach(([what, document, expected, absent]) => {
	const message = refusal(() => content.validateReportKitDocument(document));
	check(`a document with ${what} is refused`, namesAll(message, expected) && !absent.some(fragment => message.includes(fragment)), message);
});

// ---- a nested layout, composed ----

console.log('A nested layout');
// Each numbered heading gains two sub-headings, one per view, and one
// numbered heading also gains a settings sub-heading that holds the
// customisation check alone.
const VIEW_HEADINGS = { desktop: 'Desktop views', mobile: 'Mobile views' };
const nestedLayout = {
	schema: 'fettle-report-kit-layout',
	schemaVersion: 1,
	extends: 'twelve-area',
	anchors: {
		topic: {
			fields: { topic: { type: 'number', max: 12 }, view: { type: 'text', oneOf: ['desktop', 'mobile'] } },
			headings: [{ level: 3, number: 'topic' }, { level: 4, text: 'view', names: VIEW_HEADINGS }],
		},
		setting: {
			fields: { topic: { type: 'number', max: 12 }, setting: { type: 'text' } },
			headings: [{ level: 3, number: 'topic' }, { level: 4, firstWord: 'setting' }],
		},
		section: copy(content.DEFAULT_LAYOUT.anchors.section),
	},
	numberedHeadings: { code: 'topic', name: 'Topic {number}', boundaryName: 'Topic {number}', anchor: 'Heading 3 topic {number}', summary: 'requiredTopics' },
	contextParent: 'topic {parents}',
	customisationPlacement: 'anchor',
};
const shippedAreas = content.contract.manual.areas;
const customTopic = shippedAreas.find(area => area.questionIds.includes(CUSTOM_QID)).anchor.area;
const nestedAreas = [];
const placedUnder = new Map();
shippedAreas.forEach(area => {
	if (area.anchor.kind !== 'area') {
		nestedAreas.push(copy(area));
		return;
	}
	const number = area.anchor.area;
	const qids = area.questionIds.filter(qid => qid !== CUSTOM_QID);
	const half = Math.ceil(qids.length / 2);
	[['desktop', qids.slice(0, half)], ['mobile', qids.slice(half)]].forEach(([view, questionIds]) => {
		nestedAreas.push({ id: `topic-${number}-${view}`, label: `${number}. Topic ${number} ${view}`, anchor: { kind: 'topic', topic: number, view }, questionIds });
		questionIds.forEach(qid => placedUnder.set(qid, `${number}:${VIEW_HEADINGS[view]}`));
	});
});
nestedAreas.push({ id: 'browser-setting', label: 'Browser setting', anchor: { kind: 'setting', topic: customTopic, setting: 'Browser' }, questionIds: [CUSTOM_QID] });
const nestedContract = Object.assign(copy(content.contract), { manual: Object.assign(copy(content.contract.manual), { areas: nestedAreas }) });
const nestedDocument = { schema: 'fettle-report-kit-document', schemaVersion: 2, id: 'nested-example', label: 'Nested example', contract: nestedContract, layout: nestedLayout };
const nestedKit = content.validateReportKitDocument(copy(nestedDocument));
check('a nested layout and the contract that reads it are accepted', nestedKit.id === 'nested-example' && nestedKit.layout.customisationPlacement === 'anchor');

// `extra` adds sub-headings after the others, by topic number.
function nestedSkeleton(drop = () => false, extra = {}) {
	const out = [];
	let inDetail = false;
	skeleton.forEach(paragraph => {
		if (paragraph.style === 'heading 2') inDetail = paragraph.text.trim() === content.DEFAULT_LAYOUT.manualHeading;
		const numbered = inDetail && paragraph.style === 'heading 3' && /^(\d+)\./.exec(paragraph.text.trim());
		if (!drop(paragraph)) out.push(copy(paragraph));
		if (!numbered) return;
		const number = Number(numbered[1]);
		const subs = Object.values(VIEW_HEADINGS).concat(number === customTopic ? ['Browser settings'] : [], extra[number] || []);
		subs.forEach(text => {
			const heading = { style: 'heading 4', text, list: false, ilvl: 0 };
			if (!drop(heading, number)) out.push(heading);
		});
	});
	return out;
}

const nested = reportDocument.compose(audit, { skeleton: nestedSkeleton(), fieldNames, generationDate: '2026-03-14', templateName: 'nested', kit: nestedKit });
const textOf = block => (block.runs || []).map(run => run.text).join('')
	+ (block.items || []).map(item => textOf(item) + (item.children ? textOf(item.children) : '')).join('');
check('the nested format composes, passes its template check and is named', nested.kit === 'nested-example' && nested.templateValidation.status === 'passed',
	JSON.stringify(nested.templateValidation.errors));
const labels = content.DEFAULT_LAYOUT.questionHeadingLabels;
const misplaced = [];
let topic = null;
let view = null;
let placed = 0;
nested.model.body.forEach(block => {
	const text = textOf(block);
	if (block.type === 'heading' && block.level === 3) { topic = (/^(\d+)\./.exec(text) || [])[1] || null; view = null; return; }
	if (block.type === 'heading' && block.level === 4 && (Object.values(VIEW_HEADINGS).includes(text) || text === 'Browser settings')) { view = text; return; }
	// A check's own heading is a real heading one level below the heading it sits under.
	if (block.type !== 'heading' || block.level <= 4) return;
	const qid = Object.keys(labels).find(key => labels[key] === text && placedUnder.has(key));
	if (!qid) return;
	placed += 1;
	if (block.level !== 5) misplaced.push(`${qid} at heading level ${block.level}`);
	if (placedUnder.get(qid) !== `${topic}:${view}`) misplaced.push(`${qid} under ${topic}:${view}`);
});
check('every answered check prints under the numbered heading and sub-heading its area names', placed > 0 && misplaced.length === 0, misplaced.join('; '));
const bodyTexts = nested.model.body.map(textOf);
const settingsAt = bodyTexts.indexOf('Browser settings');
const customisationAt = bodyTexts.indexOf('Background colour customisation');
check('the customisation check prints its own block under the settings sub-heading',
	settingsAt >= 0 && customisationAt > settingsAt
	&& !bodyTexts.slice(settingsAt + 1, customisationAt).some((text, index) => nested.model.body[settingsAt + 1 + index].type === 'heading'));

const noSub = reportDocument.validateSkeleton(nestedSkeleton((paragraph, number) => number === 3 && paragraph.text === 'Mobile views'), fieldNames, 'nested', nestedKit);
check('a missing sub-heading fails the template check, named under its numbered heading',
	noSub.status === 'failed' && noSub.errors.some(error => error.code === 'missing-context-heading' && /topic 3/.test(error.message) && /Mobile views/.test(error.message)),
	JSON.stringify(noSub.errors));
const noTopic = reportDocument.validateSkeleton(nestedSkeleton(paragraph => paragraph.style === 'heading 3' && /^5\./.test(paragraph.text.trim())), fieldNames, 'nested', nestedKit);
check('a missing numbered heading fails the template check with the layout\'s own code and name',
	noTopic.status === 'failed' && noTopic.errors.some(error => error.code === 'missing-topic-heading' && /Topic 5/.test(error.message)),
	JSON.stringify(noTopic.errors));
check('the check counts the layout\'s numbered headings under its own summary key',
	Array.isArray(nested.templateValidation.requiredTopics) && nested.templateValidation.requiredTopics.length === 12);

// An area the format gives a sub-heading but no check: its marker prints
// under that heading and is one part still to complete, listed where the
// heading sits, with no check to go to. Nothing is answered, so the areas
// either side of it list their markers too.
const P = reportDocument.COMPLETION_PARTS;
const AREA_MARKER = reportDocument.REPORT_COPY.area_not_answered;
const emptyTopic = customTopic === 1 ? 2 : 1;
const emptyArea = { id: 'display-setting', label: 'Display setting', anchor: { kind: 'setting', topic: emptyTopic, setting: 'Display' }, questionIds: [] };
const withEmptyArea = nestedAreas.slice();
withEmptyArea.splice(withEmptyArea.findIndex(area => area.id === `topic-${emptyTopic}-mobile`) + 1, 0, emptyArea);
const emptyAreaDocument = Object.assign({}, nestedDocument, {
	contract: Object.assign(copy(nestedContract), { manual: Object.assign(copy(nestedContract.manual), { areas: withEmptyArea }) }),
});
const emptyAreaKit = content.validateReportKitDocument(copy(emptyAreaDocument));
const unanswered = reportDocument.compose({ projectDetails: { 'project-title': 'Nothing answered' } }, {
	skeleton: nestedSkeleton(undefined, { [emptyTopic]: ['Display settings'] }), fieldNames, generationDate: '2026-03-14', templateName: 'nested', kit: emptyAreaKit,
});
const unansweredTexts = unanswered.model.body.map(textOf);
const displayAt = unanswered.model.body.findIndex(block => block.type === 'heading' && textOf(block) === 'Display settings');
const afterDisplayAt = unanswered.model.body.findIndex((block, index) => index > displayAt && block.type === 'heading');
const underDisplay = displayAt < 0 ? [] : unansweredTexts.slice(displayAt + 1, afterDisplayAt < 0 ? undefined : afterDisplayAt);
check('a sub-heading whose area no check maps to prints the area marker',
	unanswered.templateValidation.status === 'passed' && underDisplay.includes(AREA_MARKER),
	`${JSON.stringify(unanswered.templateValidation.errors)} ${underDisplay.join(' | ')}`);
const areaMarkers = unansweredTexts.filter(text => text === AREA_MARKER).length;
const areaParts = unanswered.incomplete.filter(part => part.part === P.area);
check('every area marker the report prints is one part still to complete',
	areaMarkers > 0 && areaParts.length === areaMarkers && areaParts.every(part => part.marker), `${areaMarkers} markers, ${areaParts.length} parts`);
const emptyPart = unanswered.incomplete.find(part => part.section === emptyArea.label);
check('the marker under that sub-heading is listed under its area, with no check to go to',
	!!emptyPart && emptyPart.label === P.label(emptyArea.label, P.area) && emptyPart.source === null, JSON.stringify(emptyPart));
const listedSections = unanswered.incomplete.map(part => part.section);
const listedAt = listedSections.indexOf(emptyArea.label);
const emptyAreaAt = withEmptyArea.indexOf(emptyArea);
check('it is listed between the areas whose headings sit either side of it',
	listedAt > 0 && listedSections[listedAt - 1] === withEmptyArea[emptyAreaAt - 1].label && listedSections[listedAt + 1] === withEmptyArea[emptyAreaAt + 1].label,
	listedSections.join(' | '));

// The HTML report reads the same format, so it prints that area too, under
// a heading of its own with the same marker, and lists the same part still
// to complete. Where the page cannot write Word files, the Workbench counts
// the HTML report's parts, so that count includes the area as well.
// reportModel takes a format by id from those supplied when the contract
// module loads, so both modules load afresh with this format supplied.
function reportDocumentSupplied(documents) {
	const modulePaths = ['report-content-contract.js', 'report-document.js'].map(name => require.resolve(path.join(ROOT, 'app', name)));
	const saved = modulePaths.map(modulePath => require.cache[modulePath]);
	modulePaths.forEach(modulePath => { delete require.cache[modulePath]; });
	globalThis.FettleReportKitDocuments = documents;
	try {
		return require(modulePaths[1]);
	} finally {
		delete globalThis.FettleReportKitDocuments;
		modulePaths.forEach((modulePath, index) => {
			delete require.cache[modulePath];
			if (saved[index]) require.cache[modulePath] = saved[index];
		});
	}
}
const suppliedReport = reportDocumentSupplied([copy(emptyAreaDocument)]);
const unansweredPage = suppliedReport.reportModel({ projectDetails: { 'project-title': 'Nothing answered' } }, { generationDate: '2026-03-14', reportKit: emptyAreaDocument.id });
const findings = (unansweredPage.sections.find(section => section.heading === suppliedReport.REPORT_TEXT.headings.detailed) || { blocks: [] }).blocks;
const pageAreaHeadings = findings.filter(block => block.type === 'heading' && block.level === 3).map(block => block.text);
const findingsAreaLabels = withEmptyArea.filter(area => area.anchor.kind !== 'section').map(area => area.label);
check('the HTML report prints every findings area under a heading of its own, in the format\'s order',
	JSON.stringify(pageAreaHeadings) === JSON.stringify(findingsAreaLabels), `${pageAreaHeadings.join(' | ')}\n       ${findingsAreaLabels.join(' | ')}`);
const pageHeadingAt = findings.findIndex(block => block.type === 'heading' && block.text === emptyArea.label);
const pageNextHeadingAt = findings.findIndex((block, index) => index > pageHeadingAt && block.type === 'heading' && block.level <= 3);
const underPageHeading = pageHeadingAt < 0 ? [] : findings.slice(pageHeadingAt + 1, pageNextHeadingAt < 0 ? undefined : pageNextHeadingAt);
check('under the heading of the area no check maps to, the HTML report prints the same marker alone',
	underPageHeading.length === 1 && underPageHeading[0].type === 'paragraph' && underPageHeading[0].text === AREA_MARKER, JSON.stringify(underPageHeading));
const pageEmptyParts = unansweredPage.incomplete.filter(part => part.section === emptyArea.label);
check('the HTML report lists that area once among the parts still to complete, as the Word report does',
	pageEmptyParts.length === 1 && !!emptyPart && JSON.stringify(pageEmptyParts[0]) === JSON.stringify(emptyPart), JSON.stringify(pageEmptyParts));
const markerLabels = parts => parts.filter(part => part.part === P.area).map(part => part.label);
check('the HTML report lists the same area markers as the Word report, in the same order',
	markerLabels(unansweredPage.incomplete).length > 0 && JSON.stringify(markerLabels(unansweredPage.incomplete)) === JSON.stringify(markerLabels(unanswered.incomplete)),
	`HTML: ${markerLabels(unansweredPage.incomplete).join(' | ')}\n       Word: ${markerLabels(unanswered.incomplete).join(' | ')}`);

// A check the format maps but gives no heading label, and the audit no
// wording: its part still to complete names it as a manual accessibility
// check, under its area, never by its id.
const UNNAMED_QID = 'q-example-unnamed';
const unnamedHome = nestedAreas.find(area => area.id === `topic-${emptyTopic}-desktop`);
const unnamedKit = content.validateReportKitDocument(Object.assign(copy(nestedDocument), {
	contract: Object.assign(copy(nestedContract), {
		manual: Object.assign(copy(nestedContract.manual), {
			areas: nestedAreas.map(area => Object.assign(copy(area), area === unnamedHome ? { questionIds: area.questionIds.concat(UNNAMED_QID) } : {})),
		}),
	}),
}));
const unnamed = reportDocument.compose({ projectDetails: { 'project-title': 'One unnamed check' }, checklist: { [UNNAMED_QID]: { answer: 'no' } } }, {
	skeleton: nestedSkeleton(), fieldNames, generationDate: '2026-03-14', templateName: 'nested', kit: unnamedKit,
});
const homeParts = unnamed.incomplete.filter(part => part.section === unnamedHome.label);
check('a check with no heading label and no wording is listed as a manual accessibility check under its area',
	unnamed.templateValidation.status === 'passed' && homeParts.length === 1 && homeParts[0].part === P.check
	&& homeParts[0].label === P.label(unnamedHome.label, P.check) && !!homeParts[0].source && homeParts[0].source.id === UNNAMED_QID,
	JSON.stringify(homeParts));
const namedById = unnamed.incomplete.filter(part => /\bq-[a-z0-9]+(?:-[a-z0-9]+)+/.test(part.label));
check('no part still to complete is named by a check\'s id', unnamed.incomplete.length > 0 && namedById.length === 0, namedById.map(part => part.label).join(' | '));

// ---- the overlay loader and the command line ----

console.log('The overlay loader and the command line');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-kit-layout-'));
try {
	const overlayDir = path.join(tmp, 'overlay');
	const kitDir = path.join(overlayDir, 'report-kit', 'kits', 'nested-example');
	fs.mkdirSync(kitDir, { recursive: true });
	fs.writeFileSync(path.join(kitDir, 'report-content-contract.json'), JSON.stringify(nestedContract));
	fs.writeFileSync(path.join(kitDir, 'layout.json'), JSON.stringify(nestedLayout));
	// The nested template: the shipped one with the sub-headings added.
	const zip = new libraries.PizZip(templateBytes);
	let xml = zip.file('word/document.xml').asText();
	let inserted = 0;
	xml = xml.replace(/(<w:p\b(?:(?!<\/w:p>).)*?<w:pStyle w:val="Heading3"\/>(?:(?!<\/w:p>).)*?<w:t[^>]*>(\d+)\.(?:(?!<\/w:p>).)*?<\/w:p>)/gs, (paragraph, whole, number) => {
		const subs = Object.values(VIEW_HEADINGS).concat(Number(number) === customTopic ? ['Browser settings'] : []);
		inserted += 1;
		return paragraph + subs.map(text => `<w:p><w:pPr><w:pStyle w:val="Heading4"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
	});
	zip.file('word/document.xml', xml);
	fs.writeFileSync(path.join(kitDir, 'report_template_tagged.docx'), zip.generate({ type: 'nodebuffer' }));
	const record = {
		schema: 'fettle-report-kit', schemaVersion: 1, id: 'nested-example', label: 'Nested example',
		contract: 'report-content-contract.json', layout: 'layout.json', template: 'report_template_tagged.docx',
		files: ['report-content-contract.json', 'layout.json', 'report_template_tagged.docx'],
	};
	fs.writeFileSync(path.join(kitDir, 'kit.json'), JSON.stringify(record));
	const options = { env: { FETTLE_OVERLAY: overlayDir } };

	check('the nested template gained its sub-headings under every numbered heading', inserted === 12, String(inserted));
	check('the overlay\'s formats follow the shipped one', kitLoader.availableKitIds(options).join('|') === 'twelve-area|nested-example');
	const loaded = kitLoader.loadKit('nested-example', options);
	check('a kit folder loads as a format with its own template',
		loaded && loaded.kit.id === 'nested-example' && loaded.kit.layout.customisationPlacement === 'anchor'
		&& loaded.templatePath === path.join(kitDir, 'report_template_tagged.docx') && Buffer.isBuffer(loaded.templateBytes));
	check('an id no format carries loads nothing', kitLoader.loadKit('absent-format', options) === null);
	const built = kitLoader.kitDocumentFromDirectory(kitDir);
	check('a kit folder builds the version 2 document a team pack carries',
		built.document.schemaVersion === 2 && built.document.template === fs.readFileSync(path.join(kitDir, 'report_template_tagged.docx')).toString('base64'));

	const unnamed = Object.assign({}, record);
	delete unnamed.layout;
	fs.writeFileSync(path.join(kitDir, 'kit.json'), JSON.stringify(unnamed));
	const unnamedMessage = refusal(() => kitLoader.loadKit('nested-example', options));
	check('a kit folder that names no layout is refused, saying what to add',
		namesAll(unnamedMessage, ['kit.json', 'nested-example']) && /\blayout\b/.test(unnamedMessage), unnamedMessage);
	fs.writeFileSync(path.join(kitDir, 'kit.json'), JSON.stringify(Object.assign({}, record, { files: ['report-content-contract.json', 'report_template_tagged.docx'] })));
	const unlistedMessage = refusal(() => kitLoader.loadKit('nested-example', options));
	check('a kit folder that does not list its layout among its files is refused',
		namesAll(unlistedMessage, ['kit.json', 'layout.json']), unlistedMessage);
	fs.writeFileSync(path.join(kitDir, 'kit.json'), JSON.stringify(record));

	const CLI = path.join(ROOT, 'tools', 'generate-report.js');
	const env = Object.assign({}, process.env, { FETTLE_OVERLAY: overlayDir });
	const out = path.join(tmp, 'nested.docx');
	const written = spawnSync(process.execPath, [CLI, AUDIT_PATH, out, '--generation-date', '2026-03-14', '--kit', 'nested-example'], { cwd: ROOT, encoding: 'utf8', env, timeout: 300000 });
	check('the command line writes an overlay format chosen with --kit', written.status === 0 && fs.existsSync(out), written.stdout + written.stderr);
	if (fs.existsSync(out)) {
		const manifest = JSON.parse(fs.readFileSync(out.replace(/\.docx$/, '.generation-manifest.json'), 'utf8'));
		const text = new libraries.PizZip(fs.readFileSync(out)).file('word/document.xml').asText().replace(/<[^>]+>/g, ' ');
		check('the report is checked against the format\'s own template and carries its sub-headings',
			manifest.templateValidation.status === 'passed' && manifest.templateValidation.kit === 'nested-example'
			&& text.includes('Desktop views') && text.includes('Browser settings'), JSON.stringify(manifest.templateValidation));
	}
	const unknown = spawnSync(process.execPath, [CLI, AUDIT_PATH, path.join(tmp, 'x.docx'), '--kit', 'absent-format'], { cwd: ROOT, encoding: 'utf8', env, timeout: 300000 });
	check('an unknown --kit stops with exit code 2 and offers the overlay\'s formats',
		unknown.status === 2 && unknown.stderr.includes(reportDocument.format(reportDocument.REPORT_COPY.report_kit_choices, { choices: 'twelve-area, nested-example' })) && !fs.existsSync(path.join(tmp, 'x.docx')), unknown.stderr);

	// ---- the Workbench ----

	console.log('The Workbench');
	const SEED = fs.readFileSync(path.join(ROOT, 'app', 'workbench-report-kits.js'), 'utf8');
	function seeded(stored, preset) {
		const sandbox = { sessionStorage: { getItem: key => (key === 'fettleReportKitDocuments' ? stored : null) } };
		if (preset !== undefined) sandbox.FettleReportKitDocuments = preset;
		sandbox.globalThis = sandbox;
		vm.runInNewContext(SEED, sandbox);
		return sandbox.FettleReportKitDocuments;
	}
	const stored = seeded(JSON.stringify([built.document]));
	check('the stored formats reach the Workbench', Array.isArray(stored) && stored.length === 1 && stored[0].id === 'nested-example');
	check('nothing stored leaves the Workbench with its shipped format alone', seeded(null) === undefined && seeded('') === undefined);
	const own = [];
	check('a page that supplies its own formats keeps them', seeded(JSON.stringify([built.document]), own) === own);
	const unreadable = seeded('{not json');
	check('unreadable storage is passed on so the contract module refuses it',
		unreadable && !Array.isArray(unreadable) && unreadable.unreadable === 'fettleReportKitDocuments');

	const view = engineWindow();
	const supplied = content.validateReportKitDocument(copy(built.document));
	const parts = {
		writer: view.FettleDocxWriter,
		report: view.FettleReportDocument,
		statement: view.FettleStatementDocument,
		template: view.FettleReportTemplate,
		check: view.FettleTemplateCheck,
		options: { libraries: { PizZip: view.PizZip, Docxtemplater: view.docxtemplater, DOMParser: view.DOMParser, XMLSerializer: view.XMLSerializer } },
		content: { kitForId: id => (id === supplied.id ? supplied : content.kitForId(id)), kits: Object.assign({}, content.kits, { [supplied.id]: supplied }) },
	};
	const chosen = copy(audit);
	chosen.preferences = Object.assign({}, chosen.preferences, { reportKit: 'nested-example' });
	const report = WorkbenchGenerate.buildReport(parts, chosen, null);
	const reportText = new libraries.PizZip(report.bytes).file('word/document.xml').asText().replace(/<[^>]+>/g, ' ');
	check('the Workbench writes a supplied format on the template it brings',
		reportText.includes('Desktop views') && reportText.includes('Browser settings'));
	const plain = WorkbenchGenerate.buildReport(parts, audit, null);
	const plainText = new libraries.PizZip(plain.bytes).file('word/document.xml').asText().replace(/<[^>]+>/g, ' ');
	check('an audit that asks for no format is written on the shipped template', !plainText.includes('Desktop views'));
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures) {
	console.error(`\n${failures} report kit layout check(s) failed.`);
	process.exit(1);
}
console.log('\nAll report kit layout checks passed.');
process.exit(0);
