// Shared jsdom boot for the Workbench smokes.
//
// index.html's script order is the load-order contract, so this helper reads
// the list out of index.html instead of repeating it. A smoke booting through
// here therefore loads exactly what a browser loads, in the same order, and a
// script added to index.html reaches every such smoke without an edit. The
// commented optional organisation-config.js line stays out, because HTML
// comments are stripped before the script tags are read.
//
// Usage:
//   const { bootWorkbench } = require('./helpers/boot-workbench');
//   const { window, document, close } = bootWorkbench({
//       beforeScripts(win) { win.localStorage.setItem('a11yAuditData', '...'); },
//   });
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..', '..');
const INDEX_HTML = path.join(ROOT, 'index.html');

// The ordered src list from index.html, comments removed so a disabled tag
// never loads. `inert: true` leaves out the scripts held in a
// <template class="deferred-scripts">, which a browser does not run.
function workbenchScriptSources({ inert = false } = {}) {
	let html = fs.readFileSync(INDEX_HTML, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
	if (inert) html = html.replace(/<template\b[^>]*\bdeferred-scripts\b[\s\S]*?<\/template>/g, '');
	return [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g)].map(match => match[1]);
}

// jsdom draws nothing, so every element reports no boxes and the Workbench
// takes the paths of a page without layout: it builds every section at once,
// never opens the tutorial by itself and never loads a deferred script. This
// gives each connected, unhidden element one box, so a smoke boots as a
// browser does.
function giveLayout(window) {
	window.Element.prototype.getClientRects = function () {
		const drawn = this.isConnected && !this.closest('[hidden], .is-hidden');
		return drawn ? [{ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 }] : [];
	};
}

// Runs each script element added to the head the way a browser runs one added
// with `async` off: on a later turn, in the order added, with `load` fired
// after a script that threw as well as one that ran. `fault(src)` may answer
// 'missing' for a file that does not arrive or 'throws' for one that stops
// part-way. Returns the list of files asked for, in order.
function installScriptLoader(window, fault) {
	const requested = [];
	const append = window.document.head.appendChild.bind(window.document.head);
	let queue = Promise.resolve();
	window.document.head.appendChild = node => {
		const added = append(node);
		const src = node.tagName === 'SCRIPT' ? node.getAttribute('src') : '';
		if (!src) return added;
		requested.push(src);
		const broken = fault ? fault(src) : '';
		queue = queue.then(() => new Promise(resolve => setTimeout(resolve, 0))).then(() => {
			if (broken === 'missing') { node.dispatchEvent(new window.Event('error')); return; }
			try {
				if (broken !== 'throws') window.eval(fs.readFileSync(path.join(ROOT, src), 'utf8'));
			} catch (error) { /* a browser reports it and carries on */ }
			node.dispatchEvent(new window.Event('load'));
		});
		return added;
	};
	return requested;
}

// `layout: true` boots with giveLayout(). `deferred: 'inert'` also leaves the
// deferred scripts unrun, as a fresh load does, so the Workbench has to ask for
// them itself: `requestedScripts` lists what it asked for, and `scriptFault` is
// the loader's `fault`. Without it every deferred script is run up front.
function bootWorkbench(options = {}) {
	const html = fs.readFileSync(INDEX_HTML, 'utf8');
	const virtualConsole = options.virtualConsole || new VirtualConsole();
	if (!options.virtualConsole) {
		virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	}

	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: options.url || 'http://localhost/',
	});
	const { window } = dom;
	const { document } = window;

	// jsdom implements neither, and the app calls both during rendering.
	window.scrollIntoView = () => {};
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

	const inert = options.deferred === 'inert';
	if (options.layout || inert) giveLayout(window);
	const requestedScripts = inert ? installScriptLoader(window, options.scriptFault) : [];

	if (typeof options.beforeScripts === 'function') options.beforeScripts(window);

	const sources = workbenchScriptSources({ inert });
	sources.forEach(src => {
		window.eval(fs.readFileSync(path.join(ROOT, src), 'utf8'));
	});

	if (options.dispatchReady !== false) {
		document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	}

	return {
		dom,
		window,
		document,
		sources,
		requestedScripts,
		// Stops the app's auto-save and polling timers; the smoke still needs
		// its own explicit process.exit.
		close: () => window.close(),
	};
}

// Where the window has an indexedDB, the Workbench reads the stored audit from
// it before building the interface, so the boot finishes on a later turn.
// Resolves once the project title exists, which initApp builds, or rejects
// after the deadline.
function whenWorkbenchBooted(window, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve, reject) => {
		(function poll() {
			if (window.document.getElementById('project-title')) { resolve(); return; }
			if (Date.now() > deadline) { reject(new Error('the Workbench did not finish booting')); return; }
			setTimeout(poll, 10);
		})();
	});
}

// Runs one section of a smoke in a function of its own, so the windows it
// booted can be freed once it has closed them. V8 keeps every variable an
// async function declares, block-scoped ones included, until that function
// returns: sections written as bare blocks of one long function hold every
// closed Workbench at once, which is more heap than a small runner can give
// one smoke.
async function section(body) {
	await body();
}

module.exports = { ROOT, bootWorkbench, workbenchScriptSources, whenWorkbenchBooted, section };
