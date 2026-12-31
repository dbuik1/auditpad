// Every way the content people can add moves from the Scanner to the
// Workbench: the Yes, No or Not sure yet answer and the logged entries.
//
// why-test: data loss – an answer or an entry changed on one side must reach
// the other, or the import must say that it did not.
//
// Run: node tests/js/smoke_people_answer_exchange.js
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const Evidence = require(path.join(ROOT, 'app', 'workbench-evidence.js'));
const Bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const Copy = require(path.join(ROOT, 'app', 'workbench-copy.js')).scannerImport;
const Guided = require(path.join(ROOT, 'extension', 'shared', 'guided.js'));
const Export = require(path.join(ROOT, 'extension', 'shared', 'export.js'));

let failures = 0;
function check(condition, label, detail) {
	console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}${condition || detail === undefined ? '' : ` – ${JSON.stringify(detail)}`}`);
	if (!condition) failures += 1;
}
const copyOf = value => JSON.parse(JSON.stringify(value));

const URL_ONE = 'https://example.test/forum';
const URL_TWO = 'https://example.test/reviews';
const PHOTOS = { id: 'photos', pageId: URL_ONE, who: 'staff', kinds: ['pictures'], pictureText: 'no' };
const CHANGED = { ...PHOTOS, pageId: URL_TWO, kinds: ['pictures', 'links'], pictureText: 'yes' };

// The notice's own words, taken from the app so the counts are read as it
// reads them.
const source = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const from = source.indexOf('function scannerImportSummary(');
const summaryOf = new Function('WorkbenchCopy', `${source.slice(from, source.indexOf('\n}\n', from) + 3)}; return scannerImportSummary;`)({ scannerImport: Copy });

function scanner(answer, entries = []) {
	const guided = Guided.defaultGuided();
	if (answer) Guided.setPeopleCanAddAnswer(guided, answer);
	if (entries.length) Guided.setPeopleContent(guided, entries);
	const file = Export.buildScannerExport({ runId: 'run-1', pages: {}, findings: [], guided });
	if (Export.validateScannerExport(file).length) throw new Error('the Scanner export is not valid');
	return file;
}

function audit(answer) {
	return {
		projectDetails: { peopleCanAdd: answer, contentAuthoring: answer === 'yes' },
		samplePages: [{ id: 'p1', name: 'Forum', url: URL_ONE }, { id: 'p2', name: 'Reviews', url: URL_TWO }],
		findings: [], checklist: {},
	};
}

let minted = 0;
function receive(draft, file) {
	const result = Evidence.mergeScannerImportIntoDraft(draft, copyOf(file), {
		format: 'accessibility-audit-scanner-export', maxVersion: 2,
		bank: {
			checklistConfig: {}, elementTypes: [], criterionElements: {}, questionPacks: [],
			authoringCapabilities: Bank.authoringCapabilities, contentContributors: Bank.contentContributors, contentKinds: Bank.contentKinds,
		},
		newId: () => `new-${++minted}`, now: () => 5000,
	});
	if (!result.ok) throw new Error(result.code);
	return summaryOf(result.counts);
}
const setHere = (draft, answer) => Object.assign(draft.projectDetails, { peopleCanAdd: answer, contentAuthoring: answer === 'yes' });
const plain = entry => entry && { id: entry.id, pageId: entry.pageId, who: entry.who, kinds: [...entry.kinds].sort(), pictureText: entry.pictureText };
const held = draft => (draft.projectDetails.peopleContent || []).map(plain);
const mapped = entry => plain({ ...entry, pageId: { [URL_ONE]: 'p1', [URL_TWO]: 'p2' }[entry.pageId] || entry.pageId });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- The answer ----
// Four states here by five in the Scanner, each followed by the same file
// again, a new answer here, and a new answer in the Scanner.
const SCANNER_STATES = { '': '', unsure: '', no: 'no', yes: 'yes', logged: 'yes' };
const fileFor = state => (state === 'logged' ? scanner('', [PHOTOS]) : scanner(state));

function verifyAnswer(label, draft, state, before, message) {
	const sent = SCANNER_STATES[state];
	const after = before || sent;
	const details = draft.projectDetails;
	const problems = [];
	if ((details.peopleCanAdd || '') !== after || !!details.contentAuthoring !== (after === 'yes')) problems.push(`holds ${details.peopleCanAdd}`);
	const says = !before && sent ? (sent === 'yes' ? Copy.answerYes : Copy.answerNo) : before && sent && before !== sent ? Copy.answerDiffers(before, sent) : '';
	const all = [Copy.answerYes, Copy.answerNo, ...['yes', 'no', 'unsure'].flatMap(here => ['yes', 'no'].map(there => Copy.answerDiffers(here, there)))];
	if (all.some(text => message.includes(text) !== (text === says))) problems.push('the notice gives the wrong answers');
	if (message.includes(Copy.peopleUnseen) !== (state === 'logged' && after !== 'yes')) problems.push('the notice is wrong about hidden entries');
	if (state === 'logged' && !same(held(draft), [mapped(PHOTOS)])) problems.push('the entry is not held once and whole');
	check(!problems.length, label, [problems, message]);
}

for (const here of ['', 'yes', 'no', 'unsure']) {
	for (const state of Object.keys(SCANNER_STATES)) {
		const name = `${here || 'unanswered'} here, ${state || 'unanswered'} in the Scanner`;
		const draft = audit(here);
		verifyAnswer(`${name}: first import`, draft, state, here, receive(draft, fileFor(state)));
		const adopted = draft.projectDetails.peopleCanAdd || '';
		verifyAnswer(`${name}: the same file again`, draft, state, adopted, receive(draft, fileFor(state)));
		for (const next of ['yes', 'no', 'unsure']) {
			const changedHere = copyOf(draft);
			setHere(changedHere, next);
			verifyAnswer(`${name}: changed here to ${next}, then imported again`, changedHere, state, next, receive(changedHere, fileFor(state)));
			if (state === 'logged') continue;
			const changedThere = copyOf(draft);
			verifyAnswer(`${name}: changed in the Scanner to ${next}, then imported again`, changedThere, next, adopted, receive(changedThere, scanner(next)));
		}
	}
}

// ---- The entries ----
function imported(answer = '') {
	const draft = audit(answer);
	receive(draft, scanner('', [PHOTOS]));
	return copyOf(draft);
}
for (const answer of ['', 'no', 'unsure']) {
	const label = answer || 'yes';
	const draft = imported(answer);
	const message = receive(draft, scanner('', [CHANGED]));
	check(same(held(draft), [mapped(CHANGED)]) && message.includes(Copy.peopleUpdated(1)),
		`an entry edited in the Scanner and untouched here is updated, and the notice says so (${label})`, [held(draft), message]);
	check(message.includes(Copy.peopleUnseen) === !!answer, `and says when it is out of view (${label})`, message);
	const again = receive(draft, scanner('', [PHOTOS]));
	check(same(held(draft), [mapped(PHOTOS)]) && again.includes(Copy.peopleUpdated(1)), `a second edit in the Scanner arrives too (${label})`, again);
}
{
	const draft = imported();
	draft.projectDetails.peopleContent[0].who = 'anyone';
	const mine = held(draft);
	const unchanged = receive(draft, scanner('', [PHOTOS]));
	check(same(held(draft), mine) && unchanged.includes(Copy.peopleSkipped(1)), 'an entry edited here stands against the Scanner\'s older one, and the notice says so', unchanged);
	const both = receive(draft, scanner('', [CHANGED]));
	check(same(held(draft), mine) && both.includes(Copy.peopleSkipped(1)), 'an entry edited on both sides keeps the one here, and the notice says so', both);
	Object.assign(draft.projectDetails.peopleContent[0], { ...CHANGED, pageId: 'p2' });
	const agreed = receive(draft, scanner('', [CHANGED]));
	check(!agreed.includes(Copy.peopleSkipped(1)) && !agreed.includes(Copy.peopleUpdated(1)), 'two entries edited to the same thing need no notice', agreed);
	receive(draft, scanner('', [PHOTOS]));
	check(same(held(draft), [mapped(PHOTOS)]), 'and the next edit in the Scanner arrives');
}
{
	const early = { ...scanner('', [PHOTOS]), exportedAt: '2026-12-01T10:00:00.000Z' };
	const late = { ...scanner('', [CHANGED]), exportedAt: '2026-12-02T10:00:00.000Z' };
	const draft = audit('');
	receive(draft, early);
	receive(draft, late);
	const message = receive(draft, early);
	check(same(held(draft), [mapped(CHANGED)]) && message.includes(Copy.peopleSkipped(1)), 'an export older than the last one imported does not bring an earlier version back, and the notice says so', message);
	const without = { ...scanner(''), exportedAt: '2026-12-03T10:00:00.000Z' };
	const kept = audit('');
	receive(kept, early);
	receive(kept, without);
	const stale = receive(kept, late);
	check(same(held(kept), [mapped(PHOTOS)]) && stale.includes(Copy.peopleSkipped(1)), 'nor does one older than an export that no longer had the entry', stale);
	receive(kept, { ...late, exportedAt: '2026-12-04T10:00:00.000Z' });
	check(same(held(kept), [mapped(CHANGED)]), 'while a later one with the entry back still updates it');
	check(!receive(draft, late).includes(Copy.peopleSkipped(1)), 'and the later one still matches');
	Object.assign(draft.projectDetails.peopleContent[0], { ...PHOTOS, pageId: 'p1' });
	receive(draft, early);
	const again = receive(draft, late);
	check(same(held(draft), [mapped(PHOTOS)]) && again.includes(Copy.peopleSkipped(1)), 'an entry put back by hand here is still an edit made here after an older export is imported', again);

	const other = scanner('');
	other.run.id = 'run-2';
	const two = audit('');
	receive(two, early);
	receive(two, { ...other, exportedAt: '2026-12-05T10:00:00.000Z' });
	const edited = receive(two, late);
	check(same(held(two), [mapped(CHANGED)]) && edited.includes(Copy.peopleUpdated(1)), 'a later export of another Scanner audit does not hold back an edit made in this one', edited);

	const mine = audit('');
	receive(mine, early);
	Object.assign(mine.projectDetails.peopleContent[0], { ...CHANGED, pageId: 'p2', pictureText: 'no' });
	receive(mine, { ...scanner('', [{ ...PHOTOS, who: 'anyone' }]), exportedAt: '2026-12-05T10:00:00.000Z' });
	Object.assign(mine.projectDetails.peopleContent[0], { ...PHOTOS, pageId: 'p1' });
	const between = receive(mine, late);
	check(same(held(mine), [mapped(PHOTOS)]) && between.includes(Copy.peopleSkipped(1)), 'an export older than one that was skipped changes nothing after the entry is put back by hand', between);
}
{
	const draft = imported();
	delete draft.projectDetails.peopleContent[0].scanner;
	const mine = held(draft);
	const message = receive(draft, scanner('', [CHANGED]));
	check(same(held(draft), mine) && message.includes(Copy.peopleSkipped(1)), 'an entry an earlier version imported is kept, and the notice says the Scanner\'s differs', message);
}
{
	const draft = imported();
	const extra = { id: 'links', pageId: 'site-wide', who: 'staff', kinds: ['links'], pictureText: '' };
	const message = receive(draft, scanner('', [CHANGED, extra]));
	check(same(held(draft), [mapped(CHANGED), mapped(extra)]) && message.includes('1 entry about what people can add') && message.includes(Copy.peopleUpdated(1)),
		'a new entry and an edited one arrive together and are counted apart', message);
	const fewer = receive(draft, scanner('', [extra]));
	check(held(draft).length === 2 && !fewer.includes(Copy.peopleUpdated(1)), 'removing an entry in the Scanner removes nothing here');
	draft.projectDetails.peopleContent.shift();
	const back = receive(draft, scanner('', [CHANGED, extra]));
	check(held(draft).length === 2 && back.includes('1 entry about what people can add'), 'an entry deleted here and still in the Scanner comes back, and the notice counts it', back);
}
{
	const kindsHere = draft => {
		const Statement = require(path.join(ROOT, 'app', 'statement-data.js'));
		return Statement.peopleContentCapabilities(draft, Bank).map(item => item.id).sort();
	};
	const draft = imported();
	const links = { ...PHOTOS, kinds: ['links'], pictureText: '' };
	receive(draft, scanner('', [links]));
	const expected = audit('yes');
	expected.projectDetails.peopleContent = [mapped(links)];
	check(same(kindsHere(draft), kindsHere(expected)), 'what people can add follows an edited entry and keeps nothing from before the edit', [kindsHere(draft), kindsHere(expected)]);
}

if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
console.log('People answer exchange checks passed');
process.exit(0);
