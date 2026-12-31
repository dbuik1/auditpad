// The Workbench's manual report areas follow the chosen report format: the
// criterion roll-up rows and the per-check previews are drawn from that
// format's own content contract, and changing the format redraws both. The
// public Workbench ships one format, so an invented second one is supplied
// through the FettleReportKitDocuments global (helpers/invented-report-kit.js).
//
// Run: node tests/js/smoke_report_kit_areas.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { ROOT, bootWorkbench: bootFromIndex } = require('./helpers/boot-workbench.js');
const { INVENTED_KIT_ID, INVENTED_UNMAPPED_QID, inventedReportKitDocument, supplyInventedReportKit } = require('./helpers/invented-report-kit.js');

const api = require(path.join(ROOT, 'app', 'report-content-contract.js'));
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'report-kit', 'report-kits.json'), 'utf8'));
const invented = inventedReportKitDocument();
const kits = { kits: registry.kits.map(kit => ({ id: kit.id })).concat({ id: INVENTED_KIT_ID }) };

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

// Questions whose home differs between the formats: keyboard access is
// mapped by both under different section labels, text contrast only by the
// twelve-area format.
const SHARED_QID = 'q-p2-keyboard-access';
const TWELVE_ONLY_QID = INVENTED_UNMAPPED_QID;
const NOT_MAPPED_TEXT = 'This check is not mapped to a section in the current Word report template.';

function contractFor(kitId) {
	return kitId === INVENTED_KIT_ID ? invented.contract : api.contractForKit(kitId);
}
function areaLabels(kitId) {
	return contractFor(kitId).manual.areas.filter(area => area.questionIds.length).map(area => area.label);
}
function areaLabelFor(kitId, qId) {
	const area = contractFor(kitId).manual.areas.find(a => a.questionIds.includes(qId));
	return area ? area.label : '';
}

// The load order is index.html's, read by the shared helper, so a script
// added to the page reaches this smoke without an edit here.
function bootWorkbench(kitId) {
	const seed = {
		projectDetails: {
			browsers: ['Chrome'],
			browserVersions: { Chrome: '125' },
			contacts: [{ name: 'Team', email: 'team@example.test', phone: '', other: '', methods: ['email'] }],
			'project-title': 'Report format smoke',
			'project-url': 'https://example.test',
			automatedTools: ['axe'],
		},
		samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test' }],
		checklist: {
			[SHARED_QID]: { answer: 'no' },
			[TWELVE_ONLY_QID]: { answer: 'no' },
		},
		findings: [],
		elementLog: [],
		elementInventory: {},
		preferences: { reportKit: kitId },
	};
	const { window } = bootFromIndex({
		beforeScripts(win) {
			supplyInventedReportKit(win);
			win.localStorage.setItem('a11yAuditData', JSON.stringify(seed));
			win.localStorage.setItem('a11yLinearWorkspacePreset', 'balanced');
		},
	});
	return window;
}

function rollupLabels(window) {
	const doc = window.document;
	doc.getElementById('export-json-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
	const review = doc.querySelector('.final-review-overlay');
	const rows = Array.from(review.querySelectorAll('.criterion-rollup .status-row-item'));
	const labels = rows.map(row => (row.querySelector('.status-row-title')?.textContent || '').trim());
	review.querySelector('[data-act="back"]').dispatchEvent(new window.Event('click', { bubbles: true }));
	return labels;
}

function previewHeading(window, qId) {
	const slot = window.document.querySelector(`.report-preview-slot[data-question-id="${qId}"]`);
	return {
		heading: (slot?.querySelector('.report-preview-heading')?.textContent || '').trim(),
		unmapped: !!slot && slot.textContent.includes(NOT_MAPPED_TEXT),
	};
}

function sameList(a, b) {
	return a.length === b.length && a.every((item, index) => item === b[index]);
}

kits.kits.forEach(kit => {
	console.log(`Report format: ${kit.id}`);
	const window = bootWorkbench(kit.id);
	const expected = areaLabels(kit.id);
	const labels = rollupLabels(window);
	assert(labels.length === expected.length, `one roll-up row per mapped area of the format (${labels.length} rows)`);
	assert(sameList(labels, expected), 'the roll-up rows carry the format\'s own section labels, in its order');
	const shared = previewHeading(window, SHARED_QID);
	assert(shared.heading === areaLabelFor(kit.id, SHARED_QID) && !shared.unmapped,
		`the keyboard-access preview names the format's own section (${shared.heading})`);
	const twelveOnly = previewHeading(window, TWELVE_ONLY_QID);
	const mappedHere = !!areaLabelFor(kit.id, TWELVE_ONLY_QID);
	assert(twelveOnly.unmapped === !mappedHere,
		mappedHere ? 'text contrast previews under its section' : 'text contrast reads as not mapped under this format');
	window.close();
});

console.log('Changing the format in the running Workbench');
{
	const window = bootWorkbench('twelve-area');
	const select = window.document.querySelector('.report-kit-select');
	assert(!!select, 'the report format control is on the page');
	select.value = INVENTED_KIT_ID;
	select.dispatchEvent(new window.Event('change', { bubbles: true }));
	const shared = previewHeading(window, SHARED_QID);
	assert(shared.heading === areaLabelFor(INVENTED_KIT_ID, SHARED_QID),
		`the keyboard-access preview redraws for the new format (${shared.heading})`);
	assert(previewHeading(window, TWELVE_ONLY_QID).unmapped, 'a check the new format does not map reads as not mapped');
	assert(sameList(rollupLabels(window), areaLabels(INVENTED_KIT_ID)), 'the roll-up redraws with the new format\'s sections');
	const stored = JSON.parse(window.localStorage.getItem('a11yAuditData'));
	assert(stored.preferences.reportKit === INVENTED_KIT_ID, 'the chosen format is saved');
	window.close();
}

if (failures) console.error(`${failures} report-format area check(s) failed.`);
else console.log('All report-format area checks passed.');
process.exit(failures ? 1 : 0);
