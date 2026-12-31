/* The Workbench's Content Security Policy, in index.html's meta tag, holds
   in a real browser with nothing the Workbench does refused.

   Run: node tests/js/smoke_content_security_policy.js

   What it asserts:
   - index.html carries the policy before any script; scripts run only from
     the page's own folder, plus each inline script by its hash, and every
     inline script index.html carries is listed by its current hash; no
     element carries an inline event handler;
   - on a served origin and from a file:// copy, with no policy violation
     reported: the Workbench boots, the bundled fonts load, the tutorial
     starts, moves on a step and is left, an audit carrying a WebP
     screenshot imports, the Word report (converting that screenshot) and
     the Word statement are written, and the AI client reaches a
     configured http address on another origin and is let through to an
     https one;
   - through tools/dev_server.py, the development configuration, served as
     a same-origin script, runs under the policy, and AI calls through the
     server's forwarding route reach the service, with no violation;
   - the policy is in force: an inline script with no matching hash is
     refused and reported, so the absence of reports above is not an
     absence of enforcement.

   Environmental note: needs a local Edge/Chrome/Chromium build; fails with
   its remedy rather than skipping. */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, waitForNewDocument } = require('./helpers/chromium');

const ROOT = path.join(__dirname, '..', '..');
const INDEX = path.join(ROOT, 'index.html');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json');
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const { openFileScript } = require('./helpers/open-file');
const { openSettingsPageScript } = require('./helpers/settings-pages');
const COPY = WorkbenchGenerate.COPY;

const VERSION_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).reportVersion;
// The done line may add the version the report issued, and nothing else, for nothing to be left out.
function saysOnlyDone(status) {
	if (status === COPY.statusDone) return true;
	const [before, after] = VERSION_COPY.issued('\u0000').split('\u0000');
	const rest = status.startsWith(`${COPY.statusDone} ${before}`) ? status.slice(COPY.statusDone.length + 1 + before.length) : null;
	return rest !== null && rest.endsWith(after) && rest.length > after.length && !rest.slice(0, rest.length - after.length).includes(' ');
}
const MENU = WorkbenchGenerate.MENU_BUTTON_ID;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

// ---- the policy as written ---------------------------------------------------

const markup = fs.readFileSync(INDEX, 'utf8');
const live = markup.replace(/<!--[\s\S]*?-->/g, '');
const meta = live.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
const policy = meta ? meta[1] : '';
const directives = Object.fromEntries(policy.split(';').map(part => part.trim().split(/\s+/)).filter(part => part[0]).map(([name, ...values]) => [name, values]));
const firstScript = live.search(/<script[\s>]/i);
check('index.html carries a Content Security Policy before any script', !!meta && meta.index < firstScript);
const scriptSources = directives['script-src'] || [];
check('scripts run only from the page\'s own folder, or inline by hash',
	scriptSources[0] === "'self'" && scriptSources.slice(1).every(value => /^'sha256-[A-Za-z0-9+/]+=*'$/.test(value))
	&& !scriptSources.includes("'unsafe-inline'") && !scriptSources.includes("'unsafe-eval'"), scriptSources.join(' '));
const inline = Array.from(live.matchAll(/<script>([\s\S]*?)<\/script>/g)).map(match => `'sha256-${crypto.createHash('sha256').update(match[1], 'utf8').digest('base64')}'`);
check('every inline script in index.html is allowed by its current hash',
	inline.length > 0 && inline.every(hash => scriptSources.includes(hash)) && scriptSources.length === inline.length + 1,
	`inline ${inline.join(' ')} / policy ${scriptSources.join(' ')}`);
check('no element in index.html carries an inline event handler', !/<[a-z][^>]*\son[a-z]+\s*=/i.test(live));
check('plugins and base addresses are switched off',
	(directives['object-src'] || []).join(' ') === "'none'" && (directives['base-uri'] || []).join(' ') === "'none'");
check('AI calls may reach any http or https address',
	['http:', 'https:'].every(scheme => (directives['connect-src'] || []).includes(scheme)), (directives['connect-src'] || []).join(' '));

const icon = live.match(/<link\s+rel="icon"\s+href="([^"]+)"/i);
check('index.html names an inline icon the policy allows as an image',
	!!icon && icon[1].startsWith('data:image/svg+xml,') && (directives['img-src'] || []).includes('data:'), icon ? icon[1].slice(0, 40) : 'no icon link');

if (!findBrowsers().length) {
	console.error('  FAIL No test Chromium or Chrome for Testing build found (environmental, not a product regression)');
	process.exit(1);
}

// ---- servers -----------------------------------------------------------------

const CONTENT_TYPES = {
	'.css': 'text/css; charset=utf-8',
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.woff2': 'font/woff2',
};

function listen(handler) {
	const server = http.createServer(handler);
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const missing = [];
const staticSite = () => listen((request, response) => {
	const requested = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
	if (requested === '/favicon.ico') missing.push(requested);
	const full = path.join(ROOT, requested.replace(/^\/+/, '') || 'index.html');
	if (!full.startsWith(ROOT) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
		response.writeHead(404, { 'Content-Type': 'text/plain' });
		response.end('not found');
		return;
	}
	const body = fs.readFileSync(full);
	response.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
	response.end(body);
});

// An OpenAI-compatible service on another origin, as an auditor's own
// configured address would be.
const aiRequests = [];
const aiService = () => listen((request, response) => {
	const cors = {
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
	};
	if (request.method === 'OPTIONS') { response.writeHead(204, cors); response.end(); return; }
	aiRequests.push(`${request.method} ${request.url}`);
	const json = value => { response.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); response.end(JSON.stringify(value)); };
	if (request.url === '/v1/models') json({ data: [{ id: 'example/csp-model' }] });
	else if (request.url === '/v1/chat/completions') {
		request.resume();
		request.on('end', () => json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
	} else { response.writeHead(404, cors); response.end(); }
});

function closedPort() {
	return new Promise(resolve => {
		const probe = net.createServer();
		probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
	});
}

// ---- the page ----------------------------------------------------------------

// Every violation is written to the console, which outlives the reloads the
// tutorial and the import make, and is read through the debugging protocol.
const LISTENER = `document.addEventListener('securitypolicyviolation', event => {
	console.error('CSP-VIOLATION ' + event.violatedDirective + ' ' + (event.blockedURI || 'inline'));
});`;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// The tutorial and the import reload the page, so a poll can land while the
// old document is torn down; that answer means "not yet", not a failure.
const NAVIGATING = /Inspected target navigated or closed|Execution context was destroyed|Cannot find context with specified id/;
async function waitFor(cdp, expression, { timeoutMs = 60000, label = expression } = {}) {
	const begun = Date.now();
	while (Date.now() - begun < timeoutMs) {
		try {
			if (await evaluate(cdp, expression)) return true;
		} catch (error) {
			if (!NAVIGATING.test(error.message)) throw error;
		}
		await delay(150);
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

async function waitUntil(predicate, { timeoutMs = 10000, label } = {}) {
	const begun = Date.now();
	while (Date.now() - begun < timeoutMs) {
		if (predicate()) return true;
		await delay(50);
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

// Every page builds the tutorial card hidden, so only a shown card tells the
// practising page apart from the page that asked for the reload.
const TUTORIAL_SHOWN = `document.getElementById('workbench-tutorial-panel')?.hidden === false`;

const READY = `document.readyState === 'complete' && !!document.getElementById('${MENU}') && !!document.getElementById('project-title')`;
const dialog = '.generate-report-overlay';

async function exercise(cdp, url, label, violations, ports) {
	const seen = () => violations.length;
	const before = seen();
	await cdp.send('Page.navigate', { url });
	await waitFor(cdp, READY, { timeoutMs: 30000, label: `the Workbench booting (${label})` });
	check(`${label}: the Workbench boots`, true);

	const fonts = await evaluate(cdp, `(async () => {
		await Promise.all([document.fonts.load('16px "Atkinson Hyperlegible Next"'), document.fonts.load('16px "JetBrains Mono"')]);
		return [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replace(/["']/g, ''));
	})()`);
	check(`${label}: the bundled fonts load`, fonts.includes('Atkinson Hyperlegible Next') && fonts.includes('JetBrains Mono'), JSON.stringify(fonts));

	// The tutorial, from Settings › Help.
	await evaluate(cdp, openSettingsPageScript('help'));
	await waitFor(cdp, `!!document.querySelector('.settings-page [data-tutorial-act="start"]')`, { timeoutMs: 10000, label: 'the tutorial offer' });
	await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]').click(); 1`);
	await waitFor(cdp, `document.readyState === 'complete' && ${TUTORIAL_SHOWN} && !!document.getElementById('workbench-tutorial-next')`, { timeoutMs: 30000, label: 'the tutorial opening' });
	const HEADING = `document.getElementById('workbench-tutorial-heading')?.textContent || ''`;
	const firstStep = await evaluate(cdp, HEADING);
	await evaluate(cdp, `document.getElementById('workbench-tutorial-next').click(); 1`);
	await waitFor(cdp, `(${HEADING}) !== ${JSON.stringify(firstStep)}`, { timeoutMs: 10000, label: 'the next tutorial step' });
	const secondStep = await evaluate(cdp, HEADING);
	check(`${label}: the tutorial starts and moves on a step`, !!firstStep && !!secondStep && firstStep !== secondStep, `${firstStep} / ${secondStep}`);
	// Leaving keeps the card shown until the reload replaces the page, so the
	// marker set here tells the old page from the restored one.
	await evaluate(cdp, `window.__cspLeaving = true; document.getElementById('workbench-tutorial-exit').click(); 1`);
	await waitFor(cdp, `!window.__cspLeaving && ${READY} && !(${TUTORIAL_SHOWN})`, { timeoutMs: 30000, label: 'the tutorial closing' });

	// An audit with a WebP screenshot, imported through the Workbench.
	const webp = await evaluate(cdp, `(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 6; canvas.height = 4;
		const context = canvas.getContext('2d');
		context.fillStyle = '#036'; context.fillRect(0, 0, 6, 4);
		return canvas.toDataURL('image/webp', 1);
	})()`);
	const audit = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
	audit.findings[0].image = webp;
	await markDocument(cdp);
	await evaluate(cdp, openFileScript(JSON.stringify(JSON.stringify(audit))));
	// Leaving the tutorial restores the empty first-run audit, so the import
	// replaces it without asking and reloads with the imported audit.
	await waitForNewDocument(cdp, `${READY}
		&& !!document.getElementById('project-title')?.value
		&& document.getElementById('project-title').value === ${JSON.stringify(audit.projectDetails['project-title'])}`,
		30000, 'the Workbench reloading with the imported audit');
	await evaluate(cdp, `(() => {
		window.__cspBlobs = [];
		const createObjectURL = URL.createObjectURL.bind(URL);
		URL.createObjectURL = value => { window.__cspBlobs.push(value); return createObjectURL(value); };
		return true;
	})()`);

	await evaluate(cdp, `document.getElementById('${MENU}').click(); true`);
	await waitFor(cdp, `!!document.querySelector('${dialog} [data-act="generate"]')`, { timeoutMs: 20000, label: 'the generate dialog' });
	await evaluate(cdp, `document.querySelector('${dialog} [data-act="generate"]').click(); true`);
	await waitFor(cdp, `window.__cspBlobs.length >= 1 || !!document.querySelector('${dialog} .generate-report-failure')`, { label: 'the report' });
	const reportStatus = await evaluate(cdp, `document.querySelector('${dialog} .generate-report-status')?.textContent || ''`);
	check(`${label}: the Word report is written with its WebP screenshot converted`, saysOnlyDone(reportStatus), reportStatus);
	await evaluate(cdp, `document.querySelector('${dialog} [data-act="close"]')?.click(); true`);
	await waitFor(cdp, `!document.querySelector('${dialog}')`, { timeoutMs: 10000, label: 'the dialog closing' });
	await evaluate(cdp, `document.querySelector('[data-act="statement-word"]').click(); true`);
	await waitFor(cdp, 'window.__cspBlobs.length >= 2', { timeoutMs: 30000, label: 'the statement' });
	check(`${label}: the Word statement is written`, true);

	// The AI client, as the AI settings use it, against configured addresses.
	const reached = await evaluate(cdp, `(async () => {
		const client = FettleAi.createClient({ baseUrl: 'http://127.0.0.1:${ports.ai}/v1', apiKey: 'csp-smoke', model: 'example/csp-model' });
		const result = await client.testConnection();
		return { available: result.available, completion: !!result.completion };
	})()`);
	check(`${label}: the AI client reaches a configured http address on another origin`,
		reached.available && reached.completion, JSON.stringify(reached));
	const secure = await evaluate(cdp, `(async () => {
		const client = FettleAi.createClient({ baseUrl: 'https://127.0.0.1:${ports.closed}/v1', apiKey: 'csp-smoke', model: 'example/csp-model', timeoutMs: 5000 });
		const result = await client.listModels();
		return result.error ? result.error.code : 'none';
	})()`);
	// Allow time for any unexpected policy violation to reach the listener.
	await delay(300);
	check(`${label}: a configured https address is let through, failing only on the network`, secure === 'network', secure);

	const reported = violations.slice(before);
	check(`${label}: no Content Security Policy violation is reported`, reported.length === 0, reported.join('\n       '));

	// The policy is in force: an unlisted inline script is refused.
	const refusal = violations.length;
	const ran = await evaluate(cdp, `(() => {
		const element = document.createElement('script');
		element.textContent = 'window.__cspInlineRan = true;';
		document.head.appendChild(element);
		return !!window.__cspInlineRan;
	})()`);
	// The refusal arrives twice, from the page's violation event and from the
	// browser's log, each in its own time; both have to land before the
	// violations are cleared, or the later one counts against the next page.
	await waitUntil(() => {
		const lines = violations.slice(refusal);
		return lines.some(line => line.startsWith('CSP-VIOLATION script-src')) && lines.some(line => line.startsWith('console:') && line.includes('script-src'));
	}, { label: 'the refused inline script being reported' });
	check(`${label}: an inline script with no matching hash is refused and reported`,
		!ran && violations.slice(seen() - 1).some(line => line.includes('script-src')), violations.slice(before).join('\n       '));
	violations.length = 0;
}

// The development server's configuration arrives as a same-origin script,
// which the policy admits; its AI calls go through its own forwarding route.
async function exerciseDevServer(cdp, violations, ports) {
	const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-csp-dev-'));
	const config = path.join(scratch, 'ai-config.json');
	fs.writeFileSync(config, JSON.stringify({ format: 'fettle-ai-config', version: 1, baseUrl: `http://127.0.0.1:${ports.ai}/v1`, model: 'example/csp-model', features: {} }));
	const env = Object.assign({}, process.env, { FETTLE_AI_KEY: 'csp-smoke-key', PYTHONIOENCODING: 'utf-8' });
	delete env.FETTLE_DEV_AI_KEY;
	delete env.OPENROUTER_API_KEY;
	const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
	const server = spawn(python, [path.join(ROOT, 'tools', 'dev_server.py'), '--port', '0', '--neutral', '--ai-config', config], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
	try {
		const address = await new Promise((resolve, reject) => {
			let output = '';
			const timer = setTimeout(() => reject(new Error(`the development server did not start: ${output}`)), 30000);
			const read = chunk => {
				output += chunk;
				const match = output.match(/Serving (http:\/\/127\.0\.0\.1:\d+\/\S*)/);
				if (match) { clearTimeout(timer); resolve(match[1]); }
			};
			server.stdout.on('data', read);
			server.stderr.on('data', read);
			server.on('exit', code => { clearTimeout(timer); reject(new Error(`the development server stopped (${code}): ${output}`)); });
		});
		const before = violations.length;
		await cdp.send('Page.navigate', { url: address });
		await waitFor(cdp, READY, { timeoutMs: 30000, label: 'the Workbench booting from the development server' });
		const served = await evaluate(cdp, `({
			packs: Array.isArray(window.FettleQuestionPackDocuments) && window.FettleQuestionPackDocuments.length === 0,
			baseUrl: (window.FettleAiConfig || {}).baseUrl || '',
		})`);
		check('development server: its configuration script runs under the policy',
			served.packs && served.baseUrl === `${new URL(address).origin}/__fettle-ai`, JSON.stringify(served));
		const asked = aiRequests.length;
		const reached = await evaluate(cdp, `(async () => {
			const result = await FettleAi.createClient(window.FettleAiConfig).testConnection();
			return { available: result.available, completion: !!result.completion };
		})()`);
		check('development server: AI calls through its forwarding route reach the service',
			reached.available && reached.completion && aiRequests.length === asked + 2, JSON.stringify(reached));
		const reported = violations.slice(before);
		check('development server: no Content Security Policy violation is reported', reported.length === 0, reported.join('\n       '));
	} finally {
		server.kill();
		fs.rmSync(scratch, { recursive: true, force: true });
	}
}

(async () => {
	console.log('Content Security Policy');
	const site = await staticSite();
	const ai = await aiService();
	const ports = { ai: ai.port, closed: await closedPort() };
	const { cdp, close } = await launchBrowser({ url: 'about:blank', profilePrefix: 'fettle-csp-' });
	const violations = [];
	cdp.on('Runtime.consoleAPICalled', params => {
		const text = (params.args || []).map(arg => arg.value).join(' ');
		if (text.startsWith('CSP-VIOLATION')) violations.push(text);
	});
	await cdp.send('Log.enable');
	cdp.on('Log.entryAdded', params => {
		const text = (params.entry && params.entry.text) || '';
		if (/Content Security Policy/i.test(text)) violations.push(`console: ${text}`);
	});
	try { await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch (e) { /* older builds */ }
	await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: LISTENER });
	try {
		await exercise(cdp, `http://127.0.0.1:${site.port}/index.html`, 'served', violations, ports);
		check('served: the browser never asks for /favicon.ico', missing.length === 0, missing.join(', '));
		await exercise(cdp, fileUrl(INDEX), 'file://', violations, ports);
		check('the configured AI service was asked for its models and a completion from both pages',
			aiRequests.filter(line => line === 'GET /v1/models').length === 2 && aiRequests.filter(line => line === 'POST /v1/chat/completions').length === 2,
			aiRequests.join(', '));
		await exerciseDevServer(cdp, violations, ports);
	} catch (error) {
		failures += 1;
		console.error(`  FAIL ${error.message}`);
	}
	close();
	site.server.close();
	ai.server.close();
	console.log(failures ? `\nFAILED (${failures})` : '\nAll Content Security Policy checks passed');
	process.exit(failures ? 1 : 0);
})();
