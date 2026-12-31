// why-test: data loss – a finding logged by hand must stay editable, and keep its page when it is attached to a check.
//
// Run: node tests/js/smoke_finding_by_hand.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const { bootWorkbench } = require('./helpers/boot-workbench.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const KEY = 'a11yAuditData';
const CHECK = 'q-p1-color-only';

(async () => {
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yTutorialInvite', 'done');
			win.localStorage.setItem(KEY, JSON.stringify({
				auditorName: '', projectDetails: { 'project-title': 'Test', automatedTools: ['axe'] },
				samplePages: [{ id: 'home', name: 'Home', url: 'https://example.com/' }, { id: 'news', name: 'News', url: 'https://example.com/news' }],
				findings: [{ id: 5, section: 'manual', wcag: '1.4.1', wcagText: '1.4.1 Use of Color', wcagCriteria: [{ wcag: '1.4.1', wcagText: '1.4.1 Use of Color' }], description: 'Red alone marks errors', images: [], page: 'home', pages: ['home'], tool: '' }],
				checklist: {}, pageElements: [], followUpItems: [], preferences: {},
			}));
		},
	});
	await wait(50);
	const saved = () => JSON.parse(window.localStorage.getItem(KEY));
	const summary = document.querySelector('.page-summary');
	document.querySelector('#fs-summary > legend .legend-toggle').click();
	document.querySelectorAll('#fs-summary details').forEach(d => { d.open = true; });
	await wait(200);

	console.log('Findings by page');
	check(!summary.querySelector('.is-pass'), 'no page is called clear while checks are unanswered');
	const row = () => summary.querySelector('[data-page-row="home"]');
	row().open = true;
	row().querySelector('.edit-page-finding-btn').click();
	const description = document.getElementById('finding-description');
	check(description.value === 'Red alone marks errors', 'Edit opens the finding', description.value);
	description.value = 'Red alone marks required fields';
	document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	await wait(1200);
	check(saved().findings.length === 1 && saved().findings[0].description === 'Red alone marks required fields' && saved().findings[0].section === 'manual', 'the edit is saved to the same finding');
	check(row().open, 'the page row stays open');
	// Sets whether the News page is ticked, and saves the open finding.
	const saveWithNews = async ticked => {
		document.querySelector('.page-summary .edit-page-finding-btn').click();
		const news = Array.from(document.querySelectorAll('#finding-page-options input')).find(input => input.value === 'news');
		if (news.checked !== ticked) {
			news.checked = ticked;
			news.dispatchEvent(new window.Event('change', { bubbles: true }));
		}
		document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		await wait(1200);
		return saved().findings[0].pages.join();
	};
	check(await saveWithNews(true) === 'home,news', 'every page chosen is saved');
	check(await saveWithNews(true) === 'home,news', 'and kept when the finding is saved again');
	check(await saveWithNews(false) === 'home', 'a page can be taken off');
	row().querySelector('.delete-page-finding-btn').click();
	await wait(1200);
	check(saved().findings.length === 0, 'Delete removes it');
	document.querySelector('.undo-toast-undo').click();
	await wait(1200);
	check(saved().findings.length === 1, 'Undo brings it back');

	console.log('Attached to a check');
	document.getElementById('add-evidence-btn').click();
	const box = Array.from(document.querySelectorAll('#finding-page-options input')).find(input => input.value === 'home');
	box.checked = true;
	box.dispatchEvent(new window.Event('change', { bubbles: true }));
	document.getElementById('finding-attach-q').value = CHECK;
	document.getElementById('finding-attach-q').dispatchEvent(new window.Event('change', { bubbles: true }));
	description.value = 'Errors are red only';
	document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	await wait(1200);
	const record = saved().checklist[CHECK] || {};
	check(record.details === 'Errors are red only', 'the text is in the check\'s notes', JSON.stringify(record));
	check(Array.isArray(record.pages) && record.pages.includes('home'), 'the page chosen first is kept', JSON.stringify(record));

	console.log('Sample pages');
	const confirm = () => document.querySelector('.auto-all-pages-tested-cb');
	check(confirm() && !confirm().disabled, 'the all-pages confirmation is offered with a page in the sample');
	const manager = document.querySelector('.sample-pages-manager');
	manager.querySelector('.sp-delete').click();
	manager.querySelector('.sp-delete').click();
	check(confirm().disabled, 'it is locked once the last page goes');
	manager.querySelector('.sp-add-name').value = 'Contact';
	manager.querySelector('.sp-add-btn').click();
	check(!confirm().disabled, 'adding a page unlocks it at once');
	check(document.activeElement === manager.querySelector('.sp-add-name'), 'focus stays in the add form');
	manager.querySelector('.sp-edit').click();
	manager.querySelector('.sp-edit-name').value = 'Contact us';
	manager.querySelector('.sp-edit-save').click();
	await wait(1200);
	check(saved().samplePages[0].name === 'Contact us', 'a page can be renamed');
	close();
	if (failures) { console.error(`${failures} failed`); process.exit(1); }
	console.log('All passed');
})();
