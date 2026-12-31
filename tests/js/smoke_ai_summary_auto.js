// Focused smoke for automatic summary drafting in the summary editor.
//
// Drives the real editor in jsdom against the local OpenAI-compatible mock and
// proves the properties automatic drafting is only safe with:
//   - opening the editor drafts the queue's uncovered issues without a press,
//     once summary drafting is on and automatic drafting is left on, and the
//     draft is offered beside the field, never written into it;
//   - the opening part carries the audit-wide data and later parts do not;
//   - a long queue is drafted in parts, the busy line names the part, and
//     Stop keeps the parts already drafted;
//   - an issue already drafted is not asked about again, on reopening or
//     after a reload, until what it would be drafted from changes;
//   - each queue row a paragraph describes points at that paragraph, and
//     the numbers in those pointers and in the Insert labels follow the list
//     on screen as paragraphs are inserted;
//   - an issue the draft left out of every paragraph is recorded, is not
//     sent again on its own until it changes, and its queue row names the
//     next action;
//   - Insert all records which issues were drafted, and one press marks
//     them covered, naming the next step and moving focus to it;
//   - nothing is sent with automatic drafting off, with the feature off, in
//     Proofread only, or on a tutorial practice page;
//   - under Proofread only the editor offers a proofread of the summary
//     alone, through the report proofread's suggestions.
//
// Run: node tests/js/smoke_ai_summary_auto.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { createGate } = require('./helpers/openai-mock');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const { openSettingsPage } = require('./helpers/settings-pages');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.summary;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const PROOFREAD = WorkbenchCopy.aiFeatures.proofread;
const SUMMARY_WORDING = 'The team behind the service has fixed most of the barriers that were found on the pages tested.';
const CRITERION_KEY = 'criterion:q-p1-alttext-exists';
const KEYBOARD_KEY = 'criterion:q-p2-keyboard-access';
const AUTOMATED_KEY = 'automated:1';
const OPENING = 'People who use a screen reader or a keyboard met barriers on the pages tested.';
const BODY = 'Images lack text alternatives and the filter chips cannot be reached with the keyboard.';

function reply(paragraphs, extra = {}) {
	return { status: 200, json: chatReply(Object.assign({ paragraphs, themes: [], uncovered_entry_keys: [] }, extra)) };
}

const fullReply = () => reply([
	{ text: OPENING, entry_keys: [] },
	{ text: BODY, entry_keys: [CRITERION_KEY, KEYBOARD_KEY] },
], { uncovered_entry_keys: [AUTOMATED_KEY] });

async function openEditor(kit, expect = 'idle') {
	kit.click(kit.document.querySelector('#linear-mode-container .summary-editor-open-btn'));
	if (expect === 'proposal') {
		await kit.until(() => kit.document.querySelector('.summary-editor-modal .ai-summary-slot .ai-proposal'));
	} else if (typeof expect === 'function') {
		await kit.until(expect);
	} else {
		await kit.until(() => kit.document.querySelector('.summary-editor-modal'));
		await kit.idle();
		await kit.settle(40);
	}
	return kit.document.querySelector('.summary-editor-modal');
}

function closeEditor(kit) {
	const close = kit.document.querySelector('.summary-editor-modal .modal-actions [data-act="close"]');
	if (close) kit.click(close);
}

// An audit with many automated findings on one criterion, so the queue runs
// past one part.
function longAudit() {
	const findings = [];
	for (let id = 1; id <= 20; id += 1) {
		findings.push({
			id,
			section: 'p1-automated',
			tool: 'axe',
			description: `Form field ${id} has no associated label.`,
			page: 'home',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
		});
	}
	return sampleAudit({ findings });
}

async function run() {
	console.log('Workbench AI summary drafting on opening the editor');

	// ---- 1. opening the editor drafts, and the auditor finishes the job ---
	let saved = null;
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [fullReply()],
		});
		check('nothing is sent before the editor opens', kit.completions().length === 0);
		const editor = await openEditor(kit, 'proposal');
		const context = kit.sentContext();
		check('a queue that fits one part is sent whole, with no part marker',
			context.draftPart === undefined
			&& JSON.stringify(context.failingCriteria.map(entry => entry.key)) === JSON.stringify([CRITERION_KEY, KEYBOARD_KEY, AUTOMATED_KEY]),
			JSON.stringify(context.draftPart));
		check('the part that writes the opening carries the audit-wide data',
			context.auditStandard === 'WCAG 2.2 AA' && Array.isArray(context.criterionCounts), Object.keys(context).join(', '));
		const proposal = editor.querySelector('.ai-summary-slot .ai-proposal');
		check('the draft is offered beside the field', !!proposal);
		check('the summary field is untouched', editor.querySelector('#summary-editor-text').value === '');
		check('focus stays in the summary the auditor is reading',
			kit.document.activeElement === editor.querySelector('#summary-editor-text'));
		check('the AI never ticks Covered in summary',
			Array.from(editor.querySelectorAll('.summary-coverage-check')).every(box => !box.checked));

		// Each row a paragraph describes points at that paragraph.
		const jumps = Array.from(editor.querySelectorAll('.summary-editor-helper .summary-ai-drafted-jump'));
		const jumpFor = key => editor.querySelector(`.summary-editor-helper .summary-helper-row[data-summary-key="${key}"] .summary-ai-drafted-jump`);
		check('each queue row a paragraph describes names that paragraph',
			jumps.length === 2 && jumpFor(CRITERION_KEY)?.textContent === COPY.drafted(2) && jumpFor(KEYBOARD_KEY)?.textContent === COPY.drafted(2),
			jumps.map(button => button.textContent).join(' | '));
		check('a row no paragraph describes names none', !jumpFor(AUTOMATED_KEY));
		kit.click(jumpFor(CRITERION_KEY));
		const target = kit.document.activeElement;
		check('the row\'s button moves focus to the paragraph it names',
			target && target.matches('.ai-summary-paragraph') && target.textContent.includes(BODY));

		check('no issue is offered to mark covered before anything is inserted',
			!editor.querySelector('.ai-summary-mark-covered'));

		// The issue no paragraph names is recorded as left out, and its row
		// says what to do next.
		const leftOutHint = key => editor.querySelector(`.summary-editor-helper .summary-helper-row[data-summary-key="${key}"] .summary-ai-left-out`);
		check('the issue the draft left out is recorded under its fingerprint',
			kit.stored().aiSummaryDrafts?.[AUTOMATED_KEY]?.outcome === 'left-out'
			&& /^fai1:/.test(kit.stored().aiSummaryDrafts[AUTOMATED_KEY].fingerprint),
			JSON.stringify(kit.stored().aiSummaryDrafts));
		check('the left-out issue\'s row names the next action',
			leftOutHint(AUTOMATED_KEY)?.textContent === COPY.leftOut, leftOutHint(AUTOMATED_KEY)?.textContent);
		check('rows a paragraph describes carry no left-out line', !leftOutHint(CRITERION_KEY) && !leftOutHint(KEYBOARD_KEY));

		// Inserting the opening alone closes up the numbering: the paragraph
		// left on offer is shown first, and its Insert and the queue's
		// pointer both call it paragraph 1.
		installExecCommand(kit.window);
		kit.click(editor.querySelector('.ai-summary-slot .ai-suggestion-accept[data-part="0"]'));
		const left = Array.from(editor.querySelectorAll('.ai-summary-slot .ai-summary-paragraph'));
		check('the inserted paragraph leaves the list', left.length === 1 && left[0].textContent.includes(BODY), String(left.length));
		const insertOne = left[0] && left[0].querySelector('.ai-suggestion-accept');
		check('the remaining paragraph\'s Insert names the number it is shown under',
			insertOne?.getAttribute('aria-label') === COPY.insertLabel(1), insertOne?.getAttribute('aria-label'));
		check('the queue points at the same number',
			jumpFor(CRITERION_KEY)?.textContent === COPY.drafted(1) && jumpFor(KEYBOARD_KEY)?.textContent === COPY.drafted(1),
			jumpFor(CRITERION_KEY)?.textContent);
		kit.click(jumpFor(KEYBOARD_KEY));
		check('the renumbered pointer still moves focus to its paragraph',
			kit.document.activeElement && kit.document.activeElement.matches('.ai-summary-paragraph')
			&& kit.document.activeElement.textContent.includes(BODY));

		// Insert all.
		kit.click(editor.querySelector('.ai-summary-slot .ai-suggestion-primary'));
		const field = editor.querySelector('#summary-editor-text');
		check('Insert all adds every paragraph', field.value === `${OPENING}\n\n${BODY}`, JSON.stringify(field.value));
		check('the status line says what to do next',
			editor.querySelector('.ai-summary-slot .ai-suggestion-status')?.textContent === COPY.insertedStatus);
		const drafts = kit.stored().aiSummaryDrafts || {};
		check('the audit records which issues were drafted and inserted',
			drafts[CRITERION_KEY]?.outcome === 'inserted' && drafts[KEYBOARD_KEY]?.outcome === 'inserted'
			&& drafts.opening?.outcome === 'inserted' && /^fai1:/.test(drafts[CRITERION_KEY].fingerprint)
			&& drafts[AUTOMATED_KEY]?.outcome === 'left-out',
			JSON.stringify(drafts));
		check('the AI still has not ticked Covered in summary',
			Object.values(kit.stored().summaryCoverage || {}).every(value => value !== true));

		// One press marks the drafted issues covered.
		const mark = editor.querySelector('.ai-summary-mark-covered');
		check('the one-press mark is offered once drafted paragraphs are in', mark?.textContent === COPY.markCovered);
		kit.click(mark);
		const coverage = kit.stored().summaryCoverage || {};
		check('the drafted issues are marked covered and the rest are not',
			coverage[CRITERION_KEY] === true && coverage[KEYBOARD_KEY] === true && coverage[AUTOMATED_KEY] !== true,
			JSON.stringify(coverage));
		const status = editor.querySelector('.summary-editor-helper .summary-helper-status');
		check('the confirmation names the next step', status?.textContent === COPY.markedCovered(2, 1), status?.textContent);
		const next = kit.document.activeElement;
		check('focus moves to the next issue still to cover',
			next && next.matches('.summary-coverage-check') && next.dataset.summaryKey === AUTOMATED_KEY,
			next ? next.outerHTML.slice(0, 120) : 'none');
		check('the mark is gone once there is nothing left for it to mark', !editor.querySelector('.ai-summary-mark-covered'));

		// Reopening asks about nothing new.
		closeEditor(kit);
		await kit.until(() => !kit.document.querySelector('.summary-editor-modal'));
		await openEditor(kit, 'idle');
		check('reopening the editor does not ask again about issues already drafted', kit.completions().length === 1,
			String(kit.completions().length));
		saved = kit.stored();
		await kit.close();
	}

	// ---- 2. a reload remembers, and a changed issue is drafted alone -------
	{
		const kit = await bootAiWorkbench({
			audit: saved,
			features: { 'summary-draft': true },
			completions: [reply([{ text: BODY, entry_keys: [AUTOMATED_KEY] }])],
		});
		const editor = await openEditor(kit, 'idle');
		check('after a reload the issue the draft left out is not sent again on its own', kit.completions().length === 0,
			String(kit.completions().length));
		const hint = () => editor.querySelector(`.summary-editor-helper .summary-helper-row[data-summary-key="${AUTOMATED_KEY}"] .summary-ai-left-out`);
		check('its row still names the next action after a reload', hint()?.textContent === COPY.leftOut);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.until(() => editor.querySelector('.ai-summary-slot .ai-proposal'));
		const context = kit.sentContext();
		check('asking again from the button sends the left-out issue',
			kit.completions().length === 1 && context
			&& JSON.stringify(context.failingCriteria.map(entry => entry.key)) === JSON.stringify([AUTOMATED_KEY]),
			context ? JSON.stringify(context.failingCriteria.map(entry => entry.key)) : 'no request');
		const jump = editor.querySelector(`.summary-editor-helper .summary-helper-row[data-summary-key="${AUTOMATED_KEY}"] .summary-ai-drafted-jump`);
		check('once a paragraph describes it, the row points at the paragraph instead',
			jump?.textContent === COPY.drafted(1) && !hint(), jump?.textContent);
		await kit.close();
	}
	{
		// A left-out issue whose wording changes is sent again on its own.
		const changed = JSON.parse(JSON.stringify(saved));
		changed.findings = changed.findings.map(finding => (finding.id === 1 ? Object.assign({}, finding, { description: 'The search field has no visible label at all.' }) : finding));
		const kit = await bootAiWorkbench({
			audit: changed,
			features: { 'summary-draft': true },
			completions: [reply([{ text: BODY, entry_keys: [AUTOMATED_KEY] }])],
		});
		await openEditor(kit, 'proposal');
		const context = kit.sentContext();
		check('a left-out issue that changed is drafted again on its own',
			kit.completions().length === 1 && context
			&& JSON.stringify(context.failingCriteria.map(entry => entry.key)) === JSON.stringify([AUTOMATED_KEY]),
			context ? JSON.stringify(context.failingCriteria.map(entry => entry.key)) : 'no request');
		await kit.close();
	}
	{
		const changed = JSON.parse(JSON.stringify(saved));
		changed.summaryCoverage = { [AUTOMATED_KEY]: true };
		changed.checklist['q-p1-alttext-exists'].reportText = 'Images on the home page carry no text alternative at all.';
		const kit = await bootAiWorkbench({
			audit: changed,
			features: { 'summary-draft': true },
			completions: [reply([{ text: BODY, entry_keys: [CRITERION_KEY] }])],
		});
		await openEditor(kit, 'proposal');
		const context = kit.sentContext();
		check('an issue whose wording changed is drafted again, and on its own',
			kit.completions().length === 1 && context
			&& JSON.stringify(context.failingCriteria.map(entry => entry.key)) === JSON.stringify([CRITERION_KEY]),
			context ? JSON.stringify(context.failingCriteria.map(entry => entry.key)) : 'no request');
		check('a summary already written gets no second opening, and no audit-wide data',
			context && JSON.stringify(context.draftPart) === JSON.stringify({ part: 1, of: 1, writeOpening: false })
			&& context.auditStandard === undefined && context.criterionCounts === undefined,
			context ? JSON.stringify(context.draftPart) : '');
		await kit.close();
	}

	// ---- 3. a long queue in parts, and Stop keeps what was drafted ---------
	{
		const gate = createGate();
		const kit = await bootAiWorkbench({
			audit: longAudit(),
			features: { 'summary-draft': true },
			completions: [
				reply([{ text: OPENING, entry_keys: [] }, { text: BODY, entry_keys: [CRITERION_KEY] }]),
				Object.assign(reply([{ text: BODY, entry_keys: [] }]), { gate }),
			],
		});
		kit.click(kit.document.querySelector('#linear-mode-container .summary-editor-open-btn'));
		await gate.arrived;
		const editor = await kit.until(() => kit.document.querySelector('.summary-editor-modal .ai-summary-slot .ai-cancel')
			&& kit.document.querySelector('.summary-editor-modal'));
		const first = kit.sentContext(0);
		const second = kit.sentContext(1);
		check('a long queue is drafted in parts, in order',
			kit.completions().length === 2 && first.failingCriteria.length + second.failingCriteria.length === 22
			&& first.failingCriteria.length <= 15 && second.failingCriteria.length <= 15,
			`${kit.completions().length} requests`);
		check('the first part writes the opening and carries the audit-wide data',
			JSON.stringify(first.draftPart) === JSON.stringify({ part: 1, of: 2, writeOpening: true }) && first.auditStandard === 'WCAG 2.2 AA',
			JSON.stringify(first.draftPart));
		check('a later part writes no opening and carries no audit-wide data',
			JSON.stringify(second.draftPart) === JSON.stringify({ part: 2, of: 2, writeOpening: false })
			&& second.auditStandard === undefined && second.criterionCounts === undefined,
			JSON.stringify(second.draftPart));
		const busy = editor.querySelector('.ai-summary-slot .ai-action-btn');
		check('the busy line names the part being drafted', busy?.textContent.trim() === COPY.progress(2, 2), busy?.textContent);
		const stop = editor.querySelector('.ai-summary-slot .ai-cancel');
		check('the run can be stopped, and the control says Stop', stop?.textContent === COPY.stop);
		stop.focus();
		kit.click(stop);
		await kit.until(() => kit.abortedRequests() === 1 && editor.querySelector('.ai-summary-slot .ai-proposal'));
		check('Stop reaches the request in flight', kit.abortedRequests() === 1, String(kit.abortedRequests()));
		const proposal = editor.querySelector('.ai-summary-slot .ai-proposal');
		check('the part drafted before Stop stays on offer',
			!!proposal && proposal.textContent.includes(OPENING) && proposal.textContent.includes(BODY));
		check('the draft says the run was stopped and how far it got',
			proposal?.querySelector('.ai-suggestion-status')?.textContent === COPY.stopped(1, 2),
			proposal?.querySelector('.ai-suggestion-status')?.textContent);
		check('the opening comes first', proposal?.querySelector('.ai-summary-paragraph .ai-proposal-text')?.textContent === OPENING);
		gate.release();
		await kit.idle();
		await kit.settle(40);
		check('an answer arriving after Stop changes nothing', kit.completions().length === 2
			&& editor.querySelectorAll('.ai-summary-slot .ai-summary-paragraph').length === 2);
		await kit.close();
	}

	// ---- 4. AI assistance says when the summary is sent on its own --------
	for (const autoDraft of [true, false]) {
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			contextOptions: { 'summary-draft': { autoDraft } },
			completions: [fullReply()],
		});
		openSettingsPage(kit.document, 'ai');
		const row = await kit.until(() => kit.document.querySelector('.ai-settings-overlay .ai-feature[data-feature="summary-draft"]'));
		const saysSo = !!row && row.querySelector('.ai-sent').textContent.includes(WorkbenchCopy.ai.autoRunNote);
		const option = row && row.querySelector('.ai-context-option[value="autoDraft"]');
		if (autoDraft) {
			check('AI assistance says the summary is sent when the editor opens', saysSo);
			check('automatic drafting has its own named switch, ticked once the auditor turns it on',
				!!option && option.checked && option.closest('label').textContent.trim() === WorkbenchCopy.ai.optionLabels['summary-draft'].autoDraft);
		} else {
			check('with automatic drafting off, AI assistance does not say it runs on its own', !!row && !saysSo && option?.checked === false);
		}
		await kit.close();
	}

	// ---- 5. when nothing is sent -----------------------------------------
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			contextOptions: { 'summary-draft': { autoDraft: false } },
			completions: [fullReply()],
		});
		const editor = await openEditor(kit, 'idle');
		check('with automatic drafting off, opening the editor sends nothing', kit.completions().length === 0);
		check('and the drafting action is still offered', !!editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({ audit: sampleAudit(), features: {}, completions: [fullReply()] });
		await openEditor(kit, 'idle');
		check('with summary drafting off, opening the editor sends nothing', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true, 'report-proofread': true },
			writingMode: 'proofread',
			completions: [fullReply()],
		});
		const editor = await openEditor(kit, 'idle');
		check('in Proofread only, opening the editor sends nothing', kit.completions().length === 0);
		check('and no drafting action is offered', !editor.querySelector('.ai-summary-slot [data-ai-feature="summary-draft"].ai-action-btn'));
		await kit.close();
	}

	// ---- 6. Proofread only: a proofread of the summary alone ---------------
	{
		const audit = sampleAudit();
		audit.checklist['s-summary-text'] = { details: SUMMARY_WORDING };
		const kit = await bootAiWorkbench({
			audit,
			features: { 'summary-draft': true, 'report-proofread': true },
			writingMode: 'proofread',
			completions: [{ status: 200, json: chatReply({ issues: [
				{ field_key: 'summary', kind: 'length', offending_text: 'barriers that were found', suggested_text: 'barriers found' },
				{ field_key: 'check:q-p1-alttext-exists', kind: 'spelling', offending_text: 'text alternative', suggested_text: 'text alternatives' },
			] }) }],
		});
		const editor = await openEditor(kit, 'idle');
		const action = editor.querySelector('.ai-summary-slot .ai-action-btn[data-ai-feature="report-proofread"]');
		check('the editor offers a proofread of the summary', action?.textContent === PROOFREAD.summaryAction, action?.textContent);
		check('the proofread waits for its button', kit.completions().length === 0);
		kit.click(action);
		await kit.until(() => editor.querySelector('.ai-summary-slot .ai-proofread-item'));
		const keys = (kit.sentContext()?.reportStrings || []).map(entry => entry.key);
		check('only the summary is sent', JSON.stringify(keys) === JSON.stringify(['summary']), keys.join(', '));
		const items = Array.from(editor.querySelectorAll('.ai-summary-slot .ai-proofread-item'));
		check('only the summary\'s correction is offered, beside the field', items.length === 1 && items[0].textContent.includes('that were found'),
			String(items.length));
		const acceptButton = items[0] && items[0].querySelector('.ai-suggestion-primary');
		check('the correction\'s Accept names where it applies',
			acceptButton?.getAttribute('aria-label') === PROOFREAD.acceptLabel(1, PROOFREAD.locations.summary));
		kit.click(acceptButton);
		const corrected = SUMMARY_WORDING.replace('barriers that were found', 'barriers found');
		check('Accept corrects the summary in the editor and in the audit',
			editor.querySelector('#summary-editor-text').value === corrected
			&& kit.stored().checklist['s-summary-text'].details === corrected,
			editor.querySelector('#summary-editor-text').value);
		const done = kit.document.activeElement;
		check('focus moves to the line saying what was done',
			done && done.matches('.ai-suggestion-status') && done.textContent === PROOFREAD.accepted(PROOFREAD.locations.summary),
			done ? done.outerHTML.slice(0, 120) : 'none');
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true, 'report-proofread': true },
			writingMode: 'proofread',
			completions: [],
		});
		const editor = await openEditor(kit, 'idle');
		const hint = editor.querySelector('.ai-summary-slot .ai-proofread-slot .field-hint');
		check('with no summary written yet, the editor says to write it first',
			hint?.textContent === PROOFREAD.summaryEmpty && !editor.querySelector('.ai-summary-slot .ai-action-btn'), hint?.textContent);
		await kit.close();
	}
	{
		const kit = await bootAiWorkbench({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [fullReply()],
			beforeScripts(window) {
				window.localStorage.setItem('a11yTutorialState', JSON.stringify({ active: true, chapter: 'setup', step: 0 }));
			},
		});
		const practising = kit.window.eval('WorkbenchTutorial.practising()');
		const opener = kit.document.querySelector('#linear-mode-container .summary-editor-open-btn');
		if (opener) await openEditor(kit, 'idle');
		check('on a tutorial practice page, opening the editor sends nothing',
			practising === true && kit.completions().length === 0, `practising ${practising}, ${kit.completions().length} requests`);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll automatic summary drafting checks passed');
	process.exit(failures ? 1 : 0);
}

run();
