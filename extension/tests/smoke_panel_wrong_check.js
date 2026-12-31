// Focused smoke for wrong-check detection in the side panel: after an AI
// draft lands, and – with its own consent – when the auditor leaves the
// report wording field, the panel asks whether the wording belongs to
// another check. A suggestion is one line beside the field naming the check
// and why, with "Record it there", which opens Record for another check on
// that check with the wording in it, and "Dismiss suggestion". Without the save-time
// consent leaving the field sends nothing; with the feature off nothing is
// asked at all. Drives the real sidepanel.html and sidepanel.js in jsdom
// behind a small chrome.* stub, with invented wording only.
//
// Run: node extension/tests/smoke_panel_wrong_check.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? ` – ${detail}` : '')); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

const FROM = 'q-p2-error-identification';
const TARGET = 'q-p2-error-contrast';
const WRONG = 'wrong-check-detection';
const DRAFT = 'scanner-prose-draft';
const PAGE = 'https://example.test/form';
const DRAFTED = 'The error text under the postcode field on the invented sign-up form was pale pink on white.';
const TYPED = 'The invented sign-up form shows its postcode error in pale pink text on white.';
const REASON = 'The wording describes how readable the error text is.';

const SESSION = {
	settings: { includeTagStrip: true },
	pages: { [PAGE]: { url: PAGE, title: 'Sign-up form', elementTypes: ['forms'] } },
	samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Sign-up form' }],
	findings: [],
	parked: [],
	guided: { answers: { [FROM]: { answer: 'no' } }, planIndex: 0 },
};
const PLAN = ScannerGuided.buildGuidedPlan(JSON.parse(JSON.stringify(SESSION)));
SESSION.guided.planIndex = PLAN.findIndex(step => step.kind === 'check' && step.questionId === FROM);

const AI_READY = {
	version: 1,
	enabled: true,
	baseUrl: 'https://ai.example.test/v1',
	model: 'example-text-model',
	apiKey: 'sk-not-a-real-key-0000',
	keyOrigin: 'https://ai.example.test',
	features: { [WRONG]: true, [DRAFT]: true },
	contextOptions: {},
	zeroDataRetention: true,
};

function boot(aiConfig) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = { aiConfig: JSON.parse(JSON.stringify(aiConfig)), session: JSON.parse(JSON.stringify(SESSION)) };
	const listeners = [];
	const aiRuns = [];
	// The stub answers as the worker would: the wording it read is the
	// wording stored for the check.
	const state = {
		suggestion: { checkId: TARGET, source: 'model', reason: REASON, cited: [] },
	};
	const storedWording = questionId => String(((storage.session.guided.answers || {})[questionId] || {}).reportText || '').trim();
	window.chrome = {
		storage: {
			local: {
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage) out[k] = storage[k]; }); return Promise.resolve(out); },
				set: obj => {
					const changes = {};
					Object.keys(obj).forEach(k => { changes[k] = { oldValue: storage[k], newValue: obj[k] }; storage[k] = obj[k]; });
					setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
					return Promise.resolve();
				},
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			},
			session: { get: () => Promise.resolve({}), set: () => Promise.resolve(), remove: () => Promise.resolve() },
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:ai-run') {
					aiRuns.push(JSON.parse(JSON.stringify(message)));
					if (message.feature === DRAFT) {
						return Promise.resolve({ ok: true, draft: { description: DRAFTED, missingInputs: [] }, provenance: { model: 'example-text-model' } });
					}
					if (message.feature === WRONG) {
						return Promise.resolve({ ok: true, asked: true, suggestion: state.suggestion, questionId: message.questionId, text: state.text || storedWording(message.questionId) });
					}
				}
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: PAGE, title: 'Sign-up form' } });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 99 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	window.fetch = () => Promise.reject(new Error('no fetch in this smoke'));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	const document = window.document;
	const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
	const leaveWith = async value => {
		const field = document.getElementById(`guided-report-text-${FROM}`);
		field.focus();
		field.value = value;
		field.dispatchEvent(new window.Event('input', { bubbles: true }));
		field.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));
		await tick(); await tick(); await tick();
	};
	const slot = () => document.getElementById(`guided-wrong-check-${FROM}`);
	const wrongRuns = () => aiRuns.filter(run => run.feature === WRONG);
	return { window, document, storage, aiRuns, wrongRuns, state, click, leaveWith, slot };
}

(async () => {
	console.log('Wrong-check detection in the side panel');
	const targetText = ScannerGuided.questionById(TARGET).config.text;
	const offerLine = ScannerContent.text('guided.wrongCheck.offer', { check: targetText });

	// ---- 1. After an AI draft ----
	{
		const panel = boot(AI_READY);
		const { document, storage, wrongRuns, click, slot } = panel;
		await tick(); await tick();
		check(!!slot() && slot().getAttribute('aria-live') === 'polite' && slot().textContent.trim() === '',
			'the field has a quiet live line for a suggestion, empty until there is one');
		const draftButton = document.querySelector(`button[data-guided-ai-prose="${FROM}"]`);
		check(!!draftButton, 'the check offers an AI draft');
		click(draftButton);
		await tick(); await tick(); await tick();
		check(storage.session.guided.answers[FROM].reportText === DRAFTED, 'the draft is stored before it is read');
		check(wrongRuns().length === 1 && wrongRuns()[0].questionId === FROM && wrongRuns()[0].trigger === 'draft',
			'the draft is read once, for this check, as a draft', JSON.stringify(wrongRuns()));
		check(slot().textContent.includes(offerLine) && slot().textContent.includes(REASON),
			'the suggestion names the check and says why', slot().textContent.trim());
		const record = slot().querySelector(`button[data-wrong-check-record="${FROM}"]`);
		const dismiss = slot().querySelector(`button[data-wrong-check-dismiss="${FROM}"]`);
		check(!!record && record.textContent.trim() === ScannerContent.text('guided.wrongCheck.record')
			&& record.classList.contains('btn-secondary') && !record.classList.contains('btn-primary'),
			'one secondary "Record it there" action');
		check(!!dismiss && dismiss.textContent.trim() === ScannerContent.text('guided.wrongCheck.dismiss'), 'and a Dismiss');
		check(!document.querySelector('[role="dialog"][data-wrong-check], .modal [data-wrong-check-record]'), 'nothing opens over the check');

		// Record it there opens Record for another check on the suggested check.
		click(record);
		await tick();
		const form = document.querySelector(`#guided-record-slot-${FROM} .guided-record`);
		check(!!form, 'Record it there opens Record for another check beneath this check');
		const chosen = document.querySelector('input[data-record-other-target]:checked');
		check(!!chosen && chosen.value === TARGET, 'with the suggested check chosen', chosen && chosen.value);
		const wording = document.querySelector(`#guided-record-slot-${FROM} textarea`);
		check(!!wording && wording.value === DRAFTED, 'and the wording in it', wording && wording.value);
		check(document.activeElement && document.activeElement.matches('input[data-record-other-answer]'),
			'focus moves to the answer, the one thing left to choose');
		// The message names the check by its short name, like the rest of the
		// record form, and never by the full question.
		const openedLine = ScannerContent.text('guided.wrongCheck.opened', { check: ScannerGuided.shortCheckName(TARGET) });
		check(document.getElementById('guided-stage-status').textContent.includes(openedLine)
			|| document.body.textContent.includes(openedLine),
			'the panel says what opened and what to do next, by the check\'s short name');
		check(ScannerGuided.shortCheckName(TARGET) !== targetText
			&& !document.getElementById('guided-stage-status').textContent.includes(targetText),
			'the message does not use the full question text');
		check(slot().textContent.trim() === '', 'the suggestion goes once acted on');

		// Choosing an answer and saving records the wording there.
		const fail = document.querySelector('input[data-record-other-answer][value="no"]');
		fail.checked = true;
		fail.dispatchEvent(new panel.window.Event('change', { bubbles: true }));
		const save = document.querySelector('button[data-record-other-save]');
		check(!!save, 'the form offers its save');
		const moveHint = document.getElementById('guided-record-move-hint');
		check(!!moveHint && moveHint.textContent === ScannerContent.text('guided.record.moveHint')
			&& save.getAttribute('aria-describedby') === 'guided-record-move-hint', 'a hint beside the save says the wording moves');
		click(save);
		await tick(); await tick();
		const there = storage.session.guided.answers[TARGET] || {};
		check(there.answer === 'no' && there.reportText === DRAFTED, 'saving records the wording on the suggested check', JSON.stringify(there));
		check(!!there.reportTextProvenance && there.reportTextProvenance.source === 'ai',
			'an unedited draft keeps its AI provenance on the check it moved to', JSON.stringify(there.reportTextProvenance));
		const source = storage.session.guided.answers[FROM] || {};
		check(String(source.reportText || '') !== DRAFTED && !ScannerGuided.wordingIsTyped(source),
			'the wording moves: the check it came from no longer holds it', JSON.stringify(source));
		const field = document.getElementById(`guided-report-text-${FROM}`);
		check(!field || field.value !== DRAFTED, 'and its field no longer shows it', field && field.value);
		const undo = document.getElementById('guided-undo-btn');
		check(!!undo && !undo.hidden, 'the move is undoable');
		click(undo);
		await tick(); await tick();
		check((storage.session.guided.answers[FROM] || {}).reportText === DRAFTED && !(TARGET in storage.session.guided.answers),
			'undo puts the wording back where it was and takes the record off the suggested check');
	}

	// ---- 2. When the auditor leaves the field, with and without consent ----
	{
		const panel = boot(AI_READY);
		const { wrongRuns, leaveWith, slot } = panel;
		await tick(); await tick();
		await leaveWith(TYPED);
		check(panel.storage.session.guided.answers[FROM].reportText === TYPED, 'typed wording is saved on leaving the field');
		check(wrongRuns().length === 0 && slot().textContent.trim() === '',
			'without the save-time consent, leaving the field sends nothing');
	}
	{
		const panel = boot(Object.assign({}, AI_READY, { wrongCheckOnSave: true }));
		const { document, wrongRuns, leaveWith, slot, click, state } = panel;
		await tick(); await tick();
		await leaveWith(TYPED);
		check(wrongRuns().length === 1 && wrongRuns()[0].trigger === 'save',
			'with the consent, leaving the field reads the wording once', JSON.stringify(wrongRuns()));
		check(slot().textContent.includes(offerLine), 'and a suggestion shows beside the field');
		await leaveWith(TYPED);
		check(wrongRuns().length === 1, 'leaving the field again with the same wording sends nothing more');

		click(slot().querySelector(`button[data-wrong-check-dismiss="${FROM}"]`));
		await tick();
		check(slot().textContent.trim() === '', 'Dismiss removes the suggestion');
		check(document.activeElement && document.activeElement.id === `guided-report-text-${FROM}`, 'and returns focus to the wording');
		check(document.body.textContent.includes(ScannerContent.text('guided.wrongCheck.dismissed')), 'and says the wording stays here');
		await leaveWith(TYPED);
		check(wrongRuns().length === 1, 'dismissed wording is not asked about again');

		state.suggestion = null;
		await leaveWith(`${TYPED} The text alternative was missing.`);
		check(wrongRuns().length === 2 && slot().textContent.trim() === '', 'changed wording is read again, and wording that belongs here shows nothing');

		// A reply about wording other than the field now holds is not shown.
		state.suggestion = { checkId: TARGET, source: 'model', reason: REASON, cited: [] };
		state.text = 'Wording the field no longer holds.';
		await leaveWith(`${TYPED} Seen on the invented confirmation page too.`);
		check(wrongRuns().length === 3 && slot().textContent.trim() === '',
			'a reply is shown only for the wording the field still holds');
	}

	// ---- 3. A cited criterion reads as a rule ----
	{
		const panel = boot(Object.assign({}, AI_READY, { wrongCheckOnSave: true }));
		panel.state.suggestion = { checkId: TARGET, source: 'rule', reason: '', cited: ['1.4.3', '1.4.11'] };
		await tick(); await tick();
		await panel.leaveWith('The postcode error text fails SC 1.4.3 and 1.4.11 on the invented form.');
		check(panel.slot().textContent.includes(ScannerContent.text('guided.wrongCheck.cites', { criteria: '1.4.3, 1.4.11' })),
			'a suggestion from a cited criterion says which criteria it cites', panel.slot().textContent.trim());
	}

	// ---- 4. With the feature off nothing is asked ----
	{
		const panel = boot(Object.assign({}, AI_READY, { wrongCheckOnSave: true, features: { [DRAFT]: true } }));
		await tick(); await tick();
		await panel.leaveWith(TYPED);
		check(panel.wrongRuns().length === 0, 'with the feature off, leaving the field sends nothing');
	}

	console.log(failures ? `\n${failures} failure(s)` : '\nAll panel wrong-check checks passed');
	process.exit(failures ? 1 : 0);
})();
