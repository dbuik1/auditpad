/* Focused smoke for the session's two writers.

   The worker records scan results and the panel records what the auditor
   types, both into one stored object. This smoke drives the interleaving the
   two surfaces actually produce — a write from one writer landing between the
   other's read and its write-back — and proves neither change is lost. It
   also holds the boundary: both writers go through shared/session-merge.js,
   so a raw whole-object write to the session key cannot come back.
   Run: node extension/tests/smoke_session_merge.js */
'use strict';

const fs = require('fs');
const path = require('path');

const EXTENSION = path.join(__dirname, '..');
const ScannerSessionMerge = require(path.join(EXTENSION, 'shared', 'session-merge.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

// ---- The interleaving -----------------------------------------------------
// One store, two writers. Each writer reads, takes its snapshot, mutates its
// own copy, then writes through the merge — the second one writing after the
// first has already landed.

function makeStore(initial) {
	let value = JSON.parse(JSON.stringify(initial));
	return {
		read() {
			const copy = JSON.parse(JSON.stringify(value));
			return { copy, baseline: ScannerSessionMerge.snapshot(copy) };
		},
		write(session, baseline) {
			const merged = ScannerSessionMerge.mergeSession(baseline, session, value);
			value = JSON.parse(JSON.stringify(merged));
		},
		get() { return value; },
	};
}

const START = {
	rev: 'start',
	findings: [],
	samplePlan: [{ id: 'p1', url: 'https://example.test/' }],
	guided: { planIndex: 0, answers: { q1: { answer: 'no' } } },
};

// The panel opens a note while a scan is running; the scan finishes first.
let store = makeStore(START);
const panel = store.read();
const worker = store.read();
worker.copy.findings = [{ id: 'f1' }];
store.write(worker.copy, worker.baseline);
panel.copy.guided.answers.q1.note = 'Logo contrast looks weak';
store.write(panel.copy, panel.baseline);
check(store.get().findings.length === 1, 'a scan result written mid-edit survives the panel write that follows');
check(store.get().guided.answers.q1.note === 'Logo contrast looks weak', 'the note typed during the scan survives too');

// The other order: the panel saves first and the worker writes back after.
store = makeStore(START);
const panel2 = store.read();
const worker2 = store.read();
panel2.copy.guided.answers.q1.note = 'Typed first';
store.write(panel2.copy, panel2.baseline);
worker2.copy.findings = [{ id: 'f2' }];
store.write(worker2.copy, worker2.baseline);
check(store.get().findings.length === 1 && store.get().guided.answers.q1.note === 'Typed first',
	'a note saved mid-scan survives the worker write-back that follows');

// Two answers to different questions, in flight at the same time.
store = makeStore(START);
const a = store.read();
const b = store.read();
a.copy.guided.answers.q2 = { answer: 'yes' };
b.copy.guided.answers.q3 = { answer: 'na' };
store.write(a.copy, a.baseline);
store.write(b.copy, b.baseline);
check(store.get().guided.answers.q2 && store.get().guided.answers.q3,
	'two answers given at once are both kept');

// A writer that did change a field still wins it: the merge preserves, it
// never resurrects.
store = makeStore(START);
const c = store.read();
const d = store.read();
c.copy.guided.planIndex = 4;
store.write(c.copy, c.baseline);
d.copy.guided.answers.q1 = { answer: 'yes' };
store.write(d.copy, d.baseline);
check(store.get().guided.planIndex === 4 && store.get().guided.answers.q1.answer === 'yes',
	'an untouched field keeps the other writer\'s value while each writer keeps its own');

// A deletion the writer made is a change, so it is not undone by the merge.
store = makeStore(START);
const e = store.read();
delete e.copy.guided.answers.q1;
store.write(e.copy, e.baseline);
check(!store.get().guided.answers.q1, 'an answer the writer removed stays removed');

// A long note that happens to start with "data:" is compared in full: an
// edit in its first words, with the length unchanged, is still the panel's
// change and survives a scan written in between.
const LONG_NOTE = `data: ${'the form error is announced late. '.repeat(40)}`;
store = makeStore(Object.assign({}, START, { guided: { planIndex: 0, answers: { q1: { answer: 'no', note: LONG_NOTE } } } }));
const f = store.read();
const g = store.read();
g.copy.findings = [{ id: 'f3' }];
store.write(g.copy, g.baseline);
const editedNote = LONG_NOTE.replace('the form error', 'the FORM ERROR');
f.copy.guided.answers.q1.note = editedNote;
store.write(f.copy, f.baseline);
check(store.get().guided.answers.q1.note === editedNote && store.get().findings.length === 1,
	'an edit to a long note starting with "data:" survives a scan written mid-edit');

// Concurrent edits/additions/deletions to different findings merge by finding id.
{
	const SEED = Object.assign({}, START, {
		findings: [{ id: 'f1', recommendation: 'Original recommendation' }],
	});
	store = makeStore(SEED);
	const panelA = store.read();
	const workerA = store.read();
	panelA.copy.findings[0].recommendation = 'Updated recommendation';
	workerA.copy.findings.push({ id: 'f2', recommendation: 'Worker finding' });
	store.write(panelA.copy, panelA.baseline);
	store.write(workerA.copy, workerA.baseline);
	const mergedA = store.get().findings;
	check(mergedA.length === 2
		&& mergedA.some(item => item.id === 'f1' && item.recommendation === 'Updated recommendation')
		&& mergedA.some(item => item.id === 'f2' && item.recommendation === 'Worker finding'),
	'concurrent edit to one finding and addition of another both survive');
}
{
	const SEED = Object.assign({}, START, {
		findings: [{ id: 'f1', resolution: null }, { id: 'f2', screenshot: '' }],
	});
	store = makeStore(SEED);
	const panelB = store.read();
	const workerB = store.read();
	panelB.copy.findings[0].resolution = { outcome: 'no-issue' };
	workerB.copy.findings[1].screenshot = 'data:image/png;base64,SHOT';
	store.write(workerB.copy, workerB.baseline);
	store.write(panelB.copy, panelB.baseline);
	const mergedB = store.get().findings;
	check(mergedB.length === 2
		&& mergedB.find(item => item.id === 'f1').resolution.outcome === 'no-issue'
		&& mergedB.find(item => item.id === 'f2').screenshot === 'data:image/png;base64,SHOT',
	'concurrent edits to two existing findings both survive');
}
{
	const SEED = Object.assign({}, START, {
		findings: [{ id: 'f1', description: 'First' }],
	});
	store = makeStore(SEED);
	const panelC = store.read();
	const workerC = store.read();
	panelC.copy.findings = [];
	workerC.copy.findings.push({ id: 'f2', description: 'Added concurrently' });
	store.write(workerC.copy, workerC.baseline);
	store.write(panelC.copy, panelC.baseline);
	const mergedC = store.get().findings;
	check(mergedC.length === 1 && mergedC[0].id === 'f2',
		'deleting one finding concurrently with adding another keeps the delete and the addition');
}

// ---- Page states ----------------------------------------------------------
// Both writers can change one page's scanned states in the same moment. The
// merge keeps every state either of them recorded, matched by id, and by
// label only where a record has no id.

const PAGE = 'https://shop.example.test/basket';
const OTHER_PAGE = 'https://shop.example.test/help';
const pageWith = (states, extra) => Object.assign({ url: PAGE, title: 'Basket', states }, extra || {});
{
	store = makeStore(Object.assign({}, START, { pages: { [PAGE]: pageWith([]) } }));
	const first = store.read();
	const second = store.read();
	first.copy.pages[PAGE].states.push({ id: 'dialog|voucher|a', label: 'Voucher dialog', openWith: [] });
	first.copy.findings.push({ id: 'fa', pageUrl: PAGE, stateId: 'dialog|voucher|a', stateLabel: 'Voucher dialog' });
	second.copy.pages[PAGE].states.push({ id: 'dialog|voucher|b', label: 'Voucher dialog', openWith: ['dialog|voucher|a'] });
	second.copy.findings.push({ id: 'fb', pageUrl: PAGE, stateId: 'dialog|voucher|b', stateLabel: 'Voucher dialog' });
	// Review items and manual-check pointers are built from needs-review
	// findings at export, so the finding's stamp is theirs.
	second.copy.findings.push({ id: 'rb', status: 'needsReview', pageUrl: PAGE, stateId: 'dialog|voucher|b', stateLabel: 'Voucher dialog' });
	second.copy.findings.push({ id: 'fo', pageUrl: OTHER_PAGE, stateId: 'dialog|voucher|b', stateLabel: 'Voucher dialog' });
	store.write(first.copy, first.baseline);
	store.write(second.copy, second.baseline);
	const merged = store.get();
	const states = merged.pages[PAGE].states;
	const a = states.find(state => state.id === 'dialog|voucher|a');
	const b = states.find(state => state.id === 'dialog|voucher|b');
	check(states.length === 2 && !!a && !!b, 'two states scanned at once under one label with different ids both survive');
	check(a && a.label === 'Voucher dialog' && b && b.label === 'Voucher dialog (2)',
		'the state written second takes a counter on its label');
	const fb = merged.findings.find(item => item.id === 'fb');
	const fa = merged.findings.find(item => item.id === 'fa');
	check(fa && fa.stateLabel === 'Voucher dialog' && fb && fb.stateLabel === 'Voucher dialog (2)' && fb.stateId === 'dialog|voucher|b',
		'the renamed state\'s findings carry its new label');
	check(merged.findings.find(item => item.id === 'rb').stateLabel === 'Voucher dialog (2)',
		'the renamed state\'s needs-review results, the source of its review items and pointers, carry its new label');
	check(merged.findings.find(item => item.id === 'fo').stateLabel === 'Voucher dialog',
		'a finding on another page keeps its label');
	check(b && b.openWith[0] === 'dialog|voucher|a', 'a state\'s reference to the other state still names a state that exists');
}
{
	store = makeStore(Object.assign({}, START, { pages: { [PAGE]: pageWith([]) } }));
	const first = store.read();
	const second = store.read();
	first.copy.pages[PAGE].states.push({ id: 'menu|account', label: 'Account menu', violationCount: 1 });
	second.copy.pages[PAGE].states.push({ id: 'menu|account', label: 'Account menu', violationCount: 3 });
	store.write(first.copy, first.baseline);
	store.write(second.copy, second.baseline);
	const states = store.get().pages[PAGE].states;
	check(states.length === 1 && states[0].label === 'Account menu' && states[0].violationCount === 3,
		'one state recorded by both writers under one id stays one record, the later write winning');
}
{
	store = makeStore(Object.assign({}, START, { pages: { [PAGE]: pageWith([]) } }));
	const first = store.read();
	const second = store.read();
	first.copy.pages[PAGE].states.push({ label: 'Delivery options' });
	second.copy.pages[PAGE].states.push({ id: 'disclosure|delivery', label: 'Delivery  options' });
	store.write(first.copy, first.baseline);
	store.write(second.copy, second.baseline);
	const states = store.get().pages[PAGE].states;
	check(states.length === 1 && states[0].id === 'disclosure|delivery',
		'a record with no id matches a record of the same label');
}
{
	store = makeStore(Object.assign({}, START, { pages: {
		[PAGE]: pageWith([{ id: 'tab|reviews', label: 'Reviews tab selected' }]),
		[OTHER_PAGE]: { url: OTHER_PAGE, title: 'Help' },
	} }));
	const worker = store.read();
	const panel = store.read();
	worker.copy.pages[PAGE].states.push({ id: 'dialog|size', label: 'Size guide dialog' });
	panel.copy.pages[PAGE].states = [];
	delete panel.copy.pages[OTHER_PAGE];
	store.write(worker.copy, worker.baseline);
	store.write(panel.copy, panel.baseline);
	const pages = store.get().pages;
	check(!pages[OTHER_PAGE], 'a page removed by one writer stays removed');
	check(pages[PAGE] && pages[PAGE].states.length === 1 && pages[PAGE].states[0].id === 'dialog|size',
		'a state removed by one writer stays removed while the other writer\'s new state is kept');
}

// ---- The boundary ---------------------------------------------------------

const panelSource = fs.readFileSync(path.join(EXTENSION, 'sidepanel', 'sidepanel.js'), 'utf8');
// A guided field the other writer removed stays removed in the object that is
// written, not only in the merge result.
{
	const base = { guided: { answers: {}, sweepNote: 'x', stageIndex: 0 }, findings: [] };
	const baseline = ScannerSessionMerge.snapshot(base);
	const mine = JSON.parse(JSON.stringify(base));
	mine.findings.push({ id: 'f1' });
	const stored = JSON.parse(JSON.stringify(base));
	delete stored.guided.sweepNote;
	ScannerSessionMerge.applyMerged(mine, ScannerSessionMerge.mergeSession(baseline, mine, stored));
	check(!('sweepNote' in mine.guided) && mine.findings.length === 1 && mine.guided.stageIndex === 0,
		'a guided field the other writer removed is not written back');
}

{
	const base = { problemDraft: { id: 'draft-1', note: '', image: 'full page' } };
	const baseline = ScannerSessionMerge.snapshot(base);
	const edited = { problemDraft: { ...base.problemDraft, note: 'The menu closes', wcag: '2.1.1' } };
	const retaken = { problemDraft: { ...base.problemDraft, image: 'selected area' } };
	const merged = ScannerSessionMerge.mergeSession(baseline, edited, retaken);
	check(merged.problemDraft.image === 'selected area' && merged.problemDraft.note === 'The menu closes'
		&& merged.problemDraft.wcag === '2.1.1', 'a retake keeps concurrent finding form edits');
	check(!ScannerSessionMerge.mergeSession(baseline, edited, {}).problemDraft
		&& !ScannerSessionMerge.mergeSession(baseline, {}, retaken).problemDraft,
		'a late edit or retake cannot put a closed finding form back');
}

{
	const shot = letter => `data:image/png;base64,${letter.repeat(3000)}`;
	const base = { findings: [{ id: 'f1', note: 'Old', status: 'open', severity: 'low', screenshot: shot('A') }] };
	const [one] = base.findings;
	const merged = ScannerSessionMerge.mergeSession(ScannerSessionMerge.snapshot(base),
		{ findings: [{ ...one, note: 'New', status: 'mine' }] },
		{ findings: [{ id: 'f1', note: 'Old', status: 'theirs', screenshot: shot('B') }] }).findings[0];
	check(merged.note === 'New' && merged.screenshot === shot('B') && !('severity' in merged) && merged.status === 'mine',
		'different parts of one finding changed at once are all kept, and the later write wins a part both changed');
}

// A finding's decision and its picture are each one thing, whoever saves last.
{
	const { occurrenceStableKey, resolutionOutcome, pendingOccurrenceIds } = require(path.join(EXTENSION, 'shared', 'finding.js'));
	const shot = letter => `data:image/png;base64,${letter.repeat(3000)}`;
	const element = name => ({ id: `o-${name}`, target: `#${name}`, html: `<button id="${name}">${name}</button>` });
	const copy = value => JSON.parse(JSON.stringify(value));
	const both = (before, change, other) => [[change, other], [other, change]].map(([late, early]) => {
		const [mine, stored] = [late, early].map(edit => { const next = { findings: [copy(before)] }; edit(next.findings[0]); return next; });
		return ScannerSessionMerge.mergeSession(ScannerSessionMerge.snapshot({ findings: [copy(before)] }), mine, stored).findings[0];
	});
	const item = extra => ({ id: 'f1', status: 'needsReview', occurrences: [element('one')], screenshotState: 'not-required', ...extra });

	check(both(item({ resolution: { outcome: 'manual', note: 'Old' } }),
		f => { f.resolution.note = 'New'; }, f => { f.resolution = { outcome: 'finding', note: 'Old' }; })
		.every(f => f.resolution.outcome === 'finding' && f.resolution.note === 'New'),
		'a note and a decision changed at once on one item are both kept');

	const retake = (letter, name, tags) => f => Object.assign(f, {
		screenshot: shot(letter), screenshotOccurrenceId: `o-${name}`, screenshotView: `View ${name}`, screenshotIncludesTags: tags, screenshotState: 'present' });
	const [late] = both(item({ screenshot: shot('A'), screenshotOccurrenceId: 'o-one', screenshotIncludesTags: false, screenshotState: 'present' }),
		f => { retake('B', 'one', false)(f); delete f.screenshotView; }, retake('C', 'two', true));
	check(late.screenshot === shot('B') && late.screenshotOccurrenceId === 'o-one' && late.screenshotIncludesTags === false && !('screenshotView' in late),
		'two retakes at once leave one picture with its own details');

	check(both(item(), f => { retake('B', 'one', false)(f); f.screenshotRetaken = true; }, retake('C', 'one', false))
		.every(f => f.screenshot === shot('B') && f.screenshotRetaken === true),
		'a picture the auditor took stands over one a scan saved at once');

	check(both(item(), retake('B', 'one', false), f => { f.resolution = { outcome: 'finding', note: '' }; f.screenshotState = 'lost'; })
		.every(f => f.screenshot === shot('B') && f.screenshotState === 'present' && f.resolution.outcome === 'finding'),
		'a picture saved as its item is confirmed is not marked lost');

	check(both(item({ occurrences: [element('one'), element('two')] }), retake('B', 'two', false), f => { f.occurrences = [element('one')]; f.elementCount = 1; })
		.every(f => !f.screenshot && !f.screenshotOccurrenceId && f.screenshotState === 'lost'),
		'a picture saved as a rescan loses its element is not left on another');

	const rescan = f => { f.occurrences = [element('one'), element('two')]; };
	const noIssue = f => { f.resolution = { outcome: 'no-issue', note: '' }; };
	check(both(item(), rescan, noIssue).every(f => resolutionOutcome(f) === '' && pendingOccurrenceIds(f).join() === 'o-two'),
		'No issue chosen during a rescan leaves an element only the rescan found waiting');
	const carried = f => { rescan(f); f.resolution = { outcome: 'no-issue', note: '', occurrenceKeys: [occurrenceStableKey(element('one'))], pendingOccurrenceIds: ['o-two'], pendingSource: 'rescan' }; };
	const decided = item({ resolution: { outcome: 'no-issue', note: '' } });
	check(both(decided, carried, f => { f.resolution = { outcome: 'finding', note: '' }; })
		.every(f => resolutionOutcome(f) === 'finding' && !f.resolution.pendingOccurrenceIds),
		'a decision changed during a rescan is not put back by the rescan');
	check(both(decided, carried, f => { f.resolution.note = 'Checked'; })
		.every(f => f.resolution.note === 'Checked' && pendingOccurrenceIds(f).join() === 'o-two'),
		'and a note typed during one keeps the new element waiting');
	check(both(decided, f => { f.resolution = null; }, f => { f.resolution.note = 'Checked'; })
		.every(f => resolutionOutcome(f) === '' && f.resolution.note === 'Checked'),
		'a note typed as its decision is undone is kept without the decision');
}

const workerSource = fs.readFileSync(path.join(EXTENSION, 'background', 'service-worker.js'), 'utf8');

// The session key is written in exactly one function per surface, and that
// function merges. Any other write of the key would be a second writer with
// no merge behind it.
// The write goes to the storage area the resolved key lives in, so the
// practice session stays in memory and the audit session in extension storage.
// Both surfaces write it only through ScannerSessionMerge.writeMerged, and the
// panel hands its writes to the worker, which runs every one under its lock.
const directWrite = /(?:chrome\.storage\.local|store)\.set\(\{\s*\[(?:sessionStorageKey\(\)|key|target)\]/g;
check(!(panelSource.match(directWrite) || []).length && !(workerSource.match(directWrite) || []).length,
	'neither surface writes the session key except through writeMerged');
check(/async function saveSession\(\)[\s\S]*?'scanner:session-write'[\s\S]*?ScannerSessionMerge\.writeMerged/.test(panelSource),
	'the panel hands its session write to the worker, and merges if the worker cannot take it');
check(/async function setSession\(session, key\)[\s\S]*?withSessionWriteLock\([\s\S]*?ScannerSessionMerge\.writeMerged/.test(workerSource),
	'the worker\'s own session write merges under its lock');
check(/async function writePanelSession\(message\)[\s\S]*?withSessionWriteLock\([\s\S]*?ScannerSessionMerge\.writeMerged/.test(workerSource),
	'the panel\'s session write merges under the same lock');
check(/\.set\(\{ \[key\]: session \}\)/.test(fs.readFileSync(path.join(EXTENSION, 'shared', 'session-merge.js'), 'utf8')),
	'writeMerged is where the session key is written');
check(/'\/shared\/session-merge\.js'/.test(workerSource), 'the worker loads the merge module');
check(/shared\/session-merge\.js/.test(fs.readFileSync(path.join(EXTENSION, 'sidepanel', 'sidepanel.html'), 'utf8')),
	'the panel loads the merge module');

if (failures) {
	console.error(`\n${failures} session-merge check(s) failed.`);
	process.exit(1);
}
console.log('\nAll session-merge checks passed.');
process.exit(0);
