// Reading product source as text, without the two mistakes that make a
// source-text assertion lie.
//
// Comments: a plain `/* ... */` sweep deletes everything between a "/*" that
// happens to sit inside a string literal and the next "*/", which in this
// repository is over a hundred thousand characters of live code. The stripper
// here walks the source, so a comment marker inside a string stays a string.
//
// Whitespace: source-text assertions that spell their own indentation break on
// a reformat that changes nothing the user sees. `collapseWhitespace` and
// `sourceHas` compare the text, not the layout.
'use strict';

// The source with its comments removed and everything else, including string
// and template content, left in place.
function stripJsComments(source) {
	let out = '';
	let i = 0;
	const templateStack = [];
	let braceDepth = 0;
	const regexAllowedAfter = /[([{,;:=!&|?+\-*%~^<>]$/;
	// Inside a template literal: copy to its end, or to the next `${` hole,
	// where ordinary code resumes.
	function copyTemplate() {
		while (i < source.length) {
			if (source[i] === '\\') { out += source[i] + (source[i + 1] || ''); i += 2; continue; }
			if (source[i] === '$' && source[i + 1] === '{') {
				out += '${'; i += 2;
				templateStack.push(braceDepth);
				braceDepth += 1;
				return;
			}
			out += source[i];
			if (source[i] === '`') { i += 1; return; }
			i += 1;
		}
	}
	while (i < source.length) {
		const char = source[i];
		const next = source[i + 1];
		if (char === '/' && next === '/') {
			while (i < source.length && source[i] !== '\n') i += 1;
			continue;
		}
		if (char === '/' && next === '*') {
			i += 2;
			while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
			i += 2;
			continue;
		}
		if (char === '"' || char === "'") {
			const quote = char;
			out += char; i += 1;
			while (i < source.length) {
				if (source[i] === '\\') { out += source[i] + (source[i + 1] || ''); i += 2; continue; }
				out += source[i];
				const done = source[i] === quote || source[i] === '\n';
				i += 1;
				if (done) break;
			}
			continue;
		}
		if (char === '`') { out += char; i += 1; copyTemplate(); continue; }
		if (char === '{') { braceDepth += 1; out += char; i += 1; continue; }
		if (char === '}') {
			braceDepth -= 1;
			out += char; i += 1;
			if (templateStack.length && templateStack[templateStack.length - 1] === braceDepth) {
				templateStack.pop();
				copyTemplate();
			}
			continue;
		}
		if (char === '/') {
			const before = out.replace(/\s+$/, '');
			if (!before || regexAllowedAfter.test(before) || /\breturn$/.test(before)) {
				out += char; i += 1;
				while (i < source.length) {
					if (source[i] === '\\') { out += source[i] + (source[i + 1] || ''); i += 2; continue; }
					if (source[i] === '[') { while (i < source.length && source[i] !== ']') { out += source[i]; i += 1; } }
					out += source[i];
					const done = source[i] === '/' || source[i] === '\n';
					i += 1;
					if (done) break;
				}
				continue;
			}
		}
		out += char; i += 1;
	}
	return out;
}

// A stylesheet with its comments removed, each one replaced by a space as the
// CSS tokeniser reads it. Quoted strings are walked, so a comment marker
// inside a `content` value or a font name stays where it is.
function stripCssComments(css) {
	let out = '';
	let i = 0;
	while (i < css.length) {
		const char = css[i];
		if (char === '/' && css[i + 1] === '*') {
			const end = css.indexOf('*/', i + 2);
			i = end === -1 ? css.length : end + 2;
			out += ' ';
			continue;
		}
		if (char === '"' || char === "'") {
			out += char; i += 1;
			while (i < css.length) {
				if (css[i] === '\\') { out += css[i] + (css[i + 1] || ''); i += 2; continue; }
				out += css[i];
				const done = css[i] === char || css[i] === '\n';
				i += 1;
				if (done) break;
			}
			continue;
		}
		out += char; i += 1;
	}
	return out;
}

// HTML comments removed. Inline scripts keep their own comment forms, so they
// go through the JavaScript stripper.
function stripHtmlComments(source) {
	return source.replace(/<!--[\s\S]*?-->/g, '');
}

// Every run of whitespace becomes one space, so an assertion cannot fail over
// a reindent.
function collapseWhitespace(text) {
	return text.replace(/\s+/g, ' ').trim();
}

// True when the source contains the wanted text, comparing words rather than
// layout. Both sides are collapsed, so neither a reindent nor a line rewrap
// changes the answer.
function sourceHas(source, wanted) {
	return collapseWhitespace(source).includes(collapseWhitespace(wanted));
}

// A pattern applied to the collapsed source, for the assertions that need one.
function sourceMatches(source, pattern) {
	return pattern.test(collapseWhitespace(source));
}


// Every style rule in a stylesheet, as a selector and its declarations with
// whitespace collapsed, together with the at-rule preludes it sits inside.
// A rule read this way survives reindentation, a line rewrap and the
// reordering of neighbouring rules, so an assertion about one rule fails only
// when that rule changes.
function cssRules(css) {
	const text = stripCssComments(css);
	const rules = [];
	const stack = [];
	let buffer = '';
	for (const char of text) {
		if (char === '{') { stack.push(buffer.trim()); buffer = ''; continue; }
		if (char === '}') {
			const selector = stack.pop() || '';
			if (selector && !selector.startsWith('@')) {
				rules.push({
					selector: collapseWhitespace(selector),
					declarations: collapseWhitespace(buffer),
					at: stack.map(collapseWhitespace).filter(Boolean),
				});
			}
			buffer = '';
			continue;
		}
		buffer += char;
	}
	return rules;
}

// The rules whose selector names the wanted one, optionally only those inside
// an at-rule whose prelude contains `at`. A selector group counts: naming
// `.empty-note` finds the rule that styles it beside its neighbours.
function cssRulesFor(css, selector, at) {
	const wanted = collapseWhitespace(selector);
	return cssRules(css).filter(rule => {
		const named = rule.selector === wanted
			|| rule.selector.split(',').map(part => part.trim()).includes(wanted);
		if (!named) return false;
		return at ? rule.at.some(prelude => prelude.includes(at)) : true;
	});
}

// The declared value of one property on the first matching rule, or ''.
function cssDeclaration(css, selector, property, at) {
	const rule = cssRulesFor(css, selector, at)[0];
	if (!rule) return '';
	const match = rule.declarations.match(new RegExp(`(?:^|;\\s*)${property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*([^;]+)`));
	return match ? match[1].trim() : '';
}

// The body of a named function, found by matching its braces instead of
// pinning the indentation of its closing line. Comments are removed first and
// string contents are skipped, so a reindent, a rewrap or a move to another
// nesting depth leaves the extracted text the same.
function functionBody(source, name) {
	const clean = stripJsComments(source);
	const declaration = new RegExp(`(?:async\\s+)?function\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
	const found = clean.match(declaration);
	if (!found) return '';
	return braced(clean, found.index + found[0].length);
}

// The braced block that opens after `marker`, for the callbacks and blocks
// that carry no name of their own. The marker is matched on the collapsed
// source only as a locator; the block itself is matched by its braces.
function bracedBlockAfter(source, marker) {
	const clean = stripJsComments(source);
	const at = clean.indexOf(marker);
	return at === -1 ? '' : braced(clean, at + marker.length);
}

// From the first `{` at or after `from`, the text through its matching `}`.
// String contents are skipped so a brace inside a literal cannot unbalance it.
function braced(clean, from) {
	let i = clean.indexOf('{', from);
	if (i === -1) return '';
	const start = i;
	let depth = 0;
	let quote = '';
	for (; i < clean.length; i += 1) {
		const char = clean[i];
		if (quote) {
			if (char === '\\') { i += 1; continue; }
			if (char === quote) quote = '';
			continue;
		}
		if (char === '\'' || char === '"' || char === '`') { quote = char; continue; }
		if (char === '{') depth += 1;
		else if (char === '}') {
			depth -= 1;
			if (depth === 0) return clean.slice(start, i + 1);
		}
	}
	return '';
}

// The value of every `const` whose name matches `namePattern`, as source text
// with comments removed. A value is found by its brackets – from the first
// `[`, `{` or `(` after the `=` through its match, with string contents
// skipped – so a constant is recognised by its name and its shape, wherever
// it sits and however it is wrapped.
function constantValues(source, namePattern) {
	const clean = stripJsComments(source);
	const declaration = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*/g;
	const closers = { '[': ']', '{': '}', '(': ')' };
	const values = [];
	let found;
	while ((found = declaration.exec(clean))) {
		if (!namePattern.test(found[1])) continue;
		let i = found.index + found[0].length;
		while (i < clean.length && !closers[clean[i]] && clean[i] !== ';' && clean[i] !== '\n') i += 1;
		if (!closers[clean[i]]) continue;
		const start = i;
		const stack = [];
		let quote = '';
		let end = -1;
		for (; i < clean.length; i += 1) {
			const char = clean[i];
			if (quote) {
				if (char === '\\') { i += 1; continue; }
				if (char === quote) quote = '';
				continue;
			}
			if (char === '\'' || char === '"' || char === '`') { quote = char; continue; }
			if (closers[char]) stack.push(closers[char]);
			else if (stack.length && char === stack[stack.length - 1]) {
				stack.pop();
				if (!stack.length) { end = i + 1; break; }
			}
		}
		if (end === -1) continue;
		values.push({ name: found[1], value: clean.slice(start, end) });
		declaration.lastIndex = end;
	}
	return values;
}

// ---- Functions found wherever they live ----
//
// A source-text assertion about one function should hold while that
// function moves between files, so it names the function and the product
// realm that loads it rather than the file. A realm is read from the files
// that load it, in their own order, so a module added to a realm is
// searched without an edit here:
//
//   workbench        the scripts index.html loads
//   scanner-panel    the scripts the Scanner side panel page loads
//   scanner-worker   the service worker and the scripts it imports
//   scanner-content  the files the worker injects into the page under test
//
// Vendored files are never searched.

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '..', '..', '..');

function readRepoFile(root, relative) {
	return fs.readFileSync(path.join(root, relative), 'utf8');
}

function scriptSources(html) {
	const sources = [];
	const pattern = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
	const markup = stripHtmlComments(html);
	let match;
	while ((match = pattern.exec(markup))) sources.push(match[1]);
	return sources;
}

function quotedPaths(text) {
	return [...text.matchAll(/'([^'\n]+\.js)'/g)].map(match => match[1]);
}

const REALMS = {
	workbench: root => scriptSources(readRepoFile(root, 'index.html')),
	'scanner-panel': root => scriptSources(readRepoFile(root, path.join('extension', 'sidepanel', 'sidepanel.html')))
		.map(src => path.posix.join('extension/sidepanel', src)),
	'scanner-worker': root => {
		const worker = stripJsComments(readRepoFile(root, path.join('extension', 'background', 'service-worker.js')));
		const imports = bracedCall(worker, 'importScripts(');
		return [...quotedPaths(imports).map(src => path.posix.join('extension', src)), 'extension/background/service-worker.js'];
	},
	'scanner-content': root => {
		const worker = stripJsComments(readRepoFile(root, path.join('extension', 'background', 'service-worker.js')));
		const at = worker.search(/\bconst\s+CONTENT_FILES\s*=\s*\[/);
		if (at === -1) return [];
		const list = worker.slice(at, worker.indexOf(']', at));
		return quotedPaths(list).map(src => path.posix.join('extension', src));
	},
};

// The text of a call's argument list, from its opening parenthesis to the
// matching close, strings skipped.
function bracedCall(clean, marker) {
	const at = clean.indexOf(marker);
	if (at === -1) return '';
	let depth = 0;
	let quote = '';
	for (let i = at + marker.length - 1; i < clean.length; i += 1) {
		const char = clean[i];
		if (quote) {
			if (char === '\\') { i += 1; continue; }
			if (char === quote) quote = '';
			continue;
		}
		if (char === '\'' || char === '"' || char === '`') { quote = char; continue; }
		if (char === '(') depth += 1;
		else if (char === ')') {
			depth -= 1;
			if (depth === 0) return clean.slice(at, i + 1);
		}
	}
	return '';
}

// The product files a realm loads, as repository-relative paths with
// forward slashes, in load order. `root` defaults to this checkout.
function realmFiles(realm, root = REPO_ROOT) {
	const list = REALMS[realm];
	if (!list) throw new Error(`Unknown source realm "${realm}". Choose one of: ${Object.keys(REALMS).join(', ')}.`);
	return [...new Set(list(root).map(file => path.posix.normalize(file.replace(/\\/g, '/'))))]
		.filter(file => !/(^|\/)vendor\//.test(file) && !/^local\//.test(file))
		.filter(file => fs.existsSync(path.join(root, file)));
}

const cleanSources = new Map();
function cleanSource(root, file) {
	const key = path.join(root, file);
	const raw = readRepoFile(root, file);
	const cached = cleanSources.get(key);
	if (cached && cached.raw === raw) return cached.clean;
	const clean = stripJsComments(raw);
	cleanSources.set(key, { raw, clean });
	return clean;
}

// One function declaration in one source, from `function` (or `async
// function`) through its closing brace, comments removed; '' when the
// source declares no such function. The parameter list is matched by its
// parentheses, so a destructured or defaulted parameter cannot be taken for
// the body. The first declaration wins, as a text search would find it.
function functionSourceIn(source, name, alreadyClean = false) {
	const clean = alreadyClean ? source : stripJsComments(source);
	const declaration = new RegExp(`(?:\\basync\\s+)?\\bfunction\\b\\s*\\*?\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
	const found = clean.match(declaration);
	if (!found) return '';
	const paramsStart = found.index + found[0].length - 1;
	const params = bracedCall(clean.slice(paramsStart), '(');
	if (!params) return '';
	const bodyStart = clean.indexOf('{', paramsStart + params.length);
	const body = bodyStart === -1 ? '' : braced(clean, bodyStart);
	return body ? clean.slice(found.index, bodyStart + body.length) : '';
}

// Where a function lives in a realm, and its source: { file, source }, or
// null when no file in the realm declares it. A name declared in two files
// of one realm is an error, because the assertion could then pass on a
// copy the product does not call.
function locateFunction(name, realm = 'workbench', root = REPO_ROOT) {
	const hits = realmFiles(realm, root)
		.map(file => ({ file, source: functionSourceIn(cleanSource(root, file), name, true) }))
		.filter(hit => hit.source);
	if (hits.length > 1) {
		throw new Error(`function ${name} is declared in more than one ${realm} file (${hits.map(hit => hit.file).join(', ')}); give one of them another name, or read the intended file with functionSourceIn.`);
	}
	return hits[0] || null;
}

// The source of a named function, found in whichever file of the realm
// declares it; '' when none does.
function functionSource(name, realm = 'workbench', root = REPO_ROOT) {
	const hit = locateFunction(name, realm, root);
	return hit ? hit.source : '';
}

// The braced body of a named function, found the same way; '' when no file
// in the realm declares it.
function functionBlock(name, realm = 'workbench', root = REPO_ROOT) {
	const declared = functionSource(name, realm, root);
	if (!declared) return '';
	const paramsStart = declared.search(/\(/);
	const params = bracedCall(declared.slice(paramsStart), '(');
	return braced(declared, paramsStart + params.length);
}

module.exports = { stripJsComments, stripCssComments, stripHtmlComments, collapseWhitespace, sourceHas, sourceMatches, cssRules, cssRulesFor, cssDeclaration, functionBody, bracedBlockAfter, constantValues, realmFiles, functionSourceIn, functionSource, functionBlock, locateFunction };
