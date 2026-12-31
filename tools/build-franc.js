#!/usr/bin/env node
/* Rebuild extension/vendor/franc.js from the pinned npm packages.

   franc's published builds are ES modules, and the Scanner has no build
   step: the service worker loads its modules with importScripts and the
   page bundle through chrome.scripting, both of which take classic
   scripts only. So the wrapper below is committed rather than fetched,
   and every input is pinned by digest the way tools/fetch-axe.js pins
   axe-core.

   What this does, and nothing more:
     - fetches the four pinned tarballs with `npm pack`;
     - refuses any tarball whose sha512 is not the pinned integrity;
     - rewrites each module's `import`/`export` lines into a per-module
       closure, leaving every other byte of the sources alone;
     - writes one UMD file exposing `franc` and `francAll`;
     - records that file's sha256 in extension/vendor/franc.txt, which
       tests/js/smoke_dependency_manifest.js holds the committed file to.

   The rewrite is mechanical and total: a source line that starts with
   `import` or `export` and does not match the two forms below stops the
   build rather than being carried through unrecognised.

   Run: node tools/build-franc.js
   Then: node extension/tests/smoke_ai_language_of_parts.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { runNpm } = require('./npm-command');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'extension', 'vendor', 'franc.js');
const DIGEST = path.join(ROOT, 'extension', 'vendor', 'franc.txt');
const DIGEST_LINE = /^(file[ \t]+franc\.js[ \t]+sha256:)[0-9a-f]{64}[ \t]*$/m;

/* The pin. Versions and sha512 integrity exactly as the registry
   publishes them; docs/DEPENDENCIES.md carries the same numbers. */
const PACKAGES = [
	{
		name: 'collapse-white-space',
		version: '2.1.0',
		integrity: 'sha512-loKTxY1zCOuG4j9f6EPnuyyYkf58RnhhWTvRoZEokgB+WbdXehfjFviyOVYkqzEWz1Q5kRiZdBYS5SwxbQYwzw==',
		files: [{ file: 'index.js', variable: 'collapseWhiteSpaceModule' }],
	},
	{
		name: 'n-gram',
		version: '2.0.2',
		integrity: 'sha512-S24aGsn+HLBxUGVAUFOwGpKs7LBcG4RudKU//eWzt/mQ97/NMKQxDWHyHx63UNWk/OOdihgmzoETn1tf5nQDzQ==',
		files: [{ file: 'index.js', variable: 'nGramModule' }],
	},
	{
		name: 'trigram-utils',
		version: '2.0.1',
		integrity: 'sha512-nfWIXHEaB+HdyslAfMxSqWKDdmqY9I32jS7GnqpdWQnLH89r6A5sdk3fDVYqGAZ0CrT8ovAFSAo6HRiWcWNIGQ==',
		files: [{ file: 'index.js', variable: 'trigramUtilsModule' }],
	},
	{
		name: 'franc-all',
		version: '7.2.0',
		integrity: 'sha512-ZR6ciLQTDBaOvBdkOd8+vqDzaLtmIXRa9GCzcAlaBpqNAKg9QrtClPmqiKac5/xZXfCZGMo1d8dIu1T0BLhHEg==',
		files: [
			{ file: 'expressions.js', variable: 'francExpressionsModule' },
			{ file: 'data.js', variable: 'francDataModule' },
			{ file: 'index.js', variable: 'francModule' },
		],
	},
];

/* Module specifier -> the closure variable that holds its exports. Every
   import in the four packages resolves here; one that does not stops the
   build, because a silently dropped import would ship a broken file. */
const SPECIFIERS = {
	'collapse-white-space': 'collapseWhiteSpaceModule',
	'n-gram': 'nGramModule',
	'trigram-utils': 'trigramUtilsModule',
	'./expressions.js': 'francExpressionsModule',
	'./data.js': 'francDataModule',
};

const IMPORT_LINE = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)'\s*;?\s*$/;
const EXPORT_LINE = /^export\s+(const|let|function)\s+([A-Za-z_$][\w$]*)/;

function fail(message) {
	console.error(`build-franc: ${message}`);
	process.exit(1);
}

function integrityOf(file) {
	return `sha512-${crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;
}

/* One ES module rewritten into a closure that returns its exports. Only
   whole `import` and `export` lines are touched; nothing else moves. */
function closureFor(pkg, entry, source) {
	const exported = [];
	const body = source.split('\n').map(line => {
		const imported = IMPORT_LINE.exec(line);
		if (imported) {
			const holder = SPECIFIERS[imported[2]];
			if (!holder) fail(`${pkg.name}/${entry.file} imports '${imported[2]}', which the specifier map does not name`);
			return `\tconst {${imported[1].trim()}} = ${holder};`;
		}
		const declared = EXPORT_LINE.exec(line);
		if (declared) {
			exported.push(declared[2]);
			return `\t${line.replace(/^export\s+/, '')}`;
		}
		if (/^\s*(?:import|export)\b/.test(line)) {
			fail(`${pkg.name}/${entry.file} carries a module line this build does not recognise: ${line.trim()}`);
		}
		return line ? `\t${line}` : line;
	}).join('\n');
	if (!exported.length) fail(`${pkg.name}/${entry.file} exports nothing`);
	return [
		`// ---- ${pkg.name} ${pkg.version} — ${entry.file} ----`,
		`const ${entry.variable} = (function () {`,
		body.replace(/\s+$/, ''),
		`\treturn { ${exported.join(', ')} };`,
		'}());',
		'',
	].join('\n');
}

function main() {
	const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-franc-'));
	const closures = [];
	try {
		PACKAGES.forEach(pkg => {
			const spec = `${pkg.name}@${pkg.version}`;
			runNpm(['pack', spec, '--silent'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] });
			const tarball = path.join(work, `${pkg.name}-${pkg.version}.tgz`);
			if (!fs.existsSync(tarball)) fail(`npm pack ${spec} produced no ${path.basename(tarball)}`);
			const actual = integrityOf(tarball);
			if (actual !== pkg.integrity) {
				fail(`${spec} integrity is ${actual}, the pin says ${pkg.integrity} — refusing to vendor it`);
			}
			const extracted = path.join(work, pkg.name);
			fs.mkdirSync(extracted, { recursive: true });
			// Relative names: GNU tar, as Git Bash puts it on PATH, reads a drive
			// letter's colon as a remote host; Windows' own tar and Unix tar accept
			// relative names alike.
			execFileSync('tar', ['xzf', path.basename(tarball), '-C', pkg.name], { cwd: work, stdio: 'inherit' });
			pkg.files.forEach(entry => {
				const source = fs.readFileSync(path.join(extracted, 'package', entry.file), 'utf8');
				closures.push(closureFor(pkg, entry, source));
			});
		});
	} finally {
		fs.rmSync(work, { recursive: true, force: true });
	}

	const pins = PACKAGES.map(pkg => `     ${pkg.name} ${pkg.version}\n       ${pkg.integrity}`).join('\n');
	const file = `/* Auditpad Scanner — vendored language identifier (franc-all).

   franc, by Titus Wormer, released under the MIT License. The licence text travels beside this file
   as FRANC-LICENSE.txt, as axe-core's does. The trigram tables franc
   embeds derive from the Universal Declaration of Human Rights.

   franc-all is the complete build. The smaller franc and franc-min builds
   carry no Welsh, Irish or Scottish Gaelic, which are the languages a
   British public-sector page is most likely to carry a passage of, so the
   complete set is the only one that answers the question this feature
   asks. Its breadth is narrowed at the call site instead:
   shared/ai-page-context.js passes franc's own \`only\` option.

   THIS FILE IS GENERATED. Do not edit it by hand — run
   \`node tools/build-franc.js\`, which fetches the pinned packages below,
   verifies each tarball's sha512 against the pin, and rewrites the
   published ES modules into the classic script the Scanner can load.
   Every other byte is the published source, unchanged.

   Pinned packages:
${pins}

   Exposes \`FettleFranc\` with franc's own two functions:
     franc(text, options)     -> one ISO 639-3 code, or 'und'
     francAll(text, options)  -> [code, confidence] pairs, best first
   Both take franc's own options ({ only, ignore, minLength }). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettleFranc = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

${closures.join('\n')}
	return {
		VERSION: '${PACKAGES[PACKAGES.length - 1].version}',
		BUILD: 'franc-all',
		franc: francModule.franc,
		francAll: francModule.francAll,
	};
}));
`;
	fs.writeFileSync(OUT, file, 'utf8');
	// One end-to-end reading, through the same `only` narrowing the product
	// uses, so a build that wrapped the modules wrongly stops here.
	const built = require(OUT);
	const only = ['eng', 'cym', 'fra'];
	if (built.franc('The quick brown fox jumps over the lazy dog again and again.', { only }) !== 'eng'
		|| built.franc("Mae'r llyfrgell ar agor bob dydd o'r wythnos ac mae croeso i bawb ddod i mewn.", { only }) !== 'cym') {
		fail('the built file does not read plain English as eng and plain Welsh as cym');
	}
	const digest = crypto.createHash('sha256').update(fs.readFileSync(OUT)).digest('hex');
	const manifest = fs.readFileSync(DIGEST, 'utf8');
	if (!DIGEST_LINE.test(manifest)) fail(`${path.relative(ROOT, DIGEST)} has no "file franc.js sha256:" line to record the digest in`);
	const recorded = manifest.match(DIGEST_LINE)[0].split('sha256:')[1].trim();
	fs.writeFileSync(DIGEST, manifest.replace(DIGEST_LINE, `$1${digest}`), 'utf8');
	console.log(`build-franc: wrote ${path.relative(ROOT, OUT)} (${fs.statSync(OUT).size} bytes)`);
	console.log(recorded === digest
		? `build-franc: sha256 ${digest} matches ${path.relative(ROOT, DIGEST)}`
		: `build-franc: sha256 is now ${digest} (was ${recorded}); commit ${path.relative(ROOT, DIGEST)} with franc.js`);
	process.exit(0);
}

main();
