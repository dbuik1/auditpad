// Guided mode's last step and its Finish.
//
// Proves: the last step's button, and only the last step's, names where it
// leads; pressing it switches to Linear mode, opens Final report, moves focus
// to the section's generation action and
// writes a status line naming that action; and no Guided step is added.
//
// Run: node tests/js/smoke_guided_finish.js   (requires jsdom)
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
const text = node => (node && node.textContent || '').replace(/\s+/g, ' ').trim();

async function main() {
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', FIXTURE);
			win.localStorage.setItem('a11yTutorialInvite', 'done');
		},
	});
	await wait(100);
	const copy = window.WorkbenchCopy.guidedFinish;
	const next = () => document.getElementById('guided-next');
	const counter = () => text(document.getElementById('guided-step-counter'));
	const finalContent = () => document.querySelector('#fs-summary > .fieldset-content');

	console.log('The last Guided step');
	check(finalContent() && finalContent().classList.contains('is-collapsed'), 'Final report starts closed (precondition)');
	document.getElementById('tab-guided').click();
	await wait(20);
	document.querySelector('.phase-chip[data-stage-id="report"]').click();
	await wait(20);
	const labelsBefore = [];
	for (let step = 0; step < 40 && text(next()) !== copy.label; step++) {
		// The second line names the step Next leads to, so the label is read alone.
		labelsBefore.push(text(next().querySelector('.guided-nav-label') || next()));
		next().click();
		await wait(10);
	}
	check(text(next()) === copy.label, 'the last step\'s button names where it leads', text(next()));
	check(labelsBefore.length > 0 && new Set(labelsBefore).size === 1 && labelsBefore[0] !== copy.label, 'every earlier step keeps Next', labelsBefore.join(' | '));
	const position = counter().match(/^\D*(\d+)\D+(\d+)\D*$/);
	check(!!position && position[1] === position[2], 'the button changes on the last step only', counter());
	const stepsBefore = position ? position[2] : '';

	console.log('\nPressing Finish');
	next().focus();
	next().click();
	await wait(20);
	check(document.body.dataset.auditMode === 'linear'
		&& document.getElementById('tab-linear').getAttribute('aria-selected') === 'true'
		&& !document.getElementById('linear-mode-container').classList.contains('is-hidden')
		&& document.getElementById('guided-mode-container').classList.contains('is-hidden'),
	'Finish switches to Linear mode');
	check(finalContent() && !finalContent().classList.contains('is-collapsed')
		&& document.querySelector('#fs-summary > legend .legend-toggle').getAttribute('aria-expanded') === 'true',
	'Finish opens Final report');
	const action = document.querySelector('#fs-summary .generate-report-panel .generate-report-action');
	check(!!action && document.activeElement === action, 'focus moves to the generation action in Final report',
		document.activeElement && document.activeElement.outerHTML.slice(0, 120));
	const status = text(document.querySelector('#session-message-region .session-message-text'));
	check(!!action && status === copy.status(text(action)), 'the status line names that action', status);
	check([window.WorkbenchGenerate.COPY.menuLabel, window.WorkbenchCopy.generatePanel.reviewLabel].includes(text(action)), 'the action is the one that generates or exports the report', text(action));

	console.log('\nNo step added');
	document.getElementById('tab-guided').click();
	await wait(20);
	const after = counter().match(/^\D*(\d+)\D+(\d+)\D*$/);
	check(!!after && after[2] === stepsBefore, 'Guided keeps the same number of steps', counter());

	close();
	if (failures) {
		console.error(`\n${failures} Guided Finish check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll Guided Finish checks passed.');
	process.exit(0);
}

main().catch(error => { console.error(error && error.stack || error); process.exit(2); });
