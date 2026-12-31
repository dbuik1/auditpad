/* Smoke test — the manual test helper logic. Drives ScannerHelpers
   directly: helper definitions and question mappings, the text-spacing
   override CSS, the helper finding builder (which must produce the exact
   Scanner finding shape so downstream rendering, capture and export need
   no special cases), tab-stop sequence analysis, and the export contract —
   helper findings must export through buildScannerExport as ordinary
   findings. No ZOOM-based reflow assistant (helper id 'reflow') and no
   helper check-pointer flow exist; this smoke pins their absence.
   The id 'reflow320' is a different helper — the manual 320 px reflow
   walkthrough, built on a resized window rather than tab zoom, and covered
   by smoke_reflow320_helper.js. */
'use strict';

const path = require('path');
const ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- Definitions ----

check('the zoom-based reflow assistant stays removed', !ScannerHelpers.helperById('reflow') && !ScannerHelpers.HELPER_ORDER.includes('reflow'));
check('the check-pointer builder stays removed', typeof ScannerHelpers.buildHelperCheck === 'undefined');
check('every ordered helper resolves', ScannerHelpers.HELPER_ORDER.every(id => ScannerHelpers.helperById(id)));
check('every helper has at least one finding preset', ScannerHelpers.HELPER_ORDER.every(id => ScannerHelpers.helperById(id).findingPresets.length >= 1));

const recordedStops = [1, 2, 3, 4].map(order => ({ order }));
check('removing a range keeps its inclusive original numbers without mutating the evidence',
	JSON.stringify(ScannerHelpers.removeTabStopRange(recordedStops, [1], 2, 3)) === '[1,2,3]'
	&& recordedStops.length === 4 && !recordedStops.some(stop => 'removed' in stop));
check('reversed, fractional and out-of-range intervals are refused',
	[[3, 2], [1.5, 3], [5, 6]].every(([from, to]) => ScannerHelpers.removeTabStopRange(recordedStops, [], from, to) === null));

// ---- Page inspectors ----

const H = ScannerHelpers;
// First match over HELPER_ORDER, as the panel's launch resolves it.
const claimOf = id => H.HELPER_ORDER.find(helperId => H.helperById(helperId).questions.includes(id));
check('each inspector claims its WCAG question',
	claimOf('q-p2-tooltips') === 'hoverContent'
	&& claimOf('q-p2-char-key-shortcuts') === 'charKeys'
	&& claimOf('q-p4-table-headers') === 'tables'
	&& ['q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript', 'q-p5-audio-control'].every(id => claimOf(id) === 'media')
	&& claimOf('q-p2-status-messages') === 'liveRegions'
	&& claimOf('q-p5-multiple-ways') === 'multipleWays');
check('a live stream is not claimed – the markup cannot say whether it is live', !claimOf('q-p5-captions-live'));
const inspectorIds = ['structure', 'hoverContent', 'charKeys', 'tables', 'media', 'liveRegions', 'multipleWays'];
check('every inspector writes its own ledger rule and resolves back from it',
	inspectorIds.every(id => H.helperById(id).ledgerRule && H.helperForLedgerRule(H.helperById(id).ledgerRule).id === id)
	&& new Set(inspectorIds.map(id => H.helperById(id).ledgerRule)).size === inspectorIds.length);
check('every flag preset names a preset the helper defines',
	inspectorIds.every(id => Object.values(H.helperById(id).flagPresets || {}).every(presetId => H.presetFor(id, presetId))));
check('live regions are advisory only and recommend no preset', Object.keys(H.helperById('liveRegions').flagPresets).length === 0);

const flagTypes = analysis => analysis.items.flatMap(item => item.flags.map(flag => flag.type));
const rect = (x, y, width, height) => ({ x, y, width, height });

const order = H.analyseReadingOrder({ blocks: [
	{ selector: '#a', tag: 'p', text: 'First', rect: rect(0, 0, 400, 20) },
	{ selector: '#b', tag: 'p', text: 'Second', rect: rect(0, 40, 400, 20) },
	{ selector: '#c', tag: 'p', text: 'Up', rect: rect(0, 0, 400, 10), reordered: true },
	{ selector: '#d', tag: 'p', text: 'Next column', rect: rect(500, 0, 400, 20) },
], total: 4 });
check('reading order flags a block read after one below it in the same column', order.items[2].flags.some(f => f.type === 'reads-upward'));
check('reading order flags CSS reordering', order.items[2].flags.some(f => f.type === 'css-reordered'));
check('reading order leaves ordinary flow and a move to the next column unflagged',
	!order.items[1].flags.length && !order.items[3].flags.length && order.flaggedCount === 1);
const sideways = H.analyseReadingOrder({ blocks: [
	{ selector: '#r', rect: rect(300, 0, 100, 20) }, { selector: '#l', rect: rect(0, 0, 100, 20) },
] });
check('reading order flags a block read backwards on the same line', flagTypes(sideways).includes('reads-backwards'));
check('right-to-left pages read right to left without a flag',
	!flagTypes(H.analyseReadingOrder({ rtl: true, blocks: [{ rect: rect(300, 0, 100, 20) }, { rect: rect(0, 0, 100, 20) }] })).length);
check('structure evidence routes to the reading-order analysis',
	H.analyseHelperEvidence('structure', { readingOrder: { blocks: [] } }).count === 0);

const hover = H.analyseHoverContent({
	candidates: [
		{ selector: '#t1', tag: 'button', name: 'Help', kind: 'tooltip', focusable: true },
		{ selector: '#t2', tag: 'abbr', name: 'WCAG', kind: 'title', focusable: false },
		{ selector: '#t3', tag: 'span', name: 'CSS only', kind: 'popup', focusable: true },
	],
	probes: [
		{ selector: '#t1', appearedOnHover: true, appearedOnFocus: false, dismissedByEscape: false, staysOnPointerMove: false },
		{ selector: '#t3', appearedOnHover: false, appearedOnFocus: false },
	],
});
check('hover probe flags hover-only, no Escape and not hoverable', ['hover-only', 'no-escape', 'not-hoverable'].every(type => hover.items[0].flags.some(f => f.type === type)));
check('a title-only tooltip is flagged without a probe', hover.items[1].flags.some(f => f.type === 'title-only'));
check('triggers the probe could not open get a by-hand note', hover.notes.some(note => /\b1\b/.test(note)));
check('hover flags recommend their presets',
	JSON.stringify(H.inspectorRecommendedPresets('hoverContent', hover)) === JSON.stringify(['hover-not-on-focus', 'hover-not-dismissible', 'hover-not-hoverable']));

const keys = H.analyseCharKeys({ probed: true,
	keys: [{ key: 's', effects: ['prevented', 'focus'] }, { key: 'x', effects: [] }],
	accesskeys: [{ selector: '#k1', key: 'H', name: 'Home' }, { selector: '#k2', key: 'h', name: 'Help' }, { selector: '#k3', key: 'c', name: 'Contact' }],
});
check('a key that acts is flagged under 2.1.4 and a quiet key is not listed',
	keys.items.filter(item => item.flags.some(f => f.type === 'key-acts' && f.wcag === '2.1.4')).length === 1
	&& !keys.items.some(item => /“x”/.test(item.label)));
check('access keys are listed, duplicates flagged regardless of case',
	keys.items.filter(item => item.flags.some(f => f.type === 'duplicate-accesskey')).length === 2 && keys.items.length === 4);
check('a quiet probe says so', H.analyseCharKeys({ probed: true, keys: [{ key: 'a', effects: [] }] }).notes.length === 1);

const tables = H.analyseTables({ tables: [
	{ selector: '#t1', rows: 3, cols: 3, thCount: 0 },
	{ selector: '#t2', rows: 3, cols: 3, thCount: 3, cellsChecked: 6, cellsWithoutHeaders: 2, brokenHeadersRefs: 1, emptyHeaderCount: 1,
		sample: [{ cell: '10', headers: ['Price'] }] },
	{ selector: '#t3', rows: 2, cols: 2, thCount: 1, presentational: true },
	{ selector: '#t4', rows: 2, cols: 2, thCount: 0, presentational: true },
	{ selector: '#t5', rows: 1, cols: 4, thCount: 0 },
] });
check('a grid with no header cells is flagged', flagTypes({ items: [tables.items[0]] }).join() === 'no-header-cells');
check('untied, broken and empty headers are flagged', ['cells-without-headers', 'broken-headers-reference', 'empty-header'].every(type => tables.items[1].flags.some(f => f.type === type)));
check('the table shows cells read with their headers', /Price/.test(tables.items[1].detail));
check('a layout table with headers is flagged, a plain one is not', tables.items[2].flags.some(f => f.type === 'layout-has-headers') && !tables.items[3].flags.length);
check('a single-row table is not flagged as missing headers', !tables.items[4].flags.length);

const media = H.analyseMedia({ items: [
	{ selector: 'video', kind: 'video', autoplay: true, muted: false, captionTracks: 0, descriptionTracks: 0, transcriptNearby: false },
	{ selector: 'video.m', kind: 'video', autoplay: true, muted: true, captionTracks: 1, descriptionTracks: 1, transcriptNearby: true },
	{ selector: 'iframe', kind: 'embed', transcriptNearby: true },
] });
check('media flags autoplay with sound, missing tracks and no transcript',
	['autoplay-sound', 'no-caption-track', 'no-description-track', 'no-transcript-nearby'].every(type => media.items[0].flags.some(f => f.type === type)));
check('muted autoplay with tracks and a transcript is not flagged', !media.items[1].flags.length);
check('an embedded player points at its own settings', media.items[2].flags.some(f => f.type === 'embedded-player'));

const live = H.analyseLiveRegions({
	regions: [{ selector: '#s', role: 'status', live: 'polite', text: '' }, { selector: '#x', live: 'assertive', text: 'Now' }],
	events: [{ selector: '#n', text: 'Saved', inRegion: false, looksLikeStatus: true }, { selector: '#s', text: '3 results', inRegion: true, looksLikeStatus: true }],
});
check('an empty live region is never flagged', !live.items[0].flags.length);
check('an assertive region is flagged for review', live.items[1].flags.some(f => f.type === 'assertive'));
check('a status-like message outside any region is flagged under 4.1.3, one inside is not',
	live.items[2].flags.some(f => f.type === 'outside-live-region' && f.wcag === '4.1.3') && !live.items[3].flags.length);
check('live regions recommend no preset', H.inspectorRecommendedPresets('liveRegions', live).length === 0);

const ways = H.analyseMultipleWays({
	'p1': { url: 'https://example.test/', multipleWays: { navigation: 1, search: true, breadcrumb: true } },
	'p2': { url: 'https://example.test/a', consistency: { title: 'A', ways: { navigation: 1, breadcrumb: true } } },
	'p3': { url: 'https://example.test/b' },
});
check('a page with two ways is not flagged', !ways.items[0].flags.length);
check('a breadcrumb is listed but not counted as a way',
	ways.items[1].flags.some(f => f.type === 'fewer-than-two-ways') && /breadcrumb/.test(ways.items[1].detail));
check('ways fall back to the record a scan kept, and carry the page', ways.items[1].pageKey === 'p2' && ways.items[1].label === 'A');
check('an unrecorded page is named in a note, not listed', ways.items.length === 2 && ways.notes.some(note => /\b1\b/.test(note)));

const rule = H.helperAdvisoryRule('tables', tables);
check('the advisory rule carries one untagged node per flagged item',
	rule && rule.id === 'scanner-table-structure' && Array.isArray(rule.tags) && rule.tags.length === 0
	&& rule.nodes.length === tables.flaggedCount && rule.nodes[0].target[0] === '#t1');
check('an analysis with nothing flagged writes no rule', H.helperAdvisoryRule('tables', H.analyseTables({ tables: [] })) === null);
check('a helper without a ledger rule writes no rule', H.helperAdvisoryRule('tabStops', tables) === null);
const many = H.analyseTables({ tables: Array.from({ length: 60 }, (_, i) => ({ selector: `#t${i}`, rows: 2, cols: 2, thCount: 0 })) });
check('the advisory rule caps its nodes', H.helperAdvisoryRule('tables', many).nodes.length === 40);
check('tab stops map to the keyboard questions', ScannerHelpers.helperById('tabStops').questions.includes('q-p2-focus-order') && ScannerHelpers.helperById('tabStops').questions.includes('q-p2-focus-visible'));
check('tab stops also claim the 2.4.11 and 3.2.1 checks their obscured and on-focus signals cover',
	ScannerHelpers.helperById('tabStops').questions.includes('q-p2-focus-not-obscured')
	&& ScannerHelpers.helperById('tabStops').questions.includes('q-p2-context-on-focus')
	&& ['2.4.11', '3.2.1'].every(code => ScannerHelpers.helperById('tabStops').wcag.includes(code)));
check('target size maps to the 2.5.8 target-size question', JSON.stringify(ScannerHelpers.helperById('targetSize').questions) === JSON.stringify(['q-p2-target-size']));
check('text spacing maps to the 1.4.12 text-spacing question', JSON.stringify(ScannerHelpers.helperById('textSpacing').questions) === JSON.stringify(['q-p3-text-spacing']));
check('the 320 px walkthrough maps to the reflow question', JSON.stringify(ScannerHelpers.helperById('reflow320').questions) === JSON.stringify(['q-p3-reflow']));

// ---- Structure review mapping ----
// The collector walks headings and landmarks only, so the outline and the
// landmark records are evidence for the two screen-reader structure checks
// and the three page-structure checks below — and for nothing else.
const structureHelper = ScannerHelpers.helperById('structure');
check('the structure review maps to the screen-reader and page-structure checks it collects evidence for',
	JSON.stringify(structureHelper.questions) === JSON.stringify([
		'q-p4-jaws-headings',
		'q-p4-jaws-logical-order',
		'q-p4-heading-markup',
		'q-p4-landmarks',
		'q-p4-descriptive-headings-labels',
	]));
check('the structure review claims neither the list nor the table check (it collects neither)',
	!structureHelper.questions.includes('q-p4-list-markup')
	&& !structureHelper.questions.includes('q-p4-table-headers'));

// ---- Site-wide consistency mapping ----
// One claimed check per criterion the cross-sample analysis compares, so a
// navigation or title finding points at its own check rather than at help.
check('site-wide consistency maps to one check per criterion it compares',
	JSON.stringify(ScannerHelpers.HELPERS.consistency.questions) === JSON.stringify([
		'q-p1-page-title',
		'q-p5-consistent-navigation',
		'q-p5-consistent-identification',
		'q-p5-help-section',
	]));

// ---- Contrast eyedropper helper ----

const eyedropperHelper = ScannerHelpers.helperById('contrastEyedropper');
check('the contrast eyedropper resolves with its title and both contrast criteria',
	!!eyedropperHelper && !!eyedropperHelper.title
	&& JSON.stringify(eyedropperHelper.wcag) === JSON.stringify(['1.4.3', '1.4.11']));
const EYEDROPPER_QUESTIONS = ['q-p1-text-contrast', 'q-p1-non-text-contrast', 'q-p2-error-contrast'];
check('the contrast eyedropper claims both general contrast checks and the error-contrast check',
	JSON.stringify(eyedropperHelper.questions) === JSON.stringify(EYEDROPPER_QUESTIONS));
// findHelperForQuestion is first-match over HELPER_ORDER, so a claim only
// reaches this card when no earlier helper claims the same question.
const eyedropperShadowed = EYEDROPPER_QUESTIONS.filter(questionId => ScannerHelpers.HELPER_ORDER
	.slice(0, ScannerHelpers.HELPER_ORDER.indexOf('contrastEyedropper'))
	.some(id => ScannerHelpers.helperById(id).questions.includes(questionId)));
check('no earlier helper claims any of the eyedropper questions (first-match launch resolves here)',
	eyedropperShadowed.length === 0);
// The panel's findHelperForQuestion, replicated: each claimed question must
// resolve to this helper's own card.
const findHelperForQuestion = questionId => ScannerHelpers.HELPER_ORDER
	.map(id => ScannerHelpers.helperById(id))
	.find(def => Array.isArray(def.questions) && def.questions.includes(questionId)) || null;
check('each claimed question launches the contrast eyedropper',
	EYEDROPPER_QUESTIONS.every(questionId => {
		const resolved = findHelperForQuestion(questionId);
		return resolved && resolved.id === 'contrastEyedropper';
	}));
// q-p2-focus-visible is 1.4.11's other mapped question and belongs to the
// tab-stop helper; claiming it here would shadow that helper's own card.
// q-p3-ios-contrast is an iOS Increased Contrast setting, which nothing here
// measures, so no helper claims it.
check('the contrast eyedropper leaves the focus-visible question to the tab-stop helper',
	!eyedropperHelper.questions.includes('q-p2-focus-visible')
	&& ScannerHelpers.helperById('tabStops').questions.includes('q-p2-focus-visible'));
check('the contrast eyedropper claims no iOS contrast question',
	!eyedropperHelper.questions.includes('q-p3-ios-contrast')
	&& findHelperForQuestion('q-p3-ios-contrast') === null);
const eyedropperPresetCodes = {};
eyedropperHelper.findingPresets.forEach(p => { eyedropperPresetCodes[p.id] = p.wcag; });
check('the eyedropper carries the text and non-text presets on their own criteria',
	eyedropperHelper.findingPresets.length === 2
	&& JSON.stringify(eyedropperPresetCodes['text-contrast-low']) === JSON.stringify(['1.4.3'])
	&& JSON.stringify(eyedropperPresetCodes['nontext-contrast-low']) === JSON.stringify(['1.4.11']));
check('every eyedropper preset carries a curated description, imperative recommendation and Understanding link',
	eyedropperHelper.findingPresets.every(p => p.description && /^Ensure /.test(p.recommendation) && /w3\.org\/WAI\/WCAG22\/Understanding\//.test(p.helpUrl)));
check('eyedropper preset labels follow the "<sentence> (code)" convention',
	eyedropperHelper.findingPresets.every(p => /\((?:1\.4\.3|1\.4\.11)\)$/.test(p.label)));
// A measurement is evidence, never a verdict: no preset text claims the page
// fails, and no threshold is asserted as the one that applies.
check('no eyedropper preset description states an outcome the measurement cannot know',
	eyedropperHelper.findingPresets.every(p => !/\bfails\b|\bpasses\b/i.test(p.description)));

// The eyedropper flows through the same builder as every other helper — the
// one-evidence contract.
const eyedropperFinding = ScannerHelpers.buildHelperFinding({
	helperId: 'contrastEyedropper',
	presetId: 'text-contrast-low',
	description: 'Body text is too pale against the page background.\n\nEyedropper measurement: #a5a5a5 against #ffffff – contrast 2.5:1.',
	pageUrl: 'https://www.example.org/library',
	pageTitle: 'Library',
});
check('an eyedropper finding is an ordinary source-helper violation',
	eyedropperFinding.status === 'violation' && eyedropperFinding.source === 'helper'
	&& eyedropperFinding.helperId === 'contrastEyedropper' && eyedropperFinding.advisory === false
	&& eyedropperFinding.severity === null);
check('an eyedropper finding rule id is namespaced', eyedropperFinding.ruleId === 'helper-text-contrast-low');
check('an eyedropper finding carries 1.4.3 with its catalogue text',
	eyedropperFinding.wcagCriteria.length === 1 && eyedropperFinding.wcagCriteria[0].wcag === '1.4.3'
	&& /Contrast/.test(eyedropperFinding.wcagCriteria[0].wcagText));
check('the auditor-edited measurement travels in the description',
	/#a5a5a5 against #ffffff/.test(eyedropperFinding.description) && eyedropperFinding.descriptionCurated === true);
const nonTextFinding = ScannerHelpers.buildHelperFinding({
	helperId: 'contrastEyedropper',
	presetId: 'nontext-contrast-low',
	pageUrl: 'https://www.example.org/library',
});
check('the non-text preset carries 1.4.11', nonTextFinding.wcagCriteria.length === 1 && nonTextFinding.wcagCriteria[0].wcag === '1.4.11');
check('an eyedropper finding carries the helper question mapping',
	JSON.stringify(nonTextFinding.workbenchQuestions) === JSON.stringify(EYEDROPPER_QUESTIONS));
check('an eyedropper finding needs no element evidence', nonTextFinding.elements.length === 0 && nonTextFinding.elementCount === 0);

// ---- Dialog focus check helper ----

const dialogHelper = ScannerHelpers.helperById('dialog');
check('the dialog helper resolves with its title and criteria', !!dialogHelper && !!dialogHelper.title && JSON.stringify(dialogHelper.wcag) === JSON.stringify(['2.4.3', '2.1.2']));
check('the dialog helper claims only the keyboard-trap question (first-match collision rule)', JSON.stringify(dialogHelper.questions) === JSON.stringify(['q-p2-keyboard-trap']));
const dialogPresetCodes = {};
dialogHelper.findingPresets.forEach(p => { dialogPresetCodes[p.id] = p.wcag; });
check('the dialog helper carries the four presets with the right criteria', dialogHelper.findingPresets.length === 4
	&& JSON.stringify(dialogPresetCodes['dialog-focus-not-moved']) === JSON.stringify(['2.4.3'])
	&& JSON.stringify(dialogPresetCodes['dialog-focus-escapes']) === JSON.stringify(['2.4.3'])
	&& JSON.stringify(dialogPresetCodes['dialog-no-escape']) === JSON.stringify(['2.1.2'])
	&& JSON.stringify(dialogPresetCodes['dialog-focus-lost']) === JSON.stringify(['2.4.3']));
check('every dialog preset carries a curated description, imperative recommendation and Understanding link',
	dialogHelper.findingPresets.every(p => p.description && /^Ensure /.test(p.recommendation) && /w3\.org\/WAI\/WCAG22\/Understanding\//.test(p.helpUrl)));
check('dialog preset labels follow the "<sentence> (code)" convention',
	dialogHelper.findingPresets.every(p => /\((?:2\.4\.3|2\.1\.2)\)$/.test(p.label)));

// Question ids must exist in the Workbench's checklistConfig — validated the
// same way smoke_review_guidance.js validates its mappings, against the shared
// question bank (byte-identical to the root copy per smoke_question_bank_sync.js).
const { checklistConfig } = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
const questionIds = new Set();
Object.values(checklistConfig).flat().forEach(q => {
	if (q && typeof q.id === 'string') questionIds.add(q.id);
	if (q && q.subQuestion && typeof q.subQuestion.id === 'string') questionIds.add(q.subQuestion.id);
});
const allHelperQuestions = ScannerHelpers.HELPER_ORDER.flatMap(id => ScannerHelpers.helperById(id).questions)
	.concat(ScannerHelpers.HELPERS.consistency.questions);
check('every helper question id exists in the Workbench checklist', allHelperQuestions.every(q => questionIds.has(q)));

// A helper's launch button resolves by first match over HELPER_ORDER, so two
// ordered helpers claiming the same question would hide one card behind the
// other. (Consistency is not in HELPER_ORDER and never competes for a card.)
const orderedClaims = ScannerHelpers.HELPER_ORDER.flatMap(id => ScannerHelpers.helperById(id).questions);
check('no two ordered helpers claim the same question',
	orderedClaims.length === new Set(orderedClaims).size);

// A claimed question is a promise that the Scanner gathers evidence for that
// check, which is exactly what the bank's 'assisted' taxonomy records.
const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
check('every question a helper claims is labelled assisted in the question bank',
	allHelperQuestions.every(q => ScannerGuided.checkTaxonomy(q) === 'assisted'));

// ---- Per-stop flags (the on-page badges) ----
// The recording frame badges a stop from stopFlags(stop, null); the panel's
// analysis passes the previous stop. Both must agree on everything except the
// visual jump, which only a known previous stop can raise.
const flagStop = { order: 2, selector: '#b', tag: 'button', name: '', rect: { x: 0, y: 10, width: 10, height: 10 }, focusStyleChanged: false, domBackwards: false, obscured: 'full', urlChanged: true, domChanged: false, unrequestedFocus: false };
const prevStop = { order: 1, selector: '#a', tag: 'a', name: 'A', rect: { x: 0, y: 900, width: 10, height: 10 } };
const alone = ScannerHelpers.stopFlags(flagStop, null).map(f => f.type);
check('stopFlags raises the single-stop flags without a previous stop',
	JSON.stringify(alone) === JSON.stringify(['no-visible-focus', 'unnamed', 'focus-obscured-full', 'url-changed']));
const withPrev = ScannerHelpers.analyseTabStops([prevStop, flagStop]).stops[1].flags.map(f => f.type);
check('the sequence analysis adds the visual jump on top of the same flags',
	JSON.stringify(withPrev) === JSON.stringify(['no-visible-focus', 'unnamed', 'visual-jump', 'focus-obscured-full', 'url-changed']));
check('a clean stop carries no flags', ScannerHelpers.stopFlags(prevStop, null).length === 0);

// Focus that left the page, or wrapped from the last stop to the first, comes
// back wherever the browser puts it: neither jump flag applies to that move.
{
	const last = { order: 5, selector: 'footer a', tag: 'a', name: 'Privacy', rect: { x: 0, y: 1400, width: 60, height: 20 }, focusStyleChanged: true };
	const wrapped = { order: 6, selector: 'a.skip', tag: 'a', name: 'Skip to content', rect: { x: 0, y: 0, width: 120, height: 30 }, focusStyleChanged: true, domBackwards: true, returnedFromOutside: true };
	const wrappedFlags = ScannerHelpers.analyseTabStops([last, wrapped]).stops[1].flags.map(f => f.type);
	check('a stop focus returned to from outside the page raises neither jump flag', wrappedFlags.length === 0, JSON.stringify(wrappedFlags));
	const jumped = Object.assign({}, wrapped, { returnedFromOutside: false });
	const jumpFlags = ScannerHelpers.analyseTabStops([last, jumped]).stops[1].flags;
	check('the same move within the page is still an order jump', jumpFlags.some(f => f.type === 'order-jump'));
	check('the order-jump message is in sentence case, with no shouted words',
		jumpFlags.filter(f => f.type === 'order-jump').every(f => !/\b[A-Z]{3,}\b/.test(f.message)), jumpFlags.map(f => f.message).join(' '));
	const backUp = Object.assign({}, wrapped, { domBackwards: false });
	check('a stop focus returned to from outside raises no visual jump either',
		ScannerHelpers.analyseTabStops([last, backUp]).stops[1].flags.length === 0);
	const noName = ScannerHelpers.presetForFlagType('unnamed');
	check('an unnamed stop recommends the accessible-name finding under 4.1.2',
		!!noName && noName.id === 'control-no-name' && JSON.stringify(noName.wcag) === JSON.stringify(['4.1.2'])
		&& /\(4\.1\.2\)$/.test(noName.label) && /^Ensure /.test(noName.recommendation)
		&& noName.helpUrl === 'https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html'
		&& ScannerHelpers.helperById('tabStops').wcag.includes('4.1.2'));
}

// ---- Text-spacing override ----

const css = ScannerHelpers.textSpacingCss();
check('spacing CSS carries all four 1.4.12 metrics', css.includes('line-height: 1.5') && css.includes('letter-spacing: 0.12em') && css.includes('word-spacing: 0.16em') && css.includes('margin-bottom: 2em'));
check('spacing CSS is forced with !important', /line-height: 1.5 !important/.test(css));

// ---- Finding builder ----

const context = { pageUrl: 'https://www.example.org/library', pageTitle: 'Library', browser: { name: 'Google Chrome', version: '138' } };
const finding = ScannerHelpers.buildHelperFinding(Object.assign({
	helperId: 'targetSize',
	presetId: 'small-targets',
	elements: [{ target: '#toolbar a:nth-of-type(3)', html: '<a href="/x">✕</a>', summary: 'The target is 18×18 CSS px…' }],
}, context));
check('helper finding is a violation with source helper', finding.status === 'violation' && finding.source === 'helper');
check('helper finding rule id is namespaced', finding.ruleId === 'helper-small-targets');
check('helper finding carries the preset criterion', finding.wcagCriteria.length === 1 && finding.wcagCriteria[0].wcag === '2.5.8' && /Target Size/.test(finding.wcagCriteria[0].wcagText));
check('helper finding carries the preset recommendation', /24 by 24/.test(finding.recommendation));
check('helper finding keeps the element evidence', finding.elements.length === 1 && finding.elements[0].target === '#toolbar a:nth-of-type(3)');
check('helper finding is not advisory and has no severity', finding.advisory === false && finding.severity === null);
check('helper finding page context recorded', finding.pageUrl === context.pageUrl && finding.pageTitle === 'Library');
const edited = ScannerHelpers.buildHelperFinding(Object.assign({ helperId: 'textSpacing', presetId: 'spacing-breaks', description: '  Custom wording.  ' }, context));
check('auditor-edited description wins over the preset', edited.description === 'Custom wording.');
let threw = false;
try { ScannerHelpers.buildHelperFinding({ helperId: 'tabStops', presetId: 'nope' }); } catch (err) { threw = true; }
check('unknown preset throws', threw);

// A dialog preset flows through the same builder as every other helper
// failure — the one evidence contract.
const dialogFinding = ScannerHelpers.buildHelperFinding(Object.assign({
	helperId: 'dialog',
	presetId: 'dialog-focus-escapes',
	elements: [{ target: 'div#cookie-dialog', html: '<div id="cookie-dialog" role="dialog">', summary: 'Cookie settings dialog open' }],
}, context));
check('dialog finding rule id is namespaced', dialogFinding.ruleId === 'helper-dialog-focus-escapes');
check('dialog finding is a violation with source helper', dialogFinding.status === 'violation' && dialogFinding.source === 'helper' && dialogFinding.helperId === 'dialog');
check('dialog finding carries the preset criterion', dialogFinding.wcagCriteria.length === 1 && dialogFinding.wcagCriteria[0].wcag === '2.4.3' && /Focus Order/.test(dialogFinding.wcagCriteria[0].wcagText));
check('dialog finding carries the helper question mapping', JSON.stringify(dialogFinding.workbenchQuestions) === JSON.stringify(['q-p2-keyboard-trap']));
check('dialog finding keeps the dialog element evidence', dialogFinding.elements.length === 1 && dialogFinding.elements[0].target === 'div#cookie-dialog');

// ---- dialogRecommendedPresets (dialog evidence → recommended presets) ----

const drp = ScannerHelpers.dialogRecommendedPresets;
check('focus not inside recommends focus-not-moved', JSON.stringify(drp({ focusInside: false })) === JSON.stringify(['dialog-focus-not-moved']));
check('an unchecked focusInside recommends nothing', drp({}).length === 0 && drp({ focusInside: null }).length === 0 && drp({ focusInside: true }).length === 0);
check('outside stops recommend focus-escapes', JSON.stringify(drp({ stopsOutside: [{ selector: 'a.behind' }] })) === JSON.stringify(['dialog-focus-escapes']));
check('an empty or malformed stopsOutside recommends nothing', drp({ stopsOutside: [] }).length === 0 && drp({ stopsOutside: 'a.behind' }).length === 0);
check('still open after the close check recommends no-escape', JSON.stringify(drp({ closedChecked: true, stillOpen: true })) === JSON.stringify(['dialog-no-escape']));
check('closed with focus on the body recommends focus-lost', JSON.stringify(drp({ closedChecked: true, stillOpen: false, afterFocusIsBody: true })) === JSON.stringify(['dialog-focus-lost']));
check('closed with focus restored recommends nothing', drp({ closedChecked: true, stillOpen: false, afterFocusIsBody: false }).length === 0);
check('afterFocusIsBody without the close check recommends nothing', drp({ afterFocusIsBody: true }).length === 0);
check('stillOpen without the close check recommends nothing', drp({ stillOpen: true }).length === 0);
check('combined signals return every matching preset in stable order', JSON.stringify(drp({
	focusInside: false,
	stopsOutside: [{ selector: 'a.behind' }],
	closedChecked: true,
	stillOpen: true,
	afterFocusIsBody: true,
})) === JSON.stringify(['dialog-focus-not-moved', 'dialog-focus-escapes', 'dialog-no-escape']));
check('a still-open dialog with body focus can never claim focus-lost', JSON.stringify(drp({ closedChecked: true, stillOpen: true, afterFocusIsBody: true })) === JSON.stringify(['dialog-no-escape']));
check('null and undefined evidence recommend nothing and never throw', drp(null).length === 0 && drp(undefined).length === 0 && drp('evidence').length === 0);
check('every recommended id resolves to a real dialog preset', drp({
	focusInside: false,
	stopsOutside: [{}],
	closedChecked: true,
	stillOpen: false,
	afterFocusIsBody: true,
}).every(id => !!ScannerHelpers.presetFor('dialog', id)));

// ---- Export contract ----

finding.screenshot = 'data:image/png;base64,abc';
const exportData = ScannerExport.buildScannerExport({
	findings: [finding],
	pages: { [context.pageUrl]: { url: context.pageUrl, title: 'Library', scannedAt: '2026-07-15T09:00:00Z', elementTypes: [], violationCount: 0 } },
	samplePlan: [],
	browser: context.browser,
	engineVersion: '4.12.1',
	scannerVersion: '0.4.0',
});
check('helper finding exports as an ordinary finding', exportData.findings.length === 1 && exportData.findings[0].wcag === '2.5.8' && exportData.findings[0].section === 'p1-automated');
check('exported helper finding keeps its recommendation', /24 by 24/.test(exportData.findings[0].recommendation));
check('export passes shared validation', ScannerExport.validateScannerExport(exportData).length === 0);

// ---- Tab-stop analysis ----

const stops = [
	{ order: 1, selector: 'a.skip', tag: 'a', name: 'Skip to content', rect: { x: 0, y: 0, width: 120, height: 30 }, focusStyleChanged: true, domBackwards: false },
	{ order: 2, selector: 'nav a:nth-of-type(1)', tag: 'a', name: 'Home', rect: { x: 0, y: 60, width: 60, height: 30 }, focusStyleChanged: false, domBackwards: false },
	{ order: 3, selector: 'button.menu', tag: 'button', name: '', rect: { x: 80, y: 60, width: 40, height: 30 }, focusStyleChanged: true, domBackwards: false },
	{ order: 4, selector: 'header a.logo', tag: 'a', name: 'Organisation home', rect: { x: 0, y: 700, width: 90, height: 40 }, focusStyleChanged: true, domBackwards: true },
	{ order: 5, selector: 'main a', tag: 'a', name: 'Course list', rect: { x: 0, y: 200, width: 90, height: 20 }, focusStyleChanged: null, domBackwards: false },
];
const analysis = ScannerHelpers.analyseTabStops(stops);
check('stop 2 flagged for invisible focus', analysis.stops[1].flags.some(f => f.type === 'no-visible-focus'));
check('stop 3 flagged as unnamed', analysis.stops[2].flags.some(f => f.type === 'unnamed'));
check('stop 4 flagged as a DOM order jump', analysis.stops[3].flags.some(f => f.type === 'order-jump'));
check('stop 5 flagged as a visual jump back up the page', analysis.stops[4].flags.some(f => f.type === 'visual-jump'));
check('unmeasured focus style (null) is not flagged', !analysis.stops[4].flags.some(f => f.type === 'no-visible-focus'));
check('clean first stop has no flags', analysis.stops[0].flags.length === 0);
check('summary counts agree', analysis.summary.count === 5 && analysis.summary.flaggedCount === 4 && analysis.summary.noVisibleFocusCount === 1 && analysis.summary.unnamedCount === 1 && analysis.summary.orderJumpCount === 2);
check('empty recording analyses cleanly', ScannerHelpers.analyseTabStops([]).summary.count === 0);
// A picture that changed beside a style that did not may be a carousel or a
// hover effect, so it neither clears the stop nor reports a missing indicator.
{
	const base = { order: 1, selector: 'a.x', tag: 'a', name: 'Link', rect: { x: 0, y: 0, width: 10, height: 10 }, domBackwards: false };
	const typesOf = stop => ScannerHelpers.stopFlags(Object.assign({}, base, stop)).map(f => f.type);
	check('a changed picture beside an unchanged style is neither cleared nor reported as missing', (() => {
		const types = typesOf({ focusPixelChange: true, focusStyleChanged: false });
		return !types.includes('no-visible-focus') && types.includes('focus-change-unclear');
	})());
	check('a changed picture beside a changed style raises nothing', typesOf({ focusPixelChange: true, focusStyleChanged: true }).length === 0);
	check('a changed picture with no style reading raises nothing', typesOf({ focusPixelChange: true, focusStyleChanged: null }).length === 0);
	check('an unchanged picture still reports no visible focus', typesOf({ focusPixelChange: false, focusStyleChanged: true }).includes('no-visible-focus'));
	check('no picture falls back to the style reading', typesOf({ focusPixelChange: null, focusStyleChanged: false }).includes('no-visible-focus'));
}
/* The summary line counts flags by kind and the stops that carry them
   separately, so its numbers always add up: every flag type belongs to one
   kind, and a stop with two flags is one flagged stop with two flags. */
check('the flag kinds add up to the flag total',
	analysis.summary.flagCount === analysis.summary.flagKinds.reduce((sum, kind) => sum + kind.count, 0)
	&& analysis.summary.flagCount === analysis.stops.reduce((sum, stop) => sum + stop.flags.length, 0));
// The numbers a summary line carries, in reading order.
const summaryNumbers = line => (line.match(/\d+/g) || []).join(',');
const kindsNamed = (line, summary) => summary.flagKinds.every(kind => line.includes(`${kind.count} ${kind.label}`));
check('the summary line names stops, flags, flagged stops and kinds coherently',
	summaryNumbers(ScannerHelpers.tabStopSummaryLine(analysis.summary)) === '5,4,4,1,1,2'
	&& kindsNamed(ScannerHelpers.tabStopSummaryLine(analysis.summary), analysis.summary));
const doubled = ScannerHelpers.analyseTabStops([
	{ order: 1, selector: '#a', tag: 'a', name: 'Home', focusStyleChanged: true },
	{ order: 2, selector: '#b', tag: 'button', name: '', focusStyleChanged: true, domBackwards: true },
	{ order: 3, selector: '#c', tag: 'button', name: '', focusStyleChanged: true },
]);
check('a stop with two flags is one flagged stop carrying two flags',
	summaryNumbers(ScannerHelpers.tabStopSummaryLine(doubled.summary)) === '3,3,2,2,1'
	&& kindsNamed(ScannerHelpers.tabStopSummaryLine(doubled.summary), doubled.summary));
check('a clean recording says it has no flags',
	summaryNumbers(ScannerHelpers.tabStopSummaryLine(ScannerHelpers.analyseTabStops([{ order: 1, selector: '#a', tag: 'a', name: 'Home', focusStyleChanged: true }]).summary)) === '1');
check('legacy stops with no new fields carry a trap result that is not suspected', analysis.trap && analysis.trap.suspected === false);

/* Stops now come from every frame of the page, and each frame's rects are
   relative to its own document. A stop far down the top frame followed by
   the first stop inside an iframe is not a jump back up the page — it is two
   coordinate spaces, and flagging it would put a defect in the evidence that
   the auditor's keyboard never showed. */
const crossFrameStops = [
	{ order: 1, selector: 'footer a', tag: 'a', name: 'Privacy', rect: { x: 0, y: 900, width: 90, height: 20 }, focusStyleChanged: true, domBackwards: false, frame: 'fTop' },
	{ order: 2, selector: '#accept', tag: 'button', name: 'Accept', rect: { x: 0, y: 10, width: 90, height: 30 }, focusStyleChanged: true, domBackwards: false, frame: 'fBanner' },
	{ order: 3, selector: '#reject', tag: 'button', name: 'Reject', rect: { x: 0, y: 400, width: 90, height: 30 }, focusStyleChanged: true, domBackwards: false, frame: 'fBanner' },
	{ order: 4, selector: '#settings', tag: 'button', name: 'Settings', rect: { x: 0, y: 10, width: 90, height: 30 }, focusStyleChanged: true, domBackwards: false, frame: 'fBanner' },
];
const crossFrame = ScannerHelpers.analyseTabStops(crossFrameStops);
check('a stop in another frame is never flagged as a visual jump',
	!crossFrame.stops[1].flags.some(f => f.type === 'visual-jump'));
check('a real jump back up the page inside one frame is still flagged',
	crossFrame.stops[3].flags.some(f => f.type === 'visual-jump'));

// ---- Tab-stop recorder trio (2.4.11 / 3.2.1 / 2.1.2) ----

// analyseTabStops must turn the new per-stop fields into the same advisory
// flag/summary shape as the existing heuristics, without disturbing them.
const extendedStops = [
	{ order: 1, selector: '#a', tag: 'a', name: 'One', rect: { x: 0, y: 0, width: 10, height: 10 }, focusStyleChanged: true, domBackwards: false, obscured: 'full', urlChanged: false, domChanged: false, unrequestedFocus: false },
	{ order: 2, selector: '#b', tag: 'button', name: 'Two', rect: { x: 0, y: 20, width: 10, height: 10 }, focusStyleChanged: true, domBackwards: false, obscured: 'partial', urlChanged: false, domChanged: false, unrequestedFocus: false },
	{ order: 3, selector: '#c', tag: 'a', name: 'Three', rect: { x: 0, y: 40, width: 10, height: 10 }, focusStyleChanged: true, domBackwards: false, obscured: null, urlChanged: true, domChanged: false, unrequestedFocus: false },
	{ order: 4, selector: '#d', tag: 'a', name: 'Four', rect: { x: 0, y: 60, width: 10, height: 10 }, focusStyleChanged: true, domBackwards: false, obscured: null, urlChanged: false, domChanged: true, unrequestedFocus: false },
	{ order: 5, selector: '#e', tag: 'a', name: 'Five', rect: { x: 0, y: 80, width: 10, height: 10 }, focusStyleChanged: true, domBackwards: false, obscured: null, urlChanged: false, domChanged: false, unrequestedFocus: true },
];
const extendedAnalysis = ScannerHelpers.analyseTabStops(extendedStops);
check('fully obscured stop is flagged (2.4.11)', extendedAnalysis.stops[0].flags.some(f => f.type === 'focus-obscured-full'));
check('partly obscured stop is flagged', extendedAnalysis.stops[1].flags.some(f => f.type === 'focus-obscured-partial'));
check('URL change on focus is flagged (3.2.1)', extendedAnalysis.stops[2].flags.some(f => f.type === 'url-changed'));
check('large DOM change on focus is flagged (3.2.1)', extendedAnalysis.stops[3].flags.some(f => f.type === 'dom-changed'));
check('unrequested focus is flagged (3.2.1)', extendedAnalysis.stops[4].flags.some(f => f.type === 'unrequested-focus'));
check('unmeasured (null) obscured is never flagged', !extendedAnalysis.stops[2].flags.some(f => f.type.indexOf('focus-obscured') === 0));
check('extended summary tallies obscured and context-change flags', extendedAnalysis.summary.obscuredCount === 2 && extendedAnalysis.summary.contextChangeCount === 3);
check('analyseTabStops carries a trap result alongside per-stop flags', extendedAnalysis.trap && extendedAnalysis.trap.suspected === false);

// ---- tabTrapSuspicion (2.1.2) ----

function stopsFromSelectors(selectors, startOrder) {
	return selectors.map((selector, i) => ({ order: (startOrder || 1) + i, selector }));
}

const doubleCycle3 = stopsFromSelectors(['a', 'b', 'c', 'a', 'b', 'c'], 10);
const trap3 = ScannerHelpers.tabTrapSuspicion(doubleCycle3);
check('a genuine 3-element double cycle is suspected', trap3.suspected === true);
check('trap fromOrder points at the first stop of the cycling window', trap3.fromOrder === 10);
check('trap selectors list exactly the 3 cycling controls', trap3.selectors.length === 3 && ['a', 'b', 'c'].every(s => trap3.selectors.includes(s)));

const tripleCycle2 = stopsFromSelectors(['x', 'y', 'x', 'y', 'x', 'y'], 1);
const trap2 = ScannerHelpers.tabTrapSuspicion(tripleCycle2);
check('a 2-element cycle repeated three times is also suspected', trap2.suspected === true && trap2.fromOrder === 1);

const healthyWalk = Array.from({ length: 12 }, (unused, i) => ({ order: i + 1, selector: `sel-${i}` }));
check('a long healthy walk with no repeats is not suspected', ScannerHelpers.tabTrapSuspicion(healthyWalk).suspected === false);

const belowThreshold = stopsFromSelectors(['a', 'b', 'a', 'b', 'a'], 1);
check('5 cycling stops stay below the 6-stop threshold and are not suspected', ScannerHelpers.tabTrapSuspicion(belowThreshold).suspected === false);

const movedOn = stopsFromSelectors(['a', 'b', 'c', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], 1);
check('a one-off repeat at the start does not flag once the trailing walk has moved on', ScannerHelpers.tabTrapSuspicion(movedOn).suspected === false);

const unsuspected = ScannerHelpers.tabTrapSuspicion(healthyWalk);
check('an unsuspected trap result carries no selectors or fromOrder', unsuspected.selectors.length === 0 && unsuspected.fromOrder === null);
check('an empty stop list is not suspected', ScannerHelpers.tabTrapSuspicion([]).suspected === false);

// ---- Parked-observation findings ----

const observation = ScannerHelpers.buildObservationFinding({
	description: 'The cookie banner reappears on every page and cannot be dismissed by keyboard.',
	wcag: ['2.1.1'],
	recommendation: 'Ensure the cookie banner can be dismissed using the keyboard alone.',
	pageUrl: 'https://example.org/services',
	pageTitle: 'Services',
	screenshot: 'data:image/jpeg;base64,AAAA',
});
check('an observation finding has the standard Scanner finding shape',
	observation.status === 'violation' && observation.advisory === false && observation.source === 'observation'
	&& observation.wcagCriteria.length === 1 && observation.wcagCriteria[0].wcag === '2.1.1'
	&& observation.screenshot === 'data:image/jpeg;base64,AAAA' && observation.pageUrl === 'https://example.org/services');
check('observation rule ids are unique per observation (dedupe must never fold two hand-written observations)',
	ScannerHelpers.buildObservationFinding({ description: 'Second observation.', wcag: ['2.1.1'] }).ruleId !== observation.ruleId);
let observationError = '';
try { ScannerHelpers.buildObservationFinding({ description: 'No criterion chosen.', wcag: [] }); } catch (err) { observationError = String(err.message); }
check('an observation without a WCAG criterion is refused', /criterion/i.test(observationError));
try { ScannerHelpers.buildObservationFinding({ description: '   ', wcag: ['2.1.1'] }); observationError = ''; } catch (err) { observationError = String(err.message); }
check('an observation without a description is refused', /description/i.test(observationError));

// ---- hasPanelContext (worker panel-presence via chrome.runtime.getContexts) ----

const panelUrl = 'chrome-extension://abcdefgh/sidepanel/sidepanel.html';
check('hasPanelContext finds the side panel document', ScannerHelpers.hasPanelContext([
	{ contextType: 'SIDE_PANEL', documentUrl: panelUrl },
]));
check('hasPanelContext counts the popped-out window (same document as a tab)', ScannerHelpers.hasPanelContext([
	{ contextType: 'TAB', documentUrl: panelUrl + '#reflow' },
]));
check('hasPanelContext ignores the worker and other extension pages', !ScannerHelpers.hasPanelContext([
	{ contextType: 'BACKGROUND', documentUrl: undefined },
	{ contextType: 'POPUP', documentUrl: 'chrome-extension://abcdefgh/popup/popup.html' },
]));
check('hasPanelContext never matches a look-alike page URL', !ScannerHelpers.hasPanelContext([
	{ contextType: 'TAB', documentUrl: 'https://example.org/sidepanel/sidepanel.html.evil/page' },
]));
check('hasPanelContext handles empty, null and malformed context lists',
	!ScannerHelpers.hasPanelContext([]) && !ScannerHelpers.hasPanelContext(null) && !ScannerHelpers.hasPanelContext([null, {}]));

// ---- nudgeRegionRect (keyboard route of the area-selection layer) ----
// The WCAG 2.5.7 alternative to the drag selection: arrows move the box,
// Shift+arrows resize its right/bottom edges, everything stays clamped to
// the viewport and resizing never drops below the 8×8 slip threshold.

const regionViewport = { width: 1280, height: 720 };
const regionBox = { x: 520, y: 280, width: 240, height: 160 };
const rectEquals = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

check('an arrow key moves the box by the step', rectEquals(
	ScannerHelpers.nudgeRegionRect(regionBox, 'ArrowRight', false, regionViewport, 24),
	{ x: 544, y: 280, width: 240, height: 160 }));
check('ArrowUp moves the box up by the step', rectEquals(
	ScannerHelpers.nudgeRegionRect(regionBox, 'ArrowUp', false, regionViewport, 24),
	{ x: 520, y: 256, width: 240, height: 160 }));
check('a fine step moves by the smaller amount', rectEquals(
	ScannerHelpers.nudgeRegionRect(regionBox, 'ArrowLeft', false, regionViewport, 4),
	{ x: 516, y: 280, width: 240, height: 160 }));
check('Shift with an arrow grows the right edge', rectEquals(
	ScannerHelpers.nudgeRegionRect(regionBox, 'ArrowRight', true, regionViewport, 24),
	{ x: 520, y: 280, width: 264, height: 160 }));
check('Shift with an arrow shrinks the bottom edge', rectEquals(
	ScannerHelpers.nudgeRegionRect(regionBox, 'ArrowUp', true, regionViewport, 24),
	{ x: 520, y: 280, width: 240, height: 136 }));
check('movement clamps at the viewport left edge', rectEquals(
	ScannerHelpers.nudgeRegionRect({ x: 10, y: 100, width: 240, height: 160 }, 'ArrowLeft', false, regionViewport, 24),
	{ x: 0, y: 100, width: 240, height: 160 }));
check('movement clamps at the viewport bottom edge', rectEquals(
	ScannerHelpers.nudgeRegionRect({ x: 100, y: 550, width: 240, height: 160 }, 'ArrowDown', false, regionViewport, 24),
	{ x: 100, y: 560, width: 240, height: 160 }));
check('resizing clamps at the viewport right edge', rectEquals(
	ScannerHelpers.nudgeRegionRect({ x: 1200, y: 100, width: 70, height: 160 }, 'ArrowRight', true, regionViewport, 24),
	{ x: 1200, y: 100, width: 80, height: 160 }));
check('resizing never drops below the 8-pixel floor', rectEquals(
	ScannerHelpers.nudgeRegionRect({ x: 100, y: 100, width: 12, height: 10 }, 'ArrowLeft', true, regionViewport, 24),
	{ x: 100, y: 100, width: 8, height: 10 })
	&& rectEquals(
		ScannerHelpers.nudgeRegionRect({ x: 100, y: 100, width: 12, height: 10 }, 'ArrowUp', true, regionViewport, 24),
		{ x: 100, y: 100, width: 12, height: 8 }));
check('an unknown key returns the rect unchanged', rectEquals(
	ScannerHelpers.nudgeRegionRect(regionBox, 'Enter', false, regionViewport, 24), regionBox)
	&& rectEquals(ScannerHelpers.nudgeRegionRect(regionBox, 'a', true, regionViewport, 24), regionBox));
check('the returned rect is a new object, never the input', (() => {
	const input = { x: 0, y: 0, width: 100, height: 100 };
	const out = ScannerHelpers.nudgeRegionRect(input, 'ArrowRight', false, regionViewport, 24);
	return out !== input && input.x === 0;
})());

// ---- createKeyedLock (per-tab scan mutex) ----

const lockChecks = (async () => {
	const withLock = ScannerHelpers.createKeyedLock();
	const order = [];

	// Same key: the second task must not run until the first settles, however
	// long the first holds the lock.
	let releaseA;
	const aGate = new Promise(resolve => { releaseA = resolve; });
	const a = withLock('tab-1', async () => { await aGate; order.push('a'); });
	const b = withLock('tab-1', async () => { order.push('b'); });
	await new Promise(resolve => setImmediate(resolve));
	check('a same-key task waits for the one before it', order.length === 0);
	releaseA();
	await Promise.all([a, b]);
	check('same-key tasks run strictly in call order', JSON.stringify(order) === JSON.stringify(['a', 'b']));

	// Different keys are independent: tab-2 runs while tab-1 is still held.
	let releaseC;
	const cGate = new Promise(resolve => { releaseC = resolve; });
	const c = withLock('tab-1', async () => { await cGate; order.push('c'); });
	const d = withLock('tab-2', async () => { order.push('d'); });
	await d;
	check('a different-key task runs without waiting', order.includes('d') && !order.includes('c'));
	releaseC();
	await c;

	// A rejection reaches its own caller but never blocks the queue.
	let rejectionSeen = '';
	await withLock('tab-1', () => Promise.reject(new Error('scan failed'))).catch(err => { rejectionSeen = String(err.message); });
	check('a task rejection reaches its own caller', rejectionSeen === 'scan failed');
	const after = await withLock('tab-1', async () => 'still running');
	check('a rejection never poisons the queue – the next task still runs', after === 'still running');
})();

lockChecks.catch(err => {
	failures += 1;
	console.error(`FAIL: keyed-lock checks threw: ${String(err && err.message || err)}`);
}).then(() => {
	if (failures) {
		console.error(`${failures} helper smoke check(s) failed.`);
	} else {
		console.log('All helper smoke checks passed.');
	}
	process.exit(failures ? 1 : 0);
});
