/* Focused smoke — the question pack onboarding kit.
   The shipped template, the worked example and the readability pack
   must always validate against the live bank,
   and the validation command must accept them, describe their effect, and
   refuse an invalid pack with the same loud errors the Workbench gives at
   boot.
   Run: node tests/js/smoke_question_pack_kit.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));

let failures = 0;
function check(condition, message) {
	if (condition) { console.log(`  OK ${message}`);
	} else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const TEMPLATE = path.join(ROOT, 'docs', 'question-packs', 'organisation-pack-template.json');
const EXAMPLE = path.join(ROOT, 'docs', 'question-packs', 'example-organisation.json');
const READABILITY = path.join(ROOT, 'docs', 'question-packs', 'readability-bda.json');
const VALIDATOR = path.join(ROOT, 'tools', 'validate-question-pack.js');
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));

console.log('Question pack onboarding kit');

// ---- the shipped documents stay valid against the live bank ----

const template = JSON.parse(fs.readFileSync(TEMPLATE, 'utf8'));
const example = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
check(WorkbenchQuestionPack.composeQuestionPacks([template]).ok, 'the template composes over the bank');
const exampleResult = WorkbenchQuestionPack.composeQuestionPacks([example]);
check(exampleResult.ok, 'the worked example composes over the bank');
check(exampleResult.ok && exampleResult.removedQuestionIds.length > 0
	&& exampleResult.addedQuestionIds.length > 0 && exampleResult.rewordedQuestionIds.length > 0,
	'the worked example demonstrates all three operations');
check(exampleResult.ok && exampleResult.addedQuestionIds.every(id => id.startsWith('qx-exampleorg-')),
	'the worked example namespaces its additions');

// ---- the tracked readability pack ----
// The BDA typography checks ride the audit layer, so an organisation pack and
// this one compose together rather than competing for the organisation slot.

const readability = JSON.parse(fs.readFileSync(READABILITY, 'utf8'));
const readabilityResult = WorkbenchQuestionPack.composeQuestionPacks([readability]);
check(readabilityResult.ok, 'the readability pack composes over the bank');
check(readability.layer === 'audit', 'the readability pack rides the audit layer');
check(/British Dyslexia Association/.test(readability.description || ''),
	'the readability pack cites its published source');
check(readability.operations.every(op => op.op === 'add'
	&& op.question.category === 'usability-guidance'
	&& !op.question.criteria),
	'every readability check is added as advisory guidance claiming no criterion');
check(readabilityResult.ok && readabilityResult.addedQuestionIds.join(',')
	=== 'q-p1-fontsize,q-p1-font-type,q-p1-italics,q-p1-capitals,q-p1-underline',
	'the readability pack restores the five typography checks under their original ids');
const layered = WorkbenchQuestionPack.composeQuestionPacks([example, readability]);
check(layered.ok, 'the worked example and the readability pack compose together');
check(layered.ok && layered.packs.map(entry => entry.layer).join(',') === 'organisation,audit',
	'an organisation pack and the readability pack occupy one layer each');

// ---- the validation command ----

function runValidator(args) {
	return spawnSync(process.execPath, [VALIDATOR, ...args], { encoding: 'utf8' });
}

const templateRun = runValidator([TEMPLATE]);
check(templateRun.status === 0, 'the command accepts the template');
const exampleRun = runValidator([EXAMPLE]);
check(exampleRun.status === 0
	&& /example-organisation v1/.test(exampleRun.stdout), 'the command accepts and names the worked example');
const exampleOperations = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')).operations;
check(exampleOperations.length === 5
	&& exampleOperations.every(operation => exampleRun.stdout.includes(operation.questionId || operation.question.id)),
	'the command describes the example\'s effect on the question set');
const readabilityRun = runValidator([READABILITY]);
check(readabilityRun.status === 0
	&& /\baudit\b.*\breadability-bda v1\b/.test(readabilityRun.stdout),
	'the command accepts and names the readability pack');
check(JSON.parse(fs.readFileSync(READABILITY, 'utf8')).operations.every(operation => operation.op !== 'remove')
	&& !/\b\d\.\d{1,2}\.\d{1,2}\b/.test(readabilityRun.stdout),
	'a pack that removes nothing leaves every criterion covered');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-pack-kit-'));
try {
	const brokenPath = path.join(scratch, 'broken.json');
	fs.writeFileSync(brokenPath, JSON.stringify({
		schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'broken', version: 1,
		operations: [{ op: 'remove', questionId: 'q-does-not-exist' }],
	}));
	const brokenRun = runValidator([brokenPath]);
	check(brokenRun.status === 1 && /q-does-not-exist/.test(brokenRun.stderr),
		'the command refuses an invalid pack loudly, naming the failing operation');

	// A removal that empties a criterion must surface in the coverage report.
	const gapPath = path.join(scratch, 'gap.json');
	fs.writeFileSync(gapPath, JSON.stringify({
		schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'gap-pack', version: 1,
		operations: [{ op: 'remove', questionId: 'q-p3-motion-actuation' }],
	}));
	const gapRun = runValidator([gapPath]);
	check(gapRun.status === 0 && /2\.5\.4/.test(gapRun.stdout),
		'the command previews the criteria a removal leaves not assessed');

	const notJsonPath = path.join(scratch, 'not-json.json');
	fs.writeFileSync(notJsonPath, '{ not json');
	const notJsonRun = runValidator([notJsonPath]);
	check(notJsonRun.status === 1 && notJsonRun.stderr.includes('not-json.json'), 'the command explains unparseable JSON');

	const usageRun = runValidator([]);
	check(usageRun.status === 1 && usageRun.stderr.includes('validate-question-pack.js'), 'the command explains its usage when given no files');

	// Two documents compose as organisation + audit layers.
	const auditPath = path.join(scratch, 'audit.json');
	fs.writeFileSync(auditPath, JSON.stringify({
		schema: 'fettle-question-pack', schemaVersion: 1, layer: 'audit', id: 'one-off', version: 1,
		operations: [{ op: 'remove', questionId: 'qx-exampleorg-plain-language' }],
	}));
	const layeredRun = runValidator([EXAMPLE, auditPath]);
	check(layeredRun.status === 0 && /\b2\b/.test(layeredRun.stdout.split('\n')[0])
		&& /example-organisation v1/.test(layeredRun.stdout) && /\baudit\b.*\bone-off v1\b/.test(layeredRun.stdout),
		'the command composes an organisation pack and an audit pack together');
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}

if (failures) {
	console.error(`${failures} check(s) failed`);
	process.exit(1);
}
console.log('All question pack kit checks passed');
process.exit(0);
