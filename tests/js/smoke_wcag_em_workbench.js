// Focused smoke test for the WCAG-EM method record in the Workbench, on an
// invented audit.
// Proves: Project details carries one closed WCAG-EM method record
// disclosure under the sample pages; marking a page Random sample, giving
// its reason and the audit details saves them; the random-sample line says
// how many random pages to add, and the comparison line names its next
// action; a process is added, named, given ordered steps that move and are
// removed with focus and a status line following each change, and its
// outcome fails when a step's page fails; deleting a sample page drops its
// process steps; the recorded conformance requirements save; the HTML
// report prints the method record under Methodology, Sample and Conformance
// summary, and an audit without one prints the report it always did; the
// statement cannot be set to Fully compliant while criteria fail, with a
// callout naming the next action and a jump to the failing issues; and a
// retest names how much of last year's sample it carries over, asking for
// about half to be replaced.
//
// Run: node tests/js/smoke_wcag_em_workbench.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const { JSDOM, VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { completeAnswers } = require('./helpers/complete-checklist');
const WorkbenchCopy = require('../../app/workbench-copy.js');
const MethodCopy = WorkbenchCopy.methodRecord;
const ReportText = require('../../app/workbench-method.js').TEXT;
const { joinWords } = require('../../app/workbench-utils.js');

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

function inventedAudit(overrides = {}) {
	return {
		projectDetails: {
			'project-title': 'Example Service',
			'project-url': 'https://example.invalid/',
			'tester-name': 'Alex Tester',
			'audit-date': '2026-03',
			browsers: ['Chrome'],
		},
		preferences: { reportKit: 'twelve-area' },
		samplePages: [
			{ id: 'p-home', name: 'Home', url: 'https://example.invalid/' },
			{ id: 'p-search', name: 'Search', url: 'https://example.invalid/search' },
			{ id: 'p-form', name: 'Contact form', url: 'https://example.invalid/contact' },
		],
		checklist: {
			'q-p2-keyboard-access': { answer: 'no', pages: ['p-form'], observed: 'The send button cannot be reached with the keyboard.' },
			'q-p1-alttext-exists': { answer: 'yes', passResult: 'Images carry text alternatives.' },
		},
		findings: [],
		...overrides,
	};
}

function boot(audit) {
	const booted = bootWorkbench({
		beforeScripts(win) {
			if (audit) win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
		},
	});
	const { window } = booted;
	const blobs = [];
	const NativeBlob = window.Blob;
	window.Blob = function (parts, options) {
		blobs.push((parts || []).map(part => typeof part === 'string' ? part : '').join(''));
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:wcag-em-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};
	return { ...booted, blobs };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30));
// Saves are debounced while typing; the stored audit is read after a flush.
const stored = window => JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}');
const text = node => (node ? node.textContent : '').replace(/\s+/g, ' ').trim();
const parse = html => new JSDOM(html, { virtualConsole: new VirtualConsole() }).window.document;
function setValue(window, element, value, eventName) {
	element.value = value;
	element.dispatchEvent(new window.Event(eventName || (element.tagName === 'SELECT' ? 'change' : 'input'), { bubbles: true }));
	if (element.tagName !== 'SELECT') element.dispatchEvent(new window.Event('change', { bubbles: true }));
}
async function htmlReport(booted) {
	booted.blobs.length = 0;
	booted.document.getElementById('export-html-report-btn').click();
	await settle();
	return parse(booted.blobs.find(blob => /<html/i.test(blob)) || '');
}
const sectionText = (doc, heading) => {
	const h2 = [...doc.querySelectorAll('main > section > h2')].find(h => h.textContent === heading);
	return h2 ? text(h2.parentElement) : '';
};

async function main() {
	console.log('Method record disclosure');
	let reportWithout;
	{
		const booted = boot(inventedAudit());
		const { window, document } = booted;
		const details = document.querySelector('#fs-details details.method-record');
		assert(details && !details.open, 'Project details carries the method record as one closed disclosure');
		assert(details && text(details.querySelector('summary')) === MethodCopy.summary, 'the disclosure is named WCAG-EM method record');
		const manager = document.querySelector('#fs-details .sample-pages-manager');
		assert(manager && details && (manager.compareDocumentPosition(details) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the disclosure follows the sample pages it describes');
		const body = details.querySelector('.method-record-body');
		assert(body && !body.textContent.trim(), 'the closed disclosure holds no controls or guidance');
		details.open = true;
		details.dispatchEvent(new window.Event('toggle'));
		assert(body.querySelector('#method-commissioner'), 'opening it draws the record');
		const counts = () => text(body.querySelector('.method-sample-counts'));
		assert(counts() === `${MethodCopy.sampleCounts(3, 0)} ${MethodCopy.randomNeeded(1)}`,
			'the counts say how many random pages to add', counts());
		assert(text(body.querySelector('.method-comparison')) === '',
			'with no random page the comparison leaves asking for one to the counts, so nothing is said twice');
		const countsCallout = body.querySelector('.method-sample-counts')?.closest('.banner');
		const firstSelection = body.querySelector('[data-method-selection]');
		assert(countsCallout && countsCallout.contains(body.querySelector('.method-comparison'))
			&& (countsCallout.compareDocumentPosition(firstSelection) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the counts and the comparison share one callout above the page choices they govern');
		const reasonFields = [...body.querySelectorAll('[data-method-reason]')];
		assert(reasonFields.length === 3 && !!reasonFields[0].getAttribute('placeholder') && reasonFields.slice(1).every(field => !field.getAttribute('placeholder')),
			'the first reason field shows an example inside it, and no other field repeats it', reasonFields.map(field => field.getAttribute('placeholder')).join(' | '));
		const randomFields = body.querySelector('.method-random-fields');
		assert(randomFields && randomFields.hidden && randomFields.contains(body.querySelector('#method-random-method'))
			&& randomFields.contains(body.querySelector('#method-new-content')) && randomFields.contains(body.querySelector('#method-random-note')),
			'with no random page the random-sample questions stay hidden');
		const comparisonCallout = body.querySelector('.method-comparison')?.closest('.banner');
		assert(comparisonCallout && (comparisonCallout.compareDocumentPosition(randomFields) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the comparison callout sits above the random-sample questions it governs');

		reportWithout = await htmlReport(booted);
		// With nothing recorded the sample still lists the pages, each with a
		// marker for its reason, and the method sentences stay out.
		const sampleWithout = sectionText(reportWithout, 'Sample');
		assert(!text(reportWithout.body).includes('WCAG-EM') && !text(reportWithout.body).includes('Random sample comparison')
			&& sampleWithout.includes(ReportText.structuredHeading) && sampleWithout.includes(ReportText.reasonMissing),
			'with nothing recorded the HTML report prints no method record, and marks each page\'s reason to complete', sampleWithout);

		setValue(window, body.querySelector('#method-commissioner'), 'Example Borough Council');
		setValue(window, body.querySelector('#method-technologies'), 'HTML, CSS\nJavaScript');
		const selection = body.querySelector('[data-method-selection][data-page-id="p-search"]');
		setValue(window, selection, 'random');
		assert(!body.querySelector('.method-random-fields').hidden, 'marking a page Random sample shows the random-sample questions');
		setValue(window, body.querySelector('[data-method-reason][data-page-id="p-home"]'), 'The page most people arrive on');
		setValue(window, body.querySelector('#method-random-method'), 'Picked from the site map with a random number');
		assert(counts() === MethodCopy.sampleCounts(2, 1), 'marking a page Random sample updates the counts', counts());
		setValue(window, body.querySelector('#method-new-content'), 'no');
		assert(text(body.querySelector('.method-comparison')) === MethodCopy.comparisonNext(MethodCopy.comparisonActions.checks),
			'while checks are unanswered the comparison claims nothing and asks for them', text(body.querySelector('.method-comparison')));
		await settle();
		let saved = stored(window);
		assert(saved.projectDetails.evaluationCommissioner === 'Example Borough Council'
			&& saved.projectDetails.technologiesReliedUpon === 'HTML, CSS\nJavaScript'
			&& saved.projectDetails.randomSampleNewContent === 'no'
			&& saved.samplePages.find(p => p.id === 'p-search').selection === 'random'
			&& saved.samplePages.find(p => p.id === 'p-home').selectionReason === 'The page most people arrive on'
			&& !('selection' in saved.samplePages.find(p => p.id === 'p-home')),
			'the details, the selection and the reason are saved with the audit');

		console.log('\nComplete processes');
		const status = () => text(body.querySelector('.method-status'));
		body.querySelector('[data-method-act="add-process"]').click();
		assert(document.activeElement && document.activeElement.id === 'method-process-name-0', 'adding a process moves focus to its name');
		assert(status() === MethodCopy.processAdded(1), 'and the status line names the next action', status());
		const addStep = () => body.querySelector('[data-method-act="add-step"]');
		const removeProcess = () => body.querySelector('[data-method-act="remove-process"]');
		assert(addStep().getAttribute('aria-label') === MethodCopy.addStepLabel('', 1) && removeProcess().getAttribute('aria-label') === MethodCopy.deleteProcessLabel('', 1),
			'an unnamed process\'s buttons start with their visible text and name it by number');
		const nameField = document.activeElement;
		nameField.value = 'Send a message';
		nameField.dispatchEvent(new window.Event('input', { bubbles: true }));
		assert(addStep().getAttribute('aria-label') === MethodCopy.addStepLabel('Send a message', 1)
			&& removeProcess().getAttribute('aria-label') === MethodCopy.deleteProcessLabel('Send a message', 1),
			'as the name is typed the buttons are named after the process, starting with their visible text', addStep().getAttribute('aria-label'));
		const outcomeLine = body.querySelector('.method-process-outcome');
		const outcomeBefore = text(outcomeLine);
		const addStepBefore = addStep();
		nameField.dispatchEvent(new window.Event('change', { bubbles: true }));
		assert(outcomeBefore !== '' && text(outcomeLine) === outcomeBefore && addStep() === addStepBefore,
			'leaving the name changes nothing above Add step and redraws no row, so the next click lands');
		body.querySelector('[data-method-act="add-step"]').click();
		assert(document.activeElement && document.activeElement.id === 'method-step-page-0-0', 'adding a step moves focus to its page');
		setValue(window, document.activeElement, 'p-home');
		body.querySelector('[data-method-act="add-step"]').click();
		setValue(window, document.activeElement, 'p-form');
		const actionField = body.querySelector('#method-step-action-0-1');
		assert(body.querySelector('#method-step-action-0-0').getAttribute('placeholder') === MethodCopy.stepActionPlaceholder && !actionField.getAttribute('placeholder'),
			'the first step\'s Action field shows an example inside it, and later steps do not repeat it',
			actionField && actionField.outerHTML);
		assert(!text(body).includes(MethodCopy.stepActionPlaceholder)
			&& [...body.querySelectorAll('[data-step-action]')].every(field => !field.hasAttribute('aria-describedby')),
			'the example appears only inside the field, and no Action field points at a line that is gone');
		setValue(window, actionField, 'Fill in the form and select Send');
		const outcome = () => text(body.querySelector('.method-process-outcome'));
		assert(outcome() === `${MethodCopy.processOutcome(MethodCopy.processOutcomes.fail)} ${MethodCopy.failingSteps('2 (Contact form)')}`, 'a failure on one step fails the process and names the step', outcome());
		const upButtons = body.querySelectorAll('[data-method-act="step-up"]');
		assert(upButtons[0].disabled && upButtons[0].getAttribute('aria-label') === MethodCopy.moveUpLabel(1, 1),
			'the first step cannot move up, and each move button names its step and process');
		upButtons[1].click();
		assert(document.activeElement && document.activeElement.id === 'method-step-page-0-0' && status() === MethodCopy.stepMoved(1, 1),
			'moving a step up keeps focus on it and says where it went', status());
		saved = stored(window);
		assert(saved.processes[0].name === 'Send a message' && saved.processes[0].steps.map(s => s.pageId).join() === 'p-form,p-home'
			&& saved.processes[0].steps[0].action === 'Fill in the form and select Send', 'the process saves its steps in their new order');
		body.querySelector('[data-method-act="remove-step"]').click();
		assert(status() === MethodCopy.stepRemoved(1) && document.activeElement && document.activeElement.matches('[data-method-act="add-step"]'),
			'removing a step says so and moves focus to Add step');
		assert(stored(window).processes[0].steps.map(s => s.pageId).join() === 'p-home', 'the removed step is gone from the audit');

		console.log('\nConformance requirements');
		setValue(window, body.querySelector('#method-requirement-nonInterference'), 'met');
		setValue(window, body.querySelector('#method-requirement-fullPages-note'), 'Every page was tested whole.');
		setValue(window, body.querySelector('#method-alternate-version'), 'None');
		await settle();
		saved = stored(window);
		assert(saved.conformanceRequirements.nonInterference.outcome === 'met'
			&& saved.conformanceRequirements.fullPages.note === 'Every page was tested whole.'
			&& saved.conformanceRequirements.alternateVersion === 'None', 'the recorded requirements are saved');
		const derived = [...body.querySelectorAll('.method-derived-list li')].map(text);
		const failingLevel = Number((derived[0] || '').match(/\d+/)?.[0]);
		assert(derived.length === 2 && failingLevel > 0
			&& derived[0] === `${MethodCopy.requirementLine(ReportText.requirementLabels.conformanceLevel, ReportText.outcomeLabels['not-met'])} – ${ReportText.levelFailing(failingLevel)}`
			&& derived[1].startsWith(MethodCopy.requirementLine(ReportText.requirementLabels.completeProcesses, '')),
			'the conformance level and complete processes are shown as derived, not chosen', derived.join(' | '));

		console.log('\nHTML report');
		const report = await htmlReport(booted);
		const scope = sectionText(report, 'Scope and conformance target');
		const methodology = sectionText(report, 'Methodology');
		const sample = sectionText(report, 'Sample');
		const conformance = sectionText(report, 'Conformance summary');
		assert(scope.includes(ReportText.technologies(joinWords(['HTML', 'CSS', 'JavaScript']))) && scope.includes(ReportText.alternateVersion('None')),
			'the scope names the technologies and the alternate version', scope);
		assert(methodology.includes('WCAG Evaluation Methodology (WCAG-EM) 2.0') && methodology.includes(ReportText.commissioned('Example Borough Council')),
			'the methodology names WCAG-EM 2.0 and the commissioner');
		assert(sample.includes(ReportText.structuredHeading) && sample.includes(ReportText.reason('The page most people arrive on')) && sample.includes(ReportText.reasonMissing)
			&& sample.includes(ReportText.randomHeading) && sample.includes(ReportText.randomMethod('Picked from the site map with a random number')) && sample.includes('Send a message'),
			'the sample separates the structured and random samples, with reasons, method and processes', sample);
		assert(conformance.includes(ReportText.requirementsHeading) && conformance.includes(ReportText.requirementLabels.nonInterference) && conformance.includes(ReportText.comparisonHeading),
			'the conformance summary carries the requirements and the comparison');

		console.log('\nDeleting a sample page');
		const homeDelete = [...document.querySelectorAll('#fs-details .sample-pages-manager [data-act], #fs-details .sample-pages-manager button')]
			.find(button => /remove|delete/i.test(button.getAttribute('aria-label') || button.textContent) && /Home/.test(button.getAttribute('aria-label') || ''));
		if (homeDelete) {
			homeDelete.click();
			await settle();
			document.querySelector('.confirm-overlay [data-act="confirm"], .app-modal [data-act="confirm"], .modal-overlay .btn-danger')?.click();
			await settle();
			const after = stored(window);
			assert(!after.samplePages.some(p => p.id === 'p-home') && after.processes[0].steps.length === 0,
				'a deleted page leaves no process step pointing at it', JSON.stringify(after.processes));
		} else {
			assert(false, 'the sample page list offers a way to delete Home');
		}
		booted.close();
	}

	{
		const audit = inventedAudit(completeAnswers());
		audit.samplePages[1].selection = 'random';
		const { window, document, close } = boot(audit);
		const details = document.querySelector('#fs-details details.method-record');
		details.open = true;
		details.dispatchEvent(new window.Event('toggle'));
		const comparison = () => text(details.querySelector('.method-comparison'));
		assert(comparison() === MethodCopy.comparisonNext(MethodCopy.comparisonActions.content),
			'with the checks finished the comparison asks for the content answer next', comparison());
		setValue(window, details.querySelector('#method-new-content'), 'no');
		assert(comparison() === MethodCopy.comparison.consistent, 'answering it completes the comparison', comparison());
		close();
	}

	{
		const audit = inventedAudit(completeAnswers());
		audit.samplePages[1].selection = 'random';
		audit.findings = [{ id: 92, section: 'p1-automated', wcag: '2.1.2', pages: [audit.samplePages[1].id], description: 'The menu traps keyboard focus.' }];
		const { window, document, close } = boot(audit);
		const details = document.querySelector('#fs-details details.method-record');
		details.open = true;
		details.dispatchEvent(new window.Event('toggle'));
		const line = text(details.querySelector('.method-comparison'));
		assert(line === 'Answer the content question. Failing only on random pages: 2.1.2 No Keyboard Trap. Add structured pages with that content and test them.',
			'a failure only the random page shows asks for structured pages as well as the open answer', line);
		close();
	}

	console.log('\nStatement status');
	{
		const audit = inventedAudit({ statement: { complianceStatus: 'fully' } });
		audit.checklist['q-p2-keyboard-access'].reportText = 'The send button on the contact form cannot be reached with a keyboard.';
		const booted = boot(audit);
		const { document } = booted;
		const panel = document.querySelector('.statement-panel');
		const select = panel && panel.querySelector('#statement-complianceStatus');
		const fully = select && select.querySelector('option[value="fully"]');
		assert(fully && fully.disabled && select.value === '', 'Fully compliant cannot be chosen while criteria fail, and a stored claim shows as unchosen');
		const callout = panel && panel.querySelector('.statement-status-callout');
		const failingCriteria = Number(text(callout).match(/\d+/)?.[0]);
		assert(callout && failingCriteria > 0
			&& text(callout).startsWith(`${WorkbenchCopy.statement.fullyUnavailable(failingCriteria)} ${WorkbenchCopy.statement.fullyStored}`)
			&& text(callout).includes(WorkbenchCopy.statement.fullyUnavailableNext),
			'a callout above the control says why and what to do next', text(callout));
		assert(callout && callout.compareDocumentPosition(select) & booted.window.Node.DOCUMENT_POSITION_FOLLOWING, 'the callout sits above the control it governs');
		const jump = panel.querySelector('[data-act="statement-failing-jump"]');
		assert(jump && text(jump) === WorkbenchCopy.statement.fullyUnavailableJump, 'the callout offers a jump to the failing findings');
		if (jump) {
			jump.click();
			const issues = panel.querySelector('.statement-issue-panel');
			assert(issues && issues.open && document.activeElement === issues.querySelector('summary'), 'the jump opens the failing issues and moves focus there');
		}
		booted.close();
	}
	{
		const booted = boot(inventedAudit({ ...completeAnswers(), statement: { complianceStatus: 'fully' } }));
		const panel = booted.document.querySelector('.statement-panel');
		const select = panel.querySelector('#statement-complianceStatus');
		assert(!select.querySelector('option[value="fully"]').disabled && select.value === 'fully' && !panel.querySelector('.statement-status-callout'),
			'with every check passing, Fully compliant is available and no callout shows');
		booted.close();
	}

	console.log('\nRetest sample');
	{
		const retest = { baseFileName: 'last-year.json', startedAt: '2026-03-01T00:00:00.000Z', baseFailingCriteria: [], baseSamplePageIds: ['p-home', 'p-search', 'p-form'] };
		const booted = boot(inventedAudit({ retest }));
		const callout = () => text(booted.document.querySelector('#fs-details .sample-retest-callout'));
		assert(callout() === `${WorkbenchCopy.samplePages.retestCarried(3, 3)} ${WorkbenchCopy.samplePages.retestReplace}`,
			'a retest names the pages carried over and asks for about half to be replaced', callout());
		booted.close();
		const replaced = boot(inventedAudit({ retest: { ...retest, baseSamplePageIds: ['p-home'] } }));
		const replacedText = text(replaced.document.querySelector('#fs-details .sample-retest-callout'));
		assert(replacedText === WorkbenchCopy.samplePages.retestCarried(1, 3), 'once half are replaced, only the count remains', replacedText);
		replaced.close();
		const fresh = boot(inventedAudit());
		assert(!fresh.document.querySelector('#fs-details .sample-retest-callout'), 'an audit that is not a retest shows no callout');
		fresh.close();
	}

	if (failures) {
		console.error(`\n${failures} WCAG-EM Workbench check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll WCAG-EM Workbench checks passed.');
	process.exit(0);
}

main();
