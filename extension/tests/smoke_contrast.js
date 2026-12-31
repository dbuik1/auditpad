/* Smoke test — canvas contrast sampler pure logic (assisted evidence).
   Drives ScannerContrast directly: known-value luminance/contrast, CSS colour
   parsing (rgb/rgba/hex/transparent), the WCAG AA large-text thresholds, the
   superseded worst-case pixel sampler over synthetic RGBA arrays (uniform,
   gradient, glyph exclusion, all-foreground, stride sampling), the two-capture
   text-mask difference that replaced it, the stability pair, the evidence-tier
   truth table and the assisted-evidence sentences for version 2 and legacy
   records alike. Pure logic only, so no jsdom is needed. */
'use strict';

const path = require('path');
const ScannerContrast = require(path.join(__dirname, '..', 'shared', 'contrast.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const BLACK = { r: 0, g: 0, b: 0 };
const WHITE = { r: 255, g: 255, b: 255 };

// ---- relative luminance / contrast ratio: known values ----

check('white relative luminance is 1', Math.abs(ScannerContrast.relativeLuminance(WHITE) - 1) < 1e-9);
check('black relative luminance is 0', ScannerContrast.relativeLuminance(BLACK) === 0);
check('black on white is exactly 21:1', ScannerContrast.contrastRatio(BLACK, WHITE) === 21);
check('contrast ratio is symmetric in its arguments',
	ScannerContrast.contrastRatio(WHITE, BLACK) === ScannerContrast.contrastRatio(BLACK, WHITE));

// rgb(118,118,118) on white is a well-known borderline ≈ 4.54:1.
const grey118 = { r: 118, g: 118, b: 118 };
const ratio118 = ScannerContrast.contrastRatio(grey118, WHITE);
check('rgb(118,118,118) on white ≈ 4.54:1 (2 dp)', ratio118.toFixed(2) === '4.54');

// ---- parseCssColor ----

check('parses rgb() comma form', (() => {
	const c = ScannerContrast.parseCssColor('rgb(118, 118, 118)');
	return c && c.r === 118 && c.g === 118 && c.b === 118;
})());
check('parses rgba() with opaque alpha', (() => {
	const c = ScannerContrast.parseCssColor('rgba(10, 20, 30, 1)');
	return c && c.r === 10 && c.g === 20 && c.b === 30;
})());
check('parses rgb() modern space/slash form', (() => {
	const c = ScannerContrast.parseCssColor('rgb(10 20 30 / 0.5)');
	return c && c.r === 10 && c.g === 20 && c.b === 30;
})());
check('parses #rrggbb hex', (() => {
	const c = ScannerContrast.parseCssColor('#ffffff');
	return c && c.r === 255 && c.g === 255 && c.b === 255;
})());
check('parses #rgb short hex', (() => {
	const c = ScannerContrast.parseCssColor('#000');
	return c && c.r === 0 && c.g === 0 && c.b === 0;
})());
check('parses #rrggbbaa hex, dropping alpha', (() => {
	const c = ScannerContrast.parseCssColor('#112233ff');
	return c && c.r === 0x11 && c.g === 0x22 && c.b === 0x33;
})());
check('fully transparent rgba returns null', ScannerContrast.parseCssColor('rgba(0, 0, 0, 0)') === null);
check('the transparent keyword returns null', ScannerContrast.parseCssColor('transparent') === null);
check('a fully transparent hex returns null', ScannerContrast.parseCssColor('#00000000') === null);
check('an unparseable colour returns null', ScannerContrast.parseCssColor('not-a-colour') === null);
check('null input returns null', ScannerContrast.parseCssColor(null) === null);

// ---- requiredRatio: WCAG AA large-text thresholds ----
// Large text is 18pt (24 CSS px) or 14pt bold (18.66 CSS px, weight ≥ 700),
// needing 3:1; everything else needs 4.5:1. Boundaries use >= semantics.

check('23.9px normal needs 4.5:1 (below the 24px large threshold)', (() => {
	const r = ScannerContrast.requiredRatio(23.9, 400);
	return r.required === 4.5 && r.largeText === false;
})());
check('24px normal needs 3:1 (large text)', (() => {
	const r = ScannerContrast.requiredRatio(24, 400);
	return r.required === 3 && r.largeText === true;
})());
check('18.66px bold needs 3:1 (14pt bold large text)', (() => {
	const r = ScannerContrast.requiredRatio(18.66, 700);
	return r.required === 3 && r.largeText === true;
})());
check('18px bold needs 4.5:1 (below the 18.66px bold threshold)', (() => {
	const r = ScannerContrast.requiredRatio(18, 700);
	return r.required === 4.5 && r.largeText === false;
})());
check('18.66px normal weight is not large text (needs bold)', (() => {
	const r = ScannerContrast.requiredRatio(18.66, 400);
	return r.required === 4.5 && r.largeText === false;
})());

// ---- worstCaseContrast over synthetic pixel arrays ----

// Build an { data, width, height } from a per-pixel colour function.
function makePixels(width, height, colourAt) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const c = colourAt(x, y);
			const i = (y * width + x) * 4;
			data[i] = c.r; data[i + 1] = c.g; data[i + 2] = c.b;
			data[i + 3] = typeof c.a === 'number' ? c.a : 255;
		}
	}
	return { data, width, height };
}

// Uniform white background, black foreground: worst == best == 21:1.
const uniform = ScannerContrast.worstCaseContrast(makePixels(10, 10, () => WHITE), BLACK);
check('uniform white background returns its 21:1 ratio as worst and best',
	!uniform.unmeasurable && uniform.worst === 21 && uniform.best === 21);
check('uniform background is entirely background pixels (backgroundShare 1)',
	uniform.backgroundShare === 1 && uniform.sampled === 100);

// A three-band gradient (white → mid grey → dark grey), black foreground.
// The worst pixel is the darkest band; best is the white band.
const midGrey = { r: 150, g: 150, b: 150 };
const darkGrey = { r: 100, g: 100, b: 100 };
const gradient = makePixels(3, 1, x => (x === 0 ? WHITE : x === 1 ? midGrey : darkGrey));
const gradientResult = ScannerContrast.worstCaseContrast(gradient, BLACK, { step: 1 });
check('a gradient returns the worst (darkest) pixel’s ratio',
	Math.abs(gradientResult.worst - ScannerContrast.contrastRatio(BLACK, darkGrey)) < 1e-9);
check('a gradient’s best is the highest-contrast (white) pixel’s ratio',
	Math.abs(gradientResult.best - 21) < 1e-9);

// Foreground-coloured pixels are excluded (glyph/anti-aliasing): a rect of
// white background with a black stripe still reports the white ratio, because
// the black stripe pixels sit within the exclusion distance of black fg.
const withGlyphs = makePixels(10, 10, (x) => (x < 3 ? BLACK : WHITE));
const excluded = ScannerContrast.worstCaseContrast(withGlyphs, BLACK, { step: 1 });
check('foreground-coloured (glyph) pixels are excluded from the sample',
	!excluded.unmeasurable && excluded.worst === 21 && excluded.best === 21);
check('the excluded sample counts only the surviving background pixels',
	excluded.sampled === 70 && excluded.backgroundShare === 0.7);

// An all-foreground rect leaves nothing to measure → unmeasurable, never guessed.
const allFg = ScannerContrast.worstCaseContrast(makePixels(6, 6, () => BLACK), BLACK, { step: 1 });
check('an all-foreground rect is reported unmeasurable, not guessed',
	allFg.unmeasurable === true && typeof allFg.reason === 'string' && typeof allFg.worst !== 'number');

// Stride sampling still finds a worst-case band. A 300×300 white field with a
// wide vertical dark band; the default stride keeps ~10,000 samples, and the
// band is wide enough that sampled columns fall inside it.
const bandColour = { r: 90, g: 90, b: 90 };
const bandField = makePixels(300, 300, (x) => (x >= 150 && x < 165 ? bandColour : WHITE));
const strided = ScannerContrast.worstCaseContrast(bandField, BLACK);
check('stride sampling still finds the worst-case band',
	!strided.unmeasurable
	&& Math.abs(strided.worst - ScannerContrast.contrastRatio(BLACK, bandColour)) < 1e-9);
check('stride sampling caps the number of samples (~10,000)',
	strided.sampled <= ScannerContrast.MAX_SAMPLES + 1);

// A degenerate/empty pixel set is unmeasurable, never an error.
const empty = ScannerContrast.worstCaseContrast(null, BLACK);
check('missing pixels are reported unmeasurable', empty.unmeasurable === true);

// ---- measureFromMetrics glue ----

const metricsMeasure = ScannerContrast.measureFromMetrics(makePixels(3, 1, x => (x === 0 ? WHITE : x === 1 ? midGrey : darkGrey)), {
	fgColor: 'rgb(0, 0, 0)', fontSizePx: 16, fontWeight: 400, options: { step: 1 },
});
check('measureFromMetrics combines parse + required ratio + worst-case sample',
	!metricsMeasure.unmeasurable
	&& metricsMeasure.required === 4.5
	&& metricsMeasure.largeText === false
	&& Math.abs(metricsMeasure.worst - ScannerContrast.contrastRatio(BLACK, darkGrey)) < 1e-9);
check('measureFromMetrics reports unmeasurable when the colour cannot be read',
	ScannerContrast.measureFromMetrics(makePixels(3, 1, () => WHITE), { fgColor: 'transparent', fontSizePx: 16, fontWeight: 400 }).unmeasurable === true);

// ---- reviewLine formatting ----

const metLine = ScannerContrast.reviewLine({ worst: 5.2, required: 4.5, largeText: false });
check('reviewLine formats a met ratio with the measured ratio and the requirement',
	metLine.includes('5.2:1') && metLine.includes('4.5:1'));
check('reviewLine keeps the same shape for an unmet ratio',
	ScannerContrast.reviewLine({ worst: 2.9, required: 4.5, largeText: false })
	=== metLine.replace('5.2:1', '2.9:1'));
const largeLine = ScannerContrast.reviewLine({ worst: 2.9, required: 3, largeText: true });
check('reviewLine names the large-text requirement when largeText is set',
	largeLine.includes('2.9:1') && largeLine.includes('3:1')
	&& largeLine !== ScannerContrast.reviewLine({ worst: 2.9, required: 3, largeText: false }));
// The line a measurement with nothing to report renders.
const unmeasuredLine = ScannerContrast.reviewLine({ unmeasurable: true });
check('reviewLine reports unmeasurable without a ratio',
	unmeasuredLine !== '' && !/:1\b/.test(unmeasuredLine) && unmeasuredLine !== metLine);
check('reviewLine treats a missing worst as unmeasurable',
	ScannerContrast.reviewLine({ required: 4.5 }) === unmeasuredLine);
check('reviewLine omits decimals for whole-number ratios',
	ScannerContrast.reviewLine({ worst: 21, required: 4.5, largeText: false }).includes('21:1'));

// ---- maskContrast: the two-capture text-mask difference ----
// Capture A is the page as it renders; capture B is the same page with the
// text made transparent. Every position that differs is text, and its
// background value is read from B. Nothing is excluded by colour, so the
// anti-aliasing fringe that wrecked worstCaseContrast cannot enter the ratio.

// Black text on a white field: in A the left three columns are the glyph, in
// B they are the white background that was behind it.
const maskA = makePixels(10, 10, x => (x < 3 ? BLACK : WHITE));
const maskB = makePixels(10, 10, () => WHITE);
const masked = ScannerContrast.maskContrast(maskA, maskB, BLACK);
check('maskContrast recovers the exact ratio behind the glyphs',
	!masked.unmeasurable && masked.worst === 21 && masked.best === 21);
check('maskContrast counts only the changed positions as text',
	masked.sampled === 30 && masked.considered === 100 && Math.abs(masked.coverage - 0.3) < 1e-9);
check('maskContrast reports a single background colour as uniform',
	masked.uniform === true && masked.bg.r === 255 && masked.bg.g === 255 && masked.bg.b === 255);

// The case the old sampler could not see at all: #333 text on #000 is RGB
// distance 88.3, inside the distance-90 exclusion, so every background pixel
// was dropped and an unambiguous failure read as "unmeasurable".
const grey333 = { r: 0x33, g: 0x33, b: 0x33 };
const darkA = makePixels(10, 10, x => (x < 3 ? grey333 : BLACK));
const darkB = makePixels(10, 10, () => BLACK);
const darkMask = ScannerContrast.maskContrast(darkA, darkB, grey333);
check('maskContrast measures #333 on #000, which the distance exclusion dropped',
	!darkMask.unmeasurable && Math.abs(darkMask.worst - ScannerContrast.contrastRatio(grey333, BLACK)) < 1e-9);
check('the superseded sampler still reports that same case unmeasurable',
	ScannerContrast.worstCaseContrast(darkA, grey333, { step: 1 }).unmeasurable === true);

// A gradient behind the text brackets worst to best and is not uniform.
const bandA = makePixels(4, 1, x => BLACK);
const bandB = makePixels(4, 1, x => (x === 0 ? WHITE : x === 1 ? midGrey : x === 2 ? darkGrey : { r: 60, g: 60, b: 60 }));
const banded = ScannerContrast.maskContrast(bandA, bandB, BLACK, { step: 1 });
check('maskContrast brackets a varying background from worst to best',
	Math.abs(banded.best - 21) < 1e-9
	&& Math.abs(banded.worst - ScannerContrast.contrastRatio(BLACK, { r: 60, g: 60, b: 60 })) < 1e-9);
check('a varying background is not reported uniform', banded.uniform === false && banded.bg === null);

// Nothing changed between the captures: invisible text, reported and never
// auto-failed.
const invisible = ScannerContrast.maskContrast(maskB, maskB, WHITE);
check('identical captures are reported unmeasurable, not guessed',
	invisible.unmeasurable === true && typeof invisible.reason === 'string' && invisible.reason !== ''
	&& typeof invisible.worst !== 'number');
// Every reason maskContrast gives is a clause, so it reads correctly inside
// the tier sentence the card renders around it.
check('an unmeasurable reason is a clause, not a sentence',
	/^[a-z]/.test(invisible.reason) && !/\.$/.test(invisible.reason)
	&& ScannerContrast.measureLines({ version: 2, tier: 'undecidable', tierReason: invisible.reason }).tier
		.includes(invisible.reason));

// Tolerance is an option and defaults to exact: a one-per-channel difference
// counts as text by default and is ignored at tolerance 1.
const faintA = makePixels(4, 1, () => ({ r: 254, g: 255, b: 255 }));
const faintB = makePixels(4, 1, () => WHITE);
check('the default tolerance is exact, so a one-channel difference is text',
	ScannerContrast.maskContrast(faintA, faintB, BLACK).sampled === 4);
check('a tolerance of 1 ignores a one-channel difference',
	ScannerContrast.maskContrast(faintA, faintB, BLACK, { tolerance: 1 }).unmeasurable === true);

check('mismatched capture sizes are unmeasurable, never compared',
	ScannerContrast.maskContrast(makePixels(4, 1, () => WHITE), makePixels(5, 1, () => WHITE), BLACK).unmeasurable === true);
check('maskContrast with no foreground colour is unmeasurable',
	ScannerContrast.maskContrast(maskA, maskB, null).unmeasurable === true);

// ---- pixelsAgree: the stability pair ----

check('identical buffers agree', ScannerContrast.pixelsAgree(maskB, makePixels(10, 10, () => WHITE), 0) === true);
check('a repainted pixel is caught by the stability pair',
	ScannerContrast.pixelsAgree(maskB, makePixels(10, 10, (x, y) => (x === 5 && y === 5 ? BLACK : WHITE)), 2) === false);
check('a difference inside the tolerance still agrees',
	ScannerContrast.pixelsAgree(maskB, makePixels(10, 10, () => ({ r: 253, g: 255, b: 255 })), 2) === true);
check('different window sizes never agree',
	ScannerContrast.pixelsAgree(maskB, makePixels(9, 10, () => WHITE), 0) === false);

// ---- combineWindows: one element, several text runs ----

const combined = ScannerContrast.combineWindows([
	{ worst: 8, best: 12, sampled: 10, considered: 100, uniform: false, bg: null },
	{ worst: 5, best: 6, sampled: 20, considered: 100, uniform: true, bg: WHITE },
]);
check('combining windows takes the lowest worst and the highest best',
	combined.worst === 5 && combined.best === 12);
check('combining windows sums the sampled and considered counts',
	combined.sampled === 30 && combined.considered === 200 && Math.abs(combined.coverage - 0.15) < 1e-9);
check('one non-uniform window makes the element non-uniform', combined.uniform === false);
check('windows sharing one background colour stay uniform',
	ScannerContrast.combineWindows([
		{ worst: 21, best: 21, sampled: 5, considered: 50, uniform: true, bg: WHITE },
		{ worst: 21, best: 21, sampled: 5, considered: 50, uniform: true, bg: WHITE },
	]).uniform === true);
check('two uniform windows over different colours are not uniform',
	ScannerContrast.combineWindows([
		{ worst: 21, best: 21, sampled: 5, considered: 50, uniform: true, bg: WHITE },
		{ worst: 4, best: 4, sampled: 5, considered: 50, uniform: true, bg: midGrey },
	]).uniform === false);
check('combining nothing measurable stays unmeasurable',
	ScannerContrast.combineWindows([{ unmeasurable: true, reason: 'nothing changed' }]).unmeasurable === true);
// One unknown run is not dropped in favour of the runs that did measure:
// invisible text on one wrapped line beside legible text on another must not
// read as a clean measurement.
check('one unmeasurable window makes the whole element unmeasurable',
	ScannerContrast.combineWindows([
		{ worst: 21, best: 21, sampled: 5, considered: 50, uniform: true, bg: WHITE },
		{ unmeasurable: true, reason: 'nothing changed' },
	]).unmeasurable === true);
check('the element carries the unmeasurable window’s stated reason',
	ScannerContrast.combineWindows([
		{ worst: 21, best: 21, sampled: 5, considered: 50, uniform: true, bg: WHITE },
		{ unmeasurable: true, reason: 'nothing changed' },
	]).reason === 'nothing changed');
check('no windows at all is unmeasurable', ScannerContrast.combineWindows([]).unmeasurable === true);

// Something translucent over the text: the glyph pixels never get near the
// text colour, so a ratio computed from the CSS colour would be false. The
// element must come back unmeasurable instead of passing.
const veiled = { r: 191, g: 191, b: 191 };
const veilA = makePixels(10, 10, x => (x < 3 ? veiled : WHITE));
const veilB = makePixels(10, 10, () => WHITE);
const veilWindow = ScannerContrast.maskContrast(veilA, veilB, BLACK);
const veilCombined = ScannerContrast.combineWindows([veilWindow]);
check('text that reaches only a quarter of the way to its colour is unmeasurable',
	veilCombined.unmeasurable === true && typeof veilCombined.reason === 'string' && veilCombined.reason !== '');
check('one veiled window makes an otherwise clean element unmeasurable',
	ScannerContrast.combineWindows([masked, veilWindow]).unmeasurable === true);
check('text that reaches its colour combines as before',
	ScannerContrast.combineWindows([masked]).unmeasurable !== true
	&& ScannerContrast.combineWindows([masked]).worst === 21);

// ---- evidenceTier truth table ----
// Comparison is on unrounded values. A uniform background asserts a pass at
// the requirement itself; a varying one needs the capture-blend margin.

const clearGuards = { assertable: true, fullCoverage: true, logotype: false };
const tier = (measure, guards) => ScannerContrast.evidenceTier(measure, Object.assign({}, clearGuards, guards || {})).tier;
const tierReason = (measure, guards) => ScannerContrast.evidenceTier(measure, Object.assign({}, clearGuards, guards || {})).reason;

check('a uniform background at exactly the requirement is a pass',
	tier({ worst: 4.5, best: 4.5, required: 4.5, uniform: true, coverage: 0.3 }) === 'pass');
check('a uniform background a hair under the requirement is undecidable',
	tier({ worst: 4.49, best: 4.49, required: 4.5, uniform: true, coverage: 0.3 }) === 'undecidable');
check('a varying background at exactly the requirement is undecidable (inside the margin)',
	tier({ worst: 4.5, best: 9, required: 4.5, uniform: false, coverage: 0.3 }) === 'undecidable');
check('a varying background clear of the margin is a pass',
	tier({ worst: 4.6, best: 9, required: 4.5, uniform: false, coverage: 0.3 }) === 'pass');
check('a bracket entirely below the requirement, clear of the margin, is a fail',
	tier({ worst: 1.6, best: 1.7, required: 4.5, uniform: false, coverage: 0.3 }) === 'fail');
check('a bracket straddling the requirement is undecidable',
	tier({ worst: 3.2, best: 8.1, required: 4.5, uniform: false, coverage: 0.3 }) === 'undecidable');
check('the straddle states its reason',
	tierReason({ worst: 3.2, best: 8.1, required: 4.5, uniform: false, coverage: 0.3 })
	=== ScannerContrast.TIER_REASONS.straddle);
// #777777 on white is 4.48:1 — a real failure that no capture can call, so it
// stays manual by design rather than being asserted either way.
const near = ScannerContrast.contrastRatio({ r: 0x77, g: 0x77, b: 0x77 }, WHITE);
check('a near-threshold failure such as #777777 on white stays undecidable',
	near < 4.5 && tier({ worst: near, best: near, required: 4.5, uniform: true, coverage: 0.3 }) === 'undecidable');

check('a pass needs full coverage of the finding’s occurrences',
	tier({ worst: 12, best: 12, required: 4.5, uniform: true, coverage: 0.3 }, { fullCoverage: false }) === 'undecidable');
check('the partial-coverage refusal states its reason',
	tierReason({ worst: 12, best: 12, required: 4.5, uniform: true, coverage: 0.3 }, { fullCoverage: false })
	=== ScannerContrast.TIER_REASONS.partial);
check('a fail is still assertable with an unmeasured remainder',
	tier({ worst: 1.6, best: 1.7, required: 4.5, uniform: true, coverage: 0.3 }, { fullCoverage: false }) === 'fail');
check('the logotype gate blocks a fail',
	tier({ worst: 1.6, best: 1.7, required: 4.5, uniform: true, coverage: 0.3 }, { logotype: true }) === 'undecidable');
check('the logotype gate leaves a pass alone',
	tier({ worst: 12, best: 12, required: 4.5, uniform: true, coverage: 0.3 }, { logotype: true }) === 'pass');
check('too little text in the window is undecidable',
	tier({ worst: 12, best: 12, required: 4.5, uniform: true, coverage: 0.01 }) === 'undecidable');
check('a tripped guard is undecidable and keeps its stated reason',
	tier({ worst: 12, best: 12, required: 4.5, uniform: true, coverage: 0.3 }, { assertable: false, reason: 'the page changed between captures' }) === 'undecidable'
	&& tierReason({ worst: 12, best: 12, required: 4.5, uniform: true, coverage: 0.3 }, { assertable: false, reason: 'the page changed between captures' }) === 'the page changed between captures');
check('an unmeasurable element is undecidable',
	tier({ unmeasurable: true, reason: 'nothing changed' }) === 'undecidable');
check('a missing measure is undecidable rather than an error',
	ScannerContrast.evidenceTier(null, null).tier === 'undecidable');

// ---- rollUpTier: the finding from its measured elements ----

check('every element passing rolls up to a pass',
	ScannerContrast.rollUpTier([{ tier: 'pass' }, { tier: 'pass' }]).tier === 'pass');
check('every element failing rolls up to a fail',
	ScannerContrast.rollUpTier([{ tier: 'fail' }, { tier: 'fail' }]).tier === 'fail');
check('a mixture of pass and fail rolls up to undecidable',
	ScannerContrast.rollUpTier([{ tier: 'pass' }, { tier: 'fail' }]).tier === 'undecidable');
check('one undecidable element makes the finding undecidable',
	ScannerContrast.rollUpTier([{ tier: 'pass' }, { tier: 'undecidable', reason: 'the page changed between captures' }]).tier === 'undecidable');
check('the roll-up carries the first stated reason',
	ScannerContrast.rollUpTier([{ tier: 'pass' }, { tier: 'undecidable', reason: 'the page changed between captures' }]).reason
	=== 'the page changed between captures');
check('nothing measured rolls up to undecidable',
	ScannerContrast.rollUpTier([]).tier === 'undecidable');

// ---- axe's expected ratio, normalised for the cross-check ----

check('an axe expected ratio parses from its "4.5:1" form', ScannerContrast.normaliseExpectedRatio('4.5:1') === 4.5);
check('a bare number parses too', ScannerContrast.normaliseExpectedRatio(3) === 3);
check('an unreadable expected ratio is null', ScannerContrast.normaliseExpectedRatio('lots') === null);
check('a missing expected ratio is null', ScannerContrast.normaliseExpectedRatio(null) === null);

// ---- reviewLine and measureLines: version 2 beside the legacy record ----

const v2 = {
	version: 2, worst: 6.1, best: 12.4, required: 4.5, largeText: false, uniform: false,
	tier: 'undecidable', tierReason: 'the measurement crosses the requirement',
	occurrenceTotal: 8, measuredCount: 3,
};
const v2Headline = ScannerContrast.reviewLine(v2);
check('a version 2 record renders the bracket against the requirement',
	v2Headline.includes('6.1:1') && v2Headline.includes('12.4:1') && v2Headline.includes('4.5:1'));
const uniformHeadline = ScannerContrast.reviewLine(Object.assign({}, v2, { worst: 6.1, best: 6.1 }));
check('a uniform background renders one number',
	(uniformHeadline.match(/6\.1:1/g) || []).length === 1 && !uniformHeadline.includes('12.4')
	&& uniformHeadline.includes('4.5:1'));
check('a pass tier points somewhere other than an undecided tier does',
	ScannerContrast.reviewLine(Object.assign({}, v2, { tier: 'pass' })) !== v2Headline);
const largeHeadline = ScannerContrast.reviewLine(Object.assign({}, v2, { required: 3, largeText: true }));
check('the large-text requirement is named',
	largeHeadline.includes('3:1')
	&& largeHeadline !== ScannerContrast.reviewLine(Object.assign({}, v2, { required: 3, largeText: false })));

const v2Lines = ScannerContrast.measureLines(v2);
const passTierLine = ScannerContrast.measureLines(Object.assign({}, v2, { tier: 'pass' })).tier;
const failTierLine = ScannerContrast.measureLines(Object.assign({}, v2, { tier: 'fail' })).tier;
check('the undecidable tier line states the reason',
	v2Lines.tier.includes(v2.tierReason));
check('partial coverage is disclosed as measured of total',
	/\b3\b/.test(v2Lines.coverage) && /\b8\b/.test(v2Lines.coverage));
const fullCoverage = ScannerContrast.measureLines(Object.assign({}, v2, { measuredCount: 8 })).coverage;
check('full coverage is disclosed too',
	/\b8\b/.test(fullCoverage) && !/\b3\b/.test(fullCoverage) && fullCoverage !== v2Lines.coverage);
check('a measurement well clear of the requirement carries no margin note', v2Lines.margin === '');
const marginNote = ScannerContrast.measureLines(Object.assign({}, v2, { worst: 4.2, best: 4.4 })).margin;
check('a measurement within 0.5 of the requirement carries the margin note',
	marginNote !== '' && marginNote.includes(String(ScannerContrast.NEAR_THRESHOLD)));
check('the pass and fail tier lines each state what was measured',
	passTierLine !== '' && failTierLine !== '' && passTierLine !== failTierLine
	&& passTierLine !== v2Lines.tier && failTierLine !== v2Lines.tier);

/* What a re-measure announces. The status line is the outcome the run
   actually had: a run that measured nothing must never be announced as a
   measured range, because the reason it failed is what the auditor needs. */
const fullStatus = ScannerContrast.measureStatusLine(Object.assign({}, v2, { measuredCount: 8 }));
check('a measured run announces its range against the requirement',
	fullStatus.includes('6.1:1') && fullStatus.includes('12.4:1') && fullStatus.includes('4.5:1')
	&& !/\b8\b/.test(fullStatus));
check('a measured run that reached only some occurrences says how many',
	ScannerContrast.measureStatusLine(v2).startsWith(fullStatus)
	&& ScannerContrast.measureStatusLine(v2).includes(v2Lines.coverage));
const uniformStatus = ScannerContrast.measureStatusLine(Object.assign({}, v2, { worst: 6.1, best: 6.1, measuredCount: 8 }));
check('a uniform measurement announces the one number it measured',
	(uniformStatus.match(/6\.1:1/g) || []).length === 1 && !uniformStatus.includes('12.4')
	&& uniformStatus.includes('4.5:1'));
check('a run that measured nothing says so rather than pointing at a range',
	ScannerContrast.measureStatusLine({
		version: 2, worst: null, best: null, required: null, unmeasurable: true,
		tier: 'undecidable', tierReason: ScannerContrast.TIER_REASONS.unmeasured,
		occurrenceTotal: 2, measuredCount: 0, elements: [],
	}) === unmeasuredLine);
const storedReasonStatus = ScannerContrast.measureStatusLine({
	version: 2, worst: null, unmeasurable: true, tier: 'undecidable', tierReason: '',
	occurrenceTotal: 2, measuredCount: 0,
	elements: [{ unmeasurable: true, reason: 'the page changed between captures' }],
});
check('a run that measured nothing carries the reason it stored',
	storedReasonStatus.includes('the page changed between captures') && !/:1\b/.test(storedReasonStatus));

const legacy = { worst: 2.9, required: 4.5, largeText: false, elements: [], cap: 5, elementCount: 1 };
check('an unversioned record keeps the old worst-only sentence',
	ScannerContrast.reviewLine(legacy) === ScannerContrast.reviewLine({ worst: 2.9, required: 4.5, largeText: false })
	&& ScannerContrast.reviewLine(legacy) !== ScannerContrast.reviewLine(Object.assign({}, legacy, { version: 2, best: 2.9 })));
const legacyLines = ScannerContrast.measureLines(legacy);
check('an unversioned record gains no tier, margin, coverage or enhanced line',
	legacyLines.tier === '' && legacyLines.margin === '' && legacyLines.coverage === ''
	&& legacyLines.enhanced === '');

// ---- enhancedLine: 1.4.6 Contrast (Enhanced) from the same bracket ----
// A render-time derivation of the stored version 2 measure against a second
// minimum: 7:1 for normal text, 4.5:1 for large text, on 1.4.3's size boundary.
// It offers nothing and gates nothing, so it never uses the tier vocabulary,
// and it speaks only where the AA machinery reached a verdict on the same
// pixels — the refusal fixtures below drive every guard evidenceTier applies.

check('16px normal text needs 7:1 enhanced', (() => {
	const r = ScannerContrast.enhancedRequiredRatio(16, 400);
	return r.required === 7 && r.largeText === false;
})());
check('23.9px normal text needs 7:1 enhanced (below the 24px large threshold)',
	ScannerContrast.enhancedRequiredRatio(23.9, 400).required === 7);
check('24px needs 4.5:1 enhanced (large text)', (() => {
	const r = ScannerContrast.enhancedRequiredRatio(24, 400);
	return r.required === 4.5 && r.largeText === true;
})());
check('18.66px bold needs 4.5:1 enhanced (14pt bold large text)', (() => {
	const r = ScannerContrast.enhancedRequiredRatio(18.66, 700);
	return r.required === 4.5 && r.largeText === true;
})());
check('18px bold needs 7:1 enhanced (below the 18.66px bold threshold)',
	ScannerContrast.enhancedRequiredRatio(18, 700).required === 7);
check('18.66px normal weight needs 7:1 enhanced (needs bold to be large)',
	ScannerContrast.enhancedRequiredRatio(18.66, 400).required === 7);
// One card names the AA requirement and the enhanced minimum together, so the
// two numbers must never be the same number meaning two things.
check('the AA requirement and the enhanced minimum never coincide',
	[[16, 400], [24, 400], [18.66, 700], [18, 700]].every(([size, weight]) =>
		ScannerContrast.requiredRatio(size, weight).required
		!== ScannerContrast.enhancedRequiredRatio(size, weight).required));

/* The base fixture for the verb arithmetic is a DECIDED record: the same
   bracket the AA tier called, with every occurrence measured. The undecidable
   v2 record above is used below, where the refusals are the point. */
const decided = Object.assign({}, v2, { tier: 'pass', tierReason: '', measuredCount: 8 });
const LARGE = { required: 3, largeText: true };

/* Build a version 2 record whose stored tier is the one evidenceTier gives the
   same numbers under the same guards, so no fixture here can claim a verdict
   the AA machinery refused. */
function record(overrides, guards) {
	const built = Object.assign({}, decided, overrides || {});
	const tier = ScannerContrast.evidenceTier({
		worst: built.worst,
		best: built.best,
		required: built.required,
		uniform: built.uniform,
		coverage: built.coverage,
		unmeasurable: built.unmeasurable,
		reason: built.reason,
	}, Object.assign({ fullCoverage: built.measuredCount >= built.occurrenceTotal }, guards || {}));
	built.tier = tier.tier;
	built.tierReason = tier.reason;
	return built;
}
const enhanced = (overrides, guards) => ScannerContrast.enhancedLine(record(overrides, guards));

/* The enhanced line carries the minimum, never the measured numbers, so each
   of its three states (meets, below, crosses) renders one line per minimum.
   The states are told apart by comparing those lines with each other. */
const meets7 = enhanced({ worst: 7.2, uniform: true });
const below7 = enhanced({ worst: 2.9, best: 3.4 });
const crosses7 = enhanced();
const meetsLarge = enhanced(Object.assign({ worst: 4.6, best: 9, uniform: true }, LARGE));
const belowLarge = enhanced(Object.assign({ worst: 3.1, best: 3.6 }, LARGE));
const crossesLarge = enhanced(Object.assign({ worst: 3.8, best: 6.4 }, LARGE));
const namesEnhanced = (line, minimum) => line.includes(`${minimum}:1`) && line.includes('1.4.6') && /\bAAA\b/.test(line);
check('a bracket clear of 7:1 meets the enhanced minimum', namesEnhanced(meets7, 7));
check('a bracket entirely under 7:1 is below the enhanced minimum',
	namesEnhanced(below7, 7) && below7 !== meets7);
check('a bracket containing 7:1 crosses the enhanced minimum',
	namesEnhanced(crosses7, 7) && crosses7 !== meets7 && crosses7 !== below7);
check('large text is measured against the 4.5:1 enhanced minimum and says so',
	namesEnhanced(meetsLarge, 4.5) && !meetsLarge.includes('7:1')
	&& meetsLarge !== meets7.replace('7:1', '4.5:1'));
check('large text entirely under 4.5:1 is below the enhanced minimum',
	namesEnhanced(belowLarge, 4.5) && belowLarge !== meetsLarge);
check('large text bracketing 4.5:1 crosses the enhanced minimum',
	namesEnhanced(crossesLarge, 4.5) && crossesLarge !== meetsLarge && crossesLarge !== belowLarge);

// The same margin arithmetic evidenceTier uses, so the AAA line can never be
// more assertive than the AA tier computed from the same pixels.
check('a varying background exactly at 7:1 crosses rather than meets',
	enhanced({ worst: 7, uniform: false }) === crosses7);
check('a uniform background exactly at 7:1 meets it',
	enhanced({ worst: 7, best: 7, uniform: true }) === meets7);

check('an unversioned record has no enhanced line',
	ScannerContrast.enhancedLine(legacy) === '');
check('an unmeasurable version 2 record has no enhanced line',
	ScannerContrast.enhancedLine({ version: 2, required: 4.5, largeText: false, unmeasurable: true }) === '');
check('a record with no requirement has no enhanced line',
	enhanced({ required: null }) === '');
check('measureLines carries the enhanced line for a decided version 2 record',
	ScannerContrast.measureLines(decided).enhanced === crosses7);
check('measureLines drops the enhanced line where the AA tier is undecidable',
	v2Lines.enhanced === '' && v2Lines.tier.includes(v2.tierReason));
check('no enhanced line borrows the tier vocabulary', [
	enhanced({ worst: 7.2, uniform: true }),
	enhanced({ worst: 2.9, best: 3.4 }),
	enhanced(),
	enhanced(Object.assign({ worst: 4.6, best: 9, uniform: true }, LARGE)),
	enhanced(Object.assign({ worst: 3.1, best: 3.6 }, LARGE)),
	enhanced(Object.assign({ worst: 3.8, best: 6.4 }, LARGE)),
].every(line => line && !/\b(pass|fail|resolve|log)\b/i.test(line)));

/* ---- The AAA line never out-asserts the AA tier ----
   Every guard evidenceTier applies is driven here through the same record the
   panel stores. Where the AA machinery refused to judge the pixels, the second
   minimum says nothing about them at all. */

const REFUSALS = [
	['a straddled bracket', { worst: 4.3, best: 5.2 }, {}],
	['a bracket the capture could not assert', { worst: 6.1, best: 12.4 }, { assertable: false, reason: 'forced colours are on' }],
	['coverage below the minimum share of text', { worst: 8.2, best: 12.4, coverage: ScannerContrast.MIN_COVERAGE / 2 }, {}],
	['occurrences left unmeasured under a would-be pass', { worst: 8.2, best: 12.4, measuredCount: 3 }, {}],
	['a possible logotype under a would-be fail', { worst: 1.6, best: 1.7 }, { logotype: true }],
];
REFUSALS.forEach(([label, overrides, guards]) => {
	const built = record(overrides, guards);
	check(`${label} leaves the AA tier undecidable`, built.tier === 'undecidable');
	check(`${label} carries no enhanced line`, ScannerContrast.enhancedLine(built) === ''
		&& ScannerContrast.measureLines(built).enhanced === '');
});
// The refused pixels still reach the auditor: the tier line says to check by
// hand and names the reason, so silencing the AAA line loses nothing.
check('a refused measurement still tells the auditor to check it by hand',
	REFUSALS.every(([, overrides, guards]) => {
		const built = record(overrides, guards);
		const tierLine = ScannerContrast.measureLines(built).tier;
		return tierLine.includes(built.tierReason) && tierLine !== passTierLine && tierLine !== failTierLine;
	}));

// A logotype that passes is still a pass (evidenceTier's asymmetry), so the
// AAA line survives that guard exactly as the AA tier does.
check('a logotype clear of the requirement keeps both verdicts',
	record({ worst: 8.2, best: 12.4 }, { logotype: true }).tier === 'pass'
	&& enhanced({ worst: 8.2, best: 12.4 }, { logotype: true }) === meets7);
// Partial coverage refuses a pass and never a fail, and the AAA line follows.
check('a measured fail keeps its enhanced line with occurrences unmeasured',
	record({ worst: 1.6, best: 1.7, measuredCount: 3 }).tier === 'fail'
	&& enhanced({ worst: 1.6, best: 1.7, measuredCount: 3 }) === below7);

/* The property itself, over a grid of brackets, requirements and guards: the
   AAA line exists only where the AA tier decided, and only a pass may carry
   the assertive "meets". */
const GRID_BRACKETS = [
	{ worst: 1.6, best: 1.7 }, { worst: 2.9, best: 3.4 }, { worst: 4.3, best: 5.2 },
	{ worst: 4.6, best: 6.9 }, { worst: 6.1, best: 12.4 }, { worst: 7, best: 7 },
	{ worst: 7.2, best: 12.4 }, { worst: 3.1, best: 3.6 }, { worst: 8.2, best: 8.2 },
];
const GRID_SHAPES = [
	{ required: 4.5, largeText: false, uniform: false },
	{ required: 4.5, largeText: false, uniform: true },
	{ required: 3, largeText: true, uniform: false },
	{ required: 3, largeText: true, uniform: true },
];
const GRID_GUARDS = [
	{},
	{ assertable: false, reason: 'the screen colours could not be checked' },
	{ logotype: true },
];
const GRID_COVERAGE = [{}, { coverage: 0.28 }, { coverage: 0.005 }, { measuredCount: 3 }];
let gridCases = 0;
let overAsserted = [];
GRID_BRACKETS.forEach(bracket => {
	GRID_SHAPES.forEach(shape => {
		GRID_GUARDS.forEach(guards => {
			GRID_COVERAGE.forEach(coverage => {
				gridCases += 1;
				const built = record(Object.assign({}, bracket, shape, coverage), guards);
				const line = ScannerContrast.enhancedLine(built);
				const decidedTier = built.tier === 'pass' || built.tier === 'fail';
				if (line && !decidedTier) overAsserted.push(`${built.tier}: ${line}`);
				if ((line === meets7 || line === meetsLarge) && built.tier !== 'pass') overAsserted.push(`meets on a ${built.tier} tier`);
				if (!line && decidedTier && typeof built.required === 'number') {
					overAsserted.push(`no line on a decided ${built.tier} tier`);
				}
			});
		});
	});
});
check(`the AAA line never out-asserts the AA tier across ${gridCases} cases`,
	overAsserted.length === 0);
if (overAsserted.length) console.error(`  ${overAsserted.slice(0, 5).join('\n  ')}`);

// ---- elementLine: the per-element line in the elements disclosure ----

const elementRange = ScannerContrast.elementLine({ worst: 6.1, best: 12.4, required: 4.5, largeText: false });
check('a per-element bracket reads as a range',
	elementRange.includes('6.1:1') && elementRange.includes('12.4:1') && elementRange.includes('4.5:1'));
const elementUniform = ScannerContrast.elementLine({ worst: 2.9, best: 2.9, required: 4.5, largeText: false });
check('a per-element uniform measure reads as one number',
	(elementUniform.match(/2\.9:1/g) || []).length === 1 && elementUniform.includes('4.5:1'));
check('a legacy per-element entry with no best still reads',
	ScannerContrast.elementLine({ worst: 2.9, required: 4.5, largeText: false }) === elementUniform);
const elementUnmeasured = ScannerContrast.elementLine({ unmeasurable: true });
check('an unmeasurable element says so',
	elementUnmeasured !== '' && !/:1\b/.test(elementUnmeasured));

// ---- One element per range: no aggregate across elements ----

const twoElements = Object.assign({}, v2, {
	measuredCount: 2, occurrenceTotal: 2,
	elements: [
		{ target: '#a', worst: 2.1, best: 2.1, required: 4.5 },
		{ target: '#b', worst: 9.0, best: 15.0, required: 3, largeText: true },
		{ target: '#c', unmeasurable: true, reason: 'the page changed between captures' },
	],
});
const twoElementsHeadline = ScannerContrast.reviewLine(twoElements);
check('several measured elements name the count, never a range across them',
	/\b2\b/.test(twoElementsHeadline) && !/:1\b/.test(twoElementsHeadline));
const twoElementsStatus = ScannerContrast.measureStatusLine(twoElements);
check('the re-measure status line for several elements names the count too',
	/\b2\b/.test(twoElementsStatus) && !/:1\b/.test(twoElementsStatus));
const oneElementHeadline = ScannerContrast.reviewLine(Object.assign({}, v2, { elements: [{ worst: 6.1, best: 12.4, required: 4.5 }] }));
check('one measured element keeps its own range in the headline',
	oneElementHeadline.includes('6.1:1') && oneElementHeadline.includes('12.4:1'));

// ---- The worst background pixel travels with the measure ----

function solid(width, height, rgb) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < data.length; i += 4) { data[i] = rgb.r; data[i + 1] = rgb.g; data[i + 2] = rgb.b; data[i + 3] = 255; }
	return { data, width, height };
}
const hiddenTwoTone = solid(4, 1, { r: 255, g: 255, b: 255 });
hiddenTwoTone.data.set([200, 200, 200, 255], 8); // third pixel: a lighter grey under the text
const shownTwoTone = solid(4, 1, { r: 0, g: 0, b: 0 }); // every position painted by the text
const maskedTwoTone = ScannerContrast.maskContrast(shownTwoTone, hiddenTwoTone, { r: 120, g: 120, b: 120 });
check('the mask keeps the background pixel behind its worst ratio',
	!!maskedTwoTone.worstBg && maskedTwoTone.worstBg.r === 200 && maskedTwoTone.worst === ScannerContrast.contrastRatio({ r: 120, g: 120, b: 120 }, { r: 200, g: 200, b: 200 }));
const combinedWorst = ScannerContrast.combineWindows([
	{ worst: 5, best: 6, sampled: 1, considered: 1, uniform: true, bg: { r: 1, g: 1, b: 1 }, worstBg: { r: 1, g: 1, b: 1 } },
	{ worst: 3, best: 6, sampled: 1, considered: 1, uniform: false, bg: null, worstBg: { r: 9, g: 9, b: 9 } },
]);
check('combining windows keeps the worst window\u2019s background pixel', combinedWorst.worstBg && combinedWorst.worstBg.r === 9);

// ---- The advisory passing colour ----

const greySuggestion = ScannerContrast.suggestPassingColour('#999999', '#ffffff', 4.5, false);
check('a light grey on white is darkened to the nearest passing grey',
	!!greySuggestion && greySuggestion.ratio >= 4.5 && greySuggestion.ratio < 4.7 && /^#[0-7][0-9a-f]{5}$/.test(greySuggestion.hex));
const onDark = ScannerContrast.suggestPassingColour('#555555', '#000000', 4.5, false);
check('text on a dark background is lightened instead',
	!!onDark && onDark.ratio >= 4.5 && parseInt(onDark.hex.slice(1, 3), 16) > 0x55);
const margined = ScannerContrast.suggestPassingColour('#999999', '#ffffff', 4.5, true);
check('a non-uniform background asks the suggestion for the tier margin as well',
	!!margined && margined.ratio >= 4.5 + ScannerContrast.TIER_MARGIN);
check('an unreadable colour suggests nothing', ScannerContrast.suggestPassingColour('nope', '#ffffff', 4.5, false) === null);
check('a requirement nothing can reach suggests nothing',
	ScannerContrast.suggestPassingColour('#777777', '#777777', 21, false) === null);

const failing = { worst: 2.8, best: 2.8, required: 4.5, uniform: true, fg: '#999999', worstBg: '#ffffff' };
const suggestionText = ScannerContrast.suggestionLine(failing);
check('a failing element gets one advisory suggestion line naming both colours',
	!!greySuggestion && suggestionText.includes(greySuggestion.hex)
	&& suggestionText.includes(`${ScannerContrast.formatRatio(greySuggestion.ratio)}:1`)
	&& suggestionText.includes('#ffffff') && suggestionText.includes('#999999'));
check('a non-uniform background names the least-contrast pixel',
	ScannerContrast.suggestionLine(Object.assign({}, failing, { uniform: false, best: 4 })).includes('#ffffff'));
check('a passing element gets no suggestion',
	ScannerContrast.suggestionLine(Object.assign({}, failing, { worst: 5, best: 5 })) === '');
check('an element without recorded colours gets no suggestion',
	ScannerContrast.suggestionLine({ worst: 2.8, required: 4.5 }) === '');

if (failures) {
	console.error(`${failures} contrast smoke check(s) failed.`);
	process.exit(1);
}
console.log('All contrast smoke checks passed.');
process.exit(0);
