// why-test: bug – a finding could not be logged in an audit nobody had started
// Runs the worker's own capture and session read over a stub store. The first
// finding starts the audit, and an audit cleared or replaced during a capture
// still refuses it.
//
// Run: node extension/tests/smoke_first_finding.js
'use strict';
const path = require('path');
const vm = require('vm');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

const SHARED = path.join(__dirname, '..', 'shared');
const shared = name => require(path.join(SHARED, name));
const NAMES = ['captureProblem', 'getSession', 'getSessionForKey', 'defaultSession', 'opaqueIdentity', 'stampedSessionKey', 'stampSessionKey', 'stampSessionBaseline', 'stampWorkerWrite'];
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
let failures = 0;
function check(ok, label, detail) {
	if (ok) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}`, detail ?? ''); }
}

async function capture(store, duringCapture = () => {}, { id, target, afterRead = () => {} } = {}) {
	let reads = 0;
	const context = vm.createContext({
		console, crypto, Date, Math, SCANNER_VERSION: '0', SESSION_KEY_STAMP: Symbol('key'), SESSION_BASELINE_STAMP: Symbol('baseline'), SESSION_NOT_STORED_STAMP: Symbol('not stored'),
		chrome: { storage: { local: { get: async () => ({}) } } },
		ScannerContent: shared('copy.js'), ScannerGuided: shared('guided.js'), ScannerSamplePlan: shared('sample-plan.js'),
		ScannerSessionMerge: shared('session-merge.js'), ScannerScanReconcile: shared('scan-reconcile.js'),
		ScannerOrganisationPack: { STORAGE_KEY: 'organisationPack', importedDocuments: () => [], normaliseRecord: () => null },
		composePackSources() {},
		sessionStorageKey: async () => 'session',
		sessionStore: () => ({
			get: async key => {
				const found = key in store ? { [key]: clone(store[key]) } : {};
				if (++reads === 1) afterRead();
				return found;
			},
			set: async values => { Object.assign(store, clone(values)); },
		}),
		withSessionWriteLock: (key, job) => job(),
		activePageTab: async () => ({ id: 3, url: 'https://example.test/', title: 'Home' }),
		tabUrlIsWorkable: async () => true,
		captureFindingImage: async () => { duringCapture(); return { ok: true, image: 'data:image/png;base64,AA==' }; },
		codedFailure: (code, error, cause) => ({ ok: false, error, cause }),
	});
	vm.runInContext(NAMES.map(name => functionSource(name, 'scanner-worker')).join('\n'), context);
	return context.captureProblem(id, false, target);
}

(async () => {
	{
		const store = {};
		const result = await capture(store);
		check(result.ok && store.session?.problemDraft?.url === 'https://example.test/', 'the first finding opens before anything is scanned or added', result);
		check(!!store.session?.runId, 'and the audit it starts has a scan id');
	}
	{
		const store = {};
		const result = await capture(store, () => { store.session = { runId: 'run-panel', pages: {}, findings: [], samplePlan: [{ url: 'https://example.test/about' }] }; });
		check(result.ok && !!store.session.problemDraft && store.session.runId === 'run-panel' && store.session.samplePlan.length === 1, 'a page added during the capture is kept, with its scan id', store.session);
	}
	{
		const store = { session: { runId: 'run-open', identityVersion: 1, pages: {}, findings: [] } };
		check((await capture(store, () => { delete store.session; })).ok === false && !store.session, 'an audit cleared during the capture stays cleared');
	}
	{
		const store = { session: { runId: 'run-open', identityVersion: 1, pages: {}, findings: [] } };
		check((await capture(store, () => { store.session = { runId: 'run-other', pages: {}, findings: [] }; })).ok === false && !store.session.problemDraft, 'an audit opened during the capture takes no finding from the last one');
	}
	{
		const store = { session: { runId: 'run-open', identityVersion: 1, pages: {}, findings: [{ id: 'old' }] } };
		const afterRead = () => { delete store.session; };
		check((await capture(store, undefined, { afterRead })).ok === false && !store.session, 'an audit cleared straight after it is read stays cleared', store.session);
	}
	{
		const store = { session: { runId: 'run-open', identityVersion: 1, pages: {}, findings: [] } };
		const afterRead = () => { delete store.session; };
		const duringCapture = () => { store.session = { runId: 'run-other', pages: {}, findings: [] }; };
		check((await capture(store, duringCapture, { afterRead })).ok === false && !store.session.problemDraft, 'nor does the audit that replaces it take the finding', store.session);
	}
	{
		const store = { session: { runId: 'run-open', identityVersion: 1, pages: {}, findings: [], problemDraft: { id: 'draft', url: 'https://example.test/' } } };
		const afterRead = () => { delete store.session; };
		check((await capture(store, undefined, { id: 'draft', afterRead })).ok === false && !store.session, 'and retaking its screenshot does not bring it back', store.session);
	}
	{
		const store = {};
		let attempted = false;
		const result = await capture(store, () => { attempted = true; }, { target: { tabId: 3, url: 'https://example.test/previous' } });
		check(!result.ok && !attempted && !store.session, 'a page change before the screenshot leaves the audit untouched');
	}
	if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
	console.log('\nThe first finding starts the audit.');
})().catch(error => { console.error(error); process.exit(2); });
