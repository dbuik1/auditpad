// Focused smoke for the Workbench's feedback on AI results.
//
// Every AI suggestion carries a Useful / Not right pair, and what the auditor
// does with a suggestion – accept, insert, dismiss, leave a change out, edit
// afterwards – is recorded beside it. The records live in an IndexedDB
// database of their own in this browser and nowhere else: not in auditData,
// not in localStorage or sessionStorage, and not in any request. AI settings
// counts them, exports them to a file named as holding audit content, deletes
// them after a question asked in the dialog itself, and can switch the store
// off. Driven against the local mock service and an in-memory IndexedDB, so
// nothing leaves the machine.
//
// Run: node tests/js/smoke_ai_feedback_store.js   (requires jsdom)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { installIndexedDb } = require('./helpers/indexeddb-memory');
const { ratingProblems } = require('./helpers/ai-suggestion');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
const PAGE = require(path.join(ROOT, 'app', 'workbench-settings-ai.js')).COPY;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const RATING = WorkbenchCopy.aiFeatures.rating;
const FEEDBACK = WorkbenchCopy.ai.feedback;
const POLISH = 'q-p1-alttext-exists';
const DRAFT = 'q-p2-keyboard-access';
const WRITTEN = 'Images on the home page carry no text alternative, measured at 3.1:1.';
// Two changes, so each is a toggle and one can be left out.
const REWRITTEN = 'The images on the home page carry no text alternative. The contrast measured 3.1:1.';
const DRAFTED = 'On the Branch search page, the filter chips could not be reached with the Tab key. People who use only a keyboard could not narrow the results.';

const polishReply = () => ({ status: 200, json: chatReply({ rewritten: REWRITTEN, changes: ['Split one sentence into two.'], uncertain: false }) });
const draftReply = () => ({ status: 200, json: chatReply({ description: DRAFTED, missing_inputs: [], uncertain: false }) });

const slot = (kit, qId) => kit.document.querySelector(`.ai-report-slot[data-question-id="${qId}"]`);
const field = (kit, qId) => kit.document.querySelector(`.linear-evidence-editor[data-question-id="${qId}"] textarea[data-input-key="reportText"]`);
const frame = (kit, qId) => slot(kit, qId).querySelector('.ai-suggestion');
const rate = (kit, qId, verdict) => frame(kit, qId).querySelector(`.ai-rating-btn[data-ai-rating="${verdict}"]`);

// The feedback database as the in-memory IndexedDB holds it.
function storedRecords(idb) {
	const database = idb.databases.get('a11yAiFeedback');
	const store = database ? database.stores.get('records') : null;
	return store ? Array.from(store.values()) : [];
}

async function boot(completions, options = {}) {
	let idb = null;
	const downloads = [];
	const kit = await bootAiWorkbench(Object.assign({
		audit: sampleAudit(),
		features: { 'criterion-prose-polish': true, 'finding-description-draft': true },
		completions,
	}, options, {
		beforeScripts(window) {
			if (options.indexedDb !== false) idb = installIndexedDb(window);
			if (options.feedbackCapture === false) {
				const stored = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
				window.localStorage.setItem('a11yAiSettings', JSON.stringify(Object.assign(stored, { feedbackCapture: false })));
			}
			// A download is a Blob handed to an anchor: both are captured so
			// the file's name and its content can be read back.
			const RealBlob = window.Blob;
			let lastParts = [];
			window.Blob = function (parts, init) { lastParts = parts; return new RealBlob(parts, init); };
			window.URL.createObjectURL = () => 'blob:feedback-smoke';
			window.URL.revokeObjectURL = () => {};
			window.HTMLAnchorElement.prototype.click = function () {
				if (this.download) downloads.push({ name: this.download, text: lastParts.join('') });
			};
		},
	}));
	installExecCommand(kit.window);
	return Object.assign(kit, { idb, downloads });
}

function openSettings(kit) {
	openSettingsPage(kit.document, 'ai');
	return kit.document.querySelector('.ai-settings-overlay');
}

async function run() {
	console.log('Workbench AI feedback store');

	// ---- 1. a rating is a toggle pair, stored in this browser only ---------
	{
		const kit = await boot([polishReply()]);
		kit.click(slot(kit, POLISH).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, POLISH));
		check('a suggestion carries the Useful / Not right pair, unrated',
			ratingProblems(frame(kit, POLISH), { useful: RATING.useful, notRight: RATING.notRight }).length === 0,
			ratingProblems(frame(kit, POLISH)).join('; '));
		check('the pair is named for assistive technology',
			frame(kit, POLISH).querySelector('.ai-rating').getAttribute('aria-label') === RATING.group);
		check('the suggestion keeps exactly one strong control beside the pair',
			frame(kit, POLISH).querySelectorAll('.ai-suggestion-primary').length === 1);
		check('nothing is stored for a suggestion that has only been shown', storedRecords(kit.idb).length === 0);

		const useful = rate(kit, POLISH, 'useful');
		useful.focus();
		kit.click(useful);
		await kit.until(() => storedRecords(kit.idb).length === 1);
		check('pressing Useful presses it in place and keeps focus on it',
			ratingProblems(frame(kit, POLISH), { pressed: 'useful' }).length === 0
			&& kit.document.activeElement === rate(kit, POLISH, 'useful'),
			ratingProblems(frame(kit, POLISH), { pressed: 'useful' }).join('; '));
		let records = storedRecords(kit.idb);
		const record = records[0] || {};
		check('the rating is stored as one record', records.length === 1 && record.verdict === 'useful');
		check('the record is in the shared feedback shape',
			record.schema === FettleAi.FEEDBACK_SCHEMA && record.schemaVersion === FettleAi.FEEDBACK_VERSION
			&& record.product === 'workbench' && record.feature === 'criterion-prose-polish'
			&& record.promptVersion === FettleAi.featureById('criterion-prose-polish').promptVersion
			&& record.model === kit.MODEL && !Number.isNaN(Date.parse(record.recordedAt)),
			JSON.stringify(record).slice(0, 300));
		check('the record holds the context exactly as it was sent',
			JSON.stringify(record.input) === JSON.stringify(kit.sentContext(0)), JSON.stringify(record.input));
		check('the context holds only fields the feature declares',
			Object.keys(record.input).every(name => FettleAi.featureById('criterion-prose-polish').sends.includes(name)));
		check('the record holds the suggestion that was shown', record.output && record.output.rewritten === REWRITTEN);
		check('a suggestion that is not a coach note carries no coach fields', !('coach' in record));
		check('the record says the writing style and the writing mode it was asked for under, and the repairs made to it',
			record.style === 'neutral@1' && record.mode === 'house-style' && Number.isInteger(record.repairs),
			JSON.stringify({ style: record.style, mode: record.mode, repairs: record.repairs }));

		kit.click(rate(kit, POLISH, 'not-right'));
		await kit.until(() => storedRecords(kit.idb)[0]?.verdict === 'not-right');
		records = storedRecords(kit.idb);
		check('pressing Not right moves the rating to it',
			records.length === 1 && records[0].verdict === 'not-right'
			&& ratingProblems(frame(kit, POLISH), { pressed: 'not-right' }).length === 0);
		kit.click(rate(kit, POLISH, 'not-right'));
		await kit.until(() => storedRecords(kit.idb).length === 0);
		check('pressing the pressed rating again takes it back, and the empty record goes',
			storedRecords(kit.idb).length === 0 && ratingProblems(frame(kit, POLISH)).length === 0);

		// ---- 2. accept, a change left out, and an edit afterwards ----------
		kit.click(rate(kit, POLISH, 'useful'));
		kit.click(frame(kit, POLISH).querySelector('.ai-diff-toggle'));
		await kit.until(() => storedRecords(kit.idb)[0]?.verdict === 'useful' && ratingProblems(frame(kit, POLISH), { pressed: 'useful' }).length === 0);
		check('the rating survives the redraw a change toggle causes',
			ratingProblems(frame(kit, POLISH), { pressed: 'useful' }).length === 0);
		kit.click(frame(kit, POLISH).querySelector('.ai-suggestion-primary'));
		await kit.until(() => storedRecords(kit.idb)[0]?.outcome === 'accepted');
		records = storedRecords(kit.idb);
		const accepted = (records[0] || {}).events || [];
		check('accepting is recorded on the same record, with the rating kept',
			records.length === 1 && records[0].verdict === 'useful' && records[0].outcome === 'accepted'
			&& accepted.length === 1 && accepted[0].type === 'accepted' && !Number.isNaN(Date.parse(accepted[0].at)),
			JSON.stringify(records[0] && records[0].events));
		check('the change that was left out is recorded with the accept',
			accepted[0] && accepted[0].totalChanges === 2 && JSON.stringify(accepted[0].rejectedChanges) === '[0]',
			JSON.stringify(accepted[0]));
		kit.type(field(kit, POLISH), `${field(kit, POLISH).value} Checked by the auditor.`);
		await kit.until(() => storedRecords(kit.idb)[0]?.outcome === 'edited-after-accept');
		records = storedRecords(kit.idb);
		check('an edit to the accepted wording is recorded as edited after accept',
			records.length === 1 && records[0].outcome === 'edited-after-accept'
			&& records[0].events.map(event => event.type).join(',') === 'accepted,edited-after-accept',
			JSON.stringify(records[0] && records[0].events));
		check('the record never holds the wording typed afterwards',
			!JSON.stringify(records[0]).includes('Checked by the auditor'));

		// ---- 3. feedback is nowhere but its own database -------------------
		kit.flush();
		// The audit's write to the database lands on a later turn.
		await kit.settle(50);
		const web = JSON.stringify(Object.assign({}, kit.window.localStorage)) + JSON.stringify(Object.assign({}, kit.window.sessionStorage));
		check('no feedback reaches localStorage or sessionStorage',
			!web.includes(records[0].id) && !web.includes(FettleAi.FEEDBACK_SCHEMA));
		check('the stored audit carries no feedback', !JSON.stringify(kit.stored()).includes(records[0].id)
			&& !('aiFeedback' in kit.stored()) && !('a11yAiFeedback' in kit.stored()));
		check('rating and recording sent nothing: one request, the suggestion itself', kit.completions().length === 1
			&& kit.mock.requests.every(entry => !JSON.stringify(entry.body || '').includes(FettleAi.FEEDBACK_SCHEMA)));
		await kit.close();
	}

	// ---- 4. insert and dismiss are recorded --------------------------------
	{
		const kit = await boot([draftReply(), draftReply()]);
		kit.click(slot(kit, DRAFT).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, DRAFT));
		check('a draft carries the pair too', ratingProblems(frame(kit, DRAFT)).length === 0, ratingProblems(frame(kit, DRAFT)).join('; '));
		kit.click(frame(kit, DRAFT).querySelector('.ai-proposal-discard'));
		await kit.until(() => storedRecords(kit.idb).length === 1);
		let records = storedRecords(kit.idb);
		check('dismissing an unrated draft is recorded',
			records.length === 1 && records[0].feature === 'finding-description-draft' && records[0].verdict === null
			&& records[0].outcome === 'dismissed' && records[0].events.length === 1 && records[0].events[0].type === 'dismissed',
			JSON.stringify(records.map(item => item.events)));
		kit.click(slot(kit, DRAFT).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, DRAFT));
		kit.click(frame(kit, DRAFT).querySelector('.ai-suggestion-primary'));
		await kit.until(() => storedRecords(kit.idb).length === 2);
		records = storedRecords(kit.idb);
		const inserted = records.find(item => item.outcome === 'inserted');
		check('inserting a draft is recorded on a record of its own',
			records.length === 2 && !!inserted && inserted.events.length === 1 && inserted.events[0].type === 'inserted'
			&& !('rejectedChanges' in inserted.events[0]),
			JSON.stringify(records.map(item => item.outcome)));
		check('each record has its own id', new Set(records.map(item => item.id)).size === 2);

		// ---- 5. AI settings: count, export, delete with a question ---------
		const dialog = openSettings(kit);
		const status = () => dialog.querySelector('[data-ai-card="feedback"] .settings-card-status').textContent;
		await kit.until(() => dialog.querySelector('#ai-feedback-count')?.textContent === PAGE.feedbackCount(2));
		check('the Feedback card counts the records this browser holds',
			dialog.querySelector('#ai-feedback-count').textContent === PAGE.feedbackCount(2), dialog.querySelector('#ai-feedback-count').textContent);
		const capture = dialog.querySelector('#ai-feedback-capture');
		check('the switch is on by default and says the feedback stays in this browser',
			capture.checked === true && capture.closest('label').textContent.includes(PAGE.capture));

		kit.click(dialog.querySelector('[data-act="feedback-export"]'));
		await kit.until(() => kit.downloads.length === 1);
		const file = kit.downloads[0] || { name: '', text: '{}' };
		const exported = JSON.parse(file.text);
		check('Export downloads one JSON file named as holding audit content',
			kit.downloads.length === 1 && /^auditpad-ai-feedback-contains-audit-content-\d{4}-\d{2}-\d{2}\.json$/.test(file.name), file.name);
		check('the file is a feedback set that says it holds audit content, with every record',
			exported.schema === FettleAi.FEEDBACK_SET_SCHEMA && exported.containsAuditContent === true
			&& exported.product === 'workbench' && Array.isArray(exported.records) && exported.records.length === 2
			&& exported.records.every(item => item.schema === FettleAi.FEEDBACK_SCHEMA));
		check('the status line says what was exported and how to treat the file',
			status() === FEEDBACK.exported(2), status());
		check('exporting leaves the records where they are', storedRecords(kit.idb).length === 2);

		const overlaysBefore = kit.document.querySelectorAll('.modal-overlay').length;
		kit.click(dialog.querySelector('[data-act="feedback-delete"]'));
		await kit.until(() => dialog.querySelector('#ai-feedback-confirm')?.hidden === false);
		const question = dialog.querySelector('#ai-feedback-confirm');
		check('Delete asks first, in the dialog itself, and says what would be removed',
			question.hidden === false && dialog.querySelector('#ai-feedback-actions').hidden === true
			&& dialog.querySelector('#ai-feedback-confirm-text').textContent === FEEDBACK.deleteQuestion(2)
			&& storedRecords(kit.idb).length === 2
			&& kit.document.querySelectorAll('.modal-overlay').length === overlaysBefore);
		check('the question takes focus on the control that commits it, named with the count',
			kit.document.activeElement === dialog.querySelector('[data-act="feedback-delete-confirm"]')
			&& kit.document.activeElement.textContent === FEEDBACK.deleteConfirm(2));
		kit.click(dialog.querySelector('[data-act="feedback-delete-cancel"]'));
		check('keeping the feedback closes the question, says so and returns focus to Delete',
			question.hidden === true && storedRecords(kit.idb).length === 2
			&& status() === FEEDBACK.kept
			&& kit.document.activeElement === dialog.querySelector('[data-act="feedback-delete"]'));
		kit.click(dialog.querySelector('[data-act="feedback-delete"]'));
		await kit.until(() => dialog.querySelector('#ai-feedback-confirm')?.hidden === false);
		kit.click(dialog.querySelector('[data-act="feedback-delete-confirm"]'));
		await kit.until(() => storedRecords(kit.idb).length === 0 && dialog.querySelector('#ai-feedback-count')?.textContent === PAGE.feedbackCount(0));
		check('confirming removes every record', storedRecords(kit.idb).length === 0);
		check('the status line says how many went, and focus stays in the card',
			status() === PAGE.feedbackDeleted(2) && kit.document.activeElement === capture,
			`${status()} | ${kit.document.activeElement.id}`);
		kit.click(dialog.querySelector('[data-act="feedback-export"]'));
		await kit.until(() => status() === PAGE.noFeedback);
		check('with nothing stored, Export downloads nothing and says so',
			kit.downloads.length === 1 && status() === PAGE.noFeedback, status());

		// ---- 6. switching the store off ------------------------------------
		capture.click();
		check('the switch is stored at once, as off',
			JSON.parse(kit.window.localStorage.getItem('a11yAiSettings')).feedbackCapture === false);
		closeSettings(kit.document);
		await kit.idle();
		await kit.close();
	}
	{
		const kit = await boot([polishReply()], { feedbackCapture: false });
		kit.click(slot(kit, POLISH).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, POLISH));
		check('with the store switched off a suggestion carries no rating pair',
			!!frame(kit, POLISH) && !frame(kit, POLISH).querySelector('.ai-rating'));
		kit.click(frame(kit, POLISH).querySelector('.ai-suggestion-primary'));
		await kit.until(() => field(kit, POLISH).value === REWRITTEN);
		check('and accepting it records nothing', storedRecords(kit.idb).length === 0
			&& !kit.idb.log.some(entry => /^put:records/.test(entry)));
		check('the switch shows as off in AI settings',
			openSettings(kit).querySelector('#ai-feedback-capture').checked === false);
		// The dialog asks the service for its models as it opens; that answer
		// lands before the page is torn down.
		await kit.idle();
		await kit.close();
	}

	// ---- 7. no store to write to, no controls ------------------------------
	{
		const kit = await boot([polishReply()], { indexedDb: false });
		kit.click(slot(kit, POLISH).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, POLISH));
		check('a browser with no IndexedDB shows the suggestion without a rating pair',
			!!frame(kit, POLISH) && !frame(kit, POLISH).querySelector('.ai-rating'));
		kit.click(frame(kit, POLISH).querySelector('.ai-suggestion-primary'));
		await kit.until(() => field(kit, POLISH).value === REWRITTEN);
		check('and the suggestion is still accepted', field(kit, POLISH).value === REWRITTEN);
		await kit.close();
	}

	// ---- 8. removing the AI settings keeps the feedback, and says so ------
	{
		const kit = await boot([polishReply()]);
		kit.click(slot(kit, POLISH).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, POLISH));
		kit.click(rate(kit, POLISH, 'useful'));
		await kit.until(() => storedRecords(kit.idb).length === 1);
		const dialog = openSettings(kit);
		await kit.idle();
		kit.click(dialog.querySelector('[data-act="remove"]'));
		const status = () => dialog.querySelector('[data-ai-card="connection"] .settings-card-status').textContent;
		await kit.until(() => status().includes(FEEDBACK.keptAfterRemoval(1)));
		check('the feedback is kept, and the line that confirms the removal says so',
			storedRecords(kit.idb).length === 1 && status() === `${PAGE.removed} ${FEEDBACK.keptAfterRemoval(1)}`, status());
		check('Delete feedback still works after the removal, and focus is on Undo',
			dialog.querySelector('[data-act="feedback-delete"]').getAttribute('aria-disabled') !== 'true'
			&& kit.document.activeElement === dialog.querySelector('[data-act="undo-remove"]'));
		await kit.close();
	}

	// ---- 9. the store is capped, and a write the browser refuses says so ---
	{
		check('the cap is the one both products keep', FettleAi.FEEDBACK_MAX === 500);
		const kit = await boot([polishReply()]);
		kit.click(slot(kit, POLISH).querySelector('.ai-action-btn'));
		await kit.until(() => frame(kit, POLISH));
		kit.click(rate(kit, POLISH, 'useful'));
		await kit.until(() => storedRecords(kit.idb).length === 1);
		// Fill the store to the cap with older ratings, then rate once more.
		const store = kit.idb.databases.get('a11yAiFeedback').stores.get('records');
		for (let i = 0; i < FettleAi.FEEDBACK_MAX; i += 1) {
			const at = new Date(Date.UTC(2020, 0, 1, 0, 0, i)).toISOString();
			store.set(`seed-${i}`, { schema: FettleAi.FEEDBACK_SCHEMA, id: `seed-${i}`, verdict: 'useful', events: [], recordedAt: at, updatedAt: at });
		}
		kit.click(rate(kit, POLISH, 'not-right'));
		await kit.until(() => !store.has('seed-0'));
		const kept = storedRecords(kit.idb);
		check('a write past the cap removes the records written longest ago, in the same transaction',
			kept.length === FettleAi.FEEDBACK_MAX && !store.has('seed-0') && store.has(`seed-${FettleAi.FEEDBACK_MAX - 1}`)
			&& kept.some(record => record.feature === 'criterion-prose-polish' && record.verdict === 'not-right'),
			`${kept.length} records`);

		kit.idb.failWrites = true;
		kit.click(rate(kit, POLISH, 'useful'));
		await kit.until(() => kit.document.getElementById('app-announcer')?.textContent === RATING.notKept
			&& ratingProblems(frame(kit, POLISH), { pressed: 'not-right' }).length === 0);
		check('a rating the browser refuses to store goes back to the stored one',
			ratingProblems(frame(kit, POLISH), { pressed: 'not-right' }).length === 0
			&& storedRecords(kit.idb).some(record => record.feature === 'criterion-prose-polish' && record.verdict === 'not-right'),
			ratingProblems(frame(kit, POLISH), { pressed: 'not-right' }).join('; '));
		check('and the announcement says it was not stored',
			kit.document.getElementById('app-announcer').textContent === RATING.notKept,
			kit.document.getElementById('app-announcer').textContent);
		kit.idb.failWrites = false;
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI feedback store checks passed');
	process.exit(failures ? 1 : 0);
}

run();
