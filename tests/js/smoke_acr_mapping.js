// why-test: logic – each criterion's ACR conformance level is derived from coverage status and the share of sampled pages that fail.
// Focused smoke for report-acr.js, on invented audits only.
// Proves: passing is Supports, not applicable is Not Applicable, every kind
// of untested or unfinished criterion is Not Evaluated and never a failure;
// a failure whose pages are all named and cover at most half the sample is
// Partially Supports; one on more than half, Site-wide, or on pages not
// recorded is Does Not Support; a criterion's remarks name each failing
// issue once; a product version the audit records fills its report detail,
// and a product without versions has no version line.
//
// Run: node tests/js/smoke_acr_mapping.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const acr = require(path.join(ROOT, 'app', 'report-acr.js'));

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const CODE = '1.1.1';

// An audit export: `pages` sample pages p1…pn, one stamped coverage row for
// 1.1.1 (unless status is null), automated findings on 1.1.1 with the given
// pages, and failing checks on 1.1.1 with the given pages.
function audit({ pages = 4, status = 'failing', reasons = [], findings = [], checks = [] }) {
	const samplePages = Array.from({ length: pages }, (unused, i) => ({ id: `p${i + 1}`, name: `Page ${i + 1}` }));
	const checklist = {};
	const criteriaSnapshot = {};
	const questionIds = checks.map((check, i) => `q-invented-${i}`);
	checks.forEach((check, i) => {
		criteriaSnapshot[questionIds[i]] = { failOn: 'no', text: 'Invented check?' };
		checklist[questionIds[i]] = { answer: 'no', pages: check.pages, observed: check.title };
	});
	return {
		projectDetails: { 'project-title': 'Invented product' },
		samplePages,
		checklist,
		criteriaSnapshot,
		findings: findings.map((finding, i) => ({ id: 100 + i, section: 'p1-automated', wcag: CODE, description: finding.title, pages: finding.pages })),
		criterionCoverage: { criteria: status ? [{ criterion: CODE, status, questionIds, untestedReasons: reasons }] : [] },
	};
}

const rowFor = data => acr.buildAcr(data, { generationDate: '2026-01-01' }).tables
	.flatMap(table => table.rows).find(row => row.criterion === CODE);

const CASES = [
	['passing', { status: 'passing' }, 'supports'],
	['not applicable', { status: 'na' }, 'not-applicable'],
	['could not be tested', { status: 'untested', reasons: ['No screen reader available'] }, 'not-evaluated'],
	['partly answered', { status: 'partial' }, 'not-evaluated'],
	['unanswered', { status: 'unanswered' }, 'not-evaluated'],
	['no check covers it', { status: 'not-assessed' }, 'not-evaluated'],
	['no coverage row at all', { status: null }, 'not-evaluated'],
	['fails on 1 of 4 pages', { findings: [{ title: 'A', pages: ['p1'] }] }, 'partially-supports'],
	['fails on exactly half the sample', { findings: [{ title: 'A', pages: ['p1'] }, { title: 'B', pages: ['p2'] }] }, 'partially-supports'],
	['two failures on one page count the page once', { findings: [{ title: 'A', pages: ['p1'] }, { title: 'B', pages: ['p1'] }] }, 'partially-supports'],
	['failing check on 1 of 4 pages', { checks: [{ title: 'A', pages: ['p2'] }] }, 'partially-supports'],
	['fails on 3 of 4 pages across two failures', { findings: [{ title: 'A', pages: ['p1', 'p2'] }, { title: 'B', pages: ['p3'] }] }, 'does-not-support'],
	['fails on every page', { findings: [{ title: 'A', pages: ['p1', 'p2', 'p3', 'p4'] }] }, 'does-not-support'],
	['Site-wide failing check', { checks: [{ title: 'A', pages: ['site-wide'] }] }, 'does-not-support'],
	['failure with no pages recorded', { findings: [{ title: 'A', pages: [] }] }, 'does-not-support'],
	['one limited failure and one with no pages', { findings: [{ title: 'A', pages: ['p1'] }, { title: 'B', pages: [] }] }, 'does-not-support'],
	['failure on a page no longer in the sample', { findings: [{ title: 'A', pages: ['gone'] }] }, 'does-not-support'],
	['one-page sample that fails', { pages: 1, findings: [{ title: 'A', pages: ['p1'] }] }, 'does-not-support'],
	['failing with no sample pages', { pages: 0, findings: [{ title: 'A', pages: [] }] }, 'does-not-support'],
];

console.log('Conformance level per audit case');
CASES.forEach(([name, spec, expected]) => {
	const row = rowFor(audit(spec));
	assert(row && row.conformance === expected, `${name} → ${expected}`, row ? `got ${row.conformance}` : 'no row for the criterion');
});

console.log('Remarks');
{
	const row = rowFor(audit({ findings: [{ title: 'Image has no text alternative.', pages: ['p1'] }], checks: [{ title: 'Image has no text alternative.', pages: ['p1'] }, { title: 'Chart has no description.', pages: ['p2'] }] }));
	const count = text => row.remarks.split(text).length - 1;
	assert(count('Image has no text alternative') === 1 && count('Chart has no description') === 1,
		'a failing criterion names each distinct issue once', row.remarks);
	assert(row.affectedPages === 2 && row.sampledPages === 4, 'the remarks count the pages affected against the sample', `${row.affectedPages} of ${row.sampledPages}`);
	assert(rowFor(audit({ status: 'passing' })).remarks === '', 'a supported criterion carries no remark');
}

console.log('Report details');
{
	const versionDetail = model => model.details.find(detail => detail.key === 'productVersion');
	const blank = acr.buildAcr(audit({ status: 'passing' }), { generationDate: '2026-01-01' });
	assert(blank.blankDetails.includes(versionDetail(blank).label), 'an audit with no product version lists it as blank');
	const data = audit({ status: 'passing' });
	data.projectDetails['product-version'] = ' 4.2 ';
	const filled = acr.buildAcr(data, { generationDate: '2026-01-01' });
	assert(JSON.stringify(versionDetail(filled).paragraphs) === JSON.stringify([[{ text: '4.2' }]]), 'the product version the audit records fills its detail', JSON.stringify(versionDetail(filled).paragraphs));
	assert(!filled.blankDetails.includes(versionDetail(filled).label), 'a recorded product version is not listed as blank', filled.blankDetails.join(', '));
	const versionless = audit({ status: 'passing' });
	versionless.projectDetails['product-version-scheme'] = 'none';
	const unversioned = acr.buildAcr(versionless, { generationDate: '2026-01-01' });
	assert(!versionDetail(unversioned) && !unversioned.blankDetails.includes(versionDetail(blank).label),
		'a product without versions has no version line, and none is listed as blank', unversioned.blankDetails.join(', '));

	const envOnly = audit({ status: 'passing' });
	envOnly.projectDetails = {
		'project-title': 'Env Product',
		contacts: [{ name: '', email: 'hidden@example.test', phone: '', other: '', methods: ['phone'] }],
		environment: {
			browsers: [{ id: 'b1', name: 'Firefox', version: '132' }],
			tools: [{ id: 't1', name: 'axe DevTools' }],
			at: [{ id: 'a1', name: 'NVDA', version: '2024.4' }],
		},
	};
	const envBuilt = acr.buildAcr(envOnly, { generationDate: '2026-01-01' });
	const contactDetail = envBuilt.details.find(detail => detail.key === 'contact');
	const methodLines = (envBuilt.details.find(detail => detail.key === 'methods').items || [])
		.map(runs => runs.map(run => run.text).join(''));
	assert(contactDetail.paragraphs.length === 0 && envBuilt.blankDetails.includes(contactDetail.label),
		'a contact with every recorded method unchecked is treated as blank', JSON.stringify(contactDetail));
	assert(methodLines.some(line => line.includes('axe DevTools'))
		&& methodLines.some(line => line.includes('Firefox 132'))
		&& methodLines.some(line => line.includes('NVDA 2024.4')),
		'evaluation methods fall back to structured environment entries', JSON.stringify(methodLines));
}

console.log('Tables');
{
	const model = acr.buildAcr(audit({ status: 'passing' }), { generationDate: '2026-01-01' });
	const codes = model.tables.flatMap(table => table.rows.map(row => row.criterion));
	assert(new Set(codes).size === codes.length, 'each criterion appears in one table once');
	assert(model.tables.map(table => table.level).join() === 'A,AA', 'the report has a Level A table and a Level AA table, and no AAA');
}

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll ACR mapping checks passed');
process.exit(0);
