/* Auditpad report-prose catalogue. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettleReportProse = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const CONTENT_VERSION = 1;
	const TEMPLATE_VERSION = 1;
	// 'ai' marks report text an AI service drafted and the auditor has not
	// yet edited. It moves to 'edited' on the first keystroke, keeping 'ai'
	// as the upstream source.
	const VALID_SOURCES = Object.freeze(['generated', 'tester', 'imported', 'edited', 'ai']);
	// The AI stamp travels inside provenance, so it reaches every place
	// provenance already reaches. The allow-list is what makes an import
	// keep it: normaliseProvenance rebuilds the object and would otherwise
	// drop every field it does not name.
	const AI_STAMP_KEYS = Object.freeze(['model', 'service', 'generatedAt', 'feature', 'promptVersion', 'contextFingerprint', 'style', 'mode', 'prompt']);
	const PASS_TEXT = Object.freeze({
		'q-p1-alttext-exists': 'Every image checked carried a text alternative that served its purpose.',
		'q-p1-alttext-infographic': 'The complex images checked were accompanied by full text equivalents.',
		'q-p1-color-only': 'No information on the pages tested was carried by colour alone.',
		'q-p1-text-contrast': 'The text sampled on the pages tested met the minimum contrast ratio for its size.',
		'q-p1-non-text-contrast': 'The control boundaries, state indicators and meaningful graphics measured met the minimum contrast ratio.',
		'q-p1-sensory-instructions': 'Instructions on the pages tested worked without relying on shape, size, colour, sound or position.',
		'q-p1-images-of-text': 'The pages tested delivered their text as real text rather than as images.',
		'q-p1-page-title': 'Each page tested had a title of its own that described its purpose.',
		'q-p1-links-meaningful': 'The links checked described their destinations in their own words.',
		'q-p1-links-underlined': 'The links checked were underlined without needing hover or focus.',
		'q-p1-links-new-tab': 'No link checked opened a new tab or window unannounced.',
		'q-p2-keyboard-access': 'Every control checked could be reached and operated with the keyboard by itself.',
		'q-p2-keyboard-trap': 'Focus could always be moved away from the components tested; no trap was found.',
		'q-p2-focus-order': 'Focus moved through the pages tested in an order that preserved their meaning.',
		'q-p2-focus-visible': 'The element holding keyboard focus stayed visibly indicated across the pages tested.',
		'q-p2-skip-link': 'The pages tested offered a way past the repeated navigation to the main content.',
		'q-p2-focus-not-obscured': 'The control holding keyboard focus stayed at least partly visible throughout the pages tested.',
		'q-p2-context-on-focus': 'No control on the pages tested changed context merely because it received focus.',
		'q-p2-char-key-shortcuts': 'No single-character keyboard shortcut on the pages tested was left without an off switch or a remapping option.',
		'q-p2-tooltips': 'The tooltips checked appeared on keyboard focus as well as hover and could be dismissed.',
		'q-p2-moving-content': 'The moving content checked offered a way to pause, stop or hide it.',
		'q-p2-flashing': 'Nothing on the pages tested flashed more than three times in any one second.',
		'q-p2-visible-labels': 'The fields checked carried visible labels, with their format and requirements given in text.',
		'q-p2-error-identification': 'The input errors triggered were named and described in text.',
		'q-p2-error-location': 'The error messages checked pointed to the fields at fault.',
		'q-p2-error-suggestions': 'Where a correction was known, the error messages checked suggested it.',
		'q-p2-error-presentation': 'The errors checked were shown within the page rather than through interrupting pop-ups.',
		'q-p2-error-contrast': 'The error messages checked met the required contrast ratio.',
		'q-p2-status-messages': 'The status messages triggered were announced without focus being moved to them.',
		'q-p2-context-on-input': 'No field on the pages tested changed context by itself when its value changed.',
		'q-p2-error-prevention': 'The committing submissions tested could be reversed, checked or confirmed before they took effect.',
		'q-p2-redundant-entry': 'The processes tested did not ask for the same information twice without need.',
		'q-p2-input-purpose': 'The personal-detail fields checked declared their purpose and accepted browser autofill.',
		'q-p2-auth': 'Signing in on the flows tested required no memory or puzzle test without an alternative route.',
		'q-p2-time-limits': 'The time limits encountered could be switched off, lengthened or extended.',
		'q-p2-drag': 'Everything tested that works by dragging could also be operated with a single pointer.',
		'q-p2-pointer-gestures': 'Everything tested that works by a multi-point or path-based gesture could also be operated with a single tap or click.',
		'q-p2-pointer-cancellation': 'The pointer actions tested could be abandoned before they took effect.',
		'q-p2-target-size': 'The pointer targets measured met the minimum size, or were spaced far enough apart to stand in for it.',
		'q-p3-resize-200': 'The pages tested stayed complete and usable with the text enlarged to 200%.',
		'q-p3-text-spacing': 'The content tested survived the WCAG text-spacing values with nothing clipped, overlapped or lost.',
		'q-p3-magnification-level': 'The pages tested remained complete and usable at 400% browser zoom.',
		'q-p3-os-magnifier': 'The pages tested stayed workable under the operating system magnifier at the levels used.',
		'q-p3-reflow': 'The content tested re-arranged into a single column without two-directional scrolling.',
		'q-p3-ios-zoom': 'The pages tested could be enlarged with pinch-to-zoom and the iOS Zoom feature.',
		'q-p3-android-zoom': 'The pages tested could be enlarged with pinch-to-zoom and Android Magnification.',
		'q-p3-tts-ios': 'VoiceOver announced the content tested in an order that made sense.',
		'q-p3-tts-android': 'TalkBack announced the content tested in an order that made sense.',
		'q-p3-orientation-ios': 'The pages tested worked in both portrait and landscape on iOS.',
		'q-p3-orientation-android': 'The pages tested worked in both portrait and landscape on Android.',
		'q-p3-motion-actuation': 'The motion-operated features tested had on-screen equivalents and an off switch.',
		'q-p4-jaws-read-all': 'The screen reader spoke the whole of the content tested with nothing missing.',
		'q-p4-jaws-logical-order': 'The screen reader delivered the content tested in an order that made sense of it.',
		'q-p4-jaws-recognise-elements': 'The screen reader announced the controls tested with their proper roles and names.',
		'q-p4-jaws-tooltips': 'The tooltips tested were spoken by the screen reader when they appeared.',
		'q-p4-jaws-headings': 'The screen reader headings list gave a complete, properly nested outline of the pages tested.',
		'q-p4-jaws-links': 'The screen reader links list presented the links tested under names that stood on their own.',
		'q-p4-heading-markup': 'The visual headings on the pages tested were marked up as headings at levels matching the page.',
		'q-p4-list-markup': 'The lists on the pages tested were built as list markup.',
		'q-p4-table-headers': 'The data tables checked had header cells tied to the rows and columns they head.',
		'q-p4-landmarks': 'Landmark regions marked out the main areas of the pages tested, with the content inside them.',
		'q-p4-label-in-name': 'The accessible name of each control checked contained the words shown on it.',
		'q-p4-name-role-value': 'Each control checked exposed its name, role and current state, and reported changes of state as they happened.',
		'q-p4-descriptive-headings-labels': 'The headings and field labels checked described the topic or purpose of what they introduced.',
		'q-p4-dragon-navigation': 'The pages tested could be navigated end to end by voice with Dragon.',
		'q-p4-dragon-activate-links': 'The links tested responded when named aloud with Dragon.',
		'q-p4-dragon-dictation': 'Dragon dictation worked in the text fields tested without the pages interfering.',
		'q-p5-captions': 'The pre-recorded video checked carried accurate captions in time with the speech.',
		'q-p5-captions-live': 'The live audio and video checked carried captions as it played.',
		'q-p5-audio-description': 'Audio description covered what the videos checked showed but did not say.',
		'q-p5-transcript': 'A transcript was published alongside each audio and video item that needed one.',
		'q-p5-audio-control': 'No sound on the pages tested started by itself without a way to pause, stop or turn it down.',
		'q-p5-pdf-accessible': 'The documents checked had selectable text and a tagged structure for assistive technology.',
		'q-p5-doc-title': 'The documents checked carried a title of their own, shown in place of the file name.',
		'q-p5-doc-language': 'The documents checked declared their language in their properties.',
		'q-p5-doc-structure': 'The documents checked carried a tagged structure with a reading order matching the page.',
		'q-p5-doc-tables': 'The tables inside the documents checked had their header rows and columns tagged as headers.',
		'q-p5-doc-form-fields': 'The fillable fields inside the documents checked announced a name, a role and their current value.',
		'q-p5-help-section': 'A route to help sat in the same place on every page tested.',
		'q-p5-accessibility-statement': 'An accessibility statement was linked from the pages tested.',
		'q-p5-statement-up-to-date': 'The accessibility statement rested on real testing and showed a review date inside the last 12 months.',
		'q-p5-multiple-ways': 'At least two routes existed to reach the pages tested.',
		'q-p5-consistent-navigation': 'The repeated elements kept the same relative order across the pages tested.',
		'q-p5-consistent-identification': 'The same functions carried the same names and presentation across the pages tested.',
		'q-p5-page-language': 'Each page tested declared its main language in its markup.',
		'q-p5-language-parts': 'Passages in another language on the pages tested were marked with their own language.',
	});
	const FALLBACK = Object.freeze({
		pass: 'The auditor recorded this check as passing for the pages tested.',
		fail: 'The auditor recorded this check as not passing; no observed behaviour was added.',
		na: 'The auditor recorded this check as not applicable; no reason was added.',
	});

	function generatedText(questionId, answer, failOn, note) {
		const evidence = String(note || '').trim();
		if (answer === 'na') return evidence || FALLBACK.na;
		if (answer === failOn) return evidence || FALLBACK.fail;
		if (answer === 'yes' || answer === 'no') return PASS_TEXT[questionId] || FALLBACK.pass;
		return '';
	}

	function aiStamp(value) {
		if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
		const stamp = {};
		AI_STAMP_KEYS.forEach(key => {
			const held = value[key];
			if (key === 'promptVersion') {
				if (Number.isInteger(held) && held > 0) stamp[key] = held;
				return;
			}
			if (typeof held === 'string' && held.trim() !== '') stamp[key] = held;
		});
		return Object.keys(stamp).length ? stamp : null;
	}

	function provenance(source, upstreamSource, extra) {
		const safeSource = VALID_SOURCES.includes(source) ? source : 'generated';
		const value = {
			source: safeSource,
			contentVersion: CONTENT_VERSION,
			templateVersion: TEMPLATE_VERSION,
		};
		if (upstreamSource && VALID_SOURCES.includes(upstreamSource)) value.upstreamSource = upstreamSource;
		const ai = aiStamp(extra && extra.ai);
		if (ai) value.ai = ai;
		return value;
	}

	function normaliseProvenance(value, fallbackSource) {
		const input = value && typeof value === 'object' ? value : {};
		const source = VALID_SOURCES.includes(input.source) ? input.source : fallbackSource;
		const normalised = provenance(source || 'imported', input.upstreamSource, { ai: input.ai });
		if (Number.isInteger(input.contentVersion) && input.contentVersion > 0) normalised.contentVersion = input.contentVersion;
		if (Number.isInteger(input.templateVersion) && input.templateVersion > 0) normalised.templateVersion = input.templateVersion;
		return normalised;
	}

	// Untouched AI wording: the standing property the visible flag renders
	// and the advisory readiness issue counts.
	function isUnreviewedAi(value) {
		return Boolean(value && typeof value === 'object' && value.source === 'ai');
	}

	/* ---- deterministic house-style checks ----
	   The mechanically checkable subset of the report house style, run on the
	   machine before any wording is offered to an AI proofread: em dashes,
	   contractions of "do not"/"cannot" and their kin, "a11y", Latin
	   abbreviations, a short list of confidently American spellings, and
	   sentences over 25 words. A string with a finding here is settled locally
	   and never travels; only wording that passes is worth a model's opinion. */

	const HOUSE_CONTRACTIONS = Object.freeze({
		"don't": 'do not', "can't": 'cannot', "won't": 'will not',
		"isn't": 'is not', "aren't": 'are not', "wasn't": 'was not',
		"weren't": 'were not', "doesn't": 'does not', "didn't": 'did not',
		"couldn't": 'could not', "shouldn't": 'should not', "wouldn't": 'would not',
		"hasn't": 'has not', "haven't": 'have not', "hadn't": 'had not',
	});

	const HOUSE_LATINISMS = Object.freeze({
		'e.g.': 'for example', 'i.e.': 'that is', 'etc.': 'and so on',
		'et al.': 'and others', 'vs.': 'against', 'n.b.': 'note',
	});

	const HOUSE_SPELLINGS = Object.freeze({
		color: 'colour', colors: 'colours', behavior: 'behaviour',
		behaviors: 'behaviours', organization: 'organisation',
		organizations: 'organisations', analyze: 'analyse', analyzed: 'analysed',
		customize: 'customise', customized: 'customised', gray: 'grey',
		favorite: 'favourite', fulfill: 'fulfil', canceled: 'cancelled',
		labeled: 'labelled',
	});

	const HOUSE_SENTENCE_WORD_LIMIT = 25;

	function matchCase(replacement, sample) {
		if (/^[A-Z]/.test(sample)) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
		return replacement;
	}

	/* Every mechanical violation in one string, each quoting the exact
	   offending substring so a correction can be applied in place. A length
	   finding quotes the sentence and suggests nothing: shortening a sentence
	   is the auditor's judgement, not a substitution. */
	function houseStyleIssues(text) {
		const value = String(text === undefined || text === null ? '' : text);
		const issues = [];
		const push = (kind, offending, suggested) => {
			if (offending && !issues.some(issue => issue.kind === kind && issue.offending_text === offending)) {
				issues.push({ kind, offending_text: offending, suggested_text: suggested || '' });
			}
		};
		// The matched span takes its surrounding spaces with it, so the
		// replacement always lands as one spaced en dash.
		(value.match(/[ \t]*—[ \t]*/g) || []).forEach(hit => push('dash', hit, ' – '));
		(value.match(/\ba11y\b/gi) || []).forEach(hit => push('abbreviation', hit, matchCase('accessibility', hit)));
		Object.keys(HOUSE_CONTRACTIONS).forEach(from => {
			const pattern = new RegExp(`\\b${from.replace("'", "['’]")}\\b`, 'gi');
			(value.match(pattern) || []).forEach(hit => push('contraction', hit, matchCase(HOUSE_CONTRACTIONS[from], hit)));
		});
		Object.keys(HOUSE_LATINISMS).forEach(from => {
			const pattern = new RegExp(`\\b${from.replace(/\./g, '\\.')}(?![A-Za-z0-9_])`, 'gi');
			(value.match(pattern) || []).forEach(hit => push('latin', hit, matchCase(HOUSE_LATINISMS[from], hit)));
		});
		Object.keys(HOUSE_SPELLINGS).forEach(from => {
			const pattern = new RegExp(`\\b${from}\\b`, 'gi');
			(value.match(pattern) || []).forEach(hit => push('spelling', hit, matchCase(HOUSE_SPELLINGS[from], hit)));
		});
		value.split(/(?<=[.!?])\s+/).forEach(sentence => {
			const trimmed = sentence.trim();
			if (!trimmed) return;
			if (trimmed.split(/\s+/).length > HOUSE_SENTENCE_WORD_LIMIT) push('length', trimmed, '');
		});
		return issues;
	}

	return Object.freeze({
		CONTENT_VERSION,
		TEMPLATE_VERSION,
		VALID_SOURCES,
		AI_STAMP_KEYS,
		classifiedQuestionIds: Object.freeze(Object.keys(PASS_TEXT)),
		generatedText,
		passText: questionId => PASS_TEXT[questionId] || FALLBACK.pass,
		provenance,
		normaliseProvenance,
		isUnreviewedAi,
		houseStyleIssues,
	});
}));
