// why-test: data-loss – a backup taken before Final report had been drawn left
// out the follow-up actions, and a print left out the checks still waiting.
//
// Closed sections are built in the background after the page opens. A file or
// a print made before that must match one made afterwards, and opening an audit
// must not count as changing it.
//
// Run: node tests/js/smoke_audit_before_sections.js
'use strict';

process.on('unhandledRejection', error => { console.error('UNHANDLED:', error && error.stack || error); process.exit(2); });

const { bootWorkbench, section } = require('./helpers/boot-workbench');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`PASS: ${label}`); return; }
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
	failures += 1;
}

function until(condition, timeoutMs = 30000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise(resolve => {
		(function poll() {
			if (condition() || Date.now() > deadline) { resolve(condition()); return; }
			setTimeout(poll, 10);
		})();
	});
}

const audit = extra => Object.assign({
	auditId: '4a1d7c02-6b35-4f0e-8d11-2e9f3a5b7c60',
	revision: 2,
	updatedAt: '2026-11-01T09:00:00.000Z',
	projectDetails: { 'project-title': 'Example Service', browsers: ['Chrome'], browserVersions: {}, contacts: [], automatedTools: [] },
	samplePages: [{ id: 'p-home', name: 'Home', url: 'https://example.invalid/' }],
	checklist: {
		'q-p1-page-title': { answer: 'no', recommendation: 'Name each page after its content', pages: ['p-home'] },
		's-follow-up-text': { details: '- Ask for a retest' },
	},
	findings: [{ id: 'f1', section: 'p1-automated', description: 'An image has no text alternative', tool: 'axe', wcag: '1.1.1', page: 'p-home', pages: ['p-home'], recommendation: 'Write a text alternative' }],
	elementLog: [], elementInventory: {}, preferences: {},
}, extra);

function boot(stored) {
	const files = [];
	const page = bootWorkbench({
		layout: true,
		beforeScripts(win) {
			const { Blob } = win;
			win.Blob = function (parts, options) { files.push(String(parts[0])); return new Blob(parts, options); };
			win.URL.createObjectURL = () => 'blob:smoke';
			win.URL.revokeObjectURL = () => {};
			win.HTMLAnchorElement.prototype.click = () => {};
			win.localStorage.setItem('a11yTutorialInvite', 'dismissed');
			if (stored) win.localStorage.setItem('a11yAuditData', JSON.stringify(stored));
		},
	});
	const { document, window } = page;
	page.waiting = () => Array.from(document.querySelectorAll('#audit-form [data-section]')).filter(part => !part.dataset.built).map(part => part.dataset.section);
	page.click = element => element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
	page.backup = () => {
		page.click(document.getElementById('backup-now-btn'));
		const kept = JSON.parse(files.pop());
		delete kept.exportedAt;
		return kept;
	};
	return page;
}

const actions = kept => (kept.followUpItems || []).map(item => item.text);

(async () => {
	const shapes = {
		'an audit with recommendations': audit(),
		'an audit with nothing to follow up': audit({ checklist: {}, findings: [] }),
	};
	for (const [name, stored] of Object.entries(shapes)) {
		await section(async () => {
			const page = boot(stored);
			check(`${name}: sections are still waiting when the page opens`, page.waiting().includes('summary'), page.waiting().join(', '));
			const early = page.backup();
			await until(() => !page.waiting().length && page.document.querySelector('#fs-statement .statement-panel')?.childElementCount);
			const late = page.backup();
			const changed = Object.keys(Object.assign({}, early, late)).filter(key => JSON.stringify(early[key]) !== JSON.stringify(late[key]));
			check(`${name}: a backup holds the same before and after they are built`, changed.length === 0,
				changed.map(key => `${key}: ${JSON.stringify(early[key])} then ${JSON.stringify(late[key])}`).join('\n  ').slice(0, 1200));
			const kept = JSON.parse(page.window.localStorage.getItem('a11yAuditData'));
			check(`${name}: the stored audit holds the same actions, at the same revision`,
				JSON.stringify(actions(kept)) === JSON.stringify(actions(late)) && kept.revision === stored.revision && kept.updatedAt === stored.updatedAt,
				JSON.stringify([actions(kept), kept.revision, kept.updatedAt]));
			page.close();
		});
	}

	await section(async () => {
		const page = boot(audit());
		check('the first backup holds every follow-up action', JSON.stringify(actions(page.backup())) === JSON.stringify(['Ask for a retest', 'Name each page after its content', 'Write a text alternative']),
			actions(page.backup()).join(' | '));
		page.close();
	});

	await section(async () => {
		const page = boot(audit());
		const { document, window } = page;
		page.click(document.querySelector('#fs-phase2 > legend .legend-toggle'));
		const field = document.querySelector('#audit-form [data-question-id="q-p1-page-title"][data-input-key="recommendation"]');
		check('a check opens while Final report is still waiting', !!field && page.waiting().includes('summary'), page.waiting().join(', '));
		const other = document.querySelector('#audit-form [data-question-id="q-p1-alttext-exists"] input[value="no"]');
		other.checked = true;
		other.dispatchEvent(new window.Event('change', { bubbles: true }));
		const added = document.querySelector('#audit-form [data-question-id="q-p1-alttext-exists"][data-input-key="recommendation"]');
		added.value = 'Describe every image';
		added.dispatchEvent(new window.Event('input', { bubbles: true }));
		check('a follow-up action written before then is in the backup', page.waiting().includes('summary') && actions(page.backup()).includes('Describe every image'), page.waiting().join(', '));
		page.close();
	});

	await section(async () => {
		const page = boot(audit());
		check('checks are still waiting when the print starts', page.waiting().length > 0);
		page.window.dispatchEvent(new page.window.Event('beforeprint'));
		check('a print holds every section', page.waiting().length === 0, page.waiting().join(', '));
		check('and its saved answers', page.document.querySelector('#audit-form [data-question-id="q-p1-page-title"] input[value="no"]')?.checked === true);
		check('and the statement', page.document.querySelector('#fs-statement .statement-panel')?.childElementCount > 0);
		page.close();
	});

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
	process.exit(failures ? 1 : 0);
})();
