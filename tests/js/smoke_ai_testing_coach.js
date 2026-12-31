// Focused smoke for the Testing coach: its gate, its pass, its verification,
// its notes and its first-use offer.
//
// With the coach off nothing coach-shaped exists: no coach request travels,
// no coach trigger is in the page and the sidebar's Testing coach card is
// absent. With the coach on, each check carries the coach's own trigger and
// the sidebar carries the card, one line long until the coach is asked. A
// writing action on a check sends its own request alone; the coach's trigger
// sends exactly one coach pass, under its own feature id. The notes render in
// the sidebar card – a plain card, not an AI proposal frame, with no insert
// path – which names the check they are about. The check keeps one status
// line that says the notes are in the Testing coach, is announced, and has a
// control that moves focus to the card; the card has one that moves it back.
// The curated mode sends the curated exceptions for the check's own criteria
// only and drops a note that cites an unknown id or a criterion the check
// does not map; the model mode sends no list and labels every note as the
// model's own knowledge. Each note can move focus to the field it names and
// be dismissed, and none changes an answer or reaches the audit. The first AI
// action of an auditor who never answered the coach question, and has not
// finished the tutorial, carries a one-time offer that stores either answer.
//
// The WCAG sources mode is the one an auditor who never chose a grounding
// gets. Its bundled sources load on the first pass that needs them and never
// with the page; the pass carries passages chosen for the check, and a note
// that names a passage must quote it word for word. A fabricated quote, a
// passage that was not sent and a criterion that is neither the check's own
// nor the quoted passage's are each dropped. A kept note shows the words
// quoted, links the passage, and says whether the text is normative or
// informative. Sources that cannot be loaded leave the pass running on the
// curated list, with a line saying so, and the stored choice untouched.
//
// jsdom fetches no script, so the smoke stands in for the browser at the one
// point it must: it evaluates the bundled file and fires the injected
// script's load event, or fires its error event.
//
// Each request is answered by what it is: the coach pass by its schema name,
// everything else by the queue.
//
// Run: node tests/js/smoke_ai_testing_coach.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { createGate } = require('./helpers/openai-mock');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const WcagExceptions = require(path.join(ROOT, 'app', 'wcag-exceptions.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const WorkbenchWcagRetrieval = require(path.join(ROOT, 'app', 'workbench-wcag-retrieval.js'));
const SOURCES_FILE = path.join(ROOT, WorkbenchWcagRetrieval.SNAPSHOT_SCRIPT);
const WcagSources = require(SOURCES_FILE);

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COACH = WorkbenchCopy.aiFeatures.coach;
const OFFER = COACH.offer;
const QID = 'q-p1-alttext-exists';
const WRITTEN = 'Images on the home page carry no text alternative, measured at 3.1:1.';
const REWRITTEN = 'The images on the home page carry no text alternative, measured at 3.1:1.';
const DECORATION = '1.1.1-decoration';
const VALID_MESSAGE = 'Check whether the banner images are purely decorative before recording them.';

function polishReply() {
	return chatReply({ rewritten: REWRITTEN, changes: ['Added an article.'], uncertain: false });
}

function note(overrides = {}) {
	return Object.assign({
		kind: 'possible-exception',
		criterion: '1.1.1',
		grounding: 'curated',
		exception_id: DECORATION,
		evidence_quote: '',
		source: '',
		message: VALID_MESSAGE,
		field: 'reportText',
	}, overrides);
}

function coachReply(notes) {
	return chatReply({ notes });
}

const isCoachRequest = record => {
	const body = record.body || {};
	const name = body.response_format && body.response_format.json_schema ? body.response_format.json_schema.name : '';
	return name === 'testing-coach';
};

// Answers the coach pass with `coach` and everything else from the queue.
function routeCoach(coach) {
	return record => (isCoachRequest(record) ? (typeof coach === 'function' ? coach(record) : coach) : null);
}

const slot = kit => kit.document.querySelector(`.ai-report-slot[data-question-id="${QID}"]`);
const field = kit => kit.document.querySelector(`.linear-evidence-editor[data-question-id="${QID}"] textarea[data-input-key="reportText"]`);
const trigger = kit => slot(kit).querySelector('.ai-action-btn[data-ai-feature="criterion-prose-polish"]');
const coachTrigger = kit => slot(kit).querySelector('.ai-action-btn[data-ai-feature="testing-coach"]');
const card = kit => kit.document.getElementById('coach-card');
// The card while it shows a pass: it names a check only then.
const coachBlock = kit => (card(kit) && !card(kit).hidden && card(kit).querySelector('.coach-card-check') ? card(kit) : null);
const line = kit => slot(kit).querySelector('.ai-coach-line');
const lineText = kit => line(kit)?.querySelector('[role="status"][aria-live="polite"]')?.textContent;
const coachRequests = kit => kit.completions().filter(isCoachRequest);
const coachContext = kit => {
	const index = kit.completions().findIndex(isCoachRequest);
	return index === -1 ? null : kit.sentContext(index);
};

// The context one coach request carried, read out of the request itself so a
// reply can cite what that request was sent.
function contextOf(record) {
	const messages = (record.body && record.body.messages) || [];
	const user = messages.length ? messages[messages.length - 1].content : '';
	const match = /<<<AUDITPAD-DATA:[^>]*>>>\n([\s\S]*)\n<<<END-AUDITPAD-DATA:/.exec(String(user));
	return match ? JSON.parse(match[1]) : {};
}

// The script element the Workbench injected for the bundled sources, while
// its load is still pending.
const sourcesScript = kit => kit.document.querySelector('script[data-fettle-wcag-sources]');

// What a browser does when the injected script arrives: run it, then fire
// load. And what it does when the file cannot be read: fire error.
function deliverSources(kit) {
	kit.window.eval(fs.readFileSync(SOURCES_FILE, 'utf8'));
	sourcesScript(kit).dispatchEvent(new kit.window.Event('load'));
}
function failSources(kit) {
	sourcesScript(kit).dispatchEvent(new kit.window.Event('error'));
}

function sourcesNote(overrides = {}) {
	return note(Object.assign({ grounding: 'wcag-sources', exception_id: '', source: SC_PASSAGE, evidence_quote: SC_QUOTE }, overrides));
}

const SC_PASSAGE = 'wcag22/1.1.1/sc';
const BRIEF_PASSAGE = 'understanding/1.1.1/brief';
// Quoted across a block boundary with a space where the bundled text has a
// line break: white space is the one difference a quote may carry.
const SC_QUOTE = (() => {
	const text = WorkbenchWcagRetrieval.passageById(WcagSources, SC_PASSAGE).text;
	const lines = text.split('\n');
	return `${lines[1]}  ${lines[2].slice(0, 60)}`;
})();
const BRIEF_QUOTE = WorkbenchWcagRetrieval.passageById(WcagSources, BRIEF_PASSAGE).text.split('\n')[1];

async function boot(options = {}) {
	const kit = await bootAiWorkbench(Object.assign({
		audit: sampleAudit(),
		features: { 'criterion-prose-polish': true, 'testing-coach': true },
		coach: true,
		// The curated mode is chosen here so the sections that do not name a
		// mode run without the bundled sources; a section about the default
		// passes `coachGrounding: undefined`, as a new auditor has it.
		coachGrounding: 'curated',
		completions: [{ status: 200, json: polishReply() }],
	}, options));
	installExecCommand(kit.window);
	return kit;
}

async function run() {
	console.log('Workbench Testing coach');

	// ---- 1. coach off: no coach request, no coach trigger in the page -----
	{
		const kit = await boot({
			coach: false,
			features: { 'criterion-prose-polish': true, 'testing-coach': true, 'answer-cross-check': true },
			route: routeCoach({ status: 200, json: coachReply([note()]) }),
		});
		kit.click(trigger(kit));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		check('with the coach off, an AI action on a check sends its own request alone',
			kit.completions().length === 1 && coachRequests(kit).length === 0, String(kit.completions().length));
		check('with the coach off, the sidebar has no Testing coach card and the check no status line',
			card(kit).hidden === true && card(kit).innerHTML === '' && !line(kit));
		check('with the coach off, the coach\'s checking triggers are not in the page',
			!kit.document.querySelector('.ai-action-btn[data-ai-feature="answer-cross-check"], .ai-action-btn[data-ai-feature="testing-coach"]')
			&& !kit.document.querySelector('.ai-cross-check-panel'));
		await kit.close();
	}
	{
		const kit = await boot({
			features: { 'criterion-prose-polish': true },
			route: routeCoach({ status: 200, json: coachReply([note()]) }),
		});
		kit.click(trigger(kit));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		check('with the coach on but its pass switched off, no coach request travels',
			kit.completions().length === 1 && coachRequests(kit).length === 0);
		check('and neither the coach\'s trigger nor its card is in the page', !coachTrigger(kit) && card(kit).hidden === true);
		await kit.close();
	}
	{
		// A page that never received the coach module: the global it would
		// set is held undefined, as when the file is absent.
		const kit = await boot({
			route: routeCoach({ status: 200, json: coachReply([note()]) }),
			beforeScripts(window) {
				Object.defineProperty(window, 'WorkbenchCoach', { get: () => undefined, set: () => {}, configurable: false });
			},
		});
		kit.click(trigger(kit));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		check('without workbench-coach.js the page still serves its writing actions',
			kit.completions().length === 1 && coachRequests(kit).length === 0, String(kit.completions().length));
		check('and offers no coach trigger and no card, rather than a trigger that does nothing',
			!coachTrigger(kit) && card(kit).hidden === true);
		await kit.close();
	}

	// ---- 2. coach on, curated: its own trigger, the card and the status line
	{
		let coachCall = 0;
		const firstCoachGate = createGate();
		const kit = await boot({
			route: routeCoach(() => {
				coachCall += 1;
				const payload = coachReply([
					note(),
					note({ exception_id: '1.1.1-invented', message: 'Check whether an invented exception applies here.' }),
					note({ criterion: '1.4.3', exception_id: '1.4.3-logotype', message: 'Check whether the images are part of a logo.' }),
				]);
				return coachCall === 1 ? { status: 200, gate: firstCoachGate, json: payload } : { status: 200, json: payload };
			}),
		});
		check('with the coach on, the sidebar carries the Testing coach card, after the progress card',
			card(kit).hidden === false && card(kit).parentElement === kit.document.getElementById('tips-sidebar')
			&& Boolean(kit.document.getElementById('progress-card').compareDocumentPosition(card(kit)) & kit.window.Node.DOCUMENT_POSITION_FOLLOWING));
		check('before the coach is asked the card is its heading and one line saying how to ask',
			card(kit).children.length === 2 && card(kit).querySelector('.field-hint')?.textContent === COACH.cardEmpty
			&& !card(kit).querySelector('button'), card(kit).innerHTML);
		const first = coachTrigger(kit);
		check('the check carries the coach\'s own trigger, marked as AI like every other AI trigger',
			!!first && first.textContent === COACH.checkAction && aiTriggerProblems(first).length === 0,
			first ? aiTriggerProblems(first).join('; ') : 'no coach trigger');
		check('the coach\'s trigger is one secondary control, after the writing action',
			first.classList.contains('btn-secondary') && !first.classList.contains('btn-primary')
			&& slot(kit).querySelectorAll('.ai-action-btn[data-ai-feature="testing-coach"]').length === 1
			&& Boolean(trigger(kit).compareDocumentPosition(first) & kit.window.Node.DOCUMENT_POSITION_FOLLOWING));

		kit.click(trigger(kit));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		check('a writing action sends its own request alone: no coach pass travels with it',
			kit.completions().length === 1 && coachRequests(kit).length === 0, String(kit.completions().length));
		check('and it leaves the coach untouched: no status line, and the card still on its one line',
			!line(kit) && !coachBlock(kit) && !!slot(kit).querySelector('.ai-suggestion'));

		kit.click(coachTrigger(kit));
		await firstCoachGate.arrived;
		check('the coach\'s trigger starts the pass: the check says so on a polite status line',
			lineText(kit) === COACH.working && !line(kit).querySelector('.ai-coach-show'));
		check('the card shows the coach at work and names the check',
			coachBlock(kit)?.querySelector('.ai-proposal-status')?.textContent === COACH.working
			&& coachBlock(kit).querySelector('.coach-card-check').textContent.startsWith(COACH.checkName('')));
		check('focus stays on the trigger the auditor pressed while the coach runs',
			kit.document.activeElement === coachTrigger(kit) && coachTrigger(kit).getAttribute('aria-busy') === 'true');
		firstCoachGate.release();
		await kit.until(() => lineText(kit) === COACH.shown(1));
		check('the coach\'s trigger sent exactly one coach pass', kit.completions().length === 2 && coachRequests(kit).length === 1,
			String(kit.completions().length));
		check('the notes arrive without taking focus from the trigger', kit.document.activeElement === coachTrigger(kit));
		check('the check\'s status line says the notes are in the Testing coach',
			lineText(kit) === COACH.shown(1), String(lineText(kit)));
		await kit.until(() => kit.announced() === COACH.shown(1));
		check('that line is announced, as the notes arrived somewhere else', kit.announced() === COACH.shown(1), kit.announced());
		check('no note is drawn on the check itself', !slot(kit).querySelector('.ai-coach-note, .ai-coach-notes'));

		const body = coachRequests(kit)[0].body;
		const context = coachContext(kit);
		const declared = FettleAi.featureById('testing-coach').sends;
		check('the coach pass carries only fields its manifest entry declares',
			Object.keys(context).every(key => declared.includes(key)), Object.keys(context).join(', '));
		check('the coach pass carries the check, its answer, its criteria and its wording',
			context.reportText === WRITTEN && context.answerState === 'fail'
			&& JSON.stringify(context.mappedCriteria) === JSON.stringify(['1.1.1']) && typeof context.questionText === 'string');
		const expectedIds = WcagExceptions.forCriteria(['1.1.1']).map(entry => entry.id);
		check('the curated mode sends the curated entries for the check\'s own criteria, and only those',
			JSON.stringify((context.groundingEntries || []).map(entry => entry.id)) === JSON.stringify(expectedIds)
			&& context.groundingEntries.every(entry => entry.criterion === '1.1.1'),
			JSON.stringify(context.groundingEntries));
		check('no page name, page address, recommendation or evidence note travels with the coach',
			!('samplePageNames' in context) && !JSON.stringify(body).includes('example.test') && !('recommendation' in context));
		const system = body.messages[0].content;
		const user = body.messages[body.messages.length - 1].content;
		check('the coach prompt opens with the shared preamble', system.startsWith(FettleAi.PROMPT_PREAMBLE));
		check('the coach prompt names the mode it was built for', /Grounding mode: curated/.test(system));
		check('the curated list travels as fenced data, never in the instructions',
			user.includes(DECORATION) && /<<<AUDITPAD-DATA/.test(user) && !system.includes(`"${DECORATION}"`));
		check('the coach runs cold with its own reply budget', body.temperature === 0 && body.max_tokens === 700,
			`${body.temperature} / ${body.max_tokens}`);

		const block = coachBlock(kit);
		const suggestion = slot(kit).querySelector('.ai-suggestion');
		check('the notes render in the sidebar card, which is a plain card and not an AI proposal frame',
			!!block && block.classList.contains('sidebar-card') && !block.classList.contains('ai-surface')
			&& !block.querySelector('.ai-surface, .ai-proposal, .ai-advisory'), block ? block.className : 'no card');
		const heading = block.querySelector('h2#coach-card-heading');
		check('the card is named by its heading, which says AI in words and carries the AI badge and the card\'s own icon',
			block.getAttribute('aria-labelledby') === 'coach-card-heading' && !!heading
			&& heading.textContent.replace(/\s+/g, ' ').trim() === `AI ${COACH.heading}`
			&& !!heading.querySelector('.ai-badge svg') && !!heading.querySelector(':scope > svg.icon'),
			heading ? heading.textContent : 'no heading');
		const checkLine = block.querySelector('.coach-card-check')?.textContent || '';
		check('the card names the check its notes are about',
			checkLine.length > COACH.checkName('').length
			&& block.querySelector('.ai-coach-back').getAttribute('aria-label') === COACH.backLabel(checkLine.slice(COACH.checkName('').length)),
			checkLine);
		check('the suggestion on the check is untouched by the notes', !!suggestion && !block.contains(suggestion));
		const items = Array.from(block.querySelectorAll('.ai-coach-note'));
		check('a note citing an unknown id or an unmapped criterion is dropped; the grounded one renders',
			items.length === 1 && items[0].textContent.includes(VALID_MESSAGE), items.map(item => item.textContent.trim()).join(' | '));
		check('the count line says how many notes there are',
			block.querySelector('.ai-proposal-status')?.textContent === COACH.count(1));
		const entry = WcagExceptions.byId(DECORATION);
		check('a curated note shows what the curated list says, not what the model says about it',
			items[0].querySelector('.ai-coach-grounding')?.textContent === COACH.groundingCurated(entry.summary));
		const link = items[0].querySelector('a.ai-coach-source');
		check('the note links the criterion in WCAG 2.2, in a new tab it announces',
			!!link && link.getAttribute('href') === entry.source && link.getAttribute('target') === '_blank'
			&& link.textContent.includes(COACH.source('1.1.1')) && link.querySelector('.visually-hidden')?.textContent.trim() === COACH.newTab);
		const jump = items[0].querySelector('.ai-coach-jump');
		check('the note offers a jump to the field it names',
			!!jump && jump.textContent === COACH.jump(COACH.fields.reportText)
			&& jump.getAttribute('aria-label').startsWith(COACH.jump(COACH.fields.reportText)));
		check('no note carries an insert path', !block.querySelector('.ai-suggestion-primary, .ai-suggestion-accept, .ai-proposal-discard'));

		const show = line(kit).querySelector('.ai-coach-show');
		check('the status line carries a control that goes to the notes, named for the check',
			!!show && show.textContent === COACH.show && show.getAttribute('aria-label').startsWith(COACH.showLabel('')));
		kit.click(show);
		check('that control moves focus to the card', kit.document.activeElement === card(kit) && card(kit).getAttribute('tabindex') === '-1');
		const back = block.querySelector('.ai-coach-back');
		check('the card offers the way back to the check', !!back && back.textContent === COACH.back);
		kit.click(back);
		check('the way back lands on the coach\'s trigger on the check', kit.document.activeElement === coachTrigger(kit));

		const storedBefore = JSON.stringify(kit.stored());
		kit.click(coachBlock(kit).querySelector('.ai-coach-jump'));
		check('the jump moves focus to the report wording', kit.document.activeElement === field(kit));
		check('the jump writes nothing', JSON.stringify(kit.stored()) === storedBefore);
		check('no note reached the audit', !JSON.stringify(kit.stored()).includes(VALID_MESSAGE));
		check('the answer is still the auditor\'s own', kit.stored().checklist[QID].answer === 'no');

		kit.click(coachBlock(kit).querySelector('.ai-coach-dismiss'));
		check('dismissing the only note leaves the card saying there are none, with no list',
			coachBlock(kit)?.querySelector('.ai-proposal-status')?.textContent === COACH.none && !card(kit).querySelector('.ai-coach-note'));
		check('focus goes to the card\'s way back to the check', kit.document.activeElement === card(kit).querySelector('.ai-coach-back'));
		check('the check\'s status line follows, with nothing left to go to',
			lineText(kit) === COACH.none && !line(kit).querySelector('.ai-coach-show'));
		check('the suggestion on the check is untouched', !!slot(kit).querySelector('.ai-suggestion'));

		// Every press of the coach's trigger asks: one press, one request.
		kit.click(coachTrigger(kit));
		await kit.until(() => coachRequests(kit).length === 2 && coachTrigger(kit).getAttribute('aria-busy') !== 'true');
		check('pressing the coach\'s trigger again sends exactly one more coach pass, and nothing else',
			coachRequests(kit).length === 2 && kit.completions().length === 3, String(kit.completions().length));
		await kit.close();
	}

	// ---- 3. the presentation rules drop a verdict and an empty claim ------
	{
		const kit = await boot({
			route: routeCoach({ status: 200, json: coachReply([
				note({ message: 'Check nothing – the answer should be a pass.' }),
				note({ kind: 'missing-evidence', exception_id: '', field: 'reportText', message: 'Check the report wording, which is empty.' }),
				note({ message: 'Consider whether the images are decorative.' }),
			]) }),
		});
		kit.click(coachTrigger(kit));
		await kit.until(() => lineText(kit) === COACH.none);
		check('a verdict, a filled field called empty and a message that does not open "Check" are all dropped',
			!coachBlock(kit)?.querySelector('.ai-coach-note'));
		check('with no note left the card says so',
			coachBlock(kit)?.querySelector('.ai-proposal-status')?.textContent === COACH.none);
		check('and so does the check, with no control to go anywhere',
			lineText(kit) === COACH.none && !line(kit).querySelector('.ai-coach-show'));
		await kit.close();
	}

	// ---- 4. model mode: no list, and every note labelled -----------------
	{
		const kit = await boot({
			coachGrounding: 'model',
			route: routeCoach({ status: 200, json: coachReply([
				note({ kind: 'related-consideration', criterion: '1.4.11', grounding: 'model', exception_id: '', message: 'Check the contrast of the image borders against the page as well.', field: '' }),
				note({ grounding: 'model', exception_id: '1.1.1-made-up', message: 'Check whether a made-up exception applies.' }),
				note({ message: 'Check whether the images are decorative, in the wrong mode.' }),
			]) }),
		});
		kit.click(coachTrigger(kit));
		await kit.until(() => (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 1);
		const context = coachContext(kit);
		check('the model mode sends no curated list', !!context && !('groundingEntries' in context), JSON.stringify(context));
		check('the model mode prompt names its mode', /Grounding mode: model/.test(coachRequests(kit)[0].body.messages[0].content));
		const items = Array.from(coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []);
		check('an invented id and a note in the wrong mode are dropped; the rest render',
			items.length === 1 && items[0].textContent.includes('image borders'), items.map(item => item.textContent.trim()).join(' | '));
		check('every model note is labelled as the model\'s own knowledge',
			items.every(item => item.querySelector('.ai-coach-grounding')?.textContent === COACH.groundingModel));
		check('a note about the check as a whole offers no jump', !items[0].querySelector('.ai-coach-jump'));
		await kit.close();
	}

	// ---- 5. a pass that fails, a pass asked again from the card, and Cancel
	{
		let coachCalls = 0;
		const retryGate = createGate();
		const kit = await boot({
			route: routeCoach(() => {
				coachCalls += 1;
				return coachCalls === 1 ? { status: 401, json: { error: { message: 'no' } } } : { status: 200, gate: retryGate, json: coachReply([note()]) };
			}),
		});
		kit.click(coachTrigger(kit));
		await kit.until(() => coachBlock(kit)?.querySelector('.ai-proposal-error'));
		const keyRejected = WorkbenchCopy.ai.errors.unauthorised;
		const cardError = coachBlock(kit)?.querySelector('.ai-proposal-error')?.textContent || '';
		check('the card names the cause: the service did not accept the key',
			cardError.startsWith(keyRejected) && cardError !== COACH.failed, cardError);
		const lineError = line(kit)?.querySelector('.ai-proposal-error')?.textContent || '';
		check('the check names the same cause, and its trigger is ready to ask again',
			lineError === cardError
			&& coachTrigger(kit).getAttribute('aria-disabled') !== 'true', lineError);
		const retry = coachBlock(kit)?.querySelector('.ai-action-btn[data-ai-feature="testing-coach"]');
		check('the card offers its own AI trigger to ask again',
			!!retry && retry.textContent === COACH.action && aiTriggerProblems(retry).length === 0,
			retry ? aiTriggerProblems(retry).join('; ') : 'no retry trigger');
		kit.click(retry);
		await retryGate.arrived;
		check('while the coach runs again, focus stays on the card\'s trigger',
			card(kit).contains(kit.document.activeElement) && kit.document.activeElement.matches('.ai-action-btn[data-ai-feature="testing-coach"]'));
		retryGate.release();
		await kit.until(() => (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 1);
		check('asking again sends the coach pass alone and renders its notes in the card',
			coachRequests(kit).length === 2 && kit.completions().length === 2 && coachBlock(kit)?.querySelectorAll('.ai-coach-note').length === 1,
			String(coachRequests(kit).length));
		check('focus stays in the card when its trigger gives way to the notes', kit.document.activeElement === card(kit));
		await kit.close();
	}
	{
		const kit = await boot({
			completions: [{ status: 401, json: { error: { message: 'no' } } }],
			route: routeCoach({ status: 200, json: coachReply([note()]) }),
		});
		kit.click(trigger(kit));
		await kit.until(() => kit.completions().length === 1 && trigger(kit).getAttribute('aria-busy') !== 'true');
		kit.click(coachTrigger(kit));
		await kit.until(() => (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 1);
		check('the coach answers on a check whose writing request failed',
			!slot(kit).querySelector('.ai-suggestion') && coachBlock(kit)?.querySelectorAll('.ai-coach-note').length === 1);
		await kit.close();
	}
	{
		const kit = await boot({
			completions: [{ hang: true }],
			route: routeCoach({ hang: true }),
		});
		kit.click(trigger(kit));
		kit.click(coachTrigger(kit));
		await kit.until(() => kit.inFlight() === 2 && slot(kit).querySelector('.ai-cancel[data-ai-feature="testing-coach"]'));
		kit.click(slot(kit).querySelector('.ai-cancel[data-ai-feature="testing-coach"]'));
		await kit.until(() => kit.abortedRequests() === 1 && !coachBlock(kit));
		check('Cancel beside the coach\'s trigger stops the coach pass and nothing else',
			kit.abortedRequests() === 1 && !line(kit) && !coachBlock(kit)
			&& trigger(kit).getAttribute('aria-busy') === 'true', String(kit.abortedRequests()));
		check('the card goes back to its one line, and focus to the coach\'s trigger',
			card(kit).querySelector('.field-hint')?.textContent === COACH.cardEmpty && kit.document.activeElement === coachTrigger(kit));
		kit.click(coachTrigger(kit));
		await kit.until(() => kit.inFlight() === 2 && slot(kit).querySelector('.ai-cancel[data-ai-feature="criterion-prose-polish"]'));
		kit.click(slot(kit).querySelector('.ai-cancel[data-ai-feature="criterion-prose-polish"]'));
		await kit.until(() => kit.abortedRequests() === 2 && lineText(kit) === COACH.working);
		check('Cancel on the writing action leaves a running coach pass alone',
			kit.abortedRequests() === 2 && lineText(kit) === COACH.working, String(kit.abortedRequests()));
		await kit.close();
	}

	// ---- 6. the cross-check sends no coach pass, and a second check takes the card
	{
		const CONTRAST = 'q-p1-text-contrast';
		const audit = sampleAudit();
		audit.checklist[CONTRAST] = { answer: 'yes', reportText: 'Body text on the sample pages meets the 4.5:1 contrast ratio.' };
		audit.findings = [{ id: 2, section: 'p1-automated', tool: 'axe', description: 'Elements must meet minimum colour contrast ratio thresholds.', page: 'home', wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }] }];
		const kit = await boot({
			audit,
			features: { 'answer-cross-check': true, 'testing-coach': true },
			completions: [{ status: 200, json: chatReply({ contradictions: [] }) }],
			route: routeCoach(record => ({ status: 200, json: coachReply((contextOf(record).mappedCriteria || []).includes('1.4.3')
				? [note({ criterion: '1.4.3', exception_id: '1.4.3-logotype', message: 'Check whether any low-contrast text is part of a logo.', field: 'reportText' })]
				: [note()]) })),
		});
		const row = () => kit.document.querySelector(`.ai-cross-check-row[data-question-id="${CONTRAST}"]`);
		kit.click(row().querySelector('.ai-action-btn'));
		await kit.until(() => kit.completions().length === 1 && kit.inFlight() === 0);
		await kit.idle();
		check('checking an answer sends its own request alone', kit.completions().length === 1 && coachRequests(kit).length === 0);
		check('the cross-check row carries no coach trigger and no coach note',
			!row().querySelector('[data-ai-feature="testing-coach"], .ai-coach-note') && !coachBlock(kit));

		const otherSlot = () => kit.document.querySelector(`.ai-report-slot[data-question-id="${CONTRAST}"]`);
		const otherTrigger = () => otherSlot()?.querySelector('.ai-action-btn[data-ai-feature="testing-coach"]');
		check('every check with an AI slot carries the coach\'s trigger', !!coachTrigger(kit) && !!otherTrigger());
		kit.click(coachTrigger(kit));
		await kit.until(() => lineText(kit) === COACH.shown(1));
		check('the first check asked has the card and its status line',
			lineText(kit) === COACH.shown(1) && !!coachBlock(kit)?.textContent.includes(VALID_MESSAGE));
		kit.click(otherTrigger());
		await kit.until(() => coachRequests(kit).length === 2 && coachBlock(kit)?.textContent.includes('part of a logo'));
		check('asking about a second check turns the card to it',
			coachRequests(kit).length === 2 && !!coachBlock(kit)?.textContent.includes('part of a logo') && !coachBlock(kit).textContent.includes(VALID_MESSAGE));
		check('the status line moves with the card: the second check has it and the first no longer does',
			otherSlot().querySelector('.ai-coach-line [role="status"]')?.textContent === COACH.shown(1) && !line(kit));
		kit.click(coachBlock(kit).querySelector('.ai-coach-jump'));
		const target = kit.document.querySelector(`#details-for-${CONTRAST} textarea[data-input-key="reportText"]`);
		check('from the card the jump lands on that check\'s report wording', kit.document.activeElement === target);
		await kit.close();
	}

	// ---- 7. the first-use offer --------------------------------------------
	{
		const kit = await boot({ coach: null, features: { 'criterion-prose-polish': true } });
		check('an auditor never asked has no coach trigger and no card', !coachTrigger(kit) && card(kit).hidden === true);
		kit.click(trigger(kit));
		const offer = slot(kit).querySelector('.ai-coach-offer');
		check('the first AI action of an auditor never asked carries the offer inside an AI frame',
			!!offer && aiFrameProblems(offer).length === 0 && offer.querySelector(':scope > .ai-draft-flag')?.textContent === OFFER.flag,
			offer ? aiFrameProblems(offer).join('; ') : 'no offer');
		check('the offer asks one question, and each answer names the Testing coach',
			offer.textContent.includes(OFFER.question)
			&& offer.querySelector('.ai-coach-offer-accept')?.textContent === OFFER.accept
			&& offer.querySelector('.ai-coach-offer-decline')?.textContent === OFFER.decline
			&& [OFFER.accept, OFFER.decline].every(label => label.includes('Testing coach')));
		check('neither answer is drawn as a primary',
			Array.from(offer.querySelectorAll('button')).every(button => !button.classList.contains('btn-primary')));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		check('the action the auditor asked for ran as asked', kit.completions().length === 1 && !!slot(kit).querySelector('.ai-suggestion'));
		kit.click(slot(kit).querySelector('.ai-coach-offer-accept'));
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('turning the coach on stores the answer and switches the coach pass on',
			stored.coach === true && stored.features['testing-coach'] === true, JSON.stringify(stored));
		check('the offer gives way to a line that says what happens next',
			!slot(kit).querySelector('.ai-coach-offer') && slot(kit).querySelector('.ai-coach-offer-status')?.textContent === OFFER.accepted);
		check('focus returns to the action the offer sat under', kit.document.activeElement === trigger(kit));
		check('turning the coach on brings its trigger to the check and its card to the sidebar at once',
			!!coachTrigger(kit) && card(kit).hidden === false && card(kit).querySelector('.field-hint')?.textContent === COACH.cardEmpty);
		await kit.until(() => kit.announced() === OFFER.accepted);
		check('the answer is announced', kit.announced() === OFFER.accepted, kit.announced());
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		kit.click(trigger(kit));
		check('the offer is shown once', !slot(kit).querySelector('.ai-coach-offer'));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		await kit.close();
	}
	{
		const kit = await boot({ coach: null, features: { 'criterion-prose-polish': true } });
		kit.click(trigger(kit));
		kit.click(slot(kit).querySelector('.ai-coach-offer-decline'));
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('keeping the coach off stores a no, so the offer does not come back', stored.coach === false, JSON.stringify(stored));
		check('the decline line says how to turn it on later',
			slot(kit).querySelector('.ai-coach-offer-status')?.textContent === OFFER.declined);
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		await kit.close();
	}
	{
		const kit = await boot({ coach: null, features: { 'criterion-prose-polish': true } });
		kit.click(trigger(kit));
		check('an unanswered offer is shown under the first action', !!slot(kit).querySelector('.ai-coach-offer'));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		kit.click(trigger(kit));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		check('left unanswered, the offer still stays with the action it came with, and no second one opens',
			slot(kit).querySelectorAll('.ai-coach-offer').length === 1);
		check('an unanswered offer stores nothing',
			!('coach' in JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'))));
		await kit.idle();
		await kit.close();
	}
	{
		const kit = await boot({
			coach: null,
			features: { 'criterion-prose-polish': true },
			beforeScripts: window => window.localStorage.setItem('a11yTutorialInvite', 'done'),
		});
		kit.click(trigger(kit));
		check('an auditor who finished the tutorial is not offered the coach again', !slot(kit).querySelector('.ai-coach-offer'));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		await kit.close();
	}
	{
		const kit = await boot({ coach: false, features: { 'criterion-prose-polish': true } });
		kit.click(trigger(kit));
		check('an auditor who already said no is not offered the coach again', !slot(kit).querySelector('.ai-coach-offer'));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		await kit.idle();
		await kit.close();
	}

	// ---- 8. WCAG sources: the default, loaded on demand, quoted and checked
	{
		const kit = await boot({
			coachGrounding: undefined,
			route: routeCoach({ status: 200, json: coachReply([
				sourcesNote(),
				sourcesNote({ evidence_quote: 'Decorative images are always exempt from every requirement.', message: 'Check whether a fabricated sentence applies here.', kind: 'scope-question' }),
				sourcesNote({ source: 'wcag22/1.1.1/invented', message: 'Check whether an invented passage applies here.', kind: 'related-consideration' }),
			]) }),
		});
		check('the bundled sources are not loaded with the page',
			!sourcesScript(kit) && typeof kit.window.WcagSources === 'undefined');
		kit.click(coachTrigger(kit));
		await kit.until(() => sourcesScript(kit));
		check('the first pass of an auditor who never chose a grounding asks for the bundled sources',
			!!sourcesScript(kit) && sourcesScript(kit).getAttribute('src') === WorkbenchWcagRetrieval.SNAPSHOT_SCRIPT);
		check('the card and the check show the coach at work while the sources load',
			coachBlock(kit)?.querySelector('.ai-proposal-status')?.textContent === COACH.working && lineText(kit) === COACH.working);
		await kit.idle();
		check('nothing is sent while the sources load', kit.completions().length === 0);
		deliverSources(kit);
		await kit.until(() => coachRequests(kit).length === 1 && (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 1);
		check('once the sources arrive the coach pass is sent', coachRequests(kit).length === 1, String(coachRequests(kit).length));

		const body = coachRequests(kit)[0].body;
		const context = coachContext(kit);
		const system = body.messages[0].content;
		const user = body.messages[body.messages.length - 1].content;
		check('the pass is built for the WCAG sources mode', /Grounding mode: wcag-sources/.test(system));
		check('the pass carries only fields its manifest entry declares',
			Object.keys(context).every(key => FettleAi.featureById('testing-coach').sends.includes(key)), Object.keys(context).join(', '));
		check('the pass carries passages and no curated list',
			Array.isArray(context.wcagPassages) && context.wcagPassages.length > 1 && !('groundingEntries' in context));
		check('the mapped criterion\'s own normative text travels first',
			context.wcagPassages[0].id === SC_PASSAGE && context.wcagPassages[0].kind === 'normative' && context.wcagPassages[0].criterion === '1.1.1',
			JSON.stringify(context.wcagPassages[0]).slice(0, 160));
		check('every passage sent says where it is from and whether it is normative or informative',
			context.wcagPassages.every(passage => typeof passage.id === 'string' && typeof passage.text === 'string' && passage.text
				&& ['normative', 'informative'].includes(passage.kind) && WorkbenchWcagRetrieval.passageById(WcagSources, passage.id)));
		check('the passages sent stay inside the passage budget',
			context.wcagPassages.reduce((sum, passage) => sum + passage.text.length, 0) <= WorkbenchWcagRetrieval.DEFAULT_BUDGET_CHARS);
		check('the passages travel as fenced data, never in the instructions',
			user.includes(SC_PASSAGE) && !system.includes(context.wcagPassages[0].text.slice(0, 60)));
		check('no page name or page address travels with the passages',
			!('samplePageNames' in context) && !JSON.stringify(body).includes('example.test'));

		const items = Array.from(coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []);
		check('a fabricated quote and an unknown passage are dropped; the quoted note renders',
			items.length === 1 && items[0].textContent.includes(VALID_MESSAGE), items.map(item => item.textContent.trim()).join(' | '));
		const passage = WorkbenchWcagRetrieval.passageById(WcagSources, SC_PASSAGE);
		check('the note shows the words it quotes and the document and criterion they come from',
			items[0]?.querySelector('.ai-coach-grounding')?.textContent
				=== COACH.groundingQuoted(COACH.documents.wcag22, '1.1.1', WorkbenchWcagRetrieval.collapse(SC_QUOTE)),
			items[0]?.querySelector('.ai-coach-grounding')?.textContent);
		check('a note quoting the Recommendation\'s own text says the text is normative',
			items[0]?.querySelector('.ai-coach-passage-kind')?.textContent === COACH.passageKinds.normative);
		const link = items[0]?.querySelector('a.ai-coach-source');
		check('the note links the passage at W3C, in a new tab it announces',
			!!link && link.getAttribute('href') === passage.url && /^https:\/\/www\.w3\.org\//.test(passage.url)
			&& link.getAttribute('target') === '_blank' && link.textContent.includes(COACH.sourcePassage(COACH.documents.wcag22))
			&& link.querySelector('.visually-hidden')?.textContent.trim() === COACH.newTab);
		check('the card does not claim the sources were unavailable', !coachBlock(kit)?.querySelector('.ai-coach-fallback'));
		check('no note carries an insert path, and none reached the audit',
			!coachBlock(kit).querySelector('.ai-suggestion-primary') && !JSON.stringify(kit.stored()).includes(VALID_MESSAGE));
		check('running in the default mode stores no grounding choice',
			!('coachGrounding' in JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'))));

		// A second pass in the same page: the sources are already there.
		kit.click(coachTrigger(kit));
		await kit.until(() => coachRequests(kit).length === 2 && coachTrigger(kit).getAttribute('aria-busy') !== 'true');
		check('the sources are loaded once in a page\'s life, and the second pass is sent without waiting for them',
			kit.document.querySelectorAll('script[data-fettle-wcag-sources]').length === 1 && coachRequests(kit).length === 2);
		await kit.close();
	}

	// ---- 9. WCAG sources: informative text, related criteria and the check's own data
	{
		let related = null;
		const kit = await boot({
			coachGrounding: 'wcag-sources',
			route: routeCoach(record => {
				related = (contextOf(record).wcagPassages || []).find(passage => passage.criterion && passage.criterion !== '1.1.1');
				return { status: 200, json: coachReply([
					sourcesNote({ source: BRIEF_PASSAGE, evidence_quote: BRIEF_QUOTE, kind: 'related-consideration', message: 'Check whether the banner images carry information a text alternative should give.' }),
					sourcesNote({ source: related.id, criterion: related.criterion, evidence_quote: related.text.slice(0, 80), kind: 'related-consideration', message: 'Check whether a related requirement also covers the banner images.', field: '' }),
					sourcesNote({ criterion: '1.4.3', message: 'Check the banner against a criterion its passage does not belong to.' }),
				]) };
			}),
		});
		kit.click(coachTrigger(kit));
		deliverSources(kit);
		await kit.until(() => (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 2);
		check('retrieval sent a passage from a criterion the check does not map', !!related, JSON.stringify(related));
		const items = Array.from(coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []);
		check('a criterion that is neither mapped nor the quoted passage\'s own is dropped; the other two render',
			items.length === 2, items.map(item => item.textContent.trim()).join(' | '));
		check('a note quoting an Understanding document names it and says the text is informative',
			items[0]?.querySelector('.ai-coach-grounding')?.textContent === COACH.groundingQuoted(COACH.documents.understanding, '1.1.1', BRIEF_QUOTE)
			&& items[0]?.querySelector('.ai-coach-passage-kind')?.textContent === COACH.passageKinds.informative,
			items[0]?.textContent.trim());
		check('the informative note links the Understanding document',
			items[0]?.querySelector('a.ai-coach-source')?.getAttribute('href') === WorkbenchWcagRetrieval.passageById(WcagSources, BRIEF_PASSAGE).url
			&& items[0].querySelector('a.ai-coach-source').textContent.includes(COACH.sourcePassage(COACH.documents.understanding)));
		check('a related criterion is allowed through the passage that was retrieved for it',
			!!related && items[1]?.textContent.includes('related requirement')
			&& items[1].querySelector('.ai-coach-grounding')?.textContent.includes(related.criterion)
			&& items[1].querySelector('a.ai-coach-source')?.getAttribute('href') === WorkbenchWcagRetrieval.passageById(WcagSources, related.id).url);
		await kit.close();
	}
	{
		const unsent = 'wcag22/3.3.8/sc';
		const audit = sampleAudit();
		let sentIds = [];
		const kit = await boot({
			audit,
			coachGrounding: 'wcag-sources',
			route: routeCoach(record => {
				sentIds = (contextOf(record).wcagPassages || []).map(passage => passage.id);
				return { status: 200, json: coachReply([
					sourcesNote({ source: unsent, criterion: '3.3.8', evidence_quote: WorkbenchWcagRetrieval.passageById(WcagSources, unsent).text.slice(0, 60), kind: 'related-consideration', message: 'Check a related criterion whose passage was never retrieved.' }),
					sourcesNote({ source: '', evidence_quote: '', message: 'Check whether an exception applies, citing nothing.' }),
					sourcesNote({ kind: 'missing-evidence', source: '', evidence_quote: '', field: 'screenshot', message: 'Check whether a screenshot of the banner would support this failure.' }),
				]) };
			}),
		});
		kit.click(coachTrigger(kit));
		deliverSources(kit);
		await kit.until(() => (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 1);
		const items = Array.from(coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []);
		check('the passage the reply cites is a real one that this request did not carry', sentIds.length > 0 && !sentIds.includes(unsent));
		check('a related criterion whose passage was not retrieved is dropped, and so is an exception note that quotes nothing',
			items.length === 1 && items[0].textContent.includes('screenshot of the banner'), items.map(item => item.textContent.trim()).join(' | '));
		check('a missing-evidence note says it rests on the check\'s own record, and claims no passage',
			items[0]?.querySelector('.ai-coach-grounding')?.textContent === COACH.groundingCheck
			&& !items[0].querySelector('.ai-coach-passage-kind'));
		await kit.close();
	}

	// ---- 10. WCAG sources that cannot be loaded: the curated list, and a line saying so
	for (const stored of [undefined, 'wcag-sources']) {
		const kit = await boot({
			coachGrounding: stored,
			route: routeCoach({ status: 200, json: coachReply([note()]) }),
		});
		kit.click(coachTrigger(kit));
		failSources(kit);
		await kit.until(() => coachRequests(kit).length === 1 && (coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []).length === 1);
		const label = stored ? 'a stored WCAG sources choice' : 'the default';
		const context = coachContext(kit);
		check(`${label}: the pass still runs, on the curated list`,
			coachRequests(kit).length === 1 && /Grounding mode: curated/.test(coachRequests(kit)[0].body.messages[0].content)
			&& Array.isArray(context.groundingEntries) && context.groundingEntries.length > 0 && !('wcagPassages' in context));
		check(`${label}: the card says the sources could not be loaded`,
			coachBlock(kit)?.querySelector('.ai-coach-fallback')?.textContent === COACH.sourcesUnavailable);
		check(`${label}: the curated note renders beneath that line`,
			coachBlock(kit)?.querySelectorAll('.ai-coach-note').length === 1
			&& coachBlock(kit).querySelector('.ai-coach-grounding')?.textContent === COACH.groundingCurated(WcagExceptions.byId(DECORATION).summary));
		check(`${label}: the stored choice is left as it was`,
			JSON.parse(kit.window.localStorage.getItem('a11yAiSettings')).coachGrounding === stored);
		check(`${label}: the script that failed is not left in the page`, !sourcesScript(kit));
		await kit.close();
	}
	{
		const kit = await boot({
			coachGrounding: 'wcag-sources',
			route: routeCoach({ status: 200, json: coachReply([sourcesNote()]) }),
		});
		kit.click(coachTrigger(kit));
		kit.click(slot(kit).querySelector('.ai-cancel[data-ai-feature="testing-coach"]'));
		deliverSources(kit);
		await kit.idle();
		await kit.settle(40);
		check('Cancel while the sources load stops the pass before anything is sent',
			kit.completions().length === 0 && !coachBlock(kit) && !line(kit), String(kit.completions().length));
		await kit.close();
	}

	// ---- 11. a stored curated or model choice never asks for the sources ----
	for (const stored of ['curated', 'model']) {
		const kit = await boot({
			coachGrounding: stored,
			route: routeCoach({ status: 200, json: coachReply([]) }),
		});
		kit.click(coachTrigger(kit));
		await kit.until(() => coachRequests(kit).length === 1 && lineText(kit) === COACH.none);
		check(`a stored ${stored} choice is the mode the pass runs in, and loads no sources`,
			coachRequests(kit).length === 1 && new RegExp(`Grounding mode: ${stored}`).test(coachRequests(kit)[0].body.messages[0].content)
			&& !sourcesScript(kit) && !('wcagPassages' in coachContext(kit))
			&& JSON.parse(kit.window.localStorage.getItem('a11yAiSettings')).coachGrounding === stored);
		await kit.close();
	}

	// ---- 12. each note is rated on its own, and the rating stays local -------
	// Every coach note carries its own Useful / Not right pair. A rating is
	// stored in this browser as one record for that note, with the note's
	// kind, the grounding mode and the entry it cited; a dismissal is
	// recorded on the same record. Nothing reaches the audit.
	{
		const { installIndexedDb } = require('./helpers/indexeddb-memory');
		const { ratingProblems } = require('./helpers/ai-suggestion');
		const RATING = WorkbenchCopy.aiFeatures.rating;
		const EVIDENCE_MESSAGE = 'Check the screenshot evidence, which is not attached to this check.';
		let idb = null;
		const kit = await boot({
			beforeScripts(window) { idb = installIndexedDb(window); },
			route: routeCoach({ status: 200, json: coachReply([
				note(),
				note({ kind: 'missing-evidence', exception_id: '', field: 'screenshot', message: EVIDENCE_MESSAGE }),
			]) }),
		});
		const records = () => {
			const database = idb.databases.get('a11yAiFeedback');
			const store = database ? database.stores.get('records') : null;
			return store ? Array.from(store.values()) : [];
		};
		const notes = () => Array.from(coachBlock(kit)?.querySelectorAll('.ai-coach-note') || []);
		const rate = (item, verdict) => item.querySelector(`.ai-rating-btn[data-ai-rating="${verdict}"]`);
		kit.click(trigger(kit));
		await kit.until(() => slot(kit).querySelector('.ai-suggestion'));
		kit.click(coachTrigger(kit));
		await kit.until(() => notes().length === 2);
		check('both notes arrive', notes().length === 2, String(notes().length));
		check('each note carries its own rating pair, unrated',
			notes().every(item => ratingProblems(item, { useful: RATING.useful, notRight: RATING.notRight }).length === 0),
			notes().map(item => ratingProblems(item).join('; ')).join(' | '));
		check('each pair is named for the note it rates',
			notes().map(item => item.querySelector('.ai-rating').getAttribute('aria-label')).join('|') === `${RATING.noteGroup(1)}|${RATING.noteGroup(2)}`);
		check('the card has no pair of its own: notes are rated one by one',
			coachBlock(kit).querySelectorAll('.ai-rating').length === 2
			&& Array.from(coachBlock(kit).children).every(child => !child.classList.contains('ai-rating')));
		check('the writing suggestion on the check keeps a pair of its own',
			ratingProblems(slot(kit).querySelector('.ai-suggestion')).length === 0);
		check('notes that are only shown store nothing', records().length === 0);

		kit.click(rate(notes()[0], 'useful'));
		await kit.until(() => records().length === 1);
		const first = records()[0] || {};
		check('rating a note stores one record for that note',
			records().length === 1 && first.feature === 'testing-coach' && first.verdict === 'useful'
			&& first.schema === FettleAi.FEEDBACK_SCHEMA && first.product === 'workbench'
			&& first.promptVersion === FettleAi.featureById('testing-coach').promptVersion && first.model === kit.MODEL,
			JSON.stringify(first).slice(0, 300));
		check('the record names the note\'s kind, the grounding mode and the entry it cited',
			JSON.stringify(first.coach) === JSON.stringify({ kind: 'possible-exception', grounding: 'curated', citedId: DECORATION }),
			JSON.stringify(first.coach));
		check('the record holds the note as shown and the context the pass was sent',
			first.output && first.output.message === VALID_MESSAGE
			&& JSON.stringify(first.input) === JSON.stringify(coachContext(kit)));

		kit.click(rate(notes()[1], 'not-right'));
		await kit.until(() => records().length === 2);
		const second = records().find(record => record.id !== first.id) || {};
		check('the second note is rated on a record of its own, citing no entry',
			records().length === 2 && second.verdict === 'not-right'
			&& JSON.stringify(second.coach) === JSON.stringify({ kind: 'missing-evidence', grounding: 'curated', citedId: '' })
			&& second.output.message === EVIDENCE_MESSAGE,
			JSON.stringify(second.coach));

		kit.click(notes()[0].querySelector('.ai-coach-dismiss'));
		await kit.until(() => records().find(record => record.id === first.id)?.outcome === 'dismissed' && notes().length === 1);
		const dismissed = records().find(record => record.id === first.id) || {};
		check('dismissing a rated note is recorded on its record, and the rating is kept',
			dismissed.verdict === 'useful' && dismissed.outcome === 'dismissed'
			&& dismissed.events.length === 1 && dismissed.events[0].type === 'dismissed',
			JSON.stringify(dismissed.events));
		check('the note that stays keeps its rating through the redraw',
			notes().length === 1 && ratingProblems(notes()[0], { pressed: 'not-right' }).length === 0,
			notes().map(item => ratingProblems(item, { pressed: 'not-right' }).join('; ')).join(' | '));
		kit.flush();
		check('no rating reaches the audit, and rating sent nothing',
			!JSON.stringify(kit.stored()).includes(first.id) && !JSON.stringify(kit.stored()).includes(VALID_MESSAGE)
			&& kit.completions().length === 2);
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll Testing coach checks passed');
	process.exit(failures ? 1 : 0);
}

run();
