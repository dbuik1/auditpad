/* Smoke test: the statement choices an organisation makes in Report setup
   reach the statements its audits print.

   why-test: non-trivial logic – a layout choice crosses the setup, the stored profile and the statement builder

   Covered:
     - each kind of content opens its own wording, refuses angle brackets and
       keeps an emptied line as "print nothing";
     - Content people add moves up and down, and is taken out and put back;
     - a claim heading is left out when its answer is No;
     - criteria print in the shorter form;
     - a setup that changes nothing stores no layout of its own;
     - the contract refuses a heading, place or kind it does not know.

   Run: node tests/js/smoke_statement_layout_settings.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { VirtualConsole } = require('jsdom');
const { ROOT, bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench.js');
const { installIndexedDb } = require('./helpers/indexeddb-memory.js');
const { orderedIn } = require('./helpers/ordering.js');
const Bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const Choices = require(path.join(ROOT, 'app', 'workbench-setup-choices.js'));
const Wizard = require(path.join(ROOT, 'app', 'workbench-pack-wizard.js'));
const COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).reportSetup.settings;

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}
async function waitFor(test, what) {
	const deadline = Date.now() + 60000;
	for (;;) {
		const found = test();
		if (found) return found;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise(resolve => setTimeout(resolve, 10));
	}
}

async function openPage(storage) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		if (!/navigation/i.test(String(error && error.message))) console.error('JSDOM ERROR:', error && error.stack || error);
	});
	const page = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			installIndexedDb(win);
			win.localStorage.setItem('a11yAuditMode', 'linear');
			Object.entries(storage).forEach(([key, value]) => win.localStorage.setItem(key, value));
		},
	});
	await whenWorkbenchBooted(page.window);
	return { window: page.window, document: page.document, find: selector => page.document.querySelector(selector) };
}

const AUDIT = {
	projectDetails: {
		'project-title': 'Northgate', browsers: ['Chrome'], browserVersions: { Chrome: '125' }, peopleCanAdd: 'yes',
		peopleContent: [{ id: 'one', pageId: 'site-wide', who: 'anyone', kinds: ['pictures', 'documents', 'links'], pictureText: '' }],
	},
	samplePages: [], findings: [], followUpItems: [],
	checklist: { 'q-p2-error-contrast': { answer: 'no', reportText: 'Error messages are hard to read.' } },
	statement: { siteName: 'Northgate', complianceStatus: 'partially', burdenClaimed: 'no', outOfScopeClaimed: 'no' },
};

(async () => {
	const page = await openPage({});
	const { window, find } = page;
	const act = name => find(`.report-setup-overlay [data-act="${name}"]`).click();
	const field = name => find(`#rs-setting-${name}`);
	const type = (name, value) => {
		const input = field(name);
		input.value = value;
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
	};
	const pick = (name, value) => {
		const radio = find(`input[name="rs-setting-${name}"][value="${value}"]`);
		radio.checked = true;
		radio.dispatchEvent(new window.Event('change', { bubbles: true }));
	};
	const finish = async () => {
		for (let step = 0; step < 20 && !find('.rs-question [data-act="finish"]'); step += 1) act('next-setting');
		act('finish');
		await waitFor(() => find('.report-setup-overlay [data-act="start"]'), 'the finished screen');
	};
	const review = async id => {
		await finish();
		find(`[data-act="review-setting"][data-setting="${id}"]`).click();
	};
	const profile = () => JSON.stringify(Object.entries(window.localStorage).filter(([key]) => /^a11yLocalSetup/.test(key)).map(([, value]) => value));

	find('#setup-wizard-btn').click();
	await waitFor(() => find('[data-act="continue-team"]'), 'the working choice');
	act('continue-team');
	act('fettle-format');
	await review('peopleContent');
	check('a setup that changes nothing stores no layout of its own', !/contentPeopleAdd|whenNone|criterionForm/.test(profile()));

	const edit = kind => find(`[data-act="edit-kind"][data-kind="${kind}"]`);
	check('every kind is listed by name with its own Edit button', Bank.contentKinds.every(kind => edit(kind.id).getAttribute('aria-label') === `Edit ${window.WorkbenchCopy.peopleContent.kinds[kind.id]}`));
	edit('pictures').click();
	check('Edit opens the wording Auditpad would print and moves into it',
		edit('pictures').getAttribute('aria-expanded') === 'true' && window.document.activeElement === field('pictures')
		&& field('pictures').value === Bank.contentKinds.find(kind => kind.id === 'pictures').line);
	type('pictures', 'Pictures people add may be <b>undescribed</b>.');
	act('next-setting');
	check('angle brackets are refused beside the wording', field('pictures')?.getAttribute('aria-invalid') === 'true'
		&& find('#rs-setting-pictures-error').textContent === COPY.lineInvalid);
	type('pictures', 'Pictures from visitors may have no description.');
	edit('links').click();
	type('links', '');

	await review('outline');
	const outline = () => Array.from(page.document.querySelectorAll('.rs-outline li')).map(item => item.firstChild.textContent);
	const block = () => outline().findIndex(text => text.includes(COPY.outline.block));
	const start = block();
	check('the block starts after the regulations heading', outline()[start - 1] === COPY.outline.parts.nonCompliance, outline().join(' | '));
	act('move-up');
	check('the first place has nothing above it to move to', block() === start - 1 && find('[data-act="move-up"]').disabled
		&& window.document.activeElement === find('[data-act="move-down"]'));
	act('move-down');
	act('move-down');
	act('move-down');
	check('it moves one part at a time and says where it is', outline()[block() - 1] === COPY.outline.parts.outOfScope
		&& find('.report-setup-overlay [role="status"]').textContent === COPY.outline.moved(COPY.outline.parts.outOfScope));
	act('toggle-block');
	check('taken out, it says so and offers to come back', outline().some(text => text.includes(COPY.outline.notPrinted))
		&& find('[data-act="toggle-block"]').textContent === COPY.outline.putBack && !find('[data-act="move-up"]'));
	act('toggle-block');
	check('put back, it keeps its place', outline()[block() - 1] === COPY.outline.parts.outOfScope);
	pick('burden', 'omit');
	await review('criteria');
	pick('form', 'short');
	await finish();

	const kept = Object.fromEntries(Object.entries(window.localStorage));
	const later = await openPage({ ...kept, a11yAuditData: JSON.stringify(AUDIT) });
	const preview = later.find('.statement-panel .statement-live-preview').innerHTML;
	check('the statement prints the organisation\u2019s line, and none for the kind it emptied',
		preview.includes('<li>pictures from visitors may have no description') && !preview.includes('may not say where they go'), preview);
	check('it prints the block where it was moved to', orderedIn(preview, 'within the scope of the accessibility regulations', 'People can also add their own content to Northgate, so:', 'doing to improve accessibility'));
	check('the burden heading is left out and the other claim keeps its own', !preview.includes('Disproportionate burden') && preview.includes('no content is outside the scope'));
	check('criteria print in the shorter form', preview.includes('>1.4.3 \u2013 Contrast (Minimum)</a>'));

	const settled = Choices.settle(Wizard.fromBlank(), {
		origin: 'new', reportContent: require(path.join(ROOT, 'app', 'report-content-contract.js')), chosen: [], answers: {},
	});
	check('the layout choices are never left as open questions',
		settled.settings.filter(setting => ['criteria', 'peopleContent', 'outline'].includes(setting.id)).map(setting => setting.state).join() === 'known,known,known');

	const refused = template => {
		try { Bank.effectiveContentProfile({ values: { statementTemplate: template } }); return false; } catch (error) { return /statementTemplate/.test(error.message); }
	};
	check('only the claim headings can be left out', refused({ whenNone: { nonCompliance: 'omit' } }) && !refused({ whenNone: { outOfScope: 'omit' } }));
	check('an unknown place or kind is refused', refused({ contentPeopleAdd: { after: 'contacts' } }) && refused({ contentPeopleAdd: { wording: { games: 'Games.' } } }));

	console.log(failures ? `\nFAILED (${failures})` : '\nAll statement layout checks passed');
	process.exit(failures ? 1 : 0);
})();
