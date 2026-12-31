'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../background/service-worker.js'), 'utf8');
// Execute the opener and its startup logic with Chrome APIs supplied by the smoke.
const start = source.search(/\bconst\s+PANEL_URL\s*=/);
const end = source.search(/\bfunction\s+defaultSession\s*\(/);
const opener = source.slice(start, end);

function startWorker(existingWindow) {
	const calls = [];
	const panelUrl = 'chrome-extension://made-up/sidepanel/sidepanel.html';
	let existing = existingWindow;
	let removed;
	const chrome = {
		storage: { local: { get: async () => ({ panelSettings: {} }) } },
		runtime: {
			getURL: () => panelUrl,
			getContexts: async () => existing ? [{ documentUrl: panelUrl, windowId: existing }] : [],
		},
		sidePanel: {
			setPanelBehavior: async () => {},
			open: async target => { calls.push(['side', target.tabId]); },
		},
		windows: {
			WINDOW_ID_NONE: -1,
			onRemoved: { addListener: listener => { removed = listener; } },
			get: async () => ({ type: 'popup' }),
			update: async id => { calls.push(['focus', id]); },
			create: async () => { calls.push(['create']); return { id: 42 }; },
		},
		action: { onClicked: { addListener() {} } },
	};
	const open = vm.runInNewContext(opener + '\nopenSidePanelNow;', { chrome });
	return { open, calls, close() { const id = existing; existing = null; removed(id); } };
}

async function main() {
	const restarted = startWorker(42);
	await restarted.open({ tabId: 7 });
	assert.deepEqual(restarted.calls, [['focus', 42]], 'a restarted worker focuses the existing Scanner window');
	restarted.close();
	const opened = restarted.open({ tabId: 7 });
	assert.deepEqual(restarted.calls, [['focus', 42], ['side', 7]], 'the docked opener calls Chrome before yielding');
	await opened;
	const ordinary = startWorker(null);
	await new Promise(resolve => setImmediate(resolve));
	const docked = ordinary.open({ tabId: 8 });
	assert.deepEqual(ordinary.calls, [['side', 8]], 'an ordinary gesture reaches Chrome synchronously');
	await docked;
	console.log('Recorder destinations and synchronous docked opening passed.');
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
