'use strict';

/* Smoke test — the fourth answer and combinations not tested in the Scanner.
   Run with: node extension/tests/smoke_not_tested_card.js

   Covers the shared walkthrough logic (shared/guided.js), the export envelope
   (shared/export.js) and the on-page card (content/card.js, in jsdom):
   - "Could not test" is an answer that counts only once its reason is saved,
     and the walkthrough stays on the check until then;
   - a combination not tested is recorded on eligible checks only, replaces
     its own earlier entry, and is undone as one action;
   - the export carries the answer, its reason and the combinations, and the
     validator accepts them;
   - the card shows the fourth answer and its key, the reason strip with its
     required-field error, and the combination form, and sends what the
     auditor typed.

   Standalone, no test framework — asserts and exits explicitly. */

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const { orderedIn } = require(path.join(ROOT, '..', 'tests', 'js', 'helpers', 'ordering.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

const SCREEN_READER_CHECK = 'q-p4-jaws-read-all';
const BROWSER_CHECK = 'q-p2-keyboard-access';
const PLAIN_CHECK = 'q-p1-color-only';

function sessionOn(questionId) {
	const session = { guided: ScannerGuided.defaultGuided(), pages: {}, samplePlan: [], findings: [] };
	const plan = ScannerGuided.buildGuidedPlan(session);
	ScannerGuided.setPlanIndex(session.guided, plan.findIndex(step => step.questionId === questionId));
	return session;
}

// ---- The answer and its reason ----
{
	const session = sessionOn(SCREEN_READER_CHECK);
	const startIndex = session.guided.planIndex;
	const answered = ScannerGuided.answerCurrentStep(session, 'untested', { advance: true });
	check('Could not test is accepted as an answer', answered.ok && answered.answer === 'untested', JSON.stringify(answered));
	check('without its reason the answer needs one and the walkthrough stays put',
		answered.needsReason === true && !answered.advanced && session.guided.planIndex === startIndex);
	check('an answer still waiting for its reason is not counted as answered',
		ScannerGuided.guidedProgress(session).answered === 0 && ScannerGuided.answeredCount(session.guided) === 0);
	check('the reason-needed answer is counted separately',
		JSON.stringify(ScannerGuided.notTestedCounts(session.guided)) === JSON.stringify({ untested: 1, needsReason: 1 }));
	const payload = ScannerGuided.cardPayload(session);
	check('the card payload opens the reason strip on the check',
		payload.notTested && payload.notTested.questionId === SCREEN_READER_CHECK && payload.notTested.needsReason === true);
	check('combinations are not offered once the check is not tested at all',
		payload.combinations && payload.combinations.offered === false);

	const blank = ScannerGuided.saveUntestedReasonToCurrentStep(session, '   ');
	check('a blank reason is refused with what to do', !blank.ok && blank.error === ScannerContent.text('guided.untested.reasonError'));
	const saved = ScannerGuided.saveUntestedReasonToCurrentStep(session, '  No screen reader   licence. ');
	check('saving the reason completes the check and moves on',
		saved.ok && saved.advanced && session.guided.planIndex !== startIndex
		&& session.guided.answers[SCREEN_READER_CHECK].untestedReason === 'No screen reader licence.');
	check('a check with its reason counts as answered',
		ScannerGuided.guidedProgress(session).answered === 1
		&& JSON.stringify(ScannerGuided.notTestedCounts(session.guided)) === JSON.stringify({ untested: 1, needsReason: 0 }));

	ScannerGuided.applyAnswer(session.guided, SCREEN_READER_CHECK, { answer: 'yes' });
	check('the reason is dropped when the answer changes', !('untestedReason' in session.guided.answers[SCREEN_READER_CHECK]));
}

// ---- Combinations not tested ----
{
	const plain = sessionOn(PLAIN_CHECK);
	const refused = ScannerGuided.addCombinationToCurrentStep(plain, { browser: 'Firefox', assistiveTech: '', reason: 'No Firefox.' });
	check('a check that is neither browser-sensitive nor a screen-reader check takes no combination',
		!refused.ok && !plain.guided.answers[PLAIN_CHECK] && ScannerGuided.cardPayload(plain).combinations === null);

	const session = sessionOn(BROWSER_CHECK);
	check('a browser-sensitive check offers combinations', ScannerGuided.cardPayload(session).combinations.offered === true);
	const noReason = ScannerGuided.addCombinationToCurrentStep(session, { browser: 'Firefox', assistiveTech: 'NVDA', reason: ' ' });
	check('a combination needs a reason', !noReason.ok && !session.guided.answers[BROWSER_CHECK]);
	const first = ScannerGuided.addCombinationToCurrentStep(session, { browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA stopped responding.' });
	check('a combination is recorded before the answer, and the walkthrough stays on the check',
		first.ok && first.phrase.includes('NVDA') && first.phrase.includes('Firefox')
		&& session.guided.answers[BROWSER_CHECK].answer === ''
		&& session.guided.answers[BROWSER_CHECK].untestedCombinations.length === 1);
	ScannerGuided.addCombinationToCurrentStep(session, { browser: 'Safari', assistiveTech: '', reason: 'No Mac available.' });
	ScannerGuided.addCombinationToCurrentStep(session, { browser: 'firefox', assistiveTech: 'nvda', reason: 'NVDA crashed.' });
	const gaps = session.guided.answers[BROWSER_CHECK].untestedCombinations;
	check('the same combination recorded again replaces its reason',
		gaps.length === 2 && gaps.some(gap => gap.reason === 'NVDA crashed.') && !gaps.some(gap => gap.reason === 'NVDA stopped responding.'),
		JSON.stringify(gaps));
	check('the undo names the combination', ScannerGuided.cardPayload(session).undo.label === ScannerContent.text('guided.combination.undo'));
	const undone = ScannerGuided.undoLastAction(session);
	check('undo removes only the last combination change',
		undone.ok && undone.kind === 'combination'
		&& session.guided.answers[BROWSER_CHECK].untestedCombinations.some(gap => gap.reason === 'NVDA stopped responding.')
		&& session.guided.answers[BROWSER_CHECK].untestedCombinations.length === 2);

	const answered = ScannerGuided.answerCurrentStep(session, 'yes', { advance: false });
	check('the check is still answered normally with combinations recorded', answered.ok);
	const backOut = ScannerGuided.undoLastAction(session);
	check('undoing that answer keeps the combinations recorded before it',
		backOut.ok && session.guided.answers[BROWSER_CHECK]
		&& session.guided.answers[BROWSER_CHECK].answer === ''
		&& session.guided.answers[BROWSER_CHECK].untestedCombinations.length === 2);
	ScannerGuided.answerCurrentStep(session, 'yes', { advance: false });

	// Export: the exchange fields, in the format the Workbench reads.
	const sr = sessionOn(SCREEN_READER_CHECK);
	ScannerGuided.answerCurrentStep(sr, 'untested', { advance: false });
	ScannerGuided.saveUntestedReasonToCurrentStep(sr, 'No screen reader licence.');
	ScannerGuided.answerQuestion(sr, 'q-p4-jaws-links', 'untested', {});
	sr.guided.answers[BROWSER_CHECK] = session.guided.answers[BROWSER_CHECK];
	const exported = ScannerExport.buildScannerExport(sr, { exportedAt: '2026-09-24T12:00:00.000Z' });
	const byQuestion = Object.fromEntries(exported.checklistAnswers.map(item => [item.question, item]));
	check('the export carries Could not test with its reason',
		byQuestion[SCREEN_READER_CHECK] && byQuestion[SCREEN_READER_CHECK].answer === 'untested'
		&& byQuestion[SCREEN_READER_CHECK].untestedReason === 'No screen reader licence.',
		JSON.stringify(byQuestion[SCREEN_READER_CHECK]));
	check('an untested answer without its reason exports with an empty reason for the Workbench to ask about',
		byQuestion['q-p4-jaws-links'] && byQuestion['q-p4-jaws-links'].untestedReason === '');
	check('the export carries combinations on a Yes answer, with an empty assistive technology for a browser-only gap',
		byQuestion[BROWSER_CHECK] && byQuestion[BROWSER_CHECK].answer === 'yes'
		&& JSON.stringify(byQuestion[BROWSER_CHECK].untestedCombinations) === JSON.stringify([
			{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA stopped responding.' },
			{ browser: 'Safari', assistiveTech: '', reason: 'No Mac available.' },
		]),
		JSON.stringify(byQuestion[BROWSER_CHECK]));
	const problems = ScannerExport.validateScannerExport(exported);
	check('the validator accepts the new answer and its fields', problems.length === 0, problems.join(' | '));
	const broken = JSON.parse(JSON.stringify(exported));
	broken.checklistAnswers.find(item => item.question === BROWSER_CHECK).untestedCombinations[0].reason = '';
	broken.checklistAnswers.find(item => item.question === BROWSER_CHECK).untestedReason = 'Stray.';
	const brokenProblems = ScannerExport.validateScannerExport(broken);
	const brokenLabel = `Checklist answer ${broken.checklistAnswers.findIndex(item => item.question === BROWSER_CHECK) + 1}`;
	check('the validator refuses a combination without a reason and a reason on a Yes answer',
		brokenProblems.length === 2 && brokenProblems.every(problem => problem.startsWith(`${brokenLabel}:`)),
		brokenProblems.join(' | '));
}

// ---- The on-page card ----
let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	process.exit(1);
}

const dom = new JSDOM('<!DOCTYPE html><html><body><main><h1>Page</h1></main></body></html>', {
	url: 'https://example.test/page',
	runScripts: 'outside-only',
});
const { window } = dom;
const { document } = window;
window.ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
window.ScannerPalette = require(path.join(ROOT, 'shared', 'palette.js'));
window.ScannerKeyboard = require(path.join(ROOT, 'shared', 'keyboard-bindings.js'));
const sent = [];
let onMessage = null;
window.chrome = {
	runtime: {
		sendMessage(message) { sent.push(message); return Promise.resolve({ ok: true }); },
		onMessage: { addListener(fn) { onMessage = fn; } },
	},
	storage: { onChanged: { addListener() {} } },
};
const shadowRoots = [];
const realAttachShadow = window.Element.prototype.attachShadow;
window.Element.prototype.attachShadow = function (init) {
	const root = realAttachShadow.call(this, init);
	shadowRoots.push(root);
	return root;
};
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
window.eval(fs.readFileSync(path.join(ROOT, 'content', 'card.js'), 'utf8'));
const compactMql = mediaQueries.find(q => /max-height:\s*360px/.test(q.media));

const basePayload = {
	stepNumber: 61, stepCount: 99, stepType: 'check', kind: 'check',
	questionId: BROWSER_CHECK, questionText: 'Can every control be reached and used with the keyboard alone?',
	progress: { answered: 2, total: 86 }, stageProgress: { answered: 2, total: 6 },
	naAllowed: true, failing: false, note: '', answer: '', style: 'minimal', theme: 'light',
	walker: null, samplePageCount: 1, collapsed: false, quiet: false, commandKeys: {},
	notTested: null,
	combinations: { offered: true, browsers: ['Chrome', 'Edge', 'Firefox', 'Safari'], assistiveTech: ['NVDA', 'JAWS'], gaps: [], saved: {} },
	rememberOffered: true,
};
let seq = 0;
function show(patch) {
	seq += 1;
	onMessage({ type: 'card:update', seq, payload: Object.assign({}, basePayload, patch) }, {}, () => {});
}
function key(target, keyName, extra) {
	target.dispatchEvent(new window.KeyboardEvent('keydown', Object.assign({ key: keyName, bubbles: true, composed: true, cancelable: true }, extra || {})));
}
function lastSent() { return sent[sent.length - 1] || {}; }

show({});
const host = document.getElementById('__a11y-scanner-card');
const shadow = shadowRoots.find(root => root.host === host);
const q = selector => shadow.querySelector(selector);

{
	const untested = q('button[data-verb="untested"]');
	const answerVerbs = Array.from(shadow.querySelectorAll('.answer-host .actions button[data-verb]')).map(b => b.dataset.verb);
	check('the answer row offers four answers, Could not test last',
		answerVerbs.slice(0, 4).join(',') === 'yes,no,na,untested', answerVerbs.join(','));
	check('Could not test is labelled, keyed 4 and equal in weight to the others',
		untested && untested.textContent.startsWith(ScannerContent.text('answer.untested')) && untested.getAttribute('aria-keyshortcuts') === '4'
		&& !untested.classList.contains('primary') && !untested.classList.contains('ghost'));
	const untestedChip = untested && untested.querySelector('.key-chip');
	check('non-compact Could not test shows a visible 4 key chip without duplicating Card keys prose',
		!!untestedChip && untestedChip.textContent === '4' && !/Card keys:/.test(shadow.querySelector('.card').textContent));
	compactMql.setMatches(true);
	const compactToggle = q('button[data-verb="compact-toggle"]');
	if (compactToggle && compactToggle.getAttribute('aria-expanded') === 'false') compactToggle.click();
	check('in compact mode, a key hint names the 4 key', Array.from(shadow.querySelectorAll('.card p.hint')).some(line => /(?:^|[\s:,])4 \S/.test(line.textContent)));
	compactMql.setMatches(false);
	const add = q('button[data-verb="add-combination"]');
	check('an eligible check offers Add a combination not tested as a ghost action',
		add && add.textContent === ScannerContent.text('guided.combination.add') && add.classList.contains('ghost'));

	q('button[data-verb="yes"]').focus();
	key(q('button[data-verb="yes"]'), '4');
	check('the 4 key sends the untested answer', lastSent().verb === 'untested');

	add.click();
	const browser = q('select[data-role="combo-browser"]');
	const at = q('select[data-role="combo-at"]');
	check('opening the form moves focus to the browser choice', shadow.activeElement === browser);
	check('the assistive technology choice starts with browser only, then the audit tools',
		at && Array.from(at.options).map(o => o.textContent).join(',') === [ScannerContent.text('guided.combination.browserOnly'), 'NVDA', 'JAWS'].join(','));
	const primaries = Array.from(shadow.querySelectorAll('button.primary')).map(b => b.dataset.verb);
	check('Save combination is the one filled action while the form is open', primaries.join(',') === 'save-combination', primaries.join(','));
	check('the remember choice is offered with where it is saved',
		!!q('input[data-role="combo-remember"]') && q('.card').textContent.includes(ScannerContent.text('guided.untested.rememberHint')));

	browser.value = 'Firefox';
	browser.dispatchEvent(new window.Event('change', { bubbles: true }));
	const atNow = q('select[data-role="combo-at"]');
	atNow.focus();
	atNow.value = 'NVDA';
	atNow.dispatchEvent(new window.Event('change', { bubbles: true }));
	check('a select change keeps focus on it across the rebuild', shadow.activeElement === q('select[data-role="combo-at"]'));
	key(q('select[data-role="combo-at"]'), 'Tab');
	check('Tab from a form control moves within the card', shadow.activeElement === q('textarea[data-role="combo-reason"]'));
	const reason = q('textarea[data-role="combo-reason"]');
	reason.value = 'NVDA stopped responding.';
	reason.dispatchEvent(new window.Event('input', { bubbles: true }));
	key(reason, '1');
	check('typing a digit in the reason sends no answer', lastSent().verb === 'untested');
	q('input[data-role="combo-remember"]').click();
	q('button[data-verb="save-combination"]').click();
	const message = lastSent();
	check('Save combination sends the browser, assistive technology, reason and remember choice',
		message.verb === 'save-combination' && message.browser === 'Firefox' && message.assistiveTech === 'NVDA'
		&& message.reason === 'NVDA stopped responding.' && message.remember === true, JSON.stringify(message));

	show({ combinations: Object.assign({}, basePayload.combinations, {
		gaps: [{ browser: 'Firefox', assistiveTech: 'NVDA', reason: 'NVDA stopped responding.', phrase: 'with NVDA and Firefox' }],
	}), undo: { label: 'Undo combination' } });
	check('the saved combination closes the form and reads above the answers',
		!q('select[data-role="combo-browser"]') && q('.answer-host').textContent.includes(ScannerContent.text('guided.combination.gapLine', { phrase: 'with NVDA and Firefox' })));
	check('focus goes on to the answer', shadow.activeElement === q('button[data-verb="yes"]'));
	check('Undo combination sits beside the outcome line',
		Array.from(shadow.querySelectorAll('button[data-verb="undo"]')).some(b => !b.hidden && b.textContent === 'Undo combination'));

	q('button[data-verb="add-combination"]').click();
	q('select[data-role="combo-browser"]').value = 'Firefox';
	q('select[data-role="combo-browser"]').dispatchEvent(new window.Event('change', { bubbles: true }));
	show({ combinations: Object.assign({}, basePayload.combinations, { saved: { 'firefox|': 'Firefox is not installed on the test machine.' } }) });
	check('a saved limitation for the chosen pair is offered, not inserted',
		q('.card').textContent.includes(ScannerContent.text('guided.combination.savedLimitation', { reason: 'Firefox is not installed on the test machine.' }))
		&& q('textarea[data-role="combo-reason"]').value === '');
	q('button[data-verb="insert-saved-limitation"]').click();
	check('Insert saved limitation fills the reason', q('textarea[data-role="combo-reason"]').value === 'Firefox is not installed on the test machine.');
	q('button[data-verb="cancel-combination"]').click();
	check('Cancel closes the form and returns to Add', !q('select[data-role="combo-browser"]') && shadow.activeElement === q('button[data-verb="add-combination"]'));
}

{
	q('button[data-verb="yes"]').focus();
	key(q('button[data-verb="yes"]'), '4');
	show({
		answer: 'untested',
		notTested: { questionId: BROWSER_CHECK, reason: '', needsReason: true, savedReason: 'No test account was provided.' },
		combinations: Object.assign({}, basePayload.combinations, { offered: false }),
		undo: { label: 'Undo last answer' },
	});
	const field = q('textarea[data-role="card-reason"]');
	const error = q('#card-reason-error');
	check('the answered line says a reason is needed', orderedIn(q('.card').textContent, ScannerContent.text('answer.untested'), ScannerContent.text('guided.untested.reasonNeeded')));
	check('choosing Could not test puts focus in the reason field', shadow.activeElement === field);
	check('the reason field is labelled and marked invalid while empty',
		field && q('label[for="card-reason"]').textContent === ScannerContent.text('guided.untested.reasonLabel')
		&& field.getAttribute('aria-invalid') === 'true' && field.getAttribute('aria-describedby') === 'card-reason-error'
		&& error && !error.hidden && error.textContent === ScannerContent.text('guided.untested.reasonError'));
	const primaries = Array.from(shadow.querySelectorAll('button.primary')).map(b => b.dataset.verb);
	check('Save reason is the one filled action', primaries.join(',') === 'save-reason', primaries.join(','));
	check('no combination is offered on an untested answer', !q('button[data-verb="add-combination"]'));
	check('the 4 key rests with its hidden button', !/4 could not test/.test(q('.card').textContent));
	check('the saved reason is offered, not inserted',
		q('.card').textContent.includes(ScannerContent.text('guided.untested.savedReason', { reason: 'No test account was provided.' })) && field.value === '');

	field.value = 'Live forms were not submitted.';
	field.dispatchEvent(new window.Event('input', { bubbles: true }));
	check('typing a reason clears the error', error.hidden && !field.hasAttribute('aria-invalid'));
	show({
		answer: 'untested',
		notTested: { questionId: BROWSER_CHECK, reason: '', needsReason: true, savedReason: '' },
		combinations: Object.assign({}, basePayload.combinations, { offered: false }),
	});
	check('an unrelated update keeps the typed reason and the focus',
		q('textarea[data-role="card-reason"]').value === 'Live forms were not submitted.'
		&& shadow.activeElement === q('textarea[data-role="card-reason"]'));
	key(q('textarea[data-role="card-reason"]'), 'Enter');
	const message = lastSent();
	check('Enter in the reason field sends Save reason with the reason',
		message.verb === 'save-reason' && message.reason === 'Live forms were not submitted.' && message.remember === false,
		JSON.stringify(message));

	show({
		answer: 'untested', rememberOffered: false,
		notTested: { questionId: BROWSER_CHECK, reason: '', needsReason: true, savedReason: '' },
		combinations: Object.assign({}, basePayload.combinations, { offered: false }),
	});
	check('no remember choice is offered where the worker refuses it', !q('input[data-role="reason-remember"]'));
}

console.log(failures ? `\nFAILED (${failures})` : '\nNot-tested answer and combination checks passed');
process.exit(failures ? 1 : 0);
