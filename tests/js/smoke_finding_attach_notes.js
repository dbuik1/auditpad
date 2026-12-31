// Attaching a finding to a check from the sidebar's Log a finding dialog.
//
// Proves: the check's Additional notes field shows the attached text at once,
// and its module, hidden while the notes were empty, shows; a second finding
// attached to the same check follows the first in the field; the confirmation
// says where the finding went and its jump opens the check's report detail
// with focus on the notes; typing in the notes afterwards keeps the attached
// text; attaching to a check with no answer yet lands the jump on its answer;
// and typing in Guided's notes fields reaches the Linear notes field, so no
// copy is left showing old text that its next keystroke would write back.
//
// Run: node tests/js/smoke_finding_attach_notes.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');

const FIXTURE = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json'), 'utf8');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// Typing saves once the keystrokes pause, so storage is read after the pause.
const TYPING_PAUSE = 400;
const text = node => (node && node.textContent || '').replace(/\s+/g, ' ').trim();

async function main() {
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', FIXTURE);
			win.localStorage.setItem('a11yTutorialInvite', 'done');
		},
	});
	await wait(100);
	const copy = window.WorkbenchCopy.evidence;
	const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
	const type = (field, value) => {
		field.value = value;
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
	};
	const notesField = qId => document.querySelector(`#details-for-${qId} textarea[data-input-key="details"]`);
	const message = () => document.querySelector('#session-message-region .session-message');

	async function attach(qId, description) {
		document.getElementById('add-evidence-btn').click();
		await wait(50);
		const option = document.querySelector(`#finding-attach-q option[value="${qId}"]`);
		type(document.getElementById('finding-attach-q-filter'), option ? option.dataset.search : qId);
		const radio = document.querySelector(`#finding-question-list input[value="${qId}"]`);
		if (radio) {
			radio.checked = true;
			radio.dispatchEvent(new window.Event('change', { bubbles: true }));
		}
		type(document.getElementById('finding-description'), description);
		document.getElementById('save-finding-btn').click();
		await wait(300);
		return !!radio;
	}

	// A failing check whose notes are empty, so the balanced preset keeps its
	// notes module hidden until something is written there.
	const qId = 'q-p2-keyboard-access';
	const first = 'The date picker cannot be opened with the keyboard.';
	const second = 'The same picker traps focus once opened.';

	console.log('Before attaching');
	const before = notesField(qId);
	check(before && before.value === '', 'the check\'s notes field is empty', before && JSON.stringify(before.value));
	check(before && before.closest('.linear-optional-body').classList.contains('is-hidden'),
		'its notes module is hidden while the notes are empty');

	console.log('\nAttaching a finding');
	check(await attach(qId, first), 'the dialog offers the check to attach to');
	check(stored().checklist[qId].details === first, 'the finding is saved to the check\'s notes', JSON.stringify(stored().checklist[qId].details));
	const field = notesField(qId);
	check(field && field.value === first, 'the notes field shows the attached text at once', field && JSON.stringify(field.value));
	check(field && !field.closest('.linear-optional-body').classList.contains('is-hidden'), 'the notes module now shows');

	const banner = message();
	check(text(banner).includes(copy.savedToQuestion), 'the confirmation says the finding was saved to the question', text(banner));
	const jump = banner && banner.querySelector('.session-message-action');
	check(jump && text(jump) === copy.openQuestion, 'the confirmation offers the jump to the question', text(jump));
	if (jump) jump.click();
	await wait(50);
	check(!document.getElementById(`details-for-${qId}`).classList.contains('is-hidden'), 'the jump opens the check\'s report detail');
	check(document.activeElement === notesField(qId), 'the jump moves focus to the notes field',
		document.activeElement && document.activeElement.outerHTML.slice(0, 120));

	console.log('\nTyping afterwards');
	const typed = notesField(qId);
	type(typed, `${typed.value}\n\nRetested after the fix: still fails.`);
	await wait(TYPING_PAUSE);
	const afterTyping = stored().checklist[qId].details;
	check(afterTyping === `${first}\n\nRetested after the fix: still fails.`,
		'typing in the notes afterwards keeps the attached text', JSON.stringify(afterTyping));

	console.log('\nA second finding on the same check');
	await attach(qId, second);
	const expected = `${afterTyping}\n\n${second}`;
	check(stored().checklist[qId].details === expected, 'the second finding is added after the notes already there', JSON.stringify(stored().checklist[qId].details));
	check(notesField(qId) && notesField(qId).value === expected, 'the notes field shows both at once', notesField(qId) && JSON.stringify(notesField(qId).value));

	console.log('\nA check with no answer yet');
	const answered = stored().checklist;
	const unanswered = Array.from(document.querySelectorAll('#finding-attach-q option'))
		.map(option => option.value)
		.find(id => id && !(answered[id] && answered[id].answer) && document.querySelector(`.checklist-item[data-question-id="${id}"]`));
	check(!!unanswered, 'the sample audit leaves a check unanswered', unanswered);
	if (unanswered) {
		await attach(unanswered, 'The banner text overlaps at narrow widths.');
		check(stored().checklist[unanswered].details === 'The banner text overlaps at narrow widths.', 'the finding is saved to that check\'s notes');
		const answerJump = message() && message().querySelector('.session-message-action');
		check(answerJump && text(answerJump) === copy.answerQuestion, 'the confirmation offers the jump to the check\'s answer', text(message()));
		if (answerJump) answerJump.click();
		await wait(50);
		const focused = document.activeElement;
		check(focused && focused.type === 'radio' && !!focused.closest(`.checklist-options[data-question-id="${unanswered}"]`),
			'the jump lands on the check\'s answer, as its editor has no notes field until it is answered',
			focused && focused.outerHTML.slice(0, 120));
	}

	console.log('\nGuided notes fields');
	document.getElementById('tab-guided').click();
	await wait(50);
	document.querySelector('.phase-chip[data-stage-id="keyboard"]').click();
	await wait(50);
	const rowNote = document.getElementById(`vs-note-${qId}`);
	check(rowNote && rowNote.value === expected, 'the keyboard scan row shows the attached notes', rowNote && JSON.stringify(rowNote.value));
	if (rowNote) type(rowNote, `${rowNote.value} Checked again in Guided.`);
	await wait(TYPING_PAUSE);
	check(stored().checklist[qId].details === `${expected} Checked again in Guided.`, 'typing in the scan row\'s notes keeps the attached text');
	check(notesField(qId) && notesField(qId).value === `${expected} Checked again in Guided.`,
		'the Linear notes field takes what was typed in the scan row', notesField(qId) && JSON.stringify(notesField(qId).value));

	document.querySelector('.phase-chip[data-stage-id="mobile"]').click();
	await wait(50);
	const stepNote = document.querySelector('#guided-card textarea[id^="g-"][id$="-details"]');
	const stepId = stepNote ? stepNote.id.replace(/^g-/, '').replace(/-details$/, '') : '';
	check(!!stepNote && !!notesField(stepId), 'a single-check step draws its own notes field', stepNote && stepNote.id);
	if (stepNote) type(stepNote, 'Zoom works, but the menu needs scrolling at 400%.');
	check(notesField(stepId) && notesField(stepId).value === 'Zoom works, but the menu needs scrolling at 400%.',
		'the Linear notes field takes what was typed in the step\'s notes', notesField(stepId) && JSON.stringify(notesField(stepId).value));

	close();
	if (failures) {
		console.error(`\n${failures} attach-notes check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll attach-notes checks passed.');
	process.exit(0);
}

main().catch(error => { console.error(error && error.stack || error); process.exit(2); });
