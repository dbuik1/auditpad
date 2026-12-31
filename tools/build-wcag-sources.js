#!/usr/bin/env node
/* Build or verify vendor/wcag-sources.js, the bundled WCAG 2.2 text the
   Testing coach quotes in its WCAG sources mode.

   The coach may quote the Recommendation and its Understanding documents
   only from text that travels with the Workbench: bundled text works
   offline, gives the same passages for the same check every time, and
   needs nothing from the W3C site while an audit is open. So the passages
   are committed, and this tool is how they are regenerated — the same
   discipline tools/build-franc.js applies to the language identifier.

   What this does, and nothing more:
     - without --refresh: checks the committed data file against the sha256
       in vendor/wcag-sources.txt and against the content hash the file
       records for itself, contacting nothing and writing nothing;
     - with --refresh: fetches the dated WCAG 2.2 Recommendation and the
       Understanding document of every Level A and AA criterion that
       wcag-exceptions.js classifies, takes the text out by section, and
       rewrites the data file and the manifest.

   The text is quoted evidence, so it is kept word for word. Only white
   space is normalised: runs collapse to one space inside a block, and one
   line break separates blocks. Page furniture — headings' permalinks, the
   note markers, figures — is left out; nothing is reworded or reordered.

   Run: node tools/build-wcag-sources.js                       verify
        node tools/build-wcag-sources.js --refresh             fetch and rewrite
        node tools/build-wcag-sources.js --refresh --cache DIR keep the fetched
                                                               pages in DIR and
                                                               reuse them
   Then: node tests/js/smoke_dependency_manifest.js */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'vendor', 'wcag-sources.js');
const MANIFEST = path.join(ROOT, 'vendor', 'wcag-sources.txt');

const FORMAT = 'fettle-wcag-sources';
const FORMAT_VERSION = 1;

/* The pin. The Recommendation is fetched at its dated address, so the
   normative text cannot move; the Understanding documents are published
   undated, so each one's own "Updated" date and the sha256 of the page as
   fetched are recorded instead. */
const RECOMMENDATION = Object.freeze({
	version: '2.2',
	status: 'W3C Recommendation',
	date: '2024-12-12',
	title: 'Web Content Accessibility Guidelines (WCAG) 2.2',
	url: 'https://www.w3.org/TR/2024/REC-WCAG22-20241212/',
});
const UNDERSTANDING_BASE = 'https://www.w3.org/WAI/WCAG22/Understanding/';
const LICENCE = Object.freeze({
	name: 'W3C Document License',
	url: 'https://www.w3.org/copyright/document-license-2023/',
});
// Each Understanding document names its own licence in its footer, and the
// address it links is recorded with the source. This is the name of the
// licence that address carries.
const SOFTWARE_LICENCE_NAME = 'W3C Software and Document License';

// One Understanding passage holds about this many characters, so a request
// can carry several sections rather than one long one. A block is never
// split, so a passage can run longer than this where one block does.
const CHUNK_CHARS = 1000;

const BLOCK_TAGS = new Set([
	'P', 'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'MAIN', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD',
	'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TABLE', 'THEAD', 'TBODY', 'TR',
	'DETAILS', 'SUMMARY', 'FIGCAPTION',
]);
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'SVG', 'IMG', 'FIGURE', 'NAV', 'BUTTON']);
// Page furniture: the marker that labels a note or an example, a heading's
// permalink, the links out to the other documents and the level line.
const FURNITURE = '.note-title, .example-title, .marker, .self-link, .doclinks, .conformance-level, .change, .header-wrapper';
// Notes and examples are informative wherever they sit, so they are taken
// out of the text around them and kept as passages of their own.
const INFORMATIVE_BLOCKS = '.note, .example';

function fail(message) {
	console.error(`build-wcag-sources: ${message}`);
	process.exit(1);
}

function sha256(value) {
	return crypto.createHash('sha256').update(value).digest('hex');
}

function normalise(text) {
	return String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
}

/* The text of one element as a list of blocks, in document order. A block
   element ends the line before it and after it; everything inline joins
   the line it sits in. `leaveOut` names descendants to pass over. */
function blocksOf(root, leaveOut = '') {
	const lines = [];
	let inline = '';
	const flush = () => {
		const text = normalise(inline);
		if (text) lines.push(text);
		inline = '';
	};
	const walk = node => {
		if (node.nodeType === 3) { inline += node.data; return; }
		if (node.nodeType !== 1) return;
		const tag = String(node.tagName).toUpperCase();
		if (SKIPPED_TAGS.has(tag) || node.matches(FURNITURE) || (leaveOut && node !== root && node.matches(leaveOut))) return;
		if (tag === 'BR') { inline += ' '; return; }
		const block = BLOCK_TAGS.has(tag);
		if (block) flush();
		node.childNodes.forEach(walk);
		if (block) flush();
		else if (tag === 'TD' || tag === 'TH') inline += ' ';
	};
	walk(root);
	flush();
	return lines;
}

// The informative blocks inside an element, outermost only: a note inside
// a note stays part of the note that holds it.
function informativeBlocksIn(root) {
	return Array.from(root.querySelectorAll(INFORMATIVE_BLOCKS))
		.filter(block => !block.parentElement.closest(INFORMATIVE_BLOCKS) || !root.contains(block.parentElement.closest(INFORMATIVE_BLOCKS)));
}

function chunked(lines, limit = CHUNK_CHARS) {
	const chunks = [];
	let current = [];
	let size = 0;
	lines.forEach(line => {
		if (current.length && size + line.length + 1 > limit) {
			chunks.push(current.join('\n'));
			current = [];
			size = 0;
		}
		current.push(line);
		size += line.length + 1;
	});
	if (current.length) chunks.push(current.join('\n'));
	return chunks;
}

function levelsWanted(criteria) {
	return Object.keys(criteria).filter(number => ['A', 'AA'].includes(criteria[number].level));
}

function dfnSlug(id) {
	return String(id || '').replace(/^dfn-/, '');
}

/* The Recommendation: each wanted criterion's own text, its notes, and the
   glossary definitions it links. `criteria` is the CRITERIA map of
   wcag-exceptions.js — number -> { level, slug } — and the slug is the
   criterion's fragment in the Recommendation. */
function extractRecommendation(document, criteria, url = RECOMMENDATION.url) {
	const passages = [];
	const titles = {};
	const usedBy = new Map();
	const missing = [];
	levelsWanted(criteria).forEach(number => {
		const slug = criteria[number].slug;
		const section = document.getElementById(slug);
		if (!section) { missing.push(number); return; }
		const heading = section.querySelector('h2, h3, h4, h5');
		const secno = heading ? heading.querySelector('.secno') : null;
		titles[number] = normalise(heading ? heading.textContent.replace(secno ? secno.textContent : '', '') : '');
		const text = blocksOf(section, INFORMATIVE_BLOCKS).join('\n');
		if (!text) { missing.push(number); return; }
		passages.push({ id: `wcag22/${number}/sc`, criterion: number, section: 'sc', kind: 'normative', text, url: `${url}#${slug}` });
		informativeBlocksIn(section).forEach((block, index) => {
			const noteText = blocksOf(block).join('\n');
			if (!noteText) return;
			passages.push({ id: `wcag22/${number}/note/${index + 1}`, criterion: number, section: 'note', kind: 'informative', text: noteText, url: `${url}#${slug}` });
		});
		section.querySelectorAll('a[href^="#dfn-"]').forEach(link => {
			const id = link.getAttribute('href').slice(1);
			if (!usedBy.has(id)) usedBy.set(id, new Set());
			usedBy.get(id).add(number);
		});
	});
	Array.from(usedBy.keys()).sort().forEach(id => {
		const dfn = document.getElementById(id);
		const term = dfn ? dfn.closest('dt') : null;
		if (!term) return;
		const bodies = [];
		for (let next = term.nextElementSibling; next && String(next.tagName).toUpperCase() === 'DD'; next = next.nextElementSibling) bodies.push(next);
		const lines = [normalise(term.textContent)];
		bodies.forEach(body => blocksOf(body, INFORMATIVE_BLOCKS).forEach(line => lines.push(line)));
		const criteriaUsing = Array.from(usedBy.get(id)).sort(compareCriteria);
		const base = `wcag22/dfn/${dfnSlug(id)}`;
		passages.push({ id: base, criterion: '', usedBy: criteriaUsing, section: 'definition', kind: 'normative', text: lines.filter(Boolean).join('\n'), url: `${url}#${id}` });
		let noteIndex = 0;
		bodies.forEach(body => informativeBlocksIn(body).forEach(block => {
			const noteText = blocksOf(block).join('\n');
			if (!noteText) return;
			noteIndex += 1;
			passages.push({ id: `${base}/note/${noteIndex}`, criterion: '', usedBy: criteriaUsing, section: 'definition-note', kind: 'informative', text: noteText, url: `${url}#${id}` });
		}));
	});
	return { passages, titles, missing };
}

function compareCriteria(a, b) {
	const left = String(a).split('.').map(Number);
	const right = String(b).split('.').map(Number);
	for (let i = 0; i < 3; i += 1) {
		if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0);
	}
	return 0;
}

// The sections of an Understanding document the coach may quote, by the
// fragment the document gives each one.
const UNDERSTANDING_SECTIONS = Object.freeze([
	{ fragment: 'brief', section: 'brief', whole: true },
	{ fragment: 'intent', section: 'intent' },
	{ fragment: 'benefits', section: 'benefits' },
	{ fragment: 'examples', section: 'examples' },
	{ fragment: 'sufficient', section: 'sufficient-techniques' },
	{ fragment: 'failure', section: 'failures' },
]);

/* One Understanding document: every section is informative. `known` is
   the list of criterion numbers the snapshot carries, so the criteria the
   document refers to can be recorded as related. */
function extractUnderstanding(document, number, url, known = []) {
	const passages = [];
	const mentioned = new Set();
	UNDERSTANDING_SECTIONS.forEach(entry => {
		const section = document.getElementById(entry.fragment);
		if (!section) return;
		const lines = blocksOf(section);
		// The section's own heading names the section and nothing else.
		const heading = section.querySelector(':scope > h2, :scope > h3');
		if (heading && lines.length && lines[0] === normalise(heading.textContent)) lines.shift();
		if (!lines.length) return;
		const chunks = entry.whole ? [lines.join('\n')] : chunked(lines);
		chunks.forEach((text, index) => {
			passages.push({
				id: entry.whole ? `understanding/${number}/${entry.section}` : `understanding/${number}/${entry.section}/${index + 1}`,
				criterion: number,
				section: entry.section,
				kind: 'informative',
				text,
				url: `${url}#${entry.fragment}`,
			});
			(text.match(/\b[1-4]\.\d{1,2}\.\d{1,2}\b/g) || []).forEach(found => {
				if (found !== number && known.includes(found)) mentioned.add(found);
			});
		});
	});
	const footer = Array.from(document.querySelectorAll('footer')).map(element => normalise(element.textContent)).join(' ');
	const updated = (/Date:\s*Updated\s+(\d{1,2}\s+[A-Za-z]+\s+\d{4})/.exec(footer) || [])[1] || '';
	const copyright = (/Copyright\s+©[^.]*\.[^.]*\./.exec(footer) || [''])[0];
	const licenceLink = Array.from(document.querySelectorAll('footer a')).find(link => /licen[sc]e/i.test(link.textContent));
	const heading = document.querySelector('main h1, h1');
	return {
		passages,
		related: Array.from(mentioned).sort(compareCriteria),
		title: normalise(heading ? heading.textContent : ''),
		updated,
		copyright: normalise(copyright),
		licenceUrl: licenceLink ? String(licenceLink.getAttribute('href') || '') : '',
	};
}

function recommendationNotice(document) {
	const line = document.querySelector('.copyright');
	return normalise(line ? line.textContent : '');
}

// What the content hash covers: the passages alone, in order, as the data
// file holds them.
function contentHash(passages) {
	return sha256(JSON.stringify(passages));
}

/* The whole snapshot from already-parsed documents. `understanding` maps a
   criterion number to { document, url, sha256 }. */
function buildSnapshot({ criteria, recommendation, understanding, retrieved }) {
	const wanted = levelsWanted(criteria).sort(compareCriteria);
	const fromRecommendation = extractRecommendation(recommendation.document, criteria, recommendation.url);
	const sources = [{
		id: 'wcag22',
		title: RECOMMENDATION.title,
		url: recommendation.url,
		status: `${RECOMMENDATION.status}, ${RECOMMENDATION.date}`,
		copyright: recommendationNotice(recommendation.document),
		licence: LICENCE.name,
		licenceUrl: LICENCE.url,
		notice: `Copyright © 2023 W3C®. This software or document includes material copied from or derived from ${RECOMMENDATION.title}, ${recommendation.url}`,
		sha256: recommendation.sha256,
	}];
	const passages = fromRecommendation.passages.slice();
	const criteriaOut = {};
	const missing = fromRecommendation.missing.slice();
	wanted.forEach(number => {
		const page = understanding[number];
		if (!page) { missing.push(`${number} (Understanding)`); return; }
		const extracted = extractUnderstanding(page.document, number, page.url, wanted);
		if (!extracted.passages.some(passage => passage.section === 'intent')) missing.push(`${number} (Understanding intent)`);
		extracted.passages.forEach(passage => passages.push(passage));
		criteriaOut[number] = {
			title: fromRecommendation.titles[number] || '',
			level: criteria[number].level,
			slug: criteria[number].slug,
			related: extracted.related,
		};
		sources.push({
			id: `understanding/${number}`,
			title: extracted.title,
			url: page.url,
			status: extracted.updated ? `Informative; updated ${extracted.updated}` : 'Informative',
			copyright: extracted.copyright,
			licence: /software-license/.test(extracted.licenceUrl) ? SOFTWARE_LICENCE_NAME : LICENCE.name,
			licenceUrl: extracted.licenceUrl || LICENCE.url,
			notice: `Copyright © 2023 W3C®. This software or document includes material copied from or derived from ${extracted.title}, ${page.url}`,
			sha256: page.sha256,
		});
	});
	return {
		missing,
		snapshot: {
			format: FORMAT,
			version: FORMAT_VERSION,
			wcag: { version: RECOMMENDATION.version, status: RECOMMENDATION.status, date: RECOMMENDATION.date, url: recommendation.url },
			retrieved,
			licence: {
				name: LICENCE.name,
				url: LICENCE.url,
				notice: 'Copyright © 2023 W3C®. This software or document includes material copied from or derived from the W3C documents listed in `sources`, each at the address given there.',
			},
			sources,
			criteria: criteriaOut,
			passages,
			contentSha256: contentHash(passages),
		},
	};
}

function dataFileText(snapshot) {
	const head = Object.assign({}, snapshot);
	delete head.passages;
	delete head.contentSha256;
	const headJson = JSON.stringify(head, null, '\t').replace(/\n/g, '\n\t');
	const passageLines = snapshot.passages.map(passage => `\t\t${JSON.stringify(passage)},`).join('\n');
	return `/* Auditpad — bundled WCAG 2.2 sources for the Testing coach.

   Text taken, word for word, from the ${RECOMMENDATION.title}
   ${RECOMMENDATION.status} of ${RECOMMENDATION.date} and from the W3C Understanding
   documents for its Level A and AA success criteria. Only white space is
   normalised. The Recommendation's success criteria and definitions are
   normative; its notes, and everything in the Understanding documents,
   are informative, and every passage says which it is.

   Copyright © 2023 W3C®. This software or document includes material
   copied from or derived from ${RECOMMENDATION.title},
   ${RECOMMENDATION.url}, and from the Understanding
   documents under ${UNDERSTANDING_BASE}.
   Each source's own address, status, copyright line and licence are in
   \`sources\` below. The Recommendation is used under the ${LICENCE.name},
   ${LICENCE.url}; each
   Understanding document under the licence its own page links.

   THIS FILE IS GENERATED. Do not edit it by hand — run
   \`node tools/build-wcag-sources.js --refresh\`, which fetches the
   sources and rewrites this file and vendor/wcag-sources.txt.

   Loaded on demand by workbench-wcag-retrieval.js, never at page load.
   Exposes \`WcagSources\`. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WcagSources = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const snapshot = ${headJson};
	snapshot.passages = [
${passageLines}
	];
	snapshot.contentSha256 = '${snapshot.contentSha256}';
	return snapshot;
}));
`;
}

function manifestText(snapshot, fileDigest) {
	return `# The bundled WCAG 2.2 sources for the Testing coach. Pinned to one build.
#
# vendor/wcag-sources.js holds text taken from the W3C documents named
# here. tools/build-wcag-sources.js checks the committed file against the
# digest below, and with --refresh fetches the sources again and rewrites
# both files. tests/js/smoke_dependency_manifest.js holds the file, this
# manifest and docs/DEPENDENCIES.md to each other.
#
# To move the pin: run \`node tools/build-wcag-sources.js --refresh\`, update
# the inventory row, raise the Testing coach's prompt version in
# fettle-ai.js, then run the smoke above.
wcag-version ${snapshot.wcag.version}
wcag-date    ${snapshot.wcag.date}
source       ${snapshot.wcag.url}
source       ${UNDERSTANDING_BASE}
licence      ${LICENCE.url}
retrieved    ${snapshot.retrieved}
passages     ${snapshot.passages.length}
content      sha256:${snapshot.contentSha256}
file         wcag-sources.js  sha256:${fileDigest}
`;
}

function readManifest() {
	const text = fs.readFileSync(MANIFEST, 'utf8');
	const value = name => (new RegExp(`^${name}\\s+(\\S+)`, 'm').exec(text) || [])[1] || '';
	return {
		file: ((/^file\s+wcag-sources\.js\s+sha256:([0-9a-f]{64})\s*$/m.exec(text)) || [])[1] || '',
		content: value('content').replace(/^sha256:/, ''),
		retrieved: value('retrieved'),
	};
}

function verify() {
	if (!fs.existsSync(OUT) || !fs.existsSync(MANIFEST)) fail('vendor/wcag-sources.js or its manifest is missing. Run with --refresh to build them.');
	const manifest = readManifest();
	const fileDigest = sha256(fs.readFileSync(OUT));
	const snapshot = require(OUT);
	const problems = [];
	if (fileDigest !== manifest.file) problems.push(`the committed file is sha256 ${fileDigest}, the manifest says ${manifest.file}`);
	if (contentHash(snapshot.passages) !== snapshot.contentSha256) problems.push('the passages do not match the content hash the file records');
	if (snapshot.contentSha256 !== manifest.content) problems.push('the content hash in the file is not the one in the manifest');
	if (problems.length) {
		problems.forEach(problem => console.error(`  ${problem}`));
		fail('the bundled sources differ from the pin; nothing was changed. Re-run with --refresh to rebuild them.');
	}
	console.log(`vendor/wcag-sources.js matches its pin: ${snapshot.passages.length} passages, retrieved ${snapshot.retrieved}.`);
}

async function fetchPage(url, cacheDir, name) {
	const cached = cacheDir ? path.join(cacheDir, name) : '';
	if (cached && fs.existsSync(cached)) return fs.readFileSync(cached);
	const response = await fetch(url, { redirect: 'follow' });
	if (!response.ok) fail(`${url} answered ${response.status}`);
	const body = Buffer.from(await response.arrayBuffer());
	if (cached) fs.writeFileSync(cached, body);
	// One request at a time, with a pause, so the build is a light visitor.
	await new Promise(resolve => setTimeout(resolve, 250));
	return body;
}

async function refresh(cacheDir) {
	const { JSDOM } = require('jsdom');
	const { CRITERIA } = require(path.join(ROOT, 'app', 'wcag-exceptions.js'));
	if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true });
	const parse = body => new JSDOM(body.toString('utf8')).window.document;
	const recommendationBody = await fetchPage(RECOMMENDATION.url, cacheDir, 'recommendation.html');
	const understanding = {};
	for (const number of levelsWanted(CRITERIA).sort(compareCriteria)) {
		const url = `${UNDERSTANDING_BASE}${CRITERIA[number].slug}.html`;
		const body = await fetchPage(url, cacheDir, `understanding-${CRITERIA[number].slug}.html`);
		understanding[number] = { document: parse(body), url, sha256: sha256(body) };
	}
	const { snapshot, missing } = buildSnapshot({
		criteria: CRITERIA,
		recommendation: { document: parse(recommendationBody), url: RECOMMENDATION.url, sha256: sha256(recommendationBody) },
		understanding,
		retrieved: new Date().toISOString().slice(0, 10),
	});
	if (missing.length) fail(`no text was found for: ${missing.join(', ')}. The sources may have changed shape; nothing was written.`);
	const text = dataFileText(snapshot);
	fs.writeFileSync(OUT, text, 'utf8');
	fs.writeFileSync(MANIFEST, manifestText(snapshot, sha256(Buffer.from(text, 'utf8'))), 'utf8');
	console.log(`build-wcag-sources: wrote ${path.relative(ROOT, OUT)} (${Buffer.byteLength(text, 'utf8')} bytes, ${snapshot.passages.length} passages)`);
}

async function main() {
	const args = process.argv.slice(2);
	const cacheAt = args.indexOf('--cache');
	const cacheDir = cacheAt === -1 ? '' : path.resolve(args[cacheAt + 1] || '');
	if (args.includes('--refresh')) await refresh(cacheDir);
	else verify();
	process.exit(0);
}

if (require.main === module) {
	main().catch(error => fail((error && error.stack) || String(error)));
}

module.exports = {
	FORMAT,
	RECOMMENDATION,
	UNDERSTANDING_BASE,
	LICENCE,
	CHUNK_CHARS,
	normalise,
	blocksOf,
	chunked,
	contentHash,
	extractRecommendation,
	extractUnderstanding,
	buildSnapshot,
	dataFileText,
	manifestText,
};
