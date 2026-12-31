/* Smoke test: report-template-data.js carries exactly the report kit's
   tagged Word template, the one the Workbench renders reports and
   statements on when no organisation template is chosen.

   Fails when the template changes and the script is not rewritten with
   node tools/embed-report-template.js.
   Run: node tests/js/smoke_report_template_data.js */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const data = require(path.join(ROOT, 'app', 'report-template-data.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const template = fs.readFileSync(path.join(ROOT, data.name));
const bytes = data.bytes();
check('the script names the tracked tagged template', data.name === 'report-kit/report_template_tagged.docx');
check('its bytes are the template\'s, byte for byte',
	bytes.length === template.length && Buffer.compare(Buffer.from(bytes), template) === 0 && data.size === template.length);
check('its recorded sha256 is the template\'s',
	data.sha256 === crypto.createHash('sha256').update(template).digest('hex'));
const again = data.bytes();
again[0] = 0;
check('each call decodes a fresh copy', data.bytes()[0] === template[0]);
const result = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'embed-report-template.js'), '--check'], { encoding: 'utf8' });
check('the embedding tool agrees the script is current', result.status === 0, result.stderr || result.stdout);

if (failures) {
	console.error(`\n${failures} check(s) failed.`);
	process.exit(1);
}
console.log('\nAll embedded template checks passed.');
process.exit(0);
