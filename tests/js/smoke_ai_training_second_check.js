// why-test: security – the AI check on Prepare audits for training must send
// only text whose names are already replaced, and nothing until the donor
// turns it on and runs it.
//
// The page is driven as a donor would: choose files, turn the switch on, run
// the check, tick, replace. The request is then read back off the stand-in
// service, so a change that lets an original name, the names list or an
// unasked request through fails here.
//
// Run: node tests/js/smoke_ai_training_second_check.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply } = require('./helpers/ai-workbench');
const { createGate } = require('./helpers/openai-mock');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const Schema = require(path.join(__dirname, '..', '..', 'app', 'workbench-audit-schema.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const FEATURE = 'training-second-check';
// The tester and the commissioner are replaced by the page itself. The other
// two names are on no list, so only a second reading can find them.
const TESTER = 'Tamsin Okoro';
const COMMISSIONER = 'Northgate Trust';
const MISSED = 'Wren Halloran';
const PLACE = 'Marlowe Quay';
const AUDIT = JSON.stringify(Schema.create({
	projectDetails: { 'project-title': 'Survey', 'tester-name': TESTER, evaluationCommissioner: COMMISSIONER },
	checklist: {},
	findings: [
		{ id: 1, wcag: '1.1.1', description: `${TESTER} met ${MISSED} at ${PLACE} for ${COMMISSIONER}.` },
	],
}));

const sheet = kit => kit.document.querySelector('.training-prep-overlay');
const within = (kit, selector) => sheet(kit)?.querySelector(selector) || null;
const trigger = kit => within(kit, '.training-prep-check .ai-action-btn');
const switchBox = kit => within(kit, '#training-prep-check-on');
const storedSettings = kit => JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));

async function open(kit) {
	kit.click(kit.document.getElementById('prepare-training-btn'));
	const input = within(kit, '.training-prep-input');
	Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'audit.json', text: async () => AUDIT }] });
	input.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
	await kit.until(() => within(kit, '.training-prep-check'));
}

function setSwitch(kit, on) {
	const box = switchBox(kit);
	box.checked = on;
	box.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
}

async function run() {
	console.log('Workbench AI check of a training set');

	// ---- 1. off until the donor turns it on --------------------------------
	{
		const kit = await bootAiWorkbench({
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: chatReply({ found: [
				{ text: MISSED, kind: 'person' },
				{ text: 'Zed Nowhere', kind: 'person' },
				{ text: '[Person 1]', kind: 'person' },
				{ text: 'Person 1', kind: 'person' },
			] }) }],
		});
		await open(kit);
		check('the prepared set is showing', !!within(kit, '.training-prep-check'));
		check('the switch is offered and off', !!switchBox(kit) && switchBox(kit).checked === false);
		check('no check can be run while the switch is off', !trigger(kit));
		check('the page names the service the text would go to',
			within(kit, '#training-prep-check-hint').textContent.includes('127.0.0.1'),
			within(kit, '#training-prep-check-hint').textContent);

		setSwitch(kit, true);
		check('turning the switch on offers the check', !!trigger(kit));
		check('the trigger is marked as AI', aiTriggerProblems(trigger(kit)).length === 0, aiTriggerProblems(trigger(kit)).join('; '));
		check('the switch is the feature\'s own setting', storedSettings(kit).features[FEATURE] === true);
		check('a feature that was already on stays on', storedSettings(kit).features['summary-draft'] === true);
		await kit.settle();
		check('nothing is sent until the donor runs the check', kit.completions().length === 0, String(kit.completions().length));

		// ---- 2. what the check sends ----------------------------------------
		kit.click(trigger(kit));
		const frame = await kit.until(() => within(kit, '.training-prep-found .ai-surface'));
		const body = kit.sentBody();
		const sent = JSON.stringify(body);
		check('one request was sent', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id', body.response_format.json_schema.name === FEATURE);
		const context = kit.sentContext();
		check('the context carries the passages and nothing else',
			JSON.stringify(Object.keys(context)) === JSON.stringify(['redactedPassages']), Object.keys(context).join(', '));
		check('no name the page replaced reaches the service',
			!sent.includes(TESTER) && !sent.includes('Okoro') && !sent.includes(COMMISSIONER) && !sent.includes('Northgate'),
			'an original name was found in the request');
		check('the passage travels with its placeholders',
			context.redactedPassages.length === 1 && /\[Person 1\]/.test(context.redactedPassages[0]) && context.redactedPassages[0].includes(MISSED),
			JSON.stringify(context.redactedPassages));
		check('the passages travel fenced as data, never as instructions',
			/^<<<AUDITPAD-DATA:AUDIT-DATA>>>\n/.test(body.messages[1].content));

		// ---- 3. what the donor is shown -------------------------------------
		check('the result is framed and named as AI', !!frame && aiFrameProblems(frame).length === 0, frame ? aiFrameProblems(frame).join('; ') : 'no frame');
		const listed = Array.from(frame.querySelectorAll('.training-prep-found-list li')).map(item => item.textContent);
		check('the name left in the text is listed, and nothing the text does not hold',
			listed.length === 1 && listed[0].includes(MISSED), listed.join(' | '));
		check('nothing is replaced until the donor asks',
			within(kit, '.training-prep-names-input, .training-prep-names textarea').value.indexOf(MISSED) === -1);

		// ---- 4. replacing a ticked name -------------------------------------
		kit.click(within(kit, '[data-act="found-replace"]'));
		await kit.until(() => !within(kit, '.training-prep-found .ai-surface'));
		const names = within(kit, '.training-prep-names textarea').value;
		check('the ticked name joins the names list with its kind', names.includes(`${MISSED} = person`), names);
		const after = Array.from(sheet(kit).querySelectorAll('td.training-prep-after')).map(cell => cell.textContent).join('\n');
		check('the set is prepared again without the name', after.includes(PLACE) && !after.includes(MISSED), after);
		check('replacing sends nothing more', kit.completions().length === 1, String(kit.completions().length));

		// ---- 5. turning it off again ----------------------------------------
		setSwitch(kit, false);
		check('turning the switch off withdraws the check', !trigger(kit) && storedSettings(kit).features[FEATURE] === false);
		check('and leaves AI assistance and the other feature on',
			storedSettings(kit).enabled === true && storedSettings(kit).features['summary-draft'] === true, JSON.stringify(storedSettings(kit).features));
		await kit.close();
	}

	// ---- 6. a name typed but not yet replaced is never sent -----------------
	{
		const kit = await bootAiWorkbench({
			features: { [FEATURE]: true },
			completions: [{ status: 200, json: chatReply({ found: [{ text: PLACE, kind: 'place' }] }) }],
		});
		await open(kit);
		kit.type(within(kit, '#training-prep-names-text'), `${MISSED} = person`);
		kit.click(trigger(kit));
		await kit.until(() => within(kit, '.training-prep-found .ai-surface'));
		// The system prompt carries an invented example, so the passages are
		// read from the user message, which is all the page adds to it.
		const sent = kit.sentBody().messages[1].content;
		check('the typed name is replaced before the check sends anything', kit.completions().length === 1 && !sent.includes(MISSED) && sent.includes(PLACE),
			sent);
		await kit.close();
	}

	// ---- 7. AI assistance off: the other features stay off ------------------
	{
		const kit = await bootAiWorkbench({ enabled: false, features: { 'summary-draft': true, 'testing-coach': false, [FEATURE]: true } });
		await open(kit);
		check('with AI assistance off, the switch shows off and no check can be run',
			!!switchBox(kit) && switchBox(kit).checked === false && !trigger(kit));
		setSwitch(kit, true);
		const settings = storedSettings(kit);
		check('turning it on turns on this feature alone',
			settings.enabled === true && settings.features[FEATURE] === true && settings.features['summary-draft'] !== true,
			JSON.stringify(settings.features));
		check('a stored answer for the Testing coach is kept', settings.features['testing-coach'] === false, JSON.stringify(settings.features));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}

	// ---- 8. no service set up: nothing is offered ---------------------------
	{
		const kit = await bootAiWorkbench({ withKey: false, features: { [FEATURE]: true } });
		await open(kit);
		check('without a key, the page offers no switch and no check', !switchBox(kit) && !trigger(kit));
		await kit.close();
	}

	// ---- 9. a name typed while the check runs is never sent ----------------
	{
		// Ninety findings make three parts, and the first reply is slow
		// enough for the donor to type a name before it comes back. The name
		// sits in finding 70, so only the second part holds it.
		const findings = [];
		for (let id = 1; id <= 90; id += 1) {
			findings.push({ id, wcag: '1.1.1', description: id === 70 ? `The chart near ${MISSED} has no text alternative.` : `Image ${id} has no text alternative.` });
		}
		const audit = JSON.stringify(Schema.create({ projectDetails: { 'project-title': 'Survey', 'tester-name': TESTER }, checklist: {}, findings }));
		const reply = { status: 200, json: chatReply({ found: [] }) };
		const gate = createGate();
		const kit = await bootAiWorkbench({
			features: { [FEATURE]: true },
			completions: [{ ...reply, gate }, reply, reply],
		});
		kit.click(kit.document.getElementById('prepare-training-btn'));
		const input = within(kit, '.training-prep-input');
		Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'audit.json', text: async () => audit }] });
		input.dispatchEvent(new kit.window.Event('change', { bubbles: true }));
		await kit.until(() => trigger(kit));
		kit.click(trigger(kit));
		await gate.arrived;
		await kit.until(() => kit.completions().length >= 1);
		kit.type(within(kit, '#training-prep-names-text'), `${MISSED} = person`);
		gate.release();
		const notice = await kit.until(() => within(kit, '.training-prep-found .ai-proposal-status'), 5000);
		await kit.idle();
		const later = kit.completions().slice(1).map(entry => entry.body.messages[1].content);
		check('no request after the name is typed carries it', later.every(content => !content.includes(MISSED)),
			`${later.length} later request(s), ${later.filter(content => content.includes(MISSED)).length} with the name`);
		check('the parts left are not sent', kit.completions().length === 1, String(kit.completions().length));
		check('the page says the check stopped', !!notice && notice.textContent === kit.window.WorkbenchCopy.aiFeatures.trainingCheck.namesChanged,
			notice ? notice.textContent : 'no notice');
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI training set check checks passed');
	process.exit(failures ? 1 : 0);
}

run();
