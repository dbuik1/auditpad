// Focused smoke test for the guided Forms stage as a generalised scan.
// Proves: the stage is a single scan, recommends pages with logged forms,
// gates all form checks behind the natural "forms present" toggle, syncs
// answers to the shared checklist/linear mode, and marks done once all visible
// form checks are answered.
//
// Run: node tests/js/smoke_forms_scan.js   (requires jsdom)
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
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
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
		{ id: 'apply', name: 'Application form', url: 'https://example.test/apply' },
	],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: { forms: ['apply'] },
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

// The forms cluster is 13 checks: the nine it has always carried plus the
// four WCAG 2.2 AA additions — visible labels and instructions (3.3.2),
// status messages (4.1.3), no context change on input (3.2.2) and error
// prevention for committing submissions (3.3.4). Browser spellcheck moved
// to the organisation question-pack layer.
const FORM_IDS = [
	'q-p2-visible-labels',
	'q-p2-error-identification',
	'q-p2-error-location',
	'q-p2-error-suggestions',
	'q-p2-error-presentation',
	'q-p2-error-contrast',
	'q-p2-status-messages',
	'q-p2-context-on-input',
	'q-p2-error-prevention',
	'q-p2-redundant-entry',
	'q-p2-input-purpose',
	'q-p2-auth',
	'q-p2-time-limits',
];

const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
const card = () => document.getElementById('guided-card');
const row = id => card().querySelector(`.vs-row[data-question-id="${id}"]`);
const answer = (id, val) => {
	const r = card().querySelector(`input[name="vs-${id}"][value="${val}"]`);
	r.checked = true;
	r.dispatchEvent(new window.Event('change', { bubbles: true }));
};

console.log('Forms scan stage');

click(document.getElementById('tab-guided'));
const formsChip = document.querySelector('.phase-chip[data-stage-id="forms"]');
assert(!!formsChip, 'a Forms phase chip is present in guided mode');
click(formsChip);

assert(/Application form/i.test(card().textContent), 'the recommendation lists pages where forms were logged');
assert(FORM_IDS.every(id => !!row(id)), 'all form checks render together as scan rows');
assert(!!card().querySelector('.vs-gate[data-cluster="forms"]'), 'the Forms scan has a natural forms-present gate');
assert(!card().querySelector('.vs-elements') && !card().querySelector('.el-row'), 'the visual-only element logger is not shown in the Forms scan');

click(card().querySelector('.vs-gate[data-cluster="forms"]'));
assert(FORM_IDS.every(id => !row(id)), 'turning the forms gate off hides all form checks');
click(card().querySelector('.vs-gate[data-cluster="forms"]'));
assert(FORM_IDS.every(id => !!row(id)), 'turning the forms gate back on restores all form checks');

answer('q-p2-error-identification', 'no');
assert(window.JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['q-p2-error-identification'].answer === 'no', 'a failing Forms answer is persisted to the shared checklist');
assert(!row('q-p2-error-identification').querySelector('.vs-fail-extra').classList.contains('is-hidden'), 'a failing Forms answer reveals notes/page-picker extras');
const linearRadio = document.querySelector('input[name="q-p2-error-identification"][value="no"]');
assert(linearRadio && linearRadio.checked, 'the Forms answer is mirrored onto the linear-mode radio');

assert(!formsChip.classList.contains('is-done'), 'the Forms chip is not done while visible checks remain unanswered');
FORM_IDS.forEach(id => answer(id, 'yes'));
assert(formsChip.classList.contains('is-done'), 'the Forms chip is marked done once every visible form check is answered');

console.log(failures ? `\nFAILED (${failures})` : '\nAll forms-scan checks passed');
process.exit(failures ? 1 : 0);
