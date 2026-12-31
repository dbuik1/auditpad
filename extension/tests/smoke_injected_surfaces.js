'use strict';

/* Smoke test for the Scanner's injected surfaces — the on-page walkthrough
   card (extension/content/card.js) and the capture annotation overlay
   (extension/content/content-script.js and extension/content/helpers.js).
   Run with: node extension/tests/smoke_injected_surfaces.js

   These three surfaces render into an arbitrary host page, so they cannot
   use the panel's custom properties, cannot load a web font, and cannot
   inherit anything. Their anatomy is therefore written out as literals, and
   nothing but a focused test keeps those literals on the shared scale and
   their colours on the shared palette. What is asserted here:

   - every colour comes from shared/palette.js — no hex literal survives in
     any of the three injected files;
   - the card is the level-2 injected surface: a hairline boundary, its one
     kept drop shadow (it really does layer over a page), one column gap
     instead of a stack of bottom margins, and the two button weights;
   - the persistent live region stays a direct child of the card shell,
     outside the rebuilt body, so no gap rule can hide or reveal it;
   - the annotation card drawn into captures is the light overlay set: a
     1px measured boundary, no shadow, the system font stack, pill badge
     chips and a code strip that carries its own label colour;
   - the area-selection banner is the suite's inverse banner pair.

   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. */

const path = require('path');
const fs = require('fs');
const { stripJsComments } = require('../../tests/js/helpers/source-text.js');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

const EXT = path.join(__dirname, '..');
const palette = require(path.join(EXT, 'shared', 'palette.js'));

// ---------------------------------------------------------------------------
// 1. Colour ownership
// ---------------------------------------------------------------------------

// The card is themed, so its colours arrive as two complete named sets. Both
// have to carry every role — a half-themed role would render one scheme with
// the other's colour in it.
const CARD_ROLES = ['bg', 'surface', 'text', 'textMuted', 'border', 'borderStrong',
	'outerBorder', 'shadow', 'ring', 'ringOutline', 'answered', 'accentFill', 'textOnAccent',
	'accentHoverFill', 'accentHoverText'];
['cardDark', 'cardLight'].forEach(setName => {
	const set = palette[setName];
	const missing = CARD_ROLES.filter(role => typeof (set || {})[role] !== 'string' || !set[role].trim());
	check(`${setName} carries every card colour role`, !!set && missing.length === 0, missing.join(', '));
	check(`${setName} stays frozen against an injected surface mutating it`, Object.isFrozen(set));
});
check('the dark set keeps the panel\'s dark filled-action pair',
	palette.cardDark.accentFill === '#3a72d8' && palette.cardDark.textOnAccent === '#ffffff',
	`${palette.cardDark.accentFill} / ${palette.cardDark.textOnAccent}`);
check('the light set keeps the panel\'s light filled-action pair',
	palette.cardLight.accentFill === '#2563eb' && palette.cardLight.textOnAccent === '#ffffff',
	`${palette.cardLight.accentFill} / ${palette.cardLight.textOnAccent}`);
// The card's own boundary is the one role whose two values differ in kind:
// light takes the heavier control boundary so it cannot vanish into a pale
// page.
check('the light card takes a heavier outer boundary than its dividers',
	palette.cardLight.outerBorder === palette.cardLight.borderStrong
	&& palette.cardLight.outerBorder !== palette.cardLight.border,
	`${palette.cardLight.outerBorder} vs ${palette.cardLight.border}`);
check('the dark card\'s outer boundary stays its divider colour',
	palette.cardDark.outerBorder === palette.cardDark.border);
// The overlay, badge and highlight roles are baked into evidence screenshots,
// so they are NOT themed and must stay flat top-level values.
['overlayBg', 'overlayText', 'overlayBorder', 'badgeBg', 'badgeText', 'highlight'].forEach(role => {
	check(`${role} stays an unthemed top-level palette value`, typeof palette[role] === 'string');
});
check('the palette stays frozen against an injected surface mutating it',
	Object.isFrozen(palette));

// Comments document what the palette values are and why; only executable
// code is searched for colours of its own.
const withoutComments = source => stripJsComments(source);
const INJECTED = ['content/card.js', 'content/content-script.js', 'content/helpers.js'];
const sources = {};
INJECTED.forEach(relative => {
	sources[relative] = fs.readFileSync(path.join(EXT, relative), 'utf8');
	const literals = withoutComments(sources[relative]).match(/#[0-9a-fA-F]{6}\b/g) || [];
	check(`${relative} names no colour of its own`, literals.length === 0, literals.join(', '));
});

// ---------------------------------------------------------------------------
// 2. The on-page card
// ---------------------------------------------------------------------------

const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
	pretendToBeVisual: true,
});
const { window } = dom;
const { document } = window;
window.ScannerContent = require(path.join(EXT, 'shared', 'copy.js'));
window.ScannerPalette = palette;
window.ScannerKeyboard = require(path.join(EXT, 'shared', 'keyboard-bindings.js'));

const shadowRoots = [];
const realAttachShadow = window.Element.prototype.attachShadow;
window.Element.prototype.attachShadow = function (init) {
	const root = realAttachShadow.call(this, init);
	shadowRoots.push(root);
	return root;
};

let cardListener = null;
window.chrome = {
	runtime: {
		sendMessage() { return Promise.resolve({ ok: true }); },
		onMessage: { addListener(fn) { cardListener = fn; } },
	},
	storage: { onChanged: { addListener() { /* not exercised */ } } },
};

window.eval(sources['content/card.js']);
if (!cardListener) {
	console.error('FAIL: content/card.js did not register a runtime message listener.');
	process.exit(1);
}

const checkPayload = {
	stepNumber: 3,
	stepCount: 40,
	stepType: 'check',
	kind: 'check',
	questionId: 'q-p1-alttext-exists',
	questionText: 'Do all images have appropriate alt text?',
	progress: { answered: 1, total: 40 },
	naAllowed: true,
	style: 'full',
	guidance: 'Check this image.',
	guidanceMore: 'Check this image properly.',
	samplePageCount: 1,
	// The stored theme preference travels raw; this payload asks for dark
	// explicitly, so the assertions below do not depend on jsdom's matchMedia.
	theme: 'dark',
};
cardListener({ type: 'card:show', seq: 1, payload: checkPayload }, {}, () => { /* ack */ });

const host = document.getElementById('__a11y-scanner-card');
const shadow = host && shadowRoots.find(root => root.host === host);
if (!shadow) {
	console.error('FAIL: card:show did not attach the card shadow root.');
	process.exit(1);
}
const styleNode = shadow.querySelector('style');
let cardCss = styleNode.textContent;
let rule = selector => (cardCss.match(new RegExp(`(?:^|\\})\\s*${selector}\\s*\\{[^}]*\\}`, 'm')) || [''])[0];

// Elevation: the card is the one injected surface that keeps a real drop
// shadow (it layers over a host page), on a hairline boundary rather than
// the old 2px text-coloured frame. In dark that boundary is the divider
// colour; the light scheme is asserted in its own pass below.
const cardRule = rule('\\.card');
check('the card sits on a hairline boundary in the resolved set\'s outer border',
	cardRule.includes(`border: 1px solid ${palette.cardDark.outerBorder};`), cardRule.trim().slice(0, 120));
check('the card keeps its drop shadow at the overlay depth',
	cardRule.includes(`box-shadow: 0 8px 24px ${palette.cardDark.shadow};`));
check('the card keeps the injected system font stack, loading no web font',
	/font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif;/.test(cardRule)
	&& !/@font-face|fonts\.googleapis|DM Sans/.test(cardCss));
check('the card keeps its radius and padding', /border-radius: 8px;/.test(cardRule) && /padding: 16px;/.test(cardRule));
// A card taller than the viewport would hide its lower controls permanently
// without its own scrolling — it is fixed, so the page's own scrollbar never
// reaches it.
check('the card is bounded by the viewport and scrolls itself',
	/max-height: calc\(100vh - 32px\);/.test(cardRule)
	&& /overflow-y: auto;/.test(cardRule)
	&& /overscroll-behavior: contain;/.test(cardRule),
	cardRule.trim().slice(0, 200));
// The resolved scheme is declared to the engine as well as painted, so form
// controls and scrollbars inside the card match it.
check('the card declares the resolved colour scheme', /color-scheme: dark;/.test(cardRule));

check('the rebuilt body spaces its children with one column gap',
	/\.body \{ display: flex; flex-direction: column; gap: 12px; \}/.test(cardCss));
check('the guidance line is a boxed surface on the card fill',
	rule('\\.guidance').includes(`background: ${palette.cardDark.surface};`)
	&& rule('\\.guidance').includes(`border: 1px solid ${palette.cardDark.border};`));
// The guidance text collapsed onto the muted step: the card runs the panel's
// one-step muted ladder, not a second in-between grey of its own.
check('the guidance uses the card’s ordinary text colour',
	rule('\\.guidance').includes(`color: ${palette.cardDark.text};`));

const buttonRule = rule('button');
check('card buttons take the shared control weight and padding',
	/font-weight: 600;/.test(buttonRule) && /padding: 8px 12px;/.test(buttonRule) && /border-radius: 6px;/.test(buttonRule));
// The header's utility controls stand on the same 40px control step as the
// rest of the card rather than a compact 32px one of their own.
check('the header controls take the same control step as every other button',
	/\.header-btn \{ font-size: 16px; padding: 8px 12px; \}/.test(cardCss));
check('the filled action is the accent fill under its own text colour',
	cardCss.includes(`button.primary { background: ${palette.cardDark.accentFill}; border-color: ${palette.cardDark.accentFill}; color: ${palette.cardDark.textOnAccent}; }`));
check('the ghost action is borderless in the card accent',
	cardCss.includes(`button.ghost { background: transparent; border-color: transparent; color: ${palette.cardDark.answered}; }`));
check('the focus ring stays the suite composite on :focus',
	cardCss.includes(`button:focus { outline: 3px solid transparent; outline-offset: 1px; box-shadow: 0 0 0 3px ${palette.cardDark.ring}, 0 0 0 4.5px ${palette.cardDark.ringOutline}; }`));
check('forced colours still take the card off its own palette',
	/@media \(forced-colors: active\)/.test(cardCss) && /button\.primary,\s*\n\s*button\.ghost,/.test(cardCss));

// Motion is one short reveal, used only where something appears in place, and
// the reduced-motion block still removes it outright.
const revealRule = rule('\\.reveal');
check('the card carries exactly one motion, at the restrained duration and distance',
	/@keyframes card-reveal/.test(cardCss)
	&& /transform: translateY\(-6px\);/.test(cardCss)
	&& /animation: card-reveal 1[2-6]0ms/.test(revealRule)
	&& (cardCss.match(/@keyframes/g) || []).length === 1,
	revealRule.trim());
check('reduced motion still removes every animation on the card',
	/@media \(prefers-reduced-motion: reduce\)[^}]*\{[\s\S]*?animation: none !important;/.test(cardCss));
check('the card declares no transition of its own – the only one named is the reduced-motion reset',
	(cardCss.match(/transition:/g) || []).length === 1 && /transition: none !important;/.test(cardCss));
check('neither the answer row nor the card shell animates',
	!/\.actions \{[^}]*animation/.test(cardCss) && !/\.card \{[^}]*animation/.test(cardCss));

// Every declared font-size on the card is the 16px functional floor: the card
// is the primary surface with the panel closed, and its smallest text
// documents the shortcuts.
const fontSizes = Array.from(cardCss.matchAll(/font-size:\s*([^;}]+)/g), m => m[1].trim());
check('every card font-size is the 16px floor', fontSizes.length > 0 && fontSizes.every(v => v === '16px'),
	fontSizes.filter(v => v !== '16px').join(', '));

// Every spacing literal on the card mirrors a value from the shared scale –
// the shadow boundary means the scale cannot arrive as custom properties.
const SCALE = new Set(['0', '4px', '8px', '12px', '16px', '20px', '24px', '32px', '40px', '48px', '64px', 'auto']);
const offScale = [];
cardCss.replace(/(?:^|[;{])\s*(padding|margin|gap|padding-top|margin-left)\s*:\s*([^;}]+)/g, (all, prop, value) => {
	value.trim().split(/\s+/).forEach(part => { if (!SCALE.has(part)) offScale.push(`${prop}: ${value.trim()}`); });
	return all;
});
check('every card spacing literal mirrors a value on the shared scale', offScale.length === 0, offScale.join(' · '));

// The live region is the card's one persistent announcement channel: it must
// stay a direct child of the shell, beside the rebuilt body, so no gap or
// display rule on the body can hide or move it mid-announcement.
const cardEl = shadow.querySelector('.card');
const bodyEl = cardEl.querySelector('.body');
const statusEl = cardEl.querySelector('.status');
// The card scrolls itself, and a scrollable container is in Chrome's
// sequential focus navigation by default — which would make the card a tab
// stop on the page under test. (Proved end to end in smoke_card_browser.js;
// pinned here so the attribute cannot be dropped silently.)
check('the card shell is out of the page tab order despite scrolling itself',
	cardEl.tabIndex === -1, String(cardEl.tabIndex));
check('the rebuilt body is the shell\'s own child and carries the body class',
	!!bodyEl && bodyEl.parentElement === cardEl && cardEl.firstElementChild === bodyEl);
// The live region now shares a row with the one action that reverses what it
// reports. The row is the shell's child, outside the rebuilt body, and the
// undo is the region's SIBLING — text inside a live region is announced.
const statusRowEl = cardEl.querySelector('.status-row');
check('the outcome row is the shell\'s own child, outside the rebuilt body',
	!!statusRowEl && statusRowEl.parentElement === cardEl && !bodyEl.contains(statusRowEl));
check('the status live region is inside the outcome row and outside the body',
	!!statusEl && statusEl.parentElement === statusRowEl && !bodyEl.contains(statusEl)
	&& statusEl.getAttribute('role') === 'status' && statusEl.getAttribute('aria-live') === 'polite');
check('the undo sits beside the live region, never inside it',
	!!statusRowEl && !!statusRowEl.querySelector('button[data-verb="undo"]')
	&& !statusEl.querySelector('button'));

// The two button weights land where the card means them: the guidance
// disclosure is an inline text action, the answer row stays three equal
// choices, and a stage brief's advance is the one filled action.
check('the guidance disclosure renders as the ghost weight',
	shadow.querySelector('button[data-verb="guidance-more"]')?.classList.contains('ghost') === true);
check('no answer button is singled out as the filled action',
	['yes', 'no', 'na'].every(verb => shadow.querySelector(`button[data-verb="${verb}"]`)
		&& !shadow.querySelector(`button[data-verb="${verb}"]`).classList.contains('primary')));
check('the undo beside the outcome line is the ghost weight',
	shadow.querySelector('button[data-verb="undo"]')?.classList.contains('ghost') === true);

// The header is one row: a strip that takes the drag, and a trailing-edge
// group holding every header control at the shared control step.
const headerEl = shadow.querySelector('.header');
check('the header groups its controls at its trailing edge',
	!!headerEl && !!headerEl.querySelector('.header-actions')
	&& Array.from(headerEl.querySelectorAll('.header-actions > .header-btn'), button => button.dataset.verb).join()
		=== 'open-panel,move-card,shrink-card,turn-off-card');
check('the header strip carries the move cursor and its buttons do not',
	/\.header \{[^}]*cursor: move;[^}]*\}/.test(cardCss) && !/\.header-btn \{[^}]*cursor/.test(cardCss));
check('the header row does not carry a cursor rule on its buttons group',
	!/\.header-actions \{[^}]*cursor/.test(cardCss));

// After a failing answer the filled action is Save wording — the thing that
// carries the walkthrough on — and the corrections beside it are ghosts.
cardListener({
	type: 'card:update',
	payload: Object.assign({}, checkPayload, { answer: 'no', failing: true, wording: '', samplePageCount: 3 }),
}, {}, () => { /* ack */ });
check('saving the wording is the failing state\'s one filled action',
	shadow.querySelector('button[data-verb="save-wording"]')?.classList.contains('primary') === true);
check('the failing state offers exactly one filled action',
	Array.from(shadow.querySelectorAll('button.primary')).filter(b => !b.hidden).length === 1,
	Array.from(shadow.querySelectorAll('button.primary')).filter(b => !b.hidden).map(b => b.dataset.verb).join(', '));
check('the change-answer correction is the ghost weight', (() => {
	cardListener({
		type: 'card:update',
		payload: Object.assign({}, checkPayload, { answer: 'yes', failing: false }),
	}, {}, () => { /* ack */ });
	return shadow.querySelector('button[data-verb="change-answer"]')?.classList.contains('ghost') === true;
})());
cardListener({ type: 'card:update', payload: checkPayload }, {}, () => { /* restore */ });

cardListener({
	type: 'card:update',
	seq: 2,
	payload: {
		stepNumber: 4, stepCount: 40, stepType: 'brief', kind: 'stage-brief',
		questionText: 'Keyboard stage', progress: { answered: 1, total: 40 }, style: 'full',
		nextLine: 'The panel carries the brief.', theme: 'dark',
	},
}, {}, () => { /* ack */ });
check('a step\'s advance is the card\'s one filled action',
	shadow.querySelector('button[data-verb="continue-step"]')?.classList.contains('primary') === true);

// ---- The light scheme is the same stylesheet built from the other set -----
// The card follows the panel's stored theme, so switching the preference has
// to repaint every role — not just the ground — and must never leave a dark
// value behind in a light card.

cardListener({ type: 'card:update', seq: 3, payload: Object.assign({}, checkPayload, { theme: 'light' }) }, {}, () => { /* ack */ });
check('the theme change rewrote the card\'s one stylesheet in place',
	shadow.querySelectorAll('style').length === 1 && shadow.querySelector('style') === styleNode);
cardCss = styleNode.textContent;
const lightCardRule = rule('\\.card');
check('the light card takes the light ground and text',
	lightCardRule.includes(`background: ${palette.cardLight.bg};`)
	&& lightCardRule.includes(`color: ${palette.cardLight.text};`), lightCardRule.trim().slice(0, 160));
check('the light card keeps the heavier outer boundary against a pale page',
	lightCardRule.includes(`border: 1px solid ${palette.cardLight.outerBorder};`));
check('the light card keeps its drop shadow', lightCardRule.includes(`box-shadow: 0 8px 24px ${palette.cardLight.shadow};`));
check('the light card declares the light colour scheme', /color-scheme: light;/.test(lightCardRule));
check('the light card keeps the viewport bound and its own scroll',
	/max-height: calc\(100vh - 32px\);/.test(lightCardRule) && /overflow-y: auto;/.test(lightCardRule));
check('the light card\'s filled action is the light accent pair',
	cardCss.includes(`button.primary { background: ${palette.cardLight.accentFill}; border-color: ${palette.cardLight.accentFill}; color: ${palette.cardLight.textOnAccent}; }`));
check('the light card\'s focus ring takes the light hairline',
	cardCss.includes(`box-shadow: 0 0 0 3px ${palette.cardLight.ring}, 0 0 0 4.5px ${palette.cardLight.ringOutline};`));
check('the light card\'s filled action darkens on hover, keeping white text',
	cardCss.includes(`button.primary:hover { background: ${palette.cardLight.accentHoverFill}; border-color: ${palette.cardLight.accentHoverFill}; color: ${palette.cardLight.accentHoverText}; }`));
// No dark value survives into the light stylesheet.
const strayDarkValues = ['bg', 'surface', 'text', 'textMuted', 'border', 'borderStrong', 'answered', 'accentFill', 'shadow', 'ringOutline', 'accentHoverFill']
	.filter(role => palette.cardDark[role] !== palette.cardLight[role] && cardCss.includes(palette.cardDark[role]));
check('no dark value survives into the light stylesheet', strayDarkValues.length === 0, strayDarkValues.join(', '));

// Back to dark for the sections below.
cardListener({ type: 'card:update', seq: 4, payload: checkPayload }, {}, () => { /* ack */ });
cardCss = styleNode.textContent;

// ---------------------------------------------------------------------------
// 3. The capture annotation overlay
// ---------------------------------------------------------------------------

const overlayDom = new JSDOM('<!DOCTYPE html><html><body><main><h1 id="t">Page</h1></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
	pretendToBeVisual: true,
});
const overlayWindow = overlayDom.window;
const overlayDocument = overlayWindow.document;
overlayWindow.ScannerHelpers = require(path.join(EXT, 'shared', 'helpers.js'));
overlayWindow.ScannerPalette = palette;
overlayWindow.ScannerElementDetect = require(path.join(EXT, 'shared', 'element-detect.js'));
overlayWindow.ScannerDomIdentity = require(path.join(EXT, 'shared', 'dom-identity.js'));

let overlayListener = null;
overlayWindow.chrome = {
	runtime: {
		sendMessage() { return Promise.resolve({ ok: true }); },
		onMessage: { addListener(fn) { overlayListener = fn; } },
	},
};
overlayWindow.eval(sources['content/content-script.js']);
if (!overlayListener) {
	console.error('FAIL: content/content-script.js did not register a runtime message listener.');
	process.exit(1);
}

function sendOverlay(message) {
	return new Promise((resolve, reject) => {
		let settled = false;
		const async = overlayListener(message, {}, r => { settled = true; resolve(r); });
		if (async !== true && !settled) reject(new Error(`no response for ${message.type}`));
	});
}

const style = (el, prop) => el.style.getPropertyValue(prop);
// jsdom serialises every colour to rgb(), so palette hexes are compared in
// the same form rather than as the literal the drawing code passes.
const rgb = hex => {
	const n = parseInt(hex.slice(1), 16);
	return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

function checkAnnotationCard(card, where) {
	check(`${where}: the annotation card is the light overlay ground on a measured boundary`,
		style(card, 'background') === rgb(palette.overlayBg)
		&& style(card, 'color') === rgb(palette.overlayText)
		&& style(card, 'border') === `1px solid ${rgb(palette.overlayBorder)}`);
	check(`${where}: the annotation card drops the shadow – its boundary carries it`,
		!style(card, 'box-shadow'));
	check(`${where}: the annotation card takes the shared radius and card padding`,
		style(card, 'border-radius') === '8px' && style(card, 'padding') === '12px 16px');
	check(`${where}: the annotation card loads no font into the host page`,
		style(card, 'font-family') === '-apple-system, "Segoe UI", Roboto, Arial, sans-serif'
		&& style(card, 'font-size') === '16px' && style(card, 'line-height') === '1.5');
	check(`${where}: the annotation card spaces its parts with one column gap`,
		style(card, 'display') === 'flex' && style(card, 'flex-direction') === 'column' && style(card, 'gap') === '12px');
}

function checkTagChips(card, where) {
	const chips = Array.from(card.querySelectorAll('span'));
	check(`${where}: the compact tag strip renders a chip per tag`, chips.length === 2);
	check(`${where}: tag chips are the neutral-inverting badge pair as pills`,
		chips.every(chip => style(chip, 'background') === rgb(palette.badgeBg)
			&& style(chip, 'color') === rgb(palette.badgeText)
			&& style(chip, 'border-radius') === '999px'
			&& style(chip, 'font-size') === '16px'));
}

(async () => {
	// A page-level finding: jsdom reports no box for the heading, so the
	// Scanner draws the pinned code card – description, code strip and the
	// compact tag strip in one pass.
	const pageLevel = await sendOverlay({
		type: 'scanner:prepare-capture',
		payload: {
			selector: '#t',
			description: 'Specimen annotation text describing the finding at this element.',
			codeSnippet: '<h1 id="t">Page</h1>',
			includeTags: true,
			tags: ['1.4.3', 'Contrast'],
		},
	});
	check('a page-level finding still reports a card rect for the crop', !!pageLevel && pageLevel.ok === true && pageLevel.pageLevel === true);
	const card = overlayDocument.getElementById('__a11y-scanner-overlay').firstElementChild;
	checkAnnotationCard(card, 'capture overlay');
	checkTagChips(card, 'capture overlay');

	const code = card.querySelector('code');
	check('the code strip carries its own label colour on the code ground, without a border',
		!!code && style(code, 'background') === rgb(palette.overlayCodeBg)
		&& style(code, 'color') === rgb(palette.overlayCodeBorder)
		&& !style(code, 'border')
		&& style(code, 'border-radius') === '4px'
		&& style(code, 'overflow-wrap') === 'anywhere');

	// The highlight box is frozen instrumentation (one magenta, white glow):
	// restyling the card must not have touched it.
	const target = overlayDocument.getElementById('t');
	target.getBoundingClientRect = () => ({ left: 20, top: 40, width: 200, height: 60, right: 220, bottom: 100, x: 20, y: 40 });
	await sendOverlay({
		type: 'scanner:prepare-capture',
		payload: { selector: '#t', description: 'Specimen annotation text.', includeTags: false, tags: [] },
	});
	const boxed = overlayDocument.getElementById('__a11y-scanner-overlay');
	const box = boxed.firstElementChild;
	check('the highlight box keeps its frozen construction',
		style(box, 'border') === `3px solid ${rgb(palette.highlight)}`
		&& style(box, 'box-shadow') === `0 0 0 2px ${palette.highlightGlow}, inset 0 0 0 2px ${palette.highlightGlow}`
		&& style(box, 'border-radius') === '4px');
	checkAnnotationCard(boxed.lastElementChild, 'highlighted capture');

	/* The 200% text view takes several screenshots in one run, so clearing one
	   screenshot's marks leaves the text enlarged. The auditor's own Clear
	   page overlay puts the text back. */
	{
		let enlarged = false;
		overlayWindow.ScannerTextResize = {
			STYLE_ID: 'enlarged-text',
			textElements: () => ({ elements: [], capped: false }),
			collectTextBoxes: () => ({}),
			applyTextResize() { enlarged = true; },
			removeTextResize() { enlarged = false; },
		};
		const realTimeout = overlayWindow.setTimeout;
		let guards = 0;
		overlayWindow.setTimeout = function (fn, ms, ...rest) { if (ms === 60000) guards += 1; return realTimeout.call(this, fn, ms, ...rest); };
		overlayWindow.scrollTo = () => {};
		await sendOverlay({ type: 'scanner:text-resize-apply' });
		await sendOverlay({ type: 'scanner:prepare-capture', payload: { selector: '#t', description: 'Specimen annotation text.', includeTags: false, tags: [] } });
		overlayWindow.setTimeout = realTimeout;
		await sendOverlay({ type: 'scanner:clear-overlay', keepTextSize: true });
		check('a screenshot in the 200% text view leaves the text enlarged for the next one', enlarged);
		check('and gives the run its full time again', guards === 2, String(guards));
		await sendOverlay({ type: 'scanner:clear-overlay' });
		check('clearing the page overlay puts the text back', !enlarged);
		delete overlayWindow.ScannerTextResize;
		const captureWorker = fs.readFileSync(path.join(EXT, 'background', 'service-worker.js'), 'utf8');
		const capture = captureWorker.slice(captureWorker.indexOf('async function captureFindingInTurn('));
		check('the worker asks for that after each screenshot',
			(capture.slice(0, capture.indexOf('\n}\n')).match(/await clearCaptureOverlay\(tab\.id\);/g) || []).length === 3
			&& /async function clearCaptureOverlay\(tabId\) \{\s*try \{ await sendToTab\(tabId, \{ type: 'scanner:clear-overlay', keepTextSize: true \}\)/.test(captureWorker));
		const drawIt = () => sendOverlay({ type: 'scanner:prepare-capture', payload: { selector: '#t', description: 'Specimen annotation text.', includeTags: false, tags: [] } });
		const stand = () => sendOverlay({ type: 'scanner:capture-still' });
		await drawIt();
		const stood = await stand();
		Object.defineProperty(overlayWindow, 'scrollY', { configurable: true, value: 240 });
		const scrolled = await stand();
		Object.defineProperty(overlayWindow, 'scrollY', { configurable: true, value: 0 });
		await sendOverlay({ type: 'scanner:clear-overlay' });
		const cleared = await stand();
		// A pane scrolled around the element, and a page scrolled while the
		// outline is still being painted.
		const pane = overlayDocument.querySelector('#t').parentElement;
		await drawIt();
		pane.scrollTop = 90;
		const inPane = await stand();
		pane.scrollTop = 0;
		const drawing = drawIt();
		for (let turn = 0; turn < 200 && !overlayDocument.getElementById('__a11y-scanner-overlay'); turn += 1) await new Promise(resolve => realTimeout(resolve, 2));
		const outlined = !!overlayDocument.getElementById('__a11y-scanner-overlay');
		Object.defineProperty(overlayWindow, 'scrollY', { configurable: true, value: 240 });
		await drawing;
		const painting = await stand();
		Object.defineProperty(overlayWindow, 'scrollY', { configurable: true, value: 0 });
		check('a pane scrolled around the element, or a page scrolled while the outline is painted, is not still',
			inPane.still === false && outlined && painting.still === false, JSON.stringify([inPane, outlined, painting]));
		// An element in a frame is outlined by its frame, and scrolling inside
		// the frame moves it all the same.
		const frame = overlayDocument.createElement('iframe');
		pane.appendChild(frame);
		frame.contentDocument.body.innerHTML = '<div><button id="inside">Order</button></div>';
		const box = (x, y, width, height) => () => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height });
		frame.getBoundingClientRect = box(10, 10, 300, 200);
		frame.contentDocument.getElementById('inside').getBoundingClientRect = box(20, 20, 100, 24);
		const PAYLOAD_FIELDS = captureWorker.slice(captureWorker.indexOf('function capturePayloadFor('), captureWorker.indexOf('/* Drawing on, scrolling and shooting the page is one turn'));
		const payloadFor = new Function('chipSourcesFor', 'captureTagsForFinding', 'elementChipText', 'pageChipText', 'ScannerDescriptions', 'ScannerPalette', `${PAYLOAD_FIELDS}\nreturn capturePayloadFor;`)(
			() => ({ sourced: [], extras: {} }), () => [], () => '', () => '', { firstClause: text => text }, { annotationChipTexts: () => [] });
		frame.id = 'order-frame';
		const framedDraw = () => sendOverlay({ type: 'scanner:prepare-capture', payload: payloadFor({ description: 'Specimen annotation text.' },
			{ frame: '#order-frame', target: '#order-frame #inside', targetPath: ['#order-frame', '#inside'] }, false, {}) });
		const framedShot = await framedDraw();
		const framedStood = await stand();
		frame.contentDocument.documentElement.scrollTop = 120;
		const framedScrolled = await stand();
		await sendOverlay({ type: 'scanner:clear-overlay' });
		frame.remove();
		check('an element in a frame is not still once the frame has scrolled',
			framedShot.ok === true && framedStood.still === true && framedScrolled.still === false, JSON.stringify([framedShot, framedStood, framedScrolled]));
		check('the page says whether it stood still while a picture was taken',
			stood.still === true && !stood.moved && scrolled.still === false && cleared.still === false, JSON.stringify([stood, scrolled, cleared]));
		await sendOverlay({
			type: 'scanner:prepare-capture',
			payload: { selector: '#t', description: 'Specimen annotation text.', includeTags: false, tags: [] },
		});
	}

	/* The element walker's outline marks where the walker is, so it stays
	   there: it is removed when the walker moves on, when the overlay is
	   cleared and before a capture, and never by a timer, which would fade it
	   while the auditor is still reading the page it points at. The
	   scheduling count is watched rather than waited
	   out, so the check costs nothing. */
	{
		const walked = overlayDocument.createElement('img');
		walked.setAttribute('alt', 'A photograph of the building');
		walked.setAttribute('src', 'photo.png');
		overlayDocument.querySelector('main').appendChild(walked);
		const second = walked.cloneNode(true);
		overlayDocument.querySelector('main').appendChild(second);
		[walked, second].forEach(el => {
			el.getBoundingClientRect = () => ({ left: 10, top: 10, width: 120, height: 80, right: 130, bottom: 90, x: 10, y: 10 });
			el.getClientRects = () => [{ width: 120, height: 80 }];
			el.scrollIntoView = () => {};
		});
		const realSetTimeout = overlayWindow.setTimeout;
		let scheduled = 0;
		overlayWindow.setTimeout = function (...args) { scheduled += 1; return realSetTimeout.apply(this, args); };
		const moved = await sendOverlay({ type: 'walker:move', payload: { typeId: 'images', index: 0 } });
		overlayWindow.setTimeout = realSetTimeout;
		check('the walker moves to a detected instance', !!moved && moved.ok === true && moved.count === 2);
		const outlineId = '__a11y-scanner-walker-outline';
		check('the walker outlines the instance it moved to', !!overlayDocument.getElementById(outlineId));
		check('the outline is not on a timer – it stays until something takes it away', scheduled === 0);
		await sendOverlay({ type: 'walker:move', payload: { typeId: 'images', index: 1 } });
		check('moving on leaves exactly one outline on the page',
			overlayDocument.querySelectorAll(`#${outlineId}`).length === 1);
		await sendOverlay({ type: 'scanner:clear-overlay' });
		check('clearing the overlay takes the walker outline with it',
			!overlayDocument.getElementById(outlineId));
		await sendOverlay({ type: 'walker:move', payload: { typeId: 'images', index: 0 } });
		await sendOverlay({
			type: 'scanner:prepare-capture',
			payload: { selector: '#t', description: 'Specimen annotation text.', includeTags: false, tags: [] },
		});
		check('a capture never shoots the walker outline', !overlayDocument.getElementById(outlineId));
		walked.remove();
		second.remove();
	}

	/* The other half of the walker's partition: instances the visibility
	   filter sets aside exist only in the page code, so they are counted and
	   listed rather than dropped. The partition reads layout, which is why it
	   lives in the content script rather than in the layout-free detector —
	   so it is proved here against the real content script instead of as pure
	   logic. Every fixture is synthetic. */
	{
		const main = overlayDocument.querySelector('main');
		const visible = [0, 1].map(() => {
			const el = overlayDocument.createElement('img');
			el.setAttribute('alt', 'A specimen photograph');
			el.setAttribute('src', 'specimen.png');
			el.getBoundingClientRect = () => ({ left: 10, top: 10, width: 120, height: 80, right: 130, bottom: 90, x: 10, y: 10 });
			el.getClientRects = () => [{ width: 120, height: 80 }];
			main.appendChild(el);
			return el;
		});
		// No box and no client rects: the walker cannot visit it, so it is the
		// code-only remainder.
		const hidden = overlayDocument.createElement('img');
		hidden.setAttribute('alt', 'A specimen diagram');
		hidden.setAttribute('src', 'specimen-diagram.png');
		hidden.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 });
		hidden.getClientRects = () => [];
		main.appendChild(hidden);

		const counted = await sendOverlay({ type: 'walker:counts', typeIds: ['images'] });
		check('the walker counts only the instances it can visit',
			!!counted && counted.ok === true && counted.counts.images === 2);
		check('the counts carry the code-only remainder beside them – the partition is exhaustive and does not overlap',
			!!counted && !!counted.codeOnly && counted.codeOnly.images === 1);

		const listed = await sendOverlay({ type: 'walker:code-instances', typeIds: ['images'] });
		const entry = listed && listed.instances && listed.instances.images;
		check('walker:code-instances reports the code-only total',
			!!listed && listed.ok === true && !!entry && entry.total === 1);
		check('a listed instance carries its markup and a caption',
			!!entry && entry.items.length === 1
			&& entry.items[0].html.indexOf('<img') === 0
			&& entry.items[0].html.indexOf('specimen-diagram.png') !== -1
			&& typeof entry.items[0].target === 'string' && entry.items[0].target.length > 0);

		// Capped in the page, before anything escapes it: an adversarial page
		// cannot inflate panel DOM through entity expansion.
		hidden.setAttribute('alt', `A specimen diagram ${'x'.repeat(400)}`);
		const capped = await sendOverlay({ type: 'walker:code-instances', typeIds: ['images'] });
		check('a long snippet is capped at 300 characters in the page',
			capped.instances.images.items[0].html.length === 300);
		hidden.setAttribute('alt', 'A specimen diagram');

		// The true total survives the listing cap, on the check-detect idiom.
		const extras = [];
		for (let i = 0; i < 24; i += 1) {
			const el = overlayDocument.createElement('img');
			el.setAttribute('alt', `A specimen diagram ${i + 2}`);
			el.setAttribute('src', 'specimen-diagram.png');
			el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 });
			el.getClientRects = () => [];
			main.appendChild(el);
			extras.push(el);
		}
		const overCap = await sendOverlay({ type: 'walker:code-instances', typeIds: ['images'] });
		check('the listing caps at 20 items and still reports the true total',
			overCap.instances.images.total === 25 && overCap.instances.images.items.length === 20);
		const overCapCounts = await sendOverlay({ type: 'walker:counts', typeIds: ['images'] });
		check('the code-only count is never capped',
			overCapCounts.codeOnly.images === 25 && overCapCounts.counts.images === 2);

		// Listing the remainder is read-only: nothing is drawn on the page.
		await sendOverlay({ type: 'scanner:clear-overlay' });
		await sendOverlay({ type: 'walker:code-instances', typeIds: ['images'] });
		check('listing the code-only remainder draws nothing on the page',
			!overlayDocument.getElementById('__a11y-scanner-overlay')
			&& !overlayDocument.getElementById('__a11y-scanner-walker-outline'));

		// An unknown type is reported as an empty remainder, not an error.
		const unknown = await sendOverlay({ type: 'walker:code-instances', typeIds: ['not-a-type'] });
		check('an unknown element type lists an empty remainder rather than failing',
			unknown.ok === true && unknown.instances['not-a-type'].total === 0
			&& unknown.instances['not-a-type'].items.length === 0);

		visible.forEach(el => el.remove());
		extras.forEach(el => el.remove());
		hidden.remove();
	}

	/* Capturing a code-only instance. There is no box to point at, so the
	   evidence is the pinned annotation card carrying the markup — drawn on
	   the same route a page-level finding uses, and re-resolved live from its
	   index because the page may have changed since the panel listed it.
	   Every fixture is synthetic. */
	{
		const main = overlayDocument.querySelector('main');
		// The alt value carries markup on purpose: an HTML serialiser leaves
		// `<` and `>` alone inside an attribute, so the snippet really does
		// reach the card as markup text. Rendering it as text is the one hard
		// rule of the feature.
		const hidden = overlayDocument.createElement('img');
		hidden.setAttribute('alt', 'Specimen <script>alert(1)</script>');
		hidden.setAttribute('src', 'specimen-hidden.png');
		hidden.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 });
		hidden.getClientRects = () => [];
		main.appendChild(hidden);
		const walked = overlayDocument.createElement('img');
		walked.setAttribute('alt', 'A specimen photograph');
		walked.setAttribute('src', 'specimen.png');
		walked.getBoundingClientRect = () => ({ left: 10, top: 10, width: 120, height: 80, right: 130, bottom: 90, x: 10, y: 10 });
		walked.getClientRects = () => [{ width: 120, height: 80 }];
		walked.scrollIntoView = () => {};
		main.appendChild(walked);

		// The walker's outline marks where the walker is; it must never end up
		// in evidence, so the code card clears it exactly as a capture does.
		await sendOverlay({ type: 'walker:move', payload: { typeId: 'images', index: 0 } });
		const drawn = await sendOverlay({
			type: 'walker:code-card',
			payload: { typeId: 'images', index: 0, description: 'In the page code only – not rendered on this page.' },
		});
		check('a code-only instance reports a card rect for the crop',
			!!drawn && drawn.ok === true && drawn.pageLevel === true
			&& !!drawn.rect && typeof drawn.rect.width === 'number');
		check('drawing the code card takes the walker outline off the page first',
			!overlayDocument.getElementById('__a11y-scanner-walker-outline'));
		const overlays = overlayDocument.querySelectorAll('#__a11y-scanner-overlay');
		check('the code card is the only Scanner overlay on the page', overlays.length === 1);
		const codeCard = overlays[0] && overlays[0].firstElementChild;
		const codeStrip = codeCard && codeCard.querySelector('code');
		check('the code card carries the instance markup',
			!!codeStrip && codeStrip.textContent.indexOf('<img') === 0
			&& codeStrip.textContent.indexOf('specimen-hidden.png') !== -1);
		// The injection proof: the markup arrives as text, so nothing inside
		// the snippet ever became an element.
		check('the markup on the card is text, never parsed into the page',
			!!codeStrip && codeStrip.textContent.indexOf('<script>alert(1)</script>') !== -1
			&& codeStrip.querySelector('*') === null);
		check('the code card states what the auditor is looking at',
			!!codeCard && codeCard.firstElementChild.textContent === 'In the page code only – not rendered on this page.');
		// A code-only capture card carries no criterion tags: the card
		// records what is in the page, and the auditor judges.
		check('a code-only capture card carries no criterion tags',
			!!codeCard && codeCard.querySelectorAll('span').length === 0);

		const stale = await sendOverlay({ type: 'walker:code-card', payload: { typeId: 'images', index: 7 } });
		check('an index the page no longer has is refused as stale',
			!!stale && stale.ok === false && stale.stale === true
			&& typeof stale.error === 'string' && !!stale.error.trim());
		const noType = await sendOverlay({ type: 'walker:code-card', payload: { typeId: 'not-a-type', index: 0 } });
		check('an unknown element type is refused rather than drawn', !!noType && noType.ok === false);

		await sendOverlay({ type: 'scanner:clear-overlay' });
		check('clearing the overlay takes the code card with it',
			!overlayDocument.getElementById('__a11y-scanner-overlay'));

		hidden.remove();
		walked.remove();
	}

	// The area-selection banner is the suite's inverse pair, on the scrim the
	// layer already draws.
	sendOverlay({ type: 'scanner:select-region' }).catch(() => { /* cancelled below */ });
	const region = overlayDocument.getElementById('__a11y-scanner-region');
	const banner = region && region.firstElementChild;
	check('the area-selection banner is the inverse banner pair',
		!!banner && style(banner, 'background') === rgb(palette.overlayInverseBg)
		&& style(banner, 'color') === rgb(palette.overlayInverseText)
		&& style(banner, 'border-radius') === '4px');
	await sendOverlay({ type: 'scanner:cancel-region' });

	// ---- the pinned twin in content/helpers.js -----------------------------

	const helperDom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', {
		url: 'https://example.test/page',
		runScripts: 'outside-only',
		pretendToBeVisual: true,
	});
	const helperWindow = helperDom.window;
	helperWindow.ScannerHelpers = require(path.join(EXT, 'shared', 'helpers.js'));
	helperWindow.ScannerPalette = palette;
	helperWindow.ScannerTargetSize = require(path.join(EXT, 'shared', 'target-size.js'));
	helperWindow.ScannerStructure = require(path.join(EXT, 'shared', 'structure.js'));
	let helperListener = null;
	helperWindow.chrome = {
		runtime: {
			sendMessage() { return Promise.resolve({ ok: true }); },
			onMessage: { addListener(fn) { helperListener = fn; } },
		},
	};
	helperWindow.eval(sources['content/helpers.js']);
	if (!helperListener) {
		console.error('FAIL: content/helpers.js did not register a runtime message listener.');
		process.exit(1);
	}
	await new Promise((resolve, reject) => {
		const async = helperListener({
			type: 'helper:annotate',
			payload: { description: 'Specimen annotation text.', tags: ['1.4.3', 'Contrast'] },
		}, {}, resolve);
		if (async !== true) reject(new Error('helper:annotate did not answer asynchronously'));
	});
	const pinned = helperWindow.document.getElementById('__a11y-scanner-helper-annotation');
	check('the pinned helper annotation card exists', !!pinned);
	if (pinned) {
		checkAnnotationCard(pinned, 'pinned helper card');
		checkTagChips(pinned, 'pinned helper card');
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nInjected surface checks passed');
	process.exit(failures ? 1 : 0);
})().catch(err => {
	console.error(`FAIL: ${err && err.stack || err}`);
	process.exit(1);
});
