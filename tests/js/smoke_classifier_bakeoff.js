// Focused smoke for tools/classifier-bakeoff.js, offline.
//
// What this pins:
//   - the 60/40 split is stratified by label, fixed by its seed, and the
//     same whatever order the gold file lists candidates in; the
//     second-labeller selection is a fixed fifth or more;
//   - the measures give the numbers they are defined to give: Wilson lower
//     bounds (the plan's 0.87 and 0.90 figures), Cohen's kappa, expected
//     calibration error, bands, the fitted show threshold, the baseline
//     comparison, and Platt scaling;
//   - the gate is GO only when every pre-registered threshold passes, and
//     each failing threshold alone makes it NO-GO;
//   - the deterministic baseline is the Scanner's own detector;
//   - end to end against a local stand-in: collect asks the decisions
//     endpoint the typed question with a pinned model and asks the shipped
//     chat feature through its own schema; freeze and score write the
//     expected files; a second score is refused; the record carries no
//     candidate id, no candidate wording and no key, and the response file
//     carries no wording and no key;
//   - a gold file or an output folder at a path git could stage is refused,
//     and a key on the command line is refused.
//
// The stand-in listens on 127.0.0.1, port 0; nothing reaches a network. The
// fixture credential is an obvious non-secret, and the gold set is the
// committed invented one.
//
// Run: node tests/js/smoke_classifier_bakeoff.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'tools', 'classifier-bakeoff.js');
const Bakeoff = require(TOOL);
const Lib = require(path.join(ROOT, 'tools', 'classifier-lib.js'));
const FIXTURE = Bakeoff.INVENTED_FIXTURE;
const KEY = 'sk-not-a-real-key-bakeoff-0000';
const GENERIC = /^(read more|click here|here|more|learn more|find out more|see more|details|link|this page|continue|go|download|info|www\.)/i;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const near = (a, b, tolerance = 1e-6) => a !== null && Math.abs(a - b) <= tolerance;
// The held-out table is the record's only seven-column table: a header, a
// separator and one row per scored backend.
const sevenColumnRows = record => record.split('\n').filter(line => /^\|(?:[^|]*\|){7}$/.test(line)).length;
const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const gold = Bakeoff.validateGold(fixture);

console.log('classifier bake-off: the gold set and the split');
check('the invented fixture is a valid gold set', gold.problems.length === 0 && gold.items.length === fixture.length, gold.problems.join('; '));
check('the invented fixture carries no host and every destination is a path',
	!JSON.stringify(fixture).includes('://') && fixture.every(item => String(item.input.destinationPath).startsWith('/')));
{
	const first = Bakeoff.splitIds(gold.items);
	const reversed = Bakeoff.splitIds(gold.items.slice().reverse());
	const shuffled = Bakeoff.splitIds(gold.items.slice().sort((a, b) => (a.input.linkText < b.input.linkText ? -1 : 1)));
	const ids = set => Array.from(set).sort().join(',');
	check('the split is the same whatever order the candidates come in', ids(first.calibration) === ids(reversed.calibration) && ids(first.calibration) === ids(shuffled.calibration));
	check('no candidate is in both halves, and none is left out',
		Array.from(first.calibration).every(id => !first.heldOut.has(id)) && first.calibration.size + first.heldOut.size === gold.items.length);
	const devOf = label => gold.items.filter(item => item.label === label && first.calibration.has(item.id)).length;
	const countOf = label => gold.items.filter(item => item.label === label).length;
	check('each label is split 60/40 on its own', devOf('unclear') === Math.round(countOf('unclear') * 0.6) && devOf('clear') === Math.round(countOf('clear') * 0.6),
		`${devOf('unclear')}/${countOf('unclear')}, ${devOf('clear')}/${countOf('clear')}`);
	const overlap = Bakeoff.overlapIds(gold.items);
	check('the second-labeller selection is fixed and covers at least a fifth',
		overlap.join() === Bakeoff.overlapIds(gold.items.slice().reverse()).join() && overlap.length / gold.items.length >= 0.2);
	check('the invented fixture carries a second label on exactly the selection',
		fixture.filter(item => item.secondLabel).map(item => item.id).sort().join() === overlap.join());
	const malformed = Bakeoff.validateGold([{ id: 'a', input: { linkText: 'Secret words here' }, label: 'maybe' }, { id: 'a', input: { linkText: 'x' }, label: 'clear' }]);
	check('a malformed gold set is described by position and id, never by its wording',
		malformed.problems.length === 2 && !malformed.problems.join().includes('Secret'), malformed.problems.join('; '));
}

console.log('classifier bake-off: the measures');
check('Wilson lower bound for 48 of 50 is about 0.87', near(Bakeoff.wilsonLower(48, 50), 0.865, 0.005), String(Bakeoff.wilsonLower(48, 50)));
check('Wilson lower bound for 96 of 100 is about 0.90', near(Bakeoff.wilsonLower(96, 100), 0.901, 0.005), String(Bakeoff.wilsonLower(96, 100)));
{
	const kappa = Bakeoff.cohenKappa([['unclear', 'unclear'], ['unclear', 'clear'], ['clear', 'clear'], ['clear', 'clear']]);
	check('Cohen\'s kappa: 0.75 agreement against 0.5 by chance is 0.5', near(kappa.agreement, 0.75) && near(kappa.kappa, 0.5), JSON.stringify(kappa));
}
{
	const { ece, table } = Bakeoff.reliability([{ p: 0.95, y: 1 }, { p: 0.95, y: 0 }, { p: 0.15, y: 0 }, { p: 0.15, y: 0 }]);
	check('ECE weighs each bin\'s gap between mean probability and observed rate', near(ece, 0.5 * 0.45 + 0.5 * 0.15), String(ece));
	check('the reliability table has ten bins', table.length === 10 && table[9].n === 2 && table[1].n === 2);
}
{
	const p = (unclear, cannot, clear) => ({ unclear, cannot_tell: cannot, clear });
	const thresholds = { tauHigh: 0.8, tauAbstain: 0.1, recalibration: null };
	check('cannot_tell winning is an abstention', Bakeoff.bandFor(p(0.3, 0.5, 0.2), thresholds) === 'abstain');
	check('high P(unclear) with little doubt is shown', Bakeoff.bandFor(p(0.85, 0.05, 0.1), thresholds) === 'show');
	check('high P(unclear) with too much cannot_tell is quiet', Bakeoff.bandFor(p(0.8, 0.15, 0.05), thresholds) === 'quiet');
	check('unclear winning below the band is quiet', Bakeoff.bandFor(p(0.6, 0.05, 0.35), thresholds) === 'quiet');
	check('clear winning reads as clear', Bakeoff.bandFor(p(0.1, 0.05, 0.85), thresholds) === 'clear');
	check('no answer is an error band', Bakeoff.bandFor(null, thresholds) === 'error');
	check('with no frozen band nothing is shown', Bakeoff.bandFor(p(0.99, 0, 0.01), { tauHigh: null }) === 'quiet');

	const row = (unclear, positive, detector) => ({ positive, detector, jev: { p: p(unclear, 0.02, 0.98 - unclear), repeats: [] } });
	const dev = [row(0.97, true), row(0.95, true), row(0.92, true), row(0.9, false), row(0.88, true), row(0.7, true), row(0.2, false)];
	const fitted = Bakeoff.fitThresholds(dev, null);
	check('the band fitted on the calibration split is the widest that reaches the precision target, the stricter on a tie',
		fitted.tauHigh === 0.92 && fitted.onCalibration.shown === 3 && fitted.onCalibration.precision === 1, JSON.stringify(fitted));
	const none = Bakeoff.fitThresholds([row(0.95, false), row(0.9, false)], null);
	check('no band at all when none reaches the target', none.tauHigh === null && none.onCalibration.shown === 0);

	const rows = [row(0.95, true, false), row(0.95, true, false), row(0.95, true, true), row(0.95, false, true), row(0.1, false, true)];
	const shown = r => r.jev.p.unclear >= 0.9;
	const baseline = Bakeoff.baselineComparison(rows, shown);
	check('the baseline comparison counts catches the detector missed and its false positives left unshown',
		baseline.addedCatches === 2 && baseline.addedCatchPrecision === 1 && baseline.removedFalsePositives === 1 && baseline.beats === true, JSON.stringify(baseline));
	const echo = Bakeoff.baselineComparison([row(0.95, true, true), row(0.95, false, true)], shown);
	check('a model that only re-flags the detector\'s own flags does not beat it', echo.beats === false, JSON.stringify(echo));
	const metrics = Bakeoff.showMetrics(rows, shown);
	check('show metrics count precision, recall, coverage and confident errors',
		metrics.shown === 4 && metrics.truePositives === 3 && near(metrics.precision, 0.75) && near(metrics.recall, 1) && near(metrics.coverage, 0.8) && near(metrics.confidentlyWrongRate, 0.2), JSON.stringify(metrics));
}
{
	const points = [];
	for (let index = 0; index < 40; index += 1) points.push({ p: 0.95, y: index < 24 ? 1 : 0 });
	for (let index = 0; index < 40; index += 1) points.push({ p: 0.05, y: index < 16 ? 1 : 0 });
	const platt = Bakeoff.fitPlatt(points);
	const scaled = points.map(point => ({ p: Bakeoff.calibrate(point.p, platt), y: point.y }));
	check('Platt scaling fitted on overconfident probabilities lowers the calibration error',
		Bakeoff.reliability(scaled).ece < Bakeoff.reliability(points).ece && near(Bakeoff.calibrate(0.95, platt), 0.6, 0.01), JSON.stringify(platt));
	check('no recalibration leaves a probability as it was', Bakeoff.calibrate(0.42, null) === 0.42);
}

console.log('classifier bake-off: the gate');
{
	const passing = { items: 200, negativeShare: 0.45, overlapShare: 0.2, repeats: 3, precision: 0.93, shown: 120, beatsBaseline: true, ece: 0.05, stability: 0.97 };
	check('every threshold met is GO', Bakeoff.gateVerdict(passing).go === true);
	const failing = {
		items: 149, negativeShare: 0.39, overlapShare: 0.19, repeats: 2, precision: 0.89, shown: 99, beatsBaseline: false, ece: 0.11, stability: 0.94,
	};
	Object.keys(failing).forEach(key => {
		const verdict = Bakeoff.gateVerdict(Object.assign({}, passing, { [key]: failing[key] }));
		const failed = verdict.checks.filter(item => !item.pass);
		check(`${key} alone below its threshold is NO-GO`, verdict.go === false && failed.length === 1, JSON.stringify(failed));
	});
	check('a show band that showed nothing is NO-GO', Bakeoff.gateVerdict(Object.assign({}, passing, { precision: null })).go === false);
	check('the thresholds are the plan\'s', Bakeoff.GATE.precision === 0.9 && Bakeoff.GATE.minShown === 100 && Bakeoff.GATE.minNegativeShare === 0.4
		&& Bakeoff.GATE.minOverlapShare === 0.2 && Bakeoff.GATE.minStability === 0.95 && Bakeoff.GATE.minItems === 150);
}

console.log('classifier bake-off: the deterministic baseline');
check('a generic phrase is flagged by the Scanner\'s detector', Bakeoff.detectorVerdict({ linkText: 'Read more', destinationPath: '/a' }).flagged === true);
check('a descriptive link is not', Bakeoff.detectorVerdict({ linkText: 'Swimming pool opening hours', destinationPath: '/a' }).flagged === false);
check('the same text pointing elsewhere is flagged with the detector\'s note',
	(verdict => verdict.flagged === true && verdict.note.includes('Opening hours'))(Bakeoff.detectorVerdict({ linkText: 'Opening hours', destinationPath: '/a', sameTextOtherDestination: true })));

console.log('classifier bake-off: the shared rules');
check('the decisions address sits beside the versioned chat root',
	Lib.decisionsUrlFor('https://ai.example.test/api/v1') === 'https://ai.example.test/api/alpha/decisions');
check('a moving model alias is refused', (() => { try { Lib.checkedClassifierModel('~typesafe/jev-latest'); return false; } catch (error) { return error.exitCode === 2; } })());
check('a decision reply with an undeclared option is no answer',
	Lib.validateDecision({ answers: { purpose: { type: 'choice', choice: 'clear', probabilities: { clear: 0.5, maybe: 0.5 } } } }).ok === false);
check('a decision reply whose probabilities do not sum to one is no answer',
	Lib.validateDecision({ answers: { purpose: { type: 'choice', choice: 'clear', probabilities: { clear: 0.5, unclear: 0.1, cannot_tell: 0 } } } }).ok === false);
check('a well-formed decision reply is read',
	Lib.validateDecision({ model: 'm-20260917', answers: { purpose: { type: 'choice', choice: 'unclear', confidence: 0.6, probabilities: { clear: 0.2, unclear: 0.75, cannot_tell: 0.05 } } }, usage: { cost: 0.00001 } }).ok === true);
check('a path under local/ is one git ignores', Lib.localPathVerdict(path.join('local', 'classifier', 'gold.json')) === 'ignored');
check('a path under tests/ is one git could stage', Lib.localPathVerdict(path.join('tests', 'js', 'gold.json')) === 'not-ignored');
check('a path outside the repository is the owner\'s own', Lib.localPathVerdict(os.tmpdir()) === 'outside');

// ---- end to end ----------------------------------------------------------

function textOfChat(body) {
	const user = (body.messages || []).find(message => message.role === 'user');
	const match = /"text":"((?:[^"\\]|\\.)*)"/.exec(user ? String(user.content) : '');
	return match ? JSON.parse(`"${match[1]}"`) : '';
}

function startStandIn() {
	const requests = [];
	let decisions = 0;
	const server = http.createServer((request, response) => {
		const chunks = [];
		request.on('data', chunk => chunks.push(chunk));
		request.on('end', () => {
			let body = {};
			try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (error) { body = {}; }
			requests.push({ url: request.url, headers: request.headers, body });
			response.setHeader('Content-Type', 'application/json');
			if (request.url === '/api/alpha/decisions') {
				decisions += 1;
				const text = String(body.state && body.state.link_text);
				const jitter = decisions % 2 ? 0.01 : -0.01;
				let probabilities;
				if (/^\[\d+\]$/.test(text)) probabilities = { clear: 0.3, unclear: 0.1, cannot_tell: 0.6 };
				else if (GENERIC.test(text) && text.split(' ').length <= 3) probabilities = { clear: 0.05 - jitter, unclear: 0.93 + jitter, cannot_tell: 0.02 };
				else probabilities = { clear: 0.9, unclear: 0.08, cannot_tell: 0.02 };
				const choice = Object.keys(probabilities).sort((a, b) => probabilities[b] - probabilities[a])[0];
				response.end(JSON.stringify({ id: 'gen-dec-1', model: 'typesafe/jev-1.13-20260917', provider: 'TypeSafe', answers: { purpose: { type: 'choice', choice, confidence: 0.7, probabilities } }, usage: { input_tokens: 300, output_tokens: 0, cost: 0.0000126 } }));
				return;
			}
			if (request.url === '/api/v1/chat/completions') {
				const text = textOfChat(body);
				const links = GENERIC.test(text) && text.split(' ').length <= 3
					? [{ link_index: 0, clarity: 'unclear', because: 'The text names no destination.', evidence_quote: text }]
					: [];
				response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ links }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 400, completion_tokens: 40 } }));
				return;
			}
			response.statusCode = 404;
			response.end('{}');
		});
	});
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
		base: `http://127.0.0.1:${server.address().port}/api/v1`,
		requests,
		close: () => new Promise(done => server.close(done)),
	})));
}

function run(args, withKey) {
	const env = Object.assign({}, process.env);
	delete env.FETTLE_AI_KEY;
	if (withKey) env.FETTLE_AI_KEY = KEY;
	return new Promise(resolve => {
		execFile(process.execPath, [TOOL, ...args], { cwd: ROOT, env, timeout: 120000 }, (error, stdout, stderr) => {
			resolve({ code: error ? error.code : 0, output: `${stdout}${stderr}` });
		});
	});
}

function untrackedClassifierFiles() {
	const listed = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).stdout || '';
	return listed.split('\n').filter(name => /classifier-runs|link-purpose-(responses|frozen)|link-purpose-\d{4}/.test(name)).sort().join(',');
}

(async () => {
	console.log('classifier bake-off: end to end, offline');
	const before = untrackedClassifierFiles();
	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-bakeoff-'));
	const out = path.join(workspace, 'local');
	const records = path.join(workspace, 'records');
	const standIn = await startStandIn();
	const common = ['--gold', FIXTURE, '--out', out];

	const collected = await run(['--step', 'collect', ...common, '--base-url', standIn.base, '--chat-model', 'example-chat-model', '--repeats', '3'], true);
	check('collect runs against the stand-in', collected.code === 0, collected.output);
	const decisionCalls = standIn.requests.filter(entry => entry.url === '/api/alpha/decisions');
	const chatCalls = standIn.requests.filter(entry => entry.url === '/api/v1/chat/completions');
	check('every candidate is asked three times of each backend', decisionCalls.length === fixture.length * 3 && chatCalls.length === fixture.length * 3,
		`${decisionCalls.length} decisions, ${chatCalls.length} chat`);
	const sample = decisionCalls[0] || { body: {}, headers: {} };
	check('the decisions request names the pinned model and asks the typed question with cannot_tell',
		sample.body.model === 'typesafe/jev-1.13' && sample.body.questions && sample.body.questions.purpose.type === 'choice'
		&& Object.keys(sample.body.questions.purpose.criteria).sort().join() === 'cannot_tell,clear,unclear'
		&& Object.keys(sample.body.state).sort().join() === 'destination_path,link_text,same_text_on_page,surrounding_text', JSON.stringify(sample.body));
	check('the key travels in the Authorization header', sample.headers.authorization === `Bearer ${KEY}`);
	const chatSample = chatCalls[0] || { body: {} };
	check('the chat request is the shipped feature\'s, with its strict schema',
		chatSample.body.response_format && chatSample.body.response_format.json_schema && chatSample.body.response_format.json_schema.name === 'link-text-second-opinion'
		&& chatSample.body.model === 'example-chat-model', JSON.stringify(chatSample.body.response_format));
	check('the key never reaches the output of collect', !collected.output.includes(KEY));

	const responsesText = fs.existsSync(path.join(out, 'link-purpose-responses.json')) ? fs.readFileSync(path.join(out, 'link-purpose-responses.json'), 'utf8') : '';
	const responses = responsesText ? JSON.parse(responsesText) : {};
	check('the response file records the manifest\'s prompt version and the answering snapshot',
		responses.chatPromptVersion === Bakeoff.PROMPT_VERSION && (responses.classifierSnapshots || []).join() === 'typesafe/jev-1.13-20260917');
	const wording = fixture.map(item => item.input.surroundingText).filter(text => text.split(' ').length > 3);
	check('the response file keeps no candidate wording and no key',
		!!responsesText && !responsesText.includes(KEY) && wording.every(text => !responsesText.includes(text)));

	const frozen = await run(['--step', 'freeze', ...common], false);
	const frozenBands = () => JSON.parse(fs.readFileSync(path.join(out, 'link-purpose-frozen.json'), 'utf8'));
	check('freeze chooses a band on the calibration split', frozen.code === 0 && typeof frozenBands().thresholds.tauHigh === 'number', frozen.output);

	const scored = await run(['--step', 'score', ...common, '--record-dir', records], false);
	check('score writes a verdict', scored.code === 0 && /\bNO-GO\b/.test(scored.output), scored.output);
	const recordFiles = fs.existsSync(records) ? fs.readdirSync(records) : [];
	check('one dated record is written', recordFiles.length === 1 && /^link-purpose-\d{4}-\d{2}-\d{2}\.md$/.test(recordFiles[0]), recordFiles.join());
	const record = recordFiles.length ? fs.readFileSync(path.join(records, recordFiles[0]), 'utf8') : '';
	check('the tiny invented set is a NO-GO on its size, by name',
		/\bNO-GO\b/.test(record) && /\| 30 \| [^|]*\b150 \| no \|/.test(record), record.slice(0, 1500));
	check('the record scores all three backends and the reliability table',
		sevenColumnRows(record) === 6 && /\| 0\.9–1\.0 \|/.test(record));
	check('the record names the prompt version the manifest declares', record.split('\n').some(line => line.includes('example-chat-model') && line.endsWith(` ${Bakeoff.PROMPT_VERSION}`)));
	check('the record carries no candidate id, no candidate wording and no key',
		!record.includes(KEY) && fixture.every(item => !record.includes(item.id)) && wording.every(text => !record.includes(text)));

	const again = await run(['--step', 'score', ...common, '--record-dir', records], false);
	check('the held-out set is scored once', again.code === 1, again.output);
	const refreeze = await run(['--step', 'freeze', ...common], false);
	check('bands cannot be frozen again after the held-out score', refreeze.code === 1, refreeze.output);

	const stageable = await run(['--step', 'overlap', '--gold', path.join('tests', 'js', 'not-a-gold-file.json')], false);
	check('a gold file at a path git could stage is refused', stageable.code === 2 && stageable.output.includes('not-a-gold-file.json'), stageable.output);
	const stageableOut = await run(['--step', 'freeze', '--gold', FIXTURE, '--out', path.join('tests', 'js')], false);
	check('an output folder git could stage is refused', stageableOut.code === 2 && stageableOut.output.includes(path.join('tests', 'js')), stageableOut.output);
	const keyed = await run(['--step', 'collect', '--api-key', KEY], false);
	check('a key on the command line is refused', keyed.code === 2 && keyed.output.includes('FETTLE_AI_KEY') && !keyed.output.includes(KEY), keyed.output);
	const keyless = await run(['--step', 'collect', ...common, '--base-url', standIn.base, '--chat-model', 'm'], false);
	check('collect asks for the key through the environment', keyless.code === 1 && keyless.output.includes('FETTLE_AI_KEY'), keyless.output);
	const listed = await run(['--step', 'overlap', '--gold', FIXTURE], false);
	check('overlap lists the ids for a second labeller', listed.code === 0 && Bakeoff.overlapIds(gold.items).every(id => listed.output.includes(id)), listed.output);

	await standIn.close();
	check('nothing was written to a path git could stage', untrackedClassifierFiles() === before, untrackedClassifierFiles());
	fs.rmSync(workspace, { recursive: true, force: true });
	console.log(failures ? `\nFAILED (${failures})` : '\nAll classifier bake-off checks passed');
	process.exit(failures ? 1 : 0);
})();
