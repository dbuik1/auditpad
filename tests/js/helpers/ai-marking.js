// Shared assertions for the rule that every AI surface is marked as AI.
//
// An AI trigger and an AI result each carry three signals, so none rests on
// colour alone: the sparkle icon (decorative, hidden from assistive
// technology), the word AI in the accessible name, and the AI class that
// draws the dashed AI edge. A trigger also stays a secondary control.
//
// Each function returns a list of problems; an empty list means the element
// is marked. The feature smokes call these on the trigger and the result they
// already drive, so every Workbench AI feature is checked where it renders.
//
//   const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
'use strict';

const AI_WORD = /\bAI\b/;

function text(node) {
	return String((node && node.textContent) || '').replace(/\s+/g, ' ').trim();
}

// The name a screen reader announces, for the two naming routes these
// surfaces use: aria-labelledby, then aria-label, then the element's text.
function accessibleName(element) {
	if (!element) return '';
	const labelledBy = element.getAttribute('aria-labelledby');
	if (labelledBy) {
		const document = element.ownerDocument;
		return labelledBy.split(/\s+/).filter(Boolean)
			.map(id => text(document.getElementById(id))).join(' ').trim();
	}
	const label = element.getAttribute('aria-label');
	if (label) return label.trim();
	return text(element);
}

function hasDecorativeSparkle(element) {
	const icon = element && element.querySelector('svg');
	return !!icon && icon.getAttribute('aria-hidden') === 'true';
}

// `secondaryClass` names the product's secondary tier: the Workbench's
// btn-secondary, or the Scanner panel's quiet btn-ghost.
function aiTriggerProblems(button, secondaryClass = 'btn-secondary') {
	if (!button) return ['no trigger rendered'];
	const problems = [];
	if (!button.classList.contains('ai-trigger')) problems.push('no ai-trigger class');
	if (!button.classList.contains(secondaryClass)) problems.push(`not a secondary (${secondaryClass}) button`);
	if (button.classList.contains('btn-primary')) problems.push('rendered as a primary button');
	if (!hasDecorativeSparkle(button)) problems.push('no decorative sparkle icon');
	const name = accessibleName(button);
	if (!AI_WORD.test(name)) problems.push(`accessible name does not say AI: "${name}"`);
	if (!AI_WORD.test(text(button))) problems.push(`visible label does not say AI: "${text(button)}"`);
	return problems;
}

function aiFrameProblems(frame) {
	if (!frame) return ['no result frame rendered'];
	const problems = [];
	if (!frame.classList.contains('ai-surface')) problems.push('no ai-surface class');
	if (frame.getAttribute('role') !== 'group') problems.push('not a named group');
	const name = accessibleName(frame);
	if (!AI_WORD.test(name)) problems.push(`group name does not say AI: "${name}"`);
	const flag = frame.querySelector(':scope > .ai-draft-flag');
	if (!flag) problems.push('no AI flag line heading the frame');
	else {
		if (!AI_WORD.test(text(flag))) problems.push(`flag does not say AI: "${text(flag)}"`);
		if (!hasDecorativeSparkle(flag)) problems.push('flag has no decorative sparkle icon');
	}
	return problems;
}

module.exports = { accessibleName, aiTriggerProblems, aiFrameProblems };
