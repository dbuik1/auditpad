// Focused smoke test for the Workbench's Scanner review-items surface.
// Proves: the report checks carry a count and one way in, not a list of
// controls; the review editor opens as an accessible dialog on the first
// unresolved item, shows that item's description, page, state, screenshot
// context and mapped check, and offers exactly the stored Scanner disposition
// vocabulary; the rail and the next/previous controls move through the queue;
// an outcome persists and clears the unresolved count; "Logged as a finding"
// opens the finding form prefilled and records nothing until that form is
// saved; the report choice offers both branches while unresolved items remain
// and writes the stored disposition; an audit with no review items shows no
// panel; and merge-import never regresses a Workbench resolution.
//
// Run: node tests/js/smoke_scanner_review_items.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { openFile } = require('./helpers/open-file.js');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const R = WorkbenchCopy.scannerReviews;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = [
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'workbench-audit-schema.js',
	'workbench-copy.js',
	'workbench-storage.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
	'script.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8')).join('\n');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}

function boot(auditData) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	if (auditData) window.localStorage.setItem('a11yAuditData', JSON.stringify(auditData));
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return window;
}

const seeded = {
	projectDetails: { 'project-title': 'Review smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' }, automatedTools: ['WAVE'] },
	samplePages: [{ id: 'pg-1', url: 'https://example.test/library', name: 'Library' }],
	checklist: {},
	findings: [],
	followUpItems: [],
	scannerReviewItems: [
		{
			sourceId: 'sf-nr-1',
			ruleId: 'color-contrast',
			disposition: 'unresolved',
			description: 'Text contrast could not be measured behind the banner.',
			questions: ['q-p2-error-contrast'],
			page: 'pg-1',
			pageState: 'Menu open',
			screenshotState: 'failed',
			screenshotReason: '',
		},
		{
			sourceId: 'sf-nr-2',
			ruleId: 'scanner-captcha',
			disposition: 'no-issue',
			description: 'A CAPTCHA challenge was detected on this page.',
			questions: [],
			page: 'pg-1',
			pageState: '',
			screenshotState: 'present',
			screenshotReason: '',
		},
	],
};

const flat = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

// --- Seeded audit: the panel is a count and a way in ------------------------
{
	const window = boot(JSON.parse(JSON.stringify(seeded)));
	const { document } = window;
	const click = el => el.dispatchEvent(new window.Event('click', { bubbles: true }));
	const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
	const choose = radio => { radio.checked = true; change(radio); };

	const panel = document.querySelector('.scanner-review-panel');
	assert(panel && !panel.classList.contains('is-hidden'), 'the review panel is visible when review items exist');
	assert(flat(panel.querySelector('.scanner-review-count')) === R.count(2, 1),
		'the panel states how many items there are and how many are not checked yet');
	const opener = panel.querySelector('.scanner-review-open-btn');
	assert(opener && flat(opener) === R.open(2), 'one button opens the queue and names the work in it');
	assert(!panel.querySelector('select') && !document.getElementById('unresolved-review-disposition'),
		'the panel carries no outcome or disposition control of its own');
	assert(!panel.querySelector('.field-hint'), 'the panel carries no instruction line');

	// --- The editor opens as a dialog on the first unresolved item ---------
	click(opener);
	let overlay = document.querySelector('.scanner-review-overlay');
	assert(!!overlay && overlay.getAttribute('role') === 'dialog' && overlay.getAttribute('aria-modal') === 'true',
		'the review editor opens as a modal dialog');
	const titleId = overlay?.getAttribute('aria-labelledby');
	assert(!!titleId && flat(overlay.querySelector(`#${titleId}`)) === R.heading,
		'the dialog names itself from its own title');
	assert(document.body.classList.contains('modal-open'), 'opening the review editor locks the background page');
	assert(flat(overlay.querySelector('.scanner-review-position')) === R.position(1, 2),
		'the editor opens on the first unresolved item and says where it is in the queue');
	assert(document.activeElement === overlay.querySelector('.scanner-review-title'),
		'focus moves to the item under review');

	// --- The item is shown whole -------------------------------------------
	assert(flat(overlay.querySelector('.scanner-review-title')) === 'Text contrast could not be measured behind the banner.',
		'the item description is the heading of the item view');
	const facts = flat(overlay.querySelector('.scanner-review-facts'));
	const labelled = (label, value) => new RegExp(`${escapeRegExp(label)}\\s*${escapeRegExp(value)}`).test(facts);
	assert(labelled(R.pageLabel, 'Library') && labelled(R.pageStateLabel, 'Menu open') && labelled(R.screenshotLabel, R.screenshotNotes.failed),
		`the item view shows page, page state and screenshot context (${facts})`);
	const openCheck = overlay.querySelector('.review-fix-btn');
	const checkName = flat(overlay.querySelector('.scanner-review-check'));
	assert(!!openCheck && (openCheck.dataset.target || '').includes('q-p2-error-contrast'),
		'the mapped check is offered as a link out to the check itself');
	const openCheckName = openCheck?.getAttribute('aria-label') || '';
	assert(openCheckName.startsWith(`${R.openCheckJump} – `) && /contrast/i.test(openCheckName),
		'the related-check button names the check and states that following it closes the editor');
	assert((openCheck?.getAttribute('title') || '') === openCheckName,
		'the pointer tooltip says the same as the accessible name');
	assert(flat(openCheck) === R.openCheck, 'the related-check button keeps its short visible label');
	click(openCheck);
	assert(!document.querySelector('.scanner-review-overlay'), 'following the related check does close the editor, as the label says');
	// Reopening lands on the first unresolved item again, which is where the
	// queue was before the jump.
	click(panel.querySelector('.scanner-review-open-btn'));
	overlay = document.querySelector('.scanner-review-overlay');

	// --- The outcome control -----------------------------------------------
	const outcomes = Array.from(overlay.querySelectorAll('.scanner-review-outcome'));
	assert(outcomes.every(radio => radio.type === 'radio'), 'the outcome is a choice between named options');
	assert(outcomes.map(radio => radio.value).join(',') === 'unresolved,manual,finding,no-issue',
		'the outcome control offers exactly the stored Scanner disposition vocabulary');
	assert(outcomes.map(radio => flat(radio.closest('label'))).join('|') === ['unresolved', 'manual', 'finding', 'no-issue'].map(key => R.outcomes[key]).join('|'),
		'the outcome control uses the shared resolution wording');
	assert(flat(overlay.querySelector('.scanner-review-outcome-group .field-hint')) === R.findingHint,
		'the outcome group states the one outcome whose side effect its label does not imply');
	assert(outcomes.find(radio => radio.checked)?.value === 'unresolved', 'the stored outcome is the selected one');

	// --- The rail and the queue controls -----------------------------------
	const railButtons = () => Array.from(overlay.querySelectorAll('.scanner-review-rail-btn'));
	assert(railButtons().length === 2, 'the rail lists every item in the queue');
	assert(railButtons()[0].getAttribute('aria-current') === 'true' && !railButtons()[1].hasAttribute('aria-current'),
		'the rail marks the item on show');
	assert(flat(railButtons()[1]).includes(R.outcomes['no-issue']), 'each rail entry states its own outcome');
	click(overlay.querySelector('[data-act="next"]'));
	assert(flat(overlay.querySelector('.scanner-review-position')) === R.position(2, 2), 'the next control moves down the queue');
	assert(document.activeElement === overlay.querySelector('.scanner-review-title'), 'moving item takes focus to the new item');
	click(overlay.querySelector('[data-act="next"]'));
	assert(flat(overlay.querySelector('.scanner-review-position')) === R.position(1, 2), 'the queue wraps at its end');
	click(overlay.querySelector('[data-act="previous"]'));
	assert(flat(overlay.querySelector('.scanner-review-position')) === R.position(2, 2), 'the previous control moves back up the queue');
	click(railButtons()[0]);
	assert(flat(overlay.querySelector('.scanner-review-position')) === R.position(1, 2), 'a rail entry opens its own item');

	// --- The report choice, while unresolved items remain -------------------
	const choices = Array.from(overlay.querySelectorAll('.unresolved-review-disposition'));
	assert(choices.map(radio => radio.value).join(',') === 'appendix,omit', 'the report choice offers both branches');
	assert(choices.map(radio => flat(radio.closest('label'))).join('|') === [WorkbenchCopy.reportReadiness.appendix, WorkbenchCopy.reportReadiness.omit].join('|'),
		'the report choice states each branch as an outcome');
	assert(choices.every(radio => !radio.checked), 'no report choice is made for the auditor');
	choose(choices[1]);
	assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).reportReadinessOptions.unresolvedReviewDisposition === 'omit',
		'choosing to leave the items out stores the omit disposition');

	// --- Logging a finding is offered, not recorded ------------------------
	const findingOverlay = document.getElementById('finding-modal-overlay');
	choose(overlay.querySelector('.scanner-review-outcome[value="finding"]'));
	assert(!findingOverlay.classList.contains('is-hidden'), 'choosing the finding outcome opens the finding form');
	assert(document.getElementById('finding-description').value === 'Text contrast could not be measured behind the banner.',
		'the finding form opens with the item description filled in');
	assert(document.getElementById('finding-wcag').value === '1.4.3 Contrast (Minimum)',
		'the finding form opens with the criterion the mapped check decides');
	assert(Array.from(document.getElementById('finding-page').selectedOptions).map(o => o.value).join(',') === 'pg-1',
		'the finding form opens with the item page selected');
	assert(JSON.parse(window.localStorage.getItem('a11yAuditData')).scannerReviewItems[0].disposition === 'unresolved',
		'opening the finding form records no outcome');

	click(document.getElementById('cancel-finding-btn'));
	assert(overlay.querySelector('.scanner-review-outcome:checked')?.value === 'unresolved',
		'cancelling the finding form leaves the stored outcome as it was');
	assert(document.activeElement === overlay.querySelector('.scanner-review-outcome:checked'),
		'cancelling returns focus to the outcome control');
	assert(!JSON.parse(window.localStorage.getItem('a11yAuditData')).findings.length, 'cancelling the finding form logs no finding');

	// Saving the form is what records both the finding and the outcome.
	choose(overlay.querySelector('.scanner-review-outcome[value="finding"]'));
	document.getElementById('finding-tool').value = 'WAVE';
	document.getElementById('finding-image-list').insertAdjacentHTML('beforeend', '<img src="data:image/png;base64,iVBORw0KGgo=">');
	document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	const afterSave = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(afterSave.findings.length === 1 && afterSave.findings[0].description === 'Text contrast could not be measured behind the banner.',
		'saving the finding form logs the finding');
	assert(afterSave.scannerReviewItems[0].disposition === 'finding', 'saving the finding form records the finding outcome');
	assert(!overlay.querySelectorAll('.unresolved-review-disposition').length,
		'the report choice disappears once no item is unresolved');
	assert(flat(document.querySelector('.scanner-review-count')) === R.count(2, 0),
		'the panel count follows the outcomes recorded in the editor');

	// --- A plain outcome persists on its own -------------------------------
	choose(overlay.querySelector('.scanner-review-outcome[value="manual"]'));
	const afterManual = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(afterManual.scannerReviewItems[0].disposition === 'manual', 'recording an outcome persists the stored disposition value');
	assert(document.activeElement === overlay.querySelector('.scanner-review-outcome:checked'),
		'recording an outcome keeps focus on the control that recorded it');
	assert(flat(railButtons()[0]).includes(R.outcomes.manual), 'the rail follows the outcome just recorded');

	// --- Closing returns focus to the way in -------------------------------
	click(overlay.querySelector('[data-act="close"]'));
	assert(!document.querySelector('.scanner-review-overlay'), 'closing removes the review editor');
	assert(document.activeElement === document.querySelector('.scanner-review-open-btn'), 'closing returns focus to the opener');
	assert(!document.body.classList.contains('modal-open'), 'closing the review editor unlocks the background page');
	window.close();
}

// --- No review items: no panel ---------------------------------------------
{
	const window = boot({
		projectDetails: { 'project-title': 'Empty smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
		samplePages: [], checklist: {}, findings: [], followUpItems: [],
	});
	const panel = window.document.querySelector('.scanner-review-panel');
	assert(panel && panel.classList.contains('is-hidden'), 'the review panel stays hidden when no review items exist');
	window.close();
}

// A one-pixel PNG standing in for a Scanner screenshot.
const REVIEW_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// --- Merge-import never regresses a Workbench resolution -------------------
// The import path reads the file asynchronously, so this block polls for the
// merge to land and owns the process exit.
function waitFor(condition, then, deadline = Date.now() + 15000) {
	if (condition()) { then(); return; }
	if (Date.now() > deadline) { then(); return; }
	setTimeout(() => waitFor(condition, then, deadline), 50);
}

{
	const resolved = JSON.parse(JSON.stringify(seeded));
	resolved.scannerReviewItems[0].disposition = 'finding';
	const window = boot(resolved);
	window.alert = () => {};
	window.confirm = () => true;
	const envelope = {
		format: 'accessibility-audit-scanner-export',
		version: 1,
		scanner: { name: 'Auditpad Scanner', version: '0.6.0' },
		engine: { name: 'axe-core', version: '4.12.1' },
		browser: { name: 'Google Chrome', version: '138' },
		exportedAt: '2026-07-29T12:00:00.000Z',
		samplePages: [{ id: 'sp-1', url: 'https://example.test/library', title: 'Library' }],
		findings: [],
		reviewItems: [
			{
				id: 'sf-nr-1',
				ruleId: 'color-contrast',
				disposition: 'unresolved',
				description: 'Text contrast could not be measured behind the banner.',
				questions: ['q-p2-error-contrast'],
				context: { pageId: 'sp-1', pageUrl: 'https://example.test/library', stateLabel: 'Menu open' },
			},
			{
				id: 'sf-nr-3',
				ruleId: 'target-size',
				disposition: 'no-issue',
				description: 'Touch target size needed a check.',
				questions: [],
				context: { pageId: 'sp-1', pageUrl: 'https://example.test/library' },
			},
			{
				id: 'sf-nr-4',
				ruleId: 'color-contrast',
				disposition: 'unresolved',
				recordedOutcome: 'no-issue',
				advisory: false,
				description: 'Text contrast over the gradient needs a check.',
				check: 'Measure the lightest part of the background behind the text.',
				note: 'Checked the footer gradient by eye.',
				questions: [],
				context: {
					pageId: 'sp-1',
					pageUrl: 'https://example.test/library',
					wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
					elementCount: 2,
					elements: [
						{ target: '.grad p', html: '<p>Opening times</p>', summary: '', frame: null,
							measure: { best: 5.1, worst: 3.9, required: 4.5, tier: 'undecidable', largeText: false } },
						{ target: '.grad span', html: '<span>Closed</span>', summary: '', frame: null, newSinceDecision: true },
					],
					image: REVIEW_IMAGE,
				},
			},
		],
	};
	openFile(window, JSON.stringify(envelope), { from: 'scanner', name: 'scanner-findings.json' });

	const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData') || '{}');
	waitFor(
		() => (stored().scannerReviewItems || []).some(item => item.sourceId === 'sf-nr-4'),
		() => {
			const items = stored().scannerReviewItems || [];
			const one = items.find(item => item.sourceId === 'sf-nr-1');
			const three = items.find(item => item.sourceId === 'sf-nr-3');
			assert(one && one.disposition === 'finding',
				'an incoming unresolved never regresses a Workbench resolution');
			assert(three && three.disposition === 'no-issue',
				'a Scanner-side resolution still arrives as sent');
			// The Scanner's evidence for an item survives the import whole.
			const four = items.find(item => item.sourceId === 'sf-nr-4');
			assert(four && four.note === 'Checked the footer gradient by eye.', 'the review note survives the import');
			assert(four && four.check === 'Measure the lightest part of the background behind the text.', 'the how-to-check guidance survives the import');
			assert(four && four.recordedOutcome === 'no-issue' && four.advisory === false, 'the recorded outcome and the advisory flag survive the import');
			assert(four && four.wcagCriteria.length === 1 && four.wcagCriteria[0].wcag === '1.4.3', 'the WCAG criteria survive the import');
			assert(four && four.elementCount === 2 && four.elements.length === 2 && four.elements[0].target === '.grad p'
				&& four.elements[1].newSinceDecision === true, 'the elements survive the import');
			assert(four && four.elements[0].measure && four.elements[0].measure.worst === 3.9
				&& four.elements[0].measure.best === 5.1 && four.elements[0].measure.required === 4.5, 'the contrast measure survives the import');
			assert(four && /^data:image\/png;base64,/.test(four.image), 'the screenshot survives the import');
			// The review editor shows that evidence, on a fresh load of the
			// stored audit.
			const reloaded = boot(stored());
			reloaded.document.querySelector('.scanner-review-open-btn').click();
			const railFour = Array.from(reloaded.document.querySelectorAll('.scanner-review-rail-btn'))
				.find(button => /gradient/.test(button.textContent));
			if (railFour) railFour.click();
			const overlayFour = reloaded.document.querySelector('.scanner-review-overlay');
			const editor = overlayFour ? overlayFour.innerHTML.replace(/\s+/g, ' ') : '';
			reloaded.close();
			assert(editor.includes('Checked the footer gradient by eye.') && editor.includes('Measure the lightest part')
				&& editor.includes('1.4.3 Contrast (Minimum)') && ['3.90:1', '5.10:1', '4.5:1'].every(ratio => editor.includes(ratio))
				&& editor.includes(R.newSinceDecision) && editor.includes('<img class="scanner-review-image"'),
				'the review editor shows the note, the guidance, the criteria, the measure and the screenshot');
			window.close();
			if (failures) {
				console.error(`${failures} scanner-review-items smoke check(s) failed.`);
				process.exit(1);
			}
			console.log('\nAll scanner-review-items smoke checks passed.');
			process.exit(0);
		}
	);
}
