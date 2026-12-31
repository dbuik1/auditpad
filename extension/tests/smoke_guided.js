/* Smoke test for the guided audit logic (shared/guided.js) and its export
   contract (checklistAnswers in the versioned envelope).
   Run: node extension/tests/smoke_guided.js */
'use strict';

const path = require('path');

const bank = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

// ---- Stage derivation ----

const stages = ScannerGuided.guidedStageList();
const stageIds = stages.map(s => s.id);
check('setup and report stages are excluded (Workbench-only)', !stageIds.includes('setup') && !stageIds.includes('report'));
check('every other Workbench guided stage is present in order',
	JSON.stringify(stageIds) === JSON.stringify(bank.guidedStages.map(s => s.id).filter(id => !['setup', 'report'].includes(id))));

const pageScan = stages.find(s => s.kind === 'page-scan');
check('the page-scan stage derives the visual scan clusters', !!pageScan && pageScan.scanId === 'visual' && pageScan.clusters.length === bank.scanConfigs.visual.clusters.length);
check('the page-scan stage keeps the element logger flag', !!pageScan && pageScan.elementLogger === true);

const keyboard = stages.find(s => s.id === 'keyboard');
check('scan stages carry their gating metadata', !!keyboard && keyboard.kind === 'scan' && keyboard.scanId === 'keyboard' && Array.isArray(keyboard.defaultActive));

const at = stages.find(s => s.id === 'at');
check('the assistive tech stage includes the screen-reader revisit cluster', !!at && at.clusters.some(c => c.revisit && c.questionIds.length === 4));
// Error contrast is checked once, at its own Forms check, so the AT revisit
// launches no eyedropper.
check('the revisit cluster leaves error contrast out', !!at && at.clusters.some(c => c.revisit && !c.questionIds.includes('q-p2-error-contrast')));
check('error contrast is still asked in the Forms stage', ScannerGuided.guidedStageList().some(stage => stage.id !== 'at'
	&& stage.clusters.some(c => !c.revisit && c.questionIds.includes('q-p2-error-contrast'))));
check('the revisit cluster label names no tool', !!at && at.clusters.some(c => c.revisit && !!c.label && !/\b(?:NVDA|JAWS|VoiceOver|TalkBack|Narrator)\b/.test(c.label)));

const mobile = stages.find(s => s.id === 'mobile');
check('question stages collapse to a single always-on cluster', !!mobile && mobile.clusters.length === 1 && mobile.clusters[0].always && mobile.clusters[0].questionIds.length === 7);

const allStageQuestionIds = stages.flatMap(s => s.clusters.flatMap(c => c.questionIds));
check('every derived question id resolves in the question bank', allStageQuestionIds.every(id => ScannerGuided.questionById(id)));

// ---- Gating (visibleClusters) ----

const guided = ScannerGuided.defaultGuided();
// Detector suggestions never silently remove element-tied checks. An explicit
// auditor gate choice remains authoritative.
const defaultVisibleNoSession = ScannerGuided.visibleClusters(keyboard, guided).map(c => c.id);
check('with no session, an always cluster stays visible and an untied stage default still applies',
	defaultVisibleNoSession.includes('navigation'));
check('with no session, an element-tied gateable cluster stays visible despite uncertain detection',
	defaultVisibleNoSession.includes('interactive'));

// visual's "images" cluster is element-tied (images/complex-images/icons);
// forms' "forms" cluster is element-tied (forms/search/…). Neither is in the
// bank's static defaultActive-driven decision any more once tied — both stay
// visible until the auditor explicitly excludes them.
const visual = stages.find(s => s.id === 'page-scan');
const noDetectionSession = { pages: {} };
check('images cluster (element-tied) stays on with zero detections',
	ScannerGuided.visibleClusters(visual, guided, noDetectionSession).map(c => c.id).includes('images'));
const withImagesSession = { pages: { p1: { url: 'https://example.org/', elementTypes: ['images'] } } };
const absentSession = {
	samplePlan: [{ id: 'sample-home', url: 'https://example.org/', name: 'Home' }],
	pages: { 'https://example.org/': { url: 'https://example.org/', elementTypes: [] } },
};
check('images cluster (element-tied) defaults on once images are detected somewhere in the session',
	ScannerGuided.visibleClusters(visual, guided, withImagesSession).map(c => c.id).includes('images'));
check('an untied cluster (links) keeps following the bank defaultActive list regardless of detections',
	ScannerGuided.visibleClusters(visual, guided, noDetectionSession).map(c => c.id).includes('links'));

// An explicit auditor choice always wins, with or without a session/detections.
guided.scanElements.keyboard = ['interactive'];
check('an explicit scanElements choice overrides the auto-suggested default even with no detections',
	ScannerGuided.visibleClusters(keyboard, guided, noDetectionSession).map(c => c.id).includes('interactive'));
guided.scanElements.keyboard = [];
const gatedVisible = ScannerGuided.visibleClusters(keyboard, guided).map(c => c.id);
check('turning a gateable cluster off hides it while always clusters stay', gatedVisible.includes('navigation') && !gatedVisible.includes('interactive'));
delete guided.scanElements.keyboard;

// ---- suggestedScanElements ----

const suggestedNone = ScannerGuided.suggestedScanElements(noDetectionSession);
check('suggestedScanElements returns no active clusters for a session with no detections', (suggestedNone.visual || []).length === 0);
const suggestedWithForms = ScannerGuided.suggestedScanElements({ pages: { p1: { url: 'https://example.org/contact', elementTypes: ['forms'] } } });
check('suggestedScanElements includes the forms cluster once forms are detected', (suggestedWithForms.forms || []).includes('forms'));
check('suggestedScanElements is undefined-session safe', Array.isArray(ScannerGuided.suggestedScanElements(undefined).visual));

// ---- checkContext / naSuggestion / authoringPrompt ----

const ctxImages = ScannerGuided.checkContext('q-p1-alttext-exists', withImagesSession);
check('checkContext reports tied element labels for an image-tied question', ctxImages.tied === true && ctxImages.elementLabels.includes('Images'));
check('checkContext reports the detecting page', ctxImages.detectedOn.length === 1 && ctxImages.detectedOn[0].url === 'https://example.org/');
const ctxImagesNone = ScannerGuided.checkContext('q-p1-alttext-exists', noDetectionSession);
check('checkContext reports no detections when nothing was found', ctxImagesNone.tied === true && ctxImagesNone.detectedOn.length === 0);
const ctxUntied = ScannerGuided.checkContext('q-p1-page-title', noDetectionSession);
check('checkContext reports tied:false for a non-element-tied question', ctxUntied.tied === false && ctxUntied.elementLabels.length === 0);
check('detector assessment is uncertain before the sample is fully scanned',
	ScannerGuided.detectorAssessment('q-p1-alttext-exists', noDetectionSession).state === ScannerGuided.DETECTOR_STATES.UNCERTAIN);
check('detector assessment is present when a tied element was found',
	ScannerGuided.detectorAssessment('q-p1-alttext-exists', withImagesSession).state === ScannerGuided.DETECTOR_STATES.PRESENT);
check('detector assessment is absent only after a fully scanned sample',
	ScannerGuided.detectorAssessment('q-p1-alttext-exists', absentSession).state === ScannerGuided.DETECTOR_STATES.ABSENT);

check('naSuggestion is null for a non-tied question', ScannerGuided.naSuggestion('q-p1-page-title', noDetectionSession, false) === null);
check('naSuggestion is null once the element was detected', ScannerGuided.naSuggestion('q-p1-alttext-exists', withImagesSession, false) === null);
check('naSuggestion is null on a content-authoring platform', ScannerGuided.naSuggestion('q-p1-alttext-exists', absentSession, true) === null);
check('naSuggestion is null while detector absence remains uncertain', ScannerGuided.naSuggestion('q-p1-alttext-exists', noDetectionSession, false) === null);
const naSugg = ScannerGuided.naSuggestion('q-p1-alttext-exists', absentSession, false);
check('naSuggestion states the detector limit and asks the tester to check',
	!!naSugg && /images/.test(naSugg.reason) && /icon-only controls/.test(naSugg.reason)
	&& naSugg.reason === ScannerContent.text('guided.na.reason', { phrase: naSugg.phrase }));
check('naSuggestion exposes the bare element phrase for callers building their own sentence',
	!!naSugg && typeof naSugg.phrase === 'string' && /images/.test(naSugg.phrase) && !/Scanner/.test(naSugg.phrase));
const naSuggVideo = ScannerGuided.naSuggestion('q-p5-captions', absentSession, false);
check('naSuggestion offers tester-owned N/A report wording',
	!!naSuggVideo && /video/.test(naSuggVideo.phrase) && naSuggVideo.wording === ScannerContent.text('guided.na.note', { phrase: naSuggVideo.phrase }) && !('note' in naSuggVideo));

check('authoringPrompt is null when the audit is not flagged as content-authoring', ScannerGuided.authoringPrompt('q-p1-alttext-exists', noDetectionSession, false) === null);
check('authoringPrompt is null once the element was detected, even on a content-authoring platform', ScannerGuided.authoringPrompt('q-p1-alttext-exists', withImagesSession, true) === null);
check('authoringPrompt is null for a non-tied question', ScannerGuided.authoringPrompt('q-p1-page-title', noDetectionSession, true) === null);
const prompt = ScannerGuided.authoringPrompt('q-p1-alttext-exists', noDetectionSession, true);
check('authoringPrompt offers bounded guidance instead of a dismissal on a content-authoring platform', typeof prompt === 'string' && !!naSugg && prompt === ScannerContent.text('guided.authoring.absent', { phrase: naSugg.phrase }) && /images/.test(prompt));

// ---- Answers ----

const g = ScannerGuided.defaultGuided();
check('a valid answer is recorded', ScannerGuided.applyAnswer(g, 'q-p2-keyboard-access', { answer: 'yes' }).ok && g.answers['q-p2-keyboard-access'].answer === 'yes');
check('an unknown question id is refused', ScannerGuided.applyAnswer(g, 'q-not-real', { answer: 'yes' }).ok === false);
check('an invalid answer value is refused', ScannerGuided.applyAnswer(g, 'q-p2-keyboard-access', { answer: 'maybe' }).ok === false);
check('N/A is refused where the bank forbids it', ScannerGuided.applyAnswer(g, 'q-p1-links-meaningful', { answer: 'na' }).ok === false);
check('special entries (finding logger, textareas) are not answerable', ScannerGuided.applyAnswer(g, 'p1-automated-findings', { answer: 'yes' }).ok === false && ScannerGuided.applyAnswer(g, 's-summary-text', { answer: 'yes' }).ok === false);

const dispositionSession = { guided: ScannerGuided.defaultGuided(), ...absentSession };
const dispositionResult = ScannerGuided.answerQuestion(dispositionSession, 'q-p1-alttext-exists', 'na', { detectionBasis: 'detector-absence-confirmed' });
check('an N/A answer records the absent detector state and tester-confirmed disposition', dispositionResult.ok
	&& JSON.stringify(dispositionSession.guided.answers['q-p1-alttext-exists'].detectionDisposition) === JSON.stringify({
		state: 'absent', outcome: 'not-applicable', basis: 'detector-absence-confirmed',
	}));
ScannerGuided.applyAnswer(dispositionSession.guided, 'q-p1-alttext-exists', { answer: 'yes' });
check('changing an N/A answer removes its detection disposition',
	!('detectionDisposition' in dispositionSession.guided.answers['q-p1-alttext-exists']));

const legacyNa = ScannerGuided.normaliseGuided({ answers: { 'q-p1-alttext-exists': { answer: 'na' } } });
check('a legacy N/A remains compatible but declares detector uncertainty',
	legacyNa.answers['q-p1-alttext-exists'].detectionDisposition.state === 'uncertain'
	&& legacyNa.answers['q-p1-alttext-exists'].detectionDisposition.basis === 'legacy-unrecorded');
const undoDispositionSession = { guided: ScannerGuided.defaultGuided(), ...absentSession };
ScannerGuided.answerQuestion(undoDispositionSession, 'q-p1-alttext-exists', 'na', { detectionBasis: 'detector-absence-confirmed' });
ScannerGuided.answerQuestion(undoDispositionSession, 'q-p1-alttext-exists', 'yes');
ScannerGuided.undoLastAction(undoDispositionSession);
check('undo restores the prior N/A disposition exactly',
	undoDispositionSession.guided.answers['q-p1-alttext-exists'].detectionDisposition.state === 'absent'
	&& undoDispositionSession.guided.answers['q-p1-alttext-exists'].detectionDisposition.basis === 'detector-absence-confirmed');

// Page tags only survive on the failing answer.
ScannerGuided.applyAnswer(g, 'q-p1-color-only', { answer: 'yes', pages: ['https://example.org/home'], note: 'Colour used alone in the events calendar.' });
check('failing answers keep affected pages (failOn yes)', g.answers['q-p1-color-only'].pages.length === 1);
ScannerGuided.applyAnswer(g, 'q-p1-color-only', { answer: 'no' });
check('changing to a passing answer drops the page tags', g.answers['q-p1-color-only'].pages.length === 0);
check('the note survives an answer change', g.answers['q-p1-color-only'].note.includes('events calendar'));

// Clearing.
ScannerGuided.applyAnswer(g, 'q-p2-keyboard-access', { answer: '', note: '', image: '' });
check('clearing answer, note and image removes the entry', !g.answers['q-p2-keyboard-access']);

// Sub-question visibility follows the parent failOn rule.
const sub = ScannerGuided.questionById('q-p1-links-underlined');
check('sub-questions resolve with their parent id', !!sub && sub.parentId === 'q-p1-links-meaningful');
check('sub-question hidden until the parent fails', ScannerGuided.subQuestionVisible('q-p1-links-meaningful', g) === false);
ScannerGuided.applyAnswer(g, 'q-p1-links-meaningful', { answer: 'no' });
check('sub-question surfaces when the parent is answered at failOn', ScannerGuided.subQuestionVisible('q-p1-links-meaningful', g) === true);

// ---- Progress ----

const progress = ScannerGuided.stageProgress(mobile, g);
check('stage progress counts visible questions', progress.total === 7 && progress.answered === 0);
ScannerGuided.applyAnswer(g, 'q-p3-ios-zoom', { answer: 'yes' });
check('stage progress counts recorded answers', ScannerGuided.stageProgress(mobile, g).answered === 1);

// ---- Export payload ----

ScannerGuided.applyAnswer(g, 'q-p1-color-only', { answer: 'yes', pages: ['https://example.org/home'] });
const answers = ScannerGuided.buildChecklistAnswers(g);
check('buildChecklistAnswers exports only answered entries with valid values', answers.length === 3 && answers.every(a => ['yes', 'no', 'na'].includes(a.answer)));
check('answers follow question-bank order', JSON.stringify(answers.map(a => a.question)) === JSON.stringify(['q-p1-color-only', 'q-p1-links-meaningful', 'q-p3-ios-zoom']));
check('notes and pages export only when present', answers.find(a => a.question === 'q-p1-color-only').pages.length === 1 && !('note' in answers.find(a => a.question === 'q-p3-ios-zoom')));

// (The export envelope, buildScannerExport, consumes buildChecklistAnswers
// directly and stamps contentAuthoring from session.guided; asserted further
// down.)

// ---- normaliseGuided / defaultGuided round-trip of the new fields ----

const freshDefault = ScannerGuided.defaultGuided();
check('defaultGuided seeds planIndex 0, contentAuthoring false, setupDeferred false',
	freshDefault.planIndex === 0 && freshDefault.contentAuthoring === false && freshDefault.setupDeferred === false);
check('defaultGuided keeps stageIndex for backwards compatibility', freshDefault.stageIndex === 0);

const roundTrip = ScannerGuided.normaliseGuided({ answers: {}, scanElements: {}, stageIndex: 3, planIndex: 7, contentAuthoring: true, peopleContent: [], setupDeferred: true });
check('normaliseGuided keeps an explicit planIndex/contentAuthoring/setupDeferred', roundTrip.planIndex === 7 && roundTrip.contentAuthoring === true && roundTrip.setupDeferred === true);
check('normaliseGuided keeps a legacy stageIndex untouched', roundTrip.stageIndex === 3);

const legacyGuided = ScannerGuided.normaliseGuided({ answers: {}, scanElements: {}, stageIndex: 2 });
check('normaliseGuided defaults planIndex/contentAuthoring/setupDeferred for older stored sessions with no such fields',
	legacyGuided.planIndex === 0 && legacyGuided.contentAuthoring === false && legacyGuided.setupDeferred === false);

const negativePlanIndex = ScannerGuided.normaliseGuided({ planIndex: -5 });
check('normaliseGuided clamps a negative planIndex to 0', negativePlanIndex.planIndex === 0);

// ---- buildGuidedPlan ----

const planG = ScannerGuided.defaultGuided();
const planSession = { guided: planG, pages: {}, samplePlan: [] };
const plan = ScannerGuided.buildGuidedPlan(planSession);
check('the plan starts with the three lead steps in order', plan[0].kind === 'setup' && plan[1].kind === 'sample' && plan[2].kind === 'scan-sample');
check('after the leads, every step is a check naming a live question id or a 3.6c stream step',
	plan.slice(3).every(step => (step.kind === 'check' && !!ScannerGuided.questionById(step.questionId))
		|| step.kind === 'stage-brief' || step.kind === 'stage-review'));
check('check steps carry stage/cluster labelling', plan[3].stageId === 'page-scan' && typeof plan[3].stageLabel === 'string' && typeof plan[3].clusterLabel === 'string');
const planQuestionIds = plan.filter(step => step.kind === 'check').map(step => step.questionId);
check('sub-questions never appear as their own plan step (bank has sub-questions but the plan excludes them)',
	!planQuestionIds.includes('q-p1-links-underlined'));
// Compare always-visible questions (never gated off) so this assertion holds
// regardless of what the no-detections session's auto-suggested gates hide.
check('plan steps follow guidedStageList/visibleClusters order (page-scan before keyboard before reflow)',
	orderedIn(planQuestionIds, 'q-p1-color-only', 'q-p2-keyboard-access', 'q-p3-resize-200'));

// Detector uncertainty never removes checks from the plan.
check('with no detections, an element-tied gateable cluster still contributes plan steps',
	planQuestionIds.includes('q-p1-alttext-exists'));
const planSessionWithImages = { guided: ScannerGuided.defaultGuided(), pages: { p1: { url: 'https://example.org/', elementTypes: ['images'] } }, samplePlan: [] };
const planWithImages = ScannerGuided.buildGuidedPlan(planSessionWithImages);
check('once images are detected, the images cluster contributes plan steps',
	planWithImages.some(step => step.questionId === 'q-p1-alttext-exists'));

// An explicit gate choice is honoured by the plan exactly as by visibleClusters.
const explicitGuided = ScannerGuided.defaultGuided();
explicitGuided.scanElements.visual = [];
const planExplicitOff = ScannerGuided.buildGuidedPlan({ guided: explicitGuided, pages: { p1: { url: 'https://example.org/', elementTypes: ['images'] } }, samplePlan: [] });
check('an explicit empty gate choice hides an element-tied cluster even with detections',
	!planExplicitOff.some(step => step.questionId === 'q-p1-alttext-exists'));

// ---- The opening view ----

// The panel opens on the walkthrough once the session has a sample, by the
// same test that drops the plan's sample step, and on Scanning before that.
check('no session at all opens on Scanning', ScannerGuided.openingPanelView(null) === 'scanning');
check('a session with no sample plan opens on Scanning', ScannerGuided.openingPanelView({ pages: {} }) === 'scanning');
check('an empty sample plan opens on Scanning', ScannerGuided.openingPanelView({ pages: {}, samplePlan: [] }) === 'scanning');
check('scanned pages without a sample still open on Scanning',
	ScannerGuided.openingPanelView({ pages: { p1: { url: 'https://example.org/' } }, samplePlan: [] }) === 'scanning');
const sampledSession = { guided: ScannerGuided.defaultGuided(), pages: {}, samplePlan: [{ id: 'sample-home', url: 'https://example.org/', name: 'Home' }] };
check('a sample of one page opens on the walkthrough', ScannerGuided.openingPanelView(sampledSession) === 'guided');
check('the opening view and the plan read one test of a sample',
	ScannerGuided.hasSample(sampledSession) && !ScannerGuided.buildGuidedPlan(sampledSession).some(step => step.kind === 'sample')
	&& !ScannerGuided.hasSample(planSession) && plan.some(step => step.kind === 'sample'));

// ---- Envelope integration ----

const session = {
	scannerVersion: '0.4.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	pages: {
		'https://example.org/home': { url: 'https://example.org/home', title: 'Home', scannedAt: '2026-07-15T09:00:00.000Z', elementTypes: ['forms'], violationCount: 0 },
	},
	findings: [],
	samplePlan: [
		{ workbenchId: 'wb-home', name: 'Home', url: 'https://example.org/home' },
		{ workbenchId: 'wb-contact', name: 'Contact', url: 'https://example.org/contact' },
	],
	guided: g,
};
ScannerGuided.applyAnswer(g, 'q-p2-error-identification', { answer: 'no', pages: ['https://example.org/contact'], note: 'Error messages appear but are not announced.' });

const envelope = ScannerExport.buildScannerExport(session, { exportedAt: '2026-07-15T10:00:00.000Z' });
check('an export carrying answers stamps envelope version 2', envelope.version === 2);
check('checklistAnswers ride the envelope', Array.isArray(envelope.checklistAnswers) && envelope.checklistAnswers.length === 4);

const colourAnswer = envelope.checklistAnswers.find(a => a.question === 'q-p1-color-only');
check('answer page URLs are mapped to exported sample-page ids', colourAnswer.pages.length === 1 && envelope.samplePages.some(p => p.id === colourAnswer.pages[0]));

const errorAnswer = envelope.checklistAnswers.find(a => a.question === 'q-p2-error-identification');
const contactPage = envelope.samplePages.find(p => p.url === 'https://example.org/contact');
check('answers on unscanned plan pages create sample-page entries with the plan workbenchId', !!contactPage && contactPage.workbenchId === 'wb-contact' && errorAnswer.pages[0] === contactPage.id);

check('the envelope passes shared validation', ScannerExport.validateScannerExport(envelope).length === 0);

ScannerGuided.answerQuestion(dispositionSession, 'q-p1-alttext-exists', 'na', { detectionBasis: 'detector-absence-confirmed' });
const dispositionEnvelope = ScannerExport.buildScannerExport(Object.assign({}, session, dispositionSession), { exportedAt: '2026-07-15T10:00:00.000Z' });
const dispositionAnswer = dispositionEnvelope.checklistAnswers.find(a => a.question === 'q-p1-alttext-exists');
check('the N/A detector disposition persists in the export', dispositionAnswer
	&& dispositionAnswer.detectionDisposition.state === 'absent'
	&& dispositionAnswer.detectionDisposition.basis === 'detector-absence-confirmed');
check('the disposition-aware export validates', ScannerExport.validateScannerExport(dispositionEnvelope).length === 0);
const invalidDispositionEnvelope = JSON.parse(JSON.stringify(dispositionEnvelope));
invalidDispositionEnvelope.checklistAnswers[0].detectionDisposition.state = 'certain';
check('validation rejects an invalid detector disposition',
	ScannerExport.validateScannerExport(invalidDispositionEnvelope).length > 0);

const plainSession = Object.assign({}, session, { guided: ScannerGuided.defaultGuided() });
const plainEnvelope = ScannerExport.buildScannerExport(plainSession, { exportedAt: '2026-07-15T10:00:00.000Z' });
check('an export with no answers still stamps version 1 for older Workbench copies', plainEnvelope.version === 1 && plainEnvelope.checklistAnswers.length === 0);

const badVersion = Object.assign({}, envelope, { version: 1 });
check('validation flags answer-carrying exports below version 2', ScannerExport.validateScannerExport(badVersion).length > 0);

// ---- Authoring capabilities (content-authoring platforms) ----

{
	const ag = ScannerGuided.defaultGuided();
	ScannerGuided.setContentAuthoring(ag, true);
	const authoringPlan = ScannerGuided.buildGuidedPlan({ guided: ag });
	check('the log replaces the authoring step without shifting the current check on edit',
		authoringPlan[0].kind === 'setup' && authoringPlan[1].kind === 'sample');
	const content = { id: 'log-1', pageId: 'https://example.test/upload', who: 'staff', kinds: ['pictures', 'media'], pictureText: 'no' };
	const declaration = ScannerGuided.defaultGuided();
	check('fresh and legacy false declarations are unsure, and legacy true is Yes',
		ScannerGuided.peopleCanAddAnswer(declaration) === 'unsure'
		&& ScannerGuided.peopleCanAddAnswer({ contentAuthoring: false }) === 'unsure'
		&& ScannerGuided.peopleCanAddAnswer({ contentAuthoring: true }) === 'yes');
	ScannerGuided.setPeopleCanAddAnswer(declaration, 'yes');
	check('Yes still sets the authoring flag', declaration.contentAuthoring && ScannerGuided.peopleCanAddAnswer(declaration) === 'yes');
	ScannerGuided.setPeopleCanAddAnswer(declaration, 'unsure');
	check('returning to unsure clears the authoring flag and leaves the optional answer absent',
		declaration.contentAuthoring === false && !Object.hasOwn(declaration, 'peopleCanAdd'));
	ScannerGuided.setPeopleCanAddAnswer(declaration, 'no');
	const reopened = ScannerGuided.normaliseGuided(JSON.parse(JSON.stringify(declaration)));
	check('No survives reopening without turning on content authoring',
		ScannerGuided.peopleCanAddAnswer(reopened) === 'no' && reopened.contentAuthoring === false);
	const noExport = ScannerExport.buildScannerExport({ ...absentSession, guided: reopened });
	check('an explicit No is sent as No, and Not sure yet sends nothing',
		noExport.contentAuthoring === false && ScannerExport.validateScannerExport(noExport).length === 0
			&& !Object.hasOwn(ScannerExport.buildScannerExport({ ...absentSession, guided: ScannerGuided.defaultGuided() }), 'contentAuthoring'));
	const logged = ScannerGuided.setPeopleContent(reopened, [content]);
	check('a logged entry establishes Yes even after No was selected',
		ScannerGuided.peopleCanAddAnswer(logged) === 'yes' && logged.contentAuthoring);
	const source = { ...absentSession, guided: logged, samplePlan: [{ name: 'Upload', url: content.pageId, workbenchId: 'home' }] };
	check('pictures and media cover the related checks without recording results',
		['q-p1-alttext-exists', 'q-p5-captions', 'q-p5-transcript'].every(id => ScannerGuided.authoringPrompt(id, source, true))
		&& !ScannerGuided.authoringPrompt('q-p1-links-meaningful', source, true) && !Object.keys(logged.answers).length);
	const output = ScannerExport.buildScannerExport(source);
	check('an unscanned page and its picture answer travel together', output.peopleContent[0].pictureText === 'no'
		&& output.samplePages.some(page => page.id === output.peopleContent[0].pageId && page.workbenchId === 'home')
		&& !ScannerExport.validateScannerExport(output).length);
	ScannerGuided.setPeopleContent(logged, [{ ...content, kinds: ['links'], pictureText: '' }]);
	check('editing replaces the old capabilities', logged.authoringCapabilities.links && !logged.authoringCapabilities.images && !logged.authoringCapabilities.video);
	ScannerGuided.setPeopleContent(logged, []);
	check('removing the last entry restores the earlier declaration',
		!logged.contentAuthoring && !Object.keys(logged.authoringCapabilities).length && ScannerGuided.peopleCanAddAnswer(logged) === 'no');
	check('no authoring step on ordinary audits',
		!ScannerGuided.buildGuidedPlan({ guided: ScannerGuided.defaultGuided() }).some(s => s.kind === 'authoring'));

	// The auditor answered one mapped question first; ticking must not touch it.
	ScannerGuided.applyAnswer(ag, 'q-p1-alttext-exists', { answer: 'yes', note: 'Alt text checked by hand.' });
	const images = ScannerGuided.authoringCapabilityById('images');
	check('capabilities resolve from the bank', !!images && images.questions.length === 2);
	check('an unticked capability records not editable without a conformance outcome',
		!ag.authoringCapabilities.images && !ag.answers['q-p1-alttext-infographic']);
	const pictures = { ...content, kinds: ['pictures'] };
	const media = { ...content, id: 'log-2', kinds: ['media'], pictureText: '' };
	ScannerGuided.setPeopleContent(ag, [pictures]);
	check('logging pictures records a capability without answering a mapped check',
		ag.authoringCapabilities.images === true && !ag.answers['q-p1-alttext-infographic']);
	check('an existing auditor answer is never touched by a capability tick',
		ag.answers['q-p1-alttext-exists'].answer === 'yes' && ag.answers['q-p1-alttext-exists'].note === 'Alt text checked by hand.');

	// Overlapping capabilities: video and audio both map q-p5-transcript.
	ScannerGuided.setPeopleContent(ag, [pictures, media]);
	check('overlapping capabilities do not answer their shared check', !ag.answers['q-p5-transcript']);
	ScannerGuided.setPeopleContent(ag, [media]);
	check('removing a different entry keeps both media capabilities', ag.authoringCapabilities.audio === true && ag.authoringCapabilities.video === true);
	ScannerGuided.setPeopleContent(ag, []);
	check('removing the last media entry still does not create an answer', !ag.answers['q-p5-transcript']);

	// Untestable and confirmed failure are explicit, independent outcomes.
	ScannerGuided.setPeopleContent(ag, [{ ...content, kinds: ['documents'], pictureText: '' }]);
	check('capability metadata alone does not create a document result', !ag.answers['q-p5-pdf-accessible']);
	ScannerGuided.applyAnswer(ag, 'q-p5-pdf-accessible', {
		answer: 'na',
		note: 'The document upload could not be tested because no test account was available.',
	});
	check('an untestable check is recorded as N/A with its reason',
		ag.answers['q-p5-pdf-accessible'].answer === 'na' && /no test account/.test(ag.answers['q-p5-pdf-accessible'].note));
	ScannerGuided.applyAnswer(ag, 'q-p1-alttext-infographic', {
		answer: 'no',
		note: 'A generated chart was missing a full text alternative.',
	});
	check('a confirmed failure exists only after the tester records it',
		ag.answers['q-p1-alttext-infographic'].answer === 'no');
	const authoredExport = ScannerGuided.buildChecklistAnswers(ag);
	const pdfItem = authoredExport.find(a => a.question === 'q-p5-pdf-accessible');
	const imageItem = authoredExport.find(a => a.question === 'q-p1-alttext-infographic');
	check('explicit N/A and failure results export normally',
		!!pdfItem && pdfItem.answer === 'na' && !!imageItem && imageItem.answer === 'no');
	check('capability metadata is not attached to checklist results',
		authoredExport.every(item => !('authoring' in item)));

	// Declaring the platform non-authoring clears capability metadata only.
	ScannerGuided.setPeopleContent(ag, []);
	ScannerGuided.setContentAuthoring(ag, false);
	check('turning content-authoring off clears capability state',
		Object.keys(ag.authoringCapabilities).length === 0);
	check('turning content-authoring off keeps explicit N/A and failure results',
		ag.answers['q-p5-pdf-accessible'].answer === 'na' && ag.answers['q-p1-alttext-infographic'].answer === 'no');

	// Version 1 sessions may contain failures generated solely by capability
	// ticks. Remove only exact, untouched generated answers during migration.
	const documents = ScannerGuided.authoringCapabilityById('documents');
	const documentPhrase = documents.questions[0].phrase.replace('{authors}', 'editors');
	const imagePhrase = images.questions[0].phrase.replace('{authors}', 'editors');
	const infographicPhrase = images.questions[1].phrase.replace('{authors}', 'editors');
	const legacy = {
		authoringCapabilityModelVersion: 1,
		contentAuthoring: true,
		authoringRoles: { author: 'editors', audience: 'readers' },
		authoringCapabilities: { documents: true, images: true },
		authoringApplied: {
			documents: ['q-p5-pdf-accessible'],
			images: ['q-p1-alttext-exists', 'q-p1-alttext-infographic'],
		},
		answers: {
			'q-p5-pdf-accessible': {
				answer: 'no', note: documentPhrase, pages: [], image: '',
				reportText: documentPhrase, reportTextProvenance: { source: 'generated' },
			},
			'q-p1-alttext-exists': {
				answer: 'no', note: imagePhrase, pages: ['https://example.test/page'], image: '',
			},
			'q-p1-alttext-infographic': {
				answer: 'no', note: `${infographicPhrase} Confirmed during testing.`, pages: [], image: '',
			},
		},
	};
	const migrated = ScannerGuided.normaliseGuided(legacy);
	check('legacy capability answers migrate to model version 2', migrated.authoringCapabilityModelVersion === 2);
	check('migration removes an exact untouched generated failure', !migrated.answers['q-p5-pdf-accessible']);
	check('migration keeps an answer with explicit affected-page evidence', !!migrated.answers['q-p1-alttext-exists']);
	check('migration keeps an auditor-edited failure note', !!migrated.answers['q-p1-alttext-infographic']);
	check('migration clears legacy authoring-applied bookkeeping', Object.keys(migrated.authoringApplied).length === 0);
}

{
	const rg = ScannerGuided.defaultGuided();
	ScannerGuided.setContentAuthoring(rg, true);
	rg.authoringRoles = { author: 'editors', audience: 'readers' };
	rg.authoringCapabilities.documents = true;
	ScannerGuided.applyAnswer(rg, 'q-p5-pdf-accessible', {
		answer: 'no',
		note: 'The uploaded document lacked a usable tag structure.',
	});
	check('normalising a session with old role terms keeps explicit evidence and outcome',
		rg.answers['q-p5-pdf-accessible'].answer === 'no'
		&& rg.answers['q-p5-pdf-accessible'].note === 'The uploaded document lacked a usable tag structure.');

	const roleSession = {
		scannerVersion: '0.4.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		pages: {}, findings: [], guided: rg,
	};
	const roleEnvelope = ScannerExport.buildScannerExport(roleSession, { exportedAt: '2026-07-16T09:00:00.000Z' });
	check('the Scanner omits legacy role terms from new envelopes', !('contentAuthoringRoles' in roleEnvelope));
	check('the envelope carries authoring capabilities separately', JSON.stringify(roleEnvelope.contentAuthoringCapabilities) === JSON.stringify(['documents']));
	check('a recognised authoring capability passes export validation', ScannerExport.validateScannerExport(roleEnvelope).length === 0);
	const unknownCapabilityEnvelope = Object.assign({}, roleEnvelope, { contentAuthoringCapabilities: ['unknown-capability'] });
	check('validation rejects an unknown authoring capability', ScannerExport.validateScannerExport(unknownCapabilityEnvelope).length > 0);

	const noAuthoringSession = Object.assign({}, roleSession, { guided: ScannerGuided.defaultGuided() });
	const noAuthoringEnvelope = ScannerExport.buildScannerExport(noAuthoringSession, { exportedAt: '2026-07-16T09:00:00.000Z' });
	check('contentAuthoringRoles is absent when contentAuthoring is false', !('contentAuthoringRoles' in noAuthoringEnvelope));
	check('contentAuthoringCapabilities is absent when contentAuthoring is false', !('contentAuthoringCapabilities' in noAuthoringEnvelope));
}

// ---- contentAuthoring on the real envelope (additive optional flag) ----

check('an export without the authoring flag omits contentAuthoring', !('contentAuthoring' in envelope));
const authoringSession = JSON.parse(JSON.stringify(session));
authoringSession.guided.contentAuthoring = true;
const authoringEnvelope = ScannerExport.buildScannerExport(authoringSession, { exportedAt: '2026-07-15T10:00:00.000Z' });
check('a content-authoring session carries contentAuthoring: true on the envelope', authoringEnvelope.contentAuthoring === true);
check('the flag does not bump the envelope version', authoringEnvelope.version === 2);
check('an authoring envelope still passes shared validation', ScannerExport.validateScannerExport(authoringEnvelope).length === 0);

if (failures) {
	console.error(`FAILED (${failures})`);
	process.exit(1);
}
console.log('All guided-audit logic checks passed.');
process.exit(0);
