// why-test: bug – closing the panel in one window stopped the element
// inspector and live watch in every other window.
//
// The panel holds a named port to the worker while it is open. When the port
// closed, the worker stopped the live tool modes in every normal window,
// although the panel's own close message already scopes the same clean-up to
// its window. The panel now tells the worker its window over the port, and the
// port's clean-up asks that window alone. Runs the worker's real onConnect
// listener and the panel's real connectPanelPort in a vm with stub chrome
// APIs, because neither file loads whole in Node.
//
// Run: node extension/tests/smoke_panel_close_scope.js
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { functionBody } = require('../../tests/js/helpers/source-text.js');

let failures = 0;
function check(message, condition) {
	if (condition) console.log(`  OK ${message}`);
	else { console.error(`  FAIL ${message}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const workerSource = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const panelSource = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function fakePort(name) {
	const disconnect = [];
	const message = [];
	return {
		name,
		posted: [],
		onDisconnect: { addListener(fn) { disconnect.push(fn); } },
		onMessage: { addListener(fn) { message.push(fn); } },
		postMessage(value) { this.posted.push(value); },
		deliver(value) { message.forEach(fn => fn(value)); },
		close() { disconnect.forEach(fn => fn()); },
	};
}

(async () => {
	// ---- The panel names its window over the port ----
	const panelPort = fakePort('a11y-panel');
	const panelContext = vm.createContext({
		Promise, Number, setTimeout: () => 0,
		chrome: {
			runtime: { connect: () => panelPort },
			windows: { getCurrent: () => Promise.resolve({ id: 7, type: 'normal' }) },
		},
	});
	vm.runInContext(`function connectPanelPort() ${functionBody(panelSource, 'connectPanelPort')}\nconnectPanelPort();`, panelContext);
	await flush(); await flush();
	check('the panel tells the worker its window over the port', panelPort.posted.some(value => value && value.windowId === 7));

	// ---- The worker clears that window alone when the port closes ----
	const start = workerSource.indexOf('chrome.runtime.onConnect.addListener(');
	const listenerSource = workerSource.slice(start, workerSource.indexOf('\n});', start) + 4);
	const stopped = [];
	let onConnect = null;
	const workerContext = vm.createContext({
		Promise, Number,
		chrome: { runtime: { onConnect: { addListener(fn) { onConnect = fn; } } } },
		setCardCollapsed: () => Promise.resolve(),
		hideCardEverywhere: () => Promise.resolve(),
		takeArmedFocusHandover: () => Promise.resolve(null),
		runFocusHandover: () => Promise.resolve(null),
		handoverStrandedTheKeyboard: () => false,
		maybeShowCard: () => Promise.resolve(),
		announceStrandedKeyboard: () => Promise.resolve(),
		stopLiveHelperModesInWindow: windowId => { stopped.push(windowId); return Promise.resolve([]); },
	});
	vm.runInContext(listenerSource, workerContext);
	check('the worker listens for the panel port', typeof onConnect === 'function');

	const workerPort = fakePort('a11y-panel');
	onConnect(workerPort);
	workerPort.deliver({ windowId: 7 });
	workerPort.close();
	for (let i = 0; i < 5; i += 1) await flush();
	check('closing the panel stops the live tools in its own window only', stopped.length === 1 && stopped[0] === 7);

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('panel close scope smoke passed');
	process.exit(0);
})();
