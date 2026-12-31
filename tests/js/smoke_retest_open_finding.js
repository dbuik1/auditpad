// why-test: bug – Open in the retest strip went nowhere for a finding logged by hand
// Proves: from the retest strip, Open puts focus on the finding itself, with
// everything around it open, for an automated finding, one logged by hand on
// one page, on every page, on no page or with no section recorded; on the
// check for a check; and Open next unverified check does the same.
//
// Run: node tests/js/smoke_retest_open_finding.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const ReportDocument = require('../../app/report-document.js');
const { bootWorkbench } = require('./helpers/boot-workbench.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const finding = (id, extra) => ({ id, section: 'manual', wcag: '1.4.1', description: `Invented problem ${id}`, images: [], ...extra });
const CHECK = 'q-p1-text-contrast';
const audit = {
	projectDetails: { 'project-title': 'Invented service', automatedTools: ['axe'] },
	samplePages: [{ id: 'home', name: 'Home' }, { id: 'news', name: 'News' }],
	checklist: { [CHECK]: { answer: 'no', pages: ['home'] } },
	findings: [
		finding(1, { section: 'p1-automated', tool: 'axe', pages: ['home'] }),
		finding(2, { pages: ['news'] }),
		finding(3, { pages: ['home', 'news'] }),
		finding(4, { pages: [] }),
		finding(5, { section: undefined, pages: ['home'] }),
		finding(6, { pages: ['site-wide'] }),
	],
	followUpItems: [],
};
audit.retest = { baseFailingCriteria: [], baseIssues: ReportDocument.retestIssueSnapshot(audit) };
const KINDS = { 1: 'an automated finding', 2: 'a finding logged by hand', 3: 'one on every page', 4: 'one on no page', 5: 'one with no section recorded', 6: 'one marked site-wide' };

const boot = data => bootWorkbench({ beforeScripts(win) {
	win.localStorage.setItem('a11yTutorialInvite', 'done');
	win.localStorage.setItem('a11yAuditData', JSON.stringify(data));
} });
const jsonTarget = button => JSON.parse(button.dataset.target);
const hiddenBy = node => {
	const closed = node.closest('.is-collapsed, .is-hidden, [hidden]');
	if (closed) return closed.className || closed.id || closed.tagName;
	for (let region = node.closest('details'); region; region = region.parentElement.closest('details')) if (!region.open) return region.className;
	return '';
};

const { document, close } = boot(audit);
const strip = document.querySelector('#retest-delta-strip');
const opens = () => [...strip.querySelectorAll('.retest-delta-details .review-fix-btn')];
for (const [id, kind] of Object.entries(KINDS)) {
	opens().find(button => String(jsonTarget(button).id) === id).click();
	const focused = document.activeElement;
	check(focused.dataset.findingId === id || focused.closest('.finding-item')?.dataset.findingId === id, `Open lands on ${kind}`, focused.outerHTML.slice(0, 160));
	check(!hiddenBy(focused), `and shows it: ${kind}`, hiddenBy(focused));
}
opens().find(button => jsonTarget(button).id === CHECK).click();
check(!!document.activeElement.closest('.checklist-item, .details-box')?.outerHTML.includes(CHECK), 'Open lands on a check', document.activeElement.outerHTML.slice(0, 160));
close();

const byHand = { ...audit, checklist: {}, findings: [audit.findings[1]] };
byHand.retest = { baseFailingCriteria: [], baseIssues: ReportDocument.retestIssueSnapshot(byHand) };
const next = boot(byHand);
next.document.querySelector('.retest-delta-head .review-fix-btn').click();
check(next.document.activeElement.dataset.findingId === '2', 'the shortcut to the next unverified issue lands on a finding logged by hand', next.document.activeElement.outerHTML.slice(0, 160));
next.close();

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
console.log('\nEvery Open in the retest strip lands on its issue.');
process.exit(0);
