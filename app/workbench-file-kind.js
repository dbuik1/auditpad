/* Auditpad Workbench – what a chosen file is.

   identify(file, options) says what a file is from what it holds. It takes
   no account of the button that opened the file, and its name decides only
   between kinds of plain text. `file` is a File, or { name, bytes }. It
   resolves to { ok: true, kind, name, … } or { ok: false, code, message },
   and never rejects.

     kind           also holds
     audit          version (0 before versions were written), document
     scannerExport  version, count, document
     wordComments   count, empty, comments
     wordReport     (a Word file with no comments)
     wordTemplate   comments
     feedback       count, document
     setup          format, document, for workbench-setup-file.js to check
     signedPack     document
     lockedPack     document
     publisherKeys  document
     packKey        nothing: the private key stays out of the result
     setupSource    medium: text, webPage, recording or transcript

   Codes: unknown, damaged, newer, key, too-large, old-word, pdf, and the strict
   code of workbench-word-comments.js.

   readJson(text) parses untrusted JSON and refuses a __proto__ field and
   nesting past MAX_DEPTH. checkTree(value) is the same rule for a value
   already parsed.

   classifyJson(input) is the narrower reading Report setup takes: one Auditpad
   document, or a reason in `error`.

   `options` is passed to WorkbenchWordComments.read. The file is untrusted.

   UMD: browser global `WorkbenchFileKind`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-word-comments.js'), require('./workbench-audit-schema.js'), require('./workbench-team-bundle.js'));
	} else {
		root.WorkbenchFileKind = factory(root.WorkbenchWordComments, root.WorkbenchAuditSchema, root.WorkbenchTeamBundle);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WordComments, AuditSchema, TeamBundle) {
	'use strict';

	const COPY = Object.freeze({
		unknown: name => `Auditpad cannot open ${name || 'this file'}. Choose a Word file, or a file saved from Auditpad.`,
		damaged: 'This file is damaged or incomplete. Ask for a new copy, or save it from Auditpad again.',
		newer: 'This file was saved by a newer version of Auditpad. Update Auditpad, then open the file again.',
		key: 'This file contains a key. Ask for a new copy.',
		tooLarge: 'This file is too large for Auditpad to open.',
		pdf: 'Auditpad cannot read PDF files. Open this one in Word, save it as a Word document and choose that.',
		oldWord: name => `Auditpad cannot open ${name || 'this file'}. In Word, save it as Word Document (.docx) with no password, then choose that.`,
	});

	// The largest JSON file read: an audit carries its screenshots as text.
	const MAX_JSON_BYTES = 256 * 1024 * 1024;
	const MAX_SETUP_BYTES = 20 * 1024 * 1024;
	const MAX_DEPTH = 200;
	const HEAD_BYTES = 4096;

	const KNOWN_SCHEMAS = Object.freeze({
		'fettle-profile': { kind: 'profile', label: 'Organisation profile' },
		'fettle-question-pack': { kind: 'questionPack', label: 'Question pack' },
		'fettle-ai-style': { kind: 'aiStyle', label: 'AI writing style' },
		'fettle-ai-organisation': { kind: 'aiOrganisation', label: 'AI organisation settings' },
		'fettle-report-kit-document': { kind: 'reportKit', label: 'Report format' },
	});
	const KNOWN_FORMATS = Object.freeze({
		'fettle-team-bundle': { kind: 'teamBundle', label: 'Unsigned Auditpad pack' },
		'fettle-signed-bundle': { kind: 'signedBundle', label: 'Signed Auditpad pack' },
		'fettle-ai-organisation': { kind: 'aiOrganisation', label: 'AI organisation settings' },
	});
	const SETUP_SCHEMA = 'fettle-setup';
	const SETUP_VERSION = 1;
	const SETTINGS_KIND = 'fettle-workbench-settings';
	const SETTINGS_VERSION = 1;
	const SCANNER_FORMAT = 'accessibility-audit-scanner-export';
	const SCANNER_VERSION = 2;
	const LOCKED_FORMAT = 'fettle-encrypted-pack';
	const AI_KEY_FORMAT = 'fettle-ai-config';

	const has = (object, name) => Object.prototype.hasOwnProperty.call(object, name);
	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const refused = (code, message) => ({ ok: false, code, message: message || COPY[code] });

	/* ---- one Auditpad document ---- */

	function parseJsonText(rawText) {
		const text = String(rawText || '').trim();
		if (!text) return { ok: false, error: 'Nothing to read – paste or choose a JSON file.' };
		const unfenced = text
			.replace(/^```(?:json)?\s*/i, '')
			.replace(/\s*```$/, '')
			.trim();
		try {
			return { ok: true, value: JSON.parse(unfenced) };
		} catch (error) {
			return { ok: false, error: `That is not valid JSON (${error && error.message ? error.message : 'syntax error'}). Check for missing commas or quotes.` };
		}
	}

	function classifyJson(input) {
		let parsed = input;
		if (typeof input === 'string') {
			const res = parseJsonText(input);
			if (!res.ok) return res;
			parsed = res.value;
		}
		if (!isObject(parsed)) return { ok: false, error: 'Expected a JSON object.' };
		if (typeof parsed.schema === 'string' && has(KNOWN_SCHEMAS, parsed.schema)) {
			const info = KNOWN_SCHEMAS[parsed.schema];
			return {
				ok: true,
				kind: info.kind,
				schema: parsed.schema,
				schemaVersion: parsed.schemaVersion,
				label: info.label,
				document: parsed,
			};
		}
		if (typeof parsed.format === 'string' && has(KNOWN_FORMATS, parsed.format)) {
			const info = KNOWN_FORMATS[parsed.format];
			return {
				ok: true,
				kind: info.kind,
				schema: parsed.format,
				schemaVersion: parsed.version,
				label: info.label,
				document: parsed,
				unverifiedSignature: parsed.format === TeamBundle.SIGNED_FORMAT,
			};
		}
		if (parsed.format === SCANNER_FORMAT || (parsed.projectDetails && parsed.checklist)) {
			return {
				ok: true,
				kind: 'auditExport',
				schema: parsed.format || 'accessibility-audit-workbench',
				label: 'Audit export',
				document: parsed,
			};
		}
		return {
			ok: false,
			error: 'This JSON file does not match a recognised Auditpad pack, profile, style, report format or audit export.',
		};
	}

	/* ---- untrusted JSON ---- */

	// Walked with a list, not recursion, so nesting cannot exhaust the stack.
	function checkTree(value) {
		const open = [[value, 1]];
		while (open.length) {
			const [node, depth] = open.pop();
			if (!node || typeof node !== 'object') continue;
			if (depth > MAX_DEPTH) return false;
			if (!Array.isArray(node) && has(node, '__proto__')) return false;
			for (const key of Object.keys(node)) {
				const inner = node[key];
				if (inner && typeof inner === 'object') open.push([inner, depth + 1]);
			}
		}
		return true;
	}

	function readJson(text) {
		if (typeof text !== 'string') return refused('damaged');
		try {
			const value = JSON.parse(text);
			return checkTree(value) ? { ok: true, value } : refused('damaged');
		} catch (error) {
			return refused('damaged');
		}
	}

	// A version this Auditpad can read: 'ok', 'newer', or 'damaged'.
	function versionState(version, newest) {
		if (!Number.isInteger(version) || version < 1) return 'damaged';
		return version > newest ? 'newer' : 'ok';
	}

	function versioned(kind, version, newest, more) {
		const state = versionState(version, newest);
		return state === 'ok' ? Object.assign({ ok: true, kind, version }, more) : refused(state);
	}

	function feedbackCount(document) {
		return document.reviewFeedback.filter(item => isObject(item) && String(item.text || '').trim()).length;
	}

	function identifyDocument(document) {
		if (!isObject(document)) return null;
		const { schema, format } = document;
		// Named before anything else, so no later result can carry the key.
		if (format === TeamBundle.SIGNING_KEY_FORMAT) return { ok: true, kind: 'packKey' };
		if (format === AI_KEY_FORMAT) return refused('key');
		if (format === LOCKED_FORMAT) return { ok: true, kind: 'lockedPack', document };
		if (format === TeamBundle.KEYS_FORMAT) return { ok: true, kind: 'publisherKeys', document };
		if (format === SCANNER_FORMAT) {
			if (!Array.isArray(document.findings)) return refused('damaged');
			return versioned('scannerExport', document.version, SCANNER_VERSION, { count: document.findings.length, document });
		}
		if (schema === AuditSchema.SCHEMA) return versioned('audit', document.schemaVersion, AuditSchema.CURRENT_VERSION, { document });
		if (schema === SETUP_SCHEMA) return versioned('setup', document.schemaVersion, SETUP_VERSION, { format: SETUP_SCHEMA, document });
		if (document.kind === SETTINGS_KIND) return versioned('setup', document.version, SETTINGS_VERSION, { format: SETTINGS_KIND, document });

		const known = classifyJson(document);
		if (known.ok && known.kind === 'signedBundle') return { ok: true, kind: 'signedPack', document };
		if (known.ok && known.kind !== 'auditExport') return { ok: true, kind: 'setup', format: known.schema, document };
		if (schema !== undefined || format !== undefined) return null;

		const audit = isObject(document.projectDetails) && isObject(document.checklist);
		// A converted report is an audit in shape. Its comments are what makes
		// it feedback, so one without any is opened as the audit it holds.
		if (Array.isArray(document.reviewFeedback) && (!audit || (document.convertedFromWordReportAt && feedbackCount(document)))) {
			return { ok: true, kind: 'feedback', count: feedbackCount(document), document };
		}
		return audit ? { ok: true, kind: 'audit', version: 0, document } : null;
	}

	/* ---- files ---- */

	const TEXT_FILE = /\.(?:csv|tsv|md|txt)$/i;
	const WEB_FILE = /\.html?$/i;
	const VIDEO_FILE = /\.(?:webm|mp4|m4v|mov|ogv)$/i;
	const TRANSCRIPT_FILE = /\.(?:vtt|srt)$/i;
	const WORD_FILE = /\.(?:docx?|docm|dotx?|dotm)$/i;

	const startsWith = (bytes, signature) => signature.every((value, index) => bytes[index] === value);
	const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

	function isVideo(head) {
		return startsWith(head, [0x1a, 0x45, 0xdf, 0xa3]) || ascii(head, 0, 4) === 'OggS'
			|| ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(ascii(head, 4, 8));
	}

	function source(file) {
		if (file && typeof file.slice === 'function' && typeof file.arrayBuffer === 'function') {
			return {
				name: String(file.name || ''),
				size: file.size,
				head: async () => new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()),
				all: async () => new Uint8Array(await file.arrayBuffer()),
			};
		}
		const given = file && file.bytes;
		const bytes = given instanceof ArrayBuffer ? new Uint8Array(given)
			: ArrayBuffer.isView(given) ? new Uint8Array(given.buffer, given.byteOffset, given.byteLength) : null;
		if (!bytes) return null;
		return { name: typeof file.name === 'string' ? file.name : '', size: bytes.length, head: async () => bytes.subarray(0, HEAD_BYTES), all: async () => bytes };
	}

	function textOf(bytes) {
		try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (error) { return null; }
	}

	async function identifyWord(bytes, name, options) {
		const word = await WordComments.read(bytes, options);
		if (!word.ok) {
			return word.code === 'not-word' || (word.code === 'unreadable' && !WORD_FILE.test(name))
				? refused('unknown', COPY.unknown(name)) : word;
		}
		if (word.template) return { ok: true, kind: 'wordTemplate', comments: word.comments };
		if (!word.comments.length) return { ok: true, kind: 'wordReport' };
		return { ok: true, kind: 'wordComments', count: word.comments.length, empty: word.empty, comments: word.comments };
	}

	async function identifySource(from, options) {
		const { name } = from;
		const unknown = refused('unknown', COPY.unknown(name));
		const head = await from.head();
		if (!head.length) return refused('damaged');
		if (WordComments.startsAsZip(head)) {
			if (from.size > WordComments.MAX_FILE_BYTES) return refused('too-large', COPY.tooLarge);
			return identifyWord(await from.all(), name, options);
		}
		if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0])) return WORD_FILE.test(name) ? refused('old-word', COPY.oldWord(name)) : unknown;
		if (/\.pdf$/i.test(name) || new TextDecoder().decode(head).trimStart().startsWith('%PDF-')) return refused('pdf', COPY.pdf);
		if (VIDEO_FILE.test(name)) return isVideo(head) ? { ok: true, kind: 'setupSource', medium: 'recording' } : unknown;

		const plain = TEXT_FILE.test(name) || WEB_FILE.test(name) || TRANSCRIPT_FILE.test(name);
		const opening = new TextDecoder().decode(head).trimStart();
		if (/^(?:[{[]|```)/.test(opening) || /\.json$/i.test(name)) {
			if (from.size > MAX_JSON_BYTES) return refused('too-large', COPY.tooLarge);
			const bytes = await from.all();
			if (bytes.byteLength > MAX_JSON_BYTES) return refused('too-large', COPY.tooLarge);
			const text = textOf(bytes);
			const read = text === null ? refused('damaged') : readJson(text);
			if (!read.ok && /\.json$/i.test(name)) return read;
			const found = read.ok ? identifyDocument(read.value) : null;
			if (found) {
				if (['setup', 'signedPack', 'publisherKeys'].includes(found.kind) && Math.max(from.size || 0, bytes.byteLength) > MAX_SETUP_BYTES) {
					return refused('too-large', COPY.tooLarge);
				}
				return found.kind === 'signedPack' ? { ...found, bytes } : found;
			}
			if (!plain) return unknown;
		}
		if (head.includes(0)) return unknown;
		if (WEB_FILE.test(name) || /^<(?:!doctype html|html)\b/i.test(opening)) return { ok: true, kind: 'setupSource', medium: 'webPage' };
		if (TRANSCRIPT_FILE.test(name)) return { ok: true, kind: 'setupSource', medium: 'transcript' };
		return TEXT_FILE.test(name) ? { ok: true, kind: 'setupSource', medium: 'text' } : unknown;
	}

	async function identify(file, options) {
		try {
			const from = source(file);
			if (!from) return refused('unknown', COPY.unknown(''));
			const found = await identifySource(from, options);
			return found.ok ? Object.assign({ name: from.name }, found) : found;
		} catch (error) {
			return refused('damaged');
		}
	}

	return Object.freeze({
		COPY,
		SETUP_SCHEMA,
		SETUP_VERSION,
		SETTINGS_KIND,
		MAX_DEPTH,
		MAX_SETUP_BYTES,
		identify,
		identifyDocument,
		readJson,
		checkTree,
		parseJsonText,
		classifyJson,
	});
}));
