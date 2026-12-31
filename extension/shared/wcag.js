/* Auditpad Scanner — WCAG 2.2 AA criterion list and axe tag mapping.
   This list mirrors the Workbench's `wcagCriteria` table exactly (same codes,
   same display text) so exported findings match what the Workbench and the
   Word report expect. Keep the two in step if either changes.
   Loadable in the browser (global `ScannerWcag`) and in Node smoke tests. */
(function (root, factory) {
	const mod = factory();
	if (typeof module === 'object' && module.exports) module.exports = mod;
	root.ScannerWcag = mod;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const WCAG_CRITERIA = [
		{ value: '1.1.1', text: '1.1.1 Non-text Content' },
		{ value: '1.2.1', text: '1.2.1 Audio-only and Video-only (Prerecorded)' },
		{ value: '1.2.2', text: '1.2.2 Captions (Prerecorded)' },
		{ value: '1.2.3', text: '1.2.3 Audio Description or Media Alternative (Prerecorded)' },
		{ value: '1.2.4', text: '1.2.4 Captions (Live)' },
		{ value: '1.2.5', text: '1.2.5 Audio Description (Prerecorded)' },
		{ value: '1.3.1', text: '1.3.1 Info and Relationships' },
		{ value: '1.3.2', text: '1.3.2 Meaningful Sequence' },
		{ value: '1.3.3', text: '1.3.3 Sensory Characteristics' },
		{ value: '1.3.4', text: '1.3.4 Orientation' },
		{ value: '1.3.5', text: '1.3.5 Identify Input Purpose' },
		{ value: '1.4.1', text: '1.4.1 Use of Color' },
		{ value: '1.4.2', text: '1.4.2 Audio Control' },
		{ value: '1.4.3', text: '1.4.3 Contrast (Minimum)' },
		{ value: '1.4.4', text: '1.4.4 Resize Text' },
		{ value: '1.4.5', text: '1.4.5 Images of Text' },
		{ value: '1.4.10', text: '1.4.10 Reflow' },
		{ value: '1.4.11', text: '1.4.11 Non-text Contrast' },
		{ value: '1.4.12', text: '1.4.12 Text Spacing' },
		{ value: '1.4.13', text: '1.4.13 Content on Hover or Focus' },
		{ value: '2.1.1', text: '2.1.1 Keyboard' },
		{ value: '2.1.2', text: '2.1.2 No Keyboard Trap' },
		{ value: '2.1.4', text: '2.1.4 Character Key Shortcuts' },
		{ value: '2.2.1', text: '2.2.1 Timing Adjustable' },
		{ value: '2.2.2', text: '2.2.2 Pause, Stop, Hide' },
		{ value: '2.3.1', text: '2.3.1 Three Flashes or Below Threshold' },
		{ value: '2.4.1', text: '2.4.1 Bypass Blocks' },
		{ value: '2.4.2', text: '2.4.2 Page Titled' },
		{ value: '2.4.3', text: '2.4.3 Focus Order' },
		{ value: '2.4.4', text: '2.4.4 Link Purpose (In Context)' },
		{ value: '2.4.5', text: '2.4.5 Multiple Ways' },
		{ value: '2.4.6', text: '2.4.6 Headings and Labels' },
		{ value: '2.4.7', text: '2.4.7 Focus Visible' },
		{ value: '2.4.11', text: '2.4.11 Focus Not Obscured (Minimum)' },
		{ value: '2.4.13', text: '2.4.13 Focus Appearance' },
		{ value: '2.5.1', text: '2.5.1 Pointer Gestures' },
		{ value: '2.5.2', text: '2.5.2 Pointer Cancellation' },
		{ value: '2.5.3', text: '2.5.3 Label in Name' },
		{ value: '2.5.4', text: '2.5.4 Motion Actuation' },
		{ value: '2.5.7', text: '2.5.7 Dragging Movements' },
		{ value: '2.5.8', text: '2.5.8 Target Size (Minimum)' },
		{ value: '3.1.1', text: '3.1.1 Language of Page' },
		{ value: '3.1.2', text: '3.1.2 Language of Parts' },
		{ value: '3.2.1', text: '3.2.1 On Focus' },
		{ value: '3.2.2', text: '3.2.2 On Input' },
		{ value: '3.2.3', text: '3.2.3 Consistent Navigation' },
		{ value: '3.2.4', text: '3.2.4 Consistent Identification' },
		{ value: '3.2.6', text: '3.2.6 Consistent Help' },
		{ value: '3.3.1', text: '3.3.1 Error Identification' },
		{ value: '3.3.2', text: '3.3.2 Labels or Instructions' },
		{ value: '3.3.3', text: '3.3.3 Error Suggestion' },
		{ value: '3.3.4', text: '3.3.4 Error Prevention (Legal, Financial, Data)' },
		{ value: '3.3.7', text: '3.3.7 Redundant Entry' },
		{ value: '3.3.8', text: '3.3.8 Accessible Authentication (Minimum)' },
		{ value: '4.1.2', text: '4.1.2 Name, Role, Value' },
		{ value: '4.1.3', text: '4.1.3 Status Messages' },
	];

	const byCode = new Map(WCAG_CRITERIA.map(c => [c.value, c]));

	function criterionByCode(code) {
		return byCode.get(String(code || '').trim()) || null;
	}

	// axe tags a rule's criteria as e.g. `wcag111` (1.1.1) or `wcag1410` (1.4.10):
	// one digit of principle, one of guideline, then the criterion number.
	function criterionCodeFromTag(tag) {
		const m = /^wcag(\d)(\d)(\d+)$/.exec(String(tag || ''));
		if (!m) return null;
		return `${m[1]}.${m[2]}.${Number(m[3])}`;
	}

	// Map an axe rule's tag list to the Workbench's WCAG 2.2 AA criterion shape.
	// Criteria outside the AA list (AAA-only, or removed in 2.2 such as 4.1.1)
	// are dropped; a rule left with no criteria is advisory, never a WCAG finding.
	function wcagCriteriaFromTags(tags) {
		const out = [];
		const seen = new Set();
		(tags || []).forEach(tag => {
			const code = criterionCodeFromTag(tag);
			if (!code || seen.has(code)) return;
			const known = byCode.get(code);
			if (!known) return;
			seen.add(code);
			out.push({ wcag: known.value, wcagText: known.text });
		});
		out.sort((a, b) => {
			const aa = a.wcag.split('.').map(Number);
			const bb = b.wcag.split('.').map(Number);
			for (let i = 0; i < 3; i++) {
				if (aa[i] !== bb[i]) return aa[i] - bb[i];
			}
			return 0;
		});
		return out;
	}

	return { WCAG_CRITERIA, criterionByCode, criterionCodeFromTag, wcagCriteriaFromTags };
}));
