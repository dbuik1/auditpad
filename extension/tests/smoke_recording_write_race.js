// why-test: bug – two writes of the recorded-pages list that overlap lose one
// of them, so a page's scan facts vanish and it stays "scanning".
//
// The worker updates the stored recording from several places: a newly visited
// page joins the list, a background scan writes its counts, and the panel
// starts, stops or clears the recording. Each read the whole list, awaited
// other work and wrote the whole list back, so a write landing in between was
// replaced. Every change now goes through ScannerSamplePlan.updateStoredRecording
// under one keyed lock, and the panel's start, stop and clear are
// ScannerSamplePlan.recordingAfter transitions the worker applies.
//
// Run: node extension/tests/smoke_recording_write_race.js
'use strict';

const plan = require('../shared/sample-plan.js');
const ScannerHelpers = require('../shared/helpers.js');

let failures = 0;
function check(message, condition) {
	if (condition) console.log(`  OK ${message}`);
	else { console.error(`  FAIL ${message}`); failures += 1; }
}

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// Like extension storage: a read takes the value when asked and answers later.
function delayedStore(initial) {
	const backing = clone(initial);
	return {
		backing,
		get: key => {
			const out = key in backing ? { [key]: clone(backing[key]) } : {};
			return new Promise(resolve => setTimeout(() => resolve(out), 15));
		},
		set: obj => { Object.keys(obj).forEach(k => { backing[k] = clone(obj[k]); }); return Promise.resolve(); },
		remove: key => { delete backing[key]; return Promise.resolve(); },
	};
}

const A = 'https://example.test/a';
const B = 'https://example.test/b';

(async () => {
	check('updateStoredRecording is shared by the worker and the panel', typeof plan.updateStoredRecording === 'function');
	check('recordingAfter gives the start, stop and clear transitions', typeof plan.recordingAfter === 'function');
	if (failures) process.exit(1);

	const store = delayedStore({ recording: { active: true, candidates: [{ url: A, scanStartedAt: 1, scanOwner: 'run' }] } });
	const target = { store, key: 'recording' };
	const withLock = ScannerHelpers.createKeyedLock();

	// Page A's scan finishes while page B joins the list.
	const patchA = plan.updateStoredRecording(withLock, target, recording => Object.assign({}, recording, {
		candidates: recording.candidates.map(c => (c.url === A ? Object.assign({}, c, { scanned: true, violationCount: 3 }) : c)),
	}));
	const addB = plan.updateStoredRecording(withLock, target, recording => Object.assign({}, recording, {
		candidates: plan.addRecordingCandidate(recording.candidates, { url: B, name: 'B' }, []),
	}));
	await Promise.all([patchA, addB]);
	const after = store.backing.recording.candidates;
	const a = after.find(c => c.url === A);
	check('page A keeps its scan facts when page B joins at the same moment', !!a && a.scanned === true && a.violationCount === 3);
	check('page B joins the list', after.some(c => c.url === B));

	// A change that returns undefined writes nothing.
	const untouched = await plan.updateStoredRecording(withLock, target, () => undefined);
	check('a change with nothing to do leaves the stored list alone', untouched.candidates.length === 2);

	// The panel's stop lands between a scan's read and its write.
	const slow = plan.updateStoredRecording(withLock, target, async recording => {
		await new Promise(resolve => setTimeout(resolve, 30));
		return Object.assign({}, recording, { candidates: recording.candidates.map(c => (c.url === B ? Object.assign({}, c, { scanned: true }) : c)) });
	});
	const stop = plan.updateStoredRecording(withLock, target, recording => plan.recordingAfter('stop', recording));
	await Promise.all([slow, stop]);
	check('a stop is not undone by a scan that finished around it', store.backing.recording.active === false);
	check('the scan that finished around the stop keeps its facts', store.backing.recording.candidates.find(c => c.url === B).scanned === true);

	check('start begins an empty, active list', JSON.stringify(plan.recordingAfter('start', null)) === JSON.stringify({ active: true, candidates: [] }));
	check('stop with nothing stored writes nothing', plan.recordingAfter('stop', null) === undefined);
	await plan.updateStoredRecording(withLock, target, recording => plan.recordingAfter('clear', recording));
	check('clear removes the stored list', !('recording' in store.backing));
	check('an unknown change writes nothing', plan.recordingAfter('rewind', { active: true, candidates: [] }) === undefined);

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('recording write race smoke passed');
})();
