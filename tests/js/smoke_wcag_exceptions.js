/* Focused smoke for the curated WCAG exceptions list, wcag-exceptions.js.

   Run: node tests/js/smoke_wcag_exceptions.js

   The Testing coach may raise an exception only by citing an id from this
   list, so the list is a contract: each id is unique and names its own
   criterion, each entry says what the text allows and what to verify, and
   each links the criterion in the WCAG 2.2 Recommendation. Coverage is
   pinned against the question bank: every Level A or AA criterion the bank
   maps either has entries or is named in NO_EXCEPTIONS, so an omission is
   a recorded decision. The summaries and checks can reach the interface
   beside a coach note, so they are held to the house copy rules through
   the deterministic house-style check in report-prose.js. */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const MODULE_PATH = path.join(ROOT, 'app', 'wcag-exceptions.js');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

// ---- Loading ---------------------------------------------------------------

check('Node runs this smoke without a document', typeof document === 'undefined');
let WcagExceptions = null;
try {
	WcagExceptions = require(MODULE_PATH);
} catch (error) {
	check('the module loads in Node', false, error.message);
	process.exit(1);
}
check('the module loads in Node', Boolean(WcagExceptions));

// The page loads the file as a plain script: with no module system, the
// factory has to publish the global on the root it was handed.
const pageContext = vm.createContext({});
vm.runInContext(fs.readFileSync(MODULE_PATH, 'utf8'), pageContext);
check('as a page script, the module publishes the WcagExceptions global',
	Boolean(pageContext.WcagExceptions) && Array.isArray(pageContext.WcagExceptions.ENTRIES)
	&& pageContext.WcagExceptions.ENTRIES.length === WcagExceptions.ENTRIES.length);

const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const { houseStyleIssues } = require(path.join(ROOT, 'app', 'report-prose.js'));

const { WCAG, KINDS, CRITERIA, NO_EXCEPTIONS, ENTRIES, byId, forCriteria } = WcagExceptions;

// ---- Structure -------------------------------------------------------------

check('the module and its tables are frozen',
	Object.isFrozen(WcagExceptions) && Object.isFrozen(ENTRIES) && Object.isFrozen(CRITERIA)
	&& Object.isFrozen(NO_EXCEPTIONS) && Object.isFrozen(KINDS) && Object.isFrozen(WCAG));
check('the list targets WCAG 2.2 and links the Recommendation on w3.org',
	WCAG.version === '2.2' && new URL(WCAG.url).host === 'www.w3.org');
check('the kinds are exception, condition and scope',
	JSON.stringify(KINDS) === JSON.stringify(['exception', 'condition', 'scope']));
check('the list holds entries', ENTRIES.length > 0, `${ENTRIES.length} entries`);

const ENTRY_KEYS = ['id', 'criterion', 'kind', 'summary', 'check', 'source'];
const seen = new Set();
const duplicateIds = [];
const structureFaults = [];
ENTRIES.forEach(item => {
	if (seen.has(item.id)) duplicateIds.push(item.id);
	seen.add(item.id);
	const where = String(item.id);
	if (!Object.isFrozen(item)) structureFaults.push(`${where}: not frozen`);
	if (JSON.stringify(Object.keys(item)) !== JSON.stringify(ENTRY_KEYS)) structureFaults.push(`${where}: keys ${Object.keys(item).join(', ')}`);
	const criterion = CRITERIA[item.criterion];
	if (!criterion) {
		structureFaults.push(`${where}: criterion ${item.criterion} is not classified`);
		return;
	}
	if (criterion.level === 'AAA') structureFaults.push(`${where}: ${item.criterion} is Level AAA`);
	const prefix = `${item.criterion}-`;
	if (!item.id.startsWith(prefix) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id.slice(prefix.length))) {
		structureFaults.push(`${where}: id does not open with its criterion followed by a lower-case slug`);
	}
	if (!KINDS.includes(item.kind)) structureFaults.push(`${where}: kind ${item.kind}`);
	['summary', 'check'].forEach(field => {
		const value = item[field];
		if (typeof value !== 'string' || !value.trim()) structureFaults.push(`${where}: empty ${field}`);
	});
	let host = '';
	try { host = new URL(item.source).host; } catch (error) { host = ''; }
	if (host !== 'www.w3.org') structureFaults.push(`${where}: source is not on w3.org`);
	if (item.source !== `${WCAG.url}#${criterion.slug}`) structureFaults.push(`${where}: source does not link its own criterion`);
});
check('every id is unique', duplicateIds.length === 0, duplicateIds.join(', '));
check('every entry is frozen, complete, names a classified A or AA criterion, opens its id with that criterion, uses a known kind and links the criterion on w3.org',
	structureFaults.length === 0, structureFaults.join('\n  '));

const criterionFaults = Object.keys(CRITERIA).filter(id => {
	const value = CRITERIA[id];
	return !/^\d\.\d{1,2}\.\d{1,2}$/.test(id) || !['A', 'AA', 'AAA'].includes(value.level)
		|| !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slug) || !Object.isFrozen(value);
});
check('every classified criterion has a number, a level and a Recommendation fragment', criterionFaults.length === 0, criterionFaults.join(', '));

KINDS.forEach(kind => {
	check(`the list uses the ${kind} kind`, ENTRIES.some(item => item.kind === kind));
});

// ---- Coverage against the question bank -------------------------------------

const mapped = Object.keys(bank.criterionQuestionMap);
check('the question bank maps criteria to check against', mapped.length > 0);
const unclassified = mapped.filter(id => !CRITERIA[id]);
check('every criterion the question bank maps is classified with its level', unclassified.length === 0, unclassified.join(', '));
const stale = Object.keys(CRITERIA).filter(id => !mapped.includes(id));
check('every classified criterion is still mapped by the question bank', stale.length === 0, stale.join(', '));

const withEntries = new Set(ENTRIES.map(item => item.criterion));
const inScope = mapped.filter(id => CRITERIA[id] && CRITERIA[id].level !== 'AAA');
const uncovered = inScope.filter(id => !withEntries.has(id) && !NO_EXCEPTIONS.includes(id));
check('every mapped Level A or AA criterion has entries or is named in NO_EXCEPTIONS', uncovered.length === 0, uncovered.join(', '));
const contradictory = NO_EXCEPTIONS.filter(id => withEntries.has(id));
check('no criterion both has entries and is named in NO_EXCEPTIONS', contradictory.length === 0, contradictory.join(', '));
const badNoExceptions = NO_EXCEPTIONS.filter((id, index) => !CRITERIA[id] || CRITERIA[id].level === 'AAA' || NO_EXCEPTIONS.indexOf(id) !== index);
check('NO_EXCEPTIONS names only classified Level A or AA criteria, each once', badNoExceptions.length === 0, badNoExceptions.join(', '));
const aaa = mapped.filter(id => CRITERIA[id] && CRITERIA[id].level === 'AAA');
check('a mapped Level AAA criterion carries no entries', aaa.every(id => !withEntries.has(id)), aaa.join(', '));

// ---- Copy style ---------------------------------------------------------------

// American spellings beyond the house-style list in report-prose.js that
// this subject matter reaches for.
const AMERICAN = /\b(?:colors?|center(?:ed|s)?|recogniz\w*|synchroniz\w*|labeled|customiz\w*|organiz\w*|behavior\w*|analyz\w*|catalog|program(?:s|med)?|favor\w*|honor\w*|minimiz\w*|maximiz\w*|prioritiz\w*|memoriz\w*|utiliz\w*|optimiz\w*)\b/i;
// Rationale shapes the user-facing copy guard rejects in interface text.
const RATIONALE = /\bbecause\b|\bso that\b|!/i;

const copyFaults = [];
ENTRIES.forEach(item => {
	['summary', 'check'].forEach(field => {
		const text = String(item[field] || '');
		const where = `${item.id} ${field}`;
		houseStyleIssues(text).forEach(issue => copyFaults.push(`${where}: ${issue.kind} "${issue.offending_text}"`));
		const american = text.match(AMERICAN);
		if (american) copyFaults.push(`${where}: American spelling "${american[0]}"`);
		if (/\S–|–\S/.test(text)) copyFaults.push(`${where}: an en dash without a space on each side`);
		if (/ - /.test(text)) copyFaults.push(`${where}: a spaced hyphen standing for a dash`);
		if (RATIONALE.test(text)) copyFaults.push(`${where}: rationale or exclamation`);
		if (!/^[A-Z]/.test(text) || !/\.$/.test(text)) copyFaults.push(`${where}: does not open with a capital and close with a full stop`);
		if (text.split(/(?<=[.?])\s+/).length !== 1) copyFaults.push(`${where}: more than one sentence`);
		if (/\s{2,}/.test(text) || text !== text.trim()) copyFaults.push(`${where}: stray whitespace`);
	});
	if (!/^Check /.test(item.check)) copyFaults.push(`${item.id} check: does not open with "Check"`);
});
check('every summary and check follows the house copy rules: British spelling, spaced en dashes, no em dash, no contraction, no Latin abbreviation, no rationale, one sentence of at most 25 words',
	copyFaults.length === 0, copyFaults.join('\n  '));

// The copy checks above must still catch what they exist to catch.
const probeFaults = [];
if (!houseStyleIssues('A long wait — the page stalls.').some(issue => issue.kind === 'dash')) probeFaults.push('em dash');
if (!houseStyleIssues('The button does not change color.').some(issue => issue.kind === 'spelling')) probeFaults.push('house spelling');
if (!AMERICAN.test('Captions are synchronized.')) probeFaults.push('extra American spelling');
if (AMERICAN.test('The colour and the colours are fine.')) probeFaults.push('British colour flagged');
if (!/\S–|–\S/.test('a pause–then')) probeFaults.push('unspaced en dash');
check('the copy checks still recognise the faults they look for', probeFaults.length === 0, probeFaults.join(', '));

// ---- Helpers --------------------------------------------------------------------

const first = ENTRIES[0];
check('byId returns the entry an id names', byId(first.id) === first);
check('byId returns null for an id the list does not hold',
	byId('1.4.3-invented') === null && byId('') === null && byId(undefined) === null && byId(null) === null);
check('byId finds every entry by its own id', ENTRIES.every(item => byId(item.id) === item));

const contrast = ENTRIES.filter(item => item.criterion === '1.4.3');
const contrastFound = forCriteria(['1.4.3']);
check('forCriteria returns every entry for a criterion, in list order',
	contrast.length > 0 && JSON.stringify(contrastFound.map(item => item.id)) === JSON.stringify(contrast.map(item => item.id)));
check('forCriteria accepts one criterion as a string', JSON.stringify(forCriteria('1.4.3').map(item => item.id)) === JSON.stringify(contrast.map(item => item.id)));

const target = ENTRIES.filter(item => item.criterion === '2.5.8');
const ordered = forCriteria(['2.5.8', '1.4.3', '2.5.8']);
check('forCriteria follows the order of the criteria given and ignores repeats',
	JSON.stringify(ordered.map(item => item.id)) === JSON.stringify(target.concat(contrast).map(item => item.id)));
check('forCriteria returns nothing for unknown criteria, NO_EXCEPTIONS criteria or an empty list',
	forCriteria(['9.9.9']).length === 0 && forCriteria([NO_EXCEPTIONS[0]]).length === 0
	&& forCriteria([]).length === 0 && forCriteria(undefined).length === 0);

const returned = forCriteria(['1.4.3']);
returned.pop();
check('the list forCriteria returns is the caller\'s own copy', forCriteria(['1.4.3']).length === contrast.length && ENTRIES.includes(contrast[0]));

let frozenWrite = false;
try {
	first.summary = 'Changed.';
} catch (error) {
	frozenWrite = true;
}
check('an entry cannot be changed by a caller', frozenWrite && first.summary !== 'Changed.');

// The coach grounds one check at a time: the entries for a question's mapped
// criteria are exactly the entries whose criterion that question maps.
const leaks = [];
Object.keys(bank.questionCriteriaMap).forEach(questionId => {
	const criteria = bank.questionCriteriaMap[questionId];
	const entries = forCriteria(criteria);
	if (entries.some(item => !criteria.includes(item.criterion))) leaks.push(questionId);
	const expected = ENTRIES.filter(item => criteria.includes(item.criterion)).length;
	if (entries.length !== expected) leaks.push(`${questionId} (count)`);
});
check('for every question, forCriteria over its mapped criteria returns exactly their entries', leaks.length === 0, leaks.join(', '));

if (failures) {
	console.error(`\n${failures} WCAG exceptions smoke check(s) failed.`);
	process.exit(1);
}
console.log(`\nWCAG exceptions smoke checks passed: ${ENTRIES.length} entries across ${withEntries.size} criteria, ${NO_EXCEPTIONS.length} criteria recorded with none.`);
process.exit(0);
