/* Smoke test — the structure review helper's headings, landmarks and
   reading-order logic. Drives ScannerStructure directly: clean structure with
   zero flags, level-skip detection (including the first-heading special
   case and the hidden-heading exclusion from the sequence), empty/generic
   heading wording, multiple/missing H1, no-headings, missing/duplicate main
   landmarks, duplicate-unlabelled and duplicate-label landmark detection,
   distinct labels producing no flag, content-outside-landmarks, the
   summary/byRole tally, and describeOutline's compact output. */
'use strict';

const path = require('path');
const ScannerStructure = require(path.join(__dirname, '..', 'shared', 'structure.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

function heading(selector, level, text, order, hidden) {
	return { selector, level, text, hidden: !!hidden, order };
}

function landmark(selector, role, label, order) {
	return { selector, role, label, order };
}

function flagTypes(flags) {
	return (flags || []).map(f => f.type);
}

// ---- clean structure produces zero flags ----

const clean = ScannerStructure.analyseStructure({
	headings: [
		heading('#h1', 1, 'Branch search', 0),
		heading('#h2', 2, 'Search filters', 1),
		heading('#h3', 3, 'Advanced options', 2),
	],
	landmarks: [
		landmark('#banner', 'banner', '', 0),
		landmark('#nav', 'navigation', 'Primary navigation', 1),
		landmark('#main', 'main', '', 2),
		landmark('#footer', 'contentinfo', '', 3),
	],
	outsideLandmarkCount: 0,
});

check('clean structure: every heading has zero flags',
	clean.outline.every(entry => entry.flags.length === 0));
check('clean structure: no page flags', clean.pageFlags.length === 0);
check('clean structure: no landmark flags', clean.landmarkFlags.length === 0);
check('clean structure: outline preserves order/level/text/hidden',
	clean.outline.map(e => `${e.level}:${e.text}:${e.hidden}`).join('|')
		=== '1:Branch search:false|2:Search filters:false|3:Advanced options:false');

// ---- level skip h2 -> h4 flagged on the right heading ----

const levelSkip = ScannerStructure.analyseStructure({
	headings: [
		heading('#h1', 1, 'Home', 0),
		heading('#h2', 2, 'Section', 1),
		heading('#h4', 4, 'Sub-sub-section', 2),
	],
	landmarks: [],
	outsideLandmarkCount: 0,
});

check('level-skip: the h1 has no flags', levelSkip.outline[0].flags.length === 0);
check('level-skip: the h2 has no flags', levelSkip.outline[1].flags.length === 0);
check('level-skip: the h4 (not the h2) carries the level-skip flag',
	flagTypes(levelSkip.outline[2].flags).includes('level-skip'));
check('level-skip: the flag message names both levels',
	levelSkip.outline[2].flags[0].message.includes('H2') && levelSkip.outline[2].flags[0].message.includes('H4'));
check('level-skip: the flag carries the heading selector', levelSkip.outline[2].flags[0].selector === '#h4');

// ---- first heading h3, no h1 anywhere -> starts-below-h1 + no-h1, no level-skip ----

const startsLow = ScannerStructure.analyseStructure({
	headings: [
		heading('#h3', 3, 'Section one', 0),
		heading('#h4', 4, 'Sub section', 1),
	],
	landmarks: [],
	outsideLandmarkCount: 0,
});

check('starts-below-h1: page flag present', flagTypes(startsLow.pageFlags).includes('starts-below-h1'));
check('no-h1: page flag present', flagTypes(startsLow.pageFlags).includes('no-h1'));
check('starts-below-h1: no spurious level-skip on the first heading (no lower-level heading follows)',
	startsLow.outline[0].flags.length === 0);
check('starts-below-h1: message notes the actual starting level', startsLow.pageFlags.find(f => f.type === 'starts-below-h1').message.includes('H3'));

// ---- hidden heading excluded from the sequence: h1, hidden h2, visible h4 -> h4 skips relative to h1 ----

const hiddenExcluded = ScannerStructure.analyseStructure({
	headings: [
		heading('#h1', 1, 'Home', 0),
		heading('#h2-hidden', 2, 'Hidden section', 1, true),
		heading('#h4', 4, 'Visible sub-section', 2),
	],
	landmarks: [],
	outsideLandmarkCount: 0,
});

check('hidden heading: stays in the outline with hidden true', hiddenExcluded.outline[1].hidden === true);
check('hidden heading: produces no flags of its own', hiddenExcluded.outline[1].flags.length === 0);
check('hidden heading: excluded from the sequence, so the visible h4 skips relative to the visible h1',
	flagTypes(hiddenExcluded.outline[2].flags).includes('level-skip'));
check('hidden heading: the skip message compares H1 to H4 (the hidden H2 is not the comparison point)',
	hiddenExcluded.outline[2].flags[0].message.includes('H1') && hiddenExcluded.outline[2].flags[0].message.includes('H4'));

// ---- empty and generic headings ----

const wording = ScannerStructure.analyseStructure({
	headings: [
		heading('#h1', 1, '   ', 0),
		heading('#h2', 2, 'MORE', 1),
	],
	landmarks: [],
	outsideLandmarkCount: 0,
});

check('empty-heading flagged for whitespace-only text', flagTypes(wording.outline[0].flags).includes('empty-heading'));
check('generic-heading flagged case-insensitively for a bare generic word', flagTypes(wording.outline[1].flags).includes('generic-heading'));
check('generic-heading message quotes the offending text', wording.outline[1].flags[0].message.includes('MORE'));

const notGeneric = ScannerStructure.analyseStructure({
	headings: [heading('#h1', 1, 'More about our services', 0)],
	landmarks: [],
	outsideLandmarkCount: 0,
});
check('a heading merely containing a generic word is not flagged (whole-text match only)',
	notGeneric.outline[0].flags.length === 0);

// ---- multiple h1 ----

const multipleH1 = ScannerStructure.analyseStructure({
	headings: [
		heading('#h1a', 1, 'Home', 0),
		heading('#h1b', 1, 'Home again', 1),
	],
	landmarks: [],
	outsideLandmarkCount: 0,
});
check('multiple-h1 page flag present', flagTypes(multipleH1.pageFlags).includes('multiple-h1'));
check('multiple-h1: no-h1 does not also fire', !flagTypes(multipleH1.pageFlags).includes('no-h1'));

// ---- no headings ----

const noHeadings = ScannerStructure.analyseStructure({ headings: [], landmarks: [], outsideLandmarkCount: 0 });
check('no-headings page flag present when the headings array is empty', flagTypes(noHeadings.pageFlags).includes('no-headings'));
check('no-headings: no-h1 does not also fire on an empty page', !flagTypes(noHeadings.pageFlags).includes('no-h1'));

// ---- no-main / multiple-main ----

const noMain = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [landmark('#nav', 'navigation', 'Primary navigation', 0)],
	outsideLandmarkCount: 0,
});
check('no-main landmark flag present', flagTypes(noMain.landmarkFlags).includes('no-main'));

const multipleMain = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [
		landmark('#main1', 'main', '', 0),
		landmark('#main2', 'main', '', 1),
	],
	outsideLandmarkCount: 0,
});
check('multiple-main landmark flag present', flagTypes(multipleMain.landmarkFlags).includes('multiple-main'));
check('multiple-main: no-main does not also fire', !flagTypes(multipleMain.landmarkFlags).includes('no-main'));

// ---- duplicate-unlabelled: two unlabelled navs -> one flag, not two ----

const duplicateUnlabelled = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [
		landmark('#nav1', 'navigation', '', 0),
		landmark('#nav2', 'navigation', '', 1),
		landmark('#main', 'main', '', 2),
	],
	outsideLandmarkCount: 0,
});
check('duplicate-unlabelled fires exactly once for two unlabelled navs',
	duplicateUnlabelled.landmarkFlags.filter(f => f.type === 'duplicate-unlabelled').length === 1);
check('duplicate-unlabelled names the first offender', duplicateUnlabelled.landmarkFlags.find(f => f.type === 'duplicate-unlabelled').selector === '#nav1');

// ---- duplicate-label: case-insensitive match on identical non-empty labels ----

const duplicateLabel = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [
		landmark('#nav1', 'navigation', 'Main menu', 0),
		landmark('#nav2', 'navigation', 'main menu', 1),
		landmark('#main', 'main', '', 2),
	],
	outsideLandmarkCount: 0,
});
check('duplicate-label fires for the same label differing only in case',
	flagTypes(duplicateLabel.landmarkFlags).includes('duplicate-label'));
check('duplicate-label: no duplicate-unlabelled also fires (both navs are labelled)',
	!flagTypes(duplicateLabel.landmarkFlags).includes('duplicate-unlabelled'));
check('duplicate-label message includes the shared label text',
	duplicateLabel.landmarkFlags.find(f => f.type === 'duplicate-label').message.includes('Main menu'));

// ---- distinct labels: no duplicate flag ----

const distinctLabels = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [
		landmark('#nav1', 'navigation', 'Primary', 0),
		landmark('#nav2', 'navigation', 'Footer', 1),
		landmark('#main', 'main', '', 2),
	],
	outsideLandmarkCount: 0,
});
check('distinct labels on same-role landmarks produce no duplicate flag',
	!flagTypes(distinctLabels.landmarkFlags).includes('duplicate-label')
	&& !flagTypes(distinctLabels.landmarkFlags).includes('duplicate-unlabelled'));

// ---- content-outside-landmarks ----

const outside = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [landmark('#main', 'main', '', 0)],
	outsideLandmarkCount: 3,
});
check('content-outside-landmarks flag present when outsideLandmarkCount > 0',
	flagTypes(outside.landmarkFlags).includes('content-outside-landmarks'));
check('content-outside-landmarks message mentions the count',
	outside.landmarkFlags.find(f => f.type === 'content-outside-landmarks').message.includes('3'));

const noOutside = ScannerStructure.analyseStructure({
	headings: [],
	landmarks: [landmark('#main', 'main', '', 0)],
	outsideLandmarkCount: 0,
});
check('content-outside-landmarks does not fire when the count is zero',
	!flagTypes(noOutside.landmarkFlags).includes('content-outside-landmarks'));

// ---- no-landmarks ----

const noLandmarks = ScannerStructure.analyseStructure({ headings: [], landmarks: [], outsideLandmarkCount: 0 });
check('no-landmarks flag present when the landmarks array is empty', flagTypes(noLandmarks.landmarkFlags).includes('no-landmarks'));

// ---- summary counts and byRole ----

const summarised = ScannerStructure.analyseStructure({
	headings: [
		heading('#h1', 1, 'Home', 0),
		heading('#h2a', 2, 'Section one', 1),
		heading('#h2b', 2, 'Section two', 2),
	],
	landmarks: [
		landmark('#banner', 'banner', '', 0),
		landmark('#nav1', 'navigation', 'Primary', 1),
		landmark('#nav2', 'navigation', 'Footer', 2),
		landmark('#main', 'main', '', 3),
	],
	outsideLandmarkCount: 0,
});
check('summary.headingCount counts every collected heading', summarised.summary.headingCount === 3);
check('summary.h1Count counts level-1 headings', summarised.summary.h1Count === 1);
check('summary.landmarkCount counts every collected landmark', summarised.summary.landmarkCount === 4);
check('summary.byRole tallies each role correctly',
	summarised.summary.byRole.banner === 1
	&& summarised.summary.byRole.navigation === 2
	&& summarised.summary.byRole.main === 1);

// ---- describeOutline ----

const described = ScannerStructure.describeOutline([
	{ level: 2, text: 'Branch search', hidden: false },
	{ level: 3, text: 'Hidden aside', hidden: true },
]);
check('describeOutline formats a visible heading as "H<level> – <text>"', described[0] === 'H2 – Branch search');
check('describeOutline suffixes hidden headings', described[1] === 'H3 – Hidden aside (visually hidden)');
check('describeOutline on an empty outline returns an empty array', ScannerStructure.describeOutline([]).length === 0);
check('describeOutline tolerates a missing outline argument without throwing', ScannerStructure.describeOutline(undefined).length === 0);

// ---- hidden from everyone: not in the accessibility tree, so not in the reading ----

const hiddenFromAll = ScannerStructure.analyseStructure({
	headings: [
		{ selector: '#h1', level: 1, text: 'Hidden title', hidden: true, exposed: false, order: 0 },
		heading('#h2', 2, 'Visible section', 1, false),
	],
	landmarks: [
		{ selector: '#main', role: 'main', label: '', order: 0, exposed: false },
		{ selector: '#nav1', role: 'navigation', label: '', order: 1, exposed: false },
		{ selector: '#nav2', role: 'navigation', label: '', order: 2 },
	],
	outsideLandmarkCount: 0,
});
check('a main landmark hidden from everyone leaves the page with no main', flagTypes(hiddenFromAll.landmarkFlags).includes('no-main'));
check('a landmark hidden from everyone is not a duplicate of a visible one', !flagTypes(hiddenFromAll.landmarkFlags).includes('duplicate-unlabelled'));
check('a heading hidden from everyone does not count as the h1', hiddenFromAll.summary.h1Count === 0 && flagTypes(hiddenFromAll.pageFlags).includes('no-h1'));
check('describeOutline says a heading is hidden from everyone',
	ScannerStructure.describeOutline([{ level: 1, text: 'Hidden title', hidden: true, exposed: false }])[0] === 'H1 – Hidden title (hidden from everyone)');

// ---- LANDMARK_ROLES ----

check('LANDMARK_ROLES lists the eight resolved landmark roles',
	Array.isArray(ScannerStructure.LANDMARK_ROLES) && ScannerStructure.LANDMARK_ROLES.length === 8
	&& ScannerStructure.LANDMARK_ROLES.includes('main') && ScannerStructure.LANDMARK_ROLES.includes('search'));

// ---- malformed / missing input handling ----

const emptyInput = ScannerStructure.analyseStructure({});
check('empty object input: no-headings and no-landmarks fire without throwing',
	flagTypes(emptyInput.pageFlags).includes('no-headings') && flagTypes(emptyInput.landmarkFlags).includes('no-landmarks'));
check('null input does not throw and behaves like an empty page', (() => {
	const result = ScannerStructure.analyseStructure(null);
	return result.outline.length === 0 && result.summary.headingCount === 0 && result.summary.landmarkCount === 0;
})());

if (failures) {
	console.error(`${failures} structure smoke check(s) failed.`);
	process.exit(1);
}
console.log('All structure smoke checks passed.');
process.exit(0);
