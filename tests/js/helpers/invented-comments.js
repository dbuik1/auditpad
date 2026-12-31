// An invented Word report with review comments, built in memory.
//
// Usage:
//   const { commentedReport } = require('./helpers/invented-comments');
//   const bytes = commentedReport(['Which pages?', '']);
//
// Every comment sits on one paragraph under the first report area's heading.
'use strict';

const { makeTemplate, para } = require('./invented-templates');
const { loadLibraries } = require('../../../tools/docx-runtime.js');

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function commentedReport(texts) {
	const { PizZip } = loadLibraries();
	const marks = texts.map((text, id) => `<w:r><w:commentReference w:id="${id}"/></w:r>`).join('');
	const body = `${para('1. Images and non-text content', 'Heading3')}<w:p><w:r><w:t>Every image had a text alternative.</w:t></w:r>${marks}</w:p>`;
	const comments = texts.map((text, id) => `<w:comment w:id="${id}" w:author="Example Reviewer" w:initials="ER">${para(text)}</w:comment>`).join('');
	const zip = new PizZip(makeTemplate({
		body,
		extraFiles: { 'word/comments.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W_NS}">${comments}</w:comments>` },
	}));
	zip.file('word/_rels/document.xml.rels', zip.file('word/_rels/document.xml.rels').asText()
		.replace('</Relationships>', '<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>'));
	zip.file('[Content_Types].xml', zip.file('[Content_Types].xml').asText()
		.replace('</Types>', '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'));
	return Buffer.from(zip.generate({ type: 'uint8array', compression: 'DEFLATE' }));
}

module.exports = { commentedReport };
