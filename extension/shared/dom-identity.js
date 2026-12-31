/* Auditpad Scanner — the one answer to "which element is this, and is it ours".

   Two questions every in-page detector asks, answered once here so the
   detectors cannot disagree about what the page under test contains:

   - isScannerOwn: the Scanner's own surfaces all carry an id beginning
     '__a11y-scanner', so the prefix is the rule. An allow-list of ids goes
     stale the moment a new overlay ships and the detector that holds it
     starts reporting the tool's own furniture as page content.
   - cssPathFor: one selector form for every occurrence the Scanner records.
     The capture pipeline re-finds an occurrence with document.querySelector,
     so the path has to resolve to the element the detector saw: id when
     present and CSS-safe without escaping, otherwise a tag + nth-of-type
     chain up to a small depth cap. Not a general cssPath implementation.

   No dependencies, so it loads first in the worker and in the injected page
   bundles. Loadable in the browser (global `ScannerDomIdentity`) and in
   Node. */
(function (root, factory) {
	const mod = factory();
	if (typeof module === 'object' && module.exports) module.exports = mod;
	else root.ScannerDomIdentity = mod;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const OWN_ID_PREFIX = '__a11y-scanner';
	const SAFE_ID = /^[A-Za-z][\w-]*$/;
	const MAX_SELECTOR_DEPTH = 6;

	// Checked up the ancestor chain, so the overlays' anonymous children are
	// covered too. Accepts any node: a text node answers for its parent.
	function isScannerOwn(node) {
		let el = node && node.nodeType === 1 ? node : (node && node.parentElement) || null;
		while (el && el.nodeType === 1) {
			const id = (typeof el.id === 'string') ? el.id : '';
			if (id.indexOf(OWN_ID_PREFIX) === 0) return true;
			el = el.parentElement;
		}
		return false;
	}

	function cssPathFor(el) {
		const parts = [];
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < MAX_SELECTOR_DEPTH) {
			const id = node.getAttribute && node.getAttribute('id');
			if (id && SAFE_ID.test(id)) {
				parts.unshift(`#${id}`);
				break;
			}
			const tag = node.tagName ? node.tagName.toLowerCase() : '*';
			const parent = node.parentNode;
			if (!parent || parent.nodeType !== 1) {
				parts.unshift(tag);
				break;
			}
			const siblings = Array.prototype.filter.call(parent.children, c => c.tagName === node.tagName);
			if (siblings.length > 1) {
				const index = Array.prototype.indexOf.call(siblings, node) + 1;
				parts.unshift(`${tag}:nth-of-type(${index})`);
			} else {
				parts.unshift(tag);
			}
			node = parent;
			depth += 1;
		}
		return parts.join(' > ');
	}

	return { OWN_ID_PREFIX, isScannerOwn, cssPathFor };
}));
