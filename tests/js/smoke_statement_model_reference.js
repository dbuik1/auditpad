// Focused smoke: the statement page against the stored model statement.
//
// docs/reference/govuk-model-statement.json holds the fixed headings and
// sentences of the GOV.UK sample accessibility statement, with where and when
// they were read and the licence they are reused under. Proves: the reference
// names its source, retrieval date and licence; a statement with nothing
// filled in prints every fixed heading and sentence character for character,
// the sample's own bracketed placeholders included; each compliance status
// and reason prints the sample's sentence for it; a filled value replaces its
// placeholder and changes nothing else in the sentence. The Word generator is
// held to the same reference by tests/python/smoke_statement_generator.py.
//
// Run: node tests/js/smoke_statement_model_reference.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FettleStatementHTML = require(path.join(ROOT, 'app', 'statement-html.js'));
const { completeAnswers } = require('./helpers/complete-checklist.js');

let failures = 0;
function assert(cond, msg, detail = '') {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg + (detail ? `\n    ${detail}` : '')); failures++; }
}

const reference = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'reference', 'govuk-model-statement.json'), 'utf8'));

// The page as a reader meets it: tags stripped, entities decoded, runs of
// whitespace folded.
function textOf(html) {
	return html
		.replace(/<[^>]+>/g, ' ')
		.replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
		.replace(/\s+/g, ' ')
		.replace(/ ([.,:])/g, '$1')
		.trim();
}

function headingsOf(html) {
	return Array.from(html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/g)).map(match => textOf(match[1]));
}

function bodyFor(statement, answers = { checklist: {} }) {
	return FettleStatementHTML.buildStatementBody({ projectDetails: {}, statement, findings: [], ...answers });
}

console.log('The reference names where it came from');
assert(/^https:\/\/www\.gov\.uk\//.test(reference.source.url), 'the source address is recorded');
assert(reference.source.retrieved === '2026-10-06', 'the retrieval date is recorded');
assert(/^\d{4}-\d{2}-\d{2}$/.test(reference.source.pageLastUpdated), 'the date the source page was last updated is recorded');
assert(reference.source.licence === 'Open Government Licence v3.0' && /open-government-licence\/version\/3/.test(reference.source.licenceUrl),
	'the licence is the Open Government Licence v3.0');
assert(/Open Government Licence v3\.0/.test(reference.source.attribution), 'the attribution statement is carried');

console.log('A statement with nothing filled in prints the model wording');
const blank = bodyFor({ complianceStatus: 'partially', reasonKind: 'both' });
const blankText = textOf(blank);
const blankHeadings = headingsOf(blank);
Object.entries(reference.headings).forEach(([key, heading]) => {
	assert(blankHeadings.includes(heading), `heading: ${key}`, `wanted "${heading}" among ${JSON.stringify(blankHeadings)}`);
});
Object.entries(reference.sentences).forEach(([key, sentence]) => {
	assert(blankText.includes(sentence), `sentence: ${key}`, `wanted "${sentence}"`);
});
assert(blankText.includes(reference.compliance.partially.both), 'the blank statement carries the compliance sentence for its status');

console.log('Each compliance status prints the model sentence for it');
assert(textOf(bodyFor({ complianceStatus: 'fully' }, completeAnswers())).includes(reference.compliance.fully), 'fully compliant');
assert(!textOf(bodyFor({ complianceStatus: 'fully' })).includes(reference.compliance.fully), 'fully compliant is never printed for an audit with untested criteria');
['partially', 'not'].forEach(status => {
	Object.entries(reference.compliance[status]).forEach(([reason, sentence]) => {
		const text = textOf(bodyFor({ complianceStatus: status, reasonKind: reason }));
		assert(text.includes(sentence), `${status} compliant, ${reason}`, `wanted "${sentence}"`);
		const others = Object.values(reference.compliance.partially).concat(Object.values(reference.compliance.not), [reference.compliance.fully])
			.filter(other => other !== sentence);
		assert(others.every(other => !text.includes(other)), `${status} compliant, ${reason}: no other compliance sentence is printed`);
	});
});

console.log('A filled value replaces its placeholder and nothing else');
const filled = textOf(bodyFor({
	organisationName: 'Harbourside Museum',
	siteName: 'Harbourside Museum tickets',
	scope: 'the ticket booking pages',
	complianceStatus: 'partially',
	reasonKind: 'non-compliances',
	feedbackContact: 'the web team',
	responseDays: '10',
	preparedDate: '2026-03-02',
	reviewedDate: '2026-09-14',
	lastTestedDate: '2026-02-20',
	testedBy: 'the web team',
}));
const fill = (sentence, values) => Object.entries(values).reduce((text, [slot, value]) => text.split(slot).join(value), sentence);
assert(filled.includes(fill(reference.sentences.runBy, { '[name of organisation]': 'Harbourside Museum' })), 'the organisation name fills the run-by sentence');
assert(filled.includes(fill(reference.sentences.commitment, { '[Name of organisation]': 'Harbourside Museum' })), 'the organisation name fills the commitment sentence');
assert(filled.includes(fill(reference.sentences.responseTime, { '[number]': '10' })), 'the response time fills the request sentence');
assert(filled.includes(fill(reference.sentences.prepared, {
	'[date when it was first published]': '2 March 2026',
	'[date when it was last reviewed]': '14 September 2026',
})), 'both dates fill the preparation sentences', filled.slice(filled.indexOf('This statement was prepared'), filled.indexOf('This statement was prepared') + 160));
assert(filled.includes(fill(reference.sentences.lastTested, { '[date]': '20 February 2026' })), 'the test date fills the last-tested sentence');
assert(filled.includes(reference.sentences.nonAccessibleOpener), 'the non-accessible content opener is unchanged by any value');
assert(filled.includes(reference.sentences.enforcement), 'the enforcement paragraph is unchanged by any value');

if (failures) {
	console.error(`\nFAIL: ${failures} assertion(s) failed.`);
	process.exit(1);
}
console.log('\nPASS: statement model reference');
process.exit(0);
