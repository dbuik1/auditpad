// why-test: data loss – answers, entries and cleared audits crossed between
// two panels and a scan that were saving at the same moment.
//
// Two panels and the worker run their own save, follow and clear code against
// one stub store that answers each read, write, message and change event in a
// seeded random order. At the end the last answer and every entry, page and
// finding must be stored and shown, and nothing from before a Clear may be.
//
// Run: node extension/tests/smoke_answer_orders.js [orders] [first seed]
'use strict';
const path = require('path');
const vm = require('vm');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

const shared = name => require(path.join(__dirname, '..', 'shared', name));
const Merge = shared('session-merge.js');
const Helpers = shared('helpers.js');
const Guided = shared('guided.js');
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const sources = (names, realm) => names.map(name => {
	const source = functionSource(name, realm);
	if (!source) throw new Error(`${name} is missing from ${realm}`);
	return source;
}).join('\n');
const WORKER = sources(['getSession', 'getSessionForKey', 'defaultSession', 'opaqueIdentity', 'stampedSessionKey', 'stampSessionKey', 'stampSessionBaseline', 'stampWorkerWrite', 'setSession', 'writePanelSession', 'clearPanelSession'], 'scanner-worker');
const PANEL = sources(['ensureSession', 'adoptSession', 'saveSession', 'clearStoredSession', 'readStoredSession', 'followStoredSession', 'followSessionChange', 'followSessionNews'], 'scanner-panel');
const PAGE = 'https://example.test/';

async function runOrder(seed) {
	let state = Math.imul(seed, 2654435761) >>> 0;
	const pick = count => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return (state >>> 8) % count;
	};
	// The shape of the run: what the panels do, whether one of them clears,
	// whether the worker takes the writes, and whether an audit has been started.
	const logging = seed % 2 === 0;
	const clearing = seed % 3 === 0;
	const direct = seed % 5 === 0;
	const first = { runId: 'run-1', identityVersion: 1, settings: {}, pages: {}, findings: [], samplePlan: [], guided: Guided.defaultGuided(), writes: 1 };

	const waiting = [];
	const turn = () => new Promise(resolve => waiting.push(resolve));
	const data = seed % 7 ? { session: first } : {};
	let era = 0;
	const ids = session => new Set(!session ? [] : session.findings.map(item => item.id)
		.concat(session.samplePlan.map(item => item.name), session.guided.peopleContent.map(item => item.id)));
	const cleared = new Set();
	const reports = [];
	const report = value => reports.forEach(tell => tell(clone(value)));
	const store = {
		get: async key => { await turn(); return clone(key in data ? { [key]: data[key] } : {}); },
		set: async values => { await turn(); Object.assign(data, clone(values)); report(data.session); },
		remove: async key => { await turn(); if (key in data) { ids(data[key]).forEach(id => cleared.add(id)); delete data[key]; era += 1; report(undefined); } },
	};
	const merge = Object.assign({}, Merge);
	const common = {
		console, Date, Math, ScannerSessionMerge: merge, ScannerGuided: Guided, ScannerScanReconcile: shared('scan-reconcile.js'),
		ScannerTutorial: { AUDIT_SESSION_KEY: 'session', sessionAreaFor: () => 'local' }, sessionStore: () => store,
	};
	const lock = Helpers.createKeyedLock();
	const worker = vm.createContext({
		...common, crypto, SCANNER_VERSION: '0', SESSION_KEY_STAMP: Symbol('key'), SESSION_BASELINE_STAMP: Symbol('baseline'), SESSION_NOT_STORED_STAMP: Symbol('not stored'),
		PANEL_SESSION_KEYS: new Set(['session']), autoDriveRunning: false,
		chrome: { storage: { local: { get: async () => ({}) } } },
		ScannerOrganisationPack: { STORAGE_KEY: 'organisationPack', importedDocuments: () => [], normaliseRecord: () => null },
		composePackSources() {}, sessionStorageKey: async () => 'session', withSessionWriteLock: lock,
	});
	vm.runInContext(WORKER, worker);
	function openPanel() {
		const panel = vm.createContext({
			...common, session: null, sessionBaseline: Merge.snapshot(null), logRevision: 0, panelSettings: {}, latestOwnRev: null, latestSave: null, saveUnderWay: null, sessionTurn: 0, ownWriteRevs: new Set(),
			sessionStorageKey: () => 'session', withPanelSessionWriteLock: Helpers.createKeyedLock(), withStoredSessionLock: lock,
			guidedRouteSessionAdopted() {}, syncPackAtMatrixOn() {}, showSaveFailed() {},
			chrome: { storage: { local: store }, runtime: { sendMessage: async message => {
				const sent = clone(message);
				await turn();
				const answer = sent.type === 'scanner:session-clear' ? await worker.clearPanelSession() : direct ? undefined : await worker.writePanelSession(sent);
				await turn();
				return answer;
			} } },
		});
		vm.runInContext(PANEL, panel);
		// Chrome delivers change events in order, but at any time after the write.
		panel.events = Promise.resolve();
		reports.push(value => { panel.events = panel.events.then(turn).then(() => panel.followSessionNews(value)); });
		return panel;
	}
	const panels = [openPanel(), openPanel()];

	const made = [];
	let answers = [];
	let count = 0;
	let clears = 0;
	let finishedClears = 0;
	const note = (kind, panel) => {
		const item = { id: `${kind}${++count}`, kind, era, sure: panel ? panel === panels[0] && clears === finishedClears || !clearing : !clearing };
		made.push(item);
		return item.id;
	};
	const scan = async () => {
		const id = note('scan');
		const started = await worker.getSession();
		await turn();
		const session = await worker.getSession(worker.stampedSessionKey(started), started);
		session.findings.push({ id, status: 'violation' });
		await worker.setSession(session);
	};
	const edit = async panel => {
		panel.ensureSession();
		const { session } = panel;
		if (panel === panels[0] && !logging) {
			const answer = ['yes', 'no', 'unsure'][pick(3)];
			answers.push({ answer, sure: clears === finishedClears });
			Guided.setPeopleCanAddAnswer(session.guided, answer);
		} else if (logging && pick(2)) {
			const kind = Object.keys(KINDS)[pick(Object.keys(KINDS).length)];
			Guided.setPeopleContent(session.guided, session.guided.peopleContent.concat([{ id: note('entry', panel), pageId: 'site-wide', who: 'staff', kinds: [kind], pictureText: '' }]));
		} else {
			const id = note('page', panel);
			session.samplePlan = session.samplePlan.concat([{ url: `${PAGE}${id}`, name: id }]);
		}
		await panel.saveSession();
	};
	const clear = async () => {
		clears += 1;
		const before = made.length;
		await panels[0].clearStoredSession();
		made.slice(0, before).forEach(item => { item.gone = true; item.sure = false; });
		answers = [];
		finishedClears += 1;
	};
	const writer = async (steps, act) => {
		for (let i = 0; i < steps; i += 1) { await turn(); await act(i); }
	};
	let finished = false;
	let failure = null;
	(async () => {
		for (const panel of panels) panel.adoptSession((await store.get('session')).session);
		await Promise.all([
			writer(4, () => edit(panels[0])), writer(3, () => edit(panels[0])), writer(3, () => edit(panels[1])), writer(2, scan),
			clearing ? writer(4, i => (i === 2 ? clear() : null)) : null,
		]);
		for (let quiet = 0; quiet < 3; quiet += 1) for (const panel of panels) { await panel.latestSave; await panel.events; }
	})().then(() => { finished = true; }, error => { finished = true; failure = error; });
	for (let idle = 0; !finished && idle < 30;) {
		await new Promise(resolve => setImmediate(resolve));
		if (!waiting.length) { idle += 1; continue; }
		idle = 0;
		waiting.splice(pick(waiting.length), 1)[0]();
	}
	if (failure) throw failure;
	if (!finished) return 'the writers never finished';

	const stored = ids(data.session);
	const lost = made.filter(item => item.sure && !stored.has(item.id));
	if (lost.length) return `lost ${lost.map(item => item.id).join(', ')}`;
	// What another panel had not saved yet was never in the audit cleared, so
	// that panel keeps it. A scan begun before the Clear leaves nothing.
	const back = made.filter(item => stored.has(item.id) && (cleared.has(item.id) || (item.kind === 'scan' && item.era < era)));
	if (back.length) return `came back after a Clear: ${back.map(item => item.id).join(', ')}`;
	for (const panel of panels) {
		const shown = ids(panel.session);
		const differs = [...stored].filter(id => !shown.has(id)).concat([...shown].filter(id => !stored.has(id)));
		if (differs.length) return `panel ${panels.indexOf(panel) + 1} and the store differ on ${differs.join(', ')}`;
		const answer = session => (session ? Guided.peopleCanAddAnswer(session.guided) : 'unsure');
		if (answer(panel.session) !== answer(data.session)) return `panel ${panels.indexOf(panel) + 1} shows ${answer(panel.session)}, the store has ${answer(data.session)}`;
		const last = answers.at(-1);
		if (last?.sure && answer(data.session) !== last.answer) return `the last answer was ${last.answer}, the store has ${answer(data.session)}`;
	}
	return '';
}

// Every kind an entry can have, so the capabilities worked out from the list
// are exercised as well.
const KINDS = Object.fromEntries(['plain', 'pictures', 'links', 'documents'].map(kind => [kind, true]));

(async () => {
	const orders = Number(process.argv[2]) || 600;
	const first = Number(process.argv[3]) || 1;
	const bad = [];
	for (let seed = first; seed < first + orders; seed += 1) {
		const problem = await runOrder(seed);
		if (problem) bad.push(`seed ${seed}: ${problem}`);
	}
	if (bad.length) {
		console.error(`  FAIL ${bad.length} of ${orders} orders lose, hide or bring back work\n    ${bad.slice(0, 12).join('\n    ')}`);
		process.exit(1);
	}
	console.log(`  OK ${orders} orders of two panels, a scan and a Clear keep every answer and entry, and nothing cleared comes back`);
})().catch(error => { console.error(error); process.exit(2); });
