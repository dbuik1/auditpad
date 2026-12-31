/* Auditpad Scanner — on-page heads-up card. A top-right overlay showing the current guided check, progress,
   answer buttons and shortcut hints, so the walkthrough works with the side
   panel closed. Deliberately dumb: the service worker computes the payload
   from the ONE stored guided state and pushes card:show/card:update; the
   card renders it and sends verbs back — never a second state machine.

   Constraints that bind:
   - Closed shadow DOM, self-contained styles — page CSS cannot restyle it,
     and closed mode keeps page scripts out. Its colours follow the panel's
     stored theme (system, light or dark), resolved here.
   - NEVER in the page's tab order: every control is tabindex="-1". A
     rebindable command (guided-focus-card) moves focus in; arrow keys move
     between buttons; Escape returns focus to where it was in the page.
   - Registered as the tab-stop recorder's own-node (content/helpers.js) and
     excluded from scans (content-script.js axe exclude) and captures (the
     worker conceals it around captureVisibleTab).
   - Corner-dodges the element under test: if page focus lands under the
     card, it flips to the opposite corner.
   - Fully suppressed in AT-safe mode (the worker never shows it, and the
     card also watches the flag itself and removes its DOM); in ordinary
     stages it is exposed to assistive technology normally — hiding it would
     fail the tool's own bar.

   Check steps carry a cursor-aware
   guidance line (with a More disclosure for the fuller tip), an instance
   strip walked with card keys (by default E next, Shift+E previous, T
   element type, F keyboard focus), and — after a failing answer — a detail strip
   with the check's report-wording field, capture buttons and a this-page tag. Card keys fire
   only while the card has focus, cost nothing from Chrome's command budget,
   and are stopped at the shadow boundary so they can never reach the page's
   own key listeners. Every card key is the auditor's to change in
   Settings › Keyboard: the worker puts the live ones on the payload
   (`cardKeys`), and the card acts on, names and shows only those. On check
   steps the answer buttons say Yes / No / N/A — the auditor answers the
   question asked, exactly as in the panel, and the answer keys (1/2/3 by
   default) match the buttons beside them.
   Counts are what the Scanner DETECTED — the strip says there may be more.

   Card v3 shapes the same surface: the header is one row and doubles as the
   pointer drag handle. Shrink card collapses the card to a pill in the same
   corner. Turning the card off removes it from the page. One filled action per state (the step's
   advance, or Save wording after a failing answer — never an answer button); the
   undo sits beside the outcome line rather than on a row of its own; the
   this-page tag reports its state through aria-pressed; the next-sample-page
   control waits until the check has come to rest; and the way into the card is
   named on both styles until the card holds focus.

   Minimal presentation is the default:
   one stage-scoped progress line, the question, the answer buttons, one
   Show-next-element control (E — rolls through every detected instance of
   every type; the worker announces only the swept-everything cue, never
   the per-move position) and the safety copy (quick N/A, manual-check prompts,
   follow-up questions, the failing detail strip).
   Step numbers, walkthrough-wide progress, guidance and counts belong to the
   Full style
   (panelSettings.cardStyle). Keys without a visible control in the current
   style are inert (Dragon rule). Shortcut hint lines are settings-gated
   (panelSettings.cardShortcutHints, default on): non-compact cards show
   visible key chips on buttons and omit the duplicate Card keys prose line,
   while compact cards hide key chips and render the Card keys line (Full also
   keeps its global-command line); turning the setting off removes hint lines
   in both styles.

   Live-region rule: the card keeps ONE persistent status
   region, created with the host and never rebuilt — every spoken outcome
   arrives from the worker through card:announce (which gates on quiet
   mode), so an update can never destroy the node mid-announcement. The
   rebuilt body carries no live semantics of its own. */
(function () {
	'use strict';
	/* global ScannerContent, ScannerPalette, ScannerKeyboard */
	const contentText = (key, params) => ScannerContent.text(key, params);
	if (window.__a11yScannerCardLoaded) return;
	window.__a11yScannerCardLoaded = true;

	const HOST_ID = '__a11y-scanner-card';
	const NOTICE_ID = '__a11y-scanner-card-notice';
	// Marks the top-level nodes of the card's shadow tree. The display tool's rules reach into shadow trees, where the host's id excludes nothing, so they skip nodes carrying it.
	const OWN_MARKER_ATTRIBUTE = 'data-a11y-scanner-own';
	const WALKER_OUTLINE_ID = '__a11y-scanner-walker-outline';
	const Z_INDEX = '2147483646';

	// An extension reload or update orphans the previous injection's DOM —
	// its isolated world (and load guard) dies, but its host node and dead
	// buttons persist. Remove any leftover card so the page can never show
	// two stacked cards (the overlay's removeOverlay follows the same rule).
	const staleHost = document.getElementById(HOST_ID);
	if (staleHost) staleHost.remove();

	let host = null;
	let shadow = null;
	let cardEl = null;      // persistent shell (section.card)
	let bodyEl = null;      // rebuilt on every payload
	let statusRowEl = null; // persistent outcome row: the live region and its undo
	let statusEl = null;    // persistent live region — never rebuilt
	let undoEl = null;      // persistent undo beside the live region
	let payload = null;
	let cardVisible = false;
	let lastPageFocus = null;
	let wordingDraft = null;
	let turnOffPending = false;

	// The card can be moved so it stops
	// blocking page controls a mouse user needs. The Move card button cycles
	// through the four corners; the corner choice is card-local per page visit
	// (not persisted — a new page starts top-right). Corner-dodging (below)
	// flips vertically off the CHOSEN corner and returns, so it never fights
	// the user's choice. At 320 px the card is 288 px wide with 16 px margins,
	// so it stays fully on-screen at every corner.
	const CORNERS = [
		{ vertical: 'top', horizontal: 'right', label: 'top right' },
		{ vertical: 'bottom', horizontal: 'right', label: 'bottom right' },
		{ vertical: 'bottom', horizontal: 'left', label: 'bottom left' },
		{ vertical: 'top', horizontal: 'left', label: 'top left' },
	];
	let cornerIndex = 0;   // the auditor's chosen corner
	let dodged = false;    // a temporary vertical flip off the chosen corner
	// The card can also be placed
	// anywhere – a pointer drag on the header strip, or arrow keys while the
	// Move button has focus, set an explicit top/left that overrides the
	// corner until the next corner cycle resets it. Position stays
	// per-page-visit only (never persisted).
	let customPosition = null;    // { top, left } in px, or null for corner mode
	let moveKeyAnnounced = false; // first-arrow announcement, once per focus visit
	let drag = null;              // active drag: { startX, startY, baseTop, baseLeft, moved }
	let concealDepth = 0;
	// jsdom and older engines lack PointerEvent – fall back to mouse events.
	const usePointerEvents = typeof window.PointerEvent === 'function';
	// Render ordering: the worker stamps a monotonically increasing seq on
	// card:show/card:update at the moment each render is triggered. Payload
	// composition in the worker is async, so a later-triggered render can
	// arrive first — a message whose seq is not newer than the last applied
	// one is stale and must be dropped, never rendered over fresher state.
	let lastRenderSeq = 0;
	// The guidance More disclosure survives rebuilds on the same check and
	// closes when the walkthrough moves on.
	let guidanceOpen = false;
	let guidanceQuestionId = '';
	// The wording hint's dismissal is per check too.
	let noteHintDismissed = false;
	// The suggested manual checks are worked through on the card one item at
	// a time, and each item one element at a time. The indexes, the guidance
	// disclosure and the decided list are card-local presentation state,
	// reset when the walkthrough moves to another check. A resolved item
	// leaves the payload's list, so the same index then names the next item,
	// wrapping to the first.
	let manualCheckIndex = 0;
	let manualGuidanceOpen = false;
	let manualOccurrenceIndex = 0;
	let manualItemId = '';
	let manualDecidedOpen = false;
	// The check just kept as a reminder or confirmed, whose one-line note
	// field opens above the next item, and the note typed into it.
	let manualNoteItemId = '';
	let manualNoteDraft = null;
	// The failing strip's capture choice
	// is revealed in place, per check. An answered check rests until
	// the auditor asks to change it. Both are card-local presentation state,
	// reset when the walkthrough moves to another check.
	let captureChoiceOpen = false;
	let changeAnswerOpen = false;
	// The combination-not-tested form and the typed drafts of it and of the
	// reason field. Card-local and per check, so a rebuild while typing keeps
	// every value; `pendingCombinationKey` closes the form once the saved
	// combination arrives on the payload, and a refused save leaves it open.
	let combinationFormOpen = false;
	let combinationDraft = null;
	let pendingCombinationKey = '';
	let reasonDraft = null;
	// The question whose reason strip the last render drew, so the render
	// that first opens it can put the keyboard in the reason field.
	let reasonStripQuestionId = '';
	// Recording for another check: whether its form is open, the auditor's
	// draft in it, and the worker's last reading of the checks to choose
	// from. Card-local and per check, like the combination form; the worker
	// holds any screenshot taken in it. `recordViewSeq` drops a reading that
	// a newer request has overtaken.
	let recordOpen = false;
	let recordDraft = null; // { fromQuestionId, query, targetId, prefilledFor, answer, wording, tagPage, shot, error }
	let recordView = null;
	let recordViewSeq = 0;
	// A control to focus after the next rebuild, by its verb or role, when a
	// card-local action moved the auditor on (opening or closing the form).
	let focusAfterRender = '';
	// Collapse is worker-held state that arrives on the payload. The override
	// is the optimistic half: pressing Hide or Show checks changes the card at
	// once, and the next payload settles it.
	let collapsedOverride = null;
	// A very short or narrow window (a laptop screen at 400% zoom is 320 by
	// 200 CSS px, and phone-width viewports are 480 px and below) cannot show
	// a corner card without clipping its answers below the fold or covering
	// most of the page. There the card rests as one full-width bar on the
	// bottom or top edge, and opening it fills the window with the header
	// pinned and the check scrolling beneath. The open state and the edge are
	// card-local, and neither touches the worker's Hide state, which still
	// governs the corner card.
	const COMPACT_QUERY = '(max-height: 360px), (max-width: 480px)';
	const compactQuery = typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_QUERY) : null;
	let compactOpen = false;
	let compactVertical = 'bottom';
	// One-shot motion flags: a strip animates when it APPEARS, never on the
	// rebuilds that follow. Each is consumed by the render that draws it.
	let revealCapture = false;
	let revealDetail = false;
	let revealPill = false;
	let lastFailing = false;
	let lastCollapsed = false;

	// Text floor: 16px — the card is the primary surface while the panel is
	// closed, and its smallest text documents the shortcuts (the project's
	// own font-size bar; see the accessibility-hardening rules).
	//
	// Palette and theme: the card follows the panel's stored theme
	// preference. The worker puts the raw preference ('system' | 'light' |
	// 'dark') on the payload; 'system' is resolved HERE, with the card's own
	// matchMedia, because the worker has no window to ask. Each resolved
	// theme is one complete named set in shared/palette.js (cardDark /
	// cardLight, the card's own colours rather than the panel's tokens), so the
	// stylesheet is built from a set rather than from individually themed
	// values. The card keeps its drop shadow in both themes where the rest of
	// the suite drops shadows: it really does layer over a host page. Its
	// outer boundary takes the set's outerBorder, which in light is the
	// heavier control boundary so the card cannot disappear into a pale page.
	// Colours come from the shared palette, not retyped literals.
	const P = ScannerPalette;
	const CARD_CSS = (set, scheme) => `
		.card {
			font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
			font-size: 16px;
			/* The host inherits the page's weight, which a visitor's own
			   settings can make bold; the card keeps its own. */
			font-weight: normal;
			line-height: 1.4;
			overflow-wrap: anywhere;
			box-sizing: border-box;
			color-scheme: ${scheme};
			background: ${set.bg};
			color: ${set.text};
			border: 1px solid ${set.outerBorder};
			border-radius: 8px;
			box-shadow: 0 8px 24px ${set.shadow};
			padding: 16px;
			max-width: min(340px, calc(100vw - 32px));
			/* A long check (guidance, an instance strip, the failing detail
			   strip) can outgrow a short viewport, and everything past the
			   fold was unreachable — the card is fixed, so the page's own
			   scrollbar never reaches it. It scrolls itself instead, and
			   contains that scroll so reaching its end never scrolls the page
			   under test. */
			max-height: calc(100vh - 32px);
			overflow-y: auto;
			overscroll-behavior: contain;
		}
		/* Description text for assistive technology only — the Move card
		   button's three movement routes, which no visible label has room
		   for. */
		.visually-hidden {
			position: absolute;
			width: 1px;
			height: 1px;
			margin: 0;
			padding: 0;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		/* Sibling spacing inside the card is one column gap, not a stack of
		   per-element bottom margins. The status region below the body keeps a
		   margin instead: it is the persistent live region, so it stays in flow
		   with nothing to collapse or reveal when its text arrives. */
		.body { display: flex; flex-direction: column; gap: 12px; }
		/* The header is one row, and the strip itself is the card's pointer
		   drag handle. Its controls sit at the trailing edge, so the free space
		   beside them is the surface to drag from; the buttons keep their own
		   pointer cursor and their own clicks. */
		.header { display: flex; align-items: center; gap: 8px; cursor: move; }
		.header-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-left: auto; }
		/* Header controls wrap at narrow widths. */
		.header-btn { font-size: 16px; padding: 8px 12px; }
		/* The pill keeps the card's corner and uses less padding. */
		.card.collapsed { padding: 8px; }
		.progress { margin: 0; font-size: 16px; color: ${set.text}; }
		.question { margin: 0; font-size: 16px; font-weight: 600; }
		.guidance {
			margin: 0;
			font-size: 16px;
			line-height: 1.5;
			color: ${set.text};
			background: ${set.surface};
			border: 1px solid ${set.border};
			border-radius: 6px;
			padding: 12px;
		}
		.guidance-more { margin: 0; font-size: 16px; color: ${set.text}; }
		.walker { margin: 0; padding: 12px 0 0; border-top: 1px solid ${set.border}; display: flex; flex-direction: column; gap: 8px; }
		/* A button standing on its own in a column takes its label's width;
		   only the action rows run the card's full width. */
		.body > button,
		.walker > button { align-self: flex-start; }
		.walker-line { margin: 0; font-size: 16px; color: ${set.text}; }
		.next-line { margin: 0; }
		.answered { margin: 0; font-size: 16px; color: ${set.answered}; }
		.answered-value { white-space: nowrap; }
		/* The outcome line and the one action that reverses it share a row: the
		   undo sits beside what it undoes. The status paragraph is the
		   persistent live region and the button is its sibling, never inside
		   it. Each carries its own top margin, so a silent card with nothing to
		   undo takes no space at all. */
		.status-row { display: flex; align-items: flex-start; gap: 8px; }
		.status { margin: 0; font-size: 16px; color: ${set.text}; flex: 1 1 auto; }
		.status:not(:empty) { margin: 12px 0 0; }
		.status-undo { flex: 0 0 auto; }
		.status-undo:not([hidden]) { margin: 12px 0 0; }
		.status-undo[hidden] { display: none; }
		.actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; }
		/* The answer block is a placement anchor only: its children lay out as
		   direct children of the body so the gap between them is unchanged. */
		.answer-host { display: contents; }
		button {
			font: inherit;
			font-size: 16px;
			font-weight: 600;
			border: 1px solid ${set.borderStrong};
			border-radius: 6px;
			background: ${set.surface};
			color: ${set.text};
			/* space-2 vertical keeps the ~41px control height; space-3
			   horizontal is the card's own compact step, so a two-button row
			   still fits its 340px. */
			padding: 8px 12px;
			cursor: pointer;
		}
		button:hover { background: ${set.border}; }
		/* One filled action per step, and a borderless one for the card's
		   inline text actions - the same two button weights the panel uses. */
		button.primary { background: ${set.accentFill}; border-color: ${set.accentFill}; color: ${set.textOnAccent}; }
		button.primary:hover { background: ${set.accentHoverFill}; border-color: ${set.accentHoverFill}; color: ${set.accentHoverText}; }
		button.ghost { background: transparent; border-color: transparent; color: ${set.answered}; }
		button.ghost:hover { background: ${set.surface}; }
		/* The chosen check and answer in the record form carry a check mark
		   and a 2px accent edge, so the choice reads without its colour. The
		   mark is hidden from assistive technology, which reads
		   aria-pressed. */
		#card-record-form button[aria-pressed="true"] {
			border: 2px solid ${set.answered};
		}
		#card-record-form button[aria-pressed="true"]::before {
			content: "✓" / "";
			margin-right: 6px;
		}
		button:focus { outline: 3px solid transparent; outline-offset: 1px; box-shadow: 0 0 0 3px ${set.ring}, 0 0 0 4.5px ${set.ringOutline}; }
		input[type="text"] {
			font: inherit;
			font-size: 16px;
			flex: 1 1 120px;
			min-width: 0;
			background: ${set.surface};
			color: ${set.text};
			border: 1px solid ${set.borderStrong};
			border-radius: 6px;
			padding: 4px 8px;
		}
		input[type="text"]:focus { outline: 3px solid transparent; outline-offset: 1px; box-shadow: 0 0 0 3px ${set.ring}, 0 0 0 4.5px ${set.ringOutline}; }
		textarea {
			font: inherit;
			font-size: 16px;
			line-height: 1.4;
			width: 100%;
			min-width: 0;
			box-sizing: border-box;
			background: ${set.surface};
			color: ${set.text};
			border: 1px solid ${set.borderStrong};
			border-radius: 6px;
			padding: 4px 8px;
			resize: none;
			overflow-y: hidden;
		}
		textarea:focus { outline: 3px solid transparent; outline-offset: 1px; box-shadow: 0 0 0 3px ${set.ring}, 0 0 0 4.5px ${set.ringOutline}; }
		.hint { margin: 0; font-size: 16px; color: ${set.text}; }
		.field-error { margin: 0; font-size: 16px; font-weight: 600; color: ${set.text}; }
		.field-error[hidden] { display: none; }
		select {
			font: inherit;
			font-size: 16px;
			max-width: 100%;
			background: ${set.surface};
			color: ${set.text};
			border: 1px solid ${set.borderStrong};
			border-radius: 6px;
			padding: 4px 8px;
		}
		.check-label { display: flex; gap: 8px; align-items: flex-start; margin: 0; font-size: 16px; color: ${set.text}; }
		input[type="checkbox"] { flex: 0 0 auto; width: 18px; height: 18px; margin: 4px 0 0; }
		select:focus,
		input[type="checkbox"]:focus { outline: 3px solid transparent; outline-offset: 1px; box-shadow: 0 0 0 3px ${set.ring}, 0 0 0 4.5px ${set.ringOutline}; }
		/* The way into the card is worth saying until the auditor is in it: the
		   line stands down while the card holds focus. */
		.card.has-focus .focus-hint { display: none; }
		/* Motion is limited to the parts that appear in place and to the
		   collapse — never the answer row, never the card's position. The
		   reduced-motion block below removes all of it. */
		@keyframes card-reveal {
			from { opacity: 0; transform: translateY(-6px); }
			to { opacity: 1; transform: translateY(0); }
		}
		.reveal { animation: card-reveal 140ms ease-out; }
		${ScannerPalette.keyCapCSS(set)}
		.key-chip { margin-left: 8px; }
		/* A very short or narrow window: the card spans the window's width, as
		   a bar or filling it, so the corner card's width and height caps stand
		   down. Every control keeps a 44px target, and the key chips give their
		   room to the label: aria-keyshortcuts and the compact hint line still
		   name the keys. */
		.card.compact { max-width: none; max-height: none; }
		.card.compact button { min-height: 44px; }
		.card.compact .key-chip { display: none; }
		.card.compact .header { cursor: default; }
		.card.compact-closed { padding: 4px 4px 4px 12px; overflow: visible; }
		.card.compact-closed .header { flex-wrap: wrap; }
		.card.compact-closed .bar-text { min-width: 3rem; }
		.card.compact-open {
			height: 100%;
			padding: 0 0 12px;
			/* Focus needs room for the pinned 44px controls, header padding
			   and divider, and the ring on either side of the scroll area. */
			scroll-padding-block: 60px 6px;
		}
		/* The open card scrolls under its pinned header, so the header keeps
		   the card's own ground and a divider below it. */
		.card.compact-open .header {
			position: sticky;
			top: 0;
			z-index: 1;
			padding: 4px;
			background: ${set.bg};
			border-bottom: 1px solid ${set.border};
		}
		.card.compact-open .body > :not(.header),
		.card.compact-open .answer-host > * { margin-left: 12px; margin-right: 12px; }
		.card.compact-open .status-row { padding: 0 12px; }
		/* The status line stays a live region on the bar but takes no room:
		   the bar is one row. */
		.card.compact-closed .status-row {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		/* The check's name and its count share the header's free width, one
		   line each, so the controls beside them never wrap. */
		.bar-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
		.bar-title { margin: 0; font-size: 16px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.bar-count { color: ${set.text}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.card.compact .bar-toggle { flex: 0 0 auto; white-space: nowrap; }
		.card.compact .move-icon {
			flex: 0 0 auto;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: 44px;
			height: 44px;
			padding: 0;
		}
		.card.compact .answer-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
		@media (max-width: 320px) {
			.card {
				max-width: calc(100vw - 32px);
				padding: 12px;
			}
			/* The narrowest viewport is also the shortest one in practice, so
			   the card's rhythm steps down with its padding. */
			.body { gap: 8px; }
			.guidance { padding: 8px; }
			button {
				max-width: 100%;
				white-space: normal;
			}
		}
		@media (prefers-reduced-motion: reduce) {
			*, *::before, *::after {
				animation: none !important;
				transition: none !important;
				scroll-behavior: auto !important;
			}
		}
		@media (forced-colors: active) {
			.card {
				forced-color-adjust: none;
				background: Canvas;
				color: CanvasText;
				border-color: CanvasText;
				box-shadow: none;
			}
			button,
			button.primary,
			button.ghost,
			.key-chip {
				background: ButtonFace;
				color: ButtonText;
				border-color: ButtonText;
			}
			button:hover,
			button.primary:hover,
			button.ghost:hover {
				background: Highlight;
				color: HighlightText;
				border-color: Highlight;
			}
			input[type="text"],
			textarea,
			select {
				background: Field;
				color: FieldText;
				border-color: CanvasText;
			}
			#card-record-form button[aria-pressed="true"] {
				background: Highlight;
				color: HighlightText;
				border-color: Highlight;
			}
			.guidance {
				background: Canvas;
				border-color: CanvasText;
			}
			button:focus,
			input[type="text"]:focus,
			textarea:focus,
			select:focus,
			input[type="checkbox"]:focus {
				outline: 3px solid Highlight;
				outline-offset: 2px;
				box-shadow: none;
			}
			.answered {
				color: LinkText;
				text-decoration: underline;
			}
			.progress,
			.guidance,
			.guidance-more,
			.walker-line,
			.status,
			.field-error,
			.check-label,
			.hint {
				color: CanvasText;
			}
			.walker {
				border-color: CanvasText;
			}
			.card.compact-open .header {
				background: Canvas;
				border-color: CanvasText;
			}
			.bar-count {
				color: CanvasText;
			}
		}
	`;

	// Theme resolution. The payload carries the stored preference verbatim;
	// 'system' is resolved here against the page's own matchMedia, and
	// re-resolved when that query changes, so a card left showing while the
	// operating system flips does not stay in the old scheme.
	let styleEl = null;
	let appliedScheme = '';
	const darkQuery = typeof window.matchMedia === 'function'
		? window.matchMedia('(prefers-color-scheme: dark)')
		: null;

	function resolvedScheme() {
		const stored = payload && payload.theme;
		if (stored === 'light' || stored === 'dark') return stored;
		return darkQuery && darkQuery.matches ? 'dark' : 'light';
	}

	function applyScheme() {
		if (!styleEl) return;
		const scheme = resolvedScheme();
		if (scheme === appliedScheme) return;
		appliedScheme = scheme;
		styleEl.textContent = CARD_CSS(scheme === 'light' ? P.cardLight : P.cardDark, scheme);
	}

	if (darkQuery && typeof darkQuery.addEventListener === 'function') {
		darkQuery.addEventListener('change', () => applyScheme());
	}

	function isCompact() {
		return !!(compactQuery && compactQuery.matches);
	}

	// Zooming in or out across the threshold reshapes a card already on the
	// page. Leaving the short window closes the bar again, so the next time
	// the window is that short the card starts as the bar.
	if (compactQuery && typeof compactQuery.addEventListener === 'function') {
		compactQuery.addEventListener('change', () => {
			if (!isCompact()) compactOpen = false;
			dodged = false;
			if (payload && host && host.isConnected) render();
		});
	}

	// The card key each button has an equivalent for, exposed to assistive
	// technology on the button itself. Card-focus-scoped — exactly what
	// aria-keyshortcuts is for. The minimal card's Next element is the
	// full card's next-element key.
	const VERB_BINDINGS = {
		'yes': 'yes',
		'no': 'no',
		'na': 'na',
		'untested': 'untested',
		'walker-next': 'walker-next',
		'walker-prev': 'walker-prev',
		'walker-type': 'walker-type',
		'walker-focus': 'walker-focus',
		'walker-advance': 'walker-next',
		'capture-evidence': 'capture-evidence',
		'capture-area': 'capture-area',
		'record-open': 'record-open',
	};

	// The answer buttons, the evidence button and the record-for-another-check
	// button show their key as a small visible chip inside the button. The chip is
	// aria-hidden so the accessible name stays the label alone –
	// aria-keyshortcuts already conveys the binding to assistive
	// technology.
	const KEY_CHIP_VERBS = { yes: true, no: true, na: true, untested: true, 'capture-evidence': true, 'record-open': true };

	// The card's one filled action per state. A step that only moves the
	// walkthrough on carries its advance as the filled button; after a failing
	// answer, saving the wording is the action that carries the walkthrough on, so
	// it takes the fill. The answer row stays three equal choices — the card
	// must never suggest one of them.
	// Saving the reason is the same kind of action after the untested answer,
	// and saving a combination is the one action of its open form. The record
	// form's save is secondary, as it is in the panel: the check the auditor
	// is on keeps its own filled action while the form is open.
	const PRIMARY_VERBS = { 'continue-step': true, 'save-wording': true, 'save-reason': true, 'save-combination': true };

	// Verbs whose weight is deliberately the borderless one: corrections and
	// reversals sit beside the action they change, not level with it. The
	// inline text actions (the More disclosures, Dismiss hint) carry the same
	// weight and set it where they are built.
	const GHOST_VERBS = { undo: true, 'change-answer': true };

	// A card verb whose partner renders in the other state, so a rebuild that
	// swaps one for the other can still put focus back where it was.
	// A scoped or bulk resolve whose button the next item does not offer
	// lands on that item's plain No issue; Undo mark the rest lands on the
	// first restored item's.
	const VERB_PARTNERS = {
		'tag-this-page': 'untag-this-page',
		'untag-this-page': 'tag-this-page',
		'resolve-no-issue-element': 'resolve-no-issue',
		'resolve-no-issue-sample': 'resolve-no-issue',
		'undo-rest': 'resolve-no-issue',
		'resolve-rest': 'undo-rest',
		'save-check-note': 'resolve-no-issue',
	};

	// The page tag reads the same on the check and in the record form.
	const TAG_PAGE_LABEL = 'Tag this page as affected';

	/* Optimistic local status (the Open-panel exception, widened). A worker
	   round trip can be slow on a cold worker, so a pressed control says what
	   it has started straight away; the worker's card:announce then replaces
	   the line with the authoritative outcome. These are the only writes to the
	   live region the card makes for itself. */
	const LOCAL_FEEDBACK = {
		'open-panel': 'Opening the panel…',
		'save-wording': 'Saving the wording…',
		'save-check-note': 'Saving the note…',
		'save-reason': contentText('guided.untested.saving'),
		'save-combination': contentText('guided.combination.saving'),
		'capture-evidence': 'Capturing the page…',
		'capture-area': contentText('guided.capture.areaStarting'),
		'tag-this-page': 'Tagging this page…',
		'untag-this-page': 'Removing the tag…',
		undo: 'Undoing the last action…',
		'shrink-card': 'Card collapsed.',
		'expand-card': 'Card shown.',
		'record-save': 'Saving…',
	};
	// Capturing for another check reads the same as capturing for this one.
	LOCAL_FEEDBACK['record-capture'] = LOCAL_FEEDBACK['capture-evidence'];
	LOCAL_FEEDBACK['record-capture-area'] = LOCAL_FEEDBACK['capture-area'];
	function localFeedback(verb) {
		if (statusEl && LOCAL_FEEDBACK[verb]) statusEl.textContent = LOCAL_FEEDBACK[verb];
	}

	// The global commands the check-step hint line names, in the order it
	// names them, each with the word that says what it does. The answer
	// commands are named in the question's own vocabulary, matching the 1/2/3
	// card keys and the buttons beside them; the command ids keep their
	// historic pass/fail names, which no auditor ever sees. The binding itself
	// is never written here — payload.commandKeys carries whatever the browser
	// reports, including nothing at all for an unbound command.
	const COMMAND_HINTS = [
		['guided-pass', 'yes'],
		['guided-fail', 'no'],
		['guided-next-unanswered', 'next'],
		['guided-capture-evidence', 'evidence'],
	];
	function commandKey(command) {
		const keys = payload && payload.commandKeys;
		const value = keys && typeof keys === 'object' ? keys[command] : '';
		return typeof value === 'string' ? value.trim() : '';
	}

	// Minimal is the default card presentation:
	// the question, the answers, one next-element control and the
	// safety copy — no progress line, no guidance, no counts, no shortcut
	// hints. Full keeps the whole surface.
	function isMinimal() {
		return !payload || payload.style !== 'full';
	}

	function returnPageFocus() {
		if (lastPageFocus?.isConnected && lastPageFocus !== document.body && lastPageFocus !== document.documentElement) {
			lastPageFocus.focus({ preventScroll: true });
			if (document.activeElement === lastPageFocus) return;
		}
		const target = document.querySelector('main, [role="main"]') || document.body;
		if (!target) return;
		const addedTabIndex = !target.hasAttribute('tabindex');
		if (addedTabIndex) target.setAttribute('tabindex', '-1');
		target.focus({ preventScroll: true });
		if (addedTabIndex) target.removeAttribute('tabindex');
	}

	function removeCard(restoreFocus = true) {
		cardVisible = false;
		const heldFocus = host && document.activeElement === host;
		if (host && host.isConnected) host.remove();
		if (heldFocus && restoreFocus) returnPageFocus();
		host = null;
		shadow = null;
		cardEl = null;
		bodyEl = null;
		statusRowEl = null;
		statusEl = null;
		undoEl = null;
		styleEl = null;
		appliedScheme = '';
		collapsedOverride = null;
		focusAfterRender = '';
		drag = null;
		concealDepth = 0;
	}

	function isCheckStep() {
		if (!payload) return false;
		return payload.stepType ? payload.stepType === 'check' : payload.kind === 'check';
	}

	function ensureHost() {
		if (host && host.isConnected) return;
		lastPageFocus = document.activeElement;
		host = document.createElement('div');
		host.id = HOST_ID;
		// Horizontal and vertical edges are both set by positionHost from the
		// chosen corner — only fixed positioning and stacking are set
		// here.
		['position: fixed', `z-index: ${Z_INDEX}`].forEach(rule => {
			const [key, value] = rule.split(':');
			host.style.setProperty(key.trim(), value.trim(), 'important');
		});
		if (concealDepth > 0) host.style.setProperty('display', 'none', 'important');
		positionHost();
		shadow = host.attachShadow({ mode: 'closed' });

		styleEl = document.createElement('style');
		styleEl.setAttribute(OWN_MARKER_ATTRIBUTE, '');
		appliedScheme = '';
		shadow.appendChild(styleEl);
		applyScheme();

		// Persistent shell: the body is rebuilt per payload; the status live
		// region below it is created once and only ever has its text set.
		cardEl = document.createElement('section');
		cardEl.setAttribute(OWN_MARKER_ATTRIBUTE, '');
		cardEl.className = 'card';
		cardEl.setAttribute('aria-label', 'Accessibility audit walkthrough');
		// The card scrolls itself, and Chrome puts a scrollable container into
		// sequential focus navigation — which would make the card a tab stop
		// on the page under test, the one thing it must never be. tabindex="-1"
		// takes it out of the Tab sequence while leaving it scrollable and
		// programmatically focusable.
		cardEl.tabIndex = -1;
		bodyEl = document.createElement('div');
		bodyEl.className = 'body';
		cardEl.appendChild(bodyEl);
		// The outcome row: the live region and the one action that reverses
		// what it reports. The paragraph is created here and never rebuilt —
		// only its text is ever set — and the undo is its SIBLING, so pressing
		// it is not announced as an outcome of its own.
		statusRowEl = document.createElement('div');
		statusRowEl.className = 'status-row';
		statusEl = document.createElement('p');
		statusEl.className = 'status';
		statusEl.setAttribute('role', 'status');
		statusEl.setAttribute('aria-live', 'polite');
		statusRowEl.appendChild(statusEl);
		undoEl = makeVerbButton('undo', 'Undo last answer');
		undoEl.classList.add('status-undo');
		undoEl.hidden = true;
		statusRowEl.appendChild(undoEl);
		cardEl.appendChild(statusRowEl);
		// The Move card button's three movement routes, for assistive
		// technology. On the shell, so a body rebuild cannot take the
		// description out from under the button that points at it.
		const moveDescription = document.createElement('p');
		moveDescription.className = 'visually-hidden';
		moveDescription.id = MOVE_DESCRIPTION_ID;
		moveDescription.textContent = 'Activate to move the card to the next corner. Drag the strip beside these buttons to place the card anywhere. Hold Shift and press an arrow key to move it while this button has focus.';
		cardEl.appendChild(moveDescription);
		shadow.appendChild(cardEl);

		attachCardKeyHandling();
		document.documentElement.appendChild(host);
	}

	// The vertical edge actually used: the chosen corner's edge, flipped while
	// dodging a focused element that would sit under the card.
	function effectiveVertical() {
		const base = CORNERS[cornerIndex].vertical;
		if (!dodged) return base;
		return base === 'top' ? 'bottom' : 'top';
	}

	// Custom-position movement: the drag and arrow routes
	// move in explicit top/left coordinates, clamped so at least 40 px of the
	// card stays inside the viewport on every edge. The size falls back to
	// the card's designed compact footprint when layout has not happened yet.
	const MOVE_KEEP_VISIBLE = 40;
	const MOVE_NUDGE = 24;
	// The gap the card keeps from each viewport edge in corner mode, and the
	// same gap the max-height rule subtracts twice.
	const CARD_EDGE_MARGIN = 16;
	const DRAG_THRESHOLD = 4;
	function cardSize() {
		const rect = cardEl ? cardEl.getBoundingClientRect() : null;
		return {
			width: (rect && rect.width) || 288,
			height: (rect && rect.height) || 180,
		};
	}
	function viewportSize() {
		return {
			width: window.innerWidth || document.documentElement.clientWidth || 1024,
			height: window.innerHeight || document.documentElement.clientHeight || 768,
		};
	}
	function clampCustomPosition(top, left) {
		const size = cardSize();
		const view = viewportSize();
		return {
			top: Math.min(Math.max(top, MOVE_KEEP_VISIBLE - size.height), view.height - MOVE_KEEP_VISIBLE),
			left: Math.min(Math.max(left, MOVE_KEEP_VISIBLE - size.width), view.width - MOVE_KEEP_VISIBLE),
		};
	}

	function positionHost() {
		if (!host) return;
		// The short-window card spans the width: the bar keeps an 8px gap on
		// its edge, the open card a 4px gap all round. A dragged position
		// waits for the corner card to come back.
		if (isCompact()) {
			let vertical = compactVertical;
			if (dodged) vertical = vertical === 'top' ? 'bottom' : 'top';
			const gap = compactOpen ? '4px' : '8px';
			host.style.setProperty('top', compactOpen || vertical === 'top' ? gap : 'auto', 'important');
			host.style.setProperty('bottom', compactOpen || vertical === 'bottom' ? gap : 'auto', 'important');
			host.style.setProperty('left', gap, 'important');
			host.style.setProperty('right', gap, 'important');
			return;
		}
		if (customPosition) {
			// Corner-dodging must keep working over a custom position: flip to
			// the opposite vertical half of the viewport from the card's current
			// position, keep the chosen horizontal placement, and restore the
			// exact position once the focused element is clear again.
			let top = customPosition.top;
			if (dodged) {
				const size = cardSize();
				const view = viewportSize();
				const centre = top + size.height / 2;
				top = centre < view.height / 2 ? Math.max(16, view.height - size.height - 16) : 16;
			}
			host.style.setProperty('top', `${top}px`, 'important');
			host.style.setProperty('left', `${customPosition.left}px`, 'important');
			host.style.setProperty('bottom', 'auto', 'important');
			host.style.setProperty('right', 'auto', 'important');
			return;
		}
		const horizontal = CORNERS[cornerIndex].horizontal;
		const vertical = effectiveVertical();
		host.style.setProperty('top', vertical === 'top' ? '16px' : 'auto', 'important');
		host.style.setProperty('bottom', vertical === 'bottom' ? '16px' : 'auto', 'important');
		host.style.setProperty('left', horizontal === 'left' ? '16px' : 'auto', 'important');
		host.style.setProperty('right', horizontal === 'right' ? '16px' : 'auto', 'important');
	}

	function send(verb, extra) {
		try { chrome.runtime.sendMessage(Object.assign({ type: 'guided:card-verb', verb }, extra || {})).catch(() => { /* worker asleep */ }); }
		catch (err) { /* extension reloading */ }
	}

	// The card's live keys, carried on the payload: the auditor's bindings
	// under the "Single-key shortcuts" switch. A key that is not here rests,
	// and nothing on the card names it. A payload from before the keys
	// travelled reads the defaults under the switch.
	function cardKeys() {
		if (payload && payload.cardKeys && typeof payload.cardKeys === 'object') return payload.cardKeys;
		return ScannerKeyboard.liveBindings('card', { singleKeyShortcuts: !payload || payload.singleKeys !== false });
	}

	// The live key for a card action, or ''.
	function cardKey(id) {
		return cardKeys()[id] || '';
	}

	// A verb whose outcome the card needs back – the record form reads the
	// checks it offers and whether a save landed. Resolves to the worker's
	// response, or null when the worker could not be reached.
	function request(verb, extra) {
		try {
			return chrome.runtime.sendMessage(Object.assign({ type: 'guided:card-verb', verb }, extra || {}))
				.then(response => response || null, () => null);
		} catch (err) {
			return Promise.resolve(null);
		}
	}

	function showCardNotice(text) {
		if (!text) return;
		document.getElementById(NOTICE_ID)?.remove();
		const notice = document.createElement('div');
		notice.id = NOTICE_ID;
		notice.setAttribute(OWN_MARKER_ATTRIBUTE, '');
		notice.style.cssText = `position: fixed !important; inset: auto 16px 16px auto !important; z-index: ${Z_INDEX} !important; pointer-events: none !important;`;
		if (concealDepth > 0) notice.style.setProperty('visibility', 'hidden', 'important');
		const root = notice.attachShadow({ mode: 'closed' });
		const status = document.createElement('div');
		status.setAttribute(OWN_MARKER_ATTRIBUTE, '');
		status.setAttribute('role', 'status');
		status.style.cssText = 'color-scheme: light dark; color: CanvasText; background: Canvas; border: solid 1px CanvasText; border-radius: 8px; padding: 0; font: 16px/1.4 system-ui; max-width: min(20rem, calc(100vw - 58px)); overflow-wrap: anywhere; border-width: 0;';
		root.appendChild(status);
		(document.body || document.documentElement).appendChild(notice);
		// The empty status must reach the accessibility tree before it is filled.
		window.setTimeout(() => {
			if (!notice.isConnected) return;
			status.style.padding = '12px';
			status.style.borderWidth = '1px';
			status.textContent = text;
		}, 75);
		window.setTimeout(() => notice.remove(), 6000);
	}

	function makeTurnOffButton() {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'header-btn';
		button.dataset.verb = 'turn-off-card';
		button.tabIndex = -1;
		button.textContent = contentText('card.turnOff');
		button.addEventListener('click', async () => {
			if (turnOffPending) return;
			turnOffPending = true;
			removeCard();
			const response = await request('turn-off-card');
			if (response?.ok) turnOffPending = false;
			showCardNotice(response?.ok ? contentText('card.turnedOff') : contentText('card.removedHere'));
		});
		return button;
	}

	// A button's live key, named to assistive technology and, for the
	// chip verbs, shown in the button – only while the key acts.
	function applyKeyHints(btn, verb) {
		const chord = VERB_BINDINGS[verb] ? cardKey(VERB_BINDINGS[verb]) : '';
		if (!chord) return;
		btn.setAttribute('aria-keyshortcuts', ScannerKeyboard.ariaChord(chord));
		if (KEY_CHIP_VERBS[verb]) {
			const chip = ScannerPalette.keyCap(document, chord);
			chip.className = 'key-chip';
			chip.setAttribute('aria-hidden', 'true');
			btn.appendChild(chip);
		}
	}

	function makeVerbButton(verb, label, extraFor) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.textContent = label;
		btn.dataset.verb = verb;
		// Never in the page's tab order — entry is via the dedicated
		// command; arrows move within.
		btn.tabIndex = -1;
		if (PRIMARY_VERBS[verb]) btn.classList.add('primary');
		if (GHOST_VERBS[verb]) btn.classList.add('ghost');
		applyKeyHints(btn, verb);
		btn.addEventListener('click', () => {
			localFeedback(verb);
			send(verb, extraFor ? extraFor() : null);
		});
		return btn;
	}

	// The short-window card's Move: the bar spans the width, so it moves
	// between the bottom and top edges. The worker speaks the new edge, as
	// it speaks a corner.
	const COMPACT_MOVE_DESCRIPTION_ID = 'card-move-routes-compact';
	const SVG_NS = 'http://www.w3.org/2000/svg';
	function makeCompactMoveButton() {
		if (cardEl && !cardEl.querySelector(`#${COMPACT_MOVE_DESCRIPTION_ID}`)) {
			const description = document.createElement('p');
			description.className = 'visually-hidden';
			description.id = COMPACT_MOVE_DESCRIPTION_ID;
			description.textContent = contentText('review.card.compactMoveHint');
			cardEl.appendChild(description);
		}
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.setAttribute('aria-label', 'Move card');
		btn.setAttribute('aria-describedby', COMPACT_MOVE_DESCRIPTION_ID);
		btn.classList.add('header-btn', 'move-icon');
		btn.dataset.verb = 'move-card';
		btn.tabIndex = -1;
		const icon = document.createElementNS(SVG_NS, 'svg');
		[['width', '18'], ['height', '18'], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'],
			['stroke-width', '1.75'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false']]
			.forEach(([name, value]) => icon.setAttribute(name, value));
		['M12 2v20', 'm15 19-3 3-3-3', 'm19 9 3 3-3 3', 'M2 12h20', 'm5 9-3 3 3 3', 'm9 5 3-3 3 3'].forEach(d => {
			const path = document.createElementNS(SVG_NS, 'path');
			path.setAttribute('d', d);
			icon.appendChild(path);
		});
		btn.appendChild(icon);
		btn.addEventListener('click', () => {
			compactVertical = compactVertical === 'top' ? 'bottom' : 'top';
			dodged = false;
			positionHost();
			send('move-card', { position: compactVertical });
		});
		btn.addEventListener('blur', () => { moveKeyAnnounced = false; });
		return btn;
	}

	// The check's name and where it sits, as the short-window header shows
	// them: the short name where the step has one, and the last "n of m" of
	// the position line, which is the check within its stage.
	function buildBarText() {
		const block = document.createElement('div');
		block.className = 'bar-text';
		const title = document.createElement(compactOpen ? 'span' : 'h2');
		title.className = 'bar-title';
		title.textContent = payload.shortName || payload.questionText || '';
		block.appendChild(title);
		const count = /(\d+) of (\d+)\s*$/.exec(String(payload.position || ''));
		if (count) {
			const line = document.createElement('span');
			line.className = 'bar-count';
			line.textContent = `${count[1]} of ${count[2]}`;
			block.appendChild(line);
		}
		return block;
	}

	// One disclosure, drawn as the bar's filled show-check button and the open
	// card's Collapse. Both carry the same verb, so the rebuild puts focus back
	// on whichever of the two now shows.
	function makeCompactToggle() {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.textContent = compactOpen ? contentText('card.shrink') : contentText('review.card.compactShowCheck');
		btn.dataset.verb = 'compact-toggle';
		btn.tabIndex = -1;
		btn.classList.add('bar-toggle');
		btn.classList.add(compactOpen ? 'header-btn' : 'primary');
		btn.setAttribute('aria-expanded', compactOpen ? 'true' : 'false');
		btn.addEventListener('click', () => {
			compactOpen = !compactOpen;
			dodged = false;
			render();
		});
		return btn;
	}

	// The small header controls (open the panel, shrink the card). Same
	// verb-sending button, marked for the compact header styling.
	function makeHeaderButton(verb, label) {
		const btn = makeVerbButton(verb, label);
		btn.classList.add('header-btn');
		return btn;
	}

	// Move cycles the card through the four corners so anything
	// hidden behind it can be uncovered. The corner change is applied locally
	// (position is card-local state); the new position is announced through the
	// worker's card:announce path (the card's status region has one writer —
	// the worker — so the button reports via a verb, and the worker speaks).
	// An explicit move resets any active dodge — the user's choice wins.
	// The pointer drag lives on the header strip
	// (attachDragHandle below), where a pointer user expects to grab a card.
	// This button carries the two routes that can be spoken or typed: click to
	// cycle, Shift with an arrow key to nudge while it has focus. Bare arrows
	// are the card's roving pattern everywhere, this button included.
	const MOVE_DESCRIPTION_ID = 'card-move-routes';
	function makeMoveButton() {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.textContent = 'Move';
		// The visible label is the start of the accessible name (SC 2.5.3), so
		// "Move" and "Move card" are both spoken commands that work.
		btn.setAttribute('aria-label', 'Move card');
		btn.classList.add('header-btn');
		btn.dataset.verb = 'move-card';
		btn.tabIndex = -1;
		// Arrows are card-focus-scoped, not global shortcuts, so no
		// aria-keyshortcuts. The title documents the three movement routes for
		// a pointer user; the description node below carries the same three
		// for assistive technology, which never sees a title on a button that
		// already has a label.
		btn.title = 'Select to move the card to the next corner. Drag the strip beside these buttons to place the card anywhere. Shift and the arrow keys move it while focused.';
		// The description node itself lives on the persistent shell (built in
		// ensureHost), not inside the button — text inside the button would
		// join its accessible name instead of describing it.
		btn.setAttribute('aria-describedby', MOVE_DESCRIPTION_ID);
		btn.addEventListener('click', () => {
			cornerIndex = (cornerIndex + 1) % CORNERS.length;
			customPosition = null; // a corner cycle resets any dragged/nudged position
			dodged = false;
			positionHost();
			send('move-card', { position: CORNERS[cornerIndex].label });
		});
		// The first-arrow announcement is once per focus visit.
		btn.addEventListener('blur', () => { moveKeyAnnounced = false; });
		return btn;
	}

	// The header strip is the card's pointer drag handle: pointer events with
	// capture where the engine has them, mouse events with document-level
	// move/up listeners otherwise (jsdom). A press that starts on one of the
	// strip's buttons belongs to that button, so it never starts a drag.
	function attachDragHandle(strip) {
		const onDown = event => {
			if (event.button !== undefined && event.button !== 0) return;
			const target = event.target;
			if (target && target.closest && target.closest('button')) return;
			const rect = host ? host.getBoundingClientRect() : { top: 0, left: 0 };
			drag = { startX: event.clientX, startY: event.clientY, baseTop: rect.top, baseLeft: rect.left, moved: false };
			if (usePointerEvents && strip.setPointerCapture && event.pointerId !== undefined) {
				try { strip.setPointerCapture(event.pointerId); } catch (err) { /* best effort */ }
			}
			if (!usePointerEvents) {
				document.addEventListener('mousemove', onMove, true);
				document.addEventListener('mouseup', onUp, true);
			}
		};
		const onMove = event => {
			if (!drag) return;
			const dx = event.clientX - drag.startX;
			const dy = event.clientY - drag.startY;
			// A press that never moved beyond the threshold is a slip, not a
			// drag – the card stays where the auditor put it.
			if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
			drag.moved = true;
			customPosition = clampCustomPosition(drag.baseTop + dy, drag.baseLeft + dx);
			dodged = false;
			positionHost();
		};
		const onUp = () => {
			if (!drag) return;
			drag = null;
			if (!usePointerEvents) {
				document.removeEventListener('mousemove', onMove, true);
				document.removeEventListener('mouseup', onUp, true);
			}
		};
		if (usePointerEvents) {
			strip.addEventListener('pointerdown', onDown);
			strip.addEventListener('pointermove', onMove);
			strip.addEventListener('pointerup', onUp);
			strip.addEventListener('pointercancel', onUp);
		} else {
			strip.addEventListener('mousedown', onDown);
		}
	}

	// Shrink card collapses the card to its pill, and Show checks expands it
	// back. Both press the same disclosure, so both carry aria-expanded; the
	// change is applied locally at once and the worker's payload settles it.
	function makeCollapseButton() {
		const btn = makeHeaderButton('shrink-card', contentText('card.shrink'));
		btn.setAttribute('aria-expanded', 'true');
		btn.addEventListener('click', () => {
			collapsedOverride = true;
			render();
		});
		return btn;
	}

	// The pill's controls stay outside the page's tab order.
	function buildPill() {
		const pill = document.createElement('div');
		pill.className = 'actions';
		const btn = makeVerbButton('expand-card', 'Show checks');
		btn.setAttribute('aria-expanded', 'false');
		btn.addEventListener('click', () => {
			collapsedOverride = false;
			render();
		});
		pill.appendChild(btn);
		pill.appendChild(makeTurnOffButton());
		return pill;
	}

	function isCollapsed() {
		if (collapsedOverride !== null) return collapsedOverride;
		return !!(payload && payload.collapsed);
	}

	// Whether the step's controls are showing: the bar's own open state in a
	// short window, the worker's Hide state elsewhere.
	function bodyShown() {
		return isCompact() ? compactOpen : !isCollapsed();
	}

	// The undo is part of the persistent shell, so its label and its presence
	// are driven per payload rather than rebuilt. The worker nulls payload.undo
	// off check steps and during sweeps.
	function syncUndoButton() {
		if (!undoEl) return;
		const label = (bodyShown() && !payload.reflow320 && isCheckStep() && payload.undo && payload.undo.label)
			? String(payload.undo.label)
			: '';
		undoEl.hidden = !label;
		if (label) undoEl.textContent = label;
	}

	// The Yes / No / N-A answer row is shown while a check is
	// unanswered, while the auditor has asked to change a recorded answer, or
	// while a revealed follow-up is the live answer target. Otherwise an
	// answered check rests, and the 1/2/3 keys rest with their hidden buttons
	// (the Dragon rule — keys never outrun their visible controls).
	function answerRowVisible() {
		if (!isCheckStep()) return false;
		// A check whose stage is being swept page by page is panel-first — the
		// answer row (and the 1/2/3 keys beside it) rest until the sweep review
		// is confirmed in the panel.
		if (payload.sweepActive) return false;
		return !payload.answer || changeAnswerOpen || !!payload.followUpText;
	}

	// A check comes to rest once it is answered and nothing is waiting on an
	// answer — no revealed follow-up, no reopened answer row. Moving on to
	// another sample page belongs there: while the decision is still open, the
	// answer is the only thing the card asks for.
	function checkAtRest() {
		return isCheckStep() && !!payload.answer && !answerRowVisible();
	}

	// A strip textarea starts at two rows and grows with its content up to
	// roughly six rows, then scrolls. scrollHeight is read after collapsing
	// so shrinking content shrinks the field again; a zero scrollHeight
	// (not laid out yet) leaves the rows attribute in charge.
	const MAX_NOTE_HEIGHT = 132; // ≈ six rows at 14px × 1.4 plus padding
	function autosizeNote(note) {
		note.style.height = 'auto';
		if (!note.scrollHeight) return;
		note.style.height = `${Math.min(note.scrollHeight, MAX_NOTE_HEIGHT)}px`;
		note.style.overflowY = note.scrollHeight > MAX_NOTE_HEIGHT ? 'auto' : 'hidden';
	}

	// The detail strip: the check's report-wording field, capture buttons and
	// the one-tap this-page tag, shown only after a failing answer. Free text
	// inside the closed shadow root never reaches the page. The wording lands
	// in the same report wording the panel edits.
	function buildDetailStrip() {
		const detail = document.createElement('div');
		detail.className = 'walker';

		if (payload.noteHint && !noteHintDismissed && !isMinimal()) {
			const hint = document.createElement('p');
			hint.className = 'walker-line';
			hint.textContent = payload.noteHint;
			const dismiss = document.createElement('button');
			dismiss.type = 'button';
			dismiss.textContent = 'Dismiss hint';
			dismiss.dataset.verb = 'dismiss-hint';
			dismiss.classList.add('ghost');
			dismiss.tabIndex = -1;
			dismiss.addEventListener('click', () => { noteHintDismissed = true; focusAfterRender = 'card-wording'; render(); });
			detail.appendChild(hint);
			detail.appendChild(dismiss);
		}

		const wordingLabel = document.createElement('label');
		wordingLabel.className = 'walker-line';
		wordingLabel.textContent = contentText('reportText.label');
		wordingLabel.setAttribute('for', 'card-wording');
		detail.appendChild(wordingLabel);

		// The wording is a textarea, not a single-line input – long wording
		// wraps instead of scrolling sideways. It sits on its own full-width
		// row above the Save wording button.
		const wordingRow = document.createElement('div');
		wordingRow.className = 'actions';
		const wording = stripControl(document.createElement('textarea'), 'card-wording');
		wording.id = 'card-wording';
		wording.rows = 2;
		wording.defaultValue = payload.wording || '';
		wording.value = wordingDraft ?? payload.wording ?? '';
		if (cardKey('wording')) wording.setAttribute('aria-keyshortcuts', ScannerKeyboard.ariaChord(cardKey('wording')));
		wording.addEventListener('input', () => {
			wordingDraft = wording.value;
			autosizeNote(wording);
		});
		autosizeNote(wording);
		wordingRow.appendChild(wording);
		detail.appendChild(wordingRow);
		const saveRow = document.createElement('div');
		saveRow.className = 'actions';
		// Saving the wording is what carries the walkthrough on from a failing
		// answer, so it is this state's one filled action (PRIMARY_VERBS).
		const saveWording = makeVerbButton('save-wording', 'Save wording', () => ({ wording: wording.value }));
		// An open combination form owns the fill while it is open.
		if (combinationFormOpen) saveWording.classList.remove('primary');
		wording.addEventListener('keydown', event => {
			// Enter saves through the existing path; Shift+Enter inserts a
			// newline; Escape keeps its card meaning via the shell handler.
			if (event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				localFeedback('save-wording');
				send('save-wording', { wording: wording.value });
			}
		});
		saveRow.appendChild(saveWording);
		detail.appendChild(saveRow);

		// One Capture evidence button that swaps in place into a
		// two-way choice. The C / Shift+C keys keep their direct meanings, so
		// the revealed verb buttons carry those shortcuts; the initial button
		// only toggles the reveal and carries none.
		const actions = document.createElement('div');
		actions.className = 'actions';
		if (captureChoiceOpen) {
			actions.appendChild(makeVerbButton('capture-evidence', contentText('guided.record.capture')));
			actions.appendChild(makeVerbButton('capture-area', contentText('guided.record.captureArea')));
			if (revealCapture) {
				actions.classList.add('reveal');
				revealCapture = false;
			}
		} else {
			const captureBtn = document.createElement('button');
			captureBtn.type = 'button';
			captureBtn.textContent = 'Capture evidence';
			captureBtn.dataset.verb = 'capture-choice';
			captureBtn.tabIndex = -1;
			captureBtn.addEventListener('click', () => {
				captureChoiceOpen = true;
				revealCapture = true;
				render();
			});
			actions.appendChild(captureBtn);
		}
		// The this-page tag only means something across a multi-page sample. It
		// is a state as much as an action: a page already tagged says so, and
		// pressing it again takes the tag off.
		if (payload.samplePageCount > 1) {
			const tagged = !!payload.pageTagged;
			const tagBtn = tagged
				? makeVerbButton('untag-this-page', 'Tagged as affected')
				: makeVerbButton('tag-this-page', TAG_PAGE_LABEL);
			tagBtn.setAttribute('aria-pressed', tagged ? 'true' : 'false');
			actions.appendChild(tagBtn);
		}
		detail.appendChild(actions);
		if (revealDetail) {
			detail.classList.add('reveal');
			revealDetail = false;
		}
		return detail;
	}

	// A form control inside a strip: out of the page's tab order like every
	// card control, and marked so the arrow keys and Tab reach it.
	function stripControl(el, role) {
		el.tabIndex = -1;
		el.dataset.role = role;
		el.dataset.stripControl = 'true';
		return el;
	}

	function makeLocalButton(role, label, onClick) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.textContent = label;
		btn.dataset.verb = role;
		btn.classList.add('ghost');
		btn.tabIndex = -1;
		btn.addEventListener('click', onClick);
		return btn;
	}

	function syncRequiredError(field, error) {
		const missing = !field.value.trim();
		error.hidden = !missing;
		if (missing) field.setAttribute('aria-invalid', 'true');
		else field.removeAttribute('aria-invalid');
	}

	// The remember choice, offered only when the worker says remembered
	// reasons can be written (never while practising).
	function buildRememberControl(role, label, checked, onChange) {
		const wrap = document.createElement('div');
		const box = stripControl(document.createElement('input'), role);
		box.type = 'checkbox';
		box.id = `card-${role}`;
		box.checked = !!checked;
		box.setAttribute('aria-describedby', `card-${role}-hint`);
		box.addEventListener('change', () => onChange(box.checked));
		const labelEl = document.createElement('label');
		labelEl.className = 'check-label';
		labelEl.appendChild(box);
		labelEl.appendChild(document.createTextNode(label));
		const hint = document.createElement('p');
		hint.className = 'hint';
		hint.id = `card-${role}-hint`;
		hint.textContent = contentText('guided.untested.rememberHint');
		wrap.appendChild(labelEl);
		wrap.appendChild(hint);
		return { wrap, box };
	}

	// The reason strip, shown in the failing strip's place while a question
	// on this check is answered untested. The reason is required, so its
	// error shows while the field is empty; Save reason is this state's one
	// filled action and, like Save wording, moves on once the check is complete.
	function buildReasonStrip(notTested) {
		const strip = document.createElement('div');
		strip.className = 'walker';
		if (!reasonDraft || reasonDraft.questionId !== notTested.questionId) {
			reasonDraft = { questionId: notTested.questionId, value: notTested.reason || '', remember: false };
		}
		const field = stripControl(document.createElement('textarea'), 'card-reason');
		const error = document.createElement('p');
		if (notTested.savedReason) {
			const saved = document.createElement('p');
			saved.className = 'walker-line';
			saved.textContent = ScannerContent.text('guided.untested.savedReason', { reason: notTested.savedReason });
			strip.appendChild(saved);
			strip.appendChild(makeLocalButton('insert-saved-reason', contentText('guided.untested.insertSaved'), () => {
				field.value = notTested.savedReason;
				reasonDraft.value = field.value;
				autosizeNote(field);
				syncRequiredError(field, error);
				field.focus();
			}));
		}
		const label = document.createElement('label');
		label.className = 'walker-line';
		label.textContent = contentText('guided.untested.reasonLabel');
		label.setAttribute('for', 'card-reason');
		strip.appendChild(label);
		field.id = 'card-reason';
		field.rows = 2;
		field.value = reasonDraft.value;
		field.setAttribute('aria-describedby', 'card-reason-error');
		error.className = 'field-error';
		error.id = 'card-reason-error';
		error.textContent = contentText('guided.untested.reasonError');
		syncRequiredError(field, error);
		const reasonPayload = () => ({ reason: field.value, remember: !!reasonDraft.remember });
		field.addEventListener('input', () => {
			reasonDraft.value = field.value;
			autosizeNote(field);
			syncRequiredError(field, error);
		});
		field.addEventListener('keydown', event => {
			// Enter saves, as it does in the wording field; Shift+Enter inserts a
			// newline.
			if (event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				localFeedback('save-reason');
				send('save-reason', reasonPayload());
			}
		});
		strip.appendChild(field);
		strip.appendChild(error);
		autosizeNote(field);
		if (payload.rememberOffered) {
			const remember = buildRememberControl('reason-remember', contentText('guided.untested.remember'), reasonDraft.remember, checked => { reasonDraft.remember = checked; });
			strip.appendChild(remember.wrap);
		}
		const row = document.createElement('div');
		row.className = 'actions';
		const saveReason = makeVerbButton('save-reason', contentText('guided.untested.save'), reasonPayload);
		row.appendChild(saveReason);
		strip.appendChild(row);
		return strip;
	}

	function combinationKeyOf(browser, assistiveTech) {
		return `${String(browser || '').trim().toLowerCase()}|${String(assistiveTech || '').trim().toLowerCase()}`;
	}

	// The combination-not-tested form: browser, assistive technology, the
	// reason, and the save button as the form's one filled action. A saved
	// limitation for the chosen pair is offered, never inserted unasked.
	function buildCombinationForm(combinations) {
		const form = document.createElement('div');
		form.className = 'walker';
		const browsers = Array.isArray(combinations.browsers) ? combinations.browsers : [];
		const tools = Array.isArray(combinations.assistiveTech) ? combinations.assistiveTech : [];
		if (!combinationDraft) combinationDraft = { browser: browsers[0] || '', assistiveTech: '', reason: '', remember: false };

		const browserLabel = document.createElement('label');
		browserLabel.className = 'walker-line';
		browserLabel.textContent = contentText('guided.combination.browser');
		browserLabel.setAttribute('for', 'card-combo-browser');
		const browserSelect = stripControl(document.createElement('select'), 'combo-browser');
		browserSelect.id = 'card-combo-browser';
		browsers.forEach(name => {
			const option = document.createElement('option');
			option.value = name;
			option.textContent = name;
			browserSelect.appendChild(option);
		});
		browserSelect.value = combinationDraft.browser;
		browserSelect.addEventListener('change', () => { combinationDraft.browser = browserSelect.value; render(); });
		form.appendChild(browserLabel);
		form.appendChild(browserSelect);

		const atLabel = document.createElement('label');
		atLabel.className = 'walker-line';
		atLabel.textContent = 'Assistive technology';
		atLabel.setAttribute('for', 'card-combo-at');
		const atSelect = stripControl(document.createElement('select'), 'combo-at');
		atSelect.id = 'card-combo-at';
		[['', contentText('guided.combination.browserOnly')]].concat(tools.map(tool => [tool, tool])).forEach(([value, text]) => {
			const option = document.createElement('option');
			option.value = value;
			option.textContent = text;
			atSelect.appendChild(option);
		});
		atSelect.value = combinationDraft.assistiveTech;
		atSelect.addEventListener('change', () => { combinationDraft.assistiveTech = atSelect.value; render(); });
		form.appendChild(atLabel);
		form.appendChild(atSelect);

		const reasonField = stripControl(document.createElement('textarea'), 'combo-reason');
		const saved = combinations.saved && typeof combinations.saved === 'object'
			? String(combinations.saved[combinationKeyOf(combinationDraft.browser, combinationDraft.assistiveTech)] || '')
			: '';
		if (saved) {
			const savedLine = document.createElement('p');
			savedLine.className = 'walker-line';
			savedLine.textContent = ScannerContent.text('guided.combination.savedLimitation', { reason: saved });
			form.appendChild(savedLine);
			form.appendChild(makeLocalButton('insert-saved-limitation', contentText('guided.combination.insertSaved'), () => {
				reasonField.value = saved;
				combinationDraft.reason = saved;
				autosizeNote(reasonField);
				reasonField.focus();
			}));
		}
		const reasonLabel = document.createElement('label');
		reasonLabel.className = 'walker-line';
		reasonLabel.textContent = contentText('guided.combination.reason');
		reasonLabel.setAttribute('for', 'card-combo-reason');
		reasonField.id = 'card-combo-reason';
		reasonField.rows = 2;
		reasonField.value = combinationDraft.reason;
		reasonField.addEventListener('input', () => {
			combinationDraft.reason = reasonField.value;
			autosizeNote(reasonField);
		});
		const combinationPayload = () => {
			pendingCombinationKey = combinationKeyOf(combinationDraft.browser, combinationDraft.assistiveTech);
			return {
				browser: combinationDraft.browser,
				assistiveTech: combinationDraft.assistiveTech,
				reason: reasonField.value,
				remember: !!combinationDraft.remember,
			};
		};
		reasonField.addEventListener('keydown', event => {
			if (event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				localFeedback('save-combination');
				send('save-combination', combinationPayload());
			}
		});
		form.appendChild(reasonLabel);
		form.appendChild(reasonField);
		autosizeNote(reasonField);
		if (payload.rememberOffered) {
			const remember = buildRememberControl('combo-remember', contentText('guided.combination.remember'), combinationDraft.remember, checked => { combinationDraft.remember = checked; });
			form.appendChild(remember.wrap);
		}
		const row = document.createElement('div');
		row.className = 'actions';
		row.appendChild(makeVerbButton('save-combination', contentText('guided.combination.save'), combinationPayload));
		row.appendChild(makeLocalButton('cancel-combination', contentText('action.cancel'), () => {
			closeCombinationForm();
			focusAfterRender = 'add-combination';
			render();
		}));
		form.appendChild(row);
		return form;
	}

	function closeCombinationForm() {
		combinationFormOpen = false;
		combinationDraft = null;
		pendingCombinationKey = '';
	}

	/* Recording for another check. What the auditor notices here can be
	   recorded at another check without leaving this one: the recommended
	   checks first, then a search over every check in the audit, then the
	   chosen check's answer, report wording, page tag and evidence, saved in
	   one go. The worker supplies the choice and makes the write through the
	   same rules as the panel's form; focus comes back to this check. */
	function recordAvailable() {
		return isCheckStep() && !payload.sweepActive && !payload.reflow320 && !isCollapsed();
	}

	function closeRecordForm(tellWorker) {
		if (recordOpen && tellWorker) send('record-close');
		recordOpen = false;
		recordDraft = null;
		recordView = null;
		recordViewSeq += 1;
	}

	// Ask the worker for the checks to offer, and what the chosen check
	// holds. A chosen check opens on what it already holds, once.
	function refreshRecordView(focusRole) {
		if (!recordOpen || !recordDraft) return;
		recordViewSeq += 1;
		const mine = recordViewSeq;
		const draft = recordDraft;
		request('record-targets', { fromQuestionId: draft.fromQuestionId, query: draft.query, targetId: draft.targetId }).then(view => {
			if (mine !== recordViewSeq || !recordOpen || recordDraft !== draft) return;
			if (!view || !view.ok) {
				if (!cardVisible) return;
				// Said in the status line, as the card's own feedback is.
				if (statusEl) statusEl.textContent = (view && view.error) || contentText('guided.record.unreadable');
				closeRecordForm(true);
				focusAfterRender = 'record-open';
				render();
				return;
			}
			recordView = view;
			const target = view.target;
			if (target && target.id === draft.targetId && draft.prefilledFor !== target.id) {
				draft.prefilledFor = target.id;
				draft.answer = target.answer || '';
				draft.followUpAnswer = (target.followUp && target.followUp.answer) || '';
				draft.wording = target.wording || '';
				draft.tagPage = !!target.pageTagged;
			}
			const role = typeof focusRole === 'function' ? focusRole(view) : focusRole;
			if (role && cardVisible) focusAfterRender = role;
			render();
		});
	}

	function toggleRecordForm() {
		if (recordOpen) {
			closeRecordForm(true);
			focusAfterRender = 'record-open';
			render();
			return;
		}
		closeCombinationForm();
		recordOpen = true;
		recordDraft = {
			fromQuestionId: payload.questionId || '',
			query: '', targetId: '', prefilledFor: '', answer: '', followUpAnswer: '', wording: '', tagPage: false, shot: '', error: '',
		};
		recordView = null;
		render();
		// The first recommended check takes focus, or the search when the
		// check recommends none.
		refreshRecordView(view => (view.related.length ? 'record-target-related' : 'record-find'));
	}

	function chooseRecordTarget(id) {
		if (!recordDraft || recordDraft.targetId === id) return;
		recordDraft.targetId = id;
		recordDraft.prefilledFor = '';
		recordDraft.answer = '';
		recordDraft.followUpAnswer = '';
		recordDraft.wording = '';
		recordDraft.tagPage = false;
		recordDraft.error = '';
		if (recordDraft.shot) send('record-shot-remove');
		recordDraft.shot = '';
		refreshRecordView('record-answer');
	}

	function recordTargetButton(option, role) {
		const chosen = !!recordDraft && recordDraft.targetId === option.id;
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.tabIndex = -1;
		btn.dataset.verb = role;
		btn.dataset.targetId = option.id;
		btn.textContent = option.note ? `${option.name} – ${option.note}` : option.name;
		btn.setAttribute('aria-pressed', chosen ? 'true' : 'false');
		btn.addEventListener('click', () => chooseRecordTarget(option.id));
		return btn;
	}

	function recordSave() {
		const draft = recordDraft;
		if (!draft) return;
		localFeedback('record-save');
		request('record-save', {
			fromQuestionId: draft.fromQuestionId,
			targetId: draft.targetId,
			answer: draft.answer,
			followUpAnswer: draft.followUpAnswer,
			wording: draft.wording,
			tagPage: draft.tagPage,
		}).then(response => {
			if (recordDraft !== draft) return;
			if (response && response.ok) {
				closeRecordForm(false);
				// Back on the check the auditor is on: its answer row while
				// it is open, else the control that recorded elsewhere.
				focusAfterRender = answerRowVisible() ? 'yes' : 'record-open';
				render();
				return;
			}
			draft.error = (response && response.error) || contentText('guided.record.notSaved');
			focusAfterRender = !draft.answer ? 'record-answer'
				: recordFollowUpShown() && !draft.followUpAnswer ? 'record-follow-up' : 'record-save';
			render();
		});
	}

	// The chosen check's follow-up question shows while the chosen answer
	// fails, as it does at the check.
	function recordFollowUpShown() {
		const target = recordView && recordDraft && recordView.target && recordView.target.id === recordDraft.targetId ? recordView.target : null;
		return !!(target && target.followUp && recordDraft.answer && recordDraft.answer === target.failOn);
	}

	function recordCapture(area) {
		const draft = recordDraft;
		if (!draft) return;
		localFeedback(area ? 'record-capture-area' : 'record-capture');
		request('record-capture', { area, fromQuestionId: draft.fromQuestionId, targetId: draft.targetId }).then(response => {
			if (recordDraft !== draft) return;
			if (response && response.ok) draft.shot = 'captured';
			focusAfterRender = area ? 'record-capture-area' : 'record-capture';
			render();
		});
	}

	function buildRecordForm() {
		const form = document.createElement('div');
		form.className = 'walker';
		form.id = 'card-record-form';
		form.dataset.recordForm = 'true';
		form.setAttribute('role', 'group');
		form.setAttribute('aria-labelledby', 'card-record-heading');
		const heading = document.createElement('p');
		heading.className = 'question';
		heading.id = 'card-record-heading';
		heading.textContent = contentText('guided.record.heading');
		form.appendChild(heading);
		const view = recordView;
		const draft = recordDraft;
		if (!view) return form;

		if (view.related.length) {
			const relatedLabel = document.createElement('p');
			relatedLabel.className = 'walker-line';
			relatedLabel.id = 'card-record-related';
			relatedLabel.textContent = contentText('guided.record.related');
			form.appendChild(relatedLabel);
			const related = document.createElement('div');
			related.className = 'actions';
			related.setAttribute('role', 'group');
			related.setAttribute('aria-labelledby', 'card-record-related');
			view.related.forEach(option => related.appendChild(recordTargetButton(option, 'record-target-related')));
			form.appendChild(related);
		}

		const findLabel = document.createElement('label');
		findLabel.className = 'walker-line';
		findLabel.setAttribute('for', 'card-record-find');
		findLabel.textContent = contentText('guided.record.findLabel');
		form.appendChild(findLabel);
		const find = stripControl(document.createElement('input'), 'record-find');
		find.type = 'text';
		find.id = 'card-record-find';
		find.placeholder = contentText('guided.record.findPlaceholder');
		find.value = draft.query;
		find.setAttribute('aria-describedby', 'card-record-count');
		find.addEventListener('input', () => {
			draft.query = find.value;
			refreshRecordView();
		});
		form.appendChild(find);
		const count = document.createElement('p');
		count.className = 'hint';
		count.id = 'card-record-count';
		count.textContent = view.matchCount > view.matches.length
			? contentText('guided.record.countFirst', { count: view.countText, listed: view.matches.length })
			: view.countText;
		form.appendChild(count);
		if (view.matches.length) {
			const list = document.createElement('div');
			list.className = 'actions';
			list.setAttribute('role', 'group');
			list.setAttribute('aria-labelledby', 'card-record-count');
			view.matches.forEach(option => list.appendChild(recordTargetButton(option, 'record-target')));
			form.appendChild(list);
		}

		const target = view.target && view.target.id === draft.targetId ? view.target : null;
		if (target) {
			const recording = document.createElement('p');
			recording.className = 'next-line';
			recording.textContent = contentText('guided.record.target', { check: target.text });
			form.appendChild(recording);

			const answerLabel = document.createElement('p');
			answerLabel.className = 'walker-line';
			answerLabel.id = 'card-record-answer';
			answerLabel.textContent = contentText('guided.record.answerLegend');
			form.appendChild(answerLabel);
			const answers = document.createElement('div');
			answers.className = 'actions';
			answers.setAttribute('role', 'group');
			answers.setAttribute('aria-labelledby', 'card-record-answer');
			['yes', 'no'].concat(target.naAllowed ? ['na'] : []).forEach(value => {
				const btn = document.createElement('button');
				btn.type = 'button';
				btn.tabIndex = -1;
				// The first answer carries the plain role, so focus can land on
				// the group without naming one answer.
				btn.dataset.verb = value === 'yes' ? 'record-answer' : `record-answer-${value}`;
				btn.textContent = contentText(`answer.${value}`);
				btn.setAttribute('aria-pressed', draft.answer === value ? 'true' : 'false');
				btn.addEventListener('click', () => {
					draft.answer = value;
					draft.error = '';
					focusAfterRender = value === 'yes' ? 'record-answer' : `record-answer-${value}`;
					render();
				});
				answers.appendChild(btn);
			});
			form.appendChild(answers);

			if (recordFollowUpShown()) {
				const followUpLabel = document.createElement('p');
				followUpLabel.className = 'walker-line';
				followUpLabel.id = 'card-record-follow-up';
				followUpLabel.textContent = contentText('guided.record.followUpLegend', { question: target.followUp.text });
				form.appendChild(followUpLabel);
				const followUps = document.createElement('div');
				followUps.className = 'actions';
				followUps.setAttribute('role', 'group');
				followUps.setAttribute('aria-labelledby', 'card-record-follow-up');
				['yes', 'no'].concat(target.followUp.naAllowed ? ['na'] : []).forEach(value => {
					const btn = document.createElement('button');
					btn.type = 'button';
					btn.tabIndex = -1;
					btn.dataset.verb = value === 'yes' ? 'record-follow-up' : `record-follow-up-${value}`;
					btn.textContent = contentText(`answer.${value}`);
					btn.setAttribute('aria-pressed', draft.followUpAnswer === value ? 'true' : 'false');
					btn.addEventListener('click', () => {
						draft.followUpAnswer = value;
						draft.error = '';
						focusAfterRender = value === 'yes' ? 'record-follow-up' : `record-follow-up-${value}`;
						render();
					});
					followUps.appendChild(btn);
				});
				form.appendChild(followUps);
			}

			const wordingLabel = document.createElement('label');
			wordingLabel.className = 'walker-line';
			wordingLabel.setAttribute('for', 'card-record-wording');
			wordingLabel.textContent = contentText('reportText.label');
			form.appendChild(wordingLabel);
			const wording = stripControl(document.createElement('textarea'), 'record-wording');
			wording.id = 'card-record-wording';
			wording.rows = 2;
			wording.value = draft.wording;
			wording.addEventListener('input', () => {
				draft.wording = wording.value;
				autosizeNote(wording);
			});
			form.appendChild(wording);
			autosizeNote(wording);

			// The page tag is this page, offered while the chosen answer
			// fails, on a sample of more than one page – as on the check's
			// own failing strip.
			if (draft.answer && draft.answer === target.failOn && payload.samplePageCount > 1) {
				const tagLabel = document.createElement('label');
				tagLabel.className = 'check-label';
				const tag = stripControl(document.createElement('input'), 'record-tag');
				tag.type = 'checkbox';
				tag.id = 'card-record-tag';
				tag.checked = !!draft.tagPage;
				tag.addEventListener('change', () => { draft.tagPage = tag.checked; });
				tagLabel.appendChild(tag);
				tagLabel.appendChild(document.createTextNode(TAG_PAGE_LABEL));
				form.appendChild(tagLabel);
			}

			const evidenceLabel = document.createElement('p');
			evidenceLabel.className = 'walker-line';
			evidenceLabel.id = 'card-record-evidence';
			evidenceLabel.textContent = contentText('guided.record.evidence');
			form.appendChild(evidenceLabel);
			const evidence = document.createElement('div');
			evidence.className = 'actions';
			evidence.setAttribute('role', 'group');
			evidence.setAttribute('aria-labelledby', 'card-record-evidence');
			evidence.appendChild(manualButton('record-capture', contentText('guided.record.capture'), () => recordCapture(false)));
			evidence.appendChild(manualButton('record-capture-area', contentText('guided.record.captureArea'), () => recordCapture(true)));
			if (target.currentHasShot && draft.shot !== 'current') {
				evidence.appendChild(manualButton('record-use-current', contentText('guided.record.useCurrent'), () => {
					request('record-use-current', { fromQuestionId: draft.fromQuestionId, targetId: draft.targetId }).then(response => {
						if (recordDraft !== draft) return;
						if (response && response.ok) draft.shot = 'current';
						focusAfterRender = response && response.ok ? 'record-shot-remove' : 'record-capture';
						render();
					});
				}, true));
			}
			if (draft.shot) {
				evidence.appendChild(manualButton('record-shot-remove', contentText('guided.record.shotRemove'), () => {
					send('record-shot-remove');
					draft.shot = '';
					focusAfterRender = 'record-capture';
					render();
				}, true));
			}
			form.appendChild(evidence);
			const shotLine = draft.shot ? contentText('guided.record.shotReady')
				: target.keepsShot ? contentText('guided.record.shotKept') : '';
			if (shotLine) form.appendChild(manualLine('hint', shotLine));

			const error = document.createElement('p');
			error.className = 'field-error';
			error.id = 'card-record-error';
			error.textContent = draft.error;
			error.hidden = !draft.error;
			form.appendChild(error);

			const row = document.createElement('div');
			row.className = 'actions';
			const save = manualButton('record-save', contentText('guided.record.save', { check: target.shortName || target.text }), recordSave);
			if (draft.error) save.setAttribute('aria-describedby', 'card-record-error');
			row.appendChild(save);
			row.appendChild(makeLocalButton('record-cancel', contentText('action.cancel'), () => {
				closeRecordForm(true);
				focusAfterRender = 'record-open';
				render();
			}));
			form.appendChild(row);
		}
		return form;
	}

	// The instance strip: detected counts with honesty
	// wording, next/previous/type/focus buttons — the visible equivalents of
	// the E / Shift+E / T / F card keys (Dragon rule). Plain words only —
	// no glyphs for a screen reader to spell out.
	function buildWalkerStrip(walker) {
		const strip = document.createElement('div');
		strip.className = 'walker';

		const line = document.createElement('p');
		line.className = 'walker-line';
		const counted = id => (walker.counts && Number.isInteger(walker.counts[id]) ? walker.counts[id] : null);
		const allZero = walker.types.length > 0 && walker.types.every(t => counted(t.id) === 0);
		if (allZero) {
			// Nothing detected at all: say so honestly rather than
			// "Detected here: … 0 (there may be more)".
			line.textContent = `${walker.types.map(t => t.label).join(', ')}: none detected on this page – there may still be some the Scanner cannot see.`;
		} else {
			const parts = walker.types.map(t => {
				const count = counted(t.id);
				const countText = count === null ? '' : count === 0 ? ' none' : ` ${count}`;
				const current = t.id === walker.activeTypeId && walker.types.length > 1 ? ' (current)' : '';
				return `${t.label}${countText}${current}`;
			});
			const position = walker.index >= 0 ? ` – on instance ${walker.index + 1}` : '';
			line.textContent = `Detected here: ${parts.join(', ')} (there may be more)${position}.`;
		}
		strip.appendChild(line);

		// The walker's code-only remainder: a count only, because the card is
		// too small for markup and the panel already renders code blocks. The
		// key is additive, so an older cached content script omits it and no
		// line renders at all.
		const codeOnly = walker.types.reduce((sum, t) => sum
			+ (walker.codeOnly && Number.isInteger(walker.codeOnly[t.id]) ? walker.codeOnly[t.id] : 0), 0);
		if (codeOnly > 0) {
			const codeLine = document.createElement('p');
			codeLine.className = 'walker-line';
			codeLine.textContent = `${codeOnly} more in code only – use Open panel above to view ${codeOnly === 1 ? 'it' : 'them'}.`;
			strip.appendChild(codeLine);
		}

		const actions = document.createElement('div');
		actions.className = 'actions';
		const buttons = [
			['walker-prev', contentText('walker.previous')],
			['walker-next', contentText('walker.next')],
		].concat(walker.types.length > 1 ? [['walker-type', 'Next element type']] : [])
			.concat([['walker-focus', contentText('walker.focus')]]);
		buttons.forEach(([verb, label]) => actions.appendChild(makeVerbButton(verb, label)));
		// Moving on to the next sample page belongs with the movement controls,
		// on a multi-page sample, once the check has come to rest.
		if (payload.samplePageCount > 1 && checkAtRest()) actions.appendChild(makeNextPageButton());
		strip.appendChild(actions);
		return strip;
	}

	// Opens the next sample page without the panel. The
	// worker resolves the plan order and announces "Opening <name> (N of M
	// sample pages)." – buttons only, no card key.
	function makeNextPageButton() {
		return makeVerbButton('next-page', 'Open next sample page');
	}

	/* The scan's suggested manual checks for this question on this page,
	   worked through on the card itself, one item at a time, above the answer
	   row: do the suggested checks, then answer the question underneath.
	   Each item shows the element at issue and what the scan read on it, and
	   the element controls outline each one on the page.
	   Resolutions go through the worker's resolve-check verb against the one
	   stored session; the refreshed payload drops the resolved item. Advisory
	   items never offer the confirmed-finding action (the worker refuses that
	   combination too). */
	function firstSentence(textValue) {
		const match = String(textValue || '').match(/^.*?[.!?](?=\s|$)/);
		return match ? match[0] : String(textValue || '');
	}

	function manualButton(verbTag, label, onClick, ghost) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.textContent = label;
		btn.dataset.verb = verbTag;
		btn.tabIndex = -1;
		if (ghost) btn.classList.add('ghost');
		btn.addEventListener('click', onClick);
		return btn;
	}

	function manualLine(className, textValue) {
		const line = document.createElement('p');
		line.className = className;
		line.textContent = textValue;
		return line;
	}

	function buildManualNoteRow(entry) {
		const row = document.createElement('div');
		row.className = 'manual-note';
		const fieldId = 'manual-check-note-field';
		const label = document.createElement('label');
		label.htmlFor = fieldId;
		label.className = 'walker-line';
		label.textContent = contentText('review.note.label');
		row.appendChild(label);
		const field = document.createElement('input');
		field.type = 'text';
		field.id = fieldId;
		field.tabIndex = -1;
		field.dataset.stripControl = '1';
		field.dataset.role = 'manual-check-note';
		field.value = manualNoteDraft === null ? String(entry.note || '') : manualNoteDraft;
		const save = () => {
			const note = field.value;
			manualNoteItemId = '';
			manualNoteDraft = null;
			localFeedback('save-check-note');
			send('save-check-note', { findingId: entry.id, note });
			focusAfterRender = 'resolve-no-issue';
			render();
		};
		field.addEventListener('input', () => { manualNoteDraft = field.value; });
		field.addEventListener('keydown', event => {
			if (event.key === 'Enter') { event.preventDefault(); save(); }
		});
		row.appendChild(field);
		const actions = document.createElement('div');
		actions.className = 'actions';
		actions.appendChild(manualButton('save-check-note', 'Save note', save));
		row.appendChild(actions);
		return row;
	}

	function buildManualCheckBlock(list) {
		const items = list.items || [];
		const decided = list.decided || [];
		const wrap = document.createElement('div');
		wrap.className = 'walker';

		const noted = manualNoteItemId ? decided.find(entry => entry.id === manualNoteItemId && (entry.outcome === 'manual' || entry.outcome === 'finding')) : null;
		if (noted) wrap.appendChild(buildManualNoteRow(noted));

		if (!items.length) {
			if (decided.length) wrap.appendChild(manualLine('walker-line', contentText('review.card.allDecided')));
		} else {
			if (manualCheckIndex >= items.length || manualCheckIndex < 0) manualCheckIndex = 0;
			const item = items[manualCheckIndex];
			if (item.id !== manualItemId) {
				manualItemId = item.id;
				manualOccurrenceIndex = 0;
				manualGuidanceOpen = false;
			}
			const occurrences = Array.isArray(item.occurrences) ? item.occurrences : [];
			if (manualOccurrenceIndex >= occurrences.length) manualOccurrenceIndex = 0;
			const occurrence = occurrences[manualOccurrenceIndex] || null;

			wrap.appendChild(manualLine('walker-line', contentText('review.card.counter', { index: manualCheckIndex + 1, total: items.length })));
			if (item.description) wrap.appendChild(manualLine('next-line', item.description));
			if (item.statusLine) wrap.appendChild(manualLine('walker-line', item.statusLine));
			if (item.checkGuidance) {
				// One sentence of how to check; More guidance opens the rest.
				const full = item.checkGuidance;
				const short = firstSentence(full);
				wrap.appendChild(manualLine('guidance', manualGuidanceOpen ? full : short));
				if (short !== full) {
					const moreBtn = manualButton('manual-guidance-more', manualGuidanceOpen ? 'Less guidance' : 'More guidance',
						() => { manualGuidanceOpen = !manualGuidanceOpen; render(); }, true);
					moreBtn.setAttribute('aria-expanded', manualGuidanceOpen ? 'true' : 'false');
					wrap.appendChild(moreBtn);
				}
			}
			if (occurrence) {
				wrap.appendChild(manualLine('walker-line', contentText('review.card.element', {
					index: manualOccurrenceIndex + 1, total: occurrences.length, label: occurrence.label || occurrence.target,
				})));
				if (occurrence.evidence) wrap.appendChild(manualLine('walker-line', occurrence.evidence));
			}

			const move = document.createElement('div');
			move.className = 'actions';
			if (occurrence) {
				move.appendChild(manualButton('manual-check-show', contentText('review.card.showElement'),
					() => send('manual-check-show', { findingId: item.id, occurrenceId: occurrence.id })));
			}
			if (occurrences.length > 1) {
				move.appendChild(manualButton('manual-check-occurrence', contentText('review.card.nextOccurrence'), () => {
					manualOccurrenceIndex = (manualOccurrenceIndex + 1) % occurrences.length;
					const nextOccurrence = occurrences[manualOccurrenceIndex];
					focusAfterRender = 'manual-check-occurrence';
					render();
					send('manual-check-show', { findingId: item.id, occurrenceId: nextOccurrence.id });
				}));
			}
			if (items.length > 1) {
				move.appendChild(manualButton('manual-check-next', contentText('review.card.nextCheck'), () => {
					manualCheckIndex = (manualCheckIndex + 1) % items.length;
					render();
				}));
			}
			if (move.childNodes.length) wrap.appendChild(move);

			const resolve = (outcome, extra) => {
				// Keeping it as a reminder or confirming it opens its note field.
				manualNoteItemId = outcome === 'manual' || outcome === 'finding' ? item.id : '';
				manualNoteDraft = manualNoteItemId ? String(item.note || '') : null;
				send('resolve-check', Object.assign({ findingId: item.id, outcome }, extra || {}));
			};
			const actions = document.createElement('div');
			actions.className = 'actions';
			actions.appendChild(manualButton('resolve-no-issue', contentText('review.outcome.noIssue'), () => resolve('no-issue')));
			actions.appendChild(manualButton('resolve-manual', contentText('review.outcome.manualShort'), () => resolve('manual')));
			if (!item.advisory) {
				actions.appendChild(manualButton('resolve-finding', contentText('review.outcome.finding'), () => resolve('finding')));
			}
			wrap.appendChild(actions);

			const scoped = document.createElement('div');
			scoped.className = 'actions';
			if (occurrence && occurrences.length > 1) {
				scoped.appendChild(manualButton('resolve-no-issue-element', contentText('review.card.noIssueElement'),
					() => resolve('no-issue', { scope: 'element', occurrenceId: occurrence.id }), true));
			}
			if (item.samplePages > 0) {
				scoped.appendChild(manualButton('resolve-no-issue-sample', contentText('review.card.noIssueSample', { count: item.samplePages + 1 }),
					() => resolve('no-issue', { scope: 'sample' }), true));
			}
			if (items.length > 1) {
				scoped.appendChild(manualButton('resolve-rest', contentText('review.card.markRest', { count: items.length }),
					() => send('resolve-rest', { findingIds: items.map(entry => entry.id) }), true));
			}
			if (scoped.childNodes.length) wrap.appendChild(scoped);
		}

		if (list.undo && list.undo.count > 0) {
			const undoRow = document.createElement('div');
			undoRow.className = 'actions';
			undoRow.appendChild(manualButton('undo-rest', contentText('review.card.undoRest', { count: list.undo.count }),
				() => send('undo-rest', {}), true));
			wrap.appendChild(undoRow);
		}

		if (list.otherPages > 0) {
			wrap.appendChild(manualLine('walker-line', list.otherPages === 1
				? contentText('review.card.otherPagesOne')
				: contentText('review.card.otherPages', { count: list.otherPages })));
			// A rested check already offers the next sample page beside the
			// movement controls; before then it rides with this line.
			if (payload.samplePageCount > 1 && !checkAtRest()) {
				const row = document.createElement('div');
				row.className = 'actions';
				row.appendChild(makeNextPageButton());
				wrap.appendChild(row);
			}
		}

		if (decided.length) {
			const toggle = manualButton('manual-decided', manualDecidedOpen
				? contentText('review.card.hideDecided')
				: contentText('review.card.showDecided', { count: decided.length }),
			() => { manualDecidedOpen = !manualDecidedOpen; focusAfterRender = 'manual-decided'; render(); }, true);
			toggle.setAttribute('aria-expanded', manualDecidedOpen ? 'true' : 'false');
			wrap.appendChild(toggle);
			if (manualDecidedOpen) {
				const outcomeLabels = {
					'no-issue': contentText('review.outcome.noIssue'),
					manual: contentText('review.outcome.manualShort'),
					finding: contentText('review.outcome.finding'),
				};
				const listEl = document.createElement('ul');
				listEl.className = 'decided-list';
				decided.forEach(entry => {
					const li = document.createElement('li');
					li.textContent = contentText('review.card.decidedLine', {
						description: entry.description, outcome: outcomeLabels[entry.outcome] || entry.outcome,
					});
					listEl.appendChild(li);
				});
				wrap.appendChild(listEl);
			}
		}
		return wrap;
	}

	// A strip control the auditor types into, whose caret a rebuild keeps.
	function typedStripControl(el) {
		return el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type === 'text');
	}

	// Controls that live outside the rebuilt body (the undo in the status row,
	// the shell itself) keep focus across a refresh. A refresh that hides the
	// focused control puts focus on the card, never on an answer button, so a
	// stray Enter cannot record an answer the auditor did not choose.
	function render() {
		const held = shadow && bodyEl && shadow.activeElement && !bodyEl.contains(shadow.activeElement)
			? shadow.activeElement : null;
		renderBody(!!held);
		if (!held || !cardEl) return;
		if (held.isConnected && !held.hidden) {
			if (shadow.activeElement !== held) held.focus();
		} else if (!shadow.activeElement || shadow.activeElement === held) {
			cardEl.focus();
		}
	}

	function renderBody(focusHeldOutside) {
		if (!cardVisible || !payload) return;
		ensureHost();
		// A stored theme change arrives as a fresh payload, so the resolved
		// scheme is re-checked on every render; applyScheme rewrites the
		// stylesheet only when the resolution actually moved.
		applyScheme();
		// The short-window card's open state moves the host as well as the body.
		positionHost();
		// A card:update rebuilds the body; remember which button the auditor
		// was on (by its verb, since the button set can change when
		// naAllowed does) so focus can be put back afterwards — otherwise
		// every answer or update silently drops focus to the page.
		const priorVerb = !focusHeldOutside && shadow.activeElement && shadow.activeElement.dataset ? shadow.activeElement.dataset.verb : '';
		// The record form lists many checks under one verb, so its buttons
		// are found again by the check they name.
		const priorTargetId = priorVerb && shadow.activeElement.dataset.targetId ? shadow.activeElement.dataset.targetId : '';
		// Mid-typing rebuilds (any session write refreshes the card) must
		// never eat the wording draft: carry the field's value, caret and focus
		// across the rebuild.
		const priorWordingEl = shadow.activeElement && shadow.activeElement.dataset && shadow.activeElement.dataset.role === 'card-wording'
			? shadow.activeElement : null;
		const priorWording = priorWordingEl
			? { start: priorWordingEl.selectionStart, end: priorWordingEl.selectionEnd }
			: null;
		// Exclude the wording textarea here so priorWording owns its typed draft
		// across mid-typing rebuilds.
		const priorStripEl = !priorWordingEl && shadow.activeElement && shadow.activeElement.dataset && shadow.activeElement.dataset.stripControl
			? shadow.activeElement : null;
		const priorStrip = priorStripEl
			? {
				role: priorStripEl.dataset.role,
				start: typedStripControl(priorStripEl) ? priorStripEl.selectionStart : null,
				end: typedStripControl(priorStripEl) ? priorStripEl.selectionEnd : null,
			}
			: null;
		const cardHadFocus = !!shadow.activeElement && !focusHeldOutside;
		bodyEl.innerHTML = '';
		bodyEl.className = 'body';

		// Collapse and the failing detail strip are the two states that move
		// when they change; the flags are consumed by the render that draws
		// them, so a later rebuild of the same state is still.
		const collapsedNow = isCollapsed();
		if (collapsedNow !== lastCollapsed) {
			revealPill = true;
			lastCollapsed = collapsedNow;
		}
		syncUndoButton();

		// A very short window: the bar, or the open card that fills the window.
		const compact = isCompact();
		cardEl.classList.toggle('compact', compact);
		cardEl.classList.toggle('compact-closed', compact && !compactOpen);
		cardEl.classList.toggle('compact-open', compact && compactOpen);
		if (compact && !compactOpen) {
			cardEl.classList.remove('collapsed');
			const bar = document.createElement('div');
			bar.className = 'header';
			bar.appendChild(buildBarText());
			bar.appendChild(makeCompactToggle());
			bar.appendChild(makeCompactMoveButton());
			bar.appendChild(makeTurnOffButton());
			bodyEl.appendChild(bar);
			if (priorVerb) {
				const same = bodyEl.querySelector(`button[data-verb="${priorVerb}"]`)
					|| bodyEl.querySelector('button[data-verb="compact-toggle"]');
				if (same) same.focus();
			}
			return;
		}

		// Collapsed: the pill stays in the same corner. The shell, its
		// live region and the card keys stay exactly where they are — only the
		// body changes.
		if (collapsedNow && !compact) {
			cardEl.classList.add('collapsed');
			const pill = buildPill();
			if (revealPill) {
				pill.classList.add('reveal');
				revealPill = false;
			}
			bodyEl.appendChild(pill);
			if (priorVerb) {
				const expand = bodyEl.querySelector('button[data-verb="expand-card"]');
				if (expand) expand.focus();
			}
			return;
		}
		cardEl.classList.remove('collapsed');
		if (revealPill) {
			bodyEl.classList.add('reveal');
			revealPill = false;
		}

		// A compact header row on every step type, so the card can be
		// left — open the panel, or collapse the card to its pill. The strip
		// itself is the drag handle; its buttons sit at the trailing edge.
		const header = document.createElement('div');
		header.className = 'header';
		// The open short-window card's header has room for its disclosure,
		// the check's name and Move only. Open panel joins the body instead:
		// first on a step that points at the panel, and on a check after the
		// work and before the hint lines, which name it as above them.
		const panelFirst = !isCheckStep() || !!payload.sweepActive || !!payload.reflow320;
		if (compact) {
			header.appendChild(makeCompactToggle());
			header.appendChild(buildBarText());
			header.appendChild(makeCompactMoveButton());
			bodyEl.appendChild(header);
			if (panelFirst) bodyEl.appendChild(makeHeaderButton('open-panel', 'Open panel'));
			bodyEl.appendChild(makeTurnOffButton());
		} else {
			attachDragHandle(header);
			const headerActions = document.createElement('div');
			headerActions.className = 'header-actions';
			headerActions.appendChild(makeHeaderButton('open-panel', 'Open panel'));
			headerActions.appendChild(makeMoveButton());
			headerActions.appendChild(makeCollapseButton());
			headerActions.appendChild(makeTurnOffButton());
			header.appendChild(headerActions);
			bodyEl.appendChild(header);
		}

		// The 320 px reflow walkthrough: while the view is armed, the page in
		// front of the auditor is the narrow window and the card shows the
		// check they are on, nothing else. Advancing records nothing — the
		// walkthrough is a reading order, not an answer. Logging a failure
		// needs the panel's finding form, which the button says and opens.
		if (payload.reflow320) {
			const walkthrough = payload.reflow320;
			const counter = document.createElement('p');
			counter.className = 'progress';
			counter.textContent = `Check ${walkthrough.stepIndex + 1} of ${walkthrough.stepCount}`;
			bodyEl.appendChild(counter);

			const prompt = document.createElement('h2');
			prompt.className = 'question';
			prompt.textContent = walkthrough.step.prompt;
			bodyEl.appendChild(prompt);

			const walkthroughActions = document.createElement('div');
			walkthroughActions.className = 'actions';
			walkthroughActions.appendChild(makeVerbButton('reflow320-log', 'Log a finding'));
			walkthroughActions.appendChild(makeVerbButton('reflow320-next', 'Looks fine – next check'));
			bodyEl.appendChild(walkthroughActions);

			const panelNote = document.createElement('p');
			panelNote.className = 'hint';
			panelNote.textContent = 'Log a finding opens the panel.';
			bodyEl.appendChild(panelNote);

			if (priorVerb) {
				const same = bodyEl.querySelector(`button[data-verb="${priorVerb}"]`) || bodyEl.querySelector('button');
				if (same) same.focus();
			}
			return;
		}

		const isCheck = isCheckStep();
		const minimal = isMinimal();

		// The failing detail strip appears in place when the answer lands, and
		// only then; the flag is consumed by the render that draws it.
		const failingNow = !!(isCheck && payload.failing);
		if (failingNow !== lastFailing) {
			revealDetail = failingNow;
			lastFailing = failingNow;
		}

		// The Full card counts like the panel: stage and check, then the
		// walkthrough-wide answered count. The minimal card carries one
		// stage-scoped line instead: a stage is a goal the auditor can finish,
		// and its count visibly moves.
		// The open short-window header carries the count instead.
		if (!compact && !minimal) {
			const progress = document.createElement('p');
			progress.className = 'progress';
			const answered = `${payload.progress.answered} of ${payload.progress.total} checks answered`;
			progress.textContent = payload.position ? `${payload.position} – ${answered}` : answered;
			bodyEl.appendChild(progress);
		} else if (!compact && isCheck && payload.stageProgress && payload.stageProgress.total > 0) {
			const stageLine = document.createElement('p');
			stageLine.className = 'progress';
			stageLine.textContent = `This stage: ${payload.stageProgress.answered} of ${payload.stageProgress.total} answered`;
			bodyEl.appendChild(stageLine);
		}

		// The question line is plain text: every spoken outcome (including
		// the next check after answer-and-advance) arrives from the worker
		// through the persistent status region below, so a rebuild can never
		// destroy a live region mid-announcement.
		const question = document.createElement('h2');
		question.className = 'question';
		question.textContent = payload.questionText;
		bodyEl.appendChild(question);

		// While the decision is open the answer is the only thing the check
		// asks for, so its row sits directly under the question. Guidance, the
		// element walker and the suggested checks read beneath it.
		const answerHost = document.createElement('div');
		answerHost.className = 'answer-host';
		if (isCheck) bodyEl.appendChild(answerHost);
		const answerTarget = isCheck ? answerHost : bodyEl;

		// Cursor-aware guidance — what to look at on this
		// element for this check. One sentence; More opens the fuller tip.
		if (isCheck && (payload.questionId || '') !== guidanceQuestionId) {
			guidanceQuestionId = payload.questionId || '';
			guidanceOpen = false;
			noteHintDismissed = false;
			captureChoiceOpen = false;
			changeAnswerOpen = false;
			manualCheckIndex = 0;
			manualGuidanceOpen = false;
			manualOccurrenceIndex = 0;
			manualItemId = '';
			manualDecidedOpen = false;
			manualNoteItemId = '';
			manualNoteDraft = null;
			closeCombinationForm();
			closeRecordForm(true);
			reasonDraft = null;
		}
		// The record form belongs to a check the auditor can answer here.
		if (recordOpen && (!isCheck || payload.sweepActive)) closeRecordForm(true);
		const combinations = isCheck && payload.combinations ? payload.combinations : null;
		// A saved combination arriving on the payload closes its form; the
		// auditor goes on to the answer, or back to Add when already answered.
		if (pendingCombinationKey && combinations && Array.isArray(combinations.gaps)
			&& combinations.gaps.some(gap => combinationKeyOf(gap.browser, gap.assistiveTech) === pendingCombinationKey
				&& combinationDraft && String(gap.reason || '') === combinationDraft.reason.replace(/\s+/g, ' ').trim())) {
			closeCombinationForm();
			if (cardHadFocus) focusAfterRender = answerRowVisible() ? 'yes' : 'add-combination';
		}
		if (!combinations || !combinations.offered) closeCombinationForm();
		if (!(isCheck && payload.notTested)) reasonDraft = null;
		const reasonStripNow = isCheck && payload.notTested ? payload.notTested.questionId : '';
		const reasonStripOpened = !!reasonStripNow && reasonStripNow !== reasonStripQuestionId;
		reasonStripQuestionId = reasonStripNow;

		// A check whose stage is being swept page by page is panel-first: the
		// sweep's per-page ticks are Scanner-internal, and answers are written
		// only when the auditor confirms the sweep review. Render just the step
		// label (above) and the sweep notice — no answer row, walker strip,
		// detail strip, quick-N/A, manual-check block, Change answer or
		// card-key hints (all nulled in the payload, so the answer/walker/
		// capture keys are inert too). The header's Open
		// panel button is the single opener, so the notice names it instead of
		// the body duplicating it.
		if (payload.sweepActive) {
			if (payload.nextLine) {
				const line = document.createElement('p');
				line.className = 'next-line';
				line.textContent = payload.nextLine;
				bodyEl.appendChild(line);
			}
			const openHint = document.createElement('p');
			openHint.className = 'hint';
			openHint.textContent = 'Continue in the panel – use Open panel above.';
			bodyEl.appendChild(openHint);
			// Restore focus like the normal path — an update must not drop focus
			// to the page if the card already held it.
			if (priorVerb) {
				const same = bodyEl.querySelector(`button[data-verb="${priorVerb}"]`) || bodyEl.querySelector('button');
				if (same) same.focus();
			}
			return;
		}

		if (isCheck && !minimal && payload.guidance) {
			const guidance = document.createElement('p');
			guidance.className = 'guidance';
			guidance.textContent = payload.guidance;
			bodyEl.appendChild(guidance);
			if (payload.guidanceMore && payload.guidanceMore !== payload.guidance) {
				const moreBtn = document.createElement('button');
				moreBtn.type = 'button';
				moreBtn.textContent = guidanceOpen ? 'Less guidance' : 'More guidance';
				moreBtn.dataset.verb = 'guidance-more';
				moreBtn.classList.add('ghost');
				moreBtn.setAttribute('aria-expanded', guidanceOpen ? 'true' : 'false');
				moreBtn.tabIndex = -1;
				moreBtn.addEventListener('click', () => { guidanceOpen = !guidanceOpen; render(); });
				bodyEl.appendChild(moreBtn);
				if (guidanceOpen) {
					const more = document.createElement('p');
					more.className = 'guidance-more';
					more.textContent = payload.guidanceMore;
					bodyEl.appendChild(more);
				}
			}
		}

		// The instance strip — walk the detected instances
		// of the check's element kinds without opening the panel. Counts are
		// live detections and never a claim of completeness. The minimal
		// card replaces the strip with one Show-next-element control: E rolls
		// through every detected instance of every type; the worker announces
		// only the swept-everything cue, never a per-move position line,
		// instead of the card printing counts.
		if (isCheck && payload.walker && payload.walker.types.length) {
			if (minimal) {
				const row = document.createElement('div');
				row.className = 'actions';
				// "Show next element" — the
				// button starts on no element (the first press shows the first
				// instance), so "Next element" misled; it shows/outlines, it does
				// not focus, so no "focus" wording either.
				row.appendChild(makeVerbButton('walker-advance', 'Show next element'));
				// The next sample page sits beside the movement control, on a
				// multi-page sample, once the check has come to rest.
				if (payload.samplePageCount > 1 && checkAtRest()) row.appendChild(makeNextPageButton());
				bodyEl.appendChild(row);
			} else {
				bodyEl.appendChild(buildWalkerStrip(payload.walker));
			}
		} else if (isCheck && payload.samplePageCount > 1 && checkAtRest()) {
			// A rested check with nothing to walk still offers the next sample
			// page — the button rides where the movement controls would sit.
			const row = document.createElement('div');
			row.className = 'actions';
			row.appendChild(makeNextPageButton());
			bodyEl.appendChild(row);
		}

		// Milestone steps are panel-first: the card never
		// offers answers on them — one line of what happens next, with the
		// header's Open panel button as the single opener.
		if (!isCheck && payload.nextLine) {
			const line = document.createElement('p');
			line.className = 'next-line';
			line.textContent = payload.nextLine;
			bodyEl.appendChild(line);
		}

		// The scan's suggested manual checks sit above the answer row: do the
		// suggested checks, then answer the question underneath.
		const manualList = isCheck ? payload.manualCheckItems : null;
		if (manualList && (manualList.items.length || (manualList.decided || []).length || manualList.otherPages > 0 || manualList.undo)) {
			bodyEl.insertBefore(buildManualCheckBlock(manualList), answerHost);
		}

		if (isCheck && payload.answer) {
			const answered = document.createElement('p');
			answered.className = 'answered';
			const answerLabel = { yes: contentText('answer.yes'), no: contentText('answer.no'), na: contentText('answer.na'), untested: contentText('answer.untested') }[payload.answer] || payload.answer;
			const reasonNeeded = payload.notTested && payload.notTested.needsReason && payload.notTested.questionId === payload.questionId;
			// The answer stays on one line with the word before its dash.
			const answeredValue = document.createElement('span');
			answeredValue.className = 'answered-value';
			answeredValue.textContent = contentText('guided.record.answered', { answer: answerLabel });
			answered.appendChild(answeredValue);
			if (reasonNeeded) answered.appendChild(document.createTextNode(` – ${contentText('guided.untested.reasonNeeded')}`));
			answerTarget.appendChild(answered);
			// A rested check offers Change answer beside its answer
			// line. A revealed follow-up keeps the answer row live (it answers
			// the follow-up), so Change answer is offered only when the check
			// has truly come to rest.
			if (!payload.followUpText && !changeAnswerOpen) {
				const changeRow = document.createElement('div');
				changeRow.className = 'actions';
				const changeBtn = document.createElement('button');
				changeBtn.type = 'button';
				changeBtn.textContent = 'Change answer';
				changeBtn.dataset.verb = 'change-answer';
				// A correction sits beside the answer line, not level with the
				// step's own action (GHOST_VERBS).
				changeBtn.classList.add('ghost');
				changeBtn.tabIndex = -1;
				changeBtn.addEventListener('click', () => { changeAnswerOpen = true; render(); });
				changeRow.appendChild(changeBtn);
				answerTarget.appendChild(changeRow);
			}
		}

		// A revealed, unanswered follow-up question is where the next answer
		// will land (the worker retargets it) — show its text, or the auditor
		// would be answering a question they cannot read.
		if (isCheck && payload.followUpText) {
			const followUp = document.createElement('p');
			followUp.className = 'question';
			followUp.textContent = `Follow-up: ${payload.followUpText}`;
			answerTarget.appendChild(followUp);
		}

		// A failing answer opens the detail strip — evidence
		// is added at the point of testing, then the auditor moves on.
		if (isCheck && payload.failing) {
			answerTarget.appendChild(buildDetailStrip());
		}

		// An untested answer opens the reason strip in the same place.
		if (isCheck && payload.notTested) {
			answerTarget.appendChild(buildReasonStrip(payload.notTested));
		}

		// Combinations already recorded read above the answer row, so the
		// auditor answers knowing what is held.
		if (combinations && combinations.offered && Array.isArray(combinations.gaps)) {
			combinations.gaps.forEach(gap => {
				const line = document.createElement('p');
				line.className = 'answered';
				line.textContent = ScannerContent.text('guided.combination.gapLine', { phrase: gap.phrase });
				answerTarget.appendChild(line);
			});
		}

		// Quick N/A: offered only after the sample is fully
		// scanned; the tester still confirms the detector-led suggestion.
		if (isCheck && !payload.answer && payload.naAllowed && payload.naSuggestion) {
			const naRow = document.createElement('div');
			naRow.className = 'walker';
			const naLine = document.createElement('p');
			naLine.className = 'walker-line';
			naLine.textContent = payload.naSuggestion;
			naRow.appendChild(naLine);
			const naBtn = document.createElement('button');
			naBtn.type = 'button';
			naBtn.textContent = contentText('guided.na.quickAction');
			naBtn.dataset.verb = 'quick-na';
			naBtn.tabIndex = -1;
			naBtn.addEventListener('click', () => send('quick-na'));
			naBtn.setAttribute('aria-describedby', 'card-quick-na-hint');
			naRow.appendChild(naBtn);
			const naHint = document.createElement('p');
			naHint.className = 'hint';
			naHint.id = 'card-quick-na-hint';
			naHint.textContent = contentText('guided.na.quickHint');
			naRow.appendChild(naHint);
			answerTarget.appendChild(naRow);
		}

		// The keyboard stage's recording control joins the
		// card on its brief and review steps, with the consequence stated
		// before activation (etiquette contract — only this explicit start
		// moves keyboard focus).
		if (!isCheck && payload.recording) {
			const recRow = document.createElement('div');
			recRow.className = 'walker';
			const recLine = document.createElement('p');
			recLine.className = 'walker-line';
			const recActive = !!payload.recording.active;
			recLine.textContent = recActive
				? ScannerContent.text('tab.recording') + ' – press Tab to walk the page.'
				: contentText('guided.recording.startedOnPage');
			recRow.appendChild(recLine);
			const recBtn = document.createElement('button');
			recBtn.type = 'button';
			recBtn.textContent = recActive ? 'Stop recording tab stops' : 'Start recording tab stops';
			recBtn.dataset.verb = 'toggle-recording';
			recBtn.tabIndex = -1;
			// The recorder state travels with the verb: the worker has to know a
			// stop from a start before its first await, so it can open the panel
			// on this click's own user gesture (service-worker.js).
			recBtn.addEventListener('click', () => send('toggle-recording', { recordingActive: recActive }));
			recRow.appendChild(recBtn);
			bodyEl.appendChild(recRow);
		}

		// Review-lite — when the stage's recorder collected
		// no flags and no evidence (computed worker-side from the same data
		// the panel review renders), the review step can be passed from the
		// card. A review WITH evidence keeps pointing at the panel.
		if (payload.stepType === 'review' && payload.reviewLite && payload.reviewLite.offer) {
			const liteLine = document.createElement('p');
			liteLine.className = 'walker-line';
			liteLine.textContent = payload.reviewLite.line || 'Nothing was recorded for this stage – there is nothing to review here.';
			bodyEl.appendChild(liteLine);
		}

		const actions = document.createElement('div');
		actions.className = 'actions';
		if (isCheck) actions.classList.add('answer-row');
		let buttons;
		if (isCheck) {
			// Yes / No / N-A answer the question asked, mirroring the panel's
			// radios, the 1/2/3 keys beside them and the global answer
			// commands — every input surface speaks the question's vocabulary,
			// and the failOn mapping to a pass or fail stays under the hood.
			// No Next button:
			// answer-and-advance moves on by itself, and the rebindable
			// go-to-next-check command covers deliberate skips. An
			// answered check hides the row until Change answer reopens it.
			buttons = answerRowVisible()
				? [['yes', contentText('answer.yes')], ['no', contentText('answer.no')]]
					.concat(payload.naAllowed ? [['na', contentText('answer.na')]] : [], [['untested', contentText('answer.untested')]])
				: [];
		} else {
			// A stage brief the auditor does not need to read
			// never forces the panel open — Continue advances past it (the
			// brief's full content stays panel-side). A review step offers
			// Continue only when review-lite found nothing to triage.
			// The header's Open panel button is the single
			// opener; the body never repeats it.
			buttons = [];
			if (payload.kind === 'stage-brief' || (payload.stepType === 'review' && payload.reviewLite && payload.reviewLite.offer)) {
				buttons.push(['continue-step', 'Continue to the next step']);
			}
		}
		buttons.forEach(([verb, label]) => actions.appendChild(makeVerbButton(verb, label)));
		if (buttons.length) (isCheck ? answerHost : bodyEl).appendChild(actions);

		// A combination not tested is a correction-weight action under the
		// answer row: recorded before or after a Yes or No, it never competes
		// with the answer itself.
		if (combinations && combinations.offered) {
			if (combinationFormOpen) {
				answerHost.appendChild(buildCombinationForm(combinations));
			} else {
				const addRow = document.createElement('div');
				addRow.className = 'actions';
				addRow.appendChild(makeLocalButton('add-combination', contentText('guided.combination.add'), () => {
					closeRecordForm(true);
					combinationFormOpen = true;
					focusAfterRender = 'combo-browser';
					render();
				}));
				answerHost.appendChild(addRow);
			}
		}

		// The record-for-another-check row is a secondary control on every check, in
		// both styles, with its form opening beneath it.
		if (isCheck && recordAvailable()) {
			const recordRow = document.createElement('div');
			recordRow.className = 'actions';
			const recordBtn = makeLocalButton('record-open', contentText('guided.record.open'), toggleRecordForm);
			applyKeyHints(recordBtn, 'record-open');
			recordBtn.setAttribute('aria-expanded', recordOpen ? 'true' : 'false');
			if (recordOpen) recordBtn.setAttribute('aria-controls', 'card-record-form');
			recordRow.appendChild(recordBtn);
			answerHost.appendChild(recordRow);
			if (recordOpen) answerHost.appendChild(buildRecordForm());
		}

		// The one-action undo is not built here: it lives on the persistent
		// shell beside the outcome line (syncUndoButton), where it sits next to
		// the sentence reporting what it would reverse.

		// Shortcut hint lines are settings-gated (cardShortcutHints, worker
		// default true). On non-compact cards, visible buttons already carry
		// .key-chip badges so the Card keys prose line is suppressed; compact
		// cards hide .key-chip and render the Card keys line naming only live
		// keys (keys whose buttons minimal does not show — Shift+E, T, F — are
		// inert and stay unlisted, Dragon rule).
		const hintsOn = payload.shortcutHints !== false;
		const keyHints = entries => entries.filter(([id]) => cardKey(id)).map(([id, what]) => [cardKey(id), what]);
		function appendHints(parts, prefix = '') {
			if (!parts.length) return;
			const hint = document.createElement('p');
			hint.className = 'hint';
			hint.textContent = prefix;
			parts.forEach(([key, what], index) => {
				if (index) hint.append(', ');
				hint.append(ScannerPalette.keyCap(document, key), ' ' + what);
			});
			bodyEl.appendChild(hint);
		}
		const answerHints = () => (answerRowVisible()
			? keyHints([['yes', 'yes'], ['no', 'no']].concat(payload.naAllowed ? [['na', 'N/A']] : [], [['untested', 'could not test']]))
			: []);
		if (hintsOn && !minimal) {
			if (isCheck && compact) {
				// The answer keys are only live while the answer row shows
				// — a rested check documents none of them.
				const keyParts = answerHints();
				if (payload.walker) {
					keyParts.push(...keyHints([['walker-next', contentText('walker.hint.next')], ['walker-prev', 'previous']]));
					if (payload.walker.types.length > 1) keyParts.push(...keyHints([['walker-type', 'element type']]));
					keyParts.push(...keyHints([['walker-focus', contentText('walker.hint.focus')]]));
				}
				if (payload.failing) keyParts.push(...keyHints([['capture-evidence', 'capture'], ['capture-area', 'area'], ['wording', 'report wording']]));
				if (recordAvailable()) keyParts.push(...keyHints([['record-open', 'record for another check']]));
				appendHints(keyParts, 'Card keys: ');
			}
			if (isCheck) {
				// The global commands' real bindings, read from Chrome by the
				// worker and put on the payload. A command the auditor has not
				// bound (or has unbound) is left out entirely, so the card never
				// names a key that does nothing.
				appendHints(COMMAND_HINTS.map(([command, what]) => [commandKey(command), what]).filter(([key]) => key));
			}
		} else if (hintsOn && minimal && isCheck && compact) {
			const keyParts = answerHints();
			if (payload.walker && payload.walker.types.length) keyParts.push(...keyHints([['walker-next', 'show next element']]));
			if (payload.failing) keyParts.push(...keyHints([['capture-evidence', 'capture'], ['capture-area', 'area'], ['wording', 'report wording']]));
			if (recordAvailable()) keyParts.push(...keyHints([['record-open', 'record for another check']]));
			appendHints(keyParts, 'Card keys: ');
		}

		// While announcements are quiet the card speaks only when asked, so it
		// carries the panel's Read the current step button: the repeat
		// shortcut has no default key, and a voice-control user needs a
		// control to name.
		if (payload.quiet) bodyEl.appendChild(makeHeaderButton('repeat-instruction', 'Read the current step'));

		// The way into the card belongs on both styles: the auditor who has not
		// found it is on the minimal card by default. It stands down while the
		// card holds focus (the .has-focus rule), so the working state carries
		// no extra row.
		if (hintsOn) {
			const focusHint = document.createElement('p');
			focusHint.className = 'hint focus-hint';
			const focusKey = commandKey('guided-focus-card');
			if (focusKey) focusHint.append('Press ', ScannerPalette.keyCap(document, focusKey), ' to move keyboard focus into this card.');
			else focusHint.textContent = contentText('card.focusUnbound');
			bodyEl.appendChild(focusHint);
		}

		if (compact && !panelFirst) {
			const firstHint = Array.from(bodyEl.children).find(el => el.classList.contains('hint'));
			bodyEl.insertBefore(makeHeaderButton('open-panel', 'Open panel'), firstHint || null);
		}

		// Restore focus to the same verb's button after a rebuild — but only
		// if the card already held focus, so an update never steals focus
		// from the page.
		const focusTarget = focusAfterRender;
		focusAfterRender = '';
		const byRole = role => bodyEl.querySelector(`[data-verb="${role}"], [data-role="${role}"]`);
		if (focusTarget && byRole(focusTarget)) {
			byRole(focusTarget).focus();
		} else if (priorStrip && byRole(priorStrip.role)) {
			const stripEl = byRole(priorStrip.role);
			stripEl.focus();
			if (priorStrip.start !== null) {
				try { stripEl.setSelectionRange(priorStrip.start, priorStrip.end); } catch (err) { /* best effort */ }
			}
		} else if (reasonStripOpened && cardHadFocus && byRole('card-reason')) {
			// Choosing the untested answer puts the keyboard in the reason it
			// now needs.
			byRole('card-reason').focus();
		} else if (priorWording) {
			const wordingEl = bodyEl.querySelector('textarea[data-role="card-wording"]');
			if (wordingEl) {
				wordingEl.focus();
				try { wordingEl.setSelectionRange(priorWording.start, priorWording.end); } catch (err) { /* best effort */ }
			}
		} else if (priorVerb) {
			// The answer row may be absent on this step (milestones carry
			// no body actions), so fall back through the toggle's other half
			// (tag/untag swap places when the write lands), then the connected
			// actions row, then any card button.
			const partner = VERB_PARTNERS[priorVerb];
			const sameTarget = priorTargetId
				? Array.from(bodyEl.querySelectorAll(`button[data-verb="${priorVerb}"]`)).find(b => b.dataset.targetId === priorTargetId)
				: null;
			const same = sameTarget
				|| bodyEl.querySelector(`button[data-verb="${priorVerb}"]`)
				|| (partner ? bodyEl.querySelector(`button[data-verb="${partner}"]`) : null)
				// An answer takes its own button away (No opens the failing
				// strip, a rested check drops the row), so the keyboard goes
				// to the work left on the step and never to the header, where
				// Open panel is one keypress from another surface.
				|| (ANSWER_VERBS.includes(priorVerb) ? stepWorkTarget() : null)
				|| (actions.isConnected ? actions.querySelector('button') : null)
				|| bodyEl.querySelector('button:not(.header-btn)')
				|| bodyEl.querySelector('button');
			if (same) same.focus();
		}
	}

	const ANSWER_VERBS = ['yes', 'no', 'na', 'untested'];

	/* The control that holds the work left on the step: the reason field of
	   an untested answer still waiting for one, the answer row (Yes, with No
	   and N/A beside it), then the step's primary action, then any other
	   control in the step body. Header controls and the undo beside the
	   outcome line are never it: the one leaves the walkthrough, the other
	   reverses the last action. Null when the step body has no control. */
	function stepWorkTarget() {
		if (!shadow) return null;
		const all = Array.from(shadow.querySelectorAll('button')).filter(b => !b.hidden);
		const stepButtons = all.filter(b => !b.classList.contains('header-btn') && b.dataset.verb !== 'undo');
		const reasonField = payload && payload.notTested && payload.notTested.needsReason
			? shadow.querySelector('textarea[data-role="card-reason"]') : null;
		return reasonField
			|| all.find(b => b.dataset.verb === 'yes')
			|| stepButtons.find(b => b.classList.contains('primary'))
			|| stepButtons[0]
			|| null;
	}

	// Card keys: they fire only while the card itself holds focus — they
	// cost nothing from Chrome's command budget and can never collide with
	// the page. A key acts only when its chord matches one of the card's
	// live bindings (payload.cardKeys, which may carry Ctrl, Alt or Shift);
	// every other chord passes through untouched. Attached ONCE to the
	// persistent shell; handlers read the current payload at event time.
	function attachCardKeyHandling() {
		// The verb each card key sends, or null where its button is not
		// showing — keys never outrun their visible controls (Dragon rule).
		const CARD_KEY_VERBS = {
			// The answer keys rest with their buttons when a check is answered.
			'yes': () => (answerRowVisible() ? 'yes' : null),
			'no': () => (answerRowVisible() ? 'no' : null),
			'na': () => (answerRowVisible() && payload.naAllowed ? 'na' : null),
			'untested': () => (answerRowVisible() ? 'untested' : null),
			// The minimal card has exactly one movement key: next element
			// advances through every detected instance (its visible button is
			// Next element). Previous, element type and focus belong to the
			// Full card, whose strip shows their buttons.
			'walker-next': () => {
				if (!payload.walker) return null;
				return isMinimal() ? 'walker-advance' : 'walker-next';
			},
			'walker-prev': () => (payload.walker && !isMinimal() ? 'walker-prev' : null),
			'walker-type': () => (payload.walker && !isMinimal() && payload.walker.types.length > 1 ? 'walker-type' : null),
			'walker-focus': () => (payload.walker && !isMinimal() ? 'walker-focus' : null),
			// Capture keys are active while the detail strip shows,
			// matching its visible buttons (the global Ctrl+Shift+E capture
			// works on any check regardless).
			'capture-evidence': () => (payload.failing ? 'capture-evidence' : null),
			'capture-area': () => (payload.failing ? 'capture-area' : null),
		};
		cardEl.addEventListener('keydown', event => {
			if (!payload) return;
			// Free text first: while a text field has focus, only Escape
			// keeps its card meaning — letters, digits, arrows and Enter belong
			// to the typing (the wording field's own Enter handler saves it;
			// Shift+Enter inserts a newline).
			const active = shadow.activeElement;
			// The persistent undo is hidden when there is nothing to undo, and a
			// hidden control is not somewhere focus can go. Strip form controls
			// join the buttons, so the reason and combination fields are
			// reachable from the keyboard.
			const all = Array.from(cardEl.querySelectorAll('button, [data-strip-control]')).filter(b => !b.hidden);
			const index = all.indexOf(active);
			// Every card control sits outside the page's tab order, so Tab
			// from a strip control would leave the card; it moves within it.
			if (event.key === 'Tab' && active && active.dataset && active.dataset.stripControl && !event.ctrlKey && !event.altKey && !event.metaKey) {
				event.preventDefault();
				all[(index + (event.shiftKey ? -1 : 1) + all.length) % all.length].focus();
				return;
			}
			// The panel's rule for which controls keep their character keys.
			const typing = ScannerKeyboard.ownsCharacterKeys(active);
			if (typing && event.key !== 'Escape') return;
			// Movement keys: a BARE arrow always roves between the card's
			// controls, on every button including Move card — one uniform
			// pattern, so no control swallows arrows and traps focus. Shift with an arrow nudges the CARD, and only
			// while the Move card button has focus, which is where the button's
			// own description says to press it. The shadow-boundary stops below
			// keep both off the page's listeners.
			const arrowNudge = {
				ArrowUp: [0, -MOVE_NUDGE],
				ArrowDown: [0, MOVE_NUDGE],
				ArrowLeft: [-MOVE_NUDGE, 0],
				ArrowRight: [MOVE_NUDGE, 0],
			};
			const onMoveButton = shadow.activeElement && shadow.activeElement.dataset
				&& shadow.activeElement.dataset.verb === 'move-card';
			if (onMoveButton && event.shiftKey && arrowNudge[event.key]) {
				event.preventDefault();
				const [dx, dy] = arrowNudge[event.key];
				if (isCompact()) {
					// The short-window card spans the width: up and down choose
					// its edge, and left and right have nowhere to take it.
					if (dy) compactVertical = dy < 0 ? 'top' : 'bottom';
				} else {
					const rect = host ? host.getBoundingClientRect() : { top: 0, left: 0 };
					const base = customPosition || { top: rect.top, left: rect.left };
					customPosition = clampCustomPosition(base.top + dy, base.left + dx);
				}
				dodged = false;
				positionHost();
				if (!moveKeyAnnounced && statusEl) {
					// A card-local polite status write, like the Open-panel
					// feedback — spoken on the first nudge only, so repeated
					// presses stay quiet; the worker owns every other write.
					moveKeyAnnounced = true;
					statusEl.textContent = 'Moving the card – hold Shift and press the arrow keys to move it, Escape returns focus.';
				}
			} else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
				event.preventDefault();
				all[(index + 1 + all.length) % all.length].focus();
			} else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
				event.preventDefault();
				all[(index - 1 + all.length) % all.length].focus();
			} else if (event.key === 'Escape' && recordOpen && active && active.closest && active.closest('[data-record-form]')) {
				// Escape in the record form closes it and returns focus to its
				// opener, as the panel's form does.
				event.preventDefault();
				closeRecordForm(true);
				focusAfterRender = 'record-open';
				render();
			} else if (event.key === 'Escape') {
				event.preventDefault();
				if (lastPageFocus && lastPageFocus.isConnected && lastPageFocus.focus) lastPageFocus.focus();
				else if (shadow.activeElement && shadow.activeElement.blur) shadow.activeElement.blur();
			} else if (isCheckStep() && bodyShown()) {
				// A collapsed card or a closed bar shows no step controls, so
				// every card key rests with the buttons it belongs to — keys
				// never outrun their visible controls (Dragon rule). Escape and
				// the arrows above still work: they are the card's own
				// navigation, not verbs.
				// Inside the record form the keys rest: its buttons answer the
				// chosen check, and a key there must not answer this one.
				if (active && active.closest && active.closest('[data-record-form]')) return;
				const action = ScannerKeyboard.actionFor(event, cardKeys());
				if (!action) return;
				if (action === 'record-open') {
					// Opens or closes the record form, like its button.
					if (recordAvailable()) {
						event.preventDefault();
						toggleRecordForm();
					}
					return;
				}
				if (action === 'wording') {
					// Focuses the report-wording field rather than sending a verb.
					const wordingEl = payload.failing ? cardEl.querySelector('textarea[data-role="card-wording"]') : null;
					if (wordingEl) {
						event.preventDefault();
						wordingEl.focus();
					}
					return;
				}
				const toVerb = CARD_KEY_VERBS[action];
				const verb = toVerb ? toVerb() : null;
				if (verb) {
					event.preventDefault();
					send(verb);
				}
			}
		});
		// Keys pressed while the card holds focus belong to the card alone:
		// stop them at the shadow boundary, or the page's own bubble-phase
		// hotkey listeners (single-key shortcuts are common) would act on
		// every card key and on every character typed into a text field.
		// Browser defaults — typing, Tab, scrolling — are untouched: only
		// propagation stops, after the card's own keydown handler has run.
		['keydown', 'keypress', 'keyup'].forEach(type => {
			cardEl.addEventListener(type, event => event.stopPropagation());
		});
		// Whether the card holds focus decides whether the way-in line is
		// worth a row. Moves between the card's own controls keep the class:
		// only focus leaving the card takes it off.
		cardEl.addEventListener('focusin', () => cardEl.classList.add('has-focus'));
		cardEl.addEventListener('focusout', event => {
			if (!event.relatedTarget || !cardEl.contains(event.relatedTarget)) cardEl.classList.remove('has-focus');
		});
	}

	// Corner dodging: if the page's focused element sits under the card, flip
	// vertically off the CHOSEN corner — never to a different corner,
	// so the auditor's Move card choice is respected — and return to the chosen
	// corner once it is clear again. Read-only observation — never touches the
	// page.
	function rectsOverlap(a, b) {
		return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
	}
	function onFocusIn(event) {
		if (!host || !host.isConnected) return;
		const el = event.target;
		if (!(el instanceof Element) || el === host) return;
		lastPageFocus = el;
		// A card standing at its full height covers the same band wherever it
		// sits, so flipping it only moves the covered element from one edge to
		// the other while resetting the card's own scroll position. Leave it
		// where the auditor put it; Move card and the drag route still work.
		// Full height is the viewport less the 16px margin at each edge — the
		// same bound the max-height rule applies.
		if (cardSize().height >= viewportSize().height - (CARD_EDGE_MARGIN * 2) - 1) return;
		try {
			const a = el.getBoundingClientRect();
			if (!dodged && rectsOverlap(a, host.getBoundingClientRect())) {
				// The focused element sits under the card — flip to the opposite
				// vertical edge of the chosen corner to uncover it.
				dodged = true;
				positionHost();
			} else if (dodged) {
				// Try returning to the chosen corner; only stay dodged if the
				// chosen corner would still overlap the focused element.
				dodged = false;
				positionHost();
				if (rectsOverlap(a, host.getBoundingClientRect())) {
					dodged = true;
					positionHost();
				}
			}
		} catch (err) { /* best effort */ }
	}
	document.addEventListener('focusin', onFocusIn, true);
	window.addEventListener('pagehide', event => {
		// A cached document cannot receive a settings-change message from the worker.
		if (event.persisted) {
			removeCard(false);
			document.getElementById(NOTICE_ID)?.remove();
		}
	});

	// The card never listens to extension storage: every session write would
	// otherwise carry the whole session, screenshots included, into the page's
	// renderer. AT-safe mode reaches the card as a card:hide message from the
	// worker, and a card:update whose payload carries atSafe removes it too.

	chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (!message || typeof message.type !== 'string' || !message.type.startsWith('card:')) return undefined;
		if (['card:show', 'card:update', 'card:hide'].includes(message.type) && typeof message.seq === 'number') {
			if (message.seq <= lastRenderSeq) {
				sendResponse({ ok: true, dropped: true });
				return undefined;
			}
			lastRenderSeq = message.seq;
		}
		switch (message.type) {
			case 'card:ping':
				sendResponse({ ok: true });
				return undefined;
			case 'card:show':
			case 'card:update': {
				if (turnOffPending) {
					sendResponse({ ok: true, dropped: true });
					return undefined;
				}
				const incoming = message.payload || payload;
				if (incoming?.runId !== payload?.runId || incoming?.questionId !== payload?.questionId) {
					wordingDraft = null;
					if (incoming?.runId !== payload?.runId) guidanceQuestionId = '';
				} else {
					const wording = shadow?.activeElement;
					if (wording?.dataset.role === 'card-wording' && wording.value !== wording.defaultValue) wordingDraft = wording.value;
					if (wordingDraft === (incoming?.wording || '')) wordingDraft = null;
				}
				payload = incoming;
				// The optimistic collapse stands until the worker's payload
				// agrees with it, so an unrelated update cannot flick the card
				// back open between the press and the worker's write.
				if (payload && collapsedOverride !== null && !!payload.collapsed === collapsedOverride) collapsedOverride = null;
				if (payload && payload.atSafe) removeCard();
				else {
					cardVisible = true;
					render();
				}
				sendResponse({ ok: true });
				return undefined;
			}
			case 'card:hide':
				removeCard();
				if (message.clearNotice) document.getElementById(NOTICE_ID)?.remove();
				sendResponse({ ok: true });
				return undefined;
			case 'card:notice':
				showCardNotice(message.text);
				sendResponse({ ok: true });
				return undefined;
			case 'card:announce': {
				// Command outcomes while the panel is closed, written into
				// the ONE persistent status region. The worker gates these on
				// quiet mode; a forced message (an explicitly requested
				// action's outcome) always arrives.
				if (statusEl) statusEl.textContent = String(message.text || '');
				sendResponse({ ok: !!statusEl });
				return undefined;
			}
			case 'card:status-clear': {
				// Silent walker moves clear stale status text (third-round
				// feedback) – the last announcement must not sit under the card
				// indefinitely. No announcement semantics; the persistent live
				// region is only emptied, never rebuilt.
				if (statusEl) statusEl.textContent = '';
				sendResponse({ ok: !!statusEl });
				return undefined;
			}
			case 'card:focus': {
				if (host && document.activeElement !== host) lastPageFocus = document.activeElement;
				// Entry focus prefers the work the auditor came to do: the
				// answer row (Yes, with No and N/A beside it), then the step's
				// primary action, then any other control in the step body. The
				// header comes last, and Open panel is skipped even there — the
				// command exists to put the keyboard INTO the walkthrough, and
				// landing it on the panel opener leaves that one keypress away
				// from another surface entirely.
				const all = shadow ? Array.from(shadow.querySelectorAll('button')).filter(b => !b.hidden) : [];
				// A collapsed card or a closed bar has one thing to do, so the
				// command lands on it: the auditor asked for the walkthrough,
				// and this is the control that brings it back.
				const expand = all.find(b => b.dataset.verb === 'expand-card')
					|| (isCompact() && !compactOpen ? all.find(b => b.dataset.verb === 'compact-toggle') : null);
				const btn = expand
					|| stepWorkTarget()
					|| all.find(b => b.dataset.verb !== 'open-panel')
					|| all[0];
				if (btn) btn.focus();
				sendResponse({ ok: !!btn });
				return undefined;
			}
			case 'card:conceal': {
				concealDepth += 1;
				if (host) host.style.setProperty('display', 'none', 'important');
				document.getElementById(NOTICE_ID)?.style.setProperty('visibility', 'hidden', 'important');
				// The worker conceals the card around captureVisibleTab — the
				// walker's self-removing outline must not end up in evidence
				// screenshots either.
				const outline = document.getElementById(WALKER_OUTLINE_ID);
				if (outline) outline.remove();
				sendResponse({ ok: true });
				return undefined;
			}
			case 'card:reveal':
				if (concealDepth > 0) concealDepth -= 1;
				if (concealDepth === 0) {
					if (host) host.style.removeProperty('display');
					document.getElementById(NOTICE_ID)?.style.removeProperty('visibility');
				}
				sendResponse({ ok: true });
				return undefined;
			default:
				return undefined;
		}
	});
}());
