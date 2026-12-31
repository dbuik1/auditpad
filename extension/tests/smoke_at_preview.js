/* Smoke test for the assistive-technology preview logic
   in shared/at-preview.js: expected-announcement formatting and the SC
   2.5.3 speakable-names comparison for the Dragon pass.
   Run: node extension/tests/smoke_at_preview.js */
'use strict';

const path = require('path');
const ScannerAtPreview = require(path.join(__dirname, '..', 'shared', 'at-preview.js'));

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

// ---- expectedAnnouncement ----

const search = ScannerAtPreview.expectedAnnouncement({ name: 'Search the site', role: 'searchbox', states: [] });
check('a named search field announces name then spoken role', search.text === 'Search the site, search edit' && !search.unnamed);

const tickbox = ScannerAtPreview.expectedAnnouncement({ name: 'Accept the terms', role: 'checkbox', states: ['not checked', 'required'] });
check('states follow the role in order', tickbox.text === 'Accept the terms, check box, not checked, required');

const unnamed = ScannerAtPreview.expectedAnnouncement({ name: '', role: 'button', states: [] });
check('an unnamed control is flagged and announces only its role', unnamed.text === 'button' && unnamed.unnamed);

const unknownRole = ScannerAtPreview.expectedAnnouncement({ name: 'Widget', role: 'treegrid', states: [] });
check('an unmapped role falls back to the raw role word', unknownRole.text === 'Widget, treegrid');

// ---- normaliseSpoken ----

check('speech normalisation strips punctuation and case',
	ScannerAtPreview.normaliseSpoken('  Submit now!  ') === 'submit now'
	&& ScannerAtPreview.normaliseSpoken('Read more…') === 'read more');

// ---- speakableNames (SC 2.5.3) ----

const controls = [
	// Visible label contained in the accessible name — fine.
	{ selector: '#a', role: 'button', visibleText: 'Submit now', name: 'Submit now' },
	// Accessible name extends the visible label — still fine (contains it).
	{ selector: '#b', role: 'link', visibleText: 'Read more', name: 'Read more about our services' },
	// Accessible name replaces the visible label — the 2.5.3 mismatch.
	{ selector: '#c', role: 'button', visibleText: 'Submit now', name: 'Go' },
	// Punctuation/case differences must not create a false mismatch.
	{ selector: '#d', role: 'link', visibleText: 'Contact us!', name: 'contact us' },
	// Icon-only (no visible text) is excluded — a naming question, not 2.5.3.
	{ selector: '#e', role: 'button', visibleText: '', name: 'Close dialogue' },
];
const speakable = ScannerAtPreview.speakableNames(controls);
check('icon-only controls are excluded from the Dragon list', speakable.entries.length === 4);
check('a contained label passes', speakable.entries[0].ok && speakable.entries[1].ok);
check('a replaced label is the 2.5.3 mismatch', !speakable.entries[2].ok && speakable.mismatchCount === 1);
check('punctuation and case never create a false mismatch', speakable.entries[3].ok);
check('every entry carries the spoken command', speakable.entries.every(e => e.sayCommand.startsWith('Click ')));

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll AT-preview smoke checks passed.');
process.exit(failures ? 1 : 0);
