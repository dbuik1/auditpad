/* Auditpad Scanner – advisory content-style detection for the report's
   readability checks: italic body text, continuous capitals, underlined
   non-link text, small body text, and in-text links without underlines.
   These are NOT WCAG failures: every rule here carries no WCAG tags, so
   shared/normalise.js marks it advisory, and export.js guarantees an
   advisory result can never become a finding – it can only ever reach the
   Workbench as a manual-check pointer to the mapped checklist question.
   Detection reads computed styles, so it cannot see text drawn inside
   images – the auditor still checks the page by eye, and the copy says so.
   This module runs in the scan bundle (the contrast-sampler precedent):
   shared/check-detect.js has a deliberate no-layout contract, which is why
   the layout-reading detection lives in this separate sibling module. The
   DOM-walking functions take (doc, win) arguments so jsdom can exercise
   them – the shared/state-scan.js precedent. Loadable in the browser
   (global `ScannerContentStyle`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./dom-identity.js'));
	} else {
		root.ScannerContentStyle = factory(root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerDomIdentity) {
	'use strict';

	const isScannerOwn = ScannerDomIdentity.isScannerOwn;
	const selectorFor = ScannerDomIdentity.cssPathFor;

	// The five advisory rules, in the order manualCheckRulesFor builds them.
	const RULE_IDS = [
		'scanner-italic-text',
		'scanner-continuous-capitals',
		'scanner-underlined-text',
		'scanner-small-text',
		'scanner-links-not-underlined',
	];

	// Italic running text, not one emphasised word – an <em> around a single
	// word is normal emphasis and never flags.
	const ITALIC_MIN_OWN_WORDS = 5;

	// A CSS uppercase transform on two or more words reads as a block of
	// capitals; a one-word transformed label is not a readability block.
	const CAPS_TRANSFORM_MIN_OWN_WORDS = 2;

	// Consecutive literal all-caps words (each at least 2 letters) needed to
	// count as a caps run – single acronyms such as NASA never flag, and
	// neither does a two-word pair such as "BBC NEWS".
	const CAPS_RUN_MIN_WORDS = 3;

	// The checklist bar is 12pt (16 px); 15.5 guards sub-pixel rounding so a
	// genuinely 16 px paragraph reported as 15.9987 px does not flag.
	const SMALL_TEXT_MAX_PX = 15.5;

	// Small text only matters as body text – a tiny one-word badge is a
	// judgement for the auditor's eye, not a programmatic flag.
	const SMALL_TEXT_MIN_OWN_WORDS = 4;

	// Evidence and walk caps: the check-detect NODE_CAP idiom (20 nodes per
	// rule, the loss stated in the help text) and the reflow-scan walk cap.
	const NODE_CAP = 20;
	const WALK_CAP = 5000;

	// Ancestor-chain walks (hidden checks, link and text-context checks) stop
	// at this depth so a pathological DOM cannot make the walk quadratic.
	const ANCESTOR_CAP = 25;

	// Tags whose text is never rendered content.
	const SKIP_TAGS = ['script', 'style', 'noscript', 'template'];

	// An ancestor of one of these tags marks running body text. A nav
	// ancestor wins over all of them: navigation menus (including their list
	// items) are page chrome, not body text – the deliberate navigation
	// exemption the links-not-underlined guidance states.
	const TEXT_CONTEXT_TAGS = ['p', 'li', 'td', 'th', 'dd', 'dt', 'figcaption'];

	// The element's DIRECT child text nodes, joined and whitespace-collapsed.
	// A <p> with an <em> child counts only the words around the <em>; the
	// <em>'s own words belong to the <em> – so one emphasised word inside a
	// long paragraph never makes the paragraph itself look italic.
	function ownText(el) {
		if (!el || !el.childNodes) return '';
		const parts = [];
		for (let i = 0; i < el.childNodes.length; i++) {
			const node = el.childNodes[i];
			if (node.nodeType === 3) parts.push(String(node.nodeValue || ''));
		}
		return parts.join(' ').replace(/\s+/g, ' ').trim();
	}

	function wordCountOf(text) {
		const trimmed = String(text || '').trim();
		return trimmed ? trimmed.split(/\s+/).length : 0;
	}

	/* The all-caps runs of a text: arrays of consecutive words where every
	   word has at least 2 letters and no lower-case letters (digits are
	   allowed – "WCAG22" counts), and the run is at least CAPS_RUN_MIN_WORDS
	   long. Punctuation around a word is ignored, so "READ THIS NOW." is a
	   run of three; a single acronym or a two-word pair never qualifies. */
	function capsRunsIn(text) {
		const words = String(text || '').split(/\s+/).filter(Boolean);
		const runs = [];
		let run = [];
		const flush = () => {
			if (run.length >= CAPS_RUN_MIN_WORDS) runs.push(run);
			run = [];
		};
		words.forEach(word => {
			// Strip punctuation from the word's edges before judging it –
			// interior characters (apostrophes, hyphens, digits) stay.
			const core = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
			const letterCount = (core.match(/[A-Za-z]/g) || []).length;
			if (letterCount >= 2 && !/[a-z]/.test(core)) {
				run.push(core);
			} else {
				flush();
			}
		});
		flush();
		return runs;
	}

	/* Pure classification of one element's readability signals. `info` is
	   plain data – { tagName, isLink, insideLink, inTextContext, ownText,
	   ownWordCount, fontStyle, textTransform, textDecorationLine,
	   fontSizePx } – so jsdom and the smoke tests can drive every branch
	   directly. Returns the rule ids the element trips. An unknown computed
	   value ('' or undefined) is NEVER evidence: jsdom returns '' for
	   styles it does not compute, and flagging on absence would be a guess. */
	function classifyElement(info) {
		const data = info || {};
		const tripped = [];
		const words = Number(data.ownWordCount) || 0;
		const fontStyle = typeof data.fontStyle === 'string' ? data.fontStyle : '';
		const textTransform = typeof data.textTransform === 'string' ? data.textTransform : '';
		const decoration = typeof data.textDecorationLine === 'string' ? data.textDecorationLine : '';
		const fontSizePx = Number(data.fontSizePx);
		const underlined = /\bunderline\b/.test(decoration);

		if ((fontStyle.indexOf('italic') === 0 || fontStyle.indexOf('oblique') === 0)
			&& words >= ITALIC_MIN_OWN_WORDS) {
			tripped.push('scanner-italic-text');
		}

		// Literal caps runs are evidence in the text itself, so they flag
		// even when the computed transform is unknown.
		if ((textTransform === 'uppercase' && words >= CAPS_TRANSFORM_MIN_OWN_WORDS)
			|| capsRunsIn(data.ownText).length > 0) {
			tripped.push('scanner-continuous-capitals');
		}

		if (underlined && !data.isLink && !data.insideLink && words >= 1) {
			tripped.push('scanner-underlined-text');
		}

		// A zero font size reads as unknown or unrendered, never as evidence.
		if (Number.isFinite(fontSizePx) && fontSizePx > 0 && fontSizePx < SMALL_TEXT_MAX_PX
			&& words >= SMALL_TEXT_MIN_OWN_WORDS) {
			tripped.push('scanner-small-text');
		}

		// A plain link's computed text-decoration-line is 'underline' by UA
		// default; 'none' means the page's CSS removes the underline. An empty or
		// missing value is unknown – never evidence (jsdom returns '').
		if (data.isLink && data.inTextContext && words >= 1
			&& decoration !== '' && !underlined) {
			tripped.push('scanner-links-not-underlined');
		}

		return tripped;
	}

	// aria-hidden on the element or an ancestor removes it from what the
	// checks are about. offsetParent === null is a second hidden signal, but
	// only where the API exists AND the environment demonstrably lays out
	// (jsdom implements offsetParent yet has no layout, so every element
	// reports null there – trusting it would skip the whole page), and never
	// for fixed-position elements, whose offsetParent is legitimately null.
	function isHiddenForScan(el, win, layoutUsable) {
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < ANCESTOR_CAP) {
			if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return true;
			node = node.parentElement;
			depth += 1;
		}
		if (layoutUsable && typeof el.offsetParent !== 'undefined' && el.offsetParent === null) {
			let position = '';
			try {
				position = String(win.getComputedStyle(el).position || '');
			} catch (err) {
				position = '';
			}
			if (position !== 'fixed') return true;
		}
		return false;
	}

	function insideLinkOf(el) {
		let node = el.parentElement;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < ANCESTOR_CAP) {
			if (String(node.tagName || '').toLowerCase() === 'a') return true;
			node = node.parentElement;
			depth += 1;
		}
		return false;
	}

	// Running body text: an ancestor from TEXT_CONTEXT_TAGS, or a
	// non-whitespace text-node sibling. A nav ancestor wins over both –
	// navigation menus are page chrome, the deliberate exemption.
	function inTextContextOf(el) {
		let sawTextTag = false;
		let node = el.parentElement;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < ANCESTOR_CAP) {
			const tag = String(node.tagName || '').toLowerCase();
			if (tag === 'nav') return false;
			if (TEXT_CONTEXT_TAGS.indexOf(tag) !== -1) sawTextTag = true;
			node = node.parentElement;
			depth += 1;
		}
		if (sawTextTag) return true;
		const parent = el.parentNode;
		if (parent && parent.childNodes) {
			for (let i = 0; i < parent.childNodes.length; i++) {
				const sibling = parent.childNodes[i];
				if (sibling.nodeType === 3 && String(sibling.nodeValue || '').trim()) return true;
			}
		}
		return false;
	}

	function formatPx(px) {
		return String(Math.round(Number(px) * 10) / 10);
	}

	// The short honest per-element note stored with an instance. Only small
	// text and literal caps runs carry one; the other rules use their
	// standing per-node statement in manualCheckRulesFor.
	function detailFor(ruleId, info) {
		if (ruleId === 'scanner-small-text') {
			return `Set at ${formatPx(info.fontSizePx)} px.`;
		}
		if (ruleId === 'scanner-continuous-capitals') {
			const runs = capsRunsIn(info.ownText);
			if (runs.length) {
				let quoted = runs[0].join(' ');
				if (quoted.length > 60) quoted = `${quoted.slice(0, 57)}…`;
				return `Rendered in continuous capitals: "${quoted}".`;
			}
		}
		return '';
	}

	function emptyCollection() {
		return { rules: {}, smallestFontPx: null };
	}

	/* Walk the rendered page once and collect per-rule evidence instances.
	   Skips the Scanner's own nodes, hidden content and non-rendered tags;
	   reads each element's computed style once (guarded – an unreadable
	   style contributes nothing except literal caps runs, which are in the
	   text itself). Instances cap at NODE_CAP per rule with the true total
	   and a capped flag kept, plus the smallest flagged font size for the
	   small-text help copy. Never throws into the page – any failure
	   returns the empty collection. */
	function collectContentStyle(doc, win) {
		try {
			if (!doc || !win || typeof doc.querySelectorAll !== 'function'
				|| typeof win.getComputedStyle !== 'function') {
				return emptyCollection();
			}
			// One probe for a real layout engine – see isHiddenForScan.
			const layoutUsable = !!(doc.body && typeof doc.body.offsetWidth === 'number'
				&& doc.body.offsetWidth > 0);
			const rules = {};
			let smallestFontPx = null;
			const all = doc.querySelectorAll('body *');
			const limit = Math.min(all.length, WALK_CAP);
			for (let i = 0; i < limit; i++) {
				const el = all[i];
				const tagName = String(el.tagName || '').toLowerCase();
				if (SKIP_TAGS.indexOf(tagName) !== -1) continue;
				if (isScannerOwn(el)) continue;
				if (isHiddenForScan(el, win, layoutUsable)) continue;

				const text = ownText(el);
				let style = null;
				try {
					style = win.getComputedStyle(el);
				} catch (err) {
					style = null; // an unreadable style is not evidence
				}
				let decorationLine = style ? String(style.textDecorationLine || '') : '';
				if (!decorationLine && style) decorationLine = String(style.textDecoration || '');
				const info = {
					tagName,
					isLink: tagName === 'a' && !!(el.hasAttribute && el.hasAttribute('href')),
					insideLink: insideLinkOf(el),
					inTextContext: inTextContextOf(el),
					ownText: text,
					ownWordCount: wordCountOf(text),
					fontStyle: style ? String(style.fontStyle || '') : '',
					textTransform: style ? String(style.textTransform || '') : '',
					textDecorationLine: decorationLine,
					fontSizePx: style ? parseFloat(style.fontSize) : NaN,
				};

				const tripped = classifyElement(info);
				if (!tripped.length) continue;
				tripped.forEach(ruleId => {
					const bucket = rules[ruleId] || (rules[ruleId] = { instances: [], total: 0, capped: false });
					bucket.total += 1;
					if (bucket.instances.length >= NODE_CAP) {
						bucket.capped = true;
						return;
					}
					bucket.instances.push({
						target: selectorFor(el),
						html: String(el.outerHTML || '').slice(0, 200),
						detail: detailFor(ruleId, info),
					});
				});
				if (tripped.indexOf('scanner-small-text') !== -1
					&& (smallestFontPx === null || info.fontSizePx < smallestFontPx)) {
					smallestFontPx = info.fontSizePx;
				}
			}
			return { rules, smallestFontPx };
		} catch (err) {
			return emptyCollection();
		}
	}

	// Help copy per rule – this becomes the pointer description the
	// Workbench shows against the mapped checklist question.
	const RULE_HELP = {
		'scanner-italic-text': 'Italic body text was found – italics are harder to read for many users, including dyslexic readers',
		'scanner-continuous-capitals': 'Blocks of text in continuous capitals were found – capitals are slower to read and scan',
		'scanner-underlined-text': 'Underlined text that is not a link was found – users expect underlined text to be a link',
		'scanner-small-text': 'Body text smaller than 16 px was found – the checklist bar is 12pt (16 px)',
		'scanner-links-not-underlined': 'In-text links without an underline were found – links relying on colour alone are easy to miss',
	};

	// The standing per-node statement used when an instance has no detail.
	const RULE_NODE_SUMMARY = {
		'scanner-italic-text': 'Set in italic type.',
		'scanner-continuous-capitals': 'Rendered in continuous capitals.',
		'scanner-underlined-text': 'Underlined but not a link.',
		'scanner-small-text': 'Smaller than the 16 px bar.',
		'scanner-links-not-underlined': 'No underline in its resting state.',
	};

	/* Package the collection as axe-rule-shaped pseudo-rules (the
	   check-detect shape shared/normalise.js reads), one per rule with
	   instances. Every rule carries `tags: []` – THE advisory mechanism:
	   with no WCAG tags, normalise.js derives no criteria and marks the
	   result `advisory: true`, and export.js then guarantees it can never
	   export as a WCAG finding, only as a manual-check pointer to the
	   mapped checklist question. helpUrl is null; normalise.js reads
	   String(rule.helpUrl || ''), so a missing URL safely becomes ''. */
	function manualCheckRulesFor(collected) {
		const source = (collected && collected.rules) || {};
		const out = [];
		RULE_IDS.forEach(ruleId => {
			const bucket = source[ruleId];
			if (!bucket || !Array.isArray(bucket.instances) || !bucket.instances.length) return;
			let help = RULE_HELP[ruleId];
			if (ruleId === 'scanner-small-text'
				&& collected.smallestFontPx !== null && Number.isFinite(Number(collected.smallestFontPx))) {
				help += `, smallest ${formatPx(collected.smallestFontPx)} px`;
			}
			const total = Number(bucket.total) || bucket.instances.length;
			const capped = !!bucket.capped || total > NODE_CAP;
			if (capped) help += ` (first ${NODE_CAP} shown)`;
			const nodes = bucket.instances.slice(0, NODE_CAP).map(instance => ({
				target: [instance && instance.target ? instance.target : ''],
				html: (instance && instance.html) || '',
				failureSummary: (instance && instance.detail) || RULE_NODE_SUMMARY[ruleId],
			}));
			out.push({
				id: ruleId,
				tags: [], // no WCAG tags: advisory by construction, pointer-only export
				help,
				helpUrl: null,
				impact: null,
				nodes,
			});
		});
		return out;
	}

	return {
		RULE_IDS,
		ITALIC_MIN_OWN_WORDS,
		CAPS_TRANSFORM_MIN_OWN_WORDS,
		CAPS_RUN_MIN_WORDS,
		SMALL_TEXT_MAX_PX,
		SMALL_TEXT_MIN_OWN_WORDS,
		NODE_CAP,
		WALK_CAP,
		ownText,
		capsRunsIn,
		classifyElement,
		collectContentStyle,
		manualCheckRulesFor,
	};
}));
