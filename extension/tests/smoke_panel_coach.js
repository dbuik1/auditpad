// Focused smoke for the Testing coach in the side panel: the coach's trigger
// on a guided check and its settings gating, the request the panel sends in
// each grounding mode (no passages, passages it chose from the bundled WCAG
// 2.2 sources, and the fallback when they cannot load), the coach card with
// its notes, jumps, links, dismissals, ratings and the way back, a failed
// pass, the grounding control in Settings, and the coach offer on the
// tutorial's last step. Drives the real sidepanel.html and sidepanel.js in
// jsdom behind a small chrome.* stub; the worker's answer is scripted.
//
// Run: node extension/tests/smoke_panel_coach.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { orderedIn } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'ordering.js'));

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(cond, msg) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
// The panel's own script order, read from its page, so the smoke loads what
// the panel loads.
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const COACH = 'scanner-testing-coach';

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

let activeWindow = null;

function boot({ aiConfig, session, tutorialFetch = true }) {
	if (activeWindow) { try { activeWindow.close(); } catch (err) {} activeWindow = null; }
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	activeWindow = window;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = { aiConfig: JSON.parse(JSON.stringify(aiConfig)) };
	const sessionStore = {};
	const listeners = [];
	const aiRuns = [];
	const state = { response: null };
	window.chrome = {
		storage: {
			local: {
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage) out[k] = storage[k]; }); return Promise.resolve(out); },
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
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in sessionStore) out[k] = sessionStore[k]; }); return Promise.resolve(out); },
				set: obj => { Object.keys(obj).forEach(k => { sessionStore[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete sessionStore[k]; }); return Promise.resolve(); },
			},
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:ai-run') {
					aiRuns.push(JSON.parse(JSON.stringify(message)));
					const reply = typeof state.response === 'function' ? state.response(message) : state.response;
					return Promise.resolve(reply || { ok: false, reason: 'failed' });
				}
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: 'https://example.test/', title: 'Example' } });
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
	if (tutorialFetch) {
		window.fetch = url => {
			const file = path.join(ROOT, String(url).replace(/^chrome-extension:\/\/smoke\//, ''));
			if (!fs.existsSync(file)) return Promise.reject(new Error('no such bundled file'));
			const body = fs.readFileSync(file, 'utf8');
			return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(body)) });
		};
	}
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	if (session) storage.session = JSON.parse(JSON.stringify(session));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
	const changeStored = (key, value) => {
		storage[key] = value;
		listeners.forEach(fn => fn({ [key]: { newValue: value } }, 'local'));
	};
	// Moves the walkthrough to the check through a write from elsewhere, the
	// way another panel or the worker would, using the plan the panel builds.
	const toCheck = async () => {
		await tick(); await tick();
		const current = JSON.parse(JSON.stringify(storage.session));
		const plan = window.eval(`ScannerGuided.buildGuidedPlan(${JSON.stringify(current)})`);
		current.guided.planIndex = plan.findIndex(step => step.kind === 'check' && step.questionId === QID);
		storage.session = current;
		listeners.forEach(fn => fn({ session: { newValue: Object.assign({}, current, { rev: 'foreign-coach' }) } }, 'local'));
		await tick(); await tick();
	};
	return { window, document: window.document, storage, sessionStore, aiRuns, state, click, changeStored, toCheck };
}

const QID = 'q-p1-alttext-exists';
const SESSION = {
	settings: { includeTagStrip: true },
	pages: { 'https://example.test/': { url: 'https://example.test/', title: 'Example', elementTypes: ['images'] } },
	samplePlan: [{ id: 'sp-1', url: 'https://example.test/', name: 'Example' }],
	findings: [],
	parked: [],
	guided: { answers: { [QID]: { answer: 'yes', reportText: 'Every image on the sample had a text alternative.' } }, planIndex: 0 },
};
const AI_READY = {
	version: 1,
	enabled: true,
	baseUrl: 'https://ai.example.test/v1',
	model: 'example-text-model',
	apiKey: 'sk-not-a-real-key-0000',
	keyOrigin: 'https://ai.example.test',
	features: { [COACH]: true },
	contextOptions: {},
	zeroDataRetention: true,
	coach: true,
	coachGrounding: 'curated',
};
const WcagExceptions = require(path.join(ROOT, 'shared', 'wcag-exceptions.js'));
const ENTRY = WcagExceptions.forCriteria(['1.1.1'])[0];
const NOTES = [
	{ kind: 'possible-exception', criterion: '1.1.1', grounding: 'curated', exception_id: ENTRY ? ENTRY.id : '', evidence_quote: '', source: '', message: 'Check whether any of these images are decorative and could carry empty alt text.', field: 'reportText' },
	{ kind: 'missing-evidence', criterion: '1.1.1', grounding: 'curated', exception_id: '', evidence_quote: '', source: '', message: 'Check whether a screenshot shows the images you assessed.', field: 'screenshot' },
];
function answered(notes, extra) {
	return Object.assign({
		ok: true, notes, mode: 'curated', fallback: false, askedCount: 1, provenance: {},
		feedback: { input: { questionText: 'Check text' }, output: { notes }, promptVersion: 2, model: 'example-text-model' },
	}, extra || {});
}

(async () => {
	console.log('Testing coach in the side panel');
	check(!!ENTRY, 'the curated list holds an entry for the criterion the check maps to');
	check(orderedIn(SHARED, 'fettle-ai.js', 'wcag-exceptions.js', 'workbench-wcag-retrieval.js', 'workbench-coach.js', 'ai-scanner.js'),
		'the panel loads the coach modules after the AI client and before the Scanner AI module');
	check(/const WCAG_SOURCES_SCRIPT = '\.\.\/vendor\/wcag-sources\.js';/.test(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'))
		&& fs.existsSync(path.join(ROOT, 'vendor', 'wcag-sources.js')),
		'the panel names the bundled WCAG 2.2 sources file it loads, and the file ships');

	// ---- The trigger on the check, and the curated pass ----------------
	{
		const panel = boot({ aiConfig: AI_READY, session: SESSION });
		const { document, window, click, aiRuns, state, storage } = panel;
		await panel.toCheck();
		// The coach is the step's one AI slot: its notes render in the step,
		// under the slot's line, above Previous and Next.
		const card = document.getElementById('guided-stage-card');
		const slot = () => card.querySelector(`[data-role="ai-coach"][data-question-id="${QID}"]`);
		const notesHost = () => (slot() ? slot().querySelector('[data-role="ai-coach-notes"]') : null);
		const trigger = document.querySelector(`#guided-stage-card button[data-guided-ai-coach="${QID}"]`);
		check(!!trigger && trigger.classList.contains('ai-trigger') && trigger.textContent.trim() === window.ScannerContent.text('ai.coach.action'),
			'a guided check carries the coach trigger, marked as AI');
		check(!document.getElementById('guided-coach-card') && !!notesHost() && notesHost().innerHTML === '' && !card.querySelector('.ai-coach-note'),
			'the coach slot holds no notes until the coach is asked, and no separate coach card exists');
		check(!!slot() && !!(slot().compareDocumentPosition(document.querySelector('.guided-stage-nav')) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the coach slot sits in the step, above the step navigation');

		state.response = answered(NOTES);
		trigger.focus();
		click(trigger);
		await tick(); await tick();
		check(aiRuns.length === 1 && aiRuns[0].feature === COACH && aiRuns[0].questionId === QID,
			'asking sends one coach pass for the check');
		check(!('passages' in aiRuns[0]) && Object.keys(aiRuns[0]).sort().join(',') === 'feature,questionId,type',
			'a pass grounded in the curated list sends the check id and nothing else from the panel');
		const line = document.querySelector(`#guided-stage-card [data-role="ai-coach"][data-question-id="${QID}"] [data-role="ai-coach-status"]`);
		check(!!line && line.getAttribute('role') === 'status' && line.textContent === window.ScannerContent.text('ai.coach.shown', { count: 2 }),
			'the check says how many notes there are and where they are shown');
		check(document.activeElement === trigger, 'focus stays on the trigger that asked');
		const list = notesHost() ? notesHost().querySelector('ul.ai-coach-notes') : null;
		check(!!list && list.getAttribute('aria-label') === window.ScannerContent.text('ai.coachOffer.label')
			&& trigger.classList.contains('ai-trigger') && !!trigger.querySelector('svg'),
			'the notes are named as the AI Testing coach’s, under the slot’s trigger, which is marked as AI');
		const checkName = window.ScannerGuided.questionById(QID).config.text;
		check(!!list && slot().contains(list) && card.textContent.split(checkName).length - 1 === 1,
			'the notes sit in the step of the check they are about, which names that check once');
		check(!notesHost().querySelector('[role="status"]') && !notesHost().querySelector('[aria-live]'),
			'the notes hold no second live region – the check line is the one');
		const notes = Array.from(card.querySelectorAll('.ai-coach-note'));
		check(notes.length === 2 && notes[0].textContent.includes(NOTES[0].message), 'the card lists the notes');
		check(notes[0].textContent.includes(window.ScannerContent.text('ai.coach.grounding.curated', { summary: ENTRY.summary })),
			'a curated note says which entry it rests on');
		const source = notes[0].querySelector('a.ai-coach-source');
		check(!!source && source.getAttribute('target') === '_blank' && /noopener/.test(source.getAttribute('rel'))
			&& /^https:\/\/www\.w3\.org\//.test(source.getAttribute('href'))
			&& source.querySelector('.visually-hidden').textContent.trim() === window.ScannerContent.text('ai.coach.newTab'),
			'a note links what it rests on, and says the link opens a new tab');
		check(notes.every(note => note.querySelectorAll('.ai-rating-btn').length === 2), 'each note carries its own rating pair');

		// The notes follow the check's line directly, so no control is needed
		// to reach them.
		check(!!line && line.closest('p').nextElementSibling === notesHost() && !document.querySelector('button[data-guided-coach-show]'),
			'the notes follow the check’s line directly, with no control between them');

		// Jump: the report wording field and the screenshot buttons.
		const jumps = Array.from(card.querySelectorAll('button[data-guided-coach-jump]'));
		check(jumps.length === 2 && jumps[0].textContent.trim() === window.ScannerContent.text('ai.coach.jump', { field: window.ScannerContent.text('ai.coach.field.reportText') }),
			'a note that names a field offers the jump to it');
		click(jumps[0]);
		await tick();
		check(document.activeElement === document.getElementById(`guided-report-text-${QID}`), 'the jump moves focus to the report wording field');
		click(jumps[1]);
		await tick();
		check(document.activeElement && document.activeElement.dataset.guidedCapture === QID, 'a screenshot note jumps to the capture button');
		check(storage.session.guided.answers[QID].reportText === SESSION.guided.answers[QID].reportText && !storage.aiFeedback,
			'reading, following and jumping write nothing');

		// Rating one note keeps a record for that note alone.
		click(notes[0].querySelector('.ai-rating-btn[data-ai-rating="useful"]'));
		await tick(); await tick();
		const kept = storage.aiFeedback || [];
		check(kept.length === 1 && kept[0].feature === COACH && kept[0].verdict === 'useful'
			&& kept[0].coach && kept[0].coach.kind === 'possible-exception' && kept[0].coach.grounding === 'curated' && kept[0].coach.citedId === ENTRY.id
			&& kept[0].output && kept[0].output.message === NOTES[0].message,
			'rating a note keeps one record for that note, with its kind, grounding and citation');

		// Dismiss: focus moves on; the last dismissal hands focus to the trigger.
		click(card.querySelector('button[data-guided-coach-dismiss][data-coach-note="0"]'));
		await tick();
		check(card.querySelectorAll('.ai-coach-note').length === 1, 'a dismissed note leaves the card');
		check(document.activeElement && document.activeElement.matches('button[data-guided-coach-dismiss][data-coach-note="1"]'),
			'focus moves to the next note’s Dismiss');
		check(document.getElementById('guided-announce').textContent === window.ScannerContent.text('ai.coach.dismissed'), 'the dismissal is announced');
		check(line.textContent === window.ScannerContent.text('ai.coach.shownOne'), 'the check’s line follows the count');
		await tick(); await tick();
		const afterDismiss = storage.aiFeedback || [];
		check(afterDismiss.length === 1 && afterDismiss[0].outcome === 'dismissed' && afterDismiss[0].events.some(event => event.type === 'dismissed'),
			'dismissing a rated note adds the dismissal to its record');
		click(card.querySelector('button[data-guided-coach-dismiss][data-coach-note="1"]'));
		await tick(); await tick();
		check(document.activeElement && document.activeElement.matches(`#guided-stage-card button[data-guided-ai-coach="${QID}"]`),
			'with no note left focus goes to the check’s coach trigger');
		check(line.textContent === window.ScannerContent.text('ai.coach.none') && !card.querySelector('.ai-coach-note')
			&& card.textContent.split(window.ScannerContent.text('ai.coach.none')).length - 1 === 1,
			'the check’s line then says there are no notes, once');
		check((storage.aiFeedback || []).length === 2, 'an unrated note that is dismissed is kept as a dismissal');

		// A failed pass says why, and the card offers it again.
		state.response = { ok: false, reason: 'disabled' };
		click(document.querySelector(`#guided-stage-card button[data-guided-ai-coach="${QID}"]`));
		await tick(); await tick();
		check(line.isConnected && line.textContent === window.ScannerContent.text('ai.run.disabled') && line.classList.contains('is-error'),
			'a refused pass says why on the check');
		const again = slot().querySelector('button[data-guided-ai-coach].ai-trigger');
		check(!!again && again.textContent.trim() === window.ScannerContent.text('ai.coach.action.again')
			&& slot().querySelectorAll('button[data-guided-ai-coach]').length === 1,
			'the slot’s one trigger offers the pass again');
		state.response = answered([]);
		again.focus();
		click(again);
		await tick(); await tick();
		check(aiRuns.length === 3 && line.textContent === window.ScannerContent.text('ai.coach.none'), 'asking again runs a new pass');
		check(document.activeElement === again, 'a pass asked again leaves focus on the trigger');

		// Turning the coach off takes the trigger and the notes away.
		panel.changeStored('aiConfig', Object.assign({}, AI_READY, { coach: false }));
		await tick(); await tick();
		check(!document.querySelector('#guided-stage-card button[data-guided-ai-coach]') && !slot() && !card.querySelector('.ai-coach-note'),
			'with the coach off the check has no trigger and no notes');
		panel.changeStored('aiConfig', Object.assign({}, AI_READY, { features: { [COACH]: false } }));
		await tick(); await tick();
		check(!document.querySelector('#guided-stage-card button[data-guided-ai-coach]'), 'with the coach pass switched off the check has no trigger');
		panel.changeStored('aiConfig', Object.assign({}, AI_READY, { enabled: false }));
		await tick(); await tick();
		check(!document.querySelector('#guided-stage-card button[data-guided-ai-coach]'), 'with AI assistance off the check has no trigger');
	}

	// ---- The WCAG 2.2 sources: chosen in the panel, and the fallback ----
	{
		const panel = boot({ aiConfig: Object.assign({}, AI_READY, { coachGrounding: 'wcag-sources' }), session: SESSION });
		const { document, window, click, aiRuns, state } = panel;
		await panel.toCheck();
		state.response = message => answered([], { mode: Array.isArray(message.passages) ? 'wcag-sources' : 'curated', fallback: !Array.isArray(message.passages) });
		click(document.querySelector(`#guided-stage-card button[data-guided-ai-coach="${QID}"]`));
		await tick();
		const loader = document.querySelector('script[data-fettle-wcag-sources]');
		check(!!loader && loader.getAttribute('src') === '../vendor/wcag-sources.js', 'the panel loads the bundled WCAG 2.2 sources from its own package');
		check(aiRuns.length === 0, 'nothing is sent while the sources load');
		loader.dispatchEvent(new window.Event('error'));
		await tick(); await tick();
		check(aiRuns.length === 1 && aiRuns[0].passages === null, 'sources that cannot load are sent as none, so the pass runs on the curated list');
		const card = document.querySelector(`#guided-stage-card [data-role="ai-coach"][data-question-id="${QID}"]`);
		check(!!card && card.textContent.includes(window.ScannerContent.text('ai.coach.sourcesUnavailable')), 'the coach slot says the run used the curated list');

		// Loaded: the panel chooses the passages for the check.
		window.eval(fs.readFileSync(path.join(ROOT, 'vendor', 'wcag-sources.js'), 'utf8'));
		click(document.querySelector(`#guided-stage-card button[data-guided-ai-coach="${QID}"]`));
		await tick(); await tick();
		const sent = aiRuns[1] || {};
		check(Array.isArray(sent.passages) && sent.passages.length > 0
			&& sent.passages.every(passage => /^(?:wcag22|understanding)\//.test(passage.id) && ['normative', 'informative'].includes(passage.kind) && passage.text),
			'with the sources loaded the panel sends the passages it chose');
		check(sent.passages && sent.passages.some(passage => passage.criterion === '1.1.1'), 'the passages include the mapped criterion’s own text');
		check(!JSON.stringify(sent).includes(SESSION.guided.answers[QID].reportText) && !JSON.stringify(sent).includes('example.test'),
			'the words searched with stay in the panel; only W3C text is sent with the check id');
		const passage = sent.passages.find(item => item.criterion === '1.1.1');
		const quote = passage.text.split(/(?<=\.)\s/)[0].slice(0, 120);
		state.response = answered([{ kind: 'possible-exception', criterion: '1.1.1', grounding: 'wcag-sources', exception_id: '', evidence_quote: quote, source: passage.id, message: 'Check whether any image here is a control with its own name.', field: '' }], { mode: 'wcag-sources' });
		click(document.querySelector(`#guided-stage-card button[data-guided-ai-coach="${QID}"]`));
		await tick(); await tick();
		const note = card.querySelector('.ai-coach-note');
		check(!!note && note.textContent.includes(quote.slice(0, 40)) && note.textContent.includes(window.ScannerContent.text('ai.coach.passage.normative')),
			'a quoting note shows the words quoted and says whether they are normative');
		const link = note && note.querySelector('a.ai-coach-source');
		check(!!link && /^https:\/\/www\.w3\.org\//.test(link.getAttribute('href')) && /WCAG 2\.2/.test(link.textContent),
			'a quoting note links the passage it quotes');
		check(!note.querySelector('button[data-guided-coach-jump]'), 'a note about the check as a whole offers no jump');
	}

	// ---- The grounding control and settings gating -----------------------
	{
		const panel = boot({ aiConfig: Object.assign({}, AI_READY, { coachGrounding: undefined, features: {} }), session: SESSION });
		const { document, window, click, storage } = panel;
		await panel.toCheck();
		check(!document.querySelector('#guided-stage-card button[data-guided-ai-coach]'),
			'a coach turned on before the Scanner had a pass offers no trigger until the pass is switched on');
		click(document.getElementById('settings-btn'));
		await tick(); await tick();
		const coachGroup = document.querySelector('#ai-feature-list .ai-family[data-family="coach"]');
		const radios = Array.from(coachGroup.querySelectorAll('input[name="ai-coach-grounding"]'));
		check(radios.map(radio => radio.value).join(',') === 'wcag-sources,curated,model'
			&& radios.find(radio => radio.checked).value === 'wcag-sources'
			&& coachGroup.querySelector('fieldset.ai-coach-grounding legend').textContent === window.ScannerContent.text('ai.panel.coach.groundingLegend'),
			'Settings offer the three groundings, the default selected');
		check(radios.every(radio => !radio.disabled), 'the grounding can be chosen whatever the coach switch says');
		const passRow = coachGroup.querySelector(`.ai-feature-toggle[value="${COACH}"]`);
		const coachSwitch = document.getElementById('ai-coach');
		check(!!coachSwitch && !coachSwitch.checked && !!passRow && passRow.disabled,
			'with the coach flag stored on and the pass never stored, the Testing coach switch shows off, as the coach is');
		coachSwitch.checked = true;
		coachSwitch.dispatchEvent(new window.Event('change', { bubbles: true }));
		check(!passRow.disabled && passRow.checked, 'turning the switch on makes the pass usable, ticked');
		check(coachGroup.querySelector('.ai-coach-grounding').compareDocumentPosition(document.getElementById('ai-coach-rows-off')) & window.Node.DOCUMENT_POSITION_FOLLOWING,
			'the grounding sits under the coach switch, above the coach’s features');
		document.getElementById('ai-key').value = 'sk-not-a-real-key-0000';
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(!('coachGrounding' in storage.aiConfig) && storage.aiConfig.features[COACH] === true
			&& storage.aiConfig.coach === true && storage.aiConfig.enabled === true,
			'saving with the default grounding stores none, and stores the coach, its pass and AI assistance on');
		check(!!document.querySelector('#guided-stage-card button[data-guided-ai-coach]'), 'once saved the check offers the coach');
		document.getElementById('ai-coach-grounding-model').checked = true;
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storage.aiConfig.coachGrounding === 'model', 'choosing a grounding and saving stores it');
		check(document.getElementById('ai-coach-grounding-model').checked, 'the settings show the stored grounding');
		document.getElementById('ai-coach').checked = false;
		document.getElementById('ai-coach').dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storage.aiConfig.coach === false && storage.aiConfig.coachGrounding === 'model' && storage.aiConfig.features[COACH] === true,
			'turning the coach off keeps the grounding and the pass switch, dormant');
		// A page check runs without the Testing coach: its row is never
		// disabled, and turning it on keeps the coach pass off.
		const linkRow = document.querySelector('#ai-feature-list .ai-family[data-family="checks"] .ai-feature-toggle[value="link-text-second-opinion"]');
		check(!!linkRow && !linkRow.disabled && !coachGroup.contains(linkRow), 'a page check sits outside the Testing coach, usable with the coach off');
		linkRow.checked = true;
		linkRow.dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.getElementById('ai-save-btn'));
		await tick(); await tick();
		check(storage.aiConfig.coach === true && storage.aiConfig.features['link-text-second-opinion'] === true
			&& storage.aiConfig.features[COACH] === false && document.getElementById('ai-coach').checked === false,
			'a page check on with the coach off stores the check on and the coach pass off');
		check(!document.querySelector('#guided-stage-card button[data-guided-ai-coach]'), 'with only a page check on the check offers no coach');
	}

	// ---- The coach offer on the tutorial's last step ---------------------
	async function walkToLastStep(panel) {
		const { document, window, click } = panel;
		click(document.getElementById('tutorial-start-btn'));
		await tick(); await tick();
		for (let moves = 0; moves < 60 && panel.storage.tutorialState; moves += 1) {
			const position = window.eval(`ScannerTutorial.stepAt(${JSON.stringify(panel.storage.tutorialState)})`);
			if (position.last) return position;
			// The practice-page step moves on only once its page has opened.
			if (position.id === 'practice-page') {
				click(document.querySelector('button[data-tutorial-act="open-practice-page"]'));
				await tick(); await tick();
			}
			click(document.getElementById(position.host === 'settings' ? 'settings-tutorial-next' : 'tutorial-next'));
			await tick(); await tick();
		}
		return null;
	}
	{
		const unanswered = Object.assign({}, AI_READY, { features: {} });
		delete unanswered.coach;
		const panel = boot({ aiConfig: unanswered, session: SESSION });
		const { document, window, click, storage } = panel;
		await tick(); await tick();
		const last = await walkToLastStep(panel);
		check(!!last, 'the tutorial walk reaches its last step');
		const box = document.getElementById('tutorial-coach-offer');
		check(!!box && !box.checked && box.closest('label').textContent.trim() === window.ScannerContent.text('tutorial.coachOffer.label'),
			'the last step offers the Testing coach, unticked');
		check(box && box.getAttribute('aria-describedby') === 'tutorial-coach-hint'
			&& document.getElementById('tutorial-coach-hint').textContent === window.ScannerContent.text('tutorial.coachOffer.hint'),
			'the offer says when it takes effect');
		click(document.getElementById(last.host === 'settings' ? 'settings-tutorial-back' : 'tutorial-back'));
		await tick(); await tick();
		check(!document.getElementById('tutorial-coach-offer'), 'only the last step offers the coach');
		click(document.getElementById(last.host === 'settings' ? 'settings-tutorial-next' : 'tutorial-next'));
		await tick(); await tick();
		const again = document.getElementById('tutorial-coach-offer');
		again.checked = true;
		again.dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.getElementById(last.host === 'settings' ? 'settings-tutorial-next' : 'tutorial-next'));
		await tick(); await tick(); await tick();
		check(!storage.tutorialState && storage.aiConfig.coach === true && storage.aiConfig.features[COACH] === true,
			'finishing with the offer ticked turns the coach and its pass on');
		check(document.getElementById('tutorial-announce').textContent
			=== `${window.ScannerContent.text('tutorial.finished')} ${window.ScannerContent.text('tutorial.coachOn')}`,
			'the finish says the coach is on and where to turn it off');
		await walkToLastStep(panel);
		check(!document.getElementById('tutorial-coach-offer'), 'a replay offers nothing once the coach is on');
		click(document.getElementById('tutorial-leave'));
		await tick(); await tick();
	}
	{
		const unanswered = Object.assign({}, AI_READY, { features: {}, enabled: false, model: '' });
		delete unanswered.coach;
		const panel = boot({ aiConfig: unanswered, session: SESSION });
		const { document, window, click, storage } = panel;
		await tick(); await tick();
		const last = await walkToLastStep(panel);
		const box = document.getElementById('tutorial-coach-offer');
		check(!!box && box.getAttribute('aria-describedby') === 'tutorial-coach-hint tutorial-coach-setup'
			&& document.getElementById('tutorial-coach-setup').textContent === window.ScannerContent.text('tutorial.coachOffer.notSetUp'),
			'with AI assistance not set up the offer says what the coach needs');
		click(document.getElementById(last.host === 'settings' ? 'settings-tutorial-next' : 'tutorial-next'));
		await tick(); await tick(); await tick();
		check(storage.aiConfig.coach === false && (storage.aiConfig.features || {})[COACH] !== true,
			'finishing past the offer unticked answers the coach question no');
		check(document.getElementById('tutorial-announce').textContent === window.ScannerContent.text('tutorial.finished'),
			'an unticked finish announces the finish alone');
	}
	{
		const unanswered = Object.assign({}, AI_READY, { features: {} });
		delete unanswered.coach;
		const panel = boot({ aiConfig: unanswered, session: SESSION });
		const { document, window, click, storage } = panel;
		await tick(); await tick();
		await walkToLastStep(panel);
		const box = document.getElementById('tutorial-coach-offer');
		box.checked = true;
		box.dispatchEvent(new window.Event('change', { bubbles: true }));
		click(document.getElementById('tutorial-leave'));
		await tick(); await tick(); await tick();
		check(storage.aiConfig.coach === true, 'leaving from the last step with the offer ticked turns the coach on');
		check(document.getElementById('tutorial-announce').textContent
			=== `${window.ScannerContent.text('tutorial.closed')} ${window.ScannerContent.text('tutorial.coachOn')}`,
			'leaving says the coach is on');
	}
	{
		const unanswered = Object.assign({}, AI_READY, { features: {} });
		delete unanswered.coach;
		const panel = boot({ aiConfig: unanswered, session: SESSION });
		const { document, click, storage } = panel;
		await tick(); await tick();
		click(document.getElementById('tutorial-start-btn'));
		await tick(); await tick();
		click(document.getElementById('settings-tutorial-leave'));
		await tick(); await tick();
		check(!('coach' in storage.aiConfig), 'leaving before the last step answers nothing');
	}

	if (activeWindow) { try { activeWindow.close(); } catch (err) {} activeWindow = null; }
	if (failures) { console.error(`FAILED (${failures})`); process.exit(1); }
	console.log('All panel coach checks passed.');
	process.exit(0);
})();
