/* why-test: security – a local web server started without a bind address
   listens on every network, so anyone nearby can read the audits in the
   folder it serves. Pins that every instruction this repository writes
   for Python's web server keeps it to this computer. */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = process.env.FETTLE_BINDING_ROOT || path.join(__dirname, '..', '..');
// Files the kit installs, vendored code and the research notebook are not
// instructions this repository gives anyone.
const SKIPPED = /^(?:\.kit\/|\.claude\/|vendor\/|extension\/vendor\/|research\/|node_modules\/)/;

let files;
try {
	files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n');
} catch (err) {
	files = [];
	(function walk(dir) {
		for (const name of fs.readdirSync(path.join(ROOT, dir))) {
			const rel = dir ? `${dir}/${name}` : name;
			if (fs.statSync(path.join(ROOT, rel)).isDirectory()) walk(rel);
			else files.push(rel);
		}
	})('');
}

const offenders = [];
let commands = 0;
for (const rel of files) {
	if (!rel || SKIPPED.test(rel) || !/\.(?:md|html|txt|ps1|sh|bat|cmd)$/i.test(rel)) continue;
	const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
	lines.forEach((line, index) => {
		if (!/-m\s+http\.server\b/.test(line)) return;
		commands += 1;
		if (!/--bind\s+127\.0\.0\.1\b/.test(line)) offenders.push(`${rel}:${index + 1}`);
	});
}

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  ok   ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? ` (${detail})` : ''}`); }
}

check('the instructions that start a web server are found', commands > 0);
check('every web server the instructions start listens on this computer only', offenders.length === 0, offenders.join(', '));

console.log(failures ? `\nFAILED (${failures})` : '\nAll local server binding rules passed');
process.exit(failures ? 1 : 0);
