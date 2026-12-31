// why-test: bug – An import can finish after the first minute of a confirmation dialog.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

async function run() {
	const { window } = new JSDOM('<html data-a11y-workbench="1"><dialog class="app-confirm-overlay" open></dialog></html>', {
		url: 'https://example.test/', runScripts: 'outside-only',
	});
	let listener;
	window.chrome = { runtime: { onMessage: { addListener(fn) { listener = fn; } } } };
	const timers = new Set();
	window.setTimeout = fn => { timers.add(fn); return fn; };
	window.clearTimeout = fn => timers.delete(fn);
	window.eval(fs.readFileSync(path.join(__dirname, '..', 'content', 'bridge.js'), 'utf8'));
	const replies = [];
	const send = type => listener({ type, payload: {} }, {}, reply => replies.push(reply));
	async function expire() {
		for (const fn of Array.from(timers)) {
			timers.delete(fn);
			fn();
		}
		await Promise.resolve();
	}
	send('bridge:send-export');
	await expire();
	await expire();
	assert.equal(replies.length, 0, 'confirmation is still open');
	window.document.querySelector('dialog').remove();
	const data = { type: 'a11y-workbench-import-result', ok: true, summary: 'sample' };
	window.dispatchEvent(new window.MessageEvent('message', { data, source: window }));
	await Promise.resolve();
	assert.equal(replies.length, 1);
	assert.equal(replies[0].ok, true);
	assert.equal(replies[0].summary, data.summary);
	assert.equal(timers.size, 0);

	send('bridge:send-export');
	await expire();
	assert.equal(replies[1].pending, true);
	send('bridge:request-pages');
	await expire();
	assert.equal(replies[2].ok, false);
	window.close();
}

run().then(() => {
	console.log('PASS: late imports, unconfirmed sends and sample page timeouts stay distinct');
	process.exit(0);
}).catch(error => { console.error(error); process.exit(1); });
