// Focused smoke for the gated AI configuration at ai/.
//
// The gate page's decrypt routine is not reimplemented here. The block
// between the page's own extraction markers is lifted out of ai/index.html
// and run against Node's WebCrypto, so this smoke exercises the very code a
// browser runs — and the same two functions are lifted out of
// team/index.html and compared, so the two gates cannot drift apart while
// both keep passing.
//
// It also pins what the bundle may hold. The published blob carries the
// service address and the model names, no feature switch and no
// credential at all: every person enters their own key in the Workbench,
// where it is held for one browser session.
//
// Run: node tests/js/smoke_ai_gate.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'tools', 'encrypt-ai-config.js');
const AI_PAGE = path.join(ROOT, 'ai', 'index.html');
const TEAM_PAGE = path.join(ROOT, 'team', 'index.html');
const SHIPPED_BLOB = path.join(ROOT, 'ai', 'config.enc.json');

const PASSPHRASE = 'gate smoke passphrase';
// Printed in tools/encrypt-ai-config.js; the committed placeholder blob
// opens with it.
const PLACEHOLDER_PASSPHRASE = 'placeholder-passphrase-replace-before-publishing';
const FIXTURE = {
	format: 'fettle-ai-config',
	version: 1,
	baseUrl: 'https://ai.example.test/api/v1',
	model: 'example-text-model',
	visionModel: 'example-vision-model',
	models: [
		{ id: 'example/large-model', label: 'Example Large', note: 'largest, slowest', vision: true },
		{ id: 'example-text-model' },
	],
	features: { 'summary-draft': true },
	contextOptions: { 'summary-draft': { evidenceNotes: false } },
};

let failures = 0;
function check(condition, message, detail = '') {
	if (condition) { console.log(`  OK ${message}`); return; }
	console.error(`  FAIL ${message}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('AI gate');

// ---- the extracted block ------------------------------------------------

function decryptBlockOf(file) {
	const markup = fs.readFileSync(file, 'utf8');
	const match = /\/\* --- decrypt:[^*]*--- \*\/([\s\S]*?)\/\* --- end decrypt --- \*\//.exec(markup);
	return match ? match[1] : null;
}

// A named function's whole source, by matching its braces.
function functionSource(block, name) {
	const start = block.indexOf(`function ${name}(`);
	if (start === -1) return null;
	let depth = 0;
	for (let index = block.indexOf('{', start); index < block.length; index += 1) {
		if (block[index] === '{') depth += 1;
		else if (block[index] === '}') {
			depth -= 1;
			if (depth === 0) return block.slice(start, index + 1);
		}
	}
	return null;
}

// Whitespace, and the name of the classifier each page hands its plaintext
// to, are the only differences allowed. Everything else must match.
function normalise(source) {
	return String(source).replace(/classify\w+\(/g, 'classify(').replace(/\s+/g, ' ').trim();
}

const aiBlock = decryptBlockOf(AI_PAGE);
const teamBlock = decryptBlockOf(TEAM_PAGE);
check(!!aiBlock, 'ai/index.html marks out its decrypt routine for extraction');
check(!!teamBlock, 'team/index.html still marks out its decrypt routine for extraction');
if (!aiBlock || !teamBlock) {
	console.error('\nFAILED (1)');
	process.exit(1);
}

['decodeBase64Bytes', 'decryptTeamBundle'].forEach(name => {
	const mine = functionSource(aiBlock, name);
	const theirs = functionSource(teamBlock, name);
	check(!!mine && !!theirs, `both gates define ${name}`);
	check(!!mine && !!theirs && normalise(mine) === normalise(theirs),
		`${name} is the same routine in both gates (if this fails, one gate was changed alone)`);
});

// The work factor floor sits outside the compared functions, so it is
// compared on its own, and against what the encrypting tools write.
const floorOf = block => (/var MIN_KDF_ITERATIONS = (\d+);/.exec(block) || [])[1];
const toolIterations = file => (/const KDF_ITERATIONS = (\d+);/.exec(fs.readFileSync(file, 'utf8')) || [])[1];
check(!!floorOf(aiBlock) && floorOf(aiBlock) === floorOf(teamBlock),
	'both gates refuse a blob under the same iteration count', `${floorOf(aiBlock)} / ${floorOf(teamBlock)}`);
check([TOOL, path.join(ROOT, 'tools', 'encrypt-team-pack.js')].every(file => Number(toolIterations(file)) >= Number(floorOf(aiBlock))),
	'both encrypting tools write at least the iteration count the gates require');

// eslint-disable-next-line no-new-func
const gate = new Function(`${aiBlock}\nreturn { decryptTeamBundle, classifyAiConfig, seedAiConfig };`)();
check(typeof gate.decryptTeamBundle === 'function' && typeof gate.classifyAiConfig === 'function'
	&& typeof gate.seedAiConfig === 'function',
	'the extracted block defines the page decrypt, classify and seed functions');

const subtle = crypto.webcrypto.subtle;

// ---- the round trip through the real command ---------------------------

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-ai-gate-'));
const inputPath = path.join(workspace, 'ai-config.json');
const blobPath = path.join(workspace, 'config.enc.json');
fs.writeFileSync(inputPath, `${JSON.stringify(FIXTURE, null, '\t')}\n`, 'utf8');

const built = execFileSync(process.execPath, [TOOL, inputPath, '--out', blobPath], {
	cwd: ROOT,
	encoding: 'utf8',
	env: Object.assign({}, process.env, { FETTLE_AI_PASSPHRASE: PASSPHRASE }),
});
check(fs.existsSync(blobPath), 'the command writes the blob it was asked for');
check(/ai\.example\.test/.test(built) && !built.includes(PASSPHRASE),
	'the command names the service host and never the passphrase', built);
check(!built.includes(FIXTURE.model) && !built.includes(FIXTURE.baseUrl),
	'the command reports the host and a count rather than the configuration itself', built);

const blob = JSON.parse(fs.readFileSync(blobPath, 'utf8'));
check(blob.format === 'fettle-encrypted-pack' && blob.version === 1
	&& blob.kdf.name === 'PBKDF2' && blob.kdf.hash === 'SHA-256' && blob.kdf.iterations === 600000
	&& blob.cipher.name === 'AES-GCM' && typeof blob.ciphertext === 'string',
	'the blob declares the documented envelope and reads its own parameters');
check(!fs.readFileSync(blobPath, 'utf8').includes('ai.example.test'),
	'the published blob carries no readable service address');

(async () => {
	const opened = await gate.decryptTeamBundle(blob, PASSPHRASE, subtle);
	check(opened.baseUrl === FIXTURE.baseUrl && opened.model === FIXTURE.model
		&& opened.visionModel === FIXTURE.visionModel
		&& JSON.stringify(opened.features) === '{}'
		&& opened.contextOptions['summary-draft'].evidenceNotes === false,
		'the gate opens the blob the command wrote, whole', JSON.stringify(opened));
	check(JSON.stringify(opened.models) === JSON.stringify(FIXTURE.models),
		'the offered models come through the blob exactly as they went in', JSON.stringify(opened.models));
	check(gate.classifyAiConfig({ format: 'fettle-ai-config', version: 1, baseUrl: 'x', model: 'y' }).models.length === 0
		&& gate.classifyAiConfig({ format: 'fettle-ai-config', version: 1, baseUrl: 'x', model: 'y', models: 'not a list' }).models.length === 0,
		'a bundle that offers no models opens with an empty list');
	// The switches an older bundle carries reach the session copy for the
	// Workbench's preferences migration only; tests/js/smoke_ai_opt_in.js
	// proves a session copy carrying them turns no feature on.
	check(gate.classifyAiConfig({ format: 'fettle-ai-config', version: 1, baseUrl: 'x', model: 'y', features: { 'summary-draft': true } }).features['summary-draft'] === true
		&& JSON.stringify(gate.classifyAiConfig({ format: 'fettle-ai-config', version: 1, baseUrl: 'x', model: 'y', features: ['summary-draft'] }).features) === '{}',
		'feature switches an older bundle carries reach the session copy as they were, for the preferences migration');
	check(opened.source === 'gate', 'the opened configuration says where it came from');
	check(opened.apiKey === undefined, 'the opened configuration carries no key');

	let refusal = '';
	try { await gate.decryptTeamBundle(blob, 'the wrong passphrase', subtle); } catch (error) { refusal = error.message; }
	check(refusal === 'wrong-passphrase', 'a wrong passphrase is refused as a wrong passphrase', refusal);

	const tampered = JSON.parse(JSON.stringify(blob));
	const bytes = Buffer.from(tampered.ciphertext, 'base64');
	bytes[0] ^= 0xff;
	tampered.ciphertext = bytes.toString('base64');
	refusal = '';
	try { await gate.decryptTeamBundle(tampered, PASSPHRASE, subtle); } catch (error) { refusal = error.message; }
	check(refusal === 'wrong-passphrase', 'a tampered ciphertext is refused rather than half-read', refusal);

	refusal = '';
	try { await gate.decryptTeamBundle({ format: 'something-else' }, PASSPHRASE, subtle); } catch (error) { refusal = error.message; }
	check(refusal === 'unreadable-blob', 'a blob that is not this envelope is refused distinctly', refusal);

	// A blob whose plaintext carries a key must not open into a seeded
	// configuration, whatever wrote it.
	refusal = '';
	try { gate.classifyAiConfig({ format: 'fettle-ai-config', version: 1, baseUrl: 'x', model: 'y', apiKey: 'sk-not-a-real-key-0000' }); } catch (error) { refusal = error.message; }
	check(refusal === 'unreadable-pack', 'a bundle carrying a key is refused by the gate as well', refusal);

	// ---- the seam it hands over through ---------------------------------

	const store = {};
	gate.seedAiConfig(opened, {
		setItem: (key, value) => { store[key] = value; },
		removeItem: key => { delete store[key]; },
	}, Object.freeze({ getItem: () => '{"connectionRevision":"fixture-revision"}' }));
	check(Object.keys(store).join(',') === 'fettleAiConfig', 'the gate seeds exactly one key', Object.keys(store).join(','));
	check(JSON.parse(store.fettleAiConfig).baseUrl === FIXTURE.baseUrl, 'the seeded value is the configuration itself');

	// ---- the page's own promises ----------------------------------------

	const markup = fs.readFileSync(AI_PAGE, 'utf8');
	// The seeder above runs with a read-only preferences store. Only the submit handler can write outside it.
	check(!/\blocalStorage\s*\./.test(markup), 'the gate page stores nothing beyond the browser session');
	const aiPolicy = require('./helpers/gate-policy').gatePolicyProblems(markup);
	check(aiPolicy.length === 0, 'the gate page carries a Content Security Policy that allows its own script and style by hash and nothing off the site',
		aiPolicy.join('; '));
	check(!/(?:src|href)\s*=\s*"https?:/i.test(markup), 'the gate page requests nothing off-origin');
	check(markup.includes("sessionStorage"), 'the gate page seeds the browser session');
	check(markup.includes("location.replace('../')"), 'the gate page hands over to the Workbench beside it');
	const passphraseField = /<input[^>]*id="passphrase"[^>]*>/.exec(markup);
	check(!!passphraseField && !/\bvalue\s*=/.test(passphraseField[0]),
		'the passphrase field ships empty', passphraseField && passphraseField[0]);
	check(markup.includes('autocomplete="current-password"') && markup.includes('id="passphrase"'),
		'the passphrase field is a labelled password field');

	// ---- the command refuses what it must ------------------------------

	const run = (args, env) => spawnSync(process.execPath, [TOOL, ...args], {
		cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, env || {}),
	});

	let attempt = run([inputPath, '--passphrase', PASSPHRASE], { FETTLE_AI_PASSPHRASE: PASSPHRASE });
	check(attempt.status !== 0 && attempt.stderr.includes('FETTLE_AI_PASSPHRASE'),
		'a passphrase on the command line is refused', attempt.stderr);

	attempt = run([inputPath, '--key', 'sk-not-a-real-key-0000'], { FETTLE_AI_PASSPHRASE: PASSPHRASE });
	check(attempt.status !== 0 && attempt.stderr.trim() !== '',
		'a key on the command line is refused', attempt.stderr);

	attempt = run([inputPath, '--out', blobPath], { FETTLE_AI_PASSPHRASE: 'nineteen characters' });
	check(attempt.status !== 0 && /--new-passphrase/.test(attempt.stderr),
		'a passphrase under 20 characters is refused and the generator named', attempt.stderr);
	attempt = run([inputPath, '--out', path.join(workspace, 'placeholder.enc.json')], { FETTLE_AI_PASSPHRASE: PLACEHOLDER_PASSPHRASE });
	check(attempt.status !== 0 && !fs.existsSync(path.join(workspace, 'placeholder.enc.json')),
		'the placeholder passphrase printed in the repository is refused', attempt.stderr);
	attempt = run(['--new-passphrase']);
	check(attempt.status === 0 && /^[a-km-np-z2-9]{5}(?:-[a-km-np-z2-9]{5}){4}$/.test(attempt.stdout.trim()),
		'the AI command prints a generated passphrase of five groups of five', attempt.stdout.trim().replace(/[a-z2-9]/g, 'x'));

	const trackedInput = path.join(ROOT, 'ai', 'config.enc.json');
	attempt = run([trackedInput, '--out', blobPath], { FETTLE_AI_PASSPHRASE: PASSPHRASE });
	check(attempt.status !== 0 && attempt.stderr.trim() !== '',
		'an input inside the repository is refused', attempt.stderr);

	const keyedInput = path.join(workspace, 'keyed.json');
	fs.writeFileSync(keyedInput, JSON.stringify(Object.assign({ apiKey: 'sk-not-a-real-key-0000' }, FIXTURE)), 'utf8');
	attempt = run([keyedInput, '--out', blobPath], { FETTLE_AI_PASSPHRASE: PASSPHRASE });
	check(attempt.status !== 0 && attempt.stderr.includes('apiKey'),
		'a configuration carrying a key is refused before anything is encrypted', attempt.stderr);
	check(!attempt.stdout.includes('sk-not-a-real-key-0000') && !attempt.stderr.includes('sk-not-a-real-key-0000'),
		'the refusal prints no value from the configuration');

	const strayInput = path.join(workspace, 'stray.json');
	fs.writeFileSync(strayInput, JSON.stringify(Object.assign({ somethingElse: 1 }, FIXTURE)), 'utf8');
	attempt = run([strayInput, '--out', blobPath], { FETTLE_AI_PASSPHRASE: PASSPHRASE });
	check(attempt.status !== 0 && attempt.stderr.includes('somethingElse'),
		'a configuration carrying an unknown field is refused', attempt.stderr);

	// The offered models are held to the same rule: no credential beside an
	// id, nothing unknown, and nothing the Workbench would silently drop.
	const withModels = models => {
		const file = path.join(workspace, 'models.json');
		fs.writeFileSync(file, JSON.stringify(Object.assign({}, FIXTURE, { models })), 'utf8');
		return run([file, '--out', blobPath], { FETTLE_AI_PASSPHRASE: PASSPHRASE });
	};
	attempt = withModels([{ id: 'example/large-model', apiKey: 'sk-not-a-real-key-0000' }]);
	check(attempt.status !== 0 && attempt.stderr.includes('models[0]') && attempt.stderr.includes('apiKey')
		&& !attempt.stderr.includes('sk-not-a-real-key-0000'),
		'a credential beside an offered model is refused, and not printed', attempt.stderr);
	attempt = withModels([{ id: 'sk-not-a-real-key-0000' }]);
	check(attempt.status !== 0 && attempt.stderr.includes('models[0]')
		&& !attempt.stderr.includes('sk-not-a-real-key-0000'),
		'an offered model whose id is shaped like a key is refused, and not printed', attempt.stderr);
	attempt = withModels([{ id: 'example/large-model', label: 'Bearer sk-not-a-real-key-0000' }]);
	check(attempt.status !== 0 && attempt.stderr.includes('models[0]')
		&& !attempt.stderr.includes('sk-not-a-real-key-0000'),
		'a label shaped like a key is refused, and not printed', attempt.stderr);
	attempt = withModels([{ id: 'example/large-model', price: 3 }]);
	check(attempt.status !== 0 && attempt.stderr.includes('models[0]') && attempt.stderr.includes('price'), 'an unknown field on an offered model is refused', attempt.stderr);
	attempt = withModels([{ id: 'example/large-model' }, { id: 'example/large-model' }]);
	check(attempt.status !== 0 && attempt.stderr.includes('models[1]'), 'an id offered twice is refused', attempt.stderr);
	attempt = withModels({ id: 'example/large-model' });
	check(attempt.status !== 0 && attempt.stderr.includes('models.json') && !attempt.stderr.includes('models['), 'models that are not a list are refused', attempt.stderr);
	attempt = withModels([{ label: 'No id' }]);
	check(attempt.status !== 0 && attempt.stderr.includes('models[0]'), 'an offered model with no id is refused', attempt.stderr);

	// ---- the blob that ships --------------------------------------------

	// A tree may carry no blob at all: the public release leaves it out, and
	// the site is then built without the AI gate.
	if (fs.existsSync(SHIPPED_BLOB)) {
		const shippedText = fs.readFileSync(SHIPPED_BLOB, 'utf8');
		const shipped = JSON.parse(shippedText);
		check(shipped.format === 'fettle-encrypted-pack' && shipped.version === 1 && typeof shipped.ciphertext === 'string',
			'the blob in the repository is an encrypted envelope');
		check(!/sk-|elm-|apiKey/.test(shippedText), 'the blob in the repository carries no credential-shaped text');
		// A blob that opens with the printed placeholder passphrase must be one
		// the site builder recognises, so the AI gate never ships with it.
		let opensWithPlaceholder = false;
		try {
			await gate.decryptTeamBundle(shipped, PLACEHOLDER_PASSPHRASE, subtle);
			opensWithPlaceholder = true;
		} catch (error) {
			opensWithPlaceholder = false;
		}
		if (opensWithPlaceholder) {
			const digest = crypto.createHash('sha256').update(shipped.ciphertext, 'utf8').digest('hex');
			check(fs.readFileSync(path.join(ROOT, 'tools', 'make_pages_site.py'), 'utf8').includes(`"${digest}"`),
				'the placeholder blob in the repository is listed for the site builder to leave out', digest);
		} else {
			console.log('  OK the blob in the repository does not open with the placeholder passphrase');
		}
	} else {
		console.log('  (no ai/config.enc.json in this tree – the shipped blob checks do not apply)');
	}

	// ---- the probe command ----------------------------------------------
	// It contacts a network, so only its refusals are exercised here.
	const PROBE = path.join(ROOT, 'tools', 'ai-probe.js');
	const probe = args => spawnSync(process.execPath, [PROBE, ...args], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { FETTLE_AI_KEY: '' }) });

	let probed = probe(['--base-url', 'https://ai.example.test/api/v1', '--api-key', 'sk-not-a-real-key-0000']);
	check(probed.status !== 0 && probed.stderr.includes('FETTLE_AI_KEY') && !probed.stderr.includes('tools/ai-probe.js'),
		'the probe refuses a key on the command line', probed.stderr);
	probed = probe([]);
	check(probed.status !== 0 && probed.stderr.includes('tools/ai-probe.js'),
		'the probe explains itself when given nothing', probed.stderr);
	probed = probe(['--base-url', 'https://ai.example.test/api/v1', '--model', 'm', '--check', 'nonsense']);
	check(probed.status !== 0 && probed.stderr.includes('tools/ai-probe.js'), 'the probe refuses a check it does not have', probed.stderr);
	probed = probe(['--base-url', 'https://ai.example.test/api/v1', '--model', 'm', '--check', 'models']);
	check(probed.status !== 0 && probed.stderr.includes('FETTLE_AI_KEY') && !probed.stderr.includes('tools/ai-probe.js'),
		'the probe asks for the key through the environment', probed.stderr);
	probed = probe(['--base-url', 'https://ai.example.test/api/v1', '--model', 'm', '--check', 'zdr']);
	check(probed.status !== 0 && probed.stderr.includes('FETTLE_AI_KEY') && !probed.stderr.includes('tools/ai-probe.js'),
		'the retention check asks for the key the same way', probed.stderr);

	fs.rmSync(workspace, { recursive: true, force: true });
	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI gate checks passed');
	process.exit(failures ? 1 : 0);
})();
