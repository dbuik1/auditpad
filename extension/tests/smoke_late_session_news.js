// why-test: bug – a finding saved while a scan was saving was deleted by the next save
//
// Runs the worker's and the panel's own save code against one stub store that
// answers each read, write, message and change event in a seeded random order.
// Everything added by either side must still be stored at the end, and the
// panel's copy must match the store.
//
// Run: node extension/tests/smoke_late_session_news.js [orders] [first seed]
'use strict';
const path = require('path');
const vm = require('vm');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

const shared = name => require(path.join(__dirname, '..', 'shared', name));
const Merge = shared('session-merge.js');
const Helpers = shared('helpers.js');
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const sources = (names, realm) => names.map(name => {
	const source = functionSource(name, realm);
	if (!source) throw new Error(`${name} is missing from ${realm}`);
	return source;
}).join('\n');
const WORKER = sources(['getSession', 'getSessionForKey', 'defaultSession', 'opaqueIdentity', 'stampedSessionKey', 'stampSessionKey', 'stampSessionBaseline', 'stampWorkerWrite', 'setSession', 'writePanelSession'], 'scanner-worker');
const PANEL = sources(['ensureSession', 'adoptSession', 'saveSession', 'followStoredSession', 'followSessionChange'], 'scanner-panel');
const PAGE = 'https://example.test/';
const finding = id => ({ id, ruleId: id, status: 'violation', description: id, wcagCriteria: [], pageUrl: PAGE, elements: [], occurrences: [] });

async function runOrder(seed) {
	let state = Math.imul(seed, 2654435761) >>> 0;
	const pick = count => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return (state >>> 8) % count;
	};
	const waiting = [];
	const turn = () => new Promise(resolve => waiting.push(resolve));
	const data = { session: { runId: 'run-1', identityVersion: 1, settings: {}, pages: {}, findings: [finding('before')], samplePlan: [] } };
	let report = () => {};
	const store = {
		get: async key => { await turn(); return clone(key in data ? { [key]: data[key] } : {}); },
		set: async values => { await turn(); Object.assign(data, clone(values)); report(clone(data.session)); },
	};
	const common = { console, Date, Math, ScannerSessionMerge: Merge, ScannerGuided: shared('guided.js'), ScannerScanReconcile: shared('scan-reconcile.js'), sessionStore: () => store };
	const worker = vm.createContext({
		...common, crypto, SCANNER_VERSION: '0', SESSION_KEY_STAMP: Symbol('key'), SESSION_BASELINE_STAMP: Symbol('baseline'),
		PANEL_SESSION_KEYS: new Set(['session']),
		chrome: { storage: { local: { get: async () => ({}) } } },
		ScannerOrganisationPack: { STORAGE_KEY: 'organisationPack', importedDocuments: () => [], normaliseRecord: () => null },
		composePackSources() {}, sessionStorageKey: async () => 'session', withSessionWriteLock: Helpers.createKeyedLock(),
	});
	vm.runInContext(WORKER, worker);
	const panel = vm.createContext({
		...common, session: null, sessionBaseline: Merge.snapshot(null), logRevision: 0, panelSettings: {}, latestOwnRev: null, sessionTurn: 0, ownWriteRevs: new Set(),
		sessionStorageKey: () => 'session', withPanelSessionWriteLock: Helpers.createKeyedLock(),
		guidedRouteSessionAdopted() {}, syncPackAtMatrixOn() {}, showSaveFailed() {},
		chrome: { runtime: { sendMessage: async message => {
			const sent = clone(message);
			await turn();
			const answer = await worker.writePanelSession(sent);
			await turn();
			return answer;
		} } },
	});
	vm.runInContext(PANEL, panel);
	// Chrome delivers change events in order, but at any time after the write.
	let events = Promise.resolve();
	report = value => { events = events.then(turn).then(() => { panel.followSessionChange(value); }); };

	const findings = ['before'];
	const pages = [];
	let count = 0;
	const scan = async () => {
		const id = `scan${++count}`;
		const session = await worker.getSession();
		session.findings.push(finding(id));
		await worker.setSession(session);
		findings.push(id);
	};
	const edit = async () => {
		const id = `panel${++count}`;
		panel.ensureSession();
		panel.session.findings = panel.session.findings.concat([finding(id)]);
		panel.session.samplePlan = panel.session.samplePlan.concat([{ url: `${PAGE}${id}`, name: id }]);
		findings.push(id);
		pages.push(id);
		await panel.saveSession();
	};
	const writer = async () => {
		for (let i = 0; i < 2; i++) {
			await turn();
			await (pick(2) ? edit() : scan());
		}
	};
	let finished = false;
	let failure = null;
	(async () => {
		panel.adoptSession((await store.get('session')).session);
		await Promise.all([writer(), writer(), writer()]);
		await events;
	})().then(() => { finished = true; }, error => { finished = true; failure = error; });
	for (let idle = 0; !finished && idle < 30;) {
		await new Promise(resolve => setImmediate(resolve));
		if (!waiting.length) { idle += 1; continue; }
		idle = 0;
		waiting.splice(pick(waiting.length), 1)[0]();
	}
	if (failure) throw failure;
	if (!finished) return 'the writers never finished';
	const ids = session => new Set(session.findings.map(item => item.id));
	const stored = ids(data.session);
	const shown = ids(panel.session);
	const names = new Set(data.session.samplePlan.map(item => item.name));
	const lost = findings.filter(id => !stored.has(id)).concat(pages.filter(id => !names.has(id)).map(id => `page ${id}`));
	if (lost.length) return `lost ${lost.join(', ')}`;
	const unseen = [...stored].filter(id => !shown.has(id));
	return unseen.length ? `not in the panel: ${unseen.join(', ')}` : '';
}

/* The panel alone, with each answer and change event given by hand. */
function panelByHand() {
	const answers = [];
	const panel = vm.createContext({
		console, Date, Math, ScannerSessionMerge: Merge, ScannerGuided: shared('guided.js'), session: null, sessionBaseline: Merge.snapshot(null), logRevision: 0, panelSettings: {}, latestOwnRev: null, sessionTurn: 0, ownWriteRevs: new Set(),
		sessionStorageKey: () => 'session', withPanelSessionWriteLock: Helpers.createKeyedLock(), guidedRouteSessionAdopted() {}, syncPackAtMatrixOn() {}, showSaveFailed() {},
		sessionStore: () => ({ get: async () => ({}), set: async () => { panel.wroteItself = true; } }),
		chrome: { runtime: { sendMessage: message => new Promise(resolve => answers.push({ message: clone(message), resolve })) } },
	});
	vm.runInContext(PANEL, panel);
	return { panel, answers };
}

const audit = (runId, ids, writes) => ({ runId, identityVersion: 1, settings: {}, pages: {}, findings: ids.map(finding), samplePlan: [], ...(writes ? { writes } : {}) });
const settle = () => new Promise(resolve => setImmediate(resolve));

async function savesAcrossAudits() {
	const wrong = [];
	for (const [name, next] of [['cleared', null], ['replaced', audit('run-2', ['two'])]]) {
		for (const answerFirst of [true, false]) {
			for (const taken of [true, false]) {
				const { panel, answers } = panelByHand();
				panel.adoptSession(audit('run-1', ['one']));
				panel.saveSession();
				await settle();
				const { message, resolve } = answers[0];
				const event = { ...message.session, rev: message.rev, writes: 1, findings: [finding('one'), finding('scanned')] };
				const answer = async () => { resolve(taken ? { ok: true, written: message.rev, writes: 1 } : { ok: false }); await settle(); await settle(); };
				if (answerFirst && !taken) continue;
				if (answerFirst) await answer();
				panel.adoptSession(clone(next));
				if (!answerFirst) await answer();
				if (taken) panel.followSessionChange(event);
				const at = `${name}, ${answerFirst ? 'answered before' : 'answered after'}, ${taken ? 'saved' : 'refused'}`;
				if ((panel.session?.runId || null) !== (next?.runId || null)) wrong.push(`${at}: the last audit came back`);
				if (!Merge.sameContent(panel.sessionBaseline, clone(next))) wrong.push(`${at}: the next save would compare against the last audit`);
				if (panel.wroteItself) wrong.push(`${at}: the refused save was written after the change`);
			}
		}
	}
	return wrong;
}

/* The change event of a later write can come before the answer to a save. */
async function answerAfterLaterNews() {
	const { panel, answers } = panelByHand();
	panel.adoptSession(audit('run-1', ['one'], 1));
	panel.saveSession();
	await settle();
	const { message, resolve } = answers[0];
	panel.followSessionChange({ ...message.session, rev: message.rev, writes: 2 });
	panel.followSessionChange({ ...audit('run-1', ['one', 'scanned'], 3), rev: 'worker-1' });
	resolve({ ok: true, written: message.rev, writes: 2 });
	await settle();
	return panel.sessionBaseline.writes === 3 ? [] : ['an old answer moves the comparison back, so a finding deleted elsewhere returns'];
}

(async () => {
	const wrong = [...await savesAcrossAudits(), ...await answerAfterLaterNews()];
	if (wrong.length) {
		console.error(`  FAIL ${wrong.join('\n  FAIL ')}`);
		process.exit(1);
	}
	console.log('  OK a save still in flight leaves a cleared or replaced audit alone');
	const orders = Number(process.argv[2]) || 400;
	const first = Number(process.argv[3]) || 1;
	const bad = [];
	for (let seed = first; seed < first + orders; seed++) {
		const problem = await runOrder(seed);
		if (problem) bad.push(`seed ${seed}: ${problem}`);
	}
	if (bad.length) {
		console.error(`  FAIL ${bad.length} of ${orders} orders lose or hide work\n    ${bad.slice(0, 5).join('\n    ')}`);
		process.exit(1);
	}
	console.log(`  OK ${orders} orders of overlapping saves keep every finding and sample page`);
})().catch(error => { console.error(error); process.exit(2); });
