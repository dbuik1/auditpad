// Focused smoke test for the verification round's review-feedback surface.
// Proves: importing a converted-report JSON attaches its reviewFeedback to
// the current audit without touching any other audit field; the import's
// message names where the comments are, and in Linear mode its action opens
// Final report and Check before you generate with focus on the feedback,
// while in Guided mode, where the panel does not render, it says how to
// reach them; the feedback panel lists each comment with its section, author
// and anchor context and a related-check jump; the addressed toggle persists;
// an import over existing feedback asks before replacing; a file with no
// feedback says so and adds nothing; and feedback makes the export stamp
// schema version 2.
//
// Run: node tests/js/smoke_review_feedback.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { watchAppModals } = require('./helpers/app-modals.js');
const { openFile, chooseFile } = require('./helpers/open-file.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'statement-html.js',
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
const modalWatch = watchAppModals(window, { confirmAnswer: true });

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: { 'project-title': 'Feedback smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
	samplePages: [],
	checklist: { 'q-p2-visible-labels': { answer: 'yes', reportText: 'Every field carried a visible label.' } },
	findings: [],
	followUpItems: [],
}));
window.eval(script);
window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
const { document } = window;
const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
const copy = window.WorkbenchCopy.reviewFeedback;
const message = () => document.querySelector('#session-message-region .session-message');
const messageText = () => ((message() && message().querySelector('.session-message-text')?.textContent) || '').replace(/\s+/g, ' ').trim();

function importFeedback(payload) {
	return openFile(window, JSON.stringify(payload), { from: 'feedback', name: 'converted-audit.json' });
}

function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition()) { then(); return; }
	if (Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

const convertedReport = {
	projectDetails: { 'project-title': 'Must not import' },
	checklist: { 'q-p2-visible-labels': { answer: 'no', passResult: 'Must not overwrite.' } },
	reviewFeedback: [
		{
			id: 'comment-0',
			author: 'Review Team',
			initials: 'RT',
			date: '2026-07-29T10:00:00+00:00',
			text: 'Please name the browsers this was checked in.',
			paragraphIndex: 8,
			anchorText: 'Every field carried a visible label in the tested form.',
			area: { heading: '7. Forms, labels and errors', criterion: null, questionIds: ['q-p2-visible-labels'] },
		},
		{ id: 'comment-1', author: 'Review Team', date: '', text: 'A general comment at the top of the document.', paragraphIndex: null, anchorText: '', area: null },
	],
};

importFeedback(convertedReport);
// Wait for the success message as well as the stored comments: the message
// renders a beat after storage, and under the loaded suite runner the gap is
// wide enough that asserting it straight after the storage wait races.
waitFor(() => (stored().reviewFeedback || []).length === 2
	&& messageText() === copy.importedMessage(2), () => {
	const audit = stored();
	assert(audit.reviewFeedback.length === 2, 'the converted report\'s feedback attaches to the audit');
	assert(audit.projectDetails['project-title'] === 'Feedback smoke'
		&& audit.checklist['q-p2-visible-labels'].answer === 'yes',
		'feedback import never touches the rest of the audit');

	// The panel sits inside Final report's Check before you generate, which
	// starts closed, so the confirmation names the place and its action opens
	// the way there.
	assert(messageText() === copy.importedMessage(2),
		`the import confirmation names where the comments are (${messageText()})`);
	assert(document.activeElement === message(), 'the confirmation takes focus, so it is seen and read');
	const jump = message() && message().querySelector('.session-message-action');
	assert(!!jump && jump.textContent.trim() === copy.openFeedback, 'the confirmation offers Open review feedback');
	const checkRegion = document.querySelector('#fs-summary details.summary-region-check');
	const finalContent = document.querySelector('#fs-summary > .fieldset-content');
	assert(!checkRegion.open && finalContent.classList.contains('is-collapsed'), 'Final report and Check before you generate start closed (precondition)');
	if (jump) jump.click();
	assert(checkRegion.open && !finalContent.classList.contains('is-collapsed'), 'the action opens Final report and Check before you generate');
	assert(document.activeElement === document.querySelector('#fs-summary .review-feedback-panel'), 'the action moves focus to the review feedback');

	const rows = Array.from(document.querySelectorAll('.review-feedback-row'));
	assert(rows.length === 2, 'each comment renders as a row');
	assert(!document.querySelector('.review-feedback-panel > .field-hint'), 'the feedback panel carries no instruction line');
	const first = rows[0];
	assert((first.querySelector('.review-feedback-meta')?.textContent || '').includes('Review Team')
		&& (first.querySelector('.review-feedback-text')?.textContent || '').includes('name the browsers')
		&& (first.querySelector('.review-feedback-anchor')?.textContent || '').includes('Every field carried a visible label'),
		'a comment shows its author, text and anchor context');
	assert((first.querySelector('.review-fix-btn')?.dataset.target || '').includes('q-p2-visible-labels'),
		'a mapped comment links to its related check');
	assert((rows[1].querySelector('.review-feedback-meta')?.textContent || '').includes(copy.generalArea)
		&& !rows[1].querySelector('.review-fix-btn'),
		'an unmapped comment reads as general with no link');

	const toggle = first.querySelector('[data-feedback-index]');
	toggle.checked = true;
	toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
	assert(stored().reviewFeedback[0].addressed === true && first.classList.contains('is-addressed'),
		'the addressed toggle persists and marks the row');

	// Re-import asks before replacing, and replacement resets the flags.
	const before = modalWatch.state.dialogs.length;
	importFeedback(convertedReport);
	waitFor(() => modalWatch.state.dialogs.length > before && stored().reviewFeedback[0].addressed === false, () => {
		assert(modalWatch.state.dialogs.some(text => text.includes(copy.replaceConfirmMessage(2))),
			'importing over existing feedback asks before replacing');
		assert(stored().reviewFeedback[0].addressed === false, 'replacement starts the new feedback unaddressed');

		// Guided mode does not render the panel, so an import made there says
		// how to reach the comments rather than offering a jump.
		document.getElementById('tab-guided').click();
		const beforeGuided = modalWatch.state.dialogs.length;
		importFeedback(convertedReport);
		waitFor(() => modalWatch.state.dialogs.length > beforeGuided && messageText() === copy.importedFromGuided(2), () => {
			assert(messageText() === copy.importedFromGuided(2),
				`an import in Guided mode names the way to the comments (${messageText()})`);
			assert(!!message() && !message().querySelector('.session-message-action'), 'it offers no jump to a panel Guided mode does not show');
			document.getElementById('tab-linear').click();

			// A file with no feedback offers nothing to add, only another file.
			chooseFile(window, JSON.stringify({ reviewFeedback: [] }), { from: 'feedback' }).then(({ heading, dialog }) => {
				assert(heading === window.WorkbenchOpenFile.COPY.noFeedback
					&& !!dialog.querySelector('[data-act="another"]') && !dialog.querySelector('[data-act="feedback"]'),
					'a file without feedback says so and offers another file');
				window.WorkbenchOpenFile.close();

				// Feedback forces schema version 2 in the export.
				let exportedJSON = '';
				const NativeBlob = window.Blob;
				window.Blob = function(parts, options) {
					exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
					return new NativeBlob(parts, options);
				};
				window.URL.createObjectURL = () => 'blob:feedback-smoke';
				window.URL.revokeObjectURL = () => {};
				const nativeClick = window.HTMLElement.prototype.click;
				window.HTMLElement.prototype.click = function() {
					if (this.tagName === 'A' && this.hasAttribute('download')) return;
					return nativeClick.call(this);
				};
				document.getElementById('export-json-btn').click();
				document.querySelector('.final-review-overlay [data-act="anyway"]').click();
				const exported = JSON.parse(exportedJSON);
				assert(exported.schemaVersion === 2 && exported.reviewFeedback.length === 2,
					'an audit carrying review feedback exports as schema version 2');

				window.close();
				if (failures) {
					console.error(`${failures} review-feedback smoke check(s) failed.`);
					process.exit(1);
				}
				console.log('\nAll review-feedback smoke checks passed.');
				process.exit(0);
			});
		});
	});
});
