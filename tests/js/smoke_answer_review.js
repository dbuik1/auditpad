// why-test: data loss – retain unfamiliar answers without reporting them as passes.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const utils = require('../../app/workbench-utils');
const schema = require('../../app/workbench-audit-schema');
const statements = require('../../app/statement-data');

const id = 'q-p2-keyboard-access';
const future = 'qx-example-future';
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'answer-review-'));
let failures = 0;
function check(label, test) {
	try { test(); } catch (error) { console.error(label, error.message); failures++; }
}

try {
	for (const answer of ['unknown', true]) {
		const document = {
			schema: schema.SCHEMA, schemaVersion: 1, projectDetails: {},
			checklist: { [id]: { answer, notes: 'Check the menu' }, [future]: { answer: 'sometimes' } },
		};
		check('Coverage', () => {
			const row = statements.deriveCoverage(document).criteria.find(item => item.criterion === '2.1.1');
			assert.deepEqual([row.status, row.answered, row.passingChecks], ['unanswered', 0, 0]);
		});
		check('Import', () => {
			const result = schema.read(document);
			assert.deepEqual(result.reviewAnswers, [id]);
			assert.deepEqual(result.auditData.checklist[id], { unrecognisedAnswer: answer, notes: 'Check the menu' });
			assert.deepEqual(result.auditData.checklist[future], { answer: 'sometimes' });
			assert.equal(document.checklist[id].answer, answer);
		});
		check('Completeness', () => assert.equal(utils.isAnswerComplete({ answer }), false));
		check('Report input', () => {
			const input = path.join(folder, 'audit.json');
			const output = path.join(folder, 'report.docx');
			fs.writeFileSync(input, JSON.stringify(document));
			const result = spawnSync(process.execPath, [require.resolve('../../tools/generate-report'), input, output], { encoding: 'utf8' });
			assert.equal(result.status, 1);
			assert.ok(result.stderr.includes(id) && !fs.existsSync(output));
		});
	}
	check('Question options', () => {
		const config = { id, options: ['sometimes'] };
		assert.ok(utils.isAnswerComplete({ answer: 'sometimes' }, config));
		assert.ok(!utils.isAnswerComplete({ answer: 'sometimes' }, { id }));
		const data = { projectDetails: {}, checklist: { [id]: { answer: 'sometimes' } } };
		const held = schema.read(data).auditData;
		const restored = schema.read(held, { section: [config] });
		assert.deepEqual(restored.reviewAnswers, []);
		assert.deepEqual(restored.auditData.checklist[id], { answer: 'sometimes' });
	});
} finally {
	fs.rmSync(folder, { recursive: true, force: true });
}
if (!failures) console.log('Answer review passed');
process.exit(failures ? 1 : 0);
