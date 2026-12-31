// why-test: security – a local page could redirect or move an unsandboxed browser to an outside page
//
// Starts Chromium with the switches the harness adds when the sandbox is off
// and proves that only this machine's own pages load. The switches are passed
// as the caller's own, so the browser keeps its sandbox wherever it has one.
// The local server also answers on 127.0.0.2 and on any *.localhost name. An
// ordinary browser reaches both, so a refusal there comes from the switches
// and not from a machine with no network.
//
// Run: node tests/js/smoke_chromium_outside_pages.js
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { OUTSIDE_PAGE_BLOCK, evaluate, launchBrowser, waitForReady } = require('./helpers/chromium.js');

const REFUSED = 'net::ERR_NAME_NOT_RESOLVED';
const pause = () => new Promise(resolve => setTimeout(resolve, 50));

async function until(probe, what) {
	const deadline = Date.now() + 10000;
	while (Date.now() < deadline) {
		const value = await probe();
		if (value) return value;
		await pause();
	}
	throw new Error(`Timed out waiting for ${what}`);
}

async function main() {
	const reached = [];
	const answer = (req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		if (url.pathname === '/reached') reached.push(req.headers.host);
		if (url.pathname === '/redirect') {
			res.writeHead(302, { Location: url.searchParams.get('to') });
			res.end();
			return;
		}
		res.writeHead(200, { 'Content-Type': 'text/html' });
		res.end('<!doctype html><title>Local</title><p>Local page</p>');
	};
	const servers = [http.createServer(answer), http.createServer(answer)];
	const listen = (server, port, host) => new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, host, resolve);
	});
	let browser;
	try {
		await listen(servers[0], 0, '127.0.0.1');
		const { port } = servers[0].address();
		await listen(servers[1], port, '127.0.0.2');
		const home = `http://127.0.0.1:${port}/`;
		const outside = {
			'an outside name': 'http://example.test/',
			'a bare number address': `http://${[192, 0, 2, 1].join('.')}/`,
			'a second name for the local server': `http://other.localhost:${port}/reached`,
			'a second number for the local server': `http://127.0.0.2:${port}/reached`,
		};
		browser = await launchBrowser({ url: home, extraArgs: [...OUTSIDE_PAGE_BLOCK] });
		const { cdp } = browser;
		const failed = [];
		cdp.on('Network.loadingFailed', event => { if (event.type === 'Document') failed.push(event.errorText); });
		const openHome = async () => {
			await cdp.send('Page.navigate', { url: home });
			await waitForReady(cdp, `location.href === ${JSON.stringify(home)} && document.title === 'Local'`);
			failed.length = 0;
		};
		await openHome();
		console.log('  PASS a 127.0.0.1 page opens');

		for (const [name, address] of Object.entries(outside)) {
			const to = JSON.stringify(address);
			const redirect = JSON.stringify(`${home}redirect?to=${encodeURIComponent(address)}`);
			const moves = {
				'a redirect': `location.href = ${redirect}`,
				'a page move': `location.href = ${to}`,
				'a frame': `document.body.appendChild(Object.assign(document.createElement('iframe'), { src: ${to} }))`,
			};
			for (const [how, script] of Object.entries(moves)) {
				await openHome();
				await evaluate(cdp, `setTimeout(() => { ${script}; }), true`);
				assert.equal(await until(() => failed[0], `${how} to ${name}`), REFUSED, `${how} to ${name}`);
				console.log(`  PASS ${how} to ${name} fails`);
			}

			await openHome();
			const before = new Set((await browser.listTargets()).map(target => target.id));
			await cdp.send('Runtime.evaluate', { expression: `window.open(${to}), true`, userGesture: true });
			const second = await browser.waitForTarget(target => target.type === 'page' && !before.has(target.id));
			assert.ok(second, `a second page for ${name} was asked for`);
			const secondPage = browser.attach(second);
			await until(() => evaluate(secondPage, 'location.protocol === "chrome-error:"').catch(() => false),
				`the second page at ${name} to fail`);
			console.log(`  PASS a second page at ${name} fails`);
		}
		assert.deepEqual(reached, [], 'no refused address reached the local server');
		await openHome();
		console.log('  PASS the 127.0.0.1 page still opens afterwards');
	} finally {
		browser?.close();
		servers.forEach(server => { server.closeAllConnections(); server.close(); });
	}
	console.log('PASS Outside pages stay closed');
}

main().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
