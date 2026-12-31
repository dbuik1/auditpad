// Focused smoke for the ways out of the guided audit and back. A helper
// launched from a check, or the eyedropper on its manual check, opens inside
// the step under the answers, with focus on its heading and a Hide control
// that returns focus to the launch; the check stays answerable, a redraw
// keeps the tool open, and leaving the step or the session closes it. A
// helper launched from the keyboard brief or a stage review opens inside
// that step too, directly under the item whose launch was pressed, and only
// one tool is open in the walkthrough at a time. Find opens a tool the step
// offers in the step, and any other in the tool view, whose Back returns to
// the check with focus on its question, or to a brief or review with focus
// on its heading. Every step that sends the auditor to build or scan the
// sample, the forms
// and content reviews before the scan, and a stage review's logged finding
// open with the same way back. The way back ends once the walkthrough shows
// by any other means or the session goes. No walkthrough line names a place
// in the Scanning view without the action that opens it, and each
// confirmation says what comes next and puts focus there. The advisory AI
// readings sit beside the scan results and on the first Page scan check,
// each row with its own lines and a Stop that keeps focus while the reading
// winds down, and the page-title flags sit on the page-title check with
// their own Log a finding. The forms and content reviews offer the way to
// the scan only while scanning can still help. A log form keeps the
// description being edited when a write from elsewhere draws the step
// again. A page touch refused under AT-safe mode names the control that
// turns it off, in the words of the view it is read in. The extension
// README names every helper a check can open.
// Drives the real sidepanel.html and sidepanel.js in jsdom behind a small
// chrome.* stub; the worker's answers are scripted.
//
// Run: node extension/tests/smoke_panel_helper_routes.js   (requires jsdom at the repo root)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
// The worker stamps each review item's how-to-check line from this table.
const { REVIEW_GUIDANCE } = require(path.join(ROOT, 'shared', 'review-guidance.js'));
let failures = 0;
function check(cond, msg) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
// The panel's own script order, read from its page, so the smoke loads what
// the panel loads.
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const settle = async () => { await tick(); await tick(); await tick(); };
const clone = value => JSON.parse(JSON.stringify(value));
// Any wording that sends the auditor to a place in the other view.
const ELSEWHERE = /Manual test tools|Manual checks suggested|Scanning view|Results by criterion/;

const PAGE = 'https://example.test/';
const CONTRAST_Q = 'q-p1-text-contrast';
const SPACING_Q = 'q-p3-text-spacing';
const BASE = {
	settings: { includeTagStrip: true },
	pages: { [PAGE]: { url: PAGE, title: 'Example', elementTypes: ['images', 'tables'] } },
	samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Example' }],
	findings: [],
	parked: [],
	guided: { answers: {}, planIndex: 0 },
};
const reviewItem = (id, ruleId, wcag, wcagText, extra) => Object.assign({
	id,
	status: 'needsReview',
	ruleId,
	description: 'A synthetic review item for this smoke.',
	checkGuidance: REVIEW_GUIDANCE[ruleId].check,
	workbenchQuestions: REVIEW_GUIDANCE[ruleId].questions.slice(),
	elements: [{ target: '.example', html: '<p class="example">Example</p>' }],
	wcagCriteria: [{ wcag, wcagText }],
	pageUrl: PAGE,
	page: { url: PAGE, title: 'Example' },
}, extra || {});
const CONTRAST_ITEM = reviewItem('nr-contrast', 'color-contrast', '1.4.3', 'Contrast (Minimum)', { workbenchQuestions: [CONTRAST_Q] });
const SPACING_ITEM = reviewItem('nr-spacing', 'avoid-inline-spacing', '1.4.12', 'Text Spacing');
// The shape the worker writes for a flagged table: an advisory item on the
// check the Data and layout tables tool covers.
const TABLE_ITEM = reviewItem('nr-table', 'scanner-table-structure', '1.3.1', 'Info and Relationships', { advisory: true });

let activeWindow = null;

function boot({ session, panelView, aiConfig, prepare }) {
	if (activeWindow) { try { activeWindow.close(); } catch (err) {} activeWindow = null; }
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	activeWindow = window;
	window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = { panelSettings: { panelView: panelView || 'guided' } };
	if (session) storage.session = clone(session);
	if (aiConfig) storage.aiConfig = clone(aiConfig);
	const sessionStore = {};
	const listeners = [];
	const messageListeners = [];
	const responses = {};
	const requests = [];
	window.chrome = {
		storage: {
			local: {
				get: keys => {
					const out = {};
					(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage) out[k] = storage[k]; });
					return Promise.resolve(out);
				},
				// The browser tells every surface of a write, the writer included.
				set: obj => {
					const changes = {};
					Object.keys(obj).forEach(k => { changes[k] = { oldValue: storage[k], newValue: obj[k] }; storage[k] = obj[k]; });
					setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
					return Promise.resolve();
				},
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			},
			session: {
				get: keys => {
					const out = {};
					(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in sessionStore) out[k] = sessionStore[k]; });
					return Promise.resolve(out);
				},
				set: obj => { Object.keys(obj).forEach(k => { sessionStore[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete sessionStore[k]; }); return Promise.resolve(); },
			},
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener: fn => messageListeners.push(fn) },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				requests.push(message);
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: PAGE, title: 'Example' } });
				if (message && message.type === 'scanner:helper-inspect' && responses[message.command]) return Promise.resolve(clone(responses[message.command]));
				if (message && message.type === 'scanner:multiple-ways' && responses['multiple-ways']) return Promise.resolve(clone(responses['multiple-ways']));
				// Any other answer is scripted by message type, as a value or
				// as a function of the message, which may answer later.
				const scripted = message && responses[message.type];
				if (scripted) {
					const value = typeof scripted === 'function' ? scripted(message) : scripted;
					return value && typeof value.then === 'function' ? value.then(clone) : Promise.resolve(clone(value));
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: {
			getCurrent: cb => cb(null),
			create: () => Promise.resolve({ id: 99 }),
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	if (prepare) prepare(window);
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	const { document } = window;
	// A missing control has already failed its own check; the rest still run.
	const click = el => { if (el) el.dispatchEvent(new window.Event('click', { bubbles: true })); };
	const text = (key, vars) => window.ScannerContent.text(key, vars);
	let revs = 0;
	// A session write from elsewhere: the worker, or the panel in another
	// window. A null session is a Clear all made there.
	const foreignWrite = async next => {
		revs += 1;
		storage.session = next ? clone(next) : undefined;
		const newValue = next ? Object.assign(clone(next), { rev: `foreign-${revs}` }) : undefined;
		listeners.forEach(fn => fn({ session: { newValue } }, 'local'));
		await settle();
	};
	const planOf = s => window.eval(`ScannerGuided.buildGuidedPlan(${JSON.stringify(s || {})})`);
	// Moves the walkthrough to a step the way another surface would.
	const moveTo = async predicate => {
		const next = clone(storage.session);
		next.guided.planIndex = planOf(next).findIndex(predicate);
		await foreignWrite(next);
		return next.guided.planIndex;
	};
	const currentStep = () => planOf(storage.session)[storage.session.guided.planIndex] || null;
	// A message from the worker, such as a reading's progress.
	const message = msg => messageListeners.forEach(fn => fn(clone(msg), {}, () => {}));
	const announced = () => document.getElementById('guided-announce').textContent;
	// The ways back to the walkthrough on show: an in-place route back, or
	// the tool view's Back while it returns to a step rather than to the
	// Scanning view.
	const toolBack = () => document.getElementById('tool-view-back');
	const toolShown = () => !document.getElementById('tool-view').hidden;
	const toScanning = () => text('find.backTo', { place: document.getElementById('view-tab-scanning').textContent.trim() });
	const ways = () => Array.from(document.querySelectorAll('[data-guided-route-back]'))
		.concat(toolShown() && toolBack().textContent.trim() !== toScanning() ? [toolBack()] : []);
	const launchFor = helperId => document.querySelector(`#guided-stage-card button[data-guided-open-helper="${helperId}"]`);
	const legendFor = questionId => document.querySelector(`#guided-q-${questionId} > fieldset > legend`);
	// Where focus goes when a line names the current step: the check's
	// question, else the step heading.
	const stepTarget = () => {
		const step = currentStep();
		if (step && step.kind === 'check') return legendFor(step.questionId);
		return document.querySelector('#guided-stage-card .guided-step-heading')
			|| document.querySelector('#guided-stage-card .guided-question legend');
	};
	// The control the next Tab press reaches from the one given, in document
	// order: controls that take Tab, shown, and not folded away.
	const folded = node => Array.from(document.querySelectorAll('details:not([open])'))
		.some(details => details.contains(node) && node !== details.querySelector(':scope > summary'));
	const nextTabStop = from => {
		const stops = Array.from(document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]'))
			.filter(node => node === from || (!node.disabled && node.type !== 'hidden' && node.getAttribute('tabindex') !== '-1'
				&& !node.closest('[hidden]') && !folded(node)));
		const at = stops.indexOf(from);
		return at >= 0 ? stops[at + 1] || null : null;
	};
	// A tool open inside the current step, and its Hide control.
	const toolSlot = () => document.querySelector('#guided-stage-card [data-guided-tool-slot]');
	const toolHide = () => document.querySelector('#guided-stage-card button[data-guided-tool-hide]');
	// Chooses a tool in Find by its name, as the auditor would.
	const find = async name => {
		click(document.getElementById('find-btn'));
		await settle();
		const input = document.getElementById('find-input');
		input.value = name;
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
		await settle();
		const option = Array.from(document.querySelectorAll('#find-results [role="option"]'))
			.find(item => item.textContent.includes(name));
		check(!!option, `Find lists “${name}”`);
		click(option);
		await settle();
	};
	return { window, document, storage, responses, requests, click, text, foreignWrite, moveTo, currentStep, message, announced, ways, toolBack, toolShown, launchFor, legendFor, stepTarget, nextTabStop, toolSlot, toolHide, find };
}

const checkStep = questionId => step => step.kind === 'check' && step.questionId === questionId;

(async () => {
	console.log('The ways out of the guided audit and back');

	// ---- A tool launched from a check opens inside the step ---------------
	{
		const panel = boot({ session: BASE });
		const { window, document, storage, click, text } = panel;
		await settle();
		const index = await panel.moveTo(checkStep(CONTRAST_Q));
		const title = window.ScannerHelpers.helperById('contrastEyedropper').title;
		const launch = panel.launchFor('contrastEyedropper');
		check(!!launch && launch.textContent.trim() === text('guided.helper.launch', { title }),
			'a check a helper covers offers the helper under its launch label');
		click(launch);
		await settle();
		const card = document.getElementById('helper-contrastEyedropper');
		const slot = panel.toolSlot();
		check(!!slot && !slot.hidden && slot.contains(card) && card.open && !panel.toolShown()
			&& !document.getElementById('view-guided').hidden,
			'the launch opens the helper inside the step, in its tool slot, with the walkthrough still shown');
		const question = document.getElementById(`guided-q-${CONTRAST_Q}`);
		const answers = question.querySelector('.guided-radio-group');
		const report = question.querySelector('.guided-report-block');
		check(question.contains(slot)
			&& !!(answers.compareDocumentPosition(slot) & window.Node.DOCUMENT_POSITION_FOLLOWING)
			&& !!(slot.compareDocumentPosition(report) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the tool slot sits under the question and its answers, above the report wording');
		const heading = slot.querySelector('.guided-tool-heading');
		check(document.activeElement === heading && heading.textContent.trim() === title,
			'focus moves to the tool’s heading, which names the tool');
		const hide = panel.toolHide();
		check(!!hide && hide.textContent.trim() === text('guided.tool.hide.contrastEyedropper') && !hide.closest('[hidden]'),
			'the tool shows with a Hide control named for it');
		check(hide.classList.contains('btn-ghost') && !slot.querySelector('.btn-primary'),
			'the tool’s controls are secondary, leaving the step’s one primary below');
		check(launch.hidden, 'the launch stands aside while its tool is open');
		check(card.querySelector(':scope > summary').hidden, 'the card’s own toggle is hidden, so Hide is the one way to close it');
		check(panel.ways().length === 0, 'a tool opened in its step offers no Back to the check');

		// A failing answer keeps the walkthrough on the check.
		const no = document.querySelector(`input[data-guided-radio="${CONTRAST_Q}"][value="no"]`);
		no.checked = true;
		no.dispatchEvent(new window.Event('change', { bubbles: true }));
		await settle();
		check(!!storage.session.guided.answers[CONTRAST_Q] && storage.session.guided.answers[CONTRAST_Q].answer === 'no',
			'the check can be answered while the tool is open');
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && card.open,
			'the tool stays open in the step after the answer');
		const field = card.querySelector('input[data-eyedrop-field="fg"]');
		field.focus();
		await panel.foreignWrite(storage.session);
		check(panel.toolSlot() !== slot && panel.toolSlot().contains(card) && document.activeElement === field,
			'a session write from elsewhere draws the step afresh with the tool open in its new slot and focus where it was');
		check(storage.session.guided.planIndex === index, 'the walkthrough is still on the check');

		click(panel.toolHide());
		await settle();
		check(document.getElementById('helpers-list').contains(card) && !card.open && panel.toolSlot().hidden,
			'Hide puts the helper back home, folded as it was, and empties the slot');
		check(!card.querySelector(':scope > summary').hidden, 'the card’s toggle comes back with it');
		const launchAgain = panel.launchFor('contrastEyedropper');
		check(!!launchAgain && !launchAgain.hidden && document.activeElement === launchAgain,
			'focus goes back to the launch, shown again');
	}

	// ---- Leaving the step closes the tool -----------------------------------
	{
		const panel = boot({ session: BASE });
		const { document, click, text } = panel;
		await settle();
		await panel.moveTo(checkStep(CONTRAST_Q));
		click(panel.launchFor('contrastEyedropper'));
		await settle();
		const card = document.getElementById('helper-contrastEyedropper');
		check(panel.toolSlot().contains(card), 'the tool is open in the step before the walkthrough moves');
		click(document.getElementById('view-tab-scanning'));
		await settle();
		click(document.getElementById('view-tab-guided'));
		await settle();
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && card.open,
			'switching views and back leaves the tool open in its step');
		await panel.moveTo(checkStep(SPACING_Q));
		check(document.getElementById('helpers-list').contains(card) && !card.open,
			'moving to another step puts the tool back home, folded');
		check(!!panel.toolSlot() && panel.toolSlot().hidden && !panel.toolSlot().querySelector('.helper-card'),
			'the new step’s tool slot stays empty');
		check(card.querySelector('[data-role="eyedrop-no-picker"]').textContent === text('helper.eyedropper.noApi'),
			'once the tool closes, its no-picker note reads as it does outside the walkthrough');

		// Two checks served by the same tool are still two steps.
		await panel.moveTo(checkStep('q-p2-focus-order'));
		click(panel.launchFor('tabStops'));
		await settle();
		const tabStops = document.getElementById('helper-tabStops');
		check(panel.toolSlot().contains(tabStops), 'the tab-stop tool opens in its check');
		await panel.moveTo(checkStep('q-p2-focus-visible'));
		check(!!panel.launchFor('tabStops') && !panel.launchFor('tabStops').hidden
			&& document.getElementById('helpers-list').contains(tabStops) && !tabStops.open && panel.toolSlot().hidden,
			'moving to another check that uses the same tool still closes it, with that check’s launch on offer');

		await panel.moveTo(checkStep(SPACING_Q));
		click(panel.launchFor('textSpacing'));
		await settle();
		const spacing = document.getElementById('helper-textSpacing');
		check(panel.toolSlot().contains(spacing), 'a later launch opens its own tool in the new step');
		const slotNow = panel.toolSlot();
		slotNow.querySelector('.guided-tool-heading').focus();
		await panel.foreignWrite(null);
		check(!slotNow.contains(spacing) && document.getElementById('helpers-list').contains(spacing) && !spacing.open,
			'a session cleared elsewhere closes the tool in the step and puts it back home, folded');
		check(document.activeElement === document.getElementById('view-tab-guided'),
			'with focus on the guided audit tab rather than lost');
	}

	// ---- Clear answer with the tool open in the step ------------------------
	{
		const panel = boot({ session: BASE });
		const { window, document, storage, click } = panel;
		await settle();
		await panel.moveTo(checkStep(CONTRAST_Q));
		const no = document.querySelector(`input[data-guided-radio="${CONTRAST_Q}"][value="no"]`);
		no.checked = true;
		no.dispatchEvent(new window.Event('change', { bubbles: true }));
		await settle();
		click(panel.launchFor('contrastEyedropper'));
		await settle();
		const eyedropper = document.getElementById('helper-contrastEyedropper');
		check(!!panel.toolSlot() && panel.toolSlot().contains(eyedropper), 'the tool opens in the step of an answered check');
		click(document.querySelector(`[data-guided-clear="${CONTRAST_Q}"]`));
		await settle();
		check(!!eyedropper && eyedropper.isConnected && panel.toolSlot().contains(eyedropper) && !panel.toolSlot().hidden,
			'Clear answer keeps the open tool in the step');
		let threw = null;
		try { await panel.foreignWrite(storage.session); } catch (err) { threw = err; }
		check(!threw && eyedropper.isConnected && panel.toolSlot().contains(eyedropper),
			'a session write after Clear answer redraws the step with the tool still open');
		click(panel.toolHide());
		await settle();
		check(document.getElementById('helpers-list').contains(eyedropper) && document.activeElement === panel.launchFor('contrastEyedropper'),
			'Hide after Clear answer puts the tool home and focus on the launch');
		await panel.find(window.ScannerHelpers.helperById('contrastEyedropper').title);
		check(!!panel.toolSlot() && panel.toolSlot().contains(eyedropper) && !panel.toolShown(),
			'Find opens the tool in the step again');
	}

	// ---- Find: into the step that uses the tool, else the tool view --------
	{
		const panel = boot({ session: BASE });
		const { window, document, storage, click, text } = panel;
		await settle();
		const index = await panel.moveTo(checkStep(CONTRAST_Q));
		const eyedropper = document.getElementById('helper-contrastEyedropper');
		await panel.find(window.ScannerHelpers.helperById('contrastEyedropper').title);
		check(!!panel.toolSlot() && panel.toolSlot().contains(eyedropper) && !panel.toolShown() && !document.getElementById('view-guided').hidden,
			'Find opens a tool the current step uses inside that step');
		check(!!panel.toolSlot() && document.activeElement === panel.toolSlot().querySelector('.guided-tool-heading'),
			'with focus on the tool’s heading in the step');
		check(storage.session.guided.planIndex === index, 'Find does not move the walkthrough');
		click(panel.toolHide());
		await settle();
		check(document.activeElement === panel.launchFor('contrastEyedropper'), 'Hide after Find returns focus to the step’s launch');

		// A tool the step does not use opens on its own, with Back to the check.
		const spacing = document.getElementById('helper-textSpacing');
		await panel.find(window.ScannerHelpers.helperById('textSpacing').title);
		check(panel.toolShown() && document.getElementById('tool-view-host').contains(spacing)
			&& document.getElementById('view-guided').hidden && document.getElementById('view-scanning').hidden
			&& panel.toolSlot().hidden,
			'Find opens a tool the step does not use in the tool view, with the Scanning view hidden');
		const guidedTab = document.getElementById('view-tab-guided');
		const controlledTool = document.getElementById(guidedTab.getAttribute('aria-controls'));
		check(guidedTab.getAttribute('aria-selected') === 'true' && controlledTool.id === 'tool-view'
			&& !controlledTool.hidden && controlledTool.getAttribute('role') === 'tabpanel'
			&& controlledTool.getAttribute('aria-labelledby') === guidedTab.id,
			'the selected Guided audit tab names the visible tool panel');
		check(spacing.open && document.activeElement === spacing.querySelector(':scope > summary'),
			'the tool view opens the helper card with focus on its toggle, which names the helper');
		const back = panel.toolBack();
		const name = window.ScannerGuided.questionById(CONTRAST_Q).config.text;
		const shortName = window.ScannerGuided.shortCheckName(CONTRAST_Q);
		check(back.textContent.trim() === text('find.backTo', { place: shortName }),
			'the tool view’s Back is named for the check it returns to');
		check(panel.ways().length === 1, 'the way back is one control');
		check(!!(back.compareDocumentPosition(spacing) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the way back sits above the helper, at the head of the tool view');
		await panel.foreignWrite(storage.session);
		check(back.isConnected && panel.toolShown() && panel.ways().length === 1,
			'a session write from elsewhere redraws the panel and keeps the way back');
		click(back);
		await settle();
		const legend = panel.legendFor(CONTRAST_Q);
		check(storage.panelSettings.panelView === 'guided' && !document.getElementById('view-guided').hidden
			&& document.getElementById('view-scanning').hidden && !panel.toolShown(),
			'Back to the check closes the tool view and opens the guided audit');
		check(guidedTab.getAttribute('aria-controls') === 'view-guided', 'Back restores the tab’s normal panel');
		check(storage.session.guided.planIndex === index, 'the walkthrough is still on the check');
		check(!!legend && document.activeElement === legend && legend.textContent.trim() === name,
			'focus lands on the check’s question');
		check(panel.ways().length === 0, 'the way back goes once it is used');

		// From the Scanning view, Find opens even the step's own tool on its own.
		click(document.getElementById('view-tab-scanning'));
		await settle();
		await panel.find(window.ScannerHelpers.helperById('contrastEyedropper').title);
		check(panel.toolShown() && document.getElementById('tool-view-host').contains(eyedropper),
			'from the Scanning view, Find opens the step’s tool in the tool view');
		const scanningTab = document.getElementById('view-tab-scanning');
		check(scanningTab.getAttribute('aria-selected') === 'true' && scanningTab.getAttribute('aria-controls') === 'tool-view',
			'the selected Scanning tab controls the visible tool panel');
		click(panel.toolBack());
		await settle();
	}

	// ---- Display changes apply from controls, in choice order --------------
	{
		const panel = boot({ session: BASE });
		const { window, document, responses, requests, click, storage, text } = panel;
		let releaseFirst;
		responses['scanner:display-apply'] = message => message.settings?.colours === 'whiteOnBlack'
			? new Promise(resolve => { releaseFirst = () => resolve({ ok: true, display: message.settings }); })
			: { ok: true, display: message.settings };
		responses['scanner:helper-run'] = { ok: true, view: null };
		await settle();
		await panel.find(window.ScannerHelpers.helperById('display').title);
		const edit = (id, value, type = 'change') => {
			const field = document.getElementById(id);
			field.value = value;
			field.dispatchEvent(new window.Event(type, { bubbles: true }));
			return field;
		};
		const sent = () => requests.filter(message => message.type === 'scanner:display-apply');
		edit('display-colours', 'whiteOnBlack');
		await tick();
		edit('display-colours', 'yellowOnBlack');
		await tick();
		const status = document.querySelector('#helper-display [data-role="helper-status"]');
		check(sent().length === 1 && sent()[0].settings.colours === 'whiteOnBlack' && !status.textContent,
			'the first choice applies immediately without an Apply button or a premature announcement');
		releaseFirst?.();
		await new Promise(resolve => setTimeout(resolve, 500));
		check(sent().at(-1).settings.colours === 'yellowOnBlack' && storage.panelSettings.displaySettings.colours === 'yellowOnBlack'
			&& status.textContent === text('display.applied') && !document.getElementById('page-view-announce').textContent,
			'a delayed first choice leaves the last choice on the page with one status announcement');
		edit('display-colours', 'own');
		await settle();
		const before = sent().length;
		const hex = edit('display-background-hex', '#12', 'input');
		await settle();
		check(sent().length === before && hex.getAttribute('aria-invalid') === 'true'
			&& !document.getElementById(hex.getAttribute('aria-describedby')).hidden,
			'an invalid hex value has a field error and sends no change to the page');
		edit(hex.id, '#123', 'input');
		await settle();
		check(sent().at(-1).settings.own.background === '#112233' && !hex.hasAttribute('aria-invalid'),
			'a valid hex value applies before the field loses focus');
		click(document.querySelector('#helper-display [data-helper-act="display-off"]'));
		await settle();
		check(sent().at(-1).settings === null && document.getElementById('display-colours').value === 'page',
			'Show unchanged clears the page and restores the default choice');
	}

	// ---- When the tool view's way back ends ---------------------------------
	{
		const panel = boot({ session: BASE });
		const { window, document, click, text } = panel;
		await settle();
		await panel.moveTo(checkStep(CONTRAST_Q));
		await panel.find(window.ScannerHelpers.helperById('textSpacing').title);
		check(panel.ways().length === 1, 'a tool opened from Find on a step that does not use it offers the way back');
		click(document.getElementById('view-tab-guided'));
		await settle();
		check(panel.ways().length === 0 && !panel.toolShown(), 'showing the guided audit from its tab closes the tool view and its way back');
		click(document.getElementById('view-tab-scanning'));
		await settle();
		check(panel.ways().length === 0 && !document.getElementById('helper-textSpacing').open,
			'the helper is back home, folded, when the Scanning view comes back');

		click(document.getElementById('view-tab-guided'));
		await settle();
		await panel.moveTo(checkStep(SPACING_Q));
		await panel.find(window.ScannerHelpers.helperById('contrastEyedropper').title);
		check(panel.ways().length === 1
			&& panel.toolBack().textContent.trim() === text('find.backTo', { place: window.ScannerGuided.shortCheckName(SPACING_Q) }),
			'a later tool view offers one way back, to the check it came from');
		await panel.foreignWrite(null);
		check(panel.ways().length === 0, 'a session cleared elsewhere ends the way back');
		check(!panel.toolShown() && !document.getElementById('view-guided').hidden
			&& document.activeElement === document.getElementById('view-tab-guided'),
			'and closes the helper it led to, with focus on the guided audit tab');
	}

	// ---- The plan moved on while the auditor was away ----------------------
	{
		const panel = boot({ session: BASE });
		const { window, storage, click } = panel;
		await settle();
		const index = await panel.moveTo(checkStep(CONTRAST_Q));
		await panel.find(window.ScannerHelpers.helperById('textSpacing').title);
		await panel.moveTo(checkStep('q-p1-alttext-exists'));
		click(panel.ways()[0]);
		await settle();
		check(storage.session.guided.planIndex === index && panel.currentStep().questionId === CONTRAST_Q,
			'Back to the check returns to the check the helper was opened from');
		check(panel.document.activeElement === panel.legendFor(CONTRAST_Q), 'with focus on that check’s question');
	}
	{
		// Scanning the rest of the sample takes its milestone out of the
		// plan, so every later step moves up one place.
		const session = clone(BASE);
		session.pages = {};
		const panel = boot({ session });
		const { window, storage, click } = panel;
		await settle();
		const before = await panel.moveTo(checkStep(CONTRAST_Q));
		await panel.find(window.ScannerHelpers.helperById('textSpacing').title);
		const scanned = clone(storage.session);
		scanned.pages = clone(BASE.pages);
		await panel.foreignWrite(scanned);
		click(panel.ways()[0]);
		await settle();
		check(storage.session.guided.planIndex !== before && panel.currentStep().questionId === CONTRAST_Q,
			'where the plan changed shape while away, Back to the check still finds the check');
		check(panel.document.activeElement === panel.legendFor(CONTRAST_Q), 'with focus on its question');
	}

	// ---- The eyedropper on a guided manual check, and in the review queue --
	{
		const session = clone(BASE);
		session.findings = [CONTRAST_ITEM];
		const panel = boot({ session });
		const { document, click, text } = panel;
		await settle();
		await panel.moveTo(checkStep(CONTRAST_Q));
		const block = document.querySelector(`#guided-stage-card [data-guided-checks-for="${CONTRAST_Q}"] .guided-manual-check[data-finding-id="nr-contrast"]`);
		const eyedrop = block && block.querySelector('button[data-act="open-eyedropper"]');
		const card = document.getElementById('helper-contrastEyedropper');
		// jsdom has no EyeDropper, so the card carries its no-picker note.
		const noPickerNote = () => card.querySelector('[data-role="eyedrop-no-picker"]').textContent;
		check(noPickerNote() === text('helper.eyedropper.noApi'), 'outside the walkthrough the no-picker note explains how to type the colours');
		check(!!eyedrop, 'a colour-contrast manual check on the step offers the eyedropper');
		click(eyedrop);
		await settle();
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && card.open && !panel.toolShown(),
			'the eyedropper opens inside the step the manual check belongs to');
		check(!!panel.toolSlot() && document.activeElement === panel.toolSlot().querySelector('.guided-tool-heading'),
			'the eyedropper opens with focus on its heading');
		check(block.querySelector('[data-role="card-status"]').textContent === '', 'the manual check names no place for the eyedropper');
		check(panel.ways().length === 0, 'the eyedropper in its step offers no Back to the check');
		check(noPickerNote() === text('helper.eyedropper.noApiRoute') && !ELSEWHERE.test(noPickerNote()),
			'opened from the walkthrough, the no-picker note names the fields alone');
		click(panel.toolHide());
		await settle();
		const eyedropAgain = document.querySelector('#guided-stage-card .guided-manual-check[data-finding-id="nr-contrast"] button[data-act="open-eyedropper"]');
		check(!!eyedropAgain && document.activeElement === eyedropAgain, 'Hide puts focus back on the manual check’s eyedropper action');
		check(noPickerNote() === text('helper.eyedropper.noApi'), 'once the tool closes, the standard no-picker note returns');

		click(document.getElementById('view-tab-scanning'));
		await settle();
		const reviewCard = document.querySelector('#review-list [data-finding-id="nr-contrast"]');
		click(reviewCard.querySelector('button[data-act="open-eyedropper"]'));
		await settle();
		check(card.open && card.contains(document.activeElement) && panel.toolShown(),
			'from the review queue the eyedropper still opens, in the tool view');
		click(panel.toolBack());
		await settle();
		const reopened = document.querySelector('#review-list [data-finding-id="nr-contrast"] button[data-act="open-eyedropper"]');
		check(!panel.toolShown() && !!reopened && document.activeElement === reopened,
			'Back from it returns focus to the review card’s eyedropper action, keeping the place in the queue');
		check(panel.ways().length === 0, 'an eyedropper opened from the Scanning view offers no way back to the walkthrough');
	}

	// ---- The AT brief's collect, and the AT review's outline ---------------
	{
		const panel = boot({ session: BASE });
		const { window, document, storage, responses, requests, click, text } = panel;
		responses['helper:structure-collect'] = {
			ok: true,
			headings: [{ level: 1, text: 'Example', selector: 'h1' }],
			landmarks: [{ selector: 'main', role: 'main', label: '', order: 1 }],
			analysis: { outline: [{ level: 1, text: 'Example', selector: 'h1', hidden: false, flags: [] }], pageFlags: [], landmarkFlags: [] },
		};
		await settle();
		await panel.moveTo(step => step.kind === 'stage-brief' && step.stageId === 'at');
		check(requests.some(m => m.type === 'scanner:helper-inspect' && m.command === 'helper:structure-collect'), 'reaching the AT brief collects the structure');
		check(!panel.launchFor('structure') && panel.announced() === text('helper.structure.collected'),
			'the brief offers no launch, so the announcement ends at the result');
		const reviewIndex = await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'at');
		const review = document.querySelector('#guided-stage-card .guided-step-review');
		const outline = panel.launchFor('structure');
		const title = window.ScannerHelpers.helperById('structure').title;
		check(!!outline && outline.textContent.trim() === text('guided.helper.launch', { title }),
			'the AT review offers the outline helper’s own launch');
		check(!!review && !ELSEWHERE.test(review.textContent), 'the AT review names no place in the Scanning view');
		const primaries = () => Array.from(document.querySelectorAll('#view-guided .btn-primary')).filter(node => !node.closest('[hidden]')).length;
		const primariesBefore = primaries();
		const launchRow = outline.parentElement;
		click(outline);
		await settle();
		const card = document.getElementById('helper-structure');
		const slot = panel.toolSlot();
		check(!!slot && !slot.hidden && slot.contains(card) && card.open && review.contains(slot)
			&& !panel.toolShown() && !document.getElementById('view-guided').hidden,
			'the review’s outline launch opens the tool inside the review, with the walkthrough still shown');
		check(!!slot && slot.previousElementSibling === launchRow,
			'the tool sits directly under the row holding the launch');
		const heading = slot && slot.querySelector('.guided-tool-heading');
		check(!!heading && document.activeElement === heading && heading.textContent.trim() === title,
			'focus moves to the tool’s heading, which names the tool');
		const hide = panel.toolHide();
		check(!!hide && hide.textContent.trim() === text('guided.tool.hide.structure') && hide.classList.contains('btn-ghost') && !hide.closest('[hidden]'),
			'the tool shows with a secondary Hide control named for it');
		check(primaries() === primariesBefore && !slot.querySelector('.btn-primary'),
			'opening the tool adds no primary, so the step keeps its one');
		check(outline.hidden, 'the launch stands aside while its tool is open');
		check(panel.ways().length === 0, 'a tool opened in the review offers no Back');

		// The review is drawn afresh by a session write and by its own collect.
		const toggle = card.querySelector('button, input, select, summary:not([hidden])');
		if (toggle) toggle.focus();
		await panel.foreignWrite(storage.session);
		check(panel.toolSlot() !== slot && !!panel.toolSlot() && panel.toolSlot().contains(card) && card.open
			&& (!toggle || document.activeElement === toggle),
			'a session write draws the review afresh with the tool open in its new slot and focus where it was');
		click(document.querySelector('#guided-stage-card button[data-guided-structure-collect]'));
		await settle();
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && card.isConnected && !panel.toolSlot().hidden,
			'the review’s collect redraws the review with the tool still open under its launch');

		click(panel.toolHide());
		await settle();
		const outlineAgain = panel.launchFor('structure');
		check(document.getElementById('helpers-list').contains(card) && !card.open
			&& Array.from(document.querySelectorAll('#guided-stage-card [data-guided-tool-slot]')).every(node => node.hidden && !node.querySelector('.helper-card')),
			'Hide puts the tool back home, folded, and empties the slot');
		check(!!outlineAgain && !outlineAgain.hidden && document.activeElement === outlineAgain,
			'focus goes back to the launch, shown again');

		// Find opens the review's own tool in the review, and any other in the
		// tool view with Back to the guided audit.
		await panel.find(title);
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && !panel.toolShown()
			&& document.activeElement === panel.toolSlot().querySelector('.guided-tool-heading'),
			'Find opens the review’s own tool inside the review, with focus on its heading');
		const spacing = document.getElementById('helper-textSpacing');
		await panel.find(window.ScannerHelpers.helperById('textSpacing').title);
		check(panel.toolShown() && document.getElementById('tool-view-host').contains(spacing)
			&& document.getElementById('helpers-list').contains(card) && !card.open,
			'Find opens a tool the review does not offer in the tool view, closing the one in the review');
		check(spacing.open && document.activeElement === spacing.querySelector(':scope > summary'), 'the tool view opens the helper with focus on its toggle');
		const back = panel.toolBack();
		check(panel.toolShown() && back.textContent.trim() === text('guided.route.back'),
			'from a step that asks no question the way back is Back to the guided audit');
		click(back);
		await settle();
		const reviewHeading = document.querySelector('#guided-stage-card .guided-step-heading');
		check(storage.session.guided.planIndex === reviewIndex && document.activeElement === reviewHeading,
			'Back to the guided audit returns to the review with focus on its heading');
	}

	// ---- The keyboard brief's tab-stop tool, in the brief -------------------
	{
		const panel = boot({ session: BASE });
		const { window, document, storage, click, text } = panel;
		await settle();
		const briefIndex = await panel.moveTo(step => step.kind === 'stage-brief' && step.stageId === 'keyboard');
		const brief = document.querySelector('#guided-stage-card .guided-step-brief');
		const row = () => document.querySelector('#guided-stage-card [data-role="guided-recorder"]');
		const launch = panel.launchFor('tabStops');
		const title = window.ScannerHelpers.helperById('tabStops').title;
		check(!!launch && row().contains(launch), 'the keyboard brief offers the tab-stop tool’s launch in its recorder row');
		click(launch);
		await settle();
		const card = document.getElementById('helper-tabStops');
		const slot = panel.toolSlot();
		check(!!slot && !slot.hidden && brief.contains(slot) && slot.contains(card) && card.open && !panel.toolShown(),
			'the brief’s launch opens the tool inside the brief');
		check(!!slot && slot.previousElementSibling === row(), 'the tool sits directly under the recorder row');
		check(!!slot && document.activeElement === slot.querySelector('.guided-tool-heading')
			&& slot.querySelector('.guided-tool-heading').textContent.trim() === title,
			'focus moves to the tool’s heading in the brief');
		check(!!panel.toolHide() && panel.toolHide().textContent.trim() === text('guided.tool.hide.tabStops'), 'the brief’s tool has a Hide named for it');
		check(row().hidden, 'the recorder row stands aside while the tool, with its own Start, is open');
		check(panel.ways().length === 0, 'a tool opened in the brief offers no Back');

		// A recording started from the tool replaces the launch with a Stop;
		// redraws while it runs keep the tool open.
		panel.message({ type: 'helper:tab-recording', recording: true, explicit: true, stops: [] });
		await settle();
		let threw = null;
		try { await panel.foreignWrite(storage.session); } catch (err) { threw = err; }
		check(!threw && !!panel.toolSlot() && panel.toolSlot().contains(card) && card.isConnected && card.open && row().hidden,
			'a session write while the recording runs draws the brief afresh with the tool still open');
		panel.message({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] });
		await settle();
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && row().hidden,
			'the recording ending leaves the tool open and the recorder row aside');

		click(panel.toolHide());
		await settle();
		check(document.getElementById('helpers-list').contains(card) && !card.open && !row().hidden,
			'Hide puts the tool home and brings the recorder row back');
		check(document.activeElement === panel.launchFor('tabStops'), 'focus goes back to the brief’s launch');

		await panel.find(title);
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && !panel.toolShown()
			&& document.activeElement === panel.toolSlot().querySelector('.guided-tool-heading'),
			'Find opens the brief’s own tool inside the brief, with focus on its heading');
		check(storage.session.guided.planIndex === briefIndex, 'Find does not move the walkthrough');
		click(panel.toolHide());
		await settle();

		// While a recording runs the row's Stop stands where the launch was,
		// so Hide returns to it and Find still opens the tool in the brief.
		click(panel.launchFor('tabStops'));
		await settle();
		panel.message({ type: 'helper:tab-recording', recording: true, explicit: true, stops: [] });
		await settle();
		click(panel.toolHide());
		await settle();
		const stop = () => row().querySelector('button[data-guided-record-stop]');
		check(!!stop() && !row().hidden && document.activeElement === stop(),
			'Hide during a recording returns focus to the brief’s Stop');
		await panel.find(title);
		check(!!panel.toolSlot() && panel.toolSlot().contains(card) && !panel.toolShown() && panel.ways().length === 0
			&& document.activeElement === panel.toolSlot().querySelector('.guided-tool-heading'),
			'Find during a recording opens the tool inside the brief, with no Back');
		if (panel.toolShown()) click(panel.toolBack());
		else click(panel.toolHide());
		await settle();
		panel.message({ type: 'helper:tab-recording', recording: false, explicit: false, stops: [] });
		await settle();

		// A tool the brief does not offer opens in the tool view, whose Back
		// returns to the brief.
		const spacing = document.getElementById('helper-textSpacing');
		await panel.find(window.ScannerHelpers.helperById('textSpacing').title);
		check(panel.toolShown() && document.getElementById('tool-view-host').contains(spacing)
			&& panel.toolBack().textContent.trim() === text('guided.route.back') && panel.ways().length === 1,
			'Find opens a tool the brief does not offer in the tool view, with Back to the brief');
		click(panel.toolBack());
		await settle();
		check(!panel.toolShown() && !document.getElementById('view-guided').hidden
			&& storage.session.guided.planIndex === briefIndex && document.activeElement === panel.stepTarget(),
			'Back returns to the brief with focus on its heading');

		await panel.moveTo(checkStep('q-p2-focus-order'));
		check(document.getElementById('helpers-list').contains(card) && !card.open && !!panel.launchFor('tabStops') && !panel.launchFor('tabStops').hidden,
			'moving on from the brief puts the tool back home, folded');
	}

	// ---- A stage review's items, each with its own tool slot ---------------
	{
		const ERROR_CONTRAST_Q = 'q-p2-error-contrast';
		const session = clone(BASE);
		session.findings = [
			reviewItem('nr-error-contrast-1', 'color-contrast', '1.4.3', 'Contrast (Minimum)', { workbenchQuestions: [ERROR_CONTRAST_Q] }),
			reviewItem('nr-error-contrast-2', 'color-contrast', '1.4.3', 'Contrast (Minimum)', { workbenchQuestions: [ERROR_CONTRAST_Q] }),
		];
		const panel = boot({ session });
		const { window, document, storage, click, text } = panel;
		await settle();
		const reviewIndex = await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'forms');
		const item = id => document.querySelector(`#guided-stage-card .guided-manual-check[data-finding-id="${id}"]`);
		const route = id => item(id) && item(id).querySelector('button[data-act="open-eyedropper"]');
		const shownSlots = () => Array.from(document.querySelectorAll('#guided-stage-card [data-guided-tool-slot]')).filter(node => !node.hidden);
		const openSlot = () => shownSlots()[0] || null;
		const card = document.getElementById('helper-contrastEyedropper');
		check(!!route('nr-error-contrast-1') && !!route('nr-error-contrast-2'), 'the forms review lists two colour-contrast items, each with its eyedropper');
		click(route('nr-error-contrast-2'));
		await settle();
		let slot = openSlot();
		check(!!slot && item('nr-error-contrast-2').contains(slot) && slot.contains(card) && card.open && !panel.toolShown(),
			'the second item’s eyedropper opens the tool inside the review, in that item');
		check(!!slot && slot.previousElementSibling && slot.previousElementSibling.contains(route('nr-error-contrast-2')),
			'the tool sits directly under the item’s eyedropper route');
		check(!item('nr-error-contrast-1').contains(card) && shownSlots().length === 1, 'the other item stays as it was');
		check(!!slot && document.activeElement === slot.querySelector('.guided-tool-heading'), 'focus moves to the tool’s heading in the item');
		check(!!route('nr-error-contrast-2') && route('nr-error-contrast-2').hidden && !route('nr-error-contrast-1').hidden,
			'the item’s eyedropper route stands aside while its tool is open');

		click(route('nr-error-contrast-1'));
		await settle();
		slot = openSlot();
		check(!!slot && item('nr-error-contrast-1').contains(slot) && slot.contains(card)
			&& !item('nr-error-contrast-2').contains(card) && shownSlots().length === 1,
			'the first item’s eyedropper moves the one tool under that item; only one tool is open at a time');
		check(document.activeElement === slot.querySelector('.guided-tool-heading'), 'with focus on its heading');

		// The review question's answer and Clear answer redraw the review.
		const no = document.querySelector(`input[data-guided-radio="${ERROR_CONTRAST_Q}"][value="no"]`);
		no.checked = true;
		no.dispatchEvent(new window.Event('change', { bubbles: true }));
		await settle();
		check(!!openSlot() && item('nr-error-contrast-1').contains(openSlot()) && openSlot().contains(card) && card.open,
			'answering the review’s check keeps the tool open under its item');
		click(document.querySelector(`[data-guided-clear="${ERROR_CONTRAST_Q}"]`));
		await settle();
		let threw = null;
		try { await panel.foreignWrite(storage.session); } catch (err) { threw = err; }
		check(!threw && card.isConnected && !!openSlot() && openSlot().contains(card) && !openSlot().hidden,
			'Clear answer and a session write after it keep the tool open in the review');

		click(panel.toolHide());
		await settle();
		check(document.getElementById('helpers-list').contains(card) && !card.open && shownSlots().length === 0,
			'Hide puts the tool home and leaves every slot empty');
		check(document.activeElement === route('nr-error-contrast-1'), 'focus goes back to the eyedropper route that opened it');
		check(!route('nr-error-contrast-1').hidden && !route('nr-error-contrast-2').hidden, 'Hide brings the eyedropper route back');

		await panel.find(window.ScannerHelpers.helperById('contrastEyedropper').title);
		check(!!openSlot() && openSlot().contains(card) && !panel.toolShown() && shownSlots().length === 1
			&& document.activeElement === openSlot().querySelector('.guided-tool-heading'),
			'Find opens the eyedropper inside the review, under an item that offers it');
		check(storage.session.guided.planIndex === reviewIndex, 'Find does not move the walkthrough');

		// Opening a tool anywhere else closes the one in the review.
		click(document.getElementById('view-tab-scanning'));
		await settle();
		const reviewCard = document.querySelector('#review-list [data-finding-id="nr-error-contrast-1"]');
		click(reviewCard && reviewCard.querySelector('button[data-act="open-eyedropper"]'));
		await settle();
		check(panel.toolShown() && document.getElementById('tool-view-host').contains(card),
			'the eyedropper opened from the Scanning view takes the tool into the tool view');
		click(panel.toolBack());
		await settle();
		click(document.getElementById('view-tab-guided'));
		await settle();
		check(shownSlots().length === 0 && document.getElementById('helpers-list').contains(card),
			'and the review’s slot is left empty');
	}

	// ---- One item listed under two of a review's checks --------------------
	{
		const session = clone(BASE);
		session.findings = [reviewItem('nr-shared-contrast', 'color-contrast', '1.4.3', 'Contrast (Minimum)', { workbenchQuestions: ['q-p2-visible-labels', 'q-p2-error-contrast'] })];
		const panel = boot({ session });
		const { document, click } = panel;
		await settle();
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'forms');
		const routes = () => Array.from(document.querySelectorAll('#guided-stage-card .guided-manual-check[data-finding-id="nr-shared-contrast"] button[data-act="open-eyedropper"]'));
		check(routes().length === 2, 'the review lists the item under both of its checks');
		click(routes()[1]);
		await settle();
		const card = document.getElementById('helper-contrastEyedropper');
		check(!!routes()[1] && routes()[1].closest('.guided-manual-check').contains(card) && !routes()[0].closest('.guided-manual-check').contains(card),
			'the second copy’s eyedropper opens the tool under that copy');
		click(document.querySelector('#guided-stage-card .guided-manual-check button[data-guided-tool-hide]'));
		await settle();
		check(document.activeElement === routes()[1], 'Hide returns focus to the copy whose eyedropper opened it');
	}

	// ---- The seven automatic collects' announcements on their checks -------
	{
		const session = clone(BASE);
		session.pages[PAGE].consistency = { title: 'Example', ways: { navigation: 1, search: true } };
		session.findings = [TABLE_ITEM];
		const panel = boot({ session });
		const { window, document, responses, text } = panel;
		const analysed = (fn, evidence) => Object.assign(clone(evidence), { inspection: window.eval(`ScannerHelpers.${fn}(${JSON.stringify(evidence)})`) });
		const hover = { ok: true, candidates: [{ selector: '#help', tag: 'button', name: 'Help', kind: 'describedby', focusable: true }], total: 1, probes: null };
		responses['helper:hover-collect'] = analysed('analyseHoverContent', hover);
		responses['helper:keys-collect'] = analysed('analyseCharKeys', { ok: true, keys: null, accesskeys: [{ key: 's', selector: '#search', html: '<input id="search" accesskey="s">', name: 'Search' }] });
		responses['helper:live-collect'] = analysed('analyseLiveRegions', { ok: true, regions: [{ selector: '#status', html: '<div id="status" role="status">', role: 'status', live: 'polite', hidden: false, text: '' }], total: 1 });
		responses['helper:tables-collect'] = analysed('analyseTables', {
			ok: true,
			tables: [
				{ selector: '#prices', html: '<table id="prices">', name: 'Prices', presentational: false, rows: 3, cols: 3, thCount: 0, sample: [] },
				{ selector: '#people', html: '<table id="people">', name: '', presentational: false, rows: 2, cols: 2, thCount: 2, cellsChecked: 2, cellsWithoutHeaders: 0, sample: [{ cell: 'Ada', headers: ['Name'] }] },
			],
			total: 2,
		});
		responses['helper:media-collect'] = analysed('analyseMedia', { ok: true, items: [{ kind: 'video', selector: 'video', html: '<video>', name: 'Intro', captionTracks: 1, descriptionTracks: 1, transcriptNearby: true }] });
		responses['helper:structure-collect'] = {
			ok: true,
			headings: [{ level: 1, text: 'Example', selector: 'h1' }],
			landmarks: [{ selector: 'main', role: 'main', label: '', order: 1 }],
			analysis: { outline: [{ level: 1, text: 'Example', selector: 'h1', hidden: false, flags: [] }], pageFlags: [], landmarkFlags: [] },
		};
		responses['multiple-ways'] = { ok: true, page: 'recorded', analysis: window.eval(`ScannerHelpers.analyseMultipleWays(${JSON.stringify(session.pages)})`) };
		await settle();
		const visits = [
			['q-p2-tooltips', 'hoverContent'],
			['q-p2-char-key-shortcuts', 'charKeys'],
			['q-p2-tooltips', 'hoverContent', 'nothing found'],
			['q-p2-status-messages', 'liveRegions'],
			['q-p4-heading-markup', 'structure'],
			['q-p4-table-headers', 'tables'],
			['q-p5-captions', 'media'],
			['q-p5-multiple-ways', 'multipleWays'],
		];
		const armed = new Set();
		for (const [questionId, helperId, empty] of visits) {
			if (empty) responses['helper:hover-collect'] = analysed('analyseHoverContent', { ok: true, candidates: [], total: 0, probes: null });
			document.getElementById('guided-announce').textContent = '';
			await panel.moveTo(checkStep(questionId));
			const said = panel.announced();
			const launch = panel.launchFor(helperId);
			check(!!launch && said !== '' && !ELSEWHERE.test(said), `the ${helperId} collect on ${questionId} is announced and names no place in the Scanning view`);
			if (!launch) continue;
			const action = launch.textContent.trim();
			if (empty) {
				check(!said.includes(action), 'a collect that found nothing ends at the result');
				continue;
			}
			armed.add(helperId);
			const pointer = text(helperId === 'structure' ? 'guided.autoArm.outline' : 'guided.autoArm.list', { action });
			check(said.endsWith(` ${pointer}`), `the ${helperId} announcement ends by naming the step’s launch, “${action}”`);
			if (helperId === 'tables') {
				const heading = document.querySelector(`#guided-stage-card [data-guided-checks-for="${questionId}"] .guided-manual-checks-heading`);
				const block = heading ? heading.firstChild.textContent.trim() : '';
				check(said.includes(text('guided.autoArm.flagged', { count: 1 })) && !!block && said.includes(block),
					'a flagged table is pointed at the manual checks block on the same step');
			}
		}
		check(armed.size === 7, 'all seven automatic collects were heard with their launch');
	}

	// ---- The text-spacing how-to-check line on its step --------------------
	{
		const session = clone(BASE);
		session.findings = [SPACING_ITEM];
		const panel = boot({ session });
		const { document } = panel;
		await settle();
		await panel.moveTo(checkStep(SPACING_Q));
		const launch = panel.launchFor('textSpacing');
		const guidance = document.querySelector('#guided-stage-card .guided-manual-check[data-finding-id="nr-spacing"] .check-guidance');
		check(!!launch && !!guidance && guidance.textContent.includes(launch.textContent.trim()),
			'the text-spacing how-to-check line names the launch its step offers');
		check(!!guidance && !ELSEWHERE.test(guidance.textContent), 'the line names no place in the Scanning view');
	}

	// ---- The steps that need the sample first ------------------------------
	{
		const session = clone(BASE);
		session.samplePlan = [];
		session.pages = {};
		const panel = boot({ session });
		const { document, storage, click } = panel;
		await settle();
		// An empty session opens on Scanning; open the Guided audit tab to reach
		// the sample milestone step.
		click(document.getElementById('view-tab-guided'));
		await settle();
		await panel.moveTo(step => step.kind === 'sample');
		const sampleCard = document.getElementById('guided-stage-card');
		check(storage.panelSettings.panelView === 'guided'
			&& !!sampleCard.querySelector('#add-page-btn')
			&& !!sampleCard.querySelector('#record-toggle-btn')
			&& !!sampleCard.querySelector('#sample-more-details')
			&& !sampleCard.querySelector('button[data-guided-open-scanning]'),
			'the sample step mounts the sample-building controls directly inside the step');
		// Building the sample takes the sample step out of the plan and moves
		// smoothly onto scan-sample without leaving Guided.
		const built = clone(storage.session);
		built.samplePlan = [{ id: 'sp-1', url: PAGE, name: 'Example' }];
		await panel.foreignWrite(built);
		await settle();
		check(storage.panelSettings.panelView === 'guided' && panel.currentStep().kind === 'scan-sample'
			&& !!sampleCard.querySelector('button[data-guided-scan-page]')
			&& !!sampleCard.querySelector('#auto-drive-btn')
			&& !sampleCard.querySelector('button[data-guided-open-scanning]'),
			'with the sample built, scan-sample mounts Scan this page and Scan all sample pages inside the step');
		// Scanning every page takes the scan-sample step out of the plan and
		// returns #session-body home to #section-session.
		const scanned = clone(storage.session);
		scanned.pages = clone(BASE.pages);
		await panel.foreignWrite(scanned);
		await settle();
		const step = panel.currentStep();
		check(!!step && step.kind === 'check' && !!document.querySelector('#section-session #session-body'),
			'with the sample scanned, Guided moves to the first check and restores Sample pages to Scanning');

		const empty = clone(storage.session);
		empty.samplePlan = [];
		empty.pages = {};
		await panel.foreignWrite(empty);
		const briefIndex = await panel.moveTo(s => s.kind === 'stage-brief' && s.stageId === 'keyboard');
		const hint = Array.from(document.querySelectorAll('#guided-stage-card .guided-step-hint'))
			.find(node => !!node.nextElementSibling && !!node.nextElementSibling.querySelector('button[data-guided-open-scanning]'));
		const action = hint && hint.nextElementSibling ? hint.nextElementSibling.querySelector('button[data-guided-open-scanning]') : null;
		check(!!hint && !ELSEWHERE.test(hint.textContent) && !!action, 'a brief with no sample names no other view and offers the way there');
		const toggle = document.querySelector('h2[data-section-heading="session"]');
		click(action);
		await settle();
		const back = document.querySelector('#session-body > .scan-actions:first-child > button[data-guided-route-back]');
		check(!!back && document.activeElement === toggle, 'the brief opens Sample pages with the way back');
		click(back);
		await settle();
		const heading = document.querySelector('#guided-stage-card .guided-step-heading');
		check(storage.session.guided.planIndex === briefIndex && document.activeElement === heading,
			'Back to the guided audit returns to the brief with focus on its heading');
	}

	{
		const fullImage = 'data:image/png;base64,AAAA';
		const areaImage = 'data:image/png;base64,AAAB';
		const panel = boot({ session: BASE });
		const form = '#guided-log-form';
		await settle();
		await panel.moveTo(checkStep('q-p1-alttext-exists'));
		let releaseCapture;
		panel.responses['scanner:capture-problem'] = () => new Promise(resolve => {
			releaseCapture = () => {
				panel.storage.session = { ...panel.storage.session, problemDraft: { id: 'draft-1', url: PAGE, image: fullImage } };
				resolve({ ok: true });
			};
		});
		panel.click(panel.document.querySelector('#guided-log-btn'));
		panel.click(panel.document.querySelector('#guided-problem-btn'));
		const pending = panel.document.querySelector(`${form} textarea`);
		check(!!pending && panel.document.activeElement === pending && panel.document.querySelector(`${form} [data-obs-log]`).disabled,
			'the form opens with focus in its description while the capture is pending');
		check(panel.document.querySelector(`${form} [data-obs-wcag-value]`).value === '1.1.1',
			'the guided form proposes the criterion of the current check');
		pending.value = 'The menu closes on Tab';
		pending.dispatchEvent(new panel.window.Event('input', { bubbles: true }));
		pending.setSelectionRange(5, 5);
		releaseCapture();
		await settle();
		const description = panel.document.querySelector(`${form} textarea`);
		check(description.value === pending.value && description.selectionStart === 5 && panel.document.activeElement === description,
			'the screenshot arrives without losing the description or its caret');
		const radio = panel.document.querySelector(`${form} [data-obs-wcag-radio][value="2.1.1"]`);
		check(description && radio && panel.document.querySelector(`${form} img`)?.getAttribute('src') === fullImage,
			'capturing a problem opens the finding form with the stored picture');
		description.value = 'The menu closes on Tab';
		description.dispatchEvent(new panel.window.Event('input', { bubbles: true }));
		radio.checked = true;
		radio.dispatchEvent(new panel.window.Event('change', { bubbles: true }));
		await settle();
		const saved = clone(panel.storage.session);
		panel.window.close();

		const reopened = boot({ session: saved });
		await settle();
		check(!reopened.document.querySelector(form).hidden
			&& reopened.document.querySelector(`${form} img`).getAttribute('src') === fullImage
			&& reopened.document.querySelector(`${form} textarea`).value === description.value
			&& reopened.document.querySelector(`${form} [data-obs-wcag-radio]:checked`).value === '2.1.1'
			&& reopened.document.querySelector('#guided-observations').hidden,
		'reopening restores the picture, text and criterion in the same form');
		reopened.document.querySelector(`${form} textarea`).dispatchEvent(new reopened.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await settle();
		check(!!reopened.storage.session.problemDraft && !reopened.document.querySelector(form).hidden,
			'Escape keeps the unfinished finding');
		const finish = reopened.document.querySelector('#export-warnings [data-export-act="finish-finding"]');
		reopened.click(finish);
		await settle();
		check(!!finish && reopened.document.activeElement === reopened.document.querySelector(`${form} textarea`),
			'the export names the unfinished finding and leads back to its form');
		reopened.responses['scanner:capture-problem'] = ({ id, area }) => {
			if (id !== 'draft-1' || !area) return { ok: false };
			reopened.storage.session = {
				...reopened.storage.session,
				problemDraft: { ...reopened.storage.session.problemDraft, image: areaImage },
			};
			return { ok: true };
		};
		reopened.click(reopened.document.querySelector(`${form} [data-obs-retake-area="true"]`));
		await settle();
		check(reopened.document.querySelector(`${form} img`).getAttribute('src') === areaImage,
			'the resumed form can replace the screenshot with a selected area');
		reopened.click(reopened.document.querySelector(`${form} [data-obs-log]`));
		await settle();
		check(!reopened.storage.session.problemDraft && reopened.storage.session.findings.some(f => f.screenshot === areaImage
			&& f.wcagCriteria.some(criterion => criterion.wcag === '2.1.1')),
			'saving files the screenshot under the criterion chosen by the auditor and clears the draft');
		reopened.window.close();
	}

	{
		const panel = boot({ session: BASE });
		await settle();
		await panel.moveTo(checkStep('q-p1-alttext-exists'));
		panel.click(panel.document.getElementById('view-tab-scanning'));
		await settle();
		panel.responses['scanner:capture-problem'] = () => {
			panel.storage.session = { ...panel.storage.session, problemDraft: { id: 'scanning-draft', url: PAGE, image: 'data:image/png;base64,AAAA' } };
			return { ok: true };
		};
		panel.click(panel.document.getElementById('guided-log-btn'));
		panel.click(panel.document.getElementById('guided-problem-btn'));
		await settle();
		const form = panel.document.querySelector('#view-scanning #guided-log-form');
		check(form.querySelector('[data-obs-wcag-value]').value === '',
			'Scanning opens the picker without borrowing a criterion from the hidden Guided check');
		const description = form.querySelector('textarea');
		description.value = 'The button has no name';
		description.dispatchEvent(new panel.window.Event('input', { bubbles: true }));
		const save = form.querySelector('[data-obs-log]');
		panel.click(save);
		await settle();
		check(panel.storage.session.findings.length === 0 && panel.document.activeElement === form.querySelector('[data-obs-wcag-filter]'),
			'Scanning requires an explicit criterion before the finding can be filed');
		const radio = form.querySelector('[data-obs-wcag-radio][value="4.1.2"]');
		radio.checked = true;
		radio.dispatchEvent(new panel.window.Event('change', { bubbles: true }));
		panel.click(save);
		await settle();
		check(panel.storage.session.findings.some(f => f.wcagCriteria.some(criterion => criterion.wcag === '4.1.2')),
			'Scanning files the finding against the criterion chosen in the form');
		panel.window.close();
	}

	// ---- The observation log line ------------------------------------------
	{
		const session = clone(BASE);
		session.parked = [{ id: 'obs-1', image: null, url: PAGE, pageTitle: 'Example', stepIndex: 0, stepLabel: 'Setup', note: 'A synthetic observation', at: '2026-01-01T09:00:00Z' }];
		const panel = boot({ session });
		const { window, document, storage, click, text } = panel;
		await settle();
		const radio = document.querySelector('input[data-obs-wcag-radio="obs-1"][value="1.4.3"]');
		radio.checked = true;
		radio.dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.querySelector('button[data-obs-log="obs-1"]'));
		await settle();
		check((storage.session.findings || []).some(f => f.source === 'observation'), 'logging the observation records the finding');
		check(panel.announced() === text('guided.observation.logged') && !ELSEWHERE.test(panel.announced()),
			'the log line names no place in the Scanning view');
		check(!!panel.stepTarget() && document.activeElement === panel.stepTarget(), 'with no observation left, focus goes to the current step');
	}

	// ---- Focus after logging or discarding an observation ------------------
	{
		const session = clone(BASE);
		const observation = (id, note) => ({ id, image: null, url: PAGE, pageTitle: 'Example', stepIndex: 0, stepLabel: 'Setup', note, at: '2026-01-01T09:00:00Z' });
		session.parked = [observation('obs-1', 'First'), observation('obs-2', 'Second'), observation('obs-3', 'Third')];
		const panel = boot({ session });
		const { window, document, click, text } = panel;
		await settle();
		const metaOf = id => document.querySelector(`.guided-observation-item[data-obs-id="${id}"] .guided-observation-meta`);
		const radio = document.querySelector('input[data-obs-wcag-radio="obs-1"][value="1.4.3"]');
		radio.checked = true;
		radio.dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.querySelector('button[data-obs-log="obs-1"]'));
		await settle();
		check(!!metaOf('obs-2') && document.activeElement === metaOf('obs-2') && panel.announced() === text('guided.observation.loggedNext'),
			'logging an observation puts focus on the next one and says it is ready to write up');
		click(document.querySelector('button[data-obs-discard="obs-3"]'));
		await settle();
		click(document.querySelector('button[data-obs-discard-yes="obs-3"]'));
		await settle();
		check(!metaOf('obs-3') && document.activeElement === metaOf('obs-2') && panel.announced() === text('guided.observation.discardedNext'),
			'discarding the last in the list puts focus on the one before it and says it is ready to write up');
		click(document.querySelector('button[data-obs-discard="obs-2"]'));
		await settle();
		click(document.querySelector('button[data-obs-discard-yes="obs-2"]'));
		await settle();
		check(!document.querySelector('.guided-observation-item') && !!panel.stepTarget() && document.activeElement === panel.stepTarget()
			&& panel.announced() === text('guided.observation.discarded'),
			'discarding the only one left puts focus on the current step and says to continue with it');
	}

	// ---- A finding logged from a stage review, and the way to the results --
	{
		const panel = boot({ session: BASE });
		const { document, storage, responses, requests, click, text } = panel;
		responses['scanner:helper-log-finding'] = { ok: true, screenshotCaptured: false };
		await settle();
		const reviewIndex = await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'at');
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-preset]'));
		await settle();
		document.querySelector('#guided-stage-card [data-role="guided-review-capture"]').checked = false;
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-confirm]'));
		await settle();
		const logged = document.querySelector('#guided-stage-card [data-role="guided-review-form"] > .guided-review-logged');
		const results = logged && logged.querySelector('button[data-guided-review-results]');
		check(!!logged && logged.querySelector('.helper-note').textContent === text('guided.review.logged')
			&& !document.querySelector('#guided-stage-card button[data-guided-review-log-confirm]'),
			'logging from a stage review puts what happened in the form’s place');
		check(!!results && results.textContent.trim() === text('guided.review.toResults') && document.activeElement === results,
			'the confirmation offers the way to the results, with focus on it');
		check(panel.announced() === `${text('guided.review.logged')} ${text('guided.review.loggedNext', { action: text('guided.review.toResults') })}`,
			'the line said names the finding and the action that shows it');
		// The worker records the finding, and its write draws the step again.
		const sent = requests.find(message => message.type === 'scanner:helper-log-finding');
		const recorded = clone(storage.session);
		recorded.findings = (recorded.findings || []).concat(sent ? [sent.finding] : []);
		await panel.foreignWrite(recorded);
		const again = document.querySelector('#guided-stage-card button[data-guided-review-results]');
		check(!!again && document.activeElement === again, 'the worker’s write keeps the confirmation, with focus on its way to the results');
		click(again);
		await settle();
		const toggle = document.querySelector('h2[data-section-heading="results"]');
		const back = document.querySelector('#results-body > .scan-actions:first-child > button[data-guided-route-back]');
		check(storage.panelSettings.panelView === 'scanning' && document.activeElement === toggle,
			'the way to the results opens the Scanning view with focus on the results heading');
		check(!!back && back.textContent.trim() === text('guided.route.back') && panel.ways().length === 1,
			'the results open with Back to the guided audit');
		check(!!back && panel.nextTabStop(toggle) === back, 'the first Tab press from the heading reaches Back to the guided audit');
		click(back);
		await settle();
		const heading = document.querySelector('#guided-stage-card .guided-step-heading');
		check(storage.panelSettings.panelView === 'guided' && storage.session.guided.planIndex === reviewIndex && document.activeElement === heading,
			'Back to the guided audit returns to the review with focus on its heading');
		check(!document.querySelector('#guided-stage-card .guided-review-logged') && !!document.querySelector('#guided-stage-card button[data-guided-review-log-preset]'),
			'once its way is used the confirmation goes, and the review offers Log a finding again');
	}

	// ---- A description being edited when a write from elsewhere draws the step again
	{
		const panel = boot({ session: BASE });
		const { window, document, storage, responses, requests, click } = panel;
		responses['scanner:helper-log-finding'] = { ok: true, screenshotCaptured: false };
		await settle();
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'at');
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-preset]'));
		await settle();
		const field = () => document.querySelector('#guided-stage-card [data-role="guided-review-desc"]');
		const draft = 'A description the auditor is still writing.';
		const before = field();
		if (before) {
			before.focus();
			before.value = draft;
			before.dispatchEvent(new window.Event('input', { bubbles: true }));
			before.setSelectionRange(2, 13);
		}
		await panel.foreignWrite(storage.session);
		const after = field();
		check(!!before && !!after && after !== before && after.value === draft,
			'a write from another tab draws the log form again with the description as edited');
		check(!!after && document.activeElement === after && after.selectionStart === 2 && after.selectionEnd === 13,
			'with focus and the selection where the auditor left them');
		const capture = document.querySelector('#guided-stage-card [data-role="guided-review-capture"]');
		if (capture) capture.checked = false;
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-confirm]'));
		await settle();
		const sent = requests.find(message => message.type === 'scanner:helper-log-finding');
		check(!!sent && sent.finding.description === draft, 'logging the finding records the edited description');
	}

	// ---- The AT review before anything is collected ------------------------
	{
		const panel = boot({ session: BASE });
		const { window, document, responses, requests, click } = panel;
		await settle();
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'at');
		const review = document.querySelector('#guided-stage-card .guided-step-review');
		const notes = review ? Array.from(review.querySelectorAll('.empty-note')) : [];
		const below = notes[0] && notes[0].nextElementSibling;
		const collect = below && below.querySelector('button');
		check(notes.length === 1 && notes[0].textContent === window.ScannerGuided.stageStream('at').review.emptyNote,
			'the AT review shows its empty note once before anything is collected');
		check(!!collect && collect.matches('button[data-guided-structure-collect]'), 'the collect the note asks for sits directly below it');
		check(!ELSEWHERE.test(review.textContent), 'the review names no place in the Scanning view');
		responses['helper:structure-collect'] = {
			ok: true,
			headings: [{ level: 1, text: 'Example', selector: 'h1' }],
			landmarks: [{ selector: 'main', role: 'main', label: '', order: 1 }],
			analysis: { outline: [{ level: 1, text: 'Example', selector: 'h1', hidden: false, flags: [] }], pageFlags: [], landmarkFlags: [] },
		};
		click(collect);
		await settle();
		check(requests.some(message => message.type === 'scanner:helper-inspect' && message.helperId === 'structure' && message.command === 'helper:structure-collect'),
			'the collect is the structure helper’s own');
		const after = document.querySelector('#guided-stage-card .guided-step-review');
		const collectAgain = after.querySelector('button[data-guided-structure-collect]');
		const numbersIn = value => JSON.stringify(String(value).match(/\d+/g) || []);
		check(!after.querySelector('.empty-note') && Array.from(after.querySelectorAll('p')).some(node => numbersIn(node.textContent) === numbersIn('1 1')),
			'once collected, the evidence takes the note’s place');
		check(numbersIn(panel.announced()) === numbersIn('1 1') && document.activeElement === collectAgain,
			'the collect says what it found, with focus back on the collect');
		check(document.querySelector('#helper-structure [data-role="helper-results"]').textContent.trim() !== '',
			'the helper card shows the same collect');
	}

	// ---- Multiple ways on a page with no scan ------------------------------
	{
		const session = clone(BASE);
		session.pages[PAGE].consistency = { title: 'Example', ways: { navigation: 1, search: true } };
		const panel = boot({ session });
		const { window, responses, text } = panel;
		const title = window.ScannerHelpers.helperById('multipleWays').title;
		const notAdded = text('guided.ways.notScanned', { line: '' }).trim();
		responses['multiple-ways'] = { ok: true, page: 'not-scanned', analysis: window.eval(`ScannerHelpers.analyseMultipleWays(${JSON.stringify(session.pages)})`) };
		await settle();
		await panel.moveTo(checkStep('q-p5-multiple-ways'));
		const said = panel.announced();
		const launch = panel.launchFor('multipleWays');
		const action = launch ? launch.textContent.trim() : '';
		check(said.startsWith(`${title}: `) && /\b1\b/.test(said.slice(title.length).split(notAdded)[0]) && said.includes(` ${notAdded} `) && said.endsWith(` ${text('guided.autoArm.list', { action })}`),
			'on its check, a page with no scan is said after the helper’s name and the sample’s result, before the launch');
		check(!said.includes('Add this page') && !ELSEWHERE.test(said), 'the line names no control the walkthrough does not offer');
	}
	{
		const panel = boot({ session: BASE });
		const { window, responses, text } = panel;
		const title = window.ScannerHelpers.helperById('multipleWays').title;
		const notAdded = text('guided.ways.notScanned', { line: '' }).trim();
		responses['multiple-ways'] = { ok: true, page: 'not-scanned', analysis: window.eval(`ScannerHelpers.analyseMultipleWays(${JSON.stringify(BASE.pages)})`) };
		await settle();
		await panel.moveTo(checkStep('q-p5-multiple-ways'));
		const said = panel.announced();
		check(said.startsWith(`${title}: `) && said.endsWith(` ${notAdded}`) && !said.includes('Add this page'),
			'with no page recorded, the line ends at what was not added');
	}

	// ---- The advisory readings in each view, their lines, and Settings -----
	{
		const aiConfig = {
			enabled: true,
			baseUrl: 'http://127.0.0.1:1/v1',
			model: 'test-model',
			apiKey: 'test-key',
			keyOrigin: 'http://127.0.0.1:1',
			coach: true,
			pixelsEnabled: true,
			features: { 'alt-text-vision-check': true, 'page-language-check': true, 'sensory-instruction-check': true },
		};
		const panel = boot({ session: BASE, aiConfig });
		const { window, document, storage, responses, requests, click, text, message } = panel;
		let answer = null;
		responses['scanner:ai-run'] = () => answer;
		await settle();
		const VISION = 'alt-text-vision-check';
		const LANGUAGE = 'page-language-check';
		const SENSORY = 'sensory-instruction-check';
		const CARD = '#guided-stage-card';
		const SCANNING = '#ai-advisory-row';
		const FOLLOWING = window.Node.DOCUMENT_POSITION_FOLLOWING;
		const movedAgain = text('ai.vision.movedAgain', { action: text('ai.advisory.action.altTextVision') });
		const rowIn = host => document.querySelector(`${host} .ai-advisory-row`);
		const buttonIn = (host, feature) => document.querySelector(`${host} button[data-ai-advisory="${feature}"]`);
		const lineIn = host => {
			const status = document.querySelector(`${host} [data-role="ai-advisory-status"]`);
			return status ? status.textContent : null;
		};
		// The auditor presses a reading's button, so focus is on it.
		const run = async (host, feature, response) => {
			answer = response;
			const button = buttonIn(host, feature);
			if (button) button.focus();
			click(button);
			await settle();
			return lineIn(host);
		};

		// The walkthrough's row opens the Page scan stage.
		const pageScanCheck = step => step.kind === 'check' && step.stageId === 'page-scan';
		await panel.moveTo(pageScanCheck);
		const first = panel.currentStep().questionId;
		let row = rowIn(CARD);
		const question = document.getElementById(`guided-q-${first}`);
		check(!!row && !row.open && row.querySelector(':scope > summary').textContent.trim() === text('ai.advisory.heading'),
			'the first Page scan check offers the advisory readings as one closed line');
		check(!!row && !!question && !!(question.compareDocumentPosition(row) & FOLLOWING), 'the line follows the check’s question');
		const offered = row ? Array.from(row.querySelectorAll('button[data-ai-advisory]')) : [];
		check(offered.map(button => button.dataset.aiAdvisory).sort().join() === [VISION, LANGUAGE, SENSORY].sort().join()
			&& offered.every(button => button.classList.contains('ai-trigger') && !button.classList.contains('btn-primary')),
			'each reading switched on is its own secondary button, the image reading among them');
		check(!!row && row.querySelector('.hint-text').textContent === text('ai.advisory.hintGuided') && !ELSEWHERE.test(row.textContent),
			'it says each answer arrives on its own check, and names no place in the Scanning view');
		await panel.moveTo(step => pageScanCheck(step) && step.questionId !== first);
		check(!document.querySelector(`${CARD} button[data-ai-advisory]`), 'the later Page scan checks do not repeat it');
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'content');
		check(!document.querySelector(`${CARD} button[data-ai-advisory]`), 'and the Docs & site review no longer holds it');
		await panel.moveTo(pageScanCheck);
		row = rowIn(CARD);
		row.open = true;
		await settle();

		let said = await run(CARD, VISION, { ok: true, added: 2, askedCount: 2, readings: [] });
		check(said.includes(text('ai.vision.addedGuided', { count: 2 })) && !ELSEWHERE.test(said),
			'the image reading’s readings are named on the checks they belong to');
		said = await run(CARD, VISION, { ok: true, added: 1, askedCount: 1, readings: [] });
		check(said.includes(text('ai.vision.addedOneGuided')) && !ELSEWHERE.test(said), 'and one reading on the check it belongs to');
		said = await run(CARD, VISION, { ok: false, reason: 'all-read' });
		check(said === text('ai.run.allReadGuided') && !ELSEWHERE.test(said), 'a page read already says its readings are on their checks');
		said = await run(CARD, VISION, { ok: true, added: 0, askedCount: 1, moved: true, readings: [] });
		check(said.includes(movedAgain) && !said.includes(text('ai.vision.moved')) && !ELSEWHERE.test(said),
			'a reading the tab moved away from names the reading’s own button, not a scan');
		said = await run(CARD, SENSORY, { ok: true, added: 3 });
		check(said === text('ai.advisory.addedGuided', { count: 3 }) && !ELSEWHERE.test(said), 'a second opinion’s suggestions are named on their checks');
		said = await run(CARD, SENSORY, { ok: true, added: 1 });
		check(said === text('ai.advisory.addedOneGuided') && !ELSEWHERE.test(said),
			'and one suggestion is named in the singular, on the check it belongs to');
		said = await run(CARD, LANGUAGE, { ok: true, reading: { declared: 'en', detected: 'fr' } });
		check(said === text('ai.pageLanguage.mismatchGuided', { declared: 'en', detected: 'fr' }) && !ELSEWHERE.test(said),
			'a language mismatch names the check its manual check waits on');

		// A session write from elsewhere draws the card again.
		const pressed = document.activeElement;
		await panel.foreignWrite(storage.session);
		check(!pressed.isConnected && rowIn(CARD).open && lineIn(CARD) === said,
			'a session write from elsewhere keeps the row open and its line');
		check(document.activeElement === buttonIn(CARD, LANGUAGE), 'with focus on the reading the auditor pressed');
		rowIn(CARD).querySelector(':scope > summary').focus();
		await panel.foreignWrite(storage.session);
		check(document.activeElement === rowIn(CARD).querySelector(':scope > summary'), 'or on the row’s own line, where focus was');

		// A running image reading: its progress, its Stop and its end.
		let finish = null;
		responses['scanner:ai-run'] = () => new Promise(resolve => { finish = resolve; });
		buttonIn(CARD, VISION).focus();
		click(buttonIn(CARD, VISION));
		await settle();
		const stopIn = host => document.querySelector(`${host} button[data-ai-vision-cancel]`);
		check(!!stopIn(CARD) && !stopIn(CARD).hidden && !!stopIn(SCANNING) && stopIn(SCANNING).hidden,
			'a running image reading shows Stop on the row it started from, and only there');
		message({ type: 'scanner:ai-vision-progress', done: 1, total: 3 });
		const progress = text('ai.vision.progress', { current: 2, total: 3 });
		check(lineIn(CARD) === progress, 'its progress shows on that row');
		// The worker records each reading as it goes, and each write draws
		// the card again.
		stopIn(CARD).focus();
		await panel.foreignWrite(storage.session);
		check(!stopIn(CARD).hidden && document.activeElement === stopIn(CARD) && lineIn(CARD) === progress,
			'a session write while it runs keeps Stop, its line and focus on Stop');
		const cancels = () => requests.filter(m => m.type === 'scanner:ai-vision-cancel').length;
		const cancelsBefore = cancels();
		click(stopIn(CARD));
		await settle();
		check(lineIn(CARD) === text('ai.vision.stopping') && cancels() === cancelsBefore + 1,
			'Stop says the reading is stopping and asks the worker to stop');
		check(stopIn(CARD).getAttribute('aria-disabled') === 'true' && !stopIn(CARD).disabled && document.activeElement === stopIn(CARD),
			'while the reading stops, Stop is marked unavailable and keeps focus');
		message({ type: 'scanner:ai-vision-progress', done: 2, total: 3 });
		check(lineIn(CARD) === text('ai.vision.stopping'), 'a progress report after Stop leaves “Stopping…” on the line');
		click(stopIn(CARD));
		await settle();
		check(cancels() === cancelsBefore + 1 && lineIn(CARD) === text('ai.vision.stopping'),
			'a second press on the unavailable Stop asks for nothing more');
		await panel.foreignWrite(storage.session);
		check(!stopIn(CARD).hidden && stopIn(CARD).getAttribute('aria-disabled') === 'true' && document.activeElement === stopIn(CARD)
			&& lineIn(CARD) === text('ai.vision.stopping'),
			'a session write while it stops keeps Stop unavailable, its focus and its line');
		finish({ ok: true, cancelled: true, askedCount: 1, added: 0, readings: [], remaining: 4, cap: 5 });
		await settle();
		check(stopIn(CARD).hidden && !stopIn(CARD).hasAttribute('aria-disabled') && document.activeElement === buttonIn(CARD, VISION)
			&& lineIn(CARD).startsWith(text('ai.vision.stoppedOne')),
			'once it stops, Stop goes, the line says so, and focus returns to the reading’s button');
		responses['scanner:ai-run'] = () => answer;

		// The AT-safe line names the switch beside the step.
		const atSafe = clone(storage.session);
		atSafe.guided.atSafe = true;
		await panel.foreignWrite(atSafe);
		const off = document.querySelector('#guided-atsafe button[data-guided-atsafe="off"]');
		said = await run(CARD, LANGUAGE, { ok: false, reason: 'at-safe' });
		check(said === text('ai.run.atSafeGuided') && !!off && said.includes(`“${off.textContent.trim()}”`) && !ELSEWHERE.test(said),
			'in the walkthrough, AT-safe mode names its own switch above the step');
		const guidedLine = said;
		atSafe.guided.atSafe = false;
		await panel.foreignWrite(atSafe);

		// The Scanning view's row, beside the results: its toggle sits in the
		// Results heading row, outside the heading, and its panel below the
		// heading, above the results list.
		click(document.getElementById('view-tab-scanning'));
		await settle();
		const scanRow = rowIn(SCANNING);
		const scanToggle = document.querySelector('#results-region .section-heading-row > #ai-reading-toggle-host > button[data-ai-reading-toggle]');
		const resultsHeading = document.querySelector('h2[data-section-heading="results"]');
		check(!!scanRow && scanRow.hidden && !!scanRow.closest('#results-body')
			&& !!scanToggle && scanToggle.getAttribute('aria-expanded') === 'false' && scanToggle.getAttribute('aria-controls') === scanRow.id
			&& !!resultsHeading && !resultsHeading.contains(scanToggle) && !resultsHeading.querySelector('button')
			&& !!(document.getElementById('scan-btn').compareDocumentPosition(scanRow) & FOLLOWING)
			&& !!(scanRow.compareDocumentPosition(document.getElementById('results-list')) & FOLLOWING),
			'the Scanning view offers the same readings as one closed line, above the results and after Scan this page');
		check(!!scanToggle && scanToggle.textContent.trim() === text('ai.reading.heading'),
			'with no readings yet, the toggle names the AI reading without a count');
		check(!!scanRow && scanRow.querySelector('.hint-text').textContent === text('ai.advisory.hint'),
			'there it says each answer arrives under Manual checks suggested');
		click(scanToggle);
		await settle();
		check(!scanRow.hidden && scanToggle.getAttribute('aria-expanded') === 'true', 'the toggle opens the AI reading below the heading');
		said = await run(SCANNING, SENSORY, { ok: true, added: 3 });
		check(said === text('ai.advisory.added', { count: 3 }), 'its suggestions are named under Manual checks suggested');
		said = await run(SCANNING, SENSORY, { ok: true, added: 1 });
		check(said === text('ai.advisory.addedOne'), 'and one suggestion in the singular');
		said = await run(SCANNING, LANGUAGE, { ok: true, reading: { declared: 'en', detected: 'fr' } });
		check(said === text('ai.pageLanguage.mismatch', { declared: 'en', detected: 'fr' }), 'and so is a language mismatch');
		said = await run(SCANNING, VISION, { ok: true, added: 2, askedCount: 2, readings: [] });
		check(said.includes(text('ai.vision.added', { count: 2 })), 'and the image reading’s readings');
		said = await run(SCANNING, VISION, { ok: false, reason: 'all-read' });
		check(said === text('ai.run.allRead'), 'and a page read already');
		said = await run(SCANNING, VISION, { ok: true, added: 0, askedCount: 1, moved: true, readings: [] });
		check(said.includes(movedAgain) && !said.includes(text('ai.vision.moved')), 'a reading the tab moved away from names the reading’s own button here too');
		said = await run(SCANNING, LANGUAGE, { ok: false, reason: 'at-safe' });
		const guidedTab = document.getElementById('view-tab-guided').textContent.trim();
		check(said === text('ai.run.atSafe') && said.includes(guidedTab) && said.includes(`“${off ? off.textContent.trim() : ''}”`),
			'in the Scanning view, AT-safe mode names the tab its switch is on, and the switch');
		check(lineIn(CARD) === guidedLine, 'each view’s row keeps its own line');
		const drawn = rowIn(SCANNING);
		await panel.foreignWrite(storage.session);
		check(rowIn(SCANNING) === drawn && lineIn(SCANNING) === said && document.activeElement === buttonIn(SCANNING, LANGUAGE),
			'a session write leaves the Scanning view’s row, its line and focus as they were');

		// The toggle counts the readings the audit holds, each element read
		// one note, and stays where it was.
		const withReadings = clone(storage.session);
		withReadings.findings = (withReadings.findings || []).concat([{
			id: 'ai-reading-1', status: 'needsReview', ruleId: Object.values(window.ScannerAiScanner.RULE_IDS)[0],
			pageUrl: PAGE, pageTitle: 'Example', description: 'Read.', wcag: '3.1.1', wcagCriteria: [{ wcag: '3.1.1', wcagText: 'Language of Page' }],
			elements: [{ summary: 'First note.' }, { summary: 'Second note.' }],
		}]);
		await panel.foreignWrite(withReadings);
		const countedToggle = document.querySelector('#ai-reading-toggle-host > button[data-ai-reading-toggle]');
		check(countedToggle === scanToggle && countedToggle.textContent.trim() === text('ai.reading.toggle', { count: text('ai.reading.count', { count: 2 }) })
			&& countedToggle.getAttribute('aria-expanded') === 'true' && !rowIn(SCANNING).hidden,
			'with readings held, the toggle names their count and the open panel stays open');
		click(countedToggle);
		await settle();
		check(rowIn(SCANNING).hidden && countedToggle.getAttribute('aria-expanded') === 'false', 'the toggle closes the AI reading again');
		await panel.foreignWrite(storage.session);
		check(rowIn(SCANNING).hidden && countedToggle.getAttribute('aria-expanded') === 'false', 'a session write keeps it closed');
		click(countedToggle);
		await settle();

		// The reading that follows a scan says to scan again.
		message({ type: 'scanner:ai-vision-auto', phase: 'start' });
		message({ type: 'scanner:ai-vision-auto', phase: 'done', response: { ok: true, askedCount: 1, added: 0, moved: true, readings: [], remaining: 0, cap: 5 } });
		const autoLine = document.getElementById('ai-vision-auto-status').textContent;
		check(autoLine.includes(text('ai.vision.moved')) && !autoLine.includes(movedAgain),
			'the reading that follows a scan says to scan the page again');

		const hint = () => document.getElementById('ai-vision-auto-hint').textContent;
		click(document.getElementById('view-tab-guided'));
		await settle();
		click(document.getElementById('settings-btn'));
		await settle();
		check(hint() === text('ai.panel.vision.autoHintGuided') && !ELSEWHERE.test(hint()),
			'Settings opened over the walkthrough says suggested checks wait on their checks');
		click(document.getElementById('settings-close-btn'));
		await settle();
		click(document.getElementById('view-tab-scanning'));
		await settle();
		click(document.getElementById('settings-btn'));
		await settle();
		check(hint() === text('ai.panel.vision.autoHint'), 'opened over the Scanning view, it names Manual checks suggested');
		click(document.getElementById('settings-close-btn'));
		await settle();
	}

	// ---- The forms and content reviews before the scan ---------------------
	// A sample with a page still to scan: scanning can still add what each
	// review is missing.
	const SECOND = 'https://example.test/two';
	const PART_SCANNED = Object.assign(clone(BASE), { samplePlan: BASE.samplePlan.concat([{ id: 'sp-2', url: SECOND, name: 'Two' }]) });
	for (const stageId of ['forms', 'content']) {
		const panel = boot({ session: PART_SCANNED });
		const { window, document, storage, click } = panel;
		await settle();
		const reviewIndex = await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === stageId);
		const review = document.querySelector('#guided-stage-card .guided-step-review');
		const notes = review ? Array.from(review.querySelectorAll('.empty-note')) : [];
		const below = notes[0] && notes[0].nextElementSibling;
		const route = below && below.querySelector('button[data-guided-open-scanning]');
		check(notes.length === 1 && notes[0].textContent === window.ScannerGuided.stageStream(stageId).review.emptyNote,
			`the ${stageId} review shows its empty note once before the scan`);
		check(!!route && below.firstElementChild === route, `the way to the scan sits directly below the ${stageId} note`);
		click(route);
		await settle();
		const toggle = document.querySelector('h2[data-section-heading="session"]');
		const back = document.querySelector('#session-body > .scan-actions:first-child > button[data-guided-route-back]');
		check(storage.panelSettings.panelView === 'scanning' && document.activeElement === toggle && !!back && panel.ways().length === 1,
			`it opens Sample pages with Back to the guided audit, from the ${stageId} review`);
		click(back);
		await settle();
		check(storage.panelSettings.panelView === 'guided' && storage.session.guided.planIndex === reviewIndex
			&& document.activeElement === document.querySelector('#guided-stage-card .guided-step-heading'),
			`Back returns to the ${stageId} review with focus on its heading`);
	}

	// Every sample page scanned and none with forms: scanning again finds
	// none, so the note offers no way to the scan.
	{
		const panel = boot({ session: BASE });
		const { window, document } = panel;
		await settle();
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'forms');
		const review = document.querySelector('#guided-stage-card .guided-step-review');
		const notes = review ? Array.from(review.querySelectorAll('.empty-note')) : [];
		const stream = window.ScannerGuided.stageStream('forms');
		check(notes.length === 1 && notes[0].textContent === stream.review.scannedNote && notes[0].textContent !== stream.review.emptyNote,
			'with every sample page scanned and no forms on them, the forms review says so and to answer from testing');
		check(!!review && !review.querySelector('button[data-guided-open-scanning]'), 'and offers no way to the scan');
	}

	// A sample of fewer than two pages leaves nothing to compare, scanned or
	// not, so the content review names that and the way to add pages.
	for (const [label, session] of [
		['a scanned one-page sample', BASE],
		['an unscanned one-page sample', Object.assign(clone(BASE), { pages: {} })],
	]) {
		const panel = boot({ session });
		const { window, document, storage, click } = panel;
		await settle();
		const reviewIndex = await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'content');
		const review = document.querySelector('#guided-stage-card .guided-step-review');
		const notes = review ? Array.from(review.querySelectorAll('.empty-note')) : [];
		const below = notes[0] && notes[0].nextElementSibling;
		const route = below && below.querySelector('button[data-guided-open-scanning]');
		check(notes.length === 1 && notes[0].textContent === window.ScannerGuided.stageStream('content').review.smallSampleNote,
			`with ${label}, the content review says the sample has too few pages to compare`);
		check(!!route && below.firstElementChild === route && route.textContent.trim() !== ''
			&& review.querySelectorAll('button[data-guided-open-scanning]').length === 1,
			`with ${label}, the way to build the sample sits directly below it, and no way to the scan`);
		click(route);
		await settle();
		const back = document.querySelector('#session-body > .scan-actions:first-child > button[data-guided-route-back]');
		check(storage.panelSettings.panelView === 'scanning' && !!back && panel.ways().length === 1,
			`with ${label}, it opens Sample pages with Back to the guided audit`);
		click(back);
		await settle();
		check(storage.panelSettings.panelView === 'guided' && storage.session.guided.planIndex === reviewIndex,
			`with ${label}, Back returns to the content review`);
	}

	// ---- The page-title flags on their check -------------------------------
	{
		const SECOND = 'https://example.test/about';
		const session = clone(BASE);
		session.samplePlan.push({ id: 'sp-2', url: SECOND, name: 'About' });
		session.pages[PAGE].consistency = { title: 'Example', navs: [['Home', 'About']] };
		session.pages[SECOND] = { url: SECOND, title: 'Example', elementTypes: [], consistency: { title: 'Example', navs: [['Home', 'About']] } };
		const panel = boot({ session });
		const { window, document, storage, responses, click, text } = panel;
		responses['scanner:helper-log-finding'] = { ok: true, screenshotCaptured: false };
		await settle();
		const analysis = window.ScannerConsistency.analyseConsistency(storage.session.pages);
		check(analysis.flags.length === 1 && analysis.flags[0].type === 'duplicate-title', 'the sample shares one title and nothing else');
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'content');
		let review = document.querySelector('#guided-stage-card .guided-step-review');
		const consistencyTitle = window.ScannerHelpers.helperById('consistency').title;
		const clean = review ? Array.from(review.querySelectorAll('p')).find(node => node.textContent.startsWith(`${consistencyTitle}:`)) : null;
		check(!!review && !review.querySelector('button[data-guided-review-log-consistency]')
			&& !!clean && !clean.classList.contains('helper-warning') && /\b2\b/.test(clean.textContent) && !/title/i.test(clean.textContent),
			'the Docs & site review shows no title flag, and its clean line names no titles');
		const titleIndex = await panel.moveTo(checkStep('q-p1-page-title'));
		const evidence = document.querySelector('#guided-stage-card details.guided-title-evidence');
		const questionCard = document.getElementById('guided-q-q-p1-page-title');
		check(!!evidence && !evidence.open && JSON.stringify(evidence.querySelector(':scope > summary').textContent.match(/\d+/g)) === JSON.stringify(['1', '2']),
			'the page-title check counts its flags on one closed line');
		const suggested = document.querySelector('#guided-stage-card details.guided-manual-checks');
		check(!!evidence && !!questionCard && !!(questionCard.compareDocumentPosition(evidence) & window.Node.DOCUMENT_POSITION_FOLLOWING)
			&& !questionCard.contains(evidence)
			&& (!suggested || !!(evidence.compareDocumentPosition(suggested) & window.Node.DOCUMENT_POSITION_FOLLOWING)),
			'below the question they bear on, as its evidence, before any suggested items');
		const log = evidence && evidence.querySelector('button[data-guided-review-log-consistency="0"]');
		check(!!log && evidence.textContent.includes(analysis.flags[0].message), 'the flag shows with its own Log a finding');
		evidence.open = true;
		await settle();
		log.focus();
		click(log);
		await settle();
		const field = () => document.querySelector('#guided-stage-card [data-role="guided-review-desc"]');
		check(!!field() && document.activeElement === field() && field().value.includes(analysis.flags[0].message),
			'Log a finding opens the form on the check, prefilled with the flag');
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-cancel]'));
		await settle();
		check(!field() && document.activeElement === log, 'Cancel closes it with focus back on the flag’s Log a finding');
		click(log);
		await settle();
		document.querySelector('#guided-stage-card details.guided-title-evidence').open = false;
		await settle();
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-cancel]'));
		await settle();
		check(document.activeElement === document.querySelector('#guided-stage-card details.guided-title-evidence > summary'),
			'with the flags folded, Cancel puts focus on their line');
		document.querySelector('#guided-stage-card details.guided-title-evidence').open = true;
		await settle();
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-consistency="0"]'));
		await settle();
		await panel.moveTo(step => step.kind === 'check' && step.stageId === 'page-scan' && step.questionId !== 'q-p1-page-title');
		await panel.moveTo(checkStep('q-p1-page-title'));
		check(!field() && document.querySelector('#guided-stage-card details.guided-title-evidence').open,
			'a form left open goes once the walkthrough moves to another check, and the flags stay as the auditor left them');
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-consistency="0"]'));
		await settle();
		document.querySelector('#guided-stage-card [data-role="guided-review-capture"]').checked = false;
		click(document.querySelector('#guided-stage-card button[data-guided-review-log-confirm]'));
		await settle();
		const results = document.querySelector('#guided-stage-card .guided-review-logged button[data-guided-review-results]');
		check(!!results && document.activeElement === results && storage.session.guided.planIndex === titleIndex,
			'logging from the check puts the confirmation in the form’s place, with focus on its way to the results');
		await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'content');
		review = document.querySelector('#guided-stage-card .guided-step-review');
		check(!!review && !review.querySelector('.guided-review-logged'), 'the confirmation stays with the check it was logged on');

		// A navigation difference stays with the review, under its index in
		// the whole analysis.
		const nav = clone(storage.session);
		nav.pages[SECOND].consistency.navs = [['Home', 'Contact']];
		await panel.foreignWrite(nav);
		review = document.querySelector('#guided-stage-card .guided-step-review');
		const navLog = review && review.querySelector('button[data-guided-review-log-consistency]');
		const navCount = review && review.querySelector('p.helper-warning');
		check(!!navLog && navLog.dataset.guidedReviewLogConsistency === '1'
			&& !!navCount && JSON.stringify(navCount.textContent.match(/\d+/g)) === JSON.stringify(['1', '2'])
			&& review.querySelectorAll('[data-role="guided-consistency-flags"] > li').length === 1,
			'the review shows the navigation flag alone, counted alone, under its index in the whole analysis');
		click(navLog);
		await settle();
		check(!!field() && field().value.includes(window.ScannerConsistency.analyseConsistency(nav.pages).flags[1].message),
			'and its Log a finding prefills that flag');
	}

	// ---- The eyedropper's picker refusing to open, with and without the way back
	{
		const panel = boot({
			session: BASE,
			// The picker exists and refuses to open, as on Linux under Wayland.
			prepare: window => {
				window.EyeDropper = function () {
					return { open: () => Promise.reject(new window.DOMException('EyeDropper is not available.', 'OperationError')) };
				};
			},
		});
		const { document, click, text } = panel;
		await settle();
		await panel.moveTo(checkStep(CONTRAST_Q));
		click(panel.launchFor('contrastEyedropper'));
		await settle();
		const card = document.getElementById('helper-contrastEyedropper');
		const status = () => card.querySelector('[data-role="helper-status"]').textContent;
		click(card.querySelector('button[data-helper-act="eyedrop-fg"]'));
		await settle();
		check(status() === text('helper.eyedropper.noPickerRoute') && !ELSEWHERE.test(status()),
			'opened from the walkthrough, a picker that cannot open names the fields alone');
		click(panel.toolHide());
		await settle();
		click(document.getElementById('view-tab-scanning'));
		await settle();
		click(card.querySelector('button[data-helper-act="eyedrop-fg"]'));
		await settle();
		check(status() === text('helper.eyedropper.noPicker'), 'opened in the Scanning view, it also names Measure contrast');
	}

	// ---- A page touch refused under AT-safe mode, in the words of each view --
	{
		const AT_SAFE = Object.assign(clone(BASE), { findings: [CONTRAST_ITEM] });
		AT_SAFE.guided.atSafe = true;
		// The worker refuses with its reason; the panel shows its own line in
		// place of whatever the worker said.
		const REFUSAL = { ok: false, error: 'Refused.', reason: 'at-safe' };
		let offLabel = '';
		{
			const panel = boot({ session: AT_SAFE });
			const { window, document, storage, responses, click, text } = panel;
			responses['helper:structure-collect'] = REFUSAL;
			responses['scanner:recapture'] = REFUSAL;
			await settle();
			await panel.moveTo(step => step.kind === 'stage-review' && step.stageId === 'at');
			const off = document.querySelector('#guided-atsafe button[data-guided-atsafe="off"]');
			offLabel = off ? off.textContent.trim() : '';
			click(document.querySelector('#guided-stage-card button[data-guided-structure-collect]'));
			await settle();
			const status = () => document.getElementById('guided-stage-status').textContent;
			check(status() === text('error.atSafeGuided'), 'a collect refused on a step says AT-safe mode is on and how to turn it off');
			check(!!off && status().includes(`“${offLabel}”`) && !ELSEWHERE.test(status())
				&& !!(off.compareDocumentPosition(document.getElementById('guided-stage-card')) & window.Node.DOCUMENT_POSITION_FOLLOWING),
				'naming the control that sits above the step, and no place in the Scanning view');
			document.getElementById('guided-stage-status').textContent = '';
			panel.message({ type: 'guided:command', ok: false, error: 'Refused.', reason: 'at-safe' });
			await settle();
			check(status() === text('error.atSafeGuided'), 'a shortcut the worker refuses says the same');
			// Confirming a manual check as a finding asks for its screenshot,
			// and the finding keeps the reason the capture was refused.
			await panel.moveTo(checkStep(CONTRAST_Q));
			const confirm = document.querySelector(`#guided-stage-card input[type="radio"][name="gres-${CONTRAST_Q}-nr-contrast"][value="finding"]`);
			if (confirm) {
				confirm.checked = true;
				confirm.dispatchEvent(new window.Event('change', { bubbles: true }));
			}
			await settle();
			const stored = storage.session.findings.find(finding => finding.id === 'nr-contrast');
			check(!!confirm && !!stored && stored.screenshotReason === text('screenshot.atSafe'),
				'a screenshot refused when a finding is confirmed records that AT-safe mode was on, in words for any view');
			// A confirmed check leaves the step; its line stays in the review list.
			const line = document.querySelector('#review-list [data-finding-id="nr-contrast"] [data-role="review-status"]');
			check(!!line && line.textContent.includes(text('screenshot.atSafe')), 'and the finding’s status line shows it');
		}
		{
			const panel = boot({ session: AT_SAFE });
			const { document, storage, responses, click, text } = panel;
			responses['scanner:scan-active-tab'] = REFUSAL;
			await settle();
			// A session with a sample opens on the guided audit.
			click(document.getElementById('view-tab-scanning'));
			await settle();
			click(document.getElementById('scan-btn'));
			await settle();
			const tab = document.getElementById('view-tab-guided').textContent.trim();
			check(storage.panelSettings.panelView === 'scanning'
				&& document.getElementById('scan-status').textContent === text('scan.status.problem', { error: text('error.atSafe') }),
				'a scan refused in the Scanning view says AT-safe mode is on and how to turn it off');
			check(!!offLabel && !!tab && text('error.atSafe').includes(tab) && text('error.atSafe').includes(offLabel),
				'naming the tab the control is on and the control');
		}
	}

	// ---- The extension README names every helper a check can open ----------
	{
		const panel = boot({ session: BASE });
		const { ScannerHelpers, ScannerGuided } = panel.window;
		const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\s+/g, ' ');
		const guided = readme.slice(readme.indexOf('## Guided audit'));
		const offer = guided.slice(guided.indexOf('Where a manual test tool covers the check'));
		const sentence = offer.slice(0, offer.indexOf('. ') + 1);
		const order = ScannerHelpers.HELPER_ORDER;
		const titles = order.map(id => ScannerHelpers.helperById(id).title);
		check(JSON.stringify(Array.from(sentence.matchAll(/\*\*([^*]+)\*\*/g), match => match[1])) === JSON.stringify(titles),
			'the README’s guided audit names every helper a check can open, in the panel’s order');
		// A check offers the first helper in that order that claims it.
		const helpers = order.map(id => ScannerHelpers.helperById(id));
		const offered = new Set();
		helpers.forEach(def => (def.questions || []).forEach(questionId => {
			const first = helpers.find(other => (other.questions || []).includes(questionId));
			if (first && ScannerGuided.questionById(questionId)) offered.add(first.id);
		}));
		check(order.every(id => offered.has(id)), 'and each of them is the helper at least one check offers');
		const consistency = ScannerHelpers.helperById('consistency');
		check(!order.includes('consistency') && guided.includes(`**${consistency.title}** has no tool card`)
			&& guided.includes('its page-title flags show on the page-title check and its other flags on the docs & site stage review')
			&& ScannerGuided.stageStream('content').logHelperId === 'consistency',
			'the helper outside that order is named as having no card, its flags logged from the page-title check and the docs & site review');
		const section = readme.slice(readme.indexOf('## Manual test tools'), readme.indexOf('## Guided audit'));
		check(titles.every(title => section.includes(`- **${title}`)), 'the Manual test tools section has a bullet for each tool');
		// The Hide button of a tool open in its step takes its only name from
		// the panel's table of Hide labels, one literal key per tool.
		const source = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');
		const table = source.slice(source.indexOf('const GUIDED_TOOL_HIDE = {'));
		const labelled = Array.from(table.slice(0, table.indexOf('};')).matchAll(/^\s*(\w+): \(\) => contentText\('guided\.tool\.hide\.(\w+)'\)/gm))
			.filter(match => match[1] === match[2]).map(match => match[1]);
		const unlabelled = order.filter(id => !labelled.includes(id));
		check(unlabelled.length === 0, `every tool a check can open has its own Hide label (${unlabelled.join(', ') || 'none missing'})`);
	}

	if (activeWindow) { try { activeWindow.close(); } catch (err) {} activeWindow = null; }
	if (failures) { console.error(`FAILED (${failures})`); process.exit(1); }
	console.log('All helper route checks passed.');
	process.exit(0);
})();
