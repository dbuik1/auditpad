// why-test: bug – a panel save and a worker write that overlap lose one of them
//
// The audit session has two writers: the panel (what the auditor types) and
// the worker (scan results). Extension storage has no compare-and-set, so a
// write landing between the other writer's read and write was lost: a renamed
// page or a scan's finding vanished with no error. Drives the real
// sidepanel.html and sidepanel.js in jsdom against a storage stub that, like
// Chrome, reads the value when asked and answers later, and a stub worker that
// writes through the same keyed lock and shared merge the real worker uses.
//
// Run: node extension/tests/smoke_session_write_race.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

let failures = 0;
function check(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}
const wait = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const READ_DELAY_MS = 20;
const PAGE = 'https://example.test/';

async function bootPanel() {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
	const local = {
		session: { runId: 'run-smoke-1', settings: {}, pages: {}, findings: [], samplePlan: [{ url: PAGE, name: 'Home page' }], parked: [], rev: 'worker-0' },
		panelSettings: { tutorialDone: 'dismissed', panelView: 'session' },
	};
	const listeners = [];
	// Chrome takes the value when a read is asked for and answers later; a
	// write applies at once and reports to every listener, the writer's own
	// included.
	const area = (backing, name) => ({
		get: keys => {
			const out = {};
			(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in backing) out[k] = clone(backing[k]); });
			return new Promise(resolve => setTimeout(() => resolve(out), READ_DELAY_MS));
		},
		set: obj => {
			const changes = {};
			Object.keys(obj).forEach(k => { const value = clone(obj[k]); changes[k] = { oldValue: backing[k], newValue: value }; backing[k] = value; });
			setTimeout(() => listeners.forEach(fn => fn(clone(changes), name)), 0);
			return Promise.resolve();
		},
		remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete backing[k]; }); return Promise.resolve(); },
	});
	const localArea = area(local, 'local');
	const worker = { lock: null };
	win.chrome = {
		storage: { local: localArea, session: area({}, 'session'), onChanged: { addListener: fn => listeners.push(fn) } },
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: PAGE, title: 'Example' } });
				if (message && message.type === 'scanner:session-write') {
					const session = clone(message.session);
					session.rev = message.rev;
					return worker.lock(message.key, () => win.ScannerSessionMerge.writeMerged(localArea, message.key, session, clone(message.baseline)))
						.then(() => ({ ok: true, written: message.rev }));
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('no network in this smoke'));
	for (const file of SHARED) win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
	worker.lock = win.ScannerHelpers.createKeyedLock();
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await wait(); await wait();

	// The worker's own write, as setSession makes it: a copy read outside
	// the lock, a finding added, then the merged write under the lock.
	async function workerAddsFinding(id) {
		const read = (await localArea.get('session')).session;
		const baseline = win.ScannerSessionMerge.snapshot(read);
		read.findings.push({ id, status: 'violation', description: `Scan finding ${id}.`, ruleId: 'image-alt', wcagCriteria: [{ wcag: '1.1.1' }], elements: [], occurrences: [], pageUrl: PAGE });
		read.rev = `worker-${id}`;
		return worker.lock('session', () => win.ScannerSessionMerge.writeMerged(localArea, 'session', read, baseline));
	}
	return { win, doc: win.document, local, workerAddsFinding };
}

(async () => {
	const panel = await bootPanel();
	const { win, doc, local } = panel;
	const press = element => element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));

	const rename = doc.querySelector(`#coverage-list button[data-act="rename-page"]`);
	check(!!rename, 'the sample plan offers Rename page');
	if (!rename) { console.error(`${failures} check(s) failed`); process.exit(1); }
	press(rename);
	await wait();
	const input = doc.querySelector('#coverage-list input[data-rename-input]');
	const confirm = doc.querySelector('#coverage-list button[data-act="confirm-rename"]');
	check(!!input && !!confirm, 'the rename field and its confirm button open');
	if (!input || !confirm) { console.error(`${failures} check(s) failed`); process.exit(1); }

	// The scan's read is already out when the auditor confirms the name, so
	// both writes overlap.
	const scanWrite = panel.workerAddsFinding('f1');
	input.value = 'Renamed home page';
	press(confirm);
	await scanWrite;
	await wait(READ_DELAY_MS * 4); await wait(READ_DELAY_MS * 4);

	const stored = local.session;
	check(stored.samplePlan.some(entry => entry.name === 'Renamed home page'), `the store keeps the new page name (${JSON.stringify(stored.samplePlan)})`);
	check(stored.findings.some(finding => finding.id === 'f1'), `the store keeps the scan's finding (${stored.findings.map(f => f.id)})`);

	// A second scan finishes while the panel holds its copy: the panel
	// follows the store and keeps the name.
	await panel.workerAddsFinding('f2');
	await wait(READ_DELAY_MS * 4);
	const coverage = doc.getElementById('coverage-list').textContent;
	check(coverage.includes('Renamed home page'), 'the panel still shows the new page name after the scan writes');
	check(local.session.findings.length === 2 && local.session.samplePlan[0].name === 'Renamed home page', 'the store holds both findings and the name');

	// Two quick saves: the worker answers the first before its change event
	// reaches the panel, and the second changes the name back. The second
	// must not merge against the baseline from before the first.
	press(doc.querySelector('#coverage-list button[data-act="rename-page"]'));
	await wait();
	const again = doc.querySelector('#coverage-list input[data-rename-input]');
	const againConfirm = doc.querySelector('#coverage-list button[data-act="confirm-rename"]');
	again.value = 'Typo name';
	press(againConfirm);
	await wait(2);
	again.value = 'Renamed home page';
	press(againConfirm);
	await wait(READ_DELAY_MS * 4); await wait(READ_DELAY_MS * 4);
	check(local.session.samplePlan[0].name === 'Renamed home page', `a quick second save is not undone by the first (stored ${local.session.samplePlan[0].name})`);
	check(!doc.getElementById('coverage-list').textContent.includes('Typo name'), 'the panel shows what the store holds after two quick saves');

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('Session write race checks passed');
	process.exit(0);
})();
