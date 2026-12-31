// why-test: security – a hostile or damaged Word file must give a reason, never an exception or an unbounded unpack
//
// What workbench-word-comments.js refuses, and which comments it counts.
// Every file is built here from invented text. That its areas match the Word
// report converter is tests/python/smoke_word_comments.py.
//
// Run: node tests/js/smoke_word_comments.js
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const Comments = require(path.join(ROOT, 'app', 'workbench-word-comments.js'));
const { loadLibraries } = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const { commentedReport } = require('./helpers/invented-comments');
const { makeTemplate, para, TEMPLATE_CONTENT_TYPE } = require('./helpers/invented-templates');

const libraries = loadLibraries();
const { PizZip } = libraries;
let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	failures += 1;
	console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${detail}`}`);
}
const read = bytes => Comments.read(bytes, { libraries });

function rewrite(bytes, change) {
	const zip = new PizZip(bytes);
	change(zip);
	return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

async function refuses(label, bytes, code) {
	let result;
	try { result = await read(bytes); } catch (error) { check(label, false, `threw ${error}`); return; }
	check(label, result.ok === false && result.code === code && result.message.length > 0, JSON.stringify(result).slice(0, 300));
}

// The size written in the zip's directory for one entry, made false.
function lieAboutSize(bytes, name) {
	const out = Buffer.from(bytes);
	const directory = out.lastIndexOf(name) - 46;
	if (out.readUInt32LE(directory) !== 0x02014b50) throw new Error('the directory entry was not found');
	out.writeUInt32LE(100, directory + 24);
	return out;
}

(async () => {
	const report = commentedReport(['Which pages?', '', 'Please check this.']);
	const found = await read(report);
	check('comments with words are kept and an empty one is counted apart',
		found.ok && found.comments.map(item => item.text).join('|') === 'Which pages?|Please check this.' && found.empty === 1, JSON.stringify(found));
	check('a comment carries the area it was made in', found.ok && found.comments[0].area.criterion === 1 && found.comments[0].area.questionIds.includes('q-p1-alttext-exists'));
	check('a report is not called a template', found.template === false);
	const template = await read(makeTemplate({ contentType: TEMPLATE_CONTENT_TYPE }));
	check('a Word template is told apart by its content', template.ok && template.template === true && !template.comments.length, JSON.stringify(template));

	for (const [label, value] of [['nothing', null], ['text', 'words'], ['a number', 7], ['an object', {}], ['no bytes', new Uint8Array(0)], ['bytes that are no zip', Buffer.from('plain words')]]) {
		await refuses(`${label} is refused`, value, 'not-zip');
	}
	await refuses('a zip cut short is refused', report.subarray(0, report.length >> 1), 'unreadable');
	const spreadsheet = new PizZip();
	spreadsheet.file('xl/workbook.xml', '<workbook/>');
	spreadsheet.file('__proto__', 'x');
	await refuses('another kind of zip is refused', spreadsheet.generate({ type: 'uint8array' }), 'not-word');
	await refuses('a part that defines entities is refused', rewrite(report, zip => {
		zip.file('word/document.xml', zip.file('word/document.xml').asText().replace('<w:document', '<!DOCTYPE d [<!ENTITY a "aaaa">]><w:document'));
	}), 'unreadable');
	await refuses('broken XML is refused', rewrite(report, zip => zip.file('word/document.xml', '<w:document><w:body>')), 'unreadable');
	await refuses('a Strict Open XML file is refused', rewrite(report, zip => {
		zip.file('_rels/.rels', zip.file('_rels/.rels').asText().replace(/http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\//g, 'http://purl.oclc.org/ooxml/officeDocument/relationships/'));
	}), 'strict');

	const bomb = rewrite(report, zip => zip.file('word/document.xml', Buffer.alloc(Comments.MAX_PART_BYTES + 1, 0x20)));
	await refuses('a part that unpacks past the cap is refused', bomb, 'too-large');
	await refuses('so is one that gives a false size', lieAboutSize(bomb, 'word/document.xml'), 'too-large');

	const depth = 200000;
	const nested = await read(makeTemplate({ body: `${'<w:p><w:r>'.repeat(depth)}${'</w:r></w:p>'.repeat(depth)}${para('End')}` }))
		.catch(error => `threw ${error}`);
	check('very deep nesting gives a result', typeof nested === 'object' && typeof nested.ok === 'boolean', String(nested));

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll Word comment checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => { console.error(error); process.exit(2); });
