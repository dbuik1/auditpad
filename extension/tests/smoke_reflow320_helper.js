'use strict';

/* Smoke test for the manual 320 px reflow walkthrough helper (WCAG 1.4.10).
   Run with: node extension/tests/smoke_reflow320_helper.js
   Standalone, no test framework — asserts and exits explicitly, matching the
   repo's smoke convention. Drives ScannerHelpers directly: the helper's
   definition and its four curated presets, the walkthroughSteps shape and
   its resolver, the checklist-question mapping, the finding builder, and the
   recommendation logic against real diffReflowMetrics output. The chrome.*
   window choreography in the worker is verified by live drive; its pure
   decisions belong to smoke_reflow_orchestration.js. */

const path = require('path');
const { functionSource } = require('../../tests/js/helpers/source-text.js');
const ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
const ScannerReflowScan = require(path.join(__dirname, '..', 'shared', 'reflow-scan.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const helper = ScannerHelpers.helperById('reflow320');

// ---- Definition ------------------------------------------------------------

check('the walkthrough helper resolves with its title and criterion',
	!!helper && typeof helper.title === 'string' && helper.title.trim() !== '' && JSON.stringify(helper.wcag) === JSON.stringify(['1.4.10']));
// Position, not "last": helpers are appended as they are built, so the pin is
// where the walkthrough sits relative to the helper before it. The full order
// literal is pinned in smoke_helpers.js.
check('the walkthrough follows the text-spacing helper in the helper order',
	ScannerHelpers.HELPER_ORDER.indexOf('reflow320') === ScannerHelpers.HELPER_ORDER.indexOf('textSpacing') + 1);
check('the removed zoom assistant\'s id is not reused', helper.id === 'reflow320' && !ScannerHelpers.helperById('reflow'));
check('the walkthrough claims the reflow checklist question', JSON.stringify(helper.questions) === JSON.stringify(['q-p3-reflow']));
check('the check guidance names the tested width, and not why the helper exists',
	helper.checkGuidance.includes('320') && !/\bbecause\b|\bso that\b/i.test(helper.checkGuidance));

// The question must exist in the Workbench's checklist, validated the same way
// smoke_helpers.js validates every other helper mapping.
const { checklistConfig } = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
const questionIds = new Set();
Object.values(checklistConfig).flat().forEach(q => {
	if (q && typeof q.id === 'string') questionIds.add(q.id);
	if (q && q.subQuestion && typeof q.subQuestion.id === 'string') questionIds.add(q.subQuestion.id);
});
check('q-p3-reflow resolves in the Workbench checklist', questionIds.has('q-p3-reflow'));

// findHelperForQuestion is first-match over HELPER_ORDER, so no earlier helper
// may already claim the question — otherwise the guided check step would launch
// the wrong helper.
const earlierClaims = ScannerHelpers.HELPER_ORDER
	.slice(0, ScannerHelpers.HELPER_ORDER.indexOf('reflow320'))
	.filter(id => ScannerHelpers.helperById(id).questions.includes('q-p3-reflow'));
check('no earlier helper claims q-p3-reflow (first-match launch resolves here)', earlierClaims.length === 0);
// The panel's findHelperForQuestion, replicated: the guided check step's
// "Use the … tool" launch must land on the walkthrough.
const launched = ScannerHelpers.HELPER_ORDER
	.map(id => ScannerHelpers.helperById(id))
	.find(def => Array.isArray(def.questions) && def.questions.includes('q-p3-reflow'));
check('the guided reflow check launches the walkthrough helper', !!launched && launched.id === 'reflow320');

// ---- Finding presets -------------------------------------------------------

const presetIds = helper.findingPresets.map(p => p.id);
check('the four curated presets are present in walkthrough order',
	JSON.stringify(presetIds) === JSON.stringify(['reflow-content-loss', 'reflow-horizontal-scroll', 'reflow-overlap', 'reflow-disclosure']));
check('every preset carries 1.4.10 alone', helper.findingPresets.every(p => JSON.stringify(p.wcag) === JSON.stringify(['1.4.10'])));
check('every preset label follows the "<sentence> (1.4.10)" convention', helper.findingPresets.every(p => /\(1\.4\.10\)$/.test(p.label)));
check('every preset carries a curated description naming the tested width',
	helper.findingPresets.every(p => p.description.length > 60 && p.description.includes('320')));
check('every preset links the reflow Understanding page',
	helper.findingPresets.every(p => p.helpUrl === 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html'));
check('preset copy states the failure, never the design behind the helper',
	helper.findingPresets.every(p => !/\bbecause\b|\bso that\b|\bnever silently\b/i.test(`${p.description} ${p.recommendation}`)));

// ---- walkthroughSteps ------------------------------------------------------

const steps = helper.walkthroughSteps;
check('four by-eye checks are defined', Array.isArray(steps) && steps.length === 4);
check('the checks run content loss, two-dimensional scrolling, overlap, disclosure',
	JSON.stringify(steps.map(s => s.id)) === JSON.stringify(['content-loss', 'horizontal-scroll', 'overlap', 'disclosure']));
check('every step carries an id, a prompt and a preset id',
	steps.every(s => typeof s.id === 'string' && s.id
		&& typeof s.prompt === 'string' && s.prompt.length > 20
		&& typeof s.presetId === 'string' && s.presetId));
check('every step prompt resolves to a real preset on this helper',
	steps.every(s => !!ScannerHelpers.presetFor('reflow320', s.presetId)));
check('each step points at a distinct preset', new Set(steps.map(s => s.presetId)).size === steps.length);
check('step prompts instruct the auditor rather than explaining the helper',
	steps.every(s => !/\bbecause\b|\bso that\b/i.test(s.prompt)));
check('no other helper carries walkthroughSteps',
	ScannerHelpers.HELPER_ORDER.filter(id => ScannerHelpers.helperById(id).walkthroughSteps).length === 1);

// ---- walkthroughStep resolver ----------------------------------------------

const first = ScannerHelpers.walkthroughStep('reflow320', 0);
check('the resolver reports position and total', first.index === 0 && first.count === 4 && first.step.id === 'content-loss');
check('the resolver walks forward', ScannerHelpers.walkthroughStep('reflow320', 2).step.id === 'overlap');
check('the last check stays put rather than wrapping', ScannerHelpers.walkthroughStep('reflow320', 9).index === 3);
check('a negative or malformed index lands on the first check',
	ScannerHelpers.walkthroughStep('reflow320', -4).index === 0
	&& ScannerHelpers.walkthroughStep('reflow320', 'two').index === 0
	&& ScannerHelpers.walkthroughStep('reflow320', undefined).index === 0);
check('a helper with no walkthrough resolves to null',
	ScannerHelpers.walkthroughStep('textSpacing', 0) === null && ScannerHelpers.walkthroughStep('nope', 0) === null);

// ---- Finding builder -------------------------------------------------------

const finding = ScannerHelpers.buildHelperFinding({
	helperId: 'reflow320',
	presetId: 'reflow-overlap',
	pageUrl: 'https://www.example.org/services',
	pageTitle: 'Services',
	elements: [{ target: 'div.hero > h1', html: '<h1>Services</h1>', summary: 'Overlaps the hero image at 320 px' }],
});
check('a walkthrough failure is an ordinary helper violation',
	finding.status === 'violation' && finding.source === 'helper' && finding.helperId === 'reflow320' && finding.advisory === false);
check('the finding rule id is namespaced per preset', finding.ruleId === 'helper-reflow-overlap');
check('the finding carries 1.4.10 with its catalogue text',
	finding.wcagCriteria.length === 1 && finding.wcagCriteria[0].wcag === '1.4.10' && /Reflow/i.test(finding.wcagCriteria[0].wcagText));
check('the finding carries the checklist question mapping',
	JSON.stringify(finding.workbenchQuestions) === JSON.stringify(['q-p3-reflow']));
check('the finding keeps the auditor\'s element evidence', finding.elements.length === 1 && finding.elements[0].target === 'div.hero > h1');

// ---- Recommendation logic --------------------------------------------------
// Driven with real ScannerReflowScan.diffReflowMetrics output, so the two
// modules cannot drift apart on the diff's field names or its tolerance.

const recommend = ScannerHelpers.reflow320RecommendedPresets;
check('the helper tolerance matches the scan\'s edge tolerance',
	ScannerHelpers.REFLOW_OVERFLOW_TOLERANCE_PX === ScannerReflowScan.EDGE_TOLERANCE_PX);
check('the helper state label matches the scan\'s reflow label',
	ScannerHelpers.REFLOW_STATE_LABEL === ScannerReflowScan.REFLOW_LABEL);

const clean = ScannerReflowScan.diffReflowMetrics(
	{ clipped: [], horizontalOverflowPx: 0 },
	{ clipped: [], horizontalOverflowPx: 0, offenders: [] }
);
check('a clean 320 px read recommends nothing', recommend(clean).length === 0);

const overflowOnly = ScannerReflowScan.diffReflowMetrics(
	{ clipped: [], horizontalOverflowPx: 0 },
	{ clipped: [], horizontalOverflowPx: 140, offenders: [{ target: 'div.wide', html: '<div>' }] }
);
check('overflow past the tolerance recommends the two-dimensional-scrolling preset',
	JSON.stringify(recommend(overflowOnly)) === JSON.stringify(['reflow-horizontal-scroll']));

const clipOnly = ScannerReflowScan.diffReflowMetrics(
	{ clipped: [], horizontalOverflowPx: 0 },
	{ clipped: ['nav.primary > ul'], horizontalOverflowPx: 0, offenders: [] }
);
check('text newly clipped at 320 px recommends the content-loss preset',
	JSON.stringify(recommend(clipOnly)) === JSON.stringify(['reflow-content-loss']));

const both = ScannerReflowScan.diffReflowMetrics(
	{ clipped: [], horizontalOverflowPx: 0 },
	{ clipped: ['nav.primary > ul'], horizontalOverflowPx: 90, offenders: [] }
);
check('both signals recommend both presets in stable order',
	JSON.stringify(recommend(both)) === JSON.stringify(['reflow-content-loss', 'reflow-horizontal-scroll']));

const alreadyClipped = ScannerReflowScan.diffReflowMetrics(
	{ clipped: ['nav.primary > ul'], horizontalOverflowPx: 0 },
	{ clipped: ['nav.primary > ul'], horizontalOverflowPx: 0, offenders: [] }
);
check('text clipped at every width is not narrow-width evidence and recommends nothing',
	recommend(alreadyClipped).length === 0);

const withinTolerance = ScannerReflowScan.diffReflowMetrics(
	{ clipped: [], horizontalOverflowPx: 0 },
	{ clipped: [], horizontalOverflowPx: 2, offenders: [] }
);
check('sub-tolerance overflow is rounding noise and recommends nothing', recommend(withinTolerance).length === 0);

// A diff whose evidence is a clip must never claim horizontal scrolling on the
// strength of a couple of stray pixels.
const clipWithNoise = ScannerReflowScan.diffReflowMetrics(
	{ clipped: [], horizontalOverflowPx: 0 },
	{ clipped: ['main p'], horizontalOverflowPx: 2, offenders: [] }
);
check('a clip alongside sub-tolerance overflow recommends the clip preset only',
	JSON.stringify(recommend(clipWithNoise)) === JSON.stringify(['reflow-content-loss']));

check('overlap and disclosure are never recommended – nothing measures them',
	[clean, overflowOnly, clipOnly, both, alreadyClipped, withinTolerance, clipWithNoise]
		.every(diff => !recommend(diff).includes('reflow-overlap') && !recommend(diff).includes('reflow-disclosure')));

check('malformed evidence recommends nothing and never throws',
	recommend(null).length === 0 && recommend(undefined).length === 0 && recommend('diff').length === 0
	&& recommend({}).length === 0 && recommend({ hasEvidence: true }).length === 0
	&& recommend({ hasEvidence: true, newlyClipped: 'nav', horizontalOverflowPx: 'wide' }).length === 0);

check('every recommended id resolves to a real preset on this helper',
	recommend(both).every(id => !!ScannerHelpers.presetFor('reflow320', id)));

/* ---- Worker and panel source shapes (the smoke_helper_frames_worker.js
   convention — the worker cannot load in Node). The armed view names its
   audited page, a reflow run captures its own evidence at 320 px, and no
   surface offers a capture that would shoot the restored normal width. */
const fs = require('fs');
const workerSource = fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '..', 'sidepanel', 'sidepanel.js'), 'utf8');

check('the armed entry records the audited page for the panel',
	/pageUrl: pageKeyFor\(tab\.url\),\s*\n\s*pageTitle: tab\.title \|\| ''/.test(workerSource));
check('the armed state hands the audited page back to the panel',
	/pageUrl: entry\.pageUrl,\s*\n\s*pageTitle: entry\.pageTitle/.test(workerSource));
check('a reflow run captures its scanner-reflow check while the page is narrow',
	/stateScan && stateScan\.label === ScannerReflowScan\.REFLOW_LABEL\)\s*\n\s*\? nextFindings\.filter\(f => f\.ruleId === 'scanner-reflow'\)/.test(workerSource));
check('a failed reflow capture records unsupported, never a wrong-width retry',
	/ruleId === 'scanner-reflow'\)[\s\S]{0,400}?SCREENSHOT_STATES\.UNSUPPORTED/.test(workerSource));
check('the card resolve route never captures a reflow finding at the restored width',
	/finding\.screenshot \|\| manualCapture \|\| screenshotsOff \|\| !onSenderTab \|\| reflowState/.test(workerSource));
check('the panel resolves a helper finding through the armed page, not the active tab',
	functionSource('helperFindingPage', 'scanner-panel') !== ''
	&& /const page = helperFindingPage\(def\.id\);/.test(panelSource));
check('the panel recognises reflow findings by the shared restated label',
	/ScannerHelpers\.REFLOW_STATE_LABEL/.test(panelSource));
check('the panel offers no capture control on reflow findings',
	/options\.wantsEvidence && !isReflowStateFinding\(finding\)/.test(panelSource));
check('confirming a reflow finding never queues a normal-width capture',
	/!isReflowStateFinding\(finding\) && !panelSettings\.manualCapture/.test(panelSource));

if (failures) {
	console.error(`${failures} 320 px reflow walkthrough smoke check(s) failed.`);
	process.exit(1);
}
console.log('All 320 px reflow walkthrough smoke checks passed.');
process.exit(0);
