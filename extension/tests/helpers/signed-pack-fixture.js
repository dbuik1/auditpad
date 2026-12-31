/* Invented signed organisation packs for the Scanner's smokes: a publisher
   key pair, its key file, and packs signed with it through the shared
   verifier's own signing function, so a fixture is signed exactly as the
   Workbench signs a real pack. Every name, domain and document is made up. */
'use strict';

const path = require('path');
const { webcrypto } = require('crypto');

const TeamBundle = require(path.join(__dirname, '..', '..', 'shared', 'workbench-team-bundle.js'));

const subtle = webcrypto.subtle;
const PUBLISHER = 'example.org';
const PACK_NAME = 'Example Organisation audit pack';
const REWORDED = 'Does every field carry a visible label in the house wording?';

function questionPack() {
	return {
		schema: 'fettle-question-pack',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'example-organisation',
		version: 1,
		operations: [{ op: 'reword', questionId: 'q-p2-visible-labels', text: REWORDED }],
	};
}

function aiOrganisation() {
	return {
		format: 'fettle-ai-organisation',
		version: 1,
		id: 'example-organisation',
		revision: 2,
		name: 'Example Organisation',
		service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
		models: { writing: 'example-writer', allowed: ['example-writer'] },
		offeredFeatures: ['recommendation-draft'],
	};
}

function bundleText(fields) {
	return `${JSON.stringify(Object.assign({
		format: 'fettle-team-bundle',
		version: 2,
		name: PACK_NAME,
		publisher: PUBLISHER,
		revision: 1,
		minFettleVersion: '0.1.0',
		questionPacks: [questionPack()],
	}, fields || {}), null, 2)}\n`;
}

/* A publisher: its key id, its key file and that file's text, and
   sign(fields), which resolves to a signed pack's text. */
async function publisher(domain) {
	const name = domain || PUBLISHER;
	const created = await TeamBundle.createSigningKey(subtle, name);
	if (!created.ok) throw new Error(`could not create a signing key: ${created.code}`);
	return {
		keyId: created.keyId,
		keyFile: created.keyFile,
		keyFileText: JSON.stringify(created.keyFile),
		async sign(fields) {
			const text = bundleText(Object.assign({ publisher: name }, fields || {}));
			const signed = await TeamBundle.signBundle(subtle, new TextEncoder().encode(text), created.signingKey);
			if (!signed.ok) throw new Error(`could not sign the fixture: ${signed.code} ${(signed.errors || []).join('; ')}`);
			return signed.text;
		},
	};
}

module.exports = { subtle, PUBLISHER, PACK_NAME, REWORDED, questionPack, aiOrganisation, bundleText, publisher };
