// Focused smoke for the AI disposition suggestion in the Scanner review modal.
//
// The trust-killer here is a confident wrong suggestion becoming a rubber
// stamp on a long queue, so this smoke pins the mitigations: the suggestion is
// advisory, labelled, and never pre-selects a radio; a low or uncertain
// reading names no outcome at all and points at the page instead; and a
// suggestion resting on words that were never sent is dropped whole. It also
// pins the request itself against a golden fixture, including the markup
// snippet the auditor can switch off in AI settings.
//
// Run: node tests/js/smoke_ai_review_disposition.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { bootAiWorkbench, chatReply, sampleAudit } = require('./helpers/ai-workbench');
const { aiTriggerProblems, aiFrameProblems } = require('./helpers/ai-marking');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const COPY = WorkbenchCopy.aiFeatures.reviewItem;
const DESCRIPTION = 'Text contrast could not be measured behind the banner.';
const SNIPPET = '<div class="banner"><p style="color:#777">Welcome</p></div>';
const SECOND_SNIPPET = '<a class="banner-link" href="https://example.com/offers">Offers</a>';
const WHAT_TO_CHECK = 'Open the banner and measure the contrast of the welcome text against the image behind it.';

function auditWithReviewItems() {
	return sampleAudit({
		scannerReviewItems: [
			{
				sourceId: 'sf-nr-1',
				ruleId: 'color-contrast',
				disposition: 'unresolved',
				description: DESCRIPTION,
				questions: ['q-p1-text-contrast'],
				page: 'home',
				pageState: 'Menu open',
				screenshotState: 'failed',
				screenshotReason: '',
				// The Scanner import stores each element's markup on the
				// element, never on the item itself.
				elementCount: 2,
				elements: [
					{ target: '.banner', html: SNIPPET, summary: '' },
					{ target: '.banner-link', html: SECOND_SNIPPET, summary: '' },
				],
			},
		],
	});
}

function dispositionReply(overrides = {}) {
	return chatReply(Object.assign({
		likely_outcome: 'needs-page-check',
		confidence: 'high',
		what_to_check: WHAT_TO_CHECK,
		evidence_quote: 'contrast could not be measured',
	}, overrides));
}

function openReview(kit) {
	kit.click(kit.document.querySelector('.scanner-review-open-btn'));
	return kit.document.querySelector('.scanner-review-overlay');
}

const slot = kit => kit.document.querySelector('.ai-review-slot[data-index="0"]');

async function boot(completions, options = {}) {
	return bootAiWorkbench(Object.assign({
		audit: auditWithReviewItems(),
		features: { 'review-item-disposition': true },
		coach: true,
		completions,
	}, options));
}

async function run() {
	console.log('Workbench AI review-item disposition suggestion');

	// ---- 1. offered, sent, rendered — and never pre-selecting -------------
	{
		const kit = await boot([{ status: 200, json: dispositionReply() }]);
		const overlay = openReview(kit);
		check('the review editor opens as a dialog', !!overlay && overlay.getAttribute('aria-modal') === 'true');
		const action = slot(kit).querySelector('.ai-action-btn');
		check('the action is marked as AI', aiTriggerProblems(action).length === 0, aiTriggerProblems(action).join('; '));
		check('the action sits above the outcome control',
			!!action && !!slot(kit).nextElementSibling
			&& slot(kit).nextElementSibling.classList.contains('scanner-review-outcome-group'));
		check('the action names what it does', action.textContent === COPY.action);
		const chosenBefore = overlay.querySelector('.scanner-review-outcome:checked')?.value;

		kit.click(action);
		await kit.settle(120);

		const context = kit.sentContext();
		check('the context carries exactly the fields the manifest declares',
			JSON.stringify(Object.keys(context))
				=== JSON.stringify(['itemDescription', 'ruleId', 'pageState', 'screenshotState', 'questionText', 'markupSnippet']),
			Object.keys(context).join(', '));
		check('the item travels as the audit holds it',
			context.itemDescription === DESCRIPTION && context.ruleId === 'color-contrast'
			&& context.pageState === 'Menu open' && context.screenshotState === 'failed');
		check('the mapped check\'s question travels', String(context.questionText || '').length > 0);
		check('the stored markup snippet travels', context.markupSnippet.includes('class="banner"'));
		check('every recorded element\'s markup travels', context.markupSnippet.includes('class="banner-link"'), context.markupSnippet);
		check('the page name and address never travel',
			!JSON.stringify(kit.sentBody()).includes('example.test')
			&& !JSON.stringify(kit.sentBody()).includes('"Home"'));

		const advisory = slot(kit).querySelector('.ai-advisory');
		check('the result is framed and named as AI', aiFrameProblems(advisory).length === 0, aiFrameProblems(advisory).join('; '));
		check('the suggestion renders as an advisory line', !!advisory);
		check('it is labelled as the model\'s, to check before choosing',
			advisory.querySelector('.ai-draft-flag').textContent === COPY.label);
		check('it names the most likely outcome in the surface\'s own words',
			advisory.textContent.includes(COPY.suggested(COPY.outcomes['needs-page-check'])), advisory.textContent);
		check('it says what to check on the page', advisory.textContent.includes(WHAT_TO_CHECK));
		check('it pre-selects no radio',
			(kit.document.querySelector('.scanner-review-outcome:checked')?.value) === chosenBefore);
		check('the stored disposition is untouched', kit.stored().scannerReviewItems[0].disposition === 'unresolved');

		kit.click(slot(kit).querySelector('.ai-proposal-discard'));
		check('discarding removes the advisory', !slot(kit).querySelector('.ai-advisory'));
		check('the outcome control is exactly as it was',
			(kit.document.querySelector('.scanner-review-outcome:checked')?.value) === chosenBefore);
		await kit.close();
	}

	// ---- 2. low confidence names no outcome --------------------------------
	{
		const kit = await boot([{ status: 200, json: dispositionReply({ confidence: 'low' }) }]);
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		const advisory = slot(kit).querySelector('.ai-advisory');
		check('a low reading names no outcome',
			advisory.textContent.includes(COPY.noOutcome)
			&& !advisory.textContent.includes(COPY.outcomes['needs-page-check']), advisory.textContent);
		check('it still says what to check', advisory.textContent.includes(WHAT_TO_CHECK));
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: dispositionReply({ confidence: 'uncertain' }) }]);
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('an uncertain reading names no outcome',
			slot(kit).querySelector('.ai-advisory').textContent.includes(COPY.noOutcome));
		await kit.close();
	}

	// ---- 3. a quote that was never sent drops the whole suggestion ---------
	{
		const kit = await boot([{ status: 200, json: dispositionReply({ evidence_quote: 'the login form rejects the password' }) }]);
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		check('a suggestion resting on words that were never sent is dropped whole',
			!slot(kit).querySelector('.ai-advisory'));
		check('the surface says nothing was offered',
			slot(kit).querySelector('.ai-proposal-status').textContent === WorkbenchCopy.aiFeatures.nothing);
		await kit.close();
	}

	// ---- 4. the auditor can hold the markup back ---------------------------
	{
		const kit = await boot([{ status: 200, json: dispositionReply() }], {
			contextOptions: { 'review-item-disposition': { markupSnippet: false } },
		});
		openReview(kit);
		kit.click(slot(kit).querySelector('.ai-action-btn'));
		await kit.settle(120);
		const context = kit.sentContext();
		check('turning the snippet off keeps the page markup on the machine',
			context.markupSnippet === undefined && !JSON.stringify(kit.sentBody()).includes('class=\\"banner\\"'),
			Object.keys(context).join(', '));
		check('the rest of the item still travels', context.itemDescription === DESCRIPTION);
		await kit.close();
	}

	// ---- 5. off means off ---------------------------------------------------
	{
		const kit = await boot([{ status: 200, json: dispositionReply() }], { features: {} });
		const overlay = openReview(kit);
		check('with the feature toggle off, no action is offered', !overlay.querySelector('.ai-action-btn'));
		check('and nothing is sent', kit.completions().length === 0);
		await kit.close();
	}
	{
		const kit = await boot([{ status: 200, json: dispositionReply() }], { enabled: false, features: { 'review-item-disposition': true } });
		const overlay = openReview(kit);
		check('with the master switch off, no action is offered', !overlay.querySelector('.ai-action-btn'));
		await kit.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI review-item disposition checks passed');
	process.exit(failures ? 1 : 0);
}

run();
