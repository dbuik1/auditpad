// Licence-name scan: the MIT License is always written by its official name.
//
// Run: node tests/js/smoke_licence_names.js
//
// AGENTS.md, "Editing and copy": a licence's official name is a proper noun,
// so it keeps its own spelling and capitals ("MIT License") even in British
// English text, and is never turned into an adjective. The generic noun
// "licence" stays British. The scan covers what this repository writes: it
// leaves alone vendored upstream licence texts, which are copied verbatim,
// and the files the agent kit installs, which this repository may not edit.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { isKitInstalled } = require('./helpers/kit-files');

const ROOT = path.join(__dirname, '..', '..');

// Any spelling or case of the name, and the adjective forms built on it.
// Assembled from fragments so this file does not match its own rule.
const NAME_VARIANT = new RegExp(`\\bMIT[ -]licen[cs]e[sd]?\\b`, 'gi');
const OFFICIAL_NAME = ['MIT', 'License'].join(' ');

// Upstream licence and notice texts travel with vendored code unchanged.
function isUpstreamLicenceText(relative) {
	if (relative === 'LICENSE') return true;
	const parts = relative.split('/');
	const inVendor = parts[0] === 'vendor' || (parts[0] === 'extension' && parts[1] === 'vendor');
	return inVendor && /LICEN[CS]E|NOTICE/i.test(parts[parts.length - 1]);
}

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

function offences(line) {
	const found = [];
	for (const match of line.matchAll(NAME_VARIANT)) {
		if (match[0] !== OFFICIAL_NAME) found.push(match[0]);
	}
	return found;
}

// Ignored content is local data the retention policy forbids inspecting, so
// the listing comes from git rather than a directory walk.
let gitListing;
try {
	gitListing = execFileSync('git', ['ls-files', '--cached', '-z'], { cwd: ROOT, encoding: 'utf8' });
} catch (error) {
	console.error(`The licence-name scan needs git to list tracked files: ${error.message}`);
	process.exit(1);
}
const files = gitListing.split('\0')
	.filter(Boolean)
	.filter(name => !name.split('/').includes('node_modules'))
	.filter(name => !isUpstreamLicenceText(name) && !isKitInstalled(name));
check('the scan found files to inspect', files.length > 50, `${files.length} files`);

const hits = [];
let scanned = 0;
for (const relative of files) {
	let buffer;
	try { buffer = fs.readFileSync(path.join(ROOT, relative)); } catch (e) { continue; }
	// A NUL byte marks a binary file: images, fonts, archives and documents.
	if (buffer.includes(0)) continue;
	scanned += 1;
	buffer.toString('utf8').split('\n').forEach((line, index) => {
		for (const variant of offences(line)) hits.push(`${relative}:${index + 1}: "${variant}" – write "${OFFICIAL_NAME}"`);
	});
}
check('the scan inspected the repository', scanned > 50, `${scanned} files scanned`);
check(`every tracked text file writes the licence as "${OFFICIAL_NAME}"`, hits.length === 0, hits.join('\n  '));

// Guard the scan itself: a pattern that stopped matching would report a clean
// repository having examined nothing.
const variants = ['licence', 'license', 'Licence', 'LICENCE', 'licensed', 'Licensed']
	.flatMap(word => [`MIT ${word}`, `MIT-${word}`]);
check('the scan still recognises every non-official spelling and adjective form',
	variants.every(variant => offences(`Released as ${variant} code.`).length === 1),
	variants.filter(variant => offences(`Released as ${variant} code.`).length !== 1).join(', '));
check('the scan accepts the official name and the generic British noun',
	[`under the ${OFFICIAL_NAME}`, `(The ${OFFICIAL_NAME})`, 'the licence text travels with it', 'a licence'].every(probe => offences(probe).length === 0));
check('the scan leaves alone upstream licence texts under vendor/ and the root LICENSE, and no other licence file',
	isUpstreamLicenceText('extension/vendor/FRANC-LICENSE.txt') && isUpstreamLicenceText('vendor/docx/xmldom/XMLDOM-LICENSE.txt')
	&& isUpstreamLicenceText('LICENSE') && !isUpstreamLicenceText('THIRD_PARTY_NOTICES.md')
	&& !isUpstreamLicenceText('docs/LICENSE-notes.md') && !isUpstreamLicenceText('vendor/docx/docxtemplater.min.js'));
check('the scan leaves alone the files the agent kit installs and keeps this repository\'s own files beside them',
	['.kit/design-guides/app-interface.md', '.kit/lib/kit.py', '.claude/skills/copy-guard/copy-guard.md',
		'.claude/rules/kit-agreement.md', '.claude/hooks/guard-edit.sh', '.claude/agents/kit-critic.md', 'bin/check']
		.every(isKitInstalled)
	&& !['.kit/findings.jsonl', '.kit/kit.toml', '.claude/agents/implementer.md', '.claude/settings.json',
		'bin/check.stack.sh', 'AGENTS.md', 'CLAUDE.md', 'extension/CLAUDE.md', 'docs/.kit/notes.md', 'tools/.claude/hooks/x.sh']
		.some(isKitInstalled));

// Every other licence the repository ships or records in
// docs/DEPENDENCIES.md keeps its official name too. Each pattern matches any
// spelling or case of a name, the name without its owner's prefix ("Open
// Font License" for the SIL Open Font License) and the "-licensed" form; the
// official name passes, and so does the same name in capitals, the form an
// upstream licence uses for its own heading.
const OTHER_NAMES = [
	{ official: ['SIL Open Font License'], re: /(?:\bSIL[ -])?\bOpen[ -]Font[ -]Licen[cs]e[sd]?\b/gi },
	{ official: ['Mozilla Public License'], re: /\bMozilla[ -]Public[ -]Licen[cs]e[sd]?\b/gi },
	{ official: ['W3C Document License', 'W3C Software and Document License'], re: /\bW3C[ -](?:Software[ -]and[ -])?Document[ -]Licen[cs]e[sd]?\b/gi },
	{ official: ['zlib License'], re: /\bzlib[ -]Licen[cs]e[sd]?\b/gi },
	{ official: ['Apache License'], re: /\bApache[ -]Licen[cs]e[sd]?\b/gi },
	{
		official: ['General', 'Lesser General', 'Affero General', 'Library General'].map(kind => `GNU ${kind} Public License`),
		re: /\bGNU[ -](?:Lesser[ -]|Affero[ -]|Library[ -])?General[ -]Public[ -]Licen[cs]e[sd]?\b/gi,
	},
];
const OFFICIAL_NAMES = [OFFICIAL_NAME, ...OTHER_NAMES.flatMap(entry => entry.official)];
// A licence named by its short form, as a noun after "the" or as a
// "-licensed" adjective, instead of by its official name. SPDX identifiers
// ("OFL-1.1") and file names ("OFL-dmsans.txt") pass.
const SHORT_FORM_NAME = /\b[Tt]he\s+(?:OFL|MPL|GPL|LGPL|AGPL)\b(?![-.]\w)/g;
const SHORT_FORM_ADJECTIVE = /\b(?:OFL|MPL|GPL|LGPL|AGPL|Apache|zlib|W3C|BSD)[ -]licen[cs]ed\b/gi;
// An official name used as an adjective in front of a noun ("the MIT License
// text"), with or without its version; write "the licence text, under the
// MIT License" instead.
const ADJECTIVE_NOUNS = 'texts?|terms|fonts?|code|files?|notices?|headers?|software|librar(?:y|ies)|dependenc(?:y|ies)|components?';
const NAME_AS_ADJECTIVE = new RegExp(
	`\\b(?:${OFFICIAL_NAMES.join('|')})(?:,? (?:v(?:ersion)?\\.? ?)?\\d+(?:\\.\\d+)*)? (?:${ADJECTIVE_NOUNS})\\b`, 'g');

// The fonts' licence texts sit beside the fonts rather than under vendor/,
// and a minified vendored build carries its upstream licence header verbatim.
function isVendoredUpstreamText(relative) {
	if (isUpstreamLicenceText(relative)) return true;
	if (/^(?:extension\/)?fonts\/OFL-[^/]+\.txt$/.test(relative)) return true;
	const parts = relative.split('/');
	const inVendor = parts[0] === 'vendor' || (parts[0] === 'extension' && parts[1] === 'vendor');
	return inVendor && /\.min\.js$/.test(parts[parts.length - 1]);
}

function otherNameOffences(line) {
	const found = [];
	OTHER_NAMES.forEach(entry => {
		for (const match of line.matchAll(entry.re)) {
			const accepted = entry.official.some(name => match[0] === name || match[0] === name.toUpperCase());
			if (!accepted) found.push(`"${match[0]}" – write "${entry.official.join('" or "')}"`);
		}
	});
	for (const match of line.matchAll(SHORT_FORM_NAME)) found.push(`"${match[0]}" – write the licence's official name`);
	for (const match of line.matchAll(SHORT_FORM_ADJECTIVE)) found.push(`"${match[0]}" – write "under the" and the licence's official name`);
	for (const match of line.matchAll(NAME_AS_ADJECTIVE)) found.push(`"${match[0]}" – the name is not an adjective: write "under the" and the name`);
	return found;
}

const otherHits = [];
for (const relative of gitListing.split('\0').filter(Boolean)) {
	if (relative.split('/').includes('node_modules') || isVendoredUpstreamText(relative) || isKitInstalled(relative)) continue;
	let buffer;
	try { buffer = fs.readFileSync(path.join(ROOT, relative)); } catch (e) { continue; }
	if (buffer.includes(0)) continue;
	buffer.toString('utf8').split('\n').forEach((line, index) => {
		for (const offence of otherNameOffences(line)) otherHits.push(`${relative}:${index + 1}: ${offence}`);
	});
}
check('every tracked text file writes every shipped licence by its official name, never as an adjective',
	otherHits.length === 0, otherHits.join('\n  '));

// Guard the wider scan the same way. The probes are assembled from fragments
// so this file does not match its own rules.
const licenceWords = ['licence', 'license', 'Licence', 'LICENCE', 'licensed', 'Licensed'];
const otherVariants = [
	...['Open Font', 'SIL Open Font', 'SIL open font', 'Mozilla Public', 'mozilla public', 'W3C Document',
		'W3C Software and Document', 'zlib', 'Zlib', 'Apache', 'GNU General Public', 'GNU Lesser General Public']
		.flatMap(stem => licenceWords.map(word => `${stem} ${word}`)),
	['Open Font', 'License'].join(' '),
	['The', 'OFL'].join(' '), ['the', 'MPL'].join(' '), ['the', 'GPL'].join(' '),
	['OFL', 'licensed'].join('-'), ['MPL', 'licensed'].join('-'), ['Apache', 'licensed'].join(' '),
	`${OFFICIAL_NAME} text`, `${OTHER_NAMES[0].official[0]} fonts`, `${OTHER_NAMES[1].official[0]} 2.0 code`,
	`${OTHER_NAMES[2].official[0]} terms`,
];
const missedVariants = otherVariants.filter(variant => otherNameOffences(`Released as ${variant} here.`).length === 0);
check('the wider scan recognises every non-official spelling, short form and adjective form',
	missedVariants.length === 0, missedVariants.join(', '));
const otherProbes = [
	...OFFICIAL_NAMES.map(name => `released under the ${name}.`),
	`under the ${OTHER_NAMES[1].official[0]} 2.0 in its own file`,
	`the ${OTHER_NAMES[0].official[0].toUpperCase()} Version 1.1`,
	'OFL-1.1 and MPL-2.0', 'fonts/OFL-dmsans.txt', 'with their licence text, under the',
];
check('the wider scan accepts the official names, the upstream capitals, SPDX identifiers and file names',
	otherProbes.every(probe => otherNameOffences(probe).length === 0),
	otherProbes.filter(probe => otherNameOffences(probe).length !== 0).join(', '));
check('the wider scan leaves alone vendored upstream texts and no other vendored file',
	isVendoredUpstreamText('fonts/OFL-dmsans.txt') && isVendoredUpstreamText('extension/fonts/OFL-jetbrainsmono.txt')
	&& isVendoredUpstreamText('extension/vendor/axe.min.js') && !isVendoredUpstreamText('fonts/README.md')
	&& !isVendoredUpstreamText('extension/sidepanel/sidepanel.css') && !isVendoredUpstreamText('vendor/docx-libraries.txt')
	&& !isVendoredUpstreamText('vendor/wcag-sources.js'));

console.log(failures ? `\nFAILED (${failures})` : '\nLicence-name checks passed');
process.exit(failures ? 1 : 0);
