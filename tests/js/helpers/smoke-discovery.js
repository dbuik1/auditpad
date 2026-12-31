/* Which smoke files tests/run_all.js runs.

   The repository's own smokes are tests/js, extension/tests and
   tests/python. Smokes that pin private documents are found wherever they
   are: tests/private/js and tests/private/python while they are still in
   the repository, and tests/js and tests/python inside the overlay that
   tools/fettle-overlay.js finds. A directory that does not exist adds
   nothing, so the public tree runs its own smokes alone.

   Every path is relative to the repository root, so an overlay smoke reads
   as ../fettle-private/tests/js/smoke_x.js; each file is listed once. */
'use strict';

const fs = require('fs');
const path = require('path');
const Overlay = require('../../../tools/fettle-overlay.js');

const JS_SMOKE = /^smoke_.*\.js$/;
const PYTHON_SMOKE = /^smoke_.*\.py$/;

function smokesIn(root, dir, pattern) {
	const full = path.resolve(root, dir);
	if (!fs.existsSync(full)) return [];
	return fs.readdirSync(full)
		.filter(name => pattern.test(name))
		.sort()
		.map(name => path.join(dir, name));
}

function relativeTo(root, dir) {
	const relative = path.relative(root, dir);
	return relative && !path.isAbsolute(relative) ? relative : dir;
}

function unique(root, files) {
	const seen = new Set();
	return files.filter(file => {
		const key = path.resolve(root, file);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

// { js, python, overlay }: the smoke files in run order, and the overlay
// folder they were read from, or null.
function discoverSmokes(root, { env = process.env } = {}) {
	const overlay = Overlay.overlayRoot({ env, root });
	const overlayDir = sub => (overlay ? [relativeTo(root, path.join(overlay, 'tests', sub))] : []);
	const jsDirs = [path.join('tests', 'js'), path.join('extension', 'tests'), path.join('tests', 'private', 'js'), ...overlayDir('js')];
	const pythonDirs = [path.join('tests', 'python'), path.join('tests', 'private', 'python'), ...overlayDir('python')];
	return {
		js: unique(root, jsDirs.flatMap(dir => smokesIn(root, dir, JS_SMOKE))),
		python: unique(root, pythonDirs.flatMap(dir => smokesIn(root, dir, PYTHON_SMOKE))),
		overlay,
	};
}

// The environment every smoke runs with: FETTLE_ROOT names the product, so
// a smoke that lives in the overlay loads the product's modules from it.
function smokeEnvironment(root, env = process.env) {
	return Object.assign({}, env, { [Overlay.ROOT_ENV]: path.resolve(root) });
}

module.exports = { discoverSmokes, smokeEnvironment };
