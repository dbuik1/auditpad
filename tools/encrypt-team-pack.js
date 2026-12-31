#!/usr/bin/env node
/* Auditpad — encrypt a team edition bundle for the hosted team edition.

   The gated team edition (docs/PROFILES.md, "Hosted team edition")
   publishes an organisation's question packs, profile layers, AI writing
   style and report formats as ciphertext beside the public Workbench. This
   command
   produces that blob: it sorts the documents it is given by their own
   `schema` field,
   validates each kind exactly as the Workbench does at boot, refuses an
   invalid one, and writes a self-describing envelope the gate page reads
   its own decryption parameters out of — PBKDF2-SHA-256 to a 256-bit
   key, then AES-GCM with the tag appended, the WebCrypto convention.

   The plaintext inside is a bundle envelope:

     {"format":"fettle-team-bundle","version":1,
      "questionPacks":[…],"profileLayers":[…],"aiStyles":[…],
      "reportKits":[…]}

   aiStyles is present only when an AI writing style document was given,
   and reportKits only when a report format was, so a bundle without them
   is the bundle this command always wrote.

   A report format is given as its kit folder's kit.json (see
   tools/report-kit-loader.js), or as a report kit document already built
   from one. Either way the bundle carries the whole format – contract,
   layout and tagged Word template – so the team Workbench writes the
   organisation's report without anything else installed.

   The gate page also still opens a blob whose plaintext is a bare JSON
   array of pack documents, the shape this command wrote before bundles.

   The passphrase comes from an interactive prompt that does not echo, or
   from the FETTLE_TEAM_PASSPHRASE environment variable when a script runs
   the command. It is never read from the command line, where it would
   land in shell history and in the process list. One shorter than 20
   characters is refused, because the blob is public and can be guessed
   against offline; --new-passphrase prints a generated one and exits.

   Rotating the passphrase is one rerun of this command over the same
   documents, replacing the blob.

   Wording an organisation cannot commit — its statement contacts above
   all — rides in through --overlay. An overlay is a partial profile
   document wearing its own schema string, kept outside the repository,
   and merged over the tracked profile document it names before anything
   is validated. The bundle still carries exactly one document per layer.

   Every successful build records the input paths it was given in a
   bundle input list — paths only, no values — named bundle-inputs.json
   beside the blob, or the file --manifest names. Each path is recorded
   relative to the list's own folder, so the list and the documents it
   names can move together, into a private overlay for example, and still
   resolve. A later build that drops one of them is refused until --drop
   names it, so a republication cannot quietly lose the overlay's wording.

   With --manifest and no documents on the command line, the documents and
   overlays are the ones the list records for the blob, and the blob is
   written beside the list unless --out says otherwise.

   Run: node tools/encrypt-team-pack.js <document.json>…
        [--overlay <overlay.json>]… [--drop <path>]… [--out <blob.json>]
        [--manifest <bundle-inputs.json>]
        node tools/encrypt-team-pack.js --new-passphrase
   A trailing path ending in .enc.json is taken as the output path too.
   Default output: team/pack.enc.json
*/
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const ReportContent = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const kitLoader = require('./report-kit-loader.js');
const PassphraseRules = require('./passphrase-rules.js');

const FORMAT = 'fettle-encrypted-pack';
const FORMAT_VERSION = 1;
const BUNDLE_FORMAT = 'fettle-team-bundle';
const BUNDLE_VERSION = 1;
const PACK_SCHEMA = 'fettle-question-pack';
const PROFILE_SCHEMA = WorkbenchProfile.PROFILE_SCHEMA;
const STYLE_SCHEMA = WorkbenchAiStyle.STYLE_SCHEMA;
const KIT_DOCUMENT_SCHEMA = ReportContent.REPORT_KIT_DOCUMENT_SCHEMA;
const KIT_RECORD_SCHEMA = kitLoader.KIT_RECORD_SCHEMA;
// Deliberately not the profile schema string: an overlay is half a
// document, and every route that loads profiles — the window global, the
// seeded sessionStorage value, this command's own positional arguments —
// must refuse it rather than treat it as a whole layer.
const OVERLAY_SCHEMA = 'fettle-profile-overlay';
const OVERLAY_SCHEMA_VERSION = 1;
const MANIFEST_PATH = path.join('team', 'bundle-inputs.json');
const MANIFEST_FORMAT = 'fettle-bundle-inputs';
const MANIFEST_VERSION = 1;
const KDF_NAME = 'PBKDF2';
const KDF_HASH = 'SHA-256';
const KDF_ITERATIONS = 600000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const CIPHER_NAME = 'AES-GCM';
const NODE_CIPHER = 'aes-256-gcm';
const NODE_HASH = 'sha256';
const DEFAULT_OUTPUT = path.join('team', 'pack.enc.json');
const OUTPUT_SUFFIX = '.enc.json';

function fail(message) {
	console.error(message);
	process.exit(1);
}

const USAGE = 'Usage: node tools/encrypt-team-pack.js <document.json>… [--overlay <overlay.json>]… [--drop <path>]… [--out <blob.json>] [--manifest <bundle-inputs.json>]\n'
	+ 'Each document is a question pack, a profile layer, an AI writing style, or a report format: its kit folder\'s kit.json\n'
	+ 'or a report kit document. An overlay merges its values over the\n'
	+ 'profile document it names, before validation. The output path may also be given\n'
	+ `as a trailing path ending in ${OUTPUT_SUFFIX}; it defaults to ${DEFAULT_OUTPUT}.\n`
	+ `--drop names an input recorded in the bundle input list (${path.basename(MANIFEST_PATH)} beside the output) that this build leaves out on purpose.\n`
	+ '--manifest names a different bundle input list. Its paths are read relative to its own folder; with no documents\n'
	+ 'given, the documents and overlays it records are used, and the output defaults to the same folder.\n'
	+ `Leave FETTLE_TEAM_PASSPHRASE unset to be prompted without echo. The passphrase needs at least ${PassphraseRules.MIN_PASSPHRASE_LENGTH} characters;\n`
	+ `${PassphraseRules.NEW_PASSPHRASE_OPTION} prints a generated one and exits.`;

// ---- the command line ----

const argv = process.argv.slice(2);
if (argv.some(argument => /^--?(pass|passphrase|password|p)(=|$)/i.test(argument))) {
	fail('This command does not take the passphrase on the command line. Set FETTLE_TEAM_PASSPHRASE instead, or run it without the flag to be prompted.');
}
if (argv.includes(PassphraseRules.NEW_PASSPHRASE_OPTION)) {
	if (argv.length !== 1) fail(USAGE);
	console.log(PassphraseRules.newPassphrase());
	process.exit(0);
}

const positional = [];
const overlayPaths = [];
const droppedPaths = [];
let outputPath = null;
let manifestOption = null;
function takeValue(argument, index, name, assign) {
	const inline = new RegExp(`^--${name}=(.*)$`).exec(argument);
	if (inline) {
		if (!inline[1]) fail(USAGE);
		assign(inline[1]);
		return index;
	}
	const next = argv[index + 1];
	if (!next || next.startsWith('-')) fail(USAGE);
	assign(next);
	return index + 1;
}
for (let index = 0; index < argv.length; index += 1) {
	const argument = argv[index];
	if (/^--out(=|$)/.test(argument)) {
		index = takeValue(argument, index, 'out', value => { outputPath = value; });
		continue;
	}
	if (/^--overlay(=|$)/.test(argument)) {
		index = takeValue(argument, index, 'overlay', value => overlayPaths.push(value));
		continue;
	}
	if (/^--manifest(=|$)/.test(argument)) {
		index = takeValue(argument, index, 'manifest', value => { manifestOption = value; });
		continue;
	}
	if (/^--drop(=|$)/.test(argument)) {
		index = takeValue(argument, index, 'drop', value => droppedPaths.push(value));
		continue;
	}
	if (argument.startsWith('-')) fail(USAGE);
	positional.push(argument);
}

// The output path may also arrive as a trailing argument, the shape this
// command took when it encrypted one pack. Only a name ending in
// .enc.json is read that way, so a mistyped document path is reported as
// a document it could not read rather than silently becoming the blob.
if (!outputPath && positional.length > 1 && positional[positional.length - 1].endsWith(OUTPUT_SUFFIX)) {
	outputPath = positional.pop();
}
const destinationPath = outputPath
	|| (manifestOption ? path.join(path.dirname(path.resolve(manifestOption)), path.basename(DEFAULT_OUTPUT)) : path.join(ROOT, DEFAULT_OUTPUT));

// ---- the input manifest ----
// Paths only, kept beside the blob it describes unless --manifest names
// another file. Its whole job is to name an input that went into the last
// build and is missing from this one: an overlay left off the command line
// writes a valid blob that has lost the team's wording, and nothing else
// would report it. Every path in it is relative to its own folder.

const manifestPath = manifestOption
	? path.resolve(manifestOption)
	: path.join(path.dirname(path.resolve(destinationPath)), path.basename(MANIFEST_PATH));
const manifestDir = path.dirname(manifestPath);
const manifestKey = path.basename(path.resolve(destinationPath));

// One manifest per directory, keyed by the blob it describes, so a
// directory holding more than one bundle keeps a record of each.
let manifestBundles = {};
if (fs.existsSync(manifestPath)) {
	let manifest;
	try {
		manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
	} catch (error) {
		fail(`${manifestPath} is not valid JSON: ${error.message}. Correct or delete it, then run the command again.`);
	}
	if (manifest && typeof manifest === 'object' && manifest.bundles && typeof manifest.bundles === 'object') {
		manifestBundles = manifest.bundles;
	}
} else if (manifestOption && !positional.length) {
	fail(`${manifestPath} does not exist. Name the documents on the command line to create it, or correct the --manifest path.`);
}
const previousInputs = (Array.isArray(manifestBundles[manifestKey] && manifestBundles[manifestKey].inputs)
	? manifestBundles[manifestKey].inputs
	: [])
	.map(entry => (entry && typeof entry === 'object'
		? { path: String(entry.path || ''), kind: entry.kind === 'overlay' ? 'overlay' : 'document' }
		: { path: String(entry || ''), kind: 'document' }))
	.filter(entry => entry.path);

// A recorded path, read relative to the manifest's folder.
function recordedLocation(recorded) {
	return path.isAbsolute(recorded) ? path.resolve(recorded) : path.resolve(manifestDir, ...recorded.split('/'));
}

// The manifest supplies the inputs when --manifest is given alone.
if (manifestOption && !positional.length && !overlayPaths.length) {
	if (!previousInputs.length) fail(`${manifestPath} records no inputs for ${manifestKey}. Name the documents on the command line.`);
	previousInputs.forEach(entry => (entry.kind === 'overlay' ? overlayPaths : positional).push(recordedLocation(entry.path)));
}
if (!positional.length) fail(USAGE);

// ---- the documents, validated before anything is encrypted ----

const questionPacks = [];
const profileLayers = [];
const aiStyles = [];
const reportKits = [];
// A kit record's digest covers the whole format built from its folder, so
// a changed template or layout shows as a changed input.
const kitDigests = new Map();

positional.forEach(inputPath => {
	let text;
	try {
		text = fs.readFileSync(inputPath, 'utf8');
	} catch (error) {
		fail(`Could not read ${inputPath}: ${error.message}`);
	}
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		fail(`${inputPath} is not valid JSON: ${error.message}`);
	}
	const isSingleDocument = parsed && typeof parsed === 'object' && !Array.isArray(parsed);
	if (!isSingleDocument && !Array.isArray(parsed)) {
		fail(`${inputPath} must hold a question pack, profile layer, AI writing style or report kit document, or an array of them.`);
	}
	if (isSingleDocument && parsed.schema === KIT_RECORD_SCHEMA) {
		let built;
		try {
			built = kitLoader.kitDocumentFromDirectory(path.dirname(path.resolve(inputPath)));
		} catch (error) {
			fail(`INVALID – the report format in ${inputPath} cannot be used, so nothing will be encrypted: ${error.message}`);
		}
		reportKits.push(built.document);
		kitDigests.set(path.resolve(inputPath), crypto.createHash('sha256').update(JSON.stringify(built.document)).digest('hex'));
		return;
	}
	const documents = isSingleDocument ? [parsed] : parsed;
	if (!documents.length) fail(`${inputPath} holds no documents.`);
	documents.forEach((document, index) => {
		const where = documents.length === 1 ? inputPath : `${inputPath} document ${index + 1}`;
		const schema = document && typeof document === 'object' && !Array.isArray(document) ? document.schema : null;
		if (schema === PACK_SCHEMA) questionPacks.push(document);
		else if (schema === PROFILE_SCHEMA) profileLayers.push(document);
		else if (schema === STYLE_SCHEMA) aiStyles.push(document);
		else if (schema === KIT_DOCUMENT_SCHEMA) reportKits.push(document);
		else fail(`${where} does not declare a schema of "${PACK_SCHEMA}", "${PROFILE_SCHEMA}", "${STYLE_SCHEMA}", "${KIT_DOCUMENT_SCHEMA}" or "${KIT_RECORD_SCHEMA}".`);
	});
});

// ---- overlays, merged before anything is validated ----

const OVERLAY_KEYS = ['schema', 'schemaVersion', 'layer', 'id', 'values'];
const overlaySummaries = [];

overlayPaths.forEach(overlayPath => {
	let text;
	try {
		text = fs.readFileSync(overlayPath, 'utf8');
	} catch (error) {
		fail(`Could not read ${overlayPath}: ${error.message}`);
	}
	let overlay;
	try {
		overlay = JSON.parse(text);
	} catch (error) {
		fail(`${overlayPath} is not valid JSON: ${error.message}`);
	}
	if (!overlay || typeof overlay !== 'object' || Array.isArray(overlay)) {
		fail(`${overlayPath} must hold one overlay document.`);
	}
	if (overlay.schema !== OVERLAY_SCHEMA) fail(`${overlayPath} does not declare a schema of "${OVERLAY_SCHEMA}".`);
	if (overlay.schemaVersion !== OVERLAY_SCHEMA_VERSION) fail(`${overlayPath} must declare schemaVersion ${OVERLAY_SCHEMA_VERSION}.`);
	Object.keys(overlay).forEach(key => {
		if (!OVERLAY_KEYS.includes(key)) fail(`${overlayPath} carries an unknown document field: ${key}`);
	});
	if (!String(overlay.layer || '').trim()) fail(`${overlayPath} must name the layer of the profile document it merges into.`);
	if (!String(overlay.id || '').trim()) fail(`${overlayPath} must name the id of the profile document it merges into.`);
	if (!overlay.values || typeof overlay.values !== 'object' || Array.isArray(overlay.values) || !Object.keys(overlay.values).length) {
		fail(`${overlayPath} must set at least one value.`);
	}
	const target = profileLayers.find(document => document.layer === overlay.layer && document.id === overlay.id);
	if (!target) {
		fail(`${overlayPath} merges into the ${overlay.layer} profile document "${overlay.id}", which is not on this command line. Add that profile document, or correct the overlay's layer and id.`);
	}
	if (!target.values || typeof target.values !== 'object' || Array.isArray(target.values)) target.values = {};
	Object.assign(target.values, overlay.values);
	// Counts only. The values themselves are the reason the overlay is kept
	// out of the repository, so they never reach this command's output.
	overlaySummaries.push({ layer: overlay.layer, id: overlay.id, count: Object.keys(overlay.values).length });
});

const composition = WorkbenchQuestionPack.composeQuestionPacks(questionPacks);
if (!composition.ok) {
	console.error('INVALID – the Workbench would refuse to start with these question packs, so nothing will be encrypted:');
	composition.errors.forEach(message => console.error(`  - ${message}`));
	process.exit(1);
}

let profileComposition = { ok: true, layers: [] };
if (profileLayers.length) {
	profileComposition = WorkbenchProfile.composeProfileLayers(profileLayers);
	if (!profileComposition.ok) {
		console.error('INVALID – the Workbench would refuse to start with these profile layers, so nothing will be encrypted:');
		profileComposition.errors.forEach(message => console.error(`  - ${message}`));
		process.exit(1);
	}
}

let styleComposition = { ok: true, layers: [] };
if (aiStyles.length) {
	styleComposition = WorkbenchAiStyle.composeStyles(aiStyles);
	if (!styleComposition.ok) {
		console.error('INVALID – the Workbench would refuse to start with this AI writing style, so nothing will be encrypted:');
		styleComposition.errors.forEach(message => console.error(`  - ${message}`));
		process.exit(1);
	}
}

// The same checks report-content-contract.js makes as the Workbench
// loads the formats.
const kitIds = new Set([ReportContent.SHIPPED_KIT_ID]);
const kitErrors = [];
reportKits.forEach((document, index) => {
	const where = `report kit document ${index + 1}`;
	try {
		const kit = ReportContent.validateReportKitDocument(document, where);
		if (kitIds.has(kit.id)) throw new TypeError(`${where}.id repeats the report format ${kit.id}.`);
		kitIds.add(kit.id);
	} catch (error) {
		kitErrors.push(error.message);
	}
});
if (kitErrors.length) {
	console.error('INVALID – the Workbench would refuse to start with these report formats, so nothing will be encrypted:');
	kitErrors.forEach(message => console.error(`  - ${message}`));
	process.exit(1);
}

// ---- the inputs this build records ----

// A path as the manifest records it: relative to the manifest's folder,
// with forward slashes, or absolute when no relative path reaches it.
function recordablePath(inputPath) {
	const relative = path.relative(manifestDir, path.resolve(inputPath));
	if (relative && !path.isAbsolute(relative)) return relative.split(path.sep).join('/');
	return path.resolve(inputPath);
}

const currentInputs = positional.map(inputPath => ({ path: recordablePath(inputPath), kind: 'document' }))
	.concat(overlayPaths.map(inputPath => ({ path: recordablePath(inputPath), kind: 'overlay' })));
const currentLocations = new Set(currentInputs.map(entry => recordedLocation(entry.path)));
const dropped = new Set(droppedPaths.map(inputPath => path.resolve(inputPath)));
const missing = previousInputs
	.map(entry => entry.path)
	.filter(recorded => !currentLocations.has(recordedLocation(recorded)) && !dropped.has(recordedLocation(recorded)));
if (missing.length) {
	console.error(`${manifestPath} records ${missing.length === 1 ? 'an input' : 'inputs'} the last build used and this command line leaves out:`);
	missing.forEach(recorded => console.error(`  - ${recorded}`));
	console.error('Add each one to the command line, or pass --drop <path> for each one this build leaves out on purpose. Nothing has been encrypted.');
	process.exit(1);
}

// ---- the input digests ----

const inputDigests = new Map(positional.map(inputPath => [recordablePath(inputPath), inputPath])
	.concat(overlayPaths.map(inputPath => [recordablePath(inputPath), inputPath]))
	.map(([recorded, inputPath]) => [recorded, kitDigests.get(path.resolve(inputPath))
		|| crypto.createHash('sha256').update(fs.readFileSync(inputPath)).digest('hex')]));

// ---- the bundle plaintext ----

const bundle = {
	format: BUNDLE_FORMAT,
	version: BUNDLE_VERSION,
	questionPacks,
	profileLayers,
};
if (aiStyles.length) bundle.aiStyles = aiStyles;
if (reportKits.length) bundle.reportKits = reportKits;
const plaintext = `${JSON.stringify(bundle, null, '\t')}\n`;

let replayed;
try {
	replayed = JSON.parse(plaintext);
} catch (error) {
	fail(`The bundle is not valid JSON: ${error.message}`);
}
if (JSON.stringify(replayed) !== JSON.stringify(bundle)) {
	fail('The bundle does not match the documents that were read. Refusing to encrypt.');
}

// ---- the passphrase ----

function promptForPassphrase() {
	return new Promise((resolve, reject) => {
		if (!process.stdin.isTTY) {
			reject(new Error('No passphrase was supplied. Set FETTLE_TEAM_PASSPHRASE, or run this command in a terminal to be prompted.'));
			return;
		}
		process.stdout.write('Team passphrase: ');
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
	const fromEnvironment = process.env.FETTLE_TEAM_PASSPHRASE;
	const passphrase = typeof fromEnvironment === 'string' && fromEnvironment !== ''
		? fromEnvironment
		: await promptForPassphrase();
	const problem = PassphraseRules.passphraseProblem(passphrase, 'tools/encrypt-team-pack.js');
	if (problem) throw new Error(problem);
	return passphrase;
}

// ---- encryption ----

function encrypt(passphrase) {
	const salt = crypto.randomBytes(SALT_BYTES);
	const iv = crypto.randomBytes(IV_BYTES);
	const key = crypto.pbkdf2Sync(Buffer.from(passphrase, 'utf8'), salt, KDF_ITERATIONS, KEY_BYTES, NODE_HASH);
	const cipher = crypto.createCipheriv(NODE_CIPHER, key, iv);
	const body = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
	// WebCrypto expects the authentication tag at the end of the
	// ciphertext; Node hands it back separately.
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
		// A digest of each input file, in the order team/bundle-inputs.json
		// lists them, so a later check can tell whether the committed blob
		// was built from the inputs as they stand. Digests and kinds only:
		// no path, id or content leaves the ciphertext. The gate reads none
		// of it.
		inputs: currentInputs.map(entry => ({ kind: entry.kind, sha256: inputDigests.get(entry.path) })),
	};
}

function plural(count, word) {
	return `${count} ${word}${count === 1 ? '' : 's'}`;
}

resolvePassphrase().then(passphrase => {
	const blob = encrypt(passphrase);
	const destination = path.resolve(destinationPath);
	fs.mkdirSync(path.dirname(destination), { recursive: true });
	fs.writeFileSync(destination, `${JSON.stringify(blob, null, '\t')}\n`, 'utf8');
	manifestBundles[manifestKey] = { inputs: currentInputs };
	fs.writeFileSync(manifestPath, `${JSON.stringify({
		format: MANIFEST_FORMAT,
		version: MANIFEST_VERSION,
		bundles: Object.fromEntries(Object.keys(manifestBundles).sort().map(key => [key, manifestBundles[key]])),
	}, null, '\t')}\n`, 'utf8');

	console.log(`Encrypted ${plural(questionPacks.length, 'pack document')} and ${plural(profileLayers.length, 'profile document')}${aiStyles.length ? ` and ${plural(aiStyles.length, 'AI writing style document')}` : ''}${reportKits.length ? ` and ${plural(reportKits.length, 'report format')}` : ''} to ${destination}`);
	console.log(`  bundle ${BUNDLE_FORMAT} v${BUNDLE_VERSION}`);
	composition.packs.forEach(pack => {
		console.log(`  ${pack.layer} pack ${pack.id} v${pack.version} – ${plural(pack.operationCount, 'operation')}`);
	});
	profileLayers.forEach(document => {
		console.log(`  ${document.layer} profile ${document.id} – ${plural(Object.keys(document.values).length, 'value')}`);
	});
	aiStyles.forEach(document => {
		console.log(`  ${document.layer} AI writing style ${document.id} v${document.version} – ${plural((document.exemplars || []).length, 'example record')}`);
	});
	reportKits.forEach(document => {
		console.log(`  report format ${document.id} – ${document.label}`);
	});
	overlaySummaries.forEach(overlay => {
		console.log(`  overlay merged into ${overlay.layer} profile ${overlay.id} – ${plural(overlay.count, 'value')}`);
	});
	console.log(`  inputs recorded in ${manifestPath}`);
	console.log(`  ${KDF_NAME}-${KDF_HASH}, ${KDF_ITERATIONS} iterations, ${CIPHER_NAME}`);
	console.log('The blob is public ciphertext once it is published. Its protection is the passphrase alone.');
	process.exit(0);
}).catch(error => {
	fail(error.message);
});
