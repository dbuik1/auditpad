/* Smoke test — export contract with the Workbench (Scanner side).
   Builds the versioned envelope from a representative session and checks
   every rule the Workbench merge-import relies on: finding shape, severity
   stripped, advisory and unresolved needs-review excluded, resolved reviews
   included, page/element/coverage payloads consistent. */
'use strict';

const fs = require('fs');
const path = require('path');
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { functionBody, functionSource } = require('../../tests/js/helpers/source-text.js');

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

function makeFinding(overrides) {
	return Object.assign({
		id: 'sf-v-image-alt-abc',
		ruleId: 'image-alt',
		status: 'violation',
		advisory: false,
		severity: 'critical',
		description: 'Images do not have a text alternative, so their content is not available to screen reader users.',
		wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		pageUrl: 'https://www.example.org/library',
		pageTitle: 'Library',
		elements: [{ target: '#hero img', html: '<img src="hero.png">' }],
		elementCount: 1,
		recommendation: 'Ensure all images have a meaningful text alternative.',
		recommendationKind: 'curated-recommendation',
		screenshot: 'data:image/png;base64,AAA',
		capturedAt: '2026-07-14T10:00:00.000Z',
		browser: { name: 'Google Chrome', version: '138' },
		engine: { name: 'axe-core', version: '4.12.1' },
		tool: 'Auditpad Scanner',
		resolution: null,
	}, overrides);
}

const session = {
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	// Adopted from the Workbench: trailing slash and case differences must
	// not stop the workbenchId travelling on the exported page.
	samplePlan: [{ workbenchId: 'wb-home', name: 'Library', url: 'https://www.example.org/Library/' }],
	pages: {
		'https://www.example.org/library': {
			url: 'https://www.example.org/library',
			title: 'Library',
			scannedAt: '2026-07-14T10:00:00.000Z',
			elementTypes: ['images', 'forms'],
			violationCount: 2,
		},
		'https://www.example.org/contact': {
			url: 'https://www.example.org/contact',
			title: 'Contact us',
			scannedAt: '2026-07-14T11:00:00.000Z',
			elementTypes: ['forms'],
			violationCount: 0,
		},
	},
	findings: [
		makeFinding({}),
		// Same rule and criteria on a second page, without a screenshot of its
		// own: cross-page dedupe must fold this into the first finding.
		makeFinding({
			id: 'sf-v-image-alt-def',
			pageUrl: 'https://www.example.org/contact',
			pageTitle: 'Contact us',
			screenshot: null,
			elementCount: 2,
		}),
		makeFinding({
			id: 'sf-v-multi',
			ruleId: 'select-name',
			wcagCriteria: [
				{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' },
				{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' },
			],
			description: 'Select elements do not have an accessible name.',
		}),
		// Advisory result — must never export as a WCAG finding.
		makeFinding({ id: 'sf-v-region', ruleId: 'region', advisory: true, wcagCriteria: [], description: 'Content sits outside landmarks.' }),
		// Unresolved needs-review — must not export as a finding, but must
		// export as a manual-check pointer.
		makeFinding({
			id: 'sf-nr-1',
			ruleId: 'color-contrast',
			status: 'needsReview',
			wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
			checkGuidance: 'Use an eyedropper on the flagged text and confirm at least 4.5:1.',
			workbenchQuestions: ['q-p2-error-contrast'],
			contrastMeasure: { version: 2, elements: [{ target: '#hero img', worst: 3.91, best: 5.12, required: 4.5, largeText: false, uniform: false, coverage: 0.2, tier: 'undecidable', reason: '' }] },
		}),
		// Needs-review resolved as a finding — must export.
		makeFinding({
			id: 'sf-nr-2',
			ruleId: 'color-contrast',
			status: 'needsReview',
			pageUrl: 'https://www.example.org/contact',
			pageTitle: 'Contact us',
			wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
			description: 'Text over the banner image does not have sufficient contrast.',
			resolution: { outcome: 'finding', note: 'Checked with the eyedropper: 2.9:1.' },
		}),
		// Needs-review resolved as no issue — must not export.
		makeFinding({ id: 'sf-nr-3', ruleId: 'color-contrast', status: 'needsReview', resolution: { outcome: 'no-issue', note: '' } }),
		// Needs-review with NO mapped Workbench question (WCAG 2.5.8 target
		// size has no checklist question). It stays in the occurrence-level
		// review ledger even though no checklist pointer can attach to it.
		makeFinding({
			id: 'sf-nr-4',
			ruleId: 'scanner-target-size',
			status: 'needsReview',
			wcagCriteria: [{ wcag: '2.5.8', wcagText: '2.5.8 Target Size (Minimum)' }],
			description: 'Small touch targets were detected on this page.',
			checkGuidance: 'Measure each flagged control and confirm it is at least 24 by 24 CSS pixels.',
			workbenchQuestions: [],
			resolution: { outcome: 'manual', note: 'Measure the toolbar buttons.' },
		}),
		// Needs-review mapped to the accessible-authentication question —
		// WCAG 3.3.8 detections export as pointers to q-p2-auth.
		makeFinding({
			id: 'sf-nr-5',
			ruleId: 'scanner-captcha',
			status: 'needsReview',
			wcagCriteria: [{ wcag: '3.3.8', wcagText: '3.3.8 Accessible Authentication (Minimum)' }],
			description: 'A CAPTCHA challenge was detected on this page.',
			checkGuidance: 'Attempt the flagged CAPTCHA using only a screen reader and again using only the keyboard.',
			workbenchQuestions: ['q-p2-auth'],
			stateLabel: 'Sign-in dialog open',
			resolution: { outcome: 'manual', note: 'Test this with the authentication account.' },
		}),
	],
};

const data = ScannerExport.buildScannerExport(session, { exportedAt: '2026-07-14T12:00:00.000Z' });

check('envelope is versioned', data.format === 'accessibility-audit-scanner-export' && data.version === 1);
check('scanner, engine and browser identified', data.scanner.name === 'Auditpad Scanner' && data.engine.version === '4.12.1' && data.browser.name === 'Google Chrome');
check('a legacy session without a persisted run id does not declare the strict identity contract',
	!('identityVersion' in data)
	&& data.run.id === null
	&& data.run.identitySource === 'legacy-unavailable'
	&& data.findings.every(finding => !('identityVersion' in finding)
		&& finding.sourceFindings.every(source => source.identitySource === 'content-derived')
		&& finding.occurrences.every(occurrence => occurrence.identitySource === 'content-derived')));

check('sample pages carry id, name and url', data.samplePages.length === 2 && data.samplePages.every(p => p.id && p.name && p.url));

check('only violations and resolved-as-finding reviews export', data.findings.length === 3);
check('advisory findings are never exported', !data.findings.some(f => f.ruleId === 'region'));
check('unresolved and no-issue reviews are not exported',
	!data.findings.some(f => f.id === 'sf-nr-1') && !data.findings.some(f => f.id === 'sf-nr-3'));

const first = data.findings[0];
check('finding uses the Workbench automated shape',
	first.section === 'p1-automated'
	&& first.tool === 'Auditpad Scanner'
	&& typeof first.description === 'string'
	&& Array.isArray(first.wcagCriteria)
	&& typeof first.image === 'string'
	&& Array.isArray(first.pages));
check('legacy wcag/wcagText mirror the first criterion', first.wcag === '1.1.1' && first.wcagText === '1.1.1 Non-text Content');
check('severity is stripped on export', data.findings.every(f => !('severity' in f) && !('impact' in f)));
check('finding pages reference exported sample pages', (() => {
	const ids = new Set(data.samplePages.map(p => p.id));
	return data.findings.every(f => f.pages.every(id => ids.has(id)) && f.page === f.pages[0]);
})());

const multi = data.findings.find(f => f.ruleId === 'select-name');
check('multi-criterion findings keep all criteria', multi.wcagCriteria.length === 2);

// ---- Cross-page dedupe ----

const merged = data.findings.find(f => f.ruleId === 'image-alt');
const libraryPage = data.samplePages.find(p => p.url.endsWith('/library'));
const contactPageRef = data.samplePages.find(p => p.url.endsWith('/contact'));
check('same rule and criteria across pages merges into one multi-page finding',
	data.findings.filter(f => f.ruleId === 'image-alt').length === 1
	&& merged.pages.length === 2
	&& merged.pages.includes(libraryPage.id)
	&& merged.pages.includes(contactPageRef.id));
check('the merged finding keeps one representative screenshot', merged.image === 'data:image/png;base64,AAA');
check('the follow-up recommendation travels on the export', merged.recommendation === 'Ensure all images have a meaningful text alternative.');
check('the merged finding sums its element count', merged.elementCount === 3);
check('different criteria sets never merge', data.findings.filter(f => f.ruleId === 'color-contrast').length === 1 && data.findings.length === 3);

// ---- Lossless identity and occurrence contract ----

const identitySession = {
	runId: 'scan-run-20260714-1',
	startedAt: '2026-07-14T09:55:00.000Z',
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	samplePlan: [],
	pages: {
		'https://www.example.org/library': {
			id: 'scanner-page-library',
			title: 'Library',
			scannedAt: '2026-07-14T10:00:00.000Z',
			elementTypes: ['images'],
			violationCount: 1,
		},
		'https://www.example.org/contact': {
			sourcePageId: 'scanner-page-contact',
			title: 'Contact us',
			scannedAt: '2026-07-14T11:00:00.000Z',
			elementTypes: ['images'],
			violationCount: 1,
		},
	},
	findings: [
		makeFinding({
			id: 'source-finding-library',
			identityVersion: 1,
			screenshotOccurrenceId: 'source-finding-library-o2',
			elements: [{ target: '#stale-alias', remediation: 'This compatibility alias must not be exported.' }],
			elementCount: 2,
			occurrences: [
				{
					id: 'source-finding-library-o1',
					identityVersion: 1,
					fingerprintVersion: 1,
					fingerprint: 'ofp1-library-hero',
					target: '#hero img',
					targetPath: ['#hero img'],
					html: '<img src="hero.png">',
					remediation: 'Add alternative text to the hero image.',
					remediationKind: 'detector-guidance',
					check: { any: [{ id: 'has-alt', message: 'Element does not have an alt attribute.' }], all: [], none: [] },
					capture: { image: 'data:image/png;base64,OCCURRENCE_A', capturedAt: '2026-07-14T10:00:01.000Z' },
				},
				{
					id: 'source-finding-library-o2',
					identityVersion: 1,
					fingerprintVersion: 1,
					fingerprint: 'ofp1-library-card',
					target: '.card img',
					targetPath: ['.card img'],
					html: '<img src="card.png" alt="">',
					remediation: 'Replace the empty alternative text on the linked card image.',
					check: { any: [], all: [{ id: 'non-empty-alt' }], none: [] },
					capture: null,
				},
			],
		}),
		makeFinding({
			id: 'source-finding-contact',
			identityVersion: 1,
			pageUrl: 'https://www.example.org/contact',
			pageTitle: 'Contact us',
			description: 'A separately authored description for the same rule and state.',
			recommendation: 'A separately authored recommendation.',
			recommendationKind: 'tester-recommendation',
			screenshot: 'data:image/png;base64,BBB',
			elements: [{ target: '#legacy-alias' }],
			elementCount: 1,
			occurrences: [{
				id: 'source-finding-contact-o1',
				identityVersion: 1,
				fingerprintVersion: 1,
				fingerprint: 'ofp1-contact-logo',
				target: '.contact-logo',
				targetPath: ['.contact-logo'],
				html: '<img class="contact-logo">',
				remediation: 'Add alternative text to the contact logo.',
				check: { any: [{ id: 'has-alt' }], all: [], none: [] },
				capture: { image: 'data:image/png;base64,OCCURRENCE_B', capturedAt: '2026-07-14T11:00:01.000Z' },
			}],
		}),
	],
};

const identityData = ScannerExport.buildScannerExport(identitySession, { exportedAt: '2026-07-14T12:00:00.000Z' });
const identityMerged = identityData.findings.find(finding => finding.ruleId === 'image-alt');
check('identity additions do not change format version 1', identityData.version === 1 && identityData.identityVersion === ScannerExport.IDENTITY_VERSION);
check('run provenance uses the persisted run id and keeps top-level projections',
	identityData.run.id === 'scan-run-20260714-1'
	&& identityData.run.identitySource === 'persisted'
	&& identityData.run.startedAt === '2026-07-14T09:55:00.000Z'
	&& identityData.run.scanner.version === identityData.scanner.version
	&& identityData.run.engine.version === identityData.engine.version
	&& identityData.run.browser.name === identityData.browser.name);
check('modern identity groups the same rule and state without using mutable prose',
	identityData.findings.length === 1 && identityMerged.sourceFindings.length === 2);
check('consolidation retains every stable source finding and page id',
	JSON.stringify(identityMerged.sourceFindingIds) === JSON.stringify(['source-finding-library', 'source-finding-contact'])
	&& JSON.stringify(identityMerged.sourcePageIds) === JSON.stringify(['scanner-page-library', 'scanner-page-contact'])
	&& identityData.samplePages.some(page => page.sourcePageId === 'scanner-page-library' && page.sourcePageIdentity === 'persisted')
	&& identityData.samplePages.some(page => page.sourcePageId === 'scanner-page-contact' && page.sourcePageIdentity === 'persisted'));
check('consolidation retains every source description, recommendation and screenshot',
	identityMerged.sourceFindings[0].description !== identityMerged.sourceFindings[1].description
	&& identityMerged.sourceFindings[0].recommendation !== identityMerged.sourceFindings[1].recommendation
	&& JSON.stringify(identityMerged.sourceFindings.map(source => source.screenshot)) === JSON.stringify(['data:image/png;base64,AAA', 'data:image/png;base64,BBB']));
check('guidance provenance stays distinct through consolidation',
	identityMerged.recommendationKind === 'curated-recommendation'
	&& identityMerged.sourceFindings[0].recommendationKind === 'curated-recommendation'
	&& identityMerged.sourceFindings[1].recommendationKind === 'tester-recommendation'
	&& identityMerged.occurrences[0].remediationKind === 'detector-guidance');
check('the representative screenshot retains its exact occurrence provenance without a format-version change',
	identityData.version === 1
	&& identityMerged.screenshotOccurrenceId === 'source-finding-library-o2'
	&& identityMerged.sourceFindings[0].screenshotOccurrenceId === 'source-finding-library-o2'
	&& !('screenshotOccurrenceId' in identityMerged.sourceFindings[1]));
check('occurrences are preferred to the elements compatibility alias and remain lossless',
	identityMerged.occurrences.length === 3
	&& !identityMerged.occurrences.some(occurrence => occurrence.target === '#stale-alias' || occurrence.target === '#legacy-alias')
	&& identityMerged.occurrences[0].remediation === 'Add alternative text to the hero image.'
	&& identityMerged.occurrences[1].check.all[0].id === 'non-empty-alt'
	&& identityMerged.occurrences[2].capture.image === 'data:image/png;base64,OCCURRENCE_B');
check('every occurrence links to its source finding and source page',
	identityMerged.occurrences.every(occurrence => identityMerged.sourceFindingIds.includes(occurrence.sourceFindingId)
		&& identityMerged.sourcePageIds.includes(occurrence.sourcePageId)
		&& identityMerged.pages.includes(occurrence.pageId)));
check('the lossless identity export validates clean', ScannerExport.validateScannerExport(identityData).length === 0);
check('identity validation rejects a broken occurrence source reference', (() => {
	const broken = JSON.parse(JSON.stringify(identityData));
	broken.findings[0].occurrences[0].sourceFindingId = 'missing-source';
	return ScannerExport.validateScannerExport(broken).length > 0;
})());
check('identity validation rejects an unrecognised guidance kind', (() => {
	const broken = JSON.parse(JSON.stringify(identityData));
	broken.findings[0].occurrences[0].remediationKind = 'verified-correction';
	return ScannerExport.validateScannerExport(broken).length > 0;
})());
check('identity validation rejects a persisted run without its id', (() => {
	const broken = JSON.parse(JSON.stringify(identityData));
	broken.run.id = null;
	return ScannerExport.validateScannerExport(broken).length > 0;
})());
check('validation keeps accepting the legacy shape when identityVersion is absent', ScannerExport.validateScannerExport({
	format: 'accessibility-audit-scanner-export',
	version: 1,
	samplePages: [{ id: 'legacy-page', name: 'Legacy page', url: 'https://example.com' }],
	findings: [{
		id: 'legacy-finding', section: 'p1-automated', tool: 'Auditpad Scanner', description: 'Legacy finding.',
		wcag: '1.1.1', wcagText: '1.1.1 Non-text Content', wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
		page: 'legacy-page', pages: ['legacy-page'], image: 'data:image/png;base64,LEGACY',
	}],
}) .length === 0);

// ---- Workbench page-id round-trip ----

check('adopted Workbench pages carry their workbenchId despite URL case/slash differences', libraryPage.workbenchId === 'wb-home');
check('pages the Workbench has never seen carry no workbenchId', !('workbenchId' in contactPageRef));

const resolvedReview = data.findings.find(f => f.id === 'sf-nr-2');
const contactPage = data.samplePages.find(p => p.url === 'https://www.example.org/contact');
check('resolved review exports against its own page', resolvedReview.pages[0] === contactPage.id);

check('element inventory keyed by Workbench type ids and page ids', (() => {
	const libraryPage = data.samplePages.find(p => p.url.endsWith('/library'));
	return JSON.stringify(data.elementInventory.images) === JSON.stringify([libraryPage.id])
		&& data.elementInventory.forms.length === 2;
})());

check('coverage records every scanned page including clean ones', (() => {
	const clean = data.coverage.find(c => c.url.endsWith('/contact'));
	return data.coverage.length === 2 && clean && clean.violationsFound === 0 && clean.scannedAt;
})());

// ---- Manual-check pointers ----

check('unresolved needs-review items export as manual-check pointers', (() => {
	const pointer = (data.manualChecks || []).find(m => m.ruleId === 'color-contrast');
	const libraryRef = data.samplePages.find(p => p.url.endsWith('/library'));
	return data.manualChecks.length === 2
		&& pointer
		&& pointer.check === 'Use an eyedropper on the flagged text and confirm at least 4.5:1.'
		&& JSON.stringify(pointer.questions) === JSON.stringify(['q-p2-error-contrast'])
		&& pointer.pages.length === 1 && pointer.pages[0] === libraryRef.id
		&& JSON.stringify(pointer.sourceReviewItemIds) === JSON.stringify(['sf-nr-1']);
})());
check('resolved reviews (finding or no-issue) are not pointers',
	!(data.manualChecks || []).some(m => m.description.includes('banner image')));
check('unmapped needs-review items do not export a dangling checklist pointer',
	!(data.manualChecks || []).some(m => m.ruleId === 'scanner-target-size'));
check('3.3.8 detections export as pointers to the authentication question', (() => {
	const pointer = (data.manualChecks || []).find(m => m.ruleId === 'scanner-captcha');
	return pointer
		&& JSON.stringify(pointer.questions) === JSON.stringify(['q-p2-auth'])
		&& JSON.stringify(pointer.sourceReviewItemIds) === JSON.stringify(['sf-nr-5']);
})());

// The occurrence-level ledger is the lossless source. Presentation pointers
// may group mapped reminders, but every needs-review item keeps its stable
// source id, explicit disposition and page/state/element context here.
check('every needs-review occurrence exports in the review ledger',
	Array.isArray(data.reviewItems) && data.reviewItems.length === 5
	&& ['sf-nr-1', 'sf-nr-2', 'sf-nr-3', 'sf-nr-4', 'sf-nr-5'].every(id => data.reviewItems.some(item => item.id === id)));
check('review-ledger source ids are stable and unique',
	new Set(data.reviewItems.map(item => item.id)).size === data.reviewItems.length);
check('review dispositions preserve unresolved, finding and no-issue decisions', (() => {
	const dispositions = Object.fromEntries(data.reviewItems.map(item => [item.id, item.disposition]));
	return dispositions['sf-nr-1'] === 'unresolved'
		&& dispositions['sf-nr-2'] === 'finding'
		&& dispositions['sf-nr-3'] === 'no-issue'
		&& dispositions['sf-nr-4'] === 'manual'
		&& dispositions['sf-nr-5'] === 'manual';
})());
check('an unmapped review keeps its decision note and explicit page, criteria and element context', (() => {
	const item = data.reviewItems.find(review => review.id === 'sf-nr-4');
	return !!item
		&& item.questions.length === 0
		&& item.note === 'Measure the toolbar buttons.'
		&& item.context.pageId === libraryPage.id
		&& item.context.pageUrl === 'https://www.example.org/library'
		&& item.context.wcagCriteria[0].wcag === '2.5.8'
		&& item.context.elements[0].target === '#hero img';
})());
check('a measured contrast review carries each element\'s measure for the Workbench', (() => {
	const item = data.reviewItems.find(review => review.id === 'sf-nr-1');
	const measure = item && item.context.elements[0].measure;
	return !!measure && measure.worst === 3.91 && measure.best === 5.12 && measure.required === 4.5
		&& measure.tier === 'undecidable' && measure.largeText === false && !('coverage' in measure);
})());
check('a mapped review keeps its state label and question mapping', (() => {
	const item = data.reviewItems.find(review => review.id === 'sf-nr-5');
	return !!item
		&& JSON.stringify(item.questions) === JSON.stringify(['q-p2-auth'])
		&& item.context.stateLabel === 'Sign-in dialog open'
		&& item.context.wcagCriteria[0].wcag === '3.3.8';
})());

check('a well-formed export validates clean', ScannerExport.validateScannerExport(data).length === 0);

// ---- Page-state scans: state labels in the export ----
// A state is a labelled scan of an existing sample page. The dedupe key
// gains the state label, so base and state findings never fold; the same
// state across pages still folds; exported state findings carry stateLabel
// (additive, no version bump); elementInventory unions base and state
// detections per page.

const stateSession = {
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	samplePlan: [],
	pages: {
		'https://www.example.org/home': {
			url: 'https://www.example.org/home',
			title: 'Home',
			scannedAt: '2026-07-20T10:00:00.000Z',
			elementTypes: ['images'],
			violationCount: 1,
			states: [{
				label: 'Cookie settings dialog open',
				signature: 'dialog|cookie settings|div',
				scannedAt: '2026-07-20T10:05:00.000Z',
				violationCount: 1,
				needsReviewCount: 0,
				elementTypes: ['forms'],
				elementDetail: [{ type: 'forms', count: 1 }],
			}],
		},
		'https://www.example.org/search': {
			url: 'https://www.example.org/search',
			title: 'Search',
			scannedAt: '2026-07-20T11:00:00.000Z',
			elementTypes: ['forms'],
			violationCount: 1,
		},
	},
	findings: [
		// Base finding on Home.
		makeFinding({
			id: 'sf-base-btn',
			ruleId: 'button-name',
			description: 'Buttons do not have an accessible name.',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
			pageUrl: 'https://www.example.org/home',
			pageTitle: 'Home',
		}),
		// State finding on Home with an IDENTICAL rule, criteria set and
		// description — the state label alone must keep it separate.
		makeFinding({
			id: 'sf-state-btn-home',
			ruleId: 'button-name',
			description: 'Buttons do not have an accessible name.',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
			pageUrl: 'https://www.example.org/home',
			pageTitle: 'Home',
			stateLabel: 'Cookie settings dialog open',
		}),
		// The SAME state finding on a second page — must fold into one
		// multi-page state finding.
		makeFinding({
			id: 'sf-state-btn-search',
			ruleId: 'button-name',
			description: 'Buttons do not have an accessible name.',
			wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
			pageUrl: 'https://www.example.org/search',
			pageTitle: 'Search',
			screenshot: null,
			stateLabel: 'Cookie settings dialog open',
		}),
	],
};

const stateData = ScannerExport.buildScannerExport(stateSession, { exportedAt: '2026-07-20T12:00:00.000Z' });
const stateHomePage = stateData.samplePages.find(p => p.url.endsWith('/home'));
const stateSearchPage = stateData.samplePages.find(p => p.url.endsWith('/search'));
const buttonFindings = stateData.findings.filter(f => f.ruleId === 'button-name');

check('a base finding and a state finding with identical rule, criteria and description do not fold', buttonFindings.length === 2);
const baseButton = buttonFindings.find(f => !('stateLabel' in f));
const stateButton = buttonFindings.find(f => f.stateLabel === 'Cookie settings dialog open');
check('the state finding exports with its stateLabel', !!stateButton);
check('the base finding carries no stateLabel field at all', !!baseButton && !('stateLabel' in baseButton));
check('the same state on two pages folds to one multi-page state finding',
	!!stateButton && stateButton.pages.length === 2
	&& stateButton.pages.includes(stateHomePage.id)
	&& stateButton.pages.includes(stateSearchPage.id));
check('the element inventory unions base and state detections per page', (() => {
	// Home's base scan saw images; its state entry saw forms — both belong
	// to Home. Search's base scan saw forms.
	return JSON.stringify(stateData.elementInventory.images) === JSON.stringify([stateHomePage.id])
		&& Array.isArray(stateData.elementInventory.forms)
		&& stateData.elementInventory.forms.length === 2
		&& stateData.elementInventory.forms.includes(stateHomePage.id)
		&& stateData.elementInventory.forms.includes(stateSearchPage.id);
})());
check('a state-carrying export still validates clean (validation unchanged)', ScannerExport.validateScannerExport(stateData).length === 0);
check('a page with scanned states exports their labels additively',
	JSON.stringify(stateHomePage.states) === JSON.stringify(['Cookie settings dialog open']));
check('a page without scanned states carries no states field at all',
	!!stateSearchPage && !('states' in stateSearchPage));

// ---- State records and state ids ----
// A stored state record exports as a stateScans entry; a record from before
// states carried an id exports with the manual id its label gives, as kind
// and origin manual. Every exported stateLabel gains the stateId beside it,
// and a manual-check pointer names the page states it was raised in.
check('a legacy state record exports as a manual stateScans entry with the label-derived id', (() => {
	const scans = stateHomePage.stateScans || [];
	return scans.length === 1
		&& scans[0].id === 'manual|cookie settings dialog open'
		&& scans[0].kind === 'manual' && scans[0].origin === 'manual'
		&& scans[0].trigger === null
		&& Array.isArray(scans[0].openWith) && scans[0].openWith.length === 0
		&& Array.isArray(scans[0].alsoOnPage) && scans[0].alsoOnPage.length === 0
		&& scans[0].violationCount === 1;
})());
check('a legacy state finding exports the label-derived stateId on the finding, its sources and occurrences',
	!!stateButton && stateButton.stateId === 'manual|cookie settings dialog open'
	&& stateButton.sourceFindings.every(source => source.stateId === 'manual|cookie settings dialog open')
	&& stateButton.occurrences.every(occurrence => occurrence.stateId === 'manual|cookie settings dialog open'));
check('a base finding carries no stateId field at all', !!baseButton && !('stateId' in baseButton));

const detectedId = 'dialog|newsletter sign-up|div#newsletter';
const detectedSession = {
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	samplePlan: [],
	pages: {
		'https://www.example.org/events': {
			url: 'https://www.example.org/events',
			title: 'Events',
			scannedAt: '2026-07-21T10:00:00.000Z',
			elementTypes: [],
			violationCount: 0,
			states: [{
				id: detectedId,
				label: 'Newsletter sign-up dialog open',
				kind: 'dialog',
				origin: 'detected',
				trigger: { name: 'Sign up', role: 'button' },
				openWith: [],
				signature: 'dialog|newsletter sign-up|div',
				scannedAt: '2026-07-21T10:05:00.000Z',
				violationCount: 1,
				needsReviewCount: 1,
				sharedInstanceCount: 2,
				alsoOnPage: [{ ruleId: 'region', findingId: 'sf-base-region', occurrenceId: 'occ-1', holder: 'page' }],
				elementTypes: ['forms'],
			}],
		},
	},
	findings: [
		makeFinding({
			id: 'sf-detected-label',
			ruleId: 'label',
			description: 'Form fields do not have labels.',
			wcagCriteria: [{ wcag: '1.3.1', wcagText: '1.3.1 Info and Relationships' }],
			pageUrl: 'https://www.example.org/events',
			pageTitle: 'Events',
			stateLabel: 'Newsletter sign-up dialog open',
			stateId: detectedId,
		}),
		makeFinding({
			id: 'sf-detected-review',
			ruleId: 'color-contrast',
			status: 'needsReview',
			advisory: false,
			description: 'Text contrast could not be measured.',
			wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
			workbenchQuestions: ['q-p2-error-contrast'],
			pageUrl: 'https://www.example.org/events',
			pageTitle: 'Events',
			stateLabel: 'Newsletter sign-up dialog open',
			stateId: detectedId,
		}),
	],
};
const detectedData = ScannerExport.buildScannerExport(detectedSession, { exportedAt: '2026-07-21T12:00:00.000Z' });
const eventsPage = detectedData.samplePages.find(p => p.url.endsWith('/events'));
const detectedScan = eventsPage && eventsPage.stateScans && eventsPage.stateScans[0];
check('a detected state record exports its id, kind, origin, trigger and counts',
	!!detectedScan && detectedScan.id === detectedId && detectedScan.kind === 'dialog'
	&& detectedScan.origin === 'detected'
	&& detectedScan.trigger && detectedScan.trigger.name === 'Sign up' && detectedScan.trigger.role === 'button'
	&& detectedScan.needsReviewCount === 1 && detectedScan.sharedInstanceCount === 2);
check('a detected state record exports what it shares with the page',
	!!detectedScan && detectedScan.alsoOnPage.length === 1
	&& detectedScan.alsoOnPage[0].findingId === 'sf-base-region' && detectedScan.alsoOnPage[0].holder === 'page');
check('a detected state finding exports its stored stateId',
	detectedData.findings.some(f => f.ruleId === 'label' && f.stateId === detectedId));
const detectedReview = (detectedData.reviewItems || []).find(item => item.ruleId === 'color-contrast');
check('a review item raised in a state carries its stateId in the context',
	!!detectedReview && detectedReview.context.stateId === detectedId);
const detectedPointer = (detectedData.manualChecks || []).find(m => m.ruleId === 'color-contrast');
check('a manual-check pointer names the page state it was raised in',
	!!detectedPointer && Array.isArray(detectedPointer.pageStates) && detectedPointer.pageStates.length === 1
	&& detectedPointer.pageStates[0].pageId === eventsPage.id
	&& detectedPointer.pageStates[0].stateId === detectedId);
check('an export with detected state records validates clean', ScannerExport.validateScannerExport(detectedData).length === 0);
check('validation refuses a state record without an id or with an unknown kind', (() => {
	const broken = JSON.parse(JSON.stringify(detectedData));
	broken.samplePages[0].stateScans.push({ id: '', label: 'Panel open', kind: 'drawer', origin: 'detected', openWith: [], alsoOnPage: [] });
	const problems = ScannerExport.validateScannerExport(broken);
	return problems.length === 2;
})());
check('validation names a state that points at a state the page does not export', (() => {
	const broken = JSON.parse(JSON.stringify(detectedData));
	const scan = broken.samplePages.find(p => p.url.endsWith('/events')).stateScans[0];
	scan.openWith = ['menu|basket|nav#basket'];
	scan.alsoOnPage.push({ ruleId: 'label', findingId: 'sf-gone', occurrenceId: 'occ-9', holder: 'tab|delivery|div#delivery' });
	const problems = ScannerExport.validateScannerExport(broken);
	return problems.length === 1
		&& problems[0].includes('menu|basket|nav#basket') && problems[0].includes('tab|delivery|div#delivery');
})());
check('a page record exports no openAtScan field', (() => {
	const session = JSON.parse(JSON.stringify(detectedSession));
	session.pages['https://www.example.org/events'].openAtScan = ['dialog|consent|div#consent'];
	const data = ScannerExport.buildScannerExport(session, { exportedAt: '2026-07-21T12:00:00.000Z' });
	return !JSON.stringify(data).includes('openAtScan') && !JSON.stringify(data).includes('dialog|consent');
})());

// ---- Advisory content-style pathway (passes B and C) ----
// Content-style pseudo-rules (shared/content-style.js) carry no WCAG tags,
// so they normalise as advisory with an empty criteria set. Whatever the
// auditor does with them, they must never leave the Scanner as WCAG
// findings. The pointer rule is asymmetric by design (pass C): a
// NON-advisory item resolved 'finding' exports a real finding, so its
// pointer would duplicate it and is dropped; an ADVISORY item resolved
// 'finding' can never export a finding, so its pointer is kept — dropping
// it would silently discard the auditor's judgement. 'no-issue' always
// drops both the finding and the pointer.

const styleSession = {
	scannerVersion: '0.1.0',
	engineVersion: '4.12.1',
	browser: { name: 'Google Chrome', version: '138' },
	samplePlan: [],
	pages: {
		'https://www.example.org/news': {
			url: 'https://www.example.org/news',
			title: 'News',
			scannedAt: '2026-07-23T10:00:00.000Z',
			elementTypes: [],
			violationCount: 0,
		},
	},
	findings: [
		// Unresolved needs-review advisory — the pointer case.
		makeFinding({
			id: 'sf-style-italic',
			ruleId: 'scanner-italic-text',
			status: 'needsReview',
			advisory: true,
			wcagCriteria: [],
			description: 'Italic body text was found – italics are harder to read for many users, including dyslexic readers.',
			checkGuidance: 'Confirm the flagged text is running body text – single emphasised words are fine.',
			workbenchQuestions: ['q-p1-italics'],
			pageUrl: 'https://www.example.org/news',
			pageTitle: 'News',
			elements: [{ target: 'main > p.intro', html: '<p class="intro"><i>A long italic paragraph.</i></p>' }],
		}),
		// Advisory RESOLVED AS A FINDING — must still never export as one,
		// but its manual-check pointer must survive (pass C): confirmation
		// cannot produce an exported finding here, so the pointer is the only
		// carrier of the auditor's judgement.
		makeFinding({
			id: 'sf-style-caps',
			ruleId: 'scanner-continuous-capitals',
			status: 'needsReview',
			advisory: true,
			wcagCriteria: [],
			description: 'Blocks of text in continuous capitals were found – capitals are slower to read and scan.',
			checkGuidance: 'Confirm the flagged blocks are continuous capitals rather than abbreviations or acronyms.',
			workbenchQuestions: ['q-p1-capitals'],
			pageUrl: 'https://www.example.org/news',
			pageTitle: 'News',
			resolution: { outcome: 'finding', note: 'Genuinely shouty banner text.' },
		}),
		// Advisory resolved as no issue — nothing exports at all.
		makeFinding({
			id: 'sf-style-underline',
			ruleId: 'scanner-underlined-text',
			status: 'needsReview',
			advisory: true,
			wcagCriteria: [],
			description: 'Underlined text that is not a link was found – users expect underlined text to be a link.',
			checkGuidance: 'Confirm the underlined text is not an interactive link styled unusually.',
			workbenchQuestions: ['q-p1-underline'],
			pageUrl: 'https://www.example.org/news',
			pageTitle: 'News',
			resolution: { outcome: 'no-issue', note: '' },
		}),
		// Unresolved links rule — its mapped question is a SUB-question of
		// q-p1-links-meaningful, and the id must survive the builder untouched.
		makeFinding({
			id: 'sf-style-links',
			ruleId: 'scanner-links-not-underlined',
			status: 'needsReview',
			advisory: true,
			wcagCriteria: [],
			description: 'In-text links without an underline were found – links relying on colour alone are easy to miss.',
			checkGuidance: 'Confirm in-page links are distinguishable without colour.',
			workbenchQuestions: ['q-p1-links-underlined'],
			pageUrl: 'https://www.example.org/news',
			pageTitle: 'News',
		}),
		// NON-advisory needs-review resolved 'finding' — the other half of the
		// asymmetry: confirmation produced a real exported finding, so a
		// pointer would duplicate it and must NOT export, even though the
		// item carries a mapped Workbench question.
		makeFinding({
			id: 'sf-style-contrast',
			ruleId: 'color-contrast',
			status: 'needsReview',
			wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
			description: 'Text over the news banner image does not have sufficient contrast.',
			checkGuidance: 'Use an eyedropper on the flagged text and confirm at least 4.5:1.',
			workbenchQuestions: ['q-p2-error-contrast'],
			pageUrl: 'https://www.example.org/news',
			pageTitle: 'News',
			resolution: { outcome: 'finding', note: 'Checked with the eyedropper: 2.7:1.' },
		}),
	],
};

const styleData = ScannerExport.buildScannerExport(styleSession, { exportedAt: '2026-07-23T12:00:00.000Z' });

check('no advisory content-style item exports as a finding, whatever its resolution',
	styleData.findings.length === 1 && styleData.findings[0].ruleId === 'color-contrast');
// isExportableFinding's real behaviour, pinned: the advisory guard runs
// FIRST, so even a needs-review item resolved as a finding is excluded
// while advisory (its empty criteria set would exclude it again anyway) —
// confirming an advisory style item records the auditor's judgement in the
// Scanner but still never creates an exported finding.
check('isExportableFinding excludes an advisory item even when resolved as a finding',
	ScannerExport.isExportableFinding(styleSession.findings[1]) === false);

const newsPage = styleData.samplePages.find(p => p.url.endsWith('/news'));
const italicPointer = (styleData.manualChecks || []).find(m => m.ruleId === 'scanner-italic-text');
check('the unresolved style item exports as a manual-check pointer with rule, description, check, question and pages',
	!!italicPointer
	&& italicPointer.description === 'Italic body text was found – italics are harder to read for many users, including dyslexic readers.'
	&& italicPointer.check === 'Confirm the flagged text is running body text – single emphasised words are fine.'
	&& JSON.stringify(italicPointer.questions) === JSON.stringify(['q-p1-italics'])
	&& !!newsPage && JSON.stringify(italicPointer.pages) === JSON.stringify([newsPage.id]));
// The asymmetric pointer rule (pass C): a CONFIRMED advisory item still
// exports its pointer — confirmation cannot produce an exported finding
// for an advisory item, so dropping the pointer would discard the
// auditor's judgement entirely.
const capsPointer = (styleData.manualChecks || []).find(m => m.ruleId === 'scanner-continuous-capitals');
check('an advisory item resolved as a finding still exports its manual-check pointer',
	!!capsPointer
	&& JSON.stringify(capsPointer.questions) === JSON.stringify(['q-p1-capitals'])
	&& !!newsPage && JSON.stringify(capsPointer.pages) === JSON.stringify([newsPage.id]));
check('a stale advisory finding outcome exports with an effective manual disposition and its recorded outcome', (() => {
	const item = (styleData.reviewItems || []).find(review => review.id === 'sf-style-caps');
	return !!item && item.disposition === 'manual' && item.recordedOutcome === 'finding';
})());
check('an advisory item resolved as no issue exports nothing at all',
	!(styleData.manualChecks || []).some(m => m.ruleId === 'scanner-underlined-text'));
// The non-advisory half of the asymmetry: resolved 'finding' exports the
// real finding, so its pointer is dropped despite the mapped question.
check('a non-advisory item resolved as a finding exports no pointer (the finding carries it)',
	!(styleData.manualChecks || []).some(m => m.ruleId === 'color-contrast'));
const linksPointer = (styleData.manualChecks || []).find(m => m.ruleId === 'scanner-links-not-underlined');
check('the links pointer carries the sub-question id q-p1-links-underlined untouched',
	!!linksPointer && JSON.stringify(linksPointer.questions) === JSON.stringify(['q-p1-links-underlined']));
check('a style-heavy export still validates clean', ScannerExport.validateScannerExport(styleData).length === 0);

// Testing-complete export: export is one action at any moment, whatever state
// the audit is in — an empty session still builds a valid version-1 envelope.
check('an empty session exports a valid empty envelope', (() => {
	const empty = ScannerExport.buildScannerExport({ findings: [], pages: {}, samplePlan: [], browser: null, engineVersion: '', scannerVersion: '', guided: null });
	return empty.version === 1 && empty.findings.length === 0 && empty.samplePages.length === 0
		&& empty.reviewItems.length === 0
		&& ScannerExport.validateScannerExport(empty).length === 0;
})());
check('historical review ids remain stable and unique when source ids collide', (() => {
	const historical = {
		findings: [
			makeFinding({ id: 'legacy-review', status: 'needsReview', pageUrl: '', pageTitle: '', description: 'Legacy review A.' }),
			makeFinding({ id: 'legacy-review', status: 'needsReview', pageUrl: '', pageTitle: '', description: 'Legacy review B.' }),
			makeFinding({ id: 'legacy-review', status: 'needsReview', pageUrl: '', pageTitle: '', description: 'Legacy review B.' }),
		],
		pages: {}, samplePlan: [], browser: null, engineVersion: '', scannerVersion: '', guided: null,
	};
	const firstBuild = ScannerExport.buildScannerExport(historical, { exportedAt: '2026-07-23T13:00:00.000Z' });
	const secondBuild = ScannerExport.buildScannerExport(historical, { exportedAt: '2026-07-23T13:00:00.000Z' });
	const firstIds = firstBuild.reviewItems.map(item => item.id);
	const secondIds = secondBuild.reviewItems.map(item => item.id);
	return firstIds.length === 3
		&& new Set(firstIds).size === 3
		&& JSON.stringify(firstIds) === JSON.stringify(secondIds)
		&& ScannerExport.validateScannerExport(firstBuild).length === 0;
})());
check('a historical review without a page URL receives valid exported context', (() => {
	const historical = ScannerExport.buildScannerExport({
		findings: [makeFinding({ id: 'legacy-no-page', status: 'needsReview', pageUrl: '', pageTitle: '' })],
		pages: {}, samplePlan: [], browser: null, engineVersion: '', scannerVersion: '', guided: null,
	});
	return historical.samplePages.length === 1
		&& historical.reviewItems[0].context.pageId === historical.samplePages[0].id
		&& ScannerExport.validateScannerExport(historical).length === 0;
})());
check('validation catches a missing screenshot', (() => {
	const broken = JSON.parse(JSON.stringify(data));
	broken.findings[0].image = '';
	return ScannerExport.validateScannerExport(broken).some(p => /screenshot/.test(p));
})());
check('an explicit non-captured screenshot state keeps a draft export valid', (() => {
	const draft = JSON.parse(JSON.stringify(data));
	draft.findings[0].image = '';
	draft.findings[0].screenshotState = 'failed';
	draft.findings[0].screenshotReason = 'Capture timed out.';
	return ScannerExport.validateScannerExport(draft).length === 0;
})());
check('the builder records a missing finding payload as lost, never implicit', (() => {
	const lost = ScannerExport.buildScannerExport({
		findings: [makeFinding({ screenshot: '', screenshotState: undefined })],
		pages: session.pages,
		samplePlan: [],
		browser: session.browser,
		engineVersion: session.engineVersion,
		scannerVersion: session.scannerVersion,
		guided: null,
	});
	return lost.findings[0].screenshotState === 'lost'
		&& lost.findings[0].image === ''
		&& ScannerExport.validateScannerExport(lost).length === 0;
})());
check('review evidence that has no screenshot requirement exports not-required', (() => {
	const review = ScannerExport.buildScannerExport({
		findings: [makeFinding({ status: 'needsReview', screenshot: '', screenshotState: undefined })],
		pages: session.pages,
		samplePlan: [],
		browser: session.browser,
		engineVersion: session.engineVersion,
		scannerVersion: session.scannerVersion,
		guided: null,
	});
	return review.reviewItems[0].context.screenshotState === 'not-required';
})());
check('a screenshot taken under a page view exports the record beside it, and one without exports no such key', (() => {
	const viewed = ScannerExport.buildScannerExport({
		findings: [
			makeFinding({ screenshotView: ScannerContent.text('pageView.bar.greyscale') }),
			makeFinding({ id: 'sf-v-no-view', pageUrl: 'https://www.example.org/contact', pageTitle: 'Contact us' }),
			makeFinding({ id: 'sf-nr-view', status: 'needsReview', ruleId: 'color-contrast', screenshotView: ScannerContent.text('pageView.bar.blur'), resolution: { outcome: 'finding', note: '' } }),
		],
		pages: session.pages,
		samplePlan: [],
		browser: session.browser,
		engineVersion: session.engineVersion,
		scannerVersion: session.scannerVersion,
		guided: null,
	});
	const group = viewed.findings[0];
	const withView = group.sourceFindings.find(source => source.id === 'sf-v-image-alt-abc');
	const withoutView = group.sourceFindings.find(source => source.id === 'sf-v-no-view');
	return withView.screenshotView === ScannerContent.text('pageView.bar.greyscale')
		&& !('screenshotView' in withoutView)
		&& group.imageView === ScannerContent.text('pageView.bar.greyscale')
		&& viewed.reviewItems[0].context.imageView === ScannerContent.text('pageView.bar.blur');
})());
check('a picture that moved to another state exports the state it shows, and one that did not exports no such key', (() => {
	const moved = { stateId: 'menu|help', stateLabel: 'Help', screenshotStateLabel: 'Edit details' };
	const shipped = ScannerExport.buildScannerExport({
		findings: [
			makeFinding(moved),
			makeFinding({ id: 'sf-v-own', ruleId: 'label', stateId: 'menu|help', stateLabel: 'Help', screenshotStateLabel: 'Help' }),
			makeFinding({ id: 'sf-nr-moved', status: 'needsReview', ruleId: 'color-contrast', ...moved, resolution: { outcome: 'finding', note: '' } }),
		],
		pages: session.pages,
		samplePlan: [],
		browser: session.browser,
		engineVersion: session.engineVersion,
		scannerVersion: session.scannerVersion,
		guided: null,
	});
	const [first, own] = ['image-alt', 'label'].map(rule => shipped.findings.find(finding => finding.ruleId === rule));
	return first.screenshotStateLabel === 'Edit details' && first.sourceFindings[0].screenshotStateLabel === 'Edit details'
		&& !('screenshotStateLabel' in own) && !('screenshotStateLabel' in own.sourceFindings[0])
		&& shipped.reviewItems[0].context.imageStateLabel === 'Edit details';
})());
check('a source finding with no view leaves the grouped finding without an imageView', (() => {
	const plain = ScannerExport.buildScannerExport({
		findings: [makeFinding()],
		pages: session.pages,
		samplePlan: [],
		browser: session.browser,
		engineVersion: session.engineVersion,
		scannerVersion: session.scannerVersion,
		guided: null,
	});
	return !('imageView' in plain.findings[0]) && !('screenshotView' in plain.findings[0].sourceFindings[0]);
})());
check('validation rejects a foreign format', ScannerExport.validateScannerExport({ format: 'something-else', version: 1, samplePages: [], findings: [] }).length > 0);
check('validation rejects a review item without a recognised disposition', (() => {
	const broken = JSON.parse(JSON.stringify(data));
	broken.reviewItems[0].disposition = 'discarded';
	return ScannerExport.validateScannerExport(broken).some(problem => /disposition/.test(problem));
})());

// A Workbench-drafted answer can come back through a Scanner export, so the
// validator has to accept the 'ai' provenance source as well as the four it
// started with. Rejecting it would refuse a round trip through both products.
check('validation accepts report text drafted by an AI service', (() => {
	const withAi = JSON.parse(JSON.stringify(data));
	withAi.version = 2;
	withAi.checklistAnswers = [{
		question: 'q-p1-page-title',
		answer: 'no',
		reportText: 'Wording an AI service drafted.',
		reportTextProvenance: {
			source: 'ai',
			contentVersion: 1,
			templateVersion: 1,
			ai: {
				model: 'test-model',
				service: 'ai.example.test',
				generatedAt: '2026-08-20T09:00:00.000Z',
				feature: 'criterion-prose-polish',
				promptVersion: 1,
				contextFingerprint: 'fai1:a1b2c3d4e5f60718',
			},
		},
	}];
	return !ScannerExport.validateScannerExport(withAi).some(problem => /provenance/.test(problem));
})());
check('validation still rejects a provenance source it does not know', (() => {
	const withUnknown = JSON.parse(JSON.stringify(data));
	withUnknown.version = 2;
	withUnknown.checklistAnswers = [{
		question: 'q-p1-page-title',
		answer: 'no',
		reportText: 'Wording from nowhere.',
		reportTextProvenance: { source: 'from-the-future', contentVersion: 1, templateVersion: 1 },
	}];
	return ScannerExport.validateScannerExport(withUnknown).some(problem => /provenance/.test(problem));
})());
// AI configuration is not audit data in either product, so a built export
// carries no trace of it however the session was set up.
check('a built export carries no AI configuration', !/aiConfig|apiKey|Bearer /.test(JSON.stringify(data)));

// Feedback on AI results is kept on the device under its own storage key and
// is not audit data either. A session handed a feedback list, a record nested
// inside a finding and a record beside the guided answers still builds an
// export with none of it: the envelope is assembled field by field.
{
	const FettleAiShared = require(path.join(__dirname, '..', 'shared', 'fettle-ai.js'));
	const record = FettleAiShared.feedbackRecord({
		id: 'fb-export-smoke-1',
		product: 'scanner',
		feature: 'recommendation-draft',
		model: 'example-text-model',
		input: { ruleId: 'feedback-context-marker' },
		output: { recommendation: 'Feedback output marker.' },
		verdict: 'useful',
		recordedAt: '2026-10-06T09:00:00.000Z',
	});
	const withFeedback = Object.assign({}, session, {
		aiFeedback: [record],
		findings: session.findings.map((finding, index) => (index === 0 ? Object.assign({}, finding, { aiFeedback: [record] }) : finding)),
		guided: session.guided ? Object.assign({}, session.guided, { aiFeedback: [record] }) : session.guided,
	});
	const built = JSON.stringify(ScannerExport.buildScannerExport(withFeedback, { exportedAt: '2026-07-14T12:00:00.000Z' }));
	check('the feedback record under test is a real one', !!record && record.schema === FettleAiShared.FEEDBACK_SCHEMA);
	check('a built export carries no feedback on AI results, wherever the session was handed some',
		!built.includes('aiFeedback') && !built.includes(record.id) && !built.includes(FettleAiShared.FEEDBACK_SCHEMA)
		&& !built.includes('feedback-context-marker') && !built.includes('Feedback output marker.'));
	check('and it is otherwise the export the same session builds', built === JSON.stringify(data));
	// Both routes out of the Scanner hand the builder the session's own
	// fields through ScannerExport.exportableSession. The routes need the
	// browser, so each is read from source for that call; the picker runs
	// here, handed a session that also holds feedback and a model list.
	const { functionBody } = require('../../tests/js/helpers/source-text.js');
	const panelSource = fs.readFileSync(path.join(__dirname, '..', 'sidepanel', 'sidepanel.js'), 'utf8');
	const bridgeSend = functionBody(fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8'), 'bridgeSendExport');
	const buildsThroughPicker = source => {
		const builds = (source.match(/buildScannerExport\(/g) || []).length;
		return builds > 0 && builds === (source.match(/buildScannerExport\(\s*ScannerExport\.exportableSession\(\s*session\s*\)\s*\)/g) || []).length;
	};
	const picked = ScannerExport.exportableSession(Object.assign({}, withFeedback, { aiModels: [{ id: 'example-text-model' }] }));
	const routeFields = Object.keys(picked).sort().join(',');
	const expected = 'browser,engineVersion,findings,guided,pages,run,runId,samplePlan,scannerVersion,startedAt,tabStopRecordings';
	check('the download and Send to Workbench both build from the session\'s own fields alone',
		routeFields === expected && buildsThroughPicker(panelSource) && buildsThroughPicker(bridgeSend)
		&& !/aiFeedback|aiModels/.test(JSON.stringify(Object.keys(picked)) + bridgeSend),
		routeFields);
	const routed = ScannerExport.buildScannerExport(ScannerExport.exportableSession(identitySession), { exportedAt: '2026-07-14T12:00:00.000Z' });
	check('an export built through the routes\' picker carries the persisted run identity',
		routed.run.id === 'scan-run-20260714-1' && routed.run.identitySource === 'persisted'
		&& routed.run.startedAt === '2026-07-14T09:55:00.000Z' && routed.identityVersion === ScannerExport.IDENTITY_VERSION);
}

const tabExport = ScannerExport.buildScannerExport(ScannerExport.exportableSession({
	tabStopRecordings: {
		'example-recording': {
			url: 'https://example.test/library', title: 'Library', removed: [1], startAt: 2, undo: { removed: [] },
			stops: [{ order: 1, selector: '#skip' }, { order: 2, selector: '#search' }],
		},
	},
}));
const tabRecord = tabExport.tabStopRecordings[0];
check('a tab-stop edit exports the original stops, removal flags and start without serialising undo',
	tabExport.samplePages.some(page => page.id === tabRecord.pageId) && tabRecord.startAt === 2
	&& tabRecord.stops[0].order === 1 && tabRecord.stops[0].removed === true
	&& tabRecord.stops[1].selector === '#search' && tabRecord.stops[1].removed === false
	&& !('undo' in tabRecord) && !ScannerExport.validateScannerExport(tabExport).length);
const importedTab = require('../../app/workbench-evidence.js').mergeScannerRunLedger({}, tabExport, { [tabRecord.pageId]: 'workbench-page-1' });
const storedTab = importedTab.run.exports[0].tabStopRecordings[0];
check('Workbench keeps tab stops and their removal status with the imported Scanner run',
	importedTab.ok && storedTab.workbenchPageId === 'workbench-page-1'
	&& storedTab.stops[0].removed === true && storedTab.stops[1].removed === false);

// Validation runs on both routes out of the Scanner, and its problem strings
// are internal diagnostics: the bridge refuses a failing envelope through its
// error path, and the download reports an incomplete export on the status
// line — neither prints a field name to the auditor, and nothing goes only
// to the console.
{
	const exportSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'export.js'), 'utf8');
	check('the export module owns its validation diagnostics and takes no content catalogue', !/ScannerContent/.test(exportSource));
	const worker = fs.readFileSync(path.join(__dirname, '..', 'background', 'service-worker.js'), 'utf8');
	const bridgeSend = functionSource('bridgeSendExport', 'scanner-worker');
	check('the bridge validates the envelope before sending it',
		/ScannerExport\.validateScannerExport\(payload\)/.test(bridgeSend)
		&& orderedIn(bridgeSend, 'validateScannerExport', "'bridge:send-export'"));
	check('a failing envelope is refused through the bridge error path with catalogue copy',
		/throw new Error\(ScannerContent\.text\('export\.bridgeInvalid'\)\)/.test(bridgeSend));
	const panel = fs.readFileSync(path.join(__dirname, '..', 'sidepanel', 'sidepanel.js'), 'utf8');
	const download = functionBody(panel, 'downloadExport');
	check('the download validates the envelope it built', /validateScannerExport\(data\)/.test(download));
	check('the download reports an incomplete export on the status line, not the console',
		/announceTo\('#export-status'/.test(download) && /export\.downloadedIncomplete/.test(download) && !/console\./.test(download));
	check('validation still returns a diagnostic for a broken envelope',
		ScannerExport.validateScannerExport(null).length === 1 && ScannerExport.validateScannerExport({ format: 'wrong' }).length >= 3);
}

// ---- Helper findings keep distinct descriptions and normalised URLs reuse page records ----
{
	const helperSession = {
		runId: 'scan-run-helper-regression',
		identityVersion: ScannerExport.IDENTITY_VERSION,
		scannerVersion: '0.1.0',
		engineVersion: '4.12.1',
		browser: { name: 'Google Chrome', version: '138' },
		pages: {
			'https://example.test/': {
				sourcePageId: 'page-home',
				url: 'https://example.test/',
				title: 'Home',
				scannedAt: '2026-07-14T10:00:00.000Z',
				elementTypes: [],
				violationCount: 0,
			},
		},
		findings: [
			makeFinding({
				id: 'helper-contrast-1',
				source: 'helper',
				ruleId: 'helper-contrast-normal-text',
				identityVersion: 1,
				pageUrl: 'https://example.test/',
				wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
				description: 'Navigation link contrast is 2.8:1 (#777777 on #ffffff).',
				screenshot: 'data:image/png;base64,HELPER_A',
			}),
			makeFinding({
				id: 'helper-contrast-2',
				source: 'helper',
				ruleId: 'helper-contrast-normal-text',
				identityVersion: 1,
				pageUrl: 'https://EXAMPLE.TEST',
				wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
				description: 'Footer copyright contrast is 3.1:1 (#888888 on #ffffff).',
				screenshot: 'data:image/png;base64,HELPER_B',
			}),
		],
	};
	const helperExport = ScannerExport.buildScannerExport(helperSession, { exportedAt: '2026-07-14T12:00:00.000Z' });
	check('distinct manual helper findings with the same preset ruleId do not collapse under identityVersion >= 1',
		helperExport.findings.length === 2
		&& helperExport.findings.some(f => f.description.includes('2.8:1') && f.image === 'data:image/png;base64,HELPER_A')
		&& helperExport.findings.some(f => f.description.includes('3.1:1') && f.image === 'data:image/png;base64,HELPER_B'));
	check('a finding whose URL normalises to an existing page reuses that samplePages entry without duplicating sourcePageId',
		helperExport.samplePages.length === 1
		&& helperExport.samplePages[0].sourcePageId === 'page-home'
		&& ScannerExport.validateScannerExport(helperExport).length === 0);
}

if (failures) {
	console.error(`${failures} export smoke check(s) failed.`);
	process.exit(1);
}
console.log('All export-shape smoke checks passed.');
process.exit(0);
