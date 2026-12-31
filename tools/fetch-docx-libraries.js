#!/usr/bin/env node
/* Fetch or verify the vendored Word document libraries under vendor/docx/.

   The JavaScript report writer runs on PizZip and docxtemplater, loaded as
   plain browser scripts, and under Node on @xmldom/xmldom as well.
   vendor/docx-libraries.txt pins one npm release of each: the version, the
   tarball's sha512 integrity as the registry publishes it, and the sha256 of
   each file taken out of it.

   What this does, and nothing more:
     - fetches each pinned tarball with `npm pack`;
     - refuses it unless its sha512 is the pinned integrity;
     - takes the manifest's files out of it;
     - without --refresh: compares them with the committed files and the
       manifest digests, and fails on any difference, writing nothing;
     - with --refresh: writes the files under vendor/ and rewrites the
       manifest's file digests from them.

   Run: node tools/fetch-docx-libraries.js            verify
        node tools/fetch-docx-libraries.js --refresh  take the pinned releases */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { runNpm } = require('./npm-command');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor');
const MANIFEST = path.join(VENDOR, 'docx-libraries.txt');

function fail(message) {
	console.error(`fetch-docx-libraries: ${message}`);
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
	const packages = new Map();
	text.split('\n').forEach(line => {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) return;
		const parts = trimmed.split(/\s+/);
		if (parts[0] === 'package') {
			if (!/^\d+\.\d+\.\d+$/.test(parts[2] || '') || !(parts[3] || '').startsWith('sha512-')) fail(`malformed package line: ${trimmed}`);
			packages.set(parts[1], { name: parts[1], version: parts[2], integrity: parts[3], files: [] });
		} else if (parts[0] === 'file') {
			const entry = packages.get(parts[1]);
			if (!entry) fail(`file line names a package not declared above it: ${trimmed}`);
			if (!/^package\//.test(parts[2] || '') || /\.\./.test(parts[2] + parts[3])) fail(`malformed file line: ${trimmed}`);
			entry.files.push({ packaged: parts[2], vendored: parts[3], digest: (parts[4] || '').replace(/^sha256:/, '') });
		} else {
			fail(`unrecognised manifest line: ${trimmed}`);
		}
	});
	if (!packages.size) fail('the manifest names no package');
	return { text, packages };
}

function writeManifest(manifest, digests) {
	const lines = manifest.text.split('\n').map(line => {
		const match = line.match(/^(file\s+\S+\s+\S+\s+(\S+)\s+)sha256:[0-9a-f]{64}\s*$/);
		if (!match || !digests.has(match[2])) return line;
		return `${match[1]}sha256:${digests.get(match[2])}`;
	});
	fs.writeFileSync(MANIFEST, lines.join('\n'));
}

function tarballName(entry) {
	return `${entry.name.replace(/^@/, '').replace('/', '-')}-${entry.version}.tgz`;
}

function main() {
	const refresh = process.argv.includes('--refresh');
	const manifest = readManifest();
	const digests = new Map();
	const problems = [];
	manifest.packages.forEach(entry => {
		const spec = `${entry.name}@${entry.version}`;
		const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-docx-'));
		try {
			runNpm(['pack', spec, '--silent'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] });
			const tarball = path.join(work, tarballName(entry));
			if (!fs.existsSync(tarball)) fail(`npm pack ${spec} produced no ${path.basename(tarball)}`);
			const actual = integrityOf(tarball);
			if (actual !== entry.integrity) {
				fail(`${spec} integrity is ${actual}, the pin says ${entry.integrity} — refusing to vendor it`);
			}
			// Relative names: GNU tar, as Git Bash puts it on PATH, reads a drive
			// letter's colon as a remote host; Windows' own tar and Unix tar accept
			// relative names alike.
			execFileSync('tar', ['xzf', path.basename(tarball)], { cwd: work, stdio: 'inherit' });
			entry.files.forEach(file => {
				const source = path.join(work, ...file.packaged.split('/'));
				if (!fs.existsSync(source)) fail(`${spec} carries no ${file.packaged}`);
				const digest = sha256(source);
				digests.set(file.vendored, digest);
				const target = path.join(VENDOR, ...file.vendored.split('/'));
				if (refresh) {
					fs.mkdirSync(path.dirname(target), { recursive: true });
					fs.copyFileSync(source, target);
					return;
				}
				if (file.digest !== digest) problems.push(`${file.vendored}: the release's file is sha256 ${digest}, the manifest says ${file.digest || 'nothing'}`);
				if (!fs.existsSync(target)) problems.push(`${file.vendored} is not committed`);
				else if (sha256(target) !== digest) problems.push(`${file.vendored}: the committed file is sha256 ${sha256(target)}, the release's is ${digest}`);
			});
		} finally {
			fs.rmSync(work, { recursive: true, force: true });
		}
	});
	if (refresh) {
		writeManifest(manifest, digests);
		console.log('vendor/docx/ now carries the pinned releases; the manifest digests were rewritten.');
		return;
	}
	if (problems.length) {
		problems.forEach(problem => console.error(`  ${problem}`));
		fail('the vendored files differ from the pinned releases; nothing was changed. Re-run with --refresh to take the releases.');
	}
	console.log(`vendor/docx/ matches ${Array.from(manifest.packages.values()).map(entry => `${entry.name}@${entry.version}`).join(', ')} exactly.`);
}

main();
