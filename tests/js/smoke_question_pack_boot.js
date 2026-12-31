/* Focused smoke — question packs reaching the running Workbench.
   Boots the real page with pack layer documents supplied the same way a
   host page supplies profiles, and proves the composed set is what every
   surface sees: the linear checklist renders the added question and not
   the removed one, rewording shows the organisation's wording, a stored
   answer to a removed question survives invisibly into the export, the
   export records pack provenance beside the content profile, its derived
   statement evidence reports the criterion the removal left unassessed,
   and an invalid pack refuses the boot loudly instead of falling back to
   the standard bank.
   Run: node tests/js/smoke_question_pack_boot.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const WorkbenchCopy = require('../../app/workbench-copy.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const modules = [
	'workbench-copy.js',
	'question-bank.js',
	'workbench-profile.js',
	'report-prose.js',
	'workbench-utils.js',
	'workbench-question-pack.js',
	'workbench-page-identity.js',
	'workbench-evidence.js',
	'statement-data.js',
	'workbench-audit-schema.js',
	'report-content-contract.js',
	'report-readiness-contract.js',
	'report-readiness.js',
	'picker-markup.js',
].map(name => fs.readFileSync(path.join(ROOT, 'app', name), 'utf8'));
const script = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

let failures = 0;
function check(condition, message) {
	if (condition) { console.log('  OK ' + message); }
	else { console.error('  FAIL ' + message); failures++; }
}

const organisationPack = {
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation',
	version: 2,
	operations: [
		{ op: 'remove', questionId: 'q-p3-motion-actuation' },
		{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' },
		{ op: 'add', section: 'p5-compliance', after: 'q-p5-help-section', question: {
			id: 'qx-exampleorg-plain-language',
			text: 'Is the page free of unexplained jargon?',
			tip: 'Check against the house style guide.',
			failOn: 'no',
			criteria: ['3.1.2'],
			passText: 'The pages tested used plain language throughout.',
		} },
	],
};

function boot(packDocuments, storedAudit, options) {
	const expectRefusal = !!(options && options.expectRefusal);
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => {
		// The invalid-pack boot throws on purpose; only unexpected errors
		// should read as failures in this smoke's output.
		if (expectRefusal && String(error && error.message || error).includes(WorkbenchCopy.startup.invalidQuestionPacksLog)) return;
		console.error('JSDOM ERROR:', error && error.stack || error);
	});
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://localhost/' });
	const { window } = dom;
	window.scrollIntoView = () => {};
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.clear();
	if (storedAudit) window.localStorage.setItem('a11yAuditData', JSON.stringify(storedAudit));
	Object.entries(options && options.storage || {}).forEach(([key, value]) => {
		window.localStorage.setItem(key, value);
	});
	let exportedJSON = '';
	const NativeBlob = window.Blob;
	window.Blob = function (parts, options) {
		exportedJSON = (parts || []).map(part => typeof part === 'string' ? part : '').join('');
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:question-pack-smoke';
	window.URL.revokeObjectURL = () => {};
	if (packDocuments) window.FettleQuestionPackDocuments = packDocuments;
	modules.forEach(source => window.eval(source));
	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return { dom, window, exportJSON: () => exportedJSON };
}

function exportDocument(context) {
	const { window } = context;
	window.document.getElementById('export-json-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
	const anyway = window.document.querySelector('.final-review-overlay [data-act="anyway"]');
	if (anyway) anyway.dispatchEvent(new window.Event('click', { bubbles: true }));
	return context.exportJSON() ? JSON.parse(context.exportJSON()) : null;
}

console.log('Question packs in the running Workbench');

// ---- packed boot: the composed set is the one the page renders ----
const packed = boot([organisationPack], {
	projectDetails: { browsers: [] },
	samplePages: [],
	checklist: {
		'q-p3-motion-actuation': { answer: 'no', reportText: 'Answered before the pack removed this question.' },
	},
	findings: [],
	elementLog: [],
});
const packedDocument = packed.window.document;
check(!!packedDocument.querySelector('[data-qid="qx-exampleorg-plain-language"]'),
	'the linear checklist renders the pack-added question');
check(!packedDocument.querySelector('[data-qid="q-p3-motion-actuation"]'),
	'the linear checklist does not render the removed question');
check((packedDocument.getElementById('main-content') || packedDocument.body).textContent.includes('Does every field carry a visible label in the house wording?'),
	'the linear checklist shows the reworded text');

const packedExport = exportDocument(packed);
check(!!packedExport, 'a packed audit exports');
check(JSON.stringify(packedExport && packedExport.questionPacks && packedExport.questionPacks.packs) === JSON.stringify([
	{ layer: 'organisation', id: 'example-organisation', version: 2, operationCount: 3 },
]), 'the export records pack provenance: layer, id, version and operation count');
check(!!packedExport && JSON.stringify(packedExport.questionPacks.removedQuestionIds) === JSON.stringify(['q-p3-motion-actuation']),
	'the export pack summary lists the removed question ids');
check(!!packedExport && Array.isArray(packedExport.questionPacks.documents)
	&& packedExport.questionPacks.documents.length === 1
	&& packedExport.questionPacks.documents[0].id === 'example-organisation',
	'the export carries the full pack documents for a pack-aware Scanner');
check(!!packedExport && !!packedExport.checklist['q-p3-motion-actuation'],
	'a stored answer to a removed question survives invisibly into the export');
check(!!packedExport && (packedExport.statementData.notAssessedCriteria || []).some(entry => entry.criterion === '2.5.4'),
	'the exported statement evidence reports the criterion the removal left unassessed');
packed.window.close();

// ---- unpacked boot: nothing changes for the uncustomised product ----
const plain = boot(null, {
	projectDetails: { browsers: [] },
	samplePages: [],
	checklist: {},
	findings: [],
	elementLog: [],
});
check(!!plain.window.document.querySelector('[data-qid="q-p3-motion-actuation"]'),
	'without packs the standard bank renders unchanged');
const plainExport = exportDocument(plain);
check(!!plainExport && plainExport.questionPacks === undefined,
	'without packs the export carries no question pack record');
check(!!plainExport && plainExport.statementData.notAssessedCriteria.map(entry => entry.criterion).join() === '1.4.13',
	'without packs only the standard gap is reported');
plain.window.close();

// ---- guided mode: the composed flow, and a stale position clamping ----
// The pack nets one extra guided step (two stage-entry additions, one
// stage-entry removal), so the step counter proves guided mode runs the
// composed flow, not the bank's. The stored position deliberately points
// far past the end – a pack shrinking the flow mid-audit must clamp
// cleanly, never crash or lose the auditor.
const guidedPack = {
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'example-organisation',
	version: 2,
	operations: [
		{ op: 'remove', questionId: 'q-p3-motion-actuation' },
		{ op: 'add', section: 'p5-compliance', after: 'q-p5-help-section', question: {
			id: 'qx-exampleorg-plain-language', text: 'Is the page free of unexplained jargon?', failOn: 'no',
		} },
		{ op: 'add', section: 'p3-magnification', after: 'q-p3-reflow', question: {
			id: 'qx-exampleorg-zoom-house-style', text: 'Does zoomed layout keep the house style readable?', failOn: 'no',
		} },
	],
};
function guidedStepTotal(context) {
	const counter = context.window.document.getElementById('guided-step-counter').textContent;
	const numbers = counter.match(/\d+/g) || [];
	return Number(numbers[numbers.length - 1] || 0);
}
const guidedStorage = { a11yAuditMode: 'guided', a11yGuidedState: JSON.stringify({ phaseIndex: 0, stepIndex: 999 }) };
const guidedPlain = boot(null, null, { storage: guidedStorage });
const plainTotal = guidedStepTotal(guidedPlain);
guidedPlain.window.close();
const guidedPacked = boot([guidedPack], null, { storage: guidedStorage });
const packedTotal = guidedStepTotal(guidedPacked);
check(plainTotal > 0 && packedTotal === plainTotal + 1,
	'guided mode walks the composed flow: two added steps and one removed net one extra');
check((guidedPacked.window.document.getElementById('guided-step-counter').textContent.match(/\d+/g) || []).join(',') === `${packedTotal},${packedTotal}`,
	'a stored guided position past the end clamps to the last step instead of crashing');
guidedPacked.window.close();

// ---- invalid pack: loud refusal, never a silent fallback ----
const invalid = boot([{
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'broken-pack',
	version: 1,
	operations: [{ op: 'remove', questionId: 'q-does-not-exist' }],
}], null, { expectRefusal: true });
const alertBanner = invalid.window.document.querySelector('[role="alert"]');
check(!!alertBanner && alertBanner.textContent.includes(WorkbenchCopy.startup.invalidQuestionPacks),
	'an invalid pack blocks the boot with a visible explanation');
check(!!alertBanner && /q-does-not-exist/.test(alertBanner.textContent),
	'the refusal names the failing operation target');
check(!invalid.window.document.querySelector('[data-qid="q-p3-motion-actuation"]'),
	'the refused boot renders no checklist at all rather than the wrong question set');
invalid.window.close();

// ---- pack wording is text at every renderer ----
// A pack is distributed as a file and reaches every checklist and guided
// renderer. The document is refused when it carries markup, and each sink
// escapes as well, so neither gate alone is load-bearing.
const markupPack = boot([{
	schema: 'fettle-question-pack',
	schemaVersion: 1,
	layer: 'organisation',
	id: 'markup-pack',
	version: 1,
	operations: [{ op: 'reword', questionId: 'q-p2-tooltips', text: 'Do tooltips work? <span id="pack-markup">seed</span>' }],
}], null, { expectRefusal: true });
check(!markupPack.window.document.getElementById('pack-markup'),
	'a pack carrying markup renders no element');
const markupBanner = markupPack.window.document.querySelector('[role="alert"]');
check(!!markupBanner && markupBanner.textContent.includes(WorkbenchCopy.startup.invalidQuestionPacks) && markupBanner.textContent.includes('reword'),
	'the refusal says a pack field carries wording, not markup');
markupPack.window.close();

const sinks = [
	['>${escapeHtml(q.heading)}</h4>', 'the linear section heading'],
	['<label for="${escapeHtml(ci.id)}">${escapeHtml(ci.label)}</label>', 'the conditional input label'],
	['${escapeHtml(sd.text)}</label>', 'the structured-detail label'],
	['<p id="q-text-${q.id}">${escapeHtml(q.text)}</p>', 'the linear question text'],
	['<label for="${q.id}">${escapeHtml(q.text)}</label>', 'the linear textarea label'],
	['<span>${escapeHtml(q.tip)}</span>', 'the guided question tip'],
	['<p class="guided-question-text">${escapeHtml(q.text)}</p>', 'the guided question text'],
];
sinks.forEach(([snippet, label]) => {
	check(script.includes(snippet), `${label} escapes the pack wording it renders`);
});

console.log(failures ? `\nFAILED (${failures})` : '\nAll question-pack boot checks passed');
process.exit(failures ? 1 : 0);
