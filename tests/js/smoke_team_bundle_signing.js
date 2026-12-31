/* Focused smoke – signed organisation packs: signing, verifying and the
   refusals, in workbench-team-bundle.js, and the dialog module's messages
   and checks in workbench-team-pack.js.

   Proves, with Node's own WebCrypto Ed25519:
   - a pack signed with a fresh key verifies against the publisher's key
     file, whether fetched or chosen by hand, and its digest is the SHA-256
     of the pack file's bytes as stored – whitespace, key order and all;
   - a one-byte change to the signed bytes is refused, and the message
     names the remedy;
   - a revoked key, a key the file does not list, a key file for another
     publisher, a key file whose stated id is not its key's, an unreachable
     key file and a pack naming another publisher are each refused with
     their own remedy;
   - a pack made for a newer Auditpad is refused, naming the version it needs,
     and so is a pack naming any minimum where Auditpad's own version does
     not parse;
   - the signing key's private half never appears in the signed pack or the
     key file, and a signed pack carries the bundle file's bytes unchanged;
   - the provenance record holds exactly its six fields: publisher,
     revision, digest, key id, source and import time;
   - loading seeds the session keys and the provenance record and clears
     a kind the pack does not carry. A refusal can record verified key
     history and leaves the installed pack in place.

   Run: node tests/js/smoke_team_bundle_signing.js */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');
const { webcrypto, createHash } = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

const subtle = webcrypto.subtle;
let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

const PUBLISHER = 'example.org';
const questionPack = {
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation',
	version: 1,
	operations: [
		{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' },
	],
};
const profileLayer = {
	schema: 'fettle-profile',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation',
	values: { accessibilityStatementReviewMonths: 6 },
};

function bundleText(overrides) {
	const bundle = Object.assign({
		format: 'fettle-team-bundle',
		version: 2,
		name: 'Example Organisation audit pack',
		publisher: PUBLISHER,
		revision: 3,
		minFettleVersion: '0.9.0',
		questionPacks: [questionPack],
		profileLayers: [profileLayer],
	}, overrides || {});
	// Tabs, a trailing space and a final newline: a spelling no
	// JSON.stringify call would produce, so a re-serialising signer could
	// not reproduce these bytes.
	return `${JSON.stringify(bundle, null, '\t').replace('"revision"', '"revision" ')}\n`;
}

const encoder = new TextEncoder();
const sha256 = bytes => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const fetchFrom = files => async url => {
	if (!Object.prototype.hasOwnProperty.call(files, url)) return { ok: false, status: 404, text: async () => '' };
	return { ok: true, status: 200, text: async () => files[url] };
};

(async () => {
	console.log('Signed organisation packs');

	// ---- keys ----
	const created = await TeamBundle.createSigningKey(subtle, PUBLISHER, () => new Date('2026-10-27T09:00:00Z'));
	check('a signing key is created for a web domain', created.ok && /^[0-9a-f]{16}$/.test(created.keyId));
	check('a signing key is refused for anything but a lower-case web domain',
		!(await TeamBundle.createSigningKey(subtle, 'https://example.org/')).ok
		&& !(await TeamBundle.createSigningKey(subtle, 'Example.org')).ok);
	const signingKeyText = JSON.stringify(created.signingKey, null, '\t');
	const keyFileText = JSON.stringify(created.keyFile, null, '\t');
	const privateKey = created.signingKey.privateKey;
	check('the key file to publish carries the public key and never the private one',
		created.keyFile.format === 'fettle-publisher-keys' && created.keyFile.keys.length === 1
		&& created.keyFile.keys[0].status === 'current' && !keyFileText.includes(privateKey)
		&& !('privateKey' in created.keyFile.keys[0]));
	check('the key id is the first 16 hexadecimal characters of the public key\'s SHA-256',
		created.keyId === sha256(TeamBundle.decodeBase64(created.signingKey.publicKey)).slice(0, 16));
	check('a key file rebuilt from the signing key matches the one created with it',
		JSON.stringify(TeamBundle.keyFileForSigningKey(created.signingKey, '2026-10-27')) === JSON.stringify(created.keyFile));

	// ---- signing ----
	const text = bundleText();
	const bytes = encoder.encode(text);
	const signed = await TeamBundle.signBundle(subtle, bytes, signingKeyText);
	check('a valid pack signs', signed.ok, JSON.stringify(signed));
	const envelope = signed.envelope;
	check('the signed pack carries the bundle file\'s bytes unchanged, base64-encoded',
		Buffer.from(envelope.bundle, 'base64').toString('utf8') === text);
	check('the signed pack names the publisher, the key id and Ed25519, and nothing more',
		envelope.format === 'fettle-signed-bundle' && envelope.version === 1 && envelope.publisher === PUBLISHER
		&& envelope.keyId === created.keyId && envelope.algorithm === 'Ed25519'
		&& Object.keys(envelope).sort().join(',') === 'algorithm,bundle,format,keyId,publisher,signature,version');
	check('the private key never reaches the signed pack', !signed.text.includes(privateKey)
		&& !signed.text.includes('privateKey'));
	check('the signature is over the stored bytes, not a re-serialised copy',
		await subtle.verify({ name: 'Ed25519' },
			await subtle.importKey('raw', TeamBundle.decodeBase64(created.signingKey.publicKey), { name: 'Ed25519' }, false, ['verify']),
			TeamBundle.decodeBase64(envelope.signature), bytes)
		&& JSON.stringify(JSON.parse(text)) !== text);
	check('a signed pack is not signed again', (await TeamBundle.signBundle(subtle, encoder.encode(signed.text), signingKeyText)).code === 'already-signed');
	const otherKey = await TeamBundle.createSigningKey(subtle, 'next.example.com');
	const wrongKey = await TeamBundle.signBundle(subtle, bytes, JSON.stringify(otherKey.signingKey));
	check('a pack is not signed with another publisher\'s key, and the message names both',
		wrongKey.code === 'publisher-mismatch'
		&& TeamPack.signFailureMessage(wrongKey).includes('next.example.com') && TeamPack.signFailureMessage(wrongKey).includes(PUBLISHER));
	check('a signing key and a key file are read from a file\'s bytes as well as from text',
		(await TeamBundle.readSigningKey(subtle, encoder.encode(signingKeyText))).ok
		&& (await TeamBundle.readKeyFile(subtle, encoder.encode(keyFileText))).ok
		&& (await TeamBundle.signBundle(subtle, bytes, encoder.encode(signingKeyText))).ok);
	check('a file that is not a signing key is refused with what to choose',
		(await TeamBundle.signBundle(subtle, bytes, keyFileText)).code === 'not-signing-key'
		&& TeamPack.signFailureMessage({ code: 'not-signing-key' }) === TeamPack.COPY.notSigningKey);
	const unknownField = await TeamBundle.signBundle(subtle, encoder.encode(bundleText({ colour: 'red' })), signingKeyText);
	check('a pack with a field the format does not have is refused, naming it',
		unknownField.code === 'invalid-bundle' && unknownField.errors.some(error => /colour/.test(error))
		&& TeamPack.signFailureMessage(unknownField) === TeamPack.COPY.invalidBundle(unknownField.errors.join('; ')));
	check('a pack with no publisher, revision or minimum Auditpad version is refused',
		(await TeamBundle.signBundle(subtle, encoder.encode(bundleText({ publisher: 'https://example.org' })), signingKeyText)).code === 'invalid-bundle'
		&& (await TeamBundle.signBundle(subtle, encoder.encode(bundleText({ revision: 0 })), signingKeyText)).code === 'invalid-bundle'
		&& (await TeamBundle.signBundle(subtle, encoder.encode(bundleText({ minFettleVersion: 'latest' })), signingKeyText)).code === 'invalid-bundle');

	// ---- verifying ----
	const url = TeamBundle.keyFileUrl(PUBLISHER);
	check('the key file lives at /.well-known/auditpad-keys.json under the publisher\'s domain',
		url === 'https://example.org/.well-known/auditpad-keys.json');
	const requests = [];
	const fetcher = async (requested, init) => { requests.push({ requested, init }); return fetchFrom({ [url]: keyFileText })(requested); };
	const opened = await TeamBundle.openSignedPack(signed.text, {
		subtle, fetch: fetcher, fettleVersion: '0.9.0', source: 'file', now: () => new Date('2026-10-27T10:00:00Z'),
	});
	check('a signed pack verifies against the publisher\'s key file', opened.ok && opened.keyRoute === 'publisher', JSON.stringify(opened));
	check('the key file is fetched once, without credentials or referrer',
		requests.length === 1 && requests[0].init.credentials === 'omit' && requests[0].init.referrerPolicy === 'no-referrer');
	check('the provenance record holds exactly publisher, revision, digest, key id, source and import time',
		opened.ok && Object.keys(opened.provenance).join(',') === 'publisher,revision,sha256,keyId,source,importedAt'
		&& opened.provenance.publisher === PUBLISHER && opened.provenance.revision === 3
		&& opened.provenance.keyId === created.keyId && opened.provenance.source === 'file'
		&& opened.provenance.importedAt === '2026-10-27T10:00:00.000Z');
	check('the digest is the SHA-256 of the pack file\'s bytes as stored',
		opened.ok && opened.provenance.sha256 === sha256(bytes) && opened.provenance.sha256 === signed.sha256);
	check('the provenance record survives its own check unchanged',
		JSON.stringify(TeamBundle.normaliseProvenance(Object.assign({ name: 'dropped' }, opened.provenance))) === JSON.stringify(opened.provenance));

	const chosen = await TeamBundle.openSignedPack(signed.text, { subtle, keyFile: keyFileText, fettleVersion: '0.9.0' });
	check('a key file the publisher hands over verifies the same pack with nothing fetched', chosen.ok && chosen.keyRoute === 'chosen');

	// One byte of the stored pack changed, the signature kept.
	const flipped = Buffer.from(bytes);
	const at = text.indexOf('house wording');
	flipped[at] = 'H'.charCodeAt(0);
	const tamperedText = JSON.stringify(Object.assign({}, envelope, { bundle: flipped.toString('base64') }), null, '\t');
	const tampered = await TeamBundle.openSignedPack(tamperedText, { subtle, fetch: fetcher, fettleVersion: '0.9.0' });
	check('a one-byte change is refused', tampered.code === 'tampered');
	check('the refusal names the remedy: a fresh copy',
		TeamPack.loadFailureMessage(tampered) === TeamPack.COPY.tampered,
		TeamPack.loadFailureMessage(tampered));
	// The same pack checked against a key file the person chose: that file
	// may simply be the wrong one, so the refusal must not claim the
	// publisher signed it, and it offers the key file again.
	const chosenMismatch = await TeamBundle.openSignedPack(tamperedText, { subtle, keyFile: keyFileText, fettleVersion: '0.9.0' });
	const chosenMismatchMessage = TeamPack.loadFailureMessage(chosenMismatch);
	check('a chosen key file that does not verify the pack is refused as a key file mismatch, not as a changed pack',
		chosenMismatch.code === 'chosen-key-mismatch' && !/changed since/.test(chosenMismatchMessage)
		&& chosenMismatchMessage === TeamPack.COPY.chosenKeyMismatch(PUBLISHER), `${chosenMismatch.code}: ${chosenMismatchMessage}`);
	const signatureFlipped = Buffer.from(envelope.signature, 'base64');
	signatureFlipped[0] ^= 1;
	check('a one-byte change to the signature is refused the same way',
		(await TeamBundle.openSignedPack(JSON.stringify(Object.assign({}, envelope, { signature: signatureFlipped.toString('base64') })), { subtle, fetch: fetcher, fettleVersion: '0.9.0' })).code === 'tampered');

	const revokedFile = JSON.parse(keyFileText);
	revokedFile.keys[0].status = 'revoked';
	const revoked = await TeamBundle.openSignedPack(signed.text, { subtle, keyFile: JSON.stringify(revokedFile), fettleVersion: '0.9.0' });
	check('a pack signed with a revoked key is refused, with the remedy',
		revoked.code === 'key-revoked' && TeamPack.loadFailureMessage(revoked) === TeamPack.COPY.suppliedKeyRevoked(PUBLISHER));
	const notListed = await TeamBundle.openSignedPack(signed.text, {
		subtle, keyFile: JSON.stringify(Object.assign({}, otherKey.keyFile, { publisher: PUBLISHER })), fettleVersion: '0.9.0',
	});
	check('a pack signed with a key the file does not list is refused, with the remedy',
		notListed.code === 'key-not-listed' && TeamPack.loadFailureMessage(notListed) === TeamPack.COPY.chosenKeyMismatch(PUBLISHER),
		TeamPack.loadFailureMessage(notListed));
	const otherPublisher = await TeamBundle.openSignedPack(signed.text, { subtle, keyFile: JSON.stringify(otherKey.keyFile), fettleVersion: '0.9.0' });
	check('a key file for another publisher is refused, naming the one to choose',
		otherPublisher.code === 'key-file-other-publisher'
		&& TeamPack.loadFailureMessage(otherPublisher) === TeamPack.COPY.keyFileOtherPublisher(PUBLISHER, 'next.example.com'));
	const mislabelled = JSON.parse(keyFileText);
	mislabelled.keys[0].keyId = '0000000000000000';
	const badId = await TeamBundle.openSignedPack(signed.text, { subtle, keyFile: JSON.stringify(mislabelled), fettleVersion: '0.9.0' });
	check('a key file whose stated key id is not its key\'s is refused',
		badId.code === 'key-file-invalid' && badId.errors.some(error => /\.keyId\b/.test(error))
		&& TeamPack.loadFailureMessage(badId) === TeamPack.COPY.suppliedKeyInvalid(PUBLISHER, badId.errors.join('; ')));
	const unreachable = await TeamBundle.openSignedPack(signed.text, { subtle, fetch: fetchFrom({}), fettleVersion: '0.9.0' });
	check('an unreachable key file is refused, naming its address and the way on',
		unreachable.code === 'key-file-unreachable' && unreachable.url === url
		&& TeamPack.loadFailureMessage(unreachable).includes(url)
		&& TeamPack.loadFailureMessage(unreachable) === TeamPack.COPY.keyFileUnreachable(url, TeamPack.COPY.load));
	const thrown = await TeamBundle.openSignedPack(signed.text, { subtle, fetch: async () => { throw new TypeError('Failed to fetch'); }, fettleVersion: '0.9.0' });
	check('a network failure reads as an unreachable key file', thrown.code === 'key-file-unreachable');

	// A pack whose envelope names one publisher and whose bundle names another.
	const orgKey = await TeamBundle.createSigningKey(subtle, 'next.example.com');
	const orgBundleBytes = encoder.encode(bundleText());
	const orgSignature = await subtle.sign({ name: 'Ed25519' },
		await subtle.importKey('pkcs8', TeamBundle.decodeBase64(orgKey.signingKey.privateKey), { name: 'Ed25519' }, false, ['sign']), orgBundleBytes);
	const crossed = await TeamBundle.openSignedPack(JSON.stringify({
		format: 'fettle-signed-bundle', version: 1, publisher: 'next.example.com', keyId: orgKey.keyId, algorithm: 'Ed25519',
		signature: Buffer.from(orgSignature).toString('base64'), bundle: Buffer.from(orgBundleBytes).toString('base64'),
	}), { subtle, keyFile: JSON.stringify(orgKey.keyFile), fettleVersion: '0.9.0' });
	check('a pack naming a publisher other than the one that signed it is refused',
		crossed.code === 'publisher-mismatch' && TeamPack.loadFailureMessage(crossed) === TeamPack.COPY.publisherMismatch('next.example.com', PUBLISHER));

	check('an unsigned pack is refused with the way to sign it',
		(await TeamBundle.openSignedPack(text, { subtle, keyFile: keyFileText })).code === 'unsigned'
		&& TeamPack.loadFailureMessage({ code: 'unsigned' }) === TeamPack.COPY.unsigned);
	check('a file that is not a pack at all is refused with what to choose',
		(await TeamBundle.openSignedPack('{"schema":"fettle-workbench-audit"}', { subtle, keyFile: keyFileText })).code === 'not-signed-pack'
		&& TeamPack.loadFailureMessage({ code: 'not-signed-pack' }) === TeamPack.COPY.notSignedPack);
	check('a browser without WebCrypto is told to update', (await TeamBundle.openSignedPack(signed.text, {})).code === 'unsupported'
		&& TeamPack.loadFailureMessage({ code: 'unsupported' }) === TeamPack.COPY.unsupported);

	// ---- the version a pack needs ----
	const newer = await TeamBundle.signBundle(subtle, encoder.encode(bundleText({ minFettleVersion: '0.12.0' })), signingKeyText);
	const tooOld = await TeamBundle.openSignedPack(newer.text, { subtle, keyFile: keyFileText, fettleVersion: '0.9.0' });
	check('an Auditpad older than the pack\'s minimum version refuses it', tooOld.code === 'needs-newer-fettle' && tooOld.needs === '0.12.0' && tooOld.running === '0.9.0');
	check('the refusal names the version it needs and the way on',
		TeamPack.loadFailureMessage(tooOld) === TeamPack.COPY.needsNewerFettle('0.12.0', '0.9.0')
		&& TeamPack.loadFailureMessage(tooOld).includes('0.12.0') && TeamPack.loadFailureMessage(tooOld).includes('0.9.0'),
		TeamPack.loadFailureMessage(tooOld));
	check('versions compare by number, not as text', TeamBundle.compareVersions('0.10.0', '0.9.0') > 0 && TeamBundle.compareVersions('0.9.0', '0.9.0') === 0);
	check('the same pack opens in an Auditpad that is new enough',
		(await TeamBundle.openSignedPack(newer.text, { subtle, keyFile: keyFileText, fettleVersion: '0.12.0' })).ok);
	// An Auditpad whose own version does not parse cannot show it meets the
	// pack's minimum.
	const unknownRunning = await Promise.all(['', undefined, 'dev', '0.9'].map(running =>
		TeamBundle.openSignedPack(newer.text, { subtle, keyFile: keyFileText, fettleVersion: running })));
	check('an Auditpad whose own version does not parse refuses a pack that names a minimum version',
		unknownRunning.every(outcome => !outcome.ok && outcome.code === 'fettle-version-unknown' && outcome.needs === '0.12.0'),
		JSON.stringify(unknownRunning.map(outcome => outcome.code || 'loaded')));
	check('and the refusal is the catalogue\'s, naming the version the pack needs',
		TeamPack.loadFailureMessage(unknownRunning[0]) === WorkbenchCopy.teamPack.fettleVersionUnknown('0.12.0', TeamPack.COPY.load),
		TeamPack.loadFailureMessage(unknownRunning[0]));

	// ---- loading into the session ----
	const view = { WorkbenchQuestionPack, WorkbenchProfile };
	const storage = (() => {
		const store = { fettleAiStyleDocuments: '[{"from":"an earlier pack"}]', fettleReportKitDocuments: '[{"from":"an earlier pack"}]' };
		return { store, getItem: key => (key in store ? store[key] : null), setItem: (key, value) => { store[key] = String(value); }, removeItem: key => { delete store[key]; } };
	})();
	const loaded = await TeamPack.loadSignedPack(encoder.encode(signed.text), { subtle, keyFile: keyFileText, fettleVersion: '0.9.0', source: 'file', view, storage, confirmCode: async () => true });
	check('a verified pack loads', loaded.ok, JSON.stringify(loaded));
	check('loading seeds the question pack and profile keys with the pack\'s documents',
		JSON.parse(storage.store.fettleQuestionPackDocuments)[0].id === 'example-organisation'
		&& JSON.parse(storage.store.fettleProfileLayerDocuments)[0].values.accessibilityStatementReviewMonths === 6);
	check('loading clears a kind the pack does not carry, so an earlier pack leaves nothing behind',
		!('fettleAiStyleDocuments' in storage.store) && !('fettleReportKitDocuments' in storage.store));
	const stored = JSON.parse(storage.store.fettleTeamBundleProvenance);
	check('loading stores the provenance record with the pack\'s name for the dialog line',
		stored.name === 'Example Organisation audit pack' && stored.sha256 === sha256(bytes)
		&& TeamPack.storedProvenance(storage).record.revision === 3);

	const expected = { ...storage.store };
	const keyStore = require(path.join(ROOT, 'app', 'workbench-pack-trust.js')).KEYS_STORE;
	const history = JSON.parse(expected[keyStore]);
	history[PUBLISHER].siteSeen = true;
	history[PUBLISHER].lastListed = '2026-12-03';
	expected[keyStore] = JSON.stringify(history);
	const tamperedLoad = await TeamPack.loadSignedPack(encoder.encode(tamperedText), {
		subtle, fetch: fetcher, fettleVersion: '0.9.0', view, storage, now: () => new Date('2026-12-03T12:00:00Z'),
	});
	const invalidLayer = await TeamBundle.signBundle(subtle, encoder.encode(bundleText({
		questionPacks: [Object.assign({}, questionPack, { operations: [{ op: 'remove', questionId: 'q-not-a-question' }] })],
	})), signingKeyText);
	const refusedLayer = await TeamPack.loadSignedPack(encoder.encode(invalidLayer.text), { subtle, keyFile: keyFileText, fettleVersion: '0.9.0', view, storage });
	check('a signed pack whose question pack does not compose is refused, naming the problem and the remedy',
		refusedLayer.code === 'invalid-bundle' && refusedLayer.errors.some(error => /q-not-a-question/.test(error))
		&& TeamPack.loadFailureMessage(refusedLayer) === TeamPack.COPY.invalidPack(PUBLISHER, refusedLayer.errors.join('; ')));
	check('refused packs leave the session intact apart from the publisher’s verified key history',
		tamperedLoad.code === 'tampered' && JSON.stringify(storage.store) === JSON.stringify(expected));
	const unsignable = await TeamPack.signPackFile(view, subtle, encoder.encode(bundleText({
		questionPacks: [Object.assign({}, questionPack, { operations: [{ op: 'remove', questionId: 'q-not-a-question' }] })],
	})), signingKeyText);
	check('the dialog refuses to sign a pack whose documents do not pass the Workbench\'s own checks',
		unsignable.code === 'invalid-bundle' && unsignable.errors.some(error => /q-not-a-question/.test(error)));

	// ---- copy ----
	const messages = ['unsupported', 'unsigned', 'unsupported-signature', 'tampered', 'key-file-unreachable', 'key-file-invalid',
		'key-file-other-publisher', 'key-not-listed', 'key-revoked', 'needs-newer-fettle', 'invalid-bundle', 'not-bundle',
		'publisher-mismatch', 'template', 'not-signed-pack']
		.map(code => TeamPack.loadFailureMessage({ code, publisher: PUBLISHER, url, needs: '1.0.0', running: '0.9.0', keyPublisher: 'next.example.com', bundlePublisher: 'next.example.com', errors: ['one problem'] }));
	// Each refusal carries a sentence that starts with the action that gets
	// the person past it.
	const namesRemedy = message => /(^|[.:] )(Update|Ask|Choose|Check)\b.*\.$/.test(message);
	check('every load refusal names what to do next',
		messages.every(namesRemedy), messages.filter(message => !namesRemedy(message)).join(' | '));
	check('no refusal explains the design to the user',
		!messages.some(message => /\bbecause\b|\bso that\b|\bnever silently\b|!/i.test(message)));

	console.log(failures ? `\n${failures} signed pack check(s) failed` : '\nAll signed pack checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
