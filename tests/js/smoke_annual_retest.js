// Focused smoke test for the retest's entry point.
// Proves: the retest action loads a whole-audit export as the baseline for
// testing after an accessible confirm; the stored audit then
// carries the retest provenance layer (base file, exportedAt, audit date
// and failing-criteria snapshot); cancelling or an unreadable/foreign file
// changes nothing; and a retest audit exports as whole-audit schema
// version 3 with the provenance travelling.
//
// Run: node tests/js/smoke_annual_retest.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const AuditSchema = require('../../app/workbench-audit-schema.js');
const COPY = require('../../app/workbench-copy.js');
const FileCopy = require('../../app/workbench-file-kind.js').COPY;
const { changelogEntrySentences } = require('../../app/statement-html.js');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { openFile, appDialog } = require('./helpers/open-file.js');

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg, detail ?? ''); failures++; }
}

function boot(auditData) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (!/navigation to another Document/i.test(err.message)) console.error('JSDOM ERROR:', err.stack);
	});
	return bootWorkbench({ virtualConsole, beforeScripts(win) { win.localStorage.setItem('a11yAuditData', JSON.stringify(auditData)); } }).window;
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

// Resolves once the app asks or refuses, to what the file window said instead
// when it would not take the file.
async function sendRetestFile(window, text, fileName) {
	const refusal = await openFile(window, text, { from: 'retest', name: fileName });
	if (!refusal) await appDialog(window);
	return refusal;
}

function exportedDocument(window) {
	let exportedJSON = '';
	const NativeBlob = window.Blob;
	window.Blob = function(parts, options) {
		exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:retest-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function() {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};
	window.document.getElementById('export-json-btn').click();
	window.document.querySelector('.final-review-overlay [data-act="anyway"]').click();
	window.HTMLElement.prototype.click = nativeClick;
	return JSON.parse(exportedJSON);
}

const currentAudit = {
	projectDetails: { 'project-title': 'This year so far', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
	samplePages: [], checklist: {}, findings: [], followUpItems: [],
};

const baseAudit = {
	projectDetails: { 'project-title': 'Customer Portal', 'audit-date': '2025-06', browsers: ['Chrome'], browserVersions: { Chrome: '124' },
		'report-version': 'Final', reportVersions: [{ version: 'Final', content: 'a', issued: '2025-07-01', parts: { final: true, count: 1 } }] },
	samplePages: [], findings: [{ id: 1, section: 'p1-automated', wcag: '1.4.11', description: 'Low button contrast.' }], followUpItems: [],
	checklist: {
		'q-p3-resize-200': { answer: 'no', reportText: 'Text disappears at 200% zoom.' },
		'q-p2-error-contrast': { answer: 'no', reportText: 'Error text fails contrast against the page background.' },
		'q-p2-error-identification': { answer: 'yes', passResult: 'Fields identified the errors.' },
		'q-p2-error-location': { answer: 'yes', passResult: 'The message named the field.' },
	},
	statement: { organisationName: 'Example Organisation' },
};
const baseDocument = AuditSchema.create(baseAudit, { exportedAt: '2025-07-01T09:00:00.000Z' });

(async () => {
	{
		const { criterionBasis, deriveCoverage } = require('../../app/statement-data');
		const window = boot(currentAudit);
		const results = Object.fromEntries(['pass', 'na', 'fail'].map((result, index) => {
			const code = ['2.1.1', '1.4.3', '1.4.4'][index];
			return [code, { result, reason: 'Previous assessment', setAt: '2025-06-12T00:00:00Z', basis: criterionBasis(baseAudit, code) }];
		}));
		const previous = AuditSchema.create({ ...baseAudit, criterionResults: results });
		await sendRetestFile(window, JSON.stringify(previous), 'previous.json');
		window.document.querySelector('.app-confirm-overlay [data-act="confirm"]').click();
		await flush();
		const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
		const rows = deriveCoverage(stored).criteria;
		for (const [code, entry] of Object.entries(results)) {
			const saved = stored.criterionResults?.[code];
			assert(saved?.result === entry.result && saved.reason === entry.reason && saved.setAt === entry.setAt
				&& rows.find(row => row.criterion === code).handSet?.lookAgain,
				`the retest keeps the decision for ${code} and flags it for review`);
		}
		window.close();
	}

	// Starting the retest replaces the audit and records provenance.
	{
		const window = boot(currentAudit);
		await sendRetestFile(window, JSON.stringify(baseDocument), 'last-year-export.json');
		const overlay = window.document.querySelector('.app-confirm-overlay');
		assert(!!overlay && (overlay.textContent || '').includes(COPY.retest.confirmMessage('last-year-export.json')),
			'starting the retest asks for confirmation through the accessible modal');
		overlay.querySelector('[data-act="confirm"]').click();
		await flush();
		const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
		assert(stored.projectDetails['project-title'] === 'Customer Portal', "confirming loads last year's audit as the base");
		assert(!stored.projectDetails['report-version'] && !stored.projectDetails.reportVersions, "a retest starts without last year's report versions");
		assert(stored.retest && stored.retest.baseFileName === 'last-year-export.json'
			&& stored.retest.baseExportedAt === '2025-07-01T09:00:00.000Z'
			&& stored.retest.baseAuditDate === '2025-06',
			'the provenance layer records the base file, its export time and its audit date');
		assert(/^\d{4}-\d{2}-\d{2}T/.test(stored.retest.startedAt), 'the provenance layer records when the retest started');
		assert(JSON.stringify((stored.retest.baseFailingCriteria || []).map(entry => entry.criterion)) === JSON.stringify(['1.4.3', '1.4.4', '1.4.11']),
			"the provenance layer snapshots last year's failing criteria");
		assert(stored.statement.organisationName === 'Example Organisation', "the base audit's statement inputs carry into the retest");
		assert(stored.retest.copiedAnswers.length === 4 && !stored.retest.recheckedIssues,
			'all four checklist answers are saved as awaiting confirmation');
		window.close();

		// A retest audit exports as schema version 3 with provenance aboard,
		// shows the comparison with the baseline and the changelog preview,
		// and stamps the comparison into the derived statement metadata.
		const retested = boot(stored);
		const note = retested.document.querySelector('.statement-panel .statement-derived-note')?.textContent || '';
		assert(note.includes(COPY.statement.retestComparisonNote({ newlyFailing: 0, fixed: 0, stillFailing: 0, notRetested: 3 })),
			'the statement panel notes what changed since the baseline audit', note);
		const changelogPreview = retested.document.querySelector('.statement-panel .statement-changelog')?.textContent || '';
		assert(changelogPreview.includes(COPY.statement.changelogHeading)
			&& changelogPreview.includes(changelogEntrySentences({ fixed: [], newlyFailing: [], stillFailing: 0,
				incompleteRetest: true, notRetested: stored.retest.baseFailingCriteria }).join(' ')),
			"the statement panel previews this retest's changelog entry");
		const exported = exportedDocument(retested);
		assert(exported.schemaVersion === 3, 'a retest audit exports as whole-audit schema version 3');
		assert(exported.retest && exported.retest.baseAuditDate === '2025-06'
			&& exported.retest.baseFailingCriteria.length === 3,
			'the provenance layer travels in the export');
		const stamped = exported.statementData && exported.statementData.retestComparison;
		assert(!!stamped && stamped.counts.notRetested === 3 && stamped.counts.stillFailing === 0 && stamped.counts.newlyFailing === 0 && stamped.counts.fixed === 0
			&& stamped.baseAuditDate === '2025-06',
			'the export stamps the comparison into the derived statement metadata', { stamped, findings: exported.findings, baseIssues: exported.retest.baseIssues });
		assert(Array.isArray(exported.statementData.changelog) && exported.statementData.changelog.length === 1
			&& exported.statementData.changelog[0].notRetested.length === 3,
			"the export stamps this retest's changelog entry for the Word generator");
		const doc = retested.document;
		const single = id => doc.querySelector(`[data-confirm-copied-answer="${id}"]`);
		const progress = () => doc.getElementById('task-list-progress').textContent;
		const pass = 'q-p2-error-identification';
		assert(progress().includes(COPY.retest.copiedCount(4)) && !single(pass)?.hidden,
			'after reopening, progress and the single answer still show the copied state', { progress: progress(), button: single(pass)?.outerHTML });
		single(pass)?.click();
		assert(progress().includes(COPY.retest.copiedCount(3)) && single(pass)?.hidden && doc.activeElement?.name === pass,
			'confirming one answer updates progress and focuses its selected radio');
		const group = [...doc.querySelectorAll('[data-confirm-copied-group]')]
			.find(button => button.dataset.confirmCopiedGroup.split(',').includes(pass) && !button.hidden);
		assert(group?.textContent === COPY.retest.confirmGroup(2), 'the heading offers to confirm the two copied answers left in that group');
		group?.click();
		const checked = () => JSON.parse(retested.localStorage.getItem('a11yAuditData')).retest.recheckedIssues?.checks || [];
		assert(group?.hidden && doc.activeElement?.tagName === 'H4' && checked().length === 3
			&& !checked().includes('q-p3-resize-200'),
			'confirming the heading saves its own group and focuses the heading');
		const changed = doc.querySelector('input[name="q-p3-resize-200"][value="yes"]');
		changed?.click();
		await new Promise(resolve => retested.requestAnimationFrame(() => retested.setTimeout(resolve, 0)));
		assert(checked().includes('q-p3-resize-200') && !progress().includes(COPY.retest.copiedCount(1)),
			'changing a copied answer records it for this year', { checked: checked(), progress: progress() });
		const mark = id => doc.querySelector(`[data-copied-answer="${id}"] .retest-answer-text`)?.textContent;
		assert(mark('q-p3-resize-200') === COPY.retest.changedFrom('No') && mark(pass) === COPY.retest.confirmed,
			'a changed answer names last year’s, and a confirmed one says it was confirmed', { changed: mark('q-p3-resize-200'), confirmed: mark(pass) });
		retested.close();

		// Starting the following year's retest from that export freezes the
		// live entry into the stored changelog, so the history accumulates.
		const nextYear = boot(currentAudit);
		await sendRetestFile(nextYear, JSON.stringify(exported), 'year-two-export.json');
		nextYear.document.querySelector('.app-confirm-overlay [data-act="confirm"]').click();
		await flush();
		const storedNext = JSON.parse(nextYear.localStorage.getItem('a11yAuditData'));
		assert(storedNext.retest.baseFileName === 'year-two-export.json', 'the provenance layer records the new base year');
		assert(Array.isArray(storedNext.statement.changelog) && storedNext.statement.changelog.length === 1
			&& storedNext.statement.changelog[0].notRetested.length === 3
			&& storedNext.statement.changelog[0].incompleteRetest
			&& storedNext.statement.changelog[0].date === '2025-06',
			"last year's live entry freezes into the stored changelog");
		nextYear.close();
	}

	// A retest is a new audit started from the base: its own id, revision 1,
	// and the base's id in its provenance. Keeping the base's id would make
	// it a later save of last year's audit.
	{
		const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
		const BASE_ID = '7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918';
		const identified = AuditSchema.create(Object.assign({}, baseAudit, { auditId: BASE_ID, revision: 12, updatedAt: '2025-07-01T08:59:00.000Z' }),
			{ exportedAt: '2025-07-01T09:00:00.000Z' });
		const window = boot(currentAudit);
		await sendRetestFile(window, JSON.stringify(identified), 'last-year-export.json');
		window.document.querySelector('.app-confirm-overlay [data-act="confirm"]').click();
		await flush();
		const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
		assert(UUID_V4.test(stored.auditId) && stored.auditId !== BASE_ID, 'a retest takes a new version 4 id of its own');
		assert(stored.revision === 1, 'a retest starts at revision 1');
		assert(typeof stored.updatedAt === 'string' && stored.updatedAt !== '2025-07-01T08:59:00.000Z', "a retest does not carry the base's save time");
		assert(stored.retest && stored.retest.baseAuditId === BASE_ID, "the retest names the base audit's id in its provenance");
		window.close();

		const unnamed = boot(currentAudit);
		await sendRetestFile(unnamed, JSON.stringify(baseDocument), 'last-year-export.json');
		unnamed.document.querySelector('.app-confirm-overlay [data-act="confirm"]').click();
		await flush();
		const storedUnnamed = JSON.parse(unnamed.localStorage.getItem('a11yAuditData'));
		assert(UUID_V4.test(storedUnnamed.auditId) && storedUnnamed.revision === 1, 'a retest of a base without an id still gets its own id');
		assert(storedUnnamed.retest && !('baseAuditId' in storedUnnamed.retest), 'a base without an id leaves baseAuditId out');
		unnamed.close();
	}

	// A criterion unticked for the statement is still failing in the audit,
	// so last year's snapshot holds it and the comparison never calls it fixed.
	{
		const untickedBase = AuditSchema.create({
			...baseAudit,
			statement: { organisationName: 'Example Organisation', criteriaExclusions: { 'finding:1': ['1.4.11'] } },
		}, { exportedAt: '2025-07-01T09:00:00.000Z' });
		assert(JSON.stringify(require('../../app/statement-data.js').deriveStatementData(untickedBase).failingCriteria.map(entry => entry.criterion)) === JSON.stringify(['1.4.3', '1.4.4']),
			'the base audit lists two criteria in its statement once one is unticked');
		const window = boot(currentAudit);
		await sendRetestFile(window, JSON.stringify(untickedBase), 'last-year-export.json');
		window.document.querySelector('.app-confirm-overlay [data-act="confirm"]').click();
		await flush();
		const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
		assert(JSON.stringify((stored.retest.baseFailingCriteria || []).map(entry => entry.criterion)) === JSON.stringify(['1.4.3', '1.4.4', '1.4.11']),
			'the snapshot holds every criterion the base audit records as failing, the unticked one included');
		window.close();
		const retested = boot(stored);
		const note = retested.document.querySelector('.statement-panel .statement-derived-note')?.textContent || '';
		assert(note.includes(COPY.statement.retestComparisonNote({ newlyFailing: 0, fixed: 0, stillFailing: 0, notRetested: 3 })),
			'an unticked criterion still awaits a retest');
		retested.close();
	}

	// The confirm offers a backup of the open audit and starts on Cancel.
	{
		const window = boot(currentAudit);
		await sendRetestFile(window, JSON.stringify(baseDocument), 'last-year-export.json');
		const overlay = window.document.querySelector('.app-confirm-overlay');
		assert(!!overlay && overlay.textContent.includes(COPY.retest.confirmMessage('last-year-export.json')) && !/Export the current audit/.test(overlay.textContent),
			'the confirm asks for a backup in the words of the action it offers');
		assert(window.document.activeElement === overlay.querySelector('[data-act="cancel"]'),
			'focus starts on Cancel, not on the action that replaces the audit');
		const backup = overlay.querySelector('[data-act="backup"]');
		assert(!!backup && backup.textContent === COPY.retest.backupLabel && !backup.classList.contains('btn-primary'),
			'the confirm offers Back up current audit as a secondary action');
		let downloaded = '';
		let exportedJSON = '';
		const NativeBlob = window.Blob;
		window.Blob = function(parts, options) {
			exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
			return new NativeBlob(parts, options);
		};
		window.URL.createObjectURL = () => 'blob:retest-smoke';
		window.URL.revokeObjectURL = () => {};
		const nativeClick = window.HTMLElement.prototype.click;
		window.HTMLElement.prototype.click = function() {
			if (this.tagName === 'A' && this.hasAttribute('download')) { downloaded = this.download; return; }
			return nativeClick.call(this);
		};
		backup.click();
		await flush();
		window.HTMLElement.prototype.click = nativeClick;
		const status = overlay.querySelector('.modal-status');
		assert(/\.json$/.test(downloaded) && JSON.parse(exportedJSON).projectDetails['project-title'] === 'This year so far',
			'Back up downloads the audit that is open now', downloaded);
		assert(overlay.isConnected && !!status && status.getAttribute('role') === 'status'
			// A plain download is not known to have arrived, so the line asks
			// the auditor to check it rather than calling it a backup.
			&& status.textContent.includes(COPY.saveStatus.downloadSent(downloaded)),
			'the dialog stays open and its status line names the file and the next step', status && status.textContent);
		overlay.querySelector('[data-act="cancel"]').click();
		await flush();
		window.close();
	}

	// Cancelling the confirm changes nothing.
	{
		const window = boot(currentAudit);
		const before = window.localStorage.getItem('a11yAuditData');
		await sendRetestFile(window, JSON.stringify(baseDocument), 'last-year-export.json');
		window.document.querySelector('.app-confirm-overlay [data-act="cancel"]').click();
		await flush();
		assert(window.localStorage.getItem('a11yAuditData') === before, 'cancelling the confirm changes no stored audit data');
		window.close();
	}

	// An unreadable file reports failure and changes nothing.
	{
		const window = boot(currentAudit);
		const before = window.localStorage.getItem('a11yAuditData');
		const refusal = await sendRetestFile(window, 'not json at all', 'broken.json');
		assert(refusal === FileCopy.damaged, 'an unreadable file is refused as damaged');
		assert(window.localStorage.getItem('a11yAuditData') === before, 'an unreadable file changes no stored audit data');
		window.close();
	}

	// A foreign JSON product is refused whole before any confirm.
	{
		const window = boot(currentAudit);
		const before = window.localStorage.getItem('a11yAuditData');
		const refusal = await sendRetestFile(window, JSON.stringify({ schema: 'different-product', schemaVersion: 1 }), 'other.json');
		assert(refusal === FileCopy.unknown('other.json'), 'a foreign JSON product is refused by name');
		assert(!window.document.querySelector('.app-confirm-overlay'), 'no confirm is offered for a refused file');
		assert(window.localStorage.getItem('a11yAuditData') === before, 'a refused file changes no stored audit data');
		window.close();
	}

	if (failures) {
		console.error(`${failures} retest smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll retest smoke checks passed.');
	process.exit(0);
})();
