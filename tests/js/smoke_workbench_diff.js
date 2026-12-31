// Focused smoke for the word-level diff behind AI suggestions.
//
// A suggestion that rewrites the auditor's wording is shown as one inline
// diff, and each change can be left out before accepting. Proves: words,
// whitespace runs and punctuation marks are separate tokens, with an inner
// apostrophe kept inside its word; identical and empty text give no change;
// a replacement reads deletion first; a bare space between two changed runs
// joins them into one change; applying every change gives the suggestion,
// leaving every change out gives the original, and leaving one out keeps that
// one change's original words; the edit range is the smallest single
// replacement; and index.html loads the module before script.js.
//
// Run: node tests/js/smoke_workbench_diff.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { orderedIn } = require('./helpers/ordering.js');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchDiff = require(path.join(ROOT, 'app', 'workbench-diff.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const json = value => JSON.stringify(value);
const changes = segments => segments.filter(segment => segment.type === 'change');

console.log('Word-level diff for AI suggestions');

// ---- tokens ---------------------------------------------------------------

check('words, spaces and punctuation are separate tokens',
	json(WorkbenchDiff.tokenize('Hello, world.')) === json(['Hello', ',', ' ', 'world', '.']),
	json(WorkbenchDiff.tokenize('Hello, world.')));
check('a run of whitespace is one token, newlines included',
	json(WorkbenchDiff.tokenize('one  two\n\nthree')) === json(['one', '  ', 'two', '\n\n', 'three']));
check('an inner apostrophe stays inside its word, straight or curly',
	json(WorkbenchDiff.tokenize("don't auditor’s")) === json(["don't", ' ', 'auditor’s']));
check('a measurement splits at each mark, so one changed digit is one small change',
	json(WorkbenchDiff.tokenize('3.1:1')) === json(['3', '.', '1', ':', '1']));
check('an en dash is its own token',
	json(WorkbenchDiff.tokenize('pages – forms')) === json(['pages', ' ', '–', ' ', 'forms']));
check('letters outside English are word characters',
	json(WorkbenchDiff.tokenize('Gàidhlig café')) === json(['Gàidhlig', ' ', 'café']));
check('nothing, null and undefined are no tokens',
	WorkbenchDiff.tokenize('').length === 0 && WorkbenchDiff.tokenize(null).length === 0 && WorkbenchDiff.tokenize(undefined).length === 0);

// ---- identical and empty --------------------------------------------------

{
	const same = WorkbenchDiff.changeSegments('The form has no labels.', 'The form has no labels.');
	check('identical text gives no change', WorkbenchDiff.changeCount(same) === 0, json(same));
	check('identical text is one equal run', same.length === 1 && same[0].text === 'The form has no labels.');
	check('both empty gives nothing at all', WorkbenchDiff.changeSegments('', '').length === 0);
	const fromEmpty = WorkbenchDiff.changeSegments('', 'A new sentence.');
	check('from empty, the whole suggestion is one insertion',
		fromEmpty.length === 1 && fromEmpty[0].type === 'change' && fromEmpty[0].removed === '' && fromEmpty[0].added === 'A new sentence.',
		json(fromEmpty));
	const toEmpty = WorkbenchDiff.changeSegments('Old words.', '');
	check('to empty, the whole original is one deletion',
		toEmpty.length === 1 && toEmpty[0].removed === 'Old words.' && toEmpty[0].added === '', json(toEmpty));
}

// ---- word boundaries --------------------------------------------------------

{
	const before = 'The search button dont have a accessible name.';
	const after = 'The search button does not have an accessible name.';
	const segments = WorkbenchDiff.changeSegments(before, after);
	const found = changes(segments);
	check('two separate edits are two changes', found.length === 2, json(segments));
	check('a replacement keeps its words together, joined across the space',
		found[0].removed === 'dont' && found[0].added === 'does not', json(found[0]));
	check('a one-word swap is a change of its own',
		found[1].removed === 'a' && found[1].added === 'an', json(found[1]));
	check('changes are numbered in reading order', found.map(change => change.index).join(',') === '0,1');
	check('unchanged words stay in equal runs',
		segments.filter(segment => segment.type === 'equal').map(segment => segment.text).join('|') === 'The search button | have | accessible name.',
		segments.filter(segment => segment.type === 'equal').map(segment => segment.text).join('|'));
	check('a word is never split: "have" does not match inside "behave"',
		changes(WorkbenchDiff.changeSegments('they have it', 'they behave it'))[0].removed === 'have');
}

// ---- punctuation --------------------------------------------------------------

{
	const found = changes(WorkbenchDiff.changeSegments('Images, links and buttons.', 'Images, links, and buttons.'));
	check('an added comma is a change on its own, leaving the words beside it',
		found.length === 1 && found[0].removed === '' && found[0].added === ',', json(found));
	const dash = changes(WorkbenchDiff.changeSegments('pages - forms', 'pages – forms'));
	check('a hyphen corrected to an en dash is one small change',
		dash.length === 1 && dash[0].removed === '-' && dash[0].added === '–', json(dash));
	const stop = changes(WorkbenchDiff.changeSegments('It fails', 'It fails.'));
	check('a full stop added at the end is an insertion at the end',
		stop.length === 1 && stop[0].added === '.', json(stop));
}

// ---- whitespace ------------------------------------------------------------------

{
	const spaces = changes(WorkbenchDiff.changeSegments('one  two', 'one two'));
	check('a doubled space collapsed is one space deleted',
		spaces.length === 1 && spaces[0].removed === ' ' && spaces[0].added === '', json(spaces));
	const padded = changes(WorkbenchDiff.changeSegments('It dont work', 'It does not work'));
	check('the spaces either side of a replacement stay outside the change',
		padded.length === 1 && padded[0].removed === 'dont' && padded[0].added === 'does not', json(padded));
	const split = WorkbenchDiff.changeSegments('It fails and it is hard to use.', 'It fails. It is hard to use.');
	check('splitting a sentence is one change', WorkbenchDiff.changeCount(split) === 1, json(split));
	check('the split change carries the full stop and the capital',
		changes(split)[0].removed === ' and it' && changes(split)[0].added === '. It', json(changes(split)));
	const paragraph = changes(WorkbenchDiff.changeSegments('First. Second.', 'First.\n\nSecond.'));
	check('a paragraph break replacing a space is one change',
		paragraph.length === 1 && paragraph[0].removed === ' ' && paragraph[0].added === '\n\n', json(paragraph));
}

// ---- applying ---------------------------------------------------------------------

{
	const before = 'The search button dont have a accessible name.';
	const after = 'The search button does not have an accessible name.';
	const segments = WorkbenchDiff.changeSegments(before, after);
	check('every change kept gives the suggestion exactly', WorkbenchDiff.applyChanges(segments) === after);
	check('every change left out gives the original exactly', WorkbenchDiff.applyChanges(segments, [0, 1]) === before);
	check('leaving one change out keeps only that change\'s original words',
		WorkbenchDiff.applyChanges(segments, [1]) === 'The search button does not have a accessible name.',
		WorkbenchDiff.applyChanges(segments, [1]));
	check('the changes left out may be a Set, an array or a map',
		WorkbenchDiff.applyChanges(segments, new Set([0])) === WorkbenchDiff.applyChanges(segments, { 0: true })
		&& WorkbenchDiff.applyChanges(segments, [0]) === 'The search button dont have an accessible name.');
	// The round trip must hold for any pair, including wholly different text.
	[
		['the alt text thing needs sorting', 'Add a text alternative to each logo image.'],
		['', 'Only new words.'],
		['Only old words.', ''],
		['Line one.\nLine two.', 'Line one.\n\nLine 2, revised.'],
		['A  B   C', 'A B C'],
	].forEach(([from, to]) => {
		const pair = WorkbenchDiff.changeSegments(from, to);
		const all = pair.filter(segment => segment.type === 'change').map(segment => segment.index);
		check(`the round trip holds for ${json(from).slice(0, 24)} to ${json(to).slice(0, 24)}`,
			WorkbenchDiff.applyChanges(pair) === to && WorkbenchDiff.applyChanges(pair, all) === from);
	});
}

// ---- the edit range ------------------------------------------------------------------

{
	const range = WorkbenchDiff.editRange('The form has no labels.', 'The form has no visible labels.');
	check('the edit range is the smallest single replacement',
		range.start === 16 && range.end === 16 && range.text === 'visible ', json(range));
	const word = WorkbenchDiff.editRange('Images on the page.', 'The images on the page.');
	check('the edit range snaps to whole words, so the caret lands after the changed word',
		word.start === 0 && word.end === 6 && word.text === 'The images', json(word));
	const same = WorkbenchDiff.editRange('Same.', 'Same.');
	check('identical text needs no edit', same.start === same.end && same.text === '', json(same));
	const whole = WorkbenchDiff.editRange('', 'New.');
	check('into an empty field, the edit is the whole text', whole.start === 0 && whole.end === 0 && whole.text === 'New.');
}

// ---- load order -------------------------------------------------------------------

{
	const markup = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
	check('index.html loads the diff module before script.js',
		orderedIn(markup, '<script src="app/workbench-diff.js"></script>', '<script src="app/script.js"></script>'));
}

console.log(failures ? `\nFAILED (${failures})` : '\nAll word-level diff checks passed');
process.exit(failures ? 1 : 0);
