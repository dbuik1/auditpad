'use strict';

/* Smoke test — the tutorial's session isolation held across a position flip,
   worker side. Run with: node extension/tests/smoke_tutorial_isolation.js

   `ScannerTutorial.sessionKeyFor` keeps the tutorial off audit data, and
   `ScannerTutorial.sessionAreaFor` keeps the practice session in the
   browser's in-memory storage area, never in extension storage. But a
   worker operation is long: runScan awaits capture and contrast for seconds,
   so a getSession / setSession pair straddles a Take-the-tutorial or
   Leave-the-tutorial transition. Resolving the key a second time at write
   time would send practice findings to the audit, or a real page's scan to
   the scratch session. The worker therefore resolves the key at READ time and
   carries it to the write.

   This drives the worker's OWN getSession and setSession — the real source,
   loaded into a Node VM with a fake `chrome` — and flips `tutorialState`
   between a read and its write-back, in both directions. It also covers the
   storage listener's cold cache: a freshly woken worker has not read the
   position yet, and a scratch-session change must not be dropped meanwhile.

   Standalone, no test framework — asserts and exits explicitly, matching the
   project's smoke convention. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

const ROOT = path.join(__dirname, '..');
const WORKER_PATH = path.join(ROOT, 'background', 'service-worker.js');
const ScannerTutorial = require(path.join(ROOT, 'shared', 'tutorial.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }

/* A chrome stand-in. Only the pieces this smoke reasons about are real:
   storage.local and storage.session (plain objects with change events that
   name their area) and the toolbar badge
   (the observable the storage listener drives). Everything else answers as a
   namespace, a listener holder or a resolved promise, whichever the worker
   asks it for, so the whole file loads exactly as shipped. */
function stubNode() {
	const fn = function () { return Promise.resolve({}); };
	const children = new Map();
	return new Proxy(fn, {
		get(target, prop) {
			if (prop === 'then' || typeof prop === 'symbol') return undefined;
			if (prop === 'addListener' || prop === 'removeListener') return () => {};
			if (!children.has(prop)) children.set(prop, stubNode());
			return children.get(prop);
		},
		apply() { return Promise.resolve({}); },
	});
}

function namespace(overrides) {
	const children = new Map();
	return new Proxy(overrides, {
		get(target, prop) {
			if (prop in target) return target[prop];
			if (typeof prop === 'symbol') return undefined;
			if (!children.has(prop)) children.set(prop, stubNode());
			return children.get(prop);
		},
	});
}

function loadWorker(options) {
	const opts = options || {};
	const changeListeners = [];
	const badgeText = [];
	const writes = [];
	// One stand-in per storage area: `local` is extension storage on disk,
	// `session` the browser's in-memory area. Change events carry the area.
	function makeArea(areaName, seed) {
		const backing = Object.assign({}, seed || {});
		const area = {
			backing,
			get(keys) {
				// A worker woken by an event has not read the position yet: this
				// models the read that has not come back, so the cache stays cold.
				if (areaName === 'local' && opts.holdTutorialStateReads && String(keys) === 'tutorialState') return new Promise(() => {});
				const out = {};
				const list = keys == null ? Object.keys(backing) : (Array.isArray(keys) ? keys : [keys]);
				list.forEach(key => { if (key in backing) out[key] = clone(backing[key]); });
				return Promise.resolve(out);
			},
			set(patch) {
				const changes = {};
				Object.keys(patch).forEach(key => {
					writes.push(`${areaName}:${key}`);
					changes[key] = { oldValue: clone(backing[key]), newValue: clone(patch[key]) };
					backing[key] = clone(patch[key]);
				});
				changeListeners.forEach(listener => {
					try { listener(changes, areaName); } catch (err) { /* the worker's own listener */ }
				});
				return Promise.resolve();
			},
			remove(keys) {
				(Array.isArray(keys) ? keys : [keys]).forEach(key => { delete backing[key]; });
				return Promise.resolve();
			},
		};
		return area;
	}
	const local = makeArea('local', opts.storage);
	const memory = makeArea('session', opts.memory);
	const chrome = namespace({
		runtime: namespace({
			getManifest: () => ({ version: '0.0.0-smoke' }),
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			getContexts: () => Promise.resolve([]),
		}),
		storage: namespace({ local, session: memory, onChanged: { addListener: fn => changeListeners.push(fn) } }),
		action: namespace({
			setBadgeText: patch => { badgeText.push(String((patch && patch.text) || '')); return Promise.resolve(); },
		}),
	});
	const sandbox = {
		chrome,
		console: { log() {}, warn() {}, error() {} },
		setTimeout, clearTimeout, setInterval, clearInterval,
		crypto: require('crypto').webcrypto,
		fetch: () => Promise.reject(new Error('no network in this smoke')),
		navigator: { userAgent: 'smoke', userAgentData: null },
		AbortController, URL, TextDecoder, TextEncoder,
	};
	sandbox.globalThis = sandbox;
	sandbox.self = sandbox;
	const context = vm.createContext(sandbox);
	sandbox.importScripts = function (...files) {
		files.forEach(file => {
			const source = fs.readFileSync(path.join(ROOT, String(file).replace(/^\//, '')), 'utf8');
			vm.runInContext(source, context, { filename: String(file) });
		});
	};
	vm.runInContext(fs.readFileSync(WORKER_PATH, 'utf8'), context, { filename: 'service-worker.js' });
	return {
		sandbox,
		storage: local.backing,
		memory: memory.backing,
		local,
		writes,
		badgeText,
		fireChange: (changes, area) => changeListeners.forEach(listener => listener(changes, area || 'local')),
	};
}

const AUDIT = { settings: { includeTagStrip: true }, pages: {}, findings: [{ id: 'audit-finding' }], samplePlan: [], parked: [] };
const SCRATCH = { settings: { includeTagStrip: true }, pages: {}, findings: [{ id: 'practice-finding' }], samplePlan: [], parked: [] };
const RUNNING = { active: true, chapter: 'results', step: 1, startedAt: '2026-08-14T00:00:00.000Z' };

const AUDIT_KEY = ScannerTutorial.AUDIT_SESSION_KEY;
const SCRATCH_KEY = ScannerTutorial.SCRATCH_SESSION_KEY;

function findingIds(session) {
	return ((session && session.findings) || []).map(finding => finding.id).join(',');
}

(async () => {
	// ---- The worker loads at all, and its two session functions are reachable
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		check('the shipped worker loads in the smoke harness',
			typeof worker.sandbox.getSession === 'function' && typeof worker.sandbox.setSession === 'function');
	}

	// ---- Baseline: no tutorial running ----
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		const session = await worker.sandbox.getSession();
		check('with no tutorial the read comes from the audit session', findingIds(session) === 'audit-finding');
		session.findings.push({ id: 'ordinary-scan' });
		await worker.sandbox.setSession(session);
		check('with no tutorial the write goes to the audit session',
			findingIds(worker.storage[AUDIT_KEY]) === 'audit-finding,ordinary-scan');
		check('with no tutorial no scratch session is created', worker.storage[SCRATCH_KEY] === undefined && worker.memory[SCRATCH_KEY] === undefined);
		check('the carried key never reaches storage',
			Object.getOwnPropertySymbols(worker.storage[AUDIT_KEY]).length === 0
			&& !JSON.stringify(worker.storage[AUDIT_KEY]).includes('sessionStorageKey'));
	}

	// ---- Baseline: a tutorial running for the whole operation ----
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT), tutorialState: clone(RUNNING) }, memory: { [SCRATCH_KEY]: clone(SCRATCH) } });
		await settle();
		const auditBefore = JSON.stringify(worker.storage[AUDIT_KEY]);
		const session = await worker.sandbox.getSession();
		check('a running tutorial reads the scratch session', findingIds(session) === 'practice-finding');
		session.findings.push({ id: 'practice-scan' });
		await worker.sandbox.setSession(session);
		check('a running tutorial writes the scratch session',
			findingIds(worker.memory[SCRATCH_KEY]) === 'practice-finding,practice-scan');
		check('a running tutorial leaves the audit session byte-identical',
			JSON.stringify(worker.storage[AUDIT_KEY]) === auditBefore);
	}

	/* ---- THE STRADDLE, leave direction ----
	   A scan of the practice page is in flight when the auditor leaves the
	   tutorial. The findings in hand are the practice page's, so they must
	   land in the store they were read from — never on the audit. */
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT), tutorialState: clone(RUNNING) }, memory: { [SCRATCH_KEY]: clone(SCRATCH) } });
		await settle();
		const auditBefore = JSON.stringify(worker.storage[AUDIT_KEY]);
		const session = await worker.sandbox.getSession();
		session.findings.push({ id: 'practice-scan' });
		// Leave the tutorial while the capture loop is still running.
		await worker.local.set({ tutorialState: { active: false } });
		await settle();
		await worker.sandbox.setSession(session);
		check('an operation that read the scratch session writes it back after a leave',
			findingIds(worker.memory[SCRATCH_KEY]) === 'practice-finding,practice-scan');
		check('THE INVARIANT: a leave mid-operation leaves the audit session byte-identical',
			JSON.stringify(worker.storage[AUDIT_KEY]) === auditBefore,
			findingIds(worker.storage[AUDIT_KEY]));
	}

	/* ---- THE STRADDLE, start direction ----
	   A real page's scan is in flight when the auditor takes the tutorial. Its
	   findings belong to the audit and must reach it, and the scratch session
	   must not inherit them. */
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		const session = await worker.sandbox.getSession();
		session.findings.push({ id: 'real-scan' });
		await worker.local.set({ tutorialState: clone(RUNNING) });
		await settle();
		await worker.sandbox.setSession(session);
		check('an operation that read the audit session writes it back after a start',
			findingIds(worker.storage[AUDIT_KEY]) === 'audit-finding,real-scan');
		check('a start mid-operation puts nothing in the scratch session',
			worker.storage[SCRATCH_KEY] === undefined && worker.memory[SCRATCH_KEY] === undefined,
			findingIds(worker.memory[SCRATCH_KEY]));
	}

	/* ---- Two operations overlapping across the flip ----
	   The key travels with the session that was read, so two operations
	   started either side of the transition cannot cross-write, whatever
	   order they finish in. */
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		const beforeStart = await worker.sandbox.getSession();
		await worker.local.set({ tutorialState: clone(RUNNING) });
		await settle();
		const afterStart = await worker.sandbox.getSession();
		beforeStart.findings.push({ id: 'real-scan' });
		afterStart.findings.push({ id: 'practice-scan' });
		// Finished in the opposite order to the order they started.
		await worker.sandbox.setSession(afterStart);
		await worker.sandbox.setSession(beforeStart);
		check('the audit operation lands on the audit session',
			findingIds(worker.storage[AUDIT_KEY]) === 'audit-finding,real-scan');
		check('the tutorial operation lands on the scratch session',
			findingIds(worker.memory[SCRATCH_KEY]) === 'practice-scan');
	}

	/* ---- The fresh-copy patch pattern ----
	   Long operations re-read the session before writing (runScan's capture
	   loop, recaptureFinding, the contrast sampler). Each re-read carries its
	   own key, so it too writes back where it read. */
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT), tutorialState: clone(RUNNING) }, memory: { [SCRATCH_KEY]: clone(SCRATCH) } });
		await settle();
		const auditBefore = JSON.stringify(worker.storage[AUDIT_KEY]);
		const first = await worker.sandbox.getSession();
		first.findings.push({ id: 'practice-scan' });
		await worker.sandbox.setSession(first);
		const fresh = await worker.sandbox.getSession();
		await worker.local.set({ tutorialState: { active: false } });
		await settle();
		fresh.findings.push({ id: 'practice-screenshot' });
		await worker.sandbox.setSession(fresh);
		check('a re-read taken before the leave writes back to the scratch session',
			findingIds(worker.memory[SCRATCH_KEY]) === 'practice-finding,practice-scan,practice-screenshot');
		check('THE INVARIANT: the patch pass leaves the audit session byte-identical',
			JSON.stringify(worker.storage[AUDIT_KEY]) === auditBefore);
	}

	/* ---- An explicit key still wins, for a session with no origin ---- */
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		await worker.sandbox.setSession({ settings: {}, pages: {}, findings: [{ id: 'placed' }] }, SCRATCH_KEY);
		check('a write can name its key outright',
			findingIds(worker.memory[SCRATCH_KEY]) === 'placed'
			&& findingIds(worker.storage[AUDIT_KEY]) === 'audit-finding');
	}

	/* ---- The storage listener on a cold cache ----
	   Service workers wake constantly, and the listener is synchronous, so it
	   cannot read the position itself. While the cache is still cold it must
	   follow whichever session key actually changed, or a running tutorial's
	   badge and card updates are dropped on the first event after a wake. */
	{
		const worker = loadWorker({ holdTutorialStateReads: true, storage: { tutorialState: clone(RUNNING) }, memory: { [SCRATCH_KEY]: clone(SCRATCH) } });
		await settle();
		check('the cold-cache worker read no position yet', worker.badgeText.length === 0);
		worker.fireChange({
			[SCRATCH_KEY]: { oldValue: clone(SCRATCH), newValue: Object.assign({}, clone(SCRATCH), { guided: { atSafe: true } }) },
		}, 'session');
		await settle();
		check('a scratch-session change is followed while the position is still unread',
			worker.badgeText.includes('AT'), worker.badgeText.join('|') || 'no badge write at all');
	}
	{
		const worker = loadWorker({ holdTutorialStateReads: true, storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		worker.fireChange({
			[AUDIT_KEY]: { oldValue: clone(AUDIT), newValue: Object.assign({}, clone(AUDIT), { guided: { atSafe: true } }) },
		});
		await settle();
		check('an audit-session change is followed on a cold cache too',
			worker.badgeText.includes('AT'), worker.badgeText.join('|') || 'no badge write at all');
	}
	{
		// Once the position is known the listener follows that one key only.
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT), tutorialState: clone(RUNNING) }, memory: { [SCRATCH_KEY]: clone(SCRATCH) } });
		await settle();
		const before = worker.badgeText.length;
		worker.fireChange({
			[AUDIT_KEY]: { oldValue: clone(AUDIT), newValue: Object.assign({}, clone(AUDIT), { guided: { atSafe: true } }) },
		});
		await settle();
		check('a running tutorial ignores a change to the audit session',
			!worker.badgeText.slice(before).includes('AT'));
	}

	{
		// A key counts only in the area it lives in: a stray scratch key in
		// extension storage is not the practice session.
		const worker = loadWorker({ holdTutorialStateReads: true, storage: { tutorialState: clone(RUNNING) } });
		await settle();
		worker.fireChange({
			[SCRATCH_KEY]: { oldValue: clone(SCRATCH), newValue: Object.assign({}, clone(SCRATCH), { guided: { atSafe: true } }) },
		}, 'local');
		await settle();
		check('a scratch key changing in extension storage is not followed',
			!worker.badgeText.includes('AT'), worker.badgeText.join('|'));
	}

	/* ---- The real stores after a whole practice run ----
	   Every practice read and write the worker makes, across a start, a run of
	   scans and a leave with a scan still in flight, touches only the
	   in-memory area. Extension storage keeps the audit session byte for byte,
	   and never holds a practice session at all. */
	{
		const worker = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT) } });
		await settle();
		const auditBefore = JSON.stringify(worker.storage[AUDIT_KEY]);
		const runStart = worker.writes.length;
		await worker.local.set({ tutorialState: clone(RUNNING) });
		await settle();
		const writesBefore = worker.writes.length;
		const first = await worker.sandbox.getSession();
		first.findings.push({ id: 'practice-scan' });
		await worker.sandbox.setSession(first);
		const second = await worker.sandbox.getSession();
		second.findings.push({ id: 'practice-rescan' });
		await worker.sandbox.setSession(second);
		const inFlight = await worker.sandbox.getSession();
		await worker.local.set({ tutorialState: { active: false } });
		await settle();
		inFlight.findings.push({ id: 'practice-late' });
		await worker.sandbox.setSession(inFlight);
		const practiceWrites = worker.writes.slice(writesBefore).filter(write => write !== 'local:tutorialState');
		check('THE INVARIANT: a practice run leaves the audit session byte-identical',
			JSON.stringify(worker.storage[AUDIT_KEY]) === auditBefore);
		check('a practice run never writes a session to extension storage',
			!worker.writes.slice(runStart).some(write => write === `local:${SCRATCH_KEY}` || write === `local:${AUDIT_KEY}`)
			&& worker.storage[SCRATCH_KEY] === undefined, worker.writes.slice(runStart).join(' '));
		check('every practice write lands in the in-memory area',
			practiceWrites.length > 0 && practiceWrites.every(write => write === `session:${SCRATCH_KEY}`),
			practiceWrites.join(' '));
		check('the practice run is held in memory',
			findingIds(worker.memory[SCRATCH_KEY]) === 'practice-scan,practice-rescan,practice-late');
	}

	/* ---- Remembered reasons are a browser preference practice never touches ----
	   The card's "remember" choice writes the reasons and limitations to
	   chrome.storage.local, outside every session. A practice run must not
	   add to them, and must not show the auditor's own saved reasons either.
	   The same verbs outside the tutorial do write, so the refusal is not
	   an accident of the harness. */
	{
		const MEMORY_KEY = 'notTestedReasons';
		const QUESTION = 'q-p4-jaws-read-all';
		function guidedOnCheck(worker, base) {
			const session = clone(base);
			session.guided = worker.sandbox.ScannerGuided.normaliseGuided({});
			const plan = worker.sandbox.ScannerGuided.buildGuidedPlan(session);
			session.guided.planIndex = plan.findIndex(step => step.questionId === QUESTION);
			return session;
		}
		async function rememberBoth(worker) {
			await worker.sandbox.handleCardVerb('save-combination', { browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA stopped responding.', remember: true });
			await worker.sandbox.handleCardVerb('untested', {});
			await worker.sandbox.handleCardVerb('save-reason', { reason: 'No screen reader licence.', remember: true });
			await settle();
		}

		const seeded = { checks: { [QUESTION]: 'Saved outside practice.' }, combinations: { 'firefox|nvda': 'Saved limitation.' } };
		const practice = loadWorker({ storage: { [AUDIT_KEY]: clone(AUDIT), tutorialState: clone(RUNNING), [MEMORY_KEY]: clone(seeded) } });
		practice.memory[SCRATCH_KEY] = guidedOnCheck(practice, SCRATCH);
		await settle();
		const writesBefore = practice.writes.length;
		await rememberBoth(practice);
		const answer = (practice.memory[SCRATCH_KEY].guided.answers || {})[QUESTION] || {};
		check('practice records the combination and the reason in the practice session',
			answer.answer === 'untested' && answer.untestedReason === 'No screen reader licence.'
			&& Array.isArray(answer.untestedCombinations) && answer.untestedCombinations.length === 1,
			JSON.stringify(answer));
		check('practice never writes remembered reasons to extension storage',
			!practice.writes.slice(writesBefore).includes(`local:${MEMORY_KEY}`)
			&& JSON.stringify(practice.storage[MEMORY_KEY]) === JSON.stringify(seeded),
			practice.writes.slice(writesBefore).join(' '));
		// After the saved reason the walkthrough sits on the next screen-reader
		// check, which offers combinations too.
		const payload = await practice.sandbox.cardPayloadFor(await practice.sandbox.getSession(), 0, { cardStyle: 'full' });
		check('practice neither offers to remember nor shows the saved reasons',
			payload.rememberOffered === false && payload.combinations
			&& Object.keys(payload.combinations.saved || {}).length === 0,
			JSON.stringify({ rememberOffered: payload.rememberOffered, saved: payload.combinations && payload.combinations.saved }));

		const audit = loadWorker({ storage: { [AUDIT_KEY]: guidedOnCheck(practice, AUDIT) } });
		await settle();
		await rememberBoth(audit);
		const memory = audit.storage[MEMORY_KEY] || {};
		check('outside the tutorial the same verbs remember the reason and the limitation',
			(memory.checks || {})[QUESTION] === 'No screen reader licence.'
			&& (memory.combinations || {})['firefox|nvda'] === 'NVDA stopped responding.',
			JSON.stringify(memory));
		check('outside the tutorial the remembered reasons stay out of the audit session',
			!JSON.stringify(audit.storage[AUDIT_KEY]).includes('notTestedReasons'));
	}

	// ---- A signed organisation pack updates the AT matrix on getSession() ----
	{
		const orgPackKey = require(path.join(ROOT, 'shared', 'organisation-pack.js')).STORAGE_KEY;
		const signedWorker = loadWorker({
			storage: {
				[AUDIT_KEY]: clone(AUDIT),
				[orgPackKey]: {
					name: 'Example Pack',
					provenance: {
						publisher: 'example.test',
						revision: 1,
						sha256: 'a'.repeat(64),
						keyId: '0123abcd',
						source: 'file',
						importedAt: '2026-11-01T09:00:00.000Z',
					},
					assistiveTechnologies: ['NVDA', 'Dragon'],
					questionPacks: [],
				},
			},
		});
		await settle();
		const session = await signedWorker.sandbox.getSession();
		check('getSession applies assistiveTechnologies from a valid signed pack',
			Array.isArray(session.guided.atPack)
			&& session.guided.atPack.join(',') === 'NVDA,Dragon'
			&& session.guided.atMatrix.includes('Dragon'));
	}

	// ---- The key is resolved in one place, and written in one place ----
	{
		const source = fs.readFileSync(WORKER_PATH, 'utf8');
		const resolutions = source.match(/sessionStorageKey\(\)/g) || [];
		check('the worker resolves the session key in getSession and setSession only',
			resolutions.length === 3, `${resolutions.length} uses of sessionStorageKey()`);
		check('the worker names no session storage key inline',
			!/storage\.local\.(?:set|get)\(\s*\{?\s*'?(?:session|tutorialSession)'?\s*[:,}]/.test(source));
		// Every write is ScannerSessionMerge.writeMerged with the key's own area:
		// sessionStore(key) inline, or a store resolved from the carried key.
		const writes = Array.from(source.matchAll(/ScannerSessionMerge\.writeMerged\(([^,]+), (\w+),/g));
		const keyed = writes.filter(([, area, key]) => area === `sessionStore(${key})` || (area === 'store' && key === 'key'));
		check('every session write goes through the carried key and its area',
			writes.length === 4 && keyed.length === writes.length, `${keyed.length} of ${writes.length} keyed session writes`);
		check('the worker writes no session straight to extension storage',
			!/chrome\.storage\.local\.set\(\{ \[[a-zA-Z]+\]: session \}\)/.test(source));
		check('the worker takes the session area from the key it carries',
			/function sessionStore\(key\) \{\s*return chrome\.storage\[ScannerTutorial\.sessionAreaFor\(key\)\];/.test(functionSource('sessionStore', 'scanner-worker')));
	}

	// ---- The panel never spells the audit session key at a call site ----
	// Ending a tutorial and clearing a session touch the audit key directly,
	// and both are correct only while no tutorial is running at that moment.
	// They name the key through ScannerTutorial, so the panel carries the
	// literal only in the boot prefetch list loadState reads.
	{
		const panelSource = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const inlineKeyUses = panelSource.match(/storage\.local\.(?:get|set|remove)\([^)]*'session'/g) || [];
		check('the panel names no session storage key inline',
			inlineKeyUses.length === 0, `${inlineKeyUses.length} inline uses`);
		const literalKeyLines = panelSource.split('\n').filter(line => /'session'/.test(line) && !/section|sectionToggleButton|setSectionCollapsed|sectionCollapsed|STORAGE_KEYS = \[|area === 'session'/.test(line));
		check('the audit session key literal appears in the panel only in the boot prefetch list',
			literalKeyLines.length === 0, literalKeyLines.join(' | '));
		check('the panel resolves the audit key through the tutorial module where it must read the audit',
			(panelSource.match(/ScannerTutorial\.AUDIT_SESSION_KEY/g) || []).length >= 2);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nTutorial session-isolation checks passed');
	process.exit(failures ? 1 : 0);
})().catch(err => {
	console.error(`FAIL: the isolation smoke threw – ${err && err.stack || err}`);
	process.exit(1);
});
