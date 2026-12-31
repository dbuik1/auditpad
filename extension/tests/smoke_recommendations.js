/* Smoke test for the curated follow-up recommendations library.
   Run: node extension/tests/smoke_recommendations.js (from anywhere — path is
   resolved relative to this file, per the project's smoke-test convention). */
'use strict';

const path = require('path');
const { DESCRIPTIONS } = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const { RECOMMENDATIONS, GUIDANCE_KINDS, exampleFor, suggestFixFor } = require(path.join(__dirname, '..', 'shared', 'recommendations.js'));

const IMPERATIVE_VERBS = ['Ensure', 'Provide', 'Avoid', 'Remove', 'Add', 'Give', 'Use', 'Replace', 'Make', 'Correct'];
const IMPERATIVE_START = new RegExp(`^(${IMPERATIVE_VERBS.join('|')})\\b`);
const AMERICANISM = /\b(color|behavior|center|organize|analyze|labeled|gray)\b/i;

function fail(message) {
	console.error(`FAIL: ${message}`);
	process.exit(1);
}

// RECOMMENDATIONS must be a non-empty object.
if (!RECOMMENDATIONS || typeof RECOMMENDATIONS !== 'object' || Array.isArray(RECOMMENDATIONS)) {
	fail('RECOMMENDATIONS is not a plain object.');
}

const descriptionKeys = Object.keys(DESCRIPTIONS);
const recommendationKeys = Object.keys(RECOMMENDATIONS);

// Every DESCRIPTIONS key has a matching RECOMMENDATIONS entry.
descriptionKeys.forEach((key) => {
	if (!Object.prototype.hasOwnProperty.call(RECOMMENDATIONS, key)) {
		fail(`RECOMMENDATIONS is missing an entry for "${key}", which is present in DESCRIPTIONS.`);
	}
});

// RECOMMENDATIONS has no keys beyond DESCRIPTIONS.
recommendationKeys.forEach((key) => {
	if (!Object.prototype.hasOwnProperty.call(DESCRIPTIONS, key)) {
		fail(`RECOMMENDATIONS has an extra entry for "${key}", which is not present in DESCRIPTIONS.`);
	}
});

let exampleCount = 0;

recommendationKeys.forEach((key) => {
	const entry = RECOMMENDATIONS[key];

	if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
		fail(`Entry for "${key}" is not a plain object.`);
	}

	const { action, example } = entry;

	// action is a non-empty string.
	if (typeof action !== 'string' || action.trim().length === 0) {
		fail(`Action for "${key}" is not a non-empty string.`);
	}

	const trimmedAction = action.trim();

	// action starts with a capitalised imperative verb from the allowlist.
	if (!IMPERATIVE_START.test(trimmedAction)) {
		fail(`Action for "${key}" does not start with an allowed imperative verb: "${trimmedAction}"`);
	}

	// action ends with a full stop.
	if (!trimmedAction.endsWith('.')) {
		fail(`Action for "${key}" does not end with a full stop: "${trimmedAction}"`);
	}

	// No American spellings.
	const americanism = trimmedAction.match(AMERICANISM);
	if (americanism) {
		fail(`Action for "${key}" contains an American spelling ("${americanism[0]}"): "${trimmedAction}"`);
	}

	// No second-person address.
	if (/\byou /i.test(trimmedAction)) {
		fail(`Action for "${key}" addresses the reader directly ("you"): "${trimmedAction}"`);
	}

	// example, where present, is a non-empty markup-like string.
	if (example !== undefined) {
		if (typeof example !== 'string' || example.trim().length === 0) {
			fail(`Example for "${key}" is not a non-empty string.`);
		}

		if (!example.includes('<')) {
			fail(`Example for "${key}" does not look like markup (no "<"): "${example}"`);
		}

		if (/<script/i.test(example)) {
			fail(`Example for "${key}" contains a <script> tag: "${example}"`);
		}

		if (example.includes('`')) {
			fail(`Example for "${key}" contains a backtick: "${example}"`);
		}

		exampleCount += 1;
	}
});

const ariaExample = exampleFor('aria-command-name', '<div role="button" aria-label=""></div>');
if (!ariaExample || ariaExample.kind !== GUIDANCE_KINDS.ELEMENT_EXAMPLE
	|| !/aria-label="Describe the action"/.test(ariaExample.code)) {
	fail('An element-derived ARIA example is not explicitly typed as an example.');
}

if (exampleFor('aria-required-parent', '<div role="option">Item</div>') !== null) {
	fail('A generic ARIA relationship rule produced context-free replacement markup.');
}

if (suggestFixFor('aria-command-name', '<div role="button"></div>') !== '<div role="button" aria-label="Describe the action"></div>') {
	fail('The legacy suggested-fix helper no longer projects the typed example code.');
}

if (Object.values(GUIDANCE_KINDS).some(kind => /correction|corrected/.test(kind))) {
	fail('Unverified guidance is typed as a correction.');
}

console.log(`PASS: ${recommendationKeys.length} curated recommendations loaded and validated against ${descriptionKeys.length} description keys (${exampleCount} with example fixes).`);
process.exit(0);
