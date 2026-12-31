/* Smoke test — curated axe rule inclusion list (shared/axe-rules.js).
   Validates the list's shape and honesty rules, then drives the REAL
   vendored axe-core engine in jsdom to prove the claims the module makes:
   every extra rule exists in the engine, none of them runs on a default
   axe.run, and every one runs once runRulesConfig() is applied. Also pins
   that axe's target-size rule stays off. The Scanner's own rule covers
   2.5.8. Requires jsdom at the repo root
   (npm install --no-save jsdom). */
'use strict';

const path = require('path');
const fs = require('fs');
const { JSDOM } = require('jsdom');

const ScannerAxeRules = require(path.join(__dirname, '..', 'shared', 'axe-rules.js'));
const { DESCRIPTIONS } = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const { RECOMMENDATIONS } = require(path.join(__dirname, '..', 'shared', 'recommendations.js'));
const { REVIEW_GUIDANCE } = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const { EXTRA_RULES, REVIEWED_DEFAULT_RULES, runRulesConfig, REVIEW_ONLY_RULE_IDS, DEMOTED_RULE_IDS } = ScannerAxeRules;
const extraIds = Object.keys(EXTRA_RULES);
const reviewedIds = Object.keys(REVIEWED_DEFAULT_RULES);

// ---- List shape ----

check('the inclusion list is non-empty', extraIds.length > 0);
check('every entry documents its WCAG criterion and a reason',
	extraIds.every(id => /^\d\.\d{1,2}\.\d{1,2}$/.test(EXTRA_RULES[id].wcag) && EXTRA_RULES[id].reason.trim().length > 0));
check('runRulesConfig enables exactly the listed rules and disables nothing',
	JSON.stringify(runRulesConfig()) === JSON.stringify(extraIds.reduce((acc, id) => { acc[id] = { enabled: true }; return acc; }, {})));
check('review-only ids are exactly the extra rules', JSON.stringify(REVIEW_ONLY_RULE_IDS) === JSON.stringify(extraIds));

// A default rule that needs a person's judgement is held to the same shape
// and the same wording, and label in name is never a confirmed finding.
check('every reviewed default rule documents its WCAG criterion and a reason',
	reviewedIds.every(id => /^\d\.\d{1,2}\.\d{1,2}$/.test(REVIEWED_DEFAULT_RULES[id].wcag) && REVIEWED_DEFAULT_RULES[id].reason.trim().length > 0));
check('a rule is either extra or reviewed by default, never both', reviewedIds.every(id => !extraIds.includes(id)));
check('every listed rule is demoted, label in name included',
	extraIds.concat(reviewedIds).every(id => DEMOTED_RULE_IDS.includes(id)) && DEMOTED_RULE_IDS.includes('label-content-name-mismatch'));
check('every reviewed default rule has a curated description, recommendation and mapped review guidance',
	reviewedIds.every(id => DESCRIPTIONS[id] && RECOMMENDATIONS[id] && RECOMMENDATIONS[id].action
		&& REVIEW_GUIDANCE[id] && REVIEW_GUIDANCE[id].check && REVIEW_GUIDANCE[id].questions.length > 0));

// Settled decision: one check, one queue entry — the Scanner's own 2.5.8
// pseudo-rule owns target size, so axe's rule must never join the list.
check('axe\'s target-size rule stays off (scanner-target-size owns 2.5.8)', !extraIds.includes('target-size'));

// ---- Curated coverage: a confirmed extra-rule finding needs report-ready
// wording, a follow-up action and hand-check guidance, like any other rule.

check('every extra rule has a curated description', extraIds.every(id => typeof DESCRIPTIONS[id] === 'string' && DESCRIPTIONS[id].length > 0));
check('every extra rule has a curated recommendation', extraIds.every(id => RECOMMENDATIONS[id] && RECOMMENDATIONS[id].action));
check('every extra rule has review guidance with at least one mapped question',
	extraIds.every(id => REVIEW_GUIDANCE[id] && REVIEW_GUIDANCE[id].check && REVIEW_GUIDANCE[id].questions.length > 0));

// ---- Empirical: drive the vendored engine ----

const axeSource = fs.readFileSync(path.join(__dirname, '..', 'vendor', 'axe.min.js'), 'utf8');

function ranRuleIds(results) {
	const ran = new Set();
	['violations', 'incomplete', 'passes', 'inapplicable'].forEach(group => {
		(results[group] || []).forEach(entry => ran.add(entry.id));
	});
	return ran;
}

function freshAxeWindow() {
	const dom = new JSDOM('<!doctype html><html lang="en"><head><title>Fixture</title></head><body><main><h1>Fixture</h1><p>Content</p></main></body></html>', {
		runScripts: 'outside-only',
		url: 'https://fixture.test/',
	});
	dom.window.eval(axeSource);
	return dom.window;
}

(async () => {
	const win1 = freshAxeWindow();
	check('every extra rule exists in the vendored engine',
		extraIds.every(id => win1.axe._audit.rules.some(rule => rule.id === id)));

	const defaults = await win1.axe.run(win1.document, { resultTypes: ['violations', 'incomplete'], reporter: 'v1' });
	const defaultRan = ranRuleIds(defaults);
	check('no extra rule runs on a default axe.run', extraIds.every(id => !defaultRan.has(id)));
	check('every reviewed default rule runs on a default axe.run', reviewedIds.every(id => defaultRan.has(id)));

	// A fresh window: axe.run caches configuration per page in ways that
	// could mask the difference if the same document were reused.
	const win2 = freshAxeWindow();
	const configured = await win2.axe.run(win2.document, { resultTypes: ['violations', 'incomplete'], reporter: 'v1', rules: runRulesConfig() });
	const configuredRan = ranRuleIds(configured);
	check('every extra rule runs once runRulesConfig() is applied', extraIds.every(id => configuredRan.has(id)));

	if (failures) {
		console.error(`${failures} axe-rules smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All axe-rules smoke checks passed.');
	process.exit(0);
})().catch(err => {
	console.error(`FAIL: ${err && err.message || err}`);
	process.exit(1);
});
