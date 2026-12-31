/* Smoke test: an AI model asked about a report setup is never shown who the
   uploaded reports were written for, and never settles what only the person
   may settle.

   why-test: data loss and client privacy – the request is built from filled-in client reports

   Covered, with recorded replies and no live service:
     - over every invented set in tests/fixtures/report-drafts/, the request
       names no client and no auditor, and carries no address, email or
       phone number; an outline with a name left in it makes no request;
     - a name, address or phone number found only in running text stays out;
     - what a question shows the person of further reports stays out;
     - filled-in reports count as client material, and so does a filled-in
       report that the person, or its file name, calls a template;
     - an answer to a question that was not asked, or one that was not on
       offer, is dropped alone;
     - an answer the model is sure of still waits for the person where it
       leaves a part out or keeps a filled-in report's words, and never
       replaces the person's own;
     - in the Workbench: nothing is sent to a service that may not receive
       client material; once asked, sure answers and suggestions are marked
       as AI; a failed request changes no answer and can be sent again;
     - the evaluation (tools/eval_report_setup.js) skips without a key,
       refuses one on the command line, counts an answer that spoils the
       format as wrong, and never writes the key or any document text.

   Run: node tests/js/smoke_report_setup_ai.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const os = require('os');
const path = require('path');
const { bootAiWorkbench } = require('./helpers/ai-workbench.js');
const { aiTriggerProblems } = require('./helpers/ai-marking.js');
const { chatReply, FIXTURE_KEY } = require('./helpers/ai-fixtures.js');
const { documentBytes } = require('./helpers/invented-reports.js');
const { startMockAi } = require('./helpers/openai-mock.js');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const Setup = require(path.join(ROOT, 'app', 'workbench-report-setup.js'));
const SetupAi = require(path.join(ROOT, 'app', 'workbench-setup-ai.js'));
const contract = JSON.parse(require(path.join(ROOT, 'app', 'report-content-contract.js')).rawJson);
const drafts = require(path.join(ROOT, 'tools', 'eval_report_drafts.js'));
const evaluation = require(path.join(ROOT, 'tools', 'eval_report_setup.js'));

const FEATURE = 'report-setup-assist';
const FIELDS = FettleAi.contextFieldsFor(FEATURE, {});
const OPTIONS = { contract, label: 'Report format' };

// Who each set's filled-in reports were written for and by.
const NAMED = {
	agency: ['Oakbridge', 'Thistledown', 'Saltgrass', 'Penhallow', 'Callum'],
	civic: ['Hollin Vale', 'HVBC', 'hollinvale'],
	fieldnotes: ['Corran', 'Ardmuir', 'Quillfeather'],
	harbour: ['Tamsin Valley', 'Pellow'],
	ledger: [],
	northgate: ['Elmfield', 'Quayside', 'Danvers', 'Okafor', 'Ellingham'],
	oneclient: ['RHT', 'Brennock', 'Castellane'],
	plainword: [],
	single: ['Kestrel Valley', 'kestrelvalley', 'Copperleaf'],
	solo: ['Marrowby', 'Rowan Aske'],
	twoclients: ['Marlow Vale', 'marlowvale', 'Pebble and Pine', 'pebbleandpine'],
};
const CONTACTS = /@[\w-]+\.|https?:|\b[\w-]+\.example\b|\b01632\b/;

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const words = request => `${request.user}\n${request.system}`;
const sentFor = prepared => words(SetupAi.request(prepared.outline, FIELDS, prepared.privacy.clientMaterial));

(async () => {
	// ---- what a request carries ----

	const names = drafts.setNames();
	check('every set says who its reports name', names.every(name => NAMED[name]), names.join());
	const leaks = [];
	const prepared = {};
	names.forEach(name => {
		prepared[name] = evaluation.prepare(drafts.readSet(name));
		const sent = sentFor(prepared[name]);
		NAMED[name].filter(word => sent.toLowerCase().includes(word.toLowerCase())).forEach(word => leaks.push(`${name}: ${word}`));
		if (CONTACTS.test(sent)) leaks.push(`${name}: ${CONTACTS.exec(sent)[0]}`);
	});
	check('no request names a client, an auditor, an address or a contact', !leaks.length, leaks.join(', '));
	check('a request does carry the passages it asks about', sentFor(prepared.northgate).includes('We tested a representative sample'));
	let refused = false;
	try { SetupAi.request(Object.assign({}, prepared.northgate.outline, { safe: false }), FIELDS, true); } catch (_) { refused = true; }
	check('an outline with a name left in it makes no request', refused);

	const given = { ask: () => '', answer: () => '' };
	const uncleared = SetupAi.outline({
		headings: [],
		questions: [{ id: 'one', choices: ['fixed'], items: [{ at: [], text: 'Written for Zorbix.' }] }],
	}, { terms: [], mentions: text => /Zorbix/.test(text), couldName: () => false }, given);
	check('a passage that still names the client is left out whole', !JSON.stringify(uncleared.questions).includes('Zorbix'));

	// Names no label, title or table gives away, in a finished report.
	const prose = name => drafts.readDocuments({ documents: [{ name, blocks: [
		{ p: 'Accessibility report', style: 'Title' },
		{ h: 1, text: 'Introduction' },
		{ p: 'We met Priya Vantongeren at Zorbixa House, 12 Larkmoor Lane, to agree the sample.' },
		{ h: 1, text: 'How we worked' },
		{ p: 'Ring 01632 960184 or visit zorbixa.example for a copy.' },
		{ h: 1, text: 'Visits to Larkmoor' },
		{ p: 'Larkmoor staff opened every page in the sample.' },
		{ h: 1, text: 'Findings' },
		{ h: 2, text: 'Missing labels' },
		{ p: 'The search box has no label.' },
	] }] }).readings.reduce((held, reading) => Setup.withFile(held, reading.name, { outline: reading.outline }), Setup.create());
	const unlabelled = prose('Report.docx');
	const proseSent = JSON.stringify(SetupAi.outline(Setup.draft(unlabelled, OPTIONS), Setup.privacy(unlabelled), given));
	check('names found only in running text stay out, and plain passages stay in',
		!/Priya|Vantongeren|Zorbixa|Larkmoor|01632/i.test(proseSent) && proseSent.includes('How we worked'), proseSent);
	check('a finished report is client material even when its file name says template',
		Setup.privacy(prose('Audit template.docx')).clientMaterial === true);

	// The person reads each report's words in a question; a request carries
	// no more than the first, and no text of a section only a report has.
	const same = 'Two auditors test every page in the sample.';
	const sample = [
		{ name: 'Template.docx', blocks: [{ h: 1, text: 'How we test' }, { p: same }] },
		{ name: 'One.docx', blocks: [{ h: 1, text: 'How we test' }, { p: same }, { p: 'The volunteers lent us tablets.' }] },
		{ name: 'Two.docx', blocks: [{ h: 1, text: 'How we test' }, { p: same }, { p: 'Every result is checked by hand.' }, { h: 1, text: 'Glossary' }, { p: 'The words this report uses.' }] },
	];
	const several = drafts.readDocuments({ documents: sample }).readings.reduce((held, reading) => Setup.withFile(held, reading.name, { outline: reading.outline }), Setup.create());
	const asking = Setup.draft(several, OPTIONS);
	const sentOfSeveral = JSON.stringify(SetupAi.outline(asking, Setup.privacy(several), given));
	check('what a question shows of the other reports is not in the request',
		JSON.stringify(asking.questions).includes('checked by hand') && JSON.stringify(asking.questions).includes('words this report uses')
		&& sentOfSeveral.includes('lent us tablets') && !/checked by hand|words this report uses/.test(sentOfSeveral), sentOfSeveral);

	// ---- client material ----

	const { state, made, outline } = prepared.northgate;
	const template = state.files.find(file => file.kind === 'template');
	const report = state.files.find(file => file.kind === 'report');
	const only = (file, kind) => {
		const held = Setup.withFile(Setup.create(), file.name, { outline: file.outline });
		return kind ? Setup.withKind(held, held.files[0].id, kind) : held;
	};
	check('a blank template may go to any service and a filled-in report may not',
		Setup.privacy(only(template)).clientMaterial === false && Setup.privacy(only(report)).clientMaterial === true && Setup.privacy(state).clientMaterial === true);
	check('calling a filled-in report a template does not clear it', Setup.privacy(only(report, 'template')).clientMaterial === true);

	// A report part-way through being written: gaps left, and one thing filled in.
	const underway = (...filled) => {
		const reading = drafts.readDocuments({ documents: [{ name: 'Audit report.docx', blocks: [
			{ h: 1, text: 'Introduction' },
			{ p: 'Prepared for [Client name] by [Auditor name] on [Date].' },
			{ h: 1, text: 'Findings' },
			...filled,
		] }] }).readings[0];
		return Setup.privacy(Setup.withFile(Setup.create(), reading.name, { outline: reading.outline })).clientMaterial;
	};
	check('a template with nothing filled in is not client material', underway({ h: 2, text: '[Issue title]' }, { p: '[What is wrong]' }) === false);
	const parts = {
		'a finding': [{ h: 2, text: 'Patients cannot cancel a fertility appointment' }, { p: '[What is wrong]' }],
		'long passages': Array.from({ length: 40 }, () => ({ p: 'The appointment form loses what was typed.' })),
		'a tested page': [{ h: 1, text: 'Pages tested' }, { table: [['Page', 'Address'], ['Fertility clinic booking', '[Address]']], header: true }],
		'a result': [{ h: 1, text: 'Conformance' }, { table: [['Criterion', 'Result'], ['1.1.1 Non-text content', 'Fail']], header: true }],
	};
	Object.entries(parts).forEach(([what, filled]) => check(`a report with gaps left and ${what} filled in is client material`, underway(...filled) === true));

	// ---- what a reply may do ----

	const first = outline.questions[0];
	const verified = SetupAi.verify({ answers: [
		{ question: 'q99', answer: 'fixed', sure: true },
		{ question: first.id, answer: 'value:nothing.offered', sure: true },
		{ question: first.id, answer: first.answers[0].id, sure: false },
	] }, outline);
	check('an answer that was not asked for or not on offer is dropped alone', verified.discarded === 2
		&& verified.suggestions.length === 1 && verified.suggestions[0].id === outline.ids.get(first.id));

	const offering = (held, choice) => held.questions.find(question => question.choices.concat(question.also).includes(choice));
	const take = (from, question, choice, sure) => Setup.withSuggestions(from, Setup.draft(from, OPTIONS).questions, [{ id: question.id, choice, sure }], OPTIONS);
	const left = offering(made, 'leave-out');
	const dropped = take(state, left, 'leave-out', true);
	check('a sure answer that leaves a part out waits for the person', dropped.kept === 1 && dropped.answered === 0 && !dropped.state.answers[left.key]);
	const keeping = offering(prepared.solo.made, 'fixed');
	const kept = take(prepared.solo.state, keeping, 'fixed', true);
	check('a sure answer that keeps a filled-in report\'s words waits for the person', kept.kept === 1 && kept.answered === 0);
	const valued = made.questions.find(question => question.choices.some(choice => choice.startsWith('value:')));
	const value = valued.choices.find(choice => choice.startsWith('value:'));
	check('any other sure answer is used, and an unsure one waits',
		take(state, valued, value, true).answered === 1 && take(state, valued, value, false).answered === 0);
	const own = Setup.withAnswer(state, valued, { choice: 'leave-out' });
	const over = take(own, valued, value, true);
	check('the person\'s own answer stays', over.kept === 0 && JSON.stringify(over.state.answers) === JSON.stringify(own.answers));

	// ---- in the Workbench ----

	const files = drafts.readSet('northgate').documents.map(entry => ({ name: entry.name, bytes: documentBytes(entry.blocks) }));
	let replies = [];
	const open = async serviceClass => {
		const kit = await bootAiWorkbench({
			features: { [FEATURE]: true },
			route: () => replies.shift(),
			beforeScripts(window) {
				const settings = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
				window.localStorage.setItem('a11yAiSettings', JSON.stringify(Object.assign(settings, { serviceClass, serviceClassOrigin: new URL(settings.baseUrl).origin })));
			},
		});
		const { window, document } = kit;
		const find = selector => document.querySelector(`.report-setup-overlay ${selector}`);
		document.querySelector('#setup-wizard-btn').click();
		const advance = await kit.until(() => find('[data-act="continue-team"]'));
		advance.click();
		await kit.until(() => find('.rs-drop'));
		const event = new window.Event('drop', { bubbles: true, cancelable: true });
		event.dataTransfer = { types: ['Files'], files: files.map(({ name, bytes }) => ({ name, arrayBuffer: () => Promise.resolve(Uint8Array.from(bytes).buffer) })) };
		find('.rs-drop').dispatchEvent(event);
		await kit.until(() => document.querySelectorAll('.rs-file select').length === files.length, 60000);
		return Object.assign(kit, { find, act: name => find(`[data-act="${name}"]`).click(), left: () => Number((/\d+/.exec((find('.rs-count') || {}).textContent) || [0])[0]) });
	};

	const COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).reportSetup.ai;
	let kit = await open('standard');
	const line = kit.find('#rs-help-choice').textContent;
	kit.act('check');
	check('a service that may not receive client material is offered nothing and sent nothing',
		line.includes(COPY.restricted) && !kit.find('[data-act="ask-help"]') && kit.completions().length === 0, line);
	kit.close();

	replies = [{ status: 400, json: { error: { message: 'no' } } }];
	kit = await open('device');
	kit.act('check');
	const before = kit.left();
	const trigger = kit.find('[data-act="ask-help"]');
	check('asking is marked as AI, and nothing is sent before it', aiTriggerProblems(trigger).length === 0 && kit.completions().length === 0, aiTriggerProblems(trigger).join());
	trigger.click();
	await kit.until(() => kit.find('.rs-help .rs-error'));
	check('a failed request changes no answer and can be sent again', kit.left() === before && !!kit.find('[data-act="ask-help"]'));

	const picks = made.questions.map((question, index) => {
		const asked = outline.questions[index];
		return question === valued ? { question: asked.id, answer: value, sure: true } : { question: asked.id, answer: asked.answers[0].id, sure: false };
	});
	replies = [{ status: 200, json: chatReply({ answers: picks }) }];
	kit.act('ask-help');
	await kit.until(() => kit.left() === before - 1);
	const sent = JSON.stringify(kit.completions().map(entry => entry.body));
	check('what the Workbench sends names no client', kit.completions().length >= 2 && !NAMED.northgate.some(word => sent.includes(word)) && !CONTACTS.test(sent));
	check('the sure answer is used and the rest wait for the person', kit.left() === before - 1 && !!kit.find('[data-act="use-suggestion"]'));
	check('a waiting suggestion is marked as AI', [COPY.suggestion, COPY.unsure].some(label => kit.find('.rs-question').textContent.includes(label)));
	kit.close();

	// ---- the evaluation ----

	const lines = [];
	const log = text => lines.push(text);
	check('without a key the evaluation is skipped', await evaluation.main([], { env: {}, log }) === 0 && /is not set/.test(lines.join()));
	let code = 0;
	try { await evaluation.main(['--api-key', 'x'], { env: {} }); } catch (error) { code = error.exitCode; }
	check('a key on the command line is refused', code === 2);

	const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-setup-eval-'));
	const right = outline.questions[made.questions.indexOf(valued)];
	const unfit = outline.questions.find(question => question !== right && question.answers.some(answer => answer.id === 'leave-out'));
	const live = await startMockAi({ completions: [{ status: 200, json: chatReply({ answers: [
		{ question: right.id, answer: value, sure: true },
		{ question: unfit.id, answer: 'leave-out', sure: false },
		{ question: 'q99', answer: 'fixed', sure: true },
	] }) }] });
	const exit = await evaluation.main(['--base-url', live.url, '--model', 'example-model', '--set', 'northgate', '--out', 'local/eval/setup.json'],
		{ env: { FETTLE_AI_KEY: FIXTURE_KEY }, root: workspace, log, sleep: async () => {} });
	await live.close();
	const written = fs.readFileSync(path.join(workspace, 'local', 'eval', 'setup.json'), 'utf8');
	const { summary } = JSON.parse(written);
	check('the evaluation scores each answer against the set\'s key', exit === 0 && summary.answered === 1 && summary.asked === outline.questions.length
		&& summary.unsure.wrong === 1 && summary.discarded === 1 && summary.used === 1 && summary.settledWrongly === 0, JSON.stringify(summary));
	check('the key and the documents\' text are never written', !written.includes(FIXTURE_KEY) && !lines.join('\n').includes(FIXTURE_KEY) && !written.includes('audited'));
	fs.rmSync(workspace, { recursive: true, force: true });

	console.log(failures ? `\nFAILED (${failures})` : '\nsmoke_report_setup_ai: all checks passed');
	process.exit(failures ? 1 : 0);
})();
