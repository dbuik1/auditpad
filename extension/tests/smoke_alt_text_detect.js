'use strict';

/* Smoke test for the alt-text pattern checks in
   extension/shared/check-detect.js (WCAG 1.1.1): the scanner-alt-text and
   scanner-complex-image-alt pseudo-rules.

   Whether an image has a text alternative is the engine's job. These rules
   read the wording and the markup around the image, so each one is pinned
   here twice: a fixture that must be flagged, and a near miss beside it that
   must not be. The near misses are the point — a pattern that catches
   "COVID-19" as a file name is worse than no pattern.

   Rendered size comes from a caller that can read layout; under jsdom it
   falls back to plain width and height attributes, which is what the
   fixtures use. One check hands a size reader in directly.

   Run with: node extension/tests/smoke_alt_text_detect.js */

const path = require('path');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

const ScannerCheckDetect = require(path.join(__dirname, '..', 'shared', 'check-detect.js'));
const ScannerWcag = require(path.join(__dirname, '..', 'shared', 'wcag.js'));
const ScannerNormalise = require(path.join(__dirname, '..', 'shared', 'normalise.js'));
const ScannerDescriptions = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const { RECOMMENDATIONS } = require(path.join(__dirname, '..', 'shared', 'recommendations.js'));
const { REVIEW_GUIDANCE } = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));

const { detectManualCheckRules, collectImageAltRecords, fileNameFromAddress, sizeBucketOf, ALT_LONG_CHARS } = ScannerCheckDetect;

let failures = 0;
function check(label, cond, detail) {
	if (cond) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n    ${detail}` : ''}`);
	failures++;
}

function docFor(html) {
	return new JSDOM(`<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>Fixture</title></head><body>${html}</body></html>`).window.document;
}

// The flag codes raised on the first image a fixture holds.
function codesFor(html, options) {
	const records = collectImageAltRecords(docFor(html), options);
	return records.length ? records[0].flags.map(flag => flag.code) : [];
}

function flagged(html, code, options) {
	return codesFor(html, options).indexOf(code) !== -1;
}

// One hit and one near miss per pattern. `clean` asserts no flag at all, so a
// near miss cannot pass by tripping a different pattern instead.
function pair(code, label, hit, miss) {
	check(`${label} is flagged`, flagged(hit, code), `${hit} -> ${codesFor(hit).join(', ') || 'nothing'}`);
	check(`${label}: the near miss is left alone`, codesFor(miss).length === 0, `${miss} -> ${codesFor(miss).join(', ')}`);
}

// ---- alt text that is a file name ------------------------------------------

pair('file-name-alt', 'alt text ending in an image extension',
	'<img src="/a.jpg" alt="centre-view.jpg">',
	'<img src="/a.jpg" alt="Download the prospectus as a PDF or a PNG">');
pair('file-name-alt', 'a camera file name',
	'<img src="/a.jpg" alt="IMG_1234">',
	'<img src="/a.jpg" alt="IMG scholarship winners 2024">');
pair('file-name-alt', 'a second camera pattern',
	'<img src="/a.jpg" alt="DSC0001">',
	'<img src="/a.jpg" alt="Visitors in the library">');
pair('file-name-alt', 'a hash-like run of letters and digits',
	'<img src="/a.jpg" alt="3f9a7c21b04e88d1">',
	'<img src="/a.jpg" alt="Internationalisation">');
pair('file-name-alt', 'words joined by underscores',
	'<img src="/a.jpg" alt="centre_map_final">',
	'<img src="/a.jpg" alt="Self-service kiosk">');
pair('file-name-alt', 'words and a number joined by hyphens',
	'<img src="/a.jpg" alt="hero-banner-2">',
	'<img src="/a.jpg" alt="COVID-19">');
check('a hyphenated phrase with no digit is not a file name',
	codesFor('<img src="/a.jpg" alt="mother-in-law">').length === 0);

// ---- alt text that opens with redundant words -------------------------------

pair('redundant-opening', 'alt text opening with "image of"',
	'<img src="/a.jpg" alt="Image of the main library entrance">',
	'<img src="/a.jpg" alt="Image editing suite in the media lab">');
pair('redundant-opening', 'alt text opening with "a photo of"',
	'<img src="/a.jpg" alt="A photo of two visitors talking">',
	'<img src="/a.jpg" alt="Photographer adjusting a tripod">');
pair('redundant-opening', 'alt text opening with "graphic of"',
	'<img src="/a.jpg" alt="Graphic of the registration steps">',
	'<img src="/a.jpg" alt="Picture frames on a gallery wall">');

// ---- placeholder alt text ---------------------------------------------------

pair('placeholder-alt', 'a placeholder word',
	'<img src="/a.jpg" alt="image">',
	'<img src="/a.jpg" alt="Image gallery of the fair day">');
pair('placeholder-alt', '"icon" alone',
	'<img src="/a.jpg" alt="Icon">',
	'<img src="/a.jpg" alt="Warning">');
pair('placeholder-alt', '"untitled"',
	'<img src="/a.jpg" alt="Untitled.">',
	'<img src="/a.jpg" alt="Untitled painting by a local artist">');
pair('placeholder-alt', 'a single character',
	'<img src="/a.jpg" alt="x">',
	'<img src="/a.jpg" alt="OK">');
check('alt text of only spaces is flagged as blank',
	flagged('<img src="/a.jpg" alt="   ">', 'blank-alt'));
check('alt text of only punctuation is flagged as blank',
	flagged('<img src="/a.jpg" alt="...">', 'blank-alt'));
check('a truly empty alt is not a blank-alt flag',
	codesFor('<img src="/a.jpg" alt="">').length === 0);

// ---- alt text that repeats the caption or the text beside it -----------------

pair('repeats-caption', 'alt text identical to the figcaption',
	'<figure><img src="/a.jpg" alt="The River Leith at dusk."><figcaption>the river  Leith at dusk</figcaption></figure>',
	'<figure><img src="/a.jpg" alt="The river at dusk"><figcaption>The River Leith at dusk, looking east from the footbridge</figcaption></figure>');
pair('repeats-adjacent-text', 'alt text identical to the next sibling text',
	'<div><img src="/a.jpg" alt="Fair day 2024"><p>Fair Day 2024</p></div>',
	'<div><img src="/a.jpg" alt="Visitors arriving at the fair day"><p>Fair Day 2024</p></div>');
check('alt text identical to the text after its wrapper is flagged',
	flagged('<div><span class="thumb"><img src="/a.jpg" alt="Annual report"></span><h3>Annual report</h3></div>', 'repeats-adjacent-text'));
check('a repeat inside a link is left to the engine’s own rule',
	!flagged('<a href="/report"><img src="/a.jpg" alt="Annual report">Annual report</a>', 'repeats-adjacent-text'));

// ---- a linked image that is the link's only content ---------------------------

pair('linked-image-empty-alt', 'an empty alt on the only content of a link',
	'<a href="/home"><img src="/a.png" alt=""></a>',
	'<a href="/home"><img src="/a.png" alt="">Home</a>');
check('an empty alt is left alone where the link carries its own label',
	codesFor('<a href="/home" aria-label="Home"><img src="/a.png" alt=""></a>').length === 0);
check('an empty alt is left alone where another image names the link',
	(() => {
		const records = collectImageAltRecords(docFor('<a href="/home"><img src="/a.png" alt=""><img src="/b.png" alt="Home"></a>'));
		return records.length === 2 && records.every(record => record.flags.length === 0);
	})());
pair('linked-image-describes-picture', 'a linked image whose alt describes the picture',
	'<a href="/"><img src="/a.png" alt="Example Organisation logo"></a>',
	'<a href="/"><img src="/a.png" alt="Example Organisation home"></a>');
check('the same wording outside a link is left alone',
	codesFor('<p>Our partner</p><img src="/a.png" alt="Example Organisation logo"><p>More text</p>').length === 0);
check('the same wording beside link text is left alone',
	codesFor('<a href="/"><img src="/a.png" alt="Example Organisation logo"> Home</a>').length === 0);

// ---- very long alt text -------------------------------------------------------

const AT_LIMIT = 'Visitors '.repeat(40).trim().slice(0, ALT_LONG_CHARS);
const OVER_LIMIT = `${AT_LIMIT}s`;
check('the fixture strings sit on and over the limit',
	AT_LIMIT.length === ALT_LONG_CHARS && OVER_LIMIT.length === ALT_LONG_CHARS + 1);
pair('very-long-alt', `alt text over ${ALT_LONG_CHARS} characters`,
	`<img src="/a.jpg" alt="${OVER_LIMIT}">`,
	`<img src="/a.jpg" alt="${AT_LIMIT}">`);

// ---- a complex image with short alt and no long description --------------------

pair('complex-image-short-alt', 'a chart with a short alt and nothing describing it',
	'<p>Results</p><img src="/a.png" alt="Bar chart of applications by year" width="600" height="400"><p>Next section</p>',
	'<p>Results</p><img src="/a.png" alt="Bar chart of applications by year" width="600" height="400" aria-describedby="d"><p id="d">Applications rose each year from 2020 to 2024.</p>');
check('a chart followed by a data table is left alone',
	codesFor('<img src="/a.png" alt="Bar chart of applications by year"><table><tr><th>Year</th><td>2024</td></tr></table>').length === 0);
check('a chart with a description link in its figure is left alone',
	codesFor('<figure><img src="/a.png" alt="Bar chart of applications by year"><figcaption>Figure 1. <a href="/fig1">Text description of figure 1</a></figcaption></figure>').length === 0);
check('a chart named only by its file name is read as complex',
	flagged('<p>x</p><img src="/img/attendance-chart-2024.png" alt="Attendance by team"><p>y</p>', 'complex-image-short-alt'));
check('"bitmap" and "sitemap" do not read as a map',
	codesFor('<p>x</p><img src="/img/bitmap.png" alt="Decorative border pattern"><p>y</p>').length === 0
	&& codesFor('<p>x</p><img src="/a.png" alt="Site map"><p>y</p>').length === 0);
check('"photograph" does not read as a graph',
	codesFor('<p>x</p><img src="/a.png" alt="Photography society stall"><p>y</p>').length === 0);
check('an icon-sized map image is left alone',
	codesFor('<p>x</p><img src="/a.png" alt="Map" width="24" height="24"><p>y</p>').length === 0);
check('a linked map image is left alone, because its alt is the link’s name',
	!flagged('<a href="/map"><img src="/a.png" alt="Centre map"></a>', 'complex-image-short-alt'));

// ---- a decorative-looking image carrying alt text -------------------------------

pair('tiny-image-with-alt', 'a one-pixel image with alt text',
	'<img src="/a.gif" alt="Divider between sections" width="1" height="1">',
	'<img src="/a.gif" alt="Warning" width="16" height="16">');
check('a tiny image with an empty alt is left alone',
	codesFor('<img src="/a.gif" alt="" width="1" height="1">').length === 0);
check('a rendered size handed in by the caller wins over the attributes',
	flagged('<img src="/a.gif" alt="Divider between sections" width="300" height="200">', 'tiny-image-with-alt',
		{ sizeOf: () => ({ width: 2, height: 300 }) }));
check('an unmeasured image falls back to its attributes',
	flagged('<img src="/a.gif" alt="Divider between sections" width="1" height="1">', 'tiny-image-with-alt',
		{ sizeOf: () => ({ width: 0, height: 0 }) }));
check('a percentage width is not read as pixels',
	codesFor('<img src="/a.gif" alt="Divider between sections" width="2%" height="2%">').length === 0);
pair('spacer-image-with-alt', 'a spacer file with alt text',
	'<img src="/img/spacer.gif" alt="Gap before the footer">',
	'<img src="/img/spacecraft.gif" alt="Gap before the footer">');
pair('presentational-with-alt', 'role="presentation" with alt text',
	'<img src="/a.jpg" role="presentation" alt="Visitors in the library">',
	'<img src="/a.jpg" role="presentation" alt="">');

// ---- the reverse: a large captioned image with an empty alt ----------------------

pair('captioned-figure-empty-alt', 'a large image with an empty alt inside a captioned figure',
	'<figure><img src="/a.jpg" alt="" width="640" height="360"><figcaption>The new library atrium</figcaption></figure>',
	'<figure><img src="/a.jpg" alt="" width="40" height="40"><figcaption>The new library atrium</figcaption></figure>');
check('a large empty-alt image with no caption is left alone',
	codesFor('<figure><img src="/a.jpg" alt="" width="640" height="360"></figure>').length === 0);
check('an empty-alt image of unknown size is left alone',
	codesFor('<figure><img src="/a.jpg" alt=""><figcaption>The new library atrium</figcaption></figure>').length === 0);

// ---- which elements are read ------------------------------------------------------

check('role="img" is read through its aria-label',
	flagged('<span role="img" aria-label="image"></span>', 'placeholder-alt'));
check('an svg is read through its title',
	flagged('<svg><title>icon</title><path d="M0 0"/></svg>', 'placeholder-alt'));
check('an input of type image is read through its alt',
	flagged('<form><input type="image" src="/go.png" alt="IMG_0042"></form>', 'file-name-alt'));
check('an area is read through its alt',
	flagged('<map name="m"><area href="/north" alt="picture"></map>', 'placeholder-alt'));
check('an image with no alt attribute is left to the engine',
	collectImageAltRecords(docFor('<img src="/IMG_1234.jpg">')).length === 0);
check('an svg with no name is not read',
	collectImageAltRecords(docFor('<svg><path d="M0 0"/></svg>')).length === 0);
check('an aria-hidden image is not read',
	collectImageAltRecords(docFor('<span aria-hidden="true"><img src="/a.jpg" alt="image"></span>')).length === 0);
check('the Scanner’s own surfaces are not read',
	collectImageAltRecords(docFor('<div id="__a11y-scanner-card"><img src="/a.jpg" alt="image"></div>')).length === 0);
check('aria-label is read before alt',
	flagged('<img src="/a.jpg" alt="Visitors in the library" aria-label="photo">', 'placeholder-alt'));

// ---- the helpers the AI context check shares ----------------------------------------

check('a file name carries no scheme, host, folder, query or fragment',
	fileNameFromAddress('https://cdn.example.test/assets/2024/hero%20banner.jpg?v=3&token=abc#top') === 'hero banner.jpg');
check('a protocol-relative address gives the name alone',
	fileNameFromAddress('//cdn.example.test/a/b/logo.svg') === 'logo.svg');
check('a bare site address has no file name',
	fileNameFromAddress('https://www.example.test') === '' && fileNameFromAddress('https://www.example.test/') === '');
check('an inline data address has no file name',
	fileNameFromAddress('data:image/png;base64,AAAA') === '');
check('the size buckets split spacers, icons and content images',
	sizeBucketOf({ width: 1, height: 1 }) === 'tiny'
	&& sizeBucketOf({ width: 400, height: 2 }) === 'tiny'
	&& sizeBucketOf({ width: 24, height: 24 }) === 'small'
	&& sizeBucketOf({ width: 120, height: 80 }) === 'medium'
	&& sizeBucketOf({ width: 640, height: 360 }) === 'large'
	&& sizeBucketOf(null) === 'unknown');

// ---- the two rules, in the shape the needs-review pipeline reads ---------------------

const fixture = docFor(`
	<img id="file" src="/a.jpg" alt="IMG_1234">
	<p>Results</p>
	<img id="chart" src="/chart.png" alt="Bar chart" width="600" height="400">
	<p>Next section</p>
	<a href="/home"><img id="linked" src="/home.png" alt=""></a>
	<img id="fine" src="/b.jpg" alt="Two visitors reading on the library steps">
`);
const rules = detectManualCheckRules(fixture);
const altRule = rules.find(rule => rule.id === 'scanner-alt-text');
const complexRule = rules.find(rule => rule.id === 'scanner-complex-image-alt');

check('the text-alternative rule carries the flagged images and not the sound one',
	!!altRule && altRule.nodes.length === 2
	&& altRule.nodes.some(node => node.target[0] === '#file')
	&& altRule.nodes.some(node => node.target[0] === '#linked')
	&& !altRule.nodes.some(node => node.target[0] === '#fine'),
	JSON.stringify(altRule && altRule.nodes.map(node => node.target)));
check('the chart rule carries the chart alone',
	!!complexRule && complexRule.nodes.length === 1 && complexRule.nodes[0].target[0] === '#chart');
check('each flag carries a short plain reason quoting the alt text',
	(() => {
		const records = ScannerCheckDetect.collectImageAltRecords(fixture);
		const codesOf = id => records.find(record => record.el.id === id).flags.map(item => item.code);
		const summaryOf = id => altRule.nodes.find(node => node.target[0] === `#${id}`).failureSummary;
		return codesOf('file').includes('file-name-alt') && summaryOf('file').includes('IMG_1234')
			&& codesOf('linked').includes('linked-image-empty-alt') && summaryOf('linked').trim().length > 0;
	})());
check('an image tripping two patterns is one node carrying both reasons',
	(() => {
		const doc = docFor('<a href="/"><img src="/a.png" alt="Image of the Example Organisation logo"></a>');
		const rule = detectManualCheckRules(doc).find(entry => entry.id === 'scanner-alt-text');
		const record = ScannerCheckDetect.collectImageAltRecords(doc)[0];
		const codes = record ? record.flags.map(item => item.code) : [];
		return !!rule && rule.nodes.length === 1
			&& codes.includes('redundant-opening') && codes.includes('linked-image-describes-picture')
			&& record.flags.every(item => rule.nodes[0].failureSummary.includes(item.note));
	})());
check('a page of sound images raises neither rule',
	detectManualCheckRules(docFor('<img src="/b.jpg" alt="Two visitors reading on the library steps"><img src="/c.png" alt="">')).length === 0);
check('both rules have the axe-rule shape the normaliser reads',
	[altRule, complexRule].every(rule => typeof rule.help === 'string' && typeof rule.helpUrl === 'string'
		&& rule.impact === null && rule.nodes.every(node => node.target.length === 1 && typeof node.html === 'string')));
check('the "wcag111" tag parses to WCAG 1.1.1', ScannerWcag.criterionCodeFromTag('wcag111') === '1.1.1');

[altRule, complexRule].forEach(rule => {
	check(`${rule.id} help is a single sentence`, !/[.!?]\s/.test(rule.help.trim()));
	check(`${rule.id} help stays under 25 words`, rule.help.trim().split(/\s+/).length < 25);
	check(`${rule.id} help states the problem, not the requirement or the action`,
		!/\bWCAG\b|\brequires\b|\bexpects\b|\bCheck by hand\b/.test(rule.help));
	check(`${rule.id} help carries a consequence clause firstClause can cut`,
		ScannerDescriptions.firstClause(rule.help) !== rule.help);
});

const flood = docFor(Array.from({ length: 30 }, (_, i) => `<img src="/a.jpg" alt="IMG_${1000 + i}">`).join(''));
const floodRule = detectManualCheckRules(flood).find(rule => rule.id === 'scanner-alt-text');
check('evidence nodes stop at the cap and the help says so',
	floodRule.nodes.length === ScannerCheckDetect.NODE_CAP && floodRule.help.includes(String(ScannerCheckDetect.NODE_CAP)));

// ---- through the normaliser and into an export -----------------------------------------

const context = {
	pageUrl: 'https://www.example.test/services',
	pageTitle: 'Services',
	browser: { name: 'Google Chrome', version: '138' },
	descriptions: ScannerDescriptions.DESCRIPTIONS,
	recommendations: RECOMMENDATIONS,
	reviewGuidance: REVIEW_GUIDANCE,
	reviewRuleIds: [],
	capturedAt: '2026-10-06T09:00:00.000Z',
};
const { findings, needsReview } = ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: rules }, context);
const altReview = needsReview.find(item => item.ruleId === 'scanner-alt-text');
const complexReview = needsReview.find(item => item.ruleId === 'scanner-complex-image-alt');

check('the rules arrive as review items, never as findings',
	findings.length === 0 && needsReview.length === 2 && needsReview.every(item => item.status === 'needsReview' && item.resolution === null));
check('both map to WCAG 1.1.1',
	[altReview, complexReview].every(item => item.wcagCriteria.some(criterion => criterion.wcag === '1.1.1')));
check('the text-alternative rule points at the text-alternative check',
	altReview.checkGuidance === REVIEW_GUIDANCE['scanner-alt-text'].check
	&& JSON.stringify(altReview.workbenchQuestions) === JSON.stringify(['q-p1-alttext-exists']));
check('the chart rule points at the full-text-equivalent check',
	JSON.stringify(complexReview.workbenchQuestions) === JSON.stringify(['q-p1-alttext-infographic']));

const session = {
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	samplePlan: [],
	pages: { 'https://www.example.test/services': { url: 'https://www.example.test/services', title: 'Services', scannedAt: '2026-10-06T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
	findings: needsReview,
	guided: null,
};
const exported = ScannerExport.buildScannerExport(session, { exportedAt: '2026-10-06T10:00:00.000Z' });
check('unresolved review items export no finding', exported.findings.length === 0);
check('they export as manual-check pointers to the two image checks',
	exported.manualChecks.some(pointer => pointer.questions.indexOf('q-p1-alttext-exists') !== -1)
	&& exported.manualChecks.some(pointer => pointer.questions.indexOf('q-p1-alttext-infographic') !== -1),
	JSON.stringify(exported.manualChecks.map(pointer => pointer.questions)));

// ---- resilience ----------------------------------------------------------------------

check('a document with no images returns no records', collectImageAltRecords(docFor('<h1>About us</h1>')).length === 0);
check('a missing document returns an empty list', Array.isArray(collectImageAltRecords(null)) && collectImageAltRecords(null).length === 0);
check('a size reader that throws does not stop detection',
	flagged('<img src="/a.jpg" alt="IMG_1234">', 'file-name-alt', { sizeOf: () => { throw new Error('layout unavailable'); } }));

if (failures) {
	console.error(`FAILED (${failures})`);
	process.exit(1);
}
console.log('All alt-text detection smoke checks passed.');
process.exit(0);
