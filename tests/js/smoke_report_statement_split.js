// Focused smoke for the Final report section and the Accessibility statement
// step that follows it.
// Proves: the statement form sits in its own step, outside Final report;
// Final report opens with its Generate panel, whose primary action opens the
// Word dialog, or the review where the page cannot write Word files, under a
// line counting the parts of the report still to complete, from the same
// composer as the dialog; the card lists below wait behind closed
// disclosures; the statement step offers one primary download; opening the
// statement step fills the website name and scope from Project details, and
// the organisation, tester and method from the audit, only where the
// statement has never held a value, so
// typed and cleared values survive, and opening it writes nothing until the
// next save; the reason select waits, empty
// and disabled, for a status that needs one; the derived note and the issue
// list give counts that add up; the sidebar carries a statement row; an
// audit saved with a statement loads unchanged; and Fully compliant still
// cannot be chosen while criteria fail.
//
// Run: node tests/js/smoke_report_statement_split.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { bootWorkbench } = require('./helpers/boot-workbench');

const ROOT = path.join(__dirname, '..', '..');
const Copy = require(path.join(ROOT, 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, ok, detail) {
	if (ok) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// Two failures with report wording and one without, so the statement lists
// worded issues and placeholder criteria side by side.
function audit(statement) {
	const data = {
		projectDetails: {
			'project-title': 'Customer Portal',
			'project-url': 'https://portal.example.test',
			'tester-name': 'Robin Example',
			'tester-department': 'Example Testing Team',
			evaluationCommissioner: 'Example Organisation',
			automatedTools: ['axe'],
			assistiveTech: ['NVDA with Firefox'],
			browsers: ['Chrome'],
			browserVersions: { Chrome: '125' },
		},
		samplePages: [{ id: 'home', name: 'Home', url: 'https://portal.example.test/' }, { id: 'login', name: 'Sign in', url: 'https://portal.example.test/sign-in' }],
		checklist: {
			'q-p2-error-contrast': { answer: 'no', reportText: 'Error text is hard to read against the page.' },
			'q-p3-resize-200': { answer: 'no', reportText: 'Text disappears at 200% zoom.' },
			'q-p1-alttext-exists': { answer: 'no' },
		},
		findings: [],
		followUpItems: [],
	};
	if (statement) data.statement = statement;
	return data;
}

function boot(data, reportKit) {
	const kit = bootWorkbench({
		beforeScripts(win) {
			if (reportKit) win.FettleReportKitDocuments = win.JSON.parse(JSON.stringify([reportKit]));
			win.localStorage.setItem('a11yAuditMode', 'linear');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(data));
		},
	});
	const { window } = kit;
	const calls = { dialog: 0, context: null, realOpen: window.WorkbenchGenerate.openDialog };
	window.WorkbenchGenerate = { ...window.WorkbenchGenerate, openDialog: context => { calls.dialog += 1; calls.context = context; return null; } };
	return {
		...kit,
		calls,
		stored: () => JSON.parse(window.localStorage.getItem('a11yAuditData')),
		reviewOpen: () => !!window.document.querySelector('.final-review-overlay'),
	};
}

function toggleStep(document, id) {
	document.querySelector(`#${id} > legend .legend-toggle`).click();
	return tick();
}

async function openStep(document, id) {
	if (document.querySelector(`#${id} > .fieldset-content`).classList.contains('is-collapsed')) await toggleStep(document, id);
}

function closeOverlays(document) {
	document.querySelectorAll('.modal-overlay, .final-review-overlay').forEach(node => node.remove());
}

async function main() {
	console.log('Final report and statement step');
	const reportContent = require('../../app/report-content-contract.js');
	const noSummary = reportContent.buildModularReportKit({ id: 'without-summary', label: 'Without summary', include: { executiveSummary: false } });
	const omitted = boot({ ...audit(), preferences: { reportKit: noSummary.id } }, noSummary);
	check('a report without an executive summary hides the complete editing workspace',
		omitted.document.querySelector('#fs-summary .summary-writing-workspace')?.hidden);
	const summaryLink = '#task-list .task-list-link[data-target*="s-summary-text"]';
	const rows = '#task-list .task-list-item';
	const shownRowCount = omitted.document.querySelectorAll(rows).length + 1;
	const format = omitted.document.getElementById('report-kit');
	const defaultFormat = omitted.window.AuditQuestionBank.DEFAULT_REPORT_KIT_ID;
	const changeFormat = value => {
		format.value = value;
		format.dispatchEvent(new omitted.window.Event('change', { bubbles: true }));
	};
	check('a format without Summary omits its Progress row on load', !omitted.document.querySelector(summaryLink));
	changeFormat(defaultFormat);
	check('switching to a format with Summary adds its Progress row immediately',
		omitted.document.querySelector(summaryLink) && omitted.document.querySelectorAll(rows).length === shownRowCount);
	changeFormat(noSummary.id);
	check('switching away from Summary removes its Progress row and decreases the section count immediately',
		!omitted.document.querySelector(summaryLink) && omitted.document.querySelectorAll(rows).length === shownRowCount - 1
		&& Number(omitted.document.getElementById('task-list-progress').textContent.match(/\d+/g)?.[1]) === shownRowCount - 1);
	omitted.close();

	{
		const kit = boot(audit());
		const { document, window } = kit;

		/* ---- 1. Where things sit ---- */
		const panel = document.querySelector('.statement-panel');
		check('the statement form sits in its own step', !!panel && !!panel.closest('#fs-statement'));
		check('Final report no longer holds the statement', !document.querySelector('#fs-summary .statement-panel'));
		check('the statement step is named for what it holds',
			document.querySelector('#fs-statement > legend').textContent.trim() === Copy.taskList.jobs.statement);
		check('the statement step follows Final report',
			document.querySelector('#fs-summary').nextElementSibling?.id === 'fs-statement');

		/* ---- 2. The Generate action ---- */
		const generate = document.querySelector('#fs-summary .generate-report-panel');
		check('the Generate panel follows the writing and checks as Final report’s last step',
			!!generate && !generate.nextElementSibling && !generate.closest('.summary-region')
			&& ['.summary-region-write', '.summary-region-check'].every(selector =>
				document.querySelector(`#fs-summary ${selector}`).compareDocumentPosition(generate) & window.Node.DOCUMENT_POSITION_FOLLOWING));
		const primary = generate?.querySelector('.generate-report-action');
		check('its first action generates the Word report, as the section\'s one primary action',
			!!primary && primary.textContent.trim() === window.WorkbenchGenerate.COPY.menuLabel
			&& primary.classList.contains('btn-primary')
			&& document.querySelectorAll('#fs-summary .btn-primary').length === 1);
		const review = generate?.querySelector('.generate-report-review');
		check('the review sits beside it as a secondary action',
			!!review && review.classList.contains('btn-secondary') && review.textContent.trim() === Copy.generatePanel.reviewLabel);
		const line = generate?.querySelector('.generate-report-readiness')?.textContent || '';
		const followUp = document.querySelector('#fs-summary .follow-up-region');
		check('Areas to follow up waits behind its own closed disclosure',
			!!followUp && followUp.tagName === 'DETAILS' && !followUp.open && !!followUp.querySelector('.follow-up-manager'));
		const upNext = document.querySelector('#fs-summary .summary-helper-upcoming');
		check('the queue of findings still to cover waits behind a closed disclosure',
			!upNext || (upNext.tagName === 'DETAILS' && !upNext.open));
		primary.click();
		check('Generate opens the Word report dialog', kit.calls.dialog === 1 && !kit.reviewOpen());
		// The real dialog, opened with the context the panel handed over,
		// counts the same parts as the panel's line.
		const dialog = await kit.calls.realOpen(kit.calls.context);
		const dialogSummary = dialog?.querySelector('.generate-incomplete-list > summary')?.textContent || '';
		const parts = Number((dialogSummary.match(/^(\d+)\b/) || [])[1]);
		check('the line counts the parts of the report still to complete, as the generate dialog does',
			parts > 0 && line === Copy.generatePanel.readiness(parts), `${line} | ${dialogSummary}`);
		closeOverlays(document);
		review.click();
		check('Review and export opens the review', kit.reviewOpen());
		closeOverlays(document);
		window.WorkbenchGenerate.isAvailable = () => false;
		primary.click();
		check('without the Word engine the primary action opens the review', kit.reviewOpen() && kit.calls.dialog === 1);
		closeOverlays(document);

		/* ---- 3. Opening the statement step ---- */
		const site = () => document.getElementById('statement-siteName');
		check('nothing is copied into the statement before the step is opened',
			site().value === '' && !Object.prototype.hasOwnProperty.call(kit.stored().statement || {}, 'siteName'));
		await openStep(document, 'fs-statement');
		check('opening the step fills the website name from Project details',
			site().value === 'Customer Portal');
		check('opening the step writes nothing to storage by itself',
			!Object.prototype.hasOwnProperty.call(kit.stored().statement || {}, 'siteName'));
		const scope = document.querySelector('#fs-statement [data-statement-key="scope"]');
		if (scope) check('and the scope from the project address', scope.value === 'https://portal.example.test', scope.value);
		const valueOf = key => document.querySelector(`#fs-statement [data-statement-key="${key}"]`)?.value || '';
		check('the organisation comes from who commissioned the evaluation', valueOf('organisationName') === 'Example Organisation', valueOf('organisationName'));
		check('who tested comes from the tester\'s department', valueOf('testedBy') === 'Example Testing Team', valueOf('testedBy'));
		const methodCopy = Copy.statement.methodologyFromAudit;
		check('how it was tested names the sample, browsers, tools and assistive technology',
			valueOf('methodology') === [
				methodCopy.sample(2), methodCopy.browsers('Chrome'), methodCopy.tools('axe'), methodCopy.assistiveTech('NVDA with Firefox'),
			].join(' '),
			valueOf('methodology'));
		const statementActions = document.querySelector('#fs-statement .statement-actions');
		check('the statement step has one primary download, the Word statement, with the others secondary',
			statementActions.querySelectorAll('.btn-primary').length === 1
			&& statementActions.querySelector('.btn-primary').getAttribute('data-act') === 'statement-word'
			&& Array.from(statementActions.querySelectorAll('button:not(.btn-primary)')).every(button => button.classList.contains('btn-secondary')),
			statementActions.innerHTML);

		const reason = document.getElementById('statement-reasonKind');
		check('the reason waits, empty, hidden and disabled, until a status is chosen',
			reason.disabled && reason.value === '' && reason.closest('.form-group').hidden);
		const status = document.getElementById('statement-complianceStatus');
		check('Fully compliant cannot be chosen while criteria fail', status.querySelector('option[value="fully"]').disabled);
		status.value = 'partially';
		status.dispatchEvent(new window.Event('change', { bubbles: true }));
		check('choosing Partially compliant shows and enables the reason, still unchosen',
			!reason.disabled && !reason.closest('.form-group').hidden && reason.value === '' && reason.options[0].textContent === Copy.statement.reasonChoose);
		check('the next save stores the filled website name with the chosen status',
			kit.stored().statement.siteName === 'Customer Portal' && kit.stored().statement.complianceStatus === 'partially');

		/* ---- 4. Counts that add up ---- */
		const note = document.querySelector('#fs-statement .statement-derived-callout').textContent;
		const issueSummary = document.querySelector('#fs-statement .statement-issue-panel > summary')?.textContent || '';
		// The note is the failing count followed by the breakdown of the two
		// findings: recover the covered and placeholder counts that compose it.
		const failing = Number((note.match(/\d+/) || [])[0]);
		let covered = 0;
		let placeholders = 0;
		for (let c = 0; c <= failing; c++) {
			for (let p = 0; p <= failing; p++) {
				const composed = [Copy.statement.derivedCount(failing), Copy.statement.issueBreakdown({ issues: 2, covered: c, placeholders: p })].join(' ');
				if (note.trim() === composed) { covered = c; placeholders = p; }
			}
		}
		check('the derived note splits the failing criteria into covered and placeholder criteria that add up',
			failing > 0 && covered > 0 && placeholders > 0 && covered + placeholders === failing, note);
		check('the issue list names the same covered criteria',
			issueSummary === Copy.statement.issues.summary(2, covered), `${issueSummary} | ${note}`);

		/* ---- 5. A cleared field stays cleared ---- */
		site().value = '';
		site().dispatchEvent(new window.Event('input', { bubbles: true }));
		await toggleStep(document, 'fs-statement');
		await openStep(document, 'fs-statement');
		check('a website name the auditor cleared stays clear when the step reopens',
			site().value === '' && kit.stored().statement.siteName === '');

		/* ---- 6. The sidebar row ---- */
		const rows = Array.from(document.querySelectorAll('#task-list .task-list-item'))
			.filter(row => row.textContent.includes(Copy.taskList.jobs.statement));
		check('the sidebar lists the statement as its own row', rows.length === 1, `${rows.length} rows`);
		kit.close();
	}

	/* ---- 7. An audit saved with a statement loads unchanged ---- */
	{
		const kit = boot(audit({
			siteName: 'Portal as published',
			organisationName: 'Example Council',
			testedBy: '',
			complianceStatus: 'partially',
			reasonKind: 'non-compliances',
		}));
		const { document } = kit;
		await openStep(document, 'fs-statement');
		check('a stored website name is never overwritten',
			document.getElementById('statement-siteName').value === 'Portal as published'
			&& kit.stored().statement.siteName === 'Portal as published');
		check('a stored organisation and a cleared tester are never overwritten from the audit',
			document.getElementById('statement-organisationName').value === 'Example Council'
			&& document.getElementById('statement-testedBy').value === '');
		const reason = document.getElementById('statement-reasonKind');
		check('a stored status and reason load as saved',
			document.getElementById('statement-complianceStatus').value === 'partially'
			&& !reason.disabled && reason.value === 'non-compliances');
		kit.close();
	}

	if (failures) {
		console.error(`\n${failures} check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll checks passed.');
	process.exit(0);
}

main();
