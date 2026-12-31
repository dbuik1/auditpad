'use strict';

/* Smoke test for ScannerGuided.shouldShowCard — the on-page card's gate.
   Run with: node extension/tests/smoke_card_gate.js

   Every condition that decides whether the card appears is one pure
   predicate, reachable from a smoke without stubbing the worker's
   maybeShowCard, and this drives every condition on and off against a baseline
   that shows the card.

   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke test convention. */

const path = require('path');
const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// A baseline that passes every gate: the panel is closed on the guided view,
// the card setting is on, AT-safe is off, the walkthrough has moved past its
// first step, and the tab is a web page.
function baseline(overrides) {
	return Object.assign({
		panelOpen: false,
		settings: { experimentalPageCard: true, panelView: 'guided' },
		session: { guided: { planIndex: 4, answers: {}, atSafe: false } },
		url: 'https://example.test/page',
	}, overrides || {});
}

check('the baseline shows the card', ScannerGuided.shouldShowCard(baseline()) === true);

// ---- Each condition, off ---------------------------------------------------

check('an open panel keeps the card away',
	ScannerGuided.shouldShowCard(baseline({ panelOpen: true })) === false);
// Shrink card collapses the card to its pill; the pill still has to render, so the
// collapsed state travels on the payload and never gates the card away.
check('a collapsed card still shows – the pill is the card',
	ScannerGuided.shouldShowCard(baseline({ collapsed: true })) === true);
check('the pure payload defaults collapsed to false for the worker to settle',
	ScannerGuided.cardPayload({ guided: { planIndex: 0, answers: {} } }).collapsed === false);
check('turning off the card keeps it away',
	ScannerGuided.shouldShowCard(baseline({ settings: { experimentalPageCard: false, panelView: 'guided' } })) === false);
check('an in-progress walkthrough with the panel closed needs an explicit card opt-in',
	ScannerGuided.shouldShowCard(baseline({ settings: { panelView: 'guided' } })) === false);
check('the opt-in must be a boolean',
	ScannerGuided.shouldShowCard(baseline({ settings: { experimentalPageCard: 'true', panelView: 'guided' } })) === false);

// The card renders the guided walkthrough and nothing else, so a panel parked
// in the Scanning view has nothing for it to show.
check('the Scanning view keeps the card away',
	ScannerGuided.shouldShowCard(baseline({ settings: { experimentalPageCard: true, panelView: 'scanning' } })) === false);
check('an unset panel view keeps the card away',
	ScannerGuided.shouldShowCard(baseline({ settings: { experimentalPageCard: true } })) === false);
check('no stored settings at all keep the card away',
	ScannerGuided.shouldShowCard(baseline({ settings: undefined })) === false);

check('AT-safe mode keeps the card away',
	ScannerGuided.shouldShowCard(baseline({
		session: { guided: { planIndex: 4, answers: {}, atSafe: true } },
	})) === false);

// ---- A walkthrough has to be under way -------------------------------------

check('a walkthrough that has not started keeps the card away',
	ScannerGuided.shouldShowCard(baseline({
		session: { guided: { planIndex: 0, answers: {}, atSafe: false } },
	})) === false);
check('an answered check at plan index 0 is enough to show the card',
	ScannerGuided.shouldShowCard(baseline({
		session: { guided: { planIndex: 0, answers: { 'q-p1-alttext-exists': { answer: 'yes' } }, atSafe: false } },
	})) === true);
check('a plan moved past its first step is enough on its own',
	ScannerGuided.shouldShowCard(baseline({
		session: { guided: { planIndex: 1, answers: {}, atSafe: false } },
	})) === true);
check('a missing session keeps the card away',
	ScannerGuided.shouldShowCard(baseline({ session: undefined })) === false);

// ---- The tab has to be a page the Scanner may touch ------------------------

check('an http page shows the card',
	ScannerGuided.shouldShowCard(baseline({ url: 'http://example.test/page' })) === true);
['chrome://extensions', 'chrome-extension://abc/sidepanel.html', 'file:///tmp/page.html', 'about:blank', '', undefined]
	.forEach(url => {
		check(`a ${url || 'missing'} tab keeps the card away`,
			ScannerGuided.shouldShowCard(baseline({ url })) === false);
	});

const ScannerTutorial = require(path.join(__dirname, '..', 'shared', 'tutorial.js'));
const PRACTICE_BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const PRACTICE_URL = ScannerTutorial.practicePageUrl(PRACTICE_BASE);

check('the bundled practice page keeps the card away even with the card enabled',
	ScannerGuided.shouldShowCard(baseline({ url: PRACTICE_URL })) === false);
[
	['the panel’s own URL', `${PRACTICE_BASE}sidepanel/sidepanel.html`],
	['a lookalike suffix', `${PRACTICE_URL}.evil`],
	['a path prefix', `${PRACTICE_BASE}tutorial/practice-page.htmlx`],
	['a different extension id', 'chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/tutorial/practice-page.html'],
	['a query-smuggled path', `chrome://extensions?${PRACTICE_URL}`],
].forEach(([label, url]) => {
	check(`${label} keeps the card away`, ScannerGuided.shouldShowCard(baseline({ url })) === false);
});

// ---- Nothing at all --------------------------------------------------------

check('an empty call refuses rather than throwing', ScannerGuided.shouldShowCard() === false);
check('an empty object refuses', ScannerGuided.shouldShowCard({}) === false);

console.log(failures ? `\nFAILED (${failures})` : '\nCard gate checks passed');
process.exit(failures ? 1 : 0);
