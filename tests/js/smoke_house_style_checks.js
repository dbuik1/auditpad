// Focused smoke for the deterministic house-style checks in report-prose.js.
//
// These run on the auditor's machine before the AI proofread pass: a string
// they fault is settled locally and never travels. Every finding quotes the
// exact offending substring so a correction can be applied in place, and a
// sentence-length finding suggests nothing — shortening is judgement, not
// substitution.
//
// Run: node tests/js/smoke_house_style_checks.js
'use strict';

const path = require('path');
const FettleReportProse = require(path.join(__dirname, '..', '..', 'app', 'report-prose.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const issues = text => FettleReportProse.houseStyleIssues(text);
const kinds = text => issues(text).map(issue => issue.kind);

console.log('Deterministic house-style checks');

check('clean British English wording raises nothing',
	issues('The site does not meet the standard because colour contrast fails on most pages.').length === 0);

// ---- em dashes -----------------------------------------------------------
{
	const found = issues('The standard — colour contrast — is not met.');
	check('an em dash is faulted as a dash issue', found.some(issue => issue.kind === 'dash'));
	const dash = found.find(issue => issue.kind === 'dash');
	check('the matched span takes its spaces with it, so the fix lands spaced',
		dash.offending_text === ' — ' && dash.suggested_text === ' – ',
		JSON.stringify(dash));
	check('applying the fix in place yields one spaced en dash',
		'The standard — colour.'.replace(dash.offending_text, dash.suggested_text) === 'The standard – colour.');
}

// ---- contractions --------------------------------------------------------
check("\"don't\" is faulted with its expansion", (() => {
	const found = issues("The images don't have alternatives.");
	const hit = found.find(issue => issue.kind === 'contraction');
	return hit && hit.offending_text === "don't" && hit.suggested_text === 'do not';
})(), JSON.stringify(issues("The images don't have alternatives.")));
check('a typographic apostrophe is matched too',
	issues('The service can’t be used by keyboard.').some(issue => issue.kind === 'contraction'));
check('a capitalised contraction keeps its capital in the fix', (() => {
	const hit = issues("Don't rely on colour alone.").find(issue => issue.kind === 'contraction');
	return hit && hit.suggested_text === 'Do not';
})());

// ---- abbreviations and Latinisms ----------------------------------------
check('"a11y" is faulted with the full word', (() => {
	const hit = issues('The a11y basics are missing.').find(issue => issue.kind === 'abbreviation');
	return hit && hit.suggested_text === 'accessibility';
})());
check('"e.g." is faulted as a Latin abbreviation', (() => {
	const hit = issues('Some controls, e.g. the menu, fail.').find(issue => issue.kind === 'latin');
	return hit && hit.suggested_text === 'for example';
})());
check('"divs." is not mistaken for the "vs." Latin abbreviation',
	!issues('Use semantic landmarks instead of divs.').some(issue => issue.kind === 'latin'));
check('"Buttons vs. links" is still faulted for "vs."',
	issues('Buttons vs. links').some(issue => issue.kind === 'latin' && issue.offending_text === 'vs.'));
check('contractions match whole words only',
	!issues("scantron't").some(issue => issue.kind === 'contraction'));

// ---- American spellings --------------------------------------------------
check('"color" is faulted with the British spelling', (() => {
	const hit = issues('The color of the link is too light.').find(issue => issue.kind === 'spelling');
	return hit && hit.suggested_text === 'colour';
})());
check('"colour" itself is never faulted',
	!issues('The colour of the link is right.').some(issue => issue.kind === 'spelling'));

// ---- sentence length -----------------------------------------------------
{
	const long = 'This sentence has been written deliberately so that it runs on and on past the twenty five word limit that the house style sets for every sentence in a report.';
	const found = issues(long);
	check('a sentence over 25 words is faulted', found.some(issue => issue.kind === 'length'));
	const length = found.find(issue => issue.kind === 'length');
	check('a length finding quotes the sentence and suggests no substitution',
		length.offending_text === long && length.suggested_text === '');
	check('a 25-word sentence is not faulted',
		!issues('One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty one two three four five.').some(issue => issue.kind === 'length'));
}

// ---- shape ---------------------------------------------------------------
check('every finding quotes a substring of the text it faults', (() => {
	const text = "The color — it doesn't meet a11y norms, e.g. links.";
	return issues(text).every(issue => text.includes(issue.offending_text));
})());
check('duplicate offences are reported once',
	issues("don't and don't again").filter(issue => issue.kind === 'contraction').length === 1);
check('an empty or missing value raises nothing',
	issues('').length === 0 && issues(null).length === 0 && issues(undefined).length === 0);

console.log(failures ? `\nFAILED (${failures})` : '\nAll house-style check smokes passed');
process.exit(failures ? 1 : 0);
