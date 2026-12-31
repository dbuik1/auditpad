/* Smoke test: the accessibility statement composer (statement-document.js)
   and its command line (tools/generate-statement.js), without Python.

   Whole-statement agreement with report-kit/generate_statement.py is
   tests/python/smoke_js_statement_parity.py; this holds the composer's own
   rules and the command's exit codes. The export is invented.
   Run: node tests/js/smoke_statement_document.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const statementDocument = require(path.join(ROOT, 'app', 'statement-document.js'));
const statementHtml = require(path.join(ROOT, 'app', 'statement-html.js'));
const { completeAnswers } = require('./helpers/complete-checklist.js');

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

const EXPORT = {
	schema: 'fettle-workbench-audit',
	schemaVersion: 2,
	projectDetails: { 'project-title': 'Customer Portal' },
	statement: {
		siteName: 'Customer Portal',
		organisationName: 'Example Organisation',
		complianceStatus: 'partially',
		email: 'access@example.org',
		preparedDate: '2026-07-01',
	},
	statementData: {
		issues: [
			{ description: 'Images do not have a text alternative.', planSentences: ['We plan to fix this by March 2027.'], criteria: [{ criterion: '1.1.1', name: '1.1.1 Non-text Content' }] },
			{ placeholder: true, criteria: [{ criterion: '2.4.7', name: '2.4.7 Focus Visible' }] },
		],
		changelog: [{ date: '2026-07-28', fixed: [{ criterion: '2.4.7', name: '2.4.7 Focus Visible' }], newlyFailing: [], stillFailing: 1 }],
	},
};

const composed = statementDocument.compose(EXPORT);
const body = composed.model.body;
const textOf = block => (block.runs || []).map(run => run.text).join('');
check('the statement opens with its Heading 1, naming the website',
	body[0].type === 'heading' && body[0].level === 1 && textOf(body[0]) === 'Accessibility statement for Customer Portal');
const issues = body.find(block => block.type === 'list' && block.items.some(item => textOf(item).startsWith('Images do not')));
check('each issue is a bullet with its planned fix, and its criteria as linked sub-bullets',
	issues && textOf(issues.items[0]) === 'Images do not have a text alternative. We plan to fix this by March 2027.'
	&& issues.items[0].children.items[0].runs[0].text === 'WCAG 2.2 1.1.1 Non-text Content'
	&& issues.items[0].children.items[0].runs[0].href === 'https://www.w3.org/TR/WCAG22/#non-text-content',
	JSON.stringify(issues));
check('an issue with nothing written shows a placeholder to replace',
	/^\[[^\]]+\]$/.test(textOf(issues.items[1])));
check('the changelog says what changed in plain sentences',
	(sentences => sentences.length === 4
		&& sentences[0].includes('WCAG 2.2 AA')
		&& sentences[1].includes('2.4.7 Focus Visible')
		&& !/\d/.test(sentences[2])
		&& /^1\b/.test(sentences[3]))(statementHtml.changelogEntrySentences(EXPORT.statementData.changelog[0])));
check('dates read as day, month name and year, else the placeholder',
	statementHtml.displayDate('2026-07-01', '[date]') === '1 July 2026' && statementHtml.displayDate('July', '[date]') === '[date]');
check('the file is named after the website, safe on Windows',
	composed.fileStem === 'Accessibility statement Customer Portal'
	&& statementDocument.filenameStem({ statement: { siteName: 'A/B: "C"' } }) === 'Accessibility statement AB C');
check('the document properties name the website and the organisation',
	composed.model.core.title === 'Accessibility statement for Customer Portal' && composed.model.core.author === 'Example Organisation');
check('an export with no statementData is told apart',
	statementDocument.hasStatementData(EXPORT) && !statementDocument.hasStatementData({ statement: {} }));

// The audit claiming full compliance, stamped as the Workbench stamps it.
const stampFully = fields => {
	const audit = Object.assign({}, EXPORT, completeAnswers(), fields, { statement: Object.assign({}, EXPORT.statement, { complianceStatus: 'fully' }) });
	return Object.assign(audit, { statementData: require(path.join(ROOT, 'app', 'statement-data.js')).deriveStatementData(audit) });
};
const fully = statementDocument.compose(stampFully());
check('a fully compliant statement has no non-accessible content section',
	!fully.model.body.some(block => block.type === 'heading' && textOf(block) === 'Non-accessible content'));
const claimed = statementDocument.compose(stampFully({ criterionResults: { '1.1.1': { result: 'fail', reason: 'Images have no text alternative.' } } }));
const claimedText = claimed.model.body.map(textOf).join('\n');
check('a stored Fully compliant publishes as partially compliant while the audit records failing criteria',
	claimedText.includes('This website is partially compliant') && !claimedText.includes('This website is fully compliant')
	&& claimed.model.body.some(block => block.type === 'heading' && textOf(block) === 'Non-accessible content'),
	claimedText);

const template = writer.bodyOnlyTemplate(fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx')), { libraries });
const rendered = writer.render(template, composed.model, { libraries });
const documentXml = new libraries.PizZip(rendered.bytes).file('word/document.xml').asText();
check('the statement renders on the default template with nothing left unfilled',
	rendered.missingFields.length === 0 && documentXml.includes('Accessibility statement for Customer Portal') && !documentXml.includes('{{'));

// ---- the same statement on the web page and in Word ----
// The Workbench builds the web page from the audit and the Word file from the
// export stamped from the same audit, so every heading, sentence, list item
// and placeholder reads the same in both, in the same order.
{
	const statementData = require(path.join(ROOT, 'app', 'statement-data.js'));
	const audit = {
		projectDetails: { 'project-title': 'Customer Portal' },
		statement: {
			organisationName: 'Example Organisation',
			siteName: 'Customer Portal',
			complianceStatus: 'partially',
			reasonKind: 'both',
			email: 'access@example.org',
			otherContact: 'visit the library help desk',
			howAccessible: 'some videos have no captions\r\nsome forms time out',
			assurance: 'We review every new page.\n\nWe train every editor.',
			preparedDate: '2026-07-01',
		},
		findings: [{
			id: 1, section: 'p1-automated', tool: 'Auditpad Scanner',
			description: 'Images do not have a text alternative.',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		}],
		checklist: { 'q-p2-error-contrast': { answer: 'no', reportText: '' } },
	};
	const exported = Object.assign({}, audit, { statementData: statementData.deriveStatementData(audit) });
	const pageLines = statementHtml.buildStatementBody(audit)
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<\/?(?:h[1-6]|p|ul|li)\b[^>]*>/g, '\n')
		.replace(/<[^>]+>/g, '')
		.split('\n').map(line => line.trim()).filter(Boolean);
	const wordLines = [];
	const listLines = items => items.forEach(item => {
		wordLines.push(textOf(item));
		if (item.children) listLines(item.children.items);
	});
	statementDocument.compose(exported).model.body.forEach(block => {
		if (block.type === 'list') listLines(block.items);
		else wordLines.push(textOf(block));
	});
	const firstDifference = pageLines.findIndex((line, index) => line !== wordLines[index]);
	check('the web page and the Word statement carry the same text, block by block',
		pageLines.length > 20 && firstDifference === -1 && pageLines.length === wordLines.length,
		`page: ${JSON.stringify(pageLines[firstDifference])}; Word: ${JSON.stringify(wordLines[firstDifference])}`);
}

// ---- the command line ----

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-statement-'));
const exportPath = path.join(dir, 'audit.json');
fs.writeFileSync(exportPath, JSON.stringify(EXPORT));
const cli = args => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'generate-statement.js')].concat(args), { encoding: 'utf8' });
const outPath = path.join(dir, 'statement.docx');
const written = cli([exportPath, outPath]);
check('the command writes the statement and says where',
	written.status === 0 && fs.existsSync(outPath) && written.stdout.includes(outPath), written.stderr);
const legacyPath = path.join(dir, 'legacy.json');
fs.writeFileSync(legacyPath, JSON.stringify({ statement: EXPORT.statement }));
const legacy = cli([legacyPath, path.join(dir, 'legacy.docx')]);
check('an export with no statementData is refused with exit 2 and the remedy',
	legacy.status === 2 && legacy.stderr.includes(statementDocument.COPY.noStatementData) && !fs.existsSync(path.join(dir, 'legacy.docx')), legacy.stderr);
const missing = cli([path.join(dir, 'absent.json')]);
check('a missing export exits 1', missing.status === 1);
check('no arguments prints the usage and exits 1', cli([]).status === 1);
fs.rmSync(dir, { recursive: true, force: true });

if (failures) {
	console.error(`\n${failures} check(s) failed.`);
	process.exit(1);
}
console.log('\nAll statement composer checks passed.');
process.exit(0);
