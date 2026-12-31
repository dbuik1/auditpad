'use strict';

/* why-test: logic – the name a list shows comes from the accessible name computation, with a fallback when the engine is absent or busy

   Smoke test for the accessible names in content/helpers.js. The tabbable
   census lists each control with a name; that name is the vendored engine's
   accessible name computation, and the helpers' own heuristic only where the
   engine is absent or its tree is held by someone else (a scan). Expected
   names come from the accessible name specification
   (https://www.w3.org/TR/accname-1.2/), not from running the helpers.
   Run with: node extension/tests/smoke_accessible_name.js */

const path = require('path');
const fs = require('fs');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const ROOT = path.join(__dirname, '..');
const axeSource = fs.readFileSync(path.join(ROOT, 'vendor', 'axe.min.js'), 'utf8');
const helpersSource = fs.readFileSync(path.join(ROOT, 'content', 'helpers.js'), 'utf8');

/* A page with the helpers loaded, with or without the engine in its world. */
function makePage({ withAxe }) {
	const dom = new JSDOM('<!DOCTYPE html><html lang="en"><head><title>Fixture</title></head><body></body></html>', {
		url: 'https://example.test/page',
		runScripts: 'outside-only',
		pretendToBeVisual: true,
	});
	const { window } = dom;
	if (withAxe) window.eval(axeSource);
	window.ScannerHelpers = require(path.join(ROOT, 'shared', 'helpers.js'));
	window.ScannerTargetSize = require(path.join(ROOT, 'shared', 'target-size.js'));
	window.ScannerStructure = require(path.join(ROOT, 'shared', 'structure.js'));
	window.ScannerPalette = require(path.join(ROOT, 'shared', 'palette.js'));
	window.ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
	window.ScannerKeyboard = require(path.join(ROOT, 'shared', 'keyboard-bindings.js'));
	// jsdom lays nothing out, so the census's visibility test needs a rect.
	window.Element.prototype.getClientRects = function () { return [{ width: 100, height: 20 }]; };
	window.Element.prototype.getBoundingClientRect = function () {
		return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20, x: 0, y: 0 };
	};
	window.scrollTo = () => {};
	let listener = null;
	window.chrome = { runtime: { sendMessage() { return Promise.resolve({ ok: true }); }, onMessage: { addListener(fn) { listener = fn; } } } };
	window.eval(helpersSource);
	if (!listener) throw new Error('content/helpers.js did not register a runtime message listener.');
	return {
		window,
		/* Put `html` in the body and return the census's names, in order. */
		names(html) {
			window.document.body.innerHTML = html;
			let response = null;
			listener({ type: 'helper:tab-expected' }, {}, r => { response = r; });
			if (!response || !response.ok) throw new Error('the tabbable census did not answer');
			return response.tabbables.map(t => t.name);
		},
	};
}

function throws(fn) {
	try { fn(); } catch (err) { return true; }
	return false;
}

(async () => {
	// ---- With the engine: the specification's name ----

	const page = makePage({ withAxe: true });
	const cases = [
		['a link takes its image alt and its text together', '<a href="/"><img alt="Home"> Products</a>', 'Home Products'],
		['aria-label names a button over its text', '<button aria-label="Close dialog">×</button>', 'Close dialog'],
		['aria-labelledby joins the referenced elements in order',
			'<span id="a">Billing</span><span id="b">address</span><input aria-labelledby="a b">', 'Billing address'],
		['a wrapping label names its control', '<label>Email <input></label>', 'Email'],
		['title names a control that has nothing else', '<input type="text" title="Search the site">', 'Search the site'],
		['aria-hidden content stays out of the name', '<button><span aria-hidden="true">★</span> Save</button>', 'Save'],
	];
	// Each case is its own burst: the tree built for one page is torn down in
	// a microtask, before the next page is put in the body.
	for (const [label, html, expected] of cases) {
		const names = page.names(html);
		check(`${label}: "${expected}"`, names.length === 1 && names[0] === expected);
		await Promise.resolve();
	}

	// One tree serves a whole run: the second control in a run gets the
	// computed name too, not the fallback.
	const pair = page.names('<a href="/a"><img alt="Home"> Products</a><a href="/b"><img alt="Help"> Contact</a>');
	await Promise.resolve();
	check('every control in one run gets the computed name', pair.length === 2 && pair[0] === 'Home Products' && pair[1] === 'Help Contact');

	// A control hidden from assistive technology computes no name; the list
	// shows its label text.
	const hiddenNames = page.names('<div aria-hidden="true"><button>Close</button></div>');
	await Promise.resolve();
	check('a control hidden from assistive technology keeps its label text', hiddenNames.length === 1 && hiddenNames[0] === 'Close');

	const long = 'word '.repeat(30).trim();
	const cut = page.names(`<button>${long}</button>`)[0];
	await Promise.resolve();
	check('a name longer than 80 characters is cut to 80', long.length > 80 && cut === long.slice(0, 80));

	// ---- The tree lives for one synchronous burst, and only this code's tree is torn down ----

	check('no tree is left once the microtask queued by the last collector has run', await (async () => {
		page.names('<button>One</button><button>Two</button>');
		await Promise.resolve();
		return !throws(() => page.window.axe.setup(page.window.document.documentElement));
	})());
	page.window.axe.teardown();

	const busy = makePage({ withAxe: true });
	busy.window.axe.setup(busy.window.document.documentElement);
	const busyNames = busy.names('<a href="/"><img alt="Home"> Products</a>');
	check('with a tree held by someone else, the collector still returns a name', busyNames.length === 1 && busyNames[0] === 'Home');
	check('the helper never tears down a tree it did not build: the outside tree is still there',
		throws(() => busy.window.axe.setup(busy.window.document.documentElement)));
	await Promise.resolve();
	check('the outside tree is still there after a microtask too',
		throws(() => busy.window.axe.setup(busy.window.document.documentElement)));
	check('the outside owner can tear its tree down', !throws(() => busy.window.axe.teardown()));
	check('a second setup succeeds once the owner has torn down',
		!throws(() => busy.window.axe.setup(busy.window.document.documentElement)));
	busy.window.axe.teardown();

	// ---- Without the engine: the heuristic keeps the lists working ----

	const bare = makePage({ withAxe: false });
	const bareNames = bare.names('<a href="/"><img alt="Home"> Products</a>');
	check('with no engine in the window the heuristic names the control', bareNames.length === 1 && bareNames[0] === 'Home');

	// ---- The visible label against the name (SC 2.5.3) ----

	const { speakableNames } = require(path.join(ROOT, 'shared', 'at-preview.js'));
	const spoken = speakableNames([
		{ selector: '#a', visibleText: 'Delete item X', name: 'Delete itemX' },
		{ selector: '#b', visibleText: 'Menu', name: 'Navigation' },
	]);
	check('a difference in white space alone is not a mismatch, and a different word still is',
		spoken.entries.length === 2 && spoken.entries[0].ok === true && spoken.entries[1].ok === false && spoken.mismatchCount === 1);

	if (failures) {
		console.error(`${failures} accessible-name smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All accessible-name smoke checks passed.');
	process.exit(0);
})().catch(err => {
	console.error(`FAIL: ${err && err.stack || err}`);
	process.exit(1);
});
