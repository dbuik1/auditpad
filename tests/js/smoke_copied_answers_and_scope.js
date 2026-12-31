// why-test: bug – unconfirmed copied answers counted as tested, and an edit narrowed a site-wide finding
// Proves, in the real Workbench: the review counts leave out an answer copied
// from last year until it is confirmed; the conformance report names no
// assistive technology on the word of one; saving an older finding that
// prints as Site-wide leaves its scope alone, and so does merging two; and
// clearing the last finding also clears its filters.
//
// Run: node tests/js/smoke_copied_answers_and_scope.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { VirtualConsole } = require('jsdom');
const acr = require('../../app/report-acr.js');
const { bootWorkbench } = require('./helpers/boot-workbench');

let failures = 0;
function check(ok, label, detail) {
	if (ok) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}`, detail ?? '');
	failures++;
}

const PASSES = ['q-p2-keyboard-trap', 'q-p2-time-limits'];
const pages = [{ id: 'home', name: 'Home', url: 'https://example.test/' }, { id: 'search', name: 'Search', url: 'https://example.test/search' }];
const oldFinding = (id, text, ids = ['home', 'search']) => ({
	id, section: 'p1-automated', tool: 'axe', wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value',
	wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], pages: ids, page: ids[0], description: text, images: [],
});
const audit = (findings, retest) => ({
	projectDetails: { 'project-title': 'Invented service', 'project-url': 'https://example.test/' },
	samplePages: pages, followUpItems: [], findings,
	checklist: Object.fromEntries(PASSES.concat('q-p3-tts-ios').map(id => [id, { answer: 'yes', reportText: '' }])),
	...(retest ? { retest: { baseTitle: 'Invented service', copiedAnswers: retest } } : {}),
});

function open(data) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => { if (!/navigation|getContext/i.test(err.message)) console.error('JSDOM ERROR:', err.stack); });
	const app = bootWorkbench({ virtualConsole, beforeScripts(win) {
		win.localStorage.setItem('a11yTutorialInvite', 'done');
		win.localStorage.setItem('a11yAuditMode', 'linear');
		win.localStorage.setItem('a11yAuditData', JSON.stringify(data));
	} });
	app.document.getElementById('expand-all-btn')?.click();
	app.stored = () => {
		app.window.dispatchEvent(new app.window.Event('pagehide'));
		return JSON.parse(app.window.localStorage.getItem('a11yAuditData'));
	};
	app.fire = (node, type) => node.dispatchEvent(new app.window.Event(type, { bubbles: true, cancelable: true }));
	app.row = id => app.document.querySelector(`#finding-list-p1-automated .finding-item[data-finding-id="${id}"]`);
	return app;
}

function counts(data) {
	const app = open(data);
	app.document.getElementById('export-json-btn').click();
	const rollup = app.document.querySelector('.final-review-overlay .criterion-rollup').textContent.replace(/\s+/g, ' ');
	app.close();
	return { answered: [...rollup.matchAll(/(\d+) of \d+/g)].reduce((sum, match) => sum + Number(match[1]), 0), rollup };
}

console.log('Copied answers');
{
	const confirmed = counts(audit([]));
	const copied = counts(audit([], PASSES.concat('q-p3-tts-ios')));
	check(confirmed.answered === 3, 'answers given this year are counted', JSON.stringify(confirmed));
	check(copied.answered === 0, 'the report section status leaves them out', copied.rollup);

	const methods = data => JSON.stringify(acr.buildAcr(data, { generationDate: '2026-01-01' }).details.find(entry => entry.key === 'methods'));
	check(methods(audit([])).includes('VoiceOver'), 'an answer given this year names its assistive technology');
	check(!methods(audit([], ['q-p3-tts-ios'])).includes('VoiceOver'), 'a copied one names none');
}

console.log('Finding scope');
{
	const app = open(audit([oldFinding(1, 'First.'), oldFinding(2, 'Second.'), oldFinding(3, 'Third.', ['home'])]));
	app.row(1).querySelector('.edit-finding-btn').click();
	check(app.document.getElementById('finding-site-wide').checked, 'an older finding on every page opens as Site-wide');
	app.document.getElementById('finding-description').value = 'First, reworded.';
	app.fire(app.document.getElementById('finding-form'), 'submit');
	check(app.stored().findings[0].siteWide === true && app.stored().findings[0].description === 'First, reworded.', 'saving it leaves the scope alone', JSON.stringify(app.stored().findings[0]));
	app.row(3).querySelector('.edit-finding-btn').click();
	check(!app.document.getElementById('finding-site-wide').checked, 'one on a single page does not');
	app.close();

	const merging = open(audit([oldFinding(1, 'First.'), oldFinding(2, 'Second.')]));
	merging.document.querySelectorAll('#finding-list-p1-automated .finding-select-checkbox').forEach(box => { box.checked = true; merging.fire(box, 'change'); });
	merging.document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-merge').click();
	check(merging.stored().findings.length === 1 && merging.stored().findings[0].siteWide === true, 'merging two leaves it alone too', JSON.stringify(merging.stored().findings));
	const page = merging.document.querySelector('.finding-filters [data-filter="page"]');
	page.value = 'site-wide';
	merging.fire(page, 'change');
	check(!!merging.document.querySelector('#finding-list-p1-automated .finding-item'), 'the Site-wide filter shows it');
	merging.close();

	const filtered = open(audit([oldFinding(1, 'First.')]));
	const search = filtered.document.querySelector('.finding-filters [data-filter="search"]');
	search.value = 'First';
	filtered.fire(search, 'input');
	filtered.row(1).querySelector('.delete-finding-btn').click();
	check(search.value === '', 'the last finding takes its filters with it', search.value);
	filtered.close();
}

console.log(failures ? `\nFAILED (${failures})` : '\nAll copied answer and scope checks passed.');
process.exit(failures ? 1 : 0);
