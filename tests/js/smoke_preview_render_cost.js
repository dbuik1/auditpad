/* Focused smoke for the cost of rendering the report previews.
   Run: node tests/js/smoke_preview_render_cost.js

   Every question in a report area shares one preview, so a refresh renders the
   whole area. Loading a saved audit asks for that refresh once per question,
   and a keystroke in an evidence field asked for it once per keystroke. This
   pins both: a load rebuilds each preview slot a bounded number of times, and
   a burst of typing renders the question's report area once, after the typing
   settles, with the model and the peer fields updated at once. */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { bootWorkbench } = require('./helpers/boot-workbench');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json');

// Each preview slot may be rebuilt this many times during one load: once for
// the answer restore and once more for each later pass that repaints it, such
// as the screenshot surfaces.
const MAX_LOAD_REBUILDS_PER_SLOT = 3;

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The derived views a keystroke or an answer would otherwise rebuild: the
// report preview, the summary helper and its coverage view, the cross-check
// panel and the automated-evidence slots.
const DERIVED_CLASSES = ['report-preview-slot', 'summary-helper', 'coverage-view', 'ai-cross-check-slot',
	'automated-criterion-suggestion-slot', 'page-picker'];

// Counts every innerHTML write to a derived view, and every serialisation of
// the audit, installed before the scripts load so the boot itself is measured.
function installSlotWriteCounter(window) {
	const counter = { slotWrites: 0, writes: {}, saves: 0 };
	const proto = window.Element.prototype;
	const descriptor = Object.getOwnPropertyDescriptor(proto, 'innerHTML');
	Object.defineProperty(proto, 'innerHTML', {
		configurable: true,
		enumerable: descriptor.enumerable,
		get: descriptor.get,
		set(value) {
			if (this.classList) {
				if (this.classList.contains('report-preview-slot')) counter.slotWrites += 1;
				DERIVED_CLASSES.forEach(name => {
					if (this.classList.contains(name)) counter.writes[name] = (counter.writes[name] || 0) + 1;
				});
			}
			return descriptor.set.call(this, value);
		},
	});
	const storageProto = Object.getPrototypeOf(window.localStorage);
	const setItem = storageProto.setItem;
	storageProto.setItem = function countedSetItem(key, value) {
		if (key === 'a11yAuditData') counter.saves += 1;
		return setItem.call(this, key, value);
	};
	return counter;
}

function resetCounter(counter) {
	counter.slotWrites = 0;
	counter.writes = {};
	counter.saves = 0;
}

function type(window, field, value) {
	field.value = value;
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
}

(async () => {
	console.log('Report preview render cost');

	const audit = fs.readFileSync(FIXTURE, 'utf8');
	let counter;
	const { window, document, close } = bootWorkbench({
		dispatchReady: false,
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', audit);
			counter = installSlotWriteCounter(win);
		},
	});
	document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));

	// ---- loading a saved audit ----
	const slots = document.querySelectorAll('#linear-mode-container .report-preview-slot').length;
	check(slots > 20, `the loaded audit renders preview slots (${slots})`);
	check(counter.slotWrites <= slots * MAX_LOAD_REBUILDS_PER_SLOT,
		`a load rebuilds each preview slot at most ${MAX_LOAD_REBUILDS_PER_SLOT} times (${counter.slotWrites} writes for ${slots} slots)`);
	check(document.querySelectorAll('#linear-mode-container .report-preview-slot .report-preview').length > 0,
		'the loaded previews carry rendered report text');

	// ---- typing in an evidence field ----
	const field = document.querySelector('#linear-mode-container textarea[data-input-key="passResult"]');
	check(!!field, 'an evidence field is available to type into');
	const qId = field.dataset.questionId;
	const detailToggle = document.querySelector(`.add-details-btn[data-question-id="${qId}"]`);
	if (detailToggle.getAttribute('aria-expanded') === 'false') detailToggle.click();
	const editorField = document.querySelector(`#details-for-${qId} textarea[data-input-key="passResult"]`);
	const preview = document.querySelector(`#linear-mode-container .report-preview-slot[data-question-id="${qId}"]`);
	const host = preview.querySelector('.report-preview') ? preview
		: document.getElementById(preview.querySelector('.linear-preview-jump-btn')?.dataset.previewTargetId || '');
	check(!!host, 'the field belongs to a rendered report area');
	// The slots of this report area: the host and every slot pointing at it.
	const groupSize = Array.from(document.querySelectorAll('#linear-mode-container .report-preview-slot')).filter(slot =>
		slot === host || slot.querySelector('.linear-preview-jump-btn')?.dataset.previewTargetId === host.id).length;
	const peer = document.querySelector(`.evidence-grid [data-question-id="${qId}"][data-input-key="passResult"]`);

	counter.slotWrites = 0;
	const sentence = 'Every link in the header and footer is underlined on the sample pages.';
	for (let i = 1; i <= sentence.length; i += 1) type(window, editorField, sentence.slice(0, i));
	check(counter.slotWrites === 0, 'a burst of keystrokes rebuilds no preview slot while the typing is still going');
	if (peer) check(peer.value === sentence, 'the peer field mirrors the typing at once');

	await wait(450);
	check(counter.slotWrites > 0 && counter.slotWrites <= groupSize,
		`the settled typing renders the report area once (${counter.slotWrites} slot writes for ${groupSize} slots, ${sentence.length} keystrokes)`);
	check(host.textContent.includes('underlined on the sample pages'), 'the rendered preview shows the typed sentence');
	check(JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist[qId].passResult === sentence,
		'the settled save holds every keystroke of the burst');

	// ---- leaving the field renders without waiting ----
	counter.slotWrites = 0;
	type(window, editorField, `${sentence} Focus styles matched.`);
	check(counter.slotWrites === 0, 'the next keystroke again waits');
	editorField.dispatchEvent(new window.Event('focusout', { bubbles: true }));
	check(counter.slotWrites > 0, 'leaving the field renders the waiting preview at once');
	check(host.textContent.includes('Focus styles matched.'), 'the preview rendered on leaving shows the latest typing');

	await wait(450);

	// ---- guided mode: the notes field and one answer ----
	// Guided mode's notes fields and answer handlers reach the same derived
	// views as the linear ones, so they carry the same cost contract.
	document.querySelector('.mode-tab[data-mode="guided"]')
		?.dispatchEvent(new window.Event('click', { bubbles: true }));
	const guidedNext = document.getElementById('guided-next');
	let note = document.querySelector('.vs-note');
	for (let step = 0; step < 60 && !note; step += 1) {
		guidedNext.dispatchEvent(new window.Event('click', { bubbles: true }));
		note = document.querySelector('.vs-note');
	}
	check(!!note, 'a guided visual-check notes field is available to type into');

	resetCounter(counter);
	const notes = 'Contrast on the banner falls below the required ratio.';
	for (let i = 1; i <= notes.length; i += 1) type(window, note, notes.slice(0, i));
	check(Object.keys(counter.writes).length === 0,
		`a burst in a guided notes field rebuilds no derived view while the typing is still going (${JSON.stringify(counter.writes)})`);

	await wait(450);
	// The list to cover renders only in the summary editor and the Guided
	// summary step, so neither is on the page here; the other derived views are.
	check(Object.values(counter.writes).some(n => n > 0),
		`the settled guided typing renders the derived views once the typing stops (${JSON.stringify(counter.writes)})`);
	const guidedRow = note.closest('.vs-row');
	const guidedQid = guidedRow.dataset.questionId;
	check(JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist[guidedQid].details === notes,
		'the settled save holds every keystroke of the guided burst');

	// One answer runs the cascade once: one serialisation of the audit, and
	// no derived view rebuilt twice.
	const guidedRadio = guidedRow.querySelector('input[type="radio"][value="no"]');
	check(!!guidedRadio, 'the guided row offers a No answer');
	resetCounter(counter);
	guidedRadio.checked = true;
	guidedRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
	check(counter.saves === 1, `one guided answer serialises the audit once (${counter.saves} saves)`);
	const suggestionSlots = document.querySelectorAll('.automated-criterion-suggestion-slot').length;
	check((counter.writes['automated-criterion-suggestion-slot'] || 0) <= suggestionSlots,
		`one guided answer rewrites each automated-evidence slot at most once (${counter.writes['automated-criterion-suggestion-slot'] || 0} writes for ${suggestionSlots} slots)`);
	const pickers = document.querySelectorAll('.page-picker').length;
	check((counter.writes['page-picker'] || 0) < pickers,
		`one guided answer repaints only the answered question's page pickers (${counter.writes['page-picker'] || 0} writes, ${pickers} pickers in the document)`);
	check((counter.writes['summary-helper'] || 0) <= document.querySelectorAll('.summary-helper').length,
		`one guided answer rewrites each summary helper at most once (${counter.writes['summary-helper'] || 0} writes)`);
	check(document.querySelector(`input[name="${guidedQid}"][value="no"]`)?.checked === true,
		'the guided answer still reaches the linear radio');
	check(JSON.parse(window.localStorage.getItem('a11yAuditData')).checklist[guidedQid].answer === 'no',
		'the guided answer is saved');

	await wait(450);
	close();
	if (failures) {
		console.error(`\n${failures} preview render cost check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll preview render cost checks passed.');
	process.exit(0);
})();
