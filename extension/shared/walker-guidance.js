/* Auditpad Scanner – cursor-aware walker guidance. While the auditor walks the detected
   instances of the current check's element types, the card's guidance line
   says what to look at on THIS element for THIS check. Every line is
   authored copy selected by context — template selection, never language
   generation; drafting stays out of the card.

   Keys are (question id × walker type id) pairs from the shared bank's
   element ties plus ScannerGuided's walker-only kinds; the smoke validates
   every key against the live ties so the table can never drift from the
   bank. Copy rules: imperative, one sentence, under 25
   words, British English. When no authored line exists the card falls back
   to the check's own tip (guidanceFor below). Pure logic — loadable in the
   worker (global `ScannerWalkerGuidance`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerWalkerGuidance = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const WALKER_GUIDANCE = {
		'q-p1-alttext-exists': {
			'images': 'Check this image: does its alt text say what the image means, or, if it is decorative, is it hidden with an empty alt?',
			'icons': 'Check this icon-only control: does it carry a name that says what it does?',
		},
		'q-p1-alttext-infographic': {
			'images': 'Check this image: if it carries data or detail, look for a full text alternative nearby.',
			'complex-images': 'Check this chart or infographic: is there a full text alternative, not just a short alt?',
		},
		'q-p1-color-only': {
			'forms': 'Check this form: is anything signalled by colour alone, such as required fields flagged only by turning red?',
			'complex-images': 'Check this chart or infographic: could you read its meaning without colour, from labels or patterns?',
		},
		'q-p1-links-meaningful': {
			'links': 'Check this link: would its text make sense on its own, out of context?',
		},
		'q-p1-links-new-tab': {
			'links': 'Activate this link: if it opens a new tab or window, does it warn you first?',
		},
		'q-p2-keyboard-access': {
			'custom': 'Tab to this custom control: can you reach it and operate it with Enter or Space?',
		},
		'q-p2-focus-visible': {
			'custom': 'Tab to this custom control: is the focus indicator clearly visible on it?',
		},
		'q-p2-tooltips': {
			'tooltips': 'Tab to this control: does its tooltip show on focus, close on Escape, stay hoverable and stay until dismissed?',
		},
		'q-p2-moving-content': {
			'carousels': 'Watch this carousel: if it moves by itself for more than five seconds, can you pause, stop or hide it?',
			'animation': 'Watch this animation: can you pause, stop or hide it if it lasts over five seconds?',
		},
		'q-p2-error-identification': {
			'forms': 'Submit this form empty, then with invalid data: is each error named and described?',
			'search': 'Submit this search or text box with bad input: is the error clearly described?',
		},
		'q-p2-error-location': {
			'forms': 'Trigger an error in this form: does the message point at the field that failed?',
		},
		'q-p2-error-suggestions': {
			'forms': 'Trigger a format error in this form: does the message suggest a valid example?',
		},
		'q-p2-error-presentation': {
			'forms': 'Trigger an error in this form: does it appear on the page, not as an interrupting pop-up?',
		},
		'q-p2-error-contrast': {
			'forms': 'Trigger an error in this form: does the message reach at least 4.5:1 contrast, or 3:1 for large text and icons?',
		},
		'q-p2-redundant-entry': {
			'forms': 'Work through this form: does it ask again for anything already entered earlier?',
		},
		'q-p2-drag': {
			'drag': 'Try this draggable control: can the same action be done with single taps or clicks, without dragging?',
		},
		'q-p3-reflow': {
			'tables': 'Zoom to 400% at this table: does everything else reflow, with scrolling confined to the table?',
		},
		'q-p4-jaws-read-all': {
			'tables': 'Read this table with the screen reader: is every cell read, together with its headers?',
		},
		'q-p4-jaws-logical-order': {
			'tables': 'Read this table with the screen reader: do the rows and headers come in an order that makes sense?',
		},
		'q-p4-jaws-recognise-elements': {
			'icons': 'Focus this icon-only control with the screen reader: is a meaningful name and role announced?',
			'search': 'Focus this search box with the screen reader: is it announced as an edit or search field, with a name?',
			'custom': 'Focus this custom control with the screen reader: are its role, name and state announced?',
		},
		'q-p4-name-role-value': {
			'custom': 'Inspect this custom control in the accessibility inspector: do its name, role and state match what it shows and does?',
		},
		'q-p4-jaws-tooltips': {
			'tooltips': 'Focus this control with the screen reader running: is the tooltip text announced?',
		},
		'q-p5-captions': {
			'video': 'Play this video: are the captions accurate and synchronised with the speech?',
		},
		'q-p5-audio-description': {
			'video': 'Play this video: is the important visual information described in the audio?',
		},
		'q-p5-transcript': {
			'video': 'Check this video: is a full transcript available nearby or linked?',
			'audio': 'Check this audio: is a full transcript available nearby or linked?',
		},
		'q-p5-pdf-accessible': {
			'documents': 'Open this document link: check the document itself for headings, alt text and reading order.',
		},
	};

	// The authored line for a (check × element type) pair, or null.
	function guidanceLine(questionId, typeId) {
		const byType = WALKER_GUIDANCE[questionId];
		return (byType && byType[typeId]) || null;
	}

	// The first sentence of a tip, for the fallback guidance line — tips can
	// run to several sentences and the card line stays short.
	function firstSentence(text) {
		const trimmed = String(text || '').trim();
		if (!trimmed) return '';
		const match = trimmed.match(/^[^.!?]*[.!?]/);
		return match ? match[0].trim() : trimmed;
	}

	/* guidanceFor(questionId, typeId, tip) → { line, more }: the card's
	   one-sentence guidance line and the fuller text behind its More
	   disclosure. Authored (check × type) copy wins; otherwise the check's
	   own tip provides the line (first sentence) and the disclosure. */
	function guidanceFor(questionId, typeId, tip) {
		const tipText = String(tip || '').trim();
		const authored = guidanceLine(questionId, typeId);
		if (authored) return { line: authored, more: tipText };
		const line = firstSentence(tipText);
		return { line, more: tipText && tipText !== line ? tipText : '' };
	}

	// ---- Note hints ----
	// Dismissible helper text above the card's failing-strip wording field, composed
	// from what the Scanner already knows: the page, and the element type
	// under the cursor. Template composition over structured facts — a fixed,
	// auditor-reviewable English template per element type with slot fills,
	// NEVER generated text and never pre-filled into the wording itself: the
	// hint prompts; the auditor writes (the deferred-AI boundary stands).

	const NOTE_HINTS = {
		'images': 'if the problem is in an image, say which image and what someone who cannot see it would miss.',
		'complex-images': 'say which chart or infographic falls short and what its text alternative leaves out.',
		'icons': 'name the icon-only control and what it should be called.',
		'video': 'say which video and what is missing – captions, description or transcript.',
		'audio': 'say which audio clip and where its transcript should be.',
		'forms': 'name the form and field, what you did, and what the error handling did wrong.',
		'search': 'name the search or text box and what went wrong when you used it.',
		'tables': 'say which table is affected and what happens to it.',
		'tooltips': 'name the control whose tooltip misbehaves, and how.',
		'carousels': 'say which carousel it is and what cannot be paused, stopped or hidden.',
		'animation': 'say what moves, for how long, and which control is missing.',
		'custom': 'name the custom control and what it fails to do – reach, operate or announce.',
		'drag': 'name the drag control and what single-pointer alternative is missing.',
		'documents': 'name the document and what makes it inaccessible.',
		'links': 'quote the link text and say where it leads.',
	};

	const NOTE_HINT_GENERIC = 'say where the problem is, what happens, and what a user would need instead.';

	/* noteHint(facts) → one deterministic sentence for the wording field's
	   dismissible hint, or '' with no facts at all. `facts` may carry:
	   - pageTitle: the page the failure is being recorded on
	   - typeId: the element type under the walker cursor
	   - typePhrase: the authored prose phrase for that type (from
	     ScannerGuided.elementPhrase — a raw bank label with slashes and
	     capitals must never reach this sentence)
	   - typeIsMass: true when the phrase is a mass noun and takes a
	     singular verb ("where video was detected") */
	function noteHint(facts) {
		const f = facts || {};
		const pageTitle = String(f.pageTitle || '').trim();
		const typeId = String(f.typeId || '');
		const typePhrase = String(f.typePhrase || '').trim();
		const advice = NOTE_HINTS[typeId] || NOTE_HINT_GENERIC;
		const verb = f.typeIsMass ? 'was' : 'were';
		const where = typePhrase && NOTE_HINTS[typeId] ? `, where ${typePhrase} ${verb} detected` : '';
		if (pageTitle) return `Failing on ${pageTitle}${where} – ${advice}`;
		return `For this failure, ${advice}`;
	}

	return { WALKER_GUIDANCE, guidanceLine, firstSentence, guidanceFor, NOTE_HINTS, noteHint };
}));
