// Real keyboard and pointer input for the browser smokes, sent through CDP's
// Input domain so focus, change and click events arrive in the order a
// person's input produces them.
//
// tests/run_all.js discovers smoke_*.js only, so this helper is never run as
// a smoke in its own right.
'use strict';

const { evaluate } = require('./chromium');

const KEYS = {
	Tab: { code: 'Tab', keyCode: 9 },
	Enter: { code: 'Enter', keyCode: 13 },
	Escape: { code: 'Escape', keyCode: 27 },
};

// One key press. `shift` holds Shift for it.
async function press(cdp, name, { shift = false } = {}) {
	const known = KEYS[name] || { code: name, keyCode: 0 };
	const base = { key: name, code: known.code, windowsVirtualKeyCode: known.keyCode, nativeVirtualKeyCode: known.keyCode, modifiers: shift ? 8 : 0 };
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
	if (name === 'Enter') await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'char', text: '\r' }, base));
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
}

// Text typed into whatever has focus.
async function type(cdp, text) {
	await cdp.send('Input.insertText', { text });
}

// The centre of the first element the selector finds, scrolled into view.
async function centreOf(cdp, selector) {
	return evaluate(cdp, `(() => {
		const node = document.querySelector(${JSON.stringify(selector)});
		if (!node) return null;
		node.scrollIntoView({ block: 'center' });
		const box = node.getBoundingClientRect();
		return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
	})()`);
}

// A full press and release of the mouse at the element's centre, measured
// before the press, so anything the press redraws or moves is met as a
// person's click would meet it.
async function click(cdp, selector) {
	const point = await centreOf(cdp, selector);
	if (!point) throw new Error(`Nothing to click: ${selector}`);
	const base = { x: point.x, y: point.y, button: 'left', clickCount: 1 };
	await cdp.send('Input.dispatchMouseEvent', Object.assign({ type: 'mouseMoved' }, base));
	await cdp.send('Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed' }, base));
	await cdp.send('Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased' }, base));
}

// The id of the focused element, or its tag name where it has none.
async function focusedId(cdp) {
	return evaluate(cdp, `(() => { const node = document.activeElement; return node ? (node.id || node.tagName.toLowerCase()) : ''; })()`);
}

module.exports = { press, type, click, centreOf, focusedId };
