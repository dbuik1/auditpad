// Focused smoke for a Linear check card's "Found on which pages?" control.
//
// Proves: with six sample pages the card keeps the aria-pressed chip row;
// with seven it draws the shared filterable checkbox picker (one checkbox
// row per page and a Site-wide row, a labelled multi-select group, a filter
// described by a live count); ticking a page writes the same `pages` array
// the chips write, keeps Site-wide exclusive of individual pages, keeps
// focus on the ticked row and keeps the filter's text; the filter narrows
// the page rows but never hides Site-wide; and removing a page drops the
// card back to the chip row with its selection intact.
//
// Run: node tests/js/smoke_linear_page_scope_picker.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const { bootWorkbench } = require('./helpers/boot-workbench.js');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const QID = 'q-p2-keyboard-access';
const pages = n => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Page ${i + 1}`, url: `https://example.test/${i + 1}` }));

function boot(pageCount) {
	const seed = {
		projectDetails: { 'project-title': 'Page scope smoke', 'project-url': 'https://example.test', browsers: ['Chrome'], browserVersions: { Chrome: '125' }, automatedTools: ['WAVE'] },
		samplePages: pages(pageCount),
		checklist: { [QID]: { answer: 'no', pages: ['p1'], reportText: 'The carousel cannot be reached with the keyboard.' } },
		findings: [],
		elementLog: [],
	};
	const booted = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditMode', 'linear');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
		},
	});
	booted.document.getElementById('expand-all-btn')?.click();
	return booted;
}

function storedPages(window) {
	return JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}').checklist?.[QID]?.pages;
}

(async () => {
	const wait = () => new Promise(resolve => setTimeout(resolve, 0));

	console.log('Six sample pages keep the chip row');
	{
		const { window, document, close } = boot(6);
		const picker = document.querySelector(`.linear-evidence-editor .page-picker[data-question-id="${QID}"]`);
		assert(!!picker, 'the failing Linear check renders its page scope');
		const chips = picker ? Array.from(picker.querySelectorAll('.page-tag')) : [];
		assert(chips.length === 7, 'six page chips and Site-wide');
		assert(!picker?.querySelector('.picker'), 'no picker at the threshold');
		assert(picker?.querySelector('.page-tags')?.getAttribute('role') === 'group', 'the chips sit in a labelled group');
		const second = chips.find(c => c.dataset.pageId === 'p2');
		second?.dispatchEvent(new window.Event('click', { bubbles: true }));
		await wait();
		const again = picker.querySelector('.page-tag[data-page-id="p2"]');
		assert(again?.getAttribute('aria-pressed') === 'true', 'a chip toggles on');
		assert(document.activeElement === again, 'focus stays on the toggled chip');
		assert(JSON.stringify(storedPages(window)) === JSON.stringify(['p1', 'p2']), 'the chip writes the pages array');
		close?.();
	}

	console.log('Seven sample pages draw the picker');
	{
		const { window, document, close } = boot(7);
		const container = document.querySelector(`.linear-evidence-editor .page-picker[data-question-id="${QID}"]`);
		assert(!!container, 'the failing Linear check renders its page scope');
		assert(!container?.querySelector('.page-tag'), 'no chips past the threshold');
		const picker = container?.querySelector('.picker.page-scope-picker');
		assert(!!picker, 'the shared picker renders');
		const label = picker?.querySelector('.field-label');
		const filter = picker?.querySelector('input[type="search"].picker-filter');
		const list = picker?.querySelector('.picker-list');
		const count = picker?.querySelector('.picker-count');
		assert(label?.textContent.trim() === window.WorkbenchCopy.reportPreview.page, 'the picker keeps the chip row\'s label');
		assert(label?.getAttribute('for') === filter?.id, 'the label names the filter');
		assert(list?.getAttribute('role') === 'group' && list.getAttribute('aria-labelledby') === label?.id, 'the list is a group named by the label');
		assert(count?.getAttribute('aria-live') === 'polite' && (filter?.getAttribute('aria-describedby') || '').split(' ').includes(count.id), 'the filter is described by a live count');
		const boxes = () => Array.from(container.querySelectorAll('.picker-option input[type="checkbox"]'));
		assert(boxes().length === 8, 'seven page rows and Site-wide');
		assert(boxes().every(cb => cb.closest('label')?.getAttribute('for') === cb.id), 'every row is one label around its checkbox');
		assert(boxes().find(cb => cb.value === 'p1')?.checked === true, 'the stored page shows ticked');
		assert(count?.textContent === window.WorkbenchCopy.pageScope.count(null, 1), 'the count names the selection');

		filter.value = 'Page 7';
		filter.dispatchEvent(new window.Event('input', { bubbles: true }));
		assert(boxes().map(cb => cb.value).join(',') === 'p7,site-wide', 'the filter narrows the pages and keeps Site-wide');
		assert(count.textContent === window.WorkbenchCopy.pageScope.count(1, 1), 'the count reports the matches');

		const seventh = boxes().find(cb => cb.value === 'p7');
		seventh.focus();
		seventh.checked = true;
		seventh.dispatchEvent(new window.Event('change', { bubbles: true }));
		await wait();
		const after = boxes().find(cb => cb.value === 'p7');
		assert(after?.checked === true, 'the ticked page stays ticked');
		assert(document.activeElement === after, 'focus stays on the ticked row');
		assert(container.querySelector('.page-scope-filter')?.value === 'Page 7', 'the filter keeps its text');
		assert(JSON.stringify(storedPages(window)) === JSON.stringify(['p1', 'p7']), 'the picker writes the same pages array');

		const site = boxes().find(cb => cb.value === 'site-wide');
		site.checked = true;
		site.dispatchEvent(new window.Event('change', { bubbles: true }));
		await wait();
		assert(JSON.stringify(storedPages(window)) === JSON.stringify(['site-wide']), 'Site-wide replaces individual pages');
		assert(boxes().filter(cb => cb.checked).map(cb => cb.value).join(',') === 'site-wide', 'only Site-wide shows ticked');

		const page = boxes().find(cb => cb.value === 'p7');
		page.checked = true;
		page.dispatchEvent(new window.Event('change', { bubbles: true }));
		await wait();
		assert(JSON.stringify(storedPages(window)) === JSON.stringify(['p7']), 'a page replaces Site-wide');

		// Dropping back to six pages restores the chip row with the same choice.
		const remove = document.querySelector('.sp-delete[data-page-id="p1"]');
		assert(!!remove, 'the sample page manager offers Delete page');
		remove?.dispatchEvent(new window.Event('click', { bubbles: true }));
		await wait();
		const remaining = JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}').samplePages || [];
		assert(remaining.length === 6, 'one sample page is removed');
		const fresh = document.querySelector(`.linear-evidence-editor .page-picker[data-question-id="${QID}"]`);
		assert(!fresh?.querySelector('.picker') && fresh?.querySelectorAll('.page-tag').length === 7, 'six pages draw the chip row again');
		assert(fresh?.querySelector('.page-tag[data-page-id="p7"]')?.getAttribute('aria-pressed') === 'true', 'the chip row shows the same selection');
		close?.();
	}

	console.log('Deleting a sample page can be undone without losing later edits');
	{
		const { window, document, close } = boot(6);
		const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}');
		document.querySelector('.sp-delete[data-page-id="p1"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
		await wait();
		assert(!stored().samplePages.some(p => p.id === 'p1') && !(storedPages(window) || []).includes('p1'), 'the deleted page leaves the sample and the answer');
		const undo = document.querySelector('#undo-toast .undo-toast-undo');
		assert(!!undo && !undo.hidden, 'the deletion offers Undo');
		document.querySelector('.page-picker .page-tag[data-page-id="p3"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
		await wait();
		undo?.dispatchEvent(new window.Event('click', { bubbles: true }));
		await wait();
		assert(stored().samplePages[0]?.id === 'p1' && stored().samplePages.length === 6, 'the page returns at its position');
		const back = storedPages(window) || [];
		assert(back.includes('p1') && back.includes('p3'), 'the answer takes the page back and keeps the tag added since');
		close?.();
	}

	console.log(failures ? `\n${failures} failure(s)` : '\nAll Linear page scope picker checks passed');
	process.exit(failures ? 1 : 0);
})();
