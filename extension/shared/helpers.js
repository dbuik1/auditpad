/* Auditpad Scanner — guided manual helper definitions and logic.
   Every manual test helper (the ones HELPER_ORDER lists, and the site-wide
   consistency presets) routes its evidence through the SAME pipeline as
   scan results: a helper outcome the auditor logs becomes an ordinary
   Scanner-shape finding (status
   'violation'), so export, dedupe and follow-up actions need no new
   plumbing. (A ZOOM-based reflow assistant, helper id 'reflow', was built
   and then removed — tab zooming behaved inconsistently and added little
   over zooming the browser by hand; the automated 320 px reflow scan in
   reflow-scan.js took its place, and the 'reflow320' walkthrough below is
   its by-eye companion, built on a real resized window rather than zoom.)
   Pure logic — no browser APIs — smoke-testable in Node. Loadable in the
   browser (global `ScannerHelpers`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./wcag.js'), require('./finding.js'), () => require('./copy.js'));
	} else {
		root.ScannerHelpers = factory(root.ScannerWcag, root.ScannerFinding, () => root.ScannerContent);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerWcag, ScannerFinding, copy) {
	'use strict';

	const TOOL_NAME = ScannerFinding.TOOL_NAME;

	// WCAG 1.4.12 Text Spacing minima, as multiples of font size.
	const TEXT_SPACING_METRICS = {
		lineHeight: 1.5,
		paragraphSpacingEm: 2,
		letterSpacingEm: 0.12,
		wordSpacingEm: 0.16,
	};

	/* The style override the text-spacing helper injects — the standard SC
	   1.4.12 test: users must be able to apply these values with no loss of
	   content or functionality. */
	function textSpacingCss() {
		return [
			`* { line-height: ${TEXT_SPACING_METRICS.lineHeight} !important;`,
			`letter-spacing: ${TEXT_SPACING_METRICS.letterSpacingEm}em !important;`,
			`word-spacing: ${TEXT_SPACING_METRICS.wordSpacingEm}em !important; }`,
			`p { margin-bottom: ${TEXT_SPACING_METRICS.paragraphSpacingEm}em !important; }`,
		].join(' ');
	}

	/* ---- Page views ----
	   The ways the panel can show the audited page. Red-blind, green-blind and
	   blue-blind are approximations for checking reliance on colour: the
	   matrices are Machado, Oliveira and Fernandes (2009), "A Physiologically-
	   based Model for Simulation of Color Vision Deficiency", IEEE TVCG 15(6),
	   at severity 1.0, and they are defined on linear light, so the filter must
	   run in linearRGB. Rows are the red, green and blue outputs. */
	const PAGE_VIEW_MODES = Object.freeze(['greyscale', 'protanopia', 'deuteranopia', 'tritanopia', 'blur']);
	const PAGE_VIEW_MATRICES = Object.freeze({
		protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
		deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
		tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
	});
	const PAGE_VIEW_BLUR_PX = 2;

	// The feColorMatrix `values` for a colour-vision view, or null for any other mode.
	function pageViewMatrix(mode) {
		const rows = Object.prototype.hasOwnProperty.call(PAGE_VIEW_MATRICES, mode) ? PAGE_VIEW_MATRICES[mode] : null;
		if (!rows) return null;
		return rows.map(row => `${row.join(' ')} 0 0`).concat('0 0 0 1 0').join(' ');
	}

	// The CSS `filter` value for a mode, or '' for a mode that is not a view.
	// A colour-vision view refers to the SVG filter named `filterId`.
	function pageViewFilter(mode, filterId) {
		if (mode === 'greyscale') return 'grayscale(100%)';
		if (mode === 'blur') return `blur(${PAGE_VIEW_BLUR_PX}px)`;
		return pageViewMatrix(mode) ? `url(#${filterId})` : '';
	}

	/* ---- Display changes ----
	   What a person does when they set their own colours, font and text weight
	   in the browser, so the auditor can see the page as they do. A settings
	   object is `{ colours, own, font, bold }`: `colours` is one of
	   DISPLAY_COLOUR_IDS, `own` holds the three hex values and is set only for
	   'own', `font` is one of DISPLAY_FONT_IDS and `bold` is a boolean. The
	   page's own settings are `{ colours: 'page', own: null, font: 'page',
	   bold: false }`. */
	const DISPLAY_COLOUR_IDS = Object.freeze(['page', 'whiteOnBlack', 'blackOnCream', 'yellowOnBlack', 'inverted', 'own']);
	const DISPLAY_FONT_IDS = Object.freeze(['page', 'sansSerif', 'serif']);
	const LEGACY_DISPLAY_FONT_FAMILY = Object.freeze({ sansSerif: 'sans-serif', serif: 'serif' });
	const DISPLAY_FONT_FAMILY = Object.freeze({ sansSerif: 'Arial, sans-serif', serif: '"Times New Roman", serif' });

	// The colour schemes the auditor chooses between, as `{ text, background, links }`.
	const DISPLAY_SCHEMES = Object.freeze({
		whiteOnBlack: Object.freeze({ text: '#FFFFFF', background: '#000000', links: '#FFFF00' }),
		blackOnCream: Object.freeze({ text: '#000000', background: '#FFF8E1', links: '#0000EE' }),
		yellowOnBlack: Object.freeze({ text: '#FFEB3B', background: '#000000', links: '#FFFFFF' }),
	});
	const DISPLAY_OWN_DEFAULTS = Object.freeze({ background: '#1B1B1B', text: '#F2F2F2', links: '#FFD60A' });

	/* Every node the Scanner puts on the page, by id. The display rules leave
	   these and everything inside them alone, so overlays, outlines, markers
	   and labels keep the look the Scanner gave them. */
	const OWN_NODE_IDS = Object.freeze([
		'__a11y-scanner-card', '__a11y-scanner-card-notice', '__a11y-scanner-overlay', '__a11y-scanner-walker-outline',
		'__a11y-scanner-region', '__a11y-scanner-contrast-swatch',
		'__a11y-scanner-helper-overlay', '__a11y-scanner-helper-annotation', '__a11y-scanner-helper-pulse',
		'__a11y-scanner-recording-bar', '__a11y-scanner-inspect-outline',
		'__a11y-scanner-spacing-style', '__a11y-scanner-page-view-style', '__a11y-scanner-page-view-svg',
		'__a11y-scanner-page-view-filter', '__a11y-scanner-display-style',
	]);

	/* The attribute on the top-level nodes of every shadow tree the Scanner puts
	   on the page. User-origin rules apply inside shadow trees, where a host's
	   id excludes nothing, so the display rules skip a marked node and what is
	   inside it. content/card.js and content/helpers.js carry the same literal. */
	const OWN_NODE_ATTRIBUTE = 'data-a11y-scanner-own';

	// A colour as # and three or six hex digits.
	function isHexColour(value) {
		return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
	}

	// #rgb and #rrggbb in any case as #RRGGBB; anything else is null.
	function canonicalHex(value) {
		if (!isHexColour(value)) return null;
		const digits = value.slice(1).toUpperCase();
		return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`;
	}

	/* The one shape every consumer works from: unknown choices fall back to
	   the page's own and an unusable own colour to its default, so the same
	   input always gives the same object and the same CSS. */
	function normaliseDisplaySettings(raw) {
		const input = raw && typeof raw === 'object' ? raw : {};
		const colours = DISPLAY_COLOUR_IDS.includes(input.colours) ? input.colours : 'page';
		const font = DISPLAY_FONT_IDS.includes(input.font) ? input.font : 'page';
		const given = input.own && typeof input.own === 'object' ? input.own : {};
		const own = colours === 'own'
			? {
				background: canonicalHex(given.background) || DISPLAY_OWN_DEFAULTS.background,
				text: canonicalHex(given.text) || DISPLAY_OWN_DEFAULTS.text,
				links: canonicalHex(given.links) || DISPLAY_OWN_DEFAULTS.links,
			}
			: null;
		return { colours, own, font, bold: input.bold === true };
	}

	// True when nothing differs from the page's own settings.
	function displayIsPageOwn(raw) {
		const settings = normaliseDisplaySettings(raw);
		return settings.colours === 'page' && settings.font === 'page' && !settings.bold;
	}

	// Whether the colours are a filter on the page rather than style rules.
	function displayInverts(raw) {
		return normaliseDisplaySettings(raw).colours === 'inverted';
	}

	/* The `filter` for the page's root element. One element takes one filter
	   declaration, so the inversion and a page view are one value: the
	   inversion first, then the view's own filter. */
	function composedPageFilter(mode, inverted, filterId) {
		const view = pageViewFilter(mode, filterId);
		if (!inverted) return view;
		return view ? `invert(1) ${view}` : 'invert(1)';
	}

	// The colours of the chosen scheme, or null where the page keeps its own or the filter inverts them.
	function displayScheme(settings) {
		if (settings.colours === 'own') return settings.own;
		return DISPLAY_SCHEMES[settings.colours] || null;
	}

	/* User-origin CSS for a settings object, '' when it changes no style: the
	   page's own settings, or the inversion alone, which is a filter.
	   User-origin `!important` rules beat the page's own `!important`, as a
	   person's browser settings do. SVG paint, images, video and canvas keep
	   their own colours. The worker
	   inserts this string and removes it with an identical one, so the output
	   depends on the settings alone. */
	function displayCss(raw, legacy = false) {
		const settings = normaliseDisplaySettings(raw);
		const scheme = displayScheme(settings);
		const outside = `:not(${OWN_NODE_IDS.map(id => `#${id}, #${id} *`).concat(`[${OWN_NODE_ATTRIBUTE}], [${OWN_NODE_ATTRIBUTE}] *`).join(', ')})`;
		const every = `*${outside}`;
		const controls = `:is(button, input:not([type="image"]), select, textarea, progress, meter)${outside}`;
		const disabled = `${controls}:disabled`;
		const withPseudo = base => `${base}, ${base}::before, ${base}::after`;
		const rules = [];
		if (scheme) {
			const painted = `${every}:not(svg, svg *, img, video, canvas)`;
			rules.push(`${withPseudo(painted)} { color: ${scheme.text} !important; background-color: ${scheme.background} !important; background-image: none !important; border-color: currentcolor !important; outline-color: currentcolor !important; }`);
			const inSvg = ':not(svg, svg *)';
			rules.push(`${withPseudo(`a[href]${outside}${inSvg}`)}, ${withPseudo(`a[href] *${outside}${inSvg}`)} { color: ${scheme.links} !important; }`);
			rules.push(`${every}::placeholder { color: ${scheme.text} !important; }`);
			rules.push(`${every}::selection { color: ${scheme.background} !important; background-color: ${scheme.text} !important; }`);
			if (!legacy) {
				// Browser-painted widgets can cover a CSS background. Keep the
				// native pickers and their indicators on a matching colour scheme.
				const channels = scheme.background.slice(1).match(/../g).map(value => parseInt(value, 16));
				const [red, green, blue] = channels;
				const systemScheme = (red * 0.299 + green * 0.587 + blue * 0.114) < 128 ? 'dark' : 'light';
				const nativePaint = `:is(input[type="range"], progress, meter)${outside}`;
				const plainControls = `:is(button, textarea, input:not([type]), input:is([type="button"], [type="submit"], [type="reset"], [type="text"], [type="search"], [type="email"], [type="password"], [type="tel"], [type="url"]))${outside}`;
				rules.push(`${controls} { color-scheme: ${systemScheme} !important; }`);
				rules.push(`${nativePaint} { appearance: auto !important; background: revert !important; accent-color: auto !important; }`);
				const nativeParts = [
					['input', '-calendar-picker-indicator'],
					['meter', '-meter-bar'],
					['meter', '-meter-optimum-value'],
					['meter', '-meter-suboptimum-value'],
					['meter', '-meter-even-less-good-value'],
				].map(([element, part]) => `${element}${outside}::-webkit${part}`);
				rules.push(`${nativeParts.join(', ')} { color-scheme: ${systemScheme} !important; background: revert !important; }`);
				rules.push(`input[type="range"]${outside}::-webkit-slider-runnable-track { color-scheme: ${systemScheme} !important; background: linear-gradient(currentcolor, currentcolor) center / 100% 4px no-repeat !important; }`);
				rules.push(`${plainControls} { appearance: none !important; }`);
				rules.push(`select${outside} { border-style: solid !important; }`);
				rules.push(`input[type="file"]${outside}::file-selector-button { appearance: none !important; color: ${scheme.text} !important; background: ${scheme.background} !important; border-color: currentcolor !important; }`);
			}
		}
		const inverted = displayInverts(settings);
		if (!legacy && (scheme || inverted)) {
			const disabledColours = inverted ? 'color: CanvasText !important; background-color: Canvas !important; ' : '';
			rules.push(`${disabled} { ${disabledColours}outline: 1px dashed currentcolor !important; outline-offset: 1px !important; opacity: 1 !important; -webkit-text-fill-color: currentcolor !important; cursor: not-allowed !important; }`);
			if (inverted) rules.push(`input[type="file"]${outside}:disabled::file-selector-button { color: CanvasText !important; background-color: Canvas !important; }`);
		}
		const fontFamily = (legacy ? LEGACY_DISPLAY_FONT_FAMILY : DISPLAY_FONT_FAMILY)[settings.font];
		if (fontFamily) rules.push(`${every} { font-family: ${fontFamily} !important; }`);
		if (settings.bold) rules.push(`${every} { font-weight: bold !important; }`);
		return rules.join('\n');
	}

	/* The parts of the bar's sentence for the display changes that are on, in
	   order: colour choice, font, bold. `text` resolves a catalogue key. */
	function displayBarParts(raw, text) {
		const settings = normaliseDisplaySettings(raw);
		const parts = [];
		if (settings.colours !== 'page') parts.push(text(`display.colour.${settings.colours}`));
		if (settings.font !== 'page') parts.push(text(`display.font.${settings.font}`));
		if (settings.bold) parts.push(text('display.bold'));
		return parts;
	}

	/* The sentence naming everything that is on the page, '' for nothing. The
	   bar shows it and a kept screenshot records it. `view` is the page view's
	   own sentence or '', `display` a settings object or null and `text`
	   resolves a catalogue key. `words` carries the joining words: `join`
	   between parts, `alone(parts)` for display changes with no view and
	   `also(view, parts)` for a view's sentence followed by them. */
	function displayBarSentence(view, display, text, words) {
		const parts = display ? displayBarParts(display, text).join(words.join) : '';
		if (!parts) return view;
		return view ? words.also(view, parts) : words.alone(parts);
	}

	/* ---- Helper definitions ----
	   `questions` lists the Workbench checklist question ids (from script.js's
	   `checklistConfig`) this helper's subject belongs to — the same mapping
	   contract as shared/review-guidance.js. The mapping is carried on logged
	   findings (`workbenchQuestions`) for shape parity and future use; the
	   Scanner deliberately offers no note-taking or check-pointer flow from
	   helpers — recording manual-check outcomes is the Workbench's job.
	   A claim is also what puts the helper's launch button on that check's
	   card (findHelperForQuestion, first match over HELPER_ORDER), so two
	   helpers must never claim the same question, and it is why every claimed
	   check carries `taxonomy: 'assisted'` in the question bank — claim only
	   the checks whose evidence this helper genuinely gathers.
	   `findingPresets` are the report-ready starting points for logging a
	   failure: the auditor edits the wording before logging, so presets are
	   deliberately specific, cautious sentences rather than templates with
	   holes in them. */
	const HELPERS = {
		tabStops: {
			id: 'tabStops',
			title: 'Tab-stop and focus-order visualiser',
			wcag: ['2.4.3', '2.4.7', '2.1.1', '2.4.11', '3.2.1', '4.1.2'],
			// The obscured measurement and the three on-focus signals are
			// evidence for the 2.4.11 and 3.2.1 checks as well.
			questions: ['q-p2-focus-order', 'q-p2-focus-visible', 'q-p2-keyboard-access', 'q-p2-focus-not-obscured', 'q-p2-context-on-focus'],
			checkGuidance: 'Tab through the whole page and confirm every interactive element is reached in a logical order, with a clearly visible focus indicator on each stop.',
			findingPresets: [
				{
					id: 'focus-order',
					wcag: ['2.4.3'],
					label: 'Illogical focus order (2.4.3)',
					description: 'The keyboard focus order does not follow the visual reading order of the page: tabbing moves focus in a sequence that does not match how the content is presented.',
					recommendation: 'Ensure the keyboard focus order follows the visual reading order of the page.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html',
				},
				{
					id: 'focus-visible',
					wcag: ['2.4.7'],
					label: 'Focus indicator not visible (2.4.7)',
					description: 'The keyboard focus indicator is not visible on some interactive elements, so keyboard users cannot see where they are on the page.',
					recommendation: 'Ensure every interactive element shows a clearly visible keyboard focus indicator.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html',
				},
				{
					id: 'keyboard-unreachable',
					wcag: ['2.1.1'],
					label: 'Element not keyboard reachable (2.1.1)',
					description: 'Some interactive elements cannot be reached or operated using the keyboard alone.',
					recommendation: 'Make every control reachable and operable with the keyboard by itself.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html',
				},
				{
					id: 'keyboard-trap',
					wcag: ['2.1.2'],
					label: 'Keyboard trap (2.1.2)',
					description: 'Keyboard focus becomes trapped in a component: once focus enters it, the user cannot move away using Tab, Shift+Tab or Escape.',
					recommendation: 'Ensure keyboard focus can always be moved away from every component using the keyboard alone.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html',
				},
				{
					id: 'focus-obscured',
					wcag: ['2.4.11'],
					label: 'Focused element hidden behind sticky content (2.4.11)',
					description: 'When some elements receive keyboard focus, they are entirely hidden behind sticky or fixed content (such as a sticky header or cookie banner), so keyboard users cannot see the element they are on.',
					recommendation: 'Ensure focused elements are not entirely hidden behind sticky or fixed content.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html',
				},
				{
					id: 'focus-context-change',
					wcag: ['3.2.1'],
					label: 'Context change on focus (3.2.1)',
					description: 'Moving keyboard focus to some elements changes the context without the user requesting it: the page navigates, content changes substantially or focus is moved elsewhere.',
					recommendation: 'Ensure receiving focus never triggers a change of context – changes should happen only on activation.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/on-focus.html',
				},
				{
					id: 'control-no-name',
					wcag: ['4.1.2'],
					label: 'Control has no accessible name (4.1.2)',
					description: 'Some interactive elements that receive keyboard focus have no accessible name, so screen reader users hear only the type of control, with nothing to say what it does.',
					recommendation: 'Ensure every interactive element has an accessible name that identifies its purpose.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html',
				},
			],
		},
		dialog: {
			id: 'dialog',
			title: 'Dialog focus check',
			wcag: ['2.4.3', '2.1.2'],
			// Only the keyboard-trap question: its tip names modal dialogs as
			// the classic culprit, and claiming the focus-order or
			// keyboard-access questions would collide with the tab-stop
			// helper's existing claims (findHelperForQuestion is first-match).
			questions: ['q-p2-keyboard-trap'],
			checkGuidance: 'Open the dialog, check focus moves into it, Tab through it, press Escape, then check focus returns to the control that opened it.',
			findingPresets: [
				{
					id: 'dialog-focus-not-moved',
					wcag: ['2.4.3'],
					label: 'Focus does not move into the dialog (2.4.3)',
					description: 'When the dialog opens, keyboard focus stays on the page behind it, so keyboard and screen reader users are not taken to the dialog content.',
					recommendation: 'Ensure focus moves to the dialog or its first control when it opens.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html',
				},
				{
					id: 'dialog-focus-escapes',
					wcag: ['2.4.3'],
					label: 'Focus escapes the open dialog (2.4.3)',
					description: 'While the dialog is open, pressing Tab moves focus to controls behind the dialog, so keyboard users can reach content that is visually blocked.',
					recommendation: 'Ensure Tab and Shift+Tab stay within the open dialog until it is closed.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html',
				},
				{
					id: 'dialog-no-escape',
					wcag: ['2.1.2'],
					label: 'The dialog offers no keyboard way out (2.1.2)',
					description: 'The dialog does not close when Escape is pressed and offers no keyboard route out, so keyboard users can be trapped in it.',
					recommendation: 'Ensure the dialog closes on Escape or provides a clearly labelled keyboard-operable close control.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html',
				},
				{
					id: 'dialog-focus-lost',
					wcag: ['2.4.3'],
					label: 'Focus is lost when the dialog closes (2.4.3)',
					description: 'When the dialog closes, keyboard focus drops back to the top of the page instead of returning to the control that opened it, so keyboard users lose their place.',
					recommendation: 'Ensure focus returns to the control that opened the dialog when it closes.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html',
				},
			],
		},
		structure: {
			id: 'structure',
			title: 'Headings, landmarks and reading order',
			wcag: ['1.3.1', '1.3.2', '2.4.6'],
			// The reading-order list is the evidence for the logical-order
			// check; its flags go into Manual checks suggested.
			ledgerRule: 'scanner-reading-order',
			flagPresets: {
				'reads-upward': 'reading-order',
				'reads-backwards': 'reading-order',
				'css-reordered': 'reading-order',
			},
			/* Claimed questions: the two screen-reader structure checks plus
			   the three page-structure checks the collected outline and
			   landmark records are evidence for — the heading outline with its
			   level skips (1.3.1 heading markup), the landmark records with
			   the content-outside-a-region count (1.3.1 landmarks), and the
			   empty/generic heading-text flags (2.4.6, whose field-label half
			   stays the auditor's alone). The reading-order list is evidence
			   for the logical-order check. NOT claimed: q-p4-list-markup and
			   q-p4-table-headers — nothing here gathers a list, and tables
			   have their own inspector. */
			questions: [
				'q-p4-jaws-headings',
				'q-p4-jaws-logical-order',
				'q-p4-heading-markup',
				'q-p4-landmarks',
				'q-p4-descriptive-headings-labels',
			],
			checkGuidance: 'Review the heading outline and landmark regions with a screen reader and confirm the structure is complete, hierarchical and reads in a logical order.',
			findingPresets: [
				{
					id: 'heading-structure',
					wcag: ['1.3.1'],
					label: 'Broken heading structure (1.3.1)',
					description: 'The page’s heading structure is not hierarchical: heading levels are skipped or used for visual styling rather than to convey the structure of the content.',
					recommendation: 'Ensure headings form a complete hierarchy, starting at heading level 1 and without skipping levels.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html',
				},
				{
					id: 'heading-labels',
					wcag: ['2.4.6'],
					label: 'Unclear or empty headings (2.4.6)',
					description: 'Some headings are empty or do not describe the topic or purpose of the content that follows them.',
					recommendation: 'Ensure every heading describes the topic or purpose of the section it introduces.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/headings-and-labels.html',
				},
				{
					id: 'reading-order',
					wcag: ['1.3.2'],
					label: 'Reading order does not match the visual order (1.3.2)',
					description: 'A screen reader reads the content in a different order from the visual order, and the meaning of the content changes as a result.',
					recommendation: 'Ensure the source order of the content matches its visual order, rather than rearranging it with CSS positioning or ordering.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/meaningful-sequence.html',
				},
				{
					id: 'landmarks',
					wcag: ['1.3.1'],
					label: 'Missing or unlabelled landmarks (1.3.1)',
					description: 'Landmark regions are missing or not distinguishable: screen reader users cannot use landmarks to move between the main areas of the page.',
					recommendation: 'Ensure the page uses landmark regions (such as banner, navigation, main and contentinfo), with distinct labels where a landmark type is repeated.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html',
				},
			],
		},
		targetSize: {
			id: 'targetSize',
			title: 'Target size overlay',
			wcag: ['2.5.8'],
			// The 2.5.8 check the overlay measures. Every scan also runs the
			// same geometry as the scanner-target-size review item, which
			// points at this question through shared/review-guidance.js.
			questions: ['q-p2-target-size'],
			checkGuidance: 'Measure small interactive controls and confirm each is at least 24 by 24 CSS pixels, or has adequate spacing from neighbouring targets.',
			findingPresets: [
				{
					id: 'small-targets',
					wcag: ['2.5.8'],
					label: 'Targets below minimum size (2.5.8)',
					description: 'Some interactive controls are smaller than 24 by 24 CSS pixels and sit too close to neighbouring targets, making them difficult to activate for users with limited dexterity or motor control.',
					recommendation: 'Ensure interactive targets are at least 24 by 24 CSS pixels, or separated from neighbouring targets by enough space to prevent accidental activation.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html',
				},
			],
		},
		textSpacing: {
			id: 'textSpacing',
			title: 'Text-spacing test',
			wcag: ['1.4.12'],
			questions: ['q-p3-text-spacing'],
			checkGuidance: 'Apply the WCAG text-spacing overrides (line height 1.5, paragraph spacing 2 em, letter spacing 0.12 em, word spacing 0.16 em) and confirm no content is clipped, overlapped or lost.',
			findingPresets: [
				{
					id: 'spacing-breaks',
					wcag: ['1.4.12'],
					label: 'Content breaks under text spacing (1.4.12)',
					description: 'When text spacing is increased to the WCAG minima (line height 1.5, paragraph spacing 2 em, letter spacing 0.12 em, word spacing 0.16 em), some content is clipped, overlaps or is lost.',
					recommendation: 'Ensure content adapts to increased text spacing without clipping, overlap or loss of functionality.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html',
				},
			],
		},
		/* The manual 320 px reflow walkthrough. Deliberately NOT id 'reflow':
		   that id stays unused, so data saved under it by a zoom assistant
		   matches no helper.
		   The automated scan (shared/reflow-scan.js) measures what a machine
		   honestly can — document overflow, protruding elements, newly
		   clipped text; this helper puts the auditor's eyes in the same 320 px
		   window for the four judgements no measurement can make. The extra
		   `walkthroughSteps` field is unique to this helper: an ordered list
		   of by-eye checks, each pointing at the preset that logs its failure.
		   Advancing a step answers nothing and logs nothing. */
		reflow320: {
			id: 'reflow320',
			title: '320 px reflow walkthrough',
			wcag: ['1.4.10'],
			questions: ['q-p3-reflow'],
			checkGuidance: 'View the page at 320 CSS pixels wide and confirm nothing is lost, nothing needs sideways scrolling as well as vertical scrolling, nothing overlaps, and every menu and accordion still opens, closes and reads.',
			walkthroughSteps: [
				{
					id: 'content-loss',
					prompt: 'Scroll the whole page and check nothing is cut off or missing that was there at full width.',
					presetId: 'reflow-content-loss',
				},
				{
					id: 'horizontal-scroll',
					prompt: 'Check the page scrolls up and down only. Content needing sideways scrolling too fails, unless it needs a two-dimensional layout – a data table, map, diagram or toolbar.',
					presetId: 'reflow-horizontal-scroll',
				},
				{
					id: 'overlap',
					prompt: 'Check no text or control sits on top of another – look for text running under images, headings or sticky bars.',
					presetId: 'reflow-overlap',
				},
				{
					id: 'disclosure',
					prompt: 'Open and close each menu, accordion and other disclosure widget, and check each one still works and can be read at this width.',
					presetId: 'reflow-disclosure',
				},
			],
			findingPresets: [
				{
					id: 'reflow-content-loss',
					wcag: ['1.4.10'],
					label: 'Content lost at 320 px width (1.4.10)',
					description: 'At a viewport width of 320 CSS pixels, some content is cut off or missing: text and controls that are present at full width cannot be seen or reached at the narrow width.',
					recommendation: 'Ensure all content and functionality remain available at a viewport width of 320 CSS pixels.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
				},
				{
					id: 'reflow-horizontal-scroll',
					wcag: ['1.4.10'],
					label: 'Two-dimensional scrolling at 320 px width (1.4.10)',
					description: 'At a viewport width of 320 CSS pixels, the page must be scrolled horizontally as well as vertically to read its content, and the content is not of a type that requires a two-dimensional layout.',
					recommendation: 'Ensure content reflows into a single column at a viewport width of 320 CSS pixels, so only vertical scrolling is needed.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
				},
				{
					id: 'reflow-overlap',
					wcag: ['1.4.10'],
					label: 'Content overlaps at 320 px width (1.4.10)',
					description: 'At a viewport width of 320 CSS pixels, elements overlap each other: text runs underneath other content, or controls sit on top of one another, so the affected content cannot be read or operated.',
					recommendation: 'Ensure content reflows without elements overlapping at a viewport width of 320 CSS pixels.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
				},
				{
					id: 'reflow-disclosure',
					wcag: ['1.4.10'],
					label: 'Disclosure widget unusable at 320 px width (1.4.10)',
					description: 'At a viewport width of 320 CSS pixels, a menu, accordion or other disclosure widget cannot be opened, closed or read, so functionality available at full width is lost at the narrow width.',
					recommendation: 'Ensure menus, accordions and other disclosure widgets can still be opened, closed and read at a viewport width of 320 CSS pixels.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
				},
			],
		},
		/* The contrast eyedropper. The auditor picks a foreground pixel and a
		   background pixel with the browser's own EyeDropper picker, or types
		   either colour into the card's own fields, and the panel reports the
		   ratio against both AA thresholds — assisted evidence in the canvas
		   contrast sampler's mould, never a verdict.

		   Claimed questions: the two general contrast checks (1.4.3 text and
		   1.4.11 non-text) plus the error-message contrast check, which is what
		   this helper actually measures. No earlier helper in HELPER_ORDER
		   claims any of the three, so the first-match launch in the guided
		   check step resolves here. Still NOT claimed: q-p3-ios-contrast (an
		   iOS Increased Contrast setting, nothing this measures) and
		   q-p2-focus-visible for 1.4.11, which the tab-stop helper claims
		   first. */
		contrastEyedropper: {
			id: 'contrastEyedropper',
			get title() { return copy().text('contrast.title'); },
			wcag: ['1.4.3', '1.4.11'],
			questions: ['q-p1-text-contrast', 'q-p1-non-text-contrast', 'q-p2-error-contrast'],
			checkGuidance: 'Sample the text or graphic colour and the colour behind it, then compare the ratio against the minimum for the text size or component being measured.',
			findingPresets: [
				{
					id: 'text-contrast-low',
					wcag: ['1.4.3'],
					label: 'Text contrast below the minimum (1.4.3)',
					description: 'Text does not have enough contrast against its background: the measured ratio is below the minimum for the size and weight of the text.',
					recommendation: 'Ensure text has a contrast ratio of at least 4.5:1 against its background, or 3:1 for large text.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html',
				},
				{
					id: 'nontext-contrast-low',
					wcag: ['1.4.11'],
					label: 'Non-text contrast below the minimum (1.4.11)',
					description: 'A control boundary, state indicator or meaningful graphic does not have enough contrast against the colours next to it: the measured ratio is below 3:1.',
					recommendation: 'Ensure user interface components and meaningful graphics have a contrast ratio of at least 3:1 against adjacent colours.',
					helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html',
				},
			],
		},
	};

	/* The site-wide consistency "helper" is deliberately NOT in
	   HELPER_ORDER: it has no per-page controls of its own to open in
	   the tool view — its evidence is the cross-sample analysis, whose page-title
	   flags show on the page-title check and whose other flags show on the
	   content stage's review step. It lives here so its presets flow through
	   the same buildHelperFinding pipeline as every other helper failure. A
	   consistency finding is logged once, against the first affected page,
	   with the other affected pages named in the description. */
	HELPERS.consistency = {
		id: 'consistency',
		title: 'Site-wide consistency',
		wcag: ['2.4.2', '3.2.3', '3.2.4', '3.2.6'],
		// One claimed check per criterion the cross-sample analysis compares:
		// page titles (2.4.2), navigation order (3.2.3), control naming
		// (3.2.4) and help placement (3.2.6). Claiming only the help check
		// pointed a navigation or title finding at the wrong place.
		questions: [
			'q-p1-page-title',
			'q-p5-consistent-navigation',
			'q-p5-consistent-identification',
			'q-p5-help-section',
		],
		checkGuidance: 'Compare page titles, main navigation, control naming and help access across the sample pages – cross-page criteria cannot be judged on one page alone.',
		findingPresets: [
			{
				id: 'duplicate-titles',
				wcag: ['2.4.2'],
				label: 'Pages share the same title (2.4.2)',
				description: 'Several pages share the same page title, so the title does not describe the individual page – users moving between tabs or history entries cannot tell the pages apart.',
				recommendation: 'Ensure every page has a unique, descriptive page title.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/page-titled.html',
			},
			{
				id: 'inconsistent-navigation',
				wcag: ['3.2.3'],
				label: 'Navigation differs between pages (3.2.3)',
				description: 'The main navigation is not presented in the same relative order on every page: some pages show different links or a different sequence, so users cannot rely on a consistent mental map of the site.',
				recommendation: 'Ensure repeated navigation appears in the same relative order on every page.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/consistent-navigation.html',
			},
			{
				id: 'inconsistent-identification',
				wcag: ['3.2.4'],
				label: 'Same destination named differently (3.2.4)',
				description: 'The same function carries different names or a different look from page to page, leaving users to re-learn it each time.',
				recommendation: 'Ensure components with the same functionality are identified consistently across pages.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/consistent-identification.html',
			},
			{
				id: 'inconsistent-help',
				wcag: ['3.2.6'],
				label: 'Help access is inconsistent (3.2.6)',
				description: 'A help or contact mechanism is not available in a consistent place across pages: some pages lack it, or it moves between page regions, so users cannot rely on finding help where they last saw it.',
				recommendation: 'Ensure the help or contact mechanism appears in the same relative location on every page that offers it.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/consistent-help.html',
			},
		],
	};

	/* The page inspectors. Each one gathers evidence a scan cannot judge and
	   hands it to the auditor as a numbered list beside its check; none ever
	   answers the check. Each has a read-only collect command, which the
	   walkthrough may run by itself, and the ones that act on the page
	   (hovering, pressing keys) keep that behind an explicit button.
	   `ledgerRule` is the untagged review-item rule the evidence writes into
	   Manual checks suggested; untagged, it can never become a finding by
	   itself. `flagPresets` maps a flag type to the preset that logs it. */
	HELPERS.hoverContent = {
		id: 'hoverContent',
		title: 'Content on hover or focus',
		wcag: ['1.4.13', '2.1.1'],
		questions: ['q-p2-tooltips'],
		ledgerRule: 'scanner-hover-content',
		checkGuidance: 'Hover over and Tab to each tooltip, menu and pop-up. Each must appear on focus as well as hover and stay up while the pointer moves onto it. It must stay until dismissed and close with Escape.',
		flagPresets: {
			'hover-only': 'hover-not-on-focus',
			'no-escape': 'hover-not-dismissible',
			'not-hoverable': 'hover-not-hoverable',
		},
		findingPresets: [
			{
				id: 'hover-not-on-focus',
				wcag: ['2.1.1'],
				label: 'Hover content not available on focus (2.1.1)',
				description: 'Some content appears only when the pointer hovers over its trigger, not when the trigger receives keyboard focus. Keyboard users cannot reach it.',
				recommendation: 'Ensure content shown on hover is also shown when its trigger receives keyboard focus.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html',
			},
			{
				id: 'hover-not-dismissible',
				wcag: ['1.4.13'],
				label: 'Hover or focus content cannot be dismissed (1.4.13)',
				description: 'Content that appears on hover or focus cannot be dismissed without moving the pointer or keyboard focus: pressing Escape does not close it.',
				recommendation: 'Ensure content that appears on hover or focus can be dismissed with Escape without moving the pointer or focus.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html',
			},
			{
				id: 'hover-not-hoverable',
				wcag: ['1.4.13'],
				label: 'Hover content disappears when the pointer moves onto it (1.4.13)',
				description: 'Content that appears on hover disappears when the pointer moves from the trigger onto it. Users who magnify the screen cannot read it.',
				recommendation: 'Ensure the pointer can move over content shown on hover without the content disappearing.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html',
			},
			{
				id: 'hover-not-persistent',
				wcag: ['1.4.13'],
				label: 'Hover or focus content disappears by itself (1.4.13)',
				description: 'Content that appears on hover or focus disappears after a time, before the user has dismissed it or moved the pointer or focus away.',
				recommendation: 'Ensure content shown on hover or focus stays visible until the user dismisses it or moves the pointer or focus away.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html',
			},
		],
	};

	HELPERS.charKeys = {
		id: 'charKeys',
		title: 'Character-key shortcuts and access keys',
		wcag: ['2.1.4'],
		questions: ['q-p2-char-key-shortcuts'],
		ledgerRule: 'scanner-char-key-shortcuts',
		checkGuidance: 'With focus outside any text field, press single letters, numbers and punctuation. Any key the page acts on needs an off switch or a remap, or must only work while its control has focus.',
		flagPresets: {
			'key-acts': 'char-key-shortcut',
		},
		findingPresets: [
			{
				id: 'char-key-shortcut',
				wcag: ['2.1.4'],
				label: 'Single-key shortcut cannot be turned off or remapped (2.1.4)',
				description: 'The page acts on a single character key pressed anywhere on the page. The shortcut cannot be turned off or remapped to use a modifier key, so speech-input users can trigger it by accident.',
				recommendation: 'Provide a way to turn off or remap single-character shortcuts, or make them work only while the relevant control has focus.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html',
			},
		],
	};

	HELPERS.tables = {
		id: 'tables',
		title: 'Data and layout tables',
		wcag: ['1.3.1'],
		questions: ['q-p4-table-headers'],
		ledgerRule: 'scanner-table-structure',
		checkGuidance: 'For each data table, check every data cell is tied to the header cells that describe it. For each layout table, check it carries no header cells or caption.',
		flagPresets: {
			'no-header-cells': 'table-no-headers',
			'cells-without-headers': 'table-headers-not-tied',
			'broken-headers-reference': 'table-headers-not-tied',
			'empty-header': 'table-headers-not-tied',
			'layout-has-headers': 'table-layout-markup',
		},
		findingPresets: [
			{
				id: 'table-no-headers',
				wcag: ['1.3.1'],
				label: 'Data table without header cells (1.3.1)',
				description: 'A data table has no header cells, so screen reader users hear each value without the row or column heading that explains it.',
				recommendation: 'Mark up the row and column headings of each data table as header cells (th), with scope where the table is simple.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html',
			},
			{
				id: 'table-headers-not-tied',
				wcag: ['1.3.1'],
				label: 'Data cells not tied to their headers (1.3.1)',
				description: 'Some data cells in a table are not tied to the header cells that describe them. Screen readers announce the wrong headings or none.',
				recommendation: 'Tie every data cell to its headers: scope on simple tables, id and headers attributes on tables with merged or multi-level headers.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html',
			},
			{
				id: 'table-layout-markup',
				wcag: ['1.3.1'],
				label: 'Layout table carries data-table markup (1.3.1)',
				description: 'A table used only to lay content out carries header cells or a caption, so screen readers present it as a data table.',
				recommendation: 'Remove header cells, captions and summaries from layout tables, or replace the table with CSS layout.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html',
			},
		],
	};

	HELPERS.media = {
		id: 'media',
		title: 'Audio and video',
		wcag: ['1.2.1', '1.2.2', '1.2.5', '1.4.2'],
		/* Not q-p5-captions-live: whether a stream is live is not in the
		   markup, so nothing here gathers evidence for it. */
		questions: ['q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript', 'q-p5-audio-control'],
		ledgerRule: 'scanner-media',
		checkGuidance: 'Play each audio and video item. Check the captions are accurate and in time, and that audio description covers what is only shown. Check a transcript sits beside it, and that sound which starts by itself can be paused or turned down.',
		flagPresets: {
			'no-caption-track': 'media-no-captions',
			'no-description-track': 'media-no-audio-description',
			'no-transcript-nearby': 'media-no-transcript',
			'autoplay-sound': 'media-autoplay-sound',
		},
		findingPresets: [
			{
				id: 'media-no-captions',
				wcag: ['1.2.2'],
				label: 'Video without captions (1.2.2)',
				description: 'A pre-recorded video with speech has no captions, so deaf and hard of hearing users cannot follow what is said.',
				recommendation: 'Provide accurate, synchronised captions for every pre-recorded video with speech or meaningful sound.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded.html',
			},
			{
				id: 'media-no-audio-description',
				wcag: ['1.2.5'],
				label: 'Video without audio description (1.2.5)',
				description: 'A pre-recorded video shows information its soundtrack never says, and no audio description is provided, so blind users miss it.',
				recommendation: 'Provide audio description for visual information the soundtrack does not convey, or an alternative version that describes it.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/audio-description-prerecorded.html',
			},
			{
				id: 'media-no-transcript',
				wcag: ['1.2.1'],
				label: 'Audio or video without a transcript (1.2.1)',
				description: 'A pre-recorded audio-only or video-only item has no text transcript, so users who cannot hear or see it have no equivalent.',
				recommendation: 'Publish a text transcript beside each audio-only and video-only item.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/audio-only-and-video-only-prerecorded.html',
			},
			{
				id: 'media-autoplay-sound',
				wcag: ['1.4.2'],
				label: 'Sound plays automatically with no control (1.4.2)',
				description: 'Sound starts playing automatically for more than three seconds. There is no way to pause or stop it, or to change its volume apart from the system volume.',
				recommendation: 'Do not play sound automatically, or provide a control at the start of the page to pause, stop or mute it.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/audio-control.html',
			},
		],
	};

	HELPERS.liveRegions = {
		id: 'liveRegions',
		title: 'Status messages and live regions',
		wcag: ['4.1.3'],
		questions: ['q-p2-status-messages'],
		ledgerRule: 'scanner-live-regions',
		checkGuidance: 'Trigger each status message – search results, saved, added to basket, errors – with a screen reader running, and listen without moving focus. Each must be announced from a live region that was on the page before the text arrived.',
		// Advisory only: nothing here recommends a preset. Whether a change is
		// a status message, and whether it was announced, is the auditor's
		// judgement with a screen reader running.
		flagPresets: {},
		findingPresets: [
			{
				id: 'status-not-announced',
				wcag: ['4.1.3'],
				label: 'Status message not announced (4.1.3)',
				description: 'A status message appears on the page without receiving focus, but it is not in a live region. Screen reader users are not told about it.',
				recommendation: 'Put status messages in a live region (role="status", role="alert" or aria-live) that is on the page before the message text is added.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html',
			},
		],
	};

	/* Multiple ways reads the sample, not the page: every scan records the
	   ways each page offers, and the auditor can add the page in front of
	   them. Read-only throughout. */
	HELPERS.multipleWays = {
		id: 'multipleWays',
		title: 'Multiple ways across the sample',
		wcag: ['2.4.5'],
		questions: ['q-p5-multiple-ways'],
		ledgerRule: 'scanner-multiple-ways',
		checkGuidance: 'For each page, count the ways to reach it: navigation menus, site search, a site map, an A–Z index, related links. A page that is a step in a process is exempt.',
		flagPresets: {
			'fewer-than-two-ways': 'single-way',
		},
		findingPresets: [
			{
				id: 'single-way',
				wcag: ['2.4.5'],
				label: 'Only one way to find pages (2.4.5)',
				description: 'The site offers only one way to reach some pages, such as the main navigation. There is no site search, site map or index alongside it.',
				recommendation: 'Provide at least two ways to locate each page, such as navigation menus together with a site search or a site map.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/multiple-ways.html',
			},
		],
	};

	/* The element inspector reads one element the auditor picks: what assistive
	   technology is told about it. The page gathers the facts and the panel
	   shows them; nothing is flagged for the auditor, so no preset is
	   recommended and the three findings it offers are the auditor's call.
	   It serves two checks: the one that compares what is announced with
	   what the screen shows, and the one that compares a control's name with
	   its visible label. */
	HELPERS.inspect = {
		id: 'inspect',
		title: 'Element inspector',
		wcag: ['4.1.2', '2.5.3'],
		questions: ['q-p4-label-in-name', 'q-p4-jaws-recognise-elements'],
		checkGuidance: 'Pick each control that looks wrong and read how it is announced: its role, its name and where the name comes from, and its state. Compare that with what the screen shows and with a screen reader.',
		findingPresets: [
			{
				id: 'inspect-no-name',
				wcag: ['4.1.2'],
				label: 'Element with no accessible name (4.1.2)',
				description: 'An interactive element has no accessible name, so a screen reader announces its role with nothing to say what it is for.',
				recommendation: 'Give the element an accessible name: visible text or a label element where there is one to show, otherwise aria-labelledby or aria-label.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html',
			},
			{
				id: 'inspect-label-not-in-name',
				wcag: ['2.5.3'],
				label: 'Name does not contain the visible label (2.5.3)',
				description: 'The accessible name of a control does not contain the text shown on it, so people who operate the page by voice cannot activate it by saying what they see.',
				recommendation: 'Start the accessible name with the visible label text, in the same order.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html',
			},
			{
				id: 'inspect-wrong-role',
				wcag: ['4.1.2'],
				label: 'Role does not match what the control does (4.1.2)',
				description: 'A control is announced with a role that does not match what it does, so screen reader users are told to expect different behaviour from what happens.',
				recommendation: 'Use the native element for what the control does, or set the matching ARIA role together with its keyboard behaviour and states.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html',
			},
		],
	};

	/* Display changes show the page as someone who sets their own colours,
	   font and text weight sees it. It claims the images-of-text check, and its
	   criterion is 1.4.5, because text that keeps its look once the settings
	   are applied is part of an image. A check about overriding fonts and
	   colours belongs to an organisation's pack, and a helper claims only
	   checks the bank carries;
	   1.4.1 and 1.4.11 stay out of the tool-level list because the find index
	   ties those searches to other tools, so the presets for them carry those
	   criteria on a finding. */
	HELPERS.display = {
		id: 'display',
		title: 'Display changes',
		wcag: ['1.4.5'],
		questions: ['q-p1-images-of-text'],
		checkGuidance: 'Set colours, a font and bold text of your choice, then use the page. Text that keeps its look after you apply them is part of an image. Look for text, icons or controls that disappear, controls whose edges or states cannot be told apart, and a focus indicator that is lost.',
		findingPresets: [
			{
				id: 'display-image-of-text',
				wcag: ['1.4.5'],
				label: 'Text is part of an image (1.4.5)',
				description: 'Text is delivered as part of an image, so it keeps the same look when a visitor sets their own colours or font and cannot be adapted to what they need.',
				recommendation: 'Use real text styled with CSS in place of the image of text.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/images-of-text.html',
			},
			{
				id: 'display-information-lost',
				wcag: ['1.4.1'],
				label: 'Information lost with the visitor’s own colours (1.4.1)',
				description: 'When a visitor sets their own colours, information the page showed by colour or by a background image is lost, so it can no longer be told apart or found.',
				recommendation: 'Carry the information in text or in an element the visitor’s colours leave visible, such as an image element with alternative text, instead of in a colour or a background image alone.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html',
			},
			{
				id: 'display-controls-lost',
				wcag: ['1.4.11'],
				label: 'Controls lost with the visitor’s own colours (1.4.11)',
				description: 'When a visitor sets their own colours, the edge or state of a control, or its focus indicator, can no longer be seen, so the control is hard to find or operate.',
				recommendation: 'Draw control boundaries, states and focus indicators with borders or outlines that follow the text colour rather than with background images or box shadows alone.',
				helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html',
			},
		],
	};

	const HELPER_ORDER = [
		'tabStops', 'dialog', 'structure', 'targetSize', 'textSpacing', 'reflow320', 'contrastEyedropper',
		'hoverContent', 'charKeys', 'tables', 'media', 'liveRegions', 'multipleWays', 'inspect', 'display',
	];

	function removeTabStopRange(stops, removed, from, to) {
		if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to) return null;
		const within = stops.filter(stop => stop.order >= from && stop.order <= to);
		if (!within.length) return null;
		return [...new Set(removed.concat(within.map(stop => stop.order)))].sort((left, right) => left - right);
	}

	function helperById(helperId) {
		return HELPERS[helperId] || null;
	}

	function presetFor(helperId, presetId) {
		const helper = helperById(helperId);
		if (!helper) return null;
		return helper.findingPresets.find(p => p.id === presetId) || null;
	}

	function criteriaFromCodes(codes) {
		return (codes || [])
			.map(code => ScannerWcag.criterionByCode(code))
			.filter(Boolean)
			.map(c => ({ wcag: c.value, wcagText: c.text }));
	}

	let idCounter = 0;
	function helperFindingId(kind, presetOrHelperId) {
		idCounter += 1;
		return `hf-${kind}-${presetOrHelperId}-${Date.now().toString(36)}${idCounter.toString(36)}`;
	}

	/* Build a helper outcome as an ordinary Scanner-shape finding, completed
	   by the same shared/finding.js step that shapes an axe violation, so
	   results rendering, screenshot capture, export dedupe and follow-up
	   suggestions all just work. `source: 'helper'` marks it so a page rescan
	   does not wipe it (rescans replace only that page's SCAN results). */
	function buildHelperFinding(opts) {
		const helper = helperById(opts.helperId);
		const preset = presetFor(opts.helperId, opts.presetId);
		if (!helper || !preset) throw new Error('Unknown tool finding preset.');
		const wcagCriteria = criteriaFromCodes(preset.wcag);
		const description = String(opts.description || preset.description).trim() || preset.description;
		const elements = (opts.elements || []).map(el => ({
			target: String(el.target || el.selector || ''),
			html: String(el.html || ''),
			summary: String(el.summary || ''),
		}));
		return ScannerFinding.completeFinding({
			id: helperFindingId('v', preset.id),
			ruleId: `helper-${preset.id}`,
			source: 'helper',
			helperId: helper.id,
			status: 'violation',
			advisory: false,
			severity: null,
			description,
			descriptionCurated: true,
			recommendation: String(opts.recommendation != null ? opts.recommendation : preset.recommendation),
			fixExample: null,
			checkGuidance: helper.checkGuidance,
			workbenchQuestions: helper.questions.slice(),
			axeHelp: '',
			helpUrl: preset.helpUrl || '',
			wcagCriteria,
			pageUrl: String(opts.pageUrl || ''),
			pageTitle: String(opts.pageTitle || ''),
			screenshot: null,
			screenshotIncludesTags: null,
			capturedAt: opts.capturedAt || new Date().toISOString(),
			browser: opts.browser || null,
			engine: { name: 'manual tool', version: '' },
			resolution: null,
		}, elements);
	}

	/* Build a triaged parked observation as an ordinary Scanner-shape finding:
	   the auditor writes the description and picks
	   the WCAG criteria the observation fails — nothing is guessed. The
	   ruleId is unique per observation so export dedupe never folds two
	   different hand-written observations into one multi-page finding, and
	   `source: 'observation'` keeps it rescan-proof exactly like helper
	   findings. */
	function buildObservationFinding(opts) {
		const wcagCriteria = criteriaFromCodes(opts.wcag);
		if (!wcagCriteria.length) throw new Error('Choose the WCAG criterion the observation fails before logging it.');
		const description = String(opts.description || '').trim();
		if (!description) throw new Error('Write a finding description before logging the observation.');
		const id = helperFindingId('v', 'observation');
		const finding = ScannerFinding.completeFinding({
			id,
			ruleId: id,
			source: 'observation',
			status: 'violation',
			advisory: false,
			severity: null,
			description,
			descriptionCurated: true,
			recommendation: String(opts.recommendation || ''),
			fixExample: null,
			checkGuidance: '',
			workbenchQuestions: [],
			axeHelp: '',
			helpUrl: '',
			wcagCriteria,
			pageUrl: String(opts.pageUrl || ''),
			pageTitle: String(opts.pageTitle || ''),
			screenshot: opts.screenshot || null,
			screenshotIncludesTags: opts.screenshot ? false : null,
			capturedAt: opts.capturedAt || new Date().toISOString(),
			browser: opts.browser || null,
			engine: { name: 'manual observation', version: '' },
			resolution: null,
		}, []);
		// The page view the screenshot was taken under travels with it.
		const view = opts.screenshot ? String(opts.screenshotView || '').trim() : '';
		if (view) finding.screenshotView = view;
		return finding;
	}

	/* ---- Tab-stop sequence analysis ----
	   Stops arrive from the content script's recorder:
	   { order, selector, tag, role, name, rect: {x, y, width, height},
	     focusStyleChanged: true|false|null, focusPixelChange: true|false|null,
	     domBackwards: boolean,
	     returnedFromOutside: boolean,
	     obscured: 'full'|'partial'|null, urlChanged: true|false|null,
	     domChanged: true|false|null, unrequestedFocus: boolean }
	   focusPixelChange is whether the screen around the stop changed between
	   a picture with focus on it and one after focus moved on; where it is
	   false it decides the visible-focus flag, and focusStyleChanged, the
	   computed-style comparison, decides it otherwise. A picture that changed
	   beside a style that did not is left to the auditor (focusReading).
	   focusStyleChanged/focusPixelChange/obscured/urlChanged/domChanged are
	   heuristics — null
	   means unmeasurable (e.g. the stop is still focused, or the element left
	   the viewport), and null is never flagged. Flags are advisory prompts
	   for the auditor's eyes, never automatic failures. */
	/* The role an auditor knows a control by, from what the page collected
	   about it: an explicit role first, then the role its element and input
	   type carry by default. Lists name controls this way rather than by tag,
	   so a select reads as a combo box and a summary as a disclosure. */
	const ROLE_LABELS = Object.freeze({
		link: 'link', button: 'button', checkbox: 'check box', radio: 'radio button',
		combobox: 'combo box', listbox: 'list box', option: 'option', menuitem: 'menu item',
		menuitemcheckbox: 'menu item', menuitemradio: 'menu item', tab: 'tab', switch: 'switch',
		slider: 'slider', spinbutton: 'spin button', textbox: 'text field', searchbox: 'search field',
		treeitem: 'tree item', gridcell: 'cell', dialog: 'dialog', region: 'region', img: 'image',
	});
	const INPUT_ROLE_LABELS = Object.freeze({
		checkbox: 'check box', radio: 'radio button', range: 'slider', number: 'spin button',
		submit: 'button', reset: 'button', button: 'button', image: 'button', search: 'search field',
		file: 'file upload', color: 'colour picker',
	});
	const TAG_ROLE_LABELS = Object.freeze({
		a: 'link', area: 'link', button: 'button', select: 'combo box', textarea: 'text field',
		summary: 'disclosure', iframe: 'frame', frame: 'frame', video: 'video', audio: 'audio', img: 'image',
	});
	function controlRoleLabel(entry) {
		const item = entry || {};
		const role = String(item.role || '').trim().toLowerCase().split(/\s+/)[0];
		if (role && ROLE_LABELS[role]) return ROLE_LABELS[role];
		const tag = String(item.tag || '').trim().toLowerCase();
		if (tag === 'input') return INPUT_ROLE_LABELS[String(item.type || '').trim().toLowerCase()] || 'text field';
		if (TAG_ROLE_LABELS[tag]) return TAG_ROLE_LABELS[tag];
		if (role) return role;
		return tag ? 'focusable element' : 'element';
	}

	/* ---- Element inspector ----
	   The sources a name can come from, in the order they are tried when the
	   page cannot say which one the engine used. */
	const NAME_SOURCES = Object.freeze(['labelledby', 'ariaLabel', 'label', 'alt', 'native', 'contents', 'title', 'placeholder']);

	function collapseText(value) {
		return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
	}

	/* Where an accessible name came from. The page gathers the text each
	   source would give on its own (`candidates`, keyed by source); the first
	   source, in NAME_SOURCES order, whose text equals the name is the one.
	   With no equal text the name is a mix, so the first source that gave
	   anything stands in for it. An empty name has no source: 'none'. A name
	   that no source gave any text for could not be traced: 'untraced'. */
	function chooseNameSource(name, candidates) {
		const wanted = collapseText(name);
		if (!wanted) return 'none';
		const given = candidates || {};
		const textOf = source => collapseText(given[source]);
		const equal = NAME_SOURCES.find(source => textOf(source) === wanted);
		if (equal) return equal;
		return NAME_SOURCES.find(source => textOf(source)) || 'untraced';
	}

	// Roles whose plain words differ from the role token. Any other role is
	// its own word.
	const INSPECT_ROLE_WORDS = Object.freeze({
		textbox: 'text field', contentinfo: 'footer', alertdialog: 'alert dialog', listitem: 'list item',
		columnheader: 'column header', rowheader: 'row header', tablist: 'tab list', tabpanel: 'tab panel',
		progressbar: 'progress bar', radiogroup: 'radio group', menubar: 'menu bar', scrollbar: 'scroll bar',
		treegrid: 'tree grid', separator: 'divider', img: 'image', combobox: 'combo box', listbox: 'list box',
		menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item', checkbox: 'check box',
		radio: 'radio button', spinbutton: 'spin button', searchbox: 'search field', treeitem: 'tree item',
		gridcell: 'cell', status: 'status', generic: 'generic element', iframe: 'frame',
	});

	// The engine's role in plain words. An element with no role is generic.
	function inspectRoleLabel(role) {
		const token = String(role || '').trim().toLowerCase().split(/\s+/)[0];
		if (!token) return INSPECT_ROLE_WORDS.generic;
		return INSPECT_ROLE_WORDS[token] || token;
	}

	/* The line a screen reader roughly says: the role, the name in quotation
	   marks, then the states, separated by commas. An element with no name
	   says so in its place. `words.noName` is that phrase; the panel supplies
	   it from the content catalogue. */
	function announcedLine(report, words) {
		const item = report || {};
		const name = collapseText(item.name);
		const noName = String((words && words.noName) || '');
		const parts = [inspectRoleLabel(item.role)];
		parts.push(name ? `\u201c${name}\u201d` : noName);
		(Array.isArray(item.states) ? item.states : []).forEach(state => parts.push(String(state)));
		return parts.filter(Boolean).join(', ');
	}

	/* ---- The whole page as a tree ----
	   The page lists its elements in document order, each with a depth; a
	   row's parent is the nearest row above it that is one level shallower.
	   Everything below works on that flat list and on indexes into it. */
	const INSPECT_TREE_ROW_CAP = 1500;
	// Rows at these levels and above start open.
	const INSPECT_TREE_OPEN_LEVELS = 2;

	/* Roles whose lack of a name an auditor needs to see. The first 25 are the
	   roles the vendored engine marks as requiring one (accessibleNameRequired
	   in its role standards); the engine marks no heading, region, form, frame
	   or tab-like role, so those are added by hand. Landmarks that describe the
	   page as a whole (banner, main, contentinfo) never need one, and neither
	   does a single navigation or a data table: an unnamed one is not a
	   failure. A frame is a row of role iframe. */
	const NAME_REQUIRED_ROLES = Object.freeze([
		'alertdialog', 'application', 'button', 'checkbox', 'combobox', 'dialog', 'graphics-document',
		'graphics-symbol', 'img', 'link', 'listbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'meter',
		'option', 'progressbar', 'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'textbox', 'toolbar',
		'treeitem',
		'heading', 'grid', 'treegrid', 'tab', 'tree', 'region', 'form', 'iframe',
	]);

	function roleNeedsName(role) {
		const token = String(role || '').trim().toLowerCase().split(/\s+/)[0];
		return NAME_REQUIRED_ROLES.includes(token);
	}

	/* Roles a browser names only from what labels them, never from the text
	   they hold: a table's cells, a row group's rows or a list item's words are
	   what it holds, not its name. */
	const STRUCTURAL_NAME_ROLES = Object.freeze(['table', 'grid', 'treegrid', 'rowgroup', 'row', 'list', 'listitem']);

	function roleNamedFromContents(role) {
		const token = String(role || '').trim().toLowerCase().split(/\s+/)[0];
		return !STRUCTURAL_NAME_ROLES.includes(token);
	}

	/* The name of a structural role: its first label source in this order, from
	   the sources the page side read for it. Anything else is not a name. */
	function structuralName(sources) {
		const found = ['labelledby', 'ariaLabel', 'native', 'title'].map(key => collapseText(sources && sources[key])).find(Boolean);
		return found || '';
	}

	// An unnamed row group has no row of its own: its rows hang from the table.
	function inspectTreeListsRow(role, name) {
		return !(String(role || '').trim().toLowerCase() === 'rowgroup' && !collapseText(name));
	}

	/* Parent and children of every row, from depth alone. A row whose depth
	   jumps down more than one level hangs from the nearest shallower row. */
	function inspectTreeBuild(rows) {
		const list = Array.isArray(rows) ? rows : [];
		const parents = [];
		const children = list.map(() => []);
		const depths = list.map(row => Math.max(1, Math.floor(Number(row && row.depth)) || 1));
		const stack = [];
		list.forEach((row, index) => {
			while (stack.length && depths[stack[stack.length - 1]] >= depths[index]) stack.pop();
			const parent = stack.length ? stack[stack.length - 1] : -1;
			parents.push(parent);
			if (parent >= 0) children[parent].push(index);
			stack.push(index);
		});
		return { parents, children, depths };
	}

	// Rows that hold others and sit at the first open levels.
	function inspectTreeStartOpen(tree) {
		const open = new Set();
		tree.children.forEach((kids, index) => {
			if (kids.length && tree.depths[index] <= INSPECT_TREE_OPEN_LEVELS) open.add(index);
		});
		return open;
	}

	/* The rows that match a search, with every ancestor kept and opened. The
	   open set the caller holds is never touched, so clearing the search
	   restores the tree as it was. A search matches the role in plain words
	   or the name, ignoring case and runs of spaces. */
	function inspectTreeFilter(rows, tree, query) {
		const wanted = collapseText(query).toLowerCase();
		if (!wanted) return { filtering: false, matched: 0, show: null, opened: new Set() };
		const show = new Set();
		const opened = new Set();
		let matched = 0;
		rows.forEach((row, index) => {
			const role = inspectRoleLabel(row.role).toLowerCase();
			const name = collapseText(row.name).toLowerCase();
			if (!role.includes(wanted) && !name.includes(wanted)) return;
			matched += 1;
			show.add(index);
			for (let parent = tree.parents[index]; parent >= 0; parent = tree.parents[parent]) {
				show.add(parent);
				opened.add(parent);
			}
		});
		return { filtering: true, matched, show, opened };
	}

	/* The rows on screen, in order: a row shows when the filter lets it
	   through and every ancestor is open. `holds` marks rows with at least one
	   row under them that the filter lets through. */
	function inspectTreeView(tree, open, show) {
		const count = tree.parents.length;
		const holds = new Array(count).fill(false);
		const listed = new Array(count).fill(false);
		const order = [];
		for (let index = 0; index < count; index += 1) {
			if (show && !show.has(index)) continue;
			const parent = tree.parents[index];
			if (parent >= 0) holds[parent] = true;
			if (parent < 0 || (listed[parent] && open.has(parent))) {
				listed[index] = true;
				order.push(index);
			}
		}
		return { order, holds };
	}

	/* One key press on the focused row, as the tree pattern has it. The answer
	   is the row to focus and, for a row that opens or closes, `toggle`. */
	function inspectTreeKey(tree, view, open, current, key) {
		const order = view.order;
		const position = order.indexOf(current);
		if (position < 0) return { focus: order.length ? order[0] : -1, toggle: null };
		const stay = { focus: current, toggle: null };
		if (key === 'ArrowDown') return { focus: order[Math.min(position + 1, order.length - 1)], toggle: null };
		if (key === 'ArrowUp') return { focus: order[Math.max(position - 1, 0)], toggle: null };
		if (key === 'Home') return { focus: order[0], toggle: null };
		if (key === 'End') return { focus: order[order.length - 1], toggle: null };
		const holds = view.holds[current];
		if (key === 'ArrowRight') {
			if (!holds) return stay;
			if (!open.has(current)) return { focus: current, toggle: 'open' };
			const next = order[position + 1];
			return next !== undefined && tree.parents[next] === current ? { focus: next, toggle: null } : stay;
		}
		if (key === 'ArrowLeft') {
			if (holds && open.has(current)) return { focus: current, toggle: 'close' };
			const parent = tree.parents[current];
			return parent >= 0 && order.includes(parent) ? { focus: parent, toggle: null } : stay;
		}
		return stay;
	}

	/* What a row says, split for the two weights it is drawn in: the name, the
	   role in plain words and the states. A heading's level reads as part of
	   its role ("heading level 1"). */
	function inspectTreeRowParts(row) {
		const item = row || {};
		let role = inspectRoleLabel(item.role);
		const states = [];
		(Array.isArray(item.states) ? item.states : []).forEach(state => {
			const text = String(state);
			if (/^level \d$/.test(text) && String(item.role) === 'heading') role = `${role} ${text}`;
			else states.push(text);
		});
		return { name: collapseText(item.name), role, states };
	}

	/* The status line's sentence, as a form and its numbers; the panel turns it
	   into words from the catalogue. `count` is every element the page listed,
	   `listed` the rows held, `shown` the rows that match a search. */
	function inspectTreeStatus(figures) {
		const { count, listed, unnamed, shown, filtering } = figures;
		if (filtering) {
			if (!shown) return { form: 'none' };
			return { form: listed === 1 ? 'matchesOne' : 'matches', shown, count: listed };
		}
		if (count > listed) return { form: 'capped', count, unnamed };
		return { form: count === 1 ? 'listedOne' : 'listed', count, unnamed };
	}

	/* Whether a stop showed focus, from the two readings it can carry. The
	   pictures see what the style cannot, such as an indicator drawn by a
	   pseudo-element, so a picture that changed settles a stop whose style also
	   changed. A picture that changed while the element's own style did not
	   might be a carousel, a ticker or a hover effect beside the control just
	   as well as a focus indicator, so it is left undecided with the reason
	   FOCUS_UNATTRIBUTED. Returns { changed: true|false|null, basis:
	   'pixels'|'style'|null, reason: string }; null changed with no reason
	   means nothing could be read. */
	const FOCUS_UNATTRIBUTED = 'screen-changed-style-did-not';
	function focusReading(stop) {
		const pixels = stop ? stop.focusPixelChange : null;
		const style = stop ? stop.focusStyleChanged : null;
		if (pixels === false) return { changed: false, basis: 'pixels', reason: '' };
		if (pixels === true) {
			if (style === false) return { changed: null, basis: null, reason: FOCUS_UNATTRIBUTED };
			return { changed: true, basis: 'pixels', reason: '' };
		}
		if (style === false) return { changed: false, basis: 'style', reason: '' };
		if (style === true) return { changed: true, basis: 'style', reason: '' };
		return { changed: null, basis: null, reason: '' };
	}

	/* The advisory flags one stop carries. `prev` is the stop recorded just
	   before it, or null where it is unknown — the recording frame badges its
	   own stops without the cross-frame sequence, so the visual-jump flag,
	   which compares two stops, is only raised where `prev` is given. */
	function stopFlags(stop, prev) {
		const flags = [];
		if (!stop) return flags;
		const reading = focusReading(stop);
		if (reading.basis === 'pixels' && reading.changed === false) {
			flags.push({ type: 'no-visible-focus', message: 'Nothing on screen changed when this element took focus – check by eye for a focus indicator.' });
		} else if (reading.basis === 'style' && reading.changed === false) {
			flags.push({ type: 'no-visible-focus', message: 'No visible style change was detected when this element received focus – confirm by eye that the focus indicator is visible.' });
		} else if (reading.reason === FOCUS_UNATTRIBUTED) {
			flags.push({ type: 'focus-change-unclear', message: 'The screen changed near this element, but its own style did not – check by eye whether a focus indicator is showing.' });
		}
		if (!String(stop.name || '').trim()) {
			flags.push({ type: 'unnamed', message: 'This stop has no accessible name – a screen reader would announce its role with nothing to identify it.' });
		}
		// Focus that left the page, or wrapped from the last stop round to the
		// first, comes back wherever the browser puts it: the move is not a
		// step in the page's own focus order, so neither jump flag applies.
		const returned = !!stop.returnedFromOutside;
		if (stop.domBackwards && !returned) {
			flags.push({ type: 'order-jump', message: 'Focus moved to an element earlier in the document than the previous stop – check whether the order still makes sense visually.' });
		}
		// Rects are frame-relative, so two stops recorded in different
		// frames of the page cannot be compared for a visual jump — the
		// distance between them would be measured in two coordinate
		// spaces at once. Stops carry the frame that recorded them.
		const sameFrame = !!prev && (prev.frame || null) === (stop.frame || null);
		if (prev && sameFrame && prev.rect && stop.rect && (prev.rect.y - stop.rect.y) > 200 && !stop.domBackwards && !returned) {
			flags.push({ type: 'visual-jump', message: 'Focus jumped a long way back up the page – check the sequence matches the visual reading order.' });
		}
		if (stop.obscured === 'full') {
			flags.push({ type: 'focus-obscured-full', message: 'Focus fully hidden behind sticky content (2.4.11)' });
		} else if (stop.obscured === 'partial') {
			flags.push({ type: 'focus-obscured-partial', message: 'Focus partly covered by sticky content' });
		}
		if (stop.urlChanged) {
			flags.push({ type: 'url-changed', message: 'Focusing this changed the page address (3.2.1) – check nothing unexpected happened' });
		}
		if (stop.domChanged) {
			flags.push({ type: 'dom-changed', message: 'The page changed noticeably at this stop (3.2.1)' });
		}
		if (stop.unrequestedFocus) {
			flags.push({ type: 'unrequested-focus', message: 'Focus moved here without a key press (3.2.1)' });
		}
		return flags;
	}

	function analyseTabStops(stops) {
		const annotated = (stops || []).map((stop, index) => {
			const flags = stopFlags(stop, index > 0 ? stops[index - 1] : null);
			return Object.assign({}, stop, { flags });
		});
		const flagged = annotated.filter(s => s.flags.length);
		const trap = tabTrapSuspicion(stops);
		return {
			stops: annotated,
			trap,
			summary: {
				count: annotated.length,
				flaggedCount: flagged.length,
				noVisibleFocusCount: annotated.filter(s => s.flags.some(f => f.type === 'no-visible-focus')).length,
				unnamedCount: annotated.filter(s => s.flags.some(f => f.type === 'unnamed')).length,
				orderJumpCount: annotated.filter(s => s.flags.some(f => f.type === 'order-jump' || f.type === 'visual-jump')).length,
				obscuredCount: annotated.filter(s => s.flags.some(f => f.type === 'focus-obscured-full' || f.type === 'focus-obscured-partial')).length,
				contextChangeCount: annotated.filter(s => s.flags.some(f => f.type === 'url-changed' || f.type === 'dom-changed' || f.type === 'unrequested-focus')).length,
				flagCount: annotated.reduce((sum, s) => sum + s.flags.length, 0),
				flagKinds: TAB_STOP_FLAG_KINDS.map(kind => ({
					label: kind.label,
					count: annotated.reduce((sum, s) => sum + s.flags.filter(f => kind.types.includes(f.type)).length, 0),
				})).filter(kind => kind.count > 0),
				trapSuspected: trap.suspected,
			},
		};
	}

	/* Every tab-stop flag type belongs to exactly one kind, so the per-kind
	   flag counts always add up to the flag total the summary line states. */
	const TAB_STOP_FLAG_KINDS = [
		{ label: 'no visible focus', types: ['no-visible-focus'] },
		{ label: 'unclear focus', types: ['focus-change-unclear'] },
		{ label: 'unnamed', types: ['unnamed'] },
		{ label: 'out of order', types: ['order-jump', 'visual-jump'] },
		{ label: 'obscured', types: ['focus-obscured-full', 'focus-obscured-partial'] },
		{ label: 'context change', types: ['url-changed', 'dom-changed', 'unrequested-focus'] },
	];

	/* The one sentence that sums up a finished recording: the stop count, then
	   the flags and the stops carrying them, then the flags by kind. A stop can
	   carry more than one flag, so flags and flagged stops are counted
	   separately rather than one being read as a breakdown of the other. */
	function tabStopSummaryLine(summary, keptText) {
		const s = summary || {};
		const count = Number(s.count) || 0;
		const stops = keptText || `${count} stop${count === 1 ? '' : 's'} recorded.`;
		const flags = Number(s.flagCount) || 0;
		if (!flags) return `${stops} No flags.`;
		const flagged = Number(s.flaggedCount) || 0;
		const kinds = (s.flagKinds || []).map(kind => `${kind.count} ${kind.label}`).join(', ');
		return `${stops} ${flags} flag${flags === 1 ? '' : 's'} on ${flagged} stop${flagged === 1 ? '' : 's'}: ${kinds}.`;
	}

	/* WCAG 2.1.2 keyboard-trap suspicion: looks only at the TRAILING run of
	   stops (a trap that resolved earlier in the walk, e.g. a nav revisited
	   once before testing moved on, must not flag — see the "moved on" smoke
	   case). Tries cycle lengths 1–3 (so at most 3 distinct selectors are
	   ever involved, matching the spec) and, for each, greedily counts how
	   many whole repeats of the trailing cycle appear back-to-back at the
	   very end of the sequence. Suspicion requires at least two complete
	   repeats AND a trailing window of six or more stops; when several cycle
	   lengths qualify, the one explaining the largest trailing window wins. */
	function tabTrapSuspicion(stops) {
		const list = stops || [];
		const selectors = list.map(s => s.selector);
		const n = selectors.length;
		let best = null;
		for (let cycleLen = 1; cycleLen <= 3; cycleLen++) {
			if (n < cycleLen * 2) continue;
			const cycle = selectors.slice(n - cycleLen);
			let repeats = 1;
			let idx = n - cycleLen * 2;
			while (idx >= 0) {
				const chunk = selectors.slice(idx, idx + cycleLen);
				if (chunk.every((value, i) => value === cycle[i])) {
					repeats += 1;
					idx -= cycleLen;
				} else {
					break;
				}
			}
			const window = repeats * cycleLen;
			if (repeats >= 2 && window >= 6 && (!best || window > best.window)) {
				best = { window, cycle: cycle.slice() };
			}
		}
		if (!best) return { suspected: false, selectors: [], fromOrder: null };
		const startIndex = n - best.window;
		const fromStop = list[startIndex];
		return {
			suspected: true,
			selectors: Array.from(new Set(best.cycle)),
			fromOrder: fromStop ? fromStop.order : null,
		};
	}

	/* ---- Review-step support ----
	   The keyboard stage's review step turns each auto-detected flag into a
	   prefilled, editable finding via the tab-stop presets above. The mapping
	   is deliberately explicit: a flag type with no honest preset maps to
	   null and the auditor picks a preset by hand. A focusable control with
	   no accessible name always fails 4.1.2, whatever else it fails. */
	const FLAG_PRESETS = {
		'no-visible-focus': 'focus-visible',
		'order-jump': 'focus-order',
		'visual-jump': 'focus-order',
		'focus-obscured-full': 'focus-obscured',
		'focus-obscured-partial': 'focus-obscured',
		'url-changed': 'focus-context-change',
		'dom-changed': 'focus-context-change',
		'unrequested-focus': 'focus-context-change',
		'unnamed': 'control-no-name',
		'trap': 'keyboard-trap',
		'unreached': 'keyboard-unreachable',
	};

	function presetForFlagType(flagType) {
		const presetId = FLAG_PRESETS[flagType] || null;
		return presetId ? presetFor('tabStops', presetId) : null;
	}

	/* Dialog helper evidence → recommended preset ids, the same contract as
	   presetForFlagType: the panel offers these first with the
	   detected-automatically caveat, and the auditor decides. Evidence is
	   the panel's `helperState.dialog` memory: `focusInside` (was focus
	   inside the dialog when it was checked open — false recommends
	   focus-not-moved; null/undefined means unchecked and recommends
	   nothing), `stopsOutside` (recorded tab stops that resolved outside
	   the dialog), `closedChecked` with `stillOpen` (the after-Escape check
	   found the dialog still open) and `afterFocusIsBody` (the dialog
	   closed but focus dropped to the document top). Pure and throw-free:
	   malformed evidence recommends nothing. */
	function dialogRecommendedPresets(evidence) {
		if (!evidence || typeof evidence !== 'object') return [];
		const ids = [];
		if (evidence.focusInside === false) ids.push('dialog-focus-not-moved');
		if (Array.isArray(evidence.stopsOutside) && evidence.stopsOutside.length > 0) ids.push('dialog-focus-escapes');
		if (evidence.closedChecked && evidence.stillOpen) ids.push('dialog-no-escape');
		if (evidence.closedChecked && !evidence.stillOpen && evidence.afterFocusIsBody) ids.push('dialog-focus-lost');
		return ids;
	}

	/* ---- 320 px reflow walkthrough support ----
	   walkthroughStep(helperId, index) resolves the by-eye check at `index`,
	   clamped into range, alongside the position and total the surfaces show
	   as "Check N of M". A helper with no walkthrough returns null. Pure and
	   throw-free: a malformed index lands on the first step. */
	function walkthroughStep(helperId, index) {
		const helper = helperById(helperId);
		const steps = (helper && Array.isArray(helper.walkthroughSteps)) ? helper.walkthroughSteps : [];
		if (!steps.length) return null;
		const raw = Math.floor(Number(index));
		const at = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), steps.length - 1) : 0;
		return { index: at, count: steps.length, step: steps[at] };
	}

	/* Sub-pixel rounding and scrollbar noise are not evidence — the same
	   tolerance ScannerReflowScan.EDGE_TOLERANCE_PX applies when it decides a
	   diff carries evidence at all. Restated here rather than imported: the
	   side panel loads helpers.js without reflow-scan.js, and
	   smoke_reflow320_helper.js pins the two values equal. */
	const REFLOW_OVERFLOW_TOLERANCE_PX = 3;

	/* The fixed state label ScannerReflowScan.REFLOW_LABEL stamps on reflow
	   findings — restated for the same reason as the tolerance above, and
	   pinned equal by the same smoke. The panel uses it to recognise findings
	   whose evidence is only honest at 320 px. */
	const REFLOW_STATE_LABEL = '320 px reflow view';

	/* The fixed state label ScannerTextResize.TEXT_RESIZE_LABEL stamps on 200%
	   text findings, restated for the same reason: their evidence is only
	   honest while the text is enlarged. */
	const TEXT_RESIZE_STATE_LABEL = '200% text view';

	/* Automated 320 px evidence → recommended presets for the walkthrough's
	   Log-a-failure list, the same contract as presetForFlagType. Takes a
	   ScannerReflowScan.diffReflowMetrics result: newly clipped text
	   recommends the content-loss preset, overflow past the tolerance
	   recommends the two-dimensional-scrolling preset. The overlap and
	   disclosure presets are never recommended — nothing measures them, so
	   only the auditor's eyes can raise them. Pure and throw-free:
	   malformed evidence recommends nothing. */
	function reflow320RecommendedPresets(diff) {
		if (!diff || typeof diff !== 'object' || !diff.hasEvidence) return [];
		const ids = [];
		const newlyClipped = Array.isArray(diff.newlyClipped) ? diff.newlyClipped : [];
		if (newlyClipped.length > 0) ids.push('reflow-content-loss');
		if ((Number(diff.horizontalOverflowPx) || 0) > REFLOW_OVERFLOW_TOLERANCE_PX) ids.push('reflow-horizontal-scroll');
		return ids;
	}

	// Consistency flags (ScannerConsistency.analyseConsistency) → the
	// site-wide consistency presets, same contract as presetForFlagType.
	const CONSISTENCY_FLAG_PRESETS = {
		'duplicate-title': 'duplicate-titles',
		'empty-title': 'duplicate-titles',
		'nav-differs': 'inconsistent-navigation',
		'inconsistent-identification': 'inconsistent-identification',
		'help-missing': 'inconsistent-help',
		'help-placement': 'inconsistent-help',
	};

	function presetForConsistencyFlag(flagType) {
		const presetId = CONSISTENCY_FLAG_PRESETS[flagType] || null;
		return presetId ? presetFor('consistency', presetId) : null;
	}

	/* expectedVsActual(tabbables, stops) — the Accessibility Insights-style
	   diff for the review step: which of the page's currently tabbable
	   elements were never reached during the recording (2.1.1 evidence).
	   `tabbables` come from the content script's read-only census
	   (helper:tab-expected); matching is by selector, so an element the page
	   re-rendered under a new selector counts as unreached — the list is an
	   advisory prompt for the auditor's judgement, never an automatic
	   failure. */
	function expectedVsActual(tabbables, stops) {
		const reachedSelectors = new Set((stops || []).map(s => s.selector));
		const unreached = (tabbables || []).filter(t => t && t.selector && !reachedSelectors.has(t.selector));
		return {
			expectedCount: (tabbables || []).length,
			reachedCount: (tabbables || []).length - unreached.length,
			unreached,
		};
	}

	/* createKeyedLock() — a per-key serial lock for async work. Tasks queued
	   under the same key run strictly one after another, in call order;
	   tasks under different keys run independently. The worker uses one of
	   these keyed by tab id so a manual scan, an auto-drive scan and a
	   background recording scan can never interleave on the same tab. A
	   task's rejection reaches its own caller but never poisons the queue —
	   the next task still runs.
	   With a `name`, the lock also holds across the worker and every open
	   panel, through the browser's own lock manager. */
	function createKeyedLock(name) {
		const tails = new Map();
		const locks = name && typeof navigator !== 'undefined' && navigator.locks;
		return function withLock(key, task) {
			const tail = tails.get(key) || Promise.resolve();
			const run = tail.then(() => (locks ? locks.request(`${name}:${key}`, () => task()) : task()));
			const settled = run.catch(() => { /* the task's failure is its caller's to handle */ });
			tails.set(key, settled);
			settled.then(() => {
				if (tails.get(key) === settled) tails.delete(key);
			});
			return run;
		};
	}

	/* nudgeRegionRect(rect, key, shiftKey, viewport, step) — the keyboard
	   half of the area-selection layer (a drag-only
	   selection fails WCAG 2.5.7, which an accessibility tool must not do).
	   Arrow keys move the box; Shift with an arrow key resizes its right and
	   bottom edges. Pure geometry: returns a new rect clamped inside the
	   viewport, never smaller than the 8×8 slip threshold when resizing, and
	   returns the rect unchanged for any key it does not handle. */
	function nudgeRegionRect(rect, key, shiftKey, viewport, step) {
		const current = {
			x: Math.round(Number(rect && rect.x) || 0),
			y: Math.round(Number(rect && rect.y) || 0),
			width: Math.round(Number(rect && rect.width) || 0),
			height: Math.round(Number(rect && rect.height) || 0),
		};
		const deltas = {
			ArrowLeft: [-1, 0],
			ArrowRight: [1, 0],
			ArrowUp: [0, -1],
			ArrowDown: [0, 1],
		};
		const delta = deltas[key];
		if (!delta) return current;
		const vw = Math.max(0, Math.round(Number(viewport && viewport.width) || 0));
		const vh = Math.max(0, Math.round(Number(viewport && viewport.height) || 0));
		const move = Math.max(1, Math.round(Number(step) || 0) || 24);
		if (shiftKey) {
			// Grow or shrink the right/bottom edges: never below 8×8 (the
			// selection layer's slip threshold), never past the viewport.
			current.width = Math.max(8, Math.min(current.width + delta[0] * move, vw - current.x));
			current.height = Math.max(8, Math.min(current.height + delta[1] * move, vh - current.y));
		} else {
			current.x = Math.min(Math.max(0, current.x + delta[0] * move), Math.max(0, vw - current.width));
			current.y = Math.min(Math.max(0, current.y + delta[1] * move), Math.max(0, vh - current.height));
		}
		return current;
	}

	/* ---- Page inspector analysis ----
	   Each analyser takes the raw evidence a collect or probe command returns
	   and gives the panel and the review ledger one shape:
	     { items: [{ selector, html, label, detail, pageUrl?, flags: [{ type, wcag, message }] }],
	       count, flaggedCount, notes: [string] }
	   Flags are prompts for the auditor's eyes, never failures. Pure and
	   throw-free: malformed evidence analyses as nothing found. */

	const LEDGER_NODE_CAP = 40;
	const LAYOUT_TOLERANCE_PX = 8;

	const LEDGER_HELP = {
		structure: 'Reading order to check against the visual order',
		hoverContent: 'Content on hover or focus to check',
		charKeys: 'Single-key shortcuts and access keys to check',
		tables: 'Table headers to check',
		media: 'Audio and video to check',
		liveRegions: 'Status messages and live regions to check',
		multipleWays: 'Ways to find pages to check',
	};

	function inspectorFlag(type, wcag, message) {
		return { type, wcag: wcag || '', message };
	}

	function inspectorResult(items, notes) {
		const list = Array.isArray(items) ? items : [];
		return {
			items: list,
			count: list.length,
			flaggedCount: list.filter(item => item.flags.length).length,
			notes: (notes || []).filter(Boolean),
		};
	}

	function shortText(value, max) {
		const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
		const limit = max || 60;
		return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
	}

	function asList(value) {
		return Array.isArray(value) ? value : [];
	}

	function plural(count, one, many) {
		return `${count} ${count === 1 ? one : (many || `${one}s`)}`;
	}

	function rectOf(value) {
		const rect = value && value.rect;
		if (!rect) return null;
		const x = Number(rect.x);
		const y = Number(rect.y);
		const width = Number(rect.width);
		const height = Number(rect.height);
		if (![x, y, width, height].every(Number.isFinite)) return null;
		return { x, y, width, height };
	}

	function overlap(startA, lengthA, startB, lengthB) {
		return Math.min(startA + lengthA, startB + lengthB) - Math.max(startA, startB);
	}

	/* Reading order. `blocks` are the page's text blocks and controls in
	   source order, each with its page rectangle and whether CSS moved it
	   ({ order, selector, html, tag, text, rect, reordered }); `rtl` is the
	   page's direction. A block read after one it sits above, in the same
	   column, or after one it sits beside the wrong way on the same line,
	   reads in a different order from the one the screen shows. A move to
	   the top of the next column is ordinary and is not flagged. */
	function analyseReadingOrder(evidence) {
		const source = evidence || {};
		const blocks = asList(source.blocks);
		const rtl = !!source.rtl;
		const items = blocks.map((block, index) => {
			const flags = [];
			const rect = rectOf(block);
			const prev = index > 0 ? rectOf(blocks[index - 1]) : null;
			if (rect && prev) {
				const sameColumn = overlap(rect.x, rect.width, prev.x, prev.width) > 0;
				const sameLine = overlap(rect.y, rect.height, prev.y, prev.height) > Math.min(rect.height, prev.height) / 2;
				if (sameColumn && rect.y + rect.height <= prev.y - LAYOUT_TOLERANCE_PX) {
					flags.push(inspectorFlag('reads-upward', '1.3.2', 'Read after content that sits below it on the screen – check the order still makes sense.'));
				} else if (sameLine && !sameColumn) {
					const backwards = rtl
						? rect.x >= prev.x + prev.width + LAYOUT_TOLERANCE_PX
						: rect.x + rect.width <= prev.x - LAYOUT_TOLERANCE_PX;
					if (backwards) {
						flags.push(inspectorFlag('reads-backwards', '1.3.2', `Read after content to its ${rtl ? 'left' : 'right'} on the same line – check the order still makes sense.`));
					}
				}
			}
			if (block && block.reordered) {
				flags.push(inspectorFlag('css-reordered', '1.3.2', 'Moved on screen by CSS ordering or a reversed flex direction, so it is shown in a different place from where it is read.'));
			}
			return {
				selector: String((block && block.selector) || ''),
				html: String((block && block.html) || ''),
				label: `${index + 1}. ${String((block && block.tag) || '')} ${shortText(block && block.text) ? `“${shortText(block && block.text)}”` : ''}`.trim(),
				detail: '',
				flags,
			};
		});
		const notes = [];
		if (Number(source.total) > blocks.length) notes.push(`The first ${blocks.length} of ${source.total} blocks were read.`);
		return inspectorResult(items, notes);
	}

	/* Content on hover or focus. `candidates` are the likely triggers
	   ({ selector, html, tag, name, kind, focusable }, kind one of
	   'describedby', 'tooltip', 'popup' or 'title'); `probes`, present after
	   the explicit probe, say per trigger what appeared on hover and on
	   focus, whether Escape closed it and whether it stayed up when the
	   pointer moved onto it — true, false, or null where it was not tried. */
	function analyseHoverContent(evidence) {
		const source = evidence || {};
		const probes = new Map(asList(source.probes).map(probe => [String(probe.selector || ''), probe]));
		const probed = asList(source.probes).length > 0;
		let silent = 0;
		const items = asList(source.candidates).map(candidate => {
			const flags = [];
			const probe = probes.get(String(candidate.selector || '')) || null;
			if (candidate.kind === 'title') {
				flags.push(inspectorFlag('title-only', '', 'Its text shows only as the browser’s own title tooltip, which never appears on keyboard focus – check the text is available another way.'));
			}
			let detail = '';
			if (probe) {
				const appeared = !!(probe.appearedOnHover || probe.appearedOnFocus);
				if (!appeared) silent += 1;
				if (probe.appearedOnHover && candidate.focusable && probe.appearedOnFocus === false) {
					flags.push(inspectorFlag('hover-only', '2.1.1', 'Content appeared on hover but not on keyboard focus.'));
				}
				if (appeared && probe.dismissedByEscape === false) {
					flags.push(inspectorFlag('no-escape', '1.4.13', 'Escape did not close the content that appeared.'));
				}
				if (probe.appearedOnHover && probe.staysOnPointerMove === false) {
					flags.push(inspectorFlag('not-hoverable', '1.4.13', 'The content disappeared when the pointer moved from the trigger onto it.'));
				}
				const answer = value => (value === true ? 'yes' : value === false ? 'no' : 'not tried');
				detail = appeared
					? `Appeared on hover: ${answer(probe.appearedOnHover)}. On focus: ${answer(probe.appearedOnFocus)}. Escape closed it: ${answer(probe.dismissedByEscape)}.${probe.contentText ? ` It read “${shortText(probe.contentText, 80)}”.` : ''}`
					: 'Nothing appeared to the probe.';
			}
			const name = shortText(candidate.name);
			return {
				selector: String(candidate.selector || ''),
				html: String(candidate.html || ''),
				label: `${String(candidate.tag || '')}${name ? ` “${name}”` : ''}`,
				detail,
				flags,
			};
		});
		const notes = [];
		if (probed && silent) notes.push(`Nothing appeared for ${plural(silent, 'trigger')}. Content shown by CSS alone does not respond to the probe – hover over and Tab to those by hand.`);
		if (Number(source.total) > items.length) notes.push(`The first ${items.length} of ${source.total} likely triggers were listed.`);
		return inspectorResult(items, notes);
	}

	const KEY_EFFECTS = {
		prevented: 'the page cancelled the key’s usual action',
		changed: 'the page content changed',
		focus: 'focus moved',
		scrolled: 'the page scrolled',
		address: 'the address changed',
	};

	/* Character-key shortcuts and access keys. `keys`, present after the
	   explicit probe, lists what each single key did with focus on the page
	   ({ key, effects }); `accesskeys` lists the page's accesskey
	   attributes ({ selector, html, key, name }). An access key needs a
	   modifier, so it is never a single-character shortcut; a key two
	   elements share is flagged because only one of them can work. */
	function analyseCharKeys(evidence) {
		const source = evidence || {};
		const items = [];
		asList(source.keys).forEach(entry => {
			const effects = asList(entry.effects).filter(effect => KEY_EFFECTS[effect]);
			if (!effects.length) return;
			const key = String(entry.key || '');
			items.push({
				selector: ':root',
				html: `Key: ${key}`,
				label: `Key “${key}”`,
				detail: '',
				flags: [inspectorFlag('key-acts', '2.1.4', `Pressing “${key}” with focus on the page: ${effects.map(effect => KEY_EFFECTS[effect]).join(', ')}. Check whether the shortcut can be turned off or remapped.`)],
			});
		});
		const counts = new Map();
		asList(source.accesskeys).forEach(entry => {
			const key = String(entry.key || '').toLowerCase();
			counts.set(key, (counts.get(key) || 0) + 1);
		});
		asList(source.accesskeys).forEach(entry => {
			const key = String(entry.key || '');
			const name = shortText(entry.name);
			const flags = counts.get(key.toLowerCase()) > 1
				? [inspectorFlag('duplicate-accesskey', '', `Another element uses the access key “${key}” too – only one of them can work.`)]
				: [];
			items.push({
				selector: String(entry.selector || ''),
				html: String(entry.html || ''),
				label: `Access key “${key}”${name ? ` – ${name}` : ''}`,
				detail: 'Needs a modifier key, so it is not a single-character shortcut.',
				flags,
			});
		});
		const notes = [];
		if (source.probed && !asList(source.keys).some(entry => asList(entry.effects).length)) {
			notes.push('No single key changed anything with focus on the page.');
		}
		return inspectorResult(items, notes);
	}

	/* Tables. One record per table ({ selector, html, name, presentational,
	   hasCaption, rows, cols, thCount, emptyHeaderCount, brokenHeadersRefs,
	   cellsChecked, cellsWithoutHeaders, sample: [{ cell, headers }] }). A
	   grid of two or more rows and columns with no header cells may be data
	   or layout — the flag asks which. */
	function analyseTables(evidence) {
		const source = evidence || {};
		const items = asList(source.tables).map((table, index) => {
			const flags = [];
			const rows = Number(table.rows) || 0;
			const cols = Number(table.cols) || 0;
			const thCount = Number(table.thCount) || 0;
			if (table.presentational) {
				if (thCount || table.hasCaption) {
					flags.push(inspectorFlag('layout-has-headers', '1.3.1', 'Marked as a layout table but carries header cells or a caption.'));
				}
			} else if (!thCount && rows >= 2 && cols >= 2) {
				flags.push(inspectorFlag('no-header-cells', '1.3.1', 'No header cells. If it holds data, it needs them; if it only lays content out, mark it role="presentation".'));
			}
			if (!table.presentational && thCount && Number(table.cellsWithoutHeaders) > 0) {
				flags.push(inspectorFlag('cells-without-headers', '1.3.1', `${Number(table.cellsWithoutHeaders)} of ${plural(Number(table.cellsChecked) || 0, 'data cell')} checked have no header tied to them.`));
			}
			if (Number(table.brokenHeadersRefs) > 0) {
				flags.push(inspectorFlag('broken-headers-reference', '1.3.1', `headers attributes point at ${plural(Number(table.brokenHeadersRefs), 'id')} not found in the table.`));
			}
			if (Number(table.emptyHeaderCount) > 0) {
				flags.push(inspectorFlag('empty-header', '1.3.1', `${plural(Number(table.emptyHeaderCount), 'header cell')} with no text.`));
			}
			const name = shortText(table.name);
			const sample = asList(table.sample).slice(0, 4).map(entry => {
				const headers = asList(entry.headers).map(header => shortText(header, 30)).filter(Boolean);
				return `“${shortText(entry.cell, 30)}” – ${headers.length ? `headers: ${headers.join(', ')}` : 'no headers'}`;
			});
			return {
				selector: String(table.selector || ''),
				html: String(table.html || ''),
				label: `Table ${index + 1}${name ? ` “${name}”` : ''} – ${plural(rows, 'row')}, ${plural(cols, 'column')}${table.presentational ? ', layout' : ''}`,
				detail: sample.length ? `Cells read with their headers: ${sample.join('; ')}.` : '',
				flags,
			};
		});
		return inspectorResult(items, []);
	}

	/* Audio and video. One record per item ({ selector, html, kind, name,
	   autoplay, muted, playing, captionTracks, descriptionTracks,
	   transcriptNearby }, kind 'video', 'audio' or 'embed'). Markup can
	   show a caption track is missing but not that captions are: the player
	   may draw its own, or they may be burned into the picture, so each
	   flag says what to play and listen for. */
	function analyseMedia(evidence) {
		const source = evidence || {};
		const items = asList(source.items).map(item => {
			const flags = [];
			const kind = String(item.kind || '');
			if ((item.autoplay || item.playing) && item.muted !== true) {
				flags.push(inspectorFlag('autoplay-sound', '1.4.2', 'Set to play by itself with sound – check it stops within three seconds, or that a pause, stop or volume control comes first on the page.'));
			}
			if (kind === 'video' && !(Number(item.captionTracks) > 0)) {
				flags.push(inspectorFlag('no-caption-track', '1.2.2', 'No captions track in the markup – play it and check for captions drawn by the player or burned into the picture.'));
			}
			if (kind === 'video' && !(Number(item.descriptionTracks) > 0)) {
				flags.push(inspectorFlag('no-description-track', '1.2.5', 'No audio description track in the markup – check whether the video shows anything its soundtrack never says.'));
			}
			if (kind === 'embed') {
				flags.push(inspectorFlag('embedded-player', '', 'An embedded player – its captions and audio description live inside it. Open its settings to check.'));
			}
			if (!item.transcriptNearby) {
				flags.push(inspectorFlag('no-transcript-nearby', '1.2.1', 'No transcript was found next to it – check for one elsewhere on the page.'));
			}
			const name = shortText(item.name);
			const kindLabel = kind === 'embed' ? 'Embedded player' : kind === 'audio' ? 'Audio' : 'Video';
			return {
				selector: String(item.selector || ''),
				html: String(item.html || ''),
				label: `${kindLabel}${name ? ` “${name}”` : ''}`,
				detail: kind === 'embed' ? '' : `Captions tracks: ${Number(item.captionTracks) || 0}. Description tracks: ${Number(item.descriptionTracks) || 0}.${item.autoplay ? ' Plays by itself.' : ''}${item.muted ? ' Muted.' : ''}`,
				flags,
			};
		});
		return inspectorResult(items, []);
	}

	/* Status messages and live regions. `regions` lists the live regions on
	   the page now ({ selector, html, role, live, hidden, text }); `events`,
	   present once the auditor has watched the page, lists the text that
	   arrived while they did ({ selector, html, text, inRegion,
	   looksLikeStatus }). A region that exists before its text arrives is
	   the pattern that works, so an empty region is never flagged. */
	function analyseLiveRegions(evidence) {
		const source = evidence || {};
		const items = [];
		asList(source.regions).forEach(region => {
			const flags = [];
			if (region.live === 'assertive' && region.role !== 'alert') {
				flags.push(inspectorFlag('assertive', '', 'Assertive – it interrupts whatever the screen reader is saying. Check it is kept for urgent messages.'));
			}
			if (region.hidden) {
				flags.push(inspectorFlag('hidden-region', '', 'Hidden at the moment. Text added at the same moment it is shown is often not announced – check with a screen reader.'));
			}
			const text = shortText(region.text);
			items.push({
				selector: String(region.selector || ''),
				html: String(region.html || ''),
				label: `${region.role ? `role="${region.role}"` : `aria-live="${region.live || ''}"`}${text ? ` – “${text}”` : ' – empty'}`,
				detail: '',
				flags,
			});
		});
		asList(source.events).forEach(event => {
			const text = shortText(event.text, 80);
			const flags = (!event.inRegion && event.looksLikeStatus)
				? [inspectorFlag('outside-live-region', '4.1.3', `“${text}” appeared outside any live region – if it is a status message, a screen reader will not announce it.`)]
				: [];
			items.push({
				selector: String(event.selector || ''),
				html: String(event.html || ''),
				label: event.inRegion ? `Arrived in a live region: “${text}”` : `Arrived outside any live region: “${text}”`,
				detail: '',
				flags,
			});
		});
		const notes = [];
		if (Array.isArray(source.events) && !source.events.length && !source.watching) notes.push('No new text arrived while the page was watched.');
		return inspectorResult(items, notes);
	}

	const WAY_LABELS = {
		navigation: 'navigation menu',
		search: 'site search',
		siteMap: 'site map link',
		index: 'A–Z index link',
		breadcrumb: 'breadcrumb trail',
		contents: 'table of contents',
	};

	// The ways one page record names, in a fixed order.
	function waysOf(ways) {
		if (!ways || typeof ways !== 'object') return null;
		return Object.keys(WAY_LABELS).filter(key => (key === 'navigation' ? Number(ways.navigation) > 0 : !!ways[key]));
	}

	/* Multiple ways across the sample. `pages` is the session's page map;
	   each page's ways come from the helper's own reading of it
	   (`multipleWays`) or from the record its scan kept (`consistency.ways`).
	   A breadcrumb trail is listed but not counted: it reaches the pages
	   above, not the page itself. */
	function analyseMultipleWays(pages) {
		const map = pages && typeof pages === 'object' ? pages : {};
		const items = [];
		let unrecorded = 0;
		Object.keys(map).forEach(key => {
			const page = map[key] || {};
			const ways = waysOf(page.multipleWays || (page.consistency && page.consistency.ways));
			if (!ways) { unrecorded += 1; return; }
			const counted = ways.filter(way => way !== 'breadcrumb');
			const flags = counted.length < 2
				? [inspectorFlag('fewer-than-two-ways', '2.4.5', `${counted.length === 1 ? 'Only one way' : 'No way'} to find pages was detected here – check for others, such as related links, unless the page is a step in a process.`)]
				: [];
			const title = shortText((page.consistency && page.consistency.title) || page.title || '');
			items.push({
				selector: ':root',
				html: `Ways: ${ways.join(', ') || 'none'}`,
				pageUrl: String(page.url || key),
				pageKey: key,
				label: title || String(page.url || key),
				detail: ways.length ? `Found: ${ways.map(way => WAY_LABELS[way]).join(', ')}.` : 'No ways to find other pages were detected.',
				flags,
			});
		});
		const notes = [];
		if (unrecorded) notes.push(`${plural(unrecorded, 'sample page has', 'sample pages have')} no record yet – scan ${unrecorded === 1 ? 'it' : 'them'}, or open ${unrecorded === 1 ? 'it' : 'each'} and choose Add this page.`);
		return inspectorResult(items, notes);
	}

	// One analyser per inspector, over the evidence its commands return.
	function analyseHelperEvidence(helperId, evidence) {
		const source = evidence || {};
		if (helperId === 'structure') return analyseReadingOrder(source.readingOrder);
		if (helperId === 'hoverContent') return analyseHoverContent(source);
		if (helperId === 'charKeys') return analyseCharKeys(source);
		if (helperId === 'tables') return analyseTables(source);
		if (helperId === 'media') return analyseMedia(source);
		if (helperId === 'liveRegions') return analyseLiveRegions(source);
		if (helperId === 'multipleWays') return analyseMultipleWays(source.pages);
		return null;
	}

	/* The review-ledger rule an analysis writes: one untagged rule, one node
	   per flagged item, in the axe result shape shared/normalise.js already
	   takes. The empty `tags` array keeps every item advisory — it can be
	   reviewed and exported as a pointer to its check, never as a finding.
	   Null when nothing is flagged, which clears the page's open items. */
	function helperAdvisoryRule(helperId, analysis) {
		const helper = helperById(helperId);
		if (!helper || !helper.ledgerRule || !analysis) return null;
		const nodes = asList(analysis.items)
			.filter(item => asList(item.flags).length)
			.slice(0, LEDGER_NODE_CAP)
			.map(item => ({
				target: [String(item.selector || ':root')],
				html: String(item.html || '').slice(0, 500),
				failureSummary: [item.label].concat(item.flags.map(flag => flag.message)).filter(Boolean).join('\n'),
			}));
		if (!nodes.length) return null;
		return {
			id: helper.ledgerRule,
			tags: [],
			help: LEDGER_HELP[helperId] || helper.title,
			helpUrl: '',
			impact: null,
			nodes,
		};
	}

	// The presets an analysis's flags point at, for the recommended list.
	function inspectorRecommendedPresets(helperId, analysis) {
		const helper = helperById(helperId);
		const map = (helper && helper.flagPresets) || {};
		const ids = [];
		asList(analysis && analysis.items).forEach(item => asList(item.flags).forEach(flag => {
			const presetId = map[flag.type];
			if (presetId && !ids.includes(presetId)) ids.push(presetId);
		}));
		return ids;
	}

	// The helper whose ledger rule this is, for the guidance and the
	// review item's launch back to its card.
	function helperForLedgerRule(ruleId) {
		const id = Object.keys(HELPERS).find(key => HELPERS[key].ledgerRule === ruleId);
		return id ? HELPERS[id] : null;
	}

	/* hasPanelContext(contexts) — is any extension context the side panel
	   document? Fed from chrome.runtime.getContexts, whose result is
	   authoritative where the worker's own port refcount is not: a restarted
	   worker has forgotten its ports, but the contexts list still shows the
	   open panel. Matched by document URL so the popped-out window (the same
	   sidepanel.html running as a tab/popup) counts as the panel too. */
	function hasPanelContext(contexts) {
		return Array.isArray(contexts) && contexts.some(context =>
			context && typeof context.documentUrl === 'string'
			&& /\/sidepanel\/sidepanel\.html(?:[?#]|$)/.test(context.documentUrl)
		);
	}

	/* ---- Page inventories: links, images and form fields ----
	   The page side collects one row per visible element, in document order,
	   capped at INVENTORY_ROW_CAP with the true total reported beside it:
	     links:  { selector, name, destination, newWindow }
	     images: { selector, name, source, decorative }
	     fields: { selector, name, kind, states, placeholderOnly }
	   groupInventory sorts those rows into the flags an auditor looks at first
	   and the rest. A row that several flags apply to sits under the first in
	   the order each kind lists them. The result is an aid read beside a
	   check: it never answers one and is never saved. */
	const INVENTORY_ROW_CAP = 300;
	const INVENTORY_KINDS = Object.freeze(['links', 'images', 'fields']);
	// Flag keys in the order a row is tried against them.
	const INVENTORY_FLAGS = Object.freeze({
		links: Object.freeze(['noName', 'sameName', 'newWindow']),
		images: Object.freeze(['noAlt', 'decorative']),
		fields: Object.freeze(['noLabel', 'placeholderOnly']),
	});

	function inventoryNameKey(name) {
		return String(name == null ? '' : name).replace(/\s+/g, ' ').trim().toLowerCase();
	}

	// The flag a row falls under, or '' where none applies. `shared` maps a
	// link's name key to the set of destinations that name points at.
	function inventoryFlagFor(kind, row, shared) {
		const empty = !inventoryNameKey(row.name);
		if (kind === 'links') {
			if (empty) return 'noName';
			if (shared.get(inventoryNameKey(row.name)).size >= 2) return 'sameName';
			return row.newWindow ? 'newWindow' : '';
		}
		if (kind === 'images') {
			if (row.decorative) return 'decorative';
			return empty ? 'noAlt' : '';
		}
		if (empty) return 'noLabel';
		return row.placeholderOnly ? 'placeholderOnly' : '';
	}

	/* groupInventory(kind, rows, total) -> {
	     kind, shown, total, truncated, flaggedCount,
	     groups: [{ flag, rows, count? }],   flagged rows, one group per flag
	     rest: [row]                         rows with no flag
	   }
	   Same-name links form one group per shared name; its `count` is the
	   number of distinct destinations, and the group's `name` is that name
	   as the first of its rows spells it. */
	function groupInventory(kind, rows, total) {
		const flagOrder = INVENTORY_FLAGS[kind];
		if (!flagOrder) throw new Error(`Unknown inventory kind: ${kind}`);
		const all = Array.isArray(rows) ? rows : [];
		const shownRows = all.slice(0, INVENTORY_ROW_CAP);
		const reported = Math.max(Number(total) || 0, all.length);
		const shared = new Map();
		if (kind === 'links') {
			shownRows.forEach(row => {
				const key = inventoryNameKey(row.name);
				if (!key) return;
				if (!shared.has(key)) shared.set(key, new Set());
				shared.get(key).add(String(row.destination == null ? '' : row.destination));
			});
		}
		const byGroup = new Map();
		const order = [];
		const rest = [];
		shownRows.forEach(row => {
			const flag = inventoryFlagFor(kind, row, shared);
			if (!flag) { rest.push(row); return; }
			// One group per flag, except same-name links: one per shared name.
			const id = flag === 'sameName' ? `sameName:${inventoryNameKey(row.name)}` : flag;
			if (!byGroup.has(id)) {
				const group = { flag, rows: [] };
				if (flag === 'sameName') {
					group.name = row.name;
					group.count = shared.get(inventoryNameKey(row.name)).size;
				}
				byGroup.set(id, group);
				order.push(id);
			}
			byGroup.get(id).rows.push(row);
		});
		const groups = order.map(id => byGroup.get(id))
			.sort((a, b) => flagOrder.indexOf(a.flag) - flagOrder.indexOf(b.flag));
		return {
			kind,
			shown: shownRows.length,
			total: reported,
			truncated: reported > shownRows.length,
			flaggedCount: shownRows.length - rest.length,
			groups,
			rest,
		};
	}

	/* bypassReading(facts) -> { skipLink, main, heading, proposed }
	   What the page offers for getting past repeated blocks (2.4.1), from
	   what helper:bypass-collect read. `skipLink` is 'works' (the first Tab
	   stop links to a place on the page that exists), 'broken' (to one that
	   does not), 'none' (it links nowhere on the page) or 'empty' (the page
	   has no Tab stop). A working skip link, a main landmark or a heading
	   marking where the content starts is each a way past the repeated
	   blocks, so the answer proposed is 'yes' with any of them and 'no'
	   with none. It is a proposal: the auditor answers the check. */
	function bypassReading(facts) {
		const f = facts || {};
		const first = f.firstStop || null;
		let skipLink = 'empty';
		if (first) skipLink = first.inPage ? (first.targetFound ? 'works' : 'broken') : 'none';
		const main = Number(f.mainCount) > 0;
		const heading = !!(f.heading && collapseText(f.heading.text));
		return { skipLink, main, heading, proposed: skipLink === 'works' || main || heading ? 'yes' : 'no' };
	}

	/* ---- Annotation drawing, shared by the capture overlay and the pinned card ----
	   Both bundles draw the box and the card through these, so a capture
	   and a staged overlay hold the same pixels. Each takes the document it
	   draws into, so nothing here touches a page by itself. Every property is
	   set with !important and the text properties a page or a reading tool
	   may change are pinned, so the evidence reads the same on any site. */
	const ANNOTATION_FONT = '-apple-system, "Segoe UI", Roboto, Arial, sans-serif';
	const ANNOTATION_TEXT_PINS = Object.freeze({
		'letter-spacing': 'normal',
		'word-spacing': 'normal',
		'text-transform': 'none',
		'text-indent': '0',
		'font-style': 'normal',
		'forced-color-adjust': 'none',
	});
	const ANNOTATION_CARD_MARGIN_PX = 10;

	function styleAnnotationNode(el, styles) {
		Object.keys(styles).forEach(key => el.style.setProperty(key, styles[key], 'important'));
	}

	/* The tag strip's texts: a tag is a string or { source, text }. */
	function annotationTagTexts(tags) {
		if (!Array.isArray(tags)) return [];
		return tags.map(tag => (tag && typeof tag === 'object' ? tag.text : tag))
			.filter(text => typeof text === 'string' && text.trim());
	}

	/* The card for `payload` ({ description, showCode, codeSnippet,
	   includeTags, tags }) in `look` (ScannerPalette.annotationStyle), or
	   null when the card would hold nothing. `layout` is 'overlay' (placed by
	   the caller in document coordinates) or 'pinned' (fixed to the top left
	   of the viewport). Compact keeps the code and the tag strip and drops
	   the description. */
	function annotationCardNode(doc, payload, look, layout, options) {
		const p = payload || {};
		const card = look.card;
		const compact = !!(options && options.compact) || card.detail === 'compact';
		const tags = p.includeTags === false ? [] : annotationTagTexts(p.tags);
		const showText = !compact && typeof p.description === 'string' && p.description !== '';
		const showCode = !!(p.showCode && p.codeSnippet);
		if (!showText && !showCode && !tags.length) return null;
		const node = doc.createElement('div');
		node.setAttribute('role', 'presentation');
		node.setAttribute('aria-hidden', 'true');
		const placement = layout === 'pinned'
			? {
				'position': 'fixed', 'left': '16px', 'top': '16px',
				'max-width': `${Math.max(260, Math.min(460, ((options && options.viewportWidth) || 460) - 32))}px`,
			}
			: { 'position': 'absolute', 'width': 'max-content', 'max-width': '400px', 'min-width': '220px' };
		styleAnnotationNode(node, Object.assign(placement, {
			'background': card.bg,
			'color': card.text,
			'border': card.accent ? `2px solid ${look.hex}` : `1px solid ${card.border}`,
			'border-radius': '8px',
			'font-family': ANNOTATION_FONT,
			'font-size': '16px',
			'font-weight': '400',
			'line-height': '1.5',
			'display': 'flex',
			'flex-direction': 'column',
			'gap': '12px',
			'padding': '12px 16px',
			'z-index': '2147483645',
			'pointer-events': 'none',
			'box-sizing': 'border-box',
			'text-align': 'left',
		}, ANNOTATION_TEXT_PINS));

		if (showText) {
			const description = doc.createElement('div');
			description.textContent = p.description;
			styleAnnotationNode(description, Object.assign({ 'margin': '0', 'font-weight': '400' }, ANNOTATION_TEXT_PINS));
			node.appendChild(description);
		}
		if (showCode) {
			const code = doc.createElement('code');
			code.textContent = p.codeSnippet;
			styleAnnotationNode(code, Object.assign({
				'display': 'block',
				'margin': '0',
				'padding': '8px 12px',
				'background': card.codeBg,
				'color': card.codeText,
				'border-radius': '4px',
				'font-family': 'Consolas, Menlo, monospace',
				'font-size': '16px',
				'white-space': 'pre-wrap',
				'overflow-wrap': 'anywhere',
			}, ANNOTATION_TEXT_PINS));
			node.appendChild(code);
		}
		if (tags.length) {
			const strip = doc.createElement('div');
			styleAnnotationNode(strip, Object.assign({ 'display': 'flex', 'flex-wrap': 'wrap', 'gap': '8px', 'margin': '0' }, ANNOTATION_TEXT_PINS));
			tags.forEach(text => {
				const chip = doc.createElement('span');
				chip.textContent = text;
				// A rule name can be longer than the card is wide: the chip
				// wraps inside the card rather than running past its edge.
				styleAnnotationNode(chip, Object.assign({
					'display': 'inline-block',
					'box-sizing': 'border-box',
					'max-width': '100%',
					'height': 'auto',
					'overflow': 'visible',
					'background': card.chipBg,
					'color': card.chipText,
					'border-radius': '999px',
					'padding': '4px 8px',
					'font-family': ANNOTATION_FONT,
					'font-size': '16px',
					'font-weight': '700',
					'line-height': '1.5',
					'white-space': 'normal',
					'overflow-wrap': 'anywhere',
				}, ANNOTATION_TEXT_PINS));
				strip.appendChild(chip);
			});
			node.appendChild(strip);
		}
		return node;
	}

	/* The highlight box around an element at `rect` (document coordinates).
	   The box's inner edge sits on the element, the white glow either side
	   of the line, and the dark band 2px outside it. A container drawn in
	   place of an element it holds takes the other line style, so the two
	   never look alike. */
	function annotationBoxStyles(look, rect, options) {
		const t = look.thickness;
		const container = !!(options && options.container);
		const line = container ? (look.line === 'dashed' ? 'dotted' : 'dashed') : look.line;
		return {
			'position': 'absolute',
			'left': `${rect.x - t}px`,
			'top': `${rect.y - t}px`,
			'width': `${rect.width + 2 * t}px`,
			'height': `${rect.height + 2 * t}px`,
			'border': `${t}px ${line} ${look.hex}`,
			'border-radius': '4px',
			'box-shadow': `0 0 0 2px ${look.glow}, inset 0 0 0 2px ${look.glow}`,
			'outline': `2px solid ${look.band}`,
			'outline-offset': '2px',
			'box-sizing': 'border-box',
			'pointer-events': 'none',
			'forced-color-adjust': 'none',
			'z-index': '2147483645',
		};
	}

	/* How far the drawn box reaches past the element on every side: the
	   line, the 2px glow and the 2px band beyond the offset. */
	function annotationBoxReach(look) {
		return look.thickness + 4;
	}

	const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
	const overlapArea = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
		* Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

	/* Where the card goes. `element` is the element's box and `card` the
	   card's size, both in document coordinates, `viewport` the visible part
	   of the document. 'auto' tries below, above, then beside the element,
	   and only then covers it at the top or bottom of the viewport. A chosen
	   side that does not fit falls back to the 'auto' order. Returns
	   { left, top, covers }. */
	function placeAnnotationCard(element, card, viewport, position) {
		const m = ANNOTATION_CARD_MARGIN_PX;
		const vTop = viewport.y;
		const vBottom = viewport.y + viewport.height;
		const vLeft = viewport.x;
		const vRight = viewport.x + viewport.width;
		const clampTop = top => Math.min(Math.max(top, vTop + m), Math.max(vTop + m, vBottom - card.height - m));
		const clampLeft = left => {
			const maxLeft = vRight - card.width - m;
			return left > maxLeft ? Math.max(vLeft + m, maxLeft) : left;
		};
		const startLeft = clampLeft(element.x);
		const endLeft = clampLeft(Math.max(vLeft + m, element.x + element.width - card.width));
		const belowTop = element.y + element.height + m;
		const aboveTop = element.y - card.height - m;
		const fitsBelow = belowTop + card.height + m <= vBottom;
		const fitsAbove = aboveTop >= vTop + m;
		const result = (left, top) => {
			const spot = { left, top: clampTop(top) };
			spot.covers = overlaps({ x: spot.left, y: spot.top, width: card.width, height: card.height }, element);
			return spot;
		};
		const chosen = {
			aboveStart: fitsAbove && [startLeft, aboveTop],
			aboveEnd: fitsAbove && [endLeft, aboveTop],
			belowStart: fitsBelow && [startLeft, belowTop],
			belowEnd: fitsBelow && [endLeft, belowTop],
		}[position];
		if (chosen) return result(chosen[0], chosen[1]);
		if (fitsBelow) return result(startLeft, belowTop);
		if (fitsAbove) return result(startLeft, aboveTop);
		const sideTop = element.y;
		if (element.x + element.width + m + card.width + m <= vRight) {
			const spot = result(element.x + element.width + m, sideTop);
			if (!spot.covers) return spot;
		}
		if (element.x - card.width - m >= vLeft + m) {
			const spot = result(element.x - card.width - m, sideTop);
			if (!spot.covers) return spot;
		}
		const top = result(startLeft, vTop + m);
		if (!top.covers) return top;
		const bottom = result(startLeft, vBottom - card.height - m);
		if (!bottom.covers) return bottom;
		// Nowhere clears the element: the spot that hides less of it wins.
		const hidden = spot => overlapArea({ x: spot.left, y: spot.top, width: card.width, height: card.height }, element);
		return hidden(bottom) < hidden(top) ? bottom : top;
	}

	/* Marks that follow page elements. `rectOf(target)` gives an element's
	   current rect, or null while it is gone; each anchor's `place(rect)`
	   moves its nodes, and its nodes are hidden while the rect is null. The
	   marks are placed again on resize, on a scroll of the page or of any
	   scrolling container, on any size change of the document or an
	   anchored element, and on any change to the page's markup that could
	   move one, at most once per animation frame. Changes to the marks
	   themselves, and to any node `isOwn(node)` claims for the Scanner, are
	   ignored: placing marks, or redrawing another Scanner surface after a
	   pass, would otherwise schedule the next pass every frame. */
	function createOverlayAnchors(win, options) {
		const doc = win.document;
		const rectOf = options.rectOf;
		const afterReposition = typeof options.afterReposition === 'function' ? options.afterReposition : () => {};
		const isOwn = typeof options.isOwn === 'function' ? options.isOwn : () => false;
		const anchors = [];
		let frame = 0;
		let observer = null;
		let mutations = null;
		let listening = false;

		function ownMark(node) {
			return anchors.some(anchor => anchor.nodes.some(mark => mark === node || (mark.contains && mark.contains(node))));
		}

		function ownNodeOrMark(node) {
			return isOwn(node) || ownMark(node);
		}

		function recordIsOwn(record) {
			if (ownNodeOrMark(record.target)) return true;
			if (record.type !== 'childList') return false;
			const nodes = Array.prototype.slice.call(record.addedNodes || []).concat(Array.prototype.slice.call(record.removedNodes || []));
			return nodes.length > 0 && nodes.every(ownNodeOrMark);
		}

		function pageChanged(records) {
			if (records.some(record => !recordIsOwn(record))) schedule();
		}

		function placeAnchor(anchor) {
			const rect = rectOf(anchor.target);
			anchor.nodes.forEach(node => {
				if (rect) node.style.removeProperty('display');
				else node.style.setProperty('display', 'none', 'important');
			});
			anchor.place(rect);
		}

		function reposition() {
			frame = 0;
			anchors.slice().forEach(anchor => {
				try { placeAnchor(anchor); } catch (err) { /* one mark failing must not stop the rest */ }
			});
			afterReposition();
		}

		function schedule() {
			if (frame || !anchors.length) return;
			try { frame = win.requestAnimationFrame(reposition); } catch (err) { frame = 0; reposition(); }
		}

		function listen() {
			if (listening) return;
			listening = true;
			win.addEventListener('resize', schedule, true);
			doc.addEventListener('scroll', schedule, { capture: true, passive: true });
			try {
				observer = new win.ResizeObserver(schedule);
				observer.observe(doc.documentElement);
				if (doc.body) observer.observe(doc.body);
			} catch (err) { observer = null; }
			try {
				mutations = new win.MutationObserver(pageChanged);
				mutations.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
			} catch (err) { mutations = null; }
		}

		function stop() {
			if (!listening) return;
			listening = false;
			win.removeEventListener('resize', schedule, true);
			doc.removeEventListener('scroll', schedule, { capture: true, passive: true });
			if (observer) {
				try { observer.disconnect(); } catch (err) { /* already gone */ }
				observer = null;
			}
			if (mutations) {
				try { mutations.disconnect(); } catch (err) { /* already gone */ }
				mutations = null;
			}
			if (frame) {
				try { win.cancelAnimationFrame(frame); } catch (err) { /* nothing scheduled */ }
				frame = 0;
			}
		}

		function add(target, nodes, place) {
			const anchor = { target, nodes: nodes.filter(Boolean), place };
			anchors.push(anchor);
			listen();
			if (observer && target && target.nodeType === 1) {
				try { observer.observe(target); } catch (err) { /* not observable */ }
			}
			placeAnchor(anchor);
			return anchor;
		}

		function drop(anchor) {
			const index = anchors.indexOf(anchor);
			if (index !== -1) anchors.splice(index, 1);
			if (observer && anchor && anchor.target && anchor.target.nodeType === 1
				&& !anchors.some(other => other.target === anchor.target)) {
				try { observer.unobserve(anchor.target); } catch (err) { /* not observed */ }
			}
			if (!anchors.length) stop();
		}

		function clear() {
			anchors.length = 0;
			stop();
		}

		return { add, drop, clear, schedule, reposition, count: () => anchors.length };
	}

	return {
		removeTabStopRange,
		TOOL_NAME,
		HELPERS,
		bypassReading,
		INVENTORY_ROW_CAP,
		INVENTORY_KINDS,
		INVENTORY_FLAGS,
		groupInventory,
		HELPER_ORDER,
		TEXT_SPACING_METRICS,
		REFLOW_OVERFLOW_TOLERANCE_PX,
		REFLOW_STATE_LABEL,
		TEXT_RESIZE_STATE_LABEL,
		textSpacingCss,
		PAGE_VIEW_MODES,
		pageViewMatrix,
		pageViewFilter,
		DISPLAY_COLOUR_IDS,
		DISPLAY_FONT_IDS,
		DISPLAY_FONT_FAMILY,
		DISPLAY_SCHEMES,
		DISPLAY_OWN_DEFAULTS,
		OWN_NODE_IDS,
		OWN_NODE_ATTRIBUTE,
		isHexColour,
		canonicalHex,
		ANNOTATION_CARD_MARGIN_PX,
		annotationTagTexts,
		annotationCardNode,
		annotationBoxStyles,
		annotationBoxReach,
		placeAnnotationCard,
		createOverlayAnchors,
		normaliseDisplaySettings,
		displayIsPageOwn,
		displayInverts,
		composedPageFilter,
		displayCss,
		displayBarParts,
		displayBarSentence,
		helperById,
		presetFor,
		presetForFlagType,
		presetForConsistencyFlag,
		dialogRecommendedPresets,
		walkthroughStep,
		reflow320RecommendedPresets,
		expectedVsActual,
		buildHelperFinding,
		buildObservationFinding,
		analyseTabStops,
		tabStopSummaryLine,
		stopFlags,
		focusReading,
		controlRoleLabel,
		NAME_SOURCES,
		chooseNameSource,
		inspectRoleLabel,
		announcedLine,
		INSPECT_TREE_ROW_CAP,
		INSPECT_TREE_OPEN_LEVELS,
		NAME_REQUIRED_ROLES,
		roleNeedsName,
		roleNamedFromContents,
		structuralName,
		inspectTreeListsRow,
		inspectTreeBuild,
		inspectTreeStartOpen,
		inspectTreeFilter,
		inspectTreeView,
		inspectTreeKey,
		inspectTreeRowParts,
		inspectTreeStatus,
		tabTrapSuspicion,
		createKeyedLock,
		nudgeRegionRect,
		hasPanelContext,
		analyseReadingOrder,
		analyseHoverContent,
		analyseCharKeys,
		analyseTables,
		analyseMedia,
		analyseLiveRegions,
		analyseMultipleWays,
		analyseHelperEvidence,
		helperAdvisoryRule,
		inspectorRecommendedPresets,
		helperForLedgerRule,
	};
}));
