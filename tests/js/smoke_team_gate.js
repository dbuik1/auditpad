/* Focused smoke — the hosted team edition: the encrypted bundle of
   question packs and profile layers, the gate page, and the
   sessionStorage seam it hands over through.

   The gate page's decrypt, classify and seed routines are not
   reimplemented here. The block between the page's own extraction
   markers is lifted out of team/index.html and run against Node's
   WebCrypto, so this smoke exercises the very code a browser runs.
   Round-trip through the real command proves the two agree on the
   envelope; a blob whose plaintext is a bare array of pack documents —
   the shape published before bundles — must still open; a wrong
   passphrase and a tampered ciphertext must both be refused; the
   command must refuse an invalid document of either kind before it
   encrypts anything; an overlay must merge its values over the profile
   document it names while staying a document the profile loader itself
   refuses; the input manifest must refuse a rebuild that drops a
   recorded input; the published blob must declare the documented
   parameters and carry no readable wording; and script.js must read the
   seeded documents of both kinds with the window global winning when
   both are present.

   The overlay fixture uses reserved values only — example.com addresses
   and Ofcom's 01632 960xxx fiction range — so this tracked file stays
   neutral while exercising the route real contacts travel.

   Run: node tests/js/smoke_team_gate.js */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'tools', 'encrypt-team-pack.js');
const GATE_PAGE = path.join(ROOT, 'team', 'index.html');
const BLOB = path.join(ROOT, 'team', 'pack.enc.json');
const { inventedReportKitDocument } = require('./helpers/invented-report-kit');
const { orderedIn } = require('./helpers/ordering');

let failures = 0;
function check(condition, message, detail = '') {
	if (condition) { console.log(`  OK ${message}`); return; }
	console.error(`  FAIL ${message}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- booting the real page the way the gate hands over to it ----

const { JSDOM, VirtualConsole } = require('jsdom');
const workbenchMarkup = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchModules = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'workbench-audit-schema.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));
const workbenchScript = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

const { INVENTED_KIT_ID, supplyInventedReportKit } = require('./helpers/invented-report-kit.js');
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
// The gate page loads workbench-team-bundle.js before its own script, and
// the extracted block reads it as a global.
globalThis.WorkbenchTeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));

function bootWorkbench(options) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		const message = String((error && error.message) || error);
		if (options.expectRefusal && /Invalid (?:question pack|profile layer) documents/.test(message)) return;
		console.error('JSDOM ERROR:', (error && error.stack) || error);
	});
	const dom = new JSDOM(workbenchMarkup, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.scrollIntoView = () => {};
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.clear();
	window.sessionStorage.clear();
	Object.entries(options.session || {}).forEach(([key, value]) => window.sessionStorage.setItem(key, value));
	if (options.global) window.FettleQuestionPackDocuments = options.global;
	if (options.inventedReportKit) supplyInventedReportKit(window);
	workbenchModules.forEach(source => window.eval(source));
	window.eval(workbenchScript);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { window, document: window.document };
}

// A field's inline error waits hidden in the page under the alert role, so
// only an alert that is showing counts as a start-up failure.
function shownAlert(document) {
	return Array.from(document.querySelectorAll('[role="alert"]')).find(alert => !alert.closest('[hidden]')) || null;
}

// ---- the gate page's own decrypt routine ----

const gateMarkup = fs.readFileSync(GATE_PAGE, 'utf8');
const gatePolicy = require('./helpers/gate-policy').gatePolicyProblems(gateMarkup);
check(gatePolicy.length === 0, 'team/index.html carries a Content Security Policy that allows its own script and style by hash and nothing off the site',
	gatePolicy.join('; '));
const decryptBlock = /\/\* --- decrypt:[^*]*--- \*\/([\s\S]*?)\/\* --- end decrypt --- \*\//.exec(gateMarkup);
check(!!decryptBlock, 'team/index.html marks out its decrypt routine for extraction');
if (!decryptBlock) {
	console.error('\nFAILED (1)');
	process.exit(1);
}

// eslint-disable-next-line no-new-func
const gate = new Function(`${decryptBlock[1]}\nreturn { decryptTeamBundle, classifyTeamBundle, seedTeamBundle };`)();
const decryptTeamBundle = gate.decryptTeamBundle;
check(typeof decryptTeamBundle === 'function' && typeof gate.classifyTeamBundle === 'function'
	&& typeof gate.seedTeamBundle === 'function',
	'the extracted block defines the page decrypt, classify and seed functions');

const subtle = crypto.webcrypto.subtle;

// ---- round trip through the real command ----

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-team-gate-'));
const fixturePack = {
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'gate-smoke-pack',
	version: 3,
	operations: [
		{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' },
	],
};
const fixtureProfile = {
	schema: 'fettle-profile',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'gate-smoke-profile',
	values: { reportKit: 'twelve-area', accessibilityStatementReviewMonths: 6 },
};
const fixturePath = path.join(workspace, 'fixture-pack.json');
const fixtureProfilePath = path.join(workspace, 'fixture-profile.json');
const fixtureBlobPath = path.join(workspace, 'fixture.enc.json');
fs.writeFileSync(fixturePath, `${JSON.stringify(fixturePack, null, '\t')}\n`, 'utf8');
fs.writeFileSync(fixtureProfilePath, `${JSON.stringify(fixtureProfile, null, '\t')}\n`, 'utf8');

const PASSPHRASE = 'correct horse battery staple';

// The command's summary: one line of totals, then one line per document
// naming its id. Ids and paths are compared; the numbers on a line are
// compared as a list, so the summary's phrasing is free to change.
const countsIn = text => (String(text).match(/\d+/g) || []).join(',');
const totalsLine = (output, destination) => countsIn((String(output).split('\n')[0] || '').replace(destination, ''));
const linesNaming = (output, id) => String(output).split('\n').filter(line => line.includes(id));

function runTool(args, passphrase) {
	const environment = Object.assign({}, process.env);
	if (passphrase === undefined) delete environment.FETTLE_TEAM_PASSPHRASE;
	else environment.FETTLE_TEAM_PASSPHRASE = passphrase;
	try {
		const stdout = execFileSync(process.execPath, [TOOL, ...args], { env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
		return { code: 0, stdout, stderr: '' };
	} catch (error) {
		return { code: error.status === undefined ? -1 : error.status, stdout: String(error.stdout || ''), stderr: String(error.stderr || '') };
	}
}

const encrypted = runTool([fixturePath, fixtureBlobPath], PASSPHRASE);
check(encrypted.code === 0, 'the command encrypts a valid pack', encrypted.stderr);
check(fs.existsSync(fixtureBlobPath), 'the command writes the blob to the path it was given');

const fixtureBlob = JSON.parse(fs.readFileSync(fixtureBlobPath, 'utf8'));
check(fixtureBlob.format === 'fettle-encrypted-pack' && fixtureBlob.version === 1,
	'the blob declares the format and version');
check(fixtureBlob.kdf && fixtureBlob.kdf.name === 'PBKDF2' && fixtureBlob.kdf.hash === 'SHA-256'
	&& fixtureBlob.kdf.iterations === 600000 && typeof fixtureBlob.kdf.salt === 'string',
	'the blob declares its own key derivation parameters');
check(Buffer.from(fixtureBlob.kdf.salt, 'base64').length === 16, 'the salt is 16 random bytes');
check(fixtureBlob.cipher && fixtureBlob.cipher.name === 'AES-GCM'
	&& Buffer.from(fixtureBlob.cipher.iv, 'base64').length === 12,
	'the blob declares AES-GCM with a 12-byte initialisation vector');
check(!fs.readFileSync(fixtureBlobPath, 'utf8').includes('spellcheck'),
	'the blob carries none of the pack wording in plain text');

async function run() {
	const bundle = await decryptTeamBundle(fixtureBlob, PASSPHRASE, subtle);
	check(!!bundle && Array.isArray(bundle.questionPacks) && bundle.questionPacks.length === 1,
		'the gate page decrypts the blob to a one-element list of pack documents');
	check(!!bundle && JSON.stringify(bundle.questionPacks[0]) === JSON.stringify(fixturePack),
		'the decrypted document is the authored pack, unchanged');
	check(!!bundle && Array.isArray(bundle.profileLayers) && !bundle.profileLayers.length,
		'a bundle of packs alone carries no profile layers');

	// A pack file already holding an array round-trips as that array.
	const arrayPath = path.join(workspace, 'array-pack.json');
	const arrayBlobPath = path.join(workspace, 'array.enc.json');
	fs.writeFileSync(arrayPath, `${JSON.stringify([fixturePack], null, '\t')}\n`, 'utf8');
	const arrayRun = runTool([arrayPath, arrayBlobPath], PASSPHRASE);
	check(arrayRun.code === 0, 'the command accepts a file already holding an array of documents', arrayRun.stderr);
	const arrayBundle = await decryptTeamBundle(JSON.parse(fs.readFileSync(arrayBlobPath, 'utf8')), PASSPHRASE, subtle);
	check(arrayBundle.questionPacks.length === 1 && arrayBundle.questionPacks[0].id === 'gate-smoke-pack',
		'an array pack file decrypts to the same document list');

	// ---- one bundle carries both kinds ----

	const bundleBlobPath = path.join(workspace, 'bundle.enc.json');
	const bundleRun = runTool([fixturePath, fixtureProfilePath, bundleBlobPath], PASSPHRASE);
	check(bundleRun.code === 0, 'the command encrypts a pack and a profile layer together', bundleRun.stderr);
	check(totalsLine(bundleRun.stdout, bundleBlobPath) === '1,1'
		&& countsIn(linesNaming(bundleRun.stdout, 'gate-smoke-pack')[0] || '').split(',')[0] === '3'
		&& linesNaming(bundleRun.stdout, 'gate-smoke-profile').map(countsIn).join('|') === '2',
		'the command names what the bundle carries, by kind', bundleRun.stdout);
	const bothKinds = await decryptTeamBundle(JSON.parse(fs.readFileSync(bundleBlobPath, 'utf8')), PASSPHRASE, subtle);
	check(bothKinds.questionPacks.length === 1 && bothKinds.questionPacks[0].id === 'gate-smoke-pack'
		&& bothKinds.profileLayers.length === 1 && bothKinds.profileLayers[0].id === 'gate-smoke-profile',
		'the bundle decrypts to the pack and the profile layer, each under its own kind');
	check(JSON.stringify(bothKinds.profileLayers[0]) === JSON.stringify(fixtureProfile),
		'the decrypted profile layer is the authored document, unchanged');
	check(!fs.readFileSync(bundleBlobPath, 'utf8').includes('twelve-area'),
		'the bundle blob carries none of the profile values in plain text');

	// ---- the statement overlay ----
	// Wording a team cannot commit reaches the bundle through a partial
	// document merged over the tracked profile before validation. Reserved
	// values only, so this file stays neutral.

	const overlay = {
		schema: 'fettle-profile-overlay',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'gate-smoke-profile',
		values: {
			statementEmail: 'accessibility@example.com',
			statementPhone: '01632 960000',
		},
	};
	const overlayPath = path.join(workspace, 'statement.overlay.json');
	const overlayBlobPath = path.join(workspace, 'overlay.enc.json');
	fs.writeFileSync(overlayPath, `${JSON.stringify(overlay, null, '\t')}\n`, 'utf8');

	// eslint-disable-next-line global-require
	const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
	const asProfile = WorkbenchProfile.validateProfileDocument(overlay);
	check(!asProfile.ok && asProfile.errors.some(error => /^schema\b/.test(error) && error.includes('"fettle-profile"')),
		'the profile loader refuses an overlay rather than loading half a document',
		(asProfile.errors || []).join('; '));
	const overlayPositional = runTool([fixturePath, overlayPath, path.join(workspace, 'positional-overlay.enc.json')], PASSPHRASE);
	check(overlayPositional.code === 1 && overlayPositional.stderr.includes(overlayPath),
		'an overlay given as a document rather than through --overlay is refused', overlayPositional.stderr);

	const overlayRun = runTool([fixturePath, fixtureProfilePath, '--overlay', overlayPath, '--out', overlayBlobPath], PASSPHRASE);
	check(overlayRun.code === 0, 'the command encrypts a profile document with its overlay merged in', overlayRun.stderr);
	check(linesNaming(overlayRun.stdout, 'gate-smoke-profile').map(countsIn).join('|') === '4|2',
		'the command reports the merge as counts', overlayRun.stdout);
	check(!/example\.com|960000/.test(overlayRun.stdout) && !/example\.com|960000/.test(overlayRun.stderr),
		'the command prints no overlay value');
	const overlayBundle = await decryptTeamBundle(JSON.parse(fs.readFileSync(overlayBlobPath, 'utf8')), PASSPHRASE, subtle);
	check(overlayBundle.profileLayers.length === 1
		&& overlayBundle.profileLayers[0].id === 'gate-smoke-profile'
		&& overlayBundle.profileLayers[0].values.reportKit === 'twelve-area'
		&& overlayBundle.profileLayers[0].values.statementEmail === 'accessibility@example.com'
		&& overlayBundle.profileLayers[0].values.statementPhone === '01632 960000',
		'the bundle carries one organisation document holding the tracked configuration and the overlay wording');
	check(JSON.parse(fs.readFileSync(fixtureProfilePath, 'utf8')).values.statementEmail === undefined,
		'the merge leaves the tracked profile document on disk unchanged');
	check(!fs.readFileSync(overlayBlobPath, 'utf8').includes('example.com'),
		'the blob carries none of the overlay wording in plain text');
	// The envelope records a digest of each input beside the ciphertext, which
	// the gate opened above without reading.
	const overlayBlob = JSON.parse(fs.readFileSync(overlayBlobPath, 'utf8'));
	const digestOf = file => require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
	check(Array.isArray(overlayBlob.inputs) && JSON.stringify(overlayBlob.inputs) === JSON.stringify([
		{ kind: 'document', sha256: digestOf(fixturePath) },
		{ kind: 'document', sha256: digestOf(fixtureProfilePath) },
		{ kind: 'overlay', sha256: digestOf(overlayPath) },
	]), 'the blob records the kind and SHA-256 digest of each input, in build order', JSON.stringify(overlayBlob.inputs));
	check(!/statement\.overlay|gate-smoke-profile|\.json/.test(JSON.stringify(overlayBlob.inputs)),
		'the digests name no path and no document');

	const strayOverlay = Object.assign({}, overlay, { id: 'not-this-profile' });
	const strayOverlayPath = path.join(workspace, 'stray.overlay.json');
	const strayOverlayOut = path.join(workspace, 'stray-overlay.enc.json');
	fs.writeFileSync(strayOverlayPath, JSON.stringify(strayOverlay), 'utf8');
	const strayRun = runTool([fixturePath, fixtureProfilePath, '--overlay', strayOverlayPath, '--out', strayOverlayOut], PASSPHRASE);
	check(strayRun.code === 1 && /not-this-profile/.test(strayRun.stderr),
		'an overlay naming no supplied profile document is refused, with the document it wanted named', strayRun.stderr);
	check(!fs.existsSync(strayOverlayOut), 'a refused overlay writes no blob');

	// ---- the input manifest ----
	// Rebuilding without the overlay writes a valid blob that has quietly
	// lost the team's wording. The manifest turns that into a refusal.

	const manifestPath = path.join(workspace, 'bundle-inputs.json');
	check(fs.existsSync(manifestPath), 'a successful build records its inputs beside the blob');
	const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
	const overlayInputs = manifest.bundles['overlay.enc.json'].inputs;
	check(manifest.format === 'fettle-bundle-inputs' && manifest.version === 1
		&& overlayInputs.length === 3
		&& overlayInputs.some(entry => entry.kind === 'overlay' && entry.path.endsWith('statement.overlay.json')),
		'the manifest records the paths of every input, the overlay among them', JSON.stringify(overlayInputs));
	check(!JSON.stringify(manifest).includes('example.com') && !JSON.stringify(manifest).includes('960000'),
		'the manifest records paths only, never values');

	const droppedRun = runTool([fixturePath, fixtureProfilePath, '--out', overlayBlobPath], PASSPHRASE);
	check(droppedRun.code === 1 && /statement\.overlay\.json/.test(droppedRun.stderr) && /--drop/.test(droppedRun.stderr),
		'a rebuild that leaves out a recorded input is refused, with the missing path named', droppedRun.stderr);
	const droppedOnPurpose = runTool([fixturePath, fixtureProfilePath, '--drop', overlayPath, '--out', overlayBlobPath], PASSPHRASE);
	check(droppedOnPurpose.code === 0, '--drop lets a build leave a recorded input out on purpose', droppedOnPurpose.stderr);
	const afterDrop = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
	check(afterDrop.bundles['overlay.enc.json'].inputs.length === 2,
		'the manifest follows the build it just recorded');
	check(JSON.stringify(afterDrop.bundles['overlay.enc.json'].inputs.map(entry => entry.path))
		=== JSON.stringify(['fixture-pack.json', 'fixture-profile.json']),
		'each input is recorded relative to the manifest\'s own folder', JSON.stringify(afterDrop.bundles['overlay.enc.json'].inputs));

	// ---- --manifest: a bundle input list kept elsewhere ----
	// A private overlay keeps the list beside the documents it names, its
	// paths relative to its own folder, so it resolves wherever the overlay
	// is checked out and whatever folder the command runs from.

	const overlayCheckout = path.join(workspace, 'private-overlay');
	const listedDocs = path.join(overlayCheckout, 'docs');
	const listedTeam = path.join(overlayCheckout, 'team');
	fs.mkdirSync(listedDocs, { recursive: true });
	fs.mkdirSync(listedTeam, { recursive: true });
	fs.copyFileSync(fixturePath, path.join(listedDocs, 'pack.json'));
	fs.copyFileSync(fixtureProfilePath, path.join(listedDocs, 'profile.json'));
	fs.copyFileSync(overlayPath, path.join(listedDocs, 'statement.overlay.json'));
	const listedManifest = path.join(listedTeam, 'bundle-inputs.json');
	const listedInputs = [
		{ path: '../docs/pack.json', kind: 'document' },
		{ path: '../docs/profile.json', kind: 'document' },
		{ path: '../docs/statement.overlay.json', kind: 'overlay' },
	];
	fs.writeFileSync(listedManifest, `${JSON.stringify({ format: 'fettle-bundle-inputs', version: 1, bundles: { 'pack.enc.json': { inputs: listedInputs } } }, null, '\t')}\n`, 'utf8');
	const listedRun = runTool(['--manifest', listedManifest], PASSPHRASE);
	const listedBlob = path.join(listedTeam, 'pack.enc.json');
	check(listedRun.code === 0 && fs.existsSync(listedBlob),
		'--manifest alone builds the documents the list records, read relative to its folder, into a blob beside it', listedRun.stderr);
	if (fs.existsSync(listedBlob)) {
		const listedBundle = await decryptTeamBundle(JSON.parse(fs.readFileSync(listedBlob, 'utf8')), PASSPHRASE, subtle);
		check(listedBundle.questionPacks.length === 1 && listedBundle.profileLayers.length === 1
			&& listedBundle.profileLayers[0].values.statementEmail === 'accessibility@example.com',
			'the listed overlay is merged as it is when named with --overlay');
	}
	check(JSON.stringify(JSON.parse(fs.readFileSync(listedManifest, 'utf8')).bundles['pack.enc.json'].inputs) === JSON.stringify(listedInputs),
		'the rebuilt list records the same relative paths, so it still resolves after a move');
	const listedPartial = runTool([path.join(listedDocs, 'pack.json'), path.join(listedDocs, 'profile.json'), '--manifest', listedManifest], PASSPHRASE);
	check(listedPartial.code === 1 && /\.\.\/docs\/statement\.overlay\.json/.test(listedPartial.stderr),
		'a build that leaves out an input --manifest records is refused, with the recorded path named', listedPartial.stderr);
	const absentList = runTool(['--manifest', path.join(listedTeam, 'absent.json')], PASSPHRASE);
	check(absentList.code === 1 && absentList.stderr.includes('absent.json'),
		'--manifest naming no file, with no documents given, is refused', absentList.stderr);

	// The kind comes from each document's own schema field, whatever order
	// the files are given in, and one file may hold a mixed array.
	const mixedPath = path.join(workspace, 'mixed.json');
	const mixedBlobPath = path.join(workspace, 'mixed.enc.json');
	fs.writeFileSync(mixedPath, `${JSON.stringify([fixtureProfile, fixturePack], null, '\t')}\n`, 'utf8');
	const mixedRun = runTool([mixedPath, mixedBlobPath], PASSPHRASE);
	check(mixedRun.code === 0, 'the command accepts one file holding both kinds of document', mixedRun.stderr);
	const mixedBundle = await decryptTeamBundle(JSON.parse(fs.readFileSync(mixedBlobPath, 'utf8')), PASSPHRASE, subtle);
	check(mixedBundle.questionPacks.length === 1 && mixedBundle.profileLayers.length === 1,
		'each document is sorted by its own schema field rather than by its file');

	// ---- an AI writing style rides in the same bundle ----
	// A third kind of document, sorted by its own schema field, validated as
	// the Workbench validates it at boot, and seeded under its own key.

	const fixtureStyle = {
		schema: 'fettle-ai-style',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'gate-smoke-style',
		version: 4,
		directives: { summary: { shape: 'per-area', counts: false }, actionPoint: { opening: 'ensure-goal' } },
		guidance: { actionPoint: ['Keep to the scope of the finding.'] },
	};
	const stylePath = path.join(workspace, 'style.json');
	const styleBlobPath = path.join(workspace, 'style.enc.json');
	fs.writeFileSync(stylePath, `${JSON.stringify(fixtureStyle, null, '\t')}\n`, 'utf8');
	const styleRun = runTool([fixturePath, fixtureProfilePath, stylePath, styleBlobPath], PASSPHRASE);
	check(styleRun.code === 0, 'the command encrypts a pack, a profile layer and an AI writing style together', styleRun.stderr);
	check(totalsLine(styleRun.stdout, styleBlobPath) === '1,1,1'
		&& linesNaming(styleRun.stdout, 'gate-smoke-style').map(countsIn).join('|') === '4,0',
		'the command names the AI writing style it carries, by id and version', styleRun.stdout);
	check(!/Keep to the scope/.test(styleRun.stdout), 'the command prints none of the style document\'s wording');
	const styleBundle = await decryptTeamBundle(JSON.parse(fs.readFileSync(styleBlobPath, 'utf8')), PASSPHRASE, subtle);
	check(styleBundle.questionPacks.length === 1 && styleBundle.profileLayers.length === 1
		&& Array.isArray(styleBundle.aiStyles) && styleBundle.aiStyles.length === 1
		&& JSON.stringify(styleBundle.aiStyles[0]) === JSON.stringify(fixtureStyle),
		'the bundle decrypts to the authored AI writing style, unchanged, under its own kind');
	check(!fs.readFileSync(styleBlobPath, 'utf8').includes('ensure-goal'),
		'the blob carries none of the style document in plain text');
	check(Array.isArray(bothKinds.aiStyles) && !bothKinds.aiStyles.length,
		'a bundle built without a style document carries no AI writing style');

	const invalidStylePath = path.join(workspace, 'invalid-style.json');
	const invalidStyleOut = path.join(workspace, 'invalid-style.enc.json');
	fs.writeFileSync(invalidStylePath, JSON.stringify(Object.assign({}, fixtureStyle, { directives: { summary: { shape: 'bulleted' } } })), 'utf8');
	const invalidStyleRun = runTool([fixturePath, invalidStylePath, invalidStyleOut], PASSPHRASE);
	check(invalidStyleRun.code === 1 && invalidStyleRun.stderr.includes('directives.summary.shape'),
		'an invalid AI writing style document is refused with the failing directive named', invalidStyleRun.stderr);
	check(!fs.existsSync(invalidStyleOut), 'a refused style writes no blob');

	const seededStyle = fakeStorage();
	gate.seedTeamBundle(styleBundle, seededStyle);
	check(JSON.parse(seededStyle.store.fettleAiStyleDocuments || 'null')[0].id === 'gate-smoke-style',
		'the gate seeds the AI writing style under the key the Workbench reads at boot');
	const staleStyle = fakeStorage({ fettleAiStyleDocuments: '[{"id":"from-an-earlier-unlock"}]' });
	gate.seedTeamBundle(bothKinds, staleStyle);
	check(!('fettleAiStyleDocuments' in staleStyle.store),
		'unlocking a bundle with no AI writing style clears one left by an earlier unlock');
	check(/const SEEDED_AI_STYLE_KEY = 'fettleAiStyleDocuments';/.test(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8')),
		'the Workbench reads the AI writing style from the same session key the gate seeds');

	// ---- report formats ----

	const kitDir = path.join(workspace, 'report-format');
	fs.mkdirSync(kitDir);
	const inventedKit = inventedReportKitDocument();
	fs.writeFileSync(path.join(kitDir, 'report-content-contract.json'), JSON.stringify(inventedKit.contract), 'utf8');
	fs.writeFileSync(path.join(kitDir, 'layout.json'), JSON.stringify({ schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area' }), 'utf8');
	fs.copyFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'), path.join(kitDir, 'report_template_tagged.docx'));
	const kitRecord = {
		schema: 'fettle-report-kit', schemaVersion: 1, id: inventedKit.id, label: inventedKit.label,
		contract: 'report-content-contract.json', layout: 'layout.json', template: 'report_template_tagged.docx',
		files: ['report-content-contract.json', 'layout.json', 'report_template_tagged.docx'],
	};
	const kitRecordPath = path.join(kitDir, 'kit.json');
	fs.writeFileSync(kitRecordPath, JSON.stringify(kitRecord), 'utf8');
	const kitBlobPath = path.join(workspace, 'kit.enc.json');
	const kitRun = runTool([fixturePath, kitRecordPath, kitBlobPath], PASSPHRASE);
	check(kitRun.code === 0, 'the command encrypts a pack and a report format given as its kit folder\'s kit.json', kitRun.stderr);
	check(totalsLine(kitRun.stdout, kitBlobPath) === '1,0,1'
		&& linesNaming(kitRun.stdout, 'example-sections').some(line => line.includes(inventedKit.label)),
		'the command names the report format it carries, by id and label', kitRun.stdout);
	const kitBundle = await decryptTeamBundle(JSON.parse(fs.readFileSync(kitBlobPath, 'utf8')), PASSPHRASE, subtle);
	const carried = (kitBundle.reportKits || [])[0] || {};
	check(kitBundle.reportKits && kitBundle.reportKits.length === 1 && carried.schemaVersion === 2 && carried.id === 'example-sections'
		&& carried.template === fs.readFileSync(path.join(kitDir, 'report_template_tagged.docx')).toString('base64')
		&& JSON.stringify(carried.contract) === JSON.stringify(inventedKit.contract),
		'the bundle carries the whole format – contract, layout and template – under its own kind');
	check(!fs.readFileSync(kitBlobPath, 'utf8').includes('Example section'),
		'the blob carries none of the report format in plain text');
	check(Array.isArray(bothKinds.reportKits) && !bothKinds.reportKits.length,
		'a bundle built without a report format carries none');
	const kitDocumentPath = path.join(workspace, 'kit-document.json');
	fs.writeFileSync(kitDocumentPath, JSON.stringify(carried), 'utf8');
	const documentRun = runTool([fixturePath, kitDocumentPath, path.join(workspace, 'kit-document.enc.json')], PASSPHRASE);
	check(documentRun.code === 0 && documentRun.stdout.includes('example-sections'),
		'a report kit document already built is accepted as it is', documentRun.stderr);
	fs.writeFileSync(path.join(kitDir, 'layout.json'), JSON.stringify({ schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area', customisationPlacement: 'footnote' }), 'utf8');
	const badKitOut = path.join(workspace, 'bad-kit.enc.json');
	const badKitRun = runTool([fixturePath, kitRecordPath, badKitOut], PASSPHRASE);
	check(badKitRun.code === 1 && badKitRun.stderr.includes('customisationPlacement'),
		'a report format with a malformed layout is refused with the failing key named', badKitRun.stderr);
	check(!fs.existsSync(badKitOut), 'a refused report format writes no blob');
	const shippedId = Object.assign({}, carried, { id: 'twelve-area' });
	const shippedIdPath = path.join(workspace, 'shipped-id.json');
	fs.writeFileSync(shippedIdPath, JSON.stringify(shippedId), 'utf8');
	const shippedIdRun = runTool([fixturePath, shippedIdPath, path.join(workspace, 'shipped-id.enc.json')], PASSPHRASE);
	check(shippedIdRun.code === 1 && /\.id\b/.test(shippedIdRun.stderr) && shippedIdRun.stderr.includes('twelve-area'),
		'a report format reusing the shipped format\'s id is refused', shippedIdRun.stderr);

	const seededKit = fakeStorage();
	gate.seedTeamBundle(kitBundle, seededKit);
	check(JSON.parse(seededKit.store.fettleReportKitDocuments || 'null')[0].id === 'example-sections',
		'the gate seeds the report formats under the key the Workbench reads at boot');
	const staleKit = fakeStorage({ fettleReportKitDocuments: '[{"id":"from-an-earlier-unlock"}]' });
	gate.seedTeamBundle(bothKinds, staleKit);
	check(!('fettleReportKitDocuments' in staleKit.store),
		'unlocking a bundle with no report format clears one left by an earlier unlock');
	check(/const STORAGE_KEY = 'fettleReportKitDocuments';/.test(fs.readFileSync(path.join(ROOT, 'app', 'workbench-report-kits.js'), 'utf8'))
		&& orderedIn(workbenchMarkup, 'src="app/workbench-report-kits.js"', 'src="app/question-bank.js"'),
		'the Workbench reads the report formats from the same session key, before the scripts that read them');

	// ---- the blob published before bundles still opens ----

	const legacyBlob = (() => {
		const salt = crypto.randomBytes(16);
		const iv = crypto.randomBytes(12);
		const key = crypto.pbkdf2Sync(Buffer.from(PASSPHRASE, 'utf8'), salt, 600000, 32, 'sha256');
		const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
		const body = Buffer.concat([cipher.update(Buffer.from(`[\n${JSON.stringify(fixturePack, null, '\t')}\n]\n`, 'utf8')), cipher.final()]);
		return {
			format: 'fettle-encrypted-pack',
			version: 1,
			kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: salt.toString('base64') },
			cipher: { name: 'AES-GCM', iv: iv.toString('base64') },
			ciphertext: Buffer.concat([body, cipher.getAuthTag()]).toString('base64'),
		};
	})();
	const legacy = await decryptTeamBundle(legacyBlob, PASSPHRASE, subtle);
	check(legacy.questionPacks.length === 1 && legacy.questionPacks[0].id === 'gate-smoke-pack'
		&& !legacy.profileLayers.length,
		'a blob whose plaintext is a bare array of pack documents classifies as packs only');

	// ---- what the classifier refuses ----

	const classified = gate.classifyTeamBundle({
		format: 'fettle-team-bundle', version: 1, questionPacks: [], profileLayers: [fixtureProfile],
	});
	check(!classified.questionPacks.length && classified.profileLayers.length === 1,
		'a bundle of profile layers alone classifies without any pack documents');
	[
		['an empty array', []],
		['a bundle carrying neither kind', { format: 'fettle-team-bundle', version: 1, questionPacks: [], profileLayers: [] }],
		['a bundle version the page does not know', { format: 'fettle-team-bundle', version: 2, questionPacks: [fixturePack] }],
		['an object that is neither a bundle nor an array', { schema: 'fettle-question-pack' }],
	].forEach(([label, payload]) => {
		let refused = null;
		try { gate.classifyTeamBundle(payload); } catch (error) { refused = error; }
		check(!!refused && refused.message === 'unreadable-pack', `${label} is refused as unreadable`);
	});

	// ---- refusals ----

	let wrongPassphraseError = null;
	try { await decryptTeamBundle(fixtureBlob, 'not the passphrase', subtle); }
	catch (error) { wrongPassphraseError = error; }
	check(!!wrongPassphraseError && wrongPassphraseError.message === 'wrong-passphrase',
		'a wrong passphrase is refused rather than yielding anything');

	const tampered = JSON.parse(JSON.stringify(fixtureBlob));
	const bytes = Buffer.from(tampered.ciphertext, 'base64');
	bytes[Math.floor(bytes.length / 2)] ^= 0xff;
	tampered.ciphertext = bytes.toString('base64');
	let tamperedError = null;
	try { await decryptTeamBundle(tampered, PASSPHRASE, subtle); }
	catch (error) { tamperedError = error; }
	check(!!tamperedError && tamperedError.message === 'wrong-passphrase',
		'a tampered ciphertext is refused by the authentication tag');

	let unreadableError = null;
	try { await decryptTeamBundle({ format: 'something-else', version: 1 }, PASSPHRASE, subtle); }
	catch (error) { unreadableError = error; }
	check(!!unreadableError && unreadableError.message === 'unreadable-blob',
		'a blob in an unknown format is refused distinctly from a wrong passphrase');

	// The parameters are read from the blob, not hard-coded: a blob
	// re-encrypted at a stronger work factor still decrypts.
	const rekeyed = await (async () => {
		const salt = crypto.randomBytes(16);
		const iv = crypto.randomBytes(12);
		const key = crypto.pbkdf2Sync(Buffer.from(PASSPHRASE, 'utf8'), salt, 650000, 32, 'sha256');
		const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
		const body = Buffer.concat([cipher.update(Buffer.from(JSON.stringify([fixturePack]), 'utf8')), cipher.final()]);
		return {
			format: 'fettle-encrypted-pack',
			version: 1,
			kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 650000, salt: salt.toString('base64') },
			cipher: { name: 'AES-GCM', iv: iv.toString('base64') },
			ciphertext: Buffer.concat([body, cipher.getAuthTag()]).toString('base64'),
		};
	})();
	const rekeyedBundle = await decryptTeamBundle(rekeyed, PASSPHRASE, subtle);
	check(rekeyedBundle.questionPacks[0].id === 'gate-smoke-pack',
		'a blob encrypted at a different iteration count decrypts without a page change');

	// The blob states its own key derivation and anyone can edit it, so the
	// page refuses a work factor weaker than the tools write instead of
	// deriving a key that guessing would find faster.
	for (const [label, kdfChange] of [
		['a hash other than SHA-256', { hash: 'SHA-1' }],
		['an iteration count under 600,000', { iterations: 599999 }],
		['an iteration count that is not a whole number', { iterations: '600000' }],
	]) {
		const weakened = JSON.parse(JSON.stringify(fixtureBlob));
		Object.assign(weakened.kdf, kdfChange);
		let weakenedError = null;
		try { await decryptTeamBundle(weakened, PASSPHRASE, subtle); }
		catch (error) { weakenedError = error; }
		check(!!weakenedError && weakenedError.message === 'unreadable-blob',
			`a blob stating ${label} is refused as unreadable, not tried`, weakenedError ? weakenedError.message : 'opened');
	}

	// ---- the command's own refusals ----

	const invalidPath = path.join(workspace, 'invalid-pack.json');
	fs.writeFileSync(invalidPath, JSON.stringify({
		schema: 'fettle-question-pack',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'broken-pack',
		version: 1,
		operations: [{ op: 'remove', questionId: 'q-does-not-exist' }],
	}), 'utf8');
	const invalidOut = path.join(workspace, 'invalid.enc.json');
	const invalidRun = runTool([invalidPath, invalidOut], PASSPHRASE);
	check(invalidRun.code === 1 && /q-does-not-exist/.test(invalidRun.stderr),
		'an invalid pack is refused with the failing operation named', invalidRun.stderr);
	check(!fs.existsSync(invalidOut), 'a refused pack writes no blob');

	// A bundle is refused whole when either kind of document is invalid, so
	// a broken profile cannot ride along with a valid pack.
	const invalidProfilePath = path.join(workspace, 'invalid-profile.json');
	fs.writeFileSync(invalidProfilePath, JSON.stringify({
		schema: 'fettle-profile',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'broken-profile',
		values: { reportKit: 'no-such-report' },
	}), 'utf8');
	const invalidProfileOut = path.join(workspace, 'invalid-profile.enc.json');
	const invalidProfileRun = runTool([fixturePath, invalidProfilePath, invalidProfileOut], PASSPHRASE);
	check(invalidProfileRun.code === 1 && invalidProfileRun.stderr.includes('reportKit'),
		'an invalid profile document is refused with the failing value named', invalidProfileRun.stderr);
	check(!fs.existsSync(invalidProfileOut), 'a refused bundle writes no blob, valid pack and all');

	const strangerPath = path.join(workspace, 'stranger.json');
	fs.writeFileSync(strangerPath, JSON.stringify({ schema: 'something-else', id: 'stranger' }), 'utf8');
	const strangerOut = path.join(workspace, 'stranger.enc.json');
	const strangerRun = runTool([fixturePath, strangerPath, strangerOut], PASSPHRASE);
	check(strangerRun.code === 1 && /fettle-question-pack/.test(strangerRun.stderr)
		&& /fettle-profile/.test(strangerRun.stderr),
		'a document of neither kind is refused with both kinds named', strangerRun.stderr);
	check(!fs.existsSync(strangerOut), 'a document of neither kind writes no blob');

	const missingRun = runTool([fixturePath, path.join(workspace, 'not-here.json')], PASSPHRASE);
	check(missingRun.code === 1 && missingRun.stderr.includes('not-here.json'),
		'a mistyped document path is reported rather than taken as the output path', missingRun.stderr);

	const argvRun = runTool(['--passphrase=secret', fixturePath], PASSPHRASE);
	check(argvRun.code === 1 && /FETTLE_TEAM_PASSPHRASE/.test(argvRun.stderr),
		'the command refuses a passphrase given on the command line', argvRun.stderr);

	// The blob is public, so a short passphrase is refused before anything
	// is written, and the generator offers one long enough.
	const shortOut = path.join(workspace, 'short.enc.json');
	const shortRun = runTool([fixturePath, shortOut], 'nineteen characters');
	check(shortRun.code === 1 && !fs.existsSync(shortOut) && /--new-passphrase/.test(shortRun.stderr),
		'a passphrase under 20 characters is refused, writes no blob and names the generator', shortRun.stderr);
	const atFloorRun = runTool([fixturePath, path.join(workspace, 'at-floor.enc.json')], 'twenty characters ok');
	check(atFloorRun.code === 0, 'a passphrase of exactly 20 characters is accepted', atFloorRun.stderr);
	const generated = [runTool(['--new-passphrase'], undefined), runTool(['--new-passphrase'], undefined)];
	const GENERATED_SHAPE = /^[abcdefghijkmnpqrstuvwxyz23456789]{5}(?:-[abcdefghijkmnpqrstuvwxyz23456789]{5}){4}$/;
	check(generated.every(result => result.code === 0 && GENERATED_SHAPE.test(result.stdout.trim())),
		'the generator prints five hyphen-joined groups of five characters with no 0, o, 1 or l',
		generated.map(result => result.stdout.trim().replace(/[a-z2-9]/g, 'x')).join(' / '));
	check(generated[0].stdout !== generated[1].stdout, 'two generated passphrases differ');
	const PassphraseRules = require(path.join(ROOT, 'tools', 'passphrase-rules.js'));
	check(PassphraseRules.ALPHABET.length === 32 && new Set(PassphraseRules.ALPHABET).size === 32
		&& !/[0o1lI]/.test(PassphraseRules.ALPHABET),
		'the generator draws from 32 distinct characters, 5 bits each, none read as another');
	check(PassphraseRules.passphraseProblem('\u{1F511}'.repeat(10), 'tools/encrypt-team-pack.js') !== null,
		'the floor counts characters as typed, not UTF-16 code units');

	const noPassphrase = runTool([fixturePath, path.join(workspace, 'unused.enc.json')], undefined);
	check(noPassphrase.code === 1 && /FETTLE_TEAM_PASSPHRASE/.test(noPassphrase.stderr),
		'without a passphrase and without a terminal the command refuses instead of writing an unprotected blob');

	// ---- the published blob ----

	// The blob is published only where the deployment carries one; a tree
	// without it serves the neutral Workbench and no team gate.
	if (fs.existsSync(BLOB)) {
		const published = JSON.parse(fs.readFileSync(BLOB, 'utf8'));
		check(published.format === 'fettle-encrypted-pack' && published.version === 1,
			'team/pack.enc.json declares the format and version');
		check(published.kdf.name === 'PBKDF2' && published.kdf.hash === 'SHA-256'
			&& published.kdf.iterations === 600000
			&& Buffer.from(published.kdf.salt, 'base64').length === 16,
			'team/pack.enc.json declares the documented key derivation parameters');
		check(published.cipher.name === 'AES-GCM' && Buffer.from(published.cipher.iv, 'base64').length === 12,
			'team/pack.enc.json declares AES-GCM with a 12-byte initialisation vector');
	} else {
		console.log('  (no team/pack.enc.json in this tree – the published blob checks do not apply)');
	}

	// ---- the gate page ----

	check(/id="passphrase"/.test(gateMarkup) && /type="password"/.test(gateMarkup)
		&& /autocomplete="current-password"/.test(gateMarkup) && /for="passphrase"/.test(gateMarkup),
		'the gate page offers a labelled password field');
	check(/aria-live="polite"/.test(gateMarkup) && /role="status"/.test(gateMarkup),
		'the gate page announces its status through a live region');
	check(/storage\.setItem\('fettleQuestionPackDocuments'/.test(gateMarkup)
		&& /storage\.setItem\('fettleProfileLayerDocuments'/.test(gateMarkup)
		&& /seedTeamBundle\(bundle, sessionStorage\)/.test(gateMarkup),
		'the gate page seeds both kinds of decrypted document under the keys script.js reads');
	check(/location\.replace\('\.\.\/'\)/.test(gateMarkup),
		'the gate page hands over to the public Workbench');
	check(!/localStorage/.test(gateMarkup),
		'the gate page stores nothing beyond the session');
	check(!/passphrase[^\n]{0,40}(?:setItem|localStorage|cookie)/.test(gateMarkup),
		'the gate page never persists the passphrase');
	const externalReferences = Array.from(gateMarkup.matchAll(/(?:src|href)="([^"]+)"/g))
		.map(match => match[1])
		.filter(reference => /^[a-z]+:\/\//i.test(reference) || reference.startsWith('//'));
	check(!externalReferences.length, 'the gate page requests nothing off-origin', externalReferences.join(', '));
	check(/fetch\('pack\.enc\.json'/.test(gateMarkup),
		'the gate page fetches the blob from its own directory');

	// ---- what the gate hands over, through the page's own seed routine ----

	function fakeStorage(initial) {
		const store = Object.assign({}, initial || {});
		return {
			store,
			setItem(key, value) { store[key] = String(value); },
			removeItem(key) { delete store[key]; },
		};
	}

	const seededBoth = fakeStorage();
	gate.seedTeamBundle(bothKinds, seededBoth);
	check(JSON.parse(seededBoth.store.fettleQuestionPackDocuments || 'null')[0].id === 'gate-smoke-pack'
		&& JSON.parse(seededBoth.store.fettleProfileLayerDocuments || 'null')[0].id === 'gate-smoke-profile',
		'a bundle seeds the question pack key and the profile layer key');

	const seededLegacy = fakeStorage();
	gate.seedTeamBundle(legacy, seededLegacy);
	check(typeof seededLegacy.store.fettleQuestionPackDocuments === 'string'
		&& !('fettleProfileLayerDocuments' in seededLegacy.store),
		'a blob carrying pack documents alone seeds the question pack key only');

	const staleProfile = fakeStorage({ fettleProfileLayerDocuments: '[{"id":"from-an-earlier-unlock"}]' });
	gate.seedTeamBundle(legacy, staleProfile);
	check(!('fettleProfileLayerDocuments' in staleProfile.store),
		'unlocking with a packs-only blob clears a profile seeded by an earlier unlock');

	const staleSigned = fakeStorage({ fettleTeamBundleProvenance: '{"publisher":"example.org"}' });
	gate.seedTeamBundle(bothKinds, staleSigned);
	check(!('fettleTeamBundleProvenance' in staleSigned.store),
		'unlocking clears the provenance of a signed pack loaded earlier in the tab, so the export names no pack the tab no longer runs');

	// A signed pack loaded under Settings › Team seeds every key in
	// WorkbenchTeamPack.SEED_KEYS, so an unlock must clear each one its own
	// bundle does not carry; the packs-only blob carries question packs only.
	const signedPackKeys = Object.values(TeamPack.SEED_KEYS);
	const staleEverything = fakeStorage(Object.fromEntries(signedPackKeys.map(key => [key, '[{"from":"an earlier signed pack"}]'])));
	gate.seedTeamBundle(legacy, staleEverything);
	const leftBehind = signedPackKeys.filter(key => key !== 'fettleQuestionPackDocuments' && key in staleEverything.store);
	check(!leftBehind.length && !/earlier signed pack/.test(staleEverything.store.fettleQuestionPackDocuments || ''),
		'unlocking clears every session key a signed pack seeds that the bundle does not carry', leftBehind.join(', '));

	// ---- the script.js seam ----

	const appSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
	check(/const SEEDED_QUESTION_PACK_KEY = 'fettleQuestionPackDocuments';/.test(appSource),
		'script.js names the seeded question pack storage key');
	check(/window\.sessionStorage\.getItem\(storageKey\)/.test(appSource),
		'script.js reads the seeded documents from sessionStorage');
	const seam = /const questionPackDocuments = Array\.isArray\(window\.FettleQuestionPackDocuments\)\s*\n\s*\? window\.FettleQuestionPackDocuments\s*\n\s*: \(seededQuestionPacks\.documents \|\| \[\]\);/.test(appSource);
	check(seam, 'the window global takes precedence over the seeded documents');
	check(/!seededQuestionPacks\.ok\)\s*\n?\s*\? \{ ok: false, errors: seededQuestionPacks\.errors, packs: \[\] \}/.test(appSource),
		'a malformed seeded value composes as a refusal rather than an empty pack list');
	check(/const SEEDED_PROFILE_LAYER_KEY = 'fettleProfileLayerDocuments';/.test(appSource)
		&& /readSeededDocuments\(SEEDED_PROFILE_LAYER_KEY/.test(appSource),
		'the same seam reads seeded profile layer documents');

	// ---- the seam in the running Workbench ----
	// The regexes above pin the shape; these boot the real page the way the
	// gate hands over to it, so a seeded pack has to reach the interface.

	const boot = bootWorkbench({ session: { fettleQuestionPackDocuments: JSON.stringify([fixturePack]) } });
	check(!!boot.document.querySelector('[data-qid="q-p2-visible-labels"]'),
		'a seeded pack boots the Workbench');
	check((boot.document.getElementById('main-content') || boot.document.body).textContent
		.includes('Does every field carry a visible label in the house wording?'),
		'the seeded pack\'s wording is the wording the checklist renders');
	check(!shownAlert(boot.document), 'a seeded pack raises no start-up failure');
	boot.window.close();

	const overridden = bootWorkbench({
		session: { fettleQuestionPackDocuments: JSON.stringify([fixturePack]) },
		global: [Object.assign({}, fixturePack, {
			id: 'window-global-pack',
			operations: [{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does the page label every field visibly?' }],
		})],
	});
	const overriddenText = (overridden.document.getElementById('main-content') || overridden.document.body).textContent;
	check(overriddenText.includes('Does the page label every field visibly?')
		&& !overriddenText.includes('Does every field carry a visible label in the house wording?'),
		'the window global wins over the seeded documents at boot');
	overridden.window.close();

	const malformed = bootWorkbench({ session: { fettleQuestionPackDocuments: '{ not json' }, expectRefusal: true });
	const banner = shownAlert(malformed.document);
	check(!!banner && banner.textContent.includes(malformed.window.WorkbenchCopy.startup.invalidQuestionPacks),
		'a malformed seeded value blocks the boot with a visible explanation');
	check(!malformed.document.querySelector('[data-qid]'),
		'the refused boot renders no checklist rather than the standard question set');
	malformed.window.close();

	const notAnArray = bootWorkbench({ session: { fettleQuestionPackDocuments: '{"schema":"fettle-question-pack"}' }, expectRefusal: true });
	check(!!shownAlert(notAnArray.document),
		'a seeded value that is not a list of documents blocks the boot too');
	notAnArray.window.close();

	// The same seam carries profile layer documents, so a gated deployment
	// can seed its policy alongside its wording.
	// eslint-disable-next-line global-require
	const AuditQuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
	const seededProfile = bootWorkbench({
		session: {
			fettleProfileLayerDocuments: JSON.stringify([{
				schema: 'fettle-profile',
				schemaVersion: 1,
				layer: 'organisation',
				id: 'gate-smoke-profile',
				values: { alternativeFormatContactPolicy: AuditQuestionBank.NEUTRAL_CONTACT_METHOD_POLICY },
			}]),
		},
	});
	check(!shownAlert(seededProfile.document),
		'a seeded profile layer document boots the Workbench');
	const seededMethods = seededProfile.document.querySelector('#fs-details .contact-row .ct-method-options');
	// The group role cannot carry aria-required, so the policy shows in the
	// name the group is labelled by: an optional marker, no required one.
	const seededMethodsLabel = seededMethods && seededProfile.document.getElementById(seededMethods.getAttribute('aria-labelledby'));
	check(!!seededMethods && !seededMethods.hasAttribute('aria-required')
		&& !!seededMethodsLabel?.querySelector('.opt') && !seededMethodsLabel?.querySelector('.req'),
		'the seeded profile\'s contact policy reaches the running interface');
	seededProfile.window.close();

	// One unlock, the whole edition: the wording from the bundle's packs and
	// the report format from its profile layer, seeded exactly as the gate
	// page seeds them.
	const unlocked = bootWorkbench({ session: seededBoth.store });
	check(!shownAlert(unlocked.document),
		'a bundle seeded as the gate page seeds it boots the Workbench');
	check((unlocked.document.getElementById('main-content') || unlocked.document.body).textContent
		.includes('Does every field carry a visible label in the house wording?'),
		'the bundle\'s pack wording reaches the checklist');
	// With one format on offer the control is an <output> holding the id in
	// data-value; with two or more it is a select with one option selected.
	const reportKitControl = unlocked.document.getElementById('report-kit');
	const chosenKitId = !reportKitControl ? ''
		: reportKitControl.tagName === 'OUTPUT' ? reportKitControl.dataset.value
			: reportKitControl.querySelector('option[selected]')?.value;
	check(chosenKitId === 'twelve-area',
		'the bundle\'s profile layer starts the audit on the report format it names',
		reportKitControl ? reportKitControl.outerHTML : 'no report format control rendered');
	unlocked.window.close();

	// A profile layer may name a format the page supplies as a report kit
	// document; the audit then starts on that format. Without the document,
	// the format is unknown and the profile is refused.
	const inventedKitProfile = JSON.stringify([Object.assign({}, fixtureProfile, {
		values: { reportKit: INVENTED_KIT_ID },
	})]);
	const suppliedKit = bootWorkbench({ session: { fettleProfileLayerDocuments: inventedKitProfile }, inventedReportKit: true });
	const suppliedSelect = suppliedKit.document.getElementById('report-kit');
	const suppliedChoice = suppliedSelect && suppliedSelect.querySelector('option[selected]');
	check(!shownAlert(suppliedKit.document) && !!suppliedChoice && suppliedChoice.value === INVENTED_KIT_ID,
		'a profile layer naming a supplied report format starts the audit on that format',
		suppliedSelect ? suppliedSelect.innerHTML : 'no report format control rendered');
	suppliedKit.window.close();
	const unsuppliedKit = bootWorkbench({ session: { fettleProfileLayerDocuments: inventedKitProfile }, expectRefusal: true });
	const unsuppliedBanner = shownAlert(unsuppliedKit.document);
	check(!!unsuppliedBanner && unsuppliedBanner.textContent.includes(unsuppliedKit.window.WorkbenchCopy.startup.invalidProfile),
		'a profile layer naming a format the page does not supply blocks the boot with a visible explanation');
	unsuppliedKit.window.close();

	const malformedProfile = bootWorkbench({ session: { fettleProfileLayerDocuments: 'not json' }, expectRefusal: true });
	const profileBanner = shownAlert(malformedProfile.document);
	check(!!profileBanner && profileBanner.textContent.includes(malformedProfile.window.WorkbenchCopy.startup.invalidProfile),
		'a malformed seeded profile value blocks the boot with a visible explanation');
	malformedProfile.window.close();

	const plain = bootWorkbench({});
	check(!shownAlert(plain.document) && !!plain.document.querySelector('[data-qid]'),
		'with nothing seeded the public app still boots on the standard question set');
	plain.window.close();

	fs.rmSync(workspace, { recursive: true, force: true });
}

console.log('Hosted team edition: encrypted pack, gate page and boot seam');
run().then(() => {
	console.log(failures ? `\nFAILED (${failures})` : '\nAll team gate checks passed');
	process.exit(failures ? 1 : 0);
}).catch(error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
