#!/usr/bin/env node
/* Writes the Accessibility Conformance Report (WCAG edition) for one audit
   export, as Word or as a web page, without Python.

   Usage:
     node tools/generate-acr.js <export.json> [output.docx | output.html]
     node tools/generate-acr.js --version

   Without an output, the report goes to report-kit/generated-reports/ as
   Word. An output ending .html is written as a self-contained web page.
   The Word report takes its styles from the report kit's tagged template.

   Exit codes: 0 written; 1 usage or an unreadable export. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const runtime = require('./docx-runtime.js');
const acrModule = require(path.join(ROOT, 'app', 'report-acr.js'));
const { version: REPORT_KIT_VERSION } = require(path.join(ROOT, 'report-kit', 'report-kit-version.json'));

const COPY = acrModule.COPY;
const TAGGED_TEMPLATE = path.join(ROOT, 'report-kit', 'report_template_tagged.docx');
const DEFAULT_OUTPUT_DIR = path.join(ROOT, 'report-kit', 'generated-reports');
const USAGE = 'Usage: node tools/generate-acr.js <export.json> [output.docx | output.html]';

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
		process.stderr.write(format(COPY.unreadable, { message: problem.message }) + '\n');
		return 1;
	}
	const acr = acrModule.buildAcr(data);
	let output = argv[1];
	if (!output) output = path.join(DEFAULT_OUTPUT_DIR, acr.fileStem + '.docx');
	fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
	if (/\.html?$/i.test(output)) {
		fs.writeFileSync(output, acrModule.buildHtml(acr), 'utf8');
	} else {
		const libraries = runtime.loadLibraries();
		const writer = runtime.loadWriter();
		const template = writer.bodyOnlyTemplate(fs.readFileSync(TAGGED_TEMPLATE), { libraries });
		fs.writeFileSync(output, writer.render(template, acrModule.docModel(acr), { libraries }).bytes);
	}
	process.stdout.write(format(COPY.written, { path: output }) + '\n');
	if (acr.blankDetails.length) process.stdout.write(format(COPY.blankDetails, { details: acr.blankDetails.join(', ') }) + '\n');
	return 0;
}

if (require.main === module) {
	process.exitCode = main(process.argv.slice(2));
}

module.exports = { main };
