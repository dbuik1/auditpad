#!/usr/bin/env node
/* Auditpad — reading text size layout rules.

   A media query measures rem at the browser's own text size, so when the
   reading settings enlarge the root font every rem breakpoint in style.css
   stays where it was, and at 200% text a 1024 px window still gets the
   wide layout with half the room. Size container queries resolve rem
   against the root element, so a copy of each width media block, re-asked
   of the body as a container named "reading", moves its breakpoint with
   the text.

   Each copy sits between a pair of markers directly after the block it is
   written from, so a rule authored later in the file still overrides the
   copy exactly as it overrides the original. The copies apply only while
   html carries data-reading-size.

   A max-width original keeps applying underneath its copy, since its range
   lies inside the copy's. A min-width original would apply too early, so
   every selector in a min-width block starts with
   :where(html:not([data-reading-size])), which adds no specificity and
   leaves the default rendering as it was; a selector without it stops the
   run. A min-width copy asks "width > N" of the value one sixteenth of a
   rem lower, so it stays the exact complement of the max-width copy at
   every text size.

   A rule whose subject is html, body or :root cannot be asked of the
   body's container. Its copy is keyed on a token in html's
   data-reading-max attribute instead, which script.js keeps in step with
   the body's width for each breakpoint named in --reading-root-breakpoints,
   the custom property written after the last rule in the file.

   Run: node tools/make_reading_layout.js
        node tools/make_reading_layout.js --check   (writes nothing; exits 1
        when the copies in style.css differ from what it generates)
*/
'use strict';

const fs = require('fs');
const path = require('path');

const STYLE = path.join(__dirname, '..', 'app', 'style.css');
const BEGIN = '/* BEGIN GENERATED READING COPY: node tools/make_reading_layout.js writes this from the width queries above it; edit those. */';
const END = '/* END GENERATED READING COPY */';
const GENERATED = /\n[ \t]*\/\* BEGIN GENERATED READING COPY[\s\S]*?\/\* END GENERATED READING COPY \*\//g;
const GATE = ':where(html:not([data-reading-size])) ';
const SCOPE = ':where(html[data-reading-size]) ';
const WIDTH_FEATURE = /^\((min|max)-width:\s*([\d.]+)rem\)$/;
const ROOT_SUBJECT = /^(html|body|:root)(?![\w-])/;
// One CSS pixel at the browser's standard text size.
const STEP = 0.0625;

// Returns the index just past the string that opens at text[start].
function stringEnd(text, start) {
	const quote = text[start];
	let i = start + 1;
	while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1;
	return i + 1;
}

// Returns the index just past the comment that opens at text[start].
function commentEnd(text, start) {
	const end = text.indexOf('*/', start + 2);
	return end < 0 ? text.length : end + 2;
}

// Returns the index just past the block that opens at text[open] === '{'.
function blockEnd(text, open) {
	let depth = 0;
	let i = open;
	while (i < text.length) {
		const c = text[i];
		if (c === '/' && text[i + 1] === '*') {
			i = commentEnd(text, i);
			continue;
		}
		if (c === '"' || c === "'") {
			i = stringEnd(text, i);
			continue;
		}
		if (c === '{') depth++;
		else if (c === '}' && --depth === 0) return i + 1;
		i++;
	}
	throw new Error('Unbalanced braces in style.css');
}

// Drops comments. With keepWaivers, a design-check waiver comment
// (impeccable-disable-line) stays, so the copied declaration keeps its waiver.
function stripComments(text, keepWaivers = false) {
	let out = '';
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		if (c === '/' && text[i + 1] === '*') {
			const end = commentEnd(text, i);
			if (keepWaivers && /^\/\*\s*impeccable-disable-line\b/.test(text.slice(i, end))) out += text.slice(i, end);
			i = end;
		} else if (c === '"' || c === "'") {
			const end = stringEnd(text, i);
			out += text.slice(i, end);
			i = end;
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

// Calls visit(character, index) for each character outside strings, brackets
// and parentheses.
function eachTopLevel(text, visit) {
	let depth = 0;
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		if (c === '"' || c === "'") {
			i = stringEnd(text, i);
			continue;
		}
		if (c === '(' || c === '[') depth++;
		else if (c === ')' || c === ']') depth--;
		else if (depth === 0) visit(c, i);
		i++;
	}
}

function splitTopLevel(text) {
	const parts = [];
	let start = 0;
	eachTopLevel(text, (c, i) => {
		if (c !== ',') return;
		parts.push(text.slice(start, i));
		start = i + 1;
	});
	parts.push(text.slice(start));
	return parts.map((part) => part.trim()).filter(Boolean);
}

// The last compound of a selector: the element its rule styles.
function subjectOf(selector) {
	let start = 0;
	eachTopLevel(selector, (c, i) => {
		if (/[\s>+~]/.test(c)) start = i + 1;
	});
	return selector.slice(start);
}

function remText(value) {
	return `${Number(value.toFixed(4))}rem`;
}

// One query of a media list, read as its width features and the rest.
function readQuery(query) {
	const features = query.split(/\s+and\s+/).map((feature) => feature.trim());
	const widths = features.map((feature) => feature.match(WIDTH_FEATURE)).filter(Boolean);
	return {
		widths,
		rest: features.filter((feature) => !WIDTH_FEATURE.test(feature)),
		hasMin: widths.some((width) => width[1] === 'min'),
		condition: widths
			.map((width) => (width[1] === 'max' ? `(max-width: ${width[2]}rem)` : `(width > ${remText(Number(width[2]) - STEP)})`))
			.join(' and '),
	};
}

// Re-emits the rules of a width block's body. Rules the body's container can
// answer go to out.container; rules on the root go to out.root, keyed on the
// width token.
function scopeRules(body, indent, query, out) {
	let i = 0;
	while (i < body.length) {
		const open = body.indexOf('{', i);
		if (open < 0) break;
		const close = blockEnd(body, open);
		const prelude = stripComments(body.slice(i, open)).trim();
		const inner = body.slice(open + 1, close - 1);
		i = close;
		if (/^@(?:-[a-z]+-)?keyframes\b|^@font-face\b/.test(prelude)) {
			// Its inner blocks are not style rules, so it is copied as written.
			out.container.push(...`${prelude} {${inner}}`.split('\n').map((line) => indent + line.trim()));
			continue;
		}
		if (prelude.startsWith('@')) {
			if (/^@media\b/.test(prelude) && splitTopLevel(prelude.slice(6)).some((part) => readQuery(part).widths.length)) {
				throw new Error(`style.css: a rem width query sits inside another (${prelude}); write the two as one query`);
			}
			const nested = { container: [], root: [] };
			scopeRules(inner, indent + '\t', query, nested);
			for (const kind of ['container', 'root']) {
				if (nested[kind].length) out[kind].push(`${indent}${prelude} {`, ...nested[kind], `${indent}}`);
			}
			continue;
		}
		const container = [];
		const root = [];
		for (const selector of splitTopLevel(prelude)) {
			if (query.hasMin && !selector.startsWith(GATE)) {
				throw new Error(`style.css: "${selector}" sits in a min-width block without the reading gate; start it with ${GATE.trim()}`);
			}
			const own = selector.startsWith(GATE) ? selector.slice(GATE.length) : selector;
			if (!ROOT_SUBJECT.test(subjectOf(own))) {
				container.push(own.startsWith('html') && ROOT_SUBJECT.test(own) ? `html:where([data-reading-size])${own.slice(4)}` : SCOPE + own);
				continue;
			}
			if (query.widths.length !== 1 || query.hasMin) {
				throw new Error(`style.css: "${selector}" styles the root inside ${query.condition}; only a single max-width query can carry a root rule`);
			}
			const token = `[data-reading-size][data-reading-max~="${query.widths[0][2]}"]`;
			const lead = own.match(/^(html|:root)(?![\w-])/);
			root.push(lead ? `${lead[1]}:where(${token})${own.slice(lead[1].length)}` : `:where(html${token}) ${own}`);
		}
		const declarations = inner.split('\n').map((line) => line.trim()).filter(Boolean);
		for (const [selectors, lines] of [[container, out.container], [root, out.root]]) {
			if (!selectors.length) continue;
			lines.push(`${indent}${selectors.join(`,\n${indent}`)} {`);
			for (const line of declarations) lines.push(`${indent}\t${line}`);
			lines.push(`${indent}}`);
		}
	}
}

// The copy of one width media block, as lines at the block's own indent.
function copyOf(prelude, body, indent, rootWidths) {
	const queries = splitTopLevel(prelude).map(readQuery);
	const lines = [];
	for (const query of queries) {
		if (!query.widths.length) continue;
		if (query.hasMin && queries.length > 1) {
			throw new Error(`style.css: @media ${prelude.trim()} lists a min-width query beside another; the reading gate would switch off both`);
		}
		const inner = query.rest.length ? `${indent}\t` : indent;
		const out = { container: [], root: [] };
		scopeRules(body, `${inner}\t`, query, out);
		const copy = [];
		if (out.container.length) copy.push(`${inner}@container reading ${query.condition} {`, ...out.container, `${inner}}`);
		if (out.root.length) {
			rootWidths.add(query.widths[0][2]);
			copy.push(...out.root.map((line) => line.slice(1)));
		}
		if (!copy.length) continue;
		lines.push(...(query.rest.length ? [`${indent}@media ${query.rest.join(' and ')} {`, ...copy, `${indent}}`] : copy));
	}
	return lines;
}

function generate(source) {
	const authored = source.replace(GENERATED, '');
	const rootWidths = new Set();
	let out = '';
	let done = 0;
	let i = 0;
	while (i < authored.length) {
		const c = authored[i];
		if (c === '/' && authored[i + 1] === '*') {
			i = commentEnd(authored, i);
		} else if (c === '"' || c === "'") {
			i = stringEnd(authored, i);
		} else if (authored.startsWith('@media', i) && !/[\w-]/.test(authored[i + 6] || '')) {
			const open = authored.indexOf('{', i);
			const prelude = stripComments(authored.slice(i + 6, open));
			if (!splitTopLevel(prelude).some((query) => readQuery(query).widths.length)) {
				i = open + 1;
				continue;
			}
			const close = blockEnd(authored, open);
			const lineStart = authored.lastIndexOf('\n', i) + 1;
			const indent = /^[ \t]*$/.test(authored.slice(lineStart, i)) ? authored.slice(lineStart, i) : '';
			const lines = copyOf(prelude, stripComments(authored.slice(open + 1, close - 1), true), indent, rootWidths);
			out += authored.slice(done, close);
			if (lines.length) out += `\n${indent}${BEGIN}\n${lines.join('\n')}\n${indent}${END}`;
			done = close;
			i = close;
		} else {
			i++;
		}
	}
	out += authored.slice(done).replace(/\n*$/, '\n');
	if (rootWidths.size) {
		const list = [...rootWidths].sort((a, b) => a - b).join(' ');
		out += `\n${BEGIN}\nhtml[data-reading-size] { --reading-root-breakpoints: "${list}"; }\n${END}\n`;
	}
	return out;
}

if (require.main === module) {
	const source = fs.readFileSync(STYLE, 'utf8');
	const next = generate(source);
	if (process.argv.includes('--check')) {
		if (next !== source) {
			console.error('style.css: the reading layout copies are out of date; run node tools/make_reading_layout.js');
			process.exit(1);
		}
		console.log('style.css: the reading layout copies are current');
	} else if (next !== source) {
		fs.writeFileSync(STYLE, next);
		console.log('style.css: reading layout copies written');
	} else {
		console.log('style.css: reading layout copies already current');
	}
}

module.exports = { generate };
