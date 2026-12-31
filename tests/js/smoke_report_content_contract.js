/* Shared report-content contract: strict schema and browser mirror proof. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const canonical = JSON.parse(fs.readFileSync(path.join(ROOT, 'report-kit', 'report-content-contract.json'), 'utf8'));
const api = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const { orderedIn } = require('./helpers/ordering.js');
const scriptSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
// The report composer builds the Word report, the HTML export and the
// Workbench previews, so the field orders and report prose are read there.
const composerSource = fs.readFileSync(path.join(ROOT, 'app', 'report-document.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let failures = 0;
function check(ok, label) {
	if (ok) console.log(`  OK ${label}`);
	else {
		failures++;
		console.error(`  FAIL ${label}`);
	}
}

function clone(value) {
	return JSON.parse(JSON.stringify(value));
}

function rejects(mutator, label) {
	const value = clone(canonical);
	mutator(value);
	let rejected = false;
	try { api.validateReportContentContract(value); } catch (error) { rejected = error instanceof TypeError; }
	check(rejected, label);
}

function allQuestionIds() {
	const ids = new Set();
	const collect = value => {
		if (!value || typeof value !== 'object') return;
		if (typeof value.id === 'string' && value.id.startsWith('q-')) ids.add(value.id);
		Object.values(value).forEach(child => {
			if (Array.isArray(child)) child.forEach(collect);
			else if (child && typeof child === 'object') collect(child);
		});
	};
	Object.values(bank.checklistConfig || {}).forEach(section => {
		(section || []).forEach(collect);
	});
	return ids;
}

console.log('Shared report-content contract');
check(api.contract.schema === 'fettle-report-content' && api.contract.schemaVersion === 2, 'the browser contract has a versioned identity');
check(JSON.stringify(api.contract) === JSON.stringify(canonical), 'the browser representation matches the canonical JSON byte-for-data');
check(Object.isFrozen(api.contract) && Object.isFrozen(api.contract.manual.areas) && Object.isFrozen(api.contract.automated.prose), 'the browser representation is deeply frozen');
check(indexSource.indexOf('report-content-contract.js') > -1 && orderedIn(indexSource, 'report-content-contract.js', 'script.js'), 'Workbench loads the report contract before its renderer');
// Every smoke that boots the Workbench loads the script list the shared
// helper reads out of index.html, so the load order is proved once, on the
// list a boot actually evaluates, rather than on each smoke's own text.
const { workbenchScriptSources } = require('./helpers/boot-workbench.js');
check(orderedIn(workbenchScriptSources(), 'app/report-content-contract.js', 'app/script.js'), 'a Workbench boot loads the report contract before its renderer');

const mappedIds = canonical.manual.areas.flatMap(area => area.questionIds);
const knownIds = allQuestionIds();
// The report contract also anchors the checks question packs restore under
// their original ids, so an organisation running them keeps a complete
// report: the readability pack's typography checks, and the
// organisation-policy checks an organisation pack can restore.
// Every anchored id therefore belongs to the bank or to one
// of those sets.
const ORGANISATION_LAYER_IDS = ['q-p2-spellcheck', 'q-p3-desktop-custom', 'q-p3-win-magnifier',
	'q-p3-zoomtext-magnify', 'q-p3-zoomtext-colour', 'q-p4-texthelp-read-aloud', 'q-p4-texthelp-hover',
	'q-p4-texthelp-spellcheck', 'q-p4-texthelp-mask', 'q-p3-ios-text', 'q-p3-ios-contrast',
	'q-p3-android-text', 'q-p3-android-theme'];
const packRestoredIds = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'question-packs', 'readability-bda.json'), 'utf8')).operations
	.filter(operation => operation.op === 'add')
	.map(operation => operation.question.id)
	.concat(ORGANISATION_LAYER_IDS));
check(ORGANISATION_LAYER_IDS.every(questionId => !knownIds.has(questionId)),
	'the organisation-layer checks have left the shared bank');
// Conditional inputs are answered against their own id but are not questions.
const conditionalInputIds = new Set(['q-p3-max-zoom-level', 'q-p3-max-os-magnifier', 'q-p3-max-win-magnifier']);
check(mappedIds.every(questionId => knownIds.has(questionId) || packRestoredIds.has(questionId) || conditionalInputIds.has(questionId)),
	'every declared manual report question comes from the shared question bank or a shipped question pack');
check([...knownIds].every(questionId => mappedIds.includes(questionId)),
	'every question in the shared bank has a report area');
check(new Set(mappedIds).size === mappedIds.length, 'no question is anchored to two report areas');
check(canonical.manual.areas.filter(area => area.anchor.kind === 'area').length === 12,
	'the contract carries the twelve test areas');
check(canonical.manual.areas.filter(area => area.anchor.kind === 'area')
	.every((area, index) => area.anchor.area === index + 1 && area.label.startsWith(`${index + 1}. `)),
	'the twelve areas run in order, each labelled with its number');

check(scriptSource.includes('window.FettleReportContent.contractForKit(kitId).manual.areas'), 'Workbench derives manual report areas from the chosen format\'s contract');
check(!scriptSource.includes('const manualReportAreas = ['), 'Workbench has no duplicate manual report-area table');
check(!scriptSource.includes('reportContentContract.manual.areas'), 'Workbench never reads the default format\'s areas directly');

// One contract per shipped report format, keyed as the kit registry keys
// them, each at the schema version the registry declares for it.
const kitRegistry = JSON.parse(fs.readFileSync(path.join(ROOT, 'report-kit', 'report-kits.json'), 'utf8'));
check(Object.keys(api.contracts).join(',') === bank.REPORT_KIT_IDS.join(','), 'the contract module carries one contract per available report format');
check(Object.keys(api.contracts).join(',') === kitRegistry.kits.map(kit => kit.id).join(','), 'with nothing supplied, the contract keys match the kit registry');
check(kitRegistry.kits.every(kit => api.contracts[kit.id].schemaVersion === kit.contractSchemaVersion), 'each contract carries the schema version the kit registry declares for its format');
check(api.contractForKit('twelve-area') === api.contract && api.contractForKit('') === api.contract && api.contractForKit('nowhere') === api.contract,
	'an unknown or missing format id resolves to the default contract');
check(api.reportKitErrors.length === 0, 'with nothing supplied, no report kit document is refused');
const contractSource = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8');
check((contractSource.match(/String\.raw`/g) || []).length === 1 && !('classicRawJson' in api) && !('validateReportContentContractV1' in api),
	'the contract module embeds the shipped contract alone');

// A further format reaches the browser only as a supplied document in the
// FettleReportKitDocuments global, validated against the shipped contract.
const { INVENTED_KIT_ID, inventedReportKitDocument } = require('./helpers/invented-report-kit.js');
function loadWithDocuments(documents) {
	const modulePath = require.resolve(path.join(ROOT, 'app', 'report-content-contract.js'));
	const saved = require.cache[modulePath];
	delete require.cache[modulePath];
	globalThis.FettleReportKitDocuments = documents;
	try {
		return require(modulePath);
	} finally {
		delete globalThis.FettleReportKitDocuments;
		delete require.cache[modulePath];
		if (saved) require.cache[modulePath] = saved;
	}
}
const invented = inventedReportKitDocument();
const withInvented = loadWithDocuments([invented]);
check(Object.keys(withInvented.contracts).join(',') === `twelve-area,${INVENTED_KIT_ID}` && withInvented.reportKitErrors.length === 0,
	'a valid supplied document adds its format after the shipped one');
check(withInvented.contractForKit(INVENTED_KIT_ID).manual.areas[0].label === invented.contract.manual.areas[0].label
	&& Object.isFrozen(withInvented.contractForKit(INVENTED_KIT_ID).manual.areas),
	'a supplied format resolves to its own frozen contract');
check(withInvented.contract === withInvented.contractForKit('twelve-area') && JSON.stringify(withInvented.contract) === JSON.stringify(canonical),
	'a supplied format leaves the shipped contract unchanged');
function refusedDocument(mutate, label) {
	const value = inventedReportKitDocument();
	mutate(value);
	const loaded = loadWithDocuments([value]);
	check(loaded.reportKitErrors.length === 1 && !(value.id in loaded.contracts && value.id !== 'twelve-area'), label);
}
refusedDocument(value => { value.schema = 'something-else'; }, 'a supplied document with another schema is refused');
refusedDocument(value => { value.id = 'twelve-area'; }, 'a supplied document repeating the shipped id is refused');
refusedDocument(value => { value.id = 'Not Kebab'; }, 'a supplied document whose id is not kebab-case is refused');
refusedDocument(value => { value.contract.browser.prose.breadth = 'Changed.'; }, 'a supplied contract with its own browser prose is refused');
refusedDocument(value => { value.contract.manual.fieldOrder.fail.reverse(); }, 'a supplied contract with its own manual field order is refused');
refusedDocument(value => { value.contract.manual.areas.shift(); }, 'a supplied contract missing a test area is refused');
check(loadWithDocuments({ not: 'a list' }).reportKitErrors.length === 1, 'a supplied value that is not a list is refused');
check(loadWithDocuments([invented, inventedReportKitDocument()]).reportKitErrors.length === 1, 'a format supplied twice is refused the second time');
check(composerSource.includes('const FIELD_ORDER = CONTRACT.manual.fieldOrder;') && composerSource.includes('FIELD_ORDER.pass.forEach') && composerSource.includes('FIELD_ORDER.fail.forEach'), 'the report composer consumes the declared manual field order');
check(composerSource.includes('const MANUAL_PROSE = CONTRACT.manual.prose;') && composerSource.includes('MANUAL_PROSE.pageReference') && composerSource.includes('MANUAL_PROSE.observedBehaviour'), 'the report composer consumes shared manual report prose');
check(!scriptSource.includes(canonical.manual.prose.pageReference) && !scriptSource.includes(canonical.manual.prose.observedBehaviour), 'Workbench has no duplicate manual report prose');
check(scriptSource.includes('browserReportContract.aliases.find'), 'Workbench resolves browser names from the shared contract');
check(scriptSource.includes('browserReportContract.customisationOrder.map'), 'Workbench consumes the declared browser order');
check(!scriptSource.includes(canonical.browser.prose.allObserved), 'Workbench has no duplicate browser-observation prose');

check(canonical.automated.findingFieldOrder.join('>') === 'scope>description>criteria', 'automated finding order is declared as scope, description, criteria');
check(canonical.automated.screenshotContextOrder.join('>') === 'scope>tool>criteria', 'automated screenshot context order is declared');
check(composerSource.includes('AUTOMATED.findingFieldOrder'), 'the report composer consumes the declared automated finding order');
check(composerSource.includes('AUTOMATED.screenshotContextOrder.map'), 'the report composer consumes the declared screenshot context order');
check(composerSource.includes('AUTOMATED.scopeOrder.indexOf'), 'the report composer consumes the declared scope order');
check(scriptSource.includes('automatedReportContract.tools.find'), 'Workbench resolves automated tool metadata from the shared contract');
check(canonical.automated.tools.every(tool => !scriptSource.includes(tool.url)), 'Workbench has no duplicate automated tool URLs');
check(!scriptSource.includes(canonical.automated.prose.limitations), 'Workbench has no duplicate automated limitations prose');

// Per-finding severity: auditor-set, optional, and printed by the formats
// the contract names.
check(canonical.severity.kits.join(',') === 'twelve-area', 'the contract names the twelve-area format as the one that prints severity');
check(canonical.severity.levels.map(level => level.label).join('>') === 'Critical>Serious>Moderate>Minor',
	'severity is declared as the four printed terms');
check(canonical.severity.findingFieldOrder.join('>') === canonical.automated.findingFieldOrder.concat('severity').join('>'),
	'the severity finding order is the automated order with severity last');
check(canonical.severity.prose.findingSeverity === 'Severity: {severity}', 'the severity line is declared once in the contract');
check(scriptSource.includes('reportContentContract.severity'), 'Workbench derives severity from the shared contract');
check(composerSource.includes('SEVERITY.findingFieldOrder'), 'the report composer consumes the declared severity finding order');
check(scriptSource.includes('severityReportContract.kits.includes'), 'Workbench prints severity only for the formats the contract names');
check(!canonical.severity.levels.some(level => scriptSource.includes(`value="${level.id}">${level.label}`)),
	'Workbench has no hard-coded severity option list');

rejects(value => { value.extra = true; }, 'an unknown top-level field is rejected');
rejects(value => { delete value.severity; }, 'a contract without the severity block is rejected');
rejects(value => { value.severity.extra = true; }, 'an unknown severity field is rejected');
rejects(value => { value.severity.levels[1].id = value.severity.levels[0].id; }, 'a duplicate severity level id is rejected');
rejects(value => { value.severity.levels[1].label = value.severity.levels[0].label; }, 'a duplicate severity level label is rejected');
rejects(value => { value.severity.findingFieldOrder.reverse(); }, 'a severity finding order that is not the automated order plus severity is rejected');
rejects(value => { value.severity.kits.push('Twelve Area'); }, 'a severity format id that is not a kebab-case identifier is rejected');
rejects(value => { value.severity.prose.findingSeverity = 'Severity recorded.'; }, 'a severity line without its interpolation token is rejected');
rejects(value => { value.manual.areas[0].extra = true; }, 'an unknown manual-area field is rejected');
rejects(value => { value.manual.areas[1].questionIds.push(value.manual.areas[0].questionIds[0]); }, 'a question mapped to two report areas is rejected');
rejects(value => { value.manual.areas[0].anchor.kind = 'heading'; }, 'an unknown anchor kind is rejected');
rejects(value => { value.manual.areas[0].anchor.area = 13; }, 'an area number beyond the twelve test areas is rejected');
rejects(value => { value.manual.areas.shift(); }, 'a contract missing one of the twelve test areas is rejected');
rejects(value => { value.manual.areas[value.manual.areas.length - 1].anchor.section = 'nowhere'; }, 'an unknown report section is rejected');
rejects(value => { value.manual.fieldOrder.fail.reverse(); }, 'a changed manual field order is rejected');
rejects(value => { value.manual.prose.pageReference = 'Pages checked.'; }, 'missing manual prose interpolation tokens are rejected');
rejects(value => { value.browser.aliases[1].aliases.push('chrome'); }, 'a browser alias mapped twice is rejected');
rejects(value => { value.browser.customisationOrder.reverse(); }, 'a changed browser order is rejected');
rejects(value => { value.browser.prose.selectedObserved = 'Observed in browsers.'; }, 'missing browser prose interpolation tokens are rejected');
rejects(value => { value.automated.findingFieldOrder.reverse(); }, 'a changed automated field order is rejected');
rejects(value => { value.automated.tools[1].url = 'http://example.test/'; }, 'non-HTTPS tool metadata is rejected');
rejects(value => { value.automated.prose.intro = 'Automated testing completed.'; }, 'missing prose interpolation tokens are rejected');
rejects(value => { value.automated.prose.noErrors += ' {count}'; }, 'undeclared prose interpolation tokens are rejected');

if (failures) {
	console.error(`\n${failures} report-content contract check${failures === 1 ? '' : 's'} failed.`);
	process.exit(1);
}
console.log('\nAll report-content contract checks passed.');
process.exit(0);
