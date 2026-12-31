// why-test: logic – the tree's filter, key moves and name rule decide what an auditor can reach
'use strict';

/* Smoke test for the pure half of the element inspector's page tree: which
   roles need a name, the nesting read from depth, the rows that start open,
   the search with its ancestors, the visible order, the keys of the tree
   pattern, the parts of a row, and the status line's numbers. Expected
   values come from the tool's definition.
   Run with: node extension/tests/smoke_inspect_tree.js */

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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const {
	roleNeedsName, roleNamedFromContents, structuralName, inspectTreeListsRow, inspectTreeBuild, inspectTreeStartOpen, inspectTreeFilter, inspectTreeView,
	inspectTreeKey, inspectTreeRowParts, inspectTreeStatus,
} = ScannerHelpers;

// A page in document order: [depth, role, name, states].
const PAGE = [
	[1, 'banner', ''],
	[2, 'link', 'Home'],
	[2, 'navigation', 'Primary'],
	[3, 'link', 'News'],
	[3, 'link', 'Events'],
	[1, 'main', ''],
	[2, 'heading', 'Opening hours', ['level 1']],
	[2, 'table', 'This week'],
	[3, 'row', ''],
	[4, 'cell', 'Monday'],
	[2, 'form', 'Ask a librarian'],
	[3, 'textbox', 'Email address', ['required']],
	[3, 'textbox', ''],
	[3, 'button', 'Send'],
	[1, 'contentinfo', ''],
	[2, 'link', 'Privacy'],
].map(([depth, role, name, states]) => ({ depth, role, name, states: states || [] }));
const tree = inspectTreeBuild(PAGE);
const startOpen = () => inspectTreeStartOpen(tree);
const sorted = set => Array.from(set).sort((a, b) => a - b);

// ---- Which roles need a name ----

['link', 'button', 'textbox', 'checkbox', 'combobox', 'img', 'heading', 'dialog', 'region', 'form', 'iframe']
	.forEach(role => check(`${role} needs a name`, roleNeedsName(role) === true));
['banner', 'main', 'contentinfo', 'navigation', 'table', 'list', 'listitem', 'paragraph', 'row', 'rowgroup', 'cell', '']
	.forEach(role => check(`${role || 'no role'} never needs a name`, roleNeedsName(role) === false));
check('a role is read without regard to case or spaces', roleNeedsName('  Link ') === true);

// ---- Names that come only from labels ----

['table', 'grid', 'treegrid', 'rowgroup', 'row', 'list', 'listitem', ' Table ']
	.forEach(role => check(`${role.trim()} takes no name from what it holds`, roleNamedFromContents(role) === false));
['link', 'button', 'heading', 'cell', 'iframe', 'navigation', '']
	.forEach(role => check(`${role || 'no role'} may take its name from what it holds`, roleNamedFromContents(role) === true));
check('a structural name is the first label source, in order', structuralName({ labelledby: 'By id', ariaLabel: 'Label', native: 'Caption', title: 'Tip' }) === 'By id'
	&& structuralName({ ariaLabel: 'Label', native: 'Caption', title: 'Tip' }) === 'Label'
	&& structuralName({ native: ' Weekly   hours ', title: 'Tip' }) === 'Weekly hours'
	&& structuralName({ title: 'Tip' }) === 'Tip');
check('a structural name with no label source is empty', structuralName({ labelledby: '  ', title: '' }) === '' && structuralName() === '');
check('an unnamed row group has no row', inspectTreeListsRow('rowgroup', '') === false && inspectTreeListsRow('rowgroup', '  ') === false);
check('a named row group, and any other unnamed role, has a row', inspectTreeListsRow('rowgroup', 'Totals') === true && inspectTreeListsRow('row', '') === true && inspectTreeListsRow('iframe', '') === true);

// ---- Nesting ----

check('each row hangs from the nearest row one level up', same(tree.parents, [-1, 0, 0, 2, 2, -1, 5, 5, 7, 8, 5, 10, 10, 10, -1, 14]));
check('a row whose depth jumps down more than one level hangs from the nearest shallower row',
	same(inspectTreeBuild([{ depth: 1 }, { depth: 2 }, { depth: 3 }, { depth: 1 }]).parents, [-1, 0, 1, -1]));

// ---- Which rows start open ----

check('rows that hold others at levels 1 and 2 start open', same(sorted(startOpen()), [0, 2, 5, 7, 10, 14]));
check('a row that holds others at level 3 starts closed', !startOpen().has(8));

// ---- The rows on screen ----

check('closed rows hide what is under them', same(inspectTreeView(tree, startOpen(), null).order, [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]));
const withoutTable = startOpen();
withoutTable.delete(7);
check('closing a row removes its rows from the order', same(inspectTreeView(tree, withoutTable, null).order, [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15]));
check('a row holds others when a row under it is listed', inspectTreeView(tree, startOpen(), null).holds[8] === true && inspectTreeView(tree, startOpen(), null).holds[1] === false);

// ---- Search ----

const field = inspectTreeFilter(PAGE, tree, 'field');
check('a search matches the role in plain words', field.filtering === true && field.matched === 2);
check('a match keeps its ancestors', same(sorted(field.show), [5, 10, 11, 12]));
check('a match opens its ancestors, not itself', same(sorted(field.opened), [5, 10]));
check('a search shows only matches and ancestors, in order', same(inspectTreeView(tree, field.opened, field.show).order, [5, 10, 11, 12]));
check('a search matches the name, ignoring case and runs of spaces', same(sorted(inspectTreeFilter(PAGE, tree, '  ASK   a ').show), [5, 10]));
check('a search finds a name inside a closed row', same(sorted(inspectTreeFilter(PAGE, tree, 'monday').show), [5, 7, 8, 9]));
check('a search with no match keeps nothing', inspectTreeFilter(PAGE, tree, 'zzz').matched === 0 && inspectTreeFilter(PAGE, tree, 'zzz').show.size === 0);
const before = sorted(startOpen());
const open = startOpen();
inspectTreeFilter(PAGE, tree, 'field');
check('searching leaves the open rows as they were', same(sorted(open), before));
check('clearing the search restores the earlier rows', inspectTreeFilter(PAGE, tree, '   ').filtering === false
	&& same(inspectTreeView(tree, open, inspectTreeFilter(PAGE, tree, '').show).order, inspectTreeView(tree, startOpen(), null).order));

// ---- Keys ----

const view = inspectTreeView(tree, startOpen(), null);
const key = (current, name, set) => inspectTreeKey(tree, set ? inspectTreeView(tree, set, null) : view, set || startOpen(), current, name);
check('Down moves to the next visible row', key(0, 'ArrowDown').focus === 1);
check('Down on the last row stays', key(15, 'ArrowDown').focus === 15);
check('Up moves to the previous visible row', key(1, 'ArrowUp').focus === 0);
check('Up on the first row stays', key(0, 'ArrowUp').focus === 0);
check('Down skips the rows under a closed row', key(7, 'ArrowDown', withoutTable).focus === 10);
check('Up skips the rows under a closed row', key(10, 'ArrowUp', withoutTable).focus === 7);
check('Home goes to the first row', key(8, 'Home').focus === 0);
check('End goes to the last visible row', key(8, 'End').focus === 15);
check('Right on a closed row opens it and keeps focus', same(key(8, 'ArrowRight'), { focus: 8, toggle: 'open' }));
check('Right on an open row moves to its first child', same(key(2, 'ArrowRight'), { focus: 3, toggle: null }));
check('Right on a row that holds nothing stays', same(key(1, 'ArrowRight'), { focus: 1, toggle: null }));
check('Left on an open row closes it and keeps focus', same(key(2, 'ArrowLeft'), { focus: 2, toggle: 'close' }));
check('Left on a row that holds nothing moves to its parent', same(key(3, 'ArrowLeft'), { focus: 2, toggle: null }));
check('Left on a closed row moves to its parent', same(key(8, 'ArrowLeft'), { focus: 7, toggle: null }));
check('Left on a closed top-level row stays', same(key(14, 'ArrowLeft', (() => { const set = startOpen(); set.delete(14); return set; })()), { focus: 14, toggle: null }));
check('a row that is not on screen sends focus to the first row', inspectTreeKey(tree, view, startOpen(), 9, 'ArrowDown').focus === 0);

// ---- What a row says ----

const headingParts = inspectTreeRowParts(PAGE[6]);
check('a heading level joins its role and leaves the states', headingParts.name === 'Opening hours' && /\b1$/.test(headingParts.role) && same(headingParts.states, []));
const fieldParts = inspectTreeRowParts(PAGE[11]);
check('a field keeps its name and its states', fieldParts.name === 'Email address' && fieldParts.role !== '' && same(fieldParts.states, ['required']));
check('a row with no name has an empty name', inspectTreeRowParts(PAGE[12]).name === '');
const frameParts = inspectTreeRowParts({ role: 'iframe', name: 'Map of the library', states: [] });
check('a frame keeps its title as its name', frameParts.name === 'Map of the library' && same(frameParts.states, []));
check('a frame is worded apart from the role token the page side gives it', frameParts.role !== '' && frameParts.role !== 'iframe');

// ---- The status line ----

check('a listed page gives its count and the unnamed count', same(inspectTreeStatus({ count: 34, listed: 34, unnamed: 1, filtering: false }), { form: 'listed', count: 34, unnamed: 1 }));
check('one element has its own form', inspectTreeStatus({ count: 1, listed: 1, unnamed: 0, filtering: false }).form === 'listedOne');
check('no elements are plural', inspectTreeStatus({ count: 0, listed: 0, unnamed: 0, filtering: false }).form === 'listed');
check('a capped list gives the full count', same(inspectTreeStatus({ count: 20000, listed: 1500, unnamed: 3, filtering: false }), { form: 'capped', count: 20000, unnamed: 3 }));
check('a search gives the matches out of the rows held', same(inspectTreeStatus({ count: 34, listed: 34, unnamed: 1, shown: 12, filtering: true }), { form: 'matches', shown: 12, count: 34 }));
check('one row held has its own search form', inspectTreeStatus({ count: 1, listed: 1, unnamed: 0, shown: 1, filtering: true }).form === 'matchesOne');
check('a search with no match says so', inspectTreeStatus({ count: 34, listed: 34, unnamed: 1, shown: 0, filtering: true }).form === 'none');

if (failures) {
	console.error(`${failures} failed`);
	process.exit(1);
}
console.log('ALL PASSED');
process.exit(0);
