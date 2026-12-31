'use strict';

/* Smoke test for extension/shared/element-detect.js.
   Run with: node extension/tests/smoke_element_detect.js
   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. */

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

const { ELEMENT_TYPE_IDS, WALKER_TYPE_IDS, detectPageElements, detectPageElementInstances } = require('../shared/element-detect.js');

function fail(message) {
	console.error(`FAIL: ${message}`);
	process.exit(1);
}

// -- positive fixture: every type id must be detected at least once --------

const fixturePath = path.join(__dirname, 'fixtures', 'element-detect-fixture.html');
const fixtureHtml = fs.readFileSync(fixturePath, 'utf8');
const fixtureDom = new JSDOM(fixtureHtml);
const fixtureResults = detectPageElements(fixtureDom.window.document);

if (!Array.isArray(fixtureResults)) fail('detectPageElements did not return an array for the fixture document.');

// The shared fixture file predates the 'drag' element type and is left
// untouched here — 'drag' gets its own dedicated positive/negative coverage
// below instead, built the same way the negative-case document below is.
const foundTypes = new Set(fixtureResults.map(entry => entry.type));
const missingTypes = ELEMENT_TYPE_IDS.filter(type => type !== 'drag' && !foundTypes.has(type));
if (missingTypes.length) {
	fail(`fixture did not trigger every element type – missing: ${missingTypes.join(', ')}`);
}

// Every returned type id must actually be one of the canonical ids.
fixtureResults.forEach(entry => {
	if (ELEMENT_TYPE_IDS.indexOf(entry.type) === -1) {
		fail(`detectPageElements returned an unrecognised type id "${entry.type}".`);
	}
});

// Results must be in ELEMENT_TYPE_IDS order.
const expectedOrder = ELEMENT_TYPE_IDS.filter(type => foundTypes.has(type));
const actualOrder = fixtureResults.map(entry => entry.type);
if (JSON.stringify(actualOrder) !== JSON.stringify(expectedOrder)) {
	fail(`results were not in ELEMENT_TYPE_IDS order.\n  expected: ${expectedOrder.join(', ')}\n  actual:   ${actualOrder.join(', ')}`);
}

// Counts must be positive integers.
fixtureResults.forEach(entry => {
	if (!Number.isInteger(entry.count) || entry.count < 1) {
		fail(`type "${entry.type}" has a non-positive-integer count: ${entry.count}`);
	}
});

console.log(`PASS: all ${fixtureResults.length} of ${ELEMENT_TYPE_IDS.length} element types (all but 'drag', covered separately below) detected in the fixture, in order, with positive counts:`);
fixtureResults.forEach(entry => console.log(`  - ${entry.type}: ${entry.count}`));

// -- negative fixture: none of these must be detected as any type ----------

const negativeHtml = `<!DOCTYPE html>
<html lang="en-GB">
<head><meta charset="utf-8"><title>Negative cases only</title></head>
<body>
	<!-- decorative image: empty alt must exclude it from "images" -->
	<img src="divider.png" alt="">
	<!-- a lone hidden input outside any form must NOT trigger "forms" -->
	<input type="hidden" name="tracking_id" value="xyz789">
	<!-- a single-row table must NOT trigger "tables" -->
	<table><tr><td>Solo cell, not tabular data</td></tr></table>
	<!-- role="presentation" is not an ARIA widget role and must NOT trigger "custom" -->
	<div role="presentation">Layout wrapper only</div>
</body>
</html>`;

const negativeDom = new JSDOM(negativeHtml);
const negativeResults = detectPageElements(negativeDom.window.document);

if (!Array.isArray(negativeResults)) fail('detectPageElements did not return an array for the negative-case document.');
if (negativeResults.length !== 0) {
	fail(`negative-case document should produce no detections, but got: ${JSON.stringify(negativeResults)}`);
}

console.log('PASS: negative-case document produced zero detections, as expected.');

// -- ELEMENT_TYPE_IDS ordering: 'drag' sits between 'custom' and 'documents' --

const customIndex = ELEMENT_TYPE_IDS.indexOf('custom');
const dragIndex = ELEMENT_TYPE_IDS.indexOf('drag');
const documentsIndex = ELEMENT_TYPE_IDS.indexOf('documents');
if (customIndex === -1 || dragIndex === -1 || documentsIndex === -1) {
	fail('ELEMENT_TYPE_IDS is missing one of custom/drag/documents.');
}
if (dragIndex !== customIndex + 1 || documentsIndex !== dragIndex + 1) {
	fail(`'drag' must sit directly between 'custom' and 'documents' in ELEMENT_TYPE_IDS – got order: ${ELEMENT_TYPE_IDS.join(', ')}`);
}

console.log("PASS: ELEMENT_TYPE_IDS places 'drag' directly between 'custom' and 'documents'.");

// -- drag detector: dedicated positive and negative cases -------------------
// Explicit signals only (over-detection is worse than under-detection for
// this advisory inventory), so each case here checks one signal in
// isolation, built the same way as the negative-case document above.

function dragCount(html) {
	const dom = new JSDOM(html);
	const results = detectPageElements(dom.window.document);
	const entry = results.find(item => item.type === 'drag');
	return entry ? entry.count : 0;
}

// draggable="true" is detected.
if (dragCount('<!DOCTYPE html><html lang="en-GB"><body><div draggable="true">Drag me</div></body></html>') !== 1) {
	fail('draggable="true" was not detected as a drag control.');
}

// draggable="false" and a plain img with no draggable attribute must NOT be detected.
if (dragCount(`<!DOCTYPE html><html lang="en-GB"><body>
	<div draggable="false">Not draggable</div>
	<img src="team-photo.jpg" alt="The team">
</body></html>`) !== 0) {
	fail('draggable="false" or a plain img was incorrectly detected as a drag control.');
}

// A known drag/sort library class marker is detected.
if (dragCount('<!DOCTYPE html><html lang="en-GB"><body><ul class="sortable-list"><li>Item</li></ul></body></html>') !== 1) {
	fail('class="sortable-list" was not detected as a drag control.');
}

// Words that merely contain "drag"/"draggable" as a substring must NOT be detected —
// this is exactly the kind of false positive a sloppy regex would catch.
if (dragCount(`<!DOCTYPE html><html lang="en-GB"><body>
	<div class="dragonfly-icon">Dragonfly icon, unrelated to drag-and-drop</div>
	<div class="undraggable-status">Status text, not a boundary-safe class match</div>
	<div id="dragonfly-photo">Unrelated id containing "drag" only</div>
</body></html>`) !== 0) {
	fail('a class/id that merely contains "drag" as a substring was incorrectly detected as a drag control.');
}

// aria-roledescription mentioning "drag" is detected.
if (dragCount('<!DOCTYPE html><html lang="en-GB"><body><div aria-roledescription="draggable item" tabindex="0">Task card</div></body></html>') !== 1) {
	fail('aria-roledescription="draggable item" was not detected as a drag control.');
}

// aria-hidden excludes an otherwise-matching element.
if (dragCount('<!DOCTYPE html><html lang="en-GB"><body><div draggable="true" aria-hidden="true">Hidden drag handle</div></body></html>') !== 0) {
	fail('an aria-hidden="true" draggable element was incorrectly detected.');
}

console.log('PASS: drag detector positive and negative cases all behaved as expected.');

// -- instance enumeration (on-page element walker) --------------------------
// The walker hands real elements to the content script; the same detector
// run backs both APIs, so instances and inventory counts must always agree.

fixtureResults.forEach(entry => {
	const instances = detectPageElementInstances(fixtureDom.window.document, entry.type);
	if (!Array.isArray(instances) || instances.length !== entry.count) {
		fail(`detectPageElementInstances("${entry.type}") returned ${instances.length} instances but the inventory count is ${entry.count}.`);
	}
	if (instances.some(el => !el || typeof el.tagName !== 'string')) {
		fail(`detectPageElementInstances("${entry.type}") returned something that is not an element.`);
	}
});
console.log(`PASS: instance enumeration agrees with the inventory count for all ${fixtureResults.length} detected types.`);

// An unknown type id returns an empty array, never throws.
if (detectPageElementInstances(fixtureDom.window.document, 'no-such-type').length !== 0) {
	fail('detectPageElementInstances did not return an empty array for an unknown type id.');
}
console.log('PASS: an unknown walker type id enumerates to an empty array.');

// The walker-only "links" kind enumerates real hyperlinks but must never
// join the inventory: it is not an ELEMENT_TYPE_IDS entry (the Workbench
// table is fixed) and detectPageElements must never report it.
if (ELEMENT_TYPE_IDS.indexOf('links') !== -1) {
	fail("'links' must not be an inventory type – the Workbench ELEMENT_TYPES table is fixed.");
}
if (WALKER_TYPE_IDS.indexOf('links') === -1) {
	fail("WALKER_TYPE_IDS must include the walker-only 'links' kind.");
}
ELEMENT_TYPE_IDS.forEach(type => {
	if (WALKER_TYPE_IDS.indexOf(type) === -1) fail(`WALKER_TYPE_IDS must include every inventory type – missing "${type}".`);
});
const linksDom = new JSDOM(`<!DOCTYPE html><html lang="en-GB"><body>
	<a href="/about">About the service</a>
	<a href="https://example.org/contact">Contact us</a>
	<a>No href – not a hyperlink</a>
	<a href="/hidden" aria-hidden="true">Hidden link</a>
</body></html>`);
const linkInstances = detectPageElementInstances(linksDom.window.document, 'links');
if (linkInstances.length !== 2) {
	fail(`the links walker should enumerate exactly the 2 real hyperlinks – got ${linkInstances.length}.`);
}
if (detectPageElements(linksDom.window.document).some(entry => entry.type === 'links')) {
	fail('detectPageElements must never report the walker-only links kind.');
}
console.log('PASS: the links walker enumerates real hyperlinks only and stays out of the inventory.');

console.log('\nAll element-detect smoke assertions passed.');
process.exit(0);
