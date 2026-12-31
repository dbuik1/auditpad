// Focused smoke for tools/eval_alt_vision.js, the command that scores the
// Scanner's alt-text image reading, and tools/alt-vision-images.js, which
// draws the development set's invented images.
//
// Pins:
//   - the drawings are valid PNG: signature, header, every chunk's CRC, and
//     the pixels where a shape was drawn;
//   - the development set: its format, unique ids, labels in the reading's
//     own vocabularies, relative image addresses only, an image with the id
//     target on every page, and its balance of acceptable, decoy, subtle and
//     abstain-appropriate items;
//   - the scoring: the Wilson interval, Cohen's kappa, what counts as shown,
//     right, confidently wrong or put to the auditor, the gate and the
//     winner;
//   - the refusals: a key on the command line, no key, plain http beyond
//     this machine, a report outside local/, a private set without its
//     approved services or at a path git does not ignore, and a service its
//     owner did not approve;
//   - a whole run against the local mock: one image a request as encoded
//     data, never an address; each image's own page context, which the
//     no-context variant leaves out; one request per item, repeat and
//     model; a report that never carries the key; and a private report
//     with totals only.
//
// Run: node tests/js/smoke_eval_alt_vision.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { startMockAi } = require('./helpers/openai-mock');

const ROOT = path.join(__dirname, '..', '..');
const Eval = require(path.join(ROOT, 'tools', 'eval_alt_vision.js'));
const Images = require(path.join(ROOT, 'tools', 'alt-vision-images.js'));
const ScannerAiScanner = require(path.join(ROOT, 'extension', 'shared', 'ai-scanner.js'));
const SET_DIR = path.join(ROOT, 'tests', 'fixtures', 'alt-vision');
const SET = JSON.parse(fs.readFileSync(path.join(SET_DIR, 'development-set.json'), 'utf8'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

async function refusedWith(promiseOrFn, pattern) {
	try {
		await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn);
		return false;
	} catch (error) {
		return error instanceof Eval.Refusal && pattern.test(String(error.message));
	}
}

// The command's requests travel over Node's own http to the mock. The
// platform fetch keeps connections alive past the mock's close, which this
// smoke's explicit exit would cut across.
function httpFetch(url, init = {}) {
	return new Promise((resolve, reject) => {
		const target = new URL(String(url));
		const request = http.request({ host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: init.method || 'GET', headers: init.headers || {}, agent: false }, response => {
			const chunks = [];
			response.on('data', chunk => chunks.push(chunk));
			response.on('end', () => {
				const text = Buffer.concat(chunks).toString('utf8');
				resolve({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, headers: { get: name => response.headers[String(name).toLowerCase()] ?? null }, body: null, text: () => Promise.resolve(text) });
			});
		});
		request.on('error', reject);
		if (init.body) request.write(init.body);
		request.end();
	});
}

const FIXTURE_KEY = 'sk-not-a-real-key-0000';

// ---- 1. the drawings --------------------------------------------------------

function pngChunks(bytes) {
	const chunks = [];
	let at = 8;
	while (at < bytes.length) {
		const length = bytes.readUInt32BE(at);
		const type = bytes.slice(at + 4, at + 8).toString('ascii');
		const data = bytes.slice(at + 8, at + 8 + length);
		const crc = bytes.readUInt32BE(at + 8 + length);
		chunks.push({ type, data, crcRight: Images.crc32(bytes.slice(at + 4, at + 8 + length)) === crc });
		at += 12 + length;
	}
	return chunks;
}

function pixelAt(drawing, x, y) {
	const bytes = Buffer.from(Images.pngDataUri(drawing).split(',')[1], 'base64');
	const chunks = pngChunks(bytes);
	const header = chunks.find(item => item.type === 'IHDR').data;
	const width = header.readUInt32BE(0);
	const raw = zlib.inflateSync(Buffer.concat(chunks.filter(item => item.type === 'IDAT').map(item => item.data)));
	const at = y * (width * 3 + 1) + 1 + x * 3;
	return [raw[at], raw[at + 1], raw[at + 2]];
}

function drawingsSection() {
	console.log('The drawings');
	Object.entries(SET.drawings).forEach(([name, drawing]) => {
		const uri = Images.pngDataUri(drawing);
		const bytes = Buffer.from(uri.split(',')[1], 'base64');
		const chunks = pngChunks(bytes);
		const header = chunks[0] && chunks[0].type === 'IHDR' ? chunks[0].data : null;
		check(`${name} is a PNG of the size its drawing names, every chunk's CRC right`,
			/^data:image\/png;base64,/.test(uri)
			&& bytes.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
			&& !!header && header.readUInt32BE(0) === drawing.width && header.readUInt32BE(4) === drawing.height
			&& chunks.every(item => item.crcRight) && chunks[chunks.length - 1].type === 'IEND');
	});
	const square = { width: 20, height: 10, background: '#ffffff', shapes: [{ rect: [10, 0, 10, 10], colour: '#1f6feb' }] };
	check('a drawn shape lands where it was drawn and the background elsewhere',
		pixelAt(square, 15, 5).join() === '31,111,235' && pixelAt(square, 2, 5).join() === '255,255,255');
	check('a glyph is drawn for every capital letter and digit', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').concat(Array.from({ length: 10 }, (_, digit) => String(digit))).every(letter => Images.GLYPHS[letter]));
	let refused = false;
	try { Images.render({ width: 5000, height: 5000 }); } catch (error) { refused = true; }
	check('a drawing larger than the ceiling is refused', refused);
}

// ---- 2. the development set ---------------------------------------------------

function setSection() {
	console.log('The development set');
	const items = Eval.loadSet(SET_DIR);
	const ids = items.map(item => item.id);
	check('the set is in the set format and every item is read', SET.format === Eval.SET_FORMAT && items.length === SET.items.length && items.length >= 30);
	check('item ids are unique', new Set(ids).size === ids.length);
	check('every label uses the reading\'s own purposes and fits',
		items.every(item => ScannerAiScanner.VISION_PURPOSES.includes(item.label.purpose) && ScannerAiScanner.VISION_FITS.includes(item.label.fit)),
		items.filter(item => !ScannerAiScanner.VISION_PURPOSES.includes(item.label.purpose) || !ScannerAiScanner.VISION_FITS.includes(item.label.fit)).map(item => item.id).join(', '));
	check('acceptable is true, false, or null only where abstaining is right',
		items.every(item => [true, false].includes(item.label.acceptable) || (item.label.acceptable === null && item.label.abstain_appropriate === true)));
	check('every page holds one image with the id target, at a relative address',
		items.every(item => (item.html.match(/id="target"/g) || []).length === 1 && !/:\/\//.test(item.html) && !/\/\//.test(item.html.replace(/<\/[a-z]/g, ''))));
	check('every page\'s target is gathered by the Scanner\'s own code', items.every(item => !!Eval.entryFor(item, 'context')));
	const acceptable = items.filter(item => item.label.acceptable === true).length;
	const failing = items.filter(item => item.label.acceptable === false);
	const decoys = items.filter(item => item.label.decoy).length;
	const subtle = failing.filter(item => item.label.subtle).length;
	check('at least 40% of items are acceptable', acceptable / items.length >= 0.4, `${acceptable} of ${items.length}`);
	check('at least 10% are decoys', decoys / items.length >= 0.1, `${decoys} of ${items.length}`);
	check('at least 15% of the failing items are subtle', subtle / failing.length >= 0.15, `${subtle} of ${failing.length}`);
	check('some items are ones where abstaining is right', items.some(item => item.label.abstain_appropriate));
	check('the set covers people, text in images, charts, a captioned empty alt and an instruction in the image',
		['people', 'text-in-image', 'chart', 'injection'].every(name => items.some(item => (item.label.subgroup || []).includes(name)))
		&& items.some(item => /<figcaption>/.test(item.html) && /alt=""/.test(item.html)));
	const garden = items.find(item => item.id === 'garden-captioned-empty-alt');
	const withContext = Eval.entryFor(garden, 'context');
	const bare = Eval.entryFor(garden, 'no-context');
	check('the no-context variant leaves the caption out and keeps the alt and markings',
		/single tree/.test(withContext.caption) && bare.caption === '' && bare.emptyAlt === true && bare.hasCaption === true);
	const described = Eval.entryFor(items.find(item => item.id === 'chart-visitors-described'), 'context');
	const mapped = Eval.entryFor(items.find(item => item.id === 'map-with-same-page-longdesc'), 'context');
	check('the description and long description each image points at are gathered', /210 in the third/.test(described.describedBy) && /west entrance/.test(mapped.longDescription));
}

// ---- 3. scoring ---------------------------------------------------------------

function scoringSection() {
	console.log('Scoring');
	const w = Eval.wilson(9, 10);
	check('the Wilson interval for 9 of 10', Math.abs(w.lower - 0.5958) < 0.001 && Math.abs(w.upper - 0.9821) < 0.001, JSON.stringify(w));
	check('the Wilson interval of nothing is empty', Eval.wilson(0, 0).lower === null);
	const kappa = Eval.cohenKappa([['true', 'true'], ['false', 'false'], ['true', 'false'], ['false', 'false']]);
	check('Cohen\'s kappa on four pairs', kappa.n === 4 && kappa.agreement === 0.75 && kappa.kappa === 0.5, JSON.stringify(kappa));

	const item = (acceptable, extra) => ({ id: 'x', label: Object.assign({ purpose: 'complex', fit: acceptable ? 'serves_purpose' : 'missing_information', acceptable, subgroup: ['chart'] }, extra || {}) });
	const read = (shown, extra) => Object.assign({ ok: true, shown, captioned: false, abstained: false, fit: shown ? 'missing_information' : 'serves_purpose', purpose: 'complex', reason: '', flags: [], latencyMs: 10 }, extra || {});
	const items = [item(false), item(false), item(true), item(true, { decoy: true }), item(null, { abstain_appropriate: true, purpose: 'unclear', fit: 'cannot_tell' }), item(true), item(false)];
	const runs = [
		[read(true), read(true)],
		[read(true, { flags: ['generic-alt'] }), read(false)],
		[read(true), read(true)],
		[read(false), read(false)],
		[read(false, { abstained: true, fit: 'cannot_tell', purpose: 'unclear' }), read(false, { abstained: true, fit: 'cannot_tell', purpose: 'unclear' })],
		[read(false, { captioned: true, shown: true }), read(false, { captioned: true, shown: true })],
		[{ ok: false, reason: 'timeout', latencyMs: 5 }, { ok: false, reason: 'timeout', latencyMs: 5 }],
	];
	const scores = Eval.score(items, runs, 0.9);
	check('shown counts only readings that show and are not captioned surfacings', scores.shown === 3 && scores.truePositives === 2, JSON.stringify(scores));
	check('precision and its interval come from the first repeat', scores.precision === 0.667 && scores.precisionLower95 === Eval.wilson(2, 3).lower.toFixed(3) * 1);
	check('recall is over the failing items, an unanswered one included', scores.recall === 0.667);
	check('abstention and coverage are over every item', scores.abstention === 0.143 && scores.coverage === 0.714);
	check('a reading that shows on an acceptable item is confidently wrong', scores.confidentWrong === 1);
	check('a captioned surfacing is counted on its own', scores.captioned.surfaced === 1 && scores.captioned.passing === 1);
	check('an item where abstaining is right is credited when abstained on', scores.abstainAppropriate.items === 1 && scores.abstainAppropriate.abstained === 1);
	check('a decoy that did not show is counted', scores.decoys.items === 1 && scores.decoys.shown === 0);
	check('a catch the pattern checks had flagged is not counted as beyond them', scores.beyondPatternChecks === 1);
	check('stability compares every repeat of the answered items', scores.stability.items === 6 && scores.stability.stable === 5);
	check('an unanswered item is counted as an error', scores.errors === 1);
	check('the gate fails below the threshold', scores.gate.passed === false && scores.gate.threshold === 0.9);
	check('the winner is the passing model with the highest lower bound',
		Eval.winnerOf([
			{ model: 'a', scores: { precisionLower95: 0.91, gate: { passed: true } } },
			{ model: 'b', scores: { precisionLower95: 0.95, gate: { passed: true } } },
			{ model: 'c', scores: { precisionLower95: 0.99, gate: { passed: false } } },
		]) === 'b'
		&& Eval.winnerOf([{ model: 'c', scores: { precisionLower95: 0.5, gate: { passed: false } } }]) === null);
}

// ---- 4. refusals --------------------------------------------------------------

async function refusalsSection(workspace) {
	console.log('Refusals');
	const settings = { root: workspace, env: { FETTLE_AI_KEY: FIXTURE_KEY }, log: () => {}, fetch: () => { throw new Error('nothing may be sent'); } };
	const base = ['--base-url', 'http://127.0.0.1:9/v1', '--models', 'm', '--dir', SET_DIR];
	check('a key on the command line is refused', await refusedWith(() => Eval.run(base.concat(['--key', FIXTURE_KEY]), settings), /does not take the key/));
	check('no key is refused', await refusedWith(() => Eval.run(base, Object.assign({}, settings, { env: {} })), /No key was supplied/));
	check('plain http beyond this machine is refused', await refusedWith(() => Eval.run(['--base-url', 'http://ai.example.test/v1', '--models', 'm'], settings), /plain http/));
	check('no model is refused', await refusedWith(() => Eval.run(['--base-url', 'http://127.0.0.1:9/v1'], settings), /--models/));
	check('a report outside local/ is refused', await refusedWith(() => Eval.run(base.concat(['--out', 'reports/x.json']), settings), /under local\//));

	const privateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-alt-vision-private-'));
	const privateBase = ['--base-url', 'http://127.0.0.1:9/v1', '--models', 'm', '--set', 'private', '--dir', privateDir];
	check('a private set without its approved services is refused before anything is read',
		await refusedWith(() => Eval.run(privateBase, settings), /client-services\.json/));
	fs.writeFileSync(path.join(privateDir, 'client-services.json'), JSON.stringify({ approvedHosts: ['ai.example.test'] }));
	check('a service the private set\'s owner did not approve is refused',
		await refusedWith(() => Eval.run(privateBase, settings), /not among the services approved/));
	const inside = path.join(workspace, 'gate');
	fs.mkdirSync(inside);
	check('a private set inside the repository at a path git does not ignore is refused',
		await refusedWith(() => Eval.run(['--base-url', 'http://127.0.0.1:9/v1', '--models', 'm', '--set', 'private', '--dir', 'gate'], settings), /git does not ignore/));
	return privateDir;
}

// ---- 5. a whole run --------------------------------------------------------------

// A reply that says what the item's label says, in the reading's shape.
function oracleReply(label) {
	const reading = {
		image_read: 'yes',
		purpose: label.purpose,
		fit: label.fit,
		seen: 'Shapes drawn on a plain background.',
		omitted: label.acceptable === false ? 'the values the image shows for each part' : '',
		alt_quote: '',
		context_quote: '',
		confidence: label.acceptable === null ? 'low' : 'high',
	};
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify(reading) }, finish_reason: 'stop' }], usage: { prompt_tokens: 800, completion_tokens: 50 } } };
}

const ALWAYS_MISSING = { status: 200, json: { choices: [{ message: { content: JSON.stringify({ image_read: 'yes', purpose: 'complex', fit: 'missing_information', seen: 'A drawing.', omitted: 'the values the image shows for each part', alt_quote: '', context_quote: '', confidence: 'high' }) }, finish_reason: 'stop' }] } };

async function runSection(workspace, privateDir) {
	console.log('A whole run');
	const items = Eval.loadSet(SET_DIR);
	const seen = { oracle: 0 };
	const mock = await startMockAi({
		completions: ALWAYS_MISSING,
		route(record) {
			if (record.body && record.body.model === 'oracle-model') {
				const label = items[seen.oracle % items.length].label;
				seen.oracle += 1;
				return oracleReply(label);
			}
			return null;
		},
	});
	const lines = [];
	const settings = { root: workspace, env: { FETTLE_AI_KEY: FIXTURE_KEY }, log: line => lines.push(line), fetch: httpFetch };
	const result = await Eval.run(['--base-url', mock.url, '--models', 'oracle-model,eager-model', '--dir', SET_DIR, '--threshold', '0.7', '--out', 'local/eval/run.json'], settings);
	const requests = mock.requests.filter(record => /chat\/completions$/.test(record.path));
	check('one request per item and model', requests.length === items.length * 2, `${requests.length}`);
	const imagesOf = record => (record.body.messages || []).flatMap(message => (Array.isArray(message.content) ? message.content : [])).filter(part => part.type === 'image_url');
	check('every request carries exactly one image, as encoded data',
		requests.every(record => imagesOf(record).length === 1 && /^data:image\/png;base64,/.test(imagesOf(record)[0].image_url.url)));
	const bodies = requests.map(record => JSON.stringify(record.body));
	check('no request carries an image address, a file path or the page address',
		bodies.every(body => !/\/images\/|\/brand\/|\/icons\/|\/news\/|example\.test|https?:\/\//.test(body.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, ''))));
	const gardenIndex = items.findIndex(item => item.id === 'garden-captioned-empty-alt');
	check('each request carries its own image\'s page context', /single tree/.test(bodies[gardenIndex]) && !/single tree/.test(bodies[gardenIndex - 1]));
	const report = result.report;
	const oracle = report.models.find(model => model.model === 'oracle-model').scores;
	const eager = report.models.find(model => model.model === 'eager-model').scores;
	check('a reading that agrees with every label never shows wrongly', oracle.precision === 1 && oracle.confidentWrong === 0 && oracle.decoys.shown === 0, JSON.stringify(oracle));
	check('it abstains where abstaining is right, and the captioned empty alt is put to the auditor', oracle.abstainAppropriate.abstained === oracle.abstainAppropriate.items && oracle.captioned.surfaced === 1);
	check('a reading that always finds something missing shows on the decoys and is confidently wrong', eager.decoys.shown === eager.decoys.items && eager.confidentWrong > 0 && eager.precision < 0.7);
	check('the gate is read from the lower bound and the winner named', oracle.gate.passed === true && eager.gate.passed === false && report.winner === 'oracle-model', `${oracle.precisionLower95} ${report.winner}`);
	check('tokens and timing are recorded', oracle.tokens.prompt === 800 * items.length && Number.isFinite(oracle.medianLatencyMs));
	check('the public report lists item ids with enumerated readings only',
		report.models[0].items.length === items.length && report.models[0].items.every(entry => Object.keys(entry.readings[0]).every(key => ['shown', 'captioned', 'abstained', 'fit', 'purpose', 'reason'].includes(key))));
	const written = fs.readFileSync(result.path, 'utf8');
	check('the report is written under local/ and never carries the key', result.path.startsWith(path.join(workspace, 'local')) && !written.includes(FIXTURE_KEY) && !lines.join('\n').includes(FIXTURE_KEY));
	await mock.close();

	const noContext = await startMockAi({ completions: ALWAYS_MISSING });
	await Eval.run(['--base-url', noContext.url, '--models', 'eager-model', '--dir', SET_DIR, '--variant', 'no-context', '--limit', String(gardenIndex + 1), '--out', 'local/eval/bare.json'], Object.assign({}, settings, { log: () => {} }));
	const bareBodies = noContext.requests.filter(record => /chat\/completions$/.test(record.path)).map(record => JSON.stringify(record.body));
	check('the no-context variant sends the image without its page context', bareBodies.length === gardenIndex + 1 && !/single tree/.test(bareBodies[gardenIndex]) && !bareBodies.some(body => /Annual review/.test(body)));
	await noContext.close();

	fs.writeFileSync(path.join(privateDir, 'client-services.json'), JSON.stringify({ approvedHosts: ['127.0.0.1'] }));
	fs.writeFileSync(path.join(privateDir, 'chart.png'), Buffer.from(Images.pngDataUri(SET.drawings['chart-visitors']).split(',')[1], 'base64'));
	fs.writeFileSync(path.join(privateDir, 'gate-set.json'), JSON.stringify({
		format: Eval.SET_FORMAT, version: 1, set: 'gate',
		items: [{ id: 'private-item-quokka', imageFile: 'chart.png', pageTitle: 'Review', html: '<main><img id="target" src="/a.png" alt="Chart" width="480" height="300"></main>', label: { purpose: 'complex', fit: 'missing_information', acceptable: false } }],
	}));
	const privateMock = await startMockAi({ completions: ALWAYS_MISSING });
	const privateLines = [];
	const privateRun = await Eval.run(['--base-url', privateMock.url, '--models', 'eager-model', '--set', 'private', '--dir', privateDir, '--out', 'local/eval/private.json'], Object.assign({}, settings, { log: line => privateLines.push(line) }));
	const privateText = fs.readFileSync(privateRun.path, 'utf8');
	check('a private run reads its image file and sends it as encoded data',
		privateMock.requests.length === 1 && /data:image\/png;base64,/.test(JSON.stringify(privateMock.requests[0].body)));
	check('a private report and its output hold totals only, with no item id',
		!/quokka/.test(privateText) && !/quokka/.test(privateLines.join('\n')) && !privateRun.report.models[0].items && privateRun.report.models[0].scores.shown === 1);
	await privateMock.close();
}

(async function main() {
	console.log('Alt-text image reading evaluation');
	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-eval-alt-vision-'));
	let privateDir = '';
	try {
		drawingsSection();
		setSection();
		scoringSection();
		privateDir = await refusalsSection(workspace);
		await runSection(workspace, privateDir);
	} finally {
		fs.rmSync(workspace, { recursive: true, force: true });
		if (privateDir) fs.rmSync(privateDir, { recursive: true, force: true });
	}
	if (failures) {
		console.error(`\n${failures} check${failures === 1 ? '' : 's'} failed.`);
		process.exit(1);
	}
	console.log('\nAll checks passed.');
	process.exit(0);
})();
