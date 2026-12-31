/* An invented starting point for an Auditpad pack. Keep the document and
   check IDs stable for audits saved with the example.

   The documents are embedded in a classic script because a page opened
   from file:// cannot reliably fetch a JSON file beside it. They match the
   worked examples in docs/profiles/ and docs/question-packs/, and the
   writing style in tests/fixtures/org-style-invented.json without its
   example texts. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchPackExample = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	function deepFreeze(value) {
		if (value && typeof value === 'object') {
			Object.values(value).forEach(deepFreeze);
			Object.freeze(value);
		}
		return value;
	}

	return deepFreeze({
		name: 'Example Organisation Auditpad pack',
		publisher: 'audit.example.org',
		profile: {
			schema: 'fettle-profile',
			schemaVersion: 1,
			layer: 'organisation',
			id: 'example-organisation',
			values: {
				statementOrganisationName: 'Example Organisation',
				statementEmail: 'accessibility@example.org',
				assistiveTechnologies: ['JAWS', 'NVDA', 'VoiceOver', 'Dragon', 'Read&Write'],
				accessibilityStatementReviewMonths: 6,
				alternativeFormatContactPolicy: {
					minimumMethods: 2,
					recommendedMethods: 2,
					wording: {
						managerHint: 'Add contact details for alternative-format requests. Two completed contact methods are needed so people can choose how to get in touch. Choose the methods first so only relevant fields are shown.',
						selectionLabel: 'two required',
						chooseMethods: 'Choose at least two contact methods.',
						chooseRemainingMethod: 'Choose one more contact method – two are needed.',
						completeMethods: 'Fill in each chosen contact method – two completed methods are needed.',
						missingExport: 'No contact has two completed contact methods for alternative-format requests.',
						incompleteExport: 'Contact {contact} has fewer than two completed contact methods.',
					},
				},
				accentColours: {
					light: { accent: '#1d4ed8', accentFill: '#1d4ed8' },
					dark: { accent: '#8ab4f8', accentFill: '#8ab4f8' },
				},
			},
		},
		questionPack: {
			schema: 'fettle-question-pack',
			schemaVersion: 1,
			layer: 'organisation',
			id: 'example-organisation',
			version: 1,
			operations: [
				{ op: 'remove', questionId: 'q-p3-android-zoom' },
				{ op: 'remove', questionId: 'q-p3-tts-android' },
				{
					op: 'reword',
					questionId: 'q-p2-visible-labels',
					text: 'Does every field have a visible label and show the required format before someone types?',
					tip: 'Placeholder text is not a label. Check the label stays on screen beside its field, and that date formats, password rules and required markers are given in text.',
				},
				{
					op: 'add',
					section: 'p5-compliance',
					after: 'q-p5-help-section',
					question: {
						id: 'qx-exampleorg-plain-language',
						text: 'Is the page free of unexplained jargon and abbreviations?',
						tip: 'Use the organisation’s style guide and check that abbreviations are expanded on first use. Record failures as practice findings.',
						failOn: 'no',
						passText: 'The pages tested used plain language, with abbreviations expanded on first use.',
					},
				},
				{
					op: 'add',
					section: 'p3-magnification',
					after: 'q-p3-magnification-level',
					question: {
						id: 'qx-exampleorg-text-only-zoom',
						text: 'Does the site stay usable with text-only zoom at 200% in the browsers the organisation supports?',
						tip: 'Firefox: View → Zoom → Zoom Text Only, then 200%. Text must grow without loss of content or function – this contributes evidence to WCAG 1.4.4 Resize Text.',
						failOn: 'no',
						criteria: ['1.4.4'],
						passText: 'Text-only zoom at 200% enlarged the text without loss of content or functionality.',
					},
				},
			],
		},
		style: {
			schema: 'fettle-ai-style',
			schemaVersion: 1,
			layer: 'organisation',
			id: 'example-organisation-style',
			version: 1,
			directives: {
				summary: { shape: 'per-area', order: 'report', counts: false, statementLast: true, maxParagraphs: 20 },
				finding: { fixHint: true, hedgedObservation: true },
				actionPoint: { opening: 'ensure-goal' },
				statementIssue: { shape: 'terse-declarative', maxWords: 14, hedging: 'quantified', terms: 'common-technical' },
				statementNarrative: { maxItems: 12, itemMaxWords: 14, hedging: 'quantified', improvementsNamesFixes: false },
			},
			guidance: {
				summary: [
					'Name the barrier before the page it was found on.',
					'Keep each paragraph to the area it describes.',
				],
				finding: [
					'Say what was found, then who it affects.',
					'Write page names in lower case unless they are a proper name.',
				],
				actionPoint: [
					'State the outcome the organisation wants.',
				],
				statementIssue: [
					'Name the part of the page, not the code behind it.',
					'Use most, some or one rather than exact counts.',
				],
				statementNarrative: [
					'Describe what people cannot do, in plain words.',
				],
			},
		},
	});
}));
