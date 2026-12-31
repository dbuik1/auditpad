// Focused smoke for the Linear phase actions.
//
// Proves: a phase with answers offers Clear answers and Delete everything in
// this phase in one menu beside its heading, named for the phase, with the
// delete last after a separator and nothing in the failure colour; a phase
// with nothing to clear keeps the delete alone inside the same menu. Clear
// answers removes the answers only, so each check's screenshot, page tags,
// browser notes and report wording and the phase's findings stay; its
// confirmation counts the answers and its toast names the next action, and
// Undo puts every answer back. Delete everything in this phase lists every
// kind of data it removes with its count, writes nothing until confirmed,
// then removes the checks' records, their screenshots and the phase's
// findings while other phases stay whole, moves focus to the first check and
// names the next action. A phase with checks lists answers and evidence even at zero;
// a phase without checks offers no Clear answers, keeps the delete and lists
// no answers or evidence. In the automated phase the delete also lists and
// removes the tools' no-error confirmations, the every-page tick and Guided
// mode's record of scanned pages, so a later guided refresh ticks nothing
// back. A follow-up question revealed by a failing answer is cleared,
// counted and deleted with the rest of its phase. A follow-up action made only
// from the phase's follow-up actions is counted and deleted with them; one
// that also rests on another phase's check keeps that source alone.
//
// Run: node tests/js/smoke_phase_actions.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { bootWorkbench } = require('./helpers/boot-workbench.js');
const PhaseCopy = require('../../app/workbench-copy.js').checklistActions;
// One confirmation line, read from the catalogue for the given counts.
const phaseItem = fields => {
	const base = PhaseCopy.deletePhaseItems({ screenshots: -1, findings: -1 });
	return PhaseCopy.deletePhaseItems({ screenshots: -1, findings: -1, ...fields }).find(item => !base.includes(item));
};

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

const SHOT_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SHOT_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SHOT_C = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const SEED = {
	projectDetails: { 'project-title': 'Phase actions smoke', 'project-url': 'https://example.test', browsers: ['Chrome'], browserVersions: { Chrome: '125' }, automatedTools: ['axe'], contacts: [{ name: 'Team', email: 'team@example.test', phone: '', other: '' }] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }, { id: 'search', name: 'Search', url: 'https://example.test/search' }],
	checklist: {
		'q-p1-alttext-exists': { answer: 'yes', reportText: 'All images carry alternative text.' },
		'q-p2-tooltips': { answer: 'no', pages: ['search'], browserIssues: ['Chrome'], image: SHOT_A, reportText: 'Tooltips are not reachable by keyboard.', recommendation: 'Ensure tooltips open on keyboard focus.' },
		'q-p2-keyboard-access': { answer: 'no', pages: ['home'], reportText: 'The carousel cannot be reached with the keyboard.' },
	},
	findings: [
		{ id: 1, section: 'p1-automated', description: 'Missing form label on search box', tool: 'axe', pages: ['search'], wcag: '1.3.1 Info and Relationships', severity: 'high' },
		{ id: 2, section: 'p2-keyboard', description: 'Focus lost after closing the menu', pages: ['home'], wcag: '2.4.3 Focus Order', severity: 'medium', images: [SHOT_B, SHOT_C] },
	],
	elementLog: [],
};

function boot(seed = SEED) {
	const booted = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditMode', 'linear');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
		},
	});
	booted.document.getElementById('expand-all-btn')?.click();
	booted.stored = () => JSON.parse(booted.window.localStorage.getItem('a11yAuditData'));
	booted.click = el => el.dispatchEvent(new booted.window.Event('click', { bubbles: true }));
	return booted;
}

const waitFor = (name, check, ms = 60000) => new Promise((resolve, reject) => {
	const started = Date.now();
	const poll = () => {
		if (check()) return resolve();
		if (Date.now() - started > ms) return reject(new Error(`timed out waiting for ${name}`));
		setTimeout(poll, 10);
	};
	poll();
});

// The stored audit may hold a screenshot inline or as a reference to the
// screenshot store; either way the seeded image's text is what the page
// shows, so the check is whether the stored record still names one.
const namesScreenshot = value => typeof value === 'string' && value.trim() !== '';

(async () => {
	console.log('Phase actions layout');
	{
		const { document, close } = boot();
		const actions = document.querySelector('#fs-phase3 > legend .legend-actions');
		const button = actions?.querySelector('.overflow-menu-btn');
		const menu = button && document.getElementById(button.getAttribute('aria-controls'));
		const items = Array.from(menu?.querySelectorAll('[role="menuitem"]') || []);
		const clear = menu?.querySelector('.reset-phase-btn');
		const del = menu?.querySelector('.delete-phase-btn');
		assert(!!actions && !actions.closest('h3') && !!document.querySelector('#fs-phase3 > legend h3 .legend-toggle'), 'the phase actions sit beside the heading button, outside it');
		assert(button?.getAttribute('aria-label') === PhaseCopy.phaseMenu('Phase 3') && button.getAttribute('aria-haspopup') === 'menu' && button.getAttribute('aria-expanded') === 'false',
			`the menu button is named for its phase and starts closed (${button?.getAttribute('aria-label')})`);
		assert(menu?.getAttribute('role') === 'menu' && menu.hidden, 'the actions are a menu that starts hidden');
		assert(items.length === 2 && items[0] === clear && items[1] === del, 'the menu holds Clear answers, then the delete');
		assert(clear?.textContent.trim() === PhaseCopy.clearPhase && del?.textContent.trim() === PhaseCopy.deletePhase, 'each item names its action');
		assert(del?.previousElementSibling?.getAttribute('role') === 'separator', 'a separator stands before the delete');
		assert(!items.some(item => /danger/.test(item.className)), 'no item takes a destructive style before the confirmation');
		assert(document.querySelectorAll('#audit-form .legend-actions:not(:empty)').length === 6, 'every testing phase has one set of phase actions, the final report none');
		const automated = document.querySelector('#fs-phase1 > legend .legend-actions');
		const automatedButton = automated?.querySelector('.overflow-menu-btn');
		const automatedMenu = automatedButton && document.getElementById(automatedButton.getAttribute('aria-controls'));
		assert(!!automated && !automated.querySelector('.reset-phase-btn'), 'a phase without checks offers no Clear answers');
		assert(!!automatedButton && !!automatedMenu?.querySelector('button.delete-phase-btn'), 'a phase with one action keeps it inside the phase overflow menu');
		close();
	}

	console.log('Clear answers keeps evidence');
	{
		const { document, stored, click, close } = boot();
		const button = document.querySelector('#fs-phase3 .reset-phase-btn');
		click(button);
		await waitFor('the confirmation', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		const message = document.querySelector('.app-confirm-overlay p')?.textContent || '';
		assert(message === PhaseCopy.clearPhaseMessage, `the confirmation says what is cleared (${message})`);
		const heading = document.querySelector('.app-confirm-overlay h2')?.textContent || '';
		assert(heading === PhaseCopy.clearPhaseHeading(2, 'Phase 3'), `the confirmation counts the answers it clears (${heading})`);
		click(document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the toast to be written', () => !!document.querySelector('.undo-toast-text')?.textContent);
		const data = stored();
		const tooltips = data.checklist['q-p2-tooltips'];
		assert(!!tooltips && tooltips.answer === undefined, 'the answer is cleared');
		assert(tooltips?.reportText === 'Tooltips are not reachable by keyboard.', 'the report wording is kept');
		assert(JSON.stringify(tooltips?.pages) === '["search"]', 'the page tags are kept');
		assert(JSON.stringify(tooltips?.browserIssues) === '["Chrome"]', 'the browser notes are kept');
		assert(tooltips?.recommendation === 'Ensure tooltips open on keyboard focus.', 'the follow-up action is kept');
		assert(namesScreenshot(tooltips?.image), 'the check screenshot is kept');
		assert(data.checklist['q-p2-keyboard-access']?.answer === undefined && !!data.checklist['q-p2-keyboard-access']?.reportText, 'every answer in the phase is cleared, its wording kept');
		const finding = data.findings.find(f => f.id === 2);
		assert(!!finding, 'the phase finding is kept');
		assert((finding?.images || []).filter(namesScreenshot).length === 2, 'the finding screenshots are kept');
		assert(data.checklist['q-p1-alttext-exists']?.answer === 'yes', 'other phases keep their answers');
		assert(!document.querySelector('#fs-phase3 input[type="radio"]:checked'), 'no radio in the phase stays selected');
		const status = document.querySelector('.undo-toast-text')?.textContent || '';
		const unanswered = Number((status.match(/\d+/g) || [])[1]);
		assert(unanswered > 1 && status === PhaseCopy.phaseCleared('Phase 3', unanswered), `the toast names what is kept and the next action (${status})`);
		assert(document.activeElement === document.getElementById('fs-phase3-menu-btn') || document.activeElement?.closest?.('#fs-phase3 > legend .legend-actions'),
			'focus stays on the phase actions, which the confirmation came from');
		// Undo is the toast's own button; it puts every cleared answer back.
		const undo = document.querySelector('.undo-toast-undo');
		assert(!!undo && !undo.hidden && undo.textContent === PhaseCopy.undo, 'the toast offers Undo');
		click(undo);
		const restored = stored();
		assert(restored.checklist['q-p2-tooltips']?.answer === 'no' && restored.checklist['q-p2-keyboard-access']?.answer === 'no', 'Undo restores every cleared answer');
		assert(!!document.querySelector('#fs-phase3 input[name="q-p2-tooltips"][value="no"]:checked'), 'Undo selects the restored answer again');
		close();
	}

	console.log('Delete everything in this phase');
	{
		const { document, stored, click, close } = boot();
		const del = document.querySelector('#fs-phase3 .delete-phase-btn');
		const menuButton = document.getElementById('fs-phase3-menu-btn');
		const before = JSON.stringify(stored());
		// Whatever form the stored audit holds a screenshot in, the value it
		// names before the delete must be absent after it.
		const phaseShots = [stored().checklist['q-p2-tooltips'].image, ...stored().findings.find(f => f.id === 2).images];
		assert(phaseShots.length === 3 && phaseShots.every(namesScreenshot), 'the stored audit names the phase screenshots before the delete');
		click(del);
		await waitFor('the confirmation to take focus', () => document.activeElement?.dataset?.act === 'cancel');
		const dialog = document.querySelector('.app-confirm-overlay');
		assert(dialog?.querySelector('h2')?.textContent === PhaseCopy.deletePhaseHeading('Phase 3'), 'the confirmation names the phase');
		const items = Array.from(dialog?.querySelectorAll('.modal-item-list li') || []).map(li => li.textContent);
		assert(items.includes(phaseItem({ answers: 2 })), `the confirmation counts the answers (${items.join(' | ')})`);
		assert(items.includes(phaseItem({ evidence: 2 })), 'the confirmation counts the checks with evidence');
		assert(items.includes(phaseItem({ screenshots: 3 })), 'the confirmation counts the screenshots, on checks and findings alike');
		assert(items.includes(phaseItem({ findings: 1 })), 'the confirmation counts the findings');
		assert(items.includes(phaseItem({ actionPoints: 1 })), 'the confirmation counts the follow-up action made from the phase\'s follow-up action');
		assert((stored().followUpItems || []).some(item => (item.sourceRecommendations || []).includes('q-p2-tooltips')),
			'the check\'s follow-up action is listed in Areas to follow up before the delete');
		const describedBy = dialog?.getAttribute('aria-describedby') || '';
		assert(describedBy.split(' ').includes(dialog?.querySelector('.modal-item-list')?.id), 'the list is read out with the message');
		const keep = dialog?.querySelector('[data-act="cancel"]');
		const confirm = dialog?.querySelector('[data-act="confirm"]');
		assert(keep?.textContent === PhaseCopy.deletePhaseKeep && confirm?.textContent === PhaseCopy.deletePhaseConfirm, 'the buttons name each outcome');
		assert(confirm?.classList.contains('btn-danger'), 'the deleting outcome takes the filled danger style');
		assert(JSON.stringify(stored()) === before, 'nothing is written while the confirmation is open');
		click(keep);
		await waitFor('the confirmation to close', () => !document.querySelector('.app-confirm-overlay'));
		assert(JSON.stringify(stored()) === before, 'keeping changes nothing');
		assert(document.activeElement === menuButton, 'keeping returns focus to the menu button the delete was chosen from');

		click(del);
		await waitFor('the confirmation to open again', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		click(document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the announcer to be written', () => !!document.getElementById('app-announcer')?.textContent);
		const data = stored();
		assert(!data.checklist['q-p2-tooltips'] && !data.checklist['q-p2-keyboard-access'], 'the check records are deleted, evidence included');
		assert(!data.findings.some(f => f.section === 'p2-keyboard'), 'the phase findings are deleted');
		assert(phaseShots.every(shot => !JSON.stringify(data).includes(shot)), 'the stored audit no longer names the phase screenshots');
		assert(data.checklist['q-p1-alttext-exists']?.answer === 'yes', 'other phases keep their records');
		assert(data.findings.some(f => f.id === 1), 'other phases keep their findings');
		assert(!(data.followUpItems || []).some(item => /tooltips/i.test(item.text || '') || (item.sourceRecommendations || []).includes('q-p2-tooltips')),
			'the follow-up action made from the deleted check\'s follow-up action is deleted');
		assert(!/tooltips/i.test(data.checklist['s-follow-up-text']?.details || ''), 'the compiled follow-up list no longer carries the deleted follow-up action');
		assert(!/tooltips/i.test(document.querySelector('.follow-up-manager')?.textContent || ''), 'Areas to follow up no longer shows the deleted follow-up action');
		const left = document.querySelector('#fs-phase3 > legend .legend-actions');
		const leftButton = left?.querySelector('.overflow-menu-btn');
		const leftMenu = leftButton && document.getElementById(leftButton.getAttribute('aria-controls'));
		assert(!left?.querySelector('.reset-phase-btn') && !!leftButton && !!leftMenu?.querySelector('button.delete-phase-btn'), 'with no answers left the heading keeps the delete alone inside the phase overflow menu');
		assert(document.activeElement === document.querySelector('#fs-phase3 .checklist-item input[type="radio"]'), 'focus moves to the first check in the phase');
		const status = document.getElementById('app-announcer')?.textContent || '';
		assert(status === PhaseCopy.phaseDeleted('Phase 3'), `the status line names the next action (${status})`);
		// A later save writes the audit held in memory, so a deleted finding
		// still held there would come back with it.
		const otherAnswer = document.querySelector('input[name="q-p1-alttext-exists"][value="no"]');
		otherAnswer.checked = true;
		otherAnswer.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
		const saved = stored();
		assert(saved.checklist['q-p1-alttext-exists']?.answer === 'no', 'another answer saves after the delete');
		assert(!saved.findings.some(f => f.section === 'p2-keyboard' || f.id === 2), 'the deleted finding stays deleted after the next save');
		close();
	}

	console.log('A follow-up question counts as a check of its phase');
	{
		// A failing answer reveals a follow-up question that keeps its own
		// record; clearing or deleting the phase must reach that record too.
		const seed = JSON.parse(JSON.stringify(SEED));
		seed.checklist['q-p1-links-meaningful'] = { answer: 'no', reportText: 'Link text does not describe the destination.' };
		seed.checklist['q-p1-links-underlined'] = { answer: 'no', reportText: 'Links are identified by colour alone.', recommendation: 'Underline links in body text.' };
		const phaseOf = (document, selector) => Array.from(document.querySelectorAll(selector))
			.find(el => el.dataset.sectionIds.split(',').includes('p1-visual'));

		const cleared = boot(seed);
		cleared.click(phaseOf(cleared.document, '.reset-phase-btn'));
		await waitFor('the clear confirmation', () => !!cleared.document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		cleared.click(cleared.document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the toast to be written', () => !!cleared.document.querySelector('.undo-toast-text')?.textContent);
		const afterClear = cleared.stored().checklist['q-p1-links-underlined'];
		assert(!!afterClear && afterClear.answer === undefined, 'Clear answers clears the follow-up question\'s answer');
		assert(afterClear?.recommendation === 'Underline links in body text.', 'Clear answers keeps the follow-up question\'s evidence');
		assert(!cleared.document.querySelector('input[name="q-p1-links-underlined"]:checked'), 'no follow-up question radio stays selected');
		cleared.close();

		const deleted = boot(seed);
		const del = phaseOf(deleted.document, '.delete-phase-btn');
		deleted.click(del);
		await waitFor('the delete confirmation', () => !!deleted.document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		const items = Array.from(deleted.document.querySelectorAll('.app-confirm-overlay .modal-item-list li')).map(li => li.textContent);
		// The phase also holds the seeded alternative-text answer.
		assert(items.includes(phaseItem({ answers: 3 })), `the confirmation counts the follow-up question's answer (${items.join(' | ')})`);
		assert(items.includes(phaseItem({ evidence: 3 })), 'the confirmation counts the follow-up question\'s evidence');
		deleted.click(deleted.document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the announcer to be written', () => !!deleted.document.getElementById('app-announcer')?.textContent);
		const afterDelete = deleted.stored().checklist;
		assert(!afterDelete['q-p1-links-meaningful'] && !afterDelete['q-p1-links-underlined'], 'Delete everything removes the follow-up question\'s record with its parent\'s');
		deleted.close();
	}

	console.log('A follow-up action shared with another phase keeps its other source');
	{
		const seed = JSON.parse(JSON.stringify(SEED));
		seed.checklist['q-p1-links-underlined'] = { answer: 'no', pages: ['home'], reportText: 'Links are identified by colour alone.', recommendation: 'Underline links in body text.' };
		seed.followUpItems = [{ id: 'fu-1', text: 'Underline links and open tooltips on focus.', pages: ['home', 'search'], chosenPages: [], sourceRecommendations: ['q-p1-links-underlined', 'q-p2-tooltips'] }];
		seed.dismissedFollowUpSuggestions = ['q-p2-keyboard-access'];
		const { document, stored, click, close } = boot(seed);
		click(document.querySelector('#fs-phase3 .delete-phase-btn'));
		await waitFor('the confirmation', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		const items = Array.from(document.querySelectorAll('.app-confirm-overlay .modal-item-list li')).map(li => li.textContent);
		assert(!items.some(t => /in Areas to follow up/.test(t)), `a follow-up action with a source elsewhere is not listed for deletion (${items.join(' | ')})`);
		click(document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the announcer to be written', () => !!document.getElementById('app-announcer')?.textContent);
		const data = stored();
		const shared = (data.followUpItems || []).find(item => item.id === 'fu-1');
		assert(!!shared && shared.text === 'Underline links and open tooltips on focus.', 'the shared follow-up action keeps its wording');
		assert(JSON.stringify(shared?.sourceRecommendations) === '["q-p1-links-underlined"]', 'the shared follow-up action keeps only the other phase\'s source');
		assert(JSON.stringify(shared?.pages) === '["home"]', 'the shared follow-up action keeps only the pages its remaining source carries');
		assert(!(data.dismissedFollowUpSuggestions || []).includes('q-p2-keyboard-access'), 'a discard record for a deleted check goes with it');
		close();
	}

	console.log('Delete in a phase without checks');
	{
		const seed = JSON.parse(JSON.stringify(SEED));
		seed.projectDetails.automatedToolNoErrors = { WAVE: true, Lighthouse: true };
		seed.projectDetails.automatedAllPagesTested = true;
		// Every sample page recorded as scanned with the selected tool: the
		// state from which a guided refresh ticks the confirmations itself.
		seed.projectDetails.automatedTools = ['axe', 'WAVE'];
		seed.preferences = { guidedPageScanCompletedPages: {
			home: { pageId: 'home', automatedTools: ['axe', 'WAVE'] },
			search: { pageId: 'search', automatedTools: ['axe', 'WAVE'] },
		} };
		const { document, stored, click, close } = boot(seed);
		assert(Object.keys(stored().projectDetails.automatedToolNoErrors || {}).length === 2 && stored().projectDetails.automatedAllPagesTested === true,
			'the stored audit holds the automated phase answers before the delete');
		const del = document.querySelector('#fs-phase1 .delete-phase-btn');
		click(del);
		await waitFor('the confirmation', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		const items = Array.from(document.querySelectorAll('.app-confirm-overlay .modal-item-list li')).map(li => li.textContent);
		assert(items.includes(phaseItem({ noErrorConfirmations: 2 })), `the confirmation counts the no-error confirmations (${items.join(' | ')})`);
		assert(items.includes(phaseItem({ allPagesTested: true })), 'the confirmation lists the every-page tick');
		assert(items.includes(phaseItem({ guidedPagesDone: 2 })), 'the confirmation counts the pages marked done in the Guided page scan');
		assert(!items.some(t => /answer|^Evidence on/.test(t)), 'a phase without checks lists no answers or check evidence');
		assert(items.includes(phaseItem({ findings: 1 })) && items.some(t => t === phaseItem({ screenshots: Number((t.match(/^\d+/) || [])[0]) })), 'the findings and their screenshots are still listed');
		click(document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the announcer to be written', () => !!document.getElementById('app-announcer')?.textContent);
		assert(!stored().findings.some(f => f.section === 'p1-automated'), 'the automated findings are deleted');
		const pd = stored().projectDetails;
		assert(!Object.values(pd.automatedToolNoErrors || {}).some(Boolean), 'the no-error confirmations are deleted');
		assert(pd.automatedAllPagesTested !== true, 'the every-page tick is deleted');
		assert(!document.querySelector('#fs-phase1 .auto-all-pages-tested-cb:checked'), 'the every-page checkbox shows unticked');
		assert(!Object.keys(stored().preferences.guidedPageScanCompletedPages || {}).length, 'the Guided record of scanned pages is deleted');
		const addFinding = document.querySelector('#fs-phase1 .add-finding-btn');
		assert(document.activeElement === addFinding, 'focus moves to the control that logs a finding');
		const status = document.getElementById('app-announcer')?.textContent || '';
		assert(!!addFinding && status === PhaseCopy.phaseDeleted('Phase 1', addFinding.textContent.trim()), `the status line names that control (${status})`);
		// Logging a new axe finding runs the guided refresh. With every page
		// still recorded as scanned it would tick WAVE, which has no findings,
		// and the every-page box back on.
		click(addFinding);
		const window = document.defaultView;
		const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
		document.getElementById('finding-page').value = 'home';
		fire(document.getElementById('finding-page'), 'change');
		document.getElementById('finding-tool').value = 'axe';
		fire(document.getElementById('finding-tool'), 'change');
		document.getElementById('finding-wcag').value = '1.1.1 Non-text Content';
		fire(document.getElementById('finding-wcag'), 'input');
		document.getElementById('finding-description').value = 'An image has no alternative text.';
		fire(document.getElementById('finding-description'), 'input');
		const preview = document.getElementById('image-preview');
		preview.src = SHOT_A;
		preview.classList.remove('is-hidden');
		document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		await waitFor('the new finding to be saved', () => stored().findings.some(f => f.section === 'p1-automated'));
		const after = stored().projectDetails;
		assert(!Object.values(after.automatedToolNoErrors || {}).some(Boolean),
			'a later guided refresh ticks no no-error confirmation back');
		assert(after.automatedAllPagesTested !== true, 'a later guided refresh leaves the every-page tick cleared');
		close();
	}

	console.log('Delete in a phase with nothing recorded');
	{
		const { document, click, close } = boot({ ...SEED, checklist: {}, findings: [] });
		click(document.querySelector('#fs-phase2 .delete-phase-btn'));
		await waitFor('the confirmation', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		const items = Array.from(document.querySelectorAll('.app-confirm-overlay .modal-item-list li')).map(li => li.textContent);
		assert(items.includes(phaseItem({ answers: 0 })) && items.includes(phaseItem({ evidence: 0 })),
			`a phase with checks lists answers and evidence even at zero (${items.join(' | ')})`);
		click(document.querySelector('.app-confirm-overlay [data-act="cancel"]'));
		close();
	}

	console.log(failures ? `\n${failures} failure(s)` : '\nAll phase action checks passed');
	process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(2); });
