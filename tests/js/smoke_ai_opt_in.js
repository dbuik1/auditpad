// Focused smoke for AI being opt-in in both products.
//
// Every AI feature is off until the auditor turns it on, and configuring a
// service – a settings paste, the gate, an imported settings file – turns
// nothing on. The Scanner's Turn on all AI features turns on everything it
// offers at a press and saves, and the Workbench's Turn on all does so for
// Writing help; what sends without a press (automatic summary drafting,
// reading images after each scan) keeps its own switch and stays off.
// Preferences stored before version 2 keep what the auditor was using.
// The Scanner panel's own button is driven in
// extension/tests/smoke_panel_views.js.
//
// Run: node tests/js/smoke_ai_opt_in.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const path = require('path');
const { ROOT } = require('./helpers/boot-workbench');
const { bootAiWorkbench } = require('./helpers/ai-workbench');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const PAGE = require(path.join(ROOT, 'app', 'workbench-settings-ai.js')).COPY;
const { openSettingsPage } = require('./helpers/settings-pages');

const writingStatus = kit => kit.document.querySelector('[data-ai-card="writing"] > .settings-card > .settings-card-status').textContent;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  ok   ${label}`);
	else {
		failures += 1;
		console.log(`  FAIL ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// ---- 1. the model ---------------------------------------------------------

check('every feature in the manifest is off by default',
	FettleAi.AI_FEATURES.every(entry => entry.defaultEnabled === false));
check('no automatic behaviour is on by default',
	FettleAi.AUTOMATIC_BEHAVIOURS.every(entry => !entry.option
		|| FettleAi.optionOn(entry.feature, entry.option) === false));

for (const product of ['workbench', 'scanner']) {
	const offered = FettleAi.featuresForProduct(product);
	const all = FettleAi.turnOnAllFeatures({ baseUrl: 'https://ai.example.test/v1', writingMode: 'proofread', features: {} }, product);
	check(`${product}: turning on all features turns on the master switch, the coach and every feature`,
		all.enabled === true && all.coach === true && offered.every(entry => all.features[entry.id] === true)
		&& FettleAi.allFeaturesOn(all, product));
	check(`${product}: it leaves the writing mode and the address as they were`,
		all.writingMode === 'proofread' && all.baseUrl === 'https://ai.example.test/v1');
	check(`${product}: it leaves every automatic behaviour off but those marked to go on with it`,
		FettleAi.automaticBehavioursFor(product).filter(entry => entry.turnOnAll !== true).every(entry => (entry.option
			? FettleAi.optionOn(entry.feature, entry.option, { contextOptions: all.contextOptions }) === false
			: all[entry.preference] !== true)));
	check(`${product}: nothing counts as all on before that`, !FettleAi.allFeaturesOn({ enabled: true, coach: true, features: {} }, product));
}
check('the image-send consent goes on with all features in each product that sends images',
	FettleAi.turnOnAllFeatures({}, 'scanner').pixelsEnabled === true && FettleAi.turnOnAllFeatures({}, 'workbench').pixelsEnabled === true);
check('the image-send consent stays off when the features chosen send no image',
	FettleAi.turnOnAllFeatures({}, 'workbench', ['summary-draft']).pixelsEnabled === undefined);
{
	const all = FettleAi.turnOnAllFeatures({}, 'scanner');
	check('wrong-check detection and its reading on leaving the field are both turned on',
		all.features['wrong-check-detection'] === true && all.wrongCheckOnSave === true
		&& FettleAi.automaticBehavioursFor('scanner').some(entry => entry.preference === 'wrongCheckOnSave' && entry.feature === 'wrong-check-detection' && entry.turnOnAll === true));
	check('only the wrong-check reading goes on with everything else',
		FettleAi.AUTOMATIC_BEHAVIOURS.filter(entry => entry.turnOnAll === true).map(entry => entry.id).join() === 'wrongCheckOnSave'
		&& all.visionAutoRead !== true);
	check('it stays off by default, and everything is not on while it is off',
		FettleAi.turnOnAllFeatures({}, 'workbench').wrongCheckOnSave === undefined
		&& !FettleAi.allFeaturesOn(Object.assign({}, all, { wrongCheckOnSave: false }), 'scanner')
		&& FettleAi.allFeaturesOn(all, 'scanner'));
}
check('an automatic behaviour already turned on stays on',
	FettleAi.optionOn('summary-draft', 'autoDraft', { contextOptions: FettleAi.turnOnAllFeatures({ contextOptions: { 'summary-draft': { autoDraft: true } } }, 'workbench').contextOptions }) === true
	&& FettleAi.turnOnAllFeatures({ visionAutoRead: true }, 'scanner').visionAutoRead === true);

{
	const config = FettleAi.resolveConfig({
		preferences: { enabled: true, baseUrl: 'https://ai.example.test/v1', model: 'm', features: {} },
		sessionConfig: { apiKey: 'sk-not-a-real-key-0000', keyOrigin: 'https://ai.example.test', source: 'gate', features: { 'summary-draft': true } },
	});
	check('a configuration supplied for the session turns no feature on',
		config.available === true && FettleAi.featureEnabled(config, 'summary-draft') === false);
}

// ---- 2. migration -----------------------------------------------------------

{
	const old = { version: 1, enabled: true, features: { 'summary-draft': true }, contextOptions: {} };
	const migrated = FettleAi.migratePreferences(old, { configFeatures: { 'report-proofread': true, 'criterion-prose-polish': false, 'not-a-feature': true } });
	check('a version 1 auditor who had summary drafting on keeps it starting on its own',
		migrated.version === FettleAi.AI_PREFERENCES_VERSION
		&& FettleAi.optionOn('summary-draft', 'autoDraft', { contextOptions: migrated.contextOptions }) === true);
	check('the switches the session configuration was supplying are kept, and only those that were on',
		migrated.features['report-proofread'] === true && !('criterion-prose-polish' in migrated.features) && !('not-a-feature' in migrated.features));
	const answered = FettleAi.migratePreferences({ version: 1, features: { 'summary-draft': true }, contextOptions: { 'summary-draft': { autoDraft: false } } });
	check('an answer already given to automatic drafting is kept',
		FettleAi.optionOn('summary-draft', 'autoDraft', { contextOptions: answered.contextOptions }) === false);
	const unused = FettleAi.migratePreferences({ version: 1, features: {} });
	check('an auditor who never had summary drafting on gets no automatic drafting',
		FettleAi.optionOn('summary-draft', 'autoDraft', { contextOptions: unused.contextOptions }) === false);
	const current = { version: 2, features: { 'summary-draft': true } };
	check('current preferences are returned as they are', FettleAi.migratePreferences(current, { configFeatures: { 'report-proofread': true } }) === current);
}

// ---- 3. the Workbench dialog ------------------------------------------------

(async () => {
	{
		const kit = await bootAiWorkbench({
			features: { 'summary-draft': true },
			beforeScripts(window) {
				// The gate's switches as they were seeded before version 2.
				const seeded = JSON.parse(window.sessionStorage.getItem('fettleAiConfig'));
				seeded.features = { 'report-proofread': true };
				window.sessionStorage.setItem('fettleAiConfig', JSON.stringify(seeded));
			},
		});
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('opening the Workbench stores version 1 preferences migrated',
			stored.version === 2 && stored.features['report-proofread'] === true
			&& stored.contextOptions['summary-draft'].autoDraft === true, JSON.stringify(stored));
		check('the migrated preferences carry no key', !JSON.stringify(stored).includes(kit.FIXTURE_KEY));
		await kit.close();
	}
	{
		// Opened without the gate's session copy, the switches it supplied
		// cannot be read yet, so the version 1 store is left for a later
		// load to migrate with them; the migration still applies meanwhile.
		const kit = await bootAiWorkbench({ features: { 'summary-draft': true }, withKey: false });
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('without a session copy the version 1 store is not rewritten', stored.version === 1, JSON.stringify(stored));
		openSettingsPage(kit.document, 'ai');
		await kit.settle(40);
		check('and automatic drafting is still kept for the auditor who had summary drafting on',
			kit.document.querySelector('.ai-settings-overlay .ai-context-option[data-feature="summary-draft"][value="autoDraft"]')?.checked === true);
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({ features: {}, coach: null });
		openSettingsPage(kit.document, 'ai');
		await kit.settle(40);
		const dialog = () => kit.document.querySelector('.ai-settings-overlay');
		const allOn = () => dialog().querySelector('[data-act="all-on"]');
		check('Writing help offers Turn on all', !!allOn() && allOn().closest('[data-ai-card]').dataset.aiCard === 'writing');
		check('a configured service starts with no feature on',
			Array.from(dialog().querySelectorAll('.ai-feature-toggle, #ai-coach')).every(box => !box.checked)
			&& !FettleAi.featuresForProduct('workbench').some(entry => FettleAi.featureEnabled(FettleAi.resolveConfig({
				preferences: JSON.parse(kit.window.localStorage.getItem('a11yAiSettings')),
				sessionConfig: JSON.parse(kit.window.sessionStorage.getItem('fettleAiConfig')),
			}), entry.id)), Array.from(dialog().querySelectorAll('.ai-feature-toggle')).filter(box => box.checked).map(box => box.value).join());
		const pressed = allOn();
		pressed.focus();
		kit.click(pressed);
		await kit.settle(60);
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('it saves every writing feature on, and leaves the page checks and the coach off',
			stored.enabled === true && stored.coach !== true
			&& FettleAi.featuresForProduct('workbench').every(entry => (stored.features[entry.id] === true) === (entry.family === 'writing')), JSON.stringify(stored));
		check('automatic summary drafting stays off',
			FettleAi.optionOn('summary-draft', 'autoDraft', { contextOptions: stored.contextOptions }) === false
			&& dialog().querySelector('.ai-context-option[value="autoDraft"]')?.checked === false);
		check('the card says what is on', writingStatus(kit) === PAGE.allOnDone, writingStatus(kit));
		check('with everything on, the same button turns it all off and keeps focus',
			!allOn() && pressed.isConnected && pressed.dataset.act === 'all-off' && kit.document.activeElement === pressed);
		kit.click(pressed);
		await kit.settle(60);
		check('and turning it all off is stored',
			!Object.values(JSON.parse(kit.window.localStorage.getItem('a11yAiSettings')).features || {}).includes(true)
			&& writingStatus(kit) === PAGE.allOffDone, writingStatus(kit));
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({ features: {}, withKey: false });
		openSettingsPage(kit.document, 'ai');
		await kit.settle(40);
		kit.click(kit.document.querySelector('.ai-settings-overlay [data-act="all-on"]'));
		await kit.settle(60);
		check('without a key, Turn on all says the connection comes next',
			writingStatus(kit) === `${PAGE.allOnDone} ${PAGE.needsConnection}`, writingStatus(kit));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	if (failures) {
		console.log(`\nFAILED (${failures})`);
		process.exit(1);
	}
	console.log('\nAll AI opt-in checks passed.');
	process.exit(0);
})();
