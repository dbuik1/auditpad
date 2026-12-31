// Focused smoke test for the final-review share polish.
// Proves: the pre-export modal offers a copy-summary control that writes a
// short plain-text audit summary to the clipboard and announces the result,
// an email link that pre-fills a mailto subject and body without ever
// promising an attachment, a file-identity line naming the export's
// filename without the machine schema, and a download button naming the
// JSON file it writes.
//
// Run: node tests/js/smoke_export_share_summary.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-storage.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const vc = new VirtualConsole();
vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
let clipboardText = null;
window.navigator.clipboard = { writeText: text => { clipboardText = String(text); return Promise.resolve(); } };

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		'project-title': 'Customer Portal',
		'project-url': 'https://example.test',
		'audit-date': '2026-07-01',
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
	},
	samplePages: [{ id: 'pg-1', url: 'https://example.test', name: 'Home' }],
	checklist: { 'q-p1-color-only': { answer: 'no' }, 'q-p1-links-new-tab': { answer: 'yes', pages: ['pg-1'] } },
	findings: [
		{ id: 1, section: 'p1-automated', tool: 'axe', page: 'pg-1', pages: ['pg-1'], description: 'A control had no accessible name.', wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value', wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], images: [], screenshotState: 'not-required', severity: 'critical' },
		{ id: 2, section: 'p1-automated', tool: 'axe', page: 'pg-1', pages: ['pg-1'], description: 'A heading level was skipped.', wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships', wcagCriteria: [{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' }], images: [], screenshotState: 'not-required' },
		{ id: 3, section: 'p1-automated', tool: 'axe', page: 'pg-1', pages: ['pg-1'], description: 'A link had no discernible text.', wcag: '2.4.4', wcagText: '2.4.4 Link Purpose (In Context)', wcagCriteria: [{ wcag: '2.4.4', wcagText: '2.4.4 Link Purpose (In Context)' }], images: [], screenshotState: 'not-required' },
		{ id: 4, section: 'p2-keyboard', page: 'pg-1', pages: ['pg-1'], description: 'The menu closed when focus left it.', images: [] },
	],
	followUpItems: [{ id: 'fu-1', text: 'Fix the header contrast.', pages: ['site-wide'] }],
}));
window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));

window.document.getElementById('export-json-btn').click();
const overlay = window.document.querySelector('.final-review-overlay');
assert(!!overlay, 'the final audit review modal opens');

const identity = overlay.querySelector('.export-file-identity')?.textContent || '';
assert(identity.includes('Customer Portal Accessibility Evaluation Report') && identity.includes('.json'),
	'the file-identity line names the export filename');
assert(!/schema/i.test(identity) && !identity.includes('fettle-workbench-audit'),
	'the file-identity line leaves the machine schema name and version out');
const download = overlay.querySelector('[data-act="anyway"]');
const copy = window.WorkbenchCopy;
assert(download && download.textContent.trim() === copy.finalReview.downloadJson,
	'the download button names the JSON file it writes');

// Severity is optional: the final review counts the findings without one
// for information, and never turns that count into an export blocker.
const severityNote = overlay.querySelector('.report-severity-note')?.textContent || '';
assert(severityNote === copy.reportReadiness.severityUnset.replace('{unset}', '2').replace('{total}', '3'),
	'the final review counts the findings with no severity set');
assert(!Array.from(overlay.querySelectorAll('.validation-list li')).some(item => /severit/i.test(item.textContent || '')),
	'an unset severity is never listed as an export blocker or warning');

// The review counts each kind of result under its own label, logged
// findings included.
// The fixture holds 1 failed check, 3 automated findings and 1 logged
// finding, so those three counts sit in adjacent cells of their own.
const reviewCounts = Array.from(overlay.querySelectorAll('.audit-review-summary > div strong')).map(cell => cell.textContent);
assert(JSON.stringify(reviewCounts).includes('"1","3","1"'),
	'the review counts failed checks, automated findings and logged findings separately ' + JSON.stringify(reviewCounts));
const emailLink = overlay.querySelector('[data-act="email-summary"]');
assert(emailLink && emailLink.getAttribute('href').startsWith('mailto:?subject=Customer%20Portal'),
	'the email link pre-fills the report subject');
assert(decodeURIComponent(emailLink.getAttribute('href')).includes(copy.auditSummary.heading('Customer Portal')),
	'the email body carries the plain-text summary');

const copyButton = overlay.querySelector('[data-act="copy-summary"]');
copyButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
setTimeout(() => {
	assert(clipboardText !== null && clipboardText.includes(copy.auditSummary.heading('Customer Portal')),
		'the copy control writes the summary to the clipboard');
	// One sample page and one follow-up action: each count closes its own line.
	assert(clipboardText.split('\n').filter(line => /^[^:]+: 1$/.test(line)).length >= 2,
		'the summary counts the audit content');
	assert(clipboardText.includes(copy.resultBreakdown({ failedChecks: 1, automated: 3, logged: 1 })),
		'the summary names what each count measures, logged findings included ' + JSON.stringify(clipboardText));
	assert((overlay.querySelector('.audit-share-status')?.textContent || '') === copy.finalReview.summaryCopied,
		'the result is announced in the status line');
	window.close();
	if (failures) {
		console.error(`${failures} share-summary smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll share-summary smoke checks passed.');
	process.exit(0);
}, 50);
