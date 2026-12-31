// why-test: PDF and HTML tabs may use identical addresses but need different scan controls.
/* Smoke test — sample-plan and coverage logic: which of the audit's sample
   pages the session has scanned. Drives ScannerSamplePlan directly: the
   Scanner's URL normalisation rule, sample-page
   extraction from both recognised import shapes, coverage computation
   against a session's scanned pages, and the plan-entry lookup/pending-
   targets helpers the auto-drive mode uses. */
'use strict';

const path = require('path');
const ScannerSamplePlan = require(path.join(__dirname, '..', 'shared', 'sample-plan.js'));
const targetDef = id => ScannerSamplePlan.SAMPLE_TARGET_DEFS.find(t => t.id === id);

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- normalisePageUrl ----

check(
	'trailing slash(es) stripped',
	ScannerSamplePlan.normalisePageUrl('https://www.example.org/library//') === 'https://www.example.org/library'
);
check(
	'single trailing slash stripped',
	ScannerSamplePlan.normalisePageUrl('https://www.example.org/library/') === 'https://www.example.org/library'
);
check(
	'case folded',
	ScannerSamplePlan.normalisePageUrl('HTTPS://WWW.Example.org/Library') === 'https://www.example.org/library'
);
check(
	'surrounding whitespace trimmed',
	ScannerSamplePlan.normalisePageUrl('  https://www.example.org/library  ') === 'https://www.example.org/library'
);
// Agreement with the Workbench's own matcher is held by
// tests/js/smoke_cross_product_contracts.js, which loads both products' code.
check(
	'repeated trailing slashes are stripped and case folded together',
	ScannerSamplePlan.normalisePageUrl('https://Example.com/A//') === 'https://example.com/a'
);
check(
	'whitespace, repeated trailing slashes and case are normalised together',
	ScannerSamplePlan.normalisePageUrl('  https://Example.com/A// ') === 'https://example.com/a'
);
check('empty/undefined url normalises to empty string', ScannerSamplePlan.normalisePageUrl(undefined) === '' && ScannerSamplePlan.normalisePageUrl(null) === '');
check('fragment identifiers are ignored when matching pages',
	ScannerSamplePlan.normalisePageUrl('https://www.example.org/library#main') === 'https://www.example.org/library'
	&& ScannerSamplePlan.normalisePageUrl('https://www.example.org/library/#main') === 'https://www.example.org/library');

// ---- stripFragment (the one exported hash-strip/page-key helper) ----

check('stripFragment removes the fragment only', ScannerSamplePlan.stripFragment('https://www.example.org/library#main') === 'https://www.example.org/library');
check('stripFragment keeps case and trailing slash (storage form, not matching form)',
	ScannerSamplePlan.stripFragment('HTTPS://WWW.Example.org/Library/') === 'HTTPS://WWW.Example.org/Library/');
check('stripFragment trims surrounding whitespace', ScannerSamplePlan.stripFragment('  https://www.example.org/#top ') === 'https://www.example.org/');
check('stripFragment turns null/undefined into the empty string',
	ScannerSamplePlan.stripFragment(null) === '' && ScannerSamplePlan.stripFragment(undefined) === '');

// ---- extractSamplePages ----

const workbenchExport = {
	checklist: {},
	projectDetails: { title: 'Example audit' },
	samplePages: [
		{ id: 'p1', name: 'Home', url: 'https://www.example.org/' },
		{ id: 'p2', name: 'Library', url: 'https://www.example.org/library' },
		// Duplicate of p2 differing only by trailing slash and case — should drop.
		{ id: 'p3', name: 'Library (dup)', url: 'HTTPS://WWW.EXAMPLE.ORG/LIBRARY/' },
		// No URL — should drop.
		{ id: 'p4', name: 'No URL page', url: '' },
		// No name — should fall back to the URL.
		{ id: 'p5', name: '', url: 'https://www.example.org/contact' },
	],
};

const fromWorkbench = ScannerSamplePlan.extractSamplePages(workbenchExport);
check('Workbench shape recognised (non-null)', fromWorkbench !== null);
check('Workbench shape keeps workbenchId', fromWorkbench.length === 3 && fromWorkbench[0].workbenchId === 'p1');
check('Workbench shape drops URL-less entries', fromWorkbench.every(p => p.url));
check('Workbench shape de-duplicates by normalised URL (first entry wins)',
	fromWorkbench.filter(p => ScannerSamplePlan.normalisePageUrl(p.url) === 'https://www.example.org/library').length === 1
	&& fromWorkbench.find(p => ScannerSamplePlan.normalisePageUrl(p.url) === 'https://www.example.org/library').name === 'Library'
);
check('Workbench shape falls back to URL when name is empty',
	fromWorkbench.find(p => p.workbenchId === 'p5').name === 'https://www.example.org/contact'
);

const scannerEnvelopeNoWorkbenchId = {
	format: 'accessibility-audit-scanner-export',
	version: 1,
	samplePages: [
		{ id: 'xp1', name: 'Home', url: 'https://www.example.org/' },
		{ id: 'xp2', name: 'Library', url: 'https://www.example.org/library' },
	],
};
const fromScannerNoId = ScannerSamplePlan.extractSamplePages(scannerEnvelopeNoWorkbenchId);
check('Scanner envelope recognised (non-null)', fromScannerNoId !== null);
check('Scanner envelope treats its own id as not a workbenchId by default',
	fromScannerNoId.length === 2 && fromScannerNoId.every(p => p.workbenchId === null)
);

const scannerEnvelopeWithWorkbenchId = {
	format: 'accessibility-audit-scanner-export',
	version: 1,
	samplePages: [
		{ id: 'xp1', workbenchId: 'wb-9', name: 'Home', url: 'https://www.example.org/' },
		{ id: 'xp2', name: 'Library', url: 'https://www.example.org/library' },
	],
};
const fromScannerWithId = ScannerSamplePlan.extractSamplePages(scannerEnvelopeWithWorkbenchId);
check('Scanner envelope honours an explicit workbenchId field when present',
	fromScannerWithId.find(p => p.url === 'https://www.example.org/').workbenchId === 'wb-9'
);
check('Scanner envelope entries without an explicit workbenchId still resolve null',
	fromScannerWithId.find(p => p.url === 'https://www.example.org/library').workbenchId === null
);

check('unrecognised object returns null', ScannerSamplePlan.extractSamplePages({ foo: 'bar' }) === null);
check('null input returns null', ScannerSamplePlan.extractSamplePages(null) === null);
check('non-array samplePages on a recognised shape yields empty array, not a throw',
	JSON.stringify(ScannerSamplePlan.extractSamplePages({ checklist: {}, projectDetails: {}, samplePages: 'nope' })) === '[]'
);

// ---- computeCoverage ----

const plan = [
	{ workbenchId: 'p1', name: 'Home', url: 'https://www.example.org/' },
	{ workbenchId: 'p2', name: 'Library', url: 'https://www.example.org/library' },
	{ workbenchId: 'p3', name: 'Contact', url: 'https://www.example.org/contact' },
];

const sessionPages = {
	// Scanned, exact match.
	'https://www.example.org/': {
		url: 'https://www.example.org/',
		title: 'Home',
		scannedAt: '2026-07-14T09:00:00.000Z',
		violationCount: 3,
		needsReviewCount: 1,
	},
	// Scanned, matches plan entry p2 only via slash/case tolerance.
	'HTTPS://WWW.EXAMPLE.ORG/LIBRARY/': {
		url: 'HTTPS://WWW.EXAMPLE.ORG/LIBRARY/',
		title: 'Library',
		scannedAt: '2026-07-14T09:05:00.000Z',
		violationCount: 0,
		needsReviewCount: 2,
	},
	// Extra page, not in the plan at all.
	'https://www.example.org/news/2026/launch': {
		url: 'https://www.example.org/news/2026/launch',
		title: 'Launch news',
		scannedAt: '2026-07-14T09:10:00.000Z',
		violationCount: 1,
		needsReviewCount: 0,
	},
};

const coverage = ScannerSamplePlan.computeCoverage(plan, sessionPages);

check('coverage entries follow plan order', coverage.entries.map(e => e.workbenchId).join(',') === 'p1,p2,p3');
check('coverage totalCount is over plan entries', coverage.totalCount === 3);
check('coverage scannedCount counts only scanned plan entries', coverage.scannedCount === 2);
check('exact-match plan entry is scanned with carried stats',
	coverage.entries[0].scanned === true
	&& coverage.entries[0].scannedAt === '2026-07-14T09:00:00.000Z'
	&& coverage.entries[0].violationCount === 3
	&& coverage.entries[0].needsReviewCount === 1
);
check('slash/case-tolerant match marks the plan entry scanned',
	coverage.entries[1].scanned === true
	&& coverage.entries[1].violationCount === 0
	&& coverage.entries[1].needsReviewCount === 2
);
check('unmatched plan entry is unscanned with zeroed defaults',
	coverage.entries[2].scanned === false
	&& coverage.entries[2].scannedAt === null
	&& coverage.entries[2].violationCount === 0
	&& coverage.entries[2].needsReviewCount === 0
);
check('extras contains only the session page outside the plan',
	coverage.extras.length === 1 && coverage.extras[0].url === 'https://www.example.org/news/2026/launch'
);

// ---- malformed / empty input handling ----

check('null plan treated as empty', ScannerSamplePlan.computeCoverage(null, sessionPages).entries.length === 0);
check('null sessionPages treated as empty (nothing scanned)',
	ScannerSamplePlan.computeCoverage(plan, null).entries.every(e => e.scanned === false)
);
const malformedPlan = [null, 'not an object', { workbenchId: 'ok', name: 'OK', url: 'https://www.example.org/ok' }];
check('malformed plan entries are skipped without throwing',
	ScannerSamplePlan.computeCoverage(malformedPlan, {}).entries.length === 1
);

// ---- matchPlanEntry ----

check('matchPlanEntry finds an exact match', ScannerSamplePlan.matchPlanEntry(plan, 'https://www.example.org/')?.workbenchId === 'p1');
check('matchPlanEntry is slash/case tolerant', ScannerSamplePlan.matchPlanEntry(plan, 'HTTPS://WWW.EXAMPLE.ORG/LIBRARY/')?.workbenchId === 'p2');
check('matchPlanEntry returns null when nothing matches', ScannerSamplePlan.matchPlanEntry(plan, 'https://www.example.org/nowhere') === null);
check('matchPlanEntry on empty/null plan returns null', ScannerSamplePlan.matchPlanEntry(null, 'https://www.example.org/') === null);

// ---- pendingTargets ----

const pending = ScannerSamplePlan.pendingTargets(plan, sessionPages);
check('pendingTargets returns only unscanned plan entries, in plan order',
	pending.length === 1 && pending[0].workbenchId === 'p3' && pending[0].url === 'https://www.example.org/contact'
);
check('pendingTargets over a fully-scanned plan is empty',
	ScannerSamplePlan.pendingTargets(
		[{ workbenchId: 'p1', name: 'Home', url: 'https://www.example.org/' }],
		{ 'https://www.example.org/': { url: 'https://www.example.org/', scannedAt: 'now' } }
	).length === 0
);
check('pendingTargets over an empty plan is empty', ScannerSamplePlan.pendingTargets([], sessionPages).length === 0);

// ---- autoPageName ----

check('autoPageName prefers the trimmed title', ScannerSamplePlan.autoPageName('  Home  ', 'https://example.org/') === 'Home');
check('autoPageName falls back to the URL when the title is empty', ScannerSamplePlan.autoPageName('   ', 'https://example.org/') === 'https://example.org/');
check('autoPageName falls back to the URL when the title is missing', ScannerSamplePlan.autoPageName(undefined, 'https://example.org/') === 'https://example.org/');

// ---- addPageToPlan / addPagesToPlan ----

const emptyPlan = [];
const added1 = ScannerSamplePlan.addPageToPlan(emptyPlan, { url: 'https://example.org/about#team', name: '  About us  ' });
check('addPageToPlan adds a new page', added1.added === true && added1.duplicate === false);
check('addPageToPlan hash-strips the stored URL', added1.plan[0].url === 'https://example.org/about');
check('addPageToPlan trims the name', added1.plan[0].name === 'About us');
check('addPageToPlan defaults workbenchId to null', added1.plan[0].workbenchId === null);
check('addPageToPlan never mutates the input array', emptyPlan.length === 0);

const added2 = ScannerSamplePlan.addPageToPlan(added1.plan, { url: 'HTTPS://EXAMPLE.ORG/About/', name: 'Duplicate' });
check('addPageToPlan reports a duplicate by normalised URL and does not add', added2.added === false && added2.duplicate === true && added2.plan.length === 1);

const addedNoName = ScannerSamplePlan.addPageToPlan([], { url: 'https://example.org/contact' });
check('addPageToPlan falls back to the URL when no name is given', addedNoName.plan[0].name === 'https://example.org/contact');

const addedNoUrl = ScannerSamplePlan.addPageToPlan([], { name: 'No URL' });
check('addPageToPlan refuses an entry with no URL', addedNoUrl.added === false && addedNoUrl.plan.length === 0);

const bulk = ScannerSamplePlan.addPagesToPlan(
	[{ workbenchId: 'p1', name: 'Home', url: 'https://example.org/' }],
	[
		{ url: 'https://example.org/', name: 'Duplicate of plan entry' },
		{ url: 'https://example.org/library', name: 'Library' },
		{ url: 'https://example.org/library', name: 'Duplicate within the batch' },
		{ url: 'https://example.org/contact', name: 'Contact' },
	]
);
check('addPagesToPlan adds only the genuinely new pages', bulk.addedCount === 2 && bulk.plan.length === 3);
check('addPagesToPlan keeps plan order (existing entries first, then new ones in batch order)',
	bulk.plan.map(p => p.url).join(',') === 'https://example.org/,https://example.org/library,https://example.org/contact'
);

// ---- renamePlanEntry ----

const renamePlan = [
	{ workbenchId: 'p1', name: 'Home', url: 'https://example.org/' },
	{ workbenchId: null, name: 'Library', url: 'https://example.org/library' },
];
const renamed = ScannerSamplePlan.renamePlanEntry(renamePlan, 'HTTPS://EXAMPLE.ORG/LIBRARY/', '  Main Library  ');
check('renamePlanEntry matches by normalised URL and trims the new name', renamed[1].name === 'Main Library');
check('renamePlanEntry leaves the URL untouched', renamed[1].url === 'https://example.org/library');
check('renamePlanEntry leaves other entries untouched', renamed[0].name === 'Home');
check('renamePlanEntry preserves workbenchId on an adopted entry', ScannerSamplePlan.renamePlanEntry(renamePlan, 'https://example.org/', 'New name')[0].workbenchId === 'p1');
check('renamePlanEntry falls back to the URL when the new name is blank',
	ScannerSamplePlan.renamePlanEntry(renamePlan, 'https://example.org/library', '   ')[1].name === 'https://example.org/library'
);
check('renamePlanEntry never mutates the input array', renamePlan[1].name === 'Library');

// ---- isRecordablePageUrl ----

check('isRecordablePageUrl accepts http', ScannerSamplePlan.isRecordablePageUrl('http://example.org/') === true);
check('isRecordablePageUrl accepts https', ScannerSamplePlan.isRecordablePageUrl('https://example.org/') === true);
check('isRecordablePageUrl rejects chrome://', ScannerSamplePlan.isRecordablePageUrl('chrome://extensions') === false);
check('isRecordablePageUrl rejects extension pages', ScannerSamplePlan.isRecordablePageUrl('chrome-extension://abc/sidepanel.html') === false);
check('isRecordablePageUrl rejects about:', ScannerSamplePlan.isRecordablePageUrl('about:blank') === false);
check('isRecordablePageUrl rejects file:', ScannerSamplePlan.isRecordablePageUrl('file:///C:/report.pdf') === false);
check('isRecordablePageUrl rejects empty/undefined', ScannerSamplePlan.isRecordablePageUrl(undefined) === false);
[
	['a PDF at a path without a suffix', 'https://example.org/download/123', 'application/pdf', 'pdf-page'],
	['a PDF served as text/pdf', 'https://example.org/download/123', 'text/pdf', 'pdf-page'],
	['a PDF data URL when scripting is blocked', 'data:text/pdf;base64,JVBERg==', null, 'pdf-page'],
	['an HTML response at a PDF-looking path', 'https://example.org/guide.pdf', 'text/html', 'workable'],
	['a PDF-looking path when scripting fails', 'https://example.org/guide.PDF?download=false#page=2', null, 'pdf-page'],
	['a PDF filename in a query when scripting fails', 'https://example.org/help?ref=guide.pdf', null, 'workable'],
	['a local PDF when file access is blocked', 'file:///tmp/guide.pdf', null, 'pdf-page'],
	['a local HTML file', 'file:///tmp/guide.html', 'text/html', 'file-page'],
	['a browser store URL', 'https://chromewebstore.google.com/guide.pdf', null, 'browser-store'],
].forEach(([label, url, contentType, expected]) => {
	check(`classifies ${label}`, ScannerSamplePlan.tabWorkability(url, contentType) === expected);
});
// The interactive tutorial seeds its practice page into its own SCRATCH
// sample plan and never through this predicate, so the predicate stays exactly
// as it is: there is no route by which an extension URL reaches a real sample
// plan, whether a tutorial is running or not.
const ScannerTutorialPlan = require(path.join(__dirname, '..', 'shared', 'tutorial.js'));
check('isRecordablePageUrl rejects the tutorial practice page',
	ScannerSamplePlan.isRecordablePageUrl(
		ScannerTutorialPlan.practicePageUrl('chrome-extension://abcdefghijklmnopabcdefghijklmnop/')) === false);

// ---- addRecordingCandidate / recordingCandidatesForReview ----

const recordPlan = [{ workbenchId: 'p1', name: 'Home', url: 'https://example.org/' }];
let candidates = [];
candidates = ScannerSamplePlan.addRecordingCandidate(candidates, { url: 'https://example.org/library#main', name: '  Library  ' }, recordPlan);
check('addRecordingCandidate records a new visited page, hash-stripped and named', candidates.length === 1 && candidates[0].url === 'https://example.org/library' && candidates[0].name === 'Library');
const beforeSecondAdd = candidates;
candidates = ScannerSamplePlan.addRecordingCandidate(candidates, { url: 'https://example.org/', name: 'Home again' }, recordPlan);
check('addRecordingCandidate skips a page already in the sample plan', candidates === beforeSecondAdd);
candidates = ScannerSamplePlan.addRecordingCandidate(candidates, { url: 'HTTPS://EXAMPLE.ORG/LIBRARY/', name: 'Library dup' }, recordPlan);
check('addRecordingCandidate deduplicates against candidates already collected this session', candidates.length === 1);
candidates = ScannerSamplePlan.addRecordingCandidate(candidates, { url: 'chrome://extensions', name: 'Extensions' }, recordPlan);
check('addRecordingCandidate ignores non-http(s) URLs', candidates.length === 1);
candidates = ScannerSamplePlan.addRecordingCandidate(candidates, { url: 'https://example.org/contact' }, recordPlan);
check('addRecordingCandidate falls back to the URL as the name when no title is given', candidates[1].name === 'https://example.org/contact');

const reviewCandidates = ScannerSamplePlan.recordingCandidatesForReview(candidates, [
	{ workbenchId: 'p1', name: 'Home', url: 'https://example.org/' },
	{ workbenchId: null, name: 'Library', url: 'https://example.org/library' }, // adopted meanwhile
]);
check('recordingCandidatesForReview drops candidates that joined the plan meanwhile', reviewCandidates.length === 1 && reviewCandidates[0].url === 'https://example.org/contact');

// The worker writes live scan progress onto a candidate entry (capturing
// while its screenshots are taken, screenshotCount and needsReviewCount
// afterwards) and the panel renders those states. The pure review logic
// carries them through untouched rather than filtering on them.
const progressCandidates = [
	{ url: 'https://example.org/library', name: 'Library', capturing: true },
	{ url: 'https://example.org/contact', name: 'Contact', scanned: true, violationCount: 2, needsReviewCount: 1, screenshotCount: 2, elementTypes: ['forms'] },
];
const progressReview = ScannerSamplePlan.recordingCandidatesForReview(progressCandidates, recordPlan);
check('recordingCandidatesForReview keeps a candidate whose screenshots are still being captured',
	progressReview.length === 2 && progressReview[0].capturing === true);
check('recordingCandidatesForReview passes the recorded scan counts through untouched',
	progressReview[1].screenshotCount === 2 && progressReview[1].needsReviewCount === 1 && progressReview[1].violationCount === 2);

// ---- recordingJustStarted (seed the page the auditor is already on) ----
// The worker seeds the active page tab through its normal visited-page path
// on exactly the inactive→active transition of the `recording` storage key.

check('recordingJustStarted fires on absent → active (first ever start)',
	ScannerSamplePlan.recordingJustStarted(undefined, { active: true, candidates: [] }) === true);
check('recordingJustStarted fires on inactive → active (restart after a stop)',
	ScannerSamplePlan.recordingJustStarted({ active: false, candidates: [] }, { active: true, candidates: [] }) === true);
check('recordingJustStarted stays quiet on a candidate write while recording continues',
	ScannerSamplePlan.recordingJustStarted({ active: true, candidates: [] }, { active: true, candidates: [{ url: 'https://example.org/library' }] }) === false);
check('recordingJustStarted stays quiet on stop',
	ScannerSamplePlan.recordingJustStarted({ active: true, candidates: [] }, { active: false, candidates: [] }) === false);
check('recordingJustStarted stays quiet on discard (key removed)',
	ScannerSamplePlan.recordingJustStarted({ active: true, candidates: [] }, undefined) === false);

// ---- parseRobotsSitemapLines ----

const robotsBody = [
	'User-agent: *',
	'Disallow: /admin/',
	'Sitemap: https://example.org/sitemap.xml',
	'sitemap:https://example.org/sitemap-news.xml',
	'',
].join('\n');
check('parseRobotsSitemapLines finds Sitemap: lines case-insensitively',
	JSON.stringify(ScannerSamplePlan.parseRobotsSitemapLines(robotsBody))
		=== JSON.stringify(['https://example.org/sitemap.xml', 'https://example.org/sitemap-news.xml'])
);
check('parseRobotsSitemapLines returns empty array when there are no Sitemap: lines', ScannerSamplePlan.parseRobotsSitemapLines('User-agent: *\nDisallow: /').length === 0);
check('parseRobotsSitemapLines handles empty/undefined input', ScannerSamplePlan.parseRobotsSitemapLines(undefined).length === 0);

// ---- extractLocsFromXml / isSitemapIndex ----

const urlsetXml = `<?xml version="1.0"?><urlset><url><loc>https://example.org/</loc></url><url><loc>https://example.org/library</loc></url></urlset>`;
check('extractLocsFromXml pulls every <loc> value from a urlset', JSON.stringify(ScannerSamplePlan.extractLocsFromXml(urlsetXml)) === JSON.stringify(['https://example.org/', 'https://example.org/library']));
check('isSitemapIndex is false for a plain urlset', ScannerSamplePlan.isSitemapIndex(urlsetXml) === false);

const indexXml = `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://example.org/sitemap-a.xml</loc></sitemap><sitemap><loc>https://example.org/sitemap-b.xml</loc></sitemap></sitemapindex>`;
check('isSitemapIndex is true for a sitemapindex root', ScannerSamplePlan.isSitemapIndex(indexXml) === true);
check('extractLocsFromXml also works on a sitemap index (child sitemap URLs)', ScannerSamplePlan.extractLocsFromXml(indexXml).length === 2);

const entitiesXml = `<urlset><url><loc>https://example.org/search?a=1&amp;b=2</loc></url></urlset>`;
check('extractLocsFromXml decodes XML entities in <loc> text', ScannerSamplePlan.extractLocsFromXml(entitiesXml)[0] === 'https://example.org/search?a=1&b=2');
check('extractLocsFromXml handles empty/undefined input', ScannerSamplePlan.extractLocsFromXml(undefined).length === 0);

// ---- filterSameOriginCandidates ----

const rawLocs = [
	'https://example.org/',
	'https://example.org/library#main',
	'HTTPS://EXAMPLE.ORG/LIBRARY/', // duplicate of the above once normalised
	'https://other.example.org/elsewhere', // different origin — dropped
	'ftp://example.org/file', // wrong protocol — dropped
	'/relative-page', // resolved against origin
];
const sameOrigin = ScannerSamplePlan.filterSameOriginCandidates(rawLocs, 'https://example.org', 100);
check('filterSameOriginCandidates keeps only same-origin http(s) URLs, hash-stripped and deduplicated',
	JSON.stringify(sameOrigin) === JSON.stringify(['https://example.org/', 'https://example.org/library', 'https://example.org/relative-page'])
);
const manyLocs = Array.from({ length: 150 }, (_, i) => `https://example.org/page-${i}`);
check('filterSameOriginCandidates caps the result at the given cap', ScannerSamplePlan.filterSameOriginCandidates(manyLocs, 'https://example.org', 100).length === 100);
check('filterSameOriginCandidates defaults to SITEMAP_CANDIDATE_CAP when no cap is given', ScannerSamplePlan.filterSameOriginCandidates(manyLocs, 'https://example.org').length === ScannerSamplePlan.SITEMAP_CANDIDATE_CAP);
check('filterSameOriginCandidates returns empty array for an invalid origin', ScannerSamplePlan.filterSameOriginCandidates(rawLocs, 'not a url', 100).length === 0);
check('SITEMAP_CANDIDATE_CAP is 100', ScannerSamplePlan.SITEMAP_CANDIDATE_CAP === 100);
check('SITEMAP_INDEX_CHILD_CAP is 10', ScannerSamplePlan.SITEMAP_INDEX_CHILD_CAP === 10);

// ---- scoreCandidates (sitemap-scoring rework) ----
// Scan order: Home (introduces r1, r2) → Forms (no violations, forms
// detected) → Repeats-page (only r1, already seen) → New-error-page
// (introduces r3) → Template A / Template B (nothing at all) → an entry with
// no URL (skipped).

const scored = [
	{
		url: 'https://example.org/', name: 'Home', violationCount: 2, elementTypes: [],
		findings: [{ ruleId: 'r1', criteria: ['1.1.1'] }, { ruleId: 'r2', criteria: ['1.4.3'] }],
	},
	{ url: 'https://example.org/forms', name: 'Forms', violationCount: 0, elementTypes: ['forms'] },
	{
		url: 'https://example.org/repeats', name: 'Repeats page', violationCount: 1, elementTypes: [],
		findings: [{ ruleId: 'r1', criteria: ['1.1.1'] }],
	},
	{
		url: 'https://example.org/new-error', name: 'New error page', violationCount: 1, elementTypes: [],
		findings: [{ ruleId: 'r3', criteria: ['2.4.4'] }],
	},
	{ url: 'https://example.org/template-a', name: 'Template A', violationCount: 0, elementTypes: [] },
	{ url: 'https://example.org/template-b', name: 'Template B', violationCount: 0, elementTypes: [] },
	{ url: '', name: 'No URL – skipped' },
];

const scoring = ScannerSamplePlan.scoreCandidates(scored);
check('scoreCandidates keeps a page with new violations', scoring.keep.some(p => p.url === 'https://example.org/'));
check('a page with all-new violations reports the full new count', scoring.keep.find(p => p.url === 'https://example.org/').newViolationCount === 2);
check('scoreCandidates keeps a page with detected element types even with zero violations', scoring.keep.some(p => p.url === 'https://example.org/forms'));
check('scoreCandidates keeps a page whose violations are only partly repeats', scoring.keep.some(p => p.url === 'https://example.org/new-error'));
check('every keep entry is pre-ticked', scoring.keep.every(p => p.checked === true));

check('a page whose only violation repeats an earlier one lands in repeatsOnly', scoring.repeatsOnly.some(p => p.url === 'https://example.org/repeats'));
check('repeatsOnly reports zero new violations', scoring.repeatsOnly.find(p => p.url === 'https://example.org/repeats').newViolationCount === 0);
check('repeatsOnly is unticked by default', scoring.repeatsOnly.every(p => p.checked === false));
check('repeatsOnly states the repeat reason', scoring.repeatsOnly.every(p => p.reasons.length === 2 && p.reasons[1].length > 0));

check('scoreCandidates discards pages with neither violations nor elements', scoring.discard.length === 2);
check('discard entries are unticked', scoring.discard.every(p => p.checked === false));
check('discard entries state the no-errors-no-elements reason', scoring.discard.every(p => p.reasons.length === 1 && p.reasons[0].length > 0));
check('scoreCandidates skips entries with no URL', scoring.keep.length + scoring.repeatsOnly.length + scoring.discard.length === 6);

// Every candidate row shows its reasons, including "why" (error counts and/or
// detected elements), matching the required "3 errors (2 new); images, forms
// detected" shape.
const homeReasons = scoring.keep.find(p => p.url === 'https://example.org/').reasons;
check('a violations-only keep entry states the violation/new count', homeReasons.some(r => (r.match(/\b2\b/g) || []).length === 2));
const formsReasons = scoring.keep.find(p => p.url === 'https://example.org/forms').reasons;
check('an elements-only keep entry names the detected elements', formsReasons.some(r => r.includes('forms')));

// The keepRepeatedErrorPages setting pre-ticks the repeats-only group without
// moving it out of its own section (the UI still shows why).
const scoringKeepRepeats = ScannerSamplePlan.scoreCandidates(scored, { keepRepeatedErrorPages: true });
check('keepRepeatedErrorPages pre-ticks the repeats-only group', scoringKeepRepeats.repeatsOnly.find(p => p.url === 'https://example.org/repeats').checked === true);
check('keepRepeatedErrorPages still reports the repeat reason', scoringKeepRepeats.repeatsOnly.find(p => p.url === 'https://example.org/repeats').reasons.length === 2);
check('keepRepeatedErrorPages does not move repeats-only pages into keep', !scoringKeepRepeats.keep.some(p => p.url === 'https://example.org/repeats'));

check('scoreCandidates handles empty/undefined input', JSON.stringify(ScannerSamplePlan.scoreCandidates(undefined)) === JSON.stringify({ keep: [], repeatsOnly: [], discard: [], all: [] }));
check('scoreCandidates\' `all` is every record in true scan order regardless of group', scoring.all.map(r => r.url).join(',') === scored.filter(p => p.url).map(p => p.url).join(','));

// ---- countNewFindings (novelty helper extracted from scoreCandidates) ----

const novelSeen = new Set();
const novelFirst = ScannerSamplePlan.countNewFindings(novelSeen, [{ ruleId: 'r1', criteria: ['1.1.1'] }, { ruleId: 'r2', criteria: ['1.4.3'] }]);
check('countNewFindings counts every finding as new against an empty seen set', novelFirst === 2);
const novelSecond = ScannerSamplePlan.countNewFindings(novelSeen, [{ ruleId: 'r1', criteria: ['1.1.1'] }, { ruleId: 'r3', criteria: ['2.4.4'] }]);
check('countNewFindings only counts findings not already seen', novelSecond === 1);
check('countNewFindings handles empty/undefined findings', ScannerSamplePlan.countNewFindings(new Set(), undefined) === 0);
check('findingNoveltyKey is exported for callers that need to build their own seen sets', typeof ScannerSamplePlan.findingNoveltyKey === 'function');

// ---- SAMPLE_TARGET_DEFS / defaultSampleTargets ----

check('SAMPLE_TARGET_DEFS covers the required sample-composition targets',
	['homepage', 'help', 'forms', 'tables', 'documents', 'images', 'video', 'search']
		.every(id => ScannerSamplePlan.SAMPLE_TARGET_DEFS.some(t => t.id === id))
);
check('defaultSampleTargets enables every known target', Object.values(ScannerSamplePlan.defaultSampleTargets()).every(v => v === true));
check('defaultSampleTargets returns a fresh object each call (never a shared reference)',
	ScannerSamplePlan.defaultSampleTargets() !== ScannerSamplePlan.defaultSampleTargets()
);

// ---- existingCandidateFacts ----

const existingSessionPages = {
	'https://example.org/': { elementTypes: ['images'] },
};
const existingPlanForFacts = [
	{ url: 'https://example.org/', name: 'Home' },
	{ url: 'https://example.org/never-scanned', name: 'Never scanned' },
];
const facts = ScannerSamplePlan.existingCandidateFacts(existingPlanForFacts, existingSessionPages);
check('existingCandidateFacts carries a scanned plan entry\'s own elementTypes', facts[0].elementTypes.join(',') === 'images');
check('existingCandidateFacts gives an unscanned plan entry an empty elementTypes array', Array.isArray(facts[1].elementTypes) && facts[1].elementTypes.length === 0);
check('existingCandidateFacts handles empty/null input', ScannerSamplePlan.existingCandidateFacts(null, null).length === 0);

// ---- reviewCandidates (the target-aware review replacing the older
// "pre-tick anything with a detected element type" rule) ----

// The complaint this fixes directly: three pages in a row all have images.
// Only the first should pre-tick; the other two should say why not.
const imagesBatch = [
	{ url: 'https://example.org/a', name: 'Page A', newViolationCount: 0, elementTypes: ['images'] },
	{ url: 'https://example.org/b', name: 'Page B', newViolationCount: 0, elementTypes: ['images'] },
	{ url: 'https://example.org/c', name: 'Page C', newViolationCount: 0, elementTypes: ['images'] },
];
const imagesReview = ScannerSamplePlan.reviewCandidates(imagesBatch, { targets: ScannerSamplePlan.defaultSampleTargets(), existing: [] });
check('reviewCandidates pre-ticks only the first page with a repeated element signal (images-not-enough)',
	imagesReview.items[0].ticked === true && imagesReview.items[1].ticked === false && imagesReview.items[2].ticked === false
);
check('reviewCandidates never pre-ticks more than one page for the same target across a whole batch',
	imagesReview.items.filter(i => i.ticked).length === 1
);
check('reviewCandidates gives the first candidate a "first page with images" reason', imagesReview.items[0].reasons.includes(targetDef('images').firstReason));
check('reviewCandidates gives later candidates an honest "already covered" reason', imagesReview.items[1].reasons.some(r => r.includes(targetDef('images').plainLabel) && r !== targetDef('images').firstReason));
check('reviewCandidates unticked reasons also state "no new findings"', imagesReview.items[1].reasons.length === 2);

// New errors alone are enough to tick, regardless of targets.
const newErrorCandidate = ScannerSamplePlan.reviewCandidates(
	[{ url: 'https://example.org/broken', name: 'Broken page', newViolationCount: 2, elementTypes: [] }],
	{ existing: [] }
);
check('reviewCandidates ticks a candidate with new errors even with no target match', newErrorCandidate.items[0].ticked === true);
check('reviewCandidates states the new-error count as a reason', newErrorCandidate.items[0].reasons.length === 1 && /\b2\b/.test(newErrorCandidate.items[0].reasons[0]));

// A candidate can be ticked for new errors AND separately name a target it
// also happens to satisfy — combined reasons, matching the required
// "2 new errors; first page with forms" shape.
const combinedCandidate = ScannerSamplePlan.reviewCandidates(
	[{ url: 'https://example.org/apply', name: 'Apply', newViolationCount: 2, elementTypes: ['forms'] }],
	{ existing: [] }
);
check('reviewCandidates combines a new-error reason with a first-satisfied-target reason',
	combinedCandidate.items[0].reasons.length === 2
		&& /\b2\b/.test(combinedCandidate.items[0].reasons[0])
		&& combinedCandidate.items[0].reasons[1] === targetDef('forms').firstReason
);

// The keepRepeatedErrorPages preference reaches the ticks that are actually
// shown, not only the legacy scoreCandidates partition, so it changes a
// pre-tick.
const repeatOnlyCandidate = [{ url: 'https://example.org/repeats', name: 'Repeats', violationCount: 3, newViolationCount: 0, elementTypes: [] }];
const repeatsDefault = ScannerSamplePlan.reviewCandidates(repeatOnlyCandidate, { existing: [] });
check('a repeat-violations-only candidate stays unticked by default', repeatsDefault.items[0].ticked === false);
const repeatsKept = ScannerSamplePlan.reviewCandidates(repeatOnlyCandidate, { existing: [], keepRepeatedErrorPages: true });
check('keepRepeatedErrorPages pre-ticks a repeat-violations-only candidate in reviewCandidates', repeatsKept.items[0].ticked === true);
check('the kept candidate names the setting as its reason', repeatsKept.items[0].reasons.length === 1 && !repeatsDefault.items[0].reasons.includes(repeatsKept.items[0].reasons[0]));
check('keepRepeatedErrorPages never ticks a clean page',
	ScannerSamplePlan.reviewCandidates(
		[{ url: 'https://example.org/clean', name: 'Clean', violationCount: 0, newViolationCount: 0, elementTypes: [] }],
		{ existing: [], keepRepeatedErrorPages: true }
	).items[0].ticked === false);

// The existing sample plan already covers a target: the batch's own
// first-with-that-target page must NOT tick for it (though a genuinely new
// error would still tick it independently). Equal-length paths keep the
// homepage heuristic's tie-break deterministic (first-processed, i.e. the
// existing plan entry) so this test is only exercising the images target.
const existingCoversImages = [{ url: 'https://example.org/gallery1', name: 'Existing gallery', elementTypes: ['images'] }];
const coveredReview = ScannerSamplePlan.reviewCandidates(
	[{ url: 'https://example.org/gallery2', name: 'New gallery', newViolationCount: 0, elementTypes: ['images'] }],
	{ existing: existingCoversImages }
);
check('reviewCandidates does not tick a target already satisfied by the existing sample plan', coveredReview.items[0].ticked === false);
check('reviewCandidates names the already-covered target when the existing plan supplied it', coveredReview.items[0].reasons.some(r => r.includes(targetDef('images').plainLabel)));

// Disabled targets (via a settings checklist) never justify a tick.
const disabledTargetReview = ScannerSamplePlan.reviewCandidates(
	[{ url: 'https://example.org/forms-page', name: 'Forms page', newViolationCount: 0, elementTypes: ['forms'] }],
	{ targets: Object.assign(ScannerSamplePlan.defaultSampleTargets(), { forms: false }), existing: [] }
);
check('reviewCandidates never ticks for a disabled target', disabledTargetReview.items[0].ticked === false);

// Homepage detection: path '/' wins outright over a shorter-looking sibling.
const homepageBatch = [
	{ url: 'https://example.org/', name: 'Home' },
	{ url: 'https://example.org/a', name: 'Short path' },
];
const homepageReview = ScannerSamplePlan.reviewCandidates(homepageBatch, { targets: { homepage: true }, existing: [] });
check('reviewCandidates identifies the literal root path as the homepage', homepageReview.items[0].targetIds.includes('homepage'));
check('reviewCandidates does not also call a shorter sibling path the homepage once a root page exists', !homepageReview.items[1].targetIds.includes('homepage'));

// Help-page detection by URL/title wording.
const helpReview = ScannerSamplePlan.reviewCandidates(
	[{ url: 'https://example.org/help-and-support', name: 'Help and support' }],
	{ targets: { help: true }, existing: [] }
);
check('reviewCandidates detects a help/support page from its URL/title', helpReview.items[0].targetIds.includes('help'));

// The "sample coverage" unmet-targets line names every enabled target no
// page (existing or reviewed) satisfies. Everything but forms/images is
// explicitly disabled, since reviewCandidates merges a partial `targets`
// object over the full (all-enabled) defaults rather than replacing them.
const unmetReview = ScannerSamplePlan.reviewCandidates(
	[{ url: 'https://example.org/plain', name: 'Plain page', newViolationCount: 0, elementTypes: [] }],
	{
		targets: Object.assign(ScannerSamplePlan.defaultSampleTargets(), {
			homepage: false, help: false, tables: false, documents: false, video: false, search: false,
			// The WCAG-EM targets are disabled here too — this
			// case is about forms/images being the only enabled unmet pair.
			accessibility: false, contact: false, legal: false, settings: false,
		}),
		existing: [],
	}
);
// Unmet targets are named as page types (checklistLabel) — the callout that
// shows them is a recommendation, not a failure list.
check('reviewCandidates\' unmetTargets names every still-unmet enabled target as a page type',
	unmetReview.unmetTargets.includes(targetDef('forms').checklistLabel)
	&& unmetReview.unmetTargets.includes(targetDef('images').checklistLabel)
);
check('reviewCandidates\' unmetTargets never names a disabled target', unmetReview.unmetTargets.length === 2);

check('reviewCandidates handles empty/undefined candidates', ScannerSamplePlan.reviewCandidates(undefined, {}).items.length === 0);
check('reviewCandidates handles missing options entirely', Array.isArray(ScannerSamplePlan.reviewCandidates([], undefined).unmetTargets));

// ---- sampleCoverage (the page types list) ----

const coverageTargets = Object.assign(
	Object.keys(ScannerSamplePlan.defaultSampleTargets()).reduce((o, id) => { o[id] = false; return o; }, {}),
	{ homepage: true, images: true, video: true, tables: true, search: true, legal: true }
);
const coveragePages = ScannerSamplePlan.existingCandidateFacts([
	{ url: 'https://example.org/', name: 'Home' },
	{ url: 'https://example.org/services', name: 'Services' },
	{ url: 'https://example.org/privacy', name: 'Privacy' },
], {
	'https://example.org/': { elementTypes: ['images', 'search'], consistency: { ways: { search: false } } },
	'https://example.org/services': { elementTypes: ['images', 'tables', 'video'] },
});
const typeCoverage = ScannerSamplePlan.sampleCoverage(coveragePages, { targets: coverageTargets, absent: ['legal', 'search', 'video'] });
const stateOf = id => (typeCoverage.rows.find(row => row.id === id) || {}).state;
check('sampleCoverage lists only enabled targets, in the targets table order',
	typeCoverage.rows.map(row => row.id).join(',') === 'homepage,tables,images,video,search,legal');
check('sampleCoverage marks a type met when a sample page has it', stateOf('homepage') === 'met' && stateOf('tables') === 'met');
check('sampleCoverage names every page that has a type', typeCoverage.rows.find(row => row.id === 'images').pages.map(p => p.name).join(',') === 'Home,Services');
check('a page that has a type marked absent still counts as met', stateOf('video') === 'met' && stateOf('legal') === 'met');
check('a marked type no page has reads as absent', stateOf('search') === 'absent');
check('the consistency snapshot overrules the element detector for search', typeCoverage.rows.find(row => row.id === 'search').pages.length === 0);
check('sampleCoverage counts met rows against the rows not marked absent', typeCoverage.met === 5 && typeCoverage.total === 5);
check('sampleCoverage counts the sample pages not scanned yet', typeCoverage.unscanned === 1);

const searchOnly = { homepage: false, help: false, forms: false, tables: false, documents: false, images: false, video: false, accessibility: false, contact: false, legal: false, settings: false };
const searchCoverage = ScannerSamplePlan.sampleCoverage(
	[{ url: 'https://example.org/find', name: 'Find', elementTypes: [], scanned: true, ways: { search: true } }],
	{ targets: searchOnly }
);
check('a site search in the consistency snapshot meets the search type without a detected element',
	searchCoverage.rows.length === 1 && searchCoverage.rows[0].state === 'met' && searchCoverage.met === 1 && searchCoverage.total === 1);
const unmetSearch = ScannerSamplePlan.sampleCoverage([], { targets: searchOnly });
check('an empty sample leaves every enabled type unmet', unmetSearch.rows[0].state === 'unmet' && unmetSearch.met === 0 && unmetSearch.total === 1 && unmetSearch.unscanned === 0);
check('sampleCoverage handles missing input', ScannerSamplePlan.sampleCoverage(undefined, undefined).rows.length === ScannerSamplePlan.SAMPLE_TARGET_DEFS.length);

// The review callout's unmet list and the page types list never disagree,
// and a type marked absent drops out of both.
const agreeExisting = ScannerSamplePlan.existingCandidateFacts([{ url: 'https://example.org/', name: 'Home' }], { 'https://example.org/': { elementTypes: ['images'] } });
const agreeCandidates = [{ url: 'https://example.org/apply', name: 'Apply', newViolationCount: 0, elementTypes: ['forms'] }];
const agreeReview = ScannerSamplePlan.reviewCandidates(agreeCandidates, { existing: agreeExisting, absent: ['video'] });
const agreeCoverage = ScannerSamplePlan.sampleCoverage(agreeExisting.concat(agreeCandidates), { absent: ['video'] });
check('reviewCandidates\' unmet ids match the page types list\'s unmet rows',
	agreeReview.unmetTargetIds.join(',') === agreeCoverage.rows.filter(row => row.state === 'unmet').map(row => row.id).join(','));
check('reviewCandidates leaves a type marked absent out of its unmet lists',
	!agreeReview.unmetTargetIds.includes('video') && !agreeReview.unmetTargets.includes(targetDef('video').checklistLabel)
	&& agreeReview.unmetTargetIds.length === agreeReview.unmetTargets.length && agreeReview.unmetTargetIds.includes('tables'));

// ---- removePlanEntry ----

const removalPlan = [
	{ workbenchId: 'wb-1', name: 'Home', url: 'https://example.org/' },
	{ workbenchId: null, name: 'Library', url: 'https://example.org/library' },
];
const afterRemoval = ScannerSamplePlan.removePlanEntry(removalPlan, 'HTTPS://EXAMPLE.ORG/LIBRARY/');
check('removePlanEntry removes the matching entry by normalised URL', afterRemoval.length === 1 && afterRemoval[0].url === 'https://example.org/');
check('removePlanEntry never mutates the input array', removalPlan.length === 2);
check('removePlanEntry leaves the plan unchanged when nothing matches',
	ScannerSamplePlan.removePlanEntry(removalPlan, 'https://example.org/nowhere').length === 2
);
check('removePlanEntry removes a workbenchId-carrying entry just as well as a plain one',
	ScannerSamplePlan.removePlanEntry(removalPlan, 'https://example.org/').every(e => e.workbenchId !== 'wb-1')
);
check('removePlanEntry handles empty/null input', ScannerSamplePlan.removePlanEntry(null, 'https://example.org/').length === 0);

if (failures) {
	console.error(`${failures} sample-plan smoke check(s) failed.`);
	process.exit(1);
}
console.log('All sample-plan smoke checks passed.');
process.exit(0);
