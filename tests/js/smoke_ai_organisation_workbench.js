// Focused smoke for organisation AI settings in the Workbench.
//
// Proves the Workbench reads the organisation's document from
// organisation-config.js (window.FettleAiOrganisation) and from a signed
// pack's seeded session key; AI settings open with a line naming where the
// settings come from, and a refused document is named there with its
// reasons; each writing feature shows the prompt in force and its version,
// with one action back to Auditpad's prompt and one back to the
// organisation's; the request sends the organisation's task text and the
// stamp records the prompt beside the style; a reply that fails the check is
// refused under the override as under Auditpad's prompt; a person's edit is
// kept in this browser alone, never in the audit or an export, and an edit
// holding credential-like text is not saved and the line says why; "Turn on
// all" turns on exactly the offered set; a feature not offered cannot be
// turned on; with the service fixed and no key held the status line asks
// only for the key; and the signed pack carries and seeds the document.
//
// Every record is invented, and no request leaves the process.
//
// Run: node tests/js/smoke_ai_organisation_workbench.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit, MODEL } = require('./helpers/ai-workbench');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const Style = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
const { chooseFile, pressFound } = require('./helpers/open-file');
const PAGE = require(path.join(ROOT, 'app', 'workbench-settings-ai.js')).COPY;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const ORG = WorkbenchCopy.ai.organisation;
const PROMPTS = WorkbenchCopy.ai.prompts;
// The fixed words of a message template that come before its first value.
const leadOf = template => template(['\u0000']).split('\u0000')[0];
const OVERRIDE_TASK = 'Rewrite the action point as one short instruction to the web team that starts with a verb. Reply with rewritten, verb and uncertain.';
const OWN_TASK = 'Rewrite the action point as one plain instruction that starts with a verb. Reply with rewritten, verb and uncertain.';
const OWN_MARKER = 'one plain instruction';
const CREDENTIAL = 'sk-not-a-real-key-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij'; // kit-allow: invented key; the smoke checks it is refused
const ACTION_KEY = 'action-point-phrasing:rewrite';
const OFFERED = ['action-point-phrasing', 'summary-draft'];

function organisation(changes) {
	return Object.assign({
		format: 'fettle-ai-organisation',
		version: 1,
		id: 'example-organisation',
		revision: 4,
		name: 'Example Organisation',
		service: { name: 'Copper Trails writing service', baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
		models: { writing: MODEL },
		offeredFeatures: OFFERED,
		promptOverrides: [{ id: 'example-action-points', version: 2, feature: 'action-point-phrasing', task: OVERRIDE_TASK }],
	}, changes || {});
}

const GIVE = chatReply({ rewritten: 'Give every image on the home page a text alternative.', verb: 'Give', uncertain: false });
const ENSURE = chatReply({ rewritten: 'Ensure every image on the home page has a text alternative.', verb: 'Ensure', uncertain: false });

async function boot(completions, beforeScripts, features) {
	const kit = await bootAiWorkbench({
		audit: sampleAudit(),
		features: features || { 'action-point-phrasing': true, 'criterion-prose-polish': true },
		completions,
		beforeScripts,
	});
	installExecCommand(kit.window);
	return kit;
}

// The person's key was entered for the organisation's service: a key goes
// only to the origin it was entered for.
function keyForService(window, document) {
	const held = JSON.parse(window.sessionStorage.getItem('fettleAiConfig') || 'null');
	if (!held || !document || !document.service) return;
	held.keyOrigin = new URL(document.service.baseUrl).origin;
	window.sessionStorage.setItem('fettleAiConfig', JSON.stringify(held));
}
const fromScript = document => window => { window.FettleAiOrganisation = JSON.parse(JSON.stringify(document)); keyForService(window, document); };
const fromPack = document => window => { window.sessionStorage.setItem('fettleAiOrganisationDocuments', JSON.stringify([document])); keyForService(window, document); };

function openSettings(kit) {
	openSettingsPage(kit.document, 'ai');
	return kit.document.querySelector('.ai-settings-overlay');
}

const connected = dialog => dialog.querySelector('.ai-connected')?.textContent || '';
const promptState = row => row.querySelector('.ai-prompt-state').textContent;
const promptStatus = row => row.closest('.settings-card').querySelector('.settings-card-status').textContent;
const ORGANISATION_PROMPT = PROMPTS.organisation('example-action-points', 2);
const isFettlePrompt = row => promptState(row) === PROMPTS.fettle((promptState(row).match(/\d+$/) || [''])[0]);
const promptRow =(kit, key) => kit.document.querySelector(`.ai-settings-overlay .ai-prompt-row[data-prompt-key="${key}"]`);
const storedSettings = kit => JSON.parse(kit.window.localStorage.getItem('a11yAiSettings') || '{}');

async function askForActionPoint(kit) {
	kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
	await kit.settle(10);
	const overlay = kit.document.querySelector('.followup-organiser-overlay');
	kit.click(overlay.querySelector('.ai-action-point-slot[data-index="0"] .ai-action-btn'));
	await kit.settle(120);
	return kit.document.querySelector('.followup-organiser-overlay .ai-action-point-slot[data-index="0"]');
}

async function run() {
	console.log('Workbench organisation AI settings');

	// ---- 1. from the settings file, with a prompt override ------------------
	{
		const kit = await boot([{ status: 200, json: GIVE }], fromScript(organisation()));
		const dialog = openSettings(kit);
		check('AI settings open with a line naming the service and the organisation that set it',
			connected(dialog) === PAGE.usingSupplied('ai.example.org', 'Example Organisation'), connected(dialog));
		check('the service address is fixed by the organisation',
			dialog.querySelector('#ai-base-url').value === 'https://ai.example.org/v1' && dialog.querySelector('#ai-base-url').readOnly);
		const service = dialog.querySelector('.ai-locked-service');
		const key = dialog.querySelector('#ai-key');
		const model = dialog.querySelector('#ai-model');
		check('the organisation name is fixed while the key and model remain editable',
			service?.textContent === organisation().service.name && !dialog.querySelector('#ai-service')
			&& !key.disabled && !key.readOnly && !model.disabled && !model.readOnly);
		const address = dialog.querySelector('#ai-base-url');
		check('the locked address describes who set it',
			kit.document.getElementById(address.getAttribute('aria-describedby'))?.textContent === PAGE.setByOrganisation);
		const polish = dialog.querySelector('.ai-feature-toggle[value="criterion-prose-polish"]');
		check('a feature the organisation does not offer cannot be turned on, though its stored switch is on',
			polish && polish.disabled && !polish.checked && polish.closest('label').textContent.includes(PAGE.notOffered));
		const option = dialog.querySelector('.ai-context-option:disabled');
		check('unavailable options describe the limit',
			option && kit.document.getElementById(option.getAttribute('aria-describedby'))?.textContent === PAGE.notOffered);
		const row = promptRow(kit, ACTION_KEY);
		check('prompt editing waits for the Advanced switch', row && row.closest('[data-ai-advanced]').hidden);
		check('each writing feature shows the prompt in force and its version', row && promptState(row) === ORGANISATION_PROMPT, row && promptState(row));
		const summaryRow = promptRow(kit, 'summary-draft');
		check('a feature with no override shows Auditpad\'s prompt and its version', summaryRow && isFettlePrompt(summaryRow), summaryRow && promptState(summaryRow));
		check('the organisation\'s prompt is the text offered for editing',
			row.querySelector('.ai-prompt-text').value === OVERRIDE_TASK);
		check('the versions this device has used are recorded, so an older copy is refused later',
			storedSettings(kit).promptVersionsSeen['example-action-points'].version === 2, JSON.stringify(storedSettings(kit).promptVersionsSeen));
		closeSettings(kit.document);

		const slot = await askForActionPoint(kit);
		const body = kit.sentBody();
		check('the request sends the organisation\'s task text in place of Auditpad\'s',
			body && body.messages[0].content.includes(OVERRIDE_TASK)
			&& !body.messages[0].content.includes(Style.taskFor('action-point-phrasing', Style.NEUTRAL_STYLE)));
		check('the reply shape is still Auditpad\'s', body && body.response_format.json_schema.name === 'action-point-phrasing');
		const proposal = slot && slot.querySelector('.ai-proposal');
		check('a reply that passes the check is offered', !!proposal);
		if (proposal) kit.click(proposal.querySelector('.ai-suggestion-primary'));
		const followUpId = kit.stored().followUpItems[0].id;
		const stamp = (kit.stored().aiProvenance[`followUpItem:${followUpId}`] || {}).ai || {};
		check('the stamp records the prompt in force beside the style',
			stamp.prompt === 'organisation:example-action-points@2' && typeof stamp.style === 'string' && stamp.style.length > 0, JSON.stringify(stamp));
		await kit.close();
	}

	// ---- 2. the reply check runs under the override as under Auditpad's ------
	for (const [label, beforeScripts] of [['under the organisation\'s prompt', fromScript(organisation())], ['under Auditpad\'s prompt', null]]) {
		const kit = await boot([{ status: 200, json: ENSURE }], beforeScripts);
		const slot = await askForActionPoint(kit);
		check(`a reply that fails the check is refused ${label}`, kit.completions().length === 1 && !!slot && !slot.querySelector('.ai-proposal'));
		check(`and nothing is stamped ${label}`, !Object.keys(kit.stored().aiProvenance || {}).length);
		await kit.close();
	}

	// ---- 3. back to Auditpad's prompt, back to the organisation's, an own edit
	{
		const kit = await boot([{ status: 200, json: GIVE }], fromScript(organisation()));
		openSettings(kit);
		kit.click(promptRow(kit, ACTION_KEY).querySelector('[data-act="prompt-fettle"]'));
		let row = promptRow(kit, ACTION_KEY);
		check('one action returns a feature to Auditpad\'s prompt, with the organisation\'s still in place',
			isFettlePrompt(row)
			&& JSON.stringify(storedSettings(kit).promptChoices[ACTION_KEY]) === JSON.stringify({ source: 'fettle' }));
		check('the line says so and focus stays on the button pressed',
			promptStatus(row) === PAGE.promptFettle
			&& kit.document.activeElement === row.querySelector('[data-act="prompt-fettle"]'), promptStatus(row));
		kit.click(row.querySelector('[data-act="prompt-organisation"]'));
		row = promptRow(kit, ACTION_KEY);
		check('one action returns it to the organisation\'s prompt',
			promptState(row) === ORGANISATION_PROMPT && !(storedSettings(kit).promptChoices || {})[ACTION_KEY]
			&& promptStatus(row) === PAGE.promptOrganisation, promptStatus(row));

		row.querySelector('.ai-prompt-text').value = `${OWN_TASK} Use ${CREDENTIAL}.`;
		kit.click(row.querySelector('[data-act="prompt-save"]'));
		const refusal = promptStatus(promptRow(kit, ACTION_KEY));
		check('an edit holding credential-like text is not saved, and the line says why',
			!(storedSettings(kit).promptChoices || {})[ACTION_KEY] && refusal.startsWith(leadOf(PAGE.promptRefused))
			&& !kit.window.localStorage.getItem('a11yAiSettings').includes(CREDENTIAL) && !refusal.includes(CREDENTIAL), refusal);

		row = promptRow(kit, ACTION_KEY);
		row.querySelector('.ai-prompt-text').value = OWN_TASK;
		kit.click(row.querySelector('[data-act="prompt-save"]'));
		const choice = (storedSettings(kit).promptChoices || {})[ACTION_KEY] || {};
		check('a person\'s edit is saved in this browser\'s AI settings, recording the prompt it started from',
			choice.source === 'own' && choice.task === OWN_TASK && choice.version === 1 && choice.basedOn === 'organisation:example-action-points@2', JSON.stringify(choice));
		row = promptRow(kit, ACTION_KEY);
		check('the row then names the person\'s edit and where it started',
			promptState(row) === PROMPTS.own(1, ORGANISATION_PROMPT), promptState(row));
		kit.click(row.querySelector('[data-act="prompt-fettle"]'));
		check('returning to Auditpad\'s prompt from an own edit is one action too',
			isFettlePrompt(promptRow(kit, ACTION_KEY)));
		row = promptRow(kit, ACTION_KEY);
		row.querySelector('.ai-prompt-text').value = OWN_TASK;
		kit.click(row.querySelector('[data-act="prompt-save"]'));
		closeSettings(kit.document);

		const slot = await askForActionPoint(kit);
		check('the request sends the person\'s edit', kit.sentBody() && kit.sentBody().messages[0].content.includes(OWN_TASK));
		const proposal = slot && slot.querySelector('.ai-proposal');
		if (proposal) kit.click(proposal.querySelector('.ai-suggestion-primary'));
		const followUpId = kit.stored().followUpItems[0].id;
		const stamp = (kit.stored().aiProvenance[`followUpItem:${followUpId}`] || {}).ai || {};
		check('the stamp records the person\'s edit by version alone', stamp.prompt === 'own@1', JSON.stringify(stamp));
		kit.flush();

		const audit = kit.window.localStorage.getItem('a11yAuditData') || '';
		check('the edit is not in the stored audit', !audit.includes(OWN_MARKER) && !audit.includes('promptChoices'));
		const exported = [];
		const RealBlob = kit.window.Blob;
		kit.window.Blob = function (parts, init) { exported.push(parts.join('')); return new RealBlob(parts, init); };
		kit.window.URL.createObjectURL = () => 'blob:organisation-smoke';
		kit.window.URL.revokeObjectURL = () => {};
		kit.window.HTMLAnchorElement.prototype.click = () => {};
		kit.click(kit.document.getElementById('export-json-btn'));
		const anyway = kit.document.querySelector('.final-review-overlay [data-act="anyway"]');
		if (anyway) kit.click(anyway);
		const text = exported.join('\n');
		check('the export was built', /"checklist"/.test(text), text.slice(0, 200));
		check('a person\'s edit appears in no export', !text.includes(OWN_MARKER) && !text.includes('promptChoices') && !text.includes('promptVersionsSeen'));
		await kit.close();
	}

	// ---- 4. "Turn on all" turns on exactly the offered set ---------------------
	{
		const kit = await boot([], fromScript(organisation()), {});
		const dialog = openSettings(kit);
		kit.click(dialog.querySelector('[data-act="all-on"]'));
		const features = storedSettings(kit).features || {};
		const on = Object.keys(features).filter(id => features[id] === true).sort();
		check('"Turn on all" turns on exactly the features the organisation offers', JSON.stringify(on) === JSON.stringify(OFFERED.slice().sort()), JSON.stringify(on));
		check('and says so', kit.document.querySelector('.ai-settings-overlay').textContent.includes(PAGE.allOnDone));
		await kit.close();
	}

	// ---- 5. from a signed pack, and refused documents --------------------------
	{
		const kit = await boot([], fromPack(organisation()));
		const dialog = openSettings(kit);
		check('a document a signed pack seeded is read, and the line names the organisation',
			connected(dialog) === PAGE.usingPack('ai.example.org', 'Example Organisation'), connected(dialog));
		await kit.close();
	}
	{
		// The pack sets the service and no key is held in this tab.
		const kit = await boot([], window => { fromPack(organisation())(window); window.sessionStorage.removeItem('fettleAiConfig'); });
		const dialog = openSettings(kit);
		check('with the service set by the organisation and no key held, AI settings ask only for the key',
			connected(dialog) === PAGE.keyForOrganisation('ai.example.org'), connected(dialog));
		await kit.close();
	}
	{
		const keyed = organisation({ service: { baseUrl: 'https://ai.example.org/v1', apiKey: 'example-shared-key' } });
		const kit = await boot([], fromScript(keyed));
		const dialog = openSettings(kit);
		const source = dialog.querySelector('#ai-settings-source');
		check('a refused document is named with its reason, and holds back nothing of the person\'s own',
			source && source.classList.contains('is-warning')
			&& source.textContent.includes(ORG.refused(ORG.whereScript, Style.validateOrganisationDocument(keyed).errors.slice(0, 3)))
			&& !dialog.querySelector('.ai-feature-toggle[value="criterion-prose-polish"]').disabled, source && source.textContent);
		check('the refused document\'s values are not shown', !dialog.innerHTML.includes('example-shared-key'));
		await kit.close();
	}
	{
		const kit = await boot([], window => {
			fromScript(organisation())(window);
			const stored = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
			stored.promptVersionsSeen = { 'example-action-points': { version: 5 } };
			window.localStorage.setItem('a11yAiSettings', JSON.stringify(stored));
		});
		const dialog = openSettings(kit);
		check('a document whose prompt version fell below one this device used is refused, and the reason says so',
			dialog.querySelector('#ai-settings-source').textContent.includes('example-action-points')
			&& /\b5\b/.test(dialog.querySelector('#ai-settings-source').textContent), dialog.querySelector('#ai-settings-source').textContent);
		await kit.close();
	}

	// ---- 6. the settings files form ---------------------------------------------
	{
		const kit = await boot([], window => window.localStorage.setItem('a11yWorkingWith', 'team'));
		const refused = await chooseFile(kit.window, JSON.stringify(organisation({ name: `Example ${CREDENTIAL}` })));
		check('the file window refuses an organisation AI document with credential-like text',
			refused.error === kit.window.WorkbenchSetupFile.COPY.key && !refused.dialog.querySelector('[data-act="team-ai"]'));
		kit.window.WorkbenchOpenFile.close();
		const selected = await chooseFile(kit.window, JSON.stringify(organisation()));
		pressFound(selected.dialog, 'team-ai');
		const form = await kit.until(() => kit.document.querySelector('.team-ai-form'));
		const filesPanel = form.querySelector('.team-ai-files');
		check('the Team AI form carries the document and keeps its downloads behind a closed disclosure',
			!filesPanel.open && form.querySelector('#team-ai-address').value === organisation().service.baseUrl);
		filesPanel.open = true;
		const download = form.querySelector('[data-act="workbench-file"]');
		const files = [];
		const RealBlob = kit.window.Blob;
		kit.window.Blob = function (parts, init) { files.push(parts.join('')); return new RealBlob(parts, init); };
		kit.window.URL.createObjectURL = () => 'blob:organisation-files';
		kit.window.URL.revokeObjectURL = () => {};
		kit.window.HTMLAnchorElement.prototype.click = () => {};
		const address = form.querySelector('#team-ai-address');
		address.value = 'invalid address';
		kit.click(download);
		check('an invalid address is marked on its field before anything is downloaded',
			files.length === 0 && address.getAttribute('aria-invalid') === 'true' && kit.document.activeElement === address);
		address.value = organisation().service.baseUrl;
		kit.click(download);
		kit.click(form.querySelector('[data-act="scanner-file"]'));
		check('the script file sets the document the Workbench reads', /window\.FettleAiOrganisation = \{/.test(files[0] || ''));
		check('the policy file carries the document as text under one name',
			files[1] && JSON.parse(JSON.parse(files[1]).aiOrganisation.Value).id === 'example-organisation');
		check('neither file carries the person\'s key', files.every(file => !file.includes(kit.FIXTURE_KEY)));

		const random = 'Vq8rT2mZx4LpW9sKd7HbN3cY';
		const listed = `${'gh'}${'p_'}${random}${'Jf6gQ1vXe5Ru'}`;
		const models = form.querySelector('#team-ai-models');
		const ordinary = models.value;
		const buttons = ['workbench-file', 'scanner-file', 'add'].map(act => form.querySelector(`[data-act="${act}"]`));
		const asked = [];
		let letThrough = false;
		const marks = [];
		kit.window.WorkbenchKeyCheck.useAnswers({ has: mark => marks.includes(mark), add: mark => marks.push(mark) },
			async places => { asked.push(places.join()); return letThrough; });
		const settled = () => new Promise(resolve => setTimeout(resolve, 20));
		const pressAll = async () => { for (const button of buttons) { kit.click(button); await settled(); } };
		files.length = 0;

		models.value = `${ordinary}\n${listed}`;
		await pressAll();
		check('a listed key in the models stops both downloads and the pack, is never asked about, and is marked on its field',
			files.length === 0 && form.isConnected && !asked.length && models.getAttribute('aria-invalid') === 'true'
			&& kit.document.activeElement === models && !!form.querySelector('#team-ai-models-error').textContent
			&& !form.querySelector('#team-ai-models-error').textContent.includes(listed.slice(0, 6)));
		const splitBody = 'E'.repeat(30);
		models.value = `${ordinary}\ngh\np_${splitBody}`;
		kit.click(buttons[0]);
		await settled();
		const splitRefusal = form.querySelector('#team-ai-models-error').textContent;
		const gitHubLabel = kit.window.WorkbenchKeyFormats.MARKED.find(([name]) => name === 'GitHub token')[0];
		check('a split key in the shared models names the kind and field without exposing the key',
			files.length === 0 && form.isConnected && !asked.length && models.getAttribute('aria-invalid') === 'true'
			&& splitRefusal.includes(gitHubLabel) && splitRefusal.includes(kit.window.WorkbenchTeamAi.COPY.modelsPlace)
			&& !splitRefusal.includes(splitBody.slice(0, 6)));
		files.length = 0;
		models.value = ordinary;
		address.value = `https://ai.example.org/v1/${listed}`;
		await pressAll();
		check('a listed key in the address stops both downloads and the pack, and is marked on its field',
			files.length === 0 && form.isConnected && !asked.length && address.getAttribute('aria-invalid') === 'true'
			&& !models.hasAttribute('aria-invalid') && kit.document.activeElement === address);
		address.value = `https://ai.example.org/v1/secret=${random}`;
		await pressAll();
		check('a value that may be a key is asked about each time, and stopping saves nothing',
			files.length === 0 && form.isConnected && asked.length === 3 && asked.every(places => places === 'in the service address'), JSON.stringify(asked));
		letThrough = true;
		kit.click(buttons[0]);
		await settled();
		kit.click(buttons[1]);
		await settled();
		check('a value let through is saved, and is not asked about again',
			files.length === 2 && asked.length === 4, JSON.stringify([files.length, asked]));

		files.length = 0;
		asked.length = 0;
		address.value = organisation().service.baseUrl;
		models.value = `Bearer ${random}`;
		kit.click(buttons[0]);
		await settled();
		check('a value every reader of the settings refuses is refused without a question',
			!files.length && !asked.length && models.getAttribute('aria-invalid') === 'true'
			&& form.querySelector('#team-ai-models-error').textContent === kit.window.WorkbenchTeamAi.COPY.modelsKey);

		let answer = null;
		kit.window.WorkbenchKeyCheck.useAnswers({ has: mark => marks.includes(mark), add: mark => marks.push(mark) },
			places => { asked.push(places.join()); return new Promise(resolve => { answer = resolve; }); });
		models.value = ordinary;
		address.value = `https://ai.example.org/v1/secret=${random.split('').reverse().join('')}`;
		kit.click(buttons[0]);
		kit.click(buttons[0]);
		await settled();
		address.value = 'https://ai.example.org/v1/changed';
		answer(true);
		await settled();
		check('two presses ask once and save once, with the address as it stands after the answer',
			asked.length === 1 && files.length === 1 && files[0].includes('v1/changed') && !files[0].includes('secret='), JSON.stringify([asked, files.length]));

		address.value = `https://ai.example.org/v1/secret=${random.slice(4)}${random.slice(0, 4)}`;
		kit.click(buttons[2]);
		await settled();
		kit.click(form.querySelector('[data-act="cancel"]'));
		const closed = !form.isConnected;
		answer(true);
		await settled();
		check('an answer given after Cancel saves nothing', closed && asked.length === 2 && files.length === 1);

		let added = 0;
		const keyed = organisation();
		keyed.promptOverrides = [{ id: 'example-input', version: 1, feature: 'action-point-phrasing', task: `Write plainly ${listed}` }];
		const direct = kit.window.WorkbenchTeamAi.form({ window: kit.window, document: keyed, pack: null, download() {}, onAdd() { added += 1; }, onCancel() {} });
		kit.document.body.appendChild(direct);
		const removePrompts = direct.querySelector('[data-act="remove-prompts"]');
		const alert = direct.querySelector('#team-ai-other-error');
		kit.click(direct.querySelector('[data-act="add"]'));
		check('a key in a prompt moves focus to Remove, which is described by the prompts and the problem',
			!added && kit.document.activeElement === removePrompts && !!alert.textContent
			&& removePrompts.getAttribute('aria-describedby') === 'team-ai-prompts-name team-ai-prompts-hint team-ai-other-error');
		kit.click(removePrompts);
		check('removing the prompts clears the problem', !alert.textContent);
		direct.remove();
		const named = kit.window.WorkbenchTeamAi.form({ window: kit.window, document: organisation({ name: `Example ${listed}` }), pack: null, download() {}, onAdd() { added += 1; }, onCancel() {} });
		kit.document.body.appendChild(named);
		kit.click(named.querySelector('[data-act="add"]'));
		check('a key outside the rows moves focus to the problem',
			!added && kit.document.activeElement === named.querySelector('#team-ai-other-error') && !kit.document.activeElement.textContent.includes(listed.slice(0, 6)));
		await kit.close();
	}

	// ---- 7. the signed pack carries the document -----------------------------
	const bundle = {
		format: 'fettle-team-bundle', version: 2, name: 'Example Organisation pack', publisher: 'example.org', revision: 1,
		minFettleVersion: '0.1.0', aiOrganisation: organisation(),
	};
	const shape = TeamBundle.validateBundle(bundle);
	check('a pack carrying the organisation AI settings alone is a pack', shape.ok, JSON.stringify(shape.errors));
	check('the pack\'s document is checked by the same validator',
		TeamBundle.validateLayers(bundle, { aiStyle: Style }).ok
		&& TeamBundle.validateLayers(Object.assign({}, bundle, {
			aiOrganisation: organisation({ promptOverrides: [{ id: 'example-input', version: 1, feature: 'action-point-phrasing', task: 'Read the markupSnippet.' }] }),
		}), { aiStyle: Style }).errors.join(' ').includes('markupSnippet'));
	const written = {};
	const storage = { setItem: (key, value) => { written[key] = value; }, removeItem: key => { delete written[key]; } };
	TeamPack.seedSession(storage, bundle, { publisher: 'example.org' });
	check('loading the pack seeds the document where the Workbench reads it',
		JSON.parse(written.fettleAiOrganisationDocuments || '[]')[0].id === 'example-organisation');

	console.log(failures ? `\nFAILED (${failures})` : '\nAll Workbench organisation AI settings checks passed');
	process.exit(failures ? 1 : 0);
}

run();
