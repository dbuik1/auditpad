// why-test: logic – the OpenACR YAML writer escapes every string and maps each ACR criterion once to a term OpenACR accepts.
// Focused smoke for report-openacr.js, on invented audits only.
// Proves: the YAML reads back to the document it was written from, tricky
// strings included; the document carries the fields schema openacr-0.1.0
// requires; every Level A and AA criterion of the ACR appears once, in its
// level's chapter, with the ACR's level, and none as not-evaluated; an
// unevaluated criterion has no level and its chapter notes name it; the
// WCAG 2.2 additions are present and 4.1.1 is absent; no catalog is named;
// no document is built without an author email.
//
// Run: node tests/js/smoke_openacr.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const acr = require(path.join(ROOT, 'app', 'report-acr.js'));
const openAcr = require(path.join(ROOT, 'app', 'report-openacr.js'));

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

// A reader for the YAML subset the writer emits: block maps, block lists,
// double-quoted strings with \\ \" \n \t \r and \uXXXX escapes, integers,
// booleans and empty [] or {}. Anything else throws, so output outside the
// subset fails here too.
function parseYaml(text) {
	if (!text.endsWith('\n')) throw new Error('the document does not end with a line break');
	const lines = text.slice(0, -1).split('\n');
	let at = 0;
	const indentOf = line => line.match(/^ */)[0].length;
	const KEY = /^([A-Za-z_][A-Za-z0-9_]*):(?: (.+))?$/;
	function quoted(source) {
		if (!/^"/.test(source)) throw new Error(`not a quoted string: ${source}`);
		let out = '';
		for (let i = 1; i < source.length; i += 1) {
			const ch = source[i];
			if (ch === '"') {
				if (i !== source.length - 1) throw new Error(`text after a closing quote: ${source}`);
				return out;
			}
			if (ch !== '\\') {
				if (ch.charCodeAt(0) < 0x20) throw new Error('an unescaped control character');
				out += ch;
				continue;
			}
			const next = source[i += 1];
			if (next === 'u') {
				const hex = source.slice(i + 1, i + 5);
				if (!/^[0-9A-Fa-f]{4}$/.test(hex)) throw new Error(`a bad \\u escape: ${hex}`);
				out += String.fromCharCode(parseInt(hex, 16));
				i += 4;
			} else if ({ '\\': 1, '"': 1, n: 1, t: 1, r: 1 }[next]) out += { '\\': '\\', '"': '"', n: '\n', t: '\t', r: '\r' }[next];
			else throw new Error(`an escape outside the subset: \\${next}`);
		}
		throw new Error(`an unclosed string: ${source}`);
	}
	function scalar(source) {
		if (source === '[]') return [];
		if (source === '{}') return {};
		if (source === 'true' || source === 'false') return source === 'true';
		if (/^-?\d+$/.test(source)) return Number(source);
		return quoted(source);
	}
	function value(indent) {
		if (at >= lines.length || indentOf(lines[at]) !== indent) throw new Error(`expected a block at indent ${indent}, line ${at + 1}`);
		return lines[at].slice(indent).startsWith('- ') ? list(indent) : map(indent);
	}
	function map(indent) {
		const out = {};
		while (at < lines.length && indentOf(lines[at]) === indent && !lines[at].slice(indent).startsWith('- ')) {
			const match = lines[at].slice(indent).match(KEY);
			if (!match) throw new Error(`not a key line: ${lines[at]}`);
			if (Object.prototype.hasOwnProperty.call(out, match[1])) throw new Error(`a repeated key: ${match[1]}`);
			at += 1;
			out[match[1]] = match[2] !== undefined ? scalar(match[2]) : value(indentOf(lines[at] || '') > indent ? indentOf(lines[at]) : -1);
		}
		return out;
	}
	function list(indent) {
		const out = [];
		while (at < lines.length && indentOf(lines[at]) === indent && lines[at].slice(indent).startsWith('- ')) {
			const rest = lines[at].slice(indent + 2);
			if (KEY.test(rest) || rest.startsWith('- ')) {
				lines[at] = ' '.repeat(indent + 2) + rest;
				out.push(value(indent + 2));
			} else {
				out.push(scalar(rest));
				at += 1;
			}
		}
		return out;
	}
	const doc = map(0);
	if (at !== lines.length) throw new Error(`unread line ${at + 1}: ${lines[at]}`);
	return doc;
}

const ch = (...codes) => String.fromCharCode(...codes);

console.log('YAML writer');
{
	const tricky = [
		'plain', '', ' leading and trailing ', 'yes', 'null', '~', '- dash', '# hash', 'key: value', '@at', '*star', '&amp', '!bang',
		'"quoted"', 'back\\slash', 'line one\nline two', 'tab\there', 'carriage\r\nreturn', '1.10', '007', 'NaN',
		`caf${ch(0xE9)} ${ch(0x2013)} en dash`, `emoji ${ch(0xD83D, 0xDE00)}`, `bell ${ch(0x07)} and nul ${ch(0)}`, `next line ${ch(0x85)}`,
		`separators ${ch(0x2028)} ${ch(0x2029)}`, `bom ${ch(0xFEFF)}`, `delete ${ch(0x7F)}`,
	];
	// Characters YAML will not take raw: C0 controls but tab and line feed,
	// DEL, C1 controls, the line and paragraph separators and the byte order
	// mark.
	const raw = code => (code < 0x20 && code !== 0x09 && code !== 0x0A) || (code >= 0x7F && code <= 0x9F) || code === 0x2028 || code === 0x2029 || code === 0xFEFF;
	const doc = { title: 'T', count: 3, open: false, empty_list: [], empty_map: {}, strings: tricky, nested: [{ a: 'x', b: [{ c: 'y' }, 'z'] }, ['inner'], {}] };
	const yaml = openAcr.toYaml(doc);
	let back = null;
	try { back = parseYaml(yaml); } catch (error) { back = error; }
	assert(!(back instanceof Error) && JSON.stringify(back) === JSON.stringify(doc), 'a document reads back exactly, every tricky string included', back instanceof Error ? back.message : JSON.stringify(back));
	assert([...yaml].every(char => !raw(char.charCodeAt(0))), 'no control character, line separator or byte order mark is written raw');
	const lone = parseYaml(openAcr.toYaml({ s: `a${ch(0xD800)}b${ch(0xDC00)}${ch(0xDC00)}c` })).s;
	assert(lone === `a${ch(0xFFFD)}b${ch(0xFFFD)}${ch(0xFFFD)}c`, 'a lone surrogate is written as U+FFFD', JSON.stringify(lone));
	let threw = false;
	try { openAcr.toYaml({ 'bad key': 'x' }); } catch (error) { threw = true; }
	assert(threw, 'a key that is not a plain name is refused rather than written unquoted');
}

// An audit export: four sample pages, a contact, a summary, a failing
// criterion on one page, one on every page, a passing one, a not applicable
// one, an untested one with its reason, and the rest with no coverage row.
function inventedAudit() {
	return {
		projectDetails: {
			'project-title': 'Invented product',
			'project-summary': 'An invented service.',
			'product-version': '4.2',
			contacts: [{ name: 'Sam Example', email: 'sam@example.test', methods: ['email'] }],
		},
		samplePages: [1, 2, 3, 4].map(n => ({ id: `p${n}`, name: `Page ${n}` })),
		checklist: { 's-summary-text': { details: 'First paragraph.\n\nSecond paragraph: with "quotes".' } },
		findings: [
			{ id: 100, section: 'p1-automated', wcag: '1.1.1', description: 'Image has no text alternative.', pages: ['p1'] },
			{ id: 101, section: 'p1-automated', wcag: '2.4.11', description: 'Sticky header hides the focus.', pages: ['p1', 'p2', 'p3', 'p4'] },
		],
		criterionCoverage: { criteria: [
			{ criterion: '1.1.1', status: 'failing', questionIds: [] },
			{ criterion: '2.4.11', status: 'failing', questionIds: [] },
			{ criterion: '1.4.3', status: 'passing', questionIds: [] },
			{ criterion: '1.2.1', status: 'na', questionIds: [] },
			{ criterion: '2.5.8', status: 'untested', questionIds: [], untestedReasons: ['No pointer device'] },
		] },
	};
}

console.log('OpenACR document');
{
	const audit = inventedAudit();
	const model = acr.buildAcr(audit, { generationDate: '2026-01-01' });
	const contact = openAcr.reportContact(audit);
	const yaml = openAcr.buildOpenAcr(model, contact);
	let doc = null;
	try { doc = parseYaml(yaml); } catch (error) { console.error(yaml); throw error; }
	assert(JSON.stringify(doc) === JSON.stringify(openAcr.buildDocument(model, contact)), 'the YAML reads back to the document it was built from');

	assert(typeof doc.title === 'string' && !!doc.title && typeof doc.product?.name === 'string' && typeof doc.author?.email === 'string',
		'the schema\'s required title, product name and author email are strings');
	assert(doc.product.name === 'Invented product' && doc.product.version === '4.2' && doc.author.email === 'sam@example.test' && doc.author.name === 'Sam Example',
		'product and author come from the audit\'s details and contact', JSON.stringify({ product: doc.product, author: doc.author }));
	assert(doc.report_date === '2026-01-01', 'the report date is the ACR\'s, as an ISO date', doc.report_date);
	assert(typeof doc.notes === 'string' && doc.notes.includes('\n\n') && typeof doc.evaluation_methods_used === 'string', 'notes keep their paragraphs, and the evaluation methods are written');
	assert(!('catalog' in doc) && !('license' in doc) && !('vendor' in doc) && !('legal_disclaimer' in doc), 'no catalog, licence, vendor or disclaimer is invented');
	assert(Object.keys(doc.chapters).join() === 'success_criteria_level_a,success_criteria_level_aa', 'the chapters are Level A and Level AA only', Object.keys(doc.chapters).join());

	const expected = new Map(model.tables.flatMap(table => table.rows.map(row => [row.criterion, { chapter: openAcr.CHAPTERS[table.level], row }])));
	const seen = new Map();
	const problems = [];
	Object.entries(doc.chapters).forEach(([key, chapter]) => {
		chapter.criteria.forEach(item => {
			seen.set(item.num, (seen.get(item.num) || 0) + 1);
			const want = expected.get(item.num);
			if (!want) { problems.push(`${item.num} is not in the ACR`); return; }
			if (want.chapter !== key) problems.push(`${item.num} is in ${key}`);
			const levels = item.components.map(component => component.adherence && component.adherence.level);
			if (want.row.conformance === 'not-evaluated') {
				if (levels.length) problems.push(`${item.num} has a level though the ACR did not evaluate it`);
				if (!String(chapter.notes || '').includes(want.row.name)) problems.push(`${item.num} is not named in its chapter notes`);
			} else {
				if (levels.length !== 1 || levels[0] !== want.row.conformance) problems.push(`${item.num} reads ${levels.join()} not ${want.row.conformance}`);
				if (item.components[0].name !== 'web') problems.push(`${item.num} has component ${item.components[0].name}`);
			}
			levels.forEach(level => { if (!['supports', 'partially-supports', 'does-not-support', 'not-applicable'].includes(level)) problems.push(`${item.num} has level ${level}`); });
		});
	});
	expected.forEach((want, num) => { if (seen.get(num) !== 1) problems.push(`${num} appears ${seen.get(num) || 0} times`); });
	assert(!problems.length && expected.size > 0, 'every Level A and AA criterion appears once, in its chapter, with the ACR\'s level or none', problems.slice(0, 5).join('; '));

	const level = num => {
		const item = Object.values(doc.chapters).flatMap(chapter => chapter.criteria).find(entry => entry.num === num);
		return item && item.components.length ? item.components[0].adherence.level : (item ? 'none' : 'absent');
	};
	assert(level('1.1.1') === 'partially-supports' && level('2.4.11') === 'does-not-support' && level('1.4.3') === 'supports' && level('1.2.1') === 'not-applicable' && level('2.5.8') === 'none',
		'the fixture\'s criteria read as the ACR rates them', ['1.1.1', '2.4.11', '1.4.3', '1.2.1', '2.5.8'].map(level).join());
	assert(['2.4.11', '2.5.7', '2.5.8', '3.2.6', '3.3.7', '3.3.8'].every(num => seen.get(num) === 1) && !seen.has('4.1.1'),
		'the criteria WCAG 2.2 adds are present and 4.1.1 is absent');
	assert(String(doc.chapters.success_criteria_level_aa.notes).includes('No pointer device'), 'an untested criterion\'s reason is in its chapter notes');
}

console.log('Author email');
{
	const model = acr.buildAcr(inventedAudit(), { generationDate: '2026-01-01' });
	const refuses = email => { try { openAcr.buildOpenAcr(model, { email }); return false; } catch (error) { return true; } };
	assert(refuses('') && refuses(undefined) && refuses('Sam Example') && refuses('sam@example'), 'no document is built without an email address');
	const hidden = inventedAudit();
	hidden.projectDetails.contacts = [{ name: 'Sam Example', email: 'sam@example.test', methods: ['phone'], phone: '01632 960000' }];
	assert(openAcr.reportContact(hidden).email === '', 'a contact whose email method is off gives no email');
	assert(openAcr.reportContact({ projectDetails: { contacts: [{ name: '' }, { name: 'Second', email: 'b@example.test' }] } }).name === 'Second', 'the contact is the first one with something to show, as the ACR picks it');
}

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll OpenACR checks passed');
process.exit(0);
