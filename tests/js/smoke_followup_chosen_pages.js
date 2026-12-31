// why-test: data loss – a page the auditor chose for a follow-up action must stay whatever the action's sources do.
//
// Run: node tests/js/smoke_followup_chosen_pages.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const { bootWorkbench, section } = require('./helpers/boot-workbench.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const KEY = 'a11yAuditData';
const RECOMMENDATION = 'Make every filter chip a native button.';
const SOURCE = 'q-p2-keyboard-access';
const COLOUR = 'q-p1-color-only';

async function waitFor(what, ready) {
	for (let tries = 0; tries < 400; tries++) {
		if (ready()) return;
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	throw new Error(`timed out waiting for ${what}`);
}

function boot(changes) {
	const audit = {
		projectDetails: { 'project-title': 'Test', automatedTools: ['axe'] },
		samplePages: ['a', 'b', 'c', 'd'].map(id => ({ id, name: `Page ${id}`, url: `https://example.com/${id}` })),
		findings: [],
		checklist: { [SOURCE]: { answer: 'no', pages: ['a'], recommendation: RECOMMENDATION } },
		followUpItems: [{ id: 'fu-1', text: RECOMMENDATION, pages: ['a', 'c'], sourceRecommendations: [] }],
		preferences: {},
		...changes,
	};
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.localStorage.setItem(KEY, JSON.stringify(audit));
		},
	});
	const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
	const actions = () => JSON.parse(window.localStorage.getItem(KEY)).followUpItems;
	const tag = (qid, pageId) => {
		click(document.querySelector(`.page-picker[data-question-id="${qid}"] .page-tag[data-page-id="${pageId}"]`));
	};
	const organiser = () => {
		if (!document.querySelector('.followup-organiser-overlay')) click(document.querySelector('.follow-up-manager .fu-organise'));
		return document.querySelector('.followup-organiser-overlay');
	};
	const confirmDelete = async selector => {
		click(document.querySelector(selector));
		await waitFor('the confirmation', () => !!document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		click(document.querySelector('.app-confirm-overlay [data-act="confirm"]'));
		await waitFor('the confirmation to close', () => !document.querySelector('.app-confirm-overlay'));
	};
	return { window, document, close, click, actions, tag, organiser, confirmDelete };
}

const holds = (actual, expected, msg) => check(
	JSON.stringify([...(actual || [])].sort()) === JSON.stringify([...expected].sort()), msg, `holds ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);

(async () => {
	await section(async () => {
		console.log('A source that names a chosen page, then moves');
		const { window, actions, tag, organiser, click, close } = boot();
		holds(actions()[0].sourceRecommendations, [SOURCE], 'the source is attached to the action that says the same thing');
		tag(SOURCE, 'b');
		holds(actions()[0].pages, ['a', 'b', 'c'], 'the page the source adds comes with it');
		tag(SOURCE, 'a');
		holds(actions()[0].pages, ['a', 'b', 'c'], 'the chosen page stays once the source leaves it');
		tag(SOURCE, 'site-wide');
		tag(SOURCE, 'site-wide');
		tag(SOURCE, 'd');
		holds(actions()[0].pages, ['a', 'c', 'd'], 'the chosen pages come back when the source is no longer site-wide');
		// Its own wording, so the detached source doesn't match it again.
		const text = organiser().querySelector('.fu-text');
		text.value = 'Fix the filters.';
		text.dispatchEvent(new window.Event('input', { bubbles: true }));
		click(organiser().querySelector(`.followup-source-detach[data-qid="${SOURCE}"]`));
		const kept = actions().find(item => item.id === 'fu-1');
		holds(kept.pages, ['a', 'c'], 'detaching the source takes only the page it brought');
		close();
	});

	await section(async () => {
		console.log('Actions merged, then the sources move');
		const { actions, tag, organiser, click, close } = boot({
			checklist: {
				[SOURCE]: { answer: 'no', pages: ['a'], recommendation: RECOMMENDATION },
				[COLOUR]: { answer: 'yes', pages: ['b'], recommendation: 'Add a text label beside each colour.' },
			},
		});
		const overlay = organiser();
		const made = actions().findIndex(item => item.sourceRecommendations.includes(COLOUR));
		overlay.querySelector('.followup-merge-target').value = String(made);
		overlay.querySelector('.followup-action-check[value="0"]').checked = true;
		click(overlay.querySelector('.followup-merge-selected'));
		holds(actions()[0].pages, ['a', 'b', 'c'], 'the merged action holds the pages of both');
		tag(SOURCE, 'd');
		tag(SOURCE, 'a');
		tag(COLOUR, 'd');
		tag(COLOUR, 'b');
		holds(actions()[0].pages, ['a', 'c', 'd'], 'the pages chosen for the merged-in action stay, and the source-only page goes');
		close();
	});

	await section(async () => {
		console.log('A finding deleted, and brought back');
		const { document, actions, click, close } = boot({
			checklist: {},
			findings: [{ id: 7, section: 'p1-automated', tool: 'axe', wcag: '1.1.1', description: 'No alternative text', recommendation: RECOMMENDATION, page: 'a', pages: ['a', 'b'], images: [] }],
		});
		holds(actions()[0].pages, ['a', 'b', 'c'], 'the finding brings its pages');
		click(document.querySelector('#finding-list-p1-automated .delete-finding-btn'));
		holds(actions()[0].pages, ['a', 'c'], 'deleting it takes only the page it brought');
		click(document.querySelector('.undo-toast-undo'));
		holds(actions()[0].pages, ['a', 'b', 'c'], 'Undo brings that page back');
		close();
	});

	await section(async () => {
		console.log('One phase\'s data deleted');
		const { actions, confirmDelete, close } = boot({
			checklist: {
				[SOURCE]: { answer: 'no', pages: ['a', 'b'], recommendation: RECOMMENDATION },
				[COLOUR]: { answer: 'yes', pages: ['d'], recommendation: 'Add a text label beside each colour.' },
			},
			followUpItems: [{ id: 'fu-1', text: 'Fix the filters.', pages: ['a', 'b', 'c', 'd'], sourcePages: ['b', 'd'], sourceRecommendations: [SOURCE, COLOUR] }],
		});
		await confirmDelete('#fs-phase3 .delete-phase-btn');
		const kept = actions().find(item => item.id === 'fu-1');
		holds(kept && kept.sourceRecommendations, [COLOUR], 'the other phase\'s source stays');
		holds(kept && kept.pages, ['a', 'c', 'd'], 'the chosen pages stay, and the page only the deleted source brought goes');
		close();
	});

	await section(async () => {
		console.log('A sample page deleted, and brought back');
		const { document, actions, tag, click, close } = boot();
		const button = () => document.querySelector('.sample-pages-manager .sp-delete[data-page-id="c"]');
		click(button());
		holds(actions()[0].pages, ['a'], 'a page that left the sample leaves the action');
		tag(SOURCE, 'b');
		click(document.querySelector('.undo-toast-undo'));
		tag(SOURCE, 'a');
		holds(actions()[0].pages, ['a', 'b', 'c'], 'Undo brings the chosen page back for good');
		close();
	});

	await section(async () => {
		console.log('An older audit that never recorded where its pages came from');
		const { actions, tag, close } = boot({
			followUpItems: [{ id: 'fu-1', text: 'Fix the filters.', pages: ['a', 'c'], sourceRecommendations: [SOURCE] }],
		});
		tag(SOURCE, 'b');
		tag(SOURCE, 'a');
		holds(actions()[0].pages, ['a', 'b', 'c'], 'it keeps every page it held');
		close();
	});

	if (failures) { console.error(`${failures} failed`); process.exit(1); }
	console.log('All passed');
	process.exit(0);
})();
