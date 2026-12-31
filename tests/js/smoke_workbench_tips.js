// why-test: logic – the tip picker's rotation, skips and session memory decide which tip shows, or none.
//
// Proves: tips come round in order after the last one shown, wrapping at the
// end; a tip already shown this session never comes back; a tip whose
// feature is missing or already in use is skipped; editor tips never show on
// the page and page tips never in the editor; and Show tips follows the
// Barebones preset only until the person sets it.
//
// Run: node tests/js/smoke_workbench_tips.js
'use strict';

const WorkbenchTips = require('../../app/workbench-tips.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const tips = [
	{ id: 'a', place: 'page' },
	{ id: 'b', place: 'editor' },
	{ id: 'c', place: 'page' },
	{ id: 'd', place: 'page' },
];
const next = options => WorkbenchTips.nextTip(Object.assign({ tips }, options));

console.log('Rotation');
check(next({}) === 'a', 'with nothing shown before, the first page tip comes first');
check(next({ last: 'a' }) === 'c', 'the next page tip follows the last one shown, past an editor tip');
check(next({ last: 'd' }) === 'a', 'the order wraps round after the last tip');
check(next({ last: 'gone' }) === 'a', 'a last tip no longer in the table starts from the top');

console.log('Session memory and skips');
check(next({ last: 'a', seen: ['a', 'c'] }) === 'd', 'a tip shown this session is passed over');
check(next({ seen: ['a', 'c', 'd'] }) === null, 'once every page tip has shown, none is left');
check(next({ last: 'a', offered: id => id !== 'c' }) === 'd', 'a tip whose feature is missing or in use is skipped');
check(next({ offered: () => false }) === null, 'with nothing offered, no tip shows');

console.log('Places');
check(next({ place: 'editor' }) === 'b', 'the editor offers its own tip');
check(next({ place: 'editor', seen: ['b'] }) === null, 'the editor never falls back to a page tip');
const pageRun = [];
let last = null;
// Bounded, so a picker that forgets the session fails here rather than spinning.
for (let id = next({}); id && pageRun.length <= tips.length; id = next({ last, seen: pageRun })) { pageRun.push(id); last = id; }
check(JSON.stringify(pageRun) === JSON.stringify(['a', 'c', 'd']), 'a whole session on the page never reaches the editor tip and never repeats', pageRun.join(','));

const ids = WorkbenchTips.TIPS.map(tip => tip.id);

console.log('Preference');
const read = WorkbenchTips.readPreference;
check(WorkbenchTips.tipsShown(read(null), 'balanced') === true, 'tips are on by default');
check(WorkbenchTips.tipsShown(read(null), 'barebones') === false, 'Barebones leaves tips off until they are set');
check(WorkbenchTips.tipsShown(read('{"show":true}'), 'barebones') === true, 'Show tips turned on holds under Barebones');
check(WorkbenchTips.tipsShown(read('{"show":false}'), 'full') === false, 'Show tips turned off holds under every preset');
check(JSON.stringify(read('not json')) === '{}' && JSON.stringify(read('{"show":"yes","last":"nope"}')) === '{}', 'an unreadable or unknown stored value reads as nothing set');
check(read(JSON.stringify({ last: ids[2] })).last === ids[2], 'the last tip shown is kept when it is a real tip');

if (failures) {
	console.error(`\n${failures} failure(s)`);
	process.exit(1);
}
console.log('\nAll checks passed');
process.exit(0);
