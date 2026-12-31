'use strict';

/* Smoke test for extension/content/helpers.js — the explicit start's
   tab-start reset and the page-focus handover watcher.
   Run with: node extension/tests/smoke_tab_recorder_focus.js

   No extension API can move system keyboard focus from the side panel into
   the host page, so the explicit start does the one thing the page half
   can do: reset the page's sequential focus navigation starting point to
   the top of the document. That means scrolling to the top and focusing
   the body under a temporary tabindex="-1" that is dropped again — leaving
   the body not keyboard-focusable, nothing injected in the page, and no
   tab stop recorded. A start without the reset (the dialog check's
   contract) must still move nothing at all. Because the panel cannot cause
   the handover, the page reports it: startRecorder and helper:tab-status
   carry pageHasFocus, and window focus/blur broadcast helper:page-focus
   for as long as the recording runs.

   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. */

const path = require('path');
const fs = require('fs');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1><a id="page-link" href="#x">Link</a><input id="page-input"></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
	pretendToBeVisual: true,
});
const { window } = dom;
const { document } = window;
window.ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
window.ScannerTargetSize = require(path.join(__dirname, '..', 'shared', 'target-size.js'));
window.ScannerStructure = require(path.join(__dirname, '..', 'shared', 'structure.js'));
window.ScannerPalette = require(path.join(__dirname, '..', 'shared', 'palette.js'));
window.ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
window.ScannerKeyboard = require(path.join(__dirname, '..', 'shared', 'keyboard-bindings.js'));

// jsdom leaves scrolling unimplemented; record the calls instead.
const scrollCalls = [];
window.scrollTo = (x, y) => { scrollCalls.push([x, y]); };

const sent = [];
let onMessageListener = null;
window.chrome = {
	runtime: {
		sendMessage(message) { sent.push(message); return Promise.resolve({ ok: true }); },
		onMessage: {
			addListener(fn) { onMessageListener = fn; },
		},
	},
};

window.eval(fs.readFileSync(path.join(__dirname, '..', 'content', 'helpers.js'), 'utf8'));
if (!onMessageListener) {
	console.error('FAIL: content/helpers.js did not register a runtime message listener.');
	process.exit(1);
}

function send(message) {
	let response = null;
	onMessageListener(message, {}, r => { response = r; });
	return response;
}

/* The reset is only observable at the instant it runs: the tabindex that
   makes the body focusable is dropped again immediately. Record what the
   body looked like while focus() was called. */
const bodyFocusCalls = [];
const realBodyFocus = document.body.focus.bind(document.body);
document.body.focus = function (opts) {
	bodyFocusCalls.push({
		tabindex: document.body.getAttribute('tabindex'),
		preventScroll: !!(opts && opts.preventScroll),
	});
	return realBodyFocus(opts);
};

// Start from somewhere other than the top, so a reset is observable.
document.getElementById('page-input').focus();
check('the page starts with focus away from the top (the case the reset exists for)',
	document.activeElement === document.getElementById('page-input'));

scrollCalls.length = 0;
const startResponse = send({ type: 'helper:tab-start', explicit: true, resetPageTabStart: true });
check('explicit start responds ok', !!(startResponse && startResponse.ok));
check('the start reports whether the page holds keyboard focus',
	!!startResponse && startResponse.pageHasFocus === document.hasFocus());

check('the reset scrolls the page back to the top', scrollCalls.some(c => c[0] === 0 && c[1] === 0));
check('the reset moves the focus starting point to the body',
	document.activeElement === document.body);
check('the body was focusable only for the instant the starting point moved',
	bodyFocusCalls.length === 1 && bodyFocusCalls[0].tabindex === '-1');
check('the reset does not scroll the page a second time on focus',
	bodyFocusCalls.length === 1 && bodyFocusCalls[0].preventScroll === true);
check('the body is left out of the tab order again',
	!document.body.hasAttribute('tabindex'));
check('the reset leaves nothing focusable injected in the page',
	document.querySelectorAll('[tabindex]').length === 0);
check('no focus sentinel is injected in the page',
	!document.getElementById('__a11y-scanner-focus-top'));

let status = send({ type: 'helper:tab-status' });
check('the starting-point reset records no tab stop',
	!!status && status.recording === true && status.stops.length === 0);
check('the status response reports whether the page holds keyboard focus',
	!!status && status.pageHasFocus === document.hasFocus());

// The page-focus handover watcher: the panel cannot see the page's system
// focus, so every gain and loss is broadcast while the recording runs.
sent.length = 0;
window.dispatchEvent(new window.Event('blur'));
window.dispatchEvent(new window.Event('focus'));
const focusMessages = sent.filter(m => m && m.type === 'helper:page-focus');
check('window focus and blur each broadcast the page-focus handover',
	focusMessages.length === 2);
check('the handover broadcast carries the page\'s own answer',
	focusMessages.every(m => m.focused === document.hasFocus()));

document.getElementById('page-link').focus();
status = send({ type: 'helper:tab-status' });
check('a real page element still records as a tab stop',
	!!status && status.stops.length === 1 && status.stops[0].tag === 'a');

const bar = document.getElementById('__a11y-scanner-recording-bar').shadowRoot;
const stopButton = bar.querySelector('button');
const press = options => {
	const event = new window.KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true });
	document.activeElement.dispatchEvent(event);
	return event.defaultPrevented;
};
const newKey = 'Alt+Shift+U';
send({ type: 'helper:recorder-key', key: newKey });
check('a changed shortcut is visible and named on the running recording bar',
	stopButton.getAttribute('aria-keyshortcuts') === window.ScannerKeyboard.ariaChord(newKey)
	&& bar.querySelector('kbd')?.textContent === window.ScannerPalette.keyLabel(newKey));
check('the old key reaches the page and the new key requests a stop',
	!press({ ctrlKey: true, shiftKey: true, code: 'Period' })
	&& press({ altKey: true, shiftKey: true, code: 'KeyU' })
	&& sent.some(message => message.type === 'scanner:tab-recorder-stop'));
check('holding the new key consumes repeat events without sending another stop',
	press({ altKey: true, shiftKey: true, code: 'KeyU', repeat: true })
	&& sent.filter(message => message.type === 'scanner:tab-recorder-stop').length === 1);
send({ type: 'helper:recorder-key', key: '' });
check('turning off the shortcut leaves the Stop button without a keyboard hint',
	!stopButton.hasAttribute('aria-keyshortcuts') && bar.querySelector('.hint').hidden);

const stopResponse = send({ type: 'helper:tab-stop' });
check('stop responds with the recorded stops', !!stopResponse && stopResponse.ok && stopResponse.stops.length === 1);

sent.length = 0;
window.dispatchEvent(new window.Event('blur'));
window.dispatchEvent(new window.Event('focus'));
check('stopping the recording removes the page-focus listeners',
	!sent.some(m => m && m.type === 'helper:page-focus'));

// The dialog check's contract, unchanged: recording from where focus
// already is, because moving it would destroy the evidence being read.
document.getElementById('page-input').focus();
bodyFocusCalls.length = 0;
scrollCalls.length = 0;
send({ type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
check('a start without resetPageTabStart never moves focus (the dialog contract)',
	document.activeElement === document.getElementById('page-input'));
check('a start without resetPageTabStart never touches the starting point',
	bodyFocusCalls.length === 0 && scrollCalls.length === 0);
check('a start without resetPageTabStart leaves nothing injected in the page',
	document.querySelectorAll('[tabindex]').length === 0 && !document.getElementById('__a11y-scanner-focus-top'));
send({ type: 'helper:tab-stop' });

/* Focus leaving the page, or wrapping from the last tab stop round to the
   first, is not a step in the page's focus order: the stop focus comes back
   to is marked returnedFromOutside and is never recorded as moving backwards
   through the document. A move back up the document within the page still
   is. jsdom does no layout, so every element is given a box here for the
   wrap test's tabbable census. */
{
	const mid = document.createElement('button');
	mid.id = 'page-mid';
	mid.textContent = 'Middle';
	document.getElementById('page-input').before(mid);
	window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
	window.Element.prototype.getBoundingClientRect = function () { return { top: 0, left: 0, right: 10, bottom: 10, width: 10, height: 10, x: 0, y: 0 }; };
	const link = document.getElementById('page-link');
	const input = document.getElementById('page-input');
	send({ type: 'helper:tab-start', explicit: true, resetPageTabStart: false });
	link.focus();
	mid.focus();
	input.focus();
	link.focus();
	let stops = send({ type: 'helper:tab-status' }).stops;
	const wrap = stops[stops.length - 1];
	check('a Tab from the last stop round to the first is marked as focus returning, not moving backwards',
		!!wrap && wrap.selector === '#page-link' && wrap.returnedFromOutside === true && wrap.domBackwards === false, JSON.stringify(wrap));
	mid.focus();
	link.focus();
	stops = send({ type: 'helper:tab-status' }).stops;
	const back = stops[stops.length - 1];
	check('a move back up the page within it is still recorded as moving backwards',
		!!back && back.domBackwards === true && back.returnedFromOutside === false, JSON.stringify(back));
	input.focus();
	mid.focus();
	stops = send({ type: 'helper:tab-status' }).stops;
	const afterElementBlur = stops[stops.length - 1];
	check('an element losing focus to the next stop is not focus leaving the page',
		!!afterElementBlur && afterElementBlur.domBackwards === true && afterElementBlur.returnedFromOutside === false, JSON.stringify(afterElementBlur));
	input.focus();
	window.dispatchEvent(new window.Event('blur'));
	mid.focus();
	stops = send({ type: 'helper:tab-status' }).stops;
	const returned = stops[stops.length - 1];
	check('focus coming back after leaving the page is marked as returning, not moving backwards',
		!!returned && returned.selector === '#page-mid' && returned.returnedFromOutside === true && returned.domBackwards === false, JSON.stringify(returned));
	const analysis = window.ScannerHelpers.analyseTabStops(stops);
	check('the analysis raises no order jump for the wrap or the return',
		[analysis.stops[3], analysis.stops[analysis.stops.length - 1]].every(stop => !stop.flags.some(f => f.type === 'order-jump' || f.type === 'visual-jump')));
	send({ type: 'helper:tab-stop' });
}

if (failures) {
	console.error(`${failures} tab-recorder focus smoke check(s) failed.`);
	process.exit(1);
}
console.log('All tab-recorder focus smoke checks passed.');
process.exit(0);
