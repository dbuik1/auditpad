/* Focused smoke – a signed organisation pack opened for the Scanner, below
   the panel.

   why-test: security – a pack whose signature, key or layers fail must store
   nothing; a revision that does not rise must load with both revisions
   named; and managed policy must keep its precedence over the pack's AI
   settings.

   Proves:
   - the Scanner's verifier is the Workbench's, byte for byte;
   - a pack signed by the publisher's listed key opens, with its question
     packs and organisation AI settings in the record and a provenance
     record naming publisher, revision and key;
   - a changed byte, a revoked key, an unlisted key, a key file for another
     publisher and an unreachable key file are each refused;
   - a pack whose question pack does not compose against the Scanner's
     question set, or whose AI settings fail the shared validator, is
     refused whole, and one carrying neither layer is refused;
   - the most specific profile layer's assistive technologies are stored,
     with names Auditpad does not offer dropped rather than refusing the
     pack, and a list naming offered tools is enough for the Scanner;
   - a lower or equal revision from the same publisher loads and names the
     revision in use; a higher one, or one from another publisher, names
     none;
   - managed policy, accepted or refused, rules out the pack's AI settings;
     with no policy the pack's document goes through the same checks.

   Run: node extension/tests/smoke_organisation_pack.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const OrganisationPack = require(path.join(ROOT, 'shared', 'organisation-pack.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const fixture = require('./helpers/signed-pack-fixture.js');

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const fetchServing = text => async () => ({ ok: true, status: 200, text: async () => text });
const unreachable = async () => { throw new Error('offline'); };

(async function main() {
	console.log('Signed organisation packs in the Scanner');
	const { subtle } = fixture;

	check('the Scanner carries the Workbench verifier byte for byte (if this fails, run node tools/sync-mirrors.js)',
		fs.readFileSync(path.join(REPO, 'app', 'workbench-team-bundle.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'shared', 'workbench-team-bundle.js'), 'utf8'));

	const publisher = await fixture.publisher();
	const open = (text, extra) => OrganisationPack.openPack(text, Object.assign({ subtle, fetch: fetchServing(publisher.keyFileText), fettleVersion: '0.9.0' }, extra || {}));

	// ---- A good pack ----
	const goodText = await publisher.sign({ revision: 5, aiOrganisation: fixture.aiOrganisation() });
	const good = await open(goodText);
	check('a pack signed by the listed key opens', good.ok === true, JSON.stringify(good));
	check('its record names the pack, publisher, revision and key', good.ok
		&& good.record.name === fixture.PACK_NAME
		&& good.record.provenance.publisher === 'example.org'
		&& good.record.provenance.revision === 5
		&& good.record.provenance.keyId === publisher.keyId
		&& good.record.provenance.keyRoute === undefined);
	const fromFolder = await open(goodText, { source: 'folder' });
	check('the provenance source is file unless the caller names another allowed one, and folder when it does', good.ok && fromFolder.ok
		&& good.record.provenance.source === 'file' && fromFolder.record.provenance.source === 'folder'
		&& (await open(goodText, { source: 'elsewhere' })).record.provenance.source === 'file');
	check('its record carries the question pack and the AI settings', good.ok
		&& good.record.questionPacks.length === 1 && good.record.questionPacks[0].id === 'example-organisation'
		&& good.record.aiOrganisation && good.record.aiOrganisation.id === 'example-organisation');
	check('with nothing installed, no revision is replaced', good.ok && good.replacedRevision === 0);
	check('the stored record survives normalising unchanged',
		JSON.stringify(OrganisationPack.normaliseRecord(good.record)) === JSON.stringify(good.record));
	check('a file is told apart as signed, unsigned or neither',
		OrganisationPack.fileKind(JSON.parse(goodText)) === 'signed'
		&& OrganisationPack.fileKind(JSON.parse(fixture.bundleText())) === 'unsigned'
		&& OrganisationPack.fileKind(fixture.questionPack()) === '');

	const chosen = await open(goodText, { fetch: unreachable, keyFile: publisher.keyFileText, confirmCode: async () => true });
	check('a key file the person chose opens the pack and is recorded as chosen', chosen.ok && chosen.record.provenance.keyRoute === 'chosen');

	// ---- Refusals ----
	{
		const envelope = JSON.parse(goodText);
		const bytes = Buffer.from(envelope.bundle, 'base64');
		bytes[bytes.indexOf('Example'.charCodeAt(0))] = 'F'.charCodeAt(0);
		envelope.bundle = bytes.toString('base64');
		const tampered = await open(JSON.stringify(envelope));
		check('a changed byte is refused as tampered', !tampered.ok && tampered.code === 'tampered', tampered.code);
		const mismatch = await open(JSON.stringify(envelope), { fetch: unreachable, keyFile: publisher.keyFileText });
		check('checked against a chosen key file, the same pack is refused as a key file mismatch that offers another key file',
			!mismatch.ok && mismatch.code === 'chosen-key-mismatch' && OrganisationPack.offersKeyFile(mismatch) && !OrganisationPack.offersKeyFile(tampered), mismatch.code);
	}
	{
		const revokedFile = Object.assign({}, publisher.keyFile, { keys: publisher.keyFile.keys.map(key => Object.assign({}, key, { status: 'revoked' })) });
		const revoked = await open(goodText, { fetch: fetchServing(JSON.stringify(revokedFile)) });
		check('a revoked key is refused', !revoked.ok && revoked.code === 'key-revoked', revoked.code);
		const other = await fixture.publisher();
		const unlisted = await open(goodText, { fetch: fetchServing(other.keyFileText) });
		check('a key the key file does not list is refused', !unlisted.ok && unlisted.code === 'key-not-listed', unlisted.code);
		const chosenUnlisted = await open(goodText, { fetch: unreachable, keyFile: Object.assign({}, other.keyFile, { publisher: 'example.org' }) });
		check('a chosen key file that does not list the key offers another key file; the publisher\'s own does not',
			chosenUnlisted.code === 'key-not-listed' && OrganisationPack.offersKeyFile(chosenUnlisted) && !OrganisationPack.offersKeyFile(unlisted), chosenUnlisted.code);
		const elsewhere = await fixture.publisher('other.example.org');
		const otherFile = await open(goodText, { fetch: unreachable, keyFile: elsewhere.keyFileText });
		check('a key file for another publisher is refused', !otherFile.ok && otherFile.code === 'key-file-other-publisher', otherFile.code);
		const offline = await open(goodText, { fetch: unreachable });
		check('an unreachable key file is refused with its address',
			!offline.ok && offline.code === 'key-file-unreachable' && offline.url === 'https://example.org/.well-known/auditpad-keys.json', JSON.stringify(offline));
		check('the key file codes offer a chosen key file',
			['key-file-unreachable', 'key-file-invalid', 'key-file-other-publisher'].every(code => OrganisationPack.KEY_FILE_CODES.includes(code))
			&& !OrganisationPack.KEY_FILE_CODES.includes('tampered'));
	}
	{
		const badQuestions = await open(await publisher.sign({ questionPacks: [Object.assign(fixture.questionPack(), { operations: [{ op: 'reword', questionId: 'q-not-a-question', text: 'Is this a question that does not exist?' }] })] }));
		check('a question pack that does not compose is refused whole',
			!badQuestions.ok && badQuestions.code === 'invalid-bundle' && badQuestions.publisher === 'example.org'
			&& badQuestions.errors.length > 0 && badQuestions.errors.every(error => error.includes('q-not-a-question')), JSON.stringify(badQuestions));
		const keyed = Object.assign(fixture.aiOrganisation(), { apiKey: 'sk-invented-0000' });
		const badAi = await open(await publisher.sign({ aiOrganisation: keyed }));
		check('AI settings holding a key are refused whole',
			!badAi.ok && badAi.code === 'invalid-bundle' && badAi.errors.some(error => error.includes('apiKey')), JSON.stringify(badAi));
		const reportOnly = await open(await publisher.sign({ questionPacks: [], reportKits: [{ invented: true }] }));
		check('a pack with no questions and no AI settings is refused', !reportOnly.ok && reportOnly.code === 'nothing-for-scanner', JSON.stringify(reportOnly));
	}

	// ---- The profile's assistive technologies ----
	{
		const profile = (layer, tools) => ({ schema: 'fettle-profile', schemaVersion: 1, layer, id: `example-${layer}`, values: { assistiveTechnologies: tools } });
		const named = await open(await publisher.sign({ profileLayers: [
			profile('organisation', ['Dragon', 'Narrator', 'Betamax']),
			profile('jurisdiction', ['JAWS']),
		] }));
		check('the most specific profile layer\'s assistive technologies are stored, unknown names dropped, in the offered order',
			named.ok && JSON.stringify(named.record.assistiveTechnologies) === JSON.stringify(['Narrator', 'Dragon']), JSON.stringify(named.record && named.record.assistiveTechnologies));
		check('the stored list survives normalising unchanged',
			named.ok && JSON.stringify(OrganisationPack.normaliseRecord(named.record)) === JSON.stringify(named.record));
		check('a pack without profile layers stores an empty list',
			good.ok && Array.isArray(good.record.assistiveTechnologies) && good.record.assistiveTechnologies.length === 0);
		const toolsOnly = await open(await publisher.sign({ questionPacks: [], profileLayers: [profile('organisation', ['Dragon'])] }));
		check('a pack whose only layer for the Scanner is its assistive technologies opens',
			toolsOnly.ok && JSON.stringify(toolsOnly.record.assistiveTechnologies) === JSON.stringify(['Dragon']), JSON.stringify(toolsOnly));
		const unknownOnly = await open(await publisher.sign({ questionPacks: [], profileLayers: [profile('organisation', ['Betamax'])] }));
		check('a pack naming only tools Auditpad does not offer has nothing for the Scanner',
			!unknownOnly.ok && unknownOnly.code === 'nothing-for-scanner', JSON.stringify(unknownOnly));
		const stored = OrganisationPack.normaliseRecord(Object.assign({}, good.record, { assistiveTechnologies: ['Betamax', 'NVDA', 'NVDA'] }));
		check('a stored record keeps only offered names, once each',
			stored && JSON.stringify(stored.assistiveTechnologies) === JSON.stringify(['NVDA']), JSON.stringify(stored && stored.assistiveTechnologies));
	}

	// ---- Revisions ----
	{
		const installed = good.record;
		const lower = await open(await publisher.sign({ revision: 3 }), { installed });
		check('a lower revision loads and names the revision in use', lower.ok && lower.replacedRevision === 5, JSON.stringify(lower.replacedRevision));
		const equal = await open(await publisher.sign({ revision: 5 }), { installed });
		check('an equal revision loads and names the revision in use', equal.ok && equal.replacedRevision === 5);
		const higher = await open(await publisher.sign({ revision: 6 }), { installed });
		check('a higher revision names none', higher.ok && higher.replacedRevision === 0);
		const other = await fixture.publisher('other.example.org');
		const otherPack = await OrganisationPack.openPack(await other.sign({ revision: 1 }), { subtle, fetch: fetchServing(other.keyFileText), fettleVersion: '0.9.0', installed });
		check('another publisher\'s revision is not compared', otherPack.ok && otherPack.replacedRevision === 0);
		check('a stored record that is not one compares with nothing', OrganisationPack.replacedRevision({ name: 'x' }, lower.provenance) === 0);
	}

	// ---- Precedence of managed policy over the pack's AI settings ----
	{
		const packDocument = fixture.aiOrganisation();
		const policyDocument = Object.assign(fixture.aiOrganisation(), { id: 'example-policy', name: 'Example policy', revision: 9 });
		const managed = ScannerAiScanner.organisationFromManaged({ [ScannerAiScanner.MANAGED_POLICY_NAME]: JSON.stringify(policyDocument) }, null);
		const fromPolicy = ScannerAiScanner.organisationInForce(managed, packDocument, null);
		check('accepted managed policy wins over the pack', fromPolicy.ok && fromPolicy.source === 'policy' && fromPolicy.document.id === 'example-policy');
		const refusedPolicy = ScannerAiScanner.organisationFromManaged({ [ScannerAiScanner.MANAGED_POLICY_NAME]: '{not json' }, null);
		const stillPolicy = ScannerAiScanner.organisationInForce(refusedPolicy, packDocument, null);
		check('a refused managed policy still rules out the pack and is named', stillPolicy.present && !stillPolicy.ok && stillPolicy.source === 'policy' && stillPolicy.errors.length > 0);
		const absent = ScannerAiScanner.organisationFromManaged({}, null);
		const fromPack = ScannerAiScanner.organisationInForce(absent, packDocument, null);
		check('with no policy the pack\'s settings are in force', fromPack.ok && fromPack.source === 'pack' && fromPack.document.id === 'example-organisation');
		const keyedPack = ScannerAiScanner.organisationInForce(absent, Object.assign(fixture.aiOrganisation(), { apiKey: 'sk-invented-0000' }), null);
		check('the pack\'s settings pass the policy\'s own checks', keyedPack.present && !keyedPack.ok && keyedPack.source === 'pack');
		const neither = ScannerAiScanner.organisationInForce(absent, null, null);
		check('with neither, nothing is in force', !neither.present && !neither.ok && neither.source === '');
	}

	if (failures) {
		console.error(`\n${failures} organisation pack check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll organisation pack checks passed.');
	process.exit(0);
})();
