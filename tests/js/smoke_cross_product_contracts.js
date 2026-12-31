/* Focused smoke for Workbench↔Scanner contracts kept equal by convention.
   The Workbench cannot load extension files at runtime and the extension
   cannot load root files, so these pairs are parallel implementations –
   this smoke is what stops them drifting apart silently.
   Run: node tests/js/smoke_cross_product_contracts.js */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { orderedIn, orderingDetail } = require('./helpers/ordering.js');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchEvidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));
const ScannerSamplePlan = require(path.join(ROOT, 'extension', 'shared', 'sample-plan.js'));
const AuditQuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
const ElementDetect = require(path.join(ROOT, 'extension', 'shared', 'element-detect.js'));
const AuthoringDetect = require(path.join(ROOT, 'extension', 'shared', 'authoring-detect.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

// 1. URL normalisation: merge-import page matching (Workbench) and
// sample-plan/coverage matching (Scanner) must recognise the same URLs as
// the same page, or imports create duplicate sample pages.
const URL_CASES = [
	'https://www.Example.org/Library/',
	'https://www.example.org/library',
	'https://www.example.org/library#main',
	'  https://www.example.org/library/  ',
	'https://www.example.org/library///',
	'https://www.example.org/search?q=Books',
	'HTTPS://WWW.EXAMPLE.ORG/SEARCH?Q=BOOKS#results',
	'',
	null,
	'not a url',
];
const urlDisagreements = URL_CASES.filter(
	value => WorkbenchEvidence.normaliseImportUrl(value) !== ScannerSamplePlan.normalisePageUrl(value)
);
check(urlDisagreements.length === 0,
	`URL normalisation agrees between merge-import and the sample plan${urlDisagreements.length ? ` (disagrees on: ${JSON.stringify(urlDisagreements)})` : ''}`);

// 2. Element-type ids: the Scanner's detection list must match the shared
// bank's element-inventory table exactly and in order, or detected elements
// stop reaching the Workbench inventory.
const bankElementIds = AuditQuestionBank.elementTypes.map(type => type.id);
check(JSON.stringify(ElementDetect.ELEMENT_TYPE_IDS) === JSON.stringify(bankElementIds),
	'the Scanner detection ids equal the question-bank element-type table, in order');

// 3. Authoring capability ids: two-way, not subset – a bank capability with
// no detector, or a detector for a removed capability, both drift silently
// otherwise. Detection deliberately covers only the detectable capabilities,
// so the check is: every detector id exists in the bank, and every
// detectable bank id keeps its detector.
const bankCapabilityIds = AuditQuestionBank.authoringCapabilities.map(capability => capability.id);
check(AuthoringDetect.CAPABILITY_IDS.every(id => bankCapabilityIds.includes(id)),
	'every authoring detector id exists in the question bank');
check(JSON.stringify(AuthoringDetect.CAPABILITY_IDS)
	=== JSON.stringify(bankCapabilityIds.filter(id => AuthoringDetect.CAPABILITY_IDS.includes(id))),
	'authoring detector ids follow the question-bank order with no stale entries');

// 4. Finding aggregation keys: the Scanner's export dedupe and the
// Workbench's multi-browser merge matching build their criteria key with
// the same expression. They live in different runtimes, so the shared
// expression is pinned at source level. The Workbench's half lives in
// workbench-evidence.js, which holds the merge rules.
const CRITERIA_KEY_EXPRESSION = /\.map\(c => c\.wcag\)\.sort\(\)\.join\(','\)/;
const mergeSource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const exportSource = fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'export.js'), 'utf8');
check(CRITERIA_KEY_EXPRESSION.test(mergeSource),
	'the merge-import criteria key uses the shared expression');
check(CRITERIA_KEY_EXPRESSION.test(exportSource),
	'the export dedupe criteria key uses the shared expression');

// 5. The criterion ↔ question mapping is authored once in the shared bank.
// Every mapped question must exist in the checklist, every criterion must
// exist in the WCAG catalogue, and the derived question→criteria view must
// be a faithful inversion of the authored criterion→questions map.
const WorkbenchUtils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
const bankQuestionIds = new Set();
Object.values(AuditQuestionBank.checklistConfig).flat().forEach(question => {
	bankQuestionIds.add(question.id);
	if (question.subQuestion) bankQuestionIds.add(question.subQuestion.id);
});
const knownCriteria = new Set(WorkbenchUtils.wcagCriteria.map(entry => entry.value));
const mapEntries = Object.entries(AuditQuestionBank.criterionQuestionMap);
check(mapEntries.length > 0, 'the shared criterion-question map is present in the bank');
check(mapEntries.every(([criterion]) => knownCriteria.has(criterion)),
	'every mapped criterion exists in the WCAG catalogue');
check(mapEntries.every(([, ids]) => ids.every(id => bankQuestionIds.has(id))),
	'every mapped question id exists in the checklist');
check((() => {
	const rebuilt = {};
	mapEntries.forEach(([criterion, ids]) => ids.forEach(id => {
		if (!rebuilt[id]) rebuilt[id] = [];
		if (!rebuilt[id].includes(criterion)) rebuilt[id].push(criterion);
	}));
	return JSON.stringify(rebuilt) === JSON.stringify(AuditQuestionBank.questionCriteriaMap);
})(), 'the derived question→criteria view is a faithful inversion of the map');
// A criterion with only relating checks can be settled only by a result the
// auditor sets by hand. The bank leaves 1.4.10 and 1.4.13 to them.
const undecided = WorkbenchUtils.wcagCriteria.filter(entry => entry.level !== 'AAA')
	.filter(entry => !(AuditQuestionBank.criterionQuestionMap[entry.value] || [])
		.some(id => AuditQuestionBank.decidedCriteria(id).includes(entry.value)))
	.map(entry => entry.value);
check(undecided.join() === '1.4.10,1.4.13', 'every A and AA criterion but 1.4.10 and 1.4.13 keeps a check that can settle it', undecided.join(', '));

// 6. report-prose.js ships as two copies — the Workbench loads the root
// file, the Scanner loads extension/shared/report-prose.js — and the pass
// text and provenance rules must be identical in both products. Like the
// question-bank mirror, the copies must stay byte-identical until an
// ownership migration says otherwise.
check(fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8')
	=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'report-prose.js'), 'utf8'),
	'app/report-prose.js and extension/shared/report-prose.js are byte-identical (if this fails, run node tools/sync-mirrors.js)');

// 7. fettle-ai.js is mirrored for the same reason and with a sharper edge:
// injection hygiene, independent response validation, the rate-limit policy
// and the provenance stamp all fail silently when the two products disagree.
check(fs.readFileSync(path.join(ROOT, 'app', 'fettle-ai.js'), 'utf8')
	=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'fettle-ai.js'), 'utf8'),
	'app/fettle-ai.js and extension/shared/fettle-ai.js are byte-identical (if this fails, run node tools/sync-mirrors.js)');

// 7a. The model catalogue built on it is mirrored on the same terms, and each
// product loads it after the client it depends on and before the code that
// draws its lists. Load order is read from the page source because no run
// of a single product shows the other's script list.
check(fs.readFileSync(path.join(ROOT, 'app', 'ai-model-catalogue.js'), 'utf8')
	=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'ai-model-catalogue.js'), 'utf8'),
	'app/ai-model-catalogue.js and extension/shared/ai-model-catalogue.js are byte-identical (if this fails, run node tools/sync-mirrors.js)');
{
	const scriptOrder = (file, prefix) => Array.from(fs.readFileSync(path.join(ROOT, file), 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.matchAll(/<script src="([^"]+)"/g), match => match[1].replace(prefix, ''));
	const workbench = scriptOrder('index.html', '');
	const panel = scriptOrder(path.join('extension', 'sidepanel', 'sidepanel.html'), '../shared/');
	check(orderedIn(workbench, 'app/fettle-ai.js', 'app/ai-model-catalogue.js', 'app/script.js'),
		'the Workbench loads ai-model-catalogue.js after fettle-ai.js and before script.js', orderingDetail(workbench, 'app/fettle-ai.js', 'app/ai-model-catalogue.js', 'app/script.js'));
	check(orderedIn(panel, 'fettle-ai.js', 'ai-model-catalogue.js', 'sidepanel.js'),
		'the Scanner panel loads ai-model-catalogue.js after fettle-ai.js and before sidepanel.js', orderingDetail(panel, 'fettle-ai.js', 'ai-model-catalogue.js', 'sidepanel.js'));
}

// 7b. The picker markup is mirrored on the same terms, and each product loads
// it before the code that draws its pickers.
check(fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8')
	=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'picker-markup.js'), 'utf8'),
	'app/picker-markup.js and extension/shared/picker-markup.js are byte-identical (if this fails, run node tools/sync-mirrors.js)');
{
	const scriptOrder = (file, prefix) => Array.from(fs.readFileSync(path.join(ROOT, file), 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.matchAll(/<script src="([^"]+)"/g), match => match[1].replace(prefix, ''));
	const workbench = scriptOrder('index.html', '');
	const panel = scriptOrder(path.join('extension', 'sidepanel', 'sidepanel.html'), '../shared/');
	check(orderedIn(workbench, 'app/ai-model-catalogue.js', 'app/picker-markup.js', 'app/script.js'),
		'the Workbench loads picker-markup.js before script.js', orderingDetail(workbench, 'app/ai-model-catalogue.js', 'app/picker-markup.js', 'app/script.js'));
	check(orderedIn(panel, 'ai-model-catalogue.js', 'picker-markup.js', 'sidepanel.js'),
		'the Scanner panel loads picker-markup.js before sidepanel.js', orderingDetail(panel, 'ai-model-catalogue.js', 'picker-markup.js', 'sidepanel.js'));
}

// 7c. The AI writing style module and the built-in example texts are
// mirrored on the same terms, so a writing feature asked for in either
// product is built from the same task, reply check and examples. The
// Workbench loads the style module after both of its dependencies and the
// example texts it chooses from.
['workbench-ai-style.js', 'ai-exemplars.js'].forEach(name => {
	check(fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')
		=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', name), 'utf8'),
		`app/${name} and extension/shared/${name} are byte-identical (if this fails, run node tools/sync-mirrors.js)`);
});
// 7d. The Testing coach pass is mirrored on the same terms, so a coach note
// in either product is asked for and verified by the same rules, against the
// same exceptions list and the same WCAG sources snapshot.
['wcag-exceptions.js', 'workbench-wcag-retrieval.js', 'workbench-coach.js'].forEach(name => {
	check(fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')
		=== fs.readFileSync(path.join(ROOT, 'extension', 'shared', name), 'utf8'),
		`app/${name} and extension/shared/${name} are byte-identical (if this fails, run node tools/sync-mirrors.js)`);
});
check(fs.readFileSync(path.join(ROOT, 'vendor', 'wcag-sources.js')).equals(fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'wcag-sources.js'))),
	'root vendor/wcag-sources.js and extension/vendor/wcag-sources.js are byte-identical (if this fails, run node tools/sync-mirrors.js)');
{
	const workbench = Array.from(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.matchAll(/<script src="([^"]+)"/g), match => match[1]);
	check(orderedIn(workbench, 'app/report-prose.js', 'app/workbench-ai-style.js', 'app/script.js')
		&& orderedIn(workbench, 'app/fettle-ai.js', 'app/ai-exemplars.js', 'app/workbench-ai-style.js'),
		'the Workbench loads workbench-ai-style.js after report-prose.js, fettle-ai.js and ai-exemplars.js, and before script.js',
		orderingDetail(workbench, 'app/report-prose.js', 'app/workbench-ai-style.js', 'app/script.js'));
}

// 8. The AI key is one concept in two products: the same choice to remember
// it on the device, the same stated cost, and the same three key-state
// sentences. The Workbench owns its copy in workbench-copy.js; the Scanner's
// static labels live in sidepanel.html and its rendered sentences in
// shared/copy.js, so both owners are read here.
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const ScannerContent = require(path.join(ROOT, 'extension', 'shared', 'copy.js'));
const panel = new (require('jsdom').JSDOM)(fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.html'), 'utf8')).window.document;
const remember = panel.getElementById('ai-remember-key');
const descriptions = remember.getAttribute('aria-describedby').split(/\s+/).map(id => panel.getElementById(id).textContent.trim());
[
	['the remember-key label', WorkbenchCopy.ai.rememberKeyLabel, panel.getElementById(remember.getAttribute('aria-labelledby')).textContent.trim()],
	['the remember-key hint', WorkbenchCopy.ai.rememberKeyHint, descriptions[1]],
	['the shared-profile warning', WorkbenchCopy.ai.rememberKeyWarning, descriptions[0]],
	['the key label', WorkbenchCopy.ai.keyLabel, panel.getElementById('ai-key').labels[0].textContent.trim()],
	['the session-key sentence', WorkbenchCopy.ai.keySet, ScannerContent.text('ai.panel.keySet')],
	['the remembered-key sentence', WorkbenchCopy.ai.keySetRemembered, ScannerContent.text('ai.panel.keySetRemembered')],
	['the no-key sentence', WorkbenchCopy.ai.keyMissing, ScannerContent.text('ai.panel.keyMissing')],
	['the pasted page list example', WorkbenchCopy.samplePages.bulkPlaceholder, ScannerContent.text('samplePages.bulkPlaceholder')],
	['the pasted page list hint', WorkbenchCopy.samplePages.bulkHint, ScannerContent.text('samplePages.bulkHint')],
].forEach(([name, workbench, scanner]) => {
	check(typeof workbench === 'string' && workbench.length > 0 && workbench === scanner,
		`${name} reads the same in both products${workbench === scanner ? '' : ` (Workbench: ${JSON.stringify(workbench)}; Scanner: ${JSON.stringify(scanner)})`}`);
});

// The model picker is one control in both products, so its status lines and
// its fold read the same at one model and at several.
{
	const ai = WorkbenchCopy.ai;
	const scanner = (key, values) => ScannerContent.text(key, values);
	[
		['one model loaded', ai.modelsLoaded(1), scanner('ai.panel.models.loadedOne')],
		['several models loaded', ai.modelsLoaded(3), scanner('ai.panel.models.loaded', { count: 3 })],
		['some of one model shown', ai.modelCount(0, 1, 'x'), scanner('ai.panel.model.countOne', { shown: 0, chosen: 'x' })],
		['some of several models shown', ai.modelCount(2, 3, 'x'), scanner('ai.panel.model.count', { shown: 2, total: 3, chosen: 'x' })],
		['one model listed', ai.modelCountAll(1, 'x'), scanner('ai.panel.model.countAllOne', { chosen: 'x' })],
		['several models listed', ai.modelCountAll(3, 'x'), scanner('ai.panel.model.countAll', { total: 3, chosen: 'x' })],
		['the fold over one other model', ai.modelShowAll(1), scanner('ai.panel.model.showAllOne')],
		['the fold over several other models', ai.modelShowAll(3), scanner('ai.panel.model.showAll', { count: 3 })],
		['the empty chosen name', ai.modelChosenNone, scanner('ai.panel.model.chosenNone')],
		['the filter hint', ai.modelFilterHint, scanner('ai.panel.model.filterHint')],
		['the filter placeholder', ai.modelFilterPlaceholder, scanner('ai.panel.model.filterPlaceholder')],
		['the typed-name row', ai.modelUseTyped('x'), scanner('ai.panel.model.useTyped', { name: 'x' })],
		['the feature model fallback for text', ai.modelUseText, scanner('ai.panel.featureModel.main')],
	].forEach(([name, workbench, scannerText]) => {
		check(workbench === scannerText,
			`the model picker's ${name} reads the same in both products${workbench === scannerText ? '' : ` (Workbench: ${JSON.stringify(workbench)}; Scanner: ${JSON.stringify(scannerText)})`}`);
	});
}

// Turn on all AI features is one action in two products: the same hint above
// it, the same example under the address, and the same refusal naming the
// fields still empty.
{
	const ai = WorkbenchCopy.ai;
	const scanner = (key, values) => ScannerContent.text(key, values);
	const names = ['baseUrl', 'model', 'apiKey'];
	const scannerMissing = fields => {
		const listed = fields.map(name => scanner(`ai.panel.field.${name}`));
		return scanner('ai.panel.allOnMissing', { fields: listed.length > 1 ? `${listed.slice(0, -1).join(', ')} and ${listed[listed.length - 1]}` : listed[0] });
	};
	[
		['the Turn on all AI features hint', ai.hint, scanner('ai.panel.hint')],
		['the service address example', ai.baseUrlHint, scanner('ai.panel.baseUrlHint')],
		...[['apiKey'], ['model'], ['baseUrl', 'apiKey'], names].map(fields => [
			`the refusal naming ${fields.join(', ')}`, ai.allOnMissing(fields.map(name => ai.fieldNames[name])), scannerMissing(fields),
		]),
	].forEach(([name, workbench, scannerText]) => {
		check(typeof workbench === 'string' && workbench === scannerText,
			`${name} reads the same in both products${workbench === scannerText ? '' : ` (Workbench: ${JSON.stringify(workbench)}; Scanner: ${JSON.stringify(scannerText)})`}`);
	});
	check((refusal => refusal.includes(ai.fieldNames.apiKey) && !refusal.includes(ai.fieldNames.model) && !refusal.includes(ai.fieldNames.baseUrl))(ai.allOnMissing([ai.fieldNames.apiKey])),
		'the refusal names only the field still empty');
}

// 9. Every mirror the sync tool lists, read from its own list, so a module
// added there is held here without a second list to keep.
{
	const { SHARED_MODULES, VENDOR_FILES } = require(path.join(ROOT, 'tools', 'sync-mirrors.js'));
	const pairs = SHARED_MODULES.map(name => [name, path.join('extension', 'shared', name)]).concat(VENDOR_FILES);
	const drifted = pairs.filter(([source, mirror]) => !fs.readFileSync(path.join(ROOT, source)).equals(fs.readFileSync(path.join(ROOT, mirror))));
	check(SHARED_MODULES.length > 0 && drifted.length === 0,
		`every mirror tools/sync-mirrors.js lists matches its root source byte for byte (if this fails, run node tools/sync-mirrors.js)${drifted.length ? `: ${drifted.map(([, mirror]) => mirror).join(', ')}` : ''}`);
}

// 10. The live bridge: the Scanner's content script and the Workbench page
// talk through one page-root attribute and four window message types. The
// two run in different products, released separately, and no run of either
// product alone shows the other side's names, so the names are read from
// both sources. Each must be the registered value, and neither side may use
// a message type the other does not answer.
{
	const { stripJsComments, collapseWhitespace } = require('./helpers/source-text.js');
	const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'compatibility', 'registry.json'), 'utf8'));
	const bridgeEntries = registry.entries.filter(entry => entry.kind === 'protocol-identifier' && /^scanner-bridge-/.test(entry.id));
	const attribute = (bridgeEntries.find(entry => entry.id === 'scanner-bridge-attribute') || {}).value;
	const messageTypes = bridgeEntries.filter(entry => entry.id !== 'scanner-bridge-attribute').map(entry => entry.value).sort();
	check(attribute && messageTypes.length === 4, 'the registry names the bridge attribute and its four message types');
	const sides = [
		['the Scanner bridge', collapseWhitespace(stripJsComments(fs.readFileSync(path.join(ROOT, 'extension', 'content', 'bridge.js'), 'utf8')))],
		['the Workbench', collapseWhitespace(stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8')))],
	];
	sides.forEach(([name, source]) => {
		const used = [...new Set(Array.from(source.matchAll(/'(a11y-(?:scanner|workbench)-[a-z-]+)'/g), match => match[1]))].sort();
		check(JSON.stringify(used) === JSON.stringify(messageTypes),
			`${name} uses exactly the registered bridge message types (uses ${JSON.stringify(used)})`);
	});
	check(sides[1][1].includes(`setAttribute('${attribute}', '1')`),
		'the Workbench marks its page root with the registered bridge attribute');
	check(sides[0][1].includes(`getAttribute('${attribute}') === '1'`),
		'the Scanner recognises a Workbench tab by the registered bridge attribute');
}

// 11. A Workbench audit file carried into the Scanner: the export is built
// the way the Workbench builds it (the schema stamp and the question pack
// record from script.js) around a real pack document, and the Scanner's
// readers take its sample pages and its question packs from it.
{
	const { functionSource } = require('./helpers/source-text.js');
	const WorkbenchAuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
	const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
	const ScannerQuestionPack = require(path.join(ROOT, 'extension', 'shared', 'question-pack-summary.js'));
	const audit = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json'), 'utf8'));
	const packDocument = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'question-packs', 'example-organisation.json'), 'utf8'));
	const composition = WorkbenchQuestionPack.composeQuestionPacks([packDocument]);
	const recordSource = functionSource('buildQuestionPackRecord');
	check(composition.ok && !!recordSource, 'the Workbench composes the example pack and declares its question pack record');
	const record = new Function('questionPackComposition', 'questionPackDocuments', `${recordSource}\nreturn buildQuestionPackRecord();`)(composition, [packDocument]);
	const exported = JSON.parse(JSON.stringify(WorkbenchAuditSchema.create(audit, { questionPacks: record })));

	const packs = ScannerQuestionPack.extractPackSummary(exported);
	check(packs && packs.workbenchExport === true, 'the Scanner recognises a Workbench audit export');
	check(packs && packs.summary && packs.summary.packs.length === 1
		&& packs.summary.packs[0].id === 'example-organisation' && packs.summary.packs[0].layer === 'organisation',
		'the Scanner reads the export\'s question pack summary');
	check(packs && Array.isArray(packs.documents) && JSON.stringify(packs.documents) === JSON.stringify([packDocument]),
		'the Scanner receives the whole pack document the export carries');

	const pages = ScannerSamplePlan.extractSamplePages(exported);
	check(Array.isArray(pages) && pages.length === audit.samplePages.length
		&& audit.samplePages.every(page => pages.some(entry => entry.workbenchId === page.id && entry.url === String(page.url).trim())),
		'the Scanner reads every sample page of the export, keeping each Workbench page id');
}

// 12. Settings › Organisation in both products: the Workbench's remove
// control carries the Scanner's label, and the signing confirmation names
// the Scanner's import control by its own words, so a publisher's
// instructions match the page each member of staff opens.
{
	const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
	const ScannerContent = require(path.join(ROOT, 'extension', 'shared', 'copy.js'));
	const panel = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.html'), 'utf8');
	const removeButton = panel.match(/<button[^>]*id="question-pack-remove-btn"[^>]*>([^<]*)<\/button>/);
	check(removeButton && removeButton[1].trim() === TeamPack.COPY.remove,
		`both products label the pack's remove control "${TeamPack.COPY.remove}"`);
	const scannerImport = ScannerContent.CATALOGUE['pack.panel.import'];
	check(typeof scannerImport === 'string' && TeamPack.COPY.signed('pack.json').includes(scannerImport),
		`the signing confirmation names the Scanner's "${scannerImport}" control`);
	check(TeamPack.COPY.signed('pack.json').includes(TeamPack.COPY.load),
		`the signing confirmation names the Workbench's "${TeamPack.COPY.load}" control`);
}

// 13. Assistive technologies: the question bank lists the ones Auditpad can
// offer, Narrator among them, and the Scanner's Guided matrix, the Workbench
// report composer and the shipped report contract the Python generator
// reads all take that one list, so a tool offered in one product is named
// by the report in both.
{
	const ScannerGuided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
	const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
	const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'report-kit', 'report-content-contract.json'), 'utf8'));
	const one = AuditQuestionBank.ASSISTIVE_TECHNOLOGIES;
	const same = list => Array.isArray(one) && JSON.stringify(Array.from(list || [])) === JSON.stringify(one);
	check(Array.isArray(one) && ['NVDA', 'JAWS', 'Narrator', 'VoiceOver', 'TalkBack', 'ZoomText', 'Dragon', 'Read&Write'].every(name => one.includes(name)),
		'the question bank lists the assistive technologies Auditpad offers, Narrator among them');
	check(same(ScannerGuided.AT_TOOL_OPTIONS), 'the Scanner\'s Guided matrix offers the question bank\'s list');
	check(same(ReportDocument.ASSISTIVE_TECH_NAMES), 'the Workbench report names tools from the question bank\'s list');
	check(same(contract.assistiveTechnologies), 'the shipped report contract carries the question bank\'s list for the Python generator');
}

// 14. Icons: the side panel cannot load the Workbench's glyph table, so it
// keeps its own. A meaning both products show keeps one picture: every name
// the two tables share draws the same Lucide paths, and the panel's glyphs
// are all on Lucide's 24-unit grid. Whether a glyph reads well at panel size
// is a matter for the eye; what this pins is that the two tables say the
// same thing.
{
	const vm = require('vm');
	const { bracedBlockAfter } = require('./helpers/source-text.js');
	const panelSource = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.js'), 'utf8');
	const block = bracedBlockAfter(panelSource, 'const PANEL_ICON_GLYPHS = Object.freeze(');
	const panelGlyphs = block ? vm.runInNewContext(`(${block})`) : {};
	const workbenchGlyphs = WorkbenchUtils.ICON_GLYPHS;
	const shared = Object.keys(panelGlyphs).filter(name => Object.prototype.hasOwnProperty.call(workbenchGlyphs, name));
	const drifted = shared.filter(name => panelGlyphs[name] !== workbenchGlyphs[name]);
	check(shared.length >= 10 && drifted.length === 0,
		`every icon the panel and the Workbench both name draws the same paths${drifted.length ? `: ${drifted.join(', ')} differ` : ''}`);
	const panelSvgs = Array.from(panelSource.matchAll(/<svg[^>]*viewBox="([^"]+)"/g), match => match[1]);
	const panelMarkup = fs.readFileSync(path.join(ROOT, 'extension', 'sidepanel', 'sidepanel.html'), 'utf8');
	const markupIcons = Array.from(panelMarkup.matchAll(/<svg([^>]*)>/g), match => match[1]).filter(attrs => !/class="panel-mark"/.test(attrs));
	check(panelSvgs.length > 0 && panelSvgs.every(box => box === '0 0 24 24')
		&& markupIcons.length > 0 && markupIcons.every(attrs => /viewBox="0 0 24 24"/.test(attrs) && /data-icon="[A-Za-z]+"/.test(attrs)),
		'every panel icon is drawn on the 24-unit grid from the panel\'s one glyph table');
	const unknown = Array.from(panelMarkup.matchAll(/data-icon="([A-Za-z]+)"/g), match => match[1]).filter(name => !Object.prototype.hasOwnProperty.call(panelGlyphs, name));
	check(unknown.length === 0, `every icon the panel markup names is in the panel's glyph table${unknown.length ? `: ${unknown.join(', ')}` : ''}`);
}

if (failures) {
	console.error(`\n${failures} cross-product contract check(s) failed.`);
	process.exit(1);
}
console.log('\nAll cross-product contract checks passed.');
process.exit(0);
