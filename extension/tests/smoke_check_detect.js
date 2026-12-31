'use strict';

/* Smoke test for extension/shared/check-detect.js: the cheap detectors —
   generic link text, CAPTCHA detection, paste-blocking detection,
   placeholder contrast.
   Run with: node extension/tests/smoke_check_detect.js
   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke test convention and extension/tests/smoke_element_detect.js's/
   smoke_authoring_detect.js's inline-HTML-fixture style. */

const path = require('path');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

const { NODE_CAP, detectManualCheckRules } = require(path.join(__dirname, '..', 'shared', 'check-detect.js'));
const ScannerWcag = require(path.join(__dirname, '..', 'shared', 'wcag.js'));
const ScannerNormalise = require(path.join(__dirname, '..', 'shared', 'normalise.js'));
const ScannerDescriptions = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const { DESCRIPTIONS } = ScannerDescriptions;
const { RECOMMENDATIONS } = require(path.join(__dirname, '..', 'shared', 'recommendations.js'));
const { REVIEW_GUIDANCE } = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

function docFor(html) {
	return new JSDOM(`<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>Fixture</title></head><body>${html}</body></html>`).window.document;
}

function ruleFrom(doc, id) {
	return detectManualCheckRules(doc).find(r => r.id === id) || null;
}

// The summary a lone generic-phrase link gets, to tell the signals apart.
const GENERIC_SUMMARY = ruleFrom(docFor('<a href="/page">Click here</a>'), 'scanner-generic-links').nodes[0].failureSummary;

// -- tag choice sanity: confirm the tags check-detect.js uses are the ones
//    shared/wcag.js actually parses into the intended criteria -------------

check('the generic-links tag "wcag244" parses to WCAG 2.4.4 (matching shared/wcag.js)',
	ScannerWcag.criterionCodeFromTag('wcag244') === '2.4.4');
check('the captcha/paste-blocking tag "wcag338" parses to WCAG 3.3.8 (matching shared/wcag.js)',
	ScannerWcag.criterionCodeFromTag('wcag338') === '3.3.8');
check('the level/version tags ("wcag2a", "wcag22aa") are ignored by the numeric-criterion parser (cosmetic only)',
	ScannerWcag.criterionCodeFromTag('wcag2a') === null && ScannerWcag.criterionCodeFromTag('wcag22aa') === null);

// ---- scanner-generic-links: signals -----------------------------------

check('a generic phrase link ("Click here") is flagged',
	(() => {
		const rule = ruleFrom(docFor('<a href="/page">Click here</a>'), 'scanner-generic-links');
		return !!rule && rule.nodes.length === 1 && rule.nodes[0].failureSummary.includes('Click here');
	})());

check('link text that is a raw URL is flagged',
	(() => {
		const rule = ruleFrom(docFor('<a href="/page">https://example.com/some/long/path</a>'), 'scanner-generic-links');
		return !!rule && rule.nodes.length === 1 && !!rule.nodes[0].failureSummary && rule.nodes[0].failureSummary !== GENERIC_SUMMARY;
	})());

check('two links sharing text but pointing at different hrefs are both flagged',
	(() => {
		const doc = docFor('<a href="/products/apples">Overview</a><a href="/products/pears">Overview</a>');
		const rule = ruleFrom(doc, 'scanner-generic-links');
		return !!rule && rule.nodes.length === 2 && rule.nodes.every(n => n.failureSummary.includes('Overview') && /\b1\b/.test(n.failureSummary));
	})());

// ---- scanner-generic-links: negatives -----------------------------------

check('a meaningful, distinct link is not flagged',
	!ruleFrom(docFor('<a href="/library">Central Library opening hours</a>'), 'scanner-generic-links'));

check('two links with identical text pointing at the SAME href are not flagged (not "different hrefs")',
	!ruleFrom(docFor('<a href="/contact">Contact us</a><a href="/contact">Contact us</a>'), 'scanner-generic-links'));

check('an aria-hidden generic-text link is excluded',
	!ruleFrom(docFor('<a href="/page" aria-hidden="true">Click here</a>'), 'scanner-generic-links'));

check('an anchor already flagged by the generic-phrase signal is not double-counted by the duplicate-text signal',
	(() => {
		// Two identically-worded generic-phrase links pointing at different
		// hrefs would also satisfy the duplicate-text-different-href signal,
		// but each anchor may only ever get one node.
		const doc = docFor('<a href="/a">Click here</a><a href="/b">Click here</a>');
		const rule = ruleFrom(doc, 'scanner-generic-links');
		return !!rule && rule.nodes.length === 2 && rule.nodes.every(n => n.failureSummary === GENERIC_SUMMARY);
	})());

// ---- scanner-captcha ----

check('a reCAPTCHA iframe is detected',
	!!ruleFrom(docFor('<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>'), 'scanner-captcha'));

check('a data-sitekey element is detected',
	!!ruleFrom(docFor('<div data-sitekey="abc123"></div>'), 'scanner-captcha'));

check('a class name mentioning "captcha" is detected',
	!!ruleFrom(docFor('<div class="g-captcha-container"></div>'), 'scanner-captcha'));

check('an unrelated iframe is not detected as a CAPTCHA',
	!ruleFrom(docFor('<iframe src="https://www.youtube.com/embed/xyz"></iframe>'), 'scanner-captcha'));

// ---- scanner-paste-blocking ----

check('an input with onpaste="return false" is detected',
	!!ruleFrom(docFor('<input type="password" onpaste="return false;">'), 'scanner-paste-blocking'));

check('a textarea with an onpaste calling preventDefault is detected',
	!!ruleFrom(docFor('<textarea onpaste="event.preventDefault();"></textarea>'), 'scanner-paste-blocking'));

check('a plain input with no onpaste attribute is not flagged',
	!ruleFrom(docFor('<input type="password">'), 'scanner-paste-blocking'));

// ---- scanner-placeholder-contrast ----

const BODY_PAINT = { ratio: 1.92, fontSizePx: 16, fontWeight: 400 };
function placeholderRule(html, paint) {
	const options = paint === undefined ? undefined : { placeholderPaintOf: () => paint };
	return detectManualCheckRules(docFor(html), options).find(r => r.id === 'scanner-placeholder-contrast') || null;
}
const EMAIL_FIELD = '<input type="email" placeholder="Email address">';

check('a placeholder below 4.5:1 is flagged with its ratio and the ratio it needs',
	(() => {
		const rule = placeholderRule(EMAIL_FIELD, BODY_PAINT);
		return !!rule && rule.nodes.length === 1
			&& rule.nodes[0].failureSummary.includes('1.92:1') && rule.nodes[0].failureSummary.includes('4.5:1');
	})());

check('a ratio just under the threshold is flagged and never shown rounded up to a pass',
	(() => {
		const rule = placeholderRule(EMAIL_FIELD, { ...BODY_PAINT, ratio: 4.499 });
		return !!rule && rule.nodes[0].failureSummary.includes('4.49:1');
	})());

check('a placeholder at exactly 4.5:1 is not flagged',
	!placeholderRule(EMAIL_FIELD, { ...BODY_PAINT, ratio: 4.5 }));

check('large placeholder text (24 px, or 19 px bold) needs 3:1, and 19 px regular text still needs 4.5:1',
	!placeholderRule(EMAIL_FIELD, { ratio: 3.2, fontSizePx: 24, fontWeight: 400 })
	&& !placeholderRule(EMAIL_FIELD, { ratio: 3.2, fontSizePx: 19, fontWeight: 700 })
	&& !!placeholderRule(EMAIL_FIELD, { ratio: 3.2, fontSizePx: 19, fontWeight: 400 })
	&& !!placeholderRule(EMAIL_FIELD, { ratio: 2.9, fontSizePx: 24, fontWeight: 400 }));

check('a textarea placeholder is flagged too',
	!!placeholderRule('<textarea placeholder="Your message"></textarea>', BODY_PAINT));

check('a placeholder nobody can see is not flagged: a filled field, or a type that has none',
	!placeholderRule('<input type="text" value="Sam" placeholder="Name">', BODY_PAINT)
	&& !placeholderRule('<input type="checkbox" placeholder="Name">', BODY_PAINT));

check('a disabled field is exempt, by its own attribute, its fieldset or aria-disabled',
	!placeholderRule('<input disabled placeholder="Name">', BODY_PAINT)
	&& !placeholderRule('<fieldset disabled><input placeholder="Name"></fieldset>', BODY_PAINT)
	&& !placeholderRule('<input aria-disabled="true" placeholder="Name">', BODY_PAINT));

check('a placeholder whose colours could not be read is left out rather than guessed at',
	!placeholderRule(EMAIL_FIELD, null) && !placeholderRule(EMAIL_FIELD, undefined));

check('placeholder contrast maps to 1.4.3 and asks the same guided question as the engine\'s contrast rule',
	placeholderRule(EMAIL_FIELD, BODY_PAINT).tags.some(tag => ScannerWcag.criterionCodeFromTag(tag) === '1.4.3')
	&& JSON.stringify(REVIEW_GUIDANCE['scanner-placeholder-contrast'].questions) === JSON.stringify(REVIEW_GUIDANCE['color-contrast'].questions));

// ---- node cap ----

check(`more than ${NODE_CAP} matches are capped at ${NODE_CAP} nodes, with the loss documented in the help text`,
	(() => {
		const links = Array.from({ length: NODE_CAP + 5 }, (_, i) => `<a href="/page${i}">Click here</a>`).join('');
		const rule = ruleFrom(docFor(links), 'scanner-generic-links');
		const uncapped = ruleFrom(docFor('<a href="/x">Click here</a>'), 'scanner-generic-links').help;
		return !!rule && rule.nodes.length === NODE_CAP && rule.help !== uncapped && new RegExp(`\\b${NODE_CAP}\\b`).test(rule.help);
	})());
check(`exactly ${NODE_CAP} matches (no more than the cap) do not get the "shown" note`,
	(() => {
		const links = Array.from({ length: NODE_CAP }, (_, i) => `<a href="/page${i}">Click here</a>`).join('');
		const rule = ruleFrom(docFor(links), 'scanner-generic-links');
		return !!rule && rule.nodes.length === NODE_CAP && !/shown/.test(rule.help);
	})());

// ---- rule shape: axe-rule-compatible (only what normalise.js reads) -------

check('every returned rule has the axe-rule shape normalise.js reads',
	(() => {
		const rules = detectManualCheckRules(docFor('<a href="/x">Click here</a><div data-sitekey="k"></div><input onpaste="return false;">'));
		return rules.length === 3 && rules.every(r =>
			typeof r.id === 'string'
			&& Array.isArray(r.tags)
			&& typeof r.help === 'string'
			&& typeof r.helpUrl === 'string'
			&& r.impact === null
			&& Array.isArray(r.nodes)
			&& r.nodes.length > 0
			&& r.nodes.every(n => Array.isArray(n.target) && n.target.length === 1 && typeof n.target[0] === 'string'
				&& typeof n.html === 'string' && typeof n.failureSummary === 'string'));
	})());

check('a rule is only ever included when it has at least one node',
	detectManualCheckRules(docFor('<h1>About us</h1><p>Plain content, no links, no CAPTCHA, no forms.</p>')).length === 0);

// ---- help copy: the description, not the requirement ----------------------
// Each pseudo-rule's help becomes the finding description, so it states the
// observed problem in one short sentence with the ScannerDescriptions
// consequence clause. The requirement and the checking action are stated
// once, in shared/review-guidance.js.

const helpTexts = detectManualCheckRules(docFor('<a href="/x">Click here</a><div data-sitekey="k"></div><input onpaste="return false;">'))
	.map(rule => [rule.id, rule.help]);

helpTexts.forEach(([id, help]) => {
	check(`${id} help is a single sentence`, !/[.!?]\s/.test(help.trim()));
	check(`${id} help stays under 25 words`, help.trim().split(/\s+/).length < 25);
	check(`${id} help states the problem, not the requirement or the action`,
		!/\bWCAG\b|\brequires\b|\bexpects\b|\bCheck by hand\b/.test(help));
	check(`${id} help carries a consequence clause firstClause can cut`,
		ScannerDescriptions.firstClause(help) !== help);
});

check('the CAPTCHA requirement and action live once, in the review guidance',
	/WCAG 3\.3\.8/.test(REVIEW_GUIDANCE['scanner-captcha'].check));

// ---- flows through ScannerNormalise.normaliseAxeResults as needsReview ----

const context = {
	pageUrl: 'https://www.example.org/library',
	pageTitle: 'Library',
	browser: { name: 'Google Chrome', version: '138' },
	descriptions: DESCRIPTIONS,
	recommendations: RECOMMENDATIONS,
	reviewGuidance: REVIEW_GUIDANCE,
};

const fixtureDoc = docFor(`
	<a href="/page">Click here</a>
	<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>
	<input type="password" onpaste="return false;">
`);
const pseudoRules = detectManualCheckRules(fixtureDoc);
const { needsReview } = ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: pseudoRules }, context);

check('every pseudo-rule becomes a needsReview finding', needsReview.length === 3 && needsReview.every(f => f.status === 'needsReview'));
check('advisory is false for every pseudo-rule finding (each maps a real WCAG criterion)', needsReview.every(f => f.advisory === false));
check('needs-review pseudo-rule findings start unresolved', needsReview.every(f => f.resolution === null));

const genericLinksFinding = needsReview.find(f => f.ruleId === 'scanner-generic-links');
check('scanner-generic-links maps to WCAG 2.4.4', !!genericLinksFinding && genericLinksFinding.wcagCriteria.some(c => c.wcag === '2.4.4'));
check('scanner-generic-links carries review guidance and mapped question from shared/review-guidance.js',
	!!genericLinksFinding
	&& genericLinksFinding.checkGuidance === REVIEW_GUIDANCE['scanner-generic-links'].check
	&& JSON.stringify(genericLinksFinding.workbenchQuestions) === JSON.stringify(['q-p1-links-meaningful']));

const captchaFinding = needsReview.find(f => f.ruleId === 'scanner-captcha');
check('scanner-captcha maps to WCAG 3.3.8', !!captchaFinding && captchaFinding.wcagCriteria.some(c => c.wcag === '3.3.8'));
check('scanner-captcha maps to the accessible-authentication checklist question',
	!!captchaFinding && JSON.stringify(captchaFinding.workbenchQuestions) === JSON.stringify(['q-p2-auth']));

const pasteBlockingFinding = needsReview.find(f => f.ruleId === 'scanner-paste-blocking');
check('scanner-paste-blocking maps to WCAG 3.3.8', !!pasteBlockingFinding && pasteBlockingFinding.wcagCriteria.some(c => c.wcag === '3.3.8'));
check('scanner-paste-blocking maps to the accessible-authentication checklist question',
	!!pasteBlockingFinding && JSON.stringify(pasteBlockingFinding.workbenchQuestions) === JSON.stringify(['q-p2-auth']));

// ---- resilience ----

check('a document with no matches returns an empty array', detectManualCheckRules(docFor('<h1>About us</h1><p>Plain content.</p>')).length === 0);
check('an empty document still returns an array', Array.isArray(detectManualCheckRules(docFor(''))));

if (failures) {
	console.error(`FAILED (${failures})`);
	process.exit(1);
}
console.log('All check-detect smoke checks passed.');
process.exit(0);
