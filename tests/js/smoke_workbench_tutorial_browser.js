// Focused browser smoke for the Workbench tutorial, driven through the real
// DOM in Chromium. jsdom cannot serve it: the tutorial reloads the page to
// swap the practice audit in and out, and the highlight, the focus moves and
// the storage the reload reads are exactly what has to be proved.
//
// Proves: a first visit offers the tutorial on the real audit, Skip tutorial
// leaves it with a line saying where to reopen it, and neither a skipped
// tutorial nor a stored audit opens it again; every step of every chapter renders and outlines the control it names; each
// step moves focus into that control, described by the step, or, where there
// is nothing to reach, onto the card's primary action, never onto the step
// heading, and a Next selected with the mouse still leaves a focus ring where
// focus lands; a Tools menu entry stands in with the Tools button while the
// menu is closed, and a More formats entry with the More formats summary while
// that list is closed; Tab and Shift+Tab move between the control and the card;
// the card sits clear of the control it names, and docks at the foot when
// the control is out of sight or the viewport is narrow; All
// chapters lists the chapters and jumps between them; a step whose control is
// out of sight is passed over, so no step points at a hidden control: the
// jump-back steps show once a failed check is waiting and a jump has been
// made, and are passed over when nothing is; at a phone width the docked card
// never covers the control a step names; a practice audit lives
// in memory and reaches no stored key; leaving restores the stored audit
// untouched and says where focus is; and finishing offers the tutorial again
// as a replay.
//
// Run: node tests/js/smoke_workbench_tutorial_browser.js
'use strict';

const path = require('path');
const { evaluate, fileUrl, storedAuditScript, findBrowsers, launchBrowser, markDocument, navigateSeeded, setViewport, waitForNewDocument, waitForReady } = require('./helpers/chromium.js');

const ROOT = path.join(__dirname, '..', '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));
const WorkbenchTutorial = require(path.join(ROOT, 'app', 'workbench-tutorial.js'));
const COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).tutorial;
const { openSettingsPageScript } = require('./helpers/settings-pages');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}

// The stored audit carries its identity, as every audit the Workbench has
// saved does. One stored without an id is given one as it loads and written
// back, which is a write the tutorial does not make.
const SEEDED_AUDIT = {
	auditId: '3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b',
	revision: 1,
	updatedAt: '2026-01-01T00:00:00.000Z',
	projectDetails: { 'project-title': 'Stored audit', browsers: [], browserVersions: {}, contacts: [], automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

// The practice audit has no team, so the walk passes over team steps and
// shows a step's own words for one person where it has them.
const STEPS = WorkbenchTutorial.CHAPTERS.flatMap(chapter => chapter.steps.filter(step => !step.teamOnly).map(step => ({
	chapter: chapter.id,
	id: step.id,
	heading: step.heading,
	instruction: step.instructionSolo || step.instruction,
	tucked: !!step.tucked,
	welcome: !!step.welcome,
	selector: step.target ? step.target.selector : '',
	action: !!step.action,
	section: step.action ? step.action.section || '' : '',
	via: step.via ? step.via.selector : '',
})));
// The label each step's open-section action carries, keyed by step id.
const ACTION_LABELS = Object.fromEntries(WorkbenchTutorial.CHAPTERS.flatMap(chapter => chapter.steps)
	.filter(step => step.action).map(step => [step.id, step.action.label]));

const READY = `document.readyState === 'complete' && !!document.getElementById('project-title')`;
// The panel is built once the page has booted and the tutorial has decided
// whether to open, so its presence is the sign that decision was taken.
const PANEL_BUILT = `${READY} && !!document.getElementById('workbench-tutorial-panel')`;
const PANEL_SHOWN = `${PANEL_BUILT} && !document.getElementById('workbench-tutorial-panel').hidden`;
const START_AVAILABLE = `!!document.querySelector('.settings-page [data-tutorial-act="start"]')`;

function reloadSeeded(cdp, seed) {
	return navigateSeeded(cdp, APP_URL, `(() => { ${seed} })();`, READY);
}

function overlaps(a, b) {
	if (!a || !b) return false;
	return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

// A real mouse click exercises the browser's focus ring behaviour.
// The final click reloads the page, so mark the old document first.
async function clickNext(cdp, { progress, last }) {
	if (last) await markDocument(cdp);
	const point = JSON.parse(await evaluate(cdp, `(() => {
		const rect = document.getElementById('workbench-tutorial-next').getBoundingClientRect();
		return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
	})()`));
	for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
		await cdp.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
	}
	if (!last) {
		await waitForReady(cdp, `${PANEL_SHOWN}
			&& !!document.getElementById('workbench-tutorial-progress')?.textContent
			&& document.getElementById('workbench-tutorial-progress').textContent !== ${JSON.stringify(progress)}`,
			15000, `the tutorial step after ${progress}`);
	}
}

// What an auditor does on a step before selecting Next, where a later step
// leans on it: a sample page to record a method for, a failed check with its
// report detail open, and a jump to return from.
const STEP_ACTS = {
	'sample-pages': `(() => {
		const form = document.querySelector('#fs-details .sp-add');
		form.querySelector('.sp-add-name').value = 'Practice page';
		form.querySelector('.sp-add-url').value = 'https://practice.test/';
		form.querySelector('.sp-add-btn').click();
		return 1;
	})()`,
	'page-method': `(() => { document.querySelector('#fs-details .method-record').open = true; return 1; })()`,
	'fail-check': `(() => {
		const no = document.querySelector('#fs-phase2 .checklist-options input[type="radio"][value="no"]');
		no.click();
		return 1;
	})()`,
	'show-detail': `(() => {
		const button = document.querySelector('#fs-phase2 .add-details-btn');
		if (button.getAttribute('aria-expanded') !== 'true') button.click();
		return 1;
	})()`,
};

const STEP_READY = {
	'sample-pages': `[...document.querySelectorAll('#fs-details .sample-pages-list .sp-name')].some(name => name.textContent === 'Practice page')`,
	'page-method': `!!document.querySelector('#fs-details .method-record[open] .method-page-list .method-page')`,
	'fail-check': `document.querySelector('#fs-phase2 .checklist-options input[value="no"]')?.checked
		&& document.querySelector('#fs-phase2 .add-details-btn')?.hidden === false`,
	'show-detail': `document.querySelector('#fs-phase2 .add-details-btn')?.getAttribute('aria-expanded') === 'true'
		&& !!document.querySelector('#fs-phase2 .details-box')?.getClientRects().length`,
};

function waitForFocus(cdp, id) {
	return waitForReady(cdp, `document.activeElement?.id === ${JSON.stringify(id)}`, 15000, `focus on ${id}`);
}

async function pressTab(cdp, destination, { shift = false } = {}) {
	const base = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: shift ? 8 : 0 };
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
	await waitForFocus(cdp, destination);
}

function panelState(cdp) {
	return evaluate(cdp, `(() => {
		const panel = document.getElementById('workbench-tutorial-panel');
		const outlinedNodes = Array.from(document.querySelectorAll('.is-tutorial-target'));
		const outlined = outlinedNodes.map(node => node.id || node.className);
		const box = node => {
			const rect = node.getBoundingClientRect();
			return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
		};
		const viewport = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
		const card = panel && !panel.hidden ? box(panel) : null;
		let target = null;
		if (outlinedNodes.length) {
			target = box(outlinedNodes[0]);
			target.shown = outlinedNodes[0].getClientRects().length > 0;
			target.pinned = false;
			for (let node = outlinedNodes[0]; node && node.nodeType === 1; node = node.parentElement) {
				if (/^(sticky|fixed)$/.test(getComputedStyle(node).position)) target.pinned = true;
			}
			target.onScreen = target.shown && target.bottom > 0 && target.top < viewport.height;
			// A control taller than the room either side of it leaves the card
			// nowhere clear to go.
			target.fillsView = !!card && target.top - card.height - 12 < 16 && target.bottom + 12 + card.height > viewport.height - 16;
		}
		const field = document.getElementById('project-title');
		const describedBy = field ? field.getAttribute('aria-describedby') || '' : '';
		const shown = node => node.getClientRects().length > 0;
		const active = document.activeElement;
		const tabbable = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
		const reachable = outlinedNodes.length
			? [outlinedNodes[0], ...outlinedNodes[0].querySelectorAll(tabbable)].filter(node => node.matches(tabbable) && node.tabIndex >= 0 && shown(node))
			: [];
		const headingNode = document.getElementById('workbench-tutorial-heading');
		const primaryNode = document.getElementById('workbench-tutorial-next');
		return JSON.stringify({
			placement: panel ? panel.dataset.placement : '',
			card,
			target,
			viewport,
			describedBy,
			describedByResolves: Object.fromEntries(describedBy.split(/\\s+/).filter(Boolean).map(id => [id, !!document.getElementById(id)])),
			skip: !!document.getElementById('workbench-tutorial-skip')
				|| Array.from(document.querySelectorAll('button')).some(button => /Skip this chapter/.test(button.textContent)),
			goTo: !!document.getElementById('workbench-tutorial-goto')
				|| (!!panel && Array.from(panel.querySelectorAll('button')).some(button => /^Go to /.test(button.textContent))),
			reachable: reachable.length,
			focusInOutlined: !!active && outlinedNodes.length > 0 && outlinedNodes[0].contains(active),
			focusVisible: !!active && active !== document.body && active.matches(':focus-visible'),
			focusOnToolsButton: !!active && active.matches('#tools-btn'),
			focusOnCardText: !!active && !!panel && panel.contains(active) && !active.matches('button, summary, a[href]'),
			focusedDescribedBy: active ? active.getAttribute('aria-describedby') || '' : '',
			primaryDescribedBy: primaryNode ? primaryNode.getAttribute('aria-describedby') || '' : '',
			headingTabbable: !!headingNode && headingNode.hasAttribute('tabindex'),
			outlinedFocusShadow: !!active && outlinedNodes[0] === active ? getComputedStyle(active).boxShadow : '',
			present: !!panel,
			hidden: !panel || panel.hidden,
			label: panel ? panel.getAttribute('aria-label') : '',
			progress: document.getElementById('workbench-tutorial-progress')?.textContent || '',
			heading: document.getElementById('workbench-tutorial-heading')?.textContent || '',
			instruction: document.getElementById('workbench-tutorial-instruction')?.textContent || '',
			primary: document.getElementById('workbench-tutorial-next')?.textContent || '',
			exit: document.getElementById('workbench-tutorial-exit')?.textContent || '',
			roof: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0,
			atStart: window.scrollY <= 1,
			atEnd: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
			focused: document.activeElement ? document.activeElement.id : '',
			announced: document.getElementById('app-announcer')?.textContent || '',
			outlined,
			blocks: panel ? Array.from(panel.querySelectorAll('p, h2')).filter(shown).length : 0,
		});
	})()`).then(JSON.parse);
}

(async () => {
	console.log('Workbench tutorial, driven in a browser');
	if (!findBrowsers().length) {
		console.error('FAIL: no test Chromium or Chrome for Testing build found (environmental, not a product regression)');
		process.exit(1);
	}
	const { cdp, close, automationScript } = await launchBrowser({ url: 'about:blank', profilePrefix: 'fettle-tutorial-' });
	try {
		await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: automationScript });
		// Reduced motion makes each step's scroll land at once, so where a
		// control ends up can be read as soon as the step arrives.
		await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
		// The rolling backup is written from a slow interval timer, which no
		// smoke can afford to wait out. Every page this smoke loads keeps the
		// callbacks of its slow timers, so a check can run them on demand and
		// exercise the write path itself rather than the clock.
		await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
			const nativeSetInterval = window.setInterval;
			window.__slowIntervalCallbacks = [];
			window.setInterval = function (callback, delay, ...rest) {
				if (typeof callback === 'function' && Number(delay) >= 10000) window.__slowIntervalCallbacks.push(callback);
				return nativeSetInterval.call(this, callback, delay, ...rest);
			};
		})();` });
		await setViewport(cdp, { cssWidth: 1280, cssHeight: 900 });

		// ---- The first visit ----
		await cdp.send('Page.navigate', { url: APP_URL });
		await waitForReady(cdp, PANEL_BUILT);
		check('a first visit offers the tutorial on the real audit', await evaluate(cdp, `(() => {
			const strip = document.querySelector('#first-visit');
			return !strip.hidden && document.getElementById('workbench-tutorial-panel').hidden;
		})()`));
		check('Start an audit focuses the project title', await evaluate(cdp, `(() => {
			document.querySelector('.first-visit-start').click();
			return document.activeElement.id === 'project-title';
		})()`));
		await markDocument(cdp);
		await evaluate(cdp, `document.querySelector('#first-visit [data-tutorial-act="start"]').click(); 1`);
		await waitForNewDocument(cdp, PANEL_SHOWN);
		const firstVisit = await panelState(cdp);
		check('the tutorial opens at its first step after activation',
			!firstVisit.hidden && firstVisit.heading === STEPS[0].heading, JSON.stringify({ hidden: firstVisit.hidden, heading: firstVisit.heading }));
		check('the first tutorial step lands focus on its described action',
			firstVisit.focused === 'workbench-tutorial-next' && firstVisit.primaryDescribedBy.includes('workbench-tutorial-heading'), firstVisit.focused);
		check('the first step offers Skip tutorial', firstVisit.exit === COPY.panel.skipTutorial, firstVisit.exit);
		await markDocument(cdp);
		await evaluate(cdp, `document.getElementById('workbench-tutorial-exit').click(); 1`);
		await waitForNewDocument(cdp, PANEL_BUILT);
		const skipped = await evaluate(cdp, `JSON.stringify({
			state: localStorage.getItem('a11yTutorialState'),
			invite: localStorage.getItem('a11yTutorialInvite'),
			focused: document.activeElement ? document.activeElement.id : '',
			banner: document.getElementById('session-message-region')?.textContent || '',
			reopen: !!Array.from(document.querySelectorAll('#session-message-region button')).find(button => button.textContent === ${JSON.stringify(COPY.reopenAction)}),
			panelHidden: document.getElementById('workbench-tutorial-panel').hidden,
		})`).then(JSON.parse);
		check('Skip tutorial leaves it', skipped.state === null && skipped.panelHidden, JSON.stringify(skipped));
		check('Skip tutorial lands focus on the project title', skipped.focused === 'project-title', skipped.focused);
		check('Skip tutorial shows a line saying where to reopen it, with the way there beside it',
			skipped.banner.includes(COPY.exited) && skipped.reopen, skipped.banner);
		check('a skipped tutorial is remembered', skipped.invite === 'dismissed', String(skipped.invite));
		await evaluate(cdp, `Array.from(document.querySelectorAll('#session-message-region button')).find(button => button.textContent === ${JSON.stringify(COPY.reopenAction)}).click(); 1`);
		await waitForReady(cdp, START_AVAILABLE);
		check('the line\'s action opens the Settings page that starts the tutorial',
			await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]')?.textContent || ''`) === COPY.settingsAction);
		await markDocument(cdp);
		await cdp.send('Page.navigate', { url: APP_URL });
		await waitForNewDocument(cdp, PANEL_BUILT);
		const closedScript = `JSON.stringify({
			state: localStorage.getItem('a11yTutorialState'),
			invite: localStorage.getItem('a11yTutorialInvite'),
			panelHidden: document.getElementById('workbench-tutorial-panel').hidden,
		})`;
		const notReopened = await evaluate(cdp, closedScript).then(JSON.parse);
		check('a skipped tutorial does not open again on the next visit',
			notReopened.state === null && notReopened.panelHidden, JSON.stringify(notReopened));

		// The walk below leaves each step with Next, so moving on by itself is off.
		await reloadSeeded(cdp, `localStorage.setItem('a11yTutorialMoveOn', 'off'); localStorage.removeItem('a11yTutorialInvite'); localStorage.removeItem('a11yAuditStore'); localStorage.setItem('a11yAuditData', ${JSON.stringify(JSON.stringify(SEEDED_AUDIT))});`);
		await waitForReady(cdp, PANEL_BUILT);
		const withAudit = await evaluate(cdp, closedScript).then(JSON.parse);
		check('a Workbench with an audit stored does not open the tutorial',
			withAudit.state === null && withAudit.panelHidden, JSON.stringify(withAudit));

		// ---- Starting from Settings › Help ----
		await evaluate(cdp, openSettingsPageScript('help'));
		await waitForReady(cdp, START_AVAILABLE);
		const settingsAction = await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]')?.textContent || ''`);
		check('Settings › Help offers the tutorial', settingsAction === COPY.settingsAction, settingsAction);
		await markDocument(cdp);
		await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]').click(); 1`);
		await waitForNewDocument(cdp, PANEL_SHOWN);

		const welcome = await panelState(cdp);
		check('the tutorial opens on the welcome, in the middle of the page, naming no control',
			!welcome.hidden && welcome.heading === STEPS[0].heading && welcome.placement === 'centre' && welcome.outlined.length === 0
			&& Math.abs((welcome.card.top + welcome.card.bottom - welcome.viewport.height) / 2) <= 2,
			JSON.stringify(welcome));
		await clickNext(cdp, { progress: welcome.progress, last: false });
		const opened = await panelState(cdp);
		check('starting from the welcome opens the first step that names a control',
			opened.heading === STEPS[1].heading
			&& opened.progress === COPY.panel.progress(1, WorkbenchTutorial.CHAPTERS.length, WorkbenchTutorial.CHAPTERS[0].title, 2, WorkbenchTutorial.CHAPTERS[0].steps.length),
			JSON.stringify(opened));
		check('the step panel is a named region', opened.label === COPY.panel.label, opened.label);
		check('the step panel is one compact block: progress, step and instruction',
			opened.blocks <= 3, `${opened.blocks} lines`);
		check('the typing step puts focus in the field it names', opened.focused === 'project-title', opened.focused);
		check('the field is described by the step heading',
			opened.describedBy.includes('workbench-tutorial-heading'),
			opened.describedBy);
		check('every id the field is described by resolves',
			opened.describedBy.split(/\s+/).every(id => !id || !!opened.describedByResolves[id]), opened.describedBy);
		check('a step read through its field is not announced a second time',
			!opened.announced.includes(STEPS[1].heading), opened.announced);
		check('the step panel offers no Skip this chapter button', !opened.skip);
		check('a step whose heading says it all keeps its instruction in a closed disclosure',
			await evaluate(cdp, `(() => { const detail = document.getElementById('workbench-tutorial-detail'); return !detail.hidden && !detail.open && detail.contains(document.getElementById('workbench-tutorial-instruction')); })()`));
		check('a text field takes no dashed outline',
			await evaluate(cdp, `getComputedStyle(document.getElementById('project-title')).outlineStyle !== 'dashed'`));
		check('the card offers no Go to button', !opened.goTo);
		check('the step heading is not a focus destination', !opened.headingTabbable);
		check('the card does not cover the field it names', !overlaps(opened.card, opened.target),
			JSON.stringify({ card: opened.card, target: opened.target }));
		check('the card is anchored beside the field', opened.placement === 'anchored', opened.placement);

		// ---- The field and the card are adjacent for the keyboard ----
		await pressTab(cdp, 'workbench-tutorial-next');
		check('Tab from the field reaches the card\'s first control',
			await evaluate(cdp, 'document.activeElement?.id || ""') === 'workbench-tutorial-next');
		await pressTab(cdp, 'project-title', { shift: true });
		check('Shift+Tab from the card returns to the field',
			await evaluate(cdp, 'document.activeElement?.id || ""') === 'project-title');
		await evaluate(cdp, `document.getElementById('workbench-tutorial-next').focus(); 1`);
		await waitForFocus(cdp, 'workbench-tutorial-next');
		await pressTab(cdp, 'workbench-tutorial-exit');
		const onward = await evaluate(cdp, 'document.activeElement?.id || ""');
		check('Tab inside the card is left to the browser', onward === 'workbench-tutorial-exit', onward);
		await evaluate(cdp, `document.getElementById('project-title').focus(); 1`);
		await waitForFocus(cdp, 'project-title');

		// ---- A narrow viewport docks the card at its foot ----
		await setViewport(cdp, { cssWidth: 480, cssHeight: 800 });
		await waitForReady(cdp, `document.getElementById('workbench-tutorial-panel')?.dataset.placement === 'full'`);
		const narrow = await panelState(cdp);
		check('a narrow viewport docks the card full width at the foot',
			narrow.placement === 'full' && narrow.card.left === 0 && Math.abs(narrow.card.bottom - narrow.viewport.height) <= 1,
			JSON.stringify({ placement: narrow.placement, card: narrow.card, viewport: narrow.viewport }));
		await setViewport(cdp, { cssWidth: 1280, cssHeight: 900 });

		// ---- All chapters ----
		const listed = await evaluate(cdp, `(() => {
			const chapters = document.getElementById('workbench-tutorial-chapters');
			const items = Array.from(chapters.querySelectorAll('li'));
			return JSON.stringify({
				summary: chapters.querySelector('summary').textContent,
				open: chapters.open,
				count: items.length,
				current: Array.from(chapters.querySelectorAll('[aria-current="step"]')).map(node => node.textContent),
				currentIsButton: !!chapters.querySelector('button[aria-current]'),
				buttons: Array.from(chapters.querySelectorAll('button')).map(node => node.textContent),
			});
		})()`).then(JSON.parse);
		check('All chapters sits behind a closed disclosure', listed.summary === COPY.panel.chapters && listed.open === false, JSON.stringify(listed));
		check('All chapters lists the six chapters', listed.count === 6 && listed.count === WorkbenchTutorial.CHAPTERS.length, `${listed.count}`);
		check('the current chapter is marked and not offered',
			listed.current.length === 1 && listed.current[0] === WorkbenchTutorial.CHAPTERS[0].title && !listed.currentIsButton
			&& !listed.buttons.includes(WorkbenchTutorial.CHAPTERS[0].title), JSON.stringify(listed));
		await evaluate(cdp, `(() => {
			const chapters = document.getElementById('workbench-tutorial-chapters');
			chapters.open = true;
			chapters.querySelector('button[data-tutorial-chapter="finding"]').click();
			return 1;
		})()`);
		const chapterThree = WorkbenchTutorial.CHAPTERS[2];
		await waitForReady(cdp, `document.getElementById('workbench-tutorial-heading')?.textContent === ${JSON.stringify(chapterThree.steps[0].heading)}`,
			15000, 'the first step in the finding chapter');
		const jumped = await panelState(cdp);
		check('choosing a chapter lands on its first step',
			jumped.heading === chapterThree.steps[0].heading
			&& jumped.progress === COPY.panel.progress(3, WorkbenchTutorial.CHAPTERS.length, chapterThree.title, 1, chapterThree.steps.length),
			JSON.stringify({ heading: jumped.heading, progress: jumped.progress }));
		check('choosing a chapter closes the list', !(await evaluate(cdp, `document.getElementById('workbench-tutorial-chapters').open`)));
		check('the chapter chosen is the one marked current',
			await evaluate(cdp, `document.querySelector('#workbench-tutorial-chapters [aria-current="step"]')?.textContent || ''`) === chapterThree.title);
		check('choosing a chapter moves focus into its first step\'s control or onto the primary action, not the heading',
			jumped.focused !== 'workbench-tutorial-heading' && !jumped.focusOnCardText
			&& (jumped.focusInOutlined || jumped.focused === 'workbench-tutorial-next'), jumped.focused);
		check('the practice position records the jump',
			await evaluate(cdp, `JSON.parse(localStorage.getItem('a11yTutorialState')).chapter`) === 'finding');
		await evaluate(cdp, `(() => {
			const chapters = document.getElementById('workbench-tutorial-chapters');
			chapters.open = true;
			chapters.querySelector('button[data-tutorial-chapter="setup"]').click();
			return 1;
		})()`);
		await waitForReady(cdp, `document.getElementById('workbench-tutorial-heading')?.textContent === ${JSON.stringify(STEPS[0].heading)}`,
			15000, 'the first step in the setup chapter');
		check('the first chapter can be chosen again', (await panelState(cdp)).heading === STEPS[0].heading);

		// ---- The practice audit reaches no stored key ----
		await evaluate(cdp, `(() => {
			const field = document.getElementById('project-title');
			field.value = 'Practice audit';
			field.dispatchEvent(new Event('input', { bubbles: true }));
			return 1;
		})()`);
		// Give the delayed autosave time to expose an unwanted practice write.
		await new Promise(resolve => setTimeout(resolve, 800));
		const slowTimersRun = await evaluate(cdp, `(() => {
			const callbacks = window.__slowIntervalCallbacks || [];
			callbacks.forEach(callback => callback());
			return callbacks.length;
		})()`);
		check('the page\'s slow timers, the rolling backup among them, run on demand', slowTimersRun >= 1, String(slowTimersRun));
		const stored = await evaluate(cdp, `(async () => JSON.stringify({
			audit: await ${storedAuditScript()},
			backup: await ${storedAuditScript('a11yAuditData_backup')},
			practice: localStorage.getItem('a11yTutorialAudit'),
		}))()`).then(JSON.parse);
		check('the stored audit is not written while the tutorial runs',
			stored.audit === JSON.stringify(SEEDED_AUDIT), String(stored.audit).slice(0, 160));
		check('the stored audit\'s backup is not written either', stored.backup === '');
		check('the practice audit is written to no key at all', stored.practice === null,
			String(stored.practice).slice(0, 120));
		check('the practice audit is the one on screen',
			await evaluate(cdp, `document.getElementById('project-title').value`) === 'Practice audit');

		// ---- Every step of every chapter ----
		// The Word statement button is drawn only where the page loaded the
		// Word engine; where it did not, the walk passes over its step, which
		// tests/js/smoke_workbench_tutorial_statement_browser.js proves.
		const wordEngine = await evaluate(cdp, `typeof WorkbenchGenerate !== 'undefined' && WorkbenchGenerate.isAvailable(window)`);
		for (let index = 0; index < STEPS.length; index += 1) {
			const step = STEPS[index];
			if (step.id === 'statement-word' && !wordEngine) continue;
			const state = await panelState(cdp);
			check(`${step.chapter}/${step.id} renders its own step`,
				state.heading === step.heading && state.instruction === step.instruction,
				JSON.stringify({ heading: state.heading, instruction: state.instruction }));
			check(`${step.chapter}/${step.id} never leaves focus on the step heading or other card text`,
				state.focused !== 'workbench-tutorial-heading' && !state.focusOnCardText, state.focused);
			check(`${step.chapter}/${step.id} offers no Go to button`, !state.goTo);
			// An action opens its section, so a step whose section is already
			// open offers Next and points at its control like any other step.
			const acting = step.action && await evaluate(cdp, `(() => {
				const content = document.querySelector(${JSON.stringify(`${step.section} > .fieldset-content`)});
				return !content || content.classList.contains('is-collapsed');
			})()`);
			const namedShown = !!step.selector && await evaluate(cdp, `(() => {
				const node = document.querySelector(${JSON.stringify(step.selector)});
				return !!node && node.getClientRects().length > 0;
			})()`);
			if (acting) {
				check(`${step.chapter}/${step.id} moves focus to the action that does the work`, state.focused === 'workbench-tutorial-next', state.focused);
			} else if (step.via === '#tools-btn' &&!namedShown) {
				check(`${step.chapter}/${step.id} moves focus to the Tools button while the menu is closed`, state.focusOnToolsButton, state.focused);
			}
			if (!acting && state.reachable > 0) {
				check(`${step.chapter}/${step.id} moves focus into the control it names`, state.focusInOutlined, state.focused);
				check(`${step.chapter}/${step.id} describes the focused control by the step`,
					/workbench-tutorial-heading/.test(state.focusedDescribedBy) && /workbench-tutorial-instruction/.test(state.focusedDescribedBy) === !step.tucked, state.focusedDescribedBy);
				check(`${step.chapter}/${step.id} is not also announced`, !state.announced.includes(step.heading), state.announced);
			} else {
				check(`${step.chapter}/${step.id} moves focus to the primary action where there is no control to reach`,
					state.focused === 'workbench-tutorial-next', state.focused);
				check(`${step.chapter}/${step.id} describes the primary action by the progress and the step`,
					state.primaryDescribedBy === `${step.welcome ? '' : 'workbench-tutorial-progress '}workbench-tutorial-heading workbench-tutorial-instruction`, state.primaryDescribedBy);
			}
			if (index > 0) {
				// Focus that stays on the Next just clicked keeps the browser's
				// own pointer treatment; focus the step moves elsewhere must show.
				if (state.focused !== 'workbench-tutorial-next') {
					check(`${step.chapter}/${step.id} shows a focus ring where focus lands after Next is selected with the mouse`,
						state.focusVisible, state.focused);
				}
				// The ring is two stacked shadows, a 3px gap and a 3px ring, drawn around the
				// control or inside one that fills its frame; the outline's halo is one.
				if (state.outlinedFocusShadow) {
					const shadows = (state.outlinedFocusShadow.match(/\)\s+0px 0px 0px [\d.]+px/g) || []).map(shadow => shadow.match(/[\d.]+(?=px$)/)[0]);
					const insets = (state.outlinedFocusShadow.match(/\binset\b/g) || []).length;
					check(`${step.chapter}/${step.id} shows the focus ring rather than the halo on the focused outlined control`,
						shadows.join() === '3,6' && (insets === 0 || insets === 2), state.outlinedFocusShadow);
				}
				check(`${step.chapter}/${step.id} leaves no control described by an earlier step`,
					(await evaluate(cdp, `document.querySelectorAll('[aria-describedby~="workbench-tutorial-heading"]').length`)) <= 1);
			}
			if (step.id === 'sample-pages') {
				check('Next from the address step moves focus to the first field of the add-page form, not the heading',
					await evaluate(cdp, `(() => {
						const form = document.querySelector('#fs-details .sp-add');
						const first = form && form.querySelector('input');
						return !!first && document.activeElement === first;
					})()`), state.focused);
			}
			if (step.selector) {
				const present = await evaluate(cdp, `!!document.querySelector(${JSON.stringify(step.selector)})`);
				// Only the generator's steps may point at a control the browser
				// did not install, and the method step at a list drawn once its
				// record is opened; every other target must be on the page, or
				// the step outlines nothing and teaches nothing.
				// The statement's inserts are drawn only where Project details
				// or the organisation's wording offers something, and the
				// practice audit's empty profile offers nothing.
				const mayBeAbsent = /^\.generate-report-panel /.test(step.selector) || step.id === 'page-method' || step.id === 'statement-inserts';
				check(`${step.chapter}/${step.id} names a control the page carries`, present || mayBeAbsent, step.selector);
				check(`${step.chapter}/${step.id} outlines the control it names, or the control standing in for it`,
					present || step.via ? state.outlined.length === 1 : state.outlined.length === 0,
					`${present ? 'present' : 'absent'}: ${state.outlined.join(', ')}`);
				if (state.placement === 'anchored' && state.target && state.target.onScreen && !state.target.fillsView) {
					check(`${step.chapter}/${step.id} places the card clear of the control`, !overlaps(state.card, state.target),
						JSON.stringify({ card: state.card, target: state.target }));
				}
				if (!acting) {
					check(`${step.chapter}/${step.id} outlines a control in sight, never a hidden one`,
						!!state.target && state.target.shown, JSON.stringify(state.target));
					// A control is brought towards the middle of the room the
					// sticky header and a docked card leave, so it never sits
					// under the header or against the foot, except where the page
					// cannot scroll any further. A control in the sticky header is
					// already pinned in view.
					if (state.target && state.target.shown && !state.target.pinned) {
						const floor = state.placement === 'anchored' ? state.viewport.height : state.card.top;
						const room = floor - state.roof;
						const fits = state.target.height < room;
						check(`${step.chapter}/${step.id} keeps the control clear of the sticky header`,
							state.atStart || state.target.top >= state.roof - 1, JSON.stringify({ roof: state.roof, target: state.target }));
						if (fits) {
							check(`${step.chapter}/${step.id} keeps the control off the foot of the view`,
								state.atEnd || state.target.bottom <= floor - room * 0.1, JSON.stringify({ floor, room, target: state.target }));
						}
					}
				} else if (!state.target || !state.target.shown) {
					check(`${step.chapter}/${step.id} docks the card at the foot while the control is out of sight`,
						state.placement === 'bottom', state.placement);
				}
			} else {
				check(`${step.chapter}/${step.id} outlines nothing where it names nothing`, state.outlined.length === 0);
				check(`${step.chapter}/${step.id} stands the welcome in the middle and docks any other card at the foot`,
					state.placement === (step.welcome ? 'centre' : 'bottom'), state.placement);
			}
			if (step.id === 'other-formats') {
				// The More formats summary stands in while its list is closed,
				// and the named entry takes the outline once the list opens.
				const outlinedIs = selector => evaluate(cdp, `(() => { const outlined = document.querySelectorAll('.is-tutorial-target'); return outlined.length === 1 && outlined[0].matches(${JSON.stringify(selector)}); })()`);
				check('other-formats outlines More formats while its list is closed', await outlinedIs('.generate-report-more > summary'));
				await evaluate(cdp, `(() => { document.querySelector('.generate-report-more').open = true; return true; })()`);
				await waitForReady(cdp, `!!document.querySelector('#export-html-report-btn.is-tutorial-target')`);
				check('other-formats outlines its entry once More formats is open', await outlinedIs('#export-html-report-btn'));
				await evaluate(cdp, `(() => { document.querySelector('.generate-report-more').open = false; return true; })()`);
				await waitForReady(cdp, `!!document.querySelector('.generate-report-more > summary.is-tutorial-target')`);
				check('other-formats returns the outline to More formats once it closes', await outlinedIs('.generate-report-more > summary'));
			}
			if (STEP_ACTS[step.id]) {
				await evaluate(cdp, STEP_ACTS[step.id]);
				await waitForReady(cdp, STEP_READY[step.id], 15000, `the practice action on ${step.id}`);
			}
			const last = index === STEPS.length - 1;
			check(`${step.chapter}/${step.id} offers one primary action`,
				state.primary === (acting ? ACTION_LABELS[step.id] : last ? COPY.panel.finish : step.welcome ? COPY.panel.begin : COPY.panel.next),
				state.primary);
			if (step.id === 'summary-text') {
				check('Write the summary, with Final report already open, offers Next rather than Open Phase 7', !acting && state.primary === COPY.panel.next, state.primary);
			}
			await clickNext(cdp, { progress: state.progress, last });
		}

		// ---- Finishing restores the audit and names the next action ----
		await waitForNewDocument(cdp, PANEL_BUILT);
		const afterFinish = await evaluate(cdp, `(async () => JSON.stringify({
			audit: await ${storedAuditScript()},
			state: localStorage.getItem('a11yTutorialState'),
			practice: localStorage.getItem('a11yTutorialAudit'),
			invite: localStorage.getItem('a11yTutorialInvite'),
			exit: sessionStorage.getItem('a11yTutorialExit'),
			focused: document.activeElement ? document.activeElement.id : '',
			announced: document.getElementById('session-message-region')?.textContent || '',
			title: document.getElementById('project-title')?.value || '',
			panelHidden: document.getElementById('workbench-tutorial-panel')?.hidden,
		}))()`).then(JSON.parse);
		check('finishing restores the stored audit exactly', afterFinish.audit === JSON.stringify(SEEDED_AUDIT));
		check('finishing leaves no practice data behind',
			afterFinish.state === null && afterFinish.practice === null && afterFinish.exit === null);
		check('the restored audit is the one on screen', afterFinish.title === 'Stored audit', afterFinish.title);
		check('the panel is gone once the tutorial ends', afterFinish.panelHidden !== false);
		check('finishing lands focus on the project title', afterFinish.focused === 'project-title', afterFinish.focused);
		check('finishing says where the auditor is', afterFinish.announced.includes(COPY.finished), afterFinish.announced);
		check('a finished tutorial is remembered', afterFinish.invite === 'done');

		await evaluate(cdp, openSettingsPageScript('help'));
		await waitForReady(cdp, START_AVAILABLE);
		const replay = await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]')?.textContent || ''`);
		check('a finished tutorial is offered again as a replay', replay === COPY.settingsReplayAction, replay);

		// ---- Escape leaves, and the audit comes back ----
		await markDocument(cdp);
		await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]').click(); 1`);
		await waitForNewDocument(cdp, PANEL_SHOWN);
		check('the tutorial is running again', !(await panelState(cdp)).hidden);
		await markDocument(cdp);
		await evaluate(cdp, `(() => {
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			return 1;
		})()`);
		await waitForNewDocument(cdp, PANEL_BUILT);
		const afterEscape = await evaluate(cdp, `(async () => JSON.stringify({
			audit: await ${storedAuditScript()},
			state: localStorage.getItem('a11yTutorialState'),
			focused: document.activeElement ? document.activeElement.id : '',
			announced: document.getElementById('session-message-region')?.textContent || '',
			panelHidden: document.getElementById('workbench-tutorial-panel')?.hidden,
		}))()`).then(JSON.parse);
		check('Escape leaves the tutorial', afterEscape.state === null && afterEscape.panelHidden !== false);
		check('leaving restores the stored audit exactly', afterEscape.audit === JSON.stringify(SEEDED_AUDIT));
		check('leaving lands focus on the project title', afterEscape.focused === 'project-title', afterEscape.focused);
		check('leaving says where the auditor is', afterEscape.announced.includes(COPY.exited), afterEscape.announced);

		// ---- A phone width, with nothing failed and no jump made ----
		await setViewport(cdp, { cssWidth: 390, cssHeight: 800 });
		await evaluate(cdp, openSettingsPageScript('help'));
		await waitForReady(cdp, START_AVAILABLE);
		await markDocument(cdp);
		await evaluate(cdp, `document.querySelector('.settings-page [data-tutorial-act="start"]').click(); 1`);
		await waitForNewDocument(cdp, PANEL_SHOWN);
		const seen = [];
		for (let guard = 0; guard < STEPS.length + 2; guard += 1) {
			const state = await panelState(cdp);
			if (state.hidden) break;
			const step = STEPS.find(entry => entry.heading === state.heading) || { id: state.heading, chapter: '?' };
			seen.push(step.id);
			check(`at 390 px, ${step.chapter}/${step.id} docks the card across the foot`, state.placement === 'full', state.placement);
			if (state.target && state.target.shown) {
				const room = state.card.top - 12;
				const fits = state.target.height <= room;
				check(`at 390 px, ${step.chapter}/${step.id} keeps the control it names clear of the docked card`,
					fits ? state.target.bottom <= room + 1 && state.target.top >= 0 : state.target.top >= 0 && state.target.top < room,
					JSON.stringify({ card: state.card, target: state.target }));
			}
			const last = state.primary === COPY.panel.finish;
			await clickNext(cdp, { progress: state.progress, last });
			if (last) break;
		}
		check('every step is shown', seen.length === STEPS.length - (wordEngine ? 0 : 1), `${seen.length} of ${STEPS.length}`);
		await waitForNewDocument(cdp, PANEL_BUILT);
	} finally {
		close();
	}
	console.log(failures ? `\nFAILED (${failures})` : '\nAll Workbench tutorial browser checks passed');
	process.exit(failures ? 1 : 0);
})();
