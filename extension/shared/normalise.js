/* Auditpad Scanner — normalisation layer.
   Every axe-core result is converted immediately into the Scanner's own
   finding shape; everything downstream (review queue, screenshots, export)
   hangs off this shape. Pure logic — no browser APIs — so Node smoke tests
   can drive it directly. Loadable in the browser (global `ScannerNormalise`)
   and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./wcag.js'), require('./finding.js'));
	} else {
		root.ScannerNormalise = factory(root.ScannerWcag, root.ScannerFinding);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerWcag, ScannerFinding) {
	'use strict';

	const TOOL_NAME = ScannerFinding.TOOL_NAME;
	const ENGINE_NAME = 'axe-core';
	const IDENTITY_VERSION = ScannerFinding.IDENTITY_VERSION;
	const OCCURRENCE_FINGERPRINT_VERSION = 1;
	const cloneEvidence = ScannerFinding.clone;
	const hash32 = ScannerFinding.hash32;

	// Fallback-only conversion for uncurated axe help text. The curated
	// description library is the primary source of report wording.
	const AMERICANISMS = [
		[/\bcolor(s?)\b/g, 'colour$1'],
		[/\bColor(s?)\b/g, 'Colour$1'],
		[/\bbehavior(s?)\b/g, 'behaviour$1'],
		[/\bBehavior(s?)\b/g, 'Behaviour$1'],
		[/\bcentered\b/g, 'centred'],
		[/\bCentered\b/g, 'Centred'],
		[/\bcentering\b/g, 'centring'],
		[/\bCentering\b/g, 'Centring'],
		[/\bcenter(s?)\b/g, 'centre$1'],
		[/\bCenter(s?)\b/g, 'Centre$1'],
		[/\borganiz(e[sd]?|ing|ation(s?))\b/g, 'organis$1'],
		[/\bOrganiz(e[sd]?|ing|ation(s?))\b/g, 'Organis$1'],
		[/\bemphasiz(e[sd]?|ing)\b/g, 'emphasis$1'],
		[/\banalyz(e[sd]?|ing)\b/g, 'analys$1'],
		[/\bfulfill(s?)\b/g, 'fulfil$1'],
		[/\blabeled\b/g, 'labelled'],
		[/\blabeling\b/g, 'labelling'],
		[/\bgray\b/g, 'grey'],
		[/\bGray\b/g, 'Grey'],
	];

	function toBritishEnglish(text) {
		let out = String(text || '');
		AMERICANISMS.forEach(([pattern, replacement]) => {
			out = out.replace(pattern, replacement);
		});
		return out;
	}

	function ensureFullStop(text) {
		const trimmed = String(text || '').trim();
		if (!trimmed) return '';
		return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
	}

	// Description for a rule: curated library first, axe's own help text
	// (converted where trivial) as the fallback.
	function descriptionForRule(ruleId, axeHelp, descriptions) {
		const lookup = descriptions || {};
		const curated = typeof lookup === 'function' ? lookup(ruleId) : lookup[ruleId];
		if (curated) return { text: ensureFullStop(curated), curated: true };
		return { text: ensureFullStop(toBritishEnglish(axeHelp)), curated: false };
	}

	// Follow-up recommendation for a rule: curated imperative action plus an
	// optional example fix. Uncurated rules leave the recommendation blank
	// for the auditor to write — never auto-generated.
	function recommendationForRule(ruleId, recommendations) {
		const lookup = recommendations || {};
		const entry = typeof lookup === 'function' ? lookup(ruleId) : lookup[ruleId];
		if (!entry) return { action: '', example: null, actionKind: null, exampleKind: null };
		const example = entry.example ? String(entry.example) : null;
		return {
			action: String(entry.action || ''),
			example,
			actionKind: 'curated-recommendation',
			exampleKind: example ? 'general-example' : null,
		};
	}

	function canonicalValue(value) {
		if (Array.isArray(value)) return `[${value.map(canonicalValue).join(',')}]`;
		if (value && typeof value === 'object') {
			return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalValue(value[key])}`).join(',')}}`;
		}
		return JSON.stringify(value == null ? null : value);
	}

	// The fingerprint is deliberately narrower than occurrence identity.
	// It is a conservative rescan-matching aid over detector target evidence;
	// it never replaces the immutable occurrence id. Page, state, rule and
	// status remain finding-level matching dimensions.
	function occurrenceFingerprint(targetPath, frame, html) {
		const material = canonicalValue({
			version: OCCURRENCE_FINGERPRINT_VERSION,
			targetPath,
			frame,
			html,
		});
		return `ofp${OCCURRENCE_FINGERPRINT_VERSION}-${hash32(material, 2166136261)}${hash32(material, 3339675911)}`;
	}

	/* A step of an axe target path that is ITSELF an array is a shadow-DOM
	   path: each entry pierces one more shadow root ([['#host', '.inner']]).
	   Joining those into a comma-separated string produced a selector list
	   that resolves to the wrong element or to nothing at all, so the raw
	   path is preserved on the occurrence and the flattened form uses a
	   separator no CSS selector can contain. */
	const SHADOW_STEP_SEPARATOR = ' >>> ';

	function flattenTargetStep(step) {
		if (Array.isArray(step)) {
			return step.map(inner => String(inner == null ? '' : inner)).join(SHADOW_STEP_SEPARATOR);
		}
		return String(step == null ? '' : step);
	}

	/* The role and accessible name the page read for a failing node, or null
	   where it read none. They describe the element for the panel's rows and
	   stay out of the fingerprint and the id, which decisions match on. */
	function announcedFrom(value) {
		if (!value || typeof value !== 'object') return null;
		const role = String(value.role == null ? '' : value.role).trim().toLowerCase();
		if (!role) return null;
		return { role, name: String(value.name == null ? '' : value.name).replace(/\s+/g, ' ').trim() };
	}

	function normaliseOccurrences(nodes, parentId) {
		return (nodes || []).map((node, index) => {
			const rawTarget = Array.isArray(node.target) ? node.target : [node.target];
			const shadow = rawTarget.some(step => Array.isArray(step));
			const targetPath = rawTarget.map(flattenTargetStep);
			const html = String(node.html || '');
			const remediation = String(node.failureSummary || '');
			const frame = targetPath.length > 1 ? String(targetPath[0] || '') : null;
			const announced = announcedFrom(node.announced);
			const occurrence = {
				id: ScannerFinding.occurrenceIdFor(parentId, null, index),
				identityVersion: IDENTITY_VERSION,
				fingerprintVersion: OCCURRENCE_FINGERPRINT_VERSION,
				fingerprint: occurrenceFingerprint(targetPath, frame, html),
				target: targetPath.join(' '),
				targetPath,
				html,
				summary: remediation || String(node.message || ''),
				check: {
					any: cloneEvidence(Array.isArray(node.any) ? node.any : []),
					all: cloneEvidence(Array.isArray(node.all) ? node.all : []),
					none: cloneEvidence(Array.isArray(node.none) ? node.none : []),
				},
				remediation,
				remediationKind: 'detector-guidance',
				capture: null,
				detectorImpact: node.impact == null ? null : String(node.impact),
				// An axe target path with more than one step means the element
				// lives inside an iframe: each step is a selector within the
				// next frame document. Only the first step resolves in the top
				// document, so capture/highlight fall back to pointing at the
				// containing frame element.
				frame,
				// True when any step pierced a shadow root. The raw path is
				// kept beside it so nothing is lost; document.querySelector
				// cannot reach the element, so pixel measurement skips these
				// exactly as it skips frame occurrences.
				shadow,
				targetRaw: shadow ? cloneEvidence(rawTarget) : null,
			};
			if (announced) occurrence.announced = announced;
			return occurrence;
		});
	}

	let idCounter = 0;
	function findingId(ruleId, status) {
		idCounter += 1;
		return `sf-${status === 'needsReview' ? 'nr' : 'v'}-${ruleId}-${Date.now().toString(36)}${idCounter.toString(36)}`;
	}

	function normaliseAxeRule(rule, status, context) {
		const wcagCriteria = ScannerWcag.wcagCriteriaFromTags(rule.tags);
		const advisory = wcagCriteria.length === 0;
		const description = descriptionForRule(rule.id, rule.help, context.descriptions);
		const recommendation = recommendationForRule(rule.id, context.recommendations);
		// How to verify this by hand, and which Workbench checklist questions
		// the manual check belongs to (drives the exported check pointers).
		const guidanceLookup = context.reviewGuidance || {};
		const guidance = (typeof guidanceLookup === 'function' ? guidanceLookup(rule.id) : guidanceLookup[rule.id]) || {};
		const id = findingId(rule.id, status);
		const occurrences = normaliseOccurrences(rule.nodes, id);
		return ScannerFinding.completeFinding({
			id,
			ruleId: rule.id,
			status,
			advisory,
			severity: rule.impact || null,
			description: description.text,
			descriptionCurated: description.curated,
			recommendation: recommendation.action,
			recommendationKind: recommendation.actionKind,
			fixExample: recommendation.example,
			fixExampleKind: recommendation.exampleKind,
			checkGuidance: String(guidance.check || ''),
			workbenchQuestions: Array.isArray(guidance.questions) ? guidance.questions.slice() : [],
			axeHelp: String(rule.help || ''),
			helpUrl: String(rule.helpUrl || ''),
			wcagCriteria,
			pageUrl: String(context.pageUrl || ''),
			pageTitle: String(context.pageTitle || ''),
			screenshot: null,
			screenshotIncludesTags: null,
			capturedAt: context.capturedAt || new Date().toISOString(),
			browser: context.browser || null,
			engine: { name: ENGINE_NAME, version: String(context.engineVersion || (context.axeResults && context.axeResults.testEngine && context.axeResults.testEngine.version) || '') },
			resolution: null,
		}, occurrences);
	}

	/* Convert a raw axe.run() result object into Scanner findings.
	   Violations become status 'violation'; "incomplete" results become
	   status 'needsReview' and feed the review queue. Passes and
	   inapplicable results are not findings.

	   context.reviewRuleIds (optional array) names rules whose VIOLATIONS
	   are demoted to needs-review: the curated rules listed in
	   shared/axe-rules.js can false-positive, so
	   their results are tool-found-human-judged, never confirmed findings. */
	function normaliseAxeResults(axeResults, context) {
		const ctx = Object.assign({}, context, { axeResults });
		if (!ctx.engineVersion && axeResults && axeResults.testEngine) ctx.engineVersion = axeResults.testEngine.version;
		if (!ctx.pageUrl && axeResults && axeResults.url) ctx.pageUrl = axeResults.url;
		const reviewOnly = new Set(Array.isArray(ctx.reviewRuleIds) ? ctx.reviewRuleIds : []);
		const violations = (axeResults && axeResults.violations || []);
		const findings = violations.filter(rule => !reviewOnly.has(rule.id)).map(rule => normaliseAxeRule(rule, 'violation', ctx));
		const reviewRules = mergeRulesById((axeResults && axeResults.incomplete || [])
			.concat(violations.filter(rule => reviewOnly.has(rule.id))));
		const needsReview = reviewRules.map(rule => normaliseAxeRule(rule, 'needsReview', ctx));
		return { findings, needsReview };
	}

	/* One rule gives one needs-review item per page. A curated rule can return
	   both incomplete results and demoted violations; two items with the same
	   description could not be told apart, and the auditor's decision on
	   one would not carry to the other on a rescan. The nodes are joined in
	   order and a node already listed (same target path and markup) is kept
	   once. */
	function mergeRulesById(rules) {
		const byId = new Map();
		const merged = [];
		(rules || []).forEach(rule => {
			if (!rule) return;
			const id = String(rule.id || '');
			if (!byId.has(id)) {
				const copy = Object.assign({}, rule, { nodes: [] });
				byId.set(id, { rule: copy, seen: new Set() });
				merged.push(copy);
			}
			const entry = byId.get(id);
			(rule.nodes || []).forEach(node => {
				const key = JSON.stringify([node && node.target, String(node && node.html || '')]);
				if (entry.seen.has(key)) return;
				entry.seen.add(key);
				entry.rule.nodes.push(node);
			});
		});
		return merged;
	}

	// Findings anchored on <html>, <head> or head-only elements have nothing
	// visible to highlight: the page itself is the subject (language of page,
	// page title, viewport meta). The UI offers the code as evidence instead.
	const PAGE_LEVEL_SELECTOR_RE = /^(html|head|title|base)$|^meta(\[|$|\s)|^head\s*>/i;

	function isPageLevelSelector(target) {
		return PAGE_LEVEL_SELECTOR_RE.test(String(target || '').trim());
	}

	// Group findings by WCAG criterion for the criterion-led results view.
	// A multi-criterion finding appears under each of its criteria; advisory
	// findings group under a dedicated advisory bucket at the end.
	function groupFindingsByCriterion(findings) {
		const groups = new Map();
		(findings || []).forEach(finding => {
			if (finding.advisory || !finding.wcagCriteria.length) {
				const key = 'advisory';
				if (!groups.has(key)) groups.set(key, { key, wcag: null, wcagText: 'Best practice (no WCAG criterion)', advisory: true, findings: [] });
				groups.get(key).findings.push(finding);
				return;
			}
			finding.wcagCriteria.forEach(criterion => {
				const key = criterion.wcag;
				if (!groups.has(key)) groups.set(key, { key, wcag: criterion.wcag, wcagText: criterion.wcagText, advisory: false, findings: [] });
				groups.get(key).findings.push(finding);
			});
		});
		const ordered = Array.from(groups.values()).sort((a, b) => {
			if (a.advisory !== b.advisory) return a.advisory ? 1 : -1;
			const aa = (a.wcag || '9.9.9').split('.').map(Number);
			const bb = (b.wcag || '9.9.9').split('.').map(Number);
			for (let i = 0; i < 3; i++) {
				if (aa[i] !== bb[i]) return aa[i] - bb[i];
			}
			return 0;
		});
		return ordered;
	}

	return {
		TOOL_NAME,
		ENGINE_NAME,
		IDENTITY_VERSION,
		OCCURRENCE_FINGERPRINT_VERSION,
		toBritishEnglish,
		descriptionForRule,
		recommendationForRule,
		occurrenceFingerprint,
		normaliseAxeResults,
		groupFindingsByCriterion,
		isPageLevelSelector,
	};
}));
