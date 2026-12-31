'use strict';

/* Smoke test for extension/shared/state-scan.js (page-state scans).
   Run with: node extension/tests/smoke_state_scan.js
   Standalone, no test framework — asserts and exits explicitly, matching
   the root project's smoke test convention. Drives ScannerStateScan
   directly: structural candidate finding (selectors, dedupe, own-node
   exclusion), state naming and labelling (aria-label, aria-labelledby,
   headings, the 60-character cap), signature stability, the element-level
   dedupe against base findings, the state-entry upsert, and the pass-2
   offer bookkeeping reducer (applyStateEvent). */

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

const ScannerStateScan = require('../shared/state-scan.js');

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- findStateCandidates: selectors, kinds, dedupe, own-node exclusion ----

const candidateDom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>State candidates</title></head><body>
	<dialog open id="native-dialog"><p>Native open dialog</p></dialog>
	<dialog id="closed-dialog"><p>Closed – must not match</p></dialog>
	<div role="dialog" aria-modal="true" id="modal-dialog" aria-label="Cookie settings">Both selectors, one candidate</div>
	<div role="alertdialog" id="alert-dialog">Session expiring</div>
	<div aria-modal="true" id="bare-modal">aria-modal with no role</div>
	<nav><ul role="menu" id="site-menu"><li role="menuitem">Home</li></ul></nav>
	<div id="__a11y-scanner-card"><div role="dialog" id="own-dialog">The Scanner's own card</div></div>
</body></html>`);
const candidateDoc = candidateDom.window.document;

function isOwnNode(el) {
	let node = el;
	while (node) {
		if (node.id === '__a11y-scanner-card') return true;
		node = node.parentElement;
	}
	return false;
}

const candidates = ScannerStateScan.findStateCandidates(candidateDoc, isOwnNode);
const candidateIds = candidates.map(c => c.el.id);

check('finds the open native dialog', candidateIds.includes('native-dialog'));
check('does not find the closed native dialog', !candidateIds.includes('closed-dialog'));
check('finds the role="dialog" element', candidateIds.includes('modal-dialog'));
check('finds the role="alertdialog" element', candidateIds.includes('alert-dialog'));
check('finds the bare aria-modal="true" element', candidateIds.includes('bare-modal'));
check('finds the role="menu" element', candidateIds.includes('site-menu'));
check('an element matching role="dialog" and aria-modal appears once',
	candidateIds.filter(id => id === 'modal-dialog').length === 1);
check('the Scanner\'s own dialog is excluded via isOwnNode', !candidateIds.includes('own-dialog'));
check('dialog candidates carry kind "dialog"',
	candidates.filter(c => c.el.id !== 'site-menu').every(c => c.kind === 'dialog'));
check('the menu candidate carries kind "menu"',
	candidates.find(c => c.el.id === 'site-menu').kind === 'menu');
check('without a predicate, the own dialog is a candidate (exclusion is the caller\'s choice)',
	ScannerStateScan.findStateCandidates(candidateDoc).some(c => c.el.id === 'own-dialog'));
check('a document with no candidates returns an empty array',
	ScannerStateScan.findStateCandidates(new JSDOM('<!DOCTYPE html><html><body><p>Plain page</p></body></html>').window.document).length === 0);

// ---- stateName / stateLabelFor -------------------------------------------

const nameDom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Naming</title></head><body>
	<div role="dialog" id="labelled" aria-label="  Cookie   settings  ">Content</div>
	<div role="dialog" id="labelledby" aria-labelledby="part-one part-two">Content</div>
	<span id="part-one">Manage</span> <span id="part-two">your privacy</span>
	<div role="dialog" id="headed"><h2>  Delete   account?  </h2><p>Body</p></div>
	<div role="dialog" id="titled" title="Search options">Content</div>
	<div role="menu" id="unnamed"><div role="menuitem">Item</div></div>
	<div role="dialog" id="long" aria-label="${'A very long dialog name indeed '.repeat(4)}">Content</div>
</body></html>`);
const nameDoc = nameDom.window.document;

function candidateFor(id, kind) {
	return { el: nameDoc.getElementById(id), kind: kind || 'dialog', role: '' };
}

check('stateName prefers aria-label, trimmed and collapsed',
	ScannerStateScan.stateName(nameDoc.getElementById('labelled'), nameDoc) === 'Cookie settings');
check('stateName joins aria-labelledby referenced text',
	ScannerStateScan.stateName(nameDoc.getElementById('labelledby'), nameDoc) === 'Manage your privacy');
check('stateName falls back to the first heading inside',
	ScannerStateScan.stateName(nameDoc.getElementById('headed'), nameDoc) === 'Delete account?');
check('stateName falls back to the title attribute',
	ScannerStateScan.stateName(nameDoc.getElementById('titled'), nameDoc) === 'Search options');
check('stateName returns an empty string for an unnamed element',
	ScannerStateScan.stateName(nameDoc.getElementById('unnamed'), nameDoc) === '');
check('stateName caps the name at 60 characters',
	ScannerStateScan.stateName(nameDoc.getElementById('long'), nameDoc).length <= 60);

// Label wording comes from the copy catalogue through the caller's words
// function, the way the worker supplies it.
const ScannerContent = require('../shared/copy.js');
function stateWords(kind, name) {
	return name
		? ScannerContent.text(`state.label.${kind}`, { name })
		: ScannerContent.text(`state.label.${kind}Unnamed`);
}
check('a named dialog labels with the named dialog wording',
	ScannerStateScan.stateLabelFor(candidateFor('labelled'), nameDoc, stateWords) === ScannerContent.text('state.label.dialog', { name: 'Cookie settings' }));
check('an unnamed dialog labels with the unnamed dialog wording',
	ScannerStateScan.stateLabelFor({ el: nameDoc.getElementById('unnamed'), kind: 'dialog', role: '' }, nameDoc, stateWords) === ScannerContent.text('state.label.dialogUnnamed'));
check('an unnamed menu labels with the unnamed menu wording',
	ScannerStateScan.stateLabelFor(candidateFor('unnamed', 'menu'), nameDoc, stateWords) === ScannerContent.text('state.label.menuUnnamed'));
check('an aria-labelledby dialog labels with the resolved name',
	ScannerStateScan.stateLabelFor(candidateFor('labelledby'), nameDoc, stateWords) === ScannerContent.text('state.label.dialog', { name: 'Manage your privacy' }));
check('without a words function the label is the name alone',
	ScannerStateScan.stateLabelFor(candidateFor('labelled'), nameDoc) === 'Cookie settings');

// ---- stateSignature -------------------------------------------------------

const sigA = ScannerStateScan.stateSignature(candidateFor('labelled'), nameDoc);
const sigB = ScannerStateScan.stateSignature(candidateFor('labelled'), nameDoc);
const sigOther = ScannerStateScan.stateSignature(candidateFor('titled'), nameDoc);

check('the same element produces the same signature twice', sigA === sigB && sigA.length > 0);
check('a differently named element produces a different signature', sigA !== sigOther);
check('the signature carries kind, normalised name and the id anchor',
	sigA === 'dialog|cookie settings|div#labelled');
check('a menu signature starts with "menu|"',
	ScannerStateScan.stateSignature(candidateFor('unnamed', 'menu'), nameDoc).indexOf('menu|') === 0);

const classDom = new JSDOM('<!DOCTYPE html><html><body><div role="dialog" class="modal-shell wide">No id</div></body></html>');
const classEl = classDom.window.document.querySelector('[role="dialog"]');
check('with no id, the signature anchor uses the first class token with a "." prefix',
	ScannerStateScan.stateSignature({ el: classEl, kind: 'dialog', role: 'dialog' }, classDom.window.document) === 'dialog||div.modal-shell');

// ---- dedupeAgainstBase ----------------------------------------------------

function finding(ruleId, targets, extra) {
	return Object.assign({
		id: `sf-v-${ruleId}-x`,
		ruleId,
		status: 'violation',
		elements: targets.map(target => ({ target, html: `<x>${target}</x>`, summary: 'Fix it', frame: null })),
		elementCount: targets.length,
	}, extra || {});
}

const baseFindings = [
	finding('button-name', ['#save', '#cancel']),
	finding('image-alt', ['#hero-img']),
	finding('link-name', ['#helper-link'], { source: 'helper' }),
	finding('button-name', ['#state-close'], { stateLabel: 'Cookie settings dialog open' }),
];
const stateFindings = [
	// One duplicate instance (#save) and one novel instance (#dialog-close).
	finding('button-name', ['#save', '#dialog-close']),
	// Every instance already on the base page — the whole finding drops.
	finding('image-alt', ['#hero-img']),
	// A rule the base page never failed — untouched.
	finding('color-contrast', ['#dialog-text']),
];
const baseSnapshot = JSON.stringify(baseFindings);
const stateSnapshotJson = JSON.stringify(stateFindings);

const deduped = ScannerStateScan.dedupeAgainstBase(stateFindings, baseFindings);

check('the duplicate instance of a shared rule is removed, the novel one kept',
	(() => {
		const kept = deduped.findings.find(f => f.ruleId === 'button-name');
		return kept && kept.elements.length === 1 && kept.elements[0].target === '#dialog-close';
	})());
check('elementCount is recomputed on the filtered finding',
	deduped.findings.find(f => f.ruleId === 'button-name').elementCount === 1);
check('a finding emptied of instances is dropped',
	!deduped.findings.some(f => f.ruleId === 'image-alt'));
check('a rule with no base counterpart passes through untouched',
	(() => {
		const kept = deduped.findings.find(f => f.ruleId === 'color-contrast');
		return kept === stateFindings[2] && kept.elements.length === 1;
	})());
check('removedElementCount counts every removed instance', deduped.removedElementCount === 2);
check('removedFindingCount counts dropped findings only', deduped.removedFindingCount === 1);
check('inputs are not mutated',
	JSON.stringify(baseFindings) === baseSnapshot && JSON.stringify(stateFindings) === stateSnapshotJson);

// Helper findings and other state findings are not comparison targets: a
// state finding matching only those keeps all its instances.
const dedupedAgainstExcluded = ScannerStateScan.dedupeAgainstBase(
	[finding('link-name', ['#helper-link']), finding('button-name', ['#state-close'])],
	baseFindings
);
check('a base helper finding (source set) is ignored for dedupe',
	dedupedAgainstExcluded.findings.some(f => f.ruleId === 'link-name' && f.elements.length === 1));
check('a base state finding (stateLabel set) is ignored for dedupe',
	dedupedAgainstExcluded.findings.some(f => f.ruleId === 'button-name'
		&& f.elements.some(el => el.target === '#state-close')));
check('nothing was removed when only excluded base findings matched',
	dedupedAgainstExcluded.removedElementCount === 0 && dedupedAgainstExcluded.removedFindingCount === 0);

check('empty inputs are tolerated',
	(() => {
		const result = ScannerStateScan.dedupeAgainstBase([], null);
		return Array.isArray(result.findings) && result.findings.length === 0
			&& result.removedElementCount === 0 && result.removedFindingCount === 0;
	})());

// ---- dedupe over real normalised occurrences --------------------------------
// The findings below come from shared/normalise.js over axe-shaped results,
// so the dedupe sees the occurrence fields a real scan stores (target,
// targetPath, remediation from failureSummary, status per result list).

const ScannerNormalise = require('../shared/normalise.js');
const ScannerFinding = require('../shared/finding.js');

function axeNode(target, failureSummary) {
	return { target: [target], html: `<button id="${target.replace(/^#/, '')}"></button>`, failureSummary, any: [], all: [], none: [], impact: 'serious' };
}
function axeRule(id, nodes) {
	return { id, help: `${id} help`, helpUrl: '', impact: 'serious', tags: ['wcag2a', 'wcag412'], nodes };
}
function normalised(violations, incomplete) {
	return ScannerNormalise.normaliseAxeResults({
		url: 'https://example.org/account',
		testEngine: { version: '4.10.0' },
		violations: violations || [],
		incomplete: incomplete || [],
	}, { pageUrl: 'https://example.org/account', pageTitle: 'Account' });
}
const dedupeHolders = ScannerStateScan.dedupeAgainstHolders;

// A needs-review result on the page is not a confirmed failure, so it must
// never remove a violation the state scan confirmed on the same element.
const pageNeedsReview = normalised([], [axeRule('color-contrast', [axeNode('#save', 'Fix any of the following:\n  Element has a background image')])]).needsReview;
const stateViolation = normalised([axeRule('color-contrast', [axeNode('#save', 'Fix any of the following:\n  Element has insufficient color contrast of 2.1 (foreground color: #777777, background color: #ffffff)')])]).findings;
const reviewVsViolation = ScannerStateScan.dedupeAgainstBase(stateViolation, pageNeedsReview);
check('a needs-review result on the page does not remove a violation in the state',
	reviewVsViolation.findings.length === 1 && reviewVsViolation.removedElementCount === 0);

// The same element failing with a different colour pair is a different
// failure; the same element re-measured with only the numbers changed is not.
const pageContrast = normalised([axeRule('color-contrast', [axeNode('#save', 'Fix any of the following:\n  Element has insufficient color contrast of 2.1 (foreground color: #777777, background color: #ffffff)')])]).findings;
const stateOtherColours = normalised([axeRule('color-contrast', [axeNode('#save', 'Fix any of the following:\n  Element has insufficient color contrast of 1.9 (foreground color: #222222, background color: #000000)')])]).findings;
const differentFailure = ScannerStateScan.dedupeAgainstBase(stateOtherColours, pageContrast);
check('the same element failing differently in the state is kept',
	differentFailure.findings.length === 1 && differentFailure.removedElementCount === 0);
const stateRemeasured = normalised([axeRule('color-contrast', [axeNode('#save', 'Fix any of the following:\n  Element has insufficient color contrast of 2.12 (foreground color: #777777, background color: #ffffff)')])]).findings;
check('the same element re-measured with the same colours is not repeated',
	ScannerStateScan.dedupeAgainstBase(stateRemeasured, pageContrast).removedElementCount === 1);
const pageViolationAsHolder = normalised([axeRule('button-name', [axeNode('#close', 'Fix any of the following:\n  Element does not have inner text')])]).findings;
const stateReviewSameElement = normalised([], [axeRule('button-name', [axeNode('#close', 'Fix any of the following:\n  Element may be hidden')])]).needsReview;
check('a needs-review result in the state is not repeated when the page holds the element in any status',
	ScannerStateScan.dedupeAgainstBase(stateReviewSameElement, pageViolationAsHolder).removedElementCount === 1);

// A nested state must not repeat what its enclosing scanned state already
// holds, and each removed instance keeps a reference to its holder.
const enclosingState = normalised([axeRule('button-name', [axeNode('#dialog-close', 'Fix any of the following:\n  Element does not have inner text')])]).findings
	.map(f => Object.assign({}, f, { stateLabel: 'Account settings dialog open', stateId: 'dialog|account settings|div#settings' }));
const nestedState = normalised([axeRule('button-name', [
	axeNode('#dialog-close', 'Fix any of the following:\n  Element does not have inner text'),
	axeNode('#menu-item', 'Fix any of the following:\n  Element does not have inner text'),
])]).findings;
const nested = dedupeHolders(nestedState, [
	{ holder: 'page', findings: [] },
	{ holder: 'dialog|account settings|div#settings', findings: enclosingState },
]);
check('a nested state does not repeat the enclosing scanned state\'s failures',
	nested.removedElementCount === 1 && nested.findings.length === 1
		&& ScannerFinding.occurrencesOf(nested.findings[0]).length === 1
		&& ScannerFinding.occurrencesOf(nested.findings[0])[0].target === '#menu-item');
check('each instance not repeated keeps a reference to the finding and state that hold it',
	nested.alsoOnPage.length === 1
		&& nested.alsoOnPage[0].holder === 'dialog|account settings|div#settings'
		&& nested.alsoOnPage[0].findingId === enclosingState[0].id
		&& nested.alsoOnPage[0].occurrenceId === ScannerFinding.occurrencesOf(enclosingState[0])[0].id
		&& nested.alsoOnPage[0].ruleId === 'button-name');

// Two different unnamed dialogs are two states: identity reads the
// container's anchor or visible text, never the label alone.
const twoDialogsDom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Two dialogs</title></head><body>
	<div role="dialog" aria-modal="true"><p>Your basket has 3 items.</p><button>Close</button></div>
	<div role="dialog" aria-modal="true"><p>Sign in to continue.</p><button>Close</button></div>
</body></html>`);
const twoDialogs = ScannerStateScan.findStateCandidates(twoDialogsDom.window.document);
const describeStates = ScannerStateScan.describeStates;
const twoDescribed = describeStates(twoDialogs, twoDialogsDom.window.document);
check('two different unnamed dialogs get two state ids',
	twoDescribed.length === 2 && twoDescribed[0].id !== twoDescribed[1].id);
const twoEntries = ScannerStateScan.upsertStateEntry(
	[Object.assign(entry('Dialog open', '2026-07-01T10:00:00Z'), { id: twoDescribed[0].id })],
	Object.assign(entry('Dialog open', '2026-07-01T10:05:00Z'), { id: twoDescribed[1].id })
);
check('two different unnamed dialogs are kept as two state records', twoEntries.length === 2);

// ---- upsertStateEntry -----------------------------------------------------

function entry(label, scannedAt) {
	return {
		label,
		signature: 'dialog|x|div#x',
		scannedAt,
		violationCount: 1,
		needsReviewCount: 0,
		elementTypes: ['forms'],
		elementDetail: [],
	};
}

const initial = [entry('Cookie settings dialog open', '2026-07-01T10:00:00Z')];
const initialSnapshot = JSON.stringify(initial);

const appended = ScannerStateScan.upsertStateEntry(initial, entry('Menu open', '2026-07-01T11:00:00Z'));
check('a new label is appended', appended.length === 2 && appended[1].label === 'Menu open');
check('appending returns a new array, leaving the input untouched',
	appended !== initial && JSON.stringify(initial) === initialSnapshot);

const replaced = ScannerStateScan.upsertStateEntry(appended, entry('Cookie settings dialog open', '2026-07-02T09:00:00Z'));
check('an existing label is replaced in place, not duplicated',
	replaced.length === 2 && replaced[0].scannedAt === '2026-07-02T09:00:00Z');
check('replacement matches on the trimmed label',
	ScannerStateScan.upsertStateEntry(appended, entry('  Menu open  ', '2026-07-02T09:30:00Z'))
		.filter(e => String(e.label).trim() === 'Menu open').length === 1);
check('upserting into a missing list starts a new one',
	ScannerStateScan.upsertStateEntry(null, entry('Menu open', '2026-07-01T11:00:00Z')).length === 1);

// ---- applyStateEvent (offer bookkeeping, pass 2) --------------------------

const { applyStateEvent, emptyOfferStore, offerFor } = ScannerStateScan;

const PAGE_A = 'https://example.org/';
const PAGE_B = 'https://example.org/contact';
const SIG_COOKIE = 'dialog|cookie settings|div#cookies';
const SIG_MENU = 'menu||nav.site-menu';

function detectedEvent(tabId, overrides) {
	return Object.assign({
		type: 'detected',
		tabId,
		pageKey: PAGE_A,
		signature: SIG_COOKIE,
		label: 'Cookie settings dialog open',
		kind: 'dialog',
		at: '2026-07-22T10:00:00Z',
	}, overrides || {});
}

const emptyStore = emptyOfferStore();
const emptyStoreSnapshot = JSON.stringify(emptyStore);

check('emptyOfferStore starts with no offers and no dismissed memory',
	JSON.stringify(emptyStore) === '{"offers":{},"dismissed":{}}');
check('offerFor on an empty store is null', offerFor(emptyStore, 7) === null);

const afterDetected = applyStateEvent(emptyStore, detectedEvent(7));
check('detected sets the tab\'s offer with pageKey, signature, label, kind and detectedAt',
	(() => {
		const offer = offerFor(afterDetected, 7);
		return offer && offer.pageKey === PAGE_A && offer.signature === SIG_COOKIE
			&& offer.label === 'Cookie settings dialog open' && offer.kind === 'dialog'
			&& offer.detectedAt === '2026-07-22T10:00:00Z';
	})());
check('detected does not mutate the input store',
	JSON.stringify(emptyStore) === emptyStoreSnapshot);
check('offerFor accepts a string tab id (storage keys are strings)',
	offerFor(afterDetected, '7') === offerFor(afterDetected, 7));

const afterSecondDetected = applyStateEvent(afterDetected, detectedEvent(7, {
	signature: SIG_MENU, label: 'Menu open', kind: 'menu', at: '2026-07-22T10:01:00Z',
}));
check('a second detection replaces the tab\'s offer — one offer per tab, latest wins',
	(() => {
		const offer = offerFor(afterSecondDetected, 7);
		return offer && offer.signature === SIG_MENU && offer.label === 'Menu open';
	})());
check('replacing the offer leaves the earlier store untouched',
	offerFor(afterDetected, 7).signature === SIG_COOKIE);

const twoTabs = applyStateEvent(afterSecondDetected, detectedEvent(9));
check('offers on different tabs are independent',
	offerFor(twoTabs, 7).signature === SIG_MENU && offerFor(twoTabs, 9).signature === SIG_COOKIE);

// A closed-state event clears only a matching signature + pageKey.
check('gone with a non-matching signature is a no-op returning the same store',
	applyStateEvent(twoTabs, { type: 'gone', tabId: 7, pageKey: PAGE_A, signature: SIG_COOKIE }) === twoTabs);
check('gone with a matching signature on the wrong page is a no-op',
	applyStateEvent(twoTabs, { type: 'gone', tabId: 7, pageKey: PAGE_B, signature: SIG_MENU }) === twoTabs);
const afterGone = applyStateEvent(twoTabs, { type: 'gone', tabId: 7, pageKey: PAGE_A, signature: SIG_MENU });
check('gone clears the matching offer and only that tab\'s',
	offerFor(afterGone, 7) === null && offerFor(afterGone, 9).signature === SIG_COOKIE);

// dismissed: remembers the signature per page and blocks re-offers.
const afterDismissed = applyStateEvent(twoTabs, { type: 'dismissed', tabId: 7 });
check('dismissed clears the offer', offerFor(afterDismissed, 7) === null);
check('a dismissed signature is never re-offered on the same page',
	applyStateEvent(afterDismissed, detectedEvent(7, { signature: SIG_MENU, label: 'Menu open', kind: 'menu' })) === afterDismissed);
check('a different signature on the same page still offers',
	offerFor(applyStateEvent(afterDismissed, detectedEvent(7)), 7).signature === SIG_COOKIE);
check('the dismissed signature on a DIFFERENT page still offers (memory is per page)',
	offerFor(applyStateEvent(afterDismissed, detectedEvent(7, { pageKey: PAGE_B, signature: SIG_MENU, label: 'Menu open', kind: 'menu' })), 7) !== null);
check('dismissing with no pending offer is a no-op returning the same store',
	applyStateEvent(afterDismissed, { type: 'dismissed', tabId: 7 }) === afterDismissed);

// Two dismissals on the same page accumulate.
const bothDismissed = applyStateEvent(applyStateEvent(afterDismissed, detectedEvent(7)), { type: 'dismissed', tabId: 7 });
check('a second dismissal on the same page blocks both signatures',
	applyStateEvent(bothDismissed, detectedEvent(7)) === bothDismissed
	&& applyStateEvent(bothDismissed, detectedEvent(7, { signature: SIG_MENU, label: 'Menu open', kind: 'menu' })) === bothDismissed);

// consumed: clears the offer without recording a dismissal.
const afterConsumed = applyStateEvent(twoTabs, { type: 'consumed', tabId: 7 });
check('consumed clears the offer', offerFor(afterConsumed, 7) === null);
check('a consumed signature may be offered again (no dismissal memory)',
	offerFor(applyStateEvent(afterConsumed, detectedEvent(7, { signature: SIG_MENU, label: 'Menu open', kind: 'menu' })), 7).signature === SIG_MENU);
check('consuming with no pending offer is a no-op returning the same store',
	applyStateEvent(afterConsumed, { type: 'consumed', tabId: 7 }) === afterConsumed);

// navigated: the offer always goes; dismissed memory survives a same-page
// reload and is cleared by a move to a different page.
const afterSamePageNav = applyStateEvent(bothDismissed, { type: 'navigated', tabId: 7, pageKey: PAGE_A });
check('navigating within the same page keeps dismissed memory',
	applyStateEvent(afterSamePageNav, detectedEvent(7)) === afterSamePageNav);
const navWithOffer = applyStateEvent(twoTabs, { type: 'navigated', tabId: 7, pageKey: PAGE_A });
check('navigating clears the tab\'s offer even on the same page',
	offerFor(navWithOffer, 7) === null && offerFor(navWithOffer, 9) !== null);
const afterOtherPageNav = applyStateEvent(bothDismissed, { type: 'navigated', tabId: 7, pageKey: PAGE_B });
check('navigating to a different page clears dismissed memory',
	offerFor(applyStateEvent(afterOtherPageNav, detectedEvent(7)), 7).signature === SIG_COOKIE);
check('navigating with nothing to clear is a no-op returning the same store',
	applyStateEvent(emptyStore, { type: 'navigated', tabId: 7, pageKey: PAGE_A }) === emptyStore);

// tab-removed: forgets the offer AND the dismissed memory.
const afterTabRemoved = applyStateEvent(bothDismissed, { type: 'tab-removed', tabId: 7 });
check('tab-removed forgets dismissed memory, so the signature offers again',
	offerFor(applyStateEvent(afterTabRemoved, detectedEvent(7)), 7).signature === SIG_COOKIE);
check('tab-removed clears the tab\'s offer',
	offerFor(applyStateEvent(twoTabs, { type: 'tab-removed', tabId: 7 }), 7) === null);
check('tab-removed for an unknown tab is a no-op returning the same store',
	applyStateEvent(twoTabs, { type: 'tab-removed', tabId: 99 }) === twoTabs);

check('an unknown event type returns the same store',
	applyStateEvent(twoTabs, { type: 'mystery', tabId: 7 }) === twoTabs);

// Purity across a whole sequence: replaying the events leaves every
// intermediate store byte-identical to its snapshot.
const sequenceSnapshots = [emptyStore, afterDetected, afterSecondDetected, twoTabs, afterDismissed, bothDismissed]
	.map(store => JSON.stringify(store));
applyStateEvent(bothDismissed, { type: 'dismissed', tabId: 9 });
applyStateEvent(twoTabs, { type: 'navigated', tabId: 9, pageKey: PAGE_B });
check('no store in the sequence was mutated by later events',
	[emptyStore, afterDetected, afterSecondDetected, twoTabs, afterDismissed, bothDismissed]
		.every((store, i) => JSON.stringify(store) === sequenceSnapshots[i]));

// JSON round-trip safety: the store survives chrome.storage.session
// serialisation and the reducer behaves identically on the revived copy.
const revived = JSON.parse(JSON.stringify(bothDismissed));
check('the store survives a JSON round trip intact',
	JSON.stringify(revived) === JSON.stringify(bothDismissed));
check('dismissal memory still blocks re-offers after the round trip',
	applyStateEvent(revived, detectedEvent(7)) === revived);
check('a malformed stored value is tolerated (missing maps read as empty)',
	offerFor(applyStateEvent({}, detectedEvent(3)), 3) !== null
	&& applyStateEvent({}, { type: 'gone', tabId: 3, pageKey: PAGE_A, signature: SIG_COOKIE }) !== null);

// ---- open set, nested offers and record matching ---------------------------

(function () {
	const SETTINGS = { id: 'dialog|account settings|div#settings', signature: 's1', kind: 'dialog', label: 'Account settings dialog open', presentAtArm: false };
	const MENU = { id: 'menu|more|ul#more', signature: 's2', kind: 'menu', label: 'More menu open', presentAtArm: false };
	const DISCLOSURE = { id: 'disclosure|shipping|details#ship', signature: 's3', kind: 'disclosure', label: 'Shipping expanded', presentAtArm: false };
	const PAGE = 'https://example.org/account';
	let store = applyStateEvent(emptyOfferStore(), { type: 'open-set', tabId: 4, pageKey: PAGE, open: [SETTINGS], at: '2026-01-01T00:00:01Z' });
	store = applyStateEvent(store, { type: 'open-set', tabId: 4, pageKey: PAGE, open: [SETTINGS, MENU, DISCLOSURE], at: '2026-01-01T00:00:02Z' });
	check('the newest open overlay state is the offer', (offerFor(store, 4) || {}).id === MENU.id);
	store = applyStateEvent(store, { type: 'open-set', tabId: 4, pageKey: PAGE, open: [SETTINGS, DISCLOSURE], at: '2026-01-01T00:00:03Z' });
	check('closing a nested state leaves its parent as the offer', (offerFor(store, 4) || {}).id === SETTINGS.id);
	check('an in-place state is never the offer',
		offerFor(applyStateEvent(emptyOfferStore(), { type: 'open-set', tabId: 5, pageKey: PAGE, open: [DISCLOSURE] }), 5) === null);
	check('a scanned state is not offered', offerFor(store, 4, [SETTINGS.id]) === null);
	const repeated = applyStateEvent(store, { type: 'open-set', tabId: 4, pageKey: PAGE, open: [SETTINGS, DISCLOSURE], at: '2026-01-01T00:00:09Z' });
	check('the same open set again is a no-op', repeated === store);
	const atArm = applyStateEvent(emptyOfferStore(), { type: 'open-set', tabId: 6, pageKey: PAGE, open: [Object.assign({}, SETTINGS, { presentAtArm: true })] });
	check('a state open when the watcher started is not offered', offerFor(atArm, 6) === null);
	const dismissed = applyStateEvent(store, { type: 'dismissed', tabId: 4 });
	check('dismissing the offer remembers its id', offerFor(dismissed, 4) === null
		&& tabRecordDismissed(dismissed, 4).indexOf(SETTINGS.id) !== -1);
	const restored = applyStateEvent(dismissed, { type: 'restore-dismissed', tabId: 4 });
	check('restoring dismissed states offers them again', (offerFor(restored, 4) || {}).id === SETTINGS.id);
	const reloaded = applyStateEvent(dismissed, { type: 'navigated', tabId: 4, pageKey: PAGE, loading: true });
	check('a reload of the same page clears the open set and keeps dismissals',
		offerFor(reloaded, 4) === null && tabRecordDismissed(reloaded, 4).indexOf(SETTINGS.id) !== -1
		&& reloaded.tabs['4'].open.length === 0);
	const moved = applyStateEvent(store, { type: 'navigated', tabId: 4, pageKey: 'https://example.org/basket', loading: false });
	check('moving to another page drops the tab record', !moved.tabs || !moved.tabs['4']);
	const overview = ScannerStateScan.stateOverview(store, 4, PAGE, [{ id: SETTINGS.id, label: SETTINGS.label, kind: 'dialog' }]);
	check('the overview counts scanned against scanned plus seen and not scanned',
		overview.counts.scanned === 1 && overview.counts.total === 3);

	function tabRecordDismissed(s, tabId) {
		return ((s.tabs || {})[String(tabId)] || {}).dismissed || [];
	}

	const records = [
		{ id: 'dialog||div~aaaa', label: 'Dialog open' },
		{ label: 'Menu open' },
	];
	const resolve = ScannerStateScan.resolveStateRecord;
	check('a record is matched by id first', resolve(records, { id: 'dialog||div~aaaa', label: 'Renamed' }).index === 0);
	const second = resolve(records, { id: 'dialog||div~bbbb', label: 'Dialog open' });
	check('a different state with a held label gets a counted label',
		second.index === -1 && second.label !== 'Dialog open' && second.label.indexOf('Dialog open') === 0);
	check('a legacy record without an id is matched by its label',
		resolve(records, { id: 'menu|more|ul#more', label: 'Menu open' }).index === 1);
	check('a manual label matches a detected record with that label',
		resolve(records, { label: 'dialog open' }).index === 0);
})();

(function () {
	const gen = ScannerStateScan.isGeneratedToken;
	check('framework ids and hashed class names are generated tokens',
		gen(':r1:') && gen('css-1q2w3e4') && gen('modal_a8f3c2d1') && gen('item-12345'));
	check('readable ids are not generated tokens', !gen('settings') && !gen('cookie-banner') && !gen('nav-main'));
	const one = ScannerStateScan.stateIdFor({ kind: 'dialog', name: 'Basket (3 items)', anchor: 'div#basket' });
	const two = ScannerStateScan.stateIdFor({ kind: 'dialog', name: 'Basket (4 items)', anchor: 'div#basket' });
	check('a changed count in a state name keeps the same state id', one === two);

	const id = (name, anchor, ordinal) => ScannerStateScan.stateIdFor({ kind: 'dialog', name, anchor: anchor || 'div.modal', ordinal });
	check('numbered steps in one reused container are separate states',
		id('Step 1') !== id('Step 2') && id('Step 1 of 4: Your name') !== id('Step 2 of 4: Your name')
		&& id('Address 1 details') !== id('Address 2 details') && id('Form P45') !== id('Form P60'));
	check('a count, a total, a time, a price or a percentage in a name is not part of the id',
		id('3 new messages') === id('12 new messages') && id('Basket (3)') === id('Basket (14)')
		&& id('Step 1 of 4') === id('Step 1 of 5') && id('Time left 4:59') === id('Time left 4:58')
		&& id('Basket £12.50') === id('Basket £9.99') && id('Upload 40% done') === id('Upload 55% done'));
	check('a second copy of a state never shares an id with a container whose class ends in that number',
		id('More', 'div.a', 2) !== id('More', 'div.a|2') && id('a|b', 'c') !== id('a', 'b|c'));

	const steps = new JSDOM(`<!DOCTYPE html><html lang="en-GB"><head><title>Steps</title></head><body>
		<div role="dialog" aria-modal="true"><p>Question 1 of 3</p></div>
		<div role="dialog" aria-modal="true"><p>Question 2 of 3</p></div></body></html>`).window.document;
	const stepIds = ScannerStateScan.describeStates(ScannerStateScan.findStateCandidates(steps), steps).map(state => state.id);
	check('unnamed dialogs that differ only in their question number have different anchors',
		stepIds.length === 2 && stepIds[0].split('|')[2] !== stepIds[1].split('|')[2]);
})();

// ---- a renamed typed state keeps its record -----------------------------------

(function () {
	const records = [{ id: 'manual|basket open', label: 'Checkout open' }];
	const fresh = ScannerStateScan.resolveStateRecord(records, { label: 'Basket open' });
	check('a new state typed under a renamed state\'s old label is a new record',
		fresh.index === -1 && fresh.match === null && fresh.label === 'Basket open' && fresh.id !== records[0].id);
	const withFresh = records.concat([{ id: fresh.id, label: fresh.label }]);
	check('each of the two records is then rescanned under its own label',
		ScannerStateScan.resolveStateRecord(withFresh, { label: 'basket open' }).index === 1
		&& ScannerStateScan.resolveStateRecord(withFresh, { label: 'Checkout open' }).index === 0);
})();

// ---- what counts as the same failure -------------------------------------------

(function () {
	const FIX = 'Fix any of the following:\n  ';
	const framed = normalised([axeRule('button-name', [Object.assign(axeNode('#close', `${FIX}Element does not have inner text`), { target: ['iframe', '#close'] })])]).findings;
	const top = normalised([axeRule('button-name', [axeNode('iframe #close', `${FIX}Element does not have inner text`)])]).findings;
	check('an element inside a frame is never taken for a top-page element with the same joined selector',
		dedupeHolders(top, [{ holder: 'page', findings: framed }]).removedElementCount === 0);
	const framedReview = normalised([], [axeRule('button-name', [Object.assign(axeNode('#close', `${FIX}Check the name`), { target: ['iframe', '#close'] })])]).needsReview;
	check('a frame element is matched past a top-page element with the same joined selector',
		dedupeHolders(framedReview, [{ holder: 'page', findings: top }, { holder: 'dialog|x|div#x', findings: framed }]).alsoOnPage.map(ref => ref.holder).join() === 'dialog|x|div#x');

	const saying = text => normalised([axeRule('aria-valid-attr-value', [axeNode('#tabs', FIX + text)])]).findings;
	const removed = (state, page) => dedupeHolders(saying(state), [{ holder: 'page', findings: saying(page) }]).removedElementCount;
	check('a failure naming a different numbered id is a different failure',
		removed('Invalid ARIA attribute value: aria-controls="panel-2"', 'Invalid ARIA attribute value: aria-controls="panel-1"') === 0
		&& removed('Invalid ARIA attribute value: aria-level="7"', 'Invalid ARIA attribute value: aria-level="0"') === 0);
	check('a re-measured size or ratio is the same failure',
		removed('Contrast of 3.2 (font size: 12.0pt (16px)). Expected ratio of 4.5:1', 'Contrast of 3.19 (font size: 12.1pt (16.1px)). Expected ratio of 4.5:1') === 1);
})();

// ---- typed text never names or identifies a state ---------------------------

(function () {
	const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Typed text</title></head><body>
	<input id="search" role="combobox" aria-expanded="true" aria-controls="results" value="Fenella Quist 07700 900123">
	<input id="labelled-field" placeholder="Search plants">
	<label for="with-label">Postcode</label><input id="with-label" value="ZZ9 9ZZ">
	<textarea id="note">Private note about Fenella</textarea>
	<div id="editor" contenteditable="true" aria-expanded="false" aria-controls="panel-x">Draft letter to Fenella</div>
	<input id="submit" type="submit" value="Send order">
	<span id="heading-ref">Find <input id="inline-field" value="Fenella Quist"></span>
	<div role="dialog" aria-labelledby="heading-ref" id="lookup">Lookup</div>
	<div role="dialog" aria-modal="true"><p>Edit your note</p><div contenteditable="true">Fenella Quist lives at 4 Nowhere Lane</div></div>
	<div role="dialog" aria-modal="true"><p>Edit your note</p><div contenteditable="true">A different private sentence entirely</div></div>
	<div role="dialog" aria-modal="true"><p>Search</p><input value="Fenella Quist"></div>
	<div role="dialog" aria-modal="true"><p>Search</p><input value="Orrin Blackwood"></div>
</body></html>`);
	const doc = dom.window.document;
	const name = id => ScannerStateScan.controlName(doc.getElementById(id), doc);
	check('a combobox field is not named by the text typed into it', name('search').indexOf('Fenella') === -1 && name('search') === '');
	check('a field without a label takes its placeholder as its name', name('labelled-field') === 'Search plants');
	check('a field takes its associated label as its name, never its value', name('with-label') === 'Postcode');
	check('a text area is not named by its contents', name('note') === '');
	check('a contenteditable region is not named by its contents', name('editor') === '');
	check('a submit button is still named by its value', name('submit') === 'Send order');
	const lookup = ScannerStateScan.stateName(doc.getElementById('lookup'), doc);
	check('a label referenced by aria-labelledby never reads a field value inside it',
		lookup.indexOf('Fenella') === -1);
	const dialogs = ScannerStateScan.findStateCandidates(doc).filter(c => !c.el.id);
	const described = ScannerStateScan.describeStates(dialogs, doc);
	check('two dialogs that differ only in typed contenteditable text share one anchor',
		described.length === 4 && ScannerStateScan.stableAnchor(dialogs[0].el) === ScannerStateScan.stableAnchor(dialogs[1].el));
	check('two dialogs that differ only in a field value share one anchor',
		ScannerStateScan.stableAnchor(dialogs[2].el) === ScannerStateScan.stableAnchor(dialogs[3].el));
	check('no state id carries typed text',
		described.every(state => state.id.indexOf('fenella') === -1 && state.id.indexOf('orrin') === -1));
})();

// ---- caps and hostile elements ----------------------------------------------

(function () {
	const huge = 'Basket '.repeat(15000);
	const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en-GB"><head><title>Caps</title></head><body>
	<div role="dialog" aria-modal="true" aria-label="${huge}" id="huge-dialog">Text</div>
	<button id="huge-button" aria-label="${huge}" aria-expanded="false">x</button>
	<div role="dialog" aria-modal="true" id="hostile">Hostile</div>
	<div role="dialog" aria-modal="true" id="fine" aria-label="Fine">Fine</div>
	<details open id="hostile-details"><summary>Delivery</summary>Text</details>
</body></html>`);
	const doc = dom.window.document;
	const named = ScannerStateScan.stateName(doc.getElementById('huge-dialog'), doc);
	check('a state name of 100,000 characters is capped', named.length <= 60);
	check('a control name of 100,000 characters is capped', ScannerStateScan.controlName(doc.getElementById('huge-button'), doc).length <= 60);
	const hugeState = ScannerStateScan.describeStates(ScannerStateScan.findStateCandidates(doc).filter(c => c.el.id === 'huge-dialog'), doc)[0];
	check('a state id built from a huge name stays short', !!hugeState && hugeState.id.length < 200);
	const hostile = doc.getElementById('hostile');
	Object.defineProperty(hostile, 'textContent', { get() { throw new Error('hostile getter'); } });
	Object.defineProperty(hostile, 'tagName', { get() { throw new Error('hostile getter'); } });
	const hostileDetails = doc.getElementById('hostile-details');
	Object.defineProperty(hostileDetails, 'children', { get() { throw new Error('hostile getter'); } });
	let found = null;
	let threw = false;
	try {
		found = ScannerStateScan.describeStates(ScannerStateScan.findStateCandidates(doc), doc);
		ScannerStateScan.findInPlaceStates(doc);
	} catch (err) {
		threw = true;
	}
	check('an element whose properties throw does not stop detection',
		!threw && !!found && found.some(state => state.name === 'Fine'));
})();

// ---- messages and tooltips are passing states --------------------------------

(function () {
	const html = text => `<!DOCTYPE html>
<html lang="en-GB"><head><title>Messages</title></head><body>
	<div role="status" class="toast">${text}</div>
	<div role="alert">Second message ${text}</div>
	<div aria-live="polite">Third ${text}</div>
</body></html>`;
	const one = new JSDOM(html('Saved 3 items to your basket'));
	const two = new JSDOM(html('Removed the gardening gloves'));
	const ids = dom => ScannerStateScan.describeStates(ScannerStateScan.findInPlaceStates(dom.window.document), dom.window.document)
		.filter(state => state.kind === 'message').map(state => state.id);
	const first = ids(one);
	const second = ids(two);
	check('a message region is keyed by its element, never its text',
		first.length === 3 && first.join(' ') === second.join(' '));
	check('two message regions without a stable class are told apart by position', new Set(first).size === 3);

	const PAGE = 'https://example.org/shop';
	const MESSAGE = { id: 'message||div.toast', kind: 'message', label: 'Message shown', signature: 'm' };
	const TOOLTIP = { id: 'tooltip|help|div#tip', kind: 'tooltip', label: 'Tooltip shown', signature: 't' };
	const DIALOG = { id: 'dialog|basket|div#basket', kind: 'dialog', label: 'Basket dialog open', signature: 'd' };
	let store = applyStateEvent(emptyOfferStore(), { type: 'open-set', tabId: 9, pageKey: PAGE, open: [MESSAGE, TOOLTIP, DIALOG], at: '2026-01-01T00:00:01Z' });
	const seen = store.tabs['9'].seen.map(entry => entry.id);
	check('messages and tooltips are never remembered as seen', seen.length === 1 && seen[0] === DIALOG.id);
	const overview = ScannerStateScan.stateOverview(store, 9, PAGE, []);
	check('messages and tooltips are listed while open but never counted',
		overview.counts.total === 1 && overview.open.length === 3
		&& overview.seenUnscanned.every(entry => entry.kind !== 'message' && entry.kind !== 'tooltip'));

	for (let n = 0; n < 130; n += 1) {
		store = applyStateEvent(store, { type: 'open-set', tabId: 9, pageKey: PAGE, open: [{ id: `disclosure|item ${n}|details#d${n}`, kind: 'disclosure', label: `Item ${n}` }], at: `2026-01-02T00:00:${String(n).padStart(3, '0')}Z` });
	}
	const capped = store.tabs['9'].seen;
	check('the seen set is capped at 100 a page, dropping the oldest',
		capped.length === 100 && capped[capped.length - 1].id === 'disclosure|item 129|details#d129'
		&& !capped.some(entry => entry.id === DIALOG.id));

	const next = ScannerStateScan.nextStateToScan;
	const open = [
		{ id: 'tab|a|div#a', kind: 'tab' },
		{ id: 'disclosure|b|details#b', kind: 'disclosure' },
		{ id: 'errors|c|form#c', kind: 'errors' },
		MESSAGE,
		{ id: 'menu|d|ul#d', kind: 'menu' },
		{ id: 'dialog|e|div#e', kind: 'dialog' },
	];
	check('the next state to scan is the newest open overlay', (next(open, []) || {}).id === 'dialog|e|div#e');
	check('after the overlays, errors come next',
		(next(open, ['dialog|e|div#e', 'menu|d|ul#d']) || {}).id === 'errors|c|form#c');
	check('after the errors, expanded sections and tabs in their order',
		(next(open, ['dialog|e|div#e', 'menu|d|ul#d', 'errors|c|form#c']) || {}).id === 'tab|a|div#a');
	check('a message is never the next state to scan', next([MESSAGE, TOOLTIP], []) === null);
})();

// ---- states open at the page scan ---------------------------------------------

(function () {
	const PAGE = 'https://example.org/plants';
	const TAB_OVERVIEW = { id: 'tab|overview|div#panel-overview', kind: 'tab', label: 'Overview tab selected' };
	const TAB_CARE = { id: 'tab|care|div#panel-care', kind: 'tab', label: 'Care tab selected' };
	let store = applyStateEvent(emptyOfferStore(), { type: 'open-set', tabId: 11, pageKey: PAGE, open: [TAB_CARE], at: '2026-01-01T00:00:01Z' });
	// The default tab is selected again after the page reloaded, so the
	// tab record no longer knows it was open at the page scan.
	store = applyStateEvent(store, { type: 'navigated', tabId: 11, pageKey: PAGE, loading: true });
	store = applyStateEvent(store, { type: 'open-set', tabId: 11, pageKey: PAGE, open: [TAB_OVERVIEW], at: '2026-01-01T00:00:02Z' });
	const overview = ScannerStateScan.stateOverview(store, 11, PAGE, [], [TAB_OVERVIEW.id]);
	check('a state open at the page scan is never seen and not scanned',
		!overview.seenUnscanned.some(entry => entry.id === TAB_OVERVIEW.id));
	check('a state open at the page scan is listed apart with a count',
		overview.includedInPageScan.length === 1 && overview.includedInPageScan[0].id === TAB_OVERVIEW.id
		&& overview.counts.includedInPageScan === 1 && overview.counts.total === 1);
	check('a state open at the page scan is marked on the open list',
		overview.open.some(state => state.id === TAB_OVERVIEW.id && state.includedInPageScan));
	check('a state open at the page scan is never the next state to scan',
		ScannerStateScan.nextStateToScan(overview.open, [TAB_OVERVIEW.id]) === null);

	// The page record names no baseline here: the open state itself says it
	// was already open when detection was armed.
	const armedOpen = { tabs: { 12: { pageKey: PAGE, seen: [TAB_OVERVIEW, TAB_CARE], open: [Object.assign({ presentAtArm: true }, TAB_OVERVIEW)] } } };
	const armed = ScannerStateScan.stateOverview(armedOpen, 12, PAGE, []);
	check('a state already open when detection was armed does not count as waiting',
		armed.counts.total === 1 && armed.seenUnscanned.length === 1 && armed.seenUnscanned[0].id === TAB_CARE.id);
})();

// ---- states that share a label --------------------------------------------------

(function () {
	const PAGE = 'https://example.org/plants';
	const FIRST = { id: 'dialog||div#fern', kind: 'dialog', label: 'Dialog open' };
	const SECOND = { id: 'dialog||div#moss', kind: 'dialog', label: 'Dialog open' };
	const store = applyStateEvent(emptyOfferStore(), { type: 'open-set', tabId: 13, pageKey: PAGE, open: [FIRST, SECOND], at: '2026-01-01T00:00:01Z' });
	const detected = ScannerStateScan.stateOverview(store, 13, PAGE, [{ id: FIRST.id, label: FIRST.label, kind: 'dialog' }]);
	check('scanning one of two detected states with the same label leaves the other waiting',
		detected.counts.scanned === 1 && detected.counts.total === 2 && detected.seenUnscanned.length === 1 && detected.seenUnscanned[0].id === SECOND.id);
	const typed = ScannerStateScan.stateOverview(store, 13, PAGE, [{ label: 'dialog open', kind: 'manual' }]);
	check('a state scanned under a typed label covers the seen states of that name',
		typed.counts.scanned === 1 && typed.counts.total === 1 && typed.seenUnscanned.length === 0);
})();

// ---- removing a state keeps failures another state shows ----------------------

(function () {
	const PAGE = 'https://example.org/account';
	const PARENT = 'dialog|basket|div#basket';
	const CHILD = 'dialog|confirm|div#confirm';
	const OTHER = 'menu|account|ul#account';
	const parentFinding = Object.assign(normalised([axeRule('button-name', [
		axeNode('#close-basket', 'Fix any of the following:\n  Element does not have inner text'),
		axeNode('#basket-more', 'Fix any of the following:\n  Element does not have inner text'),
	])]).findings[0], { pageUrl: PAGE, stateLabel: 'Basket dialog open', stateId: PARENT, resolution: { outcome: 'finding', note: 'Confirmed by hand' }, screenshot: 'data:image/png;base64,AAAA' });
	const parentOnly = Object.assign(normalised([axeRule('image-alt', [axeNode('#basket-img', 'Fix any of the following:\n  Element has no alt attribute')])]).findings[0], { pageUrl: PAGE, stateLabel: 'Basket dialog open', stateId: PARENT });
	const childFinding = Object.assign(normalised([axeRule('label', [axeNode('#confirm-field', 'Fix any of the following:\n  Form element does not have a label')])]).findings[0], { pageUrl: PAGE, stateLabel: 'Confirm dialog open', stateId: CHILD });
	const occ = ScannerFinding.occurrencesOf(parentFinding);
	const ref = index => ({ ruleId: 'button-name', findingId: parentFinding.id, occurrenceId: ScannerFinding.occurrenceIdFor(parentFinding.id, occ[index], index), holder: PARENT });
	const states = [
		{ id: PARENT, label: 'Basket dialog open', kind: 'dialog', openWith: [], alsoOnPage: [], violationCount: 2, needsReviewCount: 0, sharedInstanceCount: 0, sharedFindingCount: 0 },
		{ id: CHILD, label: 'Confirm dialog open', kind: 'dialog', signature: 'sig-child', openWith: [PARENT], alsoOnPage: [ref(0)], violationCount: 1, needsReviewCount: 0, sharedInstanceCount: 1, sharedFindingCount: 1 },
		{ id: OTHER, label: 'Account menu open', kind: 'menu', openWith: [PARENT], alsoOnPage: [ref(1)], violationCount: 0, needsReviewCount: 0, sharedInstanceCount: 1, sharedFindingCount: 1 },
	];
	const result = ScannerStateScan.removeStateFromPage({ states, findings: [parentFinding, parentOnly, childFinding] }, PARENT);
	const moved = result.findings.find(f => f.id === parentFinding.id);
	const split = result.findings.find(f => f.stateId === OTHER);
	const targets = finding => ScannerFinding.occurrencesOf(finding).map(occurrence => occurrence.target).join(' ');
	check('a failure another state still shows moves to that state when its holder is removed',
		!!moved && moved.stateId === CHILD && moved.stateLabel === 'Confirm dialog open');
	check('each occurrence moves to the state that shows it, with the decision and note',
		!!moved && !!split && targets(moved) === '#close-basket' && targets(split) === '#basket-more'
		&& moved.elementCount === 1 && split.elementCount === 1 && split.id !== moved.id && split.stateLabel === 'Account menu open'
		&& moved.resolution.note === 'Confirmed by hand' && split.resolution.note === 'Confirmed by hand');
	check('the screenshot stays with the occurrence it shows',
		!!moved && moved.screenshot === 'data:image/png;base64,AAAA' && !!split && !split.screenshot);
	check('occurrences keep their ids when they move',
		!!moved && !!split && ScannerFinding.occurrencesOf(moved)[0].id === ref(0).occurrenceId && ScannerFinding.occurrencesOf(split)[0].id === ref(1).occurrenceId);
	check('a failure only the removed state held goes with it',
		!result.findings.some(f => f.id === parentOnly.id) && result.findings.some(f => f.id === childFinding.id));
	check('the removed state is gone from the page record', result.states.length === 2 && !result.states.some(s => s.id === PARENT));
	const child = result.states.find(s => s.id === CHILD);
	const other = result.states.find(s => s.id === OTHER);
	check('the receiving state no longer refers to the failure it now holds, and counts it',
		child.alsoOnPage.length === 0 && child.sharedInstanceCount === 0 && child.violationCount === 2);
	check('a second receiving state counts the failure it now holds',
		other.alsoOnPage.length === 0 && other.sharedInstanceCount === 0 && other.violationCount === 1);
	check('no record names the removed state any more',
		JSON.stringify(result.states).indexOf(PARENT) === -1);

	const bothRefs = states.map(state => (state.id === PARENT ? state : Object.assign({}, state, { alsoOnPage: [ref(0), ref(1)], sharedInstanceCount: 2 })));
	const whole = ScannerStateScan.removeStateFromPage({ states: bothRefs, findings: [parentFinding] }, PARENT);
	const wholeOther = whole.states.find(s => s.id === OTHER);
	check('a failure one state shows in full moves whole, and another state\'s references name that state',
		whole.findings.length === 1 && whole.findings[0].stateId === CHILD && whole.findings[0].id === parentFinding.id
		&& ScannerFinding.occurrencesOf(whole.findings[0]).length === 2
		&& wholeOther.alsoOnPage.length === 2 && wholeOther.sharedInstanceCount === 2
		&& wholeOther.alsoOnPage.every(entry => entry.holder === CHILD && entry.findingId === parentFinding.id));
	const onlyFirst = ScannerStateScan.removeStateFromPage({ states: [states[0], states[1]], findings: [parentFinding] }, PARENT);
	check('an occurrence only the removed state showed goes with it',
		onlyFirst.findings.length === 1 && targets(onlyFirst.findings[0]) === '#close-basket');

	// A rescan of the parent that no longer finds the failure leaves the
	// nested record's reference pointing at nothing: the reference goes.
	const rescanned = ScannerStateScan.pruneStateReferences(states, [parentOnly, childFinding]);
	const prunedChild = rescanned.find(s => s.id === CHILD);
	check('a reference to a failure its holder no longer has is dropped and the count follows',
		prunedChild.alsoOnPage.length === 0 && prunedChild.sharedInstanceCount === 0);
	check('pruning keeps records with nothing dangling unchanged', rescanned[0] === states[0]);
})();

// ---- exit -----------------------------------------------------------------

if (failures) {
	console.error(`${failures} state-scan smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll state-scan smoke checks passed (candidates, labelling, dedupe, upsert and offer bookkeeping).');
process.exit(0);
