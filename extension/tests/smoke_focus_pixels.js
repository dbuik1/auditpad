// why-test: logic – a stop's grown box compared across two pictures decides whether focus showed, with the next stop's box and text-field carets left out
'use strict';

/* Smoke test for ScannerFocusPixels. Expected verdicts come from the rule:
   any pixel around the stop that moves by more than the tolerance means
   focus showed; none means it did not, except on a text field, where a
   blinking caret can be missed and nothing is said. Regions are made here.
   Run with: node extension/tests/smoke_focus_pixels.js */

const path = require('path');
const FocusPixels = require(path.join(__dirname, '..', 'shared', 'focus-pixels.js'));

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// A flat grey region, with `paint` setting chosen pixels to one colour.
function region(width, height, paint) {
	const data = new Uint8ClampedArray(width * height * 4).fill(200);
	for (const [x, y, value] of paint || []) {
		const at = (y * width + x) * 4;
		data[at] = value;
		data[at + 1] = value;
		data[at + 2] = value;
	}
	return { width, height, data };
}

const plain = region(10, 10);
const cases = [
	{ label: 'nothing changed around a link: no visible focus', focused: plain, unfocused: region(10, 10), expect: false },
	{ label: 'one pixel of a ring changed: focus showed', focused: region(10, 10, [[0, 0, 0]]), unfocused: plain, expect: true },
	{ label: 'a change within the tolerance is not a ring', focused: region(10, 10, [[3, 3, 204]]), unfocused: plain, expect: false },
	{ label: 'a change just past the tolerance is', focused: region(10, 10, [[3, 3, 205]]), unfocused: plain, expect: true },
	{ label: 'a change only inside the next stop’s box leaves the style reading', focused: region(10, 10, [[6, 6, 0]]), unfocused: plain, skip: { left: 5, top: 5, right: 10, bottom: 10 }, expect: null },
	{ label: 'a change outside the next stop’s box still counts', focused: region(10, 10, [[1, 1, 0], [6, 6, 0]]), unfocused: plain, skip: { left: 5, top: 5, right: 10, bottom: 10 }, expect: true },
	{ label: 'a box wholly inside the next stop’s box cannot say', focused: plain, unfocused: plain, skip: { left: 0, top: 0, right: 10, bottom: 10 }, expect: null },
	{ label: 'regions of different sizes cannot say', focused: plain, unfocused: region(10, 9), expect: null },
	{ label: 'an unchanged text field says nothing', focused: plain, unfocused: region(10, 10), textEntry: true, expect: null },
	{ label: 'a changed text field showed focus', focused: region(10, 10, [[2, 2, 0]]), unfocused: plain, textEntry: true, expect: true },
	{ label: 'changes covered by Scanner marks in either picture leave the style reading',
		focused: region(10, 10, [[1, 1, 0]]), unfocused: region(10, 10, [[8, 8, 0]]),
		marks: [{ left: 0, top: 0, right: 4, bottom: 4 }, { left: 6, top: 6, right: 10, bottom: 10 }], expect: null },
	{ label: 'a change outside the Scanner marks can still show focus',
		focused: region(10, 10, [[1, 1, 0], [5, 5, 0]]), unfocused: plain,
		marks: [{ left: 0, top: 0, right: 4, bottom: 4 }], expect: true },
];
for (const c of cases) {
	const result = FocusPixels.compareRegions(c.focused, c.unfocused, c.skip || null, c.marks);
	check(c.label, FocusPixels.verdict(result, !!c.textEntry) === c.expect);
}

const same = (box, want) => JSON.stringify(box) === JSON.stringify(want);
const boxCases = [
	{ label: 'a box grows by 8 CSS pixels and scales to device pixels', got: FocusPixels.pictureBox({ x: 20, y: 30, width: 10, height: 5 }, 2, 1000, 1000), want: { left: 24, top: 44, right: 76, bottom: 86 } },
	{ label: 'a box at the edge is cut to the picture', got: FocusPixels.pictureBox({ x: 2, y: 95, width: 10, height: 10 }, 1, 100, 100), want: { left: 0, top: 87, right: 20, bottom: 100 } },
	{ label: 'a box out of view is nothing', got: FocusPixels.pictureBox({ x: 200, y: 10, width: 10, height: 10 }, 1, 100, 100), want: null },
	{ label: 'the next stop’s box moves into the region’s own coordinates', got: FocusPixels.boxWithin({ left: 30, top: 40, right: 60, bottom: 50 }, { left: 20, top: 20, right: 50, bottom: 60 }), want: { left: 10, top: 20, right: 30, bottom: 30 } },
	{ label: 'boxes that do not meet give nothing to leave out', got: FocusPixels.boxWithin({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 20, top: 20, right: 30, bottom: 30 }), want: null },
];
for (const c of boxCases) check(c.label, same(c.got, c.want));

if (failures) {
	console.error(`\n${failures} focus picture check(s) failed.`);
	process.exit(1);
}
console.log('\nAll focus picture checks passed.');
process.exit(0);
