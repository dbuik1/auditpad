// Unit smoke for the WCAG criterion model extracted from script.js.
//
// Run: node tests/js/smoke_workbench_criteria.js
//
// The extraction gate is "no compatibility or semantic change". The existing
// suite proves that from the outside - every jsdom smoke loads
// workbench-utils.js, which holds this logic. This file covers the module
// directly, so a change to it
// is caught here with a precise message rather than as a distant failure in a
// report golden.
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const utils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'report-kit', 'report-content-contract.json'), 'utf8'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

// --- The criteria table ------------------------------------------------------

check('the criteria table is exported', Array.isArray(utils.wcagCriteria) && utils.wcagCriteria.length > 50,
	`${utils.wcagCriteria && utils.wcagCriteria.length} entries`);
check('every criterion has a code and text',
	utils.wcagCriteria.every(c => /^\d+\.\d+(\.\d+)?$/.test(c.value) && c.text.startsWith(c.value)));
check('criterion codes are unique',
	new Set(utils.wcagCriteria.map(c => c.value)).size === utils.wcagCriteria.length);

// The Scanner mirrors this table; a silent divergence would mean the two
// products disagree about what a criterion is called.
const scannerWcag = require(path.join(ROOT, 'extension', 'shared', 'wcag.js'));
const scannerTable = scannerWcag.WCAG_CRITERIA;
if (Array.isArray(scannerTable)) {
	const workbenchCodes = utils.wcagCriteria.map(c => c.value).sort().join(',');
	const scannerCodes = scannerTable.map(c => c.value || c.wcag || c.code).sort().join(',');
	check('the Scanner criterion table still matches the Workbench', workbenchCodes === scannerCodes,
		'the two tables have drifted apart');
	check('the Scanner criterion names still match the Workbench',
		JSON.stringify(scannerTable.map(c => c.text).sort()) === JSON.stringify(utils.wcagCriteria.map(c => c.text).sort()),
		'a name differs between the two tables');
} else {
	check('the Scanner criterion table is exported in a comparable shape', false,
		'extension/shared/wcag.js no longer exports WCAG_CRITERIA as an array');
}

// --- Parsing -----------------------------------------------------------------

check('an exact criterion string resolves to its code',
	JSON.stringify(utils.wcagCriterionFromText('1.1.1 Non-text Content'))
	=== JSON.stringify({ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }));
check('a bare code resolves to the known name',
	utils.wcagCriterionFromText('4.1.2').wcagText === '4.1.2 Name, Role, Value');
check('an unknown code keeps the text it was given',
	JSON.stringify(utils.wcagCriterionFromText('9.9.9 Invented Criterion'))
	=== JSON.stringify({ wcag: '9.9.9', wcagText: '9.9.9 Invented Criterion' }));
// Text with no code at all must not be discarded - it becomes a custom entry.
check('text with no code becomes a custom criterion',
	JSON.stringify(utils.wcagCriterionFromText('Something an auditor typed'))
	=== JSON.stringify({ wcag: 'custom', wcagText: 'Something an auditor typed' }));
check('empty and whitespace input yield nothing',
	utils.wcagCriterionFromText('') === null && utils.wcagCriterionFromText('   ') === null
	&& utils.wcagCriterionFromText(null) === null);

check('a multi-line list parses into separate criteria',
	utils.parseFindingCriteria('1.1.1 Non-text Content\n4.1.2 Name, Role, Value').length === 2);
check('a semicolon-separated list parses too',
	utils.parseFindingCriteria('1.1.1 Non-text Content; 4.1.2 Name, Role, Value').length === 2);
check('duplicates within one list collapse',
	utils.parseFindingCriteria('1.1.1 Non-text Content\n1.1.1 Non-text Content').length === 1);

// --- Reading criteria off a finding ------------------------------------------

check('a finding with a criteria array is read from it',
	utils.findingCriteria({ wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }] }).length === 1);
// Legacy findings carry a single wcag/wcagText pair; that path must survive.
check('a legacy single-criterion finding still resolves',
	utils.findingCriteria({ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' })[0].wcag === '1.1.1');
check('a finding with no criteria yields an empty list',
	utils.findingCriteria({}).length === 0 && utils.findingCriteria(null).length === 0);
check('an empty criteria array falls back to the legacy fields',
	utils.findingCriteria({ wcagCriteria: [], wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' })[0].wcag === '4.1.2');

check('criteria text joins with newlines',
	utils.findingCriteriaText({ wcagCriteria: [{ wcagText: '1.1.1 Non-text Content' }, { wcagText: '4.1.2 Name, Role, Value' }] })
	=== '1.1.1 Non-text Content\n4.1.2 Name, Role, Value');
check('a finding with no criteria summarises as General',
	utils.findingCriterionSummary({}) === 'General');

// --- Ordering ----------------------------------------------------------------

check('criteria sort numerically, not as strings',
	[...['1.10.1', '1.2.1', '1.1.1']].sort(utils.compareCriterionText).join(',') === '1.1.1,1.2.1,1.10.1');
check('a finding\'s criteria come back in criterion order',
	utils.orderedFindingCriteria({
		wcagCriteria: [{ wcagText: '4.1.2 Name, Role, Value' }, { wcagText: '1.1.1 Non-text Content' }],
	}).map(c => c.wcag).join(',') === '1.1.1,4.1.2');

// --- Identity keys -----------------------------------------------------------

check('the same criteria in a different order share a key',
	utils.criterionSetKey([{ wcag: '4.1.2' }, { wcag: '1.1.1' }])
	=== utils.criterionSetKey([{ wcag: '1.1.1' }, { wcag: '4.1.2' }]));
check('different criteria produce different keys',
	utils.criterionSetKey([{ wcag: '1.1.1' }]) !== utils.criterionSetKey([{ wcag: '4.1.2' }]));
check('a repeated criterion does not change the key',
	utils.criterionSetKey([{ wcag: '1.1.1' }, { wcag: '1.1.1' }]) === utils.criterionSetKey([{ wcag: '1.1.1' }]));
check('custom criteria key on their text, case-insensitively',
	utils.criterionSetKey([{ wcag: 'custom', wcagText: 'Typed Thing' }])
	=== utils.criterionSetKey([{ wcag: 'custom', wcagText: 'typed thing' }]));

// --- Display and specification links -----------------------------------------

// The spaced en dash is the house rule (docs/VISION.md section 6, rule 10).
check('display text joins code and name with a spaced en dash',
	utils.wcagDisplayText({ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }) === '1.1.1 – Non-text Content');
check('display text does not repeat the code already in the name',
	!/1\.1\.1.*1\.1\.1/.test(utils.wcagDisplayText({ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' })));
check('a criterion with only a code displays the code',
	utils.wcagDisplayText({ wcag: '1.1.1' }) === '1.1.1');
check('an empty criterion displays nothing', utils.wcagDisplayText({}) === '');

const wcagConfig = contract.automated.wcag;
check('the URL builder uses the real contract configuration',
	utils.wcagUrlForCriterion({ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }, wcagConfig)
	=== `${wcagConfig.baseUrl}#non-text-content`);
check('anchor punctuation is stripped as the contract declares',
	utils.wcagUrlForCriterion({ wcag: '1.2.1', wcagText: '1.2.1 Audio-only and Video-only (Prerecorded)' }, wcagConfig)
	=== `${wcagConfig.baseUrl}#audio-only-and-video-only-prerecorded`);
check('a nameless criterion links to the specification root',
	utils.wcagUrlForCriterion({ wcag: '1.1.1' }, wcagConfig) === wcagConfig.baseUrl);

// --- The extraction contract itself ------------------------------------------

// These functions were moved because they are pure. If a future edit made one
// reach for audit state or the DOM, this module would stop loading in Node.
check('the module loads outside a browser', typeof utils.findingCriteria === 'function');

console.log(failures ? `\nFAILED (${failures})` : '\nWorkbench criteria checks passed');
process.exit(failures ? 1 : 0);
