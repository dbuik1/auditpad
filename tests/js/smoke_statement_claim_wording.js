// Focused smoke for the statement's two claim questions.
//
// Proves: an unanswered disproportionate-burden or out-of-scope question
// prints its placeholder and is listed in the final review; No prints that
// nothing is claimed; Yes opens the claim, whose ticked problems, reason and
// next look reach the downloaded page; an out-of-scope tick adds its wording
// and unticking takes it back out; the answers travel in the JSON export and
// survive an import into a clean Workbench; wording from an audit older than
// the questions reads as Yes, prints exactly as it was written and is kept
// when the answer becomes No; and older files without claim wording still
// import with both questions unanswered.
//
// Run: node tests/js/smoke_statement_claim_wording.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const { VirtualConsole } = require('jsdom');
const path = require('path');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench.js');
const { openFile } = require('./helpers/open-file.js');
const StatementCopy = require(path.join(ROOT, 'app', 'workbench-copy.js')).statement;

const BURDEN_PLACEHOLDER = '[State any disproportionate-burden claims and their assessment, or state that none are claimed.]';
const SCOPE_PLACEHOLDER_START = '[List content that is out of scope';
const BURDEN_NONE = 'We are not currently claiming that any accessibility problems would be a disproportionate burden to fix.';
const SCOPE_NONE = 'At this time, we believe no content is outside the scope of the accessibility regulations.';
const WORDING = 'We assessed the cost of rebuilding the legacy course catalogue and claim disproportionate burden until it is replaced in 2027.';

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// storedJSON is the raw a11yAuditData to start from; null boots a clean
// Workbench with nothing stored. The import reloads the page, which jsdom
// reports as unimplemented navigation; that one message is expected.
function boot(storedJSON) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (!/navigation/i.test(err && err.message || '')) console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const { window } = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			if (storedJSON) win.localStorage.setItem('a11yAuditData', storedJSON);
		},
	});
	return window;
}

// Captures what a download writes, from the blob the download is built from.
function captureDownload(window, trigger) {
	let written = '';
	let name = '';
	const NativeBlob = window.Blob;
	const nativeClick = window.HTMLElement.prototype.click;
	window.Blob = function(parts, options) {
		if (!written) written = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:claim-wording-smoke';
	window.URL.revokeObjectURL = () => {};
	window.HTMLElement.prototype.click = function() {
		if (this.tagName === 'A' && this.hasAttribute('download')) { name = this.getAttribute('download'); return; }
		return nativeClick.call(this);
	};
	try { trigger(); } finally {
		window.Blob = NativeBlob;
		window.HTMLElement.prototype.click = nativeClick;
	}
	return { written, name };
}

function statementPage(window) {
	const panel = window.document.querySelector('.statement-panel');
	return captureDownload(window, () => panel.querySelector('[data-act="statement-download"]')
		.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))).written;
}

function exportJSON(window) {
	const { written } = captureDownload(window, () => {
		window.document.getElementById('export-json-btn').click();
		window.document.querySelector('.final-review-overlay [data-act="anyway"]')?.click();
	});
	return written;
}

// Opens a file with the given text. Every caller imports into a clean
// Workbench, which the import replaces without asking first.
async function importJSON(window, text) {
	await openFile(window, text, { name: 'audit.json' });
	await settle();
	await settle();
	const notice = window.document.querySelector('.app-notice-overlay p')?.textContent || '';
	return { notice, stored: window.localStorage.getItem('a11yAuditData') };
}

const claimOf = (window, key) => window.document.querySelector(`.statement-panel .statement-claim[data-statement-claim="${key}"]`);
const answerOf = (window, key) => claimOf(window, key).querySelector('[data-claim-answer]:checked')?.value || '';
const statementIn = window => JSON.parse(window.localStorage.getItem('a11yAuditData')).statement;

function press(input) {
	input.dispatchEvent(new input.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function reviewed(window) {
	window.document.getElementById('export-json-btn').click();
	const text = window.document.querySelector('.final-review-overlay')?.textContent || '';
	window.document.querySelector('.final-review-overlay [data-act="back"]')?.click();
	return text;
}

const AUDIT = {
	projectDetails: { 'project-title': 'Claim wording smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
	samplePages: [],
	checklist: { 'q-p2-error-contrast': { answer: 'no', reportText: 'Error messages are hard to read.' } },
	findings: [],
	followUpItems: [],
	statement: { organisationName: 'Example Organisation', complianceStatus: 'partially' },
};

(async () => {
	console.log('Writing a claim');
	let exported = '';
	{
		const window = boot(JSON.stringify(AUDIT));
		const burden = claimOf(window, 'disproportionateBurden');
		const scope = claimOf(window, 'outOfScope');
		const answer = (block, value) => press(block.querySelector(`[data-claim-answer][value="${value}"]`));
		const type = (field, value) => {
			field.value = value;
			field.dispatchEvent(new window.Event('input', { bubbles: true }));
		};
		const before = statementPage(window);
		assert(before.includes(BURDEN_PLACEHOLDER) && before.includes(SCOPE_PLACEHOLDER_START),
			'the statement page carries both placeholders while the questions are unanswered');
		const asked = reviewed(window);
		assert(Object.values(StatementCopy.claims.unanswered).every(line => asked.includes(line)),
			'the final review lists both unanswered questions');

		answer(burden, 'no');
		answer(scope, 'no');
		const none = statementPage(window);
		assert(none.includes(`<p>${BURDEN_NONE}</p>`) && none.includes(`<p>${SCOPE_NONE}</p>`), 'No prints that nothing is claimed');
		assert(burden.querySelector('.statement-claim-detail').hidden, 'No leaves the claim closed');
		const settled = reviewed(window);
		assert(Object.values(StatementCopy.claims.unanswered).every(line => !settled.includes(line)),
			'the final review drops a question once it is answered');

		answer(burden, 'yes');
		assert(!burden.querySelector('.statement-claim-detail').hidden, 'Yes opens the claim');
		assert(statementPage(window).includes('[Name the problems you are claiming for.]'), 'a claim naming no problem asks for one');
		const problems = burden.querySelectorAll('[data-burden-problem]');
		assert(problems.length === 1 && problems[0].closest('label').textContent.trim() === 'Error messages are hard to read.',
			'the problems to choose from are the audit\u2019s own failures');
		press(problems[0]);
		type(burden.querySelector('#statement-disproportionateBurden'), WORDING);
		type(burden.querySelector('#statement-burdenReview'), 'January 2028');
		const page = statementPage(window);
		assert(/disproportionate burden:<\/p>\n<ul>\n<li>Error messages are hard to read\.<\/li>/.test(page), 'the claim names the ticked problem');
		assert(page.includes(`<p>${WORDING}</p>`) && page.includes('When we will look at this again: January 2028.'),
			'the claim prints the reason and when it will be looked at again');
		assert(!page.includes(BURDEN_PLACEHOLDER), 'the claim replaces the placeholder');

		answer(scope, 'yes');
		const maps = StatementCopy.claims.scopeKinds.find(kind => kind.id === 'maps');
		press(scope.querySelector('[data-scope-kind="maps"]'));
		assert(statementIn(window).outOfScope === maps.wording && statementPage(window).includes(maps.wording), 'a tick adds its wording to the claim');
		press(scope.querySelector('[data-scope-kind="maps"]'));
		assert(statementIn(window).outOfScope === '' && !statementPage(window).includes(maps.wording), 'unticking takes the wording back out');
		answer(scope, 'no');

		exported = exportJSON(window);
		const doc = JSON.parse(exported);
		assert(doc.schemaVersion >= 2 && doc.statement.disproportionateBurden === WORDING, 'the wording travels in the JSON export');
		window.close();
	}

	console.log('Import into a clean Workbench');
	{
		const clean = boot(null);
		const before = JSON.parse(clean.localStorage.getItem('a11yAuditData') || '{}');
		assert(!before.statement || !before.statement.disproportionateBurden, 'the clean Workbench holds no claim wording');
		const { notice, stored } = await importJSON(clean, exported);
		assert(!notice, `the export imports without an error (${notice})`);
		assert(JSON.parse(stored).statement.disproportionateBurden === WORDING, 'the import stores the wording intact');
		clean.close();

		// The import reloads the page; boot again from what it stored.
		const reloaded = boot(stored);
		const burden = claimOf(reloaded, 'disproportionateBurden');
		assert(answerOf(reloaded, 'disproportionateBurden') === 'yes' && !burden.querySelector('.statement-claim-detail').hidden
			&& burden.querySelector('#statement-disproportionateBurden').value === WORDING, 'after the reload the claim is open with the wording');
		assert(burden.querySelector('[data-burden-problem]').checked && answerOf(reloaded, 'outOfScope') === 'no',
			'the ticked problem and the other answer come back too');
		assert(statementPage(reloaded).includes(`<p>${WORDING}</p>`), 'the imported wording reaches the statement page');
		reloaded.close();
	}

	console.log('Wording older than the questions');
	{
		const window = boot(JSON.stringify({ ...AUDIT, statement: { ...AUDIT.statement, disproportionateBurden: WORDING, outOfScope: 'Archived newsletters.' } }));
		assert(['disproportionateBurden', 'outOfScope'].every(key => answerOf(window, key) === 'yes'), 'stored wording reads as Yes');
		const page = statementPage(window);
		assert(page.includes(`<p>${WORDING}</p>`) && page.includes('<p>Archived newsletters.</p>') && !page.includes('[Name the problems you are claiming for.]'),
			'it prints as it was written, with nothing added');
		press(claimOf(window, 'disproportionateBurden').querySelector('[value="no"]'));
		assert(!statementPage(window).includes(WORDING) && statementIn(window).disproportionateBurden === WORDING,
			'No takes the wording off the page and keeps it in the audit');
		window.close();
	}

	console.log('Older files without claim wording');
	{
		const versionOne = JSON.stringify({
			schema: 'fettle-workbench-audit', schemaVersion: 1,
			projectDetails: { 'project-title': 'Older audit', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
			samplePages: [], checklist: {}, findings: [], followUpItems: [],
		});
		const versionTwo = JSON.stringify({ ...AUDIT, schema: 'fettle-workbench-audit', schemaVersion: 2 });
		for (const [label, text] of [['a version 1 file with no statement', versionOne], ['a version 2 file with no claim wording', versionTwo]]) {
			const clean = boot(null);
			const { notice, stored } = await importJSON(clean, text);
			assert(!notice && !!stored && JSON.parse(stored).projectDetails['project-title'] === JSON.parse(text).projectDetails['project-title'],
				`${label} imports cleanly (${notice})`);
			clean.close();
			const reloaded = boot(stored);
			const panel = reloaded.document.querySelector('.statement-panel');
			assert(!answerOf(reloaded, 'disproportionateBurden') && !answerOf(reloaded, 'outOfScope'),
				`${label} leaves both questions unanswered`);
			const status = panel.querySelector('#statement-complianceStatus');
			status.value = 'partially';
			status.dispatchEvent(new reloaded.Event('change', { bubbles: true }));
			assert(statementPage(reloaded).includes(BURDEN_PLACEHOLDER), `${label} still exports the placeholder`);
			reloaded.close();
		}
	}

	if (failures) {
		console.error(`${failures} claim-wording smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll claim-wording smoke checks passed.');
	process.exit(0);
})().catch(e => { console.error(e && e.stack || e); process.exit(2); });
