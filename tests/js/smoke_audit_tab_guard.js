/* Focused smoke for the one-tab-per-audit guard and the persistent-storage
   request.
   Run: node tests/js/smoke_audit_tab_guard.js

   The open audit is one set of keys and every save writes all of it, so two
   tabs saving in turn would each overwrite the other's work. Two Workbench pages are
   booted here over one shared localStorage, one shared Web Locks manager and
   one shared BroadcastChannel bus – two tabs of one browser – and the smoke
   proves:
   - the first tab holds the audit and saves;
   - a second tab says the audit is open in another tab, names the action
     that takes it over, and writes nothing: not the audit, its timestamps or
     its backup, and leaving it asks nothing;
   - taking over stops the first tab, lands the change it still had waiting,
     and reloads the second tab, which reclaims the lock as it comes back;
   - a tab that returns long after it left asks like any other tab;
   - Clear all datain a tab that does not hold the audit says the other tab
     stops saving, changes nothing when declined, and when confirmed takes
     the audit over before clearing, so the holding tab's waiting change
     cannot land on the cleared store;
   - without Web Locks every tab saves;
   - persistent storage is asked for once, at the first change, and not by a
     tab that cannot save; a browser without the API is unaffected. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const COPY = WorkbenchCopy.auditTab;
const CLEAR_COPY = WorkbenchCopy.clearAll;
const { watchAppModals } = require('./helpers/app-modals');

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Waits for a condition rather than a fixed time: a loaded machine runs the
// booted pages slower than an idle one.
async function until(condition, limitMs = 5000) {
	const started = Date.now();
	while (!condition() && Date.now() - started < limitMs) await wait(10);
	return condition();
}

const AUDIT = {
	projectDetails: { 'project-title': 'Tab guard smoke', automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

// ---- One browser: shared storage, locks and channels -----------------------

function makeBrowser() {
	const store = new Map();
	const writes = {};
	const localStorageStub = {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => { writes[key] = (writes[key] || 0) + 1; store.set(key, String(value)); },
		removeItem: key => { store.delete(key); },
		key: index => Array.from(store.keys())[index] ?? null,
		clear: () => store.clear(),
	};
	Object.defineProperty(localStorageStub, 'length', { get: () => store.size });

	// A Web Locks manager to the specification's shape for the three options the
	// guard uses: ifAvailable, steal, and a plain request.
	const held = new Map();
	const locks = {
		request(name, options, callback) {
			const current = held.get(name);
			if (current && options.ifAvailable) return Promise.resolve().then(() => callback(null));
			if (current && options.steal) {
				held.delete(name);
				const error = new Error('The lock was stolen.');
				error.name = 'AbortError';
				current.reject(error);
			} else if (current) {
				return new Promise(() => {});
			}
			return new Promise((resolve, reject) => {
				const entry = { reject };
				held.set(name, entry);
				Promise.resolve().then(() => callback({ name, mode: 'exclusive' })).then(value => {
					if (held.get(name) === entry) held.delete(name);
					resolve(value);
				}, reject);
			});
		},
		query: () => Promise.resolve({ held: Array.from(held.keys()).map(name => ({ name })), pending: [] }),
	};

	const channels = new Set();
	function channelClass() {
		return class FakeBroadcastChannel {
			constructor(name) { this.name = name; this.listeners = new Set(); channels.add(this); }
			postMessage(data) {
				channels.forEach(other => {
					if (other !== this && other.name === this.name) {
						setTimeout(() => other.listeners.forEach(fn => fn({ data })), 5);
					}
				});
			}
			addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
			removeEventListener(type, fn) { this.listeners.delete(fn); }
			close() { channels.delete(this); }
		};
	}

	return { store, writes, localStorageStub, locks, held, channelClass };
}

function openTab(browser, options = {}) {
	const virtualConsole = new VirtualConsole();
	const tab = { reloaded: false, persistCalls: 0, warnings: [] };
	virtualConsole.on('jsdomError', err => {
		if (/navigation|reload/i.test(err && err.message || '')) { tab.reloaded = true; return; }
		console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const booted = bootWorkbench({
		virtualConsole,
		beforeScripts(window) {
			Object.defineProperty(window, 'localStorage', { value: browser.localStorageStub, configurable: true });
			if (options.locks !== false) Object.defineProperty(window.navigator, 'locks', { value: browser.locks, configurable: true });
			window.BroadcastChannel = browser.channelClass();
			if (options.storageApi !== false) {
				Object.defineProperty(window.navigator, 'storage', {
					configurable: true,
					value: {
						persisted: () => Promise.resolve(false),
						persist: () => { tab.persistCalls += 1; return Promise.resolve(true); },
					},
				});
			}
			if (options.reclaimAt) window.sessionStorage.setItem('fettleAuditTabReclaim', String(options.reclaimAt));
			// The rolling backup runs on an interval; it is driven by the checks,
			// not by the clock.
			const realSetInterval = window.setInterval.bind(window);
			window.setInterval = (fn, ms) => (ms >= 30000 ? realSetInterval(() => {}, 1e9) : realSetInterval(fn, ms));
		},
	});
	return Object.assign(tab, booted);
}

function notice(tab) {
	return tab.document.getElementById('audit-tab-notice');
}

function takeOverButton(tab) {
	return notice(tab).querySelector('button');
}

function pillText(tab) {
	const pill = tab.document.getElementById('save-status');
	return pill ? `${pill.textContent} ${pill.getAttribute('aria-label') || ''}` : '';
}

function type(tab, value) {
	const field = tab.document.getElementById('s-summary-text');
	field.value = value;
	field.dispatchEvent(new tab.window.Event('input', { bubbles: true }));
}

function storedSummary(browser) {
	const stored = JSON.parse(browser.store.get('a11yAuditData') || 'null');
	return stored && stored.checklist && stored.checklist['s-summary-text'] ? stored.checklist['s-summary-text'].details : '';
}

function unloadPrompted(tab) {
	const event = new tab.window.Event('beforeunload', { cancelable: true });
	tab.window.dispatchEvent(event);
	return event.defaultPrevented;
}

(async () => {
	console.log('One tab per audit');
	const browser = makeBrowser();
	browser.store.set('a11yAuditData', JSON.stringify(AUDIT));

	// ---- the first tab holds the audit ----
	const first = openTab(browser);
	await until(() => browser.held.size === 1);
	check(!notice(first).textContent.trim(), 'the first tab shows no other-tab notice');
	check(browser.held.size === 1, 'the first tab holds the audit lock');
	check(first.persistCalls === 0, 'opening the Workbench asks nothing about persistent storage');
	type(first, 'Written in the first tab.');
	await wait(450);
	check(storedSummary(browser) === 'Written in the first tab.', 'the first tab saves its changes');
	check(first.persistCalls === 1, 'the first change asks for persistent storage');
	type(first, 'Written in the first tab, again.');
	await wait(450);
	check(first.persistCalls === 1, 'persistent storage is asked for once');

	// ---- a second tab writes nothing ----
	const second = openTab(browser);
	await until(() => notice(second).textContent.trim());
	check(notice(second).textContent.includes(COPY.heldElsewhere), 'the second tab says the audit is open in another tab');
	check(!!takeOverButton(second) && takeOverButton(second).textContent.trim() === COPY.takeOver,
		'the notice names the action that takes the audit over');
	check(pillText(second).includes(COPY.saveStatusShort), 'the save status says this tab is not saving');
	check(notice(second).compareDocumentPosition(second.document.getElementById('main-content')) & second.window.Node.DOCUMENT_POSITION_FOLLOWING,
		'the notice stands above the audit it governs');
	const auditBefore = browser.store.get('a11yAuditData');
	const modifiedBefore = browser.store.get('a11yLastModified');
	const backupWritesBefore = browser.writes.a11yAuditData_backup || 0;
	type(second, 'Typed in the second tab.');
	await wait(450);
	second.window.dispatchEvent(new second.window.Event('focusout'));
	second.window.dispatchEvent(new second.window.Event('pagehide'));
	check(browser.store.get('a11yAuditData') === auditBefore, 'a change in the second tab leaves the stored audit as the first tab wrote it');
	check(browser.store.get('a11yLastModified') === modifiedBefore, 'the second tab writes no modified time');
	check((browser.writes.a11yAuditData_backup || 0) === backupWritesBefore, 'the second tab writes no backup');
	check(second.persistCalls === 0, 'a tab that cannot save asks nothing about persistent storage');
	check(!unloadPrompted(second), 'leaving the second tab asks nothing');

	// ---- taking over ----
	type(first, 'Still waiting in the first tab.');
	takeOverButton(second).dispatchEvent(new second.window.Event('click', { bubbles: true }));
	await until(() => second.reloaded);
	check(storedSummary(browser) === 'Still waiting in the first tab.', 'the change the first tab still had waiting is saved before the takeover');
	check(notice(first).textContent.includes(COPY.heldElsewhere), 'the first tab now says the audit is open in another tab');
	check(pillText(first).includes(COPY.saveStatusShort), 'the first tab\'s save status says it is not saving');
	check(second.reloaded, 'the tab taking over reloads to work from the saved audit');
	const reclaimAt = Number(second.window.sessionStorage.getItem('fettleAuditTabReclaim'));
	check(reclaimAt > 0, 'the tab taking over marks itself to reclaim the lock as it reloads');
	const auditAfterTakeover = browser.store.get('a11yAuditData');
	type(first, 'Typed after the takeover.');
	await wait(450);
	check(browser.store.get('a11yAuditData') === auditAfterTakeover, 'the first tab stops writing once the audit is taken over');

	// The reload: the stolen lock may still be held by the document going away.
	const reloadedSecond = openTab(browser, { reclaimAt });
	await wait(50);
	check(!notice(reloadedSecond).textContent.trim(), 'the reloaded tab takes the audit back without a notice');
	type(reloadedSecond, 'Written after the reload.');
	await wait(450);
	check(storedSummary(browser) === 'Written after the reload.', 'the reloaded tab saves');

	// A mark from long ago is not a reload.
	const late = openTab(browser, { reclaimAt: Date.now() - 60 * 60 * 1000 });
	await until(() => notice(late).textContent.trim());
	check(notice(late).textContent.includes(COPY.heldElsewhere), 'a tab coming back long after it left asks like any other tab');

	// ---- Clear all datain a tab that does not hold the audit ----
	const clearButton = late.document.getElementById('clear-all-btn');
	const declined = watchAppModals(late.window, { confirmAnswer: false });
	clearButton.dispatchEvent(new late.window.Event('click'));
	await until(() => declined.state.dialogs.length > 0);
	declined.stop();
	await wait(50);
	check(declined.state.dialogs[0] === CLEAR_COPY.heldElsewhereMessage,
		'Clear all datain a tab that does not hold the audit says the other tab stops saving');
	check(!!browser.store.get('a11yAuditData') && !late.reloaded && !notice(reloadedSecond).textContent.trim(),
		'declining it leaves the stored audit and the tab holding it as they were');
	type(reloadedSecond, 'Waiting in the holding tab.');
	const accepted = watchAppModals(late.window, { confirmAnswer: true });
	clearButton.dispatchEvent(new late.window.Event('click'));
	await until(() => late.reloaded);
	accepted.stop();
	check(late.reloaded && !browser.store.has('a11yAuditData') && !browser.store.has('a11yAuditData_backup') && !browser.store.has('a11yLastModified'),
		'confirming it clears the stored audit, its backup and its timestamps, then reloads');
	check(notice(reloadedSecond).textContent.includes(COPY.heldElsewhere),
		'the tab that held the audit is taken over first and says the audit is open in another tab');
	check(Number(late.window.sessionStorage.getItem('fettleAuditTabReclaim')) > 0,
		'the clearing tab marks itself to keep the audit as it reloads');
	type(reloadedSecond, 'Typed after the clear.');
	await wait(450);
	check(!browser.store.has('a11yAuditData'), 'the tab that held the audit writes nothing back over the cleared store');
	[first, second, reloadedSecond, late].forEach(tab => tab.close());

	// ---- without Web Locks or the storage API ----
	const plain = makeBrowser();
	plain.store.set('a11yAuditData', JSON.stringify(AUDIT));
	const one = openTab(plain, { locks: false, storageApi: false });
	const two = openTab(plain, { locks: false, storageApi: false });
	await wait(50);
	check(!notice(one).textContent.trim() && !notice(two).textContent.trim(), 'without Web Locks no tab shows the notice');
	type(two, 'Saved without locks.');
	await wait(450);
	check(storedSummary(plain) === 'Saved without locks.', 'without Web Locks or the storage API every tab saves');
	one.close();
	two.close();

	if (failures) {
		console.error(`\n${failures} tab guard check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll tab guard checks passed.');
	process.exit(0);
})();
