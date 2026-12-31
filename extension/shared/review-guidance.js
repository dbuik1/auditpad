/* Auditpad Scanner — manual review guidance library.
   Keyed by axe-core rule id; used for axe's "incomplete" results, which the
   engine could not decide on its own. Each entry gives the auditor a
   concrete, tool-specific instruction for checking the flagged element by
   hand — this is the one place the requirement to meet and the action to
   take are stated, so shared/descriptions.js never repeats either — plus
   zero or more Workbench checklist question ids (from
   script.js's `checklistConfig`) where that manual check belongs, so the
   relevant question can carry a reminder. Rules with no genuine checklist
   match use an empty `questions` array rather than a forced mapping. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./copy.js'));
	} else {
		root.ScannerReviewGuidance = factory(root.ScannerContent);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerContent) {
	'use strict';
	const CHECK_LABEL = ScannerContent.text('review.howToCheck');

	const REVIEW_GUIDANCE = {
		// Text alternatives
		'image-alt': {
			check: 'Inspect the flagged image in the accessibility tree and confirm decorative images have an empty alt attribute and informative images a meaningful one.',
			questions: ['q-p1-alttext-exists'],
		},
		'input-image-alt': {
			check: 'Tab to the flagged image button and confirm a screen reader announces a specific action, not the file name.',
			questions: ['q-p1-alttext-exists'],
		},
		'area-alt': {
			check: 'Inspect the flagged area\'s alt attribute and confirm it describes that region\'s destination, not the image as a whole.',
			questions: ['q-p1-alttext-exists'],
		},
		'object-alt': {
			check: 'Check the embedded object in the accessibility tree, or with a screen reader, and confirm it has a text alternative describing what it contains.',
			questions: ['q-p1-alttext-exists'],
		},
		'role-img-alt': {
			check: 'Inspect the element\'s accessible name in the accessibility tree and confirm it describes the image rather than repeating generic text.',
			questions: ['q-p1-alttext-exists'],
		},
		'svg-img-alt': {
			check: 'Inspect the SVG\'s accessible name in the browser\'s accessibility tree, or listen with a screen reader, and confirm it conveys the image\'s purpose.',
			questions: ['q-p1-alttext-exists'],
		},
		'server-side-image-map': {
			check: 'Tab to the image map and confirm each linked region can be reached and operated with the keyboard by itself; server-side maps typically cannot.',
			questions: ['q-p2-keyboard-access'],
		},
		'image-redundant-alt': {
			check: 'Best practice: Compare the image\'s alt text with the text beside it and confirm the two do not say the same thing.',
			questions: [],
		},

		// Names and labels
		'button-name': {
			check: 'Tab to the flagged button and confirm a screen reader announces a clear, specific action rather than "button" alone or nothing at all.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'link-name': {
			check: 'Tab to the flagged link and confirm a screen reader announces its destination or purpose, not "link" or a raw URL.',
			questions: ['q-p1-links-meaningful', 'q-p4-jaws-recognise-elements'],
		},
		'label': {
			check: 'Click or tab to the flagged field and confirm a screen reader announces a label describing what to enter, not just the field type.',
			questions: ['q-p2-visible-labels', 'q-p4-jaws-recognise-elements'],
		},
		'select-name': {
			check: 'Tab to the flagged select element and confirm a screen reader announces what the field is for before reading its options.',
			questions: ['q-p2-visible-labels', 'q-p4-jaws-recognise-elements'],
		},
		'input-button-name': {
			check: 'Tab to the flagged button-type input and confirm a screen reader announces its action clearly.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'summary-name': {
			check: 'Tab to the flagged summary element and confirm a screen reader announces what the collapsed section contains before it is expanded.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'form-field-multiple-labels': {
			check: 'Tab to the flagged field and listen for more than one label. If you hear two, work out which label element to remove.',
			questions: ['q-p2-visible-labels', 'q-p4-jaws-recognise-elements'],
		},
		'label-title-only': {
			check: 'Best practice: Look at the flagged field without hovering and confirm a visible label is on screen, not just a tooltip.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'autocomplete-valid': {
			check: 'Inspect the flagged field\'s autocomplete attribute in dev tools and confirm it uses a standard value for the data it collects.',
			questions: ['q-p2-input-purpose'],
		},

		// Colour and text presentation
		'color-contrast': {
			check: 'Sample the flagged text against its rendered background, including any image or gradient behind it. Confirm the ratio is at least 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold). The Scanner shows the range it measured and how many of the occurrences that covers – confirm it before logging.',
			questions: ['q-p1-text-contrast'],
		},
		'link-in-text-block': {
			check: 'Look at the flagged link in its paragraph and confirm something other than colour sets it apart, such as an underline.',
			questions: ['q-p1-color-only', 'q-p1-links-underlined'],
		},
		'avoid-inline-spacing': {
			check: 'Use the Text-spacing test tool on the flagged element and confirm the content stays readable.',
			questions: ['q-p3-text-spacing'],
		},

		// Page/document metadata
		'document-title': {
			check: 'Check the browser tab and page title and confirm it clearly identifies this specific page, not just the site name.',
			questions: ['q-p1-page-title'],
		},
		'html-has-lang': {
			check: 'View the page source or dev tools and confirm the html element has a lang attribute set.',
			questions: ['q-p5-page-language'],
		},
		'html-lang-valid': {
			check: 'View the page source or dev tools and confirm the html lang attribute holds a real, correctly formatted language code, such as en-GB.',
			questions: ['q-p5-page-language'],
		},
		'html-xml-lang-mismatch': {
			check: 'View the page source or dev tools and confirm the lang and xml:lang attributes on the html element specify the same language.',
			questions: ['q-p5-page-language'],
		},
		'valid-lang': {
			check: 'View the page source or dev tools and confirm the flagged lang attribute holds a real, correctly formatted language code.',
			questions: ['q-p5-language-parts'],
		},
		'meta-viewport': {
			check: 'Inspect the viewport meta tag and confirm it allows zoom: no user-scalable=no, and any maximum-scale at least 2. Then pinch-zoom to 200% on a phone or in device emulation.',
			questions: ['q-p3-magnification-level', 'q-p3-ios-zoom', 'q-p3-android-zoom'],
		},
		'meta-refresh': {
			check: 'Load the flagged page and confirm it does not refresh or redirect before reading is finished, or that this can be turned off.',
			questions: ['q-p2-time-limits'],
		},

		// Frames
		'frame-title': {
			check: 'Inspect the frame in the accessibility tree, or reach it with a screen reader, and confirm its title describes its content.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'frame-focusable-content': {
			check: 'Tab through the page and confirm nothing inside the flagged frame receives keyboard focus while remaining invisible or unannounced to a screen reader.',
			questions: ['q-p2-focus-visible', 'q-p2-keyboard-access'],
		},
		'frame-tested': {
			check: 'Open the flagged frame\'s content directly and repeat the scan and the manual checks inside it. The Scanner could not reach that content.',
			questions: [],
		},

		// Lists
		'list': {
			check: 'Use the screen reader\'s list navigation and confirm it announces the flagged content as a list with the correct number of items.',
			questions: ['q-p4-list-markup', 'q-p4-jaws-read-all'],
		},
		'listitem': {
			check: 'Use the screen reader\'s list navigation and confirm the flagged item is announced as part of a list, not as standalone text.',
			questions: ['q-p4-list-markup', 'q-p4-jaws-read-all'],
		},
		'definition-list': {
			check: 'Use the screen reader to step through the flagged definition list and confirm each term is announced together with its description.',
			questions: ['q-p4-list-markup', 'q-p4-jaws-read-all'],
		},
		'dlitem': {
			check: 'Step through the flagged term or description with a screen reader and confirm it is announced as part of a definition list.',
			questions: ['q-p4-list-markup', 'q-p4-jaws-read-all'],
		},

		// Tables
		'td-headers-attr': {
			check: 'Use the screen reader\'s table navigation to move to the flagged cell and confirm the correct row and column headers are announced.',
			questions: ['q-p4-table-headers', 'q-p4-jaws-recognise-elements'],
		},
		'th-has-data-cells': {
			check: 'Use the screen reader\'s table navigation to move through the table and confirm the flagged header is announced at its data cells.',
			questions: ['q-p4-table-headers', 'q-p4-jaws-recognise-elements'],
		},
		'scope-attr-valid': {
			check: 'Best practice: Use the screen reader\'s table navigation on the flagged header and confirm it applies to the correct row or column.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'empty-table-header': {
			check: 'Best practice: Use the screen reader\'s table navigation to reach the flagged header cell and confirm it announces meaningful text rather than being silent.',
			questions: ['q-p4-jaws-recognise-elements'],
		},

		// ARIA
		'aria-allowed-attr': {
			check: 'Inspect the flagged element with a screen reader and confirm its state and behaviour are announced correctly despite the unsupported or outdated attribute, or the capital letters in its value.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-required-attr': {
			check: 'Operate the flagged element and confirm a screen reader announces its current state, such as expanded, selected or checked.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-required-children': {
			check: 'Navigate into the flagged element with a screen reader and confirm its structure, such as a list of options or tabs, is announced correctly.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-required-parent': {
			check: 'Navigate to the flagged element with a screen reader and confirm it is announced inside its expected container, such as a tablist.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-roles': {
			check: 'Tab to the flagged element and confirm a screen reader announces a role that matches how the element actually behaves.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-valid-attr': {
			check: 'Inspect the flagged element\'s accessible name and state with a screen reader and confirm nothing is missing.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-valid-attr-value': {
			check: 'Operate the flagged element, such as expanding or selecting it, and confirm a screen reader announces the state change correctly.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-hidden-body': {
			check: 'Turn on a screen reader and confirm it can read the page at all.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-read-all'],
		},
		'aria-hidden-focus': {
			check: 'Tab through the page and confirm every element that takes visible focus is also announced by the screen reader.',
			questions: ['q-p2-keyboard-access', 'q-p4-jaws-read-all'],
		},
		'aria-input-field-name': {
			check: 'Tab to the flagged ARIA input field and confirm a screen reader announces what to enter.',
			questions: ['q-p2-visible-labels', 'q-p4-jaws-recognise-elements'],
		},
		'aria-toggle-field-name': {
			check: 'Tab to the flagged toggle and confirm a screen reader announces what it controls, not just its current state.',
			questions: ['q-p2-visible-labels', 'q-p4-jaws-recognise-elements'],
		},
		'aria-command-name': {
			check: 'Tab to the flagged button, link or menu item and confirm a screen reader announces its purpose.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-progressbar-name': {
			check: 'Locate the flagged progress bar with a screen reader and confirm it announces what progress is being reported.',
			questions: ['q-p1-alttext-exists', 'q-p4-jaws-recognise-elements'],
		},
		'aria-meter-name': {
			check: 'Locate the flagged meter element with a screen reader and confirm it announces what measurement is being represented.',
			questions: ['q-p1-alttext-exists', 'q-p4-jaws-recognise-elements'],
		},
		'aria-tooltip-name': {
			check: 'Tab to the element that triggers the flagged tooltip and confirm a screen reader announces the tooltip\'s content.',
			questions: ['q-p2-tooltips', 'q-p4-jaws-tooltips'],
		},
		'aria-deprecated-role': {
			check: 'Tab to the flagged element and confirm a screen reader still announces a sensible role and state.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-prohibited-attr': {
			check: 'Inspect the flagged element with a screen reader and confirm its announced role and state are not confused by the disallowed attribute.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-braille-equivalent': {
			check: 'Confirm the flagged element\'s braille label is meaningful and differs from its standard label, on a braille display or in dev tools.',
			questions: ['q-p4-name-role-value'],
		},
		'nested-interactive': {
			check: 'Tab through the flagged elements and confirm each control can be reached and activated on its own.',
			questions: ['q-p2-keyboard-access', 'q-p4-jaws-recognise-elements'],
		},
		'duplicate-id-aria': {
			check: 'Find the flagged id in the page source and confirm each ARIA reference to it resolves to the intended element.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'presentation-role-conflict': {
			check: 'Best practice: Tab to the flagged element and confirm a screen reader announces it the same way each time.',
			questions: ['q-p4-jaws-recognise-elements'],
		},

		// Navigation and structure
		'bypass': {
			check: 'Press Tab once from the top of a fresh page and confirm a skip link appears and moves focus past the repeated blocks. Without one, confirm headings or landmarks let screen reader users bypass them.',
			questions: ['q-p2-skip-link'],
		},
		'skip-link': {
			check: 'Best practice: Activate the skip link, then press Tab. Confirm the next stop is inside the main content.',
			questions: [],
		},
		'heading-order': {
			check: 'Best practice: Open the headings list and compare it with the page as it looks. Confirm the outline matches the visual structure; a skipped level alone is not a WCAG failure.',
			questions: ['q-p4-jaws-headings'],
		},
		'empty-heading': {
			check: 'Best practice: Open the screen reader\'s headings list and confirm the flagged heading announces meaningful text rather than being blank.',
			questions: ['q-p4-jaws-headings'],
		},
		'page-has-heading-one': {
			check: 'Best practice: Open the headings list and confirm the main topic is a heading near the top. No level-one heading, or several, is not a WCAG failure by itself.',
			questions: ['q-p4-jaws-headings'],
		},
		'region': {
			check: 'Best practice: Navigate the page by landmark with a screen reader and confirm the flagged content sits inside a landmark region.',
			questions: [],
		},
		'landmark-one-main': {
			check: 'Best practice: Navigate the page by landmark and confirm one main landmark holds the primary content.',
			questions: [],
		},
		'tabindex': {
			check: 'Best practice: Tab through the page and confirm the flagged element does not jump out of the natural reading order.',
			questions: [],
		},

		// Media and motion
		'video-caption': {
			check: 'Play the flagged video with sound off and confirm accurate, synchronised captions are available and switched on by default or easy to enable.',
			questions: ['q-p5-captions'],
		},
		'no-autoplay-audio': {
			check: 'Load the page and confirm automatic audio stops within three seconds, or that a visible pause, stop or mute control appears.',
			questions: ['q-p5-audio-control', 'q-p2-moving-content'],
		},
		'blink': {
			check: 'Watch the flagged text and confirm any blinking stops within five seconds, or that a visible control pauses, stops or hides it.',
			questions: ['q-p2-moving-content'],
		},
		'marquee': {
			check: 'Confirm the flagged scrolling content has a visible way to pause it, and that it does not restart or distract once paused.',
			questions: ['q-p2-moving-content'],
		},

		// Pointer and target
		'scrollable-region-focusable': {
			check: 'Tab to the flagged scrollable region and confirm keyboard focus can move into it and its content can be scrolled using the arrow keys.',
			questions: ['q-p2-keyboard-access'],
		},
		'target-size': {
			check: 'Measure the flagged control in dev tools and confirm it is at least 24 by 24 CSS pixels, or spaced from its neighbours.',
			questions: ['q-p2-target-size'],
		},

		// More rules axe runs by default. The 4.1.2 ones point at the screen
		// reader question: the shared bank has no other question for name,
		// role and value. Best-practice rules say so first and point at no
		// WCAG requirement question.
		'aria-conditional-attr': {
			check: 'Operate the flagged element and confirm a screen reader announces its role and state correctly, such as checked or expanded.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-tab-name': {
			check: 'Move to the flagged tab with a screen reader and confirm it announces a name saying which panel it opens.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'frame-title-unique': {
			check: 'Move between the page\'s frames with a screen reader and confirm each frame\'s title tells it apart from the others.',
			questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements'],
		},
		'aria-allowed-role': {
			check: 'Best practice: Tab to the flagged element and confirm the role a screen reader announces matches how the element behaves.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'aria-dialog-name': {
			check: 'Best practice: Open the flagged dialog with a screen reader running and confirm it announces a name saying what the dialog is for.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'aria-text': {
			check: 'Best practice: Tab through the flagged element and confirm nothing focusable inside it goes unannounced by a screen reader.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'aria-treeitem-name': {
			check: 'Best practice: Move through the flagged tree with a screen reader and confirm each item announces its name.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'accesskeys': {
			check: 'Best practice: Find the flagged accesskey values in dev tools and confirm no two elements share one.',
			questions: [],
		},
		'table-duplicate-name': {
			check: 'Best practice: Compare the flagged table\'s caption with its summary and confirm the two do not repeat each other.',
			questions: ['q-p4-jaws-recognise-elements'],
		},
		'landmark-unique': {
			check: 'Best practice: List the landmarks with a screen reader and confirm landmarks of the same type carry names that tell them apart.',
			questions: [],
		},
		'landmark-banner-is-top-level': {
			check: 'Best practice: List the landmarks with a screen reader and confirm the banner sits at the top level, not inside another landmark.',
			questions: [],
		},
		'landmark-contentinfo-is-top-level': {
			check: 'Best practice: List the landmarks with a screen reader and confirm the content information landmark sits at the top level.',
			questions: [],
		},
		'landmark-main-is-top-level': {
			check: 'Best practice: List the landmarks with a screen reader and confirm the main landmark sits at the top level.',
			questions: [],
		},
		'landmark-no-duplicate-banner': {
			check: 'Best practice: List the landmarks with a screen reader and confirm the page has at most one banner.',
			questions: [],
		},
		'landmark-no-duplicate-contentinfo': {
			check: 'Best practice: List the landmarks with a screen reader and confirm the page has at most one content information landmark.',
			questions: [],
		},
		'landmark-no-duplicate-main': {
			check: 'Best practice: List the landmarks with a screen reader and confirm the page has at most one main landmark.',
			questions: [],
		},
		'meta-viewport-large': {
			check: 'Best practice: Inspect the viewport meta tag and confirm any maximum-scale is at least 5, so pinch-zoom reaches 500%.',
			questions: [],
		},

		// Curated rules (shared/axe-rules.js): every result, violations
		// included, arrives in this queue for the auditor's judgement.
		'label-content-name-mismatch': {
			check: 'Read the flagged control\'s visible label and confirm its accessible name contains that text. A speech user can then say "click" and the visible label. Single letters and icon glyphs are not visible text labels, and neither is text that only shows a control\'s value, such as On in a switch.',
			questions: ['q-p4-label-in-name', 'q-p4-dragon-activate-links'],
		},
		'p-as-heading': {
			check: 'Open the screen reader\'s headings list and decide whether the flagged text belongs there as a heading.',
			questions: ['q-p4-heading-markup', 'q-p4-jaws-headings'],
		},
		'td-has-header': {
			check: 'Use the screen reader\'s table navigation to reach the flagged data cell and confirm a header is announced with the value.',
			questions: ['q-p4-table-headers', 'q-p4-jaws-recognise-elements'],
		},
		'table-fake-caption': {
			check: 'Navigate to the flagged table with a screen reader and confirm its name is announced when you reach it.',
			questions: ['q-p4-table-headers', 'q-p4-jaws-recognise-elements'],
		},
		'css-orientation-lock': {
			check: 'Rotate a device, or use the browser dev tools device toolbar, and confirm the content displays in both portrait and landscape orientation.',
			questions: ['q-p3-orientation-ios', 'q-p3-orientation-android'],
		},

		// Scanner-native pseudo-rules — cheap detectors
		// that ride the same needs-review pipeline as axe's own incomplete
		// results (see shared/check-detect.js).
		'scanner-generic-links': {
			check: 'Read each flagged link\'s text on its own, away from its sentence, and confirm it still tells you where it leads.',
			questions: ['q-p1-links-meaningful'],
		},
		'scanner-captcha': {
			// WCAG 3.3.8 Accessible Authentication (Minimum) maps to the
			// accessible-authentication checklist question.
			check: 'Attempt the CAPTCHA with a screen reader, then with the keyboard alone. WCAG 3.3.8 needs an alternative that is not a cognitive test. Confirm one is genuinely available, such as an audio challenge or another way to sign in.',
			questions: ['q-p2-auth'],
		},
		'scanner-paste-blocking': {
			// Paste blocking bears on both 3.3.8 (re-entering credentials)
			// and 3.3.7 redundant entry; the authentication question is the
			// mapped home, matching the Workbench's criterion map.
			check: 'Try pasting into the flagged field, especially a password field. If pasting is blocked, confirm an alternative to retyping the value is offered.',
			questions: ['q-p2-auth'],
		},
		'scanner-placeholder-contrast': {
			check: 'Sample the placeholder text and the field behind it while the field is empty. Confirm the ratio is at least 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold). The scan works the ratio out from the page\'s styles, so check what is drawn on screen.',
			questions: ['q-p1-text-contrast'],
		},
		// The alt-text pattern checks read wording and markup only. The
		// chart-and-diagram signal points at the full-text-equivalent
		// question; every other signal points at the text-alternative one.
		'scanner-alt-text': {
			check: 'Read each flagged alt text beside its image and decide whether it serves the same purpose as the image. A decorative image needs an empty alt attribute, and a linked image needs alt text naming where the link goes. The scan reads the wording only and cannot see the image.',
			questions: ['q-p1-alttext-exists'],
		},
		'scanner-complex-image-alt': {
			check: 'Look for the information the flagged chart, map or diagram presents in nearby text, a data table or a linked description. Short alt text is right when a full equivalent sits elsewhere on the page. The scan cannot see the image, so confirm it is complex first.',
			questions: ['q-p1-alttext-infographic'],
		},
		'scanner-target-size': {
			// WCAG 2.5.8 has its own Workbench checklist question, so
			// unresolved needs-review items export as manual-check pointers
			// to it, exactly as scanner-reflow does for 1.4.10.
			check: 'Measure each flagged control and confirm it is at least 24 by 24 CSS pixels, or well spaced from its neighbours. Allow the exceptions the Scanner cannot judge: an equivalent larger control, browser-default sizing, or an essential size. The Target size overlay draws the measurements on the page.',
			questions: ['q-p2-target-size'],
		},
		'scanner-reflow': {
			// WCAG 1.4.10 has a Workbench checklist question, so unresolved
			// needs-review items export as manual-check pointers to it.
			check: 'Check the flagged content at 320 px wide, or 1280 px at 400% zoom. Content that must keep a two-dimensional layout – tables, maps, diagrams – is excepted; only you can judge that. A clean result is not a pass: other states, zoom levels and browsers can still fail, and the 250 px rule is not measured.',
			questions: ['q-p3-reflow'],
		},
		'scanner-text-resize': {
			// WCAG 1.4.4 has a Workbench checklist question; the check is raised
			// on a clean read too, so the auditor confirms it rather than
			// the scan passing it.
			check: 'Look at each flagged element with text at 200% and confirm whether its text can still be read in full. The scan sets text size with a stylesheet, as a browser text-size setting does, and compares the layout with the 100% read. It does not measure text in images, form fields, frames or canvases, or text whose size is fixed by an inline style. A clean result is not a pass: check browser zoom too, and other states and browsers.',
			questions: ['q-p3-resize-200'],
		},

		// Advisory content-style pseudo-rules (shared/content-style.js) –
		// readability signals detected from computed styles. Not WCAG
		// failures: the rules carry no WCAG tags, so they normalise as
		// advisory. The typography checks they relate to ship in the
		// readability question pack rather than the shared bank, and this
		// table is validated against the bank, so they carry no pointer.
		'scanner-italic-text': {
			check: 'Confirm the flagged text is running body text – single emphasised words are fine. Text inside images is not detected, so check the page by eye too.',
			questions: [],
		},
		'scanner-continuous-capitals': {
			check: 'Confirm the flagged blocks are continuous capitals rather than abbreviations or acronyms. Text inside images is not detected, so check the page by eye too.',
			questions: [],
		},
		'scanner-underlined-text': {
			check: 'Confirm the underlined text is not an interactive link styled unusually. Text inside images is not detected, so check the page by eye too.',
			questions: [],
		},
		'scanner-small-text': {
			check: 'Measure the flagged text against the 12pt (16 px) bar and judge whether smaller sizes are body text or peripheral labels. Text inside images is not detected, so check the page by eye too.',
			questions: [],
		},
		// q-p1-links-underlined is a sub-question of q-p1-links-meaningful
		// and validates as a pointer target (findQuestionConfig resolves
		// sub-questions).
		'scanner-links-not-underlined': {
			check: 'Confirm in-text links are distinguishable without colour. Navigation links are exempt and are never flagged. Text inside images is not detected, so check the page by eye too.',
			questions: ['q-p1-links-underlined'],
		},

		// Advisory AI second opinions (shared/ai-scanner.js, catalogue F18 to
		// F20). Each pseudo-rule carries no WCAG tags, so it normalises as
		// advisory and can only ever export as a manual-check pointer. The
		// wording says an AI service produced it and what to do next.
		'scanner-ai-link-text': {
			check: 'Read each flagged link text on its own, away from its sentence, and decide whether it says where it leads. A repeated phrase inside distinct list items is often acceptable. These suggestions come from an AI service, not a rule.',
			questions: ['q-p1-links-meaningful'],
		},
		'scanner-ai-page-title': {
			check: 'Open each flagged page and decide whether its title names what the page is for. Check the page name comes before the site name. These suggestions come from an AI service, not a rule.',
			questions: ['q-p1-page-title'],
		},
		'scanner-ai-language-of-parts': {
			check: 'Read each quoted passage and decide whether it needs its own lang attribute. Loan words that are ordinary British English, such as cafe and per cent, do not. These suggestions come from an AI service, not a rule.',
			questions: ['q-p5-language-parts'],
		},
		'scanner-ai-page-language': {
			check: 'Read the page and compare it with the lang attribute on the html element. A page that borrows loan words is still written in the language it declares. These suggestions come from an AI service, not a rule.',
			questions: ['q-p5-page-language'],
		},
		'scanner-ai-sensory-instructions': {
			check: 'Read each quoted sentence on the page and decide whether it can be followed without seeing shape, size, colour or position. A sentence that names a control as well as its position is usually fine. These suggestions come from an AI service, not a rule.',
			questions: ['q-p1-sensory-instructions'],
		},
		'scanner-ai-table-semantics': {
			check: 'Inspect each flagged table and decide whether it presents data or only lays content out. A data table needs header cells tied to the rows and columns they head; a layout table should carry no header markup at all. These suggestions come from an AI service, not a rule.',
			questions: ['q-p4-table-headers'],
		},
		'scanner-ai-alt-text': {
			check: 'Compare each flagged alt text with its image and decide whether it serves the same purpose in that context. The AI service read the wording and the surrounding text only, and did not see the image. These suggestions come from an AI service, not a rule.',
			questions: ['q-p1-alttext-exists'],
		},
		'scanner-ai-alt-text-vision': {
			check: 'Look at each flagged image with the text around it, and decide whether its alt text says what the image adds there. An empty alt text beside a caption is right only where the caption already says it. These suggestions come from an AI service that saw a smaller copy of each image, not a rule.',
			questions: ['q-p1-alttext-exists'],
		},

		// The page inspectors' evidence (shared/helpers.js). Untagged, so each
		// normalises as advisory and exports only as a pointer to its check.
		// Each comes from a heuristic read of the page and says what to do by
		// hand to settle it.
		'scanner-reading-order': {
			check: 'Read the flagged content in code order, with a screen reader or the reading-order numbers on the page. Decide whether the meaning survives. Content laid out in columns can read correctly even where the numbers jump.',
			questions: ['q-p4-jaws-logical-order'],
		},
		'scanner-hover-content': {
			check: 'Hover over and Tab to each flagged trigger. Check the content also appears on keyboard focus, stays up while the pointer moves onto it, and closes with Escape. Content shown by CSS alone does not respond to the probe, so check it by hand.',
			questions: ['q-p2-tooltips'],
		},
		'scanner-char-key-shortcuts': {
			check: 'Press each flagged key with focus outside any text field and see what it does. A shortcut passes if it can be turned off or remapped, or only works while its control has focus.',
			questions: ['q-p2-char-key-shortcuts'],
		},
		'scanner-table-structure': {
			check: 'Decide whether each flagged table holds data or only lays content out. Move through a data table cell by cell with a screen reader, checking each cell is announced with the right headers. A layout table should carry no header markup.',
			questions: ['q-p4-table-headers'],
		},
		'scanner-media': {
			check: 'Play each flagged item. Check the captions are accurate and in time, and that audio description covers anything only shown. Check a transcript sits beside it, and that sound which starts by itself can be paused or turned down.',
			questions: ['q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript', 'q-p5-audio-control'],
		},
		'scanner-live-regions': {
			check: 'Trigger each flagged message with a screen reader running and listen without moving focus. A status message must be announced from a live region that was on the page before its text arrived.',
			questions: ['q-p2-status-messages'],
		},
		'scanner-multiple-ways': {
			check: 'Count the ways to reach the flagged page: navigation menus, site search, a site map, an A–Z index, related links. A page that is a step in a process is exempt.',
			questions: ['q-p5-multiple-ways'],
		},
	};

	return { REVIEW_GUIDANCE, CHECK_LABEL };
}));
