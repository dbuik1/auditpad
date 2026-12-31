/* Focused smoke for keeping extension storage out of audited pages.

   The audit session, its screenshots and a remembered AI key live in
   chrome.storage.local, which Chrome opens to content scripts unless the
   extension says otherwise. This smoke holds three things:
   - the worker closes that storage area to content scripts when it starts,
     and starts cleanly in a browser without the setting;
   - the on-page card, which runs in the audited page, never touches
     chrome.storage at all, so no session write is copied into that page;
   - AT-safe mode still removes the card: the worker sends card:hide to every
     tab when the mode turns on, and the card removes itself on that message;
   - a content script, which shares the audited page's renderer, cannot ask
     the worker for the panel's own requests (an AI run, a Workbench
     hand-off, moving the page tab), while the panel and the content
     scripts' own requests are still answered.

   The worker cannot be loaded whole in Node (it needs importScripts and the
   full chrome API), so its three functions are read out of the source and
   run against a stub; the card runs whole in jsdom.

   Run: node extension/tests/smoke_storage_access.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const { functionBody } = require('../../tests/js/helpers/source-text.js');

const EXTENSION = path.join(__dirname, '..');

let failures = 0;
function check(message, condition) {
	if (condition) console.log(`PASS: ${message}`);
	else { console.error(`FAIL: ${message}`); failures += 1; }
}

const workerSource = fs.readFileSync(path.join(EXTENSION, 'background', 'service-worker.js'), 'utf8');

// Rebuild named worker functions inside a context holding the given globals.
function workerFunctions(names, globals) {
	const context = vm.createContext(Object.assign({ Promise }, globals));
	const source = names.map(name => {
		const body = functionBody(workerSource, name);
		if (!body) throw new Error(`${name} not found in the worker`);
		const isAsync = new RegExp(`async\\s+function\\s+${name}\\s*\\(`).test(workerSource);
		const params = workerSource.match(new RegExp(`function\\s+${name}\\s*\\(([^)]*)\\)`))[1];
		return `${isAsync ? 'async ' : ''}function ${name}(${params}) ${body}`;
	}).join('\n');
	vm.runInContext(`${source}\nthis.__fns = { ${names.join(', ')} };`, context);
	return context.__fns;
}

(async () => {
	// ---- The worker closes storage.local to content scripts ----------------

	const levels = [];
	const { restrictLocalStorageToExtension } = workerFunctions(['restrictLocalStorageToExtension'], {
		chrome: { storage: { local: { setAccessLevel(options) { levels.push(options); return Promise.resolve(); } } } },
	});
	restrictLocalStorageToExtension();
	check('the worker restricts extension storage to trusted contexts',
		levels.length === 1 && levels[0].accessLevel === 'TRUSTED_CONTEXTS');

	// Applied at worker start rather than on some later event: the setting is
	// not stored, and a content script could read the area before any event.
	// The call site cannot be observed without loading the whole worker.
	const topLevel = workerSource.replace(/function restrictLocalStorageToExtension\s*\(/, '');
	check('the worker applies the restriction as it starts', /^restrictLocalStorageToExtension\(\);/m.test(topLevel));

	let threw = false;
	try {
		workerFunctions(['restrictLocalStorageToExtension'], { chrome: { storage: { local: {} } } }).restrictLocalStorageToExtension();
		const rejecting = workerFunctions(['restrictLocalStorageToExtension'], {
			chrome: { storage: { local: { setAccessLevel() { return Promise.reject(new Error('unsupported')); } } } },
		});
		rejecting.restrictLocalStorageToExtension();
		await new Promise(resolve => setTimeout(resolve, 0));
	} catch (err) {
		threw = true;
	}
	check('a browser without the setting, or one refusing it, still starts the worker', !threw);

	// ---- AT-safe mode reaches every card by message ------------------------

	const sent = [];
	const { atSafeTurnedOn, hideCardEverywhere } = workerFunctions(['atSafeTurnedOn', 'hideCardEverywhere', 'sendToTab'], {
		cardHiddenSeq: 0,
		nextCardRenderSeq: () => 1,
		setCardTabId: () => Promise.resolve(),
		chrome: {
			tabs: {
				query: () => Promise.resolve([{ id: 3 }, { id: 7 }, {}]),
				sendMessage: (tabId, message) => {
					sent.push({ tabId, message });
					return tabId === 7 ? Promise.reject(new Error('no receiver')) : Promise.resolve({ ok: true });
				},
			},
		},
	});
	check('AT-safe turning on is recognised',
		atSafeTurnedOn({ guided: { atSafe: false } }, { guided: { atSafe: true } })
		&& atSafeTurnedOn(undefined, { guided: { atSafe: true } }));
	check('a session that stays in AT-safe mode, or leaves it, is not a turn-on',
		!atSafeTurnedOn({ guided: { atSafe: true } }, { guided: { atSafe: true } })
		&& !atSafeTurnedOn({ guided: { atSafe: true } }, { guided: { atSafe: false } }));
	await hideCardEverywhere(true);
	check('card:hide goes to every tab with an id, and a tab with no card is not an error',
		sent.length === 2 && sent.every(entry => entry.message.type === 'card:hide' && entry.message.clearNotice));

	// The storage listener is the only place the worker sees AT-safe turn on
	// when the panel writes it; the wiring is read from the source because the
	// listener needs the whole worker to run.
	const listener = workerSource.slice(workerSource.indexOf('chrome.storage.onChanged.addListener('));
	check('the worker hides every card when a session change turns AT-safe on',
		/atSafeTurnedOn\(sessionChange\.oldValue, session\)\)\s*hideCardEverywhere\(true\)/.test(listener));

	// ---- Only the page's own requests are answered for a page ---------------

	{
		const EXTENSION_ID = 'fettle-smoke';
		const panelUrl = `chrome-extension://${EXTENSION_ID}/sidepanel/sidepanel.html`;
		const routerStart = workerSource.indexOf('chrome.runtime.onMessage.addListener(');
		const routerSource = workerSource.slice(routerStart, workerSource.indexOf('\n});', routerStart) + 4);
		const gateSource = (workerSource.match(/^const PAGE_MESSAGES = new Set\(\[[\s\S]*?\]\);$/m) || [''])[0];
		const panelCheck = functionBody(workerSource, 'senderIsPanel');
		check('the worker router and its panel gate are read', !!routerSource && !!gateSource && !!panelCheck);

		const calls = [];
		const answered = name => (...args) => { calls.push(name); return Promise.resolve({ ok: true }); };
		let listener = null;
		const context = vm.createContext({
			Promise, String, Set,
			PANEL_URL: panelUrl,
			chrome: { runtime: { id: EXTENSION_ID, onMessage: { addListener(fn) { listener = fn; } } } },
			aiRun: answered('aiRun'),
			bridgeSendExport: answered('bridgeSendExport'),
			activeScannableTab: () => Promise.resolve({ id: 7, url: 'https://example.org/' }),
			ensureTabOnPage: answered('ensureTabOnPage'),
			handleStateGone: answered('handleStateGone'),
			autoDriveScan: answered('autoDriveScan'),
			renamePageState: answered('renamePageState'),
			setScanState: () => Promise.resolve(),
			refusalReason: () => ({}),
		});
		vm.runInContext(`${gateSource}\nfunction senderIsPanel(sender) ${panelCheck}\n${routerSource}`, context);
		const ask = (message, sender) => new Promise(resolve => {
			const pending = listener(message, sender, resolve);
			if (pending !== true) resolve(undefined);
		});

		const page = { id: EXTENSION_ID, tab: { id: 3 }, frameId: 0, url: 'https://example.org/page' };
		const panel = { id: EXTENSION_ID, url: panelUrl };
		// The panel in its own window is a tab, so a tab alone proves nothing.
		const panelWindow = { id: EXTENSION_ID, tab: { id: 9 }, frameId: 0, url: panelUrl };
		const panelOnly = [
			{ type: 'scanner:ai-run', feature: 'needs-review-triage' },
			{ type: 'scanner:bridge-send' },
			{ type: 'scanner:open-page', url: 'https://example.org/other' },
			{ type: 'scanner:auto-drive' },
			{ type: 'scanner:state-rename', id: 's1', label: 'Renamed' },
		];
		for (const message of panelOnly) {
			const answer = await ask(message, page);
			check(`a content script asking for ${message.type} gets no answer`, answer === undefined);
		}
		check('and nothing it asked for runs', calls.length === 0);
		for (const message of panelOnly) {
			const answer = await ask(message, panel);
			check(`the panel asking for ${message.type} is answered`, !!answer && answer.ok === true);
		}
		const fromWindow = await ask({ type: 'scanner:bridge-send' }, panelWindow);
		check('the panel in its own window is answered', !!fromWindow && fromWindow.ok === true);
		check('each panel request runs once', calls.join('|') === 'aiRun|bridgeSendExport|ensureTabOnPage|autoDriveScan|renamePageState|bridgeSendExport');
		const contentRoute = await ask({ type: 'scanner:state-gone' }, page);
		check('a content script\'s own request is still answered', !!contentRoute && contentRoute.ok === true && calls.includes('handleStateGone'));

		// Every request the page's own scripts send must stay answerable, or a
		// feature that runs in the page stops without an error.
		const pageSources = ['content/content-script.js', 'content/helpers.js', 'content/card.js', 'content/bridge.js', 'content/input-purpose.js', 'tutorial/practice-page.js']
			.map(file => fs.readFileSync(path.join(EXTENSION, file), 'utf8')).join('\n');
		const routed = new Set(Array.from(routerSource.matchAll(/case '([a-z]+:[a-z0-9-]+)'/g), match => match[1]));
		const sentByPage = Array.from(new Set(Array.from(pageSources.matchAll(/type: ?'([a-z]+:[a-z0-9-]+)'/g), match => match[1])))
			.filter(type => routed.has(type));
		const pageGate = vm.runInContext('PAGE_MESSAGES', context);
		const unanswered = sentByPage.filter(type => !pageGate.has(type));
		check('every worker request the page\'s own scripts send is answered for a page', sentByPage.length > 5 && unanswered.length === 0);
		if (unanswered.length) console.error('    not answered:', unanswered.join(', '));
	}

	// ---- The card never touches extension storage ---------------------------

	const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', {
		url: 'https://example.test/page',
		runScripts: 'outside-only',
	});
	const { window } = dom;
	window.ScannerContent = require(path.join(EXTENSION, 'shared', 'copy.js'));
	window.ScannerPalette = require(path.join(EXTENSION, 'shared', 'palette.js'));
	window.ScannerKeyboard = require(path.join(EXTENSION, 'shared', 'keyboard-bindings.js'));
	let storageTouched = 0;
	let onMessage = null;
	window.chrome = {
		runtime: {
			sendMessage: () => Promise.resolve({ ok: true }),
			onMessage: { addListener(fn) { onMessage = fn; } },
		},
		get storage() {
			storageTouched += 1;
			return { onChanged: { addListener() {} }, local: { get() { return Promise.resolve({}); } } };
		},
	};
	window.eval(fs.readFileSync(path.join(EXTENSION, 'content', 'card.js'), 'utf8'));
	check('the card registers its message listener', typeof onMessage === 'function');

	const payload = {
		stepNumber: 1, stepCount: 2, stepType: 'check', kind: 'check',
		questionId: 'q-p1-alttext-exists', questionText: 'Do all images have appropriate alt text?',
		progress: { answered: 0, total: 2 }, quiet: false, naAllowed: true, note: '', style: 'full',
	};
	const send = message => new Promise(resolve => onMessage(message, {}, resolve));
	// The host's id is read from the card rather than spelled here, so a
	// renamed host still finds the card.
	const hostId = (fs.readFileSync(path.join(EXTENSION, 'content', 'card.js'), 'utf8').match(/const HOST_ID = '([^']+)'/) || [])[1];
	const cardShown = () => !!hostId && !!window.document.getElementById(hostId);
	await send({ type: 'card:show', seq: 1, payload });
	check('the card renders into the page', cardShown());
	await send({ type: 'card:hide' });
	check('card:hide removes the card', !cardShown());
	await send({ type: 'card:show', seq: 2, payload });
	const shownAgain = cardShown();
	await send({ type: 'card:update', seq: 3, payload: Object.assign({}, payload, { atSafe: true }) });
	check('an update carrying AT-safe removes the card', shownAgain && !cardShown());
	check('the card never reads chrome.storage', storageTouched === 0);

	if (failures) {
		console.error(`\n${failures} storage-access check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll storage-access checks passed.');
	process.exit(0);
})().catch(err => {
	console.error('UNCAUGHT:', (err && err.stack) || err);
	process.exit(2);
});
