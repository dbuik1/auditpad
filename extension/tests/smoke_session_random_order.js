// why-test: data loss – random orders of two writers of one Scanner audit lose, double or bring back nothing
// The panel and the worker each hold a copy of the audit. Seeded random steps
// add, change and remove findings, answers, pages and tab-stop recordings in
// either copy, write a copy back, or let the panel follow the store. A plain
// model is kept beside them, and after every step the store and both copies
// must match it.
//
// A failing run prints its seed and the shortest list of its steps that still
// fails. Repeat it with FETTLE_RANDOM_SEED.
//
// Run: node extension/tests/smoke_session_random_order.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const Merge = require('../shared/session-merge.js');

const RUNS = Number(process.env.FETTLE_RANDOM_RUNS || 3000);
const FIRST_SEED = Number(process.env.FETTLE_RANDOM_SEED || 1);
const STEPS = 24;
const KEY = 'audit';
const KINDS = ['finding', 'answer', 'page', 'recording'];
const WRITERS = ['panel', 'worker'];
const clone = value => JSON.parse(JSON.stringify(value));

function random(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function put(session, kind, id, text) {
	if (kind === 'finding') {
		const found = session.findings.find(item => item.id === id);
		if (found) found.note = text;
		else session.findings.push({ id, note: text });
		return;
	}
	const holder = kind === 'answer' ? session.guided.answers : kind === 'page' ? session.pages : (session.tabStopRecordings ||= {});
	holder[id] = { note: text };
}

function drop(session, kind, id) {
	if (kind === 'finding') session.findings = session.findings.filter(item => item.id !== id);
	else delete (kind === 'answer' ? session.guided.answers : kind === 'page' ? session.pages : session.tabStopRecordings)[id];
}

function read(session) {
	const rows = [
		...session.findings.map(item => ['finding', item.id, item.note]),
		...Object.entries(session.guided.answers).map(([id, item]) => ['answer', id, item.note]),
		...Object.entries(session.pages).map(([id, item]) => ['page', id, item.note]),
		...Object.entries(session.tabStopRecordings || {}).map(([id, item]) => ['recording', id, item.note]),
	];
	return JSON.stringify(rows.map(row => row.join(' ')).sort());
}

async function run(seed, seen, only = [...Array(STEPS).keys()]) {
	const kept = { [KEY]: { runId: 'run', findings: [], pages: {}, guided: { answers: {} } } };
	const store = {
		get: async key => clone({ [key]: kept[key] }),
		set: async values => { Object.assign(kept, clone(values)); },
	};
	const saved = new Map();
	const writers = Object.fromEntries(WRITERS.map(name => {
		const session = clone(kept[KEY]);
		return [name, { session, baseline: Merge.snapshot(session), pending: new Map(), known: new Map() }];
	}));
	const steps = [];
	let at = -1;

	const over = (base, pending) => {
		const all = new Map(base);
		pending.forEach((text, item) => { if (text === null) all.delete(item); else all.set(item, text); });
		return JSON.stringify([...all].map(([item, text]) => `${item} ${text}`).sort());
	};
	const verify = () => {
		if (read(kept[KEY]) !== over(saved, new Map())) throw new Error(`the store holds ${read(kept[KEY])}\n         should hold ${over(saved, new Map())}`);
		WRITERS.forEach(name => {
			const { session, pending, known } = writers[name];
			if (read(session) !== over(known, pending)) throw new Error(`the ${name} holds ${read(session)}\n         should hold ${over(known, pending)}`);
		});
	};

	try {
		for (const step of only) {
			at = step;
			const next = random(seed * 1000 + step);
			const pick = list => list[Math.floor(next() * list.length)];
			const name = pick(WRITERS);
			const writer = writers[name];
			const other = writers[WRITERS.find(entry => entry !== name)];
			const kind = pick(KINDS);
			const move = pick(['add', 'add', 'change', 'remove', 'write', 'write', 'follow']);
			let said = `${name} ${move}`;
			if (move === 'add') {
				const item = `${kind} s${step}`;
				put(writer.session, kind, `s${step}`, `t${step}`);
				writer.pending.set(item, `t${step}`);
				said += ` ${item}`;
			} else if (move === 'change' || move === 'remove') {
				// Two people changing one thing at once is settled by the later
				// write, so a step takes only what the other copy has not touched.
				const mine = [...writer.known.keys(), ...writer.pending.keys()].filter((item, index, all) => all.indexOf(item) === index
					&& writer.pending.get(item) !== null && !other.pending.has(item)
					&& (writer.pending.has(item) || writer.known.get(item) === saved.get(item)));
				if (!mine.length) continue;
				const item = pick(mine);
				const [itemKind, id] = item.split(' ');
				if (move === 'change') {
					put(writer.session, itemKind, id, `t${step}`);
					writer.pending.set(item, `t${step}`);
				} else {
					drop(writer.session, itemKind, id);
					if (writer.known.has(item)) writer.pending.set(item, null);
					else writer.pending.delete(item);
				}
				said += ` ${item}`;
			} else if (move === 'write') {
				await Merge.writeMerged(store, KEY, writer.session, writer.baseline);
				writer.pending.forEach((text, item) => { if (text === null) saved.delete(item); else saved.set(item, text); });
				writer.pending.clear();
				writer.known = new Map(saved);
				writer.session = clone(writer.session);
				writer.baseline = Merge.snapshot(writer.session);
			} else {
				const incoming = (await store.get(KEY))[KEY];
				writer.session = clone(Merge.followStored(writer.baseline, writer.session, incoming));
				writer.baseline = Merge.snapshot(incoming);
				writer.known = new Map(saved);
			}
			steps.push(said);
			seen.add(move);
			seen.add(kind);
			verify();
		}
		return null;
	} catch (error) {
		return { text: `seed ${seed}: ${steps.join(', ')}\n       ${error.message}`, only: only.filter(step => step <= at) };
	}
}

/* Leaves out one step at a time for as long as the run still fails. */
async function shortest(seed, problem) {
	let left = problem;
	for (let before = 0; before !== left.only.length;) {
		before = left.only.length;
		for (const step of [...left.only].reverse()) {
			const without = await run(seed, new Set(), left.only.filter(entry => entry !== step));
			if (without) left = without;
		}
	}
	return left;
}

(async () => {
	console.log(`Two writers in random orders (${RUNS} runs from seed ${FIRST_SEED})`);
	const seen = new Set();
	let failed = 0;
	for (let seed = FIRST_SEED; seed < FIRST_SEED + RUNS && failed < 3; seed++) {
		const problem = await run(seed, seen);
		if (!problem) continue;
		failed++;
		console.error(`  FAIL ${problem.text}\n     shortest: ${(await shortest(seed, problem)).text}`);
	}
	const unseen = RUNS >= 100 ? [...KINDS, 'add', 'change', 'remove', 'write', 'follow'].filter(name => !seen.has(name)) : [];
	if (unseen.length) console.error(`  FAIL these never happened: ${unseen.join(', ')}`);
	console.log(failed || unseen.length ? `\nFAILED (${failed} runs)` : `  OK ${RUNS} runs of up to ${STEPS} steps lost, doubled and brought back nothing`);
	process.exit(failed || unseen.length ? 1 : 0);
})();
