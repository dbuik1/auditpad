// Shared assertions for the Workbench AI suggestion component.
//
// Every Workbench AI result that proposes text for a field renders through one
// component: a rewrite shows one inline word-level diff with Accept, a draft
// into an empty field shows the draft with Insert, and Dismiss stands beside
// either. The frame's one strong control is the AI-violet Accept or Insert and
// never borrows the view's own primary style. A deletion and an insertion each
// carry a visually hidden name, so colour is never the only signal.
//
// Each function returns a list of problems; an empty list means the rendered
// suggestion keeps the rule. The feature smokes call these on the frame they
// already drive.
//
//   const { suggestionFrameProblems, diffProblems } = require('./helpers/ai-suggestion');
'use strict';

function text(node) {
	return String((node && node.textContent) || '').replace(/\s+/g, ' ').trim();
}

function strongControlProblems(primary, primaryLabel) {
	const problems = [];
	if (primary.classList.contains('btn-primary')) problems.push('the strong control borrows the view primary style');
	if (primary.classList.contains('btn-secondary')) problems.push('the strong control is drawn as a secondary button');
	if (primaryLabel && text(primary) !== primaryLabel) problems.push(`the strong control reads "${text(primary)}", not "${primaryLabel}"`);
	return problems;
}

// `primaryLabel` is the visible label the strong control must carry: Accept,
// Insert or Insert all. An itemised frame – a list of corrections, each a
// named group of its own – has one strong control per pending item and none
// of its own; every other frame has exactly one.
function suggestionFrameProblems(frame, { primaryLabel = '', dismissLabel = 'Dismiss', itemised = false } = {}) {
	if (!frame) return ['no suggestion frame rendered'];
	const problems = [];
	if (!frame.classList.contains('ai-suggestion')) problems.push('not the shared suggestion component');
	if (frame.querySelector('.ai-proposal-compare')) problems.push('the old side-by-side comparison is still rendered');
	const own = Array.from(frame.querySelectorAll('.ai-suggestion-primary')).filter(button => !button.closest('.ai-suggestion-item'));
	if (itemised) {
		if (own.length) problems.push(`${own.length} strong controls outside the items`);
		Array.from(frame.querySelectorAll('.ai-suggestion-item')).forEach((item, index) => {
			if (item.getAttribute('role') !== 'group') problems.push(`item ${index + 1} is not a named group`);
			const strong = item.querySelectorAll('.ai-suggestion-primary');
			if (strong.length > 1) problems.push(`item ${index + 1} has ${strong.length} strong controls`);
			if (strong[0]) problems.push(...strongControlProblems(strong[0], primaryLabel).map(problem => `item ${index + 1}: ${problem}`));
		});
	} else {
		if (own.length !== 1) problems.push(`${own.length} strong controls in the frame, not one`);
		if (own[0]) problems.push(...strongControlProblems(own[0], primaryLabel));
	}
	const dismiss = frame.querySelector(':scope > .ai-proposal-actions .ai-proposal-discard');
	if (!dismiss) problems.push('no Dismiss beside the strong control');
	else if (text(dismiss) !== dismissLabel) problems.push(`Dismiss reads "${text(dismiss)}"`);
	return problems;
}

function hiddenName(node) {
	const hidden = node.querySelector('.visually-hidden');
	return hidden ? text(hidden) : '';
}

// Every deletion is struck through by being a <del> and every insertion
// underlined by being an <ins>, and each opens with its spoken name.
function diffProblems(diff) {
	if (!diff) return ['no inline diff rendered'];
	const problems = [];
	const deletions = Array.from(diff.querySelectorAll('del'));
	const insertions = Array.from(diff.querySelectorAll('ins'));
	if (!deletions.length && !insertions.length) problems.push('the diff marks no change');
	deletions.forEach(node => { if (hiddenName(node) !== 'deleted') problems.push(`a deletion is not named: "${text(node)}"`); });
	insertions.forEach(node => { if (hiddenName(node) !== 'inserted') problems.push(`an insertion is not named: "${text(node)}"`); });
	return problems;
}

// The visible text of a diff with the spoken names left out: what a sighted
// reader sees, deletions and insertions side by side.
function visibleText(node) {
	if (!node) return '';
	const copy = node.cloneNode(true);
	copy.querySelectorAll('.visually-hidden').forEach(hidden => hidden.remove());
	return copy.textContent;
}

// The rating pair on one AI result: a single named group of exactly two
// toggles, Useful then Not right, each stating whether it is pressed. They
// are quiet controls – never the frame's strong control, never the view's
// primary and never a boxed secondary – so the pair adds no weight to the
// result it sits on. `pressed` names the rating expected to be pressed, or
// is empty for an unrated result.
function ratingProblems(holder, { useful = 'Useful', notRight = 'Not right', pressed = '' } = {}) {
	if (!holder) return ['no element to look for a rating pair in'];
	const groups = Array.from(holder.querySelectorAll('.ai-rating'));
	if (groups.length !== 1) return [`${groups.length} rating groups, not one`];
	const group = groups[0];
	const problems = [];
	if (group.getAttribute('role') !== 'group' || !String(group.getAttribute('aria-label') || '').trim()) problems.push('the pair is not a named group');
	const buttons = Array.from(group.querySelectorAll('button'));
	if (buttons.map(text).join('|') !== `${useful}|${notRight}`) problems.push(`the pair reads "${buttons.map(text).join('|')}"`);
	buttons.forEach(button => {
		const label = text(button);
		if (!['true', 'false'].includes(button.getAttribute('aria-pressed'))) problems.push(`${label} does not state whether it is pressed`);
		if (!button.classList.contains('btn-ghost')) problems.push(`${label} is not drawn as a quiet control`);
		['btn-primary', 'btn-secondary', 'ai-suggestion-primary'].forEach(name => {
			if (button.classList.contains(name)) problems.push(`${label} carries ${name}`);
		});
		const expected = button.dataset.aiRating === pressed ? 'true' : 'false';
		if (button.getAttribute('aria-pressed') !== expected) problems.push(`${label} has aria-pressed ${button.getAttribute('aria-pressed')}, expected ${expected}`);
	});
	return problems;
}

module.exports = { suggestionFrameProblems, diffProblems, visibleText, ratingProblems };
