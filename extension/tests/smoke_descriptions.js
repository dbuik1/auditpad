/* Smoke test for the curated description library.
   Run: node extension/tests/smoke_descriptions.js (from anywhere — path is
   resolved relative to this file, per the project's smoke-test convention). */
'use strict';

const path = require('path');
const ScannerDescriptions = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const { DESCRIPTIONS } = ScannerDescriptions;

const KEBAB_CASE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const MARKDOWN_HTML_CHARS = /[<>*`]/;
const AMERICANISM = /\b(color|behavior|center|organize|analyze|labeled|gray)\b/i;

function fail(message) {
	console.error(`FAIL: ${message}`);
	process.exit(1);
}

// DESCRIPTIONS must be a non-empty object with at least 60 entries.
if (!DESCRIPTIONS || typeof DESCRIPTIONS !== 'object' || Array.isArray(DESCRIPTIONS)) {
	fail('DESCRIPTIONS is not a plain object.');
}

const keys = Object.keys(DESCRIPTIONS);

if (keys.length < 60) {
	fail(`DESCRIPTIONS has only ${keys.length} entries; expected at least 60.`);
}

keys.forEach((key) => {
	// Every key is a lowercase kebab-case string.
	if (typeof key !== 'string' || !KEBAB_CASE.test(key)) {
		fail(`Key "${key}" is not a lowercase kebab-case string.`);
	}

	const value = DESCRIPTIONS[key];

	// Every value is a non-empty string.
	if (typeof value !== 'string' || value.trim().length === 0) {
		fail(`Value for "${key}" is not a non-empty string.`);
	}

	// Ends in a full stop.
	if (!value.trim().endsWith('.')) {
		fail(`Value for "${key}" does not end with a full stop: "${value}"`);
	}

	// No markdown/HTML characters.
	if (MARKDOWN_HTML_CHARS.test(value)) {
		fail(`Value for "${key}" contains a markdown/HTML character: "${value}"`);
	}

	// Does not start with "Fix" (no remediation-style phrasing).
	if (/^fix\b/i.test(value.trim())) {
		fail(`Value for "${key}" starts with "Fix": "${value}"`);
	}

	// No American spellings in the description text (keys are not checked).
	const americanism = value.match(AMERICANISM);
	if (americanism) {
		fail(`Value for "${key}" contains an American spelling ("${americanism[0]}"): "${value}"`);
	}

	// One short sentence: the observed problem and who it affects. Anything
	// longer is restating the requirement or the checking action, which
	// belong once in the review guidance.
	const trimmed = value.trim();
	if (/[.!?]\s/.test(trimmed)) {
		fail(`Value for "${key}" runs to more than one sentence: "${trimmed}"`);
	}

	const wordCount = trimmed.split(/\s+/).length;
	if (wordCount > 24) {
		fail(`Value for "${key}" is ${wordCount} words; the copy standard caps a sentence at 24: "${trimmed}"`);
	}

	// The success criterion and the checking action live in
	// review-guidance.js. A role's own required attributes are part of the
	// observed problem, so "requires" is not itself a tell.
	if (/\bWCAG\b|\bmust\b/i.test(trimmed)) {
		fail(`Value for "${key}" restates the requirement rather than the observed problem: "${trimmed}"`);
	}
	if (/^(?:Check|Confirm|Inspect|Measure|Tab|Use|Look|Navigate|Open|Try)\b/.test(trimmed)) {
		fail(`Value for "${key}" reads as a checking action rather than a description: "${trimmed}"`);
	}
});

// firstClause() backs the panel's compact display: every curated
// sentence must lose its consequence clause (no entry may render
// unchanged, or the library has drifted from the one-shape contract),
// and the clause split must never leave a dangling comma.
keys.forEach(key => {
	const value = ScannerDescriptions.DESCRIPTIONS[key];
	const short = ScannerDescriptions.firstClause(value);
	if (short === value) {
		fail(`firstClause left "${key}" unchanged - it has no consequence-clause joiner: "${value}"`);
	}
	if (!short.endsWith('.') || /[,;:]\.$/.test(short)) {
		fail(`firstClause produced a malformed short form for "${key}": "${short}"`);
	}
});
if (ScannerDescriptions.firstClause(DESCRIPTIONS['td-has-header']) !== 'Data cells in a large table have no header cells.') {
	fail('firstClause does not produce the agreed short form for td-has-header');
}
if (ScannerDescriptions.firstClause('An edited description with no joiner.') !== 'An edited description with no joiner.') {
	fail('firstClause must return text without a joiner unchanged');
}

// The screenshot annotation card is a display surface, so it reads
// compact like the panel; only stored findings and exports keep the
// full sentence. Both worker capture builders must route the card's
// description through firstClause — a raw finding.description here
// puts the consequence clause back onto the evidence image.
const workerSource = require('fs').readFileSync(
	require('path').join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');
const compactCaptureCalls = (workerSource.match(/description: ScannerDescriptions\.firstClause\(finding\.description\)/g) || []).length;
if (compactCaptureCalls !== 2) {
	fail(`expected both capture payload builders (capturePayloadFor and helperCaptureViewport) to compact the card description via firstClause; found ${compactCaptureCalls} call(s)`);
}
if (/description: finding\.description[,}]/.test(workerSource)) {
	fail('a worker capture payload still sends the full finding.description to the annotation card');
}

console.log(`PASS: ${keys.length} curated descriptions loaded and validated (British English, report-ready, no markdown/HTML), with compact first clauses.`);
process.exit(0);
