'use strict';

// The Workbench bridge hands the whole findings export to whichever tab the
// auditor has active. This smoke pins the origin gate that stands in front
// of it: a page carrying the Workbench's marker attribute at an unknown
// origin is refused before any script reaches it, the published Workbench
// address is accepted, a local server is refused until it is saved because
// a site under test often runs on one, an arbitrary local file is refused
// because every file:// document shares one origin, and the panel's
// Workbench address setting adds exactly one more address — a web origin
// or the full file address of a Workbench opened from disk.
// Run: node extension/tests/smoke_bridge_origin_gate.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const origins = require(path.join(ROOT, 'shared', 'bridge-origins.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { functionBody, functionSource } = require('../../tests/js/helpers/source-text.js');
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const panelHtml = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const panelJs = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
// The label of the settings field a refusal must point the auditor to.
const ADDRESS_LABEL = ((panelHtml.match(/<label for="set-workbench-origin">([^<]+)<\/label>/) || [])[1] || '').trim();

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
	}
}

// ---- The pure allow-list ----
check('the published Workbench origin is accepted, and it is the only one',
	origins.isAllowed('https://auditpad.org/workbench/index.html') && origins.DEFAULT_ORIGINS.length === 1);
check('the shared GitHub Pages host is refused, because every project on that account uses it',
	!origins.isAllowed('https://dbuik1.github.io/fettle/') && !origins.isAllowed('https://dbuik1.github.io/'));
check('an unconfigured local file is refused, whatever it is called',
	!origins.isAllowed('file:///home/auditor/Downloads/anything.html')
	&& !origins.isAllowed('file:///home/auditor/fettle/index.html'));
check('the saved local Workbench file is accepted, query and hash included',
	origins.isAllowed('file:///home/auditor/fettle/index.html', 'file:///home/auditor/fettle/index.html')
	&& origins.isAllowed('file:///home/auditor/fettle/index.html?audit=1#guided', 'file:///home/auditor/fettle/index.html'));
check('a different local file is refused while a local Workbench is saved',
	!origins.isAllowed('file:///home/auditor/Downloads/anything.html', 'file:///home/auditor/fettle/index.html')
	&& !origins.isAllowed('file:///home/auditor/fettle/other.html', 'file:///home/auditor/fettle/index.html'));
check('a saved web address does not admit a local file, and the reverse',
	!origins.isAllowed('file:///home/auditor/fettle/index.html', 'https://audit.example')
	&& !origins.isAllowed('https://audit.example/fettle/', 'file:///home/auditor/fettle/index.html'));
check('the address setting keeps a web address with its path, or a local Workbench file',
	origins.normaliseAddress('  HTTPS://Audit.Example/fettle/index.html?a=1#b ') === 'https://audit.example/fettle/index.html'
	&& origins.normaliseAddress('https://audit.example') === 'https://audit.example/'
	&& origins.normaliseAddress('file:///home/auditor/fettle/index.html?a=1#b') === 'file:///home/auditor/fettle/index.html'
	&& origins.normaliseAddress('file:///') === ''
	&& origins.normaliseAddress('javascript:alert(1)') === ''
	&& origins.normaliseAddress('') === '');
check('the refusal for a local file names the setting that admits it',
	ADDRESS_LABEL !== ''
	&& origins.refusalMessage('file:///home/auditor/Downloads/anything.html') !== origins.refusalMessage('')
	&& origins.refusalMessage('file:///home/auditor/Downloads/anything.html').includes(ADDRESS_LABEL));
for (const local of ['http://localhost:8000/index.html', 'http://127.0.0.1:5500/', 'http://[::1]:8000/', 'http://localhost/']) {
	check(`a local server is refused until its address is saved: ${local}`,
		!origins.isAllowed(local) && !origins.isAllowed(local, 'https://audit.example/') && origins.isAllowed(local, local));
}
check('a saved local address admits only its own host and port',
	!origins.isAllowed('http://localhost:3000/', 'http://localhost:8000/')
	&& !origins.isAllowed('http://127.0.0.1:8000/', 'http://localhost:8000/')
	&& !origins.isAllowed('https://localhost:8000/', 'http://localhost:8000/'));
check('an unknown https origin is refused even when it claims to be the Workbench',
	!origins.isAllowed('https://attacker.example/fettle/index.html'));
check('a look-alike host that only contains a published host name is refused',
	!origins.isAllowed('https://auditpad.org.attacker.example/') && !origins.isAllowed('https://auditpad.example/'));
check('a published host over plain http is refused',
	!origins.isAllowed('http://auditpad.org/workbench/'));
check('non-web schemes are refused',
	!origins.isAllowed('chrome-extension://abc/sidepanel.html') && !origins.isAllowed('about:blank') && !origins.isAllowed(''));
check('the Workbench address setting admits exactly the origin it names',
	origins.isAllowed('https://audit.example/fettle/', 'https://audit.example/fettle/index.html')
	&& !origins.isAllowed('https://other.example/', 'https://audit.example'));
check('a saved full address still gates on its origin alone',
	origins.isAllowed('https://audit.example/other/', 'https://audit.example/fettle/index.html')
	&& !origins.isAllowed('https://other.example/fettle/index.html', 'https://audit.example/fettle/index.html'));
check('Open the Workbench opens the saved address with its path',
	origins.workbenchUrlToOpen('https://audit.example/fettle/index.html') === 'https://audit.example/fettle/index.html'
	&& origins.workbenchUrlToOpen('http://localhost:8080/fettle/') === 'http://localhost:8080/fettle/'
	&& origins.workbenchUrlToOpen('file:///home/auditor/fettle/index.html') === 'file:///home/auditor/fettle/index.html');
check('a setting saved earlier as a bare origin still opens sensibly',
	origins.workbenchUrlToOpen('http://localhost:8080') === 'http://localhost:8080/'
	&& origins.workbenchUrlToOpen('https://auditpad.org') === origins.HOSTED_WORKBENCH_URL);
check('with no saved address Open the Workbench opens the published Workbench',
	origins.workbenchUrlToOpen('') === 'https://auditpad.org/workbench/'
	&& origins.workbenchUrlToOpen('javascript:alert(1)') === 'https://auditpad.org/workbench/');
check('the setting normalises to an origin and refuses non-web text',
	origins.normaliseOrigin('  HTTPS://Audit.Example/fettle/index.html ') === 'https://audit.example'
	&& origins.normaliseOrigin('audit.example') === ''
	&& origins.normaliseOrigin('javascript:alert(1)') === ''
	&& origins.normaliseOrigin('') === '');
check('the refusal names the origin that was refused',
	/https:\/\/attacker\.example/.test(origins.refusalMessage('https://attacker.example/fettle/')));
check('the refusal points at the setting that admits a new address',
	ADDRESS_LABEL !== '' && origins.refusalMessage('https://attacker.example/').includes(ADDRESS_LABEL));

// ---- The worker gates before injecting ----
const bridgeTabSource = functionBody(worker, 'bridgeTab');
check('bridgeTab exists in the worker', bridgeTabSource.length > 0);
const gateIndex = bridgeTabSource.indexOf('ScannerBridgeOrigins.isAllowed(');
const injectIndex = bridgeTabSource.indexOf('chrome.scripting.executeScript(');
check('bridgeTab checks the tab origin before any script is injected',
	gateIndex !== -1 && injectIndex !== -1 && gateIndex < injectIndex);
check('bridgeTab reads the Workbench address setting from panelSettings',
	/workbenchOrigin/.test(worker) && bridgeTabSource.includes('workbenchOriginSetting()'));
check('a refused tab throws the refusal message',
	bridgeTabSource.includes('ScannerBridgeOrigins.refusalMessage('));
check('the worker loads the allow-list module before it is used',
	worker.indexOf("'/shared/bridge-origins.js'") !== -1 && orderedIn(worker, "'/shared/bridge-origins.js'", 'function bridgeTab('));
check('the bridge check reports the refusal to the panel',
	/async function bridgeCheck\(\)[\s\S]*?error: \(err && err\.message\)/.test(worker));

// ---- The panel surfaces the refusal and offers the setting ----
// Read inside the function body: a match across the whole file would find a
// later response.error and pass while the precheck shows only a generic line.
const precheckSource = functionBody(panelJs, 'workbenchPrecheck');
check('the panel shows the worker\'s refusal next to the pressed button',
	/announceTo\([^;]*response\.error/.test(precheckSource), precheckSource ? '' : 'workbenchPrecheck not found');
check('the panel loads the allow-list module',
	panelHtml.includes('<script src="../shared/bridge-origins.js"></script>'));
check('the settings dialog carries the Workbench address field',
	/<input type="url" id="set-workbench-origin"/.test(panelHtml) && /for="set-workbench-origin"/.test(panelHtml));
check('the Workbench address setting has a stored default',
	/workbenchOrigin: ''/.test(panelJs));
check('the panel refuses a Workbench address that is neither an origin nor a file address',
	/set-workbench-origin[\s\S]*?ScannerBridgeOrigins\.normaliseAddress\(typed\)/.test(panelJs));
check('the worker reads the setting through the same address parser',
	/normaliseAddress\(\(stored\.panelSettings \|\| \{\}\)\.workbenchOrigin\)/.test(worker));

// ---- Background Workbench tab discovery (active tab need not be Workbench) --
(async () => {
	function makeBridgeHarness({ activeTab, activeErr, openTabs, workbenchTabIds, savedOrigin, exported }) {
		const injected = [];
		const focusedWindows = [];
		const activatedTabs = [];
		const sent = [];
		const wbSet = new Set(workbenchTabIds || []);
		const ctx = {
			console, Promise, String, Object, Array, Set, JSON, Error, TextEncoder,
			BRIDGE_FILES: ['content/bridge.js'],
			ScannerBridgeOrigins: origins,
			ScannerContent: { text: k => k },
			ScannerExport: {
				exportableSession: s => s,
				buildScannerExport: () => exported || { ok: true },
				validateScannerExport: () => [],
			},
			ScannerSamplePlan: { normalisePageUrl: u => u },
			assertPageTouchAllowed: async () => {},
			workbenchOriginSetting: async () => origins.normaliseAddress(savedOrigin || ''),
			activeScannableTab: async () => {
				if (activeErr) throw new Error(activeErr);
				return activeTab;
			},
			getSession: async () => ({ findings: [], samplePlan: [] }),
			setSession: async () => {},
			refusalReason: () => ({}),
			sendToTab: async (tabId, msg) => {
				sent.push({ tabId, type: msg.type });
				if (msg.type === 'bridge:check') return { ok: true, workbench: wbSet.has(tabId) };
				if (msg.type === 'bridge:send-export') return { ok: true, summary: 'Imported 1 finding.' };
				if (msg.type === 'bridge:request-pages') return { ok: true, samplePages: [{ id: 'p1', name: 'Home', url: 'https://site.example/' }] };
				return { ok: false };
			},
			chrome: {
				tabs: {
					query: async () => openTabs || [],
					update: async (id, info) => { activatedTabs.push({ id, info }); },
				},
				windows: {
					update: async (id, info) => { focusedWindows.push({ id, info }); },
				},
				scripting: {
					executeScript: async ({ target }) => { injected.push(target.tabId); },
				},
			},
		};
		vm.createContext(ctx);
		const fns = ['probeBridgeCandidate', 'focusBridgeTab', 'bridgeTab', 'bridgeCheck', 'bridgeSendExport', 'bridgeAdoptPages']
			.map(name => functionSource(name, 'scanner-worker'))
			.join('\n');
		vm.runInContext(fns, ctx, { filename: 'service-worker.js (bridge)' });
		return { ctx, injected, focusedWindows, activatedTabs, sent };
	}

	// Active tab is the audited site; Workbench is open in an unfocused tab.
	{
		const active = { id: 10, windowId: 1, active: true, url: 'https://client-site.example/form' };
		const untrustedBg = { id: 11, windowId: 1, active: false, url: 'https://untrusted.example/fake-workbench', lastAccessed: 900 };
		const wbOtherWin = { id: 12, windowId: 2, active: false, url: 'https://auditpad.org/workbench/', lastAccessed: 500 };
		const wbSameWin = { id: 13, windowId: 1, active: false, url: 'http://localhost:8000/index.html', lastAccessed: 400 };
		const h = makeBridgeHarness({
			activeTab: active,
			openTabs: [active, untrustedBg, wbOtherWin, wbSameWin],
			workbenchTabIds: [11, 12, 13],
			savedOrigin: 'http://localhost:8000/index.html',
		});
		const pre = await h.ctx.bridgeCheck();
		check('bridgeCheck finds an unfocused Workbench tab while on an audited site',
			pre.ok === true && pre.workbench === true && pre.origin === 'http://localhost:8000');
		check('bridgeCheck never injects into disallowed active or background tabs',
			!h.injected.includes(10) && !h.injected.includes(11) && h.injected.includes(13));
		check('bridgeCheck does not steal focus from the audited site',
			h.activatedTabs.length === 0 && h.focusedWindows.length === 0);

		const adopted = await h.ctx.bridgeAdoptPages();
		check('bridgeAdoptPages reads sample pages from the unfocused Workbench without stealing focus',
			adopted.ok === true && adopted.count === 1 && h.activatedTabs.length === 0 && h.focusedWindows.length === 0);

		const sent = await h.ctx.bridgeSendExport();
		check('bridgeSendExport sends to the unfocused Workbench and focuses it so the prompt is visible',
			sent.ok === true && h.activatedTabs.some(t => t.id === 13 && t.info.active === true)
			&& h.focusedWindows.some(w => w.id === 1 && w.info.focused === true));
	}

	// Active tab is an allowed origin (not Workbench); another tab holds Workbench.
	{
		const active = { id: 20, windowId: 1, active: true, url: 'https://auditpad.org/notes/' };
		const wb = { id: 21, windowId: 2, active: false, url: 'https://auditpad.org/workbench/', lastAccessed: 800 };
		const h = makeBridgeHarness({
			activeTab: active,
			openTabs: [active, wb],
			workbenchTabIds: [21],
		});
		const pre = await h.ctx.bridgeCheck();
		check('bridgeCheck skips an allowed non-Workbench active tab and finds the open Workbench tab',
			pre.ok === true && pre.workbench === true && h.sent.some(s => s.tabId === 21 && s.type === 'bridge:check'));
	}

	// The site under test runs on a local server and carries the Workbench's
	// marker: the audit goes to the real Workbench in the other tab.
	{
		const active = { id: 25, windowId: 1, active: true, url: 'http://localhost:3000/checkout' };
		const wb = { id: 26, windowId: 2, active: false, url: 'https://auditpad.org/workbench/', lastAccessed: 800 };
		const h = makeBridgeHarness({
			activeTab: active,
			openTabs: [active, wb],
			workbenchTabIds: [25, 26],
		});
		const sent = await h.ctx.bridgeSendExport();
		check('an audited site on a local server never receives the audit',
			sent.ok === true && !h.injected.includes(25) && !h.sent.some(s => s.tabId === 25)
			&& h.sent.some(s => s.tabId === 26 && s.type === 'bridge:send-export'));
	}

	// No Workbench open anywhere: disallowed active tab still refuses cleanly.
	{
		const active = { id: 30, windowId: 1, active: true, url: 'https://attacker.example/page' };
		const h = makeBridgeHarness({
			activeTab: active,
			openTabs: [active],
			workbenchTabIds: [],
		});
		const pre = await h.ctx.bridgeCheck();
		check('with no Workbench open anywhere, an unknown active tab is refused without injection',
			pre.workbench === false && /https:\/\/attacker\.example/.test(pre.error) && h.injected.length === 0);
	}

	// The browser refuses a message over 64 MiB, counted in bytes, with an
	// error that names no way out, so the worker refuses it first.
	{
		const wb = { id: 41, windowId: 1, active: true, url: 'https://auditpad.org/workbench/' };
		const send = async exported => {
			const h = makeBridgeHarness({ activeTab: wb, openTabs: [wb], workbenchTabIds: [41], exported });
			const error = await h.ctx.bridgeSendExport().then(() => '', err => String(err.message));
			return { error, sent: h.sent.some(s => s.type === 'bridge:send-export'), focused: h.activatedTabs.length + h.focusedWindows.length };
		};
		// Two bytes a character, so a count of characters would let it through.
		const over = await send({ image: '\u00e9'.repeat(33 * 1024 * 1024) });
		check('an export over the browser\'s message limit is refused with catalogue copy',
			over.error === 'export.bridgeTooLarge' && !over.sent, over.error);
		check('and the auditor stays on the tab they were on', over.focused === 0);
		const under = await send({ image: 'x'.repeat(60 * 1024 * 1024) });
		check('an export under the limit is still sent', under.sent && !under.error, under.error);
	}

	if (failures) {
		console.error(`${failures} bridge-origin gate check(s) failed.`);
		process.exit(1);
	}
	console.log('All bridge-origin gate checks passed.');
	process.exit(0);
})().catch(err => {
	console.error(err);
	process.exit(1);
});
