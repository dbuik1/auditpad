'use strict';

/* Smoke test for extension/content/card.js — card key containment.
   Run with: node extension/tests/smoke_card_keys.js

   The card's single keys (and free text typed into its wording field) fire
   only while the card has focus, and they must stay the card's alone: a
   key pressed inside the closed shadow root sends the mapped verb to the
   worker and must NOT reach the page's own bubble-phase key listeners,
   where a site's single-key shortcuts would act on it. Browser defaults
   are untouched — only propagation stops at the shadow boundary.

   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. */

const path = require('path');
const fs = require('fs');
const { orderedIn } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'ordering.js'));

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

function fail(message) {
	console.error(`FAIL: ${message}`);
	process.exit(1);
}

const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1><input id="page-input"></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
});
const { window } = dom;
const { document } = window;
window.ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
window.ScannerPalette = require(path.join(__dirname, '..', 'shared', 'palette.js'));
window.ScannerKeyboard = require(path.join(__dirname, '..', 'shared', 'keyboard-bindings.js'));

// -- chrome stubs: capture verbs sent to the worker ------------------------

const sentVerbs = [];
let onMessageListener = null;
window.chrome = {
	runtime: {
		sendMessage(message) {
			sentVerbs.push(message);
			return Promise.resolve({ ok: true });
		},
		onMessage: {
			addListener(fn) { onMessageListener = fn; },
		},
	},
	storage: {
		onChanged: { addListener() { /* not exercised here */ } },
	},
};

// -- capture the closed shadow root so keys can be dispatched inside it ----

const shadowRoots = [];
const realAttachShadow = window.Element.prototype.attachShadow;
window.Element.prototype.attachShadow = function (init) {
	const root = realAttachShadow.call(this, init);
	shadowRoots.push(root);
	return root;
};

// -- page-side listeners a real site might have ----------------------------

const pageKeys = [];
['keydown', 'keypress', 'keyup'].forEach(type => {
	document.addEventListener(type, event => pageKeys.push(`${type}:${event.key}`));
});

// -- controllable matchMedia stub for compact-viewport assertions ----------

const mediaQueries = [];
window.matchMedia = query => {
	const listeners = [];
	const mql = {
		media: query,
		matches: false,
		addEventListener(type, fn) { if (type === 'change' && typeof fn === 'function') listeners.push(fn); },
		removeEventListener(type, fn) {
			const i = listeners.indexOf(fn);
			if (i >= 0) listeners.splice(i, 1);
		},
		setMatches(next) {
			mql.matches = !!next;
			listeners.slice().forEach(fn => fn({ matches: mql.matches, media: mql.media }));
		},
	};
	mediaQueries.push(mql);
	return mql;
};

// -- load the card ---------------------------------------------------------

const cardSource = fs.readFileSync(path.join(__dirname, '..', 'content', 'card.js'), 'utf8');
window.eval(cardSource);
if (!onMessageListener) fail('card.js did not register a runtime message listener.');
const compactMql = mediaQueries.find(q => /max-height:\s*360px/.test(q.media));
if (!compactMql || !/max-width:\s*480px/.test(compactMql.media)) {
	fail(`card.js did not register a compact media query covering both short (<=360px) and narrow (<=480px) viewports (got ${compactMql ? compactMql.media : 'none'}).`);
}

// The Full style keeps the richer card surface these first sections exercise;
// the minimal default has its own section below.
const payload = {
	stepNumber: 5,
	stepCount: 73,
	position: window.ScannerContent.text('guided.position.check', { stage: 'Stage 2 of 12', current: 3, total: 5 }),
	stepType: 'check',
	kind: 'check',
	questionId: 'q-p1-alttext-exists',
	questionText: 'Do all images have appropriate alt text?',
	progress: { answered: 1, total: 60 },
	quiet: false,
	naAllowed: true,
	failing: true,
	wording: '',
	style: 'full',
	guidance: 'Check this image.',
	guidanceMore: 'Check this image properly.',
	walker: { types: [{ id: 'images', label: 'Images' }, { id: 'icons', label: 'Icons' }], activeTypeId: 'images', index: -1 },
	noteHint: 'Say which image.',
	// A multi-page sample, so the failing strip's "Tag this page as affected"
	// action renders; a single-page case is asserted below.
	samplePageCount: 3,
	// The worker settles these two: whether this page already carries the
	// check's affected-page tag, and whether the card has been collapsed.
	pageTagged: false,
	collapsed: false,
	// The stage-scoped count the minimal card shows as its one momentum line.
	stageProgress: { answered: 4, total: 7 },
	// The stored theme preference and the real command bindings both travel
	// on the payload now. This fixture binds every command the hint line can
	// name; the unbound case has its own section below.
	theme: 'dark',
	commandKeys: {
		'guided-pass': 'Ctrl+Shift+Y',
		'guided-fail': 'Ctrl+Shift+X',
		'guided-next-unanswered': '',
		'guided-capture-evidence': 'Ctrl+Shift+E',
		'guided-focus-card': 'Ctrl+Shift+K',
	},
};
onMessageListener({ type: 'card:show', payload }, {}, () => { /* ack */ });

const host = document.getElementById('__a11y-scanner-card');
if (!host) fail('card:show did not attach the card host.');
const shadow = shadowRoots.find(root => root.host === host);
if (!shadow) fail('could not capture the card shadow root.');
// The persistent live region, captured the moment the card exists: every later
// section that talks about the status region must be talking about this node.
const firstStatusNode = shadow.querySelector('.status');
if (!firstStatusNode) fail('the card shell did not build its persistent status region.');

// -- the Full card counts stage and check, like the panel ------------------

const fullProgress = shadow.querySelector('.progress');
if (!fullProgress || !fullProgress.textContent.startsWith(payload.position) || !/\b1\b/.test(fullProgress.textContent.slice(payload.position.length)) || !/\b60\b/.test(fullProgress.textContent)) {
	fail(`the Full card's progress line does not count stage and check: "${fullProgress && fullProgress.textContent}".`);
}

// -- card:focus puts focus on a card button --------------------------------

onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
const focusedButton = shadow.activeElement;
if (!focusedButton || focusedButton.tagName !== 'BUTTON') fail('card:focus did not focus a card button.');
// Entry focus prefers the primary action: on a check step that is the answer
// row (Yes), not the first button in reading order.
if (focusedButton.dataset.verb !== 'yes') {
	fail(`card:focus landed on "${focusedButton.dataset.verb || focusedButton.textContent}" instead of the Yes answer button.`);
}

function press(target, key, options) {
	const init = Object.assign({ key, bubbles: true, cancelable: true, composed: true }, options || {});
	target.dispatchEvent(new window.KeyboardEvent('keydown', init));
	target.dispatchEvent(new window.KeyboardEvent('keyup', init));
}

// -- a card key sends its verb and never reaches the page ------------------

sentVerbs.length = 0;
pageKeys.length = 0;
press(focusedButton, 'e');
if (!sentVerbs.some(m => m && m.type === 'guided:card-verb' && m.verb === 'walker-next')) {
	fail('pressing E on the focused card did not send the walker-next verb.');
}
if (pageKeys.length) fail(`card key E leaked to the page's key listeners: ${pageKeys.join(', ')}.`);

sentVerbs.length = 0;
press(focusedButton, 'E', { shiftKey: true });
if (!sentVerbs.some(m => m && m.verb === 'walker-prev')) fail('Shift+E did not send walker-prev.');

sentVerbs.length = 0;
press(focusedButton, '2');
if (!sentVerbs.some(m => m && m.verb === 'no')) fail('pressing 2 did not send the failing answer verb.');
if (pageKeys.length) fail(`card keys leaked to the page's key listeners: ${pageKeys.join(', ')}.`);

// -- the failing strip's one text field is the check's report wording -------
// Each check keeps one text field. The wording is a wrapping textarea, not a
// single-line input – long wording must wrap rather than scroll sideways.

const note = shadow.querySelector('textarea[data-role="card-wording"]');
if (!note) fail('the failing-answer detail strip did not render its wording textarea.');
if (shadow.querySelector('textarea[data-role="card-note"]')) fail('the failing strip still renders a separate note field.');
if (shadow.querySelectorAll('textarea').length !== 1) fail('the failing strip renders more than one text field.');
const wordingLabel = note && shadow.querySelector(`label[for="${note.id}"]`);
if (!wordingLabel || wordingLabel.textContent !== window.ScannerContent.text('reportText.label')) fail('the wording field is not labelled with the report wording label.');
if (/Observation note/.test(shadow.textContent)) fail('the card still names an Observation note.');
if (note.getAttribute('aria-keyshortcuts') !== 'N') fail('the wording textarea lost aria-keyshortcuts="N".');
// N still reaches the field from anywhere on the card.
const nFrom = shadow.querySelector('button[data-verb="capture-choice"]');
nFrom.focus();
sentVerbs.length = 0;
press(nFrom, 'n');
if (shadow.activeElement !== note) fail('the N key no longer reaches the wording field.');
if (sentVerbs.length) fail('the N key sent a verb instead of moving to the wording field.');
note.focus();
sentVerbs.length = 0;
pageKeys.length = 0;
press(note, 'a');
press(note, 'n');
if (pageKeys.length) fail(`wording-field typing leaked to the page's key listeners: ${pageKeys.join(', ')}.`);
if (sentVerbs.length) fail('typing letters in the wording field wrongly sent card verbs.');

// Enter saves through the existing save path; Shift+Enter is left to the
// textarea (a newline), never a save.
note.value = 'Logo image has no alt text';
sentVerbs.length = 0;
press(note, 'Enter');
const savedNote = sentVerbs.find(m => m && m.verb === 'save-wording');
if (!savedNote || savedNote.wording !== 'Logo image has no alt text') {
	fail('Enter in the wording textarea did not send save-wording with the typed wording.');
}
sentVerbs.length = 0;
press(note, 'Enter', { shiftKey: true });
if (sentVerbs.some(m => m && m.verb === 'save-wording')) fail('Shift+Enter in the wording textarea wrongly saved – it must insert a newline.');
note.value = '';
// The field shows the wording the payload carries (focus off the field, so
// the rebuild does not carry a draft across).
shadow.querySelector('button[data-verb="capture-choice"]').focus();
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { wording: 'The logo image had no alternative text.' }) }, {}, () => { /* ack */ });
if (shadow.querySelector('textarea[data-role="card-wording"]').value !== 'The logo image had no alternative text.') {
	fail('the wording field does not show the report wording the payload carries.');
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- answer buttons speak the same vocabulary as the keys beside them ------

const answerVerbs = Array.from(shadow.querySelectorAll('button[data-verb]')).map(b => b.dataset.verb);
['yes', 'no', 'na'].forEach(verb => {
	if (!answerVerbs.includes(verb)) fail(`the card is missing a ${verb} answer button – keys 1/2/3 must match visible buttons.`);
});
if (answerVerbs.includes('pass') || answerVerbs.includes('fail')) {
	fail('the card still renders pass/fail answer buttons – check-step buttons answer the question asked (yes/no/N-A).');
}
// No Next-unanswered button on the card in any
// style — answer-and-advance moves on, and the rebindable next-unanswered
// command covers skips.
if (answerVerbs.includes('next')) fail('the card still renders a Next-unanswered button.');
const yesBtn = Array.from(shadow.querySelectorAll('button[data-verb="yes"]'))[0];
if (!yesBtn || yesBtn.getAttribute('aria-keyshortcuts') !== '1') {
	fail('the Yes button does not expose aria-keyshortcuts="1".');
}

// -- visible key chips on the answer buttons --------------------------------
// The digit renders as a small aria-hidden chip inside the button, so the
// accessible name stays the label alone (aria-keyshortcuts, asserted above,
// carries the binding for assistive technology).

[['yes', '1', window.ScannerContent.text('answer.yes')], ['no', '2', window.ScannerContent.text('answer.no')], ['na', '3', window.ScannerContent.text('answer.na')]].forEach(([verb, key, label]) => {
	const btn = shadow.querySelector(`button[data-verb="${verb}"]`);
	const chip = btn.querySelector('.key-chip');
	if (!chip) fail(`the ${label} button has no visible key chip.`);
	if (chip.getAttribute('aria-hidden') !== 'true') fail(`the ${label} button's key chip is not aria-hidden.`);
	if (chip.textContent !== key) fail(`the ${label} button's key chip shows "${chip.textContent}" instead of "${key}".`);
	const labelText = Array.from(btn.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('');
	if (labelText !== label) fail(`the ${verb} button's label text is "${labelText}" instead of "${label}".`);
});
// -- the hint lines name the REAL bindings, never the manifest's guesses -----
// Every Ctrl+Shift string on the card comes from payload.commandKeys, which
// the worker fills from chrome.commands.getAll(). A command with no binding
// is left out of the line entirely, and the card never sends the auditor to
// chrome://extensions/shortcuts — that route is documented on the Keyboard
// page of the panel's Settings. The answer commands are named in the question's own
// vocabulary, matching the 1/2/3 keys and the buttons beside them: the auditor
// answers Yes or No, and the pass or fail is Auditpad's to derive.
let hintText = shadow.querySelector('.card').textContent;
if (!orderedIn(hintText, 'Ctrl Shift Y', 'Ctrl Shift X', 'Ctrl Shift E')) {
	fail('the Full-style hint line does not name the bound commands in order.');
}
if (/Ctrl Shift \w+ (?:pass|fail)\b/.test(hintText)) {
	fail('the global-shortcut hint line still names an answer command as pass or fail.');
}
if (/Ctrl Shift U/.test(hintText)) {
	fail('the hint line named a command with no binding.');
}
if (shadow.querySelector('.focus-hint kbd')?.textContent !== payload.commandKeys['guided-focus-card'].replaceAll('+', ' ')) {
	fail('a bound focus-card command is not named on the card.');
}
if (hintText.indexOf('chrome://extensions/shortcuts') !== -1) {
	fail('the card still sends the auditor to chrome://extensions/shortcuts.');
}
// With the focus-card command unbound, the card points at Settings › Keyboard
// with the means of reaching it, and names no key.
onMessageListener({ type: 'card:update', seq: 5, payload: Object.assign({}, payload, {
	commandKeys: { 'guided-pass': 'Ctrl+Shift+Y', 'guided-fail': '', 'guided-next-unanswered': '', 'guided-capture-evidence': '', 'guided-focus-card': '' },
}) }, {}, () => { /* ack */ });
hintText = shadow.querySelector('.card').textContent;
const openPanelLabel = shadow.querySelector('.header button[data-verb="open-panel"]').textContent.trim();
if (!openPanelLabel || hintText.split(openPanelLabel).length - 1 < 2) {
	fail('an unbound focus-card command does not point at Settings › Keyboard with the means of reaching it.');
}
if (/Ctrl Shift [XEK]/.test(hintText)) fail('the hint lines named an unbound command.');
if (hintText.indexOf('Ctrl Shift Y') === -1) fail('the one bound command dropped out of the hint line.');
// No commandKeys at all (an older worker) means no global-shortcut line.
onMessageListener({ type: 'card:update', seq: 6, payload: Object.assign({}, payload, { commandKeys: null }) }, {}, () => { /* ack */ });
if (/Ctrl Shift /.test(shadow.querySelector('.card').textContent)) {
	fail('a payload without commandKeys still printed a global-shortcut hint.');
}
onMessageListener({ type: 'card:update', seq: 7, payload }, {}, () => { /* restore */ });

// -- the card can be left: header controls -------------------------------
// Open panel, Shrink card and Turn off card sit on every step type. The worker
// is not present, so the verbs are captured; the worker hides/opens for real.

function headerVerbs() {
	return Array.from(shadow.querySelectorAll('.header button[data-verb]')).map(b => b.dataset.verb);
}
// The header Open panel button is the single
// opener — a card must never offer a second control naming the panel opener.
function openPanelControls() {
	return Array.from(shadow.querySelectorAll('button'))
		.filter(b => /open/i.test(b.textContent) && /panel/i.test(b.textContent));
}
if (!['open-panel', 'shrink-card', 'turn-off-card'].every(verb => headerVerbs().includes(verb))) {
	fail('the check card is missing a header control.');
}
// The grouped header actions leave the strip beside them free to drag.
const headerActions = shadow.querySelector('.header .header-actions');
if (!headerActions) fail('the header controls are not grouped in a trailing-edge actions block.');
if (headerActions.children.length !== 4) fail('the header actions group is missing a control.');
const shrinkButton = shadow.querySelector('.header button[data-verb="shrink-card"]');
if (shrinkButton.textContent.trim() !== window.ScannerContent.text('card.shrink')) fail('the shrink control has no visible label.');
if (shrinkButton.getAttribute('aria-expanded') !== 'true') fail('the shrink control does not report the card as expanded.');
sentVerbs.length = 0;
shadow.querySelector('.header button[data-verb="open-panel"]').click();
if (!sentVerbs.some(m => m && m.verb === 'open-panel')) fail('clicking Open panel did not send the open-panel verb.');

// -- quiet announcements: the card offers Read the current step -------------
// The repeat shortcut has no default key, so while the card speaks only when
// asked it carries a button that asks; with announcements on it has none.
const repeatButton = () => shadow.querySelector('button[data-verb="repeat-instruction"]');
if (repeatButton()) fail('a card with announcements on offers Read the current step.');
onMessageListener({ type: 'card:update', seq: 8, payload: Object.assign({}, payload, { quiet: true }) }, {}, () => { /* quiet */ });
if (!repeatButton() || !repeatButton().textContent.trim()) {
	fail('a quiet card has no Read the current step button.');
} else {
	if (repeatButton().closest('.header')) fail('Read the current step joined the header.');
	sentVerbs.length = 0;
	repeatButton().click();
	if (!sentVerbs.some(m => m && m.verb === 'repeat-instruction')) fail('Read the current step did not send the repeat-instruction verb.');
}
onMessageListener({ type: 'card:update', seq: 9, payload }, {}, () => { /* restore */ });
if (repeatButton()) fail('Read the current step stayed after announcements came back on.');

// Shrinking collapses the card in place. The pill can expand or turn off.

sentVerbs.length = 0;
shadow.querySelector('.header button[data-verb="shrink-card"]').click();
if (!sentVerbs.some(m => m && m.verb === 'shrink-card')) fail('clicking Shrink card did not send the shrink-card verb.');
const collapsedCard = shadow.querySelector('.card');
if (!collapsedCard.classList.contains('collapsed')) fail('Shrink card did not collapse the card at once.');
const pillButtons = Array.from(shadow.querySelectorAll('button')).filter(b => !b.hidden);
if (pillButtons.map(button => button.dataset.verb).join() !== 'expand-card,turn-off-card') fail('the pill cannot expand and turn off.');
if (!pillButtons[0].textContent.trim()) {
	fail('the pill control has no visible label.');
}
if (pillButtons[0].getAttribute('aria-expanded') !== 'false') fail('the pill control does not report the card as collapsed.');
if (pillButtons[0].tabIndex !== -1) fail('the pill control is in the page tab order.');
if (openPanelControls().length !== 0) fail('the collapsed pill offers an Open-panel control of its own.');
// The live region is the same node through a collapse — it is the shell's, not
// the body's.
if (shadow.querySelector('.status') !== firstStatusNode) fail('collapsing the card rebuilt the status live region.');
// The focus-card command lands on the pill, so a collapsed card is still
// reachable from the keyboard.
onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
if (!shadow.activeElement || shadow.activeElement.dataset.verb !== 'expand-card') {
	fail('card:focus on a collapsed card did not land on the pill control.');
}
// Every card key rests with the buttons a collapsed card does not show.
sentVerbs.length = 0;
['1', '2', '3', 'e', 't', 'f', 'c', 'n'].forEach(key => press(shadow.activeElement, key));
if (sentVerbs.length) {
	fail(`card keys fired on a collapsed card: ${sentVerbs.map(m => m.verb).join(', ')}.`);
}
// Escape keeps its meaning – it is the card's own navigation, not a verb.
pageKeys.length = 0;
press(shadow.activeElement, 'Escape');
if (pageKeys.length) fail('Escape on a collapsed card leaked to the page.');
onMessageListener({ type: 'card:focus' }, {}, () => { /* back into the pill */ });
// A card:update that still reports the card as expanded must not flick it back
// open before the worker has written the collapse.
onMessageListener({ type: 'card:update', payload }, {}, () => { /* ack */ });
if (!shadow.querySelector('.card').classList.contains('collapsed')) {
	fail('an unrelated update re-expanded a card the auditor had just collapsed.');
}
// Once the worker agrees, the payload is back in charge.
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { collapsed: true }) }, {}, () => { /* ack */ });
if (!shadow.querySelector('.card').classList.contains('collapsed')) fail('a collapsed payload did not render the pill.');
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="expand-card"]').click();
if (!sentVerbs.some(m => m && m.verb === 'expand-card')) fail('the pill control did not send the expand-card verb.');
if (shadow.querySelector('.card').classList.contains('collapsed')) fail('the pill control did not expand the card at once.');
if (!shadow.querySelector('.header button[data-verb="shrink-card"]')) fail('expanding did not bring the header row back.');
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

onMessageListener({ type: 'card:update', payload: {
	stepType: 'milestone', kind: 'setup', questionText: 'Project setup',
	nextLine: 'In the panel, confirm the project setup.',
	stepNumber: 1, stepCount: 73, progress: { answered: 0, total: 60 },
	style: 'full', answer: '', naAllowed: false,
} }, {}, () => { /* ack */ });
if (!['open-panel', 'shrink-card', 'turn-off-card'].every(verb => headerVerbs().includes(verb))) {
	fail('a milestone card is missing the header controls.');
}
// Exactly one Open-panel control on a milestone — the header one; the body
// carries no "Open the panel" button.
const milestoneOpeners = openPanelControls();
if (milestoneOpeners.length !== 1) {
	fail(`a milestone card offers ${milestoneOpeners.length} Open-panel controls instead of exactly one.`);
}
if (!milestoneOpeners[0].closest('.header')) {
	fail('the milestone card\'s single Open panel control is not the header one.');
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- Move card cycles the four corners and announces ----------------------
// The card can be moved so it stops blocking page controls. Move card cycles
// top-right → bottom-right → bottom-left → top-left → top-right; each move
// repositions the host and sends move-card with its new position, which the
// worker speaks through the status region (captured here as the verb).

function cornerOf(el) {
	return {
		top: el.style.getPropertyValue('top'),
		bottom: el.style.getPropertyValue('bottom'),
		left: el.style.getPropertyValue('left'),
		right: el.style.getPropertyValue('right'),
	};
}
function expectCorner(name, want) {
	const c = cornerOf(host);
	if (c.top !== want.top || c.bottom !== want.bottom || c.left !== want.left || c.right !== want.right) {
		fail(`the card is not in the ${name} corner: ${JSON.stringify(c)}.`);
	}
}
const moveBtn = shadow.querySelector('.header button[data-verb="move-card"]');
if (!moveBtn) fail('the header has no Move control (item 7b).');
if (!headerVerbs().includes('move-card')) fail('the Move control is not a header verb button.');
const moveLabel = moveBtn.textContent.trim();
if (!moveLabel) fail('the Move control has no visible label.');
if (!(moveBtn.getAttribute('aria-label') || '').trim() || moveBtn.getAttribute('aria-label').length <= moveLabel.length) fail('the Move control does not carry a fuller accessible name than its visible label.');
if (moveBtn.getAttribute('aria-label').indexOf(moveBtn.textContent.trim()) !== 0) {
	fail('the Move control\'s visible label is not the start of its accessible name.');
}
// The card starts top-right.
expectCorner('top-right', { top: '16px', bottom: 'auto', left: 'auto', right: '16px' });
sentVerbs.length = 0;
moveBtn.click();
expectCorner('bottom-right', { top: 'auto', bottom: '16px', left: 'auto', right: '16px' });
const moveMsg = sentVerbs.find(m => m && m.verb === 'move-card');
if (!moveMsg) fail('Move card did not send the move-card verb.');
if (moveMsg.position !== 'bottom right') fail(`Move card sent the wrong position: "${moveMsg.position}".`);
moveBtn.click();
expectCorner('bottom-left', { top: 'auto', bottom: '16px', left: '16px', right: 'auto' });
moveBtn.click();
expectCorner('top-left', { top: '16px', bottom: 'auto', left: '16px', right: 'auto' });
moveBtn.click();
expectCorner('top-right (cycled back)', { top: '16px', bottom: 'auto', left: 'auto', right: '16px' });

// -- Move: Shift+arrow nudges, bare arrows rove, the strip drags ------------
// Bare arrows rove between the card's controls from EVERY button, the Move
// button included — one uniform pattern, so no control swallows them and
// focus is never stuck. Shift with an arrow moves the CARD
// (24 px per press, clamped, no verbs, no roving) while that button has
// focus. The pointer drag lives on the header strip, so a plain click on Move
// always cycles corners.

if (!moveBtn.title || !/\bShift\b/.test(moveBtn.title)) {
	fail('the Move button title does not document the Shift+arrow route.');
}
// The three movement routes also reach assistive technology, through a
// description node on the persistent shell — a title on a labelled button is
// not announced, and text inside the button would join its name instead.
const moveDescribedBy = moveBtn.getAttribute('aria-describedby');
if (!moveDescribedBy) fail('the Move card button carries no aria-describedby.');
const moveDescription = shadow.getElementById
	? shadow.getElementById(moveDescribedBy)
	: shadow.querySelector(`#${moveDescribedBy}`);
if (!moveDescription) fail('the Move card button\'s description node is missing from the shadow root.');
if (moveBtn.contains(moveDescription)) fail('the Move card description sits inside the button, so it joins its accessible name.');
['Shift'].forEach(route => {
	if (moveDescription.textContent.indexOf(route) === -1) {
		fail(`the Move card description does not cover the "${route}" movement route.`);
	}
});
if (moveBtn.textContent.trim() !== moveLabel) {
	fail(`the Move button's visible label picked up its description: "${moveBtn.textContent}".`);
}
const statusForMove = shadow.querySelector('.status');
moveBtn.focus();
sentVerbs.length = 0;
pageKeys.length = 0;
// A BARE arrow on the Move card button roves, exactly as it does anywhere
// else on the card, and leaves the card where it is.
const topBeforeRove = host.style.getPropertyValue('top');
press(moveBtn, 'ArrowRight');
if (shadow.activeElement === moveBtn) fail('a bare arrow on the Move card button did not rove focus away from it.');
if (host.style.getPropertyValue('top') !== topBeforeRove) fail('a bare arrow on the Move card button moved the card.');
if (pageKeys.length) fail(`arrow keys on the card leaked to the page: ${pageKeys.join(', ')}.`);
moveBtn.focus();
pageKeys.length = 0;
press(moveBtn, 'ArrowUp', { shiftKey: true });
if (host.style.getPropertyValue('top') !== '-24px') {
	fail(`the first Shift+arrow nudge did not move the card 24 px up: top is "${host.style.getPropertyValue('top')}".`);
}
if (host.style.getPropertyValue('right') !== 'auto' || host.style.getPropertyValue('left') !== '0px') {
	fail('a Shift+arrow nudge did not switch the card to explicit top/left positioning.');
}
if (shadow.activeElement !== moveBtn) fail('a Shift+arrow press on the Move card button roved focus away from it.');
if (sentVerbs.length) fail('a Shift+arrow nudge wrongly sent a verb.');
if (pageKeys.length) fail(`Shift+arrow keys on the Move card button leaked to the page: ${pageKeys.join(', ')}.`);
if (!/\bShift\b/.test(statusForMove.textContent) || !/\bEscape\b/.test(statusForMove.textContent)) {
	fail('the first Shift+arrow nudge did not announce the movement mode.');
}
// Clamped so at least 40 px of the card stays on-screen on every edge. With
// jsdom's zero-size rects the card falls back to its 288 px design width,
// so the far-left clamp is 40 - 288 = -248 px.
for (let i = 0; i < 20; i++) press(moveBtn, 'ArrowLeft', { shiftKey: true });
if (host.style.getPropertyValue('left') !== '-248px') {
	fail(`20 left nudges were not clamped at -248px: left is "${host.style.getPropertyValue('left')}".`);
}
if (shadow.activeElement !== moveBtn) fail('repeated Shift+arrow nudges roved focus off the Move card button.');
// Roving continues unchanged from any other button, and does not move the card.
const roveYes = shadow.querySelector('button[data-verb="yes"]');
roveYes.focus();
press(roveYes, 'ArrowRight');
if (shadow.activeElement === roveYes) fail('arrow roving from the Yes button stopped working.');
if (host.style.getPropertyValue('top') !== '-24px') fail('an arrow press on a non-Move button moved the card.');

// Pointer drag — jsdom lacks PointerEvent, so card.js falls back to mouse
// events; drive whichever path this jsdom exposes.
const hasPointer = typeof window.PointerEvent === 'function';
function dragEvent(target, kind, x, y) {
	const names = hasPointer
		? { down: 'pointerdown', move: 'pointermove', up: 'pointerup' }
		: { down: 'mousedown', move: 'mousemove', up: 'mouseup' };
	const Ctor = hasPointer ? window.PointerEvent : window.MouseEvent;
	target.dispatchEvent(new Ctor(names[kind], {
		bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, button: 0,
	}));
}
// The header strip is the drag handle now, not the Move button. Re-queried
// here: the body is rebuilt on every payload, so an earlier reference is a
// detached node.
const dragStrip = shadow.querySelector('.header');
sentVerbs.length = 0;
dragEvent(dragStrip, 'down', 100, 100);
dragEvent(dragStrip, 'move', 160, 140);
dragEvent(dragStrip, 'up', 160, 140);
// jsdom rects are zero-sized, so the drag base is 0/0 and the card lands at
// the pointer delta.
if (host.style.getPropertyValue('top') !== '40px' || host.style.getPropertyValue('left') !== '60px') {
	fail(`the strip drag did not place the card at the pointer delta: top "${host.style.getPropertyValue('top')}", left "${host.style.getPropertyValue('left')}".`);
}
if (sentVerbs.length) fail('dragging the header strip wrongly sent a verb.');
// A press that starts on one of the strip's buttons belongs to that button —
// it must never start a drag.
const topBeforeButtonPress = host.style.getPropertyValue('top');
dragEvent(moveBtn, 'down', 300, 300);
dragEvent(moveBtn, 'move', 380, 360);
dragEvent(moveBtn, 'up', 380, 360);
if (host.style.getPropertyValue('top') !== topBeforeButtonPress) {
	fail('a pointer press starting on a header button dragged the card.');
}
// A sub-threshold drag on the strip is a slip, not a drag.
const topBeforeSlip = host.style.getPropertyValue('top');
dragEvent(dragStrip, 'down', 200, 200);
dragEvent(dragStrip, 'move', 202, 201);
dragEvent(dragStrip, 'up', 202, 201);
if (host.style.getPropertyValue('top') !== topBeforeSlip) fail('a sub-threshold slip on the strip moved the card.');
// A plain click on Move always cycles corners — the drag is not on it, so
// there is nothing to suppress.
sentVerbs.length = 0;
moveBtn.click();
expectCorner('bottom-right (a plain click after dragging cycles corners)', { top: 'auto', bottom: '16px', left: 'auto', right: '16px' });
if (!sentVerbs.some(m => m && m.verb === 'move-card')) fail('a plain click after a strip drag did not send move-card.');
// Return the card to its top-right start for the sections below.
moveBtn.click();
moveBtn.click();
moveBtn.click();
expectCorner('top-right (restored)', { top: '16px', bottom: 'auto', left: 'auto', right: '16px' });

// -- capture: one button revealing a two-way choice ----------------------
// The base payload is a failing check, so the detail strip shows. Only
// Capture evidence appears first; pressing it reveals the visible-page and
// area captures, which carry the C / Shift+C shortcuts. The C key still
// captures directly.

// The persistent undo lives on the shell whether or not there is anything to
// undo, so "which controls does the card offer" means the ones that are not
// hidden.
function allVerbs() {
	return Array.from(shadow.querySelectorAll('button[data-verb]')).filter(b => !b.hidden).map(b => b.dataset.verb);
}
if (allVerbs().includes('capture-evidence') || allVerbs().includes('capture-area')) {
	fail('the failing strip revealed the capture choice before Capture evidence was pressed.');
}
const captureToggle = shadow.querySelector('button[data-verb="capture-choice"]');
if (!captureToggle) fail('the failing strip has no Capture evidence button.');
if (captureToggle.getAttribute('aria-keyshortcuts')) fail('the Capture evidence toggle wrongly carries a shortcut.');
captureToggle.click();
const fullBtn = shadow.querySelector('button[data-verb="capture-evidence"]');
const areaBtn = shadow.querySelector('button[data-verb="capture-area"]');
if (!fullBtn || !areaBtn) fail('pressing Capture evidence did not reveal the visible-page / area choice.');
if (fullBtn.getAttribute('aria-keyshortcuts') !== 'C') fail('the visible-page button does not carry aria-keyshortcuts="C".');
if (areaBtn.getAttribute('aria-keyshortcuts') !== 'Shift+C') fail('the Area button does not carry aria-keyshortcuts="Shift+C".');
fullBtn.focus();
sentVerbs.length = 0;
press(fullBtn, 'c');
if (!sentVerbs.some(m => m && m.verb === 'capture-evidence')) fail('the C key stopped sending capture-evidence directly.');

// The this-page tag is only offered across a multi-page sample, and it reports
// its state: untagged offers to tag, tagged says so and takes the tag off.
if (!allVerbs().includes('tag-this-page')) fail('a multi-page sample did not offer the this-page tag.');
const tagBtn = shadow.querySelector('button[data-verb="tag-this-page"]');
if (tagBtn.getAttribute('aria-pressed') !== 'false') fail('the untagged this-page control does not report aria-pressed="false".');
const untaggedLabel = tagBtn.textContent.trim();
if (!untaggedLabel) {
	fail('the untagged this-page control has no visible label.');
}
sentVerbs.length = 0;
tagBtn.click();
if (!sentVerbs.some(m => m && m.verb === 'tag-this-page')) fail('the this-page control did not send the tag-this-page verb.');
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { pageTagged: true }) }, {}, () => { /* ack */ });
const taggedBtn = shadow.querySelector('button[data-verb="untag-this-page"]');
if (!taggedBtn) fail('a tagged page still rendered the untagged this-page control.');
if (taggedBtn.getAttribute('aria-pressed') !== 'true') fail('the tagged this-page control does not report aria-pressed="true".');
if (!taggedBtn.textContent.trim() || taggedBtn.textContent.trim() === untaggedLabel) {
	fail(`the tagged this-page control is labelled "${taggedBtn.textContent}", the same as the untagged one.`);
}
if (allVerbs().includes('tag-this-page')) fail('a tagged page still offers a second tagging control.');
sentVerbs.length = 0;
taggedBtn.click();
if (!sentVerbs.some(m => m && m.verb === 'untag-this-page')) fail('pressing the tagged control did not send the untag-this-page verb.');
// The toggle swaps verbs when the write lands, so focus must follow it across
// the rebuild rather than falling back to the row's first control.
shadow.querySelector('button[data-verb="untag-this-page"]').focus();
onMessageListener({ type: 'card:update', payload }, {}, () => { /* the tag came off */ });
if (!shadow.activeElement || shadow.activeElement.dataset.verb !== 'tag-this-page') {
	fail('focus did not follow the this-page toggle across its state change.');
}
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { samplePageCount: 1 }) }, {}, () => { /* ack */ });
if (allVerbs().includes('tag-this-page')) fail('a single-page sample still offered the this-page tag.');
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- an answered check rests; Change answer brings the row back -----------
const answeredPayload = Object.assign({}, payload, { answer: 'yes', failing: false, walker: null });
onMessageListener({ type: 'card:update', payload: answeredPayload }, {}, () => { /* ack */ });
['yes', 'no', 'na'].forEach(verb => {
	if (allVerbs().includes(verb)) fail(`an answered check still renders the ${verb} button.`);
});
if (!allVerbs().includes('change-answer')) fail('an answered check offers no Change answer button.');
const changeBtn = shadow.querySelector('button[data-verb="change-answer"]');
changeBtn.focus();
sentVerbs.length = 0;
press(changeBtn, '1');
if (sentVerbs.length) fail('the 1 key answered while the answer row was hidden on a rested check.');
changeBtn.click();
if (!allVerbs().includes('yes')) fail('Change answer did not reveal the answer row.');
const revealedYes = shadow.querySelector('button[data-verb="yes"]');
revealedYes.focus();
sentVerbs.length = 0;
press(revealedYes, '1');
if (!sentVerbs.some(m => m && m.verb === 'yes')) fail('the 1 key did not answer after Change answer revealed the row.');

// Reset the card's per-check reveal state for the sections below (it survives
// rebuilds on the same check and only clears when the walkthrough moves on).
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { questionId: 'q-reset', answer: '', walker: null }) }, {}, () => { /* ack */ });
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- the status live region persists across rebuilds ----------------------

const statusBefore = shadow.querySelector('.status');
if (!statusBefore || statusBefore.getAttribute('role') !== 'status') fail('the card has no persistent status live region.');
onMessageListener({ type: 'card:announce', text: 'Answered No.' }, {}, () => { /* ack */ });
if (statusBefore.textContent !== 'Answered No.') fail('card:announce did not write into the status region.');
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { stepNumber: 6 }) }, {}, () => { /* ack */ });
const statusAfter = shadow.querySelector('.status');
if (statusAfter !== statusBefore) fail('a card:update re-created the status live region – it must be the same node.');
if (statusAfter.textContent !== 'Answered No.') fail('a card:update wiped the status region text.');

// -- a revealed follow-up question is shown, not invisible -----------------

onMessageListener({
	type: 'card:update',
	payload: Object.assign({}, payload, { answer: 'no', followUpText: 'Are links underlined?' }),
}, {}, () => { /* ack */ });
const bodyText = shadow.querySelector('.card').textContent;
if (bodyText.indexOf('Are links underlined?') === -1) {
	fail('a followUpText payload did not render on the card.');
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore for later checks */ });

// -- suggested manual checks are worked on the card -------------------------
// The block shows ONE item at a time — counter, description, how-to-check
// guidance — with resolve actions sending the worker's resolve-check verb.
// Advisory items never offer the confirmed-finding action, and no count-only
// prompt line is drawn. The three resolve actions carry the shared
// resolution wording.

const longGuidance = 'Read every flagged element on the page and decide whether the styling is decorative or genuinely meaningful before answering. '.repeat(3).trim();
if (longGuidance.split('. ').length < 2) fail('test fixture error: longGuidance must run past its first sentence.');
const mcItems = {
	items: [
		{ id: 'mc-1', description: 'Link text may not describe the link destination.', checkGuidance: 'Read each flagged link and decide whether its text alone says where it goes.', advisory: false, elementCount: 3,
			samplePages: 1,
			occurrences: [
				{ id: 'mc-1-o1', target: 'a.one', label: 'a “Read more”', evidence: window.ScannerContent.text('review.evidence.link', { text: 'Read more', href: '#one' }) },
				{ id: 'mc-1-o2', target: 'a.two', label: 'a “Click here”', evidence: window.ScannerContent.text('review.evidence.link', { text: 'Click here', href: '#two' }) },
			] },
		{ id: 'mc-2', description: 'Italic text may run beyond a short phrase.', checkGuidance: longGuidance, advisory: true, elementCount: 1,
			samplePages: 0, occurrences: [{ id: 'mc-2-o1', target: 'em', label: 'em “Note”', evidence: '' }] },
	],
	decided: [],
	otherPages: 0,
	undo: null,
};
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { manualChecks: 2, manualCheckItems: mcItems }) }, {}, () => { /* ack */ });
let mcText = shadow.querySelector('.card').textContent;
if (mcText.indexOf(window.ScannerContent.text('review.card.counter', { index: 1, total: 2 })) === -1) fail('the manual-check block did not render its counter.');
if (mcText.indexOf('Link text may not describe the link destination.') === -1) fail('the manual-check block did not render the item description.');
if (mcText.indexOf('Read each flagged link and decide') === -1) fail('the manual-check block did not render the how-to-check guidance.');
if (mcText.indexOf('The scan suggested') !== -1) fail('the old count-only manual-check prompt still renders.');
if (!shadow.querySelector('button[data-verb="resolve-finding"]')) fail('a non-advisory item does not offer the confirmed-finding action.');
// The three resolve labels match the panel and the Workbench ledger.
const resolveLabels = ['resolve-no-issue', 'resolve-manual', 'resolve-finding']
	.map(verb => (shadow.querySelector(`button[data-verb="${verb}"]`) || {}).textContent).join('|');
if (resolveLabels !== ['review.outcome.noIssue', 'review.outcome.manualShort', 'review.outcome.finding'].map(key => window.ScannerContent.text(key)).join('|')) {
	fail(`the card's resolve actions do not use the shared resolution wording (got "${resolveLabels}").`);
}
// The suggested checks sit above the answer row.
{
	const block = shadow.querySelector('button[data-verb="resolve-no-issue"]').closest('.walker');
	const answerHost = shadow.querySelector('.answer-host');
	if (!block || !answerHost || !(block.compareDocumentPosition(answerHost) & 4)) {
		fail('the suggested manual checks do not render above the answer row.');
	}
}
// The element at issue and what the scan read on it.
if (mcText.indexOf(window.ScannerContent.text('review.card.element', { index: 1, total: 2, label: mcItems.items[0].occurrences[0].label })) === -1) fail('the card does not name the element at issue.');
if (mcText.indexOf(mcItems.items[0].occurrences[0].evidence) === -1) fail('the card does not show the evidence the scan read.');
// Every card control stays out of the page tab order (etiquette rule).
Array.from(shadow.querySelectorAll('button')).forEach(b => {
	if (b.tabIndex !== -1) fail(`a card button ("${b.textContent}") is in the page tab order.`);
});
// Show element outlines the current occurrence; Next occurrence moves on and
// outlines the next one.
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="manual-check-show"]').click();
const shown = sentVerbs.find(m => m && m.verb === 'manual-check-show');
if (!shown || shown.findingId !== 'mc-1' || shown.occurrenceId !== 'mc-1-o1') fail('Show element did not send the current occurrence.');
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="manual-check-occurrence"]').click();
const nextShown = sentVerbs.find(m => m && m.verb === 'manual-check-show');
if (!nextShown || nextShown.occurrenceId !== 'mc-1-o2') fail('Next occurrence did not outline the next occurrence.');
if (shadow.querySelector('.card').textContent.indexOf(window.ScannerContent.text('review.card.element', { index: 2, total: 2, label: mcItems.items[0].occurrences[1].label })) === -1) fail('Next occurrence did not name the next element.');
// The scoped no-issue choices and Mark the rest state what they reach.
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="resolve-no-issue-element"]').click();
const elementOnly = sentVerbs.find(m => m && m.verb === 'resolve-check');
if (!elementOnly || elementOnly.scope !== 'element' || elementOnly.occurrenceId !== 'mc-1-o2' || elementOnly.outcome !== 'no-issue') {
	fail('No issue – this element only did not send the element scope with the shown occurrence.');
}
const sampleButton = shadow.querySelector('button[data-verb="resolve-no-issue-sample"]');
if (!sampleButton || sampleButton.textContent !== window.ScannerContent.text('review.card.noIssueSample', { count: 2 })) fail('the all-sample-pages choice does not state its reach.');
sentVerbs.length = 0;
sampleButton.click();
if (!sentVerbs.some(m => m && m.verb === 'resolve-check' && m.scope === 'sample')) fail('the all-sample-pages choice did not send the sample scope.');
const restButton = shadow.querySelector('button[data-verb="resolve-rest"]');
if (!restButton || restButton.textContent !== window.ScannerContent.text('review.card.markRest', { count: 2 })) fail('Mark the rest no issue does not state its count.');
sentVerbs.length = 0;
restButton.click();
const rest = sentVerbs.find(m => m && m.verb === 'resolve-rest');
if (!rest || (rest.findingIds || []).join() !== 'mc-1,mc-2') fail('Mark the rest no issue did not send the listed items.');
// Resolving sends resolve-check with the item's findingId and outcome.
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="resolve-no-issue"]').click();
const resolvedNoIssue = sentVerbs.find(m => m && m.type === 'guided:card-verb' && m.verb === 'resolve-check');
if (!resolvedNoIssue || resolvedNoIssue.findingId !== 'mc-1' || resolvedNoIssue.outcome !== 'no-issue') {
	fail('Checked – no issue did not send resolve-check with the right findingId and outcome.');
}
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="resolve-manual"]').click();
const keptReminder = sentVerbs.find(m => m && m.verb === 'resolve-check');
if (!keptReminder || keptReminder.findingId !== 'mc-1' || keptReminder.outcome !== 'manual') {
	fail('Check manually did not send resolve-check with outcome manual.');
}
// Check manually opens a one-line note for the item just decided; Save
// note sends it to the worker.
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { manualChecks: 1, manualCheckItems: {
	items: [mcItems.items[1]], decided: [Object.assign({}, mcItems.items[0], { outcome: 'manual', note: '' })], otherPages: 0, undo: null,
} }) }, {}, () => { /* ack */ });
{
	const noteField = shadow.querySelector('input[data-role="manual-check-note"]');
	const noteLabel = noteField && shadow.querySelector(`label[for="${noteField.id}"]`);
	if (!noteField || !noteLabel || noteLabel.textContent !== window.ScannerContent.text('review.note.label')) fail('Check manually does not open the labelled note field.');
	if (noteField && noteField.tabIndex !== -1) fail('the note field is in the page tab order.');
	if (noteField) {
		noteField.value = 'Checked the footer links by hand.';
		noteField.dispatchEvent(new window.Event('input'));
		sentVerbs.length = 0;
		shadow.querySelector('button[data-verb="save-check-note"]').click();
		const savedNote = sentVerbs.find(m => m && m.verb === 'save-check-note');
		if (!savedNote || savedNote.findingId !== 'mc-1' || savedNote.note !== 'Checked the footer links by hand.') fail('Save note did not send the typed note for the decided item.');
		if (shadow.querySelector('input[data-role="manual-check-note"]')) fail('saving the note did not close the field.');
	}
}
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { manualChecks: 2, manualCheckItems: mcItems }) }, {}, () => { /* ack */ });
// Next suggested check cycles the card-local index without sending a verb.
sentVerbs.length = 0;
shadow.querySelector('button[data-verb="manual-check-next"]').click();
mcText = shadow.querySelector('.card').textContent;
if (mcText.indexOf(window.ScannerContent.text('review.card.counter', { index: 2, total: 2 })) === -1) fail('Next suggested check did not advance to the second item.');
if (mcText.indexOf('Italic text may run beyond a short phrase.') === -1) fail('the second item\'s description did not render.');
if (sentVerbs.length) fail('Next suggested check wrongly sent a verb.');
// The advisory item hides the confirmed-finding action; guidance shows its
// first sentence, with the rest behind the More disclosure pattern.
if (shadow.querySelector('button[data-verb="resolve-finding"]')) fail('an advisory item still offers the confirmed-finding action.');
const mcMore = shadow.querySelector('button[data-verb="manual-guidance-more"]');
if (!mcMore) fail('long how-to-check guidance has no More disclosure.');
if (shadow.querySelector('.card').textContent.indexOf(longGuidance) !== -1) fail('long guidance rendered untruncated.');
if (mcMore.getAttribute('aria-expanded') !== 'false') fail('the guidance More button does not expose aria-expanded.');
mcMore.click();
if (shadow.querySelector('.card').textContent.indexOf(longGuidance) === -1) fail('More did not reveal the full guidance.');
// After a resolve the worker rewrites the session and the refreshed payload
// drops the item — the card-local index (currently 1) wraps to the first
// item, so resolving moves straight on. Items on other sample pages are
// counted in one line, decided items stay reachable, and a single item
// offers no Next.
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { manualChecks: 1, manualCheckItems: {
	items: [mcItems.items[0]], decided: [Object.assign({}, mcItems.items[1], { outcome: 'manual' })], otherPages: 4, undo: { count: 2 },
} }) }, {}, () => { /* ack */ });
mcText = shadow.querySelector('.card').textContent;
if (mcText.indexOf(window.ScannerContent.text('review.card.counter', { index: 1, total: 1 })) === -1) fail('the card-local index did not wrap when the item list shrank.');
if (mcText.indexOf(window.ScannerContent.text('review.card.otherPages', { count: 4 })) === -1) fail('the card does not count the suggested checks on other sample pages.');
if (mcText.indexOf('in the panel') !== -1) fail('the card still sends the auditor to the panel for the rest of the list.');
if (shadow.querySelector('button[data-verb="manual-check-next"]')) fail('a single-item list still offers Next suggested check.');
const undoRest = shadow.querySelector('button[data-verb="undo-rest"]');
if (!undoRest || undoRest.textContent !== window.ScannerContent.text('review.card.undoRest', { count: 2 })) fail('Mark the rest no issue offers no undo naming its count.');
const decidedToggle = shadow.querySelector('button[data-verb="manual-decided"]');
if (!decidedToggle || decidedToggle.textContent !== window.ScannerContent.text('review.card.showDecided', { count: 1 }) || decidedToggle.getAttribute('aria-expanded') !== 'false') {
	fail('decided suggested checks are not reachable behind Show decided.');
}
decidedToggle.click();
if (shadow.querySelector('.card').textContent.indexOf(window.ScannerContent.text('review.card.decidedLine', { description: mcItems.items[1].description, outcome: window.ScannerContent.text('review.outcome.manualShort') })) === -1) {
	fail('Show decided did not list the decided item with its outcome.');
}
// Every suggested check on the page decided: one line says so and names
// the question as what comes next.
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { manualChecks: 0, manualCheckItems: {
	items: [], decided: [Object.assign({}, mcItems.items[1], { outcome: 'manual' })], otherPages: 0, undo: null,
} }) }, {}, () => { /* ack */ });
if (shadow.querySelector('.card').textContent.indexOf(window.ScannerContent.text('review.card.allDecided')) === -1) {
	fail('a page with every suggested check decided does not say so.');
}
// A count with no item payload (an older worker) renders no block at all.
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { manualChecks: 2, manualCheckItems: null }) }, {}, () => { /* ack */ });
if (shadow.querySelector('.card').textContent.indexOf('Suggested check') !== -1) {
	fail('a null manualCheckItems payload still rendered the block.');
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore for later checks */ });

// -- out-of-order renders are dropped by sequence number -------------------
// The worker stamps a seq at the moment each render is triggered; a message
// whose seq is not newer than the last applied one arrives late and must
// never render over fresher state. Unstamped messages (above) still render.

onMessageListener({
	type: 'card:update',
	seq: 100,
	payload: Object.assign({}, payload, { followUpText: 'Fresh render.' }),
}, {}, () => { /* ack */ });
if (shadow.querySelector('.card').textContent.indexOf('Fresh render.') === -1) {
	fail('a seq-stamped card:update did not render.');
}
let staleResponse = null;
onMessageListener({
	type: 'card:update',
	seq: 99,
	payload: Object.assign({}, payload, { followUpText: 'Stale render.' }),
}, {}, response => { staleResponse = response; });
const textAfterStale = shadow.querySelector('.card').textContent;
if (textAfterStale.indexOf('Stale render.') !== -1) fail('an out-of-order card:update (older seq) was rendered.');
if (textAfterStale.indexOf('Fresh render.') === -1) fail('a dropped stale update disturbed the newer render.');
if (!staleResponse || !staleResponse.dropped) fail('a dropped stale update was not acknowledged as dropped.');
onMessageListener({
	type: 'card:update',
	seq: 101,
	payload: Object.assign({}, payload, { followUpText: 'Newer render.' }),
}, {}, () => { /* ack */ });
if (shadow.querySelector('.card').textContent.indexOf('Newer render.') === -1) {
	fail('a newer-seq card:update after a dropped one did not render.');
}
// An equal seq is stale too — "not newer" is the rule, and card:show obeys it
// exactly like card:update.
onMessageListener({
	type: 'card:show',
	seq: 101,
	payload: Object.assign({}, payload, { followUpText: 'Equal-seq render.' }),
}, {}, () => { /* ack */ });
if (shadow.querySelector('.card').textContent.indexOf('Equal-seq render.') !== -1) {
	fail('a card:show with an equal (not newer) seq was rendered.');
}
onMessageListener({ type: 'card:update', seq: 102, payload }, {}, () => { /* restore */ });

// -- the walker's code-only remainder: a count line, Full style only --------
// The panel lists the markup; the card is too small for it, so the card
// carries the count and names the control that reaches the panel. This is the
// pinned replacement for the catalogue's card-facing "name the way to the
// panel" rule, which cannot see an inline card literal.

const CODE_ONLY_WALKER_TYPES = [{ id: 'images', label: 'Images' }, { id: 'icons', label: 'Icons' }];
function cardTextWithWalker(extra) {
	const walker = Object.assign({ types: CODE_ONLY_WALKER_TYPES, activeTypeId: 'images', index: -1 }, extra);
	onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { walker }) }, {}, () => { /* ack */ });
	return shadow.querySelector('.card').textContent;
}

// The code-only line starts with its count and names the header control that
// reaches the panel.
function codeOnlyLine(count) {
	const openLabel = shadow.querySelector('.header button[data-verb="open-panel"]').textContent.trim();
	return Array.from(shadow.querySelectorAll('.walker-line'))
		.find(el => new RegExp(`^${count}\\b`).test(el.textContent) && el.textContent.indexOf(openLabel) !== -1);
}
cardTextWithWalker({ counts: { images: 2, icons: 0 }, codeOnly: { images: 1, icons: 0 } });
if (!codeOnlyLine(1)) {
	fail('the Full card does not carry the singular code-only line.');
}
cardTextWithWalker({ counts: { images: 2, icons: 0 }, codeOnly: { images: 3, icons: 0 } });
if (!codeOnlyLine(3)) {
	fail('the Full card does not carry the plural code-only line.');
}
if (/in code only/.test(cardTextWithWalker({ counts: { images: 2, icons: 0 }, codeOnly: { images: 0, icons: 0 } }))) {
	fail('a card with no code-only instances still printed the code-only line.');
}
// An older cached content script omits the key: the line simply does not
// render, and nothing throws.
if (/in code only/.test(cardTextWithWalker({ counts: { images: 2, icons: 0 } }))) {
	fail('a payload with no codeOnly key still printed the code-only line.');
}
// Two honesty statements, neither masking the other: nothing is rendered on
// this page, and some instances are in the code.
cardTextWithWalker({ counts: { images: 0, icons: 0 }, codeOnly: { images: 2, icons: 0 } });
const walkerLines = Array.from(shadow.querySelectorAll('.walker-line'));
const noneLine = walkerLines.find(el => CODE_ONLY_WALKER_TYPES.every(t => el.textContent.indexOf(t.label) === 0 || el.textContent.indexOf(`, ${t.label}`) !== -1));
if (!noneLine || !codeOnlyLine(2) || noneLine === codeOnlyLine(2)) {
	fail('the all-zero honest line and the code-only line do not coexist.');
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- minimal style (the default) --------------------------------------------
// The question, the answers, one Next-element control and the safety copy —
// no progress line, no guidance, no counts text, no global-shortcut line.
// Non-compact minimal relies on visible key chips and the focus hint without
// repeating a Card keys prose line; compact minimal hides chips and renders
// ONE compact Card keys line naming only its live keys (settings-gated,
// asserted further below). E advances; Shift+E, T and F are inert because
// their buttons are not shown.

const minimalPayload = Object.assign({}, payload, {
	style: 'minimal',
	naSuggestion: 'The Scanner found no icons in the fully scanned sample. Automated detection can miss dynamic or unusual content. Check the sample before marking this N/A.',
	naPhrase: 'icons',
	answer: '',
	failing: false,
});
delete minimalPayload.guidance;
delete minimalPayload.guidanceMore;
onMessageListener({ type: 'card:update', seq: 200, payload: minimalPayload }, {}, () => { /* ack */ });
const minimalText = shadow.querySelector('.card').textContent;
// The quick N/A writes report wording too, which a hint beside it says.
{
	const quickNa = shadow.querySelector('button[data-verb="quick-na"]');
	const hintId = quickNa && quickNa.getAttribute('aria-describedby');
	const quickHint = hintId ? shadow.getElementById(hintId) : null;
	if (!quickHint || quickHint.textContent !== window.ScannerContent.text('guided.na.quickHint')) {
		fail('the card\'s quick N/A has no hint saying it writes report wording.');
	}
}
if (/Step 5 of 73/.test(minimalText)) fail('the minimal card still shows the step/progress line.');
// The minimal card carries ONE momentum line, scoped to the stage — no
// walkthrough-wide count, no percentage, no bar.
const stageLine = shadow.querySelector('.progress');
if (!stageLine || !/\b4\b/.test(stageLine.textContent) || !/\b7\b/.test(stageLine.textContent)) {
	fail('the minimal card does not show its stage-scoped progress line.');
}
if (/1 of 60/.test(minimalText) || /%/.test(minimalText)) {
	fail('the minimal card\'s momentum line is not stage-scoped and count-only.');
}
if (shadow.querySelectorAll('.progress').length !== 1) {
	fail(`the minimal card renders ${shadow.querySelectorAll('.progress').length} progress lines instead of one.`);
}
// A payload with no stage counts renders no line at all rather than "0 of 0".
onMessageListener({ type: 'card:update', payload: Object.assign({}, minimalPayload, { stageProgress: { answered: 0, total: 0 } }) }, {}, () => { /* ack */ });
if (/This stage:/.test(shadow.querySelector('.card').textContent)) {
	fail('a stage with no check steps still printed a momentum line.');
}
onMessageListener({ type: 'card:update', payload: minimalPayload }, {}, () => { /* restore */ });
if (/Ctrl Shift P/.test(minimalText)) fail('the minimal card still shows the global-shortcut hint line.');
if (/Detected here:/.test(minimalText)) fail('the minimal card still shows the detected-counts strip.');
// The code-only count is Full-style furniture too — minimal stays lean.
onMessageListener({
	type: 'card:update',
	payload: Object.assign({}, minimalPayload, {
		walker: { types: CODE_ONLY_WALKER_TYPES, activeTypeId: 'images', index: -1, counts: { images: 0, icons: 0 }, codeOnly: { images: 3, icons: 0 } },
	}),
}, {}, () => { /* ack */ });
if (/in code only/.test(shadow.querySelector('.card').textContent)) {
	fail('the minimal card shows the code-only count line.');
}
onMessageListener({ type: 'card:update', payload: minimalPayload }, {}, () => { /* restore */ });
if (minimalText.indexOf('chrome://extensions/shortcuts') !== -1) {
	fail('the minimal card sends the auditor to chrome://extensions/shortcuts.');
}
// The way into the card is named on the DEFAULT style too — the auditor who
// has not found the shortcut is the one looking at the minimal card.
if (minimalText.indexOf(minimalPayload.commandKeys['guided-focus-card'].replaceAll('+', ' ')) === -1) {
	fail('the minimal card does not name the way into it.');
}
// Non-compact minimal card relies on visible .key-chip badges and .focus-hint
// without duplicating the Card keys prose line.
if (/Card keys:/.test(minimalText)) {
	fail('the non-compact minimal card duplicated the Card keys prose line beside visible key chips.');
}
if (!shadow.querySelector('.focus-hint')) {
	fail('the non-compact minimal card lost its .focus-hint line.');
}
[['yes', '1'], ['no', '2'], ['na', '3'], ['untested', '4']].forEach(([verb, key]) => {
	const chip = shadow.querySelector(`button[data-verb="${verb}"] .key-chip`);
	if (!chip || chip.textContent !== key) {
		fail(`the non-compact minimal card is missing its visible ${key} key chip on ${verb}.`);
	}
});
// In compact mode (short or narrow viewport), .key-chip badges are hidden so
// the open compact minimal card renders the Card keys hint line listing only
// live keys – 1/2/3/4 with the answer row, E for Show next element – and never
// the inert Shift+E/T/F.
compactMql.setMatches(true);
if (!shadow.querySelector('.card.compact.compact-closed')) {
	fail('matching the compact viewport query did not rest the card as the compact bar.');
}
if (!shadow.querySelector('button[data-verb="turn-off-card"]')) fail('the closed compact bar cannot turn off the card.');
const compactToggle = shadow.querySelector('button[data-verb="compact-toggle"]');
if (!compactToggle) fail('the compact bar rendered no toggle button.');
compactToggle.click();
if (!shadow.querySelector('.card.compact.compact-open')) {
	fail('activating the compact bar toggle did not open the compact card.');
}
if (!shadow.querySelector('button[data-verb="turn-off-card"]')) fail('the open compact card cannot turn off the card.');
const compactMinimalText = shadow.querySelector('.card').textContent;
const minimalHintKeys = Array.from(shadow.querySelectorAll('.hint'))
	.map(el => Array.from(el.textContent.matchAll(/(?:: |, )(\S+) /g)).map(m => m[1]).join(' '));
if (!minimalHintKeys.some(keys => keys.indexOf('1 2 3 4 E') === 0)) {
	fail('the compact minimal card does not show its compact live-key hint line.');
}
if (/Shift E/.test(compactMinimalText) || /T element type/.test(compactMinimalText) || compactMinimalText.includes(window.ScannerContent.text('walker.hint.focus'))) {
	fail('the compact minimal hint line lists keys whose buttons minimal does not show.');
}
compactMql.setMatches(false);
if (shadow.querySelector('.card').classList.contains('compact')) {
	fail('leaving the compact viewport query did not restore the non-compact card.');
}
if (/Shift E/.test(minimalText) || /T element type/.test(minimalText) || minimalText.includes(window.ScannerContent.text('walker.hint.focus'))) {
	fail('the minimal card lists keys whose buttons minimal does not show.');
}
if (minimalText.indexOf('Do all images have appropriate alt text?') === -1) fail('the minimal card lost the question text.');
if (minimalText.indexOf('Automated detection can miss dynamic or unusual content.') === -1) fail('the minimal card dropped the quick-N/A safety offer.');
if (minimalText.indexOf(window.ScannerContent.text('guided.na.quickAction')) === -1) fail('the quick-N/A action does not require tester confirmation.');
const minimalVerbs = Array.from(shadow.querySelectorAll('button[data-verb]')).map(b => b.dataset.verb);
if (!minimalVerbs.includes('walker-advance')) fail('the minimal card has no Next element control.');
['walker-next', 'walker-prev', 'walker-type', 'walker-focus', 'next'].forEach(verb => {
	if (minimalVerbs.includes(verb)) fail(`the minimal card still renders the ${verb} button.`);
});
const advanceBtn = shadow.querySelector('button[data-verb="walker-advance"]');
if (!advanceBtn || advanceBtn.getAttribute('aria-keyshortcuts') !== 'E') fail('the Show next element control does not expose aria-keyshortcuts="E".');
onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
const minimalFocused = shadow.activeElement;
sentVerbs.length = 0;
press(minimalFocused, 'e');
if (!sentVerbs.some(m => m && m.verb === 'walker-advance')) fail('E on the minimal card did not send walker-advance.');
sentVerbs.length = 0;
press(minimalFocused, 'E', { shiftKey: true });
press(minimalFocused, 't');
press(minimalFocused, 'f');
if (sentVerbs.length) fail(`keys without visible minimal-card buttons sent verbs: ${sentVerbs.map(m => m.verb).join(', ')}.`);
sentVerbs.length = 0;
press(minimalFocused, '1');
if (!sentVerbs.some(m => m && m.verb === 'yes')) fail('the 1 key stopped answering on the minimal card.');
// The failing detail strip stays functional in the minimal style.
onMessageListener({ type: 'card:update', seq: 201, payload: Object.assign({}, minimalPayload, { failing: true, answer: 'no' }) }, {}, () => { /* ack */ });
if (!shadow.querySelector('textarea[data-role="card-wording"]')) fail('the minimal card dropped the failing detail strip.');
// Belt and braces: the minimal card never renders the note hint, even when
// a noteHint rides the payload — the worker does not compose it for minimal,
// and the card guards against it too.
if (shadow.querySelector('.card').textContent.indexOf('Say which image.') !== -1) {
	fail('the minimal card rendered the note hint paragraph (hints are Full-card only).');
}
onMessageListener({ type: 'card:update', seq: 202, payload }, {}, () => { /* restore */ });

// -- a sweep-active check is panel-first (page-sweep × card) ----------------
// While a page sweep runs on the check's stage, the card must not answer: no
// Yes/No/N-A row, no walker or detail strip — just the sweep notice and an
// Open-the-panel affordance. The 1/2/3 keys rest with their hidden buttons.

const sweepPayload = Object.assign({}, payload, {
	questionId: 'q-p1-color-only',
	sweepActive: true,
	nextLine: 'A page sweep is running for the Page scan stage – open the Auditpad Scanner panel to finish it. Answers are written when you confirm the sweep review.',
	walker: null,
	manualChecks: 0,
	failing: false,
	answer: '',
	naSuggestion: '',
	naPhrase: '',
	followUpText: '',
});
onMessageListener({ type: 'card:update', seq: 203, payload: sweepPayload }, {}, () => { /* ack */ });
const sweepVerbs = Array.from(shadow.querySelectorAll('button[data-verb]')).map(b => b.dataset.verb);
['yes', 'no', 'na'].forEach(verb => {
	if (sweepVerbs.includes(verb)) fail(`a sweep-active check still renders the ${verb} answer button.`);
});
if (!sweepVerbs.includes('open-panel')) fail('a sweep-active check has no Open-the-panel action.');
if (sweepVerbs.includes('next-page')) fail('a sweep-active check still offered Open next sample page.');
if (shadow.querySelector('textarea[data-role="card-wording"]')) fail('a sweep-active check still rendered the failing detail strip.');
const sweepText = shadow.querySelector('.card').textContent;
if (sweepText.indexOf('A page sweep is running for the Page scan stage') === -1) {
	fail('a sweep-active check did not render the sweep notice line.');
}
// Exactly one Open-panel control — the
// header one — and the body copy names it instead of duplicating it.
const sweepOpeners = openPanelControls();
if (sweepOpeners.length !== 1) {
	fail(`a sweep-active check offers ${sweepOpeners.length} Open-panel controls instead of exactly one.`);
}
if (!sweepOpeners[0].closest('.header')) {
	fail('the sweep card\'s single Open panel control is not the header one.');
}
if (sweepText.split(sweepOpeners[0].textContent.trim()).length - 1 < 2) {
	fail('the sweep notice does not name the header Open panel control.');
}
// The 1 key is inert while the answer row is hidden (Dragon rule).
onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
const sweepFocused = shadow.activeElement;
sentVerbs.length = 0;
press(sweepFocused, '1');
if (sentVerbs.length) fail('the 1 key sent a verb while a sweep was active (the answer row is inert).');
onMessageListener({ type: 'card:update', seq: 204, payload }, {}, () => { /* restore */ });

// -- the one-action undo sits beside the outcome line -----------------------
// The undo is part of the persistent shell, on a row with the live region it
// reverses the outcome of — a sibling of that region, never inside it. Its
// label and its presence are driven per payload; a payload with nothing to
// undo hides it rather than rebuilding the row.

const undoBtn = shadow.querySelector('button[data-verb="undo"]');
if (!undoBtn) fail('the card shell has no persistent undo control.');
if (undoBtn.parentElement !== shadow.querySelector('.status-row')) fail('the undo control is not on the outcome row.');
if (shadow.querySelector('.status-row').parentElement !== shadow.querySelector('.card')) {
	fail('the outcome row is not a direct child of the card shell.');
}
if (shadow.querySelector('.status').contains(undoBtn)) fail('the undo control sits inside the live region.');
if (!undoBtn.classList.contains('ghost')) fail('the undo control is not the ghost weight.');
if (!undoBtn.hidden) fail('a payload without undo still showed the undo control.');
if (allVerbs().includes('undo')) fail('a payload without undo still offered the undo verb.');
onMessageListener({ type: 'card:update', seq: 300, payload: Object.assign({}, payload, { undo: { label: 'Undo last answer' } }) }, {}, () => { /* ack */ });
if (shadow.querySelector('button[data-verb="undo"]') !== undoBtn) fail('the undo control was rebuilt rather than driven.');
if (undoBtn.hidden) fail('an undoable payload left the undo control hidden.');
if (undoBtn.textContent !== 'Undo last answer') fail(`the undo control is labelled "${undoBtn.textContent}" instead of "Undo last answer".`);
sentVerbs.length = 0;
undoBtn.click();
if (!sentVerbs.some(m => m && m.verb === 'undo')) fail('clicking Undo did not send the undo verb.');
onMessageListener({ type: 'card:update', seq: 301, payload: Object.assign({}, payload, { undo: { label: 'Undo evidence capture' } }) }, {}, () => { /* ack */ });
if (undoBtn.textContent !== 'Undo evidence capture') {
	fail('an evidence-capture undo did not render its "Undo evidence capture" label.');
}
// A refresh while the keyboard rests on Undo leaves it there, and a refresh
// that hides it lands on the card, so a stray Enter never answers.
undoBtn.focus();
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { undo: { label: 'Undo evidence capture' } }) }, {}, () => { /* ack */ });
if (shadow.activeElement !== undoBtn) fail('a card refresh moved focus off the undo control.');
onMessageListener({ type: 'card:update', payload }, {}, () => { /* nothing left to undo */ });
if (shadow.activeElement && shadow.activeElement.dataset && ['yes', 'no', 'na', 'untested'].includes(shadow.activeElement.dataset.verb)) {
	fail('hiding the undo control moved focus onto an answer button.');
}
onMessageListener({ type: 'card:update', payload: Object.assign({}, payload, { undo: { label: 'Undo last answer' } }) }, {}, () => { /* ack */ });
onMessageListener({ type: 'card:update', seq: 302, payload: Object.assign({}, minimalPayload, { undo: { label: 'Undo last answer' } }) }, {}, () => { /* ack */ });
if (undoBtn.hidden) fail('the minimal card hid the undo control.');
// Entry focus is the work the auditor came to do, never the reversal beside
// the outcome line.
onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
if (shadow.activeElement === undoBtn) fail('card:focus landed on the undo beside the outcome line.');
// A hidden undo is not somewhere arrow roving can land either.
onMessageListener({ type: 'card:update', payload: minimalPayload }, {}, () => { /* nothing to undo */ });
onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
const rovingStart = shadow.activeElement;
for (let i = 0; i < 12; i++) {
	press(shadow.activeElement, 'ArrowRight');
	if (shadow.activeElement === undoBtn) fail('arrow roving landed on the hidden undo control.');
}
if (!rovingStart) fail('card:focus did not land anywhere before the roving walk.');

// -- shortcut hint lines are settings-gated -------------------------------
// shortcutHints false removes hint lines in BOTH styles; absent defaults on.

onMessageListener({ type: 'card:update', seq: 303, payload: Object.assign({}, minimalPayload, { shortcutHints: false }) }, {}, () => { /* ack */ });
if (/Card keys:/.test(shadow.querySelector('.card').textContent)) {
	fail('shortcutHints false still rendered the minimal hint line.');
}
onMessageListener({ type: 'card:update', seq: 304, payload: Object.assign({}, payload, { shortcutHints: false }) }, {}, () => { /* ack */ });
const fullNoHintsText = shadow.querySelector('.card').textContent;
if (/Card keys:/.test(fullNoHintsText) || /Ctrl Shift P/.test(fullNoHintsText)) {
	fail('shortcutHints false still rendered the Full-style hint lines.');
}

// -- Open next sample page waits until the check has come to rest -----------
// Gated on a multi-page sample AND on an answered check with nothing waiting
// on an answer: while the decision is still open, the answer is the only thing
// the card asks for. Present in both styles; buttons only (no card key); never
// on a sweep-active check (asserted in the sweep section).

onMessageListener({ type: 'card:update', seq: 305, payload }, {}, () => { /* unanswered, samplePageCount 3 */ });
if (allVerbs().includes('next-page')) {
	fail('an unanswered check offered Open next sample page beside the answer decision.');
}
const restedPayload = Object.assign({}, payload, { answer: 'no' });
onMessageListener({ type: 'card:update', seq: 306, payload: restedPayload }, {}, () => { /* rested, full style */ });
const nextPageBtn = shadow.querySelector('button[data-verb="next-page"]');
if (!nextPageBtn) fail('a rested check on a multi-page sample rendered no Open next sample page button (full style).');
if (!nextPageBtn.textContent.trim()) {
	fail('the next-page button has no visible label.');
}
if (nextPageBtn.getAttribute('aria-keyshortcuts')) fail('the next-page button wrongly carries a card key.');
sentVerbs.length = 0;
nextPageBtn.click();
if (!sentVerbs.some(m => m && m.verb === 'next-page')) fail('clicking Open next sample page did not send the next-page verb.');
// A revealed follow-up is a live answer target, so the check is not at rest.
onMessageListener({ type: 'card:update', seq: 307, payload: Object.assign({}, restedPayload, { followUpText: 'Are links underlined?' }) }, {}, () => { /* ack */ });
if (allVerbs().includes('next-page')) fail('a check with a live follow-up still offered Open next sample page.');
onMessageListener({ type: 'card:update', seq: 308, payload: Object.assign({}, minimalPayload, { answer: 'no' }) }, {}, () => { /* minimal, rested */ });
if (!allVerbs().includes('next-page')) fail('the rested minimal card did not offer Open next sample page.');
onMessageListener({ type: 'card:update', seq: 309, payload: Object.assign({}, restedPayload, { samplePageCount: 1 }) }, {}, () => { /* ack */ });
if (allVerbs().includes('next-page')) fail('a single-page sample still offered Open next sample page.');
onMessageListener({ type: 'card:update', seq: 310, payload }, {}, () => { /* restore */ });

// -- Open panel gives instant local feedback ------------------------------
// The worker round trip can be slow on a cold worker, so the click itself
// writes "Opening the panel…" into the status region before sending.

const statusRegion = shadow.querySelector('.status');
statusRegion.textContent = '';
shadow.querySelector('.header button[data-verb="open-panel"]').click();
if (!statusRegion.textContent.trim()) {
	fail('clicking Open panel did not write an instant status.');
}

// -- card:status-clear empties the status region without rebuilding it ------
// Silent walker moves clear stale announcement text.

onMessageListener({ type: 'card:announce', text: 'Stale walker cue.' }, {}, () => { /* ack */ });
if (statusRegion.textContent !== 'Stale walker cue.') fail('card:announce did not seed the status region.');
onMessageListener({ type: 'card:status-clear' }, {}, () => { /* ack */ });
if (statusRegion.textContent !== '') fail('card:status-clear did not empty the status region.');
if (shadow.querySelector('.status') !== statusRegion) fail('card:status-clear rebuilt the status region – it must be the same node.');

// -- the keyboard-never-reached-the-page fallback -------------------------
// A recorder start that closed the panel can leave the keyboard in browser
// chrome. The worker announces that through the card's one status region and
// takes it down again when the page reports the keyboard back (or when the
// recording stops) – both of those arrive here as card:status-clear.

const STRANDED_LINE = window.ScannerContent.text('guided.recording.pageNotReached');
onMessageListener({ type: 'card:announce', text: STRANDED_LINE }, {}, () => { /* ack */ });
if (statusRegion.textContent !== STRANDED_LINE) {
	fail('the keyboard-handover fallback did not render in the card status region.');
}
if (statusRegion.getAttribute('role') !== 'status' || statusRegion.getAttribute('aria-live') !== 'polite') {
	fail('the keyboard-handover fallback is not announced the way every other card status line is.');
}
// The card rebuilds constantly (payload updates); the outstanding line must
// survive them, or it would vanish before it could be acted on.
onMessageListener({ type: 'card:update', seq: 311, payload }, {}, () => { /* ack */ });
if (shadow.querySelector('.status') !== statusRegion || statusRegion.textContent !== STRANDED_LINE) {
	fail('a card rebuild lost the keyboard-handover fallback.');
}
onMessageListener({ type: 'card:status-clear' }, {}, () => { /* ack */ });
if (statusRegion.textContent !== '') fail('the keyboard-handover fallback did not clear when the page reported focus.');
// The line is the catalogue's, never the card's own literal.
if (cardSource.includes(STRANDED_LINE)) fail('the card carries the fallback line as its own literal.');

// -- the 320 px reflow walkthrough takes the card over while armed ----------
// The page in front of the auditor is the narrow window, so the card shows
// the check they are on and nothing else. Advancing sends a verb and writes
// nothing; logging a failure needs the panel's finding form, which the card
// says so rather than pretending to offer.

const walkthroughPayload = Object.assign({}, payload, {
	reflow320: {
		armed: true,
		stepIndex: 1,
		stepCount: 4,
		step: { id: 'horizontal-scroll', prompt: 'Check the page scrolls up and down only.', presetId: 'reflow-horizontal-scroll' },
	},
});
onMessageListener({ type: 'card:update', payload: walkthroughPayload }, {}, () => { /* ack */ });
const walkthroughText = shadow.textContent;
const walkthroughCounter = shadow.querySelector('.progress');
if (!walkthroughCounter || !/\b2\b/.test(walkthroughCounter.textContent) || !/\b4\b/.test(walkthroughCounter.textContent)) fail('the armed card did not count the check the auditor is on.');
if (!walkthroughText.includes(walkthroughPayload.reflow320.step.prompt)) fail('the armed card did not show the current check prompt.');
if (shadow.querySelector('button[data-verb="yes"]')) fail('the armed card still offered the guided answer row.');
const walkthroughLog = shadow.querySelector('button[data-verb="reflow320-log"]');
const walkthroughNext = shadow.querySelector('button[data-verb="reflow320-next"]');
if (!walkthroughLog || !walkthroughLog.textContent.trim()) fail('the armed card did not offer Log a finding.');
if (!walkthroughNext || !walkthroughNext.textContent.trim()) fail('the armed card did not offer the next-check control.');
if (!Array.from(shadow.querySelectorAll('.hint')).some(el => el.textContent.indexOf(walkthroughLog.textContent.trim()) !== -1)) fail('the armed card did not say where the finding form lives.');
sentVerbs.length = 0;
walkthroughNext.click();
if (!sentVerbs.some(m => m && m.type === 'guided:card-verb' && m.verb === 'reflow320-next')) {
	fail('the next-check control did not send the reflow320-next verb.');
}
if (sentVerbs.some(m => m && m.type === 'guided:card-verb' && ['yes', 'no', 'na'].includes(m.verb))) {
	fail('advancing the walkthrough answered the guided check.');
}
// Disarming hands the card back to the walkthrough step it was showing.
onMessageListener({ type: 'card:update', payload }, {}, () => { /* ack */ });
if (!shadow.querySelector('button[data-verb="yes"]')) fail('restoring the normal view did not hand the card back to the guided check.');

// -- the recording row on a stage brief ------------------------------------
// The line shown before a recording starts is the SAME shared constant the
// panel speaks as it closes — read here from the catalogue, so an equal
// literal in either surface would fail. The row also carries the recorder
// state on its verb: the worker has to tell a stop from a start before its
// first await, or the click's user gesture is spent and the panel cannot be
// reopened.

// The card acts with the auditor already on the page, so it speaks the
// on-page line rather than the panel's hand-the-page-back one.
const RECORDING_STARTED_LINE = window.ScannerContent.text('guided.recording.startedOnPage');
const briefPayload = {
	stepType: 'milestone', kind: 'stage-brief', stageId: 'keyboard',
	questionText: 'Keyboard stage brief',
	nextLine: 'In the panel, read the keyboard stage brief.',
	stepNumber: 9, stepCount: 73, progress: { answered: 0, total: 60 },
	style: 'full', answer: '', naAllowed: false,
	recording: { active: false },
};
onMessageListener({ type: 'card:update', payload: briefPayload }, {}, () => { /* ack */ });
const recStartBtn = shadow.querySelector('button[data-verb="toggle-recording"]');
if (!recStartBtn) fail('the stage brief did not render the recording control.');
const recStartLabel = recStartBtn.textContent.trim();
const recLines = Array.from(shadow.querySelectorAll('.walker-line')).map(p => p.textContent);
if (!recLines.includes(RECORDING_STARTED_LINE)) {
	fail(`the inactive recording line is not the shared constant: ${JSON.stringify(recLines)}.`);
}
sentVerbs.length = 0;
recStartBtn.click();
const startVerb = sentVerbs.find(m => m && m.verb === 'toggle-recording');
if (!startVerb) fail('the card Start did not send the toggle-recording verb.');
if (startVerb.recordingActive !== false) {
	fail('a card Start did not report the recorder as stopped, so the worker would open the panel on a start.');
}

onMessageListener({ type: 'card:update', payload: Object.assign({}, briefPayload, { recording: { active: true } }) }, {}, () => { /* ack */ });
const recStopBtn = shadow.querySelector('button[data-verb="toggle-recording"]');
if (!recStopBtn || !recStopBtn.textContent.trim() || recStopBtn.textContent.trim() === recStartLabel) {
	fail('an active recording did not render the Stop control.');
}
const activeLines = Array.from(shadow.querySelectorAll('.walker-line')).map(p => p.textContent);
if (activeLines.includes(RECORDING_STARTED_LINE) || !activeLines.some(line => line.trim())) {
	fail(`the active recording line changed: ${JSON.stringify(activeLines)}.`);
}
sentVerbs.length = 0;
recStopBtn.click();
const stopVerb = sentVerbs.find(m => m && m.verb === 'toggle-recording');
if (!stopVerb || stopVerb.recordingActive !== true) {
	fail('a card Stop did not report the recorder as running, so the worker could not reopen the panel.');
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* ack */ });

// -- entry focus never lands on Open panel ---------------------------------
// The focus-card command exists to put the auditor into the walkthrough, so
// it prefers the answer row, then the step's primary action, then any other
// body control. The header is the last resort: landing on Open panel would
// leave the walkthrough one keypress from another surface.

function focusEntryVerb(entryPayload) {
	onMessageListener({ type: 'card:update', payload: entryPayload }, {}, () => { /* ack */ });
	onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
	const el = shadow.activeElement;
	return el && el.dataset ? el.dataset.verb : '';
}
// A stage brief carries Continue as its one filled action.
const briefEntry = {
	stepType: 'milestone', kind: 'stage-brief', stageId: 'keyboard',
	questionText: 'Keyboard stage brief', nextLine: 'In the panel, read the keyboard stage brief.',
	stepNumber: 9, stepCount: 73, progress: { answered: 0, total: 60 },
	style: 'full', answer: '', naAllowed: false, theme: 'dark',
};
if (focusEntryVerb(briefEntry) !== 'continue-step') {
	fail(`card:focus on a stage brief landed on "${focusEntryVerb(briefEntry)}" instead of its filled action.`);
}
// A milestone with no body action at all still keeps away from Open panel —
// it has no body button, so the header is the honest last resort, and Move
// card is preferred over the panel opener.
const milestoneEntry = {
	stepType: 'milestone', kind: 'setup', questionText: 'Project setup',
	nextLine: 'In the panel, confirm the project setup – use Open panel above.',
	stepNumber: 1, stepCount: 73, progress: { answered: 0, total: 60 },
	style: 'full', answer: '', naAllowed: false, theme: 'dark',
};
if (focusEntryVerb(milestoneEntry) === 'open-panel') {
	fail('card:focus on a milestone landed on the Open panel button.');
}
// A rested check has no answer row; entry still keeps to the body.
const restedEntry = Object.assign({}, payload, { answer: 'yes', failing: false, walker: null });
const restedVerb = focusEntryVerb(restedEntry);
if (restedVerb === 'open-panel') fail('card:focus on a rested check landed on the Open panel button.');
if (shadow.activeElement.classList.contains('header-btn')) {
	fail(`card:focus on a rested check landed on the header control "${restedVerb}" instead of a step control.`);
}
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- an answer keeps the keyboard in the step -------------------------------
// Answering takes the pressed button away when the worker's update lands: No
// opens the failing strip, and Yes with advance off rests the check. Focus
// then goes to the work left on the step, as card:focus would put it, and
// never to a header control such as Open panel.

function focusAfterAnswer(verb, answeredPayload) {
	const open = Object.assign({}, payload, { answer: '', failing: false, walker: null });
	onMessageListener({ type: 'card:update', payload: open }, {}, () => { /* ack */ });
	const answerBtn = shadow.querySelector(`button[data-verb="${verb}"]`);
	if (!answerBtn) fail(`the open check rendered no ${verb} button.`);
	answerBtn.focus();
	answerBtn.click();
	onMessageListener({ type: 'card:update', payload: answeredPayload }, {}, () => { /* ack */ });
	return shadow.activeElement;
}
// The fourth column names the control that holds the work left on the step:
// No leaves the failing strip's Save wording as the step's filled action, and
// an untested answer still waiting for its reason leaves the reason field.
const describeFocus = el => (el && el.dataset ? (el.dataset.verb || el.dataset.role || el.tagName.toLowerCase()) : 'nothing');
[
	['untested', Object.assign({}, payload, {
		answer: 'untested', failing: false, walker: null,
		notTested: { questionId: payload.questionId, needsReason: true, reason: '' },
	}), 'Untested with a reason still needed',
	landed => landed.tagName === 'TEXTAREA' && landed.dataset.role === 'card-reason'],
	['no', Object.assign({}, payload, { answer: 'no', failing: true, walker: null }), 'No',
		landed => landed.dataset.verb === 'save-wording'],
	['yes', Object.assign({}, payload, { answer: 'yes', failing: false, walker: null }), 'Yes with advance off',
		null],
].forEach(([verb, answered, name, landsOnWork]) => {
	const landed = focusAfterAnswer(verb, answered);
	if (!landed || !landed.dataset) fail(`after ${name} on the card, focus left the card.`);
	if (landed.classList.contains('header-btn')) {
		fail(`after ${name} on the card, focus landed on the header control "${landed.dataset.verb}" instead of the step.`);
	}
	if (landsOnWork && !landsOnWork(landed)) {
		fail(`after ${name} on the card, focus landed on "${describeFocus(landed)}" instead of the work left on the step.`);
	}
});
onMessageListener({ type: 'card:update', payload }, {}, () => { /* restore */ });

// -- the way-in line stands down while the card holds focus ----------------
// The line exists for the auditor who has not reached the card yet, so it is a
// row the working state does not spend. The card marks itself while it holds
// focus and the stylesheet hides the line on that mark, so the row goes
// without the paragraph being rebuilt out from under a rebuild.

onMessageListener({ type: 'card:update', seq: 320, payload }, {}, () => { /* ack */ });
const cardShell = shadow.querySelector('.card');
const focusHintLine = shadow.querySelector('.focus-hint');
if (!focusHintLine) fail('the card renders no focus-shortcut line.');
if (!focusHintLine.classList.contains('hint')) fail('the focus-shortcut line is not one of the card\'s hint lines.');
const cardStyleText = shadow.querySelector('style').textContent;
if (cardStyleText.indexOf('.card.has-focus .focus-hint { display: none; }') === -1) {
	fail('the stylesheet does not hide the focus-shortcut line while the card holds focus.');
}
document.getElementById('page-input').focus();
if (cardShell.classList.contains('has-focus')) fail('an unfocused card is marked as holding focus.');
onMessageListener({ type: 'card:focus' }, {}, () => { /* ack */ });
if (!cardShell.classList.contains('has-focus')) fail('focusing the card did not mark it as holding focus.');
// Moving between the card's own controls keeps the mark — only focus leaving
// the card takes it off.
press(shadow.activeElement, 'ArrowRight');
if (!cardShell.classList.contains('has-focus')) fail('roving between card controls dropped the card\'s focus mark.');
document.getElementById('page-input').focus();
if (cardShell.classList.contains('has-focus')) fail('focus leaving the card did not bring the way-in line back.');
// The line survives a rebuild, in both styles.
onMessageListener({ type: 'card:update', seq: 321, payload: minimalPayload }, {}, () => { /* ack */ });
if (!shadow.querySelector('.focus-hint')) fail('the minimal card lost the focus-shortcut line on rebuild.');
onMessageListener({ type: 'card:update', seq: 322, payload }, {}, () => { /* restore */ });

// -- one filled action per state, and never on an answer -------------------
// The card offers a single filled button in any state: the step's advance, or
// Save wording after a failing answer. Corrections and reversals take the ghost
// weight. An answer button is never filled — the card must not suggest one of
// the three.

onMessageListener({ type: 'card:update', seq: 323, payload }, {}, () => { /* failing check */ });
const saveNoteBtn = shadow.querySelector('button[data-verb="save-wording"]');
if (!saveNoteBtn) fail('the failing detail strip lost its Save wording button.');
if (saveNoteBtn && !saveNoteBtn.textContent.trim()) fail('the failing strip\'s save button has no visible label.');
if (shadow.querySelector('button[data-verb="save-note"]')) fail('the failing strip still offers Save note.');
if (!saveNoteBtn.classList.contains('primary')) fail('Save wording is not the failing state\'s one filled action.');
['yes', 'no', 'na'].forEach(verb => {
	const btn = shadow.querySelector(`button[data-verb="${verb}"]`);
	if (btn && btn.classList.contains('primary')) fail(`the ${verb} answer button is filled – the card must not suggest an answer.`);
});
const filled = Array.from(shadow.querySelectorAll('button.primary')).filter(b => !b.hidden);
if (filled.length !== 1) {
	fail(`the failing card offers ${filled.length} filled actions instead of one: ${filled.map(b => b.dataset.verb).join(', ')}.`);
}
const captureWeight = shadow.querySelector('button[data-verb="capture-choice"]');
if (captureWeight.classList.contains('primary') || captureWeight.classList.contains('ghost')) {
	fail('Capture evidence is not the ordinary button weight.');
}
// Save wording carries the typed wording and its own instant feedback.
const noteField = shadow.querySelector('textarea[data-role="card-wording"]');
noteField.value = 'The banner image has no alternative text';
shadow.querySelector('.status').textContent = '';
sentVerbs.length = 0;
saveNoteBtn.click();
const savedFromButton = sentVerbs.find(m => m && m.verb === 'save-wording');
if (!savedFromButton || savedFromButton.wording !== 'The banner image has no alternative text') {
	fail('the Save wording button did not send save-wording with the typed wording.');
}
if (!shadow.querySelector('.status').textContent.trim()) {
	fail('pressing Save wording gave no instant local feedback.');
}
// A rested check's correction is a ghost, beside the answer line.
onMessageListener({ type: 'card:update', seq: 324, payload: Object.assign({}, payload, { answer: 'yes', failing: false, walker: null }) }, {}, () => { /* ack */ });
const changeWeight = shadow.querySelector('button[data-verb="change-answer"]');
if (!changeWeight || !changeWeight.classList.contains('ghost')) fail('Change answer is not the ghost weight.');
onMessageListener({ type: 'card:update', seq: 325, payload }, {}, () => { /* restore */ });

// -- Dismiss hint removes itself and hands focus to the field it was about --
const dismissHint = shadow.querySelector('button[data-verb="dismiss-hint"]');
if (!dismissHint) fail('the full card shows no Dismiss hint.');
else {
	dismissHint.focus();
	dismissHint.click();
	if (shadow.querySelector('button[data-verb="dismiss-hint"]')) fail('Dismiss hint did not take the hint away.');
	if (!shadow.activeElement || shadow.activeElement.dataset.role !== 'card-wording') fail('Dismiss hint did not move focus to the report wording.');
}

// -- card-wording is keyboard-reachable without single-key shortcuts and keeps its draft across rebuilds --

const noSingleKeysPayload = Object.assign({}, payload, {
	cardKeys: Object.assign({}, payload.cardKeys, { wording: '' }),
});
onMessageListener({ type: 'card:update', seq: 326, payload: noSingleKeysPayload }, {}, () => { /* ack */ });
const allControlsBeforeWording = Array.from(shadow.querySelectorAll('button, [data-strip-control]')).filter(b => !b.hidden);
const wordingNode = shadow.querySelector('textarea[data-role="card-wording"]');
if (!wordingNode || !wordingNode.dataset.stripControl) fail('the wording textarea is not marked as a strip control for arrow navigation.');
const startControl = allControlsBeforeWording[0];
const wordingIdx = allControlsBeforeWording.indexOf(wordingNode);
if (!startControl || wordingIdx <= 0) fail('card controls ordering unexpected before wording textarea.');
startControl.focus();
for (let step = 0; step < wordingIdx; step += 1) press(shadow.activeElement, 'ArrowRight');
if (shadow.activeElement !== wordingNode) fail('arrow navigation could not reach the wording textarea when single-key shortcuts are empty.');

wordingNode.value = 'Draft in progress';
wordingNode.setSelectionRange(5, 5);
onMessageListener({ type: 'card:update', seq: 327, payload: Object.assign({}, noSingleKeysPayload, { wording: 'Older payload text' }) }, {}, () => { /* ack */ });
const wordingAfterRebuild = shadow.querySelector('textarea[data-role="card-wording"]');
if (shadow.activeElement !== wordingAfterRebuild) fail('mid-typing card rebuild lost focus on the wording textarea.');
if (wordingAfterRebuild.value !== 'Draft in progress' || wordingAfterRebuild.selectionStart !== 5) {
	fail('mid-typing card rebuild dropped the wording draft or caret position.');
}
press(wordingAfterRebuild, 'Tab');
if (!shadow.activeElement || shadow.activeElement.dataset.verb !== 'save-wording') {
	fail('Tab from the wording textarea did not move focus to Save wording.');
}
press(shadow.activeElement, 'ArrowLeft');
if (shadow.activeElement !== wordingAfterRebuild) fail('ArrowLeft from Save wording did not return to the wording textarea.');

// -- card:conceal / card:reveal ref-count nested hides -----------------------

onMessageListener({ type: 'card:conceal' }, {}, () => { /* ack */ });
onMessageListener({ type: 'card:conceal' }, {}, () => { /* ack */ });
if (host.style.display !== 'none') fail('nested card:conceal did not hide the card host.');
onMessageListener({ type: 'card:reveal' }, {}, () => { /* ack */ });
if (host.style.display !== 'none') fail('single card:reveal unhid the card while an outer conceal remained active.');
onMessageListener({ type: 'card:reveal' }, {}, () => { /* ack */ });
if (host.style.display === 'none') fail('balanced card:reveal did not restore the card host.');

// -- card:hide resets optimistic collapse and conceal state for the next card:show --

const collapseCardBtn = shadow.querySelector('button[data-verb="shrink-card"]');
if (!collapseCardBtn) fail('could not find the Shrink card button.');
collapseCardBtn.click();
if (!shadow.querySelector('.card').classList.contains('collapsed')) fail('clicking Shrink card did not immediately collapse the card.');
onMessageListener({ type: 'card:conceal' }, {}, () => { /* ack */ });
onMessageListener({ type: 'card:hide' }, {}, () => { /* ack */ });
onMessageListener({ type: 'card:show', seq: 328, payload }, {}, () => { /* ack */ });
const restoredHost = document.getElementById('__a11y-scanner-card');
const restoredShadow = shadowRoots.find(root => root.host === restoredHost);
if (!restoredHost || !restoredShadow) fail('card:show after card:hide did not mount a fresh card host.');
if (restoredShadow.querySelector('.card').classList.contains('collapsed')) {
	fail('collapsedOverride survived card:hide into the next card:show.');
}
if (restoredHost.style.display === 'none') {
	fail('concealDepth survived card:hide into the next card:show.');
}

onMessageListener({ type: 'card:show', seq: 329, payload: noSingleKeysPayload }, {}, () => { /* ack */ });
const draftField = restoredShadow.querySelector('textarea[data-role="card-wording"]');
draftField.value = '  Unfinished wording\n';
draftField.dispatchEvent(new window.Event('input', { bubbles: true }));
onMessageListener({ type: 'card:hide', seq: 330 }, {}, () => { /* ack */ });
onMessageListener({ type: 'card:update', seq: 329, payload: noSingleKeysPayload }, {}, () => { /* stale */ });
if (document.getElementById('__a11y-scanner-card')) fail('an older update redrew a removed card.');
onMessageListener({ type: 'card:show', seq: 331, payload: noSingleKeysPayload }, {}, () => { /* ack */ });
const restoredDraft = shadowRoots.at(-1).querySelector('textarea[data-role="card-wording"]');
if (restoredDraft?.value !== '  Unfinished wording\n') fail('removing and reopening the card lost the wording draft.');
window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted: true }));
if (document.getElementById('__a11y-scanner-card')) fail('a cached document kept its card.');

// -- the page's own keys still work normally -------------------------------

const pageInput = document.getElementById('page-input');
pageInput.focus();
pageKeys.length = 0;
press(pageInput, 'e');
if (!pageKeys.length) fail('a key pressed in the page itself no longer reaches page listeners.');

console.log('PASS: card keys send their verbs and stop at the shadow boundary; page keys are untouched.');
process.exit(0);
