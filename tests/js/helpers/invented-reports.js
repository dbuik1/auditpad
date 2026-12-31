// Invented audit documents, described as JSON, made into real .docx files.
//
// A set holds { documents: [{ name, kind, blocks }] }. The block forms are:
//   { h, text }                      a heading
//   { p, style?, bold? }             a paragraph; \n is a line break, and
//                                    ⟦Name|text⟧ a content control, ⟦Name|~text⟧
//                                    one still showing its prompt
//   { list: [text], ordered? }       one list
//   { table: [[cell]], header? }     a cell is text (\n starts a paragraph)
//                                    or an array of blocks
//   { image: alternative text }      a one-pixel picture
//   { toc: true }, { pageBreak: true }
'use strict';

const { makeTemplate } = require('./invented-templates');

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const STYLE_IDS = { Title: 'Title', Subtitle: 'Subtitle', Caption: 'Caption' };
const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const run = (text, bold) => String(text).split('\n').map((line, index) => `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${index ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`).join('');
function runs(text, bold) {
	return String(text).split(/(⟦[^⟧]*⟧)/).filter(Boolean).map(part => {
		const control = /^⟦([^|⟧]*)\|(~?)([^⟧]*)⟧$/.exec(part);
		if (!control) return run(part, bold);
		return `<w:sdt><w:sdtPr><w:alias w:val="${esc(control[1])}"/>${control[2] ? '<w:showingPlcHdr/>' : ''}</w:sdtPr><w:sdtContent>${run(control[3], bold)}</w:sdtContent></w:sdt>`;
	}).join('');
}
const para = (text, { props = '', bold = false } = {}) => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs(text, bold)}</w:p>`;
const styled = id => `<w:pStyle w:val="${id}"/>`;

const picture = alt => '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
	+ `<wp:extent cx="9525" cy="9525"/><wp:docPr id="1" name="Picture" descr="${esc(alt)}"/>`
	+ '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
	+ '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdInventedPicture"/></pic:blipFill></pic:pic>'
	+ '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';

const contents = '<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>'
	+ '<w:p><w:r><w:t>Contents</w:t></w:r></w:p><w:p><w:r><w:t>Summary 3</w:t></w:r></w:p></w:sdtContent></w:sdt>';

function documentBytes(blocks) {
	const lists = [];
	const table = ({ table: rows, header }) => {
		const cells = row => row.map(cell => {
			const inner = Array.isArray(cell) ? cell.map(write).join('') : String(cell).split('\n').map(line => para(line)).join('');
			return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${inner && /<\/w:p>$/.test(inner) ? inner : `${inner}<w:p/>`}</w:tc>`;
		}).join('');
		return `<w:tbl><w:tblPr/>${rows.map((row, index) => `<w:tr>${header && !index ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells(row)}</w:tr>`).join('')}</w:tbl>`;
	};
	function write(block) {
		if (block.h) return para(block.text, { props: styled(`Heading${block.h}`) });
		if (block.list) {
			const num = 900 + lists.length;
			lists.push({ num, ordered: !!block.ordered });
			return block.list.map(item => para(item, { props: `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>` })).join('');
		}
		if (block.table) return table(block);
		if ('image' in block) return picture(block.image);
		if (block.toc) return contents;
		if (block.pageBreak) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
		return para(block.p, { props: block.style ? styled(STYLE_IDS[block.style]) : '', bold: block.bold });
	}
	const body = blocks.map(write).join('');
	const { PizZip } = require('../../../tools/docx-runtime.js').loadLibraries();
	const zip = new PizZip(makeTemplate({ body, extraFiles: { 'word/media/invented.png': PIXEL } }));
	const edit = (name, change) => zip.file(name, change(zip.file(name).asText()));
	edit('word/_rels/document.xml.rels', xml => xml.replace('</Relationships>', '<Relationship Id="rIdInventedPicture" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/invented.png"/></Relationships>'));
	edit('[Content_Types].xml', xml => (/Extension="png"/i.test(xml) ? xml : xml.replace(/(<Types[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>')));
	edit('word/numbering.xml', xml => {
		const abstracts = lists.map(({ num, ordered }) => `<w:abstractNum w:abstractNumId="${num}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${ordered ? 'decimal' : 'bullet'}"/><w:lvlText w:val="${ordered ? '%1.' : '•'}"/></w:lvl></w:abstractNum>`).join('');
		const nums = lists.map(({ num }) => `<w:num w:numId="${num}"><w:abstractNumId w:val="${num}"/></w:num>`).join('');
		const at = xml.search(/<w:num[ >]/);
		const placed = at < 0 ? xml.replace('</w:numbering>', `${abstracts}</w:numbering>`) : xml.slice(0, at) + abstracts + xml.slice(at);
		return placed.replace('</w:numbering>', `${nums}</w:numbering>`);
	});
	return Buffer.from(zip.generate({ type: 'uint8array' }));
}

module.exports = { documentBytes };
