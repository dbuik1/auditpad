// why-test: bug – a selector that matches two elements puts the highlight on the wrong one.
'use strict';

/* HTML compares some attribute values (type, lang, dir, rel) without regard
   to capitals, and the vendored engine does not when it decides whether a
   selector is unique. A scan's targets have to find the element they name.
   Run with: node extension/tests/smoke_scan_targets.js */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

async function run() {
	const { window } = new JSDOM('<main><p>One <input type="text" title="Named"></p><p>Two <input type="TEXT"></p><img src="a.png"></main>', {
		url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true,
	});
	let listener;
	window.chrome = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { listener = fn; } } } };
	window.ScannerPalette = require('../shared/palette.js');
	window.ScannerDomIdentity = require('../shared/dom-identity.js');
	for (const file of ['vendor/axe.min.js', 'content/content-script.js']) {
		window.eval(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
	}
	const { ok, error, results } = await new Promise(resolve => listener({ type: 'scanner:run-axe' }, {}, resolve));
	assert.equal(ok, true, error);

	const label = results.violations.find(rule => rule.id === 'label');
	assert.equal(label.nodes.length, 1);
	const matches = window.document.querySelectorAll(label.nodes[0].target[0]);
	assert.equal(matches.length, 1, `${label.nodes[0].target[0]} matches ${matches.length} elements`);
	assert.equal(matches[0].getAttribute('type'), 'TEXT');

	// A selector that was already unique is kept, because it is part of the
	// key that carries an auditor's decision to the next scan.
	const image = results.violations.find(rule => rule.id === 'image-alt');
	assert.deepEqual(Array.from(image.nodes[0].target), ['img']);
	assert.equal(JSON.stringify(results).includes('"ancestry"'), false, 'the full paths are not stored with the results');
	window.close();
}

run().then(() => {
	console.log('PASS: every scan target finds the element it names');
	process.exit(0);
}).catch(error => { console.error(error); process.exit(1); });
