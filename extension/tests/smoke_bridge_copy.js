'use strict';

const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'content', 'bridge.js'), 'utf8');
let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

check('compatibility protocol names remain unchanged',
	source.includes("'a11y-workbench-import-result'")
	&& source.includes("'a11y-scanner-export'"));

if (failures) console.error(`${failures} bridge-copy smoke check(s) failed.`);
else console.log('All bridge-copy smoke checks passed.');
process.exit(failures ? 1 : 0);
