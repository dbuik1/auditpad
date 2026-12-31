'use strict';

/* Focused smoke for the worker half of the card's collapse and its this-page
   tag state.

   Three worker behaviours are driven here:

   - Shrink card collapses the card to its pill. The state lives in
     session storage, both verbs write it and push a fresh payload, and each
     announces its outcome.
   - the card payload carries what only the worker can settle: `collapsed` from
     that stored state, and `pageTagged` — whether the page in front of the
     auditor already carries this check's affected-page tag.
   - `untag-this-page` removes exactly this page's tag, and refuses politely
     everywhere the tagging verb does.

   The service worker as a whole cannot be loaded in Node (it needs the live
   chrome.* surface and importScripts), so the blocks under test are cut out of
   the real worker source and run in a vm context against stubbed chrome.* and
   stubbed neighbours. The code driven here is therefore the shipped code, not
   a model of it.

   Run: node extension/tests/smoke_card_collapse.js */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const ScannerGuided = require(path.join(ROOT, 'shared', 'guided.js'));
const ScannerSamplePlan = require(path.join(ROOT, 'shared', 'sample-plan.js'));
const ScannerTutorial = require(path.join(ROOT, 'shared', 'tutorial.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
// A stand-in extension base, so the tutorial's one page allowance can be
// driven here the way the worker resolves it in the browser.
const PRACTICE_BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const PRACTICE_URL = ScannerTutorial.practicePageUrl(PRACTICE_BASE);

function sliceBetween(startMark, endMark) {
	const start = worker.indexOf(startMark);
	const end = worker.indexOf(endMark, start + 1);
	if (start < 0 || end <= start) throw new Error(`the worker no longer contains ${startMark} … ${endMark}`);
	return worker.slice(start, end);
}

const COLLAPSE_STATE_SOURCE = sliceBetween('async function getCardCollapsed', '/* One read of the stored panel settings.');
const PAYLOAD_SOURCE = sliceBetween('async function cardPayloadFor', '// The one line the card shows when review-lite');
// The spoken answer labels and the shared tag refusal that reads its wording
// from them: the refusal names the answer the question needs, so the smoke has
// to run the real mapping rather than a copy of the sentence.
const ANSWER_LABEL_SOURCE = sliceBetween('const ANSWER_SPOKEN_LABELS =', "// The panel's answer-and-advance setting");
const UNTAG_SOURCE = sliceBetween("/* The card's page-tag toggle, both directions.", '/* The tester-confirmed quick N/A after a fully scanned sample.');
const COLLAPSE_VERB_SOURCE = sliceBetween('async function handleCardCollapse', '/* Resolve a scan-suggested manual check');

/* The harness: session-style storage, one stubbed active tab, and a session
   whose current step is a failing check on a multi-page sample. */
function makeHarness(options) {
	const opts = options || {};
	const log = [];
	const announced = [];
	const stored = {};
	const session = opts.session || failingCheckSession(opts);
	const context = {
		console,
		Promise,
		String,
		Boolean,
		Number,
		Object,
		Array,
		Date,
		JSON,
		Math,
		RegExp,
		log,
		announced,
		stored,
		session,
		ScannerGuided,
		ScannerSamplePlan,
		ScannerTutorial,
		ScannerContent,
		/* The worker's one page gate, given this harness's tutorial state, so
		   the tag verbs are driven through the real predicate rather than a
		   stub that could not tell the widening apart from an accident. */
		tabUrlIsWorkable: url => Promise.resolve(/^https?:/i.test(String(url || ''))
			|| ScannerTutorial.allowsPracticePage({
				tutorialActive: !!opts.tutorialActive,
				url,
				baseUrl: PRACTICE_BASE,
			})),
		ScannerWalkerGuidance: { guidanceFor: () => ({ line: '', more: '' }), noteHint: () => '' },
		chrome: {
			storage: {
				session: {
					get: key => Promise.resolve(Object.prototype.hasOwnProperty.call(stored, key) ? { [key]: stored[key] } : {}),
					set: patch => { Object.assign(stored, patch); return Promise.resolve(); },
					remove: key => { delete stored[key]; return Promise.resolve(); },
				},
			},
			tabs: { get: () => Promise.resolve(opts.tab === undefined ? { id: 7, url: 'https://example.test/about', title: 'About' } : opts.tab) },
		},
		pageKeyFor: url => ScannerSamplePlan.stripFragment(url),
		panelSettingsSnapshot: () => Promise.resolve({}),
		cardStyleOf: () => 'minimal',
		cardShortcutHintsOf: () => true,
		singleKeyShortcutsOf: () => true,
		cardKeysOf: () => ({}),
		storedThemePreference: () => Promise.resolve('system'),
		commandShortcuts: () => Promise.resolve({}),
		reflow320StateFor: () => null,
		reviewHasEvidence: () => Promise.resolve(false),
		recorderActive: () => Promise.resolve(false),
		sendToTab: () => Promise.resolve({ ok: false }),
		REVIEW_LITE_LINES: {},
		getSession: () => Promise.resolve(session),
		setSession: next => { log.push('setSession'); context.session = next; return Promise.resolve(); },
		updateCard: () => { log.push('updateCard'); return Promise.resolve(); },
		activePageTab: () => Promise.resolve(opts.tab === undefined ? { id: 7, url: 'https://example.test/about', title: 'About' } : opts.tab),
		currentCheckStep: s => {
			if (opts.notACheck) {
				context.notifyGuidedCommand({ ok: false, error: 'not a check step' });
				return Promise.resolve(null);
			}
			const plan = ScannerGuided.buildGuidedPlan(s);
			return Promise.resolve(plan[ScannerGuided.clampPlanIndex(s.guided.planIndex, plan)]);
		},
		notifyGuidedCommand: payload => { announced.push(payload); log.push('announce'); },
	};
	vm.createContext(context);
	vm.runInContext(COLLAPSE_STATE_SOURCE, context, { filename: 'service-worker.js (collapse state)' });
	vm.runInContext(PAYLOAD_SOURCE, context, { filename: 'service-worker.js (card payload)' });
	vm.runInContext(ANSWER_LABEL_SOURCE, context, { filename: 'service-worker.js (answer labels)' });
	vm.runInContext(UNTAG_SOURCE, context, { filename: 'service-worker.js (untag this page)' });
	vm.runInContext(COLLAPSE_VERB_SOURCE, context, { filename: 'service-worker.js (collapse verb)' });
	return context;
}

/* A session parked on the first check step, answered at its failing value, on
   a two-page sample — the state both the tag toggle and the detail strip need.
   The failing value is read from the bank rather than assumed. */
function failingCheckSession(opts) {
	const s = {
		guided: ScannerGuided.defaultGuided(),
		samplePlan: [
			{ workbenchId: null, name: 'Home', url: 'https://example.test/' },
			{ workbenchId: null, name: 'About', url: 'https://example.test/about' },
		],
		findings: [],
	};
	const plan = ScannerGuided.buildGuidedPlan(s);
	const idx = plan.findIndex(step => step.kind === 'check');
	s.guided.planIndex = idx;
	const questionId = plan[idx].questionId;
	const failOn = ScannerGuided.questionById(questionId).config.failOn;
	s.guided.answers[questionId] = {
		answer: failOn,
		wording: '',
		pages: (opts && opts.pages) || [],
	};
	s.questionId = questionId;
	return s;
}

(async () => {
	// ---- The collapse state round trip ----

	{
		const ctx = makeHarness({});
		check('a fresh session reads as not collapsed', (await ctx.getCardCollapsed()) === false);
		await ctx.setCardCollapsed(true);
		check('the collapse is written to session storage', ctx.stored.cardCollapsed === true);
		check('the stored collapse reads back', (await ctx.getCardCollapsed()) === true);
		await ctx.setCardCollapsed(false);
		check('clearing the collapse removes the key rather than storing false',
			!Object.prototype.hasOwnProperty.call(ctx.stored, 'cardCollapsed'));
		check('the cleared collapse reads back as not collapsed', (await ctx.getCardCollapsed()) === false);
	}

	// ---- Shrink card collapses; Show checks brings the card back ----

	{
		const ctx = makeHarness({});
		await ctx.handleCardCollapse(true);
		check('Shrink card stores the collapse', ctx.stored.cardCollapsed === true);
		check('Hide pushes a fresh payload rather than taking the card down',
			ctx.log.indexOf('updateCard') > -1);
		check('Hide announces the outcome',
			ctx.announced.length === 1 && ctx.announced[0].ok === true && String(ctx.announced[0].text || '').trim() !== '');
		check('the collapse outcome is forced through the quiet gate, like every explicit action',
			ctx.announced[0].force === true);
		await ctx.handleCardCollapse(false);
		check('Show checks clears the collapse', (await ctx.getCardCollapsed()) === false);
		check('Show checks announces the outcome',
			String(ctx.announced[1].text || '').trim() !== '' && ctx.announced[1].text !== ctx.announced[0].text);
	}

	// ---- The payload carries what only the worker can settle ----

	{
		const ctx = makeHarness({});
		const before = await ctx.cardPayloadFor(ctx.session, 7);
		check('an expanded card reports collapsed false', before.collapsed === false);
		await ctx.setCardCollapsed(true);
		const after = await ctx.cardPayloadFor(ctx.session, 7);
		check('a collapsed card reports it on the payload', after.collapsed === true);
	}
	{
		const ctx = makeHarness({});
		const untagged = await ctx.cardPayloadFor(ctx.session, 7);
		check('a page with no tag reports pageTagged false', untagged.pageTagged === false);
		check('the failing check really is what is being measured', untagged.failing === true);
	}
	{
		// The same page, already tagged: the toggle must read as pressed.
		const ctx = makeHarness({ pages: ['https://example.test/about'] });
		const tagged = await ctx.cardPayloadFor(ctx.session, 7);
		check('a page already on the affected list reports pageTagged true', tagged.pageTagged === true);
	}
	{
		// A tag on a DIFFERENT sample page says nothing about this one.
		const ctx = makeHarness({ pages: ['https://example.test/'] });
		const other = await ctx.cardPayloadFor(ctx.session, 7);
		check('another page\'s tag does not mark this page as tagged', other.pageTagged === false);
	}
	{
		// Fragments never denote a different page, so the tag matches through one.
		const ctx = makeHarness({
			pages: ['https://example.test/about'],
			tab: { id: 7, url: 'https://example.test/about#main', title: 'About' },
		});
		const fragment = await ctx.cardPayloadFor(ctx.session, 7);
		check('a fragment on the tab URL still matches the stored tag', fragment.pageTagged === true);
	}
	{
		// A single-page sample never offers the tag, so its state is not computed.
		const ctx = makeHarness({});
		ctx.session.samplePlan = [{ workbenchId: null, name: 'Home', url: 'https://example.test/' }];
		const single = await ctx.cardPayloadFor(ctx.session, 7);
		check('a single-page sample leaves pageTagged false', single.pageTagged === false);
	}

	// ---- Untagging ----

	{
		const ctx = makeHarness({ pages: ['https://example.test/', 'https://example.test/about'] });
		await ctx.handleCardUntagThisPage();
		const pages = ctx.session.guided.answers[ctx.session.questionId].pages;
		check('untagging removes exactly this page', pages.length === 1 && pages[0] === 'https://example.test/',
			JSON.stringify(pages));
		check('the removal is written back', ctx.log.indexOf('setSession') > -1);
		check('the removal is announced with the page it applied to',
			ctx.announced.length === 1 && ctx.announced[0].ok === true && String(ctx.announced[0].text).includes('About'));
	}
	{
		const ctx = makeHarness({ pages: [] });
		await ctx.handleCardUntagThisPage();
		check('untagging a page that carries no tag says so rather than writing nothing quietly',
			ctx.announced.length === 1 && String(ctx.announced[0].text || '').trim() !== '');
		check('nothing was written for the no-op', ctx.log.indexOf('setSession') === -1);
	}
	/* The page gate, both directions. Every tag verb refuses a page the
	   Scanner may not touch, and the tutorial's practice page is the one
	   exception — only while a tutorial is running. */
	{
		const ctx = makeHarness({ pages: [PRACTICE_URL], tab: { id: 7, url: PRACTICE_URL, title: 'Whitebridge Library' } });
		await ctx.handleCardUntagThisPage();
		check('untagging refuses the practice page with no tutorial running',
			ctx.announced.length === 1 && ctx.announced[0].ok === false
			&& String(ctx.announced[0].error || '').trim() !== '');
		check('nothing was written for the refusal', ctx.log.indexOf('setSession') === -1);
	}
	{
		const ctx = makeHarness({
			pages: [PRACTICE_URL],
			tab: { id: 7, url: PRACTICE_URL, title: 'Whitebridge Library' },
			tutorialActive: true,
		});
		await ctx.handleCardUntagThisPage();
		check('a running tutorial lets the practice page through the tag gate',
			ctx.announced.length === 1 && ctx.announced[0].ok === true
			&& String(ctx.announced[0].text).includes('Whitebridge Library'), JSON.stringify(ctx.announced));
		check('the removal is written back on the practice page too', ctx.log.indexOf('setSession') > -1);
	}
	{
		// The allowance is the practice page's alone: the panel's own URL
		// stays refused with a tutorial running.
		const panelUrl = `${PRACTICE_BASE}sidepanel/sidepanel.html`;
		const ctx = makeHarness({
			pages: [panelUrl],
			tab: { id: 7, url: panelUrl, title: 'Auditpad Scanner' },
			tutorialActive: true,
		});
		await ctx.handleCardUntagThisPage();
		check('a running tutorial widens nothing for the panel’s own URL',
			ctx.announced.length === 1 && ctx.announced[0].ok === false
			&& String(ctx.announced[0].error || '').trim() !== '');
	}
	{
		// An answer that is not the failing value carries no affected pages at all.
		const ctx = makeHarness({ pages: ['https://example.test/about'] });
		const questionId = ctx.session.questionId;
		const failOn = ScannerGuided.questionById(questionId).config.failOn;
		ctx.session.guided.answers[questionId].answer = failOn === 'yes' ? 'no' : 'yes';
		await ctx.handleCardUntagThisPage();
		// The refusal names the answer this question needs — the auditor's own
		// vocabulary, read failOn-aware from the bank — not the derived value.
		const wanted = ScannerContent.text(failOn === 'yes' ? 'answer.yes' : 'answer.no');
		check('untagging refuses on an answer that is not the failing one',
			ctx.announced.length === 1 && ctx.announced[0].ok === false
			&& new RegExp(`(^|\\s)${wanted}(\\s|$)`).test(String(ctx.announced[0].error)));
		check('the refusal names an answer rather than an outcome',
			!/\b(?:pass|passing|fail|failing)\b/i.test(String(ctx.announced[0].error)));
		check('the refused untag wrote nothing', ctx.log.indexOf('setSession') === -1);
	}
	{
		const ctx = makeHarness({ pages: ['https://example.test/about'], tab: { id: 7, url: 'chrome://extensions', title: 'Extensions' } });
		await ctx.handleCardUntagThisPage();
		check('untagging refuses on a page the Scanner may not touch',
			ctx.announced.length === 1 && ctx.announced[0].ok === false
			&& String(ctx.announced[0].error || '').trim() !== '');
	}
	{
		const ctx = makeHarness({ notACheck: true });
		await ctx.handleCardUntagThisPage();
		check('untagging off a check step is refused by the shared pre-check',
			ctx.announced.length === 1 && ctx.announced[0].ok === false);
		check('the refused untag off a check step wrote nothing', ctx.log.indexOf('setSession') === -1);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nCard collapse and page-tag checks passed');
	process.exit(failures ? 1 : 0);
})().catch(err => { console.error('UNCAUGHT:', (err && err.stack) || err); process.exit(2); });
