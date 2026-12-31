#!/usr/bin/env node
/* Writes report-template-data.js: the report kit's tagged Word template,
   report-kit/report_template_tagged.docx, as a classic script.

   The Workbench generates Word documents from a double-clicked file:// copy,
   where a page cannot fetch a file beside it, so the default template
   travels as a script the page loads like any other. The script carries the
   template's bytes in base64 with their sha256, and
   tests/js/smoke_report_template_data.js fails when the two drift apart.

   Usage:
     node tools/embed-report-template.js          write the script
     node tools/embed-report-template.js --check  exit 1 if it is out of date */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TEMPLATE = 'report-kit/report_template_tagged.docx';
const OUTPUT = path.join(ROOT, 'app', 'report-template-data.js');
const LINE = 100;

function render(bytes) {
	const base64 = Buffer.from(bytes).toString('base64');
	const lines = [];
	for (let i = 0; i < base64.length; i += LINE) lines.push(`\t\t'${base64.slice(i, i + LINE)}',`);
	const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
	return `/* The report kit's tagged Word template, ${TEMPLATE}, as a script, so
   the Workbench can generate Word documents from a file:// copy as well as a
   served one. Written by node tools/embed-report-template.js; do not edit.
   tests/js/smoke_report_template_data.js checks it against the template. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettleReportTemplate = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const BASE64 = [
${lines.join('\n')}
	].join('');

	/* The template's bytes, decoded afresh on each call. */
	function bytes() {
		if (typeof atob === 'function') {
			const binary = atob(BASE64);
			const out = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
			return out;
		}
		return new Uint8Array(Buffer.from(BASE64, 'base64'));
	}

	return Object.freeze({
		name: '${TEMPLATE}',
		sha256: '${sha256}',
		size: ${bytes.length},
		bytes,
	});
}));
`;
}

function main(argv) {
	const expected = render(fs.readFileSync(path.join(ROOT, TEMPLATE)));
	if (argv.includes('--check')) {
		const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, 'utf8') : '';
		if (current !== expected) {
			process.stderr.write('report-template-data.js does not match the tagged template. Run: node tools/embed-report-template.js\n');
			return 1;
		}
		process.stdout.write('report-template-data.js matches the tagged template.\n');
		return 0;
	}
	fs.writeFileSync(OUTPUT, expected);
	process.stdout.write(`Wrote ${path.relative(ROOT, OUTPUT)}\n`);
	return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { render, OUTPUT, TEMPLATE };
