// Focused smoke for the template fields a generated report left blank.
//
// Proves: on an organisation's own template, the report names every
// template field it left blank – mapped to nothing, or to a value the audit
// does not hold – and nothing on Auditpad's own template or on a fully mapped
// one; after generating, the dialog's status line names those fields with
// the labels the mapping shows and says where to fill them, the mapping
// disclosure opens and takes focus, described by that status line; a report
// with nothing left blank says only where the file went and hands focus to
// Close.
//
// Run: node tests/js/smoke_generate_unfilled_fields.js   (requires jsdom)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { engineWindow } = require('./helpers/word-engine');
const templates = require('./helpers/invented-templates');

const ROOT = path.join(__dirname, '..', '..');
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const COPY = WorkbenchGenerate.COPY;
const audit = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json'), 'utf8'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(test, label) {
	for (let i = 0; i < 400; i += 1) {
		if (test()) return true;
		await delay(25);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

// The engine parts as the module reads them from a page.
const engineView = engineWindow();
const parts = {
	writer: engineView.FettleDocxWriter,
	report: engineView.FettleReportDocument,
	statement: engineView.FettleStatementDocument,
	template: engineView.FettleReportTemplate,
	check: engineView.FettleTemplateCheck,
	options: { libraries: { PizZip: engineView.PizZip, Docxtemplater: engineView.docxtemplater, DOMParser: engineView.DOMParser, XMLSerializer: engineView.XMLSerializer } },
};
const house = templates.houseTemplate();
const checked = parts.check.check(house, Object.assign({ fettleFieldNames: (parts.report.REQUIRED_TEMPLATE_FIELDS || []).concat(['audit_target_label']) }, parts.options));

(async () => {
	console.log('Template fields left blank');

	// ---- what the report left blank ----
	const fettle = WorkbenchGenerate.buildReport(parts, audit, null);
	check('Auditpad\'s own template leaves nothing to name', Array.isArray(fettle.unfilledFields) && fettle.unfilledFields.length === 0);

	const suggested = parts.check.suggestMapping(checked);
	const partial = WorkbenchGenerate.buildReport(parts, audit, { bytes: house, mapping: suggested, result: checked });
	const names = partial.unfilledFields.map(field => `${field.name}:${field.kind}:${field.mapped}`);
	check('the suggested mapping leaves the unmapped field and content control blank, and names both',
		JSON.stringify(names) === JSON.stringify(['client_name:field:true', 'Reference:control:true']), JSON.stringify(names));

	const full = Object.assign({}, suggested, { fields: Object.assign({}, suggested.fields, { client_name: 'organisation', Reference: 'report_title' }) });
	const filled = WorkbenchGenerate.buildReport(parts, audit, { bytes: house, mapping: full, result: checked });
	check('a mapping that fills every field leaves nothing to name', filled.unfilledFields.length === 0, JSON.stringify(filled.unfilledFields));

	// A field mapped to a value this audit does not hold is blank too.
	const noDepartment = JSON.parse(JSON.stringify(audit));
	if (noDepartment.projectDetails) noDepartment.projectDetails['tester-department'] = '';
	const toDepartment = Object.assign({}, full, { fields: Object.assign({}, full.fields, { client_name: 'tester_department' }) });
	const withDepartment = WorkbenchGenerate.buildReport(parts, audit, { bytes: house, mapping: toDepartment, result: checked });
	const withoutDepartment = WorkbenchGenerate.buildReport(parts, noDepartment, { bytes: house, mapping: toDepartment, result: checked });
	check('a field mapped to a value the audit holds is filled', withDepartment.unfilledFields.length === 0, JSON.stringify(withDepartment.unfilledFields));
	check('a field mapped to a value the audit does not hold is named as blank',
		JSON.stringify(withoutDepartment.unfilledFields.map(field => field.name)) === JSON.stringify(['client_name']), JSON.stringify(withoutDepartment.unfilledFields));

	// ---- what the dialog says, and where focus goes ----
	const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', virtualConsole: new VirtualConsole() });
	const win = dom.window;
	const downloads = [];
	win.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
	const view = Object.assign(engineWindow(), {
		document: win.document,
		Blob: win.Blob,
		URL: { createObjectURL: () => 'blob:stand-in', revokeObjectURL() {} },
	});
	let storedMapping = suggested;
	const store = {
		get: async () => ({ name: 'House template.docx', bytes: house, mapping: storedMapping }),
		put: async () => true,
		setMapping: mapping => { storedMapping = mapping; },
		remove: async () => {},
	};
	const context = { window: view, templateStore: store, buildDocument: async () => audit };

	const overlay = await WorkbenchGenerate.openDialog(context);
	const modal = overlay.querySelector('.modal');
	const status = () => modal.querySelector('.generate-report-status');
	modal.querySelector('[data-act="generate"]').click();
	await waitFor(() => downloads.length === 1 && !modal.querySelector('[data-act="generate"][disabled]'), 'the report');
	const text = status().textContent;
	const labels = [COPY.fieldLabel('client_name'), COPY.controlLabel('Reference')];
	check('the status line says the report was generated and where it went', text.startsWith(COPY.statusDone), text);
	check('the status line names each blank field as the mapping labels it', text.includes(COPY.statusUnfilled(labels)), text);
	check('the status line says where to fill them', text.includes(COPY.statusUnfilledAction(2)) && text.includes(COPY.mappingSummary), text);
	const details = modal.querySelector('details.generate-template-mapping');
	const summary = details && details.querySelector(':scope > summary');
	check('the mapping disclosure opens', !!details && details.open);
	check('focus moves to the mapping disclosure, described by the status line',
		win.document.activeElement === summary && summary.getAttribute('aria-describedby') === status().id && !!status().id,
		win.document.activeElement && win.document.activeElement.outerHTML.slice(0, 120));

	// Fill both, generate again: nothing is left blank.
	modal.querySelector('[data-field="client_name"]').value = 'organisation';
	modal.querySelector('[data-field="client_name"]').dispatchEvent(new win.Event('change', { bubbles: true }));
	modal.querySelector('[data-field="Reference"]').value = 'report_title';
	modal.querySelector('[data-field="Reference"]').dispatchEvent(new win.Event('change', { bubbles: true }));
	modal.querySelector('[data-act="generate"]').click();
	await waitFor(() => downloads.length === 2 && !modal.querySelector('[data-act="generate"][disabled]'), 'the second report');
	check('with every field filled the status line says only where the file went', status().textContent === COPY.statusDone, status().textContent);
	check('and focus goes to Close', win.document.activeElement && win.document.activeElement.getAttribute('data-act') === 'close');

	win.close();
	console.log(failures ? `\nFAILED (${failures})` : '\nAll blank template field checks passed');
	process.exit(failures ? 1 : 0);
})();
