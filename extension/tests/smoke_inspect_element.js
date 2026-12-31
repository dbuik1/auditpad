'use strict';

/* why-test: logic – the name source is chosen by a precedence over the candidates that match the computed name, and the spoken line joins role, name and states in a fixed order

   Smoke test for ScannerHelpers.chooseNameSource and announcedLine. Expected
   values come from the tool's definition: a source is named only when its own
   text equals the computed name; where several equal it the first in the
   precedence order wins; where none does the first source holding any text is
   named; where no source holds any text the name is untraced; with no name
   there is no source. The line is the role, the quoted
   name or the supplied no-name phrase, then each state, joined with commas.
   Interface wording is not asserted: the no-name phrase is a sentinel.
   Run with: node extension/tests/smoke_inspect_element.js */

const path = require('path');
const ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const { chooseNameSource, announcedLine, NAME_SOURCES } = ScannerHelpers;

check('the sources are listed in precedence order, labelledby first and placeholder last',
	NAME_SOURCES[0] === 'labelledby' && NAME_SOURCES[NAME_SOURCES.length - 1] === 'placeholder');

// ---- Name source ----

check('a label beats a title that says the same', chooseNameSource('Email address', { label: 'Email address', title: 'Email address' }) === 'label');
check('aria-labelledby beats aria-label when both match', chooseNameSource('Pay now', { ariaLabel: 'Pay now', labelledby: 'Pay now' }) === 'labelledby');
check('a source matches after whitespace is collapsed', chooseNameSource('Search the site', { contents: '  Search\n the   site ' }) === 'contents');
check('a source whose text differs is not named while another matches', chooseNameSource('Close', { ariaLabel: 'Close', title: 'Close this panel' }) === 'ariaLabel');
check('no matching source names the first one holding text', chooseNameSource('Close dialog', { title: 'Dismiss', placeholder: 'Other' }) === 'title');
check('a name that no source gave any text for is untraced, not none', chooseNameSource('Orphan', {}) === 'untraced' && chooseNameSource('Orphan', { label: '  ', title: '' }) === 'untraced');
check('an empty name is none even when sources hold text', chooseNameSource('', { label: 'Email address', contents: 'Send' }) === 'none');
check('a missing candidates object is read as empty', chooseNameSource('Orphan') === 'untraced' && chooseNameSource('') === 'none');

// ---- The spoken line ----

const SENTINEL = 'NO-NAME-PHRASE';
const words = { noName: SENTINEL };
const roleLabel = ScannerHelpers.inspectRoleLabel('textbox');

const full = announcedLine({ role: 'textbox', name: 'Email address', states: ['required', 'invalid'] }, words).split(', ');
check('the line is the role, the quoted name, then each state in order',
	full.length === 4 && full[0] === roleLabel && full[1] === '“Email address”' && full[2] === 'required' && full[3] === 'invalid');

const unnamed = announcedLine({ role: 'button', name: '', states: [] }, words).split(', ');
check('an element with no name carries the supplied phrase in the name’s place, unquoted',
	unnamed.length === 2 && unnamed[0] === ScannerHelpers.inspectRoleLabel('button') && unnamed[1] === SENTINEL);

const unnamedWithState = announcedLine({ role: 'button', name: '   ', states: ['collapsed'] }, words).split(', ');
check('a name of spaces is no name, and its states still follow the phrase',
	unnamedWithState.length === 3 && unnamedWithState[1] === SENTINEL && unnamedWithState[2] === 'collapsed');

check('a name with no states ends after the quoted name', announcedLine({ role: 'link', name: 'Home' }, words).split(', ').length === 2);
check('an element with no role still reads a role label first', announcedLine({ role: '', name: 'Quick links', states: [] }, words).split(', ')[0] === ScannerHelpers.inspectRoleLabel(''));
check('a missing report does not throw', typeof announcedLine(null, words) === 'string');

if (failures) {
	console.error(`\n${failures} inspect-element check(s) failed.`);
	process.exit(1);
}
console.log('\nAll inspect-element checks passed.');
process.exit(0);
