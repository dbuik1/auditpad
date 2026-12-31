// Focused smoke test for report page-scope preservation before JSON export.
// Proves: all-current-page scopes for failing checklist answers, automated
// findings and follow-up items stay as individual page ids in JSON, so adding
// a later sample page cannot accidentally overclaim Site-wide coverage. Also
// proves a follow-up action materialised from a source recommendation exports the
// source's own pages, which is the only way pages reach a follow-up item now
// that nothing asks the auditor for them.
//
// Run: node tests/js/smoke_export_page_scopes.js   (requires jsdom)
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
const auditSchema = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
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

let exportedJSON = '';
const NativeBlob = window.Blob;
window.Blob = function(parts, options) {
	exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
	return new NativeBlob(parts, options);
};
window.URL.createObjectURL = () => 'blob:export-smoke';
window.URL.revokeObjectURL = () => {};

const screenshot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		'project-title': 'Export scope smoke',
		'project-url': 'https://example.test',
		automatedTools: ['axe'],
	},
	samplePages: [
		{ id: 'home', name: 'Home', url: 'https://example.test' },
		{ id: 'form', name: 'Request form', url: 'https://example.test/request' },
		{ id: 'help', name: 'Help', url: 'https://example.test/help' },
	],
	checklist: {
		'q-p2-keyboard-access': {
			answer: 'no',
			pages: ['home', 'form', 'help'],
			observed: 'The custom filter chip cannot be activated from the keyboard.',
			recommendation: 'Ensure the filter chip is implemented as a native button.',
		},
	},
	findings: [{
		id: 101,
		section: 'p1-automated',
		wcag: '2.1.1',
		wcagText: '2.1.1 Keyboard',
		wcagCriteria: [{ wcag: '2.1.1', wcagText: '2.1.1 Keyboard' }],
		description: 'Keyboard event handler reported on every sample page.',
		image: screenshot,
		page: 'home',
		pages: ['home', 'form', 'help'],
		tool: 'axe',
	}],
	elementInventory: {},
	followUpItems: [{ text: 'Ensure keyboard support works across the shared filter component.', pages: ['home', 'form', 'help'] }],
}));

window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
window.eval(workbenchQuestionPack);
window.eval(workbenchEvidence);

window.eval(auditSchema);

window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));

console.log('Export page-scope preservation');
click(document.getElementById('export-json-btn'));
assert(!!document.querySelector('.final-review-overlay .modal'), 'export opens the final review modal before creating JSON');
click(document.querySelector('.final-review-overlay [data-act="anyway"]'));

const exported = exportedJSON ? JSON.parse(exportedJSON) : null;
assert(!!exported, 'export JSON payload is captured');
assert(exported?.schema === 'fettle-workbench-audit' && exported?.schemaVersion === 1, 'export JSON declares the whole-audit schema contract');
assert(JSON.stringify(exported?.checklist?.['q-p2-keyboard-access']?.pages) === JSON.stringify(['home', 'form', 'help']), 'failing checklist answers tagged to every sample page export as individual pages');
assert(JSON.stringify(exported?.findings?.[0]?.pages) === JSON.stringify(['home', 'form', 'help']), 'automated findings tagged to every sample page export as individual pages');
assert(exported?.findings?.[0]?.page === 'home', 'automated finding legacy page field keeps the first selected page');
assert(JSON.stringify(exported?.followUpItems?.[0]?.pages) === JSON.stringify(['home', 'form', 'help']), 'follow-up items tagged to every sample page export as individual pages');

const carried = (exported?.followUpItems || []).find(it => /native button/.test(it.text || ''));
assert(!!carried, 'the failing check materialises its own follow-up action before export');
assert(JSON.stringify(carried?.pages) === JSON.stringify(['home', 'form', 'help']), 'a materialised follow-up action exports the pages carried from its source');
assert(JSON.stringify(carried?.sourceRecommendations) === JSON.stringify(['q-p2-keyboard-access']), 'a materialised follow-up action exports the source behind it');

console.log(failures ? `\nFAILED (${failures})` : '\nAll export page-scope preservation checks passed');
process.exit(failures ? 1 : 0);
