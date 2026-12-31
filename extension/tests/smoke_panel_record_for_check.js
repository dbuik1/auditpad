// Focused smoke for Record for another check in the side panel: the
// secondary control on every check, the recommended related checks shown
// first, the filterable search over every check with its live result count,
// keyboard use inside the form, writing the chosen check's answer, report
// wording, affected page and evidence in one sitting, the "Save to <check>"
// commit and the "Saved to <check> – back on <current check>" status line,
// both naming checks by their short names under the full question, focus
// returning to the current check, the undo, the walkthrough skipping the
// recorded check as answered, and a failing answer asking the chosen
// check's follow-up question so the record completes it. Drives the real sidepanel.html and
// sidepanel.js in jsdom behind a small chrome.* stub.
//
// Run: node extension/tests/smoke_panel_record_for_check.js   (requires jsdom at the repo root)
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
const CONTRAST = 'q-p2-error-contrast';
const COLOUR = 'q-p1-color-only';
const PAGE = 'https://example.test/form';
const SHOT = 'data:image/jpeg;base64,AAAA';
const WORDING = 'The error text on the contact form is mid red on white, about 3.2:1.';

const BASE_SESSION = {
	settings: { includeTagStrip: true },
	pages: { [PAGE]: { url: PAGE, title: 'Contact form', elementTypes: ['forms'] } },
	samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Contact form' }],
	findings: [],
	parked: [],
	guided: { answers: {}, planIndex: 0 },
};
const PLAN = ScannerGuided.buildGuidedPlan(JSON.parse(JSON.stringify(BASE_SESSION)));
const FROM_INDEX = PLAN.findIndex(step => step.kind === 'check' && step.questionId === FROM);

function boot(session) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = { session: JSON.parse(JSON.stringify(session)) };
	const listeners = [];
	const sent = [];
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
				sent.push(JSON.parse(JSON.stringify(message)));
				if (message && message.type === 'scanner:guided-capture-evidence' && message.detached) return Promise.resolve({ ok: true, image: SHOT });
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: PAGE, title: 'Contact form' } });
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
	const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
	const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
	const input = (el, value) => { el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
	const key = (el, k) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
	// Moves the walkthrough through a write from elsewhere, the way the
	// worker or another panel would.
	const goTo = async index => {
		const current = JSON.parse(JSON.stringify(storage.session));
		current.guided.planIndex = index;
		storage.session = current;
		listeners.forEach(fn => fn({ session: { newValue: Object.assign({}, current, { rev: `foreign-${index}` }) } }, 'local'));
		await tick();
	};
	return { window, document: window.document, storage, sent, click, change, input, key, goTo };
}

(async () => {
	console.log('Record for another check in the side panel');
	const panel = boot(Object.assign({}, BASE_SESSION, { guided: { answers: {}, planIndex: FROM_INDEX } }));
	const { document, window, storage, sent, click, change, input, key, goTo } = panel;
	await tick(); await tick();
	const opener = () => document.querySelector(`#guided-stage-card button[data-record-other-open="${FROM}"]`);
	const statusLine = () => document.getElementById('guided-stage-status').textContent;
	const contrastText = ScannerGuided.questionById(CONTRAST).config.text;
	const fromShort = ScannerGuided.shortCheckName(FROM);
	const contrastShort = ScannerGuided.shortCheckName(CONTRAST);
	check(contrastShort === ScannerGuided.questionById(CONTRAST).config.shortName && fromShort === ScannerGuided.questionById(FROM).config.shortName,
		'the checks carry short names', `${contrastShort}; ${fromShort}`);

	// ---- 1. A secondary control on every check ----
	{
		const checkIndexes = PLAN.map((step, index) => (step.kind === 'check' ? index : -1)).filter(index => index !== -1);
		const missing = [];
		for (const index of checkIndexes) {
			await goTo(index);
			const qid = PLAN[index].questionId;
			const button = document.querySelector(`#guided-stage-card .guided-check-actions button[data-record-other-open="${qid}"]`);
			if (!button || button.textContent.trim() !== ScannerContent.text('guided.record.open')
				|| !button.classList.contains('btn-ghost') || button.classList.contains('btn-primary')) missing.push(qid);
		}
		check(checkIndexes.length > 50 && missing.length === 0, `every check step carries "Record for another check" as a secondary control (${checkIndexes.length} checks)`, missing.join(', '));
		await goTo(FROM_INDEX);
		check(!document.querySelector('.guided-record'), 'the form is closed until asked for');
		check(opener().getAttribute('aria-expanded') === 'false'
			&& opener().getAttribute('aria-controls') === `guided-record-slot-${FROM}`, 'the control says it is collapsed and names what it opens');
	}

	// ---- 2. Recommended first, then a search over every check ----
	{
		opener().focus();
		click(opener());
		const form = document.querySelector('.guided-record');
		check(!!form && opener().getAttribute('aria-expanded') === 'true', 'the control opens the form and says so');
		const related = Array.from(form.querySelectorAll('.guided-record-related input[data-record-other-target]')).map(node => node.value);
		check(JSON.stringify(related) === JSON.stringify([CONTRAST, COLOUR]), 'the recommended related checks are listed', related.join(', '));
		const relatedBox = form.querySelector('.guided-record-related');
		const search = form.querySelector('input[data-record-other-filter]');
		check(!!relatedBox && !!search && !!(relatedBox.compareDocumentPosition(search) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the recommended checks come before the search');
		check(document.activeElement === form.querySelector('.guided-record-related input'), 'focus moves to the first recommended check');
		check(search.type === 'search' && !!form.querySelector(`label[for="${search.id}"]`), 'the search is a labelled search field');
		const count = form.querySelector('[data-record-other-count]');
		const all = ScannerGuided.recordTargets(FROM).all;
		check(count.getAttribute('aria-live') === 'polite' && count.textContent === ScannerContent.text('guided.record.countAll', { count: all.length }),
			'the live count names every check before a search', count.textContent);
		const list = form.querySelector('[data-record-other-list]');
		const relatedIds = ScannerGuided.recordTargets(FROM).related;
		check(list.getAttribute('role') === 'radiogroup' && list.querySelectorAll('input').length === all.length - relatedIds.length
			&& !list.querySelector(`input[value="${FROM}"]`) && relatedIds.every(id => !list.querySelector(`input[value="${id}"]`)),
			'before a search the list holds every other check but the current one, the recommended ones only above it');

		input(search, 'error contrast');
		const matches = ScannerGuided.filterRecordTargets(all, 'error contrast');
		check(list.querySelectorAll('input').length === matches.length && !!list.querySelector(`input[value="${CONTRAST}"]`),
			'typing filters the list, recommended checks included');
		check(relatedBox.hidden, 'during a search the recommended checks give way to the matches');
		check(count.textContent === (matches.length === 1 ? ScannerContent.text('guided.record.countOne') : ScannerContent.text('guided.record.countMatch', { count: matches.length })),
			'the live count reports the matches', count.textContent);
		input(search, 'zzzz-no-such-check');
		check(count.textContent === ScannerContent.text('guided.record.countNone') && !list.querySelector('input'), 'a search with no match says what to try');
		input(search, '1.4.1');
		check(!!list.querySelector(`input[value="${COLOUR}"]`), 'the search finds a check by criterion number');

		// The panel's answer keys belong to the form while focus is inside it.
		const firstRelated = form.querySelector('.guided-record-related input');
		firstRelated.focus();
		key(firstRelated, '1');
		await tick();
		check(!(FROM in (storage.session.guided.answers || {})), 'an answer key inside the form does not answer the current check');
		key(firstRelated, 'Escape');
		check(!document.querySelector('.guided-record') && document.activeElement === opener() && opener().getAttribute('aria-expanded') === 'false',
			'Escape closes the form and returns focus to its control');
	}

	// ---- 3. Writing the chosen check in one sitting ----
	{
		click(opener());
		const target = document.querySelector(`.guided-record-related input[value="${CONTRAST}"]`);
		target.checked = true;
		change(target);
		check(target.checked, 'the recommended check chosen stays checked');
		check(document.querySelectorAll(`input[data-record-other-target][value="${CONTRAST}"]`).length === 1,
			'a recommended check is offered once, not again in the search list');
		check(!document.getElementById('guided-record-move-hint'), 'a record the auditor opened copies, so no move hint shows');
		const save = document.querySelector('button[data-record-other-save]');
		check(!!save && save.textContent.trim() === ScannerContent.text('guided.record.save', { check: contrastShort }), 'the commit names the check by its short name', save && save.textContent);
		const targetLine = document.querySelector('.guided-record-target');
		check(targetLine.textContent === ScannerContent.text('guided.record.target', { check: contrastText })
			&& !!(targetLine.compareDocumentPosition(document.querySelector('input[data-record-other-answer]')) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the full question of the check being recorded is shown above the form');
		check(!document.querySelector('input[data-record-other-page]'), 'affected pages wait for a failing answer');

		click(save);
		await tick();
		check(document.querySelector('[data-record-other-error]').textContent === ScannerContent.text('guided.record.answerNeeded', { check: contrastShort })
			&& !(CONTRAST in storage.session.guided.answers), 'saving with no answer says what is needed and writes nothing');

		const no = document.getElementById('guided-record-answer-no');
		no.checked = true;
		change(no);
		check(document.activeElement === document.getElementById('guided-record-answer-no'), 'focus stays on the answer chosen');
		const pageBox = document.querySelector('input[data-record-other-page]');
		check(!!pageBox && pageBox.value === PAGE, 'a failing answer offers the affected pages');
		pageBox.checked = true;
		change(pageBox);
		const wording = document.querySelector('textarea[data-record-other-wording]');
		check(!!document.querySelector(`label[for="${wording.id}"]`) && document.querySelector(`label[for="${wording.id}"]`).textContent === ScannerContent.text('reportText.label'),
			'the report wording field carries its label');
		input(wording, WORDING);

		// A session write from elsewhere redraws the card; the form keeps
		// what the auditor has written.
		await goTo(FROM_INDEX);
		check(document.querySelector('textarea[data-record-other-wording]').value === WORDING
			&& document.querySelector('input[data-record-other-page]').checked
			&& document.getElementById('guided-record-answer-no').checked, 'a redraw keeps the form as the auditor left it');

		click(document.querySelector('button[data-record-other-capture]:not([data-record-other-capture="area"])'));
		await tick();
		check(sent.some(m => m.type === 'scanner:guided-capture-evidence' && m.detached === true), 'capturing asks the worker for a screenshot it does not attach to the current check');
		check(document.querySelector('[data-record-other-shot]').textContent === ScannerContent.text('guided.record.shotReady'), 'the form says the screenshot is ready');
		check(!(storage.session.guided.answers[FROM] || {}).image, 'the screenshot is not put on the current check');

		click(document.querySelector('button[data-record-other-save]'));
		await tick(); await tick();
		const stored = storage.session.guided.answers[CONTRAST] || {};
		check(stored.answer === 'no' && stored.reportText === WORDING && stored.image === SHOT && stored.pages.length === 1 && stored.pages[0] === PAGE,
			'saving records the answer, wording, affected page and evidence on the chosen check', JSON.stringify(stored).slice(0, 300));
		check(statusLine() === ScannerContent.text('guided.record.saved', { check: contrastShort, current: fromShort }), 'the status line names the check saved to and the current check, in short names', statusLine());
		check(storage.session.guided.planIndex === FROM_INDEX, 'the walkthrough stays on the current check');
		const legend = document.querySelector(`#guided-q-${FROM} legend`);
		check(document.activeElement === legend, 'focus returns to the current check\'s question');
		check(!document.querySelector('.guided-record'), 'the form closes after saving');
		const undo = document.getElementById('guided-undo-btn');
		check(!undo.hidden && undo.textContent === ScannerContent.text('guided.record.undo'), 'the undo control names the record');

		// ---- 4. Undo ----
		click(document.getElementById('guided-undo-btn'));
		await tick(); await tick();
		check(!(CONTRAST in storage.session.guided.answers), 'undo removes the record');
		check(storage.session.guided.planIndex === FROM_INDEX, 'undo leaves the auditor on the current check');
		check(statusLine() === ScannerContent.text('guided.record.undone', { check: contrastShort }), 'the status line says the check is back as it was', statusLine());
		check(document.getElementById('guided-undo-btn').hidden, 'undo is one level');
	}

	// ---- 5. The walkthrough skips the recorded check as answered ----
	{
		click(opener());
		const target = document.querySelector(`.guided-record-related input[value="${CONTRAST}"]`);
		target.checked = true;
		change(target);
		const yes = document.getElementById('guided-record-answer-yes');
		yes.checked = true;
		change(yes);
		click(document.querySelector('button[data-record-other-save]'));
		await tick(); await tick();
		check(storage.session.guided.answers[CONTRAST].answer === 'yes', 'a second record saves');
		const contrastIndex = PLAN.findIndex(step => step.kind === 'check' && step.questionId === CONTRAST);
		const before = PLAN[contrastIndex - 1];
		await goTo(contrastIndex - 1);
		const radio = document.querySelector(`input[data-guided-radio="${before.questionId}"][value="yes"]`);
		radio.checked = true;
		change(radio);
		await tick(); await tick();
		const landed = storage.session.guided.planIndex;
		check(landed > contrastIndex && PLAN[landed].questionId !== CONTRAST,
			`answering the check before it moves past the recorded check (${before.questionId} → ${PLAN[landed] && PLAN[landed].questionId})`);
		await goTo(FROM_INDEX);
	}

	// ---- 6. A target that is already answered fills the form ----
	{
		const preset = JSON.parse(JSON.stringify(storage.session));
		preset.guided.answers[COLOUR] = { answer: 'yes', reportText: 'Colour is never the only cue on the sample.', reportTextProvenance: { source: 'tester' }, pages: [], image: '' };
		storage.session = preset;
		await goTo(FROM_INDEX);
		click(opener());
		const option = document.querySelector(`.guided-record-related input[value="${COLOUR}"]`);
		check(option.closest('label').textContent.includes(ScannerContent.text('guided.record.answered', { answer: ScannerContent.text('answer.yes') })),
			'a recommended check shows the answer it already holds');
		option.checked = true;
		change(option);
		check(document.getElementById('guided-record-answer-yes').checked
			&& document.querySelector('textarea[data-record-other-wording]').value === 'Colour is never the only cue on the sample.',
			'choosing an answered check fills its answer and wording');
		click(document.querySelector('button[data-record-other-cancel]'));
		check(!document.querySelector('.guided-record') && document.activeElement === opener(), 'closing without saving returns focus to the control');
		check(storage.session.guided.answers[COLOUR].answer === 'yes', 'closing without saving writes nothing');
	}

	// ---- 7. A failing answer asks the chosen check's follow-up ----
	{
		const LINKS = 'q-p1-links-meaningful';
		const UNDERLINED = 'q-p1-links-underlined';
		await goTo(FROM_INDEX);
		click(opener());
		const search = document.querySelector('input[data-record-other-filter]');
		input(search, 'destination in its own words');
		const option = document.querySelector(`[data-record-other-list] input[value="${LINKS}"]`);
		check(!!option, 'the search finds a check with a follow-up question');
		option.checked = true;
		change(option);
		check(!document.querySelector('input[data-record-other-follow-up]'), 'no follow-up is asked before a failing answer');
		const no = document.getElementById('guided-record-answer-no');
		no.checked = true;
		change(no);
		const followUpBox = document.querySelector('.guided-record-follow-up');
		const followUpText = ScannerGuided.questionById(UNDERLINED).config.text;
		check(!!followUpBox && followUpBox.querySelector('legend').textContent === ScannerContent.text('guided.record.followUpLegend', { question: followUpText })
			&& followUpBox.querySelectorAll('input[data-record-other-follow-up]').length === 3,
			'a failing answer asks the follow-up question, with its own answers');
		click(document.querySelector('button[data-record-other-save]'));
		await tick();
		check(document.querySelector('[data-record-other-error]').textContent === ScannerContent.text('guided.record.followUpNeeded', { check: ScannerGuided.shortCheckName(LINKS) })
			&& !(LINKS in storage.session.guided.answers)
			&& document.activeElement === document.querySelector('input[data-record-other-follow-up]'),
			'saving without the follow-up says what is needed, writes nothing and moves focus to it');
		const followNo = document.getElementById('guided-record-follow-up-no');
		followNo.checked = true;
		change(followNo);
		const save = document.querySelector('button[data-record-other-save]');
		check(save.textContent.trim() === ScannerContent.text('guided.record.save', { check: ScannerGuided.shortCheckName(LINKS) }), 'the commit names the check by its short name', save.textContent);
		click(save);
		await tick(); await tick();
		const answers = storage.session.guided.answers;
		check((answers[LINKS] || {}).answer === 'no' && (answers[UNDERLINED] || {}).answer === 'no', 'saving records the check and its follow-up', JSON.stringify([answers[LINKS], answers[UNDERLINED]]).slice(0, 200));
		const linksIndex = PLAN.findIndex(step => step.kind === 'check' && step.questionId === LINKS);
		const after = ScannerGuided.nextUnansweredCheckIndex(storage.session, linksIndex - 1);
		check(after !== linksIndex, 'the walkthrough does not stop at the recorded check');
		click(document.getElementById('guided-undo-btn'));
		await tick(); await tick();
		check(!(LINKS in storage.session.guided.answers) && !(UNDERLINED in storage.session.guided.answers), 'undo removes the check and its follow-up');
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll panel record-for-another-check checks passed');
	process.exit(failures ? 1 : 0);
})();
