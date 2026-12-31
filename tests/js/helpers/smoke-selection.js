/* Which smokes the runner starts: lanes and change-based selection.

   Lanes sort every smoke by what it costs to run, read from its source so a
   new smoke lands in the right lane without a hand-kept list:

     unit     JavaScript that never builds a DOM – pure modules and
              source-text checks; the whole lane takes seconds
     dom      JavaScript that loads jsdom, directly or through a helper –
              every Workbench boot and every Scanner panel or page DOM
     browser  JavaScript that drives a real Chromium-family browser
     python   every Python smoke, including the one that reaches a browser

   Change-based selection maps the files changed against a base to the
   smokes that can observe them. A smoke observes a file when

     - the file is the smoke, or a file it requires or imports, transitively;
     - the smoke, or a test helper it requires, names the file's base name
       (a Python module also counts when named as a module); or
     - the smoke names a product file that loads the changed one, however
       indirectly: a <script src>, an importScripts entry, a require, a
       Python import, or a quoted path such as a manifest entry or a
       content-script list.

   Smokes that walk a directory or list the repository observe files they
   never name, so they run on every change. When a changed file is not
   observed by any smoke this way, or is the runner's own toolchain, the
   selection is unsure and the whole suite runs instead.

   Pure apart from reading files: the root, the smoke list and the changed
   files are arguments, so a smoke can check the rules on a small invented
   tree. Paths in and out are relative and use forward slashes. */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { stripJsComments } = require('./source-text');

const LANES = ['unit', 'dom', 'browser', 'python'];

// Changes to these reach every smoke at once – the runner, the pinned
// toolchain and the Python dependencies – so they always run everything.
const RUNNER_FILES = [
	'tests/run_all.js',
	'tests/js/helpers/smoke-selection.js',
	'tests/js/helpers/smoke-discovery.js',
	'tools/fettle-overlay.js',
	'package.json',
	'package-lock.json',
	'.nvmrc',
	'report-kit/requirements.txt',
];

// Prose that no smoke loads as code. A change here that no smoke names is
// covered by the directory-walking smokes, so it is not a reason to fall
// back to the whole suite.
function isProse(file) {
	return /\.(md|txt)$/i.test(file) || /^LICENSE/.test(path.posix.basename(file));
}

const CODE_EXTENSIONS = /\.(js|mjs|cjs|html|json|py|css)$/i;
const PATH_LITERAL = /(['"`])([\w@./-]+\.(?:js|mjs|cjs|html|css|json|py|docx|txt|svg|png|woff2?|ttf|wasm|whl|zip))\1/g;
const URL_REFERENCE = /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g;
const DIRECTORY_WALK = /\breaddirSync\b|\breaddir\s*\(|\bopendirSync\b|ls-files|\bos\.walk\b|\.rglob\s*\(|\.iterdir\s*\(|\bos\.listdir\b|\bos\.scandir\b|\.glob\s*\(\s*['"]\*\*/;
const JSDOM_REQUIRE = /\brequire\(\s*['"]jsdom['"]\s*\)/;

function toPosix(file) {
	return String(file).split(path.sep).join('/').replace(/^\.\//, '');
}

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTestFile(file) {
	return /^tests\//.test(file) || /^extension\/tests\//.test(file);
}

function isSmoke(file) {
	return /(^|\/)smoke_[^/]*\.(js|py)$/.test(file) && isTestFile(file);
}

// A real-browser JavaScript smoke reaches Chromium (either calling
// launchBrowser directly or loading helpers/browser-smoke), or says so with a
// needs-browser marker. Pure helpers imported from helpers/chromium without
// launching a browser stay in the unit lane.
function usesRealBrowser(source) {
	const text = String(source || '');
	if (/^\s*(?:#|\/\/)\s*needs-browser\b/m.test(text)) return true;
	const code = stripJsComments(text);
	const loadsChromium = /helpers[/\\]chromium/.test(code)
		|| /path\.join\([^)]*['"]helpers['"]\s*,\s*['"]chromium(?:\.js)?['"]/.test(code);
	if (!loadsChromium) return false;
	return /\blaunchBrowser\b/.test(code) || /helpers[/\\]browser-smoke/.test(code);
}

function createIndex(root, knownFiles) {
	const textCache = new Map();
	const known = new Set((knownFiles || []).map(toPosix));
	const exists = file => known.has(file) || fs.existsSync(path.resolve(root, file));

	function raw(file) {
		if (!textCache.has(file)) {
			let text = '';
			try { text = fs.readFileSync(path.resolve(root, file), 'utf8'); } catch { text = ''; }
			textCache.set(file, text);
		}
		return textCache.get(file);
	}

	// Comments say nothing a smoke runs, so JavaScript is read without them.
	const cleanCache = new Map();
	function clean(file) {
		if (!cleanCache.has(file)) {
			const text = raw(file);
			cleanCache.set(file, /\.(js|mjs|cjs)$/.test(file) ? stripJsComments(text) : text);
		}
		return cleanCache.get(file);
	}

	const pythonByStem = new Map();
	known.forEach(file => {
		if (!/\.py$/.test(file)) return;
		const stem = path.posix.basename(file, '.py');
		if (!pythonByStem.has(stem)) pythonByStem.set(stem, []);
		pythonByStem.get(stem).push(file);
	});

	function resolveRequire(from, request) {
		const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), request));
		return [base, `${base}.js`, `${base}.json`, `${base}/index.js`].find(candidate => known.has(candidate) || (exists(candidate) && fs.statSync(path.resolve(root, candidate)).isFile())) || '';
	}

	function pythonImports(file) {
		const found = [];
		const pattern = /^\s*(?:from\s+([\w.]+)\s+import\b|import\s+([\w.,\s]+?)\s*(?:#.*)?$)/gm;
		let match;
		while ((match = pattern.exec(raw(file)))) {
			const modules = match[1] ? [match[1]] : match[2].split(',').map(part => part.trim().split(/\s+as\s+/)[0]);
			modules.forEach(name => {
				const stem = name.split('.')[0];
				(pythonByStem.get(stem) || []).forEach(target => { if (target !== file) found.push(target); });
			});
		}
		return found;
	}

	// The files one file loads by code: requires and Python imports.
	function codeDependencies(file) {
		const deps = [];
		if (/\.(js|mjs|cjs)$/.test(file)) {
			const cleaned = clean(file);
			const pattern = /\brequire\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g;
			let match;
			while ((match = pattern.exec(cleaned))) {
				const target = resolveRequire(file, match[2]);
				if (target) deps.push(target);
			}
			// Trace require(path.join(ROOT, 'dir', 'file.js')) style imports.
			const rootJoined = /\brequire\(\s*path\.join\(\s*ROOT\s*,\s*((?:['"][^'"]+['"]\s*(?:,\s*|\)\s*))+)/g;
			while ((match = rootJoined.exec(cleaned))) {
				const parts = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map(part => part[1]);
				if (!parts.length) continue;
				const target = resolveRequire('index.html', `./${parts.join('/')}`);
				if (target) deps.push(target);
			}
		} else if (/\.py$/.test(file)) {
			deps.push(...pythonImports(file));
		}
		return deps;
	}

	// The files a product file loads by naming them: script tags, worker
	// imports, manifest entries, injected-file lists, stylesheet urls and
	// any other quoted path that resolves to a file in the checkout. A path
	// is tried against the naming file's folder, the extension root for a
	// file inside the extension, and the repository root.
	function namedDependencies(file) {
		const text = clean(file);
		const names = [];
		let match;
		PATH_LITERAL.lastIndex = 0;
		while ((match = PATH_LITERAL.exec(text))) names.push(match[2]);
		URL_REFERENCE.lastIndex = 0;
		while ((match = URL_REFERENCE.exec(text))) names.push(match[1]);
		if (/\.html$/.test(file)) {
			const attribute = /\b(?:src|href)\s*=\s*([^\s"'>]+)/g;
			while ((match = attribute.exec(text))) names.push(match[1]);
		}
		const roots = [path.posix.dirname(file)];
		if (/^extension\//.test(file)) roots.push('extension');
		roots.push('.');
		const deps = new Set();
		names.forEach(name => {
			if (/^[a-z]+:/i.test(name)) return;
			const bare = name.replace(/[?#].*$/, '');
			roots.forEach(dir => {
				const candidate = path.posix.normalize(path.posix.join(dir, bare.replace(/^\//, '')));
				if (candidate !== file && !candidate.startsWith('..') && known.has(candidate)) deps.add(candidate);
			});
		});
		return [...deps];
	}

	let dependents = null;
	function reverseGraph() {
		if (dependents) return dependents;
		dependents = new Map();
		const add = (from, to) => {
			if (!dependents.has(to)) dependents.set(to, new Set());
			dependents.get(to).add(from);
		};
		known.forEach(file => {
			if (isTestFile(file) || !CODE_EXTENSIONS.test(file)) return;
			codeDependencies(file).forEach(dep => add(file, dep));
			namedDependencies(file).forEach(dep => add(file, dep));
		});
		return dependents;
	}

	// The changed file and every product file that loads it, transitively.
	function affected(file) {
		const graph = reverseGraph();
		const seen = new Set([file]);
		const queue = [file];
		while (queue.length) {
			const current = queue.shift();
			(graph.get(current) || []).forEach(next => {
				if (!seen.has(next)) { seen.add(next); queue.push(next); }
			});
		}
		return seen;
	}

	// The smoke and every file it requires or imports, transitively.
	const closureCache = new Map();
	function closure(smoke) {
		if (closureCache.has(smoke)) return closureCache.get(smoke);
		const seen = new Set([smoke]);
		const queue = [smoke];
		while (queue.length) {
			const current = queue.shift();
			codeDependencies(current).forEach(dep => {
				if (!seen.has(dep)) { seen.add(dep); queue.push(dep); }
			});
		}
		closureCache.set(smoke, seen);
		return seen;
	}

	// What a smoke names: its own text and that of the test helpers it
	// loads. Product files it loads are matched through the closure instead,
	// so their own mentions do not widen the smoke's reach.
	const mentionCache = new Map();
	function mentions(smoke) {
		if (!mentionCache.has(smoke)) {
			mentionCache.set(smoke, [...closure(smoke)].filter(isTestFile).map(clean).join('\n'));
		}
		return mentionCache.get(smoke);
	}

	// A base name counts only as a whole name, so `script.js` is not read
	// inside `content-script.js`.
	const namePatterns = new Map();
	function patternsFor(file) {
		if (!namePatterns.has(file)) {
			const base = path.posix.basename(file);
			const stem = /\.py$/.test(file) ? path.posix.basename(file, '.py') : '';
			namePatterns.set(file, {
				base: new RegExp(`(^|[^\\w.-])${escapeRegExp(base)}($|[^\\w-])`),
				module: stem ? new RegExp(`(^|[^\\w.-])${escapeRegExp(stem)}\\b`) : null,
			});
		}
		return namePatterns.get(file);
	}

	function names(smoke, file) {
		const text = mentions(smoke);
		const patterns = patternsFor(file);
		if (patterns.base.test(text)) return true;
		return Boolean(patterns.module && /\.py$/.test(smoke) && patterns.module.test(text));
	}

	function walksDirectories(smoke) {
		return [...closure(smoke)].some(file => DIRECTORY_WALK.test(clean(file)));
	}

	function laneOf(smoke) {
		if (/\.py$/.test(smoke)) return 'python';
		if (usesRealBrowser(raw(smoke))) return 'browser';
		if ([...closure(smoke)].some(file => JSDOM_REQUIRE.test(clean(file)))) return 'dom';
		return 'unit';
	}

	return { affected, closure, names, walksDirectories, laneOf, raw };
}

// The lane of each smoke, as a Map from its relative path.
function lanesFor(root, smokes, knownFiles) {
	const index = createIndex(root, knownFiles || smokes.map(toPosix));
	return new Map(smokes.map(file => [file, index.laneOf(toPosix(file))]));
}

// The smokes that observe the changed files, or a fallback to the whole
// suite with its reason. `changed` and `smokes` are relative paths;
// `knownFiles` is every file in the checkout that a path may resolve to.
function selectForChanges({ root, smokes, changed, knownFiles }) {
	const smokeList = smokes.map(toPosix);
	const changedList = [...new Set(changed.map(toPosix))].sort();
	const known = [...new Set([...(knownFiles || []).map(toPosix), ...smokeList, ...changedList])];
	const index = createIndex(root, known);
	const runner = changedList.filter(file => RUNNER_FILES.includes(file));
	if (runner.length) {
		return { full: true, reason: `${runner[0]} changed, and it reaches every smoke`, selected: smokeList, changed: changedList };
	}
	const selected = new Set();
	const walkers = smokeList.filter(smoke => index.walksDirectories(smoke));
	const unobserved = [];
	changedList.forEach(file => {
		const reach = index.affected(file);
		const observers = smokeList.filter(smoke => smoke === file
			|| [...reach].some(target => index.closure(smoke).has(target) || index.names(smoke, target)));
		observers.forEach(smoke => selected.add(smoke));
		if (!observers.length && !isProse(file)) unobserved.push(file);
	});
	if (unobserved.length) {
		return { full: true, reason: `no smoke names ${unobserved[0]}${unobserved.length > 1 ? ` or ${unobserved.length - 1} other changed file(s)` : ''}`, selected: smokeList, changed: changedList };
	}
	if (changedList.length) walkers.forEach(smoke => selected.add(smoke));
	return { full: false, reason: '', selected: smokeList.filter(smoke => selected.has(smoke)), changed: changedList };
}

function git(root, args) {
	const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	if (result.error || result.status !== 0) return null;
	return result.stdout;
}

function nulList(output) {
	return String(output || '').split('\0').filter(Boolean);
}

// The base a change is measured against: the given ref, or else where this
// branch left master (or main). The answer names the ref it used.
function resolveBase(root, ref) {
	if (ref) {
		const sha = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
		return sha ? { sha: sha.trim(), label: ref } : null;
	}
	for (const candidate of ['master', 'origin/master', 'main', 'origin/main']) {
		const sha = git(root, ['merge-base', 'HEAD', candidate]);
		if (sha) return { sha: sha.trim(), label: `the merge base with ${candidate}` };
	}
	return null;
}

// Files changed since the base, committed or not, plus untracked files
// that git does not ignore. A rename counts as both of its paths.
function changedFiles(root, baseSha) {
	const diff = git(root, ['diff', '--name-only', '--no-renames', '-z', baseSha, '--']);
	const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
	if (diff === null || untracked === null) return null;
	return [...new Set([...nulList(diff), ...nulList(untracked)])].sort();
}

function trackedFiles(root) {
	const listed = git(root, ['ls-files', '-z']);
	return listed === null ? null : nulList(listed);
}

module.exports = {
	LANES,
	RUNNER_FILES,
	usesRealBrowser,
	lanesFor,
	selectForChanges,
	resolveBase,
	changedFiles,
	trackedFiles,
	toPosix,
	isSmoke,
};
