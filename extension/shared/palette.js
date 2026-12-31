/* Auditpad Scanner — palette for injected surfaces.
 *
 * The side panel owns its colours as CSS custom properties. The surfaces the
 * Scanner injects into the page under test cannot: they are built from
 * JavaScript, inside a closed shadow root or as inline styles, and must not
 * inherit anything from the host page. Custom properties defined on the page
 * would be reachable by page CSS, which is exactly what these surfaces are
 * built to avoid.
 *
 * So the ownership lives here instead. Every colour the card, the capture
 * overlays and the helper instrumentation draw comes from this table, named by
 * role. One table owns every injected colour, so the card, the overlays and
 * the helpers cannot drift apart, focus rings included.
 *
 * The card is themed: it follows the panel's stored theme preference, so its
 * colours arrive as two complete named sets (cardDark, cardLight) that the
 * card resolves between. The overlay, annotation, badge and highlight roles
 * are NOT themed - they are baked into evidence screenshots, which have to
 * keep reading the same whatever the auditor's theme is. The highlight and
 * annotation roles follow the auditor's annotation settings instead
 * (annotationStyle below), never the theme: the values here are the
 * defaults those settings start from.
 *
 * These values are the injected surfaces' own and do not follow the side
 * panel's tokens: the surfaces sit on arbitrary sites, where the yellow ring
 * with its dark hairline stays visible on any brand colour. The fast check's token comparison (node tools/sync-mirrors.js
 * --check) leaves this file out on purpose, so a panel token change does not
 * reach it. extension/tests/smoke_injected_surfaces.js keeps every injected
 * colour in this table, but nothing measures the pairs' contrast: measure a
 * changed pair in both sets by hand.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(() => require('./helpers.js'));
	} else {
		root.ScannerPalette = factory(() => root.ScannerHelpers);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (hexTools) {
	'use strict';

	/* --- Injected card, two named sets.
	 *
	 * The card follows the panel's stored theme preference, so it needs the
	 * same roles in both schemes. Each set is complete and self-contained -
	 * the card resolves one of them and builds its whole stylesheet from it,
	 * so a role can never be half-themed.
	 *
	 * Role notes that apply to both sets:
	 * - `outerBorder` is the card's own boundary against the host page, and
	 *   is the one role whose two values differ in kind: dark takes the
	 *   ordinary divider colour, light takes the control boundary, so the
	 *   card cannot camouflage into a pale page.
	 * - `ring` with `ringOutline` is the injected surfaces' focus
	 *   construction (the panel and the Workbench set theirs in tokens): the
	 *   yellow with a hairline just outside it, drawn as one composite
	 *   outline. The card applies it on :focus rather than :focus-visible -
	 *   its single deviation, since it owns no polyfill.
	 * - `answered` is both the "this check is answered" colour and the card's
	 *   accent; `accentFill` under `textOnAccent` is its one filled action.
	 *   `accentHoverFill` under `accentHoverText` is that action's hover: the
	 *   two schemes move the fill in opposite directions (dark lightens,
	 *   light darkens), so the text over it is a role of its own rather than
	 *   a shared value that would fail in one of them.
	 * - `shadow` stays in both sets: the card really does layer over a page.
	 */
	var CARD_DARK = {
		bg: '#13161a',
		surface: '#1d2126',
		text: '#edf0f3',
		textMuted: '#a5aeb8',
		border: '#454d57',
		borderStrong: '#79828e',
		outerBorder: '#454d57',
		shadow: 'rgba(0, 0, 0, 0.45)',
		ring: '#f5c000',
		ringOutline: 'rgba(255, 255, 255, 0.72)',
		answered: '#6ea1ff',
		accentFill: '#3a72d8',
		textOnAccent: '#ffffff',
		accentHoverFill: '#6ea1ff',
		accentHoverText: '#13161a',
	};

	var CARD_LIGHT = {
		bg: '#f2f3f5',
		surface: '#ffffff',
		text: '#1a1d21',
		textMuted: '#555d66',
		border: '#d5d9de',
		borderStrong: '#6f7884',
		outerBorder: '#6f7884',
		shadow: 'rgba(0, 0, 0, 0.20)',
		ring: '#f5c000',
		ringOutline: 'rgba(0, 0, 0, 0.6)',
		answered: '#2563eb',
		accentFill: '#2563eb',
		textOnAccent: '#ffffff',
		accentHoverFill: '#1d4ed8',
		accentHoverText: '#ffffff',
	};

	var PALETTE = {
		cardDark: Object.freeze(CARD_DARK),
		cardLight: Object.freeze(CARD_LIGHT),

		// --- Capture and annotation overlays, drawn over the page in light.
		overlayBg: '#ffffff',
		overlayText: '#1a1d21',
		overlayBorder: '#6f7884',
		overlayShadow: 'rgba(0, 0, 0, 0.35)',
		overlayCodeBg: '#eceef1',
		// The code strip's own text, and the boundary it draws when it needs
		// one. Measured as text against the strip fill.
		overlayCodeBorder: '#555d66',
		overlayScrim: 'rgba(17, 24, 39, 0.15)',
		overlayInverseBg: '#1f2937',
		overlayInverseText: '#f9fafb',

		// Badges and chips drawn on the page.
		badgeBg: '#1f2937',
		badgeText: '#ffffff',
		recorderInk: '#000000',

		// --- The single instrumentation highlight. Element outlines, the walker
		// cursor, the region-selection rectangle and the
		// target-size failure box are all the same "this is the element in
		// question" signal, so they are all one colour, chosen to be unlikely to
		// occur in page content. The white glow keeps it visible on any
		// background - the highlight alone cannot be relied on for contrast.
		highlight: '#c026d3',
		highlightGlow: '#ffffff',
		highlightFill: 'rgba(255, 255, 255, 0.15)',

		// Drop shadow under badges and chips drawn on the page.
		badgeShadow: 'rgba(0, 0, 0, 0.4)',

		// --- The contrast sampler's calibration swatch. Two measurement
		// values, not a theme role: the sampler paints them into the page,
		// reads them back out of the capture, and treats any difference as
		// evidence that the pixels are not the author's. They must stay
		// non-greyscale and different from each other in every channel, so a
		// channel swap or a gamma shift cannot hide in them, and they must
		// never be themed or the calibration would compare a colour against
		// itself. The swatch is 16 x 8 px, aria-hidden and present only
		// between two captures.
		calibrationA: '#4080c0',
		calibrationB: '#c04080',
	};

	/* --- The auditor's annotation settings.
	 *
	 * Stored in panelSettings as two plain objects. Each field is checked on
	 * its own, so one bad field falls back to its default without taking the
	 * others with it. The presets are the Okabe-Ito colours plus the
	 * Scanner's magenta; each reads on white or on black, and the dark band
	 * drawn outside every box covers the side it does not. */
	var ANNOTATION_PRESETS = Object.freeze({
		magenta: '#c026d3',
		blue: '#0072B2',
		vermillion: '#D55E00',
		orange: '#E69F00',
		skyBlue: '#56B4E9',
	});
	var ANNOTATION_COLOURS = Object.freeze(Object.keys(ANNOTATION_PRESETS).concat(['custom']));
	var ANNOTATION_THICKNESSES = Object.freeze([2, 3, 4, 6]);
	var ANNOTATION_LINES = Object.freeze(['solid', 'dashed']);
	var CARD_POSITIONS = Object.freeze(['auto', 'aboveStart', 'aboveEnd', 'belowStart', 'belowEnd']);
	var CARD_DETAILS = Object.freeze(['detailed', 'compact']);
	var CARD_SCHEMES = Object.freeze(['light', 'dark']);
	// Chip sources in the order the strip shows them.
	var CARD_CHIPS = Object.freeze(['criterion', 'bestPractice', 'rule', 'element', 'page', 'tool', 'date']);
	var CHIPS_ON = Object.freeze(['criterion', 'bestPractice', 'rule', 'date']);

	var ANNOTATION_STYLE_DEFAULTS = Object.freeze({ colour: 'magenta', custom: '', thickness: 3, line: 'solid' });
	var ANNOTATION_CARD_DEFAULTS = Object.freeze({
		position: 'auto',
		detail: 'detailed',
		scheme: 'light',
		accent: false,
		chips: Object.freeze(CARD_CHIPS.reduce(function (out, key) { out[key] = CHIPS_ON.indexOf(key) !== -1; return out; }, {})),
	});

	// The band drawn just outside every box, so a light highlight still
	// reads against a light page. Badge text on the highlight picks between
	// this and white, whichever contrasts more.
	var HIGHLIGHT_BAND = '#1a1d21';
	var ON_LIGHT = '#ffffff';

	// The dark card scheme. Each text pair is measured at 4.5:1 or more and
	// the border at 3:1 against the ground.
	var ANNOTATION_CARD_DARK = Object.freeze({
		bg: '#1f2937',
		text: '#f9fafb',
		border: '#8b95a1',
		codeBg: '#111827',
		codeText: '#d1d5db',
		chipBg: '#f9fafb',
		chipText: '#1f2937',
	});
	var ANNOTATION_CARD_LIGHT = Object.freeze({
		bg: PALETTE.overlayBg,
		text: PALETTE.overlayText,
		border: PALETTE.overlayBorder,
		codeBg: PALETTE.overlayCodeBg,
		codeText: PALETTE.overlayCodeBorder,
		chipBg: PALETTE.badgeBg,
		chipText: PALETTE.badgeText,
	});

	var isPlainObject = function (value) {
		return !!value && typeof value === 'object' && !Array.isArray(value)
			&& (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
	};
	var own = function (value, key) { return Object.prototype.hasOwnProperty.call(value, key); };
	var pick = function (value, key, allowed, fallback) {
		return own(value, key) && allowed.indexOf(value[key]) !== -1 ? value[key] : fallback;
	};

	function validHex(value) {
		var tools = null;
		try { tools = hexTools(); } catch (err) { tools = null; }
		if (!tools || typeof value !== 'string' || !tools.isHexColour(value)) return '';
		return tools.canonicalHex(value) || '';
	}

	function normaliseAnnotationStyle(value) {
		var source = isPlainObject(value) ? value : {};
		var d = ANNOTATION_STYLE_DEFAULTS;
		return {
			colour: pick(source, 'colour', ANNOTATION_COLOURS, d.colour),
			custom: own(source, 'custom') ? validHex(source.custom) : d.custom,
			thickness: pick(source, 'thickness', ANNOTATION_THICKNESSES, d.thickness),
			line: pick(source, 'line', ANNOTATION_LINES, d.line),
		};
	}

	function normaliseAnnotationCard(value) {
		var source = isPlainObject(value) ? value : {};
		var d = ANNOTATION_CARD_DEFAULTS;
		var chipsIn = own(source, 'chips') && isPlainObject(source.chips) ? source.chips : {};
		var chips = {};
		CARD_CHIPS.forEach(function (key) {
			chips[key] = own(chipsIn, key) && typeof chipsIn[key] === 'boolean' ? chipsIn[key] : d.chips[key];
		});
		return {
			position: pick(source, 'position', CARD_POSITIONS, d.position),
			detail: pick(source, 'detail', CARD_DETAILS, d.detail),
			scheme: pick(source, 'scheme', CARD_SCHEMES, d.scheme),
			accent: own(source, 'accent') && typeof source.accent === 'boolean' ? source.accent : d.accent,
			chips: chips,
		};
	}

	function luminance(hex) {
		var n = parseInt(hex.slice(1), 16);
		var channel = function (c) {
			var v = c / 255;
			return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
		};
		return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
	}

	/** Contrast ratio of two #rrggbb colours, 1 to 21. */
	function contrastRatio(a, b) {
		var la = luminance(a);
		var lb = luminance(b);
		return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
	}

	/* The look every drawn mark and card takes, from the stored settings
	 * (`annotationStyle` and `annotationCard`, or a settings object holding
	 * them). The defaults reproduce the palette above exactly. A custom
	 * colour with no valid hex draws the default colour. */
	function annotationStyle(settings) {
		var source = isPlainObject(settings) ? settings : {};
		var style = normaliseAnnotationStyle(source.annotationStyle);
		var card = normaliseAnnotationCard(source.annotationCard);
		var hex = style.colour === 'custom'
			? (style.custom || PALETTE.highlight)
			: ANNOTATION_PRESETS[style.colour];
		if (style.colour === ANNOTATION_STYLE_DEFAULTS.colour) hex = PALETTE.highlight;
		var onColour = contrastRatio(hex, HIGHLIGHT_BAND) > contrastRatio(hex, ON_LIGHT) ? HIGHLIGHT_BAND : ON_LIGHT;
		var scheme = card.scheme === 'dark' ? ANNOTATION_CARD_DARK : ANNOTATION_CARD_LIGHT;
		return Object.freeze({
			colour: style.colour,
			custom: style.custom,
			hex: hex,
			glow: PALETTE.highlightGlow,
			fill: PALETTE.highlightFill,
			band: HIGHLIGHT_BAND,
			onColour: onColour,
			thickness: style.thickness,
			line: style.line,
			card: Object.freeze({
				position: card.position,
				detail: card.detail,
				scheme: card.scheme,
				accent: card.accent,
				chips: Object.freeze(card.chips),
				bg: scheme.bg,
				text: scheme.text,
				border: scheme.border,
				codeBg: scheme.codeBg,
				codeText: scheme.codeText,
				chipBg: scheme.chipBg,
				chipText: scheme.chipText,
			}),
		});
	}

	/* True when a custom colour sits under 3:1 against both white and the
	 * dark band, so neither side of the box carries it. */
	function annotationColourIsFaint(hex) {
		var canonical = validHex(hex);
		if (!canonical) return false;
		return contrastRatio(canonical, ON_LIGHT) < 3 && contrastRatio(canonical, HIGHLIGHT_BAND) < 3;
	}

	/* The chips one card shows, chosen by each tag's source and never by its
	 * text: `sourced` tags ({ source, text }) kept where the card settings
	 * turn their source on, with the element, page and tool chips from
	 * `extras` added before the date. */
	function annotationChipTexts(sourced, settings, extras) {
		var chips = annotationStyle(settings).card.chips;
		var more = extras || {};
		var out = [];
		var dated = [];
		(Array.isArray(sourced) ? sourced : []).forEach(function (tag) {
			if (tag && typeof tag === 'object') (tag.source === 'date' ? dated : out).push(tag);
		});
		['element', 'page', 'tool'].forEach(function (source) {
			var text = String(more[source] || '').trim().slice(0, 80);
			if (text) out.push({ source: source, text: text });
		});
		return out.concat(dated)
			.filter(function (tag) { return chips[tag.source] === true; })
			.map(function (tag) { return String(tag.text); });
	}

	// Keep the whole chord in one cap. Only the displayed name changes,
	// never the binding or aria-keyshortcuts.
	PALETTE.keyLabel = chord => String(chord).replace(/\+(?=.)/g, ' ');
	PALETTE.keyCap = function (doc, chord) {
		const cap = doc.createElement('kbd');
		cap.textContent = PALETTE.keyLabel(chord);
		return cap;
	};
	PALETTE.keyCapCSS = function (set) {
		return `kbd { display: inline-block; max-width: 100%; box-sizing: border-box; padding: 0 8px;
			font: inherit; font-weight: 600; color: ${set.text}; background: ${set.surface};
			border: 1px solid ${set.borderStrong}; border-radius: 6px; white-space: normal; overflow-wrap: anywhere; }`;
	};

	PALETTE.highlightBand = HIGHLIGHT_BAND;
	PALETTE.annotationPresets = ANNOTATION_PRESETS;
	PALETTE.annotationColours = ANNOTATION_COLOURS;
	PALETTE.annotationThicknesses = ANNOTATION_THICKNESSES;
	PALETTE.annotationLines = ANNOTATION_LINES;
	PALETTE.cardPositions = CARD_POSITIONS;
	PALETTE.cardDetails = CARD_DETAILS;
	PALETTE.cardSchemes = CARD_SCHEMES;
	PALETTE.cardChips = CARD_CHIPS;
	PALETTE.annotationStyleDefaults = ANNOTATION_STYLE_DEFAULTS;
	PALETTE.annotationCardDefaults = ANNOTATION_CARD_DEFAULTS;
	PALETTE.normaliseAnnotationStyle = normaliseAnnotationStyle;
	PALETTE.normaliseAnnotationCard = normaliseAnnotationCard;
	PALETTE.annotationStyle = annotationStyle;
	PALETTE.annotationColourIsFaint = annotationColourIsFaint;
	PALETTE.annotationChipTexts = annotationChipTexts;
	PALETTE.contrastRatio = contrastRatio;

	/** Freeze so an injected surface cannot mutate the shared table. */
	return Object.freeze(PALETTE);
}));
