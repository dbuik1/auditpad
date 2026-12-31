// Focused smoke test for the keyboard stage as a generalised multi-check "scan"
// (mirrors the visual scan). Proves: the navigation checks always show, the
// interactive-content cluster is gated and toggles, the visual-only element logger
// is absent, answering a check syncs to the shared checklist and linear mode, and
// the stage chip marks "done" once every shown check is answered.
//
// Run: node tests/js/smoke_keyboard_scan.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

const vc = new VirtualConsole();
vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;
const { document } = window;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: { browsers: [] },
	samplePages: [
		{ id: 'home', name: 'Homepage', url: 'https://example.test/' },
		{ id: 'apply', name: 'Apply form', url: 'https://example.test/apply' },
		{ id: 'widgets', name: 'Widget page', url: 'https://example.test/widgets' },
	],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {
		forms: ['apply'],
		custom: ['widgets'],
	},
}));

window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);


window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

// Navigation is 8 checks: the five it has always carried plus focus not
// obscured (2.4.11), no context change on focus (3.2.1) and character-key
// shortcuts (2.1.4). Interactive gains flashing (2.3.1). Pointer is a new
// always-on cluster: pointer gestures (2.5.1), pointer cancellation (2.5.2)
// and target size (2.5.8).
const NAV = ['q-p2-keyboard-access', 'q-p2-keyboard-trap', 'q-p2-focus-order', 'q-p2-focus-visible', 'q-p2-skip-link', 'q-p2-focus-not-obscured', 'q-p2-context-on-focus', 'q-p2-char-key-shortcuts'];
const INTERACTIVE = ['q-p2-tooltips', 'q-p2-moving-content', 'q-p2-flashing', 'q-p2-drag'];
const POINTER = ['q-p2-pointer-gestures', 'q-p2-pointer-cancellation', 'q-p2-target-size'];
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
const card = () => document.getElementById('guided-card');
const row = id => card().querySelector(`.vs-row[data-question-id="${id}"]`);
const answer = (id, val) => {
	const r = card().querySelector(`input[name="vs-${id}"][value="${val}"]`);
	r.checked = true;
	r.dispatchEvent(new window.Event('change', { bubbles: true }));
};

console.log('Keyboard scan stage');

// Enter guided mode and jump to the keyboard stage.
click(document.getElementById('tab-guided'));
const kbChip = document.querySelector('.phase-chip[data-stage-id="keyboard"]');
assert(!!kbChip, 'a keyboard phase chip is present in guided mode');
click(kbChip);

// 1) Structure: navigation always shown, interactive shown by default, no element logger.
assert(NAV.every(id => !!row(id)), 'all five keyboard-navigation checks render as scan rows');
assert(INTERACTIVE.every(id => !!row(id)), 'interactive-content checks render (gated cluster on by default)');
assert(POINTER.every(id => !!row(id)), 'pointer and touch checks render as an always-on cluster');
assert(!card().querySelector('.vs-elements') && !card().querySelector('.el-row'), 'the visual-only page-element logger is not shown in the keyboard scan');
assert(!!card().querySelector('#vs-log-finding'), 'a "log a finding" button is present');
const logFinding = card().querySelector('#vs-log-finding');
assert(/^[A-Za-z ]+$/.test(logFinding.textContent.trim()), 'the button is named by its words alone');
assert(logFinding.firstElementChild?.tagName.toLowerCase() === 'svg'
	&& logFinding.firstElementChild.getAttribute('aria-hidden') === 'true',
	'a decorative camera icon leads the button rather than a character glyph');
assert(!!card().querySelector('.vs-gate[data-cluster="interactive"]'), 'the interactive-content cluster has a gate toggle');
assert(/Apply form/i.test(card().textContent) && /Widget page/i.test(card().textContent), 'recommendations list pages with keyboard-sensitive logged elements');

// 2) Gating: toggling the interactive cluster off hides its checks, back on shows them.
click(card().querySelector('.vs-gate[data-cluster="interactive"]'));
assert(INTERACTIVE.every(id => !row(id)) && NAV.every(id => !!row(id)) && POINTER.every(id => !!row(id)), 'turning the gate off hides interactive checks but keeps navigation and pointer checks');
click(card().querySelector('.vs-gate[data-cluster="interactive"]'));
assert(INTERACTIVE.every(id => !!row(id)), 'turning the gate back on restores the interactive checks');

// 3) Answering a check writes to the shared checklist, reveals the fail extras, and syncs linear mode.
answer('q-p2-keyboard-access', 'no');
assert(window.JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['q-p2-keyboard-access'].answer === 'no', 'a "no" answer is persisted to the shared checklist');
assert(!row('q-p2-keyboard-access').querySelector('.vs-fail-extra').classList.contains('is-hidden'), 'a failing answer reveals the notes/page-picker extras');
const linearRadio = document.querySelector('input[name="q-p2-keyboard-access"][value="no"]');
assert(linearRadio && linearRadio.checked, 'the answer is mirrored onto the linear-mode radio');

// 4) The stage chip marks "done" only once every shown check is answered.
assert(!kbChip.classList.contains('is-done'), 'the keyboard chip is not done while checks remain unanswered');
NAV.concat(INTERACTIVE, POINTER).forEach(id => answer(id, 'yes'));
assert(kbChip.classList.contains('is-done'), 'the keyboard chip is marked done once every shown check is answered');

console.log(failures ? `\nFAILED (${failures})` : '\nAll keyboard-scan checks passed');
process.exit(failures ? 1 : 0);
