/* Auditpad – signed organisation packs: the bundle, its signature and the
   publisher's keys.

   An organisation's pack is a `fettle-team-bundle` document at version 2:
   its question packs, profile layers, AI writing styles and report formats,
   and optionally its Word template and its organisation AI settings, with the publisher's web domain, a
   revision number, the oldest Auditpad that can read it and a display name.
   The layer documents inside keep their own shapes and validators.

   A signed pack is a `fettle-signed-bundle` envelope. Its `bundle` field is
   the bundle file's bytes exactly as they were stored, base64-encoded, and
   its Ed25519 signature covers those bytes. Nothing here ever writes the
   bundle out again: JSON has many spellings of one value, so a signature
   over re-serialised JSON would stop matching the moment any tool wrote
   the file differently. The SHA-256 digest an audit export records is of
   the same bytes.

   The publisher's public keys live in a `fettle-publisher-keys` file on its
   own website, at /.well-known/auditpad-keys.json under the domain the
   bundle names, listing current and revoked keys. The binding runs both
   ways: the bundle names its domain, and that domain's key file lists the
   key. A key file the publisher hands over directly is the fallback where
   the web team cannot publish one.

   A publisher's private key is a `fettle-signing-key` file. It is created
   here, downloaded once, read only while a pack is signed and never kept,
   so it can reach no audit, export or storage.

   Pure apart from the WebCrypto object and the fetch function each call is
   given, so it runs in the page and in Node smokes. UMD: browser global
   `WorkbenchTeamBundle`, module in Node
   (tests/js/smoke_team_bundle_signing.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchTeamBundle = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const BUNDLE_FORMAT = 'fettle-team-bundle';
	const BUNDLE_VERSION = 2;
	const SIGNED_FORMAT = 'fettle-signed-bundle';
	const SIGNED_VERSION = 1;
	const KEYS_FORMAT = 'fettle-publisher-keys';
	const KEYS_VERSION = 1;
	const SIGNING_KEY_FORMAT = 'fettle-signing-key';
	const SIGNING_KEY_VERSION = 1;
	const ALGORITHM = 'Ed25519';
	const KEY_FILE_PATH = '/.well-known/auditpad-keys.json';
	const KEY_FILE_NAME = 'auditpad-keys.json';
	// The routes a bundle can arrive by: a pack the person chooses, or one
	// found in the folder they chose for their organisation's packs.
	const SOURCES = Object.freeze(['file', 'folder']);
	// How the key that checked a pack was found: the publisher's key file
	// fetched from its own domain, or a key file the person chose. Only the
	// first proves the domain published the key. A provenance record names
	// the route only when it is a chosen file, so a record without one was
	// checked against the domain's own key file.
	const KEY_ROUTES = Object.freeze(['publisher', 'chosen']);
	const RECORDED_KEY_ROUTES = Object.freeze(['chosen']);
	// The licences a public pack may carry, by SPDX identifier.
	const LICENCES = Object.freeze(['CC-BY-4.0', 'OGL-UK-3.0', 'CC0-1.0']);
	const TEMPLATE_NAME = /\.(docx|dotx)$/i;
	const NAME_MAX = 120;
	const LAYER_FIELDS = Object.freeze(['questionPacks', 'profileLayers', 'aiStyles', 'reportKits']);
	const BUNDLE_FIELDS = Object.freeze(['format', 'version', 'name', 'publisher', 'revision', 'minFettleVersion', 'licence', 'wordTemplate', 'aiOrganisation'].concat(LAYER_FIELDS));
	const TEMPLATE_FIELDS = Object.freeze(['name', 'data', 'mapping']);
	const ENVELOPE_FIELDS = Object.freeze(['format', 'version', 'publisher', 'keyId', 'algorithm', 'signature', 'bundle']);
	const KEY_ENTRY_FIELDS = Object.freeze(['keyId', 'algorithm', 'publicKey', 'status', 'added']);
	const KEY_STATUSES = Object.freeze(['current', 'revoked']);
	const SIGNING_KEY_FIELDS = Object.freeze(['format', 'version', 'publisher', 'keyId', 'algorithm', 'publicKey', 'privateKey', 'created', 'note']);
	const SIGNING_KEY_NOTE = 'Keep this file private. Anyone who has it can sign packs as your organisation.';
	const PROVENANCE_FIELDS = Object.freeze(['publisher', 'revision', 'sha256', 'keyId', 'source', 'importedAt', 'keyRoute']);
	const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;
	const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
	const HEX = /^[0-9a-f]+$/;
	// A web domain as people type it into an address bar: lower-case
	// labels joined by dots, no scheme, port or path.
	const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	// A parsed document rather than the bytes of a file still to be read.
	function isDocument(value) {
		return isObject(value) && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer);
	}

	function has(object, key) {
		return Object.prototype.hasOwnProperty.call(object, key);
	}

	function unknownKeys(object, allowed) {
		return Object.keys(object).filter(key => !allowed.includes(key));
	}

	// ---- bytes ----

	function toBytes(value) {
		if (value instanceof Uint8Array) return value;
		if (value instanceof ArrayBuffer) return new Uint8Array(value);
		if (value && value.buffer instanceof ArrayBuffer) return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
		if (typeof value === 'string') return new TextEncoder().encode(value);
		return null;
	}

	function encodeBase64(bytes) {
		const view = toBytes(bytes);
		let binary = '';
		const CHUNK = 0x8000;
		for (let start = 0; start < view.length; start += CHUNK) {
			binary += String.fromCharCode.apply(null, view.subarray(start, start + CHUNK));
		}
		return globalThis.btoa(binary);
	}

	function decodeBase64(text) {
		if (typeof text !== 'string' || !BASE64.test(text) || text.length % 4 !== 0) return null;
		let binary;
		try { binary = globalThis.atob(text); } catch (error) { return null; }
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
		return bytes;
	}

	function hex(bytes) {
		return Array.from(toBytes(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
	}

	async function sha256Hex(subtle, bytes) {
		return hex(new Uint8Array(await subtle.digest('SHA-256', toBytes(bytes))));
	}

	// The first 16 hexadecimal characters of the SHA-256 of the raw public
	// key. A key file states each key's id, and that id must be the one its
	// key works out to, so a mislabelled key is refused rather than trusted.
	async function keyIdFor(subtle, rawPublicKey) {
		return (await sha256Hex(subtle, rawPublicKey)).slice(0, 16);
	}

	function readText(bytes) {
		try {
			return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(toBytes(bytes)) };
		} catch (error) {
			return { ok: false };
		}
	}

	function readJson(value) {
		let text = value;
		if (typeof value !== 'string') {
			const decoded = readText(value);
			if (!decoded.ok) return { ok: false };
			text = decoded.text;
		}
		try {
			return { ok: true, value: JSON.parse(text) };
		} catch (error) {
			return { ok: false };
		}
	}

	// ---- versions ----

	function parseVersion(text) {
		const match = VERSION_PATTERN.exec(String(text || ''));
		return match ? match.slice(1).map(Number) : null;
	}

	// Negative when a is older than b, zero when equal, positive when newer.
	function compareVersions(a, b) {
		const left = parseVersion(a);
		const right = parseVersion(b);
		if (!left || !right) return NaN;
		for (let index = 0; index < 3; index += 1) {
			if (left[index] !== right[index]) return left[index] - right[index];
		}
		return 0;
	}

	function isDomain(value) {
		return typeof value === 'string' && DOMAIN.test(value);
	}

	function keyFileUrl(publisher) {
		return `https://${publisher}${KEY_FILE_PATH}`;
	}

	// ---- the bundle ----

	/* The bundle's own fields, checked. Returns { ok, bundle } or { ok:
	   false, errors }. The layer documents inside are checked by
	   validateLayers, which needs the validator modules. */
	function validateBundle(bundle) {
		const errors = [];
		if (!isObject(bundle)) return { ok: false, errors: ['the pack is not a JSON object'] };
		if (bundle.format !== BUNDLE_FORMAT) errors.push(`format must be ${BUNDLE_FORMAT}`);
		if (bundle.version !== BUNDLE_VERSION) errors.push(`version must be ${BUNDLE_VERSION}`);
		unknownKeys(bundle, BUNDLE_FIELDS).forEach(key => errors.push(`${key} is not a field a pack can have`));
		if (typeof bundle.name !== 'string' || !bundle.name.trim() || bundle.name.length > NAME_MAX) {
			errors.push(`name must be text of 1 to ${NAME_MAX} characters`);
		}
		if (!isDomain(bundle.publisher)) errors.push('publisher must be a web domain in lower case, such as example.org');
		if (!Number.isInteger(bundle.revision) || bundle.revision < 1) errors.push('revision must be a whole number of 1 or more');
		if (!parseVersion(bundle.minFettleVersion)) errors.push('minFettleVersion must be a version such as 0.9.0');
		if (has(bundle, 'licence') && !LICENCES.includes(bundle.licence)) errors.push(`licence must be one of ${LICENCES.join(', ')}`);
		LAYER_FIELDS.forEach(field => {
			if (has(bundle, field) && !Array.isArray(bundle[field])) errors.push(`${field} must be a list of documents`);
		});
		if (has(bundle, 'wordTemplate')) {
			const template = bundle.wordTemplate;
			if (!isObject(template)) {
				errors.push('wordTemplate must be an object');
			} else {
				unknownKeys(template, TEMPLATE_FIELDS).forEach(key => errors.push(`wordTemplate.${key} is not a field a Word template entry can have`));
				if (typeof template.name !== 'string' || !TEMPLATE_NAME.test(template.name)) errors.push('wordTemplate.name must be a file name ending .docx or .dotx');
				const bytes = decodeBase64(template.data);
				if (!bytes || !bytes.length) errors.push('wordTemplate.data must be the template file in base64');
				if (has(template, 'mapping') && !isObject(template.mapping)) errors.push('wordTemplate.mapping must be an object');
			}
		}
		if (has(bundle, 'aiOrganisation') && !isObject(bundle.aiOrganisation)) errors.push('aiOrganisation must be one organisation AI settings document');
		const carries = LAYER_FIELDS.some(field => Array.isArray(bundle[field]) && bundle[field].length) || isObject(bundle.wordTemplate) || isObject(bundle.aiOrganisation);
		if (!errors.length && !carries) errors.push('the pack carries no documents and no Word template');
		return errors.length ? { ok: false, errors } : { ok: true, bundle };
	}

	// ---- building a bundle from separate documents ----

	// The documents the bundle tool takes, by the field and value each
	// document names itself with, and the bundle field each one fills.
	const BUILD_KINDS = Object.freeze([
		Object.freeze({ kind: 'profile', key: 'schema', value: 'fettle-profile', field: 'profileLayers' }),
		Object.freeze({ kind: 'questionPack', key: 'schema', value: 'fettle-question-pack', field: 'questionPacks' }),
		Object.freeze({ kind: 'aiStyle', key: 'schema', value: 'fettle-ai-style', field: 'aiStyles' }),
		Object.freeze({ kind: 'aiOrganisation', key: 'format', value: 'fettle-ai-organisation', field: 'aiOrganisation' }),
		Object.freeze({ kind: 'reportKit', key: 'schema', value: 'fettle-report-kit-document', field: 'reportKits' }),
	]);

	/* What a chosen document is. `value` is the file's bytes as chosen, its
	   text, or the parsed document. Bytes are decoded strictly, so a file
	   that is not UTF-8 is refused rather than read with replacement
	   characters. Returns { ok, kind, value } or { ok: false, code } where
	   code is not-utf8, not-json or unknown-kind. */
	function classifyDocument(value) {
		if (!isDocument(value) && typeof value !== 'string' && toBytes(value) && !readText(value).ok) {
			return { ok: false, code: 'not-utf8' };
		}
		const parsed = isDocument(value) ? { ok: true, value } : readJson(value);
		if (!parsed.ok) return { ok: false, code: 'not-json' };
		if (!isObject(parsed.value)) return { ok: false, code: 'unknown-kind' };
		const match = BUILD_KINDS.find(entry => parsed.value[entry.key] === entry.value);
		return match ? { ok: true, kind: match.kind, value: parsed.value } : { ok: false, code: 'unknown-kind' };
	}

	/* An unsigned bundle built from separate documents. `input` is { name,
	   publisher, revision, minFettleVersion, documents }, each document {
	   fileName, bytes } as chosen, or { fileName, text }. The revision may
	   be typed text. Returns {
	   ok, bundle, text } with the file text to download, or { ok: false,
	   errors }. The bundle's own fields are checked here; the layer
	   documents inside still go through validateLayers. */
	function assembleBundle(input) {
		const source = input || {};
		const errors = [];
		const bundle = {
			format: BUNDLE_FORMAT,
			version: BUNDLE_VERSION,
			name: typeof source.name === 'string' ? source.name.trim() : source.name,
			publisher: typeof source.publisher === 'string' ? source.publisher.trim() : source.publisher,
			revision: typeof source.revision === 'string' && /^\s*\d+\s*$/.test(source.revision) ? Number(source.revision) : source.revision,
			minFettleVersion: source.minFettleVersion,
		};
		const lists = { profileLayers: [], questionPacks: [], aiStyles: [], reportKits: [] };
		let aiOrganisation = null;
		(Array.isArray(source.documents) ? source.documents : []).forEach(document => {
			const fileName = String((document && document.fileName) || 'a chosen file');
			const read = classifyDocument(document && (document.bytes !== undefined ? document.bytes : document.text));
			if (!read.ok) {
				errors.push(read.code === 'not-utf8' ? `${fileName} is not saved as UTF-8 text`
					: read.code === 'not-json' ? `${fileName} is not JSON`
						: `${fileName} is not a profile, question pack, AI writing style, AI settings or report format file`);
				return;
			}
			if (read.kind === 'aiOrganisation') {
				if (aiOrganisation) errors.push(`a pack carries one AI settings document, and ${fileName} is a second`);
				else aiOrganisation = read.value;
				return;
			}
			lists[BUILD_KINDS.find(entry => entry.kind === read.kind).field].push(read.value);
		});
		if (lists.profileLayers.length) bundle.profileLayers = lists.profileLayers;
		if (lists.questionPacks.length) bundle.questionPacks = lists.questionPacks;
		if (lists.aiStyles.length) bundle.aiStyles = lists.aiStyles;
		if (lists.reportKits.length) bundle.reportKits = lists.reportKits;
		if (aiOrganisation) bundle.aiOrganisation = aiOrganisation;
		if (errors.length) return { ok: false, errors };
		const checked = validateBundle(bundle);
		if (!checked.ok) return { ok: false, errors: checked.errors };
		return { ok: true, bundle, text: `${JSON.stringify(bundle, null, '\t')}\n` };
	}

	/* The layer documents, through the validators the Workbench runs at
	   load. `modules` is { questionPack, profile, aiStyle, reportContent },
	   the page's own WorkbenchQuestionPack, WorkbenchProfile,
	   WorkbenchAiStyle and FettleReportContent. */
	function validateLayers(bundle, modules) {
		const errors = [];
		const use = modules || {};
		const list = field => (Array.isArray(bundle[field]) ? bundle[field] : []);
		const run = (field, label, module, compose) => {
			if (!list(field).length) return;
			if (!module) { errors.push(`this page cannot check the pack's ${label}`); return; }
			const result = compose(module, list(field));
			if (!result.ok) result.errors.forEach(message => errors.push(`${label}: ${message}`));
		};
		const carriedKitIds = list('reportKits').map(kit => (isObject(kit) && typeof kit.id === 'string' ? kit.id : '')).filter(Boolean);
		run('questionPacks', 'question packs', use.questionPack, (module, documents) => module.composeQuestionPacks(documents));
		run('profileLayers', 'profile', use.profile, (module, documents) => module.composeProfileLayers(documents, carriedKitIds.length ? { allowedReportKitIds: carriedKitIds } : undefined));
		// The page checks a profile's report format against the formats it
		// holds now, which include those of the pack in use. After the load
		// it holds only Auditpad's own and the ones this pack carries.
		if (use.reportContent && typeof use.reportContent.SHIPPED_KIT_ID === 'string') {
			const kitIds = new Set([use.reportContent.SHIPPED_KIT_ID]);
			list('reportKits').forEach(document => { if (isObject(document) && typeof document.id === 'string') kitIds.add(document.id); });
			list('profileLayers').forEach(document => {
				const kit = isObject(document) && isObject(document.values) ? document.values.reportKit : undefined;
				if (typeof kit === 'string' && !kitIds.has(kit)) errors.push(`profile: reportKit names ${kit}, a report format the pack does not carry`);
			});
		}
		run('aiStyles', 'AI writing style', use.aiStyle, (module, documents) => module.composeStyles(documents));
		if (isObject(bundle.aiOrganisation)) {
			if (!use.aiStyle || typeof use.aiStyle.validateOrganisationDocument !== 'function') errors.push('this page cannot check the pack\'s organisation AI settings');
			else {
				const checked = use.aiStyle.validateOrganisationDocument(bundle.aiOrganisation);
				if (!checked.ok) checked.errors.forEach(message => errors.push(`organisation AI settings: ${message}`));
			}
		}
		run('reportKits', 'report formats', use.reportContent, (module, documents) => {
			const found = [];
			const ids = new Set([module.SHIPPED_KIT_ID]);
			documents.forEach((document, index) => {
				const path = `report format file ${index + 1}`;
				try {
					const kit = module.validateReportKitDocument(document, path);
					if (ids.has(kit.id)) found.push(`${path}.id repeats the report format ${kit.id}.`);
					ids.add(kit.id);
				} catch (error) {
					found.push(error && error.message ? error.message : String(error));
				}
			});
			return { ok: !found.length, errors: found };
		});
		return { ok: !errors.length, errors };
	}

	// ---- keys ----

	function importPublicKey(subtle, raw) {
		return subtle.importKey('raw', toBytes(raw), { name: ALGORITHM }, false, ['verify']);
	}

	/* A publisher key file, checked: its format, its publisher, and that
	   every key's stated id is the id its public key works out to. */
	async function readKeyFile(subtle, value) {
		const parsed = isDocument(value) ? { ok: true, value } : readJson(value);
		if (!parsed.ok) return { ok: false, errors: ['the key file is not JSON'] };
		const file = parsed.value;
		const errors = [];
		if (!isObject(file)) return { ok: false, errors: ['the key file is not a JSON object'] };
		if (file.format !== KEYS_FORMAT) errors.push(`format must be ${KEYS_FORMAT}`);
		if (file.version !== KEYS_VERSION) errors.push(`version must be ${KEYS_VERSION}`);
		unknownKeys(file, ['format', 'version', 'publisher', 'keys']).forEach(key => errors.push(`${key} is not a field a key file can have`));
		if (!isDomain(file.publisher)) errors.push('publisher must be a web domain in lower case');
		if (!Array.isArray(file.keys) || !file.keys.length) errors.push('keys must list at least one key');
		if (errors.length) return { ok: false, errors };
		const keys = [];
		for (let index = 0; index < file.keys.length; index += 1) {
			const entry = file.keys[index];
			const path = `keys[${index}]`;
			if (!isObject(entry)) { errors.push(`${path} must be an object`); continue; }
			unknownKeys(entry, KEY_ENTRY_FIELDS).forEach(key => errors.push(`${path}.${key} is not a field a key can have`));
			if (entry.algorithm !== ALGORITHM) errors.push(`${path}.algorithm must be ${ALGORITHM}`);
			if (!KEY_STATUSES.includes(entry.status)) errors.push(`${path}.status must be current or revoked`);
			const raw = decodeBase64(entry.publicKey);
			if (!raw || raw.length !== 32) { errors.push(`${path}.publicKey must be a 32-byte key in base64`); continue; }
			const keyId = await keyIdFor(subtle, raw);
			if (entry.keyId !== keyId) errors.push(`${path}.keyId does not match its public key`);
			keys.push({ keyId, raw, status: entry.status });
		}
		// One key listed with two statuses leaves its revocation in doubt, so
		// the file is refused rather than read either way.
		keys.forEach((key, index) => {
			const other = keys.findIndex(entry => entry.keyId === key.keyId && entry.status !== key.status);
			if (other > index) errors.push(`key ${key.keyId} is listed as both current and revoked`);
		});
		return errors.length ? { ok: false, errors } : { ok: true, publisher: file.publisher, keys };
	}

	function keyFileDocument(publisher, keyId, rawPublicKey, added) {
		return {
			format: KEYS_FORMAT,
			version: KEYS_VERSION,
			publisher,
			keys: [{ keyId, algorithm: ALGORITHM, publicKey: encodeBase64(rawPublicKey), status: 'current', added }],
		};
	}

	/* A new key pair for a publisher: the private signing-key file to keep,
	   and the key file to publish. Resolves to { ok, signingKey, keyFile,
	   keyId } or { ok: false, code }. */
	async function createSigningKey(subtle, publisher, now) {
		if (!isDomain(publisher)) return { ok: false, code: 'invalid-publisher' };
		let pair;
		let pkcs8;
		let raw;
		try {
			pair = await subtle.generateKey({ name: ALGORITHM }, true, ['sign', 'verify']);
			pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey));
			raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
		} catch (error) {
			return { ok: false, code: 'unsupported' };
		}
		const keyId = await keyIdFor(subtle, raw);
		const created = (typeof now === 'function' ? now() : new Date()).toISOString();
		return {
			ok: true,
			keyId,
			signingKey: {
				format: SIGNING_KEY_FORMAT,
				version: SIGNING_KEY_VERSION,
				publisher,
				keyId,
				algorithm: ALGORITHM,
				publicKey: encodeBase64(raw),
				privateKey: encodeBase64(pkcs8),
				created,
				note: SIGNING_KEY_NOTE,
			},
			keyFile: keyFileDocument(publisher, keyId, raw, created.slice(0, 10)),
		};
	}

	/* The publishable key file for a signing-key file, so a publisher who
	   kept only the private file can still publish its public half. */
	function keyFileForSigningKey(signingKey, added) {
		return keyFileDocument(signingKey.publisher, signingKey.keyId, decodeBase64(signingKey.publicKey), added);
	}

	async function readSigningKey(subtle, value) {
		const parsed = isDocument(value) ? { ok: true, value } : readJson(value);
		if (!parsed.ok || !isObject(parsed.value)) return { ok: false, code: 'not-signing-key' };
		const file = parsed.value;
		if (file.format !== SIGNING_KEY_FORMAT || file.version !== SIGNING_KEY_VERSION || file.algorithm !== ALGORITHM
			|| unknownKeys(file, SIGNING_KEY_FIELDS).length || !isDomain(file.publisher)) {
			return { ok: false, code: 'not-signing-key' };
		}
		const raw = decodeBase64(file.publicKey);
		const pkcs8 = decodeBase64(file.privateKey);
		if (!raw || raw.length !== 32 || !pkcs8 || !pkcs8.length || file.keyId !== await keyIdFor(subtle, raw)) {
			return { ok: false, code: 'not-signing-key' };
		}
		let privateKey;
		try {
			privateKey = await subtle.importKey('pkcs8', pkcs8, { name: ALGORITHM }, false, ['sign']);
		} catch (error) {
			return { ok: false, code: 'not-signing-key' };
		}
		return { ok: true, publisher: file.publisher, keyId: file.keyId, raw, privateKey, signingKey: file };
	}

	// ---- signing ----

	/* Read an unsigned bundle file as stored: { ok, bytes, bundle } or
	   { ok: false, code, errors }. */
	function readBundleBytes(value) {
		const bytes = toBytes(value);
		const parsed = bytes ? readJson(bytes) : { ok: false };
		if (!parsed.ok || !isObject(parsed.value)) return { ok: false, code: 'not-bundle' };
		if (parsed.value.format === SIGNED_FORMAT) return { ok: false, code: 'already-signed' };
		if (parsed.value.format !== BUNDLE_FORMAT) return { ok: false, code: 'not-bundle' };
		const checked = validateBundle(parsed.value);
		if (!checked.ok) return { ok: false, code: 'invalid-bundle', errors: checked.errors };
		return { ok: true, bytes, bundle: parsed.value };
	}

	/* Sign a bundle file's bytes with a signing-key file. `bundleBytes` are
	   the file exactly as chosen; they go into the envelope unchanged. The
	   signature is checked against the key's public half before the
	   envelope is returned. Resolves to { ok, envelope, text, bundle,
	   keyId, sha256 } or { ok: false, code, errors?, publisher?, keyPublisher? }. */
	async function signBundle(subtle, bundleBytes, signingKeyValue) {
		const read = readBundleBytes(bundleBytes);
		if (!read.ok) return read;
		const key = await readSigningKey(subtle, signingKeyValue);
		if (!key.ok) return key;
		if (key.publisher !== read.bundle.publisher) {
			return { ok: false, code: 'publisher-mismatch', publisher: read.bundle.publisher, keyPublisher: key.publisher };
		}
		let signature;
		try {
			signature = new Uint8Array(await subtle.sign({ name: ALGORITHM }, key.privateKey, read.bytes));
			const verified = await subtle.verify({ name: ALGORITHM }, await importPublicKey(subtle, key.raw), signature, read.bytes);
			if (!verified) return { ok: false, code: 'not-signing-key' };
		} catch (error) {
			return { ok: false, code: 'unsupported' };
		}
		const envelope = {
			format: SIGNED_FORMAT,
			version: SIGNED_VERSION,
			publisher: key.publisher,
			keyId: key.keyId,
			algorithm: ALGORITHM,
			signature: encodeBase64(signature),
			bundle: encodeBase64(read.bytes),
		};
		return {
			ok: true,
			envelope,
			text: `${JSON.stringify(envelope, null, '\t')}\n`,
			bundle: read.bundle,
			keyId: key.keyId,
			sha256: await sha256Hex(subtle, read.bytes),
		};
	}

	// ---- opening a signed pack ----

	// The envelope's shape and the bytes it carries, decoded. No key is
	// consulted, so a result says only what the file claims.
	function readEnvelope(value) {
		const parsed = readJson(value);
		if (!parsed.ok || !isObject(parsed.value)) return { ok: false, code: 'not-signed-pack' };
		const envelope = parsed.value;
		if (envelope.format === BUNDLE_FORMAT) return { ok: false, code: 'unsigned' };
		if (envelope.format !== SIGNED_FORMAT) return { ok: false, code: 'not-signed-pack' };
		if (envelope.version !== SIGNED_VERSION || envelope.algorithm !== ALGORITHM) return { ok: false, code: 'unsupported-signature' };
		if (unknownKeys(envelope, ENVELOPE_FIELDS).length || !isDomain(envelope.publisher)
			|| typeof envelope.keyId !== 'string' || !HEX.test(envelope.keyId)) {
			return { ok: false, code: 'not-signed-pack' };
		}
		const signature = decodeBase64(envelope.signature);
		const bytes = decodeBase64(envelope.bundle);
		if (!signature || signature.length !== 64 || !bytes || !bytes.length) return { ok: false, code: 'tampered', publisher: envelope.publisher };
		return { ok: true, envelope, signature, bytes };
	}

	async function fetchKeyFile(fetcher, publisher) {
		const url = keyFileUrl(publisher);
		if (typeof fetcher !== 'function') return { ok: false, code: 'key-file-unreachable', url };
		let text;
		try {
			const response = await fetcher(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
			if (!response || !response.ok) return { ok: false, code: 'key-file-unreachable', url };
			text = await response.text();
		} catch (error) {
			return { ok: false, code: 'key-file-unreachable', url };
		}
		return { ok: true, text, url };
	}

	/* Open a signed pack. `options`:
	     subtle        the WebCrypto SubtleCrypto object;
	     fetch         the fetch function for the publisher's key file;
	     keyFile       a key file the person chose instead (text or object);
	     fettleVersion the version of the Auditpad reading it;
	     source        how the pack arrived (SOURCES);
	     now           the clock.
	   Resolves to { ok: true, bundle, bytes, provenance, name } or
	   { ok: false, code, ... } with what the message needs to name. */
	async function openSignedPack(value, options) {
		const opts = options || {};
		const subtle = opts.subtle;
		if (!subtle) return { ok: false, code: 'unsupported' };
		const read = readEnvelope(value);
		if (!read.ok) return read;
		const { envelope, signature, bytes } = read;
		const publisher = envelope.publisher;

		let keyFileText = opts.keyFile;
		let keyRoute = 'chosen';
		let url = keyFileUrl(publisher);
		if (keyFileText === undefined || keyFileText === null) {
			const fetched = await fetchKeyFile(opts.fetch, publisher);
			if (!fetched.ok) return { ok: false, code: fetched.code, publisher, url: fetched.url };
			keyFileText = fetched.text;
			keyRoute = 'publisher';
			url = fetched.url;
		}
		const keys = await readKeyFile(subtle, keyFileText);
		if (!keys.ok) return { ok: false, code: 'key-file-invalid', publisher, url, keyRoute, errors: keys.errors };
		if (keys.publisher !== publisher) return { ok: false, code: 'key-file-other-publisher', publisher, keyPublisher: keys.publisher, keyRoute };
		const listed = keys.keys.filter(entry => entry.keyId === envelope.keyId);
		const key = listed[0];
		if (!key) return { ok: false, code: 'key-not-listed', publisher, keyId: envelope.keyId, keyRoute };
		if (listed.some(entry => entry.status === 'revoked')) return { ok: false, code: 'key-revoked', publisher, keyId: envelope.keyId, keyRoute };

		let verified = false;
		try {
			verified = await subtle.verify({ name: ALGORITHM }, await importPublicKey(subtle, key.raw), signature, bytes);
		} catch (error) {
			return { ok: false, code: 'unsupported' };
		}
		// A key file the person chose may simply be the wrong one, so a
		// signature it does not verify says so rather than that the pack
		// was changed after the publisher signed it.
		if (!verified) return { ok: false, code: keyRoute === 'chosen' ? 'chosen-key-mismatch' : 'tampered', publisher, keyRoute };

		// Signed by the publisher's key. From here the bytes are trusted to
		// be the publisher's, so their content is read.
		const parsed = readJson(bytes);
		if (!parsed.ok || !isObject(parsed.value) || parsed.value.format !== BUNDLE_FORMAT) return { ok: false, code: 'not-bundle', publisher };
		const bundle = parsed.value;
		// Checked before the bundle's own version and fields, so a pack made
		// for a newer Auditpad names the version it needs rather than a field
		// this one has never heard of.
		// An Auditpad whose own version does not parse cannot show it meets the
		// minimum, so the pack is refused rather than let through.
		if (has(bundle, 'minFettleVersion') && parseVersion(bundle.minFettleVersion)) {
			if (!parseVersion(opts.fettleVersion)) return { ok: false, code: 'fettle-version-unknown', publisher, needs: bundle.minFettleVersion };
			if (compareVersions(bundle.minFettleVersion, opts.fettleVersion) > 0) {
				return { ok: false, code: 'needs-newer-fettle', publisher, needs: bundle.minFettleVersion, running: String(opts.fettleVersion || '') };
			}
		}
		const checked = validateBundle(bundle);
		if (!checked.ok) return { ok: false, code: 'invalid-bundle', publisher, errors: checked.errors };
		if (bundle.publisher !== publisher) return { ok: false, code: 'publisher-mismatch', publisher, bundlePublisher: bundle.publisher };

		const source = SOURCES.includes(opts.source) ? opts.source : 'file';
		const importedAt = (typeof opts.now === 'function' ? opts.now() : new Date()).toISOString();
		return {
			ok: true,
			bundle,
			bytes,
			name: bundle.name,
			keyRoute,
			provenance: {
				publisher,
				revision: bundle.revision,
				sha256: await sha256Hex(subtle, bytes),
				keyId: envelope.keyId,
				source,
				importedAt,
				...(RECORDED_KEY_ROUTES.includes(keyRoute) ? { keyRoute } : {}),
			},
		};
	}

	/* A stored or exported provenance record, checked and copied with only
	   its known fields; null when it is not one. */
	function normaliseProvenance(value) {
		if (!isObject(value)) return null;
		if (!isDomain(value.publisher) || !Number.isInteger(value.revision) || value.revision < 1
			|| typeof value.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.sha256)
			|| typeof value.keyId !== 'string' || !HEX.test(value.keyId)
			|| !SOURCES.includes(value.source)
			|| typeof value.importedAt !== 'string' || Number.isNaN(Date.parse(value.importedAt))
			|| (has(value, 'keyRoute') && !RECORDED_KEY_ROUTES.includes(value.keyRoute))) {
			return null;
		}
		const record = {};
		PROVENANCE_FIELDS.forEach(key => { if (has(value, key)) record[key] = value[key]; });
		return record;
	}

	/* The revision a newly opened pack replaces: the installed pack's, when
	   both come from the same publisher and the new pack's own revision is
	   not higher; else 0. Such a pack still loads, so a rollback needs no
	   new revision, and the confirmation names both. Revisions of different
	   publishers are unrelated numbers and are not compared. `installed` is
	   the provenance record of the pack in use, or null. */
	function replacedRevision(installed, provenance) {
		const current = normaliseProvenance(installed);
		if (!current || !isObject(provenance)) return 0;
		if (current.publisher !== provenance.publisher) return 0;
		return provenance.revision <= current.revision ? current.revision : 0;
	}

	/* The host of the AI service an organisation AI settings document
	   names, or empty when it names none. An address that is not a URL is
	   returned as written, so a message can still name it. */
	function aiServiceHost(document) {
		const address = isObject(document) && isObject(document.service) ? String(document.service.baseUrl || '') : '';
		if (!address) return '';
		try { return new URL(address).host; } catch (error) { return address; }
	}

	// The session keys a pack occupies, by the kind each holds: script.js
	// reads the question packs, profile layers, AI writing styles,
	// organisation AI settings and the provenance record at boot,
	// workbench-report-kits.js the report formats. Settings › Team
	// and the team gate both write here, and each clears every key its own
	// pack does not carry, so an earlier pack leaves nothing in force.
	const SEED_KEYS = Object.freeze({
		questionPacks: 'fettleQuestionPackDocuments',
		profileLayers: 'fettleProfileLayerDocuments',
		aiStyles: 'fettleAiStyleDocuments',
		reportKits: 'fettleReportKitDocuments',
		aiOrganisation: 'fettleAiOrganisationDocuments',
	});
	// A signed pack's provenance describes that pack's documents only, so
	// it is cleared whenever they are replaced.
	const PROVENANCE_KEY = 'fettleTeamBundleProvenance';

	/* The documents a bundle seeds into the Workbench's session keys. */
	function seedDocuments(bundle) {
		return {
			questionPacks: Array.isArray(bundle.questionPacks) ? bundle.questionPacks : [],
			profileLayers: Array.isArray(bundle.profileLayers) ? bundle.profileLayers : [],
			aiStyles: Array.isArray(bundle.aiStyles) ? bundle.aiStyles : [],
			reportKits: Array.isArray(bundle.reportKits) ? bundle.reportKits : [],
			aiOrganisation: isObject(bundle.aiOrganisation) ? [bundle.aiOrganisation] : [],
		};
	}

	function templateFromBundle(bundle) {
		if (!isObject(bundle.wordTemplate)) return null;
		return {
			name: bundle.wordTemplate.name,
			bytes: decodeBase64(bundle.wordTemplate.data),
			mapping: isObject(bundle.wordTemplate.mapping) ? bundle.wordTemplate.mapping : null,
		};
	}

	return Object.freeze({
		BUNDLE_FORMAT,
		BUNDLE_VERSION,
		SIGNED_FORMAT,
		SIGNED_VERSION,
		KEYS_FORMAT,
		KEYS_VERSION,
		SIGNING_KEY_FORMAT,
		SIGNING_KEY_VERSION,
		ALGORITHM,
		KEY_FILE_PATH,
		KEY_FILE_NAME,
		LICENCES,
		SOURCES,
		KEY_ROUTES,
		PROVENANCE_FIELDS,
		PROVENANCE_KEY,
		SEED_KEYS,
		NAME_MAX,
		aiServiceHost,
		assembleBundle,
		classifyDocument,
		compareVersions,
		createSigningKey,
		decodeBase64,
		encodeBase64,
		isDomain,
		keyFileForSigningKey,
		keyFileUrl,
		keyIdFor,
		normaliseProvenance,
		openSignedPack,
		readBundleBytes,
		readEnvelope,
		readJson,
		readKeyFile,
		readSigningKey,
		replacedRevision,
		seedDocuments,
		sha256Hex,
		signBundle,
		templateFromBundle,
		validateBundle,
		validateLayers,
	});
}));
