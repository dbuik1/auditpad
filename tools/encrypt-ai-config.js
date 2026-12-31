#!/usr/bin/env node
/* Auditpad — encrypt the AI configuration bundle for the gated ai/ page.

   The gate at ai/ publishes an AI configuration as ciphertext beside the
   public Workbench. This command produces that blob. It writes the same
   self-describing envelope tools/encrypt-team-pack.js writes — PBKDF2-SHA-256
   to a 256-bit key, then AES-GCM with the tag appended, every parameter read
   back out of the blob by the gate page — so the two gates share one
   decryption routine.

   The plaintext inside is:

     {"format":"fettle-ai-config","version":1,
      "baseUrl":"…/v1","model":"…","visionModel":"…",
      "models":[{"id":"…","label":"…","note":"…","vision":true}],
      "contextOptions":{…}}

   models is optional: the models AI settings offers in its lists. A
   "features" object in the input is accepted and left out of the bundle:
   configuring the service never turns a feature on, so each person turns on
   the features they want in AI settings.

   It carries no API key and this command refuses one. The bundle unlocks the
   service address and the model names; each person
   enters their own key in the Workbench on Settings › AI help, where it
   is held for that browser session only.

   The passphrase comes from an interactive prompt that does not echo, or
   from the FETTLE_AI_PASSPHRASE environment variable when a script runs the
   command. It is never read from the command line, where it would land in
   shell history and in the process list. One shorter than 20 characters is
   refused, because the blob is public and can be guessed against offline;
   --new-passphrase prints a generated one and exits.

   The input file must sit outside the repository, or under local/, which
   .gitignore already covers.

   Rotating the passphrase is one rerun of this command over the same input,
   replacing the blob.

   Run: node tools/encrypt-ai-config.js <ai-config.json> [--out <blob.json>]
        node tools/encrypt-ai-config.js --new-passphrase
   Default output: ai/config.enc.json

   Example, prompted for the passphrase without echo:
     node tools/encrypt-ai-config.js local/ai-config.json

   The ai/config.enc.json in the repository is a placeholder holding
   example.test values, encrypted with the passphrase
   'placeholder-passphrase-replace-before-publishing'. This command refuses
   that passphrase, and tools/make_pages_site.py builds the site without the
   AI gate while the placeholder is in place. Re-run this command over a real
   configuration with a real passphrase to publish the gate.
*/
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const PassphraseRules = require('./passphrase-rules.js');

const FORMAT = 'fettle-encrypted-pack';
const FORMAT_VERSION = 1;
const CONFIG_FORMAT = 'fettle-ai-config';
const CONFIG_VERSION = 1;
const KDF_NAME = 'PBKDF2';
const KDF_HASH = 'SHA-256';
const KDF_ITERATIONS = 600000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const CIPHER_NAME = 'AES-GCM';
const NODE_CIPHER = 'aes-256-gcm';
const NODE_HASH = 'sha256';
const DEFAULT_OUTPUT = path.join('ai', 'config.enc.json');
const OUTPUT_SUFFIX = '.enc.json';
// The placeholder blob's passphrase is public, so anyone can open a blob
// encrypted with it.
const PLACEHOLDER_PASSPHRASE = 'placeholder-passphrase-replace-before-publishing';
// Anything that would put a credential inside published ciphertext.
const REFUSED_KEYS = ['apiKey', 'api_key', 'key', 'authorization', 'Authorization', 'token'];
const ALLOWED_KEYS = ['format', 'version', 'baseUrl', 'model', 'visionModel', 'models', 'features', 'contextOptions'];
// What one offered model may carry: the id the service is sent, a friendlier
// name, a short hint, and whether it takes images.
const ALLOWED_MODEL_KEYS = ['id', 'label', 'note', 'vision'];

const USAGE = 'Usage: node tools/encrypt-ai-config.js <ai-config.json> [--out <blob.json>]\n'
	+ `The output path may also be given as a trailing path ending in ${OUTPUT_SUFFIX}; it defaults to ${DEFAULT_OUTPUT}.\n`
	+ `Leave FETTLE_AI_PASSPHRASE unset to be prompted without echo. The passphrase needs at least ${PassphraseRules.MIN_PASSPHRASE_LENGTH} characters;\n`
	+ `${PassphraseRules.NEW_PASSPHRASE_OPTION} prints a generated one and exits.`;

function fail(message) {
	console.error(message);
	process.exit(1);
}

// ---- the command line ----

const argv = process.argv.slice(2);
if (argv.some(argument => /^--?(pass|passphrase|password|p)(=|$)/i.test(argument))) {
	fail('This command does not take the passphrase on the command line. Set FETTLE_AI_PASSPHRASE instead, or run it without the flag to be prompted.');
}
if (argv.includes(PassphraseRules.NEW_PASSPHRASE_OPTION)) {
	if (argv.length !== 1) fail(USAGE);
	console.log(PassphraseRules.newPassphrase());
	process.exit(0);
}
if (argv.some(argument => /^--?(key|apikey|api-key)(=|$)/i.test(argument))) {
	fail('This command does not take an API key. The published bundle carries no key; each person enters their own in the Workbench on Settings › AI help.');
}

const positional = [];
let outputPath = null;
for (let index = 0; index < argv.length; index += 1) {
	const argument = argv[index];
	const inline = /^--out=(.*)$/.exec(argument);
	if (inline) {
		if (!inline[1]) fail(USAGE);
		outputPath = inline[1];
		continue;
	}
	if (argument === '--out') {
		const next = argv[index + 1];
		if (!next || next.startsWith('-')) fail(USAGE);
		outputPath = next;
		index += 1;
		continue;
	}
	if (argument.startsWith('-')) fail(USAGE);
	positional.push(argument);
}
if (!outputPath && positional.length > 1 && positional[positional.length - 1].endsWith(OUTPUT_SUFFIX)) {
	outputPath = positional.pop();
}
if (positional.length !== 1) fail(USAGE);
const inputPath = positional[0];
const destinationPath = outputPath || path.join(ROOT, DEFAULT_OUTPUT);

// ---- the input must not sit in the tracked tree ----

const resolvedInput = path.resolve(inputPath);
const relativeInput = path.relative(ROOT, resolvedInput);
const insideRepository = relativeInput && !relativeInput.startsWith('..') && !path.isAbsolute(relativeInput);
const insideLocal = insideRepository && relativeInput.split(path.sep)[0] === 'local';
if (insideRepository && !insideLocal) {
	fail('The AI configuration holds service settings and must not sit in the repository. Move it to local/ or outside the repository, then run the command again.');
}

// ---- the document, validated before anything is encrypted ----

let text;
try {
	text = fs.readFileSync(resolvedInput, 'utf8');
} catch (error) {
	fail(`Could not read ${inputPath}: ${error.message}`);
}
let parsed;
try {
	parsed = JSON.parse(text);
} catch (error) {
	fail(`${inputPath} is not valid JSON: ${error.message}`);
}
if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
	fail(`${inputPath} must hold one AI configuration document.`);
}
if (parsed.format !== CONFIG_FORMAT) fail(`${inputPath} does not declare a format of "${CONFIG_FORMAT}".`);
if (parsed.version !== CONFIG_VERSION) fail(`${inputPath} must declare version ${CONFIG_VERSION}.`);
Object.keys(parsed).forEach(key => {
	if (REFUSED_KEYS.includes(key)) {
		fail(`${inputPath} carries ${key}. The published bundle carries no credential; each person enters their own key in the Workbench on Settings › AI help.`);
	}
	if (!ALLOWED_KEYS.includes(key)) fail(`${inputPath} carries an unknown field: ${key}`);
});
if (!String(parsed.baseUrl || '').trim()) fail(`${inputPath} must name the service address.`);
if (!String(parsed.model || '').trim()) fail(`${inputPath} must name the text model.`);

// The offered models are checked by the same rules the Workbench applies, so
// an entry the page would drop stops the command here instead of vanishing.
if (parsed.models !== undefined && !Array.isArray(parsed.models)) fail(`${inputPath} must give models as a list.`);
const offeredModels = [];
(parsed.models || []).forEach((item, index) => {
	const where = `${inputPath} models[${index}]`;
	if (!item || typeof item !== 'object' || Array.isArray(item)) fail(`${where} must be an object with an id.`);
	Object.keys(item).forEach(key => {
		if (REFUSED_KEYS.includes(key)) {
			fail(`${where} carries ${key}. The published bundle carries no credential; each person enters their own key in the Workbench on Settings › AI help.`);
		}
		if (!ALLOWED_MODEL_KEYS.includes(key)) fail(`${where} carries an unknown field: ${key}`);
	});
	['id', 'label', 'note'].forEach(key => {
		if (item[key] !== undefined && typeof item[key] !== 'string') fail(`${where} must give ${key} as text.`);
	});
	if (item.vision !== undefined && typeof item.vision !== 'boolean') fail(`${where} must give vision as true or false.`);
	const kept = FettleAi.normaliseModels([item])[0];
	if (!kept) fail(`${where} needs an id the service accepts: no spaces, at most 200 characters, and nothing shaped like a key.`);
	if (offeredModels.some(model => model.id === kept.id)) fail(`${where} repeats an id already listed. List each model once.`);
	if ((item.label && !kept.label) || (item.note && !kept.note)) fail(`${where} has a label or note shaped like a key. Reword it and run the command again.`);
	const entry = { id: kept.id };
	if (kept.label) entry.label = kept.label;
	if (kept.note) entry.note = kept.note;
	if (kept.vision) entry.vision = true;
	offeredModels.push(entry);
});

const bundle = {
	format: CONFIG_FORMAT,
	version: CONFIG_VERSION,
	baseUrl: String(parsed.baseUrl),
	model: String(parsed.model),
	visionModel: parsed.visionModel ? String(parsed.visionModel) : '',
	models: offeredModels,
	contextOptions: parsed.contextOptions && typeof parsed.contextOptions === 'object' ? parsed.contextOptions : {},
};
const plaintext = `${JSON.stringify(bundle, null, '\t')}\n`;

// ---- the passphrase ----

function promptForPassphrase() {
	return new Promise((resolve, reject) => {
		if (!process.stdin.isTTY) {
			reject(new Error('No passphrase was supplied. Set FETTLE_AI_PASSPHRASE, or run this command in a terminal to be prompted.'));
			return;
		}
		process.stdout.write('AI passphrase: ');
		const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
		rl._writeToOutput = () => {};
		rl.question('', answer => {
			process.stdout.write('\n');
			rl.close();
			resolve(answer);
		});
	});
}

async function resolvePassphrase() {
	const fromEnvironment = process.env.FETTLE_AI_PASSPHRASE;
	const passphrase = typeof fromEnvironment === 'string' && fromEnvironment !== ''
		? fromEnvironment
		: await promptForPassphrase();
	const problem = PassphraseRules.passphraseProblem(passphrase, 'tools/encrypt-ai-config.js');
	if (problem) throw new Error(problem);
	if (passphrase === PLACEHOLDER_PASSPHRASE) {
		throw new Error(`This is the placeholder passphrase, which is printed in the repository. Choose your own, or run node tools/encrypt-ai-config.js ${PassphraseRules.NEW_PASSPHRASE_OPTION} for a generated one. Nothing has been encrypted.`);
	}
	return passphrase;
}

// ---- encryption ----

function encrypt(passphrase) {
	const salt = crypto.randomBytes(SALT_BYTES);
	const iv = crypto.randomBytes(IV_BYTES);
	const key = crypto.pbkdf2Sync(Buffer.from(passphrase, 'utf8'), salt, KDF_ITERATIONS, KEY_BYTES, NODE_HASH);
	const cipher = crypto.createCipheriv(NODE_CIPHER, key, iv);
	const body = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
	// WebCrypto expects the authentication tag at the end of the ciphertext;
	// Node hands it back separately.
	const ciphertext = Buffer.concat([body, cipher.getAuthTag()]);
	return {
		format: FORMAT,
		version: FORMAT_VERSION,
		kdf: {
			name: KDF_NAME,
			hash: KDF_HASH,
			iterations: KDF_ITERATIONS,
			salt: salt.toString('base64'),
		},
		cipher: {
			name: CIPHER_NAME,
			iv: iv.toString('base64'),
		},
		ciphertext: ciphertext.toString('base64'),
	};
}

resolvePassphrase().then(passphrase => {
	const blob = encrypt(passphrase);
	const destination = path.resolve(destinationPath);
	fs.mkdirSync(path.dirname(destination), { recursive: true });
	fs.writeFileSync(destination, `${JSON.stringify(blob, null, '\t')}\n`, 'utf8');

	// Names only. No value from the configuration reaches this output.
	let host = '';
	try { host = new URL(bundle.baseUrl).host; } catch (error) { host = ''; }
	console.log(`Encrypted the AI configuration to ${destination}`);
	console.log(`  service host ${host || 'not recognised as an address'}`);
	console.log(`  ${KDF_NAME}-${KDF_HASH}, ${KDF_ITERATIONS} iterations, ${CIPHER_NAME}`);
	console.log('The bundle carries no API key. Each person enters their own in the Workbench on Settings › AI help.');
	console.log('The blob is public ciphertext once it is published. Its protection is the passphrase alone.');
	process.exit(0);
}).catch(error => {
	fail(error.message);
});
