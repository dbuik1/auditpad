/* Auditpad Workbench – the comments in a returned Word report.

   read(bytes, options) resolves to
     { ok: true, template, comments, empty }
   or { ok: false, code, message }, and never rejects. `template` is true for
   a Word template (.dotx or .dotm). `comments` are the comments that hold
   text, in file order, each in the shape the converted report JSON carries
   under reviewFeedback:
     { id, author, initials, date, text, paragraphIndex, anchorText,
       area: { heading, criterion, questionIds } | null }
   `empty` counts the comments left out because they hold no text.

   Codes: not-zip (not a zip file at all), not-word (a zip that is not a Word
   document), too-large, strict and unreadable.

   The areas match report-kit/word_report_to_json.py, which
   tests/python/smoke_word_comments.py checks: the walk covers the paragraphs
   directly in the body, so a comment in a table has no area. An overlay
   format's own section numbers are not known here.

   The file is untrusted. Its size, each part's unpacked size and the number
   of entries are capped, a part with a document type is refused, and every
   failure becomes a result.

   `options.libraries` is { PizZip, DOMParser }, which the page has as globals
   and Node takes from tools/docx-runtime.js. `options.contract` is a report
   content contract, Auditpad's own by default.

   UMD: browser global `WorkbenchWordComments`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(root, require('./report-content-contract.js'));
	} else {
		root.WorkbenchWordComments = factory(root, root.FettleReportContent);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root, ReportContent) {
	'use strict';

	const COPY = Object.freeze({
		notWord: 'This is not a Word file. Choose a .docx or .dotx file.',
		tooLarge: 'This Word file is too large to read. Save a copy with smaller pictures, then choose that.',
		strict: 'Auditpad cannot read this kind of Word file. In Word, save a copy as Word Document (.docx), then choose that.',
		unreadable: 'This Word file is damaged. Open it in Word, save a copy, then choose that.',
	});
	const MESSAGES = Object.freeze({
		'not-zip': COPY.notWord,
		'not-word': COPY.notWord,
		'too-large': COPY.tooLarge,
		strict: COPY.strict,
		unreadable: COPY.unreadable,
	});

	const MAX_FILE_BYTES = 100 * 1024 * 1024;
	const MAX_PART_BYTES = 64 * 1024 * 1024;
	const MAX_ENTRIES = 10000;
	const ANCHOR_CHARACTERS = 200;

	const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
	const PACKAGE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships';
	const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
	const RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
	const STRICT_RELATIONSHIP = 'http://purl.oclc.org/ooxml/officeDocument/relationships/';
	const DOCUMENT_TYPES = new Set([
		'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
		'application/vnd.ms-word.document.macroenabled.main+xml',
	]);
	const TEMPLATE_TYPES = new Set([
		'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml',
		'application/vnd.ms-word.template.macroenabledtemplate.main+xml',
	]);

	// A failure with a code of its own; anything else thrown is `unreadable`.
	function refusal(code) {
		const error = new Error(code);
		error.refusal = code;
		return error;
	}

	function toBytes(value) {
		if (value instanceof ArrayBuffer) return new Uint8Array(value);
		if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
		return null;
	}

	/* ---- zip ---- */

	function startsAsZip(bytes) {
		return bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
	}

	// A size written in the zip can be false, so the unpacked bytes are
	// counted as they arrive and unpacking stops at the cap.
	async function inflate(compressed) {
		const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
		const reader = stream.getReader();
		const chunks = [];
		let size = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > MAX_PART_BYTES) {
				reader.cancel().catch(() => {});
				throw refusal('too-large');
			}
			chunks.push(value);
		}
		const out = new Uint8Array(size);
		let at = 0;
		chunks.forEach(chunk => { out.set(chunk, at); at += chunk.length; });
		return out;
	}

	async function partBytes(zip, name) {
		const entry = Object.prototype.hasOwnProperty.call(zip.files, name) ? zip.files[name] : null;
		if (!entry || entry.dir) return null;
		const data = entry._data;
		if (data && data.uncompressedSize > MAX_PART_BYTES) throw refusal('too-large');
		if (data && data.compressionMethod === '\x08\x00' && typeof data.getCompressedContent === 'function' && typeof root.DecompressionStream === 'function') {
			return inflate(toBytes(data.getCompressedContent()));
		}
		return entry.asUint8Array();
	}

	/* ---- XML ---- */

	function decode(bytes) {
		if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
		if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	}

	async function partXml(zip, name, Parser) {
		const bytes = await partBytes(zip, name);
		if (!bytes) return null;
		const text = decode(bytes);
		// Word writes no document type, and one can define entities.
		if (/<!DOCTYPE/i.test(text)) throw refusal('unreadable');
		const xml = new Parser().parseFromString(text, 'application/xml');
		if (!xml || !xml.documentElement || xml.getElementsByTagName('parsererror').length) throw refusal('unreadable');
		return xml.documentElement;
	}

	// Siblings are followed one by one: a list by index is slow over a long
	// document in the Node parser.
	function children(node, namespace, name) {
		const out = [];
		for (let child = node ? node.firstChild : null; child; child = child.nextSibling) {
			if (child.nodeType === 1 && child.namespaceURI === namespace && (!name || child.localName === name)) out.push(child);
		}
		return out;
	}

	const child = (node, name) => children(node, W, name)[0] || null;
	const attribute = (node, name) => (node && node.hasAttributeNS(W, name) ? node.getAttributeNS(W, name) : null);

	// Every element under `node`, without recursion, so deep nesting cannot
	// exhaust the stack.
	function eachDescendant(node, visit) {
		let at = node.firstChild;
		while (at) {
			if (at.nodeType === 1) visit(at);
			if (at.firstChild) { at = at.firstChild; continue; }
			while (at && at !== node && !at.nextSibling) at = at.parentNode;
			if (!at || at === node) return;
			at = at.nextSibling;
		}
	}

	/* ---- package ---- */

	function resolveTarget(source, target) {
		const path = target.startsWith('/') ? target.slice(1) : source.slice(0, source.lastIndexOf('/') + 1) + target;
		const out = [];
		path.split('/').forEach(piece => {
			if (piece === '..') out.pop();
			else if (piece && piece !== '.') out.push(piece);
		});
		return out.join('/');
	}

	async function relationships(zip, source, Parser) {
		const slash = source.lastIndexOf('/') + 1;
		const rels = await partXml(zip, `${source.slice(0, slash)}_rels/${source.slice(slash)}.rels`, Parser);
		const all = rels ? children(rels, PACKAGE_RELATIONSHIPS, 'Relationship') : [];
		const types = new Set(all.map(rel => rel.getAttribute('Type')));
		return {
			strict: Array.from(types).some(type => String(type).startsWith(STRICT_RELATIONSHIP)),
			target: kind => {
				const found = all.find(rel => rel.getAttribute('Type') === RELATIONSHIP + kind && rel.getAttribute('TargetMode') !== 'External');
				return found ? resolveTarget(source, found.getAttribute('Target') || '') : null;
			},
		};
	}

	function contentTypeOf(types, name) {
		const same = value => String(value || '').toLowerCase() === `/${name}`.toLowerCase();
		const found = children(types, CONTENT_TYPES, 'Override').find(entry => same(entry.getAttribute('PartName')));
		return found ? String(found.getAttribute('ContentType') || '').toLowerCase() : '';
	}

	/* ---- text, as python-docx reads it ---- */

	function runText(run) {
		return children(run, W).map(part => {
			switch (part.localName) {
				case 't': return part.textContent || '';
				case 'tab': case 'ptab': return '\t';
				case 'cr': return '\n';
				case 'br': return (attribute(part, 'type') || 'textWrapping') === 'textWrapping' ? '\n' : '';
				case 'noBreakHyphen': return '-';
				default: return '';
			}
		}).join('');
	}

	function paragraphText(paragraph) {
		return children(paragraph, W).map(part => {
			if (part.localName === 'r') return runText(part);
			if (part.localName === 'hyperlink') return children(part, W, 'r').map(runText).join('');
			return '';
		}).join('');
	}

	/* ---- styles and areas ---- */

	function styleNames(styles) {
		const names = new Map();
		let fallback = '';
		children(styles, W, 'style').forEach(style => {
			if (attribute(style, 'type') !== 'paragraph') return;
			const given = attribute(child(style, 'name'), 'val') || '';
			// Word stores its own headings in lower case.
			const name = given.replace(/^heading (?=\d$)/, 'Heading ');
			const id = attribute(style, 'styleId');
			if (id !== null && !names.has(id)) names.set(id, name);
			if (['1', 'true', 'on'].includes(attribute(style, 'default'))) fallback = name;
		});
		return paragraph => {
			const id = attribute(child(child(paragraph, 'pPr'), 'pStyle'), 'val');
			return id !== null && names.has(id) ? names.get(id) : fallback;
		};
	}

	const wording = heading => heading.replace(/^\d+\.\s*/, '').trim().toLowerCase();

	function areaIndex(contract) {
		const areas = new Map();
		const sections = new Map();
		contract.manual.areas.forEach(area => {
			(area.anchor.kind === 'area' ? areas : sections).set(wording(area.label), area.questionIds);
		});
		return { areas, sections };
	}

	// The report area each paragraph belongs to, from the headings above it.
	function areaWalk(paragraphs, texts, styleOf, contract) {
		const { areas, sections } = areaIndex(contract);
		const questionsFor = heading => areas.get(wording(heading)) || sections.get(wording(heading)) || [];
		let criterion = null;
		let current = null;
		return paragraphs.map((paragraph, index) => {
			const style = styleOf(paragraph);
			const heading = texts[index];
			if (style === 'Heading 3') {
				const number = /^(\d+)\./.exec(heading);
				criterion = number && Number.isSafeInteger(Number(number[1])) ? Number(number[1]) : null;
				current = { heading, criterion, questionIds: criterion ? questionsFor(heading) : [] };
			} else if (style === 'Heading 4') {
				current = { heading, criterion, questionIds: criterion ? questionsFor(heading) : [] };
			} else if (style === 'Heading 2' && sections.has(heading.toLowerCase())) {
				criterion = null;
				current = { heading, criterion, questionIds: sections.get(heading.toLowerCase()) };
			} else if (style.startsWith('Heading')) {
				current = { heading, criterion: null, questionIds: [] };
			}
			return current;
		});
	}

	/* ---- comments ---- */

	function commentDate(value) {
		const date = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(value || '');
		return date ? date[1] + (date[2] === 'Z' ? '+00:00' : date[2] || '') : '';
	}

	function commentsFrom(body, comments, styles, contract) {
		const paragraphs = children(body, W, 'p');
		const texts = paragraphs.map(paragraph => paragraphText(paragraph).trim());
		const anchors = new Map();
		paragraphs.forEach((paragraph, index) => {
			eachDescendant(paragraph, node => {
				if (node.localName !== 'commentReference' || node.namespaceURI !== W) return;
				const id = attribute(node, 'id');
				if (id !== null && !anchors.has(id)) anchors.set(id, index);
			});
		});
		const areas = areaWalk(paragraphs, texts, styleNames(styles), contract);
		return children(comments, W, 'comment').map(comment => {
			const id = attribute(comment, 'id') || '';
			const index = anchors.has(id) ? anchors.get(id) : null;
			const area = index === null ? null : areas[index];
			return {
				id: `comment-${id}`,
				author: attribute(comment, 'author') || '',
				initials: attribute(comment, 'initials') || '',
				date: commentDate(attribute(comment, 'date')),
				text: children(comment, W, 'p').map(paragraphText).join('\n'),
				paragraphIndex: index,
				anchorText: index === null ? '' : Array.from(texts[index]).slice(0, ANCHOR_CHARACTERS).join(''),
				area: area ? { heading: area.heading, criterion: area.criterion, questionIds: area.questionIds.slice() } : null,
			};
		});
	}

	async function readParts(bytes, options) {
		if (!bytes || !startsAsZip(bytes)) throw refusal('not-zip');
		if (bytes.length > MAX_FILE_BYTES) throw refusal('too-large');
		const { PizZip, DOMParser: Parser } = options.libraries || root;
		const zip = new PizZip(bytes);
		if (Object.keys(zip.files).length > MAX_ENTRIES) throw refusal('too-large');

		const types = await partXml(zip, '[Content_Types].xml', Parser);
		const top = await relationships(zip, '', Parser);
		const main = top.target('officeDocument');
		if (!types || (!main && !top.strict)) throw refusal('not-word');
		if (!main) throw refusal('strict');
		const type = contentTypeOf(types, main);
		if (!DOCUMENT_TYPES.has(type) && !TEMPLATE_TYPES.has(type)) throw refusal('not-word');

		const body = child(await partXml(zip, main, Parser), 'body');
		if (!body) throw refusal('unreadable');
		const parts = await relationships(zip, main, Parser);
		const optional = kind => {
			const name = parts.target(kind);
			return name ? partXml(zip, name, Parser) : null;
		};
		const notes = await optional('comments');
		const all = notes ? commentsFrom(body, notes, await optional('styles'), options.contract || ReportContent.contract) : [];
		const comments = all.filter(comment => comment.text.trim());
		return { ok: true, template: TEMPLATE_TYPES.has(type), comments, empty: all.length - comments.length };
	}

	async function read(value, options) {
		try {
			return await readParts(toBytes(value), options || {});
		} catch (error) {
			const code = error && MESSAGES[error.refusal] ? error.refusal : 'unreadable';
			return { ok: false, code, message: MESSAGES[code] };
		}
	}

	return Object.freeze({ COPY, MAX_FILE_BYTES, MAX_PART_BYTES, startsAsZip, read });
}));
