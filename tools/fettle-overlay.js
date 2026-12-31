/* Auditpad – where the private overlay is.

   An organisation keeps the material that must never reach a public
   output – its own report formats, its question pack and profile, its
   house style, the leak-scan string list and the smokes that pin them – in
   an overlay folder outside the public tree. Every tool and smoke finds it
   through this one rule, so moving the overlay never needs a code change:

   1. FETTLE_OVERLAY, when it is set. An empty value turns the overlay off,
      and a value naming no folder finds none.
   2. Otherwise a fettle-private folder beside the repository, when there
      is one.
   3. Otherwise the repository's own private/ folder, when there is one: the
      stand-in the overlay lives in until it moves out.

   report-kit/fettle_overlay.py applies the same rule for the Python tools,
   and tests/python/smoke_fettle_overlay.py checks that the two agree.

   A smoke that lives in the overlay finds the product through FETTLE_ROOT,
   which tests/run_all.js sets for every smoke it runs. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OVERLAY_ENV = 'FETTLE_OVERLAY';
const ROOT_ENV = 'FETTLE_ROOT';
const OVERLAY_SIBLING = 'fettle-private';
const IN_REPOSITORY_OVERLAY = 'private';

function isDirectory(candidate) {
	try {
		return fs.statSync(candidate).isDirectory();
	} catch {
		return false;
	}
}

function isFile(candidate) {
	try {
		return fs.statSync(candidate).isFile();
	} catch {
		return false;
	}
}

// The product repository: FETTLE_ROOT when it is set, else the checkout
// this file is in.
function productRoot(env = process.env) {
	const configured = String(env[ROOT_ENV] || '').trim();
	return configured ? path.resolve(configured) : ROOT;
}

// The overlay folder, or null when there is none to read.
function overlayRoot({ env = process.env, root = ROOT } = {}) {
	if (Object.prototype.hasOwnProperty.call(env, OVERLAY_ENV) && env[OVERLAY_ENV] !== undefined) {
		const configured = String(env[OVERLAY_ENV]).trim();
		return configured && isDirectory(configured) ? path.resolve(configured) : null;
	}
	const sibling = path.resolve(root, '..', OVERLAY_SIBLING);
	if (isDirectory(sibling)) return sibling;
	const inRepository = path.resolve(root, IN_REPOSITORY_OVERLAY);
	return isDirectory(inRepository) ? inRepository : null;
}

// A private document by its repository-relative path: the overlay's copy
// when it has one, else the copy still in the repository, else null. The
// fallback lets the same smoke run before and after the move.
function privateFile(relative, { env = process.env, root = ROOT } = {}) {
	const parts = String(relative).split('/');
	const overlay = overlayRoot({ env, root });
	const candidates = [overlay && path.join(overlay, ...parts), path.join(root, ...parts)].filter(Boolean);
	return candidates.find(isFile) || null;
}

module.exports = {
	ROOT,
	OVERLAY_ENV,
	ROOT_ENV,
	OVERLAY_SIBLING,
	IN_REPOSITORY_OVERLAY,
	productRoot,
	overlayRoot,
	privateFile,
};
