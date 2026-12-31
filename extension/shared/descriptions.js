/* Auditpad Scanner — curated British-English description library.
   Keyed by axe-core rule id; used as the finding's report-ready error
   description. Rules not listed here fall back to axe's own help text.

   One short sentence per entry: the observed problem, then who it affects.
   The requirement to meet and the action to take live once, in
   shared/review-guidance.js — never restated here. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerDescriptions = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const DESCRIPTIONS = {
		// Text alternatives
		'image-alt': 'Images do not have a text alternative, so their content is not available to screen reader users.',
		'input-image-alt': 'Image-type input buttons do not have a text alternative, so screen reader users are not told what the button does.',
		'area-alt': 'Image map areas do not have a text alternative, so screen reader users are not told where each region leads.',
		'object-alt': 'Embedded objects do not have a text alternative, so screen reader users are not told what the object contains.',
		'role-img-alt': 'Elements with an image role do not have a text alternative, so their content is not available to screen reader users.',
		'svg-img-alt': 'SVG elements with an image role do not have an accessible name, so their content is not available to screen reader users.',
		'server-side-image-map': 'A server-side image map is used, which cannot be operated using a keyboard alone.',
		'image-redundant-alt': 'An image\'s text alternative repeats the text beside it, so screen reader users hear the same information twice.',

		// Names and labels
		'button-name': 'Buttons do not have an accessible name, so screen reader users are not told what the button does.',
		'link-name': 'Links do not have an accessible name, so screen reader users are not told the destination or purpose of the link.',
		'label': 'Form fields do not have an associated label, so screen reader users are not told what to enter.',
		'select-name': 'Select elements do not have an accessible name, so screen reader users are not told what the field is for.',
		'input-button-name': 'Button-type input elements do not have discernible text, so screen reader users are not told what the button does.',
		'summary-name': 'Summary elements do not have an accessible name, so screen reader users are not told what the collapsed section contains.',
		'form-field-multiple-labels': 'Form fields have more than one label element, so assistive technology can announce duplicated or confusing field names.',
		'label-title-only': 'A form field is labelled only by a title attribute, so the label is invisible on screen and unreliably announced.',
		'autocomplete-valid': 'The autocomplete attribute holds an invalid value, so browsers and assistive technology cannot offer autofill for the field.',

		// Colour and text presentation
		'color-contrast': 'Text does not have sufficient contrast against its background, making it difficult for users with low vision to read.',
		'link-in-text-block': 'Links inside blocks of text are set apart by colour alone, making them difficult for colour-blind users to spot.',
		'avoid-inline-spacing': 'Text spacing is fixed by inline styles, so users cannot override letter, word or line spacing to aid reading.',

		// Page/document metadata
		'document-title': 'The page does not have a descriptive title, so users cannot identify it in a browser tab or history list.',
		'html-has-lang': 'The page\'s html element does not have a lang attribute, so assistive technology cannot determine the correct language for pronunciation.',
		'html-lang-valid': 'The page\'s html lang attribute is not a valid language value, so assistive technology cannot determine the page\'s language.',
		'html-xml-lang-mismatch': 'The html lang and xml:lang attributes do not match, so assistive technology receives conflicting information about the page\'s language.',
		'valid-lang': 'A lang attribute holds an invalid language value, so assistive technology cannot determine the language of that content.',
		'meta-viewport': 'The viewport meta tag disables or restricts user scaling, preventing users with low vision from zooming the page to a readable size.',
		'meta-refresh': 'The page refreshes or redirects automatically, which can disorientate users and interrupt them before they have finished reading.',

		// Frames
		'frame-title': 'A frame or iframe does not have an accessible title, so screen reader users are not told what content the frame contains.',
		'frame-focusable-content': 'A frame with focusable content is hidden from assistive technology, so keyboard users reach content screen readers do not announce.',

		// Lists
		'list': 'A list has direct children other than li, so assistive technology cannot announce the list structure correctly.',
		'listitem': 'List items sit outside any ul or ol, so assistive technology does not announce them as part of a list.',
		'definition-list': 'A definition list holds elements other than ordered dt and dd groups, so assistive technology cannot announce terms with their descriptions.',
		'dlitem': 'Definition list items sit outside any dl element, so assistive technology does not announce them as part of the list.',

		// Tables
		'td-headers-attr': 'A table cell\'s headers attribute points outside its own table, so screen reader users get wrong or missing header information.',
		'th-has-data-cells': 'A table header cell is associated with no data cells, so screen reader users gain nothing from it when navigating.',
		'scope-attr-valid': 'A table header\'s scope attribute is invalid or misused, so assistive technology cannot tie the header to its data cells.',
		'empty-table-header': 'A table header cell has no text content, so screen reader users are given no information when the header is announced.',

		// ARIA
		'aria-allowed-attr': 'An element uses an ARIA attribute its role does not permit, or writes its value in capitals, so assistive technology may ignore it.',
		'aria-required-attr': 'An element with an ARIA role is missing an attribute that role requires, so assistive technology cannot convey its state.',
		'aria-required-children': 'An element\'s ARIA role requires child roles that are missing, so assistive technology cannot convey the structure correctly.',
		'aria-required-parent': 'An element\'s ARIA role requires a parent role that is missing, so assistive technology cannot convey the structure correctly.',
		'aria-roles': 'An element uses an ARIA role that does not exist or does not fit, so assistive technology cannot interpret its purpose.',
		'aria-valid-attr': 'An element uses an attribute name that is not a valid ARIA attribute, so assistive technology ignores it.',
		'aria-valid-attr-value': 'An ARIA attribute is set to an invalid value, so assistive technology cannot correctly interpret the element\'s state or properties.',
		'aria-hidden-body': 'The aria-hidden attribute is set on the document body, so the entire page is hidden from screen reader users.',
		'aria-hidden-focus': 'Focusable content sits inside an aria-hidden element, so keyboard users can tab to content screen readers do not announce.',
		'aria-input-field-name': 'An ARIA input field does not have an accessible name, so screen reader users are not told what to enter.',
		'aria-toggle-field-name': 'An ARIA toggle field does not have an accessible name, so screen reader users are not told what the control toggles.',
		'aria-command-name': 'An ARIA command element, such as a button or link, has no accessible name, so screen reader users are not told its purpose.',
		'aria-progressbar-name': 'An ARIA progress bar does not have an accessible name, so screen reader users are not told what progress is being reported.',
		'aria-meter-name': 'An ARIA meter element does not have an accessible name, so screen reader users are not told what measurement is being represented.',
		'aria-tooltip-name': 'An ARIA tooltip element does not have an accessible name, so screen reader users are not given the tooltip\'s content.',
		'aria-deprecated-role': 'An element uses an ARIA role that has been deprecated, so assistive technology support for that role is unreliable or absent.',
		'aria-prohibited-attr': 'An element uses an ARIA attribute its implicit role prohibits, so assistive technology may ignore it or misread the element.',
		'aria-braille-equivalent': 'An ARIA braille attribute is empty or repeats the standard label, so braille display users get no usable equivalent.',
		'nested-interactive': 'Interactive elements are nested inside one another, so assistive technology can announce them wrongly or leave the inner control unreachable.',
		'duplicate-id-aria': 'An id referenced by an ARIA attribute is duplicated on the page, so assistive technology cannot resolve which element is meant.',
		'presentation-role-conflict': 'An element with a presentation role is focusable or carries global ARIA attributes, so assistive technology announces it unpredictably.',

		// Navigation and structure
		'bypass': 'The page offers no skip link or landmark to bypass repeated content, so keyboard users tab through the same navigation every time.',
		'skip-link': 'A skip link does not point to a focusable element, so activating it leaves focus where it was.',
		'heading-order': 'Heading levels skip a step, so screen reader users navigating by heading may misread the page\'s content hierarchy.',
		'empty-heading': 'A heading element has no accessible text content, so it provides no information when announced by assistive technology.',
		'page-has-heading-one': 'The page has no level-one heading, so screen reader users are not given a clear indication of its main topic.',
		'region': 'Page content sits outside any landmark region, so screen reader users navigating by landmark cannot find or skip it.',
		'landmark-one-main': 'The page does not have exactly one main landmark, so screen reader users cannot jump straight to the primary content.',
		'tabindex': 'An element has a tabindex value greater than zero, which creates a non-standard tab order that can confuse keyboard users.',

		// Media and motion
		'video-caption': 'Video content does not have captions, so users who are deaf or hard of hearing cannot access the spoken content.',
		'no-autoplay-audio': 'Sound starts by itself and runs past three seconds with no way to stop or quieten it, which drowns out screen reader speech.',
		'blink': 'The deprecated blink element is used, producing text that flashes continuously and cannot be stopped by the user.',
		'marquee': 'The deprecated marquee element is used, producing scrolling content that cannot be paused and can distract or disorientate users.',

		// Pointer and target
		'scrollable-region-focusable': 'A scrollable region does not have a keyboard-accessible way to receive focus, so keyboard users cannot scroll its content.',
		'target-size': 'An interactive control\'s target area is smaller than the minimum size, making it hard for users with limited dexterity to hit accurately.',

		// Curated rules (shared/axe-rules.js): their violations arrive as
		// needs-review items, so these descriptions are used once the auditor confirms one.
		'label-content-name-mismatch': 'A control\'s accessible name does not contain its visible label, so speech-recognition users cannot activate it by name.',
		'p-as-heading': 'Text styled as a heading is not marked up as one, so it is missing from screen reader heading navigation.',
		'td-has-header': 'Data cells in a large table have no header cells, so screen reader users are not told what the values mean.',
		'table-fake-caption': 'A table uses a styled cell instead of a caption element, so screen reader users are not told the table\'s name.',
		'css-orientation-lock': 'CSS locks the display to one orientation, so users whose device is mounted in a fixed position may be unable to view the content.',
	};

	// Every curated sentence has one shape: the observed problem, then a
	// comma joiner ("so", "making", "which"…) introducing who is affected
	// and how. firstClause() returns just the problem clause for compact
	// display; stored findings and exports always keep the full sentence.
	const CLAUSE_JOINERS = [', so ', ', making ', ', which ', ', preventing ', ', producing ', ', causing ', ', meaning '];

	function firstClause(text) {
		const full = String(text || '');
		let cut = -1;
		CLAUSE_JOINERS.forEach(joiner => {
			const idx = full.indexOf(joiner);
			if (idx > 0 && (cut === -1 || idx < cut)) cut = idx;
		});
		if (cut === -1) return full;
		return `${full.slice(0, cut).trim()}.`;
	}

	return { DESCRIPTIONS, firstClause };
}));
