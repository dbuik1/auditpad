/* Auditpad Scanner — canvas contrast sampler (flagship
   gap-closer). axe's noisiest needs-review queue is `color-contrast`
   "incomplete" results, where a background image or gradient stops axe
   computing a ratio. This module is the pure geometry-over-pixels logic that
   turns real captured pixels into a WCAG contrast bracket, reported on the
   review card as assisted evidence. Deterministic maths over real pixels with
   no model involved, so it sits outside the AI features and their switches.
   Detection proposes, the auditor disposes: nothing here resolves a review
   item, logs a finding or touches severity — the evidence tier only decides
   which one-click action the card OFFERS.

   The headline path is `maskContrast`: a two-capture text-mask difference
   (page as-is against the same page with the flagged text made transparent),
   which is the W3C ACT definition of the foreground mask. `evidenceTier`
   turns one bracket plus its guards into pass / fail / undecidable, where
   undecidable is always available and is what every tripped guard returns.
   `worstCaseContrast` is the superseded colour-distance sampler, kept for the
   Node smokes and any residual caller; its comment records what it actually
   measures.

   No DOM/browser APIs — pure functions only, so the same logic runs in the
   worker (against pixels read from an OffscreenCanvas) and in a Node smoke
   test. UMD: global `ScannerContrast` in the browser/worker, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerContrast = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// WCAG 2.x relative-luminance and contrast-ratio definitions.
	// https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
	function linearise(channel8bit) {
		var c = channel8bit / 255;
		return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
	}

	function relativeLuminance(rgb) {
		var r = linearise(rgb.r);
		var g = linearise(rgb.g);
		var b = linearise(rgb.b);
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}

	// (L1 + 0.05) / (L2 + 0.05), L1 the lighter of the two. Argument order is
	// irrelevant — the lighter/darker split is decided here.
	function contrastRatio(rgb1, rgb2) {
		var l1 = relativeLuminance(rgb1);
		var l2 = relativeLuminance(rgb2);
		var lighter = Math.max(l1, l2);
		var darker = Math.min(l1, l2);
		return (lighter + 0.05) / (darker + 0.05);
	}

	function clampByte(n) {
		n = Math.round(n);
		if (n < 0) return 0;
		if (n > 255) return 255;
		return n;
	}

	// One number or percentage of a colour, `whole` being what 100% stands
	// for. Anything else is null, so a slip is refused and never measured.
	function channelValue(text, whole) {
		var match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/.exec(text);
		if (!match) return null;
		return match[2] ? Number(match[1]) / 100 * whole : Number(match[1]);
	}

	/* Parse the colour strings getComputedStyle returns, keeping the alpha
	   channel. Chrome hands back `rgb(...)`/`rgba(...)`, so those are the
	   load-bearing forms; `#hex` is belt-and-braces for anything else that
	   reaches this, and covers what an auditor pastes out of DevTools.
	   Returns { r, g, b, a } with `a` in 0–1, or null for an unparseable
	   value. `transparent` resolves to rgba(0, 0, 0, 0) exactly as CSS
	   defines it, so a caller can tell "transparent" apart from "not a
	   colour"; the `none` keyword is not a colour and stays null. */
	function parseColorWithAlpha(str) {
		if (str == null) return null;
		var s = String(str).trim().toLowerCase();
		if (!s || s === 'none') return null;
		if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

		var rgbMatch = s.match(/^rgba?\(([^)]+)\)$/);
		if (rgbMatch) {
			// Handles both the comma form (`rgb(1, 2, 3)`) and the modern
			// space/slash form (`rgb(1 2 3 / 0.5)`).
			var parts = rgbMatch[1].split(/[\s,/]+/).filter(function (p) { return p !== ''; });
			if (parts.length < 3 || parts.length > 4) return null;
			var r = channelValue(parts[0], 255);
			var g = channelValue(parts[1], 255);
			var b = channelValue(parts[2], 255);
			var a = parts.length === 4 ? channelValue(parts[3], 1) : 1;
			if (r === null || g === null || b === null || a === null) return null;
			return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a: Math.min(1, Math.max(0, a)) };
		}

		var hexMatch = s.match(/^#([0-9a-f]+)$/);
		if (hexMatch) {
			var h = hexMatch[1];
			var rr, gg, bb, aa;
			if (h.length === 3 || h.length === 4) {
				rr = parseInt(h[0] + h[0], 16);
				gg = parseInt(h[1] + h[1], 16);
				bb = parseInt(h[2] + h[2], 16);
				aa = h.length === 4 ? parseInt(h[3] + h[3], 16) : 255;
			} else if (h.length === 6 || h.length === 8) {
				rr = parseInt(h.slice(0, 2), 16);
				gg = parseInt(h.slice(2, 4), 16);
				bb = parseInt(h.slice(4, 6), 16);
				aa = h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255;
			} else {
				return null;
			}
			return { r: rr, g: gg, b: bb, a: aa / 255 };
		}

		return null;
	}

	/* The opaque colour a measurement can use. Returns { r, g, b } or null for
	   an unparseable value or a fully transparent one (alpha 0) — a
	   transparent colour has nothing to measure, and we never guess. Partial
	   alpha is not composited here: the foreground text colour from
	   getComputedStyle is effectively opaque, and the background pixels are
	   read as they actually rendered. Callers taking a colour typed by hand
	   should ask `hasPartialAlpha` first, since a half-transparent value
	   measured as if it were opaque over-states the contrast. */
	function parseCssColor(str) {
		var parsed = parseColorWithAlpha(str);
		if (!parsed || parsed.a === 0) return null;
		return { r: parsed.r, g: parsed.g, b: parsed.b };
	}

	// True when the string is a readable colour carrying any transparency at
	// all (alpha below 1, fully transparent included).
	function hasPartialAlpha(str) {
		var parsed = parseColorWithAlpha(str);
		return !!parsed && parsed.a < 1;
	}

	// WCAG AA text thresholds. "Large text" is 18pt (24 CSS px) or 14pt bold
	// (18.66 CSS px at font-weight 700+), needing 3:1; everything else needs
	// 4.5:1. The px values are the WCAG point sizes converted at 1pt = 4/3 px,
	// and the comparison uses >= so a value exactly on the boundary is large.
	var LARGE_TEXT_PX = 24;       // 18pt
	var LARGE_BOLD_PX = 18.66;    // 14pt bold (14 * 4/3 = 18.666…)
	var BOLD_WEIGHT = 700;

	function requiredRatio(fontSizePx, fontWeight) {
		var size = Number(fontSizePx) || 0;
		var weight = Number(fontWeight) || 400;
		var large = size >= LARGE_TEXT_PX || (size >= LARGE_BOLD_PX && weight >= BOLD_WEIGHT);
		return { required: large ? 3 : 4.5, largeText: large };
	}

	function colourDistance(a, b) {
		var dr = a.r - b.r;
		var dg = a.g - b.g;
		var db = a.b - b.b;
		return Math.sqrt(dr * dr + dg * dg + db * db);
	}

	/* Legacy heuristic exclusion threshold, kept for `worstCaseContrast`
	   below. A pixel whose Euclidean RGB distance to the foreground text
	   colour is below this is treated as a glyph pixel or its anti-aliasing
	   fringe, not background, and dropped.

	   Correction, measured: this
	   exclusion does NOT merely "err towards excluding fringe pixels". Any
	   pixel it drops is by construction a LOW-contrast pixel, so it
	   systematically discards exactly the backgrounds that decide a failure —
	   #333 text on #000 is RGB distance 88.3, under 90, so every background
	   pixel is dropped and an unambiguous 1.4.3 failure reads as
	   "unmeasurable". It also admits the anti-aliasing fringe it was meant to
	   remove, which then dominates the worst case (black on white measured
	   1.27:1 against a true 21:1). `maskContrast` replaced it as the headline
	   path; this stays exported for the Node smokes and any residual caller. */
	var DEFAULT_EXCLUSION = 90;
	// Cap the number of sampled pixels so a huge text rect stays cheap; the
	// stride is derived from the rect area to keep roughly this many samples.
	var MAX_SAMPLES = 10000;

	/* Sample a rect of captured pixels and return the worst-case (lowest)
	   contrast ratio between the foreground text colour and the background
	   pixels around the glyphs.

	   `pixels` is { data: Uint8ClampedArray (RGBA), width, height } — exactly
	   what OffscreenCanvas.getImageData yields. `fg` is the parsed { r, g, b }
	   text colour. `options.step` overrides the auto-derived stride;
	   `options.exclusionThreshold` overrides the glyph-exclusion distance.

	   Returns { worst, best, sampled, backgroundShare }, where `worst` is the
	   minimum ratio found (the value reported), `best` the maximum, `sampled`
	   the count of surviving background pixels and `backgroundShare` their
	   fraction of the positions visited. Returns { unmeasurable, reason } when
	   no pixel survives exclusion (the text may fill the whole rect) — this
	   never guesses a ratio. */
	function worstCaseContrast(pixels, fg, options) {
		options = options || {};
		if (!pixels || !pixels.data || !pixels.width || !pixels.height) {
			return { unmeasurable: true, reason: 'No pixels were captured for this element.' };
		}
		if (!fg) {
			return { unmeasurable: true, reason: 'The text colour could not be read.' };
		}
		var data = pixels.data;
		var width = pixels.width;
		var height = pixels.height;
		var threshold = typeof options.exclusionThreshold === 'number' ? options.exclusionThreshold : DEFAULT_EXCLUSION;
		var area = width * height;
		var step = options.step && options.step > 0
			? Math.floor(options.step)
			: Math.max(1, Math.ceil(Math.sqrt(area / MAX_SAMPLES)));

		var worst = Infinity;
		var best = -Infinity;
		var sampled = 0;
		var considered = 0;

		for (var y = 0; y < height; y += step) {
			for (var x = 0; x < width; x += step) {
				considered += 1;
				var i = (y * width + x) * 4;
				if (data[i + 3] === 0) continue; // fully transparent — nothing rendered
				var px = { r: data[i], g: data[i + 1], b: data[i + 2] };
				if (colourDistance(px, fg) < threshold) continue; // glyph / anti-aliasing
				var ratio = contrastRatio(fg, px);
				if (ratio < worst) worst = ratio;
				if (ratio > best) best = ratio;
				sampled += 1;
			}
		}

		if (!sampled) {
			return { unmeasurable: true, reason: 'No background pixels survived exclusion – the text may fill the sampled area.' };
		}
		return {
			worst: worst,
			best: best,
			sampled: sampled,
			backgroundShare: considered ? sampled / considered : 0,
		};
	}

	/* Glue for one element: combine the parsed foreground colour, the AA
	   required ratio for its font, and the worst-case background sample into
	   one measure the worker stores and the panel renders. Returns
	   { worst, best, required, largeText } or, when the colour or the pixels
	   yield nothing, { required, largeText, unmeasurable, reason }. */
	function measureFromMetrics(pixels, metrics) {
		metrics = metrics || {};
		var req = requiredRatio(metrics.fontSizePx, metrics.fontWeight);
		var fg = parseCssColor(metrics.fgColor);
		if (!fg) {
			return { required: req.required, largeText: req.largeText, unmeasurable: true, reason: 'The text colour could not be read.' };
		}
		var wc = worstCaseContrast(pixels, fg, metrics.options);
		if (wc.unmeasurable) {
			return { required: req.required, largeText: req.largeText, unmeasurable: true, reason: wc.reason };
		}
		return { worst: wc.worst, best: wc.best, required: req.required, largeText: req.largeText };
	}

	// The share of the way from background to text colour that some text pixel
	// must reach. Anti-aliased small text still fully covers a pixel in its
	// stems; a veil, a fade or a mask over the text stops short of it.
	var MIN_REACH = 0.9;
	// A background this close (RGB distance) to the text colour leaves no
	// room to tell a covered pixel from an uncovered one.
	var REACH_MIN_SPAN = 60;
	var PAINTED_OVER_REASON = 'something may be painted over the text';

	/* ---- Text-mask difference (the headline measurement) ----

	   Two captures of the same viewport: A as the page renders, B with the
	   flagged text made transparent. Every position whose pixel differs
	   between them is a pixel the `color` property paints — which is the W3C
	   ACT definition of the foreground mask (rule afw4f7, "foreground
	   colours": the pixels that change when `color` changes, anti-aliased
	   pixels included). The background value at such a position is read from
	   capture B, where no glyph covers it. Nothing is guessed and nothing is
	   excluded by colour, so the anti-aliasing fringe, which skews
	   `worstCaseContrast`, never enters the ratio.

	   `pixelsA`/`pixelsB` are { data: Uint8ClampedArray (RGBA), width, height }
	   over the SAME window, in the same order. `fg` is the parsed { r, g, b }
	   computed text colour (from the user agent, never from glyph pixels —
	   Understanding 1.4.3). `options.tolerance` is the per-channel difference
	   at which a position counts as text; the default is 0 (exact), because
	   captureVisibleTab PNG is lossless and a non-zero tolerance would silently
	   drop the faintest glyph pixels. `options.step` strides the walk.

	   `reach` is how far the as-is pixels travel from the background towards
	   the computed colour at the best text pixel: 1 when some pixel is drawn
	   in the colour itself, a quarter when a 75% white veil sits over black
	   text. Pixels whose background is nearly the text colour say nothing
	   about it and are left out; with none left `reach` is null.
	   `combineWindows` acts on it.

	   Returns { worst, best, sampled, considered, coverage, uniform, bg,
	   reach } or { unmeasurable, reason } when nothing differs — invisible
	   text is reported, never auto-failed. Every `reason` here is a clause,
	   not a sentence: it is read back inside the tier sentence the card
	   renders. */
	function maskContrast(pixelsA, pixelsB, fg, options) {
		options = options || {};
		if (!pixelsA || !pixelsA.data || !pixelsA.width || !pixelsA.height
			|| !pixelsB || !pixelsB.data || !pixelsB.width || !pixelsB.height) {
			return { unmeasurable: true, reason: 'no pixels were captured for this element' };
		}
		if (pixelsA.width !== pixelsB.width || pixelsA.height !== pixelsB.height) {
			return { unmeasurable: true, reason: 'the two captures did not line up' };
		}
		if (!fg) {
			return { unmeasurable: true, reason: 'the text colour could not be read' };
		}
		var tolerance = typeof options.tolerance === 'number' ? options.tolerance : 0;
		var step = options.step && options.step > 0 ? Math.floor(options.step) : 1;
		var width = pixelsA.width;
		var height = pixelsA.height;
		var a = pixelsA.data;
		var b = pixelsB.data;

		var worst = Infinity;
		var best = -Infinity;
		var sampled = 0;
		var considered = 0;
		var uniform = true;
		var bg = null;
		var worstBg = null;
		var reach = null;

		for (var y = 0; y < height; y += step) {
			for (var x = 0; x < width; x += step) {
				considered += 1;
				var i = (y * width + x) * 4;
				var dr = Math.abs(a[i] - b[i]);
				var dg = Math.abs(a[i + 1] - b[i + 1]);
				var db = Math.abs(a[i + 2] - b[i + 2]);
				var da = Math.abs(a[i + 3] - b[i + 3]);
				if (dr <= tolerance && dg <= tolerance && db <= tolerance && da <= tolerance) continue;
				var px = { r: b[i], g: b[i + 1], b: b[i + 2] };
				if (bg === null) bg = px;
				else if (uniform && (bg.r !== px.r || bg.g !== px.g || bg.b !== px.b)) uniform = false;
				var ratio = contrastRatio(fg, px);
				if (ratio < worst) { worst = ratio; worstBg = px; }
				if (ratio > best) best = ratio;
				sampled += 1;
				var spanR = fg.r - px.r;
				var spanG = fg.g - px.g;
				var spanB = fg.b - px.b;
				var span = spanR * spanR + spanG * spanG + spanB * spanB;
				if (span >= REACH_MIN_SPAN * REACH_MIN_SPAN) {
					var along = ((a[i] - px.r) * spanR + (a[i + 1] - px.g) * spanG + (a[i + 2] - px.b) * spanB) / span;
					if (reach === null || along > reach) reach = along;
				}
			}
		}

		if (!sampled) {
			return { unmeasurable: true, reason: 'nothing changed when the text was hidden, so it may be invisible' };
		}
		return {
			worst: worst,
			best: best,
			sampled: sampled,
			considered: considered,
			coverage: considered ? sampled / considered : 0,
			uniform: uniform,
			bg: uniform ? bg : null,
			worstBg: worstBg,
			reach: reach,
		};
	}

	/* True when two pixel buffers over the same window agree within
	   `tolerance` per channel. The stability pair uses this: capture A is
	   repeated after the throttle and compared with the original, so a page
	   that repaints between captures (a carousel, a periodic animation, a
	   caret) is caught instead of measured. */
	function pixelsAgree(pixelsA, pixelsB, tolerance) {
		if (!pixelsA || !pixelsB || !pixelsA.data || !pixelsB.data) return false;
		if (pixelsA.width !== pixelsB.width || pixelsA.height !== pixelsB.height) return false;
		var limit = typeof tolerance === 'number' ? tolerance : 0;
		var a = pixelsA.data;
		var b = pixelsB.data;
		for (var i = 0; i < a.length; i += 1) {
			if (Math.abs(a[i] - b[i]) > limit) return false;
		}
		return true;
	}

	/* Combine one element's windows (a Range can yield several client rects
	   over wrapped text) into one measure. Worst is the lowest ratio anywhere,
	   best the highest; the result is uniform only when every window was
	   uniform over the SAME background colour.

	   The ratio is only the presented one when the text really is drawn in the
	   computed colour. When the best text pixel of any window stops short of
	   `minReach` (default MIN_REACH) of the way from its background to that
	   colour, something translucent is painted over the text, or a mask fades
	   it, and the element is unmeasurable. Text so thin that no pixel is fully
	   covered falls on the same, safe side. With no usable pixel, `reach` is
	   null and no refusal is made, because a text colour that close to its
	   background cannot reach a passing ratio.

	   One unmeasurable window makes the whole element unmeasurable. Dropping
	   it and reporting the rest would hide a run whose ratio is unknown —
	   invisible text on one wrapped line beside legible text on another would
	   read as a clean pass. */
	function combineWindows(results, minReach) {
		var list = results || [];
		var unmeasurable = !list.length || list.some(function (r) {
			return !r || r.unmeasurable || typeof r.worst !== 'number';
		});
		if (unmeasurable) {
			var firstReason = list.reduce(function (found, r) {
				return found || (r && r.reason) || '';
			}, '');
			return { unmeasurable: true, reason: firstReason || 'no pixels were captured for this element' };
		}
		var worst = Infinity;
		var best = -Infinity;
		var sampled = 0;
		var considered = 0;
		var uniform = true;
		var bg = null;
		var worstBg = null;
		var reach = null;
		list.forEach(function (r) {
			if (typeof r.reach === 'number' && (reach === null || r.reach < reach)) reach = r.reach;
			if (r.worst < worst) { worst = r.worst; worstBg = r.worstBg || r.bg || null; }
			if (r.best > best) best = r.best;
			sampled += r.sampled || 0;
			considered += r.considered || 0;
			if (!r.uniform || !r.bg) uniform = false;
			else if (bg === null) bg = r.bg;
			else if (bg.r !== r.bg.r || bg.g !== r.bg.g || bg.b !== r.bg.b) uniform = false;
		});
		if (reach !== null && reach < (typeof minReach === 'number' ? minReach : MIN_REACH)) {
			return { unmeasurable: true, reason: PAINTED_OVER_REASON };
		}
		return {
			worst: worst,
			best: best,
			sampled: sampled,
			considered: considered,
			coverage: considered ? sampled / considered : 0,
			uniform: uniform,
			bg: uniform ? bg : null,
			worstBg: worstBg,
			reach: reach,
		};
	}

	/* ---- Evidence tiers ----
	   The measurement never decides anything; the tier decides what the panel
	   OFFERS. `pass` and `fail` unlock a one-click action the auditor still has
	   to press; `undecidable` leaves the item exactly as it is today.

	   The standards anchor (ACT afw4f7, Background note): a best case below the
	   requirement is a definite failure, a worst case at or above it a definite
	   pass, and a bracket that straddles the requirement has "no clear method
	   for determining legibility" — permanently manual, by standards fiat, not
	   by shyness. A near-threshold failure such as #777777 on white (4.48:1)
	   therefore stays manual for ever: it sits inside the margin below 4.5,
	   and no capture is precise enough to call it. */
	var TIER_MARGIN = 0.1;          // capture blend delta allowance
	var NEAR_THRESHOLD = 0.5;       // distance at which the margin note shows
	var MIN_COVERAGE = 0.02;        // share of the window that must be text
	var MEASURE_VERSION = 2;

	var TIER_REASONS = {
		unmeasured: 'the pixels could not be measured',
		straddle: 'the measurement crosses the requirement',
		coverage: 'too little of the sampled area is text',
		partial: 'only some of the occurrences could be measured',
		logotype: 'this may be a logo or wordmark',
	};

	/* One element's tier. `measure` is { worst, best, required, uniform,
	   coverage }; `guards` is { assertable, reason, fullCoverage, logotype }.
	   Comparison is on unrounded values throughout (Understanding 1.4.3:
	   computed ratios must not be rounded across the threshold). The
	   non-uniform margin covers the blend delta a scaled capture introduces,
	   documented by Firefox DevTools' own contrast actor. */
	function evidenceTier(measure, guards) {
		guards = guards || {};
		if (!measure || measure.unmeasurable
			|| typeof measure.worst !== 'number' || typeof measure.best !== 'number'
			|| typeof measure.required !== 'number') {
			return { tier: 'undecidable', reason: (measure && measure.reason) || TIER_REASONS.unmeasured };
		}
		if (guards.assertable === false) {
			return { tier: 'undecidable', reason: guards.reason || TIER_REASONS.unmeasured };
		}
		if (typeof measure.coverage === 'number' && measure.coverage < MIN_COVERAGE) {
			return { tier: 'undecidable', reason: TIER_REASONS.coverage };
		}
		var passFloor = measure.uniform ? measure.required : measure.required + TIER_MARGIN;
		if (measure.worst >= passFloor) {
			if (guards.fullCoverage === false) return { tier: 'undecidable', reason: TIER_REASONS.partial };
			return { tier: 'pass', reason: '' };
		}
		if (measure.best < measure.required - TIER_MARGIN) {
			// The 1.4.3 logotype exception excuses failures only — a logotype
			// that passes is still a pass, so this gate is asymmetric.
			if (guards.logotype) return { tier: 'undecidable', reason: TIER_REASONS.logotype };
			return { tier: 'fail', reason: '' };
		}
		return { tier: 'undecidable', reason: TIER_REASONS.straddle };
	}

	/* The finding's tier from its measured elements. Every element has to
	   agree: one undecidable element makes the finding undecidable, and a
	   mixture of pass and fail is undecidable too. Full coverage is already
	   folded into each element's pass, so a finding with an unmeasured
	   remainder can never roll up to pass. */
	function rollUpTier(entries) {
		var list = (entries || []).filter(Boolean);
		if (!list.length) return { tier: 'undecidable', reason: TIER_REASONS.unmeasured };
		var allPass = list.every(function (e) { return e.tier === 'pass'; });
		if (allPass) return { tier: 'pass', reason: '' };
		var allFail = list.every(function (e) { return e.tier === 'fail'; });
		if (allFail) return { tier: 'fail', reason: '' };
		var reason = list.reduce(function (found, e) { return found || (e.reason || ''); }, '');
		return { tier: 'undecidable', reason: reason || TIER_REASONS.straddle };
	}

	/* axe stores the ratio it expected as a string ("4.5:1"). The sampler
	   cross-checks its own font-derived requirement against it and refuses to
	   assert when the two disagree. Returns a number or null. */
	function normaliseExpectedRatio(value) {
		if (value == null) return null;
		var text = String(value).trim().replace(/:1$/, '');
		var num = parseFloat(text);
		return isFinite(num) && num > 0 ? num : null;
	}

	// Cut the decimal digits directly. Multiplying by 100 can move an exact
	// hundredth down by one, and rounding can turn a near miss into a pass.
	function formatRatio(value) {
		const [whole, fraction = ''] = String(value).split('.');
		const digits = fraction.slice(0, 2).replace(/0+$/, '');
		return digits ? whole + '.' + digits : whole;
	}

	function formatRequirement(value) {
		return String(Math.round(Number(value) * 10) / 10);
	}

	var UNMEASURED_LINE = 'Contrast could not be measured from the captured pixels – check with an eyedropper.';

	function requirementLabel(measure) {
		return formatRequirement(measure.required) + ':1'
			+ (measure.largeText ? ' large-text' : '') + ' requirement';
	}

	/* Format the assisted-evidence sentence for a measure. The shape is the
	   same whether the ratio meets the requirement or not — the measurement is
	   evidence for the auditor, not a pass/fail verdict — and always carries
	   the "detected automatically – check before …" label.

	   A record without `version` was written by the pre-mask sampler, whose
	   `worst` came from the colour-distance exclusion. It keeps the old
	   worst-only sentence and never gains a tier or an offered action. */
	function reviewLine(measure) {
		if (!measure || measure.unmeasurable || typeof measure.worst !== 'number') {
			return UNMEASURED_LINE;
		}
		if (Number(measure.version) === MEASURE_VERSION) {
			var closing = measure.tier === 'pass'
				? ' – detected automatically – check before resolving.'
				: ' – detected automatically – check before logging.';
			var measuredElements = measuredElementCount(measure);
			if (measuredElements > 1) {
				return 'Measured ' + measuredElements + ' elements, each against its own requirement – the result for each is under Affected elements' + closing;
			}
			if (measure.worst === measure.best) {
				return 'Measured ' + formatRatio(measure.worst) + ':1 against the ' + requirementLabel(measure)
					+ ' – the background is uniform' + closing;
			}
			return 'Measured ' + formatRatio(measure.worst) + ':1 to ' + formatRatio(measure.best)
				+ ':1 against the ' + requirementLabel(measure) + closing;
		}
		return 'Measured worst-case contrast ' + formatRatio(measure.worst) + ':1 against a '
			+ requirementLabel(measure) + ' – detected automatically – check before logging.';
	}

	/* How many elements of a version 2 record carry a measurement. A range
	   across several elements mixes texts with different colours and sizes,
	   so with more than one the headline names the count and each element
	   carries its own range. */
	function measuredElementCount(measure) {
		var listed = measure ? measure.elements : null;
		var elements = Array.isArray(listed) ? listed : [];
		return elements.filter(function (e) { return e && !e.unmeasurable && typeof e.worst === 'number'; }).length;
	}

	/* WCAG 1.4.6 Contrast (Enhanced), level AAA: 7:1 for normal text, 4.5:1 for
	   large text. The size boundary is 1.4.3's, taken from requiredRatio so the
	   two surfaces cannot drift apart. */
	var ENHANCED_NORMAL = 7;
	var ENHANCED_LARGE = 4.5;

	function enhancedRequiredRatio(fontSizePx, fontWeight) {
		var req = requiredRatio(fontSizePx, fontWeight);
		return { required: req.largeText ? ENHANCED_LARGE : ENHANCED_NORMAL, largeText: req.largeText };
	}

	function enhancedRequirementFor(measure) {
		if (!measure || typeof measure.required !== 'number') return null;
		return measure.largeText ? ENHANCED_LARGE : ENHANCED_NORMAL;
	}

	/* The enhanced-contrast line. Same bracket, second minimum: no new
	   measurement is taken and no action is offered. Empty for anything the
	   headline could not measure, and for a pre-mask record, whose worst came
	   from the superseded colour-distance exclusion. The three states use the
	   same margin arithmetic as evidenceTier, so a bracket sitting near 7:1
	   reads "crosses" rather than over-claiming a "meets".

	   It also speaks only where the AA machinery reached a verdict. The stored
	   tier is where every guard evidenceTier applies has already been settled —
	   an unassertable capture, coverage below MIN_COVERAGE, occurrences left
	   unmeasured under a would-be pass, a possible logotype — so gating on the
	   tier inherits all of them exactly: an undecidable AA tier means these
	   pixels carry no verdict at either level, and the second minimum stays
	   silent rather than asserting on them. */
	function enhancedLine(measure) {
		if (!measure || Number(measure.version) !== MEASURE_VERSION) return '';
		if (measure.unmeasurable
			|| typeof measure.worst !== 'number' || typeof measure.best !== 'number') return '';
		if (measure.tier !== 'pass' && measure.tier !== 'fail') return '';
		var enhanced = enhancedRequirementFor(measure);
		if (enhanced === null) return '';
		var floor = measure.uniform ? enhanced : enhanced + TIER_MARGIN;
		var verb = measure.worst >= floor
			? 'meets'
			: (measure.best < enhanced - TIER_MARGIN ? 'is below' : 'crosses');
		var minimum = formatRequirement(enhanced) + ':1'
			+ (measure.largeText ? ' large-text' : '') + ' minimum';
		return 'The same measurement ' + verb + ' the enhanced ' + minimum
			+ ' – 1.4.6 Contrast (Enhanced), level AAA.';
	}

	/* Every line the review card shows for a measure, so the panel renders
	   text rather than composing it. Legacy records get the headline only. */
	function measureLines(measure) {
		var lines = { headline: reviewLine(measure), tier: '', margin: '', coverage: '', enhanced: '' };
		if (!measure || Number(measure.version) !== MEASURE_VERSION) return lines;

		if (measure.tier === 'pass') lines.tier = 'Every measured element meets the requirement.';
		else if (measure.tier === 'fail') lines.tier = 'Every measured element is below the requirement.';
		else {
			var reason = String(measure.tierReason || '').trim();
			lines.tier = reason ? 'Check this one by hand – ' + reason + '.' : 'Check this one by hand.';
		}

		if (typeof measure.worst === 'number' && typeof measure.best === 'number' && typeof measure.required === 'number') {
			var nearest = Math.min(Math.abs(measure.worst - measure.required), Math.abs(measure.best - measure.required));
			if (nearest <= NEAR_THRESHOLD) {
				lines.margin = 'The measurement is within ' + formatRequirement(NEAR_THRESHOLD)
					+ ' of the requirement – confirm it with an eyedropper.';
			}
		}

		var total = Number(measure.occurrenceTotal) || 0;
		var measured = Number(measure.measuredCount) || 0;
		if (total) {
			lines.coverage = measured >= total
				? 'All ' + total + ' occurrence' + (total === 1 ? '' : 's') + ' measured.'
				: measured + ' of ' + total + ' occurrences measured – check the rest by hand.';
		}

		lines.enhanced = enhancedLine(measure);
		return lines;
	}

	/* What a re-measure announces: the outcome the measurement actually had.
	   A record with nothing measured says so and carries the reason it was
	   stored with, rather than pointing at a range that is not on the card. A
	   measured record states its range, and adds the coverage line when only
	   some of the occurrences could be measured. */
	function measureStatusLine(measure) {
		if (!measure || measure.unmeasurable || typeof measure.worst !== 'number') {
			var stored = String((measure && (measure.tierReason || firstElementReason(measure))) || '').trim();
			if (!stored || stored === TIER_REASONS.unmeasured) return UNMEASURED_LINE;
			return 'Contrast could not be measured – ' + stored + ' – check with an eyedropper.';
		}
		var line;
		var measuredElements = measuredElementCount(measure);
		if (measuredElements > 1) {
			line = 'Contrast measured for ' + measuredElements + ' elements – the result for each is under Affected elements.';
		} else {
			var range = measure.worst === measure.best
				? formatRatio(measure.worst) + ':1'
				: formatRatio(measure.worst) + ':1 to ' + formatRatio(measure.best) + ':1';
			line = 'Contrast measured – ' + range + ' against the ' + requirementLabel(measure) + '.';
		}
		var total = Number(measure.occurrenceTotal) || 0;
		var measured = Number(measure.measuredCount) || 0;
		if (total && measured < total) {
			line += ' ' + measured + ' of ' + total + ' occurrences measured – check the rest by hand.';
		}
		return line;
	}

	// The first reason any element recorded, for a measure whose roll-up
	// carries only the generic one.
	function firstElementReason(measure) {
		var elements = (measure && measure.elements) || [];
		for (var i = 0; i < elements.length; i++) {
			var reason = elements[i] && String(elements[i].reason || '').trim();
			if (reason && reason !== TIER_REASONS.unmeasured) return reason;
		}
		return '';
	}

	/* The compact per-element line inside the affected-elements disclosure. */
	function elementLine(entry) {
		if (!entry || entry.unmeasurable || typeof entry.worst !== 'number') {
			return 'Contrast not measurable from the captured pixels.';
		}
		var requirement = formatRequirement(entry.required) + ':1' + (entry.largeText ? ' large-text' : '');
		if (typeof entry.best === 'number' && entry.best !== entry.worst) {
			return 'Measured ' + formatRatio(entry.worst) + ':1 to ' + formatRatio(entry.best)
				+ ':1 against ' + requirement + '.';
		}
		return 'Measured ' + formatRatio(entry.worst) + ':1 against ' + requirement + '.';
	}

	/* A passing text colour for one element, in the manner of tota11y and
	   Sa11y: the text colour is mixed toward black or toward white, whichever
	   reaches the requirement with the smaller change, and the first mix that
	   clears it is offered. The background is the pixel with the least
	   contrast that was measured, so the suggestion holds across the whole
	   measured bracket; a non-uniform background adds the tier margin, the
	   same allowance evidenceTier asks of a measured pass. A suggestion only:
	   the element's own colours are what the auditor reports.

	   `fg` and `bg` are anything parseCssColor accepts. Returns
	   { hex, ratio } or null when nothing passes or the input is unreadable. */
	function suggestPassingColour(fg, bg, required, nonUniform) {
		var from = parseCssColor(fg);
		var against = parseCssColor(bg);
		var minimum = Number(required);
		if (!from || !against || !(minimum > 0)) return null;
		var target = minimum + (nonUniform ? TIER_MARGIN : 0);
		function mix(toward, t) {
			return {
				r: Math.round(from.r + (toward.r - from.r) * t),
				g: Math.round(from.g + (toward.g - from.g) * t),
				b: Math.round(from.b + (toward.b - from.b) * t),
			};
		}
		function search(toward) {
			if (contrastRatio(mix(toward, 1), against) < target) return null;
			var low = 0;
			var high = 1;
			for (var i = 0; i < 24; i += 1) {
				var mid = (low + high) / 2;
				if (contrastRatio(mix(toward, mid), against) >= target) high = mid;
				else low = mid;
			}
			var colour = mix(toward, high);
			// Rounding to whole channel values can land a hair under; step on
			// until the rounded colour itself clears the target.
			var t = high;
			while (contrastRatio(colour, against) < target && t < 1) {
				t = Math.min(1, t + 1 / 255);
				colour = mix(toward, t);
			}
			return contrastRatio(colour, against) >= target ? { colour: colour, t: t } : null;
		}
		var darker = search({ r: 0, g: 0, b: 0 });
		var lighter = search({ r: 255, g: 255, b: 255 });
		var pick = darker && lighter ? (darker.t <= lighter.t ? darker : lighter) : (darker || lighter);
		if (!pick) return null;
		return { hex: toHex(pick.colour), ratio: contrastRatio(pick.colour, against) };
	}

	/* The advisory suggestion line under one element's measurement. Empty
	   unless the element was measured below its requirement and the worker
	   recorded both colours. */
	function suggestionLine(entry) {
		if (!entry || entry.unmeasurable || typeof entry.worst !== 'number' || typeof entry.required !== 'number') return '';
		if (entry.worst >= entry.required) return '';
		if (!entry.fg || !entry.worstBg) return '';
		var suggestion = suggestPassingColour(entry.fg, entry.worstBg, entry.required, !entry.uniform);
		if (!suggestion) return '';
		var background = entry.uniform
			? 'the background ' + entry.worstBg
			: entry.worstBg + ', the background colour with the least contrast';
		return 'Suggested text colour ' + suggestion.hex + ' – ' + formatRatio(suggestion.ratio) + ':1 against '
			+ background + '. A suggestion only: the text colour now is ' + entry.fg + '.';
	}

	/* ---- Eyedropper measurement (Contrast eyedropper helper) ----
	   The panel's eyedropper helper measures TWO auditor-picked colours
	   against each other. It reuses the relative-luminance and ratio maths
	   above rather than restating it — the same module already loads in the
	   side panel (sidepanel.html's script list), so there is no second
	   implementation to keep in step.

	   Where this runs: the EyeDropper API is called from the SIDE PANEL
	   document, not from a content script. Chromium's implementation opens an
	   OS-level screen picker that samples any pixel visible on screen,
	   including pixels belonging to the audited tab, so the panel can measure
	   the page without injecting anything into it. Nothing here touches the
	   page, so the AT-safe choke and the page-touch etiquette rules are not
	   involved, and no worker or content-script message is needed. (Live
	   Chromium acceptance still confirms the picker reaches the audited tab
	   from the panel; the maths below is browser-independent either way.)

	   The two AA thresholds this reports against. 4.5:1 is the normal-text
	   minimum (1.4.3); 3:1 covers large text (1.4.3) and non-text contrast
	   (1.4.11). Which one applies depends on the text size or the component
	   being measured, which a picked pixel cannot know — so both are always
	   reported and neither is presented as the answer. The large-text label
	   carries the size boundary from the same LARGE_TEXT_PX/LARGE_BOLD_PX
	   constants the canvas sampler measures against, so the auditor can apply
	   the threshold without leaving the card and the two surfaces cannot
	   drift apart. */
	var LARGE_TEXT_LABEL = 'large text (' + LARGE_TEXT_PX + ' px, or ' + LARGE_BOLD_PX + ' px bold) and non-text';
	var EYEDROPPER_THRESHOLDS = [
		{ value: 4.5, label: 'normal text' },
		{ value: 3, label: LARGE_TEXT_LABEL },
	];

	function hexByte(n) {
		var s = clampByte(n).toString(16);
		return s.length === 1 ? '0' + s : s;
	}

	// Lowercase #rrggbb, matching what EyeDropper.open() returns in sRGBHex.
	function toHex(rgb) {
		if (!rgb) return '';
		return '#' + hexByte(rgb.r) + hexByte(rgb.g) + hexByte(rgb.b);
	}

	/* Measure one picked pair. Takes anything parseCssColor accepts (the
	   EyeDropper hands back '#rrggbb'). Returns
	   { fg, bg, fgHex, bgHex, ratio } or null when either colour is missing
	   or unparseable — a half-finished pick has nothing to measure. */
	function measureEyedropper(foreground, background) {
		var fg = parseCssColor(foreground);
		var bg = parseCssColor(background);
		if (!fg || !bg) return null;
		return {
			fg: fg,
			bg: bg,
			fgHex: toHex(fg),
			bgHex: toHex(bg),
			ratio: contrastRatio(fg, bg),
		};
	}

	/* One line per threshold: what the measurement is against that minimum.
	   Statements about the two sampled pixels, never a verdict on the page —
	   the auditor decides which threshold applies and whether anything is
	   logged. Both halves name the same minimum in the same order, so the met
	   and unmet lines read as one pair. Returns [{ value, met, text }] in
	   threshold order. */
	function eyedropperThresholdLines(ratio) {
		var value = Number(ratio);
		return EYEDROPPER_THRESHOLDS.map(function (threshold) {
			var met = value >= threshold.value;
			var name = formatRequirement(threshold.value) + ':1';
			return {
				value: threshold.value,
				met: met,
				text: met
					? 'Meets ' + name + ' – ' + threshold.label + ' minimum'
					: 'Below ' + name + ' – under the ' + threshold.label + ' minimum',
			};
		});
	}

	/* The measurement sentence prefilled into a logged finding's description,
	   above the auditor's own editing. Deliberately names both hex values and
	   the ratio and stops there — no colour name, no claim about which
	   threshold applies. */
	function eyedropperEvidenceLine(measure) {
		if (!measure || typeof measure.ratio !== 'number') return '';
		return 'Eyedropper measurement: ' + measure.fgHex + ' against ' + measure.bgHex
			+ ' – contrast ' + formatRatio(measure.ratio) + ':1.';
	}

	return {
		relativeLuminance: relativeLuminance,
		contrastRatio: contrastRatio,
		parseCssColor: parseCssColor,
		parseColorWithAlpha: parseColorWithAlpha,
		hasPartialAlpha: hasPartialAlpha,
		requiredRatio: requiredRatio,
		enhancedRequiredRatio: enhancedRequiredRatio,
		worstCaseContrast: worstCaseContrast,
		measureFromMetrics: measureFromMetrics,
		maskContrast: maskContrast,
		pixelsAgree: pixelsAgree,
		combineWindows: combineWindows,
		evidenceTier: evidenceTier,
		rollUpTier: rollUpTier,
		normaliseExpectedRatio: normaliseExpectedRatio,
		reviewLine: reviewLine,
		measureLines: measureLines,
		enhancedLine: enhancedLine,
		measureStatusLine: measureStatusLine,
		elementLine: elementLine,
		suggestPassingColour: suggestPassingColour,
		suggestionLine: suggestionLine,
		measuredElementCount: measuredElementCount,
		TIER_MARGIN: TIER_MARGIN,
		NEAR_THRESHOLD: NEAR_THRESHOLD,
		MIN_COVERAGE: MIN_COVERAGE,
		MEASURE_VERSION: MEASURE_VERSION,
		ENHANCED_NORMAL: ENHANCED_NORMAL,
		ENHANCED_LARGE: ENHANCED_LARGE,
		TIER_REASONS: TIER_REASONS,
		formatRatio: formatRatio,
		formatRequirement: formatRequirement,
		toHex: toHex,
		measureEyedropper: measureEyedropper,
		formatEyedropperRatio: formatRatio,
		eyedropperThresholdLines: eyedropperThresholdLines,
		eyedropperEvidenceLine: eyedropperEvidenceLine,
		EYEDROPPER_THRESHOLDS: EYEDROPPER_THRESHOLDS,
		LARGE_TEXT_PX: LARGE_TEXT_PX,
		LARGE_BOLD_PX: LARGE_BOLD_PX,
		DEFAULT_EXCLUSION: DEFAULT_EXCLUSION,
		MAX_SAMPLES: MAX_SAMPLES,
	};
}));
