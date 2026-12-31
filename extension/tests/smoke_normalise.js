/* Smoke test — normalisation layer and WCAG mapping.
   Drives ScannerNormalise/ScannerWcag with a representative fake axe result:
   criterion mapping from axe tags, AA filtering, advisory flagging, curated
   description fallback, needs-review separation and criterion grouping. */
'use strict';

const path = require('path');
const ScannerWcag = require(path.join(__dirname, '..', 'shared', 'wcag.js'));
const ScannerNormalise = require(path.join(__dirname, '..', 'shared', 'normalise.js'));
const { DESCRIPTIONS } = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const { RECOMMENDATIONS } = require(path.join(__dirname, '..', 'shared', 'recommendations.js'));
const { REVIEW_GUIDANCE } = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- WCAG tag mapping ----

check('wcag111 tag maps to 1.1.1', ScannerWcag.criterionCodeFromTag('wcag111') === '1.1.1');
check('wcag1410 tag maps to 1.4.10', ScannerWcag.criterionCodeFromTag('wcag1410') === '1.4.10');
check('wcag258 tag maps to 2.5.8', ScannerWcag.criterionCodeFromTag('wcag258') === '2.5.8');
check('non-criterion tags map to nothing', ScannerWcag.criterionCodeFromTag('wcag2aa') === null && ScannerWcag.criterionCodeFromTag('best-practice') === null);

const mapped = ScannerWcag.wcagCriteriaFromTags(['cat.text-alternatives', 'wcag2a', 'wcag111', 'ACT']);
check('tag list maps to Workbench criterion shape', mapped.length === 1 && mapped[0].wcag === '1.1.1' && mapped[0].wcagText === '1.1.1 Non-text Content');

// AAA-only criteria (e.g. 1.4.6 from wcag146) are outside the AA list and drop out.
check('criteria outside the 2.2 AA list are dropped', ScannerWcag.wcagCriteriaFromTags(['wcag146']).length === 0);
check('criteria sort numerically (1.4.3 before 1.4.10)',
	JSON.stringify(ScannerWcag.wcagCriteriaFromTags(['wcag1410', 'wcag143']).map(c => c.wcag)) === JSON.stringify(['1.4.3', '1.4.10']));

// ---- Normalisation ----

const fakeAxeResults = {
	url: 'https://www.example.org/library',
	testEngine: { name: 'axe-core', version: '4.12.1' },
	violations: [
		{
			id: 'image-alt',
			impact: 'critical',
			help: 'Images must have alternate text',
			helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/image-alt',
			tags: ['cat.text-alternatives', 'wcag2a', 'wcag111'],
			nodes: [
				{
					target: ['#hero img'],
					html: '<img src="hero.png">',
					impact: 'critical',
					failureSummary: 'Fix any of the following: Element does not have an alt attribute',
					any: [{ id: 'has-alt', impact: 'critical', message: 'Element does not have an alt attribute', data: null, relatedNodes: [] }],
					all: [],
					none: [],
				},
				{
					target: ['.card > img'],
					html: '<img src="card.png">',
					impact: 'serious',
					failureSummary: 'Fix any of the following: Element has an empty alt attribute',
					any: [{ id: 'non-empty-alt', impact: 'serious', message: 'Element has an empty alt attribute', data: { attribute: 'alt' }, relatedNodes: [{ html: '<span>Card</span>', target: ['#card-title'] }] }],
				},
			],
		},
		{
			id: 'region',
			impact: 'moderate',
			help: 'All page content should be contained by landmarks',
			helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/region',
			tags: ['cat.keyboard', 'best-practice'],
			nodes: [{ target: ['div.header'], html: '<div class="header">' }],
		},
		{
			id: 'made-up-rule',
			impact: 'minor',
			help: 'The color of the centered label has behavior problems',
			helpUrl: '',
			tags: ['wcag2aa', 'wcag143'],
			nodes: [{ target: ['p'], html: '<p>' }],
		},
	],
	incomplete: [
		{
			id: 'color-contrast',
			impact: 'serious',
			help: 'Elements must meet minimum color contrast ratio thresholds',
			helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/color-contrast',
			tags: ['cat.color', 'wcag2aa', 'wcag143'],
			nodes: [{ target: ['a.banner'], html: '<a class="banner">' }],
		},
	],
};

const context = {
	pageUrl: 'https://www.example.org/library',
	pageTitle: 'Library – Example Organisation',
	browser: { name: 'Google Chrome', version: '138.0.0.0' },
	descriptions: DESCRIPTIONS,
	recommendations: RECOMMENDATIONS,
	reviewGuidance: REVIEW_GUIDANCE,
};
const { findings, needsReview } = ScannerNormalise.normaliseAxeResults(fakeAxeResults, context);

check('violations become Scanner findings', findings.length === 3);
check('incomplete results become the needs-review queue', needsReview.length === 1 && needsReview[0].status === 'needsReview');

const imageAlt = findings.find(f => f.ruleId === 'image-alt');
check('curated description is used when available', imageAlt.description === DESCRIPTIONS['image-alt'] && imageAlt.descriptionCurated === true);
check('WCAG criteria carried in Workbench shape', imageAlt.wcagCriteria.length === 1 && imageAlt.wcagCriteria[0].wcagText === '1.1.1 Non-text Content');
check('finding is not advisory when a criterion maps', imageAlt.advisory === false);
check('element list and count are kept in Scanner data', imageAlt.elementCount === 2 && imageAlt.elements[0].target === '#hero img');
check('one finding keeps detector-ordered occurrences with count parity',
	imageAlt.occurrences.length === 2
	&& imageAlt.elementCount === imageAlt.occurrences.length
	&& imageAlt.occurrences[0].target === '#hero img'
	&& imageAlt.occurrences[1].target === '.card > img');
check('elements remains a compatibility alias for the occurrence list', imageAlt.elements === imageAlt.occurrences);
check('finding and occurrences declare the immutable identity contract version',
	imageAlt.identityVersion === ScannerNormalise.IDENTITY_VERSION
	&& imageAlt.occurrences.every(o => o.identityVersion === ScannerNormalise.IDENTITY_VERSION));
check('occurrence ids are immutable-instance identifiers and unique within the finding',
	imageAlt.occurrences[0].id === `${imageAlt.id}-o1`
	&& imageAlt.occurrences[1].id === `${imageAlt.id}-o2`
	&& imageAlt.occurrences[0].id !== imageAlt.occurrences[1].id);
check('occurrence fingerprints are versioned, deterministic target-evidence matches',
	imageAlt.occurrences.every(o => o.fingerprintVersion === ScannerNormalise.OCCURRENCE_FINGERPRINT_VERSION && /^ofp1-[0-9a-f]{16}$/.test(o.fingerprint))
	&& imageAlt.occurrences[0].fingerprint === ScannerNormalise.occurrenceFingerprint(['#hero img'], null, '<img src="hero.png">')
	&& imageAlt.occurrences[0].fingerprint !== imageAlt.occurrences[1].fingerprint);
check('occurrences retain target paths, per-node remediation and detector impact',
	JSON.stringify(imageAlt.occurrences[0].targetPath) === JSON.stringify(['#hero img'])
	&& /does not have an alt/.test(imageAlt.occurrences[0].remediation)
	&& /empty alt/.test(imageAlt.occurrences[1].remediation)
	&& imageAlt.occurrences.every(occurrence => occurrence.remediationKind === 'detector-guidance')
	&& imageAlt.occurrences[0].detectorImpact === 'critical'
	&& imageAlt.occurrences[1].detectorImpact === 'serious');
check('occurrences retain structured axe check evidence without sharing input objects',
	imageAlt.occurrences[0].check.any[0].id === 'has-alt'
	&& imageAlt.occurrences[1].check.any[0].data.attribute === 'alt'
	&& imageAlt.occurrences[1].check.any[0].relatedNodes[0].target[0] === '#card-title'
	&& imageAlt.occurrences[1].check.any !== fakeAxeResults.violations[0].nodes[1].any);
check('occurrence capture starts explicit and empty', imageAlt.occurrences.every(o => o.capture === null));
check('top-document elements carry no frame fallback', imageAlt.elements[0].frame === null);
check('severity kept for UI triage', imageAlt.severity === 'critical');
check('engine and browser tagged on the finding', imageAlt.engine.version === '4.12.1' && imageAlt.browser.name === 'Google Chrome');
check('tool name recorded', imageAlt.tool === 'Auditpad Scanner');
check('page context recorded', imageAlt.pageUrl === 'https://www.example.org/library' && imageAlt.pageTitle.includes('Library'));

check('curated recommendation and example fix attach to the finding',
	imageAlt.recommendation === RECOMMENDATIONS['image-alt'].action
	&& imageAlt.recommendationKind === 'curated-recommendation'
	&& imageAlt.fixExample === RECOMMENDATIONS['image-alt'].example
	&& imageAlt.fixExampleKind === 'general-example');

const region = findings.find(f => f.ruleId === 'region');
check('best-practice rule with no WCAG mapping is advisory', region.advisory === true && region.wcagCriteria.length === 0);
check('uncurated rules leave the recommendation blank for the auditor',
	findings.find(f => f.ruleId === 'made-up-rule').recommendation === ''
	&& findings.find(f => f.ruleId === 'made-up-rule').recommendationKind === null
	&& findings.find(f => f.ruleId === 'made-up-rule').fixExampleKind === null);

const madeUp = findings.find(f => f.ruleId === 'made-up-rule');
check('uncurated rule falls back to axe help text in British English',
	madeUp.descriptionCurated === false
	&& madeUp.description === 'The colour of the centred label has behaviour problems.'
);
// British English doubles the l before -ed and -ing, as American does.
check('fulfill becomes fulfil while fulfilled and fulfilling keep their spelling',
	ScannerNormalise.toBritishEnglish('It fulfills, fulfill, fulfilled and fulfilling.') === 'It fulfils, fulfil, fulfilled and fulfilling.');

const review = needsReview[0];
check('needs-review item keeps its criteria and starts unresolved', review.wcagCriteria[0].wcag === '1.4.3' && review.resolution === null);
check('needs-review item carries its manual-check guidance',
	review.checkGuidance === REVIEW_GUIDANCE['color-contrast'].check
	&& Array.isArray(review.workbenchQuestions));

// ---- Review-only rule demotion (curated extra rules) ----

const experimentalAxeResults = {
	url: 'https://www.example.org/library',
	testEngine: { name: 'axe-core', version: '4.12.1' },
	violations: [
		{
			id: 'p-as-heading',
			impact: 'serious',
			help: 'Styled p elements must not be used as headings',
			helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/p-as-heading',
			tags: ['cat.semantics', 'wcag2a', 'wcag131', 'experimental'],
			nodes: [{ target: ['p.title'], html: '<p class="title">' }],
		},
		{
			id: 'image-alt',
			impact: 'critical',
			help: 'Images must have alternate text',
			helpUrl: '',
			tags: ['wcag2a', 'wcag111'],
			nodes: [{ target: ['img'], html: '<img>' }],
		},
	],
	incomplete: [
		{
			id: 'color-contrast',
			impact: 'serious',
			help: 'Elements must meet minimum color contrast ratio thresholds',
			helpUrl: '',
			tags: ['cat.color', 'wcag2aa', 'wcag143'],
			nodes: [{ target: ['a'], html: '<a>' }],
		},
	],
};

const demoted = ScannerNormalise.normaliseAxeResults(experimentalAxeResults,
	Object.assign({}, context, { reviewRuleIds: ['p-as-heading'] }));
check('review-only rule violations are demoted to needs-review',
	demoted.findings.length === 1
	&& demoted.findings[0].ruleId === 'image-alt'
	&& demoted.needsReview.length === 2
	&& demoted.needsReview.some(f => f.ruleId === 'p-as-heading' && f.status === 'needsReview'));
const demotedItem = demoted.needsReview.find(f => f.ruleId === 'p-as-heading');
check('demoted item carries guidance, criteria and an unresolved start',
	demotedItem.checkGuidance === REVIEW_GUIDANCE['p-as-heading'].check
	&& demotedItem.wcagCriteria[0].wcag === '1.3.1'
	&& demotedItem.resolution === null);
const undemoted = ScannerNormalise.normaliseAxeResults(experimentalAxeResults, context);
check('without reviewRuleIds the same violations stay violations',
	undemoted.findings.length === 2 && undemoted.needsReview.length === 1);

// ---- Cross-frame elements (all-frames scanning) ----

const frameAxeResults = {
	url: 'https://www.example.org/pay',
	testEngine: { name: 'axe-core', version: '4.12.1' },
	violations: [
		{
			id: 'button-name',
			impact: 'critical',
			help: 'Buttons must have discernible text',
			helpUrl: '',
			tags: ['wcag2a', 'wcag412'],
			// A multi-step axe target path: each step is a selector within
			// the next frame document — the element lives inside an iframe.
			nodes: [{ target: ['iframe#payment', 'button.pay'], html: '<button class="pay">' }],
		},
	],
	incomplete: [],
};
const frameResult = ScannerNormalise.normaliseAxeResults(frameAxeResults, context);
const frameElement = frameResult.findings[0].elements[0];
check('frame elements keep the joined path as their display target', frameElement.target === 'iframe#payment button.pay');
check('frame elements retain the detector target path',
	JSON.stringify(frameElement.targetPath) === JSON.stringify(['iframe#payment', 'button.pay']));
check('frame elements expose the containing frame for capture fallback', frameElement.frame === 'iframe#payment');

const repeatedResult = ScannerNormalise.normaliseAxeResults(fakeAxeResults, context);
check('rescans mint new immutable ids while retaining stable occurrence fingerprints',
	repeatedResult.findings[0].id !== imageAlt.id
	&& repeatedResult.findings[0].occurrences[0].id !== imageAlt.occurrences[0].id
	&& repeatedResult.findings[0].occurrences[0].fingerprint === imageAlt.occurrences[0].fingerprint);

// The role and name the page read ride on the occurrence without touching
// the fingerprint that stored decisions match on.
const announcedResults = JSON.parse(JSON.stringify(fakeAxeResults));
announcedResults.violations[0].nodes[0].announced = { role: 'IMG', name: '  ' };
announcedResults.violations[0].nodes[1].announced = { role: '', name: 'Ignored' };
const announcedOccurrences = ScannerNormalise.normaliseAxeResults(announcedResults, context).findings[0].occurrences;
check('the role and name a node carries land on its occurrence, a node with no role keeps none',
	JSON.stringify(announcedOccurrences[0].announced) === JSON.stringify({ role: 'img', name: '' })
	&& !('announced' in announcedOccurrences[1]));
check('the role and name leave every occurrence fingerprint as it is',
	announcedOccurrences.every((o, i) => o.fingerprint === imageAlt.occurrences[i].fingerprint));

// ---- Page-level target detection ----

check('html/head/meta targets are page-level',
	ScannerNormalise.isPageLevelSelector('html')
	&& ScannerNormalise.isPageLevelSelector('meta[name="viewport"]')
	&& ScannerNormalise.isPageLevelSelector('title')
	&& ScannerNormalise.isPageLevelSelector('head > meta'));
check('ordinary element targets are not page-level',
	!ScannerNormalise.isPageLevelSelector('#hero img')
	&& !ScannerNormalise.isPageLevelSelector('body > main')
	&& !ScannerNormalise.isPageLevelSelector('.header'));

// ---- Criterion grouping ----

const groups = ScannerNormalise.groupFindingsByCriterion(findings);
check('groups are criterion-led with advisory last',
	groups.length === 3
	&& groups[0].wcag === '1.1.1'
	&& groups[1].wcag === '1.4.3'
	&& groups[2].advisory === true
);
check('advisory group carries a label and no criterion', groups[2].wcag === null && typeof groups[2].wcagText === 'string' && groups[2].wcagText.trim() !== '');

if (failures) {
	console.error(`${failures} normalisation smoke check(s) failed.`);
	process.exit(1);
}
console.log('All normalisation smoke checks passed.');
process.exit(0);
