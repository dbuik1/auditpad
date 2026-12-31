#!/usr/bin/env node
/* Auditpad — mirror sync command.

   The root files are the source of truth (AGENTS.md, "Repository
   architecture"). The Scanner carries byte-identical copies of the shared
   modules listed below and of the typefaces because a packaged extension
   can only load files inside its own directory, so every root edit has to
   be repeated there. This command repeats it: it copies root over mirror, never the
   other way, so a mirror edit made by mistake is discarded rather than
   promoted.

   Copying is skipped where the bytes already match, so a second run reports
   the same state and writes nothing.

   Run: node tools/sync-mirrors.js
        node tools/sync-mirrors.js --check   (writes nothing; exits 1 and
        names each mirror that differs from its root source, and each
        colour token in TOKEN_COPIES that differs from style.css)

   Required as a module it runs nothing and exports SHARED_MODULES,
   VENDOR_FILES and TOKEN_COPIES, the one list of mirrors and token copies
   that the docs and the drift smokes read instead of keeping their own.
*/
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// The modules in app/ that the Scanner carries under extension/shared/, byte for
// byte. A module added here is synced, checked and pinned by every drift
// smoke; .gitattributes needs its line-ending line too.
const SHARED_MODULES = [
	'question-bank.js',
	'tutorial-engine.js',
	'workbench-question-pack.js',
	'report-prose.js',
	'fettle-ai.js',
	'ai-model-catalogue.js',
	'picker-markup.js',
	'info-note.css',
	'segment-motion.js',
	'segment-motion.css',
	'workbench-ai-style.js',
	'ai-exemplars.js',
	'wcag-exceptions.js',
	'workbench-wcag-retrieval.js',
	'workbench-coach.js',
	'workbench-team-bundle.js',
	'workbench-pack-trust.js',
	'workbench-page-identity.js',
	'workbench-sample-page-list.js',
	'workbench-pack-folder.js',
	'keyboard-chords.js',
	'reading-settings.js',
	'palettes.css',
];

// The WCAG 2.2 sources snapshot the Testing coach quotes in both products.
// tests/js/smoke_dependency_manifest.js pins the root copy's digest, and
// --check holds this mirror's bytes to it. The Lucide licence travels with
// the side panel's icons, which are Lucide's own drawings, so the Scanner's
// package carries the same text the Workbench does.
const VENDOR_FILES = [
	[path.join('vendor', 'wcag-sources.js'), path.join('extension', 'vendor', 'wcag-sources.js')],
	[path.join('vendor', 'lucide', 'LUCIDE-LICENSE.txt'), path.join('extension', 'vendor', 'LUCIDE-LICENSE.txt')],
];

// The SIL Open Font License requires both licence texts to travel with the
// fonts, so extension/fonts/ carries them beside the font files.
// tests/js/smoke_offline_capability.js holds both copies to fonts/fonts.sha256.
const FONT_LICENCES = ['OFL-atkinsonhyperlegiblenext.txt', 'OFL-jetbrainsmono.txt'];
const PANEL_CSS = path.join('extension', 'sidepanel', 'sidepanel.css');
const SCANNER_FONTS = path.join('extension', 'fonts');

// The colour tokens are defined once, in the first :root block of style.css
// and its first :root[data-theme='dark'] block. These files keep their own
// copy, because a hosted page or the Scanner panel cannot load the
// Workbench's stylesheet, so they cannot be copied byte for byte. Each colour
// a copy sets must be a style.css token with the value style.css gives it in
// the same theme. The page the release-notes tool writes is listed beside
// the tool, so a page left unregenerated is caught too.
// extension/shared/palette.js is left out on purpose: the surfaces the
// Scanner injects into a page under test keep their own palette and the
// yellow ring, which must stay visible on any site's colours.
const TOKEN_SOURCE = path.join('app', 'style.css');
const TOKEN_COPIES = [
	PANEL_CSS,
	path.join('accessibility', 'index.html'),
	path.join('ai', 'index.html'),
	path.join('team', 'index.html'),
	path.join('privacy', 'index.html'),
	path.join('support', 'index.html'),
	path.join('tools', 'make_whats_new.py'),
	path.join('whats-new', 'index.html'),
];

function fail(message) {
	console.error(message);
	process.exit(1);
}

function read(relative) {
	try {
		return fs.readFileSync(path.join(ROOT, relative));
	} catch (error) {
		fail(`Could not read ${relative}: ${error.message}\nRestore the file, then run node tools/sync-mirrors.js again.`);
	}
	return null;
}

// The Scanner's font mirror is whatever it already carries, plus the faces
// its stylesheet declares and the two licences — so a deleted face is
// restored rather than quietly left missing.
function scannerFontNames() {
	const declared = [...read(PANEL_CSS).toString('utf8').matchAll(/src:\s*url\(([^)]+)\)/g)]
		.map(match => match[1].replace(/['"]/g, '').trim())
		.filter(reference => reference.startsWith('../fonts/'))
		.map(reference => path.basename(reference));
	let present = [];
	try {
		present = fs.readdirSync(path.join(ROOT, SCANNER_FONTS));
	} catch (error) {
		if (error.code !== 'ENOENT') fail(`Could not read ${SCANNER_FONTS}: ${error.message}`);
	}
	return [...new Set([...declared, ...FONT_LICENCES, ...present])].sort();
}

// The declarations of the first rule whose selector the pattern matches, as
// { '--name': 'value' }. Token blocks hold no nested braces, so the rule ends
// at the first closing brace.
function declarationsOf(text, selector) {
	const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '');
	const start = stripped.search(selector);
	if (start === -1) return {};
	const open = stripped.indexOf('{', start);
	const body = stripped.slice(open + 1, stripped.indexOf('}', open));
	const out = {};
	body.split(';').forEach(part => {
		const match = part.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/);
		if (match) out[match[1]] = match[2];
	});
	return out;
}

const LIGHT_ROOT = /:root\s*\{/;
const DARK_STORED = /:root\[data-theme=['"]dark['"]\]\s*\{/;
const DARK_SYSTEM = /:root:not\(\[data-theme=['"]light['"]\]\)\s*\{/;
const COLOUR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([^()]*\))$/i;

// A value with one-level var() references resolved against the light block,
// where the Scanner panel keeps its --dark-* values, and spaces normalised.
function colourValue(value, light) {
	let resolved = value;
	for (let depth = 0; depth < 4; depth += 1) {
		const reference = resolved.match(/^var\(\s*(--[\w-]+)\s*\)$/);
		if (!reference || !(reference[1] in light)) break;
		resolved = light[reference[1]];
	}
	const compact = resolved.toLowerCase().replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s*,\s*/g, ', ');
	return COLOUR.test(compact) ? compact : null;
}

// Each colour token a copy sets that style.css lacks or gives another value
// in the same theme, as 'file --token (theme): copy value, style.css value'.
function tokenDrift() {
	if (!fs.existsSync(path.join(ROOT, TOKEN_SOURCE))) return [];
	const source = read(TOKEN_SOURCE).toString('utf8');
	const sourceLight = declarationsOf(source, LIGHT_ROOT);
	const themes = { light: sourceLight, dark: { ...sourceLight, ...declarationsOf(source, DARK_STORED) } };
	const problems = [];
	TOKEN_COPIES.filter(copy => fs.existsSync(path.join(ROOT, copy))).forEach(copy => {
		const text = read(copy).toString('utf8');
		const light = declarationsOf(text, LIGHT_ROOT);
		const blocks = [
			['light', light],
			['dark, stored choice', { ...light, ...declarationsOf(text, DARK_STORED) }],
			['dark, system setting', { ...light, ...declarationsOf(text, DARK_SYSTEM) }],
		];
		const seen = new Set();
		blocks.forEach(([theme, tokens]) => {
			const reference = themes[theme === 'light' ? 'light' : 'dark'];
			Object.entries(tokens).forEach(([name, value]) => {
				if (name.startsWith('--dark-')) return;
				const here = colourValue(value, tokens);
				if (!here) return;
				const there = name in reference ? colourValue(reference[name], reference) : null;
				if (here === there) return;
				const line = name in reference
					? `${copy} ${name} (${theme}): ${here} here, ${reference[name]} in ${TOKEN_SOURCE}`
					: `${copy} ${name} (${theme}): ${here} here, and ${TOKEN_SOURCE} has no such token`;
				const key = `${name} ${here}`;
				if (!seen.has(key)) problems.push(line);
				seen.add(key);
			});
		});
	});
	return problems;
}

function reportTokenDrift(problems) {
	if (!problems.length) return;
	console.error(`${problems.length} colour token${problems.length === 1 ? ' differs' : 's differ'} from ${TOKEN_SOURCE}:`);
	problems.forEach(line => console.error(`  ${line}`));
	fail(`Set each one to the ${TOKEN_SOURCE} token and value by hand; this command copies no token.`);
}

function main() {
	const pairs = [
		...SHARED_MODULES.map(name => [path.join('app', name), path.join('extension', 'shared', name)]),
		...scannerFontNames().map(name => [path.join('fonts', name), path.join(SCANNER_FONTS, name)]),
		...VENDOR_FILES,
	];

	const checkOnly = process.argv.includes('--check');
	const copied = [];
	const differing = [];
	let matched = 0;

	pairs.forEach(([source, mirror]) => {
		if (!fs.existsSync(path.join(ROOT, source))) {
			fail(`The mirror ${mirror} has no root source at ${source}.\nRestore ${source} or delete the mirror, then run node tools/sync-mirrors.js again.`);
		}
		const bytes = read(source);
		const mirrorPath = path.join(ROOT, mirror);
		if (fs.existsSync(mirrorPath) && fs.statSync(mirrorPath).isFile() && read(mirror).equals(bytes)) {
			matched += 1;
			return;
		}
		if (checkOnly) {
			differing.push([source, mirror]);
			return;
		}
		try {
			fs.mkdirSync(path.dirname(mirrorPath), { recursive: true });
			fs.writeFileSync(mirrorPath, bytes);
		} catch (error) {
			fail(`Could not write ${mirror}: ${error.message}\nCheck the file is writable, then run node tools/sync-mirrors.js again.`);
		}
		copied.push([source, mirror]);
	});

	if (checkOnly && differing.length) {
		console.error(`${differing.length} mirror${differing.length === 1 ? ' differs' : 's differ'} from ${differing.length === 1 ? 'its root source' : 'their root sources'}:`);
		differing.forEach(([source, mirror]) => console.error(`  ${source} -> ${mirror}`));
		fail('Run node tools/sync-mirrors.js to copy root over the mirrors.');
	}
	if (checkOnly) reportTokenDrift(tokenDrift());

	if (!copied.length) {
		console.log(`All ${matched} mirrors already match their root sources. Nothing to copy.`);
		process.exit(0);
	}

	console.log(`Copied ${copied.length} root file${copied.length === 1 ? '' : 's'} over ${copied.length === 1 ? 'its mirror' : 'their mirrors'}:`);
	copied.forEach(([source, mirror]) => console.log(`  ${source} -> ${mirror}`));
	console.log(`${matched} mirror${matched === 1 ? '' : 's'} already matched.`);
	process.exit(0);
}

if (require.main === module) main();

module.exports = { SHARED_MODULES, VENDOR_FILES, TOKEN_COPIES };
