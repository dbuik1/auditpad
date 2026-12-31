// why-test: logic – Find's index and search decide what a query reaches and where a jump lands.
//
// Proves: a WCAG number finds the checks that assess it, and only by whole
// code or leading segments, so "1.4.1" never reaches a 1.4.10-only check;
// in Guided mode a check is found too and opens in Linear mode, where its card
// is; in Linear mode, choosing the check a criterion
// number found opens its collapsed section, focuses its card and names where
// it landed; Escape closes Find and hands focus back to the opener; the
// theme commands set and store the theme and hand focus back; the Find
// button shows its key; and a Tools item opens the Tools menu with focus on
// it.
//
// Run: node tests/js/smoke_workbench_find.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const WorkbenchFind = require('../../app/workbench-find.js');
const { bootWorkbench } = require('./helpers/boot-workbench.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function pureSearch() {
	console.log('Search');
	const entries = [
		{ id: 'reflow', group: 'checks', name: 'Reflow', criteria: ['1.4.10'] },
		{ id: 'colour', group: 'checks', name: 'Use of colour', criteria: ['1.4.1'] },
		{ id: 'phase4', group: 'sections', name: 'Phase 4 – Adaptability and magnification', criteria: ['1.4.4', '1.4.10'] },
		{ id: 'backup', group: 'commands', name: 'Back up now', criteria: [] },
	];
	const ids = query => WorkbenchFind.search(entries, query).flatMap(group => group.entries.map(entry => entry.id));
	check(JSON.stringify(ids('1.4.10')) === JSON.stringify(['reflow', 'phase4']), '1.4.10 finds the check and the section that hold it', ids('1.4.10').join(','));
	check(JSON.stringify(ids('1.4.1')) === JSON.stringify(['colour']), '1.4.1 finds 1.4.1 only, never 1.4.10', ids('1.4.1').join(','));
	check(ids('1.4').length === 3, '1.4 finds every 1.4 code by its leading segments');
	check(JSON.stringify(ids('back up')) === JSON.stringify(['backup']), 'typed words match the starts of name words');
	check(!ids('').includes('reflow') && ids('').includes('backup'), 'nothing typed lists everything but the checks');
	const marked = WorkbenchFind.highlight('1.4.1, 1.4.10', '1.4.10').filter(run => run.mark).map(run => run.text);
	check(JSON.stringify(marked) === JSON.stringify(['1.4.10']), 'the mark lands on the whole matched code only', JSON.stringify(marked));
}

function keydown(window, target, init) {
	target.dispatchEvent(new window.KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, init)));
}

function typeQuery(window, input, value) {
	input.value = value;
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function linearJump() {
	console.log('Linear jump');
	const { window, document, close } = bootWorkbench();
	await wait(20);
	const copy = window.WorkbenchCopy.find;
	// The 400% zoom check comes before the reflow check and also links to 1.4.10.
	const card = document.querySelector('.checklist-item[data-question-id="q-p3-magnification-level"]');
	const section = card.closest('fieldset');
	const content = section.querySelector(':scope > .fieldset-content');
	const sectionName = section.querySelector(':scope > legend .legend-title').textContent.replace(/\s+/g, ' ').trim();
	content.classList.add('is-collapsed');
	keydown(window, document.body, { key: 'k', ctrlKey: true });
	const dialog = document.getElementById('find-dialog');
	const input = document.getElementById('find-input');
	check(dialog.hasAttribute('open') && document.activeElement === input, 'Ctrl+K opens Find with focus in the field');
	typeQuery(window, input, '1.4.10');
	const firstGroup = document.querySelector('#find-results .find-group-label');
	check(firstGroup && firstGroup.textContent === copy.groups.checks, 'the checks lead the results', firstGroup && firstGroup.textContent);
	const active = document.getElementById(input.getAttribute('aria-activedescendant'));
	const targetName = Object.values(window.AuditQuestionBank.checklistConfig).flat().find(q => q.id === 'q-p3-magnification-level').shortName;
	check(active && active.querySelector('.find-option-name').textContent === targetName, 'the first result is the first check linked to 1.4.10 and is active', active && active.textContent.trim());
	check(document.getElementById('find-count').textContent !== '', 'the count line says how many results there are');
	keydown(window, input, { key: 'Enter' });
	check(!dialog.hasAttribute('open'), 'choosing a result closes Find');
	check(!content.classList.contains('is-collapsed'), 'the collapsed section around the check opens');
	check(document.activeElement === card, 'focus lands on the check card');
	const status = card.previousElementSibling;
	check(status && status.classList.contains('find-landed-status') && status.textContent.trim() === copy.movedTo(copy.checkIn(targetName, sectionName)), 'a line above the card names where the jump landed', status && status.textContent.trim());
	close();
}

async function loggedFindings() {
	console.log('Logged findings');
	const description = 'The filter drawer captures focus';
	const page = 'Results screen';
	const fakeKey = 'inventedsecretabc';
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAiKey', fakeKey);
			win.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails: {},
				checklist: {},
				samplePages: [{ id: 'results', name: page, url: 'https://example.test/results' }],
				findings: [{ id: 17, section: 'manual', description, pages: ['results'], wcag: '2.1.2' }],
			}));
		},
	});
	await wait(20);
	const button = document.getElementById('find-btn');
	button.focus();
	button.click();
	const input = document.getElementById('find-input');
	const result = () => Array.from(document.querySelectorAll('.find-option-name'))
		.find(option => option.textContent === description)?.closest('[role="option"]');
	check(!result(), 'findings stay out of the empty search');
	typeQuery(window, input, '2.1.2');
	check(result()?.querySelector('.find-option-detail').textContent.includes(page), 'a criterion finds the finding and names its page');
	typeQuery(window, input, 'results captures');
	check(!!result(), 'the page and description can be searched together');
	typeQuery(window, input, fakeKey);
	check(!document.querySelector('.find-option'), 'the search does not index the stored credential');
	typeQuery(window, input, 'drawer captures');
	keydown(window, input, { key: 'Enter' });
	const field = document.getElementById('finding-description');
	check(field?.value === description && document.activeElement === field, 'Enter opens the finding and focuses its description');
	document.getElementById('cancel-finding-btn').click();
	check(document.activeElement === button, 'closing the finding returns focus to Find');
	close();
}

async function criterionLookup() {
	console.log('Finding criterion lookup');
	const { window, document, close } = bootWorkbench();
	await wait(20);
	document.getElementById('add-evidence-btn').click();
	const input = document.getElementById('finding-wcag-filter');
	const listed = () => Array.from(document.querySelectorAll('#finding-wcag-list input'), criterion => criterion.value.split(' ')[0]);
	for (const [query, code] of [
		['modal', '2.1.2'],
		['popup', '4.1.3'],
		['focus trap', '2.1.2'],
		['alt text', '1.1.1'],
		['zoom', '1.4.10'],
		['error message', '3.3.1'],
	]) {
		typeQuery(window, input, query);
		check(listed().includes(code), `${query} finds ${code}`, listed().join(', '));
	}
	typeQuery(window, input, 'Focus order');
	check(listed()[0] === '2.4.3' && listed().includes('1.3.2'), 'official names come before related results', listed().join(', '));
	close();
}

async function guidedAndEscape() {
	console.log('Guided and Escape');
	const { window, document, close } = bootWorkbench();
	await wait(20);
	document.getElementById('tab-guided').click();
	const button = document.getElementById('find-btn');
	button.focus();
	button.click();
	const input = document.getElementById('find-input');
	typeQuery(window, input, 'reflow');
	const groups = Array.from(document.querySelectorAll('#find-results .find-group-label')).map(label => label.textContent);
	check(groups.includes(window.WorkbenchCopy.find.groups.checks), 'Guided mode finds checks', groups.join(','));
	keydown(window, input, { key: 'Enter' });
	check(document.body.dataset.auditMode === 'linear' && document.activeElement.matches('.checklist-item[data-question-id]'),
		'choosing a check from Guided opens it in Linear', document.activeElement.className);
	document.getElementById('tab-guided').click();
	button.focus();
	button.click();
	keydown(window, input, { key: 'Escape' });
	check(!document.getElementById('find-dialog').hasAttribute('open'), 'Escape closes Find');
	check(document.activeElement === button, 'Escape hands focus back to the Find button');
	close();
}

// The header has no theme control, so Find's three commands are its keyboard
// route alongside Settings.
async function themeCommands() {
	console.log('Theme commands');
	const { window, document, close } = bootWorkbench();
	await wait(20);
	const copy = window.WorkbenchCopy.find;
	const button = document.getElementById('find-btn');
	const input = document.getElementById('find-input');
	for (const theme of ['dark', 'light', 'system']) {
		button.focus();
		button.click();
		typeQuery(window, input, copy.themes[theme]);
		const active = document.getElementById(input.getAttribute('aria-activedescendant'));
		check(active && active.querySelector('.find-option-name').textContent === copy.themes[theme], `"${copy.themes[theme]}" is the first result`, active && active.textContent.trim());
		keydown(window, input, { key: 'Enter' });
		check(window.localStorage.getItem('a11yTheme') === theme, `choosing it stores the ${theme} preference`);
		check(document.activeElement === button, 'focus goes back to the Find button');
	}
	check(document.documentElement.dataset.theme === 'light', 'the system theme resolves to what the system asks for');
	button.click();
	typeQuery(window, input, copy.themes.dark);
	keydown(window, input, { key: 'Enter' });
	check(document.documentElement.dataset.theme === 'dark', 'the dark theme command puts the dark theme on screen');
	close();
}

async function toolsItem() {
	console.log('Tools item');
	const { window, document, close } = bootWorkbench();
	await wait(20);
	const button = document.getElementById('find-btn');
	const keyHint = button.querySelector('.header-find-key');
	// The key Find is bound to by default, in the forms the keyboard module
	// gives a screen reader and a sighted reader.
	const findKey = window.WorkbenchKeyboard.bindings({}).find;
	const keyParts = window.FettleChords.chordLabel(findKey, false).split('+');
	check(!!findKey && button.getAttribute('aria-keyshortcuts') === window.FettleChords.ariaChordFor(findKey, false)
		&& keyHint.getAttribute('aria-hidden') === 'true' && !keyHint.hidden
		&& keyParts.every(part => keyHint.textContent.includes(part)),
		'the Find button names its key for assistive technology once, and shows it in a hint hidden from it');
	button.focus();
	button.click();
	const input = document.getElementById('find-input');
	// The item is found by the label it carries in the Tools menu.
	typeQuery(window, input, document.getElementById('import-scanner-btn').textContent.trim());
	keydown(window, input, { key: 'Enter' });
	const menu = document.getElementById('tools-menu');
	check(!menu.hidden && document.getElementById('tools-btn').getAttribute('aria-expanded') === 'true', 'a Tools item opens the Tools menu rather than running');
	check(document.activeElement === document.getElementById('import-scanner-btn'), 'focus lands on the item in the menu');
	close();
}

(async () => {
	pureSearch();
	await linearJump();
	await loggedFindings();
	await criterionLookup();
	await guidedAndEscape();
	await themeCommands();
	await toolsItem();
	console.log(failures ? `\n${failures} failure(s)` : '\nAll Find checks passed');
	process.exit(failures ? 1 : 0);
})();
