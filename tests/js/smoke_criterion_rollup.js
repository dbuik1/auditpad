// Focused smoke test for the Workbench as the reporting home:
// the criterion status roll-up — instance evidence, answers and mapped
// automated findings, rolled up per report criterion with "unresolved" as an
// honest third state — in its home inside the final audit review, beside the
// grouped readiness warnings, as a disclosure that opens on request. Also
// the Guided-mode signpost to the Auditpad Scanner and the Scanner-first
// import button label.
//
// Run: node tests/js/smoke_criterion_rollup.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM } = require('jsdom');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');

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

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
const { window } = dom;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
process.on('unhandledRejection', () => {});

// Seed: one failing keyboard answer, one passing links answer, and one
// automated finding mapped to 1.1.1 (→ the non-text-content criterion)
// whose mapped questions are unanswered — the "unreflected" case.
const seed = {
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Team', email: 'team@example.test', phone: '', other: '', methods: ['email'] }],
		'project-title': 'Roll-up smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
	checklist: {
		'q-p2-keyboard-access': { answer: 'no' },   // failOn 'no' → failing
		'q-p1-links-new-tab': { answer: 'no' },     // failOn 'yes' → passing (area 6 has other unanswered checks)
	},
	findings: [{
		id: 1,
		section: 'p1-automated',
		tool: 'axe',
		description: 'Images have no alt text.',
		wcag: '1.1.1',
		wcagText: '1.1.1 Non-text Content',
		wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		page: 'home',
		pages: ['home'],
		image: 'data:image/png;base64,AAAA',
	}],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};
window.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
window.localStorage.setItem('a11yLinearWorkspacePreset', 'balanced');

window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
['workbench-settings.js', 'workbench-settings-screen.js', 'workbench-settings-ai.js'].forEach(name => window.eval(fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')));
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);

window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

const doc = window.document;

console.log('Criterion status roll-up (3.6f)');

function openFinalReview() {
	doc.getElementById('export-json-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
	return doc.querySelector('.final-review-overlay');
}

function closeFinalReview(overlay) {
	overlay.querySelector('[data-act="back"]').dispatchEvent(new window.Event('click', { bubbles: true }));
}

assert(!doc.querySelector('#audit-form .criterion-rollup'),
	'the Final Report section no longer carries the roll-up');

let review = openFinalReview();
assert(!!review, 'the export action opens the final audit review');
const disclosure = review.querySelector('.final-review-rollup');
assert(!!disclosure && disclosure.tagName === 'DETAILS',
	'the roll-up sits in the review as the suite\'s one disclosure');
assert(!!disclosure && !disclosure.hasAttribute('open'),
	'the roll-up starts closed, so the grouped warnings stay first');
assert(!!disclosure && (disclosure.querySelector('summary')?.textContent || '').trim() !== '',
	'the disclosure row has a name');
assert(!!review.querySelector('.validation-list-grouped, .validation-list, .audit-review-summary'),
	'the roll-up joins the grouped readiness warnings rather than replacing them');

const rows = Array.from(review.querySelectorAll('.criterion-rollup .status-row-item'));
assert(rows.length === 13, `one row per manual report area (${rows.length} rows)`);

function rowFor(labelPart) {
	return rows.find(r => (r.querySelector('.status-row-title')?.textContent || '').includes(labelPart));
}

// A row's meta opens with its answered and total check counts; a partly
// answered criterion has some checks answered and some not.
const answeredOf = row => {
	const match = /^(\d+) of (\d+)\b/.exec(row.querySelector('.status-row-meta').textContent);
	return match ? { answered: Number(match[1]), total: Number(match[2]) } : { answered: NaN, total: NaN };
};
const partlyAnswered = row => (counts => counts.answered > 0 && counts.answered < counts.total)(answeredOf(row));

const keyboardRow = rowFor('Keyboard access and focus');
assert(!!keyboardRow && keyboardRow.classList.contains('is-fail'),
	'a failing answer rolls its criterion up as Failing');

const linksRow = rowFor('6. Links, buttons and navigation');
assert(!!linksRow && linksRow.classList.contains('is-neutral') && partlyAnswered(linksRow),
	'one passing answer among unanswered checks reads Partly answered, never Passing');

const nonTextRow = rowFor('1. Images and non-text content');
assert(!!nonTextRow && nonTextRow.classList.contains('is-neutral') && answeredOf(nonTextRow).answered === 0,
	'an unanswered criterion is Unresolved – the honest third state');
assert((nonTextRow.querySelector('.status-row-meta').textContent.split(', ')[1] || '').startsWith('1 '),
	'the mapped automated finding counts as instance evidence on its criterion');
assert(!!nonTextRow.querySelector('.status-row-note'),
	'automated evidence with no failing answer carries the not-yet-reflected note');
assert(!keyboardRow.querySelector('.status-row-note'),
	'a failing criterion does not repeat the unreflected note');

// A hidden sub-question must not hold its criterion at Partly answered:
// q-p1-links-underlined only counts once q-p1-links-meaningful fails.
const summaryLine = review.querySelector('.criterion-rollup .status-row-summary-line');
assert(!!summaryLine && /failing/.test(summaryLine.textContent), 'the roll-up opens with a totals line');

// Re-derived on every review: answer through the real Linear radio so the
// change flows down the app's own form-change path, then reopen.
closeFinalReview(review);
const keyboardRadio = doc.querySelector('input[name="q-p2-keyboard-access"][value="yes"]');
assert(!!keyboardRadio, 'the keyboard check renders its answer radios (precondition)');
keyboardRadio.checked = true;
keyboardRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
review = openFinalReview();
const keyboardRowAfter = Array.from(review.querySelectorAll('.criterion-rollup .status-row-item'))
	.find(r => (r.querySelector('.status-row-title')?.textContent || '').includes('Keyboard access and focus'));
assert(keyboardRowAfter && keyboardRowAfter.classList.contains('is-neutral') && partlyAnswered(keyboardRowAfter),
	'changing the failing answer to passing re-derives the roll-up');
closeFinalReview(review);

console.log('The workspace no longer offers it');
// The preset lives on Settings › Audit screen, so drive it from there.
function setWorkspacePreset(value) {
	openSettingsPage(doc, 'screen');
	const select = doc.getElementById('field-preset');
	select.value = value;
	select.dispatchEvent(new window.Event('change', { bubbles: true }));
	closeSettings(doc);
}
setWorkspacePreset('barebones');
assert(doc.getElementById('linear-mode-container').dataset.linearShowCriterionRollup === undefined,
	'the roll-up is no longer a workspace component a preset can turn off');
openSettingsPage(doc, 'screen');
const componentToggles = Array.from(doc.querySelectorAll('.linear-workspace-component-toggle'));
assert(componentToggles.length > 0 && !componentToggles.some(cb => cb.value === 'criterionRollup'),
	`Settings › Audit screen offers no roll-up row (${componentToggles.length} components)`);
closeSettings(doc);
setWorkspacePreset('balanced');
assert(!!openFinalReview().querySelector('.criterion-rollup .status-row-item'),
	'the review still carries the roll-up under every preset');
closeFinalReview(doc.querySelector('.final-review-overlay'));

console.log('Scanner-first signposting');
// Guided shows only what Guided uses; the Scanner is reached from Tools.
assert(!/Auditpad Scanner/.test(doc.getElementById('guided-mode-container').textContent),
	'Guided mode carries no Scanner signpost above the card');
assert(/\bScanner\b/.test(doc.getElementById('import-scanner-btn').textContent),
	'the merge-import header action names the Scanner');

console.log(failures ? `\nFAILED (${failures})` : '\nAll criterion roll-up checks passed');
process.exit(failures ? 1 : 0);
