// Focused smoke test for application audits where page scope is optional.
//
// Run: node tests/js/smoke_application_optional_pages.js   (requires jsdom)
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
	projectDetails: {
		auditTarget: 'application',
		'audit-target': 'application',
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '01632 960003', methods: ['email', 'phone'] }],
		'project-title': 'Application optional pages smoke',
		'project-url': '',
		automatedTools: ['WAVE'],
	},
	samplePages: [],
	checklist: {
		'q-p2-keyboard-access': {
			answer: 'no',
			observed: 'Keyboard focus is lost after activating the command palette.',
			recommendation: 'Ensure keyboard focus remains visible and predictable after activation.',
		},
	},
	findings: [],
	elementInventory: {},
	followUpItems: [{ text: 'Ensure the command palette preserves focus.' }],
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

const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
const input = el => el.dispatchEvent(new window.Event('input', { bubbles: true }));
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
const tick = () => new Promise(r => setTimeout(r, 0));

function attachScreenshot() {
	const preview = document.getElementById('image-preview');
	preview.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
	preview.classList.remove('is-hidden');
}

(async () => {
	console.log('Application optional page scope');

	assert((document.querySelector('.sample-pages-hint')?.textContent || '') === window.WorkbenchCopy.projectDetails.samplePagesHintApplication, 'application setup explains URLs are optional');

	click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
	await tick(); await tick();
	assert(document.activeElement === document.getElementById('finding-tool'), 'application automated modal focuses the tool when no page is required');
	assert(!!document.getElementById('finding-page-label') && !document.getElementById('finding-page-label').querySelector('.req'), 'application automated finding labels affected page scope as optional');
	assert(document.getElementById('finding-page')?.required === false, 'application automated finding page select is not programmatically required');
	assert(!document.getElementById('finding-page-options')?.hasAttribute('aria-required'), 'the page group states its requirement through its label, never through aria-required, which its role cannot carry');
	assert((document.getElementById('finding-page-add-hint')?.textContent || '') === window.WorkbenchCopy.findingDialog.noPagesApplication, 'application add-page hint says pages are optional');

	document.getElementById('finding-description').value = 'Elements must meet minimum colour contrast ratio thresholds.';
	input(document.getElementById('finding-description'));
	document.querySelector('#finding-wcag-list .finding-list-fold').open = true;
	const criterion = Array.from(document.querySelectorAll('.finding-wcag-cb')).find(cb => /1\.4\.3/.test(cb.value));
	criterion.checked = true;
	change(criterion);
	attachScreenshot();
	document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

	const finding = stored().findings[0];
	assert(!!finding, 'application automated finding saves without affected page scope');
	assert(Array.isArray(finding.pages) && finding.pages.length === 0, 'application automated finding stores an empty page list when no scope is selected');
	assert(!document.getElementById('finding-page-error'), 'application automated finding does not show a required page error');

	click(document.getElementById('export-json-btn'));
	const modalText = document.querySelector('.validation-list')?.textContent || '';
	assert(!/Project URL is missing/i.test(modalText), 'application export review does not require a project URL');
	assert(!/No sample pages have been added/i.test(modalText), 'application export review does not require sample pages');
	assert(!/Missing page for/i.test(modalText), 'application export review does not require automated finding page scope');
	assert(!/Missing page reference/i.test(modalText), 'application export review does not require manual failure page references');
	assert(!/has no page reference/i.test(modalText), 'application export review does not require follow-up page references');
	document.querySelector('.modal-overlay:last-child [data-act="back"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
	click(document.querySelector('.follow-up-manager .fu-organise'));
	const followupOrganiser = document.querySelector('.followup-organiser-overlay');
	assert(!!followupOrganiser && !followupOrganiser.querySelector('.fu-pages, .page-tag'), 'application follow-up actions are never asked for pages');

	console.log(failures ? `\nFAILED (${failures})` : '\nAll application optional-page checks passed');
	process.exit(failures ? 1 : 0);
})();
