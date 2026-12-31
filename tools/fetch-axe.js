#!/usr/bin/env node
/* Fetch or verify the vendored axe-core under extension/vendor/.

   The Scanner ships axe.min.js and the text of its licence, the Mozilla
   Public License 2.0, from one npm release. extension/vendor/axe-core.txt pins that release: the version,
   the tarball's sha512 integrity as the registry publishes it, and the
   sha256 of each file taken out of it — the same discipline
   tools/build-franc.js applies to the language identifier and
   tools/fetch-docx-libraries.js to the Word libraries.

   What this does, and nothing more:
     - fetches the pinned tarball with `npm pack`;
     - refuses it unless its sha512 is the pinned integrity;
     - takes package/axe.min.js and package/LICENSE out of it;
     - without --refresh: compares the two with the committed files and the
       manifest digests, and fails on any difference, writing nothing;
     - with --refresh: writes both files into extension/vendor/ and rewrites
       the manifest's file digests from them.

   Run: node tools/fetch-axe.js            verify
        node tools/fetch-axe.js --refresh  take the pinned release */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { runNpm } = require('./npm-command');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'extension', 'vendor');
const MANIFEST = path.join(VENDOR, 'axe-core.txt');
const FILES = [
	{ packaged: 'axe.min.js', vendored: 'axe.min.js' },
	{ packaged: 'LICENSE', vendored: 'AXE-CORE-LICENSE.txt' },
];

function fail(message) {
	console.error(`fetch-axe: ${message}`);
	process.exit(1);
}

function sha256(file) {
	return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function integrityOf(file) {
	return `sha512-${crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;
}

function readManifest() {
	const text = fs.readFileSync(MANIFEST, 'utf8');
	const manifest = { version: '', integrity: '', files: new Map(), text };
	text.split('\n').forEach(line => {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) return;
		const parts = trimmed.split(/\s+/);
		if (parts[0] === 'axe-version') manifest.version = parts[1] || '';
		else if (parts[0] === 'integrity') manifest.integrity = parts[1] || '';
		else if (parts[0] === 'file') manifest.files.set(parts[1], (parts[2] || '').replace(/^sha256:/, ''));
		else fail(`unrecognised manifest line: ${trimmed}`);
	});
	if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) fail('the manifest names no axe-version');
	if (!manifest.integrity.startsWith('sha512-')) fail('the manifest names no sha512 integrity');
	return manifest;
}

function writeManifest(manifest, digests) {
	const lines = manifest.text.split('\n').map(line => {
		const match = line.match(/^file\s+(\S+)\s+sha256:[0-9a-f]{64}\s*$/);
		if (!match || !digests.has(match[1])) return line;
		return `file        ${match[1].padEnd(21)} sha256:${digests.get(match[1])}`;
	});
	fs.writeFileSync(MANIFEST, lines.join('\n'));
}

function main() {
	const refresh = process.argv.includes('--refresh');
	const manifest = readManifest();
	const spec = `axe-core@${manifest.version}`;
	const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-axe-'));
	try {
		runNpm(['pack', spec, '--silent'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] });
		const tarball = path.join(work, `axe-core-${manifest.version}.tgz`);
		if (!fs.existsSync(tarball)) fail(`npm pack ${spec} produced no ${path.basename(tarball)}`);
		const actual = integrityOf(tarball);
		if (actual !== manifest.integrity) {
			fail(`${spec} integrity is ${actual}, the pin says ${manifest.integrity} — refusing to vendor it`);
		}
		// Relative names: GNU tar, as Git Bash puts it on PATH, reads a drive
		// letter's colon as a remote host; Windows' own tar and Unix tar accept
		// relative names alike.
		execFileSync('tar', ['xzf', path.basename(tarball)], { cwd: work, stdio: 'inherit' });
		const digests = new Map();
		const problems = [];
		FILES.forEach(entry => {
			const source = path.join(work, 'package', entry.packaged);
			if (!fs.existsSync(source)) fail(`${spec} carries no package/${entry.packaged}`);
			const digest = sha256(source);
			digests.set(entry.vendored, digest);
			const target = path.join(VENDOR, entry.vendored);
			if (refresh) {
				fs.copyFileSync(source, target);
				return;
			}
			if (!manifest.files.has(entry.vendored)) problems.push(`${entry.vendored} has no digest in the manifest`);
			else if (manifest.files.get(entry.vendored) !== digest) problems.push(`${entry.vendored}: the release's file is sha256 ${digest}, the manifest says ${manifest.files.get(entry.vendored)}`);
			if (!fs.existsSync(target)) problems.push(`${entry.vendored} is not committed`);
			else if (sha256(target) !== digest) problems.push(`${entry.vendored}: the committed file is sha256 ${sha256(target)}, the release's is ${digest}`);
		});
		if (refresh) {
			writeManifest(manifest, digests);
			console.log(`extension/vendor/ now carries ${spec}; the manifest digests were rewritten.`);
			return;
		}
		if (problems.length) {
			problems.forEach(problem => console.error(`  ${problem}`));
			fail('the vendored files differ from the pinned release; nothing was changed. Re-run with --refresh to take the release.');
		}
		console.log(`extension/vendor/ matches ${spec} exactly.`);
	} finally {
		fs.rmSync(work, { recursive: true, force: true });
	}
}

main();
