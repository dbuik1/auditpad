/* Auditpad Scanner — curated follow-up recommendations.
   Keyed by axe-core rule id: an imperative, report-ready action for the
   audit's "Areas to follow up" section, plus an optional example fix
   snippet. Rules not listed here leave the recommendation blank for the
   auditor to write. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./copy.js'));
	} else {
		root.ScannerRecommendations = factory(root.ScannerContent);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerContent) {
	'use strict';

	const GUIDANCE_KINDS = Object.freeze({
		DETECTOR: 'detector-guidance',
		CURATED_RECOMMENDATION: 'curated-recommendation',
		TESTER_RECOMMENDATION: 'tester-recommendation',
		GENERAL_EXAMPLE: 'general-example',
		ELEMENT_EXAMPLE: 'element-example',
	});

	const RECOMMENDATIONS = {
		// Text alternatives
		'image-alt': {
			action: 'Ensure all images have a meaningful text alternative.',
			example: '<img src="chart.png" alt="Bar chart of orders by month">',
		},
		'input-image-alt': {
			action: 'Ensure image-type input buttons have a meaningful text alternative.',
			example: '<input type="image" src="search.png" alt="Search">',
		},
		'area-alt': {
			action: 'Ensure image map areas have a text alternative describing their destination.',
			example: '<area shape="rect" coords="0,0,50,50" href="/products" alt="Products">',
		},
		'object-alt': {
			action: 'Ensure embedded objects have a text alternative describing their content.',
			example: '<object data="chart.svg" type="image/svg+xml" aria-label="Sales chart for 2026"></object>',
		},
		'role-img-alt': {
			action: 'Ensure elements with an image role have an accessible name.',
			example: '<div role="img" aria-label="Company logo"></div>',
		},
		'svg-img-alt': {
			action: 'Ensure SVG elements with an image role have an accessible name.',
			example: '<svg role="img" aria-label="Company logo"><title>Company logo</title></svg>',
		},
		'server-side-image-map': {
			action: 'Replace the server-side image map with client-side image map areas or separate links that can be operated using a keyboard alone.',
			example: '<map name="nav"><area shape="rect" coords="0,0,50,50" href="/home" alt="Home"></map>',
		},
		'image-redundant-alt': {
			action: 'Remove text alternatives that repeat adjacent text already visible on the page.',
		},

		// Names and labels
		'button-name': {
			action: 'Ensure all buttons have an accessible name that describes their action.',
			example: '<button>Submit application</button>',
		},
		'link-name': {
			action: 'Ensure all links have an accessible name that describes their destination or purpose.',
			example: '<a href="/apply">Apply now</a>',
		},
		'label': {
			action: 'Ensure all form fields have a visible, programmatically associated label.',
			example: '<label for="email">Email address</label>\n<input id="email" type="email">',
		},
		'select-name': {
			action: 'Ensure all select elements have an accessible name that describes their purpose.',
			example: '<select aria-label="Country"></select>',
		},
		'input-button-name': {
			action: 'Ensure button-type input elements have visible, descriptive text.',
			example: '<input type="submit" value="Submit application">',
		},
		'summary-name': {
			action: 'Ensure summary elements have an accessible name describing the collapsed section content.',
			example: '<details><summary>Terms and conditions</summary><p>Full terms text.</p></details>',
		},
		'form-field-multiple-labels': {
			action: 'Remove or consolidate duplicate label elements so each form field has exactly one associated label.',
		},
		'label-title-only': {
			action: 'Ensure form fields have a visible label element rather than relying on a title attribute alone.',
			example: '<label for="search">Search</label>\n<input id="search" type="search" title="Search the site">',
		},
		'autocomplete-valid': {
			action: 'Ensure the autocomplete attribute uses a valid, standard value for the field it is applied to.',
			example: '<input type="email" autocomplete="email">',
		},

		// Colour and text presentation
		'color-contrast': {
			action: 'Ensure text has a contrast ratio of at least 4.5:1 against its background.',
		},
		'link-in-text-block': {
			action: 'Ensure links within blocks of text are distinguishable from surrounding text by more than colour alone, such as an underline.',
		},
		'avoid-inline-spacing': {
			action: 'Avoid fixing text spacing with inline styles so users can override spacing to suit their needs.',
		},

		// Page/document metadata
		'document-title': {
			action: 'Ensure every page has a descriptive, unique title element.',
			example: '<title>Apply for a parking permit – Example Organisation</title>',
		},
		'html-has-lang': {
			action: 'Ensure the html element has a lang attribute set to the page\'s language.',
			example: '<html lang="en">',
		},
		'html-lang-valid': {
			action: 'Ensure the html element\'s lang attribute contains a valid language code.',
			example: '<html lang="en-GB">',
		},
		'html-xml-lang-mismatch': {
			action: 'Ensure the lang and xml:lang attributes on the html element match.',
			example: '<html lang="en" xml:lang="en">',
		},
		'valid-lang': {
			action: 'Ensure any lang attribute used in the page content contains a valid language value.',
			example: '<blockquote lang="fr">Bonjour</blockquote>',
		},
		'meta-viewport': {
			action: 'Remove restrictions on user scaling from the viewport meta tag.',
			example: '<meta name="viewport" content="width=device-width, initial-scale=1">',
		},
		'meta-refresh': {
			action: 'Remove the automatic meta refresh or redirect, or replace it with a method the user controls.',
		},

		// Frames
		'frame-title': {
			action: 'Ensure all frames and iframes have a descriptive accessible title.',
			example: '<iframe src="map.html" title="Office locations"></iframe>',
		},
		'frame-focusable-content': {
			action: 'Ensure frames containing focusable content are not hidden from assistive technology.',
		},

		// Lists
		'list': {
			action: 'Ensure list elements contain only li, script or template elements as direct children.',
			example: '<ul><li>First item</li><li>Second item</li></ul>',
		},
		'listitem': {
			action: 'Ensure list item elements are contained within a ul or ol element.',
			example: '<ul><li>First item</li></ul>',
		},
		'definition-list': {
			action: 'Ensure definition lists contain only properly paired dt and dd elements within a dl element.',
			example: '<dl><dt>Term</dt><dd>Definition</dd></dl>',
		},
		'dlitem': {
			action: 'Ensure definition list items are contained within a dl element.',
			example: '<dl><dt>Term</dt><dd>Definition</dd></dl>',
		},

		// Tables
		'td-headers-attr': {
			action: 'Ensure a table cell\'s headers attribute refers only to header cells within the same table.',
			example: '<th id="col1">Name</th>\n<td headers="col1">Value</td>',
		},
		'th-has-data-cells': {
			action: 'Ensure every table header cell is associated with at least one data cell.',
		},
		'scope-attr-valid': {
			action: 'Ensure table header scope attributes use a valid value such as col, row, colgroup or rowgroup.',
			example: '<th scope="col">Name</th>',
		},
		'empty-table-header': {
			action: 'Ensure table header cells contain descriptive text content.',
			example: '<th>Name</th>',
		},

		// ARIA
		'aria-allowed-attr': {
			action: 'Remove ARIA attributes that are not permitted for the element\'s role, and write ARIA values such as true in lowercase.',
		},
		'aria-required-attr': {
			action: 'Add the ARIA attributes required for the element\'s role.',
		},
		'aria-required-children': {
			action: 'Ensure elements with an ARIA role that requires specific child roles contain those children.',
		},
		'aria-required-parent': {
			action: 'Ensure elements with an ARIA role that requires a specific parent role are contained within that parent.',
		},
		'aria-roles': {
			action: 'Ensure ARIA role values are valid and used correctly.',
		},
		'aria-valid-attr': {
			action: 'Remove or correct attribute names that are not valid ARIA attributes.',
		},
		'aria-valid-attr-value': {
			action: 'Ensure ARIA attributes are set to valid values.',
		},
		'aria-hidden-body': {
			action: 'Remove the aria-hidden attribute from the document body.',
		},
		'aria-hidden-focus': {
			action: 'Ensure focusable content is not contained within an element hidden with aria-hidden.',
		},
		'aria-input-field-name': {
			action: 'Ensure ARIA input fields have an accessible name.',
			example: '<div role="textbox" aria-label="Search"></div>',
		},
		'aria-toggle-field-name': {
			action: 'Ensure ARIA toggle fields have an accessible name describing what they toggle.',
			example: '<div role="switch" aria-label="Enable notifications" aria-checked="false"></div>',
		},
		'aria-command-name': {
			action: 'Ensure ARIA command elements such as buttons, links and menu items have an accessible name.',
			example: '<div role="button" aria-label="Close dialogue"></div>',
		},
		'aria-progressbar-name': {
			action: 'Ensure ARIA progress bars have an accessible name describing what is being measured.',
			example: '<div role="progressbar" aria-label="Upload progress" aria-valuenow="60"></div>',
		},
		'aria-meter-name': {
			action: 'Ensure ARIA meter elements have an accessible name describing what is being measured.',
			example: '<div role="meter" aria-label="Disk usage" aria-valuenow="75"></div>',
		},
		'aria-tooltip-name': {
			action: 'Ensure ARIA tooltip elements have accessible content describing their purpose.',
			example: '<div role="tooltip" id="tip1">Enter your full name</div>',
		},
		'aria-deprecated-role': {
			action: 'Replace the deprecated ARIA role with a current, supported role.',
		},
		'aria-prohibited-attr': {
			action: 'Remove ARIA attributes that are not allowed given the element\'s implicit role.',
		},
		'aria-braille-equivalent': {
			action: 'Ensure ARIA braille label attributes provide a usable equivalent rather than duplicating the standard label.',
		},
		'nested-interactive': {
			action: 'Remove nested interactive elements so each control can be reliably reached and announced.',
		},
		'duplicate-id-aria': {
			action: 'Ensure id values referenced by ARIA attributes are unique on the page.',
		},
		'presentation-role-conflict': {
			action: 'Remove global ARIA attributes and focusability from elements with a presentation or none role, or use a different role.',
		},

		// Navigation and structure
		'bypass': {
			action: 'Add a way to bypass repeated blocks of content, such as a skip link or landmark region.',
			example: '<a href="#main-content" class="skip-link">Skip to main content</a>',
		},
		'skip-link': {
			action: 'Ensure the skip link\'s target points to a focusable element on the page.',
			example: '<a href="#main-content">Skip to main content</a>\n<main id="main-content" tabindex="-1">',
		},
		'heading-order': {
			action: 'Ensure heading levels increase by only one level at a time.',
		},
		'empty-heading': {
			action: 'Ensure every heading element has visible, accessible text content.',
			example: '<h2>Booking fees</h2>',
		},
		'page-has-heading-one': {
			action: 'Add a single level-one heading that describes the page\'s main topic.',
			example: '<h1>Opening hours</h1>',
		},
		'region': {
			action: 'Ensure all page content is contained within a landmark region.',
		},
		'landmark-one-main': {
			action: 'Ensure the page contains exactly one main landmark.',
			example: '<main>Page content goes here</main>',
		},
		'tabindex': {
			action: 'Remove positive tabindex values so the tab order follows the natural document order.',
			example: '<button tabindex="0">Continue</button>',
		},

		// Media and motion
		'video-caption': {
			action: 'Provide accurate captions for all video content.',
			example: '<video controls><track kind="captions" src="captions.vtt" srclang="en" label="English"></video>',
		},
		'no-autoplay-audio': {
			action: 'Provide a way to pause, stop or turn down sound that starts by itself and runs past three seconds.',
		},
		'blink': {
			action: 'Remove the deprecated blink element and any continuously flashing text.',
		},
		'marquee': {
			action: 'Remove the deprecated marquee element and replace scrolling content with a version the user can pause.',
		},

		// Pointer and target
		'scrollable-region-focusable': {
			action: 'Ensure scrollable regions can receive keyboard focus so keyboard users can scroll their content.',
			example: '<div tabindex="0" role="region" aria-label="Scrollable table"></div>',
		},
		'target-size': {
			action: 'Ensure interactive targets are at least 24 by 24 pixels, or provide adequate spacing between smaller targets.',
		},

		// Curated rules (shared/axe-rules.js), arriving as needs-review items.
		'label-content-name-mismatch': {
			action: 'Ensure each control\'s accessible name contains the text of its visible label.',
			example: '<button aria-label="Search this site">Search</button>',
		},
		'p-as-heading': {
			action: 'Use a real heading element at the correct level for text acting as a heading.',
			example: '<h2>Opening hours</h2>',
		},
		'td-has-header': {
			action: 'Ensure every data cell in a large table is associated with a header cell.',
			example: '<th scope="col">Price</th>',
		},
		'table-fake-caption': {
			action: 'Use the caption element to name a table, rather than a styled cell.',
			example: '<table><caption>Opening hours</caption></table>',
		},
		'css-orientation-lock': {
			action: 'Remove CSS that locks the display to a single orientation, unless a specific orientation is essential.',
		},
	};

	// Rules whose typical fix is adding (or filling) a single attribute on
	// the flagged element. For these the Scanner can show the auditor's own
	// markup with the fix applied, axe DevTools-style. Values are honest
	// placeholders the developer must replace with real content.
	const ATTRIBUTE_FIXES = {
		'html-has-lang': { attr: 'lang', value: 'en' },
		'html-lang-valid': { attr: 'lang', value: 'en' },
		'image-alt': { attr: 'alt', value: ScannerContent.text('recommendation.placeholder.imageDescription') },
		'input-image-alt': { attr: 'alt', value: ScannerContent.text('recommendation.placeholder.buttonAction') },
		'area-alt': { attr: 'alt', value: ScannerContent.text('recommendation.placeholder.linkDestination') },
		'object-alt': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.embeddedContent') },
		'role-img-alt': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.imageDescription') },
		'svg-img-alt': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.imageDescription') },
		'frame-title': { attr: 'title', value: ScannerContent.text('recommendation.placeholder.frameContent') },
		'button-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.action') },
		'link-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.linkDestination') },
		'select-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.choice') },
		'aria-command-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.action') },
		'aria-input-field-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.field') },
		'aria-toggle-field-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.option') },
		'aria-progressbar-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.loading') },
		'aria-meter-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.measurement') },
		'aria-tooltip-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.tooltip') },
		'summary-name': { attr: 'aria-label', value: ScannerContent.text('recommendation.placeholder.disclosure') },
	};

	/* Build an element-specific example by applying the rule's typical
	   attribute pattern to the flagged element's own opening tag. Placeholder
	   values deliberately require review in page context. */
	function exampleFor(ruleId, html) {
		const fix = ATTRIBUTE_FIXES[ruleId];
		const snippet = String(html || '').trim();
		if (!fix || !snippet.startsWith('<')) return null;
		const openEnd = snippet.indexOf('>');
		if (openEnd < 1) return null;
		const openTag = snippet.slice(0, openEnd);
		const existing = new RegExp(`(\\s${fix.attr}\\s*=\\s*)("[^"]*"|'[^']*')`, 'i');
		if (existing.test(openTag)) {
			// The attribute is present but empty or invalid — refill it.
			const replaced = openTag.replace(existing, `$1"${fix.value}"`);
			return replaced === openTag ? null : {
				code: replaced + snippet.slice(openEnd),
				kind: GUIDANCE_KINDS.ELEMENT_EXAMPLE,
			};
		}
		if (new RegExp(`\\s${fix.attr}\\s*=`, 'i').test(openTag)) return null;
		const selfClosing = /\/$/.test(openTag.trim());
		const insertAt = selfClosing ? snippet.lastIndexOf('/', openEnd) : openEnd;
		return {
			code: `${snippet.slice(0, insertAt).replace(/\s+$/, '')} ${fix.attr}="${fix.value}"${selfClosing ? ' /' : ''}${snippet.slice(openEnd)}`,
			kind: GUIDANCE_KINDS.ELEMENT_EXAMPLE,
		};
	}

	// Compatibility helper for callers that still expect the code string.
	function suggestFixFor(ruleId, html) {
		const example = exampleFor(ruleId, html);
		return example ? example.code : null;
	}

	return { RECOMMENDATIONS, GUIDANCE_KINDS, exampleFor, suggestFixFor };
}));
