// Shared neutral fixture values for the Workbench AI smokes (pure data, no jsdom).
'use strict';

// An obvious non-secret, so a tracked fixture stays neutral while exercising
// the route a real key travels.
const FIXTURE_KEY = 'sk-not-a-real-key-0000';
const MODEL = 'test-model';

// The shape an OpenAI-compatible service returns for a schema-constrained
// completion: the JSON payload as the assistant's message content.
function chatReply(payload) {
	return {
		choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }],
		usage: { prompt_tokens: 120, completion_tokens: 60 },
	};
}

// One audit fixture for the feature smokes: two sample pages, a failing check
// written up report-ready, a second failing check with structured evidence and
// no wording yet, one automated finding, and one follow-up action.
function sampleAudit(extra = {}) {
	return Object.assign({
		projectDetails: {
			'project-title': 'Customer Portal',
			'project-url': 'https://example.test',
			browsers: ['Chrome'],
			browserVersions: { Chrome: '125' },
			automatedTools: ['axe'],
			contacts: [{ name: 'Digital Accessibility Team', email: 'digital.accessibility@example.test', phone: '', other: '' }],
		},
		samplePages: [
			{ id: 'home', name: 'Home', url: 'https://example.test' },
			{ id: 'search', name: 'Branch search', url: 'https://example.test/search' },
		],
		checklist: {
			'q-p1-alttext-exists': {
				answer: 'no',
				pages: ['home'],
				reportText: 'Images on the home page carry no text alternative, measured at 3.1:1.',
				component: 'the promotional banner',
				observed: 'the banner images have empty alt attributes',
				impact: 'blind users cannot know what the images show',
			},
			'q-p2-keyboard-access': {
				answer: 'no',
				pages: ['search'],
				component: 'the filter chip row',
				observed: 'the filter chips cannot be reached with Tab',
				impact: 'keyboard users cannot narrow the results',
			},
			'q-p1-page-title': { answer: 'yes' },
		},
		findings: [{
			id: 1,
			section: 'p1-automated',
			tool: 'axe',
			description: 'Form fields do not have an associated label.',
			page: 'home',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
		}],
		elementInventory: {},
		followUpItems: [{ text: 'the alt text thing needs sorting', pages: [], sourceRecommendations: [] }],
	}, extra);
}

module.exports = { FIXTURE_KEY, MODEL, chatReply, sampleAudit };
