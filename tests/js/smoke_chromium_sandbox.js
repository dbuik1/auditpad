// why-test: security. Test the sandbox decision without starting Chromium.
'use strict';

const assert = require('node:assert/strict');
const { CdpClient, browserSandboxDecision, callerArguments } = require('./helpers/chromium.js');

async function main() {
	const outside = 'https://example.test/';
	const local = 'http://127.0.0.1:8000/';
	const client = {
		sandboxOff: true,
		ws: { send() { assert.fail('An outside navigation reached the browser transport'); } },
	};
	for (const method of ['Page.navigate', 'Target.createTarget']) {
		await assert.rejects(CdpClient.prototype.send.call(client, method, { url: outside }), {
			code: 'CHROMIUM_SANDBOX_REQUIRED',
		});
	}

	const lines = [];
	const warn = line => lines.push(line);
	assert.equal(browserSandboxDecision({ url: local, warn }), false);
	assert.equal(browserSandboxDecision({ url: outside, warn }), false);
	assert.equal(lines.length, 0);
	for (const setup of [{ root: true }, { container: true }, { refused: true }, { requested: true }]) {
		assert.equal(browserSandboxDecision({ url: local, ...setup, warn }), true);
		assert.throws(() => browserSandboxDecision({ url: outside, ...setup, warn }));
	}
	assert.equal(lines.length, 4);
	for (const line of lines) assert.ok(line && !line.includes('\n'), 'one line per unsandboxed start');
	assert.equal(new Set(lines).size, 4, 'each reason is identified');

	// Chromium keeps the last of two switches with one name.
	const extraArgs = ['--host-resolver-rules=MAP * 127.0.0.1', '--proxy-server=example.test'];
	assert.deepEqual(callerArguments({ sandboxOff: false, requested: false, extraArgs }), extraArgs);
	for (const requested of [false, true]) {
		const args = callerArguments({ sandboxOff: true, requested, extraArgs });
		assert.deepEqual(args.slice(-2), ['--no-proxy-server',
			'--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1']);
		assert.equal(args.includes('--no-sandbox'), !requested);
	}

	console.log('PASS Chromium sandbox decisions');
}

main().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
