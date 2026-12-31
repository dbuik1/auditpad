/* ============================================
   AUDITPAD — SHARED QUESTION BANK
   ============================================
   The single authored source of the audit's question content and guided
   sequence: guidedStages, checklistConfig, the guided scan cluster arrays
   and scanConfigs. index.html loads this file before script.js, and the
   Scanner extension ships a byte-identical mirror at
   extension/shared/question-bank.js because an extension can only load
   files inside its own directory. extension/tests/smoke_question_bank_sync.js
   fails if the two copies drift — after editing this file, copy it over
   the mirror. UMD so the same file serves the Workbench page, the
   extension's surfaces and the Node smoke tests. */
(function (root, factory) {
	const mod = factory(root);
	if (typeof module === 'object' && module.exports) module.exports = mod;
	root.AuditQuestionBank = mod;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
	'use strict';

	// ---- GUIDED STAGES ----
	// Guided mode is ordered by testing CONTEXT (tool / posture / device), not by
	// the report structure, so the tester sweeps the page sample once per context
	// rather than revisiting every page repeatedly. Each entry resolves to a step.
	const guidedStages = [
		{
			id: 'setup', label: 'Setup',
			intro: 'Set up the audit and list the pages you will sample. Anything you flag later can be pinned to one of these pages so it is easy to find again.',
			entries: [{ kind: 'details' }],
		},	{
			id: 'page-scan', label: 'Page scan',
			intro: 'Work page by page: add the page, run automated tools, log findings, log the elements, then complete the visual checks.',
			entries: [
				{ kind: 'page-scan' },
			],
		},
		{
			id: 'keyboard', label: 'Keyboard',
			intro: 'Put the mouse down. Tab through each sample page using the keyboard alone, checking focus, traps, the skip link and any moving content. As with the visual scan, the checks are shown together – work down them for the page.',
			entries: [
				{ kind: 'scan', scanId: 'keyboard' },
			],
		},
		{
			id: 'forms', label: 'Forms',
			intro: 'On the pages that have forms, exercise validation and error handling together. You will re-check that these errors announce correctly with the screen reader in the Assistive technology stage.',
			entries: [
				{ kind: 'scan', scanId: 'forms' },
			],
		},
		{
			id: 'reflow', label: 'Reflow & zoom',
			intro: 'Change the desktop display and re-check the sample: text at 200%, the WCAG text-spacing values, browser zoom to 400%, and the screen magnifier built into the operating system.',
			entries: [
				{ kind: 'question', id: 'q-p3-resize-200' },
				{ kind: 'question', id: 'q-p3-text-spacing' },
				{ kind: 'question', id: 'q-p3-magnification-level' },
				{ kind: 'question', id: 'q-p3-reflow' },
				{ kind: 'question', id: 'q-p3-os-magnifier' },
			],
		},
		{
			id: 'mobile', label: 'Mobile',
			intro: 'Test on mobile devices with the OS accessibility settings turned on – iOS first, then Android.',
			entries: [
				{ kind: 'question', id: 'q-p3-ios-zoom' },
				{ kind: 'question', id: 'q-p3-android-zoom' },
				{ kind: 'question', id: 'q-p3-tts-ios' },
				{ kind: 'question', id: 'q-p3-tts-android' },
				{ kind: 'question', id: 'q-p3-orientation-ios' },
				{ kind: 'question', id: 'q-p3-orientation-android' },
				{ kind: 'question', id: 'q-p3-motion-actuation' },
			],
		},
		{
			id: 'at', label: 'Assistive tech',
			intro: 'Start the screen reader chosen for this audit and work through the sample, then re-check that the form errors from the Forms stage announce correctly. Finish with the other assistive technologies listed for this audit.',
			entries: [
				{ kind: 'scan', scanId: 'assistiveTech' },
				{ kind: 'revisit', ids: ['q-p2-error-identification', 'q-p2-error-location', 'q-p2-error-suggestions', 'q-p2-error-presentation'] },
			],
		},
		{
			id: 'content', label: 'Docs & site',
			intro: 'Assess the documents and media you logged, then the site-wide compliance items.',
			entries: [
				{ kind: 'question', id: 'q-p5-captions' },
				{ kind: 'question', id: 'q-p5-captions-live' },
				{ kind: 'question', id: 'q-p5-audio-description' },
				{ kind: 'question', id: 'q-p5-transcript' },
				{ kind: 'question', id: 'q-p5-audio-control' },
				{ kind: 'question', id: 'q-p5-pdf-accessible' },
				{ kind: 'question', id: 'q-p5-doc-title' },
				{ kind: 'question', id: 'q-p5-doc-language' },
				{ kind: 'question', id: 'q-p5-doc-structure' },
				{ kind: 'question', id: 'q-p5-doc-tables' },
				{ kind: 'question', id: 'q-p5-doc-form-fields' },
				{ kind: 'question', id: 'q-p5-help-section' },
				{ kind: 'question', id: 'q-p5-accessibility-statement' },
				{ kind: 'question', id: 'q-p5-statement-up-to-date' },
				{ kind: 'question', id: 'q-p5-multiple-ways' },
				{ kind: 'question', id: 'q-p5-consistent-navigation' },
				{ kind: 'question', id: 'q-p5-consistent-identification' },
				{ kind: 'question', id: 'q-p5-page-language' },
				{ kind: 'question', id: 'q-p5-language-parts' },
			],
		},
		{
			id: 'report', label: 'Report',
			intro: 'Review where issues were found, then write up the summary and the areas to follow up.',
			entries: [
				{ kind: 'pagesummary' },
				{ kind: 'textarea', id: 's-summary-text' },
				{ kind: 'followup' },
			],
		},
	];

	// ---- CHECKLIST CONFIG ----
	// Check taxonomy: every check carries one of
	// three labels that set honest expectations about what the tooling can do —
	//   'automated' — a tool finds and judges the failure itself;
	//   'assisted'  — a tool finds instances or records evidence, the human judges;
	//   'manual'    — the tool only instructs; the human tests and judges.
	// The label is authored as `taxonomy` on a question; questions without one
	// default to 'manual' (resolve via ScannerGuided.checkTaxonomy, never by
	// reading the field directly). 'assisted' is applied conservatively: only
	// where a Scanner recorder, helper, census or detector actively gathers
	// evidence or instances of the tested behaviour. No checklist question is
	// 'automated' — fully automated results ride the finding pipeline instead.
	// Related checks: a question may carry `relatedChecks`, an array of other
	// checklist question ids where what the auditor notices at this check is
	// often recorded instead. The list only recommends targets for recording
	// at another check; it never answers, skips or reorders the listed checks.
	// Every listed id must name a checklist question in this bank.
	// Short names: a question may carry `shortName`, a few words naming the
	// check where the full question is too long to read, such as a button
	// that saves to the check or a status line naming it. Resolve it through
	// ScannerGuided.shortCheckName, which derives a name from the question
	// for a check without one.
	const checklistConfig = {
		'p1-automated': [
			{
				id: 'p1-automated-findings',
				heading: 'Automated findings',
				type: 'finding-logger',
			},
		],
		'p1-visual': [
			{
				id: 'q-p1-alttext-exists',
				heading: 'Images and non-text content',
				text: 'Does every image have a text alternative that serves the same purpose as the image itself?',
				shortName: 'Text alternatives',
				tip: 'Inspect the alt attribute or listen with a screen reader. Informative images need a description; decorative ones need alt="".',
				failOn: 'no',
			},
			{
				id: 'q-p1-alttext-infographic',
				text: 'Are charts, diagrams and infographics accompanied by a full text equivalent of the information they present?',
				shortName: 'Chart and diagram text',
				tip: 'Look for the chart\'s information in nearby text, a summary or a linked long description.',
				failOn: 'no',
				screenshotRequired: true,
			},
			{
				id: 'q-p1-images-of-text',
				text: 'Is any text delivered as part of an image rather than as real text (for example, promotional banners, posters or buttons exported as pictures)?',
				shortName: 'Images of text',
				taxonomy: 'assisted', // Display changes apply other colours and another font; text that keeps its look is part of an image
				tip: 'Zoom in and try to select the text with the cursor. Image text blurs and cannot be selected. Logos are exempt.',
				failOn: 'yes',
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
			{
				id: 'q-p1-color-only',
				heading: 'Use of colour',
				text: 'Is any meaning carried by colour alone, with no second cue such as text, shape or an underline?',
				shortName: 'Colour alone',
				tip: 'Picture the page in greyscale. Whatever meaning disappears – required fields, links, chart series – is the failure.',
				failOn: 'yes',
				taxonomy: 'assisted', // link-style reading flags links in running text told apart by colour alone under 3:1
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
			{
				id: 'q-p1-text-contrast',
				heading: 'Contrast',
				text: 'Does the text on every sample page meet the minimum contrast against its background – 4.5:1, or 3:1 for large text?',
				shortName: 'Text contrast',
				tip: 'Sample the pixel colours with a contrast checker, including hover, focus and visited states. Large text means 24px, or 18.66px bold. Inactive and decorative text is exempt.',
				failOn: 'no',
				taxonomy: 'assisted', // contrast eyedropper measures the ratio between two picked pixels
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
			{
				id: 'q-p1-non-text-contrast',
				text: 'Do the visible boundaries of controls, their state indicators and meaningful graphics reach 3:1 against the colours beside them?',
				shortName: 'Non-text contrast',
				tip: 'Measure the parts you must see to work the control: borders, edges, states, focus indicators, chart lines. Decoration and inactive controls are exempt.',
				failOn: 'no',
				taxonomy: 'assisted', // contrast eyedropper measures the ratio between two picked pixels
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
			{
				id: 'q-p1-sensory-instructions',
				heading: 'Instructions and sensory characteristics',
				text: 'Are any instructions understandable only by perceiving shape, size, colour, sound or on-screen position (for example, "press the round button below")?',
				shortName: 'Sensory instructions',
				tip: 'Check each instruction still works without sight or sound. "Select Save" passes; "the button on the right" does not.',
				failOn: 'yes',
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
			{
				id: 'q-p1-links-meaningful',
				heading: 'Links',
				text: 'Does every link describe its destination in its own words (for example, "View opening hours" rather than "Click here")?',
				shortName: 'Link purpose',
				tip: 'Read each link on its own and ask where it goes. Repeated "Read more" links leading to different places fail.',
				failOn: 'no',
				taxonomy: 'assisted', // scanner-generic-links detector flags generic phrases, raw URLs and duplicate text
				isNaAllowed: false,
				allowImage: true,
				subQuestion: {
					id: 'q-p1-links-underlined',
					text: 'Are links underlined without needing hover or focus to reveal them?',
					shortName: 'Underlined links',
					failOn: 'no',
					taxonomy: 'assisted', // link-style reading lists the links in running text drawn without an underline
					screenshotRequired: true,
				},
			},
			{
				id: 'q-p1-links-new-tab',
				text: 'Does any link open a new tab or window without saying that it will?',
				shortName: 'Links opening new tabs',
				tip: 'Check whether the link text says it opens in a new tab.',
				failOn: 'yes',
				taxonomy: 'assisted', // new-tab reading lists links whose target or script opens a new window and whether each says so
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
			{
				id: 'q-p1-page-title',
				heading: 'Page titles',
				text: 'Does every sample page have a title of its own, shown in the browser tab, that says what the page is for?',
				shortName: 'Page titles',
				tip: 'Check each page has a distinct title of its own in the browser tab, not a repeated site name.',
				failOn: 'no',
				taxonomy: 'assisted', // consistency census compares page titles across the sample pages
				isNaAllowed: false,
				allowImage: true,
			},
		],
		'p2-keyboard': [
			{
				id: 'q-p2-keyboard-access',
				heading: 'Keyboard navigation',
				text: 'Can every control on the page be reached and operated with the keyboard by itself?',
				shortName: 'Keyboard access',
				tip: 'Traverse the page with Tab and Shift+Tab, activating with Enter and Space. Record anything that works only with a mouse.',
				failOn: 'no',
				taxonomy: 'assisted', // tab-stop recorder + never-reached diff
				isNaAllowed: false,
				allowImage: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-keyboard-trap',
				text: 'Can focus always be moved away from every component using the keyboard, with nothing trapping it?',
				shortName: 'Keyboard traps',
				tip: 'Try to leave each dialog, player, editor and third-party widget with Tab, Shift+Tab and Escape. Record how you escaped.',
				failOn: 'no',
				taxonomy: 'assisted', // tab-stop recorder trap suspicion
				isNaAllowed: false,
				allowImage: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-focus-order',
				text: 'Does keyboard focus move through the page in an order that preserves its meaning?',
				shortName: 'Focus order',
				tip: 'Tab through and check focus follows the reading order. Record jumps between unrelated regions and focus landing on invisible things.',
				failOn: 'no',
				taxonomy: 'assisted', // tab-stop recorder order-jump flags
				isNaAllowed: false,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-focus-visible',
				text: 'Can you always see which element has keyboard focus as you move through the page?',
				shortName: 'Visible focus',
				tip: 'Check every stop shows a visible focus indicator at 3:1 contrast, not hidden behind a sticky header or banner.',
				failOn: 'no',
				taxonomy: 'assisted', // tab-stop recorder focus-visibility and obscured flags
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
				relatedChecks: ['q-p1-non-text-contrast'],
			},
			{
				id: 'q-p2-skip-link',
				text: 'Is there a way to get past the repeated navigation to the main content – a skip link, a main landmark, or a heading marking where the content starts?',
				shortName: 'Skipping repeated content',
				tip: 'Press Tab once on a fresh load and follow the skip link. Without one, check the main content sits in a main landmark or opens with a heading.',
				failOn: 'no',
				allowBrowserImpact: true,
				taxonomy: 'assisted', // first tab stop, its in-page target, the main landmark and its opening heading
			},
			{
				id: 'q-p2-focus-not-obscured',
				text: 'Is the control holding keyboard focus always at least partly visible, never covered by a sticky header, footer or banner?',
				shortName: 'Focus not covered',
				tip: 'Tab down a long page and back up with any cookie banner or chat widget on screen. Record focus that slips under a fixed bar.',
				failOn: 'no',
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
				taxonomy: 'assisted', // tab-stop recorder obscured-focus measurement
			},
			{
				id: 'q-p2-context-on-focus',
				text: 'Does anything change context – a new page, a submitted form, focus moved elsewhere – merely because a control received focus?',
				shortName: 'Change on focus',
				tip: 'Tab onto every control without activating it. Record menus, drop-downs and dialogs that act on focus. A tooltip appearing is fine.',
				failOn: 'yes',
				isNaAllowed: false,
				allowBrowserImpact: true,
				taxonomy: 'assisted', // tab-stop recorder address, page-change and unrequested-focus signals
			},
			{
				id: 'q-p2-char-key-shortcuts',
				text: 'Does the page act on single-character keyboard shortcuts that cannot be turned off, remapped, or limited to one focused control?',
				shortName: 'Character key shortcuts',
				tip: 'Press single letters, numbers and punctuation with focus outside any text field. A page-wide shortcut needs an off switch or a remap.',
				failOn: 'yes',
				isNaAllowed: false,
				allowBrowserImpact: true,
				taxonomy: 'assisted', // single-key probe and access-key list
			},
			{
				id: 'q-p2-tooltips',
				heading: 'Interactive content',
				text: 'Do tooltips and other hover-revealed content also appear on keyboard focus?',
				shortName: 'Tooltips on focus',
				tip: 'Hover and focus each tooltip. It must appear on both, stay up while the pointer crosses it, and dismiss with Escape.',
				failOn: 'no',
				relevantElements: ['Tooltip'],
				taxonomy: 'assisted', // hover and focus probe
			},
			{
				id: 'q-p2-moving-content',
				text: 'If anything on the page moves, blinks, scrolls or auto-advances, is there a way to pause, stop or hide it?',
				shortName: 'Moving content',
				tip: 'Find a keyboard-reachable control for anything moving longer than five seconds – carousels, tickers, background video, animated banners.',
				failOn: 'no',
				relevantElements: ['Carousel'],
			},
			{
				id: 'q-p2-flashing',
				text: 'Does anything on the page flash more than three times in any one second?',
				shortName: 'Flashing',
				tip: 'Count the flashes in a second, treating saturated red as the highest risk. Record and step through frame by frame if they are too fast. Mark N/A when nothing flashes.',
				failOn: 'yes',
				isNaAllowed: true,
				allowImage: true,
			},
			{
				id: 'q-p2-visible-labels',
				heading: 'Forms and data entry',
				text: 'Does every field carry a visible label, with any format or requirement stated where the user meets it?',
				shortName: 'Field labels',
				tip: 'Check each label stays on screen beside its field, and that format, length and required rules appear in text before the field is filled.',
				failOn: 'no',
				taxonomy: 'assisted', // form-field list flags unlabelled and placeholder-only fields
				allowImage: true,
				screenshotRequired: true,
				relevantElements: ['Form'],
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-error-identification',
				text: 'Are input errors named and described in text, so the user is told what went wrong and where?',
				shortName: 'Error identification',
				tip: 'Submit each form empty, then with badly formatted values. Each message must name the field and the problem.',
				failOn: 'no',
				allowImage: true,
				relevantElements: ['Form'],
				screenshotRequired: true,
				allowBrowserImpact: true,
				relatedChecks: ['q-p2-error-contrast', 'q-p1-color-only'],
			},
			{
				id: 'q-p2-error-location',
				text: 'Do error messages point to the field at fault, rather than only reporting at the top of the form?',
				shortName: 'Error location',
				tip: 'Check each message is visibly connected to its field by a highlight, adjacent text or a link that moves focus.',
				failOn: 'no',
				allowImage: true,
				relevantElements: ['Form'],
				screenshotRequired: true,
				allowBrowserImpact: true,
				relatedChecks: ['q-p2-error-contrast', 'q-p1-color-only'],
			},
			{
				id: 'q-p2-error-suggestions',
				text: 'Does the site suggest how to fix an error when a correction is known?',
				shortName: 'Error suggestions',
				tip: 'Check each message says how to put it right, naming the expected format or the allowed values.',
				failOn: 'no',
				relevantElements: ['Form'],
				allowBrowserImpact: true,
				relatedChecks: ['q-p2-error-contrast', 'q-p1-color-only'],
			},
			{
				id: 'q-p2-error-presentation',
				text: 'Are errors shown within the page itself, rather than through pop-up alerts that interrupt?',
				shortName: 'Errors in the page',
				tip: 'Check errors appear inline beside the fields rather than in a browser alert.',
				failOn: 'no',
				screenshotRequired: true,
				allowBrowserImpact: true,
				relatedChecks: ['q-p2-error-contrast', 'q-p1-color-only'],
			},
			{
				id: 'q-p2-error-contrast',
				text: 'Does every error message meet the 4.5:1 contrast ratio against its background?',
				shortName: 'Error contrast',
				tip: 'Measure the error text colours with a contrast checker. Mid reds on white sit close to the threshold.',
				failOn: 'no',
				taxonomy: 'assisted', // contrast eyedropper measures the ratio between two picked pixels
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-status-messages',
				text: 'Are status messages – "3 results found", "Saved", "Item added to your basket" – announced by the screen reader without focus moving to them?',
				shortName: 'Status messages',
				tip: 'Trigger each message and listen without touching the keyboard. The container needs a live region before the text arrives. Mark N/A when the pages show no status messages.',
				failOn: 'no',
				isNaAllowed: true,
				allowBrowserImpact: true,
				taxonomy: 'assisted', // live-region list and message watcher
			},
			{
				id: 'q-p2-context-on-input',
				text: 'Does changing a field – typing in it, ticking it, choosing from it – change context by itself, with no warning beforehand?',
				shortName: 'Change on input',
				tip: 'Change each field and choose each drop-down value without submitting. Record anything that navigates, submits or moves focus on its own. Mark N/A when the pages carry no fields.',
				failOn: 'yes',
				isNaAllowed: true,
				relevantElements: ['Form'],
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-error-prevention',
				text: 'Can a submission that carries a legal or financial commitment, or that changes or deletes stored data, be reversed, checked or confirmed before it takes effect?',
				shortName: 'Confirming submissions',
				tip: 'Check each application, payment, booking or deletion offers an undo, a review step or a confirmation. Mark N/A when the pages take no such submission.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['Form'],
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-redundant-entry',
				text: 'Does each process ask for any piece of information only once, offering it back if needed again?',
				shortName: 'Repeated entry',
				tip: 'Work through a multi-step process and record any information asked for twice. The site cannot lean on browser autofill. Confirming a password is exempt.',
				failOn: 'no',
				relevantElements: ['Form'],
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-input-purpose',
				text: 'Do fields collecting personal details (name, email, phone, address) declare their purpose so the browser can fill them?',
				shortName: 'Input purpose',
				tip: 'Check the inputs for autocomplete attributes, or watch whether the browser offers saved values.',
				failOn: 'no',
				taxonomy: 'assisted', // autocomplete reading compares each personal-detail field's purpose with its token
				relevantElements: ['Form'],
				needsBrowserConsistencyCheck: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-auth',
				text: 'Can a user sign in without passing a memory or puzzle test, or is an alternative route provided?',
				shortName: 'Signing in',
				tip: 'Check a password manager can fill the credentials with paste left working, or that a sign-in link is offered.',
				failOn: 'no',
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-time-limits',
				heading: 'Time limits',
				text: 'If any part of the site is timed, can the user switch the limit off, lengthen it, or extend it as it is about to expire?',
				shortName: 'Time limits',
				tip: 'Check each session expiry or timed step lets the user turn it off, adjust it or extend it. Mark N/A when nothing is timed.',
				failOn: 'no',
				isNaAllowed: true,
				allowImage: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p2-drag',
				heading: 'Dragging movements',
				text: 'Can everything that works by dragging also be done with a single pointer and no drag – a plain click or tap?',
				shortName: 'Dragging',
				tip: 'Try each slider, drag area and map with single clicks or taps. Keyboard operability is a separate criterion and does not stand in for it. Mark N/A when nothing drags.',
				failOn: 'no',
				taxonomy: 'assisted', // drag-affordance detection finds the instances to test
				isNaAllowed: true,
				allowImage: true,
			},
			{
				id: 'q-p2-pointer-gestures',
				heading: 'Pointer and touch',
				text: 'Can everything worked by a multi-point or path-based gesture – pinch, two-finger swipe, tracing a shape – also be done with a single tap or click?',
				shortName: 'Pointer gestures',
				tip: 'Try each map, gallery, slider, carousel and signature panel with a single-pointer action. Mark N/A when nothing needs a gesture.',
				failOn: 'no',
				isNaAllowed: true,
				allowImage: true,
			},
			{
				id: 'q-p2-pointer-cancellation',
				text: 'Can a pointer action started by mistake be abandoned – by moving off the control before releasing, or by undoing it afterwards?',
				shortName: 'Pointer cancellation',
				tip: 'Press down on a control, drag the pointer off it and release. Nothing should happen, unless the down event is essential.',
				failOn: 'no',
				isNaAllowed: false,
				allowImage: true,
			},
			{
				id: 'q-p2-target-size',
				text: 'Is every pointer target at least 24 by 24 CSS pixels, or spaced far enough from its neighbours to leave a 24-pixel circle clear?',
				shortName: 'Target size',
				tip: 'Measure the clickable area in developer tools, not the icon inside it. Targets inside a sentence, browser-styled targets and duplicated targets are exempt.',
				failOn: 'no',
				taxonomy: 'assisted', // target-size overlay measures every interactive target against the 24 px minimum
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
			},
		],
		'p3-magnification': [
			{
				id: 'q-p3-resize-200',
				heading: 'Text resize and spacing',
				text: 'Does the page stay complete and usable when the text is enlarged to 200%?',
				shortName: 'Text at 200%',
				tip: 'Take each sample page to 200%. Record text cut off in fixed-height boxes, overlapping lines, vanished labels and controls pushed off screen.',
				taxonomy: 'assisted', // 200% text scan measures clipped, overlapping and unreachable text against the 100% layout
				failOn: 'no',
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p3-text-spacing',
				text: 'Does the content survive the WCAG text-spacing values – line height 1.5, paragraph spacing 2em, letter spacing 0.12em, word spacing 0.16em?',
				shortName: 'Text spacing',
				tip: 'Apply all four text-spacing values together with a bookmarklet or style override, then read the page. Record clipped text, overlapping lines and unreachable controls.',
				failOn: 'no',
				taxonomy: 'assisted', // text-spacing helper applies the four values and measures newly clipped content
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p3-magnification-level',
				heading: 'Desktop magnification',
				text: 'Can the page be used at 400% browser zoom with nothing lost and nothing broken?',
				shortName: 'Zoom to 400%',
				tip: 'Step the zoom to 400% on each sample page. Content should re-arrange into one column; record the level where anything overlaps, clips or becomes unreachable.',
				failOn: 'no',
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
				conditionalInput: {
					id: 'q-p3-max-zoom-level',
					label: 'Highest zoom level before problems appeared',
					type: 'datalist',
					options: ['125', '150', '175', '200', '250', '300'],
				},
			},
			{
				id: 'q-p3-reflow',
				text: 'Does the content re-arrange into a single column at narrow widths, with no scrolling in two directions?',
				shortName: 'Reflow',
				tip: 'Set 400% zoom on a 1280px window, which equals a 320px viewport. Only data tables, maps and diagrams may scroll horizontally.',
				failOn: 'no',
				taxonomy: 'assisted', // 320 px scan measures overflow and newly clipped text
				isNaAllowed: false,
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
			},
			{
				id: 'q-p3-os-magnifier',
				text: 'Does the site stay workable under the screen magnifier built into the operating system?',
				shortName: 'Operating system magnifier',
				tip: 'Work each sample page at the agreed magnification with Windows Magnifier or macOS Zoom. Record the level where text degrades, content stops panning into view, or pop-ups open outside it.',
				failOn: 'no',
				allowImage: true,
				screenshotRequired: true,
				allowBrowserImpact: true,
				conditionalInput: {
					id: 'q-p3-max-os-magnifier',
					label: 'Highest magnification before problems appeared',
					type: 'datalist',
					options: ['125', '150', '175', '200', '250', '300', '400'],
				},
			},
			{
				id: 'q-p3-ios-zoom',
				heading: 'Mobile magnification',
				text: 'Can every page be enlarged with pinch-to-zoom and with the iOS Zoom feature?',
				shortName: 'Zoom on iOS',
				tip: 'Pinch to zoom on each page, then pan with the system Zoom feature. A user-scalable=no or a capped maximum scale fails.',
				failOn: 'no',
			},
			{
				id: 'q-p3-android-zoom',
				text: 'Can every page be enlarged with pinch-to-zoom and with Android Magnification?',
				shortName: 'Zoom on Android',
				failOn: 'no',
			},
			{
				id: 'q-p3-tts-ios',
				heading: 'Mobile speech and orientation',
				text: 'Can VoiceOver on iOS work through the page, announcing content and controls as they are?',
				shortName: 'VoiceOver on iOS',
				tip: 'Swipe through the page in order. Note content skipped, names that do not match the screen, and controls announced without a role.',
				failOn: 'no',
				allowImage: true,
			},
			{
				id: 'q-p3-tts-android',
				text: 'Can TalkBack on Android work through the page, announcing content and controls as they are?',
				shortName: 'TalkBack on Android',
				tip: 'Swipe through the page in order under TalkBack. Note content skipped, names that do not match the screen, and controls announced without a role.',
				failOn: 'no',
				allowImage: true,
			},
			{
				id: 'q-p3-orientation-ios',
				text: 'Does the site work in both portrait and landscape on an iOS device?',
				shortName: 'Orientation on iOS',
				tip: 'Rotate the device on each sample page. Locking to one orientation passes only where that orientation is essential.',
				failOn: 'no',
				allowImage: true,
			},
			{
				id: 'q-p3-orientation-android',
				text: 'Does the site work in both portrait and landscape on an Android device?',
				shortName: 'Orientation on Android',
				tip: 'Rotate the device on each sample page. Locking to one orientation passes only where that orientation is essential.',
				failOn: 'no',
				allowImage: true,
			},
			{
				id: 'q-p3-motion-actuation',
				heading: 'Device motion',
				text: 'If shaking or tilting the device triggers anything, is there an on-screen way to do the same, and can the motion trigger be switched off?',
				shortName: 'Motion actuation',
				tip: 'Try each motion control with the device held still, and look for an off switch. Mark N/A when nothing responds to motion.',
				failOn: 'no',
				isNaAllowed: true,
				allowImage: true,
			},
		],
		'p4-at': [
			{
				id: 'q-p4-jaws-read-all',
				heading: 'Screen reader – general',
				text: 'Can the screen reader speak the whole page, with nothing missing?',
				shortName: 'Reading the whole page',
				tip: 'Use the read-all command from the top of the page. Note anything skipped, spoken twice, or announced as unlabelled.',
				failOn: 'no',
			},
			{
				id: 'q-p4-jaws-logical-order',
				text: 'Does the screen reader deliver the content in an order that makes sense of the page?',
				shortName: 'Reading order',
				failOn: 'no',
				taxonomy: 'assisted', // structure review collects the reading-order outline
			},
			{
				id: 'q-p4-jaws-recognise-elements',
				text: 'Does the screen reader announce each control with its proper role and name – link, button, edit field and so on?',
				shortName: 'Control roles and names',
				tip: 'Compare what the screen reader says against what the screen shows. Note controls spoken as bare text or given the wrong name.',
				failOn: 'no',
				taxonomy: 'assisted', // expected-announcement preview computes each control's name and role
			},
			{
				id: 'q-p4-jaws-tooltips',
				text: 'Is tooltip content spoken by the screen reader when it appears?',
				shortName: 'Spoken tooltips',
				failOn: 'no',
				relevantElements: ['Tooltip'],
			},
			{
				id: 'q-p4-jaws-headings',
				heading: 'Screen reader – navigation',
				text: 'Does the screen reader headings list show a complete outline of the page, with levels that nest properly?',
				shortName: 'Headings list',
				tip: 'Open the headings list in the screen reader. Every visible heading should be there, with levels descending without gaps.',
				failOn: 'no',
				taxonomy: 'assisted', // structure review computes the heading outline and level skips
				allowImage: true,
			},
			{
				id: 'q-p4-jaws-links',
				text: 'Does the screen reader links list present every link under a name that stands on its own?',
				shortName: 'Links list',
				tip: 'Open the links list in the screen reader. Note entries reading "Click here" or "More", and identical entries pointing at different places.',
				failOn: 'no',
				allowImage: true,
			},
			{
				id: 'q-p4-heading-markup',
				heading: 'Page structure and naming',
				text: 'Is every visual heading marked up as a heading, at a level that matches where it sits in the page?',
				shortName: 'Heading markup',
				tip: 'Read the heading outline in developer tools and compare it with the page. Levels descend one at a time beneath one main heading.',
				failOn: 'no',
				taxonomy: 'assisted', // structure review computes the heading outline and level skips
				allowImage: true,
			},
			{
				id: 'q-p4-list-markup',
				text: 'Are lists built as list markup rather than as lines of text with dashes or bullet characters typed in?',
				shortName: 'List markup',
				tip: 'Inspect the markup for real list elements in menus, instructions and related-link groups. Mark N/A when the pages carry no lists.',
				failOn: 'no',
				isNaAllowed: true,
				allowImage: true,
			},
			{
				id: 'q-p4-table-headers',
				text: 'Does every data table have real header cells, tied to the rows and columns they head?',
				shortName: 'Table headers',
				tip: 'Inspect each table for header cells and a scope or headers association. Layout tables carry no headers. Mark N/A when the pages have no tables.',
				failOn: 'no',
				isNaAllowed: true,
				allowImage: true,
				taxonomy: 'assisted', // table inspector
			},
			{
				id: 'q-p4-landmarks',
				text: 'Do landmark regions mark out the main areas of each page, with all the content inside one of them?',
				shortName: 'Landmarks',
				tip: 'Check for a banner, navigation, one main and a contentinfo, with nothing meaningful outside them. Repeated region types each need their own label.',
				failOn: 'no',
				taxonomy: 'assisted', // structure review lists the landmark regions and the content outside them
				allowImage: true,
			},
			{
				id: 'q-p4-label-in-name',
				text: 'Does the accessible name of each control contain the words shown on it, in the order they are shown?',
				shortName: 'Label in name',
				tip: 'Compare each visible label against its name in the accessibility inspector. The visible text must appear in the name unchanged.',
				failOn: 'no',
				taxonomy: 'assisted', // speakable-names list compares each visible label against its accessible name
				allowImage: true,
			},
			{
				id: 'q-p4-name-role-value',
				text: 'Does every control expose its name, role and current state in code, with any change of state reported as it happens?',
				shortName: 'Name, role and value',
				tip: 'Inspect each control in the accessibility inspector: expanded, selected, checked and pressed must match the screen. Tabs, options and menu items need the right parent.',
				failOn: 'no',
				allowImage: true,
			},
			{
				id: 'q-p4-descriptive-headings-labels',
				text: 'Do the headings and the field labels describe the topic or purpose of what they introduce?',
				shortName: 'Descriptive headings and labels',
				tip: 'Read each heading and field label on its own and ask what it holds. "More", "Details" and "Enter" describe nothing.',
				failOn: 'no',
				taxonomy: 'assisted', // structure review flags empty and generic heading text
				allowImage: true,
			},
			{
				id: 'q-p4-dragon-navigation',
				heading: 'Dragon – navigation and control',
				text: 'Can the site be navigated end to end by voice with Dragon?',
				shortName: 'Dragon navigation',
				tip: 'Say "Click" and the visible label, then move with "Tab" and "Press Enter". Note any control that does not respond.',
				failOn: 'no',
				taxonomy: 'assisted', // speakable-names list shows which voice commands ought to work
			},
			{
				id: 'q-p4-dragon-activate-links',
				text: 'Do links respond when named aloud with Dragon?',
				shortName: 'Dragon link activation',
				failOn: 'no',
				taxonomy: 'assisted', // speakable-names list flags label-in-name mismatches (2.5.3)
			},
			{
				id: 'q-p4-dragon-dictation',
				text: 'Can Dragon dictation be used in the text fields without the page fighting it?',
				shortName: 'Dragon dictation',
				tip: 'Dictate into each kind of field, including any custom editor. Note text that arrives scrambled.',
				failOn: 'no',
				relevantElements: ['Form'],
			},
		],
		'p5-media': [
			{
				id: 'q-p5-captions',
				heading: 'Audio and video',
				text: 'Does every pre-recorded video carry captions that are accurate and in time with the speech?',
				shortName: 'Captions',
				tip: 'Play each video with captions on and read along. Note uncorrected auto-captions, missing speaker changes and captions out of time.',
				failOn: 'no',
				relevantElements: ['Video'],
				taxonomy: 'assisted', // audio and video inspector caption tracks
			},
			{
				id: 'q-p5-captions-live',
				text: 'Does live audio and video – a streamed event, a webinar, a broadcast – carry captions while it is playing?',
				shortName: 'Live captions',
				tip: 'Watch a live item as it goes out and read its captions. A transcript published afterwards does not count. Mark N/A when nothing is broadcast live.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['Video'],
			},
			{
				id: 'q-p5-audio-description',
				text: 'Is audio description available wherever a video shows something its soundtrack never says?',
				shortName: 'Audio description',
				tip: 'Listen without watching. Note whatever you miss: on-screen text, demonstrations, and who is speaking.',
				failOn: 'no',
				relevantElements: ['Video'],
				taxonomy: 'assisted', // audio and video inspector description tracks
			},
			{
				id: 'q-p5-transcript',
				text: 'Is a text transcript published alongside each audio and video item?',
				shortName: 'Transcripts',
				failOn: 'no',
				relevantElements: ['Video', 'Audio'],
				taxonomy: 'assisted', // audio and video inspector transcript search
			},
			{
				id: 'q-p5-audio-control',
				text: 'If sound starts by itself and runs past three seconds, can it be paused, stopped, or turned down independently of the device volume?',
				shortName: 'Audio control',
				tip: 'Load each page and listen. Note any sound that starts on its own. Mark N/A when nothing plays by itself.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['Audio'],
				taxonomy: 'assisted', // audio and video inspector autoplay signal
			},
			{
				id: 'q-p5-pdf-accessible',
				heading: 'Documents',
				text: 'Are the documents the site links to – PDFs above all – built to be read by assistive technology?',
				shortName: 'Accessible documents',
				tip: 'Open each document and try to select its text, then run a PDF accessibility checker for tags, reading order and alt text.',
				failOn: 'no',
				relevantElements: ['PDF'],
			},
			{
				id: 'q-p5-doc-title',
				text: 'Does each document carry a title of its own in its properties, and is that title what the reader is shown?',
				shortName: 'Document titles',
				tip: 'Open the document properties and check the title names it, then set a PDF to open showing the title. Mark N/A when the pages link to no documents.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['PDF'],
			},
			{
				id: 'q-p5-doc-language',
				text: 'Is the language of each document declared in its properties, with any passage in another language marked separately?',
				shortName: 'Document language',
				tip: 'Check the document\'s own language setting, not just the text. Mark N/A when the pages link to no documents.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['PDF'],
			},
			{
				id: 'q-p5-doc-structure',
				text: 'Do the documents carry a tagged structure – headings, paragraphs, lists and images – in a reading order that matches the page?',
				shortName: 'Document structure',
				tip: 'Run the document\'s accessibility checker, then read the tag tree for real heading tags and a reading order matching the layout. Mark N/A when the pages link to no documents.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['PDF'],
			},
			{
				id: 'q-p5-doc-tables',
				text: 'Are tables inside the documents given header rows and columns tagged as headers rather than styled to look like them?',
				shortName: 'Document tables',
				tip: 'Inspect each table in the tag tree for tagged header cells tied to the data they head. Mark N/A when the documents hold no tables.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['PDF'],
			},
			{
				id: 'q-p5-doc-form-fields',
				text: 'Do fillable fields inside the documents announce a name, a role and their current value?',
				shortName: 'Document form fields',
				tip: 'Tab through every field and check the name, control type and state it reports. Mark N/A when the documents hold no fillable fields.',
				failOn: 'no',
				isNaAllowed: true,
				relevantElements: ['PDF'],
			},
		],
		'p5-compliance': [
			{
				id: 'q-p5-help-section',
				heading: 'Help and compliance',
				text: 'Is there a way to reach help – contact details or a help page – found in the same place on every page?',
				shortName: 'Consistent help',
				tip: 'Check the help sits in the same place across the sample, usually the header or the footer.',
				failOn: 'no',
				taxonomy: 'assisted', // consistency census compares help links and where they sit
			},
			{
				id: 'q-p5-accessibility-statement',
				text: 'Is an accessibility statement linked from every page?',
				shortName: 'Accessibility statement',
				tip: 'Check the accessibility statement link across the whole sample, not just the home page. It usually lives in the footer.',
				failOn: 'no',
			},
			{
				id: 'q-p5-statement-up-to-date',
				text: 'Does the statement rest on real testing and show a review date inside the last 12 months?',
				shortName: 'Statement up to date',
				tip: 'Read the statement and check it says how the site was tested and when it was last reviewed.',
				failOn: 'no',
			},
			{
				id: 'q-p5-multiple-ways',
				heading: 'Navigation and consistency',
				text: 'Are there at least two routes to any given page – such as menus plus a search, a site map or an index?',
				shortName: 'Multiple ways',
				tip: 'Count the routes to each page: navigation menus, site search, site map, A–Z index. Process steps are exempt.',
				failOn: 'no',
				isNaAllowed: false,
				taxonomy: 'assisted', // ways recorded for each sample page
			},
			{
				id: 'q-p5-consistent-navigation',
				text: 'Do the elements repeated across pages – header, menus, footer – keep the same relative order everywhere?',
				shortName: 'Consistent navigation',
				tip: 'Compare the navigation across pages. Items may drop out; the surviving items must keep their order.',
				failOn: 'no',
				taxonomy: 'assisted', // consistency census compares navigation order across the sample pages
				isNaAllowed: false,
				allowImage: true,
			},
			{
				id: 'q-p5-consistent-identification',
				text: 'Is the same function given the same name and the same look wherever it appears across the site?',
				shortName: 'Consistent identification',
				tip: 'Compare each repeated control across pages. Note a search box called "Search" here and "Find" there.',
				failOn: 'no',
				taxonomy: 'assisted', // consistency census compares control naming across the sample pages
				isNaAllowed: false,
				allowImage: true,
			},
			{
				id: 'q-p5-page-language',
				heading: 'Language',
				text: 'Is the main language of each page declared in the markup, so speech output uses the right pronunciation?',
				shortName: 'Page language',
				tip: 'Inspect the lang attribute on the html element and check it matches the language of the content.',
				failOn: 'no',
				taxonomy: 'assisted', // language reading checks the html element's lang tag and compares it with the main text's language
				isNaAllowed: false,
			},
			{
				id: 'q-p5-language-parts',
				text: 'Is every passage written in a different language marked with its own language, so speech output switches voice?',
				shortName: 'Language of parts',
				tip: 'Check each non-English passage carries its own lang attribute. Proper names and common loanwords need none. Mark N/A when everything is in one language.',
				failOn: 'no',
				taxonomy: 'assisted', // language reading lists lang values in the page and longer passages that read as another language
			},
		],
		'summary': [
			{
				id: 's-summary-text',
				heading: 'Final Summary',
				type: 'textarea',
				text: 'Write the overall summary paragraphs for your report.',
			},
			{
				id: 's-follow-up-text',
				heading: 'Areas to follow up',
				type: 'followup',
				text: 'List the key follow-up actions. Phrase each one as an action ("Improve…", "Ensure…", "Remove…").',
			},
		],
	};

	// ---- CONTENT AUTHORITY AND POLICY PROFILE ----
	// A check's authority is separate from its testing taxonomy. Taxonomy says
	// how evidence is gathered; this metadata says who owns the instruction and
	// whether it is a conformance requirement, jurisdictional practice, local
	// policy, advisory guidance or an Auditpad workflow choice.
	const CONTENT_AUTHORITY_MODEL_VERSION = 1;
	const AUTHORITY_CATEGORIES = Object.freeze([
		'wcag-requirement',
		'uk-regulatory-practice',
		'organisation-policy',
		'usability-guidance',
		'workflow-preference',
	]);
	const AUTHORITY_LEVELS = Object.freeze([
		'normative',
		'jurisdictional',
		'policy',
		'advisory',
		'workflow',
	]);
	const CATEGORY_AUTHORITY = Object.freeze({
		'wcag-requirement': 'normative',
		'uk-regulatory-practice': 'jurisdictional',
		'organisation-policy': 'policy',
		'usability-guidance': 'advisory',
		'workflow-preference': 'workflow',
	});
	const AUTHORITY_SOURCES = Object.freeze({
		'wcag-2.2': Object.freeze({
			id: 'wcag-2.2',
			label: 'Web Content Accessibility Guidelines (WCAG) 2.2',
			url: 'https://www.w3.org/TR/WCAG22/',
		}),
		'uk-public-sector-accessibility': Object.freeze({
			id: 'uk-public-sector-accessibility',
			label: 'UK public-sector accessibility requirements and monitoring practice',
			url: 'https://www.gov.uk/guidance/accessibility-requirements-for-public-sector-websites-and-apps',
		}),
		'organisation-profile': Object.freeze({
			id: 'organisation-profile',
			label: 'Effective organisation testing profile',
			url: '',
		}),
		'accessibility-usability-practice': Object.freeze({
			id: 'accessibility-usability-practice',
			label: 'Curated accessibility and usability guidance',
			url: '',
		}),
		'fettle-workflow': Object.freeze({
			id: 'fettle-workflow',
			label: 'Auditpad testing and reporting workflow',
			url: '',
		}),
	});

	// The Word report formats the report kit ships, in the order the
	// Workbench offers them. `report-kit/report-kits.json` is the canonical
	// registry the generator reads; this mirror is what the Workbench and a
	// profile document validate against, and
	// `tests/python/smoke_report_kits.py` pins the two together.
	const SHIPPED_REPORT_KITS = Object.freeze([
		Object.freeze({ id: 'twelve-area', label: 'Twelve test areas' }),
	]);
	// A page may supply further formats as report kit documents in the
	// FettleReportKitDocuments global before this file loads. Only the id and
	// label are read here; report-content-contract.js validates each whole
	// document, and the Workbench refuses to start on one it rejects.
	const REPORT_KIT_DOCUMENT_SCHEMA = 'fettle-report-kit-document';
	function suppliedReportKits(documents) {
		if (!Array.isArray(documents)) return [];
		const seen = new Set(SHIPPED_REPORT_KITS.map(kit => kit.id));
		const kits = [];
		documents.forEach(kitDocument => {
			if (!kitDocument || typeof kitDocument !== 'object' || kitDocument.schema !== REPORT_KIT_DOCUMENT_SCHEMA) return;
			const id = typeof kitDocument.id === 'string' ? kitDocument.id : '';
			const label = typeof kitDocument.label === 'string' ? kitDocument.label.trim() : '';
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !label || seen.has(id)) return;
			seen.add(id);
			kits.push(Object.freeze({ id, label }));
		});
		return kits;
	}
	const REPORT_KITS = Object.freeze(SHIPPED_REPORT_KITS.concat(
		suppliedReportKits(root && root.FettleReportKitDocuments)
	));
	const REPORT_KIT_IDS = Object.freeze(REPORT_KITS.map(kit => kit.id));
	const DEFAULT_REPORT_KIT_ID = REPORT_KITS[0].id;

	// The assistive technologies Auditpad can offer, in the order every list
	// of them prints: desktop screen readers, mobile screen readers, the
	// magnifier, voice control, reading support. The Scanner's matrix offers
	// these and takes a pack's list only where it names them; the report
	// engines read the same list through report-content-contract.json to
	// find tools named in a tested check's notes.
	// tests/js/smoke_cross_product_contracts.js pins every reader to it.
	const ASSISTIVE_TECHNOLOGIES = Object.freeze(['JAWS', 'NVDA', 'Narrator', 'VoiceOver', 'TalkBack', 'ZoomText', 'Dragon', 'Read&Write']);

	const PROFILE_VALUE_DEFINITIONS = Object.freeze({
		assistiveTechnologies: Object.freeze({ type: 'string-list' }),
		platforms: Object.freeze({ type: 'string-list' }),
		alternativeFormatContactPolicy: Object.freeze({ type: 'contact-method-policy' }),
		accentColours: Object.freeze({ type: 'accent-colours' }),
		accessibilityStatementRequired: Object.freeze({ type: 'boolean' }),
		accessibilityStatementReviewMonths: Object.freeze({ type: 'positive-integer' }),
		// Statement wording an organisation reuses across audits. The
		// Workbench offers each one as an explicit insert beside the matching
		// statement field; nothing is ever copied into an audit by itself.
		statementOrganisationName: Object.freeze({ type: 'string' }),
		statementFeedbackContact: Object.freeze({ type: 'string' }),
		statementEmail: Object.freeze({ type: 'string' }),
		statementPhone: Object.freeze({ type: 'string' }),
		statementTestedBy: Object.freeze({ type: 'string' }),
		statementDisproportionateBurden: Object.freeze({ type: 'string' }),
		statementOutOfScope: Object.freeze({ type: 'string' }),
		statementImprovements: Object.freeze({ type: 'string' }),
		statementOtherContact: Object.freeze({ type: 'string' }),
		statementResponseDays: Object.freeze({ type: 'string' }),
		statementUserContent: Object.freeze({ type: 'string' }),
		statementAssurance: Object.freeze({ type: 'string' }),
		// How the website was tested. Offered as an insert beside the
		// statement's testing-method field, which prints inside the model's
		// preparation section.
		statementMethodology: Object.freeze({ type: 'string' }),
		// Standing blocks an organisation adds to its published statement
		// beyond the model's own sections. The custom sections render as
		// headed sections of their own; the standing links render as a list.
		// Nothing here reaches the model's required content, and the
		// Workbench says when a statement carries any of it.
		statementStandardLinks: Object.freeze({ type: 'statement-links' }),
		statementCustomSections: Object.freeze({ type: 'statement-sections' }),
		// Statement template customisation (preset, subject term, section
		// visibility, contact channels, enforcement, custom headings/wording).
		// Defaults to null so the shipped GOV.UK PSBAR model prints unchanged.
		statementTemplate: Object.freeze({ type: 'statement-template' }),
		// Optional per-section heading and introduction wording overrides for
		// Linear Workbench fieldsets.
		sectionWording: Object.freeze({ type: 'section-wording' }),
		// Sentences an organisation reuses in the report summary, offered
		// beside the summary editor as explicit inserts.
		summaryInserts: Object.freeze({ type: 'string-list' }),
		browserCustomisationRequired: Object.freeze({ type: 'boolean' }),
		browserSpellcheckRequired: Object.freeze({ type: 'boolean' }),
		consistentHelpContactRequired: Object.freeze({ type: 'boolean' }),
		minimumBodyTextPixels: Object.freeze({ type: 'positive-integer' }),
		windowsMagnifierMaximumPercent: Object.freeze({ type: 'positive-integer' }),
		zoomTextMaximumPercent: Object.freeze({ type: 'positive-integer' }),
		// Which Word report format an audit starts with.
		reportKit: Object.freeze({ type: 'report-kit-id' }),
		// Which dates a report shows, how precise each is and whether the
		// auditor has to enter it.
		reportDates: Object.freeze({ type: 'report-dates' }),
		reportPresentation: Object.freeze({ type: 'report-presentation' }),
	});

	const CONTACT_METHOD_POLICY_WORDING_FIELDS = Object.freeze([
		'managerHint',
		'selectionLabel',
		'chooseMethods',
		'chooseRemainingMethod',
		'completeMethods',
		'missingExport',
		'incompleteExport',
	]);

	function createContactMethodPolicy(input) {
		const value = input && typeof input === 'object' ? input : {};
		if (!Number.isInteger(value.minimumMethods) || value.minimumMethods < 0 || value.minimumMethods > 3) {
			throw new TypeError('Contact-method policy minimumMethods must be an integer from 0 to 3.');
		}
		const recommendedMethods = value.recommendedMethods === undefined ? 0 : value.recommendedMethods;
		if (!Number.isInteger(recommendedMethods) || recommendedMethods < 0 || recommendedMethods > 3) {
			throw new TypeError('Contact-method policy recommendedMethods must be an integer from 0 to 3.');
		}
		const wording = value.wording && typeof value.wording === 'object' ? value.wording : {};
		CONTACT_METHOD_POLICY_WORDING_FIELDS.forEach(key => {
			if (typeof wording[key] !== 'string') throw new TypeError(`Contact-method policy wording ${key} must be a string.`);
			if ((key === 'managerHint' || value.minimumMethods > 0 || recommendedMethods > 0) && !wording[key].trim()) {
				throw new TypeError(`Contact-method policy wording ${key} must not be empty.`);
			}
		});
		return Object.freeze({
			minimumMethods: value.minimumMethods,
			recommendedMethods,
			wording: Object.freeze(Object.fromEntries(CONTACT_METHOD_POLICY_WORDING_FIELDS.map(key => [key, wording[key]]))),
		});
	}

	const NEUTRAL_CONTACT_METHOD_POLICY = createContactMethodPolicy({
		minimumMethods: 0,
		wording: {
			managerHint: 'Optional – add contact details for alternative-format requests if available.',
			selectionLabel: 'optional',
			chooseMethods: '',
			chooseRemainingMethod: '',
			completeMethods: '',
			missingExport: '',
			incompleteExport: '',
		},
	});

	const DEFAULT_CONTACT_METHOD_POLICY = createContactMethodPolicy({
		minimumMethods: 1,
		recommendedMethods: 2,
		wording: {
			managerHint: 'Add a contact name and one contact method; a second method is recommended.',
			selectionLabel: 'one required, a second recommended',
			chooseMethods: 'Choose at least one contact method.',
			chooseRemainingMethod: 'Choose one more contact method – two are recommended.',
			completeMethods: 'Fill in the chosen contact method – one completed method is needed.',
			missingExport: 'No contact has two completed contact methods for alternative-format requests – two are recommended.',
			incompleteExport: 'Contact {contact} has fewer than two completed contact methods – two are recommended.',
		},
	});

	// The Workbench applies overriding accent colours only after contrast
	// validation against its real theme surfaces (workbench-profile.js);
	// this bank owns the value's shape, not its application.
	const ACCENT_COLOUR_THEMES = Object.freeze(['light', 'dark']);
	const ACCENT_COLOUR_KEYS = Object.freeze(['accent', 'accentFill']);

	function createAccentColours(input) {
		const value = input && typeof input === 'object' ? input : {};
		Object.keys(value).forEach(theme => {
			if (!ACCENT_COLOUR_THEMES.includes(theme)) throw new TypeError(`Accent colours contain an unknown theme: ${theme}`);
		});
		const clean = {};
		ACCENT_COLOUR_THEMES.forEach(theme => {
			const themeValue = value[theme] && typeof value[theme] === 'object' ? value[theme] : null;
			if (!themeValue) throw new TypeError(`Accent colours must define the ${theme} theme.`);
			Object.keys(themeValue).forEach(key => {
				if (!ACCENT_COLOUR_KEYS.includes(key)) throw new TypeError(`Accent colour theme ${theme} contains an unknown key: ${key}`);
			});
			const cleanTheme = {};
			ACCENT_COLOUR_KEYS.forEach(key => {
				const colour = String(themeValue[key] || '').trim().toLowerCase();
				if (!/^#[0-9a-f]{6}$/.test(colour)) throw new TypeError(`Accent colour ${theme}.${key} must be a six-digit hex colour.`);
				cleanTheme[key] = colour;
			});
			clean[theme] = Object.freeze(cleanTheme);
		});
		return Object.freeze(clean);
	}

	// ---- Statement adaptation values ----
	// A team may publish more than the model statement's own sections. The
	// two shapes below are the only ones a profile can supply, and both are
	// validated here so an adapted statement can never carry markup or a
	// half-authored entry. The renderers escape every value again.
	const STATEMENT_LINK_KEYS = Object.freeze(['label', 'url']);

	function createStatementLinks(input) {
		if (!Array.isArray(input) || !input.length) throw new TypeError('Profile value statementStandardLinks must be a non-empty list of links.');
		return Object.freeze(input.map((entry, index) => {
			const value = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
			if (!value) throw new TypeError(`Profile value statementStandardLinks entry ${index + 1} must be an object with a label and a url.`);
			Object.keys(value).forEach(key => {
				if (!STATEMENT_LINK_KEYS.includes(key)) throw new TypeError(`Profile value statementStandardLinks entry ${index + 1} contains an unknown key: ${key}`);
			});
			const label = typeof value.label === 'string' ? value.label.trim() : '';
			const url = typeof value.url === 'string' ? value.url.trim() : '';
			if (!label) throw new TypeError(`Profile value statementStandardLinks entry ${index + 1} must carry a non-empty label.`);
			if (!/^https?:\/\/\S+$/.test(url)) throw new TypeError(`Profile value statementStandardLinks entry ${index + 1} must carry an http or https url.`);
			return Object.freeze({ label, url });
		}));
	}

	const STATEMENT_SECTION_KEYS = Object.freeze(['heading', 'body']);

	function createStatementSections(input) {
		if (!Array.isArray(input) || !input.length) throw new TypeError('Profile value statementCustomSections must be a non-empty list of sections.');
		return Object.freeze(input.map((entry, index) => {
			const value = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
			if (!value) throw new TypeError(`Profile value statementCustomSections entry ${index + 1} must be an object with a heading and a body.`);
			Object.keys(value).forEach(key => {
				if (!STATEMENT_SECTION_KEYS.includes(key)) throw new TypeError(`Profile value statementCustomSections entry ${index + 1} contains an unknown key: ${key}`);
			});
			const heading = typeof value.heading === 'string' ? value.heading.trim() : '';
			const body = typeof value.body === 'string' ? value.body.trim() : '';
			if (!heading) throw new TypeError(`Profile value statementCustomSections entry ${index + 1} must carry a non-empty heading.`);
			if (!body) throw new TypeError(`Profile value statementCustomSections entry ${index + 1} must carry a non-empty body.`);
			if (/[<>]/.test(heading) || /[<>]/.test(body)) {
				throw new TypeError(`Profile value statementCustomSections entry ${index + 1} must be plain text without markup.`);
			}
			return Object.freeze({ heading, body });
		}));
	}

	const DEFAULT_CONTENT_PROFILE = Object.freeze({
		id: 'fettle-default-uk',
		version: 1,
		values: Object.freeze({
			// The neutral default names one free desktop screen reader. JAWS,
			// Dragon, Read&Write and ZoomText stay offerable and switch their
			// checks on when an audit or an organisation profile adds them.
			assistiveTechnologies: Object.freeze(['NVDA']),
			platforms: Object.freeze(['Windows', 'iOS', 'Android']),
			alternativeFormatContactPolicy: DEFAULT_CONTACT_METHOD_POLICY,
			accentColours: null,
			accessibilityStatementRequired: true,
			accessibilityStatementReviewMonths: 12,
			// Neutral defaults carry no organisation wording: an empty value
			// means the Workbench offers no insert for that statement field.
			statementOrganisationName: '',
			statementFeedbackContact: '',
			statementEmail: '',
			statementPhone: '',
			statementTestedBy: '',
			statementDisproportionateBurden: '',
			statementOutOfScope: '',
			statementImprovements: '',
			statementOtherContact: '',
			statementResponseDays: '',
			statementUserContent: '',
			statementAssurance: '',
			statementMethodology: '',
			// Neutral defaults publish the model statement's own sections and
			// nothing else, and offer no summary insert.
			statementStandardLinks: Object.freeze([]),
			statementCustomSections: Object.freeze([]),
			statementTemplate: null,
			sectionWording: Object.freeze({}),
			summaryInserts: Object.freeze([]),
			browserCustomisationRequired: true,
			browserSpellcheckRequired: true,
			consistentHelpContactRequired: true,
			minimumBodyTextPixels: 16,
			windowsMagnifierMaximumPercent: 500,
			zoomTextMaximumPercent: 500,
			reportKit: DEFAULT_REPORT_KIT_ID,
			// Null asks for a month and year, and prints each date as precisely
			// as the audit records it.
			reportDates: null,
			reportPresentation: null,
		}),
	});

	function createAuthorityMetadata(input) {
		const value = input && typeof input === 'object' ? input : {};
		if (!AUTHORITY_CATEGORIES.includes(value.category)) throw new TypeError(`Invalid authority category: ${String(value.category || '')}`);
		if (!AUTHORITY_LEVELS.includes(value.authority)) throw new TypeError(`Invalid authority level: ${String(value.authority || '')}`);
		if (CATEGORY_AUTHORITY[value.category] !== value.authority) throw new TypeError(`Authority level ${value.authority} does not match category ${value.category}.`);
		if (!AUTHORITY_SOURCES[value.source]) throw new TypeError(`Invalid authority source: ${String(value.source || '')}`);
		const profileValues = Array.isArray(value.profileValues) ? value.profileValues.map(String) : [];
		profileValues.forEach(key => {
			if (!PROFILE_VALUE_DEFINITIONS[key]) throw new TypeError(`Invalid profile value: ${key}`);
		});
		return Object.freeze({
			modelVersion: CONTENT_AUTHORITY_MODEL_VERSION,
			authority: value.authority,
			category: value.category,
			source: value.source,
			profileValues: Object.freeze(profileValues),
		});
	}

	const STATEMENT_TEMPLATE_PRESETS = Object.freeze(['uk-psbar-gb', 'uk-psbar-ni', 'eu-wad', 'us-ada', 'voluntary', 'custom']);
	const STATEMENT_TEMPLATE_KEYS = Object.freeze(['preset', 'subjectTerm', 'language', 'sections', 'contactChannels', 'enforcement', 'headings', 'wording', 'criterionForm', 'contentPeopleAdd', 'whenNone']);
	const STATEMENT_TEMPLATE_SECTION_KEYS = Object.freeze(['howAccessible', 'alternativeFormats', 'enforcement', 'disproportionateBurden', 'outOfScope', 'improvements', 'preparation', 'changelog']);
	const STATEMENT_CHANNEL_KEYS = Object.freeze(['email', 'phone', 'other']);
	const STATEMENT_ENFORCEMENT_KEYS = Object.freeze(['bodyName', 'linkLabel', 'linkUrl', 'customText']);
	const STATEMENT_HEADING_KEYS = Object.freeze(['howAccessible', 'feedback', 'enforcement', 'technical', 'compliance', 'nonAccessible', 'nonCompliance', 'disproportionateBurden', 'outOfScope', 'improvements', 'preparation', 'changelog', 'standardLinks']);
	const STATEMENT_WORDING_KEYS = Object.freeze(['introRunBy', 'alternativeFormatsIntro', 'responseTime', 'commitment']);

	const STATEMENT_CRITERION_FORMS = Object.freeze(['named', 'short']);
	const STATEMENT_PEOPLE_CONTENT_KEYS = Object.freeze(['show', 'after', 'wording']);
	const STATEMENT_PEOPLE_CONTENT_PLACES = Object.freeze(['nonAccessible', 'nonCompliance', 'disproportionateBurden', 'outOfScope', 'improvements', 'preparation']);
	const STATEMENT_CONTENT_KINDS = Object.freeze(['plain', 'formatted', 'code', 'pictures', 'links', 'documents', 'media']);
	// Only the headings of the auditor's own claims can be left out.
	const STATEMENT_NONE_KEYS = Object.freeze(['disproportionateBurden', 'outOfScope']);
	const STATEMENT_NONE_CHOICES = Object.freeze(['say', 'omit']);

	function createStatementTemplate(input) {
		if (!input || typeof input !== 'object' || Array.isArray(input)) {
			throw new TypeError('statementTemplate must be an object.');
		}
		Object.keys(input).forEach(key => {
			if (!STATEMENT_TEMPLATE_KEYS.includes(key)) throw new TypeError(`Unknown statementTemplate field: ${key}`);
		});
		const out = {};
		if (input.preset !== undefined) {
			if (typeof input.preset !== 'string' || !STATEMENT_TEMPLATE_PRESETS.includes(input.preset)) {
				throw new TypeError(`statementTemplate.preset must be one of: ${STATEMENT_TEMPLATE_PRESETS.join(', ')}.`);
			}
			out.preset = input.preset;
		}
		if (input.subjectTerm !== undefined) {
			const term = typeof input.subjectTerm === 'string' ? input.subjectTerm.trim() : '';
			if (!term || /[<>]/.test(term)) throw new TypeError('statementTemplate.subjectTerm must be plain non-empty text without angle brackets.');
			out.subjectTerm = term;
		}
		if (input.language !== undefined) {
			const lang = typeof input.language === 'string' ? input.language.trim() : '';
			if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(lang)) throw new TypeError('statementTemplate.language must be a valid language tag.');
			out.language = lang;
		}
		if (input.sections !== undefined) {
			if (!input.sections || typeof input.sections !== 'object' || Array.isArray(input.sections)) {
				throw new TypeError('statementTemplate.sections must be an object.');
			}
			const sec = {};
			Object.entries(input.sections).forEach(([k, v]) => {
				if (!STATEMENT_TEMPLATE_SECTION_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.sections key: ${k}`);
				if (typeof v !== 'boolean') throw new TypeError(`statementTemplate.sections.${k} must be boolean.`);
				sec[k] = v;
			});
			out.sections = Object.freeze(sec);
		}
		if (input.contactChannels !== undefined) {
			if (!input.contactChannels || typeof input.contactChannels !== 'object' || Array.isArray(input.contactChannels)) {
				throw new TypeError('statementTemplate.contactChannels must be an object.');
			}
			const ch = {};
			Object.entries(input.contactChannels).forEach(([k, v]) => {
				if (!STATEMENT_CHANNEL_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.contactChannels key: ${k}`);
				if (typeof v !== 'boolean') throw new TypeError(`statementTemplate.contactChannels.${k} must be boolean.`);
				ch[k] = v;
			});
			out.contactChannels = Object.freeze(ch);
		}
		if (input.enforcement !== undefined) {
			if (!input.enforcement || typeof input.enforcement !== 'object' || Array.isArray(input.enforcement)) {
				throw new TypeError('statementTemplate.enforcement must be an object.');
			}
			const enf = {};
			Object.entries(input.enforcement).forEach(([k, v]) => {
				if (!STATEMENT_ENFORCEMENT_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.enforcement key: ${k}`);
				if (typeof v !== 'string' || /[<>]/.test(v)) throw new TypeError(`statementTemplate.enforcement.${k} must be plain text without angle brackets.`);
				if (k === 'linkUrl' && v.trim() && !/^https?:\/\/\S+$/.test(v.trim())) {
					throw new TypeError('statementTemplate.enforcement.linkUrl must be an http or https URL.');
				}
				if (v.trim()) enf[k] = v.trim();
			});
			out.enforcement = Object.freeze(enf);
		}
		if (input.headings !== undefined) {
			if (!input.headings || typeof input.headings !== 'object' || Array.isArray(input.headings)) {
				throw new TypeError('statementTemplate.headings must be an object.');
			}
			const hd = {};
			Object.entries(input.headings).forEach(([k, v]) => {
				if (!STATEMENT_HEADING_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.headings key: ${k}`);
				if (typeof v !== 'string' || !v.trim() || /[<>]/.test(v)) throw new TypeError(`statementTemplate.headings.${k} must be plain non-empty text without angle brackets.`);
				hd[k] = v.trim();
			});
			out.headings = Object.freeze(hd);
		}
		if (input.wording !== undefined) {
			if (!input.wording || typeof input.wording !== 'object' || Array.isArray(input.wording)) {
				throw new TypeError('statementTemplate.wording must be an object.');
			}
			const wd = {};
			Object.entries(input.wording).forEach(([k, v]) => {
				if (!STATEMENT_WORDING_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.wording key: ${k}`);
				if (typeof v !== 'string' || !v.trim() || /[<>]/.test(v)) throw new TypeError(`statementTemplate.wording.${k} must be plain non-empty text without angle brackets.`);
				wd[k] = v.trim();
			});
			out.wording = Object.freeze(wd);
		}
		if (input.criterionForm !== undefined) {
			if (!STATEMENT_CRITERION_FORMS.includes(input.criterionForm)) {
				throw new TypeError(`statementTemplate.criterionForm must be one of: ${STATEMENT_CRITERION_FORMS.join(', ')}.`);
			}
			out.criterionForm = input.criterionForm;
		}
		if (input.contentPeopleAdd !== undefined) {
			const given = input.contentPeopleAdd;
			if (!given || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('statementTemplate.contentPeopleAdd must be an object.');
			Object.keys(given).forEach(k => {
				if (!STATEMENT_PEOPLE_CONTENT_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.contentPeopleAdd key: ${k}`);
			});
			const block = {};
			if (given.show !== undefined) {
				if (typeof given.show !== 'boolean') throw new TypeError('statementTemplate.contentPeopleAdd.show must be boolean.');
				block.show = given.show;
			}
			if (given.after !== undefined) {
				if (!STATEMENT_PEOPLE_CONTENT_PLACES.includes(given.after)) {
					throw new TypeError(`statementTemplate.contentPeopleAdd.after must be one of: ${STATEMENT_PEOPLE_CONTENT_PLACES.join(', ')}.`);
				}
				block.after = given.after;
			}
			if (given.wording !== undefined) {
				if (!given.wording || typeof given.wording !== 'object' || Array.isArray(given.wording)) {
					throw new TypeError('statementTemplate.contentPeopleAdd.wording must be an object.');
				}
				// An empty line is a choice too: it prints nothing for that kind.
				const lines = {};
				Object.entries(given.wording).forEach(([k, v]) => {
					if (!STATEMENT_CONTENT_KINDS.includes(k)) throw new TypeError(`Unknown statementTemplate.contentPeopleAdd.wording key: ${k}`);
					if (typeof v !== 'string' || /[<>]/.test(v)) throw new TypeError(`statementTemplate.contentPeopleAdd.wording.${k} must be plain text without angle brackets.`);
					lines[k] = v.trim();
				});
				block.wording = Object.freeze(lines);
			}
			out.contentPeopleAdd = Object.freeze(block);
		}
		if (input.whenNone !== undefined) {
			if (!input.whenNone || typeof input.whenNone !== 'object' || Array.isArray(input.whenNone)) {
				throw new TypeError('statementTemplate.whenNone must be an object.');
			}
			const none = {};
			Object.entries(input.whenNone).forEach(([k, v]) => {
				if (!STATEMENT_NONE_KEYS.includes(k)) throw new TypeError(`Unknown statementTemplate.whenNone key: ${k}`);
				if (!STATEMENT_NONE_CHOICES.includes(v)) throw new TypeError(`statementTemplate.whenNone.${k} must be one of: ${STATEMENT_NONE_CHOICES.join(', ')}.`);
				none[k] = v;
			});
			out.whenNone = Object.freeze(none);
		}
		if (!Object.keys(out).length) throw new TypeError('statementTemplate must set at least one option.');
		return Object.freeze(out);
	}

	const REPORT_DATE_OPTIONS = Object.freeze({
		testing: Object.freeze(['range', 'day', 'month', 'none']),
		issued: Object.freeze(['day', 'month', 'none']),
		fixes: Object.freeze(['day', 'month', 'quarter', 'words', 'none']),
	});

	function createReportDates(input) {
		if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('reportDates must be an object.');
		const entries = Object.entries(input);
		if (!entries.length) throw new TypeError('reportDates must set at least one date.');
		return Object.freeze(Object.fromEntries(entries.map(([date, spec]) => {
			if (!Object.prototype.hasOwnProperty.call(REPORT_DATE_OPTIONS, date)) throw new TypeError(`Unknown reportDates date: ${date}`);
			if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new TypeError(`reportDates.${date} must be an object.`);
			Object.keys(spec).forEach(key => {
				if (key !== 'show' && key !== 'required') throw new TypeError(`Unknown reportDates.${date} field: ${key}`);
			});
			if (!REPORT_DATE_OPTIONS[date].includes(spec.show)) throw new TypeError(`reportDates.${date}.show must be one of: ${REPORT_DATE_OPTIONS[date].join(', ')}.`);
			if (spec.required !== undefined && typeof spec.required !== 'boolean') throw new TypeError(`reportDates.${date}.required must be boolean.`);
			if (spec.show === 'none' && spec.required) throw new TypeError(`reportDates.${date} cannot require a date the report does not show.`);
			const required = spec.required === undefined ? date === 'testing' && spec.show !== 'none' : spec.required;
			return [date, Object.freeze({ show: spec.show, required })];
		})));
	}

	function createSectionWording(input) {
		if (!input || typeof input !== 'object' || Array.isArray(input)) {
			throw new TypeError('sectionWording must be an object.');
		}
		const entries = Object.entries(input);
		if (!entries.length) throw new TypeError('sectionWording must name at least one section.');
		const out = {};
		entries.forEach(([sectionId, spec]) => {
			if (!/^fs-[a-z0-9-]+$/.test(sectionId)) throw new TypeError(`Invalid sectionWording key: ${sectionId}`);
			if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new TypeError(`sectionWording.${sectionId} must be an object.`);
			Object.keys(spec).forEach(k => {
				if (k !== 'title' && k !== 'intro') throw new TypeError(`Unknown sectionWording.${sectionId} field: ${k}`);
			});
			const clean = {};
			if (spec.title !== undefined) {
				if (typeof spec.title !== 'string' || !spec.title.trim() || /[<>]/.test(spec.title)) {
					throw new TypeError(`sectionWording.${sectionId}.title must be plain non-empty text without angle brackets.`);
				}
				clean.title = spec.title.trim();
			}
			if (spec.intro !== undefined) {
				if (typeof spec.intro !== 'string' || !spec.intro.trim() || /[<>]/.test(spec.intro)) {
					throw new TypeError(`sectionWording.${sectionId}.intro must be plain non-empty text without angle brackets.`);
				}
				clean.intro = spec.intro.trim();
			}
			if (!Object.keys(clean).length) throw new TypeError(`sectionWording.${sectionId} must set title or intro.`);
			out[sectionId] = Object.freeze(clean);
		});
		return Object.freeze(out);
	}

	const REPORT_PRESENTATION = Object.freeze({
		browserVersions: 'full', screenReaderVersions: 'full', brailleVersions: 'full',
		requirePassDetail: true, requireFailDetail: true, showCheckCriterion: true, showFindingCriterion: true,
	});

	function createReportPresentation(input) {
		if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) {
			throw new TypeError('reportPresentation must set at least one option.');
		}
		for (const [key, value] of Object.entries(input)) {
			const fallback = REPORT_PRESENTATION[key];
			const accepted = typeof fallback === 'boolean' ? typeof value === 'boolean'
				: typeof fallback === 'string' && ['none', 'main', 'full'].includes(value);
			if (!accepted) throw new TypeError(`Unsupported reportPresentation option or value: ${key}`);
		}
		return Object.freeze({ ...input });
	}

	function effectiveContentProfile(overrides, options) {
		const input = overrides && typeof overrides === 'object' ? overrides : {};
		const opts = options && typeof options === 'object' ? options : {};
		const allowedKits = Array.isArray(opts.allowedReportKitIds)
			? REPORT_KIT_IDS.concat(opts.allowedReportKitIds.filter(id => typeof id === 'string' && id.trim()))
			: REPORT_KIT_IDS;
		const inputValues = input.values && typeof input.values === 'object' ? input.values : {};
		Object.keys(inputValues).forEach(key => {
			// Own-property check: inherited names such as constructor or
			// toString must not pass as defined profile values.
			if (!Object.prototype.hasOwnProperty.call(PROFILE_VALUE_DEFINITIONS, key)) throw new TypeError(`Invalid profile value: ${key}`);
			const definition = PROFILE_VALUE_DEFINITIONS[key];
			const value = inputValues[key];
			if (definition.type === 'string-list' && (!Array.isArray(value) || !value.length || value.some(item => !String(item || '').trim()))) {
				throw new TypeError(`Profile value ${key} must be a non-empty string list.`);
			}
			if (definition.type === 'string' && (typeof value !== 'string' || !value.trim())) {
				throw new TypeError(`Profile value ${key} must be a non-empty string.`);
			}
			if (definition.type === 'boolean' && typeof value !== 'boolean') throw new TypeError(`Profile value ${key} must be boolean.`);
			if (definition.type === 'positive-integer' && (!Number.isInteger(value) || value < 1)) throw new TypeError(`Profile value ${key} must be a positive integer.`);
			if (definition.type === 'report-kit-id' && (typeof value !== 'string' || !allowedKits.includes(value))) {
				throw new TypeError(`Profile value ${key} must name an available report format: ${allowedKits.join(', ')}.`);
			}
			if (definition.type === 'contact-method-policy') createContactMethodPolicy(value);
			if (definition.type === 'accent-colours') createAccentColours(value);
			if (definition.type === 'statement-links') createStatementLinks(value);
			if (definition.type === 'statement-sections') createStatementSections(value);
			if (definition.type === 'statement-template') createStatementTemplate(value);
			if (definition.type === 'section-wording') createSectionWording(value);
			if (definition.type === 'report-dates') createReportDates(value);
			if (definition.type === 'report-presentation') createReportPresentation(value);
		});
		const values = Object.assign({}, DEFAULT_CONTENT_PROFILE.values, inputValues);
		values.assistiveTechnologies = Object.freeze(values.assistiveTechnologies.slice());
		values.platforms = Object.freeze(values.platforms.slice());
		values.alternativeFormatContactPolicy = createContactMethodPolicy(values.alternativeFormatContactPolicy);
		values.accentColours = values.accentColours ? createAccentColours(values.accentColours) : null;
		values.summaryInserts = Object.freeze(values.summaryInserts.map(item => String(item)));
		values.statementStandardLinks = values.statementStandardLinks.length ? createStatementLinks(values.statementStandardLinks) : Object.freeze([]);
		values.statementCustomSections = values.statementCustomSections.length ? createStatementSections(values.statementCustomSections) : Object.freeze([]);
		values.statementTemplate = values.statementTemplate ? createStatementTemplate(values.statementTemplate) : null;
		values.sectionWording = values.sectionWording && Object.keys(values.sectionWording).length ? createSectionWording(values.sectionWording) : Object.freeze({});
		values.reportDates = values.reportDates ? createReportDates(values.reportDates) : null;
		values.reportPresentation = values.reportPresentation ? createReportPresentation(values.reportPresentation) : null;
		return Object.freeze({
			id: String(input.id || DEFAULT_CONTENT_PROFILE.id),
			version: Number.isInteger(input.version) && input.version > 0 ? input.version : DEFAULT_CONTENT_PROFILE.version,
			values: Object.freeze(values),
		});
	}

	const CHECK_AUTHORITY = {};
	function defineCheckAuthority(ids, input) {
		const metadata = createAuthorityMetadata(input);
		ids.forEach(id => {
			if (CHECK_AUTHORITY[id]) throw new TypeError(`Duplicate authority metadata: ${id}`);
			CHECK_AUTHORITY[id] = metadata;
		});
	}

	defineCheckAuthority([
		'q-p1-alttext-exists', 'q-p1-alttext-infographic', 'q-p1-color-only', 'q-p1-links-meaningful',
		'q-p1-sensory-instructions', 'q-p1-images-of-text', 'q-p1-page-title',
		'q-p2-keyboard-access', 'q-p2-keyboard-trap', 'q-p2-focus-order', 'q-p2-focus-visible', 'q-p2-skip-link',
		'q-p2-tooltips', 'q-p2-moving-content', 'q-p2-error-identification', 'q-p2-error-location',
		'q-p2-error-suggestions', 'q-p2-error-contrast', 'q-p2-redundant-entry', 'q-p2-auth', 'q-p2-time-limits', 'q-p2-drag',
		'q-p2-input-purpose', 'q-p3-magnification-level', 'q-p3-reflow',
		'q-p3-orientation-ios', 'q-p3-orientation-android', 'q-p3-motion-actuation', 'q-p5-captions', 'q-p5-audio-description',
		'q-p5-pdf-accessible', 'q-p5-audio-control', 'q-p5-multiple-ways', 'q-p5-consistent-navigation',
		'q-p5-consistent-identification', 'q-p5-page-language', 'q-p5-language-parts',
		// The WCAG 2.2 AA conformance checks added alongside the existing set:
		// contrast, text resize and spacing, structure and naming, pointer,
		// forms labelling and error prevention, status messages, flashing,
		// live captions and the document checks.
		'q-p1-text-contrast', 'q-p1-non-text-contrast',
		'q-p2-focus-not-obscured', 'q-p2-context-on-focus', 'q-p2-char-key-shortcuts', 'q-p2-flashing',
		'q-p2-visible-labels', 'q-p2-status-messages', 'q-p2-context-on-input', 'q-p2-error-prevention',
		'q-p2-pointer-gestures', 'q-p2-pointer-cancellation', 'q-p2-target-size',
		'q-p3-resize-200', 'q-p3-text-spacing',
		'q-p4-heading-markup', 'q-p4-list-markup', 'q-p4-table-headers', 'q-p4-landmarks',
		'q-p4-label-in-name', 'q-p4-descriptive-headings-labels', 'q-p4-name-role-value',
		'q-p5-captions-live', 'q-p5-doc-title', 'q-p5-doc-language', 'q-p5-doc-structure',
		'q-p5-doc-tables', 'q-p5-doc-form-fields',
	], { authority: 'normative', category: 'wcag-requirement', source: 'wcag-2.2' });

	defineCheckAuthority([
		'q-p5-accessibility-statement', 'q-p5-statement-up-to-date',
	], {
		authority: 'jurisdictional', category: 'uk-regulatory-practice', source: 'uk-public-sector-accessibility',
		profileValues: ['accessibilityStatementRequired', 'accessibilityStatementReviewMonths'],
	});

	defineCheckAuthority([
		'q-p3-tts-ios', 'q-p3-tts-android', 'q-p4-jaws-read-all', 'q-p4-jaws-logical-order',
		'q-p4-jaws-recognise-elements', 'q-p4-jaws-tooltips', 'q-p4-jaws-headings', 'q-p4-jaws-links',
		'q-p4-dragon-navigation', 'q-p4-dragon-activate-links', 'q-p4-dragon-dictation',
	], {
		authority: 'policy', category: 'organisation-policy', source: 'organisation-profile',
		profileValues: ['assistiveTechnologies'],
	});
	defineCheckAuthority([
		'q-p3-ios-zoom', 'q-p3-android-zoom',
	], {
		authority: 'policy', category: 'organisation-policy', source: 'organisation-profile',
		profileValues: ['platforms'],
	});
	defineCheckAuthority(['q-p5-help-section'], {
		authority: 'policy', category: 'organisation-policy', source: 'organisation-profile',
		profileValues: ['consistentHelpContactRequired'],
	});

	// Advisory checks: grounded in accessibility and usability practice rather
	// than in a WCAG success criterion. The OS-magnifier check operationalises
	// how 1.4.4 and 1.4.10 are exercised in practice without asserting a
	// conformance requirement of its own.
	defineCheckAuthority([
		'q-p1-links-underlined', 'q-p1-links-new-tab', 'q-p2-error-presentation',
		'q-p3-os-magnifier', 'q-p5-transcript',
	], {
		authority: 'advisory', category: 'usability-guidance', source: 'accessibility-usability-practice',
	});

	defineCheckAuthority([
		'p1-automated-findings', 's-summary-text', 's-follow-up-text',
	], { authority: 'workflow', category: 'workflow-preference', source: 'fettle-workflow' });

	Object.freeze(CHECK_AUTHORITY);

	function checkAuthority(questionId) {
		return CHECK_AUTHORITY[String(questionId || '')] || null;
	}

	function validateAuthorityCoverage(config, metadata) {
		const sourceConfig = config || checklistConfig;
		const sourceMetadata = metadata || CHECK_AUTHORITY;
		const problems = [];
		const ids = [];
		Object.values(sourceConfig).flat().forEach(question => {
			if (!question || !question.id) return;
			ids.push(question.id);
			if (question.subQuestion && question.subQuestion.id) ids.push(question.subQuestion.id);
		});
		ids.forEach(id => {
			const value = sourceMetadata[id];
			if (!value) {
				problems.push(`${id}: authority metadata is required.`);
				return;
			}
			try { createAuthorityMetadata(value); } catch (error) { problems.push(`${id}: ${error.message}`); }
		});
		Object.keys(sourceMetadata).forEach(id => {
			if (!ids.includes(id)) problems.push(`${id}: authority metadata does not match a user-facing check.`);
		});
		return problems;
	}

	Object.values(checklistConfig).flat().forEach(question => {
		if (!question || !question.id) return;
		question.contentAuthority = checkAuthority(question.id);
		if (question.subQuestion && question.subQuestion.id) question.subQuestion.contentAuthority = checkAuthority(question.subQuestion.id);
	});

	const visualClusters = [
		{ id: 'general', label: 'Colour & general', always: true, ids: ['q-p1-color-only', 'q-p1-sensory-instructions', 'q-p1-page-title'] },
		// Contrast applies to every page whatever it contains, so this cluster is
		// always on: 1.4.3 and 1.4.11 are the two most-failed criteria on the web
		// and must not be gateable.
		{ id: 'contrast', label: 'Contrast', always: true, ids: ['q-p1-text-contrast', 'q-p1-non-text-contrast'] },
		{ id: 'images', label: 'Images', ids: ['q-p1-alttext-exists', 'q-p1-alttext-infographic', 'q-p1-images-of-text'] },
		{ id: 'links', label: 'Links', ids: ['q-p1-links-meaningful', 'q-p1-links-new-tab'] },
	];

	// Keyboard stage, re-sequenced as a single multi-check scan (mirrors the visual
	// scan). The core navigation checks always show; the interactive-content checks
	// are gated behind a toggle for pages that have widgets, carousels or drag.
	const keyboardClusters = [
		{ id: 'navigation', label: 'Keyboard navigation', always: true, ids: ['q-p2-keyboard-access', 'q-p2-keyboard-trap', 'q-p2-focus-order', 'q-p2-focus-visible', 'q-p2-skip-link', 'q-p2-focus-not-obscured', 'q-p2-context-on-focus', 'q-p2-char-key-shortcuts'] },
		{ id: 'interactive', label: 'Interactive content (tooltips, moving content, flashing, dragging)', ids: ['q-p2-tooltips', 'q-p2-moving-content', 'q-p2-flashing', 'q-p2-drag'] },
		// Pointer checks are always on: 2.5.2 and 2.5.8 apply wherever there are
		// controls at all, so gating them would drop criterion coverage on most
		// pages. 2.5.1 carries its own N/A for pages with no gesture.
		{ id: 'pointer', label: 'Pointer and touch', always: true, ids: ['q-p2-pointer-gestures', 'q-p2-pointer-cancellation', 'q-p2-target-size'] },
	];

	// Forms are naturally gated: if the page has no forms or authentication flow,
	// hide this cluster and mark the page as not applicable for this pass.
	const formsClusters = [
		{ id: 'forms', label: 'Forms, errors and data entry', ids: ['q-p2-visible-labels', 'q-p2-error-identification', 'q-p2-error-location', 'q-p2-error-suggestions', 'q-p2-error-presentation', 'q-p2-error-contrast', 'q-p2-status-messages', 'q-p2-context-on-input', 'q-p2-error-prevention', 'q-p2-redundant-entry', 'q-p2-input-purpose', 'q-p2-auth', 'q-p2-time-limits'] },
	];

	// Assistive-technology checks are grouped by what is being tested. The
	// screen-reader checks are tool-neutral and stay visible because they apply to
	// every sample page whichever screen reader the audit uses; the brand-specific
	// groups are gateable so a narrow audit can hide them without losing the shared
	// evidence model. The cluster ids stay as first written — stored gate choices
	// are keyed by them.
	const assistiveTechClusters = [
		{ id: 'jaws-core', label: 'Screen reader content, structure and navigation', always: true, ids: ['q-p4-jaws-read-all', 'q-p4-jaws-logical-order', 'q-p4-jaws-recognise-elements', 'q-p4-jaws-headings', 'q-p4-jaws-links'] },
		// Structure and naming are inspected in the markup and the accessibility
		// tree, so this cluster needs no tool and stays on for every audit — it
		// carries 1.3.1, 2.4.6 and 2.5.3, which may not depend on the matrix.
		{ id: 'structure', label: 'Page structure and naming', always: true, ids: ['q-p4-heading-markup', 'q-p4-list-markup', 'q-p4-table-headers', 'q-p4-landmarks', 'q-p4-label-in-name', 'q-p4-name-role-value', 'q-p4-descriptive-headings-labels'] },
		{ id: 'jaws-tooltips', label: 'Tooltip announcements', ids: ['q-p4-jaws-tooltips'] },
		{ id: 'dragon', label: 'Dragon voice control', ids: ['q-p4-dragon-navigation', 'q-p4-dragon-activate-links', 'q-p4-dragon-dictation'] },
	];

	// Generalised "scan" stages: a gated set of clustered Yes/No/N/A checks shown
	// together rather than one at a time. Each guided scan step references one of
	// these by id. The visual scan additionally shows the page-element logger.
	const scanConfigs = {
		visual: {
			clusters: visualClusters,
			stateKey: 'visualScanElements',
			defaultActive: ['images', 'links'],
			gateLabel: 'Show checks for:',
			kicker: 'Section 2 of 2 – Manual',
			heading: 'Scan the page and record what you see',
			help: 'Work down the checks for the elements present on the page, and tag the pages each issue appears on. The guidance under each check explains what counts as a failure.',
			elementLogger: true,
			findingSection: 'p1-visual',
		},
		keyboard: {
			clusters: keyboardClusters,
			stateKey: 'keyboardScanElements',
			defaultActive: ['interactive'],
			gateLabel: 'Also test:',
			kicker: null,
			heading: 'Tab through the page and record what you find',
			help: 'Put the mouse down and work down each check using the keyboard alone, then tag the pages each issue appears on. The interactive-content toggle keeps widget-specific checks visible only when the page has tooltips, moving content, dragging, custom controls or similar components.',
			elementLogger: false,
			findingSection: 'p2-keyboard',
			recommendationTypes: ['forms', 'search', 'tooltips', 'carousels', 'animation', 'custom'],
			recommendationHeading: 'Recommended pages for keyboard testing',
			recommendationEmpty: 'No keyboard-sensitive elements have been logged yet. Still run the core keyboard navigation checks on every sample page, and use the Visual scan to log forms, search boxes, widgets, tooltips, carousels or animation as you find them.',
		},
		forms: {
			clusters: formsClusters,
			stateKey: 'formsScanElements',
			defaultActive: ['forms'],
			gateLabel: 'Show checks when present:',
			kicker: null,
			heading: 'Exercise forms, validation and data entry',
			help: 'Use this scan on pages with forms, sign-in, search, filters, payment, booking or other data-entry flows. Trigger real validation errors, then tag the pages where any issue appears.',
			elementLogger: false,
			findingSection: 'p2-keyboard',
			recommendationTypes: ['forms', 'search'],
			recommendationHeading: 'Recommended pages for forms testing',
			recommendationEmpty: 'No forms have been logged yet. If the current page has a form, keep the Forms toggle on and record the page against any failing checks; otherwise turn it off for this pass.',
		},
		assistiveTech: {
			clusters: assistiveTechClusters,
			stateKey: 'assistiveTechScanElements',
			defaultActive: ['jaws-tooltips'],
			gateLabel: 'Also test when in scope:',
			kicker: null,
			heading: 'Work through assistive technologies and record what you find',
			help: 'Use the screen reader across each sample page first, then turn on the voice-control checks where that tool is in scope. Tag failures to the affected pages so the report evidence stays specific.',
			elementLogger: false,
			findingSection: 'p4-at',
			recommendationTypes: ['icons', 'forms', 'search', 'tables', 'tooltips', 'custom'],
			recommendationHeading: 'Recommended pages for assistive-technology testing',
			recommendationEmpty: 'No assistive-technology-sensitive elements have been logged yet. Still run the screen-reader checks on every sample page, and use the Visual scan to log icons, forms, search boxes, tables, tooltips or custom controls as you find them.',
		},
	};

	// Element types the audit tracks per page. `questions` names the checklist
	// checks each element type is evidence for — the Workbench uses it for 📌
	// reminders and the Scanner's guided flow uses it to sequence element-led
	// checks against the pages where each type was detected. Keep the ids
	// aligned with the Scanner's element detection (extension/shared/
	// element-detect.js) and the report patterns in the real web examples.
	const elementTypes = [
		{ id: 'images', label: 'Images', questions: ['q-p1-alttext-exists', 'q-p1-alttext-infographic', 'q-p1-images-of-text'] },
		{ id: 'complex-images', label: 'Charts / infographics / complex images', questions: ['q-p1-alttext-infographic', 'q-p1-color-only'] },
		{ id: 'icons', label: 'Icons / icon-only controls', questions: ['q-p1-alttext-exists', 'q-p4-jaws-recognise-elements'] },
		{ id: 'video', label: 'Video', questions: ['q-p5-captions', 'q-p5-captions-live', 'q-p5-audio-description', 'q-p5-transcript'] },
		{ id: 'audio', label: 'Audio', questions: ['q-p5-transcript', 'q-p5-audio-control'] },
		{ id: 'forms', label: 'Forms / inputs', questions: ['q-p2-error-identification', 'q-p2-error-location', 'q-p2-error-suggestions', 'q-p2-error-presentation', 'q-p2-error-contrast', 'q-p2-redundant-entry', 'q-p2-input-purpose', 'q-p2-visible-labels', 'q-p2-context-on-input', 'q-p2-error-prevention', 'q-p1-color-only'] },
		{ id: 'search', label: 'Search / free-text boxes', questions: ['q-p2-visible-labels', 'q-p2-error-identification', 'q-p4-jaws-recognise-elements'] },
		{ id: 'tables', label: 'Tables / structured results', questions: ['q-p3-reflow', 'q-p4-table-headers', 'q-p4-jaws-read-all', 'q-p4-jaws-logical-order'] },
		{ id: 'tooltips', label: 'Tooltips / hover content', questions: ['q-p2-tooltips', 'q-p4-jaws-tooltips'] },
		{ id: 'carousels', label: 'Carousels / auto-rotating content', questions: ['q-p2-moving-content'] },
		{ id: 'animation', label: 'Animation / motion', questions: ['q-p2-moving-content'] },
		{ id: 'custom', label: 'Custom widgets / controls', questions: ['q-p4-name-role-value', 'q-p4-jaws-recognise-elements', 'q-p2-keyboard-access', 'q-p2-focus-visible'] },
		{ id: 'drag', label: 'Drag-and-drop / draggable controls', questions: ['q-p2-drag'] },
		{ id: 'documents', label: 'Downloadable documents (PDF, Word and so on)', questions: ['q-p5-pdf-accessible', 'q-p5-doc-title', 'q-p5-doc-language', 'q-p5-doc-structure', 'q-p5-doc-tables', 'q-p5-doc-form-fields'] },
	];

	// WCAG criteria that can only stem from a specific element type, so an
	// automated finding tagged with one auto-logs that element to the finding's
	// page.
	const criterionElements = {
		'1.1.1': ['images'],
		'1.2.1': ['video', 'audio'],
		'1.4.2': ['audio'],
		'1.2.2': ['video'],
		'1.2.3': ['video'],
		'1.2.4': ['video'],
		'1.2.5': ['video'],
		'2.2.2': ['carousels'],
		'2.5.7': ['drag'],
		'3.3.1': ['forms'],
		'3.3.2': ['forms'],
		'3.3.3': ['forms'],
	};

	// ---- CRITERION ↔ QUESTION MAPPING ----
	const standardLinks = {
		'1.1.1': {'q-p1-alttext-exists': 'decides', 'q-p1-alttext-infographic': 'fails-only'},
		'1.2.1': {'q-p5-transcript': 'passes-only'},
		'1.2.2': {'q-p5-captions': 'decides'},
		'1.2.3': {'q-p5-audio-description': 'passes-only', 'q-p5-transcript': 'related'},
		'1.2.4': {'q-p5-captions-live': 'decides'},
		'1.2.5': {'q-p5-audio-description': 'decides'},
		'1.3.1': {
			'q-p4-heading-markup': 'flags',
			'q-p4-jaws-headings': 'related',
			'q-p4-jaws-recognise-elements': 'related',
			'q-p4-jaws-tooltips': 'related',
			'q-p4-landmarks': 'related',
			'q-p4-list-markup': 'fails-only',
			'q-p4-name-role-value': 'related',
			'q-p4-table-headers': 'fails-only',
			'q-p5-doc-form-fields': 'related',
			'q-p5-doc-structure': 'related',
			'q-p5-doc-tables': 'fails-only',
			'q-p5-pdf-accessible': 'related',
		},
		'1.3.2': {'q-p2-focus-order': 'related', 'q-p4-jaws-logical-order': 'decides', 'q-p5-doc-structure': 'related'},
		'1.3.3': {'q-p1-sensory-instructions': 'decides'},
		'1.3.4': {'q-p3-orientation-ios': 'decides', 'q-p3-orientation-android': 'decides'},
		'1.3.5': {'q-p2-input-purpose': 'decides'},
		'1.4.1': {'q-p1-color-only': 'decides'},
		'1.4.2': {'q-p5-audio-control': 'decides'},
		'1.4.3': {'q-p1-text-contrast': 'decides', 'q-p2-error-contrast': 'fails-only'},
		'1.4.4': {'q-p3-magnification-level': 'related', 'q-p3-resize-200': 'decides'},
		'1.4.5': {'q-p1-images-of-text': 'passes-only'},
		'1.4.10': {'q-p3-reflow': 'related', 'q-p3-magnification-level': 'related'},
		'1.4.11': {'q-p1-non-text-contrast': 'passes-only', 'q-p2-focus-visible': 'related'},
		'1.4.12': {'q-p3-text-spacing': 'decides'},
		'1.4.13': {},
		'2.1.1': {'q-p2-keyboard-access': 'decides', 'q-p2-tooltips': 'related'},
		'2.1.2': {'q-p2-keyboard-trap': 'decides'},
		'2.1.4': {'q-p2-char-key-shortcuts': 'decides'},
		'2.2.1': {'q-p2-time-limits': 'decides'},
		'2.2.2': {'q-p2-moving-content': 'passes-only'},
		'2.3.1': {'q-p2-flashing': 'passes-only'},
		'2.4.1': {'q-p2-skip-link': 'decides', 'q-p4-landmarks': 'passes-only'},
		'2.4.2': {'q-p1-page-title': 'decides', 'q-p5-doc-title': 'fails-only'},
		'2.4.3': {'q-p2-focus-order': 'decides'},
		'2.4.4': {'q-p1-links-meaningful': 'passes-only', 'q-p4-jaws-links': 'passes-only'},
		'2.4.5': {'q-p5-multiple-ways': 'decides'},
		'2.4.6': {'q-p4-descriptive-headings-labels': 'decides'},
		'2.4.7': {'q-p2-focus-visible': 'decides'},
		'2.4.11': {'q-p2-focus-not-obscured': 'decides', 'q-p2-focus-visible': 'related'},
		'2.4.13': {'q-p2-focus-visible': 'related'},
		'2.5.1': {'q-p2-pointer-gestures': 'decides'},
		'2.5.2': {'q-p2-pointer-cancellation': 'decides'},
		'2.5.3': {
			'q-p4-dragon-activate-links': 'related',
			'q-p4-dragon-navigation': 'related',
			'q-p4-jaws-recognise-elements': 'related',
			'q-p4-label-in-name': 'decides',
		},
		'2.5.4': {'q-p3-motion-actuation': 'decides'},
		'2.5.7': {'q-p2-drag': 'decides'},
		'2.5.8': {'q-p2-target-size': 'passes-only'},
		'3.1.1': {'q-p5-doc-language': 'related', 'q-p5-page-language': 'decides'},
		'3.1.2': {'q-p5-doc-language': 'related', 'q-p5-language-parts': 'decides'},
		'3.2.1': {'q-p2-context-on-focus': 'decides'},
		'3.2.2': {'q-p2-context-on-input': 'decides'},
		'3.2.3': {'q-p5-consistent-navigation': 'decides'},
		'3.2.4': {'q-p5-consistent-identification': 'passes-only'},
		'3.2.6': {'q-p5-help-section': 'passes-only'},
		'3.3.1': {'q-p2-error-identification': 'decides', 'q-p2-error-location': 'related'},
		'3.3.2': {'q-p2-visible-labels': 'decides'},
		'3.3.3': {'q-p2-error-suggestions': 'decides'},
		'3.3.4': {'q-p2-error-identification': 'related', 'q-p2-error-prevention': 'decides'},
		'3.3.7': {'q-p2-redundant-entry': 'decides'},
		'3.3.8': {'q-p2-auth': 'passes-only'},
		'4.1.2': {
			'q-p4-name-role-value': 'decides',
			'q-p4-dragon-activate-links': 'related',
			'q-p4-dragon-navigation': 'related',
			'q-p4-jaws-recognise-elements': 'fails-only',
			'q-p4-jaws-tooltips': 'related',
			'q-p5-doc-form-fields': 'fails-only',
		},
		'4.1.3': {'q-p2-error-presentation': 'related', 'q-p2-status-messages': 'decides'},
	};

	// The first check is the jump target. Keep checks that can establish
	// a failure ahead of the other links, including after pack additions,
	// and otherwise keep the original order, which puts the main check for
	// each criterion first.
	function criterionLinks(links) {
		const criterionQuestionMap = {};
		const questionCriteriaMap = {};
		const linkKind = (criterion, id) => links[criterion]?.[id] || 'decides';
		const canFail = (criterion, id) => ['decides', 'fails-only'].includes(linkKind(criterion, id));
		Object.entries(links).forEach(([criterion, kinds]) => {
			Object.freeze(kinds);
			const ids = Object.keys(kinds).sort((a, b) => Number(canFail(criterion, b)) - Number(canFail(criterion, a)));
			criterionQuestionMap[criterion] = Object.freeze(ids);
			ids.forEach(id => {
				if (!questionCriteriaMap[id]) questionCriteriaMap[id] = [];
				questionCriteriaMap[id].push(criterion);
			});
		});
		Object.values(questionCriteriaMap).forEach(Object.freeze);
		return {
			criterionLinkKinds: Object.freeze(links),
			criterionQuestionMap: Object.freeze(criterionQuestionMap),
			questionCriteriaMap: Object.freeze(questionCriteriaMap),
			linkKind,
			failingCriteriaFor: (id, codes = questionCriteriaMap[id] || []) => codes.filter(code => canFail(code, id)),
			// Every criterion the check has a say in, leaving out the ones it only
			// relates to.
			decidedCriteria: id => (questionCriteriaMap[id] || []).filter(code => linkKind(code, id) !== 'related'),
		};
	}

	// Compatibility fallback for older callers. Current report wording comes
	// from report-prose.js, whose catalogue is keyed by stable question id.
	function passExampleWording() {
		return 'The auditor recorded this check as passing for the pages tested.';
	}

	// Content-authoring capabilities. On a content-authoring platform the
	// audit asks what users themselves can add or format. Each capability maps
	// to related checks but never answers them. Phrases are retained only to
	// identify exact, untouched answers generated by the legacy model during
	// migration; `{authors}` uses the stored author term.
	//
	// `suggestion` is report wording the check offers once the auditor has
	// logged that people can add this content. `{who}` opens the sentence and
	// `{where}` names the pages. `suggestionNoText` takes its place where people
	// cannot give a picture a text description.
	const authoringCapabilities = [
		{
			id: 'images',
			label: 'Upload or insert images',
			questions: [
				{ id: 'q-p1-alttext-exists', phrase: 'There were no platform-authored images found on the pages tested, however {authors} are able to upload their own images, so images may not contain appropriate alt text.', suggestion: '{who} can add pictures {where}, and those pictures may not have a text description.', suggestionNoText: '{who} can add pictures {where} but cannot give them a text description.' },
				{ id: 'q-p1-alttext-infographic', phrase: 'There were no platform-authored complex images found on the pages tested, however {authors} are able to upload their own images, so complex images such as charts or infographics may lack full text alternatives.', suggestion: '{who} can add pictures {where}, and any charts or infographics may not have a full text alternative.' },
			],
		},
		{
			id: 'video',
			label: 'Embed or upload video (YouTube, Vimeo or elsewhere)',
			questions: [
				{ id: 'q-p5-captions', phrase: 'There was no platform-authored video found on the pages tested, however {authors} are able to embed or upload their own video, so video content may lack accurate and synchronised captions.', suggestion: '{who} can add video or audio {where}, and any video may not have accurate captions.' },
				{ id: 'q-p5-audio-description', phrase: 'There was no platform-authored video found on the pages tested, however {authors} are able to embed or upload their own video, so video content may lack audio description.', suggestion: '{who} can add video or audio {where}, and any video may not have audio description.' },
				{ id: 'q-p5-transcript', phrase: 'There was no platform-authored video or audio found on the pages tested, however {authors} are able to embed or upload their own media, so transcripts may not be available.', suggestion: '{who} can add video or audio {where}, and it may not have a transcript.' },
			],
		},
		{
			id: 'audio',
			label: 'Upload or embed audio',
			questions: [
				{ id: 'q-p5-transcript', phrase: 'There was no platform-authored video or audio found on the pages tested, however {authors} are able to embed or upload their own media, so transcripts may not be available.', suggestion: '{who} can add video or audio {where}, and it may not have a transcript.' },
			],
		},
		{
			id: 'documents',
			label: 'Upload documents (PDF, Word and so on)',
			questions: [
				{ id: 'q-p5-pdf-accessible', phrase: 'There were no platform-authored documents found on the pages tested, however {authors} are able to upload their own documents, so linked documents may not be accessible.', suggestion: '{who} can add documents {where}, and those documents may not be accessible.' },
			],
		},
		{
			id: 'text-styling',
			label: 'Format text (italics, bold, continuous capitals)',
			questions: [
				{ id: 'q-p4-heading-markup', suggestion: '{who} can add formatted text {where}, and its headings may not be marked up as headings.' },
				{ id: 'q-p4-list-markup', suggestion: '{who} can add formatted text {where}, and its lists may not be marked up as lists.' },
			],
		},
		{
			id: 'links',
			label: 'Insert hyperlinks',
			questions: [
				{ id: 'q-p1-links-meaningful', phrase: 'Platform-authored links on the pages tested used meaningful hypertext, however {authors} are able to insert their own hyperlinks, so links may not use meaningful hypertext.', suggestion: '{who} can add links {where}, and the link text may not say where they go.' },
			],
		},
		{
			id: 'code',
			label: 'Add code or HTML',
			questions: [
				{ id: 'q-p1-text-contrast', suggestion: '{who} can add their own code {where}, and text in it may not have enough contrast.' },
				{ id: 'q-p2-keyboard-access', suggestion: '{who} can add their own code {where}, and controls in it may not work with a keyboard.' },
				{ id: 'q-p4-name-role-value', suggestion: '{who} can add their own code {where}, and controls in it may not have a correct name, role or value.' },
			],
		},
	];

	// What an auditor logs as something people can add. A kind names the
	// capabilities it stands for; the checks it bears on are the ones those
	// capabilities list. `line` is what the accessibility statement prints for
	// it, and a kind without one prints nothing.
	const contentKinds = [
		{ id: 'plain', capabilities: [], line: '' },
		{ id: 'formatted', capabilities: ['text-styling'], line: 'Text people add may not use headings and lists properly.' },
		{ id: 'code', capabilities: ['code'], line: 'Some people can add their own code, so those pages may have any kind of accessibility problem.' },
		{ id: 'pictures', capabilities: ['images'], line: 'Pictures people add may not have a text description.' },
		{ id: 'links', capabilities: ['links'], line: 'Links people add may not say where they go.' },
		{ id: 'documents', capabilities: ['documents'], line: 'Documents people add may not be accessible.' },
		{ id: 'media', capabilities: ['video', 'audio'], line: 'Video and audio people add may not have captions or a transcript.' },
	];

	// Who can add content. `from` follows a list of kinds, and `subject` opens
	// a sentence.
	const contentContributors = [
		{ id: 'anyone', label: 'Anyone', from: 'from anyone', subject: 'Anyone' },
		{ id: 'account', label: 'People with an account', from: 'from people with an account', subject: 'People with an account' },
		{ id: 'staff', label: 'Staff or members only', from: 'from staff or members only', subject: 'Staff or members' },
	];

	return {
		guidedStages,
		checklistConfig,
		CONTENT_AUTHORITY_MODEL_VERSION,
		AUTHORITY_CATEGORIES,
		AUTHORITY_LEVELS,
		CATEGORY_AUTHORITY,
		AUTHORITY_SOURCES,
		ASSISTIVE_TECHNOLOGIES,
		PROFILE_VALUE_DEFINITIONS,
		REPORT_PRESENTATION,
		REPORT_DATE_OPTIONS,
		SHIPPED_REPORT_KITS,
		REPORT_KITS,
		REPORT_KIT_IDS,
		REPORT_KIT_DOCUMENT_SCHEMA,
		DEFAULT_REPORT_KIT_ID,
		NEUTRAL_CONTACT_METHOD_POLICY,
		DEFAULT_CONTACT_METHOD_POLICY,
		DEFAULT_CONTENT_PROFILE,
		CHECK_AUTHORITY,
		createAuthorityMetadata,
		createContactMethodPolicy,
		createAccentColours,
		createStatementLinks,
		createStatementSections,
		effectiveContentProfile,
		checkAuthority,
		validateAuthorityCoverage,
		authoringCapabilities,
		contentKinds,
		contentContributors,
		visualClusters,
		keyboardClusters,
		formsClusters,
		assistiveTechClusters,
		scanConfigs,
		elementTypes,
		criterionElements,
		criterionLinks,
		...criterionLinks(standardLinks),
		passExampleWording,
	};
}));
