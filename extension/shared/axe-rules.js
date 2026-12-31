/* Auditpad Scanner — curated axe-core rule inclusion list.

   axe-core keeps its experimental rules and some WCAG 2.2 rules out of a
   default run. This module is the Scanner's documented inclusion list (the
   Accessibility Insights curated-rule discipline):
   every rule enabled beyond the defaults, and every default rule whose
   violations need a person's judgement, is named here with a reason, and
   every deliberate exclusion is recorded here.

   The extra rules are experimental: they can false-positive, so their
   VIOLATIONS are demoted to needs-review at normalisation (see
   shared/normalise.js `reviewRuleIds`) and land in the Manual checks
   suggested queue — tool-found, human-judged — rather than arriving as
   confirmed findings. The rules in REVIEWED_DEFAULT_RULES run by default
   and are demoted the same way.

   Deliberately NOT enabled:
   - `target-size` (2.5.8 AA): the Scanner's own scanner-target-size
     pseudo-rule already runs the 2.5.8 geometry on every scan with the
     undetectable exceptions stated. One check, one queue entry.
   - `focus-order-semantics`: best-practice tag only, no WCAG mapping; the
     tab-stop recorder covers focus order with real evidence.
   - `hidden-content`: a review-item sweep of everything hidden on a page —
     noise without yield beside the structure review.
   - AAA rules (`color-contrast-enhanced`, `identical-links-same-purpose`,
     `meta-refresh-no-exceptions`) and deprecated/obsolete rules: this is
     a WCAG 2.2 AA tool.

   Pure data, no browser APIs. Loadable in the browser (global
   `ScannerAxeRules`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerAxeRules = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// Rules enabled beyond axe's defaults. Key: axe rule id. Each entry
	// names the WCAG criterion that justifies inclusion and the reason the
	// rule is worth the review-queue space.
	const EXTRA_RULES = {
		'p-as-heading': {
			wcag: '1.3.1',
			reason: 'Styled paragraphs acting as headings are invisible to screen reader heading navigation; complements the structure review.',
		},
		'td-has-header': {
			wcag: '1.3.1',
			reason: 'Data cells without headers in large tables lose their meaning for screen reader table navigation.',
		},
		'table-fake-caption': {
			wcag: '1.3.1',
			reason: 'A styled cell posing as a caption is not announced as the table name.',
		},
		'css-orientation-lock': {
			wcag: '1.3.4',
			reason: 'CSS-locked orientation blocks users with mounted devices; backs the mobile orientation checks with automated evidence.',
		},
	};

	// Rules axe runs by default whose violations are still demoted. Same
	// shape as EXTRA_RULES; the reason says why a person has to judge them.
	const REVIEWED_DEFAULT_RULES = {
		'label-content-name-mismatch': {
			wcag: '2.5.3',
			reason: 'A visible label missing from the accessible name breaks spoken commands (the Dragon pass), but the rule compares whole words, so it also reports a name that joins or splits the label\'s words (Email for E-mail, or Thai text), and it cannot tell which text is the label. The at-preview speakable-names list is the manual companion.',
		},
	};

	// The axe.run `rules` option enabling the extras. Everything else keeps
	// its default state — this never disables anything.
	function runRulesConfig() {
		const config = {};
		Object.keys(EXTRA_RULES).forEach(id => { config[id] = { enabled: true }; });
		return config;
	}

	// Rule ids whose violations are demoted to needs-review at
	// normalisation because the rule is experimental: exactly the extra rules.
	const REVIEW_ONLY_RULE_IDS = Object.keys(EXTRA_RULES);

	// Every rule id whose violations are demoted, for normalise.js
	// `reviewRuleIds`.
	const DEMOTED_RULE_IDS = REVIEW_ONLY_RULE_IDS.concat(Object.keys(REVIEWED_DEFAULT_RULES));

	return { EXTRA_RULES, REVIEWED_DEFAULT_RULES, runRulesConfig, REVIEW_ONLY_RULE_IDS, DEMOTED_RULE_IDS };
}));
