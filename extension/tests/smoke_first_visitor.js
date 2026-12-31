// why-test: clearing site data must stay inside the tab and document the tester confirmed.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { functionBody, functionSource } = require('../../tests/js/helpers/source-text');
const ScannerContent = require('../shared/copy');
const ScannerBridgeOrigins = require('../shared/bridge-origins');

const source = fs.readFileSync(path.join(__dirname, '../background/service-worker.js'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '../sidepanel/sidepanel.js'), 'utf8');
const resultMessage = vm.runInNewContext(`(request => {${functionBody(panelSource, 'visitorResultMessage')}})`,
	{ contentText: ScannerContent.text, URL });
const url = 'https://example.test/library/books';
const command = { tabId: 3, url, sites: ['frames.example.test'] };
const top = { frameId: 0, documentId: 'top', result: { url, children: 1 } };
const storesCleared = { cookies: 'cleared', localStorage: 'cleared', sessionStorage: 'cleared', databases: 'cleared', caches: 'cleared', files: 'cleared' };
const VISITOR_FRAME = source.match(/const VISITOR_FRAME = [^\n]+/)[0];
const WORKBENCH_STORES = source.match(/const WORKBENCH_STORES = Object\.freeze\(\{[\s\S]*?\}\);/)?.[0] || '';
const NAMES = { keys: '^a11yAudit', databases: ['a11yAudit'] };
const frame = { frameId: 4, documentId: 'frame', result: { url: 'https://frames.example.test/', children: 0 } };

function route({ tab = { id: 3, url }, frames = [top, frame], refused = [], statusByDocument = {} } = {}) {
	const calls = [];
	const context = {
		ScannerContent, ScannerBridgeOrigins, setTimeout, clearTimeout,
		workbenchOriginSetting: async () => '',
		assertPageTouchAllowed: async () => {},
		activeScannableTab: async () => tab,
		codedFailure: (code, error) => ({ ok: false, code, error }),
		withTabScanLock: async (key, run) => { assert.equal(key, command.tabId); return run(); },
		clearVisitorDocument() {},
		chrome: { tabs: { query: async () => [tab] }, scripting: { executeScript: async ({ target, func, args }) => {
			if (args[2] === true) return [{ result: { workbench: false } }];
			calls.push({ target, action: func.name, args });
			if (func.name === 'VISITOR_FRAME') return frames;
			const id = target.documentIds[0];
			if (refused.includes(id)) throw new Error('Document unavailable');
			return [{ documentId: id, result: func.name === 'clearVisitorDocument' ? statusByDocument[id] || storesCleared : true }];
		} } },
		URL,
	};
	return { ...load(context), calls };
}

function load(context) {
	vm.runInNewContext([WORKBENCH_STORES, 'const VISITOR_TAB_WAIT_MS = 200;', VISITOR_FRAME,
		...['visitorDocuments', 'visitorSite', 'visitorRefusal'].map(name => functionSource(name, 'scanner-worker'))].join('\n'), context);
	return {
		run: vm.runInNewContext(`(async message => {${functionBody(source, 'firstVisitor')}})`, context),
		sites: vm.runInNewContext(`(async message => {${functionBody(source, 'firstVisitorSites')}})`, context),
	};
}

const AUDIT = '{"projectDetails":{"title":"Invented audit"}}';

/* A browser with real storage per address, running the product's own page
   function in each document. Each tab is { id, url, workbench, silent, frames };
   `sites` holds what each origin has stored before the tool runs. */
function browser({ tabs, sites = {}, saved = '', duringClear }) {
	const stores = {};
	const storeOf = address => {
		const { origin } = new URL(address);
		const seed = sites[origin] || {};
		return stores[origin] ||= { local: new Map(Object.entries(seed.local || {})), databases: new Map(Object.entries(seed.databases || {})), session: new Map() };
	};
	const area = map => ({
		get length() { return map.size; },
		key: index => [...map.keys()][index] ?? null,
		clear: () => map.clear(),
	});
	const reloads = [];
	const documents = tabs.flatMap(tab => [tab, ...(tab.frames || [])].map((part, index) => ({
		...part, tabId: tab.id, frameId: index, documentId: `${tab.id}-${index}`, children: index ? 0 : (tab.frames || []).length,
	})));
	const execute = async ({ target, func, args }) => {
		const picked = documents.filter(part => target.documentIds ? target.documentIds.includes(part.documentId)
			: part.tabId === target.tabId && (target.allFrames || (target.frameIds || [0]).includes(part.frameId)));
		return Promise.all(picked.map(async part => {
			if (part.silent) return new Promise(() => {});
			const store = storeOf(part.url);
			const page = {
				RegExp, setTimeout, clearTimeout,
				location: Object.assign(new URL(part.url), { reload: () => reloads.push(part.url) }),
				window: { frames: { length: part.children } },
				document: { cookie: '', documentElement: { getAttribute: name => name === 'data-a11y-workbench' && part.workbench ? '1' : null } },
				sessionStorage: area(store.session),
				indexedDB: {
					databases: async () => {
						if (part.noDatabases) throw new Error('Refused');
						return [...store.databases.keys()].map(name => ({ name }));
					},
					deleteDatabase: name => {
						const request = {};
						setTimeout(() => { store.databases.delete(name); request.onsuccess(); });
						return request;
					},
				},
				navigator: { storage: {} },
			};
			Object.defineProperty(page, 'localStorage', { get() {
				if (part.sealed) throw new Error('Access is denied');
				return area(store.local);
			} });
			const run = vm.runInNewContext(`(${func})`, page);
			const answer = await run(...args);
			if (args[2] === true) duringClear?.(storeOf);
			return { frameId: part.frameId, documentId: part.documentId, result: answer };
		}));
	};
	const active = tabs[0];
	const context = {
		ScannerContent, ScannerBridgeOrigins, setTimeout, clearTimeout, URL,
		workbenchOriginSetting: async () => saved,
		assertPageTouchAllowed: async () => {},
		activeScannableTab: async () => active,
		codedFailure: (code, error) => ({ ok: false, code, error }),
		withTabScanLock: async (key, run) => run(),
		chrome: { tabs: { query: async () => tabs.map(({ id, url: address }) => ({ id, url: address })) }, scripting: { executeScript: execute } },
	};
	vm.createContext(context);
	vm.runInContext(functionSource('clearVisitorDocument', 'scanner-worker'), context);
	const { run, sites: review } = load(context);
	const message = { tabId: active.id, url: active.url, sites: (active.frames || []).map(part => new URL(part.url).host) };
	return { run: () => run(message), review: () => review(message), storeOf, reloads };
}

async function workbenchChecks() {
	const audits = { databases: { a11yAudit: AUDIT }, local: { a11yLastSeenVersion: '0.10.0' } };
	const page = 'http://127.0.0.1:8123/practice/index.html';
	const kept = { 'http://127.0.0.1:8123': audits };
	const cases = {
		'the published Workbench': [{ tabs: [{ id: 1, url: 'https://auditpad.org/any/page' }], sites: { 'https://auditpad.org': audits } }, 'visitor-workbench'],
		'the address saved in Settings': [{ tabs: [{ id: 1, url: 'https://tools.example.org/other/' }], saved: 'https://tools.example.org/audits/', sites: { 'https://tools.example.org': audits } }, 'visitor-workbench'],
		'a copy at an address nobody saved': [{ tabs: [{ id: 1, url: 'https://copy.example.org/wb/', workbench: true }], sites: { 'https://copy.example.org': audits } }, 'visitor-workbench'],
		'a Workbench with nothing stored yet': [{ tabs: [{ id: 1, url: 'https://copy.example.org/wb/', workbench: true }] }, 'visitor-workbench'],
		'another page of the site a closed Workbench is on': [{ tabs: [{ id: 1, url: 'https://copy.example.org/news/' }], sites: { 'https://copy.example.org': { databases: { a11yAudit: AUDIT } } } }, 'visitor-workbench'],
		'an audit kept in local storage only': [{ tabs: [{ id: 1, url: 'https://copy.example.org/news/' }], sites: { 'https://copy.example.org': { local: { a11yAuditData: AUDIT } } } }, 'visitor-workbench'],
		'a finding draft alone': [{ tabs: [{ id: 1, url: page }], sites: { 'http://127.0.0.1:8123': { local: { 'fettle:finding-draft:one': '{}' } } } }, 'visitor-workbench'],
		'a page on this computer beside a closed Workbench': [{ tabs: [{ id: 1, url: page }], sites: kept }, 'visitor-workbench'],
		'a page on this computer beside an open Workbench': [{ tabs: [{ id: 1, url: page }, { id: 2, url: 'http://127.0.0.1:8123/', workbench: true }] }, 'visitor-workbench'],
		'a frame that is the Workbench': [{ tabs: [{ id: 1, url, frames: [{ url: 'https://copy.example.org/wb/', workbench: true }] }], sites: { 'https://copy.example.org': audits } }, 'visitor-workbench'],
		'a frame beside a closed Workbench': [{ tabs: [{ id: 1, url, frames: [{ url: page }] }], sites: kept }, 'visitor-workbench'],
		'a page whose databases cannot be listed': [{ tabs: [{ id: 1, url: page, noDatabases: true }], sites: { 'http://127.0.0.1:8123': { databases: { a11yAudit: AUDIT } } } }, 'visitor-unsure'],
		'another tab there that does not answer': [{ tabs: [{ id: 1, url: page }, { id: 2, url: 'http://127.0.0.1:8123/', silent: true }] }, 'visitor-other-tab'],
	};
	for (const [name, [setup, code]] of Object.entries(cases)) {
		for (const act of ['review', 'run']) {
			const seen = browser(setup);
			const before = Object.fromEntries(Object.keys(setup.sites || {}).map(origin => [origin, structuredClone(seen.storeOf(origin))]));
			const answer = await seen[act]();
			assert.equal(answer.code, code, `${name}: ${act} is refused`);
			assert.ok(answer.error.includes(new URL(setup.tabs[0].frames?.[0].url || setup.tabs[0].url).host), `${name}: ${act} says which site`);
			for (const [origin, store] of Object.entries(before)) assert.deepEqual(seen.storeOf(origin), store, `${name}: the saved audit is still there after ${act}`);
			await new Promise(resolve => setTimeout(resolve, 120));
			assert.deepEqual(seen.reloads, [], `${name}: nothing reloads after ${act}`);
		}
	}

	// A site of the person's own on this computer, with the Workbench on another port.
	const own = browser({ tabs: [{ id: 1, url: 'http://127.0.0.1:3000/', frames: [{ url: 'https://sealed.example.net/', sealed: true }] }, { id: 2, url: 'http://127.0.0.1:8123/', workbench: true }],
		sites: { ...kept, 'http://127.0.0.1:3000': { local: { 'a11y-widget': 'on' }, databases: { shop: '1' } } } });
	assert.equal((await own.review()).ok, true);
	const cleared = await own.run();
	assert.equal(cleared.ok, true);
	assert.deepEqual([cleared.failed, cleared.incomplete[0].site], [1, 'sealed.example.net'], 'a frame that cannot answer is left alone and counted');
	assert.equal(own.storeOf('http://127.0.0.1:3000').local.size + own.storeOf('http://127.0.0.1:3000').databases.size, 0);
	assert.equal(own.storeOf('http://127.0.0.1:8123').databases.get('a11yAudit'), AUDIT);

	// The Workbench is opened on the address between the check and the clear.
	const late = browser({ tabs: [{ id: 1, url: page }], duringClear: storeOf => { storeOf(page).databases.set('a11yAudit', AUDIT); storeOf(page).local.set('a11yAuditData', AUDIT); } });
	assert.equal((await late.run()).incomplete[0].status, null);
	assert.equal(late.storeOf(page).databases.get('a11yAudit'), AUDIT);
	assert.equal(late.storeOf(page).local.get('a11yAuditData'), AUDIT);

	// The names the check looks for are the ones the Workbench stores under.
	const { databases, keys } = vm.runInNewContext(`${WORKBENCH_STORES}; WORKBENCH_STORES`, {});
	const root = path.join(__dirname, '../..');
	const workbench = fs.readdirSync(path.join(root, 'app')).filter(name => name.endsWith('.js')).map(name => fs.readFileSync(path.join(root, 'app', name), 'utf8')).join('\n');
	const opened = [...workbench.matchAll(/const \w*DB(?:_NAME)? = '([^']+)'/g)].map(match => match[1]);
	assert.deepEqual([...databases].sort(), opened.sort());
	for (const key of ['a11yAuditData', 'a11yAuditData_backup', 'a11yAuditStore', 'a11yLastSeenVersion', 'fettle:finding-draft:']) {
		assert.ok(workbench.includes(`'${key}'`) && new RegExp(keys).test(key), `${key} is one of the Workbench's own keys`);
	}
}

(async () => {
	const stale = route({ tab: { id: 4, url } });
	assert.equal((await stale.run(command)).code, 'visitor-page-changed');
	assert.equal(stale.calls.length, 0);
	const moved = route({ frames: [{ ...top, result: { ...top.result, url: url + '/new' } }, frame] });
	assert.equal((await moved.run(command)).code, 'visitor-page-changed');
	assert.equal(moved.calls.length, 1);

	const missing = route({ frames: [top] });
	assert.equal((await missing.run(command)).failed, 1);
	const blocked = route({ refused: ['frame'] });
	const outcome = await blocked.run(command);
	assert.equal(outcome.ok, true);
	assert.equal(outcome.failed, 1);
	assert.equal(outcome.incomplete[0].site, 'frames.example.test');
	assert.equal(outcome.incomplete[0].status, null);
	const dataLeft = await route({ statusByDocument: { frame: { ...storesCleared, files: 'remaining', databases: 'unconfirmed' } } }).run(command);
	assert.equal(dataLeft.failed, 1);
	assert.equal(dataLeft.incomplete[0].site, 'frames.example.test');
	assert.equal(dataLeft.incomplete[0].status.files, 'remaining');
	assert.equal(dataLeft.incomplete[0].status.databases, 'unconfirmed');
	const report = resultMessage({ result: dataLeft, url, loaded: true });
	const location = ScannerContent.text('visitor.frameAt', { site: 'frames.example.test' });
	assert.ok(report.includes(ScannerContent.text('visitor.reloaded', { site: 'example.test' })));
	assert.ok(report.includes(ScannerContent.text('visitor.remaining', { location, stores: ScannerContent.text('visitor.store.files') })));
	assert.ok(report.includes(ScannerContent.text('visitor.unconfirmed', { location, stores: ScannerContent.text('visitor.store.databases') })));
	const blockedReport = resultMessage({ result: outcome, url, loaded: true });
	assert.ok(blockedReport.includes(ScannerContent.text('visitor.unconfirmedResult')));
	assert.ok(!blockedReport.includes(ScannerContent.text('visitor.partial')));
	assert.equal(blocked.calls.length, 4);
	assert.deepEqual(blocked.calls.map(call => call.target.documentIds?.[0]), [undefined, 'top', 'frame', 'top']);
	assert.deepEqual(blocked.calls.map(call => call.args[0]), [undefined, url, frame.result.url, url]);

	const stranger = { frameId: 5, documentId: 'stranger', result: { url: 'https://adverts.example.net/', children: 0 } };
	const blank = { frameId: 6, documentId: 'blank', result: { url: 'about:blank', children: 0 } };
	const crowd = [{ ...top, result: { url, children: 3 } }, frame, stranger, blank];
	const named = await route({ frames: crowd }).sites(command);
	assert.deepEqual([...named.sites], ['adverts.example.net', 'frames.example.test']);
	assert.equal((await route({ tab: { id: 4, url } }).sites(command)).code, 'visitor-page-changed');
	const agreed = route({ frames: crowd });
	const partly = await agreed.run(command);
	assert.equal(partly.failed, 0);
	assert.equal(partly.leftAlone, 1);
	assert.deepEqual(agreed.calls.map(call => call.target.documentIds?.[0]), [undefined, 'top', 'frame', 'top']);

	await workbenchChecks();

	const storage = () => ({ length: 1, key: () => 'banner', clear() { this.length = 0; } });
	const documentElement = { getAttribute: () => null };
	const localStorage = storage();
	const sessionStorage = storage();
	const requests = [];
	const document = { documentElement };
	Object.defineProperty(document, 'cookie', {
		get: () => 'banner=1',
		set: value => { requests.push(value); },
	});
	const context = {
		document, location: new URL(url), localStorage, sessionStorage,
		indexedDB: { databases: async () => [] },
		caches: { keys: async () => [] },
		navigator: { storage: {} }, setTimeout, clearTimeout,
	};
	const clear = vm.runInNewContext(`((expectedUrl, workbench = NAMES) => (${functionSource('clearVisitorDocument', 'scanner-worker')})(expectedUrl, workbench, false))`, { ...context, NAMES });
	assert.equal(await clear('https://example.test/other'), null);
	assert.equal(localStorage.length, 1);
	assert.deepEqual({ ...await clear(url) }, { ...storesCleared, cookies: 'remaining' });
	assert.equal(localStorage.length, 0);
	assert.equal(sessionStorage.length, 0);
	assert.ok(requests.some(value => value.startsWith('banner=; Max-Age=0; Path=/library; Domain=example.test; Secure')));
	// A browser ignores a write without SameSite=None in a frame from another site.
	assert.ok(requests.length && requests.every(value => value.includes('; SameSite=None') && value.includes('; Secure')));
	const plain = { ...context, localStorage: storage(), sessionStorage: storage(), document: { documentElement, cookie: '' }, NAMES };
	delete plain.caches;
	const clearPlain = vm.runInNewContext(`(expectedUrl => (${functionSource('clearVisitorDocument', 'scanner-worker')})(expectedUrl, NAMES, false))`, plain);
	assert.deepEqual({ ...await clearPlain(url) }, storesCleared);
	console.log('First-time visitor names other sites, fences the clear and reload to confirmed documents, reports remaining data and never clears where the Workbench keeps audits.');
	process.exit(0);
})().catch(error => {
	console.error(error.stack);
	process.exit(1);
});
