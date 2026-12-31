// Focused smoke test for modal focus handling, section controls and dark mode.
//
// Run: node tests/js/smoke_ui_accessibility.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchPackEditor = fs.readFileSync(path.join(ROOT, 'app', 'workbench-pack-editor.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const { watchAppModals } = require('./helpers/app-modals.js');
const { openSettingsPage } = require('./helpers/settings-pages.js');
const { chooseFile, pressFound, appDialog } = require('./helpers/open-file');
const { cssDeclaration, cssRulesFor, stripCssComments, functionSource } = require('./helpers/source-text.js');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-generate.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-team-bundle.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-pack-trust.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'workbench-team-pack.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'app', 'style.css'), 'utf8');
const indexHtml = html;

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const vc = new VirtualConsole();
vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));

const earlyThemeDom = new JSDOM(html, {
	runScripts: 'dangerously',
	url: 'http://localhost/',
	beforeParse(win) {
		win.localStorage.setItem('a11yTheme', 'dark');
	},
});

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
const { window } = dom;
const { document } = window;
window.scrollIntoView = () => {};
if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

window.localStorage.setItem('a11yAuditData', JSON.stringify({
	projectDetails: {
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
		contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		automatedTools: ['WAVE'],
	},
	samplePages: [],
	checklist: {},
	findings: [],
	elementInventory: {},
	followUpItems: [],
}));
window.sessionStorage.setItem('a11yAuditSessionMessage', JSON.stringify({
	message: 'Sample audit loaded. It includes report text and deliberate review warnings.',
	type: 'success',
}));

window.eval(workbenchCopy);
window.eval(questionBank);
window.eval(workbenchProfile);
window.eval(reportProse);
window.eval(workbenchUtils);
['workbench-settings.js', 'workbench-settings-screen.js', 'workbench-settings-ai.js'].forEach(name => window.eval(fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')));
window.eval(workbenchQuestionPack);
window.eval(workbenchPackEditor);
window.eval(workbenchEvidence);


window.eval(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const tick = () => new Promise(resolve => window.setTimeout(resolve, 0));
const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve));
const refreshHeaderTools = async () => {
	window.dispatchEvent(new window.Event('resize'));
	document.dispatchEvent(new window.Event('header-tools-refresh'));
	await frame();
	await frame();
};
const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
const key = (keyName, opts = {}) => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: keyName, bubbles: true, ...opts }));
const keyOn = (el, keyName, opts = {}) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: keyName, bubbles: true, ...opts }));
const sleep = ms => new Promise(resolve => window.setTimeout(resolve, ms));
const waitFor = async (ready, attempts = 60) => {
	for (let i = 0; i < attempts && !ready(); i++) await sleep(10);
	return ready();
};
// The same set the app traps within, so the test asks for the first and last
// stops the running trap would use rather than a second opinion about them.
const focusableIn = container => Array.from(container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'))
	.filter(el => !el.closest('.is-hidden') && el.getAttribute('aria-hidden') !== 'true');
const liveRegionOwners = root => [root, ...root.querySelectorAll('*')]
	.filter(el => el.hasAttribute('aria-live') || ['status', 'alert', 'log'].includes(el.getAttribute('role') || ''));
const describe = el => `${el.tagName.toLowerCase()}#${el.id || el.className || '?'}`;
// The heading outline a screen reader lists: every rendered heading in DOM
// order, skipping the hidden mode and the closed dialogs.
const headingOutline = () => Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
	.filter(h => !h.closest('.is-hidden, [hidden], [aria-hidden="true"]'))
	.map(h => ({ level: Number(h.tagName[1]), text: h.textContent.trim().slice(0, 40) }));
const headingJumps = outline => outline
	.filter((h, i) => i > 0 && h.level > outline[i - 1].level + 1)
	.map(h => `h${h.level} "${h.text}"`);

(async () => {
	console.log('UI accessibility behaviour');

	assert(earlyThemeDom.window.document.documentElement.dataset.theme === 'dark', 'stored dark mode is applied before app initialisation');
	const sessionMessage = document.querySelector('.session-message');
	assert(!!sessionMessage && /sample audit loaded/i.test(sessionMessage.textContent), 'queued import/sample confirmation is shown after reload');
	assert(!window.sessionStorage.getItem('a11yAuditSessionMessage'), 'queued confirmation is cleared after display');
	// One live region owner, or a screen reader announces the message twice: the
	// region is the owner and the banner it holds carries no live role.
	const sessionMessageRegion = document.getElementById('session-message-region');
	const messageLiveOwners = liveRegionOwners(sessionMessageRegion);
	assert(messageLiveOwners.length === 1 && messageLiveOwners[0] === sessionMessageRegion,
		`the session-message region holds exactly one live-region semantic (${messageLiveOwners.length})`);
	assert(sessionMessageRegion.getAttribute('role') === 'status' && sessionMessageRegion.getAttribute('aria-live') === 'polite',
		'the session-message region announces politely on the same pattern as the save-status chip');
	assert(!sessionMessage.hasAttribute('aria-live') && !sessionMessage.hasAttribute('role'),
		'the banner inside the region is not a second live region');
	click(sessionMessage.querySelector('.session-message-close'));
	assert(!document.querySelector('.session-message'), 'import/sample confirmation can be dismissed');

	const firstSectionToggle = document.querySelector('#audit-form fieldset .legend-toggle');
	const sectionItems = ['expand-all-btn', 'collapse-all-btn'].map(id => document.getElementById(id));
	assert(!!firstSectionToggle && sectionItems.every(item => item?.closest('#tools-menu') && item.getAttribute('role') === 'menuitem'),
		'expand and collapse all sections are Tools menu items, ahead of the audit sections in DOM order');
	const phase1Sections = Array.from(document.querySelectorAll('#fs-phase1 [data-section]')).map(el => el.dataset.section);
	const phase2Sections = Array.from(document.querySelectorAll('#fs-phase2 [data-section]')).map(el => el.dataset.section);
	assert(JSON.stringify(phase1Sections) === '["p1-automated"]', 'Phase 1 holds only the automated findings section');
	assert(JSON.stringify(phase2Sections) === '["p1-visual"]', 'Phase 2 holds only the visual review section');
	assert((document.querySelector('.add-details-btn')?.textContent || '').trim() === window.WorkbenchCopy.checklistActions.detailToggle, 'linear report-detail action uses a visible text label');
	const actionRadio = document.querySelector('input[name="q-p2-keyboard-access"][value="no"]');
	actionRadio.checked = true;
	actionRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
	const resetButton = document.querySelector('.reset-btn[data-question-id="q-p2-keyboard-access"]');
	assert(resetButton && resetButton.textContent.trim() === window.WorkbenchCopy.checklistActions.clearAnswer && !resetButton.classList.contains('is-hidden'), 'linear clear-answer action is a prominent visible text button after answering');

	// The theme is set in Settings and by Find's theme commands
	// (smoke_workbench_find.js), not from the header.
	assert(document.documentElement.dataset.theme === 'light', 'theme defaults to light mode');
	assert(!document.querySelector('header [id*="theme"], header [class*="theme"]'), 'the header carries no theme control');
	// Checkboxes and radios are drawn rather than tinted with accent-color,
	// which left their size and boundary to the platform: explicit 20px, the
	// shared 3:1 control boundary, and a mark inside the fill.
	assert(!/accent-color/.test(css), 'checkboxes and radios are drawn rather than tinted through accent-color');
	const checkboxRule = (css.match(/input\[type='checkbox'\],\s*\ninput\[type='radio'\]\s*\{[^}]*\}/) || [''])[0];
	assert(/width:\s*1\.25rem/.test(checkboxRule) && /height:\s*1\.25rem/.test(checkboxRule) && /border:\s*1px solid var\(--border-control\)/.test(checkboxRule),
		'checkboxes and radios are an explicit 20px that grows with the text, behind the shared control boundary');
	assert(/input\[type='checkbox'\]:checked,\s*\ninput\[type='radio'\]:checked\s*\{[^}]*background:\s*var\(--accent-fill\)/.test(css),
		'a checked control fills with the value measured under the mark');
	// One accent token per theme now carries the interactive blue, so a
	// dark-only override of the link colour has nothing left to say.
	assert(/\.finding-page-open\s*\{[^}]*var\(--accent\)/.test(css), 'affected-page links use the interactive accent token');
	// The constraint is that dark carries its own interactive blue, not which
	// hex it is: a palette change is a design decision, and pinning the value
	// here would turn one into a test failure.
	const darkAccent = cssDeclaration(css, ":root[data-theme='dark']", '--accent');
	const lightAccent = cssDeclaration(css, ':root', '--accent');
	assert(/^#[0-9a-f]{6}$/i.test(darkAccent) && darkAccent.toLowerCase() !== lightAccent.toLowerCase(),
		`the dark palette carries its own interactive accent (${lightAccent || 'none'} / ${darkAccent || 'none'})`);
	// The inset ring moved into --ring-box-inset so it cannot drift from the
	// standard ring; assert the control uses it and that the token is inset.
	assert(/\.legend-toggle:focus-visible\s*\{[^}]*var\(--ring-box-inset\)/.test(css)
		&& /--ring-box-inset:\s*inset 0 0 0 var\(--ring-width\)/.test(css),
		'collapsed phase legend focus uses an inset ring that is not clipped at form edges');

	const skipLink = document.querySelector('.skip-link');
	assert(!!skipLink, 'the page starts with a skip link');
	skipLink.focus();
	click(skipLink);
	assert(document.activeElement === document.getElementById('main-content'), 'skip link moves focus to the main content');
	// The mode switcher is a tablist on the real handler, with manual
	// activation: one Tab stop on the selected tab (roving tabindex), arrows
	// and Home and End that move focus only, Enter or Space (a click) to
	// switch, and aria-selected carrying the state.
	const modeSwitcher = document.querySelector('.mode-switcher');
	const linearTab = document.getElementById('tab-linear');
	const guidedTab = document.getElementById('tab-guided');
	assert(modeSwitcher?.getAttribute('role') === 'tablist', 'the mode switcher is a tablist');
	assert(linearTab.getAttribute('role') === 'tab' && guidedTab.getAttribute('role') === 'tab', 'both mode controls are tabs');
	assert(document.getElementById(linearTab.getAttribute('aria-controls'))?.getAttribute('role') === 'tabpanel'
		&& document.getElementById(guidedTab.getAttribute('aria-controls'))?.getAttribute('role') === 'tabpanel',
		'each mode tab controls a tabpanel that names it back');
	// The landmark is the outer element: a tabpanel above <main> is content
	// outside every landmark, and the first thing a landmark list lands on.
	const tabpanels = Array.from(document.querySelectorAll('[role="tabpanel"]'));
	assert(tabpanels.length === 2 && tabpanels.every(panel => panel.parentElement.closest('main, [role="main"]')),
		'each mode tabpanel sits inside a main landmark rather than wrapping one');
	assert(!linearTab.hasAttribute('aria-pressed') && !guidedTab.hasAttribute('aria-pressed'), 'the tabs carry no contradicting pressed state');
	assert(linearTab.getAttribute('aria-selected') === 'true' && guidedTab.getAttribute('aria-selected') === 'false', 'tab selection state matches the visible mode');
	assert(linearTab.getAttribute('tabindex') === '0' && guidedTab.getAttribute('tabindex') === '-1', 'only the selected mode tab is in the Tab order');
	linearTab.focus();
	keyOn(linearTab, 'ArrowRight');
	assert(document.activeElement === guidedTab && linearTab.getAttribute('aria-selected') === 'true', 'ArrowRight moves focus to the next mode tab without switching');
	assert(linearTab.getAttribute('tabindex') === '0' && guidedTab.getAttribute('tabindex') === '-1', 'the Tab stop stays on the selected tab while focus moves');
	keyOn(guidedTab, 'ArrowRight');
	assert(document.activeElement === linearTab, 'ArrowRight wraps round to the first mode tab');
	keyOn(linearTab, 'ArrowLeft');
	assert(document.activeElement === guidedTab, 'ArrowLeft wraps back to the last mode tab');
	keyOn(guidedTab, 'Home');
	assert(document.activeElement === linearTab, 'Home moves to the first mode tab');
	keyOn(linearTab, 'End');
	assert(document.activeElement === guidedTab && linearTab.getAttribute('aria-selected') === 'true', 'End moves to the last mode tab, still without switching');
	click(guidedTab);
	assert(guidedTab.getAttribute('aria-selected') === 'true' && document.activeElement === guidedTab, 'activating the focused tab selects it and keeps focus on it');
	assert(guidedTab.getAttribute('tabindex') === '0' && linearTab.getAttribute('tabindex') === '-1', 'the Tab stop moves with the selection');
	assert(!document.getElementById('guided-mode-container').classList.contains('is-hidden'), 'selecting a tab shows its own panel');
	const strayModeKey = new window.KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
	guidedTab.dispatchEvent(strayModeKey);
	assert(!strayModeKey.defaultPrevented, 'the tablist leaves keys that are not part of its model alone');
	click(document.getElementById('tab-linear'));
	click(document.getElementById('tab-guided'));
	assert(window.localStorage.getItem('a11yAuditMode') === 'guided', 'switching to guided persists the active mode');
	const guidedOutline = headingOutline();
	assert(guidedOutline.length >= 1 && guidedOutline[0].level === 1 && headingJumps(guidedOutline).length === 0,
		`guided mode never skips a heading level (${headingJumps(guidedOutline).join(', ') || 'no gaps'})`);
	const guidedCard = document.getElementById('guided-card');
	const guidedStageJump = document.querySelector('.guided-stage-jump');
	const guidedPhaseNav = document.getElementById('guided-phase-nav');
	assert(!!guidedStageJump && !guidedStageJump.open, 'guided stage jump disclosure is closed by default');
	assert(!!guidedPhaseNav && !!guidedCard && !!(guidedCard.compareDocumentPosition(guidedPhaseNav) & window.Node.DOCUMENT_POSITION_FOLLOWING), 'guided stage navigation follows the work card in DOM order');
	skipLink.focus();
	click(skipLink);
	assert(document.activeElement === guidedCard, 'guided skip link moves focus to the current guided work card');
	guidedStageJump.open = true;
	let stageJumpScrolls = 0;
	guidedStageJump.scrollIntoView = () => { stageJumpScrolls++; };
	const activeStageChip = document.querySelector('.phase-chip.is-active');
	assert(activeStageChip?.getAttribute('tabindex') === '0', 'only the active guided stage chip is in the Tab sequence');
	assert(Array.from(document.querySelectorAll('.phase-chip:not(.is-active)')).every(chip => chip.getAttribute('tabindex') === '-1'), 'inactive guided stage chips use roving tabindex');
	activeStageChip.focus();
	keyOn(activeStageChip, 'ArrowRight');
	await frame();
	assert(document.activeElement.classList.contains('phase-chip'), 'arrow keys move focus within guided stage chips');
	assert(document.activeElement.classList.contains('is-active'), 'arrow keys activate the focused guided stage chip');
	assert(stageJumpScrolls > 0, 'arrow-key guided stage navigation keeps the stage-jump disclosure in view after card changes');
	keyOn(document.activeElement, 'End');
	assert(document.activeElement === document.querySelectorAll('.phase-chip')[document.querySelectorAll('.phase-chip').length - 1], 'End moves focus to the final guided stage chip');
	keyOn(document.activeElement, 'Home');
	assert(document.activeElement === document.querySelectorAll('.phase-chip')[0], 'Home moves focus to the first guided stage chip');
	click(document.querySelector('.phase-chip[data-stage-id="page-scan"]'));
	assert(document.activeElement === guidedCard, 'activating a guided stage jump focuses the work card');

	// Prominence budget in Guided mode: a step's committing action carries the
	// accent, and nothing else on the step does. Step navigation - the card's
	// Next, which also moves through the page-scan parts - is secondary, so a step that
	// commits nothing shows no accent at all rather than borrowing one from a
	// control that only moves the cursor. Every step is walked, sub-steps
	// included, because the budget is a per-view rule and each step is a view.
	const guidedPrimaries = () => Array.from(document.querySelectorAll('#guided-mode-container .btn-primary'))
		.filter(button => !button.hidden && !button.closest('.is-hidden, .is-collapsed, [hidden]'));
	const guidedStepLabel = () => (document.querySelector('#guided-card .guided-stage-header, #guided-card h2, #guided-card h3, #guided-card h4')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
	const overBudget = [];
	const walkHeadingJumps = [];
	const recordHeadingsIn = (scope, label, initialPrev = 1) => {
		if (!scope) return;
		let prev = initialPrev;
		Array.from(scope.querySelectorAll('h1, h2, h3, h4, h5, h6'))
			.filter(el => !el.hidden && !el.closest('[hidden], .is-hidden, .is-collapsed, details:not([open])'))
			.forEach(el => {
				const level = Number(el.tagName.slice(1));
				if (level > prev + 1) walkHeadingJumps.push(`${label}: h${prev} -> h${level} (${el.textContent.trim().slice(0, 40)})`);
				prev = level;
			});
	};
	const recordGuidedStep = () => {
		const primaries = guidedPrimaries();
		if (primaries.length > 1) overBudget.push(`${guidedStepLabel() || 'step'}: ${primaries.map(button => button.id || button.className).join(' | ')}`);
		recordHeadingsIn(document.getElementById('guided-card'), `guided/${guidedStepLabel() || 'step'}`, 1);
	};
	click(document.querySelector('.phase-chip[data-stage-id="setup"]'));
	const guidedNext = document.getElementById('guided-next');
	const stepSnapshot = () => [
		document.querySelector('#guided-phase-nav .phase-chip[aria-current="step"]')?.dataset.stageId || '',
		document.querySelector('#guided-card .guided-local-progress')?.textContent || '',
		document.querySelector('#guided-card .guided-page-scan-step-index')?.textContent || '',
		document.querySelector('#guided-card .guided-question-text')?.textContent || '',
		document.querySelector('#guided-card [data-question-id]')?.dataset.questionId || '',
		guidedStepLabel(),
	].join('|');
	const guidedPanel = document.getElementById('guided-panel');
	let walked = 0;
	// The cap is a hang guard, not a step count: the walk stops when Next is
	// disabled or finishes the last step.
	while (walked < 400) {
		recordGuidedStep();
		if (guidedNext.disabled) break;
		const before = stepSnapshot();
		click(guidedNext);
		if (guidedPanel?.hidden) {
			walked += 1;
			break;
		}
		if (stepSnapshot() === before) {
			const chips = Array.from(document.querySelectorAll('#guided-phase-nav .phase-chip'));
			const activeIndex = chips.findIndex(chip => chip.getAttribute('aria-current') === 'step');
			if (activeIndex === -1 || activeIndex + 1 >= chips.length) break;
			click(chips[activeIndex + 1]);
		}
		walked += 1;
	}
	if (guidedPanel?.hidden) click(document.getElementById('tab-guided'));
	assert(walked > 30 && walked < 400, `the guided walk reached every step cleanly (${walked} steps)`);
	assert(overBudget.length === 0, `no guided step shows more than one primary control (${overBudget.slice(0, 4).join(' // ')})`);
	assert(walkHeadingJumps.length === 0, `guided walk skips no heading level (${walkHeadingJumps.slice(0, 4).join(' // ')})`);
	{
		const collapsed = Array.from(document.querySelectorAll('#audit-form .fieldset-content.is-collapsed'));
		collapsed.forEach(el => el.classList.remove('is-collapsed'));
		const linearJumps = [];
		let prev = 1;
		Array.from(document.querySelectorAll('#audit-form h2, #audit-form h3, #audit-form h4, #audit-form h5, #audit-form h6'))
			.filter(el => !el.hidden && !el.closest('[hidden], .is-hidden, details:not([open])'))
			.forEach(el => {
				const level = Number(el.tagName.slice(1));
				if (level > prev + 1) linearJumps.push(`h${prev} -> h${level} (${el.textContent.trim().slice(0, 40)})`);
				prev = level;
			});
		collapsed.forEach(el => el.classList.add('is-collapsed'));
		assert(linearJumps.length === 0, `linear mode skips no heading level (${linearJumps.slice(0, 4).join(' // ')})`);
	}
	assert(document.getElementById('guided-next').classList.contains('btn-secondary'), 'guided step navigation is secondary, leaving the accent to the step\'s own action');

	// Both managers stand in one document, so a repeated id would send the
	// guided fields' labels and descriptions to the linear copy behind them.
	click(document.querySelector('.phase-chip[data-stage-id="setup"]'));
	const guidedContacts = document.querySelector('#guided-mode-container .contacts-manager');
	assert(!!guidedContacts && !!guidedContacts.querySelector('.contact-row'), 'the guided setup stage builds its own contacts manager');
	const seenIds = new Set();
	const repeatedIds = [];
	document.querySelectorAll('[id]').forEach(el => {
		if (seenIds.has(el.id)) repeatedIds.push(el.id);
		seenIds.add(el.id);
	});
	assert(repeatedIds.length === 0, `no id is used twice with both contact managers built (${repeatedIds.slice(0, 6).join(', ')})`);
	const guidedPostcode = guidedContacts.querySelector('.ct-postcode');
	assert(!!guidedPostcode && guidedPostcode.labels.length === 1 && guidedContacts.contains(guidedPostcode.labels[0]),
		'the guided postcode field is named by the label beside it');
	const guidedContactName = guidedContacts.querySelector('.ct-name');
	const guidedHint = document.getElementById(guidedContactName.getAttribute('aria-describedby') || '');
	assert(!!guidedHint && guidedContacts.contains(guidedHint), 'a guided contact field is described by the hint in its own row');

	click(document.getElementById('tab-linear'));
	assert(window.localStorage.getItem('a11yAuditMode') === 'linear', 'switching to linear persists the active mode');

	const restoredModeDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
	restoredModeDom.window.scrollIntoView = () => {};
	if (restoredModeDom.window.HTMLElement) restoredModeDom.window.HTMLElement.prototype.scrollIntoView = () => {};
	restoredModeDom.window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	restoredModeDom.window.localStorage.setItem('a11yAuditMode', 'guided');
	restoredModeDom.window.eval(workbenchCopy);
	restoredModeDom.window.eval(questionBank);
	restoredModeDom.window.eval(workbenchProfile);
	restoredModeDom.window.eval(reportProse);
	restoredModeDom.window.eval(workbenchUtils);
	restoredModeDom.window.eval(workbenchQuestionPack);
	restoredModeDom.window.eval(workbenchEvidence);
	restoredModeDom.window.eval(script);
	restoredModeDom.window.document.dispatchEvent(new restoredModeDom.window.Event('DOMContentLoaded'));
	assert(restoredModeDom.window.document.getElementById('tab-guided').classList.contains('is-active'), 'saved guided mode is restored on reload');
	assert(!restoredModeDom.window.document.getElementById('guided-mode-container').classList.contains('is-hidden'), 'restored guided mode shows the guided container');

	const elementButton = document.getElementById('log-element-btn');
	elementButton.focus();
	click(elementButton);
	// Two ticks: openModal's deferred focus pass, then the guided nav's
	// deferred chip pass, which must now leave the modal's focus alone.
	await tick();
	await tick();
	assert(document.activeElement.classList.contains('element-page-name'), 'element logger moves focus to the first page field');
	document.getElementById('close-element-btn').focus();
	key('Tab');
	assert(document.activeElement.classList.contains('element-page-name'), 'Tab wraps from the last modal control to the first');
	key('Tab', { shiftKey: true });
	assert(document.activeElement.id === 'close-element-btn', 'Shift+Tab wraps from the first modal control to the last');
	key('Escape');
	assert(document.getElementById('element-modal-overlay').classList.contains('is-hidden'), 'Escape closes the element logger modal');
	assert(document.activeElement === elementButton, 'closing the element logger restores focus to the opener');

	const evidenceButton = document.getElementById('add-evidence-btn');
	evidenceButton.focus();
	click(evidenceButton);
	await tick();
	assert(document.activeElement.id === 'finding-description',
		'manual evidence modal opens on its description, the first field in the form',document.activeElement.id || document.activeElement.className);
	const attachFilter = document.getElementById('finding-attach-q-filter');
	const attachSelect = document.getElementById('finding-attach-q');
	attachFilter.value = 'keyboard';
	attachFilter.dispatchEvent(new window.Event('input', { bubbles: true }));
	const visibleQuestionOptions = Array.from(document.querySelectorAll('#finding-question-list .picker-option'));
	assert(visibleQuestionOptions.length > 0 && visibleQuestionOptions.every(option => /keyboard/i.test(option.textContent)), 'question search filters the visible question list');
	const firstQuestionRadio = visibleQuestionOptions[0].querySelector('input');
	firstQuestionRadio.checked = true;
	firstQuestionRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
	assert(attachSelect.value === firstQuestionRadio.value, 'choosing a filtered question updates the stored attachment value');
	click(document.getElementById('finding-clear-question'));
	assert(!attachSelect.value, 'clear attached question removes the stored attachment value');
	key('Escape');
	assert(document.getElementById('finding-modal-overlay').classList.contains('is-hidden'), 'Escape closes the evidence modal');
	assert(document.activeElement === evidenceButton, 'closing the evidence modal restores focus to the opener');

	const followupOrganiseButton = document.querySelector('.follow-up-manager .fu-organise');
	followupOrganiseButton.focus();
	click(followupOrganiseButton);
	await tick();
	const followupOverlay = document.querySelector('.followup-organiser-overlay');
	// The dialog shell names itself from its own visible title, so the name a
	// screen reader announces cannot drift from the heading on screen.
	const dialogName = overlay => {
		const id = overlay?.getAttribute('aria-labelledby');
		return id ? (overlay.querySelector(`#${id}`)?.textContent || '').trim() : null;
	};
	// Named by a non-empty heading inside the dialog itself.
	const namedByOwnHeading = overlay => {
		const id = overlay?.getAttribute('aria-labelledby');
		const title = id ? overlay.querySelector(`#${id}`) : null;
		return !!title && /^H[1-6]$/.test(title.tagName) && dialogName(overlay).length > 0;
	};
	assert(!!followupOverlay && namedByOwnHeading(followupOverlay), 'follow-up organiser opens as an accessible modal dialog');
	assert(followupOverlay.contains(document.activeElement), 'follow-up organiser moves focus inside the dialog');
	followupOverlay.querySelector('[data-act="close"]').focus();
	key('Tab');
	// The first control in the dialog is the merge target when there is more
	// than one follow-up action to merge, and Add follow-up action otherwise.
	assert(document.activeElement?.classList.contains('followup-merge-target') || document.activeElement?.classList.contains('followup-add-blank'), 'Tab wraps within the follow-up organiser');
	document.activeElement.focus();
	key('Tab', { shiftKey: true });
	assert(document.activeElement?.dataset?.act === 'close', 'Shift+Tab wraps within the follow-up organiser');
	key('Escape');
	assert(!document.querySelector('.followup-organiser-overlay'), 'Escape removes the follow-up organiser dialog');
	assert(document.activeElement === followupOrganiseButton, 'closing follow-up organiser restores focus to the opener');
	// Typing in the organiser re-renders the follow-up section behind it;
	// closing must still land on the section's Organise button.
	{
		const opener = document.querySelector('.follow-up-manager .fu-organise');
		opener.focus();
		click(opener);
		await tick();
		const organiser = document.querySelector('.followup-organiser-overlay');
		const actionText = organiser?.querySelector('.fu-text');
		if (actionText) {
			actionText.value = `${actionText.value} Check again after the fix.`;
			actionText.dispatchEvent(new window.Event('input', { bubbles: true }));
		} else {
			click(organiser?.querySelector('.followup-add-blank'));
		}
		await tick();
		key('Escape');
		const organiseNow = document.querySelector('.follow-up-manager .fu-organise');
		assert(!document.querySelector('.followup-organiser-overlay') && !!organiseNow && document.activeElement === organiseNow,
			'closing the organiser after an edit restores focus to the Organise button');
	}

	const exportButton = document.getElementById('export-json-btn');
	exportButton.focus();
	click(exportButton);
	await tick();
	const validationOverlay = document.querySelector('.modal-overlay:not(.is-hidden)');
	assert(!!validationOverlay && namedByOwnHeading(validationOverlay), 'pre-export validation opens as a modal dialog');
	assert(document.body.classList.contains('modal-open'), 'opening a modal locks background page scrolling');
	assert(document.activeElement?.id === 'final-review-title'
		&& (validationOverlay.querySelector('.final-review-modal')?.scrollTop ?? 0) === 0,
		'pre-export validation opens scrolled to top with focus on its heading');
	key('Escape');
	assert(!document.querySelector('.final-review-overlay'), 'Escape removes the pre-export validation dialog');
	assert(!document.body.classList.contains('modal-open'), 'closing a modal unlocks background page scrolling');
	assert(document.activeElement === exportButton, 'closing pre-export validation restores focus to Review and export');
	assert(!document.getElementById('load-sample-btn'), 'sample audit loader is not shown in the header');
	const header = document.querySelector('header');
	const toolsButton = document.getElementById('tools-btn');
	const toolsMenu = document.getElementById('tools-menu');
	// The header reads in one order: the logo, the audit's name as the page's
	// h1 and its save state on the left; Find, All audits, the mode switch,
	// Settings and Tools on the right.
	const leftParts = Array.from(document.querySelector('.header-left').children).map(el => el.id || el.className);
	assert(JSON.stringify(leftParts) === JSON.stringify(['header-logo', 'audit-name', 'header-save']), `the header's left side is the logo, the audit name and the save state (${leftParts.join(', ')})`);
	assert(document.querySelectorAll('h1').length === 1 && document.getElementById('audit-name')?.tagName === 'H1', 'the audit name is the page\'s one h1');
	const rightParts = Array.from(document.querySelector('.header-actions').children).map(el => el.id || el.classList[0]);
	assert(JSON.stringify(rightParts) === JSON.stringify(['find-btn', 'all-audits-btn', 'mode-switcher', 'linear-workspace-settings-btn', 'settings-btn', 'menu-wrap']),
		`the header's right side is Find, All audits, the mode switch, Settings and Tools (${rightParts.join(', ')})`);
	const saveStatus = document.getElementById('save-status');
	assert(saveStatus?.getAttribute('role') === 'status' && saveStatus.closest('.header-save'), 'the save status is a status region in the save box');
	assert(!!document.querySelector('#save-status .save-status-icon[aria-hidden="true"]'), 'backup status has a decorative status icon');
	const settingsNames = ['linear-workspace-settings-btn', 'settings-btn'].map(id => document.querySelector(`#${id} .visually-hidden`)?.textContent.trim() || '');
	assert(settingsNames.every(name => name && name === settingsNames[0]),
		'the Settings icon buttons keep one name in the accessibility tree');
	assert(toolsButton?.getAttribute('aria-haspopup') === 'menu' && toolsButton.getAttribute('aria-controls') === 'tools-menu', 'Tools is a menu button that names its menu');
	assert(toolsMenu?.getAttribute('role') === 'menu' && toolsMenu.getAttribute('aria-labelledby') === 'tools-btn', 'the Tools menu is a menu named by its button');
	assert(!!toolsButton.querySelector('svg[aria-hidden="true"]'), 'the Tools button\'s chevron is decorative');
	// Review and export sits in Final report, so returning focus to it leaves
	// the Tools menu closed.
	assert(toolsMenu.hidden && toolsButton.getAttribute('aria-expanded') === 'false', 'restoring focus to Review and export in Final report leaves the Tools menu closed');
	const roleOf = el => el.getAttribute('role') || '';
	const menuParts = Array.from(toolsMenu.children);
	assert(menuParts.every(el => ['menuitem', 'menuitemradio', 'separator', 'group'].includes(roleOf(el))),
		'the Tools menu holds only items, separators and groups');
	assert(menuParts.filter(el => roleOf(el) === 'group').every(group => Array.from(group.children).every(el => roleOf(el).startsWith('menuitem') || el.classList.contains('menu-group-label'))),
		'each group in the menu holds only items and its label');
	const toolsItems = () => Array.from(toolsMenu.querySelectorAll('[role^="menuitem"]'));
	assert(toolsItems().every(item => item.getAttribute('tabindex') === '-1'), 'menu items are reached with the arrow keys, not Tab');
	assert(toolsItems().at(-1)?.id === 'clear-all-btn', 'the destructive Clear all data is the last item');
	assert(['import-json-btn', 'import-scanner-btn', 'import-feedback-btn', 'start-retest-btn', 'clear-all-btn']
		.every(id => document.getElementById(id)?.closest('#tools-menu')), 'each file action is a Tools item');
	assert(!!document.getElementById(document.getElementById('clear-all-btn')?.getAttribute('aria-describedby') || '')?.textContent.trim(),
		'Clear all data describes its effect on the open audit to assistive technology');
	// An item standing in for a header control follows that control, so
	// hiding everything means hiding the controls as well as the menu's own
	// items.
	const hideable = Array.from(toolsMenu.children).filter(el => !el.dataset.proxy)
		.concat(Array.from(toolsMenu.querySelectorAll('[data-proxy]')).map(item => item.dataset.proxy === 'settings'
			? [document.getElementById('linear-workspace-settings-btn'), document.getElementById('settings-btn')]
			: [document.getElementById(item.dataset.proxy)]).flat());
	const previousHidden = hideable.map(el => el.hidden);
	hideable.forEach(el => { el.hidden = true; });
	// A resize would put the save controls back for the open audit, so this
	// asks for the refresh on its own.
	document.dispatchEvent(new window.Event('header-tools-refresh'));
	assert(header.classList.contains('header-tools-empty'), 'Tools is suppressed when there are no visible items in its menu');
	hideable.forEach((el, i) => { el.hidden = previousHidden[i]; });
	await refreshHeaderTools();
	assert(!header.classList.contains('header-tools-empty'), 'Tools returns when visible items are available');
	const previousDisplay = toolsItems().map(el => el.style.display);
	toolsItems().forEach(el => { el.style.display = 'none'; });
	await refreshHeaderTools();
	assert(header.classList.contains('header-tools-empty'), 'Tools is suppressed when its items are hidden with CSS');
	toolsItems().forEach((el, i) => { el.style.display = previousDisplay[i]; });
	await refreshHeaderTools();
	assert(!header.classList.contains('header-tools-empty'), 'Tools returns after CSS-hidden items become visible again');
	// The menu button pattern on the real handlers.
	const shownItems = () => toolsItems().filter(item => !item.closest('[hidden]'));
	click(toolsButton);
	assert(!toolsMenu.hidden && toolsButton.getAttribute('aria-expanded') === 'true', 'the Tools button opens the menu and reports the expanded state');
	assert(document.activeElement === shownItems()[0], 'opening the menu focuses its first item');
	keyOn(document.activeElement, 'ArrowDown');
	assert(document.activeElement === shownItems()[1], 'ArrowDown moves to the next item');
	keyOn(document.activeElement, 'End');
	assert(document.activeElement?.id === 'clear-all-btn', 'End moves to the last item');
	keyOn(document.activeElement, 'ArrowDown');
	assert(document.activeElement === shownItems()[0], 'ArrowDown wraps from the last item to the first');
	keyOn(document.activeElement, 'ArrowUp');
	assert(document.activeElement?.id === 'clear-all-btn', 'ArrowUp wraps from the first item to the last');
	keyOn(document.activeElement, 'Home');
	assert(document.activeElement === shownItems()[0], 'Home moves to the first item');
	keyOn(document.activeElement, 'i');
	assert(document.activeElement?.id === 'import-scanner-btn', 'a typed letter moves to the next item whose name starts with it');
	const menuEscape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
	document.activeElement.dispatchEvent(menuEscape);
	assert(toolsMenu.hidden && toolsButton.getAttribute('aria-expanded') === 'false' && document.activeElement === toolsButton,
		'Escape closes the menu and returns focus to the Tools button');
	assert(menuEscape.defaultPrevented, 'closing the menu spends the Escape key');
	const { dialog: fileDialog } = await chooseFile(window, JSON.stringify({ projectDetails: { 'project-title': 'Example audit' }, checklist: {} }));
	const openAudit = fileDialog.querySelector('[data-act="audit"]');
	const auditEffect = document.getElementById(openAudit?.getAttribute('aria-describedby') || '');
	assert(auditEffect?.textContent === window.WorkbenchOpenFile.COPY.replacesAudit, 'the Found card describes the effect on the open audit');
	pressFound(fileDialog, 'audit');
	const auditConfirm = await appDialog(window);
	const auditWarning = document.getElementById(auditConfirm?.getAttribute('aria-describedby') || '');
	const importCopy = window.WorkbenchCopy.auditImport;
	assert(auditWarning?.textContent === importCopy.replaceConfirmMessage(importCopy.unnamedAudit), 'the confirmation announces what happens to the open audit');
	auditConfirm?.querySelector('[data-act="cancel"]').click();
	await tick();
	window.WorkbenchOpenFile.close();
	toolsButton.focus();
	keyOn(toolsButton, 'ArrowUp');
	assert(!toolsMenu.hidden && document.activeElement?.id === 'clear-all-btn', 'ArrowUp on the button opens the menu on its last item');
	keyOn(document.activeElement, 'Tab');
	assert(toolsMenu.hidden && document.activeElement === toolsButton, 'Tab closes the menu from the Tools button\'s place in the Tab order');
	click(toolsButton);
	click(toolsButton);
	assert(toolsMenu.hidden && toolsButton.getAttribute('aria-expanded') === 'false', 'a second press closes the menu again');
	click(toolsButton);
	skipLink.focus();
	await tick();
	assert(toolsMenu.hidden, 'the Tools menu closes when keyboard focus leaves it');
	click(toolsButton);
	click(document.body);
	assert(toolsMenu.hidden, 'the Tools menu closes when the user clicks outside it');
	click(toolsButton);
	click(document.getElementById('collapse-all-btn'));
	assert(toolsMenu.hidden && document.activeElement === document.querySelector('#audit-form fieldset > legend > h3 > .legend-toggle'),
		'choosing Collapse all sections closes the menu and lands focus on the first section');
	assert(Array.from(document.querySelectorAll('#audit-form fieldset > .fieldset-content')).every(content => content.getAttribute('hidden') === 'until-found'),
		'a closed section stays findable in the page, hidden until found');
	assert(Array.from(document.querySelectorAll('#audit-form fieldset > .fieldset-content')).every(content => content.classList.contains('is-collapsed')),
		'Collapse all sections still collapses every section');
	exportButton.focus();
	await tick();
	assert(!document.getElementById('app-tooltip'), 'labelled header buttons do not show redundant tooltips');
	const iconButton = document.createElement('button');
	iconButton.type = 'button';
	iconButton.setAttribute('aria-label', 'Remove screenshot');
	iconButton.textContent = '✕';
	document.body.appendChild(iconButton);
	iconButton.focus();
	await tick();
	const tooltip = document.getElementById('app-tooltip');
	assert(!!tooltip && /remove screenshot/i.test(tooltip.textContent), 'icon-only controls expose an accessible tooltip on keyboard focus');
	assert((iconButton.getAttribute('aria-describedby') || '').includes('app-tooltip'), 'focused icon tooltip is connected with aria-describedby');
	// A tooltip is never the only route to what it says: it repeats the
	// control's own accessible name, which is there whether the tooltip
	// shows or not.
	assert(tooltip.textContent.trim() === iconButton.getAttribute('aria-label'),
		'a tooltip repeats the control\'s own accessible name rather than adding content of its own');
	// The badge pair, inverted against the page, at the 16px floor.
	assert(/--tooltip-bg:\s*var\(--badge-bg\)/.test(css) && /--tooltip-text:\s*var\(--badge-text\)/.test(css),
		'the tooltip is the badge pair, so it inverts with the theme');
	assert(/\.app-tooltip \{[^}]*font-size:\s*var\(--font-md\)/.test(css), 'tooltip text stays at the 16px floor');
	skipLink.focus();
	await tick();
	assert(!document.getElementById('app-tooltip'), 'tooltip hides when focus leaves the control');
	iconButton.remove();
	// One header row at every width: the narrow layouts move controls into
	// Tools rather than wrapping or stacking the header.
	assert(!cssRulesFor(css, 'header', 'max-width').some(rule => /(?:^|;\s*)display:\s*block/.test(rule.declarations)),
		'the header keeps its single slim flex row at every narrower width – no stacked block layout');
	assert(/\.header-actions\s*\{[\s\S]*?flex-wrap:\s*nowrap/.test(css), 'the header actions row never wraps');
	assert(/\.header-audit-name\s*\{[\s\S]*?text-overflow:\s*ellipsis/.test(css), 'the audit name truncates before the controls are squeezed');
	assert(require('../../tools/make_reading_layout.js').generate(css) === css,
		'the container-query copies of the width breakpoints match the media queries they are written from (node tools/make_reading_layout.js)');
	assert(/header\.header-tools-empty\s+\.header-tools\s*\{[\s\S]*?display:\s*none/.test(css), 'an empty Tools menu is hidden rather than announced as an empty menu');
	// jsdom lays nothing out, so the narrow-width rules are read from the
	// stylesheet: which width they start at is a design choice, what they do is
	// the behaviour.
	assert(cssRulesFor(css, 'header .mode-switcher', 'max-width').some(rule => /(?:^|;\s*)display:\s*none/.test(rule.declarations))
		&& cssRulesFor(css, 'header .menu-narrow', 'max-width').some(rule => /(?:^|;\s*)display:\s*flex/.test(rule.declarations)),
		'on a narrow screen the mode switch and its neighbours give way to their stand-ins in Tools');
	const remOf = value => {
		const match = /^([\d.]+)(rem|px)$/.exec(String(value || '').trim());
		if (!match) return NaN;
		return match[2] === 'px' ? Number(match[1]) / 16 : Number(match[1]);
	};
	const declared = (rule, property) => (rule.declarations.match(new RegExp(`(?:^|;\\s*)${property}\\s*:\\s*([^;]+)`)) || [])[1] || '';
	const phoneTarget = selector => cssRulesFor(css, selector, 'max-width').some(rule =>
		remOf(declared(rule, 'width')) >= 2.75 && remOf(declared(rule, 'height')) >= 2.75);
	assert(phoneTarget('header .header-find') && phoneTarget('header .header-tools-button'),
		'on a phone Find and Tools are targets of at least 44px');
	assert(/\.mode-tab\s*\{[^}]*font-size:\s*var\(--font-md\)/.test(css) && /\.menu-item\s*\{[^}]*font-size:\s*var\(--font-md\)/.test(css),
		'the mode tabs and menu items keep the sixteen pixel functional text floor');
	assert(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?--rise:\s*0px;[\s\S]*?\.menu,\s*\.menu\[hidden\]\s*\{\s*transition:\s*opacity[^;]*!important/.test(css),
		'under reduced motion a menu still fades but does not rise');
	assert(/\.guided-phase-nav\s*\{[\s\S]*overflow-x:\s*visible/.test(css), 'guided phase navigation wraps instead of relying on horizontal scroll');
	// The page ground breaks anywhere so pasted URLs and selectors stay in
	// their boxes; a button inheriting that could be squeezed until its label
	// fractured mid-word ("Dismiss" reading as "dismis" over "s").
	assert(/body\s*\{[^}]*overflow-wrap:\s*anywhere/.test(css), 'long unbroken content still wraps inside its box');
	assert(/\n\s*button\s*\{[^}]*overflow-wrap:\s*normal/.test(css), 'a button label never breaks inside a word, however narrow the row that holds it');
	assert(/\.btn\s*\{[^}]*white-space:\s*normal/.test(css), 'a multi-word button label can still wrap between its words');
	assert(!/\.session-message-close\s*\{[^}]*white-space:\s*nowrap/.test(css), 'the dismiss control is fixed by the shared button rule, not by a one-off');
	assert(!/\.save-status-full/.test(css), 'the save status has no long-text variant – the status always shows the short label');
	assert(!/\.save-status\s*\{[^}]*text-overflow/.test(css), 'the save status never clips its word to an ellipsis');
	assert(/\.save-status-short\s*\{[^}]*display:\s*inline/.test(css), 'the short label is the only visible save-status text at every width');
	// The button's behaviour is driven in smoke_header_backup_button.js; this
	// static pass only confirms the unsaved state still hands over to it.
	assert(/showBackupNowButton\(el,\s*offerBackup\b/.test(script), 'the unsaved-changes status hands over to the Back up now button');
	assert(!/visibleToolsWidth/.test(script), 'the header no longer measures widths – the Tools menu is always collapsed');
	assert(/shortTxt\s*=\s*storageShortLabel\('full'\)/.test(script), 'the storage-full chip states it is browser storage that is full');
	assert(/header-tools-refresh/.test(script), 'header Tools revalidates when toolbar-affecting status text changes');
	// Every rendered control names itself, and none of them lean on a
	// placeholder to do it: a placeholder disappears the moment someone
	// types, so it is a hint and never a label.
	// The file inputs behind Import buttons are aria-hidden and out of the
	// tab order — the button is the control, and they are not in the
	// accessibility tree to be named.
	const formControls = Array.from(document.querySelectorAll('input, select, textarea'))
		.filter(control => control.type !== 'hidden' && !control.closest('[aria-hidden="true"]'));
	const namedBy = control => {
		if ((control.getAttribute('aria-label') || '').trim()) return 'aria-label';
		const labelledBy = (control.getAttribute('aria-labelledby') || '').trim();
		if (labelledBy && labelledBy.split(/\s+/).some(id => (document.getElementById(id)?.textContent || '').trim())) return 'aria-labelledby';
		if (control.id && Array.from(document.querySelectorAll('label[for]')).some(label => label.getAttribute('for') === control.id && (label.textContent || '').trim())) return 'label[for]';
		const wrapping = control.closest('label');
		if (wrapping && (wrapping.textContent || '').trim()) return 'wrapping label';
		return '';
	};
	const unlabelled = formControls.filter(control => !namedBy(control))
		.map(control => `${control.tagName.toLowerCase()}#${control.id || control.name || control.className || '?'}`);
	assert(formControls.length > 100 && unlabelled.length === 0, `every rendered form control has a real label (${unlabelled.slice(0, 8).join(', ')})`);
	const placeholderOnly = formControls.filter(control => control.getAttribute('placeholder') && !namedBy(control))
		.map(control => control.getAttribute('placeholder'));
	assert(placeholderOnly.length === 0, `no control is labelled by its placeholder alone (${placeholderOnly.slice(0, 5).join(', ')})`);
	// An aria-label satisfies a screen reader and nobody else: a sighted user
	// typing into a field named only that way has a placeholder that vanished
	// on focus and nothing else. Every control that shows a placeholder, and
	// every text field the finding dialog builds, has a label on screen.
	const visibleLabelOf = control => {
		if (control.id && Array.from(document.querySelectorAll('label[for]')).some(label => label.getAttribute('for') === control.id && (label.textContent || '').trim())) return true;
		const wrapping = control.closest('label');
		return !!(wrapping && (wrapping.textContent || '').trim());
	};
	const placeholderWithoutVisibleLabel = formControls.filter(control => control.getAttribute('placeholder') && !visibleLabelOf(control)).map(describe);
	assert(placeholderWithoutVisibleLabel.length === 0,
		`every control that shows a placeholder also has a visible label (${placeholderWithoutVisibleLabel.slice(0, 6).join(', ')})`);
	const findingTextFields = Array.from(document.querySelectorAll('#finding-form input, #finding-form textarea'))
		.filter(control => control.type !== 'hidden' && control.getAttribute('aria-hidden') !== 'true' && !control.closest('[aria-hidden="true"]'));
	const findingUnlabelled = findingTextFields.filter(control => !visibleLabelOf(control)).map(describe);
	assert(findingTextFields.length >= 6 && findingUnlabelled.length === 0,
		`every field the finding dialog builds has a visible label (${findingUnlabelled.slice(0, 6).join(', ')})`);

	// aria-required is only understood on the roles that define it; on a
	// role="group" it is dropped, so a required checkbox set has to say so in
	// the name the group is labelled by instead.
	const ariaRequiredRoles = new Set(['checkbox', 'combobox', 'gridcell', 'listbox', 'radiogroup', 'spinbutton', 'textbox', 'tree', 'switch', 'searchbox', 'columnheader', 'rowheader', 'menuitemcheckbox', 'menuitemradio', 'treegrid']);
	const nativeRequirable = new Set(['INPUT', 'SELECT', 'TEXTAREA']);
	const requiredHosts = Array.from(document.querySelectorAll('[aria-required]'));
	const requiredOnUnsupportedRole = requiredHosts
		.filter(el => !nativeRequirable.has(el.tagName) && !ariaRequiredRoles.has(el.getAttribute('role') || ''))
		.map(describe);
	assert(requiredHosts.length > 10 && requiredOnUnsupportedRole.length === 0,
		`aria-required is only written on roles that carry it (${requiredOnUnsupportedRole.slice(0, 6).join(', ')})`);
	const invalidOnGeneric = Array.from(document.querySelectorAll('[aria-invalid]'))
		.filter(el => !nativeRequirable.has(el.tagName) && !el.getAttribute('role'))
		.map(describe);
	assert(invalidOnGeneric.length === 0, `aria-invalid is never written on an element with no role (${invalidOnGeneric.slice(0, 6).join(', ')})`);
	// A name on an element whose role prohibits one is discarded, so the
	// wrapper is either a real group or unnamed.
	const nameProhibitedTags = new Set(['div', 'span', 'p', 'code', 'em', 'strong', 'del', 'ins', 'sub', 'sup', 'b', 'i', 'small', 'caption']);
	const nameProhibitedRoles = new Set(['presentation', 'none', 'generic', 'paragraph', 'code', 'emphasis', 'strong', 'deletion', 'insertion', 'subscript', 'superscript', 'caption']);
	const namedElements = Array.from(document.querySelectorAll('[aria-label], [aria-labelledby]'));
	const namesOnGeneric = namedElements.filter(el => {
		const role = el.getAttribute('role');
		return role ? nameProhibitedRoles.has(role) : nameProhibitedTags.has(el.tagName.toLowerCase());
	}).map(describe);
	assert(namedElements.length > 20 && namesOnGeneric.length === 0,
		`no aria-label or aria-labelledby sits on an element whose role prohibits a name (${namesOnGeneric.slice(0, 6).join(', ')})`);
	// Label in name: a speech-input user says the words on the control, so a
	// control that carries both visible text and an aria-label opens that
	// name with the text on screen. Punctuation and case are not part of what
	// is said, so both strings are flattened before the comparison.
	const flattenName = text => (text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	const visibleControlText = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
	const labelledControls = 'button[aria-label], a[aria-label], input[aria-label], select[aria-label], textarea[aria-label], summary[aria-label], [role="button"][aria-label], [role="link"][aria-label], [role="tab"][aria-label], [role="checkbox"][aria-label], [role="switch"][aria-label]';
	const nameMismatches = Array.from(document.querySelectorAll(labelledControls))
		.filter(el => visibleControlText(el))
		.filter(el => !flattenName(el.getAttribute('aria-label')).includes(flattenName(visibleControlText(el))))
		.map(el => `${el.id || el.className}: "${visibleControlText(el)}" / "${el.getAttribute('aria-label')}"`);
	assert(nameMismatches.length === 0,
		`every control's accessible name contains its visible text (${nameMismatches.slice(0, 4).join(' | ')})`);

	// The contact row: every control, the three method checkboxes included,
	// is described by the row's hint, and an unmet minimum of methods lands
	// as an invalid state on the checkboxes a screen reader actually reads.
	const contactRowControls = row => Array.from(row.querySelectorAll('.ct-name, .ct-method, .ct-email, .ct-phone, .ct-other'));
	const contactRows = () => Array.from(document.querySelectorAll('.contact-row'));
	assert(contactRows().length > 0 && contactRows().every(row => {
		const hint = row.querySelector('.ct-hint');
		const controls = contactRowControls(row);
		return !!hint && controls.length >= 7 && controls.every(control => (control.getAttribute('aria-describedby') || '').split(/\s+/).includes(hint.id));
	}), 'every control in a contact row, the method checkboxes included, is described by the row\'s hint');
	assert(contactRows().every(row => !row.querySelector('.ct-method-options').hasAttribute('aria-required')
		&& !!row.querySelector('.ct-methods .req, .ct-methods .opt')),
		'the contact-methods group states its requirement in its name, not through aria-required');
	const emailMethod = contactRows()[0].querySelector('.ct-method[value="email"]');
	emailMethod.checked = false;
	emailMethod.dispatchEvent(new window.Event('change', { bubbles: true }));
	assert(contactRows()[0].querySelector('.ct-method-options').classList.contains('is-invalid')
		&& contactRows()[0].querySelectorAll('.ct-method').length === 3
		&& Array.from(contactRows()[0].querySelectorAll('.ct-method')).every(box => box.getAttribute('aria-invalid') === 'true'),
		'an unmet minimum of contact methods is announced as invalid on each method checkbox');
	const emailMethodAgain = contactRows()[0].querySelector('.ct-method[value="email"]');
	emailMethodAgain.checked = true;
	emailMethodAgain.dispatchEvent(new window.Event('change', { bubbles: true }));
	assert(Array.from(contactRows()[0].querySelectorAll('.ct-method')).every(box => box.getAttribute('aria-invalid') === 'false'),
		'meeting the minimum clears the invalid state from every method checkbox');

	// A destructive control destroys the node the user is standing on, so
	// every remove and delete moves focus to a control the flow continues
	// from and announces the removal in a region that survives the rebuild.
	const announced = regionId => (document.getElementById(regionId)?.textContent || '').trim();

	const contactsManager = document.querySelector('#linear-mode-container .contacts-manager');
	click(contactsManager.querySelector('.ct-add'));
	const contactRemoveButtons = () => Array.from(contactsManager.querySelectorAll('.ct-remove'));
	assert(contactRemoveButtons().length === 2, 'a second contact row can be added for the removal check');
	contactRemoveButtons()[1].focus();
	click(contactRemoveButtons()[1]);
	await tick();
	assert(document.activeElement !== document.body && contactsManager.contains(document.activeElement),
		'removing a contact leaves focus inside the contacts manager');
	assert(announced('app-announcer') === window.WorkbenchCopy.announcements.contactRemoved(1),
		'deleting a contact announces the deletion and how many contacts are left');

	// A screenshot preview's text alternative names the check the evidence
	// belongs to; a storage identifier read out letter by letter names nothing.
	const questionIds = Array.from(new Set(Array.from(document.querySelectorAll('[data-question-id]')).map(el => el.dataset.questionId).filter(Boolean)));
	const previewImages = Array.from(document.querySelectorAll('img[alt]'));
	const identifierAlts = previewImages.filter(img => questionIds.some(id => img.alt.includes(id)) || /\b[a-z]+-p\d+-[a-z0-9-]+\b/i.test(img.alt)).map(img => img.alt);
	assert(questionIds.length > 50 && previewImages.length > 50 && identifierAlts.length === 0,
		`no image alt text reads out a question identifier (${identifierAlts.slice(0, 3).join(' / ')})`);
	const checklistPreview = document.querySelector('.checklist-item img.image-preview-checklist');
	const quoted = (checklistPreview?.alt.match(/“([^”]+)”/) || [])[1] || '';
	assert(quoted.length > 20 && (checklistPreview.closest('.checklist-item').textContent || '').includes(quoted),
		'a checklist screenshot preview is named after the question it evidences');

	// Heading levels never skip: the sidebar and the example panels hang off
	// the page title without a two-level gap, as loaded and fully expanded.
	// As loaded, the headings inside closed sections are out of the outline,
	// as they are for a screen reader.
	const initialOutline = headingOutline();
	assert(initialOutline.length > 10 && initialOutline[0].level === 1 && headingJumps(initialOutline).length === 0,
		`the linear heading outline never skips a level as loaded (${headingJumps(initialOutline).join(', ') || 'no gaps'})`);
	click(document.getElementById('expand-all-btn'));
	document.querySelectorAll('details').forEach(details => { details.open = true; });
	// Prominence budget: one primary control per view. With every section
	// open, Linear mode shows the finding logger's primary button and no
	// second one beside it, in the sidebar or elsewhere.
	const visiblePrimary = Array.from(document.querySelectorAll('#linear-mode-container .btn-primary'))
		.filter(button => !button.hidden && !button.closest('.is-hidden, .is-collapsed, [hidden]'));
	assert(visiblePrimary.length <= 1,
		`at most one primary button is in view in Linear mode (${visiblePrimary.length}: ${visiblePrimary.map(button => button.id || button.textContent.trim()).join(' | ')})`);
	assert(document.activeElement === document.querySelector('#audit-form fieldset > legend > h3 > .legend-toggle'),
		'expanding every phase moves focus to the first section\'s toggle');

	const expandedOutline = headingOutline();
	assert(expandedOutline.length >= initialOutline.length && headingJumps(expandedOutline).length === 0,
		`the linear heading outline never skips a level with every section expanded (${headingJumps(expandedOutline).join(', ') || 'no gaps'})`);

	// One button anatomy, and it is the same one the Scanner panel uses:
	// space-2/space-4 padding, weight 600, radius-sm, and exactly one
	// transition — the background, which reduced motion turns off. Its
	// duration is a design choice and is not read here.
	const buttonRule = cssRulesFor(css, '.btn').find(rule => !rule.at.length)?.declarations || '';
	assert(/padding:\s*var\(--space-2\)\s*var\(--space-4\)/.test(buttonRule)
		&& /font-weight:\s*600/.test(buttonRule)
		&& /border-radius:\s*var\(--radius-sm\)/.test(buttonRule)
		&& /^background\b/.test(declared({ declarations: buttonRule }, 'transition'))
		&& (buttonRule.match(/(?:^|;\s*)transition\s*:/g) || []).length === 1,
		'the button anatomy is the shared one, with a single background transition');
	assert(cssRulesFor(css, '*', 'prefers-reduced-motion').some(rule => /^none\b/.test(declared(rule, 'transition'))),
		'reduced motion turns the button transition off with every other one');
	const modeTrack = cssRulesFor(css, '.mode-switcher').find(rule => !rule.at.length);
	const modeTab = cssRulesFor(css, '.mode-tab').find(rule => !rule.at.length);
	assert(modeTrack && remOf(declared(modeTrack, 'height')) >= 2 && modeTab && declared(modeTab, 'height') === '100%',
		'the mode tabs fill their track, so each stays above the 2rem minimum');
	// Disabled is a real state in the Workbench now, with its own tokens
	// rather than nothing at all.
	const disabledRule = (css.match(/\.btn:disabled,\s*\n\.btn\[disabled\]\s*\{[^}]*\}/) || [''])[0];
	assert(/background:\s*var\(--disabled-bg\)/.test(disabledRule)
		&& /color:\s*var\(--disabled-text\)/.test(disabledRule)
		&& /border-color:\s*var\(--disabled-border\)/.test(disabledRule)
		&& /pointer-events:\s*none/.test(disabledRule),
		'a disabled button takes the disabled tokens and stops responding to the pointer');
	// aria-disabled is the other half of the pair: it looks the same, but the
	// control keeps its Tab stop and its handler so it can explain itself.
	const ariaDisabledRule = (css.match(/\.btn\[aria-disabled='true'\]\s*\{[^}]*\}/) || [''])[0];
	assert(/color:\s*var\(--disabled-text\)/.test(ariaDisabledRule) && !/pointer-events/.test(ariaDisabledRule),
		'an aria-disabled button looks disabled but stays operable');
	// Danger is two-step: the ghost initiates and the filled variant
	// commits. The commit is never the accent-filled primary, which would make
	// a destructive confirmation look like every other one.
	assert(/\.btn-danger\s*\{[^}]*background:\s*var\(--fail-fill\)[^}]*border-color:\s*var\(--fail\)/.test(css),
		'the filled danger commit keeps a 3:1 boundary in dark through the --fail border');
	assert(/danger \? 'btn-danger' : 'btn-primary'/.test(functionSource('showConfirmModal')), 'a destructive confirmation commits with the filled danger button');
	assert(/heading: WorkbenchCopy\.clearAll\.heading[\s\S]{0,300}?danger: true/.test(script),
		'clearing the audit is confirmed with the danger commit');
	// One dialog shell across the suite: the overlay layer is the scrim, a
	// boundary and the overlay shadow; the panel is radius-lg with the
	// dialog padding step; a confirmation takes a narrower measure than a
	// dialog. Neither product draws a backdrop blur: the Scanner
	// cannot, so a blur in one would make two shells.
	const overlayRule = css.match(/\.modal-overlay \{[^}]*\}/)?.[0] || '';
	assert(/background:\s*var\(--scrim\)/.test(overlayRule) && !/backdrop-filter/.test(css),
		'the dialog scrim carries the layer on its own, with no backdrop blur');
	const modalRule = cssRulesFor(css, '.modal').find(rule => !rule.at.length)?.declarations || '';
	const dialogMeasure = remOf(declared({ declarations: modalRule }, 'max-width'));
	assert(/border-radius:\s*var\(--radius-lg\)/.test(modalRule)
		&& /padding:\s*var\(--space-6\)/.test(modalRule)
		&& dialogMeasure > 0
		&& /box-shadow:\s*var\(--shadow-overlay\)/.test(modalRule)
		&& /border:\s*1px solid var\(--border\)/.test(modalRule),
		'the dialog takes the shared shell: radius-lg, the dialog padding, a measure and the overlay elevation');
	assert(['.app-confirm-overlay .modal', '.app-notice-overlay .modal'].every(selector => remOf(cssDeclaration(css, selector, 'max-width')) < dialogMeasure),
		'a confirmation or notice takes a measure narrower than a dialog');
	assert(/\.modal h2 \{[^}]*font-size:\s*var\(--font-lg\)/.test(css),
		'a dialog title sits on the dialog-title type step');
	// Every dialog names itself from its own visible title, so the name an
	// assistive technology announces cannot drift from the heading on screen
	// — two of them had already drifted.
	const dialogRoles = Array.from(script.matchAll(/overlay\.setAttribute\('role', '(?:alert)?dialog'\);([\s\S]{0,300})/g));
	assert(dialogRoles.length >= 8 && dialogRoles.every(match => /aria-modal/.test(match[1]) && /aria-labelledby/.test(match[1]))
		&& !/overlay\.setAttribute\('aria-label'/.test(script),
		`every generated dialog is aria-modal and names itself from its title (${dialogRoles.length} dialogs)`);
	// The two dialogs whose bodies are generated connect their name as the
	// form is built, so the reference never points at a title that does not
	// exist yet.
	assert(!/id="finding-modal-overlay"[^>]*aria-labelledby/.test(indexHtml)
		&& !/id="element-modal-overlay"[^>]*aria-labelledby/.test(indexHtml),
		'the generated dialogs do not claim a title before their form is built');
	document.getElementById('log-element-btn').click();
	const elementOverlay = document.getElementById('element-modal-overlay');
	assert(namedByOwnHeading(elementOverlay),
		'the element dialog names itself from its own heading once its form exists');
	key('Escape');

	// One focus rule per surface. Only the phase legend and the menu items
	// write their own, and only because the outer ring is clipped at the
	// fieldset edge and inside the menu's scroll box.
	const ringRules = Array.from(stripCssComments(css).matchAll(/([^{}]*:focus-visible[^{}]*)\{([^{}]*)\}/g))
		.filter(match => /var\(--ring/.test(match[2]))
		.map(match => match[1].replace(/\s+/g, ' ').trim());
	assert(ringRules.length === 3 && ringRules.includes(':focus-visible') && ringRules.includes('.legend-toggle:focus-visible') && ringRules.includes('.menu-item:focus-visible'),
		`the surface draws the ring from one rule plus the documented inset exceptions (${ringRules.join(' / ')})`);
	// An invalid field is never the boundary alone.
	assert(/select\.is-invalid,\s*\ninput\.is-invalid,\s*\ntextarea\.is-invalid\s*\{\s*border:\s*2px solid var\(--fail\)/.test(css),
		'an invalid field carries the 2px failure boundary');
	assert(/\.field-error::before\s*\{[^}]*background:\s*currentColor/.test(css), 'an invalid field carries an icon beside its message');
	assert(/@media\s*\(forced-colors:\s*active\)[\s\S]*?\.field-error,[\s\S]*?text-decoration:\s*underline/.test(css)
		|| /@media\s*\(forced-colors:\s*active\)[\s\S]*?\.field-error[\s\S]*?text-decoration:\s*underline/.test(css),
		'invalid-field messages are underlined where forced colours flatten the red');
	// One card anatomy across the suite: the card ground, a 1px boundary, radius-md and
	// space-5 padding in the Workbench. The 4px left rule reinforces the
	// answer; it is never the only thing that states it, so the card no
	// longer tints its whole ground behind the evidence fields.
	const checklistRule = css.match(/\.checklist-item \{[^}]*\}/)?.[0] || '';
	assert(/background:\s*var\(--bg-card\)/.test(checklistRule)
		&& /border:\s*1px solid var\(--border\)/.test(checklistRule)
		&& /border-radius:\s*var\(--radius-md\)/.test(checklistRule)
		&& /padding:\s*var\(--space-5\)/.test(checklistRule),
		'the checklist card takes the shared card anatomy');
	assert(/\.checklist-item\.is-fail \{ border-left-color: var\(--fail\); \}/.test(css)
		&& !/\.checklist-item\.is-fail \{[^}]*background/.test(css),
		'an answered card reinforces its answer with the left rule, not by tinting its ground');
	assert(/\.guided-card \{[^}]*border:\s*1px solid var\(--border\)/.test(css),
		'the guided card takes the same boundary');
	assert(/\.finding-item \{[^}]*padding:\s*var\(--space-5\)/.test(css)
		&& /\.finding-list \{[^}]*gap:\s*var\(--space-6\)/.test(css),
		'finding cards take the card padding and the between-cards step from their list');
	// The Workbench card never signals an answer by ground colour alone: the
	// chosen segment, drawn with a text-coloured edge and a semibold label,
	// is what states it.
	const answeredCard = document.querySelector('.checklist-item:is(.is-pass, .is-fail, .is-na, .is-untested)');
	const chosen = answeredCard?.querySelector('.answer-track[role="radiogroup"] .answer-option input:checked');
	assert(!!chosen && answeredCard.querySelector('.answer-track').getAttribute('aria-labelledby') === answeredCard.querySelector('.check-title > p')?.id,
		'an answered check shows its answer as the chosen segment of a radio group named by its question');
	assert(/\.answer-track \.answer-option:has\(input:checked\) \{[^}]*border-color:\s*var\(--text\)[^}]*font-weight:\s*600/.test(css),
		'the chosen segment is drawn by its edge and weight');
	// jsdom does not resolve the shared radius token in computed styles.
	const badgeRule = cssRulesFor(css, '.status-badge').find(rule => !rule.at.length);
	assert(badgeRule && declared(badgeRule, 'border-radius') === 'var(--radius-xs)',
		'the status badge uses the small badge radius');
	// Banners: one anatomy, and forced colours tell them apart by border
	// PATTERN rather than by colour.
	assert(/\.banner \{[^}]*border-radius:\s*var\(--radius-md\)[\s\S]*?padding:\s*var\(--space-3\) var\(--space-4\)/.test(css)
		|| /\.banner \{[^}]*padding:\s*var\(--space-3\) var\(--space-4\)[\s\S]*?border-radius:\s*var\(--radius-md\)/.test(css),
		'the suite has one banner anatomy on the tokens');
	assert(/@media\s*\(forced-colors:\s*active\)[\s\S]*?\.banner\.is-warning,[\s\S]*?border:\s*2px dashed CanvasText/.test(css)
		&& /@media\s*\(forced-colors:\s*active\)[\s\S]*?\.banner\.is-fail \{\s*border:\s*3px double CanvasText/.test(css),
		'forced colours separate advisory, warning and failure banners by border pattern');
	assert(/class="banner session-message \$\{safeType\}"/.test(script)
		&& !/class="banner session-message \$\{safeType\}"[^>]*(role=|aria-live=)/.test(script),
		'the session banner is the shared banner anatomy and leaves the announcing to its region');
	assert(/class="field-error guided-page-scan-notice" role="alert"/.test(script),
		'a failure notice interrupts as an alert');
	// Progress is a task list, not a filled bar: each section names its own
	// state in words, with the count that state came from, and the whole job
	// is spanned by the total line.
	assert(!/class="progress-bar-track"/.test(html) && !/\.progress-bar-track \{/.test(css),
		'no percentage bar is left in the app');
	const taskRows = Array.from(document.querySelectorAll('#task-list .task-list-item'));
	assert(taskRows.length >= 9, `the task list carries a row per section of the job (${taskRows.length} rows)`);
	assert(taskRows.every(row => {
		const word = (row.querySelector('.task-list-status')?.textContent || '').trim();
		return ['Complete', 'In progress', 'Not started'].includes(word);
	}), 'every row states its status in one of the three words, never in colour alone');
	assert(taskRows.every(row => (row.querySelector('.task-list-count')?.textContent || '').trim().length > 1),
		'every row shows the count its status came from');
	const progressCounts = ((document.getElementById('task-list-progress')?.textContent || '').match(/\d+/g) || []).map(Number);
	assert(progressCounts.length === 2 && progressCounts[0] <= progressCounts[1] && progressCounts[1] === taskRows.length,
		`the list totals the sections it holds (${document.getElementById('task-list-progress')?.textContent})`);
	const taskListCard = document.getElementById('progress-card');
	assert(!taskListCard.querySelector('[aria-live], [role="status"], [role="alert"]')
		&& !taskListCard.hasAttribute('aria-live'),
		'the task list stays silent, so it never interrupts the field being typed in');
	// The section being worked in is named to assistive technology, not by
	// weight alone.
	document.getElementById('fs-phase3').querySelector('input, textarea, select, button')
		?.dispatchEvent(new window.Event('focusin', { bubbles: true }));
	const current = Array.from(document.querySelectorAll('#task-list .task-list-link'))
		.filter(link => link.getAttribute('aria-current') === 'step');
	assert(current.length === 1 && current[0].getAttribute('href') === '#fs-phase3',
		`working in a section marks exactly that row as the current step (${current.length} marked)`);
	assert(!/text-transform\s*:/i.test(css), 'interface CSS does not force continuous capitals');
	assert(!/font-style\s*:\s*italic/i.test(css), 'interface CSS does not force italic text');
	assert(cssRulesFor(css, '.report-editor-shell', 'max-width').some(rule => declared(rule, 'grid-template-columns') === '1fr'), 'report editor stacks before narrow zoomed layouts overflow');
	assert(/\.page-wrapper\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(css), 'linear layout allows the main column to shrink without page overflow');
	const deleteImageRule = css.match(/\.delete-image-btn\s*\{[^}]*\}/)?.[0] || '';
	assert(['top', 'right'].every(side => remOf(cssDeclaration(css, '.delete-image-btn', side)) > 0), 'screenshot delete button is inset from the preview border');
	assert(!/top:\s*-/.test(deleteImageRule) && !/right:\s*-/.test(deleteImageRule), 'screenshot delete button no longer hangs outside the preview container');
	assert(/border:\s*2px solid var\(--bg\)/.test(deleteImageRule), 'screenshot delete button border is theme-aware instead of hard-coded white');
	assert(/scrollbar-color:\s*var\(--scrollbar-thumb\)\s*var\(--scrollbar-track\)/.test(css), 'scrollbars use theme-aware colours');
	assert(/::-webkit-scrollbar-thumb\s*\{[\s\S]*background:\s*var\(--scrollbar-thumb\)/.test(css), 'WebKit scrollbars use the same theme-aware thumb colour');

	// Dialogs nest: the pack editor raises a notice when a loaded file is not
	// a pack. Closing the notice hands the trap, Escape and the opener back to
	// the editor underneath, at every depth.
	openSettingsPage(document, 'organisation');
	const packEditorButton = document.getElementById('pack-editor-btn');
	packEditorButton.focus();
	click(packEditorButton);
	await tick();
	const packOverlay = document.querySelector('.pack-editor-overlay');
	assert(!!packOverlay && packOverlay.getAttribute('aria-modal') === 'true', 'the question pack editor opens as a modal dialog');
	assert(document.body.classList.contains('modal-open'), 'opening the pack editor locks the background page');
	const loadPackButton = packOverlay.querySelector('.pe-load');
	loadPackButton.focus();
	const packLoadInput = packOverlay.querySelector('.pe-load-input');
	Object.defineProperty(packLoadInput, 'files', { configurable: true,
		value: [new window.File(['not json'], 'pack.json', { type: 'application/json' })] });
	packLoadInput.dispatchEvent(new window.Event('change', { bubbles: true }));
	await waitFor(() => !!document.querySelector('.app-notice-overlay'));
	assert(!!document.querySelector('.app-notice-overlay'), 'loading a file that is not a pack raises a notice over the editor');
	assert(document.activeElement?.dataset?.act === 'close', 'the nested notice takes focus from the editor beneath it');
	assert(document.body.classList.contains('modal-open'), 'the page stays locked while two dialogs are open');
	const nestedModals = watchAppModals(window);
	const noticeClosed = await waitFor(() => !document.querySelector('.app-notice-overlay'));
	nestedModals.stop();
	assert(noticeClosed, 'the nested notice can be dismissed');
	assert(document.activeElement === loadPackButton, 'closing the nested notice returns focus to the control that raised it');
	assert(document.body.classList.contains('modal-open'), 'the page stays locked while the editor beneath the notice is still open');
	const packStops = focusableIn(packOverlay);
	packStops[packStops.length - 1].focus();
	key('Tab');
	assert(document.activeElement === packStops[0], 'Tab from the last editor control stays trapped in the editor after the notice closes');
	key('Tab', { shiftKey: true });
	assert(document.activeElement === packStops[packStops.length - 1], 'Shift+Tab stays trapped in the editor after the notice closes');
	key('Escape');
	assert(!document.querySelector('.pack-editor-overlay'), 'Escape still closes the editor after a nested notice has come and gone');
	assert(document.body.classList.contains('modal-open'), 'closing the editor leaves the page locked while Settings › Team is open beneath it');
	assert(document.activeElement === packEditorButton, 'closing the editor returns focus to the control that opened it');
	click(document.querySelector('.settings-close'));
	await tick();
	assert(!document.body.classList.contains('modal-open'), 'closing the last dialog unlocks the background page');

	// Deleting a logged finding and removing an attached screenshot both
	// rebuild the markup around the control being pressed, so each one is
	// exercised on an audit that already holds findings with screenshots.
	const removalPngA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
	const removalPngB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lQn2WQAAAABJRU5ErkJggg==';
	const removalDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const removalWindow = removalDom.window;
	const removalDocument = removalWindow.document;
	removalWindow.scrollIntoView = () => {};
	if (removalWindow.HTMLElement) removalWindow.HTMLElement.prototype.scrollIntoView = () => {};
	removalWindow.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	removalWindow.localStorage.setItem('a11yAuditData', JSON.stringify({
		projectDetails: {
			browsers: ['Chrome'],
			browserVersions: { Chrome: '125' },
			contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '', methods: ['email'] }],
			automatedTools: ['WAVE'],
		},
		samplePages: [],
		checklist: {},
		findings: [
			{ id: 90001, section: 'p1-automated', wcagText: '1.1.1 Non-text Content', tool: 'WAVE', description: 'A decorative image carries alt text that repeats the caption beside it.', images: [removalPngA, removalPngB] },
			{ id: 90002, section: 'p1-automated', wcagText: '1.4.3 Contrast (Minimum)', tool: 'WAVE', description: 'Body text on the panel ground falls below the contrast minimum.', images: [removalPngA] },
		],
		elementInventory: {},
		followUpItems: [],
	}));
	removalWindow.eval(workbenchCopy);
	removalWindow.eval(questionBank);
	removalWindow.eval(workbenchProfile);
	removalWindow.eval(reportProse);
	removalWindow.eval(workbenchUtils);
	removalWindow.eval(workbenchQuestionPack);
	removalWindow.eval(workbenchPackEditor);
	removalWindow.eval(workbenchEvidence);
	removalWindow.eval(script);
	removalDocument.dispatchEvent(new removalWindow.Event('DOMContentLoaded'));
	const removalTick = () => new Promise(resolve => removalWindow.setTimeout(resolve, 0));
	const removalClick = el => el.dispatchEvent(new removalWindow.Event('click', { bubbles: true }));
	const removalAnnounced = regionId => (removalDocument.getElementById(regionId)?.textContent || '').trim();
	const findingItems = () => Array.from(removalDocument.querySelectorAll('#finding-list-p1-automated .finding-item'));
	assert(findingItems().length === 2, 'the seeded audit lists two automated findings');

	const editButton = findingItems()[0].querySelector('.edit-finding-btn');
	editButton.focus();
	removalClick(editButton);
	await removalTick();
	const findingOverlay = removalDocument.getElementById('finding-modal-overlay');
	const imageRemoveButtons = () => Array.from(removalDocument.querySelectorAll('.remove-finding-image-btn'));
	assert(imageRemoveButtons().length === 2, 'editing a finding shows a remove control for each attached screenshot');
	imageRemoveButtons()[0].focus();
	removalClick(imageRemoveButtons()[0]);
	await removalTick();
	assert(removalDocument.activeElement !== removalDocument.body && findingOverlay.contains(removalDocument.activeElement),
		'removing a screenshot leaves focus inside the finding dialog');
	assert(removalAnnounced('finding-image-status') === removalWindow.WorkbenchCopy.announcements.screenshotRemoved(1),
		'removing a screenshot announces the removal and what is left');
	const removeAllScreenshots = removalDocument.getElementById('remove-finding-img');
	removeAllScreenshots.focus();
	removalClick(removeAllScreenshots);
	await removalTick();
	assert(removalDocument.activeElement !== removalDocument.body
		&& findingOverlay.contains(removalDocument.activeElement)
		&& !removalDocument.activeElement.classList.contains('is-hidden'),
		'removing the last screenshot leaves focus on a control that is still on screen');
	assert(removalAnnounced('finding-image-status') === removalWindow.WorkbenchCopy.announcements.screenshotsCleared,
		'removing every screenshot at once is announced');
	removalDocument.dispatchEvent(new removalWindow.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	await removalTick();

	const discardScreenshots = removalDocument.querySelector('.app-confirm-overlay [data-act="confirm"]');
	assert(!!discardScreenshots, 'removing screenshots alone asks before discarding the edit');
	discardScreenshots?.click();
	await removalTick();

	const deleteButtons = () => Array.from(removalDocument.querySelectorAll('#finding-list-p1-automated .delete-finding-btn'));
	deleteButtons()[0].focus();
	removalClick(deleteButtons()[0]);
	await removalTick();
	assert(removalDocument.activeElement !== removalDocument.body, 'deleting a finding keeps focus on a control, not the document body');
	assert(removalAnnounced('app-announcer') === removalWindow.WorkbenchCopy.announcements.findingRemoved(1),
		'deleting a finding announces the removal and how many findings are left');
	assert(findingItems().length === 1, 'deleting a finding removes its row from the list');
	deleteButtons()[0].focus();
	removalClick(deleteButtons()[0]);
	await removalTick();
	assert(removalDocument.activeElement !== removalDocument.body, 'deleting the last finding keeps focus on a control, not the document body');
	assert(removalAnnounced('app-announcer') === removalWindow.WorkbenchCopy.announcements.findingRemoved(0), 'deleting the last finding is announced too');

	console.log(failures ? `\nFAILED (${failures})` : '\nAll UI accessibility checks passed');
	process.exit(failures ? 1 : 0);
})();
