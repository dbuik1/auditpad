/* Smoke test — WCAG 2.2 SC 2.5.8 Target Size (Minimum) logic behind the
   target size helper's overlay. Drives ScannerTargetSize directly: size passes,
   the spacing exemption (circle-rect and circle-circle checks, including the
   exact-24px boundary case), the inline exception, the nested/composite
   containment skip, zero-size skipping, failure ordering, aggregate counts on
   a mixed fixture, the exported geometry primitives, and the exceptions
   note. */
'use strict';

const path = require('path');
const ScannerTargetSize = require(path.join(__dirname, '..', 'shared', 'target-size.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

function target(selector, x, y, width, height, extra) {
	return Object.assign({
		selector,
		html: `<a href="#" id="${selector.replace('#', '')}"></a>`,
		rect: { x, y, width, height },
		inline: false,
		tag: 'a',
		role: '',
	}, extra || {});
}

// ---- MIN_TARGET_SIZE ----


// ---- size alone: 24x24 passes, isolated undersized targets are spaced not failed ----

const exactlyMinimum = ScannerTargetSize.evaluateTargets([target('#a24', 0, 0, 24, 24)]);
check('a 24x24 isolated target passes on size alone',
	exactlyMinimum.passedCount === 1 && exactlyMinimum.failures.length === 0 && exactlyMinimum.undersizedButSpaced.length === 0
);

const undersizedIsolated = ScannerTargetSize.evaluateTargets([target('#a23', 0, 0, 23, 24)]);
check('a 23x24 isolated target is undersized but not failed (well spaced)',
	undersizedIsolated.passedCount === 0
	&& undersizedIsolated.failures.length === 0
	&& undersizedIsolated.undersizedButSpaced.length === 1
	&& undersizedIsolated.undersizedButSpaced[0].width === 23
	&& undersizedIsolated.undersizedButSpaced[0].height === 24
);

// ---- two undersized targets side by side: circles intersect, both fail ----

const sideBySide = ScannerTargetSize.evaluateTargets([
	target('#c', 0, 100, 10, 10),
	target('#d', 15, 100, 10, 10),
]);
check('two close undersized targets both fail (circle-circle intersection)',
	sideBySide.failures.length === 2
	&& sideBySide.failures.every(f => f.reason.includes('10×10') && f.reason.includes('24'))
);

// ---- undersized target whose circle clips a neighbouring large target's box ----

const clipsLargeNeighbour = ScannerTargetSize.evaluateTargets([
	target('#small', 200, 100, 10, 10),
	target('#large', 214, 93, 24, 24),
]);
check('an undersized target overlapping a large neighbour\'s box fails',
	clipsLargeNeighbour.failures.length === 1
	&& clipsLargeNeighbour.failures[0].selector === '#small'
	&& clipsLargeNeighbour.failures[0].reason.includes('24')
	&& clipsLargeNeighbour.failures[0].reason !== sideBySide.failures[0].reason
);
check('the large neighbour itself passes on size',
	clipsLargeNeighbour.passedCount === 1
);

// ---- exact 24px boundary: touching exactly does NOT fail ----

const touchingBoundary = ScannerTargetSize.evaluateTargets([
	target('#g', 300, 100, 2, 2),
	target('#h', 324, 100, 2, 2), // centres are exactly 24 CSS px apart
]);
check('targets whose circles touch at exactly 24 px do not fail',
	touchingBoundary.failures.length === 0
	&& touchingBoundary.undersizedButSpaced.length === 2
);

// ---- inline exception: an inline target never fails, even next to a close neighbour ----

const inlineCase = ScannerTargetSize.evaluateTargets([
	target('#inline-one', 5000, 5000, 10, 10, { inline: true }),
	target('#block-one', 5010, 5000, 10, 10),
]);
check('an inline target is never in failures',
	inlineCase.failures.every(f => f.selector !== '#inline-one')
);
check('an inline target is never in undersizedButSpaced either – it is counted separately',
	inlineCase.undersizedButSpaced.every(u => u.selector !== '#inline-one')
);
check('the inline target is counted in inlineExcluded', inlineCase.inlineExcluded === 1);
check('a close non-inline neighbour of an inline target still fails on proximity',
	inlineCase.failures.length === 1 && inlineCase.failures[0].selector === '#block-one'
);

// ---- nested/composite control: containment pair is skipped in the spacing check ----

const nested = ScannerTargetSize.evaluateTargets([
	target('#outer', 400, 100, 40, 40),
	target('#inner', 402, 102, 10, 10),
]);
check('the outer control passes on size', nested.passedCount === 1);
check('the inner control is undersized but does not fail because of its containing outer control',
	nested.failures.length === 0
	&& nested.undersizedButSpaced.length === 1
	&& nested.undersizedButSpaced[0].selector === '#inner'
);

// ---- zero-size targets are skipped entirely ----

const zeroSize = ScannerTargetSize.evaluateTargets([
	target('#zero', 0, 0, 0, 10),
	target('#tiny-h', 0, 0, 10, 0),
]);
check('zero-width and zero-height targets are both skipped',
	zeroSize.skipped === 2
	&& zeroSize.failures.length === 0
	&& zeroSize.undersizedButSpaced.length === 0
	&& zeroSize.passedCount === 0
);

// ---- mixed fixture: failure ordering by page position, and aggregate counts ----

const mixed = ScannerTargetSize.evaluateTargets([
	target('#p2', 4310, 50, 10, 10),               // fails with #p1
	target('#p4', 4090, 20, 10, 10),                // fails with #p3
	target('#p1', 4300, 50, 10, 10),                // fails with #p2
	target('#a-pass', 0, 0, 30, 30),                // passes on size
	target('#p3', 4100, 20, 10, 10),                // fails with #p4
	target('#zero-mixed', 2000, 2000, 0, 10),       // skipped
	target('#inline-mixed', 3000, 3000, 5, 5, { inline: true }), // inline, isolated
	target('#b-spaced', 1000, 1000, 10, 10),        // undersized but spaced
]);

check('mixed fixture: total counts every target passed in',
	mixed.total === 8
);
check('mixed fixture: passedCount is correct',
	mixed.passedCount === 1
);
check('mixed fixture: inlineExcluded is correct',
	mixed.inlineExcluded === 1
);
check('mixed fixture: skipped is correct',
	mixed.skipped === 1
);
check('mixed fixture: undersizedButSpaced is correct',
	mixed.undersizedButSpaced.length === 1 && mixed.undersizedButSpaced[0].selector === '#b-spaced'
);
check('mixed fixture: failures is correct',
	mixed.failures.length === 4
);
check('mixed fixture: bucket sizes add up to the total',
	mixed.passedCount + mixed.inlineExcluded + mixed.skipped + mixed.failures.length + mixed.undersizedButSpaced.length === mixed.total
);
check('mixed fixture: failures are ordered by page position (rect.y then rect.x)',
	mixed.failures.map(f => f.selector).join(',') === '#p4,#p3,#p1,#p2'
);

// ---- geometry primitives, exercised directly ----

check('circleIntersectsRect: circle overlapping a nearby rect intersects',
	ScannerTargetSize.circleIntersectsRect(0, 0, 12, { x: 5, y: 5, width: 10, height: 10 }) === true
);
check('circleIntersectsRect: circle far from a rect does not intersect',
	ScannerTargetSize.circleIntersectsRect(0, 0, 12, { x: 50, y: 50, width: 10, height: 10 }) === false
);
check('circleIntersectsRect: touching exactly at the radius boundary does not count as intersecting',
	ScannerTargetSize.circleIntersectsRect(0, 0, 12, { x: 12, y: 0, width: 10, height: 10 }) === false
);

check('rectContainsRect: a rect fully inside another is contained',
	ScannerTargetSize.rectContainsRect({ x: 0, y: 0, width: 100, height: 100 }, { x: 10, y: 10, width: 20, height: 20 }) === true
);
check('rectContainsRect: a rect extending past its supposed container is not contained',
	ScannerTargetSize.rectContainsRect({ x: 0, y: 0, width: 100, height: 100 }, { x: 90, y: 90, width: 20, height: 20 }) === false
);
check('rectContainsRect: exactly matching edges counts as contained',
	ScannerTargetSize.rectContainsRect({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 }) === true
);

// ---- exceptions note ----

check('notes array is non-empty', mixed.notes.length > 0);
check('notes mention the equivalent-target exception', mixed.notes.some(n => /equivalent/.test(n)));

// ---- automatic scan pseudo-rule ----
// Every scan runs the same geometry and packages failures as an advisory
// needs-review rule in the check-detect axe-rule shape.

check('manualCheckRuleFor returns null with no failures',
	ScannerTargetSize.manualCheckRuleFor({ failures: [] }) === null
	&& ScannerTargetSize.manualCheckRuleFor(null) === null);

const ruleFixture = ScannerTargetSize.manualCheckRuleFor({
	failures: [
		{ selector: '#tiny', html: '<a id="tiny"></a>', width: 16, height: 16, reason: 'The target is 16×16 CSS px and sits closer than 24 px to a neighbouring target.' },
		{ selector: '#small', html: '<a id="small"></a>', width: 20.04, height: 20, reason: '' },
	],
});
check('the pseudo-rule carries the scanner-target-size id and 2.5.8 tags',
	!!ruleFixture && ruleFixture.id === 'scanner-target-size'
	&& ruleFixture.tags.includes('wcag22aa') && ruleFixture.tags.includes('wcag258'));
check('each failure becomes a node with selector, markup and a measured summary',
	ruleFixture.nodes.length === 2
	&& ruleFixture.nodes[0].target[0] === '#tiny'
	&& ruleFixture.nodes[0].failureSummary.includes('16×16')
	&& /closer than 24 px/.test(ruleFixture.nodes[0].failureSummary));
check('dimensions are rounded for reporting', ruleFixture.nodes[1].failureSummary.includes('20×20'));

// The size an auditor reads is in whole CSS pixels; a size just under the
// minimum keeps one decimal rather than reading as the 24 px it fails.
check('a measured size reads in whole pixels',
	ScannerTargetSize.sizeLabel(42.7, 17.2) === '43×17' && ScannerTargetSize.formatDimension(35.6) === '36');
check('a size just under the minimum is never rounded up to it',
	ScannerTargetSize.formatDimension(23.6) === '23.6' && ScannerTargetSize.formatDimension(23.96) === '23.9'
	&& ScannerTargetSize.formatDimension(23.4) === '23' && ScannerTargetSize.formatDimension(24) === '24');
{
	const crowded = ScannerTargetSize.evaluateTargets([target('#x1', 0, 0, 42.7, 17.2), target('#x2', 0, 18, 35.6, 17)]);
	check('each failure carries its size label in whole pixels, and its reason says the same',
		crowded.failures.length === 2 && crowded.failures[0].size === '43×17'
		&& crowded.failures[0].reason.includes('43×17'), JSON.stringify(crowded.failures.map(f => [f.size, f.reason])));
}
// The help text states only what was measured; the exceptions geometry
// cannot see are named once, in the review guidance.
check('the help text states the measurement, not the exceptions',
	/24 by 24 CSS pixels/.test(ruleFixture.help)
	&& !/equivalent/.test(ruleFixture.help) && !/essential/.test(ruleFixture.help));
// Dimension chips use measured label size; the target rectangles stay put.
const labelPositions = ScannerTargetSize.placeDimensionLabels([
	{ x: 90, y: 116, width: 104, height: 28 },
	{ x: 12, y: 116, width: 104, height: 28 },
	{ x: 60, y: 144, width: 94, height: 28 },
	{ x: 285, y: 116, width: 92, height: 28 },
], 320);
check('adjacent and staggered labels clear each other in target order',
	labelPositions[1].x === 12 && labelPositions[1].y === 116
	&& labelPositions[0].x === 90 && labelPositions[0].y > labelPositions[1].y + 28
	&& labelPositions[2].x === 60 && labelPositions[2].y > labelPositions[0].y + 28);
check('a label at the edge shifts inside the viewport without moving down',
	labelPositions[3].y === 116 && labelPositions[3].x + 92 <= 320);

const targetSizeGuidance = require(path.join(__dirname, '..', 'shared', 'review-guidance.js')).REVIEW_GUIDANCE['scanner-target-size'];
check('the review guidance names the undetectable exceptions once',
	/equivalent/.test(targetSizeGuidance.check) && /essential/.test(targetSizeGuidance.check));

const manyFailures = [];
for (let i = 0; i < 25; i++) {
	manyFailures.push({ selector: `#t${i}`, html: '', width: 10, height: 10, reason: 'too small' });
}
const cappedRule = ScannerTargetSize.manualCheckRuleFor({ failures: manyFailures });
check('nodes cap at 20 with the cap stated in the help text',
	cappedRule.nodes.length === 20 && cappedRule.help.startsWith(ruleFixture.help)
	&& cappedRule.help.slice(ruleFixture.help.length).includes('20'));

if (failures) {
	console.error(`${failures} target-size smoke check(s) failed.`);
	process.exit(1);
}
console.log('All target-size smoke checks passed.');
process.exit(0);
