// Focused smoke test for the guided Assistive Technology stage as a
// generalised scan. Proves: the tool-neutral screen-reader checks render
// together, the brand-specific clusters are gated and opt-in, page
// recommendations use the element inventory, answers sync to the shared
// checklist/linear mode, and the form-error revisit card remains after the
// scan.
//
// Run: node tests/js/smoke_assistive_tech_scan.js   (requires jsdom)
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
		{ id: 'search', name: 'Search results', url: 'https://example.test/search' },
		{ id: 'data', name: 'Data table', url: 'https://example.test/data' },
	],
	checklist: {
		'q-p2-error-identification': { answer: 'no', pages: ['search'] },
	},
	findings: [],
	elementLog: [],
	elementInventory: {
		search: ['search'],
		tables: ['data'],
		tooltips: ['home'],
		custom: ['search'],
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

const SR_CORE = ['q-p4-jaws-read-all', 'q-p4-jaws-logical-order', 'q-p4-jaws-recognise-elements', 'q-p4-jaws-headings', 'q-p4-jaws-links'];
const SR_TOOLTIPS = ['q-p4-jaws-tooltips'];
// The tool-free structure and naming cluster: four 1.3.1 markup checks plus
// label in name (2.5.3), name, role and value (4.1.2) and descriptive
// headings and labels (2.4.6).
const STRUCTURE = ['q-p4-heading-markup', 'q-p4-list-markup', 'q-p4-table-headers', 'q-p4-landmarks', 'q-p4-label-in-name', 'q-p4-name-role-value', 'q-p4-descriptive-headings-labels'];
// Voice control is the one brand-specific cluster left in the neutral
// default; the Read&Write checks ship in the organisation question pack.
const DRAGON = ['q-p4-dragon-navigation', 'q-p4-dragon-activate-links', 'q-p4-dragon-dictation'];
// The screen-reader checks are tool-neutral and always run; the brand-specific
// cluster is opt-in from the neutral default.
const ALL_VISIBLE = SR_CORE.concat(STRUCTURE, SR_TOOLTIPS);

const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
const card = () => document.getElementById('guided-card');
const row = id => card().querySelector(`.vs-row[data-question-id="${id}"]`);
const answer = (id, val) => {
	const r = card().querySelector(`input[name="vs-${id}"][value="${val}"]`);
	r.checked = true;
	r.dispatchEvent(new window.Event('change', { bubbles: true }));
};

console.log('Assistive Technology scan stage');

click(document.getElementById('tab-guided'));
const atChip = document.querySelector('.phase-chip[data-stage-id="at"]');
assert(!!atChip, 'an Assistive tech phase chip is present in guided mode');
click(atChip);

assert(!!card().querySelector('.scan-recommendation ul'), 'the scan shows assistive-technology page recommendations');
assert(/Search results/i.test(card().textContent) && /Data table/i.test(card().textContent), 'recommendations list pages from the element inventory');
assert(SR_CORE.every(id => !!row(id)), 'the tool-neutral screen-reader checks render together as scan rows');
assert(SR_TOOLTIPS.every(id => !!row(id)), 'the tooltip-announcement cluster is on by default');
assert(STRUCTURE.every(id => !!row(id)), 'the structure and naming checks render alongside them, needing no tool');
assert(DRAGON.every(id => !row(id)), 'the brand-specific AT cluster is off in a fresh default audit');
assert(!card().querySelector('.vs-elements') && !card().querySelector('.el-row'), 'the visual-only page-element logger is not shown in the Assistive tech scan');
assert(!!card().querySelector('.vs-gate[data-cluster="dragon"]'), 'Dragon checks have a gate toggle');
assert(!!card().querySelector('#vs-log-finding'), 'a "log a finding" button is present');

click(card().querySelector('.vs-gate[data-cluster="dragon"]'));
assert(DRAGON.every(id => !!row(id)), 'turning the Dragon gate on brings the Dragon checks in');
click(card().querySelector('.vs-gate[data-cluster="dragon"]'));
assert(DRAGON.every(id => !row(id)) && SR_CORE.every(id => !!row(id)) && STRUCTURE.every(id => !!row(id)), 'turning the Dragon gate off hides Dragon checks and keeps the screen-reader and structure checks');

answer('q-p4-jaws-recognise-elements', 'no');
assert(window.JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist['q-p4-jaws-recognise-elements'].answer === 'no', 'a failing AT answer is persisted to the shared checklist');
assert(!row('q-p4-jaws-recognise-elements').querySelector('.vs-fail-extra').classList.contains('is-hidden'), 'a failing AT answer reveals the notes/page-picker extras');
const linearRadio = document.querySelector('input[name="q-p4-jaws-recognise-elements"][value="no"]');
assert(linearRadio && linearRadio.checked, 'the AT answer is mirrored onto the linear-mode radio');

assert(!atChip.classList.contains('is-done'), 'the Assistive tech chip is not done while visible checks remain unanswered');
ALL_VISIBLE.forEach(id => answer(id, 'yes'));
assert(atChip.classList.contains('is-done'), 'the Assistive tech chip is marked done once every visible scan check is answered');

click(document.getElementById('guided-next'));
assert(!!card().querySelector('.revisit-list'), 'the screen-reader form-error revisit card remains after the scan');
assert([...card().querySelectorAll('.rv-meta')].some(meta => /\bNO\b/.test(meta.textContent) && meta.textContent.includes('Search results')), 'the revisit card still shows the Forms-stage answer and page context');
// The revisit holds the four form-error checks a screen-reader pass can
// inform; error contrast is checked once, at its own Forms check.
assert(card().querySelectorAll('.revisit-list li').length === 4, 'the revisit card lists four form-error checks');
assert(!/4\.5:1 contrast ratio/.test(card().querySelector('.revisit-list').textContent), 'the revisit card leaves error contrast out');

console.log(failures ? `\nFAILED (${failures})` : '\nAll assistive-tech scan checks passed');
process.exit(failures ? 1 : 0);
