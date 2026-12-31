/* Smoke test: a report format drafted from Word files by rule keeps what the
   documents settle, asks about the rest, and never carries one client's
   report into the next.

   why-test: data loss and privacy – a client's words in a shared format, or a guess nobody is asked about

   The documents are the invented sets in tests/fixtures/report-drafts/, made
   into real Word files in memory. Each set has the format a careful person
   would build from it, and tools/eval_report_drafts.js compares the two.

   Covered:
     - each file is told apart as a blank template or a filled-in report;
     - every draft is a valid structure, its open parts each belong to a
       listed question, no settled line differs from the set's key, and
       most of what the documents settle is settled;
     - a template with two filled-in copies composes a Word test report with
       the template's headings in the template's order;
     - no client's name, service or address, and none of a single client's
       prose, reaches the draft, the saved answers included;
     - text two clearly different clients share is asked about before it
       becomes fixed, and the answer settles it;
     - words written as an answer are kept whatever the question, and
       leaving everything out still gives a valid format;
     - an open part of a blank template keeps the template's own words;
     - built-in JavaScript names, a heading in a table cell and a line of
       many gaps are read;
     - a client's name is kept out of a draft from a table, a label, a
       two-letter name and a second name as well as from prose;
     - lines that differ between two reports are both kept;
     - a passage only one report has is offered only answers it can take, and
       an answer that does not reach it does not count as given;
     - a Word file of more than 20,000 paragraphs is refused.

   Run: node tests/js/smoke_report_drafts.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { readFullSample } = require('./helpers/sample-audit.js');
const { ROOT } = require('./helpers/boot-workbench.js');
const { formatDocument } = require('./helpers/invented-structure.js');
const { documentBytes } = require('./helpers/invented-reports.js');
const evaluation = require(path.join(ROOT, 'tools', 'eval_report_drafts.js'));
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const ReportDraft = require(path.join(ROOT, 'app', 'report-draft.js'));
const Setup = require(path.join(ROOT, 'app', 'workbench-report-setup.js'));
const contentContract = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const { JSDOM } = require('jsdom');

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const copyOf = value => JSON.parse(JSON.stringify(value));
const clean = value => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
const validKit = (id, structure) => contentContract.validateReportKitDocument(copyOf(formatDocument(id, structure)));

const sets = new Map(evaluation.setNames().map(name => {
	const set = evaluation.readSet(name);
	const { readings, kinds } = evaluation.readDocuments(set);
	return [name, { set, readings, kinds, made: evaluation.draftOf(readings) }];
}));

// Every string a structure holds, whatever part it is in.
function wordsIn(value, out = []) {
	if (typeof value === 'string') out.push(value);
	else if (value && typeof value === 'object') Object.values(value).forEach(inner => wordsIn(inner, out));
	return out;
}

// ---- every set ----

const mistaken = [...sets].flatMap(([name, { kinds }]) => kinds.filter(kind => kind.is !== kind.taken).map(kind => `${name}: ${kind.name} taken for a ${kind.taken}`));
check('each file is told apart as a template or a filled-in report', sets.size > 0 && !mistaken.length, mistaken.join('\n      '));

// A draft that asks about everything settles nothing wrongly either, so each
// set has a floor, a few lines under what its documents are known to settle.
const LEAST_SETTLED = { agency: 50, civic: 33, fieldnotes: 25, harbour: 46, ledger: 64, northgate: 73, oneclient: 39, plainword: 55, single: 19, solo: 7, twoclients: 27 };
sets.forEach(({ set, made }, name) => {
	let refused = '';
	try { validKit(`example-${name}`, made.structure); } catch (error) { refused = error.message; }
	check(`${name}: the draft is a valid format`, !refused, refused);
	const result = evaluation.score(set, made);
	check(`${name}: nothing is settled wrongly`, !result.wrong.length, result.wrong.join('\n      '));
	check(`${name}: at least ${LEAST_SETTLED[name]} lines of the key are settled`, result.right >= LEAST_SETTLED[name], `${result.right} settled`);
	const asked = new Set(made.questions.filter(question => question.items.length && question.choices.length).map(question => question.key));
	const silent = made.parts.filter(part => !part.settled && !asked.has(part.question));
	check(`${name}: every unsettled part belongs to a question with choices`, !silent.length, JSON.stringify(silent.slice(0, 5)));
});

// ---- a template with two filled-in copies ----

const northgate = sets.get('northgate');
const audit = readFullSample();
const shot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const northgateKit = validKit('example-northgate', northgate.made.structure);
audit.preferences = Object.assign({}, audit.preferences, { reportKit: northgateKit.id });
audit.checklist['q-p3-desktop-custom'] = {
	answer: 'no', customisationBeforeImage: shot,
	browserResults: [{ browser: 'Chrome', text: 'The search box kept its white background.', image: shot }, { browser: 'Firefox', text: 'Custom colours were applied.', image: '' }],
};
const composed = ReportDocument.compose(audit, {
	skeleton: writer.readSkeleton(tagged, { libraries }),
	fieldNames: writer.templateFieldNames(tagged, { libraries }),
	generationDate: '2026-03-14',
	kit: northgateKit,
});
const bytes = writer.render(writer.bodyOnlyTemplate(tagged, { libraries }), composed.model, { libraries }).bytes;
const word = new JSDOM(new libraries.PizZip(bytes).file('word/document.xml').asText(), { contentType: 'application/xml' }).window.document;
const headings = [...word.getElementsByTagName('w:p')].filter(p => {
	const style = p.getElementsByTagName('w:pStyle')[0];
	return style && /^Heading[2-6]$/.test(style.getAttribute('w:val'));
}).map(p => clean([...p.getElementsByTagName('w:t')].map(t => t.textContent).join('')));
// The template's own headings, its browser part printed once for each browser
// in the audit and its severity part once more for findings without a
// severity. Its typed numbers become the format's.
const TEMPLATE_HEADINGS = [
	'1. Executive summary',
	'2. About this audit', '2.1 Scope', '2.2 Pages tested', '2.3 Test environment',
	'3. Methodology',
	'4. Summary of results', '4.1 Conformance by success criterion',
	'5. Detailed findings', '5.1 Critical issues', '5.2 Serious issues', '5.3 Moderate issues', '5.4 Minor issues', '5.5 Unrated issues',
	'6. Browser customisation', '6.1 Before customisation', '6.2 Google Chrome', '6.3 Firefox', '6.4 Microsoft Edge',
	'7. Next steps',
	'8. Contact us',
];
check('a template with two copies gives a test report with the template\'s parts in order', JSON.stringify(headings) === JSON.stringify(TEMPLATE_HEADINGS), JSON.stringify(headings));
check('what the template and its copies leave open is asked', northgate.made.questions.length > 0);

// ---- what a report says about its client ----

const CLIENTS = {
	agency: ['Oakbridge', 'Thistledown', 'Saltgrass', 'Ruth Penhallow', 'Callum Vey'],
	civic: ['Hollin Vale', 'HVBC', 'hollinvale', 'Report It', 'Digital Services Board'],
	fieldnotes: ['Corran', 'Ardmuir', 'Quillfeather', 'Priya Venn', 'Adebayo'],
	harbour: ['Tamsin', 'Pellow'],
	northgate: ['Elmfield', 'Quayside'],
	oneclient: ['Riverside', 'RHT', 'riversidehousing', 'Brennock', 'Castellane', 'tenant'],
	single: ['Kestrel', 'journey planner', 'Saltash', 'Live departures'],
	solo: ['Marrowby', 'marrowbygardens'],
	twoclients: ['Marlow Vale', 'marlowvale', 'Pebble', 'pebbleandpine', 'Rourke', 'Fairweather'],
};
const names = (structure, known) => wordsIn(structure).filter(words => known.some(name => words.toLowerCase().includes(name.toLowerCase())));
Object.entries(CLIENTS).forEach(([name, known]) => {
	const { readings, made } = sets.get(name);
	check(`${name}: the draft names nobody from the reports`, !names(made.structure, known).length, names(made.structure, known).join('\n      '));
	// Whatever is answered, "fixed text" is never offered over a client's name.
	const answers = Object.fromEntries(made.questions.filter(question => question.choices.includes('fixed')).map(question => [question.key, { choice: 'fixed' }]));
	const answered = names(evaluation.draftOf(readings, answers).structure, known);
	check(`${name}: keeping every offered passage as fixed text still names nobody`, !answered.length, answered.join('\n      '));
});

// One client's reports can't show which of their words are the organisation's.
const proseIn = structure => wordsIn(structure).flatMap(words => words.split('\n')).filter(words => words.replace(/\{[^}]*\}|\[to be completed\]/g, ' ').split(/\s+/).filter(Boolean).length > 8);
['oneclient', 'civic', 'single', 'solo'].forEach(name => {
	const { made } = sets.get(name);
	check(`${name}: none of one client's prose is kept without being asked about`, !proseIn(made.structure).length, proseIn(made.structure).join('\n      '));
	check(`${name}: nothing is put forward as shared between clients`, !made.questions.some(question => question.reason === 'shared'));
});

// ---- answering ----

const two = sets.get('twoclients');
const shared = two.made.questions.find(question => question.reason === 'shared');
check('text two different clients share is asked about, and left out of the draft until then', shared && shared.items.every(item => item.from.length === 2) && !proseIn(two.made.structure).length);
const key = JSON.stringify(two.set.key.parts);
const kept = evaluation.draftOf(two.readings, { [shared.key]: { choice: 'fixed' } });
const keptProse = proseIn(kept.structure);
check('saying it is fixed text puts it in the draft as the key has it', keptProse.length > 0 && keptProse.every(words => key.includes(JSON.stringify(words).slice(1, -1))) && !evaluation.score(two.set, kept).wrong.length, keptProse.concat(evaluation.score(two.set, kept).wrong).join('\n      '));
check('an answered question settles its parts and leaves the others open', kept.questions.find(question => question.key === shared.key).answered && kept.parts.filter(part => part.question === shared.key).every(part => part.settled) && kept.parts.some(part => !part.settled));
const passage = shared.items.find(item => proseIn(item.text).length);
const oneByOne = evaluation.draftOf(two.readings, { [shared.key]: { items: Object.fromEntries(shared.items.filter(item => item !== passage).map(item => [item.id, { choice: 'fixed' }])) } });
const stillOpen = oneByOne.parts.filter(part => part.question === shared.key && !part.settled);
check('answering one passage at a time leaves the passage not answered open', proseIn(oneByOne.structure).length < keptProse.length && stillOpen.length > 0 && stillOpen.every(part => part.item === passage.id), JSON.stringify(stillOpen));

// Somebody's own words are the one answer nothing else can give back.
const OWN_WORDS = 'Quokkas wrote this part.';
const dropped = [...sets].flatMap(([name, { readings, made }]) => made.questions.flatMap(question => {
	const { structure } = evaluation.draftOf(readings, { [question.key]: { items: { [question.items[0].id]: { choice: 'text', text: OWN_WORDS } } } });
	let refused = '';
	try { validKit(`example-${name}`, structure); } catch (error) { refused = error.message; }
	return refused || !wordsIn(structure).some(words => words.includes(OWN_WORDS)) ? [`${name}: ${question.key} ${refused}`] : [];
}));
check('words written as an answer reach the format whatever the question', !dropped.length, dropped.join('\n      '));

const onlyGap = [{ id: 'd0', name: 'd0.docx', kind: 'template', outline: writer.readOutline(documentBytes([{ h: 1, text: '[Colour]' }, { p: '[Colour]' }]), { libraries }) }];
const gapAsked = evaluation.draftOf(onlyGap).questions;
let emptied = '';
try { validKit('example-empty', evaluation.draftOf(onlyGap, Object.fromEntries(gapAsked.map(question => [question.key, { choice: 'leave-out' }]))).structure); } catch (error) { emptied = error.message; }
check('leaving out the only part still gives a valid format', gapAsked.length > 0 && !emptied, emptied);

// ---- a blank template's open parts ----

const plainword = sets.get('plainword');
const held = plainword.made.questions.flatMap(question => question.items).find(item => item.text.includes('Delete this section for private sector clients'));
check('an open part of a blank template keeps the template\'s words', held && wordsIn(plainword.made.structure).some(words => words.includes('Delete this section for private sector clients')));

// ---- awkward documents ----

const drafted = documents => evaluation.draftOf(documents.map(([kind, blocks], index) => ({
	id: `d${index}`, name: `d${index}.docx`, kind, outline: writer.readOutline(documentBytes(blocks), { libraries }),
})));
const builtIn = drafted([['template', [{ h: 1, text: 'Constructor' }, { p: 'constructor: [constructor]' }, { table: [['constructor', 'toString'], ['valueOf', '[valueOf]']], header: true }]]]);
check('a heading and labels named like a JavaScript built-in are read', builtIn.structure.parts.some(part => part.kind === 'section' && part.heading === 'Constructor'), JSON.stringify(builtIn.structure));
// A matcher that backtracks over every gap never returns from this pair.
const manyGaps = drafted([
	['template', [{ h: 1, text: 'Scope' }, { p: `${'[client name] and '.repeat(40)}end.` }]],
	['report', [{ h: 1, text: 'Scope' }, { p: `${'x and '.repeat(60)}!` }]],
]);
check('a line of many gaps is compared with a long paragraph it does not fit', manyGaps.parts.some(part => !part.settled), JSON.stringify(manyGaps.parts));

const inCell = drafted([['report', [{ h: 1, text: 'Scope' }, { table: [[[{ h: 2, text: 'Device' }], 'x'], ['a', 'b']] }]]]);
check('a heading inside a table cell is read', inCell.structure.parts.length === 1, JSON.stringify(inCell.structure));
const started = Date.now();
drafted([['template', [{ h: 1, text: 'Scope' }, { p: '«'.repeat(19990) }]]]);
check('a paragraph of opening marks is read without backtracking', Date.now() - started < 5000, `${Date.now() - started} ms`);

// A heading can't rest on a value an audit may not have, so it is asked about.
const optional = drafted([['template', [{ h: 1, text: '[iOS]' }, { p: 'Device' }]]]);
check('a heading that names a value an audit may not have is asked about', optional.parts.some(part => !part.settled) && optional.parts.every(part => part.settled || optional.questions.some(question => question.key === part.question && question.choices.length)), JSON.stringify(optional.parts));

// ---- names in places the rules for prose don't reach ----

const CALLED = ['Zorbix', 'Noltix'];
const inReports = blocks => drafted(CALLED.map(name => ['report', blocks(name, `${name.toLowerCase()}.invalid`)]));
const unnamed = (label, made, known = CALLED) => check(label, !names(made.structure, known).length, JSON.stringify(made.structure));
const titled = inReports((name, address) => [{ p: `Website: ${name}` }, { p: `URL: ${address}` }, { h: 1, text: 'Scope' }, { table: [[name], [address]], header: true }]);
unnamed('a table headed with each client\'s name carries neither', titled);
unnamed('a label with the client\'s name in it is asked about', drafted([['report', [{ p: 'Client: Zorbix' }, { h: 1, text: 'Scope' }, { p: 'Website (Zorbix): Store' }]]]));
const keptFixed = blocks => {
	const documents = [['report', blocks]];
	const readings = documents.map(([kind, parts]) => ({ id: 'd0', name: 'd0.docx', kind, outline: writer.readOutline(documentBytes(parts), { libraries }) }));
	const made = evaluation.draftOf(readings);
	return evaluation.draftOf(readings, Object.fromEntries(made.questions.filter(question => question.choices.includes('fixed')).map(question => [question.key, { choice: 'fixed' }])));
};
unnamed('a client known by two letters is never offered as fixed text', keptFixed([{ p: 'Client: XY' }, { h: 1, text: 'Scope' }, { p: 'Ask XY.' }]), ['XY']);
unnamed('a second client named in a report is never offered as fixed text', keptFixed([{ p: 'Client: Zorbix' }, { p: 'Client: Noltix' }, { h: 1, text: 'Scope' }, { p: 'Ask Noltix.' }]));

// A report full of bracketed technical names is still a report about somebody.
const bracketed = writer.readOutline(documentBytes([{ h: 1, text: 'Scope' }, { p: 'We used [WCAG] [ARIA] [HTML].' }, { p: 'Zorbix sells boats.' }]), { libraries });
check('technical names in brackets don\'t make a report a blank template', ReportDraft.recognise('Audit.docx', bracketed) === 'report');

// ---- reports whose lines differ ----

const unlike = wordsIn(drafted([
	['report', [{ h: 1, text: 'Scope' }, { p: 'Auditor: Alex Person' }]],
	['report', [{ h: 1, text: 'Scope' }, { p: 'Version: 3' }]],
]).structure).join('\n');
check('lines with different labels in the same place are both kept', unlike.includes('{tester.names}') && unlike.includes('{audit.version}'), unlike);

// Tables with the same headings are told apart only by their rows.
const ROWS = [['Alpha', 'Red', 'North'], ['Beta', 'Blue', 'South']];
const tables = drafted(CALLED.map((name, index) => ['report', [{ p: `Client: ${name}` }, { h: 1, text: 'Kit' }, { table: [['Widget', 'Shade', 'Side'], ROWS[index]], header: true }]]));
const tableItem = tables.questions.flatMap(question => question.items).find(item => item.text.includes('Widget'));
check('a question about a table shows each report\'s own rows', !!tableItem && tableItem.wordings.length === 2 && ROWS.every((row, index) => row.every(cell => tableItem.wordings[index].text.includes(cell))), JSON.stringify(tableItem));

// ---- a passage only one report has ----

// Beside a part that can be answered another way, one answer for both must
// not count as given while the passage goes without one.
const ONLY = 'We ran three sessions with disabled people.';
const SHARED = 'Two auditors test every page in the sample.';
const BOTH = 'We do not rely on automated tools for any result.';
const DIFFERS = ['The council opened its planning system to us.', 'Volunteers lent us their tablets.', 'Branch staff joined our calls.'];
const threeReports = section => [['Zorbix', 'Harbour permits'], ['Noltix', 'Garden club'], ['Quendle', 'Coin desk']].map(([client, service], index) => ['report', [
	{ p: client, style: 'Title' }, { p: `Client: ${client}\nWebsite: https://${service.toLowerCase().replace(' ', '')}.example` },
	{ h: 1, text: 'How we test' }, ...section(index).map(p => ({ p })),
]]);
const setupOf = documents => documents.reduce((held, [kind, blocks], index) => {
	const next = Setup.withFile(held, `Report ${index}.docx`, { outline: writer.readOutline(documentBytes(blocks), { libraries }) });
	return Setup.withKind(next, next.files[index].id, kind);
}, Setup.create());
const draftIn = state => Setup.draft(state, { contract: JSON.parse(contentContract.rawJson), label: 'Report format' });
const placed = {
	'beside one two reports have': setupOf([['template', [{ h: 1, text: 'How we test' }, { p: SHARED }]], ...threeReports(index => (index === 1 ? [ONLY, SHARED] : [SHARED, BOTH]))]),
	'beside one that differs in each': setupOf(threeReports(index => (index === 1 ? [ONLY, SHARED, DIFFERS[index]] : [SHARED, DIFFERS[index]]))),
};
Object.entries(placed).forEach(([where, state]) => {
	const about = made => made.questions.filter(question => question.items.some(item => item.text === ONLY));
	const [question] = about(draftIn(state));
	const spoiled = question.choices.filter(choice => {
		const next = Setup.withAnswer(state, question, { choice });
		const { questions } = ReportDraft.build(next.files, next.answers, {});
		return !questions.find(entry => entry.key === question.key).items.every(item => item.settled);
	});
	check(`a passage in one report ${where}: every answer offered for both settles both`, question.items.length === 2 && !spoiled.length, spoiled.join());
	const taken = draftIn(Setup.withAnswer(state, question, { choice: 'fixed' }));
	check(`a passage in one report ${where}: an answer that does not reach it leaves the question open`, !about(taken)[0].answer, JSON.stringify(about(taken)[0].answer));

	const split = Setup.withSplit(state, question);
	const wrong = draftIn(split).questions.filter(entry => entry.key === question.key).flatMap(entry => entry.choices.filter(choice => {
		const answered = draftIn(Setup.withAnswer(split, entry, { choice })).questions.find(other => other.id === entry.id);
		return !answered || !answered.answer;
	}).map(choice => `${entry.items[0].text} ${choice}`));
	check(`a passage in one report ${where}: asked by itself, it is offered only answers it can take`, !wrong.length, wrong.join('\n      '));
});

const besideGap = setupOf([['template', [{ h: 1, text: 'How we test' }, { p: SHARED }, { p: '[Client name]' }]], ...threeReports(index => [SHARED, ...(index === 1 ? [ONLY] : []), ['Zorbix', 'Noltix', 'Quendle'][index]])]);
check('a passage in one report is asked about where the template also leaves a gap', draftIn(besideGap).questions.some(question => question.items.some(item => item.text === ONLY)));

// An answer kept by its item's id must not move to a passage asked about
// beside it.
const PICTURES = ['One of the sessions.', 'The room we used.'];
const withPictures = setupOf([['template', [{ h: 1, text: 'How we test' }, { p: '[Client name]' }]], ...threeReports(index => [['Zorbix', 'Noltix', 'Quendle'][index]])]
	.map(([kind, blocks], index) => [kind, index === 2 ? blocks.concat({ p: ONLY }, ...PICTURES.map(alt => ({ image: alt }))) : blocks]));
const asksAbout = text => draftIn(withPictures).questions.find(question => question.items.some(item => item.text === text));
const pictured = draftIn(withPictures).questions.find(question => question.items.some(item => PICTURES.some(alt => item.text.includes(alt))));
check('pictures and a passage beside a gap are both asked about', !!pictured && !!asksAbout(ONLY), JSON.stringify(draftIn(withPictures).questions.map(question => question.items.map(item => item.text))));
check('and in questions of their own', !!pictured && !pictured.items.some(item => item.text === ONLY));

// A suggestion kept from an earlier draft, for an answer its question no
// longer takes.
{
	const [question] = draftIn(placed['beside one that differs in each']).questions.filter(entry => entry.items.some(item => item.text === ONLY));
	const suggest = choice => draftIn(Object.assign({}, placed['beside one that differs in each'], { suggestions: { [question.id]: { choice, sure: false, moment: null } } })).questions.find(entry => entry.id === question.id).suggestion;
	check('a suggestion its question still takes is shown', !!suggest(question.choices[0]));
	check('a suggestion its question can no longer take is not', !question.choices.concat(question.also).includes('fixed') && suggest('fixed') === null, JSON.stringify(suggest('fixed')));
}

// An instruction asks for the methodology, and so does the table under it.
{
	const readings = [{ id: 'd0', name: 'd0.docx', kind: 'template', outline: writer.readOutline(documentBytes([
		{ h: 1, text: 'Methodology' }, { p: '[Describe your approach]' }, { table: [['Stage', 'Who', 'When'], ['', '', '']], header: true },
	]), { libraries }) }];
	const blocks = made => JSON.stringify(made.structure).split('"methodology"').length - 1;
	const question = evaluation.draftOf(readings).questions.find(entry => entry.choices.includes('block:methodology'));
	const answered = question && evaluation.draftOf(readings, { [question.key]: { choice: 'block:methodology' } });
	check('a part an instruction and a table both ask for is printed once', !!answered && blocks(answered) === 1, answered ? `${blocks(answered)} times` : 'not asked about');
}

// A cover page with a place for the report has no parts to draft.
{
	const cover = documentBytes([{ p: 'Prepared for the client' }, { p: 'Generated sections go here.' }]);
	const made = draftIn(Setup.withFile(Setup.create(), 'Cover page.docx', { outline: writer.readOutline(cover, { libraries }), bytes: cover }));
	check('a template with no headings drafts no report format, so the format in use stands', made.document === null && made.structure === null, JSON.stringify(made.structure));
}

// ---- files the reader refuses ----

const paragraphs = Array.from({ length: 20001 }, () => ({ p: 'x' }));
let tooLong = null;
try { writer.readOutline(documentBytes(paragraphs), { libraries }); } catch (error) { tooLong = error; }
check('a document of more than 20,000 paragraphs is refused', !!tooLong);

console.log(failures ? `\n${failures} failure(s)` : '\nAll report draft checks passed');
process.exit(failures ? 1 : 0);
