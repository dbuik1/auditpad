/* Smoke test — persistent Scanner session/page identity and conservative
   one-to-one rescan reconciliation. */
'use strict';

const fs = require('fs');
const path = require('path');
const ScannerScanReconcile = require('../shared/scan-reconcile.js');
const ScannerFinding = require('../shared/finding.js');
const ScannerNormalise = require('../shared/normalise.js');
const ScannerGuided = require('../shared/guided.js');
const ScannerContent = require('../shared/copy.js');
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { functionBody } = require('../../tests/js/helpers/source-text.js');

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

let sequence = 0;
const createId = kind => `${kind}-generated-${++sequence}`;
const legacy = {
	createdAt: '2026-07-01T09:00:00.000Z',
	pages: {
		'https://example.test/one': { url: 'https://example.test/one' },
		'https://example.test/two': { url: 'https://example.test/two', sourcePageId: 'page-existing', identityVersion: 1 },
	},
};
const migrated = ScannerScanReconcile.ensureSessionIdentity(legacy, createId);
check('legacy sessions gain a persisted run identity', migrated.changed && legacy.runId === 'run-generated-1' && legacy.identityVersion === 1);
check('legacy pages gain source identity without rewriting an existing id',
	legacy.pages['https://example.test/one'].sourcePageId === 'page-generated-2'
	&& legacy.pages['https://example.test/two'].sourcePageId === 'page-existing');
const stableRunId = legacy.runId;
const stablePageId = legacy.pages['https://example.test/one'].sourcePageId;
const unchanged = ScannerScanReconcile.ensureSessionIdentity(legacy, createId);
check('loading an identified session is a no-op and identities stay immutable',
	!unchanged.changed && legacy.runId === stableRunId
	&& legacy.pages['https://example.test/one'].sourcePageId === stablePageId);

function occurrence(id, fingerprint, target) {
	return { id, fingerprint, target: target || fingerprint };
}

function finding(options) {
	const opts = options || {};
	const occurrences = (opts.occurrences || []).map(item => occurrence(item[0], item[1], item[2]));
	return {
		id: opts.id,
		pageUrl: opts.pageUrl || 'https://example.test/page',
		sourcePageId: opts.sourcePageId || 'source-page-default',
		stateLabel: opts.stateLabel,
		stateSignature: opts.stateSignature,
		ruleId: opts.ruleId || 'image-alt',
		status: opts.status || 'needsReview',
		occurrences,
		elements: occurrences,
		resolution: opts.resolution || null,
		source: opts.source,
	};
}

const resolution = { outcome: 'no-issue', note: 'Reviewed in context.' };
const before = finding({
	id: 'finding-old',
	occurrences: [['occurrence-a', 'fingerprint-a'], ['occurrence-b', 'fingerprint-b']],
	resolution,
});
const reordered = finding({
	id: 'finding-new',
	occurrences: [['new-b', 'fingerprint-b'], ['new-a', 'fingerprint-a']],
});
const exact = ScannerScanReconcile.reconcileRescan([before], [reordered], 'https://example.test/page', '');
check('an exact rescan keeps its finding identity', exact.matched === 1 && reordered.id === 'finding-old');
check('unchanged occurrences keep ids even when detector order changes',
	reordered.occurrences[0].id === 'occurrence-b' && reordered.occurrences[1].id === 'occurrence-a');
check('an exact needs-review rescan keeps a cloned review resolution',
	reordered.resolution.outcome === 'no-issue' && reordered.resolution !== resolution);

const changedTarget = finding({ id: 'new-target', occurrences: [['new-a', 'fingerprint-changed'], ['new-b', 'fingerprint-b']] });
const changedTargetResult = ScannerScanReconcile.reconcileRescan([before], [changedTarget], 'https://example.test/page', '');
check('a changed occurrence keeps the item identity and the unchanged occurrence id',
	changedTargetResult.matched === 1 && changedTarget.id === 'finding-old'
	&& changedTarget.occurrences[1].id === 'occurrence-b' && changedTarget.occurrences[0].id === 'new-a');
check('a no-issue decision carries but waits on the occurrence it never saw',
	changedTarget.resolution && changedTarget.resolution.outcome === 'no-issue'
	&& JSON.stringify(changedTarget.resolution.pendingOccurrenceIds) === JSON.stringify(['new-a'])
	&& ScannerFinding.resolutionOutcome(changedTarget) === ''
	&& changedTargetResult.reopened === 1);

const changedPageIdentity = finding({ id: 'new-page-identity', sourcePageId: 'source-page-replaced', occurrences: [['new-a', 'fingerprint-a'], ['new-b', 'fingerprint-b']] });
check('a changed source page identity does not carry finding identity',
	ScannerScanReconcile.reconcileRescan([before], [changedPageIdentity], 'https://example.test/page', '').matched === 0
	&& changedPageIdentity.id === 'new-page-identity');

const changedStatus = finding({ id: 'new-status', status: 'violation', occurrences: [['new-a', 'fingerprint-a'], ['new-b', 'fingerprint-b']] });
check('a status change does not carry identity or review state',
	ScannerScanReconcile.reconcileRescan([before], [changedStatus], 'https://example.test/page', '').matched === 0
	&& changedStatus.id === 'new-status');

const changedState = finding({ id: 'new-state', stateLabel: 'Menu open', occurrences: [['new-a', 'fingerprint-a'], ['new-b', 'fingerprint-b']] });
check('a state change does not carry identity or review state',
	ScannerScanReconcile.reconcileRescan([before], [changedState], 'https://example.test/page', 'Menu open').matched === 0
	&& changedState.id === 'new-state');

const previousDetectedState = finding({ id: 'old-detected-state', stateLabel: 'Menu open', stateSignature: 'menu|account|nav#account', occurrences: [['old-a', 'fingerprint-a']] });
const changedSignature = finding({ id: 'new-detected-state', stateLabel: 'Menu open', stateSignature: 'menu|account|nav#profile', occurrences: [['new-a', 'fingerprint-a']] });
check('a changed detected-state signature reopens even when its label is unchanged',
	ScannerScanReconcile.reconcileRescan([previousDetectedState], [changedSignature], 'https://example.test/page', 'Menu open').matched === 0
	&& changedSignature.id === 'new-detected-state');

// A session stored before duplicate items were merged can hold two
// previous items for one rule; the merged rescan takes both decisions.
const splitOne = finding({ id: 'split-one', occurrences: [['old-c', 'fingerprint-a']], resolution: { outcome: 'no-issue', note: 'First half.' } });
const splitTwo = finding({ id: 'split-two', occurrences: [['old-d', 'fingerprint-b']], resolution: { outcome: 'no-issue', note: 'Second half.' } });
const mergedAfter = finding({ id: 'merged-after', occurrences: [['new-a', 'fingerprint-a'], ['new-b', 'fingerprint-b']] });
const mergedResult = ScannerScanReconcile.reconcileRescan([splitOne, splitTwo], [mergedAfter], 'https://example.test/page', '');
check('two previous items for one rule carry both decisions onto the merged item',
	mergedResult.carried === 1 && mergedAfter.id === 'split-one'
	&& ScannerFinding.resolutionOutcome(mergedAfter) === 'no-issue'
	&& mergedAfter.resolution.note === 'First half.\nSecond half.'
	&& mergedAfter.occurrences[0].id === 'old-c' && mergedAfter.occurrences[1].id === 'old-d');

const duplicateBefore = finding({ id: 'duplicate-before', occurrences: [['old-a', 'same'], ['old-b', 'same']], resolution });
const duplicateAfter = finding({ id: 'duplicate-after', occurrences: [['new-a', 'same'], ['new-b', 'same']] });
check('repeated occurrence fingerprints still pair one to one and keep the decision',
	ScannerScanReconcile.reconcileRescan([duplicateBefore], [duplicateAfter], 'https://example.test/page', '').matched === 1
	&& duplicateAfter.id === 'duplicate-before' && duplicateAfter.occurrences[0].id === 'old-a' && duplicateAfter.occurrences[1].id === 'old-b'
	&& ScannerFinding.resolutionOutcome(duplicateAfter) === 'no-issue');

// ---- Per-occurrence carry-over keyed on stable content ----
function real(id, targetPath, html) {
	return { id, targetPath, target: targetPath.join(' '), html, fingerprint: `fp:${targetPath.join('/')}:${html}` };
}
function realFinding(id, occurrences, extra) {
	return Object.assign({
		id, pageUrl: 'https://example.test/page', sourcePageId: 'source-page-default', ruleId: 'color-contrast', status: 'needsReview',
		occurrences, elements: occurrences, resolution: null,
	}, extra || {});
}
const contrastBefore = realFinding('contrast-old', [
	real('c-o1', ['.grad > p'], '<p class="lead">Grey text</p>'),
	real('c-o2', ['footer > p'], '<p>Small print</p>'),
], { resolution: { outcome: 'no-issue', note: 'Checked against the gradient.' } });
const contrastAttribute = realFinding('contrast-new', [
	real('n-o1', ['.grad > p'], '<p class="lead" data-x="1">Grey text</p>'),
	real('n-o2', ['footer > p'], '<p>Small print</p>'),
]);
const attributeResult = ScannerScanReconcile.reconcileRescan([contrastBefore], [contrastAttribute], 'https://example.test/page', '');
check('an attribute-only change on an element whose words are unchanged keeps the decision',
	attributeResult.carried === 1 && contrastAttribute.id === 'contrast-old'
	&& ScannerFinding.resolutionOutcome(contrastAttribute) === 'no-issue'
	&& contrastAttribute.occurrences[0].id === 'c-o1'
	&& contrastAttribute.resolution.note === 'Checked against the gradient.');
const contrastAdded = realFinding('contrast-added', [
	real('a-o1', ['.grad > p'], '<p class="lead">Grey text</p>'),
	real('a-o2', ['footer > p'], '<p>Small print</p>'),
	real('a-o3', ['aside > p'], '<p>New grey text</p>'),
]);
const addedResult = ScannerScanReconcile.reconcileRescan([contrastBefore], [contrastAdded], 'https://example.test/page', '');
check('one added occurrence keeps the old ones decided and waits on the new one',
	addedResult.reopened === 1 && contrastAdded.id === 'contrast-old'
	&& JSON.stringify(contrastAdded.resolution.pendingOccurrenceIds) === JSON.stringify(['a-o3'])
	&& contrastAdded.resolution.pendingSource === 'rescan'
	&& contrastAdded.resolution.occurrenceKeys.length === 2
	&& ScannerFinding.resolutionOutcome(contrastAdded) === '');
check('the waiting decision names the new occurrence',
	ScannerGuided.reviewPendingLine(contrastAdded) === ScannerContent.text('review.status.newSinceNoIssueOne'));
// Deciding again clears the wait; the next rescan of the same page keeps it.
contrastAdded.resolution = { outcome: 'no-issue', note: '' };
const contrastAgain = realFinding('contrast-again', [
	real('g-o1', ['.grad > p'], '<p class="lead">Grey text</p>'),
	real('g-o2', ['footer > p'], '<p>Small print</p>'),
	real('g-o3', ['aside > p'], '<p>New grey text</p>'),
]);
ScannerScanReconcile.reconcileRescan([contrastAdded], [contrastAgain], 'https://example.test/page', '');
check('a fresh decision covers every occurrence on the next rescan',
	ScannerFinding.resolutionOutcome(contrastAgain) === 'no-issue' && !contrastAgain.resolution.pendingOccurrenceIds);
const confirmedBefore = realFinding('confirmed-old', [real('f-o1', ['button.icon'], '<button aria-label="S">S</button>')], { resolution: { outcome: 'finding', note: '' } });
const confirmedAfter = realFinding('confirmed-new', [
	real('f-n1', ['button.icon'], '<button aria-label="S">S</button>'),
	real('f-n2', ['button.icon2'], '<button aria-label="P">P</button>'),
]);
ScannerScanReconcile.reconcileRescan([confirmedBefore], [confirmedAfter], 'https://example.test/page', '');
check('a confirmed finding carries whole when an occurrence is added',
	ScannerFinding.resolutionOutcome(confirmedAfter) === 'finding' && !confirmedAfter.resolution.pendingOccurrenceIds);
const pictured = (id, names, extra) => realFinding(id, names.map(name => real(`${id}-${name}`, [`button.${name}`], `<button>${name}</button>`)), extra);
const picture = { screenshot: 'data:image/png;base64,AAAA', screenshotState: 'present', screenshotIncludesTags: false, screenshotView: 'Wide', resolution: { outcome: 'finding', note: '' } };
const rescanned = (names, status) => {
	const before = pictured('before', ['one', 'two'], { ...picture, screenshotOccurrenceId: 'before-two', status });
	const after = pictured('after', names, { status, screenshot: null });
	ScannerScanReconcile.reconcileRescan([before], [after], 'https://example.test/page', '');
	return after;
};
check('a rescan keeps a saved picture while the element it shows is still found',
	['needsReview', 'violation'].every(status => {
		const after = rescanned(['one', 'two'], status);
		return after.screenshot === picture.screenshot && after.screenshotOccurrenceId === 'before-two' && after.screenshotView === 'Wide' && after.screenshotState === 'present';
	}) && rescanned(['two', 'three'], 'needsReview').screenshotOccurrenceId === 'before-two');
check('and drops one whose element has gone', !rescanned(['one', 'three'], 'needsReview').screenshot);
const joined = (firstTaken, names) => {
	const own = name => pictured(name, [name], { ...picture, screenshot: `data:image/png;base64,${name}`, screenshotOccurrenceId: `${name}-${name}`, screenshotRetaken: name === 'two' || firstTaken });
	const after = pictured('after', names, { screenshot: null });
	ScannerScanReconcile.reconcileRescan([own('one'), own('two')], [after], 'https://example.test/page', '');
	return after.screenshot;
};
check('two findings joined by a rescan keep the picture the auditor took',
	joined(false, ['one', 'two']) === 'data:image/png;base64,two' && joined(true, ['one', 'two']) === 'data:image/png;base64,one'
	&& joined(false, ['one']) === 'data:image/png;base64,one');
const crossed = (from, to, resolution) => {
	const before = pictured('before', ['one'], { ...picture, screenshotOccurrenceId: 'before-one', status: from, resolution });
	const after = pictured('after', ['one'], { status: to, screenshot: null });
	ScannerScanReconcile.reconcileRescan([before], [after], 'https://example.test/page', '');
	return { after, dropped: ScannerScanReconcile.droppedWork([{ ...before, screenshotRetaken: true }], [after]) };
};
const confirmation = { outcome: 'finding', note: 'Checked by hand' };
check('a confirmed check keeps its confirmation, note and picture when a rescan is certain of it, and back again',
	[['needsReview', 'violation'], ['violation', 'needsReview'], ['violation', 'violation']].every(([from, to]) => {
		const { after, dropped } = crossed(from, to, confirmation);
		return after.resolution && after.resolution.outcome === 'finding' && after.resolution.note === confirmation.note
			&& after.screenshot === picture.screenshot && after.screenshotOccurrenceId === ScannerFinding.occurrenceIdFor(after.id, after.occurrences[0], 0) && !dropped.notes && !dropped.pictures;
	}));
const rescan = (previous, after) => {
	ScannerScanReconcile.reconcileRescan(previous, [after], 'https://example.test/page', '');
	return { after, dropped: ScannerScanReconcile.droppedWork(previous, [after]) };
};
const replaced = rescan([pictured('before', ['one'], { resolution: confirmation })], pictured('after', ['two']));
check('a different element does not take the confirmation and note of one that has gone, and the note is counted',
	!replaced.after.resolution && replaced.dropped.notes === 1, JSON.stringify(replaced));
check('nor after a scan in which both were there, whatever the decision',
	['finding', 'manual', 'no-issue', ''].every(outcome => {
		const between = rescan([pictured('before', ['one'], { resolution: { outcome, note: 'About one' } })], pictured('between', ['one', 'two'])).after;
		const { after, dropped } = rescan([between], pictured('after', ['two']));
		return between.resolution.note === 'About one' && !after.resolution && dropped.notes === 1;
	}));
const cleared = rescan([pictured('before', ['one'], { resolution: { outcome: 'no-issue', note: 'Looked fine' } })], pictured('after', ['two']));
check('a no issue note does not land on an element still waiting', !cleared.after.resolution && cleared.dropped.notes === 1);
const sameWords = rescan([
	pictured('before', ['one'], { resolution: { outcome: 'no-issue', note: 'Same words' } }),
	pictured('failure', ['two'], { status: 'violation', resolution: { outcome: 'finding', note: 'Same words' } }),
], pictured('after', ['two'], { status: 'violation' }));
check('a lost note is counted when another element of the same rule has the same words', sameWords.dropped.notes === 1 && sameWords.after.resolution.note === 'Same words');
const undecided = rescan([pictured('before', ['one'], { resolution: { outcome: '', note: 'Look again' } })], pictured('after', ['one', 'two']));
check('a note with no decision stays with its element', undecided.after.resolution && undecided.after.resolution.note === 'Look again'
	&& !undecided.after.resolution.outcome && !undecided.dropped.notes);
const confirmedFailure = pictured('failure', ['one'], { ...picture, status: 'violation', resolution: confirmation, screenshotOccurrenceId: 'failure-one', screenshotRetaken: true });
const returned = rescan([confirmedFailure, pictured('waiting', ['two'], { resolution: { outcome: '', note: 'Look again' } })], pictured('after', ['one', 'two'], { screenshot: null })).after;
check('a confirmed failure that joins a check still waiting keeps its confirmation, and both notes stay',
	returned.resolution.outcome === 'finding' && returned.resolution.note === 'Look again\nChecked by hand', JSON.stringify(returned.resolution));
const both = rescan([
	pictured('scanned', ['one'], { ...picture, status: 'violation', resolution: null, screenshot: 'data:image/png;base64,scan', screenshotOccurrenceId: 'scanned-one' }),
	pictured('checked', ['two'], { ...picture, resolution: confirmation, screenshotOccurrenceId: 'checked-two', screenshotRetaken: true }),
], pictured('after', ['one', 'two'], { status: 'violation', screenshot: null }));
check('a failure and a check joined by a rescan keep the picture the auditor took',
	both.after.screenshot === picture.screenshot && both.after.screenshotRetaken && !both.dropped.pictures && both.after.resolution.note === confirmation.note);
const twins = [pictured('before', ['one'], { resolution: confirmation }), pictured('other', ['one'], { ruleId: 'button-name', resolution: confirmation })];
check('a lost note is counted when another check has the same words',
	ScannerScanReconcile.droppedWork(twins, [twins[1]]).notes === 1 && ScannerScanReconcile.droppedWork(twins, twins).notes === 0);
const overturned = crossed('needsReview', 'violation', { outcome: 'no-issue', note: 'Looked fine' });
check('a no issue decision does not follow a check that is now a failure, and its note is counted',
	!overturned.after.resolution && overturned.dropped.notes === 1);
/* Long runs of scans of a page whose elements come, go and move between
   check and failure, with decisions, notes and retakes in between. Nothing
   the auditor recorded is lost unless it is counted, and nothing lands on an
   element it was not made on. */
{
	let seed = 20261231;
	const random = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
	const names = finding => finding.occurrences.map(item => item.target);
	// What should stand, worked out from the auditor's own steps: the
	// decision (`made`) and note (`noted`) of each finding, each with the
	// elements it was made on.
	const none = () => ({ made: { outcome: '', on: [] }, noted: { words: [], on: [] } });
	const RANK = { finding: 3, manual: 2, 'no-issue': 1 };
	const meets = (on, finding) => on.some(name => names(finding).includes(name));
	const union = lists => [...new Set(lists.flat())].sort();
	const outcomeOf = finding => (finding.resolution && finding.resolution.outcome) || '';
	const noteOf = finding => (finding.resolution && finding.resolution.note) || '';
	const wrong = [];
	let session = { findings: [] };
	let undone = null;
	let words = 0;
	const waiting = finding => (finding.model.made.outcome === 'no-issue' ? names(finding).filter(name => !finding.model.made.on.includes(name)) : []);
	const undecided = finding => finding.status === 'needsReview' && (!finding.model.made.outcome || waiting(finding).length > 0);
	const cleared = (finding, on) => union([finding.model.made.outcome === 'no-issue' ? finding.model.made.on : [], on]);
	const steps = [
		finding => {
			const outcome = ['finding', 'no-issue', 'manual'][random(3)];
			ScannerGuided.resolveReviewItem(session, finding.id, outcome);
			finding.model.made = { outcome, on: outcome === 'no-issue' ? cleared(finding, names(finding)) : names(finding) };
			undone = null;
		},
		finding => {
			const elsewhere = pictured(`elsewhere-${words++}`, ['one', 'two', 'three'].filter(() => random(2)), { pageUrl: 'https://example.test/other', resolution: null });
			const shown = names(elsewhere);
			if (!undecided(finding) || !meets(shown, finding)) return;
			ScannerGuided.resolveReviewItem({ ...session, findings: [...session.findings, elsewhere] }, elsewhere.id, 'no-issue', { scope: 'sample' });
			finding.model.made = { outcome: 'no-issue', on: cleared(finding, shown.filter(name => names(finding).includes(name))) };
			undone = null;
		},
		finding => {
			const index = random(finding.occurrences.length);
			ScannerGuided.resolveReviewItem(session, finding.id, 'no-issue', { scope: 'element', occurrenceId: ScannerFinding.occurrenceIdFor(finding.id, finding.occurrences[index], index) });
			finding.model.made = { outcome: 'no-issue', on: union([waiting(finding).length ? finding.model.made.on : [], [names(finding)[index]]]) };
			undone = null;
		},
		finding => {
			if (undecided(finding)) return;
			const typed = random(4) ? `note-${words++}.` : '';
			ScannerFinding.setNote(finding, typed);
			if (noteOf(finding) !== typed) wrong.push('a note was not saved');
			finding.model.noted = typed ? { words: [typed], on: names(finding) } : none().noted;
		},
		() => {
			const rest = session.findings.filter(undecided);
			if (!rest.length) return;
			undone = new Map(rest.map(finding => [finding.id, finding.model.made]));
			ScannerGuided.markRestNoIssue(session, rest.map(finding => finding.id), 'card|q|a');
			rest.forEach(finding => { finding.model.made = { outcome: 'no-issue', on: cleared(finding, names(finding)) }; });
		},
		() => {
			if (!undone) return;
			ScannerGuided.undoMarkRest(session);
			session.findings.forEach(finding => {
				const earlier = undone.get(finding.id);
				if (earlier) finding.model.made = meets(earlier.on, finding) ? earlier : none().made;
			});
			undone = null;
		},
	];
	for (let round = 0; round < 6000 && !wrong.length; round++) {
		if (round % 12 === 0) { session = { findings: [] }; undone = null; }
		const held = session.findings;
		held.forEach(finding => {
			for (let n = random(4); n && finding.status === 'needsReview'; n--) steps[random(steps.length)](finding);
			if (!random(3)) {
				const shown = random(finding.occurrences.length);
				Object.assign(finding, { screenshot: `picture-${words++}`, screenshotRetaken: random(3) > 0, screenshotOccurrenceId: ScannerFinding.occurrenceIdFor(finding.id, finding.occurrences[shown], shown), shownForTest: finding.occurrences[shown].target });
			}
		});
		const groups = { needsReview: [], violation: [] };
		['one', 'two', 'three'].forEach(name => { const to = ['needsReview', 'violation', ''][random(3)]; if (to) groups[to].push(name); });
		const before = JSON.parse(JSON.stringify(held));
		const after = Object.entries(groups).filter(([, found]) => found.length).map(([status, found]) => pictured(`r${round}-${status}`, found, { status, screenshot: null }));
		ScannerScanReconcile.reconcileRescan(held, after, 'https://example.test/page', '');
		const say = text => wrong.push(`${text}: ${JSON.stringify([before, after])}`);
		let pictures = 0;
		let notes = 0;
		before.forEach(old => {
			if (old.screenshotRetaken) {
				const on = after.filter(finding => finding.screenshot === old.screenshot);
				if (!on.length) pictures++;
				if (!on.length && after.some(finding => names(finding).includes(old.shownForTest) && !finding.screenshotRetaken)) say('a retake was dropped though its element is there');
			}
		});
		after.forEach(finding => {
			if (finding.screenshot) {
				const shown = ScannerFinding.representativeOccurrenceFor(finding);
				const from = before.find(old => old.screenshot === finding.screenshot);
				if (!ScannerFinding.pictureHasElement(finding) || shown.occurrence.target !== from.shownForTest) say('a picture is on another element');
				finding.shownForTest = from.shownForTest;
			}
			const review = finding.status === 'needsReview';
			const decided = before.filter(old => old.model.made.outcome && meets(old.model.made.on, finding)
				&& (old.model.made.outcome === 'finding' || (review && old.status === 'needsReview')));
			const outcome = decided.map(old => old.model.made.outcome).sort((a, b) => RANK[b] - RANK[a])[0] || '';
			const noted = review || outcome === 'finding' ? before.filter(old => meets(old.model.noted.on, finding)) : [];
			finding.model = {
				made: { outcome, on: union(decided.filter(old => old.model.made.outcome === outcome).map(old => old.model.made.on)) },
				noted: { words: union(noted.map(old => old.model.noted.words)), on: union(noted.map(old => old.model.noted.on)) },
			};
			if (outcomeOf(finding) !== outcome) say(`the decision should be "${outcome}"`);
			const pending = new Set(ScannerFinding.pendingOccurrenceIds(finding));
			const left = finding.occurrences.filter((item, index) => pending.has(ScannerFinding.occurrenceIdFor(finding.id, item, index))).map(item => item.target);
			if (String(left) !== String(waiting(finding))) say(`${waiting(finding)} should be waiting, not ${left}`);
			if (String(union([noteOf(finding).match(/note-\d+\./g) || []])) !== String(finding.model.noted.words)) say(`the note should be "${finding.model.noted.words}"`);
		});
		notes = before.filter(old => old.model.noted.words.length && !after.some(finding => meets(old.model.noted.on, finding)
			&& old.model.noted.words.every(word => finding.model.noted.words.includes(word)))).length;
		const dropped = ScannerScanReconcile.droppedWork(before, after);
		if (dropped.pictures !== pictures || dropped.notes !== notes) say(`counted ${JSON.stringify(dropped)}, lost ${pictures} and ${notes}`);
		session.findings = after;
	}
	check('6,000 rescans in a row lose nothing uncounted and put nothing on another element', !wrong.length);
	if (wrong.length) console.error(wrong[0]);
}
check('the stable key ignores markup that does not name the element',
	ScannerFinding.occurrenceStableKey(real('x', ['p'], '<p class="a" style="color:red">Hi</p>'))
		=== ScannerFinding.occurrenceStableKey(real('y', ['p'], '<p class="b" data-x="1">Hi</p>'))
	&& ScannerFinding.occurrenceStableKey(real('x', ['p'], '<p>Hi</p>')) !== ScannerFinding.occurrenceStableKey(real('y', ['p'], '<p>Bye</p>'))
	&& ScannerFinding.occurrenceStableKey(real('x', ['a'], '<a href="/one">Read more</a>')) !== ScannerFinding.occurrenceStableKey(real('y', ['a'], '<a href="/two">Read more</a>')));

// ---- One item per rule per page ----
const merged = ScannerNormalise.normaliseAxeResults({
	violations: [{ id: 'label-content-name-mismatch', tags: ['wcag21a', 'wcag253'], help: 'Label in name', nodes: [
		{ target: ['button.s'], html: '<button aria-label="Search">S</button>' },
		{ target: ['button.dup'], html: '<button aria-label="Dup">D</button>' },
	] }],
	incomplete: [{ id: 'label-content-name-mismatch', tags: ['wcag21a', 'wcag253'], help: 'Label in name', nodes: [
		{ target: ['button.send'], html: '<button aria-label="Submit enquiry form">Send</button>' },
		{ target: ['button.dup'], html: '<button aria-label="Dup">D</button>' },
	] }],
}, { pageUrl: 'https://example.test/page', reviewRuleIds: ['label-content-name-mismatch'], descriptions: {}, recommendations: {} });
check('incompletes and demoted violations of one rule become one needs-review item',
	merged.needsReview.length === 1 && merged.findings.length === 0
	&& merged.needsReview[0].occurrences.length === 3
	&& merged.needsReview[0].occurrences.map(o => o.target).join(',') === 'button.send,button.dup,button.s');

const helper = finding({ id: 'helper-old', source: 'helper', occurrences: [['helper-occurrence', 'fingerprint-a'], ['helper-occurrence-b', 'fingerprint-b']], resolution });
const scanAfterHelper = finding({ id: 'scan-after-helper', occurrences: [['new-a', 'fingerprint-a'], ['new-b', 'fingerprint-b']] });
check('helper findings never become rescan identity candidates',
	ScannerScanReconcile.reconcileRescan([helper], [scanAfterHelper], 'https://example.test/page', '').matched === 0
	&& scanAfterHelper.id === 'scan-after-helper');

const worker = fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');
// The worker writes the session from many routes, so the page-record and
// ordering checks read the scan pipeline alone: a match anywhere else in the
// file says nothing about what a scan does.
const scanPipeline = functionBody(worker, 'runScanPipeline');
check('the worker has a scan pipeline to read', scanPipeline.length > 0);
check('the worker loads and applies the reconciliation module',
	worker.includes("'/shared/scan-reconcile.js'")
	&& worker.includes('ScannerScanReconcile.reconcileRescan('));
check('new and rewritten page records persist source page identity',
	(scanPipeline.match(/sourcePageId,/g) || []).length >= 2
	&& worker.includes('runId: opaqueIdentity(\'run\')'));
check('scan replacement explicitly preserves helper and observation findings',
	/if \(f\.source === 'helper' \|\| f\.source === 'observation'\) return true;/.test(worker));
// The response guard must exist before its position means anything: a
// deleted guard gives indexOf -1 and would pass the ordering check.
check('session mutation remains after a successful axe response',
	scanPipeline.indexOf('if (!axeResponse || !axeResponse.ok)') !== -1
	&& orderedIn(scanPipeline, 'if (!axeResponse || !axeResponse.ok)', 'ScannerScanReconcile.reconcileRescan(', 'await setSession(session);'));

if (failures) console.error(`${failures} scan-reconciliation smoke check(s) failed.`);
else console.log('All scan-reconciliation smoke checks passed.');
process.exit(failures ? 1 : 0);
