#!/usr/bin/env node
/* Writes the Word accessibility statement for one audit export, without
   Python.

   Usage:
     node tools/generate-statement.js <export.json> [output.docx]
     node tools/generate-statement.js --version

   Without an output, the statement goes to report-kit/generated-reports/.
   The statement takes its styles from the report kit's tagged template.

   Exit codes: 0 written; 1 usage or an unreadable export; 2 the export
   carries no statementData, or claims full compliance with statementData
   that does not match its audit. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const runtime = require('./docx-runtime.js');
const statementDocument = require(path.join(ROOT, 'app', 'statement-document.js'));
const { version: REPORT_KIT_VERSION } = require(path.join(ROOT, 'report-kit', 'report-kit-version.json'));

const COPY = statementDocument.COPY;
const TAGGED_TEMPLATE = path.join(ROOT, 'report-kit', 'report_template_tagged.docx');
const DEFAULT_OUTPUT_DIR = path.join(ROOT, 'report-kit', 'generated-reports');
const USAGE = 'Usage: node tools/generate-statement.js <export.json> [output.docx]';

const format = (template, values) => template.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));

function main(argv) {
	if (argv.length === 1 && argv[0] === '--version') {
		process.stdout.write(`Auditpad Report Kit ${REPORT_KIT_VERSION}\n`);
		return 0;
	}
	if (!argv.length) {
		process.stdout.write(USAGE + '\n');
		return 1;
	}
	const inputPath = argv[0];
	if (!fs.existsSync(inputPath)) {
		process.stderr.write(format(COPY.exportMissing, { path: inputPath }) + '\n');
		return 1;
	}
	let data;
	try {
		data = JSON.parse(fs.readFileSync(inputPath, 'utf8').replace(/^﻿/, ''));
	} catch (problem) {
		process.stderr.write(`The audit export could not be read: ${problem.message}\n`);
		return 1;
	}
	if (!data || typeof data !== 'object' || Array.isArray(data)) {
		process.stderr.write('The audit export could not be read: expected a JSON object.\n');
		return 1;
	}
	if (!statementDocument.hasStatementData(data)) {
		process.stderr.write(COPY.noStatementData + '\n');
		return 2;
	}
	let composed;
	try {
		composed = statementDocument.compose(data);
	} catch (problem) {
		if (problem.code !== 'statement-data-mismatch') throw problem;
		process.stderr.write(problem.message + '\n');
		return 2;
	}
	const libraries = runtime.loadLibraries();
	const writer = runtime.loadWriter();
	const template = writer.bodyOnlyTemplate(fs.readFileSync(TAGGED_TEMPLATE), { libraries });
	const rendered = writer.render(template, composed.model, { libraries });
	let output = argv[1];
	if (!output) output = path.join(DEFAULT_OUTPUT_DIR, composed.fileStem + '.docx');
	fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
	fs.writeFileSync(output, rendered.bytes);
	process.stdout.write(format(COPY.written, { path: output }) + '\n');
	process.stdout.write(COPY.reviewPlaceholders + '\n');
	return 0;
}

if (require.main === module) {
	process.exitCode = main(process.argv.slice(2));
}

module.exports = { main };
