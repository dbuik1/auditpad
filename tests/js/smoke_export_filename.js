// Focused smoke test for the JSON export filename.
// Proves: the download name follows the report convention
// "<title> Accessibility Evaluation Report <dd.mm.yyyy>.json", illegal
// filename characters and repeated whitespace are stripped, and an
// audit with no title falls back to the "export" stem. This is the
// Workbench-side twin of the Python stem assertion in
// tests/python/smoke_report_generator.py.
//
// Run: node tests/js/smoke_export_filename.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const { bootWorkbench } = require('./helpers/boot-workbench');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

// Each boot runs on a fixed clock, so the expected date never depends on
// when the smoke runs: a run crossing local midnight would otherwise compare
// yesterday's expected stem with today's actual one. Only the no-argument
// constructor and Date.now are pinned; explicit dates still parse normally,
// which the publication-date cases rely on.
const FIXED_NOW = new Date(2026, 6, 15, 12, 0, 0);
const FIXED_DATE = '15.07.2026';

function pinClock(win) {
	class FixedDate extends win.Date {
		constructor(...args) {
			super(...(args.length ? args : [FIXED_NOW.getTime()]));
		}
		static now() { return FIXED_NOW.getTime(); }
	}
	win.Date = FixedDate;
}

function exportedFilename(projectTitle, extraDetails) {
	const projectDetails = Object.assign({ browsers: ['Chrome'], browserVersions: { Chrome: '125' } }, extraDetails || {});
	if (projectTitle !== undefined) projectDetails['project-title'] = projectTitle;

	let downloadName = null;
	const { window, close } = bootWorkbench({
		beforeScripts(win) {
			pinClock(win);
			win.URL.createObjectURL = () => 'blob:filename-smoke';
			win.URL.revokeObjectURL = () => {};
			win.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails,
				samplePages: [],
				checklist: {},
				findings: [],
				followUpItems: [],
			}));
			const nativeClick = win.HTMLElement.prototype.click;
			win.HTMLElement.prototype.click = function() {
				if (this.tagName === 'A' && this.hasAttribute('download')) {
					downloadName = this.getAttribute('download');
					return;
				}
				return nativeClick.call(this);
			};
		},
	});

	window.document.getElementById('export-json-btn').click();
	const exportButton = window.document.querySelector('.final-review-overlay [data-act="anyway"]');
	if (!exportButton) throw new Error('The final audit review modal did not open.');
	exportButton.click();
	close();
	return downloadName;
}

const date = FIXED_DATE;

assert(exportedFilename('Customer Portal') === `Customer Portal Accessibility Evaluation Report ${date}.json`,
	'a plain title produces "<title> Accessibility Evaluation Report <dd.mm.yyyy>.json"');

assert(exportedFilename('  Portal: "beta" <v2>?  ') === `Portal beta v2 Accessibility Evaluation Report ${date}.json`,
	'illegal filename characters are stripped and whitespace is collapsed');

assert(exportedFilename(undefined) === `export Accessibility Evaluation Report ${date}.json`,
	'a missing title falls back to the "export" stem');

assert(exportedFilename('Customer Portal', { 'publication-date': '2026-03' })
	=== 'Customer Portal Accessibility Evaluation Report March 2026.json',
	'a set publication month names the file, with no day the audit does not hold');

assert(exportedFilename('Customer Portal', { 'publication-date': 'not-a-date' })
	=== `Customer Portal Accessibility Evaluation Report ${date}.json`,
	'an unparseable publication date falls back to today');

if (failures) {
	console.error(`${failures} export-filename smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll export-filename smoke checks passed.');
process.exit(0);
