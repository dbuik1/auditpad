// Focused smoke for checks and combinations that could not be tested.
//
// Proves: every Linear check offers "Could not test" as a fourth answer; the
// answer shows "Reason needed" with the field error, and counts as answered
// only once the reason is in; a reason the auditor chose to remember is
// stored in this browser, offered on a later audit, inserted only on request
// and forgotten when the option is cleared; the report preview prints
// "Not tested: <reason>"; the coverage view reads "Not tested",
// "Not applicable" and "Partly answered" with the reason still needed; a
// browser-sensitive or screen-reader check answered Yes or No records
// combinations not tested, with a required reason, a named status and focus
// on the next action, while a check that is neither offers none; Linear
// hides the conditional and page fields for the answer, as it does for N/A,
// until the answer is cleared; Guided
// offers the same answer and reason field; an export stamps version 4 and
// round-trips, and the export review names a check still missing its reason;
// the review summary's answered-check breakdown counts "not tested" and adds
// up to its total;
// and a retest drops the baseline's "Could not test" answers and
// combinations not tested, offers to record each again on its check,
// and lists them with a status that follows the auditor's work.
//
// Run: node tests/js/smoke_not_tested_answer.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { VirtualConsole } = require('jsdom');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench.js');
const { openFile, appDialog } = require('./helpers/open-file.js');
const AuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
const Copy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const NotTestedCopy = Copy.notTested;
const CombinationCopy = NotTestedCopy.combinations;
const LastYearCopy = NotTestedCopy.lastYear;
const CoverageCopy = Copy.coverage;
const leadOf = message => message('\u0000').split('\u0000')[0];
const reportLine = (window, key, values) => window.FettleReportDocument.format(window.FettleReportDocument.REPORT_COPY[key], values);

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

const FORM = 'q-p2-error-identification';
const SCREEN_READER = 'q-p4-jaws-recognise-elements';
const PLAIN = 'q-p1-page-title';
const FORM_REASON = 'The form sends a live application, and no test environment was available.';
const NVDA_REASON = 'NVDA stopped responding in Firefox on the test machine.';

function seed(checklist = {}, extra = {}) {
	return {
		projectDetails: { 'project-title': 'Not tested smoke', browsers: ['Firefox', 'Chrome'], assistiveTech: ['NVDA'] },
		samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
		checklist,
		findings: [],
		elementLog: [],
		followUpItems: [],
		...extra,
	};
}

function boot(auditData, options = {}) {
	// Starting a retest reloads the page, which jsdom reports as unsupported
	// navigation; every other page error is still printed.
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => {
		if (!/navigation to another Document/i.test(err && err.message || '')) console.error('JSDOM ERROR:', err && err.stack || err);
	});
	const booted = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditMode', options.mode || 'linear');
			win.localStorage.setItem('a11yLinearWorkspacePreset', 'full');
			win.localStorage.setItem('a11yAuditData', JSON.stringify(auditData));
			Object.entries(options.storage || {}).forEach(([key, value]) => win.localStorage.setItem(key, value));
		},
	});
	if ((options.mode || 'linear') === 'linear') booted.document.getElementById('expand-all-btn')?.click();
	const { window, document } = booted;
	booted.stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
	booted.click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
	booted.change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
	booted.type = (el, value) => { el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
	booted.item = qId => document.querySelector(`#linear-mode-container .checklist-item[data-question-id="${qId}"]`);
	booted.choose = (qId, value) => {
		const radio = booted.item(qId).querySelector(`input[name="${qId}"][value="${value}"]`);
		radio.checked = true;
		booted.change(radio);
		return radio;
	};
	return booted;
}

function exportedDocument(window) {
	let exportedJSON = '';
	const NativeBlob = window.Blob;
	window.Blob = function(parts, options) {
		exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:not-tested-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function() {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};
	window.document.getElementById('export-json-btn').click();
	const overlay = window.document.querySelector('.final-review-overlay');
	const reviewText = overlay ? overlay.textContent.replace(/\s+/g, ' ') : '';
	overlay?.querySelector('[data-act="anyway"]')?.click();
	window.HTMLElement.prototype.click = nativeClick;
	return { document: exportedJSON ? JSON.parse(exportedJSON) : null, reviewText };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
// Typed text is saved after a short pause, so each wait is for the stored
// value rather than for a duration; the deadline only catches a hang.
const waitFor = (name, check, ms = 30000) => new Promise((resolve, reject) => {
	const started = Date.now();
	const poll = () => {
		if (check()) return resolve();
		if (Date.now() - started > ms) return reject(new Error(`timed out waiting for ${name}`));
		setTimeout(poll, 20);
	};
	poll();
});
const squash = text => String(text || '').replace(/\s+/g, ' ').trim();

(async () => {
	console.log('The fourth answer and its reason');
	{
		const booted = boot(seed());
		const { window, document, stored, type, item, choose } = booted;
		const radios = Array.from(item(FORM).querySelectorAll(`input[name="${FORM}"]`)).map(radio => radio.value);
		assert(radios.includes('untested'), `a Linear check offers a fourth answer (${radios.join(', ')})`);
		const label = item(FORM).querySelector(`input[name="${FORM}"][value="untested"]`).closest('label');
		assert(squash(label.textContent) === NotTestedCopy.answerLabel, 'the fourth answer reads "Could not test"');
		assert(!!item(PLAIN).querySelector(`input[name="${PLAIN}"][value="untested"]`), 'a check that allows no N/A still offers "Could not test"');

		choose(FORM, 'untested');
		// The chosen segment states the answer; the status beside it speaks
		// only while the answer still needs its reason.
		const badge = item(FORM).querySelector(`[data-status-for="${FORM}"]`);
		assert(squash(badge.textContent) === NotTestedCopy.badgeNeedsReason && !badge.classList.contains('is-hidden'),
			'without a reason the status reads "Reason needed"');
		const detailToggle = item(FORM).querySelector('.add-details-btn');
		assert(!document.getElementById(`details-for-${FORM}`).classList.contains('is-hidden') && detailToggle.getAttribute('aria-disabled') === 'true',
			'Report detail opens and cannot close while the reason is missing');
		const field = item(FORM).querySelector('.not-tested-reason');
		assert(!!field, 'the reason field appears once the answer is chosen');
		assert(field.getAttribute('aria-invalid') === 'true', 'the empty reason field is marked invalid');
		const error = item(FORM).querySelector('.not-tested-reason-error');
		assert(!!error && !error.classList.contains('is-hidden') && (field.getAttribute('aria-describedby') || '').split(' ').includes(error.id),
			'the reason error shows and is tied to the field');
		const label2 = document.querySelector(`label[for="${field.id}"]`);
		assert((label2?.textContent || '').includes(NotTestedCopy.reasonLabel) && (label2?.textContent || '').includes(NotTestedCopy.required),
			'the field is labelled and marked required');
		assert(stored().checklist[FORM].answer === 'untested', 'the answer is stored as "untested"');
		assert(!window.WorkbenchUtils.isAnswerComplete(stored().checklist[FORM]), 'a "Could not test" answer without a reason does not count as answered');

		type(field, FORM_REASON);
		await waitFor('the typed reason to be saved', () => stored().checklist[FORM].untestedReason === FORM_REASON);
		assert(stored().checklist[FORM].untestedReason === FORM_REASON, 'the reason is stored with the answer');
		assert(badge.classList.contains('is-hidden') && !!item(FORM).querySelector(`input[name="${FORM}"][value="untested"]:checked`),
			'with a reason the status goes and the chosen answer alone states it');
		assert(detailToggle.getAttribute('aria-disabled') === null, 'Report detail can close once the reason is in');
		assert(field.getAttribute('aria-invalid') === null && error.classList.contains('is-hidden'), 'the error clears once the reason is in');
		assert(item(FORM).classList.contains('is-untested'), 'the check takes the not-tested treatment');
		const formPreview = () => squash(item(FORM).querySelector('.linear-report-preview, .report-preview')?.textContent);
		await waitFor('the preview to repaint', () => formPreview().includes(FORM_REASON));
		const preview = formPreview();
		assert(preview.includes(reportLine(window, 'not_tested_check', { reason: FORM_REASON })), `the report preview prints the reason (${preview.slice(0, 160)})`);

		// Remember, then forget.
		const remember = item(FORM).querySelector('.not-tested-remember-cb');
		remember.checked = true;
		booted.change(remember);
		const memory = () => JSON.parse(window.localStorage.getItem('a11yNotTestedReasons') || '{}');
		assert(memory().checks?.[FORM] === FORM_REASON, 'remembering stores the reason in this browser');
		const status = item(FORM).querySelector('.not-tested-status');
		assert(status.textContent.includes(NotTestedCopy.reasonRemembered) && status.textContent.includes(NotTestedCopy.reasonRememberedNext),
			'the status line says where the reason went and what happens next');
		remember.checked = false;
		booted.change(remember);
		assert(!memory().checks?.[FORM], 'clearing the option forgets the reason');
		assert(status.textContent.includes(NotTestedCopy.reasonForgotten), 'the status line says the reason was removed');
		window.close();
	}

	console.log('Linear details on a "Could not test" answer');
	{
		// The stylesheet is applied so the hidden fields are observed as
		// hidden, not inferred from a class name.
		const MAGNIFIER = 'q-p3-os-magnifier';
		const booted = boot(seed());
		const { window, document, item, choose, click } = booted;
		const style = document.createElement('style');
		style.textContent = require('fs').readFileSync(path.join(ROOT, 'app', 'style.css'), 'utf8');
		document.head.appendChild(style);
		const conditional = () => document.getElementById(`conditional-input-for-${MAGNIFIER}`);
		const shown = el => !!el && window.getComputedStyle(el).display !== 'none';
		choose(MAGNIFIER, 'yes');
		assert(shown(conditional()), 'a Yes answer shows the magnification field');
		choose(MAGNIFIER, 'untested');
		assert(!shown(conditional()), 'a "Could not test" answer hides the magnification field, as N/A does');
		const picker = document.querySelector(`#details-for-${MAGNIFIER} .page-picker`);
		assert(!picker || !shown(picker), 'a "Could not test" answer hides the page picker');
		click(item(MAGNIFIER).querySelector('.reset-btn'));
		assert(!document.getElementById(`details-for-${MAGNIFIER}`).classList.contains('is-untested-answer'), 'Clear answer drops the not-tested treatment of the details');
		window.close();
	}

	console.log('A remembered reason on a later audit');
	{
		const storage = { a11yNotTestedReasons: JSON.stringify({ checks: { [FORM]: FORM_REASON }, combinations: {} }) };
		const booted = boot(seed(), { storage });
		const { window, document, stored, item, choose } = booted;
		choose(FORM, 'untested');
		const field = item(FORM).querySelector('.not-tested-reason');
		assert(field.value === '', 'a remembered reason is never inserted on its own');
		const suggestion = item(FORM).querySelector('.not-tested-suggestion');
		assert(!!suggestion && suggestion.textContent.includes(FORM_REASON), 'the remembered reason is offered above the field');
		booted.click(suggestion.querySelector('.not-tested-insert-btn'));
		assert(stored().checklist[FORM].untestedReason === FORM_REASON, 'inserting records the remembered reason');
		const liveField = item(FORM).querySelector('.not-tested-reason');
		assert(liveField.value === FORM_REASON && document.activeElement === liveField, 'the field shows the reason and takes focus');
		assert(!item(FORM).querySelector('.not-tested-suggestion'), 'the suggestion goes once inserted');
		window.close();
	}

	console.log('Coverage view');
	{
		const booted = boot(seed({
			'q-p2-time-limits': { answer: 'untested', untestedReason: 'The session timer could not be triggered.' },
			'q-p3-motion-actuation': { answer: 'na', reportText: 'Nothing responds to motion.' },
			'q-p2-error-identification': { answer: 'untested' },
		}));
		const rows = Array.from(booted.document.querySelectorAll('.coverage-view .status-row-item'));
		const row = code => rows.find(entry => new RegExp(`(^|\\D)${code.replace(/\./g, '\\.')}(\\D|$)`).test(entry.textContent));
		const untested = row('2.2.1');
		assert(!!untested && untested.textContent.includes(CoverageCopy.statuses.untested) && untested.classList.contains('is-untested'),
			'a criterion whose check could not be tested reads "Not tested"');
		const na = row('2.5.4');
		assert(!!na && na.textContent.includes(CoverageCopy.statuses.na) && !/Checked – not applicable/.test(na.textContent),
			'a criterion answered N/A reads "Not applicable"');
		const needsReason = rows.find(entry => entry.textContent.includes(CoverageCopy.statuses.partial) && entry.textContent.includes(CoverageCopy.needsReason(1)));
		assert(!!needsReason, 'a criterion with a "Could not test" answer still missing its reason reads partly answered, naming the reason needed');
		const summary = squash(booted.document.querySelector('.coverage-view .status-row-summary-line')?.textContent);
		const notTestedCount = new RegExp(CoverageCopy.notTestedChecks('\u0001').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\u0001', '\\d+'));
		assert(notTestedCount.test(summary), `the summary line counts criteria not tested (${summary})`);
		booted.window.close();
	}

	console.log('Combinations not tested');
	{
		const booted = boot(seed({ [PLAIN]: { answer: 'yes' } }));
		const { window, document, stored, item, choose, click, type } = booted;
		assert(!item(PLAIN).querySelector('.gap-section'), 'a check that is neither browser-sensitive nor a screen-reader check offers no combinations');
		assert(!item(SCREEN_READER).querySelector('.gap-section'), 'an unanswered check offers no combinations');
		choose(SCREEN_READER, 'untested');
		assert(!item(SCREEN_READER).querySelector('.gap-section'), 'a check that could not be tested at all offers no combinations');
		choose(SCREEN_READER, 'yes');
		// Combinations share the evidence disclosure with automated findings.
		const disclosure = () => item(SCREEN_READER).querySelector('.gap-section')?.closest('details.evidence-more');
		assert(!!disclosure() && !disclosure().hidden && disclosure().querySelector('summary').textContent.includes(CombinationCopy.summary),
			'a screen-reader check answered Yes offers combinations behind a disclosure');
		click(disclosure().querySelector('.gap-add-btn'));
		const browser = () => disclosure().querySelector('.gap-browser-select');
		assert(!!browser() && document.activeElement === browser(), 'adding opens the form with focus on the browser');
		assert(Array.from(browser().options).map(option => option.value).join(',') === 'Firefox,Chrome', 'the browsers offered are the ones tested');
		const at = disclosure().querySelector('.gap-at-select');
		assert(Array.from(at.options).map(option => option.value).join(',') === ',NVDA', 'the assistive technology offers "browser only" and the tools tested');
		click(disclosure().querySelector('.gap-save-btn'));
		const reason = () => disclosure().querySelector('.gap-reason');
		assert(reason().getAttribute('aria-invalid') === 'true' && disclosure().textContent.includes(CombinationCopy.reasonError),
			'saving without a reason shows the error');
		assert(document.activeElement === reason(), 'focus moves to the reason after a failed save');
		assert(!(stored().checklist[SCREEN_READER].untestedCombinations || []).length, 'nothing is saved without a reason');

		disclosure().querySelector('.gap-at-select').value = 'NVDA';
		type(reason(), NVDA_REASON);
		disclosure().querySelector('.gap-remember-cb').checked = true;
		click(disclosure().querySelector('.gap-save-btn'));
		const gaps = () => stored().checklist[SCREEN_READER].untestedCombinations || [];
		assert(gaps().length === 1 && gaps()[0].browser === 'Firefox' && gaps()[0].assistiveTech === 'NVDA' && gaps()[0].reason === NVDA_REASON,
			'saving records the combination with its reason');
		assert(stored().checklist[SCREEN_READER].answer === 'yes', 'the answer stays as it is');
		assert(disclosure().querySelector('.gap-status').textContent.includes(CombinationCopy.saved)
			&& disclosure().querySelector('.gap-status').textContent.includes(CombinationCopy.savedNext),
			'the status line says it was saved and where it goes');
		assert(document.activeElement === disclosure().querySelector('.gap-add-btn'), 'focus moves to adding another');
		assert(disclosure().open && /1/.test(disclosure().querySelector('.disclosure-count')?.textContent || ''), 'the disclosure stays open and counts the entry');
		const memory = JSON.parse(window.localStorage.getItem('a11yNotTestedReasons') || '{}');
		assert(Object.values(memory.combinations || {}).includes(NVDA_REASON), 'remembering stores the limitation in this browser');
		const preview = squash(item(SCREEN_READER).querySelector('.linear-report-preview, .report-preview')?.textContent);
		const nvdaPhrase = window.WorkbenchUtils.combinationPhrase(gaps()[0]);
		assert(nvdaPhrase.includes('NVDA and Firefox') && preview.includes(reportLine(window, 'not_tested_combination', { phrase: nvdaPhrase, reason: NVDA_REASON })), `the report preview gains the combination line (${preview.slice(0, 200)})`);

		const edit = disclosure().querySelector('.gap-edit-btn');
		assert(edit.getAttribute('aria-label') === CombinationCopy.editLabel('NVDA and Firefox'), 'the edit control names its combination');
		click(edit);
		assert(reason().value === NVDA_REASON && disclosure().textContent.includes(CombinationCopy.editHeading), 'editing fills the form');
		click(disclosure().querySelector('.gap-cancel-btn'));
		assert(!disclosure().querySelector('.gap-form') && gaps().length === 1, 'cancelling closes the form and keeps the entry');

		const remove = disclosure().querySelector('.gap-remove-btn');
		assert(remove.getAttribute('aria-label') === CombinationCopy.deleteLabel('NVDA and Firefox'), 'the delete control names its combination');
		click(remove);
		assert(gaps().length === 0, 'removing deletes the combination');
		assert(disclosure().querySelector('.gap-status').textContent.includes(CombinationCopy.deleted('NVDA and Firefox')), 'the status line names what was deleted');
		assert(document.activeElement === disclosure().querySelector('.gap-add-btn'), 'focus moves to adding one');
		window.close();
	}

	console.log('Guided');
	{
		const booted = boot(seed(), { mode: 'guided' });
		const { document, stored, click, change, type } = booted;
		click(document.querySelector('.phase-chip[data-stage-id="mobile"]'));
		const card = document.getElementById('guided-card');
		const radio = card.querySelector('input[name="g-q-p3-ios-zoom"][value="untested"]');
		assert(!!radio && radio.closest('label').textContent.includes(NotTestedCopy.answerLabel), 'a Guided question offers "Could not test"');
		radio.checked = true;
		change(radio);
		const extra = card.querySelector('#g-fail-q-p3-ios-zoom');
		assert(!extra.classList.contains('is-hidden') && extra.classList.contains('is-untested-answer'), 'the reason editor opens for the answer');
		const field = extra.querySelector('.not-tested-reason');
		assert(!!field && field.getAttribute('aria-invalid') === 'true', 'the Guided reason field is required');
		type(field, 'No iPhone was available.');
		await waitFor('the Guided reason to be saved', () => stored().checklist['q-p3-ios-zoom']?.untestedReason === 'No iPhone was available.');
		assert(stored().checklist['q-p3-ios-zoom'].answer === 'untested' && stored().checklist['q-p3-ios-zoom'].untestedReason === 'No iPhone was available.',
			'the Guided answer and reason are stored');
		assert(!card.querySelector('.gap-section'), 'Guided records no combinations');
		booted.window.close();
	}

	console.log('Export, review and round trip');
	let exported;
	{
		const booted = boot(seed({
			[FORM]: { answer: 'untested', untestedReason: FORM_REASON },
			'q-p2-error-presentation': { answer: 'untested' },
			[SCREEN_READER]: { answer: 'yes', reportText: 'Controls are announced correctly.', untestedCombinations: [{ browser: 'Firefox', assistiveTech: 'NVDA', reason: NVDA_REASON }] },
		}));
		const result = exportedDocument(booted.window);
		exported = result.document;
		assert(result.reviewText.includes(leadOf(Copy.finalReview.notTestedReasonMissing) + 'Are errors shown within the page itself'),
			`the export review names the check still missing its reason (${result.reviewText.match(/Missing the reason[^.]*/)?.[0] || result.reviewText.slice(0, 600)})`);
		assert(!!exported && exported.schemaVersion === 4, 'an audit carrying "Could not test" exports as schema version 4');
		assert(exported.checklist[FORM].untestedReason === FORM_REASON
			&& exported.checklist[SCREEN_READER].untestedCombinations[0].assistiveTech === 'NVDA',
			'the reason and the combination travel in the export');
		booted.window.close();

		const read = AuditSchema.read(exported);
		assert(read.ok && read.auditData.checklist[FORM].answer === 'untested', 'the export reads back');
		const restored = boot(read.auditData);
		const badge = restored.item(FORM).querySelector(`[data-status-for="${FORM}"]`);
		assert(badge?.classList.contains('is-hidden') && !!restored.item(FORM).querySelector(`input[name="${FORM}"][value="untested"]:checked`)
			&& restored.item(FORM).querySelector('.not-tested-reason').value === FORM_REASON,
			'the imported answer shows with its reason');
		restored.window.close();
	}

	console.log('Review summary');
	{
		const booted = boot(seed({
			[FORM]: { answer: 'untested', untestedReason: FORM_REASON },
			[PLAIN]: { answer: 'yes' },
			'q-p1-color-only': { answer: 'no' },
		}));
		const { document } = booted;
		document.getElementById('export-json-btn').click();
		const href = document.querySelector('.final-review-overlay [data-act="email-summary"]')?.getAttribute('href') || '';
		const answeredLead = Copy.auditSummary.checksAnswered({ answered: '\u0000' }).split('\u0000')[0];
		const line = decodeURIComponent(href).split('\n').find(text => text.startsWith(answeredLead)) || '';
		const counts = line.match(/\d+/g) || [];
		const [answered, failing, passing, na, untested] = counts.map(Number);
		const match = counts.length === 5 && line === Copy.auditSummary.checksAnswered({ answered, failing, passing, na, untested }) ? [line, ...counts] : null;
		assert(!!match, `the summary breaks the answered checks down, "not tested" included (${line})`);
		const [total, ...parts] = (match || []).slice(1).map(Number);
		assert(!!match && total === 3 && match[5] === '1', 'the summary counts the "Could not test" answer as not tested');
		assert(!!match && parts.reduce((sum, n) => sum + n, 0) === total, 'the breakdown adds up to the checks answered');
		booted.window.close();
	}

	console.log('Retest');
	{
		const booted = boot(seed({}, { projectDetails: { 'project-title': 'This year', browsers: ['Firefox'] } }));
		const labelResolves = doc => {
			const section = doc.querySelector('.last-year-panel');
			const ids = (section?.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
			return ids.length > 0 && ids.every(id => doc.querySelectorAll(`#${id}`).length === 1 && section.contains(doc.getElementById(id)));
		};
		const emptyPanel = booted.document.querySelector('.last-year-panel');
		assert(!!emptyPanel && emptyPanel.classList.contains('is-hidden') && labelResolves(booted.document),
			'with nothing from last year the list stays hidden and its label still names its own heading');
		await openFile(booted.window, JSON.stringify(exported), { from: 'retest', name: 'last-year.json' });
		(await appDialog(booted.window)).querySelector('[data-act="confirm"]').click();
		await flush();
		const stored = booted.stored();
		booted.window.close();
		assert(!stored.checklist[FORM]?.answer && !stored.checklist[FORM]?.untestedReason, 'last year\'s "Could not test" answer does not carry over');
		assert((stored.retest.baseNotTested || []).some(entry => entry.questionId === FORM && entry.reason === FORM_REASON),
			'the retest records last year\'s check not tested with its reason');
		assert((stored.retest.baseCombinationGaps || []).some(entry => entry.questionId === SCREEN_READER && entry.browser === 'Firefox' && entry.assistiveTech === 'NVDA' && entry.reason === NVDA_REASON),
			'the retest records last year\'s combinations not tested with their reasons');
		assert(stored.checklist[SCREEN_READER].answer === 'yes', 'a tested answer carries over as before');
		assert(!(stored.checklist[SCREEN_READER].untestedCombinations || []).length,
			'last year\'s combination not tested does not carry over onto the check');

		const retest = boot(stored);
		const { document, item, click } = retest;
		const banner = item(FORM).querySelector('.last-year-banner');
		assert(!!banner && banner.textContent.includes(LastYearCopy.bannerLead) && banner.textContent.includes(FORM_REASON),
			'the check raises last year\'s reason');
		const panel = document.querySelector('.last-year-panel');
		assert(!!panel && !panel.classList.contains('is-hidden') && panel.textContent.includes(LastYearCopy.heading), 'the baseline limitations list shows');
		assert(labelResolves(document), 'the shown list is labelled by its one heading');
		const panelRow = () => Array.from(panel.querySelectorAll('.status-row-item')).find(row => /Are input errors/.test(row.textContent));
		assert((panelRow()?.textContent || '').includes(LastYearCopy.notYetReviewed), 'an unreviewed check reads "Not yet reviewed"');
		const comboRow = () => Array.from(panel.querySelectorAll('.status-row-item')).find(row => /NVDA and Firefox/.test(row.textContent));
		// The check's Yes carried over from last year, so the row claims no
		// testing of the combination.
		assert((comboRow()?.textContent || '').includes(LastYearCopy.notRecordedThisYear) && !(comboRow()?.textContent || '').includes(LastYearCopy.testedThisYear)
			&& !comboRow()?.classList.contains('is-pass'),
			`a combination not recorded again on a carried-over answer still needs testing (${comboRow()?.textContent.replace(/\s+/g, ' ').trim()})`);
		const lastYearHint = panel.querySelector('.field-hint')?.textContent || '';
		const [hintChecks, hintCombinations] = (lastYearHint.match(/\d+/g) || []).map(Number);
		assert(hintCombinations > 0 && lastYearHint === LastYearCopy.hint(hintChecks, hintCombinations),
			'the list hint says a combination not recorded again counts as tested in the report');
		click(banner.querySelector('.last-year-keep-btn'));
		const record = retest.stored().checklist[FORM];
		assert(record.answer === 'untested' && record.untestedReason === FORM_REASON, 'keeping the earlier reason records the answer again with its reason');
		assert((item(FORM).querySelector('.last-year-kept')?.textContent || '').includes(LastYearCopy.kept),
			'the check says what was recorded');
		assert(document.activeElement === item(FORM).querySelector(`input[name="${FORM}"][value="untested"]`), 'focus moves to the recorded answer');
		assert(!item(FORM).querySelector('.last-year-banner'), 'the banner goes once the check is answered');
		assert((panelRow()?.textContent || '').includes(LastYearCopy.notTestedAgain), 'the list reads "Not tested again"');

		// Last year's combination is raised on its check, and recorded for
		// this year only when the auditor asks.
		const comboBanner = () => item(SCREEN_READER).querySelector('.last-year-combination-banner');
		const lastYearGap = stored.retest.baseCombinationGaps.find(entry => entry.questionId === SCREEN_READER);
		assert(!!comboBanner() && comboBanner().textContent.includes(LastYearCopy.combinationBannerLead(retest.window.WorkbenchUtils.combinationPhrase(lastYearGap))) && comboBanner().textContent.includes(NVDA_REASON),
			'the check raises last year\'s combination with its reason');
		const recordAgain = comboBanner()?.querySelector('.last-year-record-again-btn');
		assert(recordAgain?.textContent.trim() === LastYearCopy.recordAgain, 'the callout offers to record it as not tested again');
		click(recordAgain);
		const gaps = retest.stored().checklist[SCREEN_READER].untestedCombinations || [];
		assert(gaps.length === 1 && gaps[0].browser === 'Firefox' && gaps[0].assistiveTech === 'NVDA' && gaps[0].reason === NVDA_REASON,
			'"Record it again" records the combination for this year with last year\'s reason');
		assert(retest.stored().checklist[SCREEN_READER].answer === 'yes', 'recording the combination again leaves the answer as it is');
		assert(!comboBanner(), 'the callout goes once the combination is recorded again');
		const disclosure = item(SCREEN_READER).querySelector('.gap-section')?.closest('details.evidence-more');
		assert(!!disclosure?.open && /NVDA and Firefox/.test(disclosure.querySelector('.gap-list')?.textContent || ''),
			'the combination shows in the open "Combinations not tested" list');
		const statusText = disclosure?.querySelector('.gap-status')?.textContent || '';
		assert(statusText.includes(LastYearCopy.recordedAgain) && statusText.includes(LastYearCopy.recordedAgainNext),
			`the status names what was recorded and the next step (${statusText})`);
		assert(document.activeElement === disclosure?.querySelector('.gap-edit-btn'), 'focus moves to the recorded combination\'s Edit control');
		assert((comboRow()?.textContent || '').includes(LastYearCopy.notTestedAgain), 'the list reads "Not tested again" for the combination');

		click(disclosure.querySelector('.gap-remove-btn'));
		assert(!!comboBanner()?.querySelector('.last-year-record-again-btn'), 'removing the combination raises last year\'s callout again');
		assert((comboRow()?.textContent || '').includes(LastYearCopy.notRecordedThisYear), 'the list shows the combination needs testing again after removal');

		click(item(SCREEN_READER).querySelector('.reset-btn'));
		assert(!!comboBanner() && !comboBanner().querySelector('.last-year-record-again-btn')
			&& comboBanner().textContent.includes(LastYearCopy.combinationAnswerFirst),
			'an unanswered check asks for a Yes or No answer before the combination can be recorded again');
		assert((comboRow()?.textContent || '').includes(LastYearCopy.notYetReviewed), 'the list reads "Not yet reviewed" while the check is unanswered');
		retest.window.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll not-tested checks passed');
	process.exit(failures ? 1 : 0);
})();
