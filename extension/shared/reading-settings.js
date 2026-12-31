/* Auditpad - reading settings shared by the Workbench and the Scanner panel.
 *
 * A person's own stylesheet, font extension or reader mode cannot reach the
 * Scanner's side panel, and reaches the Workbench only where they have set
 * one up. These settings give both products the same few changes those tools
 * make: the font, the text size, the spacing of letters, words and lines,
 * less motion, and the colours of the light and the dark theme. The contrast
 * field survives in older settings files.
 *
 * The module holds the stored shape and its checking, and writes the settings
 * onto the root element as data-reading-*, data-light-colours and
 * data-dark-colours attributes. Each product's
 * stylesheet owns the rules those attributes select, so nothing here names a
 * font file or a colour. A default value writes no attribute, so a page with
 * no stored settings renders exactly as it does without this module.
 *
 * The text size is a percentage of the browser's own size and never goes
 * below 100: the browser's default and minimum font sizes and its zoom keep
 * working, and this setting only adds to them.
 *
 * Loaded by a script element that carries data-reading-storage-key, the
 * module reads that key from localStorage and applies it at once, before the
 * page paints. The Scanner panel keeps its settings in extension storage, so
 * it loads the module without the attribute and applies them itself.
 */
(function (root, factory) {
	const api = factory();
	if (typeof module === 'object' && module.exports) {
		module.exports = api;
	} else {
		root.ReadingSettings = api;
	}
	if (typeof document !== 'undefined') {
		api.applyStored(document);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function readingSettings(panel) {
	'use strict';

	const FONTS = Object.freeze(['default', 'device', 'browser']);
	const TEXT_SIZES = Object.freeze([100, 112.5, 125, 150, 175, 200, 250, 300, 400]);
	const SPACINGS = Object.freeze(['default', 'wider', 'widest']);
	const MOTIONS = Object.freeze(['system', 'reduce']);
	const CONTRASTS = Object.freeze(['system', 'more']);
	// The colours a person picks for the light theme and for the dark one.
	// palettes.css holds the values; the first of each is the stylesheet's own.
	const LIGHT_COLOURS = Object.freeze(['white', 'cream', 'sage', 'sky']);
	const DARK_COLOURS = Object.freeze(['graphite', 'black', 'slate', 'charcoal']);

	const DEFAULTS = Object.freeze({
		font: 'default',
		textSize: 100,
		spacing: 'default',
		motion: 'system',
		contrast: 'system',
		lightColours: 'white',
		darkColours: 'graphite',
	});

	const STORAGE_KEY_ATTRIBUTE = 'data-reading-storage-key';

	function oneOf(list, value, fallback) {
		return list.indexOf(value) === -1 ? fallback : value;
	}

	/**
	 * The full settings object for any stored value. A JSON string is read
	 * first, because the Workbench stores text. Anything unreadable, and any
	 * field outside its list, takes the default, so an old or hand-edited
	 * record never leaves the interface unreadable.
	 */
	function normalise(value) {
		let source = value;
		if (typeof source === 'string') {
			try {
				source = JSON.parse(source);
			} catch (error) {
				source = null;
			}
		}
		if (!source || typeof source !== 'object' || Array.isArray(source)) {
			source = {};
		}
		return {
			font: oneOf(FONTS, source.font, DEFAULTS.font),
			// Only a number or its text is converted: a nested value from a
			// hand-edited file can make the conversion throw.
			textSize: oneOf(TEXT_SIZES, ['number', 'string'].includes(typeof source.textSize) ? Number(source.textSize) : NaN, DEFAULTS.textSize),
			spacing: oneOf(SPACINGS, source.spacing, DEFAULTS.spacing),
			motion: oneOf(MOTIONS, source.motion, DEFAULTS.motion),
			contrast: oneOf(CONTRASTS, source.contrast, DEFAULTS.contrast),
			lightColours: oneOf(LIGHT_COLOURS, source.lightColours, DEFAULTS.lightColours),
			darkColours: oneOf(DARK_COLOURS, source.darkColours, DEFAULTS.darkColours),
		};
	}

	function isDefault(value) {
		const settings = normalise(value);
		return Object.keys(DEFAULTS).every(key => settings[key] === DEFAULTS[key]);
	}

	/**
	 * The attribute each setting writes, with null where the setting is at
	 * its default and the attribute must be absent.
	 */
	function attributesFor(value) {
		const settings = normalise(value);
		return {
			'data-reading-font': settings.font === DEFAULTS.font ? null : settings.font,
			'data-reading-size': settings.textSize === DEFAULTS.textSize ? null : String(settings.textSize),
			'data-reading-spacing': settings.spacing === DEFAULTS.spacing ? null : settings.spacing,
			'data-reading-motion': settings.motion === DEFAULTS.motion ? null : settings.motion,
			'data-reading-contrast': settings.contrast === DEFAULTS.contrast ? null : settings.contrast,
			'data-light-colours': settings.lightColours === DEFAULTS.lightColours ? null : settings.lightColours,
			'data-dark-colours': settings.darkColours === DEFAULTS.darkColours ? null : settings.darkColours,
		};
	}

	/** Write the settings onto a root element and return what was applied. */
	function apply(rootElement, value) {
		const settings = normalise(value);
		if (!rootElement || typeof rootElement.setAttribute !== 'function') {
			return settings;
		}
		const attributes = attributesFor(settings);
		Object.keys(attributes).forEach(name => {
			if (attributes[name] === null) {
				rootElement.removeAttribute(name);
			} else {
				rootElement.setAttribute(name, attributes[name]);
			}
		});
		return settings;
	}

	/**
	 * Apply the settings kept in localStorage under the key the loading
	 * script element names. Without that attribute, or where storage cannot
	 * be read, nothing changes.
	 */
	function applyStored(doc) {
		const script = doc && doc.currentScript;
		const key = script && typeof script.getAttribute === 'function'
			? script.getAttribute(STORAGE_KEY_ATTRIBUTE)
			: null;
		if (!key || !doc.documentElement) {
			return null;
		}
		let stored = null;
		try {
			stored = doc.defaultView.localStorage.getItem(key);
		} catch (error) {
			stored = null;
		}
		return apply(doc.documentElement, stored);
	}

	/**
	 * Whether motion should be reduced in a window: the person's setting
	 * here, or their system preference. Script that starts an animation asks
	 * this instead of the media query alone.
	 */
	function motionReduced(win) {
		if (!win || !win.document || !win.document.documentElement) {
			return false;
		}
		if (win.document.documentElement.getAttribute('data-reading-motion') === 'reduce') {
			return true;
		}
		return typeof win.matchMedia === 'function'
			&& win.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	return Object.freeze({
		...(panel ? {} : { panel: readingSettings(true) }),
		DEFAULTS,
		FONTS,
		TEXT_SIZES,
		SPACINGS,
		MOTIONS,
		CONTRASTS,
		LIGHT_COLOURS,
		DARK_COLOURS,
		STORAGE_KEY_ATTRIBUTE,
		normalise,
		isDefault,
		attributesFor,
		apply,
		applyStored,
		motionReduced,
	});
}));
