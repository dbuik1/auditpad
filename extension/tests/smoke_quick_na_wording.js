// Focused smoke for the quick N/A ("I checked – mark N/A"), offered once a
// fully scanned sample shows none of the check's element types. The reason
// it records is the check's report wording, with tester provenance, since
// the tester confirmed the absence; wording the auditor already wrote for
// the check is kept; and the hidden per-check note is never written. Drives
// the shared rule, the panel's button in jsdom and the worker's card verb,
// cut from the shipped worker source and run in a vm context.
//
// Run: node extension/tests/smoke_quick_na_wording.js   (requires jsdom at the repo root)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const { functionSource } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`); failures += 1; }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const QID = 'q-p1-alttext-exists';
const PAGE = 'https://example.test/';

function absentSession(answers) {
	const session = {
		settings: {},
		pages: { [PAGE]: { url: PAGE, title: 'Example', elementTypes: [] } },
		samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Example' }],
		findings: [],
		parked: [],
		guided: { answers: answers || {}, planIndex: 0 },
	};
	session.guided.planIndex = ScannerGuided.buildGuidedPlan(session).findIndex(step => step.kind === 'check' && step.questionId === QID);
	return session;
}

const SUGGESTION = ScannerGuided.naSuggestion(QID, absentSession(), false);
const TYPED = 'The sample carries no images; the logo is live text.';

// ---- 1. The shared rule ----
{
	check('the invented sample offers the quick N/A', !!SUGGESTION && !!SUGGESTION.wording);
	const patch = ScannerGuided.quickNaWording(undefined, SUGGESTION);
	check('with no wording yet, the reason becomes the report wording with tester provenance',
		!!patch && patch.reportText === SUGGESTION.wording && patch.reportTextProvenance.source === 'tester' && !('note' in patch));
	const generated = { answer: 'na', reportText: 'Template wording.', reportTextProvenance: { source: 'generated' } };
	check('template wording is replaced', !!ScannerGuided.quickNaWording(generated, SUGGESTION));
	check('the auditor\'s own wording is kept',
		ScannerGuided.quickNaWording({ reportText: TYPED, reportTextProvenance: { source: 'tester' } }, SUGGESTION) === null);
	check('an AI draft is kept too',
		ScannerGuided.quickNaWording({ reportText: TYPED, reportTextProvenance: { source: 'ai' } }, SUGGESTION) === null);
	check('no suggestion writes nothing', ScannerGuided.quickNaWording(undefined, null) === null);
}

// ---- 1a. One quick N/A for every surface, and its undo ----
{
	const session = absentSession();
	const at = session.guided.planIndex;
	const result = ScannerGuided.quickNa(session, QID, { advance: true });
	const stored = session.guided.answers[QID] || {};
	check('the shared quick N/A answers N/A with the reason as report wording',
		result.ok === true && result.wordingWritten === true && stored.answer === 'na' && stored.reportText === SUGGESTION.wording
		&& (stored.detectionDisposition || {}).basis === 'detector-absence-confirmed', JSON.stringify(stored).slice(0, 300));
	check('it is the one-action undo, as any answer is', !!session.guided.lastAction && session.guided.lastAction.questionId === QID);
	check('with advance on it moves on, as any passing answer does', result.advanced === true && session.guided.planIndex !== at);
	ScannerGuided.undoLastAction(session);
	check('undo of a first quick N/A leaves the check unanswered and the walkthrough where it was',
		!(QID in session.guided.answers) && session.guided.planIndex === at);

	const refused = ScannerGuided.quickNa(absentSession(), 'q-p1-page-title', {});
	check('a check the detector cannot speak for is refused with the reason', refused.ok === false && refused.error === ScannerContent.text('guided.na.unavailable'));

	// A check answered before keeps its template wording through a quick N/A and its undo.
	const answered = absentSession();
	ScannerGuided.applyAnswer(answered.guided, QID, { answer: 'yes' });
	const before = JSON.stringify(answered.guided.answers[QID]);
	ScannerGuided.quickNa(answered, QID, {});
	check('the quick N/A replaces template wording', answered.guided.answers[QID].reportText === SUGGESTION.wording);
	ScannerGuided.undoLastAction(answered);
	check('undo puts the earlier answer and its template wording back exactly, with no N/A sentence left',
		JSON.stringify(answered.guided.answers[QID]) === before, JSON.stringify(answered.guided.answers[QID]).slice(0, 300));
	check('the panel and the card share the one quick N/A',
		/ScannerGuided\.quickNa\(/.test(functionSource('handleCardQuickNa', 'scanner-worker')));
}

// ---- 2. The panel's button ----
const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

function bootPanel(session) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', (err && err.stack) || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = { session: JSON.parse(JSON.stringify(session)), panelSettings: { panelView: 'guided', tutorialDone: 'done' } };
	window.chrome = {
		storage: {
			local: {
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storage) out[k] = storage[k]; }); return Promise.resolve(out); },
				set: obj => { Object.assign(storage, obj); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			},
			session: { get: () => Promise.resolve({}), set: () => Promise.resolve(), remove: () => Promise.resolve() },
			onChanged: { addListener() {} },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { url: PAGE, title: 'Example' } });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 9 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	window.fetch = () => Promise.reject(new Error('no fetch in this smoke'));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	return { window, document: window.document, storage };
}

async function pressQuickNa(answers, keepOpen) {
	const panel = bootPanel(absentSession(answers));
	await tick(); await tick(); await tick();
	const button = panel.document.querySelector(`button[data-guided-quick-na="${QID}"]`);
	const hint = button && button.getAttribute('aria-describedby') ? panel.document.getElementById(button.getAttribute('aria-describedby')) : null;
	if (button) button.dispatchEvent(new panel.window.Event('click', { bubbles: true }));
	await tick(); await tick();
	const stored = (panel.storage.session.guided.answers || {})[QID] || {};
	const status = (panel.document.getElementById('guided-announce') || {}).textContent || '';
	if (!keepOpen) panel.window.close();
	return { offered: !!button, hintText: hint ? hint.textContent : '', stored, status, panel };
}

// ---- 3. The worker's card verb ----
async function cardQuickNa(answers) {
	const source = functionSource('handleCardQuickNa', 'scanner-worker');
	const session = absentSession(answers);
	const notices = [];
	let written = null;
	const context = vm.createContext({
		ScannerGuided,
		ScannerContent,
		guidedAdvanceSetting: async () => false,
		getSession: async () => JSON.parse(JSON.stringify(session)),
		setSession: async next => { written = next; },
		currentCheckStep: async s => ScannerGuided.buildGuidedPlan(s)[s.guided.planIndex],
		notifyGuidedCommand: notice => { notices.push(notice); },
		updateGuidedBadge: async () => {},
	});
	vm.runInContext(source, context, { filename: 'service-worker.js (handleCardQuickNa)' });
	await context.handleCardQuickNa();
	return { source, notices, stored: written ? (written.guided.answers[QID] || {}) : null };
}

(async () => {
	{
		const fresh = await pressQuickNa();
		check('the panel offers the quick N/A on the invented check', fresh.offered);
		check('the panel\'s quick N/A records N/A with the reason as report wording, tester provenance',
			fresh.stored.answer === 'na' && fresh.stored.reportText === SUGGESTION.wording
			&& (fresh.stored.reportTextProvenance || {}).source === 'tester', JSON.stringify(fresh.stored).slice(0, 300));
		check('the panel\'s quick N/A writes no note', !String(fresh.stored.note || '').trim());
		check('a hint beside the panel\'s quick N/A says it writes report wording',
			fresh.hintText === ScannerContent.text('guided.na.quickHint'), fresh.hintText);

		const undoable = await pressQuickNa(undefined, true);
		const { panel } = undoable;
		check('the panel announces the quick N/A', undoable.status.includes(ScannerContent.text('guided.na.marked')), undoable.status);
		check('the panel\'s quick N/A moves on, as the card\'s does',
			panel.storage.session.guided.planIndex !== absentSession().guided.planIndex);
		const undo = panel.document.getElementById('guided-undo-btn');
		check('the panel\'s quick N/A is undoable', !!undo && !undo.hidden);
		if (undo) undo.dispatchEvent(new panel.window.Event('click', { bubbles: true }));
		await tick(); await tick();
		check('undo in the panel takes the N/A and its wording off the check',
			!(QID in (panel.storage.session.guided.answers || {})) && panel.storage.session.guided.planIndex === absentSession().guided.planIndex,
			JSON.stringify(panel.storage.session.guided.answers[QID] || {}).slice(0, 300));
		panel.window.close();

		const typed = await pressQuickNa({ [QID]: { answer: '', reportText: TYPED, reportTextProvenance: { source: 'tester' }, pages: [], image: '' } });
		check('the panel\'s quick N/A keeps wording the auditor wrote',
			typed.stored.answer === 'na' && typed.stored.reportText === TYPED && typed.stored.reportTextProvenance.source === 'tester'
			&& !String(typed.stored.note || '').trim(), JSON.stringify(typed.stored).slice(0, 300));
	}
	{
		const fresh = await cardQuickNa();
		check('the worker\'s handler is found in the shipped source', !!fresh.source);
		check('the card\'s quick N/A records N/A with the reason as report wording, tester provenance',
			!!fresh.stored && fresh.stored.answer === 'na' && fresh.stored.reportText === SUGGESTION.wording
			&& (fresh.stored.reportTextProvenance || {}).source === 'tester', JSON.stringify(fresh.stored).slice(0, 300));
		check('the card\'s quick N/A writes no note', !!fresh.stored && !String(fresh.stored.note || '').trim());
		check('the card is told it was marked, undoably', fresh.notices.some(n => n && n.ok === true && n.undoable === true
			&& n.text === ScannerContent.text('guided.na.marked')));

		const typed = await cardQuickNa({ [QID]: { answer: '', reportText: TYPED, reportTextProvenance: { source: 'tester' }, pages: [], image: '' } });
		check('the card\'s quick N/A keeps wording the auditor wrote',
			!!typed.stored && typed.stored.answer === 'na' && typed.stored.reportText === TYPED && !String(typed.stored.note || '').trim(),
			JSON.stringify(typed.stored).slice(0, 300));
	}
	console.log(failures ? `\nFAILED (${failures})` : '\nAll quick N/A wording checks passed');
	process.exit(failures ? 1 : 0);
})();
