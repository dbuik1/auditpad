// Focused smoke for AI provenance: one shape, carried through export and
// import, shown beside untouched wording, and counted as an advisory
// readiness issue rather than a block.
//
// The load-bearing check is the round trip. normaliseProvenance rebuilds the
// object from an allow-list, so a stamp field it does not name would be
// destroyed by the next import — an export that quietly loses the flag is
// exactly the failure this file exists to catch.
//
// It also pins the withdrawn-feature case: a stamp naming a feature that has
// since been removed from the manifest still loads, still round-trips, and
// still reads as unreviewed AI wording.
//
// Run: node tests/js/smoke_ai_provenance.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench');
const FettleReportProse = require(path.join(ROOT, 'app', 'report-prose.js'));
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const FettleReportReadiness = require(path.join(ROOT, 'app', 'report-readiness.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('AI provenance');

const STAMP = FettleAi.stamp({
	model: 'test-model',
	service: 'https://ai.example.test/api/v1',
	generatedAt: '2026-08-20T09:00:00.000Z',
	feature: 'criterion-prose-polish',
	promptVersion: 1,
	contextFingerprint: 'fai1:a1b2c3d4e5f60718',
});

// ---- 1. One shape, owned by the client ---------------------------------

check("'ai' is a provenance source both products accept",
	FettleReportProse.VALID_SOURCES.includes('ai'));
check('the stamp names the service host only, never the whole address',
	STAMP.service === 'ai.example.test');
check('the stamp fields and the allow-list are the same list',
	JSON.stringify(FettleAi.STAMP_KEYS.slice().sort()) === JSON.stringify(FettleReportProse.AI_STAMP_KEYS.slice().sort()),
	`${FettleAi.STAMP_KEYS} vs ${FettleReportProse.AI_STAMP_KEYS}`);
check('the stamp is frozen', Object.isFrozen(STAMP));
check('the same context always fingerprints the same way',
	FettleAi.fingerprint({ b: 2, a: [1, 'x'] }) === FettleAi.fingerprint({ a: [1, 'x'], b: 2 }));
check('a different context fingerprints differently',
	FettleAi.fingerprint({ a: 1 }) !== FettleAi.fingerprint({ a: 2 }));
check('the fingerprint declares its own version', FettleAi.fingerprint({}).startsWith('fai1:'));

// ---- 2. The round trip --------------------------------------------------

const stamped = FettleReportProse.provenance('ai', undefined, { ai: Object.assign({ smuggled: 'no' }, STAMP) });
check('a stamped provenance carries the source and the whole stamp',
	stamped.source === 'ai' && JSON.stringify(stamped.ai) === JSON.stringify(STAMP), JSON.stringify(stamped));
check('a field outside the allow-list never enters the stamp', stamped.ai.smuggled === undefined);

// The writing mode a request was made under rides in the stamp beside the
// style, and only a mode the client knows is kept.
const MODED = FettleAi.stamp(Object.assign({}, STAMP, { service: 'https://ai.example.test/api/v1', mode: 'proofread', style: 'neutral@1' }));
check('the stamp records a known writing mode and drops an unknown one',
	MODED.mode === 'proofread' && FettleAi.stamp({ mode: 'freestyle' }).mode === undefined && !('mode' in STAMP));
check('the writing mode survives the report prose allow-list and an import',
	FettleReportProse.normaliseProvenance(JSON.parse(JSON.stringify(FettleReportProse.provenance('ai', undefined, { ai: MODED })))).ai.mode === 'proofread');

const roundTripped = FettleReportProse.normaliseProvenance(JSON.parse(JSON.stringify(stamped)));
check('an export and a re-import keep the whole stamp',
	JSON.stringify(roundTripped) === JSON.stringify(stamped), JSON.stringify(roundTripped));

const edited = FettleReportProse.normaliseProvenance({ source: 'edited', upstreamSource: 'ai', ai: STAMP });
check('an edited draft keeps the trail as its upstream source',
	edited.source === 'edited' && edited.upstreamSource === 'ai' && JSON.stringify(edited.ai) === JSON.stringify(STAMP));
check('a provenance with no stamp gains no empty one',
	FettleReportProse.normaliseProvenance({ source: 'tester' }).ai === undefined);
check('a stamp holding nothing usable is dropped rather than half-kept',
	FettleReportProse.provenance('ai', undefined, { ai: { model: '', promptVersion: 0 } }).ai === undefined);
check('an unknown source still normalises rather than being refused',
	FettleReportProse.normaliseProvenance({ source: 'from-the-future' }, 'imported').source === 'imported');

/* A feature can be withdrawn after a tester has already used it — F15
   severity suggestion was built and then removed on the owner's decline. The
   stamp reader keys on the allow-list of stamp fields, never on the manifest,
   so an audit carrying a stamp for a feature absent from the manifest still
   loads and still round-trips whole. */
const withdrawnFeatureId = 'severity-suggestion';
check('the withdrawn feature really is gone from the manifest',
	!FettleAi.featureById(withdrawnFeatureId),
	FettleAi.AI_FEATURES.map(entry => entry.id).join(', '));
const withdrawnStamp = FettleAi.stamp(Object.assign({}, STAMP, { feature: withdrawnFeatureId }));
const withdrawn = FettleReportProse.provenance('ai', undefined, { ai: withdrawnStamp });
check('a stamp naming a feature that no longer exists is still kept whole',
	withdrawn.source === 'ai' && withdrawn.ai.feature === withdrawnFeatureId,
	JSON.stringify(withdrawn));
check('a stamp naming a feature that no longer exists survives an export and a re-import',
	JSON.stringify(FettleReportProse.normaliseProvenance(JSON.parse(JSON.stringify(withdrawn))))
	=== JSON.stringify(withdrawn));
check('a withdrawn feature’s draft is still recognisable as unreviewed AI wording',
	FettleReportProse.isUnreviewedAi(withdrawn) === true);
check('untouched AI wording is recognisable as such',
	FettleReportProse.isUnreviewedAi(stamped) === true && FettleReportProse.isUnreviewedAi(edited) === false);

/* The quiet shape an accepted proofread correction takes. It is the
   auditor's own wording with an AI touch upstream, so it carries the whole
   trail and none of the noise: no drafted flag, no advisory count, and the
   same shape coming back from an export. */
const corrected = FettleReportProse.provenance('edited', 'ai', { ai: STAMP });
check('a proofread correction records the auditor as the source and AI upstream',
	corrected.source === 'edited' && corrected.upstreamSource === 'ai'
	&& JSON.stringify(corrected.ai) === JSON.stringify(STAMP), JSON.stringify(corrected));
check('a proofread correction is never an unreviewed AI draft',
	FettleReportProse.isUnreviewedAi(corrected) === false);
check('the quiet shape survives an export and a re-import unchanged',
	JSON.stringify(FettleReportProse.normaliseProvenance(JSON.parse(JSON.stringify(corrected))))
	=== JSON.stringify(corrected));

// The Scanner's export validator must accept a Workbench-drafted answer
// coming back, or a round trip through both products refuses itself.
const exportSource = fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'export.js'), 'utf8');
check("the Scanner's export validator accepts the 'ai' source",
	/'generated', 'tester', 'imported', 'edited', 'ai'/.test(exportSource));

// ---- 3. The advisory readiness issue -----------------------------------

const clean = FettleReportReadiness.evaluate({
	finalSummary: { present: true },
	templateAnchors: { status: 'passed' },
});
check('an audit with no AI drafts raises nothing', clean.advisories.length === 0 && clean.status === 'publication-ready');

const drafted = FettleReportReadiness.evaluate({
	finalSummary: { present: true },
	templateAnchors: { status: 'passed' },
	aiDraftedUnreviewed: { count: 3 },
});
check('unreviewed AI wording raises the advisory code',
	drafted.advisories.includes('ai-drafted-unreviewed'), JSON.stringify(drafted.advisories));
check('the advisory never becomes a blocking issue', drafted.issues.length === 0);
check('the advisory never changes the readiness status', drafted.status === 'publication-ready');
check('the contract marks the check advisory',
	FettleReportReadiness.contract.checks.aiDraftedUnreviewed.advisory === true
	&& FettleReportReadiness.contract.checks.aiDraftedUnreviewed.issueCode === 'ai-drafted-unreviewed');
check('the readiness contract stays on version 1, additively',
	FettleReportReadiness.contract.schemaVersion === 1);

// ---- 4. The visible flag, in a real Workbench --------------------------

const QUESTION = 'q-p1-page-title';
const boot = bootWorkbench({
	beforeScripts(window) {
		window.localStorage.setItem('a11yAuditData', JSON.stringify({
			projectDetails: { 'project-title': 'Provenance smoke' },
			samplePages: [],
			findings: [],
			elementInventory: {},
			checklist: {
				[QUESTION]: {
					answer: 'no',
					reportText: 'Wording an AI service drafted.',
					reportTextProvenance: Object.assign({ contentVersion: 1, templateVersion: 1 }, { source: 'ai', ai: STAMP }),
				},
			},
		}));
	},
});
const { window, document } = boot;
const field = document.querySelector(`textarea[data-question-id="${QUESTION}"][data-input-key="reportText"]`);
check('the report-text field is rendered for the drafted answer', !!field);
const flag = document.querySelector('.ai-draft-flag');
check('untouched AI wording carries a visible flag', !!flag);
check('the flag reads as a standing property, not an alert',
	flag && flag.textContent === WorkbenchCopy.ai.draftedFlag
	&& flag.classList.contains('provenance-note')
	&& !flag.hasAttribute('role') && !flag.hasAttribute('aria-live'), flag && flag.outerHTML);

field.value = 'Wording the auditor rewrote.';
field.dispatchEvent(new window.Event('input', { bubbles: true }));

check('the flag goes once the auditor has been through the wording',
	document.querySelectorAll('.ai-draft-flag').length === 0);

// The keystroke save waits out its own delay before it writes.
setTimeout(() => {
	const after = JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist[QUESTION].reportTextProvenance;
	check('an edit moves the source to edited', after.source === 'edited', JSON.stringify(after));
	check('an edit keeps the AI source upstream', after.upstreamSource === 'ai');
	check('an edit keeps the whole stamp in the data', JSON.stringify(after.ai) === JSON.stringify(STAMP));
	boot.close();

	// ---- 5. An audit stamped by a feature absent from the manifest -------
	//
	// A tester's saved audit can carry a stamp from a feature since withdrawn.
	// It must open like any other audit and keep its trail.
	const withdrawnBoot = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails: { 'project-title': 'Withdrawn feature smoke' },
				samplePages: [],
				findings: [],
				elementInventory: {},
				checklist: {
					[QUESTION]: {
						answer: 'no',
						reportText: 'Wording the withdrawn feature drafted.',
						reportTextProvenance: Object.assign({ contentVersion: 1, templateVersion: 1 },
							{ source: 'ai', ai: withdrawnStamp }),
					},
				},
			}));
		},
	});
	const withdrawnField = withdrawnBoot.document
		.querySelector(`textarea[data-question-id="${QUESTION}"][data-input-key="reportText"]`);
	check('an audit stamped by a withdrawn feature still opens',
		!!withdrawnField && withdrawnField.value === 'Wording the withdrawn feature drafted.');
	check('its wording still carries the visible flag',
		!!withdrawnBoot.document.querySelector('.ai-draft-flag'));
	const heldStamp = JSON.parse(withdrawnBoot.window.localStorage.getItem('a11yAuditData'))
		.checklist[QUESTION].reportTextProvenance;
	check('its stamp still names the withdrawn feature',
		heldStamp.ai.feature === withdrawnFeatureId, JSON.stringify(heldStamp));
	withdrawnBoot.close();

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI provenance checks passed');
	process.exit(failures ? 1 : 0);
}, 400);
