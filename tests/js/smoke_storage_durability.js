// Focused smoke for storage measurement, quota warning, backup
// durability, the screenshot-free rolling backup and the atomic-save gate.
//
// Run: node tests/js/smoke_storage_durability.js
//
// Acceptance gate under test:
//   "A failed persistence attempt cannot corrupt the last valid audit."
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

// ---------------------------------------------------------------------------
// Pure contract
// ---------------------------------------------------------------------------

// Browsers charge localStorage two bytes per UTF-16 code unit, whatever the
// UTF-8 encoding of the same text would cost. A base64 screenshot is pure
// ASCII, so counting its UTF-8 length reported half of what it actually
// spends — the undercount that let an audit reach a refused write while the
// pill still read as comfortable.
check('byteLength counts two bytes per code unit, as the browser does',
	WorkbenchStorage.byteLength('abc') === 6 && WorkbenchStorage.byteLength('é') === 2,
	`got ${WorkbenchStorage.byteLength('abc')} and ${WorkbenchStorage.byteLength('é')}`);

check('a character outside the basic plane is charged as its two code units',
	WorkbenchStorage.byteLength('\u{1F600}') === 4, String(WorkbenchStorage.byteLength('\u{1F600}')));

check('byteLength tolerates non-strings',
	WorkbenchStorage.byteLength(null) === 0 && WorkbenchStorage.byteLength(undefined) === 0 && WorkbenchStorage.byteLength(42) === 0);

const measured = WorkbenchStorage.measure([
	{ key: 'a11yAuditData', value: 'x'.repeat(1000) },
	{ key: 'a11yAuditData_backup', value: 'y'.repeat(500) },
	{ key: 'a11yGuidedState', value: null },
]);
check('measure totals every key it is given', measured.totalBytes === 3000, String(measured.totalBytes));
check('measure reports each key separately', measured.parts.length === 3 && measured.parts[0].bytes === 2000);

// ---------------------------------------------------------------------------
// The rolling backup drops the screenshots
// ---------------------------------------------------------------------------

const auditWithEvidence = {
	projectDetails: { 'project-title': 'Storage smoke' },
	samplePages: [{ id: 'p1', name: 'Home', url: 'https://example.test/' }],
	findings: [{
		id: 1,
		description: 'The hero image has no text alternative.',
		image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
		images: ['data:image/jpeg;base64,ZmV0dGxl'],
		sourceOccurrences: [{ sourceFinding: { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' } }],
	}],
	checklist: { 'q-p1-alt': { answer: 'no', image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', screenshotState: 'present' } },
	preferences: { reportTextStyle: 'prose', missing: null },
};
const before = JSON.stringify(auditWithEvidence);
const stripped = WorkbenchStorage.stripEmbeddedImages(auditWithEvidence);

check('the stripped copy keeps every image field, emptied',
	stripped.findings[0].images[0] === ''
	&& stripped.findings[0].sourceOccurrences[0].sourceFinding.image === ''
	&& stripped.checklist['q-p1-alt'].image === '',
	JSON.stringify(stripped.findings[0]));
check('the stripped copy keeps everything that is not a data URL',
	stripped.projectDetails['project-title'] === 'Storage smoke'
	&& stripped.samplePages[0].url === 'https://example.test/'
	&& stripped.findings[0].description === 'The hero image has no text alternative.'
	&& stripped.findings[0].id === 1
	&& stripped.checklist['q-p1-alt'].screenshotState === 'present'
	&& stripped.preferences.missing === null);
check('stripping does not modify the audit it was given', JSON.stringify(auditWithEvidence) === before);
check('the stripped copy is markedly smaller',
	WorkbenchStorage.byteLength(JSON.stringify(stripped)) < WorkbenchStorage.byteLength(before));

const quota = WorkbenchStorage.ESTIMATED_QUOTA_BYTES;
const ok = WorkbenchStorage.assess({ usedBytes: quota * 0.2 });
const warning = WorkbenchStorage.assess({ usedBytes: quota * 0.8 });
const critical = WorkbenchStorage.assess({ usedBytes: quota * 0.95 });
const full = WorkbenchStorage.assess({ usedBytes: quota * 0.1, writeFailed: true });

check('a quiet audit assesses as ok', ok.level === 'ok' && ok.message === '' && !ok.shouldPromptCheckpoint);
check('crossing three quarters warns', warning.level === 'warning' && warning.shouldPromptCheckpoint);
check('crossing nine tenths is critical', critical.level === 'critical' && critical.shouldPromptCheckpoint);
// The quota figure is an estimate, so a real refusal has to outrank it.
check('an actual refused write outranks a low measurement', full.level === 'full' && full.shouldPromptCheckpoint,
	`level was ${full.level} at ${full.percent}% used`);

// Each remedy names Back up now, which stays on offer while storage needs
// attention. Its label is read from the control's markup rather than
// written here, so a rename of the control fails this check.
const exportControlLabel = (fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/id="backup-now-label"[^>]*>([^<]+)</) || [])[1] || '';
check('every non-ok level explains the remedy',
	exportControlLabel !== '' && [warning, critical, full].every(state => state.message.includes(exportControlLabel)),
	[warning.message, critical.message, full.message].join(' | '));

// House style: British English, spaced en dashes, no Latin abbreviations, and
// never blame the auditor for the browser's limit.
const allMessages = [warning.message, critical.message, full.message].join(' ');
check('storage copy avoids Latin abbreviations', !/\b(e\.g\.|i\.e\.|etc\.)/i.test(allMessages), allMessages);
check('storage copy uses spaced en dashes, not em dashes', !/—/.test(allMessages), allMessages);
check('storage copy does not blame the user', !/\byou (?:have )?(?:used up|filled|exceeded)\b/i.test(allMessages), allMessages);
check('short labels stay pill-sized', ['full', 'critical', 'warning'].every(level => WorkbenchStorage.shortLabelFor(level).length <= 22));

// ---------------------------------------------------------------------------
// The evidence store's own assessment
// ---------------------------------------------------------------------------
// It speaks only when a blob write has been refused. An origin's IndexedDB
// budget is orders of magnitude larger than the audit and is shared with every
// other backend, so a ratio band there would be noise rather than a warning.
const evidenceOk = WorkbenchStorage.assessEvidence({});
const evidenceFull = WorkbenchStorage.assessEvidence({ writeFailed: true });
check('an evidence store that has taken every blob says nothing',
	evidenceOk.level === 'ok' && evidenceOk.message === '' && !evidenceOk.shouldPromptCheckpoint);
check('a refused blob write raises the full state',
	evidenceFull.level === 'full' && evidenceFull.writeFailed && evidenceFull.shouldPromptCheckpoint);
check('the evidence assessment tolerates being given nothing',
	WorkbenchStorage.assessEvidence(null).level === 'ok');
// Rung 2 of the ladder: the screenshot was kept in the audit, so the copy must
// not read as a loss.
check('the evidence message says where the refused screenshot went',
	evidenceFull.message === WorkbenchCopy.saveStatus.screenshotsFull, evidenceFull.message);
check('the evidence short label stays pill-sized',
	WorkbenchStorage.evidenceShortLabelFor('full').length <= 22
	&& WorkbenchStorage.evidenceShortLabelFor('ok') === '');

const missingText = WorkbenchStorage.missingScreenshotsMessage(3);
check('the missing-evidence message counts the screenshots',
	/^3\b/.test(missingText), missingText);
check('the missing-evidence message counts one screenshot',
	/^1\b/.test(WorkbenchStorage.missingScreenshotsMessage(1)),
	WorkbenchStorage.missingScreenshotsMessage(1));
check('nothing missing yields no message',
	WorkbenchStorage.missingScreenshotsMessage(0) === '' && WorkbenchStorage.missingScreenshotExportText(0) === '');
check('the export-time message counts the screenshots the file does not have',
	/^2\b/.test(WorkbenchStorage.missingScreenshotExportText(2))
	&& /^1\b/.test(WorkbenchStorage.missingScreenshotExportText(1)),
	WorkbenchStorage.missingScreenshotExportText(2));

const evidenceCopy = [evidenceFull.message, missingText, WorkbenchStorage.missingScreenshotExportText(2), WorkbenchCopy.saveStatus.screenshotStoreFull].join(' ');
check('evidence copy uses spaced en dashes, not em dashes', !/—/.test(evidenceCopy), evidenceCopy);
check('evidence copy avoids Latin abbreviations', !/\b(e\.g\.|i\.e\.|etc\.)/i.test(evidenceCopy), evidenceCopy);
check('evidence copy does not blame the auditor',
	!/\byou (?:have )?(?:used up|filled|exceeded)\b/i.test(evidenceCopy), evidenceCopy);
check('evidence copy states the remedy rather than the rationale',
	!/\bbecause\b/i.test(evidenceCopy) && !/\bso that\b/i.test(evidenceCopy) && !/\bnever silently\b/i.test(evidenceCopy), evidenceCopy);

// The localStorage copy offers no remedy that frees a different store:
// removing a screenshot frees only a reference of a few bytes here.
const localCopy = [warning.message, critical.message, full.message, WorkbenchCopy.saveStatus.changeNotSaved].join(' ');
check('the localStorage copy no longer sends the auditor at the screenshot control',
	!/Remove screenshot/i.test(localCopy) && !/further screenshots/i.test(localCopy), localCopy);

check('formatBytes scales its unit',
	WorkbenchStorage.formatBytes(512) === '512 bytes'
	&& WorkbenchStorage.formatBytes(2048) === '2 KB'
	&& WorkbenchStorage.formatBytes(3 * 1024 * 1024) === '3.0 MB',
	[WorkbenchStorage.formatBytes(512), WorkbenchStorage.formatBytes(2048), WorkbenchStorage.formatBytes(3 * 1024 * 1024)].join(', '));

// The refused-import detail: how much the merged audit needs against the
// estimate's free space, so the failure names the actual gap.
const sizeDetail = WorkbenchStorage.importSizeDetail({ requiredBytes: 6.2 * 1024 * 1024, freeBytes: 1.5 * 1024 * 1024 });
check('the import size detail names the need and the space free',
	sizeDetail.includes('6.2 MB') && sizeDetail.includes('1.5 MB'),
	sizeDetail);
check('the import size detail keeps the house dash style', !/—/.test(sizeDetail) && / – /.test(sizeDetail), sizeDetail);
check('no measurement yields no detail sentence',
	WorkbenchStorage.importSizeDetail({ requiredBytes: 0, freeBytes: 100 }) === ''
	&& WorkbenchStorage.importSizeDetail(null) === '');

// ---------------------------------------------------------------------------
// The gate: a refused write must not corrupt the last valid audit
// ---------------------------------------------------------------------------

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;

// A localStorage stand-in that can be told to start refusing writes, the way a
// browser does once its per-origin budget is spent.
const store = new Map();
let refuseWrites = false;
let refuseKey = null;
const storageStub = {
	getItem: key => (store.has(key) ? store.get(key) : null),
	setItem: (key, value) => {
		if (refuseWrites && (!refuseKey || refuseKey === key)) {
			const error = new Error('QuotaExceededError');
			error.name = 'QuotaExceededError';
			throw error;
		}
		store.set(key, String(value));
	},
	removeItem: key => { store.delete(key); },
	key: index => Array.from(store.keys())[index] ?? null,
	clear: () => store.clear(),
};
Object.defineProperty(storageStub, 'length', { get: () => store.size });
Object.defineProperty(window, 'localStorage', { value: storageStub, configurable: true });

window.WorkbenchStorage = WorkbenchStorage;
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

// Capture the periodic callbacks so the rolling backup can be driven on demand
// instead of waiting out its interval. This keeps the test on the production
// code path — no test-only hook is added to the product.
const intervalCallbacks = [];
const realSetInterval = window.setInterval.bind(window);
window.setInterval = (fn, ms, ...rest) => {
	if (typeof fn === 'function') intervalCallbacks.push(fn);
	return realSetInterval(() => {}, 1e9, ...rest);
};
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
window.scrollTo = () => {};
window.requestAnimationFrame = window.requestAnimationFrame || (fn => realSetInterval(() => fn(Date.now()), 0));
window.cancelAnimationFrame = window.cancelAnimationFrame || (() => {});
window.confirm = () => false;
window.alert = () => {};
if (!window.Element.prototype.scrollIntoView) window.Element.prototype.scrollIntoView = () => {};

const sources = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

window.eval(sources);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

// Saves are driven through the real interface, as the other Workbench smokes
// do, rather than by reaching into the DOMContentLoaded closure. Changing the
// audit target is a plain project-details edit that commits to storage.
const statusEl = window.document.getElementById('save-status');
const targetSelect = window.document.getElementById('audit-target');
check('the audit-target control is available to drive a save', !!targetSelect);

function editAuditTarget(value) {
	targetSelect.value = value;
	targetSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
}

// Establish a known-good stored audit through a successful save.
editAuditTarget('website');
const goodAudit = store.get('a11yAuditData');
check('an ordinary edit is persisted', typeof goodAudit === 'string' && goodAudit.length > 0);

// Now refuse every write and edit again.
refuseWrites = true;
editAuditTarget('application');

check('a refused save leaves the last valid audit byte-identical',
	store.get('a11yAuditData') === goodAudit,
	`stored value changed to: ${String(store.get('a11yAuditData')).slice(0, 160)}`);
check('a refused save raises the visible storage-full state',
	statusEl.textContent.includes(WorkbenchStorage.shortLabelFor('full')),
	statusEl.textContent);

// The corruption vector the write order closes. Refuse only the guided-state
// key: with the audit written first, the audit would already have landed when
// the guided write threw, leaving a new audit beside a stale step position.
// Writing the audit last means a refusal anywhere leaves it untouched.
//
// Refusing the audit key instead would pass under either write order, so this
// specific key is what makes the check meaningful.
// The edited value must differ from the stored one, or the comparison below
// would hold no matter which key was written first.
refuseWrites = true;
refuseKey = 'a11yGuidedState';
check('the partial-failure edit would genuinely change the stored audit',
	!goodAudit.includes('"audit-target":"application"'),
	goodAudit.slice(0, 160));
editAuditTarget('application');
check('a partial two-key failure still leaves the last valid audit intact',
	store.get('a11yAuditData') === goodAudit,
	`stored value changed to: ${String(store.get('a11yAuditData')).slice(0, 160)}`);
refuseKey = null;

// Backup failure must be visible rather than swallowed.
refuseWrites = true;
store.set('a11yAuditData_backup', JSON.stringify({ at: 1, data: { marker: 'older-but-valid' } }));
const backupBefore = store.get('a11yAuditData_backup');
check('the rolling backup was scheduled', intervalCallbacks.length > 0);
intervalCallbacks.forEach(fn => fn());
check('a refused backup write keeps the previous good backup',
	store.get('a11yAuditData_backup') === backupBefore);
check('a refused backup write is surfaced rather than swallowed',
	statusEl.getAttribute('aria-label') === WorkbenchCopy.saveStatus.backupFailing
	|| ['full', 'critical', 'warning'].some(level => statusEl.textContent.includes(WorkbenchStorage.shortLabelFor(level))),
	statusEl.textContent);

refuseWrites = false;
intervalCallbacks.forEach(fn => fn());
check('the backup-failed state clears once a backup succeeds',
	!/Backup failing/.test(statusEl.textContent),
	statusEl.textContent);

// Recovery once storage frees up.
refuseWrites = false;
editAuditTarget('application');
check('saving succeeds again once storage frees up',
	store.get('a11yAuditData') !== goodAudit,
	'the stored audit did not advance after storage recovered');
check('the storage-full state clears after a successful save',
	!/Browser storage full/.test(statusEl.textContent),
	statusEl.textContent);

// A genuinely large audit must warn before the browser refuses anything.
// Assert the measurement is non-zero first: without this the two checks below
// would both pass on a measurement that never read any keys at all.
// Half as many characters as bytes, because that is what the browser charges.
store.set('a11yAuditData_backup', 'q'.repeat(Math.round(WorkbenchStorage.ESTIMATED_QUOTA_BYTES * 0.8 / 2)));
editAuditTarget('application');
check('a nearly-full store warns while there is still room to act',
	['critical', 'warning'].some(level => statusEl.textContent.includes(WorkbenchStorage.shortLabelFor(level))),
	statusEl.textContent);
check('the warning names the remedy in its accessible description',
	(statusEl.getAttribute('aria-label') || '').includes(exportControlLabel),
	statusEl.getAttribute('aria-label'));

// Measurement must count this product's keys and no others. Run this after the
// warning case so the pill has a known non-ok state to fall back from.
store.delete('a11yAuditData_backup');
store.set('unrelated-key', 'z'.repeat(Math.round(WorkbenchStorage.ESTIMATED_QUOTA_BYTES * 0.9)));
editAuditTarget('website');
check('measurement ignores keys this product does not own',
	!/Storage/.test(statusEl.textContent),
	`an unrelated large key moved the pill to: ${statusEl.textContent}`);

// ---------------------------------------------------------------------------
// The rolling backup carries the audit's text, not its screenshots
// ---------------------------------------------------------------------------
// A second window, seeded with screenshot evidence before load, so the backup
// is written by the production interval callback over a real audit.
{
	const screenshot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
	const seededDom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
	const seeded = seededDom.window;
	const seededCallbacks = [];
	const seededInterval = seeded.setInterval.bind(seeded);
	seeded.setInterval = fn => {
		if (typeof fn === 'function') seededCallbacks.push(fn);
		return seededInterval(() => {}, 1e9);
	};
	seeded.WorkbenchStorage = WorkbenchStorage;
	seeded.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	seeded.matchMedia = seeded.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
	seeded.scrollTo = () => {};
	seeded.requestAnimationFrame = seeded.requestAnimationFrame || (fn => seededInterval(() => fn(Date.now()), 0));
	seeded.cancelAnimationFrame = seeded.cancelAnimationFrame || (() => {});
	seeded.confirm = () => false;
	seeded.alert = () => {};
	if (!seeded.Element.prototype.scrollIntoView) seeded.Element.prototype.scrollIntoView = () => {};
	seeded.localStorage.setItem('a11yAuditData', JSON.stringify({
		projectDetails: { 'project-title': 'Backup smoke' },
		samplePages: [],
		findings: [{ id: 1, description: 'The hero image has no text alternative.', image: screenshot }],
		checklist: { 'q-p1-alt': { answer: 'no', image: screenshot } },
		elementLog: [],
		elementInventory: {},
		preferences: {},
	}));
	seeded.eval(sources);
	seeded.document.dispatchEvent(new seeded.Event('DOMContentLoaded'));
	check('the seeded audit really carries a screenshot',
		(seeded.localStorage.getItem('a11yAuditData') || '').includes(screenshot));
	seededCallbacks.forEach(fn => fn());
	const rawBackup = seeded.localStorage.getItem('a11yAuditData_backup') || '';
	const backupPayload = JSON.parse(rawBackup || 'null');
	check('the rolling backup keeps the audit shape with its screenshots emptied',
		!!backupPayload
		&& backupPayload.data.findings.length === 1
		&& backupPayload.data.findings[0].images[0] === ''
		&& !('image' in backupPayload.data.findings[0])
		&& backupPayload.data.findings[0].description === 'The hero image has no text alternative.'
		&& backupPayload.data.checklist['q-p1-alt'].image === ''
		&& backupPayload.data.checklist['q-p1-alt'].answer === 'no',
		rawBackup.slice(0, 240));
	check('the backup no longer holds a second copy of the screenshot bytes',
		!rawBackup.includes(screenshot));

	seeded.close();

	// An imageless backup must still be a recoverable audit when the main copy is
	// missing. A main copy that cannot be read may hold work the backup lacks, so
	// it stays in place until the auditor decides what to do with it.
	for (const [state, unreadable] of [['missing', null], ['unreadable', '{"findings":[{"id":1,"descr']]) {
		const recoverDom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
		const recover = recoverDom.window;
		recover.WorkbenchStorage = WorkbenchStorage;
		recover.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
		recover.matchMedia = recover.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
		recover.scrollTo = () => {};
		recover.requestAnimationFrame = recover.requestAnimationFrame || (fn => seededInterval(() => fn(Date.now()), 0));
		recover.cancelAnimationFrame = recover.cancelAnimationFrame || (() => {});
		recover.confirm = () => false;
		recover.alert = () => {};
		if (!recover.Element.prototype.scrollIntoView) recover.Element.prototype.scrollIntoView = () => {};
		recover.localStorage.setItem('a11yAuditData_backup', rawBackup);
		if (unreadable) recover.localStorage.setItem('a11yAuditData', unreadable);
		recover.eval(sources);
		recover.document.dispatchEvent(new recover.Event('DOMContentLoaded'));
		const recoverTarget = recover.document.getElementById('audit-target');
		if (unreadable) {
			const stored = recover.localStorage.getItem('a11yAuditData');
			check('a main copy that cannot be read is left exactly as it was, with no audit form to save over it',
				!recoverTarget && stored === unreadable, stored);
		} else {
			recoverTarget.value = 'website';
			recoverTarget.dispatchEvent(new recover.Event('change', { bubbles: true }));
			const stored = recover.localStorage.getItem('a11yAuditData');
			const recovered = JSON.parse(stored || 'null');
			check(`an imageless backup still recovers the audit when the main copy is ${state}`,
				!!recovered && recovered.findings.length === 1
				&& recovered.findings[0].description === 'The hero image has no text alternative.'
				&& recovered.checklist['q-p1-alt'].answer === 'no', stored);
		}
		recover.close();
	}
}

console.log(failures ? `\nFAILED (${failures})` : '\nStorage durability checks passed');
process.exit(failures ? 1 : 0);
