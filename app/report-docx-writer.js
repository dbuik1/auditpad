/* Auditpad Word writer: renders a report document model onto an organisation's
   untouched Word template.

   The model is a list of typed blocks (headings, paragraphs of runs, lists,
   images, tables) plus scalar fields, a language, and core properties. The
   writer turns the blocks into WordprocessingML that uses the template's own
   styles and numbering, puts them where the template's body anchor is, fills
   the template's fields with docxtemplater, and returns the new package.

   Rules the writer keeps:
   - it never writes run fonts, sizes or colours, and never adds a header,
     footer or section; formatting comes from the template's styles;
   - a style the template lacks is added with Word's own built-in
     definition, never replaced by direct formatting;
   - lists reuse the template's numbering definitions; a new numbered list
     restarts through a fresh w:num with a startOverride, as Word does for
     "Restart at 1"; a template with no list definitions gets one added;
   - the body anchor is either a paragraph holding {{@body}}, which is
     replaced whole, or a block-level content control tagged auditpad:body;
   - a template with macros, one saved as Strict Open XML (ISO/IEC 29500
     Strict), or one that links to content outside the file (a linked
     picture, object, frame, subdocument or data source), is refused;
     hyperlinks keep their targets;
   - a run's link becomes a Word hyperlink only for an address
     WorkbenchUtils.safeLinkHref accepts (http, https, mailto); any other
     target is written as the run's plain text;
   - the report never carries the template's link to an attached
     template: the relationship, the attachedTemplate element and the
     setting that updates styles from that template are left out, and
     the template itself is not changed.

   Loads in the browser as a classic script (window.FettleDocxWriter), after
   workbench-utils.js, and in Node through require. PizZip, docxtemplater,
   DOMParser and XMLSerializer are taken from options.libraries, else from
   the global scope. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(root, require('./workbench-utils.js'));
	} else {
		root.FettleDocxWriter = factory(root, root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root, utils) {
	'use strict';
	if (!utils || typeof utils.safeLinkHref !== 'function') throw new Error('The Workbench utilities are unavailable.');

	const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
	const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
	const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
	const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
	const DC = 'http://purl.org/dc/elements/1.1/';
	const CP = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
	const REL = {
		hyperlink: R + '/hyperlink',
		image: R + '/image',
		numbering: R + '/numbering',
		styles: R + '/styles',
		officeDocument: R + '/officeDocument',
		core: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
	};
	const CONTENT_TYPE = {
		numbering: 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
		styles: 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
		core: 'application/vnd.openxmlformats-package.core-properties+xml',
	};
	const ROOT_NS = {
		w: W,
		r: R,
		wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
		a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
		pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
	};
	const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
	const EMU_PER_PX = 9525; // 96 pixels to the inch
	// The left and right margins Word gives a table cell, together.
	const CELL_MARGINS = 216;
	const EMU_PER_TWIP = 635;
	const EMU_PER_MM = 36000;
	const BODY_TAG = 'auditpad:body';
	const TEXT_ANCHOR = '{{@body}}';
	const HEADING_LEVELS = [1, 2, 3, 4, 5, 6];

	// Messages a template author or the command line sees. Each names what
	// to change in the template.
	const COPY = {
		noAnchor: 'The template has no place for the report body. Add a paragraph containing {{@body}}, or a content control tagged auditpad:body, where the report should go.',
		manyAnchors: 'The template marks the report body {count} times. Keep one paragraph containing {{@body}} or one content control tagged auditpad:body.',
		inlineAnchor: 'The auditpad:body content control sits inside a paragraph. Put it on a line of its own.',
		anchorEndsSection: 'The paragraph holding {{@body}} ends a section of the template. Move it so it is not the last paragraph before a section break.',
		templateUnreadable: 'The template could not be read as a Word document: {error}',
		fieldErrors: 'The template has fields that could not be read: {details}',
		unsupportedImage: 'The image is not a PNG, JPEG, GIF, BMP or TIFF picture.',
		macros: 'The template contains macros. In Word, save a copy as a Word Document (.docx), then use that copy.',
		linkedContent: 'The template links to content outside the file. In Word, embed or remove the linked items, then save a copy and use that copy.',
		strictFormat: 'The template is saved as Strict Open XML. In Word, save a copy as a Word Document (.docx), then use that copy.',
		placementMissing: 'The paragraph chosen for the report body is no longer in the template. Choose where the report goes again.',
		tooLong: 'The document is too long to read here. Use a shorter one.',
	};
	const MAIN_TYPE = {
		document: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
		template: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml',
	};
	const MACRO_TYPES = [
		'application/vnd.ms-word.document.macroEnabled.main+xml',
		'application/vnd.ms-word.template.macroEnabledTemplate.main+xml',
	];
	// Any relationships part in the package, at any depth and in any case:
	// Word matches part names without regard to case.
	const RELS_PART = /(^|\/)_rels\/[^/]*\.rels$/i;
	// The relationship a settings part names its attached template with,
	// and the WordprocessingML namespace its elements are in, in the
	// transitional and strict vocabularies alike.
	const ATTACHED_TEMPLATE_TYPE = /\/attachedTemplate$/i;
	const WORDPROCESSING_NS = /\/wordprocessingml\/(?:2006\/)?main$/;
	// The relationship a package saved as Strict Open XML (ISO/IEC 29500
	// Strict) names its main document with, and the namespace of its
	// WordprocessingML elements: the strict vocabulary alone.
	const STRICT_MAIN_DOCUMENT_TYPE = /\/ooxml\/officeDocument\/relationships\/officeDocument$/i;
	const STRICT_WORDPROCESSING_NS = /\/ooxml\/wordprocessingml\/main$/;

	function format(template, values) {
		return String(template).replace(/\{(\w+)\}/g, (match, key) => (
			Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match));
	}

	function libraries(options) {
		const given = (options && options.libraries) || {};
		const PizZip = given.PizZip || root.PizZip;
		const Docxtemplater = given.Docxtemplater || root.docxtemplater || root.Docxtemplater;
		const DOMParserImpl = given.DOMParser || root.DOMParser;
		const XMLSerializerImpl = given.XMLSerializer || root.XMLSerializer;
		if (!PizZip || !Docxtemplater || !DOMParserImpl || !XMLSerializerImpl) {
			throw new Error('The Word writer needs PizZip, docxtemplater, DOMParser and XMLSerializer loaded first.');
		}
		return { PizZip, Docxtemplater, DOMParser: DOMParserImpl, XMLSerializer: XMLSerializerImpl };
	}

	// ---- text -----------------------------------------------------------------

	// Characters XML 1.0 cannot carry (control bytes, FFFE/FFFF and unpaired
	// UTF-16 surrogates) are dropped; tab and line breaks are handled by the
	// run writer before this sees the text.
	function esc(value) {
		return String(value == null ? '' : value)
			.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\ufffe\uffff]/g, '')
			.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, pair => (pair.length === 2 ? pair : ''))
			.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	}

	function textXml(text) {
		const lines = String(text == null ? '' : text).split(/\r\n|\r|\n/);
		return lines.map(line => line.split('\t').map(piece => (
			piece ? `<w:t xml:space="preserve">${esc(piece)}</w:t>` : '')).join('<w:tab/>')).join('<w:br/>');
	}

	function normaliseRuns(runs) {
		if (runs == null) return [];
		if (typeof runs === 'string') return [{ text: runs }];
		if (!Array.isArray(runs)) return [runs];
		return runs.map(run => (typeof run === 'string' ? { text: run } : run)).filter(run => run && run.text != null && run.text !== '');
	}

	// ---- images ---------------------------------------------------------------

	function u16be(b, i) { return (b[i] << 8) | b[i + 1]; }
	function u16le(b, i) { return b[i] | (b[i + 1] << 8); }
	function u32be(b, i) { return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; }
	function i32le(b, i) { return b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); }

	function tiffSize(b) {
		const little = b[0] === 0x49;
		const u16 = (i) => (little ? u16le(b, i) : u16be(b, i));
		const u32 = (i) => (little ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 0x1000000 : u32be(b, i));
		let offset = u32(4);
		if (offset + 2 > b.length) return null;
		const count = u16(offset);
		let w = 0;
		let h = 0;
		for (let k = 0; k < count; k++) {
			const entry = offset + 2 + k * 12;
			if (entry + 12 > b.length) break;
			const tag = u16(entry);
			const type = u16(entry + 2);
			const value = type === 3 ? u16(entry + 8) : u32(entry + 8);
			if (tag === 256) w = value;
			if (tag === 257) h = value;
		}
		return w && h ? { w, h } : null;
	}

	/* The pixel size and package type of image bytes, read from the file
	   itself rather than from any name or MIME type it came with. Returns
	   null for anything Word cannot embed as a picture. */
	function imageInfo(bytes) {
		const b = bytes;
		if (!b || b.length < 12) return null;
		if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
			if (b.length < 24) return null;
			const w = u32be(b, 16);
			const h = u32be(b, 20);
			return w > 0 && h > 0 ? { w, h, ext: 'png', type: 'image/png' } : null;
		}
		if (b[0] === 0xff && b[1] === 0xd8) {
			let i = 2;
			while (i + 9 < b.length) {
				if (b[i] !== 0xff) { i++; continue; }
				const marker = b[i + 1];
				if (marker === 0xff) { i++; continue; }
				if (marker === 0xd9 || marker === 0xda) return null;
				if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
				const length = u16be(b, i + 2);
				if (length < 2) return null;
				if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
					const w = u16be(b, i + 7);
					const h = u16be(b, i + 5);
					return w > 0 && h > 0 ? { w, h, ext: 'jpeg', type: 'image/jpeg' } : null;
				}
				i += 2 + length;
			}
			return null;
		}
		if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
			const w = u16le(b, 6);
			const h = u16le(b, 8);
			return w > 0 && h > 0 ? { w, h, ext: 'gif', type: 'image/gif' } : null;
		}
		if (b[0] === 0x42 && b[1] === 0x4d && b.length > 26) {
			const w = Math.abs(i32le(b, 18));
			const h = Math.abs(i32le(b, 22));
			return w > 0 && h > 0 ? { w, h, ext: 'bmp', type: 'image/bmp' } : null;
		}
		if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)) {
			const size = tiffSize(b);
			return size ? { w: size.w, h: size.h, ext: 'tiff', type: 'image/tiff' } : null;
		}
		return null;
	}

	// ---- package --------------------------------------------------------------

	class Package {
		constructor(zip, xml) {
			this.zip = zip;
			this.xml = xml;
			this.relsCache = {};
			const relsText = this.text('_rels/.rels');
			if (!relsText) throw new Error('it has no package relationships part');
			const rels = xml.parse(relsText);
			const main = Array.from(rels.getElementsByTagNameNS(PKG_REL, 'Relationship'))
				.find(r => r.getAttribute('Type') === REL.officeDocument);
			this.main = main ? main.getAttribute('Target').replace(/^\//, '') : 'word/document.xml';
		}
		text(path) {
			const file = this.zip.file(path);
			return file ? file.asText() : null;
		}
		set(path, content) { this.zip.file(path, content, { createFolders: false }); }
		remove(path) {
			this.zip.remove(path);
			delete this.relsCache[path];
			const types = this.contentTypes();
			Array.from(types.getElementsByTagNameNS(CT, 'Override'))
				.filter(o => String(o.getAttribute('PartName')).toLowerCase() === '/' + path.toLowerCase())
				.forEach(o => o.parentNode.removeChild(o));
		}
		relsPath(part) {
			const i = part.lastIndexOf('/');
			return part.slice(0, i + 1) + '_rels/' + part.slice(i + 1) + '.rels';
		}
		rels(part) {
			const path = this.relsPath(part);
			if (!this.relsCache[path]) this.relsCache[path] = this.xml.parse(this.text(path) || `<Relationships xmlns="${PKG_REL}"/>`);
			return this.relsCache[path];
		}
		relTarget(part, type) {
			const rel = Array.from(this.rels(part).getElementsByTagNameNS(PKG_REL, 'Relationship'))
				.find(r => r.getAttribute('Type') === type && r.getAttribute('TargetMode') !== 'External');
			return rel ? this.pathOf(part, rel.getAttribute('Target')) : null;
		}
		pathOf(part, target) {
			const base = part.slice(0, part.lastIndexOf('/') + 1);
			if (target.startsWith('/')) return target.slice(1);
			const segments = (base + target).split('/');
			const out = [];
			segments.forEach(segment => {
				if (segment === '..') out.pop();
				else if (segment !== '.') out.push(segment);
			});
			return out.join('/');
		}
		addRel(part, type, target, external) {
			const doc = this.rels(part);
			const existing = Array.from(doc.getElementsByTagNameNS(PKG_REL, 'Relationship'));
			if (external) {
				const same = existing.find(r => r.getAttribute('Type') === type && r.getAttribute('Target') === target && r.getAttribute('TargetMode') === 'External');
				if (same) return same.getAttribute('Id');
			}
			const ids = new Set(existing.map(r => r.getAttribute('Id')));
			let n = 1;
			while (ids.has('rIdF' + n)) n++;
			const el = doc.createElementNS(PKG_REL, 'Relationship');
			el.setAttribute('Id', 'rIdF' + n);
			el.setAttribute('Type', type);
			el.setAttribute('Target', target);
			if (external) el.setAttribute('TargetMode', 'External');
			doc.documentElement.appendChild(el);
			return 'rIdF' + n;
		}
		contentTypes() {
			if (!this.ct) this.ct = this.xml.parse(this.text('[Content_Types].xml'));
			return this.ct;
		}
		ensureDefault(ext, type) {
			const doc = this.contentTypes();
			if (Array.from(doc.getElementsByTagNameNS(CT, 'Default')).some(d => String(d.getAttribute('Extension')).toLowerCase() === ext)) return;
			const el = doc.createElementNS(CT, 'Default');
			el.setAttribute('Extension', ext);
			el.setAttribute('ContentType', type);
			doc.documentElement.insertBefore(el, doc.documentElement.firstChild);
		}
		ensureOverride(partName, type) {
			const doc = this.contentTypes();
			if (Array.from(doc.getElementsByTagNameNS(CT, 'Override')).some(d => d.getAttribute('PartName') === partName)) return;
			const el = doc.createElementNS(CT, 'Override');
			el.setAttribute('PartName', partName);
			el.setAttribute('ContentType', type);
			doc.documentElement.appendChild(el);
		}
		flush() {
			Object.keys(this.relsCache).forEach(path => this.set(path, this.xml.serialise(this.relsCache[path])));
			this.relsCache = {};
			if (this.ct) this.set('[Content_Types].xml', this.xml.serialise(this.ct));
			this.ct = null;
		}
		/* Flushes, then writes every relationships part and the content
		   types part with its namespace as the default one. LibreOffice
		   cannot open a package whose relationships carry a prefix such as
		   ns0:, and a template may arrive that way. */
		finish() {
			this.flush();
			Object.keys(this.zip.files).forEach(name => {
				const file = this.zip.files[name];
				if (file.dir) return;
				let ns = null;
				if (RELS_PART.test(name)) ns = PKG_REL;
				else if (name.toLowerCase() === '[content_types].xml') ns = CT;
				if (!ns) return;
				const plain = unprefixedPackageXml(this.xml.parse(this.text(name)), ns);
				if (plain) this.set(name, plain);
			});
		}
	}

	/* A relationships or content types document rewritten with no namespace
	   prefixes, or null when it already has none or holds markup outside
	   its own namespace that a rewrite would lose. */
	function unprefixedPackageXml(doc, ns) {
		const rootEl = doc.documentElement;
		if (!rootEl || rootEl.namespaceURI !== ns) return null;
		let prefixed = false;
		let foreign = false;
		const visit = el => {
			if (el.namespaceURI !== ns) foreign = true;
			if (el.prefix) prefixed = true;
			Array.from(el.childNodes).forEach(child => { if (child.nodeType === 1) visit(child); });
		};
		visit(rootEl);
		if (!prefixed || foreign) return null;
		const write = el => {
			const attributes = Array.from(el.attributes)
				.filter(a => !a.namespaceURI && !/^xmlns(:|$)/.test(a.name))
				.map(a => ` ${a.name}="${esc(a.value)}"`).join('');
			const children = Array.from(el.childNodes).filter(child => child.nodeType === 1);
			const open = el === rootEl ? `<${el.localName} xmlns="${ns}"${attributes}` : `<${el.localName}${attributes}`;
			return children.length ? `${open}>${children.map(write).join('')}</${el.localName}>` : `${open}/>`;
		};
		return XML_DECL + write(rootEl);
	}

	function openPackage(templateBytes, libs, xml) {
		try {
			return new Package(new libs.PizZip(templateBytes), xml);
		} catch (error) {
			throw new Error(format(COPY.templateUnreadable, { error: error && error.message || error }));
		}
	}

	function xmlTools(libs) {
		return {
			parse(xml) {
				let doc;
				try {
					doc = new libs.DOMParser().parseFromString(xml, 'application/xml');
				} catch (error) {
					throw new Error('XML parse error: ' + String(error && error.message || error).slice(0, 200));
				}
				const problem = doc.getElementsByTagName('parsererror')[0];
				if (problem) throw new Error('XML parse error: ' + String(problem.textContent).slice(0, 200));
				return doc;
			},
			serialise(doc) {
				return XML_DECL + new libs.XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, '');
			},
		};
	}

	const elements = (el, local) => Array.from(el ? el.childNodes : []).filter(n => n.nodeType === 1 && n.namespaceURI === W && (!local || n.localName === local));
	const element = (el, local) => elements(el, local)[0] || null;
	const wval = el => (el ? el.getAttributeNS(W, 'val') : null);
	const twips = (el, ...names) => {
		if (!el) return null;
		for (const name of names) {
			const value = el.getAttributeNS(W, name);
			if (value !== null && value !== '' && !Number.isNaN(Number(value))) return Number(value);
		}
		return null;
	};

	// ---- template introspection ------------------------------------------------

	// The parts that can hold fields: the main document, then its headers and
	// footers, in the package's own order.
	function fieldParts(pkg) {
		const extra = Object.keys(pkg.zip.files).filter(name => /^word\/(header|footer)\d*\.xml$/.test(name)).sort();
		return [pkg.main].concat(extra).filter(name => pkg.text(name));
	}

	/* Content controls a template author named (by tag or title), other
	   than the report body's own and those Word manages itself: building
	   blocks such as a table of contents, and controls bound to document
	   properties, which Word fills from the properties the writer sets. */
	function fieldControls(doc) {
		return Array.from(doc.getElementsByTagNameNS(W, 'sdt')).map(node => {
			const sdtPr = element(node, 'sdtPr');
			return {
				node,
				tag: wval(element(sdtPr, 'tag')) || '',
				alias: wval(element(sdtPr, 'alias')) || '',
				bound: !!element(sdtPr, 'dataBinding'),
				gallery: !!(element(sdtPr, 'docPartObj') || element(sdtPr, 'docPartList')),
				inline: !!(node.parentNode && node.parentNode.namespaceURI === W && node.parentNode.localName === 'p'),
				text: paragraphText(node),
			};
		}).filter(c => (c.tag || c.alias) && c.tag !== BODY_TAG && !c.bound && !c.gallery);
	}

	// Replaces a content control's content with plain text in the formatting
	// of its first run, leaving the control in place.
	function fillControl(doc, sdt, value, xml) {
		const sdtPr = element(sdt, 'sdtPr');
		const placeholder = element(sdtPr, 'showingPlcHdr');
		if (placeholder) sdtPr.removeChild(placeholder);
		const content = element(sdt, 'sdtContent');
		if (!content) return;
		const firstRun = content.getElementsByTagNameNS(W, 'r')[0] || null;
		let rPrXml = '';
		const rPr = element(firstRun, 'rPr');
		if (rPr) {
			const copy = rPr.cloneNode(true);
			const rStyle = element(copy, 'rStyle');
			if (rStyle && /placeholder/i.test(wval(rStyle) || '')) copy.removeChild(rStyle);
			rPrXml = xml.serialise(copy).replace(/^<\?xml[^>]*\?>\s*/, '');
		}
		const runXml = `<w:r>${rPrXml}${textXml(value)}</w:r>`;
		const run = doc.importNode(xml.parse(`<w:root xmlns:w="${W}">${runXml}</w:root>`).documentElement.firstChild, true);
		const paragraphs = elements(content, 'p');
		if (paragraphs.length) {
			const keep = paragraphs[0];
			Array.from(keep.childNodes).forEach(child => { if (!(child.namespaceURI === W && child.localName === 'pPr')) keep.removeChild(child); });
			keep.appendChild(run);
			Array.from(content.childNodes).forEach(child => { if (child !== keep) content.removeChild(child); });
		} else {
			Array.from(content.childNodes).forEach(child => content.removeChild(child));
			content.appendChild(run);
		}
	}


	function readStyles(doc) {
		const styles = {};
		elements(doc.documentElement, 'style').forEach(s => {
			const id = s.getAttributeNS(W, 'styleId');
			const pPr = element(s, 'pPr');
			const numPr = element(pPr, 'numPr');
			const colour = el => {
				const c = element(el, 'color');
				const value = c ? (c.getAttributeNS(W, 'val') || '') : '';
				return value && value.toLowerCase() !== 'auto' ? value : (c && c.getAttributeNS(W, 'themeColor')) || null;
			};
			const firstRowPr = elements(s, 'tblStylePr').find(t => t.getAttributeNS(W, 'type') === 'firstRow') || null;
			const shading = el => {
				const shd = element(el, 'shd');
				const fill = shd ? (shd.getAttributeNS(W, 'fill') || '') : '';
				return fill && fill.toLowerCase() !== 'auto' ? fill : (shd && shd.getAttributeNS(W, 'themeFill')) || null;
			};
			styles[id] = {
				id,
				type: s.getAttributeNS(W, 'type'),
				name: String(wval(element(s, 'name')) || id).toLowerCase(),
				basedOn: wval(element(s, 'basedOn')),
				isDefault: ['1', 'true', 'on'].includes(String(s.getAttributeNS(W, 'default')).toLowerCase()),
				custom: ['1', 'true', 'on'].includes(String(s.getAttributeNS(W, 'customStyle')).toLowerCase()),
				numId: numPr ? wval(element(numPr, 'numId')) : null,
				outlineLevel: element(pPr, 'outlineLvl') ? Number(wval(element(pPr, 'outlineLvl'))) : null,
				firstRow: !!firstRowPr,
				colour: colour(element(s, 'rPr')),
				firstRowColour: firstRowPr ? colour(element(firstRowPr, 'rPr')) : null,
				firstRowFill: firstRowPr ? shading(element(firstRowPr, 'tcPr')) : null,
			};
		});
		const all = Object.values(styles);
		return {
			styles,
			byName: (type, name) => all.find(s => s.type === type && s.name === name) || null,
			defaultOf: type => all.find(s => s.type === type && s.isDefault) || null,
			numIdOf: id => {
				for (let s = styles[id], i = 0; s && i < 20; s = styles[s.basedOn], i++) if (s.numId) return s.numId;
				return null;
			},
			colourOf: id => {
				for (let s = styles[id], i = 0; s && i < 20; s = styles[s.basedOn], i++) if (s.colour) return s.colour;
				return null;
			},
		};
	}

	function readNumbering(doc, st) {
		const abstracts = {};
		const nums = {};
		elements(doc.documentElement, 'abstractNum').forEach(a => {
			const levels = {};
			elements(a, 'lvl').forEach(l => {
				const ind = element(element(l, 'pPr'), 'ind');
				levels[l.getAttributeNS(W, 'ilvl')] = {
					fmt: wval(element(l, 'numFmt')),
					start: Number(wval(element(l, 'start')) || 1),
					left: twips(ind, 'left', 'start') || 0,
				};
			});
			abstracts[a.getAttributeNS(W, 'abstractNumId')] = {
				id: a.getAttributeNS(W, 'abstractNumId'),
				levels,
				multi: wval(element(a, 'multiLevelType')),
				numStyleLink: wval(element(a, 'numStyleLink')),
			};
		});
		elements(doc.documentElement, 'num').forEach(n => { nums[n.getAttributeNS(W, 'numId')] = wval(element(n, 'abstractNumId')); });
		// A list style is followed to the definition that carries the levels:
		// numStyleLink -> numbering style -> num -> abstractNum.
		function definition(numId) {
			let a = abstracts[nums[numId]];
			for (let i = 0; a && a.numStyleLink && i < 5; i++) {
				const linked = st.styles[a.numStyleLink];
				a = linked && linked.numId ? abstracts[nums[linked.numId]] : null;
			}
			return a || null;
		}
		return { abstracts, nums, definition };
	}

	/* The usable text width, in twips, of the section a body position falls
	   in: the first section break at or after it, else the body's own. */
	function sectionTextWidth(sectPr) {
		const pgSz = element(sectPr, 'pgSz');
		const pgMar = element(sectPr, 'pgMar');
		const width = twips(pgSz, 'w') || 11906;
		const left = pgMar ? (twips(pgMar, 'left', 'start') ?? 1440) : 1440;
		const right = pgMar ? (twips(pgMar, 'right', 'end') ?? 1440) : 1440;
		const gutter = pgMar ? (twips(pgMar, 'gutter') || 0) : 0;
		let text = width - left - right - gutter;
		const cols = element(sectPr, 'cols');
		if (cols) {
			const explicit = elements(cols, 'col');
			const count = explicit.length || Number(cols.getAttributeNS(W, 'num') || 1);
			if (explicit.length) text = twips(explicit[0], 'w') || text;
			else if (count > 1) text = Math.floor((text - (twips(cols, 'space') ?? 720) * (count - 1)) / count);
		}
		return Math.max(text, 1440);
	}

	function governingSection(body, node) {
		let top = node;
		while (top && top.parentNode && top.parentNode !== body) top = top.parentNode;
		for (let n = top; n; n = n.nextSibling) {
			if (n.nodeType !== 1 || n.namespaceURI !== W) continue;
			if (n.localName === 'p') {
				const sect = element(element(n, 'pPr'), 'sectPr');
				if (sect) return sect;
			}
			if (n.localName === 'sectPr') return n;
		}
		return element(body, 'sectPr');
	}

	function paragraphText(p) {
		return Array.from(p.getElementsByTagNameNS(W, 't')).map(t => t.textContent).join('');
	}

	function findAnchor(documentDoc) {
		const body = element(documentDoc.documentElement, 'body');
		const textAnchors = Array.from(documentDoc.getElementsByTagNameNS(W, 'p')).filter(p => paragraphText(p).includes(TEXT_ANCHOR));
		const controls = Array.from(documentDoc.getElementsByTagNameNS(W, 'sdt'))
			.filter(s => wval(element(element(s, 'sdtPr'), 'tag')) === BODY_TAG);
		const count = textAnchors.length + controls.length;
		if (!count) throw new Error(COPY.noAnchor);
		if (count > 1) throw new Error(format(COPY.manyAnchors, { count }));
		if (controls.length) {
			const parent = controls[0].parentNode;
			if (parent && parent.namespaceURI === W && parent.localName === 'p') throw new Error(COPY.inlineAnchor);
			return { kind: 'content-control', node: controls[0], body };
		}
		if (element(element(textAnchors[0], 'pPr'), 'sectPr')) throw new Error(COPY.anchorEndsSection);
		return { kind: 'text', node: textAnchors[0], body };
	}

	/* The table style a report table takes: the one named in options, else
	   the template's own custom style with header-row formatting, Word's
	   Grid Table 4 Accent 1, any other style with header-row formatting, or
	   Table Grid. Null when the template has none of these. */
	function chooseTableStyle(st, preferred) {
		let chosen = null;
		if (preferred) chosen = st.byName('table', String(preferred).toLowerCase()) || st.styles[preferred] || null;
		if (chosen) return chosen;
		const tables = Object.values(st.styles).filter(s => s.type === 'table');
		return tables.find(s => s.custom && s.firstRow)
			|| st.byName('table', 'grid table 4 accent 1')
			|| tables.find(s => s.firstRow && !s.isDefault)
			|| st.byName('table', 'table grid')
			|| null;
	}

	// A Word template (.dotx) is the same package as a document under another
	// main content type; the report is a document, so it takes the document's.
	// A package carrying macros is refused.
	function normaliseMainType(pkg) {
		const ct = pkg.contentTypes();
		const override = Array.from(ct.getElementsByTagNameNS(CT, 'Override')).find(o => o.getAttribute('PartName') === '/' + pkg.main);
		const type = override ? override.getAttribute('ContentType') : '';
		if (MACRO_TYPES.includes(type) || pkg.zip.file('word/vbaProject.bin')) throw new Error(COPY.macros);
		if (type === MAIN_TYPE.template) {
			override.setAttribute('ContentType', MAIN_TYPE.document);
			return 'template';
		}
		return 'document';
	}

	const relationshipElements = doc => Array.from(doc.getElementsByTagName('*')).filter(el => el.localName === 'Relationship');
	const isExternal = rel => String(rel.getAttribute('TargetMode') || '').trim().toLowerCase() === 'external';

	// The namespace of an XML part's root element, read from the root's
	// start tag alone, or '' when the part has no root element.
	function rootNamespace(text) {
		const start = /^\uFEFF?(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->)*<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)/.exec(String(text || ''));
		if (!start) return '';
		const colon = start[1].indexOf(':');
		const declaration = colon < 0 ? 'xmlns' : 'xmlns:' + start[1].slice(0, colon);
		const found = Array.from(start[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)).find(m => m[1] === declaration);
		return found ? (found[2] != null ? found[2] : found[3]) : '';
	}

	/* Refuses a package saved as Strict Open XML (ISO/IEC 29500 Strict):
	   one whose package relationships name its main document with the
	   strict type, or whose main document's root element is in the strict
	   WordprocessingML namespace. The writer reads the transitional
	   vocabulary only, in which a strict package has no body to place the
	   report in and every hyperlink reads as linked content, so this runs
	   as soon as the package is open, before its body, styles or other
	   relationships are read. */
	function refuseStrict(pkg) {
		const strictMain = relationshipElements(pkg.xml.parse(pkg.text('_rels/.rels')))
			.some(rel => STRICT_MAIN_DOCUMENT_TYPE.test(String(rel.getAttribute('Type') || '')));
		if (strictMain || STRICT_WORDPROCESSING_NS.test(rootNamespace(pkg.text(pkg.main)))) throw new Error(COPY.strictFormat);
	}

	/* What the package links to outside itself. `attached` lists the
	   relationships parts that name an attached template. `linked` is
	   whether any other relationship than a hyperlink has an external
	   target: a linked picture, object, frame, subdocument or data source,
	   which Word fetches when the document opens. A relationships part
	   that cannot be read makes the whole template unreadable. */
	function outsideLinks(pkg) {
		const attached = [];
		let linked = false;
		Object.keys(pkg.zip.files).filter(name => !pkg.zip.files[name].dir && RELS_PART.test(name)).sort().forEach(name => {
			let doc;
			try {
				doc = pkg.xml.parse(pkg.text(name));
			} catch (error) {
				throw new Error(format(COPY.templateUnreadable, { error: error && error.message || error }));
			}
			let attaches = false;
			relationshipElements(doc).forEach(rel => {
				const type = String(rel.getAttribute('Type') || '');
				if (ATTACHED_TEMPLATE_TYPE.test(type)) attaches = true;
				else if (isExternal(rel) && type !== REL.hyperlink) linked = true;
			});
			if (attaches) attached.push(name);
		});
		return { attached, linked };
	}

	// The part a relationships part belongs to, as the package names it, or
	// null for the package's own relationships.
	function sourcePart(pkg, relsPath) {
		const match = /^(.*?)_rels\/([^/]*)\.rels$/i.exec(relsPath);
		if (!match || !match[2]) return null;
		const wanted = (match[1] + match[2]).toLowerCase();
		return Object.keys(pkg.zip.files).find(name => !pkg.zip.files[name].dir && name.toLowerCase() === wanted) || null;
	}

	/* Takes every attached-template relationship out of the named
	   relationships parts, with the attachedTemplate element that points
	   at it and the setting that updates the document's styles from that
	   template whenever it opens: the report keeps the styles it was
	   written with. A relationships part left with no relationships goes
	   as well. */
	function leaveOutAttachedTemplates(pkg, relsParts) {
		relsParts.forEach(relsPath => {
			const doc = pkg.xml.parse(pkg.text(relsPath));
			relationshipElements(doc)
				.filter(rel => ATTACHED_TEMPLATE_TYPE.test(String(rel.getAttribute('Type') || '')))
				.forEach(rel => rel.parentNode.removeChild(rel));
			if (relationshipElements(doc).length) {
				delete pkg.relsCache[relsPath];
				pkg.set(relsPath, pkg.xml.serialise(doc));
			} else {
				pkg.remove(relsPath);
			}
			const source = sourcePart(pkg, relsPath);
			const text = source ? pkg.text(source) : '';
			if (!/attachedTemplate|linkStyles/.test(text)) return;
			const sourceDoc = pkg.xml.parse(text);
			Array.from(sourceDoc.getElementsByTagName('*'))
				.filter(el => WORDPROCESSING_NS.test(el.namespaceURI || '') && (el.localName === 'attachedTemplate' || el.localName === 'linkStyles'))
				.forEach(el => el.parentNode.removeChild(el));
			pkg.set(source, pkg.xml.serialise(sourceDoc));
		});
	}

	// Word's own built-in definitions, added only when the template lacks the
	// style. Headings carry their outline level, which navigation and the
	// accessibility checks read.
	const HEADING_SIZES = { 1: 32, 2: 26, 3: 24, 4: 22, 5: 22, 6: 22 };
	const BUILT_IN = {
		hyperlink: (id, base) => `<w:style xmlns:w="${W}" w:type="character" w:styleId="${esc(id)}"><w:name w:val="Hyperlink"/>${base ? `<w:basedOn w:val="${esc(base)}"/>` : ''}<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1" w:themeColor="hyperlink"/><w:u w:val="single"/></w:rPr></w:style>`,
		tableGrid: (id, base) => `<w:style xmlns:w="${W}" w:type="table" w:styleId="${esc(id)}"><w:name w:val="Table Grid"/>${base ? `<w:basedOn w:val="${esc(base)}"/>` : ''}<w:uiPriority w:val="39"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>`,
		listParagraph: (id, base) => `<w:style xmlns:w="${W}" w:type="paragraph" w:styleId="${esc(id)}"><w:name w:val="List Paragraph"/>${base ? `<w:basedOn w:val="${esc(base)}"/>` : ''}<w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>`,
		heading: (id, base, level) => `<w:style xmlns:w="${W}" w:type="paragraph" w:styleId="${esc(id)}"><w:name w:val="heading ${level}"/>${base ? `<w:basedOn w:val="${esc(base)}"/><w:next w:val="${esc(base)}"/>` : ''}<w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${HEADING_SIZES[level]}"/></w:rPr></w:style>`,
	};

	// ---- the writer ------------------------------------------------------------

	/* Render `model` onto the template bytes. Returns the package bytes and a
	   log of what the writer had to decide. Throws with a message naming the
	   template change needed when the template cannot take the report. */
	const READING_ACCENT = '1745AE';
	const READING_FONTS = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>';
	const UPRIGHT = '<w:i w:val="0"/><w:iCs w:val="0"/>';
	const BOLD = '<w:b/><w:bCs/>';
	const AUTO_COLOUR = '<w:color w:val="auto"/>';
	const KEEP_NEXT = '<w:keepNext/>';
	const KEEP_LINES = '<w:keepLines/>';
	const UNDERLINE = '<w:u w:val="single"/>';
	const NO_SHADING = '<w:shd w:val="nil"/>';
	const GREY_RULE = '778087';

	function readingBorder(side, size, space, color = 'auto', theme = '') {
		return `<w:pBdr><w:${side} w:val="single" w:sz="${size}" w:space="${space}" w:color="${color}"${theme}/></w:pBdr>`;
	}

	function readingStyles() {
		const spacing = (line, before, after, rule = 'atLeast') =>
			`<w:spacing w:line="${line * 20}" w:lineRule="${rule}" w:before="${before * 20}" w:after="${after * 20}"/>`;
		const size = pt => `<w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/>`;
		const keep = KEEP_NEXT + KEEP_LINES;
		const pageRule = readingBorder('top', 32, 12, READING_ACCENT, ' w:themeColor="accent1"');
		const heading = (id, name, rank, pt, line, before, after, border = '') =>
			[id, name, pt, line, before, after, true, keep + border, '', rank - 1];
		const styles = [
			['Normal', 'Normal', 12, 16, 0, 7],
			['NoSpacing', 'No Spacing', 12, 16, 0, 0],
			['Title', 'Title', 19, 24, 0, 23],
			heading('Heading1', 'heading 1', 1, 35, 37, 0, 8, pageRule),
			heading('Heading2', 'heading 2', 2, 26, 30, 23, 15, pageRule),
			heading('Heading2Compact', 'Heading 2 compact', 2, 16, 19, 21, 7),
			heading('Heading3', 'heading 3', 3, 26, 30, 22, 15, pageRule),
			heading('Heading3Compact', 'Heading 3 compact', 3, 15, 18, 15, 7),
			heading('Heading4', 'heading 4', 4, 17, 20, 15, 7),
			heading('Heading5', 'heading 5', 5, 13, 15, 10, 4),
			['SummaryLead', 'Summary lead', 16, 21, 0, 8],
			['ControlRecord', 'Control record', 12, 19, 0, 0, false, '', '<w:ind w:left="2260" w:hanging="2260"/>'],
			['Contact', 'Contact', 12, 16, 17, 7, false, readingBorder('top', 6, 11, GREY_RULE)],
			['FindingLocation', 'Finding location', 12, 16, 0, 6, true],
			['FindingCriterion', 'Finding criterion', 11, 14, 6, 0],
			['OtherObservation', 'Other observation', 11.5, 15, 0, 4],
			['ListParagraph', 'List Paragraph', 12, 16, 0, 4],
			heading('TOCHeading', 'TOC Heading', 10, 26, 30, 0, 12, pageRule),
			['TOC1', 'TOC 1', 13, 16, 4, 0, true, KEEP_LINES],
			['TOC2', 'TOC 2', 12, 14, 1, 0, false, KEEP_LINES, '<w:ind w:left="380"/>'],
			['TableCaption', 'Table caption', 11, 14, 0, 11, true, keep],
			['CriteriaHeader', 'Criteria header', 11, 14, 0, 0, true],
			['CriteriaBody', 'Criteria body', 11, 14, 0, 0],
			['ResultsHeader', 'Results header', 11.5, 15, 0, 0, true],
			['ResultsBody', 'Results body', 11.5, 15, 0, 0],
			['Picture', 'Picture', 12, 12, 9, 0],
			['Caption', 'Caption', 11, 14, 4, 8],
			['CodeBlock', 'Code block', 11, 15, 6, 6, false, '', '<w:ind w:left="240"/>'],
		];
		const paragraphs = styles.map(([id, name, pt, line, before, after, bold, prefix = '', indent = '', outline]) => {
			const base = id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>';
			const level = outline == null ? '' : `<w:outlineLvl w:val="${outline}"/>`;
			const tabs = id === 'ControlRecord' ? '<w:tabs><w:tab w:val="left" w:pos="2260"/></w:tabs>' : '';
			const underline = id === 'TOC1' || id === 'TOC2' ? UNDERLINE : '';
			return `<w:style w:type="paragraph" w:styleId="${id}"${base ? '' : ' w:default="1"'}><w:name w:val="${name}"/>${base}<w:qFormat/><w:pPr>${prefix}${NO_SHADING}${tabs}${spacing(line, before, after, id === 'Picture' ? 'auto' : 'atLeast')}${indent}<w:jc w:val="left"/>${level}</w:pPr><w:rPr>${bold ? BOLD : ''}${UPRIGHT}${AUTO_COLOUR}${size(pt)}${underline}</w:rPr></w:style>`;
		});
		const chars = [
			['DefaultParagraphFont', 'Default Paragraph Font', ''],
			['Strong', 'Strong', BOLD],
			['Hyperlink', 'Hyperlink', ''],
			['FollowedHyperlink', 'FollowedHyperlink', ''],
			['InlineCode', 'Inline code', BOLD],
		].map(([id, name, weight]) => `<w:style w:type="character" w:styleId="${id}"${id === 'DefaultParagraphFont' ? ' w:default="1"' : ''}><w:name w:val="${name}"/><w:rPr>${weight}${UPRIGHT}${AUTO_COLOUR}<w:spacing w:val="${id === 'InlineCode' ? 3 : 0}"/>${id.includes('Hyperlink') ? UNDERLINE : ''}</w:rPr></w:style>`);
		const table = '<w:style w:type="table" w:styleId="FettleResults"><w:name w:val="Auditpad Results"/><w:rPr>' + UPRIGHT + AUTO_COLOUR
			+ '</w:rPr><w:tblStylePr w:type="firstRow"><w:rPr>' + UPRIGHT + AUTO_COLOUR + '</w:rPr></w:tblStylePr></w:style>';
		return `${XML_DECL}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${READING_FONTS}${UPRIGHT}${AUTO_COLOUR}${size(12)}<w:lang w:val="en-GB" w:eastAsia="en-GB" w:bidi="en-GB"/></w:rPr></w:rPrDefault></w:docDefaults>${paragraphs.join('')}${chars.join('')}${table}</w:styles>`;
	}

	function readingPage(pkg, document, body) {
		const section = element(body, 'sectPr');
		const page = '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1077" w:right="1219" w:bottom="1020" w:left="1219" w:header="720" w:footer="720" w:gutter="0"/>';
		const node = pkg.xml.parse(`<w:sectPr xmlns:w="${W}">${page}</w:sectPr>`).documentElement;
		if (section) body.replaceChild(document.importNode(node, true), section);
		else body.appendChild(document.importNode(node, true));
		const background = element(document.documentElement, 'background');
		if (background) background.parentNode.removeChild(background);
		const settingsPath = pkg.relTarget(pkg.main, R + '/settings');
		if (settingsPath && pkg.text(settingsPath)) {
			const settings = pkg.xml.parse(pkg.text(settingsPath));
			for (const name of ['autoHyphenation', 'updateFields']) {
				const setting = element(settings.documentElement, name);
				if (setting) setting.parentNode.removeChild(setting);
			}
			pkg.set(settingsPath, pkg.xml.serialise(settings));
		}
		const themePath = pkg.relTarget(pkg.main, R + '/theme');
		if (themePath && pkg.text(themePath)) {
			const theme = pkg.text(themePath);
			pkg.set(themePath, theme.replace(/(<a:accent1>)[\s\S]*?(<\/a:accent1>)/, `$1<a:srgbClr val="${READING_ACCENT}"/>$2`));
		}
	}

	function render(templateBytes, model, options) {
		const opts = options || {};
		const reading = model.layout === 'reading-copy';
		const libs = libraries(opts);
		const xml = xmlTools(libs);
		const log = [];
		const pkg = openPackage(templateBytes, libs, xml);
		const zip = pkg.zip;
		refuseStrict(pkg);
		const templateEntries = new Set(Object.keys(zip.files));
		const docPath = pkg.main;
		if (normaliseMainType(pkg) === 'template') log.push('saved as a document (the template was a Word template file)');
		const links = outsideLinks(pkg);
		if (links.linked) throw new Error(COPY.linkedContent);
		if (links.attached.length) {
			leaveOutAttachedTemplates(pkg, links.attached);
			log.push('left out the link to the attached template');
		}

		// Namespaces the generated body uses are declared on the root before
		// anything parses it; a template need not declare wp, a or pic.
		let documentXml = pkg.text(docPath);
		if (!documentXml) throw new Error(format(COPY.templateUnreadable, { error: 'it has no main document part' }));
		documentXml = documentXml.replace(/<w:document\b[^>]*>/, tag => {
			let out = tag;
			Object.entries(ROOT_NS).forEach(([prefix, uri]) => {
				if (!new RegExp(`\\sxmlns:${prefix}=`).test(out)) out = out.replace(/\/?>$/, end => ` xmlns:${prefix}="${uri}"${end}`);
			});
			return out;
		});
		pkg.set(docPath, documentXml);
		const documentDoc = xml.parse(documentXml);
		const anchor = findAnchor(documentDoc);
		if (reading) {
			readingPage(pkg, documentDoc, anchor.body);
			pkg.set(docPath, xml.serialise(documentDoc));
		}
		const textWidth = sectionTextWidth(governingSection(anchor.body, anchor.node));

		// Styles: the template's own part, or a new one when it has none.
		let stylesPath = pkg.relTarget(docPath, REL.styles);
		if (!stylesPath || !pkg.text(stylesPath)) {
			stylesPath = 'word/styles.xml';
			pkg.set(stylesPath, `${XML_DECL}<w:styles xmlns:w="${W}"/>`);
			pkg.addRel(docPath, REL.styles, 'styles.xml');
			pkg.ensureOverride('/' + stylesPath, CONTENT_TYPE.styles);
			log.push('added a styles part (the template had none)');
		}
		const stylesDoc = xml.parse(reading ? readingStyles() : pkg.text(stylesPath));
		let st = readStyles(stylesDoc);
		const unusedId = wanted => {
			let id = wanted;
			for (let n = 2; st.styles[id]; n++) id = wanted + n;
			return id;
		};
		const addStyle = styleXml => {
			stylesDoc.documentElement.appendChild(stylesDoc.importNode(xml.parse(styleXml).documentElement, true));
			st = readStyles(stylesDoc);
		};
		const role = (type, ...names) => {
			for (const name of names) {
				const found = st.byName(type, name);
				if (found) return found.id;
			}
			return null;
		};
		const normalStyle = st.defaultOf('paragraph') || st.byName('paragraph', 'normal');
		const map = {
			normal: normalStyle ? normalStyle.id : null,
			normalIsDefault: !!(normalStyle && normalStyle.isDefault),
			title: role('paragraph', 'title'),
			noSpacing: role('paragraph', 'no spacing'),
			listParagraph: role('paragraph', 'list paragraph'),
			strong: role('character', 'strong'),
			hyperlink: role('character', 'hyperlink'),
			heading: {},
		};
		const defaultChar = st.defaultOf('character');
		if (!map.hyperlink) {
			map.hyperlink = unusedId('Hyperlink');
			addStyle(BUILT_IN.hyperlink(map.hyperlink, defaultChar && defaultChar.id));
			log.push('added the built-in Hyperlink style (the template had none)');
		}
		const usedHeadings = new Set();
		(function collect(blocks) {
			(blocks || []).forEach(block => {
				if (block && block.type === 'heading') usedHeadings.add(Math.min(6, Math.max(1, Number(block.level) || 1)));
			});
		}(model.body));
		HEADING_LEVELS.forEach(level => {
			map.heading[level] = role('paragraph', 'heading ' + level);
			if (!map.heading[level] && usedHeadings.has(level)) {
				map.heading[level] = unusedId('Heading' + level);
				addStyle(BUILT_IN.heading(map.heading[level], map.normal, level));
				log.push(`added the built-in Heading ${level} style (the template had none)`);
			}
		});

		// Numbering: the template's own part, or a new one when it has none.
		let numberingPath = pkg.relTarget(docPath, REL.numbering);
		if (!numberingPath || !pkg.text(numberingPath)) {
			numberingPath = 'word/numbering.xml';
			pkg.set(numberingPath, `${XML_DECL}<w:numbering xmlns:w="${W}"/>`);
			pkg.addRel(docPath, REL.numbering, 'numbering.xml');
			pkg.ensureOverride('/' + numberingPath, CONTENT_TYPE.numbering);
			log.push('added a numbering part (the template had none)');
		}
		const numberingDoc = xml.parse(reading ? `<w:numbering xmlns:w="${W}"/>` : pkg.text(numberingPath));
		let numbering = readNumbering(numberingDoc, st);
		const numberingRoot = numberingDoc.documentElement;
		let nextNumId = Math.max(0, ...Object.keys(numbering.nums).map(Number).filter(Number.isFinite)) + 1;
		let nextAbstractId = Math.max(0, ...Object.keys(numbering.abstracts).map(Number).filter(Number.isFinite)) + 1;

		function insertNum(el) {
			numberingRoot.insertBefore(el, element(numberingRoot, 'numIdMacAtCleanup'));
		}
		function newNumInstance(numId) {
			const abstractId = numbering.nums[numId];
			const def = numbering.definition(numId);
			const id = String(nextNumId++);
			const el = numberingDoc.createElementNS(W, 'w:num');
			el.setAttributeNS(W, 'w:numId', id);
			const a = numberingDoc.createElementNS(W, 'w:abstractNumId');
			a.setAttributeNS(W, 'w:val', abstractId);
			el.appendChild(a);
			Object.entries(def ? def.levels : { 0: { start: 1 } }).forEach(([ilvl, lvl]) => {
				const override = numberingDoc.createElementNS(W, 'w:lvlOverride');
				override.setAttributeNS(W, 'w:ilvl', ilvl);
				const start = numberingDoc.createElementNS(W, 'w:startOverride');
				start.setAttributeNS(W, 'w:val', String(lvl.start || 1));
				override.appendChild(start);
				el.appendChild(override);
			});
			insertNum(el);
			numbering.nums[id] = abstractId;
			return id;
		}
		// A list definition of Auditpad's own, for templates without one. Every
		// abstractNum must precede every num, so it goes before the first num.
		function addListDefinition(kind) {
			const bullet = kind === 'bullet';
			const glyphs = ['\u2022', reading ? '\u2013' : '\u25e6', '\u25aa'];
			const formats = ['decimal', 'lowerLetter', 'lowerRoman'];
			let levels = '';
			for (let i = 0; i < 9; i++) {
				const text = bullet ? glyphs[i % 3] : `%${i + 1}.`;
				const left = (reading ? 420 : 720) * (i + 1);
				const font = reading ? `<w:rPr>${READING_FONTS}<w:sz w:val="24"/></w:rPr>` : '';
				levels += `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${bullet ? 'bullet' : formats[i % 3]}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="${reading ? 300 : 360}"/></w:pPr>${font}</w:lvl>`;
			}
			const abstractId = String(nextAbstractId++);
			const abstractXml = `<w:abstractNum xmlns:w="${W}" w:abstractNumId="${abstractId}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`;
			const abstractEl = numberingDoc.importNode(xml.parse(abstractXml).documentElement, true);
			numberingRoot.insertBefore(abstractEl, element(numberingRoot, 'num') || element(numberingRoot, 'numIdMacAtCleanup'));
			const id = String(nextNumId++);
			const numEl = numberingDoc.importNode(xml.parse(`<w:num xmlns:w="${W}" w:numId="${id}"><w:abstractNumId w:val="${abstractId}"/></w:num>`).documentElement, true);
			insertNum(numEl);
			numbering = readNumbering(numberingDoc, st);
			return id;
		}

		// Lists, per kind: one multi-level definition nested by ilvl, or one
		// style per level ("List Bullet", "List Bullet 2", ...), or Auditpad's
		// own definition on List Paragraph when the template has neither.
		function listPlan(kind) {
			const word = kind === 'bullet' ? 'list bullet' : 'list number';
			// A style may point at a numbering instance the template no longer
			// defines; such a style cannot carry a list.
			const usableNum = style => {
				const id = style ? st.numIdOf(style) : null;
				return id && id !== '0' && numbering.nums[id] != null && numbering.nums[id] !== '' ? id : null;
			};
			const base = role('paragraph', word);
			const baseNum = usableNum(base);
			const def = baseNum ? numbering.definition(baseNum) : null;
			const multi = def && def.levels['1'] && def.levels['1'].fmt && def.levels['1'].fmt !== 'none' && def.multi !== 'singleLevel';
			if (base && baseNum && def && multi) return { kind, mode: 'ilvl', style: base, numId: baseNum, def };
			const perLevel = [base, role('paragraph', word + ' 2'), role('paragraph', word + ' 3')].filter(s => usableNum(s));
			if (perLevel.length) {
				return {
					kind,
					mode: 'styles',
					styles: perLevel,
					nums: perLevel.map(s => usableNum(s)),
					defs: perLevel.map(s => numbering.definition(usableNum(s))),
				};
			}
			if (!map.listParagraph) {
				map.listParagraph = unusedId('ListParagraph');
				addStyle(BUILT_IN.listParagraph(map.listParagraph, map.normal));
				log.push('added the built-in List Paragraph style (the template had none)');
			}
			const numId = addListDefinition(kind);
			log.push(`added a ${kind} list definition (the template had no usable "${word}" list)`);
			return { kind, mode: 'ilvl', style: map.listParagraph, numId, def: numbering.definition(numId) };
		}
		const lists = {};
		const planFor = ordered => {
			const kind = ordered ? 'number' : 'bullet';
			if (!lists[kind]) {
				lists[kind] = listPlan(kind);
				log.push(`${kind} lists: ${lists[kind].mode === 'ilvl' ? 'one definition, nested by level' : 'one style per level'}`);
			}
			return lists[kind];
		};

		// Tables: the template's own style, else Word's Table Grid.
		let tableStyleChoice = null;
		function tableStyle() {
			if (tableStyleChoice) return tableStyleChoice;
			if (reading) return (tableStyleChoice = st.styles.FettleResults);
			let chosen = chooseTableStyle(st, opts.tableStyle);
			if (!chosen) {
				const base = st.defaultOf('table');
				const id = unusedId('TableGrid');
				addStyle(BUILT_IN.tableGrid(id, base && base.id));
				chosen = st.styles[id];
				log.push('added the built-in Table Grid style (the template had no table style)');
			}
			tableStyleChoice = chosen;
			return chosen;
		}

		// Picture ids continue from the highest the template already uses.
		let docPrId = 1;
		Object.keys(zip.files).forEach(name => {
			if (!/^word\/.*\.xml$/.test(name)) return;
			const text = pkg.text(name) || '';
			for (const m of text.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)) docPrId = Math.max(docPrId, Number(m[1]) + 1);
		});
		let mediaNumber = 1;
		Object.keys(zip.files).forEach(name => {
			const match = /^word\/media\/fettle-image(\d+)\.[^/]+$/i.exec(name);
			if (match) mediaNumber = Math.max(mediaNumber, Number(match[1]) + 1);
		});
		const images = [];

		// ---- block renderers (strings) ----
		function runs(list, extra) {
			const forceBold = extra && extra.bold;
			return normaliseRuns(list).map(run => {
				const href = utils.safeLinkHref(run.href);
				const rPr = [];
				const bold = run.bold || forceBold;
				if (href) rPr.push(`<w:rStyle w:val="${esc(map.hyperlink)}"/>`);
				else if (bold && map.strong && !forceBold) rPr.push(`<w:rStyle w:val="${esc(map.strong)}"/>`);
				if (bold && (href || forceBold || !map.strong)) rPr.push('<w:b/>');
				if (run.italic && !reading) rPr.push('<w:i/>');
				if (reading && run.underline) rPr.push(UNDERLINE);
				const props = rPr.length ? `<w:rPr>${rPr.join('')}</w:rPr>` : '';
				const body = `<w:r>${props}${textXml(run.text)}</w:r>`;
				if (href) {
					const id = pkg.addRel(docPath, REL.hyperlink, href, true);
					return `<w:hyperlink r:id="${esc(id)}" w:history="1">${body}</w:hyperlink>`;
				}
				return body;
			}).join('');
		}
		function pPr(style, extra) {
			const parts = [];
			if (style && !(style === map.normal && map.normalIsDefault)) parts.push(`<w:pStyle w:val="${esc(style)}"/>`);
			if (extra) parts.push(extra);
			return parts.length ? `<w:pPr>${parts.join('')}</w:pPr>` : '';
		}
		const para = (inner, style, extra) => `<w:p>${pPr(style, extra)}${inner}</w:p>`;

		const captionNumbers = { Figure: 0, Table: 0 };
		function numberedCaption(label, text, keepWithNext = '') {
			let style = role('paragraph', 'caption');
			if (!style) {
				style = unusedId('Caption');
				addStyle(`<w:style xmlns:w="${W}" w:type="paragraph" w:styleId="${style}"><w:name w:val="caption"/><w:uiPriority w:val="35"/></w:style>`);
			}
			const number = ++captionNumbers[label];
			const field = `<w:fldSimple w:instr=" SEQ ${label} \\* ARABIC ">${runs(String(number))}</w:fldSimple>`;
			return para(runs(label + ' ') + field + runs('. ') + runs(text), style, keepWithNext);
		}

		function paragraphStyle(block) {
			if (reading && block.role && st.styles[block.role]) return block.role;
			if (block.role === 'title') return map.title || map.normal;
			if (block.role === 'noSpacing') return map.noSpacing || map.normal;
			return map.normal;
		}
		function paragraph(block) {
			const keep = (block.keepWithNext ? KEEP_NEXT : '') + (block.keepLines ? KEEP_LINES : '');
			return para(runs(block.runs, { bold: block.bold }), paragraphStyle(block), keep);
		}

		function image(block, indentTwips) {
			const info = imageInfo(block.bytes);
			if (!info) throw new Error(COPY.unsupportedImage);
			const name = `fettle-image${mediaNumber++}.${info.ext}`;
			zip.file('word/media/' + name, block.bytes, { binary: true, createFolders: false });
			pkg.ensureDefault(info.ext, info.type);
			const rid = pkg.addRel(docPath, REL.image, 'media/' + name);
			let maxEmu = Math.max(1, textWidth - (indentTwips || 0)) * EMU_PER_TWIP;
			if (block.maxWidthMm) maxEmu = Math.min(maxEmu, Math.round(block.maxWidthMm * EMU_PER_MM));
			let cx = Math.max(1, info.w) * EMU_PER_PX;
			let cy = Math.max(1, info.h) * EMU_PER_PX;
			if (cx > maxEmu) { cy = Math.round(cy * maxEmu / cx); cx = Math.round(maxEmu); }
			const id = docPrId++;
			const alt = esc(block.alt || '');
			images.push({ name, width: info.w, height: info.h, cx, cy, alt: block.alt || '' });
			return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Picture ${id}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}" descr="${alt}"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
		}

		function list(block, depth, out, inherited) {
			const plan = planFor(!!block.ordered);
			let numId;
			let style;
			let ilvl;
			let levelLeft;
			if (plan.mode === 'ilvl') {
				style = plan.style;
				ilvl = Math.min(depth, 8);
				// A list nested in a list of the same kind is the same w:num one
				// level down, which restarts by itself.
				if (inherited && inherited.plan === plan) numId = inherited.numId;
				else numId = block.ordered ? newNumInstance(plan.numId) : plan.numId;
				levelLeft = ((plan.def && plan.def.levels[String(ilvl)]) || {}).left || 720 * (ilvl + 1);
			} else {
				const i = Math.min(depth, plan.styles.length - 1);
				style = plan.styles[i];
				ilvl = 0;
				numId = block.ordered ? newNumInstance(plan.nums[i]) : plan.nums[i];
				levelLeft = ((((plan.defs[i] || {}).levels) || {})[0] || {}).left || 720 * (i + 1);
			}
			(block.items || []).forEach(item => {
				const pageGroup = reading && item.pageGroup;
				const space = pageGroup ? '<w:spacing w:before="200"/>' : '';
				const keep = pageGroup && item.children?.items?.length ? KEEP_NEXT : '';
				out.push(para(runs(item.runs, { bold: item.bold }), style, `${keep}<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>${space}`));
				(item.blocks || []).forEach(child => {
					// A continuation paragraph: no number, indented to the item's text.
					const indent = `<w:ind w:left="${levelLeft}" w:firstLine="0"/>`;
					if (child.type === 'image') out.push(para(image(child, levelLeft), map.listParagraph || map.normal, indent));
					else out.push(para(runs(child.runs, { bold: child.bold }), map.listParagraph || map.normal, indent));
				});
				if (item.children && (item.children.items || []).length) {
					list(item.children, depth + 1, out, { plan, numId });
				}
			});
			return out;
		}

		function cellParagraphs(cell) {
			if (cell && !Array.isArray(cell) && typeof cell === 'object' && Array.isArray(cell.paragraphs)) return cell.paragraphs;
			return [cell];
		}
		// A cell's blocks: paragraphs, lists and images, an image no wider than
		// the cell. Word needs a cell to end in a paragraph, which each of
		// these does.
		function cellBlocks(blocks, width) {
			return blocks.map(block => {
				if (block.type === 'paragraph') return paragraph(block);
				if (block.type === 'list') return list(block, 0, []).join('');
				if (block.type === 'image') return para(image(block, Math.max(0, textWidth - width + CELL_MARGINS)), map.normal);
				throw new Error(`Unknown report block type: ${block.type}`);
			}).join('');
		}
		// A row keeps to one page unless a cell holds several blocks, which
		// together can be taller than a page.
		const splits = row => row.some(cell => cell && Array.isArray(cell.blocks) && cell.blocks.length > 1);
		function table(block) {
			const style = tableStyle();
			const columns = Math.max((block.header || []).length, ...(block.rows || []).map(row => row.length), 1);
			const given = Array.isArray(block.widths) && block.widths.length === columns ? block.widths : Array(columns).fill(100 / columns);
			const total = given.reduce((sum, value) => sum + Number(value || 0), 0) || 100;
			const widths = given.map(p => Math.round(textWidth * Number(p || 0) / total));
			const headerBold = !reading && !style.firstRow;
			const criteria = block.role === 'criteria';
			const cell = (content, width, bold, header) => {
				const own = content && Array.isArray(content.blocks);
				const cellStyle = reading ? (criteria ? 'Criteria' : 'Results') + (header ? 'Header' : 'Body') : null;
				// The bar is the cell's own edge: a paragraph edge reaches past the
				// cell, where some word processors cut it off.
				const bar = reading && !header && content?.outcome === 'fail' ? `<w:tcBorders>${rule('left', 18, 'auto')}</w:tcBorders>` : '';
				const direct = reading ? bar + NO_SHADING + '<w:vAlign w:val="top"/>' : '';
				const paragraphs = (own ? cellBlocks(content.blocks, width) : cellParagraphs(content).map((p, index) => {
					let extra = '';
					if (reading && !header) {
						if (index > 0 && content.outcome) extra = '<w:spacing w:before="60"/>';
					}
					return para(runs(p, { bold }), cellStyle, extra);
				}).join('')) || '<w:p/>';
				return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${direct}</w:tcPr>${paragraphs}</w:tc>`;
			};
			const rule = (side, size, colour) => `<w:${side} w:val="single" w:sz="${size}" w:color="${colour}"/>`;
			const header = block.header && block.header.length
				? `<w:tr>${reading ? `<w:tblPrEx><w:tblBorders>${rule('bottom', 12, 'auto')}</w:tblBorders></w:tblPrEx>` : ''}<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${widths.map((w, i) => cell(block.header[i] == null ? '' : block.header[i], w, headerBold, true)).join('')}</w:tr>`
				: '';
			const rows = (block.rows || []).map(row => `<w:tr>${!reading && splits(row) ? '' : '<w:trPr><w:cantSplit/></w:trPr>'}${widths.map((w, i) => cell(row[i] == null ? '' : row[i], w)).join('')}</w:tr>`).join('');
			const look = `<w:tblLook w:val="0${reading ? '6' : '4'}${header ? '20' : '00'}" w:firstRow="${header ? 1 : 0}" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="${reading ? 1 : 0}" w:noVBand="1"/>`;
			const caption = block.caption ? `<w:tblCaption w:val="${esc(block.caption)}"/>` : '';
			const description = block.description ? `<w:tblDescription w:val="${esc(block.description)}"/>` : '';
			const margin = (side, value) => `<w:${side} w:w="${value}" w:type="dxa"/>`;
			const layout = reading ? `<w:tblBorders>${rule('top', 6, 'auto')}${rule('bottom', 8, 'auto')}${rule('insideH', 4, GREY_RULE)}</w:tblBorders>${NO_SHADING}<w:tblLayout w:type="fixed"/><w:tblCellMar>${margin('top', criteria ? 100 : 120)}${margin('left', 120)}${margin('bottom', criteria ? 100 : 120)}${margin('right', 120)}</w:tblCellMar>` : '';
			return `<w:tbl><w:tblPr><w:tblStyle w:val="${esc(style.id)}"/><w:tblW w:w="5000" w:type="pct"/>${layout}${look}${caption}${description}</w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${header}${rows}</w:tbl>`;
		}

		const parts = [];
		const blocks = (model.body || []).filter(Boolean);
		const bookmarks = new Map();
		if (reading) {
			let id = Math.max(0, ...Array.from(documentDoc.getElementsByTagNameNS(W, 'bookmarkStart'), mark => Number(mark.getAttributeNS(W, 'id')) || 0));
			blocks.forEach(block => {
				if (block.type !== 'heading' || ![2, 3].includes(block.level)) return;
				id += 1;
				bookmarks.set(block, { id, name: `_TocFettle${id}` });
			});
		}
		function contents() {
			if (!bookmarks.size) return '';
			const instruction = '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
				+ '<w:r><w:instrText xml:space="preserve"> TOC \\t "Heading 2,1,Heading 2 compact,1,Heading 3,2,Heading 3 compact,2" \\h \\n </w:instrText></w:r>'
				+ '<w:r><w:fldChar w:fldCharType="separate"/></w:r>';
			const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
			const entries = Array.from(bookmarks).map(([heading, bookmark], index, headings) => {
				const label = normaliseRuns(heading.runs || heading.text).map(run => run.text).join('');
				const link = `<w:hyperlink w:anchor="${bookmark.name}" w:history="1"><w:r><w:rPr><w:rStyle w:val="${esc(map.hyperlink)}"/></w:rPr>${textXml(label)}</w:r></w:hyperlink>`;
				const indent = heading.level === 3 && /^\d+\. /.test(label) ? '<w:ind w:left="1060" w:hanging="680"/>' : '';
				const keep = headings[index + 1]?.[0].level > heading.level ? KEEP_NEXT : '';
				return para((index === 0 ? instruction : '') + link + (index === bookmarks.size - 1 ? end : ''), `TOC${heading.level - 1}`, keep + indent);
			});
			return para(runs(model.contentsTitle), 'TOCHeading', parts.length ? '<w:pageBreakBefore/>' : '') + entries.join('');
		}
		blocks.forEach((block, position) => {
			if (block.type === 'heading') {
				const level = Math.min(6, Math.max(1, Number(block.level) || 1));
				const style = reading && block.compact ? `Heading${level}Compact` : map.heading[level];
				const mark = bookmarks.get(block);
				const label = runs(block.runs || block.text);
				const bookmarked = mark ? `<w:bookmarkStart w:id="${mark.id}" w:name="${mark.name}"/>${label}<w:bookmarkEnd w:id="${mark.id}"/>` : label;
				const pageBreak = block.pageBreakBefore && parts.length ? '<w:pageBreakBefore/>' : '';
				const divider = reading && block.divider ? readingBorder('top', 6, 12, GREY_RULE) : '';
				const keep = reading ? KEEP_NEXT + KEEP_LINES : '';
				parts.push(para(bookmarked, style, keep + pageBreak + divider));
			} else if (block.type === 'contents' && reading) {
				parts.push(contents());
			} else if (block.type === 'paragraph') {
				parts.push(paragraph(block));
			} else if (block.type === 'list') {
				parts.push(...list(block, 0, []));
			} else if (block.type === 'image') {
				const caption = block.wordCaption || block.caption || block.alt;
				parts.push(para(image(block, 0), reading ? 'Picture' : map.normal, caption ? KEEP_NEXT : ''));
				if (caption) parts.push(numberedCaption('Figure', caption));
			} else if (block.type === 'table') {
				if (block.caption) parts.push(numberedCaption('Table', block.caption, KEEP_NEXT));
				parts.push(table(block));
				// Word merges two adjacent tables, and the body may end at
				// another table or the section properties, so a table that is
				// not followed by a paragraph-shaped block gets an empty one.
				const next = blocks[position + 1];
				if (!next || next.type === 'table') parts.push(para('', map.normal));
			} else {
				throw new Error(`Unknown report block type: ${block.type}`);
			}
		});
		const bodyXml = parts.join('');

		// Everything the body rendering changed goes back into the package
		// before docxtemplater reads it.
		pkg.set(stylesPath, xml.serialise(stylesDoc));
		pkg.set(numberingPath, xml.serialise(numberingDoc));
		pkg.flush();

		// ---- fields everywhere (body, headers, footers) through docxtemplater ----
		const missing = [];
		let doc;
		try {
			doc = new libs.Docxtemplater(zip, {
				delimiters: { start: '{{', end: '}}' },
				paragraphLoop: true,
				linebreaks: true,
				// The writer reports a field problem in its own words; the
				// library's console dump would only repeat it.
				errorLogging: false,
				// docxtpl's "{{r name }}" rich-text form names the same field.
				parser(tag) {
					const name = String(tag).trim().replace(/^r\s+/, '').trim();
					return {
						get(scope) {
							if (name === '.') return scope;
							return scope == null ? undefined : scope[name];
						},
					};
				},
				nullGetter(part) {
					if (!part.module) missing.push(String(part.value).trim());
					return '';
				},
			});
			doc.render(Object.assign({}, model.fields || {}, { body: anchor.kind === 'text' ? bodyXml : '' }));
		} catch (error) {
			const details = error && error.properties && Array.isArray(error.properties.errors)
				? error.properties.errors.map(e => (e.properties && (e.properties.explanation || e.properties.id)) || e.message).join('; ')
				: String(error && error.message || error);
			throw new Error(format(COPY.fieldErrors, { details }));
		}
		if (missing.length) log.push('fields with no value: ' + Array.from(new Set(missing)).join(', '));

		// ---- the content-control anchor ----
		if (anchor.kind === 'content-control') {
			const outDoc = xml.parse(pkg.text(docPath));
			const control = Array.from(outDoc.getElementsByTagNameNS(W, 'sdt'))
				.find(s => wval(element(element(s, 'sdtPr'), 'tag')) === BODY_TAG);
			const fragment = xml.parse(`<w:root ${Object.entries(ROOT_NS).map(([p, u]) => `xmlns:${p}="${u}"`).join(' ')}>${bodyXml}</w:root>`);
			Array.from(fragment.documentElement.childNodes).forEach(node => {
				control.parentNode.insertBefore(outDoc.importNode(node, true), control);
			});
			control.parentNode.removeChild(control);
			pkg.set(docPath, xml.serialise(outDoc));
		}
		log.push('body anchor: ' + (anchor.kind === 'text' ? 'paragraph {{@body}}' : 'content control auditpad:body'));

		// ---- content controls the template names its own fields with ----
		const filledControls = [];
		const controlValues = model.controls || {};
		if (Object.keys(controlValues).length) {
			fieldParts(pkg).forEach(part => {
				const partDoc = xml.parse(pkg.text(part));
				let changed = false;
				fieldControls(partDoc).forEach(control => {
					const key = [control.tag, control.alias].find(name => name && Object.prototype.hasOwnProperty.call(controlValues, name));
					if (!key) return;
					fillControl(partDoc, control.node, controlValues[key], xml);
					filledControls.push(key);
					changed = true;
				});
				if (changed) pkg.set(part, xml.serialise(partDoc));
			});
			if (filledControls.length) log.push('content controls filled: ' + Array.from(new Set(filledControls)).join(', '));
		}

		// ---- language ----
		if (model.language) {
			const styles = xml.parse(pkg.text(stylesPath));
			const rootEl = styles.documentElement;
			let defaults = element(rootEl, 'docDefaults');
			if (!defaults) { defaults = styles.createElementNS(W, 'w:docDefaults'); rootEl.insertBefore(defaults, rootEl.firstChild); }
			let rPrDefault = element(defaults, 'rPrDefault');
			if (!rPrDefault) { rPrDefault = styles.createElementNS(W, 'w:rPrDefault'); defaults.insertBefore(rPrDefault, defaults.firstChild); }
			let rPr = element(rPrDefault, 'rPr');
			if (!rPr) { rPr = styles.createElementNS(W, 'w:rPr'); rPrDefault.appendChild(rPr); }
			let lang = element(rPr, 'lang');
			if (!lang) {
				lang = styles.createElementNS(W, 'w:lang');
				rPr.insertBefore(lang, element(rPr, 'eastAsianLayout') || element(rPr, 'specVanish') || element(rPr, 'oMath') || null);
			}
			const before = lang.getAttributeNS(W, 'val');
			lang.setAttributeNS(W, 'w:val', model.language);
			log.push(`document language: ${before || '(none)'} -> ${model.language}`);
			pkg.set(stylesPath, xml.serialise(styles));
		}

		// ---- core properties, rebuilt rather than inherited ----
		const core = Object.assign({}, model.core || {});
		if (model.title && !core.title) core.title = model.title;
		if (model.language && !core.language) core.language = model.language;
		const rootRels = xml.parse(pkg.text('_rels/.rels'));
		const coreRel = Array.from(rootRels.getElementsByTagNameNS(PKG_REL, 'Relationship')).find(r => r.getAttribute('Type') === REL.core);
		let corePath = coreRel ? coreRel.getAttribute('Target').replace(/^\//, '') : null;
		if (!corePath) {
			corePath = 'docProps/core.xml';
			const el = rootRels.createElementNS(PKG_REL, 'Relationship');
			el.setAttribute('Id', 'rIdFcore');
			el.setAttribute('Type', REL.core);
			el.setAttribute('Target', corePath);
			rootRels.documentElement.appendChild(el);
			pkg.set('_rels/.rels', xml.serialise(rootRels));
		}
		pkg.ensureOverride('/' + corePath, CONTENT_TYPE.core);
		const iso = value => (value ? `${String(value).slice(0, 10)}T00:00:00Z` : '');
		const coreFields = [
			['dc:title', core.title],
			['dc:subject', core.subject],
			['dc:creator', core.author],
			['cp:keywords', core.keywords],
			['cp:lastModifiedBy', core.lastModifiedBy],
			['cp:revision', core.revision != null ? String(core.revision) : ''],
			['cp:category', core.category],
			['dc:language', core.language],
		].filter(([, value]) => value != null && String(value) !== '');
		const coreDates = [['dcterms:created', iso(core.created)], ['dcterms:modified', iso(core.modified)]].filter(([, value]) => value);
		pkg.set(corePath, `${XML_DECL}<cp:coreProperties xmlns:cp="${CP}" xmlns:dc="${DC}" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
			+ coreFields.map(([tag, value]) => `<${tag}>${esc(Array.from(String(value)).slice(0, 255).join(''))}</${tag}>`).join('')
			+ coreDates.map(([tag, value]) => `<${tag} xsi:type="dcterms:W3CDTF">${value}</${tag}>`).join('')
			+ '</cp:coreProperties>');
		pkg.finish();

		// docxtemplater can add bare folder entries; the template had none, so
		// the output has none. A fixed entry date keeps repeat runs identical.
		Object.keys(zip.files).forEach(name => {
			if (name.endsWith('/') && !templateEntries.has(name)) delete zip.files[name];
		});
		const stamp = core.modified ? new Date(iso(core.modified)) : null;
		if (stamp && !Number.isNaN(stamp.getTime())) {
			Object.values(zip.files).forEach(file => {
				file.date = stamp;
				if (file.options) file.options.date = stamp;
			});
		}
		const bytes = zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
		return {
			bytes,
			log,
			anchor: anchor.kind,
			images,
			missingFields: Array.from(new Set(missing)),
			styles: {
				heading: map.heading,
				normal: map.normal,
				hyperlink: map.hyperlink,
				listParagraph: map.listParagraph,
				table: tableStyleChoice ? tableStyleChoice.id : null,
				lists: Object.fromEntries(Object.entries(lists).map(([kind, plan]) => [kind, plan.mode])),
			},
			textWidthTwips: textWidth,
		};
	}

	/* A template whose body is one {{@body}} paragraph, built from any
	   template: its styles, numbering, headers, footers and the final
	   section's page layout stay; its body content goes. */
	function bodyOnlyTemplate(templateBytes, options) {
		const libs = libraries(options);
		const xml = xmlTools(libs);
		const pkg = openPackage(templateBytes, libs, xml);
		const zip = pkg.zip;
		refuseStrict(pkg);
		const doc = xml.parse(pkg.text(pkg.main));
		const body = element(doc.documentElement, 'body');
		const sectPr = element(body, 'sectPr');
		Array.from(body.childNodes).forEach(node => { if (node !== sectPr) body.removeChild(node); });
		const anchorXml = `<w:p xmlns:w="${W}"><w:r><w:t>${TEXT_ANCHOR}</w:t></w:r></w:p>`;
		body.insertBefore(doc.importNode(xml.parse(anchorXml).documentElement, true), sectPr);
		pkg.set(pkg.main, xml.serialise(doc));
		pkg.finish();
		return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
	}

	/* Field names a template uses in its main document, in docxtpl and
	   docxtemplater spelling alike. */
	function templateFieldNames(templateBytes, options) {
		const libs = libraries(options);
		const pkg = openPackage(templateBytes, libs, xmlTools(libs));
		refuseStrict(pkg);
		const visible = (pkg.text(pkg.main) || '').replace(/<[^>]+>/g, '');
		return Array.from(new Set(Array.from(visible.matchAll(/\{\{\s*(?:r\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)).map(m => m[1])));
	}

	/* The main document's top-level paragraphs, in order, as
	   { style, text, list, ilvl }: style is the paragraph style's name in
	   lower case ("heading 2", "list paragraph"), text is the paragraph's
	   visible text with tabs and breaks, and list says whether the
	   paragraph is numbered, directly or through its style. */
	function readSkeleton(templateBytes, options) {
		const libs = libraries(options);
		const xml = xmlTools(libs);
		const pkg = openPackage(templateBytes, libs, xml);
		refuseStrict(pkg);
		const doc = xml.parse(pkg.text(pkg.main));
		const stylesPath = pkg.relTarget(pkg.main, REL.styles);
		const st = readStyles(stylesPath && pkg.text(stylesPath) ? xml.parse(pkg.text(stylesPath)) : xml.parse(`<w:styles xmlns:w="${W}"/>`));
		const fallback = st.defaultOf('paragraph');
		const body = element(doc.documentElement, 'body');
		const out = [];
		Array.from(body ? body.childNodes : []).forEach(node => {
			if (node.nodeType !== 1 || node.namespaceURI !== W || node.localName !== 'p') return;
			const pPr = element(node, 'pPr');
			const styleId = wval(element(pPr, 'pStyle'));
			const style = (styleId && st.styles[styleId]) || fallback;
			const numPr = element(pPr, 'numPr');
			const directNum = numPr ? wval(element(numPr, 'numId')) : null;
			const styleNum = style ? st.numIdOf(style.id) : null;
			const numId = directNum != null ? directNum : styleNum;
			let text = '';
			(function walk(el) {
				Array.from(el.childNodes).forEach(child => {
					if (child.nodeType !== 1) return;
					if (child.namespaceURI === W && child.localName === 't') text += child.textContent;
					else if (child.namespaceURI === W && child.localName === 'tab') text += '\t';
					else if (child.namespaceURI === W && (child.localName === 'br' || child.localName === 'cr')) text += '\n';
					else if (!(child.namespaceURI === W && (child.localName === 'pPr' || child.localName === 'rPr'))) walk(child);
				});
			}(node));
			out.push({
				style: style ? style.name : 'normal',
				text,
				list: !!numId && numId !== '0',
				ilvl: numPr ? Number(wval(element(numPr, 'ilvl')) || 0) : 0,
			});
		});
		return out;
	}

	// A reader gives up on a document past this many parts, or with a
	// paragraph past this many characters, rather than hold the page up. A
	// report format's text parts hold no more than that either.
	const MAX_OUTLINE_NODES = 20000;
	const MAX_PARAGRAPH = 20000;

	/* The main document as the parts a reader sees, in order and with what
	   each holds, for working out a report format from it:

	     { kind: 'heading', level, pieces, numbered, newPage }
	     { kind: 'paragraph', pieces, style, bold }
	     { kind: 'list', ordered, items: [{ pieces, level }] }
	     { kind: 'table', header, rows: [[ nodes ]] }
	     { kind: 'image', alt }

	   A piece is { text } or, for a content control, { field, text, empty }:
	   its tag or title, the text it shows, and whether that text is still its
	   prompt. A heading's level comes from its style, the styles that one is
	   based on, or its outline level; `numbered` says Word numbers it, so the
	   number is in no text. Several spaces in a row come out as one. `header` says whether the table's first row is
	   marked as its header or is all bold. A merged cell that continues the
	   one above holds nothing. Contents lists, hidden text, deleted text and
	   the second copy Word keeps of a text box are left out.

	   `language` is the language tag of the document's default text, or ''.
	   `places` gives, for each node, the number of the paragraph that holds
	   it among all the main document's paragraphs, or null for a table:
	   where frameTemplate starts the report body. */
	function readOutline(documentBytes, options) {
		const libs = libraries(options);
		const xml = xmlTools(libs);
		const pkg = openPackage(documentBytes, libs, xml);
		refuseStrict(pkg);
		const doc = xml.parse(pkg.text(pkg.main));
		const mainBody = element(doc.documentElement, 'body');
		const paragraphNumbers = new Map(Array.from(mainBody.getElementsByTagNameNS(W, 'p')).map((p, index) => [p, index]));
		const places = [];
		const partOf = (rel, root) => {
			const path = pkg.relTarget(pkg.main, rel);
			return xml.parse((path && pkg.text(path)) || `<w:${root} xmlns:w="${W}"/>`);
		};
		const stylesDoc = partOf(REL.styles, 'styles');
		const st = readStyles(stylesDoc);
		const numbering = readNumbering(partOf(REL.numbering, 'numbering'), st);
		const fallback = st.defaultOf('paragraph');
		const isW = (node, local) => node.nodeType === 1 && node.namespaceURI === W && (!local || node.localName === local);
		const on = el => !!el && !['0', 'false', 'off'].includes(String(wval(el) ?? 'true').toLowerCase());
		const chain = style => {
			const out = [];
			for (let s = style; s && !out.includes(s) && out.length < 20; s = st.styles[s.basedOn]) out.push(s);
			return out;
		};
		const namedLevel = s => Number((/^heading ([1-9])$/.exec(s.name) || [])[1] || 0);
		let count = 0;
		const counted = () => {
			count += 1;
			if (count > MAX_OUTLINE_NODES) throw new Error(COPY.tooLong);
		};

		// A paragraph's numbering: its own where it has one, else its style's.
		// Numbering 0 is Word's way of switching a style's off.
		function numberingOf(pPr, style) {
			const numPr = element(pPr, 'numPr');
			const direct = numPr ? wval(element(numPr, 'numId')) : null;
			const numId = direct != null ? direct : (style ? st.numIdOf(style.id) : null);
			if (!numId || numId === '0') return null;
			const level = Number((numPr && wval(element(numPr, 'ilvl'))) || 0);
			const definition = numbering.definition(numId);
			const fmt = definition && definition.levels[level] ? definition.levels[level].fmt : 'bullet';
			return fmt === 'none' ? null : { level, ordered: fmt !== 'bullet' };
		}
		function headingLevel(pPr, style) {
			const direct = element(pPr, 'outlineLvl');
			if (direct) return Number(wval(direct)) < 9 ? Number(wval(direct)) + 1 : 0;
			const found = chain(style).map(s => namedLevel(s) || (s.outlineLevel != null && s.outlineLevel < 9 ? s.outlineLevel + 1 : 0)).find(Boolean);
			return found || 0;
		}
		const controlName = sdt => {
			const pr = element(sdt, 'sdtPr');
			return { gallery: !!(element(pr, 'docPartObj') || element(pr, 'docPartList')), name: wval(element(pr, 'tag')) || wval(element(pr, 'alias')) || '', empty: !!element(pr, 'showingPlcHdr') };
		};

		// What a paragraph says, with its pictures and text boxes beside it.
		function readRuns(p, outerField) {
			const pieces = [];
			const before = [];
			const after = [];
			let bold = true;
			let breaksPage = false;
			const add = (text, field) => {
				const last = pieces[pieces.length - 1];
				if (last && last.control === field) last.text += text;
				else pieces.push({ text, control: field });
			};
			(function walk(node, field) {
				Array.from(node.childNodes).forEach(child => {
					if (child.nodeType !== 1 || child.localName === 'Fallback') return;
					if (isW(child, 'pPr') || isW(child, 'rPr') || isW(child, 'sdtPr')) return;
					if (isW(child, 'r') && on(element(element(child, 'rPr'), 'vanish'))) return;
					if (isW(child, 'sdt')) {
						const control = controlName(child);
						walk(child, control.name || control.empty ? control : field);
					} else if (isW(child, 't')) {
						add(child.textContent, field);
						if (child.textContent.trim() && !on(element(element(child.parentNode, 'rPr'), 'b'))) bold = false;
					} else if (isW(child, 'tab')) add('\t', field);
					else if (isW(child, 'noBreakHyphen')) add('‑', field);
					else if (isW(child, 'br') && child.getAttributeNS(W, 'type') === 'page') breaksPage = true;
					else if (isW(child, 'br') || isW(child, 'cr')) add('\n', field);
					else if (isW(child, 'txbxContent')) after.push(...readBlocks(child));
					else if (child.localName === 'blip' || child.localName === 'imagedata') {
						let holder = child;
						while (holder && holder !== p && !isW(holder, 'drawing') && !isW(holder, 'pict')) holder = holder.parentNode;
						const about = holder ? Array.from(holder.getElementsByTagName('*')).find(el => el.localName === 'docPr' || el.localName === 'shape') : null;
						const alt = about ? about.getAttribute('descr') || about.getAttribute('alt') || '' : '';
						(pieces.some(piece => piece.text.trim()) ? after : before).push({ kind: 'image', alt });
					} else walk(child, field);
				});
			}(p, outerField || null));
			pieces.forEach(piece => { piece.text = piece.text.replace(/\s{2,}/g, gap => (gap.includes('\n') ? '\n' : ' ')); });
			if (pieces.reduce((total, piece) => total + piece.text.length, 0) > MAX_PARAGRAPH) throw new Error(COPY.tooLong);
			return {
				pieces: pieces.filter(piece => piece.text).map(piece => (piece.control
					? { field: piece.control.name, text: piece.text, empty: piece.control.empty }
					: { text: piece.text })),
				bold: bold && pieces.some(piece => piece.text.trim()),
				before,
				after,
				breaksPage,
			};
		}

		function readTable(tbl) {
			const rows = [];
			let marked = false;
			const rowsIn = node => [].concat(...elements(node).map(child => (isW(child, 'tr') ? [child] : isW(child, 'sdt') || isW(child, 'sdtContent') ? rowsIn(child) : [])));
			const cellsIn = node => [].concat(...elements(node).map(child => (isW(child, 'tc') ? [child] : isW(child, 'sdt') || isW(child, 'sdtContent') ? cellsIn(child) : [])));
			rowsIn(tbl).forEach((tr, index) => {
				if (!index) marked = on(element(element(tr, 'trPr'), 'tblHeader'));
				const row = [];
				cellsIn(tr).forEach(tc => {
					const tcPr = element(tc, 'tcPr');
					const merge = element(tcPr, 'vMerge');
					row.push(merge && wval(merge) !== 'restart' ? [] : readBlocks(tc));
					for (let span = Math.min(64, Number(wval(element(tcPr, 'gridSpan')) || 1)); span > 1; span--) row.push([]);
				});
				counted();
				rows.push(row);
			});
			const allBold = rows.length > 1 && rows[0].every(cell => cell.every(node => node.bold || node.kind === 'heading')) && rows[0].some(cell => cell.length);
			return { kind: 'table', header: marked || allBold, rows };
		}

		function readBlocks(container) {
			const out = [];
			let newPage = false;
			let here = null;
			const push = node => {
				counted();
				out.push(node);
				if (container === mainBody) places.push(here);
			};
			(function walk(parent, field) {
				Array.from(parent.childNodes).forEach(node => {
					if (node.nodeType !== 1) return;
					if (isW(node, 'sdt')) {
						const control = controlName(node);
						if (!control.gallery) walk(element(node, 'sdtContent') || node, control.name || control.empty ? control : field);
						return;
					}
					here = isW(node, 'p') ? paragraphNumbers.get(node) : null;
					if (isW(node, 'tbl')) { push(readTable(node)); return; }
					if (!isW(node, 'p')) {
						if (!isW(node, 'sdtPr') && !isW(node, 'tcPr') && !isW(node, 'sectPr') && !isW(node, 'del')) walk(node, field);
						return;
					}
					const pPr = element(node, 'pPr');
					const styleId = wval(element(pPr, 'pStyle'));
					const style = (styleId && st.styles[styleId]) || fallback;
					const styleName = style ? style.name : 'normal';
					if (/^toc( heading| ?\d)/.test(styleName) || styleName === 'table of figures') return;
					const read = readRuns(node, field);
					const section = element(pPr, 'sectPr');
					const ownBreak = on(element(pPr, 'pageBreakBefore'));
					if (read.breaksPage) newPage = true;
					read.before.forEach(push);
					const text = read.pieces.map(piece => piece.text).join('').trim();
					if (text) {
						const level = headingLevel(pPr, style);
						const number = numberingOf(pPr, style);
						const last = out[out.length - 1];
						if (level) push({ kind: 'heading', level, pieces: read.pieces, numbered: !!(number && number.ordered), newPage: newPage || ownBreak });
						else if (number) {
							const item = { pieces: read.pieces, level: number.level };
							if (last && last.kind === 'list' && (number.level || last.ordered === number.ordered)) { counted(); last.items.push(item); }
							else push({ kind: 'list', ordered: number.ordered, items: [item] });
						} else push({ kind: 'paragraph', pieces: read.pieces, style: styleName, bold: read.bold });
						newPage = false;
					}
					read.after.forEach(push);
					if (section) newPage = wval(element(section, 'type')) !== 'continuous';
				});
			}(container, null));
			return out;
		}

		const defaults = element(element(element(stylesDoc.documentElement, 'docDefaults'), 'rPrDefault'), 'rPr');
		return { nodes: readBlocks(mainBody), places, language: wval(element(defaults, 'lang')) || '' };
	}

	/* What a template offers the report, without changing it: whether it is
	   a Word document at all, where its body anchors are, the fields and
	   named content controls it holds, its top-level paragraphs (the places
	   a report body could go), and the styles and numbering the report
	   would use, and whether it names an attached template, which the
	   report leaves out. Throws only for a package that is not a Word
	   document, is saved as Strict Open XML, carries macros or links to
	   content outside the file; everything else is reported for the
	   template checker to judge. */
	function inspect(templateBytes, options) {
		const libs = libraries(options);
		const xml = xmlTools(libs);
		let documentDoc;
		const pkg = openPackage(templateBytes, libs, xml);
		refuseStrict(pkg);
		try {
			const main = pkg.text(pkg.main);
			if (!main) throw new Error('it has no main document part');
			documentDoc = xml.parse(main);
		} catch (error) {
			throw new Error(format(COPY.templateUnreadable, { error: error && error.message || error }));
		}
		const kind = normaliseMainType(pkg);
		const links = outsideLinks(pkg);
		if (links.linked) throw new Error(COPY.linkedContent);
		const body = element(documentDoc.documentElement, 'body');
		const textAnchors = Array.from(documentDoc.getElementsByTagNameNS(W, 'p')).filter(p => paragraphText(p).includes(TEXT_ANCHOR));
		const controlAnchors = Array.from(documentDoc.getElementsByTagNameNS(W, 'sdt'))
			.filter(sdt => wval(element(element(sdt, 'sdtPr'), 'tag')) === BODY_TAG);
		let anchorProblem = null;
		try {
			if (textAnchors.length + controlAnchors.length) findAnchor(documentDoc);
		} catch (error) {
			anchorProblem = error.message;
		}

		// Fields, in docxtpl and docxtemplater spelling, across the parts
		// docxtemplater fills; and whether docxtemplater can read them.
		const fields = [];
		const controls = [];
		fieldParts(pkg).forEach(part => {
			const partDoc = xml.parse(pkg.text(part));
			const visible = Array.from(partDoc.getElementsByTagNameNS(W, 'p')).map(paragraphText).join('\n');
			for (const m of visible.matchAll(/\{\{\s*(?:r\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)) {
				if (!fields.includes(m[1])) fields.push(m[1]);
			}
			fieldControls(partDoc).forEach(c => {
				const name = c.tag || c.alias;
				if (!controls.some(existing => existing.name === name)) controls.push({ name, tag: c.tag, alias: c.alias, text: c.text.trim() });
			});
		});
		let fieldProblem = null;
		try {
			// Constructing compiles every part's fields, which is where a
			// malformed one is found.
			// eslint-disable-next-line no-new
			new libs.Docxtemplater(new libs.PizZip(templateBytes), {
				delimiters: { start: '{{', end: '}}' },
				paragraphLoop: true,
				errorLogging: false,
				parser: () => ({ get: () => '' }),
			});
		} catch (error) {
			fieldProblem = error && error.properties && Array.isArray(error.properties.errors)
				? error.properties.errors.map(e => (e.properties && (e.properties.explanation || e.properties.id)) || e.message).join('; ')
				: String(error && error.message || error);
		}

		const stylesPath = pkg.relTarget(pkg.main, REL.styles);
		const stylesText = stylesPath ? pkg.text(stylesPath) : null;
		const st = readStyles(xml.parse(stylesText || `<w:styles xmlns:w="${W}"/>`));

		// The top-level paragraphs, numbered as they stand in the body, each
		// with its paragraph style's name in lower case.
		const paragraphDefault = st.defaultOf('paragraph');
		const paragraphs = elements(body, 'p').map((node, index) => {
			const styleId = wval(element(element(node, 'pPr'), 'pStyle'));
			const style = (styleId && st.styles[styleId]) || paragraphDefault;
			return {
				index,
				text: paragraphText(node),
				style: style ? style.name : 'normal',
				endsSection: !!element(element(node, 'pPr'), 'sectPr'),
			};
		});
		const numberingPath = pkg.relTarget(pkg.main, REL.numbering);
		const numberingText = numberingPath ? pkg.text(numberingPath) : null;
		const numbering = readNumbering(xml.parse(numberingText || `<w:numbering xmlns:w="${W}"/>`), st);
		const usableList = word => {
			const style = st.byName('paragraph', word);
			const id = style ? st.numIdOf(style.id) : null;
			return !!(id && id !== '0' && numbering.nums[id] != null && numbering.nums[id] !== '');
		};
		const normal = st.defaultOf('paragraph') || st.byName('paragraph', 'normal');
		const table = chooseTableStyle(st, options && options.tableStyle);
		const headings = {};
		HEADING_LEVELS.forEach(level => { headings[level] = !!st.byName('paragraph', 'heading ' + level); });
		return {
			kind,
			attachedTemplate: links.attached.length > 0,
			anchors: {
				count: textAnchors.length + controlAnchors.length,
				kind: textAnchors.length ? 'text' : (controlAnchors.length ? 'content-control' : null),
				problem: anchorProblem,
			},
			fields,
			fieldProblem,
			controls,
			paragraphs,
			styles: {
				hasStylesPart: !!stylesText,
				normal: normal ? normal.name : null,
				normalColour: normal ? st.colourOf(normal.id) : null,
				headings,
				hyperlink: !!st.byName('character', 'hyperlink'),
				bulletList: usableList('list bullet'),
				numberList: usableList('list number'),
				table: table ? { name: table.name, firstRow: table.firstRow, headerColour: table.firstRowColour, headerFill: table.firstRowFill } : null,
			},
		};
	}

	/* A copy of the template with a {{@body}} paragraph where the report
	   body goes: at the end of the document, or in place of one of its
	   top-level paragraphs, numbered as inspect numbers them. A paragraph
	   that ends a section keeps its section break and loses only its text. */
	function placeBody(templateBytes, placement, options) {
		const libs = libraries(options);
		const xml = xmlTools(libs);
		const pkg = openPackage(templateBytes, libs, xml);
		const zip = pkg.zip;
		refuseStrict(pkg);
		const doc = xml.parse(pkg.text(pkg.main));
		const body = element(doc.documentElement, 'body');
		const anchorEl = doc.importNode(xml.parse(`<w:p xmlns:w="${W}"><w:r><w:t>${TEXT_ANCHOR}</w:t></w:r></w:p>`).documentElement, true);
		if (!placement || placement.mode !== 'replace') {
			body.insertBefore(anchorEl, element(body, 'sectPr'));
		} else {
			const target = elements(body, 'p')[Number(placement.paragraph)];
			if (!target) throw new Error(COPY.placementMissing);
			body.insertBefore(anchorEl, target);
			if (element(element(target, 'pPr'), 'sectPr')) {
				Array.from(target.childNodes).forEach(child => {
					if (!(child.namespaceURI === W && child.localName === 'pPr')) target.removeChild(child);
				});
			} else {
				body.removeChild(target);
			}
		}
		pkg.set(pkg.main, xml.serialise(doc));
		pkg.finish();
		return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
	}

	const REL_NAMES = /\/(?:image|hyperlink|chart|oleObject|package|header|footer|diagram\w+)$/;

	/* Drops the main document's links to pictures, headers and the like that
	   its text no longer uses, and the parts nothing else links to. */
	function dropUnused(pkg, doc) {
		const used = new Set();
		Array.from(doc.getElementsByTagName('*')).forEach(el => Array.from(el.attributes).forEach(a => { if (a.namespaceURI && /relationships$/.test(a.namespaceURI)) used.add(a.value); }));
		const unused = Array.from(pkg.rels(pkg.main).getElementsByTagNameNS(PKG_REL, 'Relationship')).filter(rel => REL_NAMES.test(rel.getAttribute('Type')) && !used.has(rel.getAttribute('Id')));
		const gone = [];
		unused.forEach(rel => {
			if (rel.getAttribute('TargetMode') !== 'External') gone.push(pkg.pathOf(pkg.main, rel.getAttribute('Target')));
			rel.parentNode.removeChild(rel);
		});
		const linked = () => new Set([].concat(...Object.keys(pkg.zip.files).filter(name => RELS_PART.test(name) && name !== '_rels/.rels').map(name => {
			const part = name.replace('_rels/', '').replace(/\.rels$/, '');
			return Array.from(pkg.rels(part).getElementsByTagNameNS(PKG_REL, 'Relationship')).filter(rel => rel.getAttribute('TargetMode') !== 'External').map(rel => pkg.pathOf(part, rel.getAttribute('Target')));
		})));
		while (gone.length) {
			const path = gone.pop();
			if (!pkg.zip.file(path) || linked().has(path)) continue;
			Array.from(pkg.rels(path).getElementsByTagNameNS(PKG_REL, 'Relationship')).forEach(rel => { if (rel.getAttribute('TargetMode') !== 'External') gone.push(pkg.pathOf(path, rel.getAttribute('Target'))); });
			const rels = pkg.relsPath(path);
			delete pkg.relsCache[rels];
			pkg.zip.remove(rels);
			pkg.remove(path);
		}
	}

	// The elements in a run that put space into its text.
	const SPACING = { br: '\n', cr: '\n', tab: '\t' };

	/* A copy of a template whose own report text has been drafted into a
	   report format: the cover and anything else above paragraph number
	   `frame.paragraph` (readOutline's `places`) stays, with the styles,
	   headers and footers; everything from there on goes, and a {{@body}}
	   paragraph takes its place in the same section. With no paragraph the
	   body goes at the end. The gaps left in the text that stays, such as
	   "[Project name]", become {{ }} fields: `frame.gapsIn(text, label)`
	   gives { start, end, name } for each, `label` being the text of the
	   table cell before. A template that says where its body goes already
	   comes back as it is. */
	function frameTemplate(templateBytes, frame, options) {
		const libs = libraries(options);
		const xml = xmlTools(libs);
		const pkg = openPackage(templateBytes, libs, xml);
		refuseStrict(pkg);
		const doc = xml.parse(pkg.text(pkg.main));
		const body = element(doc.documentElement, 'body');
		if (paragraphText(body).includes(TEXT_ANCHOR) || Array.from(doc.getElementsByTagNameNS(W, 'sdt')).some(sdt => wval(element(element(sdt, 'sdtPr'), 'tag')) === BODY_TAG)) return templateBytes;

		const all = Array.from(body.getElementsByTagNameNS(W, 'p'));
		const from = frame.paragraph == null ? null : all[frame.paragraph];
		const last = elements(body, 'sectPr').pop() || null;
		if (from) {
			const ending = all.slice(frame.paragraph).map(p => element(element(p, 'pPr'), 'sectPr')).find(Boolean);
			const section = ending ? ending.cloneNode(true) : null;
			for (let node = from, inside = true; node !== body; inside = false) {
				const parent = node.parentNode;
				while (node.nextSibling && node.nextSibling !== last) parent.removeChild(node.nextSibling);
				if (inside || !node.getElementsByTagNameNS(W, 'p').length) parent.removeChild(node);
				node = parent;
			}
			if (section) {
				if (last) body.replaceChild(section, last);
				else body.appendChild(section);
			}
			// A range that began or ended in the text that went.
			[['bookmarkStart', 'bookmarkEnd'], ['commentRangeStart', 'commentRangeEnd'], ['permStart', 'permEnd']].forEach(pair => {
				const found = pair.map(name => Array.from(doc.getElementsByTagNameNS(W, name)));
				const ids = found.map(list => new Set(list.map(el => el.getAttributeNS(W, 'id'))));
				found.forEach((list, side) => list.forEach(el => { if (!ids[1 - side].has(el.getAttributeNS(W, 'id'))) el.parentNode.removeChild(el); }));
			});
			dropUnused(pkg, doc);
		}
		// Word refreshes a contents list marked dirty when it opens the file.
		Array.from(doc.getElementsByTagNameNS(W, 'instrText')).filter(el => /^\s*TOC\b/.test(el.textContent)).forEach(el => {
			const starts = Array.from(doc.getElementsByTagNameNS(W, 'fldChar')).filter(ch => ch.getAttributeNS(W, 'fldCharType') === 'begin' && (ch.compareDocumentPosition ? ch.compareDocumentPosition(el) & 4 : true));
			if (starts.length) starts[starts.length - 1].setAttributeNS(W, 'w:dirty', 'true');
		});

		const fillGaps = partDoc => {
			const named = new Set(fieldControls(partDoc).map(control => control.node));
			Array.from(partDoc.getElementsByTagNameNS(W, 'p')).forEach(p => {
				if (/^toc/i.test(wval(element(element(p, 'pPr'), 'pStyle')) || '')) return;
				let cell = null;
				let held = false;
				for (let node = p; node && node.nodeType === 1; node = node.parentNode) {
					if (node.namespaceURI === W && node.localName === 'tc' && !cell) cell = node;
					if (named.has(node) || (node.localName === 'sdt' && element(element(node, 'sdtPr'), 'dataBinding'))) held = true;
				}
				if (held) return;
				// The paragraph's own text and line breaks, not those of a box
				// anchored in it or of a control Auditpad or Word fills.
				const pieces = Array.from(p.getElementsByTagNameNS(W, '*')).filter(t => {
					if (t.localName !== 't' && !(SPACING[t.localName] && t.parentNode.localName === 'r')) return false;
					for (let node = t.parentNode; node !== p; node = node.parentNode) {
						if (node.localName === 'p' || named.has(node) || (node.localName === 'sdt' && element(element(node, 'sdtPr'), 'dataBinding'))) return false;
					}
					return true;
				});
				let before = cell && cell.previousSibling;
				while (before && !(before.nodeType === 1 && before.localName === 'tc')) before = before.previousSibling;
				const shown = t => (t.localName === 't' ? t.textContent : SPACING[t.localName]);
				frame.gapsIn(pieces.map(shown).join(''), before ? paragraphText(before).trim() : '').slice().reverse().forEach(gap => {
					let at = 0;
					let written = false;
					pieces.forEach(t => {
						const text = shown(t);
						const start = Math.max(0, gap.start - at);
						const end = Math.min(text.length, gap.end - at);
						at += text.length;
						if (start >= end || t.localName !== 't') return;
						t.textContent = text.slice(0, start) + (written ? '' : `{{${gap.name}}}`) + text.slice(end);
						t.setAttribute('xml:space', 'preserve');
						written = true;
						// The field is the text now, not a prompt for it.
						for (let node = t.parentNode; node !== p.parentNode; node = node.parentNode) {
							if (node.localName === 'sdt') Array.from(node.getElementsByTagNameNS(W, 'showingPlcHdr')).forEach(el => el.parentNode.removeChild(el));
							if (node.localName === 'r') {
								const style = element(element(node, 'rPr'), 'rStyle');
								if (style && /placeholder/i.test(wval(style) || '')) style.parentNode.removeChild(style);
							}
						}
					});
				});
			});
		};
		fillGaps(doc);
		fieldParts(pkg).filter(part => part !== pkg.main).forEach(part => {
			const partDoc = xml.parse(pkg.text(part));
			fillGaps(partDoc);
			pkg.set(part, xml.serialise(partDoc));
		});

		body.insertBefore(doc.importNode(xml.parse(`<w:p xmlns:w="${W}"><w:r><w:t>${TEXT_ANCHOR}</w:t></w:r></w:p>`).documentElement, true), elements(body, 'sectPr').pop() || null);
		pkg.set(pkg.main, xml.serialise(doc));
		pkg.finish();
		return pkg.zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
	}

	return Object.freeze({
		render,
		inspect,
		placeBody,
		frameTemplate,
		imageInfo,
		bodyOnlyTemplate,
		templateFieldNames,
		readSkeleton,
		readOutline,
		COPY,
		BODY_TAG,
		TEXT_ANCHOR,
	});
}));
