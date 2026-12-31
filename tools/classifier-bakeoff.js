#!/usr/bin/env node
/* Auditpad — the link-purpose (2.4.4) classifier bake-off.

   A developer command. It compares three ways of deciding whether a link's
   purpose is unclear, on the owner's own labelled candidates:

   - the deterministic detector the Scanner ships (scanner-generic-links,
     shared/check-detect.js), run on each candidate;
   - the shipped link-text second opinion: the Scanner's own prompt, schema
     and grounding filter, asked through the shared client, one candidate
     per request, at the prompt version the feature manifest declares;
   - a decision model asked the plan's typed link-purpose question through
     a decisions endpoint, several times per candidate.

   It runs in four steps, so the held-out set is scored exactly once, with
   bands chosen beforehand on the calibration set only:

     overlap  lists the candidate ids a second labeller should label (a
              fixed, label-stratified fifth of the set);
     collect  asks the two model backends about every candidate and keeps
              the labels and probabilities they returned – never their
              wording – in a local response file;
     freeze   splits the set 60/40 with a fixed seed, chooses the decision
              model's show band on the 60% and writes it down;
     score    scores the held-out 40% once against the pre-registered
              thresholds and writes a dated go/no-go record of aggregate
              numbers that the owner can commit. A second score of the same
              frozen bands is refused.

   The gold set is real audit content. It is read from a path outside the
   repository or one git ignores, and every file this command writes other
   than the record goes to such a path as well. collect SENDS each
   candidate's link text, sentence and path to the service named by
   --base-url; nothing else ever leaves the machine. The record holds
   counts, rates and model names only: no candidate id and no word of a
   candidate.

   The key comes from FETTLE_AI_KEY, only collect needs it, and it is never
   taken on the command line, printed or written.

   Run:
     node tools/classifier-bakeoff.js --step overlap [--gold <file>]
     node tools/classifier-bakeoff.js --step collect [--gold <file>] --base-url <address>
          --chat-model <name> [--classifier-model typesafe/jev-1.13] [--decisions-url <address>]
          [--repeats 3] [--backends jev,chat] [--zdr on|off] [--out local/classifier]
     node tools/classifier-bakeoff.js --step freeze [--gold <file>] [--out local/classifier]
     node tools/classifier-bakeoff.js --step score [--gold <file>] [--out local/classifier]
          [--record-dir docs/classifier-runs]

   The gold file defaults to local/classifier/link-purpose-gold.json. It is
   a JSON list, or an object with an items list, of candidates shaped
     { id, input: { linkText, surroundingText, destinationPath,
       sharedTextOnPage, sameTextOtherDestination },
       label: 'unclear' | 'clear', secondLabel?: 'unclear' | 'clear' }
   where label is the auditor's recorded outcome and the id is opaque.

   Exit codes: 0 done, 1 a refusal, 2 usage.
   tests/js/smoke_classifier_bakeoff.js runs every step offline against a
   local stand-in service and the invented fixtures. */
'use strict';

const fs = require('fs');
const path = require('path');
const Lib = require('./classifier-lib.js');

const { FettleAi, Refusal } = Lib;
const ScannerAiScanner = require(path.join(Lib.ROOT, 'extension', 'shared', 'ai-scanner.js'));
const ScannerCheckDetect = require(path.join(Lib.ROOT, 'extension', 'shared', 'check-detect.js'));

const FEATURE = ScannerAiScanner.FEATURES.LINK_TEXT;
const PROMPT_VERSION = FettleAi.featureById(FEATURE).promptVersion;
const SPLIT_SEED = 'fettle-link-purpose-v1';
const DEV_SHARE = 0.6;
const DEFAULT_GOLD = path.join(Lib.DEFAULT_LOCAL_DIR, 'link-purpose-gold.json');
// The committed invented set may be read where it is; it holds no audit
// content, and every other gold path must be local.
const INVENTED_FIXTURE = path.join(Lib.ROOT, 'tests', 'fixtures', 'classifier', 'link-purpose-invented.json');
const RESPONSES_FILE = 'link-purpose-responses.json';
const FROZEN_FILE = 'link-purpose-frozen.json';
const STEPS = ['overlap', 'collect', 'freeze', 'score'];
const BACKENDS = ['jev', 'chat'];
const CONCURRENCY = 4;

// The pre-registered thresholds a classifier check must clear before it
// ships, fixed in writing before the held-out set is scored. The ECE bound
// is this harness's own figure and is printed in every record beside the
// others.
const GATE = Object.freeze({
	minItems: 150,
	minNegativeShare: 0.40,
	minOverlapShare: 0.20,
	minRepeats: 3,
	precision: 0.90,
	minShown: 100,
	maxEce: 0.10,
	minStability: 0.95,
});

const TAU_HIGH_GRID = Array.from({ length: 50 }, (_, index) => Number((0.50 + index * 0.01).toFixed(2)));
const TAU_ABSTAIN_GRID = [0.05, 0.10, 0.20, 0.30, 0.50];

const USAGE = 'Usage: node tools/classifier-bakeoff.js --step <overlap|collect|freeze|score> [--gold <file>] [--out <folder>]\n'
	+ '       collect also takes --base-url <address> --chat-model <name> [--classifier-model <pinned name>]\n'
	+ '       [--decisions-url <address>] [--repeats <n>] [--backends jev,chat] [--zdr on|off]\n'
	+ '       score also takes [--record-dir <folder>]\n'
	+ `Set ${Lib.KEY_VARIABLE} for collect. The key is never taken on the command line.`;

// ---- the gold set -----------------------------------------------------------

// Problems name the item's position and id only, never its text.
function validateGold(parsed) {
	const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.items) ? parsed.items : null);
	if (!list) return { items: [], problems: ['the file holds neither a list of candidates nor an object with an items list'] };
	const problems = [];
	const seen = new Set();
	const items = [];
	list.forEach((item, index) => {
		const where = `candidate ${index + 1}`;
		if (!item || typeof item !== 'object') { problems.push(`${where} is not an object`); return; }
		const id = typeof item.id === 'string' ? item.id.trim() : '';
		if (!id) { problems.push(`${where} has no id`); return; }
		if (seen.has(id)) { problems.push(`${where} repeats the id ${id}`); return; }
		seen.add(id);
		const input = item.input;
		if (!input || typeof input !== 'object' || typeof input.linkText !== 'string' || !input.linkText.trim()) {
			problems.push(`${where} (${id}) has no input.linkText`);
			return;
		}
		if (!Lib.GOLD_LABELS.includes(item.label)) { problems.push(`${where} (${id}) has a label other than clear or unclear`); return; }
		if (item.secondLabel !== undefined && item.secondLabel !== null && !Lib.GOLD_LABELS.includes(item.secondLabel)) {
			problems.push(`${where} (${id}) has a secondLabel other than clear or unclear`);
			return;
		}
		items.push({
			id,
			label: item.label,
			secondLabel: Lib.GOLD_LABELS.includes(item.secondLabel) ? item.secondLabel : null,
			input: {
				linkText: String(input.linkText),
				surroundingText: String(input.surroundingText || ''),
				destinationPath: String(input.destinationPath || ''),
				sharedTextOnPage: input.sharedTextOnPage === true,
				sameTextOtherDestination: input.sameTextOtherDestination === true,
			},
		});
	});
	return { items, problems };
}

function readGold(file) {
	let text;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch (error) {
		throw new Refusal(`The gold file ${file} could not be read. Put it there, or name another with --gold.`);
	}
	let parsed;
	try { parsed = JSON.parse(text); } catch (error) { throw new Refusal(`The gold file ${file} is not valid JSON.`); }
	const { items, problems } = validateGold(parsed);
	if (problems.length) throw new Refusal(`The gold file has ${problems.length} problem(s):\n  ${problems.slice(0, 20).join('\n  ')}`);
	if (!items.length) throw new Refusal('The gold file holds no candidates.');
	return { items, digest: Lib.sha256(text) };
}

// ---- the split --------------------------------------------------------------

function rank(salt, id) {
	return Lib.sha256(`${SPLIT_SEED}:${salt}:${id}`);
}

// Stratified by label and ordered by a seeded hash of each id, so the split
// is the same whatever order the file lists the candidates in.
function stratifiedTake(items, salt, share, rounding) {
	const chosen = new Set();
	Lib.GOLD_LABELS.forEach(label => {
		const group = items.filter(item => item.label === label).sort((a, b) => (rank(salt, a.id) < rank(salt, b.id) ? -1 : 1));
		const count = rounding(group.length * share);
		group.slice(0, count).forEach(item => chosen.add(item.id));
	});
	return chosen;
}

function splitIds(items) {
	const dev = stratifiedTake(items, 'split', DEV_SHARE, Math.round);
	const heldOut = new Set(items.filter(item => !dev.has(item.id)).map(item => item.id));
	return { calibration: dev, heldOut };
}

function overlapIds(items) {
	return Array.from(stratifiedTake(items, 'overlap', GATE.minOverlapShare, Math.ceil)).sort();
}

// ---- the deterministic detector --------------------------------------------

// The detector reads anchors through querySelectorAll, getAttribute and
// textContent alone, so one candidate is put to it as a one-link page, with
// a second same-text link elsewhere when the candidate had one.
function detectorVerdict(input) {
	const anchor = (text, href) => ({ textContent: text, outerHTML: '', getAttribute: name => (name === 'href' ? href : null) });
	const href = input.destinationPath || '/';
	const anchors = [anchor(input.linkText, href)];
	if (input.sameTextOtherDestination) anchors.push(anchor(input.linkText, `${href}#another-destination`));
	const doc = { querySelectorAll: selector => (selector === 'a[href]' ? anchors : []) };
	const flagged = ScannerCheckDetect.detectGenericLinks(doc).find(entry => entry[0] === anchors[0]);
	return { flagged: !!flagged, note: flagged ? String(flagged[1] || '') : '' };
}

// ---- the backends -----------------------------------------------------------

async function askJev(item, settings) {
	const body = Lib.decisionRequest(settings.classifierModel, Lib.linkPurposeState(item.input), settings.preferences);
	const reply = await Lib.postWithRetry(settings.decisionsUrl, settings.apiKey, body, { fetchImpl: settings.fetchImpl });
	if (reply.status !== 200 || !reply.json) return { error: reply.status ? `status-${reply.status}` : 'network', ms: reply.ms };
	const shape = Lib.validateDecision(reply.json);
	if (!shape.ok) return { error: shape.reason, ms: reply.ms };
	return { p: shape.probabilities, confidence: shape.confidence, choice: shape.choice, model: shape.model, cost: shape.cost, ms: reply.ms };
}

const CHAT_CONFIG = Object.freeze({ enabled: true, available: true, coach: true, features: Object.freeze({ [FEATURE]: true }) });

// The shipped feature end to end: its builder, prompt, schema and grounding
// filter. Shown means the auditor would have seen the advisory line.
async function askChat(item, settings, detector) {
	const started = Date.now();
	const link = {
		text: item.input.linkText,
		surrounding: item.input.surroundingText,
		path: item.input.destinationPath,
		sharedOnPage: item.input.sharedTextOnPage,
		detectorNote: detector.note,
		selector: 'a[href]',
		html: '',
	};
	const result = await ScannerAiScanner.reviewLinkText({ links: [link], config: CHAT_CONFIG, client: settings.chatClient });
	const last = ScannerAiScanner.takeLastCall(FEATURE);
	const ms = Date.now() - started;
	if (!result || result.ok !== true) return { error: String((result && result.reason) || 'no-answer'), ms };
	const shown = !!(result.rule && result.rule.nodes && result.rule.nodes.length);
	const answer = ((last && last.output && last.output.links) || []).find(entry => Number(entry.link_index) === 0);
	let clarity = answer ? String(answer.clarity) : 'clear';
	if (clarity === 'unclear' && !shown) clarity = 'dropped';
	return { clarity, shown, model: String((result.provenance && result.provenance.model) || ''), ms };
}

async function pool(tasks, limit) {
	const results = new Array(tasks.length);
	let next = 0;
	async function worker() {
		while (next < tasks.length) {
			const index = next;
			next += 1;
			results[index] = await tasks[index]();
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
	return results;
}

// ---- the measures -----------------------------------------------------------

function mean(values) {
	return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function percentile(values, share) {
	if (!values.length) return null;
	const sorted = values.slice().sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))];
}

// The lower end of the 95% Wilson interval for a proportion.
function wilsonLower(successes, total) {
	if (!total) return null;
	const z = 1.959963984540054;
	const p = successes / total;
	const denominator = 1 + (z * z) / total;
	const centre = p + (z * z) / (2 * total);
	const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
	return (centre - margin) / denominator;
}

function cohenKappa(pairs) {
	if (!pairs.length) return { n: 0, agreement: null, kappa: null };
	const n = pairs.length;
	const agree = pairs.filter(([a, b]) => a === b).length / n;
	const share = (label, side) => pairs.filter(pair => pair[side] === label).length / n;
	const chance = Lib.GOLD_LABELS.reduce((total, label) => total + share(label, 0) * share(label, 1), 0);
	return { n, agreement: agree, kappa: chance === 1 ? (agree === 1 ? 1 : 0) : (agree - chance) / (1 - chance) };
}

function clampProbability(p) {
	return Math.min(1 - 1e-4, Math.max(1e-4, p));
}

function logit(p) {
	const q = clampProbability(p);
	return Math.log(q / (1 - q));
}

// Platt scaling: one-feature logistic regression on logit(p), fitted on
// the calibration split only by Newton's method, with the step halved
// until the log-loss falls, since a full step from a poor start overshoots.
function fitPlatt(points) {
	const loss = (a, b) => points.reduce((total, { p, y }) => {
		const q = clampProbability(1 / (1 + Math.exp(-(a * logit(p) + b))));
		return total - (y * Math.log(q) + (1 - y) * Math.log(1 - q));
	}, 0);
	let a = 1;
	let b = 0;
	let current = loss(a, b);
	for (let step = 0; step < 100; step += 1) {
		let ga = 0; let gb = 0; let haa = 0; let hab = 0; let hbb = 0;
		points.forEach(({ p, y }) => {
			const x = logit(p);
			const q = 1 / (1 + Math.exp(-(a * x + b)));
			const w = q * (1 - q) + 1e-9;
			ga += (q - y) * x; gb += (q - y);
			haa += w * x * x; hab += w * x; hbb += w;
		});
		const det = haa * hbb - hab * hab;
		if (Math.abs(det) < 1e-12) break;
		const da = (hbb * ga - hab * gb) / det;
		const db = (haa * gb - hab * ga) / det;
		let scale = 1;
		let next = loss(a - da, b - db);
		while (next > current && scale > 1e-6) {
			scale /= 2;
			next = loss(a - scale * da, b - scale * db);
		}
		if (next > current) break;
		a -= scale * da; b -= scale * db;
		const improved = current - next;
		current = next;
		if (improved < 1e-10) break;
	}
	return { kind: 'platt', a, b };
}

function calibrate(p, recalibration) {
	if (!recalibration || recalibration.kind !== 'platt') return p;
	return 1 / (1 + Math.exp(-(recalibration.a * logit(p) + recalibration.b)));
}

// Ten equal-width bins of the shown probability against how often the
// candidates in each bin were labelled unclear.
function reliability(points) {
	const bins = Array.from({ length: 10 }, (_, index) => ({ from: index / 10, to: (index + 1) / 10, n: 0, sumP: 0, positives: 0 }));
	points.forEach(({ p, y }) => {
		const bin = bins[Math.min(9, Math.floor(p * 10))];
		bin.n += 1; bin.sumP += p; bin.positives += y;
	});
	const table = bins.map(bin => ({ bin: `${bin.from.toFixed(1)}–${bin.to.toFixed(1)}`, n: bin.n, meanP: bin.n ? bin.sumP / bin.n : null, observed: bin.n ? bin.positives / bin.n : null }));
	const total = points.length;
	const ece = total ? table.reduce((sum, row) => sum + (row.n ? (row.n / total) * Math.abs(row.meanP - row.observed) : 0), 0) : null;
	return { table, ece };
}

// ---- the decision model's bands ----------------------------------------------

function summariseJev(calls) {
	const answered = (calls || []).filter(call => call && call.p);
	if (!answered.length) return null;
	const avg = key => mean(answered.map(call => call.p[key]));
	return { p: { clear: avg('clear'), unclear: avg('unclear'), cannot_tell: avg('cannot_tell') }, repeats: answered.map(call => call.p), asked: (calls || []).length };
}

function bandFor(p, thresholds) {
	if (!p) return 'error';
	const order = Lib.LINK_PURPOSE_OPTIONS.slice().sort((a, b) => p[b] - p[a]);
	if (order[0] === 'cannot_tell') return 'abstain';
	if (thresholds && thresholds.tauHigh !== null && thresholds.tauHigh !== undefined) {
		const unclear = calibrate(p.unclear, thresholds.recalibration);
		if (unclear >= thresholds.tauHigh && p.cannot_tell <= thresholds.tauAbstain) return 'show';
	}
	return order[0] === 'clear' ? 'clear' : 'quiet';
}

function showMetrics(rows, isShown) {
	const shown = rows.filter(isShown);
	const tp = shown.filter(row => row.positive).length;
	const positives = rows.filter(row => row.positive).length;
	return {
		candidates: rows.length,
		shown: shown.length,
		truePositives: tp,
		falsePositives: shown.length - tp,
		precision: shown.length ? tp / shown.length : null,
		precisionLower95: wilsonLower(tp, shown.length),
		recall: positives ? tp / positives : null,
		coverage: rows.length ? shown.length / rows.length : null,
		confidentlyWrongRate: rows.length ? (shown.length - tp) / rows.length : null,
	};
}

// Bands are chosen on the calibration split only: the widest show band
// whose precision there reaches the target, preferring the stricter
// threshold on a tie.
function fitThresholds(devRows, recalibration) {
	let best = null;
	TAU_HIGH_GRID.forEach(tauHigh => {
		TAU_ABSTAIN_GRID.forEach(tauAbstain => {
			const thresholds = { tauHigh, tauAbstain, recalibration };
			const metrics = showMetrics(devRows, row => bandFor(row.jev && row.jev.p, thresholds) === 'show');
			if (!metrics.shown || metrics.precision < GATE.precision) return;
			const better = !best
				|| metrics.shown > best.metrics.shown
				|| (metrics.shown === best.metrics.shown && (tauHigh > best.tauHigh || (tauHigh === best.tauHigh && tauAbstain < best.tauAbstain)));
			if (better) best = { tauHigh, tauAbstain, metrics };
		});
	});
	return best
		? { tauHigh: best.tauHigh, tauAbstain: best.tauAbstain, recalibration, onCalibration: best.metrics }
		: { tauHigh: null, tauAbstain: null, recalibration, onCalibration: showMetrics(devRows, () => false) };
}

function majorityShown(calls) {
	const answered = (calls || []).filter(call => call && !call.error);
	if (!answered.length) return false;
	return answered.filter(call => call.shown).length * 2 > answered.length;
}

function buildRows(items, responses) {
	return items.map(item => {
		const entry = (responses.items || {})[item.id] || {};
		const detector = detectorVerdict(item.input);
		return {
			id: item.id,
			positive: item.label === 'unclear',
			detector: detector.flagged,
			jev: summariseJev(entry.jev),
			jevCalls: entry.jev || [],
			chatCalls: entry.chat || [],
			chatShown: majorityShown(entry.chat),
		};
	});
}

function calibrationPoints(rows, recalibration) {
	return rows.filter(row => row.jev).map(row => ({ p: calibrate(row.jev.p.unclear, recalibration), y: row.positive ? 1 : 0 }));
}

// Chosen on the calibration split: Platt scaling is used only when the raw
// probabilities miss the ECE bound there and scaling brings them closer.
function chooseRecalibration(devRows) {
	const raw = reliability(calibrationPoints(devRows, null)).ece;
	if (raw === null || raw <= GATE.maxEce) return { recalibration: null, rawEce: raw, calibratedEce: null };
	const platt = fitPlatt(calibrationPoints(devRows, null));
	const scaled = reliability(calibrationPoints(devRows, platt)).ece;
	return scaled < raw ? { recalibration: platt, rawEce: raw, calibratedEce: scaled } : { recalibration: null, rawEce: raw, calibratedEce: scaled };
}

// "Beats the deterministic baseline", read operationally: the decision
// model either catches unclear links the detector misses at the target
// precision, or, among the links the detector flags, shows a subset more
// precise than the detector itself and at the target.
function baselineComparison(rows, isShown) {
	const jevOnly = showMetrics(rows.filter(row => !row.detector), isShown);
	const onFlagged = showMetrics(rows.filter(row => row.detector), isShown);
	const detector = showMetrics(rows, row => row.detector);
	const removedFalsePositives = rows.filter(row => row.detector && !row.positive && !isShown(row)).length;
	const addsCatches = jevOnly.truePositives > 0 && jevOnly.precision >= GATE.precision;
	const sharpens = removedFalsePositives > 0 && onFlagged.shown > 0 && onFlagged.precision >= GATE.precision
		&& (detector.precision === null || onFlagged.precision > detector.precision);
	return {
		addedCatches: jevOnly.truePositives,
		addedCatchPrecision: jevOnly.precision,
		removedFalsePositives,
		precisionOnDetectorFlagged: onFlagged.precision,
		detectorPrecision: detector.precision,
		beats: addsCatches || sharpens,
	};
}

function stabilityOf(rows, thresholds, isShown) {
	const shown = rows.filter(isShown);
	if (!shown.length) return { shown: 0, stable: 0, share: null };
	const stable = shown.filter(row => row.jev.repeats.length >= GATE.minRepeats && row.jev.repeats.every(p => bandFor(p, thresholds) === 'show')).length;
	return { shown: shown.length, stable, share: stable / shown.length };
}

function gateVerdict(numbers) {
	const checks = [
		{ name: 'Gold set size', value: numbers.items, target: `at least ${GATE.minItems}`, pass: numbers.items >= GATE.minItems },
		{ name: 'Share labelled clear (true negatives)', value: numbers.negativeShare, target: `at least ${GATE.minNegativeShare}`, pass: numbers.negativeShare >= GATE.minNegativeShare },
		{ name: 'Second-labeller overlap', value: numbers.overlapShare, target: `at least ${GATE.minOverlapShare}`, pass: numbers.overlapShare >= GATE.minOverlapShare },
		{ name: 'Repeats per candidate', value: numbers.repeats, target: `at least ${GATE.minRepeats}`, pass: numbers.repeats >= GATE.minRepeats },
		{ name: 'Show-band precision (held out)', value: numbers.precision, target: `at least ${GATE.precision}`, pass: numbers.precision !== null && numbers.precision >= GATE.precision },
		{ name: 'Items shown (held out)', value: numbers.shown, target: `at least ${GATE.minShown}`, pass: numbers.shown >= GATE.minShown },
		{ name: 'Beats the deterministic baseline', value: numbers.beatsBaseline, target: 'yes', pass: numbers.beatsBaseline === true },
		{ name: 'Expected calibration error (held out)', value: numbers.ece, target: `at most ${GATE.maxEce}`, pass: numbers.ece !== null && numbers.ece <= GATE.maxEce },
		{ name: 'Band stable across repeats (show items)', value: numbers.stability, target: `at least ${GATE.minStability}`, pass: numbers.stability !== null && numbers.stability >= GATE.minStability },
	];
	return { go: checks.every(check => check.pass), checks };
}

// ---- the steps ----------------------------------------------------------------

function goldPath(options) {
	const file = path.resolve(Lib.ROOT, options.gold || DEFAULT_GOLD);
	if (file === INVENTED_FIXTURE) return file;
	return Lib.requireLocalPath(file, 'The gold file');
}

function outDir(options) {
	return Lib.requireLocalPath(path.resolve(Lib.ROOT, options.out || Lib.DEFAULT_LOCAL_DIR), 'The --out folder');
}

function readJsonFile(file, missing) {
	let text;
	try { text = fs.readFileSync(file, 'utf8'); } catch (error) { throw new Refusal(missing); }
	try { return { json: JSON.parse(text), digest: Lib.sha256(text) }; } catch (error) { throw new Refusal(`${file} is not valid JSON.`); }
}

function writeLocal(file, value) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function stepOverlap(options) {
	const gold = readGold(goldPath(options));
	const ids = overlapIds(gold.items);
	console.log(`Ask a second labeller to label these ${ids.length} of ${gold.items.length} candidates, and record each answer as secondLabel:`);
	ids.forEach(id => console.log(`  ${id}`));
	return 0;
}

async function stepCollect(options, env, fetchImpl) {
	const gold = readGold(goldPath(options));
	const out = outDir(options);
	const apiKey = String(env[Lib.KEY_VARIABLE] || '');
	if (!apiKey) throw new Refusal(`No key was supplied. Set ${Lib.KEY_VARIABLE} and run the command again.`);
	if (!options['base-url']) throw new Refusal(USAGE, 2);
	const backends = String(options.backends || BACKENDS.join(',')).split(',').map(name => name.trim()).filter(Boolean);
	if (!backends.length || backends.some(name => !BACKENDS.includes(name))) throw new Refusal(`--backends takes ${BACKENDS.join(' and ')}, separated by a comma.`, 2);
	const repeats = Number(options.repeats || GATE.minRepeats);
	if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) throw new Refusal('--repeats must be a whole number from 1 to 10.', 2);
	if (!['on', 'off'].includes(options.zdr || 'on')) throw new Refusal('--zdr takes on or off.', 2);
	const baseUrl = Lib.checkedAddress(options['base-url'], '--base-url');
	const preferences = ScannerAiScanner.providerPreferencesFor({ baseUrl, zeroDataRetention: options.zdr !== 'off' });
	const settings = { apiKey, preferences, fetchImpl };
	if (backends.includes('jev')) {
		settings.decisionsUrl = Lib.decisionsUrlFor(baseUrl, options['decisions-url']);
		settings.classifierModel = Lib.checkedClassifierModel(options['classifier-model'] || Lib.DEFAULT_CLASSIFIER_MODEL);
	}
	if (backends.includes('chat')) {
		if (!options['chat-model']) throw new Refusal('Name the shipped feature\'s chat model with --chat-model, or leave chat out of --backends.', 2);
		settings.chatClient = FettleAi.createClient({ baseUrl, apiKey, model: options['chat-model'], extraBody: preferences || undefined, fetchImpl });
	}
	console.log(`service: ${FettleAi.hostOf(baseUrl)}; candidates: ${gold.items.length}; repeats: ${repeats}; backends: ${backends.join(', ')}`);
	console.log(`key: supplied from ${Lib.KEY_VARIABLE}`);
	const items = {};
	const snapshots = new Set();
	const chatModels = new Set();
	let done = 0;
	await pool(gold.items.map(item => async () => {
		const detector = detectorVerdict(item.input);
		const entry = {};
		if (settings.decisionsUrl) {
			entry.jev = [];
			for (let index = 0; index < repeats; index += 1) {
				const call = await askJev(item, settings);
				if (call.model) snapshots.add(call.model);
				delete call.model;
				entry.jev.push(call);
			}
		}
		if (settings.chatClient) {
			entry.chat = [];
			for (let index = 0; index < repeats; index += 1) {
				const call = await askChat(item, settings, detector);
				if (call.model) chatModels.add(call.model);
				delete call.model;
				entry.chat.push(call);
			}
		}
		items[item.id] = entry;
		done += 1;
		if (done % 25 === 0 || done === gold.items.length) console.log(`  asked about ${done} of ${gold.items.length}`);
	}), CONCURRENCY);
	const usage = settings.chatClient ? settings.chatClient.usage : null;
	const file = path.join(out, RESPONSES_FILE);
	writeLocal(file, {
		format: 'fettle-classifier-responses',
		version: 1,
		check: 'link-purpose',
		goldDigest: gold.digest,
		collectedAt: new Date().toISOString(),
		service: FettleAi.hostOf(baseUrl),
		zeroDataRetention: !!preferences,
		repeats,
		backends,
		classifierModel: settings.classifierModel || '',
		classifierSnapshots: Array.from(snapshots).sort(),
		chatModel: options['chat-model'] || '',
		chatModelsAnswering: Array.from(chatModels).sort(),
		chatPromptVersion: PROMPT_VERSION,
		chatTokens: usage ? { prompt: usage.promptTokens, completion: usage.completionTokens, estimated: usage.estimated } : null,
		items,
	});
	console.log(`responses: ${file}`);
	console.log('Next: node tools/classifier-bakeoff.js --step freeze');
	return 0;
}

function loadRun(options) {
	const gold = readGold(goldPath(options));
	const out = outDir(options);
	const responsesFile = path.join(out, RESPONSES_FILE);
	const responses = readJsonFile(responsesFile, `No responses were found at ${responsesFile}. Run --step collect first.`);
	if (responses.json.goldDigest !== gold.digest) {
		throw new Refusal('The responses were collected for a different gold file. Run --step collect again for this one.');
	}
	return { gold, out, responses };
}

function stepFreeze(options) {
	const { gold, out, responses } = loadRun(options);
	const frozenFile = path.join(out, FROZEN_FILE);
	if (fs.existsSync(frozenFile)) {
		const existing = readJsonFile(frozenFile, '').json;
		if (existing.goldDigest === gold.digest && existing.heldOutScoredAt) {
			throw new Refusal('The held-out set has already been scored against bands frozen for this gold file. A new freeze needs a new gold set.');
		}
	}
	const { calibration: dev, heldOut } = splitIds(gold.items);
	const rows = buildRows(gold.items, responses.json);
	const devRows = rows.filter(row => dev.has(row.id));
	const chosen = chooseRecalibration(devRows);
	const thresholds = fitThresholds(devRows, chosen.recalibration);
	const frozen = {
		format: 'fettle-classifier-frozen',
		version: 1,
		check: 'link-purpose',
		seed: SPLIT_SEED,
		goldDigest: gold.digest,
		responsesDigest: responses.digest,
		frozenAt: new Date().toISOString(),
		counts: { calibration: dev.size, heldOut: heldOut.size },
		thresholds: { tauHigh: thresholds.tauHigh, tauAbstain: thresholds.tauAbstain, recalibration: thresholds.recalibration },
		calibrationSplit: { rawEce: chosen.rawEce, calibratedEce: chosen.calibratedEce, show: thresholds.onCalibration },
		heldOutScoredAt: null,
	};
	writeLocal(frozenFile, frozen);
	console.log(`split: ${dev.size} calibration, ${heldOut.size} held out (seed ${SPLIT_SEED})`);
	console.log(thresholds.tauHigh === null
		? `No band reached precision ${GATE.precision} on the calibration split; the held-out run will show nothing.`
		: `frozen band: P(unclear) at least ${thresholds.tauHigh} and P(cannot_tell) at most ${thresholds.tauAbstain}${thresholds.recalibration ? ', after Platt scaling' : ''}; calibration-split precision ${fmt(thresholds.onCalibration.precision)} over ${thresholds.onCalibration.shown} shown`);
	console.log(`frozen: ${frozenFile}`);
	console.log('Next: node tools/classifier-bakeoff.js --step score');
	return 0;
}

function fmt(value, places) {
	if (value === null || value === undefined) return '–';
	if (typeof value === 'boolean') return value ? 'yes' : 'no';
	return Number.isInteger(value) ? String(value) : Number(value).toFixed(places === undefined ? 3 : places);
}

function scoreHeldOut(gold, responses, frozen) {
	const { heldOut } = splitIds(gold.items);
	const rows = buildRows(gold.items, responses).filter(row => heldOut.has(row.id));
	const thresholds = frozen.thresholds;
	const jevShown = row => bandFor(row.jev && row.jev.p, thresholds) === 'show';
	const bands = { show: 0, quiet: 0, clear: 0, abstain: 0, error: 0 };
	rows.forEach(row => { bands[bandFor(row.jev && row.jev.p, thresholds)] += 1; });
	const jev = showMetrics(rows, jevShown);
	const calibration = reliability(calibrationPoints(rows, thresholds.recalibration));
	const baseline = baselineComparison(rows, jevShown);
	const stability = stabilityOf(rows, thresholds, jevShown);
	const agreement = cohenKappa(gold.items.filter(item => item.secondLabel).map(item => [item.label, item.secondLabel]));
	const allJevCalls = rows.reduce((list, row) => list.concat(row.jevCalls), []);
	const allChatCalls = rows.reduce((list, row) => list.concat(row.chatCalls), []);
	const costs = allJevCalls.map(call => call.cost).filter(cost => typeof cost === 'number');
	const chat = showMetrics(rows, row => row.chatShown);
	const numbers = {
		items: gold.items.length,
		negativeShare: gold.items.filter(item => item.label === 'clear').length / gold.items.length,
		overlapShare: agreement.n / gold.items.length,
		repeats: Number(responses.repeats || 0),
		precision: jev.precision,
		shown: jev.shown,
		beatsBaseline: baseline.beats,
		ece: calibration.ece,
		stability: stability.share,
	};
	return {
		numbers,
		verdict: gateVerdict(numbers),
		heldOut: rows.length,
		jev,
		bands,
		abstentionRate: rows.length ? (bands.abstain + bands.error) / rows.length : null,
		calibration,
		baseline,
		stability,
		agreement,
		chat,
		chatOnFlagged: showMetrics(rows, row => row.detector && row.chatShown),
		detector: showMetrics(rows, row => row.detector),
		jevCost: { calls: allJevCalls.length, usd: costs.length ? costs.reduce((a, b) => a + b, 0) : null },
		jevLatency: { p50: percentile(allJevCalls.map(call => call.ms).filter(Number.isFinite), 0.5), p95: percentile(allJevCalls.map(call => call.ms).filter(Number.isFinite), 0.95) },
		chatLatency: { p50: percentile(allChatCalls.map(call => call.ms).filter(Number.isFinite), 0.5), p95: percentile(allChatCalls.map(call => call.ms).filter(Number.isFinite), 0.95) },
	};
}

function comparisonWords(jev, chat) {
	if (jev.precision === null || chat.precision === null) return 'Not comparable: one of the two showed nothing on the held-out set.';
	const precision = Math.abs(jev.precision - chat.precision) < 0.02 ? 'about as precise as' : (jev.precision > chat.precision ? 'more precise than' : 'less precise than');
	const catches = jev.truePositives === chat.truePositives ? 'as many' : (jev.truePositives > chat.truePositives ? 'more' : 'fewer');
	return `The decision model was ${precision} the shipped chat prompt and caught ${catches} unclear links (${jev.truePositives} against ${chat.truePositives}).`;
}

function metricRow(name, metrics) {
	return `| ${name} | ${metrics.shown} | ${fmt(metrics.precision)} | ${fmt(metrics.precisionLower95)} | ${fmt(metrics.recall)} | ${fmt(metrics.coverage)} | ${fmt(metrics.confidentlyWrongRate)} |`;
}

function renderRecord(result, responses, frozen, now) {
	const lines = [
		`# Link-purpose classifier bake-off – ${Lib.dateStamp(now)}`,
		'',
		'Aggregate numbers only: no candidate id and no word of a candidate.',
		'',
		`**Verdict: ${result.verdict.go ? 'GO' : 'NO-GO'}** against the pre-registered thresholds of §10.2.`,
		'',
		`- Service: ${responses.service}; zero-data-retention preference sent: ${fmt(responses.zeroDataRetention)}`,
		`- Decision model: ${responses.classifierModel || 'not asked'}${responses.classifierSnapshots && responses.classifierSnapshots.length ? ` (answered as ${responses.classifierSnapshots.join(', ')})` : ''}`,
		`- Chat model: ${responses.chatModel || 'not asked'}; ${FEATURE} prompt version ${responses.chatPromptVersion}`,
		`- Repeats per candidate: ${responses.repeats}; split seed ${frozen.seed}; ${frozen.counts.calibration} calibration, ${frozen.counts.heldOut} held out`,
		`- Frozen band: ${frozen.thresholds.tauHigh === null ? 'none reached the precision target on the calibration split' : `P(unclear) ≥ ${frozen.thresholds.tauHigh}, P(cannot_tell) ≤ ${frozen.thresholds.tauAbstain}${frozen.thresholds.recalibration ? ', after Platt scaling' : ''}`} (frozen ${frozen.frozenAt})`,
		`- Gold digest: ${frozen.goldDigest.slice(0, 12)}`,
		'',
		'## Gate',
		'',
		'| Check | Value | Target | Pass |',
		'|---|---|---|---|',
		...result.verdict.checks.map(check => `| ${check.name} | ${fmt(check.value)} | ${check.target} | ${check.pass ? 'yes' : 'no'} |`),
		'',
		`"Beats the deterministic baseline" is read as: the decision model catches unclear links the detector misses at precision ${GATE.precision} or better, or shows a subset of the detector's flags that is at least that precise and more precise than the detector. The ECE bound of ${GATE.maxEce} is the harness's reading of §10.2, which names none.`,
		'',
		'## Held-out show band, all three',
		'',
		'| Backend | Shown | Precision | Precision, 95% lower | Recall | Coverage | Confidently wrong |',
		'|---|---|---|---|---|---|---|',
		metricRow('Decision model', result.jev),
		metricRow('Shipped chat prompt, every candidate', result.chat),
		metricRow('Shipped chat prompt, detector-flagged only (as the Scanner runs it)', result.chatOnFlagged),
		metricRow('Deterministic detector', result.detector),
		'',
		comparisonWords(result.jev, result.chat),
		'',
		`Decision-model bands on the held-out set: show ${result.bands.show}, quiet ${result.bands.quiet}, read as clear ${result.bands.clear}, abstained ${result.bands.abstain}, no valid answer ${result.bands.error}; abstention rate ${fmt(result.abstentionRate)}.`,
		'',
		`Against the detector: ${result.baseline.addedCatches} unclear links caught that the detector missed (precision ${fmt(result.baseline.addedCatchPrecision)}); ${result.baseline.removedFalsePositives} detector false positives left unshown; precision on detector-flagged links ${fmt(result.baseline.precisionOnDetectorFlagged)} against the detector's ${fmt(result.baseline.detectorPrecision)}.`,
		'',
		`Stability: ${result.stability.stable} of ${result.stability.shown} shown items were in the show band on every repeat.`,
		'',
		`Labeller agreement: ${result.agreement.n} candidates labelled twice; agreement ${fmt(result.agreement.agreement)}, Cohen's kappa ${fmt(result.agreement.kappa)}.`,
		'',
		`Cost and latency: ${result.jevCost.calls} decision calls on the held-out set cost ${result.jevCost.usd === null ? 'an unreported amount' : `$${result.jevCost.usd.toFixed(6)}`}; decision latency p50 ${fmt(result.jevLatency.p50, 0)} ms, p95 ${fmt(result.jevLatency.p95, 0)} ms; chat latency p50 ${fmt(result.chatLatency.p50, 0)} ms, p95 ${fmt(result.chatLatency.p95, 0)} ms.`,
		'',
		'## Reliability (held out)',
		'',
		`Expected calibration error: ${fmt(result.calibration.ece)} (calibration split: raw ${fmt(frozen.calibrationSplit.rawEce)}${frozen.calibrationSplit.calibratedEce === null ? '' : `, after scaling ${fmt(frozen.calibrationSplit.calibratedEce)}`}).`,
		'',
		'| P(unclear) | Candidates | Mean P | Observed unclear |',
		'|---|---|---|---|',
		...result.calibration.table.map(row => `| ${row.bin} | ${row.n} | ${fmt(row.meanP)} | ${fmt(row.observed)} |`),
		'',
	];
	return lines.join('\n');
}

function stepScore(options, now) {
	const { gold, out, responses } = loadRun(options);
	const frozenFile = path.join(out, FROZEN_FILE);
	const frozen = readJsonFile(frozenFile, `No frozen bands were found at ${frozenFile}. Run --step freeze first.`).json;
	if (frozen.goldDigest !== gold.digest || frozen.responsesDigest !== responses.digest) {
		throw new Refusal('The frozen bands were chosen for a different gold file or different responses. Run --step freeze again.');
	}
	if (frozen.heldOutScoredAt) {
		throw new Refusal(`The held-out set was already scored against these bands on ${frozen.heldOutScoredAt}. It is scored once.`);
	}
	const result = scoreHeldOut(gold, responses.json, frozen);
	const recordDir = path.resolve(Lib.ROOT, options['record-dir'] || Lib.DEFAULT_RECORD_DIR);
	const file = Lib.writeRecord(Lib.recordPath(recordDir, 'link-purpose', now), renderRecord(result, responses.json, frozen, now), '');
	writeLocal(frozenFile, Object.assign({}, frozen, { heldOutScoredAt: now.toISOString() }));
	console.log(`verdict: ${result.verdict.go ? 'GO' : 'NO-GO'}`);
	result.verdict.checks.forEach(check => console.log(`  ${check.pass ? 'pass' : 'FAIL'}  ${check.name}: ${fmt(check.value)} (${check.target})`));
	console.log(`record: ${file}`);
	return 0;
}

async function main(argv, env, options) {
	const settings = options || {};
	Lib.refuseKeyArgument(argv);
	const flags = Lib.parseFlags(argv, ['step', 'gold', 'out', 'base-url', 'chat-model', 'classifier-model', 'decisions-url', 'repeats', 'backends', 'zdr', 'record-dir']);
	if (!flags || !STEPS.includes(flags.step)) throw new Refusal(USAGE, 2);
	if (flags.step === 'overlap') return stepOverlap(flags);
	if (flags.step === 'collect') return stepCollect(flags, env, settings.fetchImpl);
	if (flags.step === 'freeze') return stepFreeze(flags);
	return stepScore(flags, settings.now || new Date());
}

if (require.main === module) {
	main(process.argv.slice(2), process.env)
		.then(code => process.exit(code))
		.catch(error => {
			console.error(error instanceof Refusal ? error.message : FettleAi.safeProviderMessage(String((error && error.message) || error), process.env[Lib.KEY_VARIABLE] || ''));
			process.exit(error instanceof Refusal ? error.exitCode : 1);
		});
}

module.exports = {
	GATE,
	SPLIT_SEED,
	PROMPT_VERSION,
	INVENTED_FIXTURE,
	validateGold,
	splitIds,
	overlapIds,
	detectorVerdict,
	wilsonLower,
	cohenKappa,
	fitPlatt,
	calibrate,
	reliability,
	summariseJev,
	bandFor,
	showMetrics,
	fitThresholds,
	baselineComparison,
	gateVerdict,
	main,
};
