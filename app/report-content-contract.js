const FETTLE_REPORT_CONTENT_CONTRACT_JSON = String.raw`{
	"schema": "fettle-report-content",
	"schemaVersion": 2,
	"manual": {
		"areas": [
			{
				"id": "area-1-images",
				"label": "1. Images and non-text content",
				"anchor": {
					"kind": "area",
					"area": 1
				},
				"questionIds": [
					"q-p1-alttext-exists",
					"q-p1-alttext-infographic",
					"q-p1-images-of-text"
				]
			},
			{
				"id": "area-2-colour-contrast",
				"label": "2. Colour and contrast",
				"anchor": {
					"kind": "area",
					"area": 2
				},
				"questionIds": [
					"q-p1-color-only",
					"q-p1-text-contrast",
					"q-p1-non-text-contrast",
					"q-p2-error-contrast"
				]
			},
			{
				"id": "area-3-text-resize-reflow",
				"label": "3. Text, resize, reflow and spacing",
				"anchor": {
					"kind": "area",
					"area": 3
				},
				"questionIds": [
					"q-p3-resize-200",
					"q-p3-text-spacing",
					"q-p3-magnification-level",
					"q-p3-max-zoom-level",
					"q-p3-reflow",
					"q-p3-os-magnifier",
					"q-p3-max-os-magnifier",
					"q-p3-ios-zoom",
					"q-p3-android-zoom",
					"q-p3-orientation-ios",
					"q-p3-orientation-android",
					"q-p1-fontsize",
					"q-p1-font-type",
					"q-p1-italics",
					"q-p1-capitals",
					"q-p1-underline",
					"q-p3-desktop-custom",
					"q-p3-win-magnifier",
					"q-p3-max-win-magnifier",
					"q-p3-zoomtext-magnify",
					"q-p3-zoomtext-colour",
					"q-p3-ios-text",
					"q-p3-ios-contrast",
					"q-p3-android-text",
					"q-p3-android-theme"
				]
			},
			{
				"id": "area-4-structure",
				"label": "4. Structure and relationships",
				"anchor": {
					"kind": "area",
					"area": 4
				},
				"questionIds": [
					"q-p4-heading-markup",
					"q-p4-list-markup",
					"q-p4-table-headers",
					"q-p4-landmarks",
					"q-p1-sensory-instructions"
				]
			},
			{
				"id": "area-5-keyboard-focus",
				"label": "5. Keyboard access and focus",
				"anchor": {
					"kind": "area",
					"area": 5
				},
				"questionIds": [
					"q-p2-keyboard-access",
					"q-p2-keyboard-trap",
					"q-p2-focus-order",
					"q-p2-focus-visible",
					"q-p2-focus-not-obscured",
					"q-p2-context-on-focus",
					"q-p2-char-key-shortcuts",
					"q-p2-tooltips"
				]
			},
			{
				"id": "area-6-links-navigation",
				"label": "6. Links, buttons and navigation",
				"anchor": {
					"kind": "area",
					"area": 6
				},
				"questionIds": [
					"q-p1-links-meaningful",
					"q-p1-links-underlined",
					"q-p1-links-new-tab",
					"q-p1-page-title",
					"q-p2-skip-link",
					"q-p4-descriptive-headings-labels",
					"q-p5-multiple-ways",
					"q-p5-consistent-navigation",
					"q-p5-consistent-identification",
					"q-p5-help-section"
				]
			},
			{
				"id": "area-7-forms-errors",
				"label": "7. Forms, labels and errors",
				"anchor": {
					"kind": "area",
					"area": 7
				},
				"questionIds": [
					"q-p2-visible-labels",
					"q-p2-error-identification",
					"q-p2-error-location",
					"q-p2-error-suggestions",
					"q-p2-error-presentation",
					"q-p2-status-messages",
					"q-p2-context-on-input",
					"q-p2-error-prevention",
					"q-p2-redundant-entry",
					"q-p2-input-purpose",
					"q-p2-auth",
					"q-p2-spellcheck"
				]
			},
			{
				"id": "area-8-screen-reader",
				"label": "8. Assistive technology and semantics",
				"anchor": {
					"kind": "area",
					"area": 8
				},
				"questionIds": [
					"q-p4-jaws-read-all",
					"q-p4-jaws-logical-order",
					"q-p4-jaws-recognise-elements",
					"q-p4-jaws-tooltips",
					"q-p4-jaws-headings",
					"q-p4-jaws-links",
					"q-p4-label-in-name",
					"q-p4-name-role-value",
					"q-p3-tts-ios",
					"q-p3-tts-android",
					"q-p4-dragon-navigation",
					"q-p4-dragon-activate-links",
					"q-p4-dragon-dictation",
					"q-p4-texthelp-read-aloud",
					"q-p4-texthelp-hover",
					"q-p4-texthelp-spellcheck",
					"q-p4-texthelp-mask"
				]
			},
			{
				"id": "area-9-pointer-motion",
				"label": "9. Pointer, touch and motion",
				"anchor": {
					"kind": "area",
					"area": 9
				},
				"questionIds": [
					"q-p2-pointer-gestures",
					"q-p2-pointer-cancellation",
					"q-p2-target-size",
					"q-p2-drag",
					"q-p3-motion-actuation"
				]
			},
			{
				"id": "area-10-time-movement",
				"label": "10. Time, movement and flashing",
				"anchor": {
					"kind": "area",
					"area": 10
				},
				"questionIds": [
					"q-p2-time-limits",
					"q-p2-moving-content",
					"q-p2-flashing",
					"q-p5-audio-control"
				]
			},
			{
				"id": "area-11-media-documents",
				"label": "11. Media and documents",
				"anchor": {
					"kind": "area",
					"area": 11
				},
				"questionIds": [
					"q-p5-captions",
					"q-p5-captions-live",
					"q-p5-audio-description",
					"q-p5-transcript",
					"q-p5-pdf-accessible",
					"q-p5-doc-title",
					"q-p5-doc-language",
					"q-p5-doc-structure",
					"q-p5-doc-tables",
					"q-p5-doc-form-fields"
				]
			},
			{
				"id": "area-12-language",
				"label": "12. Language",
				"anchor": {
					"kind": "area",
					"area": 12
				},
				"questionIds": [
					"q-p5-page-language",
					"q-p5-language-parts"
				]
			},
			{
				"id": "section-accessibility-statement-inputs",
				"label": "Accessibility statement inputs",
				"anchor": {
					"kind": "section",
					"section": "accessibility-statement-inputs"
				},
				"questionIds": [
					"q-p5-accessibility-statement",
					"q-p5-statement-up-to-date"
				]
			}
		],
		"fieldOrder": {
			"na": [
				"reason",
				"caveat",
				"details",
				"browserNote"
			],
			"pass": [
				"scope",
				"result",
				"caveat",
				"details",
				"browserNote"
			],
			"fail": [
				"pages",
				"component",
				"impact",
				"observed",
				"details",
				"browserImpact",
				"browserNote"
			]
		},
		"prose": {
			"scopeChecked": "Scope checked: {scope}",
			"testingCovered": "Testing covered {scope}",
			"pageReference": "Page reference: {pages}.",
			"affectedComponent": "Affected component: {component}",
			"userImpact": "User impact: {impact}",
			"observedBehaviour": "Observed behaviour: {observed}",
			"foundOn": "This was found on {pages}",
			"componentWas": "The affected component was {component}"
		}
	},
	"browser": {
		"aliases": [
			{
				"key": "chrome",
				"aliases": [
					"chrome",
					"google chrome"
				],
				"shortLabel": "Chrome",
				"reportLabel": "Google Chrome"
			},
			{
				"key": "firefox",
				"aliases": [
					"firefox",
					"mozilla firefox"
				],
				"shortLabel": "Firefox",
				"reportLabel": "Firefox"
			},
			{
				"key": "edge",
				"aliases": [
					"edge",
					"microsoft edge"
				],
				"shortLabel": "Edge",
				"reportLabel": "Microsoft Edge"
			}
		],
		"customisationOrder": [
			"chrome",
			"firefox",
			"edge"
		],
		"prose": {
			"allObserved": "This happened in all the browsers tested.",
			"selectedObserved": "This was observed in {browsers}.",
			"breadth": "Each finding records whether it happened in every browser tested or only in some.",
			"tested": "Testing was carried out in {browsers}. {breadth}",
			"provenanceDiffered": "Detected in {observed} but not in {missing}."
		}
	},
	"automated": {
		"findingFieldOrder": [
			"scope",
			"description",
			"criteria"
		],
		"screenshotContextOrder": [
			"scope",
			"tool",
			"criteria"
		],
		"scopeOrder": [
			"site-wide",
			"page"
		],
		"tools": [
			{
				"key": "WAVE",
				"label": "WAVE WebAIM Evaluation Tool",
				"url": "https://wave.webaim.org/"
			},
			{
				"key": "axe",
				"label": "axe DevTools",
				"url": "https://chromewebstore.google.com/detail/axe-devtools-web-accessib/lhdoppojpmngadmnindnejefpokejbdd"
			}
		],
		"wcag": {
			"baseUrl": "https://www.w3.org/TR/WCAG22/",
			"anchorStripCharacters": [
				"(",
				")",
				",",
				".",
				"–",
				"—"
			]
		},
		"prose": {
			"completionMarker": "[to be completed]",
			"missingDescription": "(no description)",
			"siteWideLabel": "Site-wide",
			"pageNotRecordedLabel": "Page not recorded",
			"intro": "Automated testing of the {target} used {tools}.",
			"limitations": "Automated tools detect only some kinds of accessibility barrier, so the manual testing that follows gives the fuller picture.",
			"findingsSingular": "Automated testing with {tool} reported the following finding:",
			"findingsPlural": "Automated testing with {tool} reported the following findings:",
			"noErrors": "Automated testing with {tool} found no errors on the pages tested.",
			"screenshot": "Screenshot: {context}",
			"screenshotNumbered": "Screenshot {number}: {context}",
			"screenshotAlt": "Automated screenshot evidence: {context}"
		}
	},
	"severity": {
		"kits": [
			"twelve-area"
		],
		"levels": [
			{
				"id": "critical",
				"label": "Critical"
			},
			{
				"id": "serious",
				"label": "Serious"
			},
			{
				"id": "moderate",
				"label": "Moderate"
			},
			{
				"id": "minor",
				"label": "Minor"
			}
		],
		"findingFieldOrder": [
			"scope",
			"description",
			"criteria",
			"severity"
		],
		"prose": {
			"findingSeverity": "Severity: {severity}"
		}
	},
	"assistiveTechnologies": [
		"JAWS",
		"NVDA",
		"Narrator",
		"VoiceOver",
		"TalkBack",
		"ZoomText",
		"Dragon",
		"Read&Write"
	]
}
`;

(function (root, factory) {
	const reportStructure = typeof module === 'object' && module.exports ? require('./report-structure.js') : root.FettleReportStructure;
	const api = factory(FETTLE_REPORT_CONTENT_CONTRACT_JSON, root.FettleReportKitDocuments, reportStructure);
	if (typeof module === 'object' && module.exports) module.exports = api;
	else {
		root.FettleReportContent = api;
		root.FettleReportContentContract = api.contract;
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (rawJson, kitDocuments, reportStructure) {
	'use strict';

	const PROSE_TOKENS = Object.freeze({
		completionMarker: [],
		missingDescription: [],
		siteWideLabel: [],
		pageNotRecordedLabel: [],
		intro: ['target', 'tools'],
		limitations: [],
		findingsSingular: ['tool'],
		findingsPlural: ['tool'],
		noErrors: ['tool'],
		screenshot: ['context'],
		screenshotNumbered: ['number', 'context'],
		screenshotAlt: ['context'],
	});
	const SEVERITY_PROSE_TOKENS = Object.freeze({
		findingSeverity: ['severity'],
	});
	const BROWSER_PROSE_TOKENS = Object.freeze({
		allObserved: [],
		selectedObserved: ['browsers'],
		provenanceDiffered: ['observed', 'missing'],
		breadth: [],
		tested: ['browsers', 'breadth'],
	});
	const MANUAL_PROSE_TOKENS = Object.freeze({
		scopeChecked: ['scope'],
		testingCovered: ['scope'],
		pageReference: ['pages'],
		affectedComponent: ['component'],
		userImpact: ['impact'],
		observedBehaviour: ['observed'],
		foundOn: ['pages'],
		componentWas: ['component'],
	});

	function fail(path, message) {
		throw new TypeError(`${path} ${message}`);
	}

	function isPlainObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value) &&
			(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
	}

	function exactKeys(value, expected, path) {
		if (!isPlainObject(value)) fail(path, 'must be an object.');
		const actual = Object.keys(value).sort();
		const wanted = expected.slice().sort();
		if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
			fail(path, `must contain exactly: ${wanted.join(', ')}.`);
		}
	}

	function nonEmptyString(value, path) {
		if (typeof value !== 'string' || !value.trim()) fail(path, 'must be a non-empty string.');
	}

	function positiveInteger(value, path) {
		if (!Number.isInteger(value) || value < 1) fail(path, 'must be a positive integer.');
	}

	function uniqueStrings(value, path, options = {}) {
		if (!Array.isArray(value) || (!options.allowEmpty && value.length === 0)) {
			fail(path, options.allowEmpty ? 'must be an array.' : 'must be a non-empty array.');
		}
		const seen = new Set();
		value.forEach((item, index) => {
			nonEmptyString(item, `${path}[${index}]`);
			const key = options.caseInsensitive ? item.trim().toLowerCase() : item;
			if (seen.has(key)) fail(path, `contains duplicate value ${item}.`);
			seen.add(key);
		});
		return seen;
	}

	function exactSequence(value, expected, path) {
		uniqueStrings(value, path);
		if (value.length !== expected.length || value.some((item, index) => item !== expected[index])) {
			fail(path, `must be ordered as: ${expected.join(', ')}.`);
		}
	}

	// The report groups its detailed findings into the twelve test areas. An
	// `area` anchor names one of them by its printed number; a `section`
	// anchor names a report section outside the findings chapter, so a check
	// whose answer belongs there still has exactly one home.
	const REPORT_AREA_COUNT = 12;
	const REPORT_SECTIONS = ['accessibility-statement-inputs'];

	function validateAnchor(anchor, path) {
		exactKeys(anchor, anchor?.kind === 'area'
			? ['kind', 'area']
			: anchor?.kind === 'section'
				? ['kind', 'section']
				: [], path);
		if (!['area', 'section'].includes(anchor.kind)) fail(`${path}.kind`, 'is not supported.');
		if (anchor.kind === 'area') {
			positiveInteger(anchor.area, `${path}.area`);
			if (anchor.area > REPORT_AREA_COUNT) fail(`${path}.area`, `must not exceed ${REPORT_AREA_COUNT}.`);
		}
		if (anchor.kind === 'section' && !REPORT_SECTIONS.includes(anchor.section)) {
			fail(`${path}.section`, `must be one of: ${REPORT_SECTIONS.join(', ')}.`);
		}
	}

	function anchorIdentity(anchor) {
		return [anchor.kind, anchor.area || '', anchor.section || ''].join('\u001f');
	}

	function validateReportContentContract(value) {
		// The shipped contract carries the assistive technologies the report
		// can name; a format's own contract may leave them out.
		const optional = isPlainObject(value) && value.assistiveTechnologies !== undefined ? ['assistiveTechnologies'] : [];
		exactKeys(value, ['schema', 'schemaVersion', 'manual', 'browser', 'automated', 'severity'].concat(optional), 'contract');
		if (optional.length) uniqueStrings(value.assistiveTechnologies, 'contract.assistiveTechnologies');
		if (value.schema !== 'fettle-report-content') fail('contract.schema', 'must be fettle-report-content.');
		if (value.schemaVersion !== 2) fail('contract.schemaVersion', 'must be 2.');

		exactKeys(value.manual, ['areas', 'fieldOrder', 'prose'], 'contract.manual');
		if (!Array.isArray(value.manual.areas) || value.manual.areas.length === 0) fail('contract.manual.areas', 'must be a non-empty array.');
		const areaIds = new Set();
		const areaLabels = new Set();
		const anchors = new Set();
		const questionIds = new Set();
		value.manual.areas.forEach((area, index) => {
			const path = `contract.manual.areas[${index}]`;
			exactKeys(area, ['id', 'label', 'anchor', 'questionIds'], path);
			nonEmptyString(area.id, `${path}.id`);
			nonEmptyString(area.label, `${path}.label`);
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(area.id)) fail(`${path}.id`, 'must be a lower-case kebab-case identifier.');
			if (areaIds.has(area.id)) fail('contract.manual.areas', `contains duplicate id ${area.id}.`);
			if (areaLabels.has(area.label)) fail('contract.manual.areas', `contains duplicate label ${area.label}.`);
			areaIds.add(area.id);
			areaLabels.add(area.label);
			validateAnchor(area.anchor, `${path}.anchor`);
			const anchorKey = anchorIdentity(area.anchor);
			if (anchors.has(anchorKey)) fail('contract.manual.areas', `contains duplicate anchor ${anchorKey}.`);
			anchors.add(anchorKey);
			uniqueStrings(area.questionIds, `${path}.questionIds`, { allowEmpty: true });
			area.questionIds.forEach(questionId => {
				if (!/^q-[a-z0-9-]+$/.test(questionId)) fail(`${path}.questionIds`, `contains invalid question id ${questionId}.`);
				if (questionIds.has(questionId)) fail('contract.manual.areas', `maps question ${questionId} more than once.`);
				questionIds.add(questionId);
			});
		});
		const areasSeen = value.manual.areas
			.filter(area => area.anchor.kind === 'area')
			.map(area => area.anchor.area)
			.sort((first, second) => first - second);
		const expectedAreas = Array.from({ length: REPORT_AREA_COUNT }, (unused, index) => index + 1);
		if (areasSeen.length !== expectedAreas.length || areasSeen.some((area, index) => area !== expectedAreas[index])) {
			fail('contract.manual.areas', `must carry each of the ${REPORT_AREA_COUNT} test areas exactly once.`);
		}
		exactKeys(value.manual.fieldOrder, ['na', 'pass', 'fail'], 'contract.manual.fieldOrder');
		exactSequence(value.manual.fieldOrder.na, ['reason', 'caveat', 'details', 'browserNote'], 'contract.manual.fieldOrder.na');
		exactSequence(value.manual.fieldOrder.pass, ['scope', 'result', 'caveat', 'details', 'browserNote'], 'contract.manual.fieldOrder.pass');
		exactSequence(value.manual.fieldOrder.fail, ['pages', 'component', 'impact', 'observed', 'details', 'browserImpact', 'browserNote'], 'contract.manual.fieldOrder.fail');
		exactKeys(value.manual.prose, Object.keys(MANUAL_PROSE_TOKENS), 'contract.manual.prose');
		Object.entries(MANUAL_PROSE_TOKENS).forEach(([key, expectedTokens]) => {
			const path = `contract.manual.prose.${key}`;
			const text = value.manual.prose[key];
			nonEmptyString(text, path);
			const tokens = [...text.matchAll(/\{([a-z][a-zA-Z0-9]*)\}/g)].map(match => match[1]).sort();
			const expected = expectedTokens.slice().sort();
			if (tokens.length !== expected.length || tokens.some((token, index) => token !== expected[index])) {
				fail(path, `must contain exactly these tokens: ${expected.join(', ') || '(none)'}.`);
			}
		});

		exactKeys(value.browser, ['aliases', 'customisationOrder', 'prose'], 'contract.browser');
		if (!Array.isArray(value.browser.aliases) || value.browser.aliases.length === 0) fail('contract.browser.aliases', 'must be a non-empty array.');
		const browserKeys = new Set();
		const browserAliases = new Set();
		const shortLabels = new Set();
		const reportLabels = new Set();
		value.browser.aliases.forEach((browser, index) => {
			const path = `contract.browser.aliases[${index}]`;
			exactKeys(browser, ['key', 'aliases', 'shortLabel', 'reportLabel'], path);
			nonEmptyString(browser.key, `${path}.key`);
			nonEmptyString(browser.shortLabel, `${path}.shortLabel`);
			nonEmptyString(browser.reportLabel, `${path}.reportLabel`);
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(browser.key)) fail(`${path}.key`, 'must be a lower-case kebab-case identifier.');
			if (browserKeys.has(browser.key)) fail('contract.browser.aliases', `contains duplicate key ${browser.key}.`);
			browserKeys.add(browser.key);
			const aliases = uniqueStrings(browser.aliases, `${path}.aliases`, { caseInsensitive: true });
			if (!aliases.has(browser.key)) fail(`${path}.aliases`, 'must include the browser key.');
			aliases.forEach(alias => {
				if (browserAliases.has(alias)) fail('contract.browser.aliases', `contains duplicate alias ${alias}.`);
				browserAliases.add(alias);
			});
			const shortLabel = browser.shortLabel.toLowerCase();
			const reportLabel = browser.reportLabel.toLowerCase();
			if (shortLabels.has(shortLabel)) fail('contract.browser.aliases', `contains duplicate short label ${browser.shortLabel}.`);
			if (reportLabels.has(reportLabel)) fail('contract.browser.aliases', `contains duplicate report label ${browser.reportLabel}.`);
			shortLabels.add(shortLabel);
			reportLabels.add(reportLabel);
		});
		exactSequence(value.browser.customisationOrder, value.browser.aliases.map(browser => browser.key), 'contract.browser.customisationOrder');
		exactKeys(value.browser.prose, Object.keys(BROWSER_PROSE_TOKENS), 'contract.browser.prose');
		Object.entries(BROWSER_PROSE_TOKENS).forEach(([key, expectedTokens]) => {
			const path = `contract.browser.prose.${key}`;
			const text = value.browser.prose[key];
			nonEmptyString(text, path);
			const tokens = [...text.matchAll(/\{([a-z][a-zA-Z0-9]*)\}/g)].map(match => match[1]).sort();
			const expected = expectedTokens.slice().sort();
			if (tokens.length !== expected.length || tokens.some((token, index) => token !== expected[index])) {
				fail(path, `must contain exactly these tokens: ${expected.join(', ') || '(none)'}.`);
			}
		});

		exactKeys(value.automated, ['findingFieldOrder', 'screenshotContextOrder', 'scopeOrder', 'tools', 'wcag', 'prose'], 'contract.automated');
		exactSequence(value.automated.findingFieldOrder, ['scope', 'description', 'criteria'], 'contract.automated.findingFieldOrder');
		exactSequence(value.automated.screenshotContextOrder, ['scope', 'tool', 'criteria'], 'contract.automated.screenshotContextOrder');
		exactSequence(value.automated.scopeOrder, ['site-wide', 'page'], 'contract.automated.scopeOrder');

		if (!Array.isArray(value.automated.tools) || value.automated.tools.length === 0) fail('contract.automated.tools', 'must be a non-empty array.');
		const toolKeys = new Set();
		const toolLabels = new Set();
		value.automated.tools.forEach((tool, index) => {
			const path = `contract.automated.tools[${index}]`;
			exactKeys(tool, ['key', 'label', 'url'], path);
			nonEmptyString(tool.key, `${path}.key`);
			nonEmptyString(tool.label, `${path}.label`);
			nonEmptyString(tool.url, `${path}.url`);
			const key = tool.key.toLowerCase();
			const label = tool.label.toLowerCase();
			if (toolKeys.has(key)) fail('contract.automated.tools', `contains duplicate key ${tool.key}.`);
			if (toolLabels.has(label)) fail('contract.automated.tools', `contains duplicate label ${tool.label}.`);
			if (!/^https:\/\//.test(tool.url)) fail(`${path}.url`, 'must use HTTPS.');
			toolKeys.add(key);
			toolLabels.add(label);
		});

		exactKeys(value.automated.wcag, ['baseUrl', 'anchorStripCharacters'], 'contract.automated.wcag');
		nonEmptyString(value.automated.wcag.baseUrl, 'contract.automated.wcag.baseUrl');
		if (!/^https:\/\//.test(value.automated.wcag.baseUrl)) fail('contract.automated.wcag.baseUrl', 'must use HTTPS.');
		uniqueStrings(value.automated.wcag.anchorStripCharacters, 'contract.automated.wcag.anchorStripCharacters');
		value.automated.wcag.anchorStripCharacters.forEach((character, index) => {
			if ([...character].length !== 1) fail(`contract.automated.wcag.anchorStripCharacters[${index}]`, 'must contain one character.');
		});

		exactKeys(value.automated.prose, Object.keys(PROSE_TOKENS), 'contract.automated.prose');
		Object.entries(PROSE_TOKENS).forEach(([key, expectedTokens]) => {
			const path = `contract.automated.prose.${key}`;
			const text = value.automated.prose[key];
			nonEmptyString(text, path);
			const tokens = [...text.matchAll(/\{([a-z][a-zA-Z0-9]*)\}/g)].map(match => match[1]).sort();
			const expected = expectedTokens.slice().sort();
			if (tokens.length !== expected.length || tokens.some((token, index) => token !== expected[index])) {
				fail(path, `must contain exactly these tokens: ${expected.join(', ') || '(none)'}.`);
			}
		});

		// Per-finding severity. The block names the report formats that print
		// it, so a format whose own contract carries no severity block is
		// excluded by data rather than by a hard-coded id, and the
		// finding order it declares is the shared automated order with the
		// severity line appended.
		exactKeys(value.severity, ['kits', 'levels', 'findingFieldOrder', 'prose'], 'contract.severity');
		uniqueStrings(value.severity.kits, 'contract.severity.kits');
		value.severity.kits.forEach((kitId, index) => {
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kitId)) fail(`contract.severity.kits[${index}]`, 'must be a lower-case kebab-case identifier.');
		});
		if (!Array.isArray(value.severity.levels) || value.severity.levels.length === 0) fail('contract.severity.levels', 'must be a non-empty array.');
		const severityIds = new Set();
		const severityLabels = new Set();
		value.severity.levels.forEach((level, index) => {
			const path = `contract.severity.levels[${index}]`;
			exactKeys(level, ['id', 'label'], path);
			nonEmptyString(level.id, `${path}.id`);
			nonEmptyString(level.label, `${path}.label`);
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(level.id)) fail(`${path}.id`, 'must be a lower-case kebab-case identifier.');
			if (severityIds.has(level.id)) fail('contract.severity.levels', `contains duplicate id ${level.id}.`);
			if (severityLabels.has(level.label.toLowerCase())) fail('contract.severity.levels', `contains duplicate label ${level.label}.`);
			severityIds.add(level.id);
			severityLabels.add(level.label.toLowerCase());
		});
		exactSequence(value.severity.findingFieldOrder, value.automated.findingFieldOrder.concat('severity'), 'contract.severity.findingFieldOrder');
		exactKeys(value.severity.prose, Object.keys(SEVERITY_PROSE_TOKENS), 'contract.severity.prose');
		Object.entries(SEVERITY_PROSE_TOKENS).forEach(([key, expectedTokens]) => {
			const path = `contract.severity.prose.${key}`;
			const text = value.severity.prose[key];
			nonEmptyString(text, path);
			const tokens = [...text.matchAll(/\{([a-z][a-zA-Z0-9]*)\}/g)].map(match => match[1]).sort();
			const expected = expectedTokens.slice().sort();
			if (tokens.length !== expected.length || tokens.some((token, index) => token !== expected[index])) {
				fail(path, `must contain exactly these tokens: ${expected.join(', ') || '(none)'}.`);
			}
		});
		return value;
	}

	function deepFreeze(value) {
		if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
		Object.values(value).forEach(deepFreeze);
		return Object.freeze(value);
	}

	const contract = JSON.parse(rawJson);
	validateReportContentContract(contract);

	// Report kit documents a page supplies before this file loads, in the
	// FettleReportKitDocuments global: { schema, schemaVersion, id, label,
	// contract } at version 1, and at version 2 also its layout and,
	// optionally, its tagged Word template. Each contract's shared blocks —
	// browser, automated, the manual field order and prose, and severity
	// when it has one — equal the shipped contract's, so a supplied format
	// changes where answers sit and what the sections are called, never how
	// an answer reads. A rejected document is listed in reportKitErrors and
	// left out; the Workbench refuses to start while any is listed.
	const REPORT_KIT_DOCUMENT_SCHEMA = 'fettle-report-kit-document';
	const SHIPPED_KIT_ID = 'twelve-area';

	// ---- report kit layouts -----------------------------------------------------
	// A layout is the rest of a Word report format beside its content
	// contract: the sections, markers and fields its tagged template must
	// carry, how the template's headings anchor the contract's areas, the
	// label printed over a check, the checks that fail on "yes", and the
	// template sentences the report rewrites. report-document.js interprets
	// it, so a further format is data rather than code. The shipped format's
	// layout is DEFAULT_LAYOUT; a format from an organisation's overlay or
	// team pack brings its own, or `extends` the shipped one and replaces
	// only what differs.
	//
	// An anchor kind names its fields and the heading path that finds it in
	// the template: each step is a heading level matched by its leading
	// number ("5. …"), its whole text, or its first word, against one of the
	// anchor's fields; `names` turns a field value into the heading text.
	const REPORT_KIT_LAYOUT_SCHEMA = 'fettle-report-kit-layout';
	const LAYOUT_KEYS = Object.freeze([
		'templateFields', 'requiredHeadings', 'headingOrder', 'markers', 'markerBounds', 'manualHeading',
		'anchors', 'numberedHeadings', 'contextParent', 'customisationPlacement', 'scopeIntro',
		'altFormatPrefix', 'questionHeadingLabels', 'failOnYes',
	]);
	const STEP_MATCHES = Object.freeze(['number', 'text', 'firstWord']);

	const DEFAULT_REQUIRED_HEADINGS = Object.freeze([
		'Document control', 'Executive summary', 'Scope and conformance target', 'Methodology', 'Sample',
		'Conformance summary', 'Automated testing findings', 'Detailed findings', 'Severity definitions',
		'Areas to follow up', 'Accessibility statement inputs', 'Appendices',
	]);

	const DEFAULT_LAYOUT = deepFreeze({
		schema: REPORT_KIT_LAYOUT_SCHEMA,
		schemaVersion: 1,
		templateFields: [
			'alt_format_contacts', 'android_device', 'assistive_tech', 'browsers_sentence',
			'contact_line', 'ios_device', 'project_summary', 'project_title', 'project_url',
			'report_month', 'summary_text', 'tester_department', 'tester_name',
		],
		requiredHeadings: DEFAULT_REQUIRED_HEADINGS.slice(),
		headingOrder: DEFAULT_REQUIRED_HEADINGS.slice(0, -1).map((first, index) => [first, DEFAULT_REQUIRED_HEADINGS[index + 1]]),
		markers: ['[[CONFORMANCE]]', '[[AUTOMATED]]', '[[FOLLOWUP]]'],
		markerBounds: [
			['[[CONFORMANCE]]', 'Conformance summary', 'Automated testing findings'],
			['[[AUTOMATED]]', 'Automated testing findings', 'Detailed findings'],
		],
		manualHeading: 'Detailed findings',
		anchors: {
			area: {
				fields: { area: { type: 'number', max: REPORT_AREA_COUNT } },
				headings: [{ level: 3, number: 'area' }],
			},
			section: {
				fields: { section: { type: 'text', oneOf: REPORT_SECTIONS.slice() } },
				headings: [{ level: 2, text: 'section', names: { 'accessibility-statement-inputs': 'Accessibility statement inputs' } }],
			},
		},
		// How a template check names a numbered heading it cannot find:
		// {number} is the heading's number and {label} the contract label of
		// the area that heading carries alone.
		numberedHeadings: {
			code: 'area',
			name: '{label}',
			boundaryName: '{label}',
			anchor: 'Heading 3 area {number}',
			summary: 'requiredAreas',
		},
		// How a template check names the headings above a sub-heading it
		// cannot find: {parents} is the number, then each heading between.
		contextParent: '{parents}',
		// 'inline': the browser customisation check prints among the other
		// answers under its area. 'anchor': the format gives it a heading of
		// its own, and an anchor holding only that check prints its block.
		customisationPlacement: 'inline',
		scopeIntro: {
			match: 'This report sets out the accessibility evaluation of the',
			withAddress: 'This report sets out the accessibility evaluation of the {title} {target} at this address:',
			withoutAddress: 'This report sets out the accessibility evaluation of the {title} {target}.',
		},
		altFormatPrefix: 'To ask for this report in another format',
		questionHeadingLabels: {
			'q-p1-alttext-exists': 'Alternative text',
			'q-p1-alttext-infographic': 'Complex images and text alternatives',
			'q-p1-images-of-text': 'Images of text',
			'q-p1-color-only': 'Information conveyed by colour',
			'q-p1-text-contrast': 'Text contrast',
			'q-p1-non-text-contrast': 'Non-text contrast',
			'q-p2-error-contrast': 'Error message contrast',
			'q-p3-resize-200': 'Text resize to 200%',
			'q-p3-text-spacing': 'Text spacing',
			'q-p3-magnification-level': 'Browser zoom to 400%',
			'q-p3-reflow': 'Reflow',
			'q-p3-os-magnifier': 'Operating system magnifier',
			'q-p3-ios-zoom': 'Magnification on iOS',
			'q-p3-android-zoom': 'Magnification on Android',
			'q-p3-orientation-ios': 'Orientation on iOS',
			'q-p3-orientation-android': 'Orientation on Android',
			'q-p1-fontsize': 'Font size check',
			'q-p1-font-type': 'Font type check',
			'q-p1-italics': 'Use of italics',
			'q-p1-capitals': 'Continuous capitals',
			'q-p1-underline': 'Text underlining',
			'q-p3-desktop-custom': 'Browser customisation',
			'q-p3-win-magnifier': 'Windows Magnifier',
			'q-p3-zoomtext-magnify': 'ZoomText magnification',
			'q-p3-zoomtext-colour': 'ZoomText colour schemes',
			'q-p3-ios-text': 'iOS text settings',
			'q-p3-ios-contrast': 'iOS contrast settings',
			'q-p3-android-text': 'Android text settings',
			'q-p3-android-theme': 'Android theme settings',
			'q-p4-heading-markup': 'Heading markup',
			'q-p4-list-markup': 'List markup',
			'q-p4-table-headers': 'Table headers',
			'q-p4-landmarks': 'Landmark regions',
			'q-p1-sensory-instructions': 'Sensory characteristics',
			'q-p2-keyboard-access': 'Keyboard access',
			'q-p2-keyboard-trap': 'Keyboard traps',
			'q-p2-focus-order': 'Focus order',
			'q-p2-focus-visible': 'Focus indicator',
			'q-p2-focus-not-obscured': 'Focus not obscured',
			'q-p2-context-on-focus': 'Change of context on focus',
			'q-p2-char-key-shortcuts': 'Character key shortcuts',
			'q-p2-tooltips': 'Hover and focus content',
			'q-p1-links-meaningful': 'Link wording',
			'q-p1-links-underlined': 'Link formatting',
			'q-p1-links-new-tab': 'Links opening new tabs or windows',
			'q-p1-page-title': 'Page titles',
			'q-p2-skip-link': 'Bypassing repeated navigation',
			'q-p4-descriptive-headings-labels': 'Descriptive headings and labels',
			'q-p5-multiple-ways': 'Multiple ways to find a page',
			'q-p5-consistent-navigation': 'Consistent navigation',
			'q-p5-consistent-identification': 'Consistent identification',
			'q-p5-help-section': 'Consistent help',
			'q-p2-visible-labels': 'Visible labels and instructions',
			'q-p2-error-identification': 'Error identification',
			'q-p2-error-location': 'Error location',
			'q-p2-error-suggestions': 'Correction suggestions',
			'q-p2-error-presentation': 'Error presentation',
			'q-p2-status-messages': 'Status messages',
			'q-p2-context-on-input': 'Change of context on input',
			'q-p2-error-prevention': 'Error prevention',
			'q-p2-redundant-entry': 'Redundant entry',
			'q-p2-input-purpose': 'Identifying input purpose',
			'q-p2-auth': 'Accessible authentication',
			'q-p2-spellcheck': 'Free text boxes',
			'q-p4-jaws-read-all': 'Page reading',
			'q-p4-jaws-logical-order': 'Reading order',
			'q-p4-jaws-recognise-elements': 'Control names and roles',
			'q-p4-jaws-tooltips': 'Tooltip announcements',
			'q-p4-jaws-headings': 'Headings',
			'q-p4-jaws-links': 'Link names',
			'q-p4-label-in-name': 'Label in name',
			'q-p4-name-role-value': 'Name, role and value',
			'q-p3-tts-ios': 'Screen reader on iOS',
			'q-p3-tts-android': 'Screen reader on Android',
			'q-p4-dragon-navigation': 'Voice navigation',
			'q-p4-dragon-activate-links': 'Activating links by voice',
			'q-p4-dragon-dictation': 'Dictation into fields',
			'q-p4-texthelp-read-aloud': 'Reading support: read aloud',
			'q-p4-texthelp-hover': 'Reading support: hover',
			'q-p4-texthelp-spellcheck': 'Reading support: spellchecker',
			'q-p4-texthelp-mask': 'Reading support: screen mask',
			'q-p2-pointer-gestures': 'Pointer gestures',
			'q-p2-pointer-cancellation': 'Pointer cancellation',
			'q-p2-target-size': 'Target size',
			'q-p2-drag': 'Dragging movements',
			'q-p3-motion-actuation': 'Motion actuation',
			'q-p2-time-limits': 'Time limits',
			'q-p2-moving-content': 'Moving, blinking or scrolling content',
			'q-p2-flashing': 'Flashing content',
			'q-p5-audio-control': 'Audio control',
			'q-p5-captions': 'Captions',
			'q-p5-captions-live': 'Live captions',
			'q-p5-audio-description': 'Audio description',
			'q-p5-transcript': 'Transcripts',
			'q-p5-pdf-accessible': 'Document accessibility',
			'q-p5-doc-title': 'Document titles',
			'q-p5-doc-language': 'Document language',
			'q-p5-doc-structure': 'Document structure',
			'q-p5-doc-tables': 'Document tables',
			'q-p5-doc-form-fields': 'Document form fields',
			'q-p5-page-language': 'Page language',
			'q-p5-language-parts': 'Language of parts',
			'q-p5-accessibility-statement': 'Accessibility statement',
			'q-p5-statement-up-to-date': 'Statement currency',
		},
		// Checks whose failing answer is "yes"; every other report check fails
		// on "no". Older exports carry no criteriaSnapshot.failOn and fall back
		// here.
		failOnYes: [
			'q-p1-color-only',
			'q-p1-font-type',
			'q-p1-italics',
			'q-p1-capitals',
			'q-p1-underline',
			'q-p1-images-of-text',
			'q-p1-sensory-instructions',
			'q-p1-links-new-tab',
			'q-p2-context-on-focus',
			'q-p2-char-key-shortcuts',
			'q-p2-flashing',
			'q-p2-context-on-input',
		],
	});

	function validateLayoutAnchors(anchors, path) {
		if (!isPlainObject(anchors) || !Object.keys(anchors).length) fail(path, 'must be an object naming at least one anchor kind.');
		Object.entries(anchors).forEach(([kind, spec]) => {
			const kindPath = `${path}.${kind}`;
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kind)) fail(kindPath, 'must be named in lower-case kebab-case.');
			exactKeys(spec, ['fields', 'headings'], kindPath);
			if (!isPlainObject(spec.fields) || !Object.keys(spec.fields).length) fail(`${kindPath}.fields`, 'must name at least one field.');
			Object.entries(spec.fields).forEach(([name, field]) => {
				const fieldPath = `${kindPath}.fields.${name}`;
				if (name === 'kind' || !/^[a-z][a-zA-Z0-9]*$/.test(name)) fail(fieldPath, 'must be a camel-case field name other than kind.');
				if (!isPlainObject(field) || !['number', 'text'].includes(field.type)) fail(`${fieldPath}.type`, 'must be number or text.');
				Object.keys(field).forEach(key => {
					if (!['type', 'max', 'oneOf'].includes(key)) fail(fieldPath, 'must contain only: type, max, oneOf.');
				});
				if (field.max !== undefined) {
					if (field.type !== 'number') fail(`${fieldPath}.max`, 'is only for a number field.');
					positiveInteger(field.max, `${fieldPath}.max`);
				}
				if (field.oneOf !== undefined) {
					if (!Array.isArray(field.oneOf) || !field.oneOf.length) fail(`${fieldPath}.oneOf`, 'must be a non-empty array.');
					field.oneOf.forEach((value, index) => {
						if (field.type === 'number') positiveInteger(value, `${fieldPath}.oneOf[${index}]`);
						else nonEmptyString(value, `${fieldPath}.oneOf[${index}]`);
					});
				}
			});
			if (!Array.isArray(spec.headings) || !spec.headings.length) fail(`${kindPath}.headings`, 'must be a non-empty array.');
			let previousLevel = 0;
			spec.headings.forEach((step, index) => {
				const stepPath = `${kindPath}.headings[${index}]`;
				if (!isPlainObject(step)) fail(stepPath, 'must be an object.');
				const matches = STEP_MATCHES.filter(key => step[key] !== undefined);
				if (matches.length !== 1) fail(stepPath, `must match by exactly one of: ${STEP_MATCHES.join(', ')}.`);
				const match = matches[0];
				const allowed = ['level', match].concat(match === 'text' ? ['names'] : []);
				Object.keys(step).forEach(key => {
					if (!allowed.includes(key)) fail(stepPath, `must contain only: ${allowed.join(', ')}.`);
				});
				if (!Number.isInteger(step.level) || step.level < 1 || step.level > 5) fail(`${stepPath}.level`, 'must be a heading level from 1 to 5.');
				if (step.level <= previousLevel) fail(`${stepPath}.level`, 'must be deeper than the step before it.');
				previousLevel = step.level;
				const field = typeof step[match] === 'string' && Object.prototype.hasOwnProperty.call(spec.fields, step[match]) ? spec.fields[step[match]] : null;
				if (!field) fail(`${stepPath}.${match}`, 'must name one of the anchor kind’s fields.');
				if (match === 'number' && field.type !== 'number') fail(`${stepPath}.number`, 'must name a number field.');
				if (match !== 'number' && field.type !== 'text') fail(`${stepPath}.${match}`, 'must name a text field.');
				if (step.names !== undefined) {
					if (!isPlainObject(step.names) || !Object.keys(step.names).length) fail(`${stepPath}.names`, 'must be a non-empty object.');
					Object.entries(step.names).forEach(([key, text]) => nonEmptyString(text, `${stepPath}.names.${key}`));
				}
			});
			const named = spec.headings.map(step => step[STEP_MATCHES.find(key => step[key] !== undefined)]);
			Object.keys(spec.fields).forEach(name => {
				if (named.filter(field => field === name).length !== 1) fail(`${kindPath}.headings`, `must name the field ${name} in exactly one step.`);
			});
		});
		// Numbered headings are checked as one series, so every path that
		// opens with a number opens at the same level.
		const numberedLevels = new Set(Object.values(anchors)
			.filter(spec => spec.headings[0].number !== undefined)
			.map(spec => spec.headings[0].level));
		if (numberedLevels.size > 1) fail(path, 'must open every numbered path at the same heading level.');
	}

	function stringTuples(value, size, path) {
		if (!Array.isArray(value)) fail(path, 'must be an array.');
		value.forEach((tuple, index) => {
			if (!Array.isArray(tuple) || tuple.length !== size) fail(`${path}[${index}]`, `must list ${size} strings.`);
			tuple.forEach((text, inner) => nonEmptyString(text, `${path}[${index}][${inner}]`));
		});
	}

	/* A layout as a format supplies it, resolved over the shipped one when
	   it `extends` it, and checked whole. Returns a frozen copy. */
	function resolveReportKitLayout(layout, path = 'layout', options = {}) {
		if (!isPlainObject(layout)) fail(path, 'must be an object.');
		if (layout.schema !== REPORT_KIT_LAYOUT_SCHEMA) fail(`${path}.schema`, `must be ${REPORT_KIT_LAYOUT_SCHEMA}.`);
		if (layout.schemaVersion !== 1) fail(`${path}.schemaVersion`, 'must be 1.');
		const given = Object.keys(layout).filter(key => !['schema', 'schemaVersion', 'extends'].includes(key));
		given.forEach(key => {
			if (!LAYOUT_KEYS.includes(key)) fail(path, `has an unknown key ${key}.`);
		});
		let resolved;
		if (layout.extends !== undefined) {
			if (layout.extends !== SHIPPED_KIT_ID) fail(`${path}.extends`, `must be ${SHIPPED_KIT_ID}.`);
			resolved = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
			given.forEach(key => { resolved[key] = JSON.parse(JSON.stringify(layout[key])); });
		} else {
			exactKeys(layout, ['schema', 'schemaVersion'].concat(LAYOUT_KEYS), path);
			resolved = JSON.parse(JSON.stringify(layout));
		}

		uniqueStrings(resolved.templateFields, `${path}.templateFields`, { allowEmpty: true });
		uniqueStrings(resolved.requiredHeadings, `${path}.requiredHeadings`);
		stringTuples(resolved.headingOrder, 2, `${path}.headingOrder`);
		uniqueStrings(resolved.markers, `${path}.markers`, { allowEmpty: true });
		stringTuples(resolved.markerBounds, 3, `${path}.markerBounds`);
		resolved.markerBounds.forEach(([marker], index) => {
			if (!resolved.markers.includes(marker)) fail(`${path}.markerBounds[${index}][0]`, 'must be one of the layout’s markers.');
		});
		nonEmptyString(resolved.manualHeading, `${path}.manualHeading`);
		validateLayoutAnchors(resolved.anchors, `${path}.anchors`);
		exactKeys(resolved.numberedHeadings, ['code', 'name', 'boundaryName', 'anchor', 'summary'], `${path}.numberedHeadings`);
		Object.entries(resolved.numberedHeadings).forEach(([key, text]) => nonEmptyString(text, `${path}.numberedHeadings.${key}`));
		if (!/^[a-z]+(?:-[a-z]+)*$/.test(resolved.numberedHeadings.code)) fail(`${path}.numberedHeadings.code`, 'must be lower-case words joined by hyphens.');
		if (!/^[a-z][a-zA-Z]*$/.test(resolved.numberedHeadings.summary)) fail(`${path}.numberedHeadings.summary`, 'must be a camel-case key.');
		nonEmptyString(resolved.contextParent, `${path}.contextParent`);
		if (!['inline', 'anchor'].includes(resolved.customisationPlacement)) fail(`${path}.customisationPlacement`, 'must be inline or anchor.');
		exactKeys(resolved.scopeIntro, ['match', 'withAddress', 'withoutAddress'], `${path}.scopeIntro`);
		Object.entries(resolved.scopeIntro).forEach(([key, text]) => nonEmptyString(text, `${path}.scopeIntro.${key}`));
		nonEmptyString(resolved.altFormatPrefix, `${path}.altFormatPrefix`);
		const qidPattern = options && options.allowCustomQuestions ? /^qx?-[a-z0-9-]+$/ : /^q-[a-z0-9-]+$/;
		if (!isPlainObject(resolved.questionHeadingLabels)) fail(`${path}.questionHeadingLabels`, 'must be an object.');
		Object.entries(resolved.questionHeadingLabels).forEach(([qid, label]) => {
			if (!qidPattern.test(qid)) fail(`${path}.questionHeadingLabels`, `names an invalid question id ${qid}.`);
			nonEmptyString(label, `${path}.questionHeadingLabels.${qid}`);
		});
		uniqueStrings(resolved.failOnYes, `${path}.failOnYes`, { allowEmpty: true });
		resolved.failOnYes.forEach(qid => {
			if (!qidPattern.test(qid)) fail(`${path}.failOnYes`, `names an invalid question id ${qid}.`);
		});
		delete resolved.extends;
		return deepFreeze(resolved);
	}

	function validateLayoutAnchor(anchor, layout, path) {
		const kinds = Object.keys(layout.anchors);
		const spec = isPlainObject(anchor) && typeof anchor.kind === 'string' && kinds.includes(anchor.kind) ? layout.anchors[anchor.kind] : null;
		if (!spec) fail(`${path}.kind`, `must be one of the layout’s anchor kinds: ${kinds.join(', ')}.`);
		exactKeys(anchor, ['kind'].concat(Object.keys(spec.fields)), path);
		Object.entries(spec.fields).forEach(([name, field]) => {
			const value = anchor[name];
			if (field.type === 'number') {
				positiveInteger(value, `${path}.${name}`);
				if (field.max !== undefined && value > field.max) fail(`${path}.${name}`, `must not exceed ${field.max}.`);
			} else {
				nonEmptyString(value, `${path}.${name}`);
			}
			if (field.oneOf && !field.oneOf.includes(value)) fail(`${path}.${name}`, `must be one of: ${field.oneOf.join(', ')}.`);
		});
		spec.headings.forEach(step => {
			if (step.names && !Object.prototype.hasOwnProperty.call(step.names, anchor[step.text])) {
				fail(`${path}.${step.text}`, 'has no heading text in the layout.');
			}
		});
	}

	/* A format's own contract, read by its layout: its areas sit under the
	   layout's anchor kinds, and every shared block equals the shipped
	   contract's, so a format changes where answers sit and what the
	   sections are called, never how an answer reads. A contract without a
	   severity block prints none. */
	function validateLayoutContract(value, layout, path = 'contract', options = {}) {
		if (!isPlainObject(value)) fail(path, 'must be an object.');
		const blocks = ['browser', 'automated'].concat(value.severity === undefined ? [] : ['severity'])
			.concat(value.assistiveTechnologies === undefined ? [] : ['assistiveTechnologies']);
		exactKeys(value, ['schema', 'schemaVersion', 'manual'].concat(blocks), path);
		if (value.schema !== 'fettle-report-content') fail(`${path}.schema`, 'must be fettle-report-content.');
		if (value.schemaVersion !== 1 && value.schemaVersion !== 2) fail(`${path}.schemaVersion`, 'must be 1 or 2.');
		exactKeys(value.manual, ['areas', 'fieldOrder', 'prose'], `${path}.manual`);
		const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);
		blocks.forEach(block => {
			if (block === 'severity') {
				const sev = value.severity;
				const shipped = contract.severity;
				if (!isPlainObject(sev)
					|| !same(sev.levels, shipped.levels)
					|| !same(sev.findingFieldOrder, shipped.findingFieldOrder)
					|| !same(sev.prose, shipped.prose)) {
					fail(`${path}.severity`, 'must equal the shipped contract.');
				}
				return;
			}
			if (!same(value[block], contract[block])) fail(`${path}.${block}`, 'must equal the shipped contract.');
		});
		if (!same(value.manual.fieldOrder, contract.manual.fieldOrder)) fail(`${path}.manual.fieldOrder`, 'must equal the shipped contract.');
		if (!same(value.manual.prose, contract.manual.prose)) fail(`${path}.manual.prose`, 'must equal the shipped contract.');
		if (!Array.isArray(value.manual.areas) || value.manual.areas.length === 0) fail(`${path}.manual.areas`, 'must be a non-empty array.');
		const ids = new Set();
		const labels = new Set();
		const anchors = new Set();
		const questionIds = new Set();
		value.manual.areas.forEach((area, index) => {
			const areaPath = `${path}.manual.areas[${index}]`;
			exactKeys(area, ['id', 'label', 'anchor', 'questionIds'], areaPath);
			nonEmptyString(area.id, `${areaPath}.id`);
			nonEmptyString(area.label, `${areaPath}.label`);
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(area.id)) fail(`${areaPath}.id`, 'must be a lower-case kebab-case identifier.');
			if (ids.has(area.id)) fail(`${path}.manual.areas`, `contains duplicate id ${area.id}.`);
			if (labels.has(area.label)) fail(`${path}.manual.areas`, `contains duplicate label ${area.label}.`);
			ids.add(area.id);
			labels.add(area.label);
			validateLayoutAnchor(area.anchor, layout, `${areaPath}.anchor`);
			const identity = JSON.stringify(Object.keys(area.anchor).sort().map(key => [key, area.anchor[key]]));
			if (anchors.has(identity)) fail(`${path}.manual.areas`, `contains duplicate anchor ${identity}.`);
			anchors.add(identity);
			const qidPattern = options && options.allowCustomQuestions ? /^qx?-[a-z0-9-]+$/ : /^q-[a-z0-9-]+$/;
			uniqueStrings(area.questionIds, `${areaPath}.questionIds`, { allowEmpty: true });
			area.questionIds.forEach(questionId => {
				if (!qidPattern.test(questionId)) fail(`${areaPath}.questionIds`, `contains invalid question id ${questionId}.`);
				if (questionIds.has(questionId)) fail(`${path}.manual.areas`, `maps question ${questionId} more than once.`);
				questionIds.add(questionId);
			});
		});
		return value;
	}

	// The shipped layout reads the shipped contract.
	validateLayoutContract(contract, resolveReportKitLayout(DEFAULT_LAYOUT, 'the shipped layout'), 'the shipped contract');

	const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
	const V3_SECTION_TOGGLES = Object.freeze([
		'executiveSummary', 'scope', 'methodology', 'sample', 'conformance',
		'automated', 'detailedFindings', 'severityScale', 'followUp',
		'statementInputs', 'additionalChecks', 'reviewAppendix',
	]);
	const V3_GROUPINGS = Object.freeze(['areas', 'wcag-principle', 'wcag-criterion', 'severity']);
	const V3_HEADING_KEYS = Object.freeze([
		'executiveSummary', 'scope', 'methodology', 'sample', 'conformance',
		'automated', 'detailedFindings', 'severityScale', 'followUp',
		'statementInputs', 'additionalChecks',
	]);
	const BCP47_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;

	const DEFAULT_V3_SECTIONS = deepFreeze({
		include: {
			executiveSummary: true,
			scope: true,
			methodology: true,
			sample: true,
			conformance: true,
			automated: true,
			detailedFindings: true,
			severityScale: true,
			followUp: true,
			statementInputs: true,
			additionalChecks: false,
			reviewAppendix: true,
		},
		grouping: 'areas',
		language: 'en-GB',
		headings: {},
	});

	function validateReportKitSections(sections, path) {
		if (!isPlainObject(sections)) fail(path, 'must be an object.');
		const allowed = ['include', 'grouping', 'language', 'headings'];
		Object.keys(sections).forEach(key => {
			if (!allowed.includes(key)) fail(path, `has an unknown key ${key}.`);
		});
		const normalized = {
			include: Object.assign({}, DEFAULT_V3_SECTIONS.include),
			grouping: DEFAULT_V3_SECTIONS.grouping,
			language: DEFAULT_V3_SECTIONS.language,
			headings: {},
		};
		if (sections.include !== undefined) {
			if (!isPlainObject(sections.include)) fail(`${path}.include`, 'must be an object.');
			Object.entries(sections.include).forEach(([key, flag]) => {
				if (!V3_SECTION_TOGGLES.includes(key)) fail(`${path}.include`, `has an unknown section ${key}.`);
				if (typeof flag !== 'boolean') fail(`${path}.include.${key}`, 'must be true or false.');
				normalized.include[key] = flag;
			});
		}
		if (sections.grouping !== undefined) {
			if (typeof sections.grouping !== 'string' || !V3_GROUPINGS.includes(sections.grouping)) {
				fail(`${path}.grouping`, `must be one of: ${V3_GROUPINGS.join(', ')}.`);
			}
			normalized.grouping = sections.grouping;
		}
		if (sections.language !== undefined) {
			if (typeof sections.language !== 'string' || !BCP47_RE.test(sections.language.trim())) {
				fail(`${path}.language`, 'must be a valid language tag such as en-GB or fr-FR.');
			}
			normalized.language = sections.language.trim();
		}
		if (sections.headings !== undefined) {
			if (!isPlainObject(sections.headings)) fail(`${path}.headings`, 'must be an object.');
			Object.entries(sections.headings).forEach(([key, heading]) => {
				if (!V3_HEADING_KEYS.includes(key)) fail(`${path}.headings`, `has an unknown heading key ${key}.`);
				nonEmptyString(heading, `${path}.headings.${key}`);
				if (/[<>]/.test(heading)) fail(`${path}.headings.${key}`, 'must not contain angle brackets.');
				normalized.headings[key] = heading.trim();
			});
		}
		return deepFreeze(normalized);
	}

	/* Construct a valid schemaVersion 3 modular report kit document over the
	   shipped contract and layout, allowing any subset of sections (including
	   omitting follow-up or statement inputs), optional severity printing,
	   custom findings grouping, opt-in custom pack checks, and custom language. */
	function buildModularReportKit(spec) {
		const opts = isPlainObject(spec) ? spec : {};
		const id = typeof opts.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(opts.id.trim())
			? opts.id.trim()
			: 'custom-report';
		const label = typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim() : 'Custom report';
		const kitContract = JSON.parse(JSON.stringify(contract));
		if (opts.printSeverity === false) delete kitContract.severity;
		else if (kitContract.severity && Array.isArray(kitContract.severity.kits)) kitContract.severity.kits = [id];
		const sections = {};
		if (isPlainObject(opts.include)) sections.include = JSON.parse(JSON.stringify(opts.include));
		if (typeof opts.grouping === 'string') sections.grouping = opts.grouping;
		if (typeof opts.language === 'string' && opts.language.trim()) sections.language = opts.language.trim();
		if (isPlainObject(opts.headings) && Object.keys(opts.headings).length) sections.headings = JSON.parse(JSON.stringify(opts.headings));
		const doc = {
			schema: REPORT_KIT_DOCUMENT_SCHEMA,
			schemaVersion: 3,
			id,
			label,
			contract: kitContract,
			layout: { schema: REPORT_KIT_LAYOUT_SCHEMA, schemaVersion: 1, extends: SHIPPED_KIT_ID },
			sections,
		};
		if (typeof opts.template === 'string' && opts.template) doc.template = opts.template;
		validateReportKitDocument(doc, 'modular report kit');
		return doc;
	}

	/* A supplied document as a validated report kit: { id, label, contract,
	   layout, template, sections, structure }. A version-1 document carries a whole
	   version-2 contract and takes the shipped layout and template; a version-2
	   document brings its own layout and may bring its own tagged Word
	   template, base64-encoded; a version-3 document adds modular section
	   controls, grouping, language and opt-in custom-check support; a
	   version-4 document holds its whole body as a structure of parts
	   (report-structure.js) in place of those controls. Versions 3 and 4 are
	   the Workbench's only: Python parity stays scoped to the shipped kits. */
	function validateReportKitDocument(document, path = 'report kit document') {
		if (!isPlainObject(document)) fail(path, 'must be an object.');
		if (document.schema !== REPORT_KIT_DOCUMENT_SCHEMA) fail(`${path}.schema`, `must be ${REPORT_KIT_DOCUMENT_SCHEMA}.`);
		if (![1, 2, 3, 4].includes(document.schemaVersion)) fail(`${path}.schemaVersion`, 'must be 1, 2, 3 or 4.');
		const version2Plus = document.schemaVersion >= 2;
		const version3 = document.schemaVersion === 3;
		const version4 = document.schemaVersion === 4;
		const keys = ['schema', 'schemaVersion', 'id', 'label', 'contract']
			.concat(version2Plus ? ['layout'] : [])
			.concat(version2Plus && document.template !== undefined ? ['template'] : [])
			.concat(version3 && document.sections !== undefined ? ['sections'] : [])
			.concat(version4 ? ['structure'] : []);
		exactKeys(document, keys, path);
		nonEmptyString(document.id, `${path}.id`);
		if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(document.id)) fail(`${path}.id`, 'must be a lower-case kebab-case identifier.');
		nonEmptyString(document.label, `${path}.label`);
		let layout = DEFAULT_LAYOUT;
		let sections = null;
		let structure = null;
		if (version2Plus) {
			const layoutOptions = version3 || version4 ? { allowCustomQuestions: true } : {};
			layout = resolveReportKitLayout(document.layout, `${path}.layout`, layoutOptions);
			validateLayoutContract(document.contract, layout, `${path}.contract`, layoutOptions);
			if (document.template !== undefined && (typeof document.template !== 'string' || !BASE64.test(document.template))) {
				fail(`${path}.template`, 'must be a base64-encoded Word document.');
			}
			if (version3) {
				sections = document.sections !== undefined
					? validateReportKitSections(document.sections, `${path}.sections`)
					: DEFAULT_V3_SECTIONS;
			}
			if (version4) {
				structure = reportStructure.validateStructure(document.structure, `${path}.structure`, { contract: document.contract, languagePattern: BCP47_RE });
			}
		} else {
			validateReportContentContract(document.contract);
			validateLayoutContract(document.contract, layout, `${path}.contract`);
		}
		return deepFreeze({
			id: document.id,
			label: document.label.trim(),
			schemaVersion: document.schemaVersion,
			contract: JSON.parse(JSON.stringify(document.contract)),
			layout,
			template: version2Plus && document.template !== undefined ? document.template : null,
			sections,
			structure,
		});
	}

	// One kit per available report format, keyed by the format id the
	// Workbench stores in its preferences and report-kit/report-kits.json
	// registers; tests/js/smoke_report_content_contract.js pins the shipped
	// keys to that registry. An unknown or missing id resolves to the
	// default format.
	const suppliedKits = {};
	const reportKitErrors = [];
	if (kitDocuments !== undefined && kitDocuments !== null && !Array.isArray(kitDocuments)) {
		reportKitErrors.push('the supplied report kit documents are not a list of documents');
	}
	(Array.isArray(kitDocuments) ? kitDocuments : []).forEach((document, index) => {
		const path = `report kit document ${index + 1}`;
		try {
			const kit = validateReportKitDocument(document, path);
			if (kit.id === SHIPPED_KIT_ID || Object.prototype.hasOwnProperty.call(suppliedKits, kit.id)) {
				fail(`${path}.id`, `repeats the report format ${kit.id}.`);
			}
			suppliedKits[kit.id] = kit;
		} catch (error) {
			reportKitErrors.push(error && error.message ? error.message : String(error));
		}
	});
	const kits = Object.freeze(Object.assign({
		[SHIPPED_KIT_ID]: Object.freeze({ id: SHIPPED_KIT_ID, label: 'Twelve test areas', schemaVersion: 1, contract: deepFreeze(contract), layout: DEFAULT_LAYOUT, template: null, sections: null, structure: null }),
	}, suppliedKits));
	const contracts = Object.freeze(Object.fromEntries(Object.entries(kits).map(([id, kit]) => [id, kit.contract])));

	function kitForId(kitId) {
		return Object.prototype.hasOwnProperty.call(kits, kitId) ? kits[kitId] : kits[SHIPPED_KIT_ID];
	}

	function contractForKit(kitId) {
		return kitForId(kitId).contract;
	}

	// ---- optional modules ----
	// What a check's optional modules print, for every format: the Word and
	// HTML reports compose by these rules (report-document.js), and the
	// Workbench's cards show and lock modules by them, so a card never hides
	// text the report prints.

	// The answer fields each optional module edits. A module is named by its
	// panel, which is not always one of its fields: the structured drafting
	// helpers edit three.
	const MODULE_FIELDS = Object.freeze({
		structuredDraft: Object.freeze(['component', 'observed', 'impact']),
		browserNote: Object.freeze(['browserNote']),
		passScope: Object.freeze(['passScope']),
		passResult: Object.freeze(['passResult']),
		passCaveat: Object.freeze(['passCaveat']),
		details: Object.freeze(['details']),
		naReason: Object.freeze(['naReason']),
		naCaveat: Object.freeze(['naCaveat']),
	});
	// For each answer state, the modules whose text the report prints:
	// 'always', or 'optional' while the answer keeps the module on. A module
	// a state does not name prints nothing in that state.
	const MODULE_PRINTING = Object.freeze({
		pass: Object.freeze({ passScope: 'optional', passResult: 'always', passCaveat: 'optional', details: 'optional', browserNote: 'optional' }),
		na: Object.freeze({ naReason: 'always', naCaveat: 'optional', details: 'optional', browserNote: 'always' }),
		fail: Object.freeze({ structuredDraft: 'always', details: 'optional', browserNote: 'optional' }),
	});
	const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const moduleRule = (key, state) => (hasOwn(MODULE_PRINTING, state) && hasOwn(MODULE_PRINTING[state], key) ? MODULE_PRINTING[state][key] : '');

	// Is an optional part of an answer switched on? Its own flag where the
	// answer carries one, else the fallback (on by default).
	function optionalEnabled(answer, key, fallback) {
		const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
		const flags = isRecord(answer) && isRecord(answer.optionalFields) ? answer.optionalFields : {};
		if (hasOwn(flags, key)) return !!flags[key];
		return fallback === undefined ? true : fallback;
	}

	// Does the report print a module's text, where it holds any, for an
	// answer in this state ('pass', 'na' or 'fail')?
	function modulePrints(answer, key, state) {
		const rule = moduleRule(key, state);
		return rule === 'always' || (rule === 'optional' && optionalEnabled(answer, key));
	}

	const modules = Object.freeze({
		FIELDS: MODULE_FIELDS,
		optionalEnabled,
		prints: modulePrints,
		// Does the report print a module's text in this state whatever the
		// answer's flag says?
		alwaysPrinted: (key, state) => moduleRule(key, state) === 'always',
	});

	return Object.freeze({
		contract: contracts[SHIPPED_KIT_ID],
		modules,
		contracts,
		contractForKit,
		kits,
		kitForId,
		rawJson,
		reportKitErrors: Object.freeze(reportKitErrors),
		DEFAULT_LAYOUT,
		DEFAULT_V3_SECTIONS,
		V3_SECTION_TOGGLES,
		V3_GROUPINGS,
		REPORT_KIT_DOCUMENT_SCHEMA,
		REPORT_KIT_LAYOUT_SCHEMA,
		SHIPPED_KIT_ID,
		buildModularReportKit,
		resolveReportKitLayout,
		validateLayoutContract,
		validateReportContentContract,
		validateReportKitDocument,
	});
}));
