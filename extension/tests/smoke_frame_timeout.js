// why-test: bug – A frame that stops answering can discard a whole page scan.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

async function run() {
	const { window } = new JSDOM('<main><img src="sample.png"><iframe id="one"></iframe><iframe id="two"></iframe></main>', {
		url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true,
	});
	let listener;
	window.chrome = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { listener = fn; } } } };
	window.ScannerPalette = require('../shared/palette.js');
	window.ScannerDomIdentity = require('../shared/dom-identity.js');
	for (const file of ['vendor/axe.min.js', 'content/content-script.js']) {
		window.eval(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
	}
	const scan = () => new Promise(resolve => listener({ type: 'scanner:run-axe' }, {}, resolve));
	const engine = window.axe.run.bind(window.axe);
	const attempts = [];
	window.axe.run = async (context, options) => {
		attempts.push({ context, options });
		if (attempts.length === 1) throw new Error('Axe in frame timed out: #one');
		return engine(context, { ...options, runOnly: ['frame-tested', 'image-alt'] });
	};
	const result = await scan();
	assert.equal(result.ok, true, result.error);
	assert.equal(attempts.length, 2);
	assert.notEqual(attempts[0].options.iframes, false);
	assert.equal(attempts[1].options.iframes, false);
	assert.deepEqual(attempts[1].context, attempts[0].context);
	assert.ok(result.results.violations.some(rule => rule.id === 'image-alt'));
	const frames = result.results.incomplete.filter(rule => rule.id === 'frame-tested');
	assert.equal(frames.length, 1);
	assert.deepEqual(Array.from(frames[0].nodes, node => node.target[0]), ['#one', '#two']);

	let calls = 0;
	window.axe.run = async () => { calls++; throw new Error('Preload assets timed out.'); };
	assert.equal((await scan()).ok, false);
	assert.equal(calls, 1);
	window.close();
}

run().then(() => {
	console.log('PASS: frame timeout preserves page findings and flags every skipped frame for review');
	process.exit(0);
}).catch(error => { console.error(error); process.exit(1); });
