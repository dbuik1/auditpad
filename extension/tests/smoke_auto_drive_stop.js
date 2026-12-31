// why-test: bug – closing the automatic scan's tab listed every page not yet
// visited as failed, and a second start lost the first drive's Stop.
//
// The automatic scan walks pages in one tab. Closing that tab is a natural way
// to stop it, but each remaining page's navigation then failed and was listed
// as a page that did not load. A second start while one ran shared the same
// stop flag and reset it, so a Stop aimed at the first drive was lost. Runs the
// worker's real autoDriveScan in a vm with stub tab and storage APIs, because
// the worker does not load whole in Node.
//
// Run: node extension/tests/smoke_auto_drive_stop.js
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

const workerSource = fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');
const guardLine = (workerSource.match(/^let autoDriveRunning = false;$/m) || [''])[0];

function driveContext({ closeAfter, holdFirst }) {
	const targets = ['a', 'b', 'c', 'd'].map(name => ({ url: `https://example.test/${name}` }));
	const states = [];
	let open = false;
	let visits = 0;
	let release = null;
	let current = '';
	const held = new Promise(resolve => { release = resolve; });
	const context = vm.createContext({
		Promise, String, Number, Array, Error, Object,
		WorkbenchPageIdentity: require('../../app/workbench-page-identity.js'),
		ScannerSessionMerge: require('../shared/session-merge.js'),
		chrome: {
			storage: { local: { set: () => Promise.resolve(), get: () => Promise.resolve({}) } },
			tabs: {
				create: ({ url }) => { open = true; current = url; return Promise.resolve({ id: 5 }); },
				update: (id, { url }) => { if (!open) return Promise.reject(new Error('No tab with id: 5.')); current = url; return Promise.resolve({ id: 5 }); },
				get: () => (open ? Promise.resolve({ id: 5, url: current }) : Promise.reject(new Error('No tab with id: 5.'))),
				remove: () => { open = false; return Promise.resolve(); },
			},
		},
		getSession: () => Promise.resolve({ samplePlan: targets, pages: {} }),
		ScannerSamplePlan: { pendingTargets: () => targets },
		autoDriveCancelled: () => Promise.resolve(false),
		setAutoDriveState: state => { states.push(state); return Promise.resolve(); },
		waitForTabLoad: () => (open ? Promise.resolve() : Promise.reject(new Error('No tab with id: 5.'))),
		sleep: () => Promise.resolve(),
		tabUrlIsWorkable: () => Promise.resolve(true),
		scanTab: async () => {
			visits += 1;
			if (holdFirst && visits === 1) await held;
			if (visits === closeAfter) open = false;
		},
	});
	const run = `async function driveTabOpen(tabId) ${functionBody(workerSource, 'driveTabOpen')}\nasync function runAutoDrive(options) ${functionBody(workerSource, 'runAutoDrive')}\n`;
	vm.runInContext(`${guardLine}\n${run}async function autoDriveScan(options) ${functionBody(workerSource, 'autoDriveScan')}`, context);
	return { context, states, release };
}

(async () => {
	check('the worker keeps one automatic scan at a time', !!guardLine);

	// The auditor closes the tab while the second page is scanned.
	const closed = driveContext({ closeAfter: 2 });
	const result = await vm.runInContext('autoDriveScan()', closed.context);
	const failed = result.results.filter(entry => !entry.ok);
	check('pages after a closed tab are not listed as failed', failed.length === 0);
	check('the drive reports the pages it scanned before the tab closed', result.results.length === 2);
	const last = closed.states[closed.states.length - 1];
	check('the drive ends inactive', !!last && last.active === false);
	check('and says it stopped early', last?.cancelled === true && last.cleared === false);

	// Stop is pressed during the last page's screenshots.
	const stopped = driveContext({});
	let visited = 0;
	stopped.context.scanTab = async () => { visited += 1; };
	stopped.context.autoDriveCancelled = async () => visited === 4;
	await vm.runInContext('autoDriveScan()', stopped.context);
	const end = stopped.states[stopped.states.length - 1];
	check('a Stop during the last page is reported as a stop', visited === 4 && end?.cancelled === true && end.results.length === 4);

	// A second start while the first is running.
	const busy = driveContext({ holdFirst: true });
	const first = vm.runInContext('autoDriveScan()', busy.context);
	await new Promise(resolve => setTimeout(resolve, 0));
	let refused = null;
	try { await vm.runInContext('autoDriveScan()', busy.context); } catch (error) { refused = error; }
	check('a second automatic scan is refused while one runs', !!refused);
	busy.release();
	await first;
	let again = null;
	try { again = await vm.runInContext('autoDriveScan()', busy.context); } catch (error) { again = error; }
	check('a new automatic scan starts once the first has ended', !!again && again.ok === true);

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('auto drive stop smoke passed');
})();
