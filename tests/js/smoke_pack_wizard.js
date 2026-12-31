/* Focused smoke – the pack writer's model, from a starting pack to a
   signed bundle.
   why-test: logic – the writer turns a setup into profile, question
   pack and writing style documents; a wrong operation or a dropped value
   yields a pack staff cannot load.

   Proves, against the documents' formats (docs/PROFILES.md,
   docs/QUESTION_PACKS.md) and the fettle-team-bundle version 2 format:
   - Example Organisation's pack, imported as an unsigned bundle with no
     publisher, leaves the publisher for the person to fill in and refuses
     the example's own address;
   - with the organisation's own address, every step is complete and the
     bundle carries one profile, one question pack and one writing style
     that the Workbench's load validators accept; the text signs and
     opens to the same bundle;
   - an imported question pack that leaves out a question with a
     sub-question writes only the parent's removal, and a reword or an
     anchor of a left-out question is not written, so the pack still
     composes;
   - the start step refuses a publisher that is not a domain, naming the
     step the build stops at;
   - started from the pack in use, the writer makes the next revision,
     keeps the documents' ids, names the report format in the profile and
     passes the pack's AI settings through, with the descriptions, example
     texts and reword fields no step edits;
   - a pack in use with no writing style gets past the style step and
     writes none;
   - a pack loaded on a page that supplies its own AI settings still
     passes its AI settings and licence to its next revision;
   - once a revision is signed, the state goes on as the next revision,
     and a state already past it keeps its own;
   - wording edited on the page and kept for every audit leaves the rest of
     the setup saved in this browser as it was: other wording, the report
     format, added checks and how the person works.

   Run: node tests/js/smoke_pack_wizard.js */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');
const { webcrypto } = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const Wizard = require(path.join(ROOT, 'app', 'workbench-pack-wizard.js'));
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchAiStyle = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const FettleReportContent = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const Example = require(path.join(ROOT, 'app', 'workbench-pack-example.js'));

const subtle = webcrypto.subtle;
const FETTLE_VERSION = '0.9.0';
const PUBLISHER = 'riverside.example';
const STYLE_WITH_EXAMPLES = require(path.join(ROOT, 'tests', 'fixtures', 'org-style-invented.json'));
const OPTIONS = { fettleVersion: FETTLE_VERSION, reportContent: FettleReportContent };
const MODULES = { questionPack: WorkbenchQuestionPack, profile: WorkbenchProfile, aiStyle: WorkbenchAiStyle, reportContent: FettleReportContent };

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

const operationsOf = bundle => (bundle.questionPacks && bundle.questionPacks[0] ? bundle.questionPacks[0].operations : []);
const composes = bundle => WorkbenchQuestionPack.composeQuestionPacks(bundle.questionPacks || []).ok;

function memoryStorage(entries) {
	const map = new Map(Object.entries(entries || {}));
	return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) };
}

(async () => {
	console.log('The example pack builds into a bundle the Workbench loads');
	const imported = Wizard.fromImport({ ok: true, kind: 'teamBundle', document: {
		name: Example.name, profileLayers: [Example.profile], questionPacks: [Example.questionPack], aiStyles: [Example.style],
	} }, Wizard.fromBlank(), FettleReportContent);
	const example = Wizard.withOutputMode(imported.state, 'sign').state;
	check('the example leaves the web address to fill in',
		JSON.stringify(Wizard.checkStep(example, 'start')) === JSON.stringify([{ field: 'publisher', code: 'missing' }]));
	check('the example\'s own address is refused',
		JSON.stringify(Wizard.checkStep(Wizard.withPack(example, { publisher: Example.publisher }), 'start')) === JSON.stringify([{ field: 'publisher', code: 'example' }]));
	const start = Wizard.withPack(example, { publisher: PUBLISHER });
	Wizard.STEPS.forEach(step => check(`the ${step} step is complete`, Wizard.checkStep(start, step).length === 0, JSON.stringify(Wizard.checkStep(start, step))));
	const built = Wizard.buildBundle(start, OPTIONS);
	check('the bundle builds', built.ok, JSON.stringify(built.problems));
	const withKey = Wizard.buildBundle(Wizard.withPack(start, { name: `Pack glpat-${'aB3xq7Zt9L'}${'m2Wk5Rn8Yp'}` }), OPTIONS);
	check('a bundle with a key in its text is not built', !withKey.ok && withKey.problems[0].code === 'key', JSON.stringify(withKey.problems));
	const bundle = built.bundle;
	check('the bundle has the format\'s own fields',
		bundle.format === 'fettle-team-bundle' && bundle.version === 2 && bundle.name === Example.name
		&& bundle.publisher === PUBLISHER && bundle.revision === 1 && bundle.minFettleVersion === FETTLE_VERSION);
	check('validateBundle accepts it', TeamBundle.validateBundle(bundle).ok);
	check('every layer document passes the load validators', TeamBundle.validateLayers(bundle, MODULES).ok, JSON.stringify(TeamBundle.validateLayers(bundle, MODULES).errors));
	check('it carries one profile, one question pack and one writing style',
		bundle.profileLayers.length === 1 && bundle.questionPacks.length === 1 && bundle.aiStyles.length === 1 && !bundle.reportKits);
	check('the profile keeps the organisation name and contact email',
		bundle.profileLayers[0].values.statementOrganisationName === Example.profile.values.statementOrganisationName
		&& bundle.profileLayers[0].values.statementEmail === Example.profile.values.statementEmail);
	const kinds = operationsOf(bundle).map(operation => `${operation.op}:${operation.questionId || operation.question.id}`);
	check('the question pack leaves out two checks, rewords one and adds two',
		JSON.stringify(kinds) === JSON.stringify(['remove:q-p3-android-zoom', 'remove:q-p3-tts-android', 'reword:q-p2-visible-labels',
			'add:qx-exampleorg-plain-language', 'add:qx-exampleorg-text-only-zoom']), JSON.stringify(kinds));
	check('the documents carry the revision as their version', bundle.questionPacks[0].version === 1 && bundle.aiStyles[0].version === 1);
	check('the text is the bundle as tab-indented JSON', built.text === `${JSON.stringify(bundle, null, '\t')}\n`
		&& new TextDecoder().decode(built.bytes) === built.text);

	const created = await TeamBundle.createSigningKey(subtle, bundle.publisher);
	const signed = await TeamBundle.signBundle(subtle, built.bytes, JSON.stringify(created.signingKey));
	check('the bundle signs with a new key', signed.ok, signed.code);
	const opened = await TeamBundle.openSignedPack(signed.text, { subtle, keyFile: JSON.stringify(created.keyFile), fettleVersion: FETTLE_VERSION });
	check('the signed pack opens to the same bundle', opened.ok && JSON.stringify(opened.bundle) === JSON.stringify(bundle), opened.code);

	console.log('Leaving out a question takes its sub-question, reword and anchor with it');
	const PARENT = 'q-p1-links-meaningful';
	const SUB = 'q-p1-links-underlined';
	const REWORDED = 'Does every link say where it goes, in the house wording?';
	// A question pack as it can arrive in a file: the pack's own operations
	// with more in front of them, each one valid on its own.
	const withQuestions = operations => Wizard.fromImport({ ok: true, kind: 'questionPack', document: Object.assign({}, Example.questionPack, {
		operations: operations.concat(Example.questionPack.operations),
	}) }, start, FettleReportContent).state;
	let state = withQuestions([{ op: 'reword', questionId: PARENT, text: REWORDED }, { op: 'remove', questionId: PARENT }]);
	let result = Wizard.buildBundle(state, OPTIONS);
	const visualRows = Wizard.questionModel(state).find(section => section.sectionId === 'p1-visual').rows;
	const sub = visualRows.find(row => row.id === SUB);
	check('the sub-question shows as left out with its parent', !!sub && sub.subQuestion && !sub.kept && sub.parentLeftOut);
	const touching = id => (result.ok ? operationsOf(result.bundle).filter(operation => operation.questionId === id).map(operation => operation.op) : null);
	check('only the parent\'s removal is written, and no reword of it', JSON.stringify(touching(PARENT)) === '["remove"]', JSON.stringify(result.problems || touching(PARENT)));
	check('nothing is written for the sub-question', JSON.stringify(touching(SUB)) === '[]');
	check('the pack still composes', result.ok && composes(result.bundle));

	state = withQuestions([{ op: 'remove', questionId: 'q-p5-help-section' }]);
	result = Wizard.buildBundle(state, OPTIONS);
	const plainLanguage = result.ok && operationsOf(result.bundle).find(operation => operation.question && operation.question.id === 'qx-exampleorg-plain-language');
	check('a check anchored to a left-out question moves to the end of its section',
		!!plainLanguage && plainLanguage.after === undefined && composes(result.bundle), JSON.stringify(result.problems));

	console.log('A step that needs a change stops the build there');
	state = Wizard.withPack(start, { publisher: 'https://example.org/' });
	result = Wizard.buildBundle(state, OPTIONS);
	check('a publisher that is not a domain stops the build at the start step',
		!result.ok && result.step === 'start' && result.problems.some(problem => problem.field === 'publisher' && problem.code === 'not-domain'));

	console.log('The pack in use becomes its next revision');
	const aiOrganisation = {
		format: 'fettle-ai-organisation', version: 1, id: 'example-organisation', revision: 1, name: 'Example Organisation',
		service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' }, offeredFeatures: [],
	};
	const revisionThree = Object.assign({}, bundle, { revision: 3, aiOrganisation });
	const HEADING = 'Labels and formats';
	const PACK_DESCRIPTION = 'House checks for the public sites.';
	revisionThree.questionPacks = [Object.assign({}, bundle.questionPacks[0], {
		id: 'house-checks',
		version: 3,
		description: PACK_DESCRIPTION,
		operations: operationsOf(bundle).map(operation => (operation.questionId === 'q-p2-visible-labels' ? Object.assign({}, operation, { heading: HEADING }) : operation)),
	})];
	revisionThree.aiStyles = [Object.assign({}, STYLE_WITH_EXAMPLES, { version: 3 })];
	const provenance = JSON.stringify({ name: 'Example Organisation audit pack', publisher: PUBLISHER, revision: 3, keyId: created.keyId, sha256: 'a'.repeat(64), source: 'file', importedAt: '2026-11-09T09:00:00.000Z' });
	const storage = memoryStorage({
		[TeamBundle.PROVENANCE_KEY]: provenance,
		[TeamBundle.SEED_KEYS.questionPacks]: JSON.stringify(revisionThree.questionPacks),
		[TeamBundle.SEED_KEYS.profileLayers]: JSON.stringify(revisionThree.profileLayers),
		[TeamBundle.SEED_KEYS.aiStyles]: JSON.stringify(revisionThree.aiStyles),
		[TeamBundle.SEED_KEYS.aiOrganisation]: JSON.stringify([aiOrganisation]),
	});
	const inUse = Wizard.fromPackInUse(storage);
	check('the pack in use is read back', !!inUse, 'fromPackInUse returned null');
	result = inUse ? Wizard.buildBundle(inUse, OPTIONS) : { ok: false };
	check('it builds as revision 4', result.ok && result.bundle.revision === 4, JSON.stringify(result.problems));
	check('the question pack keeps its id and takes the revision as its version',
		result.ok && result.bundle.questionPacks[0].id === 'house-checks' && result.bundle.questionPacks[0].version === 4);
	check('the operations are the same as revision 3\'s', result.ok && JSON.stringify(operationsOf(result.bundle)) === JSON.stringify(operationsOf(revisionThree)));
	check('the pack\'s AI settings pass through unchanged', result.ok && JSON.stringify(result.bundle.aiOrganisation) === JSON.stringify(aiOrganisation));
	check('the question pack keeps its description', result.ok && result.bundle.questionPacks[0].description === PACK_DESCRIPTION);
	check('the writing style keeps its description and example texts', result.ok
		&& result.bundle.aiStyles[0].description === STYLE_WITH_EXAMPLES.description
		&& JSON.stringify(result.bundle.aiStyles[0].exemplars) === JSON.stringify(STYLE_WITH_EXAMPLES.exemplars));
	check('the profile names the report format', result.ok && result.bundle.profileLayers[0].values.reportKit === 'twelve-area');
	const withoutStyle = Wizard.fromPackInUse(memoryStorage({
		[TeamBundle.PROVENANCE_KEY]: provenance,
		[TeamBundle.SEED_KEYS.questionPacks]: JSON.stringify(revisionThree.questionPacks),
	}));
	check('a pack in use with no writing style gets past the style step', !!withoutStyle && Wizard.checkStep(withoutStyle, 'style').length === 0,
		JSON.stringify(withoutStyle && Wizard.checkStep(withoutStyle, 'style')));
	result = withoutStyle ? Wizard.buildBundle(withoutStyle, OPTIONS) : { ok: false };
	check('and its next revision carries no writing style', result.ok && !result.bundle.aiStyles, JSON.stringify(result.problems));
	check('with no pack in use there is nothing to start from', Wizard.fromPackInUse(memoryStorage({})) === null);

	console.log('A pack loaded beside the page\'s own AI settings keeps them for its next revision');
	const licensed = Object.assign({}, bundle, { revision: 5, licence: 'CC-BY-4.0', aiOrganisation });
	const licensedSigned = await TeamBundle.signBundle(subtle, new TextEncoder().encode(`${JSON.stringify(licensed, null, '\t')}\n`), JSON.stringify(created.signingKey));
	const hostedStorage = memoryStorage();
	const hostedLoad = await TeamPack.loadSignedPack(new TextEncoder().encode(licensedSigned.text), {
		subtle, keyFile: JSON.stringify(created.keyFile), fettleVersion: FETTLE_VERSION, storage: hostedStorage, skipAiOrganisation: true, confirmCode: async () => true,
		view: { WorkbenchQuestionPack, WorkbenchProfile, WorkbenchAiStyle, FettleReportContent },
	});
	check('the pack loads without its AI settings in force', hostedLoad.ok && hostedLoad.aiSkipped === true
		&& hostedStorage.getItem(TeamBundle.SEED_KEYS.aiOrganisation) === null, JSON.stringify(hostedLoad.code));
	const hostedNext = Wizard.fromPackInUse(hostedStorage);
	result = hostedNext ? Wizard.buildBundle(hostedNext, OPTIONS) : { ok: false };
	check('its next revision carries its AI settings and licence', result.ok && result.bundle.revision === 6
		&& JSON.stringify(result.bundle.aiOrganisation) === JSON.stringify(aiOrganisation) && result.bundle.licence === 'CC-BY-4.0',
	JSON.stringify(result.ok ? { ai: result.bundle.aiOrganisation, licence: result.bundle.licence } : result.problems));

	console.log('A signed revision is not signed again under the same number');
	const signedThree = Object.assign({}, start, { revision: 3 });
	check('after revision 3 is signed the wizard goes on with revision 4', Wizard.nextRevisionAfter(signedThree, 3).revision === 4);
	check('a state that starts below the signed revision goes on above it', Wizard.nextRevisionAfter(Object.assign({}, start, { revision: 2 }), 3).revision === 4);
	check('a state already past the signed revision keeps its own', Wizard.nextRevisionAfter(Object.assign({}, start, { revision: 6 }), 3).revision === 6);

	console.log('Wording edited on the page joins what this browser has saved');
	const ownKit = FettleReportContent.buildModularReportKit({ id: 'riverside-findings', label: 'Riverside findings' });
	const ADDED = 'qx-exampleorg-plain-language';
	const saved = {
		a11yLocalSetupProfile: {
			schema: WorkbenchProfile.PROFILE_SCHEMA, schemaVersion: WorkbenchProfile.PROFILE_SCHEMA_VERSION, layer: 'organisation', id: 'riverside-profile',
			values: { reportKit: 'riverside-findings', sectionWording: { 'fs-summary': { title: 'In short', intro: 'What matters most.' }, 'fs-results': { title: 'What we found' } } },
		},
		a11yLocalSetupQuestionPack: bundle.questionPacks[0],
		a11yLocalSetupReportKit: ownKit,
		a11yLocalSetupMeta: { name: 'Riverside', unsigned: true, updatedAt: '2026-12-01T09:00:00.000Z' },
	};
	const own = memoryStorage(Object.fromEntries(Object.entries(saved).map(([key, value]) => [key, JSON.stringify(value)])));
	own.setItem('a11yReportVersionStyle', 'date');
	const edits = {
		reworded: { [PARENT]: { text: REWORDED }, [ADDED]: { text: 'Is the page written in plain words?' }, 'q-no-longer-there': { text: 'Anything?' } },
		sectionWording: { 'fs-summary': { title: 'At a glance' } },
	};
	const kept = Wizard.saveLiveEdits(edits, own, { reportContent: FettleReportContent });
	check('the edits save', kept.ok, JSON.stringify(kept));
	const read = key => JSON.parse(own.getItem(key));
	check('wording already saved stays beside the edited line',
		JSON.stringify(read('a11yLocalSetupProfile').values.sectionWording)
			=== JSON.stringify({ 'fs-summary': { title: 'At a glance', intro: 'What matters most.' }, 'fs-results': { title: 'What we found' } }));
	check('the report format stays', read('a11yLocalSetupProfile').values.reportKit === 'riverside-findings'
		&& JSON.stringify(read('a11yLocalSetupReportKit')) === JSON.stringify(ownKit));
	const savedPack = read('a11yLocalSetupQuestionPack');
	check('a check the setup added takes its new words where it stands',
		savedPack.operations.some(operation => operation.op === 'add' && operation.question.id === ADDED && operation.question.text === 'Is the page written in plain words?'));
	check('a built-in check is reworded, and one that is gone is left out',
		savedPack.operations.some(operation => operation.op === 'reword' && operation.questionId === PARENT && operation.text === REWORDED)
		&& !JSON.stringify(savedPack).includes('q-no-longer-there') && WorkbenchQuestionPack.composeQuestionPacks([savedPack]).ok);
	check('how the person works stays as it was', own.getItem('a11yReportVersionStyle') === 'date' && own.getItem('a11yUserDefaults') === null);

	console.log('A browser with no room left keeps the setup it had');
	const full = { store: {}, room: Infinity };
	const held = () => Object.values(full.store).join('').length;
	const fullStorage = {
		getItem: key => (key in full.store ? full.store[key] : null),
		removeItem: key => { delete full.store[key]; },
		setItem(key, value) {
			if (held() - (full.store[key] || '').length + String(value).length > full.room) throw new Error('QuotaExceededError');
			full.store[key] = String(value);
		},
	};
	const wordy = JSON.parse(JSON.stringify(saved));
	wordy.a11yLocalSetupProfile.values.sectionWording['fs-summary'].intro = 'What matters most. '.repeat(10).trim();
	delete wordy.a11yLocalSetupMeta.updatedAt;
	const fill = () => Object.entries(wordy).forEach(([key, value]) => fullStorage.setItem(key, JSON.stringify(value)));
	const longer = () => Wizard.saveLiveEdits({
		reworded: { [PARENT]: { text: 'Does every field say what it is for? '.repeat(10) } },
		sectionWording: { 'fs-summary': { title: 'Now', intro: 'Key.' }, 'fs-results': { title: 'All' } },
	}, fullStorage, { reportContent: FettleReportContent });
	fill();
	const fits = longer();
	// One character short of the new setup: the profile shrinks, the questions
	// grow into its room and the last write fails, so the old profile fits
	// only once the new questions are gone.
	const room = held() - 1;
	full.store = {};
	fill();
	const fullBefore = JSON.stringify(Object.entries(full.store).sort());
	full.room = room;
	const refused = longer();
	check('the save is refused and everything stored before is still there',
		fits.ok && refused.code === 'storage' && JSON.stringify(Object.entries(full.store).sort()) === fullBefore, JSON.stringify([refused, Object.keys(full.store)]));

	console.log('A question a pack rewords twice keeps both changes');
	const twice = Object.assign({}, bundle.questionPacks[0], { operations: [
		{ op: 'reword', questionId: PARENT, text: REWORDED },
		{ op: 'reword', questionId: PARENT, tip: 'Try it with a thumb.' },
	] });
	const twiceStored = memoryStorage({ a11yLocalSetupQuestionPack: JSON.stringify(twice), a11yLocalSetupMeta: JSON.stringify(saved.a11yLocalSetupMeta) });
	const twiceSaved = Wizard.saveLiveEdits({ reworded: {}, sectionWording: {} }, twiceStored, { reportContent: FettleReportContent });
	const both = JSON.parse(twiceStored.getItem('a11yLocalSetupQuestionPack')).operations.filter(operation => operation.op === 'reword' && operation.questionId === PARENT);
	check('the new words and the new tip are both saved', twiceSaved.ok && both.some(operation => operation.text === REWORDED) && both.some(operation => operation.tip === 'Try it with a thumb.'), JSON.stringify(both));

	console.log(failures ? `\n${failures} check(s) failed.` : '\nAll pack wizard checks passed.');
	process.exit(failures ? 1 : 0);
})();
