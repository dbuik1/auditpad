/* Auditpad Workbench — profile layer composition.
   The neutral defaults live in the question bank (DEFAULT_CONTENT_PROFILE);
   this module layers versioned override documents on top of them:
   jurisdiction, then organisation, then audit, most specific last. Every
   document is validated before it can contribute a value — an override can
   only set the typed values the question bank defines for it, so no
   profile can reach a normative WCAG check, a compatibility identifier or
   the audit schema. Composition reports where each effective value came
   from, so a policy is always attributable to the layer that set it.
   Loads after question-bank.js. UMD: browser global `WorkbenchProfile`,
   module in Node (tests/js/smoke_profile_layers.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./question-bank.js'));
	} else {
		root.WorkbenchProfile = factory(root.AuditQuestionBank);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (AuditQuestionBank) {
	'use strict';

	const PROFILE_SCHEMA = 'fettle-profile';
	const PROFILE_SCHEMA_VERSION = 1;
	// Precedence order, least to most specific. The neutral defaults are not
	// a document: they are the question bank's built-in profile, always
	// present underneath.
	const PROFILE_LAYERS = Object.freeze(['jurisdiction', 'organisation', 'audit']);

	const DOCUMENT_KEYS = Object.freeze(['schema', 'schemaVersion', 'layer', 'id', 'values']);

	function validateProfileDocument(document, options) {
		const errors = [];
		const value = document && typeof document === 'object' && !Array.isArray(document) ? document : null;
		if (!value) return { ok: false, errors: ['a profile document must be an object'] };
		if (value.schema !== PROFILE_SCHEMA) errors.push(`schema must be "${PROFILE_SCHEMA}"`);
		if (value.schemaVersion !== PROFILE_SCHEMA_VERSION) errors.push(`schemaVersion must be ${PROFILE_SCHEMA_VERSION}`);
		if (!PROFILE_LAYERS.includes(value.layer)) errors.push(`layer must be one of: ${PROFILE_LAYERS.join(', ')}`);
		if (!String(value.id || '').trim()) errors.push('id must be a non-empty string');
		Object.keys(value).forEach(key => {
			if (!DOCUMENT_KEYS.includes(key)) errors.push(`unknown document field: ${key}`);
		});
		const values = value.values;
		if (!values || typeof values !== 'object' || Array.isArray(values)) {
			errors.push('values must be an object');
			return { ok: false, errors };
		}
		if (!Object.keys(values).length) errors.push('values must set at least one value');
		const definitions = AuditQuestionBank.PROFILE_VALUE_DEFINITIONS;
		// Own-property check: inherited names such as constructor or toString
		// must not pass as defined profile values.
		Object.keys(values).forEach(key => {
			if (!Object.prototype.hasOwnProperty.call(definitions, key)) errors.push(`unknown profile value: ${key}`);
		});
		if (!errors.length) {
			// Deep value validation is the question bank's: the same rules that
			// guard the running product guard the document.
			try {
				AuditQuestionBank.effectiveContentProfile({ id: value.id, values }, options);
			} catch (error) {
				errors.push(error && error.message ? error.message : String(error));
			}
		}
		return { ok: !errors.length, errors };
	}

	function composeProfileLayers(documents, options) {
		const input = Array.isArray(documents) ? documents : [];
		const errors = [];
		const byLayer = new Map();
		input.forEach((document, index) => {
			const result = validateProfileDocument(document, options);
			if (!result.ok) {
				result.errors.forEach(message => errors.push(`document ${index + 1}: ${message}`));
				return;
			}
			if (byLayer.has(document.layer)) {
				errors.push(`document ${index + 1}: duplicate ${document.layer} layer (already supplied by ${byLayer.get(document.layer).id})`);
				return;
			}
			byLayer.set(document.layer, document);
		});
		if (errors.length) return { ok: false, errors };

		const neutral = AuditQuestionBank.DEFAULT_CONTENT_PROFILE;
		const mergedValues = {};
		const provenance = {};
		const layers = [];
		let effectiveId = neutral.id;
		PROFILE_LAYERS.forEach(layer => {
			const document = byLayer.get(layer);
			if (!document) return;
			layers.push({ layer, id: document.id });
			effectiveId = document.id;
			Object.keys(document.values).forEach(key => {
				mergedValues[key] = document.values[key];
				provenance[key] = { layer, id: document.id };
			});
		});
		Object.keys(neutral.values).forEach(key => {
			if (!provenance[key]) provenance[key] = { layer: 'neutral', id: neutral.id };
		});
		const profile = AuditQuestionBank.effectiveContentProfile({ id: effectiveId, values: mergedValues }, options);
		return {
			ok: true,
			profile,
			layers: Object.freeze(layers.map(entry => Object.freeze(entry))),
			provenance: Object.freeze(Object.fromEntries(
				Object.entries(provenance).map(([key, from]) => [key, Object.freeze(Object.assign({}, from))])
			)),
		};
	}

	// ---- Accent colour overrides ----
	// A profile may override the accent pair only, and only after the pair
	// passes AA contrast against the Workbench's real theme surfaces. The
	// caller supplies those surfaces (computed at boot in the browser,
	// parsed from the stylesheet in the smokes), so the check always runs
	// against the colours actually in use. WCAG 2.x relative-luminance
	// contrast, on the six-digit hex values the profile shape guarantees.
	const ACCENT_CONTRAST_MINIMUM = 4.5;

	function parseHexColour(value) {
		const text = String(value || '').trim().toLowerCase();
		const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(text);
		const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
		const parts = long ? long.slice(1) : (short ? short.slice(1).map(c => c + c) : null);
		if (!parts) return null;
		return parts.map(part => parseInt(part, 16) / 255);
	}

	function relativeLuminance(channels) {
		const [r, g, b] = channels.map(c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}

	function contrastRatio(first, second) {
		const a = parseHexColour(first);
		const b = parseHexColour(second);
		if (!a || !b) return null;
		const lighter = Math.max(relativeLuminance(a), relativeLuminance(b));
		const darker = Math.min(relativeLuminance(a), relativeLuminance(b));
		return (lighter + 0.05) / (darker + 0.05);
	}

	function validateAccentColours(accentColours, surfaces) {
		let colours;
		try {
			colours = AuditQuestionBank.createAccentColours(accentColours);
		} catch (error) {
			return { ok: false, errors: [error && error.message ? error.message : String(error)] };
		}
		const errors = [];
		['light', 'dark'].forEach(theme => {
			const surface = surfaces && surfaces[theme];
			if (!surface || !Array.isArray(surface.backgrounds) || !surface.backgrounds.length || !surface.onFill) {
				errors.push(`${theme}: theme surfaces must supply backgrounds and the on-fill text colour`);
				return;
			}
			surface.backgrounds.forEach(background => {
				const value = contrastRatio(colours[theme].accent, background);
				if (value === null) errors.push(`${theme}: background ${background} is not a hex colour`);
				else if (value < ACCENT_CONTRAST_MINIMUM) {
					errors.push(`${theme}: accent ${colours[theme].accent} on ${background} is ${value.toFixed(2)}:1 and needs ${ACCENT_CONTRAST_MINIMUM}:1`);
				}
			});
			const fill = contrastRatio(surface.onFill, colours[theme].accentFill);
			if (fill === null) errors.push(`${theme}: on-fill colour ${surface.onFill} is not a hex colour`);
			else if (fill < ACCENT_CONTRAST_MINIMUM) {
				errors.push(`${theme}: text ${surface.onFill} on accent fill ${colours[theme].accentFill} is ${fill.toFixed(2)}:1 and needs ${ACCENT_CONTRAST_MINIMUM}:1`);
			}
		});
		return errors.length ? { ok: false, errors } : { ok: true, colours };
	}

	return {
		PROFILE_SCHEMA,
		PROFILE_SCHEMA_VERSION,
		PROFILE_LAYERS,
		ACCENT_CONTRAST_MINIMUM,
		validateProfileDocument,
		composeProfileLayers,
		contrastRatio,
		validateAccentColours,
	};
}));
