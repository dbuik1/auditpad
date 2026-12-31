#!/usr/bin/env node
/* Auditpad – score the Scanner's alt-text image reading, on this machine.

   For development and for the gate the reading must pass before it is
   offered without the experimental label. Each item is a small page and
   one image on it. The page is built in jsdom and its image gathered by
   the Scanner's own code (ai-page-context.js), and the request is built,
   sent and read by the Scanner's own code (ai-scanner.js through the shared
   client in fettle-ai.js), so what is scored is what the Scanner would show.

   What is measured, for each model named:
   - precision of the readings that would show, with its 95% Wilson
     interval; an empty alt on a captioned image is always put to the
     auditor, so those are counted on their own and not in the precision;
   - recall of the items labelled as failing, coverage and abstention;
   - confident wrong readings, purpose accuracy by labelled purpose, how
     often a decoy shows, and precision for each subgroup;
   - whether items where abstaining is right were abstained on;
   - agreement across repeats, tokens and time per request;
   - failing items caught that the pattern checks had not flagged;
   - Cohen's kappa between the two labellers where items carry a second
     label.
   The gate passes when the lower end of the precision interval reaches the
   threshold (0.90 unless --threshold says otherwise). The model that
   passes with the highest lower end is named; when none passes, the
   reading stays experimental. Precision and the gate are read from the
   first repeat only, so repeats never inflate the sample.

   --set public (the default) reads the invented development set in
   tests/fixtures/alt-vision/, whose images are drawn here from the shapes
   beside each item. Those invented images and pages are SENT to the
   service named by --base-url.

   --set private reads the owner's gate set from --dir (local/alt-vision by
   default), which must be a folder git ignores or one outside the
   repository. Each item names its image with `imageFile`, relative to that
   folder, at most 1024 pixels on the longer edge as the Scanner sends it.
   The folder must hold client-services.json, listing under `approvedHosts`
   the services its owner has approved for these images; any other service
   is refused before anything is read. The private report holds totals
   only, with no item id.

   The key comes from the FETTLE_AI_KEY environment variable and is never
   printed, logged or written. It is never read from the command line. Plain
   http is refused unless the address is this machine's own. The report is
   written under local/, which git ignores.

   Run: node tools/eval_alt_vision.js --base-url <address>
        --models <name>[,<name>…] | --model <name>
        [--set public|private] [--dir <folder>] [--repeats <n>]
        [--variant context|no-context] [--threshold <0–1>]
        [--limit <items>] [--out local/eval/<name>.json]

   Exit codes: 0 scored, 1 a refusal or nothing to score, 2 usage. */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const Lib = require(path.join(__dirname, 'classifier-lib.js'));
const Images = require(path.join(__dirname, 'alt-vision-images.js'));
const FettleAi = require(path.join(REPO, 'app', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(REPO, 'extension', 'shared', 'ai-scanner.js'));
const ScannerAiPageContext = require(path.join(REPO, 'extension', 'shared', 'ai-page-context.js'));

const { Refusal, KEY_VARIABLE } = Lib;
const FEATURE = ScannerAiScanner.FEATURES.ALT_TEXT_VISION;
const REPORT_FORMAT = 'fettle-alt-vision-eval';
const REPORT_VERSION = 1;
const SET_FORMAT = 'fettle-alt-vision-set';
const DEFAULT_THRESHOLD = 0.9;
const PUBLIC_DIR = path.join('tests', 'fixtures', 'alt-vision');
const PRIVATE_DIR = path.join('local', 'alt-vision');
const SERVICES_FILE = 'client-services.json';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REPEATS = 5;
const IMAGE_TYPES = Object.freeze({ '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif' });
// The fields of an image's entry that carry the words around it; the
// no-context variant blanks them to measure what the context adds.
const CONTEXT_FIELDS = Object.freeze(['caption', 'nearbyText', 'otherLinkText', 'otherButtonText', 'heading', 'describedBy', 'longDescription']);
const KNOWN_FLAGS = Object.freeze(['base-url', 'models', 'model', 'set', 'dir', 'repeats', 'variant', 'threshold', 'limit', 'out']);
const USAGE = 'Usage: node tools/eval_alt_vision.js --base-url <address> --models <name>[,<name>…] [--set public|private] [--dir <folder>] [--repeats <n>] [--variant context|no-context] [--threshold <0–1>] [--limit <items>] [--out local/eval/<name>.json]';

// ---- arguments --------------------------------------------------------------

function parseArgs(argv) {
	Lib.refuseKeyArgument(argv);
	const flags = Lib.parseFlags(argv, KNOWN_FLAGS);
	if (!flags) throw new Refusal(USAGE, 2);
	if (!flags['base-url']) throw new Refusal(`Give the service address with --base-url.\n${USAGE}`, 2);
	const models = String(flags.models || flags.model || '').split(',').map(name => name.trim()).filter(Boolean);
	if (!models.length) throw new Refusal(`Name the model or models to compare with --models.\n${USAGE}`, 2);
	const set = flags.set || 'public';
	if (!['public', 'private'].includes(set)) throw new Refusal('--set is public or private.', 2);
	const variant = flags.variant || 'context';
	if (!['context', 'no-context'].includes(variant)) throw new Refusal('--variant is context or no-context.', 2);
	const repeats = flags.repeats === undefined ? 1 : Number(flags.repeats);
	if (!Number.isInteger(repeats) || repeats < 1 || repeats > MAX_REPEATS) throw new Refusal(`--repeats is a whole number from 1 to ${MAX_REPEATS}.`, 2);
	const threshold = flags.threshold === undefined ? DEFAULT_THRESHOLD : Number(flags.threshold);
	if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) throw new Refusal('--threshold is a number between 0 and 1.', 2);
	const limit = flags.limit === undefined ? 0 : Number(flags.limit);
	if (!Number.isInteger(limit) || limit < 0) throw new Refusal('--limit is a whole number.', 2);
	return {
		baseUrl: Lib.checkedAddress(flags['base-url'], '--base-url'),
		models: Array.from(new Set(models)),
		set,
		dir: flags.dir || (set === 'private' ? PRIVATE_DIR : PUBLIC_DIR),
		repeats,
		variant,
		threshold,
		limit,
		out: flags.out || '',
	};
}

// ---- the set ----------------------------------------------------------------

function readJson(file, label) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (error) {
		throw new Refusal(`${label} could not be read as JSON.`);
	}
}

// Only these service hosts may receive the private evaluation set.
function approvedHosts(dir) {
	const file = path.join(dir, SERVICES_FILE);
	if (!fs.existsSync(file)) {
		throw new Refusal(`The private set needs ${SERVICES_FILE} in its folder, listing under approvedHosts the services approved for its images. Nothing was sent.`);
	}
	const parsed = readJson(file, SERVICES_FILE);
	const hosts = Array.isArray(parsed && parsed.approvedHosts) ? parsed.approvedHosts.map(host => String(host).toLowerCase()) : [];
	if (!hosts.length) throw new Refusal(`${SERVICES_FILE} lists no approved service. Nothing was sent.`);
	return hosts;
}

function checkApprovedService(dir, baseUrl) {
	const host = new URL(baseUrl).host.toLowerCase();
	const hostname = new URL(baseUrl).hostname.toLowerCase();
	const hosts = approvedHosts(dir);
	if (!hosts.includes(host) && !hosts.includes(hostname)) {
		throw new Refusal(`${FettleAi.hostOf(baseUrl)} is not among the services approved for the private set in ${SERVICES_FILE}. Nothing was sent.`);
	}
}

// Every set file in a folder: an object in the set format, its items each
// with an id, a page and a label.
function loadSet(dir) {
	if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Refusal(`There is no folder at ${dir}.`);
	const files = fs.readdirSync(dir).filter(name => name.endsWith('.json') && name !== SERVICES_FILE).sort();
	const items = [];
	files.forEach(name => {
		const parsed = readJson(path.join(dir, name), name);
		if (!parsed || parsed.format !== SET_FORMAT || !Array.isArray(parsed.items)) return;
		const drawings = parsed.drawings || {};
		parsed.items.forEach(item => {
			if (!item || !item.id || !item.html || !item.label) throw new Refusal(`An item in ${name} lacks an id, its page or its label.`);
			if (!item.imageFile && !drawings[item.draw]) throw new Refusal(`Item ${item.id} in ${name} names no image.`);
			items.push(Object.assign({}, item, { drawing: item.imageFile ? null : drawings[item.draw] }));
		});
	});
	return items;
}

function imageDataFor(item, dir) {
	if (item.drawing) return Images.pngDataUri(item.drawing);
	const file = path.resolve(dir, item.imageFile);
	const relative = path.relative(path.resolve(dir), file);
	if (relative.startsWith('..') || path.isAbsolute(relative)) {
		throw new Refusal('An item names an image outside its own folder.');
	}
	const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
	if (!type) throw new Refusal('An item names an image that is not PNG, JPEG, WebP or GIF.');
	const bytes = fs.readFileSync(file);
	if (bytes.length > MAX_IMAGE_BYTES) throw new Refusal('An item names an image larger than 10 MB.');
	return `data:image/${type};base64,${bytes.toString('base64')}`;
}

// The image's entry, gathered from its page by the Scanner's own code.
function entryFor(item, variant) {
	const { JSDOM } = require('jsdom');
	const language = item.pageLanguage || 'en';
	const page = `<!doctype html><html lang="${String(language).replace(/[^A-Za-z-]/g, '')}"><head><title></title></head><body>${item.html}</body></html>`;
	const dom = new JSDOM(page, { url: 'https://www.example.test/' });
	const sizeOf = el => ({ width: Number(el.getAttribute('width')) || 0, height: Number(el.getAttribute('height')) || 0 });
	const entries = ScannerAiPageContext.collectImageContexts(dom.window.document, { sizeOf, withAddress: true, everyImage: true });
	const entry = entries.find(candidate => candidate.selector === '#target');
	dom.window.close();
	if (!entry) throw new Refusal(`Item ${item.id} has no image with the id target.`);
	if (variant !== 'no-context') return entry;
	const bare = Object.assign({}, entry, { notes: [] });
	CONTEXT_FIELDS.forEach(field => { bare[field] = ''; });
	return bare;
}

// ---- scoring ----------------------------------------------------------------

function wilson(successes, total) {
	if (!total) return { lower: null, upper: null };
	const z = 1.959963984540054;
	const p = successes / total;
	const denominator = 1 + (z * z) / total;
	const centre = p + (z * z) / (2 * total);
	const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
	return { lower: (centre - margin) / denominator, upper: (centre + margin) / denominator };
}

function ratio(part, whole) {
	return whole ? part / whole : null;
}

function rounded(value) {
	return value === null || value === undefined ? null : Math.round(value * 1000) / 1000;
}

// Agreement between two labellers on whether each item is acceptable.
function cohenKappa(pairs) {
	if (!pairs.length) return { n: 0, agreement: null, kappa: null };
	const n = pairs.length;
	const agree = pairs.filter(([a, b]) => a === b).length / n;
	const labels = Array.from(new Set(pairs.flat()));
	const share = (label, side) => pairs.filter(pair => pair[side] === label).length / n;
	const chance = labels.reduce((total, label) => total + share(label, 0) * share(label, 1), 0);
	return { n, agreement: rounded(agree), kappa: rounded(chance === 1 ? (agree === 1 ? 1 : 0) : (agree - chance) / (1 - chance)) };
}

// One item's first reading against its label. `failing` is a labelled
// problem; an item where abstaining is right has neither label.
function judge(item, reading) {
	const label = item.label;
	const failing = label.acceptable === false;
	const passing = label.acceptable === true;
	const answered = !!reading && reading.ok;
	const abstained = answered && reading.abstained;
	const shown = answered && reading.shown && !reading.captioned;
	return {
		failing,
		passing,
		answered,
		abstained,
		shown,
		captioned: answered && reading.captioned,
		truePositive: shown && failing,
		confidentWrong: answered && !abstained && (
			(reading.fit === 'serves_purpose' && failing)
			|| (reading.fit !== 'serves_purpose' && passing && shown)
			|| (label.acceptable === null && shown)),
		purposeRight: answered && reading.reason !== 'image-not-read' ? reading.purpose === label.purpose : null,
		unflagged: !(reading && reading.flags && reading.flags.length),
	};
}

// Totals for one model over every item. `runs` holds, for each item, the
// readings of each repeat in order.
function score(items, runs, threshold) {
	const judged = items.map((item, index) => ({ item, verdict: judge(item, runs[index][0]), repeats: runs[index] }));
	const answered = judged.filter(row => row.verdict.answered);
	const shown = judged.filter(row => row.verdict.shown);
	const truePositives = shown.filter(row => row.verdict.truePositive).length;
	const interval = wilson(truePositives, shown.length);
	const failing = judged.filter(row => row.verdict.failing);
	const byPurpose = {};
	answered.forEach(row => {
		if (row.verdict.purposeRight === null) return;
		const key = row.item.label.purpose;
		byPurpose[key] = byPurpose[key] || { n: 0, right: 0 };
		byPurpose[key].n += 1;
		if (row.verdict.purposeRight) byPurpose[key].right += 1;
	});
	Object.values(byPurpose).forEach(group => { group.accuracy = rounded(ratio(group.right, group.n)); });
	const bySubgroup = {};
	judged.forEach(row => (row.item.label.subgroup || []).forEach(name => {
		bySubgroup[name] = bySubgroup[name] || { items: 0, shown: 0, right: 0 };
		bySubgroup[name].items += 1;
		if (row.verdict.shown) {
			bySubgroup[name].shown += 1;
			if (row.verdict.truePositive) bySubgroup[name].right += 1;
		}
	}));
	Object.values(bySubgroup).forEach(group => { group.precision = rounded(ratio(group.right, group.shown)); });
	const decoys = judged.filter(row => row.item.label.decoy);
	const abstainRight = judged.filter(row => row.item.label.abstain_appropriate);
	const captioned = judged.filter(row => row.verdict.captioned);
	const repeated = judged.filter(row => row.repeats.length > 1 && row.repeats.every(reading => reading && reading.ok));
	const stable = repeated.filter(row => row.repeats.every(reading => reading.shown === row.repeats[0].shown && reading.fit === row.repeats[0].fit));
	const readings = judged.flatMap(row => row.repeats).filter(reading => reading && reading.ok);
	const lower = interval.lower;
	return {
		items: judged.length,
		answered: answered.length,
		errors: judged.length - answered.length,
		shown: shown.length,
		truePositives,
		precision: rounded(ratio(truePositives, shown.length)),
		precisionLower95: rounded(interval.lower),
		precisionUpper95: rounded(interval.upper),
		recall: rounded(ratio(failing.filter(row => row.verdict.truePositive).length, failing.length)),
		coverage: rounded(ratio(answered.filter(row => !row.verdict.abstained).length, judged.length)),
		abstention: rounded(ratio(answered.filter(row => row.verdict.abstained).length, judged.length)),
		confidentWrong: judged.filter(row => row.verdict.confidentWrong).length,
		purposeAccuracy: byPurpose,
		decoys: { items: decoys.length, shown: decoys.filter(row => row.verdict.shown).length, rate: rounded(ratio(decoys.filter(row => row.verdict.shown).length, decoys.length)) },
		subgroups: bySubgroup,
		abstainAppropriate: { items: abstainRight.length, abstained: abstainRight.filter(row => row.verdict.abstained).length },
		captioned: { surfaced: captioned.length, failing: captioned.filter(row => row.verdict.failing).length, passing: captioned.filter(row => row.verdict.passing).length },
		stability: repeated.length ? { items: repeated.length, stable: stable.length, rate: rounded(ratio(stable.length, repeated.length)) } : null,
		beyondPatternChecks: shown.filter(row => row.verdict.truePositive && row.verdict.unflagged).length,
		medianLatencyMs: median(readings.map(reading => reading.latencyMs)),
		gate: { threshold, passed: lower !== null && lower >= threshold },
	};
}

function median(values) {
	const list = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
	if (!list.length) return null;
	const middle = Math.floor(list.length / 2);
	return list.length % 2 ? list[middle] : Math.round((list[middle - 1] + list[middle]) / 2);
}

// The passing model with the highest lower bound, or null.
function winnerOf(models) {
	const passing = models.filter(model => model.scores.gate.passed);
	if (!passing.length) return null;
	return passing.slice().sort((a, b) => b.scores.precisionLower95 - a.scores.precisionLower95)[0].model;
}

function kappaOf(items) {
	return cohenKappa(items.filter(item => item.secondLabel && item.secondLabel.acceptable !== undefined)
		.map(item => [String(item.label.acceptable), String(item.secondLabel.acceptable)]));
}

// ---- the run ----------------------------------------------------------------

function configFor(baseUrl, model) {
	return FettleAi.resolveConfig({
		preferences: {
			enabled: true, coach: true, pixelsEnabled: true,
			baseUrl, model, visionModel: model,
			features: { [FEATURE]: true },
		},
		sessionConfig: { apiKey: 'eval', keyOrigin: FettleAi.serviceOrigin(baseUrl), source: 'settings' },
	});
}

async function readItem(item, prepared, client, config) {
	const started = Date.now();
	const result = await ScannerAiScanner.reviewAltTextVision({
		client, config,
		image: prepared.entry,
		imageData: prepared.imageData,
		capture: 'fetched',
		pageTitle: prepared.pageTitle,
		pageLanguage: item.pageLanguage || 'en',
		repeatCount: item.repeatCount || 1,
	});
	const latencyMs = Date.now() - started;
	if (!result || result.ok !== true) return { ok: false, reason: (result && result.reason) || 'network', latencyMs };
	const reading = result.reading;
	return {
		ok: true,
		shown: reading.shown,
		captioned: reading.captioned,
		abstained: reading.abstained,
		fit: reading.fit,
		purpose: reading.purpose,
		reason: reading.reason,
		flags: (prepared.entry.flags || []).slice(),
		latencyMs,
	};
}

async function run(argv, environment) {
	const settings = environment || {};
	const root = settings.root || REPO;
	const env = settings.env || process.env;
	const log = settings.log || (line => console.log(line));
	const options = parseArgs(argv);
	const key = String(env[KEY_VARIABLE] || '');
	if (!key) throw new Refusal(`No key was supplied. Set ${KEY_VARIABLE}, then run the command again.`);
	const started = (settings.now || (() => new Date()))();
	const outPath = options.out || path.join('local', 'eval', `alt-vision-${options.set}-${started.toISOString().replace(/[:.]/g, '-')}.json`);
	const outRelative = path.relative(root, path.resolve(root, outPath));
	if (outRelative.startsWith('..') || path.isAbsolute(outRelative) || outRelative.split(path.sep)[0] !== 'local') {
		throw new Refusal('The report can only be written under local/. Give --out a path inside it.');
	}
	let dir = path.resolve(root, options.dir);
	if (options.set === 'private') {
		if (Lib.localPathVerdict(options.dir, root) === 'not-ignored') {
			throw new Refusal(`The private set at ${options.dir} is inside the repository at a path git does not ignore. Use local/alt-vision/, which git ignores, or a folder outside the repository.`, 2);
		}
		checkApprovedService(dir, options.baseUrl);
	}
	let items = loadSet(dir);
	if (options.limit) items = items.slice(0, options.limit);
	if (!items.length) throw new Refusal('The set holds no item to score.');
	const prepared = items.map(item => ({ entry: entryFor(item, options.variant), imageData: imageDataFor(item, dir), pageTitle: options.variant === 'no-context' ? '' : (item.pageTitle || '') }));

	const fetchImpl = settings.fetch || globalThis.fetch;
	log(`Reading ${items.length} image${items.length === 1 ? '' : 's'} from the ${options.set} set ${options.repeats} time${options.repeats === 1 ? '' : 's'} with each of ${options.models.length} model${options.models.length === 1 ? '' : 's'}. Each image and its page context are sent to ${FettleAi.hostOf(options.baseUrl)}.`);
	const models = [];
	for (const model of options.models) {
		const config = configFor(options.baseUrl, model);
		const client = FettleAi.createClient({ baseUrl: options.baseUrl, apiKey: key, model, visionModel: model, contextOptions: config.contextOptions, fetchImpl });
		const runs = [];
		for (let index = 0; index < items.length; index += 1) {
			const readings = [];
			for (let repeat = 0; repeat < options.repeats; repeat += 1) {
				// One at a time: a development run should not trip a rate limit.
				// eslint-disable-next-line no-await-in-loop
				readings.push(await readItem(items[index], prepared[index], client, config));
			}
			runs.push(readings);
			if (options.set === 'public') {
				const first = readings[0];
				log(`  ${model}  ${items[index].id}  ${first.ok ? `${first.shown ? 'shown' : first.captioned ? 'put to the auditor' : first.abstained ? 'abstained' : 'not shown'}  ${first.fit}` : `no answer (${first.reason})`}`);
			}
		}
		const scores = score(items, runs, options.threshold);
		const usage = client.usage || {};
		scores.tokens = { prompt: usage.promptTokens || 0, completion: usage.completionTokens || 0, estimated: !!usage.estimated, requests: usage.requests || 0 };
		const entry = { model, scores };
		if (options.set === 'public') {
			entry.items = items.map((item, index) => ({ id: item.id, readings: runs[index].map(reading => (reading.ok
				? { shown: reading.shown, captioned: reading.captioned, abstained: reading.abstained, fit: reading.fit, purpose: reading.purpose, reason: reading.reason }
				: { error: reading.reason })) }));
		}
		models.push(entry);
	}
	const winner = winnerOf(models);
	const report = {
		format: REPORT_FORMAT,
		version: REPORT_VERSION,
		generatedAt: started.toISOString(),
		feature: FEATURE,
		promptVersion: FettleAi.featureById(FEATURE).promptVersion,
		set: options.set,
		variant: options.variant,
		repeats: options.repeats,
		threshold: options.threshold,
		service: FettleAi.hostOf(options.baseUrl),
		items: items.length,
		labellerAgreement: kappaOf(items),
		models,
		winner,
	};
	const text = `${JSON.stringify(report, null, '\t')}\n`;
	if (text.includes(key)) throw new Refusal('The report would have carried the key, so it was not written.');
	const destination = path.resolve(root, outPath);
	fs.mkdirSync(path.dirname(destination), { recursive: true });
	fs.writeFileSync(destination, text, 'utf8');
	models.forEach(({ model, scores }) => {
		log(`${model}: ${scores.shown} shown, precision ${show(scores.precision)} (95% interval ${show(scores.precisionLower95)}–${show(scores.precisionUpper95)}), recall ${show(scores.recall)}, abstention ${show(scores.abstention)}, ${scores.confidentWrong} confident wrong, ${scores.errors} unanswered`);
		log(`  decoys shown ${scores.decoys.shown} of ${scores.decoys.items}, captioned put to the auditor ${scores.captioned.surfaced}, caught beyond the pattern checks ${scores.beyondPatternChecks}, gate ${scores.gate.passed ? 'passed' : 'not passed'}`);
	});
	log(winner ? `Gate passed: ${winner} has the highest lower bound.` : 'No model passed the gate, so the reading stays experimental.');
	log(`Report written to ${path.relative(root, destination).split(path.sep).join('/')}`);
	return { report, path: destination };
}

function show(value) {
	return value === null || value === undefined ? '–' : String(value);
}

if (require.main === module) {
	run(process.argv.slice(2)).then(() => { process.exitCode = 0; }, error => {
		const key = process.env[KEY_VARIABLE];
		let message = String((error && error.message) || error);
		if (key) message = message.split(key).join('[key]');
		console.error(message);
		process.exit(error instanceof Refusal ? error.exitCode : 1);
	});
}

module.exports = { run, parseArgs, loadSet, entryFor, judge, score, wilson, cohenKappa, winnerOf, kappaOf, approvedHosts, checkApprovedService, Refusal, KEY_VARIABLE, DEFAULT_THRESHOLD, SET_FORMAT };
