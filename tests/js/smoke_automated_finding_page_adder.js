// Focused smoke test for adding sample pages from the Linear automated finding modal.
//
// Run: node tests/js/smoke_automated_finding_page_adder.js   (requires jsdom)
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
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '01632 960003', methods: ['email', 'phone'] }],
		'project-title': 'Automated page adder smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [],
	checklist: {},
	findings: [],
	elementInventory: {},
	followUpItems: [{ text: 'Review automated scope', pages: ['site-wide'] }],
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
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
	console.log('Automated finding page adder');

	click(document.querySelector('#finding-list-p1-automated + .add-finding-btn'));
	await tick(); await tick();

	assert(!document.getElementById('finding-page-add').classList.contains('is-hidden'), 'linear automated finding modal shows the add-page prompt');
	assert(document.getElementById('finding-page-add-hint').textContent === window.WorkbenchCopy.findingDialog.noPagesSite, 'empty sample prompt tells the user to add a page');
	assert(document.getElementById('finding-page-options').innerHTML === '', 'empty affected-page checkbox container has no placeholder content');
	assert(!/Add sample pages in Project details before logging page-specific findings/i.test(document.getElementById('finding-form').textContent), 'empty sample page guidance is not duplicated above the add-page controls');
	assert(document.activeElement === document.getElementById('finding-page-add-name'), 'modal focuses the page-name field when no pages exist');

	document.getElementById('finding-page-add-name').value = 'Audit home';
	input(document.getElementById('finding-page-add-name'));
	document.getElementById('finding-page-add-url').value = 'https://example.test/';
	input(document.getElementById('finding-page-add-url'));
	click(document.getElementById('finding-page-add-btn'));

	const page = stored().samplePages[0];
	assert(!!page && page.name === 'Audit home', 'page added from the automated finding modal is persisted');
	assert(document.querySelector(`.finding-page-cb[value="${page.id}"]`)?.checked, 'newly added page is selected for the finding');
	assert(document.getElementById('finding-page-add-status').textContent.includes('Audit home'), 'page-adder status confirms the new page selection');

	console.log(failures ? `\nFAILED (${failures})` : '\nAll automated finding page-adder checks passed');
	process.exit(failures ? 1 : 0);
})();
