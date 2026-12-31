/* Smoke test: one count of the audit's results, and the Summary's state.

   Proves:
     - FettleReportReadiness.resultCounts splits results into failed checks,
       automated findings and findings logged by hand, with their total;
     - WorkbenchCopy.resultBreakdown says what each count measures and
       leaves out a kind with none; the findings list confirmation, the
       summary queue's progress and the Summary job's line read from it;
     - FettleReportReadiness.summaryStatus is complete only when summary
       text exists and every item to cover is covered; in progress while
       text exists or anything is covered; otherwise not started;
     - in the Workbench, the HTML report says a failing advisory check fails
       no WCAG criterion, from the category the export's snapshot carries,
       and links the contact email.

   Run: node tests/js/smoke_result_counts.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench');

const Readiness = require(path.join(ROOT, 'app', 'report-readiness.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const { REPORT_COPY } = require(path.join(ROOT, 'app', 'report-document.js'));

// The counts a line prints, in the order it prints them.
const numbersIn = text => (String(text).match(/\d+/g) || []).join(',');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

console.log('Result counts');
const findings = [
	{ id: 1, section: 'p1-automated' },
	{ id: 2, section: 'p1-automated' },
	{ id: 3, section: 'p2-keyboard' },
	null,
];
const counts = Readiness.resultCounts({ failedChecks: [{ qId: 'a' }, { qId: 'b' }, { qId: 'c' }], findings });
check('failed checks, automated and logged findings are counted apart, with their total',
	JSON.stringify(counts) === JSON.stringify({ failedChecks: 3, automated: 2, logged: 1, total: 6 }), JSON.stringify(counts));
check('a count of failed checks is taken as given', Readiness.resultCounts({ failedChecks: 4 }).total === 4);
check('nothing to count counts nothing', JSON.stringify(Readiness.resultCounts()) === JSON.stringify({ failedChecks: 0, automated: 0, logged: 0, total: 0 }));

check('the breakdown names each kind it counts',
	numbersIn(WorkbenchCopy.resultBreakdown(counts)) === '3,2,1', WorkbenchCopy.resultBreakdown(counts));
check('a kind with none is left out',
	numbersIn(WorkbenchCopy.resultBreakdown({ failedChecks: 1, automated: 0, logged: 0, total: 1 })) === '1');
check('no results reads as none', (none => !!none && numbersIn(none) === '')(WorkbenchCopy.resultBreakdown({ failedChecks: 0, automated: 0, logged: 0, total: 0 })));
check('the findings list confirmation counts its rows by kind and names the next step',
	WorkbenchCopy.reportExports.csvSaved(counts).includes(WorkbenchCopy.resultBreakdown(counts)) && numbersIn(WorkbenchCopy.reportExports.csvSaved(counts)) === '6,3,2,1',
	WorkbenchCopy.reportExports.csvSaved(counts));
check('the summary queue says how much of it is covered, by kind',
	(line => line.includes(WorkbenchCopy.resultBreakdown({ failedChecks: 19, automated: 0, logged: 0, total: 19 })) && numbersIn(line) === '0,19,19')(WorkbenchCopy.summaryQueue.progress(0, { failedChecks: 19, automated: 0, logged: 0, total: 19 })));

console.log('Summary status');
const status = source => Readiness.summaryStatus(source);
check('text with every item covered is complete', status({ present: true, toCover: 3, covered: 3 }).status === 'complete');
check('text with nothing to cover is complete', status({ present: true, toCover: 0, covered: 0 }).status === 'complete');
const partial = status({ present: true, toCover: 19, covered: 0 });
check('text with items not covered is in progress, and counts them', partial.status === 'in-progress' && partial.notCovered === 19);
check('coverage without text is in progress', status({ present: false, toCover: 2, covered: 1 }).status === 'in-progress');
check('no text and nothing covered is not started', status({ present: false, toCover: 2, covered: 0 }).status === 'not-started');
check('covered never exceeds the items to cover', status({ present: true, toCover: 1, covered: 5 }).notCovered === 0);
check('the Summary job names what is not covered beside what is written',
	numbersIn(WorkbenchCopy.taskList.summaryMeta(1, 19)) === '1,19'
	&& numbersIn(WorkbenchCopy.taskList.summaryMeta(2, 0)) === '2'
	&& !!WorkbenchCopy.taskList.summaryMeta(0, 0) && numbersIn(WorkbenchCopy.taskList.summaryMeta(0, 0)) === '');

(async () => {
	console.log('The Workbench report');
	const audit = {
		projectDetails: {
			'project-title': 'Invented Counts Service',
			'project-url': 'https://example.invalid/',
			browsers: ['Chrome'],
			contacts: [{ name: 'Sam Example', email: 'sam@example.invalid', methods: ['email'] }],
		},
		samplePages: [{ id: 'p-home', name: 'Home', url: 'https://example.invalid/' }],
		checklist: {
			'q-p1-links-new-tab': { answer: 'yes', pages: ['p-home'], observed: 'The guide link opened a new tab without saying so.' },
		},
		findings: [],
		followUpItems: [],
		preferences: {},
	};
	const booted = bootWorkbench({ beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(audit)); } });
	const { window } = booted;
	const blobs = [];
	const NativeBlob = window.Blob;
	window.Blob = function (parts, options) {
		blobs.push((parts || []).map(part => (typeof part === 'string' ? part : '')).join(''));
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:result-counts-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	let saved = '';
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) { saved = blobs[blobs.length - 1]; return; }
		return nativeClick.call(this);
	};
	window.document.getElementById('export-html-report-btn').click();
	await new Promise(resolve => setTimeout(resolve, 30));
	const doc = new JSDOM(saved, { virtualConsole: new VirtualConsole() }).window.document;
	// The check is the only one its area prints, so it carries no title of
	// its own: the line closes the check's text, as in the Word report.
	const line = [...doc.querySelectorAll('p')].find(p => p.textContent === REPORT_COPY.finding_no_criterion);
	const textBefore = [];
	for (let at = line?.previousElementSibling; at && !/^H\d$/.test(at.tagName); at = at.previousElementSibling) textBefore.push(at.textContent);
	check('a failing advisory check says it fails no WCAG criterion, after its text',
		textBefore.some(text => text.includes('The guide link opened a new tab without saying so.')),
		line ? textBefore.join(' | ') : saved.slice(0, 200));
	check('the contact line links its email address', !!doc.querySelector('a[href="mailto:sam@example.invalid"]'));
	booted.close();

	console.log(failures ? `\nFAILED (${failures})` : '\nAll result count checks passed');
	process.exit(failures ? 1 : 0);
})();
