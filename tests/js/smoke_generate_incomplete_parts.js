/* Smoke test: the Generate Word report dialog counts the parts of the report
   still to complete, lists them behind a disclosure, and each one's button
   closes the dialog and moves focus to the field that fills it.

   It boots the Workbench on the shipped sample audit and opens the dialog
   from Final report's Generate Word report button, then checks that:
     - a warning above the template choice reads "N parts of the report
       still to complete – Show them", with N the number of parts listed,
       and reads "Hide them" while the list is open;
     - the list groups the parts under the report section each sits in, as
       headings, and names each part as the composer labels it, every one
       with a Go to it button named for its part or a hint saying where to
       complete it;
     - assistive technology goes to the field that adds one to the test
       environment in Project details;
     - after Go to it, the status line names Generate Word report at the top
       of Final report as the next action, and focus stays on the field;
     - Generate Word report stays available;
     - the report version is never on the list: the report takes the next
       version by itself;
     - Go to it for the testing date closes the dialog and focuses its
       month field; for a page's reason it opens the method record and
       focuses that page's reason; for a check's answers it lands on a check.

   Run: node tests/js/smoke_generate_incomplete_parts.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { readFullSample } = require('./helpers/sample-audit.js');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');
const { orderedIn } = require('./helpers/ordering');

const audit = readFullSample({ methodRecord: false });
// The report names the assistive technology its tested checks name when the
// field is empty, so the checks that would name one are left unanswered here
// to keep the assistive technology part on the list.
Object.keys(audit.checklist || {}).forEach(qid => {
	if (qid.startsWith('q-p4-') || qid.startsWith('q-p3-tts-')) delete audit.checklist[qid];
});

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(test, label) {
	for (let i = 0; i < 400; i += 1) {
		if (test()) return true;
		await delay(25);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

(async () => {
	console.log('Parts still to complete');
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(audit)); },
	});
	const WorkbenchGenerate = window.WorkbenchGenerate;
	const COPY = WorkbenchGenerate.COPY;
	const T = window.FettleReportDocument.REPORT_TEXT;
	const P = window.FettleReportDocument.COMPLETION_PARTS;

	// The dialog as Final report's Generate Word report button opens it.
	async function openDialog() {
		const button = document.getElementById(WorkbenchGenerate.MENU_BUTTON_ID);
		if (!button) throw new Error('Final report draws no Generate Word report button.');
		button.click();
		await waitFor(() => document.querySelector('.generate-report-overlay .modal [data-act="generate"]'), 'the dialog');
		return document.querySelector('.generate-report-overlay');
	}
	// A part shows by itself under its section's heading, so its full label
	// is the heading and the part together.
	const fullLabel = li => {
		const heading = document.getElementById(li.parentNode.getAttribute('aria-labelledby'));
		return heading && heading.textContent !== COPY.incompleteOther ? `${heading.textContent} – ${li.firstChild.textContent}` : li.firstChild.textContent;
	};
	const labelsIn = modal => Array.from(modal.querySelectorAll('li.generate-incomplete-item')).map(fullLabel);

	let overlay = await openDialog();
	let modal = overlay.querySelector('.modal');
	const callout = modal.querySelector('.generate-report-incomplete');
	const summary = callout && callout.querySelector('details > summary');
	const items = callout ? Array.from(callout.querySelectorAll('li.generate-incomplete-item')) : [];
	const labels = labelsIn(modal);
	check('a warning above the template choice counts the parts still to complete',
		!!summary && items.length > 0 && summary.textContent === COPY.incompleteSummary(items.length)
		&& !!(callout.compareDocumentPosition(modal.querySelector('.generate-template-line')) & window.Node.DOCUMENT_POSITION_FOLLOWING),
		summary ? summary.textContent : '(no callout)');
	check('the list sits behind the disclosure, closed at first, and says the report can still be generated',
		!callout.querySelector('details').open && callout.querySelector('details > p').textContent === COPY.incompleteHint
		&& /\.$/.test(COPY.incompleteHint));
	const list = callout.querySelector('details');
	list.open = true;
	list.dispatchEvent(new window.Event('toggle'));
	check('the summary reads Hide them while the list is open',
		summary.textContent === COPY.incompleteSummary(items.length, true), summary.textContent);
	list.open = false;
	list.dispatchEvent(new window.Event('toggle'));
	check('and Show them again once it closes', summary.textContent === COPY.incompleteSummary(items.length, false), summary.textContent);
	const sectionHeadings = Array.from(list.querySelectorAll('h3.generate-incomplete-section')).map(h => h.textContent);
	check('the parts are grouped under the report section each sits in, each section named once',
		sectionHeadings.length > 1 && new Set(sectionHeadings).size === sectionHeadings.length
		&& sectionHeadings.includes(T.headings.documentControl) && sectionHeadings.includes(T.headings.sample),
		sectionHeadings.join(' | '));
	check('under its heading a part is named by itself, and its button by section and part',
		items.every(li => !li.firstChild.textContent.startsWith(`${li.parentNode.previousElementSibling.textContent} – `))
		&& items.every(li => !li.querySelector('[data-act="incomplete-go"]') || li.querySelector('[data-act="incomplete-go"]').getAttribute('aria-label') === COPY.incompleteGoLabel(fullLabel(li))));
	check('each group is a list named by its section heading',
		Array.from(list.querySelectorAll('ul.generate-incomplete-items')).every(ul => {
			const heading = document.getElementById(ul.getAttribute('aria-labelledby'));
			return heading && heading.matches('h3.generate-incomplete-section') && heading.nextElementSibling === ul;
		}));
	check('the report version is not a part still to complete',
		!labels.includes(P.label(T.headings.documentControl, P.version)), labels.join(' | '));
	const expected = [
		P.label(T.headings.documentControl, P.testingDate),
		P.label(T.headings.scope, P.technologies),
		...audit.samplePages.map(page => P.label(T.headings.sample, P.reason(page.name))),
	];
	check('the list names each part as the report labels it, in the report\'s order',
		expected.every(label => labels.includes(label)) && orderedIn(labels, expected[0], expected[2]),
		labels.join(' | '));
	check('every part has a button named for it, or a hint saying where to complete it',
		items.every((li, index) => {
			const go = li.querySelector('[data-act="incomplete-go"]');
			const hint = li.querySelector('.generate-incomplete-hint');
			return go ? go.getAttribute('aria-label') === COPY.incompleteGoLabel(labels[index]) && go.textContent === COPY.incompleteGo : !!(hint && hint.textContent);
		}));
	const assistive = items.find(li => fullLabel(li) === P.label(T.headings.scope, P.assistiveTech));
	check('assistive technology has its own Go to it button',
		!!assistive && !!assistive.querySelector('[data-act="incomplete-go"]'));
	const generate = modal.querySelector('[data-act="generate"]');
	check('Generate Word report stays available', !!generate && !generate.disabled);

	function goTo(label) {
		const li = Array.from(modal.querySelectorAll('li.generate-incomplete-item')).find(item => fullLabel(item) === label);
		const button = li && li.querySelector('[data-act="incomplete-go"]');
		if (!button) throw new Error(`No Go to it button for ${label}`);
		button.click();
	}

	goTo(P.label(T.headings.documentControl, P.testingDate));
	check('Go to it closes the dialog', !overlay.isConnected);
	await waitFor(() => document.activeElement && document.activeElement.id === 'audit-date-month', 'the testing date field');
	check('and focuses the testing date\'s month field', document.activeElement.id === 'audit-date-month');
	const statusText = () => {
		const node = document.querySelector('#session-message-region .session-message-text');
		return node ? node.textContent.trim() : '';
	};
	await waitFor(() => statusText() === COPY.incompleteNext, 'the status line');
	const panelAction = document.querySelector('.generate-report-panel .generate-report-action');
	check('the status line names the generation control as the next action',
		statusText() === COPY.incompleteNext && statusText().includes(COPY.menuLabel)
		&& !!panelAction && panelAction.textContent.trim() === COPY.menuLabel,
		statusText() || '(no status)');
	check('and focus stays on the field', document.activeElement.id === 'audit-date-month');

	overlay = await openDialog();
	modal = overlay.querySelector('.modal');
	goTo(P.label(T.headings.scope, P.assistiveTech));
	await waitFor(() => document.activeElement && document.activeElement.id === 'env-name-at', 'the assistive technology field');
	check('assistive technology goes to the field that adds one to the test environment', document.activeElement.id === 'env-name-at');
	const atField = document.getElementById('env-name-at');
	atField.value = 'NVDA';
	atField.dispatchEvent(new window.Event('input', { bubbles: true }));
	atField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
	await waitFor(() => JSON.stringify((JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}').projectDetails || {}).assistiveTech) === JSON.stringify(['NVDA']), 'the saved assistive technology');
	check('Enter adds the assistive technology typed', true);
	overlay = await openDialog();
	modal = overlay.querySelector('.modal');
	check('and named assistive technology leaves the list', !labelsIn(modal).includes(P.label(T.headings.scope, P.assistiveTech)));
	modal.querySelector('[data-act="close"]').click();

	overlay = await openDialog();
	modal = overlay.querySelector('.modal');
	goTo(P.label(T.headings.sample, P.reason('Search results')));
	await waitFor(() => document.activeElement && document.activeElement.matches('[data-method-reason][data-page-id="search"]'), 'the reason field');
	check('a page\'s reason opens the method record and focuses that page\'s reason',
		document.activeElement.closest('details.method-record').open);

	overlay = await openDialog();
	modal = overlay.querySelector('.modal');
	const checkLabel = labelsIn(modal).find(label => label.endsWith(` – ${P.area}`));
	goTo(checkLabel);
	await waitFor(() => document.activeElement && document.activeElement.closest('.checklist-item, [id^="details-for-"]'), 'the check');
	check('a check\'s part lands on a check', !!document.activeElement.closest('.checklist-item, [id^="details-for-"]'), checkLabel);

	close();
	console.log(failures ? `\nFAILED (${failures})` : '\nAll parts-still-to-complete checks passed');
	process.exit(failures ? 1 : 0);
})();
