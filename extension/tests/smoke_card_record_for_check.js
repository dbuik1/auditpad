'use strict';

/* Focused smoke for Record for another check on the on-page card, driven in
   both card styles.

   The card (content/card.js, in jsdom) is wired to the worker's real record
   handlers, cut out of background/service-worker.js and run in a vm context
   against the shared ScannerGuided rules, so a press on the card travels the
   same route it does in the browser: card verb, worker handler, session
   write, fresh payload, card:announce. Each style is driven through:

   - the control: "Record for another check" on the check, secondary weight,
     with the key O named on it (chip and aria-keyshortcuts) and in the hint
     line while single keys are on;
   - O opens the form: the recommended checks first, focus on the first;
   - the card keys rest inside the form, so 1 there never answers this check;
   - the search reaches any check, by words or criterion number, with a count;
   - choosing a check opens its answer (Yes, No, N/A only), report wording,
     this page's tag and evidence, under the check's full question; the save
     names the chosen check by its short name and takes the form's one fill;
   - the save writes the record, the walkthrough stays put, the status line
     reads "Saved to <check> – back on <current check>" in short names, the
     form closes and focus returns to the current check;
   - a failing answer whose check has a follow-up question asks it, the save
     waits for it, and the check and its follow-up are recorded together;
   - the outcome line's undo puts the chosen check back;
   - a save with no answer says what is missing and focuses the answers;
   - Cancel returns focus to the control;
   - with single keys off, O rests and nothing on the card names it.

   Every page and session here is invented.
   Run: node extension/tests/smoke_card_record_for_check.js */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	process.exit(1);
}

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const ScannerPalette = require(path.join(ROOT, 'shared', 'palette.js'));
const CARD_SOURCE = fs.readFileSync(path.join(ROOT, 'content', 'card.js'), 'utf8');
const WORKER = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');

function sliceBetween(startMark, endMark) {
	const start = WORKER.indexOf(startMark);
	const end = WORKER.indexOf(endMark, start + 1);
	if (start < 0 || end <= start) throw new Error(`the worker no longer contains ${startMark} … ${endMark}`);
	return WORKER.slice(start, end);
}
const RECORD_SOURCE = sliceBetween('/* Recording for another check, from the card.', 'async function handleCardVerb(');
const UNDO_SOURCE = sliceBetween('async function handleCardUndo()', '/* Reasons and limitations the auditor chose');

const FROM = 'q-p2-error-identification';
const CONTRAST = 'q-p2-error-contrast';
const COLOUR = 'q-p1-color-only';
const PAGE = 'https://example.test/form';
const OTHER_PAGE = 'https://example.test/help';
const SHOT = 'data:image/jpeg;base64,AAAA';
const textOf = id => ScannerGuided.questionById(id).config.text;
const shortOf = id => ScannerGuided.shortCheckName(id);
const LINKS = 'q-p1-links-meaningful';
const UNDERLINED = 'q-p1-links-underlined';

function freshSession() {
	const session = {
		settings: { includeTagStrip: true },
		pages: { [PAGE]: { url: PAGE, title: 'Contact form', elementTypes: ['forms'] } },
		findings: [],
		samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Contact form' }, { id: 'sp-2', url: OTHER_PAGE, name: 'Help' }],
		guided: ScannerGuided.defaultGuided(),
	};
	const plan = ScannerGuided.buildGuidedPlan(session);
	session.guided.planIndex = plan.findIndex(step => step.kind === 'check' && step.questionId === FROM);
	return session;
}

const flush = async () => {
	for (let i = 0; i < 6; i += 1) await new Promise(resolve => setTimeout(resolve, 0));
};

/* One card on one page, with the worker's record handlers behind it. */
function makeRig(style, options) {
	const opts = options || {};
	const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Invented page</h1></main></body></html>', {
		url: PAGE,
		runScripts: 'outside-only',
	});
	const { window } = dom;
	window.ScannerContent = ScannerContent;
	window.ScannerPalette = ScannerPalette;
	window.ScannerKeyboard = require(path.join(ROOT, 'shared', 'keyboard-bindings.js'));
	const shadowRoots = [];
	const realAttachShadow = window.Element.prototype.attachShadow;
	window.Element.prototype.attachShadow = function (init) {
		const root = realAttachShadow.call(this, init);
		shadowRoots.push(root);
		return root;
	};

	const rig = { window, sent: [], announced: [], session: freshSession(), stored: {}, seq: 0 };
	let cardListener = null;

	const worker = {
		console, Promise, String, Boolean, Number, Object, Array, Date, JSON, Math, RegExp,
		ScannerGuided,
		ScannerContent,
		chrome: {
			storage: {
				session: {
					get: key => Promise.resolve(Object.prototype.hasOwnProperty.call(rig.stored, key) ? { [key]: rig.stored[key] } : {}),
					set: patch => { Object.assign(rig.stored, patch); return Promise.resolve(); },
					remove: key => { delete rig.stored[key]; return Promise.resolve(); },
				},
			},
		},
		activePageTab: () => Promise.resolve({ id: 7, url: PAGE, title: 'Contact form' }),
		tabUrlIsWorkable: url => Promise.resolve(/^https?:/i.test(String(url || ''))),
		pageKeyFor: url => String(url || '').split('#')[0],
		getSession: () => Promise.resolve(rig.session),
		setSession: next => { rig.session = next; pushPayload(); return Promise.resolve(); },
		updateGuidedBadge: () => Promise.resolve(),
		guidedCaptureEvidence: options => Promise.resolve(options && options.detached ? { ok: true, image: SHOT } : { ok: false, error: 'not detached' }),
		notifyGuidedCommand: message => {
			rig.announced.push(message);
			if (cardListener) cardListener({ type: 'card:announce', text: message.ok ? message.text : message.error }, {}, () => {});
		},
	};
	vm.createContext(worker);
	vm.runInContext(RECORD_SOURCE, worker, { filename: 'service-worker.js (card record)' });
	vm.runInContext(UNDO_SOURCE, worker, { filename: 'service-worker.js (card undo)' });
	rig.worker = worker;

	const ROUTES = {
		'record-targets': m => worker.handleCardRecordTargets(m),
		'record-capture': m => worker.handleCardRecordCapture(m),
		'record-use-current': m => worker.handleCardRecordUseCurrent(m),
		'record-shot-remove': () => worker.clearCardRecordShot(),
		'record-close': () => worker.clearCardRecordShot(),
		'record-save': m => worker.handleCardRecordSave(m),
		undo: () => worker.handleCardUndo(),
	};
	window.chrome = {
		runtime: {
			sendMessage(message) {
				rig.sent.push(message);
				const route = message && message.type === 'guided:card-verb' ? ROUTES[message.verb] : null;
				return route ? route(message) : Promise.resolve({ ok: true });
			},
			onMessage: { addListener(fn) { cardListener = fn; } },
		},
		storage: { onChanged: { addListener() { /* not exercised */ } } },
	};

	function payloadNow() {
		return Object.assign(ScannerGuided.cardPayload(rig.session, { pageUrl: PAGE }), {
			style,
			shortcutHints: true,
			singleKeys: opts.singleKeys !== false,
			collapsed: false,
			theme: 'light',
			commandKeys: {},
		});
	}
	function pushPayload() {
		rig.seq += 1;
		cardListener({ type: 'card:update', seq: rig.seq, payload: payloadNow() }, {}, () => {});
	}

	const mediaQueries = [];
	window.matchMedia = query => {
		const listeners = [];
		const mql = {
			media: query,
			matches: false,
			addEventListener(type, fn) { if (type === 'change' && typeof fn === 'function') listeners.push(fn); },
			removeEventListener(type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
			setMatches(next) { mql.matches = !!next; listeners.slice().forEach(fn => fn({ matches: mql.matches, media: mql.media })); },
		};
		mediaQueries.push(mql);
		return mql;
	};
	window.eval(CARD_SOURCE);
	const compactMql = mediaQueries.find(q => /max-height:\s*360px/.test(q.media));
	rig.seq += 1;
	cardListener({ type: 'card:show', seq: rig.seq, payload: payloadNow() }, {}, () => {});
	const host = window.document.getElementById('__a11y-scanner-card');
	rig.shadow = shadowRoots.find(root => root.host === host);
	rig.setCompact = on => {
		if (!compactMql) return;
		compactMql.setMatches(on);
		if (on) {
			const toggle = rig.shadow.querySelector('button[data-verb="compact-toggle"]');
			if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
		}
	};
	rig.focusCard = () => cardListener({ type: 'card:focus' }, {}, () => {});
	rig.verb = verb => rig.shadow.querySelector(`[data-verb="${verb}"]`);
	rig.active = () => rig.shadow.activeElement;
	rig.key = (key, init) => {
		const target = rig.shadow.activeElement || rig.shadow.querySelector('.card');
		target.dispatchEvent(new window.KeyboardEvent('keydown', Object.assign({ key, bubbles: true, composed: true, cancelable: true }, init || {})));
	};
	rig.status = () => rig.shadow.querySelector('.status').textContent;
	rig.form = () => rig.shadow.querySelector('[data-record-form]');
	rig.hints = () => Array.from(rig.shadow.querySelectorAll('.hint')).map(el => el.textContent).join(' | ');
	return rig;
}

async function driveStyle(style) {
	const label = `${style} card`;
	const rig = makeRig(style);
	const failOn = ScannerGuided.questionById(COLOUR).config.failOn;
	const planIndex = rig.session.guided.planIndex;

	// ---- The control ----
	const opener = rig.verb('record-open');
	check(`${label}: the check offers Record for another check`, !!opener && opener.firstChild.textContent === ScannerContent.text('guided.record.open'),
		opener && opener.textContent);
	check(`${label}: the control is secondary, never the card's filled action`,
		!!opener && opener.classList.contains('ghost') && !opener.classList.contains('primary'));
	check(`${label}: the control names its key O to assistive technology`, !!opener && opener.getAttribute('aria-keyshortcuts') === 'O');
	const chip = opener && opener.querySelector('.key-chip');
	check(`${label}: the control shows its key O in a hidden-from-AT chip`, !!chip && chip.textContent === 'O' && chip.getAttribute('aria-hidden') === 'true');
	check(`${label}: the control starts collapsed`, !!opener && opener.getAttribute('aria-expanded') === 'false');
	check(`${label}: non-compact card omits duplicate Card keys prose`, !/Card keys:/.test(rig.hints()), rig.hints());
	rig.setCompact(true);
	check(`${label}: in compact mode, the hint line names O`, /(?:^|: |, )O /.test(rig.hints()), rig.hints());
	rig.setCompact(false);

	// ---- O opens the form, recommended checks first ----
	rig.focusCard();
	rig.key('o');
	await flush();
	check(`${label}: O opens the form`, !!rig.form());
	check(`${label}: the control reports the form open`, rig.verb('record-open').getAttribute('aria-expanded') === 'true');
	const related = Array.from(rig.shadow.querySelectorAll('[data-verb="record-target-related"]')).map(b => b.dataset.targetId);
	check(`${label}: the recommended checks come first, in the bank's order`,
		JSON.stringify(related) === JSON.stringify([CONTRAST, COLOUR]), JSON.stringify(related));
	check(`${label}: focus lands on the first recommended check`,
		!!rig.active() && rig.active().dataset.targetId === CONTRAST, rig.active() && rig.active().outerHTML);
	const allCount = ScannerGuided.recordTargets(FROM).all.length;
	const count = rig.shadow.querySelector('#card-record-count');
	check(`${label}: the search counts every check before a word is typed`,
		!!count && count.textContent.startsWith(ScannerContent.text('guided.record.countAll', { count: allCount })), count && count.textContent);
	check(`${label}: the long list says it shows only the first checks`,
		rig.shadow.querySelectorAll('[data-verb="record-target"]').length < allCount
		&& count.textContent === ScannerContent.text('guided.record.countFirst', {
			count: ScannerContent.text('guided.record.countAll', { count: allCount }),
			listed: rig.shadow.querySelectorAll('[data-verb="record-target"]').length,
		}), count.textContent);

	// ---- Card keys rest inside the form ----
	const sentBefore = rig.sent.length;
	rig.key('1');
	rig.key('e');
	await flush();
	check(`${label}: a card key pressed inside the form does nothing`, rig.sent.length === sentBefore,
		JSON.stringify(rig.sent.slice(sentBefore)));
	check(`${label}: this check stays unanswered`, !(rig.session.guided.answers[FROM] && rig.session.guided.answers[FROM].answer));

	// ---- The search ----
	const find = rig.shadow.querySelector('input[data-role="record-find"]');
	find.focus();
	find.value = '1.4.1';
	find.dispatchEvent(new rig.window.Event('input', { bubbles: true }));
	await flush();
	const matches = Array.from(rig.shadow.querySelectorAll('[data-verb="record-target"]')).map(b => b.dataset.targetId);
	check(`${label}: the search finds a check by criterion number`, matches.includes(COLOUR), JSON.stringify(matches));
	check(`${label}: the search keeps the typing focus and caret`,
		rig.active() && rig.active().dataset.role === 'record-find' && rig.active().value === '1.4.1');

	// ---- Choosing the check ----
	rig.shadow.querySelector(`[data-verb="record-target"][data-target-id="${COLOUR}"]`).click();
	await flush();
	check(`${label}: the chosen check is named`, rig.form().textContent.includes(ScannerContent.text('guided.record.target', { check: textOf(COLOUR) })));
	check(`${label}: the chosen check's button reports itself chosen`,
		rig.shadow.querySelector(`[data-verb="record-target"][data-target-id="${COLOUR}"]`).getAttribute('aria-pressed') === 'true');
	const answers = Array.from(rig.form().querySelectorAll('[data-verb^="record-answer"]')).map(b => b.textContent);
	// N/A is offered where the chosen check allows it, as at the check itself;
	// Could not test never is, because its reason belongs at its own check.
	const expected = ['Yes', 'No'].concat(ScannerGuided.questionById(COLOUR).config.isNaAllowed === false ? [] : ['N/A']);
	check(`${label}: a record answers Yes, No or N/A only`, JSON.stringify(answers) === JSON.stringify(expected), JSON.stringify(answers));
	check(`${label}: focus moves to the answers`, rig.active() && rig.active().dataset.verb === 'record-answer');
	const save = rig.verb('record-save');
	check(`${label}: the save names the chosen check by its short name`, !!save && save.textContent === ScannerContent.text('guided.record.save', { check: shortOf(COLOUR) }));
	check(`${label}: the save is secondary, as the panel's is, and the card has no filled action of its own here`,
		!save.classList.contains('primary') && !save.classList.contains('ghost') && rig.shadow.querySelectorAll('button.primary').length === 0,
		String(rig.shadow.querySelectorAll('button.primary').length));

	const failVerb = failOn === 'yes' ? 'record-answer' : `record-answer-${failOn}`;
	rig.verb(failVerb).click();
	await flush();
	check(`${label}: the chosen answer is pressed`, rig.verb(failVerb).getAttribute('aria-pressed') === 'true');
	const tag = rig.shadow.querySelector('input[data-role="record-tag"]');
	check(`${label}: a failing answer offers this page's tag`, !!tag);
	tag.checked = true;
	tag.dispatchEvent(new rig.window.Event('change', { bubbles: true }));
	const wording = rig.shadow.querySelector('textarea[data-role="record-wording"]');
	check(`${label}: the report wording field is offered`, !!wording);
	wording.value = 'The error message relies on red text alone.';
	wording.dispatchEvent(new rig.window.Event('input', { bubbles: true }));
	rig.verb('record-capture').click();
	await flush();
	check(`${label}: the screenshot is held for the chosen check, not the page`,
		rig.stored.cardRecordShot && rig.stored.cardRecordShot.targetId === COLOUR && rig.stored.cardRecordShot.image === SHOT);
	check(`${label}: the form says the screenshot is ready`, rig.form().textContent.includes(ScannerContent.text('guided.record.shotReady')));
	check(`${label}: focus stays on the capture control`, rig.active() && rig.active().dataset.verb === 'record-capture');

	// ---- The save ----
	rig.verb('record-save').click();
	await flush();
	const recorded = rig.session.guided.answers[COLOUR] || {};
	check(`${label}: the chosen check holds the answer`, recorded.answer === failOn, JSON.stringify(recorded));
	check(`${label}: the chosen check holds the report wording`, recorded.reportText === 'The error message relies on red text alone.');
	check(`${label}: the chosen check holds this page's tag`, Array.isArray(recorded.pages) && recorded.pages.includes(PAGE), JSON.stringify(recorded.pages));
	check(`${label}: the chosen check holds the screenshot`, recorded.image === SHOT);
	check(`${label}: the walkthrough stays on the current check`, rig.session.guided.planIndex === planIndex);
	check(`${label}: the held screenshot is cleared`, !rig.stored.cardRecordShot);
	const saved = ScannerContent.text('guided.record.saved', { check: shortOf(COLOUR), current: shortOf(FROM) });
	check(`${label}: the status line says where the record went and where the auditor is`, rig.status() === saved, rig.status());
	check(`${label}: the form closes`, !rig.form());
	check(`${label}: focus returns to the current check`, rig.active() && rig.active().dataset.verb === 'yes',
		rig.active() && rig.active().outerHTML);

	// ---- Undo ----
	const undo = rig.shadow.querySelector('.status-undo');
	check(`${label}: the outcome line offers the undo`, !!undo && !undo.hidden && undo.textContent === ScannerContent.text('guided.record.undo'), undo && undo.textContent);
	undo.click();
	await flush();
	check(`${label}: undo puts the chosen check back`, !(rig.session.guided.answers[COLOUR] && rig.session.guided.answers[COLOUR].answer));
	check(`${label}: undo says which check is back`, rig.status() === ScannerContent.text('guided.record.undone', { check: shortOf(COLOUR) }), rig.status());

	// ---- A save with no answer ----
	rig.verb('record-open').click();
	await flush();
	rig.shadow.querySelector(`[data-verb="record-target-related"][data-target-id="${CONTRAST}"]`).click();
	await flush();
	const contrastAnswers = Array.from(rig.form().querySelectorAll('[data-verb^="record-answer"]')).map(b => b.textContent);
	check(`${label}: a check that allows N/A offers it in the record`,
		ScannerGuided.questionById(CONTRAST).config.isNaAllowed === false || contrastAnswers.includes(ScannerContent.text('answer.na')), JSON.stringify(contrastAnswers));
	check(`${label}: Could not test is never a record's answer`, !contrastAnswers.includes(ScannerContent.text('answer.untested')));
	rig.verb('record-save').click();
	await flush();
	const error = rig.shadow.querySelector('#card-record-error');
	check(`${label}: a save with no answer says what is missing`,
		!!error && !error.hidden && error.textContent === ScannerContent.text('guided.record.answerNeeded', { check: shortOf(CONTRAST) }), error && error.textContent);
	check(`${label}: focus moves to the answers it needs`, rig.active() && rig.active().dataset.verb === 'record-answer');
	check(`${label}: nothing is recorded`, !(rig.session.guided.answers[CONTRAST] && rig.session.guided.answers[CONTRAST].answer));

	// ---- A failing answer asks the chosen check's follow-up ----
	rig.verb('record-cancel').click();
	await flush();
	rig.verb('record-open').click();
	await flush();
	const findLinks = rig.shadow.querySelector('input[data-role="record-find"]');
	findLinks.value = 'destination in its own words';
	findLinks.dispatchEvent(new rig.window.Event('input', { bubbles: true }));
	await flush();
	const linksButton = rig.shadow.querySelector(`[data-verb="record-target"][data-target-id="${LINKS}"]`);
	check(`${label}: the search finds a check with a follow-up question`, !!linksButton);
	linksButton.click();
	await flush();
	check(`${label}: no follow-up is asked before a failing answer`, !rig.verb('record-follow-up'));
	const linksFail = ScannerGuided.questionById(LINKS).config.failOn;
	rig.verb(linksFail === 'yes' ? 'record-answer' : `record-answer-${linksFail}`).click();
	await flush();
	const followUpLine = rig.shadow.querySelector('#card-record-follow-up');
	check(`${label}: a failing answer asks the follow-up question`, !!followUpLine
		&& followUpLine.textContent === ScannerContent.text('guided.record.followUpLegend', { question: textOf(UNDERLINED) })
		&& rig.form().querySelectorAll('[data-verb^="record-follow-up"]').length === 3, followUpLine && followUpLine.textContent);
	check(`${label}: the save names the check by its short name`, rig.verb('record-save').textContent === ScannerContent.text('guided.record.save', { check: shortOf(LINKS) }));
	rig.verb('record-save').click();
	await flush();
	const followUpError = rig.shadow.querySelector('#card-record-error');
	check(`${label}: a save without the follow-up says what is missing`, !!followUpError && !followUpError.hidden
		&& followUpError.textContent === ScannerContent.text('guided.record.followUpNeeded', { check: shortOf(LINKS) }), followUpError && followUpError.textContent);
	check(`${label}: focus moves to the follow-up's answers`, rig.active() && rig.active().dataset.verb === 'record-follow-up', rig.active() && rig.active().outerHTML);
	check(`${label}: nothing is recorded yet`, !(rig.session.guided.answers[LINKS] && rig.session.guided.answers[LINKS].answer));
	rig.verb('record-follow-up-no').click();
	await flush();
	check(`${label}: the follow-up answer is pressed`, rig.verb('record-follow-up-no').getAttribute('aria-pressed') === 'true');
	rig.verb('record-save').click();
	await flush();
	check(`${label}: the check and its follow-up are recorded together`,
		(rig.session.guided.answers[LINKS] || {}).answer === linksFail && (rig.session.guided.answers[UNDERLINED] || {}).answer === 'no');
	const linksPlan = ScannerGuided.buildGuidedPlan(rig.session);
	const linksIndex = linksPlan.findIndex(step => step.kind === 'check' && step.questionId === LINKS);
	check(`${label}: the walkthrough does not stop at the recorded check`,
		ScannerGuided.checkStepComplete(linksPlan[linksIndex], rig.session.guided));
	check(`${label}: the status line names both checks by their short names`,
		rig.status() === ScannerContent.text('guided.record.saved', { check: shortOf(LINKS), current: shortOf(FROM) }), rig.status());
	rig.shadow.querySelector('.status-undo').click();
	await flush();
	check(`${label}: undo removes the check and its follow-up`,
		!(rig.session.guided.answers[LINKS] && rig.session.guided.answers[LINKS].answer) && !(rig.session.guided.answers[UNDERLINED] && rig.session.guided.answers[UNDERLINED].answer));
	rig.verb('record-open').click();
	await flush();
	rig.shadow.querySelector(`[data-verb="record-target-related"][data-target-id="${CONTRAST}"]`).click();
	await flush();

	// ---- Cancel ----
	rig.verb('record-cancel').click();
	await flush();
	check(`${label}: Cancel closes the form`, !rig.form());
	check(`${label}: focus returns to the control`, rig.active() && rig.active().dataset.verb === 'record-open');
	check(`${label}: closing tells the worker`, rig.sent.some(m => m.verb === 'record-close'));

	// ---- O again toggles the form from the control ----
	rig.key('o');
	await flush();
	check(`${label}: O opens the form again`, !!rig.form());
	rig.verb('record-open').focus();
	rig.key('o');
	await flush();
	check(`${label}: O on the control closes it`, !rig.form());

	// ---- The walkthrough moves on while the form is open ----
	rig.verb('record-open').click();
	await flush();
	rig.session.guided.planIndex = planIndex + 1;
	const findAgain = rig.shadow.querySelector('input[data-role="record-find"]');
	findAgain.value = 'contrast';
	findAgain.dispatchEvent(new rig.window.Event('input', { bubbles: true }));
	await flush();
	check(`${label}: a form whose check is no longer current closes`, !rig.form());
	check(`${label}: the status line says what to do instead`, rig.status() === ScannerContent.text('guided.record.movedOn'), rig.status());
	rig.session.guided.planIndex = planIndex;
}

/* With the current check failing, its Save wording keeps the card's one
   fill while the record form is open: the form's save is secondary. */
async function driveFailingCurrent(style) {
	const label = `${style} card, current check failing`;
	const rig = makeRig(style);
	const fromFail = ScannerGuided.questionById(FROM).config.failOn;
	ScannerGuided.applyAnswer(rig.session.guided, FROM, { answer: fromFail });
	rig.worker.setSession(rig.session);
	await flush();
	rig.verb('record-open').click();
	await flush();
	rig.shadow.querySelector(`[data-verb="record-target-related"][data-target-id="${CONTRAST}"]`).click();
	await flush();
	const filled = Array.from(rig.shadow.querySelectorAll('button.primary')).map(b => b.dataset.verb);
	check(`${label}: the card has exactly one filled button, the check's own Save wording`,
		filled.length === 1 && filled[0] === 'save-wording', JSON.stringify(filled));
	check(`${label}: the record's save is secondary`, !!rig.verb('record-save') && !rig.verb('record-save').classList.contains('primary'));
}

/* Escape inside the record form closes it and puts focus back on its
   opener, as the panel's form does; the control names the form it opens. */
async function driveEscape(style) {
	const label = `${style} card, Escape in the form`;
	const rig = makeRig(style);
	const opener = rig.verb('record-open');
	opener.click();
	await flush();
	const form = rig.form();
	check(`${label}: the control names the form it controls`,
		!!form && !!form.id && rig.verb('record-open').getAttribute('aria-controls') === form.id, form && form.id);
	const find = rig.shadow.querySelector('input[data-role="record-find"]');
	find.focus();
	// The card asks the panel's shared rule which focused control keeps its
	// character keys, rather than a copy of its own.
	const realKeyboard = rig.window.ScannerKeyboard;
	const asked = [];
	rig.window.ScannerKeyboard = Object.assign({}, realKeyboard, {
		ownsCharacterKeys: el => { asked.push(el); return realKeyboard.ownsCharacterKeys(el); },
	});
	rig.key('a');
	check(`${label}: the card's typing guard is the shared ScannerKeyboard.ownsCharacterKeys`, asked.includes(find));
	check(`${label}: a letter typed in the search stays with the typing`, !!rig.form() && rig.active() === find);
	rig.window.ScannerKeyboard = realKeyboard;
	rig.key('Escape');
	await flush();
	check(`${label}: Escape closes the form`, !rig.form());
	check(`${label}: focus returns to Record for another check`, rig.active() && rig.active().dataset.verb === 'record-open',
		rig.active() && rig.active().outerHTML);
	check(`${label}: closing tells the worker`, rig.sent.some(m => m.verb === 'record-close'));

	// Using the current check's screenshot when it has none says so.
	const used = await rig.worker.handleCardRecordUseCurrent({ fromQuestionId: FROM, targetId: CONTRAST });
	check(`${label}: no screenshot to reuse is said in the catalogue's words`, used.ok === false
		&& rig.announced.some(m => m.ok === false && m.error === ScannerContent.text('guided.record.noCurrentShot')));
}

async function driveSwitchOff(style) {
	const label = `${style} card, single keys off`;
	const rig = makeRig(style, { singleKeys: false });
	const opener = rig.verb('record-open');
	check(`${label}: the control is still offered`, !!opener);
	check(`${label}: the control names no key`, !!opener && !opener.hasAttribute('aria-keyshortcuts') && !opener.querySelector('.key-chip'));
	check(`${label}: no hint names O`, !/\bO record/.test(rig.hints()), rig.hints());
	rig.focusCard();
	rig.key('o');
	await flush();
	check(`${label}: O does nothing`, !rig.form());
	opener.click();
	await flush();
	check(`${label}: the control still opens the form`, !!rig.form());
}

(async () => {
	console.log('Record for another check on the card');
	await driveStyle('minimal');
	await driveStyle('full');
	await driveFailingCurrent('minimal');
	await driveFailingCurrent('full');
	await driveEscape('minimal');
	await driveEscape('full');
	await driveSwitchOff('minimal');
	await driveSwitchOff('full');
	if (failures) {
		console.error(`FAILED (${failures})`);
		process.exit(1);
	}
	console.log('All card record-for-another-check checks passed.');
	process.exit(0);
})().catch(e => { console.error(e); process.exit(2); });
