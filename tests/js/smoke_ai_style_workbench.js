// Focused smoke for the AI writing style inside the running Workbench.
//
// Boots the real Workbench in jsdom against the local OpenAI-compatible mock
// and pins what the styled writing features send and accept:
//   - with no team document the request is the neutral one: the neutral
//     task and reply shape, built-in example texts fenced as data in the
//     system message, the audit data alone in the user message, and a stamp
//     naming the neutral style;
//   - a team document supplied on the page, or seeded by the team gate,
//     changes the task, the reply shape, the check and the examples, and the
//     stamp names it; an invalid one refuses the start;
//   - the example texts can be left out per feature;
//   - the extra context fields – what should happen instead, the additional
//     notes, the browser notes and the content origin – travel only when the
//     audit holds them and only while their option is on;
//   - with page names switched off, the summary's evidence notes carry no
//     Pages row;
//   - inserting a finding draft keeps the auditor's recorded browser notes,
//     which the report would otherwise stop printing.
//
// Run: node tests/js/smoke_ai_style_workbench.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { VirtualConsole } = require('jsdom');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { bootWorkbench, section } = require('./helpers/boot-workbench');
const { orderedIn } = require('./helpers/ordering.js');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const Style = require(path.join(ROOT, 'app', 'workbench-ai-style.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const TEAM_STYLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'org-style-invented.json'), 'utf8'));
const TEAM_REF = `${TEAM_STYLE.id}@${TEAM_STYLE.version}`;
const CRITERION_KEY = 'criterion:q-p1-alttext-exists';
const KEYBOARD = 'q-p2-keyboard-access';
const VIDEO_LABEL = 'Embed or upload video (YouTube, Vimeo or elsewhere)';

const supplyOnPage = documents => window => { window.FettleAiStyleDocuments = documents; };
const seedAsGate = documents => window => { window.sessionStorage.setItem('fettleAiStyleDocuments', JSON.stringify(documents)); };

// These checks press the drafting action themselves, so drafting on opening
// the summary editor is switched off.
function bootManual(options) {
	const contextOptions = Object.assign({}, options.contextOptions);
	contextOptions['summary-draft'] = Object.assign({ autoDraft: false }, contextOptions['summary-draft']);
	return bootAiWorkbench(Object.assign({}, options, { contextOptions }));
}

const asParagraphs = texts => texts.map(text => ({ text, entry_keys: [] }));

function themedReply() {
	return chatReply({
		paragraphs: [{ text: 'The site has barriers for people using screen readers and keyboards.', entry_keys: [] }, { text: 'Text alternatives and keyboard access recur.', entry_keys: [CRITERION_KEY] }],
		themes: [{ label: 'Text alternatives', entry_keys: [CRITERION_KEY] }],
		uncovered_entry_keys: [],
	});
}

function perAreaReply(paragraphs) {
	return chatReply({
		paragraphs: asParagraphs(paragraphs || ['People who use a screen reader or a keyboard met some barriers.', 'Images on the home page have no text alternative.', 'The filter chips cannot be reached with the keyboard.']),
		uncovered_entry_keys: [],
	});
}

const systemOf = body => body.messages[0].content;
const fenceOf = (text, name) => {
	const match = new RegExp(`<<<AUDITPAD-DATA:${name}>>>\\n([\\s\\S]*?)\\n<<<END-AUDITPAD-DATA:${name}>>>`).exec(text);
	return match ? JSON.parse(match[1]) : null;
};

async function openSummary(kit) {
	kit.click(kit.document.querySelector('#linear-mode-container .summary-editor-open-btn'));
	await kit.settle(10);
	return kit.document.querySelector('.summary-editor-modal');
}

async function draftSummary(options) {
	const kit = await bootManual(Object.assign({ audit: sampleAudit(), features: { 'summary-draft': true } }, options));
	installExecCommand(kit.window);
	const editor = await openSummary(kit);
	kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
	await kit.settle(140);
	return kit;
}

// The Workbench's own request for a feature, built without a click, so a
// context can be read for any check in the audit.
async function requestFor(featureId, scope, options) {
	const kit = await bootManual(Object.assign({ audit: sampleAudit(), features: { [featureId]: true }, completions: [] }, options));
	return kit;
}

async function openOrganiser(kit) {
	kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
	await kit.settle(10);
	return kit.document.querySelector('.followup-organiser-overlay');
}

async function rephrase(options) {
	const kit = await bootManual(Object.assign({ audit: sampleAudit(), features: { 'action-point-phrasing': true } }, options));
	installExecCommand(kit.window);
	const overlay = await openOrganiser(kit);
	kit.click(overlay.querySelector('.ai-action-point-slot[data-index="0"] .ai-action-btn'));
	await kit.settle(140);
	return kit;
}

function findingAudit(answerExtra = {}, auditExtra = {}) {
	const audit = sampleAudit(auditExtra);
	audit.projectDetails = Object.assign({}, audit.projectDetails, auditExtra.projectDetails || {});
	audit.checklist = Object.assign({}, audit.checklist);
	audit.checklist[KEYBOARD] = Object.assign({}, audit.checklist[KEYBOARD], answerExtra);
	return audit;
}

async function draftFinding(options) {
	const kit = await bootManual(Object.assign({ features: { 'finding-description-draft': true } }, options));
	const execCalls = installExecCommand(kit.window);
	const slot = kit.document.querySelector(`.ai-report-slot[data-question-id="${KEYBOARD}"]`);
	const action = slot && slot.querySelector('.ai-action-btn[data-ai-feature="finding-description-draft"]');
	if (action) {
		kit.click(action);
		await kit.settle(140);
	}
	return Object.assign(kit, { execCalls, slot: () => kit.document.querySelector(`.ai-report-slot[data-question-id="${KEYBOARD}"]`), offered: !!action });
}

const FINDING_REPLY = chatReply({
	description: 'On the Branch search page, the filter chips could not be reached with the Tab key. Keyboard users could not narrow the results.',
	missing_inputs: [],
	uncertain: false,
});

async function run() {
	console.log('AI writing style in the Workbench');

	// ---- 1. no team document: the neutral request ---------------------------
	await section(async () => {
		const kit = await draftSummary({ completions: [{ status: 200, json: themedReply() }] });
		const body = kit.sentBody();
		const system = systemOf(body);
		check('the neutral task travels: themed paragraphs, the counts, the greatest effect first',
			system.includes(Style.taskFor('summary-draft', Style.NEUTRAL_STYLE)));
		check('the neutral reply shape is asked for: two to four paragraphs, with themes',
			body.response_format.json_schema.schema.properties.paragraphs.maxItems === 4
			&& body.response_format.json_schema.schema.required.includes('themes'));
		const examples = fenceOf(system, 'EXAMPLES');
		check('two built-in example texts travel in the system message, fenced as data',
			!!examples && examples.examples.length === 2 && examples.examples.every(entry => Array.isArray(entry.reply.themes)),
			JSON.stringify(examples && examples.examples.length));
		check('the example texts are marked as examples whose facts are invented',
			/The EXAMPLES block shows replies of the wanted shape and register[^\n]*Every fact in it is invented/.test(system));
		check('no guidance block travels under the neutral style', !system.includes('STYLE-NOTES'));
		check('the user message is the audit data alone',
			/^<<<AUDITPAD-DATA:AUDIT-DATA>>>\n/.test(body.messages[1].content) && /\n<<<END-AUDITPAD-DATA:AUDIT-DATA>>>$/.test(body.messages[1].content)
			&& !body.messages[1].content.includes('EXAMPLES'));
		check('the audit data holds neither supplement', !('exampleTexts' in kit.sentContext()) && !('writingStyle' in kit.sentContext()));
		check('the counts still travel under the neutral style', Array.isArray(kit.sentContext().criterionCounts));
		check('the themed draft is offered', !!kit.document.querySelector('.ai-summary-slot .ai-proposal'));
		kit.click(kit.document.querySelector('.ai-summary-slot .ai-suggestion-primary'));
		const stamp = kit.stored().aiProvenance['s-summary-text'].ai;
		check('the stamp records the neutral style and the new prompt version',
			stamp.style === 'neutral@1' && stamp.promptVersion === 1, JSON.stringify(stamp));
		await kit.close();
	});

	// A per-area reply is not what the neutral style asked for.
	await section(async () => {
		const kit = await draftSummary({ completions: [{ status: 200, json: perAreaReply() }] });
		check('under the neutral style a reply without themes is not offered',
			!kit.document.querySelector('.ai-summary-slot .ai-proposal'));
		await kit.close();
	});

	// ---- 2. a team document on the page -------------------------------------
	await section(async () => {
		const kit = await draftSummary({ beforeScripts: supplyOnPage([TEAM_STYLE]), completions: [{ status: 200, json: perAreaReply() }] });
		const body = kit.sentBody();
		const system = systemOf(body);
		const schema = body.response_format.json_schema.schema;
		check('the team style changes the reply shape: up to twenty short paragraphs and no themes',
			schema.properties.paragraphs.maxItems === 20 && !schema.properties.themes && !schema.required.includes('themes'));
		check('the team style changes the task: one paragraph for each area, in report order',
			/one short paragraph of one to three sentences for each problem area, in the order the entries are given/.test(system)
			&& !/the greatest effect on people first/.test(system));
		check('the counts are not sent to a style that asks for none', kit.sentContext().criterionCounts === undefined);
		const examples = fenceOf(system, 'EXAMPLES');
		check('the examples are the team\'s own, in the per-area shape',
			!!examples && examples.examples.length === 2 && examples.examples.every(entry => !('themes' in entry.reply) && entry.reply.paragraphs.length > 3));
		const notes = fenceOf(system, 'STYLE-NOTES');
		check('the team\'s guidance lines travel fenced as data, after the task',
			JSON.stringify(notes) === JSON.stringify(TEAM_STYLE.guidance.summary)
			&& orderedIn(system, 'Your task:', '<<<AUDITPAD-DATA:STYLE-NOTES>>>'));
		check('the system message still opens with the shared preamble, and ends with the reply shape',
			system.startsWith(FettleAi.PROMPT_PREAMBLE) && orderedIn(system, '<<<END-AUDITPAD-DATA:EXAMPLES>>>', 'Reply with one JSON object and nothing else'));
		check('room is made for the longer reply', body.max_tokens >= 3500, String(body.max_tokens));
		const proposal = kit.document.querySelector('.ai-summary-slot .ai-proposal');
		check('a per-area draft is offered, each paragraph with its own Insert',
			!!proposal && proposal.querySelectorAll('.ai-suggestion-accept:not(.ai-suggestion-primary)').length === 3);
		kit.click(proposal.querySelector('.ai-suggestion-primary'));
		const stamp = kit.stored().aiProvenance['s-summary-text'].ai;
		check('the stamp records the team style\'s id and version', stamp.style === TEAM_REF, JSON.stringify(stamp));
		check('the style document itself is not written into the audit', !JSON.stringify(kit.stored()).includes('fettle-ai-style'));
		await kit.close();
	});
	await section(async () => {
		const kit = await draftSummary({
			beforeScripts: supplyOnPage([TEAM_STYLE]),
			completions: [{ status: 200, json: perAreaReply(['People met barriers.', 'The images fail 1.1.1 on the home page.']) }],
		});
		check('under the team style a draft citing a criterion number is not offered',
			!kit.document.querySelector('.ai-summary-slot .ai-proposal'));
		await kit.close();
	});

	// ---- 3. a team document seeded by the gate; an invalid one --------------
	await section(async () => {
		const kit = await rephrase({
			beforeScripts: seedAsGate([TEAM_STYLE]),
			completions: [{ status: 200, json: chatReply({ rewritten: 'Ensure every image on the home page has a text alternative.', verb: 'Ensure', uncertain: false }) }],
		});
		const system = systemOf(kit.sentBody());
		check('a seeded team style reaches the request', /open with Ensure and state that goal/.test(system));
		const examples = fenceOf(system, 'EXAMPLES');
		check('a follow-up action request carries three examples and one abstaining example',
			examples.examples.length === 4 && examples.examples.filter(entry => entry.reply.uncertain === true).length === 1,
			String(examples.examples.length));
		check('a follow-up action that opens with Ensure is offered under the team style',
			!!kit.document.querySelector('.ai-action-point-slot[data-index="0"] .ai-proposal'));
		kit.click(kit.document.querySelector('.ai-action-point-slot[data-index="0"] .ai-suggestion-primary'));
		const item = kit.stored().followUpItems[0];
		check('accepting it writes the goal wording and stamps the team style',
			/^Ensure every image/.test(item.text) && kit.stored().aiProvenance[`followUpItem:${item.id}`].ai.style === TEAM_REF,
			JSON.stringify(kit.stored().aiProvenance));
		await kit.close();
	});
	await section(async () => {
		const kit = await rephrase({
			completions: [{ status: 200, json: chatReply({ rewritten: 'Ensure every image on the home page has a text alternative.', verb: 'Ensure', uncertain: false }) }],
		});
		check('the same reply is not offered under the neutral style',
			!kit.document.querySelector('.ai-action-point-slot[data-index="0"] .ai-proposal'));
		check('the neutral task asks for the change to be named', /do not open with Ensure/.test(systemOf(kit.sentBody())));
		await kit.close();
	});
	await section(async () => {
		const kit = await rephrase({
			beforeScripts: window => { window.FettleAiStyleDocuments = []; window.sessionStorage.setItem('fettleAiStyleDocuments', JSON.stringify([TEAM_STYLE])); },
			completions: [{ status: 200, json: chatReply({ rewritten: 'Give every image a text alternative.', verb: 'Give', uncertain: false }) }],
		});
		check('documents set on the page win over seeded ones, an empty list meaning the neutral style',
			/do not open with Ensure/.test(systemOf(kit.sentBody())));
		await kit.close();
	});
	await section(async () => {
		const refusals = [];
		const virtualConsole = new VirtualConsole();
		virtualConsole.on('jsdomError', error => refusals.push(String((error && error.message) || error)));
		const invalid = Object.assign({}, TEAM_STYLE, { directives: { summary: { shape: 'bulleted' } }, exemplars: [] });
		const boot = bootWorkbench({ virtualConsole, beforeScripts: supplyOnPage([invalid]) });
		const banner = boot.document.querySelector('[role="alert"]');
		check('an invalid AI writing style refuses the start and says what to do',
			!!banner && banner.textContent.includes(WorkbenchCopy.startup.invalidAiStyles)
			&& banner.textContent.includes('directives.summary.shape'), banner ? banner.textContent : 'no banner');
		check('the refusal is raised, not swallowed', refusals.some(message => message.includes(WorkbenchCopy.startup.invalidAiStylesLog)), refusals.join(' | '));
		boot.close();
	});
	await section(async () => {
		const refusals = [];
		const virtualConsole = new VirtualConsole();
		virtualConsole.on('jsdomError', error => refusals.push(String((error && error.message) || error)));
		const boot = bootWorkbench({ virtualConsole, beforeScripts: window => window.sessionStorage.setItem('fettleAiStyleDocuments', '{ not json') });
		check('a seeded value that is not a list of documents refuses the start too',
			refusals.some(message => message.includes(WorkbenchCopy.startup.invalidAiStylesLog)), refusals.join(' | '));
		boot.close();
	});

	// ---- 4. the example texts can be left out -------------------------------
	await section(async () => {
		const kit = await draftSummary({
			beforeScripts: supplyOnPage([TEAM_STYLE]),
			contextOptions: { 'summary-draft': { exampleTexts: false } },
			completions: [{ status: 200, json: perAreaReply() }],
		});
		const system = systemOf(kit.sentBody());
		check('with the example texts switched off, none travel', !system.includes('EXAMPLES'));
		check('the team\'s task and guidance still apply', /for each problem area/.test(system) && system.includes('STYLE-NOTES'));
		await kit.close();
	});

	// ---- 5. the extra context fields ----------------------------------------
	await section(async () => {
		const kit = await draftFinding({ audit: findingAudit(), completions: [{ status: 200, json: FINDING_REPLY }] });
		const context = kit.sentContext();
		check('a check with none of the extra data sends none of the extra fields',
			['expected', 'details', 'browserNotes', 'contentOrigin'].every(field => !(field in context)), Object.keys(context).join(', '));
		check('the page names still travel', JSON.stringify(context.samplePageNames) === JSON.stringify(['Branch search']), JSON.stringify(context.samplePageNames));
		check('a draft with no recorded browser notes inserts as it is',
			!kit.slot().textContent.includes(WorkbenchCopy.aiFeatures.findingDraft.keptHeading));
		await kit.close();
	});
	const richAnswer = {
		expected: 'Each chip takes focus and toggles with Space',
		details: 'The chips are spans with click handlers',
		browserIssues: ['Chrome'],
		browserNote: 'Not reproduced in the mobile layout',
		untestedCombinations: [{ browser: 'Chrome', assistiveTechnology: 'NVDA', reason: 'the licence had lapsed' }],
	};
	const authoring = { projectDetails: { contentAuthoring: true, contentAuthoringCapabilities: ['video'], contentAuthoringRoles: { author: 'editors', audience: 'viewers' } } };
	await section(async () => {
		const kit = await draftFinding({ audit: findingAudit(richAnswer), completions: [{ status: 200, json: FINDING_REPLY }] });
		const context = kit.sentContext();
		check('what should happen instead and the additional notes travel when recorded',
			context.expected === richAnswer.expected && context.details === richAnswer.details);
		check('the browser and assistive-technology results recorded on the check travel as the report words them',
			Array.isArray(context.browserNotes) && context.browserNotes.some(line => /Chrome/.test(line))
			&& context.browserNotes.some(line => line.includes('Not reproduced in the mobile layout')),
			JSON.stringify(context.browserNotes));
		check('an audit not marked as a content-authoring platform sends no content origin', !('contentOrigin' in context));
		check('the task says the browser lines are printed after the paragraph',
			/The report prints the recorded browser and assistive-technology lines after your paragraph/.test(systemOf(kit.sentBody())));

		// The composed browser lines survive the insert.
		const frame = kit.slot().querySelector('.ai-suggestion');
		check('the draft says which of the auditor\'s notes are inserted after it',
			!!frame && frame.textContent.includes(WorkbenchCopy.aiFeatures.findingDraft.keptHeading)
			&& frame.textContent.includes('Not reproduced in the mobile layout'));
		kit.click(frame.querySelector('.ai-suggestion-primary'));
		kit.flush();
		const stored = kit.stored().checklist[KEYBOARD];
		check('inserting the draft keeps the browser lines the report would have printed',
			stored.reportText.startsWith('On the Branch search page, the filter chips could not be reached')
			&& /browsers/.test(stored.reportText.split('\n\n')[1] || '') && stored.reportText.includes('Not reproduced in the mobile layout.'),
			JSON.stringify(stored.reportText));
		check('the additional notes were sent for the draft to use, so they are not appended again',
			!stored.reportText.includes('The chips are spans with click handlers'));
		check('the auditor\'s own fields are left as recorded',
			stored.browserNote === richAnswer.browserNote && JSON.stringify(stored.browserIssues) === JSON.stringify(['Chrome']) && stored.details === richAnswer.details);
		check('the finding draft stamps the style it was shaped by', stored.reportTextProvenance.ai.style === 'neutral@1', JSON.stringify(stored.reportTextProvenance));
		await kit.close();
	});
	await section(async () => {
		const kit = await draftFinding({
			audit: findingAudit(richAnswer),
			contextOptions: { 'finding-description-draft': { expected: false, details: false, browserNotes: false, contentOrigin: false } },
			completions: [{ status: 200, json: FINDING_REPLY }],
		});
		const context = kit.sentContext();
		check('each extra field stays behind when its option is off',
			['expected', 'details', 'browserNotes', 'contentOrigin'].every(field => !(field in context)), Object.keys(context).join(', '));
		check('nothing of the withheld fields reaches the request',
			!JSON.stringify(kit.sentBody()).includes('click handlers') && !JSON.stringify(kit.sentBody()).includes('mobile layout'));
		kit.click(kit.slot().querySelector('.ai-suggestion-primary'));
		kit.flush();
		const text = kit.stored().checklist[KEYBOARD].reportText;
		check('notes that were not sent are kept beside the draft, with the browser lines',
			text.includes('The chips are spans with click handlers.') && text.includes('Not reproduced in the mobile layout.'), JSON.stringify(text));
		await kit.close();
	});
	await section(async () => {
		// Content origin: recorded once for the audit, as the kinds of content
		// people can add, each tied to the checks it bears on.
		const audit = findingAudit({}, authoring);
		audit.checklist['q-p5-captions'] = { answer: 'no', pages: ['home'], component: 'Meeting recording', observed: 'No captions on uploaded recordings', impact: 'Deaf viewers cannot follow' };
		const kit = await bootManual({ audit, features: { 'finding-description-draft': true, 'summary-draft': true }, completions: [{ status: 200, json: FINDING_REPLY }] });
		const slot = kit.document.querySelector('.ai-report-slot[data-question-id="q-p5-captions"]');
		kit.click(slot.querySelector('.ai-action-btn[data-ai-feature="finding-description-draft"]'));
		await kit.settle(140);
		const related = kit.sentContext();
		check('a check about a kind of content people can add carries the content origin, in the audit\'s own terms',
			JSON.stringify(related.contentOrigin) === JSON.stringify({ usersCanAdd: [VIDEO_LABEL], authors: 'editors', audience: 'viewers' }),
			JSON.stringify(related.contentOrigin));
		const other = kit.document.querySelector(`.ai-report-slot[data-question-id="${KEYBOARD}"]`);
		kit.click(other.querySelector('.ai-action-btn[data-ai-feature="finding-description-draft"]'));
		await kit.settle(140);
		check('a check about nothing people can add carries no content origin', !('contentOrigin' in kit.sentContext(1)), JSON.stringify(kit.sentContext(1)));

		const editor = await openSummary(kit);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.settle(140);
		const summary = kit.sentContext(2);
		check('the summary is told which entries concern content people can add',
			!!summary.contentOrigin && JSON.stringify(summary.contentOrigin.relatedEntryKeys) === JSON.stringify(['criterion:q-p5-captions'])
			&& summary.contentOrigin.authors === 'editors', JSON.stringify(summary.contentOrigin));
		await kit.close();
	});
	await section(async () => {
		const audit = findingAudit({}, authoring);
		audit.checklist['q-p5-captions'] = { answer: 'no', pages: ['home'], component: 'Meeting recording', observed: 'No captions on uploaded recordings', impact: 'Deaf viewers cannot follow' };
		const kit = await draftSummary({ audit, contextOptions: { 'summary-draft': { contentOrigin: false, browserNotes: false } }, completions: [{ status: 200, json: themedReply() }] });
		check('the summary leaves the content origin out when its option is off', !('contentOrigin' in kit.sentContext()));
		await kit.close();
	});
	await section(async () => {
		// A check with wording of its own does not print its browser lines in
		// that wording, so the summary is sent them beside it.
		const audit = sampleAudit();
		audit.checklist = Object.assign({}, audit.checklist);
		audit.checklist['q-p1-alttext-exists'] = Object.assign({}, audit.checklist['q-p1-alttext-exists'], { browserIssues: ['Chrome'], browserNote: 'Seen with images switched off' });
		const withNotes = await draftSummary({ audit, completions: [{ status: 200, json: themedReply() }] });
		const sent = withNotes.sentContext().browserNotes;
		check('the summary carries the browser notes of a check that has wording of its own',
			Array.isArray(sent) && sent.length === 1 && sent[0].key === CRITERION_KEY && sent[0].notes.some(line => line.includes('Seen with images switched off')),
			JSON.stringify(sent));
		await withNotes.close();
		const without = await draftSummary({ audit, contextOptions: { 'summary-draft': { browserNotes: false } }, completions: [{ status: 200, json: themedReply() }] });
		check('and leaves them out when the option is off',
			!('browserNotes' in without.sentContext()) && !JSON.stringify(without.sentBody()).includes('images switched off'));
		await without.close();
		const plain = await draftSummary({ completions: [{ status: 200, json: themedReply() }] });
		check('a summary with no browser notes recorded sends no browser notes field', !('browserNotes' in plain.sentContext()));
		await plain.close();
	});

	// ---- 6. Page names off means no Pages row in the notes ------------------
	await section(async () => {
		const kit = await draftSummary({ contextOptions: { 'summary-draft': { samplePageNames: false } }, completions: [{ status: 200, json: themedReply() }] });
		const context = kit.sentContext();
		check('with page names off the sample page names do not travel', context.samplePageNames === undefined);
		check('and no evidence note carries a Pages row',
			Array.isArray(context.evidenceNotes) && context.evidenceNotes.length > 0
			&& context.evidenceNotes.every(entry => entry.notes.every(note => !/^Pages: /.test(note))),
			JSON.stringify(context.evidenceNotes));
		check('the other evidence rows still travel', context.evidenceNotes.some(entry => entry.notes.some(note => /^WCAG criteria: /.test(note))));
		await kit.close();
	});
	await section(async () => {
		const kit = await draftSummary({ completions: [{ status: 200, json: themedReply() }] });
		check('with page names on the Pages row travels as before',
			kit.sentContext().evidenceNotes.some(entry => entry.notes.some(note => /^Pages: /.test(note))));
		await kit.close();
	});

	// ---- 7. the settings table names the new fields in plain words ----------
	await section(async () => {
		const kit = await requestFor('finding-description-draft');
		const labels = WorkbenchCopy.ai.fieldLabels;
		['expected', 'details', 'browserNotes', 'contentOrigin', 'writingStyle', 'exampleTexts'].forEach(field => {
			check(`the settings copy names ${field} in plain words`, typeof labels[field] === 'string' && labels[field].length > 15 && !/[A-Z]{3,}|[a-z][A-Z]/.test(labels[field]), labels[field]);
		});
		await kit.close();
	});

	// ---- 8. the two statement drafts take the same styled path ---------------
	//
	// Each is built by the style module from the style in force, so a team
	// document changes its task and its examples and the stamp names it. The
	// statement's fixed sentences are no part of either request.
	await section(async () => {
		const statementAudit = () => {
			const audit = sampleAudit();
			audit.statement = { complianceStatus: 'partially', organisationName: 'Example Council' };
			return audit;
		};
		const issueReply = chatReply({ public_sentence: 'Some images have no text alternative.', jargon_removed: [], uncertain: false });
		const issueSlot = kit => kit.document.querySelector('.statement-issue-row[data-index="0"] .ai-statement-issue-slot');
		const draftIssue = async options => {
			const kit = await bootManual(Object.assign({ audit: statementAudit(), features: { 'statement-issue-description': true }, completions: [{ status: 200, json: issueReply }] }, options));
			kit.click(issueSlot(kit).querySelector('.ai-action-btn'));
			await kit.settle(140);
			return kit;
		};
		const neutralIssue = Style.assemble('statement-issue-description', { context: {}, builtIn: require(path.join(ROOT, 'app', 'ai-exemplars.js')), variant: 'description' });

		const plain = await draftIssue({});
		const plainSystem = systemOf(plain.sentBody());
		check('with no team document the issue draft is the neutral request, with built-in examples fenced as data',
			/one sentence of 30 words or fewer/.test(plainSystem)
			&& fenceOf(plainSystem, 'EXAMPLES').examples.length >= 3
			&& JSON.stringify(plain.sentBody().response_format.json_schema.schema.required) === JSON.stringify(neutralIssue.schema.required));
		check('the audit data sent for an issue is its report wording and its criteria, with neither supplement',
			JSON.stringify(Object.keys(plain.sentContext())) === JSON.stringify(['issueReportText', 'issueCriteria']), Object.keys(plain.sentContext()).join(', '));
		plain.click(issueSlot(plain).querySelector('.ai-suggestion-primary'));
		const plainStamp = Object.values(plain.stored().aiProvenance).find(entry => entry.ai && entry.ai.feature === 'statement-issue-description').ai;
		check('the stamp names the neutral style and the current prompt version',
			plainStamp.style === 'neutral@1' && plainStamp.promptVersion === FettleAi.featureById('statement-issue-description').promptVersion, JSON.stringify(plainStamp));
		await plain.close();

		const teamed = await draftIssue({ beforeScripts: supplyOnPage([TEAM_STYLE]) });
		const teamSystem = systemOf(teamed.sentBody());
		const teamExamples = fenceOf(teamSystem, 'EXAMPLES');
		check('a team document changes the issue task to its own word limit',
			new RegExp(`${TEAM_STYLE.directives.statementIssue.maxWords} words or fewer`).test(teamSystem) && !/30 words or fewer/.test(teamSystem));
		check('the examples are the team\'s own statement sentences',
			!!teamExamples && teamExamples.examples.length > 0
			&& teamExamples.examples.every(entry => TEAM_STYLE.exemplars.some(record => record.feature === 'statement-issue-description' && record.output.public_sentence === entry.reply.public_sentence)));
		check('the team\'s guidance lines for the issue sentence travel fenced as data',
			JSON.stringify(fenceOf(teamSystem, 'STYLE-NOTES')) === JSON.stringify(TEAM_STYLE.guidance.statementIssue));
		check('no fixed sentence of the statement is part of the request',
			!/non-accessible for the following reasons|partially compliant with the|This statement was prepared on/.test(JSON.stringify(teamed.sentBody())));
		teamed.click(issueSlot(teamed).querySelector('.ai-suggestion-primary'));
		const teamStamp = Object.values(teamed.stored().aiProvenance).find(entry => entry.ai && entry.ai.feature === 'statement-issue-description').ai;
		check('the stamp records the team style\'s id and version', teamStamp.style === TEAM_REF, JSON.stringify(teamStamp));
		await teamed.close();

		const narrativeSlot = (kit, key) => kit.document.querySelector(`.ai-statement-narrative-slot[data-narrative-key="${key}"]`);
		const listed = await bootManual({
			audit: statementAudit(), features: { 'statement-narrative-draft': true }, beforeScripts: supplyOnPage([TEAM_STYLE]),
			completions: [{ status: 200, json: chatReply({ items: ['some images have no text alternative'], uncertain: false }) }],
		});
		listed.click(narrativeSlot(listed, 'howAccessible').querySelector('.ai-action-btn'));
		await listed.settle(140);
		const listSystem = systemOf(listed.sentBody());
		const listSchema = listed.sentBody().response_format.json_schema.schema;
		check('the list of known problems is drafted under the team style: its own item limit and its own examples',
			listSchema.properties.items.maxItems === TEAM_STYLE.directives.statementNarrative.maxItems
			&& fenceOf(listSystem, 'EXAMPLES').examples.every(entry => TEAM_STYLE.exemplars.some(record => record.feature === 'statement-narrative-draft' && JSON.stringify(record.output.items) === JSON.stringify(entry.reply.items))),
			String(listSchema.properties.items.maxItems));
		check('the team\'s guidance lines for the statement wording travel with it',
			JSON.stringify(fenceOf(listSystem, 'STYLE-NOTES')) === JSON.stringify(TEAM_STYLE.guidance.statementNarrative));
		listed.click(narrativeSlot(listed, 'howAccessible').querySelector('.ai-suggestion-primary'));
		check('and its stamp names the team style', listed.stored().aiProvenance['statement:howAccessible'].ai.style === TEAM_REF);
		await listed.close();

		const labels = WorkbenchCopy.ai.fieldLabels;
		['plannedFix', 'controlledBy', 'testDate', 'toolsUsed', 'sampleSize'].forEach(field => {
			check(`the settings copy names ${field} in plain words`, typeof labels[field] === 'string' && labels[field].length > 15 && !/[A-Z]{3,}|[a-z][A-Z]/.test(labels[field]), labels[field]);
		});
	});

	console.log(failures ? `\nFAILED (${failures})` : '\nAll Workbench AI writing style checks passed');
	process.exit(failures ? 1 : 0);
}

run();
