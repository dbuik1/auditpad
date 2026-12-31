// Focused smoke for the extractor in tools/build-wcag-sources.js.
//
// The bundled WCAG sources are quoted evidence, so what the build takes out
// of a page has to be the page's own words and nothing else. This drives the
// extractor over two invented fixtures in the shape of the documents it
// reads – tests/js/fixtures/wcag-sources/ – and checks what comes out: the
// criterion's own text as one normative passage, its notes as informative
// passages of their own, the definitions it links (and only those), each
// Understanding section as informative passages with stable ids, the criteria
// a document refers to, and page furniture left out. White space is the one
// thing normalised. Nothing here touches the network; the fixtures hold
// invented wording, never W3C text.
//
// Run: node tests/js/smoke_wcag_sources_build.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURES = path.join(__dirname, 'fixtures', 'wcag-sources');
const build = require(path.join(ROOT, 'tools', 'build-wcag-sources.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('WCAG sources extractor');

const CRITERIA = {
	'1.1.1': { level: 'A', slug: 'sample-alpha' },
	'1.4.3': { level: 'AA', slug: 'sample-beta' },
	'2.4.13': { level: 'AAA', slug: 'sample-gamma' },
};
const SPEC_URL = 'https://example.org/spec/';
const GUIDE_URL = 'https://example.org/understanding/sample-alpha.html';

const parse = html => new JSDOM(html).window.document;
const recommendationHtml = fs.readFileSync(path.join(FIXTURES, 'recommendation.html'), 'utf8');
// One block long enough that the intent has to be split into two passages.
const longBlock = Array.from({ length: 40 }, (unused, index) => `Bench widget ${index + 1} waits for its lamp.`).join(' ');
const understandingHtml = fs.readFileSync(path.join(FIXTURES, 'understanding.html'), 'utf8').replace('WORKSHOP-FILLER', longBlock);

// ---- 1. the specification -------------------------------------------------
const fromSpec = build.extractRecommendation(parse(recommendationHtml), CRITERIA, SPEC_URL);
const byId = new Map(fromSpec.passages.map(passage => [passage.id, passage]));
const sc = byId.get('wcag22/1.1.1/sc');

check('every Level A and AA criterion yields its own text, and a Level AAA criterion is left out',
	byId.has('wcag22/1.1.1/sc') && byId.has('wcag22/1.4.3/sc') && !byId.has('wcag22/2.4.13/sc') && fromSpec.missing.length === 0,
	Array.from(byId.keys()).join(', '));
check('the criterion text is one normative passage, block by block, with white space normalised and nothing else changed',
	!!sc && sc.kind === 'normative' && sc.section === 'sc' && sc.criterion === '1.1.1'
	&& sc.text === [
		'Every fixture widget shows a green lamp, except in the cases below.',
		'Workshop',
		'A widget on the workshop bench needs no lamp.',
		'Spare',
		'A spare widget kept in a storage crate needs no lamp.',
	].join('\n'),
	JSON.stringify(sc && sc.text));
check('the heading, its permalink, the links to other documents and the level line are left out of the text',
	!!sc && !/Success Criterion|Understanding Sample|How to Meet|Level A|Permalink/.test(sc.text)
	&& !/New|Level AA/.test(byId.get('wcag22/1.4.3/sc').text));
check('the criterion\'s title is read from its heading without the number',
	fromSpec.titles['1.1.1'] === 'Sample Alpha' && fromSpec.titles['1.4.3'] === 'Sample Beta (Minimum)');
check('each note is an informative passage of its own, without its marker, and is not part of the normative text',
	byId.get('wcag22/1.1.1/note/1')?.text === 'A lamp that blinks counts as a lamp.'
	&& byId.get('wcag22/1.1.1/note/2')?.text === 'Paint is not a lamp.'
	&& byId.get('wcag22/1.1.1/note/1').kind === 'informative' && byId.get('wcag22/1.1.1/note/1').section === 'note'
	&& !sc.text.includes('blinks') && !byId.has('wcag22/1.4.3/note/1'));
check('every passage links its own place in the source',
	sc.url === `${SPEC_URL}#sample-alpha` && byId.get('wcag22/1.1.1/note/1').url === `${SPEC_URL}#sample-alpha`
	&& byId.get('wcag22/dfn/fixture-widget')?.url === `${SPEC_URL}#dfn-fixture-widget`);

const widget = byId.get('wcag22/dfn/fixture-widget');
check('a definition a criterion links is a normative passage naming the criteria that use it',
	!!widget && widget.kind === 'normative' && widget.section === 'definition' && widget.criterion === ''
	&& JSON.stringify(widget.usedBy) === JSON.stringify(['1.1.1', '1.4.3'])
	&& widget.text === ['fixture widget', 'a part made up for this test, where', 'it has a casing, and', 'it has a lamp.'].join('\n'),
	JSON.stringify(widget));
check('a definition\'s note and example are informative passages of their own',
	byId.get('wcag22/dfn/fixture-widget/note/1')?.text === 'A drawing of a widget is not a widget.'
	&& byId.get('wcag22/dfn/fixture-widget/note/2')?.text === 'A widget bolted to the test rig.'
	&& byId.get('wcag22/dfn/fixture-widget/note/1').kind === 'informative'
	&& byId.get('wcag22/dfn/fixture-widget/note/1').section === 'definition-note');
check('a definition only one criterion links names that criterion alone, and an unlinked definition is left out',
	JSON.stringify(byId.get('wcag22/dfn/storage-crate')?.usedBy) === JSON.stringify(['1.1.1'])
	&& !byId.has('wcag22/dfn/unused-term'));
check('a criterion the page does not hold is reported rather than skipped',
	build.extractRecommendation(parse(recommendationHtml), { '3.3.3': { level: 'A', slug: 'not-in-the-page' } }, SPEC_URL).missing.join(',') === '3.3.3');

// ---- 2. the explanatory document -----------------------------------------
const fromGuide = build.extractUnderstanding(parse(understandingHtml), '1.1.1', GUIDE_URL, ['1.1.1', '1.4.3']);
const guide = new Map(fromGuide.passages.map(passage => [passage.id, passage]));

check('every passage from an Understanding document is informative and belongs to its criterion',
	fromGuide.passages.length > 0 && fromGuide.passages.every(passage => passage.kind === 'informative' && passage.criterion === '1.1.1'));
check('the summary is one passage, without its heading',
	guide.get('understanding/1.1.1/brief')?.text === [
		'Goal', 'Every widget can be told apart at a glance.',
		'What to do', 'Fit a green lamp to each widget.',
		'Why it\'s important', 'Some people cannot tell casings apart.',
	].join('\n'));
const intent = fromGuide.passages.filter(passage => passage.section === 'intent');
check('a long intent is split into numbered passages at block boundaries, in order',
	intent.length > 1 && intent.every((passage, index) => passage.id === `understanding/1.1.1/intent/${index + 1}`)
	&& intent[0].text.split('\n')[0] === 'The intent of this invented criterion is that a lamp marks every widget. It works together with Sample Beta, 1.4.3, which sets how bright the lamp is.'
	&& intent.some(passage => passage.text.split('\n').includes(longBlock)),
	intent.map(passage => `${passage.id}:${passage.text.length}`).join(', '));
const intentText = intent.map(passage => passage.text).join('\n');
check('the intent keeps its notes and subheadings and leaves out the note marker, the figure and the section heading',
	intentText.includes('A lamp fitted at the factory is as good as one fitted later.') && intentText.split('\n').includes('Workshop widgets')
	&& !/^Note$/m.test(intentText) && !intentText.includes('caption the tool leaves out') && !/^Intent$/m.test(intentText));
check('benefits and examples are taken as their own sections',
	guide.get('understanding/1.1.1/benefits/1')?.text === 'People sorting widgets by lamp work faster.\nPeople who cannot see the casing colour still find the widget.'
	&& guide.get('understanding/1.1.1/examples/1')?.text === 'A widget on a shelf\nThe widget on the top shelf has a green lamp beside its handle.');
check('the sufficient techniques and the failures are taken by title, under their situations',
	guide.get('understanding/1.1.1/sufficient-techniques/1')?.text === 'Situation A: the widget is new\nX1: Fitting a lamp at the factory\nX2: Fitting a lamp on delivery'
	&& guide.get('understanding/1.1.1/failures/1')?.text === 'The following are common mistakes.\nZ1: Failure due to painting the casing green instead of fitting a lamp');
check('the restated criterion, the resources, the advisory techniques and the navigation are left out',
	!fromGuide.passages.some(passage => /not a section the tool takes|resource the tool leaves out|advisory technique|Skip to the intent/.test(passage.text)));
check('each section links its own fragment of the document',
	guide.get('understanding/1.1.1/brief').url === `${GUIDE_URL}#brief` && intent[0].url === `${GUIDE_URL}#intent`
	&& guide.get('understanding/1.1.1/failures/1').url === `${GUIDE_URL}#failure`
	&& guide.get('understanding/1.1.1/sufficient-techniques/1').url === `${GUIDE_URL}#sufficient`);
check('the other criteria the document names are recorded as related, where the snapshot carries them',
	JSON.stringify(fromGuide.related) === JSON.stringify(['1.4.3']), JSON.stringify(fromGuide.related));
check('the document\'s title, date, copyright line and licence link are read from the page',
	fromGuide.title === 'Understanding SC 1.1.1 Sample Alpha (Level A)' && fromGuide.updated === '01 January 2001'
	&& fromGuide.copyright.startsWith('Copyright © 2001 Example Standards Body.')
	&& fromGuide.licenceUrl === 'https://example.org/copyright/software-license/',
	JSON.stringify([fromGuide.title, fromGuide.updated, fromGuide.copyright, fromGuide.licenceUrl]));

// ---- 3. the snapshot and the file it is written to ------------------------
const built = build.buildSnapshot({
	criteria: { '1.1.1': CRITERIA['1.1.1'], '2.4.13': CRITERIA['2.4.13'] },
	recommendation: { document: parse(recommendationHtml), url: SPEC_URL, sha256: 'a'.repeat(64) },
	understanding: { '1.1.1': { document: parse(understandingHtml), url: GUIDE_URL, sha256: 'b'.repeat(64) } },
	retrieved: '2001-01-01',
});
const snapshot = built.snapshot;
check('the snapshot names its format, the retrieval date and one source per document, each with its hash',
	snapshot.format === build.FORMAT && snapshot.retrieved === '2001-01-01' && built.missing.length === 0
	&& snapshot.sources.length === 2 && snapshot.sources[0].sha256 === 'a'.repeat(64) && snapshot.sources[1].sha256 === 'b'.repeat(64)
	&& snapshot.sources[1].url === GUIDE_URL && snapshot.sources[1].status === 'Informative; updated 01 January 2001');
check('every source carries a notice naming the document copied from, its copyright line and its licence',
	snapshot.sources.every(source => source.notice.includes(source.url) && /material copied from or derived from/.test(source.notice)
		&& source.copyright && source.licence && /^https:\/\//.test(source.licenceUrl)));
check('the snapshot records each criterion\'s title, level and related criteria',
	JSON.stringify(snapshot.criteria['1.1.1']) === JSON.stringify({ title: 'Sample Alpha', level: 'A', slug: 'sample-alpha', related: [] })
	&& !snapshot.criteria['2.4.13']);
check('the content hash is the hash of the passages as written',
	snapshot.contentSha256 === build.contentHash(snapshot.passages) && /^[0-9a-f]{64}$/.test(snapshot.contentSha256));
check('a criterion with no Understanding document is reported as missing',
	build.buildSnapshot({
		criteria: CRITERIA,
		recommendation: { document: parse(recommendationHtml), url: SPEC_URL, sha256: '' },
		understanding: { '1.1.1': { document: parse(understandingHtml), url: GUIDE_URL, sha256: '' } },
		retrieved: '2001-01-01',
	}).missing.join(',') === '1.4.3 (Understanding)');

const fileText = build.dataFileText(snapshot);
const loaded = { exports: {} };
new Function('module', fileText)(loaded);
check('the data file is a module that gives back exactly the snapshot it was written from',
	JSON.stringify(loaded.exports) === JSON.stringify(snapshot));
check('the data file is written with LF line endings alone, carries the notice and says how to rebuild it',
	!fileText.includes('\r') && /material\s+copied from or derived from/.test(fileText) && fileText.includes('tools/build-wcag-sources.js --refresh'));
const manifest = build.manifestText(snapshot, 'c'.repeat(64));
check('the manifest pins the file digest, the content hash, the sources and the retrieval date',
	manifest.includes(`file         wcag-sources.js  sha256:${'c'.repeat(64)}`) && manifest.includes(`content      sha256:${snapshot.contentSha256}`)
	&& manifest.includes('retrieved    2001-01-01') && /^source\s+https:\/\//m.test(manifest) && !manifest.includes('\r'));

check('white space is the only thing normalised',
	build.normalise('  a  b\n\tc  ') === 'a b c'
	&& JSON.stringify(build.chunked(['aaaa', 'bbbb', 'cccc'], 10)) === JSON.stringify(['aaaa\nbbbb', 'cccc']));

console.log(failures ? `\nFAILED (${failures})` : '\nAll WCAG sources extractor checks passed');
process.exit(failures ? 1 : 0);
