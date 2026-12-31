// Focused smoke for the storage-full remediation notice.
//
// Run: node tests/js/smoke_storage_quota.js   (requires jsdom)
//
// Acceptance gate under test:
//   "A browser that refuses a write tells the auditor how to keep the work and
//    how to make room, using the controls the interface actually has."
//
// The failure this guards is the quiet one: auto-save runs on a timer, so a
// full store produces a run of refused writes. Before this notice existed the
// only signal was a five-word pill, and the remedy — export, then reclaim
// space — was nowhere on screen.
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchStorage = require(path.join(ROOT, 'app', 'workbench-storage.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const { orderedIn } = require('./helpers/ordering.js');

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
// The copy, before any DOM is involved
// ---------------------------------------------------------------------------

const notice = WorkbenchCopy.saveStatus.changeNotSaved;
const oneAuditNotice = WorkbenchCopy.saveStatus.changeNotSavedOneAudit;
const evidenceNotice = WorkbenchCopy.saveStatus.screenshotStoreFull;
check('the catalogue holds the quota notice', typeof notice === 'string' && notice.length > 0);
check('the catalogue holds the quota notice for a browser that keeps one audit', typeof oneAuditNotice === 'string' && oneAuditNotice.length > 0);
check('the catalogue holds the evidence-store notice', typeof evidenceNotice === 'string' && evidenceNotice.length > 0);
check('the storage module keeps no second copy of the notices',
	!('QUOTA_NOTICE' in WorkbenchStorage) && !('EVIDENCE_QUOTA_NOTICE' in WorkbenchStorage));

// Every instruction has to point at a control the auditor can find. These are
// the live labels in index.html and the finding editor; if one is renamed, this
// smoke fails rather than the notice quietly sending people nowhere.
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', ['script', 'js'].join('.')), 'utf8'); // avoids a bare script.js literal above the module list - smoke_report_content_contract.js checks contract-before-renderer order by first occurrence
// Each label is read from the control's own markup, so the notices are held to
// the controls the interface has rather than to a copy of their wording.
const labelIn = (source, pattern) => ((source.match(pattern) || [])[1] || '').trim();
const copySource = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
// Back up now sits beside the save status in the header, and a storage
// notice offers it as its action.
const exportControlLabel = labelIn(html, /id="backup-now-label"[^>]*>([^<]+)</);
const reviewExportLabel = labelIn(copySource, /reviewLabel:\s*'([^']+)'/);
const clearControlLabel = labelIn(html, /id="clear-all-btn"[\s\S]*?\bheader-tool-label">([^<]+)</);
const reportSectionLabel = labelIn(html, /id="fs-summary">\s*<legend>[^<]*– ([^<]+)</);
const removeScreenshotLabel = labelIn(script, /id="remove-finding-img"[^>]*>([^<]+)</);
check('the export control it names exists in the interface',
	exportControlLabel !== '' && notice.includes(exportControlLabel));
// Clear all data removes every audit in the browser, so a remedy that sends
// the auditor there wipes audits the notice never asked them to export.
const deleteControlLabel = WorkbenchCopy.auditLibrary.delete;
const allAuditsLabel = labelIn(html, /class="header-all-audits-label">([^<]+)</);
check('the clear control exists in the interface', clearControlLabel !== '');
const spaceCopy = [notice, oneAuditNotice, evidenceNotice, WorkbenchCopy.saveStatus.storageFull,
	WorkbenchCopy.scannerImport.storageFailed, WorkbenchCopy.auditImport.storageFailed];
check('no storage-full message sends the auditor to the control that removes every audit',
	spaceCopy.every(text => !text.includes(clearControlLabel)), spaceCopy.find(text => text.includes(clearControlLabel)));
check('the quota notice frees space one audit at a time, with Delete in All audits',
	allAuditsLabel !== '' && notice.includes(deleteControlLabel) && notice.includes(allAuditsLabel), notice);
check('the one-audit notice frees space with the screenshot control instead',
	oneAuditNotice.includes(removeScreenshotLabel) && !oneAuditNotice.includes(allAuditsLabel), oneAuditNotice);
// The screenshot remedy belongs to the store that holds the screenshots. This
// key holds the audit's text, where removing a screenshot frees a reference of
// a few bytes, so offering it here would send the auditor at the wrong control.
check('the quota notice offers no screenshot remedy for the store that no longer holds them',
	!/Remove screenshot/i.test(notice), notice);
check('the screenshot control the evidence notice names exists in the finding editor',
	removeScreenshotLabel !== '' && evidenceNotice.includes(removeScreenshotLabel));
check('the notices send the auditor to Back up now, not to Review and export in Final report',
	reviewExportLabel !== '' && reportSectionLabel !== ''
	&& [notice, oneAuditNotice, evidenceNotice, WorkbenchCopy.saveStatus.storageFull].every(text => !text.includes(reviewExportLabel) && !text.includes(reportSectionLabel)),
	[notice, oneAuditNotice, evidenceNotice, WorkbenchCopy.saveStatus.storageFull].find(text => text.includes(reviewExportLabel) || text.includes(reportSectionLabel)));
check('the evidence notice sends the auditor to the same backup control',
	evidenceNotice.includes(exportControlLabel), evidenceNotice);

// Rung 2 of the failure ladder: the store refused the blob, so the screenshot
// was kept in the audit record instead. Nothing was lost, and a notice that
// implied otherwise would have auditors re-capturing evidence they still have.
check('the evidence notice never claims the refused screenshot was lost',
	!/\b(lost|deleted|gone)\b/i.test(evidenceNotice.replace(/deletes this audit/, '')),
	evidenceNotice);
check('the evidence notice puts the export before the space-freeing instruction',
	orderedIn(evidenceNotice, exportControlLabel, removeScreenshotLabel), evidenceNotice);
check('the evidence notice keeps the house dash style',
	!/—/.test(evidenceNotice) && / – /.test(evidenceNotice), evidenceNotice);
check('the evidence notice avoids Latin abbreviations',
	!/\b(e\.g\.|i\.e\.|etc\.)/i.test(evidenceNotice), evidenceNotice);
check('the evidence notice states the remedy rather than the rationale',
	!/\bbecause\b/i.test(evidenceNotice) && !/\bso that\b/i.test(evidenceNotice), evidenceNotice);

// The pill is width-constrained and its accessible name is read in full.
check('the evidence pill label stays pill-sized',
	WorkbenchStorage.evidenceShortLabelFor('full').length <= 22,
	WorkbenchStorage.evidenceShortLabelFor('full'));
// Each remedy names Back up now, which stays on offer while storage needs
// attention.
check('the evidence pill name names the remedy',
	exportControlLabel !== '' && WorkbenchStorage.evidenceMessageFor('full').includes(exportControlLabel),
	WorkbenchStorage.evidenceMessageFor('full'));

// Refusal-only: an origin's IndexedDB budget is orders of magnitude larger
// than the audit, so a percentage of it would be dead copy. The store speaks
// when a write is actually refused and stays quiet otherwise.
check('the evidence store reports nothing until a write is refused',
	WorkbenchStorage.assessEvidence({}).level === 'ok'
	&& WorkbenchStorage.assessEvidence({}).message === ''
	&& !WorkbenchStorage.assessEvidence({}).shouldPromptCheckpoint);
check('a refused blob write raises the full state',
	WorkbenchStorage.assessEvidence({ writeFailed: true }).level === 'full'
	&& WorkbenchStorage.assessEvidence({ writeFailed: true }).shouldPromptCheckpoint);

// An auditor who reads "storage is full" and assumes the session is lost will
// close the tab on recoverable work.
check('the notice never claims saved data was lost',
	[notice, oneAuditNotice].every(text => !/\b(lost|deleted your|wiped|gone)\b/i.test(text)), notice);

// Export first, reclaim second. Reversed, the advice destroys the work it is
// meant to save.
check('the export instruction comes before the space-freeing instruction',
	orderedIn(notice, exportControlLabel, deleteControlLabel), notice);
check('the one-audit notice also puts the export first',
	orderedIn(oneAuditNotice, exportControlLabel, removeScreenshotLabel), oneAuditNotice);

// House style.
check('the notice uses spaced en dashes, not em dashes',
	!/—/.test(notice) && / – /.test(notice), notice);
check('the notice avoids Latin abbreviations', !/\b(e\.g\.|i\.e\.|etc\.)/i.test(notice), notice);
check('the notice states the remedy rather than the rationale',
	!/\bbecause\b/i.test(notice) && !/\bso that\b/i.test(notice) && !/\bnever silently\b/i.test(notice), notice);
check('the notice does not blame the auditor',
	!/\byou (?:have )?(?:used up|filled|exceeded)\b/i.test(notice), notice);

// ---------------------------------------------------------------------------
// The notice in the running Workbench
// ---------------------------------------------------------------------------

// Every refused write logs a warning from the save path. That warning is the
// behaviour under test, so it is expected here; forward everything else so a
// genuine console error still reaches the run.
const virtualConsole = new VirtualConsole();
let quotaWarnings = 0;
virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', (err && err.stack) || err));
['error', 'log', 'info'].forEach(level => virtualConsole.on(level, (...args) => console[level === 'log' ? 'log' : level](...args)));
virtualConsole.on('warn', (...args) => {
	if (args.some(arg => arg && arg.name === 'QuotaExceededError')) { quotaWarnings += 1; return; }
	console.warn(...args);
});

const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/', virtualConsole });
const { window } = dom;

// A localStorage stand-in that can be told to start refusing writes, the way a
// browser does once its per-origin budget is spent.
const store = new Map();
let refuseWrites = false;
const storageStub = {
	getItem: key => (store.has(key) ? store.get(key) : null),
	setItem: (key, value) => {
		if (refuseWrites) {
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
// Auto-save and backup intervals keep Node alive; neutralise them and exit
// explicitly at the end.
const realSetInterval = window.setInterval.bind(window);
window.setInterval = () => realSetInterval(() => {}, 1e9);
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

const region = window.document.getElementById('session-message-region');
const targetSelect = window.document.getElementById('audit-target');
check('the session-message region is present to carry the notice', !!region);
check('the audit-target control is available to drive a save', !!targetSelect);

// Saves are driven through the real interface, as the other Workbench smokes
// do, rather than by reaching into the application's scope.
let nextTarget = 'website';
function editAuditTarget() {
	nextTarget = nextTarget === 'website' ? 'application' : 'website';
	targetSelect.value = nextTarget;
	targetSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function banner() {
	return region.querySelector('.session-message');
}
function bannerText() {
	const el = banner();
	return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

// A quiet, successful save leaves the region alone.
editAuditTarget();
check('a successful save shows no storage notice', !banner(), bannerText());
check('the successful save really reached storage', store.has('a11yAuditData'));

// The refusal.
refuseWrites = true;
editAuditTarget();

const shown = banner();
check('a refused save shows the notice', !!shown, region.innerHTML.slice(0, 200));
// This page has no IndexedDB, so the browser keeps one audit and the banner
// is the one-audit notice.
check('the notice on screen is the catalogue copy, naming the export control',
	bannerText().includes(exportControlLabel) && bannerText().includes(oneAuditNotice.slice(0, 60)),
	bannerText());
check('the notice on screen names the space-freeing control',
	bannerText().includes(removeScreenshotLabel), bannerText());
check('the notice on screen is the whole catalogue copy',
	bannerText().includes(oneAuditNotice.replace(/\s+/g, ' ').trim()), bannerText());
// The notice's own action is the backup it names.
{
	const action = shown && shown.querySelector('.session-message-action');
	check('the notice offers Back up now as its action',
		!!action && action.textContent.trim() === WorkbenchCopy.saveStatus.backupNowAction, action ? action.textContent : 'no action');
}

// Announcement: the region is the single live region. A refused save is a
// failure, so the region interrupts for it, and the banner inside it must not
// nest a second live region, which double-announces in JAWS and NVDA.
check('the notice is announced at once',
	region.getAttribute('aria-live') === 'assertive', String(region.getAttribute('aria-live')));
check('the live region carries the alert role',
	region.getAttribute('role') === 'alert', String(region.getAttribute('role')));
check('the notice does not nest a second live region inside the region',
	shown && !shown.getAttribute('role') && !shown.getAttribute('aria-live'),
	shown && `role=${shown.getAttribute('role')} aria-live=${shown.getAttribute('aria-live')}`);

// Dismissible.
const dismiss = shown && shown.querySelector('.session-message-close');
check('the notice offers a dismiss control',
	!!dismiss && (dismiss.getAttribute('aria-label') || '').trim() !== '');

// Dedupe: auto-save fires on a timer, so the next refused write must not
// re-render the banner — a re-render re-announces it to a screen reader.
editAuditTarget();
editAuditTarget();
check('consecutive refused saves leave the same notice in place, not a new one',
	banner() === shown, 'the banner element was replaced, so the polite region re-announced');

// Dismissal is for this notice, not for the session: the next refused save has
// to say so again.
dismiss.dispatchEvent(new window.Event('click', { bubbles: true }));
check('dismissing removes the notice', !banner(), bannerText());
editAuditTarget();
check('the notice returns on the next refused save', !!banner() && banner() !== shown, bannerText());
check('the returned notice still names the export control',
	bannerText().includes(exportControlLabel), bannerText());

// Recovery.
refuseWrites = false;
editAuditTarget();
check('the notice clears once a save succeeds', !banner(), bannerText());
check('the successful save advanced the stored audit',
	(store.get('a11yAuditData') || '').includes(`"auditTarget":"${nextTarget}"`)
	|| (store.get('a11yAuditData') || '').includes(`"audit-target":"${nextTarget}"`),
	String(store.get('a11yAuditData')).slice(0, 160));

// The region holds one message at a time and is shared. A message posted by
// another surface must survive the storage state clearing, and must not be
// mistaken for the storage notice when the next write is refused.
region.innerHTML = '<div class="banner session-message success" role="status"><span>Audit JSON imported.</span></div>';
delete region.dataset.messageKey;
editAuditTarget();
check('a successful save leaves another surface\'s message alone',
	bannerText().includes('Audit JSON imported'), bannerText());

refuseWrites = true;
editAuditTarget();
check('a refused save replaces an unrelated message with the notice',
	bannerText().includes(exportControlLabel), bannerText());

// A run that stopped exercising the refusal path would pass every DOM check
// above by never having failed a save at all.
check('the run really drove refused writes through the save path', quotaWarnings >= 4, String(quotaWarnings));

window.close();
console.log(failures ? `\nFAILED (${failures})` : '\nStorage quota notice checks passed');
process.exit(failures ? 1 : 0);
