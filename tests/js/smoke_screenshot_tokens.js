// Focused smoke for the screenshot reference token and the walkers that move
// screenshot payloads in and out of a stored audit.
//
// Run: node tests/js/smoke_screenshot_tokens.js
//
// Acceptance gate under test:
//   "A stored audit may name a screenshot instead of carrying it, and the
//    audit that comes back is the audit that went in."
//
// The failures these guard are the quiet ones: a walker that misses one nested
// image field ships base64 into localStorage anyway; a walker that copies a
// branch it did not change makes a browser without an evidence store store
// different bytes than it stored yesterday; a token that survives into an
// export ships a file that means nothing on another machine.
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const SHOT_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const SHOT_B = 'data:image/jpeg;base64,ZmV0dGxlIHNjcmVlbnNob3Q=';
const SHOT_C = 'data:image/webp;base64,c3dlZXBhYmxl';
const ID_A = 's1k9c2x4a7f1';
const ID_B = 's1k9c2x4b8g2';
const ID_C = 's1k9c2x4c9h3';
const REF_A = WorkbenchStorage.screenshotRef(ID_A);
const REF_B = WorkbenchStorage.screenshotRef(ID_B);
const REF_C = WorkbenchStorage.screenshotRef(ID_C);

// Every nested shape an audit puts a screenshot in: a finding's single image
// and its list, a merged Scanner occurrence inside it, a checklist answer, the
// customisation before-image and a per-browser result.
function auditFixture() {
	return {
		projectDetails: { 'project-title': 'Token smoke', 'audit-target': 'website' },
		samplePages: [{ id: 'p1', name: 'Home', url: 'https://example.test/' }],
		findings: [
			{
				id: 1,
				description: 'The hero image has no text alternative.',
				image: SHOT_A,
				images: [SHOT_A, SHOT_B],
				sourceOccurrences: [
					{ pageId: 'p1', sourceFinding: { id: 'sc-1', image: SHOT_B, images: [SHOT_C] } },
				],
			},
			{ id: 2, description: 'The skip link is not visible on focus.', images: [] },
		],
		checklist: {
			'q-p1-alt': { answer: 'no', image: SHOT_A, screenshotState: 'present' },
			'q-p1-colour': {
				answer: 'yes',
				customisationBeforeImage: SHOT_C,
				browserResults: [{ browser: 'firefox', image: SHOT_B }, { browser: 'chrome', image: '' }],
			},
			'q-p1-focus': { answer: 'na', image: null, rounds: 2, retested: false },
		},
		elementLog: [],
		elementInventory: {},
		preferences: { reportTextStyle: 'prose', missing: null },
	};
}

const REFS = new Map([[SHOT_A, REF_A], [SHOT_B, REF_B], [SHOT_C, REF_C]]);
const BLOBS = new Map([[ID_A, SHOT_A], [ID_B, SHOT_B], [ID_C, SHOT_C]]);
const refFor = url => REFS.get(url);
const dataUrlFor = id => BLOBS.get(id);

function deepFreeze(value) {
	if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
	Object.freeze(value);
	Object.keys(value).forEach(key => deepFreeze(value[key]));
	return value;
}

// ---------------------------------------------------------------------------
// The token
// ---------------------------------------------------------------------------

check('the module publishes the reference prefix',
	WorkbenchStorage.SCREENSHOT_REF_PREFIX === 'fettle-screenshot:1:', WorkbenchStorage.SCREENSHOT_REF_PREFIX);
check('a reference is the prefix and the id, and reads back as its id',
	REF_A === `fettle-screenshot:1:${ID_A}`
	&& WorkbenchStorage.isScreenshotRef(REF_A)
	&& WorkbenchStorage.screenshotRefId(REF_A) === ID_A, REF_A);

// The ids the product will mint: 's' + base36 time + six base36 characters,
// the shape newId() already uses. Every one must survive the round trip, or a
// screenshot becomes unreachable on a machine whose clock or random draw
// produced a character the pattern did not allow.
let minted = 0;
for (let i = 0; i < 500; i += 1) {
	const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
	const ref = WorkbenchStorage.screenshotRef(id);
	if (WorkbenchStorage.isScreenshotRef(ref) && WorkbenchStorage.screenshotRefId(ref) === id) minted += 1;
}
check('every id of the shape the product mints round trips', minted === 500, `${minted} of 500`);

const notRefs = [
	['a bare id', ID_A],
	['another representation version', `fettle-screenshot:2:${ID_A}`],
	['an upper-case id', 'fettle-screenshot:1:S1K9C2X4'],
	['an empty id', 'fettle-screenshot:1:'],
	['an over-long id', `fettle-screenshot:1:${'a'.repeat(65)}`],
	['an id with a separator in it', 'fettle-screenshot:1:s1k9/c2x4'],
	['a reference inside a sentence', `see ${REF_A} for the evidence`],
	['a reference used as a path', `https://example.test/${REF_A}`],
	['a data URL', SHOT_A],
	['an empty string', ''],
	['null', null],
	['a number', 42],
	['an object', { ref: REF_A }],
];
check('nothing but a well-formed reference is treated as one',
	notRefs.every(([, value]) => !WorkbenchStorage.isScreenshotRef(value)),
	notRefs.filter(([, value]) => WorkbenchStorage.isScreenshotRef(value)).map(([label]) => label).join(', '));
check('a value that is not a reference has no id',
	notRefs.every(([, value]) => WorkbenchStorage.screenshotRefId(value) === ''));
check('surrounding whitespace does not hide a reference',
	WorkbenchStorage.isScreenshotRef(` \n ${REF_A} `) && WorkbenchStorage.screenshotRefId(`  ${REF_A}\t`) === ID_A);

// The reason the token is scheme-shaped. A reference that reaches an img src
// before hydration resolves must fail in the browser, not travel to the server:
// as a scheme it is left alone, where a bare id would be resolved against the
// page and fetched.
const asUrl = new URL(REF_A, 'https://example.test/audit/page.html');
check('a reference resolves as its own scheme, so a stale img src makes no request',
	asUrl.protocol === 'fettle-screenshot:' && asUrl.href === REF_A, asUrl.href);
check('a bare id would have been fetched from the server instead',
	new URL(ID_A, 'https://example.test/audit/page.html').href === `https://example.test/audit/${ID_A}`);

// Not a11y-prefixed on purpose: the compatibility registry scan claims every
// a11y-prefixed key it finds, and a storage-value format is not one of those.
check('the reference carries no a11y-prefixed key', !/a11y/i.test(REF_A), REF_A);

// ---------------------------------------------------------------------------
// The walkers reach every screenshot an audit holds
// ---------------------------------------------------------------------------

const audit = auditFixture();
const beforeJson = JSON.stringify(audit);

const collected = WorkbenchStorage.collectScreenshotDataUrls(audit);
check('every distinct data URL in the audit is collected once',
	collected.size === 3 && collected.has(SHOT_A) && collected.has(SHOT_B) && collected.has(SHOT_C),
	`${collected.size}: ${Array.from(collected).map(url => url.slice(0, 24)).join(' | ')}`);
check('nothing that is not a data URL is collected',
	Array.from(collected).every(url => url.startsWith('data:')));
check('collecting reads a structure without changing it', JSON.stringify(audit) === beforeJson);
check('the collectors tolerate the empty cases',
	WorkbenchStorage.collectScreenshotDataUrls(null).size === 0
	&& WorkbenchStorage.collectScreenshotDataUrls(undefined).size === 0
	&& WorkbenchStorage.collectScreenshotDataUrls('').size === 0
	&& WorkbenchStorage.collectScreenshotDataUrls(7).size === 0);

// The sweep reads the stored audit and its backup into one reachable set.
const accumulated = new Set();
WorkbenchStorage.collectScreenshotDataUrls({ image: SHOT_A }, accumulated);
WorkbenchStorage.collectScreenshotDataUrls({ nested: [{ image: SHOT_B }] }, accumulated);
check('a supplied set accumulates across structures', accumulated.size === 2 && accumulated.has(SHOT_B));

const usedIds = new Set();
const shell = WorkbenchStorage.externaliseScreenshots(audit, refFor, usedIds);
const shellJson = JSON.stringify(shell);

// One assertion covers walker completeness: a field the walk missed would still
// be carrying its base64.
check('the externalised shell carries no screenshot bytes at all',
	!shellJson.includes('data:image/'), shellJson.slice(0, 240));
check('every screenshot position holds its reference instead',
	shell.findings[0].image === REF_A
	&& shell.findings[0].images[0] === REF_A
	&& shell.findings[0].images[1] === REF_B
	&& shell.findings[0].sourceOccurrences[0].sourceFinding.image === REF_B
	&& shell.findings[0].sourceOccurrences[0].sourceFinding.images[0] === REF_C
	&& shell.checklist['q-p1-alt'].image === REF_A
	&& shell.checklist['q-p1-colour'].customisationBeforeImage === REF_C
	&& shell.checklist['q-p1-colour'].browserResults[0].image === REF_B,
	shellJson.slice(0, 240));
check('externalising does not modify the audit it was given', JSON.stringify(audit) === beforeJson);
check('the shell is markedly smaller than the audit',
	WorkbenchStorage.byteLength(shellJson) < WorkbenchStorage.byteLength(beforeJson));
check('the ids used are reported for the sweep',
	usedIds.size === 3 && usedIds.has(ID_A) && usedIds.has(ID_B) && usedIds.has(ID_C),
	Array.from(usedIds).join(', '));

check('everything that is not a screenshot survives externalisation unchanged',
	shell.projectDetails['project-title'] === 'Token smoke'
	&& shell.samplePages[0].url === 'https://example.test/'
	&& shell.findings[0].id === 1
	&& shell.findings[0].description === 'The hero image has no text alternative.'
	&& shell.checklist['q-p1-focus'].image === null
	&& shell.checklist['q-p1-focus'].rounds === 2
	&& shell.checklist['q-p1-focus'].retested === false
	&& shell.checklist['q-p1-colour'].browserResults[1].image === ''
	&& shell.findings[1].images.length === 0
	&& shell.preferences.missing === null);
check('key order is preserved, so the stored audit keeps its shape',
	JSON.stringify(Object.keys(shell.findings[0])) === JSON.stringify(Object.keys(audit.findings[0]))
	&& JSON.stringify(Object.keys(shell)) === JSON.stringify(Object.keys(audit)));

const refIds = WorkbenchStorage.collectScreenshotRefs(shell);
check('every reference id in the shell is collected once',
	refIds.size === 3 && refIds.has(ID_A) && refIds.has(ID_B) && refIds.has(ID_C),
	Array.from(refIds).join(', '));
check('the reference collector ignores data URLs and ordinary text',
	WorkbenchStorage.collectScreenshotRefs(audit).size === 0
	&& WorkbenchStorage.collectScreenshotRefs(null).size === 0
	&& WorkbenchStorage.collectScreenshotRefs({ note: `see ${REF_A}` }).size === 0);

// ---------------------------------------------------------------------------
// The round trip
// ---------------------------------------------------------------------------

const report = { missing: 0 };
const restored = WorkbenchStorage.inlineScreenshots(shell, dataUrlFor, report);
check('hydrating the shell reproduces the audit byte for byte',
	JSON.stringify(restored) === beforeJson,
	JSON.stringify(restored).slice(0, 240));
check('a complete hydration reports nothing missing', report.missing === 0);
check('hydrating does not modify the shell it was given', JSON.stringify(shell) === shellJson);

// Running the externalisation again must be a no-op: a stored audit is written
// on every save, and a reference already in place is already the stored form.
const secondIds = new Set();
const twice = WorkbenchStorage.externaliseScreenshots(shell, refFor, secondIds);
check('externalising an already externalised audit changes nothing',
	twice === shell && secondIds.size === 3 && secondIds.has(ID_A));

// A screenshot whose blob was refused has no reference, and stays inline: the
// stored audit is self-sufficient for everything the store does not hold.
const partialIds = new Set();
const partial = WorkbenchStorage.externaliseScreenshots(audit, url => (url === SHOT_A ? REF_A : ''), partialIds);
check('a screenshot with no reference stays inline',
	partial.findings[0].image === REF_A
	&& partial.findings[0].images[1] === SHOT_B
	&& partial.checklist['q-p1-colour'].customisationBeforeImage === SHOT_C
	&& partialIds.size === 1 && partialIds.has(ID_A));
check('a partly externalised audit still hydrates to the original',
	JSON.stringify(WorkbenchStorage.inlineScreenshots(partial, dataUrlFor)) === beforeJson);

// A reference that could never be looked up again must not reach the store.
const malformed = ['nope', '', 'fettle-screenshot:1:', 'AUDITPAD-SCREENSHOT:1:S1', `fettle-screenshot:2:${ID_A}`, null, 7];
check('a malformed reference is refused and the data URL is kept',
	malformed.every(bad => WorkbenchStorage.externaliseScreenshots({ image: SHOT_A }, () => bad).image === SHOT_A),
	malformed.filter(bad => WorkbenchStorage.externaliseScreenshots({ image: SHOT_A }, () => bad).image !== SHOT_A).join(' | '));

// ---------------------------------------------------------------------------
// A browser with no evidence store stores exactly what it stored before
// ---------------------------------------------------------------------------

check('with no reference for anything, the audit comes back as itself',
	WorkbenchStorage.externaliseScreenshots(audit, () => '') === audit
	&& WorkbenchStorage.externaliseScreenshots(audit, undefined) === audit
	&& WorkbenchStorage.externaliseScreenshots(audit, null) === audit);
check('an audit with no screenshots at all comes back as itself',
	WorkbenchStorage.externaliseScreenshots(audit.samplePages, refFor) === audit.samplePages);

// Structural sharing, branch by branch: only what changed is rebuilt.
check('untouched branches are shared rather than copied',
	shell.samplePages === audit.samplePages
	&& shell.projectDetails === audit.projectDetails
	&& shell.findings[1] === audit.findings[1]
	&& shell.checklist['q-p1-focus'] === audit.checklist['q-p1-focus']
	&& shell.findings !== audit.findings
	&& shell.findings[0] !== audit.findings[0]);

// The strongest purity proof available: a frozen audit cannot be written to,
// so a walk that survives it never wrote to its argument.
const frozen = deepFreeze(auditFixture());
let frozenError = null;
let frozenShell = null;
try {
	frozenShell = WorkbenchStorage.externaliseScreenshots(frozen, refFor);
	WorkbenchStorage.inlineScreenshots(frozenShell, dataUrlFor, { missing: 0 });
	WorkbenchStorage.collectScreenshotDataUrls(frozen);
	WorkbenchStorage.collectScreenshotRefs(frozenShell);
} catch (error) {
	frozenError = error;
}
check('a frozen audit walks without a single write',
	!frozenError && frozenShell && frozenShell.findings[0].image === REF_A,
	frozenError && frozenError.message);

// ---------------------------------------------------------------------------
// A reference must never leave this browser
// ---------------------------------------------------------------------------

const missingReport = { missing: 0 };
const orphaned = WorkbenchStorage.inlineScreenshots(shell, () => undefined, missingReport);
const orphanedJson = JSON.stringify(orphaned);
check('a reference with no screenshot behind it is emptied, never exported',
	!orphanedJson.includes('fettle-screenshot:') && orphaned.findings[0].image === '',
	orphanedJson.slice(0, 240));
// Eight places held a reference, and three screenshots stood behind them. Copy
// that says "screenshots" has to count the screenshots.
check('every place an unresolved reference stood is counted',
	missingReport.missing === 8, String(missingReport.missing));
check('the screenshots behind them are counted separately',
	missingReport.missingIds instanceof Set
	&& missingReport.missingIds.size === 3
	&& missingReport.missingIds.has(ID_A),
	missingReport.missingIds && Array.from(missingReport.missingIds).join(', '));
check('a hydration that resolved everything reports no ids at all',
	report.missing === 0 && (!report.missingIds || report.missingIds.size === 0));
check('the audit text survives a hydration that found nothing',
	orphaned.findings[0].description === 'The hero image has no text alternative.'
	&& orphaned.checklist['q-p1-alt'].answer === 'no');
check('a hydration with no lookup at all still refuses to ship a reference',
	!JSON.stringify(WorkbenchStorage.inlineScreenshots(shell)).includes('fettle-screenshot:'));
check('hydration leaves an audit that holds no reference as itself',
	WorkbenchStorage.inlineScreenshots(audit, dataUrlFor) === audit);

// ---------------------------------------------------------------------------
// The rolling backup
// ---------------------------------------------------------------------------
// stripEmbeddedImages blanks payloads and keeps names, which is what lets the
// backup recover the screenshots it could only drop before.

const strippedShell = WorkbenchStorage.stripEmbeddedImages(shell);
check('the backup keeps a reference where it used to keep an empty string',
	strippedShell.findings[0].image === REF_A
	&& strippedShell.checklist['q-p1-alt'].image === REF_A
	&& strippedShell.findings[0].sourceOccurrences[0].sourceFinding.images[0] === REF_C);
check('a backup made from references still recovers the screenshots',
	JSON.stringify(WorkbenchStorage.inlineScreenshots(strippedShell, dataUrlFor)) === beforeJson);
check('a screenshot still inline is still dropped from the backup',
	WorkbenchStorage.stripEmbeddedImages(partial).findings[0].images[1] === ''
	&& WorkbenchStorage.stripEmbeddedImages(partial).findings[0].image === REF_A);
check('an audit with no references is backed up exactly as before',
	JSON.stringify(WorkbenchStorage.stripEmbeddedImages(audit)).includes('"image":""')
	&& !JSON.stringify(WorkbenchStorage.stripEmbeddedImages(audit)).includes('data:image/'));

console.log(failures ? `\nFAILED (${failures})` : '\nScreenshot token checks passed');
process.exit(failures ? 1 : 0);
