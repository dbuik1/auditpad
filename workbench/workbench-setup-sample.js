/* Auditpad Workbench – the invented audit behind the sample report in report
   setup.

   A library catalogue that belongs to nobody, tested in two browsers. It
   fills every value a report format can print, so a part the sample shows
   as "to be completed" is one the format leaves open. The pictures are
   drawings of the invented page.

   audit(checklistConfig) returns a fresh audit that answers every check in
   the question bank it is given: the ones below as written, the rest as
   passing. It is only ever composed into the sample; nothing stores it.

   UMD: browser global `WorkbenchSetupSample`, module in Node
   (tests/js/smoke_report_setup.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchSetupSample = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const PICTURES = Object.freeze({
		before: 'data:image/png;base64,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',
		covered: 'data:image/png;base64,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',
		clear: 'data:image/png;base64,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',
	});

	const ANSWERS = () => ({
		'q-p1-alttext-exists': {
			answer: 'no', pages: ['results'], severity: 'serious',
			component: 'Book cover links',
			observed: 'Three book covers in the search results had no text alternative.',
			impact: 'Screen reader users cannot tell which book each cover link opens.',
			recommendation: 'Give each book cover the title of its book as its text alternative.',
		},
		'q-p2-keyboard-access': {
			answer: 'no', pages: ['results'], severity: 'critical',
			component: 'Subject filter',
			observed: 'The subject filter opened with a mouse but not with the keyboard.',
			impact: 'Keyboard users cannot narrow the search results by subject.',
			recommendation: 'Build the subject filter from a button that opens with Enter and Space.',
		},
		'q-p2-focus-visible': {
			answer: 'no', pages: ['account'], severity: 'moderate',
			component: 'Renew buttons',
			observed: 'The Renew buttons showed no outline when they had keyboard focus.',
			impact: 'Keyboard users cannot see which loan they are about to renew.',
			recommendation: 'Show a clear outline on each Renew button when it has focus.',
		},
		'q-p3-resize-200': {
			answer: 'no', pages: ['home'], severity: 'serious',
			component: 'Catalogue search',
			observed: 'At 200% zoom the search button covered the last word in the search field.',
			impact: 'People who zoom in cannot check what they have typed.',
			recommendation: 'Allow the search button to wrap below the field at high zoom.',
			image: PICTURES.covered, screenshotCaption: 'The search button covers the word birds at 200% zoom',
		},
		'q-p3-desktop-custom': {
			answer: 'no', pages: ['home'], severity: 'moderate',
			observed: 'At 200% zoom the search button covered the last word in the search field in Chrome.',
			customisationBeforeImage: PICTURES.before, beforeImageCaption: 'Catalogue search for coastal birds before zooming',
			browserResults: [
				{ browser: 'Chrome', text: 'At 200% zoom the search button covered the word "birds".', image: PICTURES.covered, screenshotCaption: 'Catalogue search in Chrome at 200% zoom' },
				{ browser: 'Firefox', text: 'At 200% zoom the button moved below the field and the full search term stayed visible.', image: PICTURES.clear, screenshotCaption: 'Catalogue search in Firefox at 200% zoom' },
			],
		},
		's-summary-text': { details: 'The catalogue works well with a screen reader and most pages can be used at high zoom. Keyboard users cannot filter search results, and the search button covers part of the search field at 200% zoom.' },
	});

	const PAGES = () => [
		{ id: 'home', name: 'Catalogue search', url: 'https://library.example/catalogue', selectionReason: 'Every catalogue search starts here' },
		{ id: 'results', name: 'Search results', url: 'https://library.example/catalogue/results', selectionReason: 'Holds the filters and the results list' },
		{ id: 'account', name: 'Your loans', url: 'https://library.example/account/loans', selectionReason: 'Readers renew their loans on this page' },
	];

	const DETAILS = () => ({
		'project-title': 'Library catalogue',
		auditTarget: 'website',
		'project-url': 'https://library.example/catalogue',
		'project-summary': 'An online catalogue where readers search for books, reserve them and renew their loans.',
		'tester-name': 'Sample Auditor',
		'tester-department': 'Digital accessibility team',
		'report-version': '1.0',
		'audit-date': '2026-03-12',
		'publication-date': '2026-03-26',
		browsers: ['Chrome', 'Firefox'],
		browserVersions: { Chrome: '146', Firefox: '148' },
		assistiveTech: ['NVDA', 'VoiceOver'],
		automatedTools: ['axe', 'WAVE'],
		automatedAllPagesTested: true,
		technologiesReliedUpon: 'HTML\nCSS\nJavaScript',
		'ios-device': 'iPhone 16, Safari',
		'android-device': 'Pixel 9, Chrome',
		contacts: [{ name: 'Library web team', email: 'web.team@library.example', phone: '', other: '', methods: ['email'] }],
	});

	const FINDINGS = () => [
		{
			id: 1, section: 'p1-automated', tool: 'axe', severity: 'moderate', page: 'account', pages: ['account'],
			description: 'The loan search field has no label.',
			recommendation: 'Add a visible label to the loan search field.',
			wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
		},
		{
			id: 2, section: 'p1-automated', tool: 'WAVE', severity: 'minor', page: 'results', pages: ['results'],
			description: 'The results page skips from a level 2 heading to a level 4 heading.',
			recommendation: 'Make the second heading a level 3 heading.',
			wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships',
			wcagCriteria: [{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' }],
			image: PICTURES.before, images: [PICTURES.before], screenshotCaption: 'Catalogue search with its results list',
		},
	];

	// What an earlier audit of the same invented catalogue found, so a part
	// that prints for a retest alone has something to show.
	const RETEST = () => ({
		retest: { baseAuditDate: '2025-03-13' },
		retestIssueComparison: {
			fixed: [{ kind: 'check', id: 'q-p1-page-title', title: 'Two pages shared the same title', pageIds: ['home'] }],
			stillFailing: [{ kind: 'check', id: 'q-p2-keyboard-access', title: 'The subject filter does not open with the keyboard', pageIds: ['results'] }],
			newIssues: [{ kind: 'check', id: 'q-p3-resize-200', title: 'The search button covers the search field at 200% zoom', pageIds: ['home'] }],
			notRetested: [],
		},
	});

	function audit(checklistConfig) {
		const checklist = ANSWERS();
		Object.keys(checklistConfig || {}).forEach(section => {
			checklistConfig[section].forEach(question => {
				[question, question.subQuestion].forEach(check => {
					if (!check || !check.id || !check.failOn || checklist[check.id]) return;
					checklist[check.id] = { answer: check.failOn === 'no' ? 'yes' : 'no', pages: [], passResult: 'The pages tested met this check.' };
				});
			});
		});
		return Object.assign({
			projectDetails: DETAILS(),
			samplePages: PAGES(),
			checklist,
			findings: FINDINGS(),
			elementInventory: {},
			followUpItems: [
				{ text: 'Retest the catalogue search at 200% zoom.', pages: ['home'], sourceRecommendations: ['q-p3-resize-200'] },
				{ text: 'Check the new subject filter with a keyboard and a screen reader.', pages: ['results'], sourceRecommendations: ['q-p2-keyboard-access'] },
			],
			preferences: {},
		}, RETEST());
	}

	return Object.freeze({ audit });
}));
