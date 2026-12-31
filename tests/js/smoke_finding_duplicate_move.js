// Focused smoke for duplicating a finding and moving findings to another
// criterion in the Linear checklist.
//
// Proves: Duplicate puts a copy directly below the original with a fresh
// numeric id no other finding holds, the same wording, pages, severity,
// recommendation and screenshots, and no Scanner provenance or source
// occurrences; it opens the copy for editing; the shared screenshot stays
// reachable for the evidence sweep once the original is deleted; Undo
// removes only the copy. Move, from one finding's menu and from the bulk
// bar, lists each finding under the chosen criterion alone and keeps its id,
// focus lands on the moved finding, and Undo puts the earlier criteria back.
//
// Run: node tests/js/smoke_finding_duplicate_move.js   (requires jsdom)
'use strict';
// why-test: data loss – a copy sharing an id or a screenshot the sweep could free, or a move Undo cannot reverse, loses findings or evidence
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { bootWorkbench } = require('./helpers/boot-workbench.js');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SEED = {
	projectDetails: { 'project-title': 'Duplicate and move smoke', 'project-url': 'https://example.test', browsers: ['Chrome'], browserVersions: { Chrome: '125' }, automatedTools: ['axe'], contacts: [{ name: 'Team', email: 'team@example.test', phone: '', other: '' }] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }, { id: 'search', name: 'Search', url: 'https://example.test/search' }],
	checklist: {},
	findings: [
		{
			id: 101, section: 'p1-automated', description: 'Search field has no label', tool: 'axe', pages: ['search'], page: 'search',
			wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships', wcagCriteria: [{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' }],
			severity: 'high', recommendation: 'Give the search field a visible label.', images: [PIXEL],
			scannerProvenance: { identityVersion: 1, sourceRuleId: 'label' },
			sourceOccurrences: [{ occurrenceKey: 'run-1:label:0', runId: 'run-1', ruleId: 'label' }],
		},
		{
			id: 202, section: 'p1-automated', description: 'Low contrast footer links', tool: 'axe', pages: ['home'], page: 'home',
			wcag: '1.4.1', wcagText: '1.4.1 Use of Color',
			wcagCriteria: [{ wcag: '1.4.1', wcagText: '1.4.1 Use of Color' }, { wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
		},
	],
	elementLog: [],
};

function boot(mode = 'linear') {
	const booted = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditMode', mode);
			win.localStorage.setItem('a11yAuditData', JSON.stringify(SEED));
		},
	});
	booted.document.getElementById('expand-all-btn')?.click();
	booted.stored = () => JSON.parse(booted.window.localStorage.getItem('a11yAuditData'));
	booted.click = el => el.dispatchEvent(new booted.window.Event('click', { bubbles: true }));
	booted.change = el => el.dispatchEvent(new booted.window.Event('change', { bubbles: true }));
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

const row = (document, id) => document.querySelector(`#finding-list-p1-automated .finding-item[data-finding-id="${id}"]`);
const toastText = document => document.querySelector('.undo-toast-text')?.textContent || '';
const criteriaOf = finding => JSON.stringify({ wcag: finding.wcag, wcagText: finding.wcagText, wcagCriteria: finding.wcagCriteria });

(async () => {
	console.log('Duplicate a finding');
	{
		const { window, document, stored, click, close } = boot();
		const copy = window.WorkbenchCopy.findingActions;
		const card = row(document, 202);
		const stops = Array.from(card.querySelectorAll('input, button, select')).filter(el => el.tabIndex >= 0 && !el.closest('[hidden]'));
		const order = ['.finding-select-checkbox', '.finding-screenshot-state-select', '.edit-finding-btn', '.overflow-menu-btn', '.delete-finding-btn'];
		assert(stops.length === order.length && stops.every((el, i) => el.tabIndex === 0 && el.matches(order[i])),
			'Tab moves from the checkbox to screenshot status and then the finding actions');

		const original = row(document, 101);
		assert(!!original?.querySelector('.overflow-menu-btn'), 'each finding carries an actions menu');
		const duplicateItem = original.querySelector('.duplicate-finding-btn');
		assert(duplicateItem?.textContent.trim() === copy.duplicate, 'the menu offers Duplicate');
		click(duplicateItem);
		await waitFor('the toast to be written', () => toastText(document) === copy.duplicated);

		const findings = stored().findings;
		const ids = findings.map(f => f.id);
		const dup = findings[1];
		assert(findings.length === 3 && findings[0].id === 101 && findings[2].id === 202, 'the copy sits directly below the original');
		assert(typeof dup.id === 'number' && Number.isFinite(dup.id) && dup.id > 202, `the copy takes a fresh numeric id past every id in the audit (${dup.id})`);
		assert(new Set(ids).size === ids.length, 'no two findings share an id');
		assert(dup.section === 'p1-automated' && dup.description === findings[0].description && dup.severity === 'high'
			&& dup.recommendation === findings[0].recommendation && JSON.stringify(dup.pages) === '["search"]'
			&& criteriaOf(dup) === criteriaOf(findings[0]), 'the copy keeps the wording, criteria, pages, severity and recommendation');
		assert(JSON.stringify(dup.images) === JSON.stringify(findings[0].images) && dup.images[0] === PIXEL, 'the copy shares the original\'s screenshots');
		assert(!('scannerProvenance' in dup) && !('sourceOccurrences' in dup), 'the copy carries no Scanner provenance or source occurrences');
		assert(!!findings[0].scannerProvenance && findings[0].sourceOccurrences.length === 1, 'the original keeps its provenance and occurrences');

		const overlay = document.getElementById('finding-modal-overlay');
		assert(!overlay.classList.contains('is-hidden'), 'the copy opens for editing');
		assert(document.getElementById('finding-description').value === dup.description, 'the editor holds the copy\'s wording');
		assert(document.getElementById('finding-form-title').textContent === window.WorkbenchCopy.findingDialog.titleEditAutomated, 'the editor edits rather than logs a new finding');
		click(document.getElementById('cancel-finding-btn'));
		assert(overlay.classList.contains('is-hidden'), 'Cancel closes the editor and keeps the copy');
		assert(document.activeElement === row(document, dup.id)?.querySelector('.edit-finding-btn'), 'closing the editor returns focus to the copy');

		const savedBeforeEdit = stored().findings;
		const originalEdit = row(document, 101).querySelector('.edit-finding-btn');
		originalEdit.focus();
		click(originalEdit);
		await new Promise(resolve => setTimeout(resolve, 0));
		const description = document.getElementById('finding-description');
		description.focus();
		description.value += ' Unsaved detail.';
		description.dispatchEvent(new window.Event('input', { bubbles: true }));
		click(document.getElementById('cancel-finding-btn'));
		const discard = document.querySelector('.app-confirm-overlay [data-act="confirm"]');
		assert(!!discard, 'editing a saved description asks before discarding');
		discard?.click();
		await new Promise(resolve => setTimeout(resolve, 0));
		assert(overlay.classList.contains('is-hidden') && document.activeElement === originalEdit
			&& JSON.stringify(stored().findings) === JSON.stringify(savedBeforeEdit), 'discarding returns to the opener and leaves saved findings unchanged');

		// The evidence sweep deletes a blob only when no stored audit names it.
		// Deleting the original leaves the copy naming the shared screenshot.
		const { WorkbenchStorage } = window;
		const ref = WorkbenchStorage.screenshotRef('abc123');
		const refFor = url => (url === PIXEL ? ref : '');
		click(row(document, 101).querySelector('.delete-finding-btn'));
		const afterDelete = stored();
		assert(!afterDelete.findings.some(f => f.id === 101), 'the original can be deleted on its own');
		const reachable = WorkbenchStorage.collectScreenshotRefs(WorkbenchStorage.externaliseScreenshots(afterDelete, refFor));
		assert(reachable.has('abc123'), 'the shared screenshot stays reachable for the sweep once the original is gone');
		const undo = document.querySelector('.undo-toast-undo');
		undo.focus();
		click(undo);
		assert(stored().findings.some(f => f.id === 101), 'Undo brings the deleted original back');
		assert(document.activeElement === row(document, 101)?.querySelector('.delete-finding-btn'), 'Undo returns focus to the restored original');

		click(row(document, 202).querySelector('.delete-finding-btn'));
		document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
		assert(document.activeElement === row(document, 202)?.querySelector('.delete-finding-btn'), 'Ctrl+Z returns focus to the restored last finding');

		click(row(document, dup.id).querySelector('.duplicate-finding-btn'));
		await waitFor('the second copy', () => stored().findings.length === 4);
		const second = stored().findings[2];
		assert(second.id > dup.id && stored().findings[1].id === dup.id, 'a copy of a copy takes the next fresh id and sits below its source');
		description.focus();
		description.value += ' Draft on the copy.';
		description.dispatchEvent(new window.Event('input', { bubbles: true }));
		click(document.querySelector('.undo-toast-undo'));
		const undoPrompt = document.querySelector('.app-confirm-overlay');
		assert(!!undoPrompt, 'undoing a duplicate asks before removing an edited copy');
		if (undoPrompt) {
			undoPrompt.querySelector('[data-act="cancel"]').click();
			await new Promise(resolve => setTimeout(resolve, 0));
			assert(document.activeElement === description && description.value === second.description + ' Draft on the copy.',
				'keeping the edited copy returns to its draft');
			description.value = second.description;
			click(document.getElementById('cancel-finding-btn'));
			click(document.querySelector('.undo-toast-undo'));
		}
		await waitFor('the copy-removed toast', () => toastText(document) === copy.copyRemoved);
		const afterUndo = stored().findings.map(f => f.id);
		assert(afterUndo.length === 3 && !afterUndo.includes(second.id) && afterUndo.includes(dup.id), 'Undo removes only the copy it made');
		close();
	}

	console.log('Delete and undo in guided mode');
	{
		const { document, click, close } = boot('guided');
		const guidedRow = id => document.querySelector(`#g-finding-list-p1-automated .finding-item[data-finding-id="${id}"]`);
		for (let step = 0; step < 20 && !guidedRow(202); step++) {
			const next = Array.from(document.querySelectorAll('#guided-panel button')).find(button => /^next/i.test(button.textContent.trim()) && !button.disabled);
			if (!next) break;
			click(next);
		}
		const shown = el => !!el && document.activeElement === el && !el.closest('details:not([open])');
		assert(!!guidedRow(202), 'the guided step lists the automated findings');
		if (guidedRow(202)) {
			guidedRow(202).closest('details').open = true;
			click(guidedRow(202).querySelector('.delete-finding-btn'));
			assert(shown(guidedRow(101).querySelector('.delete-finding-btn')), 'deleting leaves focus on the next finding in an open list');
			guidedRow(101).closest('details').open = false;
			click(document.querySelector('.undo-toast-undo'));
			assert(shown(guidedRow(202)?.querySelector('.delete-finding-btn')), 'Undo leaves focus on the restored finding in an open list');
		}
		close();
	}

	console.log('Move one finding');
	{
		const { window, document, stored, click, change, close } = boot();
		const copy = window.WorkbenchCopy.findingActions;
		const criteria = window.WorkbenchUtils.wcagCriteria;
		const target = criteria.find(c => c.value === '2.4.6');
		const before = stored().findings.find(f => f.id === 101);
		const moveItem = row(document, 101).querySelector('.move-finding-btn');
		assert(moveItem?.textContent.trim() === copy.moveTo, 'the menu offers the move');
		click(moveItem);
		const dialog = document.querySelector('.finding-move-overlay');
		assert(!!dialog, 'the move opens a criterion picker');
		assert(dialog.querySelectorAll('.finding-move-radio').length === criteria.length, 'the picker lists every criterion');
		assert(dialog.querySelector('#finding-move-1-3-1')?.disabled, 'the criterion the finding is listed under alone cannot be picked');
		assert(!dialog.querySelector('.finding-move-note'), 'a single-criterion finding needs no note about replaced criteria');
		const filter = dialog.querySelector('#finding-move-filter');
		filter.value = 'headings and labels';
		filter.dispatchEvent(new window.Event('input', { bubbles: true }));
		assert(dialog.querySelectorAll('.finding-move-radio').length === 1, 'the filter narrows the list by name');
		click(dialog.querySelector('[data-act="move"]'));
		assert(stored().findings.find(f => f.id === 101).wcag === '1.3.1', 'moving with nothing chosen changes nothing');
		assert(!!dialog.querySelector('#finding-move-error') && document.activeElement === filter, 'moving with nothing chosen asks for a criterion');
		const radio = dialog.querySelector('.finding-move-radio');
		radio.checked = true;
		change(radio);
		click(dialog.querySelector('[data-act="move"]'));
		await waitFor('the move toast', () => toastText(document) === copy.moved(1, target.text));
		assert(!document.querySelector('.finding-move-overlay'), 'moving closes the picker');
		const moved = stored().findings.find(f => f.id === 101);
		assert(!!moved && stored().findings.length === 2, 'the finding keeps its id and nothing is added');
		assert(moved.wcag === '2.4.6' && moved.wcagText === target.text && moved.wcagCriteria.length === 1 && moved.wcagCriteria[0].wcag === '2.4.6', 'the finding is listed under the chosen criterion');
		assert(moved.description === before.description && JSON.stringify(moved.images) === JSON.stringify(before.images), 'the wording and screenshots stay with it');
		assert(row(document, 101).querySelector('.finding-criterion').textContent === target.text, 'the row shows the new criterion');
		assert(document.activeElement === row(document, 101).querySelector('.overflow-menu-btn'), 'focus lands on the moved finding');
		click(document.querySelector('.undo-toast-undo'));
		assert(criteriaOf(stored().findings.find(f => f.id === 101)) === criteriaOf(before), 'Undo puts the earlier criterion back');
		await waitFor('the moved-back toast', () => toastText(document) === copy.movedBack(1));
		close();
	}

	console.log('Move selected findings');
	{
		const { window, document, stored, click, change, close } = boot();
		const copy = window.WorkbenchCopy.findingActions;
		const before = stored().findings.map(criteriaOf);
		document.querySelectorAll('#finding-list-p1-automated .finding-select-checkbox').forEach(cb => {
			cb.checked = true;
			change(cb);
		});
		const bulkMove = document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-move');
		assert(bulkMove?.textContent.trim() === window.WorkbenchCopy.bulkFindings.move, 'the bulk bar offers the move');
		click(bulkMove);
		const dialog = document.querySelector('.finding-move-overlay');
		assert(dialog?.querySelector('h2')?.textContent === copy.moveHeading(2), 'the picker counts the findings it moves');
		assert(!!dialog.querySelector('.finding-move-note'), 'a finding listed under several criteria is named before the move');
		assert(!dialog.querySelector('#finding-move-1-3-1').disabled, 'a criterion only some findings hold can still be picked');
		const radio = dialog.querySelector('#finding-move-1-3-1');
		radio.checked = true;
		change(radio);
		click(dialog.querySelector('[data-act="move"]'));
		const text = window.WorkbenchUtils.wcagCriteria.find(c => c.value === '1.3.1').text;
		await waitFor('the bulk move toast', () => toastText(document) === copy.moved(2, text));
		const after = stored().findings;
		assert(after.map(f => f.id).join(',') === '101,202', 'every finding keeps its id and place');
		assert(after.every(f => f.wcag === '1.3.1' && f.wcagCriteria.length === 1), 'every selected finding is listed under the chosen criterion alone');
		click(document.querySelector('.undo-toast-undo'));
		assert(JSON.stringify(stored().findings.map(criteriaOf)) === JSON.stringify(before), 'Undo puts every finding\'s criteria back');
		close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll duplicate and move checks passed');
	process.exit(failures ? 1 : 0);
})();
