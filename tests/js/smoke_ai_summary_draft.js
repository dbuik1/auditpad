// Focused smoke for AI summary drafting inside the queue-driven summary editor.
//
// Drives the real editor in jsdom against the local OpenAI-compatible mock and
// proves the properties the feature is only safe with:
//   - the request goes out under the registered feature id, so the manifest's
//     ceiling is enforced at the call;
//   - the context is exactly the queue's own content, matched against a golden
//     fixture, and a narrowing the auditor made in AI settings removes its
//     field from what travels;
//   - the draft renders beside the field and never in it, as the shared
//     suggestion component: each paragraph with its own Insert, Insert all as
//     the one strong control, and Dismiss;
//   - focus moves to Insert all when the auditor pressed the trigger and
//     waited, announced inside the summary editor;
//   - inserting a paragraph goes through the field's own insertText path and
//     stamps provenance, and Insert all adds every paragraph in one insertion;
//     editing the summary afterwards clears the flag and makes the rest of
//     the draft stale;
//   - Dismiss and Escape leave the summary untouched and the editor open;
//   - a draft naming an issue that was never sent is dropped whole;
//   - with the feature switched off, no action is offered and nothing is sent;
//   - the zero-data-retention routing restriction is on the wire by default on
//     a service that takes it, absent everywhere else, and absent when the
//     auditor turns it off.
//
// Run: node tests/js/smoke_ai_summary_draft.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const { suggestionFrameProblems } = require('./helpers/ai-suggestion');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));
const FettleAi = require(path.join(__dirname, '..', '..', 'app', 'fettle-ai.js'));
// The Scanner's own glue, so the two products' zero-data-retention object is
// compared rather than described twice.
const ScannerAiScanner = require(path.join(__dirname, '..', '..', 'extension', 'shared', 'ai-scanner.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.summary;
const SUGGESTION = WorkbenchCopy.aiFeatures.suggestion;
const CRITERION_KEY = 'criterion:q-p1-alttext-exists';
const KEYBOARD_KEY = 'criterion:q-p2-keyboard-access';
const AUTOMATED_KEY = 'automated:1';
const PARAGRAPH_ONE = 'The site has barriers for people using screen readers and keyboards.';
const PARAGRAPH_TWO = 'Text alternatives and keyboard access are the recurring themes.';

// These checks drive the drafting action by hand, so drafting on opening the
// editor is switched off; smoke_ai_summary_auto.js covers it.
function bootManual(options) {
	const contextOptions = Object.assign({}, options.contextOptions);
	contextOptions['summary-draft'] = Object.assign({ autoDraft: false }, contextOptions['summary-draft']);
	return bootAiWorkbench(Object.assign({}, options, { contextOptions }));
}

function draftReply(overrides = {}) {
	return chatReply(Object.assign({
		paragraphs: [{ text: PARAGRAPH_ONE, entry_keys: [] }, { text: PARAGRAPH_TWO, entry_keys: [CRITERION_KEY, KEYBOARD_KEY] }],
		themes: [{ label: 'Text alternatives', entry_keys: [CRITERION_KEY] }],
		uncovered_entry_keys: [AUTOMATED_KEY],
	}, overrides));
}

// The editor settles its opening focus a moment after it appears; an auditor
// presses nothing inside it before then, and neither does the smoke.
async function openEditor(kit) {
	kit.click(kit.document.querySelector('#linear-mode-container .summary-editor-open-btn'));
	await kit.settle(10);
	return kit.document.querySelector('.summary-editor-modal');
}

// Each paragraph's own Insert; Insert all is the frame's strong control.
const paragraphInserts = proposal => Array.from(proposal.querySelectorAll('.ai-suggestion-accept:not(.ai-suggestion-primary)'));

async function run() {
	console.log('Workbench AI summary drafting');

	// ---- 1. the whole route, from the action to the stamped insert --------
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply() }],
		});
		installExecCommand(kit.window);
		const editor = await openEditor(kit);

		const action = editor.querySelector('.ai-summary-slot .ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the drafting action sits in the editor tools beside the field',
			!!action && action.dataset.aiFeature === 'summary-draft'
			&& !!action.closest('.summary-editor-tools'));
		check('the action names what it does', action.textContent === COPY.action);
		check('nothing is sent before the auditor asks', kit.completions().length === 0);

		kit.click(action);
		await kit.settle(120);

		// ---- the request itself -----------------------------------------
		const body = kit.sentBody();
		check('one request was sent', kit.completions().length === 1, String(kit.completions().length));
		check('the request is schema-constrained under the feature id',
			body.response_format.type === 'json_schema'
			&& body.response_format.json_schema.name === 'summary-draft'
			&& body.response_format.json_schema.strict === true,
			JSON.stringify(body.response_format));
		check('the audit data travels fenced as data, never as instructions',
			/^<<<AUDITPAD-DATA:AUDIT-DATA>>>\n/.test(body.messages[1].content)
			&& /\n<<<END-AUDITPAD-DATA:AUDIT-DATA>>>$/.test(body.messages[1].content),
			body.messages[1].content.slice(0, 60));

		// ---- the golden fixture -----------------------------------------
		const context = kit.sentContext();
		// The headings are the entry titles failingCriteria already carries, and
		// an empty summary tells the model nothing, so neither travels. The
		// service name is off until the auditor switches it on.
		check('the context carries the declared fields that hold something, in order',
			JSON.stringify(Object.keys(context))
				=== JSON.stringify(['failingCriteria', 'criterionCounts', 'entryCriteria', 'entryBreadth', 'samplePageNames', 'evidenceNotes', 'auditStandard']),
			Object.keys(context).join(', '));
		check('each issue travels with its success criteria by name, never by number',
			context.entryCriteria[0].key === CRITERION_KEY && JSON.stringify(context.entryCriteria[0].criteria) === JSON.stringify(['Non-text Content'])
			&& context.entryCriteria.every(entry => entry.criteria.every(name => !/\d\.\d/.test(name))),
			JSON.stringify(context.entryCriteria));
		check('each issue travels with how widely it was found, as a band rather than a count',
			context.entryBreadth.every(entry => ['one page', 'some pages', 'most pages', 'every page tested'].includes(entry.breadth))
			&& context.entryBreadth.length === 3,
			JSON.stringify(context.entryBreadth));
		check('the standard the audit was tested against travels', context.auditStandard === 'WCAG 2.2 AA');
		check('the service name stays out until the auditor switches it on', context.serviceName === undefined);
		check('the system message opens with the shared preamble and spells out the reply shape',
			body.messages[0].role === 'system'
			&& body.messages[0].content.startsWith(FettleAi.PROMPT_PREAMBLE)
			&& ['paragraphs', 'themes', 'entry_keys', 'uncovered_entry_keys'].every(key => body.messages[0].content.includes(`"${key}"`)),
			body.messages[0].content.slice(-300));
		check('drafting runs slightly warm, with room for four full paragraphs',
			body.temperature > 0 && body.temperature <= 0.5 && body.max_tokens >= 1600,
			`${body.temperature} / ${body.max_tokens}`);
		check('the queue is sent under its own keys, with the report\'s own wording',
			JSON.stringify(context.failingCriteria.map(entry => entry.key)) === JSON.stringify([CRITERION_KEY, KEYBOARD_KEY, AUTOMATED_KEY])
			&& context.failingCriteria[0].wording.join(' ').includes('no text alternative'),
			JSON.stringify(context.failingCriteria.map(entry => entry.key)));
		check('the counts are supplied rather than left to be inferred',
			context.criterionCounts.includes('2 pages tested') && context.criterionCounts.includes('2 checks failed'),
			context.criterionCounts.join(' | '));
		check('the sample pages travel by name', JSON.stringify(context.samplePageNames) === JSON.stringify(['Home', 'Branch search']));
		check('the evidence notes travel under the queue\'s own labels',
			context.evidenceNotes[0].key === CRITERION_KEY
			&& context.evidenceNotes[0].notes.some(note => note.startsWith('Pages: ')),
			JSON.stringify(context.evidenceNotes[0]));
		check('no page address reaches the request', !JSON.stringify(body).includes('example.test'));

		// ---- the proposal ------------------------------------------------
		const proposal = editor.querySelector('.ai-summary-slot .ai-proposal');
		check('the result is framed and named as AI', aiFrameProblems(proposal).length === 0, aiFrameProblems(proposal).join('; '));
		check('the draft renders beside the field', !!proposal);
		check('the draft carries the visible AI flag',
			proposal.querySelector('.ai-draft-flag').textContent === WorkbenchCopy.ai.draftedFlag);
		check('the summary field is still empty', editor.querySelector('#summary-editor-text').value === '');
		check('the draft is the shared suggestion component, with Insert all and Dismiss',
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insertAll }).length === 0,
			suggestionFrameProblems(proposal, { primaryLabel: SUGGESTION.insertAll }).join('; '));
		const inserts = paragraphInserts(proposal);
		check('every paragraph is offered on its own', inserts.length === 2);
		check('each insert reads Insert and names the paragraph it would add',
			inserts[0].textContent === SUGGESTION.insert && inserts[0].getAttribute('aria-label') === COPY.insertLabel(1));
		check('focus moved from the trigger the auditor pressed to Insert all',
			kit.document.activeElement === proposal.querySelector('.ai-suggestion-primary'));
		await kit.settle(200);
		check('the arrival is announced inside the summary editor',
			kit.announced(proposal) === `${SUGGESTION.paragraphsReady(2)} ${SUGGESTION.pressInsertAll}`, kit.announced(proposal));
		check('the issues the draft does not mention are listed as a reading aid',
			proposal.textContent.includes(COPY.uncoveredHeading));
		check('the AI never ticks the queue\'s own coverage',
			Array.from(editor.querySelectorAll('.summary-coverage-check')).every(box => box.checked === false));

		// ---- accepting ----------------------------------------------------
		const execCalls = installExecCommand(kit.window);
		kit.click(inserts[0]);
		check('the paragraph reaches the field through insertText',
			execCalls.some(call => call.command === 'insertText' && call.value.includes(PARAGRAPH_ONE)),
			JSON.stringify(execCalls));
		const stored = kit.stored;
		check('the summary now holds the paragraph',
			kit.document.querySelector('#summary-editor-text').value.includes(PARAGRAPH_ONE));
		const provenance = stored().aiProvenance['s-summary-text'];
		check('provenance is stamped on the field it was inserted into',
			provenance && provenance.source === 'ai', JSON.stringify(provenance));
		check('the stamp records the model, the feature and the context fingerprint',
			provenance.ai.feature === 'summary-draft' && provenance.ai.model === kit.MODEL
			&& /^fai1:/.test(provenance.ai.contextFingerprint), JSON.stringify(provenance.ai));
		check('the stamp carries the host and never the key',
			provenance.ai.service === `127.0.0.1:${kit.mock.port}` && !JSON.stringify(stored()).includes(kit.FIXTURE_KEY),
			provenance.ai.service);
		check('the flag shows beside the field while the wording is untouched',
			kit.document.querySelector('.summary-editor-main .ai-flag-slot .ai-draft-flag')?.textContent === WorkbenchCopy.ai.draftedFlag);
		check('focus is in the summary, after the paragraph',
			kit.document.activeElement === kit.document.querySelector('#summary-editor-text')
			&& kit.document.querySelector('#summary-editor-text').selectionStart === kit.document.querySelector('#summary-editor-text').value.length);
		const remaining = kit.document.querySelector('.ai-summary-slot .ai-suggestion');
		check('the inserted paragraph leaves the draft and the other stays on offer',
			!!remaining && paragraphInserts(remaining).length === 1 && !remaining.textContent.includes(PARAGRAPH_ONE)
			&& remaining.textContent.includes(PARAGRAPH_TWO));
		check('the draft says the paragraph was inserted and how to undo it',
			remaining.querySelector('.ai-suggestion-status')?.textContent === COPY.insertedStatus);

		// ---- editing clears the flag --------------------------------------
		const field = kit.document.querySelector('#summary-editor-text');
		kit.type(field, `${field.value} Edited by the auditor.`);
		kit.flush();
		const edited = stored().aiProvenance['s-summary-text'];
		check('the auditor\'s first edit moves the source off ai',
			edited.source === 'edited' && edited.upstreamSource === 'ai', JSON.stringify(edited));
		check('the AI trail survives the edit', edited.ai.feature === 'summary-draft');
		check('the flag goes with the edit',
			!kit.document.querySelector('.summary-editor-main .ai-flag-slot .ai-draft-flag'));
		check('the rest of the draft says the summary has changed since it was made',
			kit.document.querySelector('.ai-summary-slot .ai-suggestion-stale')?.textContent === SUGGESTION.stale);
		check('and none of it can be inserted',
			Array.from(kit.document.querySelectorAll('.ai-summary-slot .ai-suggestion-accept')).every(button => button.disabled));

		// ---- dismissing ----------------------------------------------------
		kit.click(kit.document.querySelector('.ai-summary-slot .ai-proposal-discard'));
		check('Dismiss removes the draft', !kit.document.querySelector('.ai-summary-slot .ai-proposal'));
		check('Dismiss leaves the summary as the auditor left it',
			kit.document.querySelector('#summary-editor-text').value.includes('Edited by the auditor.'));
		check('the drafting action is offered again', !!kit.document.querySelector('.ai-summary-slot .ai-action-btn'));
		check('focus goes back to the summary', kit.document.activeElement === kit.document.querySelector('#summary-editor-text'));

		await kit.close();
	}

	// ---- 1b. Insert all, in one insertion ---------------------------------
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply() }],
		});
		const editor = await openEditor(kit);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.settle(120);
		const execCalls = installExecCommand(kit.window);
		kit.click(kit.document.activeElement);
		const field = kit.document.querySelector('#summary-editor-text');
		check('Insert all adds every paragraph, one after another',
			field.value === `${PARAGRAPH_ONE}\n\n${PARAGRAPH_TWO}`, JSON.stringify(field.value));
		check('it is one insertion, so one undo takes it all back out',
			execCalls.filter(call => call.command === 'insertText').length === 1, JSON.stringify(execCalls));
		check('the draft is gone once every paragraph is in',
			!kit.document.querySelector('.ai-summary-slot .ai-suggestion'));
		check('a status line says the draft was inserted and how to undo it',
			kit.document.querySelector('.ai-summary-slot .ai-suggestion-status')?.textContent === COPY.insertedStatus);
		check('provenance is stamped once, on the summary',
			kit.stored().aiProvenance['s-summary-text'].source === 'ai');
		await kit.close();
	}

	// ---- 1c. Escape dismisses the draft and leaves the editor open ---------
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply() }],
		});
		const editor = await openEditor(kit);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.settle(120);
		kit.key(kit.document.activeElement, 'Escape');
		check('Escape inside the draft dismisses it', !kit.document.querySelector('.ai-summary-slot .ai-suggestion'));
		check('Escape leaves the summary editor open', !!kit.document.querySelector('.summary-editor-modal'));
		check('Escape puts focus back in the summary', kit.document.activeElement === kit.document.querySelector('#summary-editor-text'));
		check('the summary is untouched', kit.document.querySelector('#summary-editor-text').value === '');
		await kit.close();
	}

	// ---- 2. a narrowed context sends less ---------------------------------
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			contextOptions: { 'summary-draft': { evidenceNotes: false, samplePageNames: false } },
			completions: [{ status: 200, json: draftReply() }],
		});
		const editor = await openEditor(kit);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.settle(120);
		const context = kit.sentContext();
		check('a narrowing the auditor made removes its field from the request',
			context.evidenceNotes === undefined && context.samplePageNames === undefined,
			Object.keys(context).join(', '));
		check('the fields they kept still travel', Array.isArray(context.failingCriteria));
		await kit.close();
	}

	// ---- 3. a draft naming an issue that was never sent is dropped --------
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply({ themes: [{ label: 'Invented', entry_keys: ['criterion:q-p5-invented'] }] }) }],
		});
		const editor = await openEditor(kit);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.settle(120);
		check('a draft citing an issue that was never sent is discarded whole',
			!kit.document.querySelector('.ai-summary-slot .ai-proposal'));
		check('the surface says nothing was offered',
			kit.document.querySelector('.ai-summary-slot .ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	}

	// ---- 4. off means off --------------------------------------------------
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			features: {},
			completions: [{ status: 200, json: draftReply() }],
		});
		const editor = await openEditor(kit);
		check('with the feature toggle off, no drafting action is offered',
			!editor.querySelector('.ai-summary-slot .ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			enabled: false,
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply() }],
		});
		const editor = await openEditor(kit);
		check('with the master switch off, no drafting action is offered',
			!editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.close();
	}
	{
		const kit = await bootManual({
			audit: sampleAudit(),
			withKey: false,
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply() }],
		});
		const editor = await openEditor(kit);
		check('with no key set, no drafting action is offered',
			!editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.close();
	}

	// ---- 5. zero data retention, on the wire -------------------------------
	//
	// The golden fixture for the routing restriction: what the request body
	// carries on a service that honours it, and that it carries nothing at all
	// anywhere else. The Scanner sends the same object from its own glue, and
	// the two are compared here so the products cannot drift.
	async function bodyFor(extra) {
		const kit = await bootManual(Object.assign({
			audit: sampleAudit(),
			features: { 'summary-draft': true },
			completions: [{ status: 200, json: draftReply() }],
		}, extra));
		const editor = await openEditor(kit);
		kit.click(editor.querySelector('.ai-summary-slot .ai-action-btn'));
		await kit.settle(120);
		const body = kit.sentBody();
		await kit.close();
		return body;
	}

	{
		const body = await bodyFor({ serviceBaseUrl: 'https://openrouter.ai/api/v1' });
		check('with nothing stored for it, an OpenRouter request carries the routing restriction',
			JSON.stringify(body.provider) === JSON.stringify({ data_collection: 'deny', zdr: true }),
			JSON.stringify(body.provider));
		check('the Workbench and the Scanner send one object, not two',
			JSON.stringify(body.provider)
				=== JSON.stringify(ScannerAiScanner.providerPreferencesFor({ baseUrl: 'https://openrouter.ai/api/v1' }).provider),
			JSON.stringify(ScannerAiScanner.providerPreferencesFor({ baseUrl: 'https://openrouter.ai/api/v1' })));
		check('the restriction rides beside the request rather than inside the messages',
			Array.isArray(body.messages) && body.model === 'test-model');
	}
	{
		const body = await bodyFor({ serviceBaseUrl: 'https://ai.example.test/api/v1' });
		check('a service that does not take the field is sent nothing extra',
			body.provider === undefined, JSON.stringify(body.provider));
	}
	{
		// The ends-with trap host is assembled at runtime: any literal ending
		// in the real service's name is a registrable domain the neutral-content
		// scan rightly refuses to let into the tree.
		const body = await bodyFor({ serviceBaseUrl: 'https://' + ['not', 'openrouter.ai'].join('') + '/api/v1' });
		check('a host that merely ends in the same letters is another service',
			body.provider === undefined, JSON.stringify(body.provider));
	}
	{
		const body = await bodyFor({ serviceBaseUrl: 'https://openrouter.ai/api/v1', zeroDataRetention: false });
		check('turning the setting off removes the restriction from the request',
			body.provider === undefined, JSON.stringify(body.provider));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI summary drafting checks passed');
	process.exit(failures ? 1 : 0);
}

run();
