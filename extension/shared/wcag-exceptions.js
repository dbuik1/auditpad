/* Auditpad — the curated WCAG 2.2 exceptions list.

   One entry for each exception, alternative condition or scope limit that a
   Level A or AA success criterion states in its own normative text, or in a
   normative glossary definition the criterion relies on. In WCAG 2.2 the
   notes, examples and Understanding documents are informative, so they add
   no entry here, and nothing here is organisation policy or workflow advice.
   Each summary is written for this product rather than copied from the
   Recommendation, and its source links the criterion in the Recommendation
   so the auditor can read the normative text itself.

   The Testing coach may raise an exception or a scope question only by
   citing an id from this list, and a note citing an id the list does not
   hold, or an entry whose criterion the check does not map, is dropped
   before anything renders. An id is therefore a contract: rename one only
   together with every gold record and exemplar that cites it.

     id         '<criterion>-<slug>', unique across the list
     criterion  the WCAG 2.2 success criterion number, such as '1.4.3'
     kind       'exception'  a stated situation the requirement does not
                             cover, or covers more lightly
                'condition'  a stated alternative way of meeting it
                'scope'      a stated limit on the content it applies to
     summary    one plain sentence saying what the text allows
     check      one sentence saying what the auditor should verify
     source     the criterion in the WCAG 2.2 Recommendation

   CRITERIA classifies every criterion the question bank maps, with its
   level. A Level A or AA criterion either has entries or is named in
   NO_EXCEPTIONS, so a missing criterion is a decision rather than an
   oversight; a Level AAA criterion is outside the list.
   tests/js/smoke_wcag_exceptions.js pins the structure, the coverage and
   the copy style.

   Loads in the page (global `WcagExceptions`) and in Node, where it needs
   no document. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WcagExceptions = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const WCAG = Object.freeze({
		version: '2.2',
		status: 'W3C Recommendation',
		date: '2024-12-12',
		url: 'https://www.w3.org/TR/WCAG22/',
	});

	const KINDS = Object.freeze(['exception', 'condition', 'scope']);

	// Every criterion the question bank maps, with its conformance level and
	// its fragment in the Recommendation.
	const CRITERIA = Object.freeze({
		'1.1.1': Object.freeze({ level: 'A', slug: 'non-text-content' }),
		'1.2.1': Object.freeze({ level: 'A', slug: 'audio-only-and-video-only-prerecorded' }),
		'1.2.2': Object.freeze({ level: 'A', slug: 'captions-prerecorded' }),
		'1.2.3': Object.freeze({ level: 'A', slug: 'audio-description-or-media-alternative-prerecorded' }),
		'1.2.4': Object.freeze({ level: 'AA', slug: 'captions-live' }),
		'1.2.5': Object.freeze({ level: 'AA', slug: 'audio-description-prerecorded' }),
		'1.3.1': Object.freeze({ level: 'A', slug: 'info-and-relationships' }),
		'1.3.2': Object.freeze({ level: 'A', slug: 'meaningful-sequence' }),
		'1.3.3': Object.freeze({ level: 'A', slug: 'sensory-characteristics' }),
		'1.3.4': Object.freeze({ level: 'AA', slug: 'orientation' }),
		'1.3.5': Object.freeze({ level: 'AA', slug: 'identify-input-purpose' }),
		'1.4.1': Object.freeze({ level: 'A', slug: 'use-of-color' }),
		'1.4.2': Object.freeze({ level: 'A', slug: 'audio-control' }),
		'1.4.3': Object.freeze({ level: 'AA', slug: 'contrast-minimum' }),
		'1.4.4': Object.freeze({ level: 'AA', slug: 'resize-text' }),
		'1.4.5': Object.freeze({ level: 'AA', slug: 'images-of-text' }),
		'1.4.10': Object.freeze({ level: 'AA', slug: 'reflow' }),
		'1.4.11': Object.freeze({ level: 'AA', slug: 'non-text-contrast' }),
		'1.4.12': Object.freeze({ level: 'AA', slug: 'text-spacing' }),
		'1.4.13': Object.freeze({ level: 'AA', slug: 'content-on-hover-or-focus' }),
		'2.1.1': Object.freeze({ level: 'A', slug: 'keyboard' }),
		'2.1.2': Object.freeze({ level: 'A', slug: 'no-keyboard-trap' }),
		'2.1.4': Object.freeze({ level: 'A', slug: 'character-key-shortcuts' }),
		'2.2.1': Object.freeze({ level: 'A', slug: 'timing-adjustable' }),
		'2.2.2': Object.freeze({ level: 'A', slug: 'pause-stop-hide' }),
		'2.3.1': Object.freeze({ level: 'A', slug: 'three-flashes-or-below-threshold' }),
		'2.4.1': Object.freeze({ level: 'A', slug: 'bypass-blocks' }),
		'2.4.2': Object.freeze({ level: 'A', slug: 'page-titled' }),
		'2.4.3': Object.freeze({ level: 'A', slug: 'focus-order' }),
		'2.4.4': Object.freeze({ level: 'A', slug: 'link-purpose-in-context' }),
		'2.4.5': Object.freeze({ level: 'AA', slug: 'multiple-ways' }),
		'2.4.6': Object.freeze({ level: 'AA', slug: 'headings-and-labels' }),
		'2.4.7': Object.freeze({ level: 'AA', slug: 'focus-visible' }),
		'2.4.11': Object.freeze({ level: 'AA', slug: 'focus-not-obscured-minimum' }),
		'2.4.13': Object.freeze({ level: 'AAA', slug: 'focus-appearance' }),
		'2.5.1': Object.freeze({ level: 'A', slug: 'pointer-gestures' }),
		'2.5.2': Object.freeze({ level: 'A', slug: 'pointer-cancellation' }),
		'2.5.3': Object.freeze({ level: 'A', slug: 'label-in-name' }),
		'2.5.4': Object.freeze({ level: 'A', slug: 'motion-actuation' }),
		'2.5.7': Object.freeze({ level: 'AA', slug: 'dragging-movements' }),
		'2.5.8': Object.freeze({ level: 'AA', slug: 'target-size-minimum' }),
		'3.1.1': Object.freeze({ level: 'A', slug: 'language-of-page' }),
		'3.1.2': Object.freeze({ level: 'AA', slug: 'language-of-parts' }),
		'3.2.1': Object.freeze({ level: 'A', slug: 'on-focus' }),
		'3.2.2': Object.freeze({ level: 'A', slug: 'on-input' }),
		'3.2.3': Object.freeze({ level: 'AA', slug: 'consistent-navigation' }),
		'3.2.4': Object.freeze({ level: 'AA', slug: 'consistent-identification' }),
		'3.2.6': Object.freeze({ level: 'A', slug: 'consistent-help' }),
		'3.3.1': Object.freeze({ level: 'A', slug: 'error-identification' }),
		'3.3.2': Object.freeze({ level: 'A', slug: 'labels-or-instructions' }),
		'3.3.3': Object.freeze({ level: 'AA', slug: 'error-suggestion' }),
		'3.3.4': Object.freeze({ level: 'AA', slug: 'error-prevention-legal-financial-data' }),
		'3.3.7': Object.freeze({ level: 'A', slug: 'redundant-entry' }),
		'3.3.8': Object.freeze({ level: 'AA', slug: 'accessible-authentication-minimum' }),
		'4.1.2': Object.freeze({ level: 'A', slug: 'name-role-value' }),
		'4.1.3': Object.freeze({ level: 'AA', slug: 'status-messages' }),
	});

	// Level A and AA criteria whose normative text states no exception,
	// alternative condition or scope limit beyond the requirement itself.
	const NO_EXCEPTIONS = Object.freeze([
		'1.3.3',
		'1.4.1',
		'2.4.2',
		'2.4.6',
		'2.4.7',
		'3.1.1',
		'3.3.2',
		'4.1.2',
	]);

	function entry(fields) {
		const criterion = CRITERIA[fields.criterion];
		if (!criterion) throw new Error(`WcagExceptions: ${fields.id} names ${fields.criterion}, which CRITERIA does not classify.`);
		if (!KINDS.includes(fields.kind)) throw new Error(`WcagExceptions: ${fields.id} has an unknown kind, ${fields.kind}.`);
		return Object.freeze({
			id: fields.id,
			criterion: fields.criterion,
			kind: fields.kind,
			summary: fields.summary,
			check: fields.check,
			source: WCAG.url + '#' + criterion.slug,
		});
	}

	const ENTRIES = Object.freeze([
		// ---- 1.1.1 Non-text Content ----
		entry({
			id: '1.1.1-control-or-input',
			criterion: '1.1.1',
			kind: 'condition',
			summary: 'Non-text content that is a control or accepts input needs a name stating its purpose rather than a description of how it looks.',
			check: 'Check that each image control or image input has a name that says what it does.',
		}),
		entry({
			id: '1.1.1-time-based-media',
			criterion: '1.1.1',
			kind: 'exception',
			summary: 'Audio and video need only a short text identification under this criterion; their fuller alternatives belong to the 1.2 criteria.',
			check: 'Check that each audio or video item is at least identified in text, and assess its fuller alternatives under 1.2.',
		}),
		entry({
			id: '1.1.1-test-or-exercise',
			criterion: '1.1.1',
			kind: 'exception',
			summary: 'A test or exercise that would no longer work if given as text needs only a text alternative that identifies it.',
			check: 'Check that the item would genuinely stop working as text, and that its alternative still identifies it.',
		}),
		entry({
			id: '1.1.1-sensory-experience',
			criterion: '1.1.1',
			kind: 'exception',
			summary: 'Content whose main purpose is a particular sensory experience needs only a text alternative that identifies it.',
			check: 'Check that the experience itself is the purpose of the content, and that its alternative identifies it.',
		}),
		entry({
			id: '1.1.1-captcha',
			criterion: '1.1.1',
			kind: 'condition',
			summary: 'A CAPTCHA needs text that names and describes its purpose, and another form of the test that relies on a different sense.',
			check: 'Check that the CAPTCHA purpose is described in text and that a version using a different sense is offered.',
		}),
		entry({
			id: '1.1.1-decoration',
			criterion: '1.1.1',
			kind: 'exception',
			summary: 'Non-text content that is pure decoration, visual formatting only or not presented to users needs markup that lets assistive technology ignore it.',
			check: 'Check that the image carries no information or function, and that assistive technology passes over it.',
		}),

		// ---- 1.2.1 Audio-only and Video-only (Prerecorded) ----
		entry({
			id: '1.2.1-media-alternative',
			criterion: '1.2.1',
			kind: 'exception',
			summary: 'Audio-only or video-only media that presents nothing beyond text on the page, and is clearly labelled as an alternative to it, is exempt.',
			check: 'Check that the media adds nothing to the text it accompanies and is labelled as an alternative to that text.',
		}),
		entry({
			id: '1.2.1-video-only-audio-track',
			criterion: '1.2.1',
			kind: 'condition',
			summary: 'Prerecorded video-only content may offer an audio track with the same information instead of a text alternative.',
			check: 'Check for an equivalent audio track as well as for a text alternative before recording either as missing.',
		}),

		// ---- 1.2.2 Captions (Prerecorded) ----
		entry({
			id: '1.2.2-media-alternative',
			criterion: '1.2.2',
			kind: 'exception',
			summary: 'Prerecorded media that presents nothing beyond text on the page, and is clearly labelled as an alternative to it, needs no captions.',
			check: 'Check that the media repeats the page text without adding to it and is labelled as an alternative to that text.',
		}),

		// ---- 1.2.3 Audio Description or Media Alternative (Prerecorded) ----
		entry({
			id: '1.2.3-media-alternative',
			criterion: '1.2.3',
			kind: 'exception',
			summary: 'Prerecorded media that presents nothing beyond text on the page, and is clearly labelled as an alternative to it, is exempt.',
			check: 'Check that the media repeats the page text without adding to it and is labelled as an alternative to that text.',
		}),
		entry({
			id: '1.2.3-either-alternative',
			criterion: '1.2.3',
			kind: 'condition',
			summary: 'At this level, a full text alternative describing the sound and the visual content in order meets the requirement as well as audio description.',
			check: 'Check for a text version that describes both the sound and the visuals in sequence, as well as for audio description.',
		}),

		// ---- 1.2.4 Captions (Live) ----
		entry({
			id: '1.2.4-media-alternative',
			criterion: '1.2.4',
			kind: 'exception',
			summary: 'Under the WCAG definition of synchronised media, live media clearly labelled as an alternative to page text, and adding nothing to it, is exempt.',
			check: 'Check that the live media adds nothing to the page text and is labelled as an alternative to it.',
		}),
		entry({
			id: '1.2.4-synchronised-only',
			criterion: '1.2.4',
			kind: 'scope',
			summary: 'This covers live audio within synchronised media, such as a live video stream; a live audio-only stream falls outside it.',
			check: 'Check whether the live content includes video or other synchronised content before recording it here.',
		}),

		// ---- 1.2.5 Audio Description (Prerecorded) ----
		entry({
			id: '1.2.5-media-alternative',
			criterion: '1.2.5',
			kind: 'exception',
			summary: 'Under the WCAG definition of synchronised media, media clearly labelled as an alternative to page text, and adding nothing to it, is exempt.',
			check: 'Check that the media adds nothing to the page text and is labelled as an alternative to it.',
		}),
		entry({
			id: '1.2.5-soundtrack-covers',
			criterion: '1.2.5',
			kind: 'condition',
			summary: 'Under the WCAG definition, audio description covers the important visual details that the main soundtrack does not already convey.',
			check: 'Check whether the soundtrack already conveys every important visual detail before recording description as missing.',
		}),

		// ---- 1.3.1 Info and Relationships ----
		entry({
			id: '1.3.1-available-in-text',
			criterion: '1.3.1',
			kind: 'condition',
			summary: 'Structure or a relationship shown visually may instead be stated in the text itself rather than exposed in markup.',
			check: 'Check whether the text states the structure or relationship before recording missing markup.',
		}),

		// ---- 1.3.2 Meaningful Sequence ----
		entry({
			id: '1.3.2-sequence-matters',
			criterion: '1.3.2',
			kind: 'scope',
			summary: 'This applies only where the order in which content is presented affects its meaning.',
			check: 'Check that reading the content in another order would change its meaning before recording a sequence problem.',
		}),

		// ---- 1.3.4 Orientation ----
		entry({
			id: '1.3.4-essential',
			criterion: '1.3.4',
			kind: 'exception',
			summary: 'Content may be locked to one display orientation where that orientation is essential.',
			check: 'Check that the content could not work in the other orientation, not only that it looks better in one.',
		}),

		// ---- 1.3.5 Identify Input Purpose ----
		entry({
			id: '1.3.5-about-the-user',
			criterion: '1.3.5',
			kind: 'scope',
			summary: 'This applies to fields that collect information about the person using the form, not about anyone else.',
			check: 'Check that the field asks for the user\'s own details rather than those of another person.',
		}),
		entry({
			id: '1.3.5-listed-purpose',
			criterion: '1.3.5',
			kind: 'scope',
			summary: 'Only fields whose purpose appears in the WCAG list of input purposes for user interface components are covered.',
			check: 'Check that the field\'s purpose matches an entry in the WCAG input purposes list.',
		}),
		entry({
			id: '1.3.5-technology-support',
			criterion: '1.3.5',
			kind: 'scope',
			summary: 'This applies where the technology in use can identify the expected meaning of form input.',
			check: 'Check that the technology supports identifying input purpose, as HTML does with its autocomplete attribute.',
		}),

		// ---- 1.4.2 Audio Control ----
		entry({
			id: '1.4.2-over-three-seconds',
			criterion: '1.4.2',
			kind: 'scope',
			summary: 'This applies only to audio that starts by itself and plays for more than three seconds.',
			check: 'Check whether the audio starts automatically, and for how long it plays, before recording it here.',
		}),
		entry({
			id: '1.4.2-volume-control',
			criterion: '1.4.2',
			kind: 'condition',
			summary: 'A control that sets the audio volume separately from the system volume meets this as well as a pause or stop control.',
			check: 'Check for a separate volume control as well as for pause and stop controls.',
		}),

		// ---- 1.4.3 Contrast (Minimum) ----
		entry({
			id: '1.4.3-large-text',
			criterion: '1.4.3',
			kind: 'condition',
			summary: 'Large-scale text – at least 18 point, 14 point bold, or the equivalent for Chinese, Japanese and Korean fonts – needs only 3:1.',
			check: 'Check the rendered size and weight of the text before applying the 4.5:1 ratio.',
		}),
		entry({
			id: '1.4.3-inactive-component',
			criterion: '1.4.3',
			kind: 'exception',
			summary: 'Text that is part of an inactive user interface component has no contrast requirement.',
			check: 'Check that the component is genuinely inactive and not only styled to look that way.',
		}),
		entry({
			id: '1.4.3-pure-decoration',
			criterion: '1.4.3',
			kind: 'exception',
			summary: 'Text that is pure decoration has no contrast requirement.',
			check: 'Check that the text serves only an aesthetic purpose and gives no information or function.',
		}),
		entry({
			id: '1.4.3-not-visible',
			criterion: '1.4.3',
			kind: 'exception',
			summary: 'Text that nobody can see, such as text provided only for screen readers, has no contrast requirement.',
			check: 'Check that the text is not visible to anyone before setting its contrast aside.',
		}),
		entry({
			id: '1.4.3-part-of-picture',
			criterion: '1.4.3',
			kind: 'exception',
			summary: 'Text within a picture that holds significant other visual content, such as lettering in a photograph, has no contrast requirement.',
			check: 'Check that the picture carries significant visual content besides the text.',
		}),
		entry({
			id: '1.4.3-logotype',
			criterion: '1.4.3',
			kind: 'exception',
			summary: 'Text that is part of a logo or brand name has no contrast requirement.',
			check: 'Check that the text is the logo or brand name itself, not other text placed near it.',
		}),

		// ---- 1.4.4 Resize Text ----
		entry({
			id: '1.4.4-captions',
			criterion: '1.4.4',
			kind: 'exception',
			summary: 'Captions are outside the requirement to resize text to 200 percent.',
			check: 'Check whether text that does not resize is a caption track before recording it here.',
		}),
		entry({
			id: '1.4.4-images-of-text',
			criterion: '1.4.4',
			kind: 'exception',
			summary: 'Images of text are outside the requirement to resize text; their use is assessed under 1.4.5.',
			check: 'Check whether text that does not resize is an image of text, which 1.4.5 covers instead.',
		}),

		// ---- 1.4.5 Images of Text ----
		entry({
			id: '1.4.5-technology-limit',
			criterion: '1.4.5',
			kind: 'scope',
			summary: 'This applies only where the technologies in use can achieve the same visual presentation with real text.',
			check: 'Check that the presentation could be achieved with real text in this technology.',
		}),
		entry({
			id: '1.4.5-customisable',
			criterion: '1.4.5',
			kind: 'exception',
			summary: 'An image of text is allowed where the user can customise how it looks to suit their needs.',
			check: 'Check that the user can actually change the appearance of the image of text, not only zoom the page.',
		}),
		entry({
			id: '1.4.5-essential',
			criterion: '1.4.5',
			kind: 'exception',
			summary: 'An image of text is allowed where that particular presentation of the text is essential to the information.',
			check: 'Check that the information itself would change if the text were real text, not merely its styling.',
		}),

		// ---- 1.4.10 Reflow ----
		entry({
			id: '1.4.10-two-dimensional',
			criterion: '1.4.10',
			kind: 'exception',
			summary: 'Parts of the content that need a two-dimensional layout for their use or meaning may scroll in both directions.',
			check: 'Check that the part genuinely needs two-dimensional layout, such as a map or a data table, and that the rest reflows.',
		}),
		entry({
			id: '1.4.10-horizontal-content',
			criterion: '1.4.10',
			kind: 'scope',
			summary: 'Content that scrolls horizontally by design is tested at a height of 256 CSS pixels instead of a width of 320.',
			check: 'Check which direction the content is designed to scroll before choosing the viewport to test at.',
		}),

		// ---- 1.4.11 Non-text Contrast ----
		entry({
			id: '1.4.11-inactive',
			criterion: '1.4.11',
			kind: 'exception',
			summary: 'Inactive user interface components have no non-text contrast requirement.',
			check: 'Check that the control is truly disabled rather than merely pale.',
		}),
		entry({
			id: '1.4.11-user-agent-appearance',
			criterion: '1.4.11',
			kind: 'exception',
			summary: 'Components whose appearance comes from the browser and is not changed by the author are exempt.',
			check: 'Check whether the author has restyled the component before measuring its contrast.',
		}),
		entry({
			id: '1.4.11-essential-graphic',
			criterion: '1.4.11',
			kind: 'exception',
			summary: 'A graphic may keep its contrast where that particular presentation is essential to the information it conveys.',
			check: 'Check that changing the colours of the graphic would alter the information itself.',
		}),
		entry({
			id: '1.4.11-not-required',
			criterion: '1.4.11',
			kind: 'scope',
			summary: 'Only visual information needed to identify a component or its state, or to understand a graphic, must reach 3:1.',
			check: 'Check that the part measured is needed to identify the component or to understand the graphic.',
		}),

		// ---- 1.4.12 Text Spacing ----
		entry({
			id: '1.4.12-markup-languages',
			criterion: '1.4.12',
			kind: 'scope',
			summary: 'This applies to content built with markup languages that support the text style properties it lists.',
			check: 'Check that the content uses a markup language, such as HTML with CSS, that supports the spacing properties.',
		}),
		entry({
			id: '1.4.12-language-script',
			criterion: '1.4.12',
			kind: 'exception',
			summary: 'Languages and scripts that do not use a listed spacing property need support only for the properties they do use.',
			check: 'Check which spacing properties the language and script of the content actually use.',
		}),

		// ---- 1.4.13 Content on Hover or Focus ----
		entry({
			id: '1.4.13-hover-or-focus-trigger',
			criterion: '1.4.13',
			kind: 'scope',
			summary: 'This covers extra content that appears when hover or keyboard focus arrives and disappears when it leaves.',
			check: 'Check that the content appears on hover or focus, not on a click or a tap.',
		}),
		entry({
			id: '1.4.13-dismiss-not-needed',
			criterion: '1.4.13',
			kind: 'exception',
			summary: 'The extra content need not be dismissible where it reports an input error or does not cover or replace other content.',
			check: 'Check whether the content covers other content or reports an input error before recording it as not dismissible.',
		}),
		entry({
			id: '1.4.13-no-longer-valid',
			criterion: '1.4.13',
			kind: 'condition',
			summary: 'The extra content may disappear once its information is no longer valid, as well as when the trigger goes or the user dismisses it.',
			check: 'Check whether content that closed by itself held information that was no longer valid.',
		}),
		entry({
			id: '1.4.13-user-agent',
			criterion: '1.4.13',
			kind: 'exception',
			summary: 'Extra content whose presentation the browser controls, and the author has not changed, is exempt.',
			check: 'Check whether the pop-up is the browser\'s own, such as a title attribute tooltip, rather than one the author built.',
		}),

		// ---- 2.1.1 Keyboard ----
		entry({
			id: '2.1.1-path-dependent',
			criterion: '2.1.1',
			kind: 'exception',
			summary: 'A function that depends on the path of the user\'s movement, not only its start and end points, is exempt.',
			check: 'Check that the underlying function needs the movement path, not merely that the current input method uses one.',
		}),

		// ---- 2.1.2 No Keyboard Trap ----
		entry({
			id: '2.1.2-advised-exit',
			criterion: '2.1.2',
			kind: 'condition',
			summary: 'Where leaving a component needs more than the arrow keys, Tab or another standard method, telling the user how to leave meets this.',
			check: 'Check whether the page tells the user how to move focus away before recording a trap.',
		}),

		// ---- 2.1.4 Character Key Shortcuts ----
		entry({
			id: '2.1.4-printable-keys-only',
			criterion: '2.1.4',
			kind: 'scope',
			summary: 'This applies only to shortcuts made from letter, number, punctuation or symbol keys alone.',
			check: 'Check that the shortcut uses no modifier key, such as Ctrl or Alt, before recording it here.',
		}),
		entry({
			id: '2.1.4-turn-off',
			criterion: '2.1.4',
			kind: 'condition',
			summary: 'A way to turn the shortcut off meets this.',
			check: 'Check for a setting that turns the shortcut off.',
		}),
		entry({
			id: '2.1.4-remap',
			criterion: '2.1.4',
			kind: 'condition',
			summary: 'A way to remap the shortcut to include a non-printing key, such as Ctrl or Alt, meets this.',
			check: 'Check for a setting that remaps the shortcut to include a key such as Ctrl or Alt.',
		}),
		entry({
			id: '2.1.4-focus-only',
			criterion: '2.1.4',
			kind: 'condition',
			summary: 'A shortcut for a component that works only while that component has focus meets this.',
			check: 'Check whether the shortcut works anywhere on the page or only while its component has focus.',
		}),

		// ---- 2.2.1 Timing Adjustable ----
		entry({
			id: '2.2.1-turn-off',
			criterion: '2.2.1',
			kind: 'condition',
			summary: 'Letting the user turn the time limit off before reaching it meets this.',
			check: 'Check for a way to turn the limit off before it starts.',
		}),
		entry({
			id: '2.2.1-adjust',
			criterion: '2.2.1',
			kind: 'condition',
			summary: 'Letting the user adjust the limit beforehand across a wide range, up to at least ten times the default, meets this.',
			check: 'Check that the adjustment offered reaches at least ten times the default length.',
		}),
		entry({
			id: '2.2.1-extend',
			criterion: '2.2.1',
			kind: 'condition',
			summary: 'A warning before time runs out, with at least 20 seconds to extend by a simple action at least ten times, meets this.',
			check: 'Check the warning, the time given to respond, the action needed and how many extensions are allowed.',
		}),
		entry({
			id: '2.2.1-real-time',
			criterion: '2.2.1',
			kind: 'exception',
			summary: 'A time limit that is a required part of a real-time event, such as an auction, with no possible alternative, is exempt.',
			check: 'Check that the event happens live and that no alternative to the time limit is possible.',
		}),
		entry({
			id: '2.2.1-essential',
			criterion: '2.2.1',
			kind: 'exception',
			summary: 'A time limit that is essential, where extending it would invalidate the activity, is exempt.',
			check: 'Check that giving more time would invalidate the activity itself.',
		}),
		entry({
			id: '2.2.1-twenty-hours',
			criterion: '2.2.1',
			kind: 'exception',
			summary: 'A time limit longer than 20 hours is exempt.',
			check: 'Check the actual length of the time limit.',
		}),

		// ---- 2.2.2 Pause, Stop, Hide ----
		entry({
			id: '2.2.2-starts-automatically',
			criterion: '2.2.2',
			kind: 'scope',
			summary: 'This covers moving, blinking, scrolling or auto-updating information that starts by itself, not content the user starts.',
			check: 'Check whether the content started without any action from the user.',
		}),
		entry({
			id: '2.2.2-five-seconds',
			criterion: '2.2.2',
			kind: 'scope',
			summary: 'Moving, blinking or scrolling information that lasts five seconds or less needs no pause, stop or hide mechanism.',
			check: 'Check how long the movement lasts before recording a missing control.',
		}),
		entry({
			id: '2.2.2-in-parallel',
			criterion: '2.2.2',
			kind: 'scope',
			summary: 'This applies to information presented alongside other content, not to content shown on its own.',
			check: 'Check whether other content is presented at the same time as the moving or updating content.',
		}),
		entry({
			id: '2.2.2-update-frequency',
			criterion: '2.2.2',
			kind: 'condition',
			summary: 'For auto-updating information, a way to control how often it updates meets this as well as pause, stop or hide.',
			check: 'Check for a setting that changes how often the content updates.',
		}),
		entry({
			id: '2.2.2-essential',
			criterion: '2.2.2',
			kind: 'exception',
			summary: 'Movement, blinking, scrolling or updating that is part of an activity where it is essential is exempt.',
			check: 'Check that removing the movement would fundamentally change the activity, with no conforming alternative.',
		}),

		// ---- 2.3.1 Three Flashes or Below Threshold ----
		entry({
			id: '2.3.1-below-threshold',
			criterion: '2.3.1',
			kind: 'condition',
			summary: 'Flashing more than three times in a second is allowed where it stays below the general flash and red flash thresholds.',
			check: 'Check the size and intensity of the flashing area against the thresholds, not only the flash rate.',
		}),
		entry({
			id: '2.3.1-fine-balanced-pattern',
			criterion: '2.3.1',
			kind: 'exception',
			summary: 'Under the WCAG definition of the thresholds, a fine, balanced pattern such as white noise does not breach them.',
			check: 'Check whether the flashing is a fine, even pattern whose elements are smaller than 0.1 degree of the visual field.',
		}),

		// ---- 2.4.1 Bypass Blocks ----
		entry({
			id: '2.4.1-repeated-blocks',
			criterion: '2.4.1',
			kind: 'scope',
			summary: 'This applies to blocks of content repeated across several pages, such as a shared header or navigation.',
			check: 'Check that the block appears on other pages in the sample before recording a missing bypass.',
		}),

		// ---- 2.4.3 Focus Order ----
		entry({
			id: '2.4.3-sequence-matters',
			criterion: '2.4.3',
			kind: 'scope',
			summary: 'This applies where the page can be navigated in sequence and that sequence affects meaning or operation.',
			check: 'Check that a different focus order would change meaning or operation before recording an order problem.',
		}),

		// ---- 2.4.4 Link Purpose (In Context) ----
		entry({
			id: '2.4.4-link-context',
			criterion: '2.4.4',
			kind: 'condition',
			summary: 'A link\'s purpose may come from its text together with context software can determine, such as its paragraph, list item or table cell.',
			check: 'Check the paragraph, list item or table cell around the link before recording unclear link text.',
		}),
		entry({
			id: '2.4.4-ambiguous-to-everyone',
			criterion: '2.4.4',
			kind: 'exception',
			summary: 'Where the purpose of a link would be unclear to users in general, not only to some, it is exempt.',
			check: 'Check whether the link is just as unclear to users who can see the whole page.',
		}),

		// ---- 2.4.5 Multiple Ways ----
		entry({
			id: '2.4.5-process-step',
			criterion: '2.4.5',
			kind: 'exception',
			summary: 'A page that is a step in a process, or the result of one, needs only one way to reach it.',
			check: 'Check whether the page is a step in a process, such as a checkout, or the outcome of one.',
		}),

		// ---- 2.4.11 Focus Not Obscured (Minimum) ----
		entry({
			id: '2.4.11-partly-hidden',
			criterion: '2.4.11',
			kind: 'condition',
			summary: 'At this level the focused component must not be entirely hidden; a component that stays partly visible meets it.',
			check: 'Check whether any part of the focused component stays visible.',
		}),
		entry({
			id: '2.4.11-author-created',
			criterion: '2.4.11',
			kind: 'scope',
			summary: 'This concerns components hidden by content the author created, such as a sticky header or a cookie banner.',
			check: 'Check whether the covering content comes from the page itself rather than from the browser.',
		}),

		// ---- 2.5.1 Pointer Gestures ----
		entry({
			id: '2.5.1-essential',
			criterion: '2.5.1',
			kind: 'exception',
			summary: 'A multipoint or path-based gesture may be the only way to operate a function where that gesture is essential.',
			check: 'Check that no single-pointer alternative without a path could provide the same function.',
		}),

		// ---- 2.5.2 Pointer Cancellation ----
		entry({
			id: '2.5.2-no-down-event',
			criterion: '2.5.2',
			kind: 'condition',
			summary: 'A function that runs no part of itself on the pointer\'s down-event meets this.',
			check: 'Check whether anything happens as the pointer is pressed, before it is released.',
		}),
		entry({
			id: '2.5.2-abort-or-undo',
			criterion: '2.5.2',
			kind: 'condition',
			summary: 'A function that completes on release, with a way to abort before completion or undo afterwards, meets this.',
			check: 'Check for a way to abort by moving away before release, or to undo the action afterwards.',
		}),
		entry({
			id: '2.5.2-up-reversal',
			criterion: '2.5.2',
			kind: 'condition',
			summary: 'Where releasing the pointer reverses whatever pressing it did, the function meets this.',
			check: 'Check that releasing the pointer undoes any effect of pressing it.',
		}),
		entry({
			id: '2.5.2-essential',
			criterion: '2.5.2',
			kind: 'exception',
			summary: 'Completing a function on the down-event is allowed where that is essential.',
			check: 'Check that the function could not work if it waited for the pointer to be released.',
		}),

		// ---- 2.5.3 Label in Name ----
		entry({
			id: '2.5.3-text-labels',
			criterion: '2.5.3',
			kind: 'scope',
			summary: 'This applies to components whose visible label includes text or an image of text.',
			check: 'Check that the component has a visible text label before comparing it with the accessible name.',
		}),

		// ---- 2.5.4 Motion Actuation ----
		entry({
			id: '2.5.4-supported-interface',
			criterion: '2.5.4',
			kind: 'exception',
			summary: 'Motion used to operate a function through an accessibility-supported interface is exempt.',
			check: 'Check whether the motion reaches the content through an accessibility-supported interface the user controls.',
		}),
		entry({
			id: '2.5.4-essential',
			criterion: '2.5.4',
			kind: 'exception',
			summary: 'Motion may be required where it is essential to the function and an alternative would invalidate the activity.',
			check: 'Check that replacing the motion with a control would invalidate the activity itself.',
		}),

		// ---- 2.5.7 Dragging Movements ----
		entry({
			id: '2.5.7-essential',
			criterion: '2.5.7',
			kind: 'exception',
			summary: 'Dragging may be the only way to operate a function where dragging is essential.',
			check: 'Check that the function could not be offered through taps or clicks alone.',
		}),
		entry({
			id: '2.5.7-user-agent',
			criterion: '2.5.7',
			kind: 'exception',
			summary: 'Dragging that the browser provides, and the author has not modified, is exempt.',
			check: 'Check whether the dragging is built into the browser and left unaltered by the author.',
		}),

		// ---- 2.5.8 Target Size (Minimum) ----
		entry({
			id: '2.5.8-spacing',
			criterion: '2.5.8',
			kind: 'exception',
			summary: 'A smaller target is allowed where a 24 CSS pixel circle centred on it overlaps no other target or other small target\'s circle.',
			check: 'Check the space around the target with the 24 CSS pixel circle test.',
		}),
		entry({
			id: '2.5.8-equivalent',
			criterion: '2.5.8',
			kind: 'exception',
			summary: 'A smaller target is allowed where another control on the same page that meets the size performs the same function.',
			check: 'Check for another control on the same page that does the same thing at full size.',
		}),
		entry({
			id: '2.5.8-inline',
			criterion: '2.5.8',
			kind: 'exception',
			summary: 'A target within a sentence, or one whose size is set by the line height of surrounding text, is exempt.',
			check: 'Check whether the target sits within running text.',
		}),
		entry({
			id: '2.5.8-user-agent',
			criterion: '2.5.8',
			kind: 'exception',
			summary: 'A target whose size the browser sets, and the author has not modified, is exempt.',
			check: 'Check whether the author has changed the target\'s size from the browser default.',
		}),
		entry({
			id: '2.5.8-essential-or-legal',
			criterion: '2.5.8',
			kind: 'exception',
			summary: 'A particular presentation of the target is allowed where it is essential or legally required for the information conveyed.',
			check: 'Check that the size is fixed by the information conveyed or by a legal requirement.',
		}),

		// ---- 3.1.2 Language of Parts ----
		entry({
			id: '3.1.2-proper-names',
			criterion: '3.1.2',
			kind: 'exception',
			summary: 'Proper names need no marking of their language.',
			check: 'Check whether the passage is a proper name, such as a person, place or product.',
		}),
		entry({
			id: '3.1.2-technical-terms',
			criterion: '3.1.2',
			kind: 'exception',
			summary: 'Technical terms need no marking of their language.',
			check: 'Check whether the word is a technical term in the subject of the content.',
		}),
		entry({
			id: '3.1.2-indeterminate',
			criterion: '3.1.2',
			kind: 'exception',
			summary: 'Words whose language cannot be determined need no marking of their language.',
			check: 'Check whether the word belongs to any one language at all.',
		}),
		entry({
			id: '3.1.2-vernacular',
			criterion: '3.1.2',
			kind: 'exception',
			summary: 'Words or phrases that have become part of the surrounding language need no marking of their language.',
			check: 'Check whether the phrase is in everyday use in the language of the surrounding text.',
		}),

		// ---- 3.2.1 On Focus ----
		entry({
			id: '3.2.1-change-of-context',
			criterion: '3.2.1',
			kind: 'scope',
			summary: 'Under the WCAG definition, a change of context is a change of browser, viewport or focus, or of content that alters the page\'s meaning.',
			check: 'Check that what happened on focus is one of these, not only new content appearing.',
		}),

		// ---- 3.2.2 On Input ----
		entry({
			id: '3.2.2-advised-beforehand',
			criterion: '3.2.2',
			kind: 'exception',
			summary: 'A change of context on input is allowed where the user was told about it before using the component.',
			check: 'Check for an instruction, before the component, that says what will happen.',
		}),
		entry({
			id: '3.2.2-change-of-context',
			criterion: '3.2.2',
			kind: 'scope',
			summary: 'Under the WCAG definition, a change of context is a change of browser, viewport or focus, or of content that alters the page\'s meaning.',
			check: 'Check that what happened on input is one of these, not only content updating on the page.',
		}),

		// ---- 3.2.3 Consistent Navigation ----
		entry({
			id: '3.2.3-repeated-in-set',
			criterion: '3.2.3',
			kind: 'scope',
			summary: 'This applies to navigation repeated on several pages within one set of pages that share a purpose and an author.',
			check: 'Check that the pages compared belong to the same set of pages.',
		}),
		entry({
			id: '3.2.3-user-initiated',
			criterion: '3.2.3',
			kind: 'exception',
			summary: 'A change in the order of navigation that the user started is allowed.',
			check: 'Check whether the user caused the change, for example by rearranging a menu.',
		}),

		// ---- 3.2.4 Consistent Identification ----
		entry({
			id: '3.2.4-same-function',
			criterion: '3.2.4',
			kind: 'scope',
			summary: 'This applies to components that have the same function within a set of pages.',
			check: 'Check that the components compared do the same thing before recording inconsistent naming.',
		}),

		// ---- 3.2.6 Consistent Help ----
		entry({
			id: '3.2.6-help-repeated',
			criterion: '3.2.6',
			kind: 'scope',
			summary: 'This applies only where contact details, a contact mechanism, a self-help option or an automated contact mechanism is repeated across pages.',
			check: 'Check that the help appears on several pages in the set before comparing its position.',
		}),
		entry({
			id: '3.2.6-user-initiated',
			criterion: '3.2.6',
			kind: 'exception',
			summary: 'A change in the order of help that the user started is allowed.',
			check: 'Check whether the user caused the change in order.',
		}),

		// ---- 3.3.1 Error Identification ----
		entry({
			id: '3.3.1-automatically-detected',
			criterion: '3.3.1',
			kind: 'scope',
			summary: 'This applies where the content detects an input error automatically.',
			check: 'Check that the page actually detects the error before recording missing error text.',
		}),

		// ---- 3.3.3 Error Suggestion ----
		entry({
			id: '3.3.3-suggestion-known',
			criterion: '3.3.3',
			kind: 'scope',
			summary: 'This applies where an input error is detected automatically and a suggestion for correcting it is known.',
			check: 'Check that a correction could be known, such as the expected format, before recording none offered.',
		}),
		entry({
			id: '3.3.3-security-or-purpose',
			criterion: '3.3.3',
			kind: 'exception',
			summary: 'A suggestion may be withheld where giving it would put the security or purpose of the content at risk.',
			check: 'Check whether a suggestion would weaken security or give away the answer the content is testing.',
		}),

		// ---- 3.3.4 Error Prevention (Legal, Financial, Data) ----
		entry({
			id: '3.3.4-covered-submissions',
			criterion: '3.3.4',
			kind: 'scope',
			summary: 'This applies to pages that create legal or financial commitments, change or delete the user\'s stored data, or submit test answers.',
			check: 'Check that the submission is one of these kinds before recording it here.',
		}),
		entry({
			id: '3.3.4-reversible',
			criterion: '3.3.4',
			kind: 'condition',
			summary: 'A submission that can be reversed meets this.',
			check: 'Check whether the user can reverse the submission afterwards.',
		}),
		entry({
			id: '3.3.4-checked',
			criterion: '3.3.4',
			kind: 'condition',
			summary: 'Checking the entered data for input errors, and letting the user correct them, meets this.',
			check: 'Check whether input errors are caught and can be corrected before the submission completes.',
		}),
		entry({
			id: '3.3.4-confirmed',
			criterion: '3.3.4',
			kind: 'condition',
			summary: 'A way to review, confirm and correct the information before the submission is final meets this.',
			check: 'Check for a review step before the submission is final.',
		}),

		// ---- 3.3.7 Redundant Entry ----
		entry({
			id: '3.3.7-same-process',
			criterion: '3.3.7',
			kind: 'scope',
			summary: 'This applies to information asked for again within the same process.',
			check: 'Check that both requests for the information belong to one process.',
		}),
		entry({
			id: '3.3.7-select-previous',
			criterion: '3.3.7',
			kind: 'condition',
			summary: 'Offering the earlier information for the user to select meets this as well as filling it in automatically.',
			check: 'Check whether the earlier information is offered for selection, not only whether it is prefilled.',
		}),
		entry({
			id: '3.3.7-essential',
			criterion: '3.3.7',
			kind: 'exception',
			summary: 'Asking for the information again is allowed where re-entering it is essential.',
			check: 'Check that entering the information again is essential to the activity itself.',
		}),
		entry({
			id: '3.3.7-security',
			criterion: '3.3.7',
			kind: 'exception',
			summary: 'Asking for the information again is allowed where it is needed to keep the content secure.',
			check: 'Check that the repeated entry serves security, such as entering a password again.',
		}),
		entry({
			id: '3.3.7-no-longer-valid',
			criterion: '3.3.7',
			kind: 'exception',
			summary: 'Asking for the information again is allowed where the earlier information is no longer valid.',
			check: 'Check whether the earlier information has expired or changed.',
		}),

		// ---- 3.3.8 Accessible Authentication (Minimum) ----
		entry({
			id: '3.3.8-alternative',
			criterion: '3.3.8',
			kind: 'condition',
			summary: 'A step with a cognitive function test meets this where another authentication method without such a test is offered.',
			check: 'Check for another sign-in method that needs no remembering, transcribing or puzzle solving.',
		}),
		entry({
			id: '3.3.8-mechanism',
			criterion: '3.3.8',
			kind: 'condition',
			summary: 'A mechanism that helps the user complete the test, such as support for password managers or pasting, meets this.',
			check: 'Check that password managers and pasting work in the authentication fields.',
		}),
		entry({
			id: '3.3.8-object-recognition',
			criterion: '3.3.8',
			kind: 'exception',
			summary: 'At this level, a test that asks the user to recognise objects is allowed.',
			check: 'Check whether the test only asks the user to recognise objects.',
		}),
		entry({
			id: '3.3.8-personal-content',
			criterion: '3.3.8',
			kind: 'exception',
			summary: 'At this level, a test that asks the user to identify non-text content they supplied to the site is allowed.',
			check: 'Check whether the test uses images or media that the user supplied.',
		}),

		// ---- 4.1.3 Status Messages ----
		entry({
			id: '4.1.3-markup-languages',
			criterion: '4.1.3',
			kind: 'scope',
			summary: 'This applies to content built with markup languages.',
			check: 'Check that the content uses a markup language, such as HTML.',
		}),
		entry({
			id: '4.1.3-status-message',
			criterion: '4.1.3',
			kind: 'scope',
			summary: 'Under the WCAG definition, a status message reports success, results, waiting, progress or errors without a change of context.',
			check: 'Check that the message appears without moving focus and reports one of these.',
		}),
	]);

	const BY_ID = Object.freeze(ENTRIES.reduce((map, item) => {
		map[item.id] = item;
		return map;
	}, Object.create(null)));

	// The entry an id names, or null for an id the list does not hold.
	function byId(id) {
		return BY_ID[String(id)] || null;
	}

	// Every entry for the given criteria: criteria in the order given, each
	// criterion's entries in list order, repeats and unknown criteria ignored.
	function forCriteria(ids) {
		const wanted = [];
		(Array.isArray(ids) ? ids : [ids]).forEach(id => {
			const criterion = String(id === undefined || id === null ? '' : id).trim();
			if (criterion && !wanted.includes(criterion)) wanted.push(criterion);
		});
		const found = [];
		wanted.forEach(criterion => {
			ENTRIES.forEach(item => {
				if (item.criterion === criterion) found.push(item);
			});
		});
		return found;
	}

	return Object.freeze({
		WCAG,
		KINDS,
		CRITERIA,
		NO_EXCEPTIONS,
		ENTRIES,
		byId,
		forCriteria,
	});
}));
