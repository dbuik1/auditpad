/* Auditpad Workbench — the interactive tutorial.

   Six chapters walked on the real interface: each step outlines the control
   it names and the auditor operates it themselves. The walk is the shared
   engine's (tutorial-engine.js); the copy is the copy module's; what belongs
   here is the Workbench's own chapter definitions and the renderer that
   paints them.

   Practice never reaches audit data. The practice audit lives in memory only:
   a page that boots with a tutorial running is a practising page for its whole
   life (`practicePosition`, read once at boot), and the application switches
   every persistence path off at its source for it. Starting and leaving both
   reload the page, which is how the Workbench already swaps one audit for
   another; the only thing either writes is the tutorial's own position. The
   sample Scanner export merges into the practice audit in memory. The
   retest example compares two sample audits without opening either.

   Loads in the page (global `WorkbenchTutorial`) and in Node, where the
   chapter definitions are read without a document. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./tutorial-engine.js'), require('./workbench-copy.js'), require('./workbench-tutorial-sample.js'));
	} else {
		root.WorkbenchTutorial = factory(root.FettleTutorialEngine, root.WorkbenchCopy, root.WorkbenchTutorialSample);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TutorialEngine, WorkbenchCopy, TutorialSample) {
	'use strict';

	const COPY = WorkbenchCopy.tutorial;

	// The tutorial's own keys. The position dies when the tutorial ends; the
	// mark that it was seen or finished is all that outlives it.
	const STATE_KEY = 'a11yTutorialState';
	const INVITE_KEY = 'a11yTutorialInvite';
	const EXIT_KEY = 'a11yTutorialExit';
	// The place the tutorial was started from, held per tab for as long as
	// the tutorial runs, so leaving it lands there again.
	const RETURN_KEY = 'a11yTutorialReturn';
	// Held per tab while the tutorial has stepped aside for Report setup:
	// 'open' until the setup closes, then 'back' for the page the tutorial
	// carries on in.
	const SETUP_KEY = 'a11yTutorialSetup';
	// 'off' once the auditor turns off moving on by itself; absent otherwise.
	const MOVE_ON_KEY = 'a11yTutorialMoveOn';
	// The places a tutorial can return to other than the open audit.
	const RETURN_PLACES = Object.freeze(['audits']);
	// Keys an earlier build stored a practice audit under. Nothing writes them
	// now; starting, leaving and Clear all data remove any a browser still holds.
	const RETIRED_PRACTICE_KEYS = Object.freeze(['a11yTutorialAudit', 'a11yTutorialGuided', 'a11yTutorialAuditBackup']);

	/* The chapters. Each step names the control it outlines by its visible
	   label as well as by selector, so the outline is never the only signal,
	   and records which file emits that control — a target no source emits is
	   a step pointing at nothing. A step with an action carries the one
	   primary control the panel offers: the tutorial opens the section, the
	   auditor does the work. A step's `via` names the control that stands in
	   for its target while the target is out of sight — the More formats
	   summary for a format in its closed list — and a `via` of its own names
	   the next stand-in out: Final report's toggle while that section is
	   closed.

	   A step marked `optional` says so in its heading. `done` says how the
	   page can tell the step is finished, for the auditor who lets the
	   tutorial move on by itself: 'text' once a field in the target holds
	   text and focus has left it, 'section' once the section is open, 'more'
	   once there are more of `count`, 'choice' once a control matching
	   `choose` changes, 'press' once a control matching `press` is selected,
	   'expanded' once the target is open, 'dialog' once the dialog the target
	   opens has closed, and 'told' when the page reports it. A step to read
	   has none and waits for Next. */
	const TOOLS_MENU = Object.freeze({ selector: '#tools-btn', owner: 'index.html' });
	// Final report's own toggle stands in for the controls inside it while
	// the section is closed.
	const FINAL_REPORT = Object.freeze({ selector: '#fs-summary .legend-toggle', owner: 'script.js' });
	const FIRST_ANSWERS = Object.freeze({ selector: '#fs-phase2 .checklist-options', owner: 'script.js' });
	const MORE_FORMATS = Object.freeze({ selector: '.generate-report-panel .generate-report-more > summary', owner: 'script.js', via: FINAL_REPORT });
	// The panel's primary action is Generate Word report only where the page
	// can write Word files.
	const GENERATE_BUTTON = Object.freeze({ selector: '.generate-report-panel .generate-report-action.btn-primary', owner: 'script.js' });

	// Pages with accessibility errors on purpose, to audit for real. The
	// address is relative to the Workbench page, so it resolves whether the
	// page was opened from a file or from a server.
	const PRACTICE_SITE = 'practice/index.html';

	const CHAPTERS = [
		{
			id: 'setup',
			steps: [
				// Names no control: the card stands alone in the middle of the
				// page and is the page's one task.
				// Report setup keeps what is entered in it, so it runs on the
				// real page: the tutorial steps aside and carries on after it.
				{ id: 'welcome', target: null, welcome: true, reportSetup: true },
				// A step whose heading already says what to do keeps its
				// instruction in a closed disclosure.
				{ id: 'project-title', target: { selector: '#project-title', owner: 'script.js' }, reveal: true, tucked: true, done: { by: 'text' } },
				{ id: 'project-url', target: { selector: '#project-url', owner: 'script.js' }, reveal: true, tucked: true, done: { by: 'text' } },
				// The report version advances by itself; the card asks for
				// the auditor's version style beside the field it governs.
				{ id: 'report-version', target: { selector: '#report-version-group', owner: 'script.js' }, reveal: true, versionStyle: true, optional: true },
				{ id: 'sample-pages', target: { selector: '#fs-details .sp-add', owner: 'script.js' }, reveal: true, done: { by: 'more', count: '#fs-details .sample-pages-list .sp-name' } },
				// The page list is drawn once the method record is open; the
				// closed record stands in for it until then.
				{ id: 'page-method', target: { selector: '#fs-details .method-page-list', owner: 'script.js' }, via: { selector: '#fs-details .method-record', owner: 'script.js' }, optional: true, done: { by: 'choice', choose: '#fs-details [data-method-selection]' } },
				// The header's All audits button. On a practising page it
				// lists nothing: selecting it says to exit the tutorial first.
				// In a narrow window it moves into Tools, whose button stands in.
				{ id: 'all-audits', target: { selector: '#all-audits-btn', owner: 'index.html' }, via: TOOLS_MENU },
			],
		},
		{
			id: 'answer',
			steps: [
				// The section's own toggle, not the section: a closed section is
				// one wide bar, and the outline belongs to what opens it.
				{ id: 'open-phase', target: { selector: '#fs-phase2 > legend .legend-toggle', owner: 'script.js' }, action: { section: '#fs-phase2' }, done: { by: 'section' } },
				// The same answer row the next step asks for a choice in: this
				// step says what each answer means before one is chosen.
				{ id: 'answer-meanings', target: { selector: '#fs-phase2 .checklist-options', owner: 'script.js' }, reveal: true },
				{ id: 'answer-check', target: { selector: '#fs-phase2 .checklist-options', owner: 'script.js' }, reveal: true, done: { by: 'choice', choose: 'input:is([value="yes"], [value="no"], [value="na"])' } },
				// The real Import Scanner findings entry in Tools. On this step
				// alone it brings in the sample Scanner export rather than
				// refusing, and the import lands in the practice audit.
				{ id: 'scanner-import', target: { selector: '#import-scanner-btn', owner: 'index.html' }, via: TOOLS_MENU, practiceImport: true, optional: true, done: { by: 'told' } },
			],
		},
		{
			id: 'finding',
			steps: [
				{ id: 'fail-check', target: { selector: '#fs-phase2 .checklist-options', owner: 'script.js' }, reveal: true, done: { by: 'choice', choose: 'input[value="no"]' } },
				// Report detail shows once the check has an answer, so the
				// answers stand in for it until one is chosen.
				{ id: 'show-detail', target: { selector: '#fs-phase2 .add-details-btn', owner: 'script.js' }, via: FIRST_ANSWERS, reveal: true, done: { by: 'expanded' } },
				// The first check's report detail, while it is open; its Report
				// detail button stands in while it is closed, and the answers
				// before there is one.
				{ id: 'describe-failure', target: { selector: '#fs-phase2 .details-box', owner: 'script.js' }, via: { selector: '#fs-phase2 .add-details-btn', owner: 'script.js', via: FIRST_ANSWERS }, reveal: true, done: { by: 'text' } },
				{ id: 'issue-queue', target: { selector: '#fs-summary > legend .legend-toggle', owner: 'script.js' }, action: { section: '#fs-summary' }, done: { by: 'section' } },
			],
		},
		{
			id: 'report',
			steps: [
				{ id: 'summary-text', target: { selector: '#s-summary-text', owner: 'script.js' }, action: { section: '#fs-summary' }, done: { by: 'text' } },
				{ id: 'summary-editor', target: { selector: '#fs-summary .summary-editor-open-btn', owner: 'script.js' }, reveal: true, optional: true, done: { by: 'dialog' } },
				{ id: 'omit-follow-up', target: { selector: '.header-workspace-settings:not([hidden])', owner: 'index.html' }, via: TOOLS_MENU, optional: true },
				{ id: 'retest-example', target: { selector: '#start-retest-btn', owner: 'index.html' }, via: TOOLS_MENU, practiceRetest: true, optional: true },
				// Without the Word engine the panel's one action is Review and
				// export, and stands in for the review button.
				{ id: 'review', target: { selector: '.generate-report-panel .generate-report-review', owner: 'script.js' }, via: { selector: '.generate-report-panel .generate-report-action', owner: 'script.js', via: FINAL_REPORT }, reveal: true, done: { by: 'dialog' } },
			],
		},
		{
			id: 'generate',
			steps: [
				// The Review and export button takes the Word action's place
				// when the browser cannot generate Word reports.
				{ id: 'generate', target: GENERATE_BUTTON, via: FINAL_REPORT, reveal: true, done: { by: 'dialog' } },
				{ id: 'own-template', target: GENERATE_BUTTON, via: FINAL_REPORT, reveal: true, optional: true },
				{ id: 'suggest-choices', target: GENERATE_BUTTON, via: FINAL_REPORT, reveal: true, optional: true },
				{ id: 'team-files', target: null, optional: true },
				{ id: 'team-pack', target: null, optional: true, teamOnly: true, examplePack: true },
				{ id: 'other-formats', target: { selector: '.generate-report-panel #export-html-report-btn', owner: 'script.js' }, via: MORE_FORMATS, optional: true, done: { by: 'press', press: '.generate-report-panel .generate-report-more button' } },
			],
		},
		{
			id: 'statement',
			steps: [
				{ id: 'open-statement', target: { selector: '#fs-statement > legend .legend-toggle', owner: 'script.js' }, action: { section: '#fs-statement' }, done: { by: 'section' } },
				// An insert is drawn only where Project details or the
				// organisation's wording has something to offer, and hides once
				// its field holds text; the fields stand in while none shows.
				{ id: 'statement-inserts', target: { selector: '#fs-statement .insert-example-slot:not(.is-hidden) .statement-insert-btn', owner: 'script.js' }, via: { selector: '#fs-statement .statement-fields', owner: 'script.js' }, optional: true, done: { by: 'press', press: '#fs-statement .statement-insert-btn' } },
				{ id: 'statement-placeholders', target: { selector: '#fs-statement .statement-fields', owner: 'script.js' }, reveal: true },
				{ id: 'statement-page', target: { selector: '#fs-statement [data-act="statement-download"]', owner: 'script.js' }, reveal: true, done: { by: 'press', press: '#fs-statement [data-act="statement-download"]' } },
				{ id: 'statement-html', target: { selector: '#fs-statement [data-act="statement-copy"]', owner: 'script.js' }, reveal: true, done: { by: 'press', press: '#fs-statement [data-act="statement-copy"]' } },
				// Drawn only where the page loaded the Word engine. With no
				// stand-in, the walk passes over the step everywhere else.
				{ id: 'statement-word', target: { selector: '#fs-statement [data-act="statement-word"]', owner: 'script.js' }, reveal: true, done: { by: 'press', press: '#fs-statement [data-act="statement-word"]' } },
				// The one step that offers the practice site, which opens in a
				// new tab as the tutorial finishes.
				{ id: 'your-audit', target: null, practiceSite: true },
			],
		},
	];

	// The copy each chapter and step shows. Held beside the definitions rather
	// than in them: one owner for the strings, one owner for the mechanics.
	CHAPTERS.forEach(chapter => {
		const chapterCopy = COPY.chapters[chapter.id];
		chapter.title = chapterCopy.title;
		chapter.steps.forEach(step => {
			const stepCopy = chapterCopy.steps[step.id];
			step.heading = step.optional ? COPY.panel.optional(stepCopy.heading) : stepCopy.heading;
			step.instruction = stepCopy.instruction;
			if (stepCopy.instructionFromAudits) step.instructionFromAudits = stepCopy.instructionFromAudits;
			if (stepCopy.instructionSolo) step.instructionSolo = stepCopy.instructionSolo;
			if (step.action) step.action.label = stepCopy.action;
		});
	});

	const walk = TutorialEngine.create(CHAPTERS);

	// The step after the one that opens Report setup.
	function afterSetup() {
		const steps = CHAPTERS[0].steps;
		return { active: true, chapter: CHAPTERS[0].id, step: steps.findIndex(step => step.reportSetup) + 1, startedAt: '' };
	}

	function readJson(store, key) {
		try {
			const raw = store.getItem(key);
			return raw ? JSON.parse(raw) : null;
		} catch (error) {
			return null;
		}
	}

	function storedState(store) {
		return walk.clamp(readJson(store, STATE_KEY));
	}

	// A tab leaving the tutorial carries its exit line across the reload, so
	// a line still waiting means this tab has left.
	function hasLeft(session) {
		try {
			return !!session && session.getItem(EXIT_KEY) !== null;
		} catch (error) {
			return false;
		}
	}

	/* THE isolation invariant, Workbench side. The position a page practises
	   from, or null for a page on the real audit. The application asks once,
	   before it reads any audit, switches every persistence path off at its
	   source for a practising page, and hands the same answer to `init`. The
	   stored position is shared by every tab and can change at any moment, so
	   nothing reads it a second time to decide which audit is on screen. */
	function practicePosition(store, session) {
		if (!store || hasLeft(session)) return null;
		return storedState(store);
	}

	// Whether a page that boots on this storage now would practise.
	function practising(store, session) {
		return practicePosition(store || (typeof localStorage === 'undefined' ? null : localStorage), session) !== null;
	}

	function removeRetiredKeys(store) {
		RETIRED_PRACTICE_KEYS.forEach(key => {
			try { store.removeItem(key); } catch (error) { /* nothing reads a retired key */ }
		});
	}

	/* The made-up details a practice audit starts with, so the statement's
	   inserts have wording to offer: Project details fields, and the
	   organisation wording the inserts read from the profile. Fictional on
	   purpose: none of it names a real organisation. Copies, so the page can
	   edit its audit without touching the copy module's frozen objects. */
	function practiceDetails() {
		return {
			project: Object.assign({}, COPY.practiceDetails.project),
			organisation: Object.assign({}, COPY.practiceDetails.organisation),
		};
	}

	/* A practising page that boots anywhere but the very first step has been
	   reloaded mid-tutorial, and the practice audit it had is gone with the
	   page. The position keeps its chapter and restarts it at the first step,
	   since a later step can lean on work the lost audit held. */
	function restartedPosition(state) {
		const here = walk.clamp(state);
		if (!here) return null;
		if (walk.chapterIndex(here.chapter) === 0 && here.step === 0) return null;
		return { active: true, chapter: here.chapter, step: 0, startedAt: here.startedAt };
	}

	function progressLine(position) {
		return COPY.panel.progress(position.chapterNumber, position.chapterCount, position.chapterTitle, position.stepNumber, position.stepCount);
	}

	/* The practice import a position offers: a fresh copy of the sample
	   Scanner export, and the line that names what the tutorial asks for
	   next, so the import's confirmation is not a dead end. Null on every
	   step but the one that teaches the import, and on a page without the
	   sample. */
	function practiceImportAt(state) {
		const position = walk.stepAt(state);
		if (!position || !position.practiceImport) return null;
		if (!TutorialSample || typeof TutorialSample.scannerExport !== 'function') return null;
		const after = walk.stepAt(walk.next(state));
		let next = COPY.practiceImport.finish(COPY.panel.finish);
		if (after && after.chapterNumber !== position.chapterNumber) next = COPY.practiceImport.nextChapter(COPY.panel.next, after.chapterNumber, after.chapterTitle);
		else if (after) next = COPY.practiceImport.nextStep(COPY.panel.next, after.heading);
		return { scannerExport: TutorialSample.scannerExport(), next };
	}

	// Both documents use the same synthetic check IDs and sample page.
	function practiceRetestSample(schema, report) {
		const ids = { resize: 'q-p3-resize-200', keyboard: 'q-p2-keyboard-access', contrast: 'q-p2-error-contrast', labels: 'q-p2-visible-labels' };
		const criteriaSnapshot = Object.fromEntries(Object.entries(ids).map(([key, id]) => [
			id, { text: COPY.retestExample.issues[key], failOn: 'no' },
		]));
		const baseline = schema.create({
			projectDetails: { 'project-title': COPY.retestExample.title, 'audit-date': '2025-05-20' },
			samplePages: [{ id: 'home', name: 'Home', url: 'https://example.org/' }],
			findings: [],
			followUpItems: [],
			criteriaSnapshot,
			checklist: Object.fromEntries(['resize', 'keyboard', 'contrast'].map(key => [
				ids[key], { answer: 'no', reportText: COPY.retestExample.issues[key], pages: ['home'] },
			])),
		});
		return {
			file: COPY.retestExample.file,
			baseline,
			compare(earlier) {
				const checklist = {
					...earlier.checklist,
					[ids.resize]: { answer: 'yes', pages: ['home'] },
					[ids.labels]: { answer: 'no', pages: ['home'] },
				};
				const retest = {
					baseIssues: report.retestIssueSnapshot(earlier),
					copiedAnswers: [ids.contrast],
					recheckedIssues: { checks: [ids.keyboard] },
				};
				return report.retestIssueComparison({ ...earlier, checklist, retest });
			},
		};
	}

	// The place a running tutorial returns to, or '' for the open audit.
	function storedReturnPlace(session) {
		let place = '';
		try {
			place = session ? String(session.getItem(RETURN_KEY) || '') : '';
		} catch (error) {
			place = '';
		}
		return RETURN_PLACES.includes(place) ? place : '';
	}

	function settingsActionLabel(store) {
		const shelf = store || (typeof localStorage === 'undefined' ? null : localStorage);
		let done = '';
		try {
			done = shelf ? String(shelf.getItem(INVITE_KEY) || '') : '';
		} catch (error) {
			done = '';
		}
		return done === 'done' ? COPY.settingsReplayAction : COPY.settingsAction;
	}

	/* The renderer. Everything below needs a document; `init` is the only
	   entry into it, and the Workbench hands it the few operations its steps
	   need rather than the renderer reaching into the application. */

	// What the keyboard can reach inside an outlined control.
	const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
	// The card's distance from the viewport edge and from the control it
	// names, in CSS pixels.
	const GUTTER = 16;
	// How long the card takes to travel from one step's control to the next,
	// and the distance under which it fades in on the spot instead.
	const GLIDE_MS = 180;
	const GLIDE_MIN = 4;
	const GAP = 12;
	// How long a finished step stays on screen before the tutorial moves on.
	const MOVE_ON_MS = 600;
	// A choice made with these keys can be passed through on the way to
	// another, so it counts once focus leaves the group.
	const CHOICE_KEYS = Object.freeze(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
	// At or below the --bp-surface breakpoint the card spans the foot of the
	// viewport: there is no room beside a control for a card that does not
	// cover it.
	const NARROW_QUERY = '(max-width: 40rem)';
	const NARROW_WIDTH = 640;
	// The message the page shows at its top: it reports what the auditor just
	// did and carries its own jump, so a card beside a control keeps off it.
	const PAGE_MESSAGE = '#session-message-region .session-message';

	function init(hooks) {
		const options = hooks || {};
		const view = options.window;
		if (!view || !view.document) return null;
		const doc = view.document;
		const store = view.localStorage;
		const session = view.sessionStorage;
		const announce = typeof options.announce === 'function' ? options.announce : () => {};
		const reveal = typeof options.reveal === 'function' ? options.reveal : () => {};
		const notice = typeof options.notice === 'function' ? options.notice : announce;
		// Says the tutorial could not start. The control that starts it can sit
		// in an open dialog, which covers the page's own messages.
		const startRefused = typeof options.startRefused === 'function' ? options.startRefused : () => notice(COPY.notStarted);
		// The line shown after leaving. `offerReopen` asks for the way back
		// in beside it, where the line itself names Settings rather than a
		// place the tutorial returned to.
		const status = typeof options.status === 'function' ? options.status : message => announce(message);
		// Drops the practice edit still waiting to be written, rather than
		// letting the page's unload write it anywhere.
		const discardPending = typeof options.discardPending === 'function' ? options.discardPending : () => {};
		// The Testing coach offer on the last step. The practising page writes
		// no preference, so the choice travels with the exit line and the
		// real page applies it after the reload. `coachOffer` says whether to
		// offer it and whether AI assistance is set up; `applyCoachChoice`
		// stores the answer and says whether the coach is now on.
		const coachOffer = typeof options.coachOffer === 'function' ? options.coachOffer : () => ({ offer: false, ready: false });
		const applyCoachChoice = typeof options.applyCoachChoice === 'function' ? options.applyCoachChoice : () => false;
		// The version style the setup chapter asks for, the same way: the
		// practising page applies a choice for itself, and the real page
		// stores it after the reload. `versionStyles` gives the current style
		// and the options; without it the step offers no choice.
		const versionStyles = typeof options.versionStyles === 'function' ? options.versionStyles : () => null;
		const applyVersionStyle = typeof options.applyVersionStyle === 'function' ? options.applyVersionStyle : () => {};
		// The page's own reload, which leaves the unsaved-changes prompt
		// silent: starting or leaving the tutorial is a reload the auditor
		// asked for. Without one the window reloads directly.
		const reloadPage = typeof options.reload === 'function' ? options.reload : () => view.location.reload();
		// The place the tutorial is being started from: one of RETURN_PLACES,
		// or '' for the open audit. The page answers, as only it knows which
		// view is showing.
		const startedFrom = typeof options.startedFrom === 'function' ? options.startedFrom : () => '';
		// Shows that place again after the exit reload and says whether it
		// could; where it could not, the auditor lands on the open audit.
		const returnTo = typeof options.returnTo === 'function' ? options.returnTo : () => false;

		// Opens Report setup on the real page. Calls back with true once it and
		// everything it led to has closed, or false where it could not open.
		const openSetup = typeof options.openSetup === 'function' ? options.openSetup : null;
		const hasTeam = typeof options.hasTeam === 'function' ? options.hasTeam : () => false;

		// The position the page decided at boot, never read again from storage:
		// the card shows on a page only where that page has saving off.
		let state = walk.clamp(options.position);
		// Read once: a practising page returns to one place for its whole life.
		const returnPlace = walk.isActive(state) ? storedReturnPlace(session) : '';
		let lastStepKey = '';
		let outlined = null;
		let panel = null;
		let heading = null;
		let progress = null;
		let instruction = null;
		let detail = null;
		let primary = null;
		let exitButton = null;
		let chapters = null;
		let chapterList = null;
		let coachLine = null;
		let practiceLink = null;
		let coachBox = null;
		let coachHint = null;
		// The auditor's tick, held in memory until they leave.
		let coachChosen = false;
		let versionLine = null;
		let versionSelect = null;
		// The style chosen on the card, held until the auditor leaves.
		let versionChosen = '';
		let frame = 0;
		let moveOnLine = null;
		let moveOnBox = null;
		let setupLine = null;
		let examplePack = null;
		let setupButton = null;
		// What the current step looked like as it began, and what has happened
		// on it since, so only something the auditor does finishes it.
		let progressed = null;
		let moveOnTimer = 0;
		let dialogTimer = 0;
		let lastKey = '';
		// The control whose description the current step borrows, and the
		// description it carried before, restored when the step changes.
		let described = null;
		let describedBefore = null;

		function focusById(id) {
			const element = doc.getElementById(id);
			if (element && element.focus) element.focus();
		}

		function writeState(next) {
			state = walk.clamp(next);
			try {
				if (state) store.setItem(STATE_KEY, JSON.stringify(state));
				else store.removeItem(STATE_KEY);
			} catch (error) { /* the position is not worth failing a step over */ }
		}

		function clearOutline() {
			if (outlined && outlined.classList) outlined.classList.remove('is-tutorial-target', 'is-tutorial-pulse');
			outlined = null;
		}

		// A control inside a closed menu or a hidden section has no boxes: it
		// is on the page but not where anyone can see or reach it.
		// The content of a closed disclosure keeps its boxes in some
		// browsers while it is not drawn, so the browser's own visibility
		// test settles it where the browser offers one.
		function isShown(element) {
			return !!element && element.isConnected !== false
				&& typeof element.getClientRects === 'function' && element.getClientRects().length > 0
				&& (typeof element.checkVisibility !== 'function' || element.checkVisibility());
		}

		/* The keyboard stops inside a control, in document order. A radio
		   group is one stop, reached at its checked radio or its first. */
		function tabStops(target) {
			if (!isShown(target)) return [];
			const candidates = [target, ...target.querySelectorAll(TABBABLE)]
				.filter(node => node.matches(TABBABLE) && node.tabIndex >= 0 && isShown(node));
			const stops = [];
			const groups = new Set();
			candidates.forEach(node => {
				if (node.type === 'radio' && node.name) {
					if (groups.has(node.name)) return;
					groups.add(node.name);
					const group = candidates.filter(other => other.type === 'radio' && other.name === node.name);
					stops.push({ element: group.find(radio => radio.checked) || group[0], group });
					return;
				}
				stops.push({ element: node, group: [node] });
			});
			return stops;
		}

		function firstCardControl() {
			if (!panel || panel.hidden) return null;
			return Array.from(panel.querySelectorAll(TABBABLE)).find(node => node.tabIndex >= 0 && isShown(node)) || null;
		}

		// The control a step outlines: the one it names, or the nearest
		// control that stands in for it while the named one is out of sight.
		function anchorFor(position) {
			if (!position || !position.target) return null;
			const found = doc.querySelector(position.target.selector);
			if (isShown(found)) return found;
			for (let via = position.via; via; via = via.via) {
				const standIn = doc.querySelector(via.selector);
				if (isShown(standIn)) return standIn;
			}
			return found;
		}

		// The control the current step names, as the page holds it now. A
		// renderer that rebuilt the control since the step began has replaced
		// the outlined element, so the outline moves to its replacement; a
		// closed menu that opens hands the outline from its button to the
		// entry the step names.
		function currentTarget() {
			const found = anchorFor(walk.stepAt(state));
			if (found !== outlined) {
				clearOutline();
				if (found) {
					found.classList.add('is-tutorial-target');
					outlined = found;
				}
			}
			return found;
		}

		function describe(element, ids) {
			restoreDescription();
			described = element;
			describedBefore = element.getAttribute('aria-describedby');
			const all = describedBefore ? ids.concat(describedBefore) : ids;
			element.setAttribute('aria-describedby', all.join(' '));
		}

		function restoreDescription() {
			if (!described) return;
			if (describedBefore === null) described.removeAttribute('aria-describedby');
			else described.setAttribute('aria-describedby', describedBefore);
			described = null;
			describedBefore = null;
		}

		// The action a step offers now. An action opens a section, so with
		// that section already open the step offers Next and points at its
		// control like any other step.
		function liveAction(position) {
			if (!position || !position.action) return null;
			const section = position.action.section ? doc.querySelector(position.action.section) : null;
			const content = section ? section.querySelector('.fieldset-content') : null;
			if (content && !content.classList.contains('is-collapsed')) return null;
			return position.action;
		}

		// The stops a step sends the keyboard to. A step with an action takes
		// the auditor there itself, so it sends the keyboard to the action.
		function reachStops(position, target) {
			return liveAction(position) ? [] : tabStops(target);
		}

		// A step reached by a pointer click still shows the focus ring where
		// it lands: script focus after a click otherwise takes on the click's
		// lack of one. Browsers without the option ignore it.
		function focusStep(element) {
			if (!element || typeof element.focus !== 'function') return false;
			// The step brings its control into view itself, at the middle
			// rather than wherever focus would leave it.
			element.focus({ focusVisible: true, preventScroll: true });
			return doc.activeElement === element;
		}

		/* The card sits beside the control it names: below it where it fits,
		   above it where that fits instead, and otherwise at the viewport edge
		   with more room. A step whose control is off the page or out of
		   sight, and every narrow viewport, docks it at the foot instead, and
		   the welcome stands in the middle. */
		function place(target) {
			const width = doc.documentElement.clientWidth || view.innerWidth;
			const height = doc.documentElement.clientHeight || view.innerHeight;
			// A reading text size moves the stylesheet's breakpoint with the text.
			const root = doc.documentElement;
			const narrow = root.hasAttribute('data-reading-size')
				? width <= 40 * parseFloat(view.getComputedStyle(root).fontSize)
				: typeof view.matchMedia === 'function' ? view.matchMedia(NARROW_QUERY).matches : width <= NARROW_WIDTH;
			let placement = 'anchored';
			if (narrow) placement = 'full';
			else if (walk.stepAt(state).welcome) placement = 'centre';
			else if (!isShown(target)) placement = 'bottom';
			const rect = placement === 'anchored' ? target.getBoundingClientRect() : null;
			if (rect && rect.width === 0 && rect.height === 0) placement = 'bottom';
			panel.dataset.placement = placement;
			// The page keeps room below its last control for a card docked
			// across its foot, so nothing on it is left underneath the card.
			if (placement === 'full') doc.documentElement.style.setProperty('--tutorial-dock-height', `${Math.ceil(panel.offsetHeight)}px`);
			if (placement !== 'anchored') {
				panel.style.top = '';
				panel.style.left = '';
				return;
			}
			const cardWidth = panel.offsetWidth;
			const cardHeight = panel.offsetHeight;
			const lowest = height - GUTTER - cardHeight;
			const below = rect.bottom + GAP;
			const above = rect.top - GAP - cardHeight;
			let top;
			if (below >= GUTTER && below <= lowest) top = below;
			else if (above >= GUTTER && above <= lowest) top = above;
			else if (rect.top >= height) top = lowest;
			else if (rect.bottom <= 0) top = GUTTER;
			else top = height - rect.bottom >= rect.top ? lowest : GUTTER;
			top = Math.max(GUTTER, Math.min(top, lowest));
			const left = Math.max(GUTTER, Math.min(rect.left, width - GUTTER - cardWidth));
			const message = doc.querySelector(PAGE_MESSAGE);
			if (isShown(message)) {
				const box = message.getBoundingClientRect();
				const covers = (from, to) => left < box.right && left + cardWidth > box.left && from < to.bottom && from + cardHeight > to.top;
				const clear = box.bottom + GAP;
				if (covers(top, box) && clear <= lowest && !covers(clear, rect)) top = clear;
			}
			panel.style.top = `${Math.round(top)}px`;
			panel.style.left = `${Math.round(left)}px`;
		}

		// A browser that lays the page out gives every shown element boxes; a
		// document with no layout gives none to anything, the body included,
		// and so cannot say whether a control is out of sight.
		function hasLayout() {
			return !!doc.body && typeof doc.body.getClientRects === 'function' && doc.body.getClientRects().length > 0;
		}

		// A step whose control and every stand-in for it are out of sight has
		// nothing to point at, so the walk passes over it. A step with an
		// action opens what it names itself, and a step that names nothing
		// points at nothing by design.
		function unreachable(position) {
			if (!position.target || liveAction(position) || !hasLayout()) return false;
			return !isShown(outlined);
		}

		/* The control a step names is scrolled to the middle of the room the
		   page leaves for it: below the sticky header and, where the card is
		   docked across the foot, above the card's top edge. A control at the
		   very edge of that room is easy to miss. One already near the middle
		   stays put. One taller than the room gives way to the stop inside it
		   that holds focus, which must not sit under the card. Done
		   once, as the step arrives: the auditor scrolls freely after that. */
		// A control in the sticky header, or anything else pinned to the
		// viewport, stays put however the page scrolls.
		function pinned(element) {
			if (typeof view.getComputedStyle !== 'function') return false;
			for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
				const position = view.getComputedStyle(node).position;
				if (position === 'sticky' || position === 'fixed') return true;
			}
			return false;
		}

		function motionReduced() {
			return typeof ReadingSettings === 'object' && ReadingSettings
				? ReadingSettings.motionReduced(view)
				: typeof view.matchMedia === 'function' && view.matchMedia('(prefers-reduced-motion: reduce)').matches;
		}

		function centreInView(target, stop) {
			if (!panel || panel.hidden || !isShown(target) || typeof view.scrollBy !== 'function' || pinned(target)) return;
			const height = doc.documentElement.clientHeight || view.innerHeight;
			// The card's layout position, not its painted one: the entrance
			// animation shifts the painted card for a moment.
			const floor = panel.dataset.placement === 'anchored' ? height : panel.offsetTop - GAP;
			// The sticky header's share of the viewport, as the page declares it.
			const style = typeof view.getComputedStyle === 'function' ? view.getComputedStyle(doc.documentElement) : null;
			const roof = ((style && parseFloat(style.scrollPaddingTop)) || 0) + GAP;
			const room = floor - roof;
			const rect = target.getBoundingClientRect();
			let delta;
			if (rect.height >= room && stop && stop !== target) { centreInView(stop); return; }
			if (rect.height >= room) {
				delta = rect.top - roof;
			} else {
				const margin = room * 0.2;
				if (rect.top >= roof + margin && rect.bottom <= floor - margin) return;
				delta = rect.top - (roof + (room - rect.height) / 2);
			}
			if (Math.round(delta) === 0) return;
			view.scrollBy({ top: Math.round(delta), behavior: motionReduced() ? 'instant' : 'smooth' });
		}

		// A new step settles once its focus has moved: the card takes its
		// place, then the control is brought to the middle of the room left.
		function arrive(target, stop, from) {
			refresh();
			glide(from);
			centreInView(target, stop);
		}

		/* The card travels from where the last step left it, starting on the
		   frame the step changes, so the eye follows it to the next control.
		   `from` is its box before the change, null when it was not showing. A
		   card that stays where it was fades in instead. */
		function glide(from) {
			const to = panel.getBoundingClientRect();
			const across = from ? from.left - to.left : 0;
			const down = from ? from.top - to.top : 0;
			if (typeof panel.animate !== 'function' || Math.abs(across) + Math.abs(down) < GLIDE_MIN) {
				panel.classList.remove('is-entering');
				void panel.offsetWidth;
				panel.classList.add('is-entering');
				return;
			}
			if (motionReduced()) return;
			panel.classList.remove('is-entering');
			panel.animate([{ transform: `translate(${across}px, ${down}px)` }, { transform: 'none' }],
				{ duration: GLIDE_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
		}

		function refresh() {
			frame = 0;
			if (!walk.isActive(state) || !panel || panel.hidden) return;
			place(currentTarget());
		}

		function scheduleRefresh() {
			if (frame) return;
			const request = typeof view.requestAnimationFrame === 'function'
				? view.requestAnimationFrame.bind(view)
				: callback => view.setTimeout(callback, 16);
			frame = request(refresh) || 1;
		}

		// Replays the outline's pulse, so a new step is seen to arrive.
		// Reduced motion turns it off in the stylesheet.
		function markArrival(target) {
			if (!target) return;
			target.classList.remove('is-tutorial-pulse');
			void target.offsetWidth;
			target.classList.add('is-tutorial-pulse');
		}

		// Start and leave both reload, which is how the Workbench already
		// swaps one audit for another: the page comes back up on whichever
		// audit the keys now resolve to, with nothing of the other in memory.
		//
		// The browser puts a reloaded page back where it was scrolled, and does
		// it after the first step has moved to its own place, so the scroll
		// position is left alone for this one reload.
		function reload() {
			restoreScroll('manual');
			reloadPage();
		}

		function restoreScroll(mode) {
			try {
				if (view.history) view.history.scrollRestoration = mode;
			} catch (error) { /* the step may then open part way down the page */ }
		}

		function start() {
			let from = '';
			try { from = String(startedFrom() || ''); } catch (error) { from = ''; }
			try {
				if (RETURN_PLACES.includes(from)) session.setItem(RETURN_KEY, from);
				else session.removeItem(RETURN_KEY);
			} catch (error) { /* leaving then lands on the open audit */ }
			// This page keeps the audit it has, and saving with it, until the
			// reload, so only the stored position changes here.
			try {
				store.setItem(STATE_KEY, JSON.stringify(walk.start()));
			} catch (error) {
				startRefused();
				return;
			}
			removeRetiredKeys(store);
			reload();
		}

		// The line the reload owes the auditor, and the coach choice when the
		// last step asked for one: a tick is a yes whichever way they leave,
		// and finishing past the offer unticked is a no. A version style
		// chosen on the card goes with it. A tutorial started away from the
		// open audit names its place, with the line to use should the page be
		// unable to show it.
		function exitRecord(finishing, message, then = '') {
			const fallback = message || (finishing ? COPY.finished : COPY.exited);
			const offered = !!coachLine && !coachLine.hidden;
			let coach = null;
			if (coachChosen) coach = true;
			else if (finishing && offered) coach = false;
			if (!returnPlace && coach === null && !versionChosen && !then) return fallback;
			const record = { message: fallback };
			if (then) record.then = then;
			if (coach !== null) record.coach = coach;
			if (versionChosen) record.versionStyle = versionChosen;
			if (returnPlace && !message && !then) {
				const newAudit = WorkbenchCopy.auditLibrary.newAudit;
				record.message = finishing ? COPY.finishedToAudits(newAudit) : COPY.exitedToAudits(newAudit);
				record.returnTo = returnPlace;
				record.fallback = fallback;
			}
			return JSON.stringify(record);
		}

		// Leaving at any step, Skip on the first included, counts as having
		// seen the tutorial, so it never opens by itself again. A finish keeps
		// its own mark, which offers the tutorial as a replay.
		function markSeen() {
			try {
				if (store.getItem(INVITE_KEY) !== 'done') store.setItem(INVITE_KEY, 'dismissed');
			} catch (error) { /* the next visit may open the tutorial again */ }
		}

		// `message` replaces the line shown after the reload, for a leave
		// that something other than the tutorial asked for.
		function leave(finishing = false, message = '') {
			discardPending();
			markSeen();
			const record = exitRecord(finishing, message);
			writeState(null);
			removeRetiredKeys(store);
			try {
				session.setItem(EXIT_KEY, record);
				session.removeItem(RETURN_KEY);
			} catch (error) { /* the reload still restores the audit */ }
			reload();
		}

		// Steps aside for Report setup, which writes to the real page. The
		// place to return to stays held, as the tutorial has not ended.
		function leaveForSetup() {
			discardPending();
			markSeen();
			const record = exitRecord(false, '', 'setup');
			try {
				session.setItem(SETUP_KEY, 'open');
				session.setItem(EXIT_KEY, record);
			} catch (error) {
				notice(COPY.setupRefused);
				return;
			}
			writeState(null);
			reload();
		}

		function forgetSetup() {
			try { session.removeItem(SETUP_KEY); } catch (error) { /* it goes with the tab */ }
		}

		function heldSetup() {
			try { return session.getItem(SETUP_KEY) || ''; } catch (error) { return ''; }
		}

		// Starts the tutorial again at the step after the setup.
		function carryOn() {
			try {
				session.setItem(SETUP_KEY, 'back');
				store.setItem(STATE_KEY, JSON.stringify(afterSetup()));
			} catch (error) {
				forgetSetup();
				startRefused();
				return;
			}
			reload();
		}

		function finish(message = '') {
			try {
				store.setItem(INVITE_KEY, 'done');
			} catch (error) { /* the replay label is a preference, not a gate */ }
			leave(true, message);
		}

		function move(next) {
			if (!next) { finish(); return; }
			writeState(next);
			render();
		}

		function movesOn() {
			try { return store.getItem(MOVE_ON_KEY) !== 'off'; } catch (error) { return true; }
		}

		function dialogOpen() {
			return !!doc.querySelector('.modal-overlay:not(.is-hidden)');
		}

		function stopMoveOn() {
			if (moveOnTimer) view.clearTimeout(moveOnTimer);
			moveOnTimer = 0;
		}

		function beginStep(position) {
			stopMoveOn();
			const done = position.done || {};
			progressed = {
				key: walk.stepKey(state),
				count: done.by === 'more' ? doc.querySelectorAll(done.count).length : 0,
				open: done.by === 'section' && !liveAction(position),
				typed: false,
				chosen: false,
				pressed: false,
			};
		}

		// The current step, where it can finish by itself and the auditor lets it.
		function finishable(by) {
			const position = walk.stepAt(state);
			if (!position || !position.done || !progressed || progressed.key !== walk.stepKey(state)) return null;
			return position.done.by === by && movesOn() ? position : null;
		}

		// Moves on after a moment, unless the step changed, a dialog opened or
		// `still` no longer holds by then.
		function moveOnSoon(still = () => true) {
			stopMoveOn();
			const key = walk.stepKey(state);
			moveOnTimer = view.setTimeout(() => {
				moveOnTimer = 0;
				if (!walk.isActive(state) || walk.stepKey(state) !== key || !movesOn() || dialogOpen() || !still()) return;
				move(walk.next(state));
			}, MOVE_ON_MS);
		}

		function within(node, selector) {
			return !!node && typeof node.closest === 'function' && !!node.closest(selector);
		}

		// Focus is somewhere moving on would not take it from: nowhere, the
		// card's first control, or the control the next step names.
		function focusIsFree() {
			const active = doc.activeElement;
			if (!active || active === doc.body || active === firstCardControl()) return true;
			const after = walk.stepAt(walk.next(state));
			return !!(after && after.target && within(active, after.target.selector));
		}

		function holdsText(target) {
			return Array.from(target.querySelectorAll('input, textarea, [contenteditable="true"]')).concat(target)
				.some(field => field.matches('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]), textarea')
					? field.value.trim() !== '' && (typeof field.checkValidity !== 'function' || field.checkValidity())
					: field.matches('[contenteditable="true"]') && field.textContent.trim() !== '');
		}

		function onStepInput(event) {
			const position = finishable('text');
			if (position && within(event.target, position.target.selector)) progressed.typed = true;
		}

		function onStepChange(event) {
			const position = finishable('choice');
			if (!position || !within(event.target, position.target.selector) || !event.target.matches(position.done.choose)) {
				if (position && within(event.target, position.target.selector)) {
					progressed.chosen = false;
					stopMoveOn();
				}
				return;
			}
			progressed.chosen = true;
			if (!CHOICE_KEYS.includes(lastKey)) moveOnSoon();
		}

		function onStepFocusOut(event) {
			const text = finishable('text');
			const position = text || finishable('choice');
			if (!position || !within(event.target, position.target.selector) || within(event.relatedTarget, position.target.selector)) return;
			if (text ? !progressed.typed : !progressed.chosen) return;
			moveOnSoon(() => {
				const target = doc.querySelector(position.target.selector);
				return focusIsFree() && (!text || (!!target && holdsText(target)));
			});
		}

		function onStepClick(event) {
			const pressed = finishable('press');
			if (pressed && within(event.target, pressed.done.press)) { moveOnSoon(); return; }
			const position = finishable('dialog');
			const opens = position && (within(event.target, position.target.selector)
				|| (position.via && !position.via.selector.includes('.legend-toggle') && within(event.target, position.via.selector)));
			if (opens) watchDialog();
			const toggle = finishable('expanded');
			if (toggle && within(event.target, toggle.target.selector)) progressed.pressed = true;
			// The page answers the click before the step is looked at again.
			view.setTimeout(lookAtStep, 0);
		}

		// The steps that finish by how the page now stands.
		function lookAtStep() {
			const more = finishable('more');
			if (more && doc.querySelectorAll(more.done.count).length > progressed.count) { moveOnSoon(); return; }
			const section = finishable('section');
			if (section && !progressed.open && !liveAction(section)) { moveOnSoon(); return; }
			const expanded = finishable('expanded');
			const target = expanded && progressed.pressed ? doc.querySelector(expanded.target.selector) : null;
			if (target && target.getAttribute('aria-expanded') === 'true') moveOnSoon();
		}

		// Waits for the dialog a step opens to open and close again. A closed
		// dialog can leave the page before it says so, so the page is looked at.
		function watchDialog() {
			if (dialogTimer) return;
			const key = walk.stepKey(state);
			let seen = false;
			dialogTimer = view.setInterval(() => {
				const gone = !walk.isActive(state) || walk.stepKey(state) !== key;
				if (!gone && dialogOpen()) { seen = true; return; }
				if (!gone && !seen) return;
				view.clearInterval(dialogTimer);
				dialogTimer = 0;
				if (!gone && finishable('dialog')) moveOnSoon();
			}, 150);
		}

		// The page reports a step finished that only it can see finish.
		function stepDone(id) {
			const position = finishable('told');
			if (position && position.id === id) moveOnSoon();
		}

		function runAction(position) {
			const section = position.action && position.action.section ? doc.querySelector(position.action.section) : null;
			if (section) {
				reveal(section.querySelector('.fieldset-content') || section);
				if (section.scrollIntoView) section.scrollIntoView({ block: 'start' });
			}
			move(walk.next(state));
		}

		function jumpToChapter(id) {
			chapters.open = false;
			move(walk.clamp({ active: true, chapter: id, step: 0, startedAt: state ? state.startedAt : '' }));
		}

		/* The card and the control it names are adjacent for the keyboard:
		   Tab from the control's last stop reaches the card's first control,
		   and Shift+Tab from there returns to the control. Tab anywhere else,
		   or while a dialog holds the screen, is left to the browser. */
		function handleTab(event) {
			if (event.key !== 'Tab' || event.defaultPrevented) return;
			if (event.altKey || event.ctrlKey || event.metaKey) return;
			if (!walk.isActive(state) || !panel || panel.hidden) return;
			if (doc.querySelector('.modal-overlay:not(.is-hidden)')) return;
			const stops = tabStops(currentTarget());
			if (!stops.length) return;
			const first = firstCardControl();
			if (!first) return;
			const active = doc.activeElement;
			const last = stops[stops.length - 1];
			if (!event.shiftKey && last.group.includes(active)) {
				event.preventDefault();
				first.focus();
			} else if (event.shiftKey && active === first) {
				event.preventDefault();
				last.element.focus();
			}
		}

		function packPreview() {
			const words = COPY.teamExample;
			const node = (tag, text) => {
				const element = doc.createElement(tag);
				if (text) element.textContent = text;
				return element;
			};
			const details = node('details');
			details.className = 'tutorial-panel-detail tutorial-pack-preview';
			const settings = node('dl');
			settings.append(node('dt', words.service), node('dd', words.serviceName), node('dt', words.address), node('dd', words.serviceAddress));
			const label = node('label', words.model);
			const models = node('select');
			words.models.forEach(name => models.append(node('option', name)));
			label.append(' ', models);
			details.append(node('summary', words.show), node('h3', words.name), node('p', words.includes), settings, label, node('p', words.hint));
			return details;
		}

		function buildPanel() {
			panel = doc.createElement('section');
			panel.id = 'workbench-tutorial-panel';
			panel.className = 'tutorial-panel';
			panel.dataset.placement = 'bottom';
			// Named by its own stable name rather than by the step heading: the
			// region keeps one name while the step inside it changes.
			panel.setAttribute('aria-label', COPY.panel.label);
			panel.hidden = true;
			progress = doc.createElement('p');
			progress.className = 'tutorial-panel-progress';
			progress.id = 'workbench-tutorial-progress';
			heading = doc.createElement('h2');
			heading.className = 'tutorial-panel-heading';
			heading.id = 'workbench-tutorial-heading';
			instruction = doc.createElement('p');
			instruction.className = 'tutorial-panel-instruction';
			instruction.id = 'workbench-tutorial-instruction';
			detail = doc.createElement('details');
			detail.className = 'tutorial-panel-detail';
			detail.id = 'workbench-tutorial-detail';
			detail.hidden = true;
			const detailSummary = doc.createElement('summary');
			detailSummary.textContent = COPY.panel.detail;
			detail.append(detailSummary);
			// The last step's one secondary control: the Testing coach offer,
			// with a hint that says when it takes effect.
			coachLine = doc.createElement('div');
			coachLine.className = 'tutorial-panel-coach';
			coachLine.hidden = true;
			const coachLabel = doc.createElement('label');
			coachLabel.className = 'checkbox-label';
			coachBox = doc.createElement('input');
			coachBox.type = 'checkbox';
			coachBox.id = 'workbench-tutorial-coach';
			coachBox.setAttribute('aria-describedby', 'workbench-tutorial-coach-hint');
			coachLabel.append(coachBox, ` ${COPY.coachOffer.label}`);
			coachHint = doc.createElement('p');
			coachHint.className = 'tutorial-panel-hint';
			coachHint.id = 'workbench-tutorial-coach-hint';
			coachLine.append(coachLabel, coachHint);
			coachBox.addEventListener('change', () => { coachChosen = coachBox.checked; });
			versionLine = doc.createElement('div');
			versionLine.className = 'tutorial-panel-version';
			versionLine.hidden = true;
			const versionLabel = doc.createElement('label');
			versionLabel.htmlFor = 'workbench-tutorial-version-style';
			versionLabel.textContent = WorkbenchCopy.reportVersion.styleLabel;
			versionSelect = doc.createElement('select');
			versionSelect.id = 'workbench-tutorial-version-style';
			versionLine.append(versionLabel, versionSelect);
			versionSelect.addEventListener('change', () => {
				versionChosen = versionSelect.value;
				try { applyVersionStyle(versionChosen); } catch (error) { /* the choice still leaves with the exit line */ }
			});
			const actions = doc.createElement('div');
			actions.className = 'tutorial-panel-actions';
			primary = doc.createElement('button');
			primary.type = 'button';
			// Each step after the welcome points at a control on the page,
			// which keeps the view's one filled primary, so Next is a
			// secondary button.
			primary.className = 'btn btn-secondary btn-sm';
			primary.id = 'workbench-tutorial-next';
			exitButton = doc.createElement('button');
			exitButton.type = 'button';
			exitButton.className = 'btn btn-ghost btn-sm';
			exitButton.id = 'workbench-tutorial-exit';
			exitButton.textContent = COPY.panel.exit;
			// Following the link finishes the tutorial in this tab. The reload
			// waits for the browser to have opened the new one.
			practiceLink = doc.createElement('a');
			practiceLink.className = 'btn btn-secondary btn-sm';
			practiceLink.id = 'workbench-tutorial-practice';
			practiceLink.href = PRACTICE_SITE;
			practiceLink.target = '_blank';
			practiceLink.rel = 'noopener';
			// One child, because the button lays each of its children out as a separate item.
			practiceLink.innerHTML = `<span>${view.FettlePicker.newTabTextHTML(COPY.practiceSite.link, WorkbenchCopy.checklistActions.opensInNewTab, view.WorkbenchUtils.icon('external'))}</span>`;
			practiceLink.hidden = true;
			setupLine = doc.createElement('p');
			setupLine.className = 'tutorial-panel-setup';
			setupLine.id = 'workbench-tutorial-setup-hint';
			setupLine.textContent = COPY.setupOffer;
			setupButton = doc.createElement('button');
			setupButton.type = 'button';
			setupButton.className = 'btn btn-secondary btn-sm';
			setupButton.id = 'workbench-tutorial-setup';
			setupButton.textContent = COPY.openSetup;
			setupButton.setAttribute('aria-describedby', setupLine.id);
			setupButton.hidden = true;
			setupButton.addEventListener('click', leaveForSetup);
			const practiceSiteOpened = () => { view.setTimeout(() => finish(COPY.practiceSite.finished), 0); };
			practiceLink.addEventListener('click', practiceSiteOpened);
			// A middle click opens the link too, and fires no click event.
			practiceLink.addEventListener('auxclick', event => { if (event.button === 1) practiceSiteOpened(); });
			actions.append(primary, setupButton, practiceLink, exitButton);
			moveOnLine = doc.createElement('label');
			moveOnLine.className = 'checkbox-label tutorial-panel-move-on';
			moveOnBox = doc.createElement('input');
			moveOnBox.type = 'checkbox';
			moveOnBox.id = 'workbench-tutorial-move-on';
			moveOnBox.checked = movesOn();
			moveOnLine.append(moveOnBox, ` ${COPY.panel.moveOn}`);
			moveOnBox.addEventListener('change', () => {
				try {
					if (moveOnBox.checked) store.removeItem(MOVE_ON_KEY);
					else store.setItem(MOVE_ON_KEY, 'off');
				} catch (error) { moveOnBox.checked = movesOn(); }
				if (!movesOn()) stopMoveOn();
			});
			chapters = doc.createElement('details');
			chapters.className = 'tutorial-panel-chapters';
			chapters.id = 'workbench-tutorial-chapters';
			const summary = doc.createElement('summary');
			summary.textContent = COPY.panel.chapters;
			chapterList = doc.createElement('ol');
			chapterList.className = 'tutorial-chapter-list';
			chapters.append(summary, chapterList);
			// The disclosures follow the actions, so Next stays the card's first stop.
			examplePack = packPreview();
			panel.append(progress, heading, instruction, setupLine, coachLine, versionLine, actions, moveOnLine, detail, examplePack, chapters);
			doc.body.appendChild(panel);
			// A pointer press on the primary action does not take focus: the
			// step moves focus itself, and Chromium shows no focus ring on
			// script focus that follows a pointer focus, whatever the focus
			// options ask for.
			primary.addEventListener('mousedown', event => { event.preventDefault(); });
			primary.addEventListener('click', () => {
				const position = walk.stepAt(state);
				if (!position) return;
				if (liveAction(position)) { runAction(position); return; }
				if (position.last) { finish(); return; }
				move(walk.next(state));
			});
			exitButton.addEventListener('click', () => { leave(); });
			chapterList.addEventListener('click', event => {
				const button = event.target.closest && event.target.closest('button[data-tutorial-chapter]');
				if (button) jumpToChapter(button.dataset.tutorialChapter);
			});
			// Settings › Help is rebuilt on every open, so its
			// tutorial action is bound once here rather than on each build.
			doc.addEventListener('click', event => {
				const action = event.target.closest && event.target.closest('[data-tutorial-act="start"]');
				if (action) start();
			});
			doc.addEventListener('keydown', event => {
				if (event.key !== 'Escape' || !walk.isActive(state)) return;
				// A dialog's own Escape handler closes the dialog and claims
				// the key, and by the time this runs the dialog is already
				// hidden, so the claim is the only sign the key was spent.
				if (event.defaultPrevented) return;
				if (doc.querySelector('.modal-overlay:not(.is-hidden)')) return;
				leave();
			});
			// Only a practising page can show a step, and a page never starts
			// practising without a reload, so the listeners that keep the card
			// beside its control are installed on that page alone.
			if (!walk.isActive(state)) return;
			doc.addEventListener('keydown', handleTab);
			doc.addEventListener('keydown', event => { lastKey = event.key; }, true);
			doc.addEventListener('pointerdown', () => { lastKey = ''; }, true);
			doc.addEventListener('input', onStepInput);
			doc.addEventListener('change', onStepChange);
			doc.addEventListener('focusout', onStepFocusOut);
			doc.addEventListener('click', onStepClick);
			doc.addEventListener('scroll', scheduleRefresh, { capture: true, passive: true });
			doc.addEventListener('focusin', scheduleRefresh);
			doc.addEventListener('toggle', scheduleRefresh, true);
			view.addEventListener('resize', scheduleRefresh, { passive: true });
			if (typeof view.ResizeObserver === 'function') new view.ResizeObserver(scheduleRefresh).observe(doc.body);
		}

		// The coach offer shows on the last step only, and not to an auditor
		// whose coach is already on.
		function renderCoachOffer(position) {
			let offer = { offer: false, ready: false };
			try { offer = coachOffer() || offer; } catch (error) { /* no offer */ }
			coachLine.hidden = !(position.last && offer.offer);
			if (coachLine.hidden) return;
			coachBox.checked = coachChosen;
			// A hint carries no closing full stop, so the join supplies the one
			// that separates it from the set-up sentence.
			coachHint.textContent = offer.ready ? COPY.coachOffer.hint : `${COPY.coachOffer.hint}. ${COPY.coachOffer.notSetUp}`;
		}

		// The version style choice shows on its own step, wherever the page
		// can say which styles there are.
		function renderVersionStyle(position) {
			let styles = null;
			try { styles = position.versionStyle ? versionStyles() : null; } catch (error) { styles = null; }
			const offered = !!(styles && Array.isArray(styles.options) && styles.options.length);
			versionLine.hidden = !offered;
			if (!offered) return;
			if (versionSelect.options.length !== styles.options.length) {
				versionSelect.textContent = '';
				styles.options.forEach(option => {
					const item = doc.createElement('option');
					item.value = option.value;
					item.textContent = option.label;
					versionSelect.append(item);
				});
			}
			versionSelect.value = versionChosen || styles.current;
		}

		// Every chapter, with the current one marked rather than offered: a
		// jump lands on the first step of the chapter chosen.
		function renderChapters(position) {
			if (chapterList.dataset.chapter === position.chapterId) return;
			chapterList.dataset.chapter = position.chapterId;
			chapterList.textContent = '';
			CHAPTERS.forEach(chapter => {
				const item = doc.createElement('li');
				if (chapter.id === position.chapterId) {
					const current = doc.createElement('span');
					current.className = 'tutorial-chapter-current';
					current.setAttribute('aria-current', 'step');
					current.textContent = chapter.title;
					item.append(current);
				} else {
					const button = doc.createElement('button');
					button.type = 'button';
					button.className = 'btn btn-ghost btn-sm';
					button.dataset.tutorialChapter = chapter.id;
					button.textContent = chapter.title;
					item.append(button);
				}
				chapterList.append(item);
			});
		}

		function outline(position) {
			clearOutline();
			if (!position || !position.target) return;
			const named = doc.querySelector(position.target.selector);
			if (named && position.reveal) reveal(named);
			const target = anchorFor(position);
			if (!target) return;
			target.classList.add('is-tutorial-target');
			outlined = target;
			if (target.scrollIntoView) target.scrollIntoView({ block: 'nearest' });
		}

		function render() {
			const position = walk.stepAt(state);
			if (!position) {
				restoreDescription();
				clearOutline();
				lastStepKey = '';
				if (panel) panel.hidden = true;
				return;
			}
			if (position.teamOnly && !hasTeam()) { move(walk.next(state)); return; }
			const instructionText = (returnPlace === 'audits' && position.instructionFromAudits)
				|| (position.instructionSolo && !hasTeam() && position.instructionSolo) || position.instruction;
			const from = lastStepKey && !panel.hidden ? panel.getBoundingClientRect() : null;
			progress.textContent = progressLine(position);
			progress.hidden = !!position.welcome;
			heading.textContent = position.heading;
			instruction.textContent = instructionText;
			detail.hidden = !position.tucked;
			if (position.tucked) detail.append(instruction);
			else heading.after(instruction);
			// Nothing has been practised yet on the very first step, so leaving
			// there reads as skipping the tutorial.
			exitButton.textContent = position.chapterNumber === 1 && position.stepNumber === 1 ? COPY.panel.skipTutorial : COPY.panel.exit;
			const action = liveAction(position);
			if (action) primary.textContent = action.label;
			else if (position.welcome) primary.textContent = COPY.panel.begin;
			else primary.textContent = position.last ? COPY.panel.finish : COPY.panel.next;
			primary.classList.toggle('btn-primary', !!position.welcome);
			primary.classList.toggle('btn-secondary', !position.welcome);
			renderCoachOffer(position);
			renderVersionStyle(position);
			practiceLink.hidden = !position.practiceSite;
			setupButton.hidden = !(position.reportSetup && openSetup);
			setupLine.hidden = setupButton.hidden;
			moveOnLine.hidden = !!position.welcome || position.last;
			examplePack.hidden = !position.examplePack;
			if (examplePack.hidden) examplePack.open = false;
			renderChapters(position);
			panel.hidden = false;
			outline(position);
			const target = outlined;
			const key = walk.stepKey(state);
			if (key === lastStepKey) { refresh(); return; }
			if (unreachable(position)) { move(walk.next(state)); return; }
			lastStepKey = key;
			beginStep(position);
			restoreDescription();
			detail.open = false;
			markArrival(target);
			// Focus lands on the first stop inside the step's control,
			// described by the step, so the control's own announcement carries
			// the step. A step with nothing to reach lands on the primary
			// action, described by the progress and the step instead. Either
			// way the step is spoken once: it is announced only where focus
			// cannot carry it.
			const stops = reachStops(position, target);
			if (stops.length) {
				const destination = stops[0].element;
				describe(destination, position.tucked ? [heading.id] : [heading.id, instruction.id]);
				if (focusStep(destination)) { arrive(target, destination, from); return; }
				restoreDescription();
			}
			// Focus already on the primary action does not move, so nothing
			// would speak the new step.
			const unmoved = doc.activeElement === primary;
			describe(primary, (position.welcome ? [] : [progress.id]).concat(heading.id, instruction.id));
			if (!focusStep(primary)) restoreDescription();
			if (unmoved || doc.activeElement !== primary) {
				announce(`${position.welcome ? '' : `${progress.textContent}. `}${position.heading}. ${instructionText}`);
			}
			arrive(target, null, from);
		}

		// The line the reload owes the auditor: what happened to the practice
		// audit, where the keyboard now is and, when the last step's coach
		// offer was answered, the coach's state now that the answer is stored.
		// A version style chosen in the tutorial is stored here too.
		function reportExit() {
			let raw = '';
			try {
				raw = session.getItem(EXIT_KEY) || '';
				session.removeItem(EXIT_KEY);
			} catch (error) {
				raw = '';
			}
			if (!raw) return;
			let message = raw;
			let coach = null;
			let place = '';
			let then = '';
			let fallback = '';
			if (raw.charAt(0) === '{') {
				try {
					const record = JSON.parse(raw);
					message = String(record.message || '');
					if (typeof record.coach === 'boolean') coach = record.coach;
					if (typeof record.versionStyle === 'string' && record.versionStyle) {
						try { applyVersionStyle(record.versionStyle); } catch (error) { /* the style stays as it was */ }
					}
					if (RETURN_PLACES.includes(record.returnTo)) place = record.returnTo;
					fallback = String(record.fallback || '');
					then = String(record.then || '');
				} catch (error) { /* a plain line */ }
			}
			if (then === 'setup' && openSetup) {
				openSetup(opened => {
					if (opened) { carryOn(); return; }
					forgetSetup();
					status(message, true);
				});
				return;
			}
			let coachOn = false;
			if (coach !== null) {
				try { coachOn = applyCoachChoice(coach) === true; } catch (error) { coachOn = false; }
			}
			let landed = false;
			if (place) {
				try { landed = returnTo(place) === true; } catch (error) { landed = false; }
			}
			if (!landed) {
				if (place && fallback) message = fallback;
				focusById('project-title');
			}
			status(coachOn ? `${message} ${COPY.coachOn}` : message, !landed && message !== COPY.practiceSite.finished);
		}

		// A reload mid-tutorial boots a fresh practice audit, so the chapter
		// starts again and the page says so where it can be seen.
		function reportRestart() {
			if (!walk.isActive(state)) return;
			const back = heldSetup() === 'back';
			forgetSetup();
			if (back) { notice(COPY.setupClosed); return; }
			const restarted = restartedPosition(state);
			if (!restarted) return;
			writeState(restarted);
			const position = walk.stepAt(state);
			notice(COPY.restarted(position.chapterNumber, position.chapterTitle));
		}

		// Every later reload keeps the auditor's place as usual.
		if (view && view.document && view.document.readyState !== 'complete') {
			view.addEventListener('load', () => view.setTimeout(() => restoreScroll('auto'), 0), { once: true });
		} else {
			restoreScroll('auto');
		}
		reportRestart();
		buildPanel();
		render();
		// Saving a setup reloads the page. With no exit line left to act on,
		// a setup still held open is one the page has come back from.
		const setupSaved = !walk.isActive(state) && heldSetup() === 'open' && !hasLeft(session);
		if (setupSaved) carryOn();
		else reportExit();

		return {
			start,
			leave: options => leave(false, options && typeof options.message === 'string' ? options.message : ''),
			isRunning: () => walk.isActive(state),
			position: () => walk.stepAt(state),
			// The confirmation asks for Next only where the auditor has to select it.
			practiceImport: () => {
				const offer = practiceImportAt(state);
				return offer && movesOn() ? Object.assign(offer, { next: COPY.practiceImport.unchanged }) : offer;
			},
			stepDone,
			render,
		};
	}

	return {
		CHAPTERS,
		COPY,
		STATE_KEY,
		INVITE_KEY,
		EXIT_KEY,
		RETURN_KEY,
		SETUP_KEY,
		MOVE_ON_KEY,
		RETIRED_PRACTICE_KEYS,
		PRACTICE_SITE,
		walk,
		practicePosition,
		practising,
		practiceDetails,
		restartedPosition,
		settingsActionLabel,
		progressLine,
		practiceImportAt,
		practiceRetestSample,
		init,
	};
}));
