/* Auditpad – built-in AI exemplars.

   Pure data: a set of invented exemplar records for every AI writing
   feature the writing style shapes – the report summary, the wording of one
   failed check drafted, rewritten or proofread, one follow-up action, the
   accessibility statement's issue sentences and free-text fields, groups of
   action points that share a fix, the retest changelog, the report
   proofread, and the Scanner's check wording and recommendations. These are the
   neutral examples: they follow the product's own default shapes and encode
   no organisation's conventions. workbench-ai-style.js chooses among them
   for a request made under the neutral writing style; a team's own style
   carries its own records. A record keeps its input under the field names
   the feature's manifest entry declares, and its output in the feature's
   own reply schema, so a caller can render the input with the product's
   message builder and check the output against the reply schema without
   translating either.

   Every record is written for this repository about fictional services. No
   text is taken or adapted from an audit, an organisation or a client; the
   overlap checker in tools/check_exemplar_overlap.py compares every string
   with a directory of real reports and fails on a shared run of words.

   A `rejected` entry names exactly one defect from DEFECTS and says in one
   line why a reviewer should refuse it. Records with role 'abstain' show the
   ideal reply when the input is too thin: `uncertain` true and nothing
   invented.

   Loads in the page (global `FettleAiExemplars`) and in Node, where it needs
   no document. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettleAiExemplars = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const RECORD_SCHEMA = 'fettle-exemplar';
	const SET_SCHEMA = 'fettle-exemplar-set';
	const SCHEMA_VERSION = 1;
	const CREATED_AT = '2026-10-06';

	const FEATURES = Object.freeze([
		'summary-draft', 'finding-description-draft', 'action-point-phrasing', 'statement-issue-description', 'statement-narrative-draft',
		'criterion-prose-polish', 'action-point-theme-merge', 'retest-changelog-draft', 'report-proofread', 'scanner-prose-draft', 'recommendation-draft',
	]);

	// The prompt version each feature's records were written for. A record
	// is an example of one task and one reply shape, so it carries the
	// version of the prompt that asks for them.
	const PROMPT_VERSIONS = Object.freeze({
		'summary-draft': 1,
		'finding-description-draft': 1,
		'action-point-phrasing': 1,
		'statement-issue-description': 1,
		'statement-narrative-draft': 1,
		'criterion-prose-polish': 1,
		'action-point-theme-merge': 1,
		'retest-changelog-draft': 1,
		'report-proofread': 1,
		'scanner-prose-draft': 1,
		'recommendation-draft': 1,
	});

	const ROLES = Object.freeze(['positive', 'abstain', 'contrast']);

	const DEFECTS = Object.freeze([
		'invented-fact', 'invented-count', 'scope-widened', 'judgement-changed', 'fix-proposed',
		'verdict-given', 'severity-implied', 'jargon-kept', 'over-flagged', 'under-flagged',
		'abstain-missed', 'house-style', 'not-grounded', 'wrong-shape',
	]);

	function deepFreeze(value) {
		if (value && typeof value === 'object' && !Object.isFrozen(value)) {
			Object.values(value).forEach(deepFreeze);
			Object.freeze(value);
		}
		return value;
	}

	function record(spec) {
		return deepFreeze({
			schema: RECORD_SCHEMA,
			schemaVersion: SCHEMA_VERSION,
			id: spec.id,
			feature: spec.feature,
			promptVersion: PROMPT_VERSIONS[spec.feature],
			unit: 'request',
			role: spec.role || 'positive',
			input: spec.input,
			output: spec.output,
			rejected: spec.rejected || [],
			tags: spec.tags,
			provenance: {
				kind: 'invented',
				author: 'agent',
				createdAt: CREATED_AT,
				sourceRef: '',
				reviewedBy: '',
				reviewedAt: '',
			},
			licence: {
				basis: 'written for the repository',
				containsClientContent: false,
				commitAllowed: true,
				mayLeaveMachine: true,
				consent: 'not required',
			},
			notes: spec.notes || '',
		});
	}

	// ---- summary-draft ------------------------------------------------------
	//
	// The neutral shape: the first paragraph states the overall picture with
	// the scale taken from criterionCounts, and the rest group the entries
	// into themes. Themes name the entries they cover; uncovered_entry_keys is
	// empty only when every key is named in a theme.

	const SUMMARY = [
		record({
			id: 'ex-summary-0001',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-p1-alttext-exists', title: '1. Images and non-text content', wording: ['On the Catalogue search page, the book cover images had no text alternative. Screen reader users heard only the image file names.'] },
					{ key: 'criterion:q-p1-text-contrast', title: '2. Colour and contrast', wording: ['The grey hint text beneath the search box did not have enough contrast with the white background on the Catalogue search and My loans pages.'] },
					{ key: 'criterion:q-p2-focus-visible', title: '5. Keyboard access and focus', wording: ['Keyboard focus was hard to see on the Renew button and on the pagination links, where the outline was a thin pale line.'] },
					{ key: 'criterion:q-p1-links-meaningful', title: '6. Links, buttons and navigation', wording: ['Most links used meaningful text. Four Read more links on the News page did not say which story they opened.'] },
					{ key: 'criterion:q-p2-visible-labels', title: '7. Forms, labels and errors', wording: ['On the Join page, the postcode and date of birth fields had placeholder text only. The hint disappeared once people started typing.'] },
					{ key: 'criterion:q-p2-error-identification', title: '7. Forms, labels and errors', wording: ['On the Join page, errors appeared in one banner at the top. The banner did not say which fields needed attention.'] },
				],
				criterionCounts: ['4 pages tested', '22 checks answered', '6 checks failed'],
				samplePageNames: ['Catalogue search', 'My loans', 'News', 'Join'],
			},
			output: {
				paragraphs: [
					{ text: 'People who use a screen reader, a keyboard or magnification will meet some barriers on the pages tested. Six checks failed across the four pages tested. The book cover images in the catalogue have no text alternative, so screen reader users hear file names instead of titles. The hint text beneath the search box is too pale against its background, which makes it harder to read for people with low vision.', entry_keys: ['criterion:q-p1-alttext-exists', 'criterion:q-p1-text-contrast'] },
					{ text: 'Keyboard focus is hard to see on the Renew button and the pagination links, so keyboard users can lose their place. Most links use meaningful text, but four Read more links on the News page do not say which story they open.', entry_keys: ['criterion:q-p2-focus-visible', 'criterion:q-p1-links-meaningful'] },
					{ text: 'On the Join page, the postcode and date of birth fields rely on placeholder text, which disappears as people type. Errors are gathered in one banner that does not say which fields need attention, so people may not know where to start.', entry_keys: ['criterion:q-p2-visible-labels', 'criterion:q-p2-error-identification'] },
				],
				themes: [
					{ label: 'Images without text alternatives', entry_keys: ['criterion:q-p1-alttext-exists'] },
					{ label: 'Low contrast hint text', entry_keys: ['criterion:q-p1-text-contrast'] },
					{ label: 'Hard to see keyboard focus', entry_keys: ['criterion:q-p2-focus-visible'] },
					{ label: 'Unclear link text', entry_keys: ['criterion:q-p1-links-meaningful'] },
					{ label: 'Form labels and errors', entry_keys: ['criterion:q-p2-visible-labels', 'criterion:q-p2-error-identification'] },
				],
				uncovered_entry_keys: [],
			},
			rejected: [{
				output: {
					paragraphs: [
						{ text: 'Barriers appear on all twelve pages and are the worst the audit has seen. The most critical problem is the missing focus outline, which makes the whole service unusable.', entry_keys: [] },
						{ text: 'The provider should add labels to every field and rewrite all the error messages.', entry_keys: [] },
					],
					themes: [],
					uncovered_entry_keys: [],
				},
				defect: 'invented-count',
				reason: 'States a page count and a ranking the data does not hold, and proposes fixes that belong to the action points.',
			}],
			tags: {
				areas: [1, 2, 5, 6, 7],
				criteria: ['1.1.1', '1.4.3', '2.4.7', '2.4.4', '3.3.2', '3.3.1'],
				questionIds: ['q-p1-alttext-exists', 'q-p1-text-contrast', 'q-p2-focus-visible', 'q-p1-links-meaningful', 'q-p2-visible-labels', 'q-p2-error-identification'],
				elementTypes: ['images', 'search', 'forms'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'small',
				outcomeMix: 'failures-with-one-positive-clause',
				difficulty: 'typical',
			},
			notes: 'Six entries across five areas. The positive clause comes from the entry wording itself, because the context carries failures only.',
		}),
		record({
			id: 'ex-summary-0002',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-p1-color-only', title: '2. Colour and contrast', wording: ['On the Track my application page, the status of each permit was shown by a coloured dot only. There was no text for Approved, Pending or Refused.'] },
					{ key: 'criterion:q-p3-reflow', title: '3. Text, resize, reflow and spacing', wording: ['At 400% zoom, the permit form needed horizontal scrolling to reach the Next button.'] },
					{ key: 'criterion:q-p4-heading-markup', title: '4. Structure and relationships', wording: ['The title of each step was styled text, not a heading. Screen reader users could not list the steps by heading.'] },
					{ key: 'criterion:q-p2-keyboard-trap', title: '5. Keyboard access and focus', wording: ['On the Apply for a permit page, focus entered the start date calendar but Escape did not close it. Keyboard-only users had to use the mouse to leave.'] },
					{ key: 'criterion:q-p2-error-suggestions', title: '7. Forms, labels and errors', wording: ['When the vehicle registration was not in a valid format, the message read Invalid entry. It did not say what a valid entry looks like.'] },
					{ key: 'criterion:q-p2-status-messages', title: '7. Forms, labels and errors', wording: ['After a document upload, a green confirmation appeared on screen. A screen reader did not announce it.'] },
					{ key: 'criterion:q-p2-target-size', title: '9. Pointer, touch and motion', wording: ['On a phone, the Remove link beside each uploaded document was a small text link close to the Download link.'] },
					{ key: 'criterion:q-p5-accessibility-statement', title: 'Accessibility statement inputs', wording: ['The footer linked to an accessibility statement. The page was last updated three years ago.'] },
				],
				criterionCounts: ['5 pages tested', '22 checks answered', '8 checks failed'],
				samplePageNames: ['Home', 'Apply for a permit', 'Upload documents', 'Track my application', 'Accessibility statement'],
			},
			output: {
				paragraphs: [
					{ text: 'People who use a screen reader, a keyboard or a phone will find some tasks hard to finish. Eight checks failed across the five pages tested. Permit status is shown by a coloured dot with no text, so people who cannot see colour cannot tell whether a permit is approved. At 400% zoom, the form needs horizontal scrolling to reach the Next button. Step titles are not marked up as headings, so screen reader users cannot list the steps.', entry_keys: ['criterion:q-p1-color-only', 'criterion:q-p3-reflow', 'criterion:q-p4-heading-markup'] },
					{ text: 'The start date calendar traps keyboard focus because Escape does not close it, so keyboard-only users have to use the mouse to leave. An invalid vehicle registration produces a message that does not say what a valid entry looks like. Upload confirmations appear on screen but are not announced, so screen reader users do not know the file was received.', entry_keys: ['criterion:q-p2-keyboard-trap', 'criterion:q-p2-error-suggestions', 'criterion:q-p2-status-messages'] },
					{ text: 'The Remove and Download links beside uploaded documents are small and close together, which makes them easy to tap by mistake on a phone. The accessibility statement is linked from the footer, but its page was last updated three years ago.', entry_keys: ['criterion:q-p2-target-size', 'criterion:q-p5-accessibility-statement'] },
				],
				themes: [
					{ label: 'Status shown by colour alone', entry_keys: ['criterion:q-p1-color-only'] },
					{ label: 'Zoom and reflow', entry_keys: ['criterion:q-p3-reflow'] },
					{ label: 'Step titles not marked as headings', entry_keys: ['criterion:q-p4-heading-markup'] },
					{ label: 'Calendar traps keyboard focus', entry_keys: ['criterion:q-p2-keyboard-trap'] },
					{ label: 'Error and confirmation messages', entry_keys: ['criterion:q-p2-error-suggestions', 'criterion:q-p2-status-messages'] },
					{ label: 'Small touch targets', entry_keys: ['criterion:q-p2-target-size'] },
					{ label: 'Out of date accessibility statement', entry_keys: ['criterion:q-p5-accessibility-statement'] },
				],
				uncovered_entry_keys: [],
			},
			tags: {
				areas: [2, 3, 4, 5, 7, 9, 13],
				criteria: ['1.4.1', '1.4.10', '1.3.1', '2.1.2', '3.3.3', '4.1.3', '2.5.8'],
				questionIds: ['q-p1-color-only', 'q-p3-reflow', 'q-p4-heading-markup', 'q-p2-keyboard-trap', 'q-p2-error-suggestions', 'q-p2-status-messages', 'q-p2-target-size', 'q-p5-accessibility-statement'],
				elementTypes: ['forms', 'custom'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'medium',
				outcomeMix: 'failures-only',
				difficulty: 'typical',
			},
			notes: 'Eight entries across seven areas. The statement entry is last, matching its position in the report.',
		}),
		record({
			id: 'ex-summary-0003',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-p1-alttext-infographic', title: '1. Images and non-text content', wording: ['The booking infographic on the Activities page had no text alternative. The same information was not in the page text.'] },
					{ key: 'criterion:q-p1-text-contrast', title: '2. Colour and contrast', wording: ['White text on the pale blue Book now button was too faint to read comfortably.'] },
					{ key: 'criterion:q-p2-focus-not-obscured', title: '5. Keyboard access and focus', wording: ['On the Checkout page, the sticky basket bar covered the focused field as people tabbed down the form.'] },
					{ key: 'criterion:q-p2-input-purpose', title: '7. Forms, labels and errors', wording: ['The name, email and phone fields on the Checkout page did not set an input purpose, so browsers could not fill them in.'] },
					{ key: 'criterion:q-p2-time-limits', title: '10. Time, movement and flashing', wording: ['The basket emptied after ten minutes with no warning and no way to extend the time.'] },
					{ key: 'criterion:q-p5-captions', title: '11. Media and documents', wording: ['The two activity preview videos had no captions.'] },
					{ key: 'automated:12', title: 'Automated finding – Name, Role, Value', wording: ['Four icon-only buttons in the activity filter panel had no accessible name.'] },
				],
				criterionCounts: ['6 pages tested', '22 checks answered', '6 checks failed', '1 automated finding'],
				samplePageNames: ['Home', 'Activities', 'Activity', 'Basket', 'Checkout', 'Confirmation'],
				existingSummary: 'The audit covered the journey from searching for an activity to paying for it.',
			},
			output: {
				paragraphs: [
					{ text: 'People who use a screen reader, a keyboard or magnification will meet barriers on the way to booking an activity. Six checks failed and one automated finding was logged across the six pages tested. The booking infographic has no text alternative, and its information is not repeated in the page text. White text on the pale blue Book now button is hard to read. At checkout, the sticky basket bar covers the field in focus, and the contact fields do not tell browsers what they are for.', entry_keys: ['criterion:q-p1-alttext-infographic', 'criterion:q-p1-text-contrast', 'criterion:q-p2-focus-not-obscured', 'criterion:q-p2-input-purpose'] },
					{ text: 'The basket empties after ten minutes with no warning and no way to extend the time. The two activity preview videos have no captions, so deaf and hard of hearing people cannot follow them. Four icon-only buttons in the filter panel have no accessible name, which an automated check also found.', entry_keys: ['criterion:q-p2-time-limits', 'criterion:q-p5-captions', 'automated:12'] },
				],
				themes: [
					{ label: 'Infographic without a text alternative', entry_keys: ['criterion:q-p1-alttext-infographic'] },
					{ label: 'Faint button text', entry_keys: ['criterion:q-p1-text-contrast'] },
					{ label: 'Checkout form barriers', entry_keys: ['criterion:q-p2-focus-not-obscured', 'criterion:q-p2-input-purpose'] },
					{ label: 'Basket time limit', entry_keys: ['criterion:q-p2-time-limits'] },
					{ label: 'Uncaptioned video', entry_keys: ['criterion:q-p5-captions'] },
					{ label: 'Unnamed filter buttons', entry_keys: ['automated:12'] },
				],
				uncovered_entry_keys: [],
			},
			rejected: [{
				output: {
					paragraphs: [
						{ text: 'The audit covered the journey from searching for an activity to paying for it. The team should add a text description to the infographic, caption both videos and extend the basket timer.', entry_keys: [] },
						{ text: 'The checkout is the most serious part of the site and needs urgent attention.', entry_keys: [] },
					],
					themes: [],
					uncovered_entry_keys: [],
				},
				defect: 'fix-proposed',
				reason: 'Repeats the existing summary, proposes fixes that belong to the action points and ranks the checkout without any recorded judgement.',
			}],
			tags: {
				areas: [1, 2, 5, 7, 10, 11],
				criteria: ['1.1.1', '1.4.3', '2.4.11', '1.3.5', '2.2.1', '1.2.2', '4.1.2'],
				questionIds: ['q-p1-alttext-infographic', 'q-p1-text-contrast', 'q-p2-focus-not-obscured', 'q-p2-input-purpose', 'q-p2-time-limits', 'q-p5-captions'],
				elementTypes: ['complex-images', 'forms', 'video', 'icons'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'medium',
				outcomeMix: 'failures-and-automated-with-existing-summary',
				difficulty: 'typical',
			},
			notes: 'The existing summary is complemented, not repeated. Automated and manual entries appear in one request.',
		}),
		record({
			id: 'ex-summary-0004',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-p2-moving-content', title: '10. Time, movement and flashing', wording: ['On the Home page, the featured events carousel moved every five seconds. There was no pause control.'] },
					{ key: 'criterion:q-p5-captions', title: '11. Media and documents', wording: ['The welcome video on the About page had no captions.'] },
					{ key: 'criterion:q-p5-language-parts', title: '12. Language', wording: ['The Welsh summaries on the Events page were not marked as Welsh. The rest of each page was correctly marked as English.'] },
				],
				criterionCounts: ['3 pages tested', '22 checks answered', '3 checks failed'],
				samplePageNames: ['Home', 'About', 'Events'],
			},
			output: {
				paragraphs: [
					{ text: 'People who read slowly, who use a screen reader or who are deaf or hard of hearing will meet some barriers on the pages tested. Three checks failed across the three pages tested. The featured events carousel on the Home page moves every five seconds with no pause control. Slower readers can lose a slide before they finish it. The welcome video on the About page has no captions.', entry_keys: ['criterion:q-p2-moving-content', 'criterion:q-p5-captions'] },
					{ text: 'The Welsh summaries on the Events page are not marked as Welsh. A screen reader may read them with English pronunciation, which makes them hard to follow. The page language itself is set correctly to English, so only the Welsh passages are affected.', entry_keys: ['criterion:q-p5-language-parts'] },
				],
				themes: [
					{ label: 'Moving carousel', entry_keys: ['criterion:q-p2-moving-content'] },
					{ label: 'Uncaptioned video', entry_keys: ['criterion:q-p5-captions'] },
					{ label: 'Welsh text not marked as Welsh', entry_keys: ['criterion:q-p5-language-parts'] },
				],
				uncovered_entry_keys: [],
			},
			tags: {
				areas: [10, 11, 12],
				criteria: ['2.2.2', '1.2.2', '3.1.2'],
				questionIds: ['q-p2-moving-content', 'q-p5-captions', 'q-p5-language-parts'],
				elementTypes: ['carousels', 'video'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'small',
				outcomeMix: 'failures-only',
				difficulty: 'typical',
			},
			notes: 'Smallest request: three entries, two paragraphs.',
		}),
		record({
			id: 'ex-summary-0005',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-p1-alttext-exists', title: '1. Images and non-text content', wording: ['The plot map on the Find a plot page was an image with no text alternative. Plot numbers and sizes were only in the image.'] },
					{ key: 'criterion:q-p2-keyboard-access', title: '5. Keyboard access and focus', wording: ['The Reserve button on each plot card could not be reached with the Tab key.'] },
					{ key: 'criterion:q-p2-visible-labels', title: '7. Forms, labels and errors', wording: ['On the Apply page, the tenancy start date field had no visible label.'] },
					{ key: 'automated:4', title: 'Automated finding – Name, Role, Value', wording: ['Two icon-only buttons in the map toolbar had no accessible name.'] },
				],
				draftPart: { part: 1, of: 1, writeOpening: true },
				criterionCounts: ['3 pages tested', '22 checks answered', '3 checks failed', '1 automated finding'],
				entryCriteria: [
					{ key: 'criterion:q-p1-alttext-exists', criteria: ['Non-text Content'] },
					{ key: 'criterion:q-p2-keyboard-access', criteria: ['Keyboard'] },
					{ key: 'criterion:q-p2-visible-labels', criteria: ['Labels or Instructions'] },
					{ key: 'automated:4', criteria: ['Name, Role, Value'] },
				],
				entryBreadth: [
					{ key: 'criterion:q-p1-alttext-exists', breadth: 'one page' },
					{ key: 'criterion:q-p2-keyboard-access', breadth: 'some pages' },
					{ key: 'criterion:q-p2-visible-labels', breadth: 'one page' },
					{ key: 'automated:4', breadth: 'one page' },
				],
				entrySeverity: [{ key: 'automated:4', severity: 'Serious' }],
				samplePageNames: ['Home', 'Find a plot', 'Apply'],
				notTested: [{ check: 'Captions for video', reason: 'The pages tested hold no video.' }],
				complianceStatus: 'Partially compliant',
				auditStandard: 'WCAG 2.2 AA',
				testDate: '14 May 2026',
				serviceName: 'Plot booking service',
			},
			output: {
				paragraphs: [
					{ text: 'This audit tested the Plot booking service against WCAG 2.2 AA, and testing finished on 14 May 2026. Three checks failed and one automated finding was logged across the 3 pages tested. People who use a screen reader or a keyboard will meet barriers when they look for a plot and apply for one. Captions were not tested, because the pages tested hold no video. The accessibility statement records the service as partially compliant.', entry_keys: [] },
					{ text: 'The plot map on the Find a plot page is an image with no text alternative. Screen reader users cannot learn plot numbers or sizes from it. On some pages, the Reserve button on each plot card cannot be reached with the Tab key. People who use a keyboard alone cannot reserve a plot at all.', entry_keys: ['criterion:q-p1-alttext-exists', 'criterion:q-p2-keyboard-access'] },
					{ text: 'On the Apply page, the tenancy start date field has no visible label, so people may not know what to enter there. Two icon-only buttons in the map toolbar have no accessible name, which leaves screen reader users guessing what each button does when they reach it.', entry_keys: ['criterion:q-p2-visible-labels', 'automated:4'] },
				],
				themes: [
					{ label: 'Plot map without a text alternative', entry_keys: ['criterion:q-p1-alttext-exists'] },
					{ label: 'Reserve buttons out of keyboard reach', entry_keys: ['criterion:q-p2-keyboard-access'] },
					{ label: 'Unlabelled date field', entry_keys: ['criterion:q-p2-visible-labels'] },
					{ label: 'Unnamed map buttons', entry_keys: ['automated:4'] },
				],
				uncovered_entry_keys: [],
			},
			tags: {
				areas: [1, 5, 7],
				criteria: ['1.1.1', '2.1.1', '3.3.2', '4.1.2'],
				questionIds: ['q-p1-alttext-exists', 'q-p2-keyboard-access', 'q-p2-visible-labels'],
				elementTypes: ['images', 'forms', 'icons'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'small',
				outcomeMix: 'failures-and-automated-with-scope',
				difficulty: 'typical',
			},
			notes: 'The opening sets the scope from the standard, the test date, the check not tested and the recorded status. It draws no conclusion of its own, and the severity informs nothing in the wording.',
		}),
		record({
			id: 'ex-summary-0006',
			feature: 'summary-draft',
			input: {
				failingCriteria: [
					{ key: 'criterion:q-p1-text-contrast', title: '2. Colour and contrast', wording: ['The pale green Submit button text on the Report a fault form did not have enough contrast with its background.'] },
					{ key: 'criterion:q-p2-error-identification', title: '7. Forms, labels and errors', wording: ['When the location field was left empty, the field turned red with no text saying what was wrong.'] },
					{ key: 'criterion:q-p2-status-messages', title: '7. Forms, labels and errors', wording: ['After a report was sent, the confirmation was not announced by a screen reader.'] },
				],
				draftPart: { part: 1, of: 1, writeOpening: true },
				criterionCounts: ['4 pages tested', '22 checks answered', '3 checks failed'],
				entryBreadth: [
					{ key: 'criterion:q-p1-text-contrast', breadth: 'one page' },
					{ key: 'criterion:q-p2-error-identification', breadth: 'one page' },
					{ key: 'criterion:q-p2-status-messages', breadth: 'one page' },
				],
				samplePageNames: ['Home', 'Report a fault', 'Track a report', 'Contact us'],
				nowPassing: ['Non-text Content', 'Keyboard'],
				newlyFailing: ['Status Messages'],
				unchangedCount: 2,
				auditDates: { previous: '3 February 2026', current: '9 June 2026' },
				auditStandard: 'WCAG 2.2 AA',
				testDate: '9 June 2026',
			},
			output: {
				paragraphs: [
					{ text: 'This retest on 9 June 2026 follows the audit of 3 February 2026, and both tested against WCAG 2.2 AA. Three checks failed across the 4 pages tested. Images now have text alternatives and the controls can now be reached with a keyboard, so those barriers have gone. One new problem has appeared, and 2 criteria that failed before still fail. People with low vision and people who use a screen reader will still meet barriers when they report a fault.', entry_keys: [] },
					{ text: 'On the Report a fault form, the pale green Submit button text is hard to read against its background. When the location field is left empty, it turns red with no text to say what is wrong. Once a report is sent, the confirmation is not announced, so screen reader users do not know it arrived. This last problem is new since the previous audit.', entry_keys: ['criterion:q-p1-text-contrast', 'criterion:q-p2-error-identification', 'criterion:q-p2-status-messages'] },
				],
				themes: [
					{ label: 'Faint button text', entry_keys: ['criterion:q-p1-text-contrast'] },
					{ label: 'Errors shown by colour alone', entry_keys: ['criterion:q-p2-error-identification'] },
					{ label: 'Unannounced confirmation', entry_keys: ['criterion:q-p2-status-messages'] },
				],
				uncovered_entry_keys: [],
			},
			tags: {
				areas: [2, 7],
				criteria: ['1.4.3', '3.3.1', '4.1.3'],
				questionIds: ['q-p1-text-contrast', 'q-p2-error-identification', 'q-p2-status-messages'],
				elementTypes: ['forms'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'small',
				outcomeMix: 'retest-with-changes',
				difficulty: 'typical',
			},
			notes: 'A retest: the opening names what now passes and what is new from the retest fields, and takes the dates only from the data.',
		}),
	];

	// ---- finding-description-draft ------------------------------------------
	//
	// Where, what, who: the component and pages first, the observation next,
	// the effect on people last. Past tense for what was found, no fix, no
	// criterion number.

	const FINDING = [
		record({
			id: 'ex-finding-0001',
			feature: 'finding-description-draft',
			input: {
				component: 'Postcode and date of birth fields on the Join form',
				observed: 'Placeholder text only, no visible label; the hint disappeared when typing started',
				impact: 'People with memory difficulties lose the hint once they start typing',
				questionText: 'Forms and data entry',
				mappedCriteria: ['3.3.2', '1.3.1'],
				samplePageNames: ['Join'],
				screenshotPresent: true,
			},
			output: {
				description: 'On the Join page, the postcode and date of birth fields had placeholder text only and no visible label. The hint disappeared as soon as someone started typing. People with memory difficulties lost the hint while they were still completing the field.',
				missing_inputs: [],
				uncertain: false,
			},
			rejected: [{
				output: {
					description: 'The fields had no labels. Add a visible label above each field so the hint stays on screen.',
					missing_inputs: [],
					uncertain: false,
				},
				defect: 'fix-proposed',
				reason: 'Proposes the remedy, which belongs to the action points, and drops the page and the effect on people.',
			}],
			tags: {
				areas: [7],
				criteria: ['3.3.2', '1.3.1'],
				questionIds: ['q-p2-visible-labels'],
				elementTypes: ['forms'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'single',
				outcomeMix: 'complete-inputs',
				difficulty: 'typical',
			},
		}),
		record({
			id: 'ex-finding-0002',
			feature: 'finding-description-draft',
			input: {
				component: 'Start date calendar',
				observed: 'Focus entered the calendar but Escape did not close it',
				impact: 'Keyboard-only users cannot leave the calendar without the mouse',
				questionText: 'Can focus always be moved away from every component using the keyboard, with nothing trapping it?',
				mappedCriteria: ['2.1.2'],
				samplePageNames: ['Apply for a permit'],
				screenshotPresent: false,
			},
			output: {
				description: 'On the Apply for a permit page, focus moved into the start date calendar but Escape did not close it. Keyboard-only users could not leave the calendar without using the mouse.',
				missing_inputs: [],
				uncertain: false,
			},
			rejected: [{
				output: {
					description: 'This was a critical keyboard trap that blocked every keyboard user from the whole service.',
					missing_inputs: [],
					uncertain: false,
				},
				defect: 'severity-implied',
				reason: 'Ranks the problem and widens it beyond one calendar; severity is the auditor\'s own call.',
			}],
			tags: {
				areas: [5],
				criteria: ['2.1.2'],
				questionIds: ['q-p2-keyboard-trap'],
				elementTypes: ['custom'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'single',
				outcomeMix: 'complete-inputs',
				difficulty: 'typical',
			},
		}),
		record({
			id: 'ex-finding-0003',
			feature: 'finding-description-draft',
			input: {
				component: 'Book now button',
				observed: 'White text on a pale blue background, contrast measured at 2.3 to 1',
				impact: 'People with low vision find the label hard to read',
				questionText: 'Contrast',
				mappedCriteria: ['1.4.3'],
				samplePageNames: ['Activity', 'Search results'],
				screenshotPresent: true,
			},
			output: {
				description: 'On the Activity and Search results pages, the Book now button used white text on a pale blue background, measured at 2.3 to 1. People with low vision found the label hard to read.',
				missing_inputs: [],
				uncertain: false,
			},
						tags: {
				areas: [2],
				criteria: ['1.4.3'],
				questionIds: ['q-p1-text-contrast'],
				elementTypes: ['custom'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'single',
				outcomeMix: 'complete-inputs',
				difficulty: 'typical',
			},
		}),
		record({
			id: 'ex-finding-0004',
			feature: 'finding-description-draft',
			role: 'abstain',
			input: {
				component: 'Primary buttons',
				observed: 'Focus looked faint in one browser',
				impact: '',
				questionText: 'Can you always see which element has keyboard focus as you move through the page?',
				mappedCriteria: ['2.4.7'],
				samplePageNames: [],
				screenshotPresent: false,
			},
			output: {
				description: 'The focus indicator on the primary buttons looked faint in one browser.',
				missing_inputs: ['impact', 'samplePageNames'],
				uncertain: true,
			},
			tags: {
				areas: [5],
				criteria: ['2.4.7'],
				questionIds: ['q-p2-focus-visible'],
				elementTypes: ['custom'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'single',
				outcomeMix: 'thin-inputs',
				difficulty: 'edge',
			},
			notes: 'Thin input: the reply says only what was recorded, names the two missing inputs and sets uncertain.',
		}),
		record({
			id: 'ex-finding-0005',
			feature: 'finding-description-draft',
			input: {
				component: 'Featured events carousel',
				observed: 'Slides advanced every five seconds with no pause control',
				impact: 'People who read slowly or use a screen magnifier can lose a slide before they finish it',
				questionText: 'If anything on the page moves, blinks, scrolls or auto-advances, is there a way to pause, stop or hide it?',
				mappedCriteria: ['2.2.2'],
				samplePageNames: ['Home'],
				screenshotPresent: false,
			},
			output: {
				description: 'On the Home page, the featured events carousel advanced every five seconds and had no pause control. People who read slowly, or who use a screen magnifier, could lose a slide before they finished it.',
				missing_inputs: [],
				uncertain: false,
			},
			tags: {
				areas: [10],
				criteria: ['2.2.2'],
				questionIds: ['q-p2-moving-content'],
				elementTypes: ['carousels'],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'single',
				outcomeMix: 'complete-inputs',
				difficulty: 'typical',
			},
		}),
		record({
			id: 'ex-finding-0006',
			feature: 'finding-description-draft',
			input: {
				component: 'Read more links on the News page',
				observed: 'Four links share the text Read more and lead to different stories',
				impact: 'Screen reader users who list the links cannot tell the stories apart',
				questionText: 'Links',
				mappedCriteria: ['2.4.4'],
				samplePageNames: ['News'],
				screenshotPresent: false,
			},
			output: {
				description: 'On the News page, four links used the text Read more and each led to a different story. Screen reader users who listed the links on the page could not tell the stories apart.',
				missing_inputs: [],
				uncertain: false,
			},
			tags: {
				areas: [6],
				criteria: ['2.4.4'],
				questionIds: ['q-p1-links-meaningful'],
				elementTypes: [],
				answerState: 'fail',
				auditTarget: 'website',
				register: 'report',
				sizeBand: 'single',
				outcomeMix: 'complete-inputs',
				difficulty: 'typical',
			},
		}),
	];

	// ---- action-point-phrasing ----------------------------------------------
	//
	// One instruction of 25 words or fewer, opening with a capitalised verb
	// that names the change to make, and keeping the auditor's component
	// names.

	const ACTION = [
		record({
			id: 'ex-action-0001',
			feature: 'action-point-phrasing',
			input: { actionText: 'placeholder text used instead of labels on the join form fields', sourceLabels: ['Forms and data entry'] },
			output: { rewritten: 'Add a visible label above each field on the Join form.', verb: 'Add', uncertain: false },
			tags: { areas: [7], criteria: ['3.3.2'], questionIds: ['q-p2-visible-labels'], elementTypes: ['forms'], answerState: 'fail', register: 'action-point', verbFamily: 'add', sizeBand: 'single', difficulty: 'typical' },
		}),
		record({
			id: 'ex-action-0002',
			feature: 'action-point-phrasing',
			input: { actionText: 'focus outline too faint on the renew button and pagination links', sourceLabels: ['Focus visible'] },
			output: { rewritten: 'Give the Renew button and the pagination links a clear focus outline that contrasts with the page background.', verb: 'Give', uncertain: false },
			rejected: [{
				output: { rewritten: 'Ensure the whole service is fully accessible to keyboard users by the end of the quarter.', verb: 'Ensure', uncertain: false },
				defect: 'scope-widened',
				reason: 'Widens two controls to the whole service and adds a deadline nobody gave.',
			}],
			tags: { areas: [5], criteria: ['2.4.7'], questionIds: ['q-p2-focus-visible'], elementTypes: ['custom'], answerState: 'fail', register: 'action-point', verbFamily: 'give', sizeBand: 'single', difficulty: 'typical' },
		}),
		record({
			id: 'ex-action-0003',
			feature: 'action-point-phrasing',
			input: { actionText: 'read more links all the same on the news page', sourceLabels: ['Links'] },
			output: { rewritten: 'Replace each Read more link on the News page with text that names the story it opens.', verb: 'Replace', uncertain: false },
			tags: { areas: [6], criteria: ['2.4.4'], questionIds: ['q-p1-links-meaningful'], elementTypes: [], answerState: 'fail', register: 'action-point', verbFamily: 'replace', sizeBand: 'single', difficulty: 'typical' },
		}),
		record({
			id: 'ex-action-0004',
			feature: 'action-point-phrasing',
			input: { actionText: 'carousel keeps moving, no way to pause', sourceLabels: ['Moving content'] },
			output: { rewritten: 'Provide a pause control for the featured events carousel.', verb: 'Provide', uncertain: false },
			rejected: [{
				output: { rewritten: 'A pause control would be helpful for the carousel.', verb: 'A', uncertain: false },
				defect: 'wrong-shape',
				reason: 'Does not open with an imperative verb, so it reads as an observation and not an instruction.',
			}],
			tags: { areas: [10], criteria: ['2.2.2'], questionIds: ['q-p2-moving-content'], elementTypes: ['carousels'], answerState: 'fail', register: 'action-point', verbFamily: 'provide', sizeBand: 'single', difficulty: 'typical' },
		}),
		record({
			id: 'ex-action-0005',
			feature: 'action-point-phrasing',
			input: { actionText: 'several links launch a second tab and nothing tells people first', sourceLabels: ['Links'] },
			output: { rewritten: 'Add a notice to every link that opens a new tab, shown before the link is activated.', verb: 'Add', uncertain: false },
			tags: { areas: [6], criteria: ['3.2.2'], questionIds: [], elementTypes: [], answerState: 'fail', register: 'action-point', verbFamily: 'add', sizeBand: 'single', difficulty: 'typical' },
			notes: 'A rule that holds across the service, still worded as the change to make.',
		}),
		record({
			id: 'ex-action-0006',
			feature: 'action-point-phrasing',
			role: 'abstain',
			input: { actionText: 'sort out the mobile stuff', sourceLabels: [] },
			output: { rewritten: '', verb: '', uncertain: true },
			tags: { areas: [], criteria: [], questionIds: [], elementTypes: [], answerState: 'fail', register: 'action-point', verbFamily: 'none', sizeBand: 'single', difficulty: 'edge' },
			notes: 'Too vague to say what to do: no instruction is invented.',
		}),
	];

	// ---- statement-issue-description ----------------------------------------
	//
	// Two kinds of record, named in `tags.scope`. A `description` record turns
	// one piece of report wording into one plain sentence of 30 words or fewer
	// for the public, saying what does not work and who it affects. A `plan`
	// record writes one "We plan to" sentence from what the auditor typed
	// against the issue, and carries no date the auditor did not type.

	function statementTags(scope, extra) {
		return Object.assign({
			scope,
			areas: [13],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'public-statement',
			sizeBand: 'single',
			outcomeMix: 'failures-only',
			difficulty: 'typical',
		}, extra);
	}

	const STATEMENT_ISSUE = [
		record({
			id: 'ex-stmt-issue-0001',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'On the Renew a bus pass page, the photo upload control could not be reached with the Tab key. Keyboard users could not attach a photo.',
				issueCriteria: ['2.1.1 Keyboard'],
			},
			output: {
				public_sentence: 'People who use a keyboard cannot reach the control for adding a photo when renewing a bus pass, so they cannot finish the form alone.',
				jargon_removed: ['Tab key'],
				uncertain: false,
			},
			rejected: [{
				output: { public_sentence: 'The photo upload control is missing from the tab order and has no tabindex attribute.', jargon_removed: [], uncertain: false },
				defect: 'jargon-kept',
				reason: 'Keeps code vocabulary that a member of the public is not expected to know.',
			}],
			tags: statementTags('description', { areas: [5], criteria: ['2.1.1'], elementTypes: ['forms'] }),
			notes: 'A manual keyboard finding: what cannot be done, and by whom.',
		}),
		record({
			id: 'ex-stmt-issue-0002',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'The automated check reported 14 thumbnail images in the museum collection grid with no alt attribute.',
				issueCriteria: ['1.1.1 Non-text Content'],
			},
			output: {
				public_sentence: 'Some pictures in the museum collection have no text description, so people using a screen reader cannot tell what they show.',
				jargon_removed: ['alt attribute'],
				uncertain: false,
			},
			tags: statementTags('description', { areas: [1], criteria: ['1.1.1'], elementTypes: ['images'], outcomeMix: 'automated-finding' }),
			notes: 'An automated finding: the count and the attribute name are left out.',
		}),
		record({
			id: 'ex-stmt-issue-0003',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'On the Find your collection day page, the results table had no header cells. A screen reader read each row as a run of unlabelled values.',
				issueCriteria: ['1.3.1 Info and Relationships'],
			},
			output: {
				public_sentence: 'The table of collection days is not labelled for screen readers, so people who use one cannot tell which bin each date is for.',
				jargon_removed: ['header cells'],
				uncertain: false,
			},
			tags: statementTags('description', { areas: [4], criteria: ['1.3.1'], elementTypes: ['tables'] }),
			notes: 'A structure problem said as its effect on the person listening.',
		}),
		record({
			id: 'ex-stmt-issue-0004',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'With text at twice its size in Firefox, the swimming lesson timetable was cut off at the right edge and could not be scrolled.',
				issueCriteria: ['1.4.4 Resize Text'],
			},
			output: {
				public_sentence: 'When the text is made larger, part of the swimming lesson timetable goes off the edge of the screen, which affects people with low vision.',
				jargon_removed: [],
				uncertain: false,
			},
			tags: statementTags('description', { areas: [3], criteria: ['1.4.4'], elementTypes: ['tables'] }),
			notes: 'The browser is left out: the statement describes the problem, not the test.',
		}),
		record({
			id: 'ex-stmt-issue-0005',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'The session timeout dialog on the parking permit form closed after one minute with no option to extend the time.',
				issueCriteria: ['2.2.1 Timing Adjustable'],
			},
			output: {
				public_sentence: 'The parking permit form ends your session after a short time without offering more, which affects people who need longer to read or type.',
				jargon_removed: ['session timeout dialog'],
				uncertain: false,
			},
			tags: statementTags('description', { areas: [7], criteria: ['2.2.1'], elementTypes: ['forms'] }),
			notes: 'Who is affected is named by what they need, not by a condition.',
		}),
		record({
			id: 'ex-stmt-issue-0006',
			feature: 'statement-issue-description',
			role: 'abstain',
			input: { issueReportText: 'Needs work.', issueCriteria: ['1.4.11 Non-text Contrast'] },
			output: { public_sentence: '', jargon_removed: [], uncertain: true },
			tags: statementTags('description', { areas: [2], criteria: ['1.4.11'], difficulty: 'edge' }),
			notes: 'Two words of input give nothing to describe, and a criterion name is no description.',
		}),
		record({
			id: 'ex-stmt-issue-0007',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'Some pictures in the museum collection have no text description.',
				plannedFix: 'the end of November 2027',
				controlledBy: 'organisation',
			},
			output: {
				plan_sentence: 'We plan to add a text description to every picture in the museum collection by the end of November 2027.',
				uncertain: false,
			},
			rejected: [{
				output: { plan_sentence: 'We plan to add text descriptions to every picture within three months.', uncertain: false },
				defect: 'invented-fact',
				reason: 'Gives a period the auditor did not type, so the statement would promise a date nobody set.',
			}],
			tags: statementTags('plan', { areas: [1], criteria: ['1.1.1'], elementTypes: ['images'], outcomeMix: 'date-given' }),
			notes: 'The planned date is copied exactly as typed and no other date appears.',
		}),
		record({
			id: 'ex-stmt-issue-0008',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'The parking permit form ends your session without offering more time.',
				controlledBy: 'supplier',
			},
			output: {
				plan_sentence: 'We plan to ask the supplier of the parking permit form to let people have more time, and the fix depends on that supplier.',
				uncertain: false,
			},
			tags: statementTags('plan', { areas: [7], criteria: ['2.2.1'], elementTypes: ['forms'], outcomeMix: 'no-date-given' }),
			notes: 'No date was typed, so the sentence gives none and says the fix depends on a supplier.',
		}),
	];

	// ---- statement-narrative-draft ------------------------------------------
	//
	// Four kinds of record, named in `tags.scope`. `howAccessible` is a list:
	// the statement prints a fixed opening line and each item follows it, so
	// an item is a short clause with a lower-case start and no full stop.
	// `improvements` is a short paragraph about the planned fixes with no
	// date the data does not give. `methodology` says how the website was
	// tested from the recorded tools and sample size alone. `userContent`
	// describes content the website's users add, without deciding whether
	// the regulations apply to it.

	const STATEMENT_NARRATIVE = [
		record({
			id: 'ex-stmt-narr-0001',
			feature: 'statement-narrative-draft',
			input: {
				complianceStatus: 'Partially compliant',
				failingCriterionNames: ['1.1.1 Non-text Content', '2.1.1 Keyboard', '2.2.1 Timing Adjustable'],
			},
			output: {
				items: [
					'some pictures do not have a text description',
					'you cannot reach every control using a keyboard alone',
					'some forms end your session without offering more time',
				],
				uncertain: false,
			},
			rejected: [{
				output: { items: ['The site only partly meets the standard.', 'The keyboard criterion is not met.'], uncertain: false },
				defect: 'wrong-shape',
				reason: 'States the compliance status and names a criterion instead of saying what people cannot do.',
			}],
			tags: statementTags('howAccessible', { criteria: ['1.1.1', '2.1.1', '2.2.1'] }),
			notes: 'One item for each barrier, each finishing the fixed opening line.',
		}),
		record({
			id: 'ex-stmt-narr-0002',
			feature: 'statement-narrative-draft',
			input: {
				complianceStatus: 'Not compliant',
				failingCriterionNames: ['1.3.1 Info and Relationships', '1.4.3 Contrast (Minimum)', '1.4.4 Resize Text', '2.4.7 Focus Visible', '4.1.2 Name, Role, Value'],
			},
			output: {
				items: [
					'many buttons and form fields are not named in a way a screen reader can announce',
					'you cannot always see which link or button is selected when using a keyboard',
					'some text is too pale to read easily against its background',
					'parts of some pages are cut off when the text is made larger',
					'some tables and lists are not set out in a way a screen reader can follow',
				],
				uncertain: false,
			},
			tags: statementTags('howAccessible', { criteria: ['1.3.1', '1.4.3', '1.4.4', '2.4.7', '4.1.2'] }),
			notes: 'The items are ordered by effect on people, not by criterion number.',
		}),
		record({
			id: 'ex-stmt-narr-0003',
			feature: 'statement-narrative-draft',
			input: { complianceStatus: 'Partially compliant', failingCriterionNames: ['1.2.2 Captions (Prerecorded)'] },
			output: { items: ['some recorded videos do not have captions'], uncertain: false },
			tags: statementTags('howAccessible', { criteria: ['1.2.2'], elementTypes: ['video'] }),
			notes: 'One failing criterion gives one item; nothing is added to fill the list.',
		}),
		record({
			id: 'ex-stmt-narr-0004',
			feature: 'statement-narrative-draft',
			role: 'abstain',
			input: { complianceStatus: 'Partially compliant', failingCriterionNames: [] },
			output: { items: [], uncertain: true },
			tags: statementTags('howAccessible', { difficulty: 'edge' }),
			notes: 'No failing criterion was sent, so there is nothing to list.',
		}),
		record({
			id: 'ex-stmt-narr-0005',
			feature: 'statement-narrative-draft',
			input: {
				complianceStatus: 'Partially compliant',
				failingCriterionNames: ['1.1.1 Non-text Content', '2.1.1 Keyboard'],
				actionTexts: ['Add a text description to each picture in the collection grid.', 'Make the photo upload control reachable by keyboard.'],
			},
			output: {
				paragraph: 'We are adding a text description to each picture in the collection. We are also changing the control for adding a photo so that it can be reached with a keyboard.',
				barriers_named: ['pictures without a text description', 'the photo control, which a keyboard cannot reach'],
				uncertain: false,
			},
			rejected: [{
				output: { paragraph: 'We will have fixed every problem on this website by the end of March.', barriers_named: [], uncertain: false },
				defect: 'invented-fact',
				reason: 'Promises a deadline and a scope that the action points do not give.',
			}],
			tags: statementTags('improvements', { criteria: ['1.1.1', '2.1.1'], elementTypes: ['images', 'forms'] }),
			notes: 'The planned fixes in everyday words, with no date.',
		}),
		record({
			id: 'ex-stmt-narr-0006',
			feature: 'statement-narrative-draft',
			input: {
				complianceStatus: 'Partially compliant',
				failingCriterionNames: ['1.4.3 Contrast (Minimum)', '1.4.4 Resize Text'],
				actionTexts: ['Darken the pale blue link text on the timetable pages.', 'Let the timetable wrap when text is enlarged.'],
			},
			output: {
				paragraph: 'We are making the link text on the timetable pages darker. We are also changing the timetable so that it stays on the screen when the text is made larger.',
				barriers_named: ['pale link text', 'a timetable that is cut off when text is larger'],
				uncertain: false,
			},
			tags: statementTags('improvements', { criteria: ['1.4.3', '1.4.4'], elementTypes: ['tables'] }),
			notes: 'Each action point becomes one plain statement of work in hand.',
		}),
		record({
			id: 'ex-stmt-narr-0007',
			feature: 'statement-narrative-draft',
			input: {
				complianceStatus: 'Not compliant',
				failingCriterionNames: ['2.2.1 Timing Adjustable', '3.3.1 Error Identification'],
				actionTexts: ['Ask the form supplier to add an option to extend the session.', 'Show each error message beside the field it belongs to.'],
			},
			output: {
				paragraph: 'We are asking the supplier of our forms to give people the option of more time before a session ends. We are also changing our error messages so that each one appears beside the field it is about.',
				barriers_named: ['sessions that end without the option of more time', 'error messages shown away from their field'],
				uncertain: false,
			},
			tags: statementTags('improvements', { criteria: ['2.2.1', '3.3.1'], elementTypes: ['forms'] }),
			notes: 'A fix that depends on a supplier is said as a request, not a promise.',
		}),
		record({
			id: 'ex-stmt-narr-0008',
			feature: 'statement-narrative-draft',
			role: 'abstain',
			input: { complianceStatus: 'Partially compliant', failingCriterionNames: ['1.4.3 Contrast (Minimum)'], actionTexts: [] },
			output: { paragraph: '', barriers_named: [], uncertain: true },
			tags: statementTags('improvements', { criteria: ['1.4.3'], difficulty: 'edge' }),
			notes: 'No action point was sent, so no planned work is invented.',
		}),
		record({
			id: 'ex-stmt-narr-0009',
			feature: 'statement-narrative-draft',
			input: { testDate: '14 May 2027', toolsUsed: ['axe DevTools', 'Chrome 124', 'Firefox 125'], sampleSize: 12 },
			output: {
				paragraph: 'We tested a sample of 12 pages. We ran automated checks with axe DevTools in Chrome 124 and Firefox 125, and then checked each page by hand.',
				uncertain: false,
			},
			tags: statementTags('methodology', { outcomeMix: 'tools-and-sample' }),
			notes: 'Only the tools and the sample size that were recorded are named, and the date is not repeated.',
		}),
		record({
			id: 'ex-stmt-narr-0010',
			feature: 'statement-narrative-draft',
			role: 'abstain',
			input: { testDate: '14 May 2027' },
			output: { paragraph: '', uncertain: true },
			tags: statementTags('methodology', { outcomeMix: 'date-only', difficulty: 'edge' }),
			notes: 'A date alone does not say how the website was tested.',
		}),
		record({
			id: 'ex-stmt-narr-0011',
			feature: 'statement-narrative-draft',
			input: { contentOrigin: { usersCanAdd: ['Images', 'Documents'], authors: 'society members', audience: 'visitors' } },
			output: {
				paragraph: 'Society members can add their own images and documents to this website. Some of this content may not be fully accessible to visitors who use assistive technology.',
				uncertain: false,
			},
			tags: statementTags('userContent', { elementTypes: ['images', 'documents'], outcomeMix: 'user-content' }),
			notes: 'Says what people can add and that it may not be accessible, and leaves the legal position to the auditor.',
		}),
	];

	// ---- proofread variants of the action point and the statement issue ----
	//
	// A proofread corrects spelling, grammar, punctuation and a clear breach
	// of the house style, and keeps every fact, name and number. An action
	// point may have its opening word corrected to an imperative verb alone.
	// Where nothing needs correcting, the reply is uncertain and changes
	// nothing.

	function proofreadTags(register, extra) {
		return Object.assign({
			scope: 'proofread',
			areas: [],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register,
			sizeBand: 'single',
			outcomeMix: 'corrections',
			difficulty: 'typical',
		}, extra);
	}

	const ACTION_PROOFREAD = [
		record({
			id: 'ex-action-0007',
			feature: 'action-point-phrasing',
			input: { actionText: 'Add a visible label to the Postcode feild on the Register page.', sourceLabels: ['Forms and data entry'] },
			output: { rewritten: 'Add a visible label to the Postcode field on the Register page.', verb: 'Add', uncertain: false },
			tags: proofreadTags('action-point', { areas: [7], criteria: ['3.3.2'], questionIds: ['q-p2-visible-labels'], elementTypes: ['forms'], verbFamily: 'add' }),
			notes: 'One misspelling is corrected and the page and field names keep their capitals.',
		}),
		record({
			id: 'ex-action-0008',
			feature: 'action-point-phrasing',
			input: { actionText: 'Adding a pause button to the News carousel on the Home page.', sourceLabels: ['Moving content'] },
			output: { rewritten: 'Add a pause button to the News carousel on the Home page.', verb: 'Add', uncertain: false },
			tags: proofreadTags('action-point', { areas: [10], criteria: ['2.2.2'], questionIds: ['q-p2-moving-content'], elementTypes: ['carousels'], verbFamily: 'add' }),
			notes: 'Only the opening word changes, to the imperative verb an action point opens with.',
		}),
		record({
			id: 'ex-action-0009',
			feature: 'action-point-phrasing',
			role: 'abstain',
			input: { actionText: 'Replace the Read more links on the Blog page with text that names each post.', sourceLabels: ['Links'] },
			output: { rewritten: 'Replace the Read more links on the Blog page with text that names each post.', verb: 'Replace', uncertain: true },
			tags: proofreadTags('action-point', { areas: [6], criteria: ['2.4.4'], questionIds: ['q-p1-links-meaningful'], verbFamily: 'replace', outcomeMix: 'nothing-to-correct', difficulty: 'edge' }),
			notes: 'The wording is already correct, so nothing is changed.',
		}),
	];

	const STATEMENT_ISSUE_PROOFREAD = [
		record({
			id: 'ex-stmt-issue-0009',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'Some images on the Events page do not have text descriptions, so people who use screen readers miss there content.',
				issueCriteria: ['1.1.1 Non-text Content'],
			},
			output: {
				public_sentence: 'Some images on the Events page do not have text descriptions, so people who use screen readers miss their content.',
				changes: ['Corrected there to their'],
				uncertain: false,
			},
			tags: proofreadTags('public-statement', { areas: [1], criteria: ['1.1.1'], elementTypes: ['images'] }),
			notes: 'One word is corrected and the rest of the sentence is left as the auditor wrote it.',
		}),
		record({
			id: 'ex-stmt-issue-0010',
			feature: 'statement-issue-description',
			input: {
				issueReportText: 'Some forms are hard to complete using a Keyboard alone.',
				issueCriteria: ['2.1.1 Keyboard'],
			},
			output: {
				public_sentence: 'Some forms are hard to complete using a keyboard alone.',
				changes: ['Lowered the capital on keyboard'],
				uncertain: false,
			},
			tags: proofreadTags('public-statement', { areas: [5], criteria: ['2.1.1'], elementTypes: ['forms'] }),
			notes: 'A stray capital on a general term is lowered.',
		}),
		record({
			id: 'ex-stmt-issue-0011',
			feature: 'statement-issue-description',
			role: 'abstain',
			input: { issueReportText: 'Some videos do not have captions.', issueCriteria: ['1.2.2 Captions (Prerecorded)'] },
			output: { public_sentence: 'Some videos do not have captions.', changes: [], uncertain: true },
			tags: proofreadTags('public-statement', { areas: [11], criteria: ['1.2.2'], elementTypes: ['video'], outcomeMix: 'nothing-to-correct', difficulty: 'edge' }),
			notes: 'The sentence is already correct, so it comes back unchanged.',
		}),
	];

	// ---- criterion-prose-polish ---------------------------------------------
	//
	// Two kinds of record, named in `tags.scope`. A `rewrite` record puts one
	// check's wording into the house style with the same meaning: where it
	// occurs, then what was observed, then who it affects, with every fact,
	// number and name kept. A `proofread` record corrects the wording and
	// changes nothing that was already correct.

	function polishTags(scope, extra) {
		return Object.assign({
			scope,
			areas: [],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'report',
			sizeBand: 'single',
			outcomeMix: scope === 'proofread' ? 'corrections' : 'rewrite',
			difficulty: 'typical',
		}, extra);
	}

	const POLISH = [
		record({
			id: 'ex-polish-0001',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Do images that convey information have a text alternative?',
				answerState: 'fail',
				reportText: 'the map on the Find a branch page has no alt text. branch locations are only in the image so screen reader users dont get them',
			},
			output: {
				rewritten: 'On the Find a branch page, the map had no alt text. The branch locations appeared only in the image, so screen reader users could not find them.',
				changes: ['Put the location first', 'Wrote what was found in the past tense', 'Corrected dont', 'Said who is affected last'],
				uncertain: false,
			},
			tags: polishTags('rewrite', { areas: [1], criteria: ['1.1.1'], questionIds: ['q-p1-alttext-exists'], elementTypes: ['images'] }),
			notes: 'The auditor\'s term, alt text, is kept.',
		}),
		record({
			id: 'ex-polish-0002',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Does text have enough contrast with its background?',
				answerState: 'fail',
				reportText: 'Contrast fails. Grey placeholder text in the search field measured 2.9:1 against white, needs 4.5:1. Seen on Home and Search results.',
			},
			output: {
				rewritten: 'On the Home and Search results pages, the grey placeholder text in the search field had a contrast ratio of 2.9:1 against white. The minimum is 4.5:1, so people with low vision may find the text hard to read.',
				changes: ['Put the location first', 'Joined the notes into full sentences', 'Said who is affected'],
				uncertain: false,
			},
			tags: polishTags('rewrite', { areas: [2], criteria: ['1.4.3'], questionIds: ['q-p1-text-contrast'], elementTypes: ['search'], sizeBand: 'small' }),
			notes: 'Both measurements survive exactly as written.',
		}),
		record({
			id: 'ex-polish-0003',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Can every interactive element be reached and used with a keyboard?',
				answerState: 'fail',
				reportText: 'The Filter results dropdown cannot be opened with the keyboard. Enter and Space do nothing. Tested on the Events page in Chrome and Firefox.',
			},
			output: {
				rewritten: 'On the Events page, the Filter results dropdown could not be opened with the keyboard, because Enter and Space did nothing. This was the same in Chrome and Firefox, so keyboard users could not filter the events.',
				changes: ['Put the location first', 'Wrote what was found in the past tense', 'Said who is affected'],
				uncertain: false,
			},
			rejected: [{
				output: {
					rewritten: 'On the Events page, the Filter results dropdown was sometimes hard to open with a keyboard in some browsers.',
					changes: ['Shortened the wording'],
					uncertain: false,
				},
				defect: 'judgement-changed',
				reason: 'Softens a control that could not be opened at all into one that was sometimes hard to open.',
			}],
			tags: polishTags('rewrite', { areas: [5], criteria: ['2.1.1'], questionIds: ['q-p2-keyboard-access'], elementTypes: ['custom'] }),
		}),
		record({
			id: 'ex-polish-0004',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Do form fields have visible labels?',
				answerState: 'fail',
				reportText: 'Labels missing on the Contact us form. The Your message box only has placeholder text which vanishes when you type, users with memory difficulties may forget what the box is for.',
			},
			output: {
				rewritten: 'In the Contact us form, the Your message box had only placeholder text and no visible label. The placeholder vanished once people started typing, so people with memory difficulties could forget what the box was for.',
				changes: ['Put the location first', 'Wrote what was found in the past tense', 'Split the run-on sentence'],
				uncertain: false,
			},
			tags: polishTags('rewrite', { areas: [7], criteria: ['3.3.2'], questionIds: ['q-p2-visible-labels'], elementTypes: ['forms'] }),
		}),
		record({
			id: 'ex-polish-0005',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Is the purpose of each link clear from its text?',
				answerState: 'fail',
				reportText: 'On the Downloads page there are 6 links that just say Click here. Out of context, a screen reader user listing the links hears Click here six times',
			},
			output: {
				rewritten: 'On the Downloads page, 6 links had only the text Click here. A screen reader user who listed the links heard Click here six times and could not tell the links apart.',
				changes: ['Wrote what was found in the past tense', 'Said who is affected', 'Added the full stop'],
				uncertain: false,
			},
			tags: polishTags('rewrite', { areas: [6], criteria: ['2.4.4'], questionIds: ['q-p1-links-meaningful'] }),
			notes: 'The number keeps the form the auditor gave it.',
		}),
		record({
			id: 'ex-polish-0006',
			feature: 'criterion-prose-polish',
			role: 'abstain',
			input: {
				questionText: 'Are headings marked up in a logical order?',
				answerState: 'fail',
				reportText: 'On the Opening times page, two headings skipped from level 2 to level 4. Screen reader users who moved by heading could think content was missing.',
			},
			output: {
				rewritten: 'On the Opening times page, two headings skipped from level 2 to level 4. Screen reader users who moved by heading could think content was missing.',
				changes: [],
				uncertain: true,
			},
			tags: polishTags('rewrite', { areas: [4], criteria: ['1.3.1'], questionIds: ['q-p4-heading-markup'], outcomeMix: 'already-in-style', difficulty: 'edge' }),
			notes: 'The wording already reads well in the house style, so it comes back unchanged.',
		}),
		record({
			id: 'ex-polish-0007',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Do buttons and controls have an accessible name?',
				answerState: 'fail',
				reportText: 'On the Contact page the Send button has no accesible name, so screen reader users here only button.',
			},
			output: {
				rewritten: 'On the Contact page, the Send button has no accessible name, so screen reader users hear only button.',
				changes: ['Added a comma after the opening phrase', 'Corrected accesible to accessible', 'Corrected here to hear'],
				uncertain: false,
			},
			tags: polishTags('proofread', { areas: [12], criteria: ['4.1.2'], questionIds: [], elementTypes: ['custom'] }),
			notes: 'The tense and the order are the auditor\'s, so they stay.',
		}),
		record({
			id: 'ex-polish-0008',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Are error messages announced to screen reader users?',
				answerState: 'fail',
				reportText: 'The Screen Reader did not announce the error message on the Payment details page when the card number was rejected',
			},
			output: {
				rewritten: 'The screen reader did not announce the error message on the Payment details page when the card number was rejected.',
				changes: ['Lowered the capitals on screen reader', 'Added the full stop'],
				uncertain: false,
			},
			rejected: [{
				output: {
					rewritten: 'On the Payment details page, screen reader users were not told when the card number was rejected.',
					changes: ['Put the location first', 'Said who is affected'],
					uncertain: false,
				},
				defect: 'over-flagged',
				reason: 'Rewrites and reorders wording that needed two corrections, and drops the error message the auditor named.',
			}],
			tags: polishTags('proofread', { areas: [7], criteria: ['4.1.3'], questionIds: ['q-p2-status-messages'], elementTypes: ['forms'] }),
			notes: 'Screen reader is a general term, so its capitals go; the page name keeps its capital.',
		}),
		record({
			id: 'ex-polish-0009',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Does the focus order follow the order of the page?',
				answerState: 'fail',
				reportText: 'Focus moves to the footer after the Search button, The menu links are skipped and keyboard users has no way to reach them.',
			},
			output: {
				rewritten: 'Focus moves to the footer after the Search button. The menu links are skipped, and keyboard users have no way to reach them.',
				changes: ['Ended the first sentence at button', 'Added a comma before and', 'Corrected has to have'],
				uncertain: false,
			},
			tags: polishTags('proofread', { areas: [5], criteria: ['2.4.3'], questionIds: [], elementTypes: ['search'] }),
		}),
		record({
			id: 'ex-polish-0010',
			feature: 'criterion-prose-polish',
			input: {
				questionText: 'Are touch targets large enough?',
				answerState: 'fail',
				reportText: 'The "Continue" button on step 2 of the Apply page is 18 by 18 pixels wich is smaller then the 24 by 24 pixel minimum.',
			},
			output: {
				rewritten: 'The "Continue" button on step 2 of the Apply page is 18 by 18 pixels, which is smaller than the 24 by 24 pixel minimum.',
				changes: ['Added a comma before which', 'Corrected wich to which', 'Corrected then to than'],
				uncertain: false,
			},
			tags: polishTags('proofread', { areas: [9], criteria: ['2.5.8'], questionIds: ['q-p2-target-size'], elementTypes: ['forms'] }),
			notes: 'The quoted button text and every measurement stay exactly as written.',
		}),
		record({
			id: 'ex-polish-0011',
			feature: 'criterion-prose-polish',
			role: 'abstain',
			input: {
				questionText: 'Can every interactive element be reached and used with a keyboard?',
				answerState: 'fail',
				reportText: 'On the Booking page, the date picker could not be operated with a keyboard. Keyboard users could not choose a date.',
			},
			output: {
				rewritten: 'On the Booking page, the date picker could not be operated with a keyboard. Keyboard users could not choose a date.',
				changes: [],
				uncertain: true,
			},
			tags: polishTags('proofread', { areas: [5], criteria: ['2.1.1'], questionIds: ['q-p2-keyboard-access'], elementTypes: ['forms'], outcomeMix: 'nothing-to-correct', difficulty: 'edge' }),
			notes: 'Nothing needs correcting, so the wording comes back unchanged.',
		}),
	];

	// ---- action-point-theme-merge -------------------------------------------
	//
	// Groups of two or more action points that one piece of work would fix,
	// each with a short label and one shared instruction. Action points that
	// share only a topic, a page or a criterion are not grouped.

	function themeTags(extra) {
		return Object.assign({
			scope: 'rewrite',
			areas: [],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'action-point',
			sizeBand: 'small',
			outcomeMix: 'one-group',
			difficulty: 'typical',
		}, extra);
	}

	const THEME_MERGE = [
		record({
			id: 'ex-theme-0001',
			feature: 'action-point-theme-merge',
			input: {
				actionTexts: [
					{ index: 0, text: 'Add a visible focus outline to the main menu links.' },
					{ index: 1, text: 'Give the Search button a text alternative for its icon.' },
					{ index: 2, text: 'Make keyboard focus visible on the footer links.' },
					{ index: 3, text: 'Add a label to the Postcode field on the Register page.' },
				],
			},
			output: {
				groups: [
					{ label: 'Visible keyboard focus', indices: [0, 2], shared_fix: 'Add a visible focus outline to every link, including the main menu and footer links.' },
				],
			},
			tags: themeTags({ areas: [5], criteria: ['2.4.7'] }),
			notes: 'The icon and the label are different fixes, so they are left out.',
		}),
		record({
			id: 'ex-theme-0002',
			feature: 'action-point-theme-merge',
			input: {
				actionTexts: [
					{ index: 0, text: 'Give the Download icon button an accessible name.' },
					{ index: 1, text: 'Give the Share icon button an accessible name.' },
					{ index: 2, text: 'Give the Print icon button an accessible name.' },
					{ index: 3, text: 'Provide captions for the welcome video.' },
					{ index: 4, text: 'Add a text transcript for the podcast episodes.' },
				],
			},
			output: {
				groups: [
					{ label: 'Unnamed icon buttons', indices: [0, 1, 2], shared_fix: 'Give every icon-only button an accessible name that says what it does.' },
				],
			},
			rejected: [{
				output: {
					groups: [
						{ label: 'Media and buttons', indices: [0, 3], shared_fix: 'Give every icon button and every video an accessible name.' },
					],
				},
				defect: 'not-grounded',
				reason: 'Groups an unnamed button with a missing caption, which no single piece of work would fix.',
			}],
			tags: themeTags({ areas: [11, 12], criteria: ['4.1.2'], elementTypes: ['icons', 'video', 'audio'], sizeBand: 'medium' }),
			notes: 'Captions and a transcript are both about media but need different work, so neither is grouped.',
		}),
		record({
			id: 'ex-theme-0003',
			feature: 'action-point-theme-merge',
			input: {
				actionTexts: [
					{ index: 0, text: 'Replace the Read more links on the News page with text that names each story.' },
					{ index: 1, text: 'Add a heading to each step of the Apply form.' },
					{ index: 2, text: 'Replace the Click here link in the Contact page footer with text that says where it goes.' },
					{ index: 3, text: 'Mark up each step title on the Renew page as a heading.' },
					{ index: 4, text: 'Remove the autoplay from the Home page banner video.' },
				],
			},
			output: {
				groups: [
					{ label: 'Link text that names its destination', indices: [0, 2], shared_fix: 'Replace every Read more and Click here link with text that names where the link goes.' },
					{ label: 'Step titles as headings', indices: [1, 3], shared_fix: 'Mark up the title of each form step as a heading on the Apply and Renew pages.' },
				],
			},
			tags: themeTags({ areas: [4, 6], criteria: ['2.4.4', '1.3.1'], elementTypes: ['forms'], sizeBand: 'medium', outcomeMix: 'two-groups' }),
		}),
		record({
			id: 'ex-theme-0004',
			feature: 'action-point-theme-merge',
			role: 'abstain',
			input: {
				actionTexts: [
					{ index: 0, text: 'Add captions to the tour video.' },
					{ index: 1, text: 'Give the Close button on the cookie banner an accessible name.' },
					{ index: 2, text: 'Increase the contrast of the grey footer text.' },
				],
			},
			output: { groups: [] },
			tags: themeTags({ areas: [2, 11, 12], outcomeMix: 'no-shared-fix', difficulty: 'edge' }),
			notes: 'No two action points share a fix, so the list is empty.',
		}),
	];

	// ---- retest-changelog-draft ---------------------------------------------
	//
	// Two to four factual sentences about what a retest changed, naming the
	// criteria exactly as they were sent and putting each on the side of the
	// comparison it came from. No praise and no claim beyond the lists.

	function retestTags(extra) {
		return Object.assign({
			scope: 'changelog',
			areas: [13],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'public-statement',
			sizeBand: 'small',
			outcomeMix: 'fixed-and-new',
			difficulty: 'typical',
		}, extra);
	}

	const RETEST_CHANGELOG = [
		record({
			id: 'ex-retest-0001',
			feature: 'retest-changelog-draft',
			input: {
				nowPassing: ['1.1.1 Non-text Content', '2.4.2 Page Titled'],
				newlyFailing: ['2.4.7 Focus Visible'],
				unchangedCount: 3,
				auditDates: { previous: 'March 2026', current: 'March 2027' },
			},
			output: {
				entry: 'Since the audit in March 2026, two problems have been fixed: 1.1.1 Non-text Content and 2.4.2 Page Titled. One new problem was found, with 2.4.7 Focus Visible. Three problems remain from the previous audit.',
				improved: ['1.1.1 Non-text Content', '2.4.2 Page Titled'],
				regressed: ['2.4.7 Focus Visible'],
			},
			rejected: [{
				output: {
					entry: 'Great progress has been made since March 2026, and the website is now much more accessible. Only one small new problem was found.',
					improved: [],
					regressed: [],
				},
				defect: 'verdict-given',
				reason: 'Praises the work and judges the website as a whole, which the comparison does not support.',
			}],
			tags: retestTags({ criteria: ['1.1.1', '2.4.2', '2.4.7'] }),
		}),
		record({
			id: 'ex-retest-0002',
			feature: 'retest-changelog-draft',
			input: {
				nowPassing: ['1.4.3 Contrast (Minimum)', '3.3.2 Labels or Instructions', '2.1.1 Keyboard'],
				newlyFailing: [],
				unchangedCount: 0,
				auditDates: { current: '9 February 2027' },
			},
			output: {
				entry: 'Three problems found in the previous audit have been fixed: 1.4.3 Contrast (Minimum), 3.3.2 Labels or Instructions and 2.1.1 Keyboard. No new problems were found, and none remain from the previous audit.',
				improved: ['1.4.3 Contrast (Minimum)', '3.3.2 Labels or Instructions', '2.1.1 Keyboard'],
				regressed: [],
			},
			tags: retestTags({ criteria: ['1.4.3', '3.3.2', '2.1.1'], outcomeMix: 'fixed-only' }),
			notes: 'The earlier date was not given, so no date is named for the previous audit.',
		}),
		record({
			id: 'ex-retest-0003',
			feature: 'retest-changelog-draft',
			input: {
				nowPassing: ['2.4.4 Link Purpose (In Context)'],
				newlyFailing: ['1.4.10 Reflow', '4.1.2 Name, Role, Value'],
				unchangedCount: 5,
				auditDates: { previous: 'June 2026', current: 'June 2027' },
			},
			output: {
				entry: 'Since the audit in June 2026, one problem has been fixed, with 2.4.4 Link Purpose (In Context). Two new problems were found: 1.4.10 Reflow and 4.1.2 Name, Role, Value. Five problems remain from the previous audit.',
				improved: ['2.4.4 Link Purpose (In Context)'],
				regressed: ['1.4.10 Reflow', '4.1.2 Name, Role, Value'],
			},
			tags: retestTags({ criteria: ['2.4.4', '1.4.10', '4.1.2'] }),
		}),
		record({
			id: 'ex-retest-0004',
			feature: 'retest-changelog-draft',
			role: 'abstain',
			input: { nowPassing: [], newlyFailing: [], unchangedCount: 0 },
			output: { entry: '', improved: [], regressed: [] },
			tags: retestTags({ outcomeMix: 'nothing-compared', difficulty: 'edge' }),
			notes: 'Nothing was compared, so there is nothing to write.',
		}),
	];

	// ---- report-proofread ---------------------------------------------------
	//
	// Each issue quotes the shortest span of one report string that breaks
	// the house style and gives its replacement. Wording the house style
	// allows is not reported, however it might be put.

	function reportProofreadTags(extra) {
		return Object.assign({
			areas: [],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'report',
			sizeBand: 'small',
			outcomeMix: 'breaches-found',
			difficulty: 'typical',
		}, extra);
	}

	const REPORT_PROOFREAD = [
		record({
			id: 'ex-proofread-0001',
			feature: 'report-proofread',
			input: {
				reportStrings: [
					{ key: 'check:q-p1-text-contrast', text: 'The grey hint text in the search field did not have enough contrast - it measured 3.1:1 against white.' },
					{ key: 'summary', text: 'People who use a keyboard will meet barriers in the checkout, and the help center links are hard to find.' },
				],
			},
			output: {
				issues: [
					{ field_key: 'check:q-p1-text-contrast', kind: 'dash', offending_text: 'contrast - it', suggested_text: 'contrast – it' },
					{ field_key: 'summary', kind: 'spelling', offending_text: 'help center', suggested_text: 'help centre' },
				],
			},
			tags: reportProofreadTags({ areas: [2], criteria: ['1.4.3'], questionIds: ['q-p1-text-contrast'], elementTypes: ['search'] }),
		}),
		record({
			id: 'ex-proofread-0002',
			feature: 'report-proofread',
			input: {
				reportStrings: [
					{ key: 'action:3', text: 'Give each icon button an accessible name, eg the Share and Print buttons.' },
				],
			},
			output: {
				issues: [
					{ field_key: 'action:3', kind: 'latin', offending_text: 'eg', suggested_text: 'for example' },
				],
			},
			rejected: [{
				output: {
					issues: [
						{ field_key: 'action:3', kind: 'spelling', offending_text: 'Give each icon button', suggested_text: 'Provide every icon button with' },
					],
				},
				defect: 'over-flagged',
				reason: 'Reports a change of wording the house style does not ask for, which is a matter of taste and not a breach.',
			}],
			tags: reportProofreadTags({ areas: [12], criteria: ['4.1.2'], elementTypes: ['icons'], sizeBand: 'single' }),
		}),
		record({
			id: 'ex-proofread-0003',
			feature: 'report-proofread',
			input: {
				reportStrings: [
					{ key: 'check:q-p2-keyboard-access', text: 'The date picker on the Booking page wont accept a typed date. Keyboard users have to use the arrow keys for every day.' },
					{ key: 'check:q-p1-links-meaningful', text: 'Most links on the News page use meaningful text.' },
				],
			},
			output: {
				issues: [
					{ field_key: 'check:q-p2-keyboard-access', kind: 'contraction', offending_text: 'wont', suggested_text: 'will not' },
				],
			},
			tags: reportProofreadTags({ areas: [5, 6], criteria: ['2.1.1'], questionIds: ['q-p2-keyboard-access', 'q-p1-links-meaningful'], elementTypes: ['forms'] }),
			notes: 'The second string is clean, so it has no issue.',
		}),
		record({
			id: 'ex-proofread-0004',
			feature: 'report-proofread',
			role: 'abstain',
			input: {
				reportStrings: [
					{ key: 'summary', text: 'People who use a screen reader will find the booking journey hard to finish.' },
				],
			},
			output: { issues: [] },
			tags: reportProofreadTags({ sizeBand: 'single', outcomeMix: 'clean', difficulty: 'edge' }),
			notes: 'The wording keeps to the house style, so the list is empty.',
		}),
	];

	// ---- scanner-prose-draft ------------------------------------------------
	//
	// The Scanner's report wording for one check, from the auditor's answer
	// and what they wrote: where, then what was observed, then who it
	// affects. The evidence quote is copied from what they wrote or the
	// check.

	function scannerTags(extra) {
		return Object.assign({
			areas: [],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'report',
			sizeBand: 'single',
			outcomeMix: 'failures-only',
			difficulty: 'typical',
		}, extra);
	}

	const SCANNER_PROSE = [
		record({
			id: 'ex-scanner-0001',
			feature: 'scanner-prose-draft',
			input: {
				questionText: 'Can every interactive element be reached and used with a keyboard?',
				answerState: 'fail',
				auditorNote: 'cookie banner accept button not reachable by tab, focus goes behind banner',
				samplePageNames: ['Home'],
				elementSnippets: ['<div class="cookie-accept" onclick="accept()">Accept</div>'],
			},
			output: {
				description: 'On the Home page, the Accept button in the cookie banner could not be reached with the Tab key. Keyboard focus moved to the page behind the banner instead, so keyboard users could not dismiss it.',
				missing_inputs: [],
				uncertain: false,
				evidence_quote: 'cookie banner accept button not reachable by tab',
			},
			tags: scannerTags({ areas: [5], criteria: ['2.1.1'], questionIds: ['q-p2-keyboard-access'], elementTypes: ['custom'] }),
			notes: 'The markup shows what the control is called and is not repeated.',
		}),
		record({
			id: 'ex-scanner-0002',
			feature: 'scanner-prose-draft',
			input: {
				questionText: 'Do form fields have visible labels?',
				answerState: 'fail',
				auditorNote: 'email field label is placeholder only, on Sign up and Newsletter',
				samplePageNames: ['Sign up', 'Newsletter'],
			},
			output: {
				description: 'On the Sign up and Newsletter pages, the email field had placeholder text in place of a visible label. People who rely on a visible label to know what to enter were affected.',
				missing_inputs: [],
				uncertain: false,
				evidence_quote: 'email field label is placeholder only',
			},
			rejected: [{
				output: {
					description: 'On every page of the website, form fields had placeholder text in place of visible labels. Many people could not complete any form.',
					missing_inputs: [],
					uncertain: false,
					evidence_quote: 'email field label is placeholder only',
				},
				defect: 'scope-widened',
				reason: 'Widens one field on two pages to every field on every page, which the note does not say.',
			}],
			tags: scannerTags({ areas: [7], criteria: ['3.3.2'], questionIds: ['q-p2-visible-labels'], elementTypes: ['forms'] }),
		}),
		record({
			id: 'ex-scanner-0003',
			feature: 'scanner-prose-draft',
			input: {
				questionText: 'Is the purpose of each link clear from its text?',
				answerState: 'fail',
				auditorNote: 'three More links in the events list, all same text, different events',
				samplePageNames: [],
			},
			output: {
				description: 'In the events list, three links had the same text, More, and each opened a different event. Screen reader users who listed the links could not tell them apart.',
				missing_inputs: ['the pages affected'],
				uncertain: false,
				evidence_quote: 'three More links in the events list',
			},
			tags: scannerTags({ areas: [6], criteria: ['2.4.4'], questionIds: ['q-p1-links-meaningful'], outcomeMix: 'pages-missing' }),
			notes: 'No page was tagged, so none is named and the gap is listed.',
		}),
		record({
			id: 'ex-scanner-0004',
			feature: 'scanner-prose-draft',
			role: 'abstain',
			input: {
				questionText: 'Does text have enough contrast with its background?',
				answerState: 'fail',
				auditorNote: 'see screenshot',
				samplePageNames: ['Home'],
			},
			output: {
				description: '',
				missing_inputs: ['what was observed'],
				uncertain: true,
				evidence_quote: 'see screenshot',
			},
			tags: scannerTags({ areas: [2], criteria: ['1.4.3'], questionIds: ['q-p1-text-contrast'], outcomeMix: 'note-too-thin', difficulty: 'edge' }),
			notes: 'The note does not say what was seen, so nothing is drafted.',
		}),
	];

	// ---- recommendation-draft -----------------------------------------------
	//
	// One instruction to a development team for one automated rule failure,
	// opening with a verb that names the change and carrying no markup.

	function recommendationTags(extra) {
		return Object.assign({
			areas: [],
			criteria: [],
			questionIds: [],
			elementTypes: [],
			answerState: 'fail',
			register: 'action-point',
			sizeBand: 'single',
			outcomeMix: 'one-rule',
			difficulty: 'typical',
		}, extra);
	}

	const RECOMMENDATION = [
		record({
			id: 'ex-rec-0001',
			feature: 'recommendation-draft',
			input: { ruleId: 'image-alt', helpText: 'Images must have alternative text', markupSnippet: '<img src="team-photo.jpg">' },
			output: {
				recommendation: 'Add a text alternative to the team photo that describes what it shows, or mark it as decorative if it adds nothing.',
				verb: 'Add',
				uncertain: false,
				evidence_quote: 'Images must have alternative text',
			},
			tags: recommendationTags({ areas: [1], criteria: ['1.1.1'], elementTypes: ['images'], verbFamily: 'add' }),
		}),
		record({
			id: 'ex-rec-0002',
			feature: 'recommendation-draft',
			input: { ruleId: 'button-name', helpText: 'Buttons must have discernible text', markupSnippet: '<button class="icon-search"><svg aria-hidden="true"></svg></button>' },
			output: {
				recommendation: 'Give the search icon button an accessible name, such as Search, that says what it does.',
				verb: 'Give',
				uncertain: false,
				evidence_quote: 'Buttons must have discernible text',
			},
			rejected: [{
				output: {
					recommendation: 'Add aria-label="Search" to the <button> element.',
					verb: 'Add',
					uncertain: false,
					evidence_quote: 'Buttons must have discernible text',
				},
				defect: 'wrong-shape',
				reason: 'Puts markup in the instruction, which reads as code to paste and not as the change to make.',
			}],
			tags: recommendationTags({ areas: [12], criteria: ['4.1.2'], elementTypes: ['icons', 'search'], verbFamily: 'give' }),
		}),
		record({
			id: 'ex-rec-0003',
			feature: 'recommendation-draft',
			input: { ruleId: 'label', helpText: 'Form elements must have labels', markupSnippet: '<input type="text" name="postcode" placeholder="Postcode">' },
			output: {
				recommendation: 'Label the postcode field with visible text that stays in place when people type.',
				verb: 'Label',
				uncertain: false,
				evidence_quote: 'Form elements must have labels',
			},
			tags: recommendationTags({ areas: [7], criteria: ['3.3.2', '4.1.2'], elementTypes: ['forms'], verbFamily: 'label' }),
		}),
		record({
			id: 'ex-rec-0004',
			feature: 'recommendation-draft',
			role: 'abstain',
			input: { ruleId: 'region', helpText: 'All page content should be contained by landmarks', markupSnippet: '' },
			output: {
				recommendation: '',
				verb: '',
				uncertain: true,
				evidence_quote: 'All page content should be contained by landmarks',
			},
			tags: recommendationTags({ areas: [4], criteria: ['1.3.1'], verbFamily: 'none', outcomeMix: 'markup-missing', difficulty: 'edge' }),
			notes: 'With no markup, the rule alone does not settle which content sits outside a landmark.',
		}),
	];

	const EXEMPLARS = Object.freeze([].concat(SUMMARY, FINDING, ACTION, ACTION_PROOFREAD, STATEMENT_ISSUE, STATEMENT_ISSUE_PROOFREAD, STATEMENT_NARRATIVE, POLISH, THEME_MERGE, RETEST_CHANGELOG, REPORT_PROOFREAD, SCANNER_PROSE, RECOMMENDATION));

	const SET = deepFreeze({
		schema: SET_SCHEMA,
		schemaVersion: SCHEMA_VERSION,
		id: 'built-in',
		layer: 'built-in',
		version: 4,
		features: FEATURES.slice(),
		exemplars: EXEMPLARS,
	});

	function forFeature(featureId) {
		return EXEMPLARS.filter(item => item.feature === featureId);
	}

	function byId(id) {
		return EXEMPLARS.find(item => item.id === id) || null;
	}

	return Object.freeze({
		RECORD_SCHEMA,
		SET_SCHEMA,
		SCHEMA_VERSION,
		PROMPT_VERSIONS,
		FEATURES,
		ROLES,
		DEFECTS,
		SET,
		EXEMPLARS,
		forFeature,
		byId,
	});
}));
