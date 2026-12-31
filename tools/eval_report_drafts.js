#!/usr/bin/env node
/* Auditpad – score the report formats drafted from invented audit documents.

   Each set in tests/fixtures/report-drafts/ holds invented templates and
   filled-in reports, and the format a careful person would build from them.
   The documents are made into real Word files in memory, read and drafted as
   setup does it, and every line of the draft is compared with that key:

   - right: settled, and what the key says;
   - wrong: settled, and not what the key says. This counts worse than a
     question, because nobody is asked to look at it;
   - open: left as a question;
   - missed: in the key, and neither settled nor open in the same place.

   Nothing is sent anywhere and no model is asked.

   Run: node tools/eval_report_drafts.js [<set>] [--lines]
   --lines also prints each wrong and missed line. */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const writer = require(path.join(REPO, 'app', 'report-docx-writer.js'));
const reportDraft = require(path.join(REPO, 'app', 'report-draft.js'));
const contentContract = require(path.join(REPO, 'app', 'report-content-contract.js'));
const { plain } = require(path.join(REPO, 'app', 'report-known-words.js'));
const { loadLibraries } = require(path.join(REPO, 'tools', 'docx-runtime.js'));
const { documentBytes } = require(path.join(REPO, 'tests', 'js', 'helpers', 'invented-reports.js'));

const SETS = path.join(REPO, 'tests', 'fixtures', 'report-drafts');
const contract = JSON.parse(contentContract.rawJson);
const libraries = loadLibraries();
const SEVERITIES = contract.severity.levels.map(level => level.id);
const OPEN_HEADING = '?';

const setNames = (folder = SETS) => fs.readdirSync(folder).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort();
const readSet = (name, folder = SETS) => JSON.parse(fs.readFileSync(path.join(folder, `${name}.json`), 'utf8'));

/* The set's documents as setup reads them. `kinds` says what each was taken
   for beside what it is. */
function readDocuments(set) {
	const readings = set.documents.map((document, index) => {
		const outline = writer.readOutline(documentBytes(document.blocks), { libraries });
		return { id: `document-${index + 1}`, name: document.name, kind: reportDraft.recognise(document.name, outline), outline };
	});
	return { readings, kinds: set.documents.map((document, index) => ({ name: document.name, is: document.kind, taken: readings[index].kind })) };
}

const draftOf = (readings, answers) => reportDraft.build(readings, answers || {}, { contract });

// ---- one line for each thing a structure prints ----

const text = words => ({ kind: 'text', text: words });
const firstWords = cell => ((cell[0] || {}).text || '');

/* Ways of writing one thing, as one of them: a section for each severity and
   a repeat over the severities; a scale as fixed rows and as a list of the
   levels; a table of labels and values with and without a heading row. */
function evenOut(parts) {
	return parts.map(part => {
		const level = part.kind === 'section' && SEVERITIES.find(id => plain(part.heading).split(' ')[0] === id);
		const findings = level && part.parts.find(inner => inner.kind === 'repeat' && inner.over === 'finding' && inner.where && inner.where.severity);
		if (findings) {
			if (level !== SEVERITIES[0]) return null;
			const one = Object.assign({}, part, {
				heading: part.heading.replace(new RegExp(level, 'i'), '{severity.name}'),
				parts: part.parts.map(inner => (inner === findings ? Object.assign({}, inner, { where: undefined }) : inner)),
			});
			return { kind: 'repeat', over: 'severity', parts: evenOut([one]) };
		}
		const scale = part.kind === 'table' && (part.over === 'severity' || (part.rows && part.rows.length === SEVERITIES.length && part.rows.every(row => SEVERITIES.includes(plain(firstWords(row[0]))))));
		if (scale) return { kind: 'text', text: 'the severity scale', state: part.state };
		const out = Object.assign({}, part);
		if (out.parts) out.parts = evenOut(out.parts);
		if (out.kind === 'table' && out.rows && out.columns.length === 2) {
			const [label, value] = out.columns;
			if (label.heading !== 'Detail') out.rows = [[[text(label.heading)], [text(value.heading)]]].concat(out.rows);
			out.columns = [];
		}
		return out;
	}).filter(Boolean);
}

function linesOf(parts, at, out) {
	const within = (change, inner) => linesOf(inner, Object.assign({}, at, change), out);
	parts.forEach(part => {
		const settled = at.settled && (!part.state || part.state.settled);
		const add = words => out.push({ source: at.source, under: at.under, words, settled });
		const filter = part.where ? JSON.stringify(part.where) : '';
		if (part.kind === 'section') {
			add(`# ${plain(part.heading)} ${(part.heading.match(/\{[^}]+\}/g) || []).join(' ')}`);
			within({ under: settled ? plain(part.heading) : OPEN_HEADING }, part.parts);
		} else if (part.kind === 'repeat') {
			add(`repeat ${part.over} ${filter}`);
			within({ source: `${at.source}>${part.over}` }, part.parts);
		} else if (part.kind === 'text') part.text.split('\n').forEach(line => add(line === '{summary.text}' ? 'block summary' : line));
		else if (part.kind === 'block') add(`block ${part.block}`);
		else if (part.kind === 'image') add(`image ${part.image}`);
		else if (part.kind === 'list') add(`list ${part.over || ''} ${part.items.join(' / ')}`);
		else if (part.kind === 'table') {
			add(`table ${part.over || ''} ${filter}`);
			part.columns.forEach(column => {
				add(`column ${column.heading}`);
				if (column.parts) within({ source: `${at.source}>${part.over}`, under: `${at.under}/${plain(column.heading)}`, settled }, column.parts);
			});
			(part.rows || []).forEach(row => row.forEach((cell, index) => within({ under: `${at.under}/${index ? plain(firstWords(row[0])) : 'label'}`, settled }, cell)));
		}
	});
	return out;
}

// The draft's parts with each one's own state on it, found by its path.
function withStates(made) {
	const states = new Map(made.parts.map(entry => [entry.path, entry]));
	const each = (parts, at) => parts.map((part, index) => {
		const here = `${at}[${index}]`;
		const out = Object.assign({}, part, { state: states.get(here) });
		if (part.parts) out.parts = each(part.parts, `${here}.parts`);
		if (part.columns) out.columns = part.columns.map((column, x) => (column.parts ? Object.assign({}, column, { parts: each(column.parts, `${here}.columns[${x}].parts`) }) : column));
		if (part.rows) out.rows = part.rows.map((row, y) => row.map((cell, x) => each(cell, `${here}.rows[${y}][${x}]`)));
		return out;
	});
	return each(made.structure.parts, 'parts');
}

const START = { source: '', under: '', settled: true };
const shown = line => [line.source, line.under, line.words].filter(Boolean).join(' | ');

function score(set, made) {
	const rest = linesOf(evenOut(set.key.parts), START, []);
	const total = rest.length;
	// A heading still being asked about can't say which part a line is under.
	const take = line => {
		const index = rest.findIndex(other => other.source === line.source && other.words === line.words && (other.under === line.under || line.under.split('/')[0] === OPEN_HEADING));
		if (index >= 0) rest.splice(index, 1);
		return index >= 0;
	};
	const drafted = linesOf(evenOut(withStates(made)), START, []);
	const settled = drafted.filter(line => line.settled);
	const wrong = settled.filter(line => !take(line));
	const open = drafted.filter(line => !line.settled);
	open.forEach(take);
	return { set: set.set, total, right: settled.length - wrong.length, wrong: wrong.map(shown), open: open.length, missed: rest.map(shown), questions: made.questions.filter(question => !question.answered).length };
}

module.exports = { setNames, readSet, readDocuments, draftOf, score };

if (require.main === module) {
	const named = process.argv.slice(2).filter(word => !word.startsWith('--'));
	const unknown = named.filter(name => !setNames().includes(name));
	if (unknown.length) {
		console.error(`No set called ${unknown.join(', ')}. The sets are ${setNames().join(', ')}.`);
		process.exit(2);
	}
	(named.length ? named : setNames()).forEach(name => {
		const set = readSet(name);
		const { readings, kinds } = readDocuments(set);
		const result = score(set, draftOf(readings));
		console.log(`${name}: ${result.right} right, ${result.wrong.length} wrong, ${result.open} open and ${result.missed.length} missed, of ${result.total} lines; ${result.questions} questions`);
		kinds.filter(kind => kind.is !== kind.taken).forEach(kind => console.log(`  ${kind.name}: a ${kind.is}, taken for a ${kind.taken}`));
		if (process.argv.includes('--lines')) {
			result.wrong.forEach(line => console.log(`  wrong   ${line}`));
			result.missed.forEach(line => console.log(`  missed  ${line}`));
		}
	});
}
