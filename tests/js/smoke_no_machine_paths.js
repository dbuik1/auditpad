// Machine-path scan.
//
// Run: node tests/js/smoke_no_machine_paths.js
//
// A path rooted at one machine's home directory is wrong for every other
// checkout, so no tracked or unignored file may carry one. Paths in the
// repository are written relative to its root.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');

// Vendored third-party code is licensed as-is, not authored here.
const SKIP_DIRS = new Set(['vendor']);

// This file carries the probe strings that prove its own patterns match, so
// it is asserted against at the end rather than scanned.
const SELF = 'tests/js/smoke_no_machine_paths.js';

const SCANNED_EXTENSIONS = /\.(js|py|json|md|html|css|txt|yml|yaml|sh)$/i;

// Linux and macOS home-directory roots. The Windows form (a drive letter
// followed by Users) is covered by the second alternative. A home-rooted
// file: URL is a synthetic origin in a fixture, not a checkout path, so the
// scheme excludes it.
const MACHINE_PATH = /(?:(?<!file:\/\/)\/home\/[A-Za-z0-9_.-]+\/|(?:^|[^A-Za-z0-9])(?:[A-Za-z]:[\\/])?\/?Users\/[A-Za-z0-9_.-]+\/)/g;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

// Ignored content is local data the retention policy forbids inspecting, so
// the listing comes from git rather than a directory walk.
let gitListing;
try {
	gitListing = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' });
} catch (error) {
	console.error(`The machine-path scan needs git to list repository files: ${error.message}`);
	process.exit(1);
}
const files = gitListing.split('\0')
	.filter(Boolean)
	.filter(name => SCANNED_EXTENSIONS.test(name))
	.filter(name => !name.split('/').some(part => SKIP_DIRS.has(part)))
	.filter(name => name !== SELF);
check('the scan found files to inspect', files.length > 50, `${files.length} files`);

const hits = [];
let scanned = 0;
for (const relative of files) {
	let text;
	try { text = fs.readFileSync(path.join(ROOT, relative), 'utf8'); } catch (e) { continue; }
	scanned += 1;
	text.split('\n').forEach((line, index) => {
		if (MACHINE_PATH.test(line)) hits.push(`${relative}:${index + 1}: ${line.trim().slice(0, 100)}`);
		MACHINE_PATH.lastIndex = 0;
	});
}
check('the scan inspected the repository', scanned > 50, `${scanned} files scanned`);
check('no file carries a path rooted at a home directory', hits.length === 0, hits.slice(0, 20).join('\n  '));

// Guard the scan itself: a pattern that stopped matching would report a clean
// repository having examined nothing.
const probes = ['/home/someone/project/script.js', 'see /Users/someone/project', 'C:/Users/someone/project'];
check('the scan still recognises a home-rooted path',
	probes.every(probe => { const hit = MACHINE_PATH.test(probe); MACHINE_PATH.lastIndex = 0; return hit; }));
check('the scan leaves repository-relative paths alone',
	['tests/run_all.js', 'docs/USERS.md', '/usr/bin/env python3', 'file:///home/auditor/index.html'].every(probe => { const hit = MACHINE_PATH.test(probe); MACHINE_PATH.lastIndex = 0; return !hit; }));

console.log(failures ? `\nFAILED (${failures})` : '\nMachine-path checks passed');
process.exit(failures ? 1 : 0);
