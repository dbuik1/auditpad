// Logging something people can add files it into the right checks.
//
// why-test: logic – each kind an auditor logs has to reach exactly the checks
// it bears on, and must never touch a check the auditor has answered.
'use strict';

const { bootWorkbench } = require('./helpers/boot-workbench');

let failures = 0;
function check(condition, label) {
	console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
	if (!condition) failures += 1;
}
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// Written out by hand, so a change to the shared map has to be meant.
const EXPECTED = {
	plain: [],
	formatted: ['q-p4-heading-markup', 'q-p4-list-markup'],
	code: ['q-p1-text-contrast', 'q-p2-keyboard-access', 'q-p4-name-role-value'],
	pictures: ['q-p1-alttext-exists', 'q-p1-alttext-infographic'],
	links: ['q-p1-links-meaningful'],
	documents: ['q-p5-pdf-accessible'],
	media: ['q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript'],
};
const WRITTEN = 'The auditor wrote this.';

function boot(details = {}, checklist = {}) {
	return bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails: { 'project-title': 'Sample', ...details },
				samplePages: [{ id: 'p1', name: 'Discussion', url: '' }, { id: 'p2', name: 'Reviews', url: '' }],
				checklist,
				findings: [],
			}));
		},
	});
}

function app(session) {
	const { window, document } = session;
	const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
	const stored = () => {
		window.dispatchEvent(new window.Event('pagehide'));
		return JSON.parse(window.localStorage.getItem('a11yAuditData'));
	};
	return {
		stored,
		choose(id, value) {
			const field = document.getElementById(id);
			field.value = value;
			fire(field, 'change');
		},
		open: () => document.getElementById('log-people-content-btn').click(),
		tick: kind => document.querySelector(`input[name="people-content-kind"][value="${kind}"]`).click(),
		submit: () => document.querySelector('#people-content-form [type="submit"]').click(),
		log(kind, page = 'p1', who = 'account') {
			this.open();
			this.choose('people-content-page', page);
			this.choose('people-content-who', who);
			this.tick(kind);
			this.submit();
		},
		suggested: () => [...new Set(Array.from(document.querySelectorAll('.people-content-hint'))
			.map(hint => hint.closest('.element-hint-slot').dataset.qid))],
		hint: qId => document.querySelector(`.element-hint-slot[data-qid="${qId}"] .people-content-hint`),
	};
}

Object.entries(EXPECTED).forEach(([kind, ids]) => {
	const session = boot();
	const page = app(session);
	page.log(kind);
	check(same(page.suggested(), ids), `${kind} reaches ${ids.join(', ') || 'no check'} (got ${page.suggested().join(', ') || 'none'})`);
	check(ids.every(id => /People with an account/.test(page.hint(id)?.textContent) && /Discussion/.test(page.hint(id)?.textContent)),
		`${kind}: each suggestion names who can add it and where`);
	const saved = page.stored();
	check(saved.projectDetails.peopleCanAdd === 'yes' && saved.projectDetails.contentAuthoring === true, `${kind}: logging it answers the question with Yes`);
	check(!Object.values(saved.checklist || {}).some(entry => entry?.answer || entry?.reportText), `${kind}: no check is answered or written`);
	session.close();
});

{
	const session = boot({}, {
		'q-p1-alttext-exists': { answer: 'no', reportText: WRITTEN },
		'q-p1-alttext-infographic': { answer: 'yes' },
	});
	const page = app(session);
	page.log('pictures');
	const hint = page.hint('q-p1-alttext-exists');
	check(!!hint && !hint.querySelector('.people-content-use'), 'a check with wording is told, and offered no button that would write over it');
	check(page.stored().checklist['q-p1-alttext-exists'].reportText === WRITTEN, 'the wording the auditor wrote is untouched');
	page.hint('q-p1-alttext-infographic').querySelector('.people-content-use').click();
	const filled = page.stored().checklist['q-p1-alttext-infographic'];
	check(/charts or infographics/.test(filled?.reportText) && filled.answer === 'yes', 'the button fills a check’s empty wording and leaves its answer alone');
	session.close();
}

for (const name of ['people-can-add', 'g-people-can-add']) {
	const session = boot();
	const page = app(session);
	if (name === 'g-people-can-add') session.document.getElementById('tab-guided').click();
	const unsure = session.document.querySelector(`input[name="${name}"][value="unsure"]`);
	check(!!unsure?.checked && !page.stored().projectDetails.peopleCanAdd, `${name}: a new audit shows Not sure yet and records no answer`);
	unsure?.click();
	check(page.stored().projectDetails.peopleCanAdd === 'unsure', `${name}: selecting it there and then records it`);
	session.close();
}

{
	const session = boot({ contentAuthoring: true, contentAuthoringCapabilities: ['images', 'links'] });
	const page = app(session);
	check(session.document.querySelector('input[name="people-can-add"]:checked')?.value === 'yes', 'an audit with the older box ticked reads as Yes');
	session.document.querySelector('input[name="people-can-add"][value="no"]').click();
	const saved = page.stored().projectDetails;
	check(saved.peopleCanAdd === 'no' && saved.contentAuthoring === false && same(saved.contentAuthoringCapabilities, ['images', 'links']),
		'No is recorded and the capabilities it had are kept');
	session.document.querySelector('input[name="people-can-add"][value="unsure"]').click();
	const unsure = page.stored().projectDetails;
	check(unsure.peopleCanAdd === 'unsure' && unsure.contentAuthoring === false, 'Not sure yet is recorded as an answer once it is chosen');
	session.close();
	const reopened = boot(unsure);
	check(app(reopened).stored().projectDetails.peopleCanAdd === 'unsure'
		&& reopened.document.querySelector('input[name="people-can-add"]:checked')?.value === 'unsure', 'and stays an answer after reopening');
	reopened.close();
}

{
	const session = boot();
	const page = app(session);
	const { document } = session;
	page.open();
	page.submit();
	check(document.getElementById('people-content-page').getAttribute('aria-invalid') === 'true' && !page.stored().projectDetails.peopleContent?.length,
		'an empty dialog saves nothing and names what is missing');
	page.choose('people-content-page', 'p2');
	page.choose('people-content-who', 'staff');
	page.tick('pictures');
	document.querySelector('input[name="people-content-picture"][value="no"]').click();
	document.querySelector('.people-content-log-finding').click();
	check(page.stored().projectDetails.peopleContent?.[0]?.pictureText === 'no', 'logging the finding keeps the entry');
	check(!document.getElementById('finding-modal-overlay').classList.contains('is-hidden')
		&& Array.from(document.getElementById('finding-page').selectedOptions).some(option => option.value === 'p2')
		&& /1\.1\.1/.test(document.getElementById('finding-wcag').value)
		&& /Reviews/.test(document.getElementById('finding-description').value),
	'the finding opens with the page, the criterion and a description');
	const attach = document.getElementById('attach-to-question-group');
	check(!attach.classList.contains('is-hidden'), 'the picture finding offers the check picker');
	const question = 'q-p1-alttext-exists';
	const description = document.getElementById('finding-description').value;
	attach.querySelector('details summary')?.click();
	attach.querySelector(`input[value="${question}"]`).click();
	document.querySelector('#finding-form [type="submit"]').click();
	const saved = page.stored();
	check(saved.checklist[question]?.details === description && same(saved.checklist[question]?.pages || [], ['p2'])
		&& !saved.findings.length, 'attaching the picture finding files it against the selected check and page');
	session.close();
}

{
	const session = boot();
	const page = app(session);
	const { document } = session;
	page.log('links');
	document.querySelector('.people-content-delete').click();
	check(!page.stored().projectDetails.peopleContent.length && !page.suggested().length, 'deleting an entry takes its suggestions with it');
	document.querySelector('.undo-toast-undo').click();
	check(page.stored().projectDetails.peopleContent.length === 1 && same(page.suggested(), EXPECTED.links), 'undo brings both back');
	session.close();
}

// The statement on the page says what the audit says now, whichever of the two
// controls changed the answer.
for (const prefix of ['', 'g-']) {
	const entry = { id: 'photos', pageId: 'p1', who: 'staff', kinds: ['pictures'], pictureText: 'no', scanner: { pageId: 'p1', who: 'staff', kinds: ['pictures'], pictureText: 'no' } };
	const session = boot({ peopleCanAdd: 'yes', contentAuthoring: true, peopleContent: [entry] });
	const page = app(session);
	const { document } = session;
	document.querySelector('#fs-statement .legend-toggle')?.click();
	if (prefix) document.getElementById('tab-guided').click();
	const answer = value => document.querySelector(`input[name="${prefix}people-can-add"][value="${value}"]`).click();
	const says = () => /can also add their own content/.test(document.querySelector('#fs-statement .statement-live-preview')?.textContent || '');
	const name = prefix ? 'guided card' : 'Project details';
	check(says(), `${name}: the statement lists what people can add`);
	for (const value of ['unsure', 'yes', 'no', 'yes']) {
		answer(value);
		check(says() === (value === 'yes'), `${name}: the statement follows a change to ${value}`);
	}
	document.querySelector('.people-content-edit').click();
	page.tick('links');
	page.submit();
	const saved = page.stored().projectDetails.peopleContent[0];
	check(same(saved.kinds, ['pictures', 'links']) && same(saved.scanner?.kinds || [], ['pictures']),
		`${name}: an entry edited here keeps what the Scanner last sent for it`);
	document.querySelector('.people-content-delete').click();
	const offered = () => { const slot = document.querySelector('[data-statement-target="userContent"]')?.closest('.insert-example-slot'); return !!slot && !slot.classList.contains('is-hidden'); };
	check(offered(), `${name}: with no entries the statement offers its own wording`);
	answer('no');
	check(!offered(), `${name}: and withdraws it when the answer is No`);
	session.close();
}

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
