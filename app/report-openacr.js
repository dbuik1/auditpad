/* Auditpad OpenACR export: the Accessibility Conformance Report as an OpenACR
   document, the YAML format whose fields schema openacr-0.1.0.json defines.

   buildOpenAcr reads the model report-acr.js's buildAcr returns, never the
   audit, so a criterion's level and remarks here always match the ACR's.

     title, product           the ACR's title and product details
     author                   the report's contact; the schema requires an
                              email, so the caller passes one and nothing is
                              invented
     report_date              the ACR's report date, YYYY-MM-DD, or YYYY-MM
                              where the audit records a month
     notes                    the ACR's notes, its paragraphs kept apart
     evaluation_methods_used  the ACR's evaluation methods, one per line
     chapters                 success_criteria_level_a and _aa, one entry
                              per criterion, in the ACR's order, each with
                              one "web" component

   The ACR's level ids are the OpenACR terms. OpenACR allows not-evaluated
   only for Level AAA, so a Level A or AA criterion the ACR could not
   evaluate is listed with no component, and its chapter's notes name it
   with the ACR's reason; a criterion that could not be tested never reads
   as a failure.

   No catalog is named: the WCAG 2.1 catalog has no entry for the criteria
   WCAG 2.2 adds, and none exists for 2.2. No licence is named either, as
   the audit records none.

   toYaml writes the subset of YAML 1.2 the document needs: block maps with
   plain keys, block lists, every string double-quoted on one line with its
   line breaks and control characters escaped, integers and booleans.

   Pure: no DOM, no state. UMD: browser global `FettleOpenAcr`, module in
   Node. Needs no other module; the caller builds the ACR model first. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.FettleOpenAcr = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const CHAPTERS = Object.freeze({ A: 'success_criteria_level_a', AA: 'success_criteria_level_aa' });
	// The terms OpenACR accepts for a Level A or AA criterion.
	const LEVELS = Object.freeze(['supports', 'partially-supports', 'does-not-support', 'not-applicable']);
	const COMPONENT = 'web';

	const COPY = Object.freeze({
		titleFor: (title, product) => (product ? `${title} for ${product}` : title),
		notEvaluated: 'These criteria were not evaluated and have no conformance level:',
		notEvaluatedLine: (name, reason) => (reason ? `${name} – ${reason}` : name),
	});

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const asObject = value => (isObject(value) ? value : {});
	const asList = value => (Array.isArray(value) ? value : []);
	const clean = value => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
	const runsText = runs => clean(asList(runs).map(run => asObject(run).text || '').join(''));

	// An address with one @, something either side and a dot in the domain;
	// enough to catch a name or a typo in the field, not a full RFC 5322 check.
	function isEmail(value) {
		return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(value));
	}

	/* The contact the ACR prints: the audit's first contact with a name or a
	   way of reaching them shown, as report-document.js picks it. An email
	   counts only when the contact's email method is on.
	   Returns { name, email }, each '' when absent. */
	function reportContact(audit) {
		const contacts = asList(asObject(asObject(audit).projectDetails).contacts).filter(isObject);
		for (const contact of contacts) {
			const methods = Array.isArray(contact.methods) ? contact.methods : null;
			const on = kind => methods === null || methods.includes(kind);
			const name = clean(contact.name);
			const email = on('email') ? clean(contact.email) : '';
			if (name || email || (on('phone') && clean(contact.phone)) || (on('post') && clean(contact.other))) {
				return { name, email };
			}
		}
		return { name: '', email: '' };
	}

	function detailOf(acr, key) {
		return asList(acr.details).find(detail => isObject(detail) && detail.key === key) || null;
	}

	function detailParagraphs(acr, key) {
		const detail = detailOf(acr, key);
		return detail ? asList(detail.paragraphs || detail.items).map(runsText).filter(Boolean) : [];
	}

	/* The OpenACR document for an ACR model, as a plain object in the
	   schema's key order.
	     details.email    the author's email; required
	     details.name     the author's name, when known
	   Throws when the email is missing or not an address, so no file is
	   written without one. */
	function buildDocument(acrModel, details) {
		const acr = asObject(acrModel);
		const opts = asObject(details);
		const email = clean(opts.email);
		if (!isEmail(email)) throw new Error('An OpenACR document needs the author\'s email address');

		const productName = clean(acr.productName);
		const product = { name: productName };
		const version = detailParagraphs(acr, 'productVersion')[0];
		if (version) product.version = version;
		const description = detailParagraphs(acr, 'description');
		if (description.length) product.description = description.join('\n');

		const author = {};
		if (clean(opts.name)) author.name = clean(opts.name);
		author.email = email;

		const doc = { title: COPY.titleFor(clean(acr.title), productName), product, author };
		if (clean(acr.reportDate)) doc.report_date = clean(acr.reportDate);
		const notes = detailParagraphs(acr, 'notes');
		if (notes.length) doc.notes = notes.join('\n\n');
		const methods = detailParagraphs(acr, 'methods');
		if (methods.length) doc.evaluation_methods_used = methods.join('\n');

		doc.chapters = {};
		asList(acr.tables).filter(isObject).forEach(table => {
			const key = CHAPTERS[table.level];
			if (!key) return;
			const skipped = [];
			const criteria = asList(table.rows).filter(isObject).map(row => {
				if (!LEVELS.includes(row.conformance)) {
					skipped.push(COPY.notEvaluatedLine(clean(row.name), clean(row.remarks)));
					return { num: clean(row.criterion), components: [] };
				}
				const adherence = { level: row.conformance };
				if (clean(row.remarks)) adherence.notes = clean(row.remarks);
				return { num: clean(row.criterion), components: [{ name: COMPONENT, adherence }] };
			});
			const chapter = {};
			if (skipped.length) chapter.notes = [COPY.notEvaluated].concat(skipped).join('\n');
			chapter.criteria = criteria;
			doc.chapters[key] = chapter;
		});
		return doc;
	}

	function buildOpenAcr(acrModel, details) {
		return toYaml(buildDocument(acrModel, details));
	}

	// The file name: the product's name, or the report's title without one,
	// with the characters file systems refuse taken out.
	function fileName(acrModel) {
		const acr = asObject(acrModel);
		const stem = (clean(acr.productName) || clean(acr.title) || 'report')
			.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '').replace(/\s+/g, ' ').trim() || 'report';
		return `${stem}-openacr.yaml`;
	}

	// A double-quoted YAML scalar. Line breaks, tabs and every character
	// YAML will not take unescaped (C0 and C1 controls, DEL, the Unicode
	// line and paragraph separators and the byte order mark) are escaped, so
	// each string stays on one line. A lone surrogate cannot be written as
	// UTF-8 and becomes U+FFFD.
	const ESCAPES = Object.freeze({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\t': '\\t', '\r': '\\r' });
	const REPLACEMENT = String.fromCharCode(0xFFFD);
	const needsEscape = code => code < 0x20 || (code >= 0x7F && code <= 0x9F) || code === 0x2028 || code === 0x2029 || code === 0xFEFF;
	const isHigh = code => code >= 0xD800 && code <= 0xDBFF;
	const isLow = code => code >= 0xDC00 && code <= 0xDFFF;

	function quote(value) {
		const text = String(value);
		let out = '"';
		for (let i = 0; i < text.length; i += 1) {
			const ch = text[i];
			const code = text.charCodeAt(i);
			if (isHigh(code) && i + 1 < text.length && isLow(text.charCodeAt(i + 1))) {
				out += ch + text[i + 1];
				i += 1;
			} else if (isHigh(code) || isLow(code)) out += REPLACEMENT;
			else if (ESCAPES[ch]) out += ESCAPES[ch];
			else if (needsEscape(code)) out += `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
			else out += ch;
		}
		return `${out}"`;
	}

	function scalar(value) {
		if (typeof value === 'string') return quote(value);
		if (typeof value === 'boolean') return value ? 'true' : 'false';
		if (Number.isInteger(value)) return String(value);
		throw new Error(`OpenACR YAML takes strings, integers and booleans only, not ${value}`);
	}

	const isEmpty = value => (Array.isArray(value) ? !value.length : isObject(value) && !Object.keys(value).length);

	function block(value, indent) {
		const pad = ' '.repeat(indent);
		if (Array.isArray(value)) {
			return value.map(item => {
				if (isEmpty(item)) return `${pad}- ${Array.isArray(item) ? '[]' : '{}'}\n`;
				if (Array.isArray(item) || isObject(item)) return `${pad}- ${block(item, indent + 2).slice(indent + 2)}`;
				return `${pad}- ${scalar(item)}\n`;
			}).join('');
		}
		return Object.keys(value).filter(key => value[key] !== undefined).map(key => {
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`OpenACR YAML keys are plain names, not ${key}`);
			const item = value[key];
			if (isEmpty(item)) return `${pad}${key}: ${Array.isArray(item) ? '[]' : '{}'}\n`;
			if (Array.isArray(item) || isObject(item)) return `${pad}${key}:\n${block(item, indent + 2)}`;
			return `${pad}${key}: ${scalar(item)}\n`;
		}).join('');
	}

	function toYaml(value) {
		if (!isObject(value)) throw new Error('An OpenACR document is a map');
		return block(value, 0);
	}

	return Object.freeze({
		COPY,
		LEVELS,
		CHAPTERS,
		isEmail,
		reportContact,
		buildDocument,
		buildOpenAcr,
		fileName,
		toYaml,
	});
}));
