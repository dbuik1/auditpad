#!/usr/bin/env node
/* Auditpad — feedback scorer.

   Reads a feedback file exported from AI settings in the Workbench or the
   Scanner and prints, for each feature, each prompt version of a feature,
   each writing style, each writing mode, each coach note kind, each
   grounding mode, and, for image readings, each image purpose, each kind of finding, each way
   the image was obtained and each reason given for Not right: how many results were shown, how many the auditor rated,
   the precision of the rated ones (Useful over Useful plus Not right), how
   many went unrated, and how many records hold an abstention – an answer
   that offered nothing. What the auditor did with a result is counted
   beside the ratings and never folded into the precision: an accept is not
   a verdict. How many results the reply check repaired to the house style
   is counted beside them too.

   Everything runs on this machine. The file holds audit content, so this
   command prints counts and ratios only, never a record's text, and it
   opens no network connection.

   Run: node tools/score_feedback.js <exported-feedback.json>
*/
'use strict';

const fs = require('fs');
const path = require('path');
const FettleAi = require(path.join(__dirname, '..', 'app', 'fettle-ai.js'));

// An answer that offered nothing: no output at all, an answer marked
// uncertain, or one whose lists are all empty and which carries no wording.
function isAbstention(output) {
	if (output === null || output === undefined) return true;
	if (typeof output === 'string') return output.trim() === '';
	if (Array.isArray(output)) return output.length === 0;
	if (typeof output !== 'object') return false;
	if (output.uncertain === true) return true;
	const values = Object.values(output);
	const lists = values.filter(Array.isArray);
	if (!lists.length || lists.some(list => list.length)) return false;
	return !values.some(value => typeof value === 'string' && value.trim() !== '');
}

function recordsOf(document) {
	if (Array.isArray(document)) return document;
	if (document && document.schema === FettleAi.FEEDBACK_SET_SCHEMA && Array.isArray(document.records)) return document.records;
	return null;
}

function emptyRow(key) {
	return { key, records: 0, shown: 0, abstentions: 0, rated: 0, useful: 0, notRight: 0, unrated: 0, precision: null, accepted: 0, dismissed: 0, editedAfterAccept: 0, repaired: 0 };
}

function addTo(rows, key, record) {
	if (!key) return;
	if (!rows.has(key)) rows.set(key, emptyRow(key));
	const row = rows.get(key);
	row.records += 1;
	if (isAbstention(record.output)) {
		row.abstentions += 1;
		return;
	}
	row.shown += 1;
	if (record.verdict === 'useful') row.useful += 1;
	else if (record.verdict === 'not-right') row.notRight += 1;
	else row.unrated += 1;
	const types = (Array.isArray(record.events) ? record.events : []).map(event => event && event.type);
	const accepted = types.includes('accepted') || types.includes('inserted');
	if (accepted) row.accepted += 1;
	else if (types.includes('dismissed')) row.dismissed += 1;
	if (types.includes('edited-after-accept')) row.editedAfterAccept += 1;
	if (Number.isInteger(record.repairs) && record.repairs > 0) row.repaired += 1;
}

function finish(rows) {
	return Array.from(rows.values())
		.map(row => {
			const rated = row.useful + row.notRight;
			return Object.assign(row, { rated, precision: rated ? row.useful / rated : null });
		})
		.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// The whole score, as data. A record that is not a feedback record, or that
// names a feature the manifest does not hold, is counted as skipped.
function scoreFeedback(document) {
	const records = recordsOf(document);
	if (!records) return null;
	const byFeature = new Map();
	const byPromptVersion = new Map();
	const byStyle = new Map();
	const byMode = new Map();
	const byCoachKind = new Map();
	const byGrounding = new Map();
	const byImagePurpose = new Map();
	const byImageFit = new Map();
	const byImageCapture = new Map();
	const byReason = new Map();
	let skipped = 0;
	records.forEach(record => {
		if (!record || record.schema !== FettleAi.FEEDBACK_SCHEMA || !FettleAi.featureById(record.feature)) {
			skipped += 1;
			return;
		}
		addTo(byFeature, record.feature, record);
		if (Number.isInteger(record.promptVersion)) addTo(byPromptVersion, `${record.feature} v${record.promptVersion}${record.promptSet === FettleAi.PROMPT_SET ? ' (release)' : ''}`, record);
		// A record from before styles and modes were recorded carries
		// neither, and is left out of those two groupings.
		if (typeof record.style === 'string') addTo(byStyle, record.style, record);
		if (typeof record.mode === 'string') addTo(byMode, record.mode, record);
		if (record.coach && typeof record.coach === 'object') {
			addTo(byCoachKind, String(record.coach.kind || ''), record);
			addTo(byGrounding, String(record.coach.grounding || ''), record);
		}
		if (record.vision && typeof record.vision === 'object') {
			addTo(byImagePurpose, String(record.vision.purpose || ''), record);
			addTo(byImageFit, String(record.vision.fit || ''), record);
			addTo(byImageCapture, String(record.vision.capture || ''), record);
		}
		if (typeof record.reason === 'string') addTo(byReason, record.reason, record);
	});
	return {
		records: records.length - skipped,
		skipped,
		byFeature: finish(byFeature),
		byPromptVersion: finish(byPromptVersion),
		byStyle: finish(byStyle),
		byMode: finish(byMode),
		byCoachKind: finish(byCoachKind),
		byGrounding: finish(byGrounding),
		byImagePurpose: finish(byImagePurpose),
		byImageFit: finish(byImageFit),
		byImageCapture: finish(byImageCapture),
		byReason: finish(byReason),
	};
}

function precisionText(row) {
	return row.precision === null ? 'n/a' : row.precision.toFixed(2);
}

function tableLines(heading, rows) {
	const lines = ['', heading];
	if (!rows.length) {
		lines.push('  none');
		return lines;
	}
	const columns = ['key', 'shown', 'rated', 'useful', 'not right', 'precision', 'unrated', 'abstentions', 'accepted', 'dismissed', 'edited', 'repaired'];
	const cells = rows.map(row => [row.key, row.shown, row.rated, row.useful, row.notRight, precisionText(row), row.unrated, row.abstentions, row.accepted, row.dismissed, row.editedAfterAccept, row.repaired].map(String));
	const widths = columns.map((column, index) => Math.max(column.length, ...cells.map(row => row[index].length)));
	const line = row => `  ${row.map((cell, index) => (index ? cell.padStart(widths[index]) : cell.padEnd(widths[index]))).join('  ')}`;
	lines.push(line(columns));
	cells.forEach(row => lines.push(line(row)));
	return lines;
}

function reportLines(score) {
	return [`Feedback records scored: ${score.records}${score.skipped ? ` (${score.skipped} skipped: not a feedback record, or an unknown feature)` : ''}`]
		.concat(tableLines('By feature', score.byFeature))
		.concat(tableLines('By prompt version', score.byPromptVersion))
		.concat(tableLines('By writing style', score.byStyle))
		.concat(tableLines('By writing mode', score.byMode))
		.concat(tableLines('By coach note kind', score.byCoachKind))
		.concat(tableLines('By grounding mode', score.byGrounding))
		.concat(tableLines('By image purpose', score.byImagePurpose))
		.concat(tableLines('By what the reading found', score.byImageFit))
		.concat(tableLines('By how the image was obtained', score.byImageCapture))
		.concat(tableLines('By reason given for Not right', score.byReason))
		.concat(['', 'Precision is Useful over Useful plus Not right, among rated results. n/a means none were rated.',
			'Repaired counts results the reply check corrected to the house style before they were shown.',
			'A prompt version marked (release) counts from the first public release. One without the mark was recorded before it, on an earlier count.']);
}

function main(argv) {
	const file = argv[0];
	if (!file || argv.length !== 1) {
		console.error('Usage: node tools/score_feedback.js <exported-feedback.json>');
		return 1;
	}
	let document = null;
	try {
		document = JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (error) {
		console.error(`Could not read ${file} as JSON: ${error.message}\nExport the feedback again from AI settings, then run this command on the new file.`);
		return 1;
	}
	const score = scoreFeedback(document);
	if (!score) {
		console.error(`${file} is not a feedback file. Export one from AI settings, under Feedback, then run this command on it.`);
		return 1;
	}
	console.log(reportLines(score).join('\n'));
	return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { isAbstention, scoreFeedback, reportLines, main };
