/* Focused smoke for the organisation's AI settings in the Scanner, below the
   panel: the managed-storage schema the manifest names, reading the policy
   value as the document's text in both the Admin console's and the registry's
   form, the shared validator refusing a document whole, the layering the
   worker sends under, and the prompt in force for the Scanner's two drafts,
   recorded in the provenance stamp.

   Every document here is invented. Requests go only to a local mock
   service (tests/js/helpers/openai-mock.js).

   Run: node extension/tests/smoke_ai_organisation_scanner.js */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'shared', 'workbench-ai-style.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));
const { functionSourceIn, sourceMatches } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const RECOMMENDATION = ScannerAiScanner.FEATURES.RECOMMENDATION_DRAFT;
const PROSE = ScannerAiScanner.FEATURES.PROSE_DRAFT;
const COACH = ScannerAiScanner.FEATURES.TESTING_COACH;
const OVERRIDE_TASK = 'Write one short instruction to the web team that starts with a verb, about the rule and its help text. Reply with recommendation, verb, uncertain and evidence_quote.';
const OWN_TASK = 'Write one plain instruction for the web team that starts with a verb. Reply with recommendation, verb, uncertain and evidence_quote.';

function documentWith(changes) {
	return Object.assign({
		format: 'fettle-ai-organisation',
		version: 1,
		id: 'example-organisation',
		revision: 2,
		name: 'Example Organisation',
		service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
		models: { writing: 'example-writer', allowed: ['example-writer', 'example-checker'] },
		offeredFeatures: [RECOMMENDATION, PROSE, 'link-text-second-opinion'],
		promptOverrides: [{ id: 'example-recommendations', version: 3, feature: RECOMMENDATION, task: OVERRIDE_TASK }],
	}, changes || {});
}

const errorsOf = state => (state.errors || []).join(' | ');

(async function main() {
	console.log('Organisation AI settings in the Scanner');

	// ---- 1. The managed-storage schema ------------------------------------
	{
		// An invalid managed-storage schema stops the extension loading, so the
		// file is read as the browser reads it: it must parse, and use only the
		// schema keywords Chrome's policy schema accepts.
		const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
		const schemaPath = manifest.storage && manifest.storage.managed_schema;
		check('the manifest names a managed-storage schema that ships beside it',
			typeof schemaPath === 'string' && fs.existsSync(path.join(ROOT, schemaPath)), String(schemaPath));
		let schema = null;
		try { schema = JSON.parse(fs.readFileSync(path.join(ROOT, schemaPath), 'utf8')); } catch (err) { schema = null; }
		check('the schema is well-formed JSON describing an object', !!schema && schema.type === 'object' && !!schema.properties);
		const KEYWORDS = new Set(['type', 'properties', 'additionalProperties', 'patternProperties', 'items', 'title', 'description', 'enum', 'minimum', 'maximum', 'pattern', 'required', 'id', '$ref']);
		const unknown = [];
		const walk = (node, where) => {
			if (!node || typeof node !== 'object') return;
			Object.keys(node).forEach(key => {
				if (!KEYWORDS.has(key)) unknown.push(`${where}.${key}`);
				if (key === 'properties' || key === 'patternProperties') Object.keys(node[key]).forEach(name => walk(node[key][name], `${where}.${key}.${name}`));
				if (key === 'items' || key === 'additionalProperties') walk(node[key], `${where}.${key}`);
			});
		};
		walk(schema, 'schema');
		check('the schema uses only keywords the browser\'s policy schema accepts', unknown.length === 0, unknown.join(', '));
		check('the schema names one policy, the document as text, and nothing stricter',
			!!schema && Object.keys(schema.properties).join(',') === ScannerAiScanner.MANAGED_POLICY_NAME
			&& schema.properties[ScannerAiScanner.MANAGED_POLICY_NAME].type === 'string'
			&& !('pattern' in schema.properties[ScannerAiScanner.MANAGED_POLICY_NAME]));

		const files = WorkbenchAiStyle.organisationFiles(documentWith());
		const policy = JSON.parse(files.policy);
		check('the Workbench policy file names exactly the policy the schema declares',
			Object.keys(policy).join(',') === Object.keys(schema.properties).join(','));
		const wrapped = policy[ScannerAiScanner.MANAGED_POLICY_NAME];
		check('the Workbench policy file carries the document as text, as the schema types it',
			wrapped && typeof wrapped.Value === 'string');
		// The Admin console unwraps { Value } before the extension sees it; a
		// registry route writes the text itself. Both arrive as the same text.
		const registry = ScannerAiScanner.organisationFromManaged({ aiOrganisation: wrapped.Value });
		check('the document arrives and is accepted as text, as a registry route writes it', registry.ok && registry.document.id === 'example-organisation', errorsOf(registry));
		const adminConsole = ScannerAiScanner.organisationFromManaged(policy);
		check('a value still wrapped as the Admin console form is read as the same document', adminConsole.ok && adminConsole.document.revision === 2, errorsOf(adminConsole));
		const asObject = ScannerAiScanner.organisationFromManaged({ aiOrganisation: documentWith() });
		check('a document delivered as an object is read as it is', asObject.ok, errorsOf(asObject));
	}

	// ---- 2. Reading managed storage ---------------------------------------
	{
		const items = { aiOrganisation: JSON.stringify(documentWith()) };
		const asked = [];
		const stub = { managed: { get: key => { asked.push(key); return Promise.resolve(items); } } };
		const read = await ScannerAiScanner.readManagedPolicy(stub);
		check('the policy is read from chrome.storage.managed under its one name', asked.join(',') === 'aiOrganisation' && read.aiOrganisation === items.aiOrganisation);
		check('a browser without managed storage reads as no policy', JSON.stringify(await ScannerAiScanner.readManagedPolicy({})) === '{}');
		const failing = { managed: { get: () => Promise.reject(new Error('Managed storage is not available')) } };
		check('managed storage that cannot be read reads as no policy', JSON.stringify(await ScannerAiScanner.readManagedPolicy(failing)) === '{}');
		const none = ScannerAiScanner.organisationFromManaged({});
		check('no policy value means no organisation document, and nothing refused', !none.present && !none.ok && none.errors.length === 0);
	}

	// ---- 3. A refused document applies nothing ----------------------------
	{
		const notJson = ScannerAiScanner.organisationFromManaged({ aiOrganisation: '{ not json' });
		check('policy text that is not JSON is refused, with a reason', notJson.present && !notJson.ok && notJson.errors.length > 0, errorsOf(notJson));
		const keyed = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith({ service: { baseUrl: 'https://ai.example.org/v1', apiKey: 'example-not-a-key' } })) });
		check('a document with a key field is refused whole, and the reason names where', keyed.present && !keyed.ok && keyed.document === null && errorsOf(keyed).includes('service.apiKey'), errorsOf(keyed));
		const keyText = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith({ name: 'Example sk-not-a-real-key-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij' })) }); // kit-allow: invented key; the smoke checks it is refused
		check('a document with key-shaped text is refused whole, and the reason never repeats it',
			!keyText.ok && keyText.errors.length > 0 && !/sk-not-a-real-key-/.test(errorsOf(keyText)), errorsOf(keyText));
		const coach = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith({
			offeredFeatures: [RECOMMENDATION, COACH],
			promptOverrides: [{ id: 'example-coach', version: 1, feature: COACH, task: 'Suggest what to check next.' }],
		})) });
		check('an override of a Testing coach feature is refused, with the reason', !coach.ok && errorsOf(coach).includes(COACH), errorsOf(coach));
		const input = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith({
			promptOverrides: [{ id: 'example-input', version: 1, feature: RECOMMENDATION, task: `${OVERRIDE_TASK} Also read the samplePageNames.` }],
		})) });
		check('an override naming an input the feature does not send is refused, and the input is named', !input.ok && errorsOf(input).includes('samplePageNames'), errorsOf(input));
		const older = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith()) }, { 'example-recommendations': { version: 4, fingerprint: 'x' } });
		check('an override older than one already used on this device is refused', !older.ok && errorsOf(older).includes('example-recommendations') && /\b4\b/.test(errorsOf(older)), errorsOf(older));
		const accepted = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith()) }, null);
		check('an accepted document gives back the override versions to keep', accepted.ok && accepted.seen['example-recommendations'].version === 3);
	}

	// ---- 4. Layering: the organisation, then the person -------------------
	{
		const organisation = documentWith();
		const turnedOn = FettleAi.turnOnAllFeatures({ baseUrl: 'https://own.example.test/v1', model: 'example-checker' }, 'scanner', organisation.offeredFeatures);
		const on = Object.keys(turnedOn.features).filter(id => turnedOn.features[id] === true).sort();
		check('Turn on all AI features turns on exactly the offered set', on.join(',') === organisation.offeredFeatures.slice().sort().join(','), on.join(','));
		check('the Testing coach pass, not offered, is turned off', turnedOn.features[COACH] === false);
		const config = FettleAi.resolveConfig({ preferences: turnedOn, sessionConfig: { apiKey: 'example-test-key', keyOrigin: 'https://ai.example.org', source: 'settings' }, organisation });
		check('the organisation fixes the service address', config.baseUrl === 'https://ai.example.org/v1');
		check('a model the organisation allows stays the person\'s choice', config.model === 'example-checker');
		check('every offered feature runs, and no other', organisation.offeredFeatures.every(id => FettleAi.featureEnabled(config, id))
			&& !FettleAi.featureEnabled(Object.assign({}, config, { features: Object.assign({}, config.features, { 'page-title-quality': true }) }), 'page-title-quality'));
		const narrowed = FettleAi.resolveConfig({
			preferences: Object.assign({}, turnedOn, { model: 'example-unlisted', features: Object.assign({}, turnedOn.features, { [PROSE]: false }) }),
			sessionConfig: { apiKey: 'example-test-key', keyOrigin: 'https://ai.example.org', source: 'settings' },
			organisation,
		});
		check('the person can narrow: a feature turned off stays off', !FettleAi.featureEnabled(narrowed, PROSE));
		check('a model the organisation does not allow falls back to its writing model', narrowed.model === 'example-writer');
		// The worker hands the resolver the key with the origin the panel saved
		// beside the settings; a key saved for the auditor's own service is
		// never sent to the service the policy names.
		const elsewhere = FettleAi.resolveConfig({ preferences: turnedOn, sessionConfig: { apiKey: 'sk-not-a-real-key-own', keyOrigin: '', source: 'settings' }, organisation });
		check('a key saved for the auditor\'s own service is withheld from the policy\'s service',
			elsewhere.apiKey === '' && elsewhere.keyWithheld === true && !FettleAi.featureEnabled(elsewhere, RECOMMENDATION));
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		// The worker's resolve call cannot run outside an extension; the source
		// is read only to confirm it passes the stored origin to the resolver.
		check('the worker passes the origin saved with the key to the resolver', /keyOrigin:\s*String\(preferences\.keyOrigin/.test(worker));

		// The writing style the two drafts are asked in: a style imported in
		// Settings, else the writing style of the organisation document in
		// force, else the neutral one.
		// The fixture's example texts carry a `key` field, which an organisation
		// document refuses as a credential, so the style travels without them.
		const houseStyle = JSON.parse(fs.readFileSync(path.join(REPO, 'tests', 'fixtures', 'org-style-invented.json'), 'utf8'));
		delete houseStyle.exemplars;
		const styled = ScannerAiScanner.organisationFromManaged({ aiOrganisation: JSON.stringify(documentWith({ writingStyle: houseStyle })) }, null);
		const fromOrganisation = ScannerAiScanner.writingStyleFor({}, styled.ok ? styled.document : null);
		check('with no style imported, the drafts follow the organisation document\'s writing style, named in words',
			styled.ok && fromOrganisation.source === 'organisation' && fromOrganisation.style.ref === 'example-organisation-style@1'
			&& fromOrganisation.imported === false && fromOrganisation.name === 'Example organisation style',
			`${errorsOf(styled)} ${JSON.stringify({ source: fromOrganisation.source, ref: fromOrganisation.style && fromOrganisation.style.ref })}`);
		const ownStyle = Object.assign({}, houseStyle, { id: 'example-team-style' });
		const ownFirst = ScannerAiScanner.writingStyleFor({ styleDocument: ownStyle }, styled.ok ? styled.document : null);
		check('a style imported in Settings comes before the organisation\'s',
			ownFirst.source === 'imported' && ownFirst.imported === true && ownFirst.style.ref === 'example-team-style@1', JSON.stringify(ownFirst.style && ownFirst.style.ref));
		// The auditor's stored choice between the two, read from the same
		// stored settings: organisation puts the document's style first, own
		// keeps the imported one first, and with one style a choice changes
		// nothing.
		const organisationHeld = styled.ok ? styled.document : null;
		[
			['organisation', { styleDocument: ownStyle }, organisationHeld, 'organisation', 'example-organisation-style@1', 'organisation'],
			['own', { styleDocument: ownStyle }, organisationHeld, 'imported', 'example-team-style@1', 'own'],
			['unset', { styleDocument: ownStyle }, organisationHeld, 'imported', 'example-team-style@1', 'own'],
			['own, with no style imported', {}, organisationHeld, 'organisation', 'example-organisation-style@1', ''],
			['organisation, with no organisation style', { styleDocument: ownStyle }, null, 'imported', 'example-team-style@1', ''],
		].forEach(([label, preferences, organisation, source, ref, side]) => {
			const choice = label.split(',')[0];
			const stored = choice === 'unset' ? preferences : Object.assign({}, preferences, { styleChoice: choice });
			const held = ScannerAiScanner.writingStyleFor(stored, organisation);
			check(`with the writing style choice ${label}, the drafts follow ${ref}`,
				held.source === source && held.style.ref === ref && held.choice === side,
				JSON.stringify({ source: held.source, ref: held.style && held.style.ref, choice: held.choice }));
		});
		// The worker's call cannot run outside an extension; its source is read
		// only to confirm it hands the organisation document in force to the
		// style resolver.
		check('the worker resolves the drafts\' writing style with the organisation document in force',
			sourceMatches(functionSourceIn(worker, 'aiClientFor'), /writingStyleFor\(\s*preferences\s*,\s*organisation\.ok\s*\?\s*organisation\.document\s*:\s*null\s*\)/));
	}

	// ---- 5. The prompt in force, and the stamp ----------------------------
	const FINDING = {
		ruleId: 'scanner-uncurated-example',
		helpText: 'Interactive controls must expose their current state to assistive technology',
		snippets: ['<div class="switch" onclick="toggle()">Email alerts</div>'],
	};
	const GOOD = { recommendation: 'Give each toggle a button role and expose its pressed state.', verb: 'Give', uncertain: false, evidence_quote: 'Email alerts' };
	const answer = value => ({ status: 200, json: { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] } });
	async function draftUnder(prompts, reply) {
		const mock = await startMockAi({ completions: answer(reply || GOOD) });
		const config = FettleAi.resolveConfig({
			preferences: { enabled: true, baseUrl: mock.url, model: 'test-model', features: { [RECOMMENDATION]: true } },
			sessionConfig: { apiKey: 'example-test-key', keyOrigin: new URL(mock.url).origin, source: 'settings' },
		});
		const client = FettleAi.createClient({ baseUrl: mock.url, apiKey: 'example-test-key', model: 'test-model', fetchImpl: (url, init) => fetch(url, init), maxRetries: 0 });
		const result = await ScannerAiScanner.draftRecommendation({ client, config, prompts, finding: FINDING });
		const system = mock.requests[0] ? String(mock.requests[0].body.messages[0].content) : '';
		await mock.close();
		return { result, system };
	}
	const organisation = documentWith();
	const fettleVersion = FettleAi.featureById(RECOMMENDATION).promptVersion;
	{
		const fettle = await draftUnder(null);
		check('with no organisation, the draft is asked under Auditpad\'s prompt, and the stamp says so',
			fettle.result.ok && fettle.result.provenance.prompt === `fettle@${fettleVersion}`
			&& fettle.system.includes(WorkbenchAiStyle.taskFor(RECOMMENDATION, WorkbenchAiStyle.NEUTRAL_STYLE)), JSON.stringify(fettle.result.provenance));
		const overridden = await draftUnder(ScannerAiScanner.promptSourcesFor({ ok: true, document: organisation }, {}));
		check('under the organisation\'s override the task is its text, with Auditpad\'s preamble and reply shape',
			overridden.system.includes(OVERRIDE_TASK) && overridden.system.startsWith(FettleAi.PROMPT_PREAMBLE)
			&& !overridden.system.includes(WorkbenchAiStyle.taskFor(RECOMMENDATION, WorkbenchAiStyle.NEUTRAL_STYLE)));
		check('the stamp names the organisation\'s prompt and its version',
			overridden.result.provenance.prompt === 'organisation:example-recommendations@3', JSON.stringify(overridden.result.provenance));
		check('a usable reply under the override is used', overridden.result.draft && overridden.result.draft.recommendation === GOOD.recommendation, JSON.stringify(overridden.result));
		const failing = Object.assign({}, GOOD, { verb: 'Ensure' });
		const refusedOverride = await draftUnder(ScannerAiScanner.promptSourcesFor({ ok: true, document: organisation }, {}), failing);
		const refusedFettle = await draftUnder(null, failing);
		check('a reply failing the feature\'s check is refused under the override exactly as under Auditpad\'s prompt',
			refusedOverride.result.ok && refusedOverride.result.draft === null && refusedFettle.result.draft === null);

		const sources = ScannerAiScanner.promptSourcesFor({ ok: true, document: organisation }, {});
		const edit = WorkbenchAiStyle.personalEdit(RECOMMENDATION, undefined, OWN_TASK, sources, '2026-10-27T12:00:00.000Z');
		check('the person\'s own edit is accepted and records the prompt it started from',
			edit.ok && edit.choice.basedOn === 'organisation:example-recommendations@3', (edit.errors || []).join(' | '));
		const own = await draftUnder(ScannerAiScanner.promptSourcesFor({ ok: true, document: organisation }, { promptChoices: { [edit.key]: edit.choice } }));
		check('the person\'s edit comes before the organisation\'s, and the stamp names it',
			own.system.includes(OWN_TASK) && own.result.provenance.prompt === 'own@1', JSON.stringify(own.result.provenance));
		const back = await draftUnder(ScannerAiScanner.promptSourcesFor({ ok: true, document: organisation }, { promptChoices: { [edit.key]: { source: 'fettle' } } }));
		check('one stored choice returns to Auditpad\'s prompt, whatever the organisation document says',
			back.result.provenance.prompt === `fettle@${fettleVersion}` && !back.system.includes(OVERRIDE_TASK));
		const bad = WorkbenchAiStyle.personalEdit(RECOMMENDATION, undefined, `${OWN_TASK} Read the samplePageNames too.`, sources, '');
		check('an edit naming an input the feature does not send is not saved, with the reason', !bad.ok && /samplePageNames/.test(bad.errors.join(' ')));
	}

	// ---- 6. The Testing coach keeps Auditpad's prompt -----------------------
	{
		check('the Scanner offers prompt choices for its two drafts alone',
			ScannerAiScanner.STYLED_FEATURES.slice().sort().join(',') === [PROSE, RECOMMENDATION].sort().join(','));
		const coachKey = COACH;
		const choices = WorkbenchAiStyle.normalisePromptChoices({ [coachKey]: { source: 'own', task: 'Suggest anything.', version: 1 } });
		check('a stored edit for a Testing coach feature is never kept', !(coachKey in choices));
		check('a Testing coach feature is always asked under Auditpad\'s prompt',
			WorkbenchAiStyle.promptInForce(COACH, undefined, { organisation, choices: { [coachKey]: { source: 'own', task: 'x', version: 1 } } }).source === 'fettle');
	}

	// ---- 7. The person's edit stays on this device -------------------------
	{
		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/': { url: 'https://example.test/', title: 'Example', scannedAt: '2026-10-27T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-10-27T10:00:00.000Z' });
		check('an export carries no prompt edit and no organisation prompt', !JSON.stringify(built).includes(OWN_TASK) && !JSON.stringify(built).includes(OVERRIDE_TASK));
		// The export is built from the session alone; the panel and the worker
		// keep the edit in aiConfig, which is never part of a session.
		const exportSource = fs.readFileSync(path.join(ROOT, 'shared', 'export.js'), 'utf8');
		check('the export module never reads the AI settings or the managed policy', !/aiConfig|promptChoices|storage\.managed/.test(exportSource));
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
	process.exit(failures ? 1 : 0);
})();
