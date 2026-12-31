'use strict';

const http = require('node:http');
const path = require('node:path');
const { evaluate, launchBrowser, waitForReady, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension, until } = require('./helpers/browser-smoke.js');
const copy = require('../shared/copy.js');

const extension = path.join(__dirname, '..');
const host = 'document.getElementById("__a11y-scanner-card")';

async function shadowControl(cdp, selector) {
	await cdp.send('DOM.enable');
	const { nodes } = await cdp.send('DOM.getFlattenedDocument', { depth: -1, pierce: true });
	const node = nodes.find(selector);
	if (!node) throw new Error('Card control was missing');
	return (await cdp.send('DOM.resolveNode', { nodeId: node.nodeId })).object.objectId;
}

async function statusText(cdp) {
	const { nodes } = await cdp.send('DOM.getFlattenedDocument', { depth: -1, pierce: true });
	return nodes.filter(node => node.nodeType === 3).map(node => node.nodeValue);
}

async function press(cdp, verb) {
	const objectId = await shadowControl(cdp, node => node.attributes?.some((attr, i) => attr === 'data-verb' && node.attributes[i + 1] === verb));
	await cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: 'function () { this.focus(); this.click(); }' });
}

async function main() {
	const server = http.createServer((request, response) => {
		response.setHeader('Content-Type', 'text/html');
		response.end('<!doctype html><html lang="en"><title>Practice</title><main><button id="page-button">Example</button></main></html>');
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const url = `http://127.0.0.1:${server.address().port}/`;
	let browser;
	try {
		browser = await launchBrowser({ url, profilePrefix: 'fettle-card-opt-in-', extraArgs: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
		let target = await browser.waitForTarget(t => t.type === 'service_worker' && t.url.endsWith('background/service-worker.js'), 90000);
		if (!target) {
			const missing = await missingExtension(browser, extension);
			if (missing.skip) { console.log(`SKIP: ${missing.message}`); return; }
			throw new Error(missing.message);
		}
		let worker = browser.attach(target);
		const page = browser.cdp;
		await worker.send('Runtime.enable');
		await page.send('DOM.enable');
		await waitForWorkerReady(worker, 'typeof maybeShowCard === "function" && !!chrome.storage');
		const run = expression => evaluate(worker, expression);
		const show = () => run('maybeShowCard().then(() => true)');
		const settings = value => run(`chrome.storage.local.set({ panelSettings: ${JSON.stringify({ panelView: 'guided', ...value })} }).then(() => true)`);
		const assert = (condition, message) => { if (!condition) throw new Error(message); console.log(`PASS: ${message}`); };
		await run('chrome.storage.local.set({ session: { guided: { planIndex: 4, answers: {} } } }).then(() => true)');
		await settings({});
		await show();
		assert(await evaluate(page, `!${host}`), 'an in-progress session with the panel closed has no card by default');

		await settings({ pageCard: true });
		await show();
		assert(await evaluate(page, `!${host}`), 'an older stored opt-in has no effect');

		await settings({ experimentalPageCard: true });
		await show();
		await waitForReady(page, `!!${host}`);
		const otherUrl = `${url}?other-window`;
		const otherWindowId = await run(`chrome.windows.create({ url: ${JSON.stringify(otherUrl)}, focused: true }).then(window => window.id)`);
		const otherTarget = await browser.waitForTarget(t => t.type === 'page' && t.url === otherUrl, 15000);
		if (!otherTarget) throw new Error('The second sample window did not open');
		const other = browser.attach(otherTarget);
		await other.send('DOM.enable');
		assert(await until(() => evaluate(other, `document.readyState === 'complete'`), 15000), 'the sample page loaded in the second window');
		// Headless Chromium can keep its first window selected. Use the real
		// renderer to leave a card on the second tab independently of focus.
		const secondCard = await run(`(async () => {
			const [tab] = await chrome.tabs.query({ windowId: ${otherWindowId}, active: true });
			await ensureCardScript(tab.id);
			return renderCard(tab.id, 'card:show', nextCardRenderSeq(), await getSession(), await panelSettingsSnapshot());
		})()`);
		assert(secondCard, 'a card can be left in a second window');
		assert(await until(() => evaluate(other, `!!${host}`), 5000), 'the second card is visible');
		await other.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
		const offControl = await shadowControl(other, node => node.attributes?.includes('turn-off-card'));
		const { result: { value: accessibleControl } } = await other.send('Runtime.callFunctionOn', {
			objectId: offControl, returnByValue: true,
			functionDeclaration: `function () {
				const rect = this.getBoundingClientRect();
				return this.tagName === 'BUTTON' && rect.width >= 24 && rect.height >= 24
					&& getComputedStyle(this).borderTopColor !== getComputedStyle(this).backgroundColor;
			}`,
		});
		assert(accessibleControl, 'Turn off card is a visible button with a 24 px target in forced colours');
		await page.send('Page.bringToFront');
		await evaluate(page, 'document.getElementById("page-button").focus()');
		await press(page, 'shrink-card');
		worker.close();
		assert(await until(async () => !(await browser.listTargets()).some(entry => entry.id === target.id), 50000), 'the worker becomes idle while the pill stays open');
		await press(page, 'turn-off-card');
		await waitForReady(page, `!${host}`);
		assert(await until(() => evaluate(other, `!${host}`), 5000), 'the card is removed in a second window');
		assert(await evaluate(page, 'document.activeElement.id === "page-button"'), 'the pill can turn off the card and return focus to the page');
		const message = copy.text('card.turnedOff');
		assert(await until(async () => (await statusText(page)).filter(text => text === message).length === 1, 3000), 'the initiating page announces the confirmation once');
		assert(!(await statusText(other)).includes(message), 'the other window stays silent');
		const workerUrl = target.url;
		target = await browser.waitForTarget(t => t.type === 'service_worker' && t.url === workerUrl, 10000);
		if (!target) throw new Error('Turning off the card did not wake the worker');
		worker = browser.attach(target);
		await worker.send('Runtime.enable');
		await waitForWorkerReady(worker, 'chrome.storage.local.get("panelSettings").then(({ panelSettings }) => panelSettings.experimentalPageCard === false)');
		await run(`chrome.windows.remove(${otherWindowId}).then(() => true)`);
		await show();
		await run('getSession().then(updateCard).then(() => true)');
		await run('handleGuidedFocusCard().then(() => true)');
		assert(await evaluate(page, `!${host}`), 'show, session update and focus keep the card away once turned off');
		assert(await until(async () => (await statusText(page)).includes(copy.text('card.focusOff')), 3000), 'focus explains where to turn the card on');
		for (const answer of ['yes', 'no']) {
			const question = await run(`getSession().then(async session => {
				const plan = ScannerGuided.buildGuidedPlan(session);
				session.guided.planIndex = plan.findIndex(step => step.kind === 'check');
				session.guided.answers = {};
				await setSession(session);
				return plan[session.guided.planIndex].questionId;
			})`);
			await run(`handleGuidedAnswerCommand(${JSON.stringify(answer)}).then(() => true)`);
			const stored = await run(`getSession().then(session => session.guided.answers[${JSON.stringify(question)}].answer)`);
			assert(stored === answer && await evaluate(page, `!${host}`), `the global ${answer} command saves the answer with the panel and card closed`);
		}
		await page.send('Page.navigate', { url: `${url}?next` });
		await waitForReady(page, `location.search === '?next' && document.readyState === 'complete'`);
		await show();
		assert(await evaluate(page, `!${host}`), 'navigation leaves the card off');

		await settings({ experimentalPageCard: true, cardStyle: 'full' });
		await show();
		await waitForReady(page, `!!${host}`);
		await settings({ experimentalPageCard: false });
		await waitForReady(page, `!${host}`);
		console.log('PASS: switching the preference off removes a showing full card');

		await settings({ experimentalPageCard: true });
		await show();
		await waitForReady(page, `!!${host}`);
		// With Developer mode off, Chromium can keep an unpacked extension
		// switched off after it reloads.
		const { targetId: managerId } = await page.send('Target.createTarget', { url: 'chrome://extensions/' });
		const managerTarget = await browser.waitForTarget(t => t.id === managerId, 10000);
		if (!managerTarget) throw new Error('The browser’s Extensions page did not open');
		const manager = browser.attach(managerTarget);
		await waitForReady(manager, 'typeof chrome.developerPrivate?.updateProfileConfiguration === "function"');
		await evaluate(manager, 'chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }).then(() => true)');
		await run('setTimeout(() => chrome.runtime.reload(), 50); true');
		worker.close();
		assert(await until(async () => !(await browser.listTargets()).some(entry => entry.id === target.id), 15000), 'reloading the extension invalidates the original worker');
		const oldId = target.id;
		target = await browser.waitForTarget(t => t.type === 'service_worker' && t.url === workerUrl && t.id !== oldId, 30000);
		if (!target) throw new Error('Chromium kept the extension switched off after it reloaded, so its clean-up never started');
		assert(await until(() => evaluate(page, `!${host}`), 10000), 'the reloaded extension takes away the card its old scripts left behind');
	} finally {
		try { if (browser) await browser.close(); }
		finally { server.close(); }
	}
}

main().then(() => process.exit(0), error => { console.error(`FAIL: ${error.stack}`); process.exit(1); });
