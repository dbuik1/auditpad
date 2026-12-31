// Focused smoke test for Workbench-side screenshot-status disclosure.
// Proves: the control offers only the presented states an auditor sets — captured is
// implied by an attached image, so the choices are a failed capture and an
// explicit "no screenshot needed"; an automated finding without a screenshot
// offers that control, its value persists and clears the missing-screenshot
// warning; a screenshot-required failing answer offers the same control, its
// value persists through the shared details handler, and attaching an image
// hides it; states stored by older sessions still load and show as the
// presented state they map to; a failed capture names the next action; a
// finding with no screenshot yet holds the image-disclosure readiness signal
// open; and the recorded states complete it without evidence.
//
// Run: node tests/js/smoke_screenshot_state_disclosure.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const S = require(path.join(ROOT, 'app', 'workbench-copy.js')).screenshotStates;
// The missing-screenshot badge text, taken from the badge a disclosed status clears.
let missingBadge = null;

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

const screenshot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function boot(auditData) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.setItem('a11yAuditData', JSON.stringify(auditData));
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return window;
}

const window = boot({
	projectDetails: { 'project-title': 'Disclosure smoke', browsers: ['Chrome'], browserVersions: { Chrome: '125' } },
	samplePages: [{ id: 'pg-1', url: 'https://example.test/library', name: 'Library' }],
	checklist: {
		'q-p1-alttext-infographic': { answer: 'no' },
		'q-p1-images-of-text': { answer: 'no', image: screenshot },
	},
	findings: [
		{ id: 101, section: 'p1-automated', tool: 'Auditpad Scanner', description: 'Images lack alternatives.', wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }], pages: ['pg-1'] },
		// A state written before the presented three existed.
		{ id: 102, section: 'p1-automated', tool: 'Auditpad Scanner', description: 'Buttons have no accessible name.', wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], pages: ['pg-1'], screenshotState: 'lost' },
		{ id: 103, section: 'p1-automated', tool: 'Auditpad Scanner', description: 'Link text repeats the file name.', wcagCriteria: [{ wcag: '2.4.4', wcagText: '2.4.4 Link Purpose (In Context)' }], pages: ['pg-1'], screenshotState: 'declined' },
	],
	followUpItems: [],
});
const { document } = window;
const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));

// --- Automated finding without a screenshot --------------------------------
{
	const item = document.querySelector('.finding-item[data-finding-id="101"]');
	assert(!!item, 'the automated finding renders');
	const badges = () => Array.from(document.querySelectorAll('.finding-item[data-finding-id="101"] .finding-review-badge')).map(b => b.textContent);
	const warned = badges();
	assert(warned.length > 0, 'a finding with no screenshot and no status warns');
	const select = item.querySelector('.finding-screenshot-state-select');
	assert(select && select.value === '', 'the finding offers a screenshot-status control defaulting to still needed');
	assert(Array.from(select.options).map(o => o.value).join('|') === '|failed|not-required',
		'the control offers still needed plus the two states an auditor sets');
	assert(Array.from(select.options).map(o => o.textContent).join('|')
		=== [S.stillNeeded, ...S.choices.map(choice => choice.label)].join('|'),
		'the offered states read as the presented three');
	assert(!item.querySelector('.screenshot-state-note'),
		'no screenshot status is preselected, so no consequence is stated yet');
	select.value = 'failed';
	select.dispatchEvent(new window.Event('change', { bubbles: true }));
	assert(stored().findings[0].screenshotState === 'failed', 'choosing a status persists it on the finding');
	const cleared = warned.filter(badge => !badges().includes(badge));
	missingBadge = cleared[0] || null;
	assert(cleared.length === 1, 'a disclosed status clears the missing-screenshot warning');
	assert((document.querySelector('.finding-item[data-finding-id="101"] .screenshot-state-note')?.textContent || '').includes(S.notes.finding['capture-failed']),
		'a failed capture states the route back to evidence');

	const noneNeeded = document.querySelector('.finding-item[data-finding-id="101"] .finding-screenshot-state-select');
	noneNeeded.value = 'not-required';
	noneNeeded.dispatchEvent(new window.Event('change', { bubbles: true }));
	assert(stored().findings[0].screenshotState === 'not-required', 'choosing no screenshot needed persists that choice');
	const updated = document.querySelector('.finding-item[data-finding-id="101"]');
	assert(!updated.querySelector('.screenshot-state-note') && !updated.querySelector('select').hasAttribute('aria-describedby'),
		'choosing no screenshot needed leaves the selection as its only description');
}

// --- States stored before the presented three ------------------------------
{
	// A Scanner finding whose screenshot was never attempted (a page scored
	// from a sitemap) arrives as lost: no image and no capture error.
	const lostItem = () => document.querySelector('.finding-item[data-finding-id="102"]');
	const lost = lostItem()?.querySelector('.finding-screenshot-state-select');
	assert(lost && lost.value === '', 'a finding stored as lost loads as still needing a screenshot, never as a failed capture');
	const lostNote = lostItem()?.querySelector('.screenshot-state-note')?.textContent.trim() || '';
	assert(lostNote === S.notes.finding['not-yet'] && !/fail/i.test(lostNote),
		'a not-yet screenshot states the calm state and the route to attach one');
	assert(Array.from(lostItem()?.querySelectorAll('.finding-review-badge') || []).map(b => b.textContent).includes(missingBadge),
		'a not-yet screenshot still carries the missing-screenshot badge');
	assert(lost && lost.selectedOptions[0]?.textContent === S.stillNeeded, 'a not-yet screenshot selects the still-needed status, not capture failed');
	assert(stored().findings[1].screenshotState === 'lost', 'rendering a stored state never rewrites it');
	// A Scanner review row's screenshot note follows the same mapping.
	const reviewNotes = require(path.join(ROOT, 'app', 'workbench-copy.js')).scannerReviews.screenshotNotes;
	assert(reviewNotes.lost !== reviewNotes.failed && reviewNotes.failed === S.choices.find(choice => choice.value === 'failed').label,
		'a review row reads a not-yet screenshot as no screenshot yet and keeps capture failed for a genuine failure');
	const declined = document.querySelector('.finding-item[data-finding-id="103"] .finding-screenshot-state-select');
	assert(declined && declined.value === 'not-required', 'a finding stored as declined loads and shows as no screenshot needed');
	assert(stored().findings[2].screenshotState === 'declined', 'a stored declined state survives the render untouched');
	assert(!declined?.hasAttribute('aria-describedby'), 'a mapped legacy state also needs no secondary description');
}

// --- Screenshot-required failing answer ------------------------------------
{
	const box = document.getElementById('screenshot-state-box-q-p1-alttext-infographic');
	assert(!!box, 'a screenshot-required question carries the status control');
	assert(!box.classList.contains('is-hidden'), 'the control shows while no screenshot is attached');
	const select = box.querySelector('select');
	assert(select.value === '', 'no screenshot needed is never the starting value');
	select.value = 'not-required';
	select.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(stored().checklist['q-p1-alttext-infographic'].screenshotState === 'not-required',
		'choosing a status persists it on the answer');
	assert(!box.querySelector('.screenshot-state-note')?.textContent && !select.hasAttribute('aria-describedby'),
		'choosing no screenshot needed on a check leaves the selection as its only description');

	const imageTextBox = document.getElementById('screenshot-state-box-q-p1-images-of-text');
	assert(imageTextBox && imageTextBox.classList.contains('is-hidden'),
		'an answer with a screenshot attached hides the status control');
	const deleteButton = document.querySelector('#image-uploader-for-q-p1-images-of-text .delete-image-btn');
	deleteButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	assert(!imageTextBox.classList.contains('is-hidden'), 'deleting the screenshot shows the status control');
	const imageTextSelect = imageTextBox.querySelector('select');
	imageTextSelect.value = 'not-required';
	imageTextSelect.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(stored().checklist['q-p1-images-of-text'].screenshotState === 'not-required',
		'a status recorded after deleting the screenshot persists');
}

// --- The disclosures complete the readiness signal in the export ------------
{
	let exportedJSON = '';
	const NativeBlob = window.Blob;
	window.Blob = function(parts, options) {
		exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:disclosure-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function() {
		if (this.tagName === 'A' && this.hasAttribute('download')) return;
		return nativeClick.call(this);
	};
	const exportedReadiness = () => {
		exportedJSON = '';
		document.getElementById('export-json-btn').click();
		document.querySelector('.final-review-overlay [data-act="anyway"]')?.click();
		return JSON.parse(exportedJSON).reportReadiness;
	};

	// A finding with no screenshot yet still needs one, as its badge says.
	const pending = exportedReadiness();
	assert(pending.issues.includes('image-disclosure-incomplete')
		&& pending.checks.imageDisclosure.required - pending.checks.imageDisclosure.disclosed === 1,
		'a finding with no screenshot yet holds the image-disclosure readiness check open');

	const lostSelect = document.querySelector('.finding-item[data-finding-id="102"] .finding-screenshot-state-select');
	lostSelect.value = 'failed';
	lostSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
	const readiness = exportedReadiness();
	assert(!readiness.issues.includes('image-disclosure-incomplete'),
		'recorded statuses complete the image-disclosure readiness check without evidence');
	assert(readiness.checks.imageDisclosure.required === readiness.checks.imageDisclosure.disclosed,
		'every screenshot requirement is either evidenced or explicitly disclosed');
}

window.close();
if (failures) {
	console.error(`${failures} screenshot-state smoke check(s) failed.`);
	process.exit(1);
}
console.log('\nAll screenshot-state disclosure smoke checks passed.');
process.exit(0);
