// why-test: logic – next version for each style and parsing old free-text values
//
// Focused smoke for automatic report versions. Proves: each style's next
// version, including a second date the same day; a value the style cannot
// read starts the style again; a report of unchanged content keeps its
// version, a changed one takes the next; a version typed by hand, or an old
// free-text one, is issued as it stands and the next continues from it; and
// the content key ignores key order, the version's own fields and the
// revision and time every save stamps.
//
// Run: node tests/js/smoke_report_version.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const V = require(path.join(__dirname, '..', '..', 'app', 'workbench-report-version.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const DAY = new Date(2026, 10, 26, 9, 30);

console.log('Report versions');

// [previous, style, expected next]
const NEXT = [
	['', 'date', '2026-11-26'],
	['2026-11-20', 'date', '2026-11-26'],
	['2026-11-26', 'date', '2026-11-26.2'],
	['2026-11-26.2', 'date', '2026-11-26.3'],
	['1.0', 'date', '2026-11-26'],
	['', 'number', '1.0'],
	['1.0', 'number', '1.1'],
	['1.9', 'number', '1.10'],
	['v2', 'number', '2.1'],
	['First issue', 'number', '1.0'],
	['', 'draft', 'Draft 1'],
	['Draft 1', 'draft', 'Draft 2'],
	['draft 9', 'draft', 'Draft 10'],
	['Final', 'draft', 'Final 2'],
	['1.0', 'draft', 'Draft 1'],
	['', 'none', ''],
	['1.0', 'none', ''],
	['', 'no such style', '2026-11-26'],
];
NEXT.forEach(([previous, style, expected]) => {
	const got = V.next(previous, style, DAY);
	check(`after "${previous}" in ${style} comes ${expected}`, got === expected, got);
});

const issueAt = (details, content, style = 'number') => V.issue(details, { style, content, today: DAY });

{
	const fresh = issueAt({}, 'a');
	check('a first report takes the style\'s first version and records it',
		fresh.changed && fresh.version === '1.0' && fresh.log.length === 1 && fresh.log[0].content === 'a' && fresh.log[0].issued === '2026-11-26');
	const issued = { 'report-version': '1.0', reportVersions: fresh.log };
	const again = issueAt(issued, 'a');
	check('a report of unchanged content keeps its version', !again.changed && again.version === '1.0');
	const changed = issueAt(issued, 'b');
	check('a report of changed content takes the next version', changed.changed && changed.version === '1.1' && changed.log.length === 2);
	const typed = issueAt({ 'report-version': '2.0', reportVersions: fresh.log }, 'a');
	check('a version typed by hand is issued as it stands, changed content or not', typed.changed && typed.version === '2.0');
	const after = issueAt({ 'report-version': '2.0', reportVersions: typed.log }, 'c');
	check('and the next report continues from it', after.version === '2.1');
	const cleared = issueAt({ 'report-version': '', reportVersions: typed.log }, 'c');
	check('an emptied version continues from the last one issued', cleared.version === '2.1');
	const omitted = V.issue({}, { style: 'none', content: 'a', today: DAY });
	check('none style omits automatic report versions', !omitted.changed && omitted.version === '');
}

{
	const old = issueAt({ 'report-version': 'Issue 3 for review' }, 'a');
	check('an old free-text version is issued as it stands', old.changed && old.version === 'Issue 3 for review');
	const next = issueAt({ 'report-version': old.version, reportVersions: old.log }, 'b');
	check('and one the style cannot read is followed by the style\'s first', next.version === '1.0');
	const readable = issueAt({ 'report-version': '1.4' }, 'a');
	const followed = issueAt({ 'report-version': readable.version, reportVersions: readable.log }, 'b');
	check('one the style can read is followed by its next', followed.version === '1.5');
}

// Every version a run of reports takes: each step is the content's key, the
// day, and Draft or Final where one was chosen.
const formatOf = (...parts) => ({ version: 1, parts: parts.map(part => (typeof part === 'string' ? { type: part } : { type: part[0], format: part[1] })) });
function run(options, steps, details = {}) {
	return steps.map(([content, today, final]) => {
		const issued = V.issue(details, { ...options, content, today, final });
		details['report-version'] = issued.version;
		details.reportVersions = issued.log;
		return issued.version;
	}).join(' | ');
}
const NEXT_DAY = new Date(2026, 10, 27);
const checkRun = (label, options, steps, expected, details) => {
	const got = run(options, steps, details);
	check(label, got === expected, got);
};

{
	const three = [['a', DAY], ['b', DAY], ['b', NEXT_DAY], ['c', NEXT_DAY]];
	const old = {
		none: ' |  |  | ',
		date: '2026-11-26 | 2026-11-26.2 | 2026-11-26.2 | 2026-11-27',
		number: '1.0 | 1.1 | 1.1 | 1.2',
		draft: 'Draft 1 | Draft 2 | Draft 2 | Draft 3',
	};
	Object.entries(old).forEach(([style, expected]) => {
		checkRun(`the ${style} style numbers a run of reports as it always has`, { style }, three, expected);
		const stored = V.toStored(V.formatFromStyle(style));
		check(`and is stored as the ${style} style alone`, stored.style === style && stored.format === null);
	});
}

checkRun('parts print in the order given',
	{ format: formatOf(['date', 'long'], 'status') }, [['a', DAY], ['b', DAY]], '26 November 2026, Draft 1 | 26 November 2026, Draft 2');
[['long', '26 November 2026'], ['short', '26 Nov 2026'], ['slash', '26/11/2026'], ['iso', '2026-11-26'], ['month', 'November 2026']].forEach(([format, expected]) => {
	checkRun(`the ${format} date format`, { format: formatOf(['date', format]) }, [['a', DAY]], expected);
});
checkRun('whole numbers count up by one', { format: formatOf(['number', 'whole']) }, [['a', DAY], ['b', DAY]], '1 | 2');
checkRun('Draft beside the number has no count of its own',
	{ format: formatOf('status', ['number', 'decimal'], ['date', 'short']) }, [['a', DAY], ['b', DAY]], 'Draft 1.0, 26 Nov 2026 | Draft 1.1, 26 Nov 2026');
checkRun('a second changed report of one date is counted, and the next day starts again',
	{ format: formatOf(['date', 'long']) }, [['a', DAY], ['b', DAY], ['c', NEXT_DAY]], '26 November 2026 | 26 November 2026 (2) | 27 November 2026');
checkRun('a month alone counts every report of that month',
	{ format: formatOf(['date', 'month']) }, [['a', DAY], ['b', NEXT_DAY]], 'November 2026 | November 2026 (2)');
checkRun('Final needs no other change, a change after it is Final 2, and Draft carries on its own count',
	{ style: 'draft' }, [['a', DAY], ['a', DAY, true], ['a', DAY], ['b', DAY], ['c', DAY, false]], 'Draft 1 | Final | Final | Final 2 | Draft 2');
checkRun('Final keeps the number of the draft it settles',
	{ format: formatOf('status', ['number', 'decimal']) }, [['a', DAY], ['b', DAY], ['b', DAY, true], ['c', DAY]], 'Draft 1.0 | Draft 1.1 | Final 1.1 | Final 1.2');
checkRun('an entry recorded without its parts is read from its text',
	{ format: formatOf(['number', 'decimal'], ['date', 'long']) }, [['b', DAY]], '1.5, 26 November 2026',
	{ 'report-version': '1.4', reportVersions: [{ version: '1.4', content: 'a', issued: '2026-11-20' }] });
checkRun('a version typed by hand wins over the parts and Final, and the next continues from it',
	{ format: formatOf('status', ['date', 'long']) }, [['a', DAY, true], ['b', DAY]], 'Draft 7, 26 November 2026 | Draft 8, 26 November 2026',
	{ 'report-version': 'Draft 7, 26 November 2026' });

// A saved audit read back, as a reload, another audit or an audit file does.
{
	const Schema = require(path.join(__dirname, '..', '..', 'app', 'workbench-audit-schema.js'));
	const reopened = details => Schema.read(JSON.parse(JSON.stringify(Schema.create({ projectDetails: details, checklist: {}, samplePages: [], findings: [] })))).auditData.projectDetails;
	const FORMATS = [
		['the date style', V.formatFromStyle('date')], ['the number style', V.formatFromStyle('number')], ['the draft style', V.formatFromStyle('draft')],
		['a long date', formatOf(['date', 'long'])], ['a month', formatOf(['date', 'month'])], ['a slash date', formatOf(['date', 'slash'])],
		['Draft and a date', formatOf('status', ['date', 'long'])], ['a whole number', formatOf(['number', 'whole'])],
	];
	FORMATS.forEach(([name, format]) => {
		const issue = (details, content, final) => {
			const issued = V.issue(details, { format, content, today: DAY, final });
			return { ...details, 'report-version': issued.version, reportVersions: issued.log };
		};
		const second = issue(issue({}, 'a'), 'b');
		const kept = reopened(second);
		check(`${name}: the record of issued versions survives being saved and opened`,
			JSON.stringify(kept.reportVersions) === JSON.stringify(second.reportVersions), JSON.stringify(kept.reportVersions));
		check(`${name}: an unchanged report keeps its version after a reload`, issue(kept, 'b')['report-version'] === second['report-version']);
		check(`${name}: a changed one takes the version it takes without a reload`,
			issue(kept, 'c')['report-version'] === issue(second, 'c')['report-version']);

		const lost = { ...second };
		delete lost.reportVersions;
		const third = issue(reopened(lost), 'c');
		const fourth = issue(reopened(third), 'd');
		const used = [second, third, fourth].map(details => details['report-version']);
		check(`${name}: a version whose record is missing is never printed again`, new Set(used).size === 3, used.join(' | '));
	});
	['2026-31-12', '2026-13-01'].forEach(version => {
		const format = formatOf(['date', 'short']);
		check(`${version} is not a date, and the next report starts from today's`,
			V.issue(reopened({ 'report-version': version }), { format, content: 'a', today: DAY }).version === '26 Nov 2026');
		check(`nor is ${version} in a record's parts`,
			V.issue(reopened({ 'report-version': 'x', reportVersions: [{ version: 'x', content: 'a', issued: '2026-11-20', parts: { date: version, count: 1 } }] }),
				{ format, content: 'b', today: DAY }).version === '26 Nov 2026');
	});
	const typed = reopened({ 'report-version': '7.0', reportVersions: [] });
	check('a version typed and not used yet is printed as it stands after a reload', issueAt(typed, 'a').version === '7.0');
	const damaged = reopened({ 'report-version': '1.4', reportVersions: [null, 'x', { version: { a: 1 } }, { content: 'a' }] });
	check('a damaged record counts as a missing one', issueAt(damaged, 'a').version === '1.5', JSON.stringify(damaged));
	check('an audit with no version gets no record', !('reportVersions' in reopened({ 'project-title': 'x' })));
}

{
	const format = formatOf('status', ['date', 'slash']);
	const stored = V.toStored(format);
	const back = (style, text) => JSON.stringify(V.fromStored(style, text));
	check('a stored format reads back', back(stored.style, stored.format) === JSON.stringify(format) && back(null, stored.format) === JSON.stringify(format));
	check('a style chosen after it wins', back('number', stored.format) === JSON.stringify(V.formatFromStyle('number')));
	check('a stored format that is not one falls back to the style',
		['{', '{"version":2,"parts":[]}', '{"version":1,"parts":[{"type":"date","format":"us"}]}', '{"version":1,"parts":[{"type":"status"},{"type":"status"}]}']
			.every(text => back('draft', text) === JSON.stringify(V.formatFromStyle('draft'))));
}

check('the content key ignores key order',
	V.contentKey({ a: 1, projectDetails: { x: 'y', z: [1, 2] } }) === V.contentKey({ projectDetails: { z: [1, 2], x: 'y' }, a: 1 }));
check('the content key ignores the version, its record and the save that records them',
	V.contentKey({ revision: 2, updatedAt: '2026-11-26T09:00:00Z', projectDetails: { x: 'y' } })
		=== V.contentKey({ revision: 3, updatedAt: '2026-11-26T09:00:01Z', projectDetails: { x: 'y', 'report-version': '1.2', reportVersions: [{ version: '1.2' }] } }));
check('the content key changes with the content',
	V.contentKey({ projectDetails: { x: 'y' } }) !== V.contentKey({ projectDetails: { x: 'z' } }));

console.log(failures ? `\nFAILED (${failures})` : '\nAll report version checks passed');
process.exit(failures ? 1 : 0);
