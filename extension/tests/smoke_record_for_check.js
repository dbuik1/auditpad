/* Focused smoke for Record for another check in shared/guided.js: the
   checks a record can go to (the recommended related checks first, then a
   filterable list of every check in the audit's composed question set), the
   record itself (answer, report wording, affected pages and evidence on the
   chosen check, with the walkthrough staying put), its one-action undo, the
   walkthrough skipping the recorded check as answered, the short check
   names the commit and the status line use, the follow-up question a
   failing answer asks so the record completes the check, and the record
   reaching the Workbench through the existing checklistAnswers export.
   Run: node extension/tests/smoke_record_for_check.js */
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const ReportProse = require(path.join(ROOT, 'shared', 'report-prose.js'));

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`); failures += 1; }
}

const FROM = 'q-p2-error-identification';
const CONTRAST = 'q-p2-error-contrast';
const COLOUR = 'q-p1-color-only';
const PAGE = 'https://example.test/form';
const SHOT = 'data:image/jpeg;base64,AAAA';

function freshSession() {
	return {
		settings: { includeTagStrip: true },
		pages: { [PAGE]: { url: PAGE, title: 'Contact form', elementTypes: ['forms'] } },
		findings: [],
		samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Contact form' }],
		guided: ScannerGuided.defaultGuided(),
	};
}

function goTo(session, questionId) {
	const plan = ScannerGuided.buildGuidedPlan(session);
	const index = plan.findIndex(step => step.kind === 'check' && step.questionId === questionId);
	session.guided.planIndex = index;
	return index;
}

console.log('Record for another check – shared rules');

// ---- 1. Choosing the check ----
{
	const targets = ScannerGuided.recordTargets(FROM);
	check('the related checks are recommended first, in the bank\'s order',
		JSON.stringify(targets.related) === JSON.stringify([CONTRAST, COLOUR]), JSON.stringify(targets.related));
	check('every check in the question set is a target except the current one',
		targets.all.length > 50 && !targets.all.includes(FROM) && targets.all.includes(CONTRAST) && targets.all.includes('q-p1-page-title'));
	const subIds = [];
	targets.all.forEach(id => { const entry = ScannerGuided.questionById(id); if (entry.parentId) subIds.push(id); });
	check('follow-up questions are not targets of their own', subIds.length === 0, subIds.join(', '));
	check('a check listing no related checks recommends none',
		ScannerGuided.recordTargets(CONTRAST).related.length === 0 && ScannerGuided.recordTargets(CONTRAST).all.length === targets.all.length);

	const byWords = ScannerGuided.filterRecordTargets(targets.all, 'error CONTRAST');
	check('the search keeps checks holding every word, case-blind', byWords.length >= 1 && byWords.includes(CONTRAST)
		&& byWords.every(id => /error/i.test(ScannerGuided.questionById(id).config.text + id) && /contrast/i.test(ScannerGuided.questionById(id).config.text + id)));
	const byCriterion = ScannerGuided.filterRecordTargets(targets.all, '1.4.1');
	check('the search finds checks by criterion number', byCriterion.includes(COLOUR));
	check('an empty search keeps every check', ScannerGuided.filterRecordTargets(targets.all, '  ').length === targets.all.length);
	check('a search nothing matches keeps none', ScannerGuided.filterRecordTargets(targets.all, 'zzzz-no-such-check').length === 0);

	// A related check the audit's packs removed is skipped, and the search
	// reaches the checks a pack added.
	const applied = ScannerGuided.applyQuestionPacks([{
		schema: 'fettle-question-pack', schemaVersion: 1, layer: 'organisation', id: 'example-org', version: 1,
		operations: [
			{ op: 'remove', questionId: COLOUR },
			{ op: 'add', section: 'p5-compliance', after: 'q-p5-help-section', question: {
				id: 'qx-example-plain-words', text: 'Is the page free of unexplained jargon?', failOn: 'no',
			} },
		],
	}]);
	check('the example pack composes', applied.ok === true, JSON.stringify(applied.errors || ''));
	const composed = ScannerGuided.recordTargets(FROM);
	check('a related check the packs removed is not recommended', JSON.stringify(composed.related) === JSON.stringify([CONTRAST]));
	check('the search covers the composed set, a pack\'s added check included and a removed one left out',
		composed.all.includes('qx-example-plain-words') && !composed.all.includes(COLOUR));
	ScannerGuided.applyQuestionPacks([]);
	check('the standard set is back after the pack is dropped', ScannerGuided.recordTargets(FROM).related.length === 2);
}

// ---- 2. Recording, without leaving the current check ----
let recorded;
{
	const session = freshSession();
	const fromIndex = goTo(session, FROM);
	ScannerGuided.answerQuestion(session, FROM, 'no', {});
	const result = ScannerGuided.recordForCheck(session, CONTRAST, {
		answer: 'no',
		reportText: 'The error text on the contact form is mid red on white, about 3.2:1.',
		pages: [PAGE],
		image: SHOT,
	}, { fromQuestionId: FROM });
	const stored = session.guided.answers[CONTRAST] || {};
	check('the record is saved', result.ok === true, JSON.stringify(result));
	check('the result names both checks for the status line',
		result.questionText === ScannerGuided.questionById(CONTRAST).config.text
		&& result.fromText === ScannerGuided.questionById(FROM).config.text
		&& result.shortName === ScannerGuided.questionById(CONTRAST).config.shortName
		&& result.fromShortName === ScannerGuided.questionById(FROM).config.shortName);
	check('the chosen check takes the answer', stored.answer === 'no');
	check('the chosen check takes the report wording, as the auditor\'s own',
		stored.reportText === 'The error text on the contact form is mid red on white, about 3.2:1.'
		&& ScannerGuided.wordingIsTyped(stored) && stored.reportTextProvenance.source === 'tester');
	check('the chosen check takes the affected page', JSON.stringify(stored.pages) === JSON.stringify([PAGE]));
	check('the chosen check takes the evidence', stored.image === SHOT);
	check('the walkthrough stays on the current check', session.guided.planIndex === fromIndex);
	check('the current check is untouched', session.guided.answers[FROM].answer === 'no' && !session.guided.answers[FROM].image);
	check('the record is the one-action undo', session.guided.lastAction && session.guided.lastAction.kind === 'record'
		&& session.guided.lastAction.questionId === CONTRAST);
	check('the undo control names the record', ScannerGuided.lastActionUndoLabel(session.guided.lastAction) === ScannerContent.text('guided.record.undo'));
	const payload = ScannerGuided.cardPayload(session, {});
	check('the card offers the same undo by the same name', !!payload.undo && payload.undo.label === ScannerContent.text('guided.record.undo'));
	recorded = session;

	// The walkthrough then skips the recorded check as answered. The AT
	// revisit asks the four error-message checks again, so the next gap
	// after the Forms stage's error checks is never error contrast.
	const plan = ScannerGuided.buildGuidedPlan(session);
	const contrastIndex = plan.findIndex(step => step.kind === 'check' && step.questionId === CONTRAST);
	check('the recorded check is complete in the plan', ScannerGuided.checkStepComplete(plan[contrastIndex], session.guided));
	let landed = [];
	let from = contrastIndex - 1;
	for (let i = 0; i < 3; i++) {
		const next = ScannerGuided.nextUnansweredCheckIndex(session, from);
		landed.push(plan[next].questionId);
		from = next;
	}
	check('the walkthrough skips the recorded check as answered', !landed.includes(CONTRAST), landed.join(', '));
	const before = (() => { const s = freshSession(); goTo(s, FROM); return ScannerGuided.nextUnansweredCheckIndex(s, contrastIndex - 1); })();
	check('before the record the same search stopped on it', before === contrastIndex);
}

// ---- 3. Undo puts the chosen check back as it was ----
{
	const session = freshSession();
	const fromIndex = goTo(session, FROM);
	ScannerGuided.applyAnswer(session.guided, CONTRAST, { answer: 'yes' });
	ScannerGuided.applyAnswer(session.guided, CONTRAST, { reportText: 'Error text measured 7:1 on the sample.' });
	const before = JSON.stringify(session.guided.answers[CONTRAST]);
	ScannerGuided.recordForCheck(session, CONTRAST, { answer: 'no', reportText: 'Changed on reflection.', pages: [PAGE] }, { fromQuestionId: FROM });
	const undone = ScannerGuided.undoLastAction(session);
	check('undo reports the record it undid', undone.ok === true && undone.kind === 'record' && undone.questionId === CONTRAST);
	check('undo restores the earlier answer and wording exactly', JSON.stringify(session.guided.answers[CONTRAST]) === before);
	check('undo leaves the walkthrough on the current check', session.guided.planIndex === fromIndex);
	check('undo is one level', session.guided.lastAction === null);

	const empty = freshSession();
	goTo(empty, FROM);
	ScannerGuided.recordForCheck(empty, COLOUR, { answer: 'yes' }, { fromQuestionId: FROM });
	ScannerGuided.undoLastAction(empty);
	check('undo of a first record leaves the check unanswered', !(COLOUR in empty.guided.answers));
}

// ---- 3c. Moving wording from the current check ----
{
	const MOVED = 'Error messages rely on red text alone.';
	const session = freshSession();
	goTo(session, FROM);
	ScannerGuided.applyAnswer(session.guided, FROM, { answer: 'yes' });
	ScannerGuided.applyAnswer(session.guided, FROM, { reportText: MOVED });
	const sourceBefore = JSON.stringify(session.guided.answers[FROM]);
	const saved = ScannerGuided.recordForCheck(session, COLOUR, { answer: 'no', reportText: MOVED, pages: [PAGE] },
		{ fromQuestionId: FROM, clearFromWording: true });
	const source = session.guided.answers[FROM];
	const entry = ScannerGuided.questionById(FROM);
	check('a move saves the wording at the chosen check', saved.ok === true && session.guided.answers[COLOUR].reportText === MOVED);
	check('a move hands the current check back to its template wording',
		source.answer === 'yes' && !ScannerGuided.wordingIsTyped(source)
		&& source.reportText === ReportProse.generatedText(FROM, 'yes', entry.config.failOn, '')
		&& (source.reportTextProvenance || {}).source === 'generated', JSON.stringify(source));
	ScannerGuided.undoLastAction(session);
	check('undo of a move puts the wording back on the current check exactly', JSON.stringify(session.guided.answers[FROM]) === sourceBefore);
	check('undo of a move takes the record off the chosen check', !(COLOUR in session.guided.answers));

	const copied = freshSession();
	goTo(copied, FROM);
	ScannerGuided.applyAnswer(copied.guided, FROM, { answer: 'yes' });
	ScannerGuided.applyAnswer(copied.guided, FROM, { reportText: MOVED });
	ScannerGuided.recordForCheck(copied, COLOUR, { answer: 'no', reportText: MOVED, pages: [PAGE] }, { fromQuestionId: FROM });
	check('without the move option the current check keeps its wording', copied.guided.answers[FROM].reportText === MOVED);
}

// ---- 3a. Short check names ----
{
	const missing = ScannerGuided.recordTargets(FROM).all.concat(FROM)
		.filter(id => !String(ScannerGuided.questionById(id).config.shortName || '').trim());
	check('every check in the bank carries a short name', missing.length === 0, missing.join(', '));
	const names = ScannerGuided.recordTargets(FROM).all.concat(FROM).map(id => ScannerGuided.shortCheckName(id));
	check('no two checks share a short name', new Set(names).size === names.length);
	check('a short name is shorter than its question', ScannerGuided.recordTargets(FROM).all
		.every(id => ScannerGuided.shortCheckName(id).length < ScannerGuided.questionById(id).config.text.length));
	check('the short name reads the same from an id, an entry or a config',
		ScannerGuided.shortCheckName(CONTRAST) === ScannerGuided.questionById(CONTRAST).config.shortName
		&& ScannerGuided.shortCheckName(ScannerGuided.questionById(CONTRAST)) === ScannerGuided.questionById(CONTRAST).config.shortName
		&& ScannerGuided.shortCheckName(ScannerGuided.questionById(CONTRAST).config) === ScannerGuided.questionById(CONTRAST).config.shortName);
	check('a check without one takes the question up to its first clause',
		ScannerGuided.shortCheckName({ text: 'Is the page free of unexplained jargon?' }) === 'Is the page free of unexplained jargon'
		&& ScannerGuided.shortCheckName({ text: 'Do forms keep values, after an error, when sent back?' }) === 'Do forms keep values');
	check('a long question without one is shortened at a word',
		ScannerGuided.shortCheckName({ text: 'Does every single page in the sample carry a visible print stylesheet that works' }) === 'Does every single page in the sample carry…');
	check('an unknown id names itself', ScannerGuided.shortCheckName('qx-not-here') === 'qx-not-here');
}

// ---- 3b. A failing answer asks the target's follow-up ----
{
	const LINKS = 'q-p1-links-meaningful';
	const UNDERLINED = 'q-p1-links-underlined';
	check('a failing answer reveals the follow-up', (ScannerGuided.recordFollowUp(LINKS, 'no') || {}).id === UNDERLINED);
	check('a passing answer asks no follow-up', ScannerGuided.recordFollowUp(LINKS, 'yes') === null);
	check('a check without a follow-up asks none', ScannerGuided.recordFollowUp(CONTRAST, 'no') === null);

	const session = freshSession();
	goTo(session, FROM);
	const refused = ScannerGuided.recordForCheck(session, LINKS, { answer: 'no' }, { fromQuestionId: FROM });
	check('a failing record without the follow-up is refused and writes nothing',
		refused.ok === false && refused.error === ScannerContent.text('guided.record.followUpNeeded', { check: 'Link purpose' })
		&& !(LINKS in session.guided.answers));
	const saved = ScannerGuided.recordForCheck(session, LINKS, { answer: 'no', followUpAnswer: 'yes' }, { fromQuestionId: FROM });
	check('a failing record with the follow-up saves both', saved.ok === true
		&& session.guided.answers[LINKS].answer === 'no' && session.guided.answers[UNDERLINED].answer === 'yes');
	const plan = ScannerGuided.buildGuidedPlan(session);
	const linksIndex = plan.findIndex(step => step.kind === 'check' && step.questionId === LINKS);
	check('the target is complete, so the walkthrough does not stop there',
		ScannerGuided.checkStepComplete(plan[linksIndex], session.guided)
		&& ScannerGuided.nextUnansweredCheckIndex(session, linksIndex - 1) !== linksIndex);
	ScannerGuided.undoLastAction(session);
	check('undo removes the check and its follow-up', !(LINKS in session.guided.answers) && !(UNDERLINED in session.guided.answers));

	// A follow-up answered before keeps its answer, and the record needs no other.
	const held = freshSession();
	goTo(held, FROM);
	ScannerGuided.applyAnswer(held.guided, UNDERLINED, { answer: 'no' });
	const kept = ScannerGuided.recordForCheck(held, LINKS, { answer: 'no' }, { fromQuestionId: FROM });
	check('a follow-up already answered satisfies the record', kept.ok === true && held.guided.answers[UNDERLINED].answer === 'no');
	ScannerGuided.recordForCheck(held, LINKS, { answer: 'no', followUpAnswer: 'yes' }, { fromQuestionId: FROM });
	ScannerGuided.undoLastAction(held);
	check('undo puts the earlier follow-up answer back', held.guided.answers[UNDERLINED].answer === 'no');
	check('a follow-up answer that is not Yes, No or N/A is refused',
		ScannerGuided.recordForCheck(freshSession(), LINKS, { answer: 'no', followUpAnswer: 'untested' }, { fromQuestionId: FROM }).ok === false);
}

// ---- 4. What a record refuses, and how its fields behave ----
{
	const session = freshSession();
	goTo(session, FROM);
	const noAnswer = ScannerGuided.recordForCheck(session, CONTRAST, { reportText: 'Words only.' }, { fromQuestionId: FROM });
	check('a record needs an answer, and says which check needs it',
		noAnswer.ok === false && noAnswer.error === ScannerContent.text('guided.record.answerNeeded', { check: ScannerGuided.shortCheckName(CONTRAST) })
		&& !(CONTRAST in session.guided.answers));
	check('a record cannot carry Could not test, whose reason belongs at the check',
		ScannerGuided.recordForCheck(session, CONTRAST, { answer: 'untested' }, { fromQuestionId: FROM }).ok === false);
	check('a check cannot be its own target',
		ScannerGuided.recordForCheck(session, FROM, { answer: 'no' }, { fromQuestionId: FROM }).error === ScannerContent.text('guided.record.sameCheck'));
	check('an id outside the question set is refused',
		ScannerGuided.recordForCheck(session, 'q-no-such-check', { answer: 'no' }, {}).error === ScannerContent.text('guided.record.unknown'));
	check('nothing refused is undoable', session.guided.lastAction === null);

	ScannerGuided.recordForCheck(session, CONTRAST, { answer: 'yes', reportText: '', pages: [PAGE] }, { fromQuestionId: FROM });
	const passing = session.guided.answers[CONTRAST];
	check('a passing record keeps no affected pages', passing.pages.length === 0);
	check('a record with no wording keeps the template wording for its answer',
		!!String(passing.reportText || '').trim() && passing.reportTextProvenance.source === 'generated');

	session.guided.answers[CONTRAST].image = SHOT;
	ScannerGuided.recordForCheck(session, CONTRAST, { answer: 'no' }, { fromQuestionId: FROM });
	check('a record with no new screenshot keeps the check\'s own', session.guided.answers[CONTRAST].image === SHOT);

	ScannerGuided.recordForCheck(session, 'q-p2-error-location', { answer: 'na' }, { fromQuestionId: FROM });
	check('an N/A record carries the tester\'s disposition',
		session.guided.answers['q-p2-error-location'].detectionDisposition
		&& session.guided.answers['q-p2-error-location'].detectionDisposition.basis === 'tester-selected');

	const provenance = { source: 'ai', ai: { feature: 'example-feature', model: 'example-model', service: 'example.test' } };
	ScannerGuided.recordForCheck(session, COLOUR, { answer: 'no', reportText: 'Required fields are marked in red only.', reportTextProvenance: provenance }, { fromQuestionId: FROM });
	check('a surface may record wording with its own provenance', session.guided.answers[COLOUR].reportTextProvenance.source === 'ai');
}

// ---- 5. The Workbench receives it through checklistAnswers ----
{
	const built = ScannerExport.buildScannerExport({
		scannerVersion: '0.1.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		samplePlan: recorded.samplePlan, pages: {}, findings: [], guided: recorded.guided,
	}, { exportedAt: '2026-10-27T10:00:00.000Z' });
	const exported = built.checklistAnswers.find(item => item.question === CONTRAST);
	check('the export carries the record as an ordinary checklist answer', !!exported && exported.answer === 'no'
		&& exported.reportText === 'The error text on the contact form is mid red on white, about 3.2:1.'
		&& Array.isArray(exported.pages) && exported.pages.length === 1, JSON.stringify(exported));
	const plain = ScannerExport.buildScannerExport({
		scannerVersion: '0.1.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		samplePlan: recorded.samplePlan, pages: {}, findings: [], guided: (() => {
			const g = ScannerGuided.defaultGuided();
			ScannerGuided.applyAnswer(g, CONTRAST, { answer: 'no', pages: [PAGE], image: SHOT });
			ScannerGuided.applyAnswer(g, CONTRAST, { reportText: 'The error text on the contact form is mid red on white, about 3.2:1.' });
			return g;
		})(),
	}, { exportedAt: '2026-10-27T10:00:00.000Z' });
	const plainEntry = plain.checklistAnswers.find(item => item.question === CONTRAST);
	check('the record exports with the same keys as an answer given at the check itself',
		JSON.stringify(Object.keys(exported).sort()) === JSON.stringify(Object.keys(plainEntry).sort()));
	check('the export validates', ScannerExport.validateScannerExport(built).ok !== false);
	const viewedGuided = ScannerGuided.defaultGuided();
	ScannerGuided.applyAnswer(viewedGuided, CONTRAST, { answer: 'no', pages: [PAGE], image: SHOT, imageView: ScannerContent.text('pageView.bar.greyscale') });
	const viewedExport = ScannerExport.buildScannerExport({
		scannerVersion: '0.1.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		samplePlan: recorded.samplePlan, pages: {}, findings: [], guided: viewedGuided,
	}, { exportedAt: '2026-10-27T10:00:00.000Z' });
	const viewedEntry = viewedExport.checklistAnswers.find(item => item.question === CONTRAST);
	check('an answer whose image was taken under a page view exports that record beside the image, and a plain one does not',
		viewedEntry.imageView === ScannerContent.text('pageView.bar.greyscale') && !('imageView' in plainEntry));
	ScannerGuided.applyAnswer(viewedGuided, CONTRAST, { image: '' });
	check('removing the image removes the record with it', !('imageView' in viewedGuided.answers[CONTRAST]));
	check('the export carries no record-only field', !JSON.stringify(built).includes('fromQuestionId') && !JSON.stringify(built).includes('lastAction'));

	const WorkbenchEvidence = require(path.join(REPO, 'app', 'workbench-evidence.js'));
	const AuditQuestionBank = require(path.join(REPO, 'app', 'question-bank.js'));
	const draft = { projectDetails: {}, samplePages: [], findings: [], checklist: {} };
	let minted = 0;
	const merged = WorkbenchEvidence.mergeScannerImportIntoDraft(draft, built, {
		format: 'accessibility-audit-scanner-export',
		maxVersion: 2,
		bank: {
			checklistConfig: AuditQuestionBank.checklistConfig,
			elementTypes: AuditQuestionBank.elementTypes,
			criterionElements: AuditQuestionBank.criterionElements,
			authoringCapabilities: AuditQuestionBank.authoringCapabilities,
		},
		newId: () => `stub-${++minted}`,
		now: () => 5000,
		reportProse: require(path.join(REPO, 'app', 'report-prose.js')),
	});
	const imported = draft.checklist[CONTRAST] || {};
	check('the Workbench imports the export', merged.ok === true, JSON.stringify(merged.errors || merged.error || ''));
	check('the Workbench records the answer on the chosen check', imported.answer === 'no', JSON.stringify(imported));
	check('the Workbench takes the report wording', imported.reportText === 'The error text on the contact form is mid red on white, about 3.2:1.');
	check('the Workbench tags the affected page', Array.isArray(imported.pages) && imported.pages.length === 1, JSON.stringify(imported.pages));
	check('the Workbench takes the evidence', imported.image === SHOT || (Array.isArray(imported.images) && imported.images.includes(SHOT)), Object.keys(imported).join(', '));
	check('the Workbench leaves the check the record was made from as answered there', (draft.checklist[FROM] || {}).answer === 'no');
}

// ---- 6. The worker's capture for a record is held, not attached ----
(async () => {
	const vm = require('vm');
	const { functionSource } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));
	const source = ['guidedPictureInTurn', 'guidedCaptureEvidence'].map(name => functionSource(name, 'scanner-worker')).join('\n');
	const session = freshSession();
	goTo(session, FROM);
	let writes = 0;
	const context = vm.createContext({
		ScannerGuided,
		getSession: async () => JSON.parse(JSON.stringify(session)),
		setSession: async () => { writes += 1; },
		activePageTab: async () => ({ id: 1, windowId: 1, url: PAGE }),
		tabUrlIsWorkable: async () => true,
		clearScannerOverlays: async () => {},
		takePageTurn: action => action(),
		throttledCapture: async () => 'data:image/png;base64,RAW',
		pageViewRecordOn: async () => ScannerContent.text('pageView.bar.greyscale'),
		compressViewportCapture: async () => SHOT,
	});
	vm.runInContext(source, context, { filename: 'service-worker.js (guidedCaptureEvidence)' });
	const held = await context.guidedCaptureEvidence({ detached: true });
	check('a detached capture returns the screenshot', held.ok === true && held.image === SHOT);
	check('a detached capture writes nothing to the session', writes === 0);
	check('a detached capture returns the page view it was taken under', held.imageView === ScannerContent.text('pageView.bar.greyscale'));
	const attached = await context.guidedCaptureEvidence({});
	check('an ordinary capture still attaches to the current check', attached.ok === true && writes === 1);
	finish();
})();

function finish() {
	console.log(failures ? `\nFAILED (${failures})` : '\nAll record-for-another-check rules passed');
	process.exit(failures ? 1 : 0);
}
