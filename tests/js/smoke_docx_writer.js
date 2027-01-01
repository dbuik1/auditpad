/* Smoke test: the Word writer (report-docx-writer.js) renders a report onto
   templates it has never seen, using their own styles and numbering.

   Every template here is invented and built in memory: one with Word's
   usual multi-level lists, one with one style per list level and localised
   style IDs, one with nothing but Normal, one marked with a content control,
   and broken ones. The checks read the written package back as XML.
   Run: node tests/js/smoke_docx_writer.js */
'use strict';

const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const { PizZip, DOMParser } = libraries;

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---- building invented templates --------------------------------------------

function style(type, id, name, inner, attrs) {
	return `<w:style w:type="${type}" w:styleId="${id}"${attrs || ''}><w:name w:val="${name}"/>${inner || ''}</w:style>`;
}
const SECT_A4 = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
const SECT_LANDSCAPE = '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';

function levels(kind, count) {
	let out = '';
	for (let i = 0; i < count; i++) {
		const fmt = kind === 'bullet' ? 'bullet' : 'decimal';
		const text = kind === 'bullet' ? 'o' : `%${i + 1}.`;
		out += `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
	}
	return out;
}

function makeTemplate(spec) {
	const zip = new PizZip();
	const overrides = ['<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'];
	const rels = [];
	if (spec.styles != null) {
		overrides.push('<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>');
		rels.push('<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>');
		zip.file('word/styles.xml', `${DECL}<w:styles xmlns:w="${W}">${spec.docDefaults || ''}${spec.styles}</w:styles>`);
	}
	if (spec.numbering != null) {
		overrides.push('<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>');
		rels.push('<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>');
		zip.file('word/numbering.xml', `${DECL}<w:numbering xmlns:w="${W}">${spec.numbering}</w:numbering>`);
	}
	if (spec.footer) {
		overrides.push('<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>');
		rels.push('<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>');
		zip.file('word/footer1.xml', `${DECL}<w:ftr xmlns:w="${W}"><w:p><w:r><w:t>${spec.footer}</w:t></w:r></w:p></w:ftr>`);
	}
	zip.file('[Content_Types].xml', `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`);
	zip.file('_rels/.rels', `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
	zip.file('word/_rels/document.xml.rels', `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
	const sect = spec.sectPr || (spec.footer ? SECT_A4.replace('<w:sectPr>', `<w:sectPr><w:footerReference xmlns:r="${R}" w:type="default" r:id="rId3"/>`) : SECT_A4);
	zip.file('word/document.xml', `${DECL}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${spec.body}${sect}</w:body></w:document>`);
	return zip.generate({ type: 'uint8array' });
}

const ANCHOR = '<w:p><w:r><w:t>{{@body}}</w:t></w:r></w:p>';

// A real PNG of the given pixel size, so the writer's size reading is tested
// against a picture any viewer would open.
function png(width, height) {
	const chunk = (type, data) => {
		const length = Buffer.alloc(4);
		length.writeUInt32BE(data.length);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])));
		return Buffer.concat([length, Buffer.from(type), data, crc]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; header[9] = 0; header[10] = 0; header[11] = 0; header[12] = 0;
	const raw = Buffer.alloc((width + 1) * height, 0x80);
	for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
	return new Uint8Array(Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
	]));
}

// ---- reading the output back -------------------------------------------------

function open(bytes) {
	const zip = new PizZip(bytes);
	const part = name => (zip.file(name) ? zip.file(name).asText() : null);
	const parse = name => new DOMParser().parseFromString(part(name), 'application/xml');
	return { zip, part, parse };
}
const all = (node, name) => Array.from(node.getElementsByTagNameNS(W, name));
const first = (node, name) => (node ? all(node, name)[0] || null : null);
const val = el => (el ? el.getAttributeNS(W, 'val') : null);
const textOf = p => all(p, 't').map(t => t.textContent).join('');
function bodyParagraphs(out) {
	const doc = out.parse('word/document.xml');
	const body = first(doc.documentElement, 'body');
	return Array.from(body.childNodes).filter(n => n.nodeType === 1 && n.localName === 'p');
}
const styleOf = p => val(first(first(p, 'pPr'), 'pStyle'));
const numOf = p => {
	const numPr = first(first(p, 'pPr'), 'numPr');
	return numPr ? { numId: val(first(numPr, 'numId')), ilvl: Number(val(first(numPr, 'ilvl'))) } : null;
};

const MODEL = {
	body: [
		{ type: 'heading', level: 1, runs: [{ text: 'Invented report' }] },
		{ type: 'paragraph', runs: [{ text: 'See ' }, { text: 'the guidance', href: 'https://example.test/guide' }, { text: '.' }] },
		{ type: 'paragraph', runs: [{ text: 'Plain bold lead', bold: true }] },
		{ type: 'list', ordered: false, items: [
			{ runs: [{ text: 'Bullet one' }], children: { ordered: false, items: [{ runs: [{ text: 'Bullet one, nested' }] }] } },
			{ runs: [{ text: 'Bullet two' }] },
		] },
		{ type: 'list', ordered: true, items: [{ runs: [{ text: 'First step' }] }, { runs: [{ text: 'Second step' }] }] },
		{ type: 'list', ordered: true, items: [{ runs: [{ text: 'Restarted step' }] }] },
		{ type: 'image', bytes: png(4000, 1000), alt: 'A wide invented picture', maxWidthMm: 120 },
		{ type: 'table', header: ['Criterion', 'Outcome'], rows: [[[{ text: '1.1.1' }], { paragraphs: [[{ text: 'Not tested' }], [{ text: 'Reason: none.' }]] }]] },
	],
	fields: { organisation: 'Invented Organisation' },
	language: 'cy-GB',
	core: { title: 'Invented report title', author: 'Invented team', created: '2026-01-02', modified: '2026-01-03', revision: 1 },
};

// ---- 1. Word's usual shape: multi-level lists, a firstRow table style ------

const wordLike = makeTemplate({
	docDefaults: '<w:docDefaults><w:rPrDefault><w:rPr><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault></w:docDefaults>',
	styles: [
		style('paragraph', 'Normal', 'Normal', '', ' w:default="1"'),
		style('paragraph', 'Heading1', 'heading 1', '<w:basedOn w:val="Normal"/>'),
		style('paragraph', 'ListBullet', 'List Bullet', '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>'),
		style('paragraph', 'ListNumber', 'List Number', '<w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr>'),
		style('character', 'Hyperlink', 'Hyperlink'),
		style('character', 'Strong', 'Strong'),
		style('table', 'HouseTable', 'House Table', '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr>', ' w:customStyle="1"'),
	].join(''),
	numbering: `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels('bullet', 9)}</w:abstractNum>`
		+ `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels('number', 9)}</w:abstractNum>`
		+ '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>',
	body: `<w:p><w:r><w:t>Prepared for {{organisation}}</w:t></w:r></w:p>${ANCHOR}<w:p><w:r><w:t>Closing note</w:t></w:r></w:p>`,
	footer: 'House footer',
});
const wordResult = writer.render(wordLike, MODEL, { libraries });
const word = open(wordResult.bytes);
const wordParas = bodyParagraphs(word);
const wordTexts = wordParas.map(textOf);

check('the template\'s own text either side of the anchor stays, with its field filled',
	wordTexts[0] === 'Prepared for Invented Organisation' && wordTexts[wordTexts.length - 1] === 'Closing note');
check('the anchor paragraph itself is gone', !wordTexts.includes('{{@body}}'));
const heading = wordParas.find(p => textOf(p) === 'Invented report');
check('a heading takes the template\'s style found by its built-in name', heading && styleOf(heading) === 'Heading1');
check('a hyperlink is a relationship to the address, styled with the template\'s Hyperlink style',
	/Target="https:\/\/example\.test\/guide" TargetMode="External"/.test(word.part('word/_rels/document.xml.rels'))
	&& /<w:hyperlink [^>]*r:id="[^"]+"[^>]*><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/>/.test(word.part('word/document.xml')));
const boldLead = wordParas.find(p => textOf(p) === 'Plain bold lead');
check('bold text uses the template\'s Strong style', boldLead && val(first(boldLead, 'rStyle')) === 'Strong');
const bullets = wordParas.filter(p => /^Bullet/.test(textOf(p)));
check('bullets use List Bullet and one definition nested by level',
	bullets.length === 3 && bullets.every(p => styleOf(p) === 'ListBullet' && numOf(p).numId === '1')
	&& numOf(bullets[1]).ilvl === 1 && numOf(bullets[0]).ilvl === 0);
const steps = wordParas.filter(p => /step$/.test(textOf(p)));
const numberingXml = word.part('word/numbering.xml');
check('each numbered list restarts through a fresh instance with a start override',
	steps.length === 3 && numOf(steps[0]).numId === numOf(steps[1]).numId && numOf(steps[0]).numId !== numOf(steps[2]).numId
	&& numOf(steps[0]).numId !== '2'
	&& new RegExp(`<w:num w:numId="${numOf(steps[2]).numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/>`).test(numberingXml));
check('every abstract definition still precedes every instance',
	numberingXml.lastIndexOf('<w:abstractNum ') < numberingXml.indexOf('<w:num '));
const picture = word.parse('word/document.xml');
const docPr = all(picture.documentElement, 'docPr').length ? all(picture.documentElement, 'docPr') : Array.from(picture.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'docPr'));
check('a picture carries its alternative text', docPr.length === 1 && docPr[0].getAttribute('descr') === 'A wide invented picture');
check('a wide picture is capped at its maximum width, keeping its proportions',
	wordResult.images[0].cx === 120 * 36000 && wordResult.images[0].cy === Math.round(1000 * 9525 * (120 * 36000) / (4000 * 9525)));
check('the picture is stored in the package with its type registered',
	!!word.zip.file('word/media/fettle-image1.png') && /Extension="png"/.test(word.part('[Content_Types].xml')));
const tableXml = word.part('word/document.xml');
check('a table uses the template\'s own header-row style and repeats its header row',
	/<w:tblStyle w:val="HouseTable"\/>/.test(tableXml) && /<w:trPr><w:cantSplit\/><w:tblHeader\/><\/w:trPr>/.test(tableXml));
check('a header cell is not made bold by hand when the style bolds the first row',
	!/<w:tblHeader\/><\/w:trPr><w:tc><w:tcPr><w:tcW [^>]*\/><\/w:tcPr><w:p><w:r><w:rPr><w:b\/>/.test(tableXml));
check('a cell can hold several paragraphs', /Not tested<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t xml:space="preserve">Reason: none\./.test(tableXml));
check('the document language is set in the template\'s defaults',
	/<w:lang w:val="cy-GB"\/>/.test(word.part('word/styles.xml')) && !/en-GB/.test(word.part('word/styles.xml')));
const coreXml = word.part('docProps/core.xml');
check('core properties are written fresh, with fixed midnight dates',
	/<dc:title>Invented report title<\/dc:title>/.test(coreXml) && /<dc:creator>Invented team<\/dc:creator>/.test(coreXml)
	&& /<dcterms:modified xsi:type="dcterms:W3CDTF">2026-01-03T00:00:00Z<\/dcterms:modified>/.test(coreXml)
	&& /docProps\/core\.xml/.test(word.part('_rels/.rels')));
check('the template\'s footer is kept and no other is added',
	word.part('word/footer1.xml').includes('House footer') && Object.keys(word.zip.files).filter(n => /footer/.test(n)).length === 1);
check('no run gets a font, size or colour',
	!/<w:rFonts|<w:sz |<w:color /.test(word.part('word/document.xml')));
check('the writer reports which lists it used', wordResult.styles.lists.bullet === 'ilvl' && wordResult.styles.lists.number === 'ilvl');
const again = writer.render(wordLike, MODEL, { libraries });
check('the same input writes the same bytes', Buffer.compare(Buffer.from(again.bytes), Buffer.from(wordResult.bytes)) === 0);

// A link target comes from audit text anyone can author or send. Only a web
// or email address becomes a Word hyperlink; any other scheme would open a
// script, a file share or a system handler from inside the report.
const unsafeLinks = writer.render(wordLike, { body: [{ type: 'paragraph', runs: [
	{ text: 'Script page', href: 'javascript:alert(1)' },
	{ text: ' and ' },
	{ text: 'Share file', href: 'file://share.example/x.docm' },
	{ text: ' and ' },
	{ text: 'Web page', href: 'https://example.org/page' },
] }], fields: {}, language: 'en-GB', core: {} }, { libraries });
const unsafeOut = open(unsafeLinks.bytes);
const unsafeRels = unsafeOut.part('word/_rels/document.xml.rels');
const unsafeDoc = unsafeOut.part('word/document.xml');
const linkedTexts = Array.from(unsafeDoc.matchAll(/<w:hyperlink [^>]*>([\s\S]*?)<\/w:hyperlink>/g)).map(m => m[1].replace(/<[^>]+>/g, ''));
check('a javascript: or file: address is written as plain text with no relationship',
	!/javascript:|file:/.test(unsafeRels) && unsafeDoc.includes('Script page') && unsafeDoc.includes('Share file')
	&& !linkedTexts.includes('Script page') && !linkedTexts.includes('Share file'), unsafeRels);
check('an https address in the same paragraph stays a hyperlink',
	/Target="https:\/\/example\.org\/page" TargetMode="External"/.test(unsafeRels) && JSON.stringify(linkedTexts) === '["Web page"]',
	JSON.stringify(linkedTexts));

// ---- 2. one style per level, localised IDs, a numbering style link ---------

const perLevel = makeTemplate({
	styles: [
		style('paragraph', 'Standard', 'Normal', '', ' w:default="1"'),
		style('paragraph', 'berschrift1', 'heading 1', '<w:basedOn w:val="Standard"/>'),
		style('paragraph', 'Aufzaehlung', 'List Bullet', '<w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr>'),
		style('paragraph', 'Aufzaehlung2', 'List Bullet 2', '<w:pPr><w:numPr><w:numId w:val="4"/></w:numPr></w:pPr>'),
		style('paragraph', 'Nummer', 'List Number', '<w:pPr><w:numPr><w:numId w:val="99"/></w:numPr></w:pPr>'),
		style('numbering', 'HausListe', 'House list', '<w:pPr><w:numPr><w:numId w:val="5"/></w:numPr></w:pPr>'),
		style('table', 'Gitternetz', 'Table Grid'),
	].join(''),
	numbering: `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>${levels('bullet', 1)}</w:abstractNum>`
		+ `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/>${levels('bullet', 1).replace('w:left="720"', 'w:left="1440"')}</w:abstractNum>`
		+ '<w:abstractNum w:abstractNumId="2"><w:numStyleLink w:val="HausListe"/></w:abstractNum>'
		+ `<w:abstractNum w:abstractNumId="3"><w:multiLevelType w:val="multilevel"/><w:styleLink w:val="HausListe"/>${levels('bullet', 9)}</w:abstractNum>`
		+ '<w:num w:numId="3"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="4"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="5"><w:abstractNumId w:val="3"/></w:num><w:num w:numId="6"><w:abstractNumId w:val="2"/></w:num>',
	body: ANCHOR,
});
const perLevelResult = writer.render(perLevel, MODEL, { libraries });
const per = open(perLevelResult.bytes);
const perParas = bodyParagraphs(per);
const perBullets = perParas.filter(p => /^Bullet/.test(textOf(p)));
check('localised style IDs are found by the built-in name they carry',
	styleOf(perParas.find(p => textOf(p) === 'Invented report')) === 'berschrift1');
check('with one style per level, a nested bullet takes the second level\'s style',
	perBullets.length === 3 && styleOf(perBullets[0]) === 'Aufzaehlung' && styleOf(perBullets[1]) === 'Aufzaehlung2'
	&& numOf(perBullets[1]).numId === '4' && numOf(perBullets[1]).ilvl === 0);
check('a list style pointing at numbering the template does not define is not used for lists',
	perLevelResult.styles.lists.number !== 'styles' && !/w:numId w:val="99"/.test(per.part('word/document.xml')));
check('the template\'s Table Grid is used when it has no header-row table style',
	/<w:tblStyle w:val="Gitternetz"\/>/.test(per.part('word/document.xml')));
check('a header cell is bold when the table style does not bold the first row',
	/<w:tblHeader\/><\/w:trPr><w:tc><w:tcPr><w:tcW [^>]*\/><\/w:tcPr><w:p><w:r><w:rPr><w:b\/>/.test(per.part('word/document.xml')));

// ---- 3. a bare template: Normal only, no numbering, a landscape section ----

const bare = makeTemplate({
	styles: style('paragraph', 'Normal', 'Normal', '', ' w:default="1"'),
	body: `<w:p><w:r><w:t>Cover</w:t></w:r></w:p><w:p><w:pPr>${SECT_A4}</w:pPr></w:p><w:p><w:r><w:t>{{</w:t></w:r><w:r><w:t>@body</w:t></w:r><w:r><w:t>}}</w:t></w:r></w:p>`,
	sectPr: SECT_LANDSCAPE,
});
const bareModel = Object.assign({}, MODEL, { body: MODEL.body.map(block => (block.type === 'image' ? Object.assign({}, block, { maxWidthMm: null }) : block)) });
const bareResult = writer.render(bare, bareModel, { libraries });
const bareOut = open(bareResult.bytes);
const bareStyles = bareOut.part('word/styles.xml');
check('a template without heading, hyperlink, list or table styles gets Word\'s built-in ones added',
	['heading 1', 'Hyperlink', 'List Paragraph', 'Table Grid'].every(name => bareStyles.includes(`<w:name w:val="${name}"/>`)));
check('a template without numbering gets a numbering part and a list definition of its own',
	!!bareOut.part('word/numbering.xml') && /numbering\.xml/.test(bareOut.part('word/_rels/document.xml.rels'))
	&& /numbering\+xml/.test(bareOut.part('[Content_Types].xml')));
const bareBullets = bodyParagraphs(bareOut).filter(p => /^Bullet/.test(textOf(p)));
check('fallback bullets nest by level on List Paragraph',
	bareBullets.length === 3 && numOf(bareBullets[1]).ilvl === 1 && numOf(bareBullets[0]).numId === numOf(bareBullets[1]).numId);
check('an anchor split across runs is still found', !bodyParagraphs(bareOut).some(p => /@body/.test(textOf(p))));
check('the text width comes from the anchor\'s own (landscape) section', bareResult.textWidthTwips === 16838 - 2880);
check('a picture with no maximum is capped at that section\'s text width',
	bareResult.images[0].cx === (16838 - 2880) * 635);
check('the cover section break is kept', /<w:pPr><w:sectPr>/.test(bareOut.part('word/document.xml')));

// ---- 4. a content-control anchor -----------------------------------------------

const controlled = makeTemplate({
	styles: style('paragraph', 'Normal', 'Normal', '', ' w:default="1"'),
	body: '<w:p><w:r><w:t>Before</w:t></w:r></w:p><w:sdt><w:sdtPr><w:tag w:val="auditpad:body"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>Report goes here</w:t></w:r></w:p></w:sdtContent></w:sdt><w:p><w:r><w:t>After</w:t></w:r></w:p>',
});
const controlledResult = writer.render(controlled, { body: [{ type: 'paragraph', runs: [{ text: 'Inside' }] }] }, { libraries });
const controlledTexts = bodyParagraphs(open(controlledResult.bytes)).map(textOf);
check('a block content control tagged auditpad:body is replaced by the report body',
	controlledResult.anchor === 'content-control' && controlledTexts.join('|') === 'Before|Inside|After');

// ---- 5. templates the writer refuses, with what to change -------------------

function refusal(body) {
	try {
		writer.render(makeTemplate({ styles: style('paragraph', 'Normal', 'Normal', '', ' w:default="1"'), body }), { body: [] }, { libraries });
		return '';
	} catch (error) {
		return error.message;
	}
}
check('a template with no anchor is refused with where to add one',
	refusal('<w:p><w:r><w:t>Nothing here</w:t></w:r></w:p>') === writer.COPY.noAnchor);
check('a template with two anchors is refused', refusal(ANCHOR + ANCHOR) === writer.COPY.manyAnchors.replace('{count}', '2'));
check('an anchor that ends a section is refused',
	refusal(`<w:p><w:pPr>${SECT_A4}</w:pPr><w:r><w:t>{{@body}}</w:t></w:r></w:p>`) === writer.COPY.anchorEndsSection);
check('a file that is not a Word document is refused plainly', (() => {
	try { writer.render(new Uint8Array([1, 2, 3]), { body: [] }, { libraries }); return false; } catch (error) { return error.message.startsWith(writer.COPY.templateUnreadable.split('{error}')[0]); }
})());
check('a zip without _rels/.rels is refused plainly across entry points', (() => {
	const z = new PizZip();
	z.file('word/document.xml', `${DECL}<w:document xmlns:w="${W}"><w:body>${ANCHOR}${SECT_A4}</w:body></w:document>`);
	const badBytes = z.generate({ type: 'uint8array' });
	return [() => writer.render(badBytes, { body: [] }, { libraries }), () => writer.inspect(badBytes, { libraries }), () => writer.readSkeleton(badBytes, { libraries })]
		.every(fn => {
			try { fn(); return false; } catch (error) { return error.message.startsWith(writer.COPY.templateUnreadable.split('{error}')[0]); }
		});
})());
check('short table headers pad cells to match grid columns and lone surrogates are dropped cleanly', (() => {
	const result = writer.render(makeTemplate({ styles: '', body: ANCHOR }), {
		body: [
			{ type: 'paragraph', runs: [{ text: 'Bad\uD800Good\uD83D\uDE00End' }] },
			{ type: 'table', header: ['OnlyOne'], rows: [[[{ text: 'A' }], [{ text: 'B' }]]] },
		],
		core: { title: 'T'.repeat(254) + '\uD83D\uDE00' },
	}, { libraries });
	const doc = open(result.bytes);
	const parsedCore = new DOMParser().parseFromString(doc.part('docProps/core.xml'), 'application/xml');
	const xmlText = doc.part('word/document.xml');
	const parsedDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
	const firstRowCells = parsedDoc.getElementsByTagNameNS(W, 'tbl')[0].getElementsByTagNameNS(W, 'tr')[0].getElementsByTagNameNS(W, 'tc');
	return firstRowCells.length === 2 && !xmlText.includes('\uD800') && xmlText.includes('BadGood\uD83D\uDE00End')
		&& !parsedCore.getElementsByTagName('parsererror').length;
})());
check('zero-dimension PNG and JPEG ending at SOS are rejected by imageInfo', (() => {
	const zeroPng = png(0, 0);
	const badJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 0, 0, 0, 0, 0, 0]);
	return writer.imageInfo(zeroPng) === null && writer.imageInfo(badJpeg) === null;
})());
check('a field nobody supplied is reported, not left as a tag', (() => {
	const result = writer.render(makeTemplate({ styles: '', body: `<w:p><w:r><w:t>{{ unknown_field }}</w:t></w:r></w:p>${ANCHOR}` }), { body: [] }, { libraries });
	return result.missingFields.includes('unknown_field') && !/unknown_field/.test(open(result.bytes).part('word/document.xml'));
})());

check('a table gets an empty paragraph only where a table or the end of the body follows it', (() => {
	const grid = { type: 'table', header: ['A', 'B'], rows: [[[{ text: '1' }], [{ text: '2' }]]] };
	const result = writer.render(makeTemplate({ styles: '', body: ANCHOR }), {
		body: [grid, { type: 'paragraph', runs: [{ text: 'After' }] }, grid, grid],
	}, { libraries });
	const body = open(result.bytes).part('word/document.xml');
	const after = Array.from(body.matchAll(/<\/w:tbl>(<w:p\b[^>]*>(?:(?!<\/w:p>)[\s\S])*<\/w:p>|<w:tbl\b|<w:sectPr\b)/g))
		.map(match => (/^<w:p\b/.test(match[1]) ? (/<w:t\b/.test(match[1]) ? 'text' : 'empty') : match[1].slice(1, 6)));
	return JSON.stringify(after) === JSON.stringify(['text', 'empty', 'empty']);
})());

// ---- 6. reading templates -------------------------------------------------------

const skeleton = writer.readSkeleton(wordLike, { libraries });
check('the skeleton reader lists top-level paragraphs with style names and text',
	skeleton.length === 3 && skeleton[0].style === 'normal' && skeleton[0].text === 'Prepared for {{organisation}}');
const listSkeleton = writer.readSkeleton(makeTemplate({
	styles: style('paragraph', 'Normal', 'Normal', '', ' w:default="1"') + style('paragraph', 'LB', 'List Bullet', '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>'),
	body: '<w:p><w:pPr><w:pStyle w:val="LB"/></w:pPr><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="7"/></w:numPr></w:pPr></w:p>',
}), { libraries });
check('the skeleton reader marks numbered paragraphs, by style or directly, with their level',
	listSkeleton[0].list && listSkeleton[0].style === 'list bullet' && listSkeleton[0].text === 'a\tb'
	&& listSkeleton[1].list && listSkeleton[1].ilvl === 2);
check('template field names are read in both spellings',
	JSON.stringify(writer.templateFieldNames(makeTemplate({ styles: '', body: '<w:p><w:r><w:t>{{ a }} {{r b }}</w:t></w:r><w:r><w:t>{{c}}</w:t></w:r></w:p>' }), { libraries })) === '["a","b","c"]');
const bodyOnly = open(writer.bodyOnlyTemplate(wordLike, { libraries }));
check('a body-only template keeps the page layout and footer and holds just the anchor',
	bodyParagraphs(bodyOnly).map(textOf).join('|') === '{{@body}}' && /w:footerReference/.test(bodyOnly.part('word/document.xml'))
	&& !!bodyOnly.part('word/footer1.xml'));
check('image sizes are read from the picture itself',
	JSON.stringify(writer.imageInfo(png(7, 3))) === JSON.stringify({ w: 7, h: 3, ext: 'png', type: 'image/png' })
	&& writer.imageInfo(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])) === null);

// ---- 7. no background behind the report's words ----------------------------------

// The report sets no background, so no viewer can paint one behind the words.
const readingCopy = open(writer.render(wordLike, { layout: 'reading-copy', body: [
	{ type: 'paragraph', runs: [{ text: 'Shown as text' }] },
	{ type: 'table', header: ['Check', 'Outcome'], rows: [['Keyboard', 'Fail']] },
] }, { libraries }).bytes);
const shaded = ['word/styles.xml', 'word/document.xml'].filter(name => /<w:shd\b/.test(readingCopy.part(name)));
check('the standard report sets no shading in its styles, text or tables', !shaded.length, shaded.join(', '));

if (failures) {
	console.error(`\n${failures} Word writer check(s) failed.`);
	process.exit(1);
}
console.log('\nAll Word writer checks passed.');
process.exit(0);
