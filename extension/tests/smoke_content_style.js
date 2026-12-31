'use strict';

/* Smoke test for extension/shared/content-style.js (advisory content-style
   detection — pass A).
   Run with: node extension/tests/smoke_content_style.js
   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. Drives ScannerContentStyle
   directly: the caps-run finder, the pure per-element classifier with
   every negative guard, the fixture-document walk (jsdom has no cascade,
   so all styles are inline, and the window is a plain stub delegating
   getComputedStyle to the jsdom window — the smoke_reflow_scan.js
   approach to jsdom limits), the pseudo-rule builder with its tags-[]
   advisory mechanism, and the review-guidance entries with their
   question-bank resolution (including sub-questions). */

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

const path = require('path');
const ScannerContentStyle = require(path.join(__dirname, '..', 'shared', 'content-style.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- constants ------------------------------------------------------------

const EXPECTED_RULE_IDS = [
	'scanner-italic-text',
	'scanner-continuous-capitals',
	'scanner-underlined-text',
	'scanner-small-text',
	'scanner-links-not-underlined',
];

check('RULE_IDS lists the five advisory rules in order',
	JSON.stringify(ScannerContentStyle.RULE_IDS) === JSON.stringify(EXPECTED_RULE_IDS));

// ---- capsRunsIn -----------------------------------------------------------

const { capsRunsIn } = ScannerContentStyle;

check('a four-word caps run is found',
	(() => {
		const runs = capsRunsIn('GET YOUR TICKETS TODAY before the event');
		return runs.length === 1 && runs[0].join(' ') === 'GET YOUR TICKETS TODAY';
	})());
check('a single acronym like NASA never flags',
	capsRunsIn('The NASA launch was covered live').length === 0);
check('a two-word pair like BBC NEWS never flags',
	capsRunsIn('BBC NEWS reported on the story').length === 0);
check('punctuation around words does not break a run',
	(() => {
		const runs = capsRunsIn('READ THIS NOW. Then relax');
		return runs.length === 1 && runs[0].join(' ') === 'READ THIS NOW';
	})());
check('words with digits count when they carry two letters',
	(() => {
		const runs = capsRunsIn('WCAG22 AA RULES apply here');
		return runs.length === 1 && runs[0].join(' ') === 'WCAG22 AA RULES';
	})());
check('a single-letter word breaks a run',
	capsRunsIn('GO A LONG WAY').length === 0);
check('a lower-case word breaks a run into short discarded halves',
	capsRunsIn('TWO CAPS then TWO MORE').length === 0);
check('two runs in one text are both returned',
	capsRunsIn('ONE TWO THREE and FOUR FIVE SIX SEVEN').length === 2);
check('empty and non-string input return no runs',
	capsRunsIn('').length === 0 && capsRunsIn(null).length === 0);

// ---- ownText --------------------------------------------------------------

const ownTextDom = new JSDOM('<!DOCTYPE html><html><body><p id="mixed">Plain words around <em id="em">emphasised</em> a child element.</p></body></html>');
const ownTextDoc = ownTextDom.window.document;
check('ownText joins only the direct child text nodes',
	ScannerContentStyle.ownText(ownTextDoc.getElementById('mixed')) === 'Plain words around a child element.');
check('the child element keeps its own words',
	ScannerContentStyle.ownText(ownTextDoc.getElementById('em')) === 'emphasised');
check('ownText of null is an empty string', ScannerContentStyle.ownText(null) === '');

// ---- classifyElement ------------------------------------------------------

const { classifyElement } = ScannerContentStyle;

function baseInfo(overrides) {
	return Object.assign({
		tagName: 'p',
		isLink: false,
		insideLink: false,
		inTextContext: true,
		ownText: '',
		ownWordCount: 0,
		fontStyle: '',
		textTransform: '',
		textDecorationLine: '',
		fontSizePx: NaN,
	}, overrides || {});
}

// Italic.
check('italic running text flags',
	classifyElement(baseInfo({ fontStyle: 'italic', ownWordCount: 5 })).includes('scanner-italic-text'));
check('oblique counts as italic',
	classifyElement(baseInfo({ fontStyle: 'oblique 14deg', ownWordCount: 5 })).includes('scanner-italic-text'));
check('one emphasised word does not trip italic',
	!classifyElement(baseInfo({ fontStyle: 'italic', ownWordCount: 1 })).includes('scanner-italic-text'));
check('four italic words stay under the running-text bar',
	!classifyElement(baseInfo({ fontStyle: 'italic', ownWordCount: 4 })).includes('scanner-italic-text'));
check('an unknown font style never flags italic',
	!classifyElement(baseInfo({ fontStyle: '', ownWordCount: 9 })).includes('scanner-italic-text')
	&& !classifyElement(baseInfo({ fontStyle: undefined, ownWordCount: 9 })).includes('scanner-italic-text'));
check('a normal font style never flags italic',
	!classifyElement(baseInfo({ fontStyle: 'normal', ownWordCount: 9 })).includes('scanner-italic-text'));

// Capitals.
check('an uppercase transform on two words flags',
	classifyElement(baseInfo({ textTransform: 'uppercase', ownWordCount: 2, ownText: 'Important notice' })).includes('scanner-continuous-capitals'));
check('an uppercase transform on one word does not flag',
	!classifyElement(baseInfo({ textTransform: 'uppercase', ownWordCount: 1, ownText: 'Menu' })).includes('scanner-continuous-capitals'));
check('a literal caps run flags even with the transform unknown',
	classifyElement(baseInfo({ textTransform: '', ownText: 'BUY YOUR TICKETS NOW', ownWordCount: 4 })).includes('scanner-continuous-capitals'));
check('plain text with no transform does not flag capitals',
	!classifyElement(baseInfo({ textTransform: 'none', ownText: 'Ordinary sentence here', ownWordCount: 3 })).includes('scanner-continuous-capitals'));

// Underlined non-link text.
check('underlined non-link text flags',
	classifyElement(baseInfo({ textDecorationLine: 'underline', ownWordCount: 1 })).includes('scanner-underlined-text'));
check('an anchor does not trip underlined-text',
	!classifyElement(baseInfo({ tagName: 'a', isLink: true, textDecorationLine: 'underline', ownWordCount: 2 })).includes('scanner-underlined-text'));
check('text inside a link does not trip underlined-text',
	!classifyElement(baseInfo({ insideLink: true, textDecorationLine: 'underline', ownWordCount: 2 })).includes('scanner-underlined-text'));
check('an element with no own words does not trip underlined-text',
	!classifyElement(baseInfo({ textDecorationLine: 'underline', ownWordCount: 0 })).includes('scanner-underlined-text'));
check('an unknown decoration never flags underlined-text',
	!classifyElement(baseInfo({ textDecorationLine: '', ownWordCount: 3 })).includes('scanner-underlined-text'));

// Small text.
check('10 px body text flags',
	classifyElement(baseInfo({ fontSizePx: 10, ownWordCount: 4 })).includes('scanner-small-text'));
check('15.4 px is under the rounding-guard bar and flags',
	classifyElement(baseInfo({ fontSizePx: 15.4, ownWordCount: 4 })).includes('scanner-small-text'));
check('16 px text does not trip small-text',
	!classifyElement(baseInfo({ fontSizePx: 16, ownWordCount: 8 })).includes('scanner-small-text'));
check('three small words stay under the body-text bar',
	!classifyElement(baseInfo({ fontSizePx: 10, ownWordCount: 3 })).includes('scanner-small-text'));
check('an unknown font size never flags small-text',
	!classifyElement(baseInfo({ fontSizePx: NaN, ownWordCount: 8 })).includes('scanner-small-text')
	&& !classifyElement(baseInfo({ fontSizePx: undefined, ownWordCount: 8 })).includes('scanner-small-text'));
check('a zero font size reads as unknown, not evidence',
	!classifyElement(baseInfo({ fontSizePx: 0, ownWordCount: 8 })).includes('scanner-small-text'));

// In-text links without underlines.
check('an in-text link with the underline removed flags',
	classifyElement(baseInfo({ tagName: 'a', isLink: true, inTextContext: true, textDecorationLine: 'none', ownWordCount: 2 })).includes('scanner-links-not-underlined'));
check('a nav link (not in text context) does not trip links-not-underlined',
	!classifyElement(baseInfo({ tagName: 'a', isLink: true, inTextContext: false, textDecorationLine: 'none', ownWordCount: 2 })).includes('scanner-links-not-underlined'));
check('an underlined link does not trip links-not-underlined',
	!classifyElement(baseInfo({ tagName: 'a', isLink: true, inTextContext: true, textDecorationLine: 'underline', ownWordCount: 2 })).includes('scanner-links-not-underlined'));
check('an unknown decoration on a link is never evidence',
	!classifyElement(baseInfo({ tagName: 'a', isLink: true, inTextContext: true, textDecorationLine: '', ownWordCount: 2 })).includes('scanner-links-not-underlined')
	&& !classifyElement(baseInfo({ tagName: 'a', isLink: true, inTextContext: true, textDecorationLine: undefined, ownWordCount: 2 })).includes('scanner-links-not-underlined'));
check('a non-link never trips links-not-underlined',
	!classifyElement(baseInfo({ isLink: false, inTextContext: true, textDecorationLine: 'none', ownWordCount: 2 })).includes('scanner-links-not-underlined'));

check('a null info object classifies to nothing', classifyElement(null).length === 0);

// ---- collectContentStyle --------------------------------------------------
// jsdom does not cascade stylesheets, so every style is inline; the window
// is a plain stub delegating getComputedStyle to the jsdom window.

const fixtureDom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Content style</title></head><body>
	<nav id="site-nav">
		<a id="nav-link" href="/about" style="text-decoration-line: none;">About us</a>
	</nav>
	<p id="italic-para" style="font-style: italic;">This whole introductory paragraph is set in italic type.</p>
	<p id="em-para">Plain paragraph text with one <em id="em-word" style="font-style: italic;">emphasised</em> word inside it.</p>
	<p id="caps-transform" style="text-transform: uppercase;">Important notice for readers</p>
	<p id="caps-literal">GET YOUR TICKETS TODAY before the event sells out.</p>
	<p id="caps-acronym">The NASA and BBC NEWS coverage was thorough.</p>
	<div id="underlined-div" style="text-decoration-line: underline;">Terms and conditions apply</div>
	<p id="link-para">Read the <a id="underlined-link" href="/guide" style="text-decoration-line: underline;">full guide</a> and the <a id="bare-link" href="/policy" style="text-decoration-line: none;">policy summary</a> for details.</p>
	<p id="small-para" style="font-size: 10px;">Small print set well below the sixteen pixel bar.</p>
	<p id="ok-para" style="font-size: 16px;">Body text at exactly the sixteen pixel bar.</p>
	<div aria-hidden="true"><p id="hidden-italic" style="font-style: italic;">Hidden italic paragraph text should never flag here.</p></div>
	<div id="__a11y-scanner-card"><p id="own-italic" style="font-style: italic;">The Scanner's own italic surface must never flag itself.</p></div>
	<style>/* THESE CAPS WORDS WOULD FLAG IF STYLE TAGS WERE WALKED */</style>
</body></html>`);
const fixtureDoc = fixtureDom.window.document;
const fixtureWin = {
	getComputedStyle: el => fixtureDom.window.getComputedStyle(el),
};

// jsdom must actually reflect the inline styles for the walk to mean
// anything — guard the assumption once, the reflow smoke's pattern.
check('jsdom reports the inline font style (test-environment assumption)',
	fixtureWin.getComputedStyle(fixtureDoc.getElementById('italic-para')).fontStyle === 'italic');

const collected = ScannerContentStyle.collectContentStyle(fixtureDoc, fixtureWin);
const rulesOut = collected.rules;

function instanceTargets(ruleId) {
	return ((rulesOut[ruleId] && rulesOut[ruleId].instances) || []).map(instance => instance.target);
}

check('the italic paragraph flags',
	instanceTargets('scanner-italic-text').includes('#italic-para'));
check('a single emphasised word does not flag italic',
	!instanceTargets('scanner-italic-text').some(target => /em-word|em-para/.test(target)));
check('the uppercase-transform paragraph flags capitals',
	instanceTargets('scanner-continuous-capitals').includes('#caps-transform'));
check('the literal caps sentence flags capitals',
	instanceTargets('scanner-continuous-capitals').includes('#caps-literal'));
check('the acronym sentence does not flag capitals',
	!instanceTargets('scanner-continuous-capitals').includes('#caps-acronym'));
check('the caps-run instance quotes its first run',
	(rulesOut['scanner-continuous-capitals'].instances.find(instance => instance.target === '#caps-literal') || {}).detail
		=== 'Rendered in continuous capitals: "GET YOUR TICKETS TODAY".');
check('the underlined non-link flags',
	instanceTargets('scanner-underlined-text').includes('#underlined-div'));
check('an underlined link does not flag underlined-text',
	!instanceTargets('scanner-underlined-text').some(target => /underlined-link/.test(target)));
check('the 10 px paragraph flags with an honest size detail',
	(rulesOut['scanner-small-text'].instances.find(instance => instance.target === '#small-para') || {}).detail === 'Set at 10 px.');
check('16 px body text does not flag small-text',
	!instanceTargets('scanner-small-text').includes('#ok-para'));
check('the smallest flagged font size is recorded', collected.smallestFontPx === 10);
check('the in-text link without an underline flags',
	instanceTargets('scanner-links-not-underlined').includes('#bare-link'));
check('the nav link does not flag links-not-underlined',
	!instanceTargets('scanner-links-not-underlined').some(target => /nav-link/.test(target)));
check('aria-hidden content never flags',
	!Object.keys(rulesOut).some(ruleId => instanceTargets(ruleId).some(target => /hidden-italic/.test(target))));
check('the Scanner\'s own nodes never flag',
	!Object.keys(rulesOut).some(ruleId => instanceTargets(ruleId).some(target => /own-italic|__a11y-scanner/.test(target))));
check('style-tag text is never walked',
	!instanceTargets('scanner-continuous-capitals').some(target => /style/.test(target)));
check('instance html snippets are capped at 200 characters',
	Object.keys(rulesOut).every(ruleId => rulesOut[ruleId].instances.every(instance => instance.html.length <= 200)));
check('missing document or window degrades to an empty collection',
	(() => {
		const empty = ScannerContentStyle.collectContentStyle(null, null);
		return JSON.stringify(empty) === JSON.stringify({ rules: {}, smallestFontPx: null });
	})());

// The per-rule instance cap: 25 italic paragraphs — 20 kept, total honest.
const capDom = new JSDOM('<!DOCTYPE html><html><body>'
	+ Array.from({ length: 25 }, (_, i) => `<p id="it-${i}" style="font-style: italic;">Five italic words sit here now.</p>`).join('')
	+ '</body></html>');
const capCollected = ScannerContentStyle.collectContentStyle(capDom.window.document, {
	getComputedStyle: el => capDom.window.getComputedStyle(el),
});
check('instances are capped at 20 per rule with the true total kept',
	capCollected.rules['scanner-italic-text'].instances.length === 20
	&& capCollected.rules['scanner-italic-text'].total === 25
	&& capCollected.rules['scanner-italic-text'].capped === true);

// ---- manualCheckRulesFor --------------------------------------------------

const builtRules = ScannerContentStyle.manualCheckRulesFor(collected);

check('every RULE_ID with instances builds one rule, in RULE_IDS order',
	JSON.stringify(builtRules.map(rule => rule.id)) === JSON.stringify(EXPECTED_RULE_IDS));

// tags: [] IS the advisory mechanism — with no WCAG tags, normalise.js
// derives no criteria and marks the result advisory, and export.js then
// guarantees it can never export as a finding, only as a manual-check
// pointer. Assert it explicitly on every rule.
check('every built rule carries tags of exactly [] (the advisory mechanism)',
	builtRules.every(rule => Array.isArray(rule.tags) && rule.tags.length === 0));
check('every built rule has a null impact and a normalise-safe helpUrl',
	builtRules.every(rule => rule.impact === null && String(rule.helpUrl || '') === ''));

function builtRule(ruleId) {
	return builtRules.find(rule => rule.id === ruleId);
}

check('italic help copy is exact',
	builtRule('scanner-italic-text').help
		=== 'Italic body text was found – italics are harder to read for many users, including dyslexic readers');
check('capitals help copy is exact',
	builtRule('scanner-continuous-capitals').help
		=== 'Blocks of text in continuous capitals were found – capitals are slower to read and scan');
check('underlined help copy is exact',
	builtRule('scanner-underlined-text').help
		=== 'Underlined text that is not a link was found – users expect underlined text to be a link');
check('small-text help copy carries the smallest size seen',
	builtRule('scanner-small-text').help
		=== 'Body text smaller than 16 px was found – the checklist bar is 12pt (16 px), smallest 10 px');
check('links help copy is exact',
	builtRule('scanner-links-not-underlined').help
		=== 'In-text links without an underline were found – links relying on colour alone are easy to miss');

check('nodes carry target arrays, html and honest failure summaries',
	(() => {
		const italicNode = builtRule('scanner-italic-text').nodes[0];
		const underlinedNode = builtRule('scanner-underlined-text').nodes[0];
		const linkNode = builtRule('scanner-links-not-underlined').nodes[0];
		return JSON.stringify(italicNode.target) === '["#italic-para"]'
			&& /italic-para/.test(italicNode.html)
			&& italicNode.failureSummary === 'Set in italic type.'
			&& underlinedNode.failureSummary === 'Underlined but not a link.'
			&& linkNode.failureSummary === 'No underline in its resting state.';
	})());
check('a caps node without a literal run uses the standing summary',
	builtRule('scanner-continuous-capitals').nodes.some(node => node.failureSummary === 'Rendered in continuous capitals.'));
check('a caps node with a literal run quotes it',
	builtRule('scanner-continuous-capitals').nodes.some(node => node.failureSummary === 'Rendered in continuous capitals: "GET YOUR TICKETS TODAY".'));
check('a small-text node states its measured size',
	builtRule('scanner-small-text').nodes[0].failureSummary === 'Set at 10 px.');

// Node cap in the builder: a capped collection says so in its help.
const cappedBuilt = ScannerContentStyle.manualCheckRulesFor(capCollected);
check('a capped rule keeps 20 nodes and says so in its help',
	cappedBuilt.length === 1
	&& cappedBuilt[0].nodes.length === 20
	&& / \(first 20 shown\)$/.test(cappedBuilt[0].help));

check('an empty collection builds no rules',
	ScannerContentStyle.manualCheckRulesFor({ rules: {}, smallestFontPx: null }).length === 0
	&& ScannerContentStyle.manualCheckRulesFor(null).length === 0);

// ---- review-guidance entries ----------------------------------------------
// Every advisory rule maps to a real Workbench checklist question so
// unresolved items can export as manual-check pointers, and every check
// carries the images-of-text honesty tail.

const { REVIEW_GUIDANCE } = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));
const { checklistConfig } = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));

// Collect question ids INCLUDING sub-questions — q-p1-links-underlined
// lives as checklistConfig['p1-visual'][...].subQuestion, and the
// Workbench's findQuestionConfig resolves sub-questions as pointer targets.
const knownQuestionIds = new Set();
Object.values(checklistConfig).flat().forEach((q) => {
	if (q && typeof q.id === 'string') knownQuestionIds.add(q.id);
	if (q && q.subQuestion && typeof q.subQuestion.id === 'string') knownQuestionIds.add(q.subQuestion.id);
});

const HONESTY_TAIL = 'Text inside images is not detected, so check the page by eye too.';

ScannerContentStyle.RULE_IDS.forEach(ruleId => {
	const entry = REVIEW_GUIDANCE[ruleId];
	check(`review guidance has a ${ruleId} entry with check copy`,
		!!entry && typeof entry.check === 'string' && entry.check.trim().length > 0);
	check(`${ruleId} guidance carries the images-of-text honesty tail`,
		!!entry && entry.check.indexOf(HONESTY_TAIL) !== -1);
	// The caveat is stated once per entry and stays terse.
	check(`${ruleId} guidance states the honesty tail once`,
		!!entry && entry.check.split(HONESTY_TAIL).length === 2
		&& entry.check.trim().endsWith(HONESTY_TAIL));
	// Every mapped id must be a real bank question. The typography rules map
	// to none: their checks ship in the readability question pack rather
	// than the shared bank, and this table is validated against the bank.
	check(`${ruleId} maps only to real question ids`,
		!!entry && Array.isArray(entry.questions)
		&& entry.questions.every(questionId => knownQuestionIds.has(questionId)));
});

check('the typography rules carry no checklist pointer while their checks live in a pack',
	['scanner-italic-text', 'scanner-continuous-capitals', 'scanner-underlined-text', 'scanner-small-text']
		.every(ruleId => REVIEW_GUIDANCE[ruleId].questions.length === 0));

check('the links rule maps to the underline sub-question',
	JSON.stringify(REVIEW_GUIDANCE['scanner-links-not-underlined'].questions) === '["q-p1-links-underlined"]');

// ---- exit -----------------------------------------------------------------

if (failures) {
	console.error(`${failures} content-style smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll content-style smoke checks passed (caps runs, classification guards, fixture walk, advisory pseudo-rules and guidance).');
process.exit(0);
