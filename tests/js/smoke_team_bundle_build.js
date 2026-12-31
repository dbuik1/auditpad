/* Focused smoke – building an unsigned organisation pack from separate
   documents.
   why-test: logic – sorting chosen documents into a fettle-team-bundle and
   validating it is format logic the sign flow depends on.

   Proves, against the fettle-team-bundle version 2 format
   (workbench-team-bundle.js, docs/PROFILES.md "Signed organisation packs"):
   - a question pack, an organisation AI settings document and a report kit
     land in questionPacks, aiOrganisation and reportKits, beside format,
     version, name, publisher, revision and minFettleVersion, and nothing
     else; a typed revision becomes a whole number;
   - the pack's own fields are refused with the format's messages: an empty
     name, a publisher that is not a lower-case domain, a revision below 1
     or not a whole number, and a pack with no documents;
   - a second AI settings document, a file that is not JSON, a file not
     saved as UTF-8 and a JSON file of another kind are each refused,
     naming the file;
   - a layer document the Workbench's validators refuse stops the build;
   - the built text is accepted for signing, and the signed pack opens to
     the same bundle.

   Making a pack on the Team page is driven in tests/js/smoke_pack_maker.js.

   Run: node tests/js/smoke_team_bundle_build.js   (requires jsdom) */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');
const { webcrypto } = require('crypto');
const { engineWindow } = require('./helpers/word-engine');
const { inventedReportKitDocument } = require('./helpers/invented-report-kit');

const ROOT = path.join(__dirname, '..', '..');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const FettleReportContent = require(path.join(ROOT, 'app', 'report-content-contract.js'));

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
	version: 2,
	operations: [
		{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' },
	],
};
const aiSettings = {
	format: 'fettle-ai-organisation',
	version: 1,
	id: 'example-organisation',
	revision: 1,
	name: 'Example Organisation',
	service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
	offeredFeatures: [],
};
const reportKit = inventedReportKitDocument();
const json = value => JSON.stringify(value, null, 2);
const DOCUMENTS = [
	{ fileName: 'questions.json', text: json(questionPack) },
	{ fileName: 'ai-settings.json', text: json(aiSettings) },
	{ fileName: 'report-kit.json', text: json(reportKit) },
];
const FIELDS = { name: 'Example Organisation audit pack', publisher: PUBLISHER, revision: '4', minFettleVersion: '0.9.0' };
// A question pack saved as Latin-1, as an older editor writes "Café": the é
// is the single byte 0xE9, which is not UTF-8.
const LATIN1_PACK = Uint8Array.from(Buffer.from(JSON.stringify(Object.assign({}, questionPack, {
	operations: [{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does the Café page label every field?' }],
})), 'latin1'));

const pageView = () => engineWindow({ WorkbenchGenerate, WorkbenchQuestionPack, WorkbenchProfile, WorkbenchAiStyle, FettleReportContent });

async function logic() {
	console.log('Building a pack from separate documents');
	const built = TeamBundle.assembleBundle(Object.assign({ documents: DOCUMENTS }, FIELDS));
	check('the three documents and the pack fields assemble', built.ok, built.errors && built.errors.join('; '));
	if (!built.ok) return null;
	check('the pack holds exactly the format fields and the three documents, in their fields',
		JSON.stringify(Object.keys(built.bundle)) === JSON.stringify(['format', 'version', 'name', 'publisher', 'revision', 'minFettleVersion', 'questionPacks', 'reportKits', 'aiOrganisation']),
		Object.keys(built.bundle).join(','));
	check('it is a fettle-team-bundle at version 2 with the typed revision as a whole number',
		built.bundle.format === 'fettle-team-bundle' && built.bundle.version === 2 && built.bundle.revision === 4
		&& built.bundle.name === 'Example Organisation audit pack' && built.bundle.publisher === PUBLISHER && built.bundle.minFettleVersion === '0.9.0');
	check('each document goes in unchanged',
		JSON.stringify(built.bundle.questionPacks) === JSON.stringify([questionPack])
		&& JSON.stringify(built.bundle.aiOrganisation) === JSON.stringify(aiSettings)
		&& JSON.stringify(built.bundle.reportKits) === JSON.stringify([reportKit]));
	check('the file text parses back to the pack and ends with a newline',
		built.text.endsWith('\n') && JSON.stringify(JSON.parse(built.text)) === JSON.stringify(built.bundle));

	const refused = (changes, documents) => TeamBundle.assembleBundle(Object.assign({}, FIELDS, changes, { documents: documents || DOCUMENTS }));
	const errorsOf = result => (result.ok ? [] : result.errors);
	// Each field refusal opens with the name of the field it refuses.
	const refusesField = (errors, field) => errors.some(error => error.startsWith(`${field} `));
	check('an empty name is refused', refusesField(errorsOf(refused({ name: '  ' })), 'name'));
	check('a publisher that is not a lower-case domain is refused',
		refusesField(errorsOf(refused({ publisher: 'https://example.org/' })), 'publisher')
		&& errorsOf(refused({ publisher: 'Example.org' })).length === 1);
	['0', 'two', '2.5', ''].forEach(revision => check(`the revision "${revision}" is refused`,
		refusesField(errorsOf(refused({ revision })), 'revision')));
	check('a pack with no documents is refused', errorsOf(refused({}, [])).length === 1);
	const twoAi = errorsOf(refused({}, DOCUMENTS.concat([{ fileName: 'second-ai.json', text: json(aiSettings) }])));
	check('a second AI settings document is refused, naming it', twoAi.length === 1 && twoAi[0].includes('second-ai.json'), twoAi.join('; '));
	const notJson = errorsOf(refused({}, DOCUMENTS.concat([{ fileName: 'notes.txt', text: 'not json' }])));
	check('a file that is not JSON is refused, naming it', notJson.length === 1 && notJson[0].startsWith('notes.txt '), notJson.join('; '));
	const unknownKindText = json({ schema: 'fettle-unknown-kind', schemaVersion: 1 });
	const otherKind = errorsOf(refused({}, DOCUMENTS.concat([{ fileName: 'other.json', text: unknownKindText }])));
	check('a JSON file of another kind is refused, naming it',
		TeamBundle.classifyDocument(unknownKindText).code === 'unknown-kind'
		&& otherKind.length === 1 && otherKind[0].startsWith('other.json '), otherKind.join('; '));
	check('classifyDocument names each kind the tool takes',
		['questionPack', 'aiOrganisation', 'reportKit'].every((kind, index) => TeamBundle.classifyDocument(DOCUMENTS[index].text).kind === kind)
		&& TeamBundle.classifyDocument(json({ schema: 'fettle-profile', schemaVersion: 1 })).kind === 'profile'
		&& TeamBundle.classifyDocument(json({ schema: 'fettle-ai-style', schemaVersion: 1 })).kind === 'aiStyle'
		&& TeamBundle.classifyDocument('[]').code === 'unknown-kind' && TeamBundle.classifyDocument('{').code === 'not-json');
	const latin1 = errorsOf(refused({}, DOCUMENTS.concat([{ fileName: 'latin1.json', bytes: LATIN1_PACK }])));
	check('a file that is not UTF-8 is refused, naming it, rather than read with replacement characters',
		TeamBundle.classifyDocument(LATIN1_PACK).code === 'not-utf8' && latin1.length === 1 && latin1[0].startsWith('latin1.json '),
		latin1.join('; '));

	const badLayer = await TeamPack.buildPackFile(pageView(), Object.assign({}, FIELDS, {
		documents: [{ fileName: 'questions.json', text: json(Object.assign({}, questionPack, { operations: [{ op: 'reword', questionId: 'q-no-such-question', text: 'x' }] })) }],
	}));
	check('a question pack the Workbench refuses stops the build, and the message names the refused question',
		!badLayer.ok && badLayer.code === 'invalid-bundle' && badLayer.errors.some(error => error.includes('q-no-such-question'))
		&& TeamPack.buildFailureMessage(badLayer).includes('q-no-such-question'),
		badLayer.ok ? 'built' : TeamPack.buildFailureMessage(badLayer));

	const checked = await TeamPack.buildPackFile(pageView(), Object.assign({ documents: DOCUMENTS }, FIELDS));
	check('the built pack passes every check signing runs, named by its name and revision',
		checked.ok && checked.fileName === 'example-organisation-audit-pack-revision-4.json', checked.ok ? checked.fileName : TeamPack.buildFailureMessage(checked));
	return checked.ok ? checked : null;
}

async function signs(builtText) {
	const created = await TeamBundle.createSigningKey(subtle, PUBLISHER);
	const signed = await TeamPack.signPackFile(pageView(), subtle, new TextEncoder().encode(builtText), JSON.stringify(created.signingKey));
	check('the existing sign flow accepts the downloaded pack', signed.ok, signed.ok ? '' : TeamPack.signFailureMessage(signed));
	if (!signed.ok) return;
	const opened = await TeamBundle.openSignedPack(new TextEncoder().encode(signed.text), { subtle, keyFile: JSON.stringify(created.keyFile), fettleVersion: require(path.join(ROOT, 'app', 'workbench-utils.js')).WORKBENCH_VERSION, source: 'file' });
	check('the signed pack opens to the bundle that was built',
		opened.ok && JSON.stringify(opened.bundle) === JSON.stringify(JSON.parse(builtText)), opened.ok ? '' : opened.code);
}

(async () => {
	const built = await logic();
	if (built) await signs(built.text);
	console.log(failures ? `\nFAILED (${failures})` : '\nAll bundle tool checks passed');
	process.exit(failures ? 1 : 0);
})();
