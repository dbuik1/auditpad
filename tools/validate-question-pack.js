#!/usr/bin/env node
/* Auditpad — question pack validation command.

   Validates one or two hand-authored question pack documents exactly as
   the Workbench will at load: each document whole against the pack
   schema rules, then the full composition over the shared question bank
   (organisation layer, then audit layer). Prints what the packs do to
   the question set — removed, added and reworded questions — and the
   honesty consequences: which WCAG criteria the composed set leaves not
   assessed. An invalid pack prints every error and exits non-zero, the
   same loud refusal the Workbench gives at boot.

   Run: node tools/validate-question-pack.js <organisation-pack.json> [audit-pack.json]
*/
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const FettleStatementData = require(path.join(ROOT, 'app', 'statement-data.js'));

function fail(message) {
	console.error(message);
	process.exit(1);
}

const files = process.argv.slice(2);
if (!files.length || files.length > 2) {
	fail('Usage: node tools/validate-question-pack.js <organisation-pack.json> [audit-pack.json]\n'
		+ 'Give one pack document per layer – at most one organisation pack and one audit pack.');
}

const documents = files.map(file => {
	let raw;
	try {
		raw = fs.readFileSync(file, 'utf8');
	} catch (error) {
		fail(`Could not read ${file}: ${error.message}`);
	}
	try {
		return JSON.parse(raw);
	} catch (error) {
		fail(`${file} is not valid JSON: ${error.message}`);
	}
	return null;
});

const result = WorkbenchQuestionPack.composeQuestionPacks(documents);
if (!result.ok) {
	console.error(`INVALID – the Workbench would refuse to start with ${files.length === 1 ? 'this pack' : 'these packs'}:`);
	result.errors.forEach(message => console.error(`  - ${message}`));
	process.exit(1);
}

console.log(`Valid – ${result.packs.length} pack document${result.packs.length === 1 ? ' composes' : 's compose'} over the shared question bank.`);
result.packs.forEach(pack => {
	console.log(`  ${pack.layer} pack ${pack.id} v${pack.version} – ${pack.operationCount} operation${pack.operationCount === 1 ? '' : 's'}`);
});

console.log('\nEffect on the question set:');
const describe = (label, ids) => {
	console.log(`  ${label} (${ids.length})${ids.length ? `: ${ids.join(', ')}` : ''}`);
};
describe('removed', result.removedQuestionIds);
describe('added', result.addedQuestionIds);
describe('reworded', result.rewordedQuestionIds);

const coverage = FettleStatementData.deriveCoverage({}, result.effective);
const notAssessed = coverage.criteria.filter(row => row.status === 'not-assessed');
console.log('\nCoverage consequences:');
if (notAssessed.length) {
	console.log(`  ${notAssessed.length} WCAG criteri${notAssessed.length === 1 ? 'on is' : 'a are'} left with no question under this set:`);
	notAssessed.forEach(row => console.log(`    ${row.criterion} – ${row.name}`));
	console.log('  These will appear in the accessibility statement\'s not-assessed note and the criterion coverage view.');
} else {
	console.log('  Every WCAG catalogue criterion keeps at least one question.');
}
process.exit(0);
