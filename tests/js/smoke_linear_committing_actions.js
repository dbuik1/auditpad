// Focused smoke for the Linear checklist's committing actions.
//
// Proves: clearing a phase's answers asks first, with the keeping outcome as
// the default focus, writes nothing until the clearing outcome is chosen,
// clears the answers while each check keeps its record, returns focus to the
// phase's menu button either way and says in a toast what changed; clearing
// one answer keeps the report detail, page tags and follow-up action stored
// beside the check, moves focus to the check's first radio, says so in the
// toast, and Undo there puts the answer back; ticking "Covered in summary" keeps focus inside the helper, on the
// row that is now current, and writes a status line naming the covered issue
// and the next one, inside the summary editor, and focus stays on
// that row when the status line clears itself; and on Settings › Audit
// screen a preset, a switch and Back to the preset's defaults each change
// the page and storage at once, and trying a preset never costs a person
// their own switches: Custom brings them back.
//
// Run: node tests/js/smoke_linear_committing_actions.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { bootWorkbench } = require('./helpers/boot-workbench.js');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

const SEED = {
	projectDetails: { 'project-title': 'Committing actions smoke', 'project-url': 'https://example.test', browsers: ['Chrome'], browserVersions: { Chrome: '125' }, automatedTools: ['axe'], contacts: [{ name: 'Team', email: 'team@example.test', phone: '', other: '' }] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }, { id: 'search', name: 'Search', url: 'https://example.test/search' }],
	checklist: {
		'q-p1-alttext-exists': { answer: 'yes', reportText: 'All images carry alternative text.' },
		'q-p2-tooltips': { answer: 'no', pages: ['search'], reportText: 'Tooltips are not reachable by keyboard.', recommendation: 'Ensure tooltips open on keyboard focus.' },
		'q-p2-keyboard-access': { answer: 'no', pages: ['home'], reportText: 'The carousel cannot be reached with the keyboard.' },
		's-summary-text': { details: 'The site has some keyboard problems.' },
	},
	findings: [{ id: 1, section: 'p1-automated', description: 'Missing form label on search box', tool: 'axe', pages: ['search'], wcag: '1.3.1 Info and Relationships', severity: 'high' }],
	elementLog: [],
	followUpItems: [{ id: 'fu-1', text: 'Ensure tooltips open on keyboard focus.', pages: ['search'], sourceRecommendations: ['q-p2-tooltips'] }],
};

function boot(extraStorage = {}) {
	const booted = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditMode', 'linear');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(SEED));
			Object.entries(extraStorage).forEach(([key, value]) => win.localStorage.setItem(key, value));
		},
	});
	booted.document.getElementById('expand-all-btn')?.click();
	booted.stored = () => JSON.parse(booted.window.localStorage.getItem('a11yAuditData'));
	booted.click = el => el.dispatchEvent(new booted.window.Event('click', { bubbles: true }));
	booted.change = el => el.dispatchEvent(new booted.window.Event('change', { bubbles: true }));
	return booted;
}

// Every committing step ends in a queued write (the dialog's focus move, the
// announcer's text), so each wait is for the condition, not for a duration.
// The deadline only catches a hang: rebuilding a whole phase takes jsdom
// seconds on a loaded machine.
const waitFor = (name, check, ms = 60000) => new Promise((resolve, reject) => {
	const started = Date.now();
	const poll = () => {
		if (check()) return resolve();
		if (Date.now() - started > ms) return reject(new Error(`timed out waiting for ${name}`));
		setTimeout(poll, 10);
	};
	poll();
});

(async () => {
	console.log('Clear a phase');
	{
		const { window, document, stored, click, close } = boot();
		const copy = window.WorkbenchCopy.checklistActions;
		const button = document.querySelector('#fs-phase3 .reset-phase-btn');
		// The item is chosen from the phase's menu, which closes behind it, so
		// focus comes back to the menu button.
		const menuButton = document.getElementById('fs-phase3-menu-btn');
		assert(!!button && button.textContent.trim() === copy.clearPhase, 'the phase control is labelled Clear answers');
		assert(!/reset/i.test(button.textContent), 'the phase control does not use the banned verb');
		const keysBefore = Object.keys(stored().checklist).sort().join(',');
		click(button);
		await waitFor('the confirmation to take focus', () => document.activeElement?.dataset?.act === 'cancel');
		const dialog = document.querySelector('.app-confirm-overlay');
		assert(!!dialog, 'clearing a phase opens a confirmation first');
		assert(dialog?.querySelector('h2')?.textContent === copy.clearPhaseHeading(2, 'Phase 3'), 'the confirmation names the phase and counts its answers');
		assert(dialog?.querySelector('p')?.textContent === copy.clearPhaseMessage, 'the confirmation names what is cleared and what is kept');
		const keep = dialog?.querySelector('[data-act="cancel"]');
		const clear = dialog?.querySelector('[data-act="confirm"]');
		assert(keep?.textContent === copy.clearPhaseKeep && clear?.textContent === copy.clearPhaseConfirm, 'the buttons name each outcome');
		assert(document.activeElement === keep, 'the keeping outcome holds the default focus');
		assert(clear?.classList.contains('btn-danger'), 'the clearing outcome takes the danger variant');
		assert(Object.keys(stored().checklist).sort().join(',') === keysBefore, 'nothing is written while the confirmation is open');
		click(keep);
		await waitFor('the confirmation to close', () => !document.querySelector('.app-confirm-overlay'));
		assert(!document.querySelector('.app-confirm-overlay'), 'keeping closes the confirmation');
		assert(Object.keys(stored().checklist).sort().join(',') === keysBefore, 'keeping leaves every record in storage');
		assert(document.activeElement === menuButton, 'keeping returns focus to the phase control');
		assert(document.querySelector('input[name="q-p2-tooltips"]:checked')?.value === 'no', 'keeping leaves the radios as they were');

		click(button);
		await waitFor('the confirmation to open again', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		click(document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the toast to be written', () => !!document.querySelector('.undo-toast-text')?.textContent);
		assert(!document.querySelector('.app-confirm-overlay'), 'clearing closes the confirmation');
		assert(stored().checklist['q-p2-tooltips']?.answer === undefined && stored().checklist['q-p2-keyboard-access']?.answer === undefined, 'clearing removes every answer in the phase');
		assert(!!stored().checklist['q-p2-tooltips']?.reportText && !!stored().checklist['q-p2-keyboard-access']?.reportText, 'clearing keeps each check record and its wording');
		assert(!!stored().checklist['q-p1-alttext-exists'], 'clearing one phase leaves the other phases alone');
		assert(!document.querySelector('#fs-phase3 input[type="radio"]:checked'), 'clearing unticks every radio in the phase');
		assert(document.activeElement?.closest?.('#fs-phase3 > legend .legend-actions'), 'clearing keeps focus on the phase control');
		const toast = document.querySelector('.undo-toast-text');
		const unanswered = Number(((toast?.textContent || '').match(/\d+/g) || [])[1]);
		assert(unanswered > 1 && toast.textContent === copy.phaseCleared('Phase 3', unanswered), `the toast says what changed and what comes next (${toast?.textContent})`);
		assert(toast?.getAttribute('role') === 'status', 'the toast text is a status, read without moving focus');
		window.close(); close();
	}

	console.log('Clear one answer');
	{
		const { document, stored, click, close } = boot();
		const copy = document.defaultView.WorkbenchCopy.checklistActions;
		const item = document.querySelector('.checklist-item[data-question-id="q-p2-tooltips"]');
		const button = item.querySelector('.reset-btn');
		assert(button?.textContent.trim() === copy.clearAnswer, 'an answered check offers the Clear answer control');
		click(button);
		await waitFor('the toast to be written', () => !!document.querySelector('.undo-toast-text')?.textContent);
		const record = stored().checklist['q-p2-tooltips'];
		assert(!!record && record.answer === undefined, 'the answer is cleared');
		assert(record?.reportText === 'Tooltips are not reachable by keyboard.', 'the report wording survives the clear');
		assert(JSON.stringify(record?.pages) === '["search"]', 'the page tags survive the clear');
		assert(record?.recommendation === 'Ensure tooltips open on keyboard focus.', 'the follow-up action survives the clear');
		assert(!item.querySelector('input[type="radio"]:checked'), 'no radio stays selected');
		assert(!item.querySelector('.reset-btn'), 'the control goes once there is no answer');
		assert(document.activeElement === item.querySelector('input[name="q-p2-tooltips"]'), 'focus moves to the first radio of the check');
		const toast = document.querySelector('.undo-toast-text');
		assert(toast?.textContent === copy.answerCleared, `the toast says what was kept (${toast?.textContent})`);
		assert(!document.querySelector('.app-confirm-overlay'), 'clearing one answer asks nothing, as choosing another radio would not');
		click(document.querySelector('.undo-toast-undo'));
		assert(stored().checklist['q-p2-tooltips']?.answer === 'no' && item.querySelector('input[name="q-p2-tooltips"]:checked')?.value === 'no', 'Undo puts the answer back');
		assert(document.activeElement === item.querySelector('input[name="q-p2-tooltips"]:checked'), 'Undo returns focus to the restored answer');
		close();
	}

	console.log('Covered in summary');
	{
		const { document, stored, change, close } = boot();
		const queueCopy = document.defaultView.WorkbenchCopy.summaryQueue;
		// The list to cover lives in the summary editor dialog.
		document.querySelector('#linear-mode-container .summary-editor-open-btn').dispatchEvent(new document.defaultView.Event('click', { bubbles: true }));
		const editor = document.querySelector('.summary-editor-overlay');
		assert(!!editor, 'the summary editor opens');
		// A dialog settles its first focus again one task after it opens, so
		// yield that task before the tick, as a person's click always would.
		await new Promise(resolve => setTimeout(resolve, 0));
		const helper = editor.querySelector('.summary-helper');
		const rows = () => Array.from(helper.querySelectorAll('.summary-helper-row')).map(row => row.dataset.summaryKey);
		assert(rows().length >= 3, `the queue holds several issues (${rows().length})`);
		const current = helper.querySelector('.summary-helper-row.is-current .summary-coverage-check');
		const currentKey = current.dataset.summaryKey;
		const currentTitle = helper.querySelector('.summary-helper-row.is-current .summary-helper-title').textContent.trim();
		const nextTitle = helper.querySelector('.summary-helper-upcoming .summary-helper-row .summary-helper-title').textContent.trim();
		current.focus();
		current.checked = true;
		change(current);
		assert(stored().summaryCoverage[currentKey] === true, 'ticking stores the coverage');
		assert(document.activeElement !== document.body, 'focus does not fall to the body');
		assert(helper.contains(document.activeElement) && editor.contains(document.activeElement), 'focus stays inside the helper, inside the dialog');
		assert(document.activeElement?.matches('.summary-helper-row.is-current .summary-coverage-check'), 'focus lands on the checkbox of the row that is now current');
		const status = helper.querySelector('.summary-helper-status');
		assert(status?.textContent === queueCopy.covered(currentTitle, nextTitle), `the status names the covered issue and the next one (${status?.textContent})`);
		assert(!status?.classList.contains('visually-hidden'), 'the status line is shown');

		// The status line clears itself after a moment; focus has to survive that.
		const landed = document.activeElement;
		const inlineStatus = () => editor.querySelector('.summary-helper .summary-helper-status');
		await waitFor('the status line to clear', () => inlineStatus()?.textContent === '', 10000);
		const clearedStatus = inlineStatus();
		assert(clearedStatus?.textContent === '' && clearedStatus.classList.contains('visually-hidden'), 'the status line empties and hides once it expires');
		assert(document.activeElement === landed && landed.isConnected, 'focus stays on the same checkbox after the status expires');
		assert(document.activeElement !== document.body, 'focus does not fall to the body when the status expires');

		// Unticking from the covered list keeps that list open and the focus on the same row.
		const covered = helper.querySelector('.summary-helper-covered');
		covered.open = true;
		const coveredCheck = covered.querySelector(`.summary-coverage-check[data-summary-key="${currentKey}"]`);
		coveredCheck.focus();
		coveredCheck.checked = false;
		change(coveredCheck);
		assert(stored().summaryCoverage[currentKey] === false, 'unticking stores the change');
		assert(helper.contains(document.activeElement) && document.activeElement?.dataset.summaryKey === currentKey, 'unticking keeps focus on the same row at its new place');
		assert(helper.querySelector('.summary-helper-status')?.textContent === queueCopy.uncovered(currentTitle), 'unticking writes its own status');
		close();
	}

	console.log('Audit screen settings save as they change');
	{
		const { window, document, click, change, close } = boot({ a11yLinearWorkspacePreset: 'balanced', a11yLinearWorkspaceSettings: JSON.stringify({ summaryComposer: false }) });
		const linear = document.getElementById('linear-mode-container');
		const settingsKey = () => window.localStorage.getItem('a11yLinearWorkspaceSettings');
		const presetKey = () => window.localStorage.getItem('a11yLinearWorkspacePreset');
		assert(settingsKey() === '{"summaryComposer":false}' && linear.dataset.linearShowSummaryComposer === 'false', 'the customisation is stored and applied at boot');
		openSettingsPage(document, 'screen');
		const menu = () => document.getElementById('field-preset');
		const back = () => document.querySelector('.settings-page [data-back]');
		const box = () => document.querySelector('.settings-page .linear-workspace-component-toggle[value="summaryComposer"]');
		const changedMark = () => box().closest('.settings-row').querySelector('.settings-row-changed');
		const choose = value => { menu().value = value; change(menu()); };
		assert(menu().value === 'custom' && !back().hidden && !box().checked && !changedMark().hidden,
			'a switch changed from its preset reads as Custom, marks its row and offers the way back');

		choose('full');
		assert(presetKey() === 'full' && linear.dataset.linearPreset === 'full' && linear.dataset.linearShowSummaryComposer === 'true',
			'choosing a preset changes storage and the page at once');
		assert(settingsKey() === null && menu().value === 'full' && back().hidden, 'the preset starts from its own defaults');
		choose('custom');
		assert(presetKey() === 'balanced' && settingsKey() === '{"summaryComposer":false}' && linear.dataset.linearShowSummaryComposer === 'false',
			'Custom brings the person\'s own switches back, on the preset they came from');

		click(back());
		assert(settingsKey() === null && presetKey() === 'balanced' && linear.dataset.linearShowSummaryComposer === 'true',
			'Back to the preset puts its defaults in storage and on the page');
		assert(menu().value === 'balanced' && back().hidden && changedMark().hidden && document.activeElement === menu(),
			'nothing reads as changed then, and focus moves to the menu as the button goes');
		choose('custom');
		assert(settingsKey() === '{"summaryComposer":false}', 'going back is undone the same way');
		box().click();
		assert(settingsKey() === null && menu().value === 'balanced', 'a switch put back to its default is no longer a change');
		closeSettings(document);
		assert(!menu() && presetKey() === 'balanced' && settingsKey() === null, 'closing Settings changes nothing');
		close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll Linear committing-action checks passed');
	process.exit(failures ? 1 : 0);
})();
