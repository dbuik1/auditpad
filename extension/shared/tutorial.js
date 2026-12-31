/* Auditpad Scanner — the interactive tutorial's pure state machine.

   The tutorial is opt-in, replayable and never forced: one quiet invitation
   on first run, a Settings action for ever after. Everything here is data
   and pure functions — chapter and step definitions, the position walk
   (next / back / skip / clamp), the storage-key indirection that keeps the
   tutorial off audit data, and the two panel-preference readings.

   The isolation invariant lives in `sessionKeyFor` and `sessionAreaFor`:
   while the tutorial is running every session read and write resolves to
   `tutorialSession` in the browser's in-memory storage area, so no code path
   writes the `session` key, and no practice session is ever written to disk.
   The worker's getSession / setSession and the panel's loadState /
   saveSession are the only places that key is resolved.

   No browser APIs, so this loads in the browser (global `ScannerTutorial`)
   and directly in Node smokes. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./tutorial-engine.js'), () => require('./copy.js'));
	} else {
		root.ScannerTutorial = factory(root.FettleTutorialEngine, () => root.ScannerContent);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TutorialEngine, copy) {
	'use strict';

	// The bundled practice page, relative to the extension root. The tutorial
	// opens this and nothing else; no auditor page is ever driven.
	const PRACTICE_PAGE_PATH = 'tutorial/practice-page.html';
	const PRACTICE_PAGE_TITLE = 'Whitebridge Library';

	// Storage keys the tutorial owns. Both die when the tutorial ends. The
	// position is in extension storage and outlives the panel closing.
	// The practice session and the marker
	// beside it are in `chrome.storage.session`: held in memory, shared by
	// the worker and the panel, never written to disk, and cleared when the
	// browser closes or the extension reloads. Worker memory alone would not
	// do: a Manifest V3 worker is discarded whenever it idles.
	const STATE_KEY = 'tutorialState';
	const SCRATCH_SESSION_KEY = 'tutorialSession';
	const PRACTICE_MARKER_KEY = 'tutorialPractice';
	const AUDIT_SESSION_KEY = 'session';
	const PRACTICE_AREA = 'session';
	const AUDIT_AREA = 'local';

	/* Each step names the control it outlines and can offer a named action. */
	const CHAPTERS = [
		{
			id: 'settings',
			title: 'Choose your settings',
			host: 'settings',
			steps: [
				{
					id: 'guidance-dial',
					optional: true,
					heading: 'Auditpad preset',
					instruction: 'Choose how much guidance the walkthrough shows. Change it whenever you like.',
					target: '#guidance-dial-fieldset',
				},
				{
					id: 'answer-advance',
					optional: true,
					heading: 'Answer and advance',
					instruction: 'Choose whether a passing answer moves you on. A failing answer always stays put.',
					target: '#set-answer-advance',
				},
				{
					id: 'open-in-window',
					optional: true,
					heading: 'Where the Scanner opens',
					instruction: 'Choose the side panel or a window. A window leaves the page its full width.',
					target: '#set-open-window',
					note: 'AI features stay off until you select Turn on all AI features on the AI page.',
				},
				{
					id: 'team-choice',
					heading: 'Working in a team',
					optional: true,
					instruction: 'If you work in a team, turn on I work in a team in My setup.',
					target: '#team-choice-row',
				},
				{
					id: 'organisation-pack',
					heading: 'Use an Auditpad pack',
					optional: true,
					teamOnly: true,
					instruction: 'See what an Auditpad pack can set before you open your own.',
					target: '#settings-group-organisation > summary',
					action: { id: 'show-practice-pack', label: 'Open a sample Auditpad pack' },
				},
			],
		},
		{
			id: 'results',
			title: 'Scan and read results',
			host: 'main',
			view: 'scanning',
			steps: [
				{
					id: 'practice-page',
					done: 'practice-page',
					heading: 'The practice page',
					instruction: 'Open the practice page. It has known problems built in – no real site is touched.',
					target: null,
					action: { id: 'open-practice-page', label: 'Open the practice page' },
				},
				{
					id: 'scan-page',
					done: 'scan-page',
					heading: 'Scan it',
					instruction: 'Select Scan this page. Results appear below, grouped by WCAG criterion.',
					note: 'After a scan, opening a dialog or menu on the page offers to scan that page state too.',
					target: '#scan-btn',
				},
				{
					id: 'read-finding',
					heading: 'Read a finding',
					instruction: 'Open the first finding. Each one names the criterion, the elements found and the evidence.',
					target: '#results-list',
				},
				{
					id: 'manual-checks',
					done: 'manual-checks',
					optional: true,
					heading: 'Manual checks suggested',
					instruction: 'Resolve one suggested check. The Scanner detected it automatically – you decide what it means.',
					note: 'A check left as check manually reaches the Workbench as a reminder on the matching question.',
					target: '#review-section',
				},
				{
					id: 'hand-off',
					heading: 'The hand-off',
					instruction: 'Send your completed testing to the Workbench from Export.',
					note: 'You provide the testing facts. Auditpad lays out the report and accessibility statement in the Workbench. This practice audit stays here.',
					target: '#export-section',
				},
			],
		},
		{
			id: 'sample',
			title: 'Build a sample',
			host: 'main',
			view: 'scanning',
			steps: [
				{
					/* The auditor is still on the practice page here, and the
					   sample plan's recordable-page predicate is deliberately
					   not widened for it, so Add this page would refuse. The
					   step teaches the control and says where to press it
					   instead of instructing a refusal. */
					id: 'add-page',
					heading: 'Add a page',
					instruction: 'Find Add this page – it puts the page you are on into the sample. The practice page is not a real website, so try the control on any web page.',
					target: '#add-page-btn',
				},
				{
					id: 'record',
					optional: true,
					heading: 'Record as you browse',
					instruction: 'Select Record and scan pages as I browse, then visit the pages you want tested.',
					target: '#record-toggle-btn',
				},
				{
					id: 'coverage',
					optional: true,
					heading: 'Coverage',
					instruction: 'The Scanner names the page kinds your sample is missing. Set the reminders in Settings under Walkthrough.',
					note: 'Also cover one page per template and every step of each essential process. The Scanner cannot detect these.',
					target: '#coverage-list',
				},
				{
					id: 'workbench',
					heading: 'Into the Workbench',
					instruction: 'Select Send to Workbench tab, or Export as JSON, once testing is done.',
					target: '#export-section',
				},
			],
		},
		{
			/* The manual test helpers. How each helper is operated lives here
			   rather than on its card, so the cards carry only their controls,
			   their results and the consequences their labels do not state.
			   Each step opens its helper in the tool view and outlines that
			   view; outside the tutorial, a helper launched from a guided step
			   opens inside that step instead. */
			id: 'helpers',
			title: 'Manual test tools',
			host: 'main',
			view: 'scanning',
			steps: [
				{
					id: 'tab-stops',
					optional: true,
					heading: 'Record tab stops',
					get instruction() { return `Select ${copy().text('tab.startTop')}, then press Tab on the page.`; },
					note: 'A number with an exclamation mark flags a possible problem with order, focus, the name or a change on focus.',
					tool: 'tabStops',
					target: '#tool-view',
				},
				{
					id: 'revisit-stop',
					optional: true,
					heading: 'Revisit a stop',
					instruction: 'Select any recorded stop. The page scrolls there and the element receives real keyboard focus.',
					tool: 'tabStops',
					target: '#tool-view',
				},
				{
					id: 'dialog-check',
					optional: true,
					heading: 'Dialog focus check',
					instruction: 'Open the dialog or menu on the page first, then select Check the open dialog. The check reads where focus is and moves nothing.',
					tool: 'dialog',
					target: '#tool-view',
				},
				{
					id: 'structure',
					optional: true,
					heading: 'Headings and landmarks',
					instruction: 'Select Review structure for the outline a screen reader user meets. Select a heading or landmark to scroll to it.',
					note: 'Show reading order numbers each block on the page. Content read in a different order from the screen is flagged.',
					tool: 'structure',
					target: '#tool-view',
				},
				{
					id: 'target-size',
					optional: true,
					heading: 'Target sizes',
					instruction: 'Select Check target sizes. Each measured target is drawn on the page, and exempt controls are skipped.',
					tool: 'targetSize',
					target: '#tool-view',
				},
				{
					id: 'inspectors',
					optional: true,
					heading: 'Listing tools',
					instruction: 'These tools list tables, media, live regions and likely hover triggers. This one lists tables: select a table to scroll to it. Find opens the others, and in the media tool you play each item to confirm.',
					note: 'The probes press keys and hover over triggers for you. Start watching for messages, then trigger each one. Add this page records its ways to other pages.',
					tool: 'tables',
					target: '#tool-view',
				},
				{
					id: 'eyedropper',
					optional: true,
					get heading() { return copy().text('contrast.title'); },
					instruction: 'Pick the text colour and the background colour from the screen, or type each one into its field.',
					note: 'The picker follows the mouse. On Windows and Linux it also takes the keys below.',
					tool: 'contrastEyedropper',
					target: '#tool-view',
					keys: [
						{ key: 'Arrow keys', label: 'Move the picker one pixel' },
						{ key: 'Shift+arrow', label: 'Move it ten pixels' },
						{ key: 'Enter', label: 'Pick' },
						{ key: 'Space', label: 'Pick' },
						{ key: 'Escape', label: 'Cancel' },
					],
				},
			],
		},
	];

	/* The walk itself — position repair, next / back / skip, the step
	   reading and the progress lines — is the shared engine's; the chapters
	   above and the practice-page rules below are the Scanner's own. */
	const walk = TutorialEngine.create(CHAPTERS);
	const { chapterIndex, chapterCount, clamp, start, next, back, skipChapter, isLastStep, isActive, stepKey, resumeLine } = walk;

	function stepAt(state) {
		const position = walk.stepAt(state);
		if (!position) return null;
		return Object.assign(position, {
			keys: (position.keys || []).map(key => ({ ...key })),
			note: position.note || '',
			target: position.target || null,
			action: position.action || null,
		});
	}

	function progressLine(state, { showTeam = true } = {}) {
		const position = stepAt(state);
		if (!position || showTeam || position.chapterId !== 'settings' || position.teamOnly) return walk.progressLine(state);
		const count = CHAPTERS[0].steps.filter(step => !step.teamOnly).length;
		return `Chapter ${position.chapterNumber} of ${position.chapterCount} – step ${position.stepNumber} of ${count}`;
	}

	/* THE isolation invariant. Every session read and write in the worker
	   and the panel resolves its key here. While the tutorial runs the
	   scratch key is the only one touched, so an interrupted tutorial —
	   a crash, an extension reload, a disabled extension — cannot have
	   damaged the audit: `session` was never written. */
	function sessionKeyFor(tutorialActive) {
		return TutorialEngine.storageKeyFor(tutorialActive, SCRATCH_SESSION_KEY, AUDIT_SESSION_KEY);
	}

	/* The storage area a session key lives in: the practice session is held
	   in memory only, the audit session in extension storage. Every read and
	   write that resolves a key through sessionKeyFor takes its area from
	   here, from the same key, so a carried key carries its area with it. */
	function sessionAreaFor(key) {
		return key === SCRATCH_SESSION_KEY ? PRACTICE_AREA : AUDIT_AREA;
	}

	/* The marker a start writes beside the practice session. A running
	   position whose marker is missing, or names another run, outlived the
	   in-memory practice — the browser closed or the extension reloaded. */
	function practiceMarker(state) {
		const here = clamp(state);
		return here ? { startedAt: here.startedAt || '' } : null;
	}

	function practiceSurvived(state, marker) {
		const here = clamp(state);
		if (!here) return true;
		return !!(marker && typeof marker === 'object' && marker.startedAt === (here.startedAt || ''));
	}

	/* Where a tutorial resumes once its practice session is cleared. The
	   settings chapter works on the auditor's own preferences and loses
	   nothing, and neither does the step that opens the practice page; any
	   later position restarts at that step, which opens the page again and
	   starts a fresh practice session. Null when nothing needs to move. */
	function restartAfterLostPractice(state) {
		const here = clamp(state);
		if (!here) return null;
		const results = chapterIndex('results');
		const index = chapterIndex(here.chapter);
		if (index < results || (index === results && here.step === 0)) return null;
		return { active: true, chapter: 'results', step: 0, startedAt: here.startedAt };
	}

	function restartLine(state) {
		const position = walk.stepAt(state);
		if (!position) return '';
		return `Tutorial restarted at chapter ${position.chapterNumber} – ${position.chapterTitle}. The practice session is not kept once the browser closes.`;
	}

	/* Exact match on origin and path against the extension's own base URL.
	   Query and hash are ignored; nothing else is. A prefix, a lookalike
	   suffix, a different extension id and a query-smuggled path all fail —
	   this predicate is the only thing that would ever tell a gate that a
	   URL is the practice page. */
	function isPracticePageUrl(url, baseUrl) {
		const raw = String(url == null ? '' : url).trim();
		const base = String(baseUrl == null ? '' : baseUrl).trim();
		if (!raw || !base) return false;
		const withoutHash = raw.split('#')[0];
		const withoutQuery = withoutHash.split('?')[0];
		const expected = `${base.replace(/\/+$/, '')}/${PRACTICE_PAGE_PATH}`;
		return withoutQuery === expected;
	}

	/* The practice page can be scanned only while the tutorial is running. */
	function allowsPracticePage(input) {
		const opts = input || {};
		if (!opts.tutorialActive) return false;
		return isPracticePageUrl(opts.url, opts.baseUrl);
	}

	function practicePageUrl(baseUrl) {
		const base = String(baseUrl == null ? '' : baseUrl).trim();
		if (!base) return '';
		return `${base.replace(/\/+$/, '')}/${PRACTICE_PAGE_PATH}`;
	}

	/* The one durable preference. A string, not a boolean: '' has never been
	   offered a verdict, 'dismissed' turned the invitation down, 'done'
	   finished. Anything else is a value from a future version and reads as
	   "hidden, and offer a replay" — a stored value this build does not know
	   must never make an experienced auditor's panel start nagging again. */
	function shouldOfferInvitation(settings) {
		return !(settings && settings.tutorialDone);
	}

	// Whether the auditor has finished the tutorial. A value from a future
	// version reads as finished, for the same reason it hides the invitation.
	function finishedTutorial(settings) {
		const value = settings && settings.tutorialDone;
		return !!value && value !== 'dismissed';
	}

	/* The Testing coach offer on the tutorial's last step, as the auditor
	   leaves the tutorial. Returns the coach answer to store – true or false –
	   or undefined to store nothing.
	     onLastStep  the auditor was on the last step as they left
	     ticked      the offer was ticked
	     finished    they finished the tutorial, rather than leaving it
	     stored      the coach answer already stored, if any
	   A tick is a yes however the auditor leaves the last step. Finishing
	   past the offer unticked is a no, kept only where the question had never
	   been answered. Leaving before the last step answers nothing. */
	function coachChoiceOnExit(choice) {
		const given = choice || {};
		if (!given.onLastStep) return undefined;
		if (given.ticked === true) return true;
		if (given.finished === true && typeof given.stored !== 'boolean') return false;
		return undefined;
	}

	function settingsActionLabel(settings) {
		return finishedTutorial(settings) ? 'Replay the tutorial' : 'Take the tutorial';
	}

	return {
		CHAPTERS,
		PRACTICE_PAGE_PATH,
		PRACTICE_PAGE_TITLE,
		STATE_KEY,
		SCRATCH_SESSION_KEY,
		PRACTICE_MARKER_KEY,
		AUDIT_SESSION_KEY,
		chapterCount,
		chapterIndex,
		clamp,
		start,
		next,
		back,
		skipChapter,
		isLastStep,
		isActive,
		stepAt,
		stepKey,
		progressLine,
		resumeLine,
		sessionKeyFor,
		sessionAreaFor,
		practiceMarker,
		practiceSurvived,
		restartAfterLostPractice,
		restartLine,
		isPracticePageUrl,
		allowsPracticePage,
		practicePageUrl,
		shouldOfferInvitation,
		finishedTutorial,
		coachChoiceOnExit,
		settingsActionLabel,
	};
}));
