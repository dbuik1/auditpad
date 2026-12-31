// Shared Chromium/CDP harness for real-browser smokes.
//
// Product accessibility gates
// (computed text size and reflow, media emulation, contrast, offline
// capability) all need a real engine rather than jsdom. This
// module owns browser discovery, launch and the minimal CDP client so each
// smoke only has to describe what it measures.
//
// No npm dependency is taken deliberately: the direct smoke suite must stay
// reproducible without undeclared local packages, so this speaks raw CDP over
// the browser's own debugging endpoint using Node's built-in WebSocket.
'use strict';

const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { npmInvocation } = require('../../../tools/npm-command');

// A11Y_SMOKE_BROWSER names a specific binary and wins over discovery; it is
// the only way a smoke runs in Edge or branded Chrome. CI sets it to a Chrome
// for Testing install. Discovery itself finds test builds only (Playwright's
// Chromium, then a system Chromium): Edge and everyday Chrome can sign a
// fresh profile in to the machine owner's account, and branded Chrome 137+
// ignores --load-extension anyway. With none found, the run installs
// Playwright's Chromium or stops with NO_BROWSER_MESSAGE.
const NO_BROWSER_MESSAGE = 'No test Chromium or Chrome for Testing build was found. Set A11Y_SMOKE_BROWSER to one, or install Playwright\'s Chromium';
const BROWSER_CANDIDATES = [
	process.env.A11Y_SMOKE_BROWSER || '',
	'/usr/bin/chromium',
	'/usr/bin/chromium-browser',
	'/opt/pw-browsers/chromium',
];

// The Playwright release whose Chromium is installed where a machine has no
// browser of its own: a release pins one Chromium build, so this is a
// pinned supply-chain input like the Chrome for Testing build CI installs.
// docs/DEPENDENCIES.md inventories it; move both together.
const PLAYWRIGHT_VERSION = '1.64.1';

// Playwright keeps its browsers under PLAYWRIGHT_BROWSERS_PATH when that is
// set (a kit runner's check lane sets it to a folder that outlives each
// check), else in a per-user cache folder.
function playwrightBrowsersDir() {
	const named = process.env.PLAYWRIGHT_BROWSERS_PATH;
	if (named && named !== '0') return named;
	if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright');
	if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
	return path.join(os.homedir(), '.cache', 'ms-playwright');
}

// Every Chromium binary Playwright has installed on Linux or Windows,
// newest build first. A macOS build sits inside an application bundle,
// which the neutral-content scan reads as a host name, so a Mac names
// its browser with A11Y_SMOKE_BROWSER, as it does for any other.
function playwrightChromiums() {
	const dir = playwrightBrowsersDir();
	let builds;
	try { builds = fs.readdirSync(dir).filter(name => /^chromium-\d+$/.test(name)); }
	catch { return []; }
	const binaries = [];
	for (const build of builds.sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))) {
		let layouts = [];
		try { layouts = fs.readdirSync(path.join(dir, build)); } catch { continue; }
		for (const layout of layouts) {
			const binary = layout.startsWith('chrome-win') ? path.join(dir, build, layout, 'chrome.exe')
				: layout.startsWith('chrome-linux') ? path.join(dir, build, layout, 'chrome') : '';
			if (binary && fs.existsSync(binary)) binaries.push(binary);
		}
	}
	return binaries;
}

// Installs the pinned Playwright release's Chromium through npm, the way
// the full check does on a machine without a browser. Returns the exit
// code and the last of the output, for the caller to report.
function installPlaywrightChromium() {
	const invocation = npmInvocation(['exec', '--yes', '--', `playwright@${PLAYWRIGHT_VERSION}`, 'install', 'chromium']);
	const result = spawnSync(invocation.command, invocation.args, {
		shell: invocation.shell, encoding: 'utf8', timeout: 15 * 60 * 1000,
	});
	const output = `${result.stdout || ''}${result.stderr || ''}`;
	return { code: result.status === null ? 1 : result.status, output: output.trim().split('\n').slice(-8).join('\n') };
}

// Blocking remote font hosts
// keeps every browser smoke hermetic offline instead of hanging on the request.
const REMOTE_FONT_HOSTS = ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*'];

function getFreePort() {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
		server.on('error', reject);
	});
}

function requestJson(url, options = {}) {
	return new Promise((resolve, reject) => {
		const req = http.request(url, options, res => {
			let body = '';
			res.setEncoding('utf8');
			res.on('data', chunk => { body += chunk; });
			res.on('end', () => {
				if (res.statusCode < 200 || res.statusCode >= 300) {
					reject(new Error(`${options.method || 'GET'} ${url} returned ${res.statusCode}: ${body}`));
					return;
				}
				try { resolve(JSON.parse(body)); }
				catch (e) { reject(e); }
			});
		});
		req.on('error', reject);
		req.end();
	});
}

async function waitForJson(url, timeoutMs = 10000) {
	const start = Date.now();
	let lastError = null;
	while (Date.now() - start < timeoutMs) {
		try { return await requestJson(url); }
		catch (e) {
			lastError = e;
			await new Promise(resolve => setTimeout(resolve, 100));
		}
	}
	throw lastError || new Error(`Timed out waiting for ${url}`);
}

// A browser can answer on its debugging port before its first tab exists, so
// the target list is asked again until it holds a page. The page showing
// `url` is preferred. A list that never gains a page yields its first target,
// and one that stays empty is an error.
async function waitForPageTarget(listTargets, url, { timeoutMs = 10000, intervalMs = 100 } = {}) {
	const start = Date.now();
	let targets = [];
	let listError = null;
	do {
		try { targets = await listTargets(); listError = null; } catch (e) { targets = []; listError = e; }
		const pages = targets.filter(target => target.type === 'page');
		if (pages.length) return pages.find(target => url && target.url === url) || pages[0];
		await new Promise(resolve => setTimeout(resolve, intervalMs));
	} while (Date.now() - start < timeoutMs);
	if (targets.length) return targets[0];
	throw listError || new Error('The browser listed no page target to drive');
}

class CdpClient {
	constructor(wsUrl, sandboxOff = false) {
		this.sandboxOff = sandboxOff;
		this.nextId = 1;
		this.pending = new Map();
		this.ws = new WebSocket(wsUrl);
		this.ready = new Promise((resolve, reject) => {
			this.ws.addEventListener('open', resolve, { once: true });
			this.ws.addEventListener('error', reject, { once: true });
		});
		this.listeners = new Map();
		this.ws.addEventListener('message', event => {
			const msg = JSON.parse(event.data);
			// A message with no id is an event rather than a response; a smoke
			// subscribes with on() when it has to answer one (a modal dialog
			// blocks every later command until something dismisses it).
			if (!msg.id) {
				(this.listeners.get(msg.method) || []).forEach(handler => handler(msg.params || {}));
				return;
			}
			if (!this.pending.has(msg.id)) return;
			const { resolve, reject } = this.pending.get(msg.id);
			this.pending.delete(msg.id);
			if (msg.error) reject(new Error(`${msg.error.message}: ${msg.error.data || ''}`));
			else resolve(msg.result || {});
		});
	}
	// A command that never comes back would stall the whole smoke silently:
	// a blocked renderer or a modal dialog leaves the response outstanding and
	// nothing times out. Fail the command instead, naming the method, so a
	// stall is reported as a failure rather than an unexplained hang.
	async send(method, params = {}, timeoutMs = 60000) {
		if (this.sandboxOff && (method === 'Page.navigate' || method === 'Target.createTarget')) {
			assertSandboxPage(params.url);
		}
		await this.ready;
		const id = this.nextId++;
		this.ws.send(JSON.stringify({ id, method, params }));
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`${method} did not respond within ${timeoutMs}ms`));
			}, timeoutMs);
			const settle = fn => value => { clearTimeout(timer); fn(value); };
			this.pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
		});
	}
	on(method, handler) {
		if (!this.listeners.has(method)) this.listeners.set(method, []);
		this.listeners.get(method).push(handler);
	}
	close() {
		try { this.ws.close(); } catch (e) {}
	}
}

function fileUrl(filePath) {
	const posixPath = filePath.replace(/\\/g, '/');
	return posixPath.startsWith('/') ? `file://${posixPath}` : `file:///${posixPath}`;
}

// A page expression for the text of the stored audit, or of its backup when
// that key is named, or '' when none is stored.
// The Workbench keeps it in IndexedDB where the browser allows it and in
// localStorage otherwise, so the database is read first.
const storedAuditScript = (key = 'a11yAuditData') => `new Promise(resolve => {
	const fallback = () => resolve(localStorage.getItem(${JSON.stringify(key)}) || '');
	let request;
	try { request = indexedDB.open('a11yAudit'); } catch (e) { fallback(); return; }
	request.onerror = fallback;
	request.onsuccess = () => {
		const db = request.result;
		if (!db.objectStoreNames.contains('kv')) { db.close(); fallback(); return; }
		const get = db.transaction('kv').objectStore('kv').get(${JSON.stringify(key)});
		get.onsuccess = () => { db.close(); if (typeof get.result === 'string') resolve(get.result); else fallback(); };
		get.onerror = () => { db.close(); fallback(); };
	};
})`;
const STORED_AUDIT_SCRIPT = storedAuditScript();

async function evaluate(cdp, expression, timeoutMs) {
	const result = await cdp.send('Runtime.evaluate', {
		expression,
		awaitPromise: true,
		returnByValue: true,
	}, timeoutMs);
	if (result.exceptionDetails) {
		throw new Error(result.exceptionDetails.text || 'Runtime.evaluate failed');
	}
	return result.result?.value;
}

function runsAsRoot() {
	return typeof process.getuid === 'function' && process.getuid() === 0;
}

// Podman writes /run/.containerenv and Docker /.dockerenv into every container.
function inContainer() {
	return fs.existsSync('/run/.containerenv') || fs.existsSync('/.dockerenv');
}

function assertSandboxPage(url) {
	if (!url) return;
	const page = new URL(url);
	const loopback = page.hostname === 'localhost' || page.hostname === '[::1]'
		|| /^127\.\d+\.\d+\.\d+$/.test(page.hostname);
	const localFile = page.protocol === 'file:' && !page.hostname;
	const localPage = page.href === 'about:blank' || localFile
		|| ['chrome:', 'chrome-extension:', 'data:'].includes(page.protocol)
		|| (loopback && ['http:', 'https:'].includes(page.protocol));
	if (!localPage) {
		const error = new Error('Chromium requires its sandbox to open a page outside this test machine.');
		error.code = 'CHROMIUM_SANDBOX_REQUIRED';
		throw error;
	}
}

function browserSandboxDecision({ url, root, container, refused, requested, warn = console.warn }) {
	const reasons = [
		[root, 'the browser is running as root'],
		[container, 'the browser is running in a container'],
		[refused, 'Chromium reported no usable sandbox'],
		[requested, 'the test requested it'],
	];
	const reason = reasons.find(([applies]) => applies)?.[1];
	if (!reason) return false;
	assertSandboxPage(url);
	warn(`Chromium sandbox is off because ${reason}.`);
	return true;
}

// The address check covers only what a test asks for. A redirect, a link, a
// frame or a page's own move never passes through it, so an unsandboxed
// browser also starts with no way to find any host but this machine.
const OUTSIDE_PAGE_BLOCK = Object.freeze([
	'--no-proxy-server',
	'--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
]);

// Chromium keeps the last of two switches with one name, so the block comes
// after the caller's own.
function callerArguments({ sandboxOff, requested, extraArgs }) {
	return [
		...(sandboxOff && !requested ? ['--no-sandbox'] : []),
		...extraArgs,
		...(sandboxOff ? OUTSIDE_PAGE_BLOCK : []),
	];
}

function findBrowsers() {
	const [named, ...standard] = BROWSER_CANDIDATES;
	return [named, ...playwrightChromiums(), ...standard].filter(candidate => candidate && fs.existsSync(candidate));
}

/**
 * Launch a headless Chromium-family browser and attach a CDP client to its page
 * target. Returns { cdp, close, port, listTargets, waitForTarget, attach,
 * automationScript }.
 * Throws if no candidate browser is installed — callers should treat that as an
 * environmental skip, not a product regression.
 *
 * `extraArgs` adds command-line switches the caller needs (loading an unpacked
 * extension, for instance). `listTargets`/`waitForTarget`/`attach` reach the
 * targets that are not the page: an extension's service worker, and the
 * out-of-process frames a cross-origin iframe gets, neither of which the page
 * target's CDP session can see. `automationScript` is the identifier of the
 * script that marks the tab as automated; removing it with
 * Page.removeScriptToEvaluateOnNewDocument makes the next load a person's.
 */
async function launchBrowser({ url, profilePrefix = 'fettle-smoke-', extraArgs = [] } = {}) {
	const browserPaths = findBrowsers();
	if (!browserPaths.length) {
		throw new Error(NO_BROWSER_MESSAGE);
	}

	let browser = null;
	let userDataDir = '';
	let port = 0;
	let lastWords = '';
	const root = runsAsRoot();
	const container = inContainer();
	const requested = extraArgs.some(arg => arg.split('=', 1)[0] === '--no-sandbox');
	let refused = false;
	let sandboxOff = false;
	const attempts = browserPaths.slice();
	while (attempts.length && !browser) {
		const browserPath = attempts.shift();
		sandboxOff = browserSandboxDecision({ url, root, container, refused, requested });

		port = await getFreePort();
		userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), profilePrefix));
		const launchArgs = [
			`--remote-debugging-port=${port}`,
			`--user-data-dir=${userDataDir}`,
			'--headless=new',
			'--disable-gpu',
			'--disable-crash-reporter',
			'--no-first-run',
			'--no-default-browser-check',
		];
		// A container's /dev/shm is 64 MB by default; Chromium fills it, its renderer dies and
		// every CDP call after that waits out its timeout. /tmp has the room.
		if (container) launchArgs.push('--disable-dev-shm-usage');
		launchArgs.push(...callerArguments({ sandboxOff, requested, extraArgs }));
		// The page is reached by a navigation once the client is attached, never
		// from the command line: a loopback address given there can sit
		// uncommitted for as long as the smoke runs on some hosts, while a
		// navigation commits at once.
		launchArgs.push('about:blank');
		const spawnOptions = { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true };
		if (process.platform !== 'win32') {
			spawnOptions.env = Object.assign({}, process.env, {
				XDG_CONFIG_HOME: path.join(userDataDir, 'xdg-config'),
				XDG_CACHE_HOME: path.join(userDataDir, 'xdg-cache'),
			});
		}
		browser = spawn(browserPath, launchArgs, spawnOptions);
		// Only the tail of stderr is kept, and a fatal error's stack trace is longer than that
		// tail, so the refusal and the fatal line are caught as the output arrives.
		let said = '';
		let fatal = '';
		let sandboxRefused = false;
		browser.stderr.on('data', chunk => {
			const text = said + chunk;
			if (/No usable sandbox/.test(text)) sandboxRefused = true;
			if (!fatal) fatal = (text.match(/^.*:FATAL:.*$/m) || [''])[0].slice(0, 300);
			said = text.slice(-1500);
		});
		try {
			await waitForJson(`http://127.0.0.1:${port}/json/version`, 5000);
			browser.stderr.removeAllListeners('data');
			browser.stderr.on('data', c => process.stderr.write(c));
			break;
		} catch (e) {
			const tail = said.trim().split('\n').slice(-6).join('\n');
			lastWords = `${browserPath}: ${[fatal, tail].filter(Boolean).join('\n') || 'no output'}`;
			try { browser.kill(); } catch (err) {}
			try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (err) {}
			browser = null;
			userDataDir = '';
			if (!sandboxOff && sandboxRefused) {
				refused = true;
				attempts.unshift(browserPath);
			}
		}
	}
	if (!browser) {
		throw new Error(`Installed browser candidates did not expose a debugging endpoint\n${lastWords}`);
	}

	const close = () => {
		try { browser?.kill(); } catch (e) {}
		try { if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
	};
	process.on('exit', close);

	const target = await waitForPageTarget(() => requestJson(`http://127.0.0.1:${port}/json`), url);
	const cdp = new CdpClient(target.webSocketDebuggerUrl, sandboxOff);
	await cdp.send('Page.enable');
	await cdp.send('Runtime.enable');
	await cdp.send('Network.enable');
	// A headless tab reached by navigation holds no window focus, so focus
	// events never fire in it and a check of what appears on focus reads as
	// nothing; emulated focus makes the page behave as the front window.
	await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
	// The tab reports itself as driven by automation, as a WebDriver or
	// Playwright tab does, so the Workbench opens the page asked for rather
	// than starting its tutorial on a first visit. A smoke that proves the
	// first visit removes this script for its own tab. A script sets the flag
	// rather than Emulation.setAutomationOverride, which also draws the
	// "controlled by automated test software" bar: that bar takes 57 CSS
	// pixels off the viewport's height, enough to put the default window
	// under the Scanner card's (max-height: 360px) compact layout.
	const { identifier: automationScript } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
		source: "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => true, configurable: true });",
	});
	await cdp.send('Network.setBlockedURLs', { urls: REMOTE_FONT_HOSTS });
	// A browser can open its own page in the first tab even with first-run
	// switched off (Edge's sync consent, for one), so the tab driven is sent
	// to the requested address whenever it is showing anything else. An
	// evaluate sent while the tab still holds its initial empty document dies
	// with "Execution context was destroyed" when the real document commits,
	// so the launch waits for that document. A smoke that asks for
	// about:blank navigates itself and waits in its own way.
	if (url && url !== 'about:blank') {
		if (target.url !== url) await cdp.send('Page.navigate', { url });
		await waitForDocumentReady(cdp);
	}

	const extraClients = [];
	const listTargets = () => requestJson(`http://127.0.0.1:${port}/json`);
	/** Poll the target list until `predicate` matches one, or time out. */
	async function waitForTarget(predicate, timeoutMs = 20000) {
		const start = Date.now();
		while (Date.now() - start < timeoutMs) {
			const found = (await listTargets()).find(predicate);
			if (found) return found;
			await new Promise(resolve => setTimeout(resolve, 150));
		}
		return null;
	}
	/** A CDP client for a target other than the page. Closed with the browser. */
	function attach(other) {
		const client = new CdpClient(other.webSocketDebuggerUrl, sandboxOff);
		extraClients.push(client);
		return client;
	}

	return {
		cdp,
		port,
		listTargets,
		waitForTarget,
		attach,
		automationScript,
		close: () => {
			extraClients.forEach(client => client.close());
			cdp.close();
			close();
		},
	};
}

/** Resize the emulated viewport. `zoom` maps to deviceScaleFactor, so a 320 CSS
 *  pixel width at zoom 4 is the 400% reflow condition WCAG 1.4.10 describes. */
async function setViewport(cdp, { cssWidth, cssHeight = 900, zoom = 1 }) {
	await cdp.send('Emulation.setDeviceMetricsOverride', {
		width: cssWidth,
		height: cssHeight,
		deviceScaleFactor: zoom,
		mobile: false,
	});
	await waitForReady(cdp, `window.innerWidth === ${cssWidth} && window.innerHeight === ${cssHeight}`);
}

// Resolves once the tab holds a parsed document other than the initial
// empty one (which already calls itself complete), trying again where the
// context an evaluate ran in was replaced by the document committing.
async function waitForDocumentReady(cdp, timeoutMs = 15000) {
	const start = Date.now();
	let lastError = null;
	while (Date.now() - start < timeoutMs) {
		try {
			const [href, state] = await evaluate(cdp, '[location.href, document.readyState]');
			if (href !== 'about:blank' && (state === 'interactive' || state === 'complete')) return;
		} catch (e) {
			if (!/Execution context was destroyed|Cannot find context/.test(e.message)) throw e;
			lastError = e;
		}
		await new Promise(resolve => setTimeout(resolve, 100));
	}
	throw lastError || new Error('The page did not finish loading within the time allowed');
}

/** Wait two animation frames so layout and any rAF-driven refresh have run. */
async function settle(cdp, timeoutMs) {
	await evaluate(cdp, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))', timeoutMs);
}

async function waitForReady(cdp, readyExpression, timeoutMs = 15000, label = readyExpression) {
	const deadline = Date.now() + timeoutMs;
	const remaining = () => deadline - Date.now();
	while (remaining() > 0) {
		try {
			if (await evaluate(cdp, readyExpression, remaining())) {
				if (remaining() <= 0) break;
				await settle(cdp, remaining());
				if (remaining() > 0) return;
				break;
			}
		} catch (error) {
			// A reload can replace the document during either probe.
			if (/Runtime.evaluate did not respond/.test(error.message)) break;
			if (!/Inspected target navigated or closed|Execution context was destroyed|Cannot find context/i.test(error.message)) throw error;
		}
		await new Promise(resolve => setTimeout(resolve, Math.min(100, remaining())));
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

/**
 * Mark the document on show. A navigation or reload starts after the command
 * that causes it returns, so a ready expression that holds on the old page
 * would pass too early. The marker exists only on the old document;
 * waitForNewDocument requires its absence. Call this before the click, key
 * press or navigation that replaces the page.
 */
async function markDocument(cdp) {
	await evaluate(cdp, 'window.__previousDocument = true');
}

/** waitForReady for a page that markDocument marked before it was replaced. */
function waitForNewDocument(cdp, readyExpression, timeoutMs, label) {
	return waitForReady(cdp, `!window.__previousDocument && (${readyExpression})`, timeoutMs, label);
}

/**
 * Open `url` with storage already written, and return once the new document
 * satisfies `readyExpression`.
 *
 * The seed has to be written by the new document before any of its scripts run.
 * Written from the document being replaced, a write can be lost: the new
 * document starts with the storage it had before the write arrived, and the
 * app opens on empty state. The seed is registered only for this navigation,
 * so a later reload in the same smoke does not rewrite storage.
 */
async function navigateSeeded(cdp, url, seedSource, readyExpression) {
	await cdp.send('Page.enable');
	const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: seedSource });
	try {
		await markDocument(cdp);
		await cdp.send('Page.navigate', { url });
		await waitForNewDocument(cdp, readyExpression);
	} finally {
		await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
	}
}

/**
 * Wait until an extension service worker has run its script.
 *
 * The worker's target, and its execution context, are listed before the
 * worker script has started: an evaluation sent then sees a `chrome` object
 * with no extension bindings (`chrome.storage` undefined) and none of the
 * script's globals, and one can stall without answering. `readyExpression`
 * should name a function the worker script declares: declarations are
 * hoisted and the script runs to completion before the worker takes another
 * evaluation, so seeing one means every top-level statement has run. Each
 * probe has its own short timeout so a stalled one is retried rather than
 * holding the smoke for the default command timeout.
 */
async function waitForWorkerReady(client, readyExpression, timeoutMs = 30000) {
	const start = Date.now();
	let lastState = 'no probe answered';
	while (Date.now() - start < timeoutMs) {
		try {
			if (await evaluate(client, readyExpression, 2000)) return;
			lastState = 'the ready expression was false';
		} catch (e) {
			lastState = e.message;
		}
		await new Promise(resolve => setTimeout(resolve, 100));
	}
	throw new Error(`The extension service worker was not ready within ${timeoutMs}ms (${lastState}): ${readyExpression}`);
}

module.exports = {
	BROWSER_CANDIDATES,
	NO_BROWSER_MESSAGE,
	OUTSIDE_PAGE_BLOCK,
	PLAYWRIGHT_VERSION,
	STORED_AUDIT_SCRIPT,
	storedAuditScript,
	CdpClient,
	browserSandboxDecision,
	callerArguments,
	evaluate,
	fileUrl,
	findBrowsers,
	installPlaywrightChromium,
	launchBrowser,
	markDocument,
	navigateSeeded,
	setViewport,
	settle,
	waitForNewDocument,
	waitForPageTarget,
	waitForReady,
	waitForWorkerReady,
};
