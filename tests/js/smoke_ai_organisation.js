#!/usr/bin/env node
/* Organisation AI settings: the shared validator, the layering of Auditpad's
   defaults, the organisation's document and the person's own settings, and
   prompt overrides.

   Every record here is invented. No request leaves the process: a reply is
   handed to the assembled request's own check, as the client would. */
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const Style = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	failures += 1;
	console.log(`  FAIL ${label}${detail ? ` -- ${detail}` : ''}`);
}

const OVERRIDE_TASK = 'Rewrite the action point as one short instruction to the web team that starts with a verb. Reply with rewritten, verb and uncertain.';

function documentWith(changes) {
	return Object.assign({
		format: 'fettle-ai-organisation',
		version: 1,
		id: 'example-organisation',
		revision: 3,
		name: 'Example Organisation',
		service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
		models: { writing: 'example-writer', coach: 'example-coach', vision: 'example-eyes', allowed: ['example-writer', 'example-coach', { id: 'example-eyes', vision: true }] },
		offeredFeatures: ['action-point-phrasing', 'summary-draft', 'report-proofread'],
		promptOverrides: [{ id: 'example-action-points', version: 2, feature: 'action-point-phrasing', task: OVERRIDE_TASK }],
	}, changes || {});
}

function errorsOf(document) {
	return Style.validateOrganisationDocument(document).errors.join(' | ');
}

console.log('Organisation AI settings');

// ---- the validator ----------------------------------------------------------
check('an invented document is accepted', Style.validateOrganisationDocument(documentWith()).ok, errorsOf(documentWith()));
check('the format and version are what the registry names',
	Style.ORGANISATION_FORMAT === 'fettle-ai-organisation' && Style.ORGANISATION_VERSION === 1);

const namedService = { ...documentWith().service, name: 'Copper Trails writing service' };
const namedDocument = documentWith({ service: namedService });
const TeamAi = require(path.join(ROOT, 'app', 'workbench-team-ai.js'));
const namedForm = TeamAi.documentFrom(TeamAi.valuesFrom(namedDocument));
const namedFiles = Style.organisationFiles(namedForm);
check('a service name survives the team AI form and policy export',
	namedForm.service.name === namedService.name
	&& JSON.parse(JSON.parse(namedFiles.policy).aiOrganisation.Value).service.name === namedService.name);
check('a non-text service name is refused',
	!Style.validateOrganisationDocument(documentWith({ service: { ...namedService, name: 5 } })).ok);

const keyed = documentWith({ service: { baseUrl: 'https://ai.example.org/v1', apiKey: 'not-a-key' } });
check('a document with a key field is refused whole, and the reason names it',
	!Style.validateOrganisationDocument(keyed).ok && errorsOf(keyed).includes('service.apiKey'), errorsOf(keyed));
const keyText = documentWith({ name: 'Example sk-not-a-real-key-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij' }); // kit-allow: invented key; the smoke checks it is refused
check('a document with key-shaped text anywhere is refused whole',
	!Style.validateOrganisationDocument(keyText).ok && errorsOf(keyText).startsWith('name ') && !errorsOf(keyText).includes('sk-not-a-real-key'), errorsOf(keyText));
const keyInTask = documentWith({ promptOverrides: [{ id: 'example-keyed', version: 1, feature: 'action-point-phrasing', task: `${OVERRIDE_TASK} Use sk-not-a-real-key-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij.` }] }); // kit-allow: invented key; the smoke checks it is refused
check('an override whose task holds key-shaped text is refused', !Style.validateOrganisationDocument(keyInTask).ok, errorsOf(keyInTask));

const coachFeature = FettleAi.AI_FEATURES.find(entry => entry.family === 'coach' && entry.built);
const coach = documentWith({
	offeredFeatures: ['action-point-phrasing', coachFeature.id],
	promptOverrides: [{ id: 'example-coach', version: 1, feature: coachFeature.id, task: 'Suggest a check.' }],
});
check('an override naming a Testing coach feature is refused with a reason',
	!Style.validateOrganisationDocument(coach).ok && errorsOf(coach).includes(coachFeature.id), errorsOf(coach));
const undeclared = documentWith({ promptOverrides: [{ id: 'example-made-up', version: 1, feature: 'example-made-up-feature', task: OVERRIDE_TASK }] });
check('an override naming a feature Auditpad does not declare is refused with a reason',
	!Style.validateOrganisationDocument(undeclared).ok && /example-made-up-feature/.test(errorsOf(undeclared)), errorsOf(undeclared));
const older = documentWith({ offeredFeatures: ['action-point-phrasing', 'pack-source-extract', 'pack-assist'] });
check('a document saved by an earlier Auditpad still opens when it offers a feature since removed',
	Style.validateOrganisationDocument(older).ok, errorsOf(older));
check('and the removed features are never offered',
	FettleAi.resolveConfig({ organisation: older }).offered.join() === 'action-point-phrasing', FettleAi.resolveConfig({ organisation: older }).offered.join());
const misspelt = documentWith({ offeredFeatures: ['action-point-phrasing', 'pack-asist'] });
check('a feature id Auditpad never had is refused', !Style.validateOrganisationDocument(misspelt).ok && /pack-asist/.test(errorsOf(misspelt)), errorsOf(misspelt));
const input = documentWith({ promptOverrides: [{ id: 'example-input', version: 1, feature: 'action-point-phrasing', task: `${OVERRIDE_TASK} Also read the markupSnippet.` }] });
check('an override naming an input the feature does not send is refused, and the input is named',
	!Style.validateOrganisationDocument(input).ok && errorsOf(input).includes('markupSnippet'), errorsOf(input));
const notOffered = documentWith({ offeredFeatures: ['summary-draft'] });
check('an override for a feature the document does not offer is refused', !Style.validateOrganisationDocument(notOffered).ok, errorsOf(notOffered));
const plainHttp = documentWith({ service: { baseUrl: 'http://ai.example.org/v1' } });
check('a service address in plain http beyond this computer is refused', !Style.validateOrganisationDocument(plainHttp).ok, errorsOf(plainHttp));
const extra = documentWith({ unknownField: true });
check('a field the format does not name is refused', !Style.validateOrganisationDocument(extra).ok && /unknownField/.test(errorsOf(extra)), errorsOf(extra));
const duplicate = documentWith({ promptOverrides: [
	{ id: 'example-action-points', version: 2, feature: 'action-point-phrasing', task: OVERRIDE_TASK },
	{ id: 'example-action-points', version: 3, feature: 'summary-draft', task: 'Write a short summary.' },
] });
check('two overrides with one id are refused', !Style.validateOrganisationDocument(duplicate).ok, errorsOf(duplicate));
check('every refusal reason is a sentence a person can read, not a code',
	[keyed, coach, undeclared, input, notOffered, plainHttp, extra].every(document => Style.validateOrganisationDocument(document).errors.every(reason => /\s/.test(reason) && reason.length > 12)));

const badExample = documentWith({ promptOverrides: [{
	id: 'example-action-points', version: 2, feature: 'action-point-phrasing', task: OVERRIDE_TASK,
	exemplars: [{ id: 'org-action-0001', feature: 'action-point-phrasing', input: { actionText: 'menu not keyboard operable' }, output: { rewritten: 'Ensure the menu works with the keyboard.', verb: 'Ensure', uncertain: false } }],
}] });
check('an override example is checked as example records are, and one the reply check would refuse is refused',
	!Style.validateOrganisationDocument(badExample).ok, errorsOf(badExample));

// ---- the reply check under an override ---------------------------------------
const context = { actionText: 'The search button has no accessible name' };
const failing = { rewritten: 'Ensure the search button has an accessible name.', verb: 'Ensure', uncertain: false };
const passing = { rewritten: 'Give the search button an accessible name.', verb: 'Give', uncertain: false };
const underFettle = Style.assemble('action-point-phrasing', { context });
const underOverride = Style.assemble('action-point-phrasing', { context, prompts: { organisation: documentWith(), choices: {} } });
check('an override replaces the task text alone',
	underOverride.system === OVERRIDE_TASK && underFettle.system !== OVERRIDE_TASK
	&& JSON.stringify(underOverride.schema) === JSON.stringify(underFettle.schema) && underOverride.user === underFettle.user);
check('a reply that fails the check is refused under the override, as under Auditpad\'s prompt',
	underFettle.verify(failing) === null && underOverride.verify(failing) === null);
check('and a reply that passes is accepted under both', !!underFettle.verify(passing) && !!underOverride.verify(passing));
check('the assembled request names the prompt in force',
	underOverride.promptRef === 'organisation:example-action-points@2' && underOverride.promptSource === 'organisation'
	&& /^fettle@\d+$/.test(underFettle.promptRef));
const tampered = documentWith({ promptOverrides: [{ id: 'example-input', version: 1, feature: 'action-point-phrasing', task: 'Read the markupSnippet.' }] });
check('a task text that fails its check is never sent: Auditpad\'s is used instead',
	Style.assemble('action-point-phrasing', { context, prompts: { organisation: tampered } }).system === underFettle.system);

// ---- the stamp ---------------------------------------------------------------------
const stamped = FettleAi.stamp({ model: 'example-writer', service: 'https://ai.example.org/v1', feature: 'action-point-phrasing', promptVersion: 3, style: 'neutral@1', prompt: underOverride.promptRef });
check('the stamp records the prompt beside the style', stamped.prompt === 'organisation:example-action-points@2' && stamped.style === 'neutral@1'
	&& FettleAi.STAMP_KEYS.includes('prompt'));
check('a stamp with no prompt named carries none', !('prompt' in FettleAi.stamp({ model: 'm', feature: 'summary-draft' })));

// ---- layering ----------------------------------------------------------------------
const organisation = documentWith();
const resolved = FettleAi.resolveConfig({
	preferences: { enabled: true, baseUrl: 'https://elsewhere.example.test/v1', model: 'example-unlisted', features: { 'action-point-phrasing': true, 'summary-draft': false, 'criterion-prose-polish': true } },
	sessionConfig: { apiKey: 'example-personal-key-value', keyOrigin: 'https://ai.example.org' },
	organisation,
});
check('the organisation sets the service and the models a person may use',
	resolved.baseUrl === 'https://ai.example.org/v1' && resolved.model === 'example-writer'
	&& resolved.models.map(entry => entry.id).join() === 'example-writer,example-coach,example-eyes', JSON.stringify(resolved.models));
check('a coach feature with no choice of its own is sent to the coach model', resolved.featureModels[coachFeature.id] === 'example-coach' || coachFeature.vision);
check('the person can only narrow: a feature the organisation does not offer stays off though its switch is on',
	!FettleAi.featureEnabled(resolved, 'criterion-prose-polish') && FettleAi.featureEnabled(resolved, 'action-point-phrasing'));
check('and an offered feature the person turned off stays off', !FettleAi.featureEnabled(resolved, 'summary-draft'));
check('a model the organisation allows is kept as the person\'s choice',
	FettleAi.resolveConfig({ preferences: { model: 'example-coach' }, organisation }).model === 'example-coach');
check('with no organisation document nothing is narrowed',
	!('offered' in FettleAi.resolveConfig({ preferences: { enabled: true } })));

const product = 'workbench';
const allOn = FettleAi.turnOnAllFeatures({ features: { 'criterion-prose-polish': true } }, product, organisation.offeredFeatures);
const turnedOn = Object.keys(allOn.features).filter(id => allOn.features[id] === true).sort();
const expected = FettleAi.featuresForProduct(product).map(entry => entry.id).filter(id => organisation.offeredFeatures.includes(id)).sort();
check('"Turn on all" turns on exactly the offered set', JSON.stringify(turnedOn) === JSON.stringify(expected) && expected.length === 3, JSON.stringify(turnedOn));
check('and leaves the Testing coach off when no coach feature is offered', allOn.coach !== true);
check('and then reads as all on', FettleAi.allFeaturesOn(allOn, product, organisation.offeredFeatures)
	&& !FettleAi.allFeaturesOn(allOn, product));

// ---- prompt versions -------------------------------------------------------------
const first = Style.checkOverrideVersions(organisation, {});
check('a first sight of an override records its version', first.ok && first.seen['example-action-points'].version === 2);
const fallen = documentWith({ promptOverrides: [{ id: 'example-action-points', version: 1, feature: 'action-point-phrasing', task: OVERRIDE_TASK }] });
const fell = Style.checkOverrideVersions(fallen, first.seen);
check('a version lower than one this device has used is refused, and the reason says so',
	!fell.ok && fell.errors.join(' ').includes('example-action-points') && /\b2\b/.test(fell.errors.join(' ')) && fell.seen === first.seen, fell.errors.join(' '));
const silent = documentWith({ promptOverrides: [{ id: 'example-action-points', version: 2, feature: 'action-point-phrasing', task: `${OVERRIDE_TASK} Keep it short.` }] });
check('a changed text under the same version is refused', !Style.checkOverrideVersions(silent, first.seen).ok);
check('a higher version is accepted', Style.checkOverrideVersions(documentWith({ promptOverrides: [{ id: 'example-action-points', version: 3, feature: 'action-point-phrasing', task: `${OVERRIDE_TASK} Keep it short.` }] }), first.seen).ok);

// ---- the person's own edit ---------------------------------------------------------
const sources = { organisation, choices: {} };
check('with no choice the organisation\'s prompt is in force', Style.promptInForce('action-point-phrasing', null, sources).source === 'organisation');
const edit = Style.personalEdit('action-point-phrasing', null, 'Rewrite the action point as one instruction that starts with a verb, in plain words. Reply with rewritten, verb and uncertain.', sources, '2026-01-01T00:00:00.000Z');
check('a person\'s edit records the prompt it started from', edit.ok && edit.choice.basedOn === 'organisation:example-action-points@2' && edit.choice.version === 1, JSON.stringify(edit));
const withEdit = { organisation, choices: { [edit.key]: edit.choice } };
check('the person\'s edit replaces the organisation\'s', Style.promptInForce('action-point-phrasing', null, withEdit).ref === 'own@1'
	&& Style.assemble('action-point-phrasing', { context, prompts: withEdit }).system === edit.choice.task);
const again = Style.personalEdit('action-point-phrasing', null, `${edit.choice.task} Keep the auditor's terms.`, withEdit, '');
check('a second save takes the next version and keeps where it started', again.ok && again.choice.version === 2 && again.choice.basedOn === 'organisation:example-action-points@2');
check('returning to Auditpad\'s prompt is one stored choice, even with the organisation\'s in place',
	Style.promptInForce('action-point-phrasing', null, { organisation, choices: { [edit.key]: { source: 'fettle' } } }).source === 'fettle');
check('returning to the organisation\'s is removing the choice', Style.promptInForce('action-point-phrasing', null, { organisation, choices: {} }).source === 'organisation');
const keyEdit = Style.personalEdit('action-point-phrasing', null, 'Rewrite it. Use sk-not-a-real-key-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij.', sources, ''); // kit-allow: invented key; the smoke checks it is refused
check('an edit holding credential-like text is not saved, and the reason says why', !keyEdit.ok && keyEdit.errors.length > 0 && !keyEdit.errors.join(' ').includes('sk-not-a-real-key'), JSON.stringify(keyEdit));
const inputEdit = Style.personalEdit('action-point-phrasing', null, 'Rewrite it using the markupSnippet.', sources, '');
check('an edit naming an input the feature does not send is not saved', !inputEdit.ok && /markupSnippet/.test(inputEdit.errors.join(' ')));
check('a coach feature has no prompt to edit', !Style.personalEdit(coachFeature.id, null, 'Suggest a check.', sources, '').ok);
check('stored choices that fail their check are dropped on reading',
	!Object.keys(Style.normalisePromptChoices({ 'action-point-phrasing': { source: 'own', task: 'Read the markupSnippet.' } })).length);

// ---- choices saved by an earlier build --------------------------------------------
// Prompt versions restarted at 1, so a number saved before the restart must
// never read as the version in use.
const saved = (basedOn, extra = {}) => ({ [edit.key]: { source: 'own', task: edit.choice.task, version: 3, basedOn, savedAt: '', ...extra } });
const readBack = choices => Style.normalisePromptChoices(choices)[edit.key] || {};
check('an edit saved before the restart keeps its text and version, and says it started from an earlier Auditpad prompt',
	['fettle@1', 'fettle@4'].every(ref => {
		const choice = readBack(saved(ref));
		return choice.basedOn === Style.EARLIER_FETTLE_PROMPT && choice.task === edit.choice.task && choice.version === 3;
	}));
check('reading it again changes nothing', (() => {
	const once = Style.normalisePromptChoices(saved('fettle@1'));
	return JSON.stringify(Style.normalisePromptChoices(once)) === JSON.stringify(once);
})());
check('an edit of the released prompt keeps naming its version', (() => {
	const fresh = Style.personalEdit('action-point-phrasing', null, edit.choice.task, { choices: {} }, '');
	return fresh.ok && fresh.choice.basedOn === 'fettle@1' && readBack({ [fresh.key]: fresh.choice }).basedOn === 'fettle@1';
})());
check('an edit of the organisation\'s prompt keeps naming that prompt',
	readBack(saved('organisation:example-action-points@2')).basedOn === 'organisation:example-action-points@2');

// ---- the delivered files ------------------------------------------------------------
const files = Style.organisationFiles(organisation);
check('a checked document is written as a script file for the Workbench',
	/^\/\*[^\n]*Example Organisation[^\n]*\b3\b[^\n]*\*\/\nwindow\.FettleAiOrganisation = \{/.test(files.script));
const script = { window: {} };
new Function('window', files.script)(script.window);
check('the script file sets the document the Workbench reads', JSON.stringify(script.window.FettleAiOrganisation) === JSON.stringify(organisation));
const policy = JSON.parse(files.policy);
check('and as a managed-policy file carrying the document as text under one name',
	Object.keys(policy).join() === 'aiOrganisation' && JSON.stringify(JSON.parse(policy.aiOrganisation.Value)) === JSON.stringify(organisation));
check('a refused document gives no files', Style.organisationFiles(keyed) === null);

console.log(failures ? `\nFAILED (${failures})` : '\nAll organisation AI settings checks passed');
process.exit(failures ? 1 : 0);
