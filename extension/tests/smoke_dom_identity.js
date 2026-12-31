/* Focused smoke for shared/dom-identity.js — the one answer to "is this the
   Scanner's own node" and "what selector names this element".

   Each question has one answer. Copies disagree: an id allow-list in the
   content script goes stale while the scan modules use the id prefix, and a
   tag.class path can resolve to a different element than the detector saw.
   This smoke pins the single
   owner's behaviour; the load-order and duplicate-body checks that stop a
   second copy appearing live in tests/js/smoke_single_owner.js.
   Run: node extension/tests/smoke_dom_identity.js */
'use strict';

const path = require('path');
const { JSDOM } = require('jsdom');

const EXTENSION = path.join(__dirname, '..');
const ScannerDomIdentity = require(path.join(EXTENSION, 'shared', 'dom-identity.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Selectors</title></head><body>
	<div id="outer"><section class="panel wide"><span>Deep text</span></section></div>
	<main class="content"><p class="note">Class only</p><p class="note">Second</p></main>
	<div><div><div><div><div><div><div><em><b class="deep-leaf">x</b></em></div></div></div></div></div></div></div>
	<div id="__a11y-scanner-overlay"><div class="band"><span>Own text</span></div></div>
	<div id="__a11y-scanner-contrast-swatch"></div>
	<style id="__a11y-scanner-spacing-style"></style>
</body></html>`);
const doc = dom.window.document;

// ---- cssPathFor -----------------------------------------------------------

check('a CSS-safe id ends the path and nothing above it is walked',
	ScannerDomIdentity.cssPathFor(doc.getElementById('outer')) === '#outer');
check('the path nests up to the nearest id anchor',
	ScannerDomIdentity.cssPathFor(doc.querySelector('#outer span')) === '#outer > section > span');
check('a lone sibling carries its tag with no index',
	ScannerDomIdentity.cssPathFor(doc.querySelector('main.content')) === 'body > main');
check('siblings of the same tag are distinguished by nth-of-type',
	ScannerDomIdentity.cssPathFor(doc.querySelectorAll('p.note')[1]) === 'body > main > p:nth-of-type(2)');
check('the path is capped at six steps',
	ScannerDomIdentity.cssPathFor(doc.querySelector('b.deep-leaf')).split(' > ').length === 6);
check('a non-element returns an empty string', ScannerDomIdentity.cssPathFor(null) === '');
check('every path the builder produces re-finds the element it named',
	['#outer span', 'main.content', 'b.deep-leaf'].every(selector => {
		const el = doc.querySelector(selector);
		return doc.querySelector(ScannerDomIdentity.cssPathFor(el)) === el;
	}));

// ---- isScannerOwn ---------------------------------------------------------

check('the prefix rule claims the Scanner\'s overlay',
	ScannerDomIdentity.isScannerOwn(doc.getElementById('__a11y-scanner-overlay')));
check('an anonymous child of an own node is own too',
	ScannerDomIdentity.isScannerOwn(doc.querySelector('#__a11y-scanner-overlay .band span')));
check('a text node answers for its parent',
	ScannerDomIdentity.isScannerOwn(doc.querySelector('#__a11y-scanner-overlay .band span').firstChild));
check('page content is not own', !ScannerDomIdentity.isScannerOwn(doc.getElementById('outer')));
check('a detached node is not own', !ScannerDomIdentity.isScannerOwn(null));
// The two surfaces an id allow-list would miss.
check('the eyedropper swatch and the text-spacing style element are own',
	ScannerDomIdentity.isScannerOwn(doc.getElementById('__a11y-scanner-contrast-swatch'))
	&& ScannerDomIdentity.isScannerOwn(doc.getElementById('__a11y-scanner-spacing-style')));

if (failures) {
	console.error(`\n${failures} dom-identity check(s) failed.`);
	process.exit(1);
}
console.log('\nAll dom-identity checks passed.');
process.exit(0);
