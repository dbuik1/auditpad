// Invented organisation Word templates, built in memory for the template
// smokes.
//
// Every template starts from the tracked template's body-only copy, so its
// styles and numbering are real Word ones, and carries only invented text.
// houseTemplate() is the one the Workbench smokes upload: no body anchor,
// its own {{ }} fields, a named content control in the body and one in the
// header, and a table style whose header colour Word's Normal colour
// overrides.
//
// Usage:
//   const templates = require('./helpers/invented-templates');
//   const bytes = templates.houseTemplate();
//   const other = templates.makeTemplate({ body: templates.para('{{@body}}') });
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

let baseBytes = null;
function base() {
	if (!baseBytes) {
		const libraries = runtime.loadLibraries();
		const tagged = fs.readFileSync(path.join(ROOT, 'report-kit', 'report_template_tagged.docx'));
		baseBytes = runtime.loadWriter().bodyOnlyTemplate(tagged, { libraries });
	}
	return baseBytes;
}

const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const para = (text, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
const control = (tag, placeholder) => `<w:sdt><w:sdtPr><w:alias w:val="${tag}"/><w:tag w:val="${tag}"/><w:showingPlcHdr/></w:sdtPr><w:sdtContent><w:p><w:r><w:rPr><w:rStyle w:val="PlaceholderText"/><w:b/></w:rPr><w:t>${esc(placeholder)}</w:t></w:r></w:p></w:sdtContent></w:sdt>`;
const inlineControl = (tag, placeholder) => `<w:sdt><w:sdtPr><w:tag w:val="${tag}"/><w:showingPlcHdr/></w:sdtPr><w:sdtContent><w:r><w:t>${esc(placeholder)}</w:t></w:r></w:sdtContent></w:sdt>`;

/* A template from the body-only copy: `body` replaces the body's
   paragraphs (the section properties stay), `header` adds a default
   header, `styles` rewrites styles.xml (null removes it), `contentType`
   replaces the main part's content type and `extraFiles` adds package
   entries. */
function makeTemplate({ body, header, styles, contentType, extraFiles } = {}) {
	const { PizZip } = runtime.loadLibraries();
	const zip = new PizZip(base());
	let doc = zip.file('word/document.xml').asText();
	if (body != null) doc = doc.replace(/<w:body>[\s\S]*?(<w:sectPr)/, `<w:body>${body}$1`);
	if (header) {
		zip.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W_NS}" xmlns:r="${R_NS}">${header}</w:hdr>`);
		let rels = zip.file('word/_rels/document.xml.rels').asText();
		rels = rels.replace('</Relationships>', '<Relationship Id="rIdHeaderOne" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>');
		zip.file('word/_rels/document.xml.rels', rels);
		let types = zip.file('[Content_Types].xml').asText();
		types = types.replace('</Types>', '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>');
		zip.file('[Content_Types].xml', types);
		doc = doc.replace('<w:sectPr>', '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeaderOne"/>');
	}
	zip.file('word/document.xml', doc);
	if (typeof styles === 'function') zip.file('word/styles.xml', styles(zip.file('word/styles.xml').asText()));
	if (styles === null) {
		zip.remove('word/styles.xml');
		const rels = zip.file('word/_rels/document.xml.rels').asText().replace(/<Relationship [^>]*Target="styles.xml"[^>]*\/>/, '');
		zip.file('word/_rels/document.xml.rels', rels);
	}
	if (contentType) {
		const types = zip.file('[Content_Types].xml').asText()
			.replace(/(PartName="\/word\/document.xml" ContentType=")[^"]+"/, `$1${contentType}"`);
		zip.file('[Content_Types].xml', types);
	}
	Object.entries(extraFiles || {}).forEach(([name, content]) => zip.file(name, content));
	return Buffer.from(zip.generate({ type: 'uint8array' }));
}

// A custom table style with a coloured header row, which the tracked
// template's dark Normal colour overrides in Word.
const houseTableStyle = text => text.replace('</w:styles>',
	'<w:style w:type="table" w:customStyle="1" w:styleId="HouseFindings"><w:name w:val="House Findings"/>'
	+ '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="1F4E79"/></w:tcPr></w:tblStylePr></w:style></w:styles>');

const HOUSE = Object.freeze({
	placeholder: 'Generated sections go here.',
	closing: 'This closing note stays after the report.',
	controlPlaceholder: 'Click or tap here to enter text.',
});

function houseTemplate() {
	return makeTemplate({
		body: [
			para('{{title}}', 'Title'),
			para('Prepared for {{client_name}} on {{report_date}}.'),
			control('Auditor', HOUSE.controlPlaceholder),
			para('About this report'),
			para(HOUSE.placeholder),
			para(HOUSE.closing),
		].join(''),
		header: `<w:p><w:r><w:t xml:space="preserve">House report – {{title}} – </w:t></w:r>${inlineControl('Reference', 'Reference')}</w:p>`,
		styles: houseTableStyle,
	});
}

const MACRO_CONTENT_TYPE = 'application/vnd.ms-word.document.macroEnabled.main+xml';
const TEMPLATE_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml';

module.exports = {
	makeTemplate,
	houseTemplate,
	houseTableStyle,
	para,
	control,
	inlineControl,
	HOUSE,
	MACRO_CONTENT_TYPE,
	TEMPLATE_CONTENT_TYPE,
};
