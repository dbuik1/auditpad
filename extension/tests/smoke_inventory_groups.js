'use strict';

/* why-test: logic – rows of links, images and form fields sort into flag groups by fixed precedence, and the cap reports the true total

   Smoke test for ScannerHelpers.groupInventory. Expected groups, order and
   counts come from the feature's definition: a row sits under the first flag
   that applies, in the order each kind lists them, and rows with no flag are
   the rest. Rows are plain objects; addresses use reserved domains only.
   Run with: node extension/tests/smoke_inventory_groups.js */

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

const ids = rows => rows.map(row => row.id);
const groupFlags = grouped => grouped.groups.map(group => group.flag);
const groupOf = (grouped, flag) => grouped.groups.find(group => group.flag === flag);

function link(id, name, destination, newWindow) {
	return { id, selector: `#${id}`, name, destination, newWindow: !!newWindow };
}

// ---- Links ----
{
	const rows = [
		link('a1', 'Read more', '/news/summer'),
		link('a2', '  read   MORE ', '/news/winter'),
		link('a3', 'Read more', 'www.example.org/news/spring'),
		link('b1', 'Contact', '/contact'),
		link('b2', 'Contact', '/contact'),
		link('c1', '', '/search'),
		link('d1', 'Join the library', '/join', true),
		link('e1', 'Home', '/'),
		link('f1', 'Opens twice', '/a', true),
		link('f2', 'opens twice', '/b', true),
	];
	const grouped = ScannerHelpers.groupInventory('links', rows, rows.length);
	check('links: groups come in flag order, no name first', groupFlags(grouped).join() === 'noName,sameName,sameName,newWindow');
	check('links: the empty name is the no-name group', ids(groupOf(grouped, 'noName').rows).join() === 'c1');
	const sameNames = grouped.groups.filter(group => group.flag === 'sameName');
	check('links: names match after trimming, collapsing whitespace and ignoring case', ids(sameNames[0].rows).join() === 'a1,a2,a3');
	check('links: the count is the number of distinct destinations', sameNames[0].count === 3 && sameNames[1].count === 2);
	check('links: one group per shared name', ids(sameNames[1].rows).join() === 'f1,f2');
	check('links: unflagged rows are the rest, in document order', ids(grouped.rest).join() === 'b1,b2,e1');
	check('links: the same name pointing at one destination twice is not flagged', !grouped.groups.some(group => ids(group.rows).includes('b1')));
	check('links: a new-window link with a unique name is flagged', ids(groupOf(grouped, 'newWindow').rows).join() === 'd1');
	check('links: flagged and rest add up', grouped.flaggedCount === 7 && grouped.rest.length === 3 && grouped.flaggedCount + grouped.rest.length === rows.length);
}

// A row with several flags appears once, under the first that applies.
{
	const rows = [link('x1', '', '/one', true), link('x2', '', '/two', true)];
	const grouped = ScannerHelpers.groupInventory('links', rows, 2);
	check('links: unnamed links are never a same-name group', groupFlags(grouped).join() === 'noName');
	check('links: an unnamed new-window link is only in the no-name group', ids(grouped.groups[0].rows).join() === 'x1,x2' && grouped.rest.length === 0);
}

// ---- Images ----
{
	const rows = [
		{ id: 'i1', name: '', decorative: false },
		{ id: 'i2', name: '', decorative: true },
		{ id: 'i3', name: 'Cover of the annual report', decorative: false },
		{ id: 'i4', name: 'Logo', decorative: true },
	];
	const grouped = ScannerHelpers.groupInventory('images', rows, rows.length);
	check('images: no text alternative, then marked decorative', groupFlags(grouped).join() === 'noAlt,decorative');
	check('images: no name and not decorative is the first group', ids(groupOf(grouped, 'noAlt').rows).join() === 'i1');
	check('images: decorative rows are grouped even when they carry a name', ids(groupOf(grouped, 'decorative').rows).join() === 'i2,i4');
	check('images: an image with a text alternative is the rest', ids(grouped.rest).join() === 'i3');
}

// ---- Form fields ----
{
	const rows = [
		{ id: 'f1', name: 'Email address', placeholderOnly: false },
		{ id: 'f2', name: 'Postcode', placeholderOnly: true },
		{ id: 'f3', name: '', placeholderOnly: false },
		{ id: 'f4', name: '', placeholderOnly: true },
	];
	const grouped = ScannerHelpers.groupInventory('fields', rows, rows.length);
	check('fields: no label, then placeholder only', groupFlags(grouped).join() === 'noLabel,placeholderOnly');
	check('fields: an empty name takes precedence over placeholder only', ids(groupOf(grouped, 'noLabel').rows).join() === 'f3,f4');
	check('fields: placeholder only holds the rest of its rows', ids(groupOf(grouped, 'placeholderOnly').rows).join() === 'f2');
	check('fields: a labelled field is the rest', ids(grouped.rest).join() === 'f1');
}

// ---- Nothing flagged, nothing at all ----
{
	const rows = [link('n1', 'Home', '/'), link('n2', 'About', '/about')];
	const grouped = ScannerHelpers.groupInventory('links', rows, 2);
	check('nothing flagged: no groups, every row in the rest', grouped.groups.length === 0 && ids(grouped.rest).join() === 'n1,n2' && grouped.flaggedCount === 0);
	const none = ScannerHelpers.groupInventory('images', [], 0);
	check('nothing at all: no rows, no groups, not truncated', none.shown === 0 && none.total === 0 && none.groups.length === 0 && none.rest.length === 0 && none.truncated === false);
}

// ---- The cap ----
{
	const exact = Array.from({ length: 300 }, (_, index) => link(`k${index}`, `Link ${index}`, `/p/${index}`));
	const atCap = ScannerHelpers.groupInventory('links', exact, 300);
	check('300 rows are all shown and not truncated', atCap.shown === 300 && atCap.total === 300 && atCap.truncated === false);
	const cut = ScannerHelpers.groupInventory('links', exact, 412);
	check('a collection cut at 300 reports the true total', cut.shown === 300 && cut.total === 412 && cut.truncated === true);
	const over = ScannerHelpers.groupInventory('links', exact.concat([link('k300', 'Extra', '/extra')]), 301);
	check('rows past the cap are not shown and still count in the total', over.shown === 300 && over.total === 301 && over.truncated === true && !ids(over.rest).includes('k300'));
}

let unknownRejected = false;
try { ScannerHelpers.groupInventory('headings', [], 0); } catch (err) { unknownRejected = true; }
check('an unknown kind is refused', unknownRejected);

if (failures) {
	console.error(`\n${failures} inventory grouping check(s) failed.`);
	process.exit(1);
}
console.log('\nAll inventory grouping checks passed.');
process.exit(0);
