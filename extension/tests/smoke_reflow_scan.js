'use strict';

/* Smoke test for extension/shared/reflow-scan.js (automated 320 px reflow
   scan — pass 1).
   Run with: node extension/tests/smoke_reflow_scan.js
   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. Drives ScannerReflowScan
   directly: the fixed state label, the compact selector builder, the
   layout metrics collector (jsdom has no layout engine, so scroll sizes
   and bounding rects are stubbed with Object.defineProperty and the
   window is a plain stub — the smoke_state_scan.js approach to jsdom
   limits), the before/after diff, the pseudo-rule builder and the worker
   status copy, plus the review-guidance entry and its question mapping. */

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

const path = require('path');
const ScannerReflowScan = require(path.join(__dirname, '..', 'shared', 'reflow-scan.js'));
const { orderedIn } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'ordering.js'));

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


// ---- collectReflowMetrics -------------------------------------------------
// jsdom has no layout engine: innerWidth comes from a plain window stub
// (getComputedStyle delegated to the real jsdom window), and scrollWidth /
// clientWidth / getBoundingClientRect are stubbed per element.

function stubRect(el, right) {
	Object.defineProperty(el, 'getBoundingClientRect', {
		value: () => ({ x: 0, y: 0, top: 0, left: 0, bottom: 10, right, width: right, height: 10 }),
	});
}

function stubScroll(el, props) {
	Object.keys(props).forEach(name => {
		Object.defineProperty(el, name, { value: props[name] });
	});
}

const metricsDom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Reflow metrics</title></head><body>
	<div id="wide-banner"><p class="inner">Both protrude – only the parent counts</p></div>
	<div id="clip-box" style="overflow-x: hidden;">Clipped text that keeps going and going</div>
	<div id="clip-y" style="overflow-y: hidden;">Vertically clipped text</div>
	<div id="clip-tolerated" style="overflow-x: hidden;">Within the 3 px tolerance</div>
	<div id="clip-no-text" style="overflow-x: hidden;"><img alt=""></div>
	<div id="__a11y-scanner-overlay"><div class="band">The Scanner's own wide, clipped node</div></div>
	<p id="plain">Ordinary content</p>
</body></html>`);
const metricsDoc = metricsDom.window.document;
const metricsWin = {
	innerWidth: 320,
	getComputedStyle: el => metricsDom.window.getComputedStyle(el),
};

// Document width: 480 via the root element.
stubScroll(metricsDoc.documentElement, { scrollWidth: 480 });

// Offenders: the banner and its child both protrude; the child must not be
// double-counted. The Scanner's own band protrudes too and must be skipped.
stubRect(metricsDoc.getElementById('wide-banner'), 480);
stubRect(metricsDoc.querySelector('#wide-banner .inner'), 480);
stubRect(metricsDoc.querySelector('#__a11y-scanner-overlay .band'), 480);

// Clipped text: hidden overflow plus scroll size beyond client size + 3.
stubScroll(metricsDoc.getElementById('clip-box'), { scrollWidth: 400, clientWidth: 300 });
stubScroll(metricsDoc.getElementById('clip-y'), { scrollHeight: 200, clientHeight: 100 });
stubScroll(metricsDoc.getElementById('clip-tolerated'), { scrollWidth: 302, clientWidth: 300 });
stubScroll(metricsDoc.getElementById('clip-no-text'), { scrollWidth: 400, clientWidth: 300 });
stubScroll(metricsDoc.querySelector('#__a11y-scanner-overlay .band'), { scrollWidth: 400, clientWidth: 300 });

// jsdom's getComputedStyle must actually reflect the inline overflow for
// the clip checks below to mean anything — guard the assumption once.
check('jsdom reports the inline overflow-x (test-environment assumption)',
	/hidden/.test(metricsWin.getComputedStyle(metricsDoc.getElementById('clip-box')).overflowX));

const metrics = ScannerReflowScan.collectReflowMetrics(metricsDoc, metricsWin);

check('viewportWidth comes from the window stub', metrics.viewportWidth === 320);
check('documentWidth comes from the root scroll width', metrics.documentWidth === 480);
check('horizontalOverflowPx is documentWidth minus viewportWidth', metrics.horizontalOverflowPx === 160);
check('the protruding banner is an offender with target and html',
	metrics.offenders.some(o => o.target === '#wide-banner' && /wide-banner/.test(o.html)));
check('a child of an offender is not double-counted (topmost-only)',
	!metrics.offenders.some(o => /inner/.test(o.target)) && metrics.offenders.length === 1);
check('the Scanner\'s own protruding node is skipped',
	!metrics.offenders.some(o => /band|__a11y-scanner/.test(o.target)));
check('offender html is capped at 200 characters',
	metrics.offenders.every(o => o.html.length <= 200));
check('offendersCapped is false under the cap', metrics.offendersCapped === false);
check('horizontally clipped text is reported by selector',
	metrics.clipped.includes('#clip-box'));
check('vertically clipped text is reported too',
	metrics.clipped.includes('#clip-y'));
check('clipping within the 3 px tolerance is ignored',
	!metrics.clipped.includes('#clip-tolerated'));
check('a clipping element with no visible text is ignored',
	!metrics.clipped.includes('#clip-no-text'));
check('the Scanner\'s own clipped node is skipped',
	!metrics.clipped.some(selector => /band|__a11y-scanner/.test(selector)));

// The offender cap: 25 topmost offenders — 20 kept, the flag raised.
const capDom = new JSDOM('<!DOCTYPE html><html><body>'
	+ Array.from({ length: 25 }, (_, i) => `<div id="wide-${i}">Wide block ${i}</div>`).join('')
	+ '</body></html>');
const capDoc = capDom.window.document;
stubScroll(capDoc.documentElement, { scrollWidth: 480 });
for (let i = 0; i < 25; i++) stubRect(capDoc.getElementById(`wide-${i}`), 480);
const capMetrics = ScannerReflowScan.collectReflowMetrics(capDoc, {
	innerWidth: 320,
	getComputedStyle: el => capDom.window.getComputedStyle(el),
});
check('offenders are capped at 20', capMetrics.offenders.length === 20);
check('the cap sets offendersCapped', capMetrics.offendersCapped === true);

// Failure degradation: bad inputs return zeros and empties, never throw.
const degraded = ScannerReflowScan.collectReflowMetrics(null, null);
check('missing document/window degrades to zeros and empty lists',
	degraded.viewportWidth === 0 && degraded.documentWidth === 0
	&& degraded.horizontalOverflowPx === 0 && degraded.clipped.length === 0
	&& degraded.offenders.length === 0 && degraded.offendersCapped === false);

// An element edge within the 3 px tolerance is not an offender.
const tolDom = new JSDOM('<!DOCTYPE html><html><body><div id="near">Just past the edge, within tolerance</div></body></html>');
stubScroll(tolDom.window.document.documentElement, { scrollWidth: 320 });
stubRect(tolDom.window.document.getElementById('near'), 322);
check('a right edge within the 3 px tolerance is not an offender',
	ScannerReflowScan.collectReflowMetrics(tolDom.window.document, {
		innerWidth: 320,
		getComputedStyle: el => tolDom.window.getComputedStyle(el),
	}).offenders.length === 0);

// Open shadow trees are walked via their outermost light-DOM host while Scanner own nodes remain skipped.
{
	const shadowDom = new JSDOM(`<!DOCTYPE html><html><body>
		<div id="shadow-host"></div>
		<div id="__a11y-scanner-own-shadow"></div>
	</body></html>`);
	const shadowDoc = shadowDom.window.document;
	const host = shadowDoc.getElementById('shadow-host');
	const shadow = host.attachShadow({ mode: 'open' });
	shadow.innerHTML = '<div class="shadow-wide">Shadow wide</div><p class="shadow-clipped" style="overflow-x: hidden;">Shadow clipped text</p>';
	stubRect(shadow.querySelector('.shadow-wide'), 480);
	stubScroll(shadow.querySelector('.shadow-clipped'), { scrollWidth: 400, clientWidth: 300 });
	const ownHost = shadowDoc.getElementById('__a11y-scanner-own-shadow');
	const ownShadow = ownHost.attachShadow({ mode: 'open' });
	ownShadow.innerHTML = '<div class="own-wide">Scanner shadow node</div>';
	stubRect(ownShadow.querySelector('.own-wide'), 480);
	const shadowMetrics = ScannerReflowScan.collectReflowMetrics(shadowDoc, {
		innerWidth: 320,
		getComputedStyle: el => shadowDom.window.getComputedStyle(el),
	});
	check('an overflowing element inside an open shadow root is reported under its host selector',
		shadowMetrics.offenders.some(o => o.target === '#shadow-host' && /shadow-wide/.test(o.html)));
	check('clipped text inside an open shadow root is reported under its host selector',
		shadowMetrics.clipped.includes('#shadow-host'));
	check('open shadow trees inside Scanner own hosts are skipped',
		!shadowMetrics.offenders.some(o => /own-wide|__a11y-scanner/.test(o.target + o.html)));
}

// ---- diffReflowMetrics ----------------------------------------------------

const before = { horizontalOverflowPx: 0, clipped: ['#always-clipped'], offenders: [], offendersCapped: false };
const after = {
	horizontalOverflowPx: 160,
	clipped: ['#always-clipped', '#newly-clipped'],
	offenders: [{ target: '#wide-banner', html: '<div id="wide-banner">' }],
	offendersCapped: false,
};

const diff = ScannerReflowScan.diffReflowMetrics(before, after);
check('a clip already present at the base width is not newly clipped',
	diff.newlyClipped.length === 1 && diff.newlyClipped[0] === '#newly-clipped');
check('the diff carries the after overflow and offenders',
	diff.horizontalOverflowPx === 160 && diff.offenders.length === 1 && diff.offendersCapped === false);
check('overflow beyond the tolerance is evidence', diff.hasEvidence === true);

const nullBeforeDiff = ScannerReflowScan.diffReflowMetrics(null, after);
check('a null before degrades to empty – every after clip counts as new',
	nullBeforeDiff.newlyClipped.length === 2);
check('a null after degrades to zeros with no evidence',
	(() => {
		const d = ScannerReflowScan.diffReflowMetrics(before, null);
		return d.horizontalOverflowPx === 0 && d.newlyClipped.length === 0
			&& d.offenders.length === 0 && d.hasEvidence === false;
	})());
check('overflow within the 3 px tolerance alone is not evidence',
	ScannerReflowScan.diffReflowMetrics(null, { horizontalOverflowPx: 3, clipped: [], offenders: [] }).hasEvidence === false);
check('a new clip alone is evidence even with no overflow',
	ScannerReflowScan.diffReflowMetrics(null, { horizontalOverflowPx: 0, clipped: ['p.note'], offenders: [] }).hasEvidence === true);

// ---- manualCheckRuleFor ---------------------------------------------------

check('a clean diff produces no rule',
	ScannerReflowScan.manualCheckRuleFor(ScannerReflowScan.diffReflowMetrics(before, before)) === null);
check('a null diff produces no rule', ScannerReflowScan.manualCheckRuleFor(null) === null);

const rule = ScannerReflowScan.manualCheckRuleFor(diff);
check('the rule carries the scanner-reflow id and 1.4.10 tags',
	rule && rule.id === 'scanner-reflow'
	&& JSON.stringify(rule.tags) === '["wcag22aa","wcag1410"]'
	&& rule.helpUrl === 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html'
	&& rule.impact === null);
check('the rule help names the 320 px viewport', typeof rule.help === 'string' && rule.help.includes('320'));
check('an offender node carries its target, html and edge summary',
	(() => {
		const node = rule.nodes[0];
		return node && JSON.stringify(node.target) === '["#wide-banner"]'
			&& node.html === '<div id="wide-banner">'
			&& typeof node.failureSummary === 'string' && node.failureSummary.includes('320');
	})());
check('a newly clipped node follows the offenders with the clip summary',
	(() => {
		const node = rule.nodes[1];
		return node && JSON.stringify(node.target) === '["#newly-clipped"]'
			&& node.html === ''
			&& typeof node.failureSummary === 'string' && node.failureSummary.includes('320')
			&& node.failureSummary !== rule.nodes[0].failureSummary;
	})());
check('the rule has exactly one node per offender and per new clip', rule.nodes.length === 2);

// Page-level fallback: overflow with no attributable element.
const pageDiff = ScannerReflowScan.diffReflowMetrics(null, { horizontalOverflowPx: 40, clipped: [], offenders: [] });
const pageRule = ScannerReflowScan.manualCheckRuleFor(pageDiff);
check('overflow with no element nodes falls back to one html-targeted node',
	pageRule && pageRule.nodes.length === 1
	&& JSON.stringify(pageRule.nodes[0].target) === '["html"]'
	&& orderedIn(pageRule.nodes[0].failureSummary, '40', '320'));

// The 20-node cap across offenders and clips together.
const bigDiff = ScannerReflowScan.diffReflowMetrics(null, {
	horizontalOverflowPx: 160,
	clipped: Array.from({ length: 10 }, (_, i) => `div#clip-${i}`),
	offenders: Array.from({ length: 15 }, (_, i) => ({ target: `#wide-${i}`, html: '' })),
});
const bigRule = ScannerReflowScan.manualCheckRuleFor(bigDiff);
check('rule nodes are capped at 20 across offenders and clips', bigRule.nodes.length === 20);
check('offenders fill the capped node list before clips',
	bigRule.nodes.slice(0, 15).every(node => /wide-/.test(node.target[0])));
check('a capped rule says so in its help text, naming the cap',
	bigRule.help.startsWith(rule.help) && bigRule.help.slice(rule.help.length).includes('20'));

// ---- statusLineFor --------------------------------------------------------

const overflowLine = ScannerReflowScan.statusLineFor(diff, 320);
const cleanLine = ScannerReflowScan.statusLineFor(ScannerReflowScan.diffReflowMetrics(before, null), 320);
check('overflow status names the measured excess', overflowLine.includes('160'));
check('a clean read has its own line, naming no measurement',
	!!cleanLine && cleanLine !== overflowLine && !/\d/.test(cleanLine));
check('a viewport that missed 320 px by more than 2 px is called out',
	ScannerReflowScan.statusLineFor(diff, 360).startsWith(overflowLine)
	&& orderedIn(ScannerReflowScan.statusLineFor(diff, 360).slice(overflowLine.length), '360', '320'));
check('a width within 2 px of 320 adds no measured-width note',
	ScannerReflowScan.statusLineFor(diff, 321).indexOf('Measured width') === -1);
check('a null diff reads as the clean not-proven line',
	ScannerReflowScan.statusLineFor(null, 320) === cleanLine);

// ---- review-guidance entry ------------------------------------------------
// scanner-reflow maps to a real Workbench question (unlike scanner-target-size,
// 1.4.10 has one), so unresolved items can export as manual-check pointers.

const { REVIEW_GUIDANCE } = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));
const guidance = REVIEW_GUIDANCE['scanner-reflow'];

check('review guidance has a scanner-reflow entry with check copy',
	guidance && typeof guidance.check === 'string' && guidance.check.trim().length > 0);
check('the guidance names the 320 px width',
	guidance && guidance.check.includes('320'));
check('the guidance maps to q-p3-reflow',
	guidance && JSON.stringify(guidance.questions) === '["q-p3-reflow"]');

// Validate the mapped id against the real question bank, the way
// smoke_review_guidance.js does — the mirror is byte-identical to the root
// question-bank.js (enforced by smoke_question_bank_sync.js).
const { checklistConfig } = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
const knownQuestionIds = new Set();
Object.values(checklistConfig).flat().forEach((q) => {
	if (q && typeof q.id === 'string') knownQuestionIds.add(q.id);
	if (q && q.subQuestion && typeof q.subQuestion.id === 'string') knownQuestionIds.add(q.subQuestion.id);
});
check('q-p3-reflow is a real question id in the shared question bank',
	knownQuestionIds.has('q-p3-reflow'));

// ---- guided-evidence coupling --------------------------------------------
// guided.js recognises reflow evidence by a hard-coded copy of REFLOW_LABEL
// (its UMD takes only the question bank as a dependency), so this smoke is
// the drift guard: a page state stamped with the shared label must count as
// stage evidence, and one with any other label must not.

(() => {
	require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
	const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
	const sessionWith = label => ({ pages: { 'https://example.org/': { states: [{ label }] } } });
	const seen = ScannerGuided.stageReviewEvidence('reflow', sessionWith(ScannerReflowScan.REFLOW_LABEL));
	const unseen = ScannerGuided.stageReviewEvidence('reflow', sessionWith('Some other state'));
	check('guided.js recognises the shared REFLOW_LABEL as reflow stage evidence',
		!!seen && seen.known === true && seen.hasEvidence === true);
	check('guided.js does not count other state labels as reflow evidence',
		!!unseen && unseen.known === true && unseen.hasEvidence === false);
})();

// ---- exit -----------------------------------------------------------------

if (failures) {
	console.error(`${failures} reflow-scan smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll reflow-scan smoke checks passed (label, selectors, metrics, diff, pseudo-rule, status copy and guidance).');
process.exit(0);
