/* Smoke test for the shared question bank mirror.
   app/question-bank.js is the authored source of truth for guidedStages,
   checklistConfig, the guided scan cluster arrays and scanConfigs; the
   extension ships a byte-identical mirror at extension/shared/question-bank.js
   because an extension can only load files inside its own directory. This
   smoke fails on any drift between the two copies, and sanity-checks the
   bank's internal consistency so both consumers can trust its shape. The
   other mirrored modules are checked the same way, from the list in
   tools/sync-mirrors.js.
   Run: node extension/tests/smoke_question_bank_sync.js */
'use strict';

const fs = require('fs');
const path = require('path');

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

const rootPath = path.join(__dirname, '..', '..', 'app', 'question-bank.js');
const mirrorPath = path.join(__dirname, '..', 'shared', 'question-bank.js');

// ---- Byte-identical mirror ----

const rootSource = fs.readFileSync(rootPath, 'utf8');
const mirrorSource = fs.readFileSync(mirrorPath, 'utf8');
check('extension/shared/question-bank.js is byte-identical to app/question-bank.js (if this fails, run node tools/sync-mirrors.js)', rootSource === mirrorSource);

// The question pack composition module is mirrored the same way, so both
// products compose exactly the same effective question set from the same
// pack documents.
const rootPackSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'workbench-question-pack.js'), 'utf8');
const mirrorPackSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'workbench-question-pack.js'), 'utf8');
check('extension/shared/workbench-question-pack.js is byte-identical to app/workbench-question-pack.js (if this fails, run node tools/sync-mirrors.js)', rootPackSource === mirrorPackSource);

// The tutorial's chapter walk is mirrored on the same terms: one position
// machine, one repair rule, whichever product is running a tutorial.
const rootEngineSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'tutorial-engine.js'), 'utf8');
const mirrorEngineSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'tutorial-engine.js'), 'utf8');
check('extension/shared/tutorial-engine.js is byte-identical to app/tutorial-engine.js (if this fails, run node tools/sync-mirrors.js)', rootEngineSource === mirrorEngineSource);

// The AI client is mirrored on the same terms: one feature manifest, one
// validator, one provenance stamp across both products.
const rootAiSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'fettle-ai.js'), 'utf8');
const mirrorAiSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'fettle-ai.js'), 'utf8');
check('extension/shared/fettle-ai.js is byte-identical to app/fettle-ai.js (if this fails, run node tools/sync-mirrors.js)', rootAiSource === mirrorAiSource);

// The model catalogue is mirrored on the same terms: one rule for which list
// of models is on offer, when it is asked for and what the status line says.
const rootCatalogueSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'ai-model-catalogue.js'), 'utf8');
const mirrorCatalogueSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'ai-model-catalogue.js'), 'utf8');
check('extension/shared/ai-model-catalogue.js is byte-identical to app/ai-model-catalogue.js (if this fails, run node tools/sync-mirrors.js)', rootCatalogueSource === mirrorCatalogueSource);

// The picker markup is mirrored on the same terms: one anatomy and one set of
// class names for every filterable choice in both products.
const rootPickerSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'picker-markup.js'), 'utf8');
const mirrorPickerSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'picker-markup.js'), 'utf8');
check('extension/shared/picker-markup.js is byte-identical to app/picker-markup.js (if this fails, run node tools/sync-mirrors.js)', rootPickerSource === mirrorPickerSource);

// The AI writing style module and the built-in example texts are mirrored on
// the same terms: one task, one reply check and one set of examples for
// every writing feature, whichever product asks.
['workbench-ai-style.js', 'ai-exemplars.js'].forEach(name => {
	const rootSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', name), 'utf8');
	const mirrorSource = fs.readFileSync(path.join(__dirname, '..', 'shared', name), 'utf8');
	check(`extension/shared/${name} is byte-identical to app/${name} (if this fails, run node tools/sync-mirrors.js)`, rootSource === mirrorSource);
});

// The Testing coach pass is one module in both products: the same reply
// schema, task text and note verification, the same curated exceptions list
// and the same WCAG sources retrieval over the same snapshot.
['wcag-exceptions.js', 'workbench-wcag-retrieval.js', 'workbench-coach.js'].forEach(name => {
	const rootSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', name), 'utf8');
	const mirrorSource = fs.readFileSync(path.join(__dirname, '..', 'shared', name), 'utf8');
	check(`extension/shared/${name} is byte-identical to app/${name} (if this fails, run node tools/sync-mirrors.js)`, rootSource === mirrorSource);
});
check('extension/vendor/wcag-sources.js is byte-identical to the root vendor/wcag-sources.js (if this fails, run node tools/sync-mirrors.js)',
	fs.readFileSync(path.join(__dirname, '..', '..', 'vendor', 'wcag-sources.js')).equals(fs.readFileSync(path.join(__dirname, '..', 'vendor', 'wcag-sources.js'))));

// Every module the sync tool lists, so a module added to the list is held
// here too without a second list to keep.
{
	const { SHARED_MODULES } = require(path.join(__dirname, '..', '..', 'tools', 'sync-mirrors.js'));
	const drifted = SHARED_MODULES.filter(name => !fs.readFileSync(path.join(__dirname, '..', '..', 'app', name))
		.equals(fs.readFileSync(path.join(__dirname, '..', 'shared', name))));
	check(`every module in SHARED_MODULES (tools/sync-mirrors.js) matches its extension/shared/ copy byte for byte (if this fails, run node tools/sync-mirrors.js)${drifted.length ? `: ${drifted.join(', ')}` : ''}`,
		SHARED_MODULES.length > 0 && drifted.length === 0);
}

// The two criterion catalogues must agree, or the mirrored module would
// validate pack criteria differently per product.
const ScannerWcag = require(path.join(__dirname, '..', 'shared', 'wcag.js'));
const WorkbenchUtils = require(path.join(__dirname, '..', '..', 'app', 'workbench-utils.js'));
check('the Scanner and Workbench WCAG criterion catalogues are identical',
	JSON.stringify(ScannerWcag.WCAG_CRITERIA) === JSON.stringify(WorkbenchUtils.wcagCriteria.map(entry => ({ value: entry.value, text: entry.text }))));

// ---- Shape sanity (loaded from the mirror, which the checks above tie to root) ----

const bank = require(mirrorPath);
const { guidedStages, checklistConfig, scanConfigs } = bank;

check('bank exports guidedStages as a non-empty array', Array.isArray(guidedStages) && guidedStages.length > 0);
check('bank exports checklistConfig as a plain object with sections', checklistConfig && typeof checklistConfig === 'object' && Object.keys(checklistConfig).length > 0);
check('bank exports scanConfigs with the four scan ids', ['visual', 'keyboard', 'forms', 'assistiveTech'].every(id => scanConfigs && scanConfigs[id]));
check('bank exports every cluster array', ['visualClusters', 'keyboardClusters', 'formsClusters', 'assistiveTechClusters'].every(k => Array.isArray(bank[k]) && bank[k].length > 0));

// Every question id referenced anywhere must resolve in checklistConfig.
const knownIds = new Set();
Object.values(checklistConfig).flat().forEach(q => {
	if (q && typeof q.id === 'string') knownIds.add(q.id);
	if (q && q.subQuestion && typeof q.subQuestion.id === 'string') knownIds.add(q.subQuestion.id);
});
check('checklistConfig yields question ids', knownIds.size > 50);

const referencedIds = [];
guidedStages.forEach(stage => {
	(stage.entries || []).forEach(entry => {
		if (entry.kind === 'question') referencedIds.push(entry.id);
		if (entry.kind === 'revisit') referencedIds.push(...entry.ids);
		if (entry.kind === 'scan') {
			check(`guided scan entry "${entry.scanId}" resolves in scanConfigs`, !!scanConfigs[entry.scanId]);
		}
	});
});
Object.values(scanConfigs).forEach(cfg => {
	(cfg.clusters || []).forEach(cluster => referencedIds.push(...cluster.ids));
	check(`scan config for section "${cfg.findingSection}" has clusters and a default-active list`, Array.isArray(cfg.clusters) && cfg.clusters.length > 0 && Array.isArray(cfg.defaultActive));
});

const unknown = referencedIds.filter(id => !knownIds.has(id));
check(`every guided-stage and cluster question id resolves in checklistConfig (${referencedIds.length} references)`, unknown.length === 0);
if (unknown.length) console.error('  unknown ids: ' + unknown.join(', '));

// The bank must stay pure data — loading it twice must give equal structures
// (no environment-dependent content), and it must not touch the DOM.
check('bank contains no document/window references (pure data)', !/\bdocument\.|\bwindow\./.test(rootSource));

if (failures) {
	console.error(`FAILED (${failures})`);
	process.exit(1);
}
console.log('All question-bank sync checks passed.');
process.exit(0);
