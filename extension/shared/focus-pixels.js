/* Auditpad Scanner — whether a tab stop shows focus, read from pictures of
   the screen. The worker photographs the viewport while a stop holds focus
   and again once focus has moved on; this module compares the stop's box,
   grown by GROW_PX, between the two. A box where nothing changed has no
   visible focus indicator. Pure functions on RGBA pixel arrays, so the same
   logic runs in the worker and in a Node smoke. Loadable in the browser
   (global `ScannerFocusPixels`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerFocusPixels = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// An indicator drawn just outside the control, an outline offset or a
	// ring on a wrapper, still belongs to it within this many CSS pixels.
	var GROW_PX = 8;
	// The browser redraws an unchanged edge a level or two off, which nobody
	// can see, so a pixel changes only when a colour channel moves by more.
	var TOLERANCE = 4;

	/* A stop's viewport rectangle in CSS pixels, grown by GROW_PX, scaled to
	   the picture's device pixels and cut to the picture: { left, top,
	   right, bottom } in whole pixels, or null when nothing is left. */
	function pictureBox(rect, scale, width, height) {
		if (!rect || !(scale > 0)) return null;
		var left = Math.max(0, Math.floor((rect.x - GROW_PX) * scale));
		var top = Math.max(0, Math.floor((rect.y - GROW_PX) * scale));
		var right = Math.min(width, Math.ceil((rect.x + rect.width + GROW_PX) * scale));
		var bottom = Math.min(height, Math.ceil((rect.y + rect.height + GROW_PX) * scale));
		return right > left && bottom > top ? { left: left, top: top, right: right, bottom: bottom } : null;
	}

	/* `inner` moved into the coordinates of a region read at `outer` and
	   cut to it, or null when the two do not meet. */
	function boxWithin(inner, outer) {
		if (!inner || !outer) return null;
		var left = Math.max(inner.left, outer.left) - outer.left;
		var top = Math.max(inner.top, outer.top) - outer.top;
		var right = Math.min(inner.right, outer.right) - outer.left;
		var bottom = Math.min(inner.bottom, outer.bottom) - outer.top;
		return right > left && bottom > top ? { left: left, top: top, right: right, bottom: bottom } : null;
	}

	/* Counts the pixels that differ between two regions of the same size,
	   `{ width, height, data }` with four bytes a pixel. Pixels inside `skip`
	   are left out: there the stop that took focus next may draw its own
	   indicator. `marks` excludes Scanner paint in either picture. Null when
	   the regions differ in size, as when the stop
	   moved partly out of view between the two pictures. */
	function compareRegions(focused, unfocused, skip, marks) {
		if (!focused || !unfocused) return null;
		var width = focused.width;
		var height = focused.height;
		if (unfocused.width !== width || unfocused.height !== height) return null;
		var a = focused.data;
		var b = unfocused.data;
		if (!a || !b || a.length !== b.length || a.length < width * height * 4) return null;
		var compared = 0;
		var changed = 0;
		var exclusions = (marks || []).concat(skip ? [skip] : []);
		for (var y = 0; y < height; y += 1) {
			var row = exclusions.filter(box => y >= box.top && y < box.bottom);
			for (var x = 0; x < width; x += 1) {
				if (row.some(box => x >= box.left && x < box.right)) continue;
				compared += 1;
				var at = (y * width + x) * 4;
				if (Math.abs(a[at] - b[at]) > TOLERANCE
					|| Math.abs(a[at + 1] - b[at + 1]) > TOLERANCE
					|| Math.abs(a[at + 2] - b[at + 2]) > TOLERANCE) changed += 1;
			}
		}
		return { compared: compared, changed: changed, obscured: exclusions.length > 0 };
	}

	/* True when something changed around the stop, false when nothing did,
	   null when the pictures cannot say. A text field's caret blinks, so one
	   picture can miss it: an unchanged text field is left unsaid rather
	   than reported as showing no focus. */
	function verdict(result, textEntry) {
		if (!result || !(result.compared > 0)) return null;
		if (result.changed > 0) return true;
		return textEntry || result.obscured ? null : false;
	}

	return {
		GROW_PX: GROW_PX,
		TOLERANCE: TOLERANCE,
		pictureBox: pictureBox,
		boxWithin: boxWithin,
		compareRegions: compareRegions,
		verdict: verdict,
	};
}));
