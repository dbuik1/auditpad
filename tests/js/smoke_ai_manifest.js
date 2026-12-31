// Focused smoke for the AI feature manifest.
//
// The manifest is the ceiling on what any AI feature may send. Settings can
// narrow it; nothing can widen it. This file is that rule's enforcement:
// every entry is complete, every declaration is consistent with the fields
// it names, every narrowing option sits inside its own feature's ceiling,
// and both products carry plain-words copy for everything their own features
// would send.
//
// It also pins the declarations the product holds to: summary drafting may
// include the auditor's evidence notes and does so by default; a feature that
// sends images carries its own opt-in beside the master switch; and AI
// assistance splits into two families, with every Testing coach feature gated
// by the coach switch and the coach pass held to what the check already
// holds.
//
// Run: node tests/js/smoke_ai_manifest.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const ScannerContent = require(path.join(ROOT, 'extension', 'shared', 'copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('AI feature manifest');

const features = FettleAi.AI_FEATURES;
check('the manifest carries the seeded features of both products', features.length >= 11);
check('feature ids are unique', new Set(features.map(entry => entry.id)).size === features.length);

// ---- 1. Every declaration is complete and self-consistent ---------------

features.forEach(entry => {
	const complete = typeof entry.id === 'string' && entry.id
		&& ['workbench', 'scanner'].includes(entry.product)
		&& Array.isArray(entry.sends) && entry.sends.length
		&& Array.isArray(entry.excludes)
		&& typeof entry.sendsPageContent === 'boolean'
		&& typeof entry.sendsPixels === 'boolean'
		&& typeof entry.sendsUrls === 'boolean'
		&& typeof entry.vision === 'boolean'
		&& Number.isInteger(entry.cap.items) && Number.isInteger(entry.cap.charsPerItem)
		&& Number.isInteger(entry.promptVersion);
	check(`${entry.id} declares a product, its fields, its data flags and its cap`, complete, JSON.stringify(entry));
	check(`${entry.id} starts switched off`, entry.defaultEnabled === false);
	check(`${entry.id} is frozen against a runtime edit`, Object.isFrozen(entry) && Object.isFrozen(entry.sends));
	check(`${entry.id} declares nothing it also excludes`,
		entry.excludes.every(field => !entry.sends.includes(field)),
		entry.excludes.filter(field => entry.sends.includes(field)).join(', '));
	check(`${entry.id} routes a pixel feature through its own opt-in`,
		entry.optIn === (entry.sendsPixels ? 'pixels' : 'text'));
	check(`${entry.id} only sends pixels with a model that can read them`,
		!entry.sendsPixels || entry.vision === true);
	entry.options.forEach(option => {
		check(`${entry.id} keeps its ${option.id} option inside its own ceiling`,
			option.fields.every(field => entry.sends.includes(field)), option.fields.join(', '));
		check(`${entry.id} only lets its ${option.id} option clear a flag it declares`,
			option.clears.every(flag => entry[flag] === true), option.clears.join(', '));
	});
});

// ---- 2. Narrowing can only narrow ---------------------------------------

features.forEach(entry => {
	const everythingOff = { contextOptions: { [entry.id]: {} } };
	entry.options.forEach(option => { everythingOff.contextOptions[entry.id][option.id] = false; });
	const everythingOn = { contextOptions: { [entry.id]: {} } };
	entry.options.forEach(option => { everythingOn.contextOptions[entry.id][option.id] = true; });
	const narrowed = FettleAi.contextFieldsFor(entry.id, everythingOff);
	const widest = FettleAi.contextFieldsFor(entry.id, everythingOn);
	check(`${entry.id} cannot be widened past its declaration by any setting`,
		widest.every(field => entry.sends.includes(field)) && widest.length <= entry.sends.length);
	check(`${entry.id} drops every optional field when they are all switched off`,
		narrowed.length === entry.sends.length - entry.options.reduce((total, option) => total + option.fields.length, 0));
	const flags = FettleAi.effectiveDeclaration(entry.id, everythingOff);
	check(`${entry.id} claims no data flag its narrowed field list cannot carry`,
		Object.keys(flags).every(flag => !flags[flag] || entry[flag] === true));
});

// A stored setting naming a feature or an option the manifest does not hold
// is ignored rather than believed.
const stray = { contextOptions: { 'summary-draft': { notAnOption: false }, 'gone-feature': { x: false } } };
check('a stored choice for an option that no longer exists changes nothing',
	FettleAi.contextFieldsFor('summary-draft', stray).length === FettleAi.contextFieldsFor('summary-draft').length);
check('an unregistered feature resolves to no fields at all',
	FettleAi.contextFieldsFor('gone-feature', stray).length === 0);

// ---- 3. Summary drafting: evidence notes on by default -------------------

const summary = FettleAi.featureById('summary-draft');
check('summary drafting may include the auditor’s evidence notes',
	summary.sends.includes('evidenceNotes'));
check('summary drafting includes the evidence notes unless the auditor says otherwise',
	FettleAi.optionOn('summary-draft', 'evidenceNotes') === true);
check('summary drafting offers a switch for the evidence notes',
	summary.options.some(option => option.id === 'evidenceNotes'));
check('turning the evidence notes off keeps them out of the field list',
	!FettleAi.contextFieldsFor('summary-draft', { contextOptions: { 'summary-draft': { evidenceNotes: false } } }).includes('evidenceNotes'));
// The summary is written from the queue's issues with their criteria, how
// widely each was found and its severity, the checks not tested, what changed
// since the last audit, the recorded compliance status, the standard and the
// test date. The service's name stays out until the auditor switches it on,
// and the report headings are not sent at all.
check('summary drafting may be sent the data an opening and a scope paragraph are written from',
	['draftPart', 'entryCriteria', 'entryBreadth', 'entrySeverity', 'notTested', 'nowPassing', 'newlyFailing', 'unchangedCount', 'auditDates',
		'complianceStatus', 'auditStandard', 'testDate', 'serviceName'].every(field => summary.sends.includes(field))
	&& !summary.sends.includes('reportHeadings'));
check('the service name is left out of a summary until the auditor switches it on',
	FettleAi.optionOn('summary-draft', 'serviceName') === false
	&& !FettleAi.contextFieldsFor('summary-draft').includes('serviceName')
	&& FettleAi.contextFieldsFor('summary-draft', { contextOptions: { 'summary-draft': { serviceName: true } } }).includes('serviceName'));
check('what changed since the last audit travels behind one switch, with both dates',
	JSON.stringify((summary.options.find(option => option.id === 'retestChanges') || {}).fields)
		=== JSON.stringify(['nowPassing', 'newlyFailing', 'unchangedCount', 'auditDates']));
{
	const auto = summary.options.find(option => option.autoRun);
	check('summary drafting runs on its own only once the auditor switches that on',
		!!auto && auto.id === 'autoDraft' && FettleAi.optionOn('summary-draft', 'autoDraft') === false
		&& FettleAi.optionOn('summary-draft', 'autoDraft', { contextOptions: { 'summary-draft': { autoDraft: true } } }) === true);
}
check('no feature sends without a press by default',
	features.every(entry => entry.options.every(option => !(option.autoRun && option.defaultOn))));
check('no feature sends a page address or a contact detail',
	features.every(entry => !entry.sends.includes('pageAddresses') && !entry.sends.includes('contactDetails')));

// ---- 3a. Styled writing features: optional audit fields ------------------
//
// The five styled writing features below may be sent more of what the audit
// holds, each field behind its own switch, and they declare the example texts
// and the team's wording preferences that travel beside the task.

const STYLED = {
	'summary-draft': ['browserNotes', 'contentOrigin'],
	'finding-description-draft': ['expected', 'details', 'browserNotes', 'contentOrigin'],
	'action-point-phrasing': ['contentOrigin'],
	'statement-issue-description': [],
	'statement-narrative-draft': ['contentOrigin'],
};
Object.keys(STYLED).forEach(id => {
	const entry = FettleAi.featureById(id);
	STYLED[id].concat('exampleTexts').forEach(field => {
		check(`${id} declares ${field} and lets the auditor leave it out`,
			entry.sends.includes(field) && entry.options.some(option => option.id === field && option.defaultOn && option.fields.join() === field)
			&& !FettleAi.contextFieldsFor(id, { contextOptions: { [id]: { [field]: false } } }).includes(field));
	});
	check(`${id} declares the team's wording preferences`, entry.sends.includes('writingStyle'));
	check(`${id} still sends no page content, web address or image`, !entry.sendsPageContent && !entry.sendsUrls && !entry.sendsPixels);
	check(`${id} still keeps page addresses, contact details and screenshots outside its ceiling`,
		['pageAddresses', 'screenshots'].every(field => entry.excludes.includes(field)));
});
// The statement drafts send what the auditor typed about a fix, and the
// counts and tool names behind the testing method, and nothing that names a
// page.
const statementIssue = FettleAi.featureById('statement-issue-description');
check('the statement issue draft declares the planned fix and who controls it',
	['plannedFix', 'controlledBy'].every(field => statementIssue.sends.includes(field)),
	statementIssue.sends.join(', '));
const statementNarrative = FettleAi.featureById('statement-narrative-draft');
check('the statement wording draft declares the test date, the tools and the size of the sample',
	['testDate', 'toolsUsed', 'sampleSize'].every(field => statementNarrative.sends.includes(field)),
	statementNarrative.sends.join(', '));
check('neither statement draft declares page names, and the sample travels as a size',
	[statementIssue, statementNarrative].every(entry => !entry.sends.includes('samplePageNames') && !entry.sends.includes('samplePages')));
check('every field a statement draft declares has a label for the settings list',
	[statementIssue, statementNarrative].every(entry => entry.sends.every(field => typeof WorkbenchCopy.ai.fieldLabels[field] === 'string' && WorkbenchCopy.ai.fieldLabels[field])),
	[statementIssue, statementNarrative].flatMap(entry => entry.sends.filter(field => !WorkbenchCopy.ai.fieldLabels[field])).join(', '));

check('page names stay in the summary and finding declarations',
	['summary-draft', 'finding-description-draft'].every(id => FettleAi.featureById(id).sends.includes('samplePageNames')));
check('the supplements are the two fields that are not audit data',
	JSON.stringify(FettleAi.SUPPLEMENT_FIELDS) === JSON.stringify(['writingStyle', 'exampleTexts']));

// ---- 3b. The field gaps the declaration once had ------------------------
//
// Each of these is a field the evaluator's own judgement rests on, and each
// was missing from the declaration while the builder had the data in hand. A
// removal here is a request that quietly loses the evidence it judges by.

const tabStops = FettleAi.featureById('tab-stop-flag-review');
check('a trap verdict is told which controls the cycle runs between',
	tabStops.sends.includes('trapSelectors'));
check('a tab-stop verdict is told which frame recorded each stop',
	tabStops.sends.includes('frameToken'));

const linkText = FettleAi.featureById('link-text-second-opinion');
check('the link-text second opinion is told why the scan flagged each link',
	linkText.sends.includes('detectorNote'));

const languageOfParts = FettleAi.featureById('language-of-parts');
check('language-of-parts sends the passages themselves, each carrying its own identifier',
	languageOfParts.sends.includes('textRuns'));
// The identifier rides inside each text run rather than as a field of its own,
// so this pins the builder that puts it there and the verifier that checks it.
const scannerAi = fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'ai-scanner.js'), 'utf8');
check('every passage travels under a stable run identifier',
	/run_id:\s*text\(run\.id\)\s*\|\|\s*`run-\$\{index\}`/.test(scannerAi));
check('a verdict carrying another passage’s identifier is dropped',
	/if \(text\(item\.run_id\) !== text\(entry\.id \|\| `run-\$\{index\}`\)\) return;/.test(scannerAi));

// ---- 3c. The two families and the coach gate ----------------------------
//
// AI assistance has two families. Writing help only ever words what the
// auditor reads; the Testing coach family is every feature that reads the
// page, the evidence or the sample and offers a judgement or a testing
// instruction, and it is offered only while the coach switch is on.

const COACH_FAMILY = [
	'review-item-disposition', 'answer-cross-check', 'evidence-gap-sweep', 'testing-coach',
	'tab-stop-flag-review', 'link-text-second-opinion', 'page-title-quality', 'language-of-parts',
	'page-language-check', 'heading-outline-quality', 'error-message-quality', 'consistency-flag-review',
	'sample-coverage-advisor', 'needs-review-triage', 'accessible-name-quality', 'sensory-instruction-check',
	'code-view-reading', 'check-guidance', 'table-semantics', 'alt-text-context-check',
	'alt-text-vision-check', 'scanner-testing-coach',
];
features.forEach(entry => {
	check(`${entry.id} belongs to one family`, FettleAi.FAMILIES.includes(entry.family), String(entry.family));
});
const builtFeatures = features.filter(entry => entry.built);
check('the Testing coach family is exactly the checking features',
	JSON.stringify(builtFeatures.filter(entry => entry.family === 'coach').map(entry => entry.id).sort())
		=== JSON.stringify(COACH_FAMILY.slice().sort()),
	builtFeatures.filter(entry => entry.family === 'coach').map(entry => entry.id).join(', '));

// ---- 3d. A feature declared ahead of its runner -------------------------
//
// An unbuilt entry keeps its full declaration, checked above like every
// other, but no product offers it: it reaches no settings row, no settings
// import, and no request, whatever the stored switches say. Every declared
// feature has its runner now, so none is unbuilt.

const UNBUILT = [];
features.forEach(entry => {
	check(`${entry.id} says whether it is built`, typeof entry.built === 'boolean');
});
check('exactly the expected features are marked unbuilt',
	JSON.stringify(features.filter(entry => !entry.built).map(entry => entry.id).sort()) === JSON.stringify(UNBUILT.slice().sort()),
	features.filter(entry => !entry.built).map(entry => entry.id).join(', '));
const unbuilt = features.filter(entry => !entry.built);
check('no product\'s feature list, and so no settings row, carries an unbuilt feature',
	['workbench', 'scanner'].every(product => FettleAi.featuresForProduct(product).every(entry => entry.built))
	&& unbuilt.every(entry => !FettleAi.featuresForProduct(entry.product).some(offered => offered.id === entry.id)));
check('every built feature is in its own product\'s feature list',
	builtFeatures.every(entry => FettleAi.featuresForProduct(entry.product).some(offered => offered.id === entry.id)));

const everyFeatureOn = {};
features.forEach(entry => { everyFeatureOn[entry.id] = true; });
const coachFeatures = builtFeatures.filter(entry => entry.family === 'coach');
const gateConfig = coach => FettleAi.resolveConfig({
	preferences: Object.assign({ enabled: true, baseUrl: 'https://ai.example.test/v1', model: 'example-model', features: everyFeatureOn, pixelsEnabled: true },
		coach === undefined ? {} : { coach }),
	sessionConfig: { apiKey: 'sk-not-a-real-key-0000', keyOrigin: 'https://ai.example.test', source: 'settings' },
});
check('with the coach never answered, no coach feature is offered, whatever its own switch says',
	features.filter(entry => entry.family === 'coach').every(entry => !FettleAi.featureEnabled(gateConfig(undefined), entry.id)));
check('with the coach declined, no coach feature is offered',
	features.filter(entry => entry.family === 'coach').every(entry => !FettleAi.featureEnabled(gateConfig(false), entry.id)));
check('with the coach on, every built coach feature switched on is offered',
	coachFeatures.every(entry => FettleAi.featureEnabled(gateConfig(true), entry.id)));
check('an unbuilt feature is never offered, with every switch on and images allowed',
	unbuilt.every(entry => !FettleAi.featureEnabled(gateConfig(true), entry.id)));

// The image reading is built, sends pixels only under its own consent, one
// image a request, and declares every field its builder sends.
const vision = FettleAi.featureById('alt-text-vision-check');
check('the image reading is built, a Scanner coach feature, and sends pixels under the pixels opt-in',
	vision.built === true && vision.product === 'scanner' && vision.family === 'coach'
	&& vision.sendsPixels === true && vision.optIn === 'pixels' && vision.sendsUrls === false && vision.cap.items === 1);
const pixelsOff = FettleAi.resolveConfig({
	preferences: { enabled: true, baseUrl: 'https://ai.example.test/v1', model: 'example-model', features: everyFeatureOn, coach: true, pixelsEnabled: false },
	sessionConfig: { apiKey: 'sk-not-a-real-key-0000', keyOrigin: 'https://ai.example.test', source: 'settings' },
});
check('the image reading is not offered while images are not allowed',
	!FettleAi.featureEnabled(pixelsOff, vision.id) && FettleAi.featureEnabled(gateConfig(true), vision.id));
check('the image reading excludes image and page addresses and screenshots',
	['imageAddresses', 'pageAddresses', 'screenshots'].every(field => vision.excludes.includes(field)));
const textOnly = FettleAi.featureById('alt-text-context-check');
check('the image reading sends every field the text-only check sends, and the description text besides',
	textOnly.sends.every(field => vision.sends.includes(field))
	&& vision.sends.filter(field => !textOnly.sends.includes(field)).sort().join(',') === 'imageDescriptions,imagePixels');
{
	const ScannerAiScanner = require(path.join(ROOT, 'extension', 'shared', 'ai-scanner.js'));
	const built = ScannerAiScanner.buildAltTextVisionContext({ alt: 'A chart', describedBy: 'Sales rose', fileName: 'chart.png' }, 'A page', gateConfig(true), 'en', 2);
	check('the image reading\'s builder sends only declared fields, and never the pixels as context',
		Object.keys(built.context).length > 0 && Object.keys(built.context).every(field => vision.sends.includes(field))
		&& !Object.prototype.hasOwnProperty.call(built.context, 'imagePixels'),
		Object.keys(built.context).join(', '));
	const textBuilt = ScannerAiScanner.buildAltTextContext([{ alt: 'A chart', describedBy: 'Sales rose' }], 'A page', gateConfig(true), 'en');
	check('the text-only check still sends no description field',
		!Object.prototype.hasOwnProperty.call(textBuilt.context, 'imageDescriptions'));
}
check('Writing help is offered whether the coach is on or off',
	builtFeatures.filter(entry => entry.family === 'writing').every(entry =>
		FettleAi.featureEnabled(gateConfig(undefined), entry.id) && FettleAi.featureEnabled(gateConfig(true), entry.id)));
check('the coach switch is read from the stored preferences alone',
	FettleAi.resolveConfig({ preferences: {}, sessionConfig: { coach: true }, globalConfig: { coach: true } }).coach === false);
check('the grounding resolves to the WCAG sources until the auditor picks another',
	gateConfig(true).coachGrounding === 'wcag-sources' && FettleAi.DEFAULT_COACH_GROUNDING === 'wcag-sources');
check('a stored grounding choice is kept, whichever mode it names',
	['curated', 'wcag-sources', 'model'].every(mode => FettleAi.resolveConfig({ preferences: { coachGrounding: mode } }).coachGrounding === mode));
check('every declared grounding mode is available, and a value that names none resolves to the default',
	FettleAi.COACH_GROUNDINGS.every(mode => FettleAi.COACH_GROUNDINGS_AVAILABLE.includes(mode))
	&& FettleAi.resolveConfig({ preferences: { coachGrounding: 'somewhere-else' } }).coachGrounding === 'wcag-sources');

// The coach pass sends what the check already holds and what the check
// features already declare. The two fields no other feature declares are
// product text bundled with the Workbench, not audit data: the curated
// exceptions for the check's own criteria, and passages of WCAG 2.2 and its
// Understanding documents.
const coachPass = FettleAi.featureById('testing-coach');
check('the coach pass is a Workbench feature of the coach family',
	!!coachPass && coachPass.product === 'workbench' && coachPass.family === 'coach');
const declaredElsewhere = new Set(FettleAi.featuresForProduct('workbench')
	.filter(entry => entry.id !== 'testing-coach')
	.flatMap(entry => entry.sends));
check('every field the coach pass sends is declared by another Workbench feature, but the two kinds of bundled grounding text',
	coachPass.sends.filter(field => !declaredElsewhere.has(field)).join(',') === 'groundingEntries,wcagPassages',
	coachPass.sends.filter(field => !declaredElsewhere.has(field)).join(', '));
check('the coach pass sends no page content, no web address and no image',
	!coachPass.sendsPageContent && !coachPass.sendsUrls && !coachPass.sendsPixels);
check('the fields still awaiting approval stay outside the coach pass',
	['expected', 'details', 'recommendation', 'samplePageNames', 'evidenceNotes'].every(field => coachPass.excludes.includes(field))
	&& !coachPass.sends.includes('pageScopeCount'));
check('the findings mapped to the same criteria can be left out of the coach pass',
	coachPass.options.some(option => option.id === 'findingDescriptions' && option.defaultOn));

// The Scanner's coach pass is the same pass over what a Scanner answer holds:
// the check, the answer, the criteria, the report wording, whether a
// screenshot is attached and the findings logged against it – never the
// answer's note, the sample pages, a snippet of the page or an address.
const scannerCoachPass = FettleAi.featureById('scanner-testing-coach');
check('the Scanner coach pass is a Scanner feature of the coach family',
	!!scannerCoachPass && scannerCoachPass.product === 'scanner' && scannerCoachPass.family === 'coach' && scannerCoachPass.built);
check('the Scanner coach pass sends only fields the Workbench coach pass declares',
	!!scannerCoachPass && scannerCoachPass.sends.every(field => coachPass.sends.includes(field)),
	scannerCoachPass ? scannerCoachPass.sends.filter(field => !coachPass.sends.includes(field)).join(', ') : 'missing');
check('the Scanner coach pass carries no structured failure fields, which a Scanner answer does not hold',
	!!scannerCoachPass && ['component', 'observed', 'impact'].every(field => !scannerCoachPass.sends.includes(field)));
check('the Scanner coach pass sends no page content, no web address and no image',
	!!scannerCoachPass && !scannerCoachPass.sendsPageContent && !scannerCoachPass.sendsUrls && !scannerCoachPass.sendsPixels);
check('the Scanner coach pass leaves out the answer\'s note, the sample pages and the page markup',
	!!scannerCoachPass && ['evidenceNotes', 'samplePageNames', 'elementSnippets', 'pageAddresses', 'screenshots'].every(field => scannerCoachPass.excludes.includes(field)));
check('the Scanner coach pass shares the Workbench pass’s prompt version, cap and finding option',
	!!scannerCoachPass && scannerCoachPass.promptVersion === coachPass.promptVersion
	&& JSON.stringify(scannerCoachPass.cap) === JSON.stringify(coachPass.cap)
	&& scannerCoachPass.options.some(option => option.id === 'findingDescriptions' && option.defaultOn));

// ---- 4. Both products carry copy for what their own features send -------

const workbenchCopy = WorkbenchCopy.ai;
FettleAi.featuresForProduct('workbench').forEach(entry => {
	check(`the Workbench names the ${entry.id} feature in plain words`,
		typeof workbenchCopy.featureLabels[entry.id] === 'string' && workbenchCopy.featureLabels[entry.id].length > 0);
	entry.sends.forEach(field => {
		check(`the Workbench names what ${entry.id} sends as ${field}`,
			typeof workbenchCopy.fieldLabels[field] === 'string' && workbenchCopy.fieldLabels[field].length > 0);
	});
});

const scannerPanel = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.js'), 'utf8');
FettleAi.featuresForProduct('scanner').forEach(entry => {
	check(`the Scanner panel names the ${entry.id} feature`, scannerPanel.includes(`'${entry.id}': contentText('ai.panel.feature.`));
	// The panel's field-label table is read from source: the disclosure that
	// renders it needs a booted panel with the feature switched on. Two fields
	// that carry one concept share one label key, so the key is read from the
	// table rather than assumed from the field's name.
	entry.sends.forEach(field => {
		const mapped = new RegExp(`\\b${field}: contentText\\('(ai\\.panel\\.field\\.[A-Za-z]+)'\\)`).exec(scannerPanel);
		const key = mapped ? mapped[1] : '';
		check(`the Scanner names what ${entry.id} sends as ${field}`,
			Boolean(key) && Object.prototype.hasOwnProperty.call(ScannerContent.CATALOGUE, key), key || 'no label in the panel');
	});
});

// ---- 5. Every error the client can raise has a sentence ------------------

FettleAi.ERROR_CODES.forEach(code => {
	check(`the Workbench has wording for the ${code} failure`,
		Object.prototype.hasOwnProperty.call(workbenchCopy.errors, code));
});

// ---- 6. Every request site names a registered feature --------------------

const callSites = [];
[path.join('app', 'script.js'), path.join('extension', 'sidepanel', 'sidepanel.js'), path.join('extension', 'background', 'service-worker.js')].forEach(file => {
	const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
	Array.from(source.matchAll(/\bfeature:\s*'([^']+)'/g)).forEach(match => callSites.push([file, match[1]]));
});
const unregistered = callSites.filter(([, id]) => !FettleAi.featureById(id));
check('every AI request in either product names a registered feature',
	unregistered.length === 0, unregistered.map(entry => entry.join(': ')).join(', '));

// ---- 7. Writing roles and the writing mode --------------------------------
//
// Every writing feature says what it does to wording, and the writing mode
// reads that: Proofread only offers no drafting feature.

features.forEach(entry => {
	if (entry.family === 'writing') {
		check(`${entry.id} names what it does to wording`, FettleAi.WRITING_ROLES.includes(entry.writingRole), String(entry.writingRole));
	} else {
		check(`${entry.id} is not a writing feature and names no writing role`, entry.writingRole === null);
	}
	entry.options.forEach(option => {
		check(`${entry.id} declares whether its ${option.id} option runs the feature on its own`, typeof option.autoRun === 'boolean');
		if (option.autoRun) {
			check(`${entry.id} lets only a drafting feature run on its own, through an option that narrows nothing`,
				entry.writingRole === 'draft' && !option.fields.length && !option.clears.length);
		}
	});
	check(`${entry.id} offers at most one way to run on its own`, entry.options.filter(option => option.autoRun).length <= 1);
});
check('the writing modes are house style, the default, and proofread only',
	JSON.stringify(FettleAi.WRITING_MODES) === JSON.stringify(['house-style', 'proofread']) && FettleAi.DEFAULT_WRITING_MODE === 'house-style'
	&& FettleAi.writingModeFor('proofread') === 'proofread' && FettleAi.writingModeFor('') === 'house-style' && FettleAi.writingModeFor('rewrite-everything') === 'house-style');
check('Proofread only offers no drafting feature and every other feature',
	features.every(entry => FettleAi.featureOfferedInMode(entry, 'proofread') === (entry.family !== 'writing' || entry.writingRole !== 'draft'))
	&& features.every(entry => FettleAi.featureOfferedInMode(entry.id, 'house-style'))
	&& !FettleAi.featureOfferedInMode('summary-draft', 'proofread') && FettleAi.featureOfferedInMode('criterion-prose-polish', 'proofread')
	&& FettleAi.featureOfferedInMode('report-proofread', 'proofread') && FettleAi.featureOfferedInMode('page-state-naming', 'proofread')
	&& !FettleAi.featureOfferedInMode('gone-feature', 'house-style'));
check('the writing mode is a stored preference, read as the default when unset or unknown',
	FettleAi.resolveConfig({ preferences: { writingMode: 'proofread' } }).writingMode === 'proofread'
	&& FettleAi.resolveConfig({ preferences: {} }).writingMode === 'house-style'
	&& FettleAi.resolveConfig({ preferences: { writingMode: 'x' }, sessionConfig: { writingMode: 'proofread' } }).writingMode === 'house-style');

console.log(failures ? `\nFAILED (${failures})` : '\nAll AI feature manifest checks passed');
process.exit(failures ? 1 : 0);
