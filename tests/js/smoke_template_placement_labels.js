// The "Where the report goes" choices for an organisation template with no
// body anchor. Each paragraph the report can replace gets its own label:
// unique text names itself, a placeholder repeated under several headings
// names the nearest heading above it, and labels still alike are numbered
// in document order.
//
// Run: node tests/js/smoke_template_placement_labels.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const path = require('path');
const WorkbenchGenerate = require(path.join(__dirname, '..', '..', 'app', 'workbench-generate.js'));

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const PLACEHOLDER = 'Write this section here.';
let index = 0;
const para = (text, style = 'normal', extra = {}) => Object.assign({ index: index++, text, style, endsSection: false }, extra);
const paragraphs = [
	para('Northwind accessibility review', 'title'),
	para('About this review', 'heading 1'),
	para(PLACEHOLDER),
	para('Findings', 'heading 1'),
	para(PLACEHOLDER),
	para(PLACEHOLDER),
	para(''),
	para('Appendix', 'heading 2'),
	para('Closing note'),
	para('', 'normal', { endsSection: true }),
];
// A label's parts: the texts it quotes, in order, and the numbers it
// carries. The words around them are free to change.
const quoted = label => (String(label).match(/“[^”]*”/g) || []).map(part => part.slice(1, -1));
const shape = label => `${quoted(label).join(' / ')} # ${(String(label).match(/\d+/g) || []).join(',')}`;
const labels = WorkbenchGenerate.placementLabels(paragraphs);
const all = Array.from(labels.values());

check(shape(labels.get(0)) === 'Northwind accessibility review # ' && shape(labels.get(8)) === 'Closing note # ',
	'a paragraph whose text is unique is named by its text alone', JSON.stringify(all));
check(shape(labels.get(2)) === `${PLACEHOLDER} / About this review # `,
	'a repeated placeholder names the nearest heading above it', labels.get(2));
check(shape(labels.get(4)) === `${PLACEHOLDER} / Findings # 1,2`
	&& shape(labels.get(5)) === `${PLACEHOLDER} / Findings # 2,2`,
	'placeholders still alike under one heading are numbered in document order', `${labels.get(4)} | ${labels.get(5)}`);
check(new Set(all).size === all.length, 'no two choices read the same', JSON.stringify(all));
check(!labels.has(6) && !labels.has(9), 'empty paragraphs and the section break are not offered');

const unanchored = WorkbenchGenerate.placementLabels([
	{ index: 0, text: PLACEHOLDER, style: 'normal', endsSection: false },
	{ index: 1, text: PLACEHOLDER, style: 'normal', endsSection: false },
]);
check(shape(unanchored.get(0)) === `${PLACEHOLDER} # 1,2` && shape(unanchored.get(1)) === `${PLACEHOLDER} # 2,2`,
	'repeats with no heading above them are told apart by position', JSON.stringify(Array.from(unanchored.values())));

if (failures) {
	console.error(`\n${failures} placement label check(s) failed.`);
	process.exit(1);
}
console.log('\nAll placement label checks passed.');
process.exit(0);
