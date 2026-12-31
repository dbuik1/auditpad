// why-test: bug – merging a scanned finding with an auditor observation credited the whole description to automated testing
// Proves: merging a scanned finding and an auditor observation credits both
// sources across the browser Word
// report, HTML report, Node and Python Word writers, EARL export and
// conformance report (ACR / OpenACR); and an audit export that already holds a
// mixed finding never credits it to automated testing in any report or EARL.
// Merging two scanned findings continues to work as before.
//
// Run: FETTLE_OVERLAY="" node tests/js/smoke_merged_finding_credit.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const WorkbenchUtils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const ReportExports = require(path.join(ROOT, 'app', 'report-exports.js'));
const ReportAcr = require(path.join(ROOT, 'app', 'report-acr.js'));
const ReportOpenAcr = require(path.join(ROOT, 'app', 'report-openacr.js'));
const StatementData = require(path.join(ROOT, 'app', 'statement-data.js'));
const Method = require(path.join(ROOT, 'app', 'workbench-method.js'));
const ExportsMethod = require(path.join(ROOT, 'app', 'workbench-exports-method.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const { bootWorkbench } = require('./helpers/boot-workbench');

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const { REPORT_TEXT } = ReportDocument;
const EARL_COPY = ExportsMethod.TEXT.earl;

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else {
		failures += 1;
		console.error('  FAIL ' + msg + (detail === undefined ? '' : `\n       ${detail}`));
	}
}

function criteriaSnapshot() {
	const snap = {};
	Object.values(bank.checklistConfig || {}).forEach(questions => questions.forEach(q => {
		if (!q.id) return;
		snap[q.id] = { text: q.text || '', reportPrompt: q.reportPrompt || '', failOn: q.failOn || '' };
		if (q.subQuestion) snap[q.subQuestion.id] = { text: q.subQuestion.text || '', reportPrompt: q.subQuestion.reportPrompt || '', failOn: q.subQuestion.failOn || '' };
	}));
	return snap;
}

function docxParagraphs(docxBytes) {
	const zip = new libraries.PizZip(docxBytes);
	const xml = zip.file('word/document.xml').asText();
	const out = [];
	const paraRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
	const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
	let para;
	while ((para = paraRe.exec(xml))) {
		const pieces = [];
		let t;
		while ((t = textRe.exec(para[1]))) {
			pieces.push(t[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
		}
		const line = pieces.join('').trim();
		if (line) out.push(line);
	}
	return out;
}

function splitSections(lines) {
	// The contents list the same headings first.
	const autoAt = lines.lastIndexOf(REPORT_TEXT.headings.automated);
	const detailedAt = lines.lastIndexOf(REPORT_TEXT.headings.detailed);
	const followUpAt = lines.lastIndexOf(REPORT_TEXT.headings.followUp);
	const autoText = autoAt >= 0 && detailedAt > autoAt ? lines.slice(autoAt, detailedAt).join('\n') : '';
	const detailedText = detailedAt >= 0 ? lines.slice(detailedAt, followUpAt > detailedAt ? followUpAt : undefined).join('\n') : '';
	return { autoText, detailedText };
}

function htmlSectionTexts(htmlModel) {
	const textOfSection = heading => {
		const section = htmlModel.sections.find(s => s.heading === heading);
		if (!section) return '';
		return JSON.stringify(section.blocks);
	};
	return {
		autoText: textOfSection(REPORT_TEXT.headings.automated),
		detailedText: textOfSection(REPORT_TEXT.headings.detailed),
	};
}

const SCANNED_TEXT = 'Buttons have no accessible name.';
const OBSERVED_TEXT = 'The cookie banner hides the skip link.';
const SECOND_SCANNED_TEXT = 'Links have no accessible name.';

function baseAudit(findings) {
	return {
		projectDetails: {
			'project-title': 'Invented Credit Service',
			'project-url': 'https://example.invalid/',
			'audit-date': '2026-03-04',
			browsers: ['Chrome'],
			automatedTools: ['Auditpad Scanner'],
			contacts: [{ name: 'Invented Team', email: 'accessibility@example.invalid' }],
		},
		criteriaSnapshot: criteriaSnapshot(),
		samplePages: [
			{ id: 'home', name: 'Home', url: 'https://example.invalid/' },
		],
		checklist: {},
		findings,
		followUpItems: [],
		preferences: { reportKit: 'twelve-area' },
	};
}

function scannedFinding(id, description) {
	return {
		id,
		section: 'p1-automated',
		tool: 'Auditpad Scanner',
		description,
		pages: ['home'],
		page: 'home',
		wcag: '4.1.2',
		wcagText: '4.1.2 Name, Role, Value',
		wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
		includesUnscanned: false,
		scannerProvenance: {
			runKey: 'run-chrome-1',
			browser: { name: 'Google Chrome' },
			runs: [{
				runKey: 'run-chrome-1',
				browser: { name: 'Google Chrome' },
				sourceFindings: [{ id: `sf-scan-${id}`, description }],
			}],
		},
	};
}

function observedFinding(id, description) {
	return {
		id,
		section: 'p1-automated',
		tool: 'Auditpad Scanner',
		description,
		pages: ['home'],
		page: 'home',
		wcag: '4.1.2',
		wcagText: '4.1.2 Name, Role, Value',
		wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
		includesUnscanned: false,
		scannerProvenance: {
			runKey: 'run-chrome-1',
			browser: { name: 'Google Chrome' },
			runs: [{
				runKey: 'run-chrome-1',
				browser: { name: 'Google Chrome' },
				sourceFindings: [{ id: `sf-obs-${id}`, source: 'observation', description }],
			}],
		},
	};
}

function runMergeInWorkbench(audit, afterMerge = null, merge = true) {
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
		},
	});
	const boxes = Array.from(document.querySelectorAll('#finding-list-p1-automated .finding-select-checkbox'));
	boxes.forEach(box => {
		box.checked = true;
		box.dispatchEvent(new window.Event('change', { bubbles: true }));
	});
	const mergeBtn = document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-merge');
	check(!!mergeBtn, 'Workbench shows Merge button when two findings are selected');
	if (merge) mergeBtn?.click();
	const saved = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	afterMerge?.(window);
	close();
	return saved;
}

const picture = letter => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJgg${letter}==`;

/** Each picture's text in the HTML report and in both Word writers holds its own words and no other picture's. */
function checkPictureWords(label, finding, expected) {
	const audit = Object.assign(baseAudit([finding]), { criteriaSnapshot: criteriaSnapshot() });
	audit.criterionCoverage = StatementData.deriveCoverage(audit, bank);
	const html = ReportExports.buildReportPage(ReportDocument.reportModel(audit, { now: new Date('2026-04-01T00:00:00Z') }));
	const surfaces = { 'HTML report': [...html.matchAll(/<img\b[^>]*\balt="([^"]*)"/g)].map(match => match[1]) };
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-picture-words-'));
	try {
		const json = path.join(dir, 'audit.json');
		fs.writeFileSync(json, JSON.stringify(audit));
		const env = Object.assign({}, process.env, { FETTLE_OVERLAY: '' });
		const writers = {
			'Node Word writer': [process.execPath, path.join(ROOT, 'tools', 'generate-report.js')],
			'Python Word writer': ['python3', path.join(ROOT, 'report-kit', 'generate_report.py')],
		};
		Object.entries(writers).forEach(([name, [command, script]]) => {
			const out = path.join(dir, 'report.docx');
			execFileSync(command, [script, json, out, '--generation-date', '2026-04-01'], { cwd: ROOT, env, stdio: 'pipe' });
			const xml = new libraries.PizZip(fs.readFileSync(out)).file('word/document.xml').asText();
			surfaces[name] = [...xml.matchAll(/<wp:docPr\b[^>]*\bdescr="([^"]*)"/g)].map(match => match[1]);
		});
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
	const every = [...new Set(expected.flat())];
	Object.entries(surfaces).forEach(([name, texts]) => check(
		texts.length === expected.length && texts.every((text, index) => every.every(words => text.includes(words) === expected[index].includes(words))),
		`${label}: each picture has its own words (${name})`, JSON.stringify(texts)));
}

const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
const skeleton = writer.readSkeleton(tagged, { libraries });
const fieldNames = writer.templateFieldNames(tagged, { libraries });
const browserTemplate = writer.bodyOnlyTemplate(tagged, { libraries });

function checkAllOutputs(label, audit, expect) {
	const coverage = StatementData.deriveCoverage(audit, bank);
	const exportAudit = Object.assign({}, audit, {
		criteriaSnapshot: criteriaSnapshot(),
		criterionCoverage: coverage,
	});

	// Browser Word report
	const composed = ReportDocument.compose(exportAudit, { skeleton, fieldNames, generationDate: '2026-04-01', templateName: 'tagged' });
	const browserDocx = writer.render(browserTemplate, composed.model, { libraries }).bytes;
	const browserSections = splitSections(docxParagraphs(browserDocx));
	expect(`${label} (browser Word report)`, browserSections);

	// HTML report
	const htmlModel = ReportDocument.reportModel(exportAudit, { now: new Date('2026-04-01T00:00:00Z') });
	const htmlPage = ReportExports.buildReportPage(htmlModel);
	check(htmlPage.includes(OBSERVED_TEXT), `${label} (HTML report): includes auditor observation`);
	expect(`${label} (HTML report)`, htmlSectionTexts(htmlModel));

	// Node and Python Word writers
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-merged-credit-'));
	try {
		const jsonPath = path.join(tmpDir, 'audit.json');
		const nodeOut = path.join(tmpDir, 'node-report.docx');
		const pyOut = path.join(tmpDir, 'python-report.docx');
		fs.writeFileSync(jsonPath, JSON.stringify(exportAudit, null, 2));
		const env = Object.assign({}, process.env, { FETTLE_OVERLAY: '' });

		execFileSync(process.execPath, [path.join(ROOT, 'tools', 'generate-report.js'), jsonPath, nodeOut, '--generation-date', '2026-04-01'], { cwd: ROOT, env, stdio: 'pipe' });
		expect(`${label} (Node Word writer)`, splitSections(docxParagraphs(fs.readFileSync(nodeOut))));

		execFileSync('python3', [path.join(ROOT, 'report-kit', 'generate_report.py'), jsonPath, pyOut, '--generation-date', '2026-04-01'], { cwd: ROOT, env, stdio: 'pipe' });
		expect(`${label} (Python Word writer)`, splitSections(docxParagraphs(fs.readFileSync(pyOut))));
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}

	// EARL export
	const failuresList = Method.collectFailures(exportAudit, {});
	const earl = ExportsMethod.buildEarl(exportAudit, {
		coverageRows: coverage.criteria,
		failures: failuresList,
		now: new Date('2026-04-01T00:00:00Z'),
	});
	const site412 = earl.auditSample.find(entry => entry.subject.id === '_:website' && entry.test.title.startsWith('4.1.2 '));
	const page412 = earl.auditSample.find(entry => entry.subject.id !== '_:website' && entry.test.title.startsWith('4.1.2 '));
	check(!!site412 && site412.mode === 'earl:manual', `${label} (EARL website assertion): mode is earl:manual, not earl:semiAuto`, JSON.stringify(site412));
	check(!!page412 && page412.mode === 'earl:manual', `${label} (EARL page assertion): mode is earl:manual, not earl:semiAuto`, JSON.stringify(page412));

	// Conformance report (ACR / OpenACR)
	const acr = ReportAcr.buildAcr(exportAudit, { questionSet: bank, generationDate: '2026-04-01' });
	const acr412 = acr.tables.flatMap(table => table.rows).find(row => row.criterion === '4.1.2');
	check(!!acr412 && acr412.conformance === 'does-not-support', `${label} (ACR): 4.1.2 does-not-support`, JSON.stringify(acr412));
	const openAcr = ReportOpenAcr.buildDocument(acr, { name: 'Invented Team', email: 'accessibility@example.invalid' });
	const openAcr412 = openAcr.chapters.success_criteria_level_a.criteria.find(row => row.num === '4.1.2');
	check(!!openAcr412 && openAcr412.components[0]?.adherence?.level === 'does-not-support', `${label} (OpenACR): 4.1.2 does-not-support`, JSON.stringify(openAcr412));

	return { site412, page412, acr412 };
}

console.log('Part A: Workbench merge of a scanned finding with an auditor observation');
{
	const afterMerge = runMergeInWorkbench(baseAudit([
		scannedFinding(1, SCANNED_TEXT),
		observedFinding(2, OBSERVED_TEXT),
	]));
	const credit = ReportDocument.REPORT_COPY.mixed_finding_source;
	check(afterMerge.findings.length === 1,
		'Workbench combines the two findings',
		JSON.stringify(afterMerge.findings.map(f => ({ id: f.id, description: f.description }))));
	const { site412, page412, acr412 } = checkAllOutputs('Workbench merge', afterMerge, (surface, sections) => {
		check(!sections.autoText.includes(OBSERVED_TEXT), `${surface}: automation is not credited for the observation`);
		check(sections.detailedText.includes(SCANNED_TEXT) && sections.detailedText.includes(OBSERVED_TEXT)
			&& !!credit && sections.detailedText.includes(credit), `${surface}: the combined finding credits both sources`);
	});
	const mixed = EARL_COPY.mixedFinding;
	check(typeof mixed === 'function' && site412.result.description.includes(mixed(String(afterMerge.findings[0].id))),
		'EARL website description credits both sources', site412.result.description);
	check(typeof mixed === 'function' && page412.result.description.includes(mixed(String(afterMerge.findings[0].id))),
		'EARL page description credits both sources', page412.result.description);
	check(acr412.remarks.includes(SCANNED_TEXT.replace(/\.$/, '')) && acr412.remarks.includes(OBSERVED_TEXT.replace(/\.$/, '')),
		'ACR remarks name both the scanned and observed issues', acr412.remarks);
}

console.log('Part B: Existing audit export with an already-merged mixed finding');
{
	const alreadyMerged = baseAudit([{
		id: 1,
		section: 'p1-automated',
		tool: 'Auditpad Scanner',
		description: `${SCANNED_TEXT}\n\n${OBSERVED_TEXT}`,
		pages: ['home'],
		page: 'home',
		wcag: '4.1.2',
		wcagText: '4.1.2 Name, Role, Value',
		wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
		includesUnscanned: true,
		scannerProvenance: {
			runKey: 'run-chrome-1',
			browser: { name: 'Google Chrome' },
			runs: [{
				runKey: 'run-chrome-1',
				browser: { name: 'Google Chrome' },
				sourceFindings: [
					{ id: 'sf-scan-1', description: SCANNED_TEXT },
					{ id: 'sf-obs-2', source: 'observation', description: OBSERVED_TEXT },
				],
			}],
		},
	}]);
	const { site412, page412 } = checkAllOutputs('Already-merged mixed finding', alreadyMerged, (surface, sections) => {
		check(!sections.autoText.includes(OBSERVED_TEXT), `${surface}: mixed finding is not credited to automated testing`, sections.autoText.slice(0, 400));
		const credit = ReportDocument.REPORT_COPY.mixed_finding_source;
		check(sections.detailedText.includes(OBSERVED_TEXT) && !!credit && sections.detailedText.includes(credit),
			`${surface}: imported mixed finding prints under Detailed findings with both sources`, sections.detailedText.slice(0, 400));
	});
	const mixed = EARL_COPY.mixedFinding;
	check(typeof mixed === 'function' && [site412, page412].every(assertion => assertion.result.description.includes(mixed('1'))),
		'EARL credits both sources of an imported mixed finding', JSON.stringify([site412.result.description, page412.result.description]));
}

console.log('Part C: Merging two pure scanned findings still succeeds');
{
	const mergedScans = runMergeInWorkbench(baseAudit([
		scannedFinding(1, SCANNED_TEXT),
		scannedFinding(2, SECOND_SCANNED_TEXT),
	]));
	check(mergedScans.findings.length === 1
		&& mergedScans.findings[0].description.includes(SCANNED_TEXT)
		&& mergedScans.findings[0].description.includes(SECOND_SCANNED_TEXT)
		&& WorkbenchUtils.toolReported(mergedScans.findings[0])
		&& WorkbenchUtils.whollyScanned(mergedScans.findings[0]),
	'merging two scanned findings combines them and keeps automated credit',
	JSON.stringify(mergedScans.findings));
}

console.log('Part D: A scan merged with an automated finding that has no Scanner record stays automated');
{
	const older = scannedFinding(1, SCANNED_TEXT);
	delete older.scannerProvenance;
	delete older.includesUnscanned;
	const [merged] = runMergeInWorkbench(baseAudit([older, scannedFinding(2, SECOND_SCANNED_TEXT)])).findings;
	check(merged.includesUnscanned === true && !merged.mixedSources &&WorkbenchUtils.toolReported(merged),
		'no auditor is credited, and no scan is said to have covered both', JSON.stringify(merged));
	const python = execFileSync('python3', ['-c',
		'import json,sys; sys.path.insert(0, "report-kit"); import generate_report as g; print(g.tool_reported(json.loads(sys.stdin.read())))'],
	{ cwd: ROOT, input: JSON.stringify(merged), env: Object.assign({}, process.env, { FETTLE_OVERLAY: '' }) }).toString().trim();
	check(python === 'True', 'the Python writer agrees', python);
}

console.log('Part E: A merge keeps the words saved with its first picture');
{
	const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
	const pictured = Object.assign(observedFinding(2, OBSERVED_TEXT),
		{ images: [image], screenshotCaption: 'The invented menu, closed', screenshotView: 'Shown in greyscale' });
	const [merged] = runMergeInWorkbench(baseAudit([
		Object.assign(scannedFinding(1, SCANNED_TEXT), { screenshotCaption: 'Words left from a removed picture' }), pictured,
	])).findings;
	check(merged.images.length === 1 && merged.screenshotCaption === pictured.screenshotCaption
		&& merged.screenshotView === pictured.screenshotView,
	'the picture arrives with its own caption and page view', JSON.stringify([merged.screenshotCaption, merged.screenshotView]));
}

console.log('Part F: A merge of two captioned pictures keeps both captions, and Undo restores both findings');
{
	const original = [
		Object.assign(scannedFinding(1, SCANNED_TEXT), { images: [picture('g')], screenshotCaption: 'The invented button' }),
		Object.assign(observedFinding(2, OBSERVED_TEXT),
			{ images: [picture('w')], screenshotCaption: 'The invented banner, open', screenshotView: 'Shown in greyscale' }),
	];
	let undone;
	const [merged] = runMergeInWorkbench(baseAudit(original), window => {
		window.document.querySelector('#undo-toast .undo-toast-undo').click();
		undone = JSON.parse(window.localStorage.getItem('a11yAuditData')).findings;
	}).findings;
	check(merged.images.length === 2 && merged.screenshotCaption === 'The invented button',
		'the first picture keeps its caption', JSON.stringify([merged.images.length, merged.screenshotCaption]));
	check(merged.description === `${SCANNED_TEXT}\n\n${OBSERVED_TEXT}`,
		'the description holds the findings\' own words only', merged.description);
	checkPictureWords('two captions', merged, [['The invented button'], ['The invented banner, open', 'Shown in greyscale']]);
	const before = runMergeInWorkbench(baseAudit(original), null, false).findings;
	check(undone.length === 2 && JSON.stringify(undone) === JSON.stringify(before),
		'Undo restores both findings exactly', JSON.stringify([before, undone]));
}

console.log('Part G: Each picture keeps its own words however many merges it goes through');
{
	const view = 'Shown in greyscale';
	const withPicture = (finding, letter, words) => Object.assign(finding, { images: [picture(letter)] }, words);
	const sameView = () => [
		withPicture(scannedFinding(1, SCANNED_TEXT), 'g', { screenshotView: view }),
		withPicture(scannedFinding(2, SECOND_SCANNED_TEXT), 'w', { screenshotView: view }),
		withPicture(scannedFinding(3, 'Third invented issue.'), 'A', { screenshotView: view }),
	];
	const [three] = runMergeInWorkbench(baseAudit(sameView())).findings;
	checkPictureWords('three pictures in the same page view', three, [[view], [view], [view]]);

	const [pair] = runMergeInWorkbench(baseAudit([
		withPicture(scannedFinding(2, SECOND_SCANNED_TEXT), 'w', { screenshotCaption: 'Second words', recommendation: 'Name the links.' }),
		withPicture(scannedFinding(3, 'Third invented issue.'), 'A', { screenshotCaption: 'Third words', recommendation: 'Name the third.' }),
	])).findings;
	const [again] = runMergeInWorkbench(baseAudit([
		withPicture(scannedFinding(1, SCANNED_TEXT), 'g', { screenshotCaption: 'First words' }),
		pair,
		withPicture(scannedFinding(4, SECOND_SCANNED_TEXT), 'A', { screenshotCaption: 'Third words', recommendation: 'Name the links.' }),
	])).findings;
	checkPictureWords('a merge of an already merged finding', again, [['First words'], ['Second words'], ['Third words']]);
	check(again.description === `${SCANNED_TEXT}\n\n${SECOND_SCANNED_TEXT}\n\nThird invented issue.`
		&& again.recommendation === 'Name the links.\n\nName the third.',
	'no text is written twice', JSON.stringify([again.description, again.recommendation]));

	const removedFirst = Object.assign(JSON.parse(JSON.stringify(again)), { images: again.images.slice(1) });
	checkPictureWords('the first picture taken away', removedFirst, [['Second words'], ['Third words']]);

	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(baseAudit([again])));
		},
	});
	document.querySelector('#finding-list-p1-automated .edit-finding-btn').click();
	document.querySelector('#finding-image-list .remove-finding-image-btn').click();
	document.querySelector('#finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	const [edited] = JSON.parse(window.localStorage.getItem('a11yAuditData')).findings;
	close();
	check(edited.images.length === 2, 'the editor saves the finding without its first picture', String(edited.images.length));
	checkPictureWords('the first picture removed in the editor', edited, [['Second words'], ['Third words']]);

	const [held] = runMergeInWorkbench(baseAudit([
		withPicture(scannedFinding(1, SCANNED_TEXT), 'g'),
		scannedFinding(2, `${SCANNED_TEXT}\n\n${OBSERVED_TEXT}`),
	])).findings;
	check(held.description === `${SCANNED_TEXT}\n\n${OBSERVED_TEXT}`, 'a text already inside a later one is written once', held.description);

	const samePicture = (first, second) => runMergeInWorkbench(baseAudit([
		withPicture(scannedFinding(1, SCANNED_TEXT), 'g', first),
		withPicture(scannedFinding(2, SECOND_SCANNED_TEXT), 'g', second),
	])).findings[0];
	const caption = (first, second) => samePicture({ screenshotCaption: first }, { screenshotCaption: second }).screenshotCaption;
	check(caption('Tab', 'Table header') === 'Tab; Table header' && caption('Table header', 'Tab') === 'Table header; Tab',
		'a caption inside a longer word of the other is kept', caption('Tab', 'Table header'));
	check(caption('Tab', 'Tab') === 'Tab', 'a caption identical to one already held is written once', caption('Tab', 'Tab'));
	check(caption('Header; Main; Header', '') === 'Header; Main; Header', 'a caption that repeats a phrase is kept whole', caption('Header; Main; Header', ''));
	[['Tab; Menu', 'Menu'], ['Menu; Header', 'Header; Menu']].forEach(([first, second]) => check(caption(first, second) === `${first}; ${second}`,
		`“${second}” is kept whole beside “${first}”`, caption(first, second)));
	[['Fails 1.4.3 Contrast', 'Fails 1.4'], ['Check example.com', 'Check example'], ['e.g. menu', 'menu']].forEach(([first, second]) => check(
		caption(first, second) === `${first}; ${second}` && caption(second, first) === `${second}; ${first}`,
		`“${second}” is kept beside “${first}”`, caption(first, second)));

	const described = texts => runMergeInWorkbench(baseAudit(texts.map((text, index) => scannedFinding(index + 1, text)))).findings[0].description;
	check(described(['A', 'A\r\n\r\nB']) === 'A\n\nB', 'a text with Windows line ends is written once', JSON.stringify(described(['A', 'A\r\n\r\nB'])));
	check(described(['B', 'A\n\nB\n\nC']) === 'A\n\nB\n\nC', 'a text held inside a longer one leaves its order alone', JSON.stringify(described(['B', 'A\n\nB\n\nC'])));

	// An older version keeps pictureWords as it finds it, whatever it does to
	// the pictures, and writes a new first picture's view beside it.
	const replaced = Object.assign(JSON.parse(JSON.stringify(pair)), { images: [picture('g')], screenshotView: view });
	delete replaced.screenshotCaption;
	checkPictureWords('a picture added by an older version', replaced, [[view]]);
	checkPictureWords('words listed for no picture', Object.assign(JSON.parse(JSON.stringify(replaced)), { pictureWords: [{}] }), [[view]]);
	const [onlyFirst] = runMergeInWorkbench(baseAudit([
		withPicture(scannedFinding(1, SCANNED_TEXT), 'g', { screenshotCaption: 'First words' }),
		withPicture(scannedFinding(2, SECOND_SCANNED_TEXT), 'w'),
	])).findings;
	onlyFirst.images.shift();
	check(onlyFirst.screenshotCaption === 'First words' && !WorkbenchUtils.findingPictureWords(onlyFirst, onlyFirst.images[0], true).caption,
		'the caption of a picture an older version removed does not move to the next one');

	const folded = require(path.join(ROOT, 'app', 'workbench-evidence.js')).normaliseFindingImages(
		Object.assign(scannedFinding(1, SCANNED_TEXT), { image: picture('g'), images: [picture('w')], screenshotView: view }));
	checkPictureWords('a page view beside a picture it never described', folded, [[], []]);
}

console.log('Part H: An audit saved before merges recorded their sources keeps the credit it had');
{
	const older = Object.assign(scannedFinding(1, `${SCANNED_TEXT}\n\n${SECOND_SCANNED_TEXT}`), { includesUnscanned: true });
	const credits = [older, ...[{}, []].map(scannerProvenance => ({ ...older, scannerProvenance }))];
	check(credits.every(WorkbenchUtils.toolReported), 'it stays with automated testing', JSON.stringify(credits.map(WorkbenchUtils.toolReported)));
	const scanned = [{}, [], older.scannerProvenance, undefined].map(scannerProvenance => ({ ...older, includesUnscanned: false, scannerProvenance }));
	check(JSON.stringify(scanned.map(WorkbenchUtils.whollyScanned)) === '[true,true,true,false]', 'a scan record left empty keeps the answer it had');
	const python = execFileSync('python3', ['-c',
		'import json,sys; sys.path.insert(0, "report-kit"); import generate_report as g; a, b = json.loads(sys.stdin.read()); print(json.dumps([[g.tool_reported(f) for f in a], [g.wholly_scanned(f) for f in b]]))'],
	{ cwd: ROOT, input: JSON.stringify([credits, scanned]), env: Object.assign({}, process.env, { FETTLE_OVERLAY: '' }) }).toString();
	check(JSON.stringify(JSON.parse(python)) === JSON.stringify([credits.map(WorkbenchUtils.toolReported), scanned.map(WorkbenchUtils.whollyScanned)]),
		'the Python writer agrees, whatever shape the scan record has', python);
}

if (failures) {
	console.error(`\n${failures} failure(s)`);
	process.exit(1);
}
console.log('\nAll merged finding source credit checks passed.');
process.exit(0);
